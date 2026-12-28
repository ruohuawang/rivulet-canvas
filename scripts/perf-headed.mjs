import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from '@playwright/test';

const root = process.cwd();
const argVal = (name, def) => {
  const hit = process.argv.find(a => a.startsWith(`--${name}=`));
  return hit ? hit.split('=')[1] : def;
};
const DURATION_S = Number(argVal('duration', '60'));
const THREE_D_S = Number(argVal('three-d-seconds', '30'));
const REPS = Number(argVal('reps', '3'));
const OUT = path.join(root, argVal('out', 'docs/performance-headed.json'));
const PROGRESS = path.join(root, '.probe', 'perf-headed-progress.json');
const port = Number(argVal('port', '4176'));
const url = `http://127.0.0.1:${port}/`;
const vite = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js');
const chromePath = process.env.PLAYWRIGHT_CHROME_PATH
  ?? (process.platform === 'win32' ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : undefined);

function pct(sorted, p) {
  if (!sorted.length) return 0;
  return Number(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))].toFixed(2));
}
function summarizeFrames(intervals) {
  const s = intervals.filter(v => Number.isFinite(v) && v > 0).sort((a, b) => a - b);
  return {
    count: s.length,
    p50: pct(s, 0.5),
    p95: pct(s, 0.95),
    p99: pct(s, 0.99),
    max: s.length ? Number(s[s.length - 1].toFixed(2)) : 0,
    effectiveFps: s.length ? Number((1000 / (s.reduce((a, b) => a + b, 0) / s.length)).toFixed(2)) : 0,
  };
}

const report = {
  measuredAt: new Date().toISOString(),
  headless: false,
  config: { durationSecondsPerTrial: DURATION_S, repetitions: REPS, scales: [[100, 150], [1000, 1000]], operations: ['pan', 'zoom', 'drag'] },
  hardware: { platform: os.platform(), arch: os.arch(), cpus: os.cpus().length, cpuModel: os.cpus()[0]?.model, totalMemGB: Number((os.totalmem() / 1024 ** 3).toFixed(1)) },
  browser: { name: 'Chrome', version: '', executablePath: chromePath ?? 'playwright-bundled', viewport: '1440x900', devicePixelRatio: 1, headless: false },
  environment: {},
  scaleTrials: [],
  additional: {},
  status: 'RUNNING',
};

mkdirSync(path.dirname(PROGRESS), { recursive: true });
function checkpoint() {
  const payload = JSON.stringify(report, null, 2) + '\n';
  writeFileSync(OUT, payload);
  writeFileSync(PROGRESS, payload);
}
checkpoint();

const server = spawn(process.execPath, [vite, 'preview', '--port', String(port), '--strictPort', '--host', '127.0.0.1'], {
  cwd: path.join(root, 'apps', 'standalone'), stdio: ['ignore', 'pipe', 'pipe'],
});
server.stderr.on('data', d => process.stderr.write(d));
let ready = false;
for (let i = 0; i < 80 && !ready; i++) {
  try { const res = await fetch(url); ready = res.ok; } catch { /* retry */ }
  if (!ready) await new Promise(r => setTimeout(r, 250));
}
if (!ready) { server.kill(); throw new Error('Vite preview server failed to start'); }

const launchOpts = {
  headless: false,
  executablePath: chromePath,
  args: ['--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'],
};
let browser = await chromium.launch(launchOpts);
report.browser.version = browser.version();

async function newPerfPage() {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.bringToFront();
  return { context, page };
}

