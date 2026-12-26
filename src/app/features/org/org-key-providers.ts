import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  resource,
  ViewContainerRef,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { firstValueFrom } from 'rxjs';
import {
  KeyProviderCheck_Enum as Check,
  KeyProviderCloud_Enum as Cloud,
  KeyProviderStatus_Enum as Status,
  OrgKeyProvider,
} from 'src/services/trustyca/protogen/pkix';
import {
  getAuthorityTypeDisplayName,
  getKeyProviderStatusDisplayName,
} from 'src/services/trustyca/rpc/enums';
import { CA_SERVICE } from '../../core/api/tokens';
import { AuthStore } from '../../core/auth/auth.store';
import { RequestError } from '../../shared/ca-state/request-error';
import { RowAction } from '../../shared/ca-state/row-action';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog';
import { Icon } from '../../shared/icon/icon';
import { KvItem, KvList } from '../../shared/kv-list/kv-list';
import { NotifyService } from '../../shared/notify/notify';
import { formatTime } from '../../shared/pipes/time';
import { StatusChip } from '../../shared/status-chip/status-chip';
import { KeyProviderDialog, KeyProviderDialogData } from './key-provider-dialog';

function roleCheck(p: OrgKeyProvider): string {
  switch (p.RoleCheck) {
    case Check.Passed:
      return 'Passed · The role requires its external ID.';
    case Check.Open:
      return 'Open · The role does not require its external ID.';
    case Check.Denied:
      return 'Denied · The service could not assume the role with its external ID.';
    default:
      return p.Identity.startsWith('arn:') ? 'No scheduled check yet' : 'No role configured';
  }
}

function providerDetails(p: OrgKeyProvider): KvItem[] {
  const items: KvItem[] = [
    { key: 'Provider ID', value: p.ID, mono: true },
    {
      key: 'Authority types',
      value: p.Types.map(getAuthorityTypeDisplayName).join(', '),
      empty: 'All types',
    },
    { key: 'Identity', value: p.Identity, mono: true, empty: 'No credentials yet' },
    { key: 'Last verified', value: formatTime(p.VerifiedAt), empty: 'Never' },
  ];
  if (p.Cloud === Cloud.AWS) {
    items.push({ key: 'Role check', value: roleCheck(p) });
    if (p.CheckedAt) items.push({ key: 'Last checked', value: formatTime(p.CheckedAt) });
    if (p.TrustPolicy) items.push({ key: 'External ID', value: p.ExternalID, mono: true });
  }
  if (p.Manufacturer) items.push({ key: 'URI manufacturer', value: p.Manufacturer, mono: true });
  if (p.Model) items.push({ key: 'URI model', value: p.Model, mono: true });
  return items;
}

