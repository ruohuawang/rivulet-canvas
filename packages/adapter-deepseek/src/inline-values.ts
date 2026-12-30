import type { Json, Variable } from '@rcp/protocol';

/** Values that an inline control can commit through the owner route. */
export function isInlineControlValue(variable: Variable | undefined, value: unknown): value is Json {
  if (!variable) return false;
  switch (variable.type) {
    case 'number': return typeof value === 'number' && Number.isFinite(value);
    case 'boolean': return typeof value === 'boolean';
    case 'string': return typeof value === 'string' && value.length <= 1024;
    case 'vector2': return Array.isArray(value) && value.length === 2
      && value.every(item => typeof item === 'number' && Number.isFinite(item));
    default: return false;
  }
}

export function sameInlineControlValue(left: Json, right: Json): boolean {
  if (Array.isArray(left) && Array.isArray(right)) return left[0] === right[0] && left[1] === right[1];
  return left === right;
}
