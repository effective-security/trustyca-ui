import { SummaryResponse } from 'src/services/trustyca/protogen/ca';
import {
  Certificate,
  CertificateStatus_Enum,
  Crl,
  Issuer,
  IssuerStatus_Enum,
} from 'src/services/trustyca/protogen/pkix';
import { ChartPoint } from '../../shared/chart/chart.model';
import { formatTime, parseTime } from '../../shared/pipes/time';
import { CrlState, crlSource, crlState, isDue } from '../revocation/revocation.model';

/**
 * The rules of the dashboard, without Angular (DESIGN.md section 9): the
 * counts of the tiles, from `CA.GetSummary` or, for a server without it,
 * from the first pages of the lists; and the rows that need attention: the
 * certificates that expire, the issuers that wait for their certificate,
 * the CRLs to renew, the trust map, and the points of the two charts.
 */

const DAY_MS = 86_400_000;

/** The rows of a list the dashboard reads to count without the summary: past them a count is "100+" */
export const DERIVED_LIMIT = 100;
/** The rows of the two lists the charts are drawn from: the most the server gives in a page */
export const CHART_LIMIT = 500;
/** The days of the issuance chart, today the last */
export const ISSUED_DAYS = 14;
/** The weeks of the expiry chart, from now */
export const EXPIRY_WEEKS = 13;
/** A certificate is listed as expiring within these days, the middle bucket of the summary */
export const EXPIRING_DAYS = 30;

/** A number of rows: exact, or at least `value` when the list had more pages */
export interface Count {
  readonly value: number;
  readonly more: boolean;
}

const exact = (value: number): Count => ({ value, more: false });

/** '12', or '100+' for a count that is at least that */
export function countText(count: Count): string {
  return count.more ? `${count.value}+` : String(count.value);
}

/** One page of a list, and whether the list goes on */
export interface ListPage<T> {
  readonly items: readonly T[];
  readonly more: boolean;
}

export interface IssuerCounts {
  readonly active: Count;
  readonly pending: Count;
  readonly archived: Count;
  /** The upstream CAs: their certificate alone */
  readonly external: Count;
}

export interface CertificateCounts {
  readonly active: Count;
  /** Not known without the summary */
  readonly expired?: Count;
  readonly revoked?: Count;
}

/** The Active certificates that expire within 7, 30 and 90 days, each including the one before */
export interface ExpiringCounts {
  readonly week: Count;
  readonly month: Count;
  readonly quarter?: Count;
}

/** The issuers whose CRL the deployment serves, by the state of that CRL */
export interface CrlCounts {
  readonly issuers: number;
  readonly current: number;
  readonly due: number;
  readonly overdue: number;
  readonly missing: number;
}

/** The counts of the tiles; a group the caller does not read is left out */
export interface DashboardCounts {
  /** When the counts were taken, RFC3339; '' for counts derived from the lists */
  readonly at: string;
  readonly issuers?: IssuerCounts;
  readonly certificates?: CertificateCounts;
  readonly expiring?: ExpiringCounts;
  readonly crls?: CrlCounts;
}

/** The counts of `CA.GetSummary`: exact, at one time, a status the answer lacks counted as none */
export function summaryCounts(summary: SummaryResponse): DashboardCounts {
  const issuers = (status: IssuerStatus_Enum) =>
    exact(summary.Issuers.find((c) => c.Status === status)?.Count ?? 0);
  const certificates = (status: CertificateStatus_Enum) =>
    exact(summary.Certificates.find((c) => c.Status === status)?.Count ?? 0);
  const expiring = (days: number) =>
    exact(summary.Expiring.find((b) => b.Days === days)?.Count ?? 0);
  const crls = summary.Crls;
  return {
    at: summary.At,
    issuers: {
      active: issuers(IssuerStatus_Enum.Active),
      pending: issuers(IssuerStatus_Enum.Pending),
      archived: issuers(IssuerStatus_Enum.Archived),
      external: issuers(IssuerStatus_Enum.External),
    },
    certificates: {
      active: certificates(CertificateStatus_Enum.Active),
      expired: certificates(CertificateStatus_Enum.Expired),
      revoked: certificates(CertificateStatus_Enum.Revoked),
    },
    expiring: { week: expiring(7), month: expiring(30), quarter: expiring(90) },
    crls: {
      issuers: crls?.Issuers ?? 0,
      current: crls?.Current ?? 0,
      due: crls?.Due ?? 0,
      overdue: crls?.Overdue ?? 0,
      missing: crls?.Missing ?? 0,
    },
  };
}

