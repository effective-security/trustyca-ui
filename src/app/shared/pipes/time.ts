import { timeAgoFormat } from 'src/libts/datetime';

/**
 * The time of an RFC 3339 string or a Date, or undefined for an empty,
 * invalid or zero value (the server's zero time is year 1)
 */
export function parseTime(value: string | Date | null | undefined): Date | undefined {
  if (!value) {
    return undefined;
  }
  const d = value instanceof Date ? value : new Date(value);
  return isNaN(d.getTime()) || d.getTime() <= 0 ? undefined : d;
}

const DATE_FORMATS = {
  /** Oct 31, 2026, 11:25 AM */
  medium: new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' }),
  /** 10/31/26, 11:25 AM */
  short: new Intl.DateTimeFormat('en-US', { dateStyle: 'short', timeStyle: 'short' }),
  /** Oct 31, 2026 */
  date: new Intl.DateTimeFormat('en-US', { dateStyle: 'medium' }),
  /** Oct 31, 2026, 11:25:07 AM */
  long: new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'medium' }),
};

export type DateStyle = keyof typeof DATE_FORMATS;

/**
 * How the console writes a time (Settings): `locale` as "Oct 31, 2026,
 * 11:25 AM" in local time, `iso` as "2026-10-31 11:25" in local time, `utc`
 * as "2026-10-31 10:25 UTC"
 */
export type DateFormat = 'locale' | 'iso' | 'utc';
export const DATE_FORMAT_VALUES: readonly DateFormat[] = ['locale', 'iso', 'utc'];
export const DEFAULT_DATE_FORMAT: DateFormat = 'locale';

let dateFormat: DateFormat = DEFAULT_DATE_FORMAT;

/**
 * Sets the format of every time written from now on: the preference of
 * the person signed in, applied by the PreferencesStore
 */
export function setDateFormat(format: DateFormat): void {
  dateFormat = format;
}

/** The format in force */
export function currentDateFormat(): DateFormat {
  return dateFormat;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** 2026-10-31, 2026-10-31 11:25 or 2026-10-31 11:25:07; a time in UTC says so */
function numericTime(d: Date, style: DateStyle, utc: boolean): string {
  const date = utc
    ? `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
    : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  if (style === 'date') {
    return date;
  }
  const [h, m, s] = utc
    ? [d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()]
    : [d.getHours(), d.getMinutes(), d.getSeconds()];
  const time = style === 'long' ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(h)}:${pad(m)}`;
  return `${date} ${time}${utc ? ' UTC' : ''}`;
}

/** A timestamp in the format in force, or in the one given; '' when unset */
export function formatTime(
  value: string | Date | null | undefined,
  style: DateStyle = 'medium',
  format: DateFormat = dateFormat,
): string {
  const d = parseTime(value);
  if (!d) {
    return '';
  }
  return format === 'locale'
    ? DATE_FORMATS[style].format(d)
    : numericTime(d, style, format === 'utc');
}

/** 'in 3 days', '2 hours ago', '' when unset */
export function relativeTime(value: string | Date | null | undefined): string {
  const d = parseTime(value);
  return d ? timeAgoFormat(d) : '';
}

export type ExpiryState = 'none' | 'expired' | 'soon' | 'ok';

/** Within this many days an expiry is "soon" */
export const EXPIRY_SOON_DAYS = 30;

export function expiryState(
  notAfter: string | Date | null | undefined,
  now = Date.now(),
  soonDays = EXPIRY_SOON_DAYS,
): ExpiryState {
  const d = parseTime(notAfter);
  if (!d) {
    return 'none';
  }
  const left = d.getTime() - now;
  if (left <= 0) {
    return 'expired';
  }
  return left <= soonDays * 86_400_000 ? 'soon' : 'ok';
}

/** 'expires in 12 days', 'expired 3 days ago', '' when unset */
export function expiresIn(notAfter: string | Date | null | undefined, now = Date.now()): string {
  const d = parseTime(notAfter);
  if (!d) {
    return '';
  }
  const text = timeAgoFormat(d, true);
  return d.getTime() - now <= 0 ? `expired ${text} ago` : `expires in ${text}`;
}
