import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readdir, readFile, rename, writeFile, chmod, unlink } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { DocumentEngine, type EngineCommitResult, type PersistedDocumentHistory } from '@rcp/core';
import { createEmptyDocument, validateDocument, type RcpDocument, type Transaction, type Json } from '@rcp/protocol';
import { recomputeDocument } from '@rcp/runtime';
import { getPorts } from '@rcp/components/catalog';
import { callCanvasTool, createToolContext, CANVAS_TOOLS, CANVAS_TOOL_SCHEMA_VERSION } from '@rcp/agent-tools';
import { checkRequest } from './validation';

export interface BridgeOptions {
  port?: number;
  storeDir: string;
  token: string;
  origins?: string[];
  allowedDocumentIds?: string[];
  /** Bounded SSE event journal length per document (default 2000, env RCP_BRIDGE_EVENT_HISTORY). */
  eventHistoryLimit?: number;
  maxEventConnections?: number;
  maxDocumentEventConnections?: number;
  /** Injectable clock and limits for session lifecycle tests. */
  clock?: () => number;
  sessionTtlMs?: number;
  maxSessions?: number;
  closeTimeoutMs?: number;
  /** Optional launcher identifier echoed by /v1/health for start/stop ownership checks. */
  launchId?: string;
}

interface StoredDocumentFile {
  document: RcpDocument;
  transactions?: [string, { hash: string; result: EngineCommitResult }][];
  history?: PersistedDocumentHistory;
}

type ToolContext = ReturnType<typeof createToolContext>;

export interface SessionRecord {
  lastUsed: number;
  inFlight: number;
  context: ToolContext;
}

/**
 * Bounded, idle-expiring session registry (C16). Both /v1/tools and
 * /v1/documents/:id/tools share contexts created with service-level permissions (C19).
 */
export class SessionRegistry {
  private readonly sessions = new Map<string, SessionRecord>();
  constructor(
    private readonly clock: () => number,
    private readonly create: (sessionId: string) => ToolContext,
    private readonly ttlMs = 30 * 60 * 1000,
    private readonly maxSessions = 256,
  ) {}

  get size() { return this.sessions.size; }

  sweep(): void {
    const now = this.clock();
    for (const [id, record] of this.sessions) {
      if (record.inFlight === 0 && now - record.lastUsed >= this.ttlMs) this.sessions.delete(id);
    }
  }

  /** Acquires a session context, or returns null when at capacity with all sessions active. */
  acquire(sessionId: string): ToolContext | null {
    this.sweep();
    let record = this.sessions.get(sessionId);
    if (!record) {
      if (this.sessions.size >= this.maxSessions) {
        let oldest: string | null = null;
        for (const [id, candidate] of this.sessions) {
          if (candidate.inFlight > 0) continue;
          if (oldest === null || candidate.lastUsed < this.sessions.get(oldest)!.lastUsed) oldest = id;
        }
        if (oldest === null) return null;
        this.sessions.delete(oldest);
      }
      record = { lastUsed: this.clock(), inFlight: 0, context: this.create(sessionId) };
      this.sessions.set(sessionId, record);
    }
    record.lastUsed = this.clock();
    record.inFlight++;
    return record.context;
  }

  release(sessionId: string): void {
    const record = this.sessions.get(sessionId);
    if (!record) return;
    record.inFlight = Math.max(0, record.inFlight - 1);
    record.lastUsed = this.clock();
  }

  clear(): void { this.sessions.clear(); }
}

const DOCUMENT_TOOLS = new Set([
  'canvas_read', 'canvas_patch', 'canvas_select', 'canvas_get_selection', 'canvas_get_events', 'canvas_export',
]);
const ALL_TOOL_NAMES = new Set(CANVAS_TOOLS.map(tool => tool.name));

function applyWindowsTokenAcl(file: string): { ok: boolean; detail: string } {
  if (process.platform !== 'win32') return { ok: true, detail: 'posix-mode-0600' };
  const user = process.env.USERNAME || os.userInfo().username;
  try {
    execFileSync('icacls', [file, '/inheritance:r', '/grant:r', `${user}:F`, 'SYSTEM:F'], { stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000 });
    return { ok: true, detail: `icacls restricted to ${user} and SYSTEM (inheritance removed)` };
  } catch (e) {
    return { ok: false, detail: `icacls failed: ${(e as Error).message}` };
  }
}

