import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { build } from 'vite';

const root = process.cwd();
const workspaceAliases = [
  { find: /^@rcp\/components\/catalog$/, replacement: path.join(root, 'packages/components/src/registry.ts') },
  { find: /^@rcp\/([^/]+)$/, replacement: path.join(root, 'packages/$1/src/index.ts') },
];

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
await writeFile(path.join(root, 'packages/adapter-deepseek/plugin/package.json'), JSON.stringify({
  name: 'rivulet-canvas-dsh-plugin', version: '0.9.7', type: 'module',
  main: './deepseek-canvas.mjs',
  exports: { '.': './deepseek-canvas.mjs', './client': './client.js', './package.json': './package.json' },
  dsh: { bundle: { patch: './cordis.patch.yml' }, client: { platform: 'web' } },
  description: 'Rivulet Canvas tools for DeepSeek Harness'
}, null, 2) + '\n');
await writeFile(path.join(root, 'packages/adapter-deepseek/plugin/cordis.patch.yml'),
  "- insert:\n    - id: rivulet-canvas\n      name: rivulet-canvas-dsh-plugin\n");
console.info('Built packages/adapter-deepseek/plugin/deepseek-canvas.mjs');

await import('./build-deepseek-client.mjs');
