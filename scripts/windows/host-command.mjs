import { existsSync, statSync } from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
import path from 'node:path';

function isFile(file) {
  try { return existsSync(file) && statSync(file).isFile(); } catch { return false; }
}

/** Resolve without where.exe so desktop installs outside PATH are supported. */
export function resolveHostCommand(name, options = {}) {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const exists = options.exists ?? isFile;
  const p = platform === 'win32' ? path.win32 : path.posix;
  const execPath = options.execPath ?? process.execPath;
  const candidates = [];
  if (name === 'dsh') {
    if (env.DSH_CMD) candidates.push(env.DSH_CMD);
    if (options.savedPath) candidates.push(options.savedPath);
  }
  const filename = name + (platform === 'win32' ? '.cmd' : '');
  const searchPath = env.PATH ?? env.Path ?? env.path ?? '';
  for (const dir of searchPath.split(platform === 'win32' ? ';' : ':').filter(Boolean)) {
    candidates.push(p.join(dir.replace(/^"|"$/g, ''), filename));
  }
  if (platform === 'win32') {
    if (name === 'npm') candidates.push(p.join(p.dirname(execPath), filename));
    const roots = [env.LOCALAPPDATA && p.join(env.LOCALAPPDATA, 'Programs'),
      env.USERPROFILE && p.join(env.USERPROFILE, 'AppData', 'Local', 'Programs'),
      env.ProgramFiles, env.PROGRAMFILES].filter(Boolean);
    if (name === 'dsh') for (const root of roots) {
      candidates.push(p.join(root, 'DeepSeek Harness', 'resources', 'runtime', 'cli', 'bin', filename));
      candidates.push(p.join(root, 'DeepSeek Harness', 'bin', filename));
    }
  }
  const resolved = candidates.find(file => p.isAbsolute(file) && exists(file));
  if (resolved) return resolved;
  throw new Error(name === 'dsh'
    ? '找不到 DSH。请安装 DeepSeek Harness，或在 PowerShell 设置 $env:DSH_CMD 为 dsh.cmd 的完整路径后重新运行安装。'
    : '找不到 npm。请安装包含 npm 的 Node.js 并重新打开终端。');
}

/** Run Windows command scripts through cmd with delayed expansion disabled. */
export function hostInvocation(file, args, platform = process.platform) {
  if (platform !== 'win32' || !/\.(cmd|bat)$/i.test(file)) return { file, args, options: {} };
  const values = [file, ...args];
  if (values.some(v => /[\r\n"%]/.test(v))) throw new Error('命令路径包含不支持的字符，请使用不含引号或百分号的目录。');
  return { file: 'cmd.exe', args: ['/d', '/v:off', '/s', '/c', '"' + values.map(v => '"' + v + '"').join(' ') + '"'],
    options: { windowsVerbatimArguments: true } };
}

export function runHostCommand(file, args, options = {}) {
  const invocation = hostInvocation(file, args);
  return execFileSync(invocation.file, invocation.args, { ...invocation.options, ...options });
}

export function spawnHostCommand(file, args, options = {}) {
  const invocation = hostInvocation(file, args);
  return spawn(invocation.file, invocation.args, { ...invocation.options, ...options });
}
