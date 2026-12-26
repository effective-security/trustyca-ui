import type { PartialMessage } from '@protobuf-ts/runtime';
import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  computed,
  input,
  effect,
  inject,
  resource,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatRadioModule } from '@angular/material/radio';
import { MatSelectModule } from '@angular/material/select';
import { Router, RouterLink } from '@angular/router';
import { ImportIssuerRequest } from 'src/services/trustyca/protogen/ca';
import { Issuer, AuthorityType_Enum } from 'src/services/trustyca/protogen/pkix';
import { CA_SERVICE } from '../../core/api/tokens';
import { AuthStore } from '../../core/auth/auth.store';
import { TenantStore } from '../../core/tenant/tenant.store';
import { setupReturn } from '../../core/setup-navigation';
import { Operation } from '../../shared/ca-state/operation';
import { RequestError } from '../../shared/ca-state/request-error';
import { PemInput } from '../../shared/forms/pem-input';
import { textControl } from '../../shared/forms/controls';
import { keyUriWithoutPin, maxBytes, pem } from '../../shared/forms/validators';
import { Icon } from '../../shared/icon/icon';
import { NotifyService } from '../../shared/notify/notify';
import { PageHeading } from '../../shared/page-heading/page-heading';
import { ceremonyLink } from '../ceremonies/ceremony.model';
import { IssuerProfileOptions } from './issuer-profile-options';
import { IssuerUrlOptions, provideIssuerUrlOptions } from './issuer-url-options';
import {
  offerUrlDefaults,
  replaceUninherited,
  restoreUninherited,
  uninheritedAddresses,
} from './issuer-urls.model';
import { IssuerConfigFormFields } from './issuer-config-form';
import { configToValues, issuerConfigForm, valuesToConfig } from './issuer-config.model';
import { ISSUER_TYPES } from './register-issuer.model';

export type KeyMode = 'uri' | 'pem';

/** A private key of any flavour: one PEM block whose type ends with PRIVATE KEY */
const PRIVATE_KEY = pem({ typeSuffix: 'PRIVATE KEY' });

/**
 * ImportIssuer (DESIGN.md section 8.1): an existing CA with its certificate,
 * its chain and its key, as a reference into a crypto provider or as PEM
 * that the server stores wrapped. A key by its URI is imported in a
 * ceremony, which the page asks for and opens. A key in PEM is never put
 * in a ceremony: it is for development, is imported at once while the
 * policy asks for one approval, is sent once and is never kept by the
 * console.
 */
