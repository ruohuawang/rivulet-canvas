import { readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type CallToolResult,
} from '@modelcontextprotocol/sdk/types.js';
import { CANVAS_TOOLS, getCanvasTool } from '@rcp/agent-tools';
import { BridgeClient } from '@rcp/bridge/client';

function defaultStoreDir(): string {
  if (process.env.RCP_BRIDGE_STORE_DIR) return process.env.RCP_BRIDGE_STORE_DIR;
  const base = process.env.RCP_CLI_DATA_DIR
    ?? (process.platform === 'win32' ? path.join(process.env.APPDATA ?? os.homedir(), 'rivulet-canvas')
      : process.platform === 'darwin' ? path.join(os.homedir(), 'Library', 'Application Support', 'rivulet-canvas')
        : path.join(process.env.XDG_DATA_HOME ?? path.join(os.homedir(), '.local', 'share'), 'rivulet-canvas'));
  return path.join(base, 'bridge-store');
}

async function resolveToken(): Promise<string> {
  if (process.env.RCP_BRIDGE_TOKEN) return process.env.RCP_BRIDGE_TOKEN;
  return (await readFile(path.join(defaultStoreDir(), 'token'), 'utf8')).trim();
}

function resultPayload(value: unknown, isError = false): CallToolResult {
  const text = JSON.stringify(value);
  return { content: [{ type: 'text', text }], structuredContent: value as Record<string, unknown>, isError };
}

export async function startMcpServer(): Promise<Server> {
  const bridgeUrl = process.env.RCP_BRIDGE_URL ?? 'http://127.0.0.1:4317';
  const parsed = new URL(bridgeUrl);
  if (parsed.protocol !== 'http:' || parsed.hostname !== '127.0.0.1') {
    throw new Error('RCP_BRIDGE_URL must be http://127.0.0.1');
  }
  let token: string;
  try { token = await resolveToken(); }
  catch { throw new Error('Bridge token not found; set RCP_BRIDGE_TOKEN or run `rivulet-canvas start` first.'); }
  if (token.length < 32) throw new Error('Bridge token is invalid');
  const client = new BridgeClient(bridgeUrl, token);
  const health = await client.health().catch(() => null);
  if (!health) throw new Error(`Bridge unavailable at ${bridgeUrl}; run \`rivulet-canvas start\` first.`);

  const server = new Server(
    { name: 'rivulet-canvas', version: '0.7.0' },
    { capabilities: { tools: {} }, instructions: 'Shared Rivulet Canvas bridge tools. Never auto-accept Ghost Edits or retry conflicting writes.' },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: CANVAS_TOOLS.map(tool => ({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.parameters,
      ...(tool.outputSchema ? { outputSchema: tool.outputSchema } : {}),
    })),
  }));

  server.setRequestHandler(CallToolRequestSchema, async request => {
    const name = request.params.name;
    const args = (request.params.arguments ?? {}) as Record<string, unknown>;
    const tool = getCanvasTool(name);
    if (!tool) return resultPayload({ ok: false, error: { code: 'UNKNOWN_TOOL', message: `Unknown canvas tool "${name}"` }, nextStep: 'Use tools/list to discover the eight available canvas tools.' }, true);
    try {
      const response = await client.toolGlobal(name, args, 'mcp-agent');
      const data = response.data as { status?: string } | undefined;
      const isError = !response.ok || data?.status === 'conflict';
      return resultPayload({ ...response, ...(data?.status === 'pending' ? { nextStep: 'Review the Ghost Edit preview in the browser workspace; nothing was auto-accepted.' } : {}), ...(data?.status === 'conflict' ? { nextStep: 'Read the latest document revision and replan the patch.' } : {}) }, isError);
    } catch (error) {
      const e = error as Error & { status?: number };
      return resultPayload({ ok: false, error: { code: e.status === 409 ? 'REVISION_CONFLICT' : 'BRIDGE_UNAVAILABLE', message: e.message }, nextStep: 'Check that `rivulet-canvas start` is running, then retry reads; replan writes on the latest revision.' }, true);
    }
  });

  await server.connect(new StdioServerTransport());
  return server;
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]).replace(/\\/g, '/'))) {
  startMcpServer().catch(error => {
    process.stderr.write(`[rivulet-mcp] ${(error as Error).message}\n`);
    process.exitCode = 1;
  });
}
