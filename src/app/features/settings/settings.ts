import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import { PreferenceScope, SCOPE_ORG, SCOPE_USER } from 'src/types';
import { STORAGE } from '../../core/api/tokens';
import { AuthStore } from '../../core/auth/auth.store';
import {
  DEFAULT_DATE_FORMAT,
  DEFAULT_PAGE_SIZE,
  DateFormat,
  PAGE_SIZES,
  PREF_DATE_FORMAT,
  PREF_PAGE_SIZE,
  PREF_START_PROJECT,
  START_ALL_PROJECTS,
} from '../../core/preferences/preferences.model';
import { PreferencesStore } from '../../core/preferences/preferences.store';
import { TenantStore } from '../../core/tenant/tenant.store';
import { PageHeading } from '../../shared/page-heading/page-heading';
import { DATE_FORMAT_VALUES, formatTime } from '../../shared/pipes/time';

/** What a date format is called, next to the moment the page opened written with it */
const DATE_FORMAT_NAMES: Record<DateFormat, string> = {
  locale: 'Local time, in words',
  iso: 'Local time, in numbers',
  utc: 'UTC, in numbers',
};

/**
 * Settings (DESIGN.md section 8.8): how many rows a list loads, how a
 * time is written and the project a session starts in. A value of the
 * person holds in every organization; the organization of the session may
 * have its own. A change applies at once: there is nothing to save.
 */
