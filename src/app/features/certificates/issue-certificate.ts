import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  resource,
  signal,
  untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormGroup, ReactiveFormsModule, ValidatorFn, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { Certificate } from 'src/services/trustyca/protogen/pkix';
import { isCaUnavailable } from 'src/services/trustyca/rpc/errors';
import { CA_SERVICE } from '../../core/api/tokens';
import { AuthStore } from '../../core/auth/auth.store';
import { TenantStore } from '../../core/tenant/tenant.store';
import { CaUnavailable } from '../../shared/ca-state/ca-unavailable';
import { Operation } from '../../shared/ca-state/operation';
import { RequestError } from '../../shared/ca-state/request-error';
import { downloadText } from '../../shared/files/download';
import { textControl } from '../../shared/forms/controls';
import { PemInput } from '../../shared/forms/pem-input';
import { maxBytes, pem } from '../../shared/forms/validators';
import { Icon } from '../../shared/icon/icon';
import { KvItem, KvList } from '../../shared/kv-list/kv-list';
import { PageHeading } from '../../shared/page-heading/page-heading';
import { PemViewer } from '../../shared/pem-viewer/pem-viewer';
import { formatFingerprint } from '../../shared/pipes/fingerprint.pipe';
import { expiresIn, formatTime } from '../../shared/pipes/time';
import { groupDigest, pemSha256 } from '../../shared/pki/digest';
import { loadIssuers } from '../issuers/issuer-list';
import { ANY_ISSUER, allowedFieldsText, loadProfiles } from '../profiles/profile.model';
import { certificateBundle } from './certificate-details.model';
import {
  MAX_CERTIFICATE_LABEL,
  buildSignRequest,
  certificateFileStem,
  dayProblem,
  firstDay,
  issueOptions,
  lastDay,
  parseMetadata,
} from './issue.model';

/** The PEM block of a PKCS #10 request */
const REQUEST_BLOCK = 'CERTIFICATE REQUEST';
/** The longest label of a certificate */
const MAX_LABEL = MAX_CERTIFICATE_LABEL;

/**
 * Issue certificate (DESIGN.md section 8.4): `SignCertificate` for the
 * request of a key that was made elsewhere. The page offers the end-entity
 * profiles the server resolves in the chosen project, with the issuer that
 * signs each; it takes the request pasted or from a file (PEM or DER) and
 * what the person may add: names, subject fields, a shorter validity, a
 * label and metadata. The answer is the certificate with its chain, to
 * copy and download. No key is made or kept here.
 */
