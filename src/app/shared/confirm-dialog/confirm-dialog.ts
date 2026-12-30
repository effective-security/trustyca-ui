import {
  ChangeDetectionStrategy,
  Component,
  Injectable,
  computed,
  inject,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import {
  MAT_DIALOG_DATA,
  MatDialog,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { firstValueFrom } from 'rxjs';

/** Something the person may add to what they confirm; not chosen at first */
export interface ConfirmChoice {
  readonly label: string;
  /** When to choose it and what follows */
  readonly hint: string;
}

export interface ConfirmOptions {
  readonly title: string;
  readonly message: string;
  /** The consequences, one per line */
  readonly details?: readonly string[];
  readonly confirmLabel?: string;
  readonly cancelLabel?: string;
  /** The text the user has to type before the confirmation is enabled */
  readonly typeToConfirm?: string;
  /** True for an action that destroys data: the confirmation is red */
  readonly destructive?: boolean;
  /** A checkbox under the consequences: ConfirmService.confirmChoice answers it */
  readonly choice?: ConfirmChoice;
}

/** What the person confirmed */
export interface Confirmed {
  readonly chosen: boolean;
}

/** The confirmation of a destructive action, typed when the options ask for it */
@Component({
  selector: 'app-confirm-dialog',
  imports: [
    MatButtonModule,
    MatCheckboxModule,
    MatDialogModule,
    MatFormFieldModule,
    MatInputModule,
  ],
  template: `<h2 mat-dialog-title>{{ options.title }}</h2>
    <mat-dialog-content>
      <p class="message">{{ options.message }}</p>
      @if (options.details?.length) {
        <ul class="consequences">
          @for (d of options.details; track d) {
            <li>{{ d }}</li>
          }
        </ul>
      }
      @if (options.choice; as choice) {
        <mat-checkbox
          class="choice"
          aria-describedby="confirm-choice-hint"
          [checked]="chosen()"
          (change)="chosen.set($event.checked)"
          >{{ choice.label }}</mat-checkbox
        >
        <p id="confirm-choice-hint" class="choice-hint">{{ choice.hint }}</p>
      }
      @if (options.typeToConfirm) {
        <mat-form-field appearance="outline" class="type-field" subscriptSizing="dynamic">
          <mat-label>Confirmation</mat-label>
          <input
            matInput
            autocomplete="off"
            spellcheck="false"
            [value]="typed()"
            (input)="onTyped($event)"
            (keyup.enter)="ready() && close(true)"
          />
          <mat-hint class="type-hint"
            >Type <code>{{ options.typeToConfirm }}</code> to confirm.</mat-hint
          >
        </mat-form-field>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button type="button" (click)="close(false)">
        {{ options.cancelLabel || 'Cancel' }}
      </button>
      <button
        mat-flat-button
        type="button"
        class="confirm-button"
        [class.destructive]="options.destructive"
        [disabled]="!ready()"
        (click)="close(true)"
      >
        {{ options.confirmLabel || 'Confirm' }}
      </button>
    </mat-dialog-actions>`,
  styles: `
    .message,
    .consequences,
    .type-hint {
      font-size: 13px;
      line-height: 1.7;
      color: var(--ink);
    }
    .consequences {
      margin: 0 0 12px;
      padding-left: 20px;
      color: var(--muted);
    }
    .choice-hint {
      margin: 0;
      padding-left: 40px;
      font-size: 12px;
      line-height: 1.7;
      color: var(--muted);
    }
    .type-hint code {
      font-family: var(--mono);
      background: #f1f4ee;
      padding: 1px 6px;
      border-radius: 4px;
    }
    .type-field {
      width: 100%;
      margin-top: 4px;
    }
    .destructive:not(:disabled) {
      --mat-button-filled-container-color: #b3261e;
      --mat-button-filled-label-text-color: #ffffff;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ConfirmDialog {
  protected readonly options = inject<ConfirmOptions>(MAT_DIALOG_DATA);
  private readonly ref = inject<MatDialogRef<ConfirmDialog, Confirmed>>(MatDialogRef);
  protected readonly typed = signal('');
  protected readonly chosen = signal(false);
  protected readonly ready = computed(
    () => !this.options.typeToConfirm || this.typed().trim() === this.options.typeToConfirm,
  );

  protected onTyped(event: Event): void {
    this.typed.set((event.target as HTMLInputElement).value);
  }

  protected close(confirmed: boolean): void {
    this.ref.close(confirmed ? { chosen: this.chosen() } : undefined);
  }
}

@Injectable({ providedIn: 'root' })
export class ConfirmService {
  private readonly dialog = inject(MatDialog);

  /** Opens the confirmation; resolves true when the user confirmed */
  async confirm(options: ConfirmOptions): Promise<boolean> {
    return (await this.confirmChoice(options)) !== undefined;
  }

  /** Opens the confirmation; resolves with the choice, or undefined when the user did not confirm */
  async confirmChoice(options: ConfirmOptions): Promise<Confirmed | undefined> {
    const ref = this.dialog.open<ConfirmDialog, ConfirmOptions, Confirmed>(ConfirmDialog, {
      data: options,
      width: '460px',
      maxWidth: 'calc(100vw - 32px)',
      // The first action in an untyped confirmation is always Cancel.
      autoFocus: options.typeToConfirm ? 'input' : 'button',
      restoreFocus: true,
    });
    return firstValueFrom(ref.afterClosed());
  }
}
