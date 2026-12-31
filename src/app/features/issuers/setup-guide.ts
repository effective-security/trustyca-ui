import { ChangeDetectionStrategy, Component, computed, inject, resource } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import { CeremonyStatus_Enum } from 'src/services/trustyca/protogen/pkix';
import { isCaUnavailable } from 'src/services/trustyca/rpc/errors';
import { ItemStatus_Enum } from 'src/services/trustyca/protogen/types';
import { INITIAL_CURSOR, loadAllPages } from '../../core/api/paged-resource';
import { CA_SERVICE } from '../../core/api/tokens';
import { AuthStore } from '../../core/auth/auth.store';
import { TenantStore } from '../../core/tenant/tenant.store';
import { SETUP_RETURN } from '../../core/setup-navigation';
import { CaUnavailable } from '../../shared/ca-state/ca-unavailable';
import { RequestError } from '../../shared/ca-state/request-error';
import { Icon } from '../../shared/icon/icon';
import { PageHeading } from '../../shared/page-heading/page-heading';
import { StatusChip, StatusTone } from '../../shared/status-chip/status-chip';
import { loadProfiles } from '../profiles/profile.model';
import { loadIssuers } from './issuer-list';
import { SetupAction, SetupStep, StepState, setupComplete, setupSteps } from './setup.model';

/** Page size for each waiting status */
const CEREMONY_LIMIT = 100;
/**
 * How many of the newest certificate records the guide reads to find what
 * was issued: one page, since the first certificate of a tier is among the
 * first records it has
 */
const RECORD_LIMIT = 50;
/** The statuses of a ceremony that waits: the server lists only those that have not expired */
const WAITING: readonly CeremonyStatus_Enum[] = [
  CeremonyStatus_Enum.Pending,
  CeremonyStatus_Enum.Approved,
  CeremonyStatus_Enum.Failed,
];

const STATE_LABELS: Record<StepState, string> = {
  done: 'Done',
  current: 'Next',
  waiting: 'Waiting',
  todo: 'To do',
};
const STATE_TONES: Record<StepState, StatusTone> = {
  done: 'active',
  current: 'pending',
  waiting: 'pending',
  todo: 'neutral',
};

/**
 * The setup guide (DESIGN.md section 8.9): the steps from a new
 * organization to its first certificate, each with where it stands and
 * the links that do it. It reads the issuers, the ceremonies that wait, the
 * profiles, the approval policy, the newest certificate records and the
 * counts of the organization, and stores nothing: a step done with the CLI
 * or by another member shows as done. What the caller cannot read is left
 * out, and the step says less. The last step is decided by what the records
 * are, not by how many the summary counts, and the guide verifies no chain.
 */
