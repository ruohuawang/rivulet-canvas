import { build } from 'esbuild';

await build({
  entryPoints: ['packages/bridge/src/cli.ts'],
  outfile: 'dist/bridge/server.mjs',
  bundle: true,
  platform: 'node',
  format: 'esm',
  banner: { js: "import { createRequire as __rcpCreateRequire } from 'node:module'; const require = __rcpCreateRequire(import.meta.url);" },
  target: 'node22',
});
