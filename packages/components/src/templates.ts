import { createEmptyDocument, type Annotation, type Json, type RcpDocument, type RcpEdge, type RcpNode, type Source, type Variable } from '@rcp/protocol';

export type TemplateId = 'gradient' | 'math' | 'architecture' | 'research' | 'pendulum' | 'finance' | 'surface3d';

export interface TemplateInfo {
  id: TemplateId;
  title: string;
  description: string;
  category: string;
  build: () => RcpDocument;
}

function node(doc: RcpDocument, id: string, type: string, x: number, y: number, opts: Partial<RcpNode> = {}): RcpNode {
  const width = opts.transform?.width ?? 220;
  const height = opts.transform?.height ?? 100;
  const n: RcpNode = {
    id, type, componentVersion: 1, parentId: opts.parentId ?? null,
    transform: { x, y, width, height, rotation: 0 },
    z: opts.z ?? Object.keys(doc.nodes).length,
    locked: opts.locked ?? false, hidden: opts.hidden ?? false,
    props: opts.props ?? { label: id },
    style: opts.style ?? {}, bindings: opts.bindings ?? {}, sourceIds: opts.sourceIds ?? [],
  };
  doc.nodes[id] = n;
  return n;
}

function edge(doc: RcpDocument, id: string, from: string, to: string, kind: RcpEdge['kind'] = 'data'): RcpEdge {
  const e: RcpEdge = {
    id, source: { nodeId: from, portId: 'out' }, target: { nodeId: to, portId: 'in' }, kind, props: {},
  };
  doc.edges[id] = e;
  return e;
}

function variable(doc: RcpDocument, id: string, v: Variable) { doc.variables[id] = v; }
function computation(doc: RcpDocument, id: string, op: string, outputs: string[], inputs: Record<string, Json>) {
  doc.computations[id] = { id, op, inputs, outputs };
}
function source(doc: RcpDocument, id: string, s: Omit<Source, 'id'>) { doc.sources[id] = { id, ...s }; }
function annotation(doc: RcpDocument, id: string, a: Omit<Annotation, 'id'>) { doc.annotations[id] = { id, ...a }; }

const FIXED_DATE = '2026-12-25T00:00:00Z';
function baseDoc(id: string, title: string, preset: RcpDocument['theme']['preset'] = 'mist', description = ''): RcpDocument {
  const d = createEmptyDocument(title, id);
  d.theme = { preset, overrides: {} };
  d.metadata = { createdAt: FIXED_DATE, updatedAt: FIXED_DATE, description };
  return d;
}

/** Exact minimal example from the RCP implementation handbook (§4.2). */
export function buildGradientFixture(): RcpDocument {
  const doc = baseDoc('demo-gradient', 'Gradient descent', 'mist', 'Canonical RCP §4.2 fixture; loss is recomputed on load.');
  node(doc, 'eta', 'control.slider', 0, 0, { props: { label: 'Learning rate', min: 0.05, max: 1, step: 0.05, value: 0.2, precision: 3 }, bindings: { value: 'rate' } });
  node(doc, 'loss', 'display.metric', 300, 0, { props: { label: 'Loss after 10 steps', value: 0.00022850990250393585, precision: 9 }, bindings: { value: 'finalLoss' } });
  variable(doc, 'rate', { type: 'number', value: 0.2, min: 0.05, max: 1, step: 0.05 });
  variable(doc, 'finalLoss', { type: 'number', value: 0.00022850990250393585 });
  computation(doc, 'gd', 'math.expression', ['finalLoss'], { expression: '6.25 * (1 - 2 * rate)^20', dependencies: ['rate'] });
  return doc;
}

