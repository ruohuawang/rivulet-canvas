import { createEmptyDocument, ID_PATTERN, validateDocument, type Json, type RcpDocument, type RcpEdge, type RcpNode } from '@rcp/protocol';
import { recomputeDocument } from '@rcp/runtime';
import {
  layoutGraph, measureNode, routeEdges,
  type Diagnostic, type LayoutNode, type MeasureSpec, type Size,
} from '@rcp/layout';
import { parseIntentInput } from './parse';
import { normalizeIntent } from './normalize';
import { validateIntent, type NormalizedIntent } from './validate';
import { lowerDynamics } from './dynamics';
import { compileBoundComposition, recomputeCompositions } from './composition-source';
import {
  IntentError, type CompileOptions, type CompileResult, type CompileStats, type DynamicNodeSpec,
} from './types';

interface PlannedNode {
  id: string;
  type: string;
  kind: 'node' | 'control' | 'view';
  group?: string;
  locked: boolean;
  position?: { x: number; y: number };
  order: number;
  measure: MeasureSpec;
  props: Record<string, Json>;
  bindings: Record<string, string>;
  fixedSize?: Size;
  autoSize?: boolean;
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

function toDiagnostic(code: string, path: string, message: string, hint?: string): Diagnostic {
  return { code, severity: 'error', path, message, ...(hint ? { hint } : {}) };
}

function dynamicNodeToPlanned(spec: DynamicNodeSpec): PlannedNode {
  const measure: MeasureSpec = {
    ...spec.measure,
    ...(spec.size ? { width: spec.size.width, height: spec.size.height, sizing: 'fixed' as const } : {}),
  };
  return {
    id: spec.id,
    type: spec.type,
    kind: spec.kind,
    ...(spec.group ? { group: spec.group } : {}),
    locked: false,
    order: spec.kind === 'control' ? 0 : 1,
    measure,
    props: spec.props,
    bindings: spec.bindings,
    ...(spec.size ? { fixedSize: spec.size } : {}),
  };
}

function measurePlanned(node: PlannedNode): Promise<Size> {
  if (node.fixedSize) return Promise.resolve({ width: Math.ceil(node.fixedSize.width), height: Math.ceil(node.fixedSize.height) });
  const spec = node.measure;
  if (spec.sizing === 'fixed' && spec.width && spec.height) {
    return Promise.resolve({ width: Math.ceil(spec.width), height: Math.ceil(spec.height) });
  }
  return measureNode(spec).then(size => ({
    width: Math.ceil(Math.max(1, size.width)),
    height: Math.ceil(Math.max(1, size.height)),
  }));
}

function edgeProps(label: string | undefined, route: unknown): Record<string, Json> {
  const props: Record<string, Json> = {};
  if (label) props.label = label;
  if (route) props.route = route as Json;
  return props;
}

/** Compile a V0.7 intent document (YAML/JSON text or object) into a validated RCP document. Pure; no I/O, no DOM. */
export async function compileIntent(input: unknown, options: CompileOptions = {}): Promise<CompileResult> {
  const totalStart = Date.now();
  const limits = options.limits ?? {};
  const { value, bytes } = parseIntentInput(input, limits);
  const normalized = normalizeIntent(value);
  if (options.titleOverride !== undefined || options.labelOverrides !== undefined) {
    if (!normalized || typeof normalized !== 'object' || Array.isArray(normalized)) {
      throw new IntentError('Intent must be an object', [{ code: 'INVALID_ARGS', severity: 'error', path: '/', message: 'Intent must be an object' }]);
    }
    const editable = normalized as import('./types').IntentDocumentV1;
    if (options.titleOverride !== undefined) editable.title = options.titleOverride;
    const items = [editable.groups, editable.nodes, editable.controls, editable.compute, editable.views]
      .flatMap<{ id: string; label?: string }>(items => Array.isArray(items) ? items : []);
    for (const [id, label] of Object.entries(options.labelOverrides ?? {})) {
      const item = items.find(x => x && x.id === id);
      if (!item) {
        const message = 'Unknown label id: ' + id + '. Available IDs: ' + items.map(x => x?.id).filter(Boolean).join(', ');
        throw new IntentError(message, [{ code: 'UNKNOWN_LABEL_ID', severity: 'error', path: '/labels/' + id, message }]);
      }
      item.label = label;
    }
  }
  const intent: NormalizedIntent = validateIntent(normalized, limits);

  if (options.documentId !== undefined && !ID_PATTERN.test(options.documentId)) {
    throw new IntentError(`Invalid documentId "${options.documentId}"`, [toDiagnostic('INVALID_DOCUMENT_ID', '/documentId', `documentId must match ${ID_PATTERN.source}`)]);
  }

  // ---- Dynamics lowering (controls / compute / views) ----
  const hasDynamics = intent.controls.length > 0 || intent.compute.length > 0 || intent.views.length > 0;
  const dynamics = hasDynamics
    ? lowerDynamics({ controls: intent.controls, compute: intent.compute, views: intent.views, limits })
    : { nodes: [], variables: {}, computations: {}, bindings: {}, edges: [], warnings: [] };
  const warnings: Diagnostic[] = [...dynamics.warnings];

  // ---- Plan nodes ----
  const planned: PlannedNode[] = [];
  const seenNodeIds = new Set<string>();
  const groupIds = new Set(intent.groups.map(g => g.id));

  for (const g of intent.groups) {
    if (seenNodeIds.has(g.id)) throw new IntentError(`Group id "${g.id}" collides with another node id`, [toDiagnostic('INTENT_DUPLICATE_ID', `/groups/${g.id}`, `Group id "${g.id}" collides with another node id`)]);
    seenNodeIds.add(g.id);
  }
  for (const n of intent.nodes) {
    const fixed = n.width !== undefined && n.height !== undefined;
    planned.push({
      id: n.id,
      type: n.kind === 'text' ? 'primitive.text' : 'primitive.rect',
      kind: 'node',
      ...(n.group ? { group: n.group } : {}),
      locked: n.locked,
      ...(n.x !== undefined && n.y !== undefined ? { position: { x: n.x, y: n.y } } : {}),
      order: 2,
      measure: {
        kind: 'node',
        variant: n.kind === 'text' ? 'text' : 'card',
        label: n.label,
        ...(n.description ? { description: n.description } : {}),
        ...(fixed ? { width: n.width, height: n.height, sizing: 'fixed' as const } : {}),
      },
      props: n.kind === 'text'
        ? { label: n.label, text: n.label, fontSize: 14, align: 'left', bold: false }
        : { label: n.label, ...(n.description ? { description: n.description } : {}) },
      bindings: {},
      ...(fixed ? { fixedSize: { width: n.width!, height: n.height! } } : { autoSize: true }),
    });
  }
  for (const dn of dynamics.nodes) {
    if (seenNodeIds.has(dn.id)) {
      throw new IntentError(`Dynamic node id "${dn.id}" collides with an existing node or group id`, [toDiagnostic('INTENT_DUPLICATE_ID', `/nodes/${dn.id}`, `Node id "${dn.id}" collides with an existing node, control, view or group id`)]);
    }
    if (dn.group && !groupIds.has(dn.group)) {
      throw new IntentError(`Node "${dn.id}" references unknown group "${dn.group}"`, [toDiagnostic('INTENT_DANGLING_REF', `/nodes/${dn.id}/group`, `Group "${dn.group}" does not exist`)]);
    }
    seenNodeIds.add(dn.id);
    planned.push(dynamicNodeToPlanned(dn));
  }

  // ---- Measure ----
  const measureStart = Date.now();
  const sizes = await Promise.all(planned.map(measurePlanned));
  const sizeById = new Map<string, Size>();
  planned.forEach((n, i) => sizeById.set(n.id, sizes[i]));
  const groupSizes = await Promise.all(intent.groups.map(g => measureNode({ kind: 'group', label: g.label, variant: 'group' })));
  const groupSizeById = new Map<string, Size>();
  intent.groups.forEach((g, i) => groupSizeById.set(g.id, groupSizes[i]));
  const measureMs = Date.now() - measureStart;

  // ---- Layout ----
  const layoutStart = Date.now();
  const direction = intent.layout.direction;
  const layoutNodes: LayoutNode[] = planned.map(n => ({
    id: n.id,
    size: sizeById.get(n.id)!,
    ...(n.group ? { group: n.group } : {}),
    locked: n.locked,
    ...(n.position ? { position: n.position } : {}),
    order: n.order,
    kind: n.kind,
  }));
  const layoutResult = await layoutGraph({
    direction,
    nodes: layoutNodes,
    groups: intent.groups.map(g => ({ id: g.id, label: g.label, ...(g.parent ? { parent: g.parent } : {}) })),
    edges: intent.edges.map(e => ({ id: e.id, from: e.from, to: e.to })),
    ...(intent.layout.nodeGap !== undefined || intent.layout.groupGap !== undefined
      ? { spacing: { ...(intent.layout.nodeGap !== undefined ? { node: intent.layout.nodeGap } : {}), ...(intent.layout.groupGap !== undefined ? { group: intent.layout.groupGap } : {}) } }
      : {}),
    columns: intent.layout.columns,
  });
  // Enforce minimum group box so labels never clip.
  for (const g of intent.groups) {
    const rect = layoutResult.groups[g.id];
    if (!rect) continue;
    const labelSize = groupSizeById.get(g.id)!;
    rect.width = Math.max(rect.width, labelSize.width + 24);
    rect.height = Math.max(rect.height, labelSize.height + 8);
  }
  warnings.push(...layoutResult.warnings);
  const layoutMs = Date.now() - layoutStart;

  // ---- Route flow edges ----
  const routeStart = Date.now();
  const routeNodes = planned
    .map(n => ({ id: n.id, rect: layoutResult.nodes[n.id], ...(n.group ? { group: n.group } : {}) }))
    .filter((n): n is { id: string; rect: NonNullable<typeof n.rect>; group?: string } => Boolean(n.rect))
    .map(n => ({ id: n.id, rect: { x: n.rect.x, y: n.rect.y, width: n.rect.width, height: n.rect.height }, ...(n.group ? { group: n.group } : {}) }));
  const routeResult = routeEdges({
    nodes: routeNodes,
    edges: intent.edges.map(e => ({
      id: e.id,
      source: { nodeId: e.from, portId: 'out' },
      target: { nodeId: e.to, portId: 'in' },
      kind: e.kind,
    })),
    clearance: 8,
    groupIds: intent.groups.map(g => g.id),
  });
  warnings.push(...routeResult.warnings);
  const routeMs = Date.now() - routeStart;

  // ---- Assemble RCP document ----
  const docId = options.documentId ?? `doc-${Math.random().toString(36).slice(2, 12)}`;
  const now = options.now ?? new Date().toISOString();
  const doc: RcpDocument = createEmptyDocument(intent.title, docId);
  doc.metadata = { createdAt: now, updatedAt: now, ...(intent.description ? { description: intent.description } : {}) };
  doc.theme = { preset: intent.theme, overrides: {} };

  for (const g of intent.groups) {
    const rect = layoutResult.groups[g.id];
    if (!rect) continue;
    const node: RcpNode = {
      id: g.id,
      type: 'primitive.group',
      componentVersion: 1,
      parentId: null,
      transform: { x: round2(rect.x), y: round2(rect.y), width: round2(Math.max(1, rect.width)), height: round2(Math.max(1, rect.height)), rotation: 0 },
      z: 0,
      locked: false,
      hidden: false,
      props: { label: g.label },
      style: {},
      bindings: {},
      sourceIds: [],
    };
    doc.nodes[node.id] = node;
  }

  for (const n of planned) {
    const rect = layoutResult.nodes[n.id];
    if (!rect) continue;
    const node: RcpNode = {
      id: n.id,
      type: n.type,
      componentVersion: 1,
      parentId: null,
      transform: { x: round2(rect.x), y: round2(rect.y), width: round2(Math.max(1, rect.width)), height: round2(Math.max(1, rect.height)), rotation: 0 },
      z: 10,
      locked: n.locked,
      hidden: false,
      props: n.props,
      style: n.autoSize ? { autoSize: true } : {},
      bindings: n.bindings,
      sourceIds: [],
    };
    doc.nodes[node.id] = node;
  }

  for (const e of intent.edges) {
    const routed = routeResult.edges[e.id];
    let routeProp: Json | undefined;
    if (routed && routed.points.length >= 2) {
      routeProp = {
        points: routed.points.map(p => [round2(p.x), round2(p.y)] as Json),
        sourceSide: routed.sourceSide,
        targetSide: routed.targetSide,
        routed: routed.routed,
      };
    }
    const edge: RcpEdge = {
      id: e.id,
      source: { nodeId: e.from, portId: 'out' },
      target: { nodeId: e.to, portId: 'in' },
      kind: e.kind === 'data' ? 'data' : 'visual',
      props: edgeProps(e.label, routeProp),
    };
    doc.edges[edge.id] = edge;
  }

  doc.variables = dynamics.variables;
  doc.computations = dynamics.computations;

  // ---- Evaluate initial dynamic state ----
  if (Object.keys(doc.computations).length > 0) {
    const recomputed = recomputeDocument(doc, { budgetMs: 2000 });
    const errs = Object.entries(recomputed.errors);
    if (errs.length) {
      const diagnostics = errs.map(([cid, message]) => toDiagnostic('COMPUTE_ERROR', `/compute/${cid}`, message, 'Check expressions, control ranges and iteration/sample limits.'));
      throw new IntentError(`Initial computation failed: ${errs[0][1]}`, diagnostics, 'COMPUTE_ERROR');
    }
    doc.variables = recomputed.document.variables;
  }

  if (value && typeof value === 'object' && 'composition' in value && doc.nodes.diagram) {
    const compiled = compileBoundComposition(value.composition, doc.variables);
    doc.nodes.diagram.props.compositionSource = compiled.source as unknown as Json;
    Object.assign(doc, recomputeCompositions(doc));
  }

  // ---- Final RCP validation ----
  const validation = validateDocument(doc);
  if (!validation.valid) {
    const diagnostics = validation.errors.map(issue => toDiagnostic('RCP_INVALID', issue.path, issue.message));
    throw new IntentError(`Compiled document failed RCP validation: ${validation.errors[0].message}`, diagnostics, 'RCP_INVALID');
  }

  const stats: CompileStats = {
    inputBytes: bytes,
    dslNodes: intent.nodes.length,
    dslEdges: intent.edges.length,
    dslGroups: intent.groups.length,
    nodeCount: Object.keys(doc.nodes).length,
    edgeCount: Object.keys(doc.edges).length,
    groupCount: intent.groups.length,
    controlCount: dynamics.nodes.filter(n => n.kind === 'control').length,
    viewCount: dynamics.nodes.filter(n => n.kind === 'view').length,
    variableCount: Object.keys(doc.variables).length,
    computationCount: Object.keys(doc.computations).length,
    measureMs,
    layoutMs,
    routeMs,
    totalMs: Date.now() - totalStart,
    direction,
  };
  return { document: doc, warnings, stats };
}