@Component({
  providers: [IssuerProfileOptions, provideIssuerUrlOptions()],
  selector: 'app-import-issuer',
  imports: [
    ReactiveFormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatInputModule,
    MatProgressBarModule,
    MatRadioModule,
    MatSelectModule,
    RouterLink,
    Icon,
    IssuerConfigFormFields,
    PageHeading,
    PemInput,
    RequestError,
  ],
  templateUrl: './import-issuer.html',
  styleUrl: '../ca/ca-pages.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ImportIssuer implements OnInit {
  readonly renewal = input<Issuer>();
  ngOnInit(): void {
    const old = this.renewal();
    if (!old) return;
    this.configForm.reset(configToValues(old.Config));
    // A key by its URI starts in the organization provider of the current issuer. The
    // form refuses one that is no longer offered until another choice is made.
    this.form.patchValue({
      projectId: old.ProjectID,
      label: old.Label,
      type: old.Type,
      providerId: old.KeyProviderID,
    });
    this.form.controls.projectId.disable();
    this.form.controls.label.disable();
    this.form.controls.type.disable();
  }

  private readonly ca = inject(CA_SERVICE);
  private readonly router = inject(Router);
  private readonly notify = inject(NotifyService);
  protected readonly tenant = inject(TenantStore);
  protected readonly types = ISSUER_TYPES;
  protected readonly op = new Operation();
  protected readonly form = new FormGroup({
    projectId: textControl(this.tenant.projectId()),
    label: textControl('', [Validators.required, maxBytes(64), Validators.pattern(/^\S+$/)]),
    type: new FormControl<AuthorityType_Enum>(AuthorityType_Enum.Issuing, {
      nonNullable: true,
      validators: [Validators.min(1)],
    }),
    certificate: textControl('', [Validators.required, pem({ type: 'CERTIFICATE' })]),
    intermediates: textControl('', [pem({ type: 'CERTIFICATE', multiple: true })]),
    root: textControl('', [pem({ type: 'CERTIFICATE' })]),
    keyMode: new FormControl<KeyMode>('uri', { nonNullable: true }),
    providerId: textControl(),
    keyUri: textControl('', [Validators.required, keyUriWithoutPin()]),
    keyPem: textControl('', [PRIVATE_KEY]),
  });
  protected readonly configForm = issuerConfigForm();
  /** True when the person keeps the addresses of the current issuer that the server does not copy */
  readonly keepAddresses = input(false);
  /** The addresses of the issuer a renewal replaces that the new one has to name */
  private readonly uninherited = computed(() => {
    const old = this.renewal();
    return old ? uninheritedAddresses(old) : [];
  });
  /** The ones the form refuses: none once the person keeps them */
  private readonly refused = computed(() => (this.keepAddresses() ? [] : this.uninherited()));
  private readonly urls = inject(IssuerUrlOptions);
  protected readonly keyMode = toSignal(this.form.controls.keyMode.valueChanges, {
    initialValue: this.form.controls.keyMode.value,
  });

  private readonly session = inject(AuthStore);
  private readonly project = toSignal(this.form.controls.projectId.valueChanges, {
    initialValue: this.form.controls.projectId.value,
  });
  private readonly type = toSignal(this.form.controls.type.valueChanges, {
    initialValue: this.form.controls.type.value,
  });
  protected readonly providers = resource({
    params: () =>
      this.keyMode() === 'uri' && this.session.orgId()
        ? { ProjectID: this.project(), Type: this.type() }
        : undefined,
    loader: async ({ params }) =>
      (await this.ca.getKeyProviders(params)).Providers.filter((p) => p.ID),
  });

  constructor() {
    this.urls.attach(this.configForm, undefined, this.refused);
    // an address the new issuer does not take gives way to the one the server offers,
    // unless the person keeps the addresses of the current issuer
    effect(() => {
      const policies = this.urls.policies();
      const addresses = this.uninherited();
      if (!policies || !addresses.length) return;
      if (this.keepAddresses()) restoreUninherited(this.configForm, policies, addresses);
      else replaceUninherited(this.configForm, policies, addresses);
    });
    // the addresses nobody entered start from what the server offers
    effect(() => {
      if (this.renewal()) return;
      const policies = this.urls.policies();
      if (policies) {
        offerUrlDefaults(this.configForm, policies);
      }
    });
    // A scope change must not turn a selected organization key into a deployment key.
    effect(() => {
      const control = this.form.controls.providerId;
      const rows = this.providers.hasValue() ? this.providers.value() : [];
      if (this.keyMode() !== 'uri') {
        control.reset();
      } else if (control.value) {
        control.setErrors(rows.some((p) => p.ID === control.value) ? null : { unavailable: true });
      }
    });
    // the key the mode names is the required one
    effect(() => {
      const mode = this.keyMode();
      const { keyUri, keyPem } = this.form.controls;
      keyUri.setValidators(mode === 'uri' ? [Validators.required, keyUriWithoutPin()] : []);
      keyPem.setValidators(mode === 'pem' ? [Validators.required, PRIVATE_KEY] : [PRIVATE_KEY]);
      keyUri.updateValueAndValidity();
      keyPem.updateValueAndValidity();
    });
  }

  protected async save(): Promise<void> {
    if (this.form.invalid || this.configForm.invalid) {
      this.form.markAllAsTouched();
      this.configForm.markAllAsTouched();
      return;
    }
    const v = this.form.getRawValue();
    const provider =
      v.keyMode === 'uri' && this.providers.hasValue()
        ? this.providers.value().find((p) => p.ID === v.providerId)
        : undefined;
    if (v.keyMode === 'uri' && v.providerId && !provider) {
      this.form.controls.providerId.setErrors({ unavailable: true });
      this.form.controls.providerId.markAsTouched();
      return;
    }
    const old = this.renewal();
    const request: PartialMessage<ImportIssuerRequest> = {
      ProjectID: v.projectId,
      Label: v.label.trim(),
      Type: v.type,
      Certificate: v.certificate.trim(),
      Intermediates: v.intermediates.trim(),
      Root: v.root.trim(),
      KeyProvider: provider?.Name ?? '',
      KeyURI: v.keyMode === 'uri' ? v.keyUri.trim() : '',
      KeyPem: v.keyMode === 'pem' ? v.keyPem.trim() : '',
      ...(old ? { ReplaceID: old.ID } : {}),
      ...(old && this.configForm.pristine && !this.uninherited().length
        ? {}
        : { Config: valuesToConfig(this.configForm.getRawValue()) }),
    };
    if (v.keyMode === 'uri') {
      const ceremony = await this.op.run(() =>
        this.ca.createCeremony({ ProjectID: v.projectId, IssuerImport: request }),
      );
      if (ceremony) {
        const link = ceremonyLink(ceremony);
        await this.router.navigate([...link.commands], {
          queryParams: { ...link.queryParams, ...setupReturn(this.router) },
        });
      }
      return;
    }
    const issuer = await this.op.run(() => this.ca.importIssuer(request));
    // the key material is sent once: it does not stay in the form
    this.form.controls.keyPem.setValue('');
    if (issuer) {
      if (issuer.SKID) {
        this.tenant.rememberIssuerLabels([[issuer.SKID, issuer.Label]]);
      }
      this.notify.info(`Issuer ${issuer.Label} imported`);
      await this.router.navigate(['/issuers', issuer.ID], {
        queryParams: setupReturn(this.router),
      });
    }
  }
}
