import { buildPlan } from '@rcp/runtime';
import type { Annotation, RcpDocument, RcpEdge, RcpNode, Variable } from '@rcp/protocol';

export interface BoundaryEdge {
  id: string;
  from: string;
  to: string;
  kind: 'incoming' | 'outgoing';
  edgeKind: RcpEdge['kind'];
}

export interface SelectionClosure {
  document: RcpDocument;
  boundaryEdges: BoundaryEdge[];
}

function collectDescendants(doc: RcpDocument, ids: string[]): Set<string> {
  const out = new Set(ids);
  let grew = true;
  while (grew) {
    grew = false;
    for (const n of Object.values(doc.nodes)) {
      if (n.parentId && out.has(n.parentId) && !out.has(n.id)) { out.add(n.id); grew = true; }
    }
  }
  return out;
}

function collectAncestors(doc: RcpDocument, ids: Set<string>): Set<string> {
  const out = new Set(ids);
  for (const id of ids) {
    let cur = doc.nodes[id]?.parentId ?? null;
    while (cur && !out.has(cur)) {
      out.add(cur);
      cur = doc.nodes[cur]?.parentId ?? null;
    }
  }
  return out;
}

const SECRET_QUERY = /^(api[-_]?key|key|token|access[-_]?token|refresh[-_]?token|secret|client[-_]?secret|password|passwd|auth|authorization|signature|sig|credential)$/i;
const SECRET_PROP = /^(api[-_]?key|token|access[-_]?token|refresh[-_]?token|secret|client[-_]?secret|password|passwd|authorization|auth[-_]?token|private[-_]?key)$/i;

export function scrubSourceUri(uri: string | undefined): string | undefined {
  if (!uri) return uri;
  try {
    const u = new URL(uri);
    if (u.username || u.password) { u.username = ''; u.password = ''; }
    for (const k of [...u.searchParams.keys()]) if (SECRET_QUERY.test(k)) u.searchParams.delete(k);
    return u.toString();
  } catch {
    return uri.replace(/\/\/[^/@\s]+:[^/@\s]+@/, '//');
  }
}

/** Remove credential-like properties and URL secrets from a portable document copy. */
export function redactDocumentCredentials(doc: RcpDocument): RcpDocument {
  const out = structuredClone(doc);
  for (const s of Object.values(out.sources)) {
    if (s.uri) s.uri = scrubSourceUri(s.uri);
    if (s.notes) s.notes = s.notes.replace(/\b(Bearer\s+[A-Za-z0-9._-]{12,})\b/gi, 'Bearer [REDACTED]');
  }
  const scrubRecord = (rec: Record<string, unknown>) => {
    for (const k of Object.keys(rec)) {
      if (SECRET_PROP.test(k)) delete rec[k];
      else if (rec[k] && typeof rec[k] === 'object') scrubRecord(rec[k] as Record<string, unknown>);
    }
  };
  for (const n of Object.values(out.nodes)) { scrubRecord(n.props); scrubRecord(n.style); }
  for (const e of Object.values(out.edges)) scrubRecord(e.props);
  return out;
}

/** Upstream dependency closure: producers of bound variables plus every transitive input dependency. */
function computeUpstreamDependencies(doc: RcpDocument, rootVars: Iterable<string>): { vars: Set<string>; comps: Set<string> } {
  const vars = new Set<string>([...rootVars].filter(v => Boolean(doc.variables[v])));
  const comps = new Set<string>();
  let plan: ReturnType<typeof buildPlan> | null = null;
  try { plan = buildPlan(doc); } catch { plan = null; }
  const queue = [...vars];
  while (queue.length) {
    const v = queue.shift()!;
    if (plan) {
      const prodId = plan.producers.get(v);
      if (prodId) {
        comps.add(prodId);
        const prod = doc.computations[prodId];
        // A computation's full outputs array must reference declared variables.
        for (const o of prod?.outputs ?? []) if (doc.variables[o] && !vars.has(o)) { vars.add(o); queue.push(o); }
        for (const dep of plan.dependenciesByComp.get(prodId) ?? []) {
          if (doc.variables[dep] && !vars.has(dep)) { vars.add(dep); queue.push(dep); }
        }
        continue;
      }
    }
    // Fallback when plan is unavailable: single-hop direct variable references in computation inputs.
    for (const comp of Object.values(doc.computations)) {
      if (!comp.outputs.includes(v)) continue;
      comps.add(comp.id);
      for (const o of comp.outputs) if (doc.variables[o] && !vars.has(o)) { vars.add(o); queue.push(o); }
      const visit = (raw: unknown) => {
        if (typeof raw === 'string' && doc.variables[raw] && !vars.has(raw)) { vars.add(raw); queue.push(raw); }
        else if (raw && typeof raw === 'object') for (const x of Object.values(raw)) visit(x);
        else if (Array.isArray(raw)) for (const x of raw) visit(x);
      };
      for (const raw of Object.values(comp.inputs)) visit(raw);
    }
  }
  return { vars, comps };
}

