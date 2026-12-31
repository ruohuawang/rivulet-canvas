# Component catalog (generated)

Generated from `packages/components/src/registry.ts` by `node scripts/generate-skill-assets.mjs`. Total: **39**.

Every `type` below is a real registered component. Do not invent component types or arbitrary JS.
Ports are declared `in`/`out`; variable bindings use `node.bindings[<prop>] = "<variableName>"`;
declarative computations live in `document.computations` (`math.expression` with safe AST).

## Summary

| Type | Category | Label | Editable fields | Capabilities |
|---|---|---|---|---|
| `3d.axes` | 3d | 3D axes | `label`, `extent` | selectable, resizable, connectable, editable, lazy, needsWebGL |
| `3d.points` | 3d | Point cloud | `label`, `count` | selectable, resizable, connectable, editable, lazy, needsWebGL |
| `3d.surface` | 3d | Parametric surface | `label`, `resolution` | selectable, resizable, connectable, editable, lazy, needsWebGL |
| `control.joystick2d` | control | 2D Joystick | `label`, `value` | selectable, resizable, connectable, editable |
| `control.knob` | control | Knob | `label`, `value` | selectable, resizable, connectable, editable |
| `control.point` | control | Draggable point | `color` | selectable, resizable, connectable, editable |
| `control.select` | control | Select | `label`, `value` | selectable, resizable, connectable, editable |
| `control.slider` | control | Slider | `label`, `value`, `min`, `max`, `step`, `unit` | selectable, resizable, connectable, editable |
| `control.switch` | control | Switch | `label`, `checked` | selectable, resizable, connectable, editable |
| `diagram.vector` | primitive | Vector diagram | `label`, `scene` | selectable, resizable, connectable, editable |
| `display.bar` | chart | Bar chart | `label`, `color` | selectable, resizable, connectable, editable, lazy |
| `display.heatmap` | chart | Heatmap | `label`, `rows`, `cols` | selectable, resizable, connectable, editable |
| `display.line` | chart | Line chart | `label`, `unit` | selectable, resizable, connectable, editable, lazy |
| `display.metric` | chart | Metric | `label`, `precision`, `unit` | selectable, resizable, connectable, editable |
| `display.scatter` | chart | Scatter plot | `label`, `color` | selectable, resizable, connectable, editable, lazy |
| `math.function2d` | math | 2D Function | `label`, `expression`, `xMin`, `xMax`, `overlay` | selectable, resizable, connectable, editable, lazy |
| `math.gradient` | math | Gradient descent f(x)=x² | `label`, `steps` | selectable, resizable, connectable, editable, lazy |
| `math.matrix` | math | Matrix | `label`, `values` | selectable, resizable, connectable, editable |
| `math.vector` | math | Vector | `label`, `components` | selectable, resizable, connectable, editable |
| `nn.activation` | nn | Activation heatmap | `label` | selectable, resizable, connectable, editable |
| `nn.attention` | nn | Attention head | `label`, `heads` | selectable, resizable, connectable, editable |
| `nn.layer` | nn | Layer / head graph | `label`, `units`, `note` | selectable, resizable, connectable, editable |
| `primitive.arrow` | primitive | Arrow | `color` | selectable, resizable, rotatable, connectable, editable |
| `primitive.ellipse` | primitive | Ellipse | `label`, `color` | selectable, resizable, rotatable, connectable, editable |
| `primitive.frame` | primitive | Frame | `label`, `background`, `preset`, `clip` | selectable, resizable, connectable, editable |
| `primitive.group` | primitive | Group | `label` | selectable, resizable, connectable, editable |
| `primitive.image` | primitive | Image | `label`, `src` | selectable, resizable, rotatable, connectable, editable |
| `primitive.rect` | primitive | Rectangle | `label`, `description`, `fill`, `stroke` | selectable, resizable, rotatable, connectable, editable |
| `primitive.stroke` | primitive | Ink stroke | `color`, `size` | selectable, resizable, rotatable, connectable, editable |
| `primitive.text` | text | Text | `text`, `fontSize` | selectable, resizable, rotatable, connectable, editable |
| `rich.code` | text | Code | `code`, `language` | selectable, resizable, rotatable, connectable, editable |
| `rich.document` | text | Document block | `title`, `blocks` | selectable, resizable, rotatable, connectable, editable |
| `rich.latex` | text | LaTeX | `tex` | selectable, resizable, rotatable, connectable, editable |
| `rich.markdown` | text | Markdown | `markdown` | selectable, resizable, rotatable, connectable, editable |
| `rich.table` | text | Table | `columns`, `rows`, `unit`, `linked` | selectable, resizable, rotatable, connectable, editable |
| `sim.particles` | simulation | Particle demo | `label`, `count`, `seed` | selectable, resizable, connectable, editable |
| `sim.pendulum` | simulation | Pendulum | `label` | selectable, resizable, connectable, editable |
| `sim.timeline` | simulation | Timeline / playback | `label`, `duration` | selectable, resizable, connectable, editable |
| `workflow.node` | workflow | Local pure computation | `label`, `expression` | selectable, resizable, connectable, editable |

## Details

### `3d.axes` — 3D axes

- Category: 3d · default size 320×240 · version 1
- Ports: `out` (out, any), `in` (in, any)
- Editable fields: `label` (Label, text), `extent` (Extent, number)
- Props schema: `{"type":"object","additionalProperties":false,"properties":{"label":{"type":"string","maxLength":512},"extent":{"type":"number"}}}`
- Default props: `{"label":"Axes","extent":2}`
- Variable binding: set `bindings.<prop>` to a declared variable in `document.variables`; computed values come from `document.computations`.
- Example node: `{"id":"example","type":"3d.axes","componentVersion":1,"parentId":null,"transform":{"x":40,"y":40,"width":320,"height":240,"rotation":0},"z":1,"locked":false,"hidden":false,"props":{"label":"Axes","extent":2},"style":{},"bindings":{},"sourceIds":[]}`
- Limitations: no arbitrary JavaScript; external images/remote data are not auto-fetched; lazy components: yes.

### `3d.points` — Point cloud

- Category: 3d · default size 360×260 · version 1
- Ports: `out` (out, any), `in` (in, any)
- Editable fields: `label` (Label, text), `count` (Points, number)
- Props schema: `{"type":"object","additionalProperties":false,"properties":{"label":{"type":"string","maxLength":512},"count":{"type":"number"},"seed":{"type":"number"}}}`
- Default props: `{"label":"Point cloud","count":240,"seed":7}`
- Variable binding: set `bindings.<prop>` to a declared variable in `document.variables`; computed values come from `document.computations`.
- Example node: `{"id":"example","type":"3d.points","componentVersion":1,"parentId":null,"transform":{"x":40,"y":40,"width":360,"height":260,"rotation":0},"z":1,"locked":false,"hidden":false,"props":{"label":"Point cloud","count":240,"seed":7},"style":{},"bindings":{},"sourceIds":[]}`
- Limitations: no arbitrary JavaScript; external images/remote data are not auto-fetched; lazy components: yes.

### `3d.surface` — Parametric surface

