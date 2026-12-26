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

function rank(row: Issuer): number {
  if (row.Status === IssuerStatus_Enum.Active) return 2;
  return row.Status === IssuerStatus_Enum.Pending ? 1 : 0;
}

function preferred(row: Issuer, previous: Issuer): boolean {
  if (row.ProjectID !== previous.ProjectID) return !!row.ProjectID;
  if (rank(row) !== rank(previous)) return rank(row) > rank(previous);
  return Date.parse(row.CreatedAt) > Date.parse(previous.CreatedAt);
}

/** Resolve a label in its nearest scope, as GetIssuer does during a renewal. */
export function issuersByLabel(rows: readonly Issuer[], projectId: string): Map<string, Issuer> {
  const result = new Map<string, Issuer>();
  for (const row of rows) {
    if (row.ProjectID && row.ProjectID !== projectId) continue;
    const previous = result.get(row.Label);
    if (!previous || preferred(row, previous)) result.set(row.Label, row);
  }
  return result;
}
