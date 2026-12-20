import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { RpcError } from '@protobuf-ts/runtime-rpc';
import { CertificatesResponse, SummaryResponse } from 'src/services/trustyca/protogen/ca';
import { Role_Enum } from 'src/services/trustyca/protogen/orgs';
import { Event as AuditEvent, EventType_Enum } from 'src/services/trustyca/protogen/types';
import {
  AuthorityType_Enum,
  CertificateStatus_Enum,
  Crl,
  IssuerStatus_Enum,
} from 'src/services/trustyca/protogen/pkix';
import { CaUnavailableError } from 'src/services/trustyca/rpc/errors';
import { routes } from '../../app.routes';
import { TenantStore } from '../../core/tenant/tenant.store';
import { NotifyService } from '../../shared/notify/notify';
import {
  callerScope,
  certificate,
  clearStorage,
  createTestApi,
  issuer,
  signIn,
  TestApi,
  upstreamIssuer,
  VIEWER_METHODS,
} from '../../testing/test-api';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const inHours = (hours: number) => new Date(Date.now() + hours * HOUR).toISOString();
const inDays = (days: number) => new Date(Date.now() + days * DAY).toISOString();

/** The key of the org-wide issuer `issuing` of the fake */
const ISSUING = 'a1b2c3d4e5f6';
/** The key of `payments-root`, the issuer of the project p1 */
const PAYMENTS = 'root-p1';

const crl = (IKID: string, Number: string, nextInHours: number) =>
  Crl.create({
    ID: 'crl-' + IKID,
    OrgID: 'org1',
    IKID,
    Number,
    ThisUpdate: inHours(nextInHours - 48),
    NextUpdate: inHours(nextInHours),
  });

/** The counts of a server: one CRL of two is to renew unless told otherwise */
const summary = (over: Partial<SummaryResponse> = {}) =>
  SummaryResponse.create({
    At: '2026-12-19T12:00:00Z',
    Issuers: [
      { Status: IssuerStatus_Enum.Pending, Count: 1 },
      { Status: IssuerStatus_Enum.Active, Count: 2 },
      { Status: IssuerStatus_Enum.Archived, Count: 1 },
      { Status: IssuerStatus_Enum.Destroyed, Count: 0 },
      { Status: IssuerStatus_Enum.External, Count: 0 },
    ],
    Certificates: [
      { Status: CertificateStatus_Enum.Active, Count: 1240 },
      { Status: CertificateStatus_Enum.Expired, Count: 12 },
      { Status: CertificateStatus_Enum.Revoked, Count: 4 },
    ],
    Expiring: [
      { Days: 7, Count: 1 },
      { Days: 30, Count: 2 },
      { Days: 90, Count: 31 },
    ],
    Crls: { Issuers: 2, Current: 1, Due: 0, Overdue: 0, Missing: 1 },
    ...over,
  });