/** True when the summary counts a CRL to renew: the dashboard then reads which */
export function hasCrlsToRenew(summary: SummaryResponse): boolean {
  const crls = summary.Crls;
  return !!crls && crls.Due + crls.Overdue + crls.Missing > 0;
}

/** What the dashboard read of the lists, for a server without the summary */
export interface DerivedInput {
  /** The project of the toolbar, '' for the organization */
  readonly projectId: string;
  /** The time the lists were read at */
  readonly now: number;
  /** Every issuer the caller reads in the organization */
  readonly issuers?: readonly Issuer[];
  /** The CRL of each issuer that has one, by its key identifier */
  readonly crls?: ReadonlyMap<string, Crl>;
  /** The first page of the Active certificates of the scope */
  readonly active?: ListPage<Certificate>;
  /** The first page of the Active ones whose validity ends within the weeks of the chart */
  readonly expiring?: ListPage<Certificate>;
  /** The newest page of the revoked certificates of the scope */
  readonly revoked?: ListPage<unknown>;
}

const inScope = (issuer: Pick<Issuer, 'ProjectID'>, projectId: string): boolean =>
  !projectId || issuer.ProjectID === projectId;

/**
 * The counts of the tiles from the lists: the fallback of a server without
 * `CA.GetSummary`. The issuers are counted to the end; a count of
 * certificates is the length of a first page, "at least" when the list has
 * more. A certificate past its validity is not expiring, as in the summary.
 */
export function derivedCounts(input: DerivedInput): DashboardCounts {
  const { projectId, now } = input;
  const issuers = input.issuers?.filter((i) => inScope(i, projectId));
  const count = (status: IssuerStatus_Enum) =>
    exact(issuers?.filter((i) => i.Status === status).length ?? 0);
  const paged = (page: ListPage<unknown>): Count => ({
    value: page.items.length,
    more: page.more,
  });
  const expiring = (page: ListPage<Certificate>, days: number): Count => ({
    value: expiringRows(page.items, now, days).length,
    more: page.more,
  });
  const states =
    input.issuers && input.crls ? crlStates(input.issuers, input.crls, projectId, now) : undefined;
  const crls = (state: CrlState) => states?.filter((s) => s.state === state).length ?? 0;
  return {
    at: '',
    issuers: issuers && {
      active: count(IssuerStatus_Enum.Active),
      pending: count(IssuerStatus_Enum.Pending),
      archived: count(IssuerStatus_Enum.Archived),
      external: count(IssuerStatus_Enum.External),
    },
    certificates: input.active && {
      active: paged(input.active),
      revoked: input.revoked && paged(input.revoked),
    },
    expiring: input.expiring && {
      week: expiring(input.expiring, 7),
      month: expiring(input.expiring, EXPIRING_DAYS),
      quarter: expiring(input.expiring, 90),
    },
    crls: states && {
      issuers: states.length,
      current: crls('current'),
      due: crls('due'),
      overdue: crls('overdue'),
      missing: crls('missing'),
    },
  };
}

export type TileKey = 'issuers' | 'certificates' | 'expiring' | 'revoked' | 'crls';

/** One tile: a number, what it counts, the numbers next to it, and where they are listed */
export interface Tile {
  readonly key: TileKey;
  readonly title: string;
  readonly value: string;
  readonly caption: string;
  readonly detail: string;
  readonly commands: readonly string[];
  /** True when the number asks for something to be done */
  readonly attention: boolean;
}

