import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import {
  MAT_DIALOG_DATA,
  MatDialog,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import { firstValueFrom } from 'rxjs';
import { APIKey } from 'src/services/trustyca/protogen/orgs';
import { Icon } from '../../shared/icon/icon';
import { Rfc3339DatePipe } from '../../shared/pipes/date.pipes';

/** What the dialog copies: the name of the key, or its secret */
type Copied = 'key' | 'secret' | 'failed' | undefined;

/**
 * The secret of a new API key (DESIGN.md section 8.7), shown this once: the
 * server returns it with CreateAPIKey and never again. The dialog is the
 * only place that holds it, and it closes with its button alone, so a
 * click outside does not lose the secret before it is saved.
 */
@Component({
  selector: 'app-api-key-secret-dialog',
  imports: [MatButtonModule, MatDialogModule, Icon, Rfc3339DatePipe],
  template: `<h2 mat-dialog-title>Save the secret of {{ key.Label }}</h2>
    <mat-dialog-content class="secret-dialog">
      <p class="secret-warning" role="alert">
        <app-icon name="warning" />
        <span
          >The secret is shown this once. The server does not return it again: when it is lost,
          delete the key and create another.</span
        >
      </p>
      <dl class="secret-list">
        <dt>Key</dt>
        <dd>
          <code class="key-name">{{ key.Key }}</code>
          <button mat-stroked-button type="button" class="copy-key" (click)="copy('key')">
            <app-icon name="copy" />{{ copied() === 'key' ? 'Copied' : 'Copy' }}
          </button>
        </dd>
        <dt>Secret</dt>
        <dd>
          <code class="key-secret">{{ key.Secret }}</code>
          <button mat-flat-button type="button" class="copy-secret" (click)="copy('secret')">
            <app-icon name="copy" />{{ copied() === 'secret' ? 'Copied' : 'Copy' }}
          </button>
        </dd>
      </dl>
      @if (copied() === 'failed') {
        <p class="copy-failed" role="alert">
          The browser did not allow the copy: select the text and copy it.
        </p>
      }
      <p class="secret-note">
        A client signs its sign-in with the secret and sends
        <code>Authorization: APIKey &lt;key&gt;:&lt;signature&gt;</code> to
        <code>Auth.AuthenticateAPIKey</code>. The key expires {{ key.ExpiresAt | rfc3339Date }}.
      </p>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-flat-button type="button" class="done-button" (click)="done()">
        I saved the secret
      </button>
    </mat-dialog-actions>`,
  styles: `
    .secret-dialog {
      display: grid;
      gap: 14px;
    }
    .secret-dialog p {
      margin: 0;
    }
    .secret-warning {
      display: flex;
      gap: 10px;
      padding: 10px 12px;
      border: 1px solid #ecdcb4;
      border-radius: 6px;
      background: #fbf5e6;
      color: #7a5a16;
      font-size: 12px;
    }
    .secret-warning app-icon {
      width: 16px;
      height: 16px;
      flex-shrink: 0;
      margin-top: 1px;
    }
    .secret-list {
      margin: 0;
      display: grid;
      gap: 4px;
    }
    .secret-list dt {
      margin-top: 6px;
      font-size: 10px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--muted);
    }
    .secret-list dd {
      margin: 0;
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .secret-list code {
      flex: 1;
      min-width: 0;
      padding: 8px 10px;
      border: 1px solid var(--border);
      border-radius: 6px;
      background: var(--canvas);
      font-family: var(--mono);
      font-size: 12px;
      overflow-wrap: anywhere;
      user-select: all;
    }
    .secret-list button {
      flex-shrink: 0;
    }
    .secret-list button app-icon {
      width: 14px;
      height: 14px;
      margin-right: 6px;
    }
    .copy-failed {
      font-size: 12px;
      color: #8a2f29;
    }
    .secret-note {
      font-size: 11px;
      color: var(--muted);
    }
    .secret-note code {
      font-family: var(--mono);
      font-size: 10px;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ApiKeySecretDialog {
  private readonly ref = inject(MatDialogRef<ApiKeySecretDialog, void>);
  protected readonly key = inject<APIKey>(MAT_DIALOG_DATA);
  protected readonly copied = signal<Copied>(undefined);

  /**
   * Shows the key the server just made, once; resolves when the person
   * says the secret is saved. Escape and a click outside do not close it.
   */
  static open(dialog: MatDialog, key: APIKey): Promise<void> {
    const ref = dialog.open<ApiKeySecretDialog, APIKey, void>(ApiKeySecretDialog, {
      data: key,
      width: '560px',
      maxWidth: 'calc(100vw - 32px)',
      disableClose: true,
      autoFocus: '.copy-secret',
    });
    return firstValueFrom(ref.afterClosed());
  }

  protected async copy(what: 'key' | 'secret'): Promise<void> {
    try {
      await navigator.clipboard.writeText(what === 'key' ? this.key.Key : this.key.Secret);
      this.copied.set(what);
    } catch {
      this.copied.set('failed');
    }
  }

  protected done(): void {
    this.ref.close();
  }
}
