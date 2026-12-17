import type { PartialMessage } from '@protobuf-ts/runtime';
import { CreateCeremonyRequest } from 'src/services/trustyca/protogen/ca';
import { Issuer } from 'src/services/trustyca/protogen/pkix';
import { normalizeDigest } from '../../shared/pki/digest';

/** What the form of the signing step collects */
export interface SignRequestValues {
  /** The PKCS #10 request of the CA below, in PEM */
  readonly request: string;
  /** The SHA-256 of the request as the requesting tier showed it; optional */
  readonly sha256: string;
  /** The CA profile of the signing issuer */
  readonly profile: string;
  /** The last day of the certificate, 'YYYY-MM-DD'; '' for the expiry of the profile */
  readonly notAfter: string;
  /** The label of the certificate record; optional */
  readonly label: string;
  /** What the approvers of the ceremony should know; optional */
  readonly note: string;
}

/** The last second of a day in UTC, as RFC 3339; '' for no day */
export function endOfDay(day: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(day.trim()) ? `${day.trim()}T23:59:59Z` : '';
}

/**
 * The ceremony of the signing step: of the scope of the signing issuer,
 * whose policy it is under. The digest the requesting tier showed goes
 * with the request, for the server to compare.
 */
export function buildSigningCeremony(
  issuer: Pick<Issuer, 'ID' | 'ProjectID'>,
  values: SignRequestValues,
): PartialMessage<CreateCeremonyRequest> {
  return {
    ProjectID: issuer.ProjectID,
    Description: values.note.trim(),
    IssuerCertificate: {
      ProjectID: issuer.ProjectID,
      IssuerID: issuer.ID,
      Profile: values.profile.trim(),
      Request: values.request.trim(),
      RequestSha256: normalizeDigest(values.sha256),
      NotAfter: endOfDay(values.notAfter),
      Label: values.label.trim(),
    },
  };
}
