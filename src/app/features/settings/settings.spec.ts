import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatSelectHarness } from '@angular/material/select/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { SCOPE_ORG, SCOPE_USER } from 'src/types';
import { routes } from '../../app.routes';
import { setDateFormat } from '../../shared/pipes/time';
import { clearStorage, createTestApi, signIn, TestApi } from '../../testing/test-api';

describe('Settings page', () => {
  let api: TestApi;

  beforeEach(() => {
    clearStorage();
    api = createTestApi();
    TestBed.configureTestingModule({ providers: [provideRouter(routes), ...api.providers] });
    signIn(api.user);
  });

  afterEach(() => {
    clearStorage();
    setDateFormat('locale');
  });

  /** Lets the fakes answer and renders the page */
  const flush = async (harness: RouterTestingHarness) => {
    await harness.fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve));
    harness.detectChanges();
    TestBed.inject(ApplicationRef).tick();
  };
  const open = async () => {
    const harness = await RouterTestingHarness.create('/settings');
    await flush(harness);
    return harness;
  };
  const page = (harness: RouterTestingHarness) => harness.fixture.nativeElement as HTMLElement;
  const select = (h: RouterTestingHarness, selector: string) =>
    TestbedHarnessEnvironment.loader(h.fixture).getHarness(MatSelectHarness.with({ selector }));
  const choose = async (h: RouterTestingHarness, selector: string, text: string | RegExp) => {
    await (await select(h, selector)).clickOptions({ text });
    await flush(h);
  };
  const options = async (h: RouterTestingHarness, selector: string) => {
    const list = await select(h, selector);
    await list.open();
    const texts = await Promise.all((await list.getOptions()).map((o) => o.getText()));
    await list.close();
    return texts;
  };
  const now = (h: RouterTestingHarness) =>
    page(h).querySelector('.settings-now')?.textContent?.replace(/\s+/g, ' ').trim();

  it('starts from the defaults and says where the settings are kept', async () => {
    const h = await open();
    const el = page(h);
    expect(el.querySelector('h1')?.textContent).toBe('Settings');
    expect(await (await select(h, '.user-page-size')).getValueText()).toBe('25');
    expect(await (await select(h, '.user-date-format')).getValueText()).toContain(
      'Local time, in words',
    );
    expect(await (await select(h, '.start-project')).getValueText()).toBe(
      'The project I used last',
    );
    expect(await (await select(h, '.org-page-size')).getValueText()).toBe('My default (25)');
    expect(await (await select(h, '.org-date-format')).getValueText()).toBe('My default');
    expect(el.querySelector('#org-settings-title')?.textContent).toBe('In Acme');
    expect(now(h)).toContain('Now in Acme: 25 rows per page');
    // the session of the test did not ask to be remembered
    expect(el.querySelector('.settings-storage')?.textContent).toContain(
      'kept in this tab until it closes',
    );
    // the active projects of the org, and every project for a member of the org itself
    expect(await options(h, '.start-project')).toEqual([
      'The project I used last',
      'All projects',
      'Payments (p1)',
      'Web (p2)',
    ]);
  });

  it('loads the lists with the rows asked for: the value of the organization, else of the person', async () => {
    const h = await open();
    await choose(h, '.user-page-size', '50');
    expect(api.user.getPreference(SCOPE_USER, 'pageSize')).toBe('50');
    expect(await (await select(h, '.org-page-size')).getValueText()).toBe('My default (50)');
    expect(now(h)).toContain('50 rows per page');

    await h.navigateByUrl('/org/api-keys');
    await flush(h);
    expect(api.orgs.listAPIKeys).toHaveBeenLastCalledWith({
      ProjectID: '',
      Limit: 50,
      Cursor: 'initial',
    });

    await h.navigateByUrl('/settings');
    await flush(h);
    await choose(h, '.org-page-size', '100');
    expect(api.user.getPreference(SCOPE_ORG, 'pageSize')).toBe('100');
    expect(api.user.getPreference(SCOPE_USER, 'pageSize')).toBe('50');
    expect(now(h)).toContain('100 rows per page');
    await h.navigateByUrl('/org/api-keys');
    await flush(h);
    expect(api.orgs.listAPIKeys).toHaveBeenLastCalledWith({
      ProjectID: '',
      Limit: 100,
      Cursor: 'initial',
    });

    // back to the defaults: nothing stays stored
    await h.navigateByUrl('/settings');
    await flush(h);
    await choose(h, '.org-page-size', /^My default/);
    await choose(h, '.user-page-size', '25');
    expect(api.user.getPreferences(SCOPE_ORG)).toEqual({});
    expect(api.user.getPreferences(SCOPE_USER)).toEqual({});
    expect(now(h)).toContain('25 rows per page');
  });

  it('writes the times as asked for, on the pages opened next', async () => {
    const h = await open();
    await choose(h, '.user-date-format', /UTC, in numbers/);
    expect(api.user.getPreference(SCOPE_USER, 'dateFormat')).toBe('utc');
    expect(now(h)).toMatch(/this moment reads \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC\.$/);

    // the org of the fake was created on 2026-09-01T09:00:00Z
    await h.navigateByUrl('/org/general');
    await flush(h);
    expect(page(h).querySelector('.kv-list')?.textContent).toContain('2026-09-01 09:00 UTC');

    // the organization may read them another way
    await h.navigateByUrl('/settings');
    await flush(h);
    await choose(h, '.org-date-format', /Local time, in words/);
    expect(api.user.getPreference(SCOPE_ORG, 'dateFormat')).toBe('locale');
    expect(now(h)).not.toContain('UTC');
    await h.navigateByUrl('/org/general');
    await flush(h);
    expect(page(h).querySelector('.kv-list')?.textContent).toContain('Sep 1, 2026');
  });

  it('keeps the project a session starts in, for this organization', async () => {
    const h = await open();
    await choose(h, '.start-project', 'Payments (p1)');
    expect(api.user.getPreference(SCOPE_ORG, 'startProject')).toBe('p1');
    // the choice is for the next session: the selection of this one stays
    expect(api.user.projectId).toBe('');
    await choose(h, '.start-project', 'All projects');
    expect(api.user.getPreference(SCOPE_ORG, 'startProject')).toBe('*');
    await choose(h, '.start-project', 'The project I used last');
    expect(api.user.getPreference(SCOPE_ORG, 'startProject')).toBeUndefined();
  });

  it('shows a start project the organization does not offer any more', async () => {
    api.user.setPreference(SCOPE_ORG, 'startProject', 'p3');
    const h = await open();
    // Legacy is inactive: the selector of the console does not offer it
    expect(await (await select(h, '.start-project')).getValueText()).toBe(
      'A project that is not available any more',
    );
    await choose(h, '.start-project', 'Web (p2)');
    expect(api.user.getPreference(SCOPE_ORG, 'startProject')).toBe('p2');
    expect(await options(h, '.start-project')).not.toContain(
      'A project that is not available any more',
    );
  });
});
