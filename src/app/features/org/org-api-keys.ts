import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { APIKey } from 'src/services/trustyca/protogen/orgs';
import { pagedResource } from '../../core/api/paged-resource';
import { ORGS_SERVICE } from '../../core/api/tokens';
import { AuthStore } from '../../core/auth/auth.store';
import { PreferencesStore } from '../../core/preferences/preferences.store';
import { TenantStore } from '../../core/tenant/tenant.store';
import { RowAction } from '../../shared/ca-state/row-action';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog';
import { ColumnDef } from '../../shared/data-table/column';
import { DataTable } from '../../shared/data-table/data-table';
import { Icon } from '../../shared/icon/icon';
import { NotifyService } from '../../shared/notify/notify';
import { ExpiresInPipe, RelativeTimePipe, Rfc3339DatePipe } from '../../shared/pipes/date.pipes';
import { StatusChip } from '../../shared/status-chip/status-chip';
import { ApiKeySecretDialog } from './api-key-secret-dialog';
import { apiKeyState, createdBy, scopeLabel } from './api-keys.model';
import { CreateApiKeyDialog } from './create-api-key-dialog';

/**
 * The API keys tab (DESIGN.md section 8.7): the keys of the org or of the
 * selected project, newest first, with their scopes, expiry and use; an
 * Admin creates one, sees its secret once, and deletes one.
 */
@Component({
  selector: 'app-org-api-keys',
  imports: [
    MatButtonModule,
    ColumnDef,
    DataTable,
    ExpiresInPipe,
    Icon,
    RelativeTimePipe,
    Rfc3339DatePipe,
    StatusChip,
  ],
  templateUrl: './org-api-keys.html',
  styleUrl: './org.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OrgApiKeys {
  private readonly orgs = inject(ORGS_SERVICE);
  private readonly session = inject(AuthStore);
  private readonly dialog = inject(MatDialog);
  private readonly notify = inject(NotifyService);
  private readonly confirm = inject(ConfirmService);
  protected readonly tenant = inject(TenantStore);
  /** The page size of ListAPIKeys: the preference of the person (Settings) */
  private readonly pageSize = inject(PreferencesStore).pageSize();
  protected readonly canRead = computed(() => this.session.can('/pb.Orgs/ListAPIKeys'));
  protected readonly canCreate = computed(() => this.session.can('/pb.Orgs/CreateAPIKey'));
  protected readonly canDelete = computed(() => this.session.can('/pb.Orgs/DeleteAPIKey'));
  protected readonly state = apiKeyState;
  protected readonly createdBy = createdBy;
  protected readonly scopeLabel = scopeLabel;
  protected readonly rowId = (key: APIKey): string => key.ID;

  /** The keys of the org, or of the project of the toolbar; they never carry a secret */
  protected readonly keys = pagedResource<{ orgId: string; projectId: string }, APIKey>({
    params: () =>
      this.canRead() && this.session.orgId()
        ? { orgId: this.session.orgId(), projectId: this.tenant.projectId() }
        : undefined,
    loader: async ({ projectId }, cursor) => {
      const res = await this.orgs.listAPIKeys({
        ProjectID: projectId,
        Limit: this.pageSize,
        Cursor: cursor,
      });
      return { items: res.APIKeys, next: res.NextPage?.Cursor ?? '' };
    },
  });
  /** The request of a row: one at a time, the list read again after it */
  private readonly action = new RowAction(this.notify, () => this.keys.reload());
  protected readonly busy = this.action.busy;

  /**
   * CreateAPIKey in a dialog, then the secret in another one, once: the key
   * with its secret lives in this call and in that dialog only
   */
  protected async create(): Promise<void> {
    const created = await CreateApiKeyDialog.open(this.dialog);
    if (!created) {
      return;
    }
    this.keys.reload();
    await ApiKeySecretDialog.open(this.dialog, created);
  }

  /** DeleteAPIKey after a confirmation: what signs in with the key is refused from then on */
  protected async remove(key: APIKey): Promise<void> {
    const scope = this.tenant.scopeLabel(key.ProjectID);
    const confirmed = await this.confirm.confirm({
      title: `Delete the API key ${key.Label}?`,
      message: `What signs in with ${key.Label} · ${scope} is refused from then on. A deleted key does not come back: a new one has another secret.`,
      details: [
        'A token the key already got works until it expires, an hour at most.',
        key.UsedCount > 0
          ? `The key signed in ${key.UsedCount} ${key.UsedCount === 1 ? 'time' : 'times'}: check what uses it first.`
          : 'The key never signed in.',
      ],
      confirmLabel: 'Delete key',
      destructive: true,
    });
    if (!confirmed) {
      return;
    }
    await this.action.run(
      () => this.orgs.deleteAPIKey({ ID: key.ID, ProjectID: key.ProjectID }),
      `API key ${key.Label} deleted · ${scope}`,
      'Could not delete the API key',
    );
  }
}
