/** Deterministic, DOM-free text metrics for layout. Widths are conservative em estimates. */

const isCjk = (cp: number): boolean =>
  (cp >= 0x2e80 && cp <= 0x9fff) || (cp >= 0xf900 && cp <= 0xfaff) || (cp >= 0xff00 && cp <= 0xffef) || (cp >= 0x20000 && cp <= 0x2fa1f);

const isWideSymbol = (cp: number): boolean =>
  (cp >= 0x0370 && cp <= 0x03ff) || (cp >= 0x2000 && cp <= 0x22ff) || (cp >= 0x2460 && cp <= 0x24ff) || (cp >= 0x27c0 && cp <= 0x27ff);

function charWidth(ch: string): number {
  const cp = ch.codePointAt(0) ?? 0;
  if (cp === 32) return 0.3;
  if (isCjk(cp)) return 1.0;
  if (isWideSymbol(cp)) return 0.78;
  if (cp < 127) {
    if ('ilIjtf.,:;|!\'"`()[]{}'.includes(ch)) return 0.34;
    if ('mwMW@'.includes(ch)) return 0.86;
    if (ch >= 'A' && ch <= 'Z') return 0.68;
    if (ch >= '0' && ch <= '9') return 0.58;
    if (ch === ' ') return 0.3;
    return 0.56;
  }
  return 0.72;
}

export const TEXT_LINE_HEIGHT = 1.25;

export function measureLineWidth(text: string, size: number): number {
  let em = 0;
  for (const ch of text) em += charWidth(ch);
  return em * size;
}

const NO_LINE_START = new Set([...'，。；、！？：）》」』】,.!?;:)]}']);

/** Greedy wrapping that respects CJK line breaking and keeps Latin words together when possible. */
export function wrapLines(text: string, size: number, maxWidth: number): string[] {
  if (!(maxWidth > 0)) return text.split('\n');
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    const chars = [...paragraph];
    let line = '';
    let width = 0;
    let breakAt = -1;
    const flush = (keep: string) => {
      lines.push(line.trimEnd());
      line = keep;
      width = measureLineWidth(keep, size);
      breakAt = -1;
    };
    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i];
      const w = charWidth(ch) * size;
      if (width + w > maxWidth + 0.01 && line.length > 0) {
        if (isCjk(ch.codePointAt(0) ?? 0) || NO_LINE_START.has(ch)) {
          if (NO_LINE_START.has(ch) && line.length > 1) {
            // Keep closing punctuation attached to the previous character.
            const prev = [...line].pop()!;
            flush(prev + ch);
            continue;
          }
          flush('');
        } else if (breakAt > 0) {
          const head = line.slice(0, breakAt);
          const tail = line.slice(breakAt);
          lines.push(head.trimEnd());
          line = tail;
          width = measureLineWidth(tail, size);
          breakAt = -1;
        } else {
          flush('');
        }
      }
      if (ch === ' ' || ch === '/' || ch === '-' || ch === '–') breakAt = line.length + 1;
      line += ch;
      width += w;
    }
    lines.push(line.trimEnd());
  }
  return lines;
}

export interface TextBlock {
  lines: string[];
  width: number;
  height: number;
  baseline: number;
}

/** Measure a (possibly wrapped) text block. `baseline` is the y of the first line's baseline. */
export function measureTextBlock(value: string, size: number, width?: number): TextBlock {
  const lines = width && width > 0 ? wrapLines(value, size, width) : value.split('\n');
  const longest = Math.max(0, ...lines.map(l => measureLineWidth(l, size)));
  const boxWidth = width && width > 0 && width < longest ? Math.min(width, longest) : width && width > 0 ? width : longest;
  return {
    lines,
    width: Math.max(1, boxWidth),
    height: Math.max(size * TEXT_LINE_HEIGHT, lines.length * size * TEXT_LINE_HEIGHT),
    baseline: size * 0.95,
  };
}
