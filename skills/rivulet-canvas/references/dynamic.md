# Dynamic dashboards — controls, compute, views

Use `layout: {direction: dashboard}`. All three sections are optional; the compiler lowers them into RCP variables, computations, bound component nodes and auto-wired layout. No coordinates, sizes or bindings are written by hand.

## controls

```yaml
controls:
  - {id: lr, type: slider, label: 学习率, min: 0.01, max: 0.5, step: 0.01, default: 0.1, unit: '', precision: 3}
```

| type | variable type | required / optional fields |
|---|---|---|
| `slider` | number | `min`, `max`, `step`, `default` (number) |
| `knob` | number | `min`, `max`, `default`; `step` optional |
| `switch` | boolean | `default` (boolean) |
| `select` | string | `options: [..]`, `default` must be one of them |
| `joystick2d` | vector2 | `default: [x, y]` |

Each control becomes one variable (`id`) and one bound node (`control.*`, binding `value` → variable; switch binds `checked`). Dragging updates values locally at 50ms P95 without touching the model or the network; only pointer release commits a transaction.

## compute

Processed in order; each output variable (`id`) is available to later compute entries and views. Control ids and compute ids share one variable namespace and must be unique.

### `recurrence`
```yaml
- id: trajectory
  type: recurrence
  initial: x0                    # number, variable name or expression
  update: x - 2 * lr * x         # `x` = previous state
  iterations: steps              # number, variable name or expression (1..1000)
```
Output: number[] of length n+1 → `[x0, x1, ..., xn]`.

### `expression`
```yaml
- id: final_loss
  type: expression
  expression: 'last(trajectory)^2'
  bind: {t: 2}                   # optional local names (numbers or expressions)
```
Output: one number. Use `bind` to evaluate a curve formula at a fixed point, e.g. `t: 2` for the 2Y yield.

### `series`
```yaml
- id: loss_points
  type: series
  source: trajectory             # an array variable (e.g. recurrence output)
  expression: x^2                # `x` = current sample
  variable: x                    # optional sample variable name
```
Output: `[{x, y}, ...]` point objects for `line_chart` data.

### `sample`
```yaml
- id: curve
  type: sample
  variable: t
  expression: beta0 + beta1*(1-exp(-t/tau))/(t/tau) + beta2*((1-exp(-t/tau))/(t/tau)-exp(-t/tau))
  domain: [0.25, 30]
  samples: 120                   # default 120, max 2048
```
Output: `[{x, y}, ...]` with `x` from `domain[0]` to `domain[1]` inclusive.

## views

| type | RCP component | fields |
|---|---|---|
| `function_plot` | `math.function2d` | `expression`, `variable` (default `x`), `domain: [a, b]`, optional `overlay` (array variable drawn as points) |
| `line_chart` | `display.line` | `data` (point array variable, or number[] source + `y` expression), `x`, `y` field names (default `x`/`y`) |
| `metric` | `display.metric` | `label`, `value` (variable name or expression), optional `unit`, `precision` |

`line_chart` with a recurrence source: `data: trajectory, y: x^2` automatically synthesizes a `series` computation producing `[{x, y}]` points and binds the chart to it. With a `sample`/`series` source, `data: curve` is bound directly.

`metric.value` that is a bare variable name binds directly; any other expression synthesizes an `expression` computation.

## Expressions

Whitelisted AST only (no `eval`, no `Function`, no property access other than vector `.x/.y`, no string indexing):

- Numbers, variables, `+ - * / % ^`, comparisons, `&& || !`, ternary `? :`, parentheses, arrays `[a, b]`.
- Functions: `sin cos tan asin acos atan atan2 sqrt abs exp ln log log10 pow floor ceil round min max clamp lerp hypot sigmoid relu vec dot length normalize range sum mean last first`.
- `x` means the previous state inside `recurrence`, and the current sample inside `plot`/`chart`/`series`/`sample`.
- Forbidden identifiers: `eval`, `Function`, `import`, `require`, `constructor`, `prototype`, `__proto__`, `window`, `globalThis`, `process`, `this`, `NaN`, `Infinity`.

Limits: iterations ≤ 1000, samples ≤ 2048, expression ≤ 8192 chars, AST ≤ 512 nodes, evaluation budget 200000 ops / 50ms. Violations fail compilation or surface explicit computation errors — they are never silently ignored. Unknown variables, duplicate ids, cycles and forbidden functions are compile-time errors with a `path` (e.g. `/compute/1/expression`).

## Example: gradient descent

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

Check: `lr=0.1, x0=2, steps=1` → `trajectory = [2, 1.6]`, final loss `= 2.56`.

## Example: Nelson-Siegel yield curve

```yaml
version: 1
title: Nelson-Siegel 收益率曲线
layout: {direction: dashboard}
controls:
  - {id: beta0, type: slider, label: 水平 β₀, min: 0, max: 6, step: 0.05, default: 3.5}
  - {id: beta1, type: slider, label: 斜率 β₁, min: -4, max: 4, step: 0.05, default: -2}
  - {id: beta2, type: slider, label: 曲率 β₂, min: -4, max: 4, step: 0.05, default: -1}
  - {id: tau, type: slider, label: 衰减 τ, min: 0.2, max: 5, step: 0.05, default: 1.5}
compute:
  - id: curve
    type: sample
    variable: t
    expression: beta0 + beta1*(1-exp(-t/tau))/(t/tau) + beta2*((1-exp(-t/tau))/(t/tau)-exp(-t/tau))
    domain: [0.25, 30]
    samples: 120
  - {id: y2, type: expression, bind: {t: 2}, expression: 'beta0 + beta1*(1-exp(-t/tau))/(t/tau) + beta2*((1-exp(-t/tau))/(t/tau)-exp(-t/tau))'}
  - {id: y10, type: expression, bind: {t: 10}, expression: 'beta0 + beta1*(1-exp(-t/tau))/(t/tau) + beta2*((1-exp(-t/tau))/(t/tau)-exp(-t/tau))'}
  - {id: spread, type: expression, expression: 'y10 - y2'}
views:
  - {id: ns_curve, type: line_chart, label: 收益率曲线, data: curve, x: x, y: y}
  - {id: two_year, type: metric, label: 2Y 收益率, value: y2, precision: 3, unit: '%'}
  - {id: ten_year, type: metric, label: 10Y 收益率, value: y10, precision: 3, unit: '%'}
  - {id: term_spread, type: metric, label: 10Y-2Y 期限利差, value: spread, precision: 3, unit: '%'}
```

Requires `tau > 0`, `t > 0`; keep control `min` above 0. If a requested capability cannot be expressed by the existing components, the compiler returns an explicit diagnostic instead of faking it with a static image.
