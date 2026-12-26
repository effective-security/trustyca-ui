import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  input,
  ElementRef,
  afterRenderEffect,
  computed,
  effect,
  inject,
  resource,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import {
  AbstractControl,
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  ValidationErrors,
  ValidatorFn,
  Validators,
} from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatRadioModule } from '@angular/material/radio';
import { MatSelectModule } from '@angular/material/select';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Issuer, AuthorityType_Enum, IssuerStatus_Enum } from 'src/services/trustyca/protogen/pkix';
import { CA_SERVICE } from '../../core/api/tokens';
import { AuthStore } from '../../core/auth/auth.store';
import { TenantStore } from '../../core/tenant/tenant.store';
import { setupReturn } from '../../core/setup-navigation';
import { FocusInvalid } from '../../shared/forms/focus-invalid';
import { Operation } from '../../shared/ca-state/operation';
import { RequestError } from '../../shared/ca-state/request-error';
import { Icon } from '../../shared/icon/icon';
import { KvItem, KvList } from '../../shared/kv-list/kv-list';
import { PageHeading } from '../../shared/page-heading/page-heading';
import { EnumNamePipe, enumName } from '../../shared/pipes/enum-name.pipe';
import { textControl } from '../../shared/forms/controls';
import { maxBytes } from '../../shared/forms/validators';
import { Stepper, StepperState } from '../../shared/stepper/stepper';
import { ceremonyLink } from '../ceremonies/ceremony.model';
import { ANY_ISSUER, caProfiles } from '../profiles/profile.model';
import { IssuerProfileActions } from './issuer-profile-actions';
import { IssuerProfileOptions } from './issuer-profile-options';
import { IssuerUrlOptions, provideIssuerUrlOptions } from './issuer-url-options';
import {
  offerUrlDefaults,
  replaceUninherited,
  restoreUninherited,
  uninheritedAddresses,
} from './issuer-urls.model';
import { IssuerConfigFormFields } from './issuer-config-form';
import { loadIssuers } from './issuer-list';
import {
  configToValues,
  describeConfig,
  issuerConfigForm,
  valuesToConfig,
} from './issuer-config.model';
import {
  DEFAULT_KEY,
  ISSUER_TYPES,
  KEY_ALGOS,
  KEY_SIZES,
  KeyAlgo,
  MAX_CEREMONY_NOTE,
  RegisterIssuerValues,
  SigningMode,
  buildIssuerKeyCeremony,
  hasSubject,
  keyLabel,
  keySpecLabel,
  parseLines,
  renewalKey,
  requestedSigning,
  signingModes,
  subjectText,
  validateRegistration,
} from './register-issuer.model';

/** The subject needs a common name or at least one name field; error `subject` */
const subjectRequired: ValidatorFn = (group: AbstractControl): ValidationErrors | null =>
  hasSubject(group.getRawValue()) ? null : { subject: true };

/**
 * The register issuer stepper (DESIGN.md section 8.1): scope and label,
 * type, subject and SAN, key and its provider, signing, configuration
 * (the parent's, then the public addresses the server offers), review. It
 * asks for a ceremony (CreateCeremony with the RegisterIssuer request) and
 * opens its page: the server checks the request as it would
 * run it, shows what it would make, and makes the key only when the
 * ceremony is executed. A link may choose the type and the signing
 * ('?type=Root', '?signing=external').
 */
