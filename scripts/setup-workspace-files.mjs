import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const versions = {
  react: '^19.1.0', 'react-dom': '^19.1.0', ajv: '^8.17.1', yaml: '^2.7.1', immer: '^10.1.1',
  elkjs: '^0.9.3', motion: '^12.15.0', katex: '^0.16.22', dompurify: '^3.2.6', vega: '^5.30.0',
  'vega-lite': '^5.23.0', three: '^0.177.0', 'perfect-freehand': '^1.2.2', 'lucide-react': '^0.511.0', fflate: '^0.8.2',
};
const pkgs = {
  protocol: ['ajv', 'yaml'],
  core: ['immer', '@rcp/protocol'],
  scene: ['elkjs', '@rcp/protocol'],
  runtime: ['@rcp/protocol'],
  sdk: ['@rcp/protocol'],
  components: ['react', 'katex', 'dompurify', 'vega', 'vega-lite', 'three', 'perfect-freehand', 'lucide-react', '@rcp/protocol', '@rcp/sdk', '@rcp/runtime'],
  renderer: ['@rcp/protocol', '@rcp/scene'],
  editor: ['@rcp/protocol', '@rcp/scene'],
  storage: ['@rcp/protocol', '@rcp/sdk', '@rcp/core'],
  clipboard: ['fflate', 'dompurify', 'yaml', '@rcp/protocol', '@rcp/runtime'],
  'agent-tools': ['ajv', '@rcp/protocol', '@rcp/core', '@rcp/clipboard', '@rcp/sdk', '@rcp/components', '@rcp/scene'],
  'adapter-deepseek': ['@rcp/protocol', '@rcp/sdk', '@rcp/agent-tools'],
  'adapter-rivulet': ['@rcp/protocol', '@rcp/sdk'],
  'adapter-mcp-apps': ['@rcp/protocol', '@rcp/sdk'],
  'design-system': ['motion'],
};

for (const [name, deps] of Object.entries(pkgs)) {
  const dir = path.join(root, 'packages', name);
  mkdirSync(path.join(dir, 'src'), { recursive: true });
  const pkg = {
    name: `@rcp/${name}`,
    version: '0.1.0',
    private: true,
    type: 'module',
    license: 'MIT',
    main: './src/index.ts',
    types: './src/index.ts',
    exports: name === 'adapter-deepseek'
      ? { '.': './src/index.ts', './plugin': './src/plugin.ts' }
      : { '.': './src/index.ts' },
    dependencies: Object.fromEntries(deps.map(d => [d, d.startsWith('@rcp/') ? 'workspace:*' : depsVersion(d)])),
  };
  if (name === 'components' || name === 'renderer' || name === 'editor') {
    pkg.peerDependencies = { react: '^19.0.0' };
  }
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify(pkg, null, 2) + '\n');
  writeFileSync(path.join(dir, 'tsconfig.json'), JSON.stringify({
    extends: '../../tsconfig.json',
    compilerOptions: { rootDir: '.' },
    include: ['src/**/*'],
  }, null, 2) + '\n');
}

function depsVersion(d) {
  return versions[d] ?? (() => { throw new Error(`Missing version mapping for ${d}`); })();
}
