import type { RcpDocument } from '@rcp/protocol';

export interface CanvasArtifactRef {
  kind: 'rivulet.canvas';
  protocolVersion: '0.1.0';
  documentId: string;
  revision: number;
  title: string;
  presentation: 'inline' | 'workspace';
  workspaceUrl: string;
  summary: string;
}

export interface CanvasContextEnvelope {
  schemaVersion: '0.1.0';
  documentId: string;
  revision: number;
  selectedIds: string[];
  snapshot: RcpDocument;
  state: Record<string, number | string | boolean | number[]>;
  summary: string;
}

export interface CanvasHostCapabilities {
  inlineInteractive: 'supported' | 'unsupported' | 'unknown';
  composerAttachment: 'supported' | 'unsupported' | 'unknown';
  clipboardRich: 'supported' | 'unsupported' | 'unknown';
  pluginManager: 'supported' | 'unsupported' | 'unknown';
  sessionEvents: 'supported' | 'unsupported' | 'unknown';
}
