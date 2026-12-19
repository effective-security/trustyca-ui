import { ChangeDetectionStrategy, Component, computed, inject, resource } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import { RpcError } from '@protobuf-ts/runtime-rpc';
import { SummaryResponse } from 'src/services/trustyca/protogen/ca';
import {
  Certificate,
  CertificateStatus_Enum,
  Crl,
  Issuer,
  IssuerStatus_Enum,
} from 'src/services/trustyca/protogen/pkix';
import { isCaUnavailable } from 'src/services/trustyca/rpc/errors';
import { INITIAL_CURSOR } from '../../core/api/paged-resource';
import { CA_SERVICE, ORGS_SERVICE } from '../../core/api/tokens';
import { AuthStore } from '../../core/auth/auth.store';
import { TenantStore } from '../../core/tenant/tenant.store';
import { CaUnavailable } from '../../shared/ca-state/ca-unavailable';
import { RequestError } from '../../shared/ca-state/request-error';
import { RowAction } from '../../shared/ca-state/row-action';
import { BarChart } from '../../shared/chart/bar-chart';
import { EmptyState } from '../../shared/empty-state/empty-state';
import { Icon, IconName } from '../../shared/icon/icon';
import { NotifyService } from '../../shared/notify/notify';
import { PageHeading } from '../../shared/page-heading/page-heading';
import { ExpiresInPipe, RelativeTimePipe, Rfc3339DatePipe } from '../../shared/pipes/date.pipes';
import { EnumNamePipe } from '../../shared/pipes/enum-name.pipe';
import { ScopeNamePipe } from '../../shared/pipes/scope-name.pipe';
import { formatTime } from '../../shared/pipes/time';
import { StatusChip, issuerStatusTone } from '../../shared/status-chip/status-chip';
import { expiringBefore } from '../certificates/certificates.model';
import { loadIssuers } from '../issuers/issuer-list';
import { eventActor, eventTarget } from '../org/events.model';
import { loadCrls } from '../revocation/crl-list';
import { CRL_STATES, publishIssuerRequest, publishedText } from '../revocation/revocation.model';
import {
  CHART_LIMIT,
  CrlRow,
  DERIVED_LIMIT,
  EXPIRING_DAYS,
  EXPIRY_WEEKS,
  ISSUED_DAYS,
  ListPage,
  TileKey,
  crlIssuers,
  crlsToRenew,
  dashboardTiles,
  derivedCounts,
  expiringPerWeek,
  expiringRows,
  hasCrlsToRenew,
  issuedPerDay,
  issuedWithin,
  pendingIssuers,
  summaryCounts,
  trustRows,
} from './dashboard.model';

/** What the dashboard read, in one round; a read the caller scope denies is left out */
interface DashboardData {
  readonly projectId: string;
  /** When the lists were read: what "expiring" and "due" are judged against */
  readonly at: number;
  /** The counts of the server; undefined for a server without the call, or a role without it */
  readonly summary?: SummaryResponse;
  readonly issuers?: Issuer[];
  /** The CRLs of the issuers that renew one; undefined when none was to renew, or not read */
  readonly crls?: Map<string, Crl>;
  /** The Active certificates whose validity ends within the weeks of the chart, a first page */
  readonly expiring?: ListPage<Certificate>;
  /** When the newest certificates were issued, a first page: the issuance chart */
  readonly recent?: ListPage<Pick<Certificate, 'CreatedAt'>>;
  /** The first pages the counts are derived from without the summary */
  readonly active?: ListPage<Certificate>;
  readonly revoked?: ListPage<unknown>;
}

const TILE_ICONS: Readonly<Record<TileKey, IconName>> = {
  issuers: 'layers',
  certificates: 'certificate',
  expiring: 'activity',
  revoked: 'ban',
  crls: 'refresh',
};

/** The rows of a panel before "and N more" */
const PANEL_ROWS = 8;
/** The events of the activity panel: the newest ones */
const ACTIVITY_ROWS = 8;

/**
 * The dashboard (DESIGN.md section 9): is the PKI of the scope healthy, and
 * what needs attention. The tiles are the counts of `CA.GetSummary`, exact
 * and at one time, for the organization or the project of the toolbar; a
 * server without the call has them derived from the first pages of the
 * lists, "100+" where a list goes on. Below: the trust map of the issuers,
 * two charts (the certificates issued a day and the ones that end a week),
 * and what asks for something to be done: the certificates that expire
 * within 30 days, the issuers that wait for their certificate, and the
 * CRLs to renew, published here for who may or imported for an upstream CA.
 * Last, the recent activity: the newest audit events (`Orgs.ListEvents`).
 */
