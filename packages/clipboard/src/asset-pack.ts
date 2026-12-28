import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { canonicalJson, MAX_ASSET_PACK_BYTES, validateDocument, type RcpDocument } from '@rcp/protocol';
import { sanitizeSvg } from './clipboard';

export interface AssetEntry {
  id: string;
  mime: string;
  sha256: string;
  size: number;
  ref: string;
  data: Uint8Array;
}

const MAX_ENTRIES = 1024;
const ENTRY_NAME = /^(manifest\.json|assets\/[a-f0-9]{64}\.[a-z0-9]{1,8})$/;

async function sha256(bytes: Uint8Array): Promise<string> {
  if (globalThis.crypto?.subtle) {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes as BufferSource);
    return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
  }
  throw new Error('WebCrypto SHA-256 is unavailable');
}

function extensionOf(mime: string): string {
  const map: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/svg+xml': 'svg', 'application/json': 'json' };
  return map[mime] ?? 'bin';
}

export async function packRcanvas(doc: RcpDocument, assets: AssetEntry[]): Promise<Uint8Array> {
  const zip: Record<string, Uint8Array> = {};
  const manifestAssets: { id: string; mime: string; sha256: string; size: number; ref: string; path: string }[] = [];
  for (const asset of assets) {
    if (asset.data.byteLength > MAX_ASSET_PACK_BYTES) throw new Error(`Asset "${asset.id}" exceeds 100MB limit`);
    const digest = await sha256(asset.data);
    if (digest !== asset.sha256) throw new Error(`Asset "${asset.id}" SHA-256 mismatch`);
    if (asset.mime === 'image/svg+xml') sanitizeSvg(strFromU8(asset.data));
    const path = `assets/${digest}.${extensionOf(asset.mime)}`;
    if (zip[path]) throw new Error('Duplicate asset path');
    zip[path] = asset.data;
    manifestAssets.push({ id: asset.id, mime: asset.mime, sha256: digest, size: asset.data.byteLength, ref: asset.ref, path });
  }
  const manifest = { format: 'rivulet-canvas-asset-pack', version: '0.1.0', document: doc, assets: manifestAssets };
  zip['manifest.json'] = strToU8(canonicalJson(manifest as unknown as RcpDocument));
  return zipSync(zip, { level: 6 });
}

export async function unpackRcanvas(bytes: Uint8Array): Promise<{ document: RcpDocument; assets: AssetEntry[] }> {
  if (bytes.byteLength > MAX_ASSET_PACK_BYTES) throw new Error('Asset pack exceeds 100MB limit');
  let entries: Record<string, Uint8Array>;
  let budgetedBytes = 0;
  let entryCount = 0;
  try {
    entries = unzipSync(bytes, {
      filter: file => {
        if (file.originalSize < 0 || budgetedBytes + file.originalSize > MAX_ASSET_PACK_BYTES) throw new Error('Asset pack uncompressed size exceeds 100MB (zip bomb guard)');
        entryCount++;
        if (entryCount > MAX_ENTRIES) throw new Error(`Asset pack exceeds ${MAX_ENTRIES} entries`);
        budgetedBytes += file.originalSize;
        return true;
      },
    });
  }
  catch (e) { throw new Error(`Invalid ZIP archive: ${(e as Error).message}`); }
  const names = Object.keys(entries);
  if (names.length > MAX_ENTRIES) throw new Error(`Asset pack exceeds ${MAX_ENTRIES} entries`);
  let totalUncompressed = 0;
  for (const [name, data] of Object.entries(entries)) {
    if (!ENTRY_NAME.test(name) || name.includes('..') || name.includes('\\') || name.startsWith('/')) {
      throw new Error(`Unsafe ZIP entry path: ${name}`);
    }
    totalUncompressed += data.byteLength;
    if (totalUncompressed > MAX_ASSET_PACK_BYTES) throw new Error('Asset pack uncompressed size exceeds 100MB (zip bomb guard)');
    if (!name.endsWith('manifest.json') && data.byteLength > 10000 && data.byteLength > bytes.byteLength * 100) {
      throw new Error(`Suspicious compression ratio for entry ${name}`);
    }
  }
  if (!entries['manifest.json']) throw new Error('Asset pack missing manifest.json');
  let manifest: {
    format: string; version: string; document: RcpDocument;
    assets: { id: string; mime: string; sha256: string; size: number; ref: string; path: string }[];
  };
  try { manifest = JSON.parse(strFromU8(entries['manifest.json'])); }
  catch (e) { throw new Error(`Invalid manifest JSON: ${(e as Error).message}`); }
  if (!manifest || typeof manifest !== 'object' || manifest.format !== 'rivulet-canvas-asset-pack' || manifest.version !== '0.1.0') throw new Error('Unsupported asset pack format');
  if (!Array.isArray(manifest.assets) || manifest.assets.length > MAX_ENTRIES) throw new Error('Invalid asset manifest list');
  if (!manifest.document || !validateDocument(manifest.document).valid) throw new Error('Asset pack manifest contains an invalid RCP document');
  const assets: AssetEntry[] = [];
  for (const meta of manifest.assets) {
    if (!meta || typeof meta !== 'object' || typeof meta.path !== 'string' || !ENTRY_NAME.test(meta.path) || meta.path === 'manifest.json' || !entries[meta.path]) throw new Error(`Missing or unsafe asset path "${meta?.path}"`);
    const data = entries[meta.path];
    if (data.byteLength !== meta.size) throw new Error(`Asset "${meta.id}" size mismatch`);
    if (await sha256(data) !== meta.sha256) throw new Error(`Asset "${meta.id}" SHA-256 mismatch`);
    if (meta.mime === 'image/svg+xml') sanitizeSvg(strFromU8(data));
    assets.push({ id: meta.id, mime: meta.mime, sha256: meta.sha256, size: meta.size, ref: meta.ref, data });
  }
  return { document: manifest.document, assets };
}
