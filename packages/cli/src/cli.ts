import { parseArgs } from 'node:util';
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmod, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { closeSync, openSync } from 'node:fs';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import { canonicalJson, createEmptyDocument, parseAndValidateImport, validateDocument, type RcpDocument, type Transaction } from '@rcp/protocol';
import { getPorts } from '@rcp/components/catalog';
import { encodeContextToken } from '@rcp/clipboard';
import { CANVAS_TOOLS, CANVAS_TOOL_SCHEMA_VERSION, getCanvasTool } from '@rcp/agent-tools';
import release from '../../../release.json';
import { BridgeClient } from '@rcp/bridge/client';
import { compileIntent, IntentError, type CompileResult } from '@rcp/intent';

const VERSION = release.version;
const selfDir = path.dirname(fileURLToPath(import.meta.url));
const distributionMode = await stat(path.join(selfDir, 'bridge.mjs')).then(() => true).catch(() => false);
const repoRoot = distributionMode ? selfDir : path.resolve(selfDir, '..', '..');
const bridgeEntry = distributionMode ? path.join(selfDir, 'bridge.mjs') : path.join(repoRoot, 'dist', 'bridge', 'server.mjs');
const workspaceServerEntry = distributionMode ? path.join(selfDir, 'workspace-server.mjs') : path.join(repoRoot, 'scripts', 'workspace-server.mjs');
const workspaceRoot = distributionMode ? path.join(selfDir, 'workspace') : path.join(repoRoot, 'apps', 'standalone', 'dist');
const DEFAULT_BRIDGE_PORT = 4317;
const DEFAULT_WORKSPACE_PORT = 4318;

class CliError extends Error {
  constructor(message: string, readonly exitCode: number, readonly extra: Record<string, unknown> = {}) {
    super(message);
  }
}

interface ServiceRecord {
  pid: number;
  workspacePid: number;
  launchId: string;
  version: string;
  bridgeUrl: string;
  workspaceUrl: string;
  bridgePort: number;
  workspacePort: number;
  startedAt: string;
}

function dataDir(): string {
  if (process.env.RCP_CLI_DATA_DIR) return path.resolve(process.env.RCP_CLI_DATA_DIR);
  if (process.platform === 'win32') return path.join(process.env.APPDATA ?? os.homedir(), 'rivulet-canvas');
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'rivulet-canvas');
  return path.join(process.env.XDG_DATA_HOME ?? path.join(os.homedir(), '.local', 'share'), 'rivulet-canvas');
}
function storeDir(): string { return process.env.RCP_BRIDGE_STORE_DIR ?? path.join(dataDir(), 'bridge-store'); }
function recordPath(): string { return path.join(dataDir(), 'service.json'); }

async function readRecord(): Promise<ServiceRecord | null> {
  try { return JSON.parse(await readFile(recordPath(), 'utf8')) as ServiceRecord; }
  catch { return null; }
}

async function verifyTokenAcl(file: string): Promise<{ ok: boolean; detail: string }> {
  if (process.platform !== 'win32') {
    const mode = (await stat(file)).mode;
    return (mode & 0o077) === 0 ? { ok: true, detail: 'posix-mode-0600' } : { ok: false, detail: 'Token file must be readable only by its owner (chmod 600)' };
  }
  const user = process.env.USERNAME || os.userInfo().username;
  try {
    execFileSync('icacls', [file, '/inheritance:r', '/grant:r', `${user}:F`, 'SYSTEM:F'], { stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000 });
    const out = execFileSync('icacls', [file], { encoding: 'utf8', timeout: 15000 });
    const lines = out.split(/\r?\n/).map(l => l.trim()).filter(l => l.includes(':'));
    if (lines.length < 2 || lines.some(l => l.includes('(I)')) || /Everyone|BUILTIN\\Users|WD:/i.test(out)) {
      return { ok: false, detail: 'Windows token ACL verification failed; restrict file to current user and SYSTEM' };
    }
    return { ok: true, detail: `icacls restricted to ${user} and SYSTEM` };
  } catch (e) {
    return { ok: false, detail: `Windows token ACL failed: ${(e as Error).message}` };
  }
}

