import {
  ChangeDetectionStrategy,
  Component,
  Injector,
  computed,
  inject,
  resource,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormGroup, ReactiveFormsModule, ValidatorFn } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { RpcError } from '@protobuf-ts/runtime-rpc';
import { map } from 'rxjs';
import {
  Certificate,
  CertificateStatus_Enum,
  RevokedCertificate,
} from 'src/services/trustyca/protogen/pkix';
import { isCaUnavailable } from 'src/services/trustyca/rpc/errors';
import { toUiError } from '../../core/api/errors';
import { CA_SERVICE, CIS_SERVICE } from '../../core/api/tokens';
import { AuthStore } from '../../core/auth/auth.store';
import { TenantStore } from '../../core/tenant/tenant.store';
import { CaUnavailable } from '../../shared/ca-state/ca-unavailable';
import { Operation } from '../../shared/ca-state/operation';
import { RequestError } from '../../shared/ca-state/request-error';
import { EmptyState } from '../../shared/empty-state/empty-state';
import { downloadText } from '../../shared/files/download';
import { textControl } from '../../shared/forms/controls';
import { maxBytes } from '../../shared/forms/validators';
import { Icon } from '../../shared/icon/icon';
import { KvItem, KvList } from '../../shared/kv-list/kv-list';
import { NotifyService } from '../../shared/notify/notify';
import { PemViewer } from '../../shared/pem-viewer/pem-viewer';
import { EnumNamePipe, enumName } from '../../shared/pipes/enum-name.pipe';
import { formatFingerprint } from '../../shared/pipes/fingerprint.pipe';
import { ScopeNamePipe } from '../../shared/pipes/scope-name.pipe';
import { expiresIn, formatTime } from '../../shared/pipes/time';
import { X509Certificate, parseCertificatePem } from '../../shared/pki/x509';
import { StatusChip, certificateStatusTone } from '../../shared/status-chip/status-chip';
import {
  certificateBundle,
  decodedFacts,
  labelRequest,
  metadataEditable,
  metadataProblem,
  metadataText,
} from './certificate-details.model';
import { certificateStatus } from './certificates.model';
import { MAX_CERTIFICATE_LABEL, certificateFileStem } from './issue.model';
import { RevokeDialog } from './revoke-dialog';

/** What the console read in the PEM of a certificate, or why it could not */
type Reading =
  | { readonly parsed: X509Certificate; readonly problem?: undefined }
  | { readonly parsed?: undefined; readonly problem: string };

/**
 * One certificate (DESIGN.md section 8.4): what the server recorded about
 * it, its status as the CIS answers it now, the label and the metadata a
 * client gave it (`UpdateCertificateLabel` for who may), what the console
 * reads in the certificate itself, and the files. Revoke, for who may, for
 * a certificate that is not revoked yet.
 */
