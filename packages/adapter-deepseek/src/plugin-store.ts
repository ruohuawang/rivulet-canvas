import { chmodSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { DocumentEngine } from '@rcp/core';
import { applyAcl, capabilityStoreDir, ensureStoreDir } from './capability';

/**
 * Grant store policy (session-grants.json):
 * - Grants are a session(DSH SessionId) -> documentId allow-list, persisted atomically
 *   with mode 0o600 (POSIX) or owner+SYSTEM ACL (Windows).
 * - Bounds: GRANT_TTL_MS since lastUsed (default 24h), MAX_SESSIONS,
 *   MAX_DOCS_PER_SESSION, MAX_TOTAL_GRANTS; eviction is LRU among eligible entries.
 * - Active/in-flight grants (inFlight > 0) are never swept, so a running tool call or
 *   host route request cannot lose its authorization mid-flight.
 * - Disposed sessions are marked revoked immediately (new requests denied) and their
 *   records are removed once the grace window elapses and in-flight work drains.
 */
export const DEFAULT_GRANT_TTL_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_MAX_SESSIONS = 512;
export const DEFAULT_MAX_DOCS_PER_SESSION = 256;
export const DEFAULT_MAX_TOTAL_GRANTS = 4096;
export const DEFAULT_SWEEP_INTERVAL_MS = 5 * 60 * 1000;
export const DEFAULT_REVOKE_GRACE_MS = 30 * 1000;

type Grants = Map<string, Set<string>>;
interface DocMeta { lastUsed: number; inFlight: number }
interface SessionMeta { lastUsed: number; inFlight: number; revokedAt?: number; graceMs?: number; docs: Map<string, DocMeta> }
const metas = new WeakMap<Grants, Map<string, SessionMeta>>();

function numberEnv(name: string, fallback: number, max: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return fallback;
  return Math.min(Math.floor(value), max);
}
export function grantTtlMs(): number { return numberEnv('RCP_GRANT_TTL_MS', DEFAULT_GRANT_TTL_MS, 30 * 24 * 60 * 60 * 1000); }
export function grantSweepIntervalMs(): number { return numberEnv('RCP_GRANT_SWEEP_INTERVAL_MS', DEFAULT_SWEEP_INTERVAL_MS, 60 * 60 * 1000); }
export function grantRevokeGraceMs(): number { return numberEnv('RCP_GRANT_REVOKE_GRACE_MS', DEFAULT_REVOKE_GRACE_MS, 10 * 60 * 1000); }

function metaOf(grants: Grants): Map<string, SessionMeta> {
  let map = metas.get(grants);
  if (!map) { map = new Map(); metas.set(grants, map); }
  return map;
}
function ensureMeta(all: Map<string, SessionMeta>, grants: Grants, session: string, now: number): SessionMeta {
  let meta = all.get(session);
  if (!meta) {
    meta = { lastUsed: now, inFlight: 0, docs: new Map() };
    all.set(session, meta);
  }
  for (const id of grants.get(session) ?? []) {
    if (!meta.docs.has(id)) meta.docs.set(id, { lastUsed: meta.lastUsed, inFlight: 0 });
  }
  return meta;
}

export function touchGrant(grants: Grants, session: string, id?: string, now = Date.now()): void {
  const all = metaOf(grants);
  const meta = ensureMeta(all, grants, session, now);
  meta.lastUsed = now;
  if (id) meta.docs.set(id, { lastUsed: now, inFlight: meta.docs.get(id)?.inFlight ?? 0 });
}

export function beginGrantUse(grants: Grants, session: string, id?: string, now = Date.now()): void {
  if (!grants.has(session)) grants.set(session, new Set());
  const all = metaOf(grants);
  const meta = ensureMeta(all, grants, session, now);
  meta.lastUsed = now;
  meta.inFlight++;
  if (id) {
    const doc = meta.docs.get(id) ?? { lastUsed: now, inFlight: 0 };
    doc.lastUsed = now; doc.inFlight++;
    meta.docs.set(id, doc);
  }
}

export function endGrantUse(grants: Grants, session: string, id?: string, now = Date.now()): void {
  const meta = metaOf(grants).get(session);
  if (!meta) return;
  meta.inFlight = Math.max(0, meta.inFlight - 1);
  meta.lastUsed = now;
  if (id) {
    const doc = meta.docs.get(id);
    if (doc) { doc.inFlight = Math.max(0, doc.inFlight - 1); doc.lastUsed = now; }
  }
}

export function isGrantRevoked(grants: Grants, session: string): boolean {
  return metaOf(grants).get(session)?.revokedAt !== undefined;
}

/** Mark a disposed session revoked; sweep removes its records after grace and in-flight drain. */
export function markSessionRevoked(grants: Grants, session: string, now = Date.now(), graceMs = grantRevokeGraceMs()): void {
  const all = metaOf(grants);
  const meta = ensureMeta(all, grants, session, now);
  meta.revokedAt = now;
  meta.graceMs = graceMs;
  sweepGrants(grants, now);
}

/** Immediately delete a session's grants (no grace window). */
export function revokeSessionGrants(grants: Grants, session: string): void {
  grants.delete(session);
  metaOf(grants).delete(session);
}

export function clearGrantMeta(grants: Grants): void { metas.delete(grants); }

/** Bounded TTL/LRU sweep; active and in-flight grants are preserved. Returns removed grant count. */
export function sweepGrants(grants: Grants, now = Date.now()): number {
  const all = metaOf(grants);
  const ttl = grantTtlMs();
  let removed = 0;
  for (const [session, ids] of grants) {
    const meta = ensureMeta(all, grants, session, now);
    for (const key of [...meta.docs.keys()]) if (!ids.has(key)) meta.docs.delete(key);
    if (meta.revokedAt !== undefined && now >= meta.revokedAt + (meta.graceMs ?? 0) && meta.inFlight === 0) {
      removed += ids.size;
      grants.delete(session);
      all.delete(session);
      continue;
    }
    for (const [id, doc] of meta.docs) {
      if (doc.inFlight === 0 && now - doc.lastUsed > ttl) { meta.docs.delete(id); ids.delete(id); removed++; }
    }
    const maxDocs = DEFAULT_MAX_DOCS_PER_SESSION;
    if (meta.docs.size > maxDocs) {
      const candidates = [...meta.docs].filter(([, doc]) => doc.inFlight === 0)
        .sort((a, b) => a[1].lastUsed - b[1].lastUsed);
      for (const [id] of candidates) {
        if (meta.docs.size <= maxDocs) break;
        meta.docs.delete(id); ids.delete(id); removed++;
      }
    }
    if (!ids.size && meta.inFlight === 0) { grants.delete(session); all.delete(session); }
  }
  const maxSessions = DEFAULT_MAX_SESSIONS;
  if (grants.size > maxSessions) {
    const candidates = [...grants.keys()].filter(s => (all.get(s)?.inFlight ?? 0) === 0)
      .sort((a, b) => (all.get(a)?.lastUsed ?? 0) - (all.get(b)?.lastUsed ?? 0));
    for (const session of candidates) {
      if (grants.size <= maxSessions) break;
      removed += grants.get(session)?.size ?? 0;
      grants.delete(session); all.delete(session);
    }
  }
  let total = 0;
  for (const ids of grants.values()) total += ids.size;
  if (total > DEFAULT_MAX_TOTAL_GRANTS) {
    const entries: [string, string, number][] = [];
    for (const [session, ids] of grants) {
      const meta = all.get(session);
      for (const id of ids) {
        if ((meta?.docs.get(id)?.inFlight ?? 0) === 0 && (meta?.inFlight ?? 0) === 0) {
          entries.push([session, id, meta?.docs.get(id)?.lastUsed ?? meta?.lastUsed ?? 0]);
        }
      }
    }
    entries.sort((a, b) => a[2] - b[2]);
    for (const [session, id] of entries) {
      if (total <= DEFAULT_MAX_TOTAL_GRANTS) break;
      grants.get(session)?.delete(id);
      all.get(session)?.docs.delete(id);
      if (!grants.get(session)?.size) { grants.delete(session); all.delete(session); }
      total--; removed++;
    }
  }
  return removed;
}

export function persistDocument(engine: DocumentEngine, id: string) {
  const doc = engine.readSync(id);
  if (!doc) return;
  const dir = capabilityStoreDir();
  ensureStoreDir(dir);
  const file = path.join(dir, id.replace(/[^A-Za-z0-9_-]/g, '_') + '.json');
  const tmp = file + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(tmp, JSON.stringify(doc, null, 2), { flag: 'wx', mode: 0o600 });
    if (process.platform !== 'win32') chmodSync(tmp, 0o600); else applyAcl(tmp);
    renameSync(tmp, file);
  }
  finally { try { unlinkSync(tmp); } catch { /* already removed */ } }
}

