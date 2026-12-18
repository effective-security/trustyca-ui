import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import { FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { Router } from '@angular/router';
import { Org } from 'src/services/trustyca/protogen/orgs';
import { ORGS_SERVICE } from '../../core/api/tokens';
import { AuthStore } from '../../core/auth/auth.store';
import { Operation } from '../../shared/ca-state/operation';
import { RequestError } from '../../shared/ca-state/request-error';
import { maxBytes } from '../../shared/forms/validators';
import { textControl } from '../../shared/forms/controls';

/** The longest name of an org */
const MAX_NAME = 64;
/** The notice of a session whose org gives no role */
const NO_ROLE_ROUTE = '/auth/norole';
/** Where a new org starts: the guide that leads to its first issuer */
export const SETUP_ROUTE = '/issuers/setup';

/**
 * The first step of the onboarding (DESIGN.md section 8.9): RegisterOrg
 * with a name and a description. The caller becomes the Owner of the new
 * organization. First-time users create a project before CA setup. A
 * deployment starts without an organization, so this is what the first
 * person who signs in sees; a person with organizations makes another one
 * the same way, for example one per environment. An organization that was
 * created and could not be opened is not created again: the form says so
 * and offers to open it.
 */
@Component({
  selector: 'app-create-org-form',
  imports: [ReactiveFormsModule, MatButtonModule, MatFormFieldModule, MatInputModule, RequestError],
  template: `<form class="auth-form create-org" [formGroup]="form" (ngSubmit)="create()">
    <mat-form-field appearance="outline" subscriptSizing="dynamic">
      <mat-label>Organization name</mat-label>
      <input matInput class="org-name" formControlName="name" autocomplete="organization" />
      <mat-hint>For example the company and the environment: mycompany-prod.</mat-hint>
      @if (form.controls.name.hasError('required')) {
        <mat-error>A name is required.</mat-error>
      } @else if (form.controls.name.hasError('maxBytes')) {
        <mat-error>At most {{ maxName }} bytes. Some characters use multiple bytes.</mat-error>
      }
    </mat-form-field>
    <mat-form-field appearance="outline" subscriptSizing="dynamic">
      <mat-label>Description</mat-label>
      <input matInput class="org-description" formControlName="description" autocomplete="off" />
      <mat-hint>Optional.</mat-hint>
    </mat-form-field>
    @if (created(); as org) {
      <p class="notice created-note" role="status">
        The organization {{ org.Name }} was created. It could not be opened.
      </p>
    }
    <app-request-error
      [error]="op.error()"
      [context]="
        created() ? 'Could not open the organization' : 'Could not create the organization'
      "
    />
    <div class="actions">
      <button mat-flat-button type="submit" class="create-org-button" [disabled]="op.busy()">
        {{ op.busy() ? 'Working…' : created() ? 'Open the organization' : 'Create organization' }}
      </button>
    </div>
  </form>`,
  styleUrl: './auth-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CreateOrgForm {
  readonly firstOrg = input(false);
  private readonly orgs = inject(ORGS_SERVICE);
  private readonly session = inject(AuthStore);
  private readonly router = inject(Router);
  protected readonly op = new Operation();
  protected readonly maxName = MAX_NAME;
  /** The organization this form created, while the session could not switch to it */
  protected readonly created = signal<Org | undefined>(undefined);
  protected readonly form = new FormGroup({
    name: textControl('', [Validators.required, maxBytes(MAX_NAME)]),
    description: textControl(''),
  });

  protected async create(): Promise<void> {
    const v = this.form.getRawValue();
    if (this.form.invalid || !v.name.trim()) {
      this.form.controls.name.setValue(v.name.trim());
      this.form.markAllAsTouched();
      return;
    }
    if (this.firstOrg() && !this.created() && this.op.error()) {
      // Registration may have succeeded even if its response was lost.
      const route = await this.session.noOrgRoute();
      if (route !== '/auth/noorg') {
        await this.router.navigateByUrl(route, { replaceUrl: true });
        return;
      }
    }
    // the two steps fail apart: a second submit opens what the first one made
    const org =
      this.created() ??
      (await this.op.run(() =>
        this.orgs.registerOrg({
          Name: v.name.trim(),
          Description: v.description.trim(),
        }),
      ));
    if (!org) {
      return;
    }
    if (this.firstOrg()) {
      this.session.startProjectSetup(org.ID);
    }
    this.created.set(org);
    this.form.disable({ emitEvent: false });
    const route = await this.op.run(() => this.session.switchOrg(org.ID));
    if (route) {
      await this.router.navigateByUrl(
        this.firstOrg() || route === NO_ROLE_ROUTE ? route : SETUP_ROUTE,
        {
          replaceUrl: true,
        },
      );
    }
  }
}
