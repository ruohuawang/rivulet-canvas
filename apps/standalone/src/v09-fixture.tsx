import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@rcp/design-system';
import { compileIntent, expandRecipe } from '@rcp/intent';
import { buildTemplate } from '@rcp/components';
import { createEmptyDocument, type RcpDocument, type RcpNode } from '@rcp/protocol';
import { InlineCanvasView } from './InlineCanvasView';

function node(id: string, type: string, props: RcpNode['props'], x: number, y: number): RcpNode {
  return { id, type, props, componentVersion: 1, parentId: null, transform: { x, y, width: 200, height: 72, rotation: 0 },
    z: 0, locked: false, hidden: false, style: {}, bindings: {}, sourceIds: [] };
}
function editorial(): RcpDocument {
  const d = createEmptyDocument('研究笔记', 'editorial');
  d.nodes.article = node('article', 'rich.document', { title: '研究笔记', blocks: [
    { type: 'markdown', source: '下面展示算法步骤和阶段性判断。' },
    { type: 'math', latex: 'H = C + \\lambda I', display: true },
    { type: 'steps', title: 'G-Schur Algorithm', items: [
      { title: '校准数据', description: '将数据通过原始网络，记录各层激活和输出。' },
      { title: '构造统计矩阵', description: '计算样本加权矩阵 C、正则化矩阵 H、逆矩阵 P。' },
      { title: '验证', description: '在独立验证集上测量重构误差。' },
    ] },
    { type: 'comparison', title: '当前阶段的发表前景', items: [
      { title: '机器学习 Workshop', rating: '中等', detail: '完成独立复算和论文整理后再评估。', value: 40 },
      { title: '主会', rating: '偏低', detail: '仍需补充跨模型验证。', value: 12 },
    ] },
    { type: 'books', title: '阅读清单', items: [
      { title: 'AI Engineering', author: 'Chip Huyen', description: 'AI 系统设计与评估。', highlights: ['模型调用与推理', 'Agent 系统'] },
    ] },
  ] }, 0, 0);
  return d;
}
function Fixture() {
  const query = new URLSearchParams(location.search);
  const theme = query.get('theme') ?? 'mist';
  const [doc, setDoc] = useState<RcpDocument>();
  useEffect(() => { let active = true; void compileIntent(expandRecipe('nelson_siegel')).then(r => { if (active) setDoc(r.document); }); return () => { active = false; }; }, []);
  return <main className="rc-app" data-theme={theme} style={{ maxWidth: query.has('narrow') ? 360 : 760, margin: '0 auto', padding: 24, background: 'var(--rc-canvas)' }}>
    <p>根据当前假设，调整参数可以观察收益率曲线的变化。</p>
    {doc && <InlineCanvasView snapshot={doc} onCommit={next => setDoc({ ...next, revision: doc.revision + 1 })} onAskSelection={() => {}} />}
    <p>下面是结构化研究笔记。</p>
    <InlineCanvasView snapshot={editorial()} />
    <p>工作流程预览</p>
    <InlineCanvasView snapshot={buildTemplate('architecture')} />
  </main>;
}
createRoot(document.getElementById('root')!).render(<Fixture />);
