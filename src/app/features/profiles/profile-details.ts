import { ChangeDetectionStrategy, Component, computed, inject, resource } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { CertProfile } from 'src/services/trustyca/protogen/pkix';
import { isCaUnavailable } from 'src/services/trustyca/rpc/errors';
import { toUiError } from '../../core/api/errors';
import { CA_SERVICE } from '../../core/api/tokens';
import { AuthStore } from '../../core/auth/auth.store';
import { TenantStore } from '../../core/tenant/tenant.store';
import { CaUnavailable } from '../../shared/ca-state/ca-unavailable';
import { Operation } from '../../shared/ca-state/operation';
import { RequestError } from '../../shared/ca-state/request-error';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog';
import { EmptyState } from '../../shared/empty-state/empty-state';
import { Icon } from '../../shared/icon/icon';
import { KvList } from '../../shared/kv-list/kv-list';
import { NotifyService } from '../../shared/notify/notify';
import { EnumNamePipe } from '../../shared/pipes/enum-name.pipe';
import { ScopeNamePipe } from '../../shared/pipes/scope-name.pipe';
import { StatusChip, itemStatusTone } from '../../shared/status-chip/status-chip';
import { loadIssuers } from '../issuers/issuer-list';
import {
  RESPONDER_OVERRIDE,
  SIGNING_CACHE_NOTE,
  describeProfile,
  issuerUses,
  respondsFor,
} from './profile.model';

/**
 * One profile (DESIGN.md section 8.3): its definition, the issuers that use
 * it, and Edit, Duplicate and Delete for an Admin
 */
@Component({
  selector: 'app-profile-details',
  imports: [
    MatButtonModule,
    RouterLink,
    CaUnavailable,
    EmptyState,
    EnumNamePipe,
    Icon,
    KvList,
    RequestError,
    ScopeNamePipe,
    StatusChip,
  ],
  templateUrl: './profile-details.html',
  styleUrl: '../issuers/issuer-details.scss',
  styles: `
    .profile-page {
      display: grid;
      gap: 20px;
    }
    .json-view {
      margin: 0;
      padding: 16px 24px 24px;
      font-family: var(--mono);
      font-size: 11px;
      line-height: 1.6;
      overflow-x: auto;
    }
    .issuer-list {
      list-style: none;
      margin: 0;
      padding: 8px 24px 20px;
    }
    .issuer-list li {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      gap: 4px 12px;
      padding: 8px 0;
      font-size: 12px;
    }
    .issuer-list li + li {
      border-top: 1px solid var(--border);
    }
    .issuer-uses {
      color: var(--muted);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProfileDetails {
  private readonly ca = inject(CA_SERVICE);
  private readonly session = inject(AuthStore);
  private readonly tenant = inject(TenantStore);
  private readonly router = inject(Router);
  private readonly confirm = inject(ConfirmService);
  private readonly notify = inject(NotifyService);
  private readonly id = toSignal(
    inject(ActivatedRoute).paramMap.pipe(map((params) => params.get('id') ?? '')),
    { initialValue: '' },
  );
  protected readonly op = new Operation();

  protected readonly row = resource({
    params: () => {
      const id = this.id();
      const orgId = this.session.orgId();
      return id && orgId ? { id, orgId } : undefined;
    },
    loader: ({ params }) => this.ca.getProfile({ ID: params.id }),
  });
  protected readonly profile = computed(() => (this.row.hasValue() ? this.row.value() : undefined));
  protected readonly unavailable = computed(() => isCaUnavailable(this.row.error()));
  protected readonly failure = computed(() => {
    const err = this.row.error();
    return err === undefined ? undefined : toUiError(err);
  });

  protected readonly issuers = resource({
    params: () => this.session.orgId() || undefined,
    loader: () => loadIssuers(this.ca),
  });
  /** The issuers that use the profile, each with how */
  protected readonly usedBy = computed(() => {
    const profile = this.profile();
    const rows = this.issuers.hasValue() ? this.issuers.value() : [];
    return profile
      ? rows
          .map((issuer) => ({ issuer, uses: issuerUses(profile, issuer) }))
          .filter((row) => row.uses.length > 0)
      : [];
  });

  protected readonly items = computed(() => {
    const profile = this.profile();
    return profile ? describeProfile(profile) : [];
  });
  protected readonly extensions = computed(() => jsonOf(this.profile()?.Extensions));
  protected readonly policies = computed(() => jsonOf(this.profile()?.Policies));
  protected readonly canEdit = computed(() => this.session.can('/pb.CA/RegisterProfile'));
  protected readonly canDelete = computed(() => this.session.can('/pb.CA/DeleteProfile'));
  protected readonly statusTone = itemStatusTone;

  protected reload(): void {
    this.row.reload();
    this.issuers.reload();
  }

  protected async remove(profile: CertProfile): Promise<void> {
    if (!this.issuers.hasValue() || this.issuers.isLoading()) return;
    const dependents = this.usedBy()
      .map((row) => row.issuer)
      .filter((issuer) => respondsFor(profile, issuer));
    const responders = dependents.map((issuer) => `${issuer.Label} (ID ${issuer.ID})`);
    const overridden = !profile.ProjectID && dependents.some((issuer) => issuer.ProjectID);
    const confirmed = await this.confirm.confirm({
      title: `Delete the profile ${profile.Label}?`,
      message: 'No certificate can be issued with it afterwards.',
      details: [
        'The certificates already issued with it stay valid.',
        ...(responders.length > 0
          ? [
              `It is the delegated OCSP responder of ${responders.join(', ')}. The server refuses to delete it while an issuer depends on it${
                profile.ProjectID
                  ? ', unless a profile of the organization with this label takes its place'
                  : ''
              }.`,
            ]
          : []),
        ...(overridden ? [RESPONDER_OVERRIDE] : []),
        SIGNING_CACHE_NOTE,
      ],
      confirmLabel: 'Delete profile',
      destructive: true,
    });
    if (!confirmed) {
      return;
    }
    const deleted = await this.op.run(async () => {
      await this.ca.deleteProfile({ ID: profile.ID, ProjectID: profile.ProjectID });
      return true;
    });
    if (deleted) {
      this.tenant.invalidateProfile(profile.Label);
      this.notify.info(`Profile ${profile.Label} deleted`);
      await this.router.navigateByUrl('/profiles');
    }
  }
}

function jsonOf(list: readonly object[] | undefined): string {
  return list && list.length > 0 ? JSON.stringify(list, null, 2) : '';
}
