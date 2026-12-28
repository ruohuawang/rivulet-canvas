import type { Json, RcpDocument } from '@rcp/protocol';

export interface PortDefinition {
  id: string;
  direction: 'in' | 'out' | 'bidirectional';
  side?: 'top' | 'right' | 'bottom' | 'left' | 'auto';
  offset?: number;
  maxConnections?: number;
  label?: string;
  dataType?: 'number' | 'boolean' | 'string' | 'vector2' | 'array' | 'any';
}

export interface FieldDefinition {
  key: string;
  label: string;
  kind: 'text' | 'textarea' | 'number' | 'color' | 'boolean' | 'select' | 'json';
  options?: string[];
  min?: number;
  max?: number;
  step?: number;
  placeholder?: string;
}

export interface ComponentCapabilities {
  selectable: boolean;
  resizable: boolean;
  rotatable: boolean;
  connectable: boolean;
  editable: boolean;
  lazy?: boolean;
  needsWebGL?: boolean;
}

export interface ComponentDefinition {
  type: string;
  version: number;
  category: 'primitive' | 'text' | 'control' | 'chart' | 'math' | 'simulation' | 'workflow' | '3d' | 'nn';
  label: string;
  defaultSize: { width: number; height: number };
  propsSchema: Record<string, unknown>;
  defaultProps: Record<string, Json>;
  ports: PortDefinition[];
  editableFields: FieldDefinition[];
  render?: (context: unknown) => unknown;
  summarize: (node: import('@rcp/protocol').RcpNode, props: Record<string, Json>) => string;
  migrate?: (props: Record<string, Json>, fromVersion: number) => Record<string, Json>;
  capabilities: ComponentCapabilities;
}

export interface HostCapabilities {
  tools: boolean;
  inlineView: boolean;
  workspace: boolean;
  composer: boolean;
  events: boolean;
  /** Optional human-readable fallback reasons for unsupported capabilities. */
  fallbacks?: Partial<Record<keyof Omit<HostCapabilities, 'fallbacks'>, string>>;
}

/** Rivulet-owned host contract. Never assume these names are official DeepSeek API names. */
export interface HostAdapter {
  capabilities(): Promise<HostCapabilities>;
  registerTools(tools: unknown[]): Promise<() => void>;
  openCanvas(ref: { id: string; revision: number; mode: 'inline' | 'workspace' }): Promise<void>;
  sendContext(context: Json): Promise<void>;
  onSessionEvent(handler: (event: Json) => void): () => void;
}

export interface DocumentStore {
  read(id: string): Promise<RcpDocument>;
  commit(tx: import('@rcp/protocol').Transaction): Promise<{ revision: number }>;
  subscribe(id: string, listener: (event: Json) => void): () => void;
}

export interface CollaborationTransport {
  connect(documentId: string): Promise<void>;
  send(operations: Json[]): Promise<void>;
  subscribe(handler: (operations: Json[]) => void): () => void;
  disconnect(): void;
}

export interface SourceProvider {
  fetch(sourceId: string, signal: AbortSignal): Promise<{ snapshot: Json; retrievedAt: string }>;
}

export interface ExternalDataPolicy {
  allowedHosts?: string[];
  allowLocalTrusted?: boolean;
  maxBytes: number;
  timeoutMs: number;
  maxRequestsPerMinute: number;
  authorized: boolean;
}

/** Returns a reason string when a URL is forbidden, or null when allowed. */
export function validateExternalUrl(raw: string, policy: ExternalDataPolicy): string | null {
  if (!policy.authorized) return 'External data access is not authorized by the user';
  let url: URL;
  try { url = new URL(raw); } catch { return 'Malformed URL'; }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return `Protocol "${url.protocol}" is not allowed`;
  const host = url.hostname.toLowerCase();
  const isLocal = host === 'localhost' || host === '0.0.0.0' || host === '::1' || host.endsWith('.localhost')
    || /^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host)
    || /^169\.254\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    || /^\[?::(ffff:)?[0-9a-f]*:/i.test(host) || host.includes('%');
  if (isLocal && !(policy.allowLocalTrusted && policy.allowedHosts?.includes(host))) {
    return `Private/local network host "${host}" is forbidden`;
  }
  if (policy.allowedHosts && !policy.allowedHosts.includes(host)) return `Host "${host}" is not in the authorized allowlist`;
  if (url.username || url.password) return 'Credentials in URLs are forbidden';
  return null;
}
export * from './canvas-contracts';

/** Presentation references never own a second document. */
export interface ArtifactRef {
  documentId: string;
  revision: number;
  presentation: 'inline' | 'workspace' | 'standalone';
  selection?: string[];
}

export interface ContextEnvelope {
  version: '1';
  documentId: string;
  revision: number;
  selectionIds: string[];
  variables: Record<string, Json>;
  computationSummary: Json;
  dependencyIds: string[];
  readableSummary: string;
}

/** Renderer-only discriminated union. The canonical document remains RCP. */
export type ContentBlock =
  | { kind: 'markdown'; id: string; source: string }
  | { kind: 'math'; id: string; latex: string; display: boolean }
  | { kind: 'chart' | 'control'; id: string; componentId: string }
  | { kind: 'scene'; id: string; sceneId: string; mode: 'preview' | 'editable' }
  | { kind: 'asset'; id: string; assetId: string }
  | { kind: 'steps'; id: string; title: string; items: { title: string; description: string }[] }
  | { kind: 'comparison'; id: string; title: string; items: { title: string; detail: string; rating: string; value: number }[] }
  | { kind: 'books'; id: string; title: string; items: { title: string; author: string; description: string; highlights: string[]; assetId?: string }[] };
