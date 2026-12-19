import { InputSignal } from '@angular/core';
import { ChartPoint } from './chart.model';

/**
 * What a page knows of a chart: the points, what the chart shows in a
 * sentence, and the headings of its two columns as a table. How it is
 * drawn is the choice of the component that implements this: `BarChart`
 * draws SVG, and a chart library would stand behind the same inputs.
 */
export interface ChartComponent {
  readonly points: InputSignal<readonly ChartPoint[]>;
  /** The chart in a sentence, for who does not see it */
  readonly label: InputSignal<string>;
  /** What a point is: 'Day' */
  readonly category: InputSignal<string>;
  /** What its value counts: 'Certificates issued' */
  readonly measure: InputSignal<string>;
}
