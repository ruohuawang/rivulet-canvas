import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const rules = {
  protocol: ['protocol'],
  core: ['core', 'protocol'],
  scene: ['scene', 'protocol', 'layout'],
  'adapter-react-flow': ['adapter-react-flow', 'protocol', 'scene'],
  layout: ['layout', 'protocol'],
  intent: ['intent', 'layout', 'protocol', 'runtime'],
  runtime: ['runtime', 'protocol'],
  sdk: ['sdk', 'protocol'],
  components: ['components', 'protocol', 'sdk', 'runtime'],
  renderer: ['renderer', 'protocol', 'scene'],
  editor: ['editor', 'protocol', 'scene', 'core'],
  storage: ['storage', 'protocol', 'sdk', 'core'],
  clipboard: ['clipboard', 'protocol', 'runtime'],
  'agent-tools': ['agent-tools', 'protocol', 'core', 'clipboard', 'sdk', 'components', 'scene', 'runtime', 'storage', 'intent', 'layout'],
  // The DeepSeek plugin is a self-contained SSR bundle: public core/runtime/catalog entrypoints
  // are required to host the DocumentEngine and recompute loop inside the host process.
  'adapter-deepseek': ['adapter-deepseek', 'protocol', 'sdk', 'agent-tools', 'core', 'runtime', 'components', 'clipboard', 'intent'],
  'adapter-rivulet': ['adapter-rivulet', 'protocol', 'sdk'],
  'adapter-mcp-apps': ['adapter-mcp-apps', 'protocol', 'sdk'],
  bridge: ['bridge', 'protocol', 'core', 'runtime', 'components', 'agent-tools', 'intent'],
  cli: ['cli', 'protocol', 'components', 'clipboard', 'agent-tools', 'bridge', 'intent', 'layout'],
  'adapter-mcp-server': ['adapter-mcp-server', 'protocol', 'agent-tools', 'bridge'],
  'design-system': ['design-system'],
};

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const p = path.join(dir, entry);
    if (entry === 'node_modules' || entry === 'dist') continue;
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.(ts|tsx)$/.test(entry)) out.push(p);
  }
  return out;
}

const errors = [];
for (const [pkg, allowed] of Object.entries(rules)) {
  for (const file of walk(path.join(root, 'packages', pkg, 'src'))) {
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(/from\s+['"]@rcp\/([^/'"]+)(\/[^'"]*)?['"]/g)) {
      if (!allowed.includes(m[1])) {
        errors.push(`${path.relative(root, file)} imports forbidden package @rcp/${m[1]}`);
      }
      const allowedSubpaths = m[1] === 'components' && m[2] === '/catalog' || m[1] === 'bridge' && m[2] === '/client';
      if (m[2] && !allowedSubpaths) errors.push(`${path.relative(root, file)} imports package subpath @rcp/${m[1]}${m[2]}`);
    }
    if (/react-flow|tldraw|excalidraw/i.test(text) && !text.includes('check-boundaries-ignore')) {
      errors.push(`${path.relative(root, file)} references a forbidden core canvas engine`);
    }
  }
}

if (errors.length) {
  console.error('Architecture boundary check failed:\n' + errors.join('\n'));
  process.exit(1);
}
console.info(`Boundary check PASS (${Object.keys(rules).length} packages verified; core/protocol have no UI/host imports)`);
