import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = process.cwd();
const dir = mkdtempSync(path.join(os.tmpdir(), 'rcp-install-probe-'));
const env = { ...process.env, DSH_HOME: path.join(dir, 'home') };
const dsh = process.env.DSH_CMD ?? 'dsh';
function run(name, args, cwd = root) {
  let result;
  if (process.platform === 'win32') {
    const resolved = /[\\/]/.test(name) ? name : spawnSync('where.exe', [name + '.cmd'], { encoding: 'utf8' }).stdout?.split(/\r?\n/).find(Boolean);
    if (!resolved) throw new Error(name + ' command not found');
    const values = [resolved, ...args];
    if (values.some(v => /[\r\n"%!&|^<>]/.test(v))) throw new Error('Unsupported command argument');
    result = spawnSync('cmd.exe', ['/d', '/s', '/c', '"' + values.map(v => '"' + v + '"').join(' ') + '"'],
      { cwd, env, encoding: 'utf8', windowsVerbatimArguments: true, timeout: 90000 });
  } else result = spawnSync(name, args, { cwd, env, encoding: 'utf8', timeout: 90000 });
  if (result.status !== 0) throw new Error(name + ' failed: ' + (result.stderr || result.error?.message || '').slice(-800));
  return result.stdout;
}
try {
  const plugin = path.join(root, 'packages', 'adapter-deepseek', 'plugin');
  run('npm', ['pack', '--ignore-scripts', '--pack-destination', dir], plugin);
  const tarball = readdirSync(dir).find(f => f.endsWith('.tgz'));
  if (!tarball) throw new Error('No package produced');
  run(dsh, ['plugin', '--profile', 'web', 'add', path.join(dir, tarball)]);
  const listed = run(dsh, ['plugin', '--profile', 'web', 'list']).includes('rivulet-canvas-dsh-plugin');
  if (!listed) throw new Error('Plugin missing from official list');
  const loaded = run(dsh, ['--profile', 'web', '--dump-config']).includes('rivulet-canvas');
  if (!loaded) throw new Error('Plugin missing from restarted profile configuration');
  run(dsh, ['plugin', '--profile', 'web', 'remove', 'rivulet-canvas-dsh-plugin']);
  const removed = !run(dsh, ['plugin', '--profile', 'web', 'list']).includes('rivulet-canvas-dsh-plugin');
  if (!removed) throw new Error('Plugin remains in official list');
  const output = path.join(root, 'docs', 'host'); mkdirSync(output, { recursive: true });
  writeFileSync(path.join(output, 'v081-install-probe.json'), JSON.stringify({ status: 'pass', isolated: true,
    package: 'rivulet-canvas-dsh-plugin', listed, loaded, removed, checkedAt: new Date().toISOString() }, null, 2) + '\n');
  console.info('DSH official installation probe passed');
} finally {
  if (path.dirname(path.resolve(dir)) === path.resolve(os.tmpdir()) && path.basename(dir).startsWith('rcp-install-probe-'))
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
