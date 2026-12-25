import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { MatRadioModule } from '@angular/material/radio';
import { ImportIssuer } from './import-issuer';
import { IssuerPage } from './issuer-page';
import { RegisterIssuer } from './register-issuer';

@Component({
  selector: 'app-renew-issuer',
  imports: [ImportIssuer, RegisterIssuer, MatRadioModule],
  template: `
    @if (page.current(); as old) {
      @if (page.canRenew()) {
        <section class="panel">
          <div class="panel-body">
            <h2>Renew {{ old.Label }}</h2>
            <p>
              Use a new key for the same label, scope and authority type. Issuer
              <code>{{ old.ID }}</code> keeps signing until the replacement becomes Active. The
              server then archives it. Destroying its key is a separate action.
            </p>
            <p>
              Current certificate SHA-256 <code>{{ old.Sha256 }}</code>
            </p>
            <p>
              Leave configuration unchanged to inherit settings and allowed profiles. Replace fixed
              AIA or CRL addresses and any OCSP address tied to the old key. Editing a setting sends
              the full configuration.
            </p>
            @if (page.canImport() && page.canRegister()) {
              <mat-radio-group
                aria-label="Renewal method"
                [value]="method()"
                (change)="method.set($event.value)"
              >
                <mat-radio-button value="generate">Generate a new key</mat-radio-button>
                <mat-radio-button value="import">Import a certificate and new key</mat-radio-button>
              </mat-radio-group>
            }
          </div>
        </section>
        @if (page.canRegister() && (method() === 'generate' || !page.canImport())) {
          <app-register-issuer [renewal]="old" />
        } @else {
          <app-import-issuer [renewal]="old" />
        }
      } @else {
        <p role="alert">
          Renewal requires an Active issuer and permission to register or import its replacement.
        </p>
      }
    }
  `,
  styles: `
    code {
      overflow-wrap: anywhere;
    }
    .panel {
      margin-bottom: 16px;
    }
    .panel-body {
      padding: 18px 24px;
    }
    h2 {
      margin: 0;
      font-size: 18px;
    }
    p {
      line-height: 1.6;
      font-size: 13px;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RenewIssuer {
  protected readonly page = inject(IssuerPage);
  protected readonly method = signal<'generate' | 'import'>('generate');
}
