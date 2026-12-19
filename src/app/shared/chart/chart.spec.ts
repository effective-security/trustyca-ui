import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { BarChart } from './bar-chart';
import { CHART_BOX, ChartPoint, barLayout, countScale, pointText } from './chart.model';

const point = (value: number, i = 0, text?: string): ChartPoint => ({
  label: 'D' + i,
  name: 'Day ' + i,
  value,
  text,
});
const points = (...values: number[]) => values.map((v, i) => point(v, i));

describe('the chart model', () => {
  it('scales an axis of counts to a round top with at most four steps', () => {
    expect(countScale(0)).toEqual({ max: 1, ticks: [0, 1] });
    expect(countScale(3)).toEqual({ max: 3, ticks: [0, 1, 2, 3] });
    expect(countScale(4)).toEqual({ max: 4, ticks: [0, 1, 2, 3, 4] });
    expect(countScale(7)).toEqual({ max: 8, ticks: [0, 2, 4, 6, 8] });
    expect(countScale(10)).toEqual({ max: 10, ticks: [0, 5, 10] });
    expect(countScale(37)).toEqual({ max: 40, ticks: [0, 10, 20, 30, 40] });
    expect(countScale(250)).toEqual({ max: 300, ticks: [0, 100, 200, 300] });
  });

  it('writes a value as its number, or as the text given', () => {
    expect(pointText(point(12))).toBe('12');
    expect(pointText(point(12, 0, '12+'))).toBe('12+');
  });

  describe('the layout of the bars', () => {
    const baseline = CHART_BOX.height - CHART_BOX.bottom;

    it('stands the columns on one baseline, each in its band and at most 24 wide', () => {
      const layout = barLayout(points(4, 2, 0, 1));
      expect(layout.bars.length).toBe(4);
      const band = (CHART_BOX.width - CHART_BOX.left - CHART_BOX.right) / 4;
      expect(layout.bars[0].bandX).toBe(CHART_BOX.left);
      expect(layout.bars[1].bandX).toBeCloseTo(CHART_BOX.left + band, 1);
      expect(layout.bars[0].center).toBeCloseTo(CHART_BOX.left + band / 2, 1);
      // the largest reaches the top of the scale, the half of it half the way
      expect(layout.bars[0].top).toBe(CHART_BOX.top);
      expect(layout.bars[1].top).toBeCloseTo((CHART_BOX.top + baseline) / 2, 1);
      // 24 wide around the middle of the band, from the baseline
      expect(layout.bars[0].path.startsWith(`M${layout.bars[0].center - 12} ${baseline}`)).toBe(
        true,
      );
      expect(layout.bars[0].path.endsWith(`V${baseline}Z`)).toBe(true);
      expect(layout.baseline).toBe(baseline);
    });

    it('draws nothing for a value of none and keeps a small one visible', () => {
      const layout = barLayout(points(0, 1, 400));
      expect(layout.bars[0].path).toBe('');
      expect(layout.bars[0].top).toBe(baseline);
      expect(layout.bars[1].top).toBe(baseline - 2);
      expect(layout.bars[1].path).not.toBe('');
    });

    it('narrows the columns of many points and leaves a gap between them', () => {
      const layout = barLayout(points(...Array.from({ length: 60 }, () => 1)));
      const band = layout.bars[1].bandX - layout.bars[0].bandX;
      const [, x0] = /^M([\d.]+) /.exec(layout.bars[0].path) ?? [];
      const [, x1] = /^M([\d.]+) /.exec(layout.bars[1].path) ?? [];
      expect(band).toBeLessThan(24);
      // the column is the band less the gap of 2
      expect(Number(x1) - Number(x0)).toBeCloseTo(band, 1);
      expect(layout.bars[0].path).toContain(`H`);
    });

    it('labels the axis where the labels fit, the last band always', () => {
      expect(barLayout(points(1, 2, 3)).bars.map((b) => b.axisLabel)).toEqual(['D0', 'D1', 'D2']);
      const many = barLayout(points(...Array.from({ length: 14 }, () => 1)));
      expect(many.bars.map((b) => b.axisLabel).filter(Boolean)).toEqual([
        'D1',
        'D3',
        'D5',
        'D7',
        'D9',
        'D11',
        'D13',
      ]);
    });

    it('has a tick for each step of the scale and names the largest value', () => {
      const layout = barLayout(points(1, 7, 7, 2));
      expect(layout.ticks.map((t) => t.value)).toEqual([0, 2, 4, 6, 8]);
      expect(layout.ticks[0].y).toBe(baseline);
      expect(layout.ticks[4].y).toBe(CHART_BOX.top);
      expect(layout.peak).toBe(1);
      expect(barLayout(points(0, 0)).peak).toBe(-1);
      expect(barLayout([]).bars).toEqual([]);
    });
  });
});

