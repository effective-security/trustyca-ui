import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { PreferenceScope, SCOPE_ORG, SCOPE_USER } from 'src/types';
import { setDateFormat } from '../../shared/pipes/time';
import { APP_USER } from '../api/tokens';
import {
  DEFAULT_DATE_FORMAT,
  DEFAULT_PAGE_SIZE,
  PREF_DATE_FORMAT,
  PREF_PAGE_SIZE,
  PREF_START_PROJECT,
  inForce,
  parseDateFormat,
  parsePageSize,
} from './preferences.model';

/**
 * The preferences of the person signed in, as signals over `AppUser`
 * (DESIGN.md section 8.8): the page size of the lists, the format of the
 * times and the project a session starts in. `AppUser` keeps them per
 * account in the storage of the browser; a value of the organization of
 * the session wins over the one of the person.
 */
@Injectable({ providedIn: 'root' })
export class PreferencesStore {
  private readonly user = inject(APP_USER);
  /** Counts the changes of the user: the preferences are read again after each */
  private readonly changes = signal(0);

  /** The value of the person, for every organization */
  readonly userPageSize = computed(() => parsePageSize(this.read(SCOPE_USER, PREF_PAGE_SIZE)));
  /** The value of the organization of the session, when it has one of its own */
  readonly orgPageSize = computed(() => parsePageSize(this.read(SCOPE_ORG, PREF_PAGE_SIZE)));
  /** The rows a list loads at a time */
  readonly pageSize = computed(() =>
    inForce(this.orgPageSize(), this.userPageSize(), DEFAULT_PAGE_SIZE),
  );

  readonly userDateFormat = computed(() =>
    parseDateFormat(this.read(SCOPE_USER, PREF_DATE_FORMAT)),
  );
  readonly orgDateFormat = computed(() => parseDateFormat(this.read(SCOPE_ORG, PREF_DATE_FORMAT)));
  /** How a time is written */
  readonly dateFormat = computed(() =>
    inForce(this.orgDateFormat(), this.userDateFormat(), DEFAULT_DATE_FORMAT),
  );

  /** The stored start project of the organization: '' to keep the one used last */
  readonly startProject = computed(() => this.read(SCOPE_ORG, PREF_START_PROJECT) ?? '');

  constructor() {
    // the format reaches the pipes and formatTime before the next page renders
    const unsubscribe = this.user.subscribe(() => {
      this.changes.update((n) => n + 1);
      setDateFormat(this.dateFormat());
    });
    inject(DestroyRef).onDestroy(unsubscribe);
    setDateFormat(this.dateFormat());
  }

  /** Stores a preference at its scope; undefined or '' takes it away, so the next one in line applies */
  set(scope: PreferenceScope, key: string, value: string | undefined): void {
    this.user.setPreference(scope, key, value || undefined);
  }

  private read(scope: PreferenceScope, key: string): string | undefined {
    this.changes();
    return this.user.getPreference(scope, key);
  }
}
