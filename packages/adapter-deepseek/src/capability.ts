import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// The DSH owner route does not receive a trusted conversation identity.
// Bind a bearer capability to both the conversation and the document.
function secret(): Buffer {
  const dir = process.env.RCP_STORE_DIR || path.join(os.homedir(), '.dsh', 'rivulet-canvas');
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, '.canvas-capability-key');
  try { writeFileSync(file, randomBytes(32), { flag: 'wx', mode: 0o600 }); }
  catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; }
  const key = readFileSync(file);
  if (key.length !== 32) throw new Error('Invalid canvas capability key');
  return key;
}

export function canvasCapability(session: string, id: string): string {
  return createHmac('sha256', secret()).update(JSON.stringify([session, id])).digest('base64url');
}

export function validCanvasCapability(session: string, id: string, supplied: string | null): boolean {
  if (!supplied || !/^[A-Za-z0-9_-]{43}$/.test(supplied)) return false;
  const expected = Buffer.from(canvasCapability(session, id));
  return timingSafeEqual(expected, Buffer.from(supplied));
}
