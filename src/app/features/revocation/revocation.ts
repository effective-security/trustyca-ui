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
import { RpcError } from '@protobuf-ts/runtime-rpc';
import { PartialMessage } from '@protobuf-ts/runtime';
import { PublishCrlsRequest } from 'src/services/trustyca/protogen/ca';
import {
  Crl,
  Issuer,
  IssuerStatus_Enum,
  RevokedCertificate,
} from 'src/services/trustyca/protogen/pkix';
import { isCaUnavailable } from 'src/services/trustyca/rpc/errors';
import { pagedResource } from '../../core/api/paged-resource';
import { CA_SERVICE } from '../../core/api/tokens';
import { AuthStore } from '../../core/auth/auth.store';
import { PreferencesStore } from '../../core/preferences/preferences.store';
import { TenantStore } from '../../core/tenant/tenant.store';
import { CaUnavailable } from '../../shared/ca-state/ca-unavailable';
import { RowAction } from '../../shared/ca-state/row-action';
import { ColumnDef } from '../../shared/data-table/column';
import { DataTable } from '../../shared/data-table/data-table';
import { downloadText } from '../../shared/files/download';
import { Icon } from '../../shared/icon/icon';
import { NotifyService } from '../../shared/notify/notify';
import { PageHeading } from '../../shared/page-heading/page-heading';
import { Rfc3339DatePipe, RelativeTimePipe } from '../../shared/pipes/date.pipes';
import { EnumNamePipe } from '../../shared/pipes/enum-name.pipe';
import { ScopeNamePipe } from '../../shared/pipes/scope-name.pipe';
import { StatusChip } from '../../shared/status-chip/status-chip';
import { issuerOptions } from '../certificates/certificates.model';
import { loadIssuers } from '../issuers/issuer-list';
import {
  CRL_STATES,
  CrlRow,
  crlFileName,
  crlRows,
  isDue,
  publishDueRequest,
  publishIssuerRequest,
  publishedText,
  revokedListRequest,
} from './revocation.model';

/** The issuers of the organization with the current CRL of each, by its key identifier */
interface CrlData {
  readonly issuers: readonly Issuer[];
  readonly crls: ReadonlyMap<string, Crl>;
  /** When the CRLs were read: what "due" is judged against */
  readonly at: number;
}

interface RevokedParams {
  readonly orgId: string;
  readonly projectId: string;
  readonly ikid: string;
  readonly pageSize: number;
}

/** What is being published: the key of one issuer, or the due CRLs of the scope */
const DUE = 'due';

/**
 * Revocation (DESIGN.md section 8.5): the current CRL of every issuer of
 * the scope that publishes one, with where it stands against its schedule,
 * its download, and its publication (`PublishCrls` for who may: one issuer
 * now, or the due ones of the scope); then the revoked certificates of the
 * scope, newest revocation first.
 */
