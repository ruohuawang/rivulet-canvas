const INLINE_CREATION_TOOLS = new Set(['canvas_create', 'canvas_create_intent', 'canvas_import']);

export function validateTurnOptions(args: Record<string, unknown>) {
  for (const key of ['continueAfterCreate', 'finishTurn']) {
    if (args[key] !== undefined && typeof args[key] !== 'boolean') throw new Error(key + ' must be a boolean');
  }
  if (args.continueAfterCreate === true && args.finishTurn === true) {
    throw new Error('continueAfterCreate and finishTurn cannot both be true');
  }
}

/** Completing the canvas workflow leaves the conversation free to respond. */
export function completeInlineCanvasWorkflow(toolName: string, data: Record<string, unknown>,
  exec?: { concludeTurn?: () => void }, continueAfterCreate = false, finishTurn = false): Record<string, unknown> {
  validateTurnOptions({ continueAfterCreate, finishTurn });
  if (!INLINE_CREATION_TOOLS.has(toolName) || data.presentation !== 'inline'
    || typeof data.id !== 'string' || (data.status !== undefined && !['created', 'committed', 'ready', 'success', 'ok'].includes(String(data.status)))) return data;
  const inlineData = { ...data };
  delete inlineData.exportHint;
  if (finishTurn) exec?.concludeTurn?.();
  return { ...inlineData, workflow: {
    complete: true, inlineReady: true, followUpRequired: continueAfterCreate,
    nextAction: finishTurn ? 'finish_and_respond' : continueAfterCreate ? 'continue_requested_work' : 'continue_normal_response',
  } };
}
