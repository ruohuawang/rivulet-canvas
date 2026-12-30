# Rivulet Canvas

[简体中文 README](README.md)

Rivulet Canvas is a local interactive canvas for diagrams, charts, and parameter experiments. Create a canvas inside a DeepSeek Harness (DSH) conversation, adjust its controls in the reply, or open the standalone workspace to inspect and edit it.

## What's new in 1.0.7

Inline creation now allows a normal assistant response. Control writes validate
types, bounds, steps, options and computed variables, and require a
session-and-document-bound capability. Cards remain at the turn tail because
DSH can fold tool views with the completed work details. See the
[DSH integration notes](docs/DSH-1.0.7.md). The product version is maintained
in [`release.json`](release.json); the document protocol version is independent.

## Quick install in DSH

1. Open **Plugins** in DSH and choose **Add plugin**.
2. Paste the full repository path below and install it.
3. Enable the plugin as prompted, restart DSH Web, then ask for a canvas in a new conversation.

```text
https://github.com/ruohuawang/rivulet-canvas.git#path:/packages/adapter-deepseek/plugin
```

Keep the `#path:` part: it points to the DSH plugin directory. This direct install provides canvas tools and inline canvases. The Windows distribution below also provides a standalone workspace and shared background service.

For example, ask DSH: “Use Rivulet Canvas to create an interactive break-even chart for a coffee shop.” You can also request a flowchart, a mathematical diagram, or a parameterized experiment. The [`canvas_create_intent` guide](docs/COMPOSING-DIAGRAMS.md) describes ordered content blocks and semantic diagrams.

## Windows distribution

1. Install Node.js 20.19 or newer and DeepSeek Harness. Check `node --version`, `npm --version`, and `dsh --version` in PowerShell.
2. Open the [Verify canvas workflow](https://github.com/ruohuawang/rivulet-canvas/actions/workflows/verify.yml), choose a successful run, and download the `rivulet-canvas-v1.0.7` artifact.
3. Extract the complete archive to a stable directory. Keep all included files together.
4. Close any older DSH Web window and run `Install-RivuletCanvas.cmd`. Then run `Open-Host-RivuletCanvas.cmd` to open DSH Web with the canvas plugin.

The installed plugin appears as `rivulet-canvas-dsh-plugin` in `dsh plugin --profile web list`. If DSH still shows an older version, reinstall the new distribution and restart the `web` profile. See the [Chinese installation guide](docs/安装使用.md) for troubleshooting details.

## Using a canvas

Adjust controls in the conversation to explore the result. Use **独立画布** (Standalone canvas) beside the title to open the workspace. A portable share link contains canvas content, so review the content before sending the link to someone else.

Examples in this repository include a [conceptual weight-function diagram](examples/conceptual-weight-function.intent.json) and screenshots of a [yield curve](docs/examples/treasury.jpg), [gradient descent](docs/examples/gradient.jpg), and an [order workflow](docs/examples/orders.jpg).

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