- Category: 3d · default size 460×320 · version 1
- Ports: `out` (out, any), `in` (in, any)
- Editable fields: `label` (Label, text), `resolution` (Resolution, number)
- Props schema: `{"type":"object","additionalProperties":false,"properties":{"label":{"type":"string","maxLength":512},"freqVar":{"type":"string"},"ampVar":{"type":"string"},"resolution":{"type":"number"}}}`
- Default props: `{"label":"Parametric surface","freqVar":"freq","ampVar":"amplitude","resolution":40}`
- Variable binding: set `bindings.<prop>` to a declared variable in `document.variables`; computed values come from `document.computations`.
- Example node: `{"id":"example","type":"3d.surface","componentVersion":1,"parentId":null,"transform":{"x":40,"y":40,"width":460,"height":320,"rotation":0},"z":1,"locked":false,"hidden":false,"props":{"label":"Parametric surface","freqVar":"freq","ampVar":"amplitude","resolution":40},"style":{},"bindings":{},"sourceIds":[]}`
- Limitations: no arbitrary JavaScript; external images/remote data are not auto-fetched; lazy components: yes.

### `control.joystick2d` — 2D Joystick

- Category: control · default size 180×180 · version 1
- Ports: `out` (out, any), `in` (in, any)
- Editable fields: `label` (Label, text), `value` (Vector [x, y], json)
- Props schema: `{"type":"object","additionalProperties":false,"properties":{"label":{"type":"string","maxLength":512},"value":{"type":"array","items":{"type":"number"},"minItems":2,"maxItems":2},"radius":{"type":"number"}}}`
- Default props: `{"label":"Initial conditions","value":[0.6,0],"radius":54}`
- Variable binding: set `bindings.<prop>` to a declared variable in `document.variables`; computed values come from `document.computations`.
- Example node: `{"id":"example","type":"control.joystick2d","componentVersion":1,"parentId":null,"transform":{"x":40,"y":40,"width":180,"height":180,"rotation":0},"z":1,"locked":false,"hidden":false,"props":{"label":"Initial conditions","value":[0.6,0],"radius":54},"style":{},"bindings":{},"sourceIds":[]}`
- Limitations: no arbitrary JavaScript; external images/remote data are not auto-fetched; lazy components: no.

### `control.knob` — Knob

- Category: control · default size 130×150 · version 1
- Ports: `out` (out, any), `in` (in, any)
- Editable fields: `label` (Label, text), `value` (Value, number)
- Props schema: `{"type":"object","additionalProperties":false,"properties":{"label":{"type":"string","maxLength":512},"min":{"type":"number"},"max":{"type":"number"},"value":{"type":"number"},"unit":{"type":"string"}}}`
- Default props: `{"label":"Knob","min":0,"max":1,"value":0.5}`
- Variable binding: set `bindings.<prop>` to a declared variable in `document.variables`; computed values come from `document.computations`.
- Example node: `{"id":"example","type":"control.knob","componentVersion":1,"parentId":null,"transform":{"x":40,"y":40,"width":130,"height":150,"rotation":0},"z":1,"locked":false,"hidden":false,"props":{"label":"Knob","min":0,"max":1,"value":0.5},"style":{},"bindings":{},"sourceIds":[]}`
- Limitations: no arbitrary JavaScript; external images/remote data are not auto-fetched; lazy components: no.

### `control.point` — Draggable point

- Category: control · default size 48×48 · version 1
- Ports: `out` (out, any), `in` (in, any)
- Editable fields: `color` (Color, color)
- Props schema: `{"type":"object","additionalProperties":false,"properties":{"label":{"type":"string","maxLength":512},"value":{"type":"array","items":{"type":"number"},"minItems":2,"maxItems":2},"color":{"type":"string"}}}`
- Default props: `{"label":"Point","value":[0,0],"color":"var(--rc-annotation)"}`
- Variable binding: set `bindings.<prop>` to a declared variable in `document.variables`; computed values come from `document.computations`.
- Example node: `{"id":"example","type":"control.point","componentVersion":1,"parentId":null,"transform":{"x":40,"y":40,"width":48,"height":48,"rotation":0},"z":1,"locked":false,"hidden":false,"props":{"label":"Point","value":[0,0],"color":"var(--rc-annotation)"},"style":{},"bindings":{},"sourceIds":[]}`
- Limitations: no arbitrary JavaScript; external images/remote data are not auto-fetched; lazy components: no.

### `control.select` — Select

- Category: control · default size 200×80 · version 1
- Ports: `out` (out, any), `in` (in, any)
- Editable fields: `label` (Label, text), `value` (Value, select)
- Props schema: `{"type":"object","additionalProperties":false,"properties":{"label":{"type":"string","maxLength":512},"options":{"type":"array","items":{"type":"string"}},"value":{"type":"string"}}}`
- Default props: `{"label":"Select","options":["A","B"],"value":"A"}`
- Variable binding: set `bindings.<prop>` to a declared variable in `document.variables`; computed values come from `document.computations`.
- Example node: `{"id":"example","type":"control.select","componentVersion":1,"parentId":null,"transform":{"x":40,"y":40,"width":200,"height":80,"rotation":0},"z":1,"locked":false,"hidden":false,"props":{"label":"Select","options":["A","B"],"value":"A"},"style":{},"bindings":{},"sourceIds":[]}`
- Limitations: no arbitrary JavaScript; external images/remote data are not auto-fetched; lazy components: no.

### `control.slider` — Slider

- Category: control · default size 240×100 · version 1
- Ports: `out` (out, any), `in` (in, any)
- Editable fields: `label` (Label, text), `value` (Value, number), `min` (Min, number), `max` (Max, number), `step` (Step, number), `unit` (Unit, text)
- Props schema: `{"type":"object","additionalProperties":false,"properties":{"label":{"type":"string","maxLength":512},"min":{"type":"number"},"max":{"type":"number"},"step":{"type":"number"},"value":{"type":"number"},"unit":{"type":"string"},"precision":{"type":"number"}}}`
- Default props: `{"label":"Parameter","min":0,"max":1,"step":0.01,"value":0.2,"precision":3}`
- Variable binding: set `bindings.<prop>` to a declared variable in `document.variables`; computed values come from `document.computations`.
- Example node: `{"id":"example","type":"control.slider","componentVersion":1,"parentId":null,"transform":{"x":40,"y":40,"width":240,"height":100,"rotation":0},"z":1,"locked":false,"hidden":false,"props":{"label":"Parameter","min":0,"max":1,"step":0.01,"value":0.2,"precision":3},"style":{},"bindings":{},"sourceIds":[]}`
- Limitations: no arbitrary JavaScript; external images/remote data are not auto-fetched; lazy components: no.

### `control.switch` — Switch

- Category: control · default size 180×72 · version 1
- Ports: `out` (out, any), `in` (in, any)
- Editable fields: `label` (Label, text), `checked` (Checked, boolean)
- Props schema: `{"type":"object","additionalProperties":false,"properties":{"label":{"type":"string","maxLength":512},"checked":{"type":"boolean"},"onLabel":{"type":"string"},"offLabel":{"type":"string"}}}`
- Default props: `{"label":"Toggle","checked":false,"onLabel":"On","offLabel":"Off"}`
- Variable binding: set `bindings.<prop>` to a declared variable in `document.variables`; computed values come from `document.computations`.
- Example node: `{"id":"example","type":"control.switch","componentVersion":1,"parentId":null,"transform":{"x":40,"y":40,"width":180,"height":72,"rotation":0},"z":1,"locked":false,"hidden":false,"props":{"label":"Toggle","checked":false,"onLabel":"On","offLabel":"Off"},"style":{},"bindings":{},"sourceIds":[]}`
- Limitations: no arbitrary JavaScript; external images/remote data are not auto-fetched; lazy components: no.

