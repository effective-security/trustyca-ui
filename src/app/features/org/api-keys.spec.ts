import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatCheckboxHarness } from '@angular/material/checkbox/testing';
import { MatDialog } from '@angular/material/dialog';
import { MatSelectHarness } from '@angular/material/select/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { RpcError } from '@protobuf-ts/runtime-rpc';
import { APIKey, Role_Enum } from 'src/services/trustyca/protogen/orgs';
import { ItemStatus_Enum } from 'src/services/trustyca/protogen/types';
import { routes } from '../../app.routes';
import {
  callerScope,
  clearStorage,
  createTestApi,
  signIn,
  TestApi,
  USER_ONE,
} from '../../testing/test-api';

const DAY = 24 * 60 * 60 * 1000;

describe('API keys tab', () => {
  let api: TestApi;

  beforeEach(() => {
    clearStorage();
    api = createTestApi();
    TestBed.configureTestingModule({ providers: [provideRouter(routes), ...api.providers] });
    signIn(api.user);
  });

  afterEach(() => {
    clearStorage();
    Reflect.deleteProperty(navigator, 'clipboard');
  });

  /** Lets the fakes answer and renders the page and the dialogs */
  const flush = async (harness: RouterTestingHarness) => {
    await harness.fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve));
    harness.detectChanges();
    TestBed.inject(ApplicationRef).tick();
  };
  const open = async (path = '/org/api-keys') => {
    const harness = await RouterTestingHarness.create(path);
    await flush(harness);
    return harness;
  };
  const page = (harness: RouterTestingHarness) => harness.fixture.nativeElement as HTMLElement;
  const texts = (root: ParentNode | null | undefined, selector: string) =>
    Array.from(root?.querySelectorAll(selector) ?? []).map((e) =>
      e.textContent?.replace(/\s+/g, ' ').trim(),
    );
  const setValue = (input: Element | null | undefined, value: string) => {
    if (input instanceof HTMLInputElement) {
      input.value = value;
      input.dispatchEvent(new Event('input'));
    }
  };
  const key = (id: string, label: string, more: Partial<APIKey> = {}) =>
    APIKey.create({
      ID: id,
      OrgID: 'org1',
      Label: label,
      Key: `sk_org1_${id}`,
      Scopes: ['org:read'],
      Status: ItemStatus_Enum.Active,
      CreatedAt: '2026-11-02T09:00:00Z',
      ExpiresAt: new Date(Date.now() + 60 * DAY).toISOString(),
      Metadata: [{ Key: 'created_by', Value: USER_ONE.email }],
      ...more,
    });
  const rowOf = (el: HTMLElement, label: string) =>
    Array.from(el.querySelectorAll('tbody tr')).find((tr) => tr.textContent?.includes(label));

  const createDialog = () => document.querySelector('app-create-api-key-dialog');
  const secretDialog = () => document.querySelector('app-api-key-secret-dialog');
  /** Opens Create key and returns what fills its form */
  const form = async (h: RouterTestingHarness) => {
    page(h).querySelector<HTMLButtonElement>('.register-button')?.click();
    await flush(h);
    const loader = TestbedHarnessEnvironment.documentRootLoader(h.fixture);
    return {
      label: (value: string) =>
        setValue(createDialog()?.querySelector('input[formControlName="Label"]'), value),
      scope: (scope: string) =>
        loader.getHarness(
          MatCheckboxHarness.with({
            selector: scope === '*' ? '.scope-all' : `[data-scope="${scope}"]`,
          }),
        ),
      project: () => loader.getHarness(MatSelectHarness.with({ selector: '.scope-select' })),
      expiry: () => loader.getHarness(MatSelectHarness.with({ selector: '.expiry-select' })),
      save: async () => {
        createDialog()?.querySelector('form')?.dispatchEvent(new Event('submit'));
        await flush(h);
        await flush(h);
      },
    };
  };

  it('lists the keys with their scope, scopes, state and use, and never a secret', async () => {
    api.orgs.apiKeys = [
      key('k2', 'issuance-pipeline', {
        ProjectID: 'p1',
        Scopes: ['certs:*', 'ca:read'],
        UsedAt: new Date(Date.now() - 2 * DAY).toISOString(),
        UsedCount: 12,
      }),
      key('k1', 'inventory', { ExpiresAt: new Date(Date.now() - 3 * DAY).toISOString() }),
    ];
    const h = await open();
    const el = page(h);
    expect(api.orgs.listAPIKeys).toHaveBeenCalledWith({
      ProjectID: '',
      Limit: 25,
      Cursor: 'initial',
    });
    expect(texts(el, 'th')).toEqual([
      'Key',
      'Scope',
      'Scopes',
      'Status',
      'Last used',
      'Created',
      '',
    ]);
    const first = rowOf(el, 'issuance-pipeline');
    expect(first?.querySelector('.key-name')?.textContent).toBe('sk_org1_k2');
    expect(texts(first, 'td')[1]).toBe('Payments (p1)');
    expect(texts(first, '.scope-chip')).toEqual(['certs:*', 'ca:read']);
    expect(first?.querySelector('.scope-chip')?.getAttribute('title')).toBe(
      'Certificates: every scope, also the ones added later',
    );
    expect(first?.querySelector('app-status-chip')?.textContent?.trim()).toBe('Active');
    expect(first?.querySelector('.key-expiry')?.textContent).toContain('expires in');
    expect(texts(first, 'td')[4]).toContain('12 sign-ins');
    expect(texts(first, 'td')[5]).toContain(USER_ONE.email);

    const second = rowOf(el, 'inventory');
    expect(texts(second, 'td')[1]).toBe('Organization');
    // the status of the server stays Active: the expiry is what refuses the key
    expect(second?.querySelector('app-status-chip')?.textContent?.trim()).toBe('Expired');
    expect(second?.querySelector('.key-expiry')?.textContent).toContain('expired');
    expect(texts(second, 'td')[4]).toBe('Never');
    expect(el.querySelector('.register-button')?.textContent).toContain('Create key');
  });

  it('follows the selected project and the pages of the server', async () => {
    api.user.setProjectId('p1');
    api.orgs.apiKeys = [
      ...Array.from({ length: 40 }, (_, i) => key(`p${i}`, `job-${i}`, { ProjectID: 'p1' })),
      key('other', 'web-only', { ProjectID: 'p2' }),
    ];
    const h = await open();
    const el = page(h);
    expect(api.orgs.listAPIKeys).toHaveBeenLastCalledWith({
      ProjectID: 'p1',
      Limit: 25,
      Cursor: 'initial',
    });
    expect(el.querySelectorAll('tbody tr')).toHaveLength(25);
    expect(el.querySelector('.panel-header p')?.textContent).toContain(
      'Showing the keys of Payments (p1)',
    );
    el.querySelector<HTMLButtonElement>('.load-more')?.click();
    await flush(h);
    expect(api.orgs.listAPIKeys).toHaveBeenLastCalledWith({
      ProjectID: 'p1',
      Limit: 25,
      Cursor: '25',
    });
    expect(el.querySelectorAll('tbody tr')).toHaveLength(40);
    expect(rowOf(el, 'web-only')).toBeUndefined();
    expect(el.querySelector('.load-more')).toBeNull();
  });

  it('creates a key with the scopes asked for and shows its secret once', async () => {
    const writeText = vi.fn(async (text: string) => void text);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const h = await open();
    const el = page(h);
    const f = await form(h);
    // the form starts with what the server gives a key without scopes
    expect(texts(createDialog(), '.scopes-request code')).toEqual([
      'org:read',
      'project:read',
      'ca:read',
    ]);
    f.label('  issuance-pipeline ');
    await (await f.scope('certs:*')).check();
    // the wildcard holds the scopes of its family: they follow it
    const issue = await f.scope('certs:issue');
    expect(await issue.isChecked()).toBe(true);
    expect(await issue.isDisabled()).toBe(true);
    await (await f.scope('project:read')).uncheck();
    await (await f.project()).clickOptions({ text: 'Payments (p1)' });
    await flush(h);
    expect(texts(createDialog(), '.scopes-request code')).toEqual([
      'org:read',
      'ca:read',
      'certs:*',
    ]);
    const before = Date.now();
    await f.save();

    expect(api.orgs.createAPIKey).toHaveBeenCalledTimes(1);
    const request = api.orgs.createAPIKey.mock.lastCall?.[0];
    expect(request).toMatchObject({
      Label: 'issuance-pipeline',
      ProjectID: 'p1',
      Scopes: ['org:read', 'ca:read', 'certs:*'],
    });
    // 90 days from the request, in the seconds the server parses
    expect(request?.ExpiresAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    const lifetime = Date.parse(request?.ExpiresAt ?? '') - before;
    expect(Math.abs(lifetime - 90 * DAY)).toBeLessThan(60_000);

    // the form is gone, and the secret is in one dialog that only its button closes
    expect(createDialog()).toBeNull();
    expect(document.querySelectorAll('app-api-key-secret-dialog')).toHaveLength(1);
    expect(secretDialog()?.querySelector('.key-name')?.textContent).toBe('sk_org1_100');
    expect(secretDialog()?.querySelector('.key-secret')?.textContent).toBe('secret-of-100');
    expect(secretDialog()?.textContent).toContain('The secret is shown this once');
    expect(TestBed.inject(MatDialog).openDialogs.map((d) => d.disableClose)).toEqual([true]);
    secretDialog()?.querySelector<HTMLButtonElement>('.copy-secret')?.click();
    await flush(h);
    expect(writeText).toHaveBeenCalledWith('secret-of-100');
    expect(secretDialog()?.querySelector('.copy-secret')?.textContent).toContain('Copied');
    // the list behind it has the key already, without the secret
    expect(rowOf(el, 'issuance-pipeline')?.querySelector('.key-name')?.textContent).toBe(
      'sk_org1_100',
    );
    expect(el.textContent).not.toContain('secret-of-100');

    secretDialog()?.querySelector<HTMLButtonElement>('.done-button')?.click();
    await flush(h);
    await flush(h);
    expect(secretDialog()).toBeNull();
    expect(document.body.textContent).not.toContain('secret-of-100');

    // nothing brings it back: the next dialog is an empty form, and the list was read without it
    const again = await form(h);
    expect(secretDialog()).toBeNull();
    expect(createDialog()?.querySelector<HTMLInputElement>('input')?.value).toBe('');
    expect(document.body.textContent).not.toContain('secret-of-100');
    void again;
  });

  it('asks for a label, a scope and a day ahead before it sends anything', async () => {
    const h = await open();
    const f = await form(h);
    await f.save();
    expect(api.orgs.createAPIKey).not.toHaveBeenCalled();
    expect(createDialog()?.querySelector('mat-error')?.textContent).toContain('Enter a label');

    f.label('nightly-audit');
    for (const scope of ['org:read', 'project:read', 'ca:read']) {
      await (await f.scope(scope)).uncheck();
    }
    await flush(h);
    expect(createDialog()?.querySelector('.scopes-request')?.textContent).toContain(
      'Choose at least one scope.',
    );
    await f.save();
    expect(api.orgs.createAPIKey).not.toHaveBeenCalled();

    // everything: one scope in the request, and the others follow it
    await (await f.scope('*')).check();
    expect(await (await f.scope('ca:*')).isDisabled()).toBe(true);
    await (await f.expiry()).clickOptions({ text: 'On a date' });
    await flush(h);
    const day = () => createDialog()?.querySelector('input[type="date"]');
    setValue(day(), '2020-01-01');
    await f.save();
    expect(api.orgs.createAPIKey).not.toHaveBeenCalled();
    expect(createDialog()?.textContent).toContain('Choose a day after today.');

    const ahead = new Date(Date.now() + 10 * DAY);
    const pad = (n: number) => String(n).padStart(2, '0');
    setValue(day(), `${ahead.getFullYear()}-${pad(ahead.getMonth() + 1)}-${pad(ahead.getDate())}`);
    await f.save();
    const request = api.orgs.createAPIKey.mock.lastCall?.[0];
    expect(request).toMatchObject({ Label: 'nightly-audit', ProjectID: '', Scopes: ['*'] });
    // the end of that day, here
    const end = new Date(request?.ExpiresAt ?? '');
    expect([end.getDate(), end.getHours(), end.getMinutes()]).toEqual([ahead.getDate(), 23, 59]);
    expect(secretDialog()).not.toBeNull();
  });

  it('keeps the refusal of the server in the form, and shows no secret', async () => {
    api.orgs.createAPIKey.mockRejectedValueOnce(
      new RpcError('unknown scope: certs:issue', 'INVALID_ARGUMENT'),
    );
    const h = await open();
    const f = await form(h);
    f.label('pipeline');
    await f.save();
    expect(createDialog()?.querySelector('app-request-error')?.textContent).toContain(
      'unknown scope: certs:issue',
    );
    expect(secretDialog()).toBeNull();
    // the form is as it was: sending it again creates the key
    await f.save();
    expect(api.orgs.createAPIKey).toHaveBeenCalledTimes(2);
    expect(secretDialog()?.querySelector('.key-secret')?.textContent).toBe('secret-of-100');
  });

  it('deletes a key at its scope after a confirmation, and again when asked to retry', async () => {
    api.orgs.apiKeys = [
      key('k2', 'issuance-pipeline', { ProjectID: 'p1', UsedCount: 3 }),
      key('k1', 'inventory'),
    ];
    const h = await open();
    const el = page(h);
    const confirmDialog = () => document.querySelector('app-confirm-dialog');
    const remove = async (label: string) => {
      rowOf(el, label)?.querySelector<HTMLButtonElement>('.delete-key')?.click();
      await flush(h);
    };
    const answer = async (selector: string) => {
      confirmDialog()?.querySelector<HTMLButtonElement>(selector)?.click();
      await flush(h);
      await flush(h);
    };

    await remove('issuance-pipeline');
    expect(confirmDialog()?.textContent).toContain('Delete the API key issuance-pipeline?');
    expect(confirmDialog()?.textContent).toContain('issuance-pipeline · Payments (p1)');
    expect(confirmDialog()?.textContent).toContain('The key signed in 3 times');
    await answer('mat-dialog-actions button:not(.confirm-button)');
    expect(api.orgs.deleteAPIKey).not.toHaveBeenCalled();

    await remove('issuance-pipeline');
    await answer('.confirm-button');
    expect(api.orgs.deleteAPIKey).toHaveBeenCalledWith({ ID: 'k2', ProjectID: 'p1' });
    expect(rowOf(el, 'issuance-pipeline')).toBeUndefined();
    expect(rowOf(el, 'inventory')).toBeDefined();

    // the server did not answer: Retry sends the same request, without asking again
    api.orgs.deleteAPIKey.mockRejectedValueOnce(
      new RpcError('upstream connect error', 'UNAVAILABLE'),
    );
    await remove('inventory');
    expect(confirmDialog()?.textContent).toContain('The key never signed in.');
    await answer('.confirm-button');
    expect(rowOf(el, 'inventory')).toBeDefined();
    const retry = document.querySelector<HTMLButtonElement>('.error-snackbar button');
    expect(retry?.textContent?.trim()).toBe('Retry');
    retry?.click();
    await flush(h);
    await flush(h);
    expect(confirmDialog()).toBeNull();
    expect(api.orgs.deleteAPIKey).toHaveBeenCalledTimes(3);
    expect(api.orgs.deleteAPIKey).toHaveBeenLastCalledWith({ ID: 'k1', ProjectID: '' });
    expect(rowOf(el, 'inventory')).toBeUndefined();
    expect(el.textContent).toContain('No API key yet');
  });

  it('offers a reader the list alone', async () => {
    api.orgs.apiKeys = [key('k1', 'inventory')];
    api.auth.scope = callerScope(Role_Enum.Admin, ['/pb.Orgs/GetOrg', '/pb.Orgs/ListAPIKeys']);
    const h = await open();
    const el = page(h);
    expect(rowOf(el, 'inventory')).toBeDefined();
    expect(el.querySelector('.register-button')).toBeNull();
    expect(el.querySelector('.delete-key')).toBeNull();
    expect(texts(el, 'th')).not.toContain('');
  });

  it('does not request the list on a direct link without access', async () => {
    api.auth.scope = callerScope(Role_Enum.Viewer, ['/pb.Orgs/GetOrg']);
    const h = await open();
    expect(api.orgs.listAPIKeys).not.toHaveBeenCalled();
    expect(page(h).textContent).toContain('does not allow you to view API keys');
  });
});