@Component({
  selector: 'app-revocation',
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
    RelativeTimePipe,
    Rfc3339DatePipe,
    ScopeNamePipe,
    StatusChip,
  ],
  templateUrl: './revocation.html',
  styleUrls: ['../ca/ca-pages.scss', '../certificates/certificates.scss'],
  styles: `
    :host {
      display: grid;
      gap: 20px;
    }
    .panel-tools app-icon {
      width: 15px;
      height: 15px;
      margin-right: 8px;
    }
    .issuer-link {
      color: inherit;
      text-decoration: none;
    }
    .issuer-link:hover {
      text-decoration: underline;
    }
    .row-hint.overdue,
    .row-hint.due {
      color: #86481b;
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
export class Revocation {
  private readonly ca = inject(CA_SERVICE);
  private readonly router = inject(Router);
  private readonly notify = inject(NotifyService);
  protected readonly session = inject(AuthStore);
  protected readonly tenant = inject(TenantStore);

  /**
   * The issuers the caller reads in the organization, whatever the project
   * selection, and the current CRL of each one that publishes: an issuer
   * without a CRL yet answers NOT_FOUND, any other failure fails the list
   */
  private readonly data = resource({
    params: () => this.session.orgId() || undefined,
    loader: async ({ params: orgId }): Promise<CrlData> => {
      const issuers = await loadIssuers(this.ca);
      if (orgId === this.session.orgId()) {
        this.tenant.rememberIssuerLabels(
          issuers.filter((i) => i.SKID).map((i) => [i.SKID, i.Label] as const),
        );
      }
      const publishing = crlRows(issuers, new Map(), '');
      const found = await Promise.all(
        publishing.map(({ issuer }) =>
          this.ca.getCRL({ IKID: issuer.SKID }).then(
            (res) => res.Crl,
            (err: unknown) => {
              if (err instanceof RpcError && err.code === 'NOT_FOUND') {
                return undefined;
              }
              throw err;
            },
          ),
        ),
      );
      const crls = new Map<string, Crl>();
      publishing.forEach(({ issuer }, i) => {
        const crl = found[i];
        if (crl) {
          crls.set(issuer.SKID, crl);
        }
      });
      return { issuers, crls, at: Date.now() };
    },
  });
  private readonly loaded = computed(() => (this.data.hasValue() ? this.data.value() : undefined));
  protected readonly rows = computed(() => {
    const data = this.loaded();
    return data ? crlRows(data.issuers, data.crls, this.tenant.projectId(), data.at) : [];
  });
  protected readonly crlsLoading = computed(() => this.data.isLoading());
  protected readonly crlsError = computed(() => this.data.error());
  protected readonly unavailable = computed(() => isCaUnavailable(this.data.error()));
  protected readonly dueCount = computed(() => this.rows().filter((r) => isDue(r.state)).length);
  protected readonly scopeText = computed(() =>
    this.tenant.projectId()
      ? `the project ${this.tenant.selectionLabel()}`
      : 'the whole organization, org-wide and per project',
  );
  protected readonly canPublish = computed(() => this.session.can('/pb.CA/PublishCrls'));
  private readonly action = new RowAction(this.notify, () => this.data.reload());
  /** True while a publish is in flight: every publish control waits */
  protected readonly busy = this.action.busy;
  /** The key of the issuer whose CRL is being published, 'due' for the scope, '' for none */
  private readonly publishing = signal('');
  protected readonly publishingDue = computed(() => this.publishing() === DUE);
  protected readonly states = CRL_STATES;
  protected readonly rowId = (r: CrlRow): string => r.issuer.ID;

  /** The issuer of the revoked list belongs to a scope: another one starts without it */
  private readonly scope = computed(() => `${this.session.orgId()}/${this.tenant.projectId()}`);
  protected readonly ikid = linkedSignal({ source: this.scope, computation: () => '' });
  protected readonly pageSize = signal(inject(PreferencesStore).pageSize());
  protected readonly canListRevoked = computed(() =>
    this.session.can('/pb.CA/ListRevokedCertificates'),
  );
  protected readonly revoked = pagedResource<RevokedParams, RevokedCertificate>({
    params: () => {
      const orgId = this.session.orgId();
      return orgId && this.canListRevoked()
        ? {
            orgId,
            projectId: this.tenant.projectId(),
            ikid: this.ikid(),
            pageSize: this.pageSize(),
          }
        : undefined;
    },
    loader: async (p, cursor) => {
      const res = await this.ca.listRevokedCertificates(revokedListRequest(p, p.pageSize, cursor));
      return { items: res.RevokedCertificates, next: res.NextPage?.Cursor ?? '' };
    },
  });
  protected readonly revokedUnavailable = computed(() => isCaUnavailable(this.revoked.error()));
  protected readonly issuerChoices = computed(() =>
    issuerOptions(this.loaded()?.issuers ?? [], this.tenant.projectId()),
  );
  protected readonly revokedId = (r: RevokedCertificate): string => r.Certificate?.ID ?? '';
  protected readonly activeIssuer = IssuerStatus_Enum.Active;

  protected reload(): void {
    this.data.reload();
  }

  protected download(row: CrlRow): void {
    if (row.crl) {
      downloadText(crlFileName(row.issuer.Label), row.crl.Pem, 'application/x-pem-file');
    }
  }

  /** Signs the CRL of the issuer now, due or not */
  protected publish(row: CrlRow): Promise<void> {
    return this.send(
      row.issuer.SKID,
      publishIssuerRequest(row.issuer),
      row.issuer.Label,
      `The CRL of ${row.issuer.Label} was not published`,
    );
  }

  /** Signs the CRLs of the scope that are due */
  protected publishDue(): Promise<void> {
    return this.send(
      DUE,
      publishDueRequest(this.tenant.projectId()),
      '',
      'The due CRLs were not all published',
    );
  }

  protected open(revoked: RevokedCertificate): void {
    const id = revoked.Certificate?.ID;
    if (id) {
      void this.router.navigate(['/certificates', id]);
    }
  }

  /**
   * One publish at a time, as a row action: the CRLs are read again
   * whatever the answer, since a publish of a scope that fails has
   * published the others, and a failure that may pass offers Retry
   */
  private send(
    what: string,
    request: PartialMessage<PublishCrlsRequest>,
    label: string,
    failed: string,
  ): Promise<void> {
    return this.action.run(
      async () => {
        this.publishing.set(what);
        try {
          return await this.ca.publishCrls(request);
        } finally {
          this.publishing.set('');
        }
      },
      (res) => publishedText(res.Crls, label),
      failed,
    );
  }
}
