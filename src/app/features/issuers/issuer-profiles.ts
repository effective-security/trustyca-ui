import { ChangeDetectionStrategy, Component, computed, inject, resource } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import { isCaUnavailable } from 'src/services/trustyca/rpc/errors';
import { CA_SERVICE } from '../../core/api/tokens';
import { AuthStore } from '../../core/auth/auth.store';
import { CaUnavailable } from '../../shared/ca-state/ca-unavailable';
import { RequestError } from '../../shared/ca-state/request-error';
import { Icon } from '../../shared/icon/icon';
import { ANY_ISSUER, loadProfiles, profilesInScope, scopesMeet } from '../profiles/profile.model';
import { IssuerPage } from './issuer-page';

/**
 * The Profiles tab, both ways with the profile pages: the profiles bound to
 * the issuer by their issuer label (ListProfiles, since the server does not
 * fill Issuer.Profiles) and the ones of any issuer that its configuration
 * allows; an allowed label no such profile answers is pointed out, since
 * signing with it fails.
 */
@Component({
  selector: 'app-issuer-profiles',
  imports: [MatButtonModule, RouterLink, CaUnavailable, Icon, RequestError],
  template: `@if (page.current(); as i) {
    @if (unavailable()) {
      <section class="panel">
        <app-ca-unavailable [error]="profiles.error()" (retry)="profiles.reload()" />
      </section>
    } @else {
      <app-request-error [error]="profiles.error()" context="Could not list the profiles" />
      <section class="panel" aria-labelledby="bound-title">
        <header class="panel-header">
          <div>
            <h2 id="bound-title">Profiles bound to this issuer</h2>
            <p>Certificate profiles whose issuer label names {{ i.Label }}.</p>
          </div>
          @if (canRegister()) {
            <a
              mat-stroked-button
              class="register-link"
              routerLink="/profiles/register"
              [queryParams]="{ issuer: i.Label }"
            >
              <app-icon name="plus" />Register profile
            </a>
          }
        </header>
        @if (bound().length > 0) {
          <ul class="profile-list bound-profiles">
            @for (p of bound(); track p.ID) {
              <li>
                <a [routerLink]="['/profiles', p.ID]"><app-icon name="document" />{{ p.Label }}</a>
              </li>
            }
          </ul>
        } @else if (profiles.isLoading()) {
          <p class="panel-note" role="status">Loading the profiles…</p>
        } @else {
          <p class="panel-note">No profile is bound to this issuer yet.</p>
        }
      </section>
      <section class="panel" aria-labelledby="allowed-title">
        <header class="panel-header">
          <div>
            <h2 id="allowed-title">Allowed profiles</h2>
            <p>
              Profiles bound to any issuer (issuer label *) that this issuer may sign, from its
              configuration.
            </p>
          </div>
        </header>
        @if (allowed().length > 0) {
          <ul class="profile-list allowed-profiles">
            @for (row of allowed(); track row.label) {
              <li>
                @if (row.id; as id) {
                  <a [routerLink]="['/profiles', id]"
                    ><app-icon name="document" />{{ row.label }}</a
                  >
                } @else if (!profiles.isLoading()) {
                  <span class="missing" title="No profile of any issuer has this label">
                    <app-icon name="warning" />{{ row.label }}: no such profile
                  </span>
                } @else {
                  <span><app-icon name="document" />{{ row.label }}</span>
                }
              </li>
            }
          </ul>
        } @else {
          <p class="panel-note">
            None. Only the profiles bound to this issuer can be signed with it; the Configuration
            tab sets the allowed profiles.
          </p>
        }
      </section>
    }
  }`,
  styles: `
    :host {
      display: grid;
      gap: 20px;
    }
    .register-link {
      flex-shrink: 0;
      font-size: 11px;
    }
    .register-link app-icon {
      width: 14px;
      height: 14px;
      margin-right: 8px;
    }
    .profile-list {
      list-style: none;
      margin: 0;
      padding: 16px 24px 24px;
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }
    .profile-list a,
    .profile-list span {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 6px 12px;
      border: 1px solid var(--border);
      border-radius: 999px;
      font-size: 12px;
      color: var(--ink);
      text-decoration: none;
      background: #f6f8f3;
    }
    .profile-list a:hover {
      border-color: #a7bfa8;
    }
    .profile-list .missing {
      border-color: #ecdcb4;
      background: #fbf5e6;
      color: #7a5a16;
    }
    .profile-list app-icon {
      width: 14px;
      height: 14px;
      color: var(--muted);
    }
    .profile-list .missing app-icon {
      color: inherit;
    }
    .panel-note {
      margin: 0;
      padding: 20px 24px;
      font-size: 12px;
      line-height: 1.7;
      color: var(--muted);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class IssuerProfiles {
  private readonly ca = inject(CA_SERVICE);
  private readonly session = inject(AuthStore);
  protected readonly page = inject(IssuerPage);

  private readonly allowedLabels = computed(
    () => this.page.current()?.Config?.AllowedProfiles ?? [],
  );
  protected readonly profiles = resource({
    params: () => {
      const issuer = this.page.current();
      return issuer ? { label: issuer.Label, allowed: this.allowedLabels() } : undefined;
    },
    loader: async ({ params }) => {
      const [bound, allowed] = await Promise.all([
        loadProfiles(this.ca, { ProjectID: '', IssuerLabel: params.label }),
        params.allowed.length > 0
          ? loadProfiles(this.ca, { ProjectID: '', Labels: params.allowed })
          : [],
      ]);
      return { bound, allowed };
    },
  });
  protected readonly unavailable = computed(() => isCaUnavailable(this.profiles.error()));
  protected readonly bound = computed(() => {
    const issuer = this.page.current();
    const rows = this.profiles.hasValue() ? this.profiles.value().bound : [];
    return issuer ? rows.filter((p) => scopesMeet(p, issuer)) : [];
  });
  /** Each label of the configuration with the profile of any issuer that answers it, if one does */
  protected readonly allowed = computed(() => {
    const issuer = this.page.current();
    const rows = this.profiles.hasValue() ? this.profiles.value().allowed : [];
    if (!issuer) return [];
    const scoped = profilesInScope(rows, issuer.ProjectID);
    return this.allowedLabels().map((label) => {
      const profile = scoped.get(label);
      return {
        label,
        id:
          profile && (profile.IssuerLabel === ANY_ISSUER || profile.IssuerLabel === issuer.Label)
            ? profile.ID
            : undefined,
      };
    });
  });
  protected readonly canRegister = computed(() => this.session.can('/pb.CA/RegisterProfile'));
}
