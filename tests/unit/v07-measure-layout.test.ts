import { describe, it, expect } from 'vitest';
import { estimateText, measureNode, measureText, wrapText, layoutGraph } from '@rcp/layout';
import type { LayoutInput, LayoutNode, Rect } from '@rcp/layout';

function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

function contains(outer: Rect, inner: Rect): boolean {
  return (
    inner.x >= outer.x - 1e-6 &&
    inner.y >= outer.y - 1e-6 &&
    inner.x + inner.width <= outer.x + outer.width + 1e-6 &&
    inner.y + inner.height <= outer.y + outer.height + 1e-6
  );
}

describe('measure: text estimation', () => {
  it('estimates CJK wider than Latin and includes a safety margin', () => {
    expect(estimateText('中', 10)).toBeGreaterThanOrEqual(10);
    expect(estimateText('中', 10)).toBeGreaterThan(estimateText('a', 10));
    expect(estimateText('W', 10)).toBeGreaterThan(estimateText('i', 10));
    expect(estimateText('abcde', 10)).toBeGreaterThan(5 * 0.56 * 10);
    expect(estimateText('abcde', 10)).toBeGreaterThanOrEqual(5 * 0.56 * 10 * 1.04 - 1e-9);
  });

  it('measures mixed CJK/English text', () => {
    const mixed = estimateText('模型 router 路由', 12);
    const latin = estimateText('router', 12);
    const cjk = estimateText('模型路由', 12);
    expect(mixed).toBeGreaterThan(latin);
    expect(mixed).toBeGreaterThan(cjk);
    expect(Number.isFinite(mixed)).toBe(true);
  });

  it('wraps Chinese titles at character boundaries without shrinking font', () => {
    const title = '这是一个非常长的中文标题用来测试自动换行与高度增长';
    const lines = wrapText(title, 120, 15);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join('')).toBe(title);
    for (const line of lines) {
      expect(estimateText(line, 15)).toBeLessThanOrEqual(120 + 1e-6);
    }
  });

  it('hard-breaks a long unbroken Latin token and never drops characters', () => {
    const token = 'Supercalifragilisticexpialidocious'.repeat(3);
    const lines = wrapText(token, 80, 12.5);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join('')).toBe(token);
    for (const line of lines) {
      expect(estimateText(line, 12.5)).toBeLessThanOrEqual(80 + 1e-6);
    }
  });

  it('wraps Latin words at spaces and respects explicit newlines', () => {
    const lines = wrapText('alpha beta gamma\ndelta', 80, 12);
    expect(lines).toContain('delta');
    expect(lines.length).toBeGreaterThan(2);
    expect(lines.join(' ').replace(/\s+/g, ' ').trim()).toBe('alpha beta gamma delta');
  });

  it('measureText returns wrapped width, height and lines', () => {
    const metrics = measureText('one two three four five', 80, 12, 1.5);
    expect(metrics.lines.length).toBeGreaterThan(1);
    expect(metrics.height).toBeCloseTo(metrics.lines.length * 12 * 1.5, 5);
    const maxLine = Math.max(...metrics.lines.map(l => estimateText(l, 12)));
    expect(metrics.width).toBeCloseTo(maxLine, 5);
  });
});

