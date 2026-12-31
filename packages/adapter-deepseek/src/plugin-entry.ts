import { registerCanvasRoute, type CanvasConnection } from './host-route';
import {
  persistDocument, loadGrants, saveGrants, sweepGrants, touchGrant, beginGrantUse, endGrantUse,
  isGrantRevoked, markSessionRevoked, grantSweepIntervalMs,
} from './plugin-store';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import release from '../../../release.json';
import { DocumentEngine } from '@rcp/core';
import { validateDocument, type Json, type RcpDocument, type Transaction } from '@rcp/protocol';
import { recomputeDocument } from '@rcp/runtime';
import { getPorts } from '@rcp/components/catalog';
import { CANVAS_TOOLS, CANVAS_TOOL_SCHEMA_VERSION, callCanvasTool, createToolContext, type ToolContext } from '@rcp/agent-tools';
import { completeInlineCanvasWorkflow, validateTurnOptions } from './tool-workflow';
import { canvasCapability } from './capability';

function attachCapability(data: Record<string, unknown>, session: string, allowed: Set<string>, requestedId: unknown) {
  const id = typeof requestedId === 'string' ? requestedId : data.id;
  if (typeof id !== 'string' || !allowed.has(id)) return;
  const artifact = data.artifact && typeof data.artifact === 'object' ? data.artifact as Record<string, unknown> : {};
  data.artifact = { ...artifact, documentId: id, accessKey: canvasCapability(session, id) };
}

function workspaceUrl(base: string, id: string): string {
  const url = new URL(base);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Invalid workspace URL');
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  url.search = '';
  url.hash = '';
  url.searchParams.set('doc', id);
  return url.toString();
}

export const name = 'rivulet-canvas';
export const inject = ['tools'];

interface CordisLike {
  tools: {
    register(definition: {
      name: string;
      description: string;
      guidance?: { order: 'TOOL_READ'; text: string };
      parameters: Record<string, unknown>;
      output: { schema: Record<string, unknown>; render: (args: unknown, value: unknown) => { type: 'text'; text: string }[] };
      execute: (args: unknown, exec: { signal?: AbortSignal; agent?: { id: string }; concludeTurn?: () => void }) => Promise<unknown>;
    }): () => void;
  };
  effect?: (fn: () => (() => void)) => void;
  inject?: (names: string[], callback: (ctx: { connection: CanvasConnection; effect: (fn: () => (() => void)) => void }) => void) => void;
  on?: (event: string, handler: (payload?: unknown) => void) => void | (() => void);
}

const storeDir = process.env.RCP_STORE_DIR || path.join(os.homedir(), '.dsh', 'rivulet-canvas');
const sessions = loadGrants();

function createDiskEngine(): DocumentEngine {
  mkdirSync(storeDir, { recursive: true });
  const engine = new DocumentEngine({
    validate: doc => validateDocument(doc, { getPorts }).errors,
    recompute: doc => recomputeDocument(doc).document,
  }, (actorId, documentId) => {
    if (actorId === 'local-user' || actorId === 'system') return true;
    const sessionId = actorId.startsWith('agent:') ? actorId.slice(6) : actorId;
    const allowed = sessions.get(sessionId);
    return Boolean(allowed?.has(documentId));
  });

  for (const file of readdirSync(storeDir).filter(f => f.endsWith('.json'))) {
    try {
      const doc = JSON.parse(readFileSync(path.join(storeDir, file), 'utf8')) as RcpDocument;
      if (doc && doc.schemaVersion === '0.1.0' && doc.id) {
        void engine.putInitial(recomputeDocument(doc).document);
      }
    } catch (e) {
      console.error(`[rivulet-canvas] skipped corrupt document file ${file}:`, (e as Error).message);
    }
  }
  return engine;
}