async function readToken(checkAcl: boolean): Promise<{ token: string; source: string }> {
  if (process.env.RCP_BRIDGE_TOKEN) {
    if (process.env.RCP_BRIDGE_TOKEN.length < 32) throw new CliError('RCP_BRIDGE_TOKEN must be at least 32 bytes', 2);
    return { token: process.env.RCP_BRIDGE_TOKEN, source: 'environment' };
  }
  const dir = storeDir();
  const file = path.join(dir, 'token');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  let token = '';
  try { token = (await readFile(file, 'utf8')).trim(); }
  catch {
    const generated = randomBytes(32).toString('hex');
    try { await writeFile(file, generated, { mode: 0o600, flag: 'wx' }); token = generated; }
    catch { token = (await readFile(file, 'utf8')).trim(); }
  }
  if (token.length < 32) throw new CliError('Bridge token file is invalid', 4, { nextStep: `Delete or repair ${file} and retry.` });
  await chmod(file, 0o600).catch(() => undefined);
  if (checkAcl) {
    const acl = await verifyTokenAcl(file);
    if (!acl.ok) throw new CliError(`Refusing automatic shared startup: ${acl.detail}`, 4, {
      nextStep: `Fix permissions on the local token file manually, then retry: ${file}`,
    });
  }
  return { token, source: 'secure-file' };
}

function assertLoopback(url: string): void {
  const parsed = new URL(url);
  if (parsed.protocol !== 'http:' || parsed.hostname !== '127.0.0.1') throw new CliError('Bridge URL must be http://127.0.0.1', 2);
}

async function health(url: string, token: string): Promise<{ status: string; epoch?: string; cursor?: number; launchId?: string; protocolVersion?: string; toolSchemaVersion?: string } | null> {
  try {
    const response = await fetch(`${url}/v1/health`, { headers: { Authorization: `Bearer ${token}` } });
    if (!response.ok) return null;
    return await response.json() as { status: string; epoch?: string; cursor?: number; launchId?: string; protocolVersion?: string; toolSchemaVersion?: string };
  } catch { return null; }
}

async function portBusy(port: number): Promise<boolean> {
  return new Promise(resolve => {
    const server = createServer();
    server.once('error', (e: NodeJS.ErrnoException) => resolve(e.code === 'EADDRINUSE'));
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(false)));
  });
}

async function waitFor(predicate: () => Promise<boolean>, timeoutMs = 15000, intervalMs = 150): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return true;
    await new Promise(r => setTimeout(r, intervalMs));
  }
  return false;
}

function spawnDetached(entry: string, args: string[], env: Record<string, string | undefined>, logFile: string): ChildProcess {
  const fd = openSync(logFile, 'a', 0o600);
  try {
    const child = spawn(process.execPath, [entry, ...args], {
      cwd: repoRoot,
      env: { ...process.env, ...env },
      detached: true,
      stdio: ['ignore', fd, fd],
    });
    child.unref();
    return child;
  } finally { closeSync(fd); }
}

function readStdin(): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    process.stdin.on('data', chunk => chunks.push(chunk as Buffer));
    process.stdin.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    process.stdin.on('error', reject);
  });
}

async function readInput(file: string | undefined): Promise<string> {
  if (!file) throw new CliError('Missing required --file argument', 2);
  try { return file === '-' ? await readStdin() : await readFile(file, 'utf8'); }
  catch (e) { throw new CliError(`Cannot read input file: ${(e as Error).message}`, 2); }
}

function parseJson(text: string, label: string): unknown {
  try { return JSON.parse(text); }
  catch (e) { throw new CliError(`Invalid JSON in ${label}: ${(e as Error).message}`, 2); }
}

function emit(value: unknown, raw = false): void {
  process.stdout.write((raw ? String(value) : JSON.stringify(value, null, 2)) + '\n');
}

function scrub(text: string, token?: string): string {
  let out = text;
  if (token) out = out.split(token).join('[REDACTED]');
  return out.replace(/sk-[A-Za-z0-9_-]{8,}/g, 'sk-***REDACTED');
}

