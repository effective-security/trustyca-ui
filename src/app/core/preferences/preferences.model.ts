import { DATE_FORMAT_VALUES, DateFormat, DEFAULT_DATE_FORMAT } from '../../shared/pipes/time';

/**
 * The preferences of the console (DESIGN.md section 8.8), without Angular:
 * their keys in `AppUser`, the values they take and which one is in force.
 * A preference has a value of the person, for every organization, and may
 * have another one in an organization, which wins there.
 */

/** Rows a list loads at a time */
export const PREF_PAGE_SIZE = 'pageSize';
/** How a time is written */
export const PREF_DATE_FORMAT = 'dateFormat';
/** The project a session starts in; of an organization only */
export const PREF_START_PROJECT = 'startProject';

/** The page sizes a list offers */
export const PAGE_SIZES: readonly number[] = [25, 50, 100];
export const DEFAULT_PAGE_SIZE = 25;

/** The value of `startProject` for every project of the organization */
export const START_ALL_PROJECTS = '*';

/** The page size a stored value stands for; undefined for none, or one the lists do not offer */
export function parsePageSize(value: string | undefined): number | undefined {
  const size = Number(value);
  return value && PAGE_SIZES.includes(size) ? size : undefined;
}

/** The date format a stored value stands for; undefined for none, or one this console does not know */
export function parseDateFormat(value: string | undefined): DateFormat | undefined {
  return DATE_FORMAT_VALUES.find((format) => format === value);
}

/** The value in force: the one of the organization, else the one of the person, else the default */
export function inForce<T>(org: T | undefined, user: T | undefined, fallback: T): T {
  return org ?? user ?? fallback;
}

/**
 * The project a session opens in an organization, for the stored value:
 * '' for every project, the ID of a project, or undefined to keep the one
 * used last
 */
export function startProject(value: string | undefined): string | undefined {
  if (!value) {
    return undefined;
  }
  return value === START_ALL_PROJECTS ? '' : value;
}

export { DEFAULT_DATE_FORMAT };
export type { DateFormat };
