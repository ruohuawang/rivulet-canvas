import React from 'react';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { compileIntent } from '@rcp/intent';
import { callCanvasTool, createToolContext } from '@rcp/agent-tools';
import { DocumentEngine } from '@rcp/core';
import { validateDocument, type VectorScene, type Json } from '@rcp/protocol';
import { getPorts } from '@rcp/components/catalog';
import { VectorDiagram } from '../../packages/components/src/VectorDiagram';
import { NodeRenderer } from '../../packages/components/src/NodeRenderer';

describe('composable vector explanations', () => {
  it('compiles the example as ordered text, math, diagram and text', async () => {
    const intent = JSON.parse(readFileSync('examples/conceptual-weight-function.intent.json', 'utf8'));
    const { document } = await compileIntent(intent);
    expect(validateDocument(document, { getPorts }).valid).toBe(true);
    expect(document.nodes.intro.type).toBe('rich.markdown');
    expect(document.nodes.expansion.type).toBe('rich.latex');
    expect(document.nodes.mapping.type).toBe('diagram.vector');
    expect(document.nodes.intro.transform.y).toBeLessThan(document.nodes.expansion.transform.y);
    expect(document.nodes.expansion.transform.y).toBeLessThan(document.nodes.mapping.transform.y);
    expect(document.nodes.mapping.transform.y).toBeLessThan(document.nodes.note.transform.y);
    const svg = renderToStaticMarkup(React.createElement(VectorDiagram, { scene: document.nodes.mapping.props.scene as unknown as VectorScene, label: 'Mapping' }));
    expect(svg).toContain('<svg');
    expect(svg).toContain('<path');
    expect(svg).toContain('marker-end');
    expect(svg).toContain('功能空间');
    const rendered = renderToStaticMarkup(React.createElement(NodeRenderer, {
      node: document.nodes.mapping, resolvedProps: document.nodes.mapping.props,
      variables: document.variables, dark: false, inline: true,
    }));
    expect(rendered).toContain('<svg');
    expect(rendered).not.toContain('Invalid component props');
    const engine = new DocumentEngine();
    const result = await callCanvasTool('canvas_create_intent', { intent }, createToolContext(engine));
    expect(result.ok, JSON.stringify(result.error)).toBe(true);
    expect((result.data as { presentation: string }).presentation).toBe('inline');
  });

  it('rejects external markup and unsafe colors before storing a document', async () => {
    const engine = new DocumentEngine();
    const ctx = createToolContext(engine);
    const elements: Json[] = [
      { type: 'path', d: '<script>alert(1)</script>' },
      { type: 'line', x1: 0, y1: 0, x2: 20, y2: 20, stroke: 'url(https://example.org)' },
    ];
    for (const element of elements) {
      const result = await callCanvasTool('canvas_create_intent', { intent: { version: 1, title: 'Invalid',
        views: [{ id: 'diagram', type: 'vector_diagram', scene: { width: 100, height: 100, elements: [element] } }] } }, ctx);
      expect(result.ok).toBe(false);
    }
    expect(engine.listDocuments()).toHaveLength(0);
  });
});
