import { randomUUID } from 'node:crypto';
import type { DocumentEngine } from '@rcp/core';
import { persistDocument, beginGrantUse, endGrantUse, isGrantRevoked, touchGrant } from './plugin-store';
import { redactDocumentCredentials } from '@rcp/clipboard';
import { callCanvasTool, createToolContext } from '@rcp/agent-tools';
import type { Json } from '@rcp/protocol';
import { isWritableInlineValue } from './inline-values';
import { validCanvasCapability } from './capability';

/** DSH Connection authenticates exact Fetch routes and admits owner peers only. */
export interface CanvasConnection {
  fetch: { register(route: {
    path: string; methods: string[]; requestBody: 'buffered';
    fetch: (request: Request) => Promise<Response>;
  }): () => void | Promise<void> };
}

export function registerCanvasRoute(connection: CanvasConnection, engine: DocumentEngine | null,
  bridgeUrl: string | undefined, bridgeToken: string | undefined,
  sessions: Map<string, Set<string>>, contexts: Map<string, ReturnType<typeof createToolContext>>) {
  const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
  async function bridge(path: string, body?: unknown) {
    const response = await fetch(new URL(path, bridgeUrl), {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${bridgeToken}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const value = await response.json();
    if (!response.ok && !(value && typeof value === 'object' && 'status' in value)) throw new Error('Bridge request failed');
    return value;
  }
  return connection.fetch.register({ path: '/api/rivulet-canvas', methods: ['POST'], requestBody: 'buffered', async fetch(request) {
    if (request.headers.get('x-rivulet-canvas') !== '1') return json({ error: 'Invalid request header' }, 403);
    const origin = request.headers.get('origin');
    if (origin) {
      try {
        if (new URL(origin).host !== request.headers.get('host')) return json({ error: 'Invalid origin' }, 403);
      } catch { return json({ error: 'Invalid origin' }, 403); }
    }
    try {
      const text = await request.text();
      if (text.length > 65536) return json({ error: 'Request too large' }, 413);
      const input = JSON.parse(text) as { action?: string; id?: string; session?: string; revision?: number;
        values?: Record<string, unknown>; previewId?: string; nodeIds?: string[] };
      const { action, id, session } = input;
      if (!id || !/^[A-Za-z0-9_-]{1,128}$/.test(id) || !session || !/^[A-Za-z0-9_-]{1,128}$/.test(session)
        || !['read', 'values', 'accept', 'reject', 'undo', 'select'].includes(action ?? '')) return json({ error: 'Invalid request' }, 400);
      // Capability expiry is checked here; revocation is tracked in the grant store.
      if (!sessions.get(session)?.has(id) || isGrantRevoked(sessions, session)
        || !validCanvasCapability(session, id, request.headers.get('x-rivulet-capability')))
        return json({ error: 'Canvas access denied' }, 403);
      const base = `/v1/documents/${encodeURIComponent(id)}`;
      beginGrantUse(sessions, session, id);
      try {
        touchGrant(sessions, session, id);
        if (action === 'read') {
          const doc = bridgeUrl ? await bridge(base) : await engine!.read(id);
          return json({ document: redactDocumentCredentials(doc) });
        }
        if (action === 'values') {
          const doc = bridgeUrl ? await bridge(base) : await engine!.read(id);
          if (!Number.isInteger(input.revision) || !input.values || typeof input.values !== 'object' || Array.isArray(input.values)) throw new Error('Invalid values');
          const entries = Object.entries(input.values);
          if (!entries.length || entries.length > 100) throw new Error('Invalid values');
          const validated: [string, Json][] = [];
          for (const [key, value] of entries) {
            if (!/^[A-Za-z0-9_-]+$/.test(key) || !Object.hasOwn(doc.variables, key)
              || !isWritableInlineValue(doc, key, value)) throw new Error('Invalid variable');
            validated.push([key, value]);
          }
          const tx = { id: randomUUID(), documentId: id, baseRevision: input.revision!, actorId: 'local-user', origin: 'user' as const,
            operations: validated.map(([key, value]) => ({ op: 'replace' as const, path: `/variables/${key}/value`, value })) };
          const result = bridgeUrl ? await bridge(base + '/transactions', tx) : await engine!.commitTransaction(tx);
          if (!bridgeUrl && result.status === 'committed') persistDocument(engine!, id);
          return json(result);
        }
        if (action === 'select') {
          const ids = input.nodeIds;
          if (!Array.isArray(ids) || ids.length > 1000 || ids.some(n => typeof n !== 'string')) throw new Error('Invalid selection');
          let context = contexts.get(session);
          if (!context && !bridgeUrl) {
            context = createToolContext(engine!, session, docId => Boolean(sessions.get(session)?.has(docId))); contexts.set(session, context);
          }
          const result = bridgeUrl ? await bridge('/v1/tools', { name: 'canvas_select', args: { id, nodeIds: ids }, sessionId: session })
            : await callCanvasTool('canvas_select', { id, nodeIds: ids }, context!);
          return json(result);
        }
        if (action === 'undo') {
          const result = bridgeUrl ? await bridge(base + '/undo', {}) : await engine!.undo(id);
          if (!bridgeUrl && result.status === 'committed') persistDocument(engine!, id);
          return json(result);
        }
        if (!input.previewId || !/^[A-Za-z0-9_-]{1,128}$/.test(input.previewId)) throw new Error('Invalid preview');
        const preview = input.previewId;
        let result: unknown;
        if (bridgeUrl) result = await bridge(base + `/previews/${preview}/${action}`, {});
        else {
          const current = engine!.getPreview(preview);
          if (!current || current.tx.documentId !== id) throw new Error('Preview not found');
          result = action === 'accept' ? await engine!.acceptPreview(preview) : { rejected: engine!.rejectPreview(preview) };
          if (action === 'accept' && (result as { status?: string }).status === 'committed') persistDocument(engine!, id);
        }
        return json(result);
      } finally { endGrantUse(sessions, session, id); }
    } catch { return json({ error: 'Canvas request failed' }, 400); }
  } });
}
