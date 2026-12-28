import { readFileSync, writeFileSync } from 'node:fs';

const source = readFileSync(new URL('../packages/components/src/registry.ts', import.meta.url), 'utf8');
const types = [...source.matchAll(/^  '([^']+)': def\(/gm)].map(match => match[1]);
if (!types.length || new Set(types).size !== types.length) throw new Error('Component registry could not be enumerated safely');
const content = `# Component registry\n\nGenerated from \`packages/components/src/registry.ts\` by \`node scripts/generate-component-list.mjs\`.\n\nTotal: **${types.length}**\n\n${types.map(type => `- \`${type}\``).join('\n')}\n`;
writeFileSync(new URL('../docs/COMPONENTS.md', import.meta.url), content);
