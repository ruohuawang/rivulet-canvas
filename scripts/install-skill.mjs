#!/usr/bin/env node
/**
 * Installs the standard rivulet-canvas Agent Skill into an explicit host skill directory.
 * Usage: node scripts/install-skill.mjs --dest /abs/path/to/skills [--replace]
 * Never writes outside --dest, never overwrites existing files without --replace.
 */
import { cp, mkdir, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const destIndex = args.indexOf('--dest');
const dest = destIndex >= 0 ? args[destIndex + 1] : undefined;
const replace = args.includes('--replace');
if (!dest || !path.isAbsolute(dest)) {
  process.stderr.write('Usage: node scripts/install-skill.mjs --dest /absolute/path/to/host-skills [--replace]\n');
  process.exit(2);
}
const normalized = path.resolve(dest);
if (normalized === path.parse(normalized).root) {
  process.stderr.write('Refusing to install into a filesystem root.\n');
  process.exit(2);
}
const source = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'rivulet-canvas');
const target = path.join(normalized, 'rivulet-canvas');
if (!(await stat(source)).isDirectory()) throw new Error(`Skill source not found: ${source}`);
try {
  const existing = await readdir(target);
  if (existing.length && !replace) {
    process.stderr.write(`Destination already exists: ${target}\nRe-run with --replace to overwrite explicitly.\n`);
    process.exit(2);
  }
} catch { /* target does not exist */ }
await mkdir(normalized, { recursive: true });
await cp(source, target, { recursive: true, force: replace });
process.stdout.write(JSON.stringify({ installed: true, source, target, replaced: replace }, null, 2) + '\n');
