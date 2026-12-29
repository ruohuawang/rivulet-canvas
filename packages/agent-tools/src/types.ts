import type { DocumentEngine } from '@rcp/core';
import type { Json } from '@rcp/protocol';
import type { HostAdapter } from '@rcp/sdk';

export interface ToolErrorShape {
  code: string;
  message: string;
  retryable: boolean;
  details?: Json;
}

export class CanvasToolError extends Error {
  constructor(public readonly code: string, message: string, public readonly retryable = false, public readonly details?: Json) {
    super(message);
    this.name = 'CanvasToolError';
  }
  toJSON(): ToolErrorShape {
    return { code: this.code, message: this.message, retryable: this.retryable, ...(this.details !== undefined ? { details: this.details } : {}) };
  }
}

export interface ToolContext {
  engine: DocumentEngine;
  sessionId: string;
  allowedDocumentIds?: string[] | ((documentId: string, sessionId: string) => boolean);
  selection: Map<string, string[]>;
  selectionRevision: Map<string, number>;
  selectionCursor: Map<string, number>;
  host?: HostAdapter;
}

export interface CanvasTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  outputSchema: Record<string, unknown>;
  execute(args: Record<string, Json>, ctx: ToolContext): Promise<unknown>;
}

export interface ToolCallResult {
  ok: boolean;
  data?: Json;
  error?: ToolErrorShape;
}

export function checkDocumentAccess(ctx: ToolContext, id: string): void {
  const allow = ctx.allowedDocumentIds;
  if (Array.isArray(allow)) {
    if (!allow.includes(id)) throw new CanvasToolError('PERMISSION_DENIED', `Session ${ctx.sessionId} cannot access document "${id}"`, false, { documentId: id });
  } else if (typeof allow === 'function') {
    if (!allow(id, ctx.sessionId)) throw new CanvasToolError('PERMISSION_DENIED', `Session ${ctx.sessionId} cannot access document "${id}"`, false, { documentId: id });
  }
}

export function createToolContext(engine: DocumentEngine, sessionId = 'local-session', allowedDocumentIds?: ToolContext['allowedDocumentIds'], host?: HostAdapter): ToolContext {
  return { engine, sessionId, allowedDocumentIds, selection: new Map(), selectionRevision: new Map(), selectionCursor: new Map(), host };
}
