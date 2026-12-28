import { mkdtemp, cp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'node:net';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const exec = promisify(execFile);
const dir = await mkdtemp(path.join(tmpdir(), 'rcp-smoke-'));
const freePort = () => new Promise((resolve, reject) => {
  const s = createServer();
  s.on('error', reject);
  s.listen(0, '127.0.0.1', () => {
    const port = s.address().port;
    s.close(() => resolve(port));
  });
});
const env = { ...process.env, NODE_PATH: '', RCP_CLI_DATA_DIR: path.join(dir, 'data') };
delete env.RCP_BRIDGE_TOKEN;
const run = args => exec(process.execPath, args, { env, cwd: dir, timeout: 45000 });
let started = false;
try {
  await cp(path.resolve('dist/rivulet-canvas'), path.join(dir, 'app'), { recursive: true });
  await run(['--input-type=module', '-e', "await import('./app/plugin/deepseek-canvas.mjs')"]);
  const bridge = await freePort();
  let workspace = await freePort();
  while (workspace === bridge) workspace = await freePort();
  await run(['app/cli.mjs', 'start', '--bridge-port', String(bridge), '--workspace-port', String(workspace)]);
  started = true;
  const origin = `http://127.0.0.1:${workspace}`;
  const page = await fetch(origin);
  const cookie = page.headers.get('set-cookie')?.split(';')[0];
  if (!page.ok || !cookie) throw new Error('Workspace session missing');
  const health = await fetch(origin + '/v1/health', { headers: { Cookie: cookie } });
  if (!health.ok) throw new Error('Proxy health failed: ' + health.status);
  const forbidden = await fetch(origin + '/v1/health');
  if (forbidden.status !== 403) throw new Error('Unauthenticated proxy was not rejected');
  console.log('Isolated plugin import, startup, session and proxy checks passed');
} finally {
  if (started) await run(['app/cli.mjs', 'stop']).catch(e => console.error('Stop failed:', e.message));
  await rm(dir, { recursive: true, force: true });
}