function conflict(result: Record<string, unknown>, token?: string): CliError {
  return new CliError('Revision conflict: the document changed since the requested baseRevision', 3, {
    code: 'REVISION_CONFLICT',
    details: result,
    nextStep: 'Read the latest document revision with `rivulet-canvas read --id <ID>`, then replan the patch.',
    _token: token,
  });
}

async function withClient(
  opts: Record<string, string | boolean | undefined>,
  fn: (client: BridgeClient, ctx: { bridgeUrl: string; workspaceUrl: string; token: string }) => Promise<unknown>,
): Promise<unknown> {
  const record = await readRecord();
  const bridgePort = Number(opts['bridge-port'] ?? process.env.RCP_BRIDGE_PORT ?? record?.bridgePort ?? DEFAULT_BRIDGE_PORT);
  const workspacePort = Number(opts['workspace-port'] ?? process.env.RCP_WORKSPACE_PORT ?? record?.workspacePort ?? DEFAULT_WORKSPACE_PORT);
  const bridgeUrl = String(opts['bridge-url'] ?? process.env.RCP_BRIDGE_URL ?? record?.bridgeUrl ?? `http://127.0.0.1:${bridgePort}`);
  assertLoopback(bridgeUrl);
  const workspaceUrl = record?.workspaceUrl ?? `http://127.0.0.1:${workspacePort}`;
  const { token } = await readToken(false);
  const client = new BridgeClient(bridgeUrl, token);
  const h = await health(bridgeUrl, token);
  if (!h) throw new CliError('Bridge service is unavailable', 4, {
    bridgeUrl,
    nextStep: 'Run `rivulet-canvas start` to launch the local Bridge and Workspace.',
  });
  return fn(client, { bridgeUrl, workspaceUrl, token });
}

const patchValidator = new Ajv2020({ allErrors: true, strict: false }).compile(getCanvasTool('canvas_patch')!.parameters);

async function readIntentInput(opts: Record<string, string | boolean | undefined>): Promise<string> {
  if (typeof opts.file === 'string') return readInput(opts.file);
  if (opts.stdin) return readStdin();
  throw new CliError('Missing intent input: pass --file PATH (or --file -) or --stdin', 2);
}

function intentCliError(error: unknown): CliError {
  if (error instanceof IntentError) {
    return new CliError(error.message, 2, { code: error.code, diagnostics: error.diagnostics.slice(0, 50) });
  }
  return new CliError(`Intent compilation failed: ${(error as Error).message}`, 1);
}