try {
  // Environment / refresh / GPU baseline.
  {
    const { context, page } = await newPerfPage();
    await page.evaluate(() => window.__rcpPerf.loadSynthetic(100, 150));
    await page.waitForTimeout(500);
    const envInfo = await page.evaluate(async () => {
      const ts = []; let last = performance.now();
      for (let i = 0; i < 180; i++) { await new Promise(r => requestAnimationFrame(r)); const now = performance.now(); if (i >= 20) ts.push(now - last); last = now; }
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl2') || c.getContext('webgl');
      const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
      return {
        intervals: ts,
        dpr: window.devicePixelRatio,
        screen: { width: screen.width, height: screen.height, colorDepth: screen.colorDepth },
        hardwareConcurrency: navigator.hardwareConcurrency,
        gpuRenderer: gl ? (ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) : 'unavailable',
        gpuVendor: gl ? (ext ? gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR)) : 'unavailable',
      };
    });
    const idle = summarizeFrames(envInfo.intervals);
    report.environment = { ...envInfo, intervals: undefined, idleFrameMs: idle, estimatedRefreshHz: idle.p50 ? Number((1000 / idle.p50).toFixed(2)) : 0 };
    checkpoint();
    await context.close();
  }

  // 2 scales x 3 operations x 3 x 60s.
  for (const [nodeCount, edgeCount] of report.config.scales) {
    for (const op of report.config.operations) {
      for (let rep = 1; rep <= REPS; rep++) {
        let trialAttempts = 0;
        while (true) {
        trialAttempts++;
        try {
        const { context, page } = await newPerfPage();
        await page.evaluate(([n, e]) => window.__rcpPerf.loadSynthetic(n, e), [nodeCount, edgeCount]);
        await page.evaluate(() => window.__rcpPerf.setCamera({ tx: 80, ty: 80, scale: 1 }));
        await page.waitForTimeout(400);
        const stats = await page.evaluate(() => window.__rcpPerf.stats());
        const cdp = await page.context().newCDPSession(page);
        await cdp.send('Performance.enable');
        const readM = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));

        let allIntervals = [];
        const windows = [];
        let domCounts = [];
        const heapSamples = [];
        const W = 5; // 5-second windows -> 12 windows per 60s run

        if (op === 'pan' || op === 'zoom') {
          let mPrev = await readM();
          for (let w = 0; w < DURATION_S / W; w++) {
            const chunk = await page.evaluate(async ([kind, seconds, windowIdx]) => {
              const out = [];
              const dom = [];
              const t0 = performance.now();
              let last = null, lastDomSample = 0, frameIdx = 0;
              while (performance.now() - t0 < seconds * 1000) {
                await new Promise(r => requestAnimationFrame(r));
                const now = performance.now();
                if (last !== null) out.push(now - last);
                last = now;
                const el = (now - t0) / 1000;
                frameIdx++;
                if (kind === 'pan') {
                  window.__rcpPerf.setCamera({ tx: 80 + 280 * Math.sin(el * 0.9) + (windowIdx * 0), ty: 80 + 180 * Math.cos(el * 0.6), scale: 1 });
                } else {
                  const sc = 1 + 0.55 * Math.sin(el * 1.3);
                  const cx = 640, cy = 400;
                  window.__rcpPerf.setCamera({ tx: cx - (cx - 80) * sc, ty: cy - (cy - 80) * sc, scale: sc });
                }
                if (now - lastDomSample > 1000) { dom.push(document.querySelectorAll('[data-node-id]').length); lastDomSample = now; }
              }
              return { intervals: out, dom, frames: frameIdx, heap: performance.memory?.usedJSHeapSize ?? null };
            }, [op, W, w]);
            const mNext = await readM();
            const dt = mNext.Timestamp - mPrev.Timestamp;
            const frames = Math.max(1, chunk.intervals.length);
            windows.push({
              windowIndex: w, durationS: Number(dt.toFixed(3)), frames: chunk.intervals.length,
              taskMsPerFrame: Number(((mNext.TaskDuration - mPrev.TaskDuration) * 1000 / frames).toFixed(2)),
              scriptMsPerFrame: Number(((mNext.ScriptDuration - mPrev.ScriptDuration) * 1000 / frames).toFixed(2)),
              recalcStyleMsPerFrame: Number(((mNext.RecalcStyleDuration - mPrev.RecalcStyleDuration) * 1000 / frames).toFixed(2)),
              layoutMsPerFrame: Number(((mNext.LayoutDuration - mPrev.LayoutDuration) * 1000 / frames).toFixed(2)),
              jsHeapMB: chunk.heap ? Number((chunk.heap / 1024 ** 2).toFixed(2)) : null,
              frameP50: summarizeFrames(chunk.intervals).p50, frameP95: summarizeFrames(chunk.intervals).p95,
            });
            if (chunk.heap) heapSamples.push(chunk.heap);
            domCounts = domCounts.concat(chunk.dom);
            allIntervals = allIntervals.concat(chunk.intervals);
            mPrev = mNext;
          }
        } else {
          // Trusted mouse drag via CDP while page records every rAF interval.
          const targetBox = await page.evaluate(() => {
            const el = document.querySelector('[data-node-id="perf-n-0"]');
            const r = el.getBoundingClientRect();
            return { x: r.x + 50, y: r.y + 30 };
          });
          await page.evaluate(() => {
            const state = { ts: [], running: true };
            window.__dragPerf = state;
            const loop = () => { if (!state.running) return; state.ts.push(performance.now()); requestAnimationFrame(loop); };
            requestAnimationFrame(loop);
          });
          await page.mouse.move(targetBox.x, targetBox.y);
          const mDragStart = await readM();
          await page.mouse.down();
          let mPrev = mDragStart;
          const start = Date.now();
          let windowIndex = 0;
          let lastWindowAt = start;
          let lastSliceIndex = 0;
          const sleep = ms => new Promise(r => setTimeout(r, ms));
          while (Date.now() - start < DURATION_S * 1000) {
            const el = (Date.now() - start) / 1000;
            const mx = targetBox.x + 170 * Math.sin(el * 2.2);
            const my = targetBox.y + 120 * Math.cos(el * 1.7);
            await page.mouse.move(mx, my);
            await sleep(14);
            const now = Date.now();
            if (now - lastWindowAt >= W * 1000) {
              const slice = await page.evaluate(from => { const a = window.__dragPerf.ts; return a.slice(from); }, lastSliceIndex);
              lastSliceIndex += slice.length;
              const mNext = await readM();
              const iv = [];
              for (let i = 1; i < slice.length; i++) iv.push(slice[i] - slice[i - 1]);
              const frames = Math.max(1, iv.length);
              windows.push({
                windowIndex: windowIndex++, durationS: Number(((now - lastWindowAt) / 1000).toFixed(3)), frames: iv.length,
                taskMsPerFrame: Number(((mNext.TaskDuration - mPrev.TaskDuration) * 1000 / frames).toFixed(2)),
                scriptMsPerFrame: Number(((mNext.ScriptDuration - mPrev.ScriptDuration) * 1000 / frames).toFixed(2)),
                recalcStyleMsPerFrame: Number(((mNext.RecalcStyleDuration - mPrev.RecalcStyleDuration) * 1000 / frames).toFixed(2)),
                layoutMsPerFrame: Number(((mNext.LayoutDuration - mPrev.LayoutDuration) * 1000 / frames).toFixed(2)),
                frameP50: summarizeFrames(iv).p50, frameP95: summarizeFrames(iv).p95,
              });
              const dCount = await page.locator('[data-node-id]').count();
              domCounts.push(dCount);
              mPrev = mNext; lastWindowAt = now;
            }
          }
          await page.mouse.up();
          const mDragEnd = await readM();
          const allTs = await page.evaluate(() => { window.__dragPerf.running = false; return window.__dragPerf.ts; });
          allIntervals = allTs.slice(1).map((t, i) => t - allTs[i]);
        }

        const frameSummary = summarizeFrames(allIntervals);
        const overallTaskMsPerFrame = (op === 'drag' && typeof mDragStart !== 'undefined' && typeof mDragEnd !== 'undefined') ? Number(((mDragEnd.TaskDuration - mDragStart.TaskDuration) * 1000 / Math.max(1, allIntervals.length)).toFixed(2)) : null;
        const taskPerFrame = windows.map(w => w.taskMsPerFrame).sort((a, b) => a - b);
        const recalcPerFrame = windows.map(w => w.recalcStyleMsPerFrame).sort((a, b) => a - b);
        const heapDeltaMB = heapSamples.length >= 2 ? Number(((heapSamples[heapSamples.length - 1] - heapSamples[0]) / 1024 ** 2).toFixed(2)) : null;
        const finalStats = await page.evaluate(() => window.__rcpPerf.stats());
        report.scaleTrials.push({
          targetNodes: nodeCount, targetEdges: edgeCount, totalNodes: stats.nodes, totalEdges: stats.edges,
          operation: op, repetition: rep,
          visibleDomNodesSampled: domCounts,
          frameIntervalsMs: frameSummary,
          mainThreadTaskMsPerFrame: { p50: pct(taskPerFrame, 0.5), p95: pct(taskPerFrame, 0.95), mean: Number((taskPerFrame.reduce((a, b) => a + b, 0) / Math.max(1, taskPerFrame.length)).toFixed(2)), overall: overallTaskMsPerFrame },
          recalcStyleMsPerFrame: { p50: pct(recalcPerFrame, 0.5), firstWindow: windows[0]?.recalcStyleMsPerFrame ?? 0, lastWindow: windows[windows.length - 1]?.recalcStyleMsPerFrame ?? 0 },
          heapStartEndDeltaMB: heapDeltaMB,
          committedRevisionsAfterDrag: finalStats.revision - stats.revision,
          windows,
        });
        process.stdout.write(`perf-headed: scale ${nodeCount}/${edgeCount} ${op} rep ${rep}/${REPS} done: frameP50=${frameSummary.p50}ms frameP95=${frameSummary.p95}ms taskMean=${report.scaleTrials[report.scaleTrials.length - 1].mainThreadTaskMsPerFrame.mean}ms\n`);
        report.scaleTrials[report.scaleTrials.length - 1].attempts = trialAttempts;
        checkpoint();
        await cdp.detach().catch(() => undefined);
        await context.close();
        break;
        } catch (trialErr) {
          const msg = String(trialErr && trialErr.message || trialErr).split('\n')[0];
          process.stdout.write(`perf-headed: trial ${nodeCount} ${op} rep ${rep} attempt ${trialAttempts} failed: ${msg}\n`);
          report.retriedTrials = report.retriedTrials || [];
          report.retriedTrials.push({ targetNodes: nodeCount, operation: op, repetition: rep, attempt: trialAttempts, error: msg, at: new Date().toISOString() });
          if (trialAttempts >= 3) throw trialErr;
          if (!browser.isConnected()) { browser = await chromium.launch(launchOpts); }
          await new Promise(r => setTimeout(r, 2000));
        }
        }
      }
    }
  }

  // Slider input-to-visible latency (gradient fixture).
  {
    const { context, page } = await newPerfPage();
    await page.goto(url, { waitUntil: 'networkidle' });
    // Use template creation via Home button for canonical gradient fixture.
    await page.locator('[data-template="gradient"]').first().click();
    await expectEditor(page);
    await page.evaluate(() => window.__rcpPerf.setCamera({ tx: 120, ty: 120, scale: 1 }));
    await page.waitForTimeout(500);
    const slider = page.locator('input[type="range"]').first();
    await slider.waitFor({ state: 'visible' });
    await page.evaluate(() => {
      const range = document.querySelector('input[type="range"]');
      const metric = document.querySelector('[data-metric-value="true"]');
      const s = { inputs: [], mutations: [] };
      window.__sliderLatency = s;
      range.addEventListener('input', e => s.inputs.push({ t: performance.now(), v: Number(e.target.value) }), true);
      const mo = new MutationObserver(() => s.mutations.push({ t: performance.now(), text: metric.textContent }));
      mo.observe(metric, { childList: true, characterData: true, subtree: true });
      window.__sliderMo = mo;
    });
    const box = await slider.boundingBox();
    for (let i = 0; i < 120; i++) {
      const frac = i % 2 === 0 ? 0.15 + (i % 20) * 0.035 : 0.85 - (i % 20) * 0.035;
      await page.mouse.click(box.x + 4 + frac * (box.width - 8), box.y + box.height / 2);
      await page.waitForTimeout(18);
    }
    await page.waitForTimeout(300);
    const lat = await page.evaluate(() => {
      window.__sliderMo.disconnect();
      const s = window.__sliderLatency;
      const lats = [];
      for (const m of s.mutations) {
        let best = null;
        for (let i = s.inputs.length - 1; i >= 0; i--) { if (s.inputs[i].t <= m.t) { best = s.inputs[i]; break; } }
        if (best) lats.push(m.t - best.t);
      }
      return lats;
    });
    report.additional.slider = { samples: summarizeFrames(lat), gateP95Ms: 50, status: summarizeFrames(lat).p95 <= 50 ? 'PASS' : 'FAIL', method: 'range input capture-phase event timestamp -> next DOM text mutation on bound [data-metric-value] via MutationObserver; 120 real mouse clicks across slider positions' };
    checkpoint();
    await context.close();
  }

  // 3D scene performance (30s) in headed mode.
  {
    const { context, page } = await newPerfPage();
    const doc = {
      schemaVersion: '0.1.0', id: 'perf-3d-headed', title: 'Perf 3D', revision: 0,
      nodes: {
        surf: { id: 'surf', type: '3d.surface', componentVersion: 1, parentId: null, transform: { x: 100, y: 100, width: 640, height: 460, rotation: 0 }, z: 1, locked: false, hidden: false, props: { label: 'Surface3D perf', resolution: 48 }, style: {}, bindings: {}, sourceIds: [] },
      },
      edges: {}, variables: {}, computations: {}, annotations: {}, assets: {}, sources: {}, theme: { preset: 'mist', overrides: {} },
      metadata: { createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
    };
    await page.evaluate(async d => { await window.__rcpPerf.loadDoc(d); }, doc);
    await page.evaluate(() => window.__rcpPerf.setCamera({ tx: 80, ty: 60, scale: 1 }));
    await page.waitForSelector('[data-node-type="3d.surface"] canvas, [data-node-type="3d.surface"] [data-3d-fallback]', { timeout: 30000 });
    const mode = await page.locator('[data-node-type="3d.surface"] [data-3d-mode], [data-node-type="3d.surface"] [data-3d-fallback]').first().evaluate(el => el.getAttribute('data-3d-mode') || 'fallback');
    const cdp3 = await page.context().newCDPSession(page);
    await cdp3.send('Performance.enable');
    const read3 = async () => Object.fromEntries((await cdp3.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));
    const m3Before = await read3();
    const res = await page.evaluate(async (seconds) => {
      const out = []; let last = null;
      const t0 = performance.now();
      while (performance.now() - t0 < Number(seconds) * 1000) {
        await new Promise(r => requestAnimationFrame(r));
        const now = performance.now();
        if (last !== null) out.push(now - last);
        last = now;
      }
      return out;
    }, THREE_D_S);
    const m3After = await read3();
    await cdp3.detach().catch(() => undefined);
    const fs3 = summarizeFrames(res);
    report.additional.threeD = { mode, durationS: THREE_D_S, frameIntervalsMs: fs3, mainThreadTaskMsPerFrame: fs3.count ? Number(((m3After.TaskDuration - m3Before.TaskDuration) * 1000 / fs3.count).toFixed(2)) : null, recalcStyleMsPerFrame: fs3.count ? Number(((m3After.RecalcStyleDuration - m3Before.RecalcStyleDuration) * 1000 / fs3.count).toFixed(2)) : null, canvasPresent: await page.locator('[data-node-type="3d.surface"] canvas').count() > 0 };
    checkpoint();
    await context.close();
  }

  // Dynamic computation benchmark: deep DAG recomputed on each committed variable update.
  {
    const { context, page } = await newPerfPage();
    const doc = {
      schemaVersion: '0.1.0', id: 'perf-dyn-headed', title: 'Perf dynamic', revision: 0,
      nodes: {}, edges: {}, variables: { x: { type: 'number', value: 1 } },
      computations: {}, annotations: {}, assets: {}, sources: {}, theme: { preset: 'mist', overrides: {} },
      metadata: { createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
    };
    let prev = 'x';
    for (let i = 1; i <= 24; i++) {
      const out = `v${i}`;
      doc.variables[out] = { type: 'number', value: 0 };
      doc.computations[`c${i}`] = { id: `c${i}`, op: 'math.expression', inputs: { expression: `${prev} * 1.01 + 0.5`, dependencies: [prev] }, outputs: [out] };
      prev = out;
    }
    doc.nodes.metric = { id: 'metric', type: 'display.metric', componentVersion: 1, parentId: null, transform: { x: 120, y: 120, width: 280, height: 110, rotation: 0 }, z: 1, locked: false, hidden: false, props: { label: 'Chain out', value: 0, precision: 4 }, bindings: { value: prev }, style: {}, sourceIds: [] };
    await page.evaluate(async d => { await window.__rcpPerf.loadDoc(d); }, doc);
    await page.evaluate(() => window.__rcpPerf.setCamera({ tx: 60, ty: 60, scale: 1 }));
    await page.waitForSelector('[data-node-id="metric"] [data-metric-value]', { timeout: 15000 });
    await page.waitForTimeout(400);

    const N = 300;
    const lat = [];
    let committedCount = 0;
    const tStart = Date.now();
    for (let i = 1; i <= N; i++) {
      const t0 = Date.now();
      await page.evaluate(async val => {
        await window.__rcpPerf.commitOps([{ op: 'replace', path: '/variables/x/value', value: val }]);
      }, i * 0.01);
      const committedAt = performance.now();
      // Wait until DOM reflects commit's revision render.
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
      lat.push({ commitMs: committedAt - t0, renderSettleMs: performance.now() - t0 });
      committedCount++;
    }
    const totalMs = Date.now() - tStart;
    const cS = lat.map(x => x.commitMs).sort((a, b) => a - b);
    const rS = lat.map(x => x.renderSettleMs).sort((a, b) => a - b);
    const rev = (await page.evaluate(() => window.__rcpPerf.doc().revision));
    report.additional.dynamicComputation = {
      chainLength: 24, commitsAttempted: N, revisionsApplied: rev - 0, wallMs: totalMs,
      commitRoundtripMs: { p50: pct(cS, 0.5), p95: pct(cS, 0.95), p99: pct(cS, 0.99) },
      commitToNextTwoRafMs: { p50: pct(rS, 0.5), p95: pct(rS, 0.95), p99: pct(rS, 0.99) },
      committedCount,
    };
    report.status = 'COMPLETE';
    checkpoint();
    await context.close();
  }
} catch (e) {
  report.status = 'ERROR';
  report.error = (e && e.stack) || String(e);
  checkpoint();
  process.stderr.write(`perf-headed ERROR: ${report.error}\n`);
  process.exitCode = 1;
} finally {
  await browser.close();
  server.kill();
}

async function expectEditor(page) {
  await page.waitForSelector('[data-rcp-viewport]', { timeout: 15000 });
}
