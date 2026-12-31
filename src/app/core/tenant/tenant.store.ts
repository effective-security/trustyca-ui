import { Injectable, computed, effect, inject, resource, signal, untracked } from '@angular/core';
import { Project, RoleSource_Enum } from 'src/services/trustyca/protogen/orgs';
import type { CertProfile } from 'src/services/trustyca/protogen/pkix';
import { ItemStatus_Enum } from 'src/services/trustyca/protogen/types';
import { loadAllPages } from '../api/paged-resource';
import { APP_USER, ORGS_SERVICE } from '../api/tokens';
import { AuthStore } from '../auth/auth.store';

/** The page size of ListProjects; the store follows the cursors to the end */
export const PROJECT_PAGE_SIZE = 200;

/**
 * The label of an empty ProjectID: the resource belongs to the organization
 * itself. No project reads like it, since a project is shown with its ID.
 */
export const ORGANIZATION_SCOPE = 'Organization';
/** The label of an empty project selection */
export const ALL_PROJECTS = 'All projects';

/**
 * How a project is shown wherever a scope is chosen or read: its name with its
 * ID, `Default (123412341)`, so a name of one word is told apart from the
 * organization and from a project with a like name. A project the list does not
 * hold has its ID alone.
 */
export function projectLabel(project: Pick<Project, 'ID' | 'Name' | 'Alias'>): string {
  const name = project.Name || project.Alias;
  return name && name !== project.ID ? `${name} (${project.ID})` : project.ID;
}

/**
 * What every page of the org needs and what is costly to re-fetch: the
 * projects, the project selection (persisted per org in AppUser) and the
 * issuer labels and profile IDs, which the CA pages collect. Everything
 * follows the org of the session: a switch starts from nothing.
 */
@Injectable({ providedIn: 'root' })
export class TenantStore {
  private readonly auth = inject(AuthStore);
  private readonly orgs = inject(ORGS_SERVICE);
  private readonly user = inject(APP_USER);
  private readonly labels = signal<ReadonlyMap<string, string>>(new Map());
  // A label lookup covers every visible scope. Keep only the IDs, never
  // the profile definitions that a signing decision would need to reread.
  private readonly profileIds = signal<ReadonlyMap<string, ReadonlyMap<string, string>>>(new Map());

  /** Every project of the org, loaded once per org; invalidateProjects() after a change */
  readonly projects = resource({
    params: () => this.auth.orgId() || undefined,
    loader: () => this.loadProjects(),
  });

  /** The selected project of the org, '' for all projects */
  readonly projectId = this.auth.projectId;

  /**
   * True when the caller holds a role in the org itself and may look at
   * every project; a member with project grants only picks among them. An
   * unloaded scope counts as org-wide until it answers.
   */
  readonly hasOrgWideRole = computed(() => {
    const scope = this.auth.callerScope();
    return !scope || scope.RoleSource !== RoleSource_Enum.Project;
  });

  /** The IDs of the projects the caller holds a role in, sorted */
  readonly grantedProjectIds = computed(() =>
    Object.keys(this.auth.callerScope()?.ProjectRoles ?? {}).sort(),
  );

  private readonly projectList = computed(() =>
    this.projects.hasValue() ? this.projects.value() : [],
  );
  private readonly byId = computed(() => new Map(this.projectList().map((p) => [p.ID, p])));

  /**
   * The projects the selector offers: the active ones of the org, or the
   * granted ones for a member with project grants only (by ID when the
   * list does not hold them)
   */
  readonly selectableProjects = computed(() => {
    if (this.hasOrgWideRole()) {
      return this.projectList().filter((p) => p.Status !== ItemStatus_Enum.Inactive);
    }
    const byId = this.byId();
    return this.grantedProjectIds().map(
      (id) => byId.get(id) ?? Project.create({ ID: id, Name: id, Alias: id }),
    );
  });