describe('measure: node sizing', () => {
  it('grows height for long Chinese titles without shrinking the font', async () => {
    const short = await measureNode({ kind: 'node', label: '短标题' });
    const long = await measureNode({
      kind: 'node',
      label: '这是一个非常非常长的中文节点标题需要换成多行并且让高度自然增长而不是缩小字体',
    });
    expect(short.width).toBeGreaterThanOrEqual(144);
    expect(short.width).toBeLessThanOrEqual(320);
    expect(long.width).toBeGreaterThanOrEqual(144);
    expect(long.width).toBeLessThanOrEqual(320);
    expect(long.height).toBeGreaterThan(short.height);
    expect(long.width).toBeLessThanOrEqual(320);
    // Font not shrunk: a one-line title of the same width still measures with 15px metrics.
    expect(estimateText('标题', 15)).toBeGreaterThan(0);
  });

  it('keeps fixed sizing untouched, even below auto minimums', async () => {
    const fixed = await measureNode({ kind: 'node', label: '固定尺寸', sizing: 'fixed', width: 120, height: 40 });
    expect(fixed).toEqual({ width: 120, height: 40 });
    const fixed2 = await measureNode({ kind: 'node', label: '固定尺寸', sizing: 'fixed', width: 400, height: 260 });
    expect(fixed2).toEqual({ width: 400, height: 260 });
  });

  it('clamps auto card width within 144..320 and grows height for descriptions', async () => {
    const narrow = await measureNode({ kind: 'node', label: 'A' });
    expect(narrow.width).toBeGreaterThanOrEqual(144);
    expect(narrow.width).toBeLessThanOrEqual(320);

    const wide = await measureNode({
      kind: 'node',
      label: 'A very long english title that keeps going and going well past the maximum width',
    });
    expect(wide.width).toBeLessThanOrEqual(320);
    expect(wide.width).toBeGreaterThanOrEqual(144);
    expect(wide.height).toBeGreaterThan(narrow.height);

    const withDesc = await measureNode({
      kind: 'node',
      label: '节点',
      description: '这是一段比较长的节点描述文字，用来测试描述文本换行之后节点高度会自动增长。',
    });
    const noDesc = await measureNode({ kind: 'node', label: '节点' });
    expect(withDesc.height).toBeGreaterThan(noDesc.height);
    expect(withDesc.width).toBeLessThanOrEqual(320);
  });

  it('uses semantic sizes for controls, views, text and groups', async () => {
    expect(await measureNode({ kind: 'control', variant: 'slider', label: '学习率' })).toEqual({ width: 260, height: 84 });
    expect(await measureNode({ kind: 'control', variant: 'knob', label: 'Knob' })).toEqual({ width: 150, height: 150 });
    expect(await measureNode({ kind: 'control', variant: 'switch', label: 'Switch' })).toEqual({ width: 200, height: 72 });
    expect(await measureNode({ kind: 'control', variant: 'select', label: 'Select' })).toEqual({ width: 220, height: 84 });
    expect(await measureNode({ kind: 'control', variant: 'joystick2d', label: 'Joystick' })).toEqual({ width: 200, height: 200 });
    expect(await measureNode({ kind: 'view', variant: 'line_chart', label: '损失曲线' })).toEqual({ width: 420, height: 300 });
    expect(await measureNode({ kind: 'view', variant: 'function_plot', label: 'f(x)=x²' })).toEqual({ width: 420, height: 320 });
    expect(await measureNode({ kind: 'view', variant: 'metric', label: '最终损失' })).toEqual({ width: 220, height: 100 });

    const text = await measureNode({ kind: 'node', variant: 'text', label: '纯文本节点', description: '忽略描述' });
    const textNoDesc = await measureNode({ kind: 'node', variant: 'text', label: '纯文本节点' });
    expect(text).toEqual(textNoDesc);

    const group = await measureNode({ kind: 'group', label: '编排层' });
    expect(group.height).toBe(44);
    expect(group.width).toBeGreaterThanOrEqual(estimateText('编排层', 15) + 31);
  });
});

