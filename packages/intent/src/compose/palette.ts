import { fail, isRecord } from './errors';
import { resolveString, resolveValue, type Env } from './expr';

export type ComposeTheme = 'paper' | 'mist' | 'dark';

interface ThemePalette {
  ink: string; muted: string; grid: string; teal: string; blue: string; orange: string; purple: string;
  card: string; paper: string; border: string; tint: string;
  accent1: string; accent2: string; accent3: string; accent4: string;
  white: string; black: string;
}

const THEMES: Record<ComposeTheme, ThemePalette> = {
  paper: {
    ink: 'ink', muted: 'muted', grid: 'grid', teal: 'teal', blue: 'blue', orange: 'orange', purple: 'purple',
    card: '#FFFFFF', paper: '#F7F4EC', border: '#E6DDCB', tint: '#ECF7F4',
    accent1: '#286BA7', accent2: '#078B83', accent3: '#DB7627', accent4: '#8862A7',
    white: '#FFFFFF', black: '#1B1F24',
  },
  mist: {
    ink: 'ink', muted: 'muted', grid: 'grid', teal: 'teal', blue: 'blue', orange: 'orange', purple: 'purple',
    card: '#FFFFFF', paper: '#F3F7F8', border: '#D6E0E4', tint: '#E7F3F1',
    accent1: '#286BA7', accent2: '#078B83', accent3: '#DB7627', accent4: '#8862A7',
    white: '#FFFFFF', black: '#1B1F24',
  },
  dark: {
    ink: '#E6EDF3', muted: '#9AA7B4', grid: '#3A4652', teal: '#2BB3A6', blue: '#5B9BD5', orange: '#E39A4E', purple: '#B18AD1',
    card: '#1B222A', paper: '#12171C', border: '#2E3A45', tint: '#14302D',
    accent1: '#5B9BD5', accent2: '#2BB3A6', accent3: '#E39A4E', accent4: '#B18AD1',
    white: '#FFFFFF', black: '#0B0E12',
  },
};

export const COMPOSE_THEMES = Object.keys(THEMES) as ComposeTheme[];

export const isComposeTheme = (v: unknown): v is ComposeTheme => typeof v === 'string' && (COMPOSE_THEMES as string[]).includes(v);

/** Sequential and diverging color scales. Every stop is a six-digit hex color. */
const SCALES: Record<string, string[]> = {
  muted: ['#F3F1EC', '#D5DFDC', '#9BBDB8', '#4F908A', '#1F6A65'],
  teal: ['#F0F7F5', '#B7DED8', '#4FA79E', '#078B83', '#055E59'],
  blue: ['#EEF3FA', '#C3D6EE', '#6D9FD0', '#286BA7', '#1A4770'],
  warm: ['#FBF1E6', '#F3D3B0', '#E7A566', '#DB7627', '#9E5214'],
  gray: ['#F5F4F1', '#D8D5CD', '#A9A69E', '#77756F', '#4A4946'],
  diverging: ['#286BA7', '#8FB4D6', '#F2EFE7', '#E9B48A', '#DB7627'],
  spectral: ['#3B6FB0', '#5FB3B0', '#E8D89A', '#E59A55', '#C85A3A'],
};

export const SCALE_NAMES = Object.keys(SCALES);

const HEX = /^#[0-9a-fA-F]{6}$/;
const hexToRgb = (hex: string): [number, number, number] => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
const toHex = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');

/** Sample a named scale at t in [0, 1]. */
export function sampleScale(name: string, t: number): string {
  const stops = SCALES[name];
  if (!stops) fail('COMPOSE_SCALE', '/', `Unknown color scale "${name}"`, `Available scales: ${SCALE_NAMES.join(', ')}`);
  const clamped = Math.max(0, Math.min(1, t));
  const pos = clamped * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(pos));
  const f = pos - i;
  const a = hexToRgb(stops[i]);
  const b = hexToRgb(stops[i + 1]);
  return '#' + [0, 1, 2].map(k => toHex(a[k] + (b[k] - a[k]) * f)).join('').toUpperCase();
}

/** Map a finite value through a scale with an optional domain (default [-1, 1]). */
export function scaleColor(name: string, value: number, domain?: [number, number], path = '/'): string {
  if (!SCALES[name]) fail('COMPOSE_SCALE', path, `Unknown color scale "${name}"`, `Available scales: ${SCALE_NAMES.join(', ')}`);
  if (typeof value !== 'number' || !Number.isFinite(value)) fail('COMPOSE_SCALE', path, 'Scale value must be a finite number');
  let min = -1;
  let max = 1;
  if (domain) {
    min = domain[0]; max = domain[1];
    if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) fail('COMPOSE_SCALE', path, 'Scale domain must be [min, max] with max > min');
  }
  return sampleScale(name, (value - min) / (max - min));
}

export function paletteColor(theme: ComposeTheme, raw: unknown, env: Env | undefined, path: string, fallback: string): string {
  if (raw === undefined || raw === null) return fallback;
  const value = resolveValue(raw, env, path);
  if (typeof value === 'string') {
    const palette = THEMES[theme] as unknown as Record<string, string>;
    if (value === 'none') return 'none';
    if (Object.prototype.hasOwnProperty.call(palette, value)) return palette[value];
    if (HEX.test(value)) return value.toUpperCase();
    return fail('COMPOSE_COLOR', path, `Unknown color "${value}"`, 'Use a theme token (ink, muted, card, border, tint, teal, blue, orange, purple, grid, accent1-4, none), a hex color, or {scale, value}.');
  }
  if (isRecord(value) && typeof value.scale === 'string') {
    const rawValue = value.value;
    if (typeof rawValue !== 'number' || !Number.isFinite(rawValue)) fail('COMPOSE_SCALE', path, 'Scale fill requires a finite numeric "value"');
    let domain: [number, number] | undefined;
    if (Array.isArray(value.domain)) {
      if (value.domain.length !== 2) fail('COMPOSE_SCALE', path, 'Scale "domain" must be [min, max]');
      domain = [Number(value.domain[0]), Number(value.domain[1])];
    }
    return scaleColor(value.scale, rawValue, domain, path);
  }
  if (isRecord(value) && typeof value.color === 'string') {
    return paletteColor(theme, value.color, env, path, fallback);
  }
  return fail('COMPOSE_COLOR', path, `Invalid color value ${JSON.stringify(value)}`);
}

/** Resolve an optional CSS font token. */
export function resolveFont(raw: unknown, env: Env | undefined, path: string, fallback: 'sans' | 'serif' | 'mono'): 'sans' | 'serif' | 'mono' {
  if (raw === undefined || raw === null) return fallback;
  const value = resolveString(raw, env, path, fallback);
  if (value !== 'sans' && value !== 'serif' && value !== 'mono') fail('COMPOSE_FIELD', path, 'font must be "sans", "serif" or "mono"');
  return value;
}

export const themePalette = (theme: ComposeTheme): ThemePalette => THEMES[theme];
