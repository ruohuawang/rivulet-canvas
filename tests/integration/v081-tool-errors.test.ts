import { describe, expect, it } from 'vitest';
import { DocumentEngine } from '@rcp/core';
import { callCanvasTool, createToolContext } from '@rcp/agent-tools';

describe('canvas intent tool guidance', () => {
  const context = createToolContext(new DocumentEngine());
  it('accepts the documented Nelson–Siegel call', async () => {
    const result = await callCanvasTool('canvas_create_intent', {
      recipe: 'nelson_siegel', parameters: { scenario: 'baseline' }, presentation: 'inline',
    }, context);
    expect(result.ok).toBe(true);
  });
  it('applies title and labels during creation', async () => {
    const engine = new DocumentEngine();
    const result = await callCanvasTool('canvas_create_intent', {
      recipe: 'nelson_siegel', presentation: 'inline',
      title: 'Yield curve', labels: { beta1: 'Slope', two_year: '2 years' },
    }, createToolContext(engine));
    expect(result.ok).toBe(true);
    const data = result.data as { id: string; title: string };
    expect(data.title).toBe('Yield curve');
    expect(engine.readSync(data.id)).toBeTruthy();
  });
  it('rejects unknown label ids', async () => {
    const result = await callCanvasTool('canvas_create_intent', {
      recipe: 'nelson_siegel', labels: { missing: 'Unknown' },
    }, createToolContext(new DocumentEngine()));
    expect(result.error?.code).toBe('INVALID_ARGS');
  });
  it('identifies unknown fields and supplies a usable example', async () => {
    const result = await callCanvasTool('canvas_create_intent', {
      recipe: 'nelson_siegel', scenario: 'baseline',
    }, context);
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('INVALID_ARGS');
    expect(result.error?.message).toContain('scenario');
    expect(result.error?.message).toContain('"parameters":{"scenario":"baseline"}');
  });
});
