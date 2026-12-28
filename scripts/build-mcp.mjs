import { build } from 'esbuild';

await build({
  entryPoints: ['packages/adapter-mcp-server/src/index.ts'],
  outfile: 'dist/mcp/mcp.mjs',
  bundle: true,
  platform: 'node',
  format: 'esm',
  banner: { js: "import { createRequire as __rcpCreateRequire } from 'node:module'; const require = __rcpCreateRequire(import.meta.url);" },
  target: 'node22',
});