export function buildMathTemplate(): RcpDocument {
  const doc = baseDoc('math-gradient', 'Gradient descent · f(x) = x²', 'mist', 'Interactive analytic solution; η=1 produces equal-amplitude oscillation.');
  node(doc, 'eta', 'control.slider', 36, 48, { props: { label: 'Learning rate η', min: 0.05, max: 1, step: 0.05, value: 0.2, precision: 2 }, bindings: { value: 'eta' } });
  node(doc, 'x0', 'control.slider', 36, 176, { props: { label: 'Initial x₀', min: -4, max: 4, step: 0.25, value: 2.5, precision: 2 }, bindings: { value: 'x0' } });
  node(doc, 'stepIndex', 'control.slider', 36, 304, { props: { label: 'Step k', min: 0, max: 20, step: 1, value: 10, precision: 0 }, bindings: { value: 'stepIndex' } });
  node(doc, 'lossMetric', 'display.metric', 320, 48, { props: { label: 'Loss after 10 steps', value: 0, precision: 9, unit: '' }, bindings: { value: 'lossAfter10' } });
  node(doc, 'currentMetric', 'display.metric', 320, 176, { props: { label: 'Loss at step k', value: 0, precision: 9 }, bindings: { value: 'currentLoss' } });
  node(doc, 'trajectory', 'math.gradient', 320, 300, { transform: { x: 320, y: 300, width: 460, height: 300, rotation: 0 }, props: { label: 'Trajectory f(x)=x²', etaVar: 'eta', x0Var: 'x0', steps: 20, stepVar: 'stepIndex' } });
  node(doc, 'formula', 'rich.latex', 820, 48, { transform: { x: 820, y: 48, width: 340, height: 130, rotation: 0 }, props: { label: 'Analytic step', tex: 'x_k = x_0 (1 - 2\\eta)^k, \\quad L_k = x_0^2 (1-2\\eta)^{2k}', displayMode: true } });
  node(doc, 'note', 'rich.markdown', 820, 208, { transform: { x: 820, y: 208, width: 340, height: 190, rotation: 0 }, props: { label: 'Reading', markdown: '### Deterministic, no model needed\n\n- η = 0.2 → monotone decay\n- η = 1 → magnitude stays constant (equal-amplitude oscillation)\n- η > 1 → divergence\n\nValues are recomputed from the DAG, never trusted from cached exports.' } });
  edge(doc, 'e-eta-plot', 'eta', 'trajectory');
  edge(doc, 'e-x0-plot', 'x0', 'trajectory');
  edge(doc, 'e-step-plot', 'stepIndex', 'trajectory');
  variable(doc, 'eta', { type: 'number', value: 0.2, min: 0.05, max: 1, step: 0.05 });
  variable(doc, 'x0', { type: 'number', value: 2.5, min: -4, max: 4, step: 0.25 });
  variable(doc, 'stepIndex', { type: 'number', value: 10, min: 0, max: 20, step: 1 });
  for (const name of ['lossAfter10', 'currentLoss', 'currentX']) variable(doc, name, { type: 'number', value: 0 });
  computation(doc, 'loss10', 'math.expression', ['lossAfter10'], { expression: 'x0^2 * (1 - 2 * eta)^20', dependencies: ['x0', 'eta'] });
  computation(doc, 'lossAtK', 'math.expression', ['currentLoss'], { expression: 'x0^2 * (1 - 2 * eta)^(2 * stepIndex)', dependencies: ['x0', 'eta', 'stepIndex'] });
  computation(doc, 'xAtK', 'math.expression', ['currentX'], { expression: 'x0 * (1 - 2 * eta)^stepIndex', dependencies: ['x0', 'eta', 'stepIndex'] });
  return doc;
}

