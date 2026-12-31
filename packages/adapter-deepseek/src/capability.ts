import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  chmodSync, closeSync, constants, fchmodSync, fsyncSync, linkSync, lstatSync,
  mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync,
} from 'node:fs';
import type { Stats } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// DSH's exec.agent.id is a DSH SessionId (unique to a conversation/session), but the
// owner route receives no trusted conversation identity. The real trust boundary is:
// DSH Connection authenticates exact Fetch routes and admits owner peers only;
// a keyId-tagged, expiring HMAC bearer capability bound to (DSH SessionId, documentId)
// plus the plugin's sessions grant map authorize each document access.
// Never describe this capability as "conversation-bound by host" — a peer with owner
// access, the local key, or a valid capability can act within its scope.

const VERSION = 'v1';
const KEY_BYTES = 32;
const KEY_ID_CHARS = 16;
const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const CLOCK_SKEW_MS = 5000;
const NO_FOLLOW = process.platform === 'win32' ? 0 : constants.O_NOFOLLOW;

interface KeyRecord { key: Buffer; keyId: string }
interface KeyCache { dir: string; record: KeyRecord; dev: number; ino: number; mtimeMs: number; size: number }
let cache: KeyCache | undefined;

export interface CapabilityKeyStatus { keyId: string; acl: { ok: boolean; detail: string } }

/** Capability lifetime in ms; defaults to 24h, configurable via RCP_CAPABILITY_TTL_MS. */
export function capabilityTtlMs(): number {
  const raw = process.env.RCP_CAPABILITY_TTL_MS;
  if (raw === undefined || raw === '') return DEFAULT_TTL_MS;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return DEFAULT_TTL_MS;
  return Math.min(Math.floor(value), MAX_TTL_MS);
}

/** Resolve and sanity-check the shared local store directory. */
export function capabilityStoreDir(): string {
  const raw = process.env.RCP_STORE_DIR === undefined ? path.join(os.homedir(), '.dsh', 'rivulet-canvas') : process.env.RCP_STORE_DIR;
  if (!raw.trim() || raw.includes('\0')) throw new Error('Invalid capability store directory');
  if (process.platform === 'win32' && raw.startsWith('\\\\')) throw new Error('Invalid capability store directory');
  const dir = path.resolve(raw);
  if (dir === path.parse(dir).root) throw new Error('Invalid capability store directory');
  return dir;
}

export function capabilityKeyPath(): string {
  return path.join(capabilityStoreDir(), '.canvas-capability-key');
}

export function clearKeyCache(): void { cache = undefined; }

const aclWarned = new Set<string>();
export function applyAcl(target: string): { ok: boolean; detail: string } {
  if (process.platform !== 'win32') return { ok: true, detail: 'posix-mode-0600' };
  const user = process.env.USERNAME || os.userInfo().username;
  try {
    execFileSync('icacls', [target, '/inheritance:r', '/grant:r', `${user}:F`, 'SYSTEM:F'],
      { stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000 });
    aclWarned.delete(target);
    return { ok: true, detail: `icacls restricted to ${user} and SYSTEM (inheritance removed)` };
  } catch (e) {
    const detail = `icacls failed: ${(e as Error).message}`;
    // Explicit, non-fatal warning: the key is created with mode 0600, but the inherited Windows ACL was not replaced.
    if (!aclWarned.has(target)) {
      aclWarned.add(target);
      console.warn(`[rivulet-canvas] WARNING: could not restrict the Windows ACL on ${target} (${detail}). The key file keeps its inherited permissions; run icacls manually or restrict the store directory.`);
    }
    return { ok: false, detail };
  }
}
const aclApplied = new Set<string>();
function applyAclOnce(target: string): { ok: boolean; detail: string } {
  if (aclApplied.has(target)) return { ok: true, detail: 'acl-verified' };
  const result = applyAcl(target);
  if (result.ok) aclApplied.add(target);
  return result;
}

function refuseSymlink(target: string): Stats | undefined {
  const st = lstatSync(target, { throwIfNoEntry: false });
  if (st?.isSymbolicLink()) throw new Error('Refusing symlink in capability store path');
  return st;
}

