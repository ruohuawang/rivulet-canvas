/**
 * Generates the standard Agent Skill component reference and three real RCP templates
 * directly from the project catalog and template builders (no invented component types).
 */
import { build } from 'esbuild';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = process.cwd();
const outDir = path.join(root, 'skills', 'rivulet-canvas');
await mkdir(path.join(outDir, 'assets'), { recursive: true });
await mkdir(path.join(outDir, 'references'), { recursive: true });

const tmp = await mkdtemp(path.join(tmpdir(), 'rcp-skill-gen-'));
const bundle = path.join(tmp, 'bundle.mjs');
await build({
  stdin: {
    resolveDir: root,
    loader: 'ts',
    contents: `
      import { CATALOG, getPorts } from '@rcp/components/catalog';
      import { buildArchitectureTemplate, buildMathTemplate, buildResearchTemplate } from '@rcp/components';
      import { canonicalJson, validateDocument } from '@rcp/protocol';
      const assets = {
        'architecture.json': buildArchitectureTemplate(),
        'interactive-chart.json': buildMathTemplate(),
        'scientific.json': buildResearchTemplate(),
      };
      for (const [name, doc] of Object.entries(assets)) {
        const result = validateDocument(doc, { getPorts });
        if (!result.valid) throw new Error(name + ': ' + result.errors.map(i => i.path + ' ' + i.message).join('; '));
      }
      export { CATALOG, assets, canonicalJson };
    `,
  },
  outfile: bundle,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  banner: { js: "import { createRequire as __rcpCreateRequire } from 'node:module'; const require = __rcpCreateRequire(import.meta.url);" },
});
try {
  const { CATALOG, assets, canonicalJson } = await import(pathToFileURL(bundle).href);
  for (const [name, doc] of Object.entries(assets)) {
    await writeFile(path.join(outDir, 'assets', name), canonicalJson(doc) + '\n', 'utf8');
  }
  const entries = Object.values(CATALOG).sort((a, b) => a.type.localeCompare(b.type));
  const lines = [
    '# Component catalog (generated)',
    '',
    `Generated from \`packages/components/src/registry.ts\` by \`node scripts/generate-skill-assets.mjs\`. Total: **${entries.length}**.`,
    '',
    'Every `type` below is a real registered component. Do not invent component types or arbitrary JS.',
    'Ports are declared `in`/`out`; variable bindings use `node.bindings[<prop>] = "<variableName>"`;',
    'declarative computations live in `document.computations` (`math.expression` with safe AST).',
    '',
    '## Summary',
    '',
    '| Type | Category | Label | Editable fields | Capabilities |',
    '|---|---|---|---|---|',
    ...entries.map(d => `| \`${d.type}\` | ${d.category} | ${d.label} | ${d.editableFields.map(f => `\`${f.key}\``).join(', ') || '—'} | ${Object.entries(d.capabilities).filter(([, v]) => v).map(([k]) => k).join(', ')} |`),
    '',
    '## Details',
    '',
  ];
  for (const d of entries) {
    lines.push(`### \`${d.type}\` — ${d.label}`, '');
    lines.push(`- Category: ${d.category} · default size ${d.defaultSize.width}×${d.defaultSize.height} · version ${d.version}`);
    lines.push(`- Ports: ${d.ports.map(p => `\`${p.id}\` (${p.direction}, ${p.dataType})`).join(', ')}`);
    lines.push(`- Editable fields: ${d.editableFields.map(f => `\`${f.key}\` (${f.label}, ${f.kind})`).join(', ') || 'none'}`);
    lines.push(`- Props schema: \`${JSON.stringify(d.propsSchema)}\``);
    lines.push(`- Default props: \`${JSON.stringify(d.defaultProps)}\``);
    lines.push('- Variable binding: set `bindings.<prop>` to a declared variable in `document.variables`; computed values come from `document.computations`.');
    lines.push(`- Example node: \`${JSON.stringify({ id: 'example', type: d.type, componentVersion: d.version, parentId: null, transform: { x: 40, y: 40, width: d.defaultSize.width, height: d.defaultSize.height, rotation: 0 }, z: 1, locked: false, hidden: false, props: d.defaultProps, style: {}, bindings: {}, sourceIds: [] })}\``);
    lines.push(`- Limitations: no arbitrary JavaScript; external images/remote data are not auto-fetched; lazy components: ${d.capabilities.lazy ? 'yes' : 'no'}.`);
    lines.push('');
  }
  await writeFile(path.join(outDir, 'references', 'components.md'), lines.join('\n'), 'utf8');
  console.info(`Generated skill assets: ${entries.length} components, ${Object.keys(assets).length} validated RCP templates`);
} finally { await rm(tmp, { recursive: true, force: true }); }
