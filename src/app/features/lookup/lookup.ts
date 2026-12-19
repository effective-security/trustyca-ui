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
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule, ValidatorFn } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { CertificateStatus_Enum } from 'src/services/trustyca/protogen/pkix';
import { toUiError } from '../../core/api/errors';
import { CA_SERVICE, CIS_SERVICE } from '../../core/api/tokens';
import { AuthStore } from '../../core/auth/auth.store';
import { RequestError } from '../../shared/ca-state/request-error';
import { EmptyState } from '../../shared/empty-state/empty-state';
import { textControl } from '../../shared/forms/controls';
import { Icon } from '../../shared/icon/icon';
import { KvItem, KvList } from '../../shared/kv-list/kv-list';
import { PageHeading } from '../../shared/page-heading/page-heading';
import { PemViewer } from '../../shared/pem-viewer/pem-viewer';
import { EnumNamePipe, enumName } from '../../shared/pipes/enum-name.pipe';
import { formatFingerprint } from '../../shared/pipes/fingerprint.pipe';
import { expiresIn, formatTime } from '../../shared/pipes/time';
import { parseCertificatePem } from '../../shared/pki/x509';
import {
  StatusChip,
  certificateStatusTone,
  issuerStatusTone,
} from '../../shared/status-chip/status-chip';
import { decodedFacts } from '../certificates/certificate-details.model';
import { certificateStatus } from '../certificates/certificates.model';
import { certificateFileStem } from '../certificates/issue.model';
import {
  LOOKUP_KINDS,
  LookupKind,
  LookupProblems,
  lookupParams,
  lookupQuery,
  lookupRequest,
  lookupSubject,
} from './lookup.model';

/** The fields a lookup says its problems at */
const FIELDS = ['value', 'ikid'] as const;
type Field = (typeof FIELDS)[number];

/**
 * The lookup of the CIS (DESIGN.md section 8.6): the public view of a
 * certificate of any organization of the service, found by its issuer and
 * serial number, its SHA-256 thumbprint, its subject key or its ID, with
 * its status now, its issuer with the chain and the CRL, OCSP and CA
 * issuers addresses, and the current CRL of the issuer. The address of the
 * page names the lookup, so a result can be linked. The view has no
 * organization, project, profile, label or metadata: when the certificate
 * is one of the organization the page links to its record.
 */
