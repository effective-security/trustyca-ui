import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  linkedSignal,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import { Router, RouterLink } from '@angular/router';
import {
  Certificate,
  CertProfile,
  CertificateStatus_Enum,
  IssuerStatus_Enum,
} from 'src/services/trustyca/protogen/pkix';
import { isCaUnavailable } from 'src/services/trustyca/rpc/errors';
import { Page, loadAllPages, pagedResource } from '../../core/api/paged-resource';
import { CA_SERVICE } from '../../core/api/tokens';
import { AuthStore } from '../../core/auth/auth.store';
import { PreferencesStore } from '../../core/preferences/preferences.store';
import { TenantStore } from '../../core/tenant/tenant.store';
import { CaUnavailable } from '../../shared/ca-state/ca-unavailable';
import { ColumnDef } from '../../shared/data-table/column';
import { DataTable } from '../../shared/data-table/data-table';
import { Icon } from '../../shared/icon/icon';
import { PageHeading } from '../../shared/page-heading/page-heading';
import { ExpiresInPipe, Rfc3339DatePipe } from '../../shared/pipes/date.pipes';
import { EnumNamePipe, enumName } from '../../shared/pipes/enum-name.pipe';
import { ScopeNamePipe } from '../../shared/pipes/scope-name.pipe';
import { expiryState } from '../../shared/pipes/time';
import { StatusChip, certificateStatusTone } from '../../shared/status-chip/status-chip';
import { issuerFilter } from '../issuers/issuer-filter';
import {
  CERTIFICATE_STATUSES,
  CertificateFilters,
  EXPIRY_WINDOWS,
  certificateListRequest,
  certificateStatus,
  expiringBefore,
  issuerOptions,
  profileOptions,
  statusForWindow,
  unknownIssuerKeys,
} from './certificates.model';

interface CertificateListParams extends CertificateFilters {
  readonly orgId: string;
  readonly pageSize: number;
}

interface FilterOption<T> {
  readonly value: T;
  readonly label: string;
}

const STATUS_FILTERS: readonly FilterOption<CertificateStatus_Enum>[] = [
  { value: CertificateStatus_Enum.Unknown, label: 'All statuses' },
  ...CERTIFICATE_STATUSES.map((value) => ({
    value,
    label: enumName('CertificateStatus', value),
  })),
];

const EXPIRY_FILTERS: readonly FilterOption<number>[] = [
  { value: 0, label: 'Any time' },
  ...EXPIRY_WINDOWS.map((value) => ({ value, label: `Within ${value} days` })),
];

/**
 * The certificates of the org or of the selected project (DESIGN.md section
 * 8.4): ListCertificates, newest first, with the issuer, profile, status
 * and expiry filters and cursor paging. Each page resolves just the issuer
 * keys and profile labels missing from the tenant cache. A profile link
 * names the current definition, which may have changed since issuance.
 */
