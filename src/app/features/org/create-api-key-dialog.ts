import { ChangeDetectionStrategy, Component, computed, effect, inject } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import {
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  ValidatorFn,
  Validators,
} from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialog, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { firstValueFrom } from 'rxjs';
import { APIKey } from 'src/services/trustyca/protogen/orgs';
import { ORGS_SERVICE } from '../../core/api/tokens';
import { TenantStore } from '../../core/tenant/tenant.store';
import { FocusInvalid } from '../../shared/forms/focus-invalid';
import { Operation } from '../../shared/ca-state/operation';
import { RequestError } from '../../shared/ca-state/request-error';
import { textControl } from '../../shared/forms/controls';
import { Rfc3339DatePipe } from '../../shared/pipes/date.pipes';
import {
  ALL_SCOPES,
  CUSTOM_EXPIRY,
  DEFAULT_EXPIRY_DAYS,
  DEFAULT_SCOPES,
  EXPIRY_DAYS,
  SCOPE_FAMILIES,
  dayAfter,
  expiryAfter,
  expiryOn,
  requestedScopes,
  scopeCovers,
} from './api-keys.model';

/** The longest label the server stores */
const LABEL_MAX = 260;

/** The date of the form, when a date is asked for: a day that is not over; error `day` */
const futureDay: ValidatorFn = (control) =>
  control.parent?.get('Expiry')?.value === CUSTOM_EXPIRY && !expiryOn(String(control.value ?? ''))
    ? { day: true }
    : null;

/**
 * Create API key (DESIGN.md section 8.7): a label, the scope of the org or
 * of a project, the scopes of the key and its expiry. It closes with the
 * key the server made, which carries the secret this once: the page shows
 * it and keeps nothing.
 */