### `diagram.vector` — Vector diagram

- Category: primitive · default size 720×420 · version 1
- Ports: `out` (out, any), `in` (in, any)
- Editable fields: `label` (Label, text), `scene` (Vector scene (JSON), json)
- Props schema: `{"type":"object","additionalProperties":false,"properties":{"label":{"type":"string","maxLength":512},"scene":{"type":"object","additionalProperties":false,"required":["width","height","elements"],"properties":{"width":{"type":"number","minimum":40,"maximum":4000},"height":{"type":"number","minimum":40,"maximum":4000},"elements":{"type":"array","maxItems":4000,"items":{"oneOf":[{"type":"object","additionalProperties":false,"properties":{"type":{"const":"path"},"fill":{"type":"string","pattern":"^(ink|muted|teal|blue|orange|purple|grid|none|#[0-9a-fA-F]{6})$"},"stroke":{"type":"string","pattern":"^(ink|muted|teal|blue|orange|purple|grid|none|#[0-9a-fA-F]{6})$"},"strokeWidth":{"type":"number","minimum":0,"maximum":20},"opacity":{"type":"number","minimum":0,"maximum":1},"dash":{"type":"boolean"},"arrow":{"type":"boolean"},"rotation":{"type":"number","minimum":-360,"maximum":360},"d":{"type":"string","minLength":2,"maxLength":8192,"pattern":"^[Mm][MmLlHhVvCcSsQqTtAaZz0-9+.,\\s-]+$"}},"required":["type","d"]},{"type":"object","additionalProperties":false,"properties":{"type":{"const":"line"},"fill":{"type":"string","pattern":"^(ink|muted|teal|blue|orange|purple|grid|none|#[0-9a-fA-F]{6})$"},"stroke":{"type":"string","pattern":"^(ink|muted|teal|blue|orange|purple|grid|none|#[0-9a-fA-F]{6})$"},"strokeWidth":{"type":"number","minimum":0,"maximum":20},"opacity":{"type":"number","minimum":0,"maximum":1},"dash":{"type":"boolean"},"arrow":{"type":"boolean"},"rotation":{"type":"number","minimum":-360,"maximum":360},"x1":{"type":"number","minimum":-10000,"maximum":10000},"y1":{"type":"number","minimum":-10000,"maximum":10000},"x2":{"type":"number","minimum":-10000,"maximum":10000},"y2":{"type":"number","minimum":-10000,"maximum":10000},"weightIndex":{"type":"integer","minimum":0,"maximum":199}},"required":["type","x1","y1","x2","y2"]},{"type":"object","additionalProperties":false,"properties":{"type":{"const":"rect"},"fill":{"type":"string","pattern":"^(ink|muted|teal|blue|orange|purple|grid|none|#[0-9a-fA-F]{6})$"},"stroke":{"type":"string","pattern":"^(ink|muted|teal|blue|orange|purple|grid|none|#[0-9a-fA-F]{6})$"},"strokeWidth":{"type":"number","minimum":0,"maximum":20},"opacity":{"type":"number","minimum":0,"maximum":1},"dash":{"type":"boolean"},"arrow":{"type":"boolean"},"rotation":{"type":"number","minimum":-360,"maximum":360},"x":{"type":"number","minimum":-10000,"maximum":10000},"y":{"type":"number","minimum":-10000,"maximum":10000},"width":{"type":"number","minimum":0,"maximum":10000},"height":{"type":"number","minimum":0,"maximum":10000},"radius":{"type":"number","minimum":0,"maximum":1000}},"required":["type","x","y","width","height"]},{"type":"object","additionalProperties":false,"properties":{"type":{"const":"ellipse"},"fill":{"type":"string","pattern":"^(ink|muted|teal|blue|orange|purple|grid|none|#[0-9a-fA-F]{6})$"},"stroke":{"type":"string","pattern":"^(ink|muted|teal|blue|orange|purple|grid|none|#[0-9a-fA-F]{6})$"},"strokeWidth":{"type":"number","minimum":0,"maximum":20},"opacity":{"type":"number","minimum":0,"maximum":1},"dash":{"type":"boolean"},"arrow":{"type":"boolean"},"rotation":{"type":"number","minimum":-360,"maximum":360},"cx":{"type":"number","minimum":-10000,"maximum":10000},"cy":{"type":"number","minimum":-10000,"maximum":10000},"rx":{"type":"number","minimum":0,"maximum":10000},"ry":{"type":"number","minimum":0,"maximum":10000}},"required":["type","cx","cy","rx","ry"]},{"type":"object","additionalProperties":false,"properties":{"type":{"const":"mesh"},"fill":{"type":"string","pattern":"^(ink|muted|teal|blue|orange|purple|grid|none|#[0-9a-fA-F]{6})$"},"stroke":{"type":"string","pattern":"^(ink|muted|teal|blue|orange|purple|grid|none|#[0-9a-fA-F]{6})$"},"strokeWidth":{"type":"number","minimum":0,"maximum":20},"opacity":{"type":"number","minimum":0,"maximum":1},"dash":{"type":"boolean"},"arrow":{"type":"boolean"},"rotation":{"type":"number","minimum":-360,"maximum":360},"points":{"type":"array","items":{"type":"array","items":{"type":"number","minimum":-10000,"maximum":10000},"minItems":2,"maxItems":2},"minItems":9,"maxItems":9},"rows":{"type":"integer","minimum":1,"maximum":30},"cols":{"type":"integer","minimum":1,"maximum":30}},"required":["type","points","rows","cols"]},{"type":"object","additionalProperties":false,"properties":{"type":{"const":"text"},"fill":{"type":"string","pattern":"^(ink|muted|teal|blue|orange|purple|grid|none|#[0-9a-fA-F]{6})$"},"stroke":{"type":"string","pattern":"^(ink|muted|teal|blue|orange|purple|grid|none|#[0-9a-fA-F]{6})$"},"strokeWidth":{"type":"number","minimum":0,"maximum":20},"opacity":{"type":"number","minimum":0,"maximum":1},"dash":{"type":"boolean"},"arrow":{"type":"boolean"},"rotation":{"type":"number","minimum":-360,"maximum":360},"x":{"type":"number","minimum":-10000,"maximum":10000},"y":{"type":"number","minimum":-10000,"maximum":10000},"text":{"type":"string","maxLength":500},"fontSize":{"type":"number","minimum":8,"maximum":96},"anchor":{"enum":["start","middle","end"]},"weight":{"type":"number","minimum":100,"maximum":900},"italic":{"type":"boolean"},"font":{"enum":["sans","serif","mono"]}},"required":["type","x","y","text"]}]}}}},"compositionSource":{"type":"object","additionalProperties":false,"required":["version","compilerVersion","dsl","bindings","semanticIds"],"properties":{"version":{"const":1},"compilerVersion":{"const":"1.1.0"},"dsl":{"type":"object","additionalProperties":false,"anyOf":[{"required":["root"]},{"required":["body"]}],"properties":{"root":{"type":"object"},"body":{"type":"object"},"define":{"type":"object"},"vars":{"type":"object"},"connects":{"type":"array","items":{"type":"object"},"maxItems":4000},"overrides":{"type":"object","maxProperties":3000,"additionalProperties":{"type":"object","additionalProperties":false,"properties":{"rows":{"type":"integer","minimum":1,"maximum":16},"cols":{"type":"integer","minimum":1,"maximum":16},"scale":{"type":"string","maxLength":32}}}},"theme":{"enum":["paper","mist","dark"]},"heading":{"type":"string","maxLength":16384},"margin":{"type":"number","minimum":0},"background":{"type":"boolean"},"caption":{"type":"string","maxLength":16384},"note":{"type":"string","maxLength":16384},"label":{"type":"string","maxLength":16384},"description":{"type":"string","maxLength":16384}}},"bindings":{"type":"object","maxProperties":64,"propertyNames":{"pattern":"^[A-Za-z_][A-Za-z0-9_]*$"},"additionalProperties":{"type":"string","pattern":"^[A-Za-z0-9_-]{1,128}$"}},"semanticIds":{"type":"object","maxProperties":3000,"additionalProperties":{"type":"string","maxLength":2048}}}}}}`
- Default props: `{"label":"Vector diagram","scene":{"width":720,"height":420,"elements":[]}}`
- Variable binding: set `bindings.<prop>` to a declared variable in `document.variables`; computed values come from `document.computations`.
- Example node: `{"id":"example","type":"diagram.vector","componentVersion":1,"parentId":null,"transform":{"x":40,"y":40,"width":720,"height":420,"rotation":0},"z":1,"locked":false,"hidden":false,"props":{"label":"Vector diagram","scene":{"width":720,"height":420,"elements":[]}},"style":{},"bindings":{},"sourceIds":[]}`
- Limitations: no arbitrary JavaScript; external images/remote data are not auto-fetched; lazy components: no.

