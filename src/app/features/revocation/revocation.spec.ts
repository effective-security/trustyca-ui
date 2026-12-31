import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatSelectHarness } from '@angular/material/select/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { RpcError } from '@protobuf-ts/runtime-rpc';
import { Role_Enum } from 'src/services/trustyca/protogen/orgs';
import {
  CertificateStatus_Enum,
  Crl,
  IssuerStatus_Enum,
  ReasonCode_Enum,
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
  SECURITY_METHODS,
  signIn,
  TestApi,
  upstreamIssuer,
  VIEWER_METHODS,
} from '../../testing/test-api';

const HOUR = 3_600_000;
const inHours = (hours: number) => new Date(Date.now() + hours * HOUR).toISOString();
const unavailable = () =>
  new CaUnavailableError(new RpcError('CA is not available', 'UNAVAILABLE'));

/** The key of the org-wide issuer `issuing` of the fake */
const ISSUING = 'a1b2c3d4e5f6';
/** The key of `payments-root`, the issuer of the project p1 */
const PAYMENTS = 'root-p1';
/** The key of `legacy`, an Archived issuer whose certificate has ended */
const LEGACY = 'skid-old';

const crl = (IKID: string, Number: string, nextInHours: number) =>
  Crl.create({
    ID: 'crl-' + IKID,
    OrgID: 'org1',
    IKID,
    Number,
    ThisUpdate: inHours(nextInHours - 48),
    NextUpdate: inHours(nextInHours),
    Pem: `-----BEGIN X509 CRL-----\nCRL ${Number}\n-----END X509 CRL-----\n`,
  });

