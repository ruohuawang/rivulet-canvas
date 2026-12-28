# Flow diagrams — layout, sizing, routing

Intent flow documents describe *what* the diagram means; the compiler decides geometry.

## Fields

```yaml
version: 1
title: Agent Harness                 # required, <= 512 chars
description: optional summary
theme: mist                          # mist (default) | paper | midnight | blueprint
layout:
  direction: LR                      # LR | TB | dashboard
  columns: 3                         # dashboard grid columns (1-8)
  nodeGap: 24                        # optional, 8-200
  groupGap: 48                       # optional, 8-400
groups:
  - {id: ui, label: 用户交互, parent: outer}   # parent optional (nested groups)
nodes:
  - id: input                        # required, unique
    label: 用户输入                   # required
    description: optional secondary text
    group: ui                        # optional group id
    kind: card                       # card (default) | text
    width: 180                       # optional fixed size opt-in
    height: 72
    locked: true                     # keeps manual x/y
    x: 0
    y: 0
edges:
  - {from: input, to: planner, kind: control, label: 请求}   # id optional
```

Unknown fields, duplicate ids, dangling group/node references and invalid types are rejected with a diagnostic `path` such as `/nodes/2/group`.

## Automatic sizing

- Cards are measured from label + description: title ~15px, body ~12.5px, line height 1.45, padding 14, width clamped to 144–320 CSS px.
- Long text wraps and **grows height**; fonts are never shrunk. Long unbroken Latin tokens are hard-broken; Chinese wraps naturally.
- Fixed `width`/`height` are opt-in. If fixed boxes overflow at runtime, the browser grows them once (max 3 rounds, >1px threshold) through a normal revision-guarded transaction.
- Nodes emitted by the compiler carry `style.autoSize = true` so the renderer knows it may correct them.

## Layout

- `LR` / `TB`: ELK layered layout. Default gaps: node 24, layer 64, group 48. Groups are compound boxes padded around their children (top padding reserves the header, at least 12px clearance below it). Locked nodes with `x`/`y` keep their position; overlaps produce a `LAYOUT_LOCKED_OVERLAP` warning.
- `dashboard`: controls are placed first in rows of `columns` (default 3), then views/other nodes in a grid below. Groups are ignored in dashboard mode.
- Compilation is deterministic: identical input + options (ignoring timestamps and generated document id) yields identical geometry.

## Edge routing

- The router chooses source/target sides among left/right/top/bottom (preferring right→left, then bottom→top), distributes ports when several edges share a side, and finds an orthogonal path on a Manhattan visibility graph (A*: length + bend penalty + crossing penalty).
- Unrelated nodes are obstacles expanded by 8px clearance. **Groups are never obstacles** — crossing a group boundary is allowed.
- If no legal path exists the compiler still returns a fallback elbow but emits `NO_ROUTE` warning (`routed: false`); never treat that as a verified route.
- Routes are stored on each RCP edge as `props.route = {points: [[x,y],...], sourceSide, targetSide, routed}`. Edges without `route` (manual edges, user-drawn) keep the legacy Bezier rendering; the router only ever touches auto edges.
- Z-order is preserved: edges z5 (behind nodes), nodes z10, group boxes z0.

## Dashboard example

```yaml
version: 1
title: 梯度下降实验
layout: {direction: dashboard}
controls:
  - {id: lr, type: slider, label: 学习率, min: 0.01, max: 0.5, step: 0.01, default: 0.1}
  - {id: x0, type: slider, label: 初始位置, min: -5, max: 5, step: 0.1, default: 2}
  - {id: steps, type: slider, label: 迭代次数, min: 1, max: 50, step: 1, default: 10}
compute:
  - {id: trajectory, type: recurrence, initial: x0, update: x - 2 * lr * x, iterations: steps}
views:
  - {id: curve, type: function_plot, label: f(x)=x², expression: x^2, domain: [-5, 5], overlay: trajectory}
  - {id: loss, type: line_chart, label: 损失曲线, data: trajectory, y: x^2}
  - {id: final, type: metric, label: 最终损失, value: 'last(trajectory)^2'}
```

See `references/dynamic.md` for every control/compute/view field.