@Component({
  selector: 'app-lookup',
  imports: [
    ReactiveFormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    RouterLink,
    EmptyState,
    EnumNamePipe,
    Icon,
    KvList,
    PageHeading,
    PemViewer,
    RequestError,
    StatusChip,
  ],
  templateUrl: './lookup.html',
  styleUrl: '../ca/ca-pages.scss',
  styles: `
    :host {
      display: grid;
      gap: 20px;
    }
    .lookup-form {
      display: grid;
      grid-template-columns: minmax(200px, 240px) minmax(0, 1fr) auto;
      gap: 8px 16px;
      align-items: start;
      padding: 20px 24px 24px;
    }
    .lookup-form .lookup-fields {
      display: grid;
      gap: 8px;
    }
    .lookup-form .find-button {
      margin-top: 8px;
    }
    .lookup-form input {
      font-family: var(--mono);
      font-size: 12px;
    }
    .find-button app-icon,
    .panel-tools app-icon {
      width: 15px;
      height: 15px;
      margin-right: 8px;
    }
    .result-chips {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      align-items: center;
    }
    .panel-body {
      padding: 0 24px 24px;
    }
    .panel-body.padded {
      padding-top: 20px;
    }
    .pem-list {
      display: grid;
      gap: 16px;
    }
    @media (max-width: 800px) {
      .lookup-form {
        grid-template-columns: 1fr;
      }
      .lookup-form .find-button {
        justify-self: end;
        margin-top: 0;
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Lookup {
  private readonly cis = inject(CIS_SERVICE);
  private readonly ca = inject(CA_SERVICE);
  private readonly session = inject(AuthStore);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  protected readonly kinds = LOOKUP_KINDS;
  /**
   * What a lookup said is wrong at a field, with the text it was said of:
   * a text is judged when it is asked for, so another one has no error yet
   */
  private readonly said: Partial<Record<Field, { of: string; problem: string }>> = {};
  private readonly problemAt =
    (field: Field): ValidatorFn =>
    (control) => {
      const said = this.said[field];
      return said && said.of === control.value ? { lookup: said.problem } : null;
    };
  protected readonly form = new FormGroup({
    kind: new FormControl<LookupKind>('serial', { nonNullable: true }),
    value: textControl('', [this.problemAt('value')]),
    ikid: textControl('', [this.problemAt('ikid')]),
  });
  protected readonly kind = toSignal(this.form.controls.kind.valueChanges, {
    initialValue: this.form.controls.kind.value,
  });
  protected readonly option = computed(
    () => LOOKUP_KINDS.find((k) => k.value === this.kind()) ?? LOOKUP_KINDS[0],
  );

  /** The lookup the address names */
  protected readonly asked = toSignal(this.route.queryParamMap.pipe(map(lookupQuery)), {
    initialValue: lookupQuery(this.route.snapshot.queryParamMap),
  });
  /** Its request; undefined while the address names none, or one the form refuses */
  private readonly request = computed(
    () => {
      const asked = this.asked();
      return asked ? lookupRequest(asked).request : undefined;
    },
    { equal: (a, b) => JSON.stringify(a) === JSON.stringify(b) },
  );
  protected readonly askedFor = computed(() => {
    const asked = this.asked();
    return asked ? lookupSubject(asked) : '';
  });

  protected readonly found = resource({
    params: () => this.request(),
    loader: async ({ params }) => (await this.cis.getCertificate(params)).Certificate,
  });
  protected readonly certificate = computed(() =>
    this.found.hasValue() ? this.found.value() : undefined,
  );
  protected readonly failure = computed(() => {
    const err = this.found.error();
    return err === undefined ? undefined : toUiError(err);
  });
  /** True when the CIS answered that it has no such certificate */
  protected readonly notFound = computed(
    () =>
      this.failure()?.kind === 'not-found' ||
      (this.found.status() === 'resolved' && !this.certificate()),
  );

  /** The status as the CIS answers it now, with the time and the reason of a revocation */
  protected readonly live = resource({
    params: () => {
      const id = this.certificate()?.ID;
      return id ? { id } : undefined;
    },
    loader: ({ params }) => this.cis.getCertificateStatus({ ID: params.id }),
  });
  private readonly liveStatus = computed(() =>
    this.live.hasValue() ? this.live.value() : undefined,
  );
  /** The status of the CIS, and until it answers what the view and the dates say */
  protected readonly status = computed(() => {
    const c = this.certificate();
    return this.liveStatus()?.Status || (c ? certificateStatus(c) : CertificateStatus_Enum.Unknown);
  });

  /**
   * The issuer as the CIS serves it, by the issuer key identifier of the
   * certificate: the chain and the addresses relying parties use
   */
  protected readonly issuer = resource({
    params: () => {
      const ikid = this.certificate()?.IKID;
      return ikid ? { ikid } : undefined;
    },
    loader: ({ params }) => this.cis.getIssuer({ IKID: params.ikid }),
  });
  protected readonly signer = computed(() =>
    this.issuer.hasValue() ? this.issuer.value() : undefined,
  );
  protected readonly issuerFailure = computed(() => {
    const err = this.issuer.error();
    return err === undefined ? undefined : toUiError(err);
  });

  /**
   * True when the certificate is one the caller reads in the organization:
   * the public view does not say whose it is, so the record is asked for,
   * and a refusal means only that there is no record to link to
   */
  private readonly owned = resource({
    params: () => {
      const id = this.certificate()?.ID;
      const orgId = this.session.orgId();
      return id && orgId && this.session.can('/pb.CA/GetCertificate') ? { id, orgId } : undefined;
    },
    loader: ({ params }) =>
      this.ca.getCertificate({ ID: params.id }).then(
        (res) => res.Certificate?.ID === params.id,
        () => false,
      ),
  });
  protected readonly inOrganization = computed(
    () => this.owned.hasValue() && this.owned.value() === true,
  );

  /** The key identifier of the issuer whose CRL was asked for */
  private readonly crlOf = signal('');
  protected readonly crl = resource({
    params: () => {
      const ikid = this.certificate()?.IKID;
      return ikid && ikid === this.crlOf() ? { ikid } : undefined;
    },
    loader: async ({ params }) => (await this.cis.getCRL({ IKID: params.ikid })).Crl,
  });
  protected readonly currentCrl = computed(() =>
    this.crl.hasValue() ? this.crl.value() : undefined,
  );
  protected readonly crlFailure = computed(() => {
    const err = this.crl.error();
    return err === undefined ? undefined : toUiError(err);
  });
  protected readonly crlAsked = computed(() => this.crl.status() !== 'idle');

  protected readonly facts = computed<KvItem[]>(() => {
    const c = this.certificate();
    if (!c) {
      return [];
    }
    const live = this.liveStatus();
    const revoked: KvItem[] =
      live?.Status === CertificateStatus_Enum.Revoked
        ? [
            { key: 'Revoked', value: formatTime(live.RevokedAt, 'long') },
            { key: 'Reason', value: enumName('ReasonCode', live.Reason) },
          ]
        : [];
    return [
      { key: 'Subject', value: c.Subject },
      { key: 'Issuer', value: c.Issuer },
      { key: 'Serial number', value: c.SerialNumber, mono: true },
      { key: 'Status', value: enumName('CertificateStatus', this.status()) },
      ...revoked,
      { key: 'Valid from', value: formatTime(c.NotBefore, 'long') },
      {
        key: 'Valid until',
        value: `${formatTime(c.NotAfter, 'long')} (${expiresIn(c.NotAfter)})`,
      },
      { key: 'SHA-256', value: formatFingerprint(c.Sha256), mono: true },
      { key: 'Subject key ID', value: formatFingerprint(c.SKID), mono: true },
      { key: 'Issuer key ID', value: formatFingerprint(c.IKID), mono: true },
      { key: 'Certificate ID', value: c.ID, mono: true },
    ];
  });

  /** What the console reads in the certificate itself, or why it could not */
  private readonly reading = computed(() => {
    const c = this.certificate();
    if (!c) {
      return undefined;
    }
    try {
      return { facts: decodedFacts(parseCertificatePem(c.Pem)), problem: '' };
    } catch (err) {
      return { facts: [], problem: err instanceof Error ? err.message : String(err) };
    }
  });
  protected readonly decoded = computed(() => this.reading()?.facts ?? []);
  protected readonly notRead = computed(() => this.reading()?.problem ?? '');

  protected readonly issuerFacts = computed<KvItem[]>(() => {
    const i = this.signer();
    if (!i) {
      return [];
    }
    const none = 'Not published';
    return [
      { key: 'Subject', value: i.Subject },
      { key: 'Type', value: enumName('AuthorityType', i.Type) },
      { key: 'Valid from', value: formatTime(i.NotBefore, 'long') },
      {
        key: 'Valid until',
        value: `${formatTime(i.NotAfter, 'long')} (${expiresIn(i.NotAfter)})`,
      },
      { key: 'Key ID', value: formatFingerprint(i.SKID), mono: true },
      { key: 'CRL', value: i.CrlURL, mono: true, empty: none },
      { key: 'OCSP', value: i.OcspURL, mono: true, empty: none },
      { key: 'CA issuers (AIA)', value: i.AiaURL, mono: true, empty: none },
    ];
  });

  protected readonly crlFacts = computed<KvItem[]>(() => {
    const crl = this.currentCrl();
    if (!crl) {
      return [];
    }
    return [
      { key: 'CRL number', value: crl.Number, mono: true },
      { key: 'Issued', value: formatTime(crl.ThisUpdate, 'long') },
      {
        key: 'Next update',
        value: `${formatTime(crl.NextUpdate, 'long')} (${expiresIn(crl.NextUpdate).replace(/^expire[sd]/, 'due')})`,
      },
    ];
  });

  protected readonly fileStem = computed(() => {
    const c = this.certificate();
    return c ? certificateFileStem(c) : 'certificate';
  });
  protected readonly statusTone = certificateStatusTone;
  protected readonly issuerTone = issuerStatusTone;

  constructor() {
    // what was wrong with one kind of value says nothing about another
    this.form.controls.kind.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.say(undefined));
    // the form says what the address names: a link, and Back, show their lookup
    effect(() => {
      const asked = this.asked();
      untracked(() => {
        if (asked) {
          this.form.setValue(asked);
          this.say(lookupRequest(asked).problems);
        }
      });
    });
  }

  /** Looks up what the form names: the address takes it, and the same lookup again asks again */
  protected find(): void {
    const query = this.form.getRawValue();
    const { request, problems } = lookupRequest(query);
    this.say(problems);
    if (!request) {
      return;
    }
    const params = lookupParams(query);
    const asked = this.asked();
    if (asked && JSON.stringify(lookupParams(asked)) === JSON.stringify(params)) {
      this.found.reload();
      return;
    }
    void this.router.navigate([], { relativeTo: this.route, queryParams: params });
  }

  protected getCrl(ikid: string): void {
    if (this.crlOf() === ikid) {
      this.crl.reload();
    } else {
      this.crlOf.set(ikid);
    }
  }

  /** Puts what is wrong at its field; the next change of the field clears it */
  private say(problems: LookupProblems | undefined): void {
    for (const field of FIELDS) {
      const control = this.form.controls[field];
      const problem = problems?.[field];
      this.said[field] = problem ? { of: control.value, problem } : undefined;
      control.updateValueAndValidity();
      if (problem) {
        control.markAsTouched();
      }
    }
  }
}