const parts = (...texts: (string | false | undefined)[]): string =>
  texts.filter((t): t is string => !!t).join(' · ');

/** The tiles of the groups that were read, in the order of the page */
export function dashboardTiles(counts: DashboardCounts): Tile[] {
  const tiles: Tile[] = [];
  const { issuers, certificates, expiring, crls } = counts;
  if (issuers) {
    tiles.push({
      key: 'issuers',
      title: 'Issuers',
      value: countText(issuers.active),
      caption: 'Active: they sign certificates',
      detail:
        parts(
          issuers.pending.value > 0 && `${countText(issuers.pending)} pending`,
          issuers.archived.value > 0 && `${countText(issuers.archived)} archived`,
          issuers.external.value > 0 && `${countText(issuers.external)} upstream`,
        ) || 'None waits for its certificate',
      commands: ['/issuers'],
      attention: issuers.pending.value > 0,
    });
  }
  if (certificates) {
    tiles.push({
      key: 'certificates',
      title: 'Certificates',
      value: countText(certificates.active),
      caption: 'Active: neither expired nor revoked',
      detail: certificates.expired
        ? `${countText(certificates.expired)} expired`
        : 'Of every issuer of the scope',
      commands: ['/certificates'],
      attention: false,
    });
  }
  if (expiring) {
    tiles.push({
      key: 'expiring',
      title: 'Expiring',
      value: countText(expiring.month),
      caption: `Active, ending within ${EXPIRING_DAYS} days`,
      detail: parts(
        `${countText(expiring.week)} within 7 days`,
        expiring.quarter && `${countText(expiring.quarter)} within 90`,
      ),
      commands: ['/certificates'],
      attention: expiring.week.value > 0,
    });
  }
  if (certificates?.revoked) {
    tiles.push({
      key: 'revoked',
      title: 'Revoked',
      value: countText(certificates.revoked),
      caption: 'Certificates revoked before their end',
      detail: 'Listed on the CRL of their issuer',
      commands: ['/revocation'],
      attention: false,
    });
  }
  if (crls) {
    const renew = crls.due + crls.overdue + crls.missing;
    tiles.push({
      key: 'crls',
      title: 'CRLs',
      value: String(renew),
      caption: 'To renew: due, overdue or none yet',
      detail:
        crls.issuers === 0
          ? 'No issuer serves a CRL'
          : parts(
              `${crls.current} of ${crls.issuers} current`,
              crls.overdue > 0 && `${crls.overdue} overdue`,
              crls.missing > 0 && `${crls.missing} without one`,
            ),
      commands: ['/revocation'],
      attention: crls.overdue + crls.missing > 0,
    });
  }
  return tiles;
}

/**
 * The Active certificates whose validity ends within the days, the soonest
 * first. One that has ended already is not expiring: it shows as Active
 * until the status task of the server marks it.
 */
export function expiringRows(
  certificates: readonly Certificate[],
  now: number,
  days = EXPIRING_DAYS,
): Certificate[] {
  const end = (c: Certificate) => parseTime(c.NotAfter)?.getTime() ?? 0;
  return certificates
    .filter(
      (c) =>
        c.Status === CertificateStatus_Enum.Active && end(c) > now && end(c) <= now + days * DAY_MS,
    )
    .sort((a, b) => end(a) - end(b));
}

/** The issuers of the scope that have their key and wait for their certificate, the oldest first */
export function pendingIssuers(issuers: readonly Issuer[], projectId: string): Issuer[] {
  return issuers
    .filter((i) => i.Status === IssuerStatus_Enum.Pending && inScope(i, projectId))
    .sort((a, b) => a.CreatedAt.localeCompare(b.CreatedAt));
}

/** True for an issuer whose CRL is renewed: it signs it here, or its tier does and it is imported */
function renewsCrl(issuer: Pick<Issuer, 'Status' | 'CrlSign'>): boolean {
  const source = crlSource(issuer);
  return source === 'published' || source === 'imported';
}

