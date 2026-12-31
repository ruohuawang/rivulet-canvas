import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { chmodSync, lstatSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  capabilityKeyPath, capabilityKeyStatus, capabilityStoreDir, capabilityTtlMs, canvasCapability,
  clearKeyCache, ensureStoreDir, rotateCapabilityKey, validCanvasCapability,
} from '../../packages/adapter-deepseek/src/capability';

const savedStore = process.env.RCP_STORE_DIR;
const savedTtl = process.env.RCP_CAPABILITY_TTL_MS;
let temp = '';
const links: string[] = [];

beforeEach(() => {
  temp = mkdtempSync(path.join(os.tmpdir(), 'rcp-cap-test-'));
  process.env.RCP_STORE_DIR = temp;
  delete process.env.RCP_CAPABILITY_TTL_MS;
  clearKeyCache();
});
afterEach(() => {
  clearKeyCache();
  for (const link of links.splice(0)) { try { rmSync(link, { force: true }); } catch { /* ignore */ } }
  if (temp) rmSync(temp, { recursive: true, force: true });
  if (savedStore === undefined) delete process.env.RCP_STORE_DIR; else process.env.RCP_STORE_DIR = savedStore;
  if (savedTtl === undefined) delete process.env.RCP_CAPABILITY_TTL_MS; else process.env.RCP_CAPABILITY_TTL_MS = savedTtl;
});

function decode(token: string): [number, number, string] {
  return JSON.parse(Buffer.from(token.split('.')[2], 'base64url').toString('utf8'));
}

