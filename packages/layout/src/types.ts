/**
 * Shared contract types for the V0.7 adaptive layout / routing modules.
 * This package must stay free of DOM and React dependencies so the compiler
 * can run in a plain Node CLI.
 */

export interface Point {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type DiagnosticSeverity = 'error' | 'warning';

export interface Diagnostic {
  code: string;
  severity: DiagnosticSeverity;
  /** DSL / JSON path such as `/nodes/2/label` or `layout.nodes.planner`. */
  path: string;
  message: string;
  hint?: string;
}

export type SizingMode = 'auto' | 'fixed';

export type MeasureKind = 'node' | 'group' | 'control' | 'view' | 'chart' | 'metric' | 'plot' | 'title';

export interface MeasureSpec {
  kind: MeasureKind;
  /** Semantic variant, e.g. card, text, slider, line_chart, function_plot, metric. */
  variant?: string;
  label?: string;
  description?: string;
  /** Explicit size used when sizing === 'fixed' (or when provided as a hint). */
  width?: number;
  height?: number;
  sizing?: SizingMode;
  fontSize?: number;
  titleFontSize?: number;
  lineHeight?: number;
  padding?: number;
  minWidth?: number;
  maxWidth?: number;
  minHeight?: number;
}

export type LayoutDirection = 'LR' | 'TB' | 'dashboard';

export interface LayoutNode {
  id: string;
  size: Size;
  group?: string;
  locked?: boolean;
  /** Manual world position. Honoured when `locked` is true. */
  position?: Point;
  /** Dashboard ordering hint (controls first, then views). */
  order?: number;
  kind?: 'node' | 'control' | 'view';
}

export interface LayoutGroup {
  id: string;
  label?: string;
  parent?: string;
}

export interface LayoutEdge {
  id: string;
  from: string;
  to: string;
}

export interface LayoutSpacing {
  /** Gap between sibling nodes. Default 24. */
  node?: number;
  /** Gap between groups. Default 48. */
  group?: number;
  /** Gap between hierarchy layers. Default 64. */
  layer?: number;
}

export interface LayoutInput {
  direction: LayoutDirection;
  nodes: LayoutNode[];
  groups: LayoutGroup[];
  edges: LayoutEdge[];
  spacing?: LayoutSpacing;
  /** Dashboard grid columns. Default 3. */
  columns?: number;
  /** Inner padding of group boxes. Defaults: group 16, title 38 (header + 12px clearance). */
  padding?: { group?: number; title?: number };
}

export interface LayoutResult {
  /** World rectangles of laid out nodes keyed by node id. */
  nodes: Record<string, Rect & { group?: string }>;
  /** Bounding boxes of groups keyed by group id. */
  groups: Record<string, Rect>;
  direction: LayoutDirection;
  warnings: Diagnostic[];
}

export type PortSide = 'left' | 'right' | 'top' | 'bottom';

export interface RouteNode {
  id: string;
  rect: Rect;
  group?: string;
}

export interface RouteEdge {
  id: string;
  source: { nodeId: string; portId?: string };
  target: { nodeId: string; portId?: string };
  kind?: 'data' | 'control';
  /** Locked edges with manualPoints keep their path untouched. */
  locked?: boolean;
  manualPoints?: Point[];
}

export interface RouteInput {
  nodes: RouteNode[];
  edges: RouteEdge[];
  /** Clearance between a path and unrelated node rectangles. Default 8. */
  clearance?: number;
  /** Group ids. Groups are never treated as solid obstacles. */
  groupIds?: string[];
}

export interface RoutedEdge {
  id: string;
  /** Orthogonal world-space polyline. First point lies on the source node boundary, last on the target boundary. */
  points: Point[];
  sourceSide: PortSide;
  targetSide: PortSide;
  /** True when the router produced a verified obstacle-free path. */
  routed: boolean;
  warnings: Diagnostic[];
}

export interface RouteResult {
  edges: Record<string, RoutedEdge>;
  warnings: Diagnostic[];
}

/** Deterministic text measurement result used by node sizing. */
export interface TextMetrics {
  width: number;
  height: number;
  lines: string[];
}