@Component({
  selector: 'app-issue-certificate',
  imports: [
    ReactiveFormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
    RouterLink,
    CaUnavailable,
    Icon,
    KvList,
    PageHeading,
    PemInput,
    PemViewer,
    RequestError,
  ],
  templateUrl: './issue-certificate.html',
  styleUrl: '../ca/ca-pages.scss',
  styles: `
    :host {
      display: grid;
      gap: 20px;
    }
    .signer-line,
    .profile-facts {
      margin: 0 0 12px;
      font-size: 11px;
      color: var(--muted);
    }
    .signer-line strong {
      color: var(--ink);
      font-weight: 600;
    }
    .subject-override {
      margin: 4px 0 12px;
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 0 14px;
    }
    .subject-override summary {
      padding: 12px 0;
      font-size: 12px;
      cursor: pointer;
    }
    .subject-override p {
      margin: 0 0 12px;
      font-size: 11px;
      color: var(--muted);
    }
    .result-files {
      display: grid;
      gap: 16px;
    }
    .result-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }
    .result-actions app-icon {
      width: 15px;
      height: 15px;
      margin-right: 8px;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class IssueCertificate {
  private readonly ca = inject(CA_SERVICE);
  private readonly session = inject(AuthStore);
  private readonly query = inject(ActivatedRoute).snapshot.queryParamMap;
  protected readonly tenant = inject(TenantStore);
  protected readonly op = new Operation();
  protected readonly group = groupDigest;
  protected readonly block = REQUEST_BLOCK;
  protected readonly maxLabel = MAX_LABEL;
  protected readonly anyIssuer = ANY_ISSUER;
  protected readonly canIssue = computed(() => this.session.can('/pb.CA/SignCertificate'));

  /** The day of the form, within what the chosen profile gives; error `day` with the reason */
  private readonly withinProfile: ValidatorFn = (control) => {
    // the form runs it once while it is built, before the options exist
    const profile = untracked(() => this.option?.()?.profile);
    const problem = dayProblem(String(control.value ?? ''), profile);
    return problem ? { day: problem } : null;
  };
  /** Lines of key=value, each key once; error `metadata` with the reason */
  private readonly keyValues: ValidatorFn = (control) => {
    const { problem } = parseMetadata(String(control.value ?? ''));
    return problem ? { metadata: problem } : null;
  };

  protected readonly form = new FormGroup({
    // a link (the setup guide) may name the project, the profile and the issuer to start with
    projectId: textControl(this.query.get('project') ?? this.tenant.projectId()),
    profile: textControl(this.query.get('profile') ?? '', [Validators.required]),
    issuer: textControl(this.query.get('issuer') ?? ''),
    request: textControl('', [Validators.required, pem({ type: REQUEST_BLOCK })]),
    san: textControl(''),
    commonName: textControl(''),
    organisation: textControl(''),
    organisationalUnit: textControl(''),
    country: textControl('', [Validators.pattern(/^\s*[A-Za-z]{2}\s*$/)]),
    state: textControl(''),
    locality: textControl(''),
    notAfter: textControl('', [this.withinProfile]),
    label: textControl('', [maxBytes(MAX_LABEL)]),
    metadata: textControl('', [this.keyValues]),
  });
  private readonly value = toSignal(this.form.valueChanges, { initialValue: this.form.value });
  // each choice on its own: what follows from one is not worked out again when another field changes
  private readonly projectId = computed(() => this.value().projectId ?? '');
  private readonly profileLabel = computed(() => this.value().profile ?? '');
  private readonly issuerLabel = computed(() => this.value().issuer ?? '');
  private readonly requestText = computed(() => this.value().request ?? '');

  /** Every profile and issuer the caller reads in the org: the project of the form scopes them */
  protected readonly lists = resource({
    params: () => (this.canIssue() && this.session.orgId() ? this.session.orgId() : undefined),
    loader: async () => {
      const [profiles, issuers] = await Promise.all([
        loadProfiles(this.ca, { ProjectID: '' }),
        loadIssuers(this.ca),
      ]);
      return { profiles, issuers };
    },
  });
  protected readonly unavailable = computed(() => isCaUnavailable(this.lists.error()));

  /** The profiles SignCertificate resolves in the project of the form (issue.model.ts) */
  protected readonly options = computed(() => {
    if (!this.lists.hasValue()) {
      return [];
    }
    const { profiles, issuers } = this.lists.value();
    return issueOptions(profiles, issuers, this.projectId());
  });
  /** The chosen profile with its signers */
  protected readonly option = computed(() =>
    this.options().find((o) => !o.problem && o.profile.Label === this.profileLabel()),
  );
  /** The issuer that signs: the one of a bound profile, or the chosen one of a profile of any issuer */
  protected readonly signer = computed(() => {
    const option = this.option();
    if (!option) {
      return undefined;
    }
    return option.profile.IssuerLabel === ANY_ISSUER
      ? option.signers.find((i) => i.Label === this.issuerLabel())
      : option.signers[0];
  });
  /** What the profile gives, in a line */
  protected readonly facts = computed(() => {
    const p = this.option()?.profile;
    if (!p) {
      return '';
    }
    return [
      p.Expiry ? `Valid for ${p.Expiry}` : '',
      p.MinExpiry ? `at least ${p.MinExpiry}` : '',
      p.Usages.join(', '),
      `From the request: ${allowedFieldsText(p.AllowedFields).toLowerCase()}`,
    ]
      .filter(Boolean)
      .join(' · ');
  });
  /** The time the days of the form are counted from (countDays) */
  private readonly now = signal(Date.now());
  protected readonly firstDay = computed(() => firstDay(this.option()?.profile, this.now()));
  protected readonly lastDay = computed(() => {
    const p = this.option()?.profile;
    return p ? lastDay(p, this.now()) : '';
  });

  /** The SHA-256 of the pasted request, '' until it is one PEM block */
  protected readonly digest = signal('');
  /** The certificate the server signed: the page shows it in place of the form */
  protected readonly issued = signal<Certificate | undefined>(undefined);
  protected readonly issuedFacts = computed<KvItem[]>(() => {
    const c = this.issued();
    if (!c) {
      return [];
    }
    return [
      { key: 'Subject', value: c.Subject },
      { key: 'Issuer', value: c.Issuer },
      { key: 'Profile', value: c.Profile },
      { key: 'Project', value: this.tenant.scopeLabel(c.ProjectID) },
      { key: 'Label', value: c.Label, empty: 'None' },
      { key: 'Serial number', value: c.SerialNumber, mono: true },
      {
        key: 'Valid',
        value: `${formatTime(c.NotBefore)} to ${formatTime(c.NotAfter)} (${expiresIn(c.NotAfter)})`,
      },
      { key: 'SHA-256', value: formatFingerprint(c.Sha256), mono: true },
      { key: 'Subject key ID', value: formatFingerprint(c.SKID), mono: true },
    ];
  });
  protected readonly fileStem = computed(() => {
    const c = this.issued();
    return c ? certificateFileStem(c) : 'certificate';
  });

  constructor() {
    const { profile, issuer } = this.form.controls;
    // a profile the project does not offer is not sent; the only usable one is the one
    effect(() => {
      if (!this.lists.hasValue()) {
        return;
      }
      const usable = this.options().filter((o) => !o.problem);
      if (profile.value && !usable.some((o) => o.profile.Label === profile.value)) {
        profile.reset();
      }
      if (!profile.value && usable.length === 1) {
        profile.setValue(usable[0].profile.Label);
      }
    });
    // the issuer of a profile of any issuer is one of its signers; the only one is the one
    effect(() => {
      const option = this.option();
      const choice = option?.profile.IssuerLabel === ANY_ISSUER ? option.signers : [];
      if (issuer.value && !choice.some((i) => i.Label === issuer.value)) {
        issuer.reset();
      }
      if (!issuer.value && choice.length === 1) {
        issuer.setValue(choice[0].Label);
      }
    });
    // another profile gives another validity
    effect(() => {
      this.option();
      untracked(() => this.countDays());
    });
    effect((onCleanup) => {
      const text = this.requestText();
      let current = true;
      onCleanup(() => (current = false));
      void pemSha256(text).then((d) => current && this.digest.set(d));
    });
  }

  /** Counts the days the profile allows from now, for the picker and the day in it */
  protected countDays(): void {
    this.now.set(Date.now());
    this.form.controls.notAfter.updateValueAndValidity();
  }

  protected async issue(): Promise<void> {
    const option = this.option();
    // the days the profile allows move on while the page is open
    this.countDays();
    if (this.form.invalid || !option || !this.signer()) {
      this.form.markAllAsTouched();
      return;
    }
    const values = this.form.getRawValue();
    const res = await this.op.run(() =>
      this.ca.signCertificate(buildSignRequest(option.profile, values)),
    );
    if (res?.Certificate) {
      this.issued.set(res.Certificate);
    }
  }

  /** The certificate and its chain in one file, leaf first */
  protected downloadBundle(): void {
    const c = this.issued();
    if (c) {
      downloadText(`${this.fileStem()}.bundle.pem`, certificateBundle(c), 'application/x-pem-file');
    }
  }

  /** Back to the form for another request with the same project, profile and issuer */
  protected another(): void {
    const { projectId, profile, issuer } = this.form.getRawValue();
    this.form.reset({ projectId, profile, issuer });
    this.op.reset();
    this.issued.set(undefined);
  }
}
