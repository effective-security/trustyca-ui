import {
  ChangeDetectionStrategy,
  Component,
  Injector,
  computed,
  resource,
  effect,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import {
  MAT_DIALOG_DATA,
  MatDialog,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { firstValueFrom, merge } from 'rxjs';
import { Ceremony } from 'src/services/trustyca/protogen/ca';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { Issuer, IssuerStatus_Enum } from 'src/services/trustyca/protogen/pkix';
import { CA_SERVICE } from '../../core/api/tokens';
import { FocusInvalid } from '../../shared/forms/focus-invalid';
import { Operation } from '../../shared/ca-state/operation';
import { RequestError } from '../../shared/ca-state/request-error';
import { wideDialog } from '../../shared/dialog/dialog-config';
import { textControl } from '../../shared/forms/controls';
import { PemInput } from '../../shared/forms/pem-input';
import { pem } from '../../shared/forms/validators';
import { digestProblem, groupDigest, pemSha256 } from '../../shared/pki/digest';
import { sha256Digest } from './digest-validator';

export interface ActivateIssuerData {
  readonly issuer: Issuer;
}

/**
 * The activation step of a Pending issuer: the certificate another tier
 * signed for its key, the intermediates and the root it verifies to. The
 * SHA-256 of the certificate is shown as it is pasted, and compared with
 * the one the signing tier showed when the person enters it: a certificate
 * that is not the one that was signed is not sent. The dialog asks for a
 * ceremony (CreateCeremony with the ActivateIssuer request), where the
 * server refuses a certificate for another key or a chain that does not
 * verify, and closes with it.
 */
@Component({
  selector: 'app-activate-issuer-dialog',
  imports: [
    FocusInvalid,
    ReactiveFormsModule,
    MatButtonModule,
    MatDialogModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatInputModule,
    MatProgressBarModule,
    PemInput,
    RequestError,
  ],
  template: `<h2 mat-dialog-title>Activate {{ data.issuer.Label }}</h2>
    <form appFocusInvalid [formGroup]="form" (ngSubmit)="activate()">
      <mat-dialog-content class="activate-form">
        <p class="activate-note">
          Paste the certificate signed for the key of this issuer, the intermediate certificates
          between it and the root, and the root it verifies to: the three files of the signing step.
          The activation is a ceremony: the server checks the certificate and the chain, then it is
          approved and executed.
        </p>
        @if (active.isLoading()) {
          <mat-progress-bar mode="indeterminate" aria-label="Checking the current issuer" />
        }
        <app-request-error
          [error]="active.error()"
          context="Could not check the current issuer"
          [allowRetry]="true"
          (retry)="active.reload()"
        />
        @if (current(); as old) {
          <p class="replacement-digest">
            Active issuer {{ old.ID }} · certificate SHA-256
            <code>{{ old.Sha256 }}</code>
          </p>
          @if (old.Type !== data.issuer.Type) {
            <p role="alert">
              The Active issuer has a different authority type. Review it before activation.
            </p>
          } @else {
            <mat-checkbox
              class="confirm-replacement"
              (change)="confirmed.set($event.checked ? old.ID : '')"
            >
              Archive {{ old.ID }} when {{ data.issuer.ID }} becomes Active. Its key is retained.
            </mat-checkbox>
          }
        }
        <app-pem-input
          class="certificate-input"
          label="Issuer certificate"
          [control]="form.controls.certificate"
          [required]="true"
          expected="CERTIFICATE"
          hint="The certificate the signing tier issued for the signing request."
        />
        @if (digest()) {
          <p class="certificate-digest">
            <span>SHA-256 of this certificate</span><code>{{ group(digest()) }}</code>
          </p>
        }
        <mat-form-field appearance="outline" subscriptSizing="dynamic">
          <mat-label>SHA-256 the signing tier showed</mat-label>
          <input
            matInput
            class="expected-digest"
            formControlName="sha256"
            autocomplete="off"
            spellcheck="false"
          />
          <mat-hint
            >Optional: the digest read to you at the signing step. A different certificate is not
            sent.</mat-hint
          >
          @if (form.controls.sha256.hasError('sha256')) {
            <mat-error>A SHA-256 has 64 hex characters.</mat-error>
          }
        </mat-form-field>
        <app-pem-input
          class="intermediates-input"
          label="Intermediate certificates"
          [control]="form.controls.intermediates"
          [multiple]="true"
          expected="CERTIFICATE"
          [rows]="4"
          hint="Optional: the CA certificates between the issuer and the root, in order."
        />
        <app-pem-input
          class="root-input"
          label="Root certificate"
          [control]="form.controls.root"
          expected="CERTIFICATE"
          [rows]="4"
          hint="Optional when the intermediates lead to a known anchor."
        />
        @if (mismatch()) {
          <p class="digest-mismatch" role="alert">{{ mismatch() }}</p>
        }
        <app-request-error [error]="op.error()" context="Could not ask for the activation" />
        @if (op.busy()) {
          <mat-progress-bar mode="indeterminate" aria-label="Checking the certificate" />
        }
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        <button mat-button type="button" mat-dialog-close [disabled]="op.busy()">Cancel</button>
        <button
          mat-flat-button
          type="submit"
          class="activate-submit"
          [disabled]="op.busy() || !ready()"
        >
          {{ op.busy() ? 'Checking…' : 'Request ceremony' }}
        </button>
      </mat-dialog-actions>
    </form>`,
  styles: `
    .activate-form {
      display: grid;
      gap: 6px;
      padding-top: 8px;
    }
    .activate-note {
      margin: 0 0 12px;
      font-size: 12px;
      line-height: 1.7;
      color: var(--muted);
    }
    .replacement-digest,
    .certificate-digest {
      display: grid;
      gap: 4px;
      margin: 0 0 12px;
      font-size: 11px;
      color: var(--muted);
    }
    .replacement-digest code,
    .certificate-digest code {
      font-family: var(--mono);
      font-size: 11px;
      overflow-wrap: anywhere;
    }
    .digest-mismatch {
      margin: 0 0 8px;
      padding: 10px 12px;
      border: 1px solid #ecc9c6;
      border-radius: 8px;
      background: #fbeeec;
      color: #8a2f29;
      font-size: 12px;
      line-height: 1.6;
      overflow-wrap: anywhere;
    }
    mat-progress-bar {
      margin-top: 8px;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ActivateIssuerDialog {
  protected readonly data = inject<ActivateIssuerData>(MAT_DIALOG_DATA);
  private readonly ref = inject<MatDialogRef<ActivateIssuerDialog, Ceremony>>(MatDialogRef);
  private readonly ca = inject(CA_SERVICE);
  protected readonly active = resource({
    loader: async () => {
      const pending = this.data.issuer;
      const row = await this.ca.getIssuer({ ProjectID: pending.ProjectID, Label: pending.Label });
      return row.Status === IssuerStatus_Enum.Active &&
        row.ProjectID === pending.ProjectID &&
        row.ID !== pending.ID
        ? row
        : null;
    },
  });
  protected readonly current = computed(() =>
    this.active.hasValue() ? this.active.value() : null,
  );
  protected readonly confirmed = signal('');
  protected readonly ready = computed(() => {
    const old = this.current();
    return (
      this.active.hasValue() &&
      (!old || (old.Type === this.data.issuer.Type && this.confirmed() === old.ID))
    );
  });
  protected readonly op = new Operation();
  protected readonly group = groupDigest;
  /**
   * Opens the dialog for the issuer with the injector of the page, whose
   * route provides the CA service; resolves the ceremony of the
   * activation, or undefined
   */
  static open(
    dialog: MatDialog,
    injector: Injector,
    issuer: Issuer,
  ): Promise<Ceremony | undefined> {
    const ref = dialog.open<ActivateIssuerDialog, ActivateIssuerData, Ceremony>(
      ActivateIssuerDialog,
      { ...wideDialog<ActivateIssuerData>({ issuer }), injector },
    );
    return firstValueFrom(ref.afterClosed());
  }

  protected readonly form = new FormGroup({
    certificate: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, pem({ type: 'CERTIFICATE' })],
    }),
    sha256: textControl('', [sha256Digest()]),
    intermediates: new FormControl('', {
      nonNullable: true,
      validators: [pem({ type: 'CERTIFICATE', multiple: true })],
    }),
    root: new FormControl('', { nonNullable: true, validators: [pem({ type: 'CERTIFICATE' })] }),
  });
  private readonly certificate = toSignal(this.form.controls.certificate.valueChanges, {
    initialValue: '',
  });
  /** The SHA-256 of the pasted certificate, '' until it is one PEM block */
  protected readonly digest = signal('');
  /** Why the certificate is not the one the signing tier showed; '' when it is, or none was given */
  protected readonly mismatch = signal('');

  constructor() {
    // a request in flight is not abandoned by Escape or a click outside
    effect(() => {
      this.ref.disableClose = this.op.busy();
    });
    effect((onCleanup) => {
      const text = this.certificate();
      let current = true;
      onCleanup(() => (current = false));
      void pemSha256(text).then((d) => current && this.digest.set(d));
    });
    // a comparison that failed is of the texts as they were: either one changed
    merge(this.form.controls.certificate.valueChanges, this.form.controls.sha256.valueChanges)
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.mismatch.set(''));
  }

  protected async activate(): Promise<void> {
    if (!this.ready()) return;
    const old = this.current();
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const v = this.form.getRawValue();
    const certificate = v.certificate.trim();
    const issuer = this.data.issuer;
    // the digest is computed inside the run: a second submit while it is computed does nothing
    const ceremony = await this.op.run(async () => {
      const digest = await pemSha256(certificate);
      this.digest.set(digest);
      const problem = digestProblem('certificate', 'signing', digest, v.sha256);
      this.mismatch.set(problem);
      if (problem) {
        return undefined;
      }
      return this.ca.createCeremony({
        ProjectID: issuer.ProjectID,
        IssuerActivation: {
          ID: issuer.ID,
          ...(old ? { ReplaceID: old.ID } : {}),
          Certificate: certificate,
          Intermediates: v.intermediates.trim(),
          Root: v.root.trim(),
          ProjectID: issuer.ProjectID,
        },
      });
    });
    if (ceremony) {
      this.ref.close(ceremony);
    }
  }
}