async function run(args: string[]): Promise<{ output: unknown; raw?: boolean }> {
  const parsed = parseArgs({
    args,
    allowPositionals: true,
    options: {
      file: { type: 'string' },
      id: { type: 'string' },
      format: { type: 'string' },
      out: { type: 'string' },
      commit: { type: 'boolean' },
      browser: { type: 'boolean' },
      'bridge-url': { type: 'string' },
      'bridge-port': { type: 'string' },
      'workspace-port': { type: 'string' },
      cursor: { type: 'string' },
      limit: { type: 'string' },
      stdin: { type: 'boolean' },
      json: { type: 'boolean' },
      validate: { type: 'boolean' },
      help: { type: 'boolean' },
    },
  });
  const opts = parsed.values;
  const [command, toolName] = parsed.positionals;
  if (!command || opts.help) return { output: HELP };
  const id = opts.id;
  const requireId = () => {
    if (!id || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) throw new CliError('Missing or invalid --id', 2);
    return id;
  };

  switch (command) {
    case 'doctor': {
      const record = await readRecord();
      const bridgePort = Number(opts['bridge-port'] ?? process.env.RCP_BRIDGE_PORT ?? record?.bridgePort ?? DEFAULT_BRIDGE_PORT);
      const bridgeUrl = String(opts['bridge-url'] ?? process.env.RCP_BRIDGE_URL ?? record?.bridgeUrl ?? `http://127.0.0.1:${bridgePort}`);
      let tokenSource = 'missing';
      let token: string | null = null;
      try { const t = await readToken(false); token = t.token; tokenSource = t.source; } catch { /* token missing or ACL check failed */ }
      let bridgeReachable = false;
      let protocolVersion: string | null = null;
      if (token) {
        try {
          assertLoopback(bridgeUrl);
          const h = await health(bridgeUrl, token);
          if (h) { bridgeReachable = true; protocolVersion = h.protocolVersion ?? null; }
        } catch { /* bridge unreachable or invalid URL: report as unavailable */ }
      }
      return { output: {
        version: VERSION,
        cliPath: process.argv[1] ?? null,
        node: process.version,
        distribution: distributionMode,
        bridge: { url: bridgeUrl, reachable: bridgeReachable, protocolVersion },
        token: { present: Boolean(token), source: tokenSource },
        config: {
          dataDir: dataDir(),
          storeDir: storeDir(),
          serviceRecord: Boolean(record),
          bridgeUrlSource: opts['bridge-url'] ? 'flag' : process.env.RCP_BRIDGE_URL ? 'env' : record ? 'service-record' : 'default',
        },
        capabilities: {
          intentCompiler: true,
          commands: ['create-intent', 'compile-intent', 'doctor'],
          tools: ['canvas_create_intent', ...CANVAS_TOOLS.filter(t => t.name !== 'canvas_create_intent').map(t => t.name)],
          adaptiveLayout: true,
          edgeRouting: true,
          dynamics: ['slider', 'knob', 'switch', 'select', 'joystick2d'],
          compute: ['recurrence', 'expression', 'series', 'sample'],
          views: ['function_plot', 'line_chart', 'metric'],
          bridge: bridgeReachable,
          mcp: true,
          deepseekPlugin: true,
        },
        hostSkillLoading: 'unknown',
        note: 'CLI cannot detect host-internal Skill loading state; hosts must provide that evidence themselves.',
      } };
    }
    case 'create-intent': {
      const text = await readIntentInput(opts);
      return { output: await withClient(opts, async (client, ctx) => {
        const result = await client.toolGlobal('canvas_create_intent', { intent: text, presentation: 'workspace' }, 'cli-agent');
        if (!result.ok) throw new CliError(`create-intent failed: ${result.error?.message ?? 'unknown error'}`, 1, { result });
        const data = result.data as { id?: string; revision?: number; warnings?: unknown; stats?: unknown };
        if (!data?.id) throw new CliError('create-intent failed: bridge returned no document id', 1, { result });
        return {
          id: data.id,
          revision: data.revision ?? 0,
          workspaceUrl: `${ctx.workspaceUrl}/?doc=${encodeURIComponent(data.id)}`,
          warnings: data.warnings ?? [],
          stats: data.stats,
        };
      }) };
    }
    case 'compile-intent': {
      const text = await readIntentInput(opts);
      let compiled: CompileResult;
      try { compiled = await compileIntent(text, { mode: 'compile-only' }); }
      catch (e) { throw intentCliError(e); }
      if (opts.validate) {
        return { output: { valid: true, title: compiled.document.title, warnings: compiled.warnings, stats: compiled.stats } };
      }
      const json = JSON.stringify(compiled.document, null, 2);
      if (opts.out) {
        const out = path.resolve(String(opts.out));
        await writeFile(out, json, 'utf8');
        return { output: { ok: true, out, bytes: Buffer.byteLength(json), title: compiled.document.title, nodeCount: compiled.stats.nodeCount, edgeCount: compiled.stats.edgeCount, warnings: compiled.warnings, stats: compiled.stats } };
      }
      return { output: json, raw: true };
    }
    case 'start': return { output: await start(opts) };
    case 'status': return { output: await status(opts) };
    case 'stop': return { output: await stop() };
    case 'list': return { output: await withClient(opts, async client => ({ documents: (await client.list()).documents })) };
    case 'read': {
      const docId = requireId();
      return { output: await withClient(opts, async client => canonicalJson(await client.read(docId))), raw: true };
    }
    case 'create': {
      const raw = parseJson(await readInput(opts.file), '--file');
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new CliError('Input must be a JSON object', 2);
      const payload = raw as { document?: RcpDocument; title?: string; schemaVersion?: string; nodes?: unknown };
      const doc = payload.schemaVersion && payload.nodes
        ? raw as RcpDocument
        : payload.document ?? createEmptyDocument(payload.title ?? 'Untitled canvas');
      const validation = validateDocument(doc, { getPorts });
      if (!validation.valid) throw new CliError('Document validation failed', 2, { issues: validation.errors.slice(0, 20) });
      return { output: await withClient(opts, async (client, ctx) => {
        const created = await client.create(doc);
        return { id: created.id, revision: created.revision, workspaceUrl: `${ctx.workspaceUrl}/?doc=${encodeURIComponent(created.id)}` };
      }) };
    }
    case 'patch': {
      const docId = requireId();
      const raw = parseJson(await readInput(opts.file), '--file');
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new CliError('Patch input must be a JSON object', 2);
      const input = raw as Record<string, unknown>;
      const args = { id: docId, baseRevision: input.baseRevision, operations: input.operations, ...(input.reason ? { reason: input.reason } : {}) };
      if (!patchValidator(args)) throw new CliError('Invalid canvas_patch arguments', 2, { issues: patchValidator.errors?.map(e => `${e.instancePath} ${e.message}`).slice(0, 8) });
      return { output: await withClient(opts, async (client, ctx) => {
        if (opts.commit) {
          const tx: Transaction = {
            id: typeof input.id === 'string' ? input.id : `tx-cli-${randomBytes(6).toString('hex')}`,
            documentId: docId,
            baseRevision: args.baseRevision as number,
            actorId: 'local-user',
            origin: 'user',
            operations: args.operations as Transaction['operations'],
          };
          try {
            const result = await client.commit(tx);
            return result.status === 'committed'
              ? { status: result.status, revision: result.revision, transactionId: result.transactionId, workspaceUrl: `${ctx.workspaceUrl}/?doc=${encodeURIComponent(docId)}` }
              : { status: result.status, ...(result.status === 'pending' ? { previewId: result.previewId } : {}) };
          } catch (e) {
            const err = e as { status?: number; value?: Record<string, unknown> };
            if (err.status === 409) throw conflict(err.value ?? {}, ctx.token);
            throw new CliError(`Patch failed: ${(e as Error).message}`, 1);
          }
        }
        const result = await client.tool(docId, 'canvas_patch', args, 'cli-agent');
        const data = result.data as Record<string, unknown> | undefined;
        if (!result.ok) return { ...result, exitCode: (data?.status === 'conflict' ? 3 : 1), nextStep: data?.status === 'conflict' ? 'Read the latest document and replan the patch.' : 'Verify the tool arguments and document revision.' };
        if (data?.status === 'conflict') throw conflict(data, ctx.token);
        return { ...result, nextStep: data?.status === 'pending' ? 'Review and accept the Ghost Edit in the browser workspace; nothing was auto-accepted.' : undefined };
      }) };
    }
    case 'select': {
      const docId = requireId();
      const raw = parseJson(await readInput(opts.file), '--file');
      const nodeIds = Array.isArray(raw) ? raw : (raw as { nodeIds?: unknown })?.nodeIds;
      if (!Array.isArray(nodeIds) || nodeIds.some(n => typeof n !== 'string')) throw new CliError('Selection must be an array of node IDs or {"nodeIds":[...]}', 2);
      return { output: await withClient(opts, client => client.select(docId, nodeIds as string[])) };
    }
    case 'selection': {
      const docId = requireId();
      return { output: await withClient(opts, client => client.selection(docId)) };
    }
    case 'events': {
      const docId = requireId();
      const cursor = opts.cursor === undefined ? 0 : Number(opts.cursor);
      const limit = opts.limit === undefined ? 100 : Number(opts.limit);
      if (!Number.isSafeInteger(cursor) || cursor < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 500) throw new CliError('Invalid --cursor or --limit', 2);
      return { output: await withClient(opts, client => client.tool(docId, 'canvas_get_events', { id: docId, cursor, limit }, 'cli-agent')) };
    }
    case 'export': {
      const docId = requireId();
      const format = opts.format ?? 'markdown';
      if (!['json', 'yaml', 'markdown', 'token'].includes(format)) throw new CliError('Invalid --format (expected json, yaml, markdown or token)', 2);
      const text = await withClient(opts, async client => {
        const result = await client.tool(docId, 'canvas_export', { id: docId, format: format === 'token' ? 'json' : format, scope: 'document' }, 'cli-agent');
        if (!result.ok) throw new CliError(`Export failed: ${result.error?.message ?? 'unknown error'}`, 1);
        const data = result.data as { text?: string };
        return format === 'token' ? encodeContextToken(JSON.parse(data.text ?? '{}') as RcpDocument) : (data.text ?? '');
      }) as string;
      if (opts.out) {
        const out = path.resolve(opts.out);
        await writeFile(out, text, 'utf8');
        return { output: { id: docId, format, out, bytes: Buffer.byteLength(text) } };
      }
      return { output: text, raw: true };
    }
    case 'import': {
      const text = await readInput(opts.file);
      // Validate locally before sending; server re-validates and recomputes.
      parseAndValidateImport(text, { getPorts });
      return { output: await withClient(opts, client => client.toolGlobal('canvas_import', { text, mode: 'new' }, 'cli-agent')) };
    }
    case 'open': {
      const docId = requireId();
      const record = await readRecord();
      const workspaceUrl = record?.workspaceUrl ?? `http://127.0.0.1:${Number(opts['workspace-port'] ?? process.env.RCP_WORKSPACE_PORT ?? DEFAULT_WORKSPACE_PORT)}`;
      const link = `${workspaceUrl}/?doc=${encodeURIComponent(docId)}`;
      if (opts.browser) openBrowser(link);
      return { output: { documentId: docId, workspaceUrl: link, note: 'The browser connects automatically with a local session. Manual token connection is a fallback; never place the token in the URL.' } };
    }
    case 'tool': {
      if (!toolName || !getCanvasTool(toolName)) throw new CliError(`Unknown or missing tool name: ${toolName ?? '(none)'}`, 2);
      const args = parseJson(await readInput(opts.file), '--file');
      if (!args || typeof args !== 'object' || Array.isArray(args)) throw new CliError('Tool arguments must be a JSON object', 2);
      return { output: await withClient(opts, async (client, ctx) => {
        const result = await client.toolGlobal(toolName, args as Record<string, unknown>, 'cli-agent');
        const data = result.data as Record<string, unknown> | undefined;
        if (!result.ok || data?.status === 'conflict') {
          const err = new CliError(`Tool ${toolName} failed: ${result.error?.message ?? 'revision conflict'}`, data?.status === 'conflict' ? 3 : 1, { tool: toolName, result, _token: ctx.token });
          throw err;
        }
        return result;
      }) };
    }
    default:
      throw new CliError(`Unknown command: ${command}`, 2, { nextStep: 'Run `rivulet-canvas --help` for the command list.' });
  }
}