@Component({
  selector: 'app-settings',
  imports: [MatFormFieldModule, MatSelectModule, PageHeading],
  template: `<app-page-heading
      title="Settings"
      description="How the console shows things to you. A change applies at once."
    />
    <section class="panel" aria-labelledby="defaults-title">
      <header class="panel-header">
        <div>
          <h2 id="defaults-title">Your defaults</h2>
          <p>In every organization, unless it has a setting of its own below.</p>
        </div>
      </header>
      <div class="settings-form">
        <mat-form-field appearance="outline" subscriptSizing="dynamic">
          <mat-label>Rows per page</mat-label>
          <mat-select
            class="user-page-size"
            [value]="prefs.userPageSize() ?? defaultPageSize"
            (selectionChange)="set(user, pageSizeKey, $event.value, defaultPageSize)"
          >
            @for (size of pageSizes; track size) {
              <mat-option [value]="size">{{ size }}</mat-option>
            }
          </mat-select>
          <mat-hint>What a list loads at a time; Load more brings the next rows.</mat-hint>
        </mat-form-field>
        <mat-form-field appearance="outline" subscriptSizing="dynamic">
          <mat-label>Dates and times</mat-label>
          <mat-select
            class="user-date-format"
            [value]="prefs.userDateFormat() ?? defaultDateFormat"
            (selectionChange)="set(user, dateFormatKey, $event.value, defaultDateFormat)"
          >
            @for (format of dateFormats; track format.value) {
              <mat-option [value]="format.value">{{ format.label }}</mat-option>
            }
          </mat-select>
          <mat-hint>Durations such as "expires in 12 days" stay as they are.</mat-hint>
        </mat-form-field>
      </div>
    </section>

    <section class="panel" aria-labelledby="org-settings-title">
      <header class="panel-header">
        <div>
          <h2 id="org-settings-title">In {{ orgName() }}</h2>
          <p>Only while you work in this organization.</p>
        </div>
      </header>
      <div class="settings-form">
        <mat-form-field appearance="outline" subscriptSizing="dynamic">
          <mat-label>Start in</mat-label>
          <mat-select
            class="start-project"
            [value]="prefs.startProject()"
            (selectionChange)="set(org, startProjectKey, $event.value, '')"
          >
            <mat-option value="">The project I used last</mat-option>
            @if (tenant.hasOrgWideRole()) {
              <mat-option [value]="allProjects">All projects</mat-option>
            }
            @if (tenant.selectableProjects().length) {
              <mat-optgroup label="Projects">
                @for (project of tenant.selectableProjects(); track project.ID) {
                  <mat-option [value]="project.ID">{{ project.Name || project.Alias }}</mat-option>
                }
              </mat-optgroup>
            }
            @if (missingProject(); as id) {
              <mat-option [value]="id">A project that is not available any more</mat-option>
            }
          </mat-select>
          <mat-hint>The project selected when you sign in or switch to this organization.</mat-hint>
        </mat-form-field>
        <mat-form-field appearance="outline" subscriptSizing="dynamic">
          <mat-label>Rows per page</mat-label>
          <mat-select
            class="org-page-size"
            [value]="prefs.orgPageSize() ?? 0"
            (selectionChange)="set(org, pageSizeKey, $event.value, 0)"
          >
            <mat-option [value]="0"
              >My default ({{ prefs.userPageSize() ?? defaultPageSize }})</mat-option
            >
            @for (size of pageSizes; track size) {
              <mat-option [value]="size">{{ size }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <mat-form-field appearance="outline" subscriptSizing="dynamic">
          <mat-label>Dates and times</mat-label>
          <mat-select
            class="org-date-format"
            [value]="prefs.orgDateFormat() ?? ''"
            (selectionChange)="set(org, dateFormatKey, $event.value, '')"
          >
            <mat-option value="">My default</mat-option>
            @for (format of dateFormats; track format.value) {
              <mat-option [value]="format.value">{{ format.label }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
      </div>
      <p class="panel-note settings-now">
        Now in {{ orgName() }}: {{ prefs.pageSize() }} rows per page, and this moment reads
        <strong>{{ sample() }}</strong
        >.
      </p>
    </section>
    <p class="settings-storage">
      @if (remembered) {
        Your settings are kept in this browser, for your account. Another browser has its own.
      } @else {
        Your settings are kept in this tab until it closes: sign in with "Remember me" to keep them
        in this browser.
      }
    </p>`,
  styles: `
    :host {
      display: grid;
      gap: 20px;
    }
    .settings-form {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
      gap: 16px;
      padding: 20px 24px 24px;
      max-width: 860px;
    }
    .settings-now {
      padding-top: 0;
    }
    .settings-storage {
      margin: 0;
      font-size: 11px;
      color: var(--muted);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Settings {
  private readonly session = inject(AuthStore);
  protected readonly prefs = inject(PreferencesStore);
  protected readonly tenant = inject(TenantStore);
  protected readonly remembered = inject(STORAGE).persistedStorageEnabled;
  protected readonly user = SCOPE_USER;
  protected readonly org = SCOPE_ORG;
  protected readonly pageSizeKey = PREF_PAGE_SIZE;
  protected readonly dateFormatKey = PREF_DATE_FORMAT;
  protected readonly startProjectKey = PREF_START_PROJECT;
  protected readonly pageSizes = PAGE_SIZES;
  protected readonly defaultPageSize = DEFAULT_PAGE_SIZE;
  protected readonly defaultDateFormat = DEFAULT_DATE_FORMAT;
  protected readonly allProjects = START_ALL_PROJECTS;
  /** The moment the page opened, which the formats are shown with */
  private readonly now = new Date();
  protected readonly dateFormats = DATE_FORMAT_VALUES.map((value) => ({
    value,
    label: `${formatTime(this.now, 'medium', value)} · ${DATE_FORMAT_NAMES[value]}`,
  }));
  protected readonly sample = computed(() =>
    formatTime(this.now, 'medium', this.prefs.dateFormat()),
  );

  protected readonly orgName = computed(() => {
    const org = this.session.org();
    return org ? org.Name || org.Alias : 'this organization';
  });

  /** The stored start project when the organization does not offer it any more, to show what is set */
  protected readonly missingProject = computed(() => {
    const id = this.prefs.startProject();
    const offered =
      !id ||
      id === START_ALL_PROJECTS ||
      this.tenant.projects.isLoading() ||
      this.tenant.selectableProjects().some((p) => p.ID === id);
    return offered ? '' : id;
  });

  /** Stores the choice; the value that means "the default" takes the preference away */
  protected set(
    scope: PreferenceScope,
    key: string,
    value: string | number,
    unset: string | number,
  ): void {
    this.prefs.set(scope, key, value === unset ? undefined : String(value));
  }
}
