---
name: rivulet-canvas
description: Create, edit and inspect interactive Rivulet Canvas documents directly from the user's current request. Generate a new intent for each new canvas.
---

# Rivulet Canvas

## Native tool workflow

For a new canvas, construct an intent from the user's description and call canvas_create_intent with the intent field. Set presentation to inline when the user wants the canvas in the conversation. Include the requested labels, controls, computations and views in the first call. Label assumptions clearly when data is missing.

Generate the intent directly. Do not look for local example documents, drafts, recipes or source files. Do not read guessed file paths or run shell commands to discover a template. In particular, do not create or read .build inspection files to discover tool schemas. Use the tool schema provided by the host. If the native tool is unavailable, report that once and use the host fallback below. After successful creation, summarize the result briefly and finish. The host renders the canvas from the returned artifact. Do not read the newly created document, open a browser, take screenshots or inspect the host UI to verify rendering unless the user explicitly requests verification.

Use version 1 of the intent DSL. Supply a title, layout and the nodes and edges for diagrams. For interactive dashboards supply controls, compute and views with unique IDs and references to those IDs. The compiler handles layout. If validation fails, repair the reported paths using the diagnostics and retry once.

For edits to an existing canvas, read the shared document and propose a patch against its current revision. Respect preview and approval requirements. Never replace an existing document to apply an edit.

## Hosts without native tools

If the host provides the Canvas CLI, generate the intent from the request and pass it to create-intent through stdin or a file you explicitly create. If no CLI is available, provide the intent as text for manual import. Never assume a file already exists.

## Safety

Never expose bridge tokens. Do not guess workspace URLs or echo raw tool results. Do not automatically accept proposed edits. Expressions use the supported deterministic evaluator and cannot run arbitrary code.
