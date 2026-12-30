import { PartialMessage } from '@protobuf-ts/runtime';
import {
  ListRevokedCertificatesRequest,
  PublishCrlsRequest,
} from 'src/services/trustyca/protogen/ca';
import { Crl, Issuer, IssuerStatus_Enum } from 'src/services/trustyca/protogen/pkix';
import { GO_DURATION_PATTERN } from '../../shared/forms/validators';
import { parseTime } from '../../shared/pipes/time';
import { StatusTone } from '../../shared/status-chip/status-tone';

/**
 * The rules of the revocation lists, without Angular (DESIGN.md section
 * 8.5), as the CRL publisher of trustyca applies them (`internal/ca/crl.go`):
 * which issuers publish a CRL, when one is due, and what a publish request
 * names.
 */

/** The renewal period of an issuer whose settings name none (`authority.DefaultCRLRenewal`) */
export const DEFAULT_CRL_RENEWAL_MS = 12 * 3_600_000;

const UNIT_MS: Readonly<Record<string, number>> = {
  ns: 1e-6,
  us: 1e-3,
  µs: 1e-3,
  μs: 1e-3,
  ms: 1,
  s: 1_000,
  m: 60_000,
  h: 3_600_000,
};

/** A Go duration ('12h', '1h30m', '36h0m0s') in milliseconds; undefined when it is none */
export function goDurationMs(text: string): number | undefined {
  const duration = text.trim();
  if (!GO_DURATION_PATTERN.test(duration)) {
    return undefined;
  }
  let total = 0;
  for (const [, amount, unit] of duration.matchAll(/(\d+(?:\.\d+)?)(ns|us|µs|μs|ms|s|m|h)/g)) {
    total += Number(amount) * UNIT_MS[unit];
  }
  return duration.startsWith('-') ? -total : total;
}

/**
 * How long before its next update the CRL of the issuer is renewed: the
 * value of its settings, or the default of the server when they name none
 * or one that is not positive
 */
export function crlRenewalMs(issuer: Pick<Issuer, 'Config'>): number {
  const configured = goDurationMs(issuer.Config?.CrlRenewal ?? '');
  return configured !== undefined && configured > 0 ? configured : DEFAULT_CRL_RENEWAL_MS;
}

/**
 * True for an issuer that publishes its CRL: Active or Archived, with a
 * certificate that has the cRLSign key usage. The CRL of an upstream CA is
 * signed in its own tier and imported; a Pending issuer has no certificate;
 * the certificates of an issuer without cRLSign name the CRL of another
 * party (a STIR/SHAKEN authority).
 */
export function publishesCrl(issuer: Pick<Issuer, 'Status' | 'CrlSign'>): boolean {
  return (
    issuer.CrlSign &&
    (issuer.Status === IssuerStatus_Enum.Active || issuer.Status === IssuerStatus_Enum.Archived)
  );
}

/**
 * Where the CRL of an issuer comes from, which is what its page offers:
 * - `published`: the issuer signs it here, on its schedule or on request
 * - `imported`: an upstream CA, whose tier signs the CRL; it is imported
 * - `ended`: the issuer is destroyed: the last CRL it signed stays, none follows
 * - `pending`: no certificate yet, so nothing was issued and nothing revoked
 * - `other`: the certificate has no cRLSign key usage: the certificates of
 *   the issuer name the CRL of another party, and no CRL is imported for
 *   an upstream CA
 */
export type CrlSource = 'published' | 'imported' | 'ended' | 'pending' | 'other';

export function crlSource(issuer: Pick<Issuer, 'Status' | 'CrlSign'>): CrlSource {
  switch (issuer.Status) {
    case IssuerStatus_Enum.Active:
    case IssuerStatus_Enum.Archived:
      return issuer.CrlSign ? 'published' : 'other';
    case IssuerStatus_Enum.External:
      return issuer.CrlSign ? 'imported' : 'other';
    case IssuerStatus_Enum.Destroyed:
      return issuer.CrlSign ? 'ended' : 'other';
    default:
      return 'pending';
  }
}

/** True when the deployment may have a CRL of the issuer to read */
export function servesCrl(source: CrlSource): boolean {
  return source === 'published' || source === 'imported' || source === 'ended';
}

/**
 * True when the issuer has signed certificates the organization keeps, so
 * some may be revoked: not a Pending one, and not an upstream CA, whose
 * certificates are records of its own tier
 */
export function issuesHere(source: CrlSource): boolean {
  return source !== 'pending' && source !== 'imported';
}

/**
 * Where the CRL of an issuer stands, as the server counts it:
 * - `expired`: the certificate of the issuer has ended, it publishes none
 * - `missing`: no CRL was published yet
 * - `overdue`: the next update is not after now
 * - `due`: the next update is within the renewal period
 * - `current`: any other
 */
export type CrlState = 'expired' | 'missing' | 'overdue' | 'due' | 'current';

