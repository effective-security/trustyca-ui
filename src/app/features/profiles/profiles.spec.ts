import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatSelectHarness } from '@angular/material/select/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { RpcError } from '@protobuf-ts/runtime-rpc';
import { ProfilesResponse } from 'src/services/trustyca/protogen/ca';
import { Role_Enum } from 'src/services/trustyca/protogen/orgs';
import { Issuer, IssuerConfig } from 'src/services/trustyca/protogen/pkix';
import { ItemStatus_Enum } from 'src/services/trustyca/protogen/types';
import { CaUnavailableError } from 'src/services/trustyca/rpc/errors';
import { routes } from '../../app.routes';
import { TenantStore } from '../../core/tenant/tenant.store';
import {
  callerScope,
  clearStorage,
  createTestApi,
  ISSUER_CONFIG,
  profile,
  signIn,
  TestApi,
  VIEWER_METHODS,
} from '../../testing/test-api';

const unavailable = () =>
  new CaUnavailableError(new RpcError('CA is not available', 'UNAVAILABLE'));

describe('Profiles', () => {
  let api: TestApi;

  beforeEach(() => {
    clearStorage();
    api = createTestApi();
    TestBed.configureTestingModule({ providers: [provideRouter(routes), ...api.providers] });
    signIn(api.user);
  });

  afterEach(() => clearStorage());

  const flush = async (harness: RouterTestingHarness) => {
    await harness.fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve));
    harness.detectChanges();
    TestBed.inject(ApplicationRef).tick();
  };
  const open = async (path: string) => {
    const harness = await RouterTestingHarness.create(path);
    await flush(harness);
    return harness;
  };
  const url = () => TestBed.inject(Router).url;
  const page = (harness: RouterTestingHarness) => harness.fixture.nativeElement as HTMLElement;
  const texts = (root: ParentNode | null | undefined, selector: string) =>
    Array.from(root?.querySelectorAll(selector) ?? []).map((e) => e.textContent?.trim());
  const click = (root: ParentNode | null | undefined, selector: string) =>
    root?.querySelector<HTMLElement>(selector)?.click();
  const control = (el: HTMLElement, name: string) =>
    el.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[formControlName="${name}"]`);
  const setValue = (el: HTMLElement, name: string, value: string) => {
    const input = control(el, name);
    expect(input).not.toBeNull();
    if (input) {
      input.value = value;
      input.dispatchEvent(new Event('input'));
    }
  };
  const submit = async (h: RouterTestingHarness) => {
    page(h).querySelector('form')?.dispatchEvent(new Event('submit'));
    await flush(h);
  };
  const selectOption = async (h: RouterTestingHarness, selector: string, option: string) => {
    const loader = TestbedHarnessEnvironment.loader(h.fixture);
    const field = await loader.getHarness(MatSelectHarness.with({ selector }));
    await field.open();
    await field.clickOptions({ text: option });
    await field.close();
    await flush(h);
  };
  /** An Active profile that i1 has as its delegated OCSP responder */
  const withResponder = () => {
    api.ca.profiles = [
      ...api.ca.profiles,
      profile({ ID: 'pf5', Label: 'ocsp', IssuerLabel: '*', Usages: ['ocsp signing'] }),
    ];
    api.ca.issuers = api.ca.issuers.map((i) =>
      Issuer.create({
        ...i,
        Config:
          i.ID === 'i1'
            ? IssuerConfig.create({ ...ISSUER_CONFIG, AllowedProfiles: ['ocsp'] })
            : IssuerConfig.create(),
      }),
    );
  };
  const confirmDialog = () => document.querySelector('app-confirm-dialog');
  const snackBar = () => document.querySelector('.mat-mdc-snack-bar-label')?.textContent ?? '';

  describe('list', () => {
    it('gives a clipped cell its own text as the hover title', async () => {
      const el = page(await open('/profiles'));
      const clipped = Array.from(el.querySelectorAll('.row-sub'));
      expect(clipped.length).toBeGreaterThan(0);
      for (const cell of clipped) {
        expect(cell.getAttribute('title')).toBe(cell.textContent?.trim());
      }
    });

    it('lists the profiles of the org with their issuer, scope and status', async () => {
      const h = await open('/profiles');
      const el = page(h);
      expect(api.ca.listProfiles).toHaveBeenCalledWith({
        ProjectID: '',
        IssuerLabel: '',
        Limit: 25,
        Cursor: 'initial',
      });
      expect(texts(el, 'td.primary')).toEqual([
        'serverTLS server certificate',
        'clientTLS client certificate',
        'tenant_caIssuing CA of an org',
        'payments-caCA under the payments root',
      ]);
      expect(el.querySelector('tbody tr')?.textContent).toContain('signing, server auth');
      expect(el.querySelector('tbody tr')?.textContent).toContain('2160h');
      expect(el.querySelector('tbody tr')?.textContent).toContain('Organization');
      expect(el.querySelector('tbody tr')?.textContent).toContain('Active');
      expect(el.querySelectorAll('tbody tr')[2].textContent).toContain('Any allowed issuer');
      expect(el.querySelector('.register-link')).not.toBeNull();
    });

    it('filters by the issuer and clears the filter', async () => {
      const h = await open('/profiles');
      const el = page(h);
      expect(api.ca.listIssuers).not.toHaveBeenCalled();
      await selectOption(h, '.issuer-filter', 'Any allowed issuer');
      expect(api.ca.listIssuers).toHaveBeenCalledTimes(1);
      expect(api.ca.listProfiles).toHaveBeenLastCalledWith(
        expect.objectContaining({ IssuerLabel: '*', Cursor: 'initial' }),
      );
      expect(texts(el, 'td.primary')).toEqual(['tenant_caIssuing CA of an org']);

      await selectOption(h, '.issuer-filter', 'external');
      expect(api.ca.listProfiles).toHaveBeenLastCalledWith(
        expect.objectContaining({ IssuerLabel: 'external' }),
      );
      expect(el.querySelector('app-data-table')?.textContent).toContain(
        'No profile matches the filter',
      );

      click(el, '.clear-filters');
      await flush(h);
      expect(texts(el, 'td.primary').length).toBe(4);
    });

    it('follows the project selection as its scope', async () => {
      const h = await open('/profiles');
      const el = page(h);
      TestBed.inject(TenantStore).selectProject('p1');
      await flush(h);
      expect(api.ca.listProfiles).toHaveBeenLastCalledWith(
        expect.objectContaining({ ProjectID: 'p1', Cursor: 'initial' }),
      );
      expect(texts(el, 'td.primary')).toEqual(['payments-caCA under the payments root']);
      expect(el.querySelector('.panel-header')?.textContent).toContain('under All projects');
    });

    it('asks for the next page with the cursor', async () => {
      api.ca.listProfiles.mockImplementation(async (req) =>
        req.Cursor === 'initial'
          ? ProfilesResponse.create({ Profiles: [profile()], NextPage: { Cursor: 'c2' } })
          : ProfilesResponse.create({ Profiles: [profile({ ID: 'pf9', Label: 'second' })] }),
      );
      const h = await open('/profiles');
      const el = page(h);
      click(el, '.load-more');
      await flush(h);
      expect(api.ca.listProfiles).toHaveBeenLastCalledWith(
        expect.objectContaining({ Cursor: 'c2' }),
      );
      expect(el.querySelectorAll('tbody tr').length).toBe(2);
      expect(el.querySelector('.load-more')).toBeNull();
    });

    it('opens a profile from its row', async () => {
      const h = await open('/profiles');
      click(page(h), 'tbody tr');
      await flush(h);
      expect(url()).toBe('/profiles/pf1');
    });

    it('offers nothing to change to a Viewer', async () => {
      api.auth.scope = callerScope(Role_Enum.Viewer, VIEWER_METHODS);
      signIn(api.user, 'org1', 'Viewer');
      const h = await open('/profiles');
      expect(page(h).querySelector('.register-link')).toBeNull();
      expect(texts(page(h), 'td.primary').length).toBe(4);
    });

    it('shows the unavailable state and retries', async () => {
      api.ca.listProfiles.mockRejectedValueOnce(unavailable());
      const h = await open('/profiles');
      const el = page(h);
      expect(el.querySelector('app-ca-unavailable')).not.toBeNull();
      click(el, 'app-ca-unavailable .retry-button');
      await flush(h);
      expect(el.querySelector('app-ca-unavailable')).toBeNull();
      expect(texts(el, 'td.primary').length).toBe(4);
    });
  });

  describe('details', () => {
    it('shows the definition, with the issuers that use it linked', async () => {
      const h = await open('/profiles/pf1');
      const el = page(h);
      expect(api.ca.getProfile).toHaveBeenCalledWith({ ID: 'pf1' });
      expect(el.querySelector('h1')?.textContent).toBe('server');
      expect(el.querySelector('app-kv-list')?.textContent).toContain('signing, server auth');
      expect(texts(el, '.issuer-list a')).toEqual(['issuing']);
      expect(el.querySelector('.issuer-list a')?.getAttribute('href')).toBe('/issuers/i1');
      expect(texts(el, '.issuer-uses')).toEqual(['Bound by its issuer label']);
      expect(el.querySelector('.edit-link')?.getAttribute('href')).toBe('/profiles/pf1/edit');
      expect(el.querySelector('.duplicate-link')?.getAttribute('href')).toBe(
        '/profiles/register?from=pf1',
      );
      expect(el.querySelector('.extensions-json')).toBeNull();
      expect(el.querySelector('.policies-json')).toBeNull();
    });

    it('shows the extensions and the policies when it has them', async () => {
      api.ca.profiles = [
        profile({
          Extensions: [{ ID: '1.2.3', Critical: false, Value: 'hex:05' }],
          Policies: [{ ID: '1.2.4', Qualifiers: [] }],
          PoliciesCritical: true,
        }),
      ];
      const h = await open('/profiles/pf1');
      const el = page(h);
      expect(el.querySelector('.extensions-json')?.textContent).toContain('"1.2.3"');
      expect(el.querySelector('.policies-json')?.textContent).toContain('"1.2.4"');
    });

    it('offers no change to a Viewer', async () => {
      api.auth.scope = callerScope(Role_Enum.Viewer, VIEWER_METHODS);
      signIn(api.user, 'org1', 'Viewer');
      const h = await open('/profiles/pf1');
      const el = page(h);
      expect(el.querySelector('h1')?.textContent).toBe('server');
      expect(el.querySelector('.edit-link')).toBeNull();
      expect(el.querySelector('.duplicate-link')).toBeNull();
      expect(el.querySelector('.delete-button')).toBeNull();
    });

    it('says when there is no such profile', async () => {
      const h = await open('/profiles/nope');
      expect(page(h).querySelector('app-empty-state')?.textContent).toContain('No such profile');
    });

    it('shows the unavailable state and retries', async () => {
      api.ca.getProfile.mockRejectedValueOnce(unavailable());
      const h = await open('/profiles/pf1');
      const el = page(h);
      click(el, 'app-ca-unavailable .retry-button');
      await flush(h);
      expect(el.querySelector('h1')?.textContent).toBe('server');
    });

    it('blocks deletion until the dependency lookup succeeds', async () => {
      api.ca.listIssuers.mockRejectedValueOnce(unavailable());
      const h = await open('/profiles/pf1');
      const el = page(h);
      expect(el.querySelector<HTMLButtonElement>('.delete-button')?.disabled).toBe(true);
      click(el, '.retry-button');
      await flush(h);
      expect(el.querySelector<HTMLButtonElement>('.delete-button')?.disabled).toBe(false);
    });

    it('asks before deleting, and keeps the profile when the user does not agree', async () => {
      const h = await open('/profiles/pf1');
      click(page(h), '.delete-button');
      await flush(h);
      expect(confirmDialog()?.querySelector('h2')?.textContent).toContain('server');
      expect(confirmDialog()?.textContent).toContain('ca.issuer_cache_ttl');
      click(confirmDialog(), 'mat-dialog-actions button:first-child');
      await flush(h);
      expect(api.ca.deleteProfile).not.toHaveBeenCalled();
      expect(url()).toBe('/profiles/pf1');
    });

    it('deletes a profile in its own project and goes back to the list', async () => {
      const h = await open('/profiles/pf4');
      const tenant = TestBed.inject(TenantStore);
      tenant.rememberProfileIds(api.ca.profiles);
      click(page(h), '.delete-button');
      await flush(h);
      click(confirmDialog(), '.confirm-button');
      await flush(h);
      expect(api.ca.deleteProfile).toHaveBeenCalledWith({ ID: 'pf4', ProjectID: 'p1' });
      expect(url()).toBe('/profiles');
      expect(snackBar()).toContain('payments-ca deleted');
      expect(tenant.hasProfileLabel('payments-ca')).toBe(false);
    });

    it('says that the server keeps a delegated OCSP responder, and shows its refusal', async () => {
      withResponder();
      const h = await open('/profiles/pf5');
      expect(texts(page(h), '.issuer-uses')).toEqual([
        'Allowed by its configuration; Its delegated OCSP responder',
      ]);
      click(page(h), '.delete-button');
      await flush(h);
      const text = confirmDialog()?.textContent;
      expect(text).toContain('set as the delegated OCSP responder of issuing (ID i1).');
      expect(text).toContain(
        'The server refuses a deletion that leaves an issuer without a valid responder.',
      );
      click(confirmDialog(), '.confirm-button');
      await flush(h);
      expect(page(h).querySelector('app-request-error')?.textContent).toContain(
        'is the delegated OCSP responder of issuer issuing (i1)',
      );
      expect(url()).toBe('/profiles/pf5');
      expect(api.ca.profiles.some((p) => p.ID === 'pf5')).toBe(true);
    });

    it('names no issuer that has the responder of its project, in the page and the editor', async () => {
      withResponder();
      api.ca.profiles.push(
        profile({ ID: 'pf6', Label: 'ocsp', Usages: ['ocsp signing'], ProjectID: 'p1' }),
      );
      api.ca.issuers = api.ca.issuers.map((i) =>
        i.ID === 'i1' ? Issuer.create({ ...i, ProjectID: 'p1' }) : i,
      );
      const h = await open('/profiles/pf5');
      expect(texts(page(h), '.issuer-uses')).toEqual(['Allowed by its configuration']);
      await h.navigateByUrl('/profiles/pf5/edit');
      await flush(h);
      expect(page(h).querySelector('.responder-note')).toBeNull();
      await h.navigateByUrl('/profiles/pf6/edit');
      await flush(h);
      expect(page(h).querySelector('.responder-note')?.textContent).toContain('issuing (ID i1)');
    });

    it('deletes the responder of a project when the one of the organization takes its place', async () => {
      withResponder();
      api.ca.profiles.push(
        profile({
          ID: 'pf6',
          Label: 'ocsp',
          IssuerLabel: '*',
          Usages: ['ocsp signing'],
          ProjectID: 'p1',
        }),
      );
      api.ca.issuers = api.ca.issuers.map((i) =>
        i.ID === 'i1' ? Issuer.create({ ...i, ProjectID: 'p1' }) : i,
      );
      const h = await open('/profiles/pf6');
      click(page(h), '.delete-button');
      await flush(h);
      expect(confirmDialog()?.textContent).toContain(
        'unless a profile of the organization with this label takes its place',
      );
      click(confirmDialog(), '.confirm-button');
      await flush(h);
      expect(url()).toBe('/profiles');
      expect(api.ca.profiles.some((p) => p.ID === 'pf6')).toBe(false);
    });

    it('shows the refusal of a delete on the page', async () => {
      api.ca.deleteProfile.mockRejectedValueOnce(
        new RpcError('profile is in use', 'FAILED_PRECONDITION'),
      );
      const h = await open('/profiles/pf1');
      click(page(h), '.delete-button');
      await flush(h);
      click(confirmDialog(), '.confirm-button');
      await flush(h);
      expect(page(h).querySelector('app-request-error')?.textContent).toContain(
        'profile is in use',
      );
      expect(url()).toBe('/profiles/pf1');
    });
  });

  describe('register', () => {
    const fill = (el: HTMLElement) => {
      setValue(el, 'Label', 'web');
      setValue(el, 'IssuerLabel', 'issuing');
      setValue(el, 'Expiry', '720h');
    };

    it('refuses an empty form with the fields named', async () => {
      const h = await open('/profiles/register');
      const el = page(h);
      await submit(h);
      expect(api.ca.registerProfile).not.toHaveBeenCalled();
      expect(texts(el, 'mat-error')).toEqual(
        expect.arrayContaining([
          'A label is required.',
          'An issuer label, or *, is required.',
          'An expiry is required.',
          'Choose the usages, or add a key usage extension (2.5.29.15).',
        ]),
      );
    });

    it('says what is wrong with the durations', async () => {
      const h = await open('/profiles/register');
      const el = page(h);
      fill(el);
      setValue(el, 'Expiry', '30m');
      setValue(el, 'MinExpiry', '1h');
      await submit(h);
      expect(api.ca.registerProfile).not.toHaveBeenCalled();
      expect(texts(el, 'mat-error')).toEqual(
        expect.arrayContaining([
          'At least a minute longer than the backdate.',
          'No longer than the expiry.',
        ]),
      );
    });

    it('registers a new profile in the scope of the form and opens it', async () => {
      const h = await open('/profiles/register');
      const el = page(h);
      fill(el);
      await selectOption(h, '.usages-select', 'server auth');
      setValue(el, 'AllowedExtensions', '2.5.29.17');
      setValue(el, 'MinExpiry', '24h');
      await submit(h);
      expect(api.ca.getProfile).toHaveBeenCalledWith({ ProjectID: '', Label: 'web' });
      expect(api.ca.registerProfile).toHaveBeenCalledTimes(1);
      const req = api.ca.registerProfile.mock.calls[0][0];
      expect(req.ProjectID).toBe('');
      expect(req.Profile).toMatchObject({
        Label: 'web',
        IssuerLabel: 'issuing',
        Expiry: '720h',
        MinExpiry: '24h',
        Backdate: '30m',
        Usages: ['server auth'],
        AllowedExtensions: ['2.5.29.17'],
      });
      const created = api.ca.profiles.find((p) => p.Label === 'web');
      expect(url()).toBe(`/profiles/${created?.ID}`);
      expect(snackBar()).toContain('web registered');
    });

    it('starts in the selected project and suggests the issuers of that scope', async () => {
      TestBed.inject(TenantStore).selectProject('p1');
      const h = await open('/profiles/register');
      const el = page(h);
      expect(el.querySelector('.scope-select')?.textContent).toContain('Payments (p1)');
      const options = Array.from(el.querySelectorAll('datalist option')).map((o) =>
        o.getAttribute('value'),
      );
      expect(options).toEqual(['*', 'external', 'issuing', 'legacy', 'payments-root']);
      fill(el);
      await selectOption(h, '.usages-select', 'signing');
      await submit(h);
      expect(api.ca.registerProfile.mock.calls[0][0].ProjectID).toBe('p1');
    });

    it('prefills the issuer the issuer page names', async () => {
      const h = await open('/profiles/register?issuer=issuing');
      expect(control(page(h), 'IssuerLabel')?.value).toBe('issuing');
    });

    it('asks before replacing a profile of the same scope', async () => {
      const h = await open('/profiles/register');
      const el = page(h);
      fill(el);
      setValue(el, 'Label', 'server');
      await selectOption(h, '.usages-select', 'signing');
      await submit(h);
      expect(confirmDialog()?.querySelector('h2')?.textContent).toContain('server');
      expect(confirmDialog()?.textContent).toContain('ca.issuer_cache_ttl');
      expect(api.ca.registerProfile).not.toHaveBeenCalled();

      click(confirmDialog(), 'mat-dialog-actions button:first-child');
      await flush(h);
      expect(api.ca.registerProfile).not.toHaveBeenCalled();
      expect(url()).toBe('/profiles/register');

      await submit(h);
      click(confirmDialog(), '.confirm-button');
      await flush(h);
      expect(api.ca.registerProfile).toHaveBeenCalledTimes(1);
      expect(url()).toBe('/profiles/pf1');
      expect(snackBar()).toContain('ca.issuer_cache_ttl');
      expect(api.ca.profiles.find((p) => p.ID === 'pf1')?.Expiry).toBe('720h');
    });

    it('does not ask when the label is only taken in the org above the project', async () => {
      TestBed.inject(TenantStore).selectProject('p1');
      const h = await open('/profiles/register');
      const el = page(h);
      fill(el);
      setValue(el, 'Label', 'server');
      await selectOption(h, '.usages-select', 'signing');
      await submit(h);
      expect(confirmDialog()).toBeNull();
      expect(api.ca.registerProfile.mock.calls[0][0].ProjectID).toBe('p1');
    });

    it('shows the refusal of the lookup and sends nothing', async () => {
      api.ca.getProfile.mockRejectedValueOnce(unavailable());
      const h = await open('/profiles/register');
      const el = page(h);
      fill(el);
      await selectOption(h, '.usages-select', 'signing');
      await submit(h);
      expect(api.ca.registerProfile).not.toHaveBeenCalled();
      expect(el.querySelector('.save-error')?.textContent).toContain('CA is not available');
    });

    it('keeps the refusal of the server next to the form', async () => {
      api.ca.registerProfile.mockRejectedValueOnce(
        new RpcError('invalid profile: failed to compile AllowedDns', 'INVALID_ARGUMENT'),
      );
      const h = await open('/profiles/register');
      const el = page(h);
      fill(el);
      await selectOption(h, '.usages-select', 'signing');
      setValue(el, 'AllowedDns', '(');
      await submit(h);
      expect(el.querySelector('.save-error')?.textContent).toContain(
        'failed to compile AllowedDns',
      );
      expect(url()).toBe('/profiles/register');
    });

    it('refuses bad JSON in the extensions with the reason', async () => {
      const h = await open('/profiles/register');
      const el = page(h);
      fill(el);
      await selectOption(h, '.usages-select', 'signing');
      setValue(el, 'Extensions', '[{ "ID": "nope", "Value": "x" }]');
      await submit(h);
      expect(api.ca.registerProfile).not.toHaveBeenCalled();
      expect(texts(el, 'mat-error')).toContain(
        'Extension 1 needs an object identifier in dotted form.',
      );
    });

    it('offers the path length of a CA and the fields of a restricted CSR', async () => {
      const h = await open('/profiles/register');
      const el = page(h);
      expect(control(el, 'MaxPathLen')?.disabled).toBe(true);
      expect(el.querySelector('[formControlName="FieldDns"]')).toBeNull();
      click(el, '.ca-check input');
      click(el, '.restrict-check input');
      await flush(h);
      expect(control(el, 'MaxPathLen')?.disabled).toBe(false);
      expect(el.querySelector('[formControlName="FieldDns"]')).not.toBeNull();
    });
  });

  describe('duplicate', () => {
    it('starts from the profile, with a new label and the same scope', async () => {
      const h = await open('/profiles/register?from=pf4');
      const el = page(h);
      expect(control(el, 'Label')?.value).toBe('');
      expect(control(el, 'IssuerLabel')?.value).toBe('payments-root');
      expect(el.querySelector('.scope-select')?.textContent).toContain('Payments (p1)');
      setValue(el, 'Label', 'payments-ca-2');
      await submit(h);
      const req = api.ca.registerProfile.mock.calls[0][0];
      expect(req.ProjectID).toBe('p1');
      expect(req.Profile).toMatchObject({
        Label: 'payments-ca-2',
        IssuerLabel: 'payments-root',
        Usages: ['cert sign', 'crl sign'],
      });
      expect(api.ca.profiles.length).toBe(5);
    });

    it('leaves the status of a copy to the server', async () => {
      api.ca.profiles = [profile({ Status: ItemStatus_Enum.Inactive })];
      const h = await open('/profiles/register?from=pf1');
      setValue(page(h), 'Label', 'copy');
      await submit(h);
      expect(api.ca.registerProfile.mock.calls[0][0].Profile?.Status).toBe(ItemStatus_Enum.Unknown);
    });

    it('still offers an empty form when the source cannot be read', async () => {
      const h = await open('/profiles/register?from=nope');
      const el = page(h);
      expect(el.querySelector('app-request-error')?.textContent).toContain('profile not found');
      expect(el.querySelector('form')).not.toBeNull();
    });
  });

  describe('edit', () => {
    it('keeps the label and the scope, and saves over the row', async () => {
      const h = await open('/profiles/pf4/edit');
      const el = page(h);
      expect(el.querySelector('h1')?.textContent).toBe('Edit payments-ca');
      expect(control(el, 'Label')?.value).toBe('payments-ca');
      expect(control(el, 'Label')?.disabled).toBe(true);
      expect(el.querySelector('.scope-select')?.getAttribute('aria-disabled')).toBe('true');
      expect(el.querySelector('.sensitive-note')?.textContent).toContain('ca.issuer_cache_ttl');
      setValue(el, 'Description', 'Changed');
      await submit(h);
      expect(api.ca.getProfile).not.toHaveBeenCalledWith(
        expect.objectContaining({ Label: 'payments-ca' }),
      );
      expect(confirmDialog()).toBeNull();
      const req = api.ca.registerProfile.mock.calls[0][0];
      expect(req.ProjectID).toBe('p1');
      expect(req.Profile).toMatchObject({
        Label: 'payments-ca',
        Description: 'Changed',
        Status: ItemStatus_Enum.Active,
      });
      expect(url()).toBe('/profiles/pf4');
      expect(snackBar()).toContain('ca.issuer_cache_ttl');
      expect(page(h).querySelector('.issuer-subject')?.textContent).toBe('Changed');
    });

    it('keeps the form and the refusal after a conflict', async () => {
      api.ca.registerProfile.mockRejectedValueOnce(
        new RpcError('org is not active', 'FAILED_PRECONDITION'),
      );
      const h = await open('/profiles/pf1/edit');
      const el = page(h);
      setValue(el, 'Description', 'Changed');
      await submit(h);
      expect(el.querySelector('.save-error')?.textContent).toContain('org is not active');
      expect(control(el, 'Description')?.value).toBe('Changed');
      expect(url()).toBe('/profiles/pf1/edit');
    });

    it('names the issuers a responder serves, and keeps the draft the server refuses', async () => {
      withResponder();
      const h = await open('/profiles/pf5/edit');
      const el = page(h);
      expect(el.querySelector('.responder-note')?.textContent).toContain('issuing (ID i1)');
      setValue(el, 'Description', 'Changed');
      await selectOption(h, '.usages-select', 'ocsp signing');
      await selectOption(h, '.usages-select', 'signing');
      await submit(h);
      expect(el.querySelector('.save-error')?.textContent).toContain(
        'is the delegated OCSP responder of issuer issuing (i1)',
      );
      expect(control(el, 'Description')?.value).toBe('Changed');
      expect(url()).toBe('/profiles/pf5/edit');
      expect(api.ca.profiles.find((p) => p.ID === 'pf5')?.Usages).toEqual(['ocsp signing']);
    });

    it('says when it could not check the dependent issuers, and checks again', async () => {
      withResponder();
      api.ca.listIssuers.mockRejectedValueOnce(unavailable());
      const h = await open('/profiles/pf5/edit');
      const el = page(h);
      expect(el.querySelector('.dependents-error')?.textContent).toContain(
        'Could not check which issuers depend on the profile',
      );
      expect(el.querySelector('.responder-note')).toBeNull();
      click(el, '.dependents-error .retry-button');
      await flush(h);
      expect(el.querySelector('.dependents-error')).toBeNull();
      expect(el.querySelector('.responder-note')).not.toBeNull();
    });

    it('keeps the issuer suggestions when the responders cannot be read', async () => {
      withResponder();
      api.ca.listProfiles.mockRejectedValueOnce(unavailable());
      const h = await open('/profiles/pf5/edit');
      const el = page(h);
      expect(el.querySelector('.dependents-error')).not.toBeNull();
      expect(el.querySelector('datalist option[value="issuing"]')).not.toBeNull();
      click(el, '.dependents-error .retry-button');
      await flush(h);
      expect(api.ca.listIssuers).toHaveBeenCalledTimes(1);
      expect(el.querySelector('.responder-note')).not.toBeNull();
    });

    it('has no such note for a profile that is no responder', async () => {
      withResponder();
      expect(page(await open('/profiles/pf1/edit')).querySelector('.responder-note')).toBeNull();
    });

    it('offers no form to save over a row it could not read', async () => {
      const h = await open('/profiles/nope/edit');
      const el = page(h);
      expect(el.querySelector('form')).toBeNull();
      expect(el.querySelector('app-request-error')?.textContent).toContain('profile not found');
    });

    it('offers no import when editing', async () => {
      const h = await open('/profiles/pf1/edit');
      expect(page(h).querySelector('.import-button')).toBeNull();
    });

    it('keeps a usage the pickers do not know', async () => {
      api.ca.profiles = [profile({ Usages: ['signing', 'future usage'] })];
      const h = await open('/profiles/pf1/edit');
      await submit(h);
      expect(api.ca.registerProfile.mock.calls[0][0].Profile?.Usages).toEqual([
        'signing',
        'future usage',
      ]);
    });
  });

  describe('import', () => {
    const importFile = async (h: RouterTestingHarness, name: string, content: string) => {
      const input = page(h).querySelector<HTMLInputElement>('.file-input');
      expect(input).not.toBeNull();
      if (input) {
        Object.defineProperty(input, 'files', {
          configurable: true,
          value: [{ name, text: async () => content }],
        });
        input.dispatchEvent(new Event('change'));
      }
      await vi.waitFor(async () => {
        await flush(h);
        expect(
          snackBar().includes('Filled from') || page(h).querySelector('.import-error') !== null,
        ).toBe(true);
      });
    };

    it('fills the form from a template and asks for what the file does not say', async () => {
      const h = await open('/profiles/register');
      const el = page(h);
      await importFile(
        h,
        'server.yaml',
        `---
