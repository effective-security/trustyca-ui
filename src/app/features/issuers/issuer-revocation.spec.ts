import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { RpcError } from '@protobuf-ts/runtime-rpc';
import { Role_Enum } from 'src/services/trustyca/protogen/orgs';
import {
  AuthorityType_Enum,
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
  CRL_PEM,
  issuer,
  SECURITY_METHODS,
  signIn,
  TestApi,
  upstreamIssuer,
  VIEWER_METHODS,
} from '../../testing/test-api';

const HOUR = 3_600_000;
const inHours = (hours: number) => new Date(Date.now() + hours * HOUR).toISOString();

/** The key of the org-wide issuer `issuing` (i1) of the fake */
const ISSUING = 'a1b2c3d4e5f6';
/** The key of `payments-root` (i2), the issuer of the project p1 */
const PAYMENTS = 'root-p1';
/** The key of `legacy` (i4), an Archived issuer whose certificate has ended */
const LEGACY = 'skid-old';
/** The key of the upstream CA (u1) */
const UPSTREAM = '0f1e2d3c4b5a69788796a5b4c3d2e1f0a1b2c3d4';

const crl = (IKID: string, Number: string, nextInHours: number) =>
  Crl.create({
    ID: 'crl-' + IKID,
    OrgID: 'org1',
    IKID,
    Number,
    Issuer: 'CN=Signer of ' + IKID,
    ThisUpdate: inHours(nextInHours - 48),
    NextUpdate: inHours(nextInHours),
    Pem: `-----BEGIN X509 CRL-----\nCRL ${Number}\n-----END X509 CRL-----\n`,
  });