/** The issuers whose CRL the dashboard reads: the ones the summary counts */
export function crlIssuers(issuers: readonly Issuer[]): Issuer[] {
  return issuers.filter(renewsCrl);
}

/** A CRL of the scope with where it stands */
export interface CrlRow {
  readonly issuer: Issuer;
  readonly crl?: Crl;
  readonly state: CrlState;
  /** True for an upstream CA: its CRL is imported, never published */
  readonly imported: boolean;
}

/** The state of the CRL of every issuer of the scope that renews one and whose certificate lasts */
function crlStates(
  issuers: readonly Issuer[],
  crls: ReadonlyMap<string, Crl>,
  projectId: string,
  now: number,
): CrlRow[] {
  return crlIssuers(issuers)
    .filter((i) => inScope(i, projectId))
    .map((issuer) => {
      const crl = crls.get(issuer.SKID);
      return {
        issuer,
        crl,
        state: crlState(issuer, crl, now),
        imported: issuer.Status === IssuerStatus_Enum.External,
      };
    })
    .filter((row) => row.state !== 'expired');
}

const CRL_ORDER: Readonly<Record<CrlState, number>> = {
  overdue: 0,
  missing: 1,
  due: 2,
  current: 3,
  expired: 4,
};

/**
 * The CRLs of the scope to renew, the most pressing first: past their next
 * update, none yet, then within the renewal period; then by label
 */
export function crlsToRenew(
  issuers: readonly Issuer[],
  crls: ReadonlyMap<string, Crl>,
  projectId: string,
  now: number,
): CrlRow[] {
  return crlStates(issuers, crls, projectId, now)
    .filter((row) => isDue(row.state))
    .sort(
      (a, b) =>
        CRL_ORDER[a.state] - CRL_ORDER[b.state] || a.issuer.Label.localeCompare(b.issuer.Label),
    );
}

/** An issuer of the trust map with how far it is below a root */
export interface TrustRow {
  readonly issuer: Issuer;
  readonly depth: number;
}

/**
 * The trust map: the issuers as the chains they form, each under the one
 * that signed it, the roots first and the siblings by label. The signer is
 * the issuer `ParentID` names, or else the one whose key the certificate
 * names (`IKID`), which is how an issuer signed in another tier hangs under
 * its upstream CA. A selected project shows its issuers with the chain
 * above each, wherever that is kept. A Destroyed issuer is shown only
 * while something under it is not.
 */
export function trustRows(issuers: readonly Issuer[], projectId: string): TrustRow[] {
  const byId = new Map(issuers.map((i) => [i.ID, i]));
  const byKey = new Map(issuers.filter((i) => i.SKID).map((i) => [i.SKID, i]));
  const parentOf = (i: Issuer): Issuer | undefined => {
    const parent = (i.ParentID && byId.get(i.ParentID)) || (i.IKID ? byKey.get(i.IKID) : undefined);
    return parent && parent.ID !== i.ID ? parent : undefined;
  };
  const children = new Map<string, Issuer[]>();
  const roots: Issuer[] = [];
  for (const issuer of issuers) {
    const parent = parentOf(issuer);
    if (parent) {
      children.set(parent.ID, [...(children.get(parent.ID) ?? []), issuer]);
    } else {
      roots.push(issuer);
    }
  }
  // the issuers of the project and what is above them
  const wanted = new Set<string>();
  for (const issuer of issuers) {
    if (!inScope(issuer, projectId)) {
      continue;
    }
    for (let up: Issuer | undefined = issuer; up && !wanted.has(up.ID); up = parentOf(up)) {
      wanted.add(up.ID);
    }
  }
  const rows: TrustRow[] = [];
  const seen = new Set<string>();
  const byLabel = (a: Issuer, b: Issuer) => a.Label.localeCompare(b.Label);
  /** Adds the issuer and what is under it; false when nothing of it is shown */
  const add = (issuer: Issuer, depth: number): boolean => {
    if (seen.has(issuer.ID) || !wanted.has(issuer.ID)) {
      return false;
    }
    seen.add(issuer.ID);
    const at = rows.length;
    rows.push({ issuer, depth });
    let below = false;
    for (const child of [...(children.get(issuer.ID) ?? [])].sort(byLabel)) {
      below = add(child, depth + 1) || below;
    }
    if (issuer.Status === IssuerStatus_Enum.Destroyed && !below) {
      rows.splice(at, 1);
      return false;
    }
    return true;
  };
  for (const root of roots.sort(byLabel)) {
    add(root, 0);
  }
  // issuers that name each other have no root: none is lost, the first by label leads
  for (const issuer of [...issuers].sort(byLabel)) {
    add(issuer, 0);
  }
  return rows;
}

