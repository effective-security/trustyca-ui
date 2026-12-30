import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { OrgKeyProviderOption } from 'src/services/trustyca/protogen/ca';
import {
  AuthorityType_Enum,
  KeyProviderCloud_Enum as Cloud,
  KeyProviderCredentialForm_Enum as CredentialForm,
  OrgKeyProvider,
} from 'src/services/trustyca/protogen/pkix';
import { CA_SERVICE } from '../../core/api/tokens';
import { AuthStore } from '../../core/auth/auth.store';
import { Operation } from '../../shared/ca-state/operation';
import { RequestError } from '../../shared/ca-state/request-error';
import { textControl } from '../../shared/forms/controls';
import { FocusInvalid } from '../../shared/forms/focus-invalid';
import { maxBytes } from '../../shared/forms/validators';
import { ISSUER_TYPES } from '../issuers/register-issuer.model';
import {
  CloudChoice,
  firstCredentials,
  registrationChoices,
  replacementChoice,
} from './key-provider.model';

export interface KeyProviderDialogData {
  /** The provider whose credentials are replaced; null for a registration */
  readonly provider: OrgKeyProvider | null;
  /**
   * What the deployment takes (ServerMetadata.OrgKeyProviders): undefined when
   * the server does not say, and the form then offers everything
   */
  readonly options?: readonly OrgKeyProviderOption[];
}

@Component({
  selector: 'app-key-provider-dialog',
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
  templateUrl: './key-provider-dialog.html',
  styles: `
    .fields {
      display: grid;
      gap: 14px;
      padding-top: 10px;
    }
    p {
      margin: 0;
      font-size: 13px;
      line-height: 1.5;
    }
    textarea {
      font-family: var(--mono);
      font-size: 12px;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class KeyProviderDialog {
  private readonly data = inject<KeyProviderDialogData>(MAT_DIALOG_DATA);
  protected readonly provider = this.data.provider;
  /** True when the server did not say what it takes: it may refuse what the form offers */
  protected readonly unconfirmed = !this.data.options;
  private readonly ref = inject<MatDialogRef<KeyProviderDialog, OrgKeyProvider>>(MatDialogRef);
  private readonly ca = inject(CA_SERVICE);
  private readonly session = inject(AuthStore);
  private readonly orgId = this.session.orgId();
  protected readonly op = new Operation();
  protected readonly types = ISSUER_TYPES;
  protected readonly clouds = Cloud;
  protected readonly forms = CredentialForm;
  /** The clouds of a registration, in the order of the server */
  protected readonly choices = registrationChoices(this.data.options);
  protected readonly choice = signal<CloudChoice | undefined>(
    this.provider ? replacementChoice(this.provider, this.data.options) : this.choices[0],
  );
  /** Unknown when the deployment takes no credentials for the cloud */
  protected readonly method = signal(firstCredentials(this.choice(), this.provider));
  protected readonly unavailable = computed(
    () => this.choice()?.credentials.filter((c) => c.unavailable) ?? [],
  );
  protected readonly form = new FormGroup({
    name: textControl('', [Validators.pattern(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/), maxBytes(64)]),
    description: textControl('', [maxBytes(1024)]),
    types: new FormControl<AuthorityType_Enum[]>([], { nonNullable: true }),
    region: textControl(),
    keyRing: textControl(),
    roleArn: textControl(),
    accessKeyId: textControl(),
    secret: textControl(),
    serviceAccount: textControl(),
  });

  /** True after a failed attempt with a secret: it was cleared, so the form cannot be sent again as it is */
  protected readonly reenter = computed(
    () => !!this.op.error() && this.method() !== CredentialForm.Role,
  );
  /** The failure, with Try again for a role only: its form holds everything the request needs */
  protected readonly failure = computed(() => {
    const err = this.op.error();
    return err && this.reenter() ? { ...err, retry: false } : err;
  });

  constructor() {
    this.selectFields(this.method());
    inject(DestroyRef).onDestroy(() => this.clearCredentials());
    effect(() => {
      if (!this.allowed()) {
        this.clearCredentials();
        this.ref.close();
      }
    });
  }

  private allowed(): boolean {
    return (
      !!this.orgId &&
      this.session.orgId() === this.orgId &&
      this.session.can(this.provider ? '/pb.CA/UpdateKeyProvider' : '/pb.CA/RegisterKeyProvider')
    );
  }

  private clearCredentials(): void {
    const fields = this.form.controls;
    fields.secret.reset();
    fields.serviceAccount.reset();
    fields.accessKeyId.reset();
    fields.roleArn.reset();
  }

  // Disabled controls never participate in validation: a field is required
  // only while the cloud and the form of credentials it belongs to are chosen.
  private selectFields(method: CredentialForm): void {
    const c = this.form.controls;
    const registration = !this.provider;
    const cloud = this.choice()?.cloud;
    const fields = [
      [c.name, registration],
      [c.region, registration && cloud === Cloud.AWS],
      [c.keyRing, registration && cloud === Cloud.GCP],
      [c.accessKeyId, method === CredentialForm.AccessKey],
      [c.secret, method === CredentialForm.AccessKey],
      [c.serviceAccount, method === CredentialForm.ServiceAccountKey],
      [c.roleArn, !registration && method === CredentialForm.Role],
    ] as const;
    for (const [control, active] of fields) {
      if (active) control.enable();
      else control.disable();
    }
  }

  protected changeCloud(cloud: Cloud): void {
    this.choice.set(this.choices.find((c) => c.cloud === cloud));
    this.changeMethod(firstCredentials(this.choice()));
  }

  protected changeMethod(method: CredentialForm): void {
    this.clearCredentials();
    this.op.reset();
    this.selectFields(method);
    this.method.set(method);
  }

  protected async save(): Promise<void> {
    if (this.op.busy() || !this.allowed()) return;
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const v = this.form.getRawValue();
    const method = this.method();
    const cloud = this.choice()?.cloud;
    if (!cloud || method === CredentialForm.Unknown) return;
    const credentials =
      method === CredentialForm.ServiceAccountKey
        ? { ServiceAccountKey: v.serviceAccount.trim() }
        : method === CredentialForm.AccessKey
          ? { AccessKeyID: v.accessKeyId.trim(), SecretAccessKey: v.secret.trim() }
          : { RoleARN: v.roleArn.trim() };
    this.ref.disableClose = true;
    const provider = this.provider;
    const result = await this.op.run(() =>
      provider
        ? this.ca.updateKeyProvider({ ID: provider.ID, Credentials: credentials })
        : this.ca.registerKeyProvider({
            Name: v.name.trim(),
            Description: v.description.trim(),
            AuthorityTypes: v.types,
            Cloud: cloud,
            Region: cloud === Cloud.AWS ? v.region.trim() : '',
            KeyRing: cloud === Cloud.GCP ? v.keyRing.trim() : '',
            Credentials: method === CredentialForm.Role ? undefined : credentials,
          }),
    );
    this.ref.disableClose = false;
    this.form.controls.secret.reset();
    this.form.controls.serviceAccount.reset();
    if (result && this.allowed()) this.ref.close(result);
  }
}
