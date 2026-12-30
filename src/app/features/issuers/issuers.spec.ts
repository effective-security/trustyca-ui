import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { MatSelectHarness } from '@angular/material/select/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { RpcError } from '@protobuf-ts/runtime-rpc';
import { Role_Enum } from 'src/services/trustyca/protogen/orgs';
import { IssuersResponse } from 'src/services/trustyca/protogen/ca';
import {
  AuthorityType_Enum,
  Issuer,
  IssuerConfig,
  IssuerStatus_Enum,
  IssuerURLField_Enum,
  IssuerURLMode_Enum,
  IssuerURLTemplates,
  IssuerURLs,
  OrgKeyProvider,
  KeyProviderStatus_Enum,
} from 'src/services/trustyca/protogen/pkix';
import { ItemStatus_Enum } from 'src/services/trustyca/protogen/types';
import { CaUnavailableError } from 'src/services/trustyca/rpc/errors';
import { routes } from '../../app.routes';
import { TenantStore } from '../../core/tenant/tenant.store';
import { groupDigest } from '../../shared/pki/digest';
import { IssuerUrlOptions } from './issuer-url-options';
import { RegisterIssuer } from './register-issuer';
import {
  CERT_PEM,
  CRL_PEM,
  CSR_PEM,
  callerScope,
  clearStorage,
  createTestApi,
  issuer,
  ISSUER_CONFIG,
  KEY_PEM,
  OWNER_METHODS,
  profile,
  REQUEST_SHA256,
  ROOT_PEM,
  SIGNED_SHA256,
  signIn,
  TestApi,
  upstreamIssuer,
  urlTemplates,
  VIEWER_METHODS,
} from '../../testing/test-api';

/** The public host of the deployment: neither the console nor the API is served there */
const PKI_AIA = 'http://pki.acme.test/v1/cert/:ISSUER_ID';
const PKI_OCSP = 'http://pki.acme.test/v1/ocspi/:ISSUER_ID';
const PKI_CRL = 'http://pki.acme.test/v1/crl/:ISSUER_ID';
/** A second listener the operator allows for the issuer certificate */
const ALT_AIA = 'https://pki-b.acme.test/v1/cert/:ISSUER_ID';

const unavailable = () =>
  new CaUnavailableError(new RpcError('CA is not available', 'UNAVAILABLE'));

