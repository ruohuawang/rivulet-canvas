# Rivulet Canvas

## 1.1.0 editable reactive composition

Composition nodes retain versioned DSL and variable bindings. Select the diagram in Inspector to edit parameters, labels, scales and direction. Controls re-layout the figure and reroute connectors. See [the reactive example](examples/compositions/06-reactive-shared-basis.yaml). Selection copies are static snapshots. Document copies retain the source.


[简体中文 README](README.md)

Rivulet Canvas is a local interactive canvas for diagrams, charts, and parameter experiments. Create a canvas inside a DeepSeek Harness (DSH) conversation, adjust its controls in the reply, or open the standalone workspace to inspect and edit it.

## What's new in 1.0.9

Compositional graphics: a single declarative `composition` block describes a whole
figure — layout containers, `map`/`repeat` repetition, anchors and connectors, custom
`define`/`use` components and six stdlib components (`matrix`, `tensor`, `vector_space`,
`layer_stack`, `operator_flow`, `matrix_relation`). It compiles through the same engine and
renders through the same `VectorDiagram` component as every other figure (no dedicated
renderer branch), supports real numeric colour scales and fixed-seed illustrative data, and
re-lays out automatically when source/target counts, shapes or direction change. See
[COMPOSING-DIAGRAMS.md](docs/COMPOSING-DIAGRAMS.md), `examples/compositions/` and the full
[composition reference](skills/rivulet-canvas/references/composition.md).

## What's new in 1.0.8

Inline creation now allows a normal assistant response. Control writes validate
types, bounds, steps, options and computed variables, and require a
session-and-document-bound capability. Cards stay at the DSH turn tail because
DSH can fold tool views with the completed work details. Repeat installs are
idempotent and a rollback script restores retained previous versions. See the
[DSH integration notes](docs/DSH-1.0.8.md). The product version is maintained
in [`release.json`](release.json); the document protocol version is independent.

## Quick install in DSH

1. Open **Plugins** in DSH and choose **Add plugin**.
2. Paste the full repository path below and install it.
3. Enable the plugin as prompted, restart DSH Web, then ask for a canvas in a new conversation.

```text
https://github.com/ruohuawang/rivulet-canvas.git#path:/packages/adapter-deepseek/plugin
```

Keep the `#path:` part: it points to the DSH plugin directory. Direct installation requires access to GitHub and pnpm available to DSH. The equivalent official CLI command is:

```powershell
dsh plugin --profile <name> add "https://github.com/ruohuawang/rivulet-canvas.git#path:/packages/adapter-deepseek/plugin"
```

Replace `<name>` with the target profile (usually `web`). If pnpm blocks the Git plugin's `prepare` build script, add the exact key DSH prints under `allowBuilds` in that profile's `pnpm-workspace.yaml` and re-run. If DSH reports a version incompatibility, run the `allow-version` command it prints to accept the risk, then retry.

This direct install provides canvas tools and turn-tail inline canvases. The Windows distribution below also provides a standalone workspace and shared background service.

For example, ask DSH: “Use Rivulet Canvas to create an interactive break-even chart for a coffee shop.” You can also request a flowchart, a mathematical diagram, or a parameterized experiment. The [`canvas_create_intent` guide](docs/COMPOSING-DIAGRAMS.md) describes ordered content blocks and semantic diagrams.

## Windows distribution

