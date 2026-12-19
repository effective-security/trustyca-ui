import { ChangeDetectionStrategy, Component, computed, inject, input, model } from '@angular/core';
import { Router } from '@angular/router';
import { RevokedCertificate } from 'src/services/trustyca/protogen/pkix';
import { isCaUnavailable } from 'src/services/trustyca/rpc/errors';
import type { PagedResource } from '../../core/api/paged-resource';
import { TenantStore } from '../../core/tenant/tenant.store';
import { CaUnavailable } from '../../shared/ca-state/ca-unavailable';
import { ColumnDef } from '../../shared/data-table/column';
import { DataTable } from '../../shared/data-table/data-table';
import { Rfc3339DatePipe } from '../../shared/pipes/date.pipes';
import { EnumNamePipe } from '../../shared/pipes/enum-name.pipe';
import { ScopeNamePipe } from '../../shared/pipes/scope-name.pipe';

/**
 * The revoked certificates of a list (`ListRevokedCertificates`), newest
 * revocation first as the server pages them: the certificate, its issuer,
 * when and why it was revoked, its project. A row opens the certificate.
 * The Revocation page shows the ones of the scope, the issuer page the ones
 * of the issuer, without the issuer column.
 */
@Component({
  selector: 'app-revoked-table',
  imports: [CaUnavailable, ColumnDef, DataTable, EnumNamePipe, Rfc3339DatePipe, ScopeNamePipe],
  template: `@if (unavailable()) {
      <app-ca-unavailable [error]="revoked().error()" (retry)="revoked().reload()" />
    } @else {
      <app-data-table
        class="revoked-table"
        label="Revoked certificates"
        [paged]="revoked()"
        [(pageSize)]="pageSize"
        [rowId]="rowId"
        [clickable]="true"
        emptyIcon="ban"
        [emptyTitle]="emptyTitle()"
        [emptyDescription]="emptyDescription()"
        (rowClick)="open($event)"
      >
        <ng-container
          *appColumn="'Certificate' of revoked(); header: 'Certificate'; primary: true; let r"
        >
          @if (r.Certificate; as c) {
            @if (c.Label) {
              {{ c.Label }}<small class="row-sub" [title]="c.Subject">{{ c.Subject }}</small>
            } @else {
              <span class="row-clip subject" [title]="c.Subject">{{ c.Subject || '—' }}</span>
            }
          }
        </ng-container>
        @if (issuerColumn()) {
          <ng-container *appColumn="'Issuer' of revoked(); header: 'Issuer'; width: '160px'; let r">
            @if (r.Certificate; as c) {
              @if (tenant.issuerLabel(c.IKID); as label) {
                <span class="row-clip" [title]="label">{{ label }}</span>
              } @else {
                <span class="row-clip row-muted" [title]="c.Issuer">{{ c.Issuer || '—' }}</span>
              }
            }
          </ng-container>
        }
        <ng-container *appColumn="'Serial' of revoked(); header: 'Serial'; width: '160px'; let r"
          ><span class="row-clip row-mono" [title]="r.Certificate?.SerialNumber ?? ''">{{
            r.Certificate?.SerialNumber
          }}</span></ng-container
        >
        <ng-container
          *appColumn="'RevokedAt' of revoked(); header: 'Revoked'; width: '170px'; let r"
        >
          {{ r.RevokedAt | rfc3339Date }}
        </ng-container>
        <ng-container *appColumn="'Reason' of revoked(); header: 'Reason'; width: '170px'; let r">
          {{ r.Reason | enumName: 'ReasonCode' }}
          @if (r.ReasonText) {
            <small class="row-hint note" [title]="r.ReasonText">{{ r.ReasonText }}</small>
          }
        </ng-container>
        <ng-container *appColumn="'Project' of revoked(); header: 'Project'; width: '140px'; let r"
          ><span class="row-muted">{{
            r.Certificate?.ProjectID ?? '' | scopeName
          }}</span></ng-container
        >
      </app-data-table>
    }`,
  styleUrls: ['../ca/ca-pages.scss', '../certificates/certificates.scss'],
  styles: `
    :host {
      display: block;
    }
    .note {
      display: block;
      max-width: 220px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RevokedTable {
  private readonly router = inject(Router);
  protected readonly tenant = inject(TenantStore);

  /** The pages of the list */
  readonly revoked = input.required<PagedResource<RevokedCertificate>>();
  /** The page size of the list, which the footer of the table changes */
  readonly pageSize = model.required<number>();
  /** False where every row has the same issuer: its own page */
  readonly issuerColumn = input(true);
  readonly emptyTitle = input('No revoked certificates');
  readonly emptyDescription = input('A certificate is listed here once it is revoked on its page.');

  protected readonly unavailable = computed(() => isCaUnavailable(this.revoked().error()));
  protected readonly rowId = (r: RevokedCertificate): string => r.Certificate?.ID ?? '';

  protected open(revoked: RevokedCertificate): void {
    const id = revoked.Certificate?.ID;
    if (id) {
      void this.router.navigate(['/certificates', id]);
    }
  }
}
