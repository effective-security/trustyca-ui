import { GO_DURATION_PATTERN } from './validators';

const UNIT_NS: Readonly<Record<string, bigint>> = {
  ns: 1n,
  us: 1_000n,
  µs: 1_000n,
  μs: 1_000n,
  ms: 1_000_000n,
  s: 1_000_000_000n,
  m: 60_000_000_000n,
  h: 3_600_000_000_000n,
};

/**
 * A Go duration ('12h', '1h30m', '-1.5s') in nanoseconds; undefined when it is
 * none. It is exact, as the server counts: a number of milliseconds is not, and
 * 4.1m would be less than 246s.
 */
export function goDurationNs(text: string): bigint | undefined {
  const duration = text.trim();
  if (!GO_DURATION_PATTERN.test(duration)) {
    return undefined;
  }
  let total = 0n;
  for (const [, whole, part = '', unit] of duration.matchAll(
    /(\d+)(?:\.(\d+))?(ns|us|µs|μs|ms|s|m|h)/g,
  )) {
    total += BigInt(whole) * UNIT_NS[unit];
    total += (BigInt(part || 0) * UNIT_NS[unit]) / 10n ** BigInt(part.length);
  }
  return duration.startsWith('-') ? -total : total;
}
