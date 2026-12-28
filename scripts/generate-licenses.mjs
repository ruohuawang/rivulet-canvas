import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const raw = execFileSync('corepack', ['pnpm', 'licenses', 'list', '--json'], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, shell: process.platform === 'win32' });
const data = JSON.parse(raw);
const lines = ['# Third-Party Licenses', '', 'Generated from the locked pnpm dependency tree via `pnpm licenses list --json`.', ''];
for (const [license, packages] of Object.entries(data).sort()) {
  lines.push(`## ${license} (${packages.length})`, '');
  for (const p of packages) {
    const versions = (p.versions || []).join(', ');
    const licenseFile = p.licenseFile ? `\n  - License file: \`${p.licenseFile}\`` : '';
    lines.push(`- **${p.name}** (${versions})${p.homepage ? ` — ${p.homepage}` : ''}${licenseFile}`);
  }
  lines.push('');
}
writeFileSync('THIRD_PARTY_LICENSES.md', lines.join('\n'));
console.info(`Wrote THIRD_PARTY_LICENSES.md (${Object.keys(data).length} license groups)`);
