import { build } from 'esbuild';

await build({
  entryPoints: ['packages/cli/src/cli.ts'],
  outfile: 'dist/cli/cli.mjs',
  bundle: true,
  platform: 'node',
  format: 'esm',
  banner: { js: "import { createRequire as __rcpCreateRequire } from 'node:module'; const require = __rcpCreateRequire(import.meta.url);" },
  target: 'node22',
});
