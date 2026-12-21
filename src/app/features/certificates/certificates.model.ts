import { PartialMessage } from '@protobuf-ts/runtime';
import { ListCertificatesRequest } from 'src/services/trustyca/protogen/ca';
import {
  CertProfile,
  Certificate,
  CertificateStatus_Enum,
  Issuer,
  IssuerStatus_Enum,
} from 'src/services/trustyca/protogen/pkix';
import { parseTime } from '../../shared/pipes/time';

/**
 * The rules of the certificate list, without Angular (DESIGN.md section
 * 8.4, `server/service/backend/cert.go` and the certificate query of
 * trustyca): what the filters send, which issuers and profiles they offer,
 * and the status a row shows.
 */

const DAY_MS = 86_400_000;

/** The windows of the expiry filter, in days; 0 applies no filter */
export const EXPIRY_WINDOWS: readonly number[] = [7, 30, 90];

/** The statuses of the filter, in the order of the server; Unknown is every status */
export const CERTIFICATE_STATUSES: readonly CertificateStatus_Enum[] = [
  CertificateStatus_Enum.Active,
  CertificateStatus_Enum.Expired,
  CertificateStatus_Enum.Revoked,
];

export interface CertificateFilters {
  /** The project of the toolbar, '' for the org and every project the caller reads */
  readonly projectId: string;
  /** The key identifier of the issuer, '' for every issuer */
  readonly ikid: string;
  /** The label of the profile, '' for every profile */
  readonly profile: string;
  readonly status: CertificateStatus_Enum;
  /** RFC3339, '' for no expiry filter */
  readonly expiringBefore: string;
}

/** The time `days` from now in RFC3339, the ExpiringBefore of the window; '' for no window */
export function expiringBefore(days: number, now = Date.now()): string {
  return days > 0 ? new Date(now + days * DAY_MS).toISOString() : '';
}

/**
 * The status to list with once an expiry window is chosen. The server
 * filters on NotAfter alone, so every certificate that expired long ago
 * matches a window: "expiring" means the Active ones, unless the person
 * picked a status.
 */
export function statusForWindow(
  status: CertificateStatus_Enum,
  days: number,
): CertificateStatus_Enum {
  return days > 0 && status === CertificateStatus_Enum.Unknown
    ? CertificateStatus_Enum.Active
    : status;
}

/** ListCertificates for the filters and a page */
export function certificateListRequest(
  filters: CertificateFilters,
  limit: number,
  cursor: string,
): PartialMessage<ListCertificatesRequest> {
  return {
    ProjectID: filters.projectId,
    IKID: filters.ikid,
    Profile: filters.profile,
    Status: filters.status,
    ExpiringBefore: filters.expiringBefore,
    Limit: limit,
    Cursor: cursor,
  };
}

/**
 * The status a row shows. The server marks an Active certificate Expired
 * with a task some time after its validity ended; until then the row says
 * what the dates say.
 */
export function certificateStatus(
  cert: Pick<Certificate, 'Status' | 'NotAfter'>,
  now = Date.now(),
): CertificateStatus_Enum {
  if (cert.Status !== CertificateStatus_Enum.Active) {
    return cert.Status;
  }
  const end = parseTime(cert.NotAfter);
  return end && end.getTime() <= now
    ? CertificateStatus_Enum.Expired
    : CertificateStatus_Enum.Active;
}

/** True for a row of the scope: the project's own and the org-wide ones, or every row */
const inScope = (row: { ProjectID: string }, projectId: string): boolean =>
  !projectId || !row.ProjectID || row.ProjectID === projectId;

export interface IssuerOption {
  /** The SKID of the issuer, the IKID its certificates carry */
  readonly ikid: string;
  readonly label: string;
  readonly projectId: string;
  readonly status: IssuerStatus_Enum;
}

/**
 * The issuers of the filter: the ones whose key is, or was, in this
 * deployment and may have signed a certificate of the scope. A Pending
 * issuer signed nothing yet and the key of an upstream CA signs elsewhere.
 * A retired issuer stays: its certificates do.
 */
export function issuerOptions(
  issuers: readonly Pick<Issuer, 'Label' | 'SKID' | 'Status' | 'ProjectID'>[],
  projectId: string,
): IssuerOption[] {
  const seen = new Set<string>();
  const options: IssuerOption[] = [];
  for (const i of issuers) {
    if (
      !i.SKID ||
      seen.has(i.SKID) ||
      i.Status === IssuerStatus_Enum.Pending ||
      i.Status === IssuerStatus_Enum.External ||
      !inScope(i, projectId)
    ) {
      continue;
    }
    seen.add(i.SKID);
    options.push({ ikid: i.SKID, label: i.Label, projectId: i.ProjectID, status: i.Status });
  }
  return options.sort((a, b) => a.label.localeCompare(b.label) || a.status - b.status);
}

/** The profile labels of the filter: the profiles of the scope, once each */
export function profileOptions(
  profiles: readonly Pick<CertProfile, 'Label' | 'ProjectID'>[],
  projectId: string,
): string[] {
  const labels = profiles.filter((p) => inScope(p, projectId)).map((p) => p.Label);
  return [...new Set(labels)].sort((a, b) => a.localeCompare(b));
}

/** The issuer keys of a page that are not known yet, once each */
export function unknownIssuerKeys(
  certs: readonly Pick<Certificate, 'IKID'>[],
  known: (ikid: string) => boolean,
): string[] {
  return [...new Set(certs.map((c) => c.IKID).filter((k) => k && !known(k)))];
}
