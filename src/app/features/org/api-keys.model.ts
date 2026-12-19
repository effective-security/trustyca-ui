import { APIKey } from 'src/services/trustyca/protogen/orgs';
import { ItemStatus_Enum } from 'src/services/trustyca/protogen/types';
import { parseTime } from '../../shared/pipes/time';

/**
 * The rules of the server for API keys, without Angular
 * (`internal/authctx/scopes.go` and `server/service/orgs/apikey.go` of
 * trustyca): the scopes a key may hold, what a wildcard covers, and when a
 * key expires.
 */

/** The scope that covers every other one */
export const ALL_SCOPES = '*';

export interface ScopeInfo {
  readonly scope: string;
  /** What a key with the scope may do */
  readonly label: string;
}

export interface ScopeFamily {
  readonly title: string;
  /** The scope that covers the family, also what the server adds to it later */
  readonly wildcard: string;
  readonly scopes: readonly ScopeInfo[];
}

/** The scopes a key may be created with, by family, in the order of the server */
export const SCOPE_FAMILIES: readonly ScopeFamily[] = [
  {
    title: 'Organization',
    wildcard: 'org:*',
    scopes: [{ scope: 'org:read', label: 'Read the organization, its projects and its events' }],
  },
  {
    title: 'Projects',
    wildcard: 'project:*',
    scopes: [{ scope: 'project:read', label: 'Read a project' }],
  },
  {
    title: 'Certificate authority',
    wildcard: 'ca:*',
    scopes: [
      { scope: 'ca:read', label: 'Read issuers, profiles and trust anchors' },
      { scope: 'ca:write', label: 'Import and publish CRLs' },
    ],
  },
  {
    title: 'Certificates',
    wildcard: 'certs:*',
    scopes: [
      { scope: 'certs:read', label: 'Read certificates and CRLs' },
      { scope: 'certs:issue', label: 'Issue certificates and label them' },
      { scope: 'certs:revoke', label: 'Revoke certificates' },
    ],
  },
];

export const KNOWN_SCOPES: readonly string[] = SCOPE_FAMILIES.flatMap((f) =>
  f.scopes.map((s) => s.scope),
);

/** What the server grants to a key created without scopes, and the form starts with */
export const DEFAULT_SCOPES: readonly string[] = ['org:read', 'project:read', 'ca:read'];

const isWildcard = (scope: string) => scope.endsWith('*');

/** True when the granted scopes cover the scope: exactly, through `*`, or through a prefix such as `certs:*` */
export function scopeCovers(granted: readonly string[], scope: string): boolean {
  return granted.some((g) => {
    const held = g.trim();
    return (
      held === scope ||
      held === ALL_SCOPES ||
      (isWildcard(held) && scope.startsWith(held.slice(0, -1)))
    );
  });
}

/** True when the server accepts the scope for a key: a known one, `*`, or the prefix of a known family */
export function isKnownScope(scope: string): boolean {
  return (
    scope === ALL_SCOPES ||
    KNOWN_SCOPES.includes(scope) ||
    (isWildcard(scope) && KNOWN_SCOPES.some((k) => k.startsWith(scope.slice(0, -1))))
  );
}

/**
 * The scopes of a request for what the form has selected: `*` alone when
 * selected, the wildcard of a family in place of its scopes, the rest in
 * the order of the server. What the server does not know is left out.
 */
export function requestedScopes(selected: readonly string[]): string[] {
  if (selected.includes(ALL_SCOPES)) {
    return [ALL_SCOPES];
  }
  return SCOPE_FAMILIES.flatMap((family) =>
    selected.includes(family.wildcard)
      ? [family.wildcard]
      : family.scopes.map((s) => s.scope).filter((scope) => selected.includes(scope)),
  );
}

/** What a scope of a key allows, '' for one this console does not know */
export function scopeLabel(scope: string): string {
  if (scope === ALL_SCOPES) {
    return 'Everything an API key may call';
  }
  for (const family of SCOPE_FAMILIES) {
    if (scope === family.wildcard) {
      return `${family.title}: every scope, also the ones added later`;
    }
    const known = family.scopes.find((s) => s.scope === scope);
    if (known) {
      return known.label;
    }
  }
  return '';
}

export type ApiKeyTone = 'active' | 'expired' | 'archived' | 'destroyed' | 'neutral';

export interface ApiKeyState {
  readonly label: string;
  readonly tone: ApiKeyTone;
}

/**
 * The state of a key as the sign-in of the server sees it: an Active key
 * past its expiry is refused, though its status stays Active
 */
export function apiKeyState(key: APIKey, now = Date.now()): ApiKeyState {
  switch (key.Status) {
    case ItemStatus_Enum.Active: {
      const expires = parseTime(key.ExpiresAt);
      return expires && expires.getTime() <= now
        ? { label: 'Expired', tone: 'expired' }
        : { label: 'Active', tone: 'active' };
    }
    case ItemStatus_Enum.Inactive:
      return { label: 'Inactive', tone: 'archived' };
    case ItemStatus_Enum.Invalid:
      return { label: 'Invalid', tone: 'destroyed' };
    default:
      return { label: 'Unknown', tone: 'neutral' };
  }
}

/** The address of who created the key, as the server recorded it; '' when it did not */
export function createdBy(key: APIKey): string {
  return key.Metadata.find((kv) => kv.Key === 'created_by')?.Value ?? '';
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** The lifetimes the form offers, in days; the server gives 90 days to a key without an expiry */
export const EXPIRY_DAYS: readonly number[] = [30, 90, 180, 365];
export const DEFAULT_EXPIRY_DAYS = 90;
/** The choice of a date in place of a lifetime */
export const CUSTOM_EXPIRY = 0;

const rfc3339 = (time: number) => new Date(time).toISOString().replace(/\.\d+Z$/, 'Z');

/** The expiry so many days from now, as the API takes it */
export function expiryAfter(days: number, now = Date.now()): string {
  return rfc3339(now + days * DAY_MS);
}

/**
 * The expiry at the end of a local day given as `yyyy-mm-dd` (the value of
 * a date input); '' when it is not a date or the day is over, which the
 * server refuses
 */
export function expiryOn(day: string, now = Date.now()): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day.trim());
  if (!match) {
    return '';
  }
  const [year, month, date] = match.slice(1).map(Number);
  const end = new Date(year, month - 1, date, 23, 59, 59);
  // a day the calendar does not have (February 30) rolls over: refuse it
  if (end.getMonth() !== month - 1 || end.getDate() !== date || end.getTime() <= now) {
    return '';
  }
  return rfc3339(end.getTime());
}

/** The local day as a date input takes it, so many days from now */
export function dayAfter(days: number, now = Date.now()): string {
  const d = new Date(now + days * DAY_MS);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
