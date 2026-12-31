/** Diagnostics for the compositional graphics compiler. Every error names the failing component field path. */
export class ComposeError extends Error {
  constructor(
    public readonly code: string,
    public readonly path: string,
    message: string,
    public readonly hint?: string,
  ) {
    super(message);
    this.name = 'ComposeError';
  }
}

export function fail(code: string, path: string, message: string, hint?: string): never {
  throw new ComposeError(code, path, message, hint);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}
