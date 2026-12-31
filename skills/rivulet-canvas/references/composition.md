# Compositional graphics (Core + Lite)

Rivulet Canvas 1.0.9 adds a **composition** language to the version 1 intent. One `composition`
block describes a whole figure declaratively (layout, repetition, anchors, connectors, colour
scales) and compiles, inside `@rcp/intent`, to an ordinary `vector_diagram` view. No dedicated
renderer branch exists for matrices, tensors or spaces: everything lowers to the same validated
`VectorScene` and is rendered by the existing `VectorDiagram` component.

Use a composition when a figure is made of repeated cells, aligned groups, anchored connectors or
generated values. Use explicit `views` with a hand-written `vector_diagram` scene only for small
one-off drawings, or the legacy `drawing` shapes (`mapping`, `weighted_flow`, `vector_diagram`)
which remain supported unchanged.

## Intent shape

```yaml
version: 1
title: 共享一阶响应基
composition:
  caption: Optional rich-markdown block placed before the figure.
  note: Optional rich-markdown block placed after the figure (use it for illustrative-data notes).
  heading: Optional heading drawn inside the figure.
  label: Accessible label of the diagram view (defaults to the document title).
  theme: paper | mist | dark          # default paper
  margin: 28
  background: true
  vars: { sources: 4, targets: 3 }     # document-level values, referenced as $name
  define: { my_component: { ... } }    # custom components, same compiler path as the stdlib
  root: { ... }                        # a single node
```

A document with `composition` must not also declare `nodes`, `views`, `drawing`, `controls`,
`compute`, etc. The compiler emits three nodes: `caption` (if present), `diagram` and `note` (if
present), stacked in a single-column dashboard.

## Node model

A **node** is an object with exactly one operation key plus optional `id`, `when` and (for `use`)
`args`:

```yaml
- id: J1                    # optional, unique within its container; used as connector anchor
  use: matrix               # the single operation key
  args: { rows: 5, cols: 6, seed: 1 }
```

Inside a container's `children`, four special entry shapes exist:

```yaml
- map: { count: $sources, as: s }   # or `map: <array|null>` with optional `count`, `as`, `index`, `value`
  body: { ... }                    # variables: $<as> (value), $i (index), $n (count)
- repeat: 3                         # shorthand for count = 3
  body: { ... }
- connect: { from: J1.bottom, to: basis.top@0.5, route: orthogonal }
- place: { ref: plane.center, to: tail, gap: 4, offset: [0, -4], child: { ... } }   # only in overlay/box
```

## Values and expressions

Any field value may be a literal, a reference or an expression:

| Form | Meaning |
|---|---|
| `42`, `"text"`, `[1, 2]` | literal |
| `$name`, `$name.field`, `$name[0]` | raw value from the lexical scope (vars → map iteration → component args/let) |
| `= expr` | evaluate a safe expression |
| `"J${i + 1}"` | interpolation inside strings (`${expr}` or `$name`) |

Expressions support `+ - * / % ^`, unary `- + !`, comparisons `== != < <= > >=`, `&& ||`, property
and index access, and the functions `min max abs floor ceil sqrt sign pow clamp round fmt str len
hash if`. `hash(seed, ...rest)` is a deterministic hash in `[0, 1)`. There is **no** `eval`,
`Function`, recursion or I/O; expressions are limited to 240 characters and 24 nesting levels, and
division/modulo by zero is an error.

## Operations (Core)

**Primitives** — all accept `at: [x, y]` (inside box/overlay), `opacity`, `rotate`:

| Op | Key fields |
|---|---|
| `rect` | `size: [w, h]` (or `width`, `height`), `radius`, `fill`, `stroke`, `strokeWidth`, `dash` |
| `ellipse` | `size: [w, h]` or `rx`, `ry`; `fill`, `stroke`, `strokeWidth`, `dash` |
| `text` | `value`, `size` (4–96), `color`, `weight` (100–900), `italic`, `font` (sans/serif/mono), `align`, `width` (wrap) |
| `math` | same as `text`, defaults to serif italic |
| `line` / `arrow` | `from: [x, y]`, `to: [x, y]`, `stroke` (or `color`), `strokeWidth` (or `width`), `arrow`, `dash` |
| `path` | `points: [[x, y], ...]`, `smooth`, `closed`, `corner`, `fill`, `stroke`, `strokeWidth`, `arrow`, `dash` |
| `space` | `size: [w, h]` — empty layout box |
| `transform` | `child`, `translate`, `scale`, `rotate`, `origin` |