describe('Dashboard', () => {
  let api: TestApi;

  beforeEach(() => {
    clearStorage();
    api = createTestApi();
    // issuing has a current CRL, payments-root has none yet
    api.ca.crls = [crl(ISSUING, '3', 40)];
    api.ca.certificates = [
      certificate({ ID: 'c1', Label: 'web-frontend' }),
      certificate({ ID: 'c2', Label: 'late', NotAfter: inDays(20) }),
      certificate({
        ID: 'c3',
        Label: '',
        Subject: 'CN=pay.acme.test, O=Acme',
        ProjectID: 'p1',
        IKID: PAYMENTS,
        Issuer: 'CN=Payments Root, O=Acme',
        NotAfter: inDays(3),
      }),
      certificate({ ID: 'c4', Label: 'gone', Status: CertificateStatus_Enum.Revoked }),
    ];
    api.ca.getSummary.mockImplementation(async () => summary());
    TestBed.configureTestingModule({ providers: [provideRouter(routes), ...api.providers] });
    signIn(api.user);
  });

  afterEach(() => {
    clearStorage();
    vi.restoreAllMocks();
  });

  const flush = async (harness: RouterTestingHarness) => {
    await harness.fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve));
    harness.detectChanges();
    TestBed.inject(ApplicationRef).tick();
  };
  const open = async () => {
    const harness = await RouterTestingHarness.create('/dashboard');
    await flush(harness);
    return harness;
  };
  const page = (harness: RouterTestingHarness) => harness.fixture.nativeElement as HTMLElement;
  const text = (root: ParentNode | null | undefined, selector: string) =>
    root?.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const texts = (root: ParentNode | null | undefined, selector: string) =>
    Array.from(root?.querySelectorAll(selector) ?? []).map((e) =>
      (e.textContent ?? '').replace(/\s+/g, ' ').trim(),
    );
  const tile = (el: HTMLElement, key: string) => el.querySelector<HTMLElement>('.tile-' + key);
  const unimplemented = () => new RpcError('unknown method GetSummary', 'UNIMPLEMENTED');
  const withoutSummary = () => api.ca.getSummary.mockRejectedValue(unimplemented());

  describe('the tiles', () => {
    it('show the counts of the server for the organization, with their time', async () => {
      const el = page(await open());
      expect(text(el, 'h1')).toBe('Dashboard');
      expect(texts(el, '.metric-title')).toEqual([
        'Issuers',
        'Certificates',
        'Expiring',
        'Revoked',
        'CRLs',
      ]);
      expect(text(tile(el, 'issuers'), '.metric-value')).toBe('2');
      expect(text(tile(el, 'issuers'), '.metric-detail')).toBe('1 pending · 1 archived');
      expect(text(tile(el, 'certificates'), '.metric-value')).toBe('1240');
      expect(text(tile(el, 'certificates'), '.metric-detail')).toBe('12 expired');
      expect(text(tile(el, 'expiring'), '.metric-value')).toBe('2');
      expect(text(tile(el, 'expiring'), '.metric-detail')).toBe('1 within 7 days · 31 within 90');
      expect(text(tile(el, 'revoked'), '.metric-value')).toBe('4');
      expect(text(tile(el, 'crls'), '.metric-value')).toBe('1');
      expect(text(tile(el, 'crls'), '.metric-detail')).toBe('1 of 2 current · 1 without one');
      // what waits is marked: a pending issuer, a certificate within a week, a missing CRL
      expect(texts(el, '.metric-card.attention .metric-title')).toEqual([
        'Issuers',
        'Expiring',
        'CRLs',
      ]);
      expect(tile(el, 'certificates')?.getAttribute('href')).toBe('/certificates');
      expect(tile(el, 'crls')?.getAttribute('href')).toBe('/revocation');
      expect(text(el, '.counts-note')).toMatch(
        /^Counted by the server at .+\. They are of the organization, org-wide and in every project you read\.$/,
      );
      expect(api.ca.getSummary).toHaveBeenCalledExactlyOnceWith({ ProjectID: '' });
      // the counts are the server's: the two lists of the charts are read, none to count
      expect(api.ca.listCertificates).toHaveBeenCalledTimes(2);
      expect(api.ca.listRevokedCertificates).not.toHaveBeenCalled();
    });

    it('are of the selected project', async () => {
      TestBed.inject(TenantStore).selectProject('p1');
      const el = page(await open());
      expect(api.ca.getSummary).toHaveBeenCalledExactlyOnceWith({ ProjectID: 'p1' });
      expect(api.ca.listCertificates).toHaveBeenCalledWith(
        expect.objectContaining({ ProjectID: 'p1', Status: CertificateStatus_Enum.Active }),
      );
      expect(text(el, '.counts-note')).toContain('They are of the project ');
    });

    it('are read again when the project changes and on Refresh', async () => {
      const harness = await open();
      TestBed.inject(TenantStore).selectProject('p1');
      await flush(harness);
      expect(api.ca.getSummary).toHaveBeenLastCalledWith({ ProjectID: 'p1' });
      api.ca.getSummary.mockImplementation(async () =>
        summary({ Certificates: [{ Status: CertificateStatus_Enum.Active, Count: 7 }] }),
      );
      page(harness).querySelector<HTMLElement>('.refresh-button')?.click();
      await flush(harness);
      expect(api.ca.getSummary).toHaveBeenCalledTimes(3);
      expect(text(tile(page(harness), 'certificates'), '.metric-value')).toBe('7');
    });

    it('are derived from the lists for a server without the summary', async () => {
      withoutSummary();
      const el = page(await open());
      // issuing and payments-root are Active, external is Pending, legacy Archived
      expect(text(tile(el, 'issuers'), '.metric-value')).toBe('2');
      expect(text(tile(el, 'issuers'), '.metric-detail')).toBe('1 pending · 1 archived');
      expect(text(tile(el, 'certificates'), '.metric-value')).toBe('3');
      expect(text(tile(el, 'certificates'), '.metric-detail')).toBe('Of every issuer of the scope');
      expect(text(tile(el, 'expiring'), '.metric-value')).toBe('2');
      expect(text(tile(el, 'expiring'), '.metric-detail')).toBe('1 within 7 days · 2 within 90');
      expect(text(tile(el, 'revoked'), '.metric-value')).toBe('1');
      // payments-root has no CRL yet; legacy has ended and publishes none
      expect(text(tile(el, 'crls'), '.metric-value')).toBe('1');
      expect(text(tile(el, 'crls'), '.metric-detail')).toBe('1 of 2 current · 1 without one');
      expect(text(el, '.counts-note')).toContain(
        'Counted from the first page of each list: a number with + is at least that.',
      );
      expect(api.ca.listRevokedCertificates).toHaveBeenCalledExactlyOnceWith({
        ProjectID: '',
        IKID: '',
        Limit: 100,
        Cursor: 'initial',
      });
    });

    it('say "at least" when a list goes on', async () => {
      withoutSummary();
      api.ca.listCertificates.mockImplementation(async () =>
        CertificatesResponse.create({
          Certificates: api.ca.certificates.filter(
            (c) => c.Status === CertificateStatus_Enum.Active,
          ),
          NextPage: { Cursor: 'next' },
        }),
      );
      const el = page(await open());
      expect(text(tile(el, 'certificates'), '.metric-value')).toBe('3+');
      expect(text(tile(el, 'expiring'), '.metric-value')).toBe('2+');
    });

    it('leave out what the role does not read', async () => {
      api.auth.scope = callerScope(Role_Enum.Viewer, ['/pb.CA/ListIssuers']);
      const el = page(await open());
      expect(texts(el, '.metric-title')).toEqual(['Issuers']);
      expect(api.ca.getSummary).not.toHaveBeenCalled();
      expect(api.ca.listCertificates).not.toHaveBeenCalled();
      expect(api.ca.getCRL).not.toHaveBeenCalled();
      expect(el.querySelector('.expiring-panel')).toBeNull();
      expect(el.querySelector('.trust-panel')).not.toBeNull();
      expect(el.querySelector('.pending-panel')).not.toBeNull();
    });
  });

  describe('a failed read', () => {
    it('is shown with a retry', async () => {
      api.ca.getSummary.mockRejectedValueOnce(new RpcError('database is down', 'INTERNAL'));
      const harness = await open();
      const el = page(harness);
      expect(el.querySelector('.metrics')).toBeNull();
      expect(text(el, 'app-request-error')).toContain('Could not read the organization');
      el.querySelector<HTMLButtonElement>('app-request-error .retry-button')?.click();
      await flush(harness);
      expect(text(tile(page(harness), 'certificates'), '.metric-value')).toBe('1240');
    });

    it('says that the CA is not available', async () => {
      api.ca.listIssuers.mockRejectedValueOnce(
        new CaUnavailableError(new RpcError('CA is not available', 'UNAVAILABLE')),
      );
      const el = page(await open());
      expect(el.querySelector('app-ca-unavailable')).not.toBeNull();
      expect(el.querySelector('.metrics')).toBeNull();
    });
  });

  describe('expiring certificates', () => {
    it('lists the Active ones that end within 30 days, the soonest first', async () => {
      const el = page(await open());
      const rows = Array.from(
        el.querySelectorAll<HTMLAnchorElement>('.expiring-panel .attention-row'),
      );
      expect(rows.map((r) => r.getAttribute('href'))).toEqual([
        '/certificates/c3',
        '/certificates/c2',
      ]);
      // the label, or the subject of one without; the issuer by its label
      expect(text(rows[0], '.attention-name')).toBe('CN=pay.acme.test, O=Acmepayments-root');
      expect(text(rows[1], '.attention-name')).toBe('lateissuing');
      expect(text(rows[0], '.attention-when small')).toMatch(/^expires in /);
      // one list, of the 13 weeks of the chart: the panel shows its first 30 days
      const request = api.ca.listCertificates.mock.calls
        .map(([req]) => req)
        .find((req) => req?.ExpiringBefore);
      expect(request).toEqual({
        ProjectID: '',
        Status: CertificateStatus_Enum.Active,
        ExpiringBefore: expect.any(String),
        Limit: 500,
        Cursor: 'initial',
      });
      const before = Date.parse(request?.ExpiringBefore ?? '');
      expect(Math.abs(before - (Date.now() + 91 * DAY))).toBeLessThan(60_000);
    });

    it('leaves out one that has ended and still shows as Active', async () => {
      api.ca.certificates = [certificate({ ID: 'c9', Label: 'ended', NotAfter: inDays(-1) })];
      const el = page(await open());
      expect(el.querySelector('.expiring-panel .attention-row')).toBeNull();
      expect(text(el, '.expiring-panel .panel-note')).toBe(
        'No certificate expires within 30 days.',
      );
    });

    it('shows the soonest eight and says how many more there are', async () => {
      api.ca.certificates = Array.from({ length: 11 }, (_, i) =>
        certificate({ ID: 'e' + i, Label: 'cert-' + i, NotAfter: inDays(i + 1) }),
      );
      const el = page(await open());
      expect(texts(el, '.expiring-panel .attention-name')[0]).toContain('cert-0');
      expect(el.querySelectorAll('.expiring-panel .attention-row').length).toBe(8);
      expect(text(el, '.expiring-panel .more-note')).toContain('And 3 more');
    });
  });

  describe('issuers waiting for their certificate', () => {
    it('lists the Pending ones with the way to activate them', async () => {
      const el = page(await open());
      expect(texts(el, '.pending-panel .attention-name')).toEqual([
        expect.stringMatching(/^external/),
      ]);
      const link = el.querySelector<HTMLAnchorElement>('.pending-panel .pending-link');
      expect(link?.textContent?.trim()).toBe('Activate');
      expect(link?.getAttribute('href')).toBe('/issuers/i3/chain');
    });

    it('offers a Viewer to open the issuer', async () => {
      api.auth.scope = callerScope(Role_Enum.Viewer, VIEWER_METHODS);
      const el = page(await open());
      expect(text(el, '.pending-panel .pending-link')).toBe('Open');
    });

    it('says when none waits', async () => {
      api.ca.issuers = api.ca.issuers.filter((i) => i.Status !== IssuerStatus_Enum.Pending);
      const el = page(await open());
      expect(text(el, '.pending-panel .panel-note')).toBe('No issuer waits for its certificate.');
    });
  });

  describe('CRLs to renew', () => {
    it('lists them with their state, the ones the summary counts', async () => {
      const el = page(await open());
      expect(texts(el, '.crls-panel .attention-name a')).toEqual(['payments-root']);
      expect(texts(el, '.crls-panel app-status-chip')).toEqual(['No CRL yet']);
      expect(text(el, '.crls-panel .attention-name small')).toBe('None published');
      expect(el.querySelector('.crls-panel .attention-name a')?.getAttribute('href')).toBe(
        '/issuers/i2/revocation',
      );
      // one request for each issuer whose CRL is renewed: none for Pending
      expect(api.ca.getCRL.mock.calls.map(([req]) => req?.IKID).sort()).toEqual(
        [ISSUING, PAYMENTS, 'skid-old'].sort(),
      );
    });

    it('reads no CRL when the server counts none to renew', async () => {
      api.ca.getSummary.mockImplementation(async () =>
        summary({ Crls: { Issuers: 2, Current: 2, Due: 0, Overdue: 0, Missing: 0 } }),
      );
      const el = page(await open());
      expect(api.ca.getCRL).not.toHaveBeenCalled();
      expect(text(el, '.crls-panel .panel-note')).toBe('No CRL is due.');
    });

    it('publishes one and reads the dashboard again', async () => {
      const info = vi.spyOn(TestBed.inject(NotifyService), 'info');
      const harness = await open();
      const button = page(harness).querySelector<HTMLButtonElement>('.crls-panel .publish-crl');
      expect(button?.getAttribute('aria-label')).toBe('Publish a new CRL of payments-root now');
      button?.click();
      await flush(harness);
      expect(api.ca.publishCrls).toHaveBeenCalledExactlyOnceWith({
        ProjectID: 'p1',
        IKID: PAYMENTS,
        Force: true,
      });
      expect(info).toHaveBeenCalledWith(expect.stringContaining('of payments-root published'));
      expect(api.ca.getSummary).toHaveBeenCalledTimes(2);
      // the new CRL is current: the panel has no row left
      expect(page(harness).querySelector('.crls-panel .attention-row')).toBeNull();
    });

    it('offers no Publish to a Viewer', async () => {
      api.auth.scope = callerScope(Role_Enum.Viewer, VIEWER_METHODS);
      const el = page(await open());
      expect(texts(el, '.crls-panel .attention-name a')).toEqual(['payments-root']);
      expect(el.querySelector('.crls-panel .publish-crl')).toBeNull();
    });

    it('sends the CRL of an upstream CA to its import, never to Publish', async () => {
      api.ca.issuers = [...api.ca.issuers, upstreamIssuer()];
      api.ca.crls = [...api.ca.crls, crl(PAYMENTS, '1', 40), crl(upstreamIssuer().SKID, '9', -2)];
      const el = page(await open());
      expect(texts(el, '.crls-panel .attention-name a')).toEqual([upstreamIssuer().Label]);
      expect(texts(el, '.crls-panel app-status-chip')).toEqual(['Overdue']);
      expect(el.querySelector('.crls-panel .publish-crl')).toBeNull();
      expect(el.querySelector('.crls-panel .import-link')?.getAttribute('href')).toBe(
        '/issuers/u1/revocation',
      );
    });

    it('points to the Revocation page when the role reads the counts and no CRL', async () => {
      api.auth.scope = callerScope(Role_Enum.Viewer, ['/pb.CA/GetSummary', '/pb.CA/ListIssuers']);
      const el = page(await open());
      expect(api.ca.getCRL).not.toHaveBeenCalled();
      expect(text(el, '.crls-panel .panel-note')).toBe(
        'The Revocation page lists the CRLs to renew.',
      );
    });
  });

  describe('the charts', () => {
    const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();
    const bars = (el: HTMLElement, panel: string) =>
      el.querySelectorAll(`${panel} app-bar-chart path.bar`).length;

    it('draw the certificates issued a day from the newest records of every status', async () => {
      api.ca.certificates = [
        certificate({ ID: 'n1', CreatedAt: ago(0) }),
        certificate({ ID: 'n2', CreatedAt: ago(2) }),
        certificate({ ID: 'n3', CreatedAt: ago(2), Status: CertificateStatus_Enum.Revoked }),
        certificate({ ID: 'n4', CreatedAt: ago(60) }),
      ];
      const el = page(await open());
      expect(text(el, '.issued-panel h2')).toBe('Issued per day');
      expect(text(el, '.issued-panel .panel-header p')).toBe(
        'Certificates of every status by the day they were issued: 3 in the last 7 days, 1 today.',
      );
      // a column for today and one for two days ago
      expect(bars(el, '.issued-panel')).toBe(2);
      expect(el.querySelector('.issued-panel svg')?.getAttribute('aria-label')).toBe(
        'Certificates issued on each of the last 14 days',
      );
      expect(el.querySelector('.issued-panel .partial-note')).toBeNull();
      expect(api.ca.listCertificates).toHaveBeenCalledWith({
        ProjectID: '',
        Limit: 500,
        Cursor: 'initial',
      });
    });

    it('say when nothing was issued', async () => {
      api.ca.certificates = [certificate({ ID: 'old', CreatedAt: ago(60) })];
      const el = page(await open());
      expect(el.querySelector('.issued-panel app-bar-chart')).toBeNull();
      expect(text(el, '.issued-panel .chart-note')).toBe(
        'No certificate was issued in these 14 days.',
      );
    });

    it('show the days a longer list covers, and say so', async () => {
      api.ca.certificates = [
        certificate({ ID: 'n1', CreatedAt: ago(0) }),
        certificate({ ID: 'n2', CreatedAt: ago(3) }),
      ];
      api.ca.listCertificates.mockImplementation(async () =>
        CertificatesResponse.create({
          Certificates: api.ca.certificates,
          NextPage: { Cursor: 'next' },
        }),
      );
      const el = page(await open());
      expect(text(el, '.issued-panel .panel-header p')).toContain('1 in the days shown.');
      expect(text(el, '.issued-panel .partial-note')).toBe(
        'The newest 500 certificates do not reach back 14 days: the chart shows the days they cover in whole.',
      );
    });

    it('draw the Active certificates that end a week, and give them as a table', async () => {
      const harness = await open();
      const el = page(harness);
      expect(text(el, '.ending-panel h2')).toBe('Expiring per week');
      expect(text(el, '.ending-panel .panel-header p')).toBe(
        'Active certificates by the week their validity ends, 13 weeks from now: 2 in all.',
      );
      // c3 ends in 3 days, c2 in 20: the first week and the third
      expect(bars(el, '.ending-panel')).toBe(2);
      el.querySelector<HTMLButtonElement>('.ending-panel .chart-toggle')?.click();
      await flush(harness);
      const rows = texts(page(harness), '.ending-panel .chart-table tbody td');
      expect(rows.length).toBe(13);
      expect(rows.slice(0, 3)).toEqual(['1', '0', '1']);
    });

    it('say when no certificate ends, and leave the charts out without the list', async () => {
      api.ca.certificates = [certificate({ ID: 'c1' })];
      let el = page(await open());
      expect(text(el, '.ending-panel .chart-note')).toBe(
        'No Active certificate ends within 13 weeks.',
      );
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({ providers: [provideRouter(routes), ...api.providers] });
      api.auth.scope = callerScope(Role_Enum.Viewer, ['/pb.CA/GetSummary', '/pb.CA/ListIssuers']);
      el = page(await open());
      expect(el.querySelector('.chart-panel')).toBeNull();
    });
  });

  describe('recent activity', () => {
    const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
    const events = () => [
      AuditEvent.create({
        ID: 'e1',
        OrgID: 'org1',
        Type: EventType_Enum.CertificateRevoked,
        Title: 'Certificate revoked',
        Description: 'certificate "CN=old.acme.test" revoked: KeyCompromise',
        ReferenceID: 'c4',
        Email: 'user1@trustyca.io',
        CreatedAt: ago(5),
      }),
      AuditEvent.create({
        ID: 'e2',
        OrgID: 'org1',
        ProjectID: 'p1',
        Type: EventType_Enum.UserSignedIn,
        Title: 'User signed in',
        CreatedAt: ago(90),
      }),
    ];

    it('lists the newest events of the organization, with who and a way to what they are about', async () => {
      api.orgs.events = events();
      const el = page(await open());
      expect(text(el, '.activity-panel h2')).toBe('Recent activity');
      const rows = Array.from(el.querySelectorAll<HTMLElement>('.activity-list .attention-row'));
      expect(rows.length).toBe(2);
      expect(text(rows[0], '.attention-name a')).toBe('Certificate revoked');
      expect(rows[0].querySelector('.attention-name a')?.getAttribute('href')).toBe(
        '/certificates/c4',
      );
      expect(text(rows[0], '.attention-name small')).toBe(
        'certificate "CN=old.acme.test" revoked: KeyCompromise',
      );
      expect(text(rows[0], '.attention-when small')).toBe('user1@trustyca.io');
      // a sign-in has no page, and what no person did is by the service
      expect(rows[1].querySelector('a')).toBeNull();
      expect(text(rows[1], '.event-title')).toBe('User signed in');
      expect(text(rows[1], '.attention-when small')).toBe('The service');
      expect(el.querySelector('.activity-panel .panel-header a')?.getAttribute('href')).toBe(
        '/org/audit',
      );
      expect(api.orgs.listEvents).toHaveBeenCalledExactlyOnceWith({
        ProjectID: '',
        Limit: 8,
        Cursor: 'initial',
      });
    });

    it('follows the selected project and is read again on Refresh', async () => {
      api.orgs.events = events();
      TestBed.inject(TenantStore).selectProject('p1');
      const harness = await open();
      expect(api.orgs.listEvents).toHaveBeenLastCalledWith(
        expect.objectContaining({ ProjectID: 'p1' }),
      );
      expect(page(harness).querySelectorAll('.activity-list .attention-row').length).toBe(1);
      page(harness).querySelector<HTMLElement>('.refresh-button')?.click();
      await flush(harness);
      expect(api.orgs.listEvents).toHaveBeenCalledTimes(2);
    });

    it('says when nothing is recorded', async () => {
      const el = page(await open());
      expect(text(el, '.activity-none')).toBe('Nothing is recorded yet.');
    });

    it('shows while the CA is not available', async () => {
      api.orgs.events = events();
      api.ca.listIssuers.mockRejectedValueOnce(
        new CaUnavailableError(new RpcError('CA is not available', 'UNAVAILABLE')),
      );
      const el = page(await open());
      expect(el.querySelector('app-ca-unavailable')).not.toBeNull();
      expect(el.querySelectorAll('.activity-list .attention-row').length).toBe(2);
    });

    it('keeps a failed read to its panel, with a retry', async () => {
      api.orgs.events = events();
      api.orgs.listEvents.mockRejectedValueOnce(new RpcError('database is down', 'INTERNAL'));
      const harness = await open();
      const el = page(harness);
      // the tiles are there: the events are another read
      expect(text(tile(el, 'certificates'), '.metric-value')).toBe('1240');
      expect(text(el, '.activity-panel app-request-error')).toContain('Could not read the events');
      el.querySelector<HTMLButtonElement>('.activity-panel .retry-button')?.click();
      await flush(harness);
      expect(page(harness).querySelectorAll('.activity-list .attention-row').length).toBe(2);
    });

    it('is left out for a role that does not read the events', async () => {
      api.auth.scope = callerScope(Role_Enum.Viewer, ['/pb.CA/ListIssuers']);
      const el = page(await open());
      expect(el.querySelector('.activity-panel')).toBeNull();
      expect(api.orgs.listEvents).not.toHaveBeenCalled();
    });
  });

  describe('the trust map', () => {
    it('shows each issuer under the one that signed it', async () => {
      api.ca.issuers = [
        issuer({ ID: 'b', Label: 'web-issuing', ParentID: 'l1', SKID: 'kb', IKID: 'kl1' }),
        issuer({
          ID: 'l1',
          Label: 'l1',
          Type: AuthorityType_Enum.Intermediate,
          ParentID: 'r',
          SKID: 'kl1',
          IKID: 'kr',
        }),
        issuer({ ID: 'r', Label: 'root', Type: AuthorityType_Enum.Root, SKID: 'kr', IKID: 'kr' }),
        issuer({
          ID: 'p',
          Label: 'next-issuing',
          ParentID: 'l1',
          SKID: 'kp',
          IKID: '',
          Status: IssuerStatus_Enum.Pending,
        }),
      ];
      const el = page(await open());
      const rows = Array.from(el.querySelectorAll<HTMLElement>('.trust-row'));
      expect(
        rows.map((r) => [text(r, '.trust-name a'), r.style.getPropertyValue('--depth')]),
      ).toEqual([
        ['root', '0'],
        ['l1', '1'],
        ['next-issuing', '2'],
        ['web-issuing', '2'],
      ]);
      expect(rows[0].querySelector('.trust-name a')?.getAttribute('href')).toBe('/issuers/r');
      // only what is not Active carries its status
      expect(texts(el, '.trust-panel app-status-chip')).toEqual(['Pending']);
    });

    it('shows a project with the chain above its issuers', async () => {
      TestBed.inject(TenantStore).selectProject('p1');
      const el = page(await open());
      expect(texts(el, '.trust-name a')).toEqual(['payments-root']);
    });

    it('leads an organization without an authority to the setup guide', async () => {
      api.ca.issuers = [];
      const harness = await open();
      const el = page(harness);
      expect(text(el, '.trust-panel h3')).toBe('No certification authority yet');
      el.querySelector<HTMLElement>('.trust-panel .setup-link')?.click();
      await flush(harness);
      expect(TestBed.inject(Router).url).toBe('/issuers/setup');
    });
  });
});