export function buildArchitectureTemplate(): RcpDocument {
  const doc = baseDoc('arch-dag', 'Architecture · 20-node DAG', 'mist', '20-node architecture with frame, lock, annotations and data edges.');
  source(doc, 'src-design', { title: 'Internal architecture baseline (illustrative)', retrievedAt: FIXED_DATE, notes: '示例结构，非实测遥测。' });
  node(doc, 'frame-gateway', 'primitive.frame', 30, 30, { transform: { x: 30, y: 30, width: 320, height: 520, rotation: 0 }, props: { label: 'Edge / Gateway', background: 'var(--rc-surface)', clip: true, preset: 'architecture' } });
  const names = [
    ' ingress', 'auth', 'rate-limit', 'router',
    'planner', 'tools', 'memory', 'sandbox',
    'session', 'context', 'policy', 'audit',
    'renderer', 'editor', 'runtime', 'storage',
    'adapter-a', 'adapter-b', 'telemetry', 'export',
  ];
  for (let i = 0; i < 20; i++) {
    const col = Math.floor(i / 5), row = i % 5;
    const parentId = col === 0 ? 'frame-gateway' : null;
    const x = col === 0 ? 24 + row * 0 : 420 + (col - 1) * 280;
    const y = col === 0 ? 46 + row * 94 : 60 + row * 110;
    node(doc, names[i].trim(), 'workflow.node', x, y, {
      parentId, transform: { x, y, width: 220, height: 76, rotation: 0 },
      props: { label: `${i + 1}. ${names[i].trim()}`, op: 'math.expression', expression: `${i} + input`, inputs: ['input'], note: 'Local pure compute' },
      locked: names[i].trim() === 'sandbox',
      sourceIds: ['src-design'],
    });
  }
  for (let i = 0; i < 20; i++) {
    if (i % 5 < 4) edge(doc, `arch-e-${i}`, names[i].trim(), names[i + 1].trim(), 'data');
    if (i >= 5 && i < 15) edge(doc, `arch-cross-${i}`, names[i].trim(), names[(i + 5) % 20].trim(), 'data');
  }
  annotation(doc, 'ann-1', { targetId: 'sandbox', text: 'Locked by architecture review — unlock explicitly before moving.', authorId: 'architect', resolved: false, anchor: { x: 0, y: 0 }, createdAt: FIXED_DATE });
  return doc;
}

export function buildResearchTemplate(): RcpDocument {
  const doc = baseDoc('research-attention', 'Research · Layers & attention heads', 'paper', 'Illustrative structure, not measured telemetry.');
  source(doc, 'src-illustrative', { title: 'Illustrative topology (not measured)', retrievedAt: FIXED_DATE, notes: '明确示意：无实测数据；所有假设连线由用户确认后才写入。' });
  node(doc, 'embed', 'nn.layer', 40, 80, { props: { label: 'Token embedding', units: 64, layerIndex: 0, note: 'Illustrative', illustrative: true }, sourceIds: ['src-illustrative'] });
  node(doc, 'q', 'nn.attention', 340, 40, { props: { label: 'Query head', heads: 8, illustrative: true }, sourceIds: ['src-illustrative'] });
  node(doc, 'k', 'nn.attention', 340, 200, { props: { label: 'Key head', heads: 8, illustrative: true }, sourceIds: ['src-illustrative'] });
  node(doc, 'v', 'nn.attention', 340, 360, { props: { label: 'Value head', heads: 8, illustrative: true }, sourceIds: ['src-illustrative'] });
  node(doc, 'mix', 'nn.layer', 640, 180, { props: { label: 'Projection layer', units: 128, layerIndex: 1, illustrative: true }, sourceIds: ['src-illustrative'] });
  node(doc, 'act', 'nn.activation', 640, 340, { transform: { x: 640, y: 340, width: 260, height: 160, rotation: 0 }, props: { label: 'Activation map (schematic)', rows: 4, cols: 8, values: [], illustrative: true }, sourceIds: ['src-illustrative'] });
  node(doc, 'claim', 'rich.markdown', 40, 320, { transform: { x: 40, y: 320, width: 260, height: 200, rotation: 0 }, props: { label: 'Scope note', markdown: '### Source discipline\n\nThis diagram is **schematic**, not an empirical measurement. Any Agent-proposed hypothesis edges arrive as Ghost Edits and require explicit review.' } });
  edge(doc, 'e-eq', 'embed', 'q');
  edge(doc, 'e-ek', 'embed', 'k');
  edge(doc, 'e-ev', 'embed', 'v');
  edge(doc, 'e-qm', 'q', 'mix');
  edge(doc, 'e-km', 'k', 'mix');
  edge(doc, 'e-vm', 'v', 'mix');
  edge(doc, 'e-ma', 'mix', 'act');
  annotation(doc, 'ann-research', { targetId: 'mix', text: 'Hypothesis: cross-head residual path may improve stability (unverified).', authorId: 'researcher', resolved: false, anchor: { x: 0, y: 0 }, createdAt: FIXED_DATE });
  return doc;
}

