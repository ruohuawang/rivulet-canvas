import { describe, expect, it } from 'vitest';
import { DocumentEngine } from '@rcp/core';
import { callCanvasTool, createToolContext, getCanvasTool } from '@rcp/agent-tools';

const intent = {
  version: 1, title: 'Price experiment', layout: { direction: 'dashboard' },
  controls: [{ id: 'price', type: 'slider', label: 'Price', min: 1, max: 10, step: 1, default: 5 }],
};

describe('zero-shot canvas intent guidance', () => {
  it('creates a canvas from a supplied intent', async () => {
    const result = await callCanvasTool('canvas_create_intent', {
      intent, presentation: 'inline',
    }, createToolContext(new DocumentEngine()));
    expect(result.ok).toBe(true);
  });

  it('applies title and control labels', async () => {
    const engine = new DocumentEngine();
    const result = await callCanvasTool('canvas_create_intent', {
      intent, title: 'New title', labels: { price: 'Unit price' },
    }, createToolContext(engine));
    expect(result.ok).toBe(true);
    const data = result.data as { id: string; title: string };
    expect(data.title).toBe('New title');
    expect(engine.readSync(data.id)).toBeTruthy();
  });

  it('rejects unknown label ids', async () => {
    const result = await callCanvasTool('canvas_create_intent', {
      intent, labels: { missing: 'Unknown' },
    }, createToolContext(new DocumentEngine()));
    expect(result.error?.code).toBe('UNKNOWN_LABEL_ID');
  });

  it('returns JSON-safe diagnostics for incomplete intents', async () => {
    const result = await callCanvasTool('canvas_create_intent', {
      intent: 'title: Incomplete', presentation: 'inline',
    }, createToolContext(new DocumentEngine()));
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('INTENT_VERSION');
    expect(result).toEqual(JSON.parse(JSON.stringify(result)));
  });

  it('rejects an empty canvas intent', async () => {
    const result = await callCanvasTool('canvas_create_intent', {
      intent: { version: 1, title: 'Empty' }, presentation: 'inline',
    }, createToolContext(new DocumentEngine()));
    expect(result.error?.code).toBe('INTENT_EMPTY_CONTENT');
    expect(result).toEqual(JSON.parse(JSON.stringify(result)));
  });

  it('requires intent and does not advertise recipes', async () => {
    const result = await callCanvasTool('canvas_create_intent', {
      recipe: 'unknown', scenario: 'baseline',
    }, createToolContext(new DocumentEngine()));
    expect(result.error?.code).toBe('INVALID_ARGS');
    expect(result.error?.message).toContain('intent');
    const schema = getCanvasTool('canvas_create_intent')!.parameters;
    expect(schema.properties).not.toHaveProperty('recipe');
  });
});