describe('versioned canvas capability', () => {
  it('issues a keyId-tagged, expiring HMAC token bound to (DSH SessionId, documentId)', () => {
    expect(capabilityTtlMs()).toBe(24 * 60 * 60 * 1000);
    const status = capabilityKeyStatus();
    expect(status.keyId).toMatch(/^[A-Za-z0-9_-]{16}$/);
    expect(status.keyId).toBe(createHash('sha256').update(readFileSync(capabilityKeyPath())).digest('base64url').slice(0, 16));
    const token = canvasCapability('session-1', 'doc-1', 1_000_000);
    expect(token).toMatch(/^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+$/);
    expect(token.split('.')[1]).toBe(status.keyId);
    const [issuedAt, expiresAt, mac] = decode(token);
    expect(issuedAt).toBe(1_000_000);
    expect(expiresAt).toBe(1_000_000 + 24 * 60 * 60 * 1000);
    expect(mac).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(validCanvasCapability('session-1', 'doc-1', token, 1_000_001)).toBe(true);
    expect(readFileSync(capabilityKeyPath()).length).toBe(32);
  });

  it('enforces TTL expiry and honors RCP_CAPABILITY_TTL_MS', () => {
    process.env.RCP_CAPABILITY_TTL_MS = '1000';
    expect(capabilityTtlMs()).toBe(1000);
    const token = canvasCapability('session-1', 'doc-1', 1_000_000);
    expect(validCanvasCapability('session-1', 'doc-1', token, 1_000_999)).toBe(true);
    expect(validCanvasCapability('session-1', 'doc-1', token, 1_001_000)).toBe(false);
    expect(validCanvasCapability('session-1', 'doc-1', token, 1_001_500)).toBe(false);
    process.env.RCP_CAPABILITY_TTL_MS = 'invalid';
    expect(capabilityTtlMs()).toBe(24 * 60 * 60 * 1000);
    process.env.RCP_CAPABILITY_TTL_MS = '-1';
    expect(capabilityTtlMs()).toBe(24 * 60 * 60 * 1000);
  });

  it('rejects a history reload 24h after issuance and renews only with a host-issued token for the same session', () => {
    const issuedAt = 5_000_000;
    const token = canvasCapability('session-1', 'doc-1', issuedAt);
    const dayLater = issuedAt + 24 * 60 * 60 * 1000;
    expect(validCanvasCapability('session-1', 'doc-1', token, dayLater - 1)).toBe(true);
    expect(validCanvasCapability('session-1', 'doc-1', token, dayLater)).toBe(false);
    // A token minted for another session (or another document) never unlocks this history reload.
    expect(validCanvasCapability('session-1', 'doc-1', canvasCapability('session-2', 'doc-1', dayLater), dayLater)).toBe(false);
    expect(validCanvasCapability('session-1', 'doc-1', canvasCapability('session-1', 'doc-2', dayLater), dayLater)).toBe(false);
    // Renewal is a fresh host-issued capability bound to the same (session, document); the expired token stays dead.
    const renewed = canvasCapability('session-1', 'doc-1', dayLater);
    expect(validCanvasCapability('session-1', 'doc-1', renewed, dayLater)).toBe(true);
    expect(validCanvasCapability('session-1', 'doc-1', token, dayLater)).toBe(false);
  });

  it('invalidates all previously issued tokens on key rotation (and external rotation)', () => {
    const first = capabilityKeyStatus();
    const oldToken = canvasCapability('session-1', 'doc-1');
    const rotated = rotateCapabilityKey();
    expect(rotated.keyId).not.toBe(first.keyId);
    expect(validCanvasCapability('session-1', 'doc-1', oldToken)).toBe(false);
    const newToken = canvasCapability('session-1', 'doc-1');
    expect(newToken.split('.')[1]).toBe(rotated.keyId);
    expect(validCanvasCapability('session-1', 'doc-1', newToken)).toBe(true);
    // Simulate another process rotating the key file; cache must reload on keyId mismatch.
    writeFileSync(capabilityKeyPath(), randomBytes(32));
    const expectedKeyId = createHash('sha256').update(readFileSync(capabilityKeyPath())).digest('base64url').slice(0, 16);
    expect(validCanvasCapability('session-1', 'doc-1', newToken)).toBe(false);
    expect(canvasCapability('session-1', 'doc-1').split('.')[1]).toBe(expectedKeyId);
    clearKeyCache();
    expect(validCanvasCapability('session-1', 'doc-1', newToken)).toBe(false);
  });

  it('rejects wrong, malformed, tampered, future and cross-scope tokens', () => {
    const token = canvasCapability('session-1', 'doc-1', 1_000_000);
    expect(validCanvasCapability('session-1', 'doc-1', token, 1_000_100)).toBe(true);
    expect(validCanvasCapability('session-2', 'doc-1', token, 1_000_100)).toBe(false);
    expect(validCanvasCapability('session-1', 'doc-2', token, 1_000_100)).toBe(false);
    expect(validCanvasCapability('session-1', 'doc-1', null)).toBe(false);
    expect(validCanvasCapability('session-1', 'doc-1', '')).toBe(false);
    expect(validCanvasCapability('session-1', 'doc-1', 'abc')).toBe(false);
    expect(validCanvasCapability('session-1', 'doc-1', `v2.${token.split('.')[1]}.${token.split('.')[2]}`)).toBe(false);
    expect(validCanvasCapability('session-1', 'doc-1', `v1.${'A'.repeat(16)}.${token.split('.')[2]}`)).toBe(false);
    const [issuedAt, expiresAt] = decode(token);
    const tampered = `v1.${token.split('.')[1]}.${Buffer.from(JSON.stringify([issuedAt, expiresAt, 'B'.repeat(43)])).toString('base64url')}`;
    expect(validCanvasCapability('session-1', 'doc-1', tampered, 1_000_100)).toBe(false);
    expect(validCanvasCapability('session-1', 'doc-1', token, issuedAt - 10_000)).toBe(false);
    expect(validCanvasCapability('session-1', 'doc-1', canvasCapability('session-1', 'doc-1', 2_000_000), 1_000_100)).toBe(false);
  });

  it('hardens the key file and directory permissions or Windows ACL', () => {
    const status = capabilityKeyStatus();
    expect(status.acl.ok).toBe(true);
    const file = capabilityKeyPath();
    const dir = capabilityStoreDir();
    if (process.platform === 'win32') {
      const out = execFileSync('icacls', [file], { encoding: 'utf8' });
      const aceLines = out.split(/\r?\n/).map(l => l.trim()).filter(l => l.includes(':'));
      expect(aceLines.length).toBeGreaterThanOrEqual(2);
      for (const line of aceLines) expect(line).not.toMatch(/\(I\)/);
      expect(out).toContain('SYSTEM');
      expect(out).not.toMatch(/Everyone|BUILTIN\\Users|WD:/i);
      expect(rotateCapabilityKey().acl.ok).toBe(true);
    } else {
      expect(statSync(file).mode & 0o077).toBe(0);
      expect(statSync(dir).mode & 0o077).toBe(0);
      expect(rotateCapabilityKey().acl.detail).toBe('posix-mode-0600');
    }
  });

  it('warns explicitly when the Windows ACL cannot be applied and reports the failure branch', () => {
    if (process.platform !== 'win32') return;
    const originalPath = process.env.PATH;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      process.env.PATH = ''; // icacls is no longer resolvable
      const result = rotateCapabilityKey();
      expect(result.acl.ok).toBe(false);
      expect(result.acl.detail).toMatch(/icacls failed/);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('WARNING: could not restrict the Windows ACL'));
    } finally {
      process.env.PATH = originalPath;
      warn.mockRestore();
    }
    // With icacls reachable again the next rotation hardens the key and clears the warning state.
    expect(rotateCapabilityKey().acl.ok).toBe(true);
  });

  it('refuses symlink key files and symlink store directories when symlinks are available', () => {
    const outside = path.join(temp, 'outside-key');
    writeFileSync(outside, randomBytes(32));
    const link = path.join(temp, '.canvas-capability-key');
    try { symlinkSync(outside, link, 'file'); } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EPERM') return; // Windows without developer mode
      throw e;
    }
    expect(() => canvasCapability('s', 'd')).toThrow(/symlink/i);
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    rmSync(link, { force: true });
    const dirLink = path.join(os.tmpdir(), `rcp-cap-link-${randomBytes(6).toString('hex')}`);
    links.push(dirLink);
    try { symlinkSync(temp, dirLink, 'dir'); } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EPERM') return;
      throw e;
    }
    process.env.RCP_STORE_DIR = dirLink;
    expect(() => ensureStoreDir()).toThrow(/symlink/i);
  });

  it('rejects unsafe RCP_STORE_DIR values', () => {
    for (const value of ['   ', path.parse(temp).root]) {
      process.env.RCP_STORE_DIR = value;
      expect(() => capabilityStoreDir(), `store dir ${JSON.stringify(value)}`).toThrow(/Invalid capability store directory/);
    }
    if (process.platform === 'win32') {
      process.env.RCP_STORE_DIR = '\\\\server\\share\\rcp';
      expect(() => capabilityStoreDir()).toThrow(/Invalid capability store directory/);
    }
    process.env.RCP_STORE_DIR = 'relative/rcp-store';
    expect(capabilityStoreDir()).toBe(path.resolve('relative/rcp-store'));
  });

  it('repairs overly permissive POSIX key file modes', () => {
    if (process.platform === 'win32') return;
    canvasCapability('s', 'd');
    chmodSync(capabilityKeyPath(), 0o644);
    clearKeyCache();
    expect(validCanvasCapability('s', 'd', canvasCapability('s', 'd'))).toBe(true);
    expect(statSync(capabilityKeyPath()).mode & 0o077).toBe(0);
  });
});
