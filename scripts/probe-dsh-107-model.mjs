import { createServer } from 'node:http';
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import path from 'node:path';

const eventsPath = path.resolve(process.env.RCP_DSH_PROBE_EVENTS_PATH
  ?? process.env.RCP_DSH_PROBE_EVIDENCE_PATH
  ?? (process.env.RCP_DSH_PROBE_DIR ? path.join(process.env.RCP_DSH_PROBE_DIR, 'probe-events.jsonl') : ''));
const dir = process.env.RCP_DSH_PROBE_DIR;
if (!eventsPath || !dir) throw new Error('RCP_DSH_PROBE_DIR or RCP_DSH_PROBE_EVENTS_PATH required');
mkdirSync(path.dirname(eventsPath), { recursive: true });

/** Only allow short, token-free outcome codes into the evidence log. */
function toolOutcome(content) {
  try {
    const value = JSON.parse(typeof content === 'string' ? content : JSON.stringify(content));
    if (value && typeof value === 'object') {
      if (typeof value.error?.code === 'string' && /^[A-Za-z0-9_.-]{1,64}$/.test(value.error.code)) return 'error:' + value.error.code;
      if (typeof value.ok === 'boolean') return value.ok;
    }
  } catch { /* non-JSON tool content */ }
  return 'other';
}

createServer(async (req, res) => {
  let text = '';
  for await (const chunk of req) text += chunk;
  let body;
  try { body = JSON.parse(text); } catch { res.writeHead(400); res.end(); return; }
  const messages = body.messages ?? [];
  const lastUser = messages.findLastIndex(m => m.role === 'user' && JSON.stringify(m.content).includes('RCP_MIXED'));
  const count = messages.slice(lastUser + 1).filter(m => m.role === 'tool').length;
  const available = (body.tools ?? []).some(t => t.function?.name === 'canvas_create_intent');
  const roles = messages.map(m => m.role);
  const event = {
    count,
    available,
    roles,
    toolErrors: messages.filter(m => m.role === 'tool').map(m => toolOutcome(m.content)),
  };
  appendFileSync(eventsPath, JSON.stringify(event) + '\n');
  assert.ok(existsSync(eventsPath), 'probe-events.jsonl must exist');
  if (count > 0) assert.ok(roles.includes('tool'), 'probe-events.jsonl must record tool calls');

  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
  const emit = delta => res.write('data: ' + JSON.stringify({
    id: 'chatcmpl-rcp', object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000),
    model: body.model, choices: [{ index: 0, ...delta }],
  }) + '\n\n');
  if (lastUser >= 0 && count < 2 && available) {
    emit({ delta: { role: 'assistant', content: count === 0 ? '文字 A' : '文字 B' }, finish_reason: null });
    emit({ delta: { tool_calls: [{ index: 0, id: 'call_mixed_' + count, type: 'function',
      function: { name: 'canvas_create_intent', arguments: JSON.stringify({
        intent: {
          version: 1, title: count === 0 ? 'Canvas A' : 'Canvas B',
          controls: [{ id: 'rate', type: 'slider', label: 'Rate', min: 0, max: 1, step: 0.1, default: 0.5 }],
          compute: [{ id: 'doubleRate', type: 'expression', expression: 'rate * 2' }],
          views: [{ id: 'metric', type: 'metric', label: 'Result', value: 'doubleRate' }],
        },
        presentation: 'inline',
      }) } }] }, finish_reason: null });
    emit({ delta: {}, finish_reason: 'tool_calls' });
  } else {
    emit({ delta: { role: 'assistant', content: '回答完成' }, finish_reason: null });
    emit({ delta: {}, finish_reason: 'stop' });
  }
  res.end('data: [DONE]\n\n');
}).listen(0, '127.0.0.1', function () {
  writeFileSync(path.join(dir, 'model-port'), String(this.address().port));
});