export function apply(ctx: CordisLike): () => void {
  const bridgeUrl = process.env.RCP_BRIDGE_URL;
  const bridgeToken = process.env.RCP_BRIDGE_TOKEN;
  if (bridgeUrl && (!bridgeToken || new URL(bridgeUrl).hostname !== '127.0.0.1' || new URL(bridgeUrl).protocol !== 'http:')) throw new Error('Shared bridge requires RCP_BRIDGE_TOKEN and a 127.0.0.1 HTTP URL');
  const engine = bridgeUrl ? null : createDiskEngine();
  const contexts = new Map<string, ToolContext>();
  const disposers: (() => void)[] = [];
  const grantCreated = (session: string, id: string) => {
    let allowed = sessions.get(session);
    if (!allowed) { allowed = new Set(); sessions.set(session, allowed); }
    allowed.add(id);
    touchGrant(sessions, session, id);
    sweepGrants(sessions);
    saveGrants(sessions);
  };

  const sweepTimer = setInterval(() => { if (sweepGrants(sessions) > 0) saveGrants(sessions); }, grantSweepIntervalMs());
  (sweepTimer as NodeJS.Timeout).unref?.();
  disposers.push(() => clearInterval(sweepTimer));

  const onDisposed = (payload?: unknown) => {
    const candidate = typeof payload === 'string' ? payload
      : payload && typeof payload === 'object' ? (payload as { agent?: { id?: unknown }; session?: { id?: unknown }; id?: unknown })
        : undefined;
    const sessionId = candidate && typeof candidate === 'object'
      ? (candidate.agent?.id ?? candidate.session?.id ?? candidate.id) : candidate;
    if (typeof sessionId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(sessionId)) return;
    markSessionRevoked(sessions, sessionId);
    contexts.delete(sessionId);
    saveGrants(sessions);
  };
  for (const event of ['session/disposed', 'agent/disposed']) {
    const stop = ctx.on?.(event, onDisposed);
    if (typeof stop === 'function') disposers.push(stop);
  }

  ctx.inject?.(['connection'], web => {
    web.effect(() => registerCanvasRoute(web.connection, engine, bridgeUrl, bridgeToken, sessions, contexts));
  });
  if (process.env.RCP_ENABLE_HOST_PROBE === '1') disposers.push(ctx.tools.register({
    name: 'canvas_host_probe',
    description: 'Verify the Rivulet Canvas native host card. Returns a counter probe without changing documents.',
    parameters: { type: 'object', additionalProperties: false, properties: {} },
    output: { schema: { type: 'object', properties: { probe: { type: 'boolean' } }, required: ['probe'] },
      render: () => [{ type: 'text', text: '{"probe":true}' }] },
    async execute() { return { probe: true }; },
  }));
  for (const tool of CANVAS_TOOLS) {
    const creation = ['canvas_create', 'canvas_create_intent', 'canvas_import'].includes(tool.name);
    const disposer = ctx.tools.register({
      name: tool.name,
      ...(tool.name === 'canvas_create_intent' ? { guidance: {
        order: 'TOOL_READ' as const,
        text: '用户要求在对话中绘图、展示概念图或交互画布时，直接以 canvas_create_intent 为第一步。工具已包含完整绘图能力，禁止为绘图查找文件、源码、模板、插件或调用桌面操作。空间映射用 intent.drawing.kind=mapping，注意力或带权流程用 weighted_flow。只写语义、标签、说明和示例数据。工具自动完成排版和图形。仅当用户明确要求读取特定数据或操作其他应用时才调用其他工具。',
      } } : {}),
      description: tool.description + (creation ? ' Successful inline creation is ready for a normal response. Set finishTurn only to explicitly end the turn. continueAfterCreate remains available for requested follow-up work.' : ''),
      parameters: creation ? {
        ...tool.parameters,
        properties: { ...tool.parameters.properties as object, continueAfterCreate: { type: 'boolean' }, finishTurn: { type: 'boolean' } },
      } : tool.parameters,
      output: {
        schema: tool.outputSchema,
        render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
      },
      async execute(rawArgs, exec) {
        const args = { ...rawArgs as Record<string, Json> };
        if (creation) validateTurnOptions(args);
        const continueAfterCreate = creation && args.continueAfterCreate === true;
        const finishTurn = creation && args.finishTurn === true;
        if (creation) { delete args.continueAfterCreate; delete args.finishTurn; }
        const sessionId = exec.agent?.id;
        if (!sessionId || !/^[A-Za-z0-9_-]{1,128}$/.test(sessionId)) throw new Error('A valid agent session is required');
        if (isGrantRevoked(sessions, sessionId)) throw new Error('Agent session has been disposed');
        let allowed = sessions.get(sessionId);
        if (!allowed) { allowed = new Set(); sessions.set(sessionId, allowed); }
        const requestedId = (rawArgs as { id?: unknown } | undefined)?.id;
        if (typeof requestedId === 'string' && !allowed.has(requestedId)) throw new Error('Document is not shared with this session');
        if (exec.signal?.aborted) throw new Error('Aborted');
        const activeId = typeof requestedId === 'string' ? requestedId : undefined;
        beginGrantUse(sessions, sessionId, activeId);
        sweepGrants(sessions);
        if (activeId) touchGrant(sessions, sessionId, activeId);
        try {
          if (bridgeUrl) {
            const health = await fetch(new URL('/v1/health', bridgeUrl), {
              headers: { Authorization: `Bearer ${bridgeToken}` }, signal: exec.signal,
            });
            const capabilities = health.ok ? await health.json() as { toolSchemaVersion?: string } : {};
            if (capabilities.toolSchemaVersion !== CANVAS_TOOL_SCHEMA_VERSION) {
              throw new Error('Canvas Bridge is incompatible. Stop the owned service with Stop-RivuletCanvas.cmd, run Install-RivuletCanvas.cmd again, then reopen DSH.');
            }
            const response = await fetch(new URL('/v1/tools', bridgeUrl), {
              method: 'POST', signal: exec.signal,
              headers: { Authorization: `Bearer ${bridgeToken}`, 'Content-Type': 'application/json' },
              body: JSON.stringify({ name: tool.name, args, sessionId }),
            });
            if (!response.ok) throw new Error(`Canvas bridge HTTP ${response.status}`);
            const result = await response.json() as { ok: boolean; data?: Record<string, unknown> };
            if (result.ok && result.data && ['canvas_create', 'canvas_create_intent', 'canvas_import'].includes(tool.name) && typeof result.data.id === 'string') grantCreated(sessionId, result.data.id);
            if (result.ok && result.data) result.data.storageMode = 'shared';
            if (result.ok && result.data && typeof result.data.id === 'string') {
              const base = process.env.RCP_STANDALONE_URL ?? 'http://127.0.0.1:4318/';
              result.data.workspaceUrl = workspaceUrl(base, result.data.id);
              result.data.artifact = {
                kind: 'rivulet.canvas', protocolVersion: '0.1.0',
                documentId: result.data.id, revision: result.data.revision ?? 0,
                title: result.data.title ?? 'Canvas',
                presentation: result.data.presentation ?? 'workspace',
                workspaceUrl: result.data.workspaceUrl,
                summary: String(result.data.title ?? 'Canvas'),
              };
              result.data = completeInlineCanvasWorkflow(tool.name, result.data, exec, continueAfterCreate, finishTurn);
            }
            if (result.ok && result.data) attachCapability(result.data, sessionId, allowed, requestedId);
            return JSON.parse(JSON.stringify(result));
          }
          let toolCtx = contexts.get(sessionId);
          if (!toolCtx) {
            toolCtx = createToolContext(engine!, sessionId, (docId) => {
              const allow = sessions.get(sessionId);
              return Boolean(allow?.has(docId));
            });
            contexts.set(sessionId, toolCtx);
          }
          const result = await callCanvasTool(tool.name, args, toolCtx);
          if (result.ok && result.data && typeof result.data === 'object' && 'id' in result.data && ['canvas_create', 'canvas_create_intent', 'canvas_import'].includes(tool.name)) grantCreated(sessionId, String(result.data.id));
          if (result.ok) {
            if (tool.name === 'canvas_patch' && result.data && typeof result.data === 'object' && (result.data as Record<string, unknown>).status === 'committed' && typeof args.id === 'string') persistDocument(engine!, args.id);
            if (['canvas_create', 'canvas_create_intent', 'canvas_import'].includes(tool.name) && result.data && typeof result.data === 'object' && 'id' in result.data) persistDocument(engine!, String((result.data as Record<string, unknown>).id));
          }
          if (result.ok && result.data && typeof result.data === 'object' && 'id' in result.data) {
            const data = result.data as Record<string, unknown>;
            if (typeof data.id === 'string') {
              data.storageMode = 'offline';
              data.artifact = {
                kind: 'rivulet.canvas', protocolVersion: '0.1.0', documentId: data.id,
                revision: data.revision ?? 0, title: data.title ?? 'Canvas',
                presentation: data.presentation ?? 'workspace', summary: String(data.title ?? 'Canvas'),
              };
              if (data.presentation === 'inline') {
                delete data.exportHint;
                result.data = completeInlineCanvasWorkflow(tool.name, data, exec, continueAfterCreate, finishTurn) as typeof result.data;
              } else if (['canvas_create', 'canvas_create_intent'].includes(tool.name)) {
                data.exportHint = 'Export only when the user asks to share or move this canvas to a shared workspace.';
              }
              attachCapability(result.data as Record<string, unknown>, sessionId, allowed, requestedId);
            }
          }
          if (result.ok && result.data && typeof result.data === 'object' && typeof requestedId === 'string') {
            attachCapability(result.data as Record<string, unknown>, sessionId, allowed, requestedId);
          }
          // DSH requires lossless JSON values, including on validation errors.
          return JSON.parse(JSON.stringify(result));
        } finally { endGrantUse(sessions, sessionId, activeId); }
      },
    });
    disposers.push(disposer);
  }
  console.info(`[rivulet-canvas] v${release.version} registered ${CANVAS_TOOLS.length} RCP tools (${bridgeUrl ? 'shared bridge' : 'local store'})`);
  return () => { for (const d of disposers) d(); };
}

export type { Transaction };
