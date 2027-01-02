import { goDurationNs } from './duration';

describe('goDurationNs', () => {
  it('reads a duration of the server exactly, as Go does', () => {
    expect(goDurationNs('2160h')).toBe(7_776_000_000_000_000n);
    expect(goDurationNs(' 1h30m ')).toBe(5_400_000_000_000n);
    expect(goDurationNs('1ns')).toBe(1n);
    expect(goDurationNs('-1.5us')).toBe(-1_500n);
    expect(goDurationNs('2µs')).toBe(2_000n);
    expect(goDurationNs('2μs')).toBe(2_000n);
    expect(goDurationNs('250ms')).toBe(250_000_000n);
    // no error of floating point
    expect(goDurationNs('4.1m')).toBe(246_000_000_000n);
    expect(goDurationNs('8760.05h')).toBe(31_536_180_000_000_000n);
    // a part of a nanosecond is dropped
    expect(goDurationNs('1.9ns')).toBe(1n);
  });

  it('reads nothing from another text', () => {
    for (const text of ['', '12', '2 days', '.5h', 'P90D']) {
      expect(goDurationNs(text), text).toBeUndefined();
    }
  });
});
