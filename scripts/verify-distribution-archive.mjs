import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { unzipSync } from 'fflate';

const archive = unzipSync(readFileSync(process.argv[2] ?? 'dist/rivulet-canvas-v0.9.7.zip'));
for (const name of ['Install-RivuletCanvas.cmd', 'Open-Host-RivuletCanvas.cmd', 'README-安装使用.md', 'SHA256SUMS.txt']) {
  if (!archive[name]) throw new Error('Archive root missing ' + name);
}
const manifest = new TextDecoder().decode(archive['SHA256SUMS.txt']).trim().split('\n');
for (const line of manifest) {
  const match = /^([a-f0-9]{64})  (.+)$/.exec(line);
  if (!match || !archive[match[2]]) throw new Error('Invalid manifest entry');
  if (createHash('sha256').update(archive[match[2]]).digest('hex') !== match[1]) throw new Error('Checksum mismatch: ' + match[2]);
}
if (Object.keys(archive).some(name => name.endsWith('.zip'))) throw new Error('Nested ZIP in distribution');
console.info('Distribution archive root and ' + manifest.length + ' checksums verified');
