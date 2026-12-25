import { Injectable, computed, inject, resource, signal } from '@angular/core';
import { Issuer, IssuerStatus_Enum } from 'src/services/trustyca/protogen/pkix';
import { isCaUnavailable } from 'src/services/trustyca/rpc/errors';
import { toUiError } from '../../core/api/errors';
import { CA_SERVICE } from '../../core/api/tokens';
import { AuthStore } from '../../core/auth/auth.store';
import { TenantStore } from '../../core/tenant/tenant.store';

/**
 * The issuer of the details page and its tabs, provided on the route of
 * the page: one GetIssuer per ID and org, replaced by the answer of a
 * change, reloaded on demand. It says which actions the status and the
 * caller scope allow; the key operations are ceremonies, so they need the
 * method of the ceremony and the one of the operation.
 */
@Injectable()
export class IssuerPage {
  private readonly ca = inject(CA_SERVICE);
  private readonly auth = inject(AuthStore);
  private readonly tenant = inject(TenantStore);
  private readonly id = signal('');

  readonly issuer = resource({
    params: () => {
      const id = this.id();
      const orgId = this.auth.orgId();
      return id && orgId ? { id, orgId } : undefined;
    },
    loader: async ({ params }) => {
      const issuer = await this.ca.getIssuer({ ID: params.id });
      if (params.orgId === this.auth.orgId()) this.remember(issuer);
      return issuer;
    },
  });

  /** The issuer, once loaded */
  readonly current = computed(() => (this.issuer.hasValue() ? this.issuer.value() : undefined));
  readonly unavailable = computed(() => isCaUnavailable(this.issuer.error()));
  readonly notFound = computed(() => {
    const err = this.issuer.error();
    return err !== undefined && toUiError(err).kind === 'not-found';
  });

  /** True for an upstream CA: the certificate alone, its key is in another tier */
  readonly isExternal = computed(() => this.current()?.Status === IssuerStatus_Enum.External);

  /** The actions allowed by the current status and caller scope. */
  readonly canActivate = computed(
    () =>
      this.current()?.Status === IssuerStatus_Enum.Pending &&
      this.ceremony('/pb.CA/ActivateIssuer'),
  );
  readonly canRegister = computed(() => this.ceremony('/pb.CA/RegisterIssuer'));
  readonly canImport = computed(() => this.ceremony('/pb.CA/ImportIssuer'));
  readonly canRenew = computed(
    () =>
      this.current()?.Status === IssuerStatus_Enum.Active &&
      (this.canRegister() || this.canImport()),
  );
  readonly canArchive = computed(
    () =>
      this.current()?.Status === IssuerStatus_Enum.Active && this.auth.can('/pb.CA/UpdateIssuer'),
  );
  readonly canDestroy = computed(
    () =>
      this.current()?.Status === IssuerStatus_Enum.Archived && this.ceremony('/pb.CA/UpdateIssuer'),
  );
  /** The signing step of a tier: an Active issuer signs the request of a CA below it */
  readonly canSign = computed(
    () =>
      this.current()?.Status === IssuerStatus_Enum.Active &&
      this.ceremony('/pb.CA/SignIssuerCertificate'),
  );
  /** A Pending issuer is given up, an upstream CA nothing is under is removed */
  readonly canDelete = computed(() => {
    const status = this.current()?.Status;
    return (
      (status === IssuerStatus_Enum.Pending || status === IssuerStatus_Enum.External) &&
      this.auth.can('/pb.CA/DeleteIssuer')
    );
  });
  readonly canImportCrl = computed(() => this.isExternal() && this.auth.can('/pb.CA/ImportCrl'));
  readonly canConfigure = computed(() => this.auth.can('/pb.CA/UpdateIssuer'));

  /**
   * Shows the issuer of the route. The page state lives as long as the
   * route configuration, so an issuer that is opened again is read again:
   * a ceremony executed on another page may have changed it meanwhile.
   */
  select(id: string): void {
    if (id && id === this.id()) {
      this.issuer.reload();
    } else {
      this.id.set(id);
    }
  }

  reload(): void {
    this.issuer.reload();
  }

  /** Replaces the issuer with the answer of a change */
  updated(issuer: Issuer): void {
    this.issuer.set(issuer);
    this.remember(issuer);
  }

  /**
   * The ProjectID of a change request (BE-5): the project of the issuer,
   * the scope a project Admin is authorized at; '' for an org-wide issuer
   */
  scopeOf(issuer: Issuer): string {
    return issuer.ProjectID;
  }

  /** True when the caller may ask for a ceremony of the operation */
  private ceremony(method: string): boolean {
    return this.auth.can('/pb.CA/CreateCeremony') && this.auth.can(method);
  }

  private remember(issuer: Issuer): void {
    if (issuer.SKID) {
      this.tenant.rememberIssuerLabels([[issuer.SKID, issuer.Label]]);
    }
  }
}