@Component({
  imports: [BarChart],
  template: `<app-bar-chart
    [points]="points()"
    label="Certificates issued a day"
    category="Day"
    measure="Certificates issued"
  />`,
})
class Host {
  readonly points = signal<ChartPoint[]>([point(2, 0), point(0, 1), point(5, 2, '5+')]);
}

describe('BarChart', () => {
  const create = async () => {
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    return fixture;
  };
  const el = (fixture: { nativeElement: unknown }) => fixture.nativeElement as HTMLElement;
  const text = (root: ParentNode, selector: string) =>
    root.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

  it('draws a column for each value above none, with the chart in a sentence', async () => {
    const fixture = await create();
    const svg = el(fixture).querySelector('svg');
    expect(svg?.getAttribute('role')).toBe('img');
    expect(svg?.getAttribute('aria-label')).toBe('Certificates issued a day');
    expect(svg?.querySelectorAll('path.bar').length).toBe(2);
    expect(Array.from(svg?.querySelectorAll('.tick') ?? []).map((t) => t.textContent)).toEqual([
      '0',
      '2',
      '4',
      '6',
    ]);
    expect(
      Array.from(svg?.querySelectorAll('.axis-label') ?? []).map((t) => t.textContent?.trim()),
    ).toEqual(['D0', 'D1', 'D2']);
    // the largest value alone is written on the chart
    expect(text(el(fixture), '.peak')).toBe('5+');
  });

  it('reads the column under the pointer, a value of none too', async () => {
    const fixture = await create();
    const hits = el(fixture).querySelectorAll('rect.hit');
    expect(hits.length).toBe(3);
    expect(el(fixture).querySelector('.chart-readout')).toBeNull();
    hits[0].dispatchEvent(new Event('pointerenter'));
    await fixture.whenStable();
    expect(text(el(fixture), '.chart-readout')).toBe('2 Day 0');
    expect(el(fixture).querySelectorAll('path.bar.active').length).toBe(1);
    hits[1].dispatchEvent(new Event('pointerenter'));
    await fixture.whenStable();
    expect(text(el(fixture), '.chart-readout')).toBe('0 Day 1');
    el(fixture).querySelector('.chart-plot')?.dispatchEvent(new Event('pointerleave'));
    await fixture.whenStable();
    expect(el(fixture).querySelector('.chart-readout')).toBeNull();
  });

  it('gives every value as a table, and the chart back', async () => {
    const fixture = await create();
    const toggle = el(fixture).querySelector<HTMLButtonElement>('.chart-toggle');
    expect(toggle?.textContent?.trim()).toBe('Show as a table');
    expect(toggle?.getAttribute('aria-pressed')).toBe('false');
    toggle?.click();
    await fixture.whenStable();
    expect(el(fixture).querySelector('svg')).toBeNull();
    expect(text(el(fixture), 'caption')).toBe('Certificates issued a day');
    expect(
      Array.from(el(fixture).querySelectorAll('thead th')).map((th) => th.textContent?.trim()),
    ).toEqual(['Day', 'Certificates issued']);
    expect(
      Array.from(el(fixture).querySelectorAll('tbody tr')).map((tr) =>
        Array.from(tr.children).map((cell) => cell.textContent?.trim()),
      ),
    ).toEqual([
      ['Day 0', '2'],
      ['Day 1', '0'],
      ['Day 2', '5+'],
    ]);
    expect(toggle?.getAttribute('aria-pressed')).toBe('true');
    toggle?.click();
    await fixture.whenStable();
    expect(el(fixture).querySelector('svg')).not.toBeNull();
  });

  it('follows the points it is given', async () => {
    const fixture = await create();
    fixture.componentInstance.points.set([point(1, 0)]);
    await fixture.whenStable();
    expect(el(fixture).querySelectorAll('path.bar').length).toBe(1);
    expect(text(el(fixture), '.peak')).toBe('1');
  });
});
