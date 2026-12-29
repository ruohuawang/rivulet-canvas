import { describe, expect, it } from 'vitest';
import { createEmptyDocument, type RcpDocument } from '@rcp/protocol';
import { evaluateAst, parseExpression, recomputeDocument } from '@rcp/runtime';
import { lowerDynamics } from '../../packages/intent/src/dynamics';
import { IntentError } from '../../packages/intent/src/types';
import type { DynamicSpec } from '../../packages/intent/src/types';

function buildDocument(spec: DynamicSpec): RcpDocument {
  const lowered = lowerDynamics(spec);
  const doc = createEmptyDocument('v07 dynamics', 'doc-v07');
  doc.variables = structuredClone(lowered.variables);
  doc.computations = structuredClone(lowered.computations);
  return doc;
}

function expectIntentError(fn: () => unknown): IntentError {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(IntentError);
    const err = e as IntentError;
    expect(err.diagnostics.length).toBeGreaterThan(0);
    expect(err.diagnostics[0].severity).toBe('error');
    expect(err.diagnostics[0].path).toBeTruthy();
    return err;
  }
  throw new Error('Expected IntentError to be thrown');
}

function gradientSpec(stepsDefault: number, lrDefault = 0.1, x0Default = 2): DynamicSpec {
  return {
    controls: [
      { id: 'lr', type: 'slider', label: '学习率', min: 0.01, max: 0.5, step: 0.01, default: lrDefault },
      { id: 'x0', type: 'slider', label: '初始位置', min: -5, max: 5, step: 0.1, default: x0Default },
      { id: 'steps', type: 'slider', label: '迭代次数', min: 1, max: 50, step: 1, default: stepsDefault },
    ],
    compute: [
      { id: 'trajectory', type: 'recurrence', initial: 'x0', update: 'x - 2 * lr * x', iterations: 'steps' },
    ],
    views: [
      { id: 'curve', type: 'function_plot', label: 'f(x)=x²', expression: 'x^2', domain: [-5, 5], overlay: 'trajectory' },
      { id: 'loss', type: 'line_chart', label: '损失曲线', data: 'trajectory', y: 'x^2' },
      { id: 'final', type: 'metric', label: '最终损失', value: 'last(trajectory)^2' },
    ],
  };
}

function nelsonSiegelSpec(tau = 1.5): DynamicSpec {
  const formula = 'beta0 + beta1*(1-exp(-t/tau))/(t/tau) + beta2*((1-exp(-t/tau))/(t/tau)-exp(-t/tau))';
  return {
    controls: [
      { id: 'beta0', type: 'slider', label: '水平 β₀', min: 0, max: 6, step: 0.05, default: 3.5 },
      { id: 'beta1', type: 'slider', label: '斜率 β₁', min: -4, max: 4, step: 0.05, default: -2 },
      { id: 'beta2', type: 'slider', label: '曲率 β₂', min: -4, max: 4, step: 0.05, default: -1 },
      { id: 'tau', type: 'slider', label: '衰减 τ', min: 0.2, max: 5, step: 0.05, default: tau },
    ],
    compute: [
      { id: 'curve', type: 'sample', variable: 't', expression: formula, domain: [0.25, 30], samples: 120 },
      { id: 'y2', type: 'expression', bind: { t: 2 }, expression: formula },
      { id: 'y10', type: 'expression', bind: { t: 10 }, expression: formula },
      { id: 'spread', type: 'expression', expression: 'y10 - y2' },
    ],
    views: [
      { id: 'ns_curve', type: 'line_chart', label: '收益率曲线', data: 'curve', x: 'x', y: 'y' },
      { id: 'two_year', type: 'metric', label: '2Y 收益率', value: 'y2', precision: 3, unit: '%' },
      { id: 'ten_year', type: 'metric', label: '10Y 收益率', value: 'y10', precision: 3, unit: '%' },
      { id: 'term_spread', type: 'metric', label: '10Y-2Y 期限利差', value: 'spread', precision: 3, unit: '%' },
    ],
  };
}

function nsFormula(t: number, b0: number, b1: number, b2: number, tau: number): number {
  const f = (1 - Math.exp(-t / tau)) / (t / tau);
  return b0 + b1 * f + b2 * (f - Math.exp(-t / tau));
}

