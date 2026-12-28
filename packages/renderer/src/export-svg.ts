import type { RcpDocument } from '@rcp/protocol';
import { documentBounds, svgPathFromEdge, worldBounds, worldCorners } from '@rcp/scene';

export function escapeXml(value: string): string {
  return value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]!));
}

/** Static SVG export with sanitized text and no scripts/foreignObject. */
export function exportSvg(doc: RcpDocument, theme: { canvas: string; surface: string; text: string; muted: string; border: string; organic: string; agent: string }): string {
  const b = documentBounds(doc);
  const pad = 48;
  const minX = b.x - pad, minY = b.y - pad;
  const width = Math.max(320, b.width + pad * 2), height = Math.max(240, b.height + pad * 2);
  const lines: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${minX} ${minY} ${width} ${height}" width="${width}" height="${height}" data-rcp-doc="${escapeXml(doc.id)}">`,
    `<rect x="${minX}" y="${minY}" width="${width}" height="${height}" fill="${theme.canvas}"/>`,
  ];
  lines.push(`<defs><marker id="arrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0 L10 5 L0 10 Z" fill="${theme.muted}"/></marker></defs>`);
  for (const edge of Object.values(doc.edges)) {
    lines.push(`<path d="${svgPathFromEdge(edge, doc.nodes)}" fill="none" stroke="${edge.kind === 'data' ? theme.organic : theme.muted}" stroke-width="1.6" marker-end="url(#arrow)" />`);
  }
  for (const node of Object.values(doc.nodes).filter(n => !n.hidden).sort((a, b2) => a.z - b2.z)) {
    const corners = worldCorners(node, doc.nodes).map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    const fill = node.type === 'primitive.frame' ? theme.surface : theme.surface;
    lines.push(`<polygon points="${corners}" fill="${fill}" stroke="${theme.border}" stroke-width="1.2"/>`);
    const label = typeof node.props.label === 'string' ? node.props.label : node.type;
    const b2 = worldBounds(node, doc.nodes);
    lines.push(`<text x="${(b2.x + 10).toFixed(1)}" y="${(b2.y + 22).toFixed(1)}" font-size="12" font-family="sans-serif" fill="${theme.text}">${escapeXml(label.slice(0, 120))}</text>`);
  }
  lines.push(`</svg>`);
  return lines.join('\n');
}

export async function exportPng(doc: RcpDocument, theme: Parameters<typeof exportSvg>[1], scale = 2): Promise<Blob> {
  const svg = exportSvg(doc, theme);
  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Failed to rasterize SVG'));
      img.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D unavailable');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error('PNG encoding failed')), 'image/png'));
  } finally { URL.revokeObjectURL(url); }
}