**Containers** — layout children, optional `frame` (`fill`, `stroke`, `strokeWidth`, `radius`, `dash`),
`title`, `label` + `labelSide` (inside/top/bottom/left/right), `padding`, `size`, `align`, `justify`:

| Op | Layout |
|---|---|
| `row` / `column` | main-axis stack; `gap`; `align` cross-axis; `justify` start/center/end/between |
| `arrange` | `direction: row | column`, then like row/column |
| `grid` | `cols` or `rows`, `gap: number | [x, y]`; cells centred by default |
| `stack` | children offset by `offset: [dx, dy]` each step (tensor slices) |
| `overlay` / `box` | free placement with `at` and `place`; `box` requires `size` |
| `group` | framed column with padding and optional `title`; children can connect to `id.port` |
| `merge` | framed row/column used for brackets (labels on one side) |

**Composition** — `use: <component>` with `args`; `define` declares components:

```yaml
define:
  chip:
    params: [label, { name: tone, default: teal }, { name: w, default: '= $label * 2 + 10' }]
    let: { h: '= $w / 2' }
    body: { rect: { size: ['$w', '$h'], fill: '$tone' } }
```

Parameters without defaults are required; defaults and `let` bindings are resolved lazily in the
callee scope. Recursion is bounded (depth limit and at most 8 repeats of the same component).

## Anchors and connectors

Every node with an `id` exposes ports: `top`, `bottom`, `left`, `right`, `center`, four corners
(`topLeft`, `topRight`, `bottomLeft`, `bottomRight`) and `@fraction` along any side
(`row.top@0.25`). `line`/`arrow`/`path` add `start`/`end` (`tail`/`head` aliases); `transform`
recomputes ports.

A connector is a node inside a container:

```yaml
- connect:
    from: J1.bottom
    to: basis.top@0.5
    route: orthogonal        # straight | orthogonal | curve
    color: muted             # token or hex
    width: 1.6
    stroke: solid            # solid | dashed
    arrow: true              # default true
    stub: 16                 # orthogonal/curve: straight stub before turning
    radius: 12               # orthogonal corner radius
    curve: 0.3               # curve: bulge as a fraction of the distance
    label: "×₁ A"            # optional midpoint label
    labelOffset: [48, -6]
    front: false             # draw above nodes instead of behind them
```

Resolution order for `from`/`to`: the connector's own lexical scope chain (including the container
that owns it), then a path suffix, then a unique id, then the deepest scoped match. Unresolved
anchors raise `COMPOSE_ANCHOR_UNRESOLVED`; genuinely ambiguous ids raise `COMPOSE_ANCHOR_AMBIGUOUS`
with a hint to move the connector into the owning container. Connectors are emitted before node
shapes so they never cover cells, unless `front: true`.

## Colour, themes and scales

Theme tokens: `ink`, `muted`, `grid`, `teal`, `blue`, `orange`, `purple`, `card`, `paper`, `border`,
`tint`, `accent1`–`accent4`, `white`, `black`, `none`, or `#RRGGBB`. Themes: `paper` (default),
`mist`, `dark`.

Scales: `muted`, `teal`, `blue`, `warm`, `gray`, `diverging`, `spectral`. Use a scale fill for real
data:

```yaml
fill: { scale: teal, value: '$v', domain: [0, 1] }
```

`domain` defaults to `[-1, 1]`; values are clamped. Invalid scale names, non-finite values or
`max <= min` raise `COMPOSE_SCALE`.

## Standard library

All six components are written in the Core language (see `packages/intent/src/compose/stdlib.ts`)
and compile through the same engine. When a real `values` array is supplied to `matrix` (or
`matrix_relation`), its length must equal `rows * cols` and every entry must be a finite number;
otherwise the compiler raises `COMPOSE_MAP` (shape) or `COMPOSE_SCALE` (value). Omit `values` to use
fixed-seed illustrative data and say so in `note`.

