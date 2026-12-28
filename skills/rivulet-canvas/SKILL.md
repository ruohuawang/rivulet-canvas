---
name: rivulet-canvas
description: Create, edit, inspect and exchange interactive Rivulet Canvas documents — architecture diagrams, flowcharts, parameter dashboards, interactive math/finance experiments, charts and human-agent shared canvases. Use when a user asks for an editable diagram, an interactive experiment or dashboard, or changes to an existing Rivulet Canvas (`doc-...`). Prefer a built-in recipe with one canvas_create_intent call. For Nelson–Siegel pass {"recipe":"nelson_siegel","parameters":{"scenario":"baseline"},"presentation":"inline"}. The flowchart recipe is a fixed three-node example. Use the short intent DSL for custom diagrams. If validation fails, use the returned example or path/code/hint for one repair, then report the error. No shell or host source inspection is needed for built-in recipes.
---

# Rivulet Canvas

Local-first, editable, computable visual workspace. RCP JSON is the authoritative document; YAML/Markdown are interchange. The Skill, CLI, MCP server and DeepSeek Plugin share one Bridge, tool schema, permission model, transactions and exports. No second document store.

## Native tool workflow

When the host exposes `canvas_create_intent`, call it directly. For Nelson–Siegel use exactly:

```json
{"recipe":"nelson_siegel","parameters":{"scenario":"baseline"},"presentation":"inline"}
```

Do not inspect the host installation or run shell commands for built-in recipes. If validation fails, follow the returned example and retry once.

## CLI workflow (hosts without native tools)

1. Write a short intent DSL (YAML or JSON): only ids, labels, groups and edges — or controls/compute/views for interactive dashboards. **Do not** read component catalogs, RCP schema or engine source first; do not provide coordinates, sizes, ports or colors.
2. Create the canvas in **one** call:
   ```bash
   node scripts/canvas.mjs create-intent --file diagram.yaml
   # or: node scripts/canvas.mjs create-intent --stdin < diagram.yaml
   ```
   Returns JSON `{id, revision, workspaceUrl, warnings, stats}`. Reply to the user with the link and a one-line summary.
3. If the user wants changes later: `read --id ID` → `patch --id ID --file tx.json` (Ghost Edit preview by default; `--commit` only when the user asked for a direct write). Never recompile over user edits.

## Commands

- `doctor --json` — CLI version, Bridge reachability, capabilities, config source. Never prints tokens and cannot detect host-internal Skill loading state.
- `compile-intent --file diagram.yaml [--out diagram.rcp.json] [--validate]` — local-only compile, no Bridge required; output is an importable RCP document.
- `create-intent --file diagram.yaml | --stdin` — compile + create through the Bridge.
- Existing commands are unchanged: `start | status | stop | list | read | patch | select | selection | events | export | import | open | tool`.

CLI discovery: Skill inside a distribution uses `node <dist>/skills/rivulet-canvas/scripts/canvas.mjs`; standalone installs set `RCP_CLI_PATH=/abs/path/to/cli.mjs` or put `rivulet-canvas` on `PATH`. If no CLI is found the wrapper exits 2 with a hint — fall back to text degradation: output a concise summary plus a fenced `rivulet-canvas` YAML/JSON block the user can paste into the Workspace **Source** panel or **Import plain text**. Remote sandboxes without loopback access use the same text degradation; never publish ports or tunnels.

## Minimal syntax

```yaml
version: 1
title: Agent Harness
layout: {direction: LR}          # LR | TB | dashboard (default LR)
groups:
  - {id: ui, label: 用户交互}
  - {id: plan, label: 任务规划}
nodes:
  - {id: input, label: 用户输入, group: ui}
  - {id: planner, label: 任务规划器, group: plan, description: 目标分解与计划 DAG}
  - {id: output, label: 流式输出, group: ui}
edges:
  - {from: input, to: planner, kind: control}
  - {from: planner, to: output, kind: data}
```

- IDs: `[A-Za-z0-9_-]{1,128}`, unique. Edge `kind` defaults to `data` (`control` is drawn as a visual edge).
- Layout, sizing and routing are automatic: text is measured (CJK-aware) and wrapped, group boxes wrap children, edges are orthogonal and avoid unrelated nodes.
- Dashboard syntax (controls + compute + views) is in `references/dynamic.md`.

## Errors and safety

- Compile/validation failures exit 2 with JSON `{error, exitCode: 2, code, diagnostics:[{code, path, message, hint}]}`; **nothing is written** when compilation fails. Fix the reported DSL path and retry once.
- Exit 3 = revision conflict: re-read the document and replan the patch. Exit 4 = Bridge unavailable: run `start` or use `compile-intent`.
- Never put the Bridge token in a URL, log or command argument. Never auto-accept Ghost Edits, never retry conflicting writes, never auto-start unknown services.
- No arbitrary JavaScript, no `eval`, no remote scripts or implicit network requests. Expressions are parsed by a whitelisted AST evaluator.

## References (load only what you need)

- `references/flow.md` — flow layout, groups, text sizing, obstacle-aware edge routing.
- `references/dynamic.md` — controls, compute, views, expressions, limits, worked examples.
- `references/advanced.md` — editing existing documents, exports, MCP/Plugin tool names, troubleshooting.
- `references/quickstart.md`, `references/protocol.md`, `references/components.md`, `references/api.md` — install, RCP model, component catalog and tool schemas.
