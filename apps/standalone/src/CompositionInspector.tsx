import React, { useState } from 'react';
import type { CompositionSource, Json } from '@rcp/protocol';
import { compileBoundComposition, SCALE_NAMES } from '@rcp/intent';
import type { Workspace } from './state';

/** Edit declared source parameters as a single revision. Bound parameters use the Variables panel. */
export function CompositionInspector({ ws, nodeId, source }: { ws: Workspace; nodeId: string; source: CompositionSource }) {
  const vars = (source.dsl.vars ?? {}) as Record<string, Json>;
  const [draft, setDraft] = useState<Record<string, Json>>(() => structuredClone(vars));
  const [overrides, setOverrides] = useState<Record<string, Record<string, Json>>>(() =>
    structuredClone((source.dsl.overrides ?? {}) as Record<string, Record<string, Json>>));
  const matrices = Object.entries(source.semanticIds).filter(([, kind]) => kind === 'matrix').map(([path]) => path);
  const [matrix, setMatrix] = useState(matrices[0] ?? '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (!ws.doc) return null;
  const doc = ws.doc;
  async function apply() {
    setError('');
    setBusy(true);
    try {
      const next = { ...source, dsl: { ...source.dsl, vars: draft, overrides } };
      const compiled = compileBoundComposition({ ...next.dsl, bindings: next.bindings }, doc.variables);
      const ok = await ws.commit([{ op: 'replace', path: `/nodes/${nodeId}/props/compositionSource`, value: compiled.source as unknown as Json }]);
      if (!ok) setError('The document could not be updated. Check the revision and try again.');
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  function setMatrixField(field: string, value: Json | undefined) {
    setOverrides(previous => {
      const entry = { ...(previous[matrix] ?? {}) };
      if (value === undefined) delete entry[field]; else entry[field] = value;
      return { ...previous, [matrix]: entry };
    });
  }
  return <section style={{ display: 'grid', gap: 8 }}>
    {matrices.length > 0 && <>
      <div className="rc-label">Matrix component</div>
      <select className="rc-select" aria-label="Matrix component" value={matrix} onChange={e => setMatrix(e.target.value)}>
        {matrices.map(path => <option key={path} value={path}>{path}</option>)}
      </select>
      {(['rows', 'cols'] as const).map(field => <label key={field}>
        {field} <input className="rc-input" aria-label={`Matrix ${field}`} type="number" min={1} max={16}
          placeholder="Inherited" value={String(overrides[matrix]?.[field] ?? '')}
          onChange={e => setMatrixField(field, e.target.value ? Number(e.target.value) : undefined)} />
      </label>)}
      <label>Color scale <select className="rc-select" aria-label="Matrix color scale" value={String(overrides[matrix]?.scale ?? '')}
        onChange={e => setMatrixField('scale', e.target.value || undefined)}>
        <option value="">Inherited</option>{SCALE_NAMES.map(scale => <option key={scale} value={scale}>{scale}</option>)}
      </select></label>
    </>}
    <div className="rc-label">Composition parameters</div>
    {Object.entries(draft).map(([key, value]) => {
      const bound = source.bindings[key];
      if (typeof value !== 'number' && typeof value !== 'string') return null;
      const direction = typeof value === 'string' && ['dir', 'direction'].includes(key);
      return <label key={key} style={{ display: 'grid', gap: 3 }}>
        <span className="rc-label">{key}{bound ? ` · ${bound}` : ''}</span>
        {direction
          ? <select className="rc-select" aria-label={key} disabled={!!bound} value={String(value)} onChange={e => setDraft(v => ({ ...v, [key]: e.target.value }))}>
              <option value="row">row</option><option value="column">column</option>
            </select>
          : <input className="rc-input" aria-label={key} type={typeof value === 'number' ? 'number' : 'text'}
              disabled={!!bound} value={bound ? String(doc.variables[bound]?.value ?? '') : String(value)}
              onChange={e => setDraft(v => ({ ...v, [key]: typeof value === 'number' ? Number(e.target.value) : e.target.value }))} />}
      </label>;
    })}
    <button className="rc-btn" disabled={busy} onClick={() => void apply()}>Apply composition parameters</button>
    {error && <div role="alert">{error}</div>}
  </section>;
}
