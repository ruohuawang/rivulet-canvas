import React, { useEffect, useRef, useState } from 'react';
import type { Json } from '@rcp/protocol';

interface Props {
  type: 'display.line' | 'display.scatter' | 'display.bar';
  props: Record<string, Json>;
  dark: boolean;
}

/** Lazy-loaded Vega-Lite compiler + Vega SVG renderer for statistical charts. */
export function VegaChart({ type, props, dark }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let disposed = false;
    let finalize: (() => void) | null = null;
    const data = Array.isArray(props.data) ? props.data as Record<string, Json>[] : [];
    const markType = type === 'display.line' ? 'line' : type === 'display.scatter' ? 'point' : 'bar';
    const xField = typeof props.x === 'string' ? props.x : 'x';
    const categorical = Array.isArray(props.categoryLabels);
    const yField = typeof props.y === 'string' ? props.y : 'y';
    const unit = typeof props.unit === 'string' ? props.unit : '';
    const color = typeof props.color === 'string' && /^#[0-9a-fA-F]{3,8}$|^(var\(--rc-)/.test(props.color) ? props.color : (dark ? '#A4C7B7' : '#5A8A77');
    const axisColor = dark ? '#B4C4BC' : '#53665D';
    const gridColor = dark ? '#46534D' : '#DCE5DF';
    const xDomain = Array.isArray(props.xDomain) ? props.xDomain as number[] : undefined;
    const yDomain = Array.isArray(props.yDomain) ? props.yDomain as number[] : undefined;

    const spec: Record<string, unknown> = {
      $schema: 'https://vega.github.io/schema/vega-lite/v5.json',
      width: 300,
      height: 165,
      autosize: { type: 'fit', contains: 'padding' },
      data: { values: data },
      mark: markType === 'line'
        ? { type: 'line', color, strokeWidth: 2.5, point: true, interpolate: 'monotone' }
        : markType === 'point'
          ? { type: 'point', color, size: typeof props.size === 'number' ? props.size : 48, filled: true }
          : { type: 'bar', color, cornerRadiusEnd: 3 },
      encoding: {
        x: { field: xField, type: categorical ? 'nominal' : 'quantitative', ...(categorical ? { sort: null } : xDomain ? { scale: { domain: xDomain } } : {}), axis: { title: xField, labelColor: axisColor, titleColor: axisColor, gridColor, tickColor: gridColor, domainColor: gridColor, labelFontSize: 10, titleFontSize: 11 } },
        y: { field: yField, type: 'quantitative', ...(yDomain ? { scale: { domain: yDomain } } : {}), axis: { title: unit ? `${yField} (${unit})` : yField, labelColor: axisColor, titleColor: axisColor, gridColor, tickColor: gridColor, domainColor: gridColor, labelFontSize: 10, titleFontSize: 11 } },
      },
      config: { background: 'transparent', view: { stroke: null }, axis: { gridDash: [3, 3] } },
    };

    (async () => {
      try {
        const [vl, vega] = await Promise.all([import('vega-lite'), import('vega')]);
        if (disposed || !hostRef.current) return;
        const compiled = vl.compile(spec as never);
        const view = new vega.View(vega.parse(compiled.spec), { renderer: 'svg', container: hostRef.current, hover: false });
        await view.runAsync();
        if (disposed) { view.finalize(); return; }
        finalize = () => view.finalize();
      } catch (e) {
        if (!disposed) setError((e as Error).message);
      }
    })();
    return () => { disposed = true; finalize?.(); };
  }, [type, props, dark]);

  if (error) return <div className="rc-muted" style={{ fontSize: 12 }}>Chart render error: {error}</div>;
  return <div ref={hostRef} style={{ width: '100%', height: '100%', minHeight: 120 }} data-vega-lite="true" />;
}
