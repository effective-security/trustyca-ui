import { ChangeDetectionStrategy, Component, effect, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import {
  MAT_DIALOG_DATA,
  MatDialog,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import { firstValueFrom } from 'rxjs';
import { Membership, Role_Enum } from 'src/services/trustyca/protogen/orgs';
import { ORGS_SERVICE } from '../../core/api/tokens';
import { TenantStore } from '../../core/tenant/tenant.store';
import { FocusInvalid } from '../../shared/forms/focus-invalid';
import { Operation } from '../../shared/ca-state/operation';
import { RequestError } from '../../shared/ca-state/request-error';
import { EnumNamePipe } from '../../shared/pipes/enum-name.pipe';

export interface ChangeRoleData {
  readonly member: Membership;
  /** The roles the caller grants at the scope of the grant */
  readonly roles: readonly Role_Enum[];
}

/**
 * ChangeMemberRole for one grant, at its scope: the role is one the caller
 * may grant there, and the refusal of the server (the last Owner, a grant
 * that is gone) stays in the dialog. Closes with the changed grant.
 */
@Component({
  selector: 'app-change-role-dialog',
  imports: [
    FocusInvalid,
    ReactiveFormsModule,
    MatButtonModule,
    MatDialogModule,
    MatFormFieldModule,
    MatSelectModule,
    EnumNamePipe,
    RequestError,
  ],
  template: `<h2 mat-dialog-title>Change role</h2>
    <form appFocusInvalid [formGroup]="form" (ngSubmit)="save()">
      <mat-dialog-content class="role-form">
        <p>
          <strong>{{ member.Email }}</strong> is {{ member.Role | enumName: 'Role' }} ·
          {{ tenant.scopeLabel(member.ProjectID) }}. The change applies at this scope only, from the
          next request of the member.
        </p>
        <mat-form-field appearance="outline" subscriptSizing="dynamic">
          <mat-label>Role</mat-label>
          <mat-select formControlName="Role" class="role-select">
            @for (r of data.roles; track r) {
              <mat-option [value]="r">{{ r | enumName: 'Role' }}</mat-option>
            }
          </mat-select>
          <mat-hint>Choose Security for a ceremony approver.</mat-hint>
        </mat-form-field>
        <app-request-error [error]="op.error()" context="Could not change the role" />
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        <button mat-button type="button" mat-dialog-close [disabled]="op.busy()">Cancel</button>
        <button
          mat-flat-button
          type="submit"
          class="save-button"
          [disabled]="op.busy() || selected() === member.Role"
        >
          {{ op.busy() ? 'Saving…' : 'Change role' }}
        </button>
      </mat-dialog-actions>
    </form>`,
  styles: `
    .role-form {
      display: grid;
      gap: 12px;
    }
    .role-form p {
      margin: 0;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChangeRoleDialog {
  protected readonly data = inject<ChangeRoleData>(MAT_DIALOG_DATA);
  private readonly ref = inject<MatDialogRef<ChangeRoleDialog, Membership>>(MatDialogRef);
  private readonly orgs = inject(ORGS_SERVICE);
  protected readonly tenant = inject(TenantStore);
  protected readonly member = this.data.member;
  protected readonly op = new Operation();
  protected readonly form = new FormGroup({
    Role: new FormControl<Role_Enum>(this.member.Role, { nonNullable: true }),
  });
  protected readonly selected = toSignal(this.form.controls.Role.valueChanges, {
    initialValue: this.form.controls.Role.value,
  });

  constructor() {
    effect(() => {
      this.ref.disableClose = this.op.busy();
    });
  }

  static open(dialog: MatDialog, data: ChangeRoleData): Promise<Membership | undefined> {
    const ref = dialog.open<ChangeRoleDialog, ChangeRoleData, Membership>(ChangeRoleDialog, {
      data,
      width: '480px',
      maxWidth: 'calc(100vw - 32px)',
    });
    return firstValueFrom(ref.afterClosed());
  }

  protected async save(): Promise<void> {
    const role = this.form.controls.Role.value;
    if (role === this.member.Role || !this.data.roles.includes(role)) {
      return;
    }
    const changed = await this.op.run(() =>
      this.orgs.changeMemberRole({
        UserID: this.member.UserID,
        Role: role,
        ProjectID: this.member.ProjectID,
      }),
    );
    if (changed) {
      this.ref.close(changed);
    }
  }
}
