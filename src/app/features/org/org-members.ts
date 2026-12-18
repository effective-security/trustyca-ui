import { ChangeDetectionStrategy, Component, computed, inject, resource } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { firstValueFrom } from 'rxjs';
import { AddMemberResponse, Invite, Membership } from 'src/services/trustyca/protogen/orgs';
import { ORGS_SERVICE } from '../../core/api/tokens';
import { AuthStore } from '../../core/auth/auth.store';
import { TenantStore } from '../../core/tenant/tenant.store';
import { ColumnDef } from '../../shared/data-table/column';
import { DataTable } from '../../shared/data-table/data-table';
import { Icon } from '../../shared/icon/icon';
import { NotifyService } from '../../shared/notify/notify';
import { Rfc3339DatePipe } from '../../shared/pipes/date.pipes';
import { EnumNamePipe } from '../../shared/pipes/enum-name.pipe';
import { StatusChip } from '../../shared/status-chip/status-chip';
import { AddMemberDialog } from './add-member-dialog';

@Component({
  selector: 'app-org-members',
  imports: [MatButtonModule, ColumnDef, DataTable, EnumNamePipe, Icon, Rfc3339DatePipe, StatusChip],
  templateUrl: './org-members.html',
  styleUrl: './org.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OrgMembers {
  private readonly orgs = inject(ORGS_SERVICE);
  private readonly session = inject(AuthStore);
  private readonly dialog = inject(MatDialog);
  private readonly notify = inject(NotifyService);
  protected readonly tenant = inject(TenantStore);
  protected readonly canRead = computed(() => this.session.can('/pb.Orgs/GetMembers'));
  protected readonly canAdd = computed(() => this.session.can('/pb.Orgs/AddMember'));

  protected readonly members = resource({
    params: () =>
      this.canRead() && this.session.orgId()
        ? {
            orgId: this.session.orgId(),
            projectId: this.tenant.projectId(),
          }
        : undefined,
    loader: ({ params }) => this.orgs.getMembers({ ProjectID: params.projectId }),
  });
  protected readonly rows = computed<(Membership | Invite)[]>(() => {
    if (!this.members.hasValue()) return [];
    const { Memberships, Invites } = this.members.value();
    return [...Memberships, ...Invites];
  });
  protected readonly rowId = (row: Membership | Invite): string =>
    ('UserID' in row ? 'member-' : 'invite-') + row.ID;

  protected async add(): Promise<void> {
    const ref = this.dialog.open<AddMemberDialog, void, AddMemberResponse>(AddMemberDialog, {
      width: '480px',
      maxWidth: 'calc(100vw - 32px)',
    });
    const result = await firstValueFrom(ref.afterClosed());
    if (result) {
      const grant = result.Invite ?? result.Membership;
      if (grant) {
        const action = result.Invite ? 'Invitation created' : 'Membership confirmed';
        this.notify.info(
          `${action} for ${grant.Email} · ${this.tenant.scopeLabel(grant.ProjectID)}`,
        );
      }
      this.members.reload();
    }
  }
}