@Component({
  selector: 'app-create-api-key-dialog',
  imports: [
    FocusInvalid,
    ReactiveFormsModule,
    MatButtonModule,
    MatCheckboxModule,
    MatDialogModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    RequestError,
    Rfc3339DatePipe,
  ],
  template: `<h2 mat-dialog-title>Create API key</h2>
    <form appFocusInvalid [formGroup]="form" (ngSubmit)="save()">
      <mat-dialog-content class="key-form">
        <p>
          A key signs in a program, not a person. It cannot take part in a ceremony, and its secret
          is shown once, after it is created.
        </p>
        <mat-form-field appearance="outline" subscriptSizing="dynamic">
          <mat-label>Label</mat-label>
          <input
            matInput
            autocomplete="off"
            formControlName="Label"
            [maxlength]="labelMax"
            placeholder="issuance-pipeline"
          />
          <mat-hint>What uses the key. It is shown in the list and in the events.</mat-hint>
          <mat-error>Enter a label.</mat-error>
        </mat-form-field>
        <mat-form-field appearance="outline" subscriptSizing="dynamic">
          <mat-label>Scope</mat-label>
          <mat-select formControlName="ProjectID" class="scope-select">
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
          <mat-hint>A key of a project signs in to that project only.</mat-hint>
        </mat-form-field>

        <fieldset class="scopes">
          <legend>Scopes</legend>
          <mat-checkbox
            class="scope-box scope-all"
            [checked]="holds(all)"
            (change)="toggle(all, $event.checked)"
            >Everything, also the scopes added later <code>{{ all }}</code></mat-checkbox
          >
          @for (family of families; track family.wildcard) {
            <div class="scope-family">
              <h3>{{ family.title }}</h3>
              @if (family.scopes.length > 1) {
                <mat-checkbox
                  class="scope-box"
                  [attr.data-scope]="family.wildcard"
                  [checked]="covered(family.wildcard)"
                  [disabled]="holds(all)"
                  (change)="toggle(family.wildcard, $event.checked)"
                  >All of them, also the ones added later
                  <code>{{ family.wildcard }}</code></mat-checkbox
                >
              }
              @for (s of family.scopes; track s.scope) {
                <mat-checkbox
                  class="scope-box"
                  [attr.data-scope]="s.scope"
                  [checked]="covered(s.scope)"
                  [disabled]="holds(all) || holds(family.wildcard)"
                  (change)="toggle(s.scope, $event.checked)"
                  >{{ s.label }} <code>{{ s.scope }}</code></mat-checkbox
                >
              }
            </div>
          }
          @if (request().length) {
            <p class="scopes-request">
              The key holds
              @for (scope of request(); track scope) {
                <code>{{ scope }}</code>
              }
            </p>
          } @else {
            <p class="scopes-request form-error" role="alert">Choose at least one scope.</p>
          }
        </fieldset>

        <div class="expiry">
          <mat-form-field appearance="outline" subscriptSizing="dynamic">
            <mat-label>Expires</mat-label>
            <mat-select formControlName="Expiry" class="expiry-select">
              @for (days of lifetimes; track days) {
                <mat-option [value]="days">{{
                  days === 365 ? 'In 1 year' : 'In ' + days + ' days'
                }}</mat-option>
              }
              <mat-option [value]="custom">On a date</mat-option>
            </mat-select>
            @if (expiresAt()) {
              <mat-hint class="expiry-hint">{{ expiresAt() | rfc3339Date }}</mat-hint>
            }
          </mat-form-field>
          @if (form.controls.Expiry.value === custom) {
            <mat-form-field appearance="outline" subscriptSizing="dynamic">
              <mat-label>Date</mat-label>
              <input matInput type="date" formControlName="ExpiresOn" [min]="tomorrow" />
              <mat-hint>The key works until the end of that day.</mat-hint>
              <mat-error>Choose a day after today.</mat-error>
            </mat-form-field>
          }
        </div>
        <app-request-error
          [error]="op.error()"
          context="Could not create the API key"
          (retry)="save()"
        />
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        <button mat-button type="button" mat-dialog-close [disabled]="op.busy()">Cancel</button>
        <button mat-flat-button type="submit" class="save-button" [disabled]="op.busy()">
          {{ op.busy() ? 'Creating…' : 'Create key' }}
        </button>
      </mat-dialog-actions>
    </form>`,
  styles: `
    .key-form {
      display: grid;
      gap: 12px;
    }
    .key-form p {
      margin: 0;
    }
    .scopes {
      margin: 0;
      padding: 8px 14px 12px;
      border: 1px solid var(--border);
      border-radius: 6px;
      display: grid;
      gap: 2px;
      min-width: 0;
    }
    .scopes legend {
      padding: 0 4px;
      font-size: 11px;
      color: var(--muted);
    }
    .scope-family h3 {
      margin: 8px 0 0;
      font-size: 10px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--muted);
    }
    .scope-family {
      display: grid;
    }
    .scope-box {
      --mat-checkbox-label-text-size: 12px;
      --mat-checkbox-state-layer-size: 32px;
    }
    .scopes code {
      margin-left: 4px;
      font-size: 11px;
      color: var(--muted);
    }
    .scopes-request {
      margin-top: 8px !important;
      font-size: 11px;
      color: var(--muted);
    }
    .scopes-request.form-error {
      color: #8a2f29;
    }
    .expiry {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
      gap: 12px;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CreateApiKeyDialog {
  private readonly ref = inject(MatDialogRef<CreateApiKeyDialog, APIKey>);
  private readonly orgs = inject(ORGS_SERVICE);
  protected readonly tenant = inject(TenantStore);
  protected readonly op = new Operation();
  protected readonly all = ALL_SCOPES;
  protected readonly families = SCOPE_FAMILIES;
  protected readonly lifetimes = EXPIRY_DAYS;
  protected readonly custom = CUSTOM_EXPIRY;
  protected readonly labelMax = LABEL_MAX;
  protected readonly tomorrow = dayAfter(1);

  protected readonly form = new FormGroup({
    Label: textControl('', [
      Validators.required,
      Validators.pattern(/\S/),
      Validators.maxLength(LABEL_MAX),
    ]),
    ProjectID: textControl(this.tenant.projectId()),
    Scopes: new FormControl<readonly string[]>(DEFAULT_SCOPES, { nonNullable: true }),
    Expiry: new FormControl(DEFAULT_EXPIRY_DAYS, { nonNullable: true }),
    ExpiresOn: textControl(dayAfter(DEFAULT_EXPIRY_DAYS), [futureDay]),
  });
  private readonly value = toSignal(this.form.valueChanges, { initialValue: this.form.value });
  /** What the form has selected: scopes and wildcards */
  private readonly selected = computed(() => this.value().Scopes ?? []);
  /** The scopes the request carries (api-keys.model.ts) */
  protected readonly request = computed(() => requestedScopes(this.selected()));
  /** The expiry as the form shows it, '' while the date is missing or over */
  protected readonly expiresAt = computed(() => {
    const { Expiry, ExpiresOn } = this.value();
    return this.expiry(Expiry ?? DEFAULT_EXPIRY_DAYS, ExpiresOn ?? '');
  });

  constructor() {
    effect(() => {
      this.ref.disableClose = this.op.busy();
    });
    // the date counts only when a date is asked for
    this.form.controls.Expiry.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.form.controls.ExpiresOn.updateValueAndValidity());
  }

  /** Opens the dialog; resolves the key with its secret, or undefined when cancelled */
  static open(dialog: MatDialog): Promise<APIKey | undefined> {
    const ref = dialog.open<CreateApiKeyDialog, void, APIKey>(CreateApiKeyDialog, {
      width: '560px',
      maxWidth: 'calc(100vw - 32px)',
    });
    return firstValueFrom(ref.afterClosed());
  }

  /** True when the scope or the wildcard is selected itself */
  protected holds(scope: string): boolean {
    return this.selected().includes(scope);
  }

  /** True when the key would hold the scope, itself or through a wildcard */
  protected covered(scope: string): boolean {
    return scopeCovers(this.selected(), scope);
  }

  protected toggle(scope: string, on: boolean): void {
    const rest = this.selected().filter((s) => s !== scope);
    const scopes = this.form.controls.Scopes;
    scopes.setValue(on ? [...rest, scope] : rest);
    scopes.markAsDirty();
  }

  /** The expiry the API takes: so many days from now, or the end of the day asked for */
  private expiry(days: number, day: string): string {
    return days === CUSTOM_EXPIRY ? expiryOn(day) : expiryAfter(days);
  }

  protected async save(): Promise<void> {
    const { Label, ProjectID, Scopes: selected, Expiry, ExpiresOn } = this.form.getRawValue();
    const Scopes = requestedScopes(selected);
    // counted from the moment of the request, not from the last change of the form
    const ExpiresAt = this.expiry(Expiry, ExpiresOn);
    if (
      this.form.invalid ||
      Scopes.length === 0 ||
      !ExpiresAt ||
      (!ProjectID && !this.tenant.hasOrgWideRole())
    ) {
      this.form.markAllAsTouched();
      return;
    }
    const key = await this.op.run(() =>
      this.orgs.createAPIKey({ Label: Label.trim(), ProjectID, Scopes, ExpiresAt }),
    );
    if (key) {
      this.ref.close(key);
    }
  }
}
