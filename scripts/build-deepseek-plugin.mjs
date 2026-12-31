import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { build } from 'vite';

const root = process.cwd();
const { version } = JSON.parse(await readFile(path.join(root, 'release.json'), 'utf8'));
// --metadata-only regenerates manifest/locale/patch without rebuilding JS bundles
// (useful when another agent owns the TypeScript sources).
const metadataOnly = process.argv.includes('--metadata-only');
const workspaceAliases = [
  { find: /^@rcp\/components\/catalog$/, replacement: path.join(root, 'packages/components/src/registry.ts') },
  { find: /^@rcp\/([^/]+)$/, replacement: path.join(root, 'packages/$1/src/index.ts') },
];

if (!metadataOnly) {
  await build({
    configFile: false,
    root,
    logLevel: 'warn',
    resolve: { alias: workspaceAliases },
    ssr: { noExternal: true },
    build: {
      ssr: true,
      emptyOutDir: true,
      outDir: 'packages/adapter-deepseek/plugin',
      lib: {
        entry: 'packages/adapter-deepseek/src/plugin-entry.ts',
        formats: ['es'],
        fileName: () => 'deepseek-canvas.mjs',
      },
      rollupOptions: {
        external: id => id.startsWith('node:'),
        output: { entryFileNames: 'deepseek-canvas.mjs' },
      },
      minify: false,
    },
  });
}
await writeFile(path.join(root, 'packages/adapter-deepseek/plugin/package.json'), JSON.stringify({
  name: 'rivulet-canvas-dsh-plugin', version, type: 'module',
  main: './deepseek-canvas.mjs',
  exports: { '.': './deepseek-canvas.mjs', './client': './client.js', './package.json': './package.json', './locale/*.json': './locale/*.json' },
  engines: { dsh: '>=0.3.0-rc.5' },
  files: [
    'deepseek-canvas.mjs',
    'client.js',
    'elk.bundled-*.js',
    'cordis.patch.yml',
    'locale/*.json',
    'package.json',
  ],
  dsh: { bundle: { patch: './cordis.patch.yml' }, client: { platform: 'web' } },
  description: 'Rivulet Canvas tools for DeepSeek Harness'
}, null, 2) + '\n');
const localeDir = path.join(root, 'packages/adapter-deepseek/plugin/locale');
await mkdir(localeDir, { recursive: true });
for (const [language, description] of [
  ['en', `Interactive canvases and charts for DeepSeek Harness · v${version}`],
  ['zh', `在对话中查看和调整交互画布与图表 · v${version}`],
  ['zh-cn', `在对话中查看和调整交互画布与图表 · v${version}`],
]) {
  await writeFile(path.join(localeDir, language + '.json'), JSON.stringify({
    meta: { title: `Rivulet Canvas · v${version}`, description },
  }, null, 2) + '\n');
}
await writeFile(path.join(root, 'packages/adapter-deepseek/plugin/cordis.patch.yml'),
  "- insert:\n    - id: rivulet-canvas\n      name: rivulet-canvas-dsh-plugin\n");
console.info(metadataOnly
  ? 'Regenerated packages/adapter-deepseek/plugin metadata for v' + version
  : 'Built packages/adapter-deepseek/plugin/deepseek-canvas.mjs');

if (!metadataOnly) await import('./build-deepseek-client.mjs');