@Component({
  selector: 'app-org-key-providers',
  imports: [MatButtonModule, RequestError, Icon, KvList, StatusChip],
  templateUrl: './org-key-providers.html',
  styleUrl: './org.scss',
  styles: `
    .panel-tools,
    .actions {
      flex-wrap: wrap;
    }
    .actions {
      display: flex;
      gap: 10px;
      padding: 16px 24px;
      border-top: 1px solid var(--border);
    }
    .panel-header div {
      min-width: 0;
      overflow-wrap: anywhere;
    }
    .policy {
      padding: 0 24px 18px;
      font-size: 13px;
    }
    .policy summary {
      cursor: pointer;
      font-weight: 550;
    }
    pre {
      font-family: var(--mono);
      background: var(--canvas);
      padding: 14px;
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }
    .blocked {
      background: #fbf5e6;
      color: #7a5a16;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OrgKeyProviders {
  private readonly ca = inject(CA_SERVICE);
  private readonly session = inject(AuthStore);
  private readonly dialog = inject(MatDialog);
  private readonly view = inject(ViewContainerRef);
  private readonly notify = inject(NotifyService);
  private readonly confirm = inject(ConfirmService);
  protected readonly aws = Cloud.AWS;
  protected readonly active = Status.Active;
  protected readonly status = getKeyProviderStatusDisplayName;
  protected readonly canRead = computed(() => this.session.can('/pb.CA/GetOrgKeyProviders'));
  protected readonly canRegister = computed(() => this.session.can('/pb.CA/RegisterKeyProvider'));
  protected readonly canUpdate = computed(() => this.session.can('/pb.CA/UpdateKeyProvider'));
  protected readonly canVerify = computed(() => this.session.can('/pb.CA/VerifyKeyProvider'));
  protected readonly canDelete = computed(() => this.session.can('/pb.CA/DeleteKeyProvider'));

  protected readonly providers = resource({
    params: () => (this.canRead() && this.session.orgId()) || undefined,
    loader: async () =>
      (await this.ca.getOrgKeyProviders()).Providers.map((provider) => ({
        provider,
        details: providerDetails(provider),
        blocked: provider.RoleCheck === Check.Open || provider.RoleCheck === Check.Denied,
      })),
  });
  /**
   * What the deployment takes of the providers of organizations
   * (ServerMetadata.OrgKeyProviders). Nothing from a server that does not
   * say, or did not answer: the page then offers everything and the server
   * refuses what it does not take.
   */
  private readonly deployment = resource({
    params: () => (this.canRead() && this.session.orgId()) || undefined,
    loader: async () => {
      try {
        return (await this.ca.getServerMetadata()).OrgKeyProviders;
      } catch {
        return undefined;
      }
    },
  });
  private readonly takes = computed(() =>
    this.deployment.hasValue() ? this.deployment.value() : undefined,
  );
  /** True when the server says that an organization registers no provider here */
  protected readonly notTaken = computed(() => this.takes()?.Enabled === false);
  private readonly action = new RowAction(this.notify, () => this.providers.reload());
  protected readonly busy = computed(
    () => this.action.busy() || this.providers.isLoading() || this.deployment.isLoading(),
  );

  /** Reads the providers and what the deployment takes again: a lookup that failed is asked once more */
  protected refresh(): void {
    this.providers.reload();
    this.deployment.reload();
  }

  protected async edit(provider: OrgKeyProvider | null): Promise<void> {
    const org = this.session.orgId();
    const ref = this.dialog.open<KeyProviderDialog, KeyProviderDialogData, OrgKeyProvider>(
      KeyProviderDialog,
      {
        data: { provider, awsRole: this.takes()?.AWSRole },
        viewContainerRef: this.view,
        width: '520px',
        maxWidth: 'calc(100vw - 32px)',
      },
    );
    const result = await firstValueFrom(ref.afterClosed());
    if (!result || this.session.orgId() !== org) return;
    this.providers.reload();
    this.notify.info(
      provider
        ? 'Credentials verified and saved'
        : result.Identity
          ? 'Provider registered. Verify access to activate it.'
          : 'Provider registered. Add credentials to activate it.',
    );
  }

  protected async copy(policy: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(policy);
      this.notify.info('Trust policy copied');
    } catch {
      this.notify.info('Select the policy text and copy it manually.');
    }
  }

  protected verify(p: OrgKeyProvider): void {
    const org = this.session.orgId();
    void this.action.run(
      () => {
        if (org !== this.session.orgId() || !this.canVerify())
          throw new Error('Provider access changed.');
        return this.ca.verifyKeyProvider({ ID: p.ID });
      },
      'Provider access verified',
      'Could not verify access',
    );
  }

  protected async remove(p: OrgKeyProvider): Promise<void> {
    const org = this.session.orgId();
    const confirmed = await this.confirm.confirm({
      title: `Delete ${p.Name}?`,
      message:
        'This removes the provider and its credentials from the organization. Keys in the cloud account stay intact.',
      details: [
        'Deletion is blocked while any issuer using the provider has a status other than Destroyed.',
      ],
      confirmLabel: 'Delete provider',
      destructive: true,
    });
    if (!confirmed || org !== this.session.orgId()) return;
    await this.action.run(
      () => {
        if (org !== this.session.orgId() || !this.canDelete())
          throw new Error('Provider access changed.');
        return this.ca.deleteKeyProvider({ ID: p.ID });
      },
      'Key provider deleted',
      'Could not delete provider',
    );
  }
}
