import { describe, expect, it } from 'vitest';
import type { Json, RcpDocument, RcpNode, Variable } from '@rcp/protocol';
import { isInlineControlValue, isWritableInlineValue, sameInlineControlValue } from '../../packages/adapter-deepseek/src/inline-values';

describe('inline control values', () => {
  const variable = (type: Variable['type']): Variable => ({ type, value: null });

  it('accepts finite values matching supported control types', () => {
    expect(isInlineControlValue(variable('number'), 0.25)).toBe(true);
    expect(isInlineControlValue(variable('boolean'), false)).toBe(true);
    expect(isInlineControlValue(variable('string'), 'stress')).toBe(true);
    expect(isInlineControlValue(variable('vector2'), [0.5, -0.25])).toBe(true);
    expect(sameInlineControlValue([0.5, -0.25], [0.5, -0.25])).toBe(true);
    expect(sameInlineControlValue([0.5, -0.25], [0.5, 0.25])).toBe(false);
  });

  it('rejects mismatches and values that cannot be safely committed', () => {
    expect(isInlineControlValue(variable('number'), Infinity)).toBe(false);
    expect(isInlineControlValue(variable('boolean'), 'true')).toBe(false);
    expect(isInlineControlValue(variable('string'), 'x'.repeat(1025))).toBe(false);
    expect(isInlineControlValue(variable('vector2'), [1, NaN])).toBe(false);
    expect(isInlineControlValue(variable('array'), [1, 2])).toBe(false);
    expect(isInlineControlValue(undefined, 1)).toBe(false);
    expect(isInlineControlValue({ type: 'number', value: 0, min: 0, max: 1, step: 0.1 }, 0.35)).toBe(false);
    expect(isInlineControlValue({ type: 'number', value: 0, min: 0, max: 1, step: 0.1 }, 1.1)).toBe(false);
  });

  it('enforces hidden/locked controls, computed outputs, unbound variables, select options, bound slider limits and joystick radius', () => {
    const node = (id: string, type: string, bindings: Record<string, string>, props: Record<string, Json> = {},
      extra: Partial<RcpNode> = {}): RcpNode => ({
      id, type, componentVersion: 1, parentId: null, transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      z: 0, locked: false, hidden: false, props, style: {}, bindings, sourceIds: [], ...extra,
    });
    const doc = {
      variables: {
        rate: { type: 'number', value: 0.5, min: 0, max: 1, step: 0.1 },
        mode: { type: 'string', value: 'A' },
        options: { type: 'array', value: ['A', 'B'] },
        direction: { type: 'vector2', value: [0, 0] },
        output: { type: 'number', value: 1 },
        secret: { type: 'boolean', value: false },
        boundMin: { type: 'number', value: 0.2 }, boundMax: { type: 'number', value: 0.8 }, boundStep: { type: 'number', value: 0.2 },
        brokenLimit: { type: 'string', value: 'not-a-number' },
        unbound: { type: 'number', value: 0 },
      },
      nodes: {
        slider: node('slider', 'control.slider', { value: 'rate', min: 'boundMin', max: 'boundMax', step: 'boundStep' }, { step: 0.1 }),
        select: node('select', 'control.select', { value: 'mode', options: 'options' }),
        joy: node('joy', 'control.joystick2d', { value: 'direction' }, { radius: 54 }),
        derived: node('derived', 'control.slider', { value: 'output' }),
        hidden: node('hidden', 'control.switch', { checked: 'secret' }, {}, { hidden: true }),
        locked: node('locked', 'control.switch', { checked: 'secret' }, {}, { locked: true }),
      },
      computations: { calc: { id: 'calc', op: 'math.expression', inputs: {}, outputs: ['output'] } },
    } as unknown as RcpDocument;
    expect(isWritableInlineValue(doc, 'rate', 0.4)).toBe(true);
    for (const [id, value] of [
      ['rate', 0.1], ['rate', 0.9], ['rate', 0.5], ['rate', 1.2], // bound min/max/step and inline step
      ['mode', 'C'], ['mode', 1], // select option binding
      ['direction', [0.8, 0.8]], ['direction', [1, 1]], // joystick unit radius
      ['output', 2], // computed output
      ['unbound', 2], // unbound variable
      ['secret', true], // hidden + locked control
    ] as const) expect(isWritableInlineValue(doc, id, value)).toBe(false);
    expect(isWritableInlineValue(doc, 'direction', [0.6, 0.8])).toBe(true);
    expect(isWritableInlineValue(doc, 'mode', 'B')).toBe(true);
    expect(isWritableInlineValue(doc, 'missing', 1)).toBe(false);
    // A bound constraint that resolves to a non-numeric value must not silently drop the limit.
    const broken = { ...doc, nodes: { ...doc.nodes,
      broken: node('broken', 'control.slider', { value: 'rate', max: 'brokenLimit' }) } } as unknown as RcpDocument;
    expect(isWritableInlineValue(broken, 'rate', 0.4)).toBe(false);
  });
});