const grantFile = () => path.join(capabilityStoreDir(), 'session-grants.json');
export function loadGrants(): Grants {
  const file = grantFile();
  let raw: unknown;
  try { raw = JSON.parse(readFileSync(file, 'utf8')); } catch { return new Map(); }
  const now = Date.now();
  let baseline = now;
  try { baseline = Math.min(Math.max(statSync(file).mtimeMs, 0), now); } catch { /* use now */ }
  const entries = Array.isArray(raw) ? raw.filter((entry: unknown): entry is [string, unknown[]] =>
    Array.isArray(entry) && typeof entry[0] === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(entry[0]) && Array.isArray(entry[1]))
    .map(([key, ids]) => [key, new Set(ids.filter((id: unknown): id is string =>
      typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id)))] as [string, Set<string>]) : [];
  const grants: Grants = new Map(entries);
  const all = metaOf(grants);
  for (const session of grants.keys()) {
    const meta = ensureMeta(all, grants, session, baseline);
    meta.lastUsed = baseline;
    for (const doc of meta.docs.values()) doc.lastUsed = baseline;
  }
  sweepGrants(grants, now);
  return grants;
}

export function saveGrants(grants: Grants) {
  const file = grantFile();
  const dir = path.dirname(file);
  ensureStoreDir(dir);
  const tmp = file + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(tmp, JSON.stringify([...grants].map(([key, ids]) => [key, [...ids]])), { flag: 'wx', mode: 0o600 });
    if (process.platform !== 'win32') chmodSync(tmp, 0o600); else applyAcl(tmp);
    renameSync(tmp, file);
  } finally { try { unlinkSync(tmp); } catch { /* already removed */ } }
}
