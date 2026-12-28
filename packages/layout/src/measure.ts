import type { MeasureSpec, Size, TextMetrics } from './types';

/**
 * Pure deterministic text measurement + node sizing.
 * No DOM access: widths are estimated from per-character Unicode classes with a
 * conservative safety margin so measured widths never under-report real rendering.
 */

const SAFETY_MARGIN = 1.04;

const TITLE_FONT = 15;
const BODY_FONT = 12.5;
const LINE_HEIGHT = 1.45;
const TITLE_LINE_HEIGHT = 1.35;
const PADDING = 14;
const MIN_WIDTH = 144;
const MAX_WIDTH = 320;
const MIN_HEIGHT = 56;
const DESC_NATURAL_MAX = 280;
const TITLE_TO_DESC_GAP = 6;
const GROUP_PADDING = 32;
const GROUP_HEIGHT = 44;

const CONTROL_SIZES: Record<string, Size> = {
  slider: { width: 260, height: 84 },
  knob: { width: 150, height: 150 },
  switch: { width: 200, height: 72 },
  select: { width: 220, height: 84 },
  joystick2d: { width: 200, height: 200 },
};

const VIEW_SIZES: Record<string, Size> = {
  line_chart: { width: 420, height: 300 },
  function_plot: { width: 420, height: 320 },
  metric: { width: 220, height: 100 },
};

const NARROW_CHARS = new Set([
  'i', 'l', 'I', '|', '!', '.', ',', ':', ';', "'", '"', '`', '(', ')', '[', ']', '{', '}', '-', '/', '\\',
]);

const WIDE_LOWER = new Set(['m', 'w']);
const WIDE_UPPER = new Set(['M', 'W']);
const WIDE_SYMBOLS = new Set(['@', '%', '&', '§', '™']);

function isCjkCodePoint(cp: number): boolean {
  return (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0x303e) ||
    (cp >= 0x3041 && cp <= 0x33ff) ||
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0x4e00 && cp <= 0x9fff) ||
    (cp >= 0xa000 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe4f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f300 && cp <= 0x1faff) ||
    (cp >= 0x20000 && cp <= 0x3fffd)
  );
}

function isCjkChar(ch: string): boolean {
  const cp = ch.codePointAt(0);
  return cp !== undefined && isCjkCodePoint(cp);
}

function charFactor(ch: string): number {
  if (ch === ' ' || ch === '\t') return 0.3;
  if (ch === '\n' || ch === '\r') return 0;
  const cp = ch.codePointAt(0) ?? 0;
  if (isCjkCodePoint(cp)) return 1.0;
  if (cp >= 0x30 && cp <= 0x39) return 0.58; // digits
  if (NARROW_CHARS.has(ch)) return 0.32;
  if (WIDE_LOWER.has(ch)) return 0.86;
  if (WIDE_UPPER.has(ch)) return 0.94;
  if (WIDE_SYMBOLS.has(ch)) return 0.9;
  if (cp >= 0x41 && cp <= 0x5a) return 0.66; // uppercase Latin
  if (cp >= 0x61 && cp <= 0x7a) return 0.56; // lowercase Latin
  if (cp > 0x7f) return 0.68; // other non-ASCII symbols (conservative)
  return 0.6; // ASCII punctuation / symbols
}

/** Estimated single-line width (CSS px) of text. Newlines use the widest line. */
export function estimateText(text: string, fontSize = 14): number {
  if (!text) return 0;
  const size = Number.isFinite(fontSize) && fontSize > 0 ? fontSize : 14;
  let maxWidth = 0;
  for (const line of text.split('\n')) {
    let w = 0;
    for (const ch of line) {
      if (ch === '\r') continue;
      w += charFactor(ch);
    }
    if (w > maxWidth) maxWidth = w;
  }
  return maxWidth * size * SAFETY_MARGIN;
}

interface Token {
  text: string;
  space: boolean;
}