async function start(opts: Record<string, string | boolean | undefined>): Promise<unknown> {
  const bridgePort = Number(opts['bridge-port'] ?? process.env.RCP_BRIDGE_PORT ?? DEFAULT_BRIDGE_PORT);
  const workspacePort = Number(opts['workspace-port'] ?? process.env.RCP_WORKSPACE_PORT ?? DEFAULT_WORKSPACE_PORT);
  if (!Number.isInteger(bridgePort) || bridgePort < 1 || bridgePort > 65535 || !Number.isInteger(workspacePort) || workspacePort < 1 || workspacePort > 65535) {
    throw new CliError('Invalid --bridge-port or --workspace-port', 2);
  }
  const bridgeUrl = `http://127.0.0.1:${bridgePort}`;
  const workspaceUrl = `http://127.0.0.1:${workspacePort}`;
  const dir = dataDir();
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const { token, source } = await readToken(true); // ACL verified; refuses automatic startup on failure
  const existing = await readRecord();
  if (existing && existing.bridgePort === bridgePort && existing.workspacePort === workspacePort) {
    const h = await health(existing.bridgeUrl, token);
    if (h?.launchId === existing.launchId) {
      const wsOk = await fetch(`${existing.workspaceUrl}/__rcp_launch_id`).then(r => r.ok).catch(() => false);
      if (wsOk && existing.version === VERSION && h.toolSchemaVersion === CANVAS_TOOL_SCHEMA_VERSION) return { status: 'ready', reused: true, version: VERSION, bridgeUrl: existing.bridgeUrl, workspaceUrl: existing.workspaceUrl, tokenSource: source };
      if (wsOk) {
        // stop() independently verifies both launch IDs before terminating owned processes.
        await stop();
        const released = await waitFor(async () => !(await portBusy(bridgePort)) && !(await portBusy(workspacePort)), 6000, 150);
        if (!released) throw new CliError('Previous Canvas services are still stopping', 4, { nextStep: 'Retry start after the owned services stop.' });
      }
    }
  }
  if (await portBusy(bridgePort)) {
    const h = await health(bridgeUrl, token);
    throw new CliError(`Bridge port ${bridgePort} is occupied by an unmanaged service`, 4, {
      bridgeUrl,
      health: h ? { status: h.status, launchId: h.launchId ?? null } : null,
      nextStep: 'Specify another port with --bridge-port, or stop the existing process manually. This tool never kills unknown PIDs.',
    });
  }
  if (await portBusy(workspacePort)) {
    throw new CliError(`Workspace port ${workspacePort} is occupied`, 4, {
      nextStep: 'Specify another port with --workspace-port, or stop the existing process manually.',
    });
  }
  if (!(await stat(bridgeEntry)).isFile() || !(await stat(workspaceServerEntry)).isFile() || !(await stat(path.join(workspaceRoot, 'index.html'))).isFile()) {
    throw new CliError('Local distribution is incomplete', 4, { nextStep: 'Run `pnpm build:distribution` (or pnpm build:cli, build:plugin, build) before start.' });
  }
  const launchId = randomBytes(12).toString('hex');
  const bridge = spawnDetached(bridgeEntry, [`--rcp-launch-id=${launchId}`], {
    RCP_BRIDGE_PORT: String(bridgePort),
    RCP_BRIDGE_STORE_DIR: storeDir(),
    RCP_BRIDGE_TOKEN: token,
    RCP_BRIDGE_ORIGINS: workspaceUrl,
    RCP_LAUNCH_ID: launchId,
  }, path.join(dir, 'bridge.log'));
  const workspace = spawnDetached(workspaceServerEntry, ['--port', String(workspacePort), '--root', workspaceRoot, '--launch-id', launchId], {
    RCP_PROXY_BRIDGE_URL: bridgeUrl, RCP_PROXY_BRIDGE_TOKEN: token,
  }, path.join(dir, 'workspace.log'));
  const ready = await waitFor(async () => {
    const h = await health(bridgeUrl, token);
    if (h?.launchId !== launchId) return false;
    return fetch(workspaceUrl).then(r => r.ok).catch(() => false);
  });
  if (!ready) {
    throw new CliError('Local services did not become ready in time', 4, {
      nextStep: `Check logs in ${dir} (bridge.log, workspace.log), then retry.`,
    });
  }
  const record: ServiceRecord = {
    pid: bridge.pid ?? 0,
    workspacePid: workspace.pid ?? 0,
    launchId, version: VERSION, bridgeUrl, workspaceUrl, bridgePort, workspacePort,
    startedAt: new Date().toISOString(),
  };
  const temp = path.join(dir, `.service-${randomBytes(6).toString('hex')}.tmp`);
  await writeFile(temp, JSON.stringify(record, null, 2), { mode: 0o600 });
  await rename(temp, recordPath());
  return { status: 'ready', reused: false, version: VERSION, bridgeUrl, workspaceUrl, tokenSource: source };
}

