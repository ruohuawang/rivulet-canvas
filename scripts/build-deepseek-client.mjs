import { build } from 'esbuild';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
const result = await build({
  entryPoints: ['packages/adapter-deepseek/src/client.tsx'], bundle: true, write: false,
  platform: 'browser', format: 'cjs', target: 'es2022', jsx: 'automatic',
  external: ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/client'],
  define: { 'process.env.NODE_ENV': '"production"', 'import.meta.url': 'globalThis.location.href' }, minify: true,
});
const code = result.outputFiles[0].text.replace(/[ \t]+$/gm, '');
// DSH's documented client module registration format, used by its client build.
const bundle = 'window.__ModuleLoader__.load({id:"rivulet-canvas-dsh-plugin",factory:(require)=>{var module={exports:{}};var exports=module.exports;\n'
  + code + '\nreturn module.exports;}});\n';
await writeFile(path.join('packages/adapter-deepseek/plugin', 'client.js'), bundle);