| Component | Parameters (defaults) | Produces |
|---|---|---|
| `matrix` | `rows`, `cols`, `values=null`, `seed=1`, `cell=20`, `gap=3`, `radius=3`, `scale=muted`, `domain=null`, `showValues=false`, `digits=2`, `fontSize=8`, `textColor=ink`, `cellStroke=none`, `cellStrokeWidth=0`, `amplitude=1` | `grid` + `map` of coloured cells; `values` row-major real data, otherwise fixed-seed illustrative values |
| `tensor` | `slices` (list of `{rows, cols, values?, seed?, amplitude?}`), `offset=[12,-9]`, `cell=16`, `gap=3`, `radius=3`, `scale=muted`, `showValues=false`, `fontSize=7`, `amplitude=1` | `stack` of matrices |
| `vector_space` | `vectors` (`{dx, dy, label?, color?, width?, arrow?, dash?, lx?, ly?}`), `w=300`, `h=200`, `planeFill=tint`, `planeStroke=teal`, `planeDash=true`, `vectorColor=teal`, `labelColor=ink`, `labelSize=14`, `vectorWidth=2.4` | ellipse plane + anchored arrows + labels |
| `layer_stack` | `layers` (labels), `gap=26`, `width=150`, `height=34`, `radius=10`, `fill=card`, `stroke=border`, `color=muted`, `arrow=true`, `route=straight`, `fontSize=14`, `textColor=ink` | framed boxes connected top-to-bottom |
| `operator_flow` | `ops` (labels), `direction=row`, `gap=30`, `boxWidth=112`, `boxHeight=44`, `radius=12`, `fill=card`, `stroke=border`, `color=muted`, `arrow=true`, `route=straight`, `fontSize=15`, `textColor=ink`, `stub=6` | row/column of operator boxes with arrows |
| `matrix_relation` | `matrix` params + `rowGroups`, `colGroups` (list of `{label, span}`), `bracket=8`, `bracketGap=12`, `bracketColor=teal`, `labelSize=12`, `labelColor=ink` | matrix with merged bracket bars for row/column groups |

Example — the complete Jacobian Lite source (`examples/compositions/01-shared-jacobian-basis.yaml`,
55 lines, no data arrays):

```yaml
vars: { sources: 4, targets: 3, rows: 5, cols: 6, trows: 3, tcols: 5, dir: row }
root:
  column:
    gap: 70
    children:
      - arrange:
          direction: $dir
          gap: 34
          children:
            - map: { count: $sources, as: s }
              body:
                column:
                  gap: 8
                  align: center
                  children:
                    - text: { value: "J${i + 1}", size: 14, color: muted, weight: 600, align: center }
                    - id: J${i + 1}
                      use: matrix
                      args: { rows: $rows, cols: $cols, seed: "= $i + 1", cell: 16, gap: 3 }
      - group:
          id: basis
          direction: $dir
          gap: 28
          title: 共享一阶响应基
          children:
            - map: { count: $targets, as: t }
              body:
                column:
                  gap: 8
                  align: center
                  children:
                    - use: matrix
                      id: A${i + 1}
                      args: { rows: $trows, cols: $tcols, seed: "= $i + 11", cell: 16, gap: 3 }
                    - text: { value: "A${i + 1}", size: 13, color: muted, align: center }
      - map: { count: $sources, as: s }
        body:
          connect: { from: J${i + 1}.bottom, to: "basis.top@${(i + 1) / ($sources + 1)}", route: orthogonal, color: muted }
```

Changing `sources` to 3 or 5, `targets` to 2 or 4, the matrix shapes, or `dir` to `column`
re-lays out the whole figure and re-anchors every connector automatically.

## Limits, errors and determinism

- Defaults: 4000 scene elements, 3000 expanded nodes, 48 nesting/component depth, 512 items per
  `map`/`repeat`, 64 `define` entries; scene at most 4000×4000; coordinates within ±10000.
- Compilation is pure, deterministic and DOM-free: identical input produces byte-identical scenes.
  `compileMs` is reported in `CompositionStats`.
