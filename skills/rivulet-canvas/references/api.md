# CLI, Bridge API and MCP reference

## Eight shared canvas tools

All entry points (Skill/CLI, MCP stdio, DeepSeek native Plugin) use the same eight tools and schemas from `packages/agent-tools/src/tools.ts`:

| Tool | Required arguments | Behavior |
|---|---|---|
| `canvas_create` | `title` | Validate then create a new document. Optional `document`, `presentation`. |
| `canvas_read` | `id`, `scope` (`summary`/`snapshot`/`nodes`) | Read authoritative snapshot or summary; optional `nodeIds`, `includeLayout`. |
| `canvas_patch` | `id`, `baseRevision`, `operations` | RFC6902 subset with optimistic concurrency; sensitive edits return a Ghost preview. |
| `canvas_select` | `id`, `nodeIds` | Update shared selection and publish a `selection` event. |
| `canvas_get_selection` | `id` | Selected nodes plus one-hop boundary relations, variables, computations, annotations, sources. |
| `canvas_get_events` | `id` | Durable revision/actor events with `cursor` and `limit` (<=500). |
| `canvas_export` | `id`, `format` (`yaml`/`json`/`markdown`/`rcanvas`) | Export document, selection or context closure. |
| `canvas_import` | `text` | Validate, recompute and import; default `mode: 'new'`, `mode: 'merge'` requires `targetId`. |

## CLI commands

`node cli.mjs <command> [options]` (or `pnpm canvas -- <command>` from the repo; installed bin name `rivulet-canvas`).

| Command | Options | Result |
|---|---|---|
| `start` | `--bridge-port`, `--workspace-port` | Start or reuse Bridge + production Workspace; JSON status. |
| `status` | `--bridge-url`, `--bridge-port` | Health, version, epoch, cursor, ownership, document count. |
| `stop` | — | Stop only services recorded by this tool (verified by launch ID). |
| `list` | — | Shared documents with id, title, revision. |
| `create` | `--file PATH` | Validate then create; returns `id`, `revision`, `workspaceUrl`. |
| `read` | `--id ID` | Canonical RCP JSON document. |
| `patch` | `--id ID`, `--file PATH`, `--commit` | Default `canvas_patch` preview; `--commit` writes directly as local user. |
| `select` | `--id ID`, `--file PATH` | Update selection (`{nodeIds}` or raw array). |
| `selection` | `--id ID` | Read selection. |
| `events` | `--id ID`, `--cursor N`, `--limit N` | Semantic event tool result. |
| `export` | `--id ID`, `--format json|yaml|markdown|token`, `--out PATH` | Raw content on stdout unless `--out`; `--out` writes file and returns JSON metadata. |
| `import` | `--file PATH` | Validate and import as a new document. |
| `open` | `--id ID`, `--browser` | Deep link `http://127.0.0.1:4318/?doc=ID` (no token); `--browser` opens it. |
| `tool` | `NAME`, `--file PATH` | Generic eight-tool invocation. |

`--file -` reads stdin. Default stdout is machine-readable JSON; stderr carries diagnostics. Token values are never printed.

Exit codes: `0` success, `1` execution failure, `2` argument/validation error, `3` revision conflict, `4` service unavailable.

## Bridge HTTP endpoints

- `GET /v1/health` — `{ protocolVersion, status: 'ready', epoch, cursor, launchId? }`
- `GET/POST /v1/documents` — list / create
- `GET /v1/documents/:id`, `GET /v1/documents/:id/history`
- `GET/POST /v1/documents/:id/selection`
- `POST /v1/documents/:id/transactions`, `GET /v1/documents/:id/previews`
- `POST /v1/documents/:id/previews/:previewId/accept|reject`, `POST /v1/documents/:id/undo|redo`
- `GET /v1/documents/:id/events` — SSE; sends `Last-Event-ID` cursor and `X-RCP-Server-Epoch`; `409 { resync: true, epoch, cursor, revision }` on restart/expiry.
- `POST /v1/tools`, `POST /v1/documents/:id/tools` — tool entry points sharing one `SessionRegistry`.

## MCP stdio server (optional)

Configuration: `node /absolute/path/to/dist/rivulet-canvas/mcp.mjs`, with `RCP_BRIDGE_URL` and `RCP_BRIDGE_TOKEN` (or local secure token file). stdout carries JSON-RPC only; diagnostics go to stderr. MCP exposes the same eight tools and never starts a second store.