async function status(opts: Record<string, string | boolean | undefined>): Promise<unknown> {
  const record = await readRecord();
  const bridgePort = Number(opts['bridge-port'] ?? process.env.RCP_BRIDGE_PORT ?? record?.bridgePort ?? DEFAULT_BRIDGE_PORT);
  const bridgeUrl = String(opts['bridge-url'] ?? process.env.RCP_BRIDGE_URL ?? record?.bridgeUrl ?? `http://127.0.0.1:${bridgePort}`);
  assertLoopback(bridgeUrl);
  const { token } = await readToken(false);
  const h = await health(bridgeUrl, token);
  const workspaceUrl = record?.workspaceUrl ?? `http://127.0.0.1:${Number(opts['workspace-port'] ?? process.env.RCP_WORKSPACE_PORT ?? DEFAULT_WORKSPACE_PORT)}`;
  const workspaceReady = await fetch(workspaceUrl).then(r => r.ok).catch(() => false);
  const ready = Boolean(h && workspaceReady);
  return {
    status: ready ? 'ready' : 'unavailable',
    version: VERSION,
    protocolVersion: h?.protocolVersion ?? null,
    bridgeUrl,
    workspaceUrl,
    epoch: h?.epoch ?? null,
    cursor: h?.cursor ?? null,
    serviceOwned: Boolean(record && h?.launchId === record.launchId),
    documentCount: ready ? (await new BridgeClient(bridgeUrl, token).list()).documents.length : null,
  };
}

