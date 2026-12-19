import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  resource,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import { Router, RouterLink } from '@angular/router';
import { CertProfile, IssuerStatus_Enum } from 'src/services/trustyca/protogen/pkix';
import { isCaUnavailable } from 'src/services/trustyca/rpc/errors';
import { pagedResource } from '../../core/api/paged-resource';
import { CA_SERVICE } from '../../core/api/tokens';
import { AuthStore } from '../../core/auth/auth.store';
import { PreferencesStore } from '../../core/preferences/preferences.store';
import { TenantStore } from '../../core/tenant/tenant.store';
import { CaUnavailable } from '../../shared/ca-state/ca-unavailable';
import { ColumnDef } from '../../shared/data-table/column';
import { DataTable } from '../../shared/data-table/data-table';
import { Icon } from '../../shared/icon/icon';
import { PageHeading } from '../../shared/page-heading/page-heading';
import { EnumNamePipe } from '../../shared/pipes/enum-name.pipe';
import { ScopeNamePipe } from '../../shared/pipes/scope-name.pipe';
import { StatusChip, itemStatusTone } from '../../shared/status-chip/status-chip';
import { loadIssuers } from '../issuers/issuer-list';
import { ANY_ISSUER, issuerLabelText } from './profile.model';

interface ProfileListParams {
  readonly projectId: string;
  readonly issuerLabel: string;
  readonly pageSize: number;
}

/**
 * The certificate profiles of the org or of the selected project (DESIGN.md
 * section 8.3): ListProfiles with the issuer filter and cursor paging; the
 * project selection is the scope filter, as on the other CA lists. Register
 * for an Admin; a row opens its profile.
 */
@Component({
  selector: 'app-profiles',
  imports: [
    MatButtonModule,
    MatFormFieldModule,
    MatSelectModule,
    RouterLink,
    CaUnavailable,
    ColumnDef,
    DataTable,
    EnumNamePipe,
    Icon,
    PageHeading,
    ScopeNamePipe,
    StatusChip,
  ],
  templateUrl: './profiles.html',
  styleUrl: '../ca/ca-pages.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Profiles {
  private readonly ca = inject(CA_SERVICE);
  private readonly router = inject(Router);
  protected readonly session = inject(AuthStore);
  protected readonly tenant = inject(TenantStore);
  protected readonly anyIssuer = ANY_ISSUER;
  protected readonly anyIssuerText = issuerLabelText(ANY_ISSUER);
  protected readonly issuerLabel = signal('');
  /** Starts at the preference of the person (Settings); the footer changes it for this visit */
  protected readonly pageSize = signal(inject(PreferencesStore).pageSize());

  protected readonly profiles = pagedResource<ProfileListParams, CertProfile>({
    params: () =>
      this.session.orgId()
        ? {
            projectId: this.tenant.projectId(),
            issuerLabel: this.issuerLabel(),
            pageSize: this.pageSize(),
          }
        : undefined,
    loader: async (p, cursor) => {
      const res = await this.ca.listProfiles({
        ProjectID: p.projectId,
        IssuerLabel: p.issuerLabel,
        Limit: p.pageSize,
        Cursor: cursor,
      });
      return { items: res.Profiles, next: res.NextPage?.Cursor ?? '' };
    },
  });

  private readonly issuers = resource({
    params: () => this.session.orgId() || undefined,
    loader: () => loadIssuers(this.ca),
  });
  /** The labels of the filter: the issuers that can still sign */
  protected readonly issuerLabels = computed(() => {
    const rows = this.issuers.hasValue() ? this.issuers.value() : [];
    const labels = rows.filter((i) => i.Status !== IssuerStatus_Enum.Destroyed).map((i) => i.Label);
    return [...new Set(labels)].sort((a, b) => a.localeCompare(b));
  });

  protected readonly unavailable = computed(() => isCaUnavailable(this.profiles.error()));
  protected readonly filtered = computed(() => this.issuerLabel() !== '');
  protected readonly scopeText = computed(() =>
    this.tenant.projectId()
      ? `the project ${this.tenant.selectionLabel()}. The org-wide profiles it inherits are listed under All projects`
      : 'the whole organization, org-wide and per project',
  );
  protected readonly canRegister = computed(() => this.session.can('/pb.CA/RegisterProfile'));
  protected readonly rowId = (p: CertProfile): string => p.ID;
  protected readonly statusTone = itemStatusTone;
  protected readonly issuerText = issuerLabelText;

  protected open(profile: CertProfile): void {
    void this.router.navigate(['/profiles', profile.ID]);
  }
}
