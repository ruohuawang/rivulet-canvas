import { collectIdentifiers, parseExpression, type AstNode } from '@rcp/runtime';
import type { CompositionSource, Json, RcpDocument } from '@rcp/protocol';

function newId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
}

function stringifyAst(n: AstNode): string {
  switch (n.kind) {
    case 'lit': return typeof n.value === 'string' ? JSON.stringify(n.value) : String(n.value);
    case 'var': return n.name;
    case 'unary': return `(${n.op} ${stringifyAst(n.arg)})`;
    case 'binary': return `(${stringifyAst(n.left)} ${n.op} ${stringifyAst(n.right)})`;
    case 'cond': return `(${stringifyAst(n.cond)} ? ${stringifyAst(n.then)} : ${stringifyAst(n.else)})`;
    case 'call': return `${n.name}(${n.args.map(stringifyAst).join(', ')})`;
    case 'array': return `[${n.items.map(stringifyAst).join(', ')}]`;
    case 'index': return `${stringifyAst(n.target)}[${stringifyAst(n.index)}]`;
    case 'field': return `${stringifyAst(n.target)}.${n.field}`;
  }
}

function remapExpression(expr: string, varMap: Map<string, string>): string {
  const ast = parseExpression(expr);
  function walk(n: AstNode): AstNode {
    switch (n.kind) {
      case 'var': return { ...n, name: varMap.get(n.name) ?? n.name };
      case 'unary': return { ...n, arg: walk(n.arg) };
      case 'binary': return { ...n, left: walk(n.left), right: walk(n.right) };
      case 'cond': return { ...n, cond: walk(n.cond), then: walk(n.then), else: walk(n.else) };
      case 'call': return { ...n, args: n.args.map(walk) };
      case 'array': return { ...n, items: n.items.map(walk) };
      case 'index': return { ...n, target: walk(n.target), index: walk(n.index) };
      case 'field': return { ...n, target: walk(n.target) };
      default: return n;
    }
  }
  return stringifyAst(walk(ast));
}