1. Install Node.js 20.19 or newer, pnpm, and DeepSeek Harness 0.3.0-rc.5 or newer. Check `node --version`, `npm --version`, and `dsh --version` in PowerShell.
2. Open the [Verify canvas workflow](https://github.com/ruohuawang/rivulet-canvas/actions/workflows/verify.yml), choose a successful run, and download the `rivulet-canvas-v1.1.0` artifact (`rivulet-canvas-v1.1.0.zip`).
3. Extract the **flat** archive directly into a stable directory: `Install-RivuletCanvas.cmd`, `cli.mjs`, `plugin/`, and `skills/` are at the ZIP root (no nested `rivulet-canvas/` folder). Keep all included files together.
4. Close any older DSH Web window and run `Install-RivuletCanvas.cmd`. The installer packs `plugin/` and registers it with `dsh plugin --profile web add <tarball>`, then starts the local service. Run `Open-Host-RivuletCanvas.cmd` to open DSH Web with the canvas plugin.

You can also register the extracted plugin manually:

```powershell
dsh plugin --profile <name> add "$PWD\plugin"
```

The installed plugin appears as `rivulet-canvas-dsh-plugin` in `dsh plugin --profile web list`. If DSH still shows an older version, reinstall the new distribution and restart the `web` profile. See the [Chinese installation guide](docs/安装使用.md) for troubleshooting details.

### Repeat install, uninstall, and rollback

- **Repeat install:** Running `Install-RivuletCanvas.cmd` again is idempotent: the same package is not registered twice, and your other profile settings are preserved. On upgrade, the previous tarball is retained as a restore point while unreferenced digest tarballs are cleaned up safely.
- **Uninstall:** Run `Uninstall-RivuletCanvas.cmd` (or `node uninstall.mjs [cli.mjs]`), equivalent to `dsh plugin --profile web remove rivulet-canvas-dsh-plugin` plus stopping the local service. Documents and retained restore points are kept.
- **Rollback:** Run `Rollback-RivuletCanvas.cmd` to restore the previous retained version; `--list` shows restore points and `--version <version>` selects one. It calls `dsh plugin --profile <name> add <tarball>` and never requires manually assembling a nested ZIP.

## Using a canvas

Adjust controls in the conversation to explore the result. Use **独立画布** (Standalone canvas) beside the title to open the workspace. A portable share link contains canvas content, so review the content before sending the link to someone else.

Examples in this repository include a [conceptual weight-function diagram](examples/conceptual-weight-function.intent.json) and screenshots of a [yield curve](docs/examples/treasury.jpg), [gradient descent](docs/examples/gradient.jpg), and an [order workflow](docs/examples/orders.jpg).

### Compositional graphics (1.0.9)

1.0.9 adds a declarative `composition` engine: a figure is written as a `composition` of at most 60 lines (`examples/compositions/*.yaml`) built from reusable components (`matrix`, `tensor`, `vector_space`, `layer_stack`, `operator_flow`, `matrix_relation`), compiled to an ordinary `diagram.vector` node that you can drag, copy and export in the standalone canvas. The three acceptance figures below are rendered straight from the sources in this repository; the prompt used to test each one is included so you can reproduce it.

#### Shared first-order response basis

Four 5×6 Jacobians (J1–J4) connect through orthogonal solid lines into a titled group, "Shared first-order response basis", holding three 3×5 basis matrices (A1–A3). Change `sources`, `targets` or `dir` in `vars` and the layout, connector landing points and canvas size recompute automatically.

**Test prompt**

> Draw a research-hypothesis figure: four 5×6 matrices J1–J4 in a row on top (each with a label above it), and below them a rounded group titled "Shared first-order response basis" containing three 3×5 matrices A1–A3 in a row. Each J sends a grey solid line through orthogonal routing to one of four evenly spaced points on the top edge of the group. A footnote explains that the matrix cells are illustrative values from fixed seeds, not real experimental data, and that the shapes do not imply matrices of different sizes can be combined linearly. Also support changing the number of sources to 3 or 5, the number of targets to 2 or 4, or switching the direction to vertical.

![Shared first-order response basis: four 5×6 matrices converging into a group of three 3×5 matrices](docs/compositions/01-shared-jacobian-basis.png)

Source: [examples/compositions/01-shared-jacobian-basis.yaml](examples/compositions/01-shared-jacobian-basis.yaml)

#### Transformer self-attention path

Q, K and V (4×3 each) sit on top, an `operator_flow` row `QKᵀ → ÷ √dₖ → softmax → · V` in the middle, and below it the 4×4 attention matrix P (real softmax values, teal scale, domain [0, 1], row and column groups) next to the output O = P·V. Q, K, V, P and O all reuse the same `matrix` definition.

**Test prompt**

> Draw a Transformer self-attention computation-path figure: Q (4×3), K (4×3) and V (4×3) matrices side by side at the top; a row of four operator boxes QKᵀ, ÷ √dₖ, softmax, · V connected in order by arrows, with orthogonal arrows from the bottom of Q and K into QKᵀ and from V into · V; below on the left the 4×4 attention matrix P = softmax(QKᵀ/√dₖ) with real softmax values rounded to three decimals, mapped onto the teal scale over [0, 1], column groups k₁ k₂ / k₃ k₄ on top and row groups q₁ q₂ / q₃ q₄ on the right; on the right the output matrix O = P·V (4×3). All matrices reuse one matrix component and the operator row reuses operator_flow.

![Transformer self-attention: Q/K/V, attention matrix and operator path](docs/compositions/02-transformer-attention.png)

Source: [examples/compositions/02-transformer-attention.yaml](examples/compositions/02-transformer-attention.yaml)

#### Automatic-differentiation graph

Two custom components — `var_node` (rounded variable node with a math label) and `op_node` (circular operator node) — build the forward and backward passes of L = (σ(wx + b) − y)²: the forward row runs left to right with inputs w, b, y joining from below, the gradient rows run right to left and branch at ∂L/∂z into w, b and x, with purple connectors labelled "反向" (backward) and "∂L/∂b".

**Test prompt**

> Draw an automatic-differentiation graph titled "自动微分计算图：L = (σ(wx + b) − y)² 的前向与反向". First define two reusable components: a rounded-rectangle variable node (math-font label, configurable border colour and width) and a circular operator node (filled, math symbol). The forward row runs left to right: x, ×, a = w·x, +, z = a + b, σ, h = σ(z), −, L = (h − y)², joined by straight arrows; the next row holds the inputs w, b, y, each connected upward by an orthogonal arrow to the bottom of ×, + and −. The first backward row runs right to left: ∂L/∂h, ×, ∂L/∂z, ·x, ∂L/∂w; the second row holds ∂L/∂x, ·w, ∂L/∂b. A purple orthogonal arrow labelled "反向" runs from the bottom of L to ∂L/∂h, and two purple orthogonal arrows branch from the bottom of ∂L/∂z to ·w (then left to ∂L/∂x) and to ∂L/∂b, the latter labelled "∂L/∂b". A footnote lists the backward formulas for ∂L/∂h, ∂L/∂z, ∂L/∂w, ∂L/∂b and ∂L/∂x.

![Automatic-differentiation graph: forward and backward branching and merging](docs/compositions/05-autodiff-graph.png)

Source: [examples/compositions/05-autodiff-graph.yaml](examples/compositions/05-autodiff-graph.yaml)

To reproduce (from the repository root, after `corepack pnpm install` and `corepack pnpm exec playwright install chromium`):

```bash
node scripts/capture-compositions.mjs              # regenerate docs/compositions/*.png
node scripts/capture-compositions.mjs --workspace  # also capture standalone-canvas screenshots
node scripts/benchmark-composition.mjs             # compile time and payload benchmark
corepack pnpm exec playwright test tests/e2e/v109-composition.spec.ts
```

## Build from source

Node.js 20.19 or newer and Corepack are required. From the repository root:

```bash
corepack enable
corepack pnpm install --frozen-lockfile
corepack pnpm test
corepack pnpm build:distribution
corepack pnpm package:distribution
```

The distribution is written to `dist/rivulet-canvas/`. Public source builds do not require the private `design-lab` submodule. The project also includes a CLI, MCP server, and Agent Skill for compatible hosts.

## License

See [LICENSE](LICENSE) and [third-party license notices](THIRD_PARTY_LICENSES.md).
