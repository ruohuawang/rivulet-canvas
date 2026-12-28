export type ThemePreset = 'mist' | 'paper' | 'midnight' | 'blueprint';

export interface SemanticTokens {
  canvas: string;
  surface: string;
  surfaceRaised: string;
  text: string;
  muted: string;
  border: string;
  organic: string;
  agent: string;
  annotation: string;
  danger: string;
  grid: string;
}

export const THEMES: Record<ThemePreset, SemanticTokens> = {
  mist: {
    canvas: '#F5F7F6', surface: '#FFFFFF', surfaceRaised: '#FFFFFF', text: '#24332D', muted: '#53665D',
    border: '#DCE5DF', organic: '#83A99A', agent: '#849BC1', annotation: '#D5AA76', danger: '#C46B62', grid: '#CFDBD4',
  },
  paper: {
    canvas: '#FBF9F4', surface: '#FFFFFF', surfaceRaised: '#FFFEFA', text: '#2C2A25', muted: '#666157',
    border: '#E4DDD0', organic: '#94A98E', agent: '#7E95B8', annotation: '#C6955A', danger: '#B96258', grid: '#DDD4C3',
  },
  midnight: {
    canvas: '#202624', surface: '#303936', surfaceRaised: '#394440', text: '#EDF3EF', muted: '#B4C4BC',
    border: '#46534D', organic: '#A4C7B7', agent: '#A8BDE2', annotation: '#E2BC8B', danger: '#E29A92', grid: '#3A4742',
  },
  blueprint: {
    canvas: '#0E2238', surface: '#16324F', surfaceRaised: '#1D3D60', text: '#EBF3FB', muted: '#A9C1D8',
    border: '#2C4C6E', organic: '#79C0BE', agent: '#98B7E8', annotation: '#E0B879', danger: '#E89892', grid: '#234668',
  },
};

export const CONTENT_PRESETS = ['architecture', 'scientific', 'finance', 'organic'] as const;
export type ContentPreset = typeof CONTENT_PRESETS[number];

export const MOTION = {
  hoverMs: 120,
  panelMs: 220,
  spring: { type: 'spring' as const, stiffness: 300, damping: 30 },
  create: { duration: 0.22, ease: [0.22, 1, 0.36, 1] as [number, number, number, number] },
};

export function relativeLuminance(hex: string): number {
  const h = hex.replace('#', '');
  const srgb = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
  const lin = srgb.map(c => c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}

export function contrastRatio(a: string, b: string): number {
  const l1 = relativeLuminance(a), l2 = relativeLuminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

export function cssVariablesFor(preset: ThemePreset, overrides: Record<string, string> = {}): Record<string, string> {
  const base = THEMES[preset] ?? THEMES.mist;
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(base)) out[`--rc-${key}`] = value;
  for (const [key, value] of Object.entries(overrides)) {
    if (Object.prototype.hasOwnProperty.call(base, key) && /^#[0-9a-fA-F]{6}$/.test(value)) out[`--rc-${key}`] = value;
  }
  return out;
}
