import { getStroke } from 'perfect-freehand';
import type { Camera, RcpDocument } from '@rcp/protocol';
import { SpatialIndex } from '@rcp/scene';

/** Canvas 2D layer for batched ink strokes and decorative non-interactive primitives. */
export function drawCanvasLayer(
  canvas: HTMLCanvasElement,
  doc: RcpDocument,
  camera: Camera,
  viewport: { width: number; height: number },
  dpr = 2,
): void {
  const ratio = Math.min(2, dpr);
  const width = Math.max(1, Math.round(viewport.width * ratio));
  const height = Math.max(1, Math.round(viewport.height * ratio));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, viewport.width, viewport.height);

  const index = new SpatialIndex();
  index.rebuild(doc);
  const visible = new Set(index.viewportIds(camera, viewport));
  const strokes = Object.values(doc.nodes).filter(n => n.type === 'primitive.stroke' && !n.hidden && visible.has(n.id)).sort((a, b) => a.z - b.z);
  ctx.save();
  ctx.translate(camera.tx, camera.ty);
  ctx.scale(camera.scale, camera.scale);
  const color = getComputedStyle(canvas).getPropertyValue('--rc-text').trim() || '#24332D';
  for (const node of strokes) {
    const pts = Array.isArray(node.props.points) ? node.props.points as number[][] : [];
    if (pts.length < 2) continue;
    const outline = getStroke(pts, {
      size: Number(node.props.size ?? 4),
      thinning: Number(node.props.thinning ?? 0.5),
      smoothing: Number(node.props.smoothing ?? 0.5),
    });
    ctx.beginPath();
    ctx.fillStyle = typeof node.props.color === 'string' ? node.props.color : color;
    ctx.globalAlpha = Number(node.props.opacity ?? 1);
    outline.forEach((p, i) => { if (i === 0) ctx.moveTo(node.transform.x + p[0], node.transform.y + p[1]); else ctx.lineTo(node.transform.x + p[0], node.transform.y + p[1]); });
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}