/** Remaps every internal ID and reference so imported/duplicated documents are self-contained. */
export function remapDocumentIds(doc: RcpDocument, opts: { newDocumentId?: string; suffix?: string } = {}): RcpDocument {
  const suffix = (opts.suffix ?? Math.random().toString(36).slice(2, 8)).replace(/[^A-Za-z0-9_]/g, '_').slice(0, 16) || 'copy';
  const mapFor = (keys: Iterable<string>, prefix: string, separator = '-') => new Map([...keys].map((k, index) => [k, `${prefix}${separator}${suffix}${separator}${index}${separator}${k}`.slice(0, 128)]));
  const nodeMap = mapFor(Object.keys(doc.nodes), 'n');
  const edgeMap = mapFor(Object.keys(doc.edges), 'e');
  const compMap = mapFor(Object.keys(doc.computations), 'c');
  const annMap = mapFor(Object.keys(doc.annotations), 'a');
  const srcMap = mapFor(Object.keys(doc.sources), 's');
  // Binding paths use dot-separated identifiers, whose segments cannot contain hyphens.
  const varMap = mapFor(Object.keys(doc.variables), 'v', '_');
  const assetMap = mapFor(Object.keys(doc.assets), 'as');
  const get = (m: Map<string, string>, k: string) => m.get(k) ?? k;
  const now = new Date().toISOString();

  const nodes = Object.fromEntries(Object.entries(doc.nodes).map(([k, n]) => {
    const id = get(nodeMap, k);
    return [id, {
      ...structuredClone(n), id,
      parentId: n.parentId ? get(nodeMap, n.parentId) : null,
      sourceIds: n.sourceIds.map(s => get(srcMap, s)),
      bindings: Object.fromEntries(Object.entries(n.bindings).map(([p, v]) => {
        const parts = v.split('.');
        parts[0] = get(varMap, parts[0]);
        return [p, parts.join('.')];
      })),
      props: (() => {
        const props = structuredClone(n.props) as Record<string, Json>;
        if (props.compositionSource) {
          const source = props.compositionSource as unknown as CompositionSource;
          source.bindings = Object.fromEntries(Object.entries(source.bindings).map(([param, variable]) => [param, get(varMap, variable)]));
        }
        if (typeof props.objectId === 'string' && nodeMap.has(props.objectId)) props.objectId = get(nodeMap, props.objectId);
        if (Array.isArray(props.blocks)) {
          props.blocks = props.blocks.map(b => b && typeof b === 'object' && !Array.isArray(b) && typeof (b as Record<string, Json>).objectId === 'string' && nodeMap.has((b as Record<string, Json>).objectId as string)
            ? { ...(b as Record<string, Json>), objectId: get(nodeMap, (b as Record<string, Json>).objectId as string) } : b);
        }
        return props;
      })(),
    }];
  }));

  const edges = Object.fromEntries(Object.entries(doc.edges).map(([k, e]) => {
    const id = get(edgeMap, k);
    return [id, { ...structuredClone(e), id, source: { ...e.source, nodeId: get(nodeMap, e.source.nodeId) }, target: { ...e.target, nodeId: get(nodeMap, e.target.nodeId) } }];
  }));

  const computations = Object.fromEntries(Object.entries(doc.computations).map(([k, c]) => {
    const id = get(compMap, k);
    const inputs = structuredClone(c.inputs);
    if (c.op === 'math.expression') {
      if (typeof inputs.expression === 'string') inputs.expression = remapExpression(inputs.expression, varMap);
      if (inputs.expressions && typeof inputs.expressions === 'object' && !Array.isArray(inputs.expressions)) {
        inputs.expressions = Object.fromEntries(Object.entries(inputs.expressions as Record<string, Json>)
          .map(([out, expr]) => [get(varMap, out), typeof expr === 'string' ? remapExpression(expr, varMap) : expr]));
      }
      if (Array.isArray(inputs.dependencies)) inputs.dependencies = inputs.dependencies.map(d => typeof d === 'string' ? get(varMap, d) : d);
    } else {
      for (const key of Object.keys(inputs)) {
        if (typeof inputs[key] === 'string' && !(key in { g: 1, damping: 1 })) {
          try { inputs[key] = remapExpression(inputs[key] as string, varMap); } catch { /* literal string kept */ }
        }
      }
    }
    return [id, { ...structuredClone(c), id, outputs: c.outputs.map(o => get(varMap, o)), inputs }];
  }));

  const variables = Object.fromEntries(Object.entries(doc.variables).map(([k, v]) => [get(varMap, k), structuredClone(v)]));
  const annotations = Object.fromEntries(Object.entries(doc.annotations).map(([k, a]) => {
    const id = get(annMap, k);
    return [id, { ...structuredClone(a), id, targetId: a.targetId ? get(nodeMap, a.targetId) : null,
      ...(a.originalTargetId ? { originalTargetId: get(nodeMap, a.originalTargetId) } : {}) }];
  }));
  const sources = Object.fromEntries(Object.entries(doc.sources).map(([k, s]) => [get(srcMap, k), { ...structuredClone(s), id: get(srcMap, k) }]));
  const assets = Object.fromEntries(Object.entries(doc.assets).map(([k, a]) => [get(assetMap, k), { ...structuredClone(a), id: get(assetMap, k) }]));

  return {
    ...structuredClone(doc),
    id: opts.newDocumentId ?? newId('doc'),
    title: doc.title,
    revision: 0,
    nodes, edges, variables, computations, annotations, sources, assets,
    metadata: { ...doc.metadata, createdAt: now, updatedAt: now },
  };
}

export function collectExpressionVariables(expr: string): string[] {
  return [...collectIdentifiers(parseExpression(expr))];
}
