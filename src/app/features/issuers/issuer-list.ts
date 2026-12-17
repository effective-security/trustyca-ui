import { Issuer, IssuerStatus_Enum } from 'src/services/trustyca/protogen/pkix';
import { ICaService } from 'src/services/trustyca/rpc/CaService';
import { loadAllPages } from '../../core/api/paged-resource';

/** The page size of the issuers a selector reads */
const ISSUER_PAGE_SIZE = 200;

/**
 * Every issuer the caller may read in the org, whatever the project
 * selection, for a selector or a cross-link: the page filters them by scope.
 */
export function loadIssuers(
  ca: Pick<ICaService, 'listIssuers'>,
  status = IssuerStatus_Enum.Unknown,
): Promise<Issuer[]> {
  return loadAllPages(async (cursor) => {
    const res = await ca.listIssuers({
      ProjectID: '',
      Status: status,
      Limit: ISSUER_PAGE_SIZE,
      Cursor: cursor,
    });
    return { items: res.Issuers, next: res.NextPage?.Cursor ?? '' };
  });
}
