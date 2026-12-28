export type DirtyFlag = 'canvas' | 'svg' | 'dom' | 'camera' | 'selection' | 'ghost';
export type DirtyFlags = Set<DirtyFlag>;

/** requestAnimationFrame-coalesced render scheduler with dirty flags and DPR clamp. */
export class RenderScheduler {
  private dirty: DirtyFlags = new Set();
  private raf = 0;
  private stopped = false;
  private frameTimes: number[] = [];
  private lastFrameStart = 0;

  constructor(private readonly onFrame: (flags: DirtyFlags) => void, private readonly maxFrameSamples = 240) {}

  markDirty(...flags: DirtyFlag[]) {
    for (const f of flags) this.dirty.add(f);
    if (this.raf || this.stopped) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      const start = performance.now();
      const flags = new Set(this.dirty);
      this.dirty.clear();
      this.onFrame(flags);
      this.frameTimes.push(performance.now() - start);
      if (this.frameTimes.length > this.maxFrameSamples) this.frameTimes.shift();
    });
  }

  get devicePixelRatio(): number {
    return Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
  }

  frameStats(): { samples: number; p95Ms: number; maxMs: number } {
    if (!this.frameTimes.length) return { samples: 0, p95Ms: 0, maxMs: 0 };
    const sorted = [...this.frameTimes].sort((a, b) => a - b);
    const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
    return { samples: sorted.length, p95Ms: Number(p95.toFixed(2)), maxMs: Number(sorted[sorted.length - 1].toFixed(2)) };
  }

  markFrameStart() { this.lastFrameStart = performance.now(); }
  markFrameEnd() {
    const dt = performance.now() - this.lastFrameStart;
    if (dt > 0) {
      this.frameTimes.push(dt);
      if (this.frameTimes.length > this.maxFrameSamples) this.frameTimes.shift();
    }
  }

  stop() {
    this.stopped = true;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }
}
