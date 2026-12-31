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
import { ReactiveFormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { CertProfile, IssuerStatus_Enum } from 'src/services/trustyca/protogen/pkix';
import { CA_SERVICE } from '../../core/api/tokens';
import { AuthStore } from '../../core/auth/auth.store';
import { TenantStore } from '../../core/tenant/tenant.store';
import { FocusInvalid } from '../../shared/forms/focus-invalid';
import { Operation } from '../../shared/ca-state/operation';
import { RequestError } from '../../shared/ca-state/request-error';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog';
import { Icon } from '../../shared/icon/icon';
import { NotifyService } from '../../shared/notify/notify';
import { PageHeading } from '../../shared/page-heading/page-heading';
import { loadIssuers } from '../issuers/issuer-list';
import { loadResponders } from './profile-dependents';
import { readProfileFile } from './profile-file';
import {
  ANY_ISSUER,
  EXTENDED_KEY_USAGES,
  KEY_ALGORITHMS,
  KEY_USAGES,
  ProfileValues,
  SIGNING_CACHE_NOTE,
  profileForm,
  profileToValues,
  respondsFor,
  valuesToProfile,
} from './profile.model';
import { profileInScope, replaceProfileConfirm } from './replace-profile';

/**
 * Registers a profile, or edits one (DESIGN.md section 8.3). RegisterProfile
 * creates or replaces by the label in the scope, so editing keeps both fixed
 * and a new profile that would replace another asks first. A new profile
 * starts empty, from a file of the `etc/dev/profiles` shape (`Import file`)
 * or from an existing one (`?from=<id>`, the Duplicate of the profile page).
 */
@Component({
  selector: 'app-profile-editor',
  host: { '[class.in-dialog]': '!!dialog' },
  imports: [
    FocusInvalid,
    ReactiveFormsModule,
    MatButtonModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
    RouterLink,
    Icon,
    PageHeading,
    RequestError,
  ],
  templateUrl: './profile-editor.html',
  styleUrl: '../ca/ca-pages.scss',
  styles: `
    :host(.in-dialog) {
      display: grid;
      padding: 24px;
      overflow: auto;
      grid-template-columns: minmax(0, 1fr);
    }
    .file-input {
      display: none;
    }
    .json-field textarea {
      font-family: var(--mono);
      font-size: 11px;
      line-height: 1.5;
    }
    .flags {
      display: flex;
      flex-wrap: wrap;
      gap: 4px 20px;
      margin-bottom: 12px;
      font-size: 12px;
    }
    .import-error {
      margin-bottom: 0;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProfileEditor {
  private readonly ca = inject(CA_SERVICE);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly confirm = inject(ConfirmService);
  private readonly notify = inject(NotifyService);
  private readonly session = inject(AuthStore);
  protected readonly tenant = inject(TenantStore);
  protected readonly anyIssuer = ANY_ISSUER;
  protected readonly keyUsages = KEY_USAGES;
  protected readonly extendedKeyUsages = EXTENDED_KEY_USAGES;
  protected readonly keyAlgorithms = KEY_ALGORITHMS;
  protected readonly cacheNote = SIGNING_CACHE_NOTE;
  protected readonly op = new Operation();
  protected readonly importFailure = signal('');

  protected readonly dialog = inject(MatDialogRef<ProfileEditor, CertProfile>, { optional: true });
  private readonly data = inject<{ id: string; projectId: string; issuerLabel: string }>(
    MAT_DIALOG_DATA,
    { optional: true },
  );
  private readonly id = this.data
    ? signal(this.data.id)
    : toSignal(this.route.paramMap.pipe(map((p) => p.get('id') ?? '')), {
        initialValue: '',
      });
  private readonly query = toSignal(this.route.queryParamMap, { requireSync: true });
  /** The profile the form replaces; the new one starts from a copy otherwise */
  protected readonly editing = computed(() => this.id() !== '');
  protected readonly source = resource({
    params: () => this.id() || (!this.data && this.query().get('from')) || undefined,
    loader: ({ params }) => this.ca.getProfile({ ID: params }),
  });
  protected readonly sourceError = computed(() => this.source.error());
  protected readonly loaded = computed(() =>
    this.source.hasValue() ? this.source.value() : undefined,
  );

  protected readonly form = profileForm({
    ...profileToValues(),
    ProjectID: this.data?.projectId ?? this.tenant.projectId(),
    IssuerLabel: this.data?.issuerLabel ?? this.query().get('issuer') ?? '',
  });
  /** The values as signals, for what the template derives from them */
  private readonly values = signal<ProfileValues>(this.form.getRawValue());

  private readonly issuerRows = resource({
    params: () => this.session.orgId() || undefined,
    loader: () => loadIssuers(this.ca),
  });
  private readonly issuers = computed(() =>
    this.issuerRows.hasValue() ? this.issuerRows.value() : [],
  );
  /** Apart from the issuers, which suggest their labels when this fails */
  private readonly responders = resource({
    params: () => (this.issuerRows.hasValue() ? this.issuerRows.value() : undefined),
    loader: ({ params }) => loadResponders(this.ca, params),
  });
  protected readonly dependentsError = computed(
    () => this.issuerRows.error() ?? this.responders.error(),
  );
  protected readonly dependentsLoading = computed(
    () => this.issuerRows.isLoading() || this.responders.isLoading(),
  );
  /** What the issuer label suggests: the issuers that can sign in the scope of the form */
  protected readonly issuerLabels = computed(() => {
    const projectId = this.values().ProjectID;
    const labels = this.issuers()
      .filter(
        (i) =>
          i.Status !== IssuerStatus_Enum.Destroyed && (!i.ProjectID || i.ProjectID === projectId),
      )
      .map((i) => i.Label);
    return [...new Set(labels)].sort((a, b) => a.localeCompare(b));
  });
  /**
   * The issuers that have the profile of the form as their delegated OCSP
   * responder: the server refuses a definition that would leave one of them
   * without it, and the form keeps the draft.
   */
  protected readonly responderIssuers = computed(() => {
    const { Label, ProjectID } = this.values();
    if (!this.responders.hasValue()) return [];
    const responders = this.responders.value();
    return this.issuers().filter((i) =>
      respondsFor({ Label: Label.trim(), ProjectID }, i, responders),
    );
  });
  /** The usages of a profile that the pickers do not know: never lost by an edit */
  protected readonly otherUsages = computed(() =>
    this.values().Usages.filter((u) => !KEY_USAGES.includes(u) && !EXTENDED_KEY_USAGES.includes(u)),
  );
  protected readonly otherAlgorithms = computed(() =>
    this.values().AllowedKeyAlgorithms.filter((a) => !KEY_ALGORITHMS.some((k) => k.value === a)),
  );
  protected readonly restrictFields = computed(() => this.values().RestrictFields);
  protected readonly jsonError = (name: 'Extensions' | 'Policies'): string =>
    (this.form.controls[name].getError('profileJson') as { message?: string } | null)?.message ??
    '';

  protected checkDependents(): void {
    if (this.issuerRows.error()) {
      this.issuerRows.reload();
    } else {
      this.responders.reload();
    }
  }

  protected readonly title = computed(() => {
    const label = this.loaded()?.Label ?? '';
    return this.editing() ? `Edit ${label}` : 'Register profile';
  });
  protected readonly backLink = computed(() =>
    this.editing() ? ['/profiles', this.id()] : ['/profiles'],
  );
  /** An edit saves over the row, so its form waits for the row */
  protected readonly ready = computed(() => !this.editing() || this.loaded() !== undefined);

  constructor() {
    effect(() => {
      if (this.dialog) this.dialog.disableClose = this.op.busy();
    });
    this.form.valueChanges.subscribe(() => this.values.set(this.form.getRawValue()));
    if (this.id() !== '') {
      // the label and the scope name the row a save replaces
      this.form.controls.Label.disable();
      this.form.controls.ProjectID.disable();
    }
    effect(() => {
      const source = this.loaded();
      if (source) {
        untracked(() => this.fill(source));
      }
    });
  }

  protected async onFile(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) {
      return;
    }
    this.importFailure.set('');
    try {
      const imported = await readProfileFile(file.name, await file.text());
      const current = this.form.getRawValue();
      this.form.reset({
        ...profileToValues(imported),
        ProjectID: current.ProjectID,
        // a shipped template names no issuer: the bootstrap of an org binds it
        IssuerLabel: imported.IssuerLabel || current.IssuerLabel,
      });
      this.form.markAllAsTouched();
      this.notify.info(`Filled from ${file.name}: review it and register`);
    } catch (err) {
      this.importFailure.set(err instanceof Error ? err.message : String(err));
    } finally {
      input.value = '';
    }
  }

  protected async save(): Promise<void> {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const values = this.form.getRawValue();
    let replaced = this.loaded();
    if (!this.editing()) {
      const found = await this.confirmReplacing(values);
      if (found === 'stop') {
        return;
      }
      replaced = found === 'free' ? undefined : found;
    }
    const saved = await this.op.run(() =>
      this.ca.registerProfile({
        ProjectID: values.ProjectID,
        Profile: valuesToProfile(values, replaced),
      }),
    );
    if (saved) {
      this.tenant.invalidateProfile(saved.Label);
      this.notify.info(
        replaced
          ? `Profile ${saved.Label} saved. ${SIGNING_CACHE_NOTE}`
          : `Profile ${saved.Label} registered`,
      );
      if (this.dialog) this.dialog.close(saved);
      else await this.router.navigate(['/profiles', saved.ID]);
    }
  }

  /**
   * The profile a new one would replace, once the user agreed; 'free' when
   * the label is free in the scope, 'stop' when the save ends there.
   */
  private async confirmReplacing(values: ProfileValues): Promise<CertProfile | 'free' | 'stop'> {
    const label = values.Label.trim();
    const found = await this.op.run(
      async () => (await profileInScope(this.ca, values.ProjectID, label)) ?? 'free',
    );
    if (found === undefined) {
      return 'stop';
    }
    if (found === 'free') {
      return 'free';
    }
    const agreed = await this.confirm.confirm(replaceProfileConfirm(label));
    return agreed ? found : 'stop';
  }

  private fill(source: CertProfile): void {
    const copy = !this.editing();
    const keepsScope = this.tenant.hasOrgWideRole() || source.ProjectID !== '';
    this.form.reset({
      ...profileToValues(source),
      // a copy takes a new label, in the scope of its source when the user has it
      Label: copy ? '' : source.Label,
      ProjectID: copy && !keepsScope ? this.tenant.projectId() : source.ProjectID,
    });
    this.values.set(this.form.getRawValue());
  }
}
