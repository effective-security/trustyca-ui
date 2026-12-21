import { ChangeDetectionStrategy, Injector, Component, effect, inject } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { firstValueFrom } from 'rxjs';
import { Crl } from 'src/services/trustyca/protogen/pkix';
import { CA_SERVICE } from '../../core/api/tokens';
import { FocusInvalid } from '../../shared/forms/focus-invalid';
import { Operation } from '../../shared/ca-state/operation';
import { RequestError } from '../../shared/ca-state/request-error';
import { wideDialog } from '../../shared/dialog/dialog-config';
import { PemInput } from '../../shared/forms/pem-input';
import { pem } from '../../shared/forms/validators';

/** The PEM block of a CRL, which also wraps a file in DER */
const CRL_BLOCK = 'X509 CRL';

/**
 * ImportCrl (DESIGN.md section 8.1): the CRL a tier elsewhere signed for
 * an upstream CA of the organization, as a PEM text or a file in PEM or
 * DER. The server finds the CA by the key identifier of the CRL, verifies
 * its signature and takes only a CRL newer than the one it serves. Closes
 * with the stored CRL.
 */
@Component({
  selector: 'app-import-crl-dialog',
  imports: [
    FocusInvalid,
    ReactiveFormsModule,
    MatButtonModule,
    MatDialogModule,
    PemInput,
    RequestError,
  ],
  template: `<h2 mat-dialog-title>Import a CRL</h2>
    <form appFocusInvalid [formGroup]="form" (ngSubmit)="submit()">
      <mat-dialog-content class="crl-form">
        <p class="crl-note">
          The CRL of a CA above an issuer of the organization, signed by the tier that has its key.
          It is served at the CRL address of that CA until a newer one is imported. A CRL that is
          not newer, or that no upstream CA of the organization signed, is refused.
        </p>
        <app-pem-input
          class="crl-input"
          label="CRL"
          [control]="form.controls.crl"
          [required]="true"
          [expected]="block"
          [derType]="block"
          hint="Paste the PEM, or choose the file the signing tier published, in PEM or DER."
        />
        <app-request-error [error]="op.error()" context="Could not import the CRL" />
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        <button mat-button type="button" mat-dialog-close [disabled]="op.busy()">Cancel</button>
        <button mat-flat-button type="submit" class="crl-submit" [disabled]="op.busy()">
          {{ op.busy() ? 'Importing…' : 'Import CRL' }}
        </button>
      </mat-dialog-actions>
    </form>`,
  styles: `
    .crl-form {
      display: grid;
      gap: 6px;
      padding-top: 8px;
    }
    .crl-note {
      margin: 0 0 12px;
      font-size: 12px;
      line-height: 1.7;
      color: var(--muted);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ImportCrlDialog {
  private readonly ref = inject<MatDialogRef<ImportCrlDialog, Crl>>(MatDialogRef);
  private readonly ca = inject(CA_SERVICE);
  protected readonly op = new Operation();
  protected readonly block = CRL_BLOCK;
  protected readonly form = new FormGroup({
    crl: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, pem({ type: CRL_BLOCK })],
    }),
  });

  /** Opens the dialog; resolves the CRL the server stored, or undefined */
  static open(dialog: MatDialog, injector: Injector): Promise<Crl | undefined> {
    const ref = dialog.open<ImportCrlDialog, undefined, Crl>(ImportCrlDialog, {
      ...wideDialog(),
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
    const res = await this.op.run(() =>
      this.ca.importCrl({ Crl: this.form.controls.crl.value.trim() }),
    );
    if (res?.Crl) {
      this.ref.close(res.Crl);
    }
  }
}
