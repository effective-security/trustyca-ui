import {
  ChangeDetectionStrategy,
  Injector,
  Component,
  computed,
  inject,
  resource,
  linkedSignal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { Ceremony, ExecuteCeremonyResponse } from 'src/services/trustyca/protogen/ca';
import {
  ApprovalDecision_Enum,
  CeremonyStatus_Enum,
  CeremonyType_Enum,
  IssuerStatus_Enum,
} from 'src/services/trustyca/protogen/pkix';
import { isCaUnavailable } from 'src/services/trustyca/rpc/errors';
import { toUiError } from '../../core/api/errors';
import { CA_SERVICE } from '../../core/api/tokens';
import { AuthStore } from '../../core/auth/auth.store';
import { CaUnavailable } from '../../shared/ca-state/ca-unavailable';
import { Operation } from '../../shared/ca-state/operation';
import { RequestError } from '../../shared/ca-state/request-error';
import { ConfirmOptions, ConfirmService } from '../../shared/confirm-dialog/confirm-dialog';
import { EmptyState } from '../../shared/empty-state/empty-state';
import { downloadText } from '../../shared/files/download';
import { Icon } from '../../shared/icon/icon';
import { KvItem, KvList } from '../../shared/kv-list/kv-list';
import { NotifyService } from '../../shared/notify/notify';
import { PemViewer } from '../../shared/pem-viewer/pem-viewer';
import { ExpiresInPipe, Rfc3339DatePipe } from '../../shared/pipes/date.pipes';
import { EnumNamePipe } from '../../shared/pipes/enum-name.pipe';
import { ScopeNamePipe } from '../../shared/pipes/scope-name.pipe';
import { groupDigest } from '../../shared/pki/digest';
import { StatusChip, ceremonyStatusTone } from '../../shared/status-chip/status-chip';
import {
  approvalsText,
  ceremonyActions,
  ceremonyOperation,
  ceremonyRecord,
  executorText,
  hasSignedCertificate,
  isExpired,
  isOpen,
  issuerResult,
  leavesKey,
  missingApprovals,
  previewItems,
  recordFileName,
  requestText,
  signedFileStem,
} from './ceremony.model';
import { Decision, DecisionDialog } from './decision-dialog';

/** What the execution of a ceremony does, for the confirmation before it runs */
const EXECUTION: Record<CeremonyType_Enum, readonly string[]> = {
  [CeremonyType_Enum.Unknown]: [],
  [CeremonyType_Enum.IssuerKey]: [
    'A key is made in the key provider. It cannot be moved to another provider later.',
    'A root signs its own certificate; an issuer without a parent here waits for its certificate with a signing request.',
  ],
  [CeremonyType_Enum.IssuerCertificate]: [
    'The issuer signs a CA certificate for the request. A signed certificate is taken back only by revoking it.',
  ],
  [CeremonyType_Enum.IssuerActivation]: [
    'The issuer takes the certificate and its chain and starts to sign.',
    'The CAs above it whose keys are in another tier are registered as upstream CAs of the organization.',
    'Their CRLs are not fetched: bring each one as a file and import it on the page of the upstream CA (Import CRL).',
  ],
  [CeremonyType_Enum.IssuerImport]: [
    'The issuer is registered with the key that exists in the provider and starts to sign.',
  ],
  [CeremonyType_Enum.IssuerDestruction]: [
    'The private key of the issuer is destroyed. This cannot be undone. A key provider that removes no keys keeps it: the audit event says so.',
    'No CRL and no OCSP response is produced any more for the certificates it issued.',
  ],
  [CeremonyType_Enum.PolicyChange]: [
    'The approval policy changes for every ceremony that is executed afterwards.',
  ],
};

/** What the execution of a destruction does when the key is left */
function keyLeft(c: Ceremony): readonly string[] {
  return [
    `${c.Preview?.KeyProvider || 'The key provider'} is not asked to remove the private key: a key it still has can sign until it is removed there.`,
    'The issuer cannot be used again. No CRL and no OCSP response is produced any more for the certificates it issued.',
  ];
}

/**
 * One ceremony (DESIGN.md section 8.10): the review of a key operation
 * before it runs. It shows what the server would do (the preview and the
 * digests two tiers compare), the approvals and the frozen request, and
 * offers the moves the status and the caller scope allow: approve or
 * reject, execute, cancel, and the record as a file. A signing step shows
 * the certificate, the chain and the root to carry back.
 */
@Component({
  selector: 'app-ceremony-details',
  imports: [
    MatButtonModule,
    MatProgressBarModule,
    RouterLink,
    CaUnavailable,
    EmptyState,
    EnumNamePipe,
    ExpiresInPipe,
    Icon,
    KvList,
    PemViewer,
    RequestError,
    Rfc3339DatePipe,
    ScopeNamePipe,
    StatusChip,
  ],
  templateUrl: './ceremony-details.html',
  styleUrls: ['../issuers/issuer-details.scss', './ceremony-details.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CeremonyDetails {
  private readonly ca = inject(CA_SERVICE);
  private readonly auth = inject(AuthStore);
  private readonly injector = inject(Injector);
  private readonly dialog = inject(MatDialog);
  private readonly confirm = inject(ConfirmService);
  private readonly notify = inject(NotifyService);
  private readonly route = inject(ActivatedRoute);
  protected readonly statusTone = ceremonyStatusTone;
  protected readonly approvals = approvalsText;
  protected readonly operation = ceremonyOperation;
  protected readonly group = groupDigest;
  protected readonly PENDING = CeremonyStatus_Enum.Pending;
  protected readonly APPROVED = CeremonyStatus_Enum.Approved;
  protected readonly FAILED = CeremonyStatus_Enum.Failed;
  protected readonly EXECUTED = CeremonyStatus_Enum.Executed;
  protected readonly DECISION_APPROVED = ApprovalDecision_Enum.Approved;

  private readonly routeId = toSignal(
    this.route.paramMap.pipe(map((params) => params.get('id') ?? '')),
    { initialValue: '' },
  );
  /** The project of the ceremony, which a member of the project alone has to name */
  private readonly routeProject = toSignal(
    this.route.queryParamMap.pipe(map((params) => params.get('project') ?? '')),
    { initialValue: '' },
  );

  private readonly identity = computed(() => {
    const id = this.routeId();
    const orgId = this.auth.orgId();
    return id && orgId ? { id, orgId, projectId: this.routeProject() } : undefined;
  });
  // A late failure or pending request belongs to the previous page too.
  protected readonly op = computed(() => {
    this.identity();
    return new Operation();
  });
  protected readonly loaded = resource({
    params: this.identity,
    loader: ({ params }) => this.ca.getCeremony({ ID: params.id, ProjectID: params.projectId }),
  });
  protected readonly ceremony = computed(() =>
    this.loaded.hasValue() ? this.loaded.value() : undefined,
  );
  protected readonly unavailable = computed(() => isCaUnavailable(this.loaded.error()));
  protected readonly notFound = computed(() => {
    const err = this.loaded.error();
    return err !== undefined && toUiError(err).kind === 'not-found';
  });
  /** The failure of the read, when it is not the CA being unreachable */
  protected readonly failure = computed(() => {
    const err = this.loaded.error();
    return err === undefined || this.unavailable() ? undefined : toUiError(err);
  });

  /** What the execution answered: the issuer, the signed certificate or the policy */
  protected readonly result = linkedSignal({
    source: this.identity,
    computation: (): ExecuteCeremonyResponse | undefined => undefined,
  });
  protected readonly preview = computed<KvItem[]>(() => {
    const c = this.ceremony();
    return c ? previewItems(c) : [];
  });
  protected readonly request = computed(() => {
    const c = this.ceremony();
    return c ? requestText(c) : '';
  });
  protected readonly replacement = resource({
    params: () => {
      const c = this.ceremony();
      return c?.Preview?.ReplaceID &&
        (c.Status === this.PENDING || c.Status === this.APPROVED || c.Status === this.FAILED)
        ? { id: c.Preview.ReplaceID, ceremony: c }
        : undefined;
    },
    loader: ({ params }) => this.ca.getIssuer({ ID: params.id }),
  });
  protected readonly stale = computed(
    () =>
      this.replacement.hasValue() && this.replacement.value().Status !== IssuerStatus_Enum.Active,
  );
  protected readonly actions = computed(() => {
    const c = this.ceremony();
    const me = this.auth.profile();
    const actions = c
      ? ceremonyActions(c, { id: me.ID, email: me.Email }, (method) => this.auth.can(method))
      : { approve: false, reject: false, cancel: false, execute: false };
    if (c?.Preview?.ReplaceID && (!this.replacement.hasValue() || this.stale())) {
      return { ...actions, approve: false, execute: false };
    }
    return actions;
  });
  /** Who executes the ceremony: an Owner for a change of the policy */
  protected readonly executor = computed(() => {
    const c = this.ceremony();
    return c ? executorText(c.Type) : '';
  });
  protected readonly missing = computed(() => {
    const c = this.ceremony();
    return c ? missingApprovals(c) : 0;
  });
  protected readonly waiting = computed(() => {
    const c = this.ceremony();
    return c !== undefined && isOpen(c);
  });
  /** The issuer the ceremony made or changed, once it ran */
  protected readonly issuerLink = computed(() => {
    const c = this.ceremony();
    return c ? issuerResult(c) : undefined;
  });
  /** True when the issuer of the result waits for its certificate: the request goes to its parent tier */
  protected readonly awaitsCertificate = computed(
    () => this.result()?.Issuer?.Status === IssuerStatus_Enum.Pending,
  );
  /** The certificate of a signing step, the chain and the root, to carry to the tier that asked */
  protected readonly signed = computed(() => this.result()?.IssuerCertificate);
  /** The name of its files: the CA that was signed, not the issuer that signed */
  protected readonly signedStem = computed(() => signedFileStem(this.signed()?.Certificate));
  /** True for a signing step that ran and whose certificate this page has not read yet */
  protected readonly canReadSigned = computed(() => {
    const c = this.ceremony();
    return (
      c !== undefined &&
      hasSignedCertificate(c) &&
      !this.signed() &&
      this.auth.can('/pb.CA/ExecuteCeremony')
    );
  });

  protected decide(decision: Decision): Promise<void> {
    return this.withCeremony(async (c) => {
      const identity = this.identity();
      if (decision === 'approve' && !(await this.replaceable(c))) return;
      const decided = await DecisionDialog.open(this.dialog, this.injector, c, decision);
      if (identity !== this.identity()) return;
      if (decided) {
        this.loaded.set(decided);
        this.notify.info(
          decision === 'approve' ? `Ceremony ${c.Label} approved` : `Ceremony ${c.Label} rejected`,
        );
      } else {
        // closed without a decision, perhaps after a refusal: someone else may have moved it
        this.loaded.reload();
      }
    });
  }

  protected cancel(): Promise<void> {
    return this.withCeremony(async (c) => {
      const identity = this.identity();
      const confirmed = await this.confirm.confirm({
        title: `Cancel ${c.Label}?`,
        message: 'The ceremony ends without running. Its approvals are kept in the record.',
        confirmLabel: 'Cancel ceremony',
        cancelLabel: 'Keep it',
        destructive: true,
      });
      if (!confirmed || identity !== this.identity()) {
        return;
      }
      const canceled = await this.op().run(() =>
        this.ca.cancelCeremony({ ID: c.ID, ProjectID: c.ProjectID }),
      );
      if (identity !== this.identity()) return;
      if (canceled) {
        this.loaded.set(canceled);
        this.notify.info(`Ceremony ${c.Label} canceled`);
      } else {
        this.loaded.reload();
      }
    });
  }

  /** ExecuteCeremony: the operation runs as it was approved; a failure leaves it to run again */
  protected execute(): Promise<void> {
    return this.withCeremony(async (c) => {
      const identity = this.identity();
      if (!(await this.confirm.confirm(this.executionPrompt(c))) || identity !== this.identity()) {
        return;
      }
      if (!(await this.replaceable(c))) return;
      const done = await this.run(c);
      if (identity !== this.identity()) return;
      if (done) {
        this.notify.info(`Ceremony ${c.Label} executed`);
      } else {
        // the server recorded the failure: the page shows it and offers to run again
        this.loaded.reload();
      }
    });
  }

  /**
   * Reads the certificate of a signing step that ran: the server answers
   * it again without signing a second time
   */
  protected readSigned(): Promise<void> {
    return this.withCeremony(async (c) => {
      await this.run(c);
    });
  }

  protected downloadRecord(): void {
    const c = this.ceremony();
    if (c) {
      downloadText(recordFileName(c), ceremonyRecord(c), 'application/json');
    }
  }

  private async run(c: Ceremony): Promise<boolean> {
    const identity = this.identity();
    const res = await this.op().run(() =>
      this.ca.executeCeremony({ ID: c.ID, ProjectID: c.ProjectID }),
    );
    if (!res || identity !== this.identity()) {
      return false;
    }
    this.result.set(res);
    if (res.Ceremony) {
      this.loaded.set(res.Ceremony);
    }
    return true;
  }

  /**
   * Reads the issuer to replace again before an approval or an execution is
   * sent: another ceremony may have archived it since the page read it. The
   * server checks once more when the ceremony runs.
   */
  private async replaceable(c: Ceremony): Promise<boolean> {
    const id = c.Preview?.ReplaceID;
    if (!id) return true;
    const identity = this.identity();
    const issuer = await this.ca.getIssuer({ ID: id }).catch(() => undefined);
    if (identity !== this.identity()) return false;
    if (issuer?.Status === IssuerStatus_Enum.Active) return true;
    // the page shows the issuer as it is now, or the failed read with its retry
    if (issuer) this.replacement.set(issuer);
    else this.replacement.reload();
    return false;
  }

  private executionPrompt(c: Ceremony): ConfirmOptions {
    const destruction = c.Type === CeremonyType_Enum.IssuerDestruction;
    return {
      title: `Execute ${c.Label}?`,
      message: `${ceremonyOperation(c)}, as it was approved.`,
      details: leavesKey(c) ? keyLeft(c) : (EXECUTION[c.Type] ?? []),
      typeToConfirm: destruction ? c.Preview?.IssuerLabel || c.Label : undefined,
      confirmLabel: 'Execute',
      destructive: destruction,
    };
  }

  private async withCeremony(fn: (c: Ceremony) => Promise<void>): Promise<void> {
    const c = this.ceremony();
    if (!c) {
      return;
    }
    if (isExpired(c)) {
      // it expired while the page was open: the server answers it as Expired
      this.notify.info(`Ceremony ${c.Label} has expired`);
      this.loaded.reload();
      return;
    }
    await fn(c);
  }
}
