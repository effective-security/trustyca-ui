import {
  ChangeDetectionStrategy,
  Injector,
  Component,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatTabsModule } from '@angular/material/tabs';
import {
  ActivatedRoute,
  Router,
  RouterLink,
  RouterLinkActive,
  RouterOutlet,
} from '@angular/router';
import { map } from 'rxjs';
import { Ceremony } from 'src/services/trustyca/protogen/ca';
import { Issuer, IssuerStatus_Enum } from 'src/services/trustyca/protogen/pkix';
import { toUiError } from '../../core/api/errors';
import { CA_SERVICE } from '../../core/api/tokens';
import { CaUnavailable } from '../../shared/ca-state/ca-unavailable';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog';
import { EmptyState } from '../../shared/empty-state/empty-state';
import { Icon } from '../../shared/icon/icon';
import { NotifyService } from '../../shared/notify/notify';
import { RelativeTimePipe } from '../../shared/pipes/date.pipes';
import { EnumNamePipe } from '../../shared/pipes/enum-name.pipe';
import { ScopeNamePipe } from '../../shared/pipes/scope-name.pipe';
import { StatusChip, issuerStatusTone } from '../../shared/status-chip/status-chip';
import { ceremonyLink, leavesKey } from '../ceremonies/ceremony.model';
import { ActivateIssuerDialog } from './activate-issuer-dialog';
import { ImportCrlDialog } from './import-crl-dialog';
import { IssuerPage } from './issuer-page';

interface IssuerTab {
  readonly label: string;
  readonly path: string;
}

const OVERVIEW: IssuerTab = { label: 'Overview', path: 'overview' };
const CHAIN: IssuerTab = { label: 'Chain', path: 'chain' };
const PROFILES: IssuerTab = { label: 'Profiles', path: 'profiles' };
const REVOCATION: IssuerTab = { label: 'Revocation', path: 'revocation' };
const CONFIGURATION: IssuerTab = { label: 'Configuration', path: 'configuration' };

const TABS: readonly IssuerTab[] = [OVERVIEW, CHAIN, PROFILES, REVOCATION, CONFIGURATION];

/** A Pending issuer has no certificate: it has issued nothing, so nothing is revoked */
const PENDING_TABS: readonly IssuerTab[] = [OVERVIEW, CHAIN, PROFILES, CONFIGURATION];

/**
 * An upstream CA signs nothing here: it has no profiles and no settings to
 * change. Its Revocation tab has the CRL its own tier signed.
 */
const UPSTREAM_TABS: readonly IssuerTab[] = [OVERVIEW, CHAIN, REVOCATION];

/** The name the server gives the provider of a software key, which it stores itself */
const SOFTWARE_KEY_PROVIDER = 'inmem';

/** True when a key provider has the key: the server refuses to leave a software key */
function hasProviderKey(i: Issuer): boolean {
  return (
    i.KeyProviderID !== '' || (i.KeyProvider !== '' && i.KeyProvider !== SOFTWARE_KEY_PROVIDER)
  );
}

/**
 * One issuer (DESIGN.md section 8.1): its identity and status, the actions
 * its status allows and the tabs. Activate a Pending one and Destroy an
 * Archived one ask for a ceremony and open it; Archive an Active one and
 * the removal of a Pending issuer or of an upstream CA are direct. An
 * Active issuer signs the request of a CA below it, an upstream CA takes
 * the CRL its own tier signed. The Revocation tab is left out while the
 * issuer is Pending.
 */
