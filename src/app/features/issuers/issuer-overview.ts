import { ChangeDetectionStrategy, Component, computed, inject, resource } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import { Crl, IssuerStatus_Enum } from 'src/services/trustyca/protogen/pkix';
import { toUiError } from '../../core/api/errors';
import { CA_SERVICE } from '../../core/api/tokens';
import { RequestError } from '../../shared/ca-state/request-error';
import { Icon } from '../../shared/icon/icon';
import { KvItem, KvList } from '../../shared/kv-list/kv-list';
import { PemViewer } from '../../shared/pem-viewer/pem-viewer';
import { enumName } from '../../shared/pipes/enum-name.pipe';
import { formatFingerprint } from '../../shared/pipes/fingerprint.pipe';
import { expiresIn, formatTime } from '../../shared/pipes/time';
import { TenantStore } from '../../core/tenant/tenant.store';
import { IssuerPage } from './issuer-page';

/**
 * The Overview tab: the identity, the validity, the key and the lifecycle
 * of the issuer; for an upstream CA also the CRL its own tier signed, as
 * the organization serves it
 */
@Component({
  selector: 'app-issuer-overview',
  imports: [MatButtonModule, RouterLink, Icon, KvList, PemViewer, RequestError],
  template: `@if (page.current(); as i) {
    <section class="panel" aria-labelledby="identity-title">
      <header class="panel-header">
        <div>
          <h2 id="identity-title">Identity</h2>
          <p>The certificate of the issuer and the key behind it.</p>
        </div>
        @if (i.ParentID) {
          <a mat-stroked-button class="parent-link" [routerLink]="['/issuers', i.ParentID]">
            <app-icon name="link" />{{ parentLabel() }}
          </a>
        }
      </header>
      <app-kv-list [items]="identity()" [wide]="true" />
    </section>
    <section class="panel" aria-labelledby="lifecycle-title">
      <header class="panel-header">
        <div>
          <h2 id="lifecycle-title">Lifecycle</h2>
          <p>The scope, the status and the timestamps of the issuer record.</p>
        </div>
      </header>
      <app-kv-list [items]="lifecycle()" [wide]="true" />
    </section>
    @if (page.isExternal()) {
      <section class="panel upstream-crl" aria-labelledby="crl-title">
        <header class="panel-header">
          <div>
            <h2 id="crl-title">CRL</h2>
            <p>
              The revocation list the tier with the key of this CA signed, served at its CRL address
              until a newer one is imported.
            </p>
          </div>
        </header>
        @if (crl(); as c) {
          <app-kv-list class="crl-facts" [items]="crlFacts()" [wide]="true" />
          <div class="crl-pem">
            <app-pem-viewer [pem]="c.Pem" title="CRL" [fileName]="i.Label + '.crl.pem'" />
          </div>
        } @else if (noCrl()) {
          <p class="panel-note crl-missing">
            No CRL has been imported for this CA. A relying party that checks its CRL finds none at
            its address: import the one its tier published.
          </p>
        } @else if (imported.error()) {
          <div class="crl-pem">
            <app-request-error
              [error]="imported.error()"
              context="Could not read the CRL"
              (retry)="imported.reload()"
            />
          </div>
        } @else {
          <p class="panel-note" role="status">Loading the CRL…</p>
        }
      </section>
    }
  }`,
  styles: `
    :host {
      display: grid;
      gap: 20px;
    }
    .parent-link {
      flex-shrink: 0;
      font-size: 11px;
    }
    .parent-link app-icon {
      width: 14px;
      height: 14px;
      margin-right: 8px;
    }
    .crl-pem {
      padding: 0 24px 24px;
    }
    .panel-note {
      margin: 0;
      padding: 20px 24px;
      font-size: 12px;
      line-height: 1.7;
      color: var(--muted);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class IssuerOverview {
  private readonly ca = inject(CA_SERVICE);
  protected readonly page = inject(IssuerPage);
  private readonly tenant = inject(TenantStore);

  /**
   * The CRL of an upstream CA, by its key identifier; read again when an
   * import changes the number of the issuer
   */
  protected readonly imported = resource({
    params: () => {
      const i = this.page.current();
      return i?.Status === IssuerStatus_Enum.External && i.SKID
        ? { ikid: i.SKID, number: i.CrlNumber }
        : undefined;
    },
    loader: async ({ params }) => (await this.ca.getCRL({ IKID: params.ikid })).Crl,
  });
  protected readonly crl = computed<Crl | undefined>(() =>
    this.imported.hasValue() ? this.imported.value() : undefined,
  );
  /** True when the server has no CRL for the CA: none was imported yet */
  protected readonly noCrl = computed(() => {
    const err = this.imported.error();
    return err !== undefined && toUiError(err).kind === 'not-found';
  });
  protected readonly crlFacts = computed<KvItem[]>(() => {
    const c = this.crl();
    if (!c) {
      return [];
    }
    return [
      { key: 'Number', value: c.Number, mono: true },
      { key: 'Signed by', value: c.Issuer, mono: true },
      { key: 'This update', value: formatTime(c.ThisUpdate) },
      {
        key: 'Next update',
        value: c.NextUpdate ? `${formatTime(c.NextUpdate)} (${expiresIn(c.NextUpdate)})` : '',
      },
    ];
  });

  protected readonly identity = computed<KvItem[]>(() => {
    const i = this.page.current();
    if (!i) {
      return [];
    }
    const validity = i.NotAfter ? `${formatTime(i.NotBefore)} to ${formatTime(i.NotAfter)}` : '';
    return [
      { key: 'Subject', value: i.Subject, mono: true, empty: 'Not issued yet' },
      { key: 'Issuer', value: i.Issuer, mono: true, empty: 'Not issued yet' },
      { key: 'Serial number', value: i.SerialNumber, mono: true, empty: 'Not issued yet' },
      { key: 'Subject key ID', value: formatFingerprint(i.SKID), mono: true },
      {
        key: 'Issuer key ID',
        value: formatFingerprint(i.IKID),
        mono: true,
        empty: 'Not issued yet',
      },
      { key: 'SHA-256', value: formatFingerprint(i.Sha256), mono: true, empty: 'Not issued yet' },
      {
        key: 'Validity',
        value: validity ? `${validity} (${expiresIn(i.NotAfter)})` : '',
        empty: 'Not issued yet',
      },
      {
        key: 'Key provider',
        value: i.KeyProvider,
        empty:
          i.Status === IssuerStatus_Enum.External
            ? 'None: the key is in another tier'
            : 'Server default',
      },
    ];
  });

  protected readonly lifecycle = computed<KvItem[]>(() => {
    const i = this.page.current();
    if (!i) {
      return [];
    }
    return [
      { key: 'ID', value: i.ID, mono: true },
      { key: 'Type', value: enumName('AuthorityType', i.Type) },
      { key: 'Status', value: enumName('IssuerStatus', i.Status) },
      { key: 'Scope', value: this.tenant.scopeLabel(i.ProjectID) },
      {
        key: 'Parent issuer',
        value: i.ParentID,
        mono: true,
        empty: 'None: self-signed or externally signed',
      },
      {
        key: 'Last CRL number',
        value: i.CrlNumber,
        empty:
          i.Status === IssuerStatus_Enum.External ? 'No CRL imported yet' : 'No CRL published yet',
      },
      { key: 'Created', value: formatTime(i.CreatedAt) },
      { key: 'Updated', value: formatTime(i.UpdatedAt) },
    ];
  });

  /** 'Signed by <label>' when the list remembered the parent (the IKID of the issuer is its parent's SKID) */
  protected readonly parentLabel = computed(() => {
    const i = this.page.current();
    const label = i?.ParentID ? this.tenant.issuerLabel(i.IKID) : undefined;
    return label ? `Signed by ${label}` : 'Signed by its parent issuer';
  });
}
