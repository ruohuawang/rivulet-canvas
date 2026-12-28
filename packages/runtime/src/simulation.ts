export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface SimulationState {
  time: number;
  playing: boolean;
  seed: number;
  dt: number;
}

/**
 * Fixed-step deterministic clock. Intermediate frames are returned to callers
 * as transient state and never written to the document transaction history.
 */
export class FixedStepClock {
  state: SimulationState;
  constructor(init: Partial<SimulationState> = {}) {
    this.state = { time: init.time ?? 0, playing: init.playing ?? false, seed: init.seed ?? 42, dt: init.dt ?? 1 / 60 };
  }
  play() { this.state.playing = true; }
  pause() { this.state.playing = false; }
  step() { this.state.time = Number((this.state.time + this.state.dt).toFixed(9)); }
  reset() { this.state.time = 0; this.state.playing = false; }
  advanceRealTime(elapsedSeconds: number): number {
    if (!this.state.playing) return 0;
    const maxSteps = 8;
    const steps = Math.min(maxSteps, Math.max(1, Math.floor(elapsedSeconds / this.state.dt)));
    for (let i = 0; i < steps; i++) this.step();
    return steps;
  }
}
