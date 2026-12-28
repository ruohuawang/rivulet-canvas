import { mkdirSync, writeFileSync, readFileSync, renameSync, unlinkSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import type { DocumentEngine } from '@rcp/core';
export function persistDocument(engine: DocumentEngine, id: string) {
  const doc = engine.readSync(id);
  if (!doc) return;
  const dir = process.env.RCP_STORE_DIR || path.join(os.homedir(), '.dsh', 'rivulet-canvas');
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, id.replace(/[^A-Za-z0-9_-]/g, '_') + '.json');
  const tmp = file + '.' + randomUUID() + '.tmp';
  try { writeFileSync(tmp, JSON.stringify(doc, null, 2), { flag: 'wx', mode: 0o600 }); renameSync(tmp, file); }
  finally { try { unlinkSync(tmp); } catch { /* already removed */ } }
}

const grantFile = () => path.join(process.env.RCP_STORE_DIR || path.join(os.homedir(), '.dsh', 'rivulet-canvas'), 'session-grants.json');
export function loadGrants(): Map<string, Set<string>> {
  try {
    const raw = JSON.parse(readFileSync(grantFile(), 'utf8')) as [string, string[]][];
    return new Map(raw.filter(([key, ids]) => /^[A-Za-z0-9_-]{1,128}$/.test(key) && Array.isArray(ids))
      .map(([key, ids]) => [key, new Set(ids.filter(id => /^[A-Za-z0-9_-]{1,128}$/.test(id)))]));
  } catch { return new Map(); }
}
export function saveGrants(grants: Map<string, Set<string>>) {
  const file = grantFile(); mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(tmp, JSON.stringify([...grants].map(([key, ids]) => [key, [...ids]])), { flag: 'wx', mode: 0o600 });
    renameSync(tmp, file);
  } finally { try { unlinkSync(tmp); } catch { /* already removed */ } }
}
