# Composing diagrams in a conversation

Rivulet Canvas 1.0.7 accepts ordered `views` or a semantic `drawing` in a version 1 intent. Use
`presentation: "inline"` on `canvas_create_intent` to show the result in the
conversation. The independent workspace remains available when the shared
bridge is running.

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