describe('Issuers', () => {
  let api: TestApi;

  beforeEach(() => {
    clearStorage();
    api = createTestApi();
    TestBed.configureTestingModule({ providers: [provideRouter(routes), ...api.providers] });
    signIn(api.user);
  });

  afterEach(() => clearStorage());

  /** Lets the fakes answer and renders the page and the overlays */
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
  /**
   * Flushes until the condition holds. A SHA-256 is computed by the
   * platform off the event loop, so what follows it is some turns away.
   */
  const until = async (harness: RouterTestingHarness, done: () => boolean) => {
    for (let turn = 0; turn < 100 && !done(); turn++) {
      await flush(harness);
    }
    await flush(harness);
  };
  const url = () => TestBed.inject(Router).url;
  const page = (harness: RouterTestingHarness) => harness.fixture.nativeElement as HTMLElement;
  const texts = (root: ParentNode | null | undefined, selector: string) =>
    Array.from(root?.querySelectorAll(selector) ?? []).map((e) => e.textContent?.trim());
  const setValue = (input: Element | null | undefined, value: string) => {
    if (input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement) {
      input.value = value;
      input.dispatchEvent(new Event('input'));
    }
  };
  const submit = (form: Element | null | undefined) => form?.dispatchEvent(new Event('submit'));
  /** The value of one of the URL fields ('.aia-url', '.ocsp-url', '.crl-url'), text or choice */
  const address = (el: HTMLElement, field: string) =>
    el.querySelector<HTMLInputElement>(`${field} input`)?.value ??
    el.querySelector(`${field} .mat-mdc-select-value`)?.textContent?.trim();
  const hint = (el: HTMLElement, field: string) =>
    el.querySelector(`${field} .url-hint`)?.textContent?.replace(/\s+/g, ' ').trim();
  const click = (root: ParentNode | null | undefined, selector: string) =>
    root?.querySelector<HTMLElement>(selector)?.click();
  const select = async (harness: RouterTestingHarness, selector: string, option: string) => {
    const loader = TestbedHarnessEnvironment.loader(harness.fixture);
    const field = await loader.getHarness(MatSelectHarness.with({ selector }));
    await field.open();
    await field.clickOptions({ text: new RegExp('^' + option) });
    if (await field.isMultiple()) await field.close();
    await flush(harness);
  };

  describe('list', () => {
    it('flags unlisted addresses on Active and Pending issuers only', async () => {
      for (const row of api.ca.issuers)
        row.UnlistedURLs = [
          IssuerURLField_Enum.AiaURL,
          IssuerURLField_Enum.OcspURL,
          IssuerURLField_Enum.CrlURL,
        ];
      api.ca.issuers[1].UnlistedURLs = [];
      const h = await open('/issuers');
      expect(texts(page(h), '.url-warning')).toEqual([
        'Unlisted AIA, OCSP, CRL',
        'Unlisted AIA, OCSP, CRL',
      ]);
      await h.navigateByUrl('/issuers/i1/configuration');
      await flush(h);
      expect(texts(page(h), '.unlisted-urls li')).toEqual([
        'AIA ' + ISSUER_CONFIG.AiaURL,
        'OCSP ' + ISSUER_CONFIG.OcspURL,
        'CRL ' + ISSUER_CONFIG.CrlURL,
      ]);
    });

    it('keeps an unchecked page distinct from a clean page and clears on filter change', async () => {
      api.ca.listIssuers.mockResolvedValueOnce(
        IssuersResponse.create({
          // the server reports no addresses for a retired issuer: nothing was left unchecked
          Issuers: [issuer(), issuer({ ID: 'i8', Status: IssuerStatus_Enum.Archived })],
          URLsUnchecked: true,
        }),
      );
      const h = await open('/issuers');
      expect(page(h).querySelector('.unchecked-urls')?.textContent).toContain('could not check');
      expect(texts(page(h), '.url-warning')).toEqual(['Addresses unchecked']);
      await select(h, '.status-filter', 'Active');
      expect(page(h).querySelector('.unchecked-urls')).toBeNull();
      expect(texts(page(h), '.url-warning')).toEqual([]);
    });

    it('gives a clipped cell its own text as the hover title', async () => {
      const el = page(await open('/issuers'));
      const clipped = Array.from(el.querySelectorAll('.row-sub'));
      expect(clipped.length).toBeGreaterThan(0);
      for (const cell of clipped) {
        expect(cell.getAttribute('title')).toBe(cell.textContent?.trim());
      }
    });

    it('lists the issuers of the org with their status and remembers the labels', async () => {
      const h = await open('/issuers');
      const el = page(h);
      expect(api.ca.listIssuers).toHaveBeenCalledWith({
        ProjectID: '',
        Status: IssuerStatus_Enum.Unknown,
        Type: AuthorityType_Enum.Unknown,
        Limit: 25,
        Cursor: 'initial',
      });
      expect(texts(el, 'td.primary')).toEqual([
        'issuingCN=Acme Issuing CA, O=Acme',
        'payments-rootCN=Payments Root CA, O=Acme',
        'externalCN=Externally Signed CA, O=Acme',
        'legacyCN=Legacy Issuing CA, O=Acme',
      ]);
      expect(texts(el, 'app-status-chip')).toEqual(['Active', 'Active', 'Pending', 'Archived']);
      expect(texts(el, 'th')).toEqual(['Issuer', 'Type', 'Status', 'Scope', 'Valid until', 'CRL']);
      expect(el.querySelector('.register-link')).not.toBeNull();
      expect(el.querySelector('.import-link')).not.toBeNull();
      const tenant = TestBed.inject(TenantStore);
      expect(tenant.issuerLabel('a1b2c3d4e5f6')).toBe('issuing');
      expect(tenant.issuerLabel('root-p1')).toBe('payments-root');
      expect(tenant.issuerLabel('')).toBeUndefined();
    });

    it('filters by status and type, and follows the project selection', async () => {
      const h = await open('/issuers');
      const el = page(h);
      await select(h, '.status-filter', 'Active');
      expect(api.ca.listIssuers).toHaveBeenLastCalledWith(
        expect.objectContaining({ Status: IssuerStatus_Enum.Active, Cursor: 'initial' }),
      );
      expect(texts(el, 'td.primary').length).toBe(2);
      await select(h, '.type-filter', 'Root');
      expect(api.ca.listIssuers).toHaveBeenLastCalledWith(
        expect.objectContaining({
          Status: IssuerStatus_Enum.Active,
          Type: AuthorityType_Enum.Root,
        }),
      );
      expect(texts(el, 'td.primary')).toEqual(['payments-rootCN=Payments Root CA, O=Acme']);
      click(el, '.clear-filters');
      await flush(h);
      expect(texts(el, 'td.primary').length).toBe(4);

      api.user.setProjectId('p1');
      await flush(h);
      expect(api.ca.listIssuers).toHaveBeenLastCalledWith(
        expect.objectContaining({ ProjectID: 'p1' }),
      );
      expect(texts(el, 'td.primary')).toEqual(['payments-rootCN=Payments Root CA, O=Acme']);
      expect(el.querySelector('.panel-header p')?.textContent).toContain(
        'the project Payments (p1)',
      );
    });

    it('opens an issuer from its row and hides the actions from a Viewer', async () => {
      api.auth.scope = callerScope(Role_Enum.Viewer, VIEWER_METHODS);
      signIn(api.user, 'org1', 'Viewer');
      const h = await open('/issuers');
      const el = page(h);
      expect(el.querySelector('.register-link')).toBeNull();
      expect(el.querySelector('.import-link')).toBeNull();
      el.querySelectorAll<HTMLElement>('tr.mat-mdc-row')[0].click();
      await flush(h);
      expect(url()).toBe('/issuers/i1/overview');
      expect(el.querySelector('.archive-button')).toBeNull();
    });

    it('shows the unavailable state when the CA does not answer and tries again', async () => {
      api.ca.listIssuers.mockRejectedValueOnce(unavailable());
      const h = await open('/issuers');
      const el = page(h);
      const state = el.querySelector('app-ca-unavailable');
      expect(state?.textContent).toContain('CA service unavailable');
      expect(state?.textContent).toContain('CA is not available');
      expect(el.querySelector('app-data-table')).toBeNull();
      click(state, '.retry-button');
      await flush(h);
      expect(api.ca.listIssuers).toHaveBeenCalledTimes(2);
      expect(el.querySelector('app-ca-unavailable')).toBeNull();
      expect(texts(el, 'td.primary').length).toBe(4);
    });
  });

  describe('details', () => {
    it('shows the overview, the chain and the profiles of an Active issuer', async () => {
      const h = await open('/issuers/i1');
      const el = page(h);
      expect(url()).toBe('/issuers/i1/overview');
      expect(el.querySelector('h1')?.textContent).toBe('issuing');
      expect(el.querySelector('.eyebrow')?.textContent).toContain('Issuing authority');
      expect(texts(el, '.issuer-chips app-status-chip')).toEqual(['Active']);
      expect(texts(el, '.issuer-chips .subtle-tag')).toEqual([
        'ID i1',
        'Organization',
        'Key in inmem',
      ]);
      expect(texts(el, 'a[mat-tab-link]')).toEqual([
        'Overview',
        'Chain',
        'Profiles',
        'Revocation',
        'Configuration',
      ]);
      expect(el.querySelector('.archive-button')).not.toBeNull();
      expect(el.querySelector('.activate-button')).toBeNull();
      expect(el.querySelector('.destroy-button')).toBeNull();
      const values = texts(el, '.kv-list dd');
      expect(values).toContain('CN=Acme Issuing CA, O=Acme');
      expect(values).toContain('A1:B2:C3:D4:E5:F6');
      expect(values).toContain('3');
      expect(el.querySelector('.breadcrumb')?.textContent).toContain('Issuers');

      await h.navigateByUrl('/issuers/i1/chain');
      await flush(h);
      expect(texts(el, '.pem-title')).toEqual(['Issuer certificate', 'Root']);
      expect(el.querySelector('.certificate-viewer .pem-text')?.textContent).toBe(CERT_PEM);
      expect(el.querySelector('.bundle-button')).not.toBeNull();

      await h.navigateByUrl('/issuers/i1/profiles');
      await flush(h);
      expect(api.ca.listProfiles).toHaveBeenCalledWith({
        ProjectID: '',
        IssuerLabel: 'issuing',
        Limit: 200,
        Cursor: 'initial',
      });
      expect(api.ca.listProfiles).toHaveBeenCalledWith({
        ProjectID: '',
        Labels: ['tenant_ca'],
        Limit: 200,
        Cursor: 'initial',
      });
      expect(texts(el, '.bound-profiles a')).toEqual(['server', 'client']);
      expect(texts(el, '.allowed-profiles a')).toEqual(['tenant_ca']);
      expect(el.querySelector('.register-link')?.getAttribute('href')).toBe(
        '/profiles/register?issuer=issuing',
      );
      expect(api.ca.getIssuer).toHaveBeenCalledTimes(1);

      el.querySelector<HTMLElement>('.bound-profiles a')?.click();
      await flush(h);
      expect(url()).toBe('/profiles/pf1');
    });

    it('points out an allowed profile that no profile answers, and a profile of another issuer', async () => {
      api.ca.issuers = api.ca.issuers.map((i) =>
        i.ID === 'i1'
          ? Issuer.create({
              ...i,
              Config: IssuerConfig.create({
                ...ISSUER_CONFIG,
                AllowedProfiles: ['tenant_ca', 'gone', 'payments-ca'],
              }),
            })
          : i,
      );
      const h = await open('/issuers/i1/profiles');
      const el = page(h);
      expect(texts(el, '.allowed-profiles a')).toEqual(['tenant_ca']);
      expect(texts(el, '.allowed-profiles .missing')).toEqual([
        'gone: no such profile',
        'payments-ca: no such profile',
      ]);
    });

    it('hides Register from a Viewer on the Profiles tab and shows the unavailable state', async () => {
      api.auth.scope = callerScope(Role_Enum.Viewer, VIEWER_METHODS);
      signIn(api.user, 'org1', 'Viewer');
      api.ca.listProfiles.mockRejectedValueOnce(unavailable());
      const h = await open('/issuers/i1/profiles');
      const el = page(h);
      expect(el.querySelector('app-ca-unavailable')).not.toBeNull();
      click(el, 'app-ca-unavailable .retry-button');
      await flush(h);
      expect(el.querySelector('app-ca-unavailable')).toBeNull();
      expect(texts(el, '.bound-profiles a')).toEqual(['server', 'client']);
      expect(el.querySelector('.register-link')).toBeNull();
    });

    it('requires confirmation of the same-scope Active issuer and blocks a stale replacement', async () => {
      api.ca.issuers[2].Label = 'issuing';
      const h = await open('/issuers/i3/chain');
      const el = page(h);
      expect(el.querySelector('.renew-link')).toBeNull();
      click(el, '.activate-button');
      await flush(h);
      const dialog = document.querySelector('app-activate-issuer-dialog');
      expect(dialog?.querySelector('.replacement-digest')?.textContent).toContain('i1');
      setValue(dialog?.querySelector('.certificate-input textarea'), CERT_PEM);
      submit(dialog?.querySelector('form'));
      await flush(h);
      expect(api.ca.createCeremony).not.toHaveBeenCalled();
      click(dialog, '.confirm-replacement input');
      submit(dialog?.querySelector('form'));
      await until(h, () => url() === '/ceremonies/cm10');
      expect(api.ca.createCeremony.mock.calls[0][0].IssuerActivation).toMatchObject({
        ID: 'i3',
        ReplaceID: 'i1',
      });
      expect(texts(el, '.preview-list dd')).toContain(issuer().Sha256);
      expect(el.querySelector('a[href="/issuers/i1"]')).not.toBeNull();
      await api.ca.updateIssuer({ ID: 'i1', Status: IssuerStatus_Enum.Archived });
      click(el, '.execute-button');
      await flush(h);
      click(document.querySelector('app-confirm-dialog'), '.confirm-button');
      await flush(h);
      expect(el.textContent).toContain('no longer Active');
      expect(el.querySelector('.execute-button')).toBeNull();
      // the page read the issuer again: the request was not sent for the server to refuse
      expect(api.ca.executeCeremony).not.toHaveBeenCalled();
    });

    it('shows the request packet of a Pending issuer and activates it in a ceremony', async () => {
      const h = await open('/issuers/i3/chain');
      const el = page(h);
      expect(el.querySelector('.pending-note')?.textContent).toContain(
        'has its key and waits for its certificate',
      );
      expect(texts(el, '.pem-title')).toEqual(['Signing request', 'Issuer certificate', 'Root']);
      expect(el.querySelector('.csr-viewer .pem-text')?.textContent).toContain(
        'CERTIFICATE REQUEST',
      );
      // the digest the signing tier shows before it approves
      expect(el.querySelector('.csr-digest code')?.textContent).toBe(groupDigest(REQUEST_SHA256));
      expect(el.querySelector('.csr-how')?.textContent).toContain('trustyca ca issuer sign');
      expect(el.querySelector('.archive-button')).toBeNull();
      expect(el.querySelector('.sign-link')).toBeNull();
      click(el, '.activate-button');
      await flush(h);
      const dialog = document.querySelector('app-activate-issuer-dialog');
      expect(dialog?.textContent).toContain('Activate external');
      submit(dialog?.querySelector('form'));
      await flush(h);
      expect(api.ca.createCeremony).not.toHaveBeenCalled();
      expect(texts(dialog, 'mat-error')).toEqual(['Issuer certificate is required.']);

      setValue(dialog?.querySelector('.certificate-input textarea'), 'not a pem');
      await flush(h);
      expect(texts(dialog, 'mat-error')[0]).toContain('Paste a PEM block');
      expect(dialog?.querySelector('.certificate-digest')).toBeNull();
      setValue(dialog?.querySelector('.certificate-input textarea'), CERT_PEM);
      setValue(dialog?.querySelector('.root-input textarea'), ROOT_PEM);
      await until(h, () => dialog?.querySelector('.certificate-digest') != null);
      expect(dialog?.querySelector('.certificate-digest code')?.textContent).toBe(
        groupDigest(SIGNED_SHA256),
      );
      submit(dialog?.querySelector('form'));
      await until(h, () => url() === '/ceremonies/cm10');
      // the console asks for a ceremony: it never activates an issuer directly
      expect(api.ca.createCeremony).toHaveBeenCalledWith({
        ProjectID: '',
        IssuerActivation: {
          ID: 'i3',
          Certificate: CERT_PEM,
          Intermediates: '',
          Root: ROOT_PEM,
          ProjectID: '',
        },
      });
      expect(api.ca.activateIssuer).not.toHaveBeenCalled();
      expect(document.querySelector('app-activate-issuer-dialog')).toBeNull();
      expect(url()).toBe('/ceremonies/cm10');
      expect(el.querySelector('h1')?.textContent).toBe('external');

      click(el, '.execute-button');
      await flush(h);
      click(document.querySelector('app-confirm-dialog'), '.confirm-button');
      await flush(h);
      expect(api.ca.activateIssuer).toHaveBeenCalledTimes(1);
      click(el, '.result-link');
      await flush(h);
      expect(url()).toBe('/issuers/i3/overview');
      expect(texts(el, '.issuer-chips app-status-chip')).toEqual(['Active']);
      expect(el.querySelector('.pending-note')).toBeNull();
      expect(el.querySelector('.archive-button')).not.toBeNull();
    });

    it('does not send a certificate that is not the one the signing tier showed', async () => {
      const h = await open('/issuers/i3');
      click(page(h), '.activate-button');
      await flush(h);
      const dialog = document.querySelector('app-activate-issuer-dialog');
      setValue(dialog?.querySelector('.certificate-input textarea'), CERT_PEM);
      setValue(dialog?.querySelector('.expected-digest'), 'not a digest');
      await flush(h);
      submit(dialog?.querySelector('form'));
      await flush(h);
      expect(texts(dialog, 'mat-error')).toEqual(['A SHA-256 has 64 hex characters.']);
      expect(api.ca.createCeremony).not.toHaveBeenCalled();

      // another digest than the one of the certificate
      setValue(dialog?.querySelector('.expected-digest'), 'ff'.repeat(32));
      submit(dialog?.querySelector('form'));
      await until(h, () => dialog?.querySelector('.digest-mismatch') != null);
      expect(dialog?.querySelector('.digest-mismatch')?.textContent).toBe(
        'This is not the certificate the signing tier showed: its SHA-256 is ' +
          `${groupDigest(SIGNED_SHA256)}. Nothing was sent.`,
      );
      expect(api.ca.createCeremony).not.toHaveBeenCalled();

      // the alert is of the digests that were compared: it goes when one of them changes
      setValue(dialog?.querySelector('.expected-digest'), 'ee'.repeat(32));
      await flush(h);
      expect(dialog?.querySelector('.digest-mismatch')).toBeNull();

      // the digest as a person reads it: upper case, in groups, with colons
      const spoken = SIGNED_SHA256.toUpperCase().match(/.{2}/g)?.join(':') ?? '';
      setValue(dialog?.querySelector('.expected-digest'), ` ${spoken} `);
      // a second submit while the digest is computed asks for nothing more
      submit(dialog?.querySelector('form'));
      submit(dialog?.querySelector('form'));
      await until(h, () => url() === '/ceremonies/cm10');
      expect(api.ca.createCeremony).toHaveBeenCalledTimes(1);
      expect(url()).toBe('/ceremonies/cm10');
    });

    it('keeps the refusal of the server in the dialog of the activation', async () => {
      api.ca.createCeremony.mockRejectedValueOnce(
        new RpcError(
          'failed to activate issuer: certificate is for another key',
          'INVALID_ARGUMENT',
        ),
      );
      const h = await open('/issuers/i3');
      click(page(h), '.activate-button');
      await flush(h);
      const dialog = document.querySelector('app-activate-issuer-dialog');
      setValue(dialog?.querySelector('.certificate-input textarea'), CERT_PEM);
      submit(dialog?.querySelector('form'));
      await until(h, () => api.ca.createCeremony.mock.calls.length > 0);
      expect(dialog?.textContent).toContain('certificate is for another key');
      expect(document.querySelector('app-activate-issuer-dialog')).not.toBeNull();
      click(dialog, 'button[mat-dialog-close]');
      await flush(h);
      expect(document.querySelector('app-activate-issuer-dialog')).toBeNull();
      expect(url()).toBe('/issuers/i3/overview');
    });

    it('deletes a Pending issuer and frees its label', async () => {
      const h = await open('/issuers/i3');
      const el = page(h);
      click(el, '.delete-button');
      await flush(h);
      const dialog = document.querySelector('app-confirm-dialog');
      expect(dialog?.textContent).toContain('Delete external?');
      expect(dialog?.textContent).toContain('its label is free again');
      click(dialog, '.confirm-button');
      await flush(h);
      expect(api.ca.deleteIssuer).toHaveBeenCalledWith({ ID: 'i3', ProjectID: '' });
      expect(url()).toBe('/issuers');
      expect(api.ca.issuers.some((i) => i.ID === 'i3')).toBe(false);
      expect(texts(el, 'td.primary')).toEqual([
        'issuingCN=Acme Issuing CA, O=Acme',
        'payments-rootCN=Payments Root CA, O=Acme',
        'legacyCN=Legacy Issuing CA, O=Acme',
      ]);
    });

    it('offers no removal of an issuer that was active', async () => {
      const h = await open('/issuers/i1');
      expect(page(h).querySelector('.delete-button')).toBeNull();
      await h.navigateByUrl('/issuers/i4');
      await flush(h);
      expect(page(h).querySelector('h1')?.textContent).toBe('legacy');
      expect(page(h).querySelector('.delete-button')).toBeNull();
    });

    it('offers a Viewer no action on a Pending issuer', async () => {
      api.auth.scope = callerScope(Role_Enum.Viewer, VIEWER_METHODS);
      const h = await open('/issuers/i3');
      const el = page(h);
      expect(el.querySelector('h1')?.textContent).toBe('external');
      expect(el.querySelector('.delete-button')).toBeNull();
      expect(el.querySelector('.activate-button')).toBeNull();
    });

    it('needs the ceremony method for the key operations', async () => {
      // an Admin of an older server without ceremonies: the operations are not offered
      api.auth.scope = callerScope(
        Role_Enum.Owner,
        OWNER_METHODS.filter((m) => m !== '/pb.CA/CreateCeremony'),
      );
      const h = await open('/issuers/i3');
      expect(page(h).querySelector('.activate-button')).toBeNull();
      expect(page(h).querySelector('.delete-button')).not.toBeNull();
      await h.navigateByUrl('/issuers/i1');
      await flush(h);
      expect(page(h).querySelector('.sign-link')).toBeNull();
      expect(page(h).querySelector('.renew-link')).toBeNull();
      await h.navigateByUrl('/issuers/i1/renew');
      await flush(h);
      expect(page(h).querySelector('app-register-issuer')).toBeNull();
      expect(page(h).querySelector('app-import-issuer')).toBeNull();
      expect(page(h).querySelector('.archive-button')).not.toBeNull();
    });

    it('archives an Active issuer, then destroys its key in a ceremony', async () => {
      const h = await open('/issuers/i1');
      const el = page(h);
      click(el, '.archive-button');
      await flush(h);
      let dialog = document.querySelector('app-confirm-dialog');
      expect(dialog?.textContent).toContain('Archive issuing?');
      expect(dialog?.textContent).toContain('CRL and the OCSP responses keep being served');
      expect(dialog?.querySelector('input')).toBeNull();
      click(dialog, '.confirm-button');
      await flush(h);
      expect(api.ca.updateIssuer).toHaveBeenCalledWith({
        ID: 'i1',
        Status: IssuerStatus_Enum.Archived,
        ProjectID: '',
      });
      expect(texts(el, '.issuer-chips app-status-chip')).toEqual(['Archived']);
      expect(el.querySelector('.archive-button')).toBeNull();
      expect(el.querySelector('.destroy-button')).not.toBeNull();

      click(el, '.destroy-button');
      await flush(h);
      dialog = document.querySelector('app-confirm-dialog');
      expect(dialog?.textContent).toContain('Ask to destroy issuing?');
      expect(dialog?.textContent).toContain('Nothing is destroyed until it is approved');
      expect(dialog?.textContent).toContain('no CRL and no OCSP response');
      // asking destroys nothing: the label is typed when the ceremony is executed
      expect(dialog?.querySelector('input')).toBeNull();
      click(dialog, '.confirm-button');
      await flush(h);
      expect(api.ca.createCeremony).toHaveBeenCalledWith({
        ProjectID: '',
        IssuerDestruction: { ID: 'i1', Status: IssuerStatus_Enum.Destroyed, ProjectID: '' },
      });
      expect(api.ca.updateIssuer).toHaveBeenCalledTimes(1);
      expect(url()).toBe('/ceremonies/cm10');
      expect(api.ca.issuers.find((i) => i.ID === 'i1')?.Status).toBe(IssuerStatus_Enum.Archived);

      click(el, '.execute-button');
      await flush(h);
      dialog = document.querySelector('app-confirm-dialog');
      const confirm = dialog?.querySelector<HTMLButtonElement>('.confirm-button');
      expect(confirm?.disabled).toBe(true);
      setValue(dialog?.querySelector('input'), 'issuing');
      await flush(h);
      confirm?.click();
      await flush(h);
      expect(api.ca.updateIssuer).toHaveBeenLastCalledWith({
        ID: 'i1',
        Status: IssuerStatus_Enum.Destroyed,
        ProjectID: '',
      });
      click(el, '.result-link');
      await flush(h);
      expect(texts(el, '.issuer-chips app-status-chip')).toEqual(['Destroyed']);
      expect(el.querySelector('.destroy-button')).toBeNull();
    });

    it('asks to destroy an issuer and leave its key with the provider', async () => {
      api.ca.issuers = api.ca.issuers.map((i) =>
        i.ID === 'i4' ? { ...i, KeyProvider: 'kms-issuing', KeyProviderID: 'kp1' } : i,
      );
      const h = await open('/issuers/i4');
      click(page(h), '.destroy-button');
      await flush(h);
      const dialog = document.querySelector('app-confirm-dialog');
      const leave = dialog?.querySelector<HTMLInputElement>('.choice input');
      expect(dialog?.querySelector('.choice')?.textContent).toContain(
        'Leave the key in kms-issuing',
      );
      expect(dialog?.querySelector('.choice-hint')?.textContent).toContain('can still sign');
      // true with and without the choice
      expect(dialog?.querySelector('.consequences')?.textContent).toContain(
        'kms-issuing is asked to remove its private key, unless you leave it there. The audit event says what became of the key.',
      );
      expect(dialog?.querySelector('.message')?.textContent).not.toContain('key');
      // the hint is read with the checkbox
      expect(leave?.getAttribute('aria-describedby')).toBe(
        dialog?.querySelector('.choice-hint')?.id,
      );
      // the key is removed unless the person says otherwise
      expect(leave?.checked).toBe(false);
      leave?.click();
      await flush(h);
      click(dialog, '.confirm-button');
      await flush(h);
      expect(api.ca.createCeremony).toHaveBeenCalledWith({
        ProjectID: '',
        IssuerDestruction: {
          ID: 'i4',
          Status: IssuerStatus_Enum.Destroyed,
          ProjectID: '',
          LeaveKey: true,
        },
      });
    });

    it('warns when the server does not know the choice to leave the key', async () => {
      api.ca.issuers = api.ca.issuers.map((i) =>
        i.ID === 'i4' ? { ...i, KeyProvider: 'kms-issuing' } : i,
      );
      const create = api.ca.createCeremony.getMockImplementation()!;
      // an older server drops the field and answers the ceremony without it
      api.ca.createCeremony.mockImplementationOnce((req) =>
        create({
          ...req,
          IssuerDestruction: { ID: 'i4', Status: IssuerStatus_Enum.Destroyed, ProjectID: '' },
        }),
      );
      const h = await open('/issuers/i4');
      click(page(h), '.destroy-button');
      await flush(h);
      const dialog = document.querySelector('app-confirm-dialog');
      dialog?.querySelector<HTMLInputElement>('.choice input')?.click();
      await flush(h);
      click(dialog, '.confirm-button');
      await flush(h);
      // the ceremony is open for the person to cancel
      expect(url()).toMatch(/^\/ceremonies\/cm/);
      expect(document.body.textContent).toContain(
        'The server did not keep the choice to leave the key: this ceremony asks kms-issuing to remove it. Cancel it to keep the key.',
      );
    });

    it('keeps the warning when the page of the ceremony does not open', async () => {
      api.ca.issuers = api.ca.issuers.map((i) =>
        i.ID === 'i4' ? { ...i, KeyProvider: 'kms-issuing' } : i,
      );
      const create = api.ca.createCeremony.getMockImplementation()!;
      api.ca.createCeremony.mockImplementationOnce((req) =>
        create({
          ...req,
          IssuerDestruction: { ID: 'i4', Status: IssuerStatus_Enum.Destroyed, ProjectID: '' },
        }),
      );
      const h = await open('/issuers/i4');
      vi.spyOn(TestBed.inject(Router), 'navigate').mockRejectedValueOnce(new Error('no chunk'));
      click(page(h), '.destroy-button');
      await flush(h);
      const dialog = document.querySelector('app-confirm-dialog');
      dialog?.querySelector<HTMLInputElement>('.choice input')?.click();
      await flush(h);
      click(dialog, '.confirm-button');
      await flush(h);
      // the ceremony exists, whatever became of its page
      expect(document.body.textContent).toContain(
        'The server did not keep the choice to leave the key',
      );
      expect(document.body.textContent).not.toContain('Could not ask for the destruction');
      expect(page(h).querySelector<HTMLButtonElement>('.destroy-button')?.disabled).toBe(false);
    });

    it.each([
      ['fails', () => Promise.reject(new Error('no chunk'))],
      ['is canceled', () => Promise.resolve(false)],
    ])('says that the ceremony was created when the way to its page %s', async (_, navigate) => {
      const h = await open('/issuers/i4');
      vi.spyOn(TestBed.inject(Router), 'navigate').mockImplementationOnce(navigate);
      click(page(h), '.destroy-button');
      await flush(h);
      click(document.querySelector('app-confirm-dialog'), '.confirm-button');
      await flush(h);
      expect(document.body.textContent).toContain(
        'The ceremony for legacy was created, but its page did not open. Find it under Ceremonies.',
      );
      expect(document.body.textContent).not.toContain('Could not ask for the destruction');
    });

    it('removes the key of a provider unless the person leaves it', async () => {
      api.ca.issuers = api.ca.issuers.map((i) =>
        i.ID === 'i4' ? { ...i, KeyProvider: 'kms-issuing' } : i,
      );
      const h = await open('/issuers/i4');
      click(page(h), '.destroy-button');
      await flush(h);
      click(document.querySelector('app-confirm-dialog'), '.confirm-button');
      await flush(h);
      expect(api.ca.createCeremony).toHaveBeenCalledWith({
        ProjectID: '',
        IssuerDestruction: { ID: 'i4', Status: IssuerStatus_Enum.Destroyed, ProjectID: '' },
      });
    });

    it('does not offer to leave a software key, which no provider has', async () => {
      const h = await open('/issuers/i4');
      click(page(h), '.destroy-button');
      await flush(h);
      const dialog = document.querySelector('app-confirm-dialog');
      expect(dialog?.textContent).toContain('Ask to destroy legacy?');
      expect(dialog?.querySelector('.consequences')?.textContent).toContain(
        'Its private key is destroyed.',
      );
      expect(dialog?.querySelector('.choice')).toBeNull();
    });

    it('reports a refusal to ask for the destruction and stays on the issuer', async () => {
      api.ca.createCeremony.mockRejectedValueOnce(
        new RpcError('a ceremony of the issuer is already open', 'FAILED_PRECONDITION'),
      );
      const h = await open('/issuers/i4');
      click(page(h), '.destroy-button');
      await flush(h);
      click(document.querySelector('app-confirm-dialog'), '.confirm-button');
      await flush(h);
      expect(url()).toBe('/issuers/i4/overview');
      expect(document.body.textContent).toContain('Could not ask for the destruction of legacy');
    });

    it('names the project of a project issuer in the change (BE-5)', async () => {
      const h = await open('/issuers/i2');
      const el = page(h);
      expect(texts(el, '.issuer-chips .subtle-tag')).toContain('Payments (p1)');
      click(el, '.archive-button');
      await flush(h);
      click(document, '.confirm-button');
      await flush(h);
      expect(api.ca.updateIssuer).toHaveBeenCalledWith({
        ID: 'i2',
        Status: IssuerStatus_Enum.Archived,
        ProjectID: 'p1',
      });
    });

    it('preserves unavailable allowed labels while adding a wildcard profile', async () => {
      api.ca.profiles = [
        profile({ Label: 'web', IssuerLabel: '*' }),
        profile({ ID: 'bound', Label: 'bound' }),
      ];
      const h = await open('/issuers/i1/configuration');
      click(page(h), '.edit-button');
      await flush(h);
      const field = await TestbedHarnessEnvironment.loader(h.fixture).getHarness(
        MatSelectHarness.with({ selector: '.allowed-select' }),
      );
      expect(await field.isMultiple()).toBe(true);
      await field.open();
      expect(await Promise.all((await field.getOptions()).map((o) => o.getText()))).toEqual([
        'web',
        'tenant_ca (previously configured)',
      ]);
      await field.clickOptions({ text: 'web' });
      await field.close();
      submit(page(h).querySelector('form.config-panel'));
      await flush(h);
      expect(api.ca.updateIssuer).toHaveBeenCalledWith(
        expect.objectContaining({
          Config: expect.objectContaining({ AllowedProfiles: ['web', 'tenant_ca'] }),
        }),
      );
    });

    it('edits the configuration with UpdateIssuer{Config} and shows a conflict inline', async () => {
      api.ca.profiles.push(profile({ ID: 'web', Label: 'web', IssuerLabel: '*' }));
      const h = await open('/issuers/i1/configuration');
      const el = page(h);
      expect(texts(el, '.kv-list dd')).toContain('48h');
      expect(texts(el, '.kv-list dd')).toContain('tenant_ca');
      click(el, '.edit-button');
      await flush(h);
      const crl = el.querySelector<HTMLInputElement>('input[formControlName="CrlExpiry"]');
      expect(crl?.value).toBe('48h');
      setValue(crl, '72h');
      await select(h, '.allowed-select', 'web');
      submit(el.querySelector('form.config-panel'));
      await flush(h);
      expect(api.ca.updateIssuer).toHaveBeenCalledWith({
        ID: 'i1',
        Config: expect.objectContaining({
          CrlExpiry: '72h',
          AllowedProfiles: ['tenant_ca', 'web'],
          AiaURL: 'http://localhost:8888/v1/cert/:ISSUER_ID',
        }),
        ProjectID: '',
      });
      expect(el.querySelector('form.config-panel')).toBeNull();
      expect(texts(el, '.kv-list dd')).toContain('72h');
      expect(texts(el, '.kv-list dd')).toContain('tenant_ca, web');

      api.ca.updateIssuer.mockRejectedValueOnce(
        new RpcError('conflict: profile "nope" does not exist', 'FAILED_PRECONDITION'),
      );
      click(el, '.edit-button');
      await flush(h);
      setValue(el.querySelector('input[formControlName="CrlExpiry"]'), 'soon');
      submit(el.querySelector('form.config-panel'));
      await flush(h);
      expect(api.ca.updateIssuer).toHaveBeenCalledTimes(1);
      expect(el.querySelector('mat-error')?.textContent).toContain('duration');
      setValue(el.querySelector('input[formControlName="CrlExpiry"]'), '96h');
      submit(el.querySelector('form.config-panel'));
      await flush(h);
      expect(api.ca.updateIssuer).toHaveBeenCalledTimes(2);
      const error = el.querySelector('app-request-error .request-error');
      expect(error?.classList.contains('kind-conflict')).toBe(true);
      expect(error?.textContent).toContain('the server refused the request');
      expect(error?.textContent).toContain('profile "nope" does not exist');
      expect(el.querySelector('form.config-panel')).not.toBeNull();
    });

    it('lets an issuer keep an address the server no longer lists, and change it to a listed one', async () => {
      api.ca.issuers[0].UnlistedURLs = [IssuerURLField_Enum.AiaURL];
      api.ca.issuerUrls = IssuerURLs.create({
        AiaURL: urlTemplates(PKI_AIA, [PKI_AIA, ALT_AIA]),
        OcspURL: urlTemplates(),
        CrlURL: urlTemplates(PKI_CRL),
      });
      const h = await open('/issuers/i1/configuration');
      const el = page(h);
      click(el, '.edit-button');
      await flush(h);
      // the issuer was registered before the list: its address is in place and may stay
      expect(address(el, '.aia-url')).toBe(ISSUER_CONFIG.AiaURL);
      expect(hint(el, '.aia-url')).toContain('no longer lists this address');
      // an address of the issuer is never replaced by the one the server suggests
      expect(address(el, '.crl-url')).toBe(ISSUER_CONFIG.CrlURL);
      expect(hint(el, '.crl-url')).toContain(
        'Not the public host the server suggests (pki.acme.test).',
      );
      expect(address(el, '.ocsp-url')).toBe(ISSUER_CONFIG.OcspURL);
      expect(hint(el, '.ocsp-url')).toBeUndefined();
      setValue(el.querySelector('input[formControlName="CrlExpiry"]'), '72h');
      submit(el.querySelector('form.config-panel'));
      await flush(h);
      expect(api.ca.updateIssuer).toHaveBeenLastCalledWith({
        ID: 'i1',
        Config: expect.objectContaining({
          AiaURL: ISSUER_CONFIG.AiaURL,
          CrlURL: ISSUER_CONFIG.CrlURL,
          CrlExpiry: '72h',
        }),
        ProjectID: '',
      });

      expect(el.querySelector('.unlisted-urls')?.textContent).toContain(ISSUER_CONFIG.AiaURL);
      click(el, '.edit-button');
      await flush(h);
      await select(h, '.aia-url .url-select', ALT_AIA);
      api.ca.updateIssuer.mockImplementationOnce(async (req) =>
        issuer({ Config: req.Config, UnlistedURLs: [] }),
      );
      expect(hint(el, '.aia-url')).toBe('The server accepts these addresses only.');
      click(el, '.crl-url .use-offer');
      await flush(h);
      expect(hint(el, '.crl-url')).toBe('Suggested by the server.');
      submit(el.querySelector('form.config-panel'));
      await flush(h);
      expect(api.ca.updateIssuer).toHaveBeenLastCalledWith({
        ID: 'i1',
        Config: expect.objectContaining({ AiaURL: ALT_AIA, CrlURL: PKI_CRL }),
        ProjectID: '',
      });
      expect(el.querySelector('.unlisted-urls')).toBeNull();
      // once changed, the address outside the list cannot be chosen again
      click(el, '.edit-button');
      await flush(h);
      const loader = TestbedHarnessEnvironment.loader(h.fixture);
      const list = await loader.getHarness(
        MatSelectHarness.with({ selector: '.aia-url .url-select' }),
      );
      await list.open();
      const options = await Promise.all((await list.getOptions()).map((o) => o.getText()));
      expect(options).toEqual([
        'None: the certificates carry no address',
        `${PKI_AIA} Suggested by the server`,
        ALT_AIA,
      ]);
    });

    it('shows a Viewer the configuration without Edit, and a missing issuer as not found', async () => {
      api.auth.scope = callerScope(Role_Enum.Viewer, VIEWER_METHODS);
      signIn(api.user, 'org1', 'Viewer');
      const h = await open('/issuers/i1/configuration');
      const el = page(h);
      expect(el.querySelector('.edit-button')).toBeNull();
      expect(texts(el, '.kv-list dd')).toContain('48h');

      await h.navigateByUrl('/issuers/nope');
      await flush(h);
      expect(el.querySelector('app-empty-state')?.textContent).toContain('No such issuer');
      expect(el.querySelector('h1')).toBeNull();
    });

    it('shows the unavailable state when the CA does not answer the read', async () => {
      api.ca.getIssuer.mockRejectedValueOnce(unavailable());
      const h = await open('/issuers/i1');
      const el = page(h);
      expect(el.querySelector('app-ca-unavailable')).not.toBeNull();
      click(el, '.retry-button');
      await flush(h);
      expect(el.querySelector('app-ca-unavailable')).toBeNull();
      expect(el.querySelector('h1')?.textContent).toBe('issuing');
    });
  });

  describe('register', () => {
    beforeEach(() => {
      api.ca.profiles.push(
        profile({
          ID: 'root-profile',
          Label: 'root_ca',
          IssuerLabel: '*',
          CAConstraint: { IsCA: true },
        }),
      );
      api.ca.profiles = api.ca.profiles.map((p) =>
        p.Label === 'payments-ca' ? profile({ ...p, CAConstraint: { IsCA: true } }) : p,
      );
    });

    /** The label of the open step */
    const step = (h: RouterTestingHarness) =>
      page(h).querySelector('app-stepper .step.active .step-label')?.textContent?.trim();
    /** Clicks Next in the open step */
    const next = async (h: RouterTestingHarness) => {
      click(page(h), '.step-next');
      await flush(h);
    };

    it('starts at the new heading on Next, Back and rail selection', async () => {
      const h = await open('/issuers/register');
      const el = page(h);
      const focusedStep = (label: string) => {
        expect(step(h)).toBe(label);
        expect(document.activeElement).toBe(el.querySelector('h2.step-title'));
      };
      setValue(el.querySelector('input[formControlName="label"]'), 'issuing2');
      await next(h);
      focusedStep('Type');
      await next(h);
      focusedStep('Subject');
      click(el, '.step-back');
      await flush(h);
      focusedStep('Type');
      click(el, '.step.done button');
      await flush(h);
      focusedStep('Scope and label');
    });

    const rootSigning = async () => {
      const h = await open('/issuers/register?type=Root');
      setValue(page(h).querySelector('input[formControlName="label"]'), 'new-root');
      await next(h);
      await next(h);
      setValue(page(h).querySelector('input[formControlName="CommonName"]'), 'New Root');
      await next(h);
      await next(h);
      expect(step(h)).toBe('Signing');
      return h;
    };

    it('retries profile loading and resolves project overrides before filtering CA profiles', async () => {
      api.user.setProjectId('p1');
      api.ca.profiles.push(
        profile({
          ID: 'disabled',
          ProjectID: 'p1',
          Label: 'root_ca',
          Status: ItemStatus_Enum.Inactive,
          CAConstraint: { IsCA: true },
        }),
      );
      api.ca.listProfiles.mockRejectedValueOnce(unavailable());
      const h = await rootSigning();
      expect(page(h).textContent).toContain('Could not load CA profiles');
      click(page(h), '.retry-button');
      await flush(h);
      const field = await TestbedHarnessEnvironment.loader(h.fixture).getHarness(
        MatSelectHarness.with({ selector: '.profile-select' }),
      );
      await field.open();
      expect(await Promise.all((await field.getOptions()).map((o) => o.getText()))).toEqual([
        expect.stringContaining('payments-ca'),
        expect.stringContaining('tenant_ca'),
      ]);
      await field.close();
    });

    it('copies and edits profiles without abandoning the root draft', async () => {
      api.user.setProjectId('p1');
      api.ca.profiles = [];
      const h = await rootSigning();
      const el = page(h);
      expect(el.textContent).toContain('No active CA profile');
      click(el, '.copy-profile');
      await flush(h);
      click(document, '.mat-mdc-menu-item');
      await until(h, () => !!document.querySelector('.adopt-submit'));
      expect(document.querySelector<HTMLInputElement>('.issuer-input')?.value).toBe('*');
      click(document, '.adopt-submit');
      await flush(h);
      expect(api.ca.registerProfile).toHaveBeenCalledWith(
        expect.objectContaining({ ProjectID: 'p1', Template: 'issuing_ca' }),
      );
      expect(step(h)).toBe('Signing');
      await select(h, '.profile-select', 'issuing_ca');
      click(el, '.edit-profile');
      await flush(h);
      click(document, '.mat-mdc-menu-item');
      await until(h, () => !!document.querySelector('app-profile-editor .save-button'));
      setValue(
        document.querySelector('app-profile-editor input[formControlName="Description"]'),
        'Updated in wizard',
      );
      click(document, 'app-profile-editor .save-button');
      await flush(h);
      expect(api.ca.profiles[0].Description).toBe('Updated in wizard');
      expect(step(h)).toBe('Signing');
      await next(h);
      await select(h, '.allowed-select', 'issuing_ca');
      await next(h);
      expect(texts(el, '.review .kv-list dd')).toEqual(
        expect.arrayContaining(['new-root', 'CN=New Root', 'issuing_ca']),
      );
    });

    it('opens a new profile in the signer scope and allows returning to the draft', async () => {
      const h = await rootSigning();
      click(page(h), '.new-profile');
      await until(h, () => !!document.querySelector('app-profile-editor .save-button'));
      expect(
        document.querySelector<HTMLInputElement>(
          'app-profile-editor input[formControlName="IssuerLabel"]',
        )?.value,
      ).toBe('*');
      click(document, 'app-profile-editor .form-actions button');
      await flush(h);
      expect(document.querySelector('app-profile-editor')).toBeNull();
      expect(api.ca.registerProfile).not.toHaveBeenCalled();
      expect(step(h)).toBe('Signing');
    });

    it('registers a new CA profile and selects it in the same wizard', async () => {
      const h = await rootSigning();
      click(page(h), '.new-profile');
      await until(h, () => !!document.querySelector('app-profile-editor .save-button'));
      const editor = document.querySelector('app-profile-editor');
      setValue(editor?.querySelector('input[formControlName="Label"]'), 'my_root');
      setValue(editor?.querySelector('input[formControlName="Expiry"]'), '87600h');
      click(editor, '.ca-check input');
      const usages = await TestbedHarnessEnvironment.documentRootLoader(h.fixture).getHarness(
        MatSelectHarness.with({ selector: '.usages-select' }),
      );
      await usages.open();
      await usages.clickOptions({ text: 'cert sign' });
      await usages.clickOptions({ text: 'crl sign' });
      // MatSelectHarness.close() clicks the first backdrop, which belongs to the dialog.
      click(document, '.cdk-overlay-transparent-backdrop');
      await flush(h);
      expect(await usages.isOpen()).toBe(false);
      click(editor, '.save-button');
      await flush(h);
      expect(texts(editor, 'mat-error,.request-error')).toEqual([]);
      expect(api.ca.registerProfile).toHaveBeenCalledWith(
        expect.objectContaining({
          ProjectID: '',
          Profile: expect.objectContaining({
            Label: 'my_root',
            IssuerLabel: '*',
            CAConstraint: expect.objectContaining({ IsCA: true }),
          }),
        }),
      );
      await select(h, '.profile-select', 'my_root');
      await next(h);
      expect(step(h)).toBe('Configuration');
    });

    it('keeps profile management hidden without RegisterProfile', async () => {
      api.auth.scope = callerScope(
        Role_Enum.Admin,
        OWNER_METHODS.filter((m) => m !== '/pb.CA/RegisterProfile'),
      );
      const h = await rootSigning();
      expect(page(h).querySelector('.new-profile,.edit-profile,.copy-profile')).toBeNull();
      expect(api.ca.getProfileTemplates).not.toHaveBeenCalled();
      await select(h, '.profile-select', 'root_ca');
      await next(h);
      expect(step(h)).toBe('Configuration');
    });

    it('offers the parents of every page of ListIssuers', async () => {
      api.ca.listIssuers.mockImplementation(async (req) =>
        req.Cursor === 'initial'
          ? IssuersResponse.create({
              Issuers: [issuer({ ID: 'a', Label: 'parent-a' })],
              NextPage: { Cursor: 'c2' },
            })
          : IssuersResponse.create({ Issuers: [issuer({ ID: 'b', Label: 'parent-b' })] }),
      );
      const h = await open('/issuers/register');
      expect(api.ca.listIssuers.mock.calls.map((c) => c[0].Cursor)).toEqual(['initial', 'c2']);
      const el = page(h);
      setValue(el.querySelector('input[formControlName="label"]'), 'issuing2');
      await next(h);
      await next(h);
      setValue(el.querySelector('input[formControlName="CommonName"]'), 'Acme Issuing CA 2');
      await next(h);
      await next(h);
      await select(h, '.parent-select', 'parent-b');
      expect(el.querySelector('.parent-select')?.textContent).toContain('parent-b');
    });

    it('registers an issuer signed by a parent of the org, with the configuration of the parent', async () => {
      const h = await open('/issuers/register');
      const el = page(h);
      expect(api.ca.listIssuers).toHaveBeenCalledWith({
        ProjectID: '',
        Status: IssuerStatus_Enum.Active,
        Limit: 200,
        Cursor: 'initial',
      });
      expect(step(h)).toBe('Scope and label');
      await next(h);
      expect(step(h)).toBe('Scope and label');
      expect(texts(el, 'mat-error')).toEqual(['A label is required.']);
      expect(document.activeElement).toBe(el.querySelector('input[formControlName="label"]'));
      setValue(el.querySelector('input[formControlName="label"]'), 'issuing2');
      await next(h);
      expect(step(h)).toBe('Type');
      await next(h);
      expect(step(h)).toBe('Subject');
      await next(h);
      expect(step(h)).toBe('Subject');
      expect(el.querySelector('.step-error')?.textContent).toContain('common name');
      expect(document.activeElement).toBe(el.querySelector('input[formControlName="CommonName"]'));
      setValue(el.querySelector('input[formControlName="CommonName"]'), 'Acme Issuing CA 2');
      setValue(el.querySelector('input[formControlName="Organisation"]'), 'Acme');
      setValue(el.querySelector('input[formControlName="Country"]'), 'us');
      setValue(el.querySelector('textarea[formControlName="san"]'), 'ca2.acme.test');
      await next(h);
      expect(step(h)).toBe('Key');
      await select(h, '.algo-select', 'RSA');
      await next(h);
      expect(step(h)).toBe('Signing');
      await next(h);
      expect(step(h)).toBe('Signing');
      expect(texts(el, 'mat-error')).toEqual([
        'Choose the parent issuer.',
        'The CA profile is required.',
      ]);
      await select(h, '.parent-select', 'issuing');
      await select(h, '.profile-select', 'tenant_ca');
      await next(h);
      expect(step(h)).toBe('Configuration');
      expect(el.querySelector<HTMLInputElement>('.aia-url input')?.value).toBe(
        'http://localhost:8888/v1/cert/:ISSUER_ID',
      );
      // the server configured no address: nothing is offered next to the parent's
      expect(el.querySelector('.url-hint')).toBeNull();
      expect(el.querySelector('.copy-config')?.textContent).toContain('Copy from issuing');
      setValue(el.querySelector('input[formControlName="CrlExpiry"]'), '24h');
      await next(h);
      expect(step(h)).toBe('Review');
      const summary = texts(el, '.review .kv-list dd');
      expect(summary).toContain('issuing2');
      expect(summary).toContain('CN=Acme Issuing CA 2, O=Acme, C=US');
      expect(summary).toContain('RSA 2048');
      expect(summary).toContain('Signed by issuing with the CA profile tenant_ca');
      expect(summary).toContain('Default of the server');
      expect(el.querySelector('.problems')).toBeNull();
      const note = el.querySelector<HTMLTextAreaElement>('.ceremony-note-input')!;
      setValue(note, 'é'.repeat(note.maxLength));
      click(el, '.register-button');
      await flush(h);
      expect(document.activeElement).toBe(note);
      expect(api.ca.createCeremony).not.toHaveBeenCalled();
      setValue(note, ' second issuing CA for the web tier ');

      click(el, '.register-button');
      await flush(h);
      // the console asks for a ceremony: it never registers an issuer directly
      expect(api.ca.createCeremony).toHaveBeenCalledWith({
        ProjectID: '',
        Description: 'second issuing CA for the web tier',
        IssuerKey: expect.objectContaining({
          ProjectID: '',
          Label: 'issuing2',
          Type: AuthorityType_Enum.Issuing,
          ParentID: 'i1',
          Profile: 'tenant_ca',
          KeySpec: { Algo: 'RSA', Size: 2048 },
          KeyProvider: '',
          SAN: ['ca2.acme.test'],
          Subject: expect.objectContaining({ CommonName: 'Acme Issuing CA 2' }),
          Config: expect.objectContaining({
            CrlExpiry: '24h',
            AiaURL: 'http://localhost:8888/v1/cert/:ISSUER_ID',
          }),
        }),
      });
      expect(api.ca.registerIssuer).not.toHaveBeenCalled();
      expect(url()).toBe('/ceremonies/cm10');
      expect(el.querySelector('h1')?.textContent).toBe('issuing2');
      expect(texts(el, '.issuer-chips app-status-chip')).toEqual(['Approved']);
      expect(texts(el, '.preview-list dd')).toContain('CN=Acme Issuing CA 2, O=Acme, C=US');

      // executed, the ceremony makes the issuer
      click(el, '.execute-button');
      await flush(h);
      click(document.querySelector('app-confirm-dialog'), '.confirm-button');
      await flush(h);
      expect(api.ca.registerIssuer).toHaveBeenCalledTimes(1);
      const made = api.ca.issuers.find((i) => i.Label === 'issuing2');
      expect(made?.Status).toBe(IssuerStatus_Enum.Active);
      expect(el.querySelector('.result-link')?.getAttribute('href')).toBe(`/issuers/${made?.ID}`);
    });

    describe('public addresses', () => {
      /** The Configuration step of a root that signs itself */
      const rootConfiguration = async () => {
        const h = await rootSigning();
        await select(h, '.profile-select', 'root_ca');
        await next(h);
        expect(step(h)).toBe('Configuration');
        return h;
      };
      /** The Configuration step of an issuer under the issuing CA of the org */
      const childConfiguration = async () => {
        const h = await open('/issuers/register');
        setValue(page(h).querySelector('input[formControlName="label"]'), 'issuing2');
        await next(h);
        await next(h);
        setValue(page(h).querySelector('input[formControlName="CommonName"]'), 'Issuing 2');
        await next(h);
        await next(h);
        await select(h, '.parent-select', 'issuing');
        await select(h, '.profile-select', 'tenant_ca');
        await next(h);
        expect(step(h)).toBe('Configuration');
        return h;
      };
      const requested = () =>
        api.ca.createCeremony.mock.lastCall?.[0].IssuerKey?.Config as IssuerConfig | undefined;

      it('fills the addresses of a new root with the ones the server suggests, on its public host', async () => {
        api.ca.issuerUrls = IssuerURLs.create({
          AiaURL: urlTemplates(PKI_AIA),
          OcspURL: urlTemplates(PKI_OCSP),
          CrlURL: urlTemplates(PKI_CRL),
        });
        const h = await rootConfiguration();
        const el = page(h);
        expect(api.ca.getServerMetadata).toHaveBeenCalledTimes(1);
        // the addresses are the ones of the answer, never the origin of the console
        expect(address(el, '.aia-url')).toBe(PKI_AIA);
        expect(address(el, '.ocsp-url')).toBe(PKI_OCSP);
        expect(address(el, '.crl-url')).toBe(PKI_CRL);
        expect(address(el, '.aia-url')).not.toContain(location.host);
        expect(hint(el, '.aia-url')).toBe('Suggested by the server.');
        expect(el.querySelector('.url-select')).toBeNull();
        // the responder the OCSP URL needs is asked for at once
        expect(texts(el, 'mat-error')).toEqual(['Required with an OCSP URL.']);
        await next(h);
        expect(step(h)).toBe('Configuration');

        // any other address is accepted, and the one of another host is pointed out
        setValue(
          el.querySelector('.aia-url input'),
          'https://console.acme.test/v1/cert/:ISSUER_ID',
        );
        await flush(h);
        expect(hint(el, '.aia-url')).toBe(
          `Not the public host the server suggests (pki.acme.test). The server suggests ${PKI_AIA} Use it`,
        );
        click(el, '.aia-url .use-offer');
        await flush(h);
        expect(address(el, '.aia-url')).toBe(PKI_AIA);
        setValue(el.querySelector('input[formControlName="DelegatedOcspProfile"]'), 'ocsp');
        await next(h);
        expect(step(h)).toBe('Review');
        click(el, '.register-button');
        await flush(h);
        expect(requested()).toMatchObject({
          AiaURL: PKI_AIA,
          OcspURL: PKI_OCSP,
          CrlURL: PKI_CRL,
          DelegatedOcspProfile: 'ocsp',
        });
      });

      it('offers no OCSP URL where the deployment has no responder, and keeps an address the person emptied', async () => {
        api.ca.issuerUrls = IssuerURLs.create({
          AiaURL: urlTemplates(PKI_AIA),
          OcspURL: urlTemplates(),
          CrlURL: urlTemplates(PKI_CRL),
        });
        const h = await rootConfiguration();
        const el = page(h);
        expect(address(el, '.ocsp-url')).toBe('');
        expect(hint(el, '.ocsp-url')).toBeUndefined();
        expect(texts(el, 'mat-error')).toEqual([]);
        setValue(el.querySelector('.crl-url input'), '');
        await flush(h);
        expect(hint(el, '.crl-url')).toBe(`The server suggests ${PKI_CRL} Use it`);
        await next(h);
        expect(step(h)).toBe('Review');
        const settings = texts(el, '.config-details .kv-list dd');
        expect(settings.slice(0, 3)).toEqual([
          PKI_AIA,
          'None: the certificates carry no address',
          'None: the certificates carry no address',
        ]);
        click(el, '.register-button');
        await flush(h);
        expect(requested()).toMatchObject({
          AiaURL: PKI_AIA,
          OcspURL: '',
          CrlURL: '',
          DelegatedOcspProfile: '',
        });
      });

      it('keeps the addresses of the parent and fills the one it has not', async () => {
        api.ca.issuers = api.ca.issuers.map((i) =>
          i.ID === 'i1'
            ? Issuer.create({ ...i, Config: IssuerConfig.create({ ...ISSUER_CONFIG, CrlURL: '' }) })
            : i,
        );
        api.ca.issuerUrls = IssuerURLs.create({
          AiaURL: urlTemplates(PKI_AIA),
          OcspURL: urlTemplates(PKI_OCSP),
          CrlURL: urlTemplates(PKI_CRL),
        });
        const h = await childConfiguration();
        const el = page(h);
        expect(address(el, '.aia-url')).toBe(ISSUER_CONFIG.AiaURL);
        expect(hint(el, '.aia-url')).toContain(
          'Not the public host the server suggests (pki.acme.test).',
        );
        expect(address(el, '.ocsp-url')).toBe(ISSUER_CONFIG.OcspURL);
        expect(address(el, '.crl-url')).toBe(PKI_CRL);
        expect(hint(el, '.crl-url')).toBe('Suggested by the server.');
        // the copy is the parent as it is: its missing address stays missing
        click(el, '.copy-config');
        await flush(h);
        expect(address(el, '.aia-url')).toBe(ISSUER_CONFIG.AiaURL);
        expect(address(el, '.crl-url')).toBe('');
      });

      it('offers the listed addresses only, and refuses the one of a parent outside the list', async () => {
        api.ca.issuerUrls = IssuerURLs.create({
          AiaURL: urlTemplates(PKI_AIA, [PKI_AIA, ALT_AIA]),
          OcspURL: urlTemplates(),
          CrlURL: urlTemplates('', [PKI_CRL]),
        });
        const h = await childConfiguration();
        const el = page(h);
        // inherited from a parent registered before the list: shown, not replaced
        expect(address(el, '.aia-url')).toBe(ISSUER_CONFIG.AiaURL);
        expect(hint(el, '.aia-url')).toBe(
          'The server does not accept this address: choose another, or none.',
        );
        expect(address(el, '.crl-url')).toBe(ISSUER_CONFIG.CrlURL);
        // an address without a list takes what the parent has
        expect(el.querySelector('.ocsp-url .url-select')).toBeNull();
        expect(address(el, '.ocsp-url')).toBe(ISSUER_CONFIG.OcspURL);
        await next(h);
        expect(step(h)).toBe('Configuration');
        expect(texts(el, '.aia-url mat-error')).toEqual([
          'The server does not accept this address: choose another, or none.',
        ]);

        await select(h, '.aia-url .url-select', ALT_AIA);
        await select(h, '.crl-url .url-select', 'None');
        expect(hint(el, '.aia-url')).toBe('The server accepts these addresses only.');
        await next(h);
        expect(step(h)).toBe('Review');
        click(el, '.register-button');
        await flush(h);
        expect(requested()).toMatchObject({
          AiaURL: ALT_AIA,
          OcspURL: ISSUER_CONFIG.OcspURL,
          CrlURL: '',
        });
      });
    });

    it('takes no address where the server restricts one without listing any', async () => {
      api.ca.issuerUrls = IssuerURLs.create({
        AiaURL: urlTemplates(),
        OcspURL: IssuerURLTemplates.create({ Mode: IssuerURLMode_Enum.Restricted }),
        CrlURL: urlTemplates(),
      });
      const h = await open('/issuers/register');
      const el = page(h);
      setValue(el.querySelector('input[formControlName="label"]'), 'issuing2');
      await next(h);
      await next(h);
      setValue(el.querySelector('input[formControlName="CommonName"]'), 'Issuing 2');
      await next(h);
      await next(h);
      await select(h, '.parent-select', 'issuing');
      await select(h, '.profile-select', 'tenant_ca');
      await next(h);
      expect(step(h)).toBe('Configuration');
      // a choice, not a text: the OCSP URL of the parent is shown and refused
      expect(el.querySelector('.ocsp-url input')).toBeNull();
      expect(address(el, '.ocsp-url')).toBe(ISSUER_CONFIG.OcspURL);
      expect(hint(el, '.ocsp-url')).toBe(
        'The server does not accept this address: choose another, or none.',
      );
      await next(h);
      expect(step(h)).toBe('Configuration');
      const loader = TestbedHarnessEnvironment.loader(h.fixture);
      const list = await loader.getHarness(
        MatSelectHarness.with({ selector: '.ocsp-url .url-select' }),
      );
      await list.open();
      expect(await Promise.all((await list.getOptions()).map((o) => o.getText()))).toEqual([
        'None: the certificates carry no address',
        `${ISSUER_CONFIG.OcspURL} Not accepted by the server`,
      ]);
      await list.clickOptions({ text: /^None/ });
      await flush(h);
      expect(hint(el, '.ocsp-url')).toBe('The server accepts no address here.');
      await next(h);
      expect(step(h)).toBe('Review');
      click(el, '.register-button');
      await flush(h);
      expect(api.ca.createCeremony.mock.lastCall?.[0].IssuerKey?.Config).toMatchObject({
        AiaURL: ISSUER_CONFIG.AiaURL,
        OcspURL: '',
      });
    });

    it('requires a successful provider lookup before continuing', async () => {
      api.ca.getKeyProviders.mockRejectedValueOnce(unavailable());
      const h = await open('/issuers/register?type=Root');
      const el = page(h);
      setValue(el.querySelector('input[formControlName="label"]'), 'root2');
      await next(h);
      await next(h);
      setValue(el.querySelector('input[formControlName="CommonName"]'), 'Acme Root 2');
      await next(h);
      expect(el.querySelector<HTMLButtonElement>('.step-next')?.disabled).toBe(true);
      expect(el.querySelector('.provider-select')).toBeNull();
      click(el, '.retry-button');
      await flush(h);
      expect(el.querySelector('.provider-select')).not.toBeNull();
      expect(el.querySelector<HTMLButtonElement>('.step-next')?.disabled).toBe(false);
    });

    it('offers the key providers of the type and the ML-DSA parameter sets', async () => {
      const h = await open('/issuers/register?type=Root');
      const el = page(h);
      setValue(el.querySelector('input[formControlName="label"]'), 'root2');
      await next(h);
      // the link chose the type
      expect(el.querySelector('mat-radio-button.mat-mdc-radio-checked')?.textContent).toContain(
        'Root',
      );
      await next(h);
      setValue(el.querySelector('input[formControlName="CommonName"]'), 'Acme Root 2');
      await next(h);
      expect(step(h)).toBe('Key');
      expect(api.ca.getKeyProviders).toHaveBeenLastCalledWith({
        ProjectID: '',
        Type: AuthorityType_Enum.Root,
      });
      const loader = TestbedHarnessEnvironment.loader(h.fixture);
      const providers = await loader.getHarness(
        MatSelectHarness.with({ selector: '.provider-select' }),
      );
      await providers.open();
      const names = await Promise.all((await providers.getOptions()).map((o) => o.getText()));
      expect(names.map((n) => n.replace(/\s+/g, ' '))).toEqual([
        'Default of the server',
        'kms-issuingKMS · AWSKMS · Cloud KMS of the issuing tier',
        'hsm-rootPKCS#11 · SoftHSM · HSM partition of the root tier',
      ]);
      await providers.clickOptions({ text: /^hsm-root/ });
      await flush(h);
      await select(h, '.algo-select', 'ML-DSA');
      const sizes = await loader.getHarness(MatSelectHarness.with({ selector: '.size-select' }));
      await sizes.open();
      expect(await Promise.all((await sizes.getOptions()).map((o) => o.getText()))).toEqual([
        'ML-DSA-44',
        'ML-DSA-65',
        'ML-DSA-87',
      ]);
      await sizes.clickOptions({ text: 'ML-DSA-65' });
      await flush(h);
      await next(h);
      await select(h, '.profile-select', 'root_ca');
      await next(h);
      await next(h);
      const summary = texts(el, '.review .kv-list dd');
      expect(summary).toContain('ML-DSA-65');
      expect(summary).toContain('hsm-root');
      click(el, '.register-button');
      await flush(h);
      expect(api.ca.createCeremony).toHaveBeenCalledWith(
        expect.objectContaining({
          IssuerKey: expect.objectContaining({
            Type: AuthorityType_Enum.Root,
            KeySpec: { Algo: 'ML-DSA', Size: 65 },
            KeyProvider: 'hsm-root',
            Profile: 'root_ca',
          }),
        }),
      );
    });

    it('sends the organization provider name and surfaces an execution refusal without fallback', async () => {
      api.ca.orgKeyProviders = [
        OrgKeyProvider.create({
          ID: 'kp1',
          Name: 'company',
          Status: KeyProviderStatus_Enum.Active,
        }),
      ];
      const h = await open('/issuers/register?type=Root');
      const el = page(h);
      setValue(el.querySelector('input[formControlName="label"]'), 'company-ca');
      await next(h);
      await next(h);
      setValue(el.querySelector('input[formControlName="CommonName"]'), 'Company Root');
      await next(h);
      await select(h, '.provider-select', 'company');
      expect(el.querySelector('.provider-select')?.textContent).toContain('Organization');
      await next(h);
      await select(h, '.profile-select', 'root_ca');
      await next(h);
      await next(h);
      click(el, '.register-button');
      await flush(h);
      expect(api.ca.createCeremony.mock.lastCall?.[0].IssuerKey?.KeyProvider).toBe('company');
      api.ca.executeCeremony.mockRejectedValueOnce(
        new RpcError('Provider is blocked', 'FAILED_PRECONDITION'),
      );
      click(el, '.execute-button');
      await flush(h);
      click(document.querySelector('app-confirm-dialog'), '.confirm-button');
      await flush(h);
      expect(el.textContent).toContain('Provider is blocked');
      expect(api.ca.executeCeremony).toHaveBeenCalledTimes(1);
      expect(api.ca.createCeremony).toHaveBeenCalledTimes(1);
    });

    it('drops a key provider that does not take the type', async () => {
      const h = await open('/issuers/register?type=Root');
      const el = page(h);
      setValue(el.querySelector('input[formControlName="label"]'), 'issuing3');
      await next(h);
      await next(h);
      setValue(el.querySelector('input[formControlName="CommonName"]'), 'Acme Issuing CA 3');
      await next(h);
      await select(h, '.provider-select', 'hsm-root');
      // back to the type: an Issuing CA is not a key of the root tier
      click(el, '.step-back');
      await flush(h);
      click(el, '.step-back');
      await flush(h);
      const radios = Array.from(el.querySelectorAll<HTMLElement>('mat-radio-button'));
      radios
        .find((r) => r.textContent?.includes('Issuing'))
        ?.querySelector('input')
        ?.click();
      await flush(h);
      expect(api.ca.getKeyProviders).toHaveBeenLastCalledWith({
        ProjectID: '',
        Type: AuthorityType_Enum.Issuing,
      });
      await next(h);
      await next(h);
      expect(el.querySelector('.provider-select')?.textContent).toContain('Default of the server');
    });

    it('renews externally with a new Pending key while inheriting the Active settings', async () => {
      const h = await open('/issuers/i1/renew');
      const el = page(h);
      expect(step(h)).toBe('Subject');
      setValue(el.querySelector('input[formControlName="CommonName"]'), 'New CA');
      for (let n = 0; n < 4; n++) await next(h);
      expect(step(h)).toBe('Review');
      click(el, '.register-button');
      await flush(h);
      const req = api.ca.createCeremony.mock.calls[0][0].IssuerKey;
      expect(req).toMatchObject({
        Label: 'issuing',
        ProjectID: '',
        Type: AuthorityType_Enum.Issuing,
        ParentID: '',
      });
      expect(req?.Config).toBeUndefined();
      expect(req?.ReplaceID).toBeUndefined();
      // the provider of the current issuer is no longer offered: the server chooses
      expect(req?.KeyProvider).toBe('');
      await api.ca.executeCeremony({ ID: 'cm10' });
      expect(api.ca.issuers[0].Status).toBe(IssuerStatus_Enum.Active);
      expect(api.ca.issuers.at(-1)).toMatchObject({
        Status: IssuerStatus_Enum.Pending,
        Config: ISSUER_CONFIG,
      });
      await expect(api.ca.createCeremony({ IssuerKey: req })).rejects.toThrow('already registered');
    });

    it('starts a renewal in the key provider of the current issuer', async () => {
      api.ca.issuers[0].KeyProvider = 'kms-issuing';
      const h = await open('/issuers/i1/renew');
      const el = page(h);
      setValue(el.querySelector('input[formControlName="CommonName"]'), 'New CA');
      await next(h);
      expect(step(h)).toBe('Key');
      expect(el.querySelector('.current-provider')?.textContent).toContain('kms-issuing');
      expect(el.querySelector('.provider-select')?.textContent).toContain('kms-issuing');
      for (let n = 0; n < 3; n++) await next(h);
      click(el, '.register-button');
      await flush(h);
      expect(api.ca.createCeremony.mock.calls[0][0].IssuerKey?.KeyProvider).toBe('kms-issuing');
    });

    it('starts a renewal from the key and the CA profile of the current issuer', async () => {
      api.ca.issuers[1].KeySpec = { Algo: 'ECDSA', Size: 384 };
      api.ca.issuers[1].CAProfile = 'root_ca';
      const h = await open('/issuers/i2/renew');
      const el = page(h);
      setValue(el.querySelector('input[formControlName="CommonName"]'), 'Payments Root G2');
      await next(h);
      expect(el.querySelector('.current-key')?.textContent).toContain('ECDSA P-384');
      expect(el.querySelector('.current-key')?.textContent).toContain('starts from it');
      expect(el.querySelector('.size-select')?.textContent).toContain('ECDSA P-384');
      await next(h);
      expect(step(h)).toBe('Signing');
      expect(el.querySelector('.profile-select')?.textContent).toContain('root_ca');
      await next(h);
      await next(h);
      click(el, '.register-button');
      await flush(h);
      expect(api.ca.createCeremony.mock.calls[0][0].IssuerKey).toMatchObject({
        ReplaceID: 'i2',
        KeySpec: { Algo: 'ECDSA', Size: 384 },
        Profile: 'root_ca',
      });
      // the overview of an issuer names both
      await h.navigateByUrl('/issuers/i2/overview');
      await flush(h);
      expect(texts(page(h), 'app-kv-list dt')).toEqual(
        expect.arrayContaining(['Key', 'CA profile']),
      );
    });

    it('asks for a key when the service makes none like the current one, and for a profile no longer eligible', async () => {
      api.ca.issuers[1].KeySpec = { Algo: 'ECDSA', Size: 521 };
      api.ca.issuers[1].KeySpecUnsupported = true;
      api.ca.issuers[1].CAProfile = 'retired_ca';
      const h = await open('/issuers/i2/renew');
      const el = page(h);
      setValue(el.querySelector('input[formControlName="CommonName"]'), 'Payments Root G2');
      await next(h);
      expect(el.querySelector('.current-key')?.textContent).toContain('ECDSA P-521');
      expect(el.querySelector('.current-key')?.textContent).toContain('makes no such key');
      expect(el.querySelector('.size-select')?.textContent).toContain('ECDSA P-256');
      await next(h);
      await next(h);
      // no profile was chosen for the person
      expect(step(h)).toBe('Signing');
      expect(texts(el, '.profile-select + * mat-error, mat-error')).toContain(
        'The CA profile is required.',
      );
    });

    it('replaces an address the new issuer does not take with the one the server offers', async () => {
      const FIXED = 'http://ca.acme.test/issuing.crt';
      api.ca.issuers[0].Config = IssuerConfig.create({ ...ISSUER_CONFIG, AiaURL: FIXED });
      api.ca.issuers[0].UninheritedURLs = [IssuerURLField_Enum.AiaURL];
      api.ca.issuerUrls = IssuerURLs.create({
        AiaURL: urlTemplates(PKI_AIA),
        OcspURL: urlTemplates(),
        CrlURL: urlTemplates(),
      });
      const h = await open('/issuers/i1/renew');
      const el = page(h);
      expect(el.querySelector('.uninherited')?.textContent).toContain(FIXED);
      expect(el.querySelector('.uninherited')?.textContent).toContain('one fixed address');
      expect(el.querySelector('app-renew-issuer')?.textContent).not.toContain('inherit settings');
      setValue(el.querySelector('input[formControlName="CommonName"]'), 'New CA');
      for (let n = 0; n < 3; n++) await next(h);
      expect(step(h)).toBe('Configuration');
      expect(address(el, '.aia-url')).toBe(PKI_AIA);
      expect(hint(el, '.aia-url')).toBe('Suggested by the server.');
      await next(h);
      expect(step(h)).toBe('Review');
      expect(el.textContent).toContain('Use the edited settings');
      click(el, '.register-button');
      await flush(h);
      // the request names its settings: the server would refuse to copy them
      expect(api.ca.createCeremony.mock.calls[0][0].IssuerKey?.Config).toMatchObject({
        AiaURL: PKI_AIA,
        OcspURL: ISSUER_CONFIG.OcspURL,
        CrlURL: ISSUER_CONFIG.CrlURL,
        AllowedProfiles: ISSUER_CONFIG.AllowedProfiles,
      });
    });

    it('keeps a renewal on Configuration until an address without an offer is named', async () => {
      const OCSP = 'http://ca.acme.test/ocsp/skid-1';
      api.ca.issuers[0].Config = IssuerConfig.create({ ...ISSUER_CONFIG, OcspURL: OCSP });
      api.ca.issuers[0].UninheritedURLs = [IssuerURLField_Enum.OcspURL];
      const h = await open('/issuers/i1/renew');
      const el = page(h);
      expect(el.querySelector('.uninherited')?.textContent).toContain('key identifier');
      setValue(el.querySelector('input[formControlName="CommonName"]'), 'New CA');
      for (let n = 0; n < 4; n++) await next(h);
      expect(step(h)).toBe('Configuration');
      expect(texts(el, '.ocsp-url mat-error')).toEqual([
        'The new issuer does not take this address of the current one: enter another or none, or choose to keep it above.',
      ]);
      setValue(el.querySelector('.ocsp-url input'), 'http://ca.acme.test/ocsp/:ISSUER_ID');
      await next(h);
      expect(step(h)).toBe('Review');
      click(el, '.register-button');
      await flush(h);
      expect(api.ca.createCeremony.mock.calls[0][0].IssuerKey?.Config).toMatchObject({
        OcspURL: 'http://ca.acme.test/ocsp/:ISSUER_ID',
        AiaURL: ISSUER_CONFIG.AiaURL,
      });
    });

    it('keeps the addresses of the current issuer when the person chooses to, and names them in the request', async () => {
      const FIXED = 'http://ca.acme.test/issuing.crt';
      api.ca.issuers[0].Config = IssuerConfig.create({ ...ISSUER_CONFIG, AiaURL: FIXED });
      api.ca.issuers[0].UninheritedURLs = [IssuerURLField_Enum.AiaURL];
      api.ca.issuerUrls = IssuerURLs.create({
        AiaURL: urlTemplates(PKI_AIA),
        OcspURL: urlTemplates(),
        CrlURL: urlTemplates(),
      });
      const h = await open('/issuers/i1/renew');
      const el = page(h);
      setValue(el.querySelector('input[formControlName="CommonName"]'), 'New CA');
      for (let n = 0; n < 3; n++) await next(h);
      expect(address(el, '.aia-url')).toBe(PKI_AIA);
      // the choice puts the address of the current issuer back, and the form takes it
      click(el, '.keep-addresses input');
      await flush(h);
      expect(address(el, '.aia-url')).toBe(FIXED);
      await next(h);
      expect(step(h)).toBe('Review');
      click(el, '.register-button');
      await flush(h);
      // the server copies no such address: the request names it
      expect(api.ca.createCeremony.mock.calls[0][0].IssuerKey?.Config).toMatchObject({
        AiaURL: FIXED,
        AllowedProfiles: ISSUER_CONFIG.AllowedProfiles,
      });
    });

    it('shows on Review the address the request sends when the choice to keep it changes there', async () => {
      const FIXED = 'http://ca.acme.test/issuing.crt';
      api.ca.issuers[0].Config = IssuerConfig.create({ ...ISSUER_CONFIG, AiaURL: FIXED });
      api.ca.issuers[0].UninheritedURLs = [IssuerURLField_Enum.AiaURL];
      api.ca.issuerUrls = IssuerURLs.create({
        AiaURL: urlTemplates(PKI_AIA),
        OcspURL: urlTemplates(),
        CrlURL: urlTemplates(),
      });
      const h = await open('/issuers/i1/renew');
      const el = page(h);
      setValue(el.querySelector('input[formControlName="CommonName"]'), 'New CA');
      for (let n = 0; n < 4; n++) await next(h);
      expect(step(h)).toBe('Review');
      expect(texts(el, '.review .kv-list dd')).toContain(PKI_AIA);
      click(el, '.keep-addresses input');
      await flush(h);
      // the review follows the form: it never shows another address than the request names
      expect(texts(el, '.review .kv-list dd')).toContain(FIXED);
      expect(texts(el, '.review .kv-list dd')).not.toContain(PKI_AIA);
      click(el, '.keep-addresses input');
      await flush(h);
      expect(texts(el, '.review .kv-list dd')).toContain(PKI_AIA);
      click(el, '.register-button');
      await flush(h);
      expect(api.ca.createCeremony.mock.calls[0][0].IssuerKey?.Config?.AiaURL).toBe(PKI_AIA);
    });

    it('keeps only the addresses the deployment still allows, and says which must change', async () => {
      const FIXED = 'http://ca.acme.test/issuing.crt';
      const FIXED_CRL = 'http://ca.acme.test/issuing.crl';
      api.ca.issuers[0].Config = IssuerConfig.create({
        ...ISSUER_CONFIG,
        AiaURL: FIXED,
        CrlURL: FIXED_CRL,
      });
      api.ca.issuers[0].UninheritedURLs = [IssuerURLField_Enum.AiaURL, IssuerURLField_Enum.CrlURL];
      // the list of the deployment has no exception for the address of the issuer a renewal replaces
      api.ca.issuerUrls = IssuerURLs.create({
        AiaURL: urlTemplates(PKI_AIA, [PKI_AIA]),
        OcspURL: urlTemplates(),
        CrlURL: urlTemplates(PKI_CRL),
      });
      const h = await open('/issuers/i1/renew');
      const el = page(h);
      // one answer of the server serves the notice and the form
      expect(api.ca.getServerMetadata).toHaveBeenCalledTimes(1);
      const notes = texts(el, '.uninherited li');
      expect(notes[0]).toContain(FIXED);
      expect(notes[0]).toContain('This deployment no longer allows it');
      expect(notes[1]).toContain(FIXED_CRL);
      expect(notes[1]).not.toContain('no longer allows');
      expect(el.querySelector('.keep-addresses')?.textContent).toContain(
        'Keep the addresses this deployment allows for the new issuer',
      );
      click(el, '.keep-addresses input');
      await flush(h);
      setValue(el.querySelector('input[formControlName="CommonName"]'), 'New CA');
      for (let n = 0; n < 4; n++) await next(h);
      // the form stays valid: the refused address is not put back
      expect(step(h)).toBe('Review');
      click(el, '.register-button');
      await flush(h);
      expect(api.ca.createCeremony.mock.calls[0][0].IssuerKey?.Config).toMatchObject({
        AiaURL: PKI_AIA,
        CrlURL: FIXED_CRL,
      });
    });

    it('offers no choice to keep when the deployment allows none of the addresses', async () => {
      const FIXED = 'http://ca.acme.test/issuing.crt';
      api.ca.issuers[0].Config = IssuerConfig.create({ ...ISSUER_CONFIG, AiaURL: FIXED });
      api.ca.issuers[0].UninheritedURLs = [IssuerURLField_Enum.AiaURL];
      api.ca.issuerUrls = IssuerURLs.create({
        AiaURL: urlTemplates(PKI_AIA, [PKI_AIA]),
        OcspURL: urlTemplates(),
        CrlURL: urlTemplates(),
      });
      const h = await open('/issuers/i1/renew');
      const el = page(h);
      expect(el.querySelector('.uninherited li')?.textContent).toContain(
        'This deployment no longer allows it',
      );
      expect(el.querySelector('.keep-addresses')).toBeNull();
    });

    it('does not start a renewal in another provider that has the name of the current one', async () => {
      api.ca.issuers[0].KeyProvider = 'kms-issuing';
      api.ca.issuers[0].KeyProviderID = 'kp-removed';
      const h = await open('/issuers/i1/renew');
      const el = page(h);
      setValue(el.querySelector('input[formControlName="CommonName"]'), 'New CA');
      await next(h);
      expect(el.querySelector('.current-provider')?.textContent).toContain('kms-issuing');
      expect(el.querySelector('.provider-select')?.textContent).toContain('Default of the server');
      // the choice of the person is kept
      await select(h, '.provider-select', 'kms-issuing');
      for (let n = 0; n < 3; n++) await next(h);
      click(el, '.register-button');
      await flush(h);
      expect(api.ca.createCeremony.mock.calls[0][0].IssuerKey?.KeyProvider).toBe('kms-issuing');
    });

    it('returns to Configuration when the server refuses an address after the step was passed', async () => {
      const h = await open('/issuers/register?type=Root');
      const el = page(h);
      setValue(el.querySelector('input[formControlName="label"]'), 'late-root');
      await next(h);
      await next(h);
      setValue(el.querySelector('input[formControlName="CommonName"]'), 'Late Root');
      await next(h);
      await next(h);
      await select(h, '.profile-select', 'root_ca');
      await next(h);
      setValue(el.querySelector('.aia-url input'), 'http://ca.acme.test/cert/:ISSUER_ID');
      await next(h);
      expect(step(h)).toBe('Review');
      // the addresses of the server arrive late, and list another one
      api.ca.issuerUrls = IssuerURLs.create({
        AiaURL: urlTemplates(PKI_AIA, [PKI_AIA]),
        OcspURL: urlTemplates(),
        CrlURL: urlTemplates(),
      });
      h.fixture.debugElement
        .query(By.directive(RegisterIssuer))
        .injector.get(IssuerUrlOptions)
        .reload();
      await flush(h);
      click(el, '.register-button');
      await flush(h);
      expect(api.ca.createCeremony).not.toHaveBeenCalled();
      expect(step(h)).toBe('Configuration');
      expect(texts(el, '.aia-url mat-error')).toEqual([
        'The server does not accept this address: choose another, or none.',
      ]);
    });

    it('asks for the key of an issuer another tier signs, and ends on its request', async () => {
      const h = await open('/issuers/register?signing=external');
      const el = page(h);
      setValue(el.querySelector('input[formControlName="label"]'), 'external2');
      await next(h);
      await next(h);
      setValue(el.querySelector('input[formControlName="CommonName"]'), 'External CA 2');
      await next(h);
      await next(h);
      // the link chose the signing in another tier; there is no platform issuer to choose
      const radios = Array.from(el.querySelectorAll<HTMLElement>('mat-radio-button'));
      expect(radios.map((r) => r.querySelector('strong')?.textContent)).toEqual([
        'An issuer of this organization',
        'In another tier',
      ]);
      expect(el.querySelector('.parent-select')).toBeNull();
      expect(el.querySelector('[formControlName="profile"]')).toBeNull();
      await next(h);
      await next(h);
      expect(step(h)).toBe('Review');
      expect(texts(el, '.review .kv-list dd')).toContain(
        'In another tier: the issuer waits for its certificate with a signing request',
      );
      click(el, '.register-button');
      await flush(h);
      expect(api.ca.createCeremony).toHaveBeenCalledWith({
        ProjectID: '',
        Description: '',
        IssuerKey: expect.objectContaining({ Label: 'external2', ParentID: '', Profile: '' }),
      });
      expect(url()).toBe('/ceremonies/cm10');
      // a key alone: there is no certificate to rehearse yet
      expect(texts(el, '.preview-list dd')).toContain('CA');

      click(el, '.execute-button');
      await flush(h);
      click(document.querySelector('app-confirm-dialog'), '.confirm-button');
      await flush(h);
      const made = api.ca.issuers.find((i) => i.Label === 'external2');
      expect(made?.Status).toBe(IssuerStatus_Enum.Pending);
      expect(el.textContent).toContain('waits for its certificate');
      click(el, '.result-link');
      await flush(h);
      expect(url()).toBe(`/issuers/${made?.ID}/overview`);
      expect(texts(el, '.issuer-chips app-status-chip')).toEqual(['Pending']);
    });

    it('signs a Root itself and keeps the conflict of the server on the review', async () => {
      api.ca.createCeremony.mockRejectedValueOnce(
        new RpcError('issuer label "issuing" is already in use', 'FAILED_PRECONDITION'),
      );
      const h = await open('/issuers/register');
      const el = page(h);
      setValue(el.querySelector('input[formControlName="label"]'), 'root2');
      await next(h);
      const radios = Array.from(el.querySelectorAll<HTMLElement>('mat-radio-button'));
      radios
        .find((r) => r.textContent?.includes('Root'))
        ?.querySelector('input')
        ?.click();
      await flush(h);
      await next(h);
      setValue(el.querySelector('input[formControlName="CommonName"]'), 'Acme Root 2');
      await next(h);
      await next(h);
      expect(step(h)).toBe('Signing');
      expect(el.querySelector('mat-radio-group[formControlName="signing"]')).toBeNull();
      expect(el.querySelector('.root-note')?.textContent).toContain('root_ca from the catalog');
      await next(h);
      expect(step(h)).toBe('Signing');
      await select(h, '.profile-select', 'root_ca');
      await next(h);
      await next(h);
      expect(texts(el, '.review .kv-list dd')).toContain('Self-signed with the CA profile root_ca');
      click(el, '.register-button');
      await flush(h);
      expect(api.ca.createCeremony).toHaveBeenCalledWith(
        expect.objectContaining({
          IssuerKey: expect.objectContaining({
            Type: AuthorityType_Enum.Root,
            ParentID: '',
            Profile: 'root_ca',
          }),
        }),
      );
      const error = el.querySelector('app-request-error .request-error');
      expect(error?.classList.contains('kind-conflict')).toBe(true);
      expect(error?.textContent).toContain('already in use');
      expect(url()).toBe('/issuers/register');

      click(el, '.register-button');
      await flush(h);
      expect(api.ca.createCeremony).toHaveBeenCalledTimes(2);
      expect(url()).toBe('/ceremonies/cm10');
      // the rehearsal of a root: it signs itself
      const preview = texts(el, '.preview-list dd');
      expect(preview.filter((v) => v === 'CN=Acme Root 2').length).toBe(2);
    });

    it('offers a project member its projects and the parents visible from the project', async () => {
      api.user.setProjectId('p1');
      const h = await open('/issuers/register');
      const el = page(h);
      setValue(el.querySelector('input[formControlName="label"]'), 'payments-issuing');
      await next(h);
      await next(h);
      setValue(el.querySelector('input[formControlName="CommonName"]'), 'Payments Issuing CA');
      await next(h);
      await next(h);
      const loader = TestbedHarnessEnvironment.loader(h.fixture);
      const parents = await loader.getHarness(
        MatSelectHarness.with({ selector: '.parent-select' }),
      );
      await parents.open();
      const options = await parents.getOptions();
      const labels = await Promise.all(options.map((o) => o.getText()));
      expect(labels.map((l) => l.split('\n')[0].trim())).toEqual([
        expect.stringContaining('issuing'),
        expect.stringContaining('payments-root'),
      ]);
      await parents.clickOptions({ text: /payments-root/ });
      await flush(h);
      await select(h, '.profile-select', 'payments-ca');
      await next(h);
      await next(h);
      click(el, '.register-button');
      await flush(h);
      // the ceremony is one of the project, and its page names the project
      expect(api.ca.createCeremony).toHaveBeenCalledWith(
        expect.objectContaining({
          ProjectID: 'p1',
          IssuerKey: expect.objectContaining({
            ProjectID: 'p1',
            ParentID: 'i2',
            Profile: 'payments-ca',
          }),
        }),
      );
      expect(url()).toBe('/ceremonies/cm10?project=p1');
    });
  });

  describe('import', () => {
    it('renews by URI with a complete edited config and keeps a rejected key on the form', async () => {
      const h = await open('/issuers/i1/renew');
      const el = page(h);
      click(el, 'mat-radio-button[value="import"] input');
      await flush(h);
      expect(el.querySelector<HTMLInputElement>('input[formControlName="label"]')?.disabled).toBe(
        true,
      );
      setValue(el.querySelector('.certificate-input textarea'), CERT_PEM);
      setValue(el.querySelector('input[formControlName="keyUri"]'), 'pkcs11:token=ca;object=old');
      setValue(el.querySelector('input[formControlName="CrlExpiry"]'), '72h');
      api.ca.createCeremony.mockRejectedValueOnce(
        new RpcError('a renewal needs a new key', 'FAILED_PRECONDITION'),
      );
      submit(el.querySelector('form.panel'));
      await flush(h);
      expect(el.textContent).toContain('a renewal needs a new key');
      expect(api.ca.createCeremony.mock.calls[0][0].IssuerImport).toMatchObject({
        Label: 'issuing',
        Type: AuthorityType_Enum.Issuing,
        ProjectID: '',
        ReplaceID: 'i1',
        Config: {
          CrlExpiry: '72h',
          AllowedProfiles: ISSUER_CONFIG.AllowedProfiles,
          AiaURL: ISSUER_CONFIG.AiaURL,
        },
      });
    });

    it('starts a URI renewal in the organization provider of the current issuer', async () => {
      api.ca.orgKeyProviders = [
        OrgKeyProvider.create({
          ID: 'kp1',
          Name: 'company',
          Status: KeyProviderStatus_Enum.Active,
        }),
      ];
      api.ca.issuers[0].KeyProvider = 'company';
      api.ca.issuers[0].KeyProviderID = 'kp1';
      const h = await open('/issuers/i1/renew');
      const el = page(h);
      click(el, 'mat-radio-button[value="import"] input');
      await flush(h);
      expect(el.querySelector('.provider-select')?.textContent).toContain('company');
      setValue(el.querySelector('.certificate-input textarea'), CERT_PEM);
      setValue(el.querySelector('input[formControlName="keyUri"]'), 'awskms://key/new');
      submit(el.querySelector('form.panel'));
      await flush(h);
      expect(api.ca.createCeremony).toHaveBeenCalledTimes(1);
      expect(api.ca.createCeremony.mock.calls[0][0].IssuerImport).toMatchObject({
        ReplaceID: 'i1',
        KeyProvider: 'company',
        KeyURI: 'awskms://key/new',
      });
    });

    it('sends the settings of an import renewal when the server would not copy an address', async () => {
      const FIXED = 'http://ca.acme.test/issuing.crl';
      api.ca.issuers[0].Config = IssuerConfig.create({ ...ISSUER_CONFIG, CrlURL: FIXED });
      api.ca.issuers[0].UninheritedURLs = [IssuerURLField_Enum.CrlURL];
      const h = await open('/issuers/i1/renew');
      const el = page(h);
      click(el, 'mat-radio-button[value="import"] input');
      await flush(h);
      setValue(el.querySelector('.certificate-input textarea'), CERT_PEM);
      setValue(el.querySelector('input[formControlName="keyUri"]'), 'pkcs11:token=ca;object=new');
      submit(el.querySelector('form.panel'));
      await flush(h);
      expect(api.ca.createCeremony).not.toHaveBeenCalled();
      expect(texts(el, '.crl-url mat-error')).toEqual([
        'The new issuer does not take this address of the current one: enter another or none, or choose to keep it above.',
      ]);
      // no address is a choice too: the certificates of the new issuer carry none
      setValue(el.querySelector('.crl-url input'), '');
      submit(el.querySelector('form.panel'));
      await flush(h);
      expect(api.ca.createCeremony.mock.calls[0][0].IssuerImport).toMatchObject({
        ReplaceID: 'i1',
        Config: { CrlURL: '', AiaURL: ISSUER_CONFIG.AiaURL },
      });
    });

    it('refuses a URI renewal whose organization provider is no longer offered', async () => {
      api.ca.issuers[0].KeyProvider = 'company';
      api.ca.issuers[0].KeyProviderID = 'kp-removed';
      const h = await open('/issuers/i1/renew');
      const el = page(h);
      click(el, 'mat-radio-button[value="import"] input');
      await flush(h);
      setValue(el.querySelector('.certificate-input textarea'), CERT_PEM);
      setValue(el.querySelector('input[formControlName="keyUri"]'), 'awskms://key/new');
      submit(el.querySelector('form.panel'));
      await flush(h);
      expect(api.ca.createCeremony).not.toHaveBeenCalled();
      expect(el.textContent).toContain('That provider is unavailable');
    });

    it('imports an issuer with its key PEM, sent once and never kept', async () => {
      const h = await open('/issuers/import');
      const el = page(h);
      submit(el.querySelector('form.panel'));
      await flush(h);
      expect(api.ca.importIssuer).not.toHaveBeenCalled();
      expect(texts(el, 'mat-error')).toEqual([
        'A label is required.',
        'Issuer certificate is required.',
        'The key URI is required.',
      ]);

      setValue(el.querySelector('input[formControlName="label"]'), 'imported');
      setValue(el.querySelector('.certificate-input textarea'), CERT_PEM);
      setValue(el.querySelector('.root-input textarea'), ROOT_PEM);
      el.querySelector<HTMLInputElement>('mat-radio-button[value="pem"] input')?.click();
      await flush(h);
      expect(el.querySelector('.sensitive-note')).not.toBeNull();
      setValue(el.querySelector('.key-input textarea'), CERT_PEM);
      await flush(h);
      expect(texts(el, '.key-input mat-error')).toEqual(['Expected a PRIVATE KEY block.']);
      setValue(el.querySelector('.key-input textarea'), KEY_PEM);
      setValue(el.querySelector('input[formControlName="CrlExpiry"]'), '48h');
      submit(el.querySelector('form.panel'));
      await flush(h);
      expect(api.ca.importIssuer).toHaveBeenCalledWith({
        ProjectID: '',
        Label: 'imported',
        Type: AuthorityType_Enum.Issuing,
        Certificate: CERT_PEM,
        Intermediates: '',
        Root: ROOT_PEM,
        KeyURI: '',
        KeyProvider: '',
        KeyPem: KEY_PEM,
        Config: expect.objectContaining({ CrlExpiry: '48h' }),
      });
      expect(url()).toBe('/issuers/i10/overview');
      expect(el.querySelector('h1')?.textContent).toBe('imported');
    });

    it('takes the addresses by hand from a server that has no metadata', async () => {
      api.ca.getServerMetadata.mockRejectedValueOnce(
        new RpcError('unknown method GetServerMetadata for service pb.CA', 'UNIMPLEMENTED'),
      );
      const h = await open('/issuers/import');
      const el = page(h);
      expect(api.ca.getServerMetadata).toHaveBeenCalledTimes(1);
      // an older deployment is no failure: the fields are the ones it always had
      expect(el.querySelector('.urls-error')).toBeNull();
      expect(el.querySelector('.url-hint')).toBeNull();
      expect(el.querySelector('.url-select')).toBeNull();
      expect(address(el, '.aia-url')).toBe('');
      setValue(el.querySelector('input[formControlName="label"]'), 'imported');
      setValue(el.querySelector('.certificate-input textarea'), CERT_PEM);
      el.querySelector<HTMLInputElement>('mat-radio-button[value="pem"] input')?.click();
      await flush(h);
      setValue(el.querySelector('.key-input textarea'), KEY_PEM);
      setValue(el.querySelector('.aia-url input'), 'ca.acme.test/cert');
      submit(el.querySelector('form.panel'));
      await flush(h);
      expect(texts(el, '.aia-url mat-error')).toEqual(['An http or https URL.']);
      expect(api.ca.importIssuer).not.toHaveBeenCalled();
      setValue(el.querySelector('.aia-url input'), 'http://ca.acme.test/cert/:ISSUER_ID');
      submit(el.querySelector('form.panel'));
      await flush(h);
      expect(api.ca.importIssuer).toHaveBeenCalledWith(
        expect.objectContaining({
          Config: expect.objectContaining({
            AiaURL: 'http://ca.acme.test/cert/:ISSUER_ID',
            OcspURL: '',
            CrlURL: '',
          }),
        }),
      );
    });

    it('says when the server did not answer for its addresses, and fills only what nobody entered', async () => {
      api.ca.issuerUrls = IssuerURLs.create({
        AiaURL: urlTemplates(PKI_AIA),
        OcspURL: urlTemplates(),
        CrlURL: urlTemplates(PKI_CRL),
      });
      api.ca.getServerMetadata.mockRejectedValueOnce(unavailable());
      const h = await open('/issuers/import');
      const el = page(h);
      expect(el.querySelector('.urls-error')?.textContent).toContain(
        'Could not ask the server for its public addresses',
      );
      // the form stays usable: the server checks what is sent
      expect(address(el, '.crl-url')).toBe('');
      setValue(el.querySelector('.aia-url input'), 'http://ca.acme.test/cert/:ISSUER_ID');
      click(el, '.urls-error .retry-button');
      await flush(h);
      expect(api.ca.getServerMetadata).toHaveBeenCalledTimes(2);
      expect(el.querySelector('.urls-error')).toBeNull();
      expect(address(el, '.aia-url')).toBe('http://ca.acme.test/cert/:ISSUER_ID');
      expect(hint(el, '.aia-url')).toContain(
        'Not the public host the server suggests (pki.acme.test).',
      );
      expect(address(el, '.crl-url')).toBe(PKI_CRL);
      expect(address(el, '.ocsp-url')).toBe('');
    });

    it('sends the name of the selected organization provider for a URI import', async () => {
      api.ca.orgKeyProviders = [
        OrgKeyProvider.create({
          ID: 'kp1',
          Name: 'company',
          Status: KeyProviderStatus_Enum.Active,
        }),
      ];
      const h = await open('/issuers/import');
      const el = page(h);
      expect(api.ca.getKeyProviders).toHaveBeenCalledWith({
        ProjectID: '',
        Type: AuthorityType_Enum.Issuing,
      });
      await select(h, '.provider-select', 'company');
      setValue(el.querySelector('input[formControlName="label"]'), 'byok');
      setValue(el.querySelector('.certificate-input textarea'), CERT_PEM);
      setValue(el.querySelector('input[formControlName="keyUri"]'), 'awskms://key');
      submit(el.querySelector('form.panel'));
      await flush(h);
      expect(api.ca.createCeremony).toHaveBeenCalledWith({
        ProjectID: '',
        IssuerImport: expect.objectContaining({ KeyProvider: 'company', KeyURI: 'awskms://key' }),
      });
    });

    it('imports a key by its URI in a ceremony and keeps the refusal of the server on the form', async () => {
      api.ca.createCeremony.mockRejectedValueOnce(
        new RpcError('key does not match the certificate', 'INVALID_ARGUMENT'),
      );
      const h = await open('/issuers/import');
      const el = page(h);
      expect(el.querySelector('.import-button')?.textContent?.trim()).toBe('Request ceremony');
      setValue(el.querySelector('input[formControlName="label"]'), 'byok');
      setValue(el.querySelector('.certificate-input textarea'), CERT_PEM);
      // a URI is stored and read by the approvers: one with a PIN is not sent
      setValue(
        el.querySelector('input[formControlName="keyUri"]'),
        'pkcs11:token=ca;object=byok?pin-value=1234',
      );
      submit(el.querySelector('form.panel'));
      await flush(h);
      expect(texts(el, 'mat-error').some((t) => t?.includes('Remove pin-value'))).toBe(true);
      expect(api.ca.createCeremony).not.toHaveBeenCalled();
      setValue(el.querySelector('input[formControlName="keyUri"]'), 'pkcs11:token=ca;object=byok');
      submit(el.querySelector('form.panel'));
      await flush(h);
      expect(api.ca.createCeremony).toHaveBeenCalledWith({
        ProjectID: '',
        IssuerImport: expect.objectContaining({
          ProjectID: '',
          Label: 'byok',
          Certificate: CERT_PEM,
          KeyURI: 'pkcs11:token=ca;object=byok',
          KeyProvider: '',
          KeyPem: '',
        }),
      });
      expect(el.querySelector('app-request-error')?.textContent).toContain(
        'key does not match the certificate',
      );
      expect(url()).toBe('/issuers/import');

      submit(el.querySelector('form.panel'));
      await flush(h);
      expect(api.ca.importIssuer).not.toHaveBeenCalled();
      expect(url()).toBe('/ceremonies/cm10');
      expect(el.querySelector('h1')?.textContent).toBe('byok');
      click(el, '.execute-button');
      await flush(h);
      click(document.querySelector('app-confirm-dialog'), '.confirm-button');
      await flush(h);
      expect(api.ca.importIssuer).toHaveBeenCalledWith(
        expect.objectContaining({ Label: 'byok', KeyURI: 'pkcs11:token=ca;object=byok' }),
      );
      expect(api.ca.issuers.find((i) => i.Label === 'byok')?.Status).toBe(IssuerStatus_Enum.Active);
    });
  });

  describe('sign a CA request', () => {
    beforeEach(() => {
      api.ca.profiles = [
        ...api.ca.profiles,
        profile({
          ID: 'pr-ca-bound',
          Label: 'delegated_ca',
          IssuerLabel: 'issuing',
          Description: 'CA of a delegated tier',
          CAConstraint: { IsCA: true, MaxPathLen: 0 },
        }),
        profile({
          ID: 'pr-ca-other',
          ProjectID: 'p1',
          Label: 'other_ca',
          IssuerLabel: 'payments-root',
          Description: 'Intermediate under the payments root',
          CAConstraint: { IsCA: true, MaxPathLen: 1 },
        }),
      ];
    });

    it('signs the request of another tier in a ceremony, after the digests agree', async () => {
      const h = await open('/issuers/i1');
      const el = page(h);
      click(el, '.sign-link');
      await flush(h);
      expect(url()).toBe('/issuers/i1/sign');
      expect(el.querySelector('#sign-title')?.textContent).toBe('Sign a CA request');
      submit(el.querySelector('form.panel'));
      await flush(h);
      expect(texts(el, 'mat-error')).toEqual([
        'Signing request is required.',
        'Choose the CA profile.',
      ]);
      expect(api.ca.createCeremony).not.toHaveBeenCalled();

      // only the CA profiles this issuer signs with: its own, and the allowed ones of any issuer
      const loader = TestbedHarnessEnvironment.loader(h.fixture);
      const profiles = await loader.getHarness(
        MatSelectHarness.with({ selector: '.profile-select' }),
      );
      await profiles.open();
      const names = await Promise.all((await profiles.getOptions()).map((o) => o.getText()));
      expect(names.map((n) => n.replace(/\s+/g, ' '))).toEqual([
        'delegated_caCA of a delegated tier',
        'tenant_caIssuing CA of an org',
      ]);
      await profiles.clickOptions({ text: /^tenant_ca/ });
      await flush(h);

      setValue(el.querySelector('.request-input textarea'), CSR_PEM);
      await until(h, () => el.querySelector('.request-digest') != null);
      expect(el.querySelector('.request-digest code')?.textContent).toBe(
        groupDigest(REQUEST_SHA256),
      );
      setValue(el.querySelector('.expected-digest'), 'aa'.repeat(32));
      submit(el.querySelector('form.panel'));
      await until(h, () => el.querySelector('.digest-mismatch') != null);
      expect(el.querySelector('.digest-mismatch')?.textContent).toBe(
        'This is not the request the requesting tier showed: its SHA-256 is ' +
          `${groupDigest(REQUEST_SHA256)}. Nothing was sent.`,
      );
      expect(api.ca.createCeremony).not.toHaveBeenCalled();

      setValue(el.querySelector('.expected-digest'), groupDigest(REQUEST_SHA256).toUpperCase());
      await flush(h);
      // the alert was of the digest that changed
      expect(el.querySelector('.digest-mismatch')).toBeNull();
      setValue(el.querySelector('.not-after'), '2029-06-30');
      setValue(el.querySelector('.certificate-label'), ' partner-ca ');
      setValue(el.querySelector('.ceremony-note-input'), ' ticket 4711 ');
      // a second submit while the digest is computed asks for nothing more
      submit(el.querySelector('form.panel'));
      submit(el.querySelector('form.panel'));
      await until(h, () => url() === '/ceremonies/cm10');
      expect(api.ca.createCeremony).toHaveBeenCalledTimes(1);
      expect(api.ca.createCeremony).toHaveBeenCalledWith({
        ProjectID: '',
        Description: 'ticket 4711',
        IssuerCertificate: {
          ProjectID: '',
          IssuerID: 'i1',
          Profile: 'tenant_ca',
          Request: CSR_PEM,
          RequestSha256: REQUEST_SHA256,
          NotAfter: '2029-06-30T23:59:59Z',
          Label: 'partner-ca',
        },
      });
      expect(api.ca.signIssuerCertificate).not.toHaveBeenCalled();
      expect(url()).toBe('/ceremonies/cm10');
      // the rehearsal of the server: what would be signed, and for which request
      expect(texts(el, '.preview-list dd')).toContain(REQUEST_SHA256);
      expect(texts(el, '.preview-list dd')).toContain('CN=Requested CA, O=Partner');

      click(el, '.execute-button');
      await flush(h);
      click(document.querySelector('app-confirm-dialog'), '.confirm-button');
      await flush(h);
      expect(api.ca.signIssuerCertificate).toHaveBeenCalledTimes(1);
      expect(el.querySelector('.signed-digest')?.textContent?.trim()).toBe(
        groupDigest(SIGNED_SHA256),
      );
      expect(el.querySelector('.signed-certificate .pem-text')?.textContent).toBe(CERT_PEM);
    });

    it('retries a failed profile lookup and respects project overrides', async () => {
      api.ca.profiles.push(
        profile({
          ID: 'disabled',
          ProjectID: 'p1',
          Label: 'tenant_ca',
          IssuerLabel: '*',
          Status: ItemStatus_Enum.Inactive,
          CAConstraint: { IsCA: true },
        }),
        profile({
          ID: 'org-ca',
          Label: 'shadowed',
          IssuerLabel: 'payments-root',
          CAConstraint: { IsCA: true },
        }),
        profile({ ID: 'project-ca', ProjectID: 'p1', Label: 'shadowed', IssuerLabel: 'another' }),
      );
      api.ca.listProfiles.mockRejectedValueOnce(unavailable());
      const h = await open('/issuers/i2/sign');
      const el = page(h);
      expect(el.textContent).toContain('Could not load signing profiles');
      click(el, '.retry-button');
      await flush(h);
      expect(el.querySelector('.profile-select')?.textContent).toContain('other_ca');
      await h.navigateByUrl('/issuers/i2/profiles');
      await flush(h);
      expect(el.querySelector('.allowed-profiles a')?.getAttribute('href')).toBe(
        '/profiles/disabled',
      );
    });

    it('offers only the active CA profiles of the scope of the issuer', async () => {
      const ca = { IsCA: true, MaxPathLen: 0 };
      api.ca.profiles = [
        ...api.ca.profiles,
        // bound to the label of the issuer, in a project the org-wide issuer does not sign in
        profile({
          ID: 'pr-ca-p1',
          ProjectID: 'p1',
          Label: 'project_ca',
          IssuerLabel: 'issuing',
          CAConstraint: ca,
        }),
        profile({
          ID: 'pr-ca-off',
          Label: 'retired_ca',
          IssuerLabel: 'issuing',
          Status: ItemStatus_Enum.Inactive,
          CAConstraint: ca,
        }),
      ];
      const h = await open('/issuers/i1/sign');
      const loader = TestbedHarnessEnvironment.loader(h.fixture);
      const profiles = await loader.getHarness(
        MatSelectHarness.with({ selector: '.profile-select' }),
      );
      await profiles.open();
      const names = await Promise.all((await profiles.getOptions()).map((o) => o.getText()));
      expect(names.map((n) => n.replace(/\s+/g, ' '))).toEqual([
        'delegated_caCA of a delegated tier',
        'tenant_caIssuing CA of an org',
      ]);
    });

    it('takes the only CA profile, and keeps the refusal of the server on the form', async () => {
      api.ca.profiles = api.ca.profiles.filter((p) => p.Label !== 'tenant_ca');
      api.ca.createCeremony.mockRejectedValueOnce(
        new RpcError(
          'failed to sign issuer certificate: the request is not for a CA',
          'INVALID_ARGUMENT',
        ),
      );
      const h = await open('/issuers/i1/sign');
      const el = page(h);
      expect(el.querySelector('.profile-select')?.textContent).toContain('delegated_ca');
      setValue(el.querySelector('.request-input textarea'), CSR_PEM);
      submit(el.querySelector('form.panel'));
      await until(h, () => api.ca.createCeremony.mock.calls.length > 0);
      expect(api.ca.createCeremony).toHaveBeenCalledWith(
        expect.objectContaining({
          Description: '',
          IssuerCertificate: expect.objectContaining({
            Profile: 'delegated_ca',
            RequestSha256: '',
            NotAfter: '',
            Label: '',
          }),
        }),
      );
      expect(el.querySelector('app-request-error')?.textContent).toContain(
        'the request is not for a CA',
      );
      expect(url()).toBe('/issuers/i1/sign');
    });

    it('signs with an issuer of a project in the scope of the project', async () => {
      const h = await open('/issuers/i2/sign');
      const el = page(h);
      // the profiles of the root of the project, and the allowed one of any issuer
      await select(h, '.profile-select', 'other_ca');
      setValue(el.querySelector('.request-input textarea'), CSR_PEM);
      submit(el.querySelector('form.panel'));
      await until(h, () => url().startsWith('/ceremonies/'));
      expect(api.ca.createCeremony).toHaveBeenCalledWith(
        expect.objectContaining({
          ProjectID: 'p1',
          IssuerCertificate: expect.objectContaining({
            ProjectID: 'p1',
            IssuerID: 'i2',
            Profile: 'other_ca',
          }),
        }),
      );
      expect(url()).toBe('/ceremonies/cm10?project=p1');
    });

    it('refuses to sign with an issuer that is not Active', async () => {
      const h = await open('/issuers/i4/sign');
      const el = page(h);
      expect(el.querySelector('.not-active')?.textContent).toContain('Only an Active issuer signs');
      expect(el.querySelector('.sign-button')).toBeNull();
      expect(el.querySelector('.sign-link')).toBeNull();
    });
  });

  describe('upstream CA', () => {
    beforeEach(() => {
      api.ca.issuers = [...api.ca.issuers, upstreamIssuer()];
    });

    it('lists the upstream CAs with the status External, and filters by it', async () => {
      const h = await open('/issuers');
      const el = page(h);
      expect(texts(el, 'app-status-chip')).toEqual([
        'Active',
        'Active',
        'Pending',
        'Archived',
        'External',
      ]);
      await select(h, '.status-filter', 'External');
      expect(api.ca.listIssuers).toHaveBeenLastCalledWith(
        expect.objectContaining({ Status: IssuerStatus_Enum.External }),
      );
      expect(texts(el, 'td.primary')).toEqual([
        'upstream-0f1e2d3c4b5a6978CN=Trusty L1 CA, O=Trusty',
      ]);
      click(el, 'tr.mat-mdc-row');
      await flush(h);
      expect(url()).toBe('/issuers/u1/overview');
    });

    it('shows an upstream CA with its chain, without profiles and settings', async () => {
      const h = await open('/issuers/u1');
      const el = page(h);
      expect(el.querySelector('h1')?.textContent).toBe('upstream-0f1e2d3c4b5a6978');
      expect(el.querySelector('.eyebrow')?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
        'Upstream Intermediate authority',
      );
      expect(texts(el, '.issuer-chips app-status-chip')).toEqual(['External']);
      expect(el.querySelector('.upstream-note')?.textContent).toContain(
        'whose key is in another tier',
      );
      expect(texts(el, '.issuer-tabs a')).toEqual(['Overview', 'Chain', 'Revocation']);
      expect(el.querySelector('.archive-button')).toBeNull();
      expect(el.querySelector('.sign-link')).toBeNull();
      expect(el.querySelector('.activate-button')).toBeNull();
      expect(el.textContent).toContain('None: the key is in another tier');
      // no CRL of its tier was imported yet; the CRL itself is on the Revocation tab
      expect(el.textContent).toContain('No CRL imported yet');
      expect(api.ca.getCRL).not.toHaveBeenCalled();
    });

    it('imports the CRL its tier signed and shows it', async () => {
      const h = await open('/issuers/u1/revocation');
      const el = page(h);
      expect(api.ca.getCRL).toHaveBeenCalledWith({
        IKID: '0f1e2d3c4b5a69788796a5b4c3d2e1f0a1b2c3d4',
      });
      expect(el.querySelector('.crl-panel')?.textContent).toContain('No CRL has been imported');
      click(el, '.import-crl-button');
      await flush(h);
      const dialog = document.querySelector('app-import-crl-dialog');
      submit(dialog?.querySelector('form'));
      await flush(h);
      expect(texts(dialog, 'mat-error')).toEqual(['CRL is required.']);
      setValue(dialog?.querySelector('.crl-input textarea'), CERT_PEM);
      await flush(h);
      expect(texts(dialog, 'mat-error')).toEqual(['Expected a X509 CRL block.']);
      expect(api.ca.importCrl).not.toHaveBeenCalled();
      setValue(dialog?.querySelector('.crl-input textarea'), `\n${CRL_PEM}\n`);
      submit(dialog?.querySelector('form'));
      await flush(h);
      expect(api.ca.importCrl).toHaveBeenCalledWith({ Crl: CRL_PEM });
      expect(document.querySelector('app-import-crl-dialog')).toBeNull();
      expect(el.querySelector('.crl-panel')?.textContent).not.toContain('No CRL has been imported');
      expect(el.querySelector('.crl-panel .pem-text')?.textContent).toBe(CRL_PEM);
      expect(texts(el, '.crl-facts dd')[0]).toBe('1');
    });

    it('says when the CRL was of another upstream CA than the one of the page', async () => {
      const above = upstreamIssuer({
        ID: 'u2',
        Label: 'upstream-aa11bb22cc33dd44',
        SKID: 'aa11bb22cc33',
        Subject: 'CN=Trusty Root CA, O=Trusty',
      });
      api.ca.issuers = [...api.ca.issuers, above];
      // the server finds the CA by the key that signed the CRL
      api.ca.crlSignerId = 'u2';
      const h = await open('/issuers/u1/revocation');
      click(page(h), '.import-crl-button');
      await flush(h);
      const dialog = document.querySelector('app-import-crl-dialog');
      setValue(dialog?.querySelector('.crl-input textarea'), CRL_PEM);
      submit(dialog?.querySelector('form'));
      await flush(h);
      expect(document.body.textContent).toContain(
        'CRL 1 imported for another upstream CA: CN=Trusty Root CA, O=Trusty',
      );
      expect(page(h).querySelector('.crl-panel')?.textContent).toContain(
        'No CRL has been imported',
      );
      expect(page(h).querySelector('.crl-panel .pem-text')).toBeNull();
    });

    it('keeps the refusal of an older CRL in the dialog', async () => {
      api.ca.importCrl.mockRejectedValueOnce(
        new RpcError('the CRL is not newer than the one that is served', 'FAILED_PRECONDITION'),
      );
      const h = await open('/issuers/u1');
      click(page(h), '.import-crl-button');
      await flush(h);
      const dialog = document.querySelector('app-import-crl-dialog');
      setValue(dialog?.querySelector('.crl-input textarea'), CRL_PEM);
      submit(dialog?.querySelector('form'));
      await flush(h);
      expect(dialog?.querySelector('app-request-error')?.textContent).toContain(
        'is not newer than the one that is served',
      );
      expect(document.querySelector('app-import-crl-dialog')).not.toBeNull();
    });

    it('removes an upstream CA nothing is under, and reports the refusal of the server', async () => {
      api.ca.deleteIssuer.mockRejectedValueOnce(
        new RpcError(
          'an issuer of the org is under the upstream CA: it is removed after them',
          'FAILED_PRECONDITION',
        ),
      );
      const h = await open('/issuers/u1');
      const el = page(h);
      click(el, '.delete-button');
      await flush(h);
      let dialog = document.querySelector('app-confirm-dialog');
      expect(dialog?.textContent).toContain('Remove upstream-0f1e2d3c4b5a6978?');
      expect(dialog?.textContent).toContain('refuses while an issuer of the organization');
      click(dialog, '.confirm-button');
      await flush(h);
      expect(url()).toBe('/issuers/u1/overview');
      expect(document.body.textContent).toContain('is removed after them');

      click(el, '.delete-button');
      await flush(h);
      dialog = document.querySelector('app-confirm-dialog');
      click(dialog, '.confirm-button');
      await flush(h);
      expect(api.ca.deleteIssuer).toHaveBeenLastCalledWith({ ID: 'u1', ProjectID: '' });
      expect(url()).toBe('/issuers');
      expect(api.ca.issuers.some((i) => i.ID === 'u1')).toBe(false);
    });

    it('waits for the removal: a second click asks for nothing more', async () => {
      let release: () => void = () => undefined;
      const held = new Promise<void>((resolve) => (release = resolve));
      const remove = api.ca.deleteIssuer.getMockImplementation();
      api.ca.deleteIssuer.mockImplementationOnce(async (req) => {
        await held;
        return remove!(req);
      });
      const h = await open('/issuers/u1');
      const el = page(h);
      click(el, '.delete-button');
      await flush(h);
      click(document.querySelector('app-confirm-dialog'), '.confirm-button');
      await flush(h);
      // the request is in flight: the page says so and its actions wait
      expect(el.querySelector('mat-progress-bar')).not.toBeNull();
      expect(el.querySelector<HTMLButtonElement>('.delete-button')?.disabled).toBe(true);
      click(el, '.delete-button');
      await flush(h);
      expect(document.querySelector('app-confirm-dialog')).toBeNull();
      release();
      await flush(h);
      expect(api.ca.deleteIssuer).toHaveBeenCalledTimes(1);
      expect(url()).toBe('/issuers');
    });

    it('lets a Viewer read an upstream CA without its actions', async () => {
      api.auth.scope = callerScope(Role_Enum.Viewer, VIEWER_METHODS);
      const h = await open('/issuers/u1');
      const el = page(h);
      expect(texts(el, '.issuer-chips app-status-chip')).toEqual(['External']);
      expect(el.querySelector('.import-crl-button')).toBeNull();
      expect(el.querySelector('.delete-button')).toBeNull();
    });
  });
});
