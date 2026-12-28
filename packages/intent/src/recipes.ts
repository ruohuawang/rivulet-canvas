import { IntentError, type IntentDocumentV1 } from './types';

export const RECIPE_NAMES = ['nelson_siegel', 'gradient_descent', 'flowchart'] as const;
export type RecipeName = typeof RECIPE_NAMES[number];

export function expandRecipe(name: unknown, params: unknown = {}): IntentDocumentV1 {
  const fail = (path: string, message: string): never => {
    throw new IntentError(message, [{ code: 'RECIPE_PARAMETER', severity: 'error', path, message, hint: 'Use a supported recipe and parameters within the documented ranges.' }]);
  };
  if (!RECIPE_NAMES.includes(name as RecipeName)) return fail('/recipe', 'Unknown recipe');
  if (!params || typeof params !== 'object' || Array.isArray(params)) return fail('/parameters', 'Expected an object');
  const p = params as Record<string, unknown>;
  if (name === 'nelson_siegel') {
    const ranges: Record<string, [number, number, number, number, string]> = {
      beta0: [0, 8, 3.5, 0.1, '水平 β₀'], beta1: [-5, 5, -1.5, 0.1, '斜率 β₁'],
      beta2: [-5, 5, 1, 0.1, '曲率 β₂'], decay: [0.05, 3, 0.6, 0.05, '衰减 λ'],
    };
    for (const key of Object.keys(p)) if (!(key in ranges) && key !== 'scenario') return fail('/parameters/' + key, 'Unknown parameter');
    const scenario = p.scenario ?? 'baseline';
    if (typeof scenario !== 'string' || !['baseline', 'short_up', 'parallel_up', 'curvature_up'].includes(scenario)) return fail('/parameters/scenario', 'Unsupported scenario');
    const controls = Object.entries(ranges).map(([id, [min, max, initial, step, label]]) => {
      let value = p[id] ?? initial;
      if (typeof value !== 'number' || !Number.isFinite(value)) return fail('/parameters/' + id, 'Expected a finite number');
      if ((scenario === 'short_up' && id === 'beta1') || (scenario === 'parallel_up' && id === 'beta0') || (scenario === 'curvature_up' && id === 'beta2')) value += 1;
      if (value < min || value > max) return fail('/parameters/' + id, 'Value outside supported range');
      return { id, type: 'slider' as const, label, min, max, step, default: value };
    });
    const expression = 'beta0 + beta1*(1-exp(-decay*t))/(decay*t) + beta2*((1-exp(-decay*t))/(decay*t)-exp(-decay*t))';
    return {
      version: 1, title: 'Nelson–Siegel 假设收益率曲线',
      theme: 'mist', layout: { direction: 'dashboard', columns: 4 }, controls,
      compute: [
        { id: 'curve', type: 'sample', variable: 't', expression, domain: [1 / 12, 30], samples: 120 },
        { id: 'y2', type: 'expression', bind: { t: 2 }, expression },
        { id: 'y10', type: 'expression', bind: { t: 10 }, expression },
        { id: 'spread', type: 'expression', expression: '(y10-y2)*100' },
      ],
      views: [
        { id: 'yield_curve', type: 'line_chart', label: '收益率 (%) · 期限（年）', data: 'curve', x: 'x', y: 'y' },
        { id: 'two_year', type: 'metric', label: '2Y', value: 'y2', precision: 3, unit: '%' },
        { id: 'ten_year', type: 'metric', label: '10Y', value: 'y10', precision: 3, unit: '%' },
        { id: 'term_spread', type: 'metric', label: '10Y − 2Y', value: 'spread', precision: 2, unit: 'bp' },
      ],
    };
  }
  if (name === 'gradient_descent') {
    if (Object.keys(p).length) return fail('/parameters', 'This recipe accepts no parameters');
    return {
      version: 1, title: '梯度下降实验', layout: { direction: 'dashboard' },
      controls: [
        { id: 'lr', type: 'slider', label: '学习率', min: 0.01, max: 1.2, step: 0.01, default: 0.1 },
        { id: 'x0', type: 'slider', label: '初始位置', min: -5, max: 5, step: 0.1, default: 2 },
        { id: 'steps', type: 'slider', label: '迭代次数', min: 1, max: 50, step: 1, default: 10 },
      ],
      compute: [{ id: 'trajectory', type: 'recurrence', initial: 'x0', update: 'x - 2 * lr * x', iterations: 'steps' }],
      views: [
        { id: 'curve', type: 'function_plot', label: 'f(x)=x²', expression: 'x^2', domain: [-5, 5], overlay: 'trajectory' },
        { id: 'final', type: 'metric', label: '最终损失', value: 'last(trajectory)^2', precision: 3 },
      ],
    };
  }
  if (Object.keys(p).length) return fail('/parameters', 'This recipe accepts no parameters');
  return {
    version: 1, title: '工作流程', layout: { direction: 'LR' },
    nodes: [{ id: 'start', label: '开始' }, { id: 'process', label: '处理' }, { id: 'finish', label: '完成' }],
    edges: [{ from: 'start', to: 'process' }, { from: 'process', to: 'finish' }],
  };
}
