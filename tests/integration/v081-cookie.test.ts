import { createServer } from 'node:net';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, expect, it } from 'vitest';
const children: ChildProcess[] = [];
const root = mkdtempSync(path.join(os.tmpdir(), 'rcp-cookie-test-'));
writeFileSync(path.join(root, 'index.html'), '<p>test</p>');
async function freePort() {
  const server = createServer();
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No port');
  await new Promise<void>(resolve => server.close(() => resolve()));
  return address.port;
}
async function launch(port: number) {
  const child = spawn(process.execPath, ['scripts/workspace-server.mjs', '--port', String(port), '--root', root], {
    env: { ...process.env, RCP_PROXY_BRIDGE_URL: 'http://127.0.0.1:1', RCP_PROXY_BRIDGE_TOKEN: 'test-only' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(child);
  await new Promise<void>((resolve, reject) => {
    child.stdout!.once('data', () => resolve());
    child.once('error', reject);
    child.once('exit', code => reject(new Error('Server exited: ' + code)));
  });
  return 'http://127.0.0.1:' + port;
}
afterAll(() => { for (const child of children) child.kill(); rmSync(root, { recursive: true, force: true }); });
it('isolates cookies across two local workspaces and rejects legacy or cross-site sessions', async () => {
  const a = await launch(await freePort());
  const b = await launch(await freePort());
  const ca = (await fetch(a)).headers.get('set-cookie')!.split(';')[0];
  const cb = (await fetch(b)).headers.get('set-cookie')!.split(';')[0];
  expect(ca.split('=')[0]).not.toBe(cb.split('=')[0]);
  const check = (base: string, cookie: string, origin?: string) => fetch(base + '/__rcp_session', { headers: { cookie, ...(origin ? { origin } : {}) } });
  expect((await check(a, ca + '; ' + cb)).status).toBe(200);
  expect((await check(b, ca + '; ' + cb)).status).toBe(200);
  expect((await check(a, cb)).status).toBe(403);
  expect((await check(a, 'rcp_session=' + ca.split('=')[1])).status).toBe(403);
  expect((await check(a, ca, 'https://example.com')).status).toBe(403);
});
