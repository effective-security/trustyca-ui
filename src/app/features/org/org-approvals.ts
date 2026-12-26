import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  resource,
  signal,
} from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { Router, RouterLink } from '@angular/router';
import { isCaUnavailable } from 'src/services/trustyca/rpc/errors';
import { CA_SERVICE } from '../../core/api/tokens';
import { AuthStore } from '../../core/auth/auth.store';
import { TenantStore } from '../../core/tenant/tenant.store';
import { setupReturn } from '../../core/setup-navigation';
import { CaUnavailable } from '../../shared/ca-state/ca-unavailable';
import { Operation } from '../../shared/ca-state/operation';
import { RequestError } from '../../shared/ca-state/request-error';
import { textControl } from '../../shared/forms/controls';
import { maxBytes } from '../../shared/forms/validators';
import { Icon } from '../../shared/icon/icon';
import { KvItem, KvList } from '../../shared/kv-list/kv-list';
import { formatTime } from '../../shared/pipes/time';
import { ceremonyLink } from '../ceremonies/ceremony.model';
import {
  MAX_TTL_DAYS,
  MIN_TTL_DAYS,
  approvalsMeaning,
  buildPolicyCeremony,
  policyChanges,
  ttlDays,
  ttlText,
} from './approval-policy.model';

/** The most approvals the form offers; the server takes no more than the people who can approve */
const MAX_APPROVALS = 20;
/** The longest note of a ceremony */
const MAX_NOTE = 1024;

/**
 * The Approvals tab (DESIGN.md section 8.7): the approval policy of the
 * organization or of a project, read with GetPolicy, which says whether a
 * project has a policy of its own or inherits the one of the organization.
 * An Owner changes it; the console asks for the change as a ceremony, which
 * is under the policy in force, and opens it.
 */
@Component({
  selector: 'app-org-approvals',
  imports: [
    ReactiveFormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    RouterLink,
    CaUnavailable,
    Icon,
    KvList,
    RequestError,
  ],
  templateUrl: './org-approvals.html',
  styleUrl: './org.scss',
  styles: `
    .policy-scope {
      padding: 16px 24px 0;
      max-width: 320px;
    }
    .policy-form {
      display: grid;
      gap: 8px;
      padding: 8px 24px 24px;
      max-width: 560px;
    }
    .policy-note {
      margin: 0;
      padding: 0 24px 16px;
      font-size: 12px;
      line-height: 1.7;
      color: var(--muted);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OrgApprovals {
  private readonly ca = inject(CA_SERVICE);
  private readonly router = inject(Router);
  protected readonly session = inject(AuthStore);
  protected readonly tenant = inject(TenantStore);
  protected readonly op = new Operation();
  protected readonly minDays = MIN_TTL_DAYS;
  protected readonly maxDays = MAX_TTL_DAYS;
  protected readonly maxApprovals = MAX_APPROVALS;
  protected readonly maxNote = MAX_NOTE;

  /** The scope whose policy is shown: a project, or '' for the organization */
  protected readonly scope = signal(this.tenant.projectId());
  protected readonly editing = signal(false);
  /** True when the last attempt asked for the policy that is in force */
  protected readonly unchanged = signal(false);

  protected readonly policy = resource({
    params: () => (this.session.orgId() ? { projectId: this.scope() } : undefined),
    loader: ({ params }) => this.ca.getPolicy({ ProjectID: params.projectId }),
  });
  protected readonly current = computed(() =>
    this.policy.hasValue() ? this.policy.value() : undefined,
  );
  protected readonly unavailable = computed(() => isCaUnavailable(this.policy.error()));
  /** True when a project is shown and it has no policy of its own */
  protected readonly inherited = computed(() => {
    const p = this.current();
    return p !== undefined && this.scope() !== '' && p.ProjectID === '';
  });
  protected readonly items = computed<KvItem[]>(() => {
    const p = this.current();
    if (!p) {
      return [];
    }
    return [
      { key: 'Approvals', value: approvalsMeaning(p.Approvals) },
      { key: 'A ceremony waits', value: ttlText(p.CeremonyTTL) },
      {
        key: 'Set for',
        value: this.inherited()
          ? 'The organization: this project has no policy of its own'
          : this.scope()
            ? 'This project'
            : 'The organization, and the projects that set none',
      },
      { key: 'Set', value: formatTime(p.UpdatedAt), empty: 'Never: the default policy' },
    ];
  });
  /** A change is a ceremony of an Owner: both methods are needed */
  protected readonly canChange = computed(
    () => this.session.can('/pb.CA/SetPolicy') && this.session.can('/pb.CA/CreateCeremony'),
  );

  protected readonly form = new FormGroup({
    approvals: new FormControl(1, {
      nonNullable: true,
      validators: [
        Validators.required,
        Validators.min(1),
        Validators.max(MAX_APPROVALS),
        Validators.pattern(/^\d+$/),
      ],
    }),
    days: new FormControl(ttlDays(''), {
      nonNullable: true,
      validators: [Validators.required, Validators.min(MIN_TTL_DAYS), Validators.max(MAX_TTL_DAYS)],
    }),
    note: textControl('', [maxBytes(MAX_NOTE)]),
  });

  constructor() {
    // another scope is another policy: the form starts again from it
    effect(() => {
      this.scope();
      this.editing.set(false);
    });
  }

  protected edit(): void {
    const p = this.current();
    if (!p) {
      return;
    }
    this.form.reset({ approvals: p.Approvals, days: ttlDays(p.CeremonyTTL), note: '' });
    this.unchanged.set(false);
    this.op.reset();
    this.editing.set(true);
  }

  protected cancel(): void {
    this.editing.set(false);
  }

  /** Asks for the change as a ceremony of the scope, and opens it */
  protected async save(): Promise<void> {
    const p = this.current();
    if (!p || this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const values = {
      ...this.form.getRawValue(),
      originalTtl: this.form.controls.days.pristine ? p.CeremonyTTL : undefined,
    };
    // a project that inherits gets a policy of its own even with the same numbers
    const changes = this.inherited() || policyChanges(p, values);
    this.unchanged.set(!changes);
    if (!changes) {
      return;
    }
    const ceremony = await this.op.run(() =>
      this.ca.createCeremony(buildPolicyCeremony(this.scope(), values)),
    );
    if (ceremony) {
      const link = ceremonyLink(ceremony);
      await this.router.navigate([...link.commands], {
        queryParams: { ...link.queryParams, ...setupReturn(this.router) },
      });
    }
  }
}