/** Create the store directory with restrictive permissions and refuse symlink ancestors. */
export function ensureStoreDir(dir = capabilityStoreDir()): void {
  const parsed = path.parse(dir);
  let current = parsed.root;
  for (const part of dir.slice(parsed.root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    refuseSymlink(current);
  }
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const st = lstatSync(dir);
  if (!st.isDirectory() || st.isSymbolicLink()) throw new Error('Invalid capability store directory');
  if (process.platform !== 'win32') chmodSync(dir, 0o700);
  else applyAclOnce(dir);
}

function keyIdOf(key: Buffer): string {
  return createHash('sha256').update(key).digest('base64url').slice(0, KEY_ID_CHARS);
}

function writeKeyFile(dir: string, key: Buffer, replace: boolean): void {
  const file = path.join(dir, '.canvas-capability-key');
  const tmp = path.join(dir, `.canvas-capability-key.${randomBytes(8).toString('hex')}.tmp`);
  const fd = openSync(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | NO_FOLLOW, 0o600);
  try {
    writeFileSync(fd, key);
    if (process.platform !== 'win32') fchmodSync(fd, 0o600);
    fsyncSync(fd);
  } finally { closeSync(fd); }
  if (process.platform !== 'win32') chmodSync(tmp, 0o600);
  else applyAcl(tmp);
  try {
    if (replace) renameSync(tmp, file);
    else linkSync(tmp, file);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    // A concurrent process created the key first; keep the existing key.
    if (!replace && code === 'EEXIST') return;
    // Hard links are unavailable on some Windows filesystems; exclusive create is atomic too.
    if (!replace && (code === 'EPERM' || code === 'ENOSYS' || code === 'ENOTSUP')) {
      const direct = openSync(file, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600);
      try {
        writeFileSync(direct, key);
        if (process.platform !== 'win32') fchmodSync(direct, 0o600);
        fsyncSync(direct);
      } finally { closeSync(direct); }
      if (process.platform !== 'win32') chmodSync(file, 0o600);
      else applyAcl(file);
      return;
    }
    throw e;
  } finally { try { unlinkSync(tmp); } catch { /* already consumed */ } }
}

function readKey(dir: string, file: string): KeyRecord {
  const st = lstatSync(file);
  if (st.isSymbolicLink() || !st.isFile()) throw new Error('Invalid canvas capability key file');
  if (process.platform !== 'win32' && (st.mode & 0o077) !== 0) chmodSync(file, 0o600);
  const key = readFileSync(file);
  if (key.length !== KEY_BYTES) throw new Error('Invalid canvas capability key');
  return { key, keyId: keyIdOf(key) };
}

function loadKey(): { dir: string; record: KeyRecord } {
  const dir = capabilityStoreDir();
  ensureStoreDir(dir);
  const file = path.join(dir, '.canvas-capability-key');
  const st = refuseSymlink(file);
  if (!st) {
    writeKeyFile(dir, randomBytes(KEY_BYTES), false);
    applyAclOnce(file);
  }
  const current = lstatSync(file);
  if (current.isSymbolicLink() || !current.isFile()) throw new Error('Invalid canvas capability key file');
  if (cache && cache.dir === dir && cache.dev === current.dev && cache.ino === current.ino
    && cache.mtimeMs === current.mtimeMs && cache.size === current.size) return { dir, record: cache.record };
  const record = readKey(dir, file);
  cache = { dir, record, dev: current.dev, ino: current.ino, mtimeMs: current.mtimeMs, size: current.size };
  return { dir, record };
}

/** Atomically replace the local HMAC key. All previously issued tokens become invalid. */
export function rotateCapabilityKey(): CapabilityKeyStatus {
  clearKeyCache();
  const dir = capabilityStoreDir();
  ensureStoreDir(dir);
  const file = path.join(dir, '.canvas-capability-key');
  refuseSymlink(file);
  const key = randomBytes(KEY_BYTES);
  writeKeyFile(dir, key, true);
  aclApplied.delete(file);
  aclWarned.delete(file);
  const acl = applyAcl(file);
  if (acl.ok) aclApplied.add(file);
  return { keyId: keyIdOf(key), acl };
}

/** Inspect the active key id and (re)apply the platform ACL policy. */
export function capabilityKeyStatus(): CapabilityKeyStatus {
  const { dir, record } = loadKey();
  const acl = applyAcl(path.join(dir, '.canvas-capability-key'));
  return { keyId: record.keyId, acl };
}

function macFor(key: Buffer, keyId: string, session: string, id: string, issuedAt: number, expiresAt: number): string {
  return createHmac('sha256', key)
    .update(JSON.stringify([VERSION, keyId, session, id, issuedAt, expiresAt]))
    .digest('base64url');
}

function safeEqual(left: Buffer, right: Buffer): boolean {
  return left.length === right.length && timingSafeEqual(left, right);
}

/** Issue a short-lived, keyId-tagged bearer capability for (DSH SessionId, documentId). */
export function canvasCapability(session: string, id: string, now = Date.now()): string {
  const { record } = loadKey();
  const issuedAt = Math.floor(now);
  const expiresAt = issuedAt + capabilityTtlMs();
  const mac = macFor(record.key, record.keyId, session, id, issuedAt, expiresAt);
  return `${VERSION}.${record.keyId}.${Buffer.from(JSON.stringify([issuedAt, expiresAt, mac])).toString('base64url')}`;
}

/** Verify version, keyId, expiry, format and HMAC in constant time. */
export function validCanvasCapability(session: string, id: string, supplied: string | null, now = Date.now()): boolean {
  if (typeof supplied !== 'string' || typeof session !== 'string' || typeof id !== 'string') return false;
  const parts = supplied.split('.');
  if (parts.length !== 3 || parts[0] !== VERSION) return false;
  const [, keyId, encoded] = parts;
  if (!new RegExp(`^[A-Za-z0-9_-]{${KEY_ID_CHARS}}$`).test(keyId) || !/^[A-Za-z0-9_-]+$/.test(encoded)) return false;
  const decoded = Buffer.from(encoded, 'base64url');
  if (decoded.toString('base64url') !== encoded) return false; // reject non-canonical base64url (e.g. trailing junk)
  let payload: unknown;
  try { payload = JSON.parse(decoded.toString('utf8')); } catch { return false; }
  if (!Array.isArray(payload) || payload.length !== 3) return false;
  const [issuedAt, expiresAt, mac] = payload;
  if (!Number.isSafeInteger(issuedAt) || !Number.isSafeInteger(expiresAt)
    || typeof mac !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(mac)) return false;
  if (expiresAt <= issuedAt || issuedAt > now + CLOCK_SKEW_MS || expiresAt <= now) return false;
  let loaded = loadKey();
  if (!safeEqual(Buffer.from(loaded.record.keyId), Buffer.from(keyId))) {
    // Another process may have rotated the key; refresh once before rejecting.
    clearKeyCache();
    loaded = loadKey();
  }
  if (!safeEqual(Buffer.from(loaded.record.keyId), Buffer.from(keyId))) return false;
  return safeEqual(Buffer.from(mac), Buffer.from(macFor(loaded.record.key, keyId, session, id, issuedAt, expiresAt)));
}