@Component({
  selector: 'app-setup-guide',
  imports: [
    MatButtonModule,
    RouterLink,
    CaUnavailable,
    Icon,
    PageHeading,
    RequestError,
    StatusChip,
  ],
  templateUrl: './setup-guide.html',
  styleUrl: '../ca/ca-pages.scss',
  styles: `
    .setup-steps {
      list-style: none;
      margin: 0;
      padding: 0;
      counter-reset: step;
    }
    .setup-step {
      display: grid;
      grid-template-columns: 32px minmax(0, 1fr);
      gap: 4px 16px;
      padding: 20px 24px;
      counter-increment: step;
    }
    .setup-step + .setup-step {
      border-top: 1px solid var(--border);
    }
    .step-number {
      display: inline-grid;
      place-items: center;
      width: 28px;
      height: 28px;
      border: 1px solid var(--border);
      border-radius: 50%;
      font-size: 12px;
      font-weight: 600;
      color: var(--muted);
      background: #fcfdfb;
    }
    .step-number::before {
      content: counter(step);
    }
    .state-done .step-number {
      border-color: #cfe3d2;
      background: #eef6ef;
      color: #2f6b3c;
    }
    .state-current .step-number,
    .state-waiting .step-number {
      border-color: #ecdcb4;
      background: #fbf5e6;
      color: #7a5a16;
    }
    .step-heading {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px 12px;
    }
    .step-heading h3 {
      margin: 0;
      font-size: 14px;
      font-weight: 600;
    }
    .step-optional {
      font-size: 11px;
      color: var(--muted);
    }
    .step-body {
      grid-column: 2;
    }
    .step-summary {
      margin: 6px 0 0;
      font-size: 13px;
      line-height: 1.6;
    }
    .step-notes {
      margin: 8px 0 0;
      padding-left: 18px;
      font-size: 12px;
      line-height: 1.7;
      color: var(--muted);
    }
    .step-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin-top: 12px;
    }
    .step-actions a {
      font-size: 11px;
    }
    .setup-done {
      margin: 0;
      padding: 16px 24px;
      border-bottom: 1px solid var(--border);
      font-size: 12px;
      color: #2f6b3c;
      background: #eef6ef;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SetupGuide {
  private readonly ca = inject(CA_SERVICE);
  private readonly session = inject(AuthStore);
  protected readonly tenant = inject(TenantStore);
  protected readonly stateLabels = STATE_LABELS;
  protected readonly stateTones = STATE_TONES;

  /** What the guide reads of the CA, in one round; a read the caller scope denies is left out */
  protected readonly state = resource({
    params: () =>
      this.session.orgId()
        ? { orgId: this.session.orgId(), ProjectID: this.tenant.projectId() }
        : undefined,
    loader: async ({ params: { ProjectID } }) => {
      const [issuers, profiles, ceremonies, policy, summary, records] = await Promise.all([
        loadIssuers(this.ca),
        loadProfiles(this.ca, { ProjectID: '' }),
        // by status, so that the ones that wait are found however many have ended since
        this.session.canListCeremonies()
          ? Promise.all(
              WAITING.map((Status) =>
                loadAllPages(async (Cursor) => {
                  const page = await this.ca.listCeremonies({
                    ProjectID,
                    Status,
                    Limit: CEREMONY_LIMIT,
                    Cursor,
                  });
                  return { items: page.Ceremonies, next: page.NextPage?.Cursor ?? '' };
                }),
              ),
            )
          : [],
        this.session.can('/pb.CA/GetPolicy') ? this.ca.getPolicy({ ProjectID }) : undefined,
        this.session.can('/pb.CA/GetSummary') ? this.ca.getSummary({ ProjectID }) : undefined,
        // newest first: a certificate of a CA below and an end-entity one are both records
        this.session.can('/pb.CA/ListCertificates')
          ? this.ca.listCertificates({ ProjectID, Limit: RECORD_LIMIT, Cursor: INITIAL_CURSOR })
          : undefined,
      ]);
      return {
        projectId: ProjectID,
        issuers,
        profiles,
        ceremonies: ceremonies.flat(),
        approvals: policy?.Approvals ?? 0,
        certificates: (summary?.Certificates ?? []).reduce((sum, c) => sum + c.Count, 0),
        issued: records?.Certificates,
        issuedMore: !!records?.NextPage?.Cursor,
      };
    },
  });
  protected readonly unavailable = computed(() => isCaUnavailable(this.state.error()));

  protected readonly steps = computed<SetupStep[]>(() => {
    if (!this.state.hasValue()) {
      return [];
    }
    const org = this.session.org();
    const projects = this.tenant.projects.hasValue() ? this.tenant.projects.value() : [];
    return setupSteps({
      ...this.state.value(),
      orgName: org ? org.Name || org.Alias : '',
      scopeName: (projectId) => this.tenant.scopeLabel(projectId),
      projects: projects.filter((p) => p.Status !== ItemStatus_Enum.Inactive).length,
    });
  });
  protected readonly complete = computed(
    () => this.steps().length > 0 && setupComplete(this.steps()),
  );

  /** The links of a step the caller may follow */
  protected actions(step: SetupStep): SetupAction[] {
    return step.actions
      .filter((a) => (a.requires ?? []).every((m) => this.session.can(m)))
      .map((a) => ({ ...a, queryParams: { ...a.queryParams, ...SETUP_RETURN } }));
  }
}
