/**
 * What a chart of the console is given and how a bar chart is laid out,
 * without Angular: the pages build `ChartPoint`s, a chart component draws
 * them (DESIGN.md section 9).
 */

/** One value of a chart */
export interface ChartPoint {
  /** The short label of the axis: 'Dec 19' */
  readonly label: string;
  /** What the value is of, in full, for the readout and the table: 'Dec 19, 2026' */
  readonly name: string;
  readonly value: number;
  /** The value as written when it is not the number alone: '12+' for at least 12 */
  readonly text?: string;
}

/** The value of a point as the chart writes it */
export function pointText(point: ChartPoint): string {
  return point.text ?? String(point.value);
}

/** The scale of an axis of counts: a round top at or above the largest value, and its ticks from 0 */
export interface Scale {
  readonly max: number;
  readonly ticks: readonly number[];
}

/** The steps a scale may count in, by decade: 1, 2, 5, 10, 20, 50… */
const STEPS = [1, 2, 5];

/** The smallest step of 1, 2, 5 and their decades that reaches `top` in at most four */
function countStep(top: number): number {
  for (let decade = 1; ; decade *= 10) {
    const step = STEPS.map((s) => s * decade).find((s) => top / s <= 4);
    if (step) {
      return step;
    }
  }
}

/** A scale of whole numbers with at most four steps: 0–4 by one, 0–10 by five, 0–40 by ten */
export function countScale(largest: number): Scale {
  const top = Math.max(1, Math.ceil(largest));
  const step = countStep(top);
  const max = Math.ceil(top / step) * step;
  const ticks: number[] = [];
  for (let v = 0; v <= max; v += step) {
    ticks.push(v);
  }
  return { max, ticks };
}

/** The size of the drawing and the room around the plot, in the units of the drawing */
export interface ChartBox {
  readonly width: number;
  readonly height: number;
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

/** The drawing of a chart panel: as wide as a panel of the dashboard, so that text is not scaled */
export const CHART_BOX: ChartBox = {
  width: 440,
  height: 176,
  left: 30,
  right: 6,
  top: 18,
  bottom: 22,
};

/** A column is at most this wide; the rest of its band is air */
const BAR_MAX = 24;
/** The gap between two columns */
const BAR_GAP = 2;
/** The radius of the end of a column; its foot is square */
const BAR_RADIUS = 4;
/** A value above none is drawn at least this high, so that it is seen */
const BAR_MIN = 2;
/** The labels of the axis that fit side by side */
const AXIS_LABELS = 7;

export interface Bar {
  /** The band of the point: where the pointer reads it */
  readonly bandX: number;
  readonly bandWidth: number;
  /** The middle of the band */
  readonly center: number;
  /** The top of the column; the baseline for a value of none */
  readonly top: number;
  /** The outline of the column; '' for a value of none */
  readonly path: string;
  /** The label under the band; '' where it would not fit */
  readonly axisLabel: string;
}

export interface Tick {
  readonly value: number;
  readonly y: number;
}

export interface BarLayout {
  readonly bars: readonly Bar[];
  readonly ticks: readonly Tick[];
  /** The left and right ends of the grid lines, and the baseline */
  readonly x0: number;
  readonly x1: number;
  readonly baseline: number;
  /** The index of the largest value, the one labelled on the chart; -1 when every value is none */
  readonly peak: number;
}

const round = (n: number) => Math.round(n * 100) / 100;

/** A column from the baseline to `top`, its upper corners rounded */
function columnPath(x: number, width: number, top: number, baseline: number): string {
  const r = Math.min(BAR_RADIUS, width / 2, baseline - top);
  const right = x + width;
  return [
    `M${round(x)} ${round(baseline)}`,
    `V${round(top + r)}`,
    `Q${round(x)} ${round(top)} ${round(x + r)} ${round(top)}`,
    `H${round(right - r)}`,
    `Q${round(right)} ${round(top)} ${round(right)} ${round(top + r)}`,
    `V${round(baseline)}`,
    'Z',
  ].join('');
}

/**
 * Where the columns, the ticks and the labels of a bar chart go. The
 * columns stand on one baseline at 0; the axis is labelled where the labels
 * fit, the last band always: the newest day of a chart that ends today.
 */
export function barLayout(points: readonly ChartPoint[], box: ChartBox = CHART_BOX): BarLayout {
  const x0 = box.left;
  const x1 = box.width - box.right;
  const baseline = box.height - box.bottom;
  const plotHeight = baseline - box.top;
  const largest = points.reduce((m, p) => Math.max(m, p.value), 0);
  const scale = countScale(largest);
  const y = (value: number) => baseline - (value / scale.max) * plotHeight;
  const band = points.length > 0 ? (x1 - x0) / points.length : 0;
  const width = Math.max(1, Math.min(BAR_MAX, band - BAR_GAP));
  const every = Math.max(1, Math.ceil(points.length / AXIS_LABELS));
  const bars = points.map((point, i): Bar => {
    const bandX = x0 + i * band;
    const center = bandX + band / 2;
    const top = point.value > 0 ? Math.min(y(point.value), baseline - BAR_MIN) : baseline;
    return {
      bandX: round(bandX),
      bandWidth: round(band),
      center: round(center),
      top: round(top),
      path: point.value > 0 ? columnPath(center - width / 2, width, top, baseline) : '',
      axisLabel: (points.length - 1 - i) % every === 0 ? point.label : '',
    };
  });
  return {
    bars,
    ticks: scale.ticks.map((value) => ({ value, y: round(y(value)) })),
    x0,
    x1,
    baseline,
    peak: largest > 0 ? points.findIndex((p) => p.value === largest) : -1,
  };
}