async function stop(): Promise<unknown> {
  const record = await readRecord();
  if (!record) return { status: 'not-running' };
  const { token } = await readToken(false);
  const h = await health(record.bridgeUrl, token);
  if (!h || h.launchId !== record.launchId) {
    throw new CliError('Service record does not match the running bridge; refusing to stop an unknown process', 4, {
      nextStep: 'Remove the stale service record manually or start a new service with explicit ports.',
    });
  }
  const wsLaunch = await fetch(`${record.workspaceUrl}/__rcp_launch_id`).then(r => r.text()).catch(() => '');
  if (wsLaunch !== record.launchId) {
    throw new CliError('Workspace process does not match the service record; refusing to stop an unknown process', 4);
  }
  for (const pid of [record.pid, record.workspacePid]) {
    if (pid && pid > 0) { try { process.kill(pid, 'SIGTERM'); } catch { /* already exited */ } }
  }
  const stopped = await waitFor(async () => (await health(record.bridgeUrl, token)) === null, 6000, 150);
  await rm(recordPath(), { force: true });
  return { status: stopped ? 'stopped' : 'stop-requested', bridgeUrl: record.bridgeUrl, workspaceUrl: record.workspaceUrl };
}

function openBrowser(url: string): void {
  const cmd = process.platform === 'win32' ? 'cmd' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
  child.unref();
}