@Component({
  selector: 'app-dashboard',
  imports: [
    MatButtonModule,
    RouterLink,
    BarChart,
    CaUnavailable,
    EmptyState,
    EnumNamePipe,
    ExpiresInPipe,
    Icon,
    PageHeading,
    RelativeTimePipe,
    RequestError,
    Rfc3339DatePipe,
    ScopeNamePipe,
    StatusChip,
  ],
  templateUrl: './dashboard.html',
  styleUrls: ['../ca/ca-pages.scss', './dashboard.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Dashboard {
  private readonly ca = inject(CA_SERVICE);
  private readonly orgs = inject(ORGS_SERVICE);
  private readonly notify = inject(NotifyService);
  protected readonly session = inject(AuthStore);
  protected readonly tenant = inject(TenantStore);

  protected readonly data = resource({
    params: () => {
      const orgId = this.session.orgId();
      return orgId ? { orgId, projectId: this.tenant.projectId() } : undefined;
    },
    loader: async ({ params: { orgId, projectId } }): Promise<DashboardData> => {
      const can = (method: string) => this.session.can('/pb.CA/' + method);
      const at = Date.now();
      const ProjectID = projectId;
      const listed = can('ListCertificates');
      const [summary, issuers, expiring, recent] = await Promise.all([
        can('GetSummary') ? this.summary(ProjectID) : undefined,
        can('ListIssuers') ? loadIssuers(this.ca) : undefined,
        // one list for the panel, the chart and, without the summary, the counts
        listed
          ? this.ca
              .listCertificates({
                ProjectID,
                Status: CertificateStatus_Enum.Active,
                ExpiringBefore: expiringBefore(EXPIRY_WEEKS * 7, at),
                Limit: CHART_LIMIT,
                Cursor: INITIAL_CURSOR,
              })
              .then((res) => ({ items: res.Certificates, more: !!res.NextPage?.Cursor }))
          : undefined,
        // the newest of every status; only the time of each is kept
        listed
          ? this.ca
              .listCertificates({ ProjectID, Limit: CHART_LIMIT, Cursor: INITIAL_CURSOR })
              .then((res) => ({
                items: res.Certificates.map(({ CreatedAt }) => ({ CreatedAt })),
                more: !!res.NextPage?.Cursor,
              }))
          : undefined,
      ]);
      if (issuers && orgId === this.session.orgId()) {
        this.tenant.rememberIssuerLabels(
          issuers.filter((i) => i.SKID).map((i) => [i.SKID, i.Label] as const),
        );
      }
      // one GetCRL an issuer, so only when the server counts a CRL to renew, or counts nothing
      const crls =
        issuers && can('GetCRL') && (!summary || hasCrlsToRenew(summary))
          ? await loadCrls(this.ca, crlIssuers(issuers))
          : undefined;
      if (summary) {
        return { projectId, at, summary, issuers, crls, expiring, recent };
      }
      const [active, revoked] = await Promise.all([
        listed
          ? this.ca
              .listCertificates({
                ProjectID,
                Status: CertificateStatus_Enum.Active,
                Limit: DERIVED_LIMIT,
                Cursor: INITIAL_CURSOR,
              })
              .then((res) => ({ items: res.Certificates, more: !!res.NextPage?.Cursor }))
          : undefined,
        can('ListRevokedCertificates')
          ? this.ca
              .listRevokedCertificates({
                ProjectID,
                IKID: '',
                Limit: DERIVED_LIMIT,
                Cursor: INITIAL_CURSOR,
              })
              .then((res) => ({ items: res.RevokedCertificates, more: !!res.NextPage?.Cursor }))
          : undefined,
      ]);
      return { projectId, at, issuers, crls, expiring, recent, active, revoked };
    },
  });
  protected readonly loaded = computed(() =>
    this.data.hasValue() ? this.data.value() : undefined,
  );
  protected readonly unavailable = computed(() => isCaUnavailable(this.data.error()));

  private readonly counts = computed(() => {
    const data = this.loaded();
    if (!data) {
      return undefined;
    }
    return data.summary ? summaryCounts(data.summary) : derivedCounts({ ...data, now: data.at });
  });
  protected readonly tiles = computed(() => {
    const counts = this.counts();
    return counts ? dashboardTiles(counts) : [];
  });
  protected readonly icons = TILE_ICONS;
  /** Where the numbers come from, and of when */
  protected readonly countsNote = computed(() => {
    const counts = this.counts();
    if (!counts || this.tiles().length === 0) {
      return '';
    }
    return counts.at
      ? `Counted by the server at ${formatTime(counts.at)}.`
      : 'Counted from the first page of each list: a number with + is at least that.';
  });
  protected readonly scopeText = computed(() =>
    this.tenant.projectId()
      ? `the project ${this.tenant.selectionLabel()}`
      : 'the organization, org-wide and in every project you read',
  );

  protected readonly trust = computed(() => {
    const data = this.loaded();
    return data?.issuers ? trustRows(data.issuers, data.projectId) : undefined;
  });

  protected readonly days = EXPIRING_DAYS;
  private readonly expiringAll = computed(() => {
    const data = this.loaded();
    return data?.expiring ? expiringRows(data.expiring.items, data.at) : undefined;
  });
  protected readonly expiring = computed(() => this.expiringAll()?.slice(0, PANEL_ROWS));
  /** How many more expire than the panel shows; -1 when the list itself went on */
  protected readonly expiringMore = computed(() => {
    const all = this.expiringAll() ?? [];
    return this.loaded()?.expiring?.more ? -1 : Math.max(0, all.length - PANEL_ROWS);
  });

  /** The certificates issued a day, and what to say of them */
  protected readonly issued = computed(() => {
    const data = this.loaded();
    return data?.recent ? issuedPerDay(data.recent.items, data.recent.more, data.at) : undefined;
  });
  protected readonly issuedText = computed(() => {
    const series = this.issued();
    if (!series) {
      return '';
    }
    const week = issuedWithin(series, 7);
    const day = issuedWithin(series, 1);
    return week === undefined
      ? `${series.total} in the days shown`
      : `${week} in the last 7 days, ${day} today`;
  });
  protected readonly issuedDays = ISSUED_DAYS;
  protected readonly chartLimit = CHART_LIMIT;

  /** The Active certificates that end a week, and what to say of them */
  protected readonly ending = computed(() => {
    const data = this.loaded();
    return data?.expiring
      ? expiringPerWeek(data.expiring.items, data.expiring.more, data.at)
      : undefined;
  });
  protected readonly weeks = EXPIRY_WEEKS;

  protected readonly pending = computed(() => {
    const data = this.loaded();
    return data?.issuers ? pendingIssuers(data.issuers, data.projectId) : undefined;
  });
  /** Activate is a ceremony: who may ask for one is told to, the others open the issuer */
  protected readonly canActivate = computed(
    () => this.session.can('/pb.CA/CreateCeremony') && this.session.can('/pb.CA/ActivateIssuer'),
  );

  /** The CRLs to renew; undefined when the caller reads no issuer */
  protected readonly crls = computed<CrlRow[] | undefined>(() => {
    const data = this.loaded();
    if (!data?.issuers) {
      return undefined;
    }
    return data.crls ? crlsToRenew(data.issuers, data.crls, data.projectId, data.at) : [];
  });
  /** True when the server counts CRLs to renew that this caller does not read */
  protected readonly crlsUnread = computed(() => {
    const data = this.loaded();
    return !!data?.summary && !data.crls && hasCrlsToRenew(data.summary);
  });
  protected readonly crlStates = CRL_STATES;
  protected readonly canPublish = computed(() => this.session.can('/pb.CA/PublishCrls'));
  private readonly action = new RowAction(this.notify, () => this.reload());
  /** True while a publish is in flight: every publish control waits */
  protected readonly busy = this.action.busy;

  protected readonly statusTone = issuerStatusTone;

  /**
   * The newest audit events of the scope. They come from the organization
   * service, not from the CA: the panel has its own read, and shows while
   * the CA is not available.
   */
  protected readonly activity = resource({
    params: () => {
      const orgId = this.session.orgId();
      return orgId && this.session.can('/pb.Orgs/ListEvents')
        ? { orgId, projectId: this.tenant.projectId() }
        : undefined;
    },
    loader: async ({ params }) => {
      const res = await this.orgs.listEvents({
        ProjectID: params.projectId,
        Limit: ACTIVITY_ROWS,
        Cursor: INITIAL_CURSOR,
      });
      return res.Events;
    },
  });
  protected readonly canAudit = computed(() => this.session.can('/pb.Orgs/ListEvents'));
  protected readonly actor = eventActor;
  protected readonly target = eventTarget;

  /** Reads the dashboard again: the counts and the lists, and the events */
  protected reload(): void {
    this.data.reload();
    this.activity.reload();
  }
  protected readonly ACTIVE = IssuerStatus_Enum.Active;

  /** Signs the CRL of the issuer now; the dashboard is read again whatever the answer */
  protected publish(row: CrlRow): Promise<void> {
    return this.action.run(
      () => this.ca.publishCrls(publishIssuerRequest(row.issuer)),
      (res) => publishedText(res.Crls, row.issuer.Label),
      `The CRL of ${row.issuer.Label} was not published`,
    );
  }

  /** The summary, or undefined from a server that does not have the call: the lists count then */
  private async summary(ProjectID: string): Promise<SummaryResponse | undefined> {
    try {
      return await this.ca.getSummary({ ProjectID });
    } catch (err) {
      if (err instanceof RpcError && err.code === 'UNIMPLEMENTED') {
        return undefined;
      }
      throw err;
    }
  }
}
