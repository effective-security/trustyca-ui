import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { ChartComponent } from './chart';
import { CHART_BOX, ChartPoint, barLayout, pointText } from './chart.model';

/**
 * A bar chart of one series, drawn in SVG: columns on one baseline, a few
 * round ticks, the largest value labelled. The pointer reads any column;
 * "Show as a table" gives every value to the keyboard and to who does not
 * see the drawing.
 */
@Component({
  selector: 'app-bar-chart',
  template: `
    <div class="chart">
      @if (table()) {
        <table class="chart-table">
          <caption>
            {{
              label()
            }}
          </caption>
          <thead>
            <tr>
              <th scope="col">{{ category() }}</th>
              <th scope="col" class="number">{{ measure() }}</th>
            </tr>
          </thead>
          <tbody>
            @for (p of points(); track $index) {
              <tr>
                <th scope="row">{{ p.name }}</th>
                <td class="number">{{ text(p) }}</td>
              </tr>
            }
          </tbody>
        </table>
      } @else {
        <div class="chart-plot" (pointerleave)="active.set(-1)">
          <svg [attr.viewBox]="viewBox" role="img" [attr.aria-label]="label()">
            @for (t of layout().ticks; track t.value) {
              <line
                class="grid"
                [class.base]="t.value === 0"
                [attr.x1]="layout().x0"
                [attr.x2]="layout().x1"
                [attr.y1]="t.y"
                [attr.y2]="t.y"
              />
              <text class="tick" [attr.x]="layout().x0 - 6" [attr.y]="t.y + 3">{{ t.value }}</text>
            }
            @for (b of layout().bars; track $index) {
              @if (b.path) {
                <path class="bar" [class.active]="active() === $index" [attr.d]="b.path" />
              }
              @if (b.axisLabel) {
                <text class="axis-label" [attr.x]="b.center" [attr.y]="layout().baseline + 15">
                  {{ b.axisLabel }}
                </text>
              }
            }
            @if (peak(); as p) {
              <text class="peak" [attr.x]="p.x" [attr.y]="p.y">{{ p.text }}</text>
            }
            @for (b of layout().bars; track $index) {
              <rect
                class="hit"
                [attr.x]="b.bandX"
                [attr.y]="0"
                [attr.width]="b.bandWidth"
                [attr.height]="layout().baseline"
                (pointerenter)="active.set($index)"
              />
            }
          </svg>
          @if (readout(); as r) {
            <div class="chart-readout" [style.left.%]="r.left" [style.top.%]="r.top">
              <strong>{{ r.text }}</strong> {{ r.name }}
            </div>
          }
        </div>
      }
      <button type="button" class="chart-toggle" [attr.aria-pressed]="table()" (click)="toggle()">
        {{ table() ? 'Show the chart' : 'Show as a table' }}
      </button>
    </div>
  `,
  styles: `
    :host {
      display: block;
    }
    .chart {
      max-width: 560px;
    }
    .chart-plot {
      position: relative;
    }
    svg {
      display: block;
      width: 100%;
      height: auto;
      overflow: visible;
    }
    .grid {
      stroke: #edf0ea;
      stroke-width: 1;
    }
    .grid.base {
      stroke: #cfd8cc;
    }
    .tick,
    .axis-label,
    .peak {
      font-size: 10px;
      fill: var(--muted);
      font-variant-numeric: tabular-nums;
    }
    .tick {
      text-anchor: end;
    }
    .axis-label,
    .peak {
      text-anchor: middle;
    }
    .peak {
      fill: var(--ink);
      font-weight: 600;
    }
    .bar {
      fill: #3f8f55;
    }
    .bar.active {
      fill: #2d6e40;
    }
    .hit {
      fill: transparent;
    }
    .chart-readout {
      position: absolute;
      transform: translate(-50%, calc(-100% - 8px));
      padding: 5px 9px;
      border: 1px solid var(--border);
      border-radius: 6px;
      background: white;
      box-shadow: 0 4px 12px #1f3c2314;
      font-size: 11px;
      color: var(--muted);
      white-space: nowrap;
      pointer-events: none;
    }
    .chart-readout strong {
      color: var(--ink);
      font-weight: 650;
    }
    .chart-toggle {
      margin-top: 6px;
      padding: 2px 0;
      border: 0;
      background: none;
      font: inherit;
      font-size: 10px;
      color: #4d6b55;
      text-decoration: underline;
      cursor: pointer;
    }
    .chart-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 11px;
    }
    .chart-table caption {
      text-align: left;
      color: var(--muted);
      padding-bottom: 8px;
    }
    .chart-table th,
    .chart-table td {
      padding: 5px 0;
      border-top: 1px solid #edf0ea;
      text-align: left;
      font-weight: 400;
    }
    .chart-table thead th {
      border-top: 0;
      font-weight: 600;
      color: #52665a;
    }
    .chart-table .number {
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BarChart implements ChartComponent {
  readonly points = input.required<readonly ChartPoint[]>();
  readonly label = input.required<string>();
  readonly category = input.required<string>();
  readonly measure = input.required<string>();

  private readonly box = CHART_BOX;
  protected readonly viewBox = `0 0 ${this.box.width} ${this.box.height}`;
  protected readonly layout = computed(() => barLayout(this.points(), this.box));
  /** True while the values show as a table in place of the drawing */
  protected readonly table = signal(false);
  /** The index of the column under the pointer, -1 for none */
  protected readonly active = signal(-1);
  protected readonly text = pointText;

  /** The largest value, written on its column */
  protected readonly peak = computed(() => {
    const layout = this.layout();
    const bar = layout.bars[layout.peak];
    return bar
      ? { x: bar.center, y: bar.top - 5, text: pointText(this.points()[layout.peak]) }
      : null;
  });

  /** The value under the pointer and where to write it, in percent of the drawing */
  protected readonly readout = computed(() => {
    const bar = this.layout().bars[this.active()];
    const point = this.points()[this.active()];
    if (!bar || !point) {
      return null;
    }
    // kept off the edges of the panel
    const left = Math.min(86, Math.max(14, (bar.center / this.box.width) * 100));
    return {
      left,
      top: (bar.top / this.box.height) * 100,
      text: pointText(point),
      name: point.name,
    };
  });

  protected toggle(): void {
    this.table.update((on) => !on);
    this.active.set(-1);
  }
}
