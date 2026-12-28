import test from 'node:test';
import assert from 'node:assert/strict';
import { hostInvocation, resolveHostCommand } from '../../scripts/windows/host-command.mjs';

const desktop = 'C:\\Users\\Alice\\AppData\\Local\\Programs\\DeepSeek Harness\\resources\\runtime\\cli\\bin\\dsh.cmd';
const options = { platform: 'win32', env: { LOCALAPPDATA: 'C:\\Users\\Alice\\AppData\\Local', PATH: 'C:\\Windows' },
  exists: file => file === desktop };

test('finds the desktop DSH even when it is absent from PATH', () => {
  assert.equal(resolveHostCommand('dsh', options), desktop);
});
test('honors explicit and saved paths and reports missing installations clearly', () => {
  const custom = 'D:\\Apps\\dsh.cmd';
  assert.equal(resolveHostCommand('dsh', { ...options, env: { DSH_CMD: custom }, exists: f => f === custom }), custom);
  assert.equal(resolveHostCommand('dsh', { ...options, savedPath: custom, exists: f => f === custom }), custom);
  assert.throws(() => resolveHostCommand('dsh', { ...options, exists: () => false }), /DSH_CMD/);
});
test('finds npm beside node and quotes paths with spaces', () => {
  const npm = 'C:\\Program Files\\nodejs\\npm.cmd';
  assert.equal(resolveHostCommand('npm', { ...options, execPath: 'C:\\Program Files\\nodejs\\node.exe', exists: f => f === npm }), npm);
  const cmd = hostInvocation(desktop, ['plugin', 'add', 'C:\\My Files\\plugin.tgz'], 'win32');
  assert.equal(cmd.file, 'cmd.exe');
  assert.ok(cmd.args.at(-1).includes('"C:\\My Files\\plugin.tgz"'));
  assert.throws(() => hostInvocation(desktop, ['%PATH%'], 'win32'), /不支持/);
});