function tokenize(paragraph: string): Token[] {
  const tokens: Token[] = [];
  let word = '';
  let spaces = '';
  const flushWord = () => {
    if (word !== '') {
      tokens.push({ text: word, space: false });
      word = '';
    }
  };
  const flushSpaces = () => {
    if (spaces !== '') {
      tokens.push({ text: spaces, space: true });
      spaces = '';
    }
  };
  for (const ch of paragraph) {
    if (ch === ' ' || ch === '\t') {
      flushWord();
      spaces += ch;
    } else if (isCjkChar(ch)) {
      flushWord();
      flushSpaces();
      tokens.push({ text: ch, space: false });
    } else {
      flushSpaces();
      word += ch;
    }
  }
  flushWord();
  flushSpaces();
  return tokens;
}

/**
 * Greedy word wrapping for Latin text, character-level breaking for CJK, and
 * hard breaking for any single token wider than maxWidth. Explicit newlines are
 * preserved. No non-whitespace character is ever dropped.
 */
export function wrapText(text: string, maxWidth: number, fontSize = 14): string[] {
  const size = Number.isFinite(fontSize) && fontSize > 0 ? fontSize : 14;
  const limit = Number.isFinite(maxWidth) && maxWidth > 0 ? maxWidth : Infinity;
  const eps = 1e-9;
  const paragraphs = text.split(/\r?\n/);
  const out: string[] = [];

  for (const para of paragraphs) {
    if (para === '') {
      out.push('');
      continue;
    }
    if (limit === Infinity) {
      out.push(para);
      continue;
    }
    const tokens = tokenize(para);
    let line = '';
    let lineWidth = 0;
    let pendingSpace = false;
    const spaceWidth = estimateText(' ', size);

    const pushLine = () => {
      out.push(line);
      line = '';
      lineWidth = 0;
    };

    const appendHardBroken = (token: string) => {
      for (const ch of token) {
        const cw = estimateText(ch, size);
        if (line !== '' && lineWidth + cw > limit + eps) pushLine();
        line += ch;
        lineWidth += cw;
      }
    };

    for (const tok of tokens) {
      if (tok.space) {
        if (line !== '') pendingSpace = true;
        continue;
      }
      const w = estimateText(tok.text, size);
      if (line !== '') {
        const sepW = pendingSpace ? spaceWidth : 0;
        if (lineWidth + sepW + w <= limit + eps) {
          if (pendingSpace) {
            line += ' ';
            lineWidth += spaceWidth;
          }
          line += tok.text;
          lineWidth += w;
          pendingSpace = false;
          continue;
        }
        // Does not fit: break before the token, consuming the break space.
        pendingSpace = false;
        pushLine();
      }
      if (w <= limit + eps) {
        line = tok.text;
        lineWidth = w;
      } else {
        appendHardBroken(tok.text);
      }
    }
    out.push(line);
  }

  return out.length > 0 ? out : [''];
}

/** Wrap text and return measured width, height and wrapped lines. */
export function measureText(text: string, maxWidth: number, fontSize = 14, lineHeight = 1.45): TextMetrics {
  const size = Number.isFinite(fontSize) && fontSize > 0 ? fontSize : 14;
  const lh = Number.isFinite(lineHeight) && lineHeight > 0 ? lineHeight : 1.45;
  const lines = wrapText(text, maxWidth, size);
  let width = 0;
  for (const line of lines) {
    const w = estimateText(line, size);
    if (w > width) width = w;
  }
  return { width, height: lines.length * size * lh, lines };
}

function round1(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 10) / 10;
}

function finitePositive(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}

function lookupVariantSize(kind: MeasureSpec['kind'], variant: string | undefined): Size | undefined {
  if (variant !== undefined) {
    if (CONTROL_SIZES[variant]) return CONTROL_SIZES[variant];
    if (VIEW_SIZES[variant]) return VIEW_SIZES[variant];
    return undefined;
  }
  switch (kind) {
    case 'control':
      return CONTROL_SIZES.slider;
    case 'chart':
      return VIEW_SIZES.line_chart;
    case 'plot':
      return VIEW_SIZES.function_plot;
    case 'metric':
      return VIEW_SIZES.metric;
    default:
      return undefined;
  }
}

