import { ChangeDetectionStrategy, Component, computed, inject, resource } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialog } from '@angular/material/dialog';
import { firstValueFrom } from 'rxjs';
import { AddMemberResponse, Invite, Membership } from 'src/services/trustyca/protogen/orgs';
import { ORGS_SERVICE } from '../../core/api/tokens';
import { AuthStore } from '../../core/auth/auth.store';
import { TenantStore } from '../../core/tenant/tenant.store';
import { RowAction } from '../../shared/ca-state/row-action';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog';
import { ColumnDef } from '../../shared/data-table/column';
import { DataTable } from '../../shared/data-table/data-table';
import { Icon } from '../../shared/icon/icon';
import { NotifyService } from '../../shared/notify/notify';
import { Rfc3339DatePipe } from '../../shared/pipes/date.pipes';
import { EnumNamePipe, enumName } from '../../shared/pipes/enum-name.pipe';
import { StatusChip } from '../../shared/status-chip/status-chip';
import { AddMemberDialog } from './add-member-dialog';
import { ChangeRoleDialog } from './change-role-dialog';
import {
  MemberRow,
  canManage,
  canWithdraw,
  grantableRoles,
  isInvite,
  isLastOwner,
} from './members.model';
import { OrgListScope } from './org-list-scope';

/**
 * The Members tab (DESIGN.md section 8.7): the grants and the invitations
 * of the org or of the selected project, and for an Admin what changes
 * them: AddMember, ChangeMemberRole, DeleteMember and DeleteInvite, each at
 * the scope of its row.
 */
@Component({
  selector: 'app-org-members',
  imports: [
    MatButtonModule,
    MatCheckboxModule,
    ColumnDef,
    DataTable,
    EnumNamePipe,
    Icon,
    Rfc3339DatePipe,
    StatusChip,
  ],
  templateUrl: './org-members.html',
  styleUrl: './org.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OrgMembers {
  private readonly orgs = inject(ORGS_SERVICE);
  private readonly session = inject(AuthStore);
  private readonly dialog = inject(MatDialog);
  private readonly notify = inject(NotifyService);
  private readonly confirm = inject(ConfirmService);
  protected readonly tenant = inject(TenantStore);
  protected readonly scope = new OrgListScope();
  protected readonly canRead = computed(() => this.session.can('/pb.Orgs/GetMembers'));
  protected readonly canAdd = computed(() => this.session.can('/pb.Orgs/AddMember'));
  private readonly canChange = computed(() => this.session.can('/pb.Orgs/ChangeMemberRole'));
  private readonly canRemove = computed(() => this.session.can('/pb.Orgs/DeleteMember'));
  protected readonly canDeleteInvite = computed(() => this.session.can('/pb.Orgs/DeleteInvite'));
  protected readonly hasActions = computed(
    () => this.canChange() || this.canRemove() || this.canDeleteInvite(),
  );
  protected readonly isInvite = isInvite;

  protected readonly members = resource({
    params: () =>
      this.canRead() && this.session.orgId()
        ? {
            orgId: this.session.orgId(),
            projectId: this.scope.projectId(),
          }
        : undefined,
    loader: ({ params }) => this.orgs.getMembers({ ProjectID: params.projectId }),
  });
  private readonly memberships = computed(() =>
    this.members.hasValue() ? this.members.value().Memberships : [],
  );
  protected readonly rows = computed<MemberRow[]>(() => {
    if (!this.members.hasValue()) return [];
    const { Memberships, Invites } = this.members.value();
    return [...Memberships, ...Invites];
  });
  protected readonly rowId = (row: MemberRow): string =>
    (isInvite(row) ? 'invite-' : 'member-') + row.ID;
  /** The request of a row: one at a time, the list read again after it */
  private readonly action = new RowAction(this.notify, () => this.members.reload());
  protected readonly busy = this.action.busy;

  /** True for the grant of the person signed in: another Admin changes it */
  protected isSelf(member: Membership): boolean {
    return member.UserID === this.session.profile().ID;
  }

  /** True for the only Owner of the org, which the server keeps */
  protected lastOwner(member: Membership): boolean {
    return isLastOwner(member, this.memberships());
  }

  /** True when the caller may change or take away the grant of the row */
  private manages(member: Membership): boolean {
    return canManage(
      member,
      this.memberships(),
      this.session.callerScope(),
      this.session.profile().ID,
    );
  }

  /** Another role than the one the member has must be there to change to */
  protected changes(member: Membership): boolean {
    return (
      this.canChange() &&
      this.manages(member) &&
      grantableRoles(this.session.callerScope(), member.ProjectID).length > 1
    );
  }

  protected withdraws(invite: Invite): boolean {
    return this.canDeleteInvite() && canWithdraw(invite, this.session.callerScope());
  }

  protected removes(member: Membership): boolean {
    return this.canRemove() && this.manages(member);
  }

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
        // A grant outside the filtered project would disappear on refresh.
        if (this.scope.filtered() && grant.ProjectID !== this.scope.projectId()) {
          this.scope.projectOnly.set(false);
          return;
        }
      }
      this.members.reload();
    }
  }

  /** ChangeMemberRole in a dialog that keeps the refusal of the server */
  protected async changeRole(member: Membership): Promise<void> {
    const changed = await ChangeRoleDialog.open(this.dialog, {
      member,
      roles: grantableRoles(this.session.callerScope(), member.ProjectID),
    });
    if (changed) {
      this.notify.info(
        `${member.Email} is now ${enumName('Role', changed.Role)} · ${this.tenant.scopeLabel(member.ProjectID)}`,
      );
      this.members.reload();
    }
  }

  /** DeleteMember after a confirmation: the grant of the row, and no other of the member */
  protected async remove(member: Membership): Promise<void> {
    const scope = this.tenant.scopeLabel(member.ProjectID);
    const confirmed = await this.confirm.confirm({
      title: `Remove ${member.Email}?`,
      message: `${member.Email} loses the ${enumName('Role', member.Role)} role · ${scope}, from the next request.`,
      details: [
        member.ProjectID
          ? 'A role in the organization or in another project is a grant of its own and stays.'
          : 'A role in a project is a grant of its own and stays: remove it in the project.',
        'A ceremony that waits for the approval of this member needs another approver.',
      ],
      confirmLabel: 'Remove member',
      destructive: true,
    });
    if (!confirmed) {
      return;
    }
    await this.action.run(
      () => this.orgs.deleteMember({ UserID: member.UserID, ProjectID: member.ProjectID }),
      `${member.Email} removed · ${scope}`,
      'Could not remove the member',
    );
  }

  /** DeleteInvite after a confirmation: the address gets nothing when it signs in */
  protected async deleteInvite(invite: Invite): Promise<void> {
    const scope = this.tenant.scopeLabel(invite.ProjectID);
    const confirmed = await this.confirm.confirm({
      title: `Delete the invitation of ${invite.Email}?`,
      message: `${invite.Email} was invited as ${enumName('Role', invite.Role)} · ${scope}. Without the invitation a sign-in with this address grants nothing here.`,
      confirmLabel: 'Delete invitation',
      destructive: true,
    });
    if (!confirmed) {
      return;
    }
    await this.action.run(
      () => this.orgs.deleteInvite({ Email: invite.Email, ProjectID: invite.ProjectID }),
      `Invitation of ${invite.Email} deleted · ${scope}`,
      'Could not delete the invitation',
    );
  }
}
