import { CertProfile, Issuer } from 'src/services/trustyca/protogen/pkix';
import { ICaService } from 'src/services/trustyca/rpc/CaService';
import { loadIssuers } from '../issuers/issuer-list';
import { loadProfiles } from './profile.model';

/** What tells which issuers depend on a profile */
export interface ProfileDependents {
  /** Every issuer the caller reads */
  readonly issuers: readonly Issuer[];
  /**
   * The profiles of every scope with the label of a delegated OCSP responder:
   * the one of a project takes the place of the one of the organization
   */
  readonly responders: readonly CertProfile[];
}

/** The labels one ListProfiles takes */
const LABELS_PER_REQUEST = 500;

/** The profiles of every scope that the responder labels of the issuers name */
export async function loadResponders(
  ca: Pick<ICaService, 'listProfiles'>,
  issuers: readonly Issuer[],
): Promise<CertProfile[]> {
  const labels = [
    ...new Set(issuers.map((i) => i.Config?.DelegatedOcspProfile ?? '').filter((l) => l !== '')),
  ];
  const requests: Promise<CertProfile[]>[] = [];
  for (let i = 0; i < labels.length; i += LABELS_PER_REQUEST) {
    const Labels = labels.slice(i, i + LABELS_PER_REQUEST);
    requests.push(loadProfiles(ca, { ProjectID: '', Labels }));
  }
  return (await Promise.all(requests)).flat();
}

/** Reads the issuers and then the profiles that their responder labels name */
export async function loadProfileDependents(
  ca: Pick<ICaService, 'listIssuers' | 'listProfiles'>,
): Promise<ProfileDependents> {
  const issuers = await loadIssuers(ca);
  return { issuers, responders: await loadResponders(ca, issuers) };
}
