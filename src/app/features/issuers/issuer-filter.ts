import { inject, linkedSignal, resource } from '@angular/core';
import { CA_SERVICE } from '../../core/api/tokens';
import { AuthStore } from '../../core/auth/auth.store';
import { TenantStore } from '../../core/tenant/tenant.store';
import { loadIssuers } from './issuer-list';

/** The complete issuer selector is only needed after the filter first opens.
 * Retain the fields the filters use, not the certificates and chains. */
export function issuerFilter() {
  const ca = inject(CA_SERVICE);
  const session = inject(AuthStore);
  const tenant = inject(TenantStore);
  const opened = linkedSignal({ source: session.orgId, computation: () => false });
  const rows = resource({
    params: () =>
      opened() && session.can('/pb.CA/ListIssuers') ? session.orgId() || undefined : undefined,
    loader: async ({ params: orgId, abortSignal }) => {
      const issuers = await loadIssuers(ca);
      if (!abortSignal.aborted && orgId === session.orgId()) {
        tenant.rememberIssuerLabels(
          issuers.filter((i) => i.SKID).map((i) => [i.SKID, i.Label] as const),
        );
      }
      return issuers.map(({ SKID, Label, Status, ProjectID }) => ({
        SKID,
        Label,
        Status,
        ProjectID,
      }));
    },
  });
  return { opened, rows };
}
