import type { RcpDocument } from '@rcp/protocol';

/** Exact DTO shapes verified from rivulet/canvas/src/protocol.ts at commit def00e7. */
export interface RivuletGraphNode {
  id: string;
  type: 'trigger' | 'task' | 'run' | 'tool' | 'approval' | 'artifact' | 'condition' | 'timer' | 'note';
  label: string;
  status: 'idle' | 'queued' | 'running' | 'waiting' | 'success' | 'failed' | 'cancelled' | 'unknown';
  position: { x: number; y: number };
  data: Record<string, unknown>;
  ref: { kind: string; id: string };
}
export interface RivuletGraphEdge {
  id: string;
  source: string;
  target: string;
  source_handle: string;
  target_handle: string;
  kind: 'dependency' | 'causal' | 'data' | 'control';
}
export interface RivuletGraphSnapshot {
  version: 'rivulet.graph.v1';
  graph_id: string;
  revision: number;
  watermark: number;
  nodes: RivuletGraphNode[];
  edges: RivuletGraphEdge[];
  viewport: { x: number; y: number; zoom: number };
}
export interface RivuletSurfaceComponent {
  id: string;
  type: 'Text' | 'Markdown' | 'Stack' | 'Grid' | 'Card' | 'Table' | 'Metric' | 'Progress' | 'Input' | 'Select' | 'Checkbox' | 'Button' | 'ArtifactLink' | 'Chart';
  props: Record<string, unknown>;
  children: string[];
  bindings: Record<string, string>;
}
export interface RivuletSurface {
  version: 'rivulet.surface.v1';
  surface_id: string;
  revision: number;
  root_id: string;
  components: RivuletSurfaceComponent[];
  data: Record<string, unknown>;
}

export function rcpToRivuletGraph(doc: RcpDocument, viewport = { x: 0, y: 0, zoom: 1 }): RivuletGraphSnapshot {
  const nodes: RivuletGraphNode[] = Object.values(doc.nodes).slice(0, 500).map(n => ({
    id: n.id,
    type: n.type.startsWith('control.') ? 'tool' : n.type.startsWith('display.') ? 'artifact' : n.type.startsWith('rich.') ? 'note' : 'task',
    label: typeof n.props.label === 'string' ? n.props.label.slice(0, 200) : n.type,
    status: n.locked ? 'waiting' : 'idle',
    position: { x: n.transform.x, y: n.transform.y },
    data: { rcpType: n.type, rcpId: n.id, width: n.transform.width, height: n.transform.height, locked: n.locked, hidden: n.hidden, bindings: n.bindings },
    ref: { kind: '', id: '' },
  }));
  const edges: RivuletGraphEdge[] = Object.values(doc.edges).slice(0, 1000).map(e => ({
    id: e.id, source: e.source.nodeId, target: e.target.nodeId,
    source_handle: e.source.portId, target_handle: e.target.portId,
    kind: e.kind === 'data' ? 'data' : 'dependency',
  }));
  return { version: 'rivulet.graph.v1', graph_id: doc.id, revision: doc.revision, watermark: doc.revision, nodes, edges, viewport };
}

export function rcpToRivuletSurface(doc: RcpDocument): RivuletSurface {
  const components: RivuletSurfaceComponent[] = [];
  components.push({ id: 'root', type: 'Stack', props: { title: doc.title }, children: ['heading', ...Object.keys(doc.nodes).slice(0, 100)], bindings: {} });
  components.push({ id: 'heading', type: 'Markdown', props: { text: `# ${doc.title}\n\n${doc.metadata.description ?? ''}` }, children: [], bindings: {} });
  for (const n of Object.values(doc.nodes).slice(0, 100)) {
    const type: RivuletSurfaceComponent['type'] = n.type === 'display.metric' ? 'Metric'
      : n.type === 'rich.table' ? 'Table'
      : n.type.startsWith('display.') ? 'Chart'
      : n.type.startsWith('control.slider') ? 'Input'
      : typeof n.props.markdown === 'string' ? 'Markdown' : 'Card';
    components.push({
      id: n.id, type,
      props: { title: typeof n.props.label === 'string' ? n.props.label : n.type, text: JSON.stringify(n.props).slice(0, 2000) },
      children: [], bindings: n.bindings,
    });
  }
  const data: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(doc.variables)) data[k] = v.value;
  return { version: 'rivulet.surface.v1', surface_id: doc.id, revision: doc.revision, root_id: 'root', components, data };
}
