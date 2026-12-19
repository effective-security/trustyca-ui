import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatSelectHarness } from '@angular/material/select/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { RpcError } from '@protobuf-ts/runtime-rpc';
import { Role_Enum } from 'src/services/trustyca/protogen/orgs';
import { CertificateStatus_Enum, Crl, ReasonCode_Enum } from 'src/services/trustyca/protogen/pkix';
import { routes } from '../../app.routes';
import {
  callerScope,
  certificate,
  clearStorage,
  createTestApi,
  signIn,
  TestApi,
} from '../../testing/test-api';
import { X509_CA_PEM, X509_RSA_LEAF_PEM } from '../../testing/x509-fixtures';

const DAY_MS = 86_400_000;
const inDays = (days: number) => new Date(Date.now() + days * DAY_MS).toISOString();

/** The key of the issuer `issuing` of the fake */
const IKID = 'a1b2c3d4e5f6';
const SKID = 'f62a757ed5171995080d1d46b180686bb0c77e77';
const SHA256 = '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08';
const OTHER_SHA256 = '60303ae22b998861bce3b28f33eec1be758a213c86c93c076dbe9f558c11c752';

describe('Lookup', () => {
  let api: TestApi;

  beforeEach(() => {
    clearStorage();
    api = createTestApi();
    // newest first, as the server lists
    api.ca.certificates = [
      certificate({
        ID: '503',
        OrgID: 'org2',
        ProjectID: 'p9',
        Subject: 'CN=gone.example.test, O=Example',
        Issuer: 'CN=Example CA, O=Example',
        IKID: '0f0e0d0c',
        SKID: 'aabbccdd',
        SerialNumber: '4128',
        Sha256: OTHER_SHA256,
        Label: 'theirs',
        Status: CertificateStatus_Enum.Revoked,
      }),
      certificate({
        ID: '502',
        Subject: 'CN=server.acme.test,OU=Web\\, Edge,O=Acme,L=Seattle,ST=Washington,C=US',
        Issuer: 'CN=Acme Issuing CA,O=Acme,C=US',
        IKID,
        SKID,
        SerialNumber: '15123918387413440488',
        Sha256: SHA256,
        ProjectID: 'p1',
        Profile: 'server',
        Label: 'web-frontend',
        Metadata: { owner: 'payments-team' },
        Pem: X509_RSA_LEAF_PEM,
        IssuersPem: X509_CA_PEM,
        NotAfter: inDays(90),
      }),
      // the certificate the key had before it was renewed
      certificate({
        ID: '501',
        Subject: 'CN=server.acme.test, O=Acme',
        IKID,
        SKID,
        SerialNumber: '77001',
        Sha256: 'ab'.repeat(32),
        NotAfter: inDays(-2),
      }),
    ];
    api.ca.revocations.set('503', {
      RevokedAt: '2026-12-10T08:30:00Z',
      Reason: ReasonCode_Enum.KeyCompromise,
    });
    api.cis.crls = [
      Crl.create({
        ID: '9',
        OrgID: 'org1',
        IssuerID: 'i1',
        IKID,
        Number: '3',
        ThisUpdate: inDays(-1),
        NextUpdate: inDays(1),
        Issuer: 'CN=Acme Issuing CA, O=Acme',
        Pem: '-----BEGIN X509 CRL-----\nMIIB\n-----END X509 CRL-----\n',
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
  const open = async (query = '') => {
    const harness = await RouterTestingHarness.create(`/lookup${query}`);
    await flush(harness);
    return harness;
  };
  const queryParams = () => {
    const router = TestBed.inject(Router);
    return router.parseUrl(router.url).queryParams;
  };
  const page = (harness: RouterTestingHarness) => harness.fixture.nativeElement as HTMLElement;
  const text = (root: ParentNode | null | undefined, selector: string) =>
    root?.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const texts = (root: ParentNode, selector: string) =>
    Array.from(root.querySelectorAll(selector)).map((e) =>
      (e.textContent ?? '').replace(/\s+/g, ' ').trim(),
    );
  const click = (root: ParentNode | null | undefined, selector: string) =>
    root?.querySelector<HTMLElement>(selector)?.click();
  /** The rows of a key-value list, by their label */
  const facts = (el: HTMLElement, selector: string) => {
    const list = el.querySelector(selector);
    const keys = Array.from(list?.querySelectorAll('dt') ?? []).map((e) => e.textContent?.trim());
    const values = Array.from(list?.querySelectorAll('dd') ?? []).map((e) => e.textContent?.trim());
    return Object.fromEntries(keys.map((key, i) => [key, values[i]]));
  };
  const type = (el: HTMLElement, selector: string, value: string) => {
    const input = el.querySelector<HTMLInputElement>(selector);
    expect(input).not.toBeNull();
    if (input) {
      input.value = value;
      input.dispatchEvent(new Event('input'));
    }
  };
  const value = (el: HTMLElement, selector: string) =>
    el.querySelector<HTMLInputElement>(selector)?.value;
  const find = async (h: RouterTestingHarness) => {
    page(h).querySelector('form')?.dispatchEvent(new Event('submit'));
    await flush(h);
    await flush(h);
  };
  const kindSelect = (h: RouterTestingHarness) =>
    TestbedHarnessEnvironment.documentRootLoader(h.fixture).getHarness(
      MatSelectHarness.with({ selector: '.kind-select' }),
    );

  it('starts with the form and looks nothing up', async () => {
    const h = await open();
    const el = page(h);
    expect(text(el, 'h1')).toBe('Lookup');
    const kind = await kindSelect(h);
    expect(await kind.getValueText()).toBe('Issuer and serial number');
    await kind.open();
    const options = await kind.getOptions();
    expect(await Promise.all(options.map((o) => o.getText()))).toEqual([
      'Issuer and serial number',
      'SHA-256 thumbprint',
      'Subject key identifier',
      'Certificate ID',
    ]);
    expect(el.querySelector('.ikid-input')).not.toBeNull();
    expect(el.querySelector('.certificate-result')).toBeNull();
    expect(el.querySelector('app-empty-state')).toBeNull();
    expect(api.cis.getCertificate).not.toHaveBeenCalled();
  });

  it('finds by issuer and serial number, written as openssl prints them', async () => {
    const h = await open();
    const el = page(h);
    type(el, '.ikid-input', 'A1:B2:C3:D4:E5:F6');
    type(el, '.value-input', '0xD1E2F3A4B5C6D7E8');
    await find(h);
    // the address keeps the lookup as it was typed; the request is what the server stores
    expect(queryParams()).toEqual({
      by: 'serial',
      q: '0xD1E2F3A4B5C6D7E8',
      ikid: 'A1:B2:C3:D4:E5:F6',
    });
    expect(api.cis.getCertificate).toHaveBeenCalledTimes(1);
    expect(api.cis.getCertificate).toHaveBeenCalledWith({
      IssuerSerial: { IKID, SerialNumber: '15123918387413440488' },
    });
    expect(text(el, '.certificate-result app-status-chip')).toBe('Active');
    const found = facts(el, '.certificate-facts');
    expect(Object.keys(found)).toEqual([
      'Subject',
      'Issuer',
      'Serial number',
      'Status',
      'Valid from',
      'Valid until',
      'SHA-256',
      'Subject key ID',
      'Issuer key ID',
      'Certificate ID',
    ]);
    expect(found['Subject']).toBe(
      'CN=server.acme.test,OU=Web\\, Edge,O=Acme,L=Seattle,ST=Washington,C=US',
    );
    expect(found['Serial number']).toBe('15123918387413440488');
    expect(found['Status']).toBe('Active');
    expect(found['Valid until']).toMatch(/\(expires in /);
    expect(found['Issuer key ID']).toBe('A1:B2:C3:D4:E5:F6');
    expect(found['Certificate ID']).toBe('502');
    // the public view: what belongs to the organization is not in it
    expect(el.textContent).not.toContain('web-frontend');
    expect(el.textContent).not.toContain('payments-team');
    // read from the certificate itself
    const decoded = facts(el, '.decoded-facts');
    expect(decoded['Serial number (hex)']).toBe('d1e2f3a4b5c6d7e8');
    expect(decoded['Public key']).toBe('RSA 2048 bits');
    // the files
    expect(el.querySelector('.certificate-pem')).not.toBeNull();
    expect(el.querySelector('.chain-pem')).not.toBeNull();
  });

  it('shows the issuer with its chain and where its revocations are read', async () => {
    const h = await open(`?by=sha256&q=${SHA256}`);
    const el = page(h);
    expect(api.cis.getIssuer).toHaveBeenCalledTimes(1);
    expect(api.cis.getIssuer).toHaveBeenCalledWith({ IKID });
    expect(text(el, '.issuer-result .issuer-label')).toBe('issuing');
    expect(text(el, '.issuer-result app-status-chip')).toBe('Active');
    const issuer = facts(el, '.issuer-facts');
    expect(issuer['Subject']).toBe('CN=Acme Issuing CA, O=Acme');
    expect(issuer['Type']).toBe('Issuing');
    expect(issuer['Key ID']).toBe('A1:B2:C3:D4:E5:F6');
    expect(issuer['CRL']).toBe(`http://localhost:8888/v1/crl/${IKID}`);
    expect(issuer['OCSP']).toBe(`http://localhost:8888/v1/ocspi/${IKID}`);
    expect(issuer['CA issuers (AIA)']).toBe(`http://localhost:8888/v1/cert/${IKID}`);
    expect(el.querySelector('.issuer-pem')).not.toBeNull();
    expect(el.querySelector('.root-pem')).not.toBeNull();
    // the fake issuer has no intermediates
    expect(el.querySelector('.intermediates-pem')).toBeNull();
  });

  it('says which addresses an issuer does not publish', async () => {
    const [issuing] = api.ca.issuers;
    api.ca.issuers = [{ ...issuing, Config: undefined }, ...api.ca.issuers.slice(1)];
    const el = page(await open(`?by=sha256&q=${SHA256}`));
    const issuer = facts(el, '.issuer-facts');
    expect(issuer['CRL']).toBe('Not published');
    expect(issuer['OCSP']).toBe('Not published');
    expect(issuer['CA issuers (AIA)']).toBe('Not published');
  });

  it('opens a lookup from its address, with the form saying what was asked', async () => {
    const h = await open(`?by=sha256&q=${SHA256.toUpperCase()}`);
    const el = page(h);
    expect(await (await kindSelect(h)).getValueText()).toBe('SHA-256 thumbprint');
    expect(value(el, '.value-input')).toBe(SHA256.toUpperCase());
    expect(el.querySelector('.ikid-input')).toBeNull();
    expect(api.cis.getCertificate).toHaveBeenCalledWith({ Sha256: SHA256 });
    expect(facts(el, '.certificate-facts')['Certificate ID']).toBe('502');
  });

  it('finds the newest certificate of a subject key', async () => {
    const h = await open();
    const el = page(h);
    const kind = await kindSelect(h);
    await kind.open();
    await kind.clickOptions({ text: 'Subject key identifier' });
    await flush(h);
    expect(el.querySelector('.ikid-input')).toBeNull();
    expect(text(el, 'mat-hint')).toContain('newest certificate of the key');
    type(el, '.value-input', SKID.toUpperCase());
    await find(h);
    expect(queryParams()).toEqual({ by: 'skid', q: SKID.toUpperCase() });
    expect(api.cis.getCertificate).toHaveBeenCalledWith({ SKID });
    expect(facts(el, '.certificate-facts')['Certificate ID']).toBe('502');
  });

  it('finds by the ID of the certificate, and shows an Active one past its validity as Expired', async () => {
    const el = page(await open('?by=id&q=501'));
    expect(api.cis.getCertificate).toHaveBeenCalledWith({ ID: '501' });
    expect(api.cis.getCertificateStatus).toHaveBeenCalledWith({ ID: '501' });
    expect(text(el, '.certificate-result app-status-chip')).toBe('Expired');
    expect(facts(el, '.certificate-facts')['Valid until']).toMatch(/\(expired .* ago\)/);
  });

  it('says at the fields what a lookup misses, and sends nothing', async () => {
    const h = await open();
    const el = page(h);
    await find(h);
    expect(texts(el, 'mat-error')).toEqual([
      'Enter the key identifier of the issuer: a serial number is unique under one issuer only.',
      'Enter the serial number.',
    ]);
    type(el, '.ikid-input', 'a1b2c3d4e5f6');
    type(el, '.value-input', 'not a serial');
    await find(h);
    expect(texts(el, 'mat-error')).toEqual([
      'Not a serial number: decimal digits, or hexadecimal with 0x or colons.',
    ]);
    // another kind of value: what was wrong with the serial number is not said of it
    const kind = await kindSelect(h);
    await kind.open();
    await kind.clickOptions({ text: 'SHA-256 thumbprint' });
    await flush(h);
    expect(texts(el, 'mat-error')).toEqual([]);
    type(el, '.value-input', 'abcd');
    await find(h);
    expect(texts(el, 'mat-error')).toEqual(['Not a SHA-256 thumbprint: 64 hexadecimal digits.']);
    expect(api.cis.getCertificate).not.toHaveBeenCalled();
    expect(queryParams()).toEqual({});
  });

  it('says what is wrong with a lookup an address names, and sends nothing', async () => {
    const el = page(await open('?by=id&q=c5'));
    expect(value(el, '.value-input')).toBe('c5');
    expect(texts(el, 'mat-error')).toEqual(['Not a certificate ID: digits only.']);
    expect(api.cis.getCertificate).not.toHaveBeenCalled();
    expect(el.querySelector('app-empty-state')).toBeNull();
  });

  it('says that no certificate was found, in the words of the lookup', async () => {
    const h = await open();
    const el = page(h);
    type(el, '.ikid-input', IKID);
    type(el, '.value-input', '99');
    await find(h);
    expect(api.cis.getCertificate).toHaveBeenCalledWith({
      IssuerSerial: { IKID, SerialNumber: '99' },
    });
    expect(text(el, '.not-found h3')).toBe('No certificate found');
    expect(text(el, '.not-found')).toContain(`the serial number 99 under the issuer key ${IKID}`);
    expect(el.querySelector('.certificate-result')).toBeNull();
    expect(api.cis.getIssuer).not.toHaveBeenCalled();
  });

  it('shows a failed lookup and tries again', async () => {
    api.cis.getCertificate.mockRejectedValueOnce(new RpcError('try later', 'UNAVAILABLE'));
    const h = await open(`?by=sha256&q=${SHA256}`);
    const el = page(h);
    expect(el.querySelector('.lookup-failed')).not.toBeNull();
    expect(el.querySelector('.not-found')).toBeNull();
    click(el, '.retry-lookup');
    await flush(h);
    expect(el.querySelector('.lookup-failed')).toBeNull();
    expect(facts(el, '.certificate-facts')['Certificate ID']).toBe('502');
  });

  it('asks again when the same lookup is asked for again', async () => {
    const h = await open(`?by=sha256&q=${SHA256}`);
    expect(api.cis.getCertificate).toHaveBeenCalledTimes(1);
    await find(h);
    expect(api.cis.getCertificate).toHaveBeenCalledTimes(2);
    expect(facts(page(h), '.certificate-facts')['Certificate ID']).toBe('502');
  });

  describe('a certificate of another organization', () => {
    beforeEach(() => {
      // the CA has no record of it for this organization
      api.ca.getCertificate.mockRejectedValue(new RpcError('certificate not found', 'NOT_FOUND'));
    });

    it('shows when and why it was revoked, and links to no record', async () => {
      const el = page(await open(`?by=sha256&q=${OTHER_SHA256}`));
      expect(text(el, '.certificate-result app-status-chip')).toBe('Revoked');
      const found = facts(el, '.certificate-facts');
      expect(found['Subject']).toBe('CN=gone.example.test, O=Example');
      expect(found['Revoked']).toBeTruthy();
      expect(found['Reason']).toBe('Key Compromise');
      expect(el.textContent).not.toContain('theirs');
      expect(api.ca.getCertificate).toHaveBeenCalledWith({ ID: '503' });
      expect(el.querySelector('.record-link')).toBeNull();
    });

    it('says that the service has no such issuer', async () => {
      const el = page(await open(`?by=sha256&q=${OTHER_SHA256}`));
      expect(api.cis.getIssuer).toHaveBeenCalledWith({ IKID: '0f0e0d0c' });
      expect(text(el, '.no-issuer')).toBe(
        'This service has no issuer with the key 0f0e0d0c: the certificate names its issuer as CN=Example CA, O=Example.',
      );
      expect(el.querySelector('.issuer-facts')).toBeNull();
      expect(el.querySelector('.crl-button')).toBeNull();
    });
  });

  it('links to the record of a certificate of the organization', async () => {
    const h = await open(`?by=sha256&q=${SHA256}`);
    const el = page(h);
    expect(api.ca.getCertificate).toHaveBeenCalledWith({ ID: '502' });
    expect(el.querySelector('.record-link')).not.toBeNull();
    click(el, '.record-link');
    await flush(h);
    expect(TestBed.inject(Router).url).toBe('/certificates/502');
  });

  it('does not ask for the record when the caller may not read certificates', async () => {
    api.auth.scope = callerScope(Role_Enum.Viewer, ['/pb.CA/ListIssuers']);
    signIn(api.user, 'org1', 'Viewer');
    const el = page(await open(`?by=sha256&q=${SHA256}`));
    expect(facts(el, '.certificate-facts')['Certificate ID']).toBe('502');
    expect(api.ca.getCertificate).not.toHaveBeenCalled();
    expect(el.querySelector('.record-link')).toBeNull();
  });

  it('keeps the recorded status when the status cannot be checked, and checks again', async () => {
    api.cis.getCertificateStatus.mockRejectedValueOnce(new RpcError('try later', 'UNAVAILABLE'));
    const h = await open(`?by=sha256&q=${OTHER_SHA256}`);
    const el = page(h);
    expect(text(el, '.status-error')).toContain('Could not check the status now');
    expect(text(el, '.certificate-result app-status-chip')).toBe('Revoked');
    expect(facts(el, '.certificate-facts')['Reason']).toBeUndefined();
    click(el, '.status-error button');
    await flush(h);
    expect(el.querySelector('.status-error .request-error')).toBeNull();
    expect(facts(el, '.certificate-facts')['Reason']).toBe('Key Compromise');
  });

  it('shows a failed read of the issuer and reads it again', async () => {
    api.cis.getIssuer.mockRejectedValueOnce(new RpcError('try later', 'UNAVAILABLE'));
    const h = await open(`?by=sha256&q=${SHA256}`);
    const el = page(h);
    expect(text(el, '.issuer-error')).toContain('Could not read the issuer');
    expect(el.querySelector('.no-issuer')).toBeNull();
    // the certificate is shown without its issuer
    expect(facts(el, '.certificate-facts')['Certificate ID']).toBe('502');
    click(el, '.issuer-error button');
    await flush(h);
    expect(text(el, '.issuer-result .issuer-label')).toBe('issuing');
  });

  describe('the CRL of the issuer', () => {
    it('is fetched when asked for, with its number and its times', async () => {
      const h = await open(`?by=sha256&q=${SHA256}`);
      const el = page(h);
      expect(api.cis.getCRL).not.toHaveBeenCalled();
      expect(text(el, '.crl-button')).toBe('Get the CRL');
      click(el, '.crl-button');
      await flush(h);
      expect(api.cis.getCRL).toHaveBeenCalledWith({ IKID });
      const crl = facts(el, '.crl-facts');
      expect(crl['CRL number']).toBe('3');
      expect(crl['Issued']).toBeTruthy();
      expect(crl['Next update']).toMatch(/\(due in /);
      expect(el.querySelector('.crl-pem')).not.toBeNull();
      // asked again: the current one may be newer
      expect(text(el, '.crl-button')).toBe('Get the CRL again');
      click(el, '.crl-button');
      await flush(h);
      expect(api.cis.getCRL).toHaveBeenCalledTimes(2);
      expect(facts(el, '.crl-facts')['CRL number']).toBe('3');
    });

    it('says when its next update is past', async () => {
      api.cis.crls = [{ ...api.cis.crls[0], NextUpdate: inDays(-3) }];
      const h = await open(`?by=sha256&q=${SHA256}`);
      click(page(h), '.crl-button');
      await flush(h);
      expect(facts(page(h), '.crl-facts')['Next update']).toMatch(/\(due .* ago\)/);
    });

    it('says that the issuer has published none', async () => {
      api.cis.crls = [];
      const h = await open(`?by=sha256&q=${SHA256}`);
      const el = page(h);
      click(el, '.crl-button');
      await flush(h);
      expect(text(el, '.no-crl')).toBe('The issuer has published no CRL yet.');
      expect(el.querySelector('.crl-facts')).toBeNull();
    });

    it('shows a failure and asks again', async () => {
      api.cis.getCRL.mockRejectedValueOnce(new RpcError('try later', 'UNAVAILABLE'));
      const h = await open(`?by=sha256&q=${SHA256}`);
      const el = page(h);
      click(el, '.crl-button');
      await flush(h);
      expect(text(el, '.crl-error')).toContain('Could not get the CRL');
      click(el, '.crl-error button');
      await flush(h);
      expect(facts(el, '.crl-facts')['CRL number']).toBe('3');
    });

    it('is not kept for the certificate of the next lookup', async () => {
      const h = await open(`?by=sha256&q=${SHA256}`);
      const el = page(h);
      click(el, '.crl-button');
      await flush(h);
      expect(el.querySelector('.crl-facts')).not.toBeNull();
      type(el, '.value-input', 'ab'.repeat(32));
      await find(h);
      expect(facts(el, '.certificate-facts')['Certificate ID']).toBe('501');
      // the same issuer: its CRL was asked for and stays
      expect(el.querySelector('.crl-facts')).not.toBeNull();
      type(el, '.value-input', OTHER_SHA256);
      await find(h);
      expect(facts(el, '.certificate-facts')['Certificate ID']).toBe('503');
      expect(el.querySelector('.crl-facts')).toBeNull();
    });
  });
});
