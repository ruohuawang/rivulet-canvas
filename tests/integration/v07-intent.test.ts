import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { canonicalJson, validateDocument, type RcpDocument } from '@rcp/protocol';
import { compileIntent, IntentError } from '@rcp/intent';
import { getPorts } from '@rcp/components/catalog';

const fixture = (name: string) => readFileSync(path.resolve(process.cwd(), 'tests/fixtures/v07', name), 'utf8');

async function expectIntentReject(fn: () => Promise<unknown>, code?: string): Promise<IntentError> {
  try {
    await fn();
  } catch (e) {
    expect(e).toBeInstanceOf(IntentError);
    const err = e as IntentError;
    expect(err.diagnostics.length).toBeGreaterThan(0);
    if (code) expect(err.diagnostics.some(d => d.code === code)).toBe(true);
    return err;
  }
  throw new Error('expected IntentError but compilation resolved');
}

function segmentHitsRect(a: { x: number; y: number }, b: { x: number; y: number }, r: { x: number; y: number; width: number; height: number }): boolean {
  const eps = 0.5;
  const left = r.x + eps, right = r.x + r.width - eps, top = r.y + eps, bottom = r.y + r.height - eps;
  if (Math.abs(a.y - b.y) < 1e-6) {
    const y = a.y;
    if (y <= top || y >= bottom) return false;
    const minX = Math.min(a.x, b.x), maxX = Math.max(a.x, b.x);
    return maxX > left && minX < right;
  }
  if (Math.abs(a.x - b.x) < 1e-6) {
    const x = a.x;
    if (x <= left || x >= right) return false;
    const minY = Math.min(a.y, b.y), maxY = Math.max(a.y, b.y);
    return maxY > top && minY < bottom;
  }
  return false;
}

function assertNoUnrelatedCrossing(doc: RcpDocument): number {
  let checked = 0;
  for (const edge of Object.values(doc.edges)) {
    const route = edge.props.route as { points?: number[][]; routed?: boolean } | undefined;
    expect(route, `edge ${edge.id} has route`).toBeTruthy();
    const points = (route!.points ?? []).map(p => ({ x: p[0], y: p[1] }));
    expect(points.length).toBeGreaterThanOrEqual(2);
    for (const node of Object.values(doc.nodes)) {
      if (node.id === edge.source.nodeId || node.id === edge.target.nodeId) continue;
      if (node.type === 'primitive.group') continue;
      const r = node.transform;
      for (let i = 1; i < points.length; i++) {
        if (segmentHitsRect(points[i - 1], points[i], r)) {
          throw new Error(`edge ${edge.id} segment ${i} crosses unrelated node ${node.id}`);
        }
      }
      checked++;
    }
  }
  return checked;
}

const nsFormula = (b0: number, b1: number, b2: number, tau: number, t: number) => {
  const f = (1 - Math.exp(-t / tau)) / (t / tau);
  return b0 + b1 * f + b2 * (f - Math.exp(-t / tau));
};