  /** The selected project, when the list knows it */
  readonly selectedProject = computed(() => this.byId().get(this.projectId()));

  /** The selection as the toolbar shows it */
  readonly selectionLabel = computed(() => {
    const id = this.projectId();
    return id ? this.projectName(id) : ALL_PROJECTS;
  });

  /** The issuer labels the CA pages collected in this org, by the SKID of the issuer (the IKID its certificates carry) */
  readonly issuerLabels = this.labels.asReadonly();

  constructor() {
    // Projects reload by themselves, keyed by the org.
    effect(() => {
      this.auth.orgId();
      untracked(() => this.clearReferences());
    });
    // a member with project grants only works in one of them
    effect(() => {
      if (this.hasOrgWideRole()) {
        return;
      }
      const granted = this.grantedProjectIds();
      if (granted.length > 0 && !granted.includes(this.projectId())) {
        untracked(() => this.selectProject(granted[0]));
      }
    });
  }

  /** Selects the project of the org, '' for all; persisted per org */
  selectProject(projectId: string): void {
    this.user.setProjectId(projectId);
  }

  /** Reads the projects again after one was registered, changed or deleted */
  invalidateProjects(): void {
    this.projects.reload();
  }

  /** A project as projectLabel shows it, or its ID while the list does not know it */
  projectName(projectId: string): string {
    const p = this.byId().get(projectId);
    return p ? projectLabel(p) : projectId;
  }

  /** The one text of a scope: ORGANIZATION_SCOPE for an empty ProjectID, else projectName */
  scopeLabel(projectId: string): string {
    return projectId ? this.projectName(projectId) : ORGANIZATION_SCOPE;
  }

  /** Keeps the labels of the issuers a CA page received, by their SKID (the IKID of the certificates they issue) */
  rememberIssuerLabels(entries: Iterable<readonly [string, string]>): void {
    this.labels.update((current) => {
      const next = new Map(current);
      for (const [ikid, label] of entries) {
        next.set(ikid, label);
      }
      return next;
    });
  }

  issuerLabel(ikid: string): string | undefined {
    return this.labels().get(ikid);
  }

  /** Only call with the complete result of ListProfiles by label across all projects. */
  rememberProfileIds(profiles: readonly Pick<CertProfile, 'Label' | 'ProjectID' | 'ID'>[]): void {
    const byLabel = new Map<string, Map<string, string>>();
    for (const { Label, ProjectID, ID } of profiles) {
      const scopes = byLabel.get(Label) ?? new Map<string, string>();
      scopes.set(ProjectID, ID);
      byLabel.set(Label, scopes);
    }
    if (!byLabel.size) return;
    const next = new Map(this.profileIds());
    for (const [label, scopes] of byLabel) next.set(label, scopes);
    this.profileIds.set(next);
  }

  hasProfileLabel(label: string): boolean {
    return this.profileIds().has(label);
  }

  /** The current profile with that label, project override before org-wide. */
  profileId(label: string, projectId: string): string | undefined {
    const scopes = this.profileIds().get(label);
    return scopes?.get(projectId) ?? scopes?.get('');
  }

  invalidateProfile(label: string): void {
    if (!this.hasProfileLabel(label)) return;
    const next = new Map(this.profileIds());
    next.delete(label);
    this.profileIds.set(next);
  }

  private clearReferences(): void {
    this.labels.set(new Map());
    this.profileIds.set(new Map());
  }

  reset(): void {
    this.clearReferences();
    this.projects.reload();
  }

  private async loadProjects(): Promise<Project[]> {
    const all = await loadAllPages(async (cursor) => {
      const res = await this.orgs.listProjects({ Limit: PROJECT_PAGE_SIZE, Cursor: cursor });
      return { items: res.Projects, next: res.NextPage?.Cursor ?? '' };
    });
    return all.sort((a, b) => (a.Name || a.Alias).localeCompare(b.Name || b.Alias));
  }
}
