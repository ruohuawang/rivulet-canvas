import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DocumentEngine } from '@rcp/core';

vi.mock('node:fs', async importOriginal => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return { ...actual, renameSync: vi.fn(actual.renameSync) };
});
import { persistDocument } from '../../packages/adapter-deepseek/src/plugin-store.js';

const dirs: string[] = [];
afterEach(() => {
  vi.mocked(fs.renameSync).mockRestore();
  delete process.env.RCP_STORE_DIR;
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('offline atomic persistence', () => {
  it('preserves the previous document and removes the temporary file when rename fails', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rcp-atomic-test-'));
    dirs.push(dir); process.env.RCP_STORE_DIR = dir;
    const file = path.join(dir, 'doc-test.json');
    fs.writeFileSync(file, JSON.stringify({ revision: 1 }));
    vi.mocked(fs.renameSync).mockImplementationOnce(() => { throw new Error('simulated rename failure'); });
    const engine = { readSync: () => ({ revision: 2 }) } as unknown as DocumentEngine;
    expect(() => persistDocument(engine, 'doc-test')).toThrow('simulated rename failure');
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ revision: 1 });
    expect(fs.readdirSync(dir)).toEqual(['doc-test.json']);
  });
});