### `display.bar` — Bar chart

- Category: chart · default size 340×220 · version 1
- Ports: `out` (out, any), `in` (in, any)
- Editable fields: `label` (Label, text), `color` (Color, color)
- Props schema: `{"type":"object","additionalProperties":false,"properties":{"label":{"type":"string","maxLength":512},"categoryLabels":{"type":"array","items":{"type":"string"}},"x":{"type":"string"},"y":{"type":"string"},"data":{"type":"array","items":{"type":"object"}},"color":{"type":"string"}}}`
- Default props: `{"label":"Bar chart","x":"category","y":"value","color":"var(--rc-organic)","data":[]}`
- Variable binding: set `bindings.<prop>` to a declared variable in `document.variables`; computed values come from `document.computations`.
- Example node: `{"id":"example","type":"display.bar","componentVersion":1,"parentId":null,"transform":{"x":40,"y":40,"width":340,"height":220,"rotation":0},"z":1,"locked":false,"hidden":false,"props":{"label":"Bar chart","x":"category","y":"value","color":"var(--rc-organic)","data":[]},"style":{},"bindings":{},"sourceIds":[]}`
- Limitations: no arbitrary JavaScript; external images/remote data are not auto-fetched; lazy components: yes.

### `display.heatmap` — Heatmap

- Category: chart · default size 320×220 · version 1
- Ports: `out` (out, any), `in` (in, any)
- Editable fields: `label` (Label, text), `rows` (Rows, number), `cols` (Cols, number)
- Props schema: `{"type":"object","additionalProperties":false,"properties":{"label":{"type":"string","maxLength":512},"rows":{"type":"number"},"cols":{"type":"number"},"values":{"type":"array","items":{"type":"number"}},"title":{"type":"string"}}}`
- Default props: `{"label":"Activation heatmap","rows":4,"cols":8,"values":[]}`
- Variable binding: set `bindings.<prop>` to a declared variable in `document.variables`; computed values come from `document.computations`.
- Example node: `{"id":"example","type":"display.heatmap","componentVersion":1,"parentId":null,"transform":{"x":40,"y":40,"width":320,"height":220,"rotation":0},"z":1,"locked":false,"hidden":false,"props":{"label":"Activation heatmap","rows":4,"cols":8,"values":[]},"style":{},"bindings":{},"sourceIds":[]}`
- Limitations: no arbitrary JavaScript; external images/remote data are not auto-fetched; lazy components: no.

### `display.line` — Line chart

- Category: chart · default size 380×240 · version 1
- Ports: `out` (out, any), `in` (in, any)
- Editable fields: `label` (Label, text), `unit` (Unit, text)
- Props schema: `{"type":"object","additionalProperties":false,"properties":{"label":{"type":"string","maxLength":512},"categoryLabels":{"type":"array","items":{"type":"string"}},"x":{"type":"string"},"y":{"type":"string"},"unit":{"type":"string"},"data":{"type":"array","items":{"type":"object"}},"color":{"type":"string"},"xDomain":{"type":"array","items":{"type":"number"},"minItems":2,"maxItems":2},"yDomain":{"type":"array","items":{"type":"number"},"minItems":2,"maxItems":2},"seriesField":{"type":"string"}}}`
- Default props: `{"label":"Line chart","x":"x","y":"y","unit":"","color":"var(--rc-organic)","data":[]}`
- Variable binding: set `bindings.<prop>` to a declared variable in `document.variables`; computed values come from `document.computations`.
- Example node: `{"id":"example","type":"display.line","componentVersion":1,"parentId":null,"transform":{"x":40,"y":40,"width":380,"height":240,"rotation":0},"z":1,"locked":false,"hidden":false,"props":{"label":"Line chart","x":"x","y":"y","unit":"","color":"var(--rc-organic)","data":[]},"style":{},"bindings":{},"sourceIds":[]}`
- Limitations: no arbitrary JavaScript; external images/remote data are not auto-fetched; lazy components: yes.

### `display.metric` — Metric

- Category: chart · default size 240×100 · version 1
- Ports: `out` (out, any), `in` (in, any)
- Editable fields: `label` (Label, text), `precision` (Precision, number), `unit` (Unit, text)
- Props schema: `{"type":"object","additionalProperties":false,"properties":{"label":{"type":"string","maxLength":512},"value":{"type":["number","string","boolean"]},"unit":{"type":"string"},"precision":{"type":"number"},"delta":{"type":"string"},"sourceNote":{"type":"string"}}}`
- Default props: `{"label":"Metric","value":0,"precision":6}`
- Variable binding: set `bindings.<prop>` to a declared variable in `document.variables`; computed values come from `document.computations`.
- Example node: `{"id":"example","type":"display.metric","componentVersion":1,"parentId":null,"transform":{"x":40,"y":40,"width":240,"height":100,"rotation":0},"z":1,"locked":false,"hidden":false,"props":{"label":"Metric","value":0,"precision":6},"style":{},"bindings":{},"sourceIds":[]}`
- Limitations: no arbitrary JavaScript; external images/remote data are not auto-fetched; lazy components: no.

### `display.scatter` — Scatter plot