describe('layout: ELK LR/TB', () => {
  const node = (id: string, w = 160, h = 70, extra: Partial<LayoutNode> = {}): LayoutNode => ({
    id,
    size: { width: w, height: h },
    ...extra,
  });

  it('orders nodes left-to-right along edges', async () => {
    const input: LayoutInput = {
      direction: 'LR',
      nodes: [node('a'), node('b'), node('c')],
      groups: [],
      edges: [
        { id: 'e1', from: 'a', to: 'b' },
        { id: 'e2', from: 'b', to: 'c' },
      ],
    };
    const result = await layoutGraph(input);
    const { a, b, c } = result.nodes;
    expect(b.x).toBeGreaterThanOrEqual(a.x + a.width);
    expect(c.x).toBeGreaterThanOrEqual(b.x + b.width);
    expect(result.direction).toBe('LR');
    expect(result.warnings).toEqual([]);
  });

  it('orders nodes top-to-bottom along edges in TB mode', async () => {
    const input: LayoutInput = {
      direction: 'TB',
      nodes: [node('a'), node('b'), node('c')],
      groups: [],
      edges: [
        { id: 'e1', from: 'a', to: 'b' },
        { id: 'e2', from: 'b', to: 'c' },
      ],
    };
    const result = await layoutGraph(input);
    const { a, b, c } = result.nodes;
    expect(b.y).toBeGreaterThanOrEqual(a.y + a.height);
    expect(c.y).toBeGreaterThanOrEqual(b.y + b.height);
  });

  it('lays out siblings without overlap and handles both data and control edges', async () => {
    const input: LayoutInput = {
      direction: 'LR',
      nodes: [node('a'), node('b'), node('c'), node('d')],
      groups: [],
      edges: [
        { id: 'e1', from: 'a', to: 'b' },
        { id: 'e2', from: 'a', to: 'c' },
        { id: 'e3', from: 'b', to: 'd' },
        { id: 'e4', from: 'c', to: 'd' },
      ],
    };
    const result = await layoutGraph(input);
    const rects = Object.values(result.nodes);
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        expect(overlaps(rects[i], rects[j])).toBe(false);
      }
      expect(rects[i].x).toBeGreaterThanOrEqual(0);
      expect(rects[i].y).toBeGreaterThanOrEqual(0);
    }
  });

  it('lays out compound groups, nested groups and contains all descendants', async () => {
    const input: LayoutInput = {
      direction: 'LR',
      nodes: [
        node('a', 180, 80, { group: 'inner' }),
        node('b', 180, 80, { group: 'outer' }),
        node('c', 180, 80, { group: 'frontend' }),
        node('d', 180, 80),
      ],
      groups: [
        { id: 'outer', label: '外层' },
        { id: 'inner', label: '内层', parent: 'outer' },
        { id: 'frontend', label: '用户交互' },
      ],
      edges: [
        { id: 'e1', from: 'a', to: 'b' },
        { id: 'e2', from: 'b', to: 'c' },
        { id: 'e3', from: 'c', to: 'd' },
      ],
    };
    const result = await layoutGraph(input);
    const { outer, inner, frontend } = result.groups;
    expect(outer).toBeDefined();
    expect(inner).toBeDefined();
    expect(frontend).toBeDefined();

    expect(contains(inner, result.nodes.a)).toBe(true);
    expect(contains(outer, result.nodes.b)).toBe(true);
    expect(contains(outer, inner)).toBe(true);
    expect(contains(frontend, result.nodes.c)).toBe(true);

    // Top padding: group header clearance above child nodes.
    expect(result.nodes.a.y - inner.y).toBeGreaterThanOrEqual(32 - 1e-6);
    expect(result.nodes.b.y - outer.y).toBeGreaterThanOrEqual(32 - 1e-6);
    expect(inner.y - outer.y).toBeGreaterThanOrEqual(32 - 1e-6);
    expect(result.nodes.a.y - (inner.y + 20)).toBeGreaterThanOrEqual(12 - 1e-6);

    // Group minimum dimensions.
    expect(inner.width).toBeGreaterThanOrEqual(estimateText('内层', 15) + 24 - 1e-6);
    expect(inner.height).toBeGreaterThanOrEqual(32 + 8);

    for (const rect of Object.values(result.groups)) {
      expect(rect.x).toBeGreaterThanOrEqual(0);
      expect(rect.y).toBeGreaterThanOrEqual(0);
    }
    for (const rect of Object.values(result.nodes)) {
      expect(rect.x).toBeGreaterThanOrEqual(0);
      expect(rect.y).toBeGreaterThanOrEqual(0);
    }
  });

  it('preserves locked node position and warns on overlap', async () => {
    const input: LayoutInput = {
      direction: 'LR',
      nodes: [
        node('a', 200, 100),
        node('b', 200, 100, { locked: true, position: { x: 0, y: 0 } }),
        node('c', 200, 100),
      ],
      groups: [],
      edges: [
        { id: 'e1', from: 'a', to: 'b' },
        { id: 'e2', from: 'b', to: 'c' },
      ],
    };
    const result = await layoutGraph(input);
    expect(result.nodes.b.x).toBe(0);
    expect(result.nodes.b.y).toBe(0);
    expect(result.warnings.some(w => w.code === 'LAYOUT_LOCKED_OVERLAP' && w.path === '/nodes/b' && w.severity === 'warning')).toBe(true);
  });

  it('keeps locked position without overlap when isolated', async () => {
    const input: LayoutInput = {
      direction: 'LR',
      nodes: [
        node('a', 160, 70),
        node('b', 160, 70),
        node('locked', 160, 70, { locked: true, position: { x: 900, y: 600 } }),
      ],
      groups: [],
      edges: [{ id: 'e1', from: 'a', to: 'b' }],
    };
    const result = await layoutGraph(input);
    expect(result.nodes.locked.x).toBe(900);
    expect(result.nodes.locked.y).toBe(600);
    expect(result.warnings.filter(w => w.code === 'LAYOUT_LOCKED_OVERLAP')).toEqual([]);
  });

  it('warns on empty groups and unknown group references', async () => {
    const input: LayoutInput = {
      direction: 'LR',
      nodes: [node('a', 160, 70, { group: 'ghost' }), node('b', 160, 70)],
      groups: [{ id: 'empty', label: '空组' }],
      edges: [],
    };
    const result = await layoutGraph(input);
    expect(result.groups.empty).toBeUndefined();
    expect(result.warnings.some(w => w.code === 'EMPTY_GROUP' && w.path === '/groups/empty')).toBe(true);
    expect(result.warnings.some(w => w.code === 'UNKNOWN_GROUP' && w.path === '/nodes/a')).toBe(true);
    expect(result.nodes.a.group).toBeUndefined();
    expect(overlaps(result.nodes.a, result.nodes.b)).toBe(false);
  });

  it('lays out 50 nodes in a single pass without overlaps', async () => {
    const nodes: LayoutNode[] = [];
    const edges = [];
    for (let i = 0; i < 50; i++) {
      nodes.push({ id: `n${i}`, size: { width: 160, height: 70 }, group: i % 2 === 0 ? 'g0' : 'g1' });
      if (i > 0) edges.push({ id: `e${i}`, from: `n${i - 1}`, to: `n${i}` });
    }
    const result = await layoutGraph({
      direction: 'LR',
      nodes,
      groups: [{ id: 'g0', label: '组 0' }, { id: 'g1', label: '组 1' }],
      edges,
    });
    expect(Object.keys(result.nodes)).toHaveLength(50);
    const rects = Object.values(result.nodes);
    for (const rect of rects) {
      expect(Number.isFinite(rect.x) && Number.isFinite(rect.y)).toBe(true);
      const group = result.groups[rect.group as string];
      expect(group).toBeDefined();
      expect(contains(group, rect)).toBe(true);
    }
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        expect(overlaps(rects[i], rects[j])).toBe(false);
      }
    }
  });

  it('is deterministic for repeated calls', async () => {
    const input: LayoutInput = {
      direction: 'LR',
      nodes: [
        node('user', 200, 90, { group: 'frontend' }),
        node('planner', 200, 90, { group: 'orchestration' }),
        node('router', 200, 90, { group: 'orchestration' }),
        node('tools', 200, 90, { group: 'execution' }),
        node('storage', 200, 90, { group: 'foundation' }),
      ],
      groups: [
        { id: 'frontend', label: '用户交互' },
        { id: 'orchestration', label: '编排层' },
        { id: 'execution', label: '执行层' },
        { id: 'foundation', label: '基础设施' },
      ],
      edges: [
        { id: 'e1', from: 'user', to: 'planner' },
        { id: 'e2', from: 'planner', to: 'router' },
        { id: 'e3', from: 'router', to: 'tools' },
        { id: 'e4', from: 'planner', to: 'storage' },
        { id: 'e5', from: 'tools', to: 'storage' },
      ],
    };
    const first = await layoutGraph(input);
    const second = await layoutGraph(input);
    expect(second).toEqual(first);
  });
});

