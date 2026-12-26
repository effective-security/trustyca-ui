import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { maxBytes } from '../../shared/forms/validators';
import { Project } from 'src/services/trustyca/protogen/orgs';

export function projectForm(project?: Project) {
  return new FormGroup({
    Alias: new FormControl(project?.Alias ?? '', {
      nonNullable: true,
      validators: [maxBytes(64), Validators.pattern(/^\S+$/)],
    }),
    Name: new FormControl(project?.Name ?? '', {
      nonNullable: true,
      validators: [Validators.required, Validators.pattern(/\S/), maxBytes(64)],
    }),
    Description: new FormControl(project?.Description ?? '', {
      nonNullable: true,
      validators: [Validators.maxLength(1000)],
    }),
  });
}

@Component({
  selector: 'app-project-fields',
  imports: [ReactiveFormsModule, MatFormFieldModule, MatInputModule],
  template: `<ng-container [formGroup]="form()">
    <mat-form-field appearance="outline" subscriptSizing="dynamic">
      <mat-label>Name</mat-label>
      <input matInput formControlName="Name" required maxlength="64" />
      @if (form().controls.Name.hasError('maxBytes')) {
        <mat-error>A name can contain up to 64 bytes.</mat-error>
      } @else if (form().controls.Name.invalid) {
        <mat-error>A name is required.</mat-error>
      }
    </mat-form-field>
    <mat-form-field appearance="outline" subscriptSizing="dynamic">
      <mat-label>Description</mat-label>
      <textarea matInput formControlName="Description" rows="3" maxlength="1000"></textarea>
    </mat-form-field>
    <mat-form-field appearance="outline" subscriptSizing="dynamic">
      <mat-label>Alias</mat-label>
      <input
        matInput
        formControlName="Alias"
        maxlength="64"
        autocomplete="off"
        spellcheck="false"
        [readonly]="editing()"
      />
      @if (!editing()) {
        <mat-hint>Optional. Leave blank for the server to generate a permanent alias.</mat-hint>
      }
      @if (form().controls.Alias.hasError('maxBytes')) {
        <mat-error>An alias can contain up to 64 bytes.</mat-error>
      } @else if (form().controls.Alias.hasError('pattern')) {
        <mat-error>An alias has no spaces.</mat-error>
      }
    </mat-form-field>
  </ng-container>`,
  styles: ':host { display: grid; gap: 12px; }',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProjectFields {
  readonly form = input.required<ReturnType<typeof projectForm>>();
  readonly editing = input(false);
}