const idPattern = /^[A-Za-z0-9_-]{1,128}$/;
const maxBody = 5 * 1024 * 1024;
const DEFAULT_SESSION_TTL_MS = 30 * 60 * 1000;
const DEFAULT_MAX_SESSIONS = 256;
const DEFAULT_CLOSE_TIMEOUT_MS = 10000;

function send(res: ServerResponse, status: number, value: unknown) {
  if (res.writableEnded) return;
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}

function invalid(issues: string[], label = 'Invalid request') {
  return { status: 400, payload: { error: label, code: 'INVALID_REQUEST', issues } };
}

async function body(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > maxBody) throw Object.assign(new Error('Request body exceeds 5 MB'), { status: 413 });
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text.trim()) return {};
  try { return JSON.parse(text); }
  catch { throw Object.assign(new Error('Invalid JSON'), { status: 400 }); }
}

function authorized(req: IncomingMessage, token: string): boolean {
  const provided = req.headers.authorization;
  if (!provided?.startsWith('Bearer ')) return false;
  const a = Buffer.from(provided.slice(7));
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

function headerString(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export interface BridgeInstance {
  server: Server;
  engine: DocumentEngine;
  url: string;
  epoch: string;
  close: () => Promise<void>;
}

export async function createBridge(options: BridgeOptions): Promise<BridgeInstance> {
  if (Buffer.byteLength(options.token) < 32) throw new Error('Bridge token must be at least 32 bytes');
  await mkdir(options.storeDir, { recursive: true, mode: 0o700 });
  const allowed = options.allowedDocumentIds ? new Set(options.allowedDocumentIds) : null;
  const canAccess = (id: string) => !allowed || allowed.has(id);
  const serverEpoch = randomBytes(12).toString('hex');
  const idem = new Map<string, { hash: string; result: EngineCommitResult }>();
  const persist = async (doc: RcpDocument, tx?: Transaction, result?: EngineCommitResult, history?: PersistedDocumentHistory) => {
    if (!idPattern.test(doc.id)) throw new Error('Invalid document ID');
    const file = path.join(options.storeDir, `${doc.id}.json`);
    const temporary = path.join(options.storeDir, `.${doc.id}-${randomBytes(8).toString('hex')}.tmp`);
    const prefix = `${doc.id}:`;
    const entries = [...idem.entries()].filter(([key]) => key.startsWith(prefix));
    if (tx && result && result.status === 'committed') {
      const rec = { hash: createHash('sha256').update(JSON.stringify(tx)).digest('hex'), result };
      const merged = [...entries.filter(([k]) => k !== `${prefix}${tx.id}`), [`${prefix}${tx.id}`, rec] as [string, { hash: string; result: EngineCommitResult }]];
      const recent = merged.slice(-200);
      try {
        await writeFile(temporary, JSON.stringify({ document: doc, transactions: recent, history }), { mode: 0o600 });
        await rename(temporary, file);
      } catch (e) {
        await unlink(temporary).catch(() => undefined);
        throw e;
      }
      for (const k of [...idem.keys()]) if (k.startsWith(prefix)) idem.delete(k);
      for (const [k, v] of recent) idem.set(k, v);
      return;
    }
    try {
      await writeFile(temporary, JSON.stringify({ document: doc, transactions: entries.slice(-200), history }), { mode: 0o600 });
      await rename(temporary, file);
    } catch (e) {
      await unlink(temporary).catch(() => undefined);
      throw e;
    }
  };
  const engine = new DocumentEngine({
    validate: doc => validateDocument(doc, { getPorts }).errors,
    recompute: doc => recomputeDocument(doc).document,
    persist,
  }, (_actor, id) => canAccess(id));
  for (const file of await readdir(options.storeDir)) {
    const fullPath = path.join(options.storeDir, file);
    if (file.endsWith('.tmp')) { await unlink(fullPath).catch(() => undefined); continue; }
    if (!file.endsWith('.json') || !idPattern.test(file.slice(0, -5))) continue;
    try {
      const raw = JSON.parse(await readFile(fullPath, 'utf8')) as RcpDocument | StoredDocumentFile;
      const isEnvelope = typeof raw === 'object' && raw !== null && 'document' in raw;
      const parsed = isEnvelope ? (raw as StoredDocumentFile).document : raw as RcpDocument;
      await engine.putInitial(parsed, { persist: false });
      if (isEnvelope) {
        const env = raw as StoredDocumentFile;
        for (const [key, record] of env.transactions ?? []) idem.set(key, record);
        engine.restoreHistory(parsed.id, env.history);
      }
    } catch (e) {
      process.stderr.write(`[bridge] skipped unreadable snapshot ${file}: ${(e as Error).message}\n`);
    }
  }
  const queues = new Map<string, Promise<unknown>>();
  const clients = new Map<string, Set<ServerResponse>>();
  const sessions = new SessionRegistry(
    options.clock ?? Date.now,
    sessionId => createToolContext(engine, sessionId, id => canAccess(id)),
    options.sessionTtlMs ?? DEFAULT_SESSION_TTL_MS,
    options.maxSessions ?? DEFAULT_MAX_SESSIONS,
  );
  const selections = new Map<string, string[]>();
  const eventJournal = new Map<string, { cursor: number; documentId: string; revision: number; kind: string; epoch: string }[]>();
  const eventHistoryLimit = Math.max(1, Math.min(100000, options.eventHistoryLimit ?? (Number(process.env.RCP_BRIDGE_EVENT_HISTORY) || 2000)));
  const maxConnections = options.maxEventConnections ?? 32;
  const maxDocConnections = options.maxDocumentEventConnections ?? 32;
  const closeTimeoutMs = options.closeTimeoutMs ?? DEFAULT_CLOSE_TIMEOUT_MS;
  let eventCursor = 0;
  let connections = 0;
  let pendingWrites = 0;
  let closing = false;
  let closePromise: Promise<void> | null = null;
  const trackWrite = async <T>(fn: () => Promise<T>): Promise<T> => {
    if (closing) throw Object.assign(new Error('Bridge is shutting down'), { status: 503 });
    pendingWrites++;
    try { return await fn(); } finally { pendingWrites--; }
  };
  const serialize = <T>(id: string, fn: () => Promise<T>): Promise<T> => {
    const prior = queues.get(id) ?? Promise.resolve();
    const current = prior.catch(() => undefined).then(fn);
    queues.set(id, current);
    void current.finally(() => { if (queues.get(id) === current) queues.delete(id); }).catch(() => undefined);
    return current;
  };
  const publish = (id: string, kind: string, revision: number) => {
    const event = { cursor: ++eventCursor, documentId: id, revision, kind, epoch: serverEpoch };
    const history = eventJournal.get(id) ?? [];
    history.push(event);
    if (history.length > eventHistoryLimit) history.splice(0, history.length - eventHistoryLimit);
    eventJournal.set(id, history);
    const frame = `id: ${event.cursor}\nevent: ${kind}\ndata: ${JSON.stringify(event)}\n\n`;
    for (const res of clients.get(id) ?? []) {
      if (res.writableLength > 1024 * 1024) { res.end(); continue; }
      res.write(frame);
    }
  };
  const endAllStreams = () => {
    for (const docSet of clients.values()) for (const res of docSet) if (!res.writableEnded) res.end();
    clients.clear();
    connections = 0;
  };
  const resyncError = (id: string) => ({
    error: 'Event cursor expired or server restarted',
    resync: true,
    epoch: serverEpoch,
    cursor: eventCursor,
    revision: engine.readSync(id)!.revision,
  });
  const validateToolBody = (raw: unknown, scope: 'global' | 'document', routeId?: string) => {
    const check = checkRequest('toolRequest', raw);
    if (!check.ok) return { error: invalid(check.issues, 'Invalid tool request') };
    const payload = raw as { name: string; args: Record<string, Json>; sessionId?: string };
    if (!ALL_TOOL_NAMES.has(payload.name)) return { error: invalid([`Unknown tool "${payload.name}"`], 'Unknown tool') };
    if (scope === 'document') {
      if (!DOCUMENT_TOOLS.has(payload.name)) return { error: invalid([`Tool "${payload.name}" is not allowed on this document route`], 'Tool scope violation') };
      if (payload.args.id !== routeId) return { error: invalid(['args.id must match the document route'], 'Tool scope violation') };
      if (payload.args.targetId !== undefined && payload.args.targetId !== routeId) return { error: invalid(['args.targetId must match the document route'], 'Tool scope violation') };
    } else {
      if (allowed && (payload.name === 'canvas_create' || payload.name === 'canvas_create_intent' || payload.name === 'canvas_import' && payload.args.mode !== 'merge')) {
        return { error: { status: 403, payload: { error: 'Document creation is not allowed in a restricted workspace' } } };
      }
    }
    for (const key of ['id', 'targetId'] as const) {
      const value = payload.args[key];
      if (value === undefined) continue;
      if (typeof value !== 'string' || !idPattern.test(value)) return { error: invalid([`Invalid args.${key}`], 'Invalid tool arguments') };
      if (!canAccess(value)) return { error: { status: 403, payload: { error: 'Forbidden document' } } };
    }
    if (payload.args.nodeIds !== undefined && (!Array.isArray(payload.args.nodeIds) || payload.args.nodeIds.length > 10000 || payload.args.nodeIds.some(n => typeof n !== 'string' || !idPattern.test(n)))) {
      return { error: invalid(['Invalid args.nodeIds'], 'Invalid tool arguments') };
    }
    if (payload.args.baseRevision !== undefined && (typeof payload.args.baseRevision !== 'number' || !Number.isSafeInteger(payload.args.baseRevision) || payload.args.baseRevision < 0)) {
      return { error: invalid(['Invalid args.baseRevision'], 'Invalid tool arguments') };
    }
    return { payload };
  };
  const server = createServer(async (req, res) => {
    try {
      if (closing) return send(res, 503, { error: 'Bridge is shutting down', code: 'BRIDGE_CLOSING' });
      const host = req.headers.host;
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : options.port;
      if (host !== `127.0.0.1:${port}`) return send(res, 403, { error: 'Forbidden host' });
      const origin = req.headers.origin;
      if (origin && !(options.origins ?? ['http://127.0.0.1:5173']).includes(origin)) return send(res, 403, { error: 'Forbidden origin' });
      if (origin) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Last-Event-ID, X-RCP-Server-Epoch');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      }
      if (req.method === 'OPTIONS') return send(res, 204, {});
      if (!authorized(req, options.token)) return send(res, 401, { error: 'Unauthorized' });
      const pathname = new URL(req.url ?? '/', `http://${host}`).pathname;
      if (pathname === '/v1/health' && req.method === 'GET') return send(res, 200, { protocolVersion: '0.1.0', toolSchemaVersion: CANVAS_TOOL_SCHEMA_VERSION, status: 'ready', epoch: serverEpoch, cursor: eventCursor, ...(options.launchId ? { launchId: options.launchId } : {}) });
      if (pathname === '/v1/documents' && req.method === 'GET') return send(res, 200, { documents: engine.listDocuments().filter(d => canAccess(d.id)).map(d => ({ id: d.id, title: d.title, revision: d.revision })) });
      if (pathname === '/v1/documents' && req.method === 'POST') {
        const raw = await body(req);
        const check = checkRequest('create', raw);
        if (!check.ok) return send(res, invalid(check.issues, 'Invalid document request').status, invalid(check.issues, 'Invalid document request').payload);
        const payload = raw as { document?: RcpDocument; title?: string };
        const doc = payload.document ?? createEmptyDocument((payload.title ?? 'Untitled canvas').slice(0, 512));
        const validation = validateDocument(doc, { getPorts });
        if (!validation.valid) return send(res, 400, { error: 'Document validation failed', issues: validation.errors.slice(0, 50) });
        if (!canAccess(doc.id)) return send(res, 403, { error: 'Forbidden document' });
        const created = await trackWrite(() => serialize(doc.id, async () => {
          if (engine.readSync(doc.id)) return false;
          try { await engine.putInitial(doc); }
          catch (e) { throw Object.assign(e as Error, { status: 503 }); }
          return true;
        }));
        if (!created) return send(res, 409, { error: 'Document exists' });
        publish(doc.id, 'created', doc.revision);
        return send(res, 201, { id: doc.id, revision: doc.revision });
      }
      if (pathname === '/v1/tools' && req.method === 'POST') {
        const parsed = validateToolBody(await body(req), 'global');
        if (parsed.error) return send(res, parsed.error.status, parsed.error.payload);
        const payload = parsed.payload!;
        const sessionId = payload.sessionId ?? 'bridge-agent';
        const docId = typeof payload.args.id === 'string' ? payload.args.id : typeof payload.args.targetId === 'string' ? payload.args.targetId : '';
        const result = await trackWrite(async () => {
          const ctx = sessions.acquire(sessionId);
          if (!ctx) return { tooManySessions: true as const };
          try {
            if (docId && payload.name === 'canvas_get_selection') { ctx.selection.set(docId, selections.get(docId) ?? []); ctx.selectionRevision.set(docId, engine.readSync(docId)?.revision ?? 0); }
            const before = docId ? engine.readSync(docId)?.revision : undefined;
            const toolResult = docId ? await serialize(docId, () => callCanvasTool(payload.name, payload.args, ctx)) : await callCanvasTool(payload.name, payload.args, ctx);
            const after = docId ? engine.readSync(docId)?.revision : undefined;
            if (docId && before !== undefined && after !== undefined && after > before) publish(docId, 'commit', after);
            if (docId && toolResult.ok && (toolResult.data as { status?: string } | undefined)?.status === 'pending') publish(docId, 'preview', after ?? 0);
            if (docId && toolResult.ok && payload.name === 'canvas_select') { selections.set(docId, ctx.selection.get(docId) ?? []); publish(docId, 'selection', after ?? 0); }
            return { toolResult };
          } finally { sessions.release(sessionId); }
        });
        if ('tooManySessions' in result) return send(res, 429, { error: 'Too many active bridge sessions' });
        return send(res, 200, result.toolResult);
      }
      const match = pathname.match(/^\/v1\/documents\/([A-Za-z0-9_-]{1,128})(?:\/(.*))?$/);
      if (!match) return send(res, 404, { error: 'Not found' });
      const id = match[1];
      const rest = match[2] ?? '';
      if (!canAccess(id)) return send(res, 403, { error: 'Forbidden document' });
      if (!engine.readSync(id)) return send(res, 404, { error: 'Document not found' });
      if (!rest && req.method === 'GET') return send(res, 200, await engine.read(id));
      if (rest === 'history' && req.method === 'GET') return send(res, 200, engine.getHistoryState(id));
      if (rest === 'selection' && req.method === 'GET') return send(res, 200, { nodeIds: selections.get(id) ?? [], revision: engine.readSync(id)!.revision });
      if (rest === 'selection' && req.method === 'POST') {
        const raw = await body(req);
        const check = checkRequest('selection', raw);
        if (!check.ok) return send(res, invalid(check.issues, 'Invalid selection').status, invalid(check.issues, 'Invalid selection').payload);
        await trackWrite(async () => {
          const nodeIds = (raw as { nodeIds: string[] }).nodeIds;
          const doc = engine.readSync(id)!;
          for (const nodeId of nodeIds) if (!doc.nodes[nodeId]) throw Object.assign(new Error('Invalid selection'), { status: 400 });
          selections.set(id, [...nodeIds]);
          publish(id, 'selection', doc.revision);
        });
        return send(res, 200, { nodeIds: selections.get(id) ?? [], revision: engine.readSync(id)!.revision });
      }
      if (rest === 'transactions' && req.method === 'POST') {
        const raw = await body(req);
        const check = checkRequest('transaction', raw);
        if (!check.ok) return send(res, invalid(check.issues, 'Invalid transaction').status, invalid(check.issues, 'Invalid transaction').payload);
        const tx = raw as Transaction;
        if (tx.documentId !== id) return send(res, 400, { error: 'Transaction documentId does not match route', code: 'INVALID_REQUEST' });
        const result = await trackWrite(() => serialize(id, async () => {
          const key = `${id}:${tx.id}`;
          const hash = createHash('sha256').update(JSON.stringify(tx)).digest('hex');
          const previous = idem.get(key);
          if (previous) return previous.hash === hash ? previous.result : { status: 'rejected', code: 'TRANSACTION_ID_REUSE', message: 'Transaction ID used for another payload' } as EngineCommitResult;
          const committed = await engine.commitTransaction(tx);
          if (committed.status === 'committed' || committed.status === 'pending') idem.set(key, { hash, result: committed });
          if (committed.status === 'committed') publish(id, 'commit', committed.revision);
          if (committed.status === 'pending') publish(id, 'preview', committed.baseRevision);
          return committed;
        }));
        return send(res, result.status === 'conflict' ? 409 : result.status === 'rejected' ? (result.code === 'PERSISTENCE_FAILED' ? 503 : 400) : 200, result);
      }
      if (rest === 'previews' && req.method === 'GET') return send(res, 200, { previews: engine.listPreviews(id) });
      if ((rest === 'undo' || rest === 'redo') && req.method === 'POST') {
        await body(req);
        const result = await trackWrite(() => serialize(id, () => rest === 'undo' ? engine.undo(id) : engine.redo(id)));
        if (result.status === 'committed') publish(id, 'commit', result.revision);
        return send(res, result.status === 'conflict' ? 409 : result.status === 'rejected' ? (result.code === 'PERSISTENCE_FAILED' ? 503 : 400) : 200, result);
      }
      const preview = rest.match(/^previews\/([^/]+)\/(accept|reject)$/);
      if (preview && req.method === 'POST') {
        const current = engine.getPreview(preview[1]);
        if (!current || current.tx.documentId !== id) return send(res, 404, { error: 'Preview not found' });
        if (preview[2] === 'reject') {
          const rejected = await trackWrite(() => serialize(id, async () => engine.rejectPreview(preview[1])));
          if (rejected) publish(id, 'preview-rejected', engine.readSync(id)!.revision);
          return send(res, 200, { rejected });
        }
        const raw = await body(req);
        const check = checkRequest('previewAccept', raw);
        if (!check.ok) return send(res, invalid(check.issues, 'Invalid preview accept request').status, invalid(check.issues, 'Invalid preview accept request').payload);
        const payload = raw as { selectedObjectKeys?: string[] };
        const result = await trackWrite(() => serialize(id, () => engine.acceptPreview(preview[1], payload.selectedObjectKeys)));
        if (result.status === 'committed') publish(id, 'commit', result.revision);
        else if (result.status === 'rejected' && result.code !== 'EMPTY_SELECTION') publish(id, 'preview', engine.readSync(id)!.revision);
        return send(res, result.status === 'conflict' ? 409 : result.status === 'rejected' ? (result.code === 'PERSISTENCE_FAILED' ? 503 : 400) : 200, result);
      }
      if (rest === 'events' && req.method === 'GET') {
        const docSet = clients.get(id) ?? new Set<ServerResponse>();
        if (connections >= maxConnections || docSet.size >= maxDocConnections) return send(res, 503, { error: 'Too many event streams', limit: maxConnections });
        const rawCursor = headerString(req.headers['last-event-id']);
        const cursor = Number(rawCursor ?? 0);
        if (!Number.isSafeInteger(cursor) || cursor < 0) return send(res, 400, { error: 'Invalid cursor' });
        const epochHeader = headerString(req.headers['x-rcp-server-epoch']);
        // C17: a stale epoch, or any non-zero cursor without the current epoch, forces authoritative resync.
        if (epochHeader !== serverEpoch && (cursor > 0 || epochHeader !== undefined)) return send(res, 409, resyncError(id));
        const history = eventJournal.get(id) ?? [];
        // A brand-new client (cursor 0) starts from current state; only non-zero cursors behind the journal expire.
        if (cursor > eventCursor || cursor > 0 && history.length > 0 && cursor < history[0].cursor - 1) return send(res, 409, resyncError(id));
        if (cursor > 0 && cursor < eventCursor && history.length === 0) return send(res, 409, resyncError(id));
        // Register the subscriber before any snapshot/read so updates during recovery are never lost.
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
        res.write(`data: ${JSON.stringify({ cursor: eventCursor, documentId: id, revision: engine.readSync(id)!.revision, kind: 'connected', epoch: serverEpoch })}\n\n`);
        res.flushHeaders();
        docSet.add(res); clients.set(id, docSet); connections++;
        let closed = false;
        const cleanup = () => { if (closed) return; closed = true; if (docSet.delete(res)) connections--; if (docSet.size === 0) clients.delete(id); };
        for (const event of history.filter(e => e.cursor > cursor)) {
          res.write(`id: ${event.cursor}\nevent: ${event.kind}\ndata: ${JSON.stringify(event)}\n\n`);
        }
        req.on('aborted', cleanup);
        res.on('close', cleanup);
        return;
      }
      if (rest === 'tools' && req.method === 'POST') {
        const parsed = validateToolBody(await body(req), 'document', id);
        if (parsed.error) return send(res, parsed.error.status, parsed.error.payload);
        const payload = parsed.payload!;
        const sessionId = payload.sessionId ?? 'bridge-agent';
        const result = await trackWrite(async () => {
          const ctx = sessions.acquire(sessionId);
          if (!ctx) return { tooManySessions: true as const };
          try {
            if (payload.name === 'canvas_get_selection') { ctx.selection.set(id, selections.get(id) ?? []); ctx.selectionRevision.set(id, engine.readSync(id)!.revision); }
            const before = engine.readSync(id)!.revision;
            const toolResult = await serialize(id, () => callCanvasTool(payload.name, payload.args, ctx));
            const next = engine.readSync(id);
            if (next && next.revision > before) publish(id, 'commit', next.revision);
            if (toolResult.ok && (toolResult.data as { status?: string } | undefined)?.status === 'pending') publish(id, 'preview', next?.revision ?? 0);
            if (toolResult.ok && payload.name === 'canvas_select') { selections.set(id, ctx.selection.get(id) ?? []); publish(id, 'selection', next?.revision ?? 0); }
            return { toolResult };
          } finally { sessions.release(sessionId); }
        });
        if ('tooManySessions' in result) return send(res, 429, { error: 'Too many active bridge sessions' });
        return send(res, 200, result.toolResult);
      }
      return send(res, 404, { error: 'Not found' });
    } catch (error) {
      const e = error as Error & { status?: number };
      send(res, e.status ?? 500, { error: e.status ? e.message : 'Bridge operation failed' });
    }
  });
  await new Promise<void>(resolve => server.listen(options.port ?? 0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Bridge failed to bind');
  const close = () => {
    if (closePromise) return closePromise;
    closing = true;
    closePromise = (async () => {
      endAllStreams();
      const deadline = Date.now() + closeTimeoutMs;
      while ((pendingWrites > 0 || queues.size > 0) && Date.now() < deadline) {
        await Promise.race([
          Promise.allSettled([...queues.values()]),
          new Promise<void>(resolve => setTimeout(resolve, 25)),
        ]);
      }
      if (pendingWrites > 0 || queues.size > 0) {
        process.stderr.write(`[bridge] close timeout after ${closeTimeoutMs}ms with ${pendingWrites} in-flight writes and ${queues.size} queued documents; not killing active disk writes\n`);
      }
      await new Promise<void>(resolve => {
        server.close(() => resolve());
        server.closeIdleConnections?.();
        if (pendingWrites > 0 || queues.size > 0) server.closeAllConnections?.();
      });
      sessions.clear();
      selections.clear();
      eventJournal.clear();
      idem.clear();
    })();
    return closePromise;
  };
  return { server, engine, url: `http://127.0.0.1:${address.port}`, epoch: serverEpoch, close };
}

export async function bridgeFromEnvironment() {
  const storeDir = process.env.RCP_BRIDGE_STORE_DIR ?? path.resolve('.rcp-bridge');
  await mkdir(storeDir, { recursive: true, mode: 0o700 });
  const tokenFile = path.join(storeDir, 'token');
  let token = process.env.RCP_BRIDGE_TOKEN;
  const tokenSource = token ? 'environment' : tokenFile;
  if (!token) {
    try { token = (await readFile(tokenFile, 'utf8')).trim(); }
    catch {
      const generated = randomBytes(32).toString('hex');
      try { await writeFile(tokenFile, generated, { mode: 0o600, flag: 'wx' }); token = generated; }
      catch { token = (await readFile(tokenFile, 'utf8')).trim(); }
    }
  }
  await chmod(tokenFile, 0o600).catch(() => undefined);
  const acl = applyWindowsTokenAcl(tokenFile);
  if (!acl.ok) process.stderr.write(`[bridge] token ACL warning: ${acl.detail}\n`);
  const port = Number(process.env.RCP_BRIDGE_PORT ?? 4317);
  const origins = (process.env.RCP_BRIDGE_ORIGINS ?? 'http://127.0.0.1:5173').split(',').map(s => s.trim()).filter(Boolean);
  const maxEventConnections = Number(process.env.RCP_BRIDGE_MAX_SSE_CONNECTIONS) || undefined;
  const maxDocumentEventConnections = Number(process.env.RCP_BRIDGE_MAX_DOC_SSE_CONNECTIONS) || undefined;
  const bridge = await createBridge({ storeDir, token, port, origins, maxEventConnections, maxDocumentEventConnections, launchId: process.env.RCP_LAUNCH_ID });
  process.stdout.write(`RCP bridge ready at ${bridge.url}; epoch ${bridge.epoch}; token source: ${tokenSource}; ACL: ${acl.detail}\n`);
  return bridge;
}
