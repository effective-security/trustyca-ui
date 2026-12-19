import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  resource,
  signal,
  untracked,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { RpcError } from '@protobuf-ts/runtime-rpc';
import { Crl, RevokedCertificate } from 'src/services/trustyca/protogen/pkix';
import { isCaUnavailable } from 'src/services/trustyca/rpc/errors';
import { pagedResource } from '../../core/api/paged-resource';
import { CA_SERVICE } from '../../core/api/tokens';
import { AuthStore } from '../../core/auth/auth.store';
import { PreferencesStore } from '../../core/preferences/preferences.store';
import { CaUnavailable } from '../../shared/ca-state/ca-unavailable';
import { RequestError } from '../../shared/ca-state/request-error';
import { RowAction } from '../../shared/ca-state/row-action';
import { Icon } from '../../shared/icon/icon';
import { KvItem, KvList } from '../../shared/kv-list/kv-list';
import { NotifyService } from '../../shared/notify/notify';
import { PemViewer } from '../../shared/pem-viewer/pem-viewer';
import { expiresIn, formatTime } from '../../shared/pipes/time';
import { StatusChip } from '../../shared/status-chip/status-chip';
import {
  CRL_STATES,
  crlAdvice,
  crlFileName,
  crlSource,
  crlState,
  issuesHere,
  publishIssuerRequest,
  publishedText,
  revokedListRequest,
  servesCrl,
} from '../revocation/revocation.model';
import { RevokedTable } from '../revocation/revoked-table';
import { IssuerPage } from './issuer-page';

/** The CRL the deployment serves for the issuer, undefined when it has none, and when it was read */
interface CrlRead {
  readonly crl: Crl | undefined;
  readonly at: number;
}

interface RevokedParams {
  readonly orgId: string;
  readonly ikid: string;
  readonly pageSize: number;
}

/**
 * The Revocation tab (DESIGN.md section 8.1), with the rules and the table
 * of the Revocation page. The CRL of the issuer is one of two kinds, kept
 * apart: the one it signs here, with where it stands against its schedule
 * and its publication (`PublishCrls` for who may), and the one of an
 * upstream CA, which its own tier signs and which is imported from the
 * heading of the page. An issuer whose certificate has no cRLSign key usage
 * has none of either, and is told why. Below it, the certificates of the
 * issuer that were revoked.
 */