- Category: chart · default size 340×240 · version 1
- Ports: `out` (out, any), `in` (in, any)
- Editable fields: `label` (Label, text), `color` (Color, color)
- Props schema: `{"type":"object","additionalProperties":false,"properties":{"label":{"type":"string","maxLength":512},"x":{"type":"string"},"y":{"type":"string"},"data":{"type":"array","items":{"type":"object"}},"color":{"type":"string"},"size":{"type":"number"}}}`
- Default props: `{"label":"Scatter","x":"x","y":"y","color":"var(--rc-agent)","size":48,"data":[]}`
- Variable binding: set `bindings.<prop>` to a declared variable in `document.variables`; computed values come from `document.computations`.
- Example node: `{"id":"example","type":"display.scatter","componentVersion":1,"parentId":null,"transform":{"x":40,"y":40,"width":340,"height":240,"rotation":0},"z":1,"locked":false,"hidden":false,"props":{"label":"Scatter","x":"x","y":"y","color":"var(--rc-agent)","size":48,"data":[]},"style":{},"bindings":{},"sourceIds":[]}`
- Limitations: no arbitrary JavaScript; external images/remote data are not auto-fetched; lazy components: yes.

### `math.function2d` — 2D Function

- Category: math · default size 380×260 · version 1
- Ports: `out` (out, any), `in` (in, any)
- Editable fields: `label` (Label, text), `expression` (Expression (safe AST), text), `xMin` (x min, number), `xMax` (x max, number), `overlay` (Overlay variable (e.g. trajectory), text)
- Props schema: `{"type":"object","additionalProperties":false,"properties":{"label":{"type":"string","maxLength":512},"expression":{"type":"string"},"variable":{"type":"string"},"xMin":{"type":"number"},"xMax":{"type":"number"},"unit":{"type":"string"},"overlay":{"type":"string"}}}`
- Default props: `{"label":"f(x)","expression":"x^2","variable":"x","xMin":-3,"xMax":3}`
- Variable binding: set `bindings.<prop>` to a declared variable in `document.variables`; computed values come from `document.computations`.
- Example node: `{"id":"example","type":"math.function2d","componentVersion":1,"parentId":null,"transform":{"x":40,"y":40,"width":380,"height":260,"rotation":0},"z":1,"locked":false,"hidden":false,"props":{"label":"f(x)","expression":"x^2","variable":"x","xMin":-3,"xMax":3},"style":{},"bindings":{},"sourceIds":[]}`
- Limitations: no arbitrary JavaScript; external images/remote data are not auto-fetched; lazy components: yes.

### `math.gradient` — Gradient descent f(x)=x²

- Category: math · default size 460×300 · version 1
- Ports: `out` (out, any), `in` (in, any)
- Editable fields: `label` (Label, text), `steps` (Steps, number)
- Props schema: `{"type":"object","additionalProperties":false,"properties":{"label":{"type":"string","maxLength":512},"etaVar":{"type":"string"},"x0Var":{"type":"string"},"steps":{"type":"number"},"stepVar":{"type":"string"}}}`
- Default props: `{"label":"Gradient descent trajectory","etaVar":"eta","x0Var":"x0","steps":20,"stepVar":"stepIndex"}`
- Variable binding: set `bindings.<prop>` to a declared variable in `document.variables`; computed values come from `document.computations`.
- Example node: `{"id":"example","type":"math.gradient","componentVersion":1,"parentId":null,"transform":{"x":40,"y":40,"width":460,"height":300,"rotation":0},"z":1,"locked":false,"hidden":false,"props":{"label":"Gradient descent trajectory","etaVar":"eta","x0Var":"x0","steps":20,"stepVar":"stepIndex"},"style":{},"bindings":{},"sourceIds":[]}`
- Limitations: no arbitrary JavaScript; external images/remote data are not auto-fetched; lazy components: yes.

### `math.matrix` — Matrix

- Category: math · default size 240×160 · version 1
- Ports: `out` (out, any), `in` (in, any)
- Editable fields: `label` (Label, text), `values` (Values (JSON), json)
- Props schema: `{"type":"object","additionalProperties":false,"properties":{"label":{"type":"string","maxLength":512},"rows":{"type":"number"},"cols":{"type":"number"},"values":{"type":"array","items":{"type":"number"}}}}`
- Default props: `{"label":"Matrix","rows":2,"cols":2,"values":[1,0,0,1]}`
- Variable binding: set `bindings.<prop>` to a declared variable in `document.variables`; computed values come from `document.computations`.
- Example node: `{"id":"example","type":"math.matrix","componentVersion":1,"parentId":null,"transform":{"x":40,"y":40,"width":240,"height":160,"rotation":0},"z":1,"locked":false,"hidden":false,"props":{"label":"Matrix","rows":2,"cols":2,"values":[1,0,0,1]},"style":{},"bindings":{},"sourceIds":[]}`
- Limitations: no arbitrary JavaScript; external images/remote data are not auto-fetched; lazy components: no.

### `math.vector` — Vector

- Category: math · default size 200×120 · version 1
- Ports: `out` (out, any), `in` (in, any)
- Editable fields: `label` (Label, text), `components` (Components (JSON), json)
- Props schema: `{"type":"object","additionalProperties":false,"properties":{"label":{"type":"string","maxLength":512},"components":{"type":"array","items":{"type":"number"}}}}`
- Default props: `{"label":"Vector","components":[0.6,0.8]}`
- Variable binding: set `bindings.<prop>` to a declared variable in `document.variables`; computed values come from `document.computations`.
- Example node: `{"id":"example","type":"math.vector","componentVersion":1,"parentId":null,"transform":{"x":40,"y":40,"width":200,"height":120,"rotation":0},"z":1,"locked":false,"hidden":false,"props":{"label":"Vector","components":[0.6,0.8]},"style":{},"bindings":{},"sourceIds":[]}`
- Limitations: no arbitrary JavaScript; external images/remote data are not auto-fetched; lazy components: no.

### `nn.activation` — Activation heatmap

- Category: nn · default size 260×160 · version 1
- Ports: `out` (out, any), `in` (in, any)
- Editable fields: `label` (Label, text)
- Props schema: `{"type":"object","additionalProperties":false,"properties":{"label":{"type":"string","maxLength":512},"rows":{"type":"number"},"cols":{"type":"number"},"values":{"type":"array","items":{"type":"number"}},"illustrative":{"type":"boolean"}}}`
- Default props: `{"label":"Activation map","rows":4,"cols":8,"values":[],"illustrative":true}`
- Variable binding: set `bindings.<prop>` to a declared variable in `document.variables`; computed values come from `document.computations`.
- Example node: `{"id":"example","type":"nn.activation","componentVersion":1,"parentId":null,"transform":{"x":40,"y":40,"width":260,"height":160,"rotation":0},"z":1,"locked":false,"hidden":false,"props":{"label":"Activation map","rows":4,"cols":8,"values":[],"illustrative":true},"style":{},"bindings":{},"sourceIds":[]}`
- Limitations: no arbitrary JavaScript; external images/remote data are not auto-fetched; lazy components: no.

### `nn.attention` — Attention head

