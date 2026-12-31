/**
 * Standard library components, written in the Core language itself.
 * They compile through exactly the same path as user-defined components: there is no
 * renderer branch for matrices, tensors or vector spaces.
 */

export interface StdlibDef {
  description: string;
  params: Array<string | { name: string; default: unknown }>;
  defaults?: Record<string, unknown>;
  lets?: Record<string, unknown>;
  body: Record<string, unknown>;
}

export const STDLIB: Record<string, StdlibDef> = {
  matrix: {
    description: 'rows x cols heat-map matrix. `values` may be a row-major numeric array; when omitted, fixed-seed illustrative values in [-1, 1] are generated.',
    params: [
      'rows', 'cols',
      { name: 'values', default: null },
      { name: 'seed', default: 1 },
      { name: 'cell', default: 20 },
      { name: 'gap', default: 3 },
      { name: 'radius', default: 3 },
      { name: 'scale', default: 'muted' },
      { name: 'domain', default: null },
      { name: 'showValues', default: false },
      { name: 'digits', default: 2 },
      { name: 'fontSize', default: 8 },
      { name: 'textColor', default: 'ink' },
      { name: 'cellStroke', default: 'none' },
      { name: 'cellStrokeWidth', default: 0 },
      { name: 'amplitude', default: 1 },
    ],
    body: {
      grid: {
        rows: '$rows', cols: '$cols', gap: '$gap',
        children: {
          map: '$values', count: '= $rows * $cols', as: 'v',
          value: '= (hash($seed, $i, 7) * 2 - 1) * $amplitude',
          body: {
            overlay: {
              align: 'center',
              children: [
                { rect: { size: ['$cell', '$cell'], radius: '$radius', fill: { scale: '$scale', value: '$v', domain: '$domain' }, stroke: '$cellStroke', strokeWidth: '$cellStrokeWidth' } },
                { when: '$showValues', text: { value: '= fmt($v, $digits)', size: '$fontSize', color: '$textColor', align: 'center' } },
              ],
            },
          },
        },
      },
    },
  },

  tensor: {
    description: 'Stack of matrices along a depth offset. `slices` is a list of {rows, cols, values?, seed?}.',
    params: [
      'slices',
      { name: 'offset', default: [12, -9] },
      { name: 'cell', default: 16 },
      { name: 'gap', default: 3 },
      { name: 'radius', default: 3 },
      { name: 'scale', default: 'muted' },
      { name: 'showValues', default: false },
      { name: 'fontSize', default: 7 },
      { name: 'amplitude', default: 1 },
    ],
    body: {
      stack: {
        offset: '$offset',
        children: {
          map: '$slices', as: 'slice',
          body: {
            use: 'matrix',
            args: {
              rows: '$slice.rows', cols: '$slice.cols', values: '$slice.values',
              seed: '= if($slice.seed != null, $slice.seed, $i + 1)',
              amplitude: '= if($slice.amplitude != null, $slice.amplitude, $amplitude)',
              cell: '$cell', gap: '$gap', radius: '$radius', scale: '$scale',
              showValues: '$showValues', fontSize: '$fontSize',
            },
          },
        },
      },
    },
  },

  vector_space: {
    description: 'Elliptical plane patch with vectors from its centre and optional labels. `vectors` is a list of {dx, dy, label?, color?, width?, arrow?, dash?, lx?, ly?}.',
    params: [
      { name: 'vectors', default: [] },
      { name: 'w', default: 300 },
      { name: 'h', default: 200 },
      { name: 'planeFill', default: 'tint' },
      { name: 'planeStroke', default: 'teal' },
      { name: 'planeDash', default: true },
      { name: 'vectorColor', default: 'teal' },
      { name: 'labelColor', default: 'ink' },
      { name: 'labelSize', default: 14 },
      { name: 'vectorWidth', default: 2.4 },
    ],
    body: {
      box: {
        size: ['$w', '$h'],
        children: [
          { ellipse: { id: 'plane', at: [0, 0], size: ['$w', '$h'], fill: '$planeFill', stroke: '$planeStroke', strokeWidth: 1.2, dash: '$planeDash' } },
          {
            map: '$vectors', as: 'vec',
            body: {
              place: {
                ref: 'plane.center', to: 'tail',
                child: {
                  id: 'v_$i',
                  arrow: {
                    from: [0, 0], to: ['$vec.dx', '$vec.dy'],
                    stroke: '= if($vec.color != null, $vec.color, $vectorColor)',
                    strokeWidth: '= if($vec.width != null, $vec.width, $vectorWidth)',
                    arrow: '= if($vec.arrow != null, $vec.arrow, true)',
                    dash: '= if($vec.dash != null, $vec.dash, false)',
                  },
                },
              },
            },
          },
          {
            map: '$vectors', as: 'vec',
            body: {
              when: '= $vec.label != null',
              place: {
                ref: 'v_$i.head', gap: 5, to: 'center',
                offset: ['= if($vec.lx != null, $vec.lx, 0)', '= if($vec.ly != null, $vec.ly, -4)'],
                child: {
                  text: {
                    value: '$vec.label', size: '$labelSize', align: 'center', weight: 500,
                    color: '= if($vec.labelColor != null, $vec.labelColor, $labelColor)',
                  },
                },
              },
            },
          },
        ],
      },
    },
  },

  layer_stack: {
    description: 'Vertical stack of labelled layer boxes connected top-to-bottom. `layers` is a list of labels.',
    params: [
      'layers',
      { name: 'gap', default: 26 },
      { name: 'width', default: 150 },
      { name: 'height', default: 34 },
      { name: 'radius', default: 10 },
      { name: 'fill', default: 'card' },
      { name: 'stroke', default: 'border' },
      { name: 'color', default: 'muted' },
      { name: 'arrow', default: true },
      { name: 'route', default: 'straight' },
      { name: 'fontSize', default: 14 },
      { name: 'textColor', default: 'ink' },
    ],
    body: {
      column: {
        gap: '$gap',
        children: [
          {
            map: '$layers', as: 'layer',
            body: {
              group: {
                id: 'layer_$i', padding: 0,
                frame: { fill: '$fill', stroke: '$stroke', strokeWidth: 1.2, radius: '$radius' },
                children: {
                  overlay: {
                    size: ['$width', '$height'], align: 'center',
                    children: [{ text: { value: '$layer', size: '$fontSize', color: '$textColor', align: 'center' } }],
                  },
                },
              },
            },
          },
          {
            map: { count: '= len($layers) - 1', as: 'k' },
            body: {
              connect: {
                from: 'layer_$k.bottom', to: 'layer_${$k + 1}.top',
                route: '$route', color: '$color', arrow: '$arrow', stub: 8,
              },
            },
          },
        ],
      },
    },
  },

  operator_flow: {
    description: 'Row or column of operator boxes connected by arrows. `ops` is a list of labels.',
    params: [
      'ops',
      { name: 'direction', default: 'row' },
      { name: 'gap', default: 30 },
      { name: 'boxWidth', default: 112 },
      { name: 'boxHeight', default: 44 },
      { name: 'radius', default: 12 },
      { name: 'fill', default: 'card' },
      { name: 'stroke', default: 'border' },
      { name: 'color', default: 'muted' },
      { name: 'arrow', default: true },
      { name: 'route', default: 'straight' },
      { name: 'fontSize', default: 15 },
      { name: 'textColor', default: 'ink' },
      { name: 'stub', default: 6 },
    ],
    body: {
      arrange: {
        direction: '$direction', gap: '$gap',
        children: [
          {
            map: '$ops', as: 'op',
            body: {
              group: {
                id: 'op_$i', padding: 0,
                frame: { fill: '$fill', stroke: '$stroke', strokeWidth: 1.2, radius: '$radius' },
                children: {
                  overlay: {
                    size: ['$boxWidth', '$boxHeight'], align: 'center',
                    children: [{ text: { value: '$op', size: '$fontSize', color: '$textColor', align: 'center' } }],
                  },
                },
              },
            },
          },
          {
            map: { count: '= len($ops) - 1', as: 'k' },
            body: {
              connect: {
                from: 'op_$k.${if($direction == "row", "right", "bottom")}',
                to: 'op_${$k + 1}.${if($direction == "row", "left", "top")}',
                route: '$route', color: '$color', arrow: '$arrow', stub: '$stub',
              },
            },
          },
        ],
      },
    },
  },

  matrix_relation: {
    description: 'Matrix with optional row and column group brackets (merged bars). `rowGroups`/`colGroups` are lists of {label, span}.',
    params: [
      'rows', 'cols',
      { name: 'values', default: null },
      { name: 'seed', default: 1 },
      { name: 'cell', default: 20 },
      { name: 'gap', default: 3 },
      { name: 'radius', default: 3 },
      { name: 'scale', default: 'muted' },
      { name: 'domain', default: null },
      { name: 'showValues', default: false },
      { name: 'digits', default: 2 },
      { name: 'fontSize', default: 8 },
      { name: 'rowGroups', default: null },
      { name: 'colGroups', default: null },
      { name: 'bracket', default: 8 },
      { name: 'bracketGap', default: 12 },
      { name: 'bracketColor', default: 'teal' },
      { name: 'labelSize', default: 12 },
      { name: 'labelColor', default: 'ink' },
    ],
    body: {
      overlay: {
        children: [
          {
            use: 'matrix', id: 'm',
            args: {
              rows: '$rows', cols: '$cols', values: '$values', seed: '$seed', cell: '$cell', gap: '$gap',
              radius: '$radius', scale: '$scale', domain: '$domain', showValues: '$showValues',
              digits: '$digits', fontSize: '$fontSize',
            },
          },
          {
            when: '= $colGroups != null',
            place: {
              ref: 'm.top', to: 'bottom', gap: '$bracketGap',
              child: {
                arrange: {
                  direction: 'row', gap: '$gap',
                  children: {
                    map: '$colGroups', as: 'g',
                    body: {
                      merge: {
                        direction: 'row', gap: '$gap', label: '$g.label', labelSide: 'top',
                        labelSize: '$labelSize', labelColor: '$labelColor',
                        frame: { fill: '$bracketColor', stroke: 'none', radius: 3 },
                        children: { repeat: '$g.span', as: 'k', body: { space: { size: ['$cell', '$bracket'] } } },
                      },
                    },
                  },
                },
              },
            },
          },
          {
            when: '= $rowGroups != null',
            place: {
              ref: 'm.right', to: 'left', gap: '$bracketGap',
              child: {
                arrange: {
                  direction: 'column', gap: '$gap',
                  children: {
                    map: '$rowGroups', as: 'g',
                    body: {
                      merge: {
                        direction: 'column', gap: '$gap', label: '$g.label', labelSide: 'left',
                        labelSize: '$labelSize', labelColor: '$labelColor',
                        frame: { fill: '$bracketColor', stroke: 'none', radius: 3 },
                        children: { repeat: '$g.span', as: 'k', body: { space: { size: ['$bracket', '$cell'] } } },
                      },
                    },
                  },
                },
              },
            },
          },
        ],
      },
    },
  },
};

export const STDLIB_NAMES = Object.keys(STDLIB);