description: TLS server certificate
expiry: 2160h
backdate: 30m
usages:
  - signing
  - server auth
allowed_extensions:
  - 2.5.29.17 # SAN
`,
      );
      expect(control(el, 'Label')?.value).toBe('server');
      expect(control(el, 'Description')?.value).toBe('TLS server certificate');
      expect(control(el, 'Expiry')?.value).toBe('2160h');
      expect(control(el, 'AllowedExtensions')?.value).toBe('2.5.29.17');
      expect(el.querySelector('.usages-select')?.textContent).toContain('signing, server auth');
      expect(texts(el, 'mat-error')).toContain('An issuer label, or *, is required.');
      expect(api.ca.registerProfile).not.toHaveBeenCalled();
      setValue(el, 'Label', 'web');
      setValue(el, 'IssuerLabel', 'issuing');
      await submit(h);
      expect(api.ca.registerProfile.mock.calls[0][0].Profile).toMatchObject({
        Label: 'web',
        IssuerLabel: 'issuing',
        Usages: ['signing', 'server auth'],
      });
    });

    it('keeps the scope and the issuer the form already has', async () => {
      TestBed.inject(TenantStore).selectProject('p1');
      const h = await open('/profiles/register?issuer=payments-root');
      const el = page(h);
      await importFile(h, 'client.json', '{ "expiry": "24h", "usages": ["client auth"] }');
      expect(control(el, 'IssuerLabel')?.value).toBe('payments-root');
      expect(el.querySelector('.scope-select')?.textContent).toContain('Payments (p1)');
      expect(control(el, 'Label')?.value).toBe('client');
    });

    it('takes the issuer of the file over the one of the form', async () => {
      const h = await open('/profiles/register?issuer=payments-root');
      await importFile(h, 'ocsp.yaml', 'issuer_label: "*"\nexpiry: 168h');
      expect(control(page(h), 'IssuerLabel')?.value).toBe('*');
    });

    it('says why a file was refused and keeps the form as it was', async () => {
      const h = await open('/profiles/register');
      const el = page(h);
      setValue(el, 'Label', 'mine');
      await importFile(h, 'bad.yaml', 'allowed_dnss: x');
      expect(el.querySelector('.import-error')?.textContent).toContain(
        'unknown field: allowed_dnss',
      );
      expect(control(el, 'Label')?.value).toBe('mine');
    });
  });
});