const HELP = [
  'rivulet-canvas <command> [options]',
  '',
  'Commands: start | status | stop | list | create | read | patch | select | selection | events | export | import | open | tool',
  '          doctor | create-intent | compile-intent',
  'Options: --file PATH (- for stdin), --stdin, --id ID, --format json|yaml|markdown|token, --out PATH, --commit, --browser,',
  '         --validate, --json, --bridge-url URL, --bridge-port PORT, --workspace-port PORT, --cursor N, --limit N, --help',
  'Intent: create-intent --file diagram.yaml | --stdin; compile-intent --file diagram.yaml [--out diagram.rcp.json] [--validate]; doctor --json',
  'Exit codes: 0 success, 1 execution failure, 2 argument error, 3 revision conflict, 4 service unavailable.',
].join('\n');

try {
  const result = await run(process.argv.slice(2));
  emit(result.output, Boolean(result.raw));
} catch (error) {
  const e = error as CliError;
  const token = (e.extra?._token as string | undefined) ?? undefined;
  const { _token: _hidden, ...extra } = e.extra ?? {};
  void _hidden;
  const payload = { error: scrub(e.message, token), exitCode: e.exitCode ?? 1, ...extra };
  emit(scrub(JSON.stringify(payload), token), true);
  process.stderr.write(scrub(`[rivulet-canvas] ${e.message}\n`, token));
  process.exitCode = e.exitCode ?? 1;
}
