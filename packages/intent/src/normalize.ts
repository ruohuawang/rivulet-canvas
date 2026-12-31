import { IntentError } from './types';
import { expandDrawing } from './drawing';
import { ComposeError } from './compose';
import { compileBoundComposition } from './composition-source';
import type { Variable, Json } from '@rcp/protocol';

const CONTENT_FIELDS = new Set(['layout', 'groups', 'nodes', 'edges', 'controls', 'compute', 'views']);
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function invalid(path: string, message: string): never {
  throw new IntentError(message, [{ code: 'INTENT_AMBIGUOUS_CONTENT', severity: 'error', path, message }]);
}

function expandComposition(raw: unknown, title: string, controls: unknown): Pick<import('./types').IntentDocumentV1, 'views' | 'layout'> {
  try {
    const variables: Record<string, Variable> = {};
    if (Array.isArray(controls)) for (const c of controls) {
      if (!record(c) || typeof c.id !== 'string') continue;
      const value = c.default ?? c.value ?? (c.type === 'switch' ? false : c.type === 'select' ? (Array.isArray(c.options) ? c.options[0] : '') : c.min);
      if (value !== undefined) variables[c.id] = { type: typeof value === 'number' ? 'number' : typeof value === 'boolean' ? 'boolean' : typeof value === 'string' ? 'string' : 'vector2', value: value as Json,
        ...(typeof c.min === 'number' ? { min: c.min } : {}), ...(typeof c.max === 'number' ? { max: c.max } : {}) };
    }
    const compiled = compileBoundComposition(raw, variables);
    const views: NonNullable<import('./types').IntentDocumentV1['views']> = [];
    if (compiled.caption) views.push({ id: 'caption', type: 'text_block', text: compiled.caption });
    views.push({ id: 'diagram', type: 'vector_diagram', label: compiled.label ?? title, scene: compiled.scene });
    if (compiled.note) views.push({ id: 'note', type: 'text_block', text: compiled.note });
    return { views, layout: { direction: 'dashboard', columns: 1 } };
  } catch (error) {
    if (error instanceof ComposeError) {
      throw new IntentError(error.message, [{
        code: error.code, severity: 'error', path: error.path, message: error.message, ...(error.hint ? { hint: error.hint } : {}),
      }], error.code);
    }
    invalid('/composition', error instanceof Error ? error.message : String(error));
  }
}

/** Normalize unambiguous alternate shapes before strict validation. Input is a parsed JSON value. */
export function normalizeIntent(value: unknown): unknown {
  if (!record(value)) return value;
  const result = { ...value };
  if (result.composition !== undefined) {
    if (result.content !== undefined || result.drawing !== undefined || [...CONTENT_FIELDS].some(key => !['layout', 'controls', 'compute'].includes(key) && result[key] !== undefined)) {
      invalid('/composition', 'Use composition alone or supply explicit nodes and views');
    }
    const expanded = expandComposition(result.composition, typeof result.title === 'string' ? result.title : 'Composition', result.controls);
    if (record(result.layout) && result.layout.nodeGap !== undefined) {
      expanded.layout = { ...expanded.layout, nodeGap: result.layout.nodeGap as number };
    }
    delete result.composition;
    return { theme: 'paper', ...result, ...expanded };
  }
  if (result.drawing !== undefined) {
    if (result.content !== undefined || [...CONTENT_FIELDS].some(key => key !== 'layout' && result[key] !== undefined)) {
      invalid('/drawing', 'Use drawing alone or supply explicit nodes and views');
    }
    const expanded = expandDrawing(result.drawing);
    // The drawing owns the geometry. A redundant direction must not reorder the explanation.
    if (record(result.layout) && result.layout.nodeGap !== undefined) {
      expanded.layout = { ...expanded.layout, nodeGap: result.layout.nodeGap as number };
    }
    delete result.drawing;
    return { theme: 'paper', ...result, ...expanded };
  }
  if (result.content !== undefined) {
    if (!record(result.content)) invalid('/content', 'content must be an object');
    for (const [key, entry] of Object.entries(result.content)) {
      if (!CONTENT_FIELDS.has(key)) invalid('/content/' + key, 'Unsupported content field "' + key + '"');
      if (result[key] !== undefined) invalid('/content/' + key, 'Field "' + key + '" appears both at root and in content');
      result[key] = entry;
    }
    delete result.content;
  }
  if (Array.isArray(result.views)) {
    result.views = result.views.map(view => {
      if (record(view) && view.type === 'math_block' && view.text === undefined && typeof view.expression === 'string') {
        const { expression, ...rest } = view;
        return { ...rest, text: expression };
      }
      if (!record(view) || view.type !== 'line_chart' || !Array.isArray(view.data) || !Array.isArray(view.y)) return view;
      if (view.data.length !== view.y.length || !view.data.every(x => typeof x === 'string') ||
          !view.y.every(x => typeof x === 'string')) return view;
      const { data, y, ...rest } = view;
      return { ...rest, type: 'category_chart', labels: data, values: y };
    });
    if ((result.views as unknown[]).some(v => record(v) && (v.type === 'text_block' || v.type === 'math_block'))) {
      const layout = record(result.layout) ? result.layout : {};
      result.layout = { direction: 'dashboard', columns: 1, ...layout };
      if (layout.direction === 'TB' && layout.columns === 1 && !result.nodes && !result.edges && !result.groups) {
        result.layout = { ...layout, direction: 'dashboard' };
      }
    }
  }
  return result;
}
