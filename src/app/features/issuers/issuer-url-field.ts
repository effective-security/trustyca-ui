import { ChangeDetectionStrategy, Component, computed, effect, input, signal } from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { IssuerURLTemplates } from 'src/services/trustyca/protogen/pkix';
import {
  isRestricted,
  normalUrlTemplate,
  suggestedHost,
  urlAccepted,
  urlOptions,
} from './issuer-urls.model';

/**
 * One public address of an issuer (DESIGN.md section 8.1) under what the
 * server says of it: a choice among the templates it accepts when it
 * restricts them (none but "no address" when it lists none), a text with the template it suggests one click away when it names
 * one, and a plain text when it says nothing or did not answer. The value
 * is never changed here but by the person.
 */
@Component({
  selector: 'app-issuer-url-field',
  imports: [ReactiveFormsModule, MatFormFieldModule, MatInputModule, MatSelectModule],
  template: `@if (listed(); as list) {
      <mat-form-field appearance="outline" subscriptSizing="dynamic">
        <mat-label>{{ label() }}</mat-label>
        <mat-select [formControl]="control()" class="url-select">
          <mat-select-trigger>{{ value() || none }}</mat-select-trigger>
          <mat-option value="">{{ none }}</mat-option>
          @for (o of list; track o.value) {
            <mat-option [value]="o.value"
              >{{ o.value }}
              @if (o.note) {
                <small class="option-sub">{{ o.note }}</small>
              }
            </mat-option>
          }
        </mat-select>
        @if (!accepted()) {
          <mat-hint class="url-hint warn">{{ refused }}</mat-hint>
        } @else if (outsideList()) {
          <mat-hint class="url-hint"
            >The server no longer lists this address. The issuer keeps it until another is
            chosen.</mat-hint
          >
        } @else {
          <mat-hint class="url-hint">{{
            policy()?.Allowed.length
              ? 'The server accepts these addresses only.'
              : 'The server accepts no address here.'
          }}</mat-hint>
        }
        @if (control().hasError('urlNotAllowed')) {
          <mat-error>{{ refused }}</mat-error>
        } @else if (control().hasError('urlUninherited')) {
          <mat-error>{{ uninherited }}</mat-error>
        }
      </mat-form-field>
    } @else {
      <mat-form-field appearance="outline" subscriptSizing="dynamic">
        <mat-label>{{ label() }}</mat-label>
        <input
          matInput
          [formControl]="control()"
          [placeholder]="example()"
          autocomplete="off"
          spellcheck="false"
        />
        @if (offer(); as template) {
          @if (offered()) {
            <mat-hint class="url-hint">Suggested by the server.</mat-hint>
          } @else {
            <mat-hint class="url-hint">
              @if (otherHost(); as host) {
                <span class="warn">Not the public host the server suggests ({{ host }}).</span>
              }
              The server suggests <code>{{ template }}</code
              >&ngsp;<button type="button" class="use-offer" (click)="use(template)">Use it</button>
            </mat-hint>
          }
        }
        @if (control().hasError('urlTemplate')) {
          <mat-error>An http or https URL.</mat-error>
        } @else if (control().hasError('urlUninherited')) {
          <mat-error>{{ uninherited }}</mat-error>
        }
      </mat-form-field>
    }`,
  styles: `
    :host {
      display: block;
    }
    mat-form-field {
      width: 100%;
    }
    .url-hint {
      line-height: 1.6;
    }
    .url-hint code,
    .option-sub {
      font-family: var(--mono);
    }
    .url-hint code {
      overflow-wrap: anywhere;
    }
    .warn {
      color: #8a2f29;
    }
    .option-sub {
      display: block;
      font-size: 10px;
      color: var(--muted);
    }
    .use-offer {
      padding: 0;
      border: 0;
      background: none;
      font: inherit;
      color: var(--mat-sys-primary);
      text-decoration: underline;
      cursor: pointer;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class IssuerUrlField {
  readonly control = input.required<FormControl<string>>();
  readonly label = input.required<string>();
  /** A template of the shape the address has, shown while the field is empty */
  readonly example = input.required<string>();
  /** What the server says of the address; nothing until it answered */
  readonly policy = input<IssuerURLTemplates>();
  /** The address the issuer has, for an update: the server lets it stay */
  readonly kept = input('');

  protected readonly none = 'None: the certificates carry no address';
  protected readonly refused = 'The server does not accept this address: choose another, or none.';
  protected readonly uninherited =
    'The new issuer does not take this address of the current one: enter another or none, or choose to keep these addresses above.';

  /** Counts the events of the control: the page also fills and resets it */
  private readonly changes = signal(0);
  protected readonly value = computed(() => {
    this.changes();
    return this.control().value;
  });
  /** The choices, when the server restricts the address to the templates it lists */
  protected readonly listed = computed(() => {
    const policy = this.policy();
    return policy && isRestricted(policy)
      ? urlOptions(policy, this.value(), this.kept())
      : undefined;
  });
  protected readonly accepted = computed(() =>
    urlAccepted(this.policy(), this.value(), this.kept()),
  );
  /** The address of the issuer is in place and the list does not hold it */
  protected readonly outsideList = computed(
    () => this.value().trim() !== '' && !urlAccepted(this.policy(), this.value()),
  );
  protected readonly offer = computed(() => this.policy()?.Default ?? '');
  protected readonly offered = computed(() => normalUrlTemplate(this.value()) === this.offer());
  protected readonly otherHost = computed(() => suggestedHost(this.policy(), this.value()));

  constructor() {
    effect((onCleanup) => {
      const events = this.control().events.subscribe(() => this.changes.update((n) => n + 1));
      onCleanup(() => events.unsubscribe());
    });
  }

  /** Takes the template of the server: a choice of the person, as a typed one is */
  protected use(template: string): void {
    const control = this.control();
    control.setValue(template);
    control.markAsDirty();
    control.markAsTouched();
  }
}
