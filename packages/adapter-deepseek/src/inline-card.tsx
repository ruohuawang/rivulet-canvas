import React from 'react';
import type { Json } from '@rcp/protocol';

/** Compact Inline presentation card used by the standalone inline mode and documented for DeepSeek's tool.call.toolview slot. */
export function InlineCanvasCard({ documentId, revision, title, summary, onExpand, onCopy, onCite }: {
  documentId: string; revision: number; title: string; summary: string;
  onExpand?: () => void; onCopy?: () => void; onCite?: () => void;
}) {
  return (
    <article className="rc-glass" style={{ borderRadius: 'var(--rc-radius-lg)', padding: 14, display: 'flex', flexDirection: 'column', gap: 8 }} data-inline-canvas={documentId}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <div>
          <div style={{ fontWeight: 600, fontSize: 15 }}>{title}</div>
          <div className="rc-label rc-mono">{documentId} · rev {revision}</div>
        </div>
        <span className="rc-badge rc-badge-agent">Inline</span>
      </div>
      <p style={{ margin: 0, fontSize: 13, color: 'var(--rc-muted)' }}>{summary}</p>
      <div style={{ display: 'flex', gap: 6 }}>
        <button className="rc-btn" onClick={onExpand} data-inline-action="expand">Expand</button>
        <button className="rc-btn" onClick={onCopy} data-inline-action="copy">Copy</button>
        <button className="rc-btn" onClick={onCite} data-inline-action="cite">Cite</button>
      </div>
    </article>
  );
}

export function summarizeInlineContext(context: Json): string {
  if (!context || typeof context !== 'object') return 'No canvas context';
  const c = context as Record<string, unknown>;
  const nodes = c.nodes as Record<string, unknown> | undefined;
  return `${nodes ? Object.keys(nodes).length : 0} selected object(s) · revision ${String(c.revision ?? '?')}`;
}