- Category: nn · default size 200×110 · version 1
- Ports: `out` (out, any), `in` (in, any)
- Editable fields: `label` (Label, text), `heads` (Heads, number)
- Props schema: `{"type":"object","additionalProperties":false,"properties":{"label":{"type":"string","maxLength":512},"heads":{"type":"number"},"note":{"type":"string"},"illustrative":{"type":"boolean"}}}`
- Default props: `{"label":"Attention head","heads":8,"illustrative":true}`
- Variable binding: set `bindings.<prop>` to a declared variable in `document.variables`; computed values come from `document.computations`.
- Example node: `{"id":"example","type":"nn.attention","componentVersion":1,"parentId":null,"transform":{"x":40,"y":40,"width":200,"height":110,"rotation":0},"z":1,"locked":false,"hidden":false,"props":{"label":"Attention head","heads":8,"illustrative":true},"style":{},"bindings":{},"sourceIds":[]}`
- Limitations: no arbitrary JavaScript; external images/remote data are not auto-fetched; lazy components: no.

### `nn.layer` — Layer / head graph

- Category: nn · default size 200×110 · version 1
- Ports: `out` (out, any), `in` (in, any)
- Editable fields: `label` (Label, text), `units` (Units, number), `note` (Source note, text)
- Props schema: `{"type":"object","additionalProperties":false,"properties":{"label":{"type":"string","maxLength":512},"units":{"type":"number"},"layerIndex":{"type":"number"},"note":{"type":"string"},"illustrative":{"type":"boolean"}}}`
- Default props: `{"label":"Layer","units":16,"layerIndex":0,"illustrative":true}`
- Variable binding: set `bindings.<prop>` to a declared variable in `document.variables`; computed values come from `document.computations`.
- Example node: `{"id":"example","type":"nn.layer","componentVersion":1,"parentId":null,"transform":{"x":40,"y":40,"width":200,"height":110,"rotation":0},"z":1,"locked":false,"hidden":false,"props":{"label":"Layer","units":16,"layerIndex":0,"illustrative":true},"style":{},"bindings":{},"sourceIds":[]}`
- Limitations: no arbitrary JavaScript; external images/remote data are not auto-fetched; lazy components: no.

### `primitive.arrow` — Arrow

- Category: primitive · default size 160×40 · version 1
- Ports: `out` (out, any), `in` (in, any)
- Editable fields: `color` (Color, color)
- Props schema: `{"type":"object","additionalProperties":false,"properties":{"label":{"type":"string","maxLength":512},"color":{"type":"string"},"strokeWidth":{"type":"number"},"headSize":{"type":"number"}}}`
- Default props: `{"label":"Arrow","color":"var(--rc-muted)","strokeWidth":2,"headSize":10}`
- Variable binding: set `bindings.<prop>` to a declared variable in `document.variables`; computed values come from `document.computations`.
- Example node: `{"id":"example","type":"primitive.arrow","componentVersion":1,"parentId":null,"transform":{"x":40,"y":40,"width":160,"height":40,"rotation":0},"z":1,"locked":false,"hidden":false,"props":{"label":"Arrow","color":"var(--rc-muted)","strokeWidth":2,"headSize":10},"style":{},"bindings":{},"sourceIds":[]}`
- Limitations: no arbitrary JavaScript; external images/remote data are not auto-fetched; lazy components: no.

### `primitive.ellipse` — Ellipse

- Category: primitive · default size 220×110 · version 1
- Ports: `out` (out, any), `in` (in, any)
- Editable fields: `label` (Label, text), `color` (Color, color)
- Props schema: `{"type":"object","additionalProperties":false,"properties":{"label":{"type":"string","maxLength":512},"fill":{"type":"string"},"stroke":{"type":"string"},"strokeWidth":{"type":"number"}}}`
- Default props: `{"label":"Ellipse","fill":"var(--rc-organic)","stroke":"var(--rc-border)","strokeWidth":1.5}`
- Variable binding: set `bindings.<prop>` to a declared variable in `document.variables`; computed values come from `document.computations`.
- Example node: `{"id":"example","type":"primitive.ellipse","componentVersion":1,"parentId":null,"transform":{"x":40,"y":40,"width":220,"height":110,"rotation":0},"z":1,"locked":false,"hidden":false,"props":{"label":"Ellipse","fill":"var(--rc-organic)","stroke":"var(--rc-border)","strokeWidth":1.5},"style":{},"bindings":{},"sourceIds":[]}`
- Limitations: no arbitrary JavaScript; external images/remote data are not auto-fetched; lazy components: no.

### `primitive.frame` — Frame

- Category: primitive · default size 420×300 · version 1
- Ports: `out` (out, any), `in` (in, any)
- Editable fields: `label` (Label, text), `background` (Background, color), `preset` (Content preset, select), `clip` (Clip children, boolean)
- Props schema: `{"type":"object","additionalProperties":false,"properties":{"label":{"type":"string","maxLength":512},"title":{"type":"string"},"background":{"type":"string"},"clip":{"type":"boolean"},"preset":{"enum":["architecture","scientific","finance","organic"]}}}`
- Default props: `{"label":"Frame","background":"var(--rc-surface)","clip":true,"preset":"architecture"}`
- Variable binding: set `bindings.<prop>` to a declared variable in `document.variables`; computed values come from `document.computations`.
- Example node: `{"id":"example","type":"primitive.frame","componentVersion":1,"parentId":null,"transform":{"x":40,"y":40,"width":420,"height":300,"rotation":0},"z":1,"locked":false,"hidden":false,"props":{"label":"Frame","background":"var(--rc-surface)","clip":true,"preset":"architecture"},"style":{},"bindings":{},"sourceIds":[]}`
- Limitations: no arbitrary JavaScript; external images/remote data are not auto-fetched; lazy components: no.

### `primitive.group` — Group

- Category: primitive · default size 260×180 · version 1
- Ports: `out` (out, any), `in` (in, any)
- Editable fields: `label` (Label, text)
- Props schema: `{"type":"object","additionalProperties":false,"properties":{"label":{"type":"string","maxLength":512},"title":{"type":"string"}}}`
- Default props: `{"label":"Group"}`
- Variable binding: set `bindings.<prop>` to a declared variable in `document.variables`; computed values come from `document.computations`.
- Example node: `{"id":"example","type":"primitive.group","componentVersion":1,"parentId":null,"transform":{"x":40,"y":40,"width":260,"height":180,"rotation":0},"z":1,"locked":false,"hidden":false,"props":{"label":"Group"},"style":{},"bindings":{},"sourceIds":[]}`
- Limitations: no arbitrary JavaScript; external images/remote data are not auto-fetched; lazy components: no.

### `primitive.image` — Image

- Category: primitive · default size 240×160 · version 1
- Ports: `out` (out, any), `in` (in, any)
- Editable fields: `label` (Label, text), `src` (Source, text)
- Props schema: `{"type":"object","additionalProperties":false,"properties":{"label":{"type":"string","maxLength":512},"src":{"type":"string"},"alt":{"type":"string"},"fit":{"enum":["cover","contain"]}}}`
- Default props: `{"label":"Image","alt":"","fit":"cover"}`
- Variable binding: set `bindings.<prop>` to a declared variable in `document.variables`; computed values come from `document.computations`.
- Example node: `{"id":"example","type":"primitive.image","componentVersion":1,"parentId":null,"transform":{"x":40,"y":40,"width":240,"height":160,"rotation":0},"z":1,"locked":false,"hidden":false,"props":{"label":"Image","alt":"","fit":"cover"},"style":{},"bindings":{},"sourceIds":[]}`
- Limitations: no arbitrary JavaScript; external images/remote data are not auto-fetched; lazy components: no.