export function buildPendulumTemplate(): RcpDocument {
  const doc = baseDoc('sim-pendulum', 'Physics · Deterministic pendulum', 'midnight', 'Fixed timestep, seed and explicit play/pause/step/reset.');
  node(doc, 'joystick', 'control.joystick2d', 40, 60, { props: { label: 'Initial angle / length', value: [0.8, 0], radius: 54 }, bindings: { value: 'initialVec' } });
  node(doc, 'thetaSlider', 'control.slider', 40, 270, { props: { label: 'Initial θ₀ (rad)', min: -1.4, max: 1.4, step: 0.05, value: 0.8, precision: 2 }, bindings: { value: 'theta0' } });
  node(doc, 'lenSlider', 'control.slider', 40, 400, { props: { label: 'Length L (m)', min: 0.5, max: 3, step: 0.1, value: 1.6, precision: 1, unit: 'm' }, bindings: { value: 'pendulumLength' } });
  node(doc, 'pendulumView', 'sim.pendulum', 320, 60, { transform: { x: 320, y: 60, width: 340, height: 280, rotation: 0 }, props: { label: 'Damped simple pendulum', lengthVar: 'pendulumLength', thetaVar: 'theta', bobXVar: 'bobX', bobYVar: 'bobY', timeVar: 'simTime' } });
  node(doc, 'particles', 'sim.particles', 700, 60, { transform: { x: 700, y: 60, width: 340, height: 220, rotation: 0 }, props: { label: 'Seeded particle field', count: 48, seed: 42, timeVar: 'simTime' } });
  node(doc, 'timeline', 'sim.timeline', 320, 380, { transform: { x: 320, y: 380, width: 720, height: 90, rotation: 0 }, props: { label: 'Playback (fixed dt = 1/60s)', timeVar: 'simTime', duration: 12, dt: 0.0166667 } });
  node(doc, 'metricTheta', 'display.metric', 700, 300, { props: { label: 'θ(t)', value: 0, precision: 4, unit: 'rad' }, bindings: { value: 'theta' } });
  edge(doc, 'p-e1', 'thetaSlider', 'pendulumView');
  edge(doc, 'p-e2', 'lenSlider', 'pendulumView');
  edge(doc, 'p-e3', 'timeline', 'pendulumView');
  variable(doc, 'initialVec', { type: 'vector2', value: [0.8, 0] });
  variable(doc, 'theta0', { type: 'number', value: 0.8, min: -1.4, max: 1.4, step: 0.05 });
  variable(doc, 'pendulumLength', { type: 'number', value: 1.6, min: 0.5, max: 3, step: 0.1 });
  variable(doc, 'simTime', { type: 'number', value: 0, min: 0, max: 60, step: 0.0166667 });
  variable(doc, 'theta', { type: 'number', value: 0.8 });
  variable(doc, 'bobX', { type: 'number', value: 0 });
  variable(doc, 'bobY', { type: 'number', value: 0 });
  variable(doc, 'seed', { type: 'number', value: 42 });
  computation(doc, 'pendulum-step', 'sim.pendulum', ['theta', 'bobX', 'bobY'], {
    theta0: 'theta0', length: 'pendulumLength', g: 9.81, damping: 0.05, time: 'simTime',
  });
  return doc;
}

