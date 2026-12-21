import {
  ChangeDetectionStrategy,
  Component,
  Injector,
  computed,
  effect,
  inject,
} from '@angular/core';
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
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { firstValueFrom } from 'rxjs';
import {
  Certificate,
  ReasonCode_Enum,
  RevokedCertificate,
} from 'src/services/trustyca/protogen/pkix';
import { CA_SERVICE } from '../../core/api/tokens';
import { FocusInvalid } from '../../shared/forms/focus-invalid';
import { Operation } from '../../shared/ca-state/operation';
import { RequestError } from '../../shared/ca-state/request-error';
import { wideDialog } from '../../shared/dialog/dialog-config';
import { textControl } from '../../shared/forms/controls';
import { maxBytes } from '../../shared/forms/validators';
import { EnumNamePipe } from '../../shared/pipes/enum-name.pipe';
import {
  MAX_REVOCATION_NOTE,
  REVOCATION_REASONS,
  reasonWarning,
  revokeRequest,
} from './revoke.model';

/**
 * RevokeCertificate for one certificate (DESIGN.md section 8.4): a reason
 * of RFC 5280, a note, and what the revocation means before it is sent. A
 * revocation is not undone, so the dialog is its confirmation. The refusal
 * of the server (a certificate revoked meanwhile) stays in the dialog.
 * Closes with the revocation.
 */
@Component({
  selector: 'app-revoke-dialog',
  imports: [
    FocusInvalid,
    ReactiveFormsModule,
    MatButtonModule,
    MatDialogModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    EnumNamePipe,
    RequestError,
  ],
  template: `<h2 mat-dialog-title>Revoke certificate</h2>
    <form appFocusInvalid [formGroup]="form" (ngSubmit)="revoke()">
      <mat-dialog-content class="revoke-form">
        <p class="revoke-subject">
          <strong>{{ certificate.Label || certificate.Subject }}</strong>
          <code>serial {{ certificate.SerialNumber }}</code>
        </p>
        <p class="revoke-consequence">
          A revocation cannot be undone. The status of the certificate is Revoked at once; the CRL
          lists it when its issuer publishes the next one, and an OCSP answer already given lasts
          until it expires.
        </p>
        <mat-form-field appearance="outline" subscriptSizing="dynamic">
          <mat-label>Reason</mat-label>
          <mat-select formControlName="reason" class="reason-select">
            <mat-select-trigger>{{ reason() | enumName: 'ReasonCode' }}</mat-select-trigger>
            @for (r of reasons; track r.value) {
              <mat-option [value]="r.value">
                {{ r.value | enumName: 'ReasonCode' }}
                <small class="option-sub">{{ r.hint }}</small>
              </mat-option>
            }
          </mat-select>
          <mat-hint>Published in the CRL with the certificate.</mat-hint>
        </mat-form-field>
        @if (warning()) {
          <p class="reason-warning" role="note">{{ warning() }}</p>
        }
        <mat-form-field appearance="outline" subscriptSizing="dynamic">
          <mat-label>Note</mat-label>
          <textarea
            matInput
            class="revoke-note"
            rows="2"
            formControlName="note"
            [maxlength]="maxNote"
          ></textarea>
          <mat-hint>Optional: kept with the revocation, not published.</mat-hint>
          @if (form.controls.note.hasError('maxBytes')) {
            <mat-error>At most {{ maxNote }} bytes: fewer characters outside ASCII.</mat-error>
          }
        </mat-form-field>
        <app-request-error [error]="op.error()" context="The certificate was not revoked" />
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        <button mat-button type="button" mat-dialog-close [disabled]="op.busy()">Cancel</button>
        <button mat-flat-button type="submit" class="revoke-confirm" [disabled]="op.busy()">
          {{ op.busy() ? 'Revoking…' : 'Revoke certificate' }}
        </button>
      </mat-dialog-actions>
    </form>`,
  styles: `
    .revoke-form {
      display: grid;
      gap: 12px;
    }
    .revoke-form p {
      margin: 0;
      font-size: 13px;
      line-height: 1.6;
    }
    .revoke-subject {
      display: grid;
      gap: 2px;
      overflow-wrap: anywhere;
    }
    .revoke-subject code {
      font-family: var(--mono);
      font-size: 11px;
      color: var(--muted);
    }
    .reason-warning {
      padding: 10px 12px;
      border: 1px solid #ecdcb4;
      border-radius: 8px;
      background: #fbf5e6;
      color: #7a5a16;
    }
    .option-sub {
      display: block;
      font-size: 10px;
      color: var(--muted);
    }
    .revoke-confirm {
      --mat-button-filled-container-color: #8a2f29;
      --mat-button-filled-label-text-color: #fff;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RevokeDialog {
  protected readonly certificate = inject<Certificate>(MAT_DIALOG_DATA);
  private readonly ref = inject<MatDialogRef<RevokeDialog, RevokedCertificate>>(MatDialogRef);
  private readonly ca = inject(CA_SERVICE);
  protected readonly op = new Operation();
  protected readonly reasons = REVOCATION_REASONS;
  protected readonly maxNote = MAX_REVOCATION_NOTE;
  protected readonly form = new FormGroup({
    reason: new FormControl<ReasonCode_Enum>(ReasonCode_Enum.Unspecified, { nonNullable: true }),
    note: textControl('', [maxBytes(MAX_REVOCATION_NOTE)]),
  });
  protected readonly reason = toSignal(this.form.controls.reason.valueChanges, {
    initialValue: this.form.controls.reason.value,
  });
  protected readonly warning = computed(() => reasonWarning(this.reason()));

  constructor() {
    // a revocation the server made is not lost to a dialog closed under it
    effect(() => {
      this.ref.disableClose = this.op.busy();
    });
  }

  /**
   * Opens the dialog with the injector of the page, whose route provides
   * the CA service: MatDialog alone creates it from the root injector,
   * which has none. Resolves the revocation, or undefined when the dialog
   * was closed without one.
   */
  static open(
    dialog: MatDialog,
    injector: Injector,
    certificate: Certificate,
  ): Promise<RevokedCertificate | undefined> {
    const ref = dialog.open<RevokeDialog, Certificate, RevokedCertificate>(RevokeDialog, {
      ...wideDialog(certificate),
      injector,
    });
    return firstValueFrom(ref.afterClosed());
  }

  protected async revoke(): Promise<void> {
    this.form.markAllAsTouched();
    if (this.form.invalid) {
      return;
    }
    const res = await this.op.run(() =>
      this.ca.revokeCertificate(revokeRequest(this.certificate, this.form.getRawValue())),
    );
    if (res?.Revoked) {
      this.ref.close(res.Revoked);
    }
  }
}
