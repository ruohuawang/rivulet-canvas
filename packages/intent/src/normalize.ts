import { IntentError } from './types';

const CONTENT_FIELDS = new Set(['layout', 'groups', 'nodes', 'edges', 'controls', 'compute', 'views']);
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function invalid(path: string, message: string): never {
  throw new IntentError(message, [{ code: 'INTENT_AMBIGUOUS_CONTENT', severity: 'error', path, message }]);
}

/** Normalize unambiguous alternate shapes before strict validation. Input is a parsed JSON value. */
export function normalizeIntent(value: unknown): unknown {
  if (!record(value)) return value;
  const result = { ...value };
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
      if (!record(view) || view.type !== 'line_chart' || !Array.isArray(view.data) || !Array.isArray(view.y)) return view;
      if (view.data.length !== view.y.length || !view.data.every(x => typeof x === 'string') ||
          !view.y.every(x => typeof x === 'string')) return view;
      const { data, y, ...rest } = view;
      return { ...rest, type: 'category_chart', labels: data, values: y };
    });
    if ((result.views as unknown[]).some(v => record(v) && (v.type === 'text_block' || v.type === 'math_block'))) {
      const layout = record(result.layout) ? result.layout : {};
      result.layout = { direction: 'dashboard', columns: 1, ...layout };
    }
  }
  return result;
}
