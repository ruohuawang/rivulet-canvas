import { existsSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveHostCommand, spawnHostCommand } from './host-command.mjs';
try {
const root = path.dirname(fileURLToPath(import.meta.url));
const installed = path.join(os.homedir(), '.rivulet-canvas', 'installed.json');
const savedPath = existsSync(installed) ? JSON.parse(readFileSync(installed, 'utf8')).dshPath : undefined;
const dsh = resolveHostCommand('dsh', { savedPath });
// Start also upgrades an older, verified tool-owned Bridge when necessary.
execFileSync(process.execPath, [path.join(root, 'cli.mjs'), 'start'], { stdio: 'inherit' });
const data = process.env.RCP_CLI_DATA_DIR ?? path.join(process.env.APPDATA ?? os.homedir(), 'rivulet-canvas');
const record = JSON.parse(readFileSync(path.join(data, 'service.json'), 'utf8'));
const token = process.env.RCP_BRIDGE_TOKEN ?? readFileSync(path.join(process.env.RCP_BRIDGE_STORE_DIR ?? path.join(data, 'bridge-store'), 'token'), 'utf8').trim();
if (token.length < 32 || !/^http:\/\/127\.0\.0\.1:\d+$/.test(record.bridgeUrl)) throw new Error('Invalid local service configuration');
const child = spawnHostCommand(dsh, ['--profile', 'web'], { stdio: 'inherit',
  env: { ...process.env, RCP_BRIDGE_URL: record.bridgeUrl, RCP_BRIDGE_TOKEN: token, RCP_STANDALONE_URL: record.workspaceUrl } });
child.on('error', e => { console.error(e.message); process.exitCode = 1; });
child.on('exit', code => { process.exitCode = code ?? 1; });
} catch (error) {
  console.error('Launch failed:', error instanceof Error ? error.message.split('\n')[0] : String(error));
  process.exitCode = 1;
}