@Component({
  selector: 'app-issuer-details',
  imports: [
    MatButtonModule,
    MatProgressBarModule,
    MatTabsModule,
    RouterLink,
    RouterLinkActive,
    RouterOutlet,
    CaUnavailable,
    EmptyState,
    EnumNamePipe,
    Icon,
    RelativeTimePipe,
    ScopeNamePipe,
    StatusChip,
  ],
  templateUrl: './issuer-details.html',
  styleUrl: './issuer-details.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class IssuerDetails {
  private readonly ca = inject(CA_SERVICE);
  private readonly injector = inject(Injector);
  private readonly dialog = inject(MatDialog);
  private readonly confirm = inject(ConfirmService);
  private readonly notify = inject(NotifyService);
  private readonly router = inject(Router);
  protected readonly page = inject(IssuerPage);
  protected readonly issuer = this.page.current;
  protected readonly tabs = computed(() => {
    if (this.page.isExternal()) {
      return UPSTREAM_TABS;
    }
    return this.issuer()?.Status === IssuerStatus_Enum.Pending ? PENDING_TABS : TABS;
  });
  protected readonly statusTone = issuerStatusTone;
  protected readonly PENDING = IssuerStatus_Enum.Pending;
  protected readonly EXTERNAL = IssuerStatus_Enum.External;
  /** True while a request of this page is in flight: its actions wait */
  protected readonly busy = signal(false);
  /** The failure of the read, when it is not the CA being unreachable */
  protected readonly failure = computed(() => {
    const err = this.page.issuer.error();
    return err === undefined || this.page.unavailable() ? undefined : toUiError(err);
  });
  private readonly routeId = toSignal(
    inject(ActivatedRoute).paramMap.pipe(map((params) => params.get('id') ?? '')),
    { initialValue: '' },
  );

  constructor() {
    effect(() => this.page.select(this.routeId()));
  }

  /** The activation step: the signed certificate and its chain, in a dialog, then its ceremony */
  protected async activate(): Promise<void> {
    const issuer = this.issuer();
    if (!issuer) {
      return;
    }
    const ceremony = await ActivateIssuerDialog.open(this.dialog, this.injector, issuer);
    if (ceremony) {
      await this.openCeremony(ceremony);
    }
  }

  /** UpdateIssuer{Status: Archived}: the issuer stops signing, CRL and OCSP go on */
  protected async archive(): Promise<void> {
    const issuer = this.issuer();
    if (!issuer) {
      return;
    }
    const confirmed = await this.confirm.confirm({
      title: `Archive ${issuer.Label}?`,
      message: 'The issuer stops signing certificates. It cannot become active again.',
      details: [
        'The certificates it issued stay valid: the CRL and the OCSP responses keep being served.',
        'The private key is kept; Destroy removes it later.',
      ],
      confirmLabel: 'Archive issuer',
      destructive: true,
    });
    if (confirmed) {
      await this.changeStatus(issuer, IssuerStatus_Enum.Archived, 'archived');
    }
  }

  /**
   * The destruction of the issuer (UpdateIssuer{Status: Destroyed}) is a
   * ceremony: asked for here, approved, and executed on its page after the
   * label is typed. The person can leave the key with its provider
   * (LeaveKey), for a provider that refuses for good or is gone.
   */
  protected async destroy(): Promise<void> {
    const issuer = this.issuer();
    if (!issuer) {
      return;
    }
    const inProvider = hasProviderKey(issuer);
    const confirmed = await this.confirm.confirmChoice({
      title: `Ask to destroy ${issuer.Label}?`,
      message:
        'A ceremony is created for the destruction of the issuer. Nothing is destroyed until it is approved and executed.',
      details: [
        inProvider
          ? `${issuer.KeyProvider} is asked to remove its private key, unless you leave it there. The audit event says what became of the key.`
          : 'Its private key is destroyed.',
        'Once executed, no CRL and no OCSP response is produced any more: relying parties can no longer check the certificates it issued.',
        'The issuer record and its certificate stay for the audit trail.',
      ],
      confirmLabel: 'Request ceremony',
      destructive: true,
      choice: inProvider
        ? {
            label: `Leave the key in ${issuer.KeyProvider}`,
            hint: 'Only for a key that was already removed there, or a provider that refuses for good or is gone. It is not asked to remove the key, and a key that is left can still sign until it is removed at the provider.',
          }
        : undefined,
    });
    if (!confirmed) {
      return;
    }
    try {
      await this.exclusive(async () => {
        const scope = this.page.scopeOf(issuer);
        const ceremony = await this.ca.createCeremony({
          ProjectID: scope,
          IssuerDestruction: {
            ID: issuer.ID,
            Status: IssuerStatus_Enum.Destroyed,
            ProjectID: scope,
            ...(confirmed.chosen ? { LeaveKey: true } : {}),
          },
        });
        // a server that is older than the field drops it, and has counted the approval
        const dropped =
          confirmed.chosen && !leavesKey(ceremony)
            ? `The server did not keep the choice to leave the key: this ceremony asks ${issuer.KeyProvider} to remove it. Cancel it to keep the key.`
            : '';
        if (dropped) {
          this.notify.warn(dropped);
        }
        if (!(await this.openCeremony(ceremony).catch(() => false))) {
          // the ceremony exists all the same: this is no failure to ask for it
          this.notify.warn(
            `${dropped} The ceremony for ${issuer.Label} was created, but its page did not open. Find it under Ceremonies.`.trim(),
          );
        }
      });
    } catch (err) {
      await this.notify.error(err, `Could not ask for the destruction of ${issuer.Label}`);
    }
  }

  /**
   * DeleteIssuer: a Pending issuer is given up with its key and its label
   * is free again; an upstream CA is removed once no issuer of the org is
   * under it
   */
  protected async remove(): Promise<void> {
    const issuer = this.issuer();
    if (!issuer) {
      return;
    }
    const upstream = issuer.Status === IssuerStatus_Enum.External;
    const confirmed = await this.confirm.confirm(
      upstream
        ? {
            title: `Remove ${issuer.Label}?`,
            message:
              'The certificate of the upstream CA is removed from the organization, and its CRL is no longer served for it.',
            details: [
              'The server refuses while an issuer of the organization is under this CA.',
              'It is registered again when an issuer under it is activated.',
            ],
            confirmLabel: 'Remove upstream CA',
            destructive: true,
          }
        : {
            title: `Delete ${issuer.Label}?`,
            message:
              'The key of the issuer is destroyed in its provider and its label is free again. A certificate signed for its request can no longer be used.',
            details: ['Start again with a new request when the first one was wrong.'],
            confirmLabel: 'Delete issuer',
            destructive: true,
          },
    );
    if (!confirmed) {
      return;
    }
    try {
      await this.exclusive(async () => {
        await this.ca.deleteIssuer({ ID: issuer.ID, ProjectID: this.page.scopeOf(issuer) });
        this.notify.info(
          upstream ? `Upstream CA ${issuer.Label} removed` : `Issuer ${issuer.Label} deleted`,
        );
        await this.router.navigate(['/issuers']);
      });
    } catch (err) {
      await this.notify.error(err, `Could not remove ${issuer.Label}`);
    }
  }

  /** ImportCrl for the upstream CA: the Revocation tab shows the new CRL */
  protected async importCrl(): Promise<void> {
    const crl = await ImportCrlDialog.open(this.dialog, this.injector);
    if (crl) {
      // the server finds the CA by the key that signed the CRL, whatever page asked
      const here = this.issuer();
      const other = crl.IssuerID !== '' && here !== undefined && crl.IssuerID !== here.ID;
      this.notify.info(
        other
          ? `CRL ${crl.Number} imported for another upstream CA: ${crl.Issuer || crl.IKID}`
          : `CRL ${crl.Number} imported`,
      );
      this.page.reload();
    }
  }

  /** Resolves false when the page did not open: the navigation was canceled */
  private openCeremony(ceremony: Ceremony): Promise<boolean> {
    const link = ceremonyLink(ceremony);
    return this.router.navigate([...link.commands], { queryParams: link.queryParams });
  }

  private async changeStatus(
    issuer: Issuer,
    status: IssuerStatus_Enum,
    done: string,
  ): Promise<void> {
    try {
      await this.exclusive(async () => {
        const updated = await this.ca.updateIssuer({
          ID: issuer.ID,
          Status: status,
          ProjectID: this.page.scopeOf(issuer),
        });
        this.page.updated(updated);
        this.notify.info(`Issuer ${updated.Label} ${done}`);
      });
    } catch (err) {
      await this.notify.error(err, `Could not change the status of ${issuer.Label}`);
    }
  }

  /**
   * Runs one request of the page at a time: a second click while it runs
   * does nothing. A failure is thrown once the page is free again, so the
   * report of it does not keep the actions waiting.
   */
  private async exclusive(fn: () => Promise<void>): Promise<void> {
    if (this.busy()) {
      return;
    }
    this.busy.set(true);
    try {
      await fn();
    } finally {
      this.busy.set(false);
    }
  }
}
