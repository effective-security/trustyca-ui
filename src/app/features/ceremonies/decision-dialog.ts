import { ChangeDetectionStrategy, Injector, Component, effect, inject } from '@angular/core';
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
import { firstValueFrom } from 'rxjs';
import { Ceremony } from 'src/services/trustyca/protogen/ca';
import { CA_SERVICE } from '../../core/api/tokens';
import { FocusInvalid } from '../../shared/forms/focus-invalid';
import { Operation } from '../../shared/ca-state/operation';
import { RequestError } from '../../shared/ca-state/request-error';
import { wideDialog } from '../../shared/dialog/dialog-config';
import { maxBytes } from '../../shared/forms/validators';
import { groupDigest } from '../../shared/pki/digest';

export type Decision = 'approve' | 'reject';

export interface DecisionData {
  readonly ceremony: Ceremony;
  readonly decision: Decision;
}

/** The longest comment the server stores with a decision */
const MAX_COMMENT = 1024;

/**
 * The decision of one person about a ceremony (DESIGN.md section 8.10).
 * An approval sends the digest this dialog shows: the server refuses an
 * approval of anything else than what it stored, so a person approves what
 * they read. A rejection ends the ceremony. Closes with the ceremony as
 * the server answered it.
 */
@Component({
  selector: 'app-decision-dialog',
  imports: [
    FocusInvalid,
    ReactiveFormsModule,
    MatButtonModule,
    MatDialogModule,
    MatFormFieldModule,
    MatInputModule,
    RequestError,
  ],
  template: `<h2 mat-dialog-title>
      {{ approving ? 'Approve' : 'Reject' }} {{ data.ceremony.Label }}
    </h2>
    <form appFocusInvalid [formGroup]="form" (ngSubmit)="decide()">
      <mat-dialog-content class="decision-form">
        @if (approving) {
          <p class="decision-note">
            You approve exactly the request with this digest. Compare it with the one the requester
            read to you, and what the ceremony shows with what you agreed to.
          </p>
          <p class="cdk-visually-hidden">Digest of the ceremony</p>
          <p class="decision-digest">{{ digest }}</p>
        } @else {
          <p class="decision-note">
            A rejection ends the ceremony, whatever approvals it has. The requester starts a new one
            for a changed request.
          </p>
        }
        <mat-form-field appearance="outline" subscriptSizing="dynamic">
          <mat-label>Comment</mat-label>
          <textarea
            matInput
            class="decision-comment"
            rows="3"
            formControlName="comment"
            [placeholder]="approving ? 'Optional' : 'Why the request is refused'"
          ></textarea>
          <mat-hint>Kept with your decision in the record of the ceremony.</mat-hint>
          @if (form.controls.comment.hasError('maxBytes')) {
            <mat-error>At most {{ maxComment }} bytes: fewer characters outside ASCII.</mat-error>
          }
        </mat-form-field>
        <app-request-error
          [error]="op.error()"
          [context]="approving ? 'Could not approve the ceremony' : 'Could not reject the ceremony'"
        />
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        <button mat-button type="button" mat-dialog-close [disabled]="op.busy()">Cancel</button>
        <button
          mat-flat-button
          type="submit"
          class="decision-submit"
          [class.destructive]="!approving"
          [disabled]="op.busy()"
        >
          {{ approving ? 'Approve' : 'Reject ceremony' }}
        </button>
      </mat-dialog-actions>
    </form>`,
  styles: `
    .decision-form {
      display: grid;
      gap: 6px;
      padding-top: 8px;
    }
    .decision-note {
      margin: 0 0 8px;
      font-size: 12px;
      line-height: 1.7;
      color: var(--muted);
    }
    .decision-digest {
      margin: 0 0 14px;
      padding: 12px 14px;
      border: 1px solid var(--border);
      border-radius: 8px;
      background: #fcfdfb;
      font-family: var(--mono);
      font-size: 12px;
      line-height: 1.8;
      overflow-wrap: anywhere;
    }
    .destructive {
      --mat-button-filled-container-color: #b3261e;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DecisionDialog {
  protected readonly data = inject<DecisionData>(MAT_DIALOG_DATA);
  private readonly ref = inject<MatDialogRef<DecisionDialog, Ceremony>>(MatDialogRef);
  private readonly ca = inject(CA_SERVICE);
  protected readonly op = new Operation();
  protected readonly approving = this.data.decision === 'approve';
  protected readonly digest = groupDigest(this.data.ceremony.Digest);
  protected readonly maxComment = MAX_COMMENT;
  protected readonly form = new FormGroup({
    comment: new FormControl('', {
      nonNullable: true,
      validators: [maxBytes(MAX_COMMENT)],
    }),
  });

  /** Opens the dialog; resolves the ceremony after the decision, or undefined */
  static open(
    dialog: MatDialog,
    injector: Injector,
    ceremony: Ceremony,
    decision: Decision,
  ): Promise<Ceremony | undefined> {
    const ref = dialog.open<DecisionDialog, DecisionData, Ceremony>(DecisionDialog, {
      ...wideDialog<DecisionData>({ ceremony, decision }),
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

  protected async decide(): Promise<void> {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const c = this.data.ceremony;
    const scope = {
      ID: c.ID,
      ProjectID: c.ProjectID,
      Comment: this.form.controls.comment.value.trim(),
    };
    const decided = await this.op.run(() =>
      this.approving
        ? this.ca.approveCeremony({ ...scope, Digest: c.Digest })
        : this.ca.rejectCeremony(scope),
    );
    if (decided) {
      this.ref.close(decided);
    }
  }
}
