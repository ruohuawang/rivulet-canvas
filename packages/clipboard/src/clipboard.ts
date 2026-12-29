import { buildPlan } from '@rcp/runtime';
import DOMPurify from 'dompurify';
import { exportMarkdown, parseAndValidateImport, type ValidateOptions } from '@rcp/protocol';
import type { RcpDocument } from '@rcp/protocol';
import { extractSelection, redactDocumentCredentials, type BoundaryEdge } from './closure';

export const CONTEXT_TOKEN_PREFIX = 'RCPCTX1:';

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(token: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(token) || token.length < 8) throw new Error('Invalid context token characters');
  const padded = token.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - token.length % 4) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

export function encodeContextToken(doc: RcpDocument): string {
  return `${CONTEXT_TOKEN_PREFIX}${toBase64Url(JSON.stringify(doc))}`;
}

/** A self-contained snapshot. The fragment is never sent to the workspace server. */
export function createCanvasShareLink(doc: RcpDocument, workspaceUrl = 'http://127.0.0.1:4318/'): string {
  const url = new URL(workspaceUrl);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.username || url.password) throw new Error('Invalid local workspace URL');
  url.search = '';
  url.hash = encodeContextToken(redactDocumentCredentials(doc));
  if (url.href.length > 1_000_000) throw new Error('画布过大，请使用文件导出分享');
  return url.href;
}

export async function copyCanvasShareLink(doc: RcpDocument, workspaceUrl?: string): Promise<void> {
  const link = createCanvasShareLink(doc, workspaceUrl);
  await copyCanvasUrl(link);
}

/** Write a real URL in both clipboard formats for rich and plain-text composers. */
export async function copyCanvasUrl(link: string): Promise<void> {
  const clipboard = navigator.clipboard;
  if (!clipboard) throw new Error('Clipboard unavailable');
  try {
    const html = `<a href="${escapeHtml(link)}">${escapeHtml(link)}</a>`;
    await clipboard.write([new ClipboardItem({ 'text/plain': new Blob([link], { type: 'text/plain' }),
      'text/html': new Blob([html], { type: 'text/html' }) })]);
  } catch { await clipboard.writeText(link); }
}

/** Extract the newline-free portable token from plain text, surviving single-line inputs and markdown stripping. */
export function extractContextTokenText(text: string): string | null {
  const match = text.match(/RCPCTX1:([A-Za-z0-9_-]+)/);
  if (!match) return null;
  return fromBase64Url(match[1]);
}

/** Recognize only self-contained Rivulet links, without fetching their URL. */
export function readCanvasShareLink(text: string): RcpDocument | null {
  if (text.length > 1_000_000 || !text.startsWith('http://127.0.0.1:')) return null;
  try {
    const url = new URL(text);
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.username || url.password ||
        url.search || !url.hash.startsWith(`#${CONTEXT_TOKEN_PREFIX}`)) return null;
    const json = extractContextTokenText(url.hash);
    if (!json || !/^#RCPCTX1:[A-Za-z0-9_-]+$/.test(url.hash)) return null;
    return parseAndValidateImport(json).document;
  } catch { return null; }
}

export const CANVAS_MIME = 'application/vnd.rivulet.canvas+json';

export interface ClipboardPayload {
  [CANVAS_MIME]?: string;
  'text/plain': string;
  'text/html': string;
  document: RcpDocument;
  boundaryEdges: BoundaryEdge[];
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}

export function sanitizeHtml(raw: string): string {
  if (typeof window !== 'undefined' && DOMPurify) {
    return DOMPurify.sanitize(raw, { FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'foreignObject'], FORBID_ATTR: ['onerror', 'onload', 'onclick'], ALLOW_DATA_ATTR: false });
  }
  if (/<\s*(script|iframe|object|embed|foreignObject)\b|\bon[a-z]+\s*=|javascript:/i.test(raw)) return escapeHtml(raw);
  return raw;
}

export function sanitizeSvg(raw: string): string {
  if (/<\s*(script|iframe|foreignObject|image)\b|\bon[a-z]+\s*=|javascript:|data:text\/html/i.test(raw)) {
    throw new Error('SVG contains forbidden script, event handler, external image or data:text/html URI');
  }
  if (typeof window !== 'undefined' && DOMPurify) {
    const clean = DOMPurify.sanitize(raw, { USE_PROFILES: { svg: true, svgFilters: true }, FORBID_TAGS: ['script', 'foreignObject', 'image'] });
    return clean;
  }
  return raw;
}

function staticPreviewHtml(doc: RcpDocument, boundaryEdges: BoundaryEdge[]): string {
  const items = Object.values(doc.nodes).filter(n => !n.hidden).sort((a, b) => a.z - b.z).slice(0, 100)
    .map(n => `<li><code>${escapeHtml(n.id)}</code> ${escapeHtml(typeof n.props.label === 'string' ? n.props.label : n.type)}</li>`).join('');
  const bounds = boundaryEdges.length
    ? `<p>${boundaryEdges.length} external boundary reference(s) (excluded from canonical export)</p>` : '';
  return sanitizeHtml(`<article data-rcp-doc="${escapeHtml(doc.id)}"><h1>${escapeHtml(doc.title)}</h1><p>Rivulet Canvas ${escapeHtml(doc.schemaVersion)} · revision ${doc.revision}</p><ul>${items}</ul>${bounds}</article>`);
}