export function buildFinanceTemplate(): RcpDocument {
  const doc = baseDoc('finance-scenarios', 'Finance · Illustrative yield scenarios', 'paper', 'Synthetic scenario data with explicit source, unit and refresh policy.');
  source(doc, 'src-synthetic', { title: 'Synthetic scenario curve (NOT market data)', retrievedAt: FIXED_DATE, notes: '示意数据；非投资建议。刷新失败时保留最后一次成功快照。' });
  node(doc, 'rate', 'control.slider', 40, 50, { props: { label: 'Scenario shock Δr', min: 0, max: 0.08, step: 0.005, value: 0.02, precision: 3, unit: '%' }, bindings: { value: 'scenarioRate' }, sourceIds: ['src-synthetic'] });
  node(doc, 'horizon', 'control.slider', 40, 180, { props: { label: 'Horizon (years)', min: 1, max: 10, step: 1, value: 5, precision: 0, unit: 'y' }, bindings: { value: 'horizonYears' }, sourceIds: ['src-synthetic'] });
  node(doc, 'base', 'control.slider', 40, 310, { props: { label: 'Base yield r₀', min: 0, max: 0.06, step: 0.005, value: 0.02, precision: 3, unit: '%' }, bindings: { value: 'baseYield' }, sourceIds: ['src-synthetic'] });
  node(doc, 'terminal', 'display.metric', 330, 50, { props: { label: 'Terminal yield', value: 0, precision: 3, unit: '%', sourceNote: 'Synthetic · unit: decimal yield' }, bindings: { value: 'terminalYield' }, sourceIds: ['src-synthetic'] });
  node(doc, 'drawdown', 'display.metric', 600, 50, { props: { label: 'Scenario drawdown', value: 0, precision: 3, unit: '%', sourceNote: 'Illustrative' }, bindings: { value: 'drawdown' }, sourceIds: ['src-synthetic'] });
  node(doc, 'curve', 'display.line', 330, 190, { transform: { x: 330, y: 190, width: 460, height: 260, rotation: 0 }, props: { label: 'Yield curve (synthetic, %)', x: 'year', y: 'yieldPct', unit: '%', color: 'var(--rc-organic)', data: [
    { year: 1, yieldPct: 2.0 }, { year: 2, yieldPct: 2.3 }, { year: 3, yieldPct: 2.7 },
    { year: 4, yieldPct: 2.9 }, { year: 5, yieldPct: 3.2 }, { year: 7, yieldPct: 3.5 }, { year: 10, yieldPct: 3.8 },
  ] }, sourceIds: ['src-synthetic'] });
  node(doc, 'linkedTable', 'rich.table', 830, 50, { transform: { x: 830, y: 50, width: 360, height: 240, rotation: 0 }, props: { label: 'Linked scenario table (synthetic)', columns: ['Year', 'Yield (%)'], rows: [], unit: '%', linked: true }, bindings: { baseYield: 'baseYield', scenarioRate: 'scenarioRate', horizonYears: 'horizonYears' }, sourceIds: ['src-synthetic'] });
  node(doc, 'sourceNote', 'rich.markdown', 830, 320, { transform: { x: 830, y: 320, width: 360, height: 150, rotation: 0 }, props: { label: 'Data provenance', markdown: '**Source:** synthetic scenario baseline\n**Updated:** 2026-12-25T00:00:00Z\n**Unit:** decimal yield (displayed as %)\n\nStandalone mode performs **no network requests** on import. Authorized refresh failures keep the last successful snapshot.' } });
  variable(doc, 'baseYield', { type: 'number', value: 0.02, min: 0, max: 0.06, step: 0.005 });
  variable(doc, 'scenarioRate', { type: 'number', value: 0.02, min: 0, max: 0.08, step: 0.005 });
  variable(doc, 'horizonYears', { type: 'number', value: 5, min: 1, max: 10, step: 1 });
  variable(doc, 'terminalYield', { type: 'number', value: 0 });
  variable(doc, 'drawdown', { type: 'number', value: 0 });
  computation(doc, 'terminal-comp', 'math.expression', ['terminalYield'], { expression: 'baseYield + scenarioRate * sqrt(horizonYears)', dependencies: ['baseYield', 'scenarioRate', 'horizonYears'] });
  computation(doc, 'drawdown-comp', 'math.expression', ['drawdown'], { expression: '-0.12 * scenarioRate * horizonYears', dependencies: ['scenarioRate', 'horizonYears'] });
  return doc;
}

