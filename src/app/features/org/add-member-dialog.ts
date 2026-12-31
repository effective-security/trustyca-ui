import { ChangeDetectionStrategy, Component, computed, effect, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { AddMemberResponse, Role_Enum } from 'src/services/trustyca/protogen/orgs';
import { ORGS_SERVICE } from '../../core/api/tokens';
import { AuthStore } from '../../core/auth/auth.store';
import { TenantStore } from '../../core/tenant/tenant.store';
import { FocusInvalid } from '../../shared/forms/focus-invalid';
import { Operation } from '../../shared/ca-state/operation';
import { RequestError } from '../../shared/ca-state/request-error';
import { textControl } from '../../shared/forms/controls';
import { EnumNamePipe } from '../../shared/pipes/enum-name.pipe';
import { grantableRoles } from './members.model';

@Component({
  selector: 'app-add-member-dialog',
  imports: [
    FocusInvalid,
    ReactiveFormsModule,
    MatButtonModule,
    MatDialogModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    RequestError,
    EnumNamePipe,
  ],
  template: `<h2 mat-dialog-title>Add member</h2>
    <form appFocusInvalid [formGroup]="form" (ngSubmit)="save()">
      <mat-dialog-content class="member-form">
        <p>
          Existing users get access immediately. For a new user, the server creates an invitation.
        </p>
        <mat-form-field appearance="outline" subscriptSizing="dynamic">
          <mat-label>Email</mat-label>
          <input matInput type="email" autocomplete="off" formControlName="Email" />
          <mat-error>Enter a valid email address.</mat-error>
        </mat-form-field>
        <mat-form-field appearance="outline" subscriptSizing="dynamic">
          <mat-label>Scope</mat-label>
          <mat-select formControlName="ProjectID">
            @if (tenant.hasOrgWideRole()) {
              <mat-option value="">{{ tenant.scopeLabel('') }}</mat-option>
            }
            @if (tenant.selectableProjects().length) {
              <mat-optgroup label="Projects">
                @for (project of tenant.selectableProjects(); track project.ID) {
                  <mat-option [value]="project.ID">{{ tenant.scopeLabel(project.ID) }}</mat-option>
                }
              </mat-optgroup>
            }
          </mat-select>
          <mat-hint>A role in the organization applies to every project.</mat-hint>
        </mat-form-field>
        <mat-form-field appearance="outline" subscriptSizing="dynamic">
          <mat-label>Role</mat-label>
          <mat-select formControlName="Role">
            @for (role of roles(); track role) {
              <mat-option [value]="role">{{ role | enumName: 'Role' }}</mat-option>
            }
          </mat-select>
          <mat-hint>Choose Security for a ceremony approver.</mat-hint>
          <mat-error>Choose a role for this scope.</mat-error>
        </mat-form-field>
        <app-request-error [error]="op.error()" context="Could not add member" (retry)="save()" />
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        <button mat-button type="button" mat-dialog-close [disabled]="op.busy()">Cancel</button>
        <button mat-flat-button type="submit" class="save-button" [disabled]="op.busy()">
          {{ op.busy() ? 'Adding…' : 'Add member' }}
        </button>
      </mat-dialog-actions>
    </form>`,
  styles: `
    .member-form {
      display: grid;
      gap: 12px;
    }
    .member-form p {
      margin: 0;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AddMemberDialog {
  private readonly ref = inject(MatDialogRef<AddMemberDialog, AddMemberResponse>);
  private readonly orgs = inject(ORGS_SERVICE);
  private readonly session = inject(AuthStore);
  protected readonly tenant = inject(TenantStore);
  protected readonly op = new Operation();
  protected readonly form = new FormGroup({
    Email: textControl('', [Validators.required, Validators.email]),
    ProjectID: textControl(this.tenant.projectId()),
    Role: new FormControl<Role_Enum | null>(null, Validators.required),
  });
  private readonly projectId = toSignal(this.form.controls.ProjectID.valueChanges, {
    initialValue: this.form.controls.ProjectID.value,
  });
  /** The roles the caller grants at the chosen scope (members.model.ts) */
  protected readonly roles = computed(() =>
    grantableRoles(this.session.callerScope(), this.projectId()),
  );

  constructor() {
    effect(() => {
      this.ref.disableClose = this.op.busy();
    });
    effect(() => {
      const roles = this.roles();
      const role = this.form.controls.Role;
      if (role.value && !roles.includes(role.value)) role.reset();
    });
  }

  protected async save(): Promise<void> {
    const { Email, Role, ProjectID } = this.form.getRawValue();
    if (
      this.form.invalid ||
      !Role ||
      !this.roles().includes(Role) ||
      (!ProjectID && !this.tenant.hasOrgWideRole())
    ) {
      this.form.markAllAsTouched();
      return;
    }
    const result = await this.op.run(() =>
      this.orgs.addMember({ Email: Email.trim(), Role, ProjectID }),
    );
    if (result) this.ref.close(result);
  }
}
