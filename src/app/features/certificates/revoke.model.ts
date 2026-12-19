import { PartialMessage } from '@protobuf-ts/runtime';
import { RevokeCertificateRequest } from 'src/services/trustyca/protogen/ca';
import { Certificate, ReasonCode_Enum } from 'src/services/trustyca/protogen/pkix';

/**
 * The rules of a revocation, without Angular (DESIGN.md section 8.4), as
 * `RevokeCertificate` of trustyca takes it (`server/service/backend/cert.go`):
 * the reasons of RFC 5280 section 5.3.1 it accepts, the note it keeps and
 * the scope the request names.
 */

/** The bytes of UTF-8 a revocation note may have (`MaxLenForName` of the server) */
export const MAX_REVOCATION_NOTE = 260;

export interface RevocationReason {
  readonly value: ReasonCode_Enum;
  /** When the reason applies */
  readonly hint: string;
}

/**
 * The reasons the dialog offers, in the order of RFC 5280. RemoveFromCRL
 * is not one: it releases a certificate from hold, and the server refuses
 * it.
 */
export const REVOCATION_REASONS: readonly RevocationReason[] = [
  { value: ReasonCode_Enum.Unspecified, hint: 'No reason is given in the CRL' },
  {
    value: ReasonCode_Enum.KeyCompromise,
    hint: 'The private key is, or may be, known to someone else',
  },
  {
    value: ReasonCode_Enum.CACompromise,
    hint: 'The key of the CA that holds this certificate is compromised',
  },
  {
    value: ReasonCode_Enum.AffiliationChanged,
    hint: 'A name or other information in the certificate no longer holds',
  },
  { value: ReasonCode_Enum.Superseded, hint: 'Another certificate replaces this one' },
  {
    value: ReasonCode_Enum.CessationOfOperation,
    hint: 'The certificate is no longer needed for what it was issued for',
  },
  {
    value: ReasonCode_Enum.CertificateHold,
    hint: 'Meant as temporary, but nothing here releases a hold',
  },
  {
    value: ReasonCode_Enum.PrivilegeWithdrawn,
    hint: 'A privilege the certificate carries was withdrawn',
  },
  {
    value: ReasonCode_Enum.AACompromise,
    hint: 'For attribute certificates: the attribute authority is compromised',
  },
];

/**
 * What the dialog says about the reason chosen, '' for most. A hold is
 * permanent here: the server has no call that takes a certificate off the
 * CRL again.
 */
export function reasonWarning(reason: ReasonCode_Enum): string {
  return reason === ReasonCode_Enum.CertificateHold
    ? 'A hold cannot be released: the server does not take a certificate off the CRL again. The certificate stays revoked, with the reason Certificate Hold.'
    : '';
}

export interface RevokeValues {
  readonly reason: ReasonCode_Enum;
  readonly note: string;
}

/**
 * RevokeCertificate for the dialog: the certificate by its ID, the reason,
 * the note, and the project of the certificate, the scope a role granted
 * in a project is authorized at
 */
export function revokeRequest(
  cert: Pick<Certificate, 'ID' | 'ProjectID'>,
  values: RevokeValues,
): PartialMessage<RevokeCertificateRequest> {
  return {
    ID: cert.ID,
    Reason: values.reason,
    ReasonText: values.note.trim(),
    ProjectID: cert.ProjectID,
  };
}