@Component({
  selector: 'app-issuer-revocation',
  imports: [
    MatButtonModule,
    CaUnavailable,
    Icon,
    KvList,
    PemViewer,
    RequestError,
    RevokedTable,
    StatusChip,
  ],
  template: `@if (page.current(); as i) {
    <section class="panel crl-panel" aria-labelledby="crl-title">
      <header class="panel-header">
        <div>
          <h2 id="crl-title">CRL</h2>
          <p class="crl-about">{{ about() }}</p>
        </div>
        @if (canPublish()) {
          <div class="panel-tools">
            <button
              mat-flat-button
              type="button"
              class="publish-crl"
              [disabled]="busy()"
              (click)="publish()"
            >
              <app-icon name="refresh" />{{ busy() ? 'Publishing…' : 'Publish CRL' }}
            </button>
          </div>
        }
      </header>
      @if (serves()) {
        @if (read(); as r) {
          @if (state(); as s) {
            <div class="crl-state">
              <app-status-chip [label]="states[s].label" [tone]="states[s].tone" />
              @if (advice(); as text) {
                <p>{{ text }}</p>
              }
            </div>
          } @else if (!r.crl) {
            <p class="panel-note crl-missing">
              No CRL was published before the key of this issuer was destroyed.
            </p>
          }
          @if (r.crl; as c) {
            <app-kv-list class="crl-facts" [items]="facts()" [wide]="true" />
            <div class="crl-pem">
              <app-pem-viewer [pem]="c.Pem" title="CRL" [fileName]="fileName()" />
            </div>
          }
        } @else if (unavailable()) {
          <app-ca-unavailable [error]="crl.error()" (retry)="crl.reload()" />
        } @else if (crl.error()) {
          <div class="crl-pem">
            <app-request-error
              [error]="crl.error()"
              context="Could not read the CRL"
              [allowRetry]="true"
              (retry)="crl.reload()"
            />
          </div>
        } @else {
          <p class="panel-note" role="status">Loading the CRL…</p>
        }
      }
    </section>
    @if (listsRevoked()) {
      <section class="panel revoked-panel" aria-labelledby="revoked-title">
        <header class="panel-header">
          <div>
            <h2 id="revoked-title">Revoked certificates</h2>
            <p>
              The certificates {{ i.Label }} issued that were revoked, in every project you read,
              newest revocation first.
            </p>
          </div>
        </header>
        <app-revoked-table
          [revoked]="revoked"
          [(pageSize)]="pageSize"
          [issuerColumn]="false"
          emptyTitle="No revoked certificate of this issuer"
        />
      </section>
    }
  }`,
  styleUrl: '../ca/ca-pages.scss',
  styles: `
    .crl-state {
      display: flex;
      align-items: flex-start;
      gap: 12px;
      padding: 16px 24px 0;
    }
    .crl-state app-status-chip {
      flex-shrink: 0;
    }
    .crl-state p {
      margin: 2px 0 0;
      font-size: 12px;
      line-height: 1.7;
      color: var(--muted);
    }
    .crl-pem {
      padding: 0 24px 24px;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class IssuerRevocation {
  private readonly ca = inject(CA_SERVICE);
  private readonly session = inject(AuthStore);
  private readonly notify = inject(NotifyService);
  protected readonly page = inject(IssuerPage);
  /** Until the CRL is read, an issuer is judged at the time the tab opened */
  private readonly opened = Date.now();

  protected readonly source = computed(() => {
    const issuer = this.page.current();
    return issuer ? crlSource(issuer) : 'pending';
  });
  protected readonly serves = computed(() => servesCrl(this.source()));
  /** The key the CRL is read by, '' when the issuer has none to read */
  private readonly ikid = computed(() => (this.serves() ? (this.page.current()?.SKID ?? '') : ''));

  /**
   * The CRL the deployment serves for the key of the issuer: NOT_FOUND
   * means it has none yet, any other failure is shown with a retry
   */
  protected readonly crl = resource({
    params: () => this.ikid() || undefined,
    loader: async ({ params: ikid }): Promise<CrlRead> => {
      try {
        return { crl: (await this.ca.getCRL({ IKID: ikid })).Crl, at: Date.now() };
      } catch (err) {
        if (err instanceof RpcError && err.code === 'NOT_FOUND') {
          return { crl: undefined, at: Date.now() };
        }
        throw err;
      }
    },
  });
  protected readonly read = computed(() => (this.crl.hasValue() ? this.crl.value() : undefined));
  protected readonly unavailable = computed(() => isCaUnavailable(this.crl.error()));

  /** Where the CRL stands, for the two kinds that are renewed; a last CRL is not judged */
  protected readonly state = computed(() => {
    const issuer = this.page.current();
    const read = this.read();
    const source = this.source();
    return issuer && read && (source === 'published' || source === 'imported')
      ? crlState(issuer, read.crl, read.at)
      : undefined;
  });
  protected readonly states = CRL_STATES;
  protected readonly advice = computed(() => {
    const state = this.state();
    return state ? crlAdvice(this.source(), state) : '';
  });
  protected readonly about = computed(() => {
    switch (this.source()) {
      case 'published':
        return 'The revocation list this issuer signs, served at its CRL address. The server renews it on its schedule; a publish signs a new one now, which is how a revocation reaches it sooner.';
      case 'imported':
        return 'The revocation list the tier with the key of this CA signed, served at its CRL address until a newer one is imported.';
      case 'ended':
        return 'The last revocation list this issuer signed. Its key is destroyed: no newer one follows.';
      case 'other':
        return 'This issuer signs no CRL: its certificate has no cRLSign key usage. The certificates under it name the CRL of another party, as those of a STIR/SHAKEN authority name the one of its policy administrator.';
      default:
        return 'This issuer has no certificate yet: it has issued nothing, and it publishes no CRL until it is activated.';
    }
  });
  protected readonly facts = computed<KvItem[]>(() => {
    const issuer = this.page.current();
    const crl = this.read()?.crl;
    if (!issuer || !crl) {
      return [];
    }
    const facts: KvItem[] = [
      { key: 'Number', value: crl.Number, mono: true },
      { key: 'Signed by', value: crl.Issuer, mono: true },
      { key: 'This update', value: formatTime(crl.ThisUpdate) },
      {
        key: 'Next update',
        value: crl.NextUpdate
          ? `${formatTime(crl.NextUpdate)} (${expiresIn(crl.NextUpdate).replace(/^expire[sd]/, 'due')})`
          : '',
      },
    ];
    if (this.state()) {
      facts.push({
        key: 'Renewal window',
        value: issuer.Config?.CrlRenewal,
        empty: '12h, the default of the server',
      });
    }
    return facts;
  });
  protected readonly fileName = computed(() => crlFileName(this.page.current()?.Label ?? ''));

  /**
   * Publish is for the CRL the issuer signs, while its certificate lasts:
   * the server refuses an upstream CA, an issuer without cRLSign and one
   * whose certificate has ended
   */
  protected readonly canPublish = computed(() => {
    const issuer = this.page.current();
    return (
      issuer !== undefined &&
      this.source() === 'published' &&
      this.session.can('/pb.CA/PublishCrls') &&
      crlState(issuer, undefined, this.read()?.at ?? this.opened) !== 'expired'
    );
  });
  /** The issuer is read again after a publish, whatever the answer: the CRL follows it */
  private readonly action = new RowAction(this.notify, () => this.page.reload());
  protected readonly busy = this.action.busy;

  /**
   * The certificates the issuer signed are records of the organization,
   * in the project each was issued in: the list names no project, so it has
   * those of every project the caller reads
   */
  protected readonly listsRevoked = computed(
    () => issuesHere(this.source()) && this.session.can('/pb.CA/ListRevokedCertificates'),
  );
  private readonly revokedKey = computed(() =>
    this.listsRevoked() ? (this.page.current()?.SKID ?? '') : '',
  );
  protected readonly pageSize = signal(inject(PreferencesStore).pageSize());
  protected readonly revoked = pagedResource<RevokedParams, RevokedCertificate>({
    params: () => {
      const orgId = this.session.orgId();
      const ikid = this.revokedKey();
      return orgId && ikid ? { orgId, ikid, pageSize: this.pageSize() } : undefined;
    },
    loader: async (p, cursor) => {
      const res = await this.ca.listRevokedCertificates(
        revokedListRequest({ projectId: '', ikid: p.ikid }, p.pageSize, cursor),
      );
      return { items: res.RevokedCertificates, next: res.NextPage?.Cursor ?? '' };
    },
  });

  constructor() {
    // The CRL is read again whenever the issuer is: after a publish here,
    // and after an import from the heading of the page. The CRL in place
    // stays while the next one is read; the first read is not repeated.
    effect(() => {
      this.page.current();
      untracked(() => this.crl.reload());
    });
  }

  /** Signs the CRL of the issuer now, due or not */
  protected publish(): Promise<void> {
    const issuer = this.page.current();
    if (!issuer) {
      return Promise.resolve();
    }
    return this.action.run(
      () => this.ca.publishCrls(publishIssuerRequest(issuer)),
      (res) => publishedText(res.Crls, issuer.Label),
      `The CRL of ${issuer.Label} was not published`,
    );
  }
}
