# DSH integration and host probe in Canvas 1.0.8

This document describes the real host probe added in 1.0.8, the DOM contract it
verifies, the upstream API needed for true text/canvas interleaving, and how
PASS / FAIL / NOT RUN is reported. The conversation workflow, control-write
checks and capability rules from [DSH 1.0.7](DSH-1.0.7.md) remain unchanged:
successful inline creation returns `workflow.complete: true`, `inlineReady: true`,
`followUpRequired: false`, `nextAction: continue_normal_response`, and uses
`finishTurn: true` to conclude the turn; owner writes validate controls and
require the expiring bearer capability bound to `(DSH SessionId, documentId)`
carried in the tool result. The DSH owner route does not receive a
host-attested conversation identity, so this is an owner-peer plus capability
boundary rather than host-verified conversation binding.

## Real host probe procedure

The probe launches an actual DSH Web host against an isolated temporary profile
and a local OpenAI-compatible model fixture. It uses no mocked DOM and patches
no host files.

Prerequisites: Node.js >= 20.19, pnpm, DSH CLI `0.4.0-rc.1` (`dsh --version`),
and Chrome (`RCP_CHROME_PATH`) or `pnpm exec playwright install chromium`.

```bash
corepack pnpm install --frozen-lockfile
corepack pnpm build:plugin
node scripts/probe-dsh-107.mjs
```

The orchestrator creates a temporary directory under `os.tmpdir()` for
`DSH_HOME`, `RCP_STORE_DIR`, the model patch and the isolated `--profile rcp-probe`.
On POSIX it also points `XDG_CONFIG_HOME`/`XDG_DOCUMENTS_DIR` at that temporary
home so DSH's first-use default workspace is available and the composer is active.
It starts `scripts/probe-dsh-107-model.mjs`, waits for a valid port file and a
listening socket, adds `packages/adapter-deepseek/plugin` to the profile, starts
`dsh web --no-open --port 0`, extracts the URL printed on `dsh web:`, and runs
`scripts/probe-dsh-107-browser.mjs` against it. The browser fixture sends
`RCP_MIXED`; the model emits `文字 A` + `canvas_create_intent` (Canvas A),
`文字 B` + `canvas_create_intent` (Canvas B), then `回答完成`.

Environment overrides:

| Variable | Purpose |
| --- | --- |
| `DSH_CMD` | Full path to `dsh` / `dsh.cmd` (also auto-resolved from PATH and Windows installs) |
| `RCP_CHROME_PATH` | Chrome executable for Playwright |
| `RCP_DSH_PROBE_LOG_DIR` | Directory for full child logs and evidence JSON (default `.probe/dsh-1.0.8`, gitignored) |
| `RCP_DSH_PROBE_EVENTS_PATH` | Full path for `probe-events.jsonl` (default `<logDir>/probe-events.jsonl`) |
| `RCP_DSH_PROBE_TIMEOUT_MS` | Global timeout in ms (default `240000`) |

Every child's stdout and stderr are captured on separate streams, redacted
before being written to `<logDir>/<child>.stdout.log` and
`<logDir>/<child>.stderr.log`, and trimmed to a short snippet on failure. The
DSH Web URL carries a `?token=` process secret; query/fragment tokens and bearer
tokens are redacted from all logs and console output, and only passed in memory
to the browser process. On exit (including timeout), the orchestrator kills the
entire process tree (`taskkill /PID /T /F` on Windows; process group plus
descendant SIGTERM then SIGKILL on POSIX), waits for child exit, and retries
temporary-directory removal on Windows locked-file races without throwing.

Evidence files in `<logDir>`: `probe-result.json` (status, reason, log paths,
`probeEvents`, `domOrder`, `domOrderAfterReload`, `browserErrors`),
`browser-evidence.json`, and `probe-events.jsonl`.

## Turn-tail contract (result name: `turn-tail`)

The probe asserts the DOM order with `Node.compareDocumentPosition` both before
and after history reload:

1. `文字 A` precedes `文字 B`; `文字 B` precedes `回答完成`.
2. `回答完成` precedes `[data-turn-tail]` and precedes
   `[data-rivulet-turn-canvases]`; the canvas container is inside
   `[data-turn-tail]`.
3. Canvas A precedes Canvas B inside `[data-rivulet-turn-canvases] .rc-inline`.
4. No canvas container is inside assistant markdown (no markdown ancestor
   contains `[data-rivulet-turn-canvases]`, and no assistant text node contains
   it).
5. Control write (inline slider), `复制画布` clipboard copy (`#RCPCTX1:` link),
   quote preview after paste, and history reload with two cards still pass.
6. No uncaught page errors or console errors.

Explicit waits are used for `回答完成`, `[data-turn-tail]`,
`[data-rivulet-turn-canvases]`, cards and control updates; no fixed
`waitForTimeout` sleeps remain. The result is always named `turn-tail`, never
`interleaved`.

## Why `文字 A → 画布 A → 文字 B → 画布 B` is NOT implemented

As documented in [DSH 1.0.7](DSH-1.0.7.md), the public
`tool.call.toolview` slot renders inside the tool-call node in the audited DSH
source (`e018ed8b99eca2bef24dcd5299146e4e9ab002c4`). `ChatNodeSeat` can hide
process members after a turn completes, default detailed mode folds completed
turns, and standard mode groups steps. That slot therefore has no visibility
contract for interleaved assistant text and artifacts, and cannot guarantee that
Canvas A stays visible between `文字 A` and `文字 B`. Canvas 1.0.8 retains the
deduplicated cards in the public `conversation.chat.turnTail` slot, which
remains visible after the response. No host DOM is patched.

## Minimal upstream API requirement

To implement true interleaved placement without host patching, DSH would need a
public ordered assistant-message artifact/content slot with:

- sequence anchors tying each artifact to the assistant/tool message order
  (so `文字 A → 画布 A → 文字 B → 画布 B` can be expressed in one ordered stream),
- a visibility contract that survives turn folding and step grouping, keeping
  anchored artifacts visible wherever their anchor text is visible,
- stable hydration/reload identity for the anchored artifacts.

## PASS / FAIL / NOT RUN reporting

- **PASS**: `probe-result.json` has `status: "PASS"`, `browser-evidence.json`
  has `result: "turn-tail"` and `status: "PASS"`, all DOM-order, control,
  copy/paste, reload and error checks passed, and `probe-events.jsonl` records
  the two `canvas_create_intent` tool calls.
- **FAIL**: any assertion, console/page error, host exit, missing evidence or
  global timeout. The process exits non-zero and prints a redacted failure
  snippet plus the log directory.
- **NOT RUN**: DSH CLI is unavailable or installation/setup failed before the
  probe could execute. The probe writes `status: "NOT RUN"` and exits non-zero.

CI (`dsh-host-probe` job in `.github/workflows/verify.yml`) writes
`DSH_HOST_PROBE: PASS|FAIL|NOT RUN` plus the reason to `$GITHUB_STEP_SUMMARY`,
fails the job unless the status is `PASS`, and uploads `<logDir>` (full logs and
evidence JSON) with `if: always()`. An unexecuted probe is never reported as a
pass.

## Distribution artifact coordination

`pnpm package:distribution` produces the flat ZIP
`dist/rivulet-canvas-v1.0.8.zip`. The `verify` job uploads that file as the
artifact named `rivulet-canvas-v1.0.8`, matching the download instructions in
`README.md`, `README.en.md` and `docs/安装使用.md` for 1.0.8.
