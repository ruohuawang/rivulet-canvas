import { spawnSync, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const out = path.join(root, 'audit', 'v0.4');
mkdirSync(out, { recursive: true });
const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const lockHash = createHash('sha256').update(readFileSync('pnpm-lock.yaml')).digest('hex');
const gates = [
  ['install', 'install', '--frozen-lockfile'],
  ['lint', 'lint'],
  ['typecheck', 'typecheck'],
  ['test', 'test', 600000],
  ['test-e2e', 'test:e2e', 900000],
  ['build', 'build'],
  ['bundle', 'exec', 'node', 'scripts/check-bundle.mjs'],
  ['build-plugin', 'build:plugin'],
  ['probe-deepseek', 'probe:deepseek', 300000],
  ['probe-deepseek-shared', 'probe:deepseek:shared', 300000],
];
const results = [];
for (const [name, ...gateArgs] of gates) {
  const timeout = typeof gateArgs[gateArgs.length - 1] === 'number' ? Number(gateArgs.pop()) : 180000;
  const args = gateArgs;
  const startedAt = new Date().toISOString();
  const t0 = performance.now();
  const result = spawnSync(process.platform === 'win32' ? 'corepack.cmd' : 'corepack', ['pnpm', ...args], {
    cwd: root, encoding: 'utf8', shell: process.platform === 'win32', timeout, maxBuffer: 20 * 1024 * 1024,
  });
  const record = { name, command: `corepack pnpm ${args.join(' ')}`, startedAt, durationMs: Math.round(performance.now() - t0), exitCode: result.status, error: result.error?.message ?? null };
  results.push(record);
  writeFileSync(path.join(out, `${name}.log`), [
    JSON.stringify({ ...record, precommitHead: head, lockSha256: lockHash, node: process.version, platform: process.platform }),
    '--- stdout ---', result.stdout ?? '', '--- stderr ---', result.stderr ?? '',
  ].join('\n'));
  process.stdout.write(`${name}: exit ${result.status} (${record.durationMs} ms)\n`);
}
writeFileSync(path.join(out, 'summary.json'), JSON.stringify({ precommitHead: head, lockSha256: lockHash, node: process.version, platform: process.platform, results }, null, 2) + '\n');
if (results.some(r => r.exitCode !== 0)) process.exitCode = 1;