describe('V0.7 compileIntent', () => {
  it('compiles the 8-module architecture fixture without coordinates', async () => {
    const result = await compileIntent(fixture('architecture.yaml'), { documentId: 'doc-v07-arch', now: '2026-12-26T00:00:00.000Z' });
    const doc = result.document;
    expect(validateDocument(doc, { getPorts }).valid).toBe(true);
    const nodeCount = Object.values(doc.nodes).filter(n => n.type !== 'primitive.group').length;
    expect(nodeCount).toBe(8);
    expect(Object.keys(doc.edges)).toHaveLength(11);
    expect(Object.values(doc.nodes).filter(n => n.type === 'primitive.group')).toHaveLength(4);
    expect(doc.theme.preset).toBe('mist');
    // All content nodes sit inside their group with header clearance.
    const groups = Object.values(doc.nodes).filter(n => n.type === 'primitive.group');
    for (const g of groups) {
      expect(g.transform.width).toBeGreaterThan(100);
      expect(g.transform.height).toBeGreaterThan(60);
    }
    for (const n of Object.values(doc.nodes)) {
      if (n.type !== 'primitive.rect') continue;
      expect(n.transform.width).toBeGreaterThanOrEqual(144);
      expect(n.transform.width).toBeLessThanOrEqual(320);
      expect(n.transform.height).toBeGreaterThanOrEqual(56);
      const parent = groups.find(g => g.id === ['frontend', 'orchestration', 'execution', 'foundation'].find(id => {
        const rect = doc.nodes[id]?.transform;
        return rect && n.transform.x >= rect.x && n.transform.y >= rect.y && n.transform.x + n.transform.width <= rect.x + rect.width && n.transform.y + n.transform.height <= rect.y + rect.height;
      }));
      expect(parent, `node ${n.id} contained by a group`).toBeTruthy();
      expect(n.transform.y - parent!.transform.y).toBeGreaterThanOrEqual(32);
    }
    const crossingsChecked = assertNoUnrelatedCrossing(doc);
    expect(crossingsChecked).toBeGreaterThan(0);
    expect(result.stats.direction).toBe('LR');
    expect(result.stats.nodeCount).toBe(12);
  });

  it('is deterministic for identical input and options', async () => {
    const a = await compileIntent(fixture('architecture.yaml'), { documentId: 'doc-det', now: '2026-12-26T00:00:00.000Z' });
    const b = await compileIntent(fixture('architecture.yaml'), { documentId: 'doc-det', now: '2026-12-26T00:00:00.000Z' });
    expect(canonicalJson(a.document)).toBe(canonicalJson(b.document));
    const strip = (s: Record<string, unknown>) => { const { measureMs: _m, layoutMs: _l, routeMs: _r, totalMs: _t, ...rest } = s; void _m; void _l; void _r; void _t; return rest; };
    expect(strip(a.stats as unknown as Record<string, unknown>)).toEqual(strip(b.stats as unknown as Record<string, unknown>));
  });

  it('compiles the gradient descent fixture with correct numbers and bindings', async () => {
    const result = await compileIntent(fixture('gradient-descent.yaml'), { documentId: 'doc-gd', now: '2026-12-26T00:00:00.000Z' });
    const doc = result.document;
    expect(validateDocument(doc, { getPorts }).valid).toBe(true);
    expect(doc.variables.lr.value).toBe(0.1);
    expect(doc.variables.x0.value).toBe(2);
    expect(doc.variables.steps.value).toBe(10);
    expect(doc.variables.trajectory.value).toHaveLength(11);
    // x_k = 2 * (0.8)^k
    const traj = doc.variables.trajectory.value as number[];
    expect(traj[1]).toBeCloseTo(1.6, 10);
    expect(traj[10]).toBeCloseTo(2 * Math.pow(0.8, 10), 10);
    expect(doc.variables.final__value.value).toBeCloseTo(Math.pow(traj[10], 2), 10);
    // Loss series points bound to line chart.
    const chart = Object.values(doc.nodes).find(n => n.id === 'loss');
    expect(chart?.type).toBe('display.line');
    const seriesVar = chart!.bindings.data;
    const points = doc.variables[seriesVar].value as { x: number; y: number }[];
    expect(points).toHaveLength(11);
    expect(points[0]).toEqual({ x: 2, y: 4 });
    expect(points[1].x).toBeCloseTo(1.6, 10);
    expect(points[1].y).toBeCloseTo(2.56, 10);
    // function_plot carries overlay + domain.
    const curve = doc.nodes.curve;
    expect(curve.type).toBe('math.function2d');
    expect(curve.props.overlay).toBe('trajectory');
    expect(curve.props.xMin).toBe(-5);
    expect(curve.props.xMax).toBe(5);
    // controls bound to variables
    expect(doc.nodes.lr.type).toBe('control.slider');
    expect(doc.nodes.lr.bindings.value).toBe('lr');
    expect(doc.nodes.final.type).toBe('display.metric');
    expect(result.stats.controlCount).toBe(3);
    expect(result.stats.viewCount).toBe(3);
  });

  it('evaluates lr=.1, x0=2, steps=1 as x1=1.6 and loss=2.56', async () => {
    const yaml = [
      'version: 1', 'title: one step', 'layout: {direction: dashboard}',
      'controls:',
      '  - {id: lr, type: slider, min: 0.01, max: 0.5, step: 0.01, default: 0.1}',
      '  - {id: x0, type: slider, min: -5, max: 5, step: 0.1, default: 2}',
      '  - {id: steps, type: slider, min: 1, max: 50, step: 1, default: 1}',
      'compute:',
      '  - {id: trajectory, type: recurrence, initial: x0, update: x - 2 * lr * x, iterations: steps}',
      'views:',
      '  - {id: final, type: metric, label: loss, value: "last(trajectory)^2"}',
    ].join('\n');
    const { document } = await compileIntent(yaml);
    expect(document.variables.trajectory.value).toEqual([2, 1.6]);
    expect(document.variables.final__value.value).toBeCloseTo(2.56, 12);
  });

  it('compiles Nelson-Siegel with linked four-parameter metrics', async () => {
    const { document } = await compileIntent(fixture('nelson-siegel.yaml'), { documentId: 'doc-ns' });
    expect(validateDocument(document, { getPorts }).valid).toBe(true);
    const b0 = 3.5, b1 = -2, b2 = -1, tau = 1.5;
    const y2 = nsFormula(b0, b1, b2, tau, 2);
    const y10 = nsFormula(b0, b1, b2, tau, 10);
    expect(document.variables.y2.value).toBeCloseTo(y2, 9);
    expect(document.variables.y10.value).toBeCloseTo(y10, 9);
    expect(document.variables.spread.value).toBeCloseTo(y10 - y2, 9);
    const pts = document.variables.curve.value as { x: number; y: number }[];
    expect(pts).toHaveLength(120);
    expect(pts[0].x).toBeCloseTo(0.25, 9);
    expect(pts[119].x).toBeCloseTo(30, 9);
    expect(pts[60].y).toBeCloseTo(nsFormula(b0, b1, b2, tau, pts[60].x), 9);
    // metrics are bound to computed variables
    expect(document.nodes.two_year.bindings.value).toBe('y2');
    expect(document.nodes.ten_year.bindings.value).toBe('y10');
    expect(document.nodes.term_spread.bindings.value).toBe('spread');
    expect(document.nodes.ns_curve.bindings.data).toBe('curve');
    expect(Object.values(document.nodes).filter(n => n.type === 'control.slider')).toHaveLength(4);
  });

  it('accepts JSON intent input', async () => {
    const json = JSON.stringify({ version: 1, title: 'JSON flow', nodes: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }], edges: [{ from: 'a', to: 'b' }] });
    const { document } = await compileIntent(json, { documentId: 'doc-json' });
    expect(validateDocument(document, { getPorts }).valid).toBe(true);
    expect(document.nodes.a.transform.x).toBeLessThan(document.nodes.b.transform.x);
  });

  it('rejects semantic errors with DSL paths and never emits a document', async () => {
    await expectIntentReject(() => compileIntent('version: 1\ntitle: x\nnodes:\n  - {id: a, label: A, group: missing}\n'), 'INTENT_DANGLING_REF');
    await expectIntentReject(() => compileIntent('version: 1\ntitle: x\nnodes:\n  - {id: a, label: A}\n  - {id: a, label: B}\n'), 'INTENT_DUPLICATE_ID');
    await expectIntentReject(() => compileIntent('version: 1\ntitle: x\nnodes:\n  - {id: a, label: A}\nedges:\n  - {from: a, to: ghost}\n'), 'INTENT_DANGLING_REF');
    await expectIntentReject(() => compileIntent('version: 1\ntitle: x\nbogus: 1\n'), 'INTENT_UNKNOWN_FIELD');
    await expectIntentReject(() => compileIntent('version: 2\ntitle: x\n'), 'INTENT_VERSION');
    await expectIntentReject(() => compileIntent('version: 1\ntitle: x\ntheme: neon\n'), 'INTENT_INVALID_VALUE');
    await expectIntentReject(() => compileIntent('version: 1\ntitle: x\ngroups:\n  - {id: a, parent: b}\n  - {id: b, parent: a}\n'), 'INTENT_CYCLE');
    await expectIntentReject(() => compileIntent('version: 1\ntitle: x\nnodes:\n  - {id: a, label: A}\n  - {id: a, label: A}\n'), 'INTENT_DUPLICATE_ID');
  });

  it('rejects malicious YAML and expressions without creating a document', async () => {
    await expectIntentReject(() => compileIntent('version: 1\ntitle: !!js/function >\n  function(){}'), 'INTENT_UNSAFE_TAG');
    const aliasBomb = 'a: &a ["x","x","x","x","x","x","x","x","x"]\nb: &b [*a,*a,*a,*a,*a,*a,*a,*a,*a]\nc: &c [*b,*b,*b,*b,*b,*b,*b,*b,*b]\nd: [*c,*c,*c,*c,*c,*c,*c,*c,*c]\nversion: 1\ntitle: x\n';
    await expectIntentReject(() => compileIntent(aliasBomb), 'INTENT_YAML_ALIAS_LIMIT');
    const badExpr = 'version: 1\ntitle: x\nlayout: {direction: dashboard}\ncontrols:\n  - {id: a, type: slider, min: 0, max: 1, default: 0.5}\ncompute:\n  - {id: c, type: expression, expression: "eval(1)"}\n';
    await expectIntentReject(() => compileIntent(badExpr));
    const propAccess = 'version: 1\ntitle: x\nlayout: {direction: dashboard}\ncontrols:\n  - {id: a, type: slider, min: 0, max: 1, default: 0.5}\ncompute:\n  - {id: c, type: expression, expression: "a.constructor"}\n';
    await expectIntentReject(() => compileIntent(propAccess));
    const cycle = 'version: 1\ntitle: x\nlayout: {direction: dashboard}\ncontrols:\n  - {id: a, type: slider, min: 0, max: 1, default: 0.5}\ncompute:\n  - {id: c, type: expression, expression: "d + 1"}\n  - {id: d, type: expression, expression: "c + 1"}\n';
    await expectIntentReject(() => compileIntent(cycle), 'CYCLE_DETECTED');
    const tooManyIter = 'version: 1\ntitle: x\nlayout: {direction: dashboard}\ncontrols:\n  - {id: a, type: slider, min: 0, max: 1, default: 0.5}\ncompute:\n  - {id: t, type: recurrence, initial: 1, update: "x + a", iterations: 5000}\n';
    await expectIntentReject(() => compileIntent(tooManyIter), 'ITERATION_LIMIT');
    const tooManySamples = 'version: 1\ntitle: x\nlayout: {direction: dashboard}\ncontrols:\n  - {id: a, type: slider, min: 0, max: 1, default: 0.5}\ncompute:\n  - {id: s, type: sample, expression: "a * x", domain: [0, 1], samples: 5000}\n';
    await expectIntentReject(() => compileIntent(tooManySamples), 'SAMPLE_LIMIT');
    const unknownVar = 'version: 1\ntitle: x\nlayout: {direction: dashboard}\ncompute:\n  - {id: s, type: expression, expression: "ghost + 1"}\n';
    await expectIntentReject(() => compileIntent(unknownVar), 'UNKNOWN_VARIABLE');
  });
});
