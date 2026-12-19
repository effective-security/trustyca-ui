import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  linkedSignal,
  resource,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import { Router, RouterLink } from '@angular/router';
import {
  Certificate,
  CertificateStatus_Enum,
  IssuerStatus_Enum,
} from 'src/services/trustyca/protogen/pkix';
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
import { ExpiresInPipe, Rfc3339DatePipe } from '../../shared/pipes/date.pipes';
import { EnumNamePipe, enumName } from '../../shared/pipes/enum-name.pipe';
import { ScopeNamePipe } from '../../shared/pipes/scope-name.pipe';
import { expiryState } from '../../shared/pipes/time';
import { StatusChip, certificateStatusTone } from '../../shared/status-chip/status-chip';
import { loadIssuers } from '../issuers/issuer-list';
import { loadProfiles } from '../profiles/profile.model';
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
 * and expiry filters and cursor paging. The label of an issuer comes from
 * the labels the CA pages remembered; the keys of a page they do not hold
 * are asked for once (`ListIssuers{IKIDs}`). A row opens its certificate;
 * Issue certificate for who may sign.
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
      await this.resolveIssuers(p.orgId, res.Certificates);
      return { items: res.Certificates, next: res.NextPage?.Cursor ?? '' };
    },
  });

  private readonly issuers = resource({
    params: () => this.session.orgId() || undefined,
    loader: async () => {
      const rows = await loadIssuers(this.ca);
      this.rememberLabels(rows);
      return rows;
    },
  });
  private readonly profiles = resource({
    params: () => this.session.orgId() || undefined,
    loader: () => loadProfiles(this.ca, { ProjectID: '' }),
  });
  protected readonly issuerChoices = computed(() =>
    issuerOptions(this.issuers.hasValue() ? this.issuers.value() : [], this.tenant.projectId()),
  );
  protected readonly profileChoices = computed(() =>
    profileOptions(this.profiles.hasValue() ? this.profiles.value() : [], this.tenant.projectId()),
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

  /** The issuer keys the server was asked about in this visit, by org: it is asked once */
  private readonly asked = new Set<string>();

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

  /**
   * Asks for the issuers of a page whose label is not known. The rows do
   * not depend on the answer: without it they show the name of the issuer
   * as the certificate has it.
   */
  private async resolveIssuers(orgId: string, certs: readonly Certificate[]): Promise<void> {
    const key = (ikid: string) => `${orgId}/${ikid}`;
    const ikids = unknownIssuerKeys(
      certs,
      (ikid) => this.tenant.issuerLabel(ikid) !== undefined || this.asked.has(key(ikid)),
    );
    if (ikids.length === 0) {
      return;
    }
    try {
      const res = await this.ca.listIssuers({ ProjectID: '', IKIDs: ikids });
      ikids.forEach((ikid) => this.asked.add(key(ikid)));
      if (orgId === this.session.orgId()) {
        this.rememberLabels(res.Issuers);
      }
    } catch {
      // the next page asks again
    }
  }

  private rememberLabels(issuers: readonly { SKID: string; Label: string }[]): void {
    this.tenant.rememberIssuerLabels(
      issuers.filter((i) => i.SKID).map((i) => [i.SKID, i.Label] as const),
    );
  }
}
