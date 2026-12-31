import Ajv2020 from 'ajv/dist/2020.js';
import { canonicalJson, createEmptyDocument, parseAndValidateImport, serializeYaml, type Json, type RcpDocument, type RcpNode } from '@rcp/protocol';
import { summarizeNode, getPorts } from '@rcp/components/catalog';
import { recomputeDocument } from '@rcp/runtime';
import { buildClipboardPayload, packRcanvas, remapDocumentIds, CANVAS_MIME } from '@rcp/clipboard';
import { compileIntent, IntentError, INTENT_DOCUMENT_V1_SCHEMA } from '@rcp/intent';
import { CanvasToolError, checkDocumentAccess, type CanvasTool, type ToolCallResult, type ToolContext } from './types';

function str(v: Json | undefined, fallback: string): string {
  return typeof v === 'string' ? v : fallback;
}
function num(v: Json | undefined, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

const validationOptions = { getPorts };

export const CANVAS_TOOLS: CanvasTool[] = [
  {
    name: 'canvas_create',
    description: 'Create a new Rivulet Canvas document. Returns its canonical documentId, revision and suggested presentation.',
    parameters: {
      type: 'object', additionalProperties: false,
      required: ['title'],
      properties: {
        title: { type: 'string', minLength: 1, maxLength: 512 },
        document: { type: ['string', 'object'], description: 'Optional RCP YAML/JSON text or object to initialize from' },
        presentation: { enum: ['inline', 'workspace'], description: 'Suggested presentation; user preference always wins' },
      },
    },
    outputSchema: { type: 'object', required: ['ok'], properties: { ok: { type: 'boolean' }, data: {}, error: { type: 'object' } } },
    async execute(args, ctx) {
      const title = str(args.title, 'Untitled canvas');
      let doc: RcpDocument;
      if (args.document !== undefined) {
        const raw = typeof args.document === 'string' ? args.document : canonicalJson(args.document as unknown as RcpDocument);
        const parsed = parseAndValidateImport(raw, validationOptions);
        doc = recomputeDocument(parsed.document).document; // cached values are never authoritative
        doc.id = createEmptyDocument(title).id;
        doc.title = title;
        doc.revision = 0;
      } else {
        doc = createEmptyDocument(title);
      }
      const existing = ctx.engine.readSync(doc.id);
      if (existing) throw new CanvasToolError('ID_COLLISION', `Document "${doc.id}" already exists`, false, { documentId: doc.id });
      await ctx.engine.putInitial(doc);
      return { id: doc.id, revision: doc.revision, presentation: args.presentation === 'inline' ? 'inline' : 'workspace', title: doc.title };
    },
  },
  {
    name: 'canvas_read',
    description: 'Read a document snapshot, summary or selected nodes. Pass expectedRevision from the context envelope when analyzing a selection to detect changes. Prefer summary for explanations and nodes with nodeIds for local analysis. A newly created inline canvas is already rendered; do not read the full snapshot just to display it. Never reproduce the snapshot in the final answer.',
    parameters: {
      type: 'object', additionalProperties: false, required: ['id', 'scope'],
      properties: {
        id: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,128}$' },
        scope: { enum: ['summary', 'snapshot', 'nodes'] },
        nodeIds: { type: 'array', items: { type: 'string' }, maxItems: 10000 },
        expectedRevision: { type: 'integer', minimum: 0 },
        includeLayout: { type: 'boolean' },
      },
    },
    outputSchema: { type: 'object', required: ['ok'], properties: { ok: { type: 'boolean' }, data: {}, error: { type: 'object' } } },
    async execute(args, ctx) {
      const id = str(args.id, ''); checkDocumentAccess(ctx, id);
      const doc = await ctx.engine.read(id, `agent:${ctx.sessionId}`);
      if (typeof args.expectedRevision === 'number' && args.expectedRevision !== doc.revision)
        throw new CanvasToolError('REVISION_CHANGED', 'Document changed. Refresh the selection before analysis.', false, { revision: doc.revision });
      const scope = str(args.scope, 'summary');
      if (scope === 'snapshot') return { revision: doc.revision, snapshot: doc };
      const includeLayout = args.includeLayout !== false;
      const nodes = scope === 'nodes' ? Object.values(doc.nodes).filter(n => !args.nodeIds || (args.nodeIds as string[]).includes(n.id)) : Object.values(doc.nodes);
      return {
        revision: doc.revision,
        title: doc.title,
        summary: {
          nodeCount: Object.keys(doc.nodes).length, edgeCount: Object.keys(doc.edges).length,
          variableCount: Object.keys(doc.variables).length, computationCount: Object.keys(doc.computations).length,
          annotationCount: Object.keys(doc.annotations).length, theme: doc.theme.preset,
          presentationSuggestion: doc.metadata.description?.includes('inline') ? 'inline' : 'workspace',
          compositionNodes: Object.values(doc.nodes).filter(n => n.props.compositionSource !== undefined).map(n => n.id).slice(0, 500),
          boundControls: Object.values(doc.nodes).filter(n => n.type.startsWith('control.')).slice(0, 500).map(n => {
            const variableId = n.bindings.value ?? n.bindings.checked;
            return { nodeId: n.id, variableId: variableId ?? null, value: variableId ? doc.variables[variableId]?.value ?? null : null };
          }),
          nodes: nodes.slice(0, 500).map(n => ({
            id: n.id, type: n.type, label: summarizeNode(n),
            ...(includeLayout ? { transform: n.transform } : {}),
            bindings: n.bindings, locked: n.locked, hidden: n.hidden,
          })),
          truncated: nodes.length > 500,
        },
      };
    },
  },
  {
    name: 'canvas_patch',
    description: 'Apply RFC6902 subset operations with optimistic revision check. Update bound controls through /variables/{variableId}/value; canvas_read summary lists boundControls. Sensitive Agent edits return a Ghost Edit preview for user approval.',
    parameters: {
      type: 'object', additionalProperties: false, required: ['id', 'baseRevision', 'operations'],
      properties: {
        id: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,128}$' },
        baseRevision: { type: 'integer', minimum: 0 },
        operations: { type: 'array', minItems: 1, maxItems: 5000, items: { type: 'object' } },
        reason: { type: 'string', maxLength: 1000 },
      },
    },
    outputSchema: { type: 'object', required: ['ok'], properties: { ok: { type: 'boolean' }, data: {}, error: { type: 'object' } } },
    async execute(args, ctx) {
      const id = str(args.id, ''); checkDocumentAccess(ctx, id);
      const doc = await ctx.engine.read(id, `agent:${ctx.sessionId}`);
      const operations = ((args.operations as Json[]) ?? []).map(operation => {
        if (!operation || typeof operation !== 'object' || Array.isArray(operation) || typeof operation.path !== 'string') return operation;
        const match = /^\/nodes\/([^/]+)\/props\/(value|checked)$/.exec(operation.path);
        if (!match) return operation;
        const node = doc.nodes[match[1]];
        const variableId = node?.type.startsWith('control.') ? node.bindings[match[2]] : undefined;
        if (!variableId || !doc.variables[variableId]) return operation;
        if (operation.op !== 'replace') {
          throw new CanvasToolError('BOUND_CONTROL_USE_VARIABLE', `Use /variables/${variableId}/value for bound control operations.`, false);
        }
        // Treat a control value edit as an edit to its authoritative variable.
        return { ...operation, path: `/variables/${variableId}/value` };
      });
      const result = await ctx.engine.commitTransaction({
        documentId: id,
        baseRevision: num(args.baseRevision, 0),
        actorId: `agent:${ctx.sessionId}`,
        origin: 'agent',
        operations,
      });
      if (result.status === 'committed') return { status: 'committed', revision: result.revision, transactionId: result.transactionId };
      if (result.status === 'pending') return { status: 'pending', previewId: result.previewId, baseRevision: result.baseRevision, reason: result.preview.reason, ghost: result.preview.ghost };
      if (result.status === 'conflict') return { status: 'conflict', expectedRevision: result.expectedRevision, actualRevision: result.actualRevision, summary: result.summary, retryable: true };
      throw new CanvasToolError(result.code, result.message, false);
    },
  },
  {
    name: 'canvas_select',
    description: 'Set the current selection for a document and return its revision.',
    parameters: {
      type: 'object', additionalProperties: false, required: ['id', 'nodeIds'],
      properties: {
        id: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,128}$' },
        nodeIds: { type: 'array', items: { type: 'string' }, maxItems: 10000 },
      },
    },
    outputSchema: { type: 'object', required: ['ok'], properties: { ok: { type: 'boolean' }, data: {}, error: { type: 'object' } } },
    async execute(args, ctx) {
      const id = str(args.id, ''); checkDocumentAccess(ctx, id);
      const doc = await ctx.engine.read(id, `agent:${ctx.sessionId}`);
      const ids = (args.nodeIds as string[]) ?? [];
      for (const nid of ids) if (!doc.nodes[nid]) throw new CanvasToolError('NODE_NOT_FOUND', `Node "${nid}" does not exist`, false, { nodeId: nid });
      ctx.selection.set(id, [...ids]);
      ctx.selectionRevision.set(id, doc.revision);
      const events = ctx.engine.getEvents(id);
      ctx.selectionCursor.set(id, events.nextCursor);
      return { selection: [...ids], revision: doc.revision };
    },
  },
  {
    name: 'canvas_get_selection',
    description: 'Read selected objects plus one-hop boundary relations, variables, annotations and sources bound to the current revision.',
    parameters: { type: 'object', additionalProperties: false, required: ['id'], properties: { id: { type: 'string' } } },
    outputSchema: { type: 'object', required: ['ok'], properties: { ok: { type: 'boolean' }, data: {}, error: { type: 'object' } } },
    async execute(args, ctx) {
      const id = str(args.id, ''); checkDocumentAccess(ctx, id);
      const doc = await ctx.engine.read(id, `agent:${ctx.sessionId}`);
      const selectedIds = ctx.selection.get(id) ?? [];
      const sel = new Set(selectedIds);
      const nodes: Record<string, RcpNode> = Object.fromEntries(selectedIds.map(nid => [nid, doc.nodes[nid]]).filter((entry): entry is [string, RcpNode] => Boolean(entry[1])));
      const edges = Object.values(doc.edges).filter(e => sel.has(e.source.nodeId) || sel.has(e.target.nodeId));
      const varNames = new Set(Object.values(nodes).flatMap(n => Object.values(n.bindings).map(v => v.split('.')[0])));
      const computations = Object.values(doc.computations).filter(c => c.outputs.some(o => varNames.has(o)));
      for (const c of computations) for (const dep of Object.keys(c.inputs)) if (typeof c.inputs[dep] === 'string' && doc.variables[c.inputs[dep] as string]) varNames.add(c.inputs[dep] as string);
      const variables = Object.fromEntries([...varNames].filter(v => doc.variables[v]).map(v => [v, doc.variables[v]]));
      const annotations = Object.values(doc.annotations).filter(a => a.targetId && sel.has(a.targetId));
      const sourceIds = new Set(Object.values(nodes).flatMap(n => n.sourceIds));
      const sources = Object.fromEntries(Object.entries(doc.sources).filter(([k]) => sourceIds.has(k)));
      const cursor = ctx.selectionCursor.get(id) ?? 0;
      const since = ctx.engine.getEvents(id, cursor, 100);
      const selectionRevision = ctx.selectionRevision.get(id) ?? doc.revision;
      return {
        selectedIds, revision: doc.revision, selectionRevision, stale: doc.revision !== selectionRevision,
        changesSinceSelection: since.events.map(e => ({ eventId: e.eventId, revision: e.revision, actor: e.actor, kind: e.kind, payload: e.payload })),
        context: { nodes, edges, variables, computations, annotations, sources, boundaryCount: edges.filter(e => !(sel.has(e.source.nodeId) && sel.has(e.target.nodeId))).length },
      };
    },
  },
  {
    name: 'canvas_get_events',
    description: 'Read durable revision/actor events using a cursor. Transient pointer and animation frames are never emitted.',
    parameters: {
      type: 'object', additionalProperties: false, required: ['id'],
      properties: {
        id: { type: 'string' }, cursor: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1, maximum: 500 },
      },
    },
    outputSchema: { type: 'object', required: ['ok'], properties: { ok: { type: 'boolean' }, data: {}, error: { type: 'object' } } },
    async execute(args, ctx) {
      const id = str(args.id, ''); checkDocumentAccess(ctx, id);
      const { events, nextCursor } = ctx.engine.getEvents(id, num(args.cursor, 0), num(args.limit, 100));
      return { events, nextCursor };
    },
  },
  {
    name: 'canvas_export',
    description: 'Export canonical YAML, JSON, human-readable Markdown or an asset pack for a document or selection.',
    parameters: {
      type: 'object', additionalProperties: false, required: ['id', 'format'],
      properties: {
        id: { type: 'string' }, format: { enum: ['yaml', 'json', 'markdown', 'rcanvas'] },
        scope: { enum: ['document', 'selection', 'context'], description: 'Default: document' },
      },
    },
    outputSchema: { type: 'object', required: ['ok'], properties: { ok: { type: 'boolean' }, data: {}, error: { type: 'object' } } },
    async execute(args, ctx) {
      const id = str(args.id, ''); checkDocumentAccess(ctx, id);
      const doc = await ctx.engine.read(id, `agent:${ctx.sessionId}`);
      const scope = (args.scope === 'selection' || args.scope === 'context') ? args.scope : 'document';
      const payload = buildClipboardPayload(doc, scope, ctx.selection.get(id) ?? []);
      const format = str(args.format, 'yaml');
      if (format === 'yaml') return { format, scope, text: serializeYaml(payload.document), boundaryEdges: payload.boundaryEdges };
      if (format === 'json') return { format, scope, text: canonicalJson(payload.document), boundaryEdges: payload.boundaryEdges };
      if (format === 'markdown') return { format, scope, text: payload['text/plain'], mimeCustom: CANVAS_MIME, boundaryEdges: payload.boundaryEdges };
      const bytes = await packRcanvas(payload.document, []);
      return { format: 'rcanvas', scope, assetReference: `assets/${id}.rcanvas`, byteLength: bytes.byteLength, note: 'ZIP asset pack bytes available from the local bridge' };
    },
  },
  {
    name: 'canvas_import',
    description: 'Validate and import RCP YAML/JSON or a complete Rivulet share link containing #RCPCTX1:. Pass the exact link as text without fetching it. Default creates a new document ID; explicit merge produces a user-reviewed preview.',
    parameters: {
      type: 'object', additionalProperties: false, required: ['text'],
      properties: {
        text: { type: 'string', minLength: 1 },
        mode: { enum: ['new', 'merge'], description: 'Default: new' },
        targetId: { type: 'string', description: 'Required when mode=merge' },
      },
    },
    outputSchema: { type: 'object', required: ['ok'], properties: { ok: { type: 'boolean' }, data: {}, error: { type: 'object' } } },
    async execute(args, ctx) {
      const text = str(args.text, '');
      const { document, applied } = parseAndValidateImport(text, validationOptions);
      const recomputed = recomputeDocument(document).document;
      const mode = str(args.mode, 'new');
      if (mode === 'merge') {
        const targetId = str(args.targetId, '');
        if (!targetId) return { status: 'preview', id: null, text: serializeYaml(recomputed), applied, note: 'Explicit merge requires targetId; no document was written' };
        checkDocumentAccess(ctx, targetId);
        const target = await ctx.engine.read(targetId, `agent:${ctx.sessionId}`);
        const remapped = remapDocumentIds(recomputed, { newDocumentId: targetId });
        const ops: Json[] = [];
        for (const [k, v] of Object.entries(remapped.nodes)) ops.push({ op: 'add', path: `/nodes/${k}`, value: v as unknown as Json });
        for (const [k, v] of Object.entries(remapped.edges)) ops.push({ op: 'add', path: `/edges/${k}`, value: v as unknown as Json });
        for (const [k, v] of Object.entries(remapped.variables)) ops.push({ op: 'add', path: `/variables/${k}`, value: v as unknown as Json });
        for (const [k, v] of Object.entries(remapped.computations)) ops.push({ op: 'add', path: `/computations/${k}`, value: v as unknown as Json });
        for (const [k, v] of Object.entries(remapped.sources)) ops.push({ op: 'add', path: `/sources/${k}`, value: v as unknown as Json });
        const result = await ctx.engine.commitTransaction({ documentId: targetId, baseRevision: target.revision, actorId: `agent:${ctx.sessionId}`, origin: 'agent', operations: ops });
        if (result.status === 'pending') return { status: 'pending', previewId: result.previewId, baseRevision: result.baseRevision, reason: result.preview.reason };
        if (result.status === 'conflict') return { status: 'conflict', expectedRevision: result.expectedRevision, actualRevision: result.actualRevision, summary: result.summary, retryable: true };
        return { status: result.status, revision: result.status === 'committed' ? result.revision : undefined };
      }
      const fresh = remapDocumentIds(recomputed);
      await ctx.engine.putInitial(fresh);
      return { status: 'created', id: fresh.id, title: fresh.title, revision: fresh.revision, presentation: 'inline', applied };
    },
  },
  {
    name: 'canvas_create_intent',
    description: 'Create the complete canvas directly in ONE call. For reusable responsive graphics use intent {version:1,title,controls,composition:{vars,bindings,define,root}}. Bind declared vars to control IDs and use composition root/use for reusable components. For a plane-to-surface diagram use intent {version:1,title,drawing:{kind:"mapping",intro,formula,left,right,arrow,sourcePoint,targetPoint,sourceVectors,targetVectors,curvature,notes:[{label,text}]}}. For attention or a weighted flow use {version:1,title,drawing:{kind:"weighted_flow",intro,input,output,roles:[{label,text}],steps:[{label,text}],labels,scores,dimension,weightLabel,notice}}. For other diagrams use nodes/edges or controls/compute/views. Use inline for chat. No shell, files, desktop inspection, screenshots, test canvases or exports. On validation failure correct the indicated field once.',
    parameters: {
      type: 'object', additionalProperties: false, required: ['intent'],
      properties: {
        title: { type: 'string', minLength: 1, maxLength: 512, description: 'Optional document title override' },
        labels: { type: 'object', additionalProperties: { type: 'string', minLength: 1, maxLength: 256 }, description: 'Optional labels keyed by existing node, group, control, compute or view ID. Prefer labels on each item.' },
        intent: { anyOf: [INTENT_DOCUMENT_V1_SCHEMA, { type: 'string' }], description: 'Version 1 intent object, or YAML/JSON text for existing clients.' },
        presentation: { enum: ['inline', 'workspace'], description: 'Suggested presentation; user preference always wins' },
      },
    },
    outputSchema: { type: 'object', required: ['ok'], properties: { ok: { type: 'boolean' }, data: {}, error: { type: 'object' } } },
    async execute(args, ctx) {
      let compiled;
      try {
        // The compiler needs the original composition to persist its editable source.
        // Normalizing here would expand and remove it before compilation.
        compiled = await compileIntent(args.intent, {
          now: new Date().toISOString(),
          ...(typeof args.title === 'string' ? { titleOverride: args.title } : {}),
          ...(args.labels !== undefined ? { labelOverrides: args.labels as Record<string, string> } : {}),
        });
      } catch (e) {
        if (e instanceof IntentError) {
          throw new CanvasToolError(e.code, e.message, false, { diagnostics: e.diagnostics as unknown as Json });
        }
        throw e;
      }
      if (compiled.stats.nodeCount === 0) {
        throw new CanvasToolError('INTENT_EMPTY_CONTENT', 'Include the requested nodes or dashboard controls and views in the intent.', false);
      }
      const doc = compiled.document;
      const existing = ctx.engine.readSync(doc.id);
      if (existing) throw new CanvasToolError('ID_COLLISION', `Document "${doc.id}" already exists`, false, { documentId: doc.id });
      await ctx.engine.putInitial(doc);
      return {
        id: doc.id,
        revision: doc.revision,
        title: doc.title,
        presentation: args.presentation === 'workspace' ? 'workspace' : 'inline',
        warnings: compiled.warnings as unknown as Json,
        stats: compiled.stats as unknown as Json,
        compositionNodes: Object.values(doc.nodes).filter(n => n.props.compositionSource !== undefined).map(n => n.id) as unknown as Json,
      };
    },
  },
];