@Component({
  providers: [IssuerProfileOptions, provideIssuerUrlOptions()],
  selector: 'app-register-issuer',
  imports: [
    FocusInvalid,
    ReactiveFormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatInputModule,
    MatProgressBarModule,
    MatRadioModule,
    MatSelectModule,
    RouterLink,
    EnumNamePipe,
    Icon,
    IssuerConfigFormFields,
    IssuerProfileActions,
    KvList,
    PageHeading,
    RequestError,
    Stepper,
  ],
  templateUrl: './register-issuer.html',
  styleUrl: './register-issuer.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RegisterIssuer implements OnInit {
  readonly renewal = input<Issuer>();
  ngOnInit(): void {
    const old = this.renewal();
    if (!old) return;
    this.configForm.reset(configToValues(old.Config));
    this.scopeForm.reset({ projectId: old.ProjectID, label: old.Label });
    this.typeForm.reset({ type: old.Type });
    this.scopeForm.disable();
    this.typeForm.disable();
    this.signingForm.patchValue({
      signing: old.Type === AuthorityType_Enum.Root ? 'self' : old.ParentID ? 'parent' : 'external',
      parentId: old.ParentID,
    });
    // The new key starts where the current one lives. A provider no longer offered, or
    // another one that has its name, is dropped.
    this.keyForm.patchValue({ keyProvider: old.KeyProvider });
    // It starts from the key of the current issuer, when the server makes such a key.
    const key = renewalKey(old);
    if (key) this.keyForm.patchValue({ keyAlgo: key.algo, keySize: key.size });
    this.stepper.selectedIndex.set(2);
  }

  private readonly ca = inject(CA_SERVICE);
  private readonly router = inject(Router);
  private readonly session = inject(AuthStore);
  private readonly query = inject(ActivatedRoute).snapshot.queryParamMap;
  protected readonly tenant = inject(TenantStore);
  protected readonly types = ISSUER_TYPES;
  protected readonly algos = KEY_ALGOS;
  protected readonly keyLabel = keyLabel;
  protected readonly maxNote = MAX_CEREMONY_NOTE;
  protected readonly op = new Operation();
  /** The type a link asked for, Issuing otherwise */
  private readonly initialType =
    ISSUER_TYPES.find((t) => AuthorityType_Enum[t.value] === this.query.get('type'))?.value ??
    AuthorityType_Enum.Issuing;

  protected readonly scopeForm = new FormGroup({
    projectId: textControl(this.tenant.projectId()),
    label: textControl('', [Validators.required, maxBytes(64), Validators.pattern(/^\S+$/)]),
  });
  protected readonly typeForm = new FormGroup({
    type: new FormControl<AuthorityType_Enum>(this.initialType, {
      nonNullable: true,
      validators: [Validators.min(1)],
    }),
  });
  protected readonly subjectForm = new FormGroup(
    {
      CommonName: textControl('', [Validators.maxLength(64)]),
      Organisation: textControl('', [Validators.maxLength(64)]),
      OrganisationalUnit: textControl('', [Validators.maxLength(64)]),
      Country: textControl('', [Validators.maxLength(2), Validators.pattern(/^[A-Za-z]{0,2}$/)]),
      State: textControl('', [Validators.maxLength(128)]),
      Locality: textControl('', [Validators.maxLength(128)]),
      SerialNumber: textControl('', [Validators.maxLength(64)]),
      san: textControl(''),
    },
    { validators: [subjectRequired] },
  );
  protected readonly keyForm = new FormGroup({
    keyAlgo: new FormControl<KeyAlgo>(DEFAULT_KEY.algo, { nonNullable: true }),
    keySize: new FormControl<number>(DEFAULT_KEY.size, { nonNullable: true }),
    keyProvider: textControl('', [Validators.maxLength(64)]),
  });
  protected readonly signingForm = new FormGroup({
    signing: new FormControl<SigningMode>(
      requestedSigning(this.query.get('signing'), this.initialType) ??
        signingModes(this.initialType)[0],
      { nonNullable: true },
    ),
    parentId: textControl(''),
    profile: textControl('', [Validators.maxLength(64)]),
  });
  protected readonly configForm = issuerConfigForm();
  /** What the approvers of the ceremony should know, asked on the review */
  protected readonly note = textControl('', [maxBytes(MAX_CEREMONY_NOTE)]);
  /** The steps of DESIGN.md section 8.1; the review has no form of its own */
  protected readonly stepper = new StepperState([
    { label: 'Scope and label', control: this.scopeForm },
    { label: 'Type', control: this.typeForm },
    { label: 'Subject', control: this.subjectForm },
    { label: 'Key', control: this.keyForm },
    { label: 'Signing', control: this.signingForm },
    { label: 'Configuration', control: this.configForm },
    { label: 'Review' },
  ]);
  protected readonly CONFIG_STEP = 5;
  protected readonly REVIEW_STEP = 6;

  protected readonly projectId = toSignal(this.scopeForm.controls.projectId.valueChanges, {
    initialValue: this.scopeForm.controls.projectId.value,
  });
  protected readonly type = toSignal(this.typeForm.controls.type.valueChanges, {
    initialValue: this.typeForm.controls.type.value,
  });
  protected readonly signing = toSignal(this.signingForm.controls.signing.valueChanges, {
    initialValue: this.signingForm.controls.signing.value,
  });
  protected readonly parentId = toSignal(this.signingForm.controls.parentId.valueChanges, {
    initialValue: '',
  });
  protected readonly keyAlgo = toSignal(this.keyForm.controls.keyAlgo.valueChanges, {
    initialValue: this.keyForm.controls.keyAlgo.value,
  });

  protected readonly modes = computed(() => signingModes(this.type()));
  protected readonly isRoot = computed(() => this.type() === AuthorityType_Enum.Root);
  protected readonly keySizes = computed(() => KEY_SIZES[this.keyAlgo()]);
  protected readonly typeLabel = computed(() => enumName('AuthorityType', this.type()));

  private readonly catalog = inject(IssuerProfileOptions);
  private readonly urls = inject(IssuerUrlOptions);
  protected readonly profiles = this.catalog.profiles;
  protected readonly anyIssuer = ANY_ISSUER;
  protected readonly profileOptions = computed(() => {
    const parent = this.selectedParent();
    if (!parent && this.signing() !== 'self') return [];
    return caProfiles(this.catalog.rows(), this.projectId(), parent);
  });
  protected readonly waitingForProfiles = computed(
    () => this.signing() !== 'external' && (!this.profiles.hasValue() || this.profiles.isLoading()),
  );

  /** The Active issuers of the org, for the parent selector */
  protected readonly parents = resource({
    params: () => this.session.orgId() || undefined,
    loader: () => loadIssuers(this.ca, IssuerStatus_Enum.Active),
  });
  /** The parents visible from the scope of the new issuer: org-wide, or of its project */
  protected readonly parentOptions = computed(() => {
    const rows = this.parents.hasValue() ? this.parents.value() : [];
    const projectId = this.projectId();
    return rows
      .filter((i) => i.ID !== this.renewal()?.ID && (!i.ProjectID || i.ProjectID === projectId))
      .sort((a, b) => a.Label.localeCompare(b.Label));
  });
  protected readonly selectedParent = computed(() =>
    this.signing() === 'parent'
      ? this.parentOptions().find((p) => p.ID === this.parentId())
      : undefined,
  );

  /**
   * The key providers the deployment offers an issuer of the type in the
   * scope; when the server names none, its default is the only choice
   */
  protected readonly providers = resource({
    params: () =>
      this.session.orgId() ? { projectId: this.projectId(), type: this.type() } : undefined,
    loader: async ({ params }) =>
      (await this.ca.getKeyProviders({ ProjectID: params.projectId, Type: params.type })).Providers,
  });
  protected readonly providerOptions = computed(() =>
    this.providers.hasValue() ? this.providers.value() : [],
  );

  /** True when the person keeps the addresses of the current issuer that the server does not copy */
  readonly keepAddresses = input(false);
  /** The addresses of the issuer a renewal replaces that the new one has to name */
  protected readonly uninherited = computed(() => {
    const old = this.renewal();
    return old ? uninheritedAddresses(old) : [];
  });
  /** The ones the form refuses: none once the person keeps them */
  private readonly refused = computed(() => (this.keepAddresses() ? [] : this.uninherited()));
  /** The key of the current issuer in words, and whether the new key can start from it */
  protected readonly currentKey = computed(() => {
    const old = this.renewal();
    return old?.KeySpec
      ? { label: keySpecLabel(old.KeySpec), offered: renewalKey(old) !== undefined }
      : undefined;
  });

  /** The values under review, collected when the last step opens */
  protected readonly review = signal<RegisterIssuerValues | undefined>(undefined);
  protected readonly problems = computed(() => {
    const v = this.review();
    return v ? validateRegistration(v) : [];
  });
  protected readonly summary = computed<KvItem[]>(() => {
    const v = this.review();
    return v ? this.describe(v) : [];
  });
  protected readonly configSummary = computed<KvItem[]>(() => {
    const v = this.review();
    return v ? describeConfig(valuesToConfig(v.config)) : [];
  });

  private readonly stepTitle = viewChild.required<ElementRef<HTMLElement>>('stepTitle');

  constructor() {
    // Each step replaces the previous form. Start at its heading on Next,
    // Back and rail selection, without moving focus on initial navigation.
    let initial = true;
    afterRenderEffect(() => {
      const title = this.stepTitle().nativeElement;
      if (!initial) title.focus();
      initial = false;
    });

    // a Root signs itself; the others are signed by a parent
    effect(() => {
      const modes = this.modes();
      const current = untracked(this.signing);
      if (!modes.includes(current)) {
        this.signingForm.controls.signing.setValue(modes[0]);
      }
    });
    // the size follows the algorithm
    effect(() => {
      const sizes = this.keySizes();
      const size = untracked(() => this.keyForm.controls.keySize.value);
      if (!sizes.includes(size)) {
        this.keyForm.controls.keySize.setValue(sizes[0]);
      }
    });
    this.urls.attach(this.configForm, undefined, this.refused);
    // an address the new issuer does not take gives way to the one the server offers,
    // unless the person keeps the addresses of the current issuer
    effect(() => {
      const policies = this.urls.policies();
      const addresses = this.uninherited();
      if (!policies || !addresses.length) return;
      if (this.keepAddresses()) restoreUninherited(this.configForm, policies, addresses);
      else replaceUninherited(this.configForm, policies, addresses);
      // the choice can change on Review: what is shown there is what the request sends
      untracked(() => {
        if (this.review()) this.review.set(this.collect());
      });
    });
    // a renewal starts from the profile that signed the current certificate, while it is eligible
    effect(() => {
      const wanted = this.renewal()?.CAProfile;
      const control = this.signingForm.controls.profile;
      const eligible = this.profileOptions().some((p) => p.Label === wanted);
      if (wanted && eligible && control.pristine && !control.value) {
        control.setValue(wanted);
      }
    });
    // until the user touches it, the configuration is the parent's, with what
    // the server offers for an address the parent has not
    effect(() => {
      const parent = this.selectedParent();
      if (this.renewal()) return;
      const policies = this.urls.policies();
      if (!this.configForm.dirty) {
        this.configForm.reset(configToValues(parent?.Config));
        if (policies) {
          offerUrlDefaults(this.configForm, policies);
        }
      }
    });
    // the signing mode decides which of the parent and the profile are required
    effect(() => {
      const mode = this.signing();
      const c = this.signingForm.controls;
      c.parentId.setValidators(mode === 'parent' ? [Validators.required] : []);
      c.profile.setValidators(
        mode === 'external'
          ? [Validators.maxLength(64)]
          : [Validators.required, Validators.maxLength(64)],
      );
      c.parentId.updateValueAndValidity();
      c.profile.updateValueAndValidity();
    });
    // A change of signer, scope or profile definition can invalidate a choice.
    effect(() => {
      const options = this.profileOptions();
      const control = this.signingForm.controls.profile;
      if (control.value && !options.some((p) => p.Label === control.value)) control.reset();
    });
    // a provider that does not take the type or the scope is no longer offered
    effect(() => {
      if (!this.providers.hasValue()) {
        return;
      }
      const control = this.keyForm.controls.keyProvider;
      const offered = this.providers.value().find((p) => p.Name === control.value);
      const old = this.renewal();
      // the name a renewal starts with must still be the provider of the current issuer
      const other = old !== undefined && control.pristine && offered?.ID !== old.KeyProviderID;
      if (control.value && (!offered || other)) {
        control.setValue('');
      }
    });
    // a parent outside the scope is no longer offered
    effect(() => {
      const options = this.parentOptions();
      const id = untracked(this.parentId);
      if (id && this.parents.hasValue() && !options.some((p) => p.ID === id)) {
        this.signingForm.controls.parentId.setValue('');
      }
    });
  }

  /** Opens the next step when the current form allows; the review collects the values */
  protected next(): void {
    if (this.stepper.selectedIndex() === 3 && !this.providers.hasValue()) return;
    if (this.stepper.selectedIndex() === 4 && this.waitingForProfiles()) return;
    if (this.stepper.next() && this.stepper.selectedIndex() === this.REVIEW_STEP) {
      this.review.set(this.collect());
    }
  }

  protected back(): void {
    this.stepper.previous();
  }

  /** Fills the configuration from the parent again */
  protected copyParentConfig(): void {
    const parent = this.selectedParent();
    if (parent) {
      this.configForm.reset(configToValues(parent.Config));
    }
  }

  /**
   * Asks for the ceremony of the registration and opens it: the server
   * refuses here what it would refuse when it runs (a label in use, a
   * profile the parent does not allow), and nothing is made yet
   */
  protected async register(noteInput: HTMLTextAreaElement): Promise<void> {
    const values = this.collect();
    this.review.set(values);
    if (this.configForm.invalid) {
      // the addresses the server accepts arrived after the step was passed: show what it refuses
      this.configForm.markAllAsTouched();
      this.stepper.selectedIndex.set(this.CONFIG_STEP);
      return;
    }
    if (
      !this.providers.hasValue() ||
      validateRegistration(values).length > 0 ||
      this.note.invalid
    ) {
      this.note.markAsTouched();
      if (this.note.invalid) noteInput.focus();
      return;
    }
    const ceremony = await this.op.run(() =>
      this.ca.createCeremony(buildIssuerKeyCeremony(values)),
    );
    if (ceremony) {
      const link = ceremonyLink(ceremony);
      await this.router.navigate([...link.commands], {
        queryParams: { ...link.queryParams, ...setupReturn(this.router) },
      });
    }
  }

  private collect(): RegisterIssuerValues {
    const old = this.renewal();
    const scope = this.scopeForm.getRawValue();
    const subject = this.subjectForm.getRawValue();
    const key = this.keyForm.getRawValue();
    const signing = this.signingForm.getRawValue();
    return {
      renewal: old
        ? { id: old.ID, inherit: this.configForm.pristine && !this.uninherited().length }
        : undefined,
      projectId: scope.projectId,
      label: scope.label,
      type: this.typeForm.controls.type.value,
      subject: {
        CommonName: subject.CommonName,
        Organisation: subject.Organisation,
        OrganisationalUnit: subject.OrganisationalUnit,
        Country: subject.Country.toUpperCase(),
        State: subject.State,
        Locality: subject.Locality,
        SerialNumber: subject.SerialNumber,
      },
      san: subject.san,
      keyAlgo: key.keyAlgo,
      keySize: key.keySize,
      keyProvider: key.keyProvider,
      signing: signing.signing,
      parentId: signing.parentId,
      profile: signing.profile,
      config: this.configForm.getRawValue(),
      note: this.note.value,
    };
  }

  private describe(v: RegisterIssuerValues): KvItem[] {
    const parent = this.parentOptions().find((p) => p.ID === v.parentId);
    const signing = {
      self: `Self-signed with the CA profile ${v.profile || '?'}`,
      parent: `Signed by ${parent?.Label || v.parentId || '?'} with the CA profile ${v.profile || '?'}`,
      external: 'In another tier: the issuer waits for its certificate with a signing request',
    }[v.signing];
    return [
      ...(v.renewal
        ? [
            { key: 'Archive on activation', value: v.renewal.id },
            {
              key: 'Settings',
              value: v.renewal.inherit
                ? 'Inherit from the Active issuer'
                : 'Use the edited settings',
            },
          ]
        : []),
      { key: 'Scope', value: this.tenant.scopeLabel(v.projectId) },
      { key: 'Label', value: v.label, mono: true },
      { key: 'Type', value: enumName('AuthorityType', v.type) },
      { key: 'Subject', value: subjectText(v.subject), mono: true },
      { key: 'Subject alternative names', value: parseLines(v.san).join(', '), empty: 'None' },
      { key: 'Key', value: keyLabel(v.keyAlgo, v.keySize) },
      { key: 'Key provider', value: v.keyProvider, empty: 'Default of the server' },
      { key: 'Signing', value: signing },
    ];
  }
}
