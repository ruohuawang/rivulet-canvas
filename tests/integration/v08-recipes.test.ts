import { describe, expect, it } from 'vitest';
import { compileIntent, expandRecipe } from '@rcp/intent';

describe('V0.8 recipes', () => {
  it.each(['nelson_siegel', 'gradient_descent', 'flowchart'])('compiles %s', async name => {
    const result = await compileIntent(expandRecipe(name));
    expect(Object.keys(result.document.nodes).length).toBeGreaterThan(0);
  });
  it('validates parameter paths and rejects unknown recipes', () => {
    expect(() => expandRecipe('nelson_siegel', { decay: 0 })).toThrow();
    expect(() => expandRecipe('unknown')).toThrow();
    expect(() => expandRecipe('nelson_siegel', { scenario: ['baseline'] })).toThrow();
    expect(() => expandRecipe('nelson_siegel', { beta0: 8, scenario: 'parallel_up' })).toThrow();
    expect(() => expandRecipe('nelson_siegel', { beta1: Infinity })).toThrow();
  });
  it('preserves parallel shifts and spread', async () => {
    const base = await compileIntent(expandRecipe('nelson_siegel'));
    const shifted = await compileIntent(expandRecipe('nelson_siegel', { scenario: 'parallel_up' }));
    const value = (doc: typeof base.document, key: string) => Number(doc.variables[key]?.value);
    expect(value(shifted.document, 'y2') - value(base.document, 'y2')).toBeCloseTo(1, 6);
    expect(value(shifted.document, 'y10') - value(base.document, 'y10')).toBeCloseTo(1, 6);
    expect(value(shifted.document, 'spread') - value(base.document, 'spread')).toBeCloseTo(0, 6);
  });
});