export function extractSelection(doc: RcpDocument, selectedIds: string[]): SelectionClosure {
  const explicit = selectedIds.filter(id => Boolean(doc.nodes[id]));
  const includedNodeIds = collectAncestors(doc, collectDescendants(doc, explicit));
  const nodes: Record<string, RcpNode> = {};
  for (const id of includedNodeIds) {
    nodes[id] = structuredClone(doc.nodes[id]);
    // A selection is a static snapshot. Its source can depend on elements
    // outside the selection, so never claim that the source is closed.
    delete nodes[id].props.compositionSource;
  }

  const boundaryEdges: BoundaryEdge[] = [];
  const edges: Record<string, RcpEdge> = {};
  for (const [id, edge] of Object.entries(doc.edges)) {
    const srcIn = includedNodeIds.has(edge.source.nodeId);
    const dstIn = includedNodeIds.has(edge.target.nodeId);
    if (srcIn && dstIn) edges[id] = structuredClone(edge);
    else if (srcIn || dstIn) boundaryEdges.push({
      id, from: edge.source.nodeId, to: edge.target.nodeId,
      kind: srcIn ? 'outgoing' : 'incoming', edgeKind: edge.kind,
    });
  }

  const rootVars = new Set<string>();
  for (const n of Object.values(nodes)) {
    for (const varRef of Object.values(n.bindings)) rootVars.add(varRef.split('.')[0]);
    // Preserve the current input variables for the static snapshot.
  }
  // Upstream producers and transitive input dependencies via DAG plan (never downstream consumers).
  const { vars: includedVars, comps: includedComps } = computeUpstreamDependencies(doc, rootVars);
  // Also include computations explicitly referenced by kept workflow nodes via props.computationId (optional metadata).
  for (const n of Object.values(nodes)) {
    const cid = n.props.computationId;
    if (typeof cid === 'string' && doc.computations[cid]) {
      const extra = computeUpstreamDependencies(doc, doc.computations[cid].outputs);
      for (const v of extra.vars) includedVars.add(v);
      for (const c of extra.comps) includedComps.add(c);
    }
  }
  const computations = Object.fromEntries(Object.entries(doc.computations).filter(([id]) => includedComps.has(id)).map(([k, v]) => [k, structuredClone(v)]));
  const variablesOut: Record<string, Variable> = Object.fromEntries(Object.entries(doc.variables).filter(([k]) => includedVars.has(k)).map(([k, v]) => [k, structuredClone(v)]));
  const annotations: Record<string, Annotation> = Object.fromEntries(Object.entries(doc.annotations)
    .filter(([, a]) => (a.targetId && includedNodeIds.has(a.targetId)) || (a.originalTargetId && includedNodeIds.has(a.originalTargetId)))
    .map(([k, v]) => [k, structuredClone(v)]));
  const sourceIds = new Set(Object.values(nodes).flatMap(n => n.sourceIds));
  const sources = Object.fromEntries(Object.entries(doc.sources).filter(([k]) => sourceIds.has(k)).map(([k, v]) => [k, structuredClone(v)]));
  const subset: RcpDocument = {
    ...structuredClone(doc), title: `${doc.title} · selection`, nodes, edges, variables: variablesOut, computations, annotations, sources, assets: {},
  };
  return { document: redactDocumentCredentials(subset), boundaryEdges };
}
