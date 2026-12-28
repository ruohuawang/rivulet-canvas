import type { Json, RcpDocument } from '@rcp/protocol';
import { recomputeDocument, type RecomputeResult } from './dag';

/**
 * Revision-tagged computation client. Uses a Web Worker in browsers and falls
 * back to main-thread execution in Node/SSR. Stale results are always dropped.
 */
export class ComputationClient {
  private worker: Worker | null = null;
  private jobSeq = 0;
  private latestIssued = new Map<string, number>();

  constructor(private readonly timeoutMs = 1000) {}

  private ensureWorker(): Worker | null {
    if (typeof Worker === 'undefined') return null;
    if (!this.worker) {
      this.worker = new Worker(new URL('./compute.worker.ts', import.meta.url), { type: 'module' });
    }
    return this.worker;
  }

  compute(doc: RcpDocument, overrides: Record<string, Json> = {}, changedVariables?: string[], budgetMs = 50): Promise<RecomputeResult> {
    const job = ++this.jobSeq;
    this.latestIssued.set(doc.id, job);
    const worker = this.ensureWorker();
    if (!worker) {
      return new Promise(resolve => {
        setTimeout(() => {
          const res = recomputeDocument(applyOverrides(doc, overrides), { changedVariables, budgetMs });
          resolve(res);
        }, 0);
      });
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        worker.terminate();
        this.worker = null;
        reject(new Error(`Computation worker aborted after ${this.timeoutMs}ms timeout`));
      }, this.timeoutMs);
      const handler = (ev: MessageEvent) => {
        if (ev.data?.job !== job) return;
        clearTimeout(timer);
        worker.removeEventListener('message', handler);
        if (this.latestIssued.get(doc.id) !== job) return; // stale result discarded
        resolve(ev.data.result as RecomputeResult);
      };
      worker.addEventListener('message', handler);
      worker.postMessage({ job, doc, overrides, changedVariables, budgetMs });
    });
  }

  dispose() {
    this.worker?.terminate();
    this.worker = null;
  }
}

function applyOverrides(doc: RcpDocument, overrides: Record<string, Json>): RcpDocument {
  const next = structuredClone(doc);
  for (const [k, v] of Object.entries(overrides)) if (next.variables[k]) next.variables[k].value = structuredClone(v);
  return next;
}
