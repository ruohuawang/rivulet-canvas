import type { Json, RcpDocument, Variable } from '@rcp/protocol';

function inRange(value: number, min?: number, max?: number, step?: number): boolean {
  if (min !== undefined && value < min || max !== undefined && value > max) return false;
  if (step !== undefined) {
    if (!Number.isFinite(step) || step <= 0) return false;
    const n = (value - (min ?? 0)) / step;
    if (Math.abs(n - Math.round(n)) > 1e-7 * Math.max(1, Math.abs(n))) return false;
  }
  return true;
}

export function isInlineControlValue(variable: Variable | undefined, value: unknown): value is Json {
  if (!variable) return false;
  switch (variable.type) {
    case 'number': return typeof value === 'number' && Number.isFinite(value)
      && inRange(value, variable.min, variable.max, variable.step);
    case 'boolean': return typeof value === 'boolean';
    case 'string': return typeof value === 'string' && value.length <= 1024;
    case 'vector2': return Array.isArray(value) && value.length === 2
      && value.every(item => typeof item === 'number' && Number.isFinite(item)
        && inRange(item, variable.min, variable.max));
    default: return false;
  }
}

/** Apply the same control constraints at the server boundary and in the card. */
export function isWritableInlineValue(doc: RcpDocument, id: string, value: unknown): value is Json {
  if (!Object.hasOwn(doc.variables, id) || !isInlineControlValue(doc.variables[id], value)) return false;
  if (Object.values(doc.computations).some(c => c.outputs.includes(id))) return false;
  const controls = Object.values(doc.nodes).filter(n => {
    const binding = n.type === 'control.switch' ? n.bindings.checked : n.bindings.value;
    return n.type.startsWith('control.') && binding === id;
  });
  if (!controls.length || controls.some(n => n.locked || n.hidden)) return false;
  for (const node of controls) {
    if (node.type === 'control.select') {
      if (typeof value !== 'string') return false;
      const optionsRef = node.bindings.options;
      const options = optionsRef ? doc.variables[optionsRef]?.value : node.props.options;
      if (!Array.isArray(options) || !options.includes(value as Json)) return false;
    } else if (node.type === 'control.slider' || node.type === 'control.knob') {
      if (typeof value !== 'number') return false;
      const limits: { min?: number; max?: number; step?: number } = {};
      for (const key of ['min', 'max', 'step'] as const) {
        const ref = node.bindings[key];
        const raw = ref ? doc.variables[ref]?.value : node.props[key];
        if (raw === undefined) continue;
        if (typeof raw !== 'number' || !Number.isFinite(raw)) return false;
        limits[key] = raw;
      }
      if (!inRange(value, limits.min, limits.max, limits.step)) return false;
    } else if (node.type === 'control.joystick2d' || node.type === 'control.point') {
      if (!Array.isArray(value) || value.some(v => typeof v !== 'number' || !inRange(v, -1, 1))) return false;
      if (node.type === 'control.joystick2d' && Math.hypot(Number(value[0]), Number(value[1])) > 1.0001) return false;
    } else if (node.type === 'control.switch') {
      if (typeof value !== 'boolean') return false;
    } else return false;
  }
  return true;
}

export function sameInlineControlValue(left: Json, right: Json): boolean {
  if (Array.isArray(left) && Array.isArray(right)) return left[0] === right[0] && left[1] === right[1];
  return left === right;
}