@Component({
  selector: 'app-certificates',
  imports: [
    MatButtonModule,
    MatFormFieldModule,
    MatSelectModule,
    RouterLink,
    CaUnavailable,
    ColumnDef,
    DataTable,
    EnumNamePipe,
    ExpiresInPipe,
    Icon,
    PageHeading,
    Rfc3339DatePipe,
    ScopeNamePipe,
    StatusChip,
  ],
  templateUrl: './certificates.html',
  styleUrls: ['../ca/ca-pages.scss', './certificates.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Certificates {
  private readonly ca = inject(CA_SERVICE);
  private readonly destroy = inject(DestroyRef);
  private readonly router = inject(Router);
  protected readonly session = inject(AuthStore);
  protected readonly tenant = inject(TenantStore);
  protected readonly statusFilters = STATUS_FILTERS;
  protected readonly expiryFilters = EXPIRY_FILTERS;

  /** The issuers and profiles of the filters belong to a scope: another one starts without them */
  private readonly scope = computed(() => `${this.session.orgId()}/${this.tenant.projectId()}`);
  protected readonly ikid = linkedSignal({ source: this.scope, computation: () => '' });
  protected readonly profile = linkedSignal({ source: this.scope, computation: () => '' });
  protected readonly status = signal(CertificateStatus_Enum.Unknown);
  /** The expiry window in days, 0 for none */
  protected readonly expiring = signal(0);
  /** The end of the window, fixed when it is chosen so that every page has the same one */
  private readonly before = signal('');
  /** Starts at the preference of the person (Settings); the footer changes it for this visit */
  protected readonly pageSize = signal(inject(PreferencesStore).pageSize());

  protected readonly certificates = pagedResource<CertificateListParams, Certificate>({
    params: () => {
      const orgId = this.session.orgId();
      return orgId
        ? {
            orgId,
            projectId: this.tenant.projectId(),
            ikid: this.ikid(),
            profile: this.profile(),
            status: this.status(),
            expiringBefore: this.before(),
            pageSize: this.pageSize(),
          }
        : undefined;
    },
    loader: async (p, cursor) => {
      const res = await this.ca.listCertificates(certificateListRequest(p, p.pageSize, cursor));
      // Render the page immediately, even if a reference lookup is slow or fails.
      if (p.orgId === this.session.orgId() && !this.destroy.destroyed) {
        this.resolveReferences(res.Certificates);
      }
      return { items: res.Certificates, next: res.NextPage?.Cursor ?? '' };
    },
  });

  // Opening a filter is the only reason to read beyond the keys of the page.
  protected readonly issuers = issuerFilter();
  protected readonly profileFilter = linkedSignal({
    source: this.session.orgId,
    computation: () => false,
  });
  protected readonly profiles = pagedResource<string, Pick<CertProfile, 'Label' | 'ProjectID'>>({
    params: () =>
      this.profileFilter() && this.session.can('/pb.CA/ListProfiles')
        ? this.session.orgId() || undefined
        : undefined,
    loader: async (_, cursor) => {
      const res = await this.ca.listProfiles({ ProjectID: '', Limit: 200, Cursor: cursor });
      return {
        items: res.Profiles.map(({ Label, ProjectID }) => ({ Label, ProjectID })),
        next: res.NextPage?.Cursor ?? '',
      };
    },
  });
  protected readonly issuerChoices = computed(() =>
    issuerOptions(
      this.issuers.rows.hasValue() ? this.issuers.rows.value() : [],
      this.tenant.projectId(),
    ),
  );
  protected readonly profileChoices = computed(() =>
    profileOptions(this.profiles.items(), this.tenant.projectId()),
  );

  protected readonly unavailable = computed(() => isCaUnavailable(this.certificates.error()));
  protected readonly filtered = computed(
    () =>
      this.ikid() !== '' ||
      this.profile() !== '' ||
      this.status() !== CertificateStatus_Enum.Unknown ||
      this.expiring() !== 0,
  );
  protected readonly scopeText = computed(() =>
    this.tenant.projectId()
      ? `the project ${this.tenant.selectionLabel()}`
      : 'the whole organization, org-wide and per project',
  );
  protected readonly canIssue = computed(() => this.session.can('/pb.CA/SignCertificate'));
  protected readonly rowId = (c: Certificate): string => c.ID;
  protected readonly statusOf = certificateStatus;
  protected readonly statusTone = certificateStatusTone;
  protected readonly expiry = expiryState;
  protected readonly revoked = CertificateStatus_Enum.Revoked;
  protected readonly activeIssuer = IssuerStatus_Enum.Active;

  // Pending lookups and absent keys last only for this visit to the org.
  private readonly asked = computed(() => ({
    orgId: this.session.orgId(),
    issuers: new Set<string>(),
    profiles: new Set<string>(),
  }));

  protected open(certificate: Certificate): void {
    void this.router.navigate(['/certificates', certificate.ID]);
  }

  protected setExpiring(days: number): void {
    this.expiring.set(days);
    this.before.set(expiringBefore(days));
    this.status.update((status) => statusForWindow(status, days));
  }

  protected clearFilters(): void {
    this.ikid.set('');
    this.profile.set('');
    this.status.set(CertificateStatus_Enum.Unknown);
    this.setExpiring(0);
  }

  private resolveReferences(certs: readonly Certificate[]): void {
    const asked = this.asked();
    const ikids = unknownIssuerKeys(
      certs,
      (key) => this.tenant.issuerLabel(key) !== undefined || asked.issuers.has(key),
    );
    const labels = [...new Set(certs.map((c) => c.Profile))].filter(
      (label) => label && !this.tenant.hasProfileLabel(label) && !asked.profiles.has(label),
    );

    if (ikids.length && this.session.can('/pb.CA/ListIssuers')) {
      void this.lookup(
        asked.issuers,
        ikids,
        async (cursor) => {
          const res = await this.ca.listIssuers({
            ProjectID: '',
            IKIDs: ikids,
            Limit: 500,
            Cursor: cursor,
          });
          return { items: res.Issuers, next: res.NextPage?.Cursor ?? '' };
        },
        (rows) => this.rememberLabels(rows),
      );
    }
    if (
      labels.length &&
      this.session.can('/pb.CA/ListProfiles') &&
      this.session.can('/pb.CA/GetProfile')
    ) {
      void this.lookup(
        asked.profiles,
        labels,
        async (cursor) => {
          const res = await this.ca.listProfiles({
            ProjectID: '',
            Labels: labels,
            Limit: 500,
            Cursor: cursor,
          });
          return { items: res.Profiles, next: res.NextPage?.Cursor ?? '' };
        },
        (rows) => this.tenant.rememberProfileIds(rows),
      );
    }
  }

  /** A label can match many projects. Publish only a complete response,
   * and release the keys on failure so the next page can retry. */
  private async lookup<T>(
    pending: Set<string>,
    keys: string[],
    load: (cursor: string) => Promise<Page<T>>,
    remember: (rows: T[]) => void,
  ): Promise<void> {
    const visit = this.asked();
    const current = () => !this.destroy.destroyed && visit === this.asked();
    keys.forEach((key) => pending.add(key));
    try {
      const rows = await loadAllPages(async (cursor) =>
        current() ? load(cursor) : { items: [], next: '' },
      );
      if (current()) remember(rows);
    } catch {
      keys.forEach((key) => pending.delete(key));
    }
  }

  private rememberLabels(issuers: readonly { SKID: string; Label: string }[]): void {
    this.tenant.rememberIssuerLabels(
      issuers.filter((i) => i.SKID).map((i) => [i.SKID, i.Label] as const),
    );
  }
}
