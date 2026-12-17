import { ItemStatus_Enum } from 'src/services/trustyca/protogen/types';
import {
  CeremonyStatus_Enum,
  CertificateStatus_Enum,
  IssuerStatus_Enum,
} from 'src/services/trustyca/protogen/pkix';

/**
 * The color families of the console (DESIGN.md section 11): the same tone
 * names drive chips, tiles and charts
 */
export type StatusTone =
  'active' | 'pending' | 'archived' | 'destroyed' | 'revoked' | 'expired' | 'neutral';

export function issuerStatusTone(status: IssuerStatus_Enum): StatusTone {
  switch (status) {
    case IssuerStatus_Enum.Active:
      return 'active';
    case IssuerStatus_Enum.Pending:
      return 'pending';
    case IssuerStatus_Enum.Archived:
      return 'archived';
    case IssuerStatus_Enum.Destroyed:
      return 'destroyed';
    // an upstream CA has no lifecycle here: it signs nothing and is not retired
    case IssuerStatus_Enum.External:
      return 'neutral';
    default:
      return 'neutral';
  }
}

/**
 * A ceremony that waits is pending, one that may run or has run is active;
 * a refusal, a withdrawal and a lapse each keep their own tone
 */
export function ceremonyStatusTone(status: CeremonyStatus_Enum): StatusTone {
  switch (status) {
    case CeremonyStatus_Enum.Pending:
      return 'pending';
    case CeremonyStatus_Enum.Approved:
    case CeremonyStatus_Enum.Executed:
      return 'active';
    case CeremonyStatus_Enum.Rejected:
    case CeremonyStatus_Enum.Failed:
      return 'revoked';
    case CeremonyStatus_Enum.Canceled:
      return 'archived';
    case CeremonyStatus_Enum.Expired:
      return 'expired';
    default:
      return 'neutral';
  }
}

export function certificateStatusTone(status: CertificateStatus_Enum): StatusTone {
  switch (status) {
    case CertificateStatus_Enum.Active:
      return 'active';
    case CertificateStatus_Enum.Revoked:
      return 'revoked';
    case CertificateStatus_Enum.Expired:
      return 'expired';
    default:
      return 'neutral';
  }
}

export function itemStatusTone(status: ItemStatus_Enum): StatusTone {
  switch (status) {
    case ItemStatus_Enum.Active:
      return 'active';
    case ItemStatus_Enum.Inactive:
      return 'archived';
    case ItemStatus_Enum.Invalid:
      return 'destroyed';
    default:
      return 'neutral';
  }
}
