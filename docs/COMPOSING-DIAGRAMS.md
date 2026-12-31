# Composing diagrams in a conversation

Rivulet Canvas 1.0.9 accepts ordered `views`, a semantic `drawing`, or a declarative
`composition` in a version 1 intent. Use
`presentation: "inline"` on `canvas_create_intent` to show the result in the
conversation. The independent workspace remains available when the shared
bridge is running.

## Compositional figures (1.0.9)

A `composition` describes a figure instead of listing its geometry: layout containers
(`row`, `column`, `grid`, `stack`, `overlay`, `box`, `group`, `merge`, `arrange`), repetition
(`map`, `repeat`), anchored connectors (`connect`), reusable components (`define` / `use`) and
six stdlib components — `matrix`, `tensor`, `vector_space`, `layer_stack`, `operator_flow`,
`matrix_relation` — all written in the same Core language and compiled by the same engine inside
`@rcp/intent`. There is no renderer branch for any of them: the result is one ordinary
`vector_diagram` view rendered by the existing `VectorDiagram` component.

```json
{
  "version": 1,
  "title": "共享一阶响应基",
  "composition": {
    "caption": "研究假设：不同任务的功能 Jacobian 具有共享低维结构。",
    "note": "示意图形（illustrative）：矩阵色块为固定种子生成的示意值。",
    "vars": { "sources": 3 },
    "root": {
      "column": { "gap": 44, "children": [
        { "arrange": { "gap": 20, "children": [
          { "map": { "count": "$sources", "as": "s" }, "body": {
            "column": { "gap": 6, "align": "center", "children": [
              { "text": { "value": "J${i + 1}", "size": 13, "color": "muted", "align": "center" } },
              { "id": "J${i + 1}", "use": "matrix", "args": { "rows": 5, "cols": 6, "seed": "= $i + 1", "cell": 14, "gap": 3 } }
            ] } } }
        ] } },
        { "group": { "id": "basis", "title": "共享一阶响应基", "gap": 12, "children": [
          { "use": "matrix", "id": "A1", "args": { "rows": 3, "cols": 5, "seed": 11, "cell": 14, "gap": 3 } }
        ] } },
        { "map": { "count": "$sources", "as": "s" }, "body": {
          "connect": { "from": "J${i + 1}.bottom", "to": "basis.top@${(i + 1) / ($sources + 1)}", "route": "orthogonal", "color": "muted", "stub": 12, "radius": 10 }
        } }
      ] }
    }
  }
}
```

Values can be literals, `$var` references, `= expression` (safe arithmetic, comparisons, `if`,
`hash`, `min`/`max`/`clamp`, formatting) or `"${...}"` interpolation. Anchors use named ports
(`top`, `bottom`, `left`, `right`, `center`, corners) or a fraction along a side (`basis.top@0.5`);
connectors route `straight`, `orthogonal` (rounded corners) or `curve`, carry optional labels and
are drawn behind nodes unless `front: true`. Fills use theme tokens, hex colors or a named color
scale with a real value and domain: `{ "scale": "teal", "value": 0.41, "domain": [0, 1] }`.
Illustrative values use a fixed seed and must be described as illustrative in `note`; real numeric
fixtures pass `values` explicitly.

Compilation is pure, deterministic and DOM-free, with limits on scene elements (4000), expanded
nodes (3000), nesting depth (48), repetition items (512), component definitions (64) and scene size
(4000×4000). Errors carry a code, a component path such as `/root/row/children/2/connect/to` and an
optional hint, and surface as `IntentError` diagnostics through `compileIntent`.

Five complete examples live in `examples/compositions/` (shared Jacobian basis, Transformer
attention with a real softmax fixture, manifold and tangent mapping, Tucker decomposition, autodiff
graph). Rendered figures and standalone-workspace screenshots are in `docs/compositions/`, together
with `compile-report.json` and `benchmark.json`. Regenerate them with:

```bash
node scripts/capture-compositions.mjs --workspace
node scripts/benchmark-composition.mjs
```

On the Jacobian fixture the Lite source is 55 lines / 2,150 bytes versus 21,268 bytes for the same
figure authored as a per-cell `vector_diagram` scene (−89.9% payload), needs one
`canvas_create_intent` call with no repair call, compiles in ~23 ms (median) and becomes visible in
the standalone workspace in ~234 ms (median, headless Chrome, local dev server).

The full Core/Lite reference — every operation, anchor rule, stdlib parameter, error code and
limit — is in `skills/rivulet-canvas/references/composition.md`.

Use `drawing.kind: "mapping"` for a plane, curved surface, vectors and explanatory cards.
Use `drawing.kind: "weighted_flow"` for a flow with score sliders, softmax and live
weighted arrows. The compiler creates the views and bindings. Supply a drawing
instead of the explicit layout, views and controls. On DSH, successful inline
creation completes the canvas workflow and allows a normal response. Set `finishTurn: true` only to explicitly conclude the turn. It conflicts with `continueAfterCreate: true`.

Text and formula blocks can be placed before, between and after diagrams.
When a text or formula block is present, the compiler defaults to a
single-column dashboard. For unconnected views, TB with one column also uses this layout.

```json
{
  "version": 1,
  "title": "A local mapping",
  "views": [
    {"id": "intro", "type": "text_block", "text": "A perturbation changes the output."},
    {"id": "formula", "type": "math_block", "text": "y=J u"},
    {"id": "map", "type": "vector_diagram", "label": "Local response",
      "scene": {"width": 400, "height": 180, "elements": [
        {"type": "line", "x1": 65, "y1": 90, "x2": 335, "y2": 90, "stroke": "teal", "strokeWidth": 3, "arrow": true},
        {"type": "text", "x": 65, "y": 72, "text": "Input", "anchor": "middle"},
        {"type": "text", "x": 335, "y": 72, "text": "Output", "anchor": "middle"}
      ]}},
    {"id": "note", "type": "text_block", "text": "The arrow represents the first-order response."}
  ]
}
```

The full example in `examples/conceptual-weight-function.intent.json` combines
two projected meshes, arrows, labels and a formula. Submit its JSON as the
intent object or as JSON text. The diagram is a conceptual illustration.

## Scene elements

- `line` uses `x1, y1, x2, y2`. Add `arrow: true` for an arrowhead.
- `path` uses SVG path data in `d` for curves and outlines.
- `rect` uses `x, y, width, height`, with optional `radius`.
- `ellipse` uses `cx, cy, rx, ry`.
- `text` uses `x, y, text`, with optional `fontSize` and `anchor`.
- `mesh` uses nine `points` in row-major order and `rows, cols`. The
  points form a projected quadratic Bézier patch. This makes curved grids
  compact to describe.

Shapes accept `fill`, `stroke`, `strokeWidth`, `opacity` and `dash`.
Colors use `ink`, `muted`, `teal`, `blue`, `orange`, `purple`,
`grid`, `none` or six-digit hex colors. Coordinates are in scene units.
The renderer creates SVG elements from validated data and does not accept
HTML, scripts or external resources.

## Rendering and latency

The host receives one create call for a composed explanation. The browser
renders the scene locally and scales it to the conversation width. Dashboard
layout avoids the graph layout pass for ordered blocks. A mesh needs nine
points even when it contains many grid lines. The document can be reopened
in the workspace and copied using the existing canvas share controls.

DSH currently exposes the conversation turn-tail slot used by the plugin.
The ordered blocks live inside the canvas at that slot. Inserting a canvas
between arbitrary native assistant text tokens or updating a tool call before
its arguments are complete requires additional host support. Model generation,
tool execution and host rendering each contribute to time to first display.