@Component({
  selector: 'app-certificate-details',
  imports: [
    MatButtonModule,
    MatFormFieldModule,
    MatInputModule,
    ReactiveFormsModule,
    RouterLink,
    CaUnavailable,
    EmptyState,
    EnumNamePipe,
    Icon,
    KvList,
    PemViewer,
    RequestError,
    ScopeNamePipe,
    StatusChip,
  ],
  templateUrl: './certificate-details.html',
  styleUrls: ['../ca/ca-pages.scss', '../issuers/issuer-details.scss'],
  styles: `
    .certificate-page {
      display: grid;
      gap: 20px;
    }
    .issuer-heading {
      margin-bottom: 4px;
    }
    .issued-by {
      margin: 8px 0 0;
      font-size: 12px;
      color: var(--muted);
    }
    .certificate-files {
      display: grid;
      gap: 16px;
    }
    .file-actions app-icon {
      width: 15px;
      height: 15px;
      margin-right: 8px;
    }
    .label-form {
      max-width: 720px;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CertificateDetails {
  private readonly ca = inject(CA_SERVICE);
  private readonly cis = inject(CIS_SERVICE);
  private readonly session = inject(AuthStore);
  private readonly tenant = inject(TenantStore);
  private readonly notify = inject(NotifyService);
  private readonly dialog = inject(MatDialog);
  private readonly injector = inject(Injector);
  private readonly id = toSignal(
    inject(ActivatedRoute).paramMap.pipe(map((params) => params.get('id') ?? '')),
    { initialValue: '' },
  );
  protected readonly op = new Operation();
  protected readonly maxLabel = MAX_CERTIFICATE_LABEL;

  protected readonly row = resource({
    params: () => {
      const id = this.id();
      const orgId = this.session.orgId();
      return id && orgId ? { id, orgId } : undefined;
    },
    loader: async ({ params }) => {
      const res = await this.ca.getCertificate({ ID: params.id });
      if (!res.Certificate) {
        throw new RpcError('certificate not found', 'NOT_FOUND');
      }
      return res.Certificate;
    },
  });
  protected readonly certificate = computed(() =>
    this.row.hasValue() ? this.row.value() : undefined,
  );
  protected readonly unavailable = computed(() => isCaUnavailable(this.row.error()));
  protected readonly failure = computed(() => {
    const err = this.row.error();
    return err === undefined ? undefined : toUiError(err);
  });

  /** The status as the CIS answers it now: with the time and the reason of a revocation */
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
  private readonly revocation = signal<RevokedCertificate | undefined>(undefined);
  /** The revocation this page made of its certificate, with the note: the CIS does not answer the note */
  private readonly made = computed(() => {
    const made = this.revocation();
    return made && made.Certificate?.ID === this.certificate()?.ID ? made : undefined;
  });
  /** The status of the CIS, and until it answers what the record and the dates say */
  protected readonly status = computed(() => {
    const c = this.certificate();
    // a revocation is not undone: an answer of the CIS from before it is not the status
    if (c?.Status === CertificateStatus_Enum.Revoked) {
      return CertificateStatus_Enum.Revoked;
    }
    const live = this.liveStatus()?.Status;
    if (live) {
      return live;
    }
    return c ? certificateStatus(c) : CertificateStatus_Enum.Unknown;
  });

  /** The issuer of the organization whose key signed the certificate, when it still has it */
  protected readonly issuer = resource({
    params: () => {
      const ikid = this.certificate()?.IKID;
      const orgId = this.session.orgId();
      return ikid && orgId ? { ikid, orgId } : undefined;
    },
    loader: async ({ params }) => {
      const res = await this.ca.listIssuers({ ProjectID: '', IKIDs: [params.ikid] });
      const found = res.Issuers.find((i) => i.SKID === params.ikid);
      if (found && params.orgId === this.session.orgId()) {
        this.tenant.rememberIssuerLabels([[found.SKID, found.Label]]);
      }
      return found;
    },
  });
  protected readonly signer = computed(() =>
    this.issuer.hasValue() ? this.issuer.value() : undefined,
  );

  protected readonly title = computed(() => {
    const c = this.certificate();
    return c ? c.Label || c.Subject || c.ID : '';
  });
  protected readonly facts = computed<KvItem[]>(() => {
    const c = this.certificate();
    if (!c) {
      return [];
    }
    const live = this.liveStatus();
    const made = this.made();
    // as the CIS answers it, and until it does as the revocation of this page was answered
    const revocation = live?.Status === CertificateStatus_Enum.Revoked ? live : made;
    const revoked: KvItem[] = revocation
      ? [
          { key: 'Revoked', value: formatTime(revocation.RevokedAt, 'long') },
          { key: 'Reason', value: enumName('ReasonCode', revocation.Reason) },
          ...(made?.ReasonText ? [{ key: 'Note', value: made.ReasonText }] : []),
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
      { key: 'Issued', value: formatTime(c.CreatedAt, 'long') },
      { key: 'Profile', value: c.Profile },
      { key: 'Project', value: this.tenant.scopeLabel(c.ProjectID) },
      { key: 'SHA-256', value: formatFingerprint(c.Sha256), mono: true },
      { key: 'Subject key ID', value: formatFingerprint(c.SKID), mono: true },
      { key: 'Issuer key ID', value: formatFingerprint(c.IKID), mono: true },
      ...(c.Locations.length > 0 ? [{ key: 'Published at', value: c.Locations.join(', ') }] : []),
    ];
  });

  /** The label and the metadata a client gave */
  protected readonly labelFacts = computed<KvItem[]>(() => {
    const c = this.certificate();
    if (!c) {
      return [];
    }
    return [
      { key: 'Label', value: c.Label, empty: 'None' },
      ...Object.keys(c.Metadata)
        .sort((a, b) => a.localeCompare(b))
        .map((key) => ({ key, value: c.Metadata[key], empty: 'Empty' })),
    ];
  });
  protected readonly canLabel = computed(() => this.session.can('/pb.CA/UpdateCertificateLabel'));
  protected readonly editing = signal(false);
  /** False for metadata the form cannot write as lines: it then changes the label alone */
  protected readonly metadataInForm = computed(() =>
    metadataEditable(this.certificate()?.Metadata ?? {}),
  );
  private readonly metadataValid: ValidatorFn = (control) => {
    const problem = this.metadataInForm()
      ? metadataProblem(String(control.value ?? ''), this.certificate()?.Metadata ?? {})
      : '';
    return problem ? { metadata: problem } : null;
  };
  protected readonly form = new FormGroup({
    label: textControl('', [maxBytes(MAX_CERTIFICATE_LABEL)]),
    metadata: textControl('', [this.metadataValid]),
  });

  /** What the console reads in the certificate itself */
  protected readonly reading = computed<Reading | undefined>(() => {
    const c = this.certificate();
    if (!c) {
      return undefined;
    }
    try {
      return { parsed: parseCertificatePem(c.Pem) };
    } catch (err) {
      return { problem: err instanceof Error ? err.message : String(err) };
    }
  });
  protected readonly decoded = computed(() => {
    const parsed = this.reading()?.parsed;
    return parsed ? decodedFacts(parsed) : [];
  });
  protected readonly fileStem = computed(() => {
    const c = this.certificate();
    return c ? certificateFileStem(c) : 'certificate';
  });
  protected readonly statusTone = certificateStatusTone;
  protected readonly canRevoke = computed(() => this.session.can('/pb.CA/RevokeCertificate'));
  protected readonly revoked = CertificateStatus_Enum.Revoked;

  protected reload(): void {
    this.row.reload();
  }

  protected edit(c: Certificate): void {
    this.form.reset({ label: c.Label, metadata: metadataText(c.Metadata) });
    this.op.reset();
    this.editing.set(true);
  }

  protected cancel(): void {
    this.editing.set(false);
  }

  protected async save(c: Certificate): Promise<void> {
    this.form.markAllAsTouched();
    if (this.form.invalid) {
      return;
    }
    const res = await this.op.run(() =>
      this.ca.updateCertificateLabel(labelRequest(c, this.form.getRawValue())),
    );
    if (res?.Certificate) {
      this.row.set(res.Certificate);
      this.editing.set(false);
      this.notify.info('Label and metadata saved');
    }
  }

  /**
   * Revokes after the dialog, which is the confirmation. The answer is the
   * certificate of the page. The CIS is asked again for the status either
   * way: a dialog left after the server said that the certificate is
   * revoked already shows it.
   */
  protected async revoke(c: Certificate): Promise<void> {
    const revocation = await RevokeDialog.open(this.dialog, this.injector, c);
    if (revocation?.Certificate) {
      this.revocation.set(revocation);
      this.row.set(revocation.Certificate);
      this.notify.info('Certificate revoked');
    }
    this.live.reload();
  }

  protected downloadBundle(c: Certificate): void {
    downloadText(`${this.fileStem()}.bundle.pem`, certificateBundle(c), 'application/x-pem-file');
  }
}
