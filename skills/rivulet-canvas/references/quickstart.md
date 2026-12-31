# Quickstart (3 minutes)

## 1. Build or obtain the distribution

- Downloadable ZIP: in the Actions run page, open **Artifacts → `rivulet-canvas-v1.0.8`** and download `rivulet-canvas-v1.0.8.zip`. The archive is flat: `cli.mjs`, `plugin/`, `skills/`, and `Install-RivuletCanvas.cmd` are at the ZIP root with no nested `rivulet-canvas/` wrapper; extract it directly into your target directory.
- Reproducible local build (Node.js >= 20.19, pnpm 12.30.1):

```bash
corepack pnpm install --frozen-lockfile
corepack pnpm build:distribution
corepack pnpm package:distribution
```

The runnable bundle is `dist/rivulet-canvas/` and the flat ZIP is `dist/rivulet-canvas-v1.0.8.zip` (gitignored). Unzip all files directly into a stable local path such as `C:\Tools\rivulet-canvas\` or `~/Applications/rivulet-canvas/`; do not create an extra nested folder. No bash or PowerShell-specific syntax is required; all launchers use `node`.

## 2. Install the Skill and configure CLI discovery

Copy the complete `skills/rivulet-canvas/` directory into the skill directory supported by your host (consult that host's own documentation; paths differ). Or run:

```bash
node scripts/install-skill.mjs --dest /absolute/path/to/host-skills
```

Existing files are never overwritten unless `--replace` is passed explicitly.

CLI discovery is explicit and never auto-installs anything:

- If the Skill lives inside the distribution bundle (`<dist>/skills/rivulet-canvas/`), `node <dist>/skills/rivulet-canvas/scripts/canvas.mjs status` resolves `<dist>/cli.mjs` automatically.
- If the Skill is installed standalone, set `RCP_CLI_PATH=/abs/path/to/rivulet-canvas/cli.mjs` (Windows PowerShell: `$env:RCP_CLI_PATH = "C:\Tools\rivulet-canvas\cli.mjs"`) or put the distribution `rivulet-canvas` bin on `PATH` (`npm link` inside the distribution directory). Without either, `canvas.mjs` exits 2 with a hint and the host should use text degradation below.

## 3. Start the local service

```bash
node /abs/path/to/dist/rivulet-canvas/cli.mjs start
```

Output is JSON with `bridgeUrl` (`http://127.0.0.1:4317`) and `workspaceUrl` (`http://127.0.0.1:4318`). Both bind loopback only. The token is stored in the user data directory with owner-only permissions (`chmod 600` on POSIX; `icacls` removing inheritance on Windows) and is never printed by the CLI.

If a port is occupied by an unmanaged process, specify `--bridge-port`/`--workspace-port`; the tool never kills unknown PIDs. If token ACL verification fails, automatic shared startup is refused with a repair hint.

## 4. Connect the browser and open an example

1. Open `http://127.0.0.1:4318/?doc=<DOC_ID>` (or the `workspaceUrl` returned by `create`/`open`).
2. Copy the token from the local token file into the **Bridge token** field and click **Connect shared workspace**. Token entry is always manual; never place the token in a URL, log, or CLI argument.
3. If `?doc=ID` is present before connecting, the Workspace keeps the target ID and prompts you to connect; after connection it opens that document automatically.

Create and open an example in one flow:

```bash
node cli.mjs create --file skills/rivulet-canvas/assets/architecture.json
node cli.mjs open --id <DOC_ID>
```

## 5. Edit, annotate, Ghost Edit, copy context, stop

- Drag nodes, edit labels in the Inspector, or add annotations. Edits commit with an optimistic `baseRevision`.
- Agent edits that delete objects or change computations/sources/variables produce a **Ghost Edit** preview; review and accept/reject in the **Ghost Edits** panel. Nothing is auto-accepted.
- **Copy doc / context** copies the portable selection closure and `RCPCTX1:` context token for pasting into another host or Workspace.
- `node cli.mjs export --id <DOC_ID> --format markdown --out canvas.md`
- `node cli.mjs stop` stops only services recorded by this tool.

## Optional: MCP stdio channel

Configure your host's MCP stdio server as `node /absolute/path/to/dist/rivulet-canvas/mcp.mjs` with `RCP_BRIDGE_URL=http://127.0.0.1:4317` and `RCP_BRIDGE_TOKEN` (or let it read the local token file). MCP is optional; Skill + CLI is sufficient when the host only supports shell tools.

## Troubleshooting

| Symptom | Action |
|---|---|
| `Bridge service is unavailable` (exit 4) | Run `start`, then `status`. Check `bridge.log` in the user data dir. |
| Port occupied | Use `--bridge-port` / `--workspace-port`; do not kill unknown processes. |
| Token ACL failure | Fix permissions on the token file (`icacls` on Windows / `chmod 600` on POSIX), then retry. |
| Revision conflict (exit 3) | Re-read the document with `read --id`, then replan the patch. Do not auto-retry writes. |
| Remote host cannot reach loopback | Use Markdown/YAML/`RCPCTX1:` text exchange; do not expose ports or tunnels. |
