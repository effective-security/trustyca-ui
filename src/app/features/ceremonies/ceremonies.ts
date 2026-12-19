import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import { Router } from '@angular/router';
import { Ceremony } from 'src/services/trustyca/protogen/ca';
import { CeremonyStatus_Enum, CeremonyType_Enum } from 'src/services/trustyca/protogen/pkix';
import { isCaUnavailable } from 'src/services/trustyca/rpc/errors';
import { pagedResource } from '../../core/api/paged-resource';
import { CA_SERVICE } from '../../core/api/tokens';
import { AuthStore } from '../../core/auth/auth.store';
import { PreferencesStore } from '../../core/preferences/preferences.store';
import { TenantStore } from '../../core/tenant/tenant.store';
import { CaUnavailable } from '../../shared/ca-state/ca-unavailable';
import { ColumnDef } from '../../shared/data-table/column';
import { DataTable } from '../../shared/data-table/data-table';
import { PageHeading } from '../../shared/page-heading/page-heading';
import { ExpiresInPipe, Rfc3339DatePipe } from '../../shared/pipes/date.pipes';
import { EnumNamePipe, enumName } from '../../shared/pipes/enum-name.pipe';
import { ScopeNamePipe } from '../../shared/pipes/scope-name.pipe';
import { StatusChip, ceremonyStatusTone } from '../../shared/status-chip/status-chip';
import { approvalsText, ceremonyLink, isOpen, operationText } from './ceremony.model';

interface CeremonyListParams {
  readonly projectId: string;
  readonly status: CeremonyStatus_Enum;
  readonly type: CeremonyType_Enum;
  readonly pageSize: number;
}

interface FilterOption<T> {
  readonly value: T;
  readonly label: string;
}

const STATUS_FILTERS: readonly FilterOption<CeremonyStatus_Enum>[] = [
  { value: CeremonyStatus_Enum.Unknown, label: 'All statuses' },
  ...[
    CeremonyStatus_Enum.Pending,
    CeremonyStatus_Enum.Approved,
    CeremonyStatus_Enum.Failed,
    CeremonyStatus_Enum.Executed,
    CeremonyStatus_Enum.Rejected,
    CeremonyStatus_Enum.Canceled,
    CeremonyStatus_Enum.Expired,
  ].map((value) => ({ value, label: enumName('CeremonyStatus', value) })),
];

const TYPE_FILTERS: readonly FilterOption<CeremonyType_Enum>[] = [
  { value: CeremonyType_Enum.Unknown, label: 'All types' },
  ...[
    CeremonyType_Enum.IssuerKey,
    CeremonyType_Enum.IssuerCertificate,
    CeremonyType_Enum.IssuerActivation,
    CeremonyType_Enum.IssuerImport,
    CeremonyType_Enum.IssuerDestruction,
    CeremonyType_Enum.PolicyChange,
  ].map((value) => ({ value, label: enumName('CeremonyType', value) })),
];

/**
 * The ceremonies of the org or of the selected project (DESIGN.md section
 * 8.10): ListCeremonies with the status and type filters and cursor
 * paging, newest first; a row opens the review of the ceremony
 */
@Component({
  selector: 'app-ceremonies',
  imports: [
    MatButtonModule,
    MatFormFieldModule,
    MatSelectModule,
    CaUnavailable,
    ColumnDef,
    DataTable,
    EnumNamePipe,
    ExpiresInPipe,
    PageHeading,
    Rfc3339DatePipe,
    ScopeNamePipe,
    StatusChip,
  ],
  templateUrl: './ceremonies.html',
  styleUrl: '../ca/ca-pages.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Ceremonies {
  private readonly ca = inject(CA_SERVICE);
  private readonly router = inject(Router);
  protected readonly session = inject(AuthStore);
  protected readonly tenant = inject(TenantStore);
  protected readonly statusFilters = STATUS_FILTERS;
  protected readonly typeFilters = TYPE_FILTERS;
  protected readonly status = signal(CeremonyStatus_Enum.Unknown);
  protected readonly type = signal(CeremonyType_Enum.Unknown);
  /** Starts at the preference of the person (Settings); the footer changes it for this visit */
  protected readonly pageSize = signal(inject(PreferencesStore).pageSize());

  protected readonly ceremonies = pagedResource<CeremonyListParams, Ceremony>({
    params: () =>
      this.session.orgId()
        ? {
            projectId: this.tenant.projectId(),
            status: this.status(),
            type: this.type(),
            pageSize: this.pageSize(),
          }
        : undefined,
    loader: async (p, cursor) => {
      const res = await this.ca.listCeremonies({
        ProjectID: p.projectId,
        Status: p.status,
        Type: p.type,
        Limit: p.pageSize,
        Cursor: cursor,
      });
      return { items: res.Ceremonies, next: res.NextPage?.Cursor ?? '' };
    },
  });

  protected readonly unavailable = computed(() => isCaUnavailable(this.ceremonies.error()));
  protected readonly filtered = computed(
    () =>
      this.status() !== CeremonyStatus_Enum.Unknown || this.type() !== CeremonyType_Enum.Unknown,
  );
  protected readonly scopeText = computed(() =>
    this.tenant.projectId()
      ? `the project ${this.tenant.selectionLabel()}`
      : 'the whole organization',
  );
  protected readonly rowId = (c: Ceremony): string => c.ID;
  protected readonly statusTone = ceremonyStatusTone;
  protected readonly approvals = approvalsText;
  protected readonly operation = operationText;
  protected readonly open = isOpen;

  protected show(c: Ceremony): void {
    const link = ceremonyLink(c);
    void this.router.navigate([...link.commands], { queryParams: link.queryParams });
  }

  protected clearFilters(): void {
    this.status.set(CeremonyStatus_Enum.Unknown);
    this.type.set(CeremonyType_Enum.Unknown);
  }
}