describe('V0.7 dynamic lowering + runtime', () => {
  it('gradient fixture: trajectory, metric and loss series semantics', () => {
    const lowered = lowerDynamics(gradientSpec(1));

    // recurrence lowering
    expect(lowered.computations.cmp_trajectory).toEqual({
      id: 'cmp_trajectory',
      op: 'dynamics.recurrence',
      inputs: { initial: 'x0', update: 'x - 2 * lr * x', iterations: 'steps' },
      outputs: ['trajectory'],
    });
    expect(lowered.variables.trajectory).toEqual({ type: 'array', value: [] });

    // recurrence line chart synthesizes a series computation
    expect(lowered.computations.cmp_loss__series).toEqual({
      id: 'cmp_loss__series',
      op: 'dynamics.series',
      inputs: { source: 'trajectory', expression: 'x^2', variable: 'x' },
      outputs: ['loss__series'],
    });
    const lossNode = lowered.nodes.find(n => n.id === 'loss');
    expect(lossNode?.type).toBe('display.line');
    expect(lossNode?.props).toEqual({ label: '损失曲线', x: 'x', y: 'y' });
    expect(lossNode?.bindings).toEqual({ data: 'loss__series' });
    expect(lowered.bindings.loss).toEqual({ data: 'loss__series' });

    // metric expression synthesis
    expect(lowered.computations.cmp_final__value).toEqual({
      id: 'cmp_final__value',
      op: 'dynamics.expression',
      inputs: { expression: 'last(trajectory)^2' },
      outputs: ['final__value'],
    });
    expect(lowered.nodes.find(n => n.id === 'final')?.bindings).toEqual({ value: 'final__value' });

    // control + function plot lowering
    expect(lowered.nodes.find(n => n.id === 'lr')).toMatchObject({
      type: 'control.slider',
      kind: 'control',
      bindings: { value: 'lr' },
      measure: { kind: 'control', variant: 'slider' },
    });
    expect(lowered.variables.lr).toEqual({ type: 'number', value: 0.1, min: 0.01, max: 0.5, step: 0.01 });
    expect(lowered.nodes.find(n => n.id === 'curve')).toMatchObject({
      type: 'math.function2d',
      kind: 'view',
      props: { label: 'f(x)=x²', expression: 'x^2', variable: 'x', xMin: -5, xMax: 5, overlay: 'trajectory' },
    });

    // runtime with steps = 1
    const oneStep = recomputeDocument(buildDocument(gradientSpec(1)));
    expect(oneStep.errors).toEqual({});
    expect(oneStep.document.variables.trajectory.value).toEqual([2, 1.6]);
    expect(oneStep.document.variables.final__value.value).toBeCloseTo(2.56, 12);
    const lossPoints = oneStep.document.variables.loss__series.value as { x: number; y: number }[];
    expect(lossPoints).toHaveLength(2);
    expect(lossPoints[0]).toEqual({ x: 2, y: 4 });
    expect(lossPoints[1].x).toBe(1.6);
    expect(lossPoints[1].y).toBeCloseTo(2.56, 12);

    // runtime with steps = 3
    const threeSteps = recomputeDocument(buildDocument(gradientSpec(3)));
    expect(threeSteps.errors).toEqual({});
    const trajectory = threeSteps.document.variables.trajectory.value as number[];
    expect(trajectory).toHaveLength(4);
    expect(trajectory[0]).toBeCloseTo(2, 12);
    expect(trajectory[1]).toBeCloseTo(1.6, 12);
    expect(trajectory[2]).toBeCloseTo(1.28, 12);
    expect(trajectory[3]).toBeCloseTo(1.024, 12);
    expect(threeSteps.document.variables.final__value.value).toBeCloseTo(1.024 * 1.024, 12);
  });

  it('Nelson-Siegel: sampled curve, expression metrics and tau sensitivity', () => {
    const spec = nelsonSiegelSpec(1.5);
    const lowered = lowerDynamics(spec);
    // point-producing sample data binds directly, metrics bind bare variables directly
    expect(lowered.computations.cmp_ns_curve).toBeUndefined();
    expect(lowered.nodes.find(n => n.id === 'ns_curve')?.bindings).toEqual({ data: 'curve' });
    expect(lowered.nodes.find(n => n.id === 'two_year')?.bindings).toEqual({ value: 'y2' });
    expect(lowered.nodes.find(n => n.id === 'two_year')?.props).toEqual({ label: '2Y 收益率', precision: 3, unit: '%' });
    expect(lowered.nodes.find(n => n.id === 'two_year')?.measure).toEqual({ kind: 'metric', variant: 'metric', label: '2Y 收益率' });
    expect(lowered.computations.cmp_curve).toMatchObject({
      op: 'dynamics.sample',
      inputs: { expression: expect.any(String), variable: 't', domain: [0.25, 30], samples: 120 },
      outputs: ['curve'],
    });

    const result = recomputeDocument(buildDocument(spec));
    expect(result.errors).toEqual({});
    const vars = result.document.variables;
    const expectedY2 = nsFormula(2, 3.5, -2, -1, 1.5);
    const expectedY10 = nsFormula(10, 3.5, -2, -1, 1.5);
    expect(vars.y2.value as number).toBeCloseTo(expectedY2, 9);
    expect(vars.y10.value as number).toBeCloseTo(expectedY10, 9);
    expect(vars.spread.value as number).toBeCloseTo(expectedY10 - expectedY2, 9);

    const points = vars.curve.value as { x: number; y: number }[];
    expect(Array.isArray(points)).toBe(true);
    expect(points).toHaveLength(120);
    expect(points[0].x).toBeCloseTo(0.25, 12);
    expect(points[119].x).toBeCloseTo(30, 12);
    const mid = points[59];
    expect(mid.x).toBeCloseTo(0.25 + ((30 - 0.25) * 59) / 119, 12);
    expect(points[0].y).toBeCloseTo(nsFormula(points[0].x, 3.5, -2, -1, 1.5), 9);
    expect(mid.y).toBeCloseTo(nsFormula(mid.x, 3.5, -2, -1, 1.5), 9);
    expect(points[119].y).toBeCloseTo(nsFormula(points[119].x, 3.5, -2, -1, 1.5), 9);

    // changing tau changes curve and metrics
    const other = recomputeDocument(buildDocument(nelsonSiegelSpec(2.5)));
    expect(other.errors).toEqual({});
    expect(other.document.variables.y2.value as number).not.toBeCloseTo(expectedY2, 6);
    expect(other.document.variables.y10.value as number).toBeCloseTo(nsFormula(10, 3.5, -2, -1, 2.5), 9);
    const otherPoints = other.document.variables.curve.value as { x: number; y: number }[];
    expect(otherPoints[0].y).not.toBeCloseTo(points[0].y, 6);
  });

  it('validates control variants and lowers props/bindings', () => {
    const lowered = lowerDynamics({
      controls: [
        { id: 'knobA', type: 'knob', label: 'Gain', min: 0, max: 10, step: 0.5, default: 2 },
        { id: 'flag', type: 'switch', default: true },
        { id: 'mode', type: 'select', options: ['a', 'b'], default: 'b' },
        { id: 'joy', type: 'joystick2d', default: [1, -2] },
      ],
    });
    expect(lowered.variables.knobA).toEqual({ type: 'number', value: 2, min: 0, max: 10, step: 0.5 });
    expect(lowered.variables.flag).toEqual({ type: 'boolean', value: true });
    expect(lowered.variables.mode).toEqual({ type: 'string', value: 'b' });
    expect(lowered.variables.joy).toEqual({ type: 'vector2', value: [1, -2] });
    expect(lowered.nodes.find(n => n.id === 'knobA')).toMatchObject({ type: 'control.knob', bindings: { value: 'knobA' } });
    expect(lowered.nodes.find(n => n.id === 'flag')).toMatchObject({ type: 'control.switch', props: { label: 'flag', checked: true }, bindings: { checked: 'flag' } });
    expect(lowered.nodes.find(n => n.id === 'mode')).toMatchObject({ type: 'control.select', props: { label: 'mode', options: ['a', 'b'], value: 'b' }, bindings: { value: 'mode' } });
    expect(lowered.nodes.find(n => n.id === 'joy')).toMatchObject({ type: 'control.joystick2d', props: { label: 'joy', value: [1, -2] }, bindings: { value: 'joy' } });
  });

  it('rejects invalid specs with diagnostic paths', () => {
    const unknown = expectIntentError(() =>
      lowerDynamics({
        controls: [{ id: 'a', type: 'slider', default: 1 }],
        compute: [{ id: 'bad', type: 'expression', expression: 'missing + a' }],
      }),
    );
    expect(unknown.diagnostics[0].path).toBe('/compute/0/expression');
    expect(unknown.diagnostics[0].code).toBe('UNKNOWN_VARIABLE');
    expect(unknown.diagnostics[0].hint).toContain('a');

    const forbidden = expectIntentError(() =>
      lowerDynamics({ compute: [{ id: 'bad', type: 'expression', expression: 'eval(1)' }] }),
    );
    expect(forbidden.diagnostics[0].path).toBe('/compute/0/expression');
    expect(['FORBIDDEN_IDENTIFIER', 'UNAUTHORIZED_FUNCTION']).toContain(forbidden.diagnostics[0].code);

    const unknownFunction = expectIntentError(() =>
      lowerDynamics({ compute: [{ id: 'bad', type: 'expression', expression: 'foo(1)' }] }),
    );
    expect(unknownFunction.diagnostics[0].path).toBe('/compute/0/expression');
    expect(unknownFunction.diagnostics[0].code).toBe('UNAUTHORIZED_FUNCTION');

    const property = expectIntentError(() =>
      lowerDynamics({ compute: [{ id: 'bad', type: 'expression', expression: 'x.foo' }] }),
    );
    expect(property.diagnostics[0].path).toBe('/compute/0/expression');
    expect(property.diagnostics[0].code).toBe('PROPERTY_ACCESS_DENIED');

    const selfRef = expectIntentError(() =>
      lowerDynamics({ compute: [{ id: 'loop', type: 'expression', expression: 'loop + 1' }] }),
    );
    expect(selfRef.diagnostics[0].code).toBe('CYCLE_DETECTED');
    expect(selfRef.diagnostics[0].path).toBe('/compute/0/expression');

    const duplicate = expectIntentError(() =>
      lowerDynamics({
        controls: [
          { id: 'dup', type: 'slider', default: 1 },
          { id: 'dup', type: 'slider', default: 2 },
        ],
      }),
    );
    expect(duplicate.diagnostics[0].code).toBe('DUPLICATE_VARIABLE');
    expect(duplicate.diagnostics[0].path).toBe('/controls/1/id');

    const duplicateCompute = expectIntentError(() =>
      lowerDynamics({
        controls: [{ id: 'same', type: 'slider', default: 1 }],
        compute: [{ id: 'same', type: 'expression', expression: '1 + 1' }],
      }),
    );
    expect(duplicateCompute.diagnostics[0].code).toBe('DUPLICATE_VARIABLE');
    expect(duplicateCompute.diagnostics[0].path).toBe('/compute/0/id');

    const tooManyIterations = expectIntentError(() =>
      lowerDynamics({
        controls: [{ id: 'x0', type: 'slider', default: 1 }],
        compute: [{ id: 'traj', type: 'recurrence', initial: 'x0', update: 'x', iterations: 5000 }],
      }),
    );
    expect(tooManyIterations.diagnostics[0].code).toBe('ITERATION_LIMIT');
    expect(tooManyIterations.diagnostics[0].path).toBe('/compute/0/iterations');

    const tooManySamples = expectIntentError(() =>
      lowerDynamics({
        compute: [{ id: 'curve', type: 'sample', expression: 'x^2', domain: [0, 1], samples: 5000 }],
      }),
    );
    expect(tooManySamples.diagnostics[0].code).toBe('SAMPLE_LIMIT');
    expect(tooManySamples.diagnostics[0].path).toBe('/compute/0/samples');

    const badControl = expectIntentError(() =>
      lowerDynamics({ controls: [{ id: 'c', type: 'color' as unknown as 'slider' }] }),
    );
    expect(badControl.diagnostics[0].code).toBe('INVALID_CONTROL_TYPE');
    expect(badControl.diagnostics[0].path).toBe('/controls/0/type');

    const badDomain = expectIntentError(() =>
      lowerDynamics({ compute: [{ id: 'curve', type: 'sample', expression: 'x', domain: [2, 1], samples: 10 }] }),
    );
    expect(badDomain.diagnostics[0].code).toBe('INVALID_DOMAIN');
    expect(badDomain.diagnostics[0].path).toBe('/compute/0/domain');

    const badOverlay = expectIntentError(() =>
      lowerDynamics({
        controls: [{ id: 'a', type: 'slider', default: 1 }],
        views: [{ id: 'plot', type: 'function_plot', expression: 'x^2', overlay: 'a' }],
      }),
    );
    expect(badOverlay.diagnostics[0].code).toBe('INVALID_OVERLAY');
    expect(badOverlay.diagnostics[0].path).toBe('/views/0/overlay');

    const viewCollision = expectIntentError(() =>
      lowerDynamics({
        controls: [{ id: 'shared', type: 'slider', default: 1 }],
        views: [{ id: 'shared', type: 'metric', label: 'm', value: 'shared' }],
      }),
    );
    expect(viewCollision.diagnostics[0].code).toBe('DUPLICATE_NODE');
    expect(viewCollision.diagnostics[0].path).toBe('/views/0/id');

    const badViewExpr = expectIntentError(() =>
      lowerDynamics({ views: [{ id: 'plot', type: 'function_plot', expression: 'y + 1' }] }),
    );
    expect(badViewExpr.diagnostics[0].code).toBe('UNKNOWN_VARIABLE');
    expect(badViewExpr.diagnostics[0].path).toBe('/views/0/expression');
  });

  it('allows function plots to reference numeric controls and computed variables', () => {
    const result = lowerDynamics({
      controls: [{ id: 'price', type: 'slider', default: 28 }],
      compute: [{ id: 'margin', type: 'expression', expression: 'price - 9' }],
      views: [{ id: 'profit', type: 'function_plot', expression: 'margin * x - 18000', domain: [0, 4200] }],
    });
    expect(result.nodes.find(n => n.id === 'profit')?.props.expression).toBe('margin * x - 18000');
  });

  it('surfaces runtime errors explicitly and coerces object points', () => {
    // runtime iteration limit (bypasses lowering static check)
    const iterDoc = createEmptyDocument('iter', 'doc-iter');
    iterDoc.variables.trajectory = { type: 'array', value: [] };
    iterDoc.computations.cmp_trajectory = {
      id: 'cmp_trajectory',
      op: 'dynamics.recurrence',
      inputs: { initial: 1, update: 'x + 1', iterations: 5000 },
      outputs: ['trajectory'],
    };
    const iterResult = recomputeDocument(iterDoc);
    expect(iterResult.errors.cmp_trajectory).toContain('ITERATION_LIMIT');

    // runtime iteration limit on 0 iterations
    const zeroDoc = structuredClone(iterDoc);
    zeroDoc.computations.cmp_trajectory.inputs.iterations = 0;
    expect(recomputeDocument(zeroDoc).errors.cmp_trajectory).toContain('ITERATION_LIMIT');

    // non-finite results (division by zero and sqrt of negative)
    const nonFinite = recomputeDocument(
      buildDocument({
        compute: [
          { id: 'div', type: 'expression', expression: '1 / 0' },
          { id: 'nan', type: 'expression', expression: 'sqrt(-1)' },
        ],
      }),
    );
    expect(nonFinite.errors.cmp_div).toMatch(/Division by zero/i);
    expect(nonFinite.errors.cmp_nan).toMatch(/Non-finite/i);

    // recurrence budget exhaustion
    const expensive = recomputeDocument(
      buildDocument({
        compute: [{ id: 'traj', type: 'recurrence', initial: 0, update: 'sum(range(1, 1000)) + x', iterations: 1000 }],
      }),
    );
    expect(expensive.errors.cmp_traj).toMatch(/budget/i);

    // object point coercion for array variables
    const sampled = recomputeDocument(
      buildDocument({
        compute: [{ id: 'curve', type: 'sample', expression: 'x^2', domain: [0, 1], samples: 3 }],
      }),
    );
    expect(sampled.errors).toEqual({});
    const curve = sampled.document.variables.curve.value as { x: number; y: number }[];
    expect(curve).toEqual([
      { x: 0, y: 0 },
      { x: 0.5, y: 0.25 },
      { x: 1, y: 1 },
    ]);

    // `last` / `log` / `first` runtime additions
    expect(evaluateAst(parseExpression('last([1, 2, 3])'), {})).toBe(3);
    expect(evaluateAst(parseExpression('first([4, 5])'), {})).toBe(4);
    expect(() => evaluateAst(parseExpression('last([])'), {})).toThrow();
    expect(evaluateAst(parseExpression('log(exp(2))'), {})).toBeCloseTo(2, 12);
    expect(evaluateAst(parseExpression('log10(1000)'), {})).toBeCloseTo(3, 12);
  });

  it('lowers deterministically', () => {
    for (const spec of [gradientSpec(1), nelsonSiegelSpec(1.5)]) {
      const first = lowerDynamics(spec);
      const second = lowerDynamics(spec);
      expect(second).toEqual(first);
      expect(JSON.stringify(second)).toBe(JSON.stringify(first));
    }
  });
});