/** The points of a chart with what is said next to it */
export interface ChartSeries {
  readonly points: ChartPoint[];
  /** The sum of the points */
  readonly total: number;
  /** True when the list the points are counted from went on: see each chart */
  readonly partial: boolean;
}

const AXIS_DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });

/** The start of the local day `back` days before the day of `now` */
function dayStart(now: number, back: number): Date {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - back);
}

/**
 * The certificates issued on each of the last days, today the last, from
 * the newest records (`CreatedAt`, in local days). When the list went on,
 * the records before the oldest one read are not known: the day of that
 * one and the days before it are left out, so every column is a whole
 * count, and `partial` says that the chart is shorter than asked.
 */
export function issuedPerDay(
  certificates: readonly Pick<Certificate, 'CreatedAt'>[],
  more: boolean,
  now: number,
  days = ISSUED_DAYS,
): ChartSeries {
  const times = certificates
    .map((c) => parseTime(c.CreatedAt)?.getTime())
    .filter((t): t is number => t !== undefined);
  const oldest = more ? times.reduce((min, t) => Math.min(min, t), now) : -Infinity;
  const points: ChartPoint[] = [];
  let total = 0;
  for (let back = days - 1; back >= 0; back--) {
    const start = dayStart(now, back);
    if (start.getTime() <= oldest) {
      continue;
    }
    const end = dayStart(now, back - 1).getTime();
    const value = times.filter((t) => t >= start.getTime() && t < end).length;
    total += value;
    points.push({ label: AXIS_DAY.format(start), name: formatTime(start, 'date'), value });
  }
  return { points, total, partial: points.length < days };
}

/** The sum of the last `days` points, or undefined when the chart does not reach that far back */
export function issuedWithin(series: ChartSeries, days: number): number | undefined {
  return series.points.length >= days
    ? series.points.slice(-days).reduce((sum, p) => sum + p.value, 0)
    : undefined;
}

/**
 * The Active certificates whose validity ends in each of the coming weeks,
 * a week being seven days from now. When the list went on, each column is
 * at least its number, written with +, and `partial` says so.
 */
export function expiringPerWeek(
  certificates: readonly Certificate[],
  more: boolean,
  now: number,
  weeks = EXPIRY_WEEKS,
): ChartSeries {
  const WEEK_MS = 7 * DAY_MS;
  const counts = new Array<number>(weeks).fill(0);
  for (const c of expiringRows(certificates, now, weeks * 7)) {
    const end = parseTime(c.NotAfter)?.getTime() ?? 0;
    counts[Math.min(weeks - 1, Math.floor((end - now - 1) / WEEK_MS))]++;
  }
  const points = counts.map((value, week): ChartPoint => {
    const start = new Date(now + week * WEEK_MS);
    const last = new Date(now + (week + 1) * WEEK_MS);
    return {
      label: AXIS_DAY.format(start),
      name: `${formatTime(start, 'date')} to ${formatTime(last, 'date')}`,
      value,
      text: more && value > 0 ? `${value}+` : undefined,
    };
  });
  return { points, total: counts.reduce((sum, n) => sum + n, 0), partial: more };
}
