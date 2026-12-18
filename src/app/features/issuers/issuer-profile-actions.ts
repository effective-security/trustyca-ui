import {
  ChangeDetectionStrategy,
  Component,
  Injector,
  computed,
  inject,
  input,
  resource,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatMenuModule } from '@angular/material/menu';
import { firstValueFrom } from 'rxjs';
import { CertProfile } from 'src/services/trustyca/protogen/pkix';
import { CA_SERVICE } from '../../core/api/tokens';
import { AuthStore } from '../../core/auth/auth.store';
import { TenantStore } from '../../core/tenant/tenant.store';
import { RequestError } from '../../shared/ca-state/request-error';
import { NotifyService } from '../../shared/notify/notify';
import { byLabelInScope } from '../profiles/profile.model';
import { IssuerProfileOptions } from './issuer-profile-options';

@Component({
  selector: 'app-issuer-profile-actions',
  imports: [MatButtonModule, MatMenuModule, RequestError],
  template: ` @if (canManage()) {
    <button mat-stroked-button type="button" class="new-profile" (click)="edit()">
      New profile
    </button>
    @if (editable().length) {
      <button mat-button type="button" class="edit-profile" [matMenuTriggerFor]="editMenu">
        Edit profile
      </button>
      <mat-menu #editMenu="matMenu">
        @for (profile of editable(); track profile.ID) {
          <button mat-menu-item type="button" (click)="edit(profile.ID)">
            {{ profile.Label }} · {{ tenant.scopeLabel(profile.ProjectID) }}
          </button>
        }
      </mat-menu>
    }
    @if (templates.hasValue()) {
      <button
        mat-button
        type="button"
        class="copy-profile"
        [matMenuTriggerFor]="copyMenu"
        [disabled]="!templates.value().length"
      >
        Copy from template
      </button>
      <mat-menu #copyMenu="matMenu">
        @for (template of templates.value(); track template.Label) {
          <button mat-menu-item type="button" (click)="copy(template)">{{ template.Label }}</button>
        }
      </mat-menu>
    }
    @if (templates.error(); as error) {
      <app-request-error
        [error]="error"
        context="Could not load templates"
        [allowRetry]="true"
        (retry)="templates.reload()"
      />
    }
  }`,
  styles: `
    :host {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class IssuerProfileActions {
  readonly projectId = input.required<string>();
  readonly issuerLabel = input.required<string>();
  private readonly catalog = inject(IssuerProfileOptions);
  private readonly ca = inject(CA_SERVICE);
  private readonly dialog = inject(MatDialog);
  private readonly injector = inject(Injector);
  private readonly session = inject(AuthStore);
  private readonly notify = inject(NotifyService);
  protected readonly tenant = inject(TenantStore);
  protected readonly canManage = computed(
    () =>
      this.session.can('/pb.CA/RegisterProfile') &&
      (!!this.projectId() || this.tenant.hasOrgWideRole()),
  );
  protected readonly editable = computed(() => {
    if (!this.session.can('/pb.CA/GetProfile')) return [];
    return [...byLabelInScope(this.catalog.rows(), this.projectId()).values()]
      .filter((p) => p.ProjectID || this.tenant.hasOrgWideRole())
      .sort((a, b) => a.Label.localeCompare(b.Label));
  });
  protected readonly templates = resource({
    params: () =>
      this.canManage() && this.session.can('/pb.CA/GetProfileTemplates')
        ? this.session.orgId()
        : undefined,
    loader: async () => (await this.ca.getProfileTemplates()).Templates,
  });

  protected async edit(id = ''): Promise<void> {
    const { ProfileEditor } = await import('../profiles/profile-editor');
    const ref = this.dialog.open(ProfileEditor, {
      data: { id, projectId: this.projectId(), issuerLabel: this.issuerLabel() },
      injector: this.injector,
      width: '840px',
      maxWidth: 'calc(100vw - 32px)',
      maxHeight: '90vh',
      ariaLabel: id ? 'Edit profile' : 'New profile',
    });
    if (await firstValueFrom(ref.afterClosed())) this.catalog.profiles.reload();
  }

  protected async copy(template: CertProfile): Promise<void> {
    const { AdoptProfileDialog } = await import('../profiles/adopt-profile-dialog');
    const saved = await AdoptProfileDialog.open(this.dialog, this.injector, template, {
      projectId: this.projectId(),
      issuerLabel: this.issuerLabel(),
    });
    if (saved) {
      this.notify.info(`Profile ${saved.Label} registered`);
      this.catalog.profiles.reload();
    }
  }
}
