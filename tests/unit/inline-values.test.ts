import { describe, expect, it } from 'vitest';
import type { Variable } from '@rcp/protocol';
import { isInlineControlValue, sameInlineControlValue } from '../../packages/adapter-deepseek/src/inline-values';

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
  });
});
