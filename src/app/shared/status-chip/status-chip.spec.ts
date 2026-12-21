import { TestBed } from '@angular/core/testing';
import { StatusChip, StatusTone } from './status-chip';

// Relative luminance of an sRGB color in the chip palette.
function luminance(hex: string): number {
  expect(hex).toMatch(/^#[0-9a-f]{6}$/i);
  const channel = (start: number) => {
    const value = parseInt(hex.slice(start, start + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

describe('StatusChip', () => {
  const tones: StatusTone[] = [
    'neutral',
    'active',
    'pending',
    'archived',
    'destroyed',
    'revoked',
    'expired',
  ];
  it.each(tones)('keeps the %s text and dot legible against the chip', (tone) => {
    const fixture = TestBed.createComponent(StatusChip);
    fixture.componentRef.setInput('tone', tone);
    fixture.componentRef.setInput('label', tone);
    fixture.detectChanges();
    const css = getComputedStyle(fixture.nativeElement.querySelector('.status-chip'));
    const light = (name: string) => luminance(css.getPropertyValue('--chip-' + name).trim()) + 0.05;
    expect(light('bg') / light('ink')).toBeGreaterThanOrEqual(4.5);
    expect(light('bg') / light('dot')).toBeGreaterThanOrEqual(3);
  });
});