export function buildClipboardPayload(doc: RcpDocument, scope: 'document' | 'selection' | 'context', selectedIds: string[] = []): ClipboardPayload {
  const closure = scope === 'document' ? { document: redactDocumentCredentials(doc), boundaryEdges: [] as BoundaryEdge[] }
    : extractSelection(doc, selectedIds);
  const subset = closure.document;
  const markdown = exportMarkdown(subset);
  const boundaryNote = closure.boundaryEdges.length
    ? `\n> External boundary references (not embedded): ${closure.boundaryEdges.map(e => `\`${e.from} -> ${e.to}\` (${e.edgeKind}, ${e.kind})`).join('; ')}\n`
    : '';
  // text/plain carries Markdown summary + canonical fenced YAML + a single-line token that survives plain <input type="text">.
  const selectionNote = scope === 'document' ? '' : `\nSelected IDs: ${selectedIds.join(', ')}\n`;
  const plainText = `${markdown}${boundaryNote}${selectionNote}\n\nPortable context token (newline-free): ${encodeContextToken(subset)}\n`;
  return {
    [CANVAS_MIME]: JSON.stringify(subset),
    'text/plain': plainText,
    'text/html': staticPreviewHtml(subset, closure.boundaryEdges),
    document: subset,
    boundaryEdges: closure.boundaryEdges,
  };
}

export function buildContextEnvelope(doc: RcpDocument, selectedIds: string[] = []) {
  const snapshot = selectedIds.length ? extractSelection(doc, selectedIds).document : redactDocumentCredentials(doc);
  const state = Object.fromEntries(Object.entries(snapshot.variables).map(([id, variable]) => [id, variable.value]));
  const dependencies = new Set(Object.keys(snapshot.variables));
  const computations = new Set(Object.keys(snapshot.computations));
  let plan: ReturnType<typeof buildPlan> | undefined;
  try { plan = buildPlan(doc); } catch { /* invalid documents have no dependency plan */ }
  if (plan) {
    let changed = true;
    while (changed) {
      changed = false;
      for (const [id, deps] of plan.dependenciesByComp) {
        if (![...deps].some(dep => dependencies.has(dep))) continue;
        computations.add(id);
        for (const output of doc.computations[id]?.outputs ?? []) {
          if (!dependencies.has(output)) { dependencies.add(output); changed = true; }
        }
      }
    }
  }
  const computedResults = Object.fromEntries([...dependencies].filter(id => {
    const value = doc.variables[id]?.value;
    return value !== undefined && (typeof value === 'number' || typeof value === 'boolean');
  }).slice(0, 100).map(id => [id, doc.variables[id].value]));
  return {
    schemaVersion: '0.1.0' as const, documentId: doc.id, revision: doc.revision,
    selectedIds: selectedIds.filter(id => Boolean(snapshot.nodes[id])),
    snapshot, state, computedResults,
    dependencies: { variables: [...dependencies], computations: [...computations] },
    summary: `${doc.title} · revision ${doc.revision} · ${selectedIds.length} selected`,
  };
}

/** A bounded, readable context for an explicit user submission. */
export function createContextEnvelope(doc: RcpDocument, selectedIds: string[]) {
  const context = buildContextEnvelope(doc, selectedIds);
  return {
    version: '1' as const,
    documentId: context.documentId,
    revision: context.revision,
    selectionIds: context.selectedIds,
    variables: Object.fromEntries(Object.entries(context.state).filter(([id, value]) =>
      !/token|secret|password|credential|api.?key|authorization/i.test(id) &&
      (typeof value === 'number' || typeof value === 'boolean' ||
        Array.isArray(value) && value.length <= 4 && value.every(v => typeof v === 'number'))).slice(0, 100)),
    computationSummary: context.computedResults,
    dependencyIds: [...context.dependencies.variables, ...context.dependencies.computations],
    readableSummary: context.summary,
  };
}

export function parseClipboardDocument(text: string, options?: ValidateOptions): { document: RcpDocument; applied: string[] } {
  return parseAndValidateImport(text, options);
}

export async function writeClipboard(payload: ClipboardPayload, clipboard?: Pick<Clipboard, 'write'>, image?: Blob | Promise<Blob>): Promise<{ usedCustomMime: boolean }> {
  const target = clipboard ?? (typeof navigator !== 'undefined' ? navigator.clipboard : undefined);
  if (!target) throw new Error('Clipboard unavailable');
  const formats: Record<string, Blob | Promise<Blob>> = {
    'text/plain': new Blob([payload['text/plain']], { type: 'text/plain' }),
    'text/html': new Blob([payload['text/html']], { type: 'text/html' }),
  };
  if (image) formats['image/png'] = image;
  const custom = `web ${CANVAS_MIME}`;
  if (payload[CANVAS_MIME] && typeof ClipboardItem !== 'undefined' && typeof ClipboardItem.supports === 'function' && ClipboardItem.supports(custom)) {
    formats[custom] = new Blob([payload[CANVAS_MIME]!], { type: CANVAS_MIME });
  }
  try {
    await target.write([new ClipboardItem(formats)]);
    return { usedCustomMime: Boolean(formats[custom]) };
  } catch (error) {
    if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) throw error;
    await navigator.clipboard.writeText(payload['text/plain']);
    return { usedCustomMime: false };
  }
}
