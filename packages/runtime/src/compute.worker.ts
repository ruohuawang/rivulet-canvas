/// <reference lib="webworker" />
import type { RcpDocument } from '@rcp/protocol';
import { recomputeDocument } from './dag';

self.onmessage = (ev: MessageEvent<{ job: number; doc: RcpDocument; overrides: Record<string, import('@rcp/protocol').Json>; changedVariables?: string[]; budgetMs?: number }>) => {
  const { job, doc, overrides, changedVariables, budgetMs } = ev.data;
  const temp = structuredClone(doc);
  for (const [k, v] of Object.entries(overrides)) if (temp.variables[k]) temp.variables[k].value = v;
  const result = recomputeDocument(temp, { changedVariables, budgetMs });
  (self as unknown as Worker).postMessage({ job, result });
};