describe('Issuer revocation tab', () => {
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
      // issued by the org-wide issuer in the project p1
      certificate({
        ID: 'c3',
        ProjectID: 'p1',
        SerialNumber: '77003',
        Subject: 'CN=pay-web.acme.test, O=Acme',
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
  const open = async (id: string) => {
    const harness = await RouterTestingHarness.create(`/issuers/${id}/revocation`);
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
  /** The facts of the CRL, by their label */
  const facts = (el: HTMLElement) => {
    const keys = texts(el, '.crl-facts dt');
    const values = texts(el, '.crl-facts dd');
    return Object.fromEntries(keys.map((k, i) => [k, values[i]]));
  };
  const rows = (el: HTMLElement) =>
    Array.from(el.querySelectorAll('.revoked-table tbody tr')).map((tr) =>
      Array.from(tr.querySelectorAll('td')).map((td) =>
        (td.textContent ?? '').replace(/\s+/g, ' ').trim(),
      ),
    );
  const click = (root: ParentNode | null | undefined, selector: string) =>
    root?.querySelector<HTMLElement>(selector)?.click();
  const tabs = (el: HTMLElement) => texts(el, '.issuer-tabs a');
  const notices = () => vi.spyOn(TestBed.inject(NotifyService), 'info');

  describe('the CRL an issuer signs', () => {
    it('shows the current CRL with where it stands, and its file', async () => {
      const h = await open('i1');
      const el = page(h);
      expect(tabs(el)).toEqual(['Overview', 'Chain', 'Profiles', 'Revocation', 'Configuration']);
      expect(text(el, '.crl-about')).toContain('The revocation list this issuer signs');
      expect(api.ca.getCRL).toHaveBeenCalledTimes(1);
      expect(api.ca.getCRL).toHaveBeenCalledWith({ IKID: ISSUING });
      expect(text(el, '.crl-state app-status-chip')).toBe('Current');
      // nothing to do for a current CRL
      expect(el.querySelector('.crl-state p')).toBeNull();
      const crlFacts = facts(el);
      expect(crlFacts['Number']).toBe('3');
      expect(crlFacts['Signed by']).toBe('CN=Signer of ' + ISSUING);
      expect(crlFacts['Next update']).toMatch(/\(due in /);
      expect(crlFacts['Renewal window']).toBe('12h');
      expect(text(el, '.crl-panel .pem-text')).toContain('CRL 3');
      expect(el.querySelector('.publish-crl')).not.toBeNull();
    });

    it('opens from the tab of the issuer page', async () => {
      const h = await RouterTestingHarness.create('/issuers/i1');
      await flush(h);
      const el = page(h);
      expect(api.ca.getCRL).not.toHaveBeenCalled();
      const link = Array.from(el.querySelectorAll<HTMLElement>('.issuer-tabs a')).find(
        (a) => a.textContent?.trim() === 'Revocation',
      );
      link?.click();
      await flush(h);
      await flush(h);
      expect(TestBed.inject(Router).url).toBe('/issuers/i1/revocation');
      expect(text(el, '.crl-state app-status-chip')).toBe('Current');
    });

    it('says that no CRL was published yet, and publishes the first', async () => {
      const said = notices();
      const h = await open('i2');
      const el = page(h);
      expect(text(el, '.crl-state app-status-chip')).toBe('No CRL yet');
      expect(text(el, '.crl-state p')).toContain('No CRL has been published yet');
      expect(el.querySelector('.crl-facts')).toBeNull();
      expect(el.querySelector('.crl-panel .pem-text')).toBeNull();
      click(el, '.publish-crl');
      await flush(h);
      await flush(h);
      // forced, and in the project of the issuer
      expect(api.ca.publishCrls).toHaveBeenCalledTimes(1);
      expect(api.ca.publishCrls).toHaveBeenCalledWith({
        ProjectID: 'p1',
        IKID: PAYMENTS,
        Force: true,
      });
      expect(said).toHaveBeenCalledWith('CRL 1 of payments-root published');
      // the issuer is read again, and its CRL with it
      expect(api.ca.getCRL).toHaveBeenCalledTimes(2);
      expect(text(el, '.crl-state app-status-chip')).toBe('Current');
      expect(facts(el)['Number']).toBe('1');
      expect(text(el, '.crl-panel .pem-text')).toContain('CRL 1 of payments-root');
      expect(el.querySelector<HTMLButtonElement>('.publish-crl')?.disabled).toBe(false);
    });

    it('publishes a current CRL again, which is how a revocation reaches it', async () => {
      const h = await open('i1');
      const el = page(h);
      click(el, '.publish-crl');
      await flush(h);
      await flush(h);
      expect(api.ca.publishCrls).toHaveBeenCalledWith({
        ProjectID: '',
        IKID: ISSUING,
        Force: true,
      });
      expect(facts(el)['Number']).toBe('4');
    });

    it('says Due within the renewal period of the issuer', async () => {
      // the fake issuers renew 12 hours before the next update
      api.ca.crls = [crl(ISSUING, '3', 6)];
      const el = page(await open('i1'));
      expect(text(el, '.crl-state app-status-chip')).toBe('Due');
      expect(text(el, '.crl-state p')).toContain('a publish signs it now');
    });

    it('says Overdue past the next update', async () => {
      api.ca.crls = [crl(PAYMENTS, '1', -2)];
      const el = page(await open('i2'));
      expect(text(el, '.crl-state app-status-chip')).toBe('Overdue');
      expect(text(el, '.crl-state p')).toContain('Publish a new one');
      expect(facts(el)['Next update']).toMatch(/\(due .* ago\)/);
    });

    it('names the default of the server when the settings have no renewal period', async () => {
      api.ca.issuers = api.ca.issuers.map((i) =>
        i.ID === 'i1' ? issuer({ ...i, Config: { ...i.Config!, CrlRenewal: '' } }) : i,
      );
      const el = page(await open('i1'));
      expect(facts(el)['Renewal window']).toBe('12h, the default of the server');
    });

    it('keeps the refusal of a publish and the CRL in place', async () => {
      api.ca.publishCrls.mockRejectedValueOnce(new RpcError('unable to publish CRL', 'INTERNAL'));
      const h = await open('i1');
      const el = page(h);
      click(el, '.publish-crl');
      await flush(h);
      await flush(h);
      expect(document.querySelector('.error-snackbar')?.textContent).toContain(
        'unable to publish CRL',
      );
      expect(facts(el)['Number']).toBe('3');
      expect(el.querySelector<HTMLButtonElement>('.publish-crl')?.disabled).toBe(false);
    });

    it('publishes once while a publish runs', async () => {
      let answer: (() => void) | undefined;
      const publish = api.ca.publishCrls.getMockImplementation();
      api.ca.publishCrls.mockImplementationOnce(async (req) => {
        await new Promise<void>((resolve) => (answer = resolve));
        return publish!(req);
      });
      const h = await open('i1');
      const el = page(h);
      click(el, '.publish-crl');
      await flush(h);
      expect(text(el, '.publish-crl')).toBe('Publishing…');
      expect(el.querySelector<HTMLButtonElement>('.publish-crl')?.disabled).toBe(true);
      click(el, '.publish-crl');
      answer?.();
      await flush(h);
      await flush(h);
      expect(api.ca.publishCrls).toHaveBeenCalledTimes(1);
      expect(text(el, '.publish-crl')).toBe('Publish CRL');
    });

    it('offers no publish for an issuer whose certificate has ended', async () => {
      const el = page(await open('i4'));
      expect(text(el, '.crl-state app-status-chip')).toBe('Issuer expired');
      expect(text(el, '.crl-state p')).toContain('it publishes no CRL any more');
      expect(el.querySelector('.publish-crl')).toBeNull();
      // the last one is still served, and read
      expect(facts(el)['Number']).toBe('41');
      expect(text(el, '.crl-panel .pem-text')).toContain('CRL 41');
    });

    it('lets a Security member publish', async () => {
      api.auth.scope = callerScope(Role_Enum.Security, SECURITY_METHODS);
      signIn(api.user, 'org1', 'Security');
      const el = page(await open('i1'));
      expect(el.querySelector('.publish-crl')).not.toBeNull();
    });

    it('lets a Viewer read the CRL and the revoked certificates, and publish nothing', async () => {
      api.auth.scope = callerScope(Role_Enum.Viewer, VIEWER_METHODS);
      signIn(api.user, 'org1', 'Viewer');
      const el = page(await open('i1'));
      expect(text(el, '.crl-state app-status-chip')).toBe('Current');
      expect(text(el, '.crl-panel .pem-text')).toContain('CRL 3');
      expect(el.querySelector('.publish-crl')).toBeNull();
      expect(rows(el)).toHaveLength(2);
    });

    it('shows a CRL that cannot be read as a failure, and reads again', async () => {
      api.ca.getCRL.mockRejectedValueOnce(new RpcError('database is down', 'INTERNAL'));
      const h = await open('i1');
      const el = page(h);
      expect(text(el, '.crl-panel app-request-error')).toContain('database is down');
      expect(el.querySelector('.crl-state')).toBeNull();
      // a publish does not wait for the read
      expect(el.querySelector('.publish-crl')).not.toBeNull();
      click(el, '.crl-panel app-request-error .retry-button');
      await flush(h);
      expect(text(el, '.crl-state app-status-chip')).toBe('Current');
    });

    it('shows the unavailable state and retries', async () => {
      api.ca.getCRL.mockRejectedValueOnce(
        new CaUnavailableError(new RpcError('CA is not available', 'UNAVAILABLE')),
      );
      const h = await open('i1');
      const el = page(h);
      expect(el.querySelector('.crl-panel app-ca-unavailable')).not.toBeNull();
      click(el, '.crl-panel app-ca-unavailable .retry-button');
      await flush(h);
      expect(el.querySelector('.crl-panel app-ca-unavailable')).toBeNull();
      expect(facts(el)['Number']).toBe('3');
    });
  });

  describe('the CRL of an upstream CA', () => {
    beforeEach(() => {
      api.ca.issuers = [...api.ca.issuers, upstreamIssuer()];
    });

    it('is imported, never published: no publish even for an Owner', async () => {
      const el = page(await open('u1'));
      expect(tabs(el)).toEqual(['Overview', 'Chain', 'Revocation']);
      expect(text(el, '.crl-about')).toContain('the tier with the key of this CA signed');
      expect(api.ca.getCRL).toHaveBeenCalledWith({ IKID: UPSTREAM });
      expect(text(el, '.crl-state app-status-chip')).toBe('No CRL yet');
      expect(text(el, '.crl-state p')).toContain('No CRL has been imported for this CA');
      expect(el.querySelector('.publish-crl')).toBeNull();
      expect(el.querySelector('.import-crl-button')).not.toBeNull();
    });

    it('has no revoked certificates: its certificates are records of its own tier', async () => {
      const el = page(await open('u1'));
      expect(el.querySelector('.revoked-panel')).toBeNull();
      expect(api.ca.listRevokedCertificates).not.toHaveBeenCalled();
    });

    it('asks for the next CRL of its tier within the window of the row', async () => {
      // the row of an upstream CA is made with a window of 30 days
      api.ca.crls = [crl(UPSTREAM, '7', 10 * 24)];
      const el = page(await open('u1'));
      expect(text(el, '.crl-state app-status-chip')).toBe('Due');
      expect(text(el, '.crl-state p')).toContain(
        'bring the next CRL from the tier that has the key',
      );
      expect(facts(el)['Number']).toBe('7');
      expect(facts(el)['Renewal window']).toBe('720h');
      expect(text(el, '.crl-panel .pem-text')).toContain('CRL 7');
      expect(el.querySelector('.publish-crl')).toBeNull();
    });

    it('says to import a newer CRL once the one served is past its next update', async () => {
      api.ca.crls = [crl(UPSTREAM, '7', -3)];
      const el = page(await open('u1'));
      expect(text(el, '.crl-state app-status-chip')).toBe('Overdue');
      expect(text(el, '.crl-state p')).toContain('Import the CRL');
    });

    it('shows the CRL imported from the heading of the page', async () => {
      const h = await open('u1');
      const el = page(h);
      click(el, '.import-crl-button');
      await flush(h);
      const dialog = document.querySelector('app-import-crl-dialog');
      const input = dialog?.querySelector<HTMLTextAreaElement>('.crl-input textarea');
      input!.value = CRL_PEM;
      input!.dispatchEvent(new Event('input'));
      dialog?.querySelector('form')?.dispatchEvent(new Event('submit'));
      await flush(h);
      await flush(h);
      expect(api.ca.importCrl).toHaveBeenCalledWith({ Crl: CRL_PEM });
      expect(api.ca.getCRL).toHaveBeenCalledTimes(2);
      expect(facts(el)['Number']).toBe('1');
      expect(text(el, '.crl-panel .pem-text')).toBe(CRL_PEM.replace(/\s+/g, ' '));
    });
  });

  describe('an issuer without a CRL of its own', () => {
    it('says why an issuer without cRLSign has none, and reads and publishes none', async () => {
      // a CA made from the STIR/SHAKEN templates: the policy administrator signs the CRL
      api.ca.issuers = [
        ...api.ca.issuers,
        issuer({
          ID: 'i9',
          Label: 'shaken',
          Type: AuthorityType_Enum.Shaken,
          SKID: 'skid-shaken',
          CrlSign: false,
        }),
      ];
      api.ca.certificates = [
        ...api.ca.certificates,
        certificate({
          ID: 'c9',
          SerialNumber: '99001',
          Subject: 'CN=SHAKEN 1234',
          IKID: 'skid-shaken',
          Status: CertificateStatus_Enum.Revoked,
        }),
      ];
      const el = page(await open('i9'));
      expect(tabs(el)).toContain('Revocation');
      expect(text(el, '.crl-about')).toContain('This issuer signs no CRL');
      expect(text(el, '.crl-about')).toContain('no cRLSign key usage');
      expect(api.ca.getCRL).not.toHaveBeenCalled();
      expect(el.querySelector('.crl-state')).toBeNull();
      expect(el.querySelector('.crl-facts')).toBeNull();
      expect(el.querySelector('.publish-crl')).toBeNull();
      // its certificates are revoked as any other
      expect(api.ca.listRevokedCertificates).toHaveBeenCalledWith({
        ProjectID: '',
        IKID: 'skid-shaken',
        Limit: 25,
        Cursor: 'initial',
      });
      expect(rows(el).map((r) => r[1])).toEqual(['99001']);
    });

    it('takes no CRL for an upstream CA whose certificate does not sign CRLs', async () => {
      api.ca.issuers = [...api.ca.issuers, upstreamIssuer({ CrlSign: false })];
      const el = page(await open('u1'));
      expect(text(el, '.crl-about')).toContain('This issuer signs no CRL');
      expect(api.ca.getCRL).not.toHaveBeenCalled();
      expect(el.querySelector('.publish-crl')).toBeNull();
    });

    it('shows the last CRL of a Destroyed issuer, without a state and a publish', async () => {
      api.ca.issuers = [
        ...api.ca.issuers,
        issuer({
          ID: 'i7',
          Label: 'gone',
          Status: IssuerStatus_Enum.Destroyed,
          SKID: 'skid-gone',
          CrlNumber: '12',
        }),
      ];
      api.ca.crls = [...api.ca.crls, crl('skid-gone', '12', -900)];
      const el = page(await open('i7'));
      // the key may be left with its provider: the status does not say
      expect(text(el, '.crl-about')).toBe(
        'The last revocation list this issuer signed. The issuer is destroyed: no newer one follows.',
      );
      expect(api.ca.getCRL).toHaveBeenCalledWith({ IKID: 'skid-gone' });
      expect(el.querySelector('.crl-state')).toBeNull();
      expect(facts(el)['Number']).toBe('12');
      // a last CRL is not renewed
      expect(facts(el)['Renewal window']).toBeUndefined();
      expect(el.querySelector('.publish-crl')).toBeNull();
      expect(el.querySelector('.revoked-panel')).not.toBeNull();
    });

    it('says that a Destroyed issuer never published one', async () => {
      api.ca.issuers = [
        ...api.ca.issuers,
        issuer({ ID: 'i7', Label: 'gone', Status: IssuerStatus_Enum.Destroyed, SKID: 'skid-gone' }),
      ];
      const el = page(await open('i7'));
      expect(text(el, '.crl-missing')).toBe(
        'No CRL was published before this issuer was destroyed.',
      );
      expect(el.querySelector('.crl-facts')).toBeNull();
    });

    it('has no tab while the issuer is Pending, and asks nothing when opened by its address', async () => {
      const el = page(await open('i3'));
      expect(tabs(el)).toEqual(['Overview', 'Chain', 'Profiles', 'Configuration']);
      expect(text(el, '.crl-about')).toContain('This issuer has no certificate yet');
      expect(api.ca.getCRL).not.toHaveBeenCalled();
      expect(api.ca.listRevokedCertificates).not.toHaveBeenCalled();
      expect(el.querySelector('.publish-crl')).toBeNull();
      expect(el.querySelector('.revoked-panel')).toBeNull();
    });
  });

  describe('revoked certificates', () => {
    it('lists the ones the issuer signed, in every project, without the issuer column', async () => {
      const h = await open('i1');
      const el = page(h);
      expect(api.ca.listRevokedCertificates).toHaveBeenCalledTimes(1);
      expect(api.ca.listRevokedCertificates).toHaveBeenCalledWith({
        ProjectID: '',
        IKID: ISSUING,
        Limit: 25,
        Cursor: 'initial',
      });
      expect(texts(el, '.revoked-table th')).toEqual([
        'Certificate',
        'Serial',
        'Revoked',
        'Reason',
        'Project',
      ]);
      const list = rows(el);
      // newest revocation first; not the one of another issuer
      expect(list.map((r) => r[1])).toEqual(['77003', '77004']);
      expect(list.map((r) => r[0])).toEqual([
        'CN=pay-web.acme.test, O=Acme',
        'old-webCN=server.acme.test, O=Acme',
      ]);
      expect(list.map((r) => r[3])).toEqual(['Superseded', 'Key Compromise laptop stolen']);
      expect(list.map((r) => r[4])).toEqual(['Payments (p1)', 'Organization']);
    });

    it('does not follow the project of the toolbar: the issuer signs for every project', async () => {
      TestBed.inject(TenantStore).selectProject('p1');
      const el = page(await open('i1'));
      expect(api.ca.listRevokedCertificates).toHaveBeenCalledWith(
        expect.objectContaining({ ProjectID: '', IKID: ISSUING }),
      );
      expect(rows(el)).toHaveLength(2);
    });

    it('is not read again by a publish', async () => {
      const h = await open('i1');
      click(page(h), '.publish-crl');
      await flush(h);
      await flush(h);
      expect(api.ca.publishCrls).toHaveBeenCalledTimes(1);
      expect(api.ca.listRevokedCertificates).toHaveBeenCalledTimes(1);
    });

    it('opens the certificate of a row', async () => {
      const h = await open('i1');
      click(page(h), '.revoked-table tbody tr');
      await flush(h);
      expect(TestBed.inject(Router).url).toBe('/certificates/c3');
    });

    it('says that the issuer has none', async () => {
      const el = page(await open('i4'));
      expect(text(el, '.revoked-panel app-empty-state h3')).toBe(
        'No revoked certificate of this issuer',
      );
    });

    it('is left out for a caller who may not list them', async () => {
      api.auth.scope = callerScope(Role_Enum.Viewer, ['/pb.CA/GetIssuer', '/pb.CA/GetCRL']);
      signIn(api.user, 'org1', 'Viewer');
      const el = page(await open('i1'));
      expect(el.querySelector('.revoked-panel')).toBeNull();
      expect(api.ca.listRevokedCertificates).not.toHaveBeenCalled();
      expect(text(el, '.crl-state app-status-chip')).toBe('Current');
    });
  });
});
