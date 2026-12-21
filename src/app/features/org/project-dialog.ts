import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { ReactiveFormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { Project } from 'src/services/trustyca/protogen/orgs';
import { ProjectFields, projectForm } from './project-fields';
import { toUiError } from '../../core/api/errors';
import { ORGS_SERVICE } from '../../core/api/tokens';
import { FocusInvalid } from '../../shared/forms/focus-invalid';

export interface ProjectDialogData {
  readonly mode: 'create' | 'edit';
  /** The project to edit */
  readonly project?: Project;
}

/**
 * RegisterProject or UpdateProject; the server's refusal (an alias in use,
 * an inactive org) stays in the dialog next to the form. Closes with the
 * saved project.
 */
@Component({
  selector: 'app-project-dialog',
  imports: [FocusInvalid, ReactiveFormsModule, MatButtonModule, MatDialogModule, ProjectFields],
  template: `<h2 mat-dialog-title>
      {{ data.mode === 'create' ? 'Register project' : 'Edit project' }}
    </h2>
    <form appFocusInvalid [formGroup]="form" (ngSubmit)="save()">
      <mat-dialog-content class="project-form">
        <app-project-fields [form]="form" [editing]="data.mode === 'edit'" />
        @if (failure()) {
          <p class="form-error" role="alert">{{ failure() }}</p>
        }
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        <button mat-button type="button" mat-dialog-close [disabled]="saving()">Cancel</button>
        <button mat-flat-button type="submit" class="save-button" [disabled]="saving()">
          {{ saving() ? 'Saving…' : data.mode === 'create' ? 'Register' : 'Save' }}
        </button>
      </mat-dialog-actions>
    </form>`,
  styles: `
    .project-form {
      display: grid;
      gap: 10px;
      padding-top: 8px;
    }
    .form-error {
      margin: 0;
      font-size: 12px;
      color: #8a2f29;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProjectDialog {
  protected readonly data = inject<ProjectDialogData>(MAT_DIALOG_DATA);
  private readonly ref = inject<MatDialogRef<ProjectDialog, Project>>(MatDialogRef);
  private readonly orgs = inject(ORGS_SERVICE);
  protected readonly saving = signal(false);
  protected readonly failure = signal('');
  protected readonly form = projectForm(this.data.project);

  protected async save(): Promise<void> {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    this.saving.set(true);
    this.failure.set('');
    const values = this.form.getRawValue();
    try {
      const project =
        this.data.mode === 'create'
          ? await this.orgs.registerProject(values)
          : await this.orgs.updateProject({
              ProjectID: this.data.project?.ID ?? '',
              Name: values.Name,
              Description: values.Description,
            });
      this.ref.close(project);
    } catch (err) {
      this.failure.set(toUiError(err).detail);
    } finally {
      this.saving.set(false);
    }
  }
}
