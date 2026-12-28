# RCP protocol essentials

Rivulet Canvas Protocol (RCP) `0.1.0` is a canonical JSON document. YAML and Markdown are exchange formats. The Bridge + DocumentEngine own the authoritative document and revision counter.

## Document shape

```json
{
  "schemaVersion": "0.1.0",
  "id": "doc-...",
  "title": "Untitled canvas",
  "revision": 0,
  "nodes": {},
  "edges": {},
  "variables": {},
  "computations": {},
  "annotations": {},
  "assets": {},
  "sources": {},
  "theme": { "preset": "mist", "overrides": {} },
  "metadata": { "createdAt": "...", "updatedAt": "..." }
}
```

- IDs match `^[A-Za-z0-9_-]{1,128}$`. Documents are capped at 5 MiB.
- Nodes reference registered component types (see `components.md`), `transform` `{x,y,width,height,rotation}`, `z`, `locked`, `hidden`, `props`, `style`, `bindings`, `sourceIds`.
- Edges connect `source: {nodeId, portId}` to `target: {nodeId, portId}` with `kind: 'data' | 'visual'`.
- Variables are typed values; `computations` (`math.expression` with a safe AST) compute outputs declaratively. Cached values in imports are never authoritative; the engine recomputes them.
- Annotations attach to `targetId` and follow the target through transforms; orphaned annotations keep `originalTargetId`.

## Transactions and revisions

Writes are RFC6902-subset operations inside a transaction:

```json
{
  "id": "tx-...",
  "documentId": "doc-...",
  "baseRevision": 3,
  "actorId": "local-user",
  "origin": "user",
  "operations": [{ "op": "replace", "path": "/title", "value": "New title" }]
}
```

- `baseRevision` must match the current revision; otherwise the engine returns `conflict` with `expectedRevision`/`actualRevision`. Re-read and replan; never auto-retry.
- Transaction IDs are idempotent per payload; reusing an ID with a different payload is rejected.
- Deleting nodes/edges/variables/computations/sources or modifying computations/sources/variables by an agent produces a **Ghost Edit** (`status: 'pending'`, `previewId`) requiring explicit user acceptance. Rejecting does not change the revision.

## Portable context

`RCPCTX1:<base64url>` is a newline-free portable token encoding the exact upstream dependency closure and boundary edges of a selection, with credentials and sensitive URL parameters redacted. It survives single-line plain-text transports and can be imported through each host's plain-text import path when no Bridge is reachable.

## Security boundaries

- No arbitrary JavaScript, remote scripts, or automatic external data requests.
- Bridge binds `127.0.0.1` only, requires a bearer token from a secure local file, validates Host/Origin, and rejects path traversal.
- SSE events carry `(epoch, cursor)`; server restarts force authoritative resync with `409 { resync: true, epoch, cursor, revision }`. Event cursor is not the document revision.
