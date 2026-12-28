import path from 'node:path';
import type { AliasOptions } from 'vite';

const root = __dirname;

export const workspaceAliases: AliasOptions = [
  { find: /^@rcp\/bridge\/client$/, replacement: path.join(root, 'packages/bridge/src/client.ts') },
  { find: /^@rcp\/components\/catalog$/, replacement: path.join(root, 'packages/components/src/registry.ts') },
  { find: /^@rcp\/adapter-deepseek\/plugin$/, replacement: path.join(root, 'packages/adapter-deepseek/src/plugin.ts') },
  { find: /^@rcp\/([^/]+)$/, replacement: path.join(root, 'packages/$1/src/index.ts') },
];
