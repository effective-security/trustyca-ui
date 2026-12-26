import {
  ChangeDetectionStrategy,
  Injector,
  Component,
  computed,
  inject,
  resource,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { Router, RouterLink } from '@angular/router';
import { CertProfile } from 'src/services/trustyca/protogen/pkix';
import { isCaUnavailable } from 'src/services/trustyca/rpc/errors';
import { CA_SERVICE } from '../../core/api/tokens';
import { AuthStore } from '../../core/auth/auth.store';
import { setupReturn } from '../../core/setup-navigation';
import { NotifyService } from '../../shared/notify/notify';
import { CaUnavailable } from '../../shared/ca-state/ca-unavailable';
import { RequestError } from '../../shared/ca-state/request-error';
import { EmptyState } from '../../shared/empty-state/empty-state';
import { Icon } from '../../shared/icon/icon';
import { PageHeading } from '../../shared/page-heading/page-heading';
import { ScopeNamePipe } from '../../shared/pipes/scope-name.pipe';
import { AdoptProfileDialog } from './adopt-profile-dialog';
import { adoptedByTemplate, templateKind } from './profile-catalog.model';
import { issuerLabelText, loadProfiles } from './profile.model';

/**
 * The profile catalog of the deployment (DESIGN.md section 8.3):
 * GetProfileTemplates, each template with what it is for and the profiles
 * of the organization that were copied from it. A template signs nothing:
 * an Admin copies it into the organization, where it becomes a profile.
 */
@Component({
  selector: 'app-profile-catalog',
  imports: [
    MatButtonModule,
    RouterLink,
    CaUnavailable,
    EmptyState,
    Icon,
    PageHeading,
    RequestError,
    ScopeNamePipe,
  ],
  templateUrl: './profile-catalog.html',
  styleUrl: '../ca/ca-pages.scss',
  styles: `
    .template-list {
      list-style: none;
      margin: 0;
      padding: 0;
    }
    .template-row {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      gap: 8px 24px;
      align-items: start;
      padding: 18px 24px;
    }
    .template-row + .template-row {
      border-top: 1px solid var(--border);
    }
    .template-name {
      margin: 0;
      font-size: 14px;
      font-weight: 600;
      font-family: var(--mono);
    }
    .template-description {
      margin: 4px 0 0;
      font-size: 12px;
      color: var(--muted);
    }
    .template-facts {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin: 10px 0 0;
      padding: 0;
      list-style: none;
    }
    .template-facts li {
      padding: 3px 10px;
      border: 1px solid var(--border);
      border-radius: 999px;
      font-size: 11px;
      color: var(--ink);
      background: #f6f8f3;
    }
    .template-adopted {
      margin: 10px 0 0;
      font-size: 12px;
      color: var(--muted);
    }
    .template-adopted a {
      color: var(--ink);
    }
    .adopt-button {
      font-size: 11px;
    }
    .adopt-button app-icon {
      width: 14px;
      height: 14px;
      margin-right: 8px;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProfileCatalog {
  private readonly ca = inject(CA_SERVICE);
  private readonly session = inject(AuthStore);
  private readonly injector = inject(Injector);
  private readonly dialog = inject(MatDialog);
  private readonly notify = inject(NotifyService);
  private readonly router = inject(Router);
  protected readonly kind = templateKind;
  protected readonly issuerText = issuerLabelText;

  protected readonly catalog = resource({
    params: () => this.session.orgId() || undefined,
    loader: async () => (await this.ca.getProfileTemplates()).Templates,
  });
  protected readonly templates = computed(() =>
    this.catalog.hasValue() ? this.catalog.value() : [],
  );
  protected readonly unavailable = computed(() => isCaUnavailable(this.catalog.error()));

  /** The profiles of the organization, to show which templates were copied; the page works without */
  private readonly profiles = resource({
    params: () => this.session.orgId() || undefined,
    loader: () => loadProfiles(this.ca, { ProjectID: '' }),
  });
  private readonly adopted = computed(() =>
    adoptedByTemplate(this.profiles.hasValue() ? this.profiles.value() : []),
  );
  protected readonly canAdopt = computed(() => this.session.can('/pb.CA/RegisterProfile'));

  protected copies(template: CertProfile): CertProfile[] {
    return this.adopted().get(template.Label) ?? [];
  }

  /** Copies the template into the organization and opens the copy */
  protected async adopt(template: CertProfile): Promise<void> {
    const saved = await AdoptProfileDialog.open(this.dialog, this.injector, template);
    if (saved) {
      this.notify.info(`Profile ${saved.Label} copied from the template ${template.Label}`);
      await this.router.navigate(['/profiles', saved.ID], {
        queryParams: setupReturn(this.router),
      });
    }
  }
}
