import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  beginGrantUse, clearGrantMeta, endGrantUse, isGrantRevoked, loadGrants, markSessionRevoked,
  revokeSessionGrants, saveGrants, sweepGrants, touchGrant,
} from '../../packages/adapter-deepseek/src/plugin-store';
import { canvasCapability, capabilityKeyPath } from '../../packages/adapter-deepseek/src/capability';

const savedStore = process.env.RCP_STORE_DIR;
const savedTtl = process.env.RCP_GRANT_TTL_MS;
let temp = '';
beforeEach(() => {
  temp = mkdtempSync(path.join(os.tmpdir(), 'rcp-grant-test-'));
  process.env.RCP_STORE_DIR = temp;
  delete process.env.RCP_GRANT_TTL_MS;
});
afterEach(() => {
  if (temp) rmSync(temp, { recursive: true, force: true });
  if (savedStore === undefined) delete process.env.RCP_STORE_DIR; else process.env.RCP_STORE_DIR = savedStore;
  if (savedTtl === undefined) delete process.env.RCP_GRANT_TTL_MS; else process.env.RCP_GRANT_TTL_MS = savedTtl;
});

describe('bounded session grant store', () => {
  it('sweeps expired grants while preserving active/in-flight ones', () => {
    process.env.RCP_GRANT_TTL_MS = '1000';
    const grants = new Map([['stale', new Set(['doc-old'])], ['active', new Set(['doc-live'])], ['busy', new Set(['doc-busy'])]]);
    touchGrant(grants, 'stale', 'doc-old', 1000);
    touchGrant(grants, 'active', 'doc-live', 1000);
    beginGrantUse(grants, 'busy', 'doc-busy', 1000);
    touchGrant(grants, 'active', 'doc-live', 2000);
    expect(sweepGrants(grants, 2500)).toBe(1);
    expect(grants.has('stale')).toBe(false);
    expect(grants.get('active')?.has('doc-live')).toBe(true);
    expect(grants.get('busy')?.has('doc-busy')).toBe(true);
    endGrantUse(grants, 'busy', 'doc-busy', 2500);
    // In-flight grant is now idle and expired; a fresh touch on active keeps it alive.
    touchGrant(grants, 'active', 'doc-live', 3500);
    expect(sweepGrants(grants, 4000)).toBe(1);
    expect(grants.has('busy')).toBe(false);
    expect(grants.get('active')?.has('doc-live')).toBe(true);
  });

  it('enforces LRU session, per-session document and total grant caps', () => {
    const manySessions = new Map<string, Set<string>>();
    for (let i = 0; i < 520; i++) {
      const session = `s${String(i).padStart(3, '0')}`;
      manySessions.set(session, new Set([`d${i}`]));
      touchGrant(manySessions, session, `d${i}`, 1000 + i);
    }
    beginGrantUse(manySessions, 's000', 'd0', 1000);
    sweepGrants(manySessions, 10000);
    expect(manySessions.size).toBe(512);
    expect(manySessions.has('s000')).toBe(true); // in-flight oldest session protected
    expect(manySessions.has('s519')).toBe(true); // newest session retained

    const manyDocs = new Map([['s', new Set<string>()]]);
    for (let i = 0; i < 270; i++) { manyDocs.get('s')!.add(`d${i}`); touchGrant(manyDocs, 's', `d${i}`, 1000 + i); }
    beginGrantUse(manyDocs, 's', 'd0', 1000);
    sweepGrants(manyDocs, 10000);
    expect(manyDocs.get('s')?.size).toBe(256);
    expect(manyDocs.get('s')?.has('d0')).toBe(true);
    expect(manyDocs.get('s')?.has('d269')).toBe(true);

    const big = new Map<string, Set<string>>();
    for (let s = 0; s < 20; s++) {
      const session = `s${s}`;
      const docs = new Set<string>();
      for (let d = 0; d < 250; d++) docs.add(`d${d}`);
      big.set(session, docs);
      touchGrant(big, session, 'd0', 1000 + s);
    }
    sweepGrants(big, 10000);
    expect([...big.values()].reduce((sum, ids) => sum + ids.size, 0)).toBe(4096);
  });

  it('marks disposed sessions revoked immediately and removes them after grace and in-flight drain', () => {
    const grants = new Map([['s1', new Set(['d1'])], ['s2', new Set(['d2'])]]);
    touchGrant(grants, 's1', 'd1', 1000);
    beginGrantUse(grants, 's1', 'd1', 1000);
    markSessionRevoked(grants, 's1', 1000, 500);
    expect(isGrantRevoked(grants, 's1')).toBe(true);
    expect(grants.get('s1')?.has('d1')).toBe(true); // in-flight preserved
    expect(sweepGrants(grants, 1400)).toBe(0);
    endGrantUse(grants, 's1', 'd1', 1400);
    expect(sweepGrants(grants, 1499)).toBe(0);
    expect(sweepGrants(grants, 1501)).toBe(1);
    expect(grants.has('s1')).toBe(false);
    expect(isGrantRevoked(grants, 's1')).toBe(false);
    expect(grants.get('s2')?.has('d2')).toBe(true);
    revokeSessionGrants(grants, 's2');
    expect(grants.size).toBe(0);
    clearGrantMeta(grants);
  });

  it('persists grants atomically with restricted permissions and ignores corrupt data', () => {
    const grants = new Map([['s1', new Set(['d1', 'd2'])], ['../bad', new Set(['d3'])]]);
    saveGrants(grants);
    const file = path.join(temp, 'session-grants.json');
    expect(readdirSync(temp).some(f => f.endsWith('.tmp'))).toBe(false);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual([['s1', ['d1', 'd2']], ['../bad', ['d3']]]);
    const loaded = loadGrants();
    expect(loaded.get('s1')).toEqual(new Set(['d1', 'd2']));
    expect(loaded.has('../bad')).toBe(false);
    if (process.platform === 'win32') {
      expect(execFileSync('icacls', [file], { encoding: 'utf8' })).toContain('SYSTEM');
    } else {
      expect(statSync(file).mode & 0o077).toBe(0);
      expect(typeof canvasCapability('s1', 'd1')).toBe('string');
      expect(statSync(capabilityKeyPath()).mode & 0o077).toBe(0);
    }
    writeFileSync(file, '{not json');
    expect(loadGrants().size).toBe(0);
  });
});
