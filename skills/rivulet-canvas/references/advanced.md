# Advanced usage — editing, exports, tools, troubleshooting

## Intent vs RCP

- Intent DSL is an **input language**; the compiled RCP document is the only authoritative, persistent format. After creation the canvas can be edited, exported and synced like any RCP document.
- The compiler does **not** promise lossless decompilation from an arbitrarily edited RCP document. Keep the original DSL only as provenance; never recompile it over user edits (that would overwrite them).
- Low-level RCP interfaces (`create`, `patch`, `import`, `export`, `tool`) remain available for precise control.

## Editing an existing document

```bash
node scripts/canvas.mjs read --id doc-abc123 > doc.json
node scripts/canvas.mjs patch --id doc-abc123 --file tx.json            # Ghost Edit preview
node scripts/canvas.mjs patch --id doc-abc123 --file tx.json --commit   # direct local-user write
```

`tx.json`: `{"baseRevision": 3, "reason": "…", "operations": [{"op": "replace", "path": "/nodes/planner/props/label", "value": "任务规划 v2"}]}`.

- Always read the latest revision first. Exit code 3 means a revision conflict: re-read, inspect the current revision, replan with the user. Never auto-retry.
- Agent edits on sensitive paths become Ghost Edit previews for user approval; never auto-accept.
- Selection sharing: `select --id ID --file selection.json` / `selection --id ID`. Events: `events --id ID`.

## Exports and text degradation

- `export --id ID --format markdown|json|yaml|token [--out PATH]`; `token` is a newline-free `RCPCTX1:` portable context token.
- `import --file PATH` validates and creates a new document by default.
- `compile-intent --file diagram.yaml --out diagram.rcp.json` produces an importable RCP JSON without a running Bridge.
- Without CLI/Bridge access: reply with a concise Markdown summary plus a complete fenced `rivulet-canvas` YAML/JSON block the user can paste into Workspace **Source** or **Import plain text**.

## Tools (MCP / DeepSeek Plugin / `tool` command)

Existing eight tools: `canvas_create`, `canvas_read`, `canvas_patch`, `canvas_select`, `canvas_get_selection`, `canvas_get_events`, `canvas_export`, `canvas_import`.

V0.7 adds one tool, `canvas_create_intent`, implemented by the same compiler as `create-intent`:

```json
{ "intent": "version: 1\ntitle: ...\n...", "presentation": "workspace" }
```

It returns `{id, revision, title, presentation, warnings, stats}`. Invalid DSL returns an error with `diagnostics: [{code, path, message, hint}]` and writes nothing. MCP and the native plugin expose the same tool list and bridge; they never bypass permissions or create a second store.

## Diagnostics

| code | meaning | action |
|---|---|---|
| `INTENT_INVALID_YAML` / `INTENT_INVALID_JSON` | syntax error | fix syntax |
| `INTENT_UNSAFE_TAG` / `INTENT_UNSAFE_KEY` | custom YAML tag, `__proto__` etc. | remove it |
| `INTENT_UNKNOWN_FIELD` | typo or unsupported field | use the field list in `flow.md` / `dynamic.md` |
| `INTENT_DUPLICATE_ID` / `INTENT_DANGLING_REF` | id or reference problem | fix the reported path |
| `INTENT_CYCLE` / `CYCLE_DETECTED` | cyclic group parent or computation | break the cycle |
| `UNKNOWN_VARIABLE` / `UNAUTHORIZED_FUNCTION` | expression problem | check whitelist in `dynamic.md` |
| `ITERATION_LIMIT` / `SAMPLE_LIMIT` | exceeds 1000 iterations / 2048 samples | lower the limit |
| `COMPUTE_ERROR` | initial evaluation failed (e.g. division by zero) | fix defaults or ranges |
| `NO_ROUTE` (warning) | no obstacle-free edge path | rearrange or unlock nodes; the edge is a fallback, not a verified route |
| `LAYOUT_LOCKED_OVERLAP` (warning) | auto layout overlaps a locked node | move the locked node manually |

## Doctor and configuration

`doctor --json` reports CLI version, distribution mode, Bridge URL/reachability, token presence/source (never the token value), data/store directories and capabilities. It explicitly reports `hostSkillLoading: "unknown"` because a CLI cannot observe whether a host loaded the Skill.

## Safety

- Never generate arbitrary JavaScript, remote scripts or unauthorized network requests. Expressions are evaluated by a whitelisted AST evaluator.
- Never print, log or URL-encode the Bridge token. Deep links are `http://127.0.0.1:4318/?doc=ID`.
- Locked nodes require explicit user unlock. Remote sandboxes without loopback access use text degradation; do not publish ports or create tunnels.
