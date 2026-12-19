import { TestBed } from '@angular/core/testing';
import { SCOPE_ORG, SCOPE_USER } from 'src/types';
import { currentDateFormat, setDateFormat } from '../../shared/pipes/time';
import { clearStorage, createTestApi, signIn, TestApi, USER_TWO } from '../../testing/test-api';
import {
  DEFAULT_PAGE_SIZE,
  PREF_DATE_FORMAT,
  PREF_PAGE_SIZE,
  PREF_START_PROJECT,
  START_ALL_PROJECTS,
  inForce,
  parseDateFormat,
  parsePageSize,
  startProject,
} from './preferences.model';
import { PreferencesStore } from './preferences.store';

describe('preferences', () => {
  let api: TestApi;

  beforeEach(() => {
    clearStorage();
    api = createTestApi();
    TestBed.configureTestingModule({ providers: [...api.providers] });
  });

  afterEach(() => {
    clearStorage();
    setDateFormat('locale');
  });

  it('reads the stored values it knows and nothing else', () => {
    expect(parsePageSize('50')).toBe(50);
    expect(parsePageSize('40')).toBeUndefined();
    expect(parsePageSize('')).toBeUndefined();
    expect(parsePageSize(undefined)).toBeUndefined();
    expect(parseDateFormat('utc')).toBe('utc');
    expect(parseDateFormat('julian')).toBeUndefined();
    expect(parseDateFormat(undefined)).toBeUndefined();
    // the organization, else the person, else the default
    expect(inForce(100, 50, 25)).toBe(100);
    expect(inForce(undefined, 50, 25)).toBe(50);
    expect(inForce(undefined, undefined, 25)).toBe(25);
    expect(startProject(undefined)).toBeUndefined();
    expect(startProject('')).toBeUndefined();
    expect(startProject(START_ALL_PROJECTS)).toBe('');
    expect(startProject('p1')).toBe('p1');
  });

  it('keeps a value of the person for every organization and one of an organization for it alone', () => {
    signIn(api.user);
    const store = TestBed.inject(PreferencesStore);
    expect(store.pageSize()).toBe(DEFAULT_PAGE_SIZE);
    expect(store.dateFormat()).toBe('locale');
    expect(store.startProject()).toBe('');

    store.set(SCOPE_USER, PREF_PAGE_SIZE, '50');
    store.set(SCOPE_ORG, PREF_PAGE_SIZE, '100');
    store.set(SCOPE_ORG, PREF_START_PROJECT, 'p1');
    expect(store.userPageSize()).toBe(50);
    expect(store.orgPageSize()).toBe(100);
    expect(store.pageSize()).toBe(100);
    expect(store.startProject()).toBe('p1');

    // another organization has the value of the person, and no start project
    signIn(api.user, 'org2');
    expect(store.pageSize()).toBe(50);
    expect(store.orgPageSize()).toBeUndefined();
    expect(store.startProject()).toBe('');

    // back in the first one, taking its value away leaves the one of the person
    signIn(api.user, 'org1');
    expect(store.pageSize()).toBe(100);
    store.set(SCOPE_ORG, PREF_PAGE_SIZE, undefined);
    expect(store.pageSize()).toBe(50);

    // another account in the same browser starts from the defaults
    signIn(api.user, 'org1', 'Owner', 3600_000, USER_TWO);
    expect(store.pageSize()).toBe(DEFAULT_PAGE_SIZE);
    expect(store.startProject()).toBe('');
    // and the first one finds its own again
    signIn(api.user);
    expect(store.pageSize()).toBe(50);
    expect(api.user.getPreference(SCOPE_ORG, PREF_START_PROJECT)).toBe('p1');
  });

  it('applies the format of the times as soon as it changes, and the default after a sign-out', () => {
    signIn(api.user);
    api.user.setPreference(SCOPE_USER, PREF_DATE_FORMAT, 'iso');
    // a session that is restored has its format before a page renders
    const store = TestBed.inject(PreferencesStore);
    expect(currentDateFormat()).toBe('iso');

    store.set(SCOPE_ORG, PREF_DATE_FORMAT, 'utc');
    expect(store.dateFormat()).toBe('utc');
    expect(currentDateFormat()).toBe('utc');
    signIn(api.user, 'org2');
    expect(currentDateFormat()).toBe('iso');

    // a value this console does not know counts as none
    api.user.setPreference(SCOPE_USER, PREF_DATE_FORMAT, 'julian');
    expect(store.dateFormat()).toBe('locale');

    api.user.logout();
    expect(currentDateFormat()).toBe('locale');
  });
});
