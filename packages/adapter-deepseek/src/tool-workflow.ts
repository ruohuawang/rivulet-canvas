const INLINE_CREATION_TOOLS = new Set(['canvas_create', 'canvas_create_intent', 'canvas_import']);

/** Add a machine-readable terminal state when a new inline canvas is ready. */
export function completeInlineCanvasWorkflow(toolName: string, data: Record<string, unknown>,
  exec?: { concludeTurn?: () => void }, continueAfterCreate = false): Record<string, unknown> {
  if (!INLINE_CREATION_TOOLS.has(toolName) || data.presentation !== 'inline') return data;

  const inlineData = { ...data };
  delete inlineData.exportHint;
  if (continueAfterCreate || data.status === 'pending' || data.status === 'preview') return inlineData;
  exec?.concludeTurn?.();

  return {
    ...inlineData,
    workflow: {
      complete: true,
      nextAction: 'finish_and_respond',
      inlineReady: true,
      followUpRequired: false,
    },
  };
}