export function crlState(
  issuer: Pick<Issuer, 'NotAfter' | 'Config'>,
  crl: Pick<Crl, 'NextUpdate'> | undefined,
  now = Date.now(),
): CrlState {
  const end = parseTime(issuer.NotAfter);
  if (end && end.getTime() <= now) {
    return 'expired';
  }
  const next = parseTime(crl?.NextUpdate);
  if (!next) {
    return 'missing';
  }
  if (next.getTime() <= now) {
    return 'overdue';
  }
  return next.getTime() <= now + crlRenewalMs(issuer) ? 'due' : 'current';
}

/** True when a publish of the due CRLs signs this one */
export function isDue(state: CrlState): boolean {
  return state === 'missing' || state === 'overdue' || state === 'due';
}

export const CRL_STATES: Readonly<Record<CrlState, { label: string; tone: StatusTone }>> = {
  current: { label: 'Current', tone: 'active' },
  due: { label: 'Due', tone: 'pending' },
  overdue: { label: 'Overdue', tone: 'expired' },
  missing: { label: 'No CRL yet', tone: 'pending' },
  expired: { label: 'Issuer expired', tone: 'neutral' },
};

/**
 * What the state of a CRL asks of the person, by where the CRL comes from:
 * a published one is signed again, an imported one is brought from the tier
 * that has the key. '' when there is nothing to do or to know.
 */
export function crlAdvice(source: CrlSource, state: CrlState): string {
  if (source === 'imported') {
    switch (state) {
      case 'expired':
        return 'The certificate of this CA has ended: the server takes no CRL for it any more.';
      case 'missing':
        return 'No CRL has been imported for this CA. A relying party that checks its CRL finds none at its address: import the one its tier published.';
      case 'overdue':
        return 'Past its next update: a relying party no longer accepts it. Import the CRL the tier with the key has published since.';
      case 'due':
        return 'Close to its next update: bring the next CRL from the tier that has the key and import it.';
      default:
        return '';
    }
  }
  if (source !== 'published') {
    return '';
  }
  switch (state) {
    case 'expired':
      return 'The certificate of the issuer has ended: it publishes no CRL any more.';
    case 'missing':
      return 'No CRL has been published yet. The server signs the first one on its schedule; a publish signs it now.';
    case 'overdue':
      return 'Past its next update: a relying party no longer accepts it. Publish a new one.';
    case 'due':
      return 'Within the renewal period: the server signs the next one on its schedule; a publish signs it now.';
    default:
      return '';
  }
}

export interface CrlRow {
  readonly issuer: Issuer;
  /** The current CRL; undefined when the issuer has published none */
  readonly crl?: Crl;
  readonly state: CrlState;
}

/**
 * The rows of the scope, by label: the issuers that publish a CRL, each
 * with its current one by its key identifier. A selected project has the
 * issuers of the project, which is what a publish for the project signs;
 * no selection has every issuer the caller reads.
 */
export function crlRows(
  issuers: readonly Issuer[],
  crls: ReadonlyMap<string, Crl>,
  projectId: string,
  now = Date.now(),
): CrlRow[] {
  return issuers
    .filter((i) => publishesCrl(i) && (!projectId || i.ProjectID === projectId))
    .map((issuer) => {
      const crl = crls.get(issuer.SKID);
      return { issuer, crl, state: crlState(issuer, crl, now) };
    })
    .sort((a, b) => a.issuer.Label.localeCompare(b.issuer.Label));
}

/**
 * PublishCrls for one issuer, forced: asked for by a person, the CRL is
 * signed now, due or not, which is how a revocation reaches the CRL
 * before its schedule. The request names the project of the issuer, the
 * scope a role granted in a project is authorized at.
 */
export function publishIssuerRequest(
  issuer: Pick<Issuer, 'SKID' | 'ProjectID'>,
): PartialMessage<PublishCrlsRequest> {
  return { ProjectID: issuer.ProjectID, IKID: issuer.SKID, Force: true };
}

/** PublishCrls for the due CRLs of the scope: the selected project, or every project the caller reads */
export function publishDueRequest(projectId: string): PartialMessage<PublishCrlsRequest> {
  return { ProjectID: projectId, IKID: '', Force: false };
}

/** What a publish did, for the notice */
export function publishedText(crls: readonly Pick<Crl, 'Number'>[], label = ''): string {
  if (crls.length === 0) {
    return label ? `The CRL of ${label} was not published` : 'No CRL was due';
  }
  if (label) {
    return `CRL ${crls[0].Number} of ${label} published`;
  }
  return crls.length === 1 ? '1 CRL published' : `${crls.length} CRLs published`;
}

export interface RevokedFilters {
  readonly projectId: string;
  /** The key identifier of an issuer, '' for every issuer */
  readonly ikid: string;
}

/** ListRevokedCertificates for the filters: the newest revocation first */
export function revokedListRequest(
  filters: RevokedFilters,
  limit: number,
  cursor: string,
): PartialMessage<ListRevokedCertificatesRequest> {
  return { ProjectID: filters.projectId, IKID: filters.ikid, Limit: limit, Cursor: cursor };
}

/** The file name of the CRL of an issuer */
export function crlFileName(label: string): string {
  const stem = label
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${(stem || 'issuer').toLowerCase()}.crl.pem`;
}