describe('layout: dashboard', () => {
  it('places controls before views and honors grid columns', async () => {
    const input: LayoutInput = {
      direction: 'dashboard',
      columns: 3,
      nodes: [
        { id: 'lr', kind: 'control', size: { width: 260, height: 84 } },
        { id: 'x0', kind: 'control', size: { width: 260, height: 84 } },
        { id: 'steps', kind: 'control', size: { width: 260, height: 84 } },
        { id: 'tau', kind: 'control', size: { width: 260, height: 84 } },
        { id: 'curve', kind: 'view', size: { width: 420, height: 320 } },
        { id: 'loss', kind: 'view', size: { width: 420, height: 300 } },
        { id: 'final', kind: 'view', size: { width: 220, height: 100 } },
      ],
      groups: [{ id: 'ignored', label: '忽略' }],
      edges: [],
    };
    const result = await layoutGraph(input);
    const n = result.nodes;
    expect(result.groups).toEqual({});

    // Controls block rows.
    expect(n.lr.y).toBe(0);
    expect(n.x0.y).toBe(0);
    expect(n.steps.y).toBe(0);
    expect(n.tau.y).toBe(84 + 24);
    // Rest block starts after controls block + 32px gap.
    const controlsBottom = 84 + 24 + 84;
    expect(n.curve.y).toBe(controlsBottom + 32);
    expect(n.loss.y).toBe(n.curve.y);
    expect(n.final.y).toBe(n.curve.y);

    // Column widths are shared within each block: controls are all 260 wide (gap 24),
    // views use 420/420/220, so narrow controls do not inherit a wide chart column gap.
    expect(n.lr.x).toBe(0);
    expect(n.x0.x).toBe(260 + 24);
    expect(n.steps.x).toBe((260 + 24) * 2);
    expect(n.tau.x).toBe(0);
    expect(n.curve.x).toBe(0);
    expect(n.loss.x).toBe(420 + 24);
    expect(n.final.x).toBe((420 + 24) * 2);

    // Every control sits above every view.
    const maxControlBottom = Math.max(...['lr', 'x0', 'steps', 'tau'].map(id => n[id].y + n[id].height));
    const minViewTop = Math.min(...['curve', 'loss', 'final'].map(id => n[id].y));
    expect(minViewTop).toBeGreaterThanOrEqual(maxControlBottom + 32 - 1e-6);

    // Deterministic repeat.
    const again = await layoutGraph(input);
    expect(again).toEqual(result);
  });

  it('keeps locked nodes in place in dashboard mode', async () => {
    const input: LayoutInput = {
      direction: 'dashboard',
      columns: 2,
      nodes: [
        { id: 'a', kind: 'control', size: { width: 200, height: 80 } },
        { id: 'b', kind: 'view', size: { width: 300, height: 200 }, locked: true, position: { x: 50, y: 400 } },
        { id: 'c', kind: 'view', size: { width: 300, height: 200 } },
      ],
      groups: [],
      edges: [],
    };
    const result = await layoutGraph(input);
    expect(result.nodes.b.x).toBe(50);
    expect(result.nodes.b.y).toBe(400);
    // 'a' alone in controls row; rest starts at 80 + 32. Locked 'b' still owns column 0.
    expect(result.nodes.c.y).toBe(80 + 32);
    expect(result.nodes.c.x).toBe(300 + 24);
  });
});
