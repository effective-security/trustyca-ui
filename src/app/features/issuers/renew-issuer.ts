import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatRadioModule } from '@angular/material/radio';
import { ImportIssuer } from './import-issuer';
import { IssuerPage } from './issuer-page';
import { IssuerUrlOptions } from './issuer-url-options';
import { keepableAddresses, uninheritedAddresses } from './issuer-urls.model';
import { RegisterIssuer } from './register-issuer';

@Component({
  // one answer of the server for the notice and for either form
  providers: [IssuerUrlOptions],
  selector: 'app-renew-issuer',
  imports: [ImportIssuer, RegisterIssuer, MatCheckboxModule, MatRadioModule],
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
            @if (uninherited().length) {
              <div class="uninherited" role="note">
                <p>
                  The new issuer does not take these addresses of the current one. Set them in the
                  configuration: the request then sends the full configuration, with the other
                  settings and allowed profiles as they are shown.
                </p>
                <ul>
                  @for (a of addresses(); track a.field) {
                    <li>
                      {{ a.name }} <code>{{ a.address }}</code
                      >: {{ a.reason }}.
                      @if (!a.allowed) {
                        <span class="not-allowed"
                          >This deployment no longer allows it: choose another address, or
                          none.</span
                        >
                      }
                    </li>
                  }
                </ul>
                @if (keepable()) {
                  <mat-checkbox
                    class="keep-addresses"
                    [checked]="keep()"
                    (change)="keep.set($event.checked)"
                    >{{
                      keepable() === addresses().length
                        ? 'Keep these addresses for the new issuer'
                        : 'Keep the addresses this deployment allows for the new issuer'
                    }}: its certificates point where those of the current issuer do</mat-checkbox
                  >
                }
              </div>
            } @else {
              <p>
                Leave configuration unchanged to inherit settings and allowed profiles. Editing a
                setting sends the full configuration.
              </p>
            }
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
          <app-register-issuer [renewal]="old" [keepAddresses]="keep()" />
        } @else {
          <app-import-issuer [renewal]="old" [keepAddresses]="keep()" />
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
    p,
    li {
      line-height: 1.6;
      font-size: 13px;
    }
    .uninherited {
      padding: 2px 14px;
      border-radius: 8px;
      border: 1px solid #ecdcb4;
      background: #fbf5e6;
      color: #7a5a16;
    }
    .uninherited ul {
      margin: 0 0 4px;
      padding-left: 18px;
    }
    .keep-addresses {
      display: block;
      margin-bottom: 8px;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RenewIssuer {
  protected readonly page = inject(IssuerPage);
  protected readonly method = signal<'generate' | 'import'>('generate');
  /** The person keeps the addresses the server does not copy: the request names them */
  protected readonly keep = signal(false);
  private readonly urls = inject(IssuerUrlOptions);
  /** The addresses the new issuer has to name: the server does not copy them */
  protected readonly uninherited = computed(() => {
    const old = this.page.current();
    return old ? uninheritedAddresses(old) : [];
  });
  /** Each with whether a request can name it: the list of the deployment has no exception for a renewal */
  protected readonly addresses = computed(() => {
    const allowed = keepableAddresses(this.urls.policies(), this.uninherited());
    return this.uninherited().map((a) => ({ ...a, allowed: allowed.includes(a) }));
  });
  /** How many can be kept; none until the server answered or failed to, and then it checks */
  protected readonly keepable = computed(() =>
    this.urls.policies() || this.urls.error()
      ? this.addresses().filter((a) => a.allowed).length
      : 0,
  );
}
