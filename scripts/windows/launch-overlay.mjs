import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
const data = process.env.RCP_CLI_DATA_DIR ?? path.join(process.env.APPDATA ?? os.homedir(), 'rivulet-canvas');
const record = JSON.parse(readFileSync(path.join(data, 'service.json'), 'utf8'));
const token = process.env.RCP_BRIDGE_TOKEN ?? readFileSync(path.join(process.env.RCP_BRIDGE_STORE_DIR ?? path.join(data, 'bridge-store'), 'token'), 'utf8').trim();
if (token.length < 32 || !/^http:\/\/127\.0\.0\.1:\d+$/.test(record.bridgeUrl)) throw new Error('Invalid local service configuration');
const overlay = path.join(os.homedir(), '.rivulet-canvas', 'deepseek.overlay.yml');
if (overlay.includes('"') || /[\r\n%]/.test(overlay)) throw new Error('Unsupported overlay path');
// Compatibility mode only. The normal installer uses the official web profile.
const child = spawn('dsh', ['--profile', 'tui', '--patch', `"${overlay}"`], {
  shell: true, detached: true, stdio: 'ignore',
  env: { ...process.env, RCP_BRIDGE_URL: record.bridgeUrl, RCP_BRIDGE_TOKEN: token, RCP_STANDALONE_URL: record.workspaceUrl },
});
child.on('error', error => { console.error('Launch failed:', error.message); process.exitCode = 1; });
child.unref();
