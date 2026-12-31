import {
  ChangeDetectionStrategy,
  Injector,
  Component,
  computed,
  effect,
  inject,
  resource,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import {
  MAT_DIALOG_DATA,
  MatDialog,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { firstValueFrom } from 'rxjs';
import { CertProfile, IssuerStatus_Enum } from 'src/services/trustyca/protogen/pkix';
import { CA_SERVICE } from '../../core/api/tokens';
import { TenantStore } from '../../core/tenant/tenant.store';
import { FocusInvalid } from '../../shared/forms/focus-invalid';
import { Operation } from '../../shared/ca-state/operation';
import { RequestError } from '../../shared/ca-state/request-error';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog';
import { wideDialog } from '../../shared/dialog/dialog-config';
import { textControl } from '../../shared/forms/controls';
import { goDuration, maxBytes } from '../../shared/forms/validators';
import { loadIssuers } from '../issuers/issuer-list';
import { buildAdoptRequest, templateKind } from './profile-catalog.model';
import { ANY_ISSUER } from './profile.model';
import { profileInScope, replaceProfileConfirm } from './replace-profile';

export interface AdoptProfileData {
  readonly template: CertProfile;
  readonly projectId?: string;
  readonly issuerLabel?: string;
}

/** The longest label of a profile */
const MAX_LABEL = 64;

/**
 * Copies a template of the catalog into the organization (DESIGN.md
 * section 8.3): RegisterProfile with the name of the template, the scope,
 * the label and the issuer of the copy, and the description and validity
 * when they differ. The copy belongs to the organization: it is edited as
 * any profile afterwards, and a later change of the catalog does not
 * reach it. RegisterProfile replaces the profile that has the label in the
 * scope, so the dialog looks for one and asks before it replaces it. Closes
 * with the profile the server stored.
 */
@Component({
  selector: 'app-adopt-profile-dialog',
  imports: [
    FocusInvalid,
    ReactiveFormsModule,
    MatButtonModule,
    MatDialogModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    RequestError,
  ],
  template: `<h2 mat-dialog-title>Copy {{ data.template.Label }}</h2>
    <form appFocusInvalid [formGroup]="form" (ngSubmit)="submit()">
      <mat-dialog-content class="adopt-form">
        <p class="adopt-note">
          {{ data.template.Description || 'A template of the catalog' }} ({{ kind }}). The copy
          belongs to the organization: it is edited as any profile, and a later change of the
          catalog does not reach it.
        </p>
        <mat-form-field appearance="outline" subscriptSizing="dynamic">
          <mat-label>Scope</mat-label>
          <mat-select formControlName="projectId" class="scope-select">
            @if (tenant.hasOrgWideRole()) {
              <mat-option value="">{{ tenant.scopeLabel('') }}</mat-option>
            }
            @if (tenant.selectableProjects().length) {
              <mat-optgroup label="Projects">
                @for (p of tenant.selectableProjects(); track p.ID) {
                  <mat-option [value]="p.ID">{{ tenant.scopeLabel(p.ID) }}</mat-option>
                }
              </mat-optgroup>
            }
          </mat-select>
          <mat-hint>A profile of the organization is inherited by every project.</mat-hint>
        </mat-form-field>
        <mat-form-field appearance="outline" subscriptSizing="dynamic">
          <mat-label>Label</mat-label>
          <input
            matInput
            class="label-input"
            formControlName="label"
            autocomplete="off"
            spellcheck="false"
            [maxlength]="maxLabel"
          />
          <mat-hint>The name a request asks for; unique in its scope.</mat-hint>
          @if (form.controls.label.hasError('required')) {
            <mat-error>A label is required.</mat-error>
          } @else if (form.controls.label.hasError('pattern')) {
            <mat-error>A label has no spaces.</mat-error>
          } @else if (form.controls.label.hasError('maxBytes')) {
            <mat-error>At most {{ maxLabel }} bytes: fewer characters outside ASCII.</mat-error>
          }
        </mat-form-field>
        <mat-form-field appearance="outline" subscriptSizing="dynamic">
          <mat-label>Issuer</mat-label>
          <input
            matInput
            class="issuer-input"
            formControlName="issuerLabel"
            list="adopt-issuer-labels"
            autocomplete="off"
            spellcheck="false"
          />
          <datalist id="adopt-issuer-labels">
            <option [value]="anyIssuer">Any issuer that allows it</option>
            @for (label of issuerLabels(); track label) {
              <option [value]="label"></option>
            }
          </datalist>
          <mat-hint>
            {{
              isCA
                ? 'The issuer that signs a CA below it with this profile, or * for any issuer that lists it in its allowed profiles.'
                : 'The issuer that signs with it, or * for any issuer that lists it in its allowed profiles.'
            }}
          </mat-hint>
          @if (form.controls.issuerLabel.hasError('required')) {
            <mat-error>An issuer label, or *, is required.</mat-error>
          }
        </mat-form-field>
        <mat-form-field appearance="outline" subscriptSizing="dynamic">
          <mat-label>Description</mat-label>
          <input
            matInput
            class="description-input"
            formControlName="description"
            autocomplete="off"
            [placeholder]="data.template.Description"
          />
          <mat-hint>Optional: empty keeps the description of the template.</mat-hint>
        </mat-form-field>
        <mat-form-field appearance="outline" subscriptSizing="dynamic">
          <mat-label>Expiry</mat-label>
          <input
            matInput
            class="expiry-input"
            formControlName="expiry"
            autocomplete="off"
            spellcheck="false"
            [placeholder]="data.template.Expiry"
          />
          <mat-hint
            >Optional: a duration such as 2160h; empty keeps
            {{ data.template.Expiry || 'the validity' }} of the template.</mat-hint
          >
          @if (form.controls.expiry.hasError('goDuration')) {
            <mat-error>A duration such as 2160h or 1h30m.</mat-error>
          }
        </mat-form-field>
        <app-request-error [error]="op.error()" context="Could not copy the template" />
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        <button mat-button type="button" mat-dialog-close [disabled]="op.busy()">Cancel</button>
        <button mat-flat-button type="submit" class="adopt-submit" [disabled]="op.busy()">
          {{ op.busy() ? 'Copying…' : 'Copy to the organization' }}
        </button>
      </mat-dialog-actions>
    </form>`,
  styles: `
    .adopt-form {
      display: grid;
      gap: 6px;
      padding-top: 8px;
    }
    .adopt-note {
      margin: 0 0 12px;
      font-size: 12px;
      line-height: 1.7;
      color: var(--muted);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AdoptProfileDialog {
  protected readonly data = inject<AdoptProfileData>(MAT_DIALOG_DATA);
  private readonly ref = inject<MatDialogRef<AdoptProfileDialog, CertProfile>>(MatDialogRef);
  private readonly ca = inject(CA_SERVICE);
  private readonly confirm = inject(ConfirmService);
  protected readonly tenant = inject(TenantStore);
  protected readonly op = new Operation();
  protected readonly anyIssuer = ANY_ISSUER;
  protected readonly maxLabel = MAX_LABEL;
  protected readonly kind = templateKind(this.data.template);
  protected readonly isCA = this.data.template.CAConstraint?.IsCA === true;

  protected readonly form = new FormGroup({
    projectId: textControl(this.data.projectId ?? this.tenant.projectId()),
    label: textControl(this.data.template.Label, [
      Validators.required,
      maxBytes(MAX_LABEL),
      Validators.pattern(/^\S+$/),
    ]),
    issuerLabel: textControl(this.data.template.IssuerLabel || this.data.issuerLabel || '', [
      Validators.required,
    ]),
    description: textControl(''),
    expiry: textControl('', [goDuration()]),
  });
  private readonly projectId = toSignal(this.form.controls.projectId.valueChanges, {
    initialValue: this.form.controls.projectId.value,
  });
  private readonly issuers = resource({ loader: () => loadIssuers(this.ca) });
  /** The labels of the issuers that sign in the scope of the copy */
  protected readonly issuerLabels = computed(() => {
    const projectId = this.projectId();
    const rows = this.issuers.hasValue() ? this.issuers.value() : [];
    return [
      ...new Set(
        rows
          .filter(
            (i) =>
              i.Status !== IssuerStatus_Enum.Destroyed &&
              i.Status !== IssuerStatus_Enum.External &&
              (!i.ProjectID || i.ProjectID === projectId),
          )
          .map((i) => i.Label),
      ),
    ].sort();
  });

  /** Opens the dialog for the template; resolves the copy of the organization, or undefined */
  static open(
    dialog: MatDialog,
    injector: Injector,
    template: CertProfile,
    defaults?: Omit<AdoptProfileData, 'template'>,
  ): Promise<CertProfile | undefined> {
    const ref = dialog.open<AdoptProfileDialog, AdoptProfileData, CertProfile>(AdoptProfileDialog, {
      ...wideDialog<AdoptProfileData>({ template, ...defaults }),
      injector,
    });
    return firstValueFrom(ref.afterClosed());
  }

  constructor() {
    // a request in flight is not abandoned by Escape or a click outside
    effect(() => {
      this.ref.disableClose = this.op.busy();
    });
  }

  protected async submit(): Promise<void> {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const values = this.form.getRawValue();
    const label = values.label.trim();
    // undefined when the lookup failed, null when the label is free in the scope
    const existing = await this.op.run(
      async () => (await profileInScope(this.ca, values.projectId, label)) ?? null,
    );
    if (existing === undefined) {
      return;
    }
    if (existing && !(await this.confirm.confirm(replaceProfileConfirm(label)))) {
      return;
    }
    const saved = await this.op.run(() =>
      this.ca.registerProfile(buildAdoptRequest(this.data.template, values)),
    );
    if (saved) {
      this.tenant.invalidateProfile(saved.Label);
      this.ref.close(saved);
    }
  }
}
