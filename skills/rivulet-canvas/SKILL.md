---
name: rivulet-canvas
description: Create, edit and inspect interactive Rivulet Canvas documents from the user's current request. Use when the user asks for a diagram, flowchart, chart, interactive control or parameter experiment, mathematical or conceptual diagram, matrix/tensor/operator-graph or other compositional figure, or to view/edit/export an existing canvas. Generate a new intent for each new canvas. Reuse existing documents for parameter changes.
---

# Rivulet Canvas

## When to use

- The user asks for an interactive diagram, flowchart, chart, dashboard, parameter experiment, or visual explanation that can be adjusted with sliders/controls.
- The user asks for a compositional figure — matrices/heat-maps, tensor slices, vector spaces, layer stacks, operator flows, grouped or repeated panels, anchored connectors, annotated graphs. Use one `composition` block (see `references/composition.md`), not hand-written per-cell coordinates.
- The user asks to inspect, edit, annotate, export, or import an existing Rivulet Canvas document.
- Do not use for plain text answers, ordinary code, or static images that do not need an interactive canvas.

## Harness capability matrix

Check the tools actually exposed by the current host before promising rendering. **Not all Harnesses natively render interactive canvases.**

| Host capability | Available path | Rendering and interaction limits |
|---|---|---|
| **DSH native plugin tools** (`canvas_create_intent`, `canvas_read`, `canvas_patch`, ...) | Generate the intent and call the native tool directly; no shell required. | **Turn-tail rendering ONLY.** The canvas card appears at the end of the DSH turn as a reply tail, never as interleaved messages mid-conversation; DSH may fold tool work details into completed work. Controls work inside that card, and "独立画布" opens the standalone workspace. |
| **CLI / MCP stdio + local workspace** (`node cli.mjs ...`, `mcp.mjs`) | Generate the intent and pass it to `create-intent` via stdin/file, or call the MCP tool. Start the local service and open `workspaceUrl` in a browser. | Full workspace editing, Ghost Edit review, export/import, and interactive controls **in the local browser workspace**. There is no automatic in-chat canvas rendering; the host must open or link the workspace URL. Token entry is manual. |
| **Shell-less / manual-import Harness** (text-only host with neither native tools nor CLI/MCP) | Provide the complete intent YAML (or portable Markdown / `RCPCTX1:` context token) as text for the user or another host to import. | **No native rendering and no live interactive controls.** Import into the DSH plugin or local workspace to view and adjust the canvas. |

## Core workflow

1. Identify the host's capability in the matrix above and state the rendering path accurately. Never claim native interactive rendering for a host that only supports CLI/MCP or text.
2. Generate a complete, new intent directly from the user's request in one pass. Set `presentation: inline` when the user wants the canvas in a DSH conversation. Include all requested labels, controls, computations and views in the first call. Never create a test or placeholder canvas and rename it later. Label assumptions clearly when data is missing.
   - For repeated or anchored figures, put a single `composition` block in the intent (Core ops, `map`/`repeat`, `use` of the six stdlib components, `connect`). It compiles to one `vector_diagram` view; mark illustrative values in `note` and pass real values through `values` with an explicit scale `domain`.
3. With native tools, call `canvas_create_intent` once; use `finishTurn` only when explicitly ending the turn and `continueAfterCreate` only for requested follow-up work, never both. After a successful inline result the canvas is already rendered at the turn tail: respond normally and summarize, without calling `canvas_read`, `canvas_export`, `canvas_patch`, shell or file tools, opening a browser, or taking screenshots unless the user explicitly asks for another action.
4. With CLI/MCP, pass the intent to `create-intent` (stdin or a file you explicitly create) or the MCP tool, then surface the returned `workspaceUrl` if the user needs to open the workspace. Never assume a file already exists.
5. For edits to an existing canvas, read the shared document and propose a patch against its current revision. Respect preview and approval requirements; never replace an existing document to apply an edit.
6. If validation fails, repair only the reported fields/paths using the tool diagnostics and retry once. Do not discover schemas by reading local example documents, drafts, `.build` inspection files, or guessed file paths; use the schema provided by the host.
7. For intent DSL and schema details, consult `references/quickstart.md`, `references/flow.md`, `references/dynamic.md`, `references/protocol.md`, `references/api.md`, `references/advanced.md`, and `references/composition.md` (composition Core/Lite schema, anchors, stdlib, limits, errors) only when a reference is needed; do not load example assets to invent a template.

## Security rules

- Never expose bridge tokens, guess workspace URLs, or echo raw tool results. Token entry is always manual; never place a token in a URL, log, or CLI argument.
- Never automatically accept proposed Ghost Edits; the user reviews and approves them in the workspace.
- Expressions use the supported deterministic evaluator and cannot run arbitrary code. Do not invent arbitrary JS or unregistered component types.
- Portable share links contain a canvas snapshot; warn the user to review the content before sharing.

## Editable composition

Create a composition once. Bind declared DSL variables to existing controls when
the user needs live parameter changes. Use the standalone Inspector for matrix
dimensions, labels, color scales and direction. Edits update the source and
rebuild the scene in one revision. Use a static vector diagram for fixed artwork.
For a selection copy, explain that the result is a static snapshot. The DSH host
supports turn-tail cards and public controls. Body interleaving remains limited
by the public host interface.