describe('Revocation', () => {
  let api: TestApi;

  beforeEach(() => {
    clearStorage();
    api = createTestApi();
    // issuing has a current CRL, payments-root has none yet, legacy has ended
    api.ca.crls = [crl(ISSUING, '3', 40), crl(LEGACY, '41', -500)];
    api.ca.certificates = [
      certificate({ ID: 'c5', SerialNumber: '77005', Label: 'web-frontend' }),
      certificate({
        ID: 'c4',
        SerialNumber: '77004',
        Label: 'old-web',
        Status: CertificateStatus_Enum.Revoked,
      }),
      certificate({
        ID: 'c3',
        SerialNumber: '77003',
        Subject: 'CN=old.acme.test, O=Acme',
        IKID: 'key-of-no-issuer',
        Issuer: 'CN=Removed CA, O=Acme',
        Status: CertificateStatus_Enum.Revoked,
      }),
      certificate({
        ID: 'c2',
        ProjectID: 'p1',
        SerialNumber: '77002',
        Subject: 'CN=pay.acme.test, O=Acme',
        IKID: PAYMENTS,
        Status: CertificateStatus_Enum.Revoked,
      }),
    ];
    api.ca.revocations.set('c4', {
      RevokedAt: '2026-12-10T08:30:00Z',
      Reason: ReasonCode_Enum.KeyCompromise,
      ReasonText: 'laptop stolen',
    });
    api.ca.revocations.set('c3', {
      RevokedAt: '2026-12-18T09:00:00Z',
      Reason: ReasonCode_Enum.Superseded,
    });
    api.ca.revocations.set('c2', {
      RevokedAt: '2026-11-02T09:00:00Z',
      Reason: ReasonCode_Enum.CessationOfOperation,
    });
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
    const harness = await RouterTestingHarness.create('/revocation');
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
  /** The row of the CRL table of the issuer with the label */
  const crlRow = (el: HTMLElement, label: string) =>
    Array.from(el.querySelectorAll('.crl-table tbody tr')).find(
      (tr) => tr.querySelector('.issuer-link')?.textContent?.trim() === label,
    );
  const cells = (row: Element | undefined) =>
    Array.from(row?.querySelectorAll('td') ?? []).map((td) =>
      (td.textContent ?? '').replace(/\s+/g, ' ').trim(),
    );
  const click = (root: ParentNode | null | undefined, selector: string) =>
    root?.querySelector<HTMLElement>(selector)?.click();
  const notices = () => vi.spyOn(TestBed.inject(NotifyService), 'info');

  describe('revocation lists', () => {
    it('lists the current CRL of each issuer that publishes one, with where it stands', async () => {
      const el = page(await open());
      expect(text(el, 'h1')).toBe('Revocation');
      expect(texts(el, '.crl-table .issuer-link')).toEqual(['issuing', 'legacy', 'payments-root']);
      expect(texts(el, '.crl-table app-status-chip')).toEqual([
        'Current',
        'Issuer expired',
        'No CRL yet',
      ]);
      const issuing = cells(crlRow(el, 'issuing'));
      expect(issuing[0]).toBe('issuingCN=Acme Issuing CA, O=Acme');
      expect(issuing[2]).toBe('3');
      expect(issuing[5]).toBe('Organization');
      const payments = cells(crlRow(el, 'payments-root'));
      expect(payments.slice(2, 5)).toEqual(['—', '—', '—']);
      // the one without a CRL is due; the issuer that ended publishes none
      expect(text(el, '.crl-summary')).toBe(
        'The current CRL of each issuer of the organization and its projects. 1 of 3 is due.',
      );
      // one request for each issuer that publishes: none for the Pending one
      expect(api.ca.getCRL.mock.calls.map(([req]) => req?.IKID).sort()).toEqual(
        [ISSUING, LEGACY, PAYMENTS].sort(),
      );
      expect(crlRow(el, 'issuing')?.querySelector('.issuer-link')?.getAttribute('href')).toBe(
        '/issuers/i1',
      );
    });

    it('leaves out an upstream CA and an issuer whose certificate does not sign CRLs', async () => {
      api.ca.issuers = [
        ...api.ca.issuers,
        upstreamIssuer(),
        issuer({ ID: 'i9', Label: 'shaken', SKID: 'skid-shaken', CrlSign: false }),
      ];
      const el = page(await open());
      expect(texts(el, '.crl-table .issuer-link')).toEqual(['issuing', 'legacy', 'payments-root']);
      const asked = api.ca.getCRL.mock.calls.map(([req]) => req?.IKID);
      expect(asked).not.toContain('skid-shaken');
      expect(asked).toHaveLength(3);
    });

    it('says Due within the renewal period of the issuer and Overdue past the next update', async () => {
      // the fake issuers renew 12 hours before the next update
      api.ca.crls = [crl(ISSUING, '3', 6), crl(PAYMENTS, '1', -2)];
      const el = page(await open());
      expect(text(crlRow(el, 'issuing'), 'app-status-chip')).toBe('Due');
      expect(text(crlRow(el, 'payments-root'), 'app-status-chip')).toBe('Overdue');
      expect(text(crlRow(el, 'issuing'), '.row-hint')).toMatch(/^in /);
      expect(text(crlRow(el, 'payments-root'), '.row-hint')).toMatch(/ ago$/);
      expect(text(el, '.crl-summary')).toContain('2 of 3 are due.');
    });

    it('says that none is due', async () => {
      api.ca.crls = [crl(ISSUING, '3', 40), crl(PAYMENTS, '1', 40)];
      const el = page(await open());
      expect(text(el, '.crl-summary')).toContain('None is due.');
    });

    it('follows the project selection: the issuers of the project', async () => {
      const h = await open();
      const el = page(h);
      TestBed.inject(TenantStore).selectProject('p1');
      await flush(h);
      expect(texts(el, '.crl-table .issuer-link')).toEqual(['payments-root']);
      expect(text(el, '.crl-summary')).toContain('of the project');
      expect(text(el, '.crl-summary')).toContain('1 of 1 is due.');
      // the CRLs were read once for the organization
      expect(api.ca.getCRL).toHaveBeenCalledTimes(3);
      click(el, '.publish-due');
      await flush(h);
      expect(api.ca.publishCrls).toHaveBeenCalledWith({ ProjectID: 'p1', IKID: '', Force: false });
    });

    it('publishes the CRL of one issuer now, due or not', async () => {
      const said = notices();
      const h = await open();
      const el = page(h);
      expect(text(crlRow(el, 'issuing'), 'app-status-chip')).toBe('Current');
      click(crlRow(el, 'issuing'), '.publish-crl');
      await flush(h);
      await flush(h);
      expect(api.ca.publishCrls).toHaveBeenCalledTimes(1);
      expect(api.ca.publishCrls).toHaveBeenCalledWith({
        ProjectID: '',
        IKID: ISSUING,
        Force: true,
      });
      expect(said).toHaveBeenCalledWith('CRL 4 of issuing published');
      expect(cells(crlRow(el, 'issuing'))[2]).toBe('4');
      // the other rows are as they were
      expect(text(crlRow(el, 'payments-root'), 'app-status-chip')).toBe('No CRL yet');
    });

    it('names the project of the issuer it publishes for', async () => {
      const h = await open();
      click(crlRow(page(h), 'payments-root'), '.publish-crl');
      await flush(h);
      await flush(h);
      expect(api.ca.publishCrls).toHaveBeenCalledWith({
        ProjectID: 'p1',
        IKID: PAYMENTS,
        Force: true,
      });
      expect(cells(crlRow(page(h), 'payments-root'))[2]).toBe('1');
      expect(text(crlRow(page(h), 'payments-root'), 'app-status-chip')).toBe('Current');
    });

    it('publishes the due CRLs of the scope', async () => {
      const said = notices();
      const h = await open();
      const el = page(h);
      click(el, '.publish-due');
      await flush(h);
      await flush(h);
      expect(api.ca.publishCrls).toHaveBeenCalledWith({ ProjectID: '', IKID: '', Force: false });
      expect(said).toHaveBeenCalledWith('1 CRL published');
      // the one that was due has its first CRL, the current one keeps its number
      expect(cells(crlRow(el, 'payments-root'))[2]).toBe('1');
      expect(cells(crlRow(el, 'issuing'))[2]).toBe('3');
      expect(text(el, '.crl-summary')).toContain('None is due.');
      click(el, '.publish-due');
      await flush(h);
      await flush(h);
      expect(said).toHaveBeenLastCalledWith('No CRL was due');
    });

    it('shows the refusal of the server and reads the CRLs again', async () => {
      api.ca.publishCrls.mockRejectedValueOnce(
        new RpcError('failed to publish 1 CRLs', 'INTERNAL'),
      );
      const h = await open();
      const el = page(h);
      expect(api.ca.getCRL).toHaveBeenCalledTimes(3);
      click(el, '.publish-due');
      await flush(h);
      await flush(h);
      expect(document.querySelector('.error-snackbar')?.textContent).toContain(
        'failed to publish 1 CRLs',
      );
      // a publish of a scope that fails has published the others
      expect(api.ca.getCRL).toHaveBeenCalledTimes(6);
      expect(el.querySelector<HTMLButtonElement>('.publish-due')?.disabled).toBe(false);
    });

    it('publishes one at a time', async () => {
      let answer: (() => void) | undefined;
      const publish = api.ca.publishCrls.getMockImplementation();
      api.ca.publishCrls.mockImplementationOnce(async (req) => {
        await new Promise<void>((resolve) => (answer = resolve));
        return publish!(req);
      });
      const h = await open();
      const el = page(h);
      click(crlRow(el, 'issuing'), '.publish-crl');
      await flush(h);
      expect(text(el, '.publish-due')).toBe('Publish due CRLs');
      expect(el.querySelector<HTMLButtonElement>('.publish-due')?.disabled).toBe(true);
      expect(
        Array.from(el.querySelectorAll<HTMLButtonElement>('.publish-crl')).every((b) => b.disabled),
      ).toBe(true);
      click(crlRow(el, 'payments-root'), '.publish-crl');
      answer?.();
      await flush(h);
      await flush(h);
      expect(api.ca.publishCrls).toHaveBeenCalledTimes(1);
      expect(el.querySelector<HTMLButtonElement>('.publish-due')?.disabled).toBe(false);
    });

    it('sends a retry asked for while another publish runs, once that one has ended', async () => {
      const publish = api.ca.publishCrls.getMockImplementation();
      let answer: (() => void) | undefined;
      api.ca.publishCrls
        .mockRejectedValueOnce(new RpcError('upstream connect error', 'UNAVAILABLE'))
        .mockImplementationOnce(async (req) => {
          await new Promise<void>((resolve) => (answer = resolve));
          return publish!(req);
        });
      const h = await open();
      const el = page(h);
      click(crlRow(el, 'issuing'), '.publish-crl');
      await flush(h);
      await flush(h);
      const retry = document.querySelector<HTMLButtonElement>('.error-snackbar button');
      expect(retry?.textContent?.trim()).toBe('Retry');
      // the notice does not hold the page: another publish starts while it offers Retry
      click(crlRow(el, 'payments-root'), '.publish-crl');
      await flush(h);
      expect(api.ca.publishCrls).toHaveBeenCalledTimes(2);
      retry?.click();
      await flush(h);
      // one publish at a time: the retry waits for its turn
      expect(api.ca.publishCrls).toHaveBeenCalledTimes(2);
      answer?.();
      await flush(h);
      await flush(h);
      expect(api.ca.publishCrls).toHaveBeenCalledTimes(3);
      expect(api.ca.publishCrls).toHaveBeenLastCalledWith({
        ProjectID: '',
        IKID: ISSUING,
        Force: true,
      });
      expect(cells(crlRow(el, 'issuing'))[2]).toBe('4');
      expect(cells(crlRow(el, 'payments-root'))[2]).toBe('1');
      expect(el.querySelector<HTMLButtonElement>('.publish-due')?.disabled).toBe(false);
    });

    it('offers no publish for an issuer whose certificate has ended', async () => {
      const el = page(await open());
      expect(crlRow(el, 'legacy')?.querySelector('.publish-crl')).toBeNull();
      expect(crlRow(el, 'legacy')?.querySelector('.download-crl')).not.toBeNull();
      expect(crlRow(el, 'issuing')?.querySelector('.publish-crl')).not.toBeNull();
    });

    it('downloads a CRL under the name of its issuer', async () => {
      const original = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
      let file: Blob | undefined;
      URL.createObjectURL = (blob) => {
        file = blob as Blob;
        return 'blob:crl';
      };
      URL.revokeObjectURL = () => undefined;
      const names: string[] = [];
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
        this: HTMLAnchorElement,
      ) {
        names.push(this.download);
      });
      try {
        const el = page(await open());
        expect(crlRow(el, 'payments-root')?.querySelector('.download-crl')).toBeNull();
        click(crlRow(el, 'issuing'), '.download-crl');
        expect(names).toEqual(['issuing.crl.pem']);
        expect(await file?.text()).toContain('CRL 3');
      } finally {
        URL.createObjectURL = original.create;
        URL.revokeObjectURL = original.revoke;
      }
    });

    it('lets a Security member publish', async () => {
      api.auth.scope = callerScope(Role_Enum.Security, SECURITY_METHODS);
      signIn(api.user, 'org1', 'Security');
      const el = page(await open());
      expect(el.querySelector('.publish-due')).not.toBeNull();
      expect(el.querySelectorAll('.publish-crl')).toHaveLength(2);
    });

    it('lets a Viewer read and download, and publish nothing', async () => {
      api.auth.scope = callerScope(Role_Enum.Viewer, VIEWER_METHODS);
      signIn(api.user, 'org1', 'Viewer');
      const el = page(await open());
      expect(texts(el, '.crl-table .issuer-link')).toEqual(['issuing', 'legacy', 'payments-root']);
      expect(el.querySelector('.publish-due')).toBeNull();
      expect(el.querySelector('.publish-crl')).toBeNull();
      expect(el.querySelectorAll('.download-crl')).toHaveLength(2);
    });

    it('says that no issuer publishes a CRL', async () => {
      api.ca.issuers = api.ca.issuers.filter((i) => i.Status === IssuerStatus_Enum.Pending);
      const el = page(await open());
      expect(text(el, '.crl-panel app-empty-state h3')).toBe('No issuer publishes a CRL here');
      expect(el.querySelector('.publish-due')).toBeNull();
      expect(api.ca.getCRL).not.toHaveBeenCalled();
    });

    it('shows the unavailable state and retries', async () => {
      api.ca.listIssuers.mockRejectedValueOnce(unavailable());
      const h = await open();
      const el = page(h);
      expect(el.querySelector('.crl-panel app-ca-unavailable')).not.toBeNull();
      click(el, '.crl-panel app-ca-unavailable .retry-button');
      await flush(h);
      expect(el.querySelector('.crl-panel app-ca-unavailable')).toBeNull();
      expect(texts(el, '.crl-table .issuer-link')).toHaveLength(3);
    });

    it('fails the list when a CRL cannot be read, and reads again', async () => {
      api.ca.getCRL.mockRejectedValueOnce(new RpcError('database is down', 'INTERNAL'));
      const h = await open();
      const el = page(h);
      expect(el.querySelector('.crl-table .issuer-link')).toBeNull();
      expect(text(el, '.crl-table')).toContain('database is down');
      click(el, '.crl-table button');
      await flush(h);
      expect(texts(el, '.crl-table .issuer-link')).toHaveLength(3);
    });
  });

  describe('revoked certificates', () => {
    const rows = (el: HTMLElement) =>
      Array.from(el.querySelectorAll('.revoked-table tbody tr')).map((tr) => cells(tr));

    it('lists the revoked certificates of the organization, newest revocation first', async () => {
      const el = page(await open());
      expect(api.ca.listRevokedCertificates).toHaveBeenCalledTimes(1);
      expect(api.ca.listRevokedCertificates).toHaveBeenCalledWith({
        ProjectID: '',
        IKID: '',
        Limit: 25,
        Cursor: 'initial',
      });
      const list = rows(el);
      expect(list.map((r) => r[0])).toEqual([
        'CN=old.acme.test, O=Acme',
        'old-webCN=server.acme.test, O=Acme',
        'CN=pay.acme.test, O=Acme',
      ]);
      // the issuer by its label, and by the name in the certificate when the org has none
      expect(list.map((r) => r[1])).toEqual(['CN=Removed CA, O=Acme', 'issuing', 'payments-root']);
      expect(list.map((r) => r[2])).toEqual(['77003', '77004', '77002']);
      expect(list.map((r) => r[4])).toEqual([
        'Superseded',
        'Key Compromise laptop stolen',
        'Cessation of Operation',
      ]);
      expect(list.map((r) => r[5])).toEqual(['Organization', 'Organization', 'Payments (p1)']);
    });

    it('filters by issuer and follows the project selection', async () => {
      const h = await open();
      const el = page(h);
      const filter = await TestbedHarnessEnvironment.documentRootLoader(h.fixture).getHarness(
        MatSelectHarness.with({ selector: '.revoked-panel .issuer-filter' }),
      );
      await filter.open();
      const options = await filter.getOptions();
      // the issuers that may have signed: not the Pending one
      expect(
        (await Promise.all(options.map((o) => o.getText()))).map((t) => t.replace(/\s+/g, ' ')),
      ).toEqual([
        'All issuers',
        'issuing Organization · Active · a1b2c3d4e5f6',
        'legacy Organization · Archived · skid-old',
        'payments-root Payments (p1) · Active · root-p1',
      ]);
      await filter.clickOptions({ text: /^issuing / });
      await flush(h);
      expect(api.ca.listRevokedCertificates).toHaveBeenLastCalledWith({
        ProjectID: '',
        IKID: ISSUING,
        Limit: 25,
        Cursor: 'initial',
      });
      expect(rows(el).map((r) => r[2])).toEqual(['77004']);
      // another scope starts without the issuer of this one
      TestBed.inject(TenantStore).selectProject('p1');
      await flush(h);
      expect(api.ca.listRevokedCertificates).toHaveBeenLastCalledWith({
        ProjectID: 'p1',
        IKID: '',
        Limit: 25,
        Cursor: 'initial',
      });
      expect(rows(el).map((r) => r[2])).toEqual(['77002']);
    });

    it('opens the certificate of a row', async () => {
      const h = await open();
      click(page(h), '.revoked-table tbody tr');
      await flush(h);
      expect(TestBed.inject(Router).url).toBe('/certificates/c3');
    });

    it('says that nothing is revoked', async () => {
      api.ca.certificates = api.ca.certificates.slice(0, 1);
      const el = page(await open());
      expect(text(el, '.revoked-panel app-empty-state h3')).toBe('No revoked certificates');
    });

    it('is left out for a caller who may not list them', async () => {
      api.auth.scope = callerScope(Role_Enum.Viewer, ['/pb.CA/ListIssuers', '/pb.CA/GetCRL']);
      signIn(api.user, 'org1', 'Viewer');
      const el = page(await open());
      expect(el.querySelector('.revoked-panel')).toBeNull();
      expect(api.ca.listRevokedCertificates).not.toHaveBeenCalled();
      expect(texts(el, '.crl-table .issuer-link')).toHaveLength(3);
    });
  });
});