const ajv = new Ajv2020({ allErrors: true, strict: false, validateFormats: false });
const validators = new Map(CANVAS_TOOLS.map(t => [t.name, ajv.compile(t.parameters)]));

export function getCanvasTool(name: string): CanvasTool | undefined {
  return CANVAS_TOOLS.find(t => t.name === name);
}

export async function callCanvasTool(name: string, args: Record<string, Json>, ctx: ToolContext): Promise<ToolCallResult> {
  const tool = getCanvasTool(name);
  if (!tool) return { ok: false, error: { code: 'UNKNOWN_TOOL', message: `Unknown canvas tool "${name}"`, retryable: false } };
  const validator = validators.get(name)!;
  if (name === 'canvas_create_intent' && args.intent && typeof args.intent === 'object' && !Array.isArray(args.intent)
      && args.intent.drawing !== undefined && args.intent.presentation !== undefined) {
    const { presentation, ...intent } = args.intent;
    if (args.presentation !== undefined && args.presentation !== presentation) {
      return { ok: false, error: { code: 'INVALID_ARGS', message: 'Conflicting presentation values', retryable: false } };
    }
    args = { ...args, intent, presentation };
  }
  const objectIntent = name === 'canvas_create_intent' && typeof args.intent === 'object' && args.intent !== null;
  if (!validator(args)) {
    const detail = validator.errors?.filter(e => e.keyword !== 'oneOf' && e.keyword !== 'not' &&
      !(objectIntent && e.instancePath === '/intent' && (e.keyword === 'anyOf' || e.keyword === 'type')))
      .slice(0, 8)
      .map(e => `${e.instancePath || '/'} ${e.message}${e.keyword === 'additionalProperties' ? `: ${String(e.params.additionalProperty)}` : ''}`).join('; ');
    const hint = name === 'canvas_create_intent' ? ' Provide an intent generated from the request.' : '';
    return { ok: false, error: { code: 'INVALID_ARGS', message: (detail || 'Provide an intent generated from the request.') + hint, retryable: false } };
  }
  try {
    const value = await tool.execute(args, ctx);
    return { ok: true, data: JSON.parse(JSON.stringify(value)) as Json };
  } catch (e) {
    if (e instanceof CanvasToolError) return { ok: false, error: e.toJSON() };
    return { ok: false, error: { code: 'TOOL_EXECUTION_ERROR', message: (e as Error).message, retryable: true } };
  }
}
