import Ajv2020, { type ValidateFunction } from 'ajv/dist/2020.js';

const ID_PATTERN = '^[A-Za-z0-9_-]{1,128}$';
const ajv = new Ajv2020({ allErrors: true, strict: false, validateFormats: false });

const schemas = {
  toolRequest: {
    type: 'object',
    required: ['name', 'args'],
    additionalProperties: false,
    properties: {
      name: { type: 'string', minLength: 1, maxLength: 64 },
      args: { type: 'object', maxProperties: 100 },
      sessionId: { type: 'string', pattern: ID_PATTERN },
      actorId: { type: 'string', pattern: ID_PATTERN },
    },
  },
  selection: {
    type: 'object',
    required: ['nodeIds'],
    additionalProperties: false,
    properties: {
      nodeIds: { type: 'array', maxItems: 10000, items: { type: 'string', pattern: ID_PATTERN } },
    },
  },
  previewAccept: {
    type: 'object',
    additionalProperties: false,
    properties: {
      selectedObjectKeys: { type: 'array', maxItems: 10000, items: { type: 'string', maxLength: 1024 } },
    },
  },
  transaction: {
    type: 'object',
    required: ['id', 'documentId', 'baseRevision', 'actorId', 'origin', 'operations'],
    additionalProperties: false,
    properties: {
      id: { type: 'string', pattern: ID_PATTERN },
      documentId: { type: 'string', pattern: ID_PATTERN },
      baseRevision: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
      actorId: { type: 'string', pattern: ID_PATTERN },
      origin: { enum: ['user', 'agent', 'import', 'system'] },
      operations: { type: 'array', minItems: 1, maxItems: 5000, items: { type: 'object' } },
    },
  },
  create: {
    type: 'object',
    additionalProperties: false,
    properties: {
      title: { type: 'string', minLength: 1, maxLength: 512 },
      document: { type: 'object', minProperties: 1 },
    },
  },
} as const;

export type RequestSchemaName = keyof typeof schemas;
const validators = new Map<RequestSchemaName, ValidateFunction>(
  (Object.entries(schemas) as [RequestSchemaName, (typeof schemas)[RequestSchemaName]][]).map(([name, schema]) => [name, ajv.compile(schema)]),
);

export function checkRequest(name: RequestSchemaName, value: unknown): { ok: true } | { ok: false; issues: string[] } {
  const validate = validators.get(name)!;
  if (validate(value)) return { ok: true };
  const issues = (validate.errors ?? []).slice(0, 8).map(e => `${e.instancePath || '/'} ${e.message ?? 'invalid'}`);
  return { ok: false, issues };
}