function measureCardLike(spec: MeasureSpec, textOnly: boolean): Size {
  const label = spec.label ?? '';
  const description = textOnly ? '' : (spec.description ?? '');
  const titleFont = finitePositive(spec.titleFontSize, textOnly ? finitePositive(spec.fontSize, TITLE_FONT) : TITLE_FONT);
  const bodyFont = finitePositive(spec.fontSize, BODY_FONT);
  const lineHeight = finitePositive(spec.lineHeight, LINE_HEIGHT);
  const padding = typeof spec.padding === 'number' && Number.isFinite(spec.padding) && spec.padding >= 0 ? spec.padding : PADDING;
  const minWidth = finitePositive(spec.minWidth, MIN_WIDTH);
  const maxWidth = finitePositive(spec.maxWidth, MAX_WIDTH);
  const minHeight = Math.max(MIN_HEIGHT, finitePositive(spec.minHeight, MIN_HEIGHT));

  let width: number;
  if (typeof spec.width === 'number' && Number.isFinite(spec.width) && spec.width > 0) {
    width = round1(spec.width);
  } else {
    const titleWidth = estimateText(label, titleFont);
    const descWidth = description !== '' ? estimateText(description, bodyFont) : 0;
    const natural = Math.max(titleWidth, Math.min(descWidth, DESC_NATURAL_MAX)) + 2 * padding;
    const clamped = Math.min(maxWidth, Math.max(minWidth, natural));
    width = Math.min(maxWidth, Math.max(minWidth, Math.ceil(clamped)));
  }
  width = Math.max(1, round1(width));

  const contentWidth = Math.max(1, width - 2 * padding);
  const titleLines = wrapText(label, contentWidth, titleFont);
  let height = 2 * padding + titleLines.length * titleFont * TITLE_LINE_HEIGHT;
  if (description !== '') {
    const descLines = wrapText(description, contentWidth, bodyFont);
    height += TITLE_TO_DESC_GAP + descLines.length * bodyFont * lineHeight;
  }
  if (typeof spec.height === 'number' && Number.isFinite(spec.height) && spec.height > 0) {
    height = Math.max(height, spec.height);
  }
  height = Math.max(minHeight, Math.ceil(height));

  return { width, height: round1(height) };
}

/**
 * Measure a node/control/view/group from its semantic spec.
 * Results are deterministic, finite and rounded to 0.1 / integer CSS px.
 */
export async function measureNode(spec: MeasureSpec): Promise<Size> {
  const kind = spec.kind ?? 'node';

  // Fixed sizing wins over everything when both dimensions are supplied.
  if (
    spec.sizing === 'fixed' &&
    typeof spec.width === 'number' && Number.isFinite(spec.width) && spec.width > 0 &&
    typeof spec.height === 'number' && Number.isFinite(spec.height) && spec.height > 0
  ) {
    return { width: Math.max(1, round1(spec.width)), height: Math.max(1, round1(spec.height)) };
  }

  if (kind === 'group') {
    const label = spec.label ?? '';
    const font = finitePositive(spec.titleFontSize, finitePositive(spec.fontSize, TITLE_FONT));
    const width = typeof spec.width === 'number' && Number.isFinite(spec.width) && spec.width > 0
      ? spec.width
      : estimateText(label, font) + GROUP_PADDING;
    const height = typeof spec.height === 'number' && Number.isFinite(spec.height) && spec.height > 0
      ? spec.height
      : GROUP_HEIGHT;
    return { width: Math.max(1, round1(width)), height: Math.max(1, round1(height)) };
  }

  const variant = spec.variant;
  if (variant === 'text' || (variant === undefined && kind === 'title')) {
    return measureCardLike(spec, true);
  }

  const fixedSize = lookupVariantSize(kind, variant);
  if (fixedSize) {
    const width = typeof spec.width === 'number' && Number.isFinite(spec.width) && spec.width > 0
      ? spec.width
      : fixedSize.width;
    const height = typeof spec.height === 'number' && Number.isFinite(spec.height) && spec.height > 0
      ? spec.height
      : fixedSize.height;
    return { width: Math.max(1, round1(width)), height: Math.max(1, round1(height)) };
  }

  // 'card', unknown variants and default nodes all use card sizing.
  return measureCardLike(spec, false);
}