### `primitive.rect` — Rectangle

- Category: primitive · default size 220×110 · version 1
- Ports: `out` (out, any), `in` (in, any)
- Editable fields: `label` (Label, text), `description` (Description, textarea), `fill` (Fill, color), `stroke` (Stroke, color)
- Props schema: `{"type":"object","additionalProperties":false,"properties":{"label":{"type":"string","maxLength":512},"description":{"type":"string","maxLength":2000},"fill":{"type":"string"},"stroke":{"type":"string"},"strokeWidth":{"type":"number"},"radius":{"type":"number"},"opacity":{"type":"number"}}}`
- Default props: `{"label":"Rectangle","fill":"var(--rc-surface)","stroke":"var(--rc-organic)","strokeWidth":1.5,"radius":12}`
- Variable binding: set `bindings.<prop>` to a declared variable in `document.variables`; computed values come from `document.computations`.
- Example node: `{"id":"example","type":"primitive.rect","componentVersion":1,"parentId":null,"transform":{"x":40,"y":40,"width":220,"height":110,"rotation":0},"z":1,"locked":false,"hidden":false,"props":{"label":"Rectangle","fill":"var(--rc-surface)","stroke":"var(--rc-organic)","strokeWidth":1.5,"radius":12},"style":{},"bindings":{},"sourceIds":[]}`
- Limitations: no arbitrary JavaScript; external images/remote data are not auto-fetched; lazy components: no.

### `primitive.stroke` — Ink stroke

- Category: primitive · default size 200×120 · version 1
- Ports: `out` (out, any), `in` (in, any)
- Editable fields: `color` (Color, color), `size` (Stroke size, number)
- Props schema: `{"type":"object","additionalProperties":false,"properties":{"label":{"type":"string","maxLength":512},"points":{"type":"array","items":{"type":"array","items":{"type":"number"}}},"color":{"type":"string"},"size":{"type":"number"},"thinning":{"type":"number"},"smoothing":{"type":"number"}}}`
- Default props: `{"color":"var(--rc-text)","size":4,"thinning":0.5,"smoothing":0.5,"points":[]}`
- Variable binding: set `bindings.<prop>` to a declared variable in `document.variables`; computed values come from `document.computations`.
- Example node: `{"id":"example","type":"primitive.stroke","componentVersion":1,"parentId":null,"transform":{"x":40,"y":40,"width":200,"height":120,"rotation":0},"z":1,"locked":false,"hidden":false,"props":{"color":"var(--rc-text)","size":4,"thinning":0.5,"smoothing":0.5,"points":[]},"style":{},"bindings":{},"sourceIds":[]}`
- Limitations: no arbitrary JavaScript; external images/remote data are not auto-fetched; lazy components: no.

### `primitive.text` — Text

- Category: text · default size 220×64 · version 1
- Ports: `out` (out, any), `in` (in, any)
- Editable fields: `text` (Content, textarea), `fontSize` (Font size, number)
- Props schema: `{"type":"object","additionalProperties":false,"properties":{"label":{"type":"string","maxLength":512},"text":{"type":"string"},"fontSize":{"type":"number"},"align":{"enum":["left","center","right"]},"bold":{"type":"boolean"}}}`
- Default props: `{"label":"Text","text":"Text","fontSize":14,"align":"left","bold":false}`
- Variable binding: set `bindings.<prop>` to a declared variable in `document.variables`; computed values come from `document.computations`.
- Example node: `{"id":"example","type":"primitive.text","componentVersion":1,"parentId":null,"transform":{"x":40,"y":40,"width":220,"height":64,"rotation":0},"z":1,"locked":false,"hidden":false,"props":{"label":"Text","text":"Text","fontSize":14,"align":"left","bold":false},"style":{},"bindings":{},"sourceIds":[]}`
- Limitations: no arbitrary JavaScript; external images/remote data are not auto-fetched; lazy components: no.

### `rich.code` — Code

- Category: text · default size 320×180 · version 1
- Ports: `out` (out, any), `in` (in, any)
- Editable fields: `code` (Code, textarea), `language` (Language, text)
- Props schema: `{"type":"object","additionalProperties":false,"properties":{"label":{"type":"string","maxLength":512},"code":{"type":"string"},"language":{"type":"string"}}}`
- Default props: `{"label":"Code","code":"// data only; no execution","language":"text"}`
- Variable binding: set `bindings.<prop>` to a declared variable in `document.variables`; computed values come from `document.computations`.
- Example node: `{"id":"example","type":"rich.code","componentVersion":1,"parentId":null,"transform":{"x":40,"y":40,"width":320,"height":180,"rotation":0},"z":1,"locked":false,"hidden":false,"props":{"label":"Code","code":"// data only; no execution","language":"text"},"style":{},"bindings":{},"sourceIds":[]}`
- Limitations: no arbitrary JavaScript; external images/remote data are not auto-fetched; lazy components: no.

### `rich.document` — Document block

- Category: text · default size 380×260 · version 1
- Ports: `out` (out, any), `in` (in, any)
- Editable fields: `title` (Title, text), `blocks` (Blocks (JSON), json)
- Props schema: `{"type":"object","additionalProperties":false,"properties":{"label":{"type":"string","maxLength":512},"blocks":{"type":"array","items":{"type":"object"}},"title":{"type":"string"}}}`
- Default props: `{"label":"Document","blocks":[]}`
- Variable binding: set `bindings.<prop>` to a declared variable in `document.variables`; computed values come from `document.computations`.
- Example node: `{"id":"example","type":"rich.document","componentVersion":1,"parentId":null,"transform":{"x":40,"y":40,"width":380,"height":260,"rotation":0},"z":1,"locked":false,"hidden":false,"props":{"label":"Document","blocks":[]},"style":{},"bindings":{},"sourceIds":[]}`
- Limitations: no arbitrary JavaScript; external images/remote data are not auto-fetched; lazy components: no.

### `rich.latex` — LaTeX

- Category: text · default size 280×120 · version 1
- Ports: `out` (out, any), `in` (in, any)
- Editable fields: `tex` (TeX expression, textarea)
- Props schema: `{"type":"object","additionalProperties":false,"properties":{"label":{"type":"string","maxLength":512},"tex":{"type":"string"},"displayMode":{"type":"boolean"}}}`
- Default props: `{"label":"Formula","tex":"L(\\eta) = 6.25(1-2\\eta)^{20}","displayMode":true}`
- Variable binding: set `bindings.<prop>` to a declared variable in `document.variables`; computed values come from `document.computations`.
- Example node: `{"id":"example","type":"rich.latex","componentVersion":1,"parentId":null,"transform":{"x":40,"y":40,"width":280,"height":120,"rotation":0},"z":1,"locked":false,"hidden":false,"props":{"label":"Formula","tex":"L(\\eta) = 6.25(1-2\\eta)^{20}","displayMode":true},"style":{},"bindings":{},"sourceIds":[]}`
- Limitations: no arbitrary JavaScript; external images/remote data are not auto-fetched; lazy components: no.

