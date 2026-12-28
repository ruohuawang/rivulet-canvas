import type { RcpDocument } from '@rcp/protocol';
import { exportPng } from '@rcp/renderer';

/** Render the same portable canvas image used by the workspace for clipboard fallback. */
export function canvasClipboardImage(document: RcpDocument) {
  return exportPng(document, { canvas: '#f5f7fa', surface: '#ffffff', text: '#182334',
    muted: '#64748b', border: '#cbd5e1', organic: '#0d9488', agent: '#7c3aed' });
}
