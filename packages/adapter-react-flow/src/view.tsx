import React, { useEffect, useRef, useState } from 'react';
import { ReactFlow, Background, Controls, Handle, Position, applyNodeChanges, type Node, type Edge, type NodeChange, type Connection } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import type { PatchOperation, RcpDocument } from '@rcp/protocol';
import { worldMatrix, worldDeltaToParentLocal, selectionMoveRoots } from '@rcp/scene';

type FlowNode = Node<{ label: string; rotation: number }, 'rcp'>;

export function mapFlowGraph(doc: RcpDocument): { nodes: FlowNode[]; edges: Edge[] } {
  const nodes: FlowNode[] = Object.values(doc.nodes).filter(n => !n.hidden).map(n => {
    const m = worldMatrix(n, doc.nodes);
    return { id: n.id, type: 'rcp', position: { x: m[4], y: m[5] },
      data: { label: String(n.props.label ?? n.props.text ?? n.type), rotation: Math.atan2(m[1], m[0]) * 180 / Math.PI },
      draggable: !n.locked, deletable: false, style: { width: n.transform.width, minHeight: n.transform.height } };
  });
  const ids = new Set(nodes.map(n => n.id));
  const edges: Edge[] = Object.values(doc.edges).filter(e => ids.has(e.source.nodeId) && ids.has(e.target.nodeId)).map(e => ({
    id: e.id, source: e.source.nodeId, target: e.target.nodeId, sourceHandle: e.source.portId, targetHandle: e.target.portId,
    type: 'smoothstep', label: typeof e.props.label === 'string' ? e.props.label : undefined,
  }));
  return { nodes, edges };
}

/** Sidecar RCP data stays in the canonical document. Only explicit position edits are returned. */
export function flowMoveOperations(doc: RcpDocument, nodes: FlowNode[]): PatchOperation[] {
  const roots = new Set(selectionMoveRoots(nodes.map(n => n.id), doc.nodes));
  return nodes.filter(n => roots.has(n.id)).flatMap(n => {
    const original = doc.nodes[n.id];
    if (!original || original.locked) return [];
    const m = worldMatrix(original, doc.nodes);
    const delta = worldDeltaToParentLocal(original.parentId, doc.nodes, n.position.x - m[4], n.position.y - m[5]);
    if (Math.abs(delta.x) + Math.abs(delta.y) < 0.001) return [];
    return [
      { op: 'replace' as const, path: `/nodes/${n.id}/transform/x`, value: original.transform.x + delta.x },
      { op: 'replace' as const, path: `/nodes/${n.id}/transform/y`, value: original.transform.y + delta.y },
    ];
  });
}

function RcpFlowNode({ data }: { data: FlowNode['data'] }) {
  return <div style={{ width: '100%', minHeight: 'inherit', boxSizing: 'border-box', border: '1px solid var(--rc-border)', borderRadius: 10,
    background: 'var(--rc-surface)', color: 'var(--rc-text)', padding: 12, display: 'grid', placeItems: 'center' }}>
    <Handle type="target" position={Position.Left} id="in" />
    {data.label}
    <Handle type="source" position={Position.Right} id="out" />
  </div>;
}
const nodeTypes = { rcp: RcpFlowNode };

/** Optional workspace editor. Dragging is transient and commits once against the starting revision. */
export function FlowEditor({ document: doc, onCommit }: {
  document: RcpDocument; onCommit: (ops: PatchOperation[], baseRevision: number) => void;
}) {
  const [graph, setGraph] = useState(() => mapFlowGraph(doc));
  const base = useRef(doc);
  const dragging = useRef(false);
  useEffect(() => {
    if (dragging.current) dragging.current = false;
    base.current = doc;
    setGraph(mapFlowGraph(doc));
  }, [doc]);
  const onNodesChange = (changes: NodeChange<FlowNode>[]) => setGraph(g => ({ ...g, nodes: applyNodeChanges(changes, g.nodes) }));
  function connect(c: Connection) {
    if (!c.source || !c.target || c.source === c.target || !doc.nodes[c.source] || !doc.nodes[c.target]) return;
    const id = 'edge_' + crypto.randomUUID().replace(/-/g, '');
    onCommit([{ op: 'add', path: `/edges/${id}`, value: {
      id, source: { nodeId: c.source, portId: 'out' }, target: { nodeId: c.target, portId: 'in' }, kind: 'visual', props: {},
    } }], doc.revision);
  }
  return <div style={{ width: '100%', height: '100%', minHeight: 400 }}>
    <ReactFlow<FlowNode> nodes={graph.nodes} edges={graph.edges} nodeTypes={nodeTypes} onNodesChange={onNodesChange}
      onNodeDragStart={() => { dragging.current = true; }}
      onNodeDragStop={(_, node, moved) => {
        const ops = flowMoveOperations(base.current, moved.length ? moved : [node]);
        dragging.current = false;
        if (ops.length) onCommit(ops, base.current.revision);
      }}
      onConnect={connect} deleteKeyCode={null} fitView>
      <Background /><Controls />
    </ReactFlow>
  </div>;
}