### `rich.markdown` — Markdown

- Category: text · default size 300×180 · version 1
- Ports: `out` (out, any), `in` (in, any)
- Editable fields: `markdown` (Markdown, textarea)
- Props schema: `{"type":"object","additionalProperties":false,"properties":{"label":{"type":"string","maxLength":512},"markdown":{"type":"string"}}}`
- Default props: `{"label":"Markdown","markdown":"## Notes\n\nStructured text without script execution."}`
- Variable binding: set `bindings.<prop>` to a declared variable in `document.variables`; computed values come from `document.computations`.
- Example node: `{"id":"example","type":"rich.markdown","componentVersion":1,"parentId":null,"transform":{"x":40,"y":40,"width":300,"height":180,"rotation":0},"z":1,"locked":false,"hidden":false,"props":{"label":"Markdown","markdown":"## Notes\n\nStructured text without script execution."},"style":{},"bindings":{},"sourceIds":[]}`
- Limitations: no arbitrary JavaScript; external images/remote data are not auto-fetched; lazy components: no.

### `rich.table` — Table

- Category: text · default size 320×180 · version 1
- Ports: `out` (out, any), `in` (in, any)
- Editable fields: `columns` (Columns (JSON), json), `rows` (Rows (JSON), json), `unit` (Unit, text), `linked` (Link to scenario variables, boolean)
- Props schema: `{"type":"object","additionalProperties":false,"properties":{"label":{"type":"string","maxLength":512},"columns":{"type":"array","items":{"type":"string"}},"rows":{"type":"array","items":{"type":"array"}},"unit":{"type":"string"},"linked":{"type":"boolean"}}}`
- Default props: `{"label":"Table","columns":["Parameter","Value"],"rows":[["η",0.2],["Loss",0.0002285]],"unit":""}`
- Variable binding: set `bindings.<prop>` to a declared variable in `document.variables`; computed values come from `document.computations`.
- Example node: `{"id":"example","type":"rich.table","componentVersion":1,"parentId":null,"transform":{"x":40,"y":40,"width":320,"height":180,"rotation":0},"z":1,"locked":false,"hidden":false,"props":{"label":"Table","columns":["Parameter","Value"],"rows":[["η",0.2],["Loss",0.0002285]],"unit":""},"style":{},"bindings":{},"sourceIds":[]}`
- Limitations: no arbitrary JavaScript; external images/remote data are not auto-fetched; lazy components: no.

### `sim.particles` — Particle demo

- Category: simulation · default size 340×220 · version 1
- Ports: `out` (out, any), `in` (in, any)
- Editable fields: `label` (Label, text), `count` (Particles, number), `seed` (Seed, number)
- Props schema: `{"type":"object","additionalProperties":false,"properties":{"label":{"type":"string","maxLength":512},"count":{"type":"number"},"seed":{"type":"number"},"timeVar":{"type":"string"}}}`
- Default props: `{"label":"Deterministic particles","count":48,"seed":42,"timeVar":"simTime"}`
- Variable binding: set `bindings.<prop>` to a declared variable in `document.variables`; computed values come from `document.computations`.
- Example node: `{"id":"example","type":"sim.particles","componentVersion":1,"parentId":null,"transform":{"x":40,"y":40,"width":340,"height":220,"rotation":0},"z":1,"locked":false,"hidden":false,"props":{"label":"Deterministic particles","count":48,"seed":42,"timeVar":"simTime"},"style":{},"bindings":{},"sourceIds":[]}`
- Limitations: no arbitrary JavaScript; external images/remote data are not auto-fetched; lazy components: no.

### `sim.pendulum` — Pendulum

- Category: simulation · default size 340×280 · version 1
- Ports: `out` (out, any), `in` (in, any)
- Editable fields: `label` (Label, text)
- Props schema: `{"type":"object","additionalProperties":false,"properties":{"label":{"type":"string","maxLength":512},"lengthVar":{"type":"string"},"thetaVar":{"type":"string"},"bobXVar":{"type":"string"},"bobYVar":{"type":"string"},"timeVar":{"type":"string"}}}`
- Default props: `{"label":"Simple pendulum","lengthVar":"pendulumLength","thetaVar":"theta","bobXVar":"bobX","bobYVar":"bobY","timeVar":"simTime"}`
- Variable binding: set `bindings.<prop>` to a declared variable in `document.variables`; computed values come from `document.computations`.
- Example node: `{"id":"example","type":"sim.pendulum","componentVersion":1,"parentId":null,"transform":{"x":40,"y":40,"width":340,"height":280,"rotation":0},"z":1,"locked":false,"hidden":false,"props":{"label":"Simple pendulum","lengthVar":"pendulumLength","thetaVar":"theta","bobXVar":"bobX","bobYVar":"bobY","timeVar":"simTime"},"style":{},"bindings":{},"sourceIds":[]}`
- Limitations: no arbitrary JavaScript; external images/remote data are not auto-fetched; lazy components: no.

### `sim.timeline` — Timeline / playback

- Category: simulation · default size 360×90 · version 1
- Ports: `out` (out, any), `in` (in, any)
- Editable fields: `label` (Label, text), `duration` (Duration (s), number)
- Props schema: `{"type":"object","additionalProperties":false,"properties":{"label":{"type":"string","maxLength":512},"timeVar":{"type":"string"},"duration":{"type":"number"},"dt":{"type":"number"}}}`
- Default props: `{"label":"Timeline","timeVar":"simTime","duration":12,"dt":0.0166667}`
- Variable binding: set `bindings.<prop>` to a declared variable in `document.variables`; computed values come from `document.computations`.
- Example node: `{"id":"example","type":"sim.timeline","componentVersion":1,"parentId":null,"transform":{"x":40,"y":40,"width":360,"height":90,"rotation":0},"z":1,"locked":false,"hidden":false,"props":{"label":"Timeline","timeVar":"simTime","duration":12,"dt":0.0166667},"style":{},"bindings":{},"sourceIds":[]}`
- Limitations: no arbitrary JavaScript; external images/remote data are not auto-fetched; lazy components: no.

### `workflow.node` — Local pure computation

- Category: workflow · default size 220×96 · version 1
- Ports: `out` (out, any), `in` (in, any)
- Editable fields: `label` (Label, text), `expression` (Expression, text)
- Props schema: `{"type":"object","additionalProperties":false,"properties":{"label":{"type":"string","maxLength":512},"op":{"type":"string"},"expression":{"type":"string"},"inputs":{"type":"array","items":{"type":"string"}},"note":{"type":"string"}}}`
- Default props: `{"label":"Compute","op":"math.expression","expression":"a + b","inputs":["a","b"]}`
- Variable binding: set `bindings.<prop>` to a declared variable in `document.variables`; computed values come from `document.computations`.
- Example node: `{"id":"example","type":"workflow.node","componentVersion":1,"parentId":null,"transform":{"x":40,"y":40,"width":220,"height":96,"rotation":0},"z":1,"locked":false,"hidden":false,"props":{"label":"Compute","op":"math.expression","expression":"a + b","inputs":["a","b"]},"style":{},"bindings":{},"sourceIds":[]}`
- Limitations: no arbitrary JavaScript; external images/remote data are not auto-fetched; lazy components: no.