- Errors are `ComposeError` values with `code`, `path` (for example `composition/root/rect/size` or
  `/root/row/children/2/connect/to`) and an optional `hint`. Through `compileIntent` they surface as
  `IntentError` diagnostics with the same code and path.

| Code family | Meaning |
|---|---|
| `COMPOSE_UNKNOWN_OP`, `COMPOSE_UNKNOWN_FIELD`, `COMPOSE_AMBIGUOUS_NODE`, `COMPOSE_EMPTY_NODE`, `COMPOSE_FIELD`, `COMPOSE_NODE` | malformed nodes/fields |
| `COMPOSE_EXPR`, `COMPOSE_VAR`, `COMPOSE_TEMPLATE` | expression/variable errors |
| `COMPOSE_MAP`, `COMPOSE_MAP_TYPE`, `COMPOSE_PLACE_CONTEXT`, `COMPOSE_PLACE` | repetition and placement errors |
| `COMPOSE_ANCHOR`, `COMPOSE_PORT`, `COMPOSE_ANCHOR_UNRESOLVED`, `COMPOSE_ANCHOR_AMBIGUOUS` | connector/anchor errors |
| `COMPOSE_DEF`, `COMPOSE_ARGS`, `COMPOSE_UNKNOWN_ARG`, `COMPOSE_MISSING_ARG`, `COMPOSE_UNKNOWN_COMPONENT`, `COMPOSE_RECURSION`, `COMPOSE_COMPONENT_EMPTY` | component errors |
| `COMPOSE_ID`, `COMPOSE_DUPLICATE_ID` | identifier errors |
| `COMPOSE_SCALE`, `COMPOSE_COLOR` | colour/scale errors |
| `COMPOSE_LIMIT`, `COMPOSE_BOUNDS` | safety limits |

## Worked examples

| File | Demonstrates |
|---|---|
| `examples/compositions/01-shared-jacobian-basis.yaml` | `arrange` + `map` + `group` title + orthogonal connectors; auto-layout via `vars` |
| `examples/compositions/02-transformer-attention.yaml` | `matrix` reused for Q/K/V/O, `operator_flow`, `matrix_relation` with a real softmax fixture and teal scale |
| `examples/compositions/03-manifold-tangent-mapping.yaml` | `box`, smooth closed `path`, rotated dashed `ellipse`, `place` anchors, vectors, `curve` connector |
| `examples/compositions/04-tucker-decomposition.yaml` | custom `define` components (`fiber_tensor`, `labeled_matrix`), `tensor` stack, multi-target connectors with labels |
| `examples/compositions/05-autodiff-graph.yaml` | custom node components, forward row, backward gradient row, branch and merge connectors with math labels |

Rendered figures and workspace screenshots live in `docs/compositions/`; regenerate them with
`node scripts/capture-compositions.mjs` (`--workspace` also captures the standalone app) and measure
efficiency with `node scripts/benchmark-composition.mjs`.

## Notes for editors

A composition is stored on the diagram node as a versioned source with its DSL,
variable bindings, compiler version and semantic paths. The adjacent scene is a
rebuildable cache. Select the diagram in the standalone Inspector to edit declared
parameters. Bound parameters are edited through their existing controls. The
compiler re-routes connectors on each successful update. An invalid update
preserves the last valid scene and leaves the revision unchanged.

Declare bindings alongside the DSL, for example `bindings: { sources: sources }`
with a slider control named `sources` and a declared `vars.sources`. Use a select
control for direction. See `examples/compositions/06-reactive-shared-basis.yaml`.
Create the document once and reuse it for parameter changes. Choose a static
vector diagram for artwork with no planned parameter edits. Whole-document copy
retains the source. Selection copy produces a static snapshot.

Explicit node IDs are scoped by their parent path. For repeated items use
`key: $item.id` on a map to retain identity across reordering. Keys must be unique
identifiers. Without a key or explicit ID, the compiler uses position-based
segments, which can change when siblings are reordered.

Expansion is limited to 20000 work operations, 3000 nodes, 4000 scene elements,
48 structural levels and 512 items per map. Skipped items, iterations and
connectors consume work. Value resolution also limits depth, value count and text
size. Limit errors include the failing path.
