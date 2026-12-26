import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ReactiveFormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { Router } from '@angular/router';
import { ORGS_SERVICE } from '../../core/api/tokens';
import { AuthStore } from '../../core/auth/auth.store';
import { TenantStore } from '../../core/tenant/tenant.store';
import { SETUP_ROUTE } from '../../core/setup-navigation';
import { Operation } from '../../shared/ca-state/operation';
import { RequestError } from '../../shared/ca-state/request-error';
import { ProjectFields, projectForm } from '../org/project-fields';
import { AuthLayout } from './auth-layout';

@Component({
  selector: 'app-first-project',
  imports: [AuthLayout, MatButtonModule, ProjectFields, ReactiveFormsModule, RequestError],
  template: `<app-auth-layout>
    <span class="login-eyebrow">Step 2 of 2 · {{ session.org()?.Name || session.orgId() }}</span>
    @if (tenant.projects.isLoading()) {
      <p role="status">Checking projects…</p>
    } @else if (tenant.projects.error()) {
      <p role="alert">Could not load projects.</p>
      <button mat-stroked-button (click)="tenant.invalidateProjects()">Retry</button>
    } @else if (tenant.selectableProjects().length) {
      <h1 class="compact">Continue setup</h1>
      <p class="login-description">Choose an existing project to continue to CA setup.</p>
      @for (project of tenant.selectableProjects(); track project.ID) {
        <button mat-stroked-button class="resume-project" (click)="finish(project.ID)">
          {{ project.Name || project.Alias }}
        </button>
      }
    } @else if (tenant.projects.hasValue()) {
      <h1 class="compact">Create your first project</h1>
      <p class="login-description">
        Group related certificates in a project. Next, set up your certification authority.
      </p>
      <form class="auth-form create-project" [formGroup]="form" (ngSubmit)="create()">
        <app-project-fields [form]="form" />
        <app-request-error [error]="op.error()" context="Could not create the project" />
        <button mat-flat-button type="submit" [disabled]="op.busy()">
          {{ op.busy() ? 'Creating…' : 'Create project' }}
        </button>
      </form>
    }
    <div class="actions">
      <button mat-button type="button" [disabled]="op.busy()" (click)="session.signOut()">
        Sign out
      </button>
    </div>
  </app-auth-layout>`,
  styleUrl: './auth-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FirstProject {
  protected readonly session = inject(AuthStore);
  protected readonly tenant = inject(TenantStore);
  private readonly router = inject(Router);
  private readonly orgs = inject(ORGS_SERVICE);
  protected readonly form = projectForm();
  protected readonly op = new Operation();

  protected async create(): Promise<void> {
    if (this.op.busy()) return;
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const project = await this.op.run(() => this.orgs.registerProject(this.form.getRawValue()));
    // A lost response can still mean the project was committed.
    this.tenant.invalidateProjects();
    if (project) await this.finish(project.ID);
  }

  protected async finish(id: string): Promise<void> {
    this.tenant.selectProject(id);
    this.session.finishProjectSetup();
    await this.router.navigateByUrl(SETUP_ROUTE, { replaceUrl: true });
  }
}
