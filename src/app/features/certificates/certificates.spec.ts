import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatSelectHarness } from '@angular/material/select/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { RpcError } from '@protobuf-ts/runtime-rpc';
import {
  CertificatesResponse,
  IssuersResponse,
  ProfilesResponse,
} from 'src/services/trustyca/protogen/ca';
import { Role_Enum } from 'src/services/trustyca/protogen/orgs';
import { CertificateStatus_Enum } from 'src/services/trustyca/protogen/pkix';
import { CaUnavailableError } from 'src/services/trustyca/rpc/errors';
import { routes } from '../../app.routes';
import { TenantStore } from '../../core/tenant/tenant.store';
import {
  callerScope,
  certificate,
  clearStorage,
  createTestApi,
  profile,
  signIn,
  TestApi,
  VIEWER_METHODS,
} from '../../testing/test-api';

const DAY_MS = 86_400_000;
const unavailable = () =>
  new CaUnavailableError(new RpcError('CA is not available', 'UNAVAILABLE'));
const inDays = (days: number) => new Date(Date.now() + days * DAY_MS).toISOString();

describe('Certificates', () => {
  let api: TestApi;

  beforeEach(() => {
    clearStorage();
    api = createTestApi();
    api.ca.certificates = [
      certificate({ ID: 'c5', SerialNumber: '77005', Label: 'web-frontend' }),
      certificate({
        ID: 'c4',
        SerialNumber: '77004',
        Subject: 'CN=client.acme.test, O=Acme',
        Profile: 'client',
        NotAfter: inDays(10),
      }),
      certificate({
        ID: 'c3',
        SerialNumber: '77003',
        Subject: 'CN=old.acme.test, O=Acme',
        IKID: 'skid-old',
        Issuer: 'CN=Legacy Issuing CA, O=Acme',
        Status: CertificateStatus_Enum.Revoked,
        NotAfter: inDays(20),
      }),
      certificate({
        ID: 'c2',
        ProjectID: 'p1',
        SerialNumber: '77002',
        Subject: 'CN=Payments Issuing CA, O=Acme',
        IKID: 'root-p1',
        Issuer: 'CN=Payments Root CA, O=Acme',
        Profile: 'payments-ca',
      }),
      certificate({
        ID: 'c1',
        SerialNumber: '77001',
        Subject: 'CN=late.acme.test, O=Acme',
        NotAfter: inDays(-2),
      }),
    ];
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
  const open = async () => {
    const harness = await RouterTestingHarness.create('/certificates');
    await flush(harness);
    return harness;
  };
  const page = (harness: RouterTestingHarness) => harness.fixture.nativeElement as HTMLElement;
  const texts = (root: ParentNode | null | undefined, selector: string) =>
    Array.from(root?.querySelectorAll(selector) ?? []).map((e) =>
      e.textContent?.replace(/\s+/g, ' ').trim(),
    );
  const click = (root: ParentNode | null | undefined, selector: string) =>
    root?.querySelector<HTMLElement>(selector)?.click();
  const column = (el: HTMLElement, index: number) =>
    texts(el, `tbody td:nth-child(${index})`).map((t) => t ?? '');
  const select = (h: RouterTestingHarness, selector: string) =>
    TestbedHarnessEnvironment.loader(h.fixture).getHarness(MatSelectHarness.with({ selector }));
  const choose = async (h: RouterTestingHarness, selector: string, option: string) => {
    const field = await select(h, selector);
    await field.open();
    await field.clickOptions({ text: new RegExp('^' + option) });
    await flush(h);
  };
  const optionTexts = async (h: RouterTestingHarness, selector: string) => {
    const field = await select(h, selector);
    await field.open();
    const options = await field.getOptions();
    const labels = await Promise.all(options.map((o) => o.getText()));
    await field.close();
    return labels.map((t) => t.replace(/\s+/g, ' ').trim());
  };
  const lastRequest = () => api.ca.listCertificates.mock.lastCall?.[0];

  it('lists the certificates of the org, newest first, with their issuer and status', async () => {
    const h = await open();
    const el = page(h);
    expect(api.ca.listCertificates).toHaveBeenCalledWith({
      ProjectID: '',
      IKID: '',
      Profile: '',
      Status: CertificateStatus_Enum.Unknown,
      ExpiringBefore: '',
      Limit: 25,
      Cursor: 'initial',
    });
    expect(texts(el, 'th')).toEqual([
      'Certificate',
      'Issuer',
      'Profile',
      'Serial',
      'Status',
      'Not after',
      'Project',
    ]);
    // the label a client gave, with the subject under it; else the subject
    expect(texts(el, 'td.primary')).toEqual([
      'web-frontendCN=server.acme.test, O=Acme',
      'CN=client.acme.test, O=Acme',
      'CN=old.acme.test, O=Acme',
      'CN=Payments Issuing CA, O=Acme',
      'CN=late.acme.test, O=Acme',
    ]);
    // the label of the issuer, with the name the certificate carries under it
    expect(column(el, 2)).toEqual([
      'issuingCN=Acme Issuing CA, O=Acme',
      'issuingCN=Acme Issuing CA, O=Acme',
      'legacyCN=Legacy Issuing CA, O=Acme',
      'payments-rootCN=Payments Root CA, O=Acme',
      'issuingCN=Acme Issuing CA, O=Acme',
    ]);
    expect(column(el, 3)).toEqual(['server', 'client', 'server', 'payments-ca', 'server']);
    expect(column(el, 4)).toEqual(['77005', '77004', '77003', '77002', '77001']);
    expect(column(el, 7)).toEqual([
      'Organization',
      'Organization',
      'Organization',
      'Payments (p1)',
      'Organization',
    ]);
    expect(el.querySelector('.panel-header')?.textContent).toContain(
      'the organization and its projects',
    );
  });

  it('gives a clipped cell its own text as the hover title', async () => {
    // the label of an issuer is clipped like the name under it: each says what it shows
    const el = page(await open());
    const clipped = Array.from(el.querySelectorAll('.row-clip, .row-sub'));
    expect(clipped.length).toBeGreaterThan(0);
    for (const cell of clipped) {
      expect(cell.getAttribute('title')).toBe(cell.textContent?.trim());
    }
  });

  it('shows what the dates say until the server marks a certificate Expired', async () => {
    const el = page(await open());
    expect(texts(el, 'app-status-chip')).toEqual([
      'Active',
      'Active',
      'Revoked',
      'Active',
      'Expired',
    ]);
    const hints = Array.from(el.querySelectorAll('tbody tr')).map(
      (row) => row.querySelector('.row-hint')?.textContent?.trim() ?? '',
    );
    expect(hints[1]).toMatch(/^expires in /);
    expect(el.querySelectorAll('tbody tr')[1].querySelector('.row-hint.soon')).not.toBeNull();
    // a revoked certificate is not waiting for its expiry
    expect(hints[2]).toBe('');
    expect(hints[4]).toMatch(/^expired .* ago$/);
  });

  it('filters by issuer, profile and status, and clears the filters', async () => {
    const h = await open();
    const el = page(h);
    // an issuer that never signed, pending or upstream, is no choice; a retired one says so
    expect(await optionTexts(h, '.issuer-filter')).toEqual([
      'All issuers',
      'issuing Organization · Active · a1b2c3d4e5f6',
      'legacy Organization · Archived · skid-old',
      'payments-root Payments (p1) · Active · root-p1',
    ]);
    expect(await optionTexts(h, '.profile-filter')).toEqual([
      'All profiles',
      'client',
      'payments-ca',
      'server',
      'tenant_ca',
    ]);
    expect(el.querySelector('.clear-filters')).toBeNull();

    await choose(h, '.issuer-filter', 'legacy');
    expect(lastRequest()).toEqual(expect.objectContaining({ IKID: 'skid-old', Cursor: 'initial' }));
    expect(column(el, 4)).toEqual(['77003']);

    await choose(h, '.issuer-filter', 'All issuers');
    await choose(h, '.profile-filter', 'client');
    expect(lastRequest()).toEqual(expect.objectContaining({ IKID: '', Profile: 'client' }));
    expect(column(el, 4)).toEqual(['77004']);

    await choose(h, '.status-filter', 'Revoked');
    expect(lastRequest()).toEqual(
      expect.objectContaining({ Profile: 'client', Status: CertificateStatus_Enum.Revoked }),
    );
    expect(el.querySelector('app-data-table')?.textContent).toContain(
      'No certificate matches the filters',
    );
    expect(el.querySelector('.issue-first')).toBeNull();

    click(el, '.clear-filters');
    await flush(h);
    expect(lastRequest()).toEqual(
      expect.objectContaining({
        IKID: '',
        Profile: '',
        Status: CertificateStatus_Enum.Unknown,
        ExpiringBefore: '',
      }),
    );
    expect(column(el, 4).length).toBe(5);
    expect(el.querySelector('.clear-filters')).toBeNull();
  });

  it('lists the Active certificates that expire within the window', async () => {
    const h = await open();
    const el = page(h);
    const from = Date.now();
    await choose(h, '.expiry-filter', 'Within 30 days');
    const req = lastRequest();
    expect(req?.Status).toBe(CertificateStatus_Enum.Active);
    const before = Date.parse(req?.ExpiringBefore ?? '');
    expect(before).toBeGreaterThanOrEqual(from + 30 * DAY_MS);
    expect(before).toBeLessThanOrEqual(Date.now() + 30 * DAY_MS);
    // the status the window chose is on the page, and the person may change it
    expect(await (await select(h, '.status-filter')).getValueText()).toBe('Active');
    // the one past its validity is still Active on the server
    expect(column(el, 4)).toEqual(['77004', '77001']);

    await choose(h, '.status-filter', 'Revoked');
    expect(lastRequest()).toEqual(
      expect.objectContaining({
        Status: CertificateStatus_Enum.Revoked,
        ExpiringBefore: req?.ExpiringBefore,
      }),
    );
    expect(column(el, 4)).toEqual(['77003']);

    await choose(h, '.expiry-filter', 'Any time');
    expect(lastRequest()).toEqual(
      expect.objectContaining({ Status: CertificateStatus_Enum.Revoked, ExpiringBefore: '' }),
    );
  });

  it('follows the project selection and drops the filters of the other scope', async () => {
    const h = await open();
    const el = page(h);
    await choose(h, '.issuer-filter', 'legacy');
    await choose(h, '.status-filter', 'Revoked');
    TestBed.inject(TenantStore).selectProject('p1');
    await flush(h);
    expect(lastRequest()).toEqual(
      expect.objectContaining({
        ProjectID: 'p1',
        IKID: '',
        Status: CertificateStatus_Enum.Revoked,
        Cursor: 'initial',
      }),
    );
    click(el, '.clear-filters');
    await flush(h);
    expect(column(el, 4)).toEqual(['77002']);
    expect(el.querySelector('.panel-header')?.textContent).toContain('the project Payments (p1)');
    expect(await optionTexts(h, '.profile-filter')).toEqual([
      'All profiles',
      'client',
      'payments-ca',
      'server',
      'tenant_ca',
    ]);
  });

  it('asks for the next page with the cursor', async () => {
    api.ca.listCertificates.mockImplementation(async (req = {}) =>
      req.Cursor === 'initial'
        ? CertificatesResponse.create({
            Certificates: [certificate({ ID: 'c9' })],
            NextPage: { Cursor: 'c2' },
          })
        : CertificatesResponse.create({ Certificates: [certificate({ ID: 'c8' })] }),
    );
    const h = await open();
    const el = page(h);
    click(el, '.load-more');
    await flush(h);
    expect(lastRequest()).toEqual(expect.objectContaining({ Cursor: 'c2', Limit: 25 }));
    expect(el.querySelectorAll('tbody tr').length).toBe(2);
    expect(el.querySelector('.load-more')).toBeNull();
  });

  describe('page lookups', () => {
    it('requests only new keys and labels, and reuses them across visits', async () => {
      api.ca.listCertificates.mockResolvedValueOnce(
        CertificatesResponse.create({
          Certificates: [
            certificate({ ID: 'c8' }),
            certificate({ ID: 'c7' }),
            certificate({ ID: 'c6', IKID: '', Profile: '' }),
          ],
          NextPage: { Cursor: 'c2' },
        }),
      );
      const h = await open();
      expect(api.ca.listIssuers.mock.calls).toEqual([
        [{ ProjectID: '', IKIDs: ['a1b2c3d4e5f6'], Limit: 500, Cursor: 'initial' }],
      ]);
      expect(api.ca.listProfiles.mock.calls).toEqual([
        [{ ProjectID: '', Labels: ['server'], Limit: 500, Cursor: 'initial' }],
      ]);
      click(page(h), '.load-more');
      await flush(h);
      expect(api.ca.listIssuers.mock.lastCall?.[0].IKIDs).toEqual(['skid-old', 'root-p1']);
      expect(api.ca.listProfiles.mock.lastCall?.[0].Labels).toEqual(['client', 'payments-ca']);
      await h.navigateByUrl('/org/general');
      await h.navigateByUrl('/certificates');
      await flush(h);
      expect(api.ca.listIssuers).toHaveBeenCalledTimes(2);
      expect(api.ca.listProfiles).toHaveBeenCalledTimes(2);
      expect(page(h).querySelector('td a')?.getAttribute('href')).toBe('/profiles/pf1');
    });

    it('opens the current profile without also opening its certificate row', async () => {
      const h = await open();
      click(page(h), 'td a');
      await flush(h);
      expect(TestBed.inject(Router).url).toBe('/profiles/pf1');
      expect(api.ca.getCertificate).not.toHaveBeenCalled();
    });

    it('uses recorded names alone without access to issuer and profile lists', async () => {
      api.auth.scope = callerScope(
        Role_Enum.Viewer,
        VIEWER_METHODS.filter(
          (method) => !['/pb.CA/ListIssuers', '/pb.CA/ListProfiles'].includes(method),
        ),
      );
      signIn(api.user, 'org1', 'Viewer');
      const h = await open();
      expect(api.ca.listIssuers).not.toHaveBeenCalled();
      expect(api.ca.listProfiles).not.toHaveBeenCalled();
      expect(column(page(h), 2)[0]).toBe('CN=Acme Issuing CA, O=Acme');
      expect(column(page(h), 3)[0]).toBe('server');
      expect(await (await select(h, '.issuer-filter')).isDisabled()).toBe(true);
      expect(await (await select(h, '.profile-filter')).isDisabled()).toBe(true);
    });

    it('follows profile cursors and uses the override of each certificate project', async () => {
      api.ca.certificates = [
        certificate(),
        certificate({ ID: 'c2', ProjectID: 'p1' }),
        certificate({ ID: 'c3', ProjectID: 'p2' }),
        certificate({ ID: 'c4', Profile: 'missing' }),
      ];
      api.ca.listProfiles
        .mockResolvedValueOnce(
          ProfilesResponse.create({
            Profiles: [profile()],
            NextPage: { Cursor: 'overrides' },
          }),
        )
        .mockResolvedValueOnce(
          ProfilesResponse.create({
            Profiles: [profile({ ID: 'override', ProjectID: 'p1' })],
          }),
        );
      const h = await open();
      expect(api.ca.listProfiles.mock.calls.map(([req]) => req.Cursor)).toEqual([
        'initial',
        'overrides',
      ]);
      expect(api.ca.listProfiles.mock.lastCall?.[0].Labels).toEqual(['server', 'missing']);
      expect(
        Array.from(page(h).querySelectorAll('tbody tr'), (row) =>
          row.querySelector('td a')?.getAttribute('href'),
        ),
      ).toEqual(['/profiles/pf1', '/profiles/override', '/profiles/pf1', undefined]);
      expect(column(page(h), 3)).toEqual(['server', 'server', 'server', 'missing']);
      await choose(h, '.status-filter', 'Active');
      expect(api.ca.listProfiles).toHaveBeenCalledTimes(2);
    });

    it('does not block rows on a slow lookup or keep its result in a different org', async () => {
      let finish!: (value: ProfilesResponse) => void;
      api.ca.listProfiles.mockImplementationOnce(
        () => new Promise((resolve) => (finish = resolve)),
      );
      const h = await open();
      expect(column(page(h), 3)[0]).toBe('server');
      expect(page(h).querySelector('td a')).toBeNull();
      api.ca.certificates = [];
      signIn(api.user, 'org2');
      await flush(h);
      finish(ProfilesResponse.create({ Profiles: [profile()], NextPage: { Cursor: 'old' } }));
      await flush(h);
      expect(api.ca.listProfiles).toHaveBeenCalledTimes(1);
      expect(TestBed.inject(TenantStore).hasProfileLabel('server')).toBe(false);
    });

    it('follows a continuation for issuer labels without asking for the full list', async () => {
      const [first, ...rest] = api.ca.issuers;
      api.ca.listIssuers
        .mockResolvedValueOnce(
          IssuersResponse.create({ Issuers: [first], NextPage: { Cursor: 'rest' } }),
        )
        .mockResolvedValueOnce(IssuersResponse.create({ Issuers: rest }));
      await open();
      const calls = api.ca.listIssuers.mock.calls.map(([req]) => req);
      expect(calls.map((req) => req.Cursor)).toEqual(['initial', 'rest']);
      expect(calls[1].IKIDs).toEqual(['a1b2c3d4e5f6', 'skid-old', 'root-p1']);
      expect(TestBed.inject(TenantStore).issuerLabel('skid-old')).toBe('legacy');
    });

    it('retries failed lookups without caching partial results', async () => {
      api.ca.listProfiles
        .mockResolvedValueOnce(
          ProfilesResponse.create({
            Profiles: [profile()],
            NextPage: { Cursor: 'more' },
          }),
        )
        .mockRejectedValueOnce(unavailable());
      const h = await open();
      expect(column(page(h), 3)[0]).toBe('server');
      expect(page(h).querySelector('td a')).toBeNull();
      await choose(h, '.status-filter', 'Active');
      expect(api.ca.listProfiles).toHaveBeenCalledTimes(3);
      expect(page(h).querySelector('td a')?.getAttribute('href')).toBe('/profiles/pf1');
    });

    it('loads filter options only on demand and pages the profile filter separately', async () => {
      api.ca.certificates = [];
      const h = await open();
      expect(api.ca.listIssuers).not.toHaveBeenCalled();
      expect(api.ca.listProfiles).not.toHaveBeenCalled();
      api.ca.listProfiles.mockResolvedValueOnce(
        ProfilesResponse.create({
          Profiles: [profile()],
          NextPage: { Cursor: 'next-profiles' },
        }),
      );
      expect(await optionTexts(h, '.profile-filter')).toEqual(['All profiles', 'server']);
      expect(api.ca.listProfiles).toHaveBeenCalledTimes(1);
      expect(api.ca.listIssuers).not.toHaveBeenCalled();
      click(page(h), '.more-profiles');
      await flush(h);
      expect(api.ca.listProfiles.mock.lastCall?.[0].Cursor).toBe('next-profiles');
      expect(await optionTexts(h, '.profile-filter')).toContain('tenant_ca');
      expect(api.ca.listProfiles).toHaveBeenCalledTimes(2);
      expect(page(h).querySelector('.more-profiles')).toBeNull();
    });
  });

  describe('issuer labels', () => {
    /** The list of every issuer fails: the labels come from the keys of the pages alone */
    const withoutIssuerList = () => {
      const lookup = api.ca.listIssuers.getMockImplementation();
      api.ca.listIssuers.mockImplementation(async (req) => {
        if (!req.IKIDs?.length) {
          throw new RpcError('too many issuers', 'RESOURCE_EXHAUSTED');
        }
        return lookup ? lookup(req) : IssuersResponse.create();
      });
    };
    const lookups = () =>
      api.ca.listIssuers.mock.calls.map(([req]) => req).filter((req) => req.IKIDs?.length);

    it('asks for the issuers of a page the console does not know, once', async () => {
      withoutIssuerList();
      api.ca.certificates = [
        ...api.ca.certificates,
        certificate({
          ID: 'c0',
          SerialNumber: '77000',
          IKID: 'key-of-no-issuer',
          Issuer: 'CN=Removed CA, O=Acme',
        }),
      ];
      const h = await open();
      const el = page(h);
      expect(lookups()).toEqual([
        {
          ProjectID: '',
          IKIDs: ['a1b2c3d4e5f6', 'skid-old', 'root-p1', 'key-of-no-issuer'],
          Limit: 500,
          Cursor: 'initial',
        },
      ]);
      // an issuer the organization no longer has is named as the certificate names it
      expect(column(el, 2)).toEqual([
        'issuingCN=Acme Issuing CA, O=Acme',
        'issuingCN=Acme Issuing CA, O=Acme',
        'legacyCN=Legacy Issuing CA, O=Acme',
        'payments-rootCN=Payments Root CA, O=Acme',
        'issuingCN=Acme Issuing CA, O=Acme',
        'CN=Removed CA, O=Acme',
      ]);
      expect(TestBed.inject(TenantStore).issuerLabel('skid-old')).toBe('legacy');

      await choose(h, '.status-filter', 'Active');
      expect(column(el, 4).length).toBe(5);
      expect(lookups().length).toBe(1);
    });

    it('lists the certificates when the issuers cannot be read', async () => {
      api.ca.listIssuers.mockRejectedValue(new RpcError('not allowed', 'PERMISSION_DENIED'));
      const h = await open();
      const el = page(h);
      expect(column(el, 2)).toEqual([
        'CN=Acme Issuing CA, O=Acme',
        'CN=Acme Issuing CA, O=Acme',
        'CN=Legacy Issuing CA, O=Acme',
        'CN=Payments Root CA, O=Acme',
        'CN=Acme Issuing CA, O=Acme',
      ]);
      expect(await optionTexts(h, '.issuer-filter')).toEqual(['All issuers']);
      // the next page asks again
      const asked = lookups().length;
      click(el, '.clear-filters');
      await choose(h, '.status-filter', 'Active');
      expect(lookups().length).toBe(asked + 1);
    });
  });

  it('starts an empty inventory with the way to issue, for who may issue', async () => {
    api.ca.certificates = [];
    const h = await open();
    const el = page(h);
    expect(el.querySelector('app-data-table')?.textContent).toContain('No certificates yet');
    expect(el.querySelector<HTMLAnchorElement>('.issue-first')?.getAttribute('href')).toBe(
      '/certificates/issue',
    );
    expect(el.querySelector('.issue-link')).not.toBeNull();
  });

  it('offers a Viewer the list and nothing to issue', async () => {
    api.auth.scope = callerScope(Role_Enum.Viewer, VIEWER_METHODS);
    signIn(api.user, 'org1', 'Viewer');
    api.ca.certificates = [];
    const h = await open();
    const el = page(h);
    expect(el.querySelector('app-data-table')?.textContent).toContain('No certificates yet');
    expect(el.querySelector('.issue-first')).toBeNull();
    expect(el.querySelector('.issue-link')).toBeNull();
  });

  it('shows the unavailable state and retries', async () => {
    api.ca.listCertificates.mockRejectedValueOnce(unavailable());
    const h = await open();
    const el = page(h);
    expect(el.querySelector('app-ca-unavailable')).not.toBeNull();
    click(el, 'app-ca-unavailable .retry-button');
    await flush(h);
    expect(el.querySelector('app-ca-unavailable')).toBeNull();
    expect(column(el, 4).length).toBe(5);
  });
});