export function buildSurface3dTemplate(): RcpDocument {
  const doc = baseDoc('three-surface', '3D · Parametric surface', 'blueprint', 'Orbit controls, parameter binding, viewport pause and WebGL fallback.');
  node(doc, 'freq', 'control.slider', 40, 60, { props: { label: 'Wave frequency', min: 0.5, max: 5, step: 0.25, value: 2, precision: 2 }, bindings: { value: 'freq' } });
  node(doc, 'amplitude', 'control.slider', 40, 190, { props: { label: 'Amplitude', min: 0.1, max: 1.5, step: 0.1, value: 0.6, precision: 2 }, bindings: { value: 'amplitude' } });
  node(doc, 'surface', '3d.surface', 330, 40, { transform: { x: 330, y: 40, width: 520, height: 380, rotation: 0 }, props: { label: 'z = amplitude · sin(freq·r) / (1+r)', freqVar: 'freq', ampVar: 'amplitude', resolution: 40 }, bindings: { freq: 'freq', amplitude: 'amplitude' } });
  node(doc, 'axes', '3d.axes', 890, 40, { transform: { x: 890, y: 40, width: 300, height: 240, rotation: 0 }, props: { label: 'World axes', extent: 2 } });
  node(doc, 'cloud', '3d.points', 890, 300, { transform: { x: 890, y: 300, width: 300, height: 200, rotation: 0 }, props: { label: 'Sampled point cloud', count: 160, seed: 7 } });
  node(doc, 'note', 'rich.markdown', 40, 340, { transform: { x: 40, y: 340, width: 260, height: 160, rotation: 0 }, props: { label: 'Controls', markdown: 'Drag to **orbit**, wheel to **zoom**.\n\nRendering pauses when the viewport leaves the screen. Without WebGL a static SVG projection is shown.' } });
  variable(doc, 'freq', { type: 'number', value: 2, min: 0.5, max: 5, step: 0.25 });
  variable(doc, 'amplitude', { type: 'number', value: 0.6, min: 0.1, max: 1.5, step: 0.1 });
  return doc;
}

export const TEMPLATES: TemplateInfo[] = [
  { id: 'gradient', title: 'Gradient descent', description: 'RCP §4.2 canonical fixture · η slider → analytic loss', category: 'Mathematics', build: buildGradientFixture },
  { id: 'math', title: 'f(x)=x² trajectory', description: 'Learning rate, start point and step controls · η=1 oscillation', category: 'Mathematics', build: buildMathTemplate },
  { id: 'architecture', title: '20-node DAG', description: 'Frame, locked node, annotations, typed data edges', category: 'Architecture', build: buildArchitectureTemplate },
  { id: 'research', title: 'Layers & attention', description: 'Schematic neural topology · Ghost Edits review', category: 'Research', build: buildResearchTemplate },
  { id: 'pendulum', title: 'Pendulum lab', description: 'Joystick, deterministic clock, play / pause / step / reset', category: 'Physics', build: buildPendulumTemplate },
  { id: 'finance', title: 'Yield scenarios', description: 'Linked table, provenance, unit labels, snapshot policy', category: 'Finance', build: buildFinanceTemplate },
  { id: 'surface3d', title: 'Parametric surface', description: 'Orbit controls, live parameters, static WebGL fallback', category: '3D', build: buildSurface3dTemplate },
];

export function buildTemplate(id: TemplateId): RcpDocument {
  const tpl = TEMPLATES.find(t => t.id === id);
  if (!tpl) throw new Error(`Unknown template: ${id}`);
  return tpl.build();
}
