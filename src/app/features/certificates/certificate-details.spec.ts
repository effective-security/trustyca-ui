import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatSelectHarness } from '@angular/material/select/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { RpcError } from '@protobuf-ts/runtime-rpc';
import { Role_Enum } from 'src/services/trustyca/protogen/orgs';
import { CertificateStatus_Enum, ReasonCode_Enum } from 'src/services/trustyca/protogen/pkix';
import { CaUnavailableError } from 'src/services/trustyca/rpc/errors';
import { routes } from '../../app.routes';
import {
  callerScope,
  certificate,
  clearStorage,
  createTestApi,
  SECURITY_METHODS,
  signIn,
  TestApi,
  VIEWER_METHODS,
} from '../../testing/test-api';
import { X509_CA_PEM, X509_RSA_LEAF_PEM } from '../../testing/x509-fixtures';

const DAY_MS = 86_400_000;
const inDays = (days: number) => new Date(Date.now() + days * DAY_MS).toISOString();

describe('CertificateDetails', () => {
  let api: TestApi;

  beforeEach(() => {
    clearStorage();
    api = createTestApi();
    api.ca.certificates = [
      certificate({
        ID: 'c5',
        SerialNumber: '15123918387413440488',
        Label: 'web-frontend',
        Subject: 'CN=server.acme.test,OU=Web\\, Edge,O=Acme,L=Seattle,ST=Washington,C=US',
        Issuer: 'CN=Acme Issuing CA,O=Acme,C=US',
        SKID: 'f62a757ed5171995080d1d46b180686bb0c77e77',
        Pem: X509_RSA_LEAF_PEM,
        IssuersPem: X509_CA_PEM,
        Metadata: { owner: 'payments-team', env: 'prod' },
        Locations: ['s3://certs/web-frontend.pem'],
        NotAfter: inDays(90),
      }),
      certificate({
        ID: 'c3',
        Subject: 'CN=old.acme.test, O=Acme',
        IKID: 'key-of-no-issuer',
        Issuer: 'CN=Removed CA, O=Acme',
        Status: CertificateStatus_Enum.Revoked,
      }),
      certificate({
        ID: 'c2',
        ProjectID: 'p1',
        Subject: 'CN=Payments Issuing CA, O=Acme',
        IKID: 'root-p1',
        Profile: 'payments-ca',
        Metadata: { note: 'two\nlines' },
      }),
      certificate({ ID: 'c1', Subject: 'CN=late.acme.test, O=Acme', NotAfter: inDays(-2) }),
    ];
    api.ca.revocations.set('c3', {
      RevokedAt: '2026-12-10T08:30:00Z',
      Reason: ReasonCode_Enum.KeyCompromise,
    });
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
  const open = async (id: string) => {
    const harness = await RouterTestingHarness.create(`/certificates/${id}`);
    await flush(harness);
    return harness;
  };
  const url = () => TestBed.inject(Router).url;
  const page = (harness: RouterTestingHarness) => harness.fixture.nativeElement as HTMLElement;
  const text = (root: ParentNode | null | undefined, selector: string) =>
    root?.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const click = (root: ParentNode | null | undefined, selector: string) =>
    root?.querySelector<HTMLElement>(selector)?.click();
  /** The rows of a key-value list, by their label */
  const facts = (el: HTMLElement, selector: string) => {
    const list = el.querySelector(selector);
    const keys = Array.from(list?.querySelectorAll('dt') ?? []).map((e) => e.textContent?.trim());
    const values = Array.from(list?.querySelectorAll('dd') ?? []).map((e) => e.textContent?.trim());
    return Object.fromEntries(keys.map((key, i) => [key, values[i]]));
  };
  const setValue = (el: HTMLElement, selector: string, value: string) => {
    const input = el.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector);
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

  it('shows the record of the certificate, its issuer and its status now', async () => {
    const h = await open('c5');
    const el = page(h);
    expect(api.ca.getCertificate).toHaveBeenCalledWith({ ID: 'c5' });
    expect(api.cis.getCertificateStatus).toHaveBeenCalledWith({ ID: 'c5' });
    expect(text(el, 'h1')).toBe('web-frontend');
    expect(text(el, '.issuer-subject')).toContain('CN=server.acme.test');
    expect(text(el, 'app-status-chip')).toBe('Active');
    expect(Array.from(el.querySelectorAll('.subtle-tag'), (e) => e.textContent)).toEqual([
      'Organization',
      'server',
    ]);
    // the issuer of the organization with that key, linked
    expect(api.ca.listIssuers).toHaveBeenCalledWith({ ProjectID: '', IKIDs: ['a1b2c3d4e5f6'] });
    const link = el.querySelector<HTMLAnchorElement>('.issuer-link');
    expect(link?.textContent).toBe('issuing');
    expect(link?.getAttribute('href')).toBe('/issuers/i1');

    const record = facts(el, '.record-facts');
    expect(record['Subject']).toContain('OU=Web\\, Edge');
    expect(record['Issuer']).toBe('CN=Acme Issuing CA,O=Acme,C=US');
    expect(record['Serial number']).toBe('15123918387413440488');
    expect(record['Status']).toBe('Active');
    expect(record['Valid until']).toMatch(/\(expires in /);
    expect(record['Profile']).toBe('server');
    expect(record['Project']).toBe('Organization');
    expect(record['SHA-256']).toMatch(/^CD:34:EF/);
    expect(record['Subject key ID']).toBe(
      'F6:2A:75:7E:D5:17:19:95:08:0D:1D:46:B1:80:68:6B:B0:C7:7E:77',
    );
    expect(record['Published at']).toBe('s3://certs/web-frontend.pem');
    expect(record['Revoked']).toBeUndefined();
  });

  it('reads the certificate itself: the key, the names, the usages and the addresses', async () => {
    const el = page(await open('c5'));
    const read = facts(el, '.decoded-facts');
    expect(read['Public key']).toBe('RSA 2048 bits');
    expect(read['Signature']).toBe('ECDSA with SHA-384');
    // the serial of the record in hex, as openssl prints it
    expect(read['Serial number (hex)']).toBe('d1e2f3a4b5c6d7e8');
    expect(BigInt('0x' + read['Serial number (hex)']).toString()).toBe('15123918387413440488');
    expect(read['Names']).toContain('DNS: *.acme.test');
    expect(read['Names']).toContain('IP: 2001:db8::1');
    expect(read['Key usage']).toBe('Digital signature, Key encipherment');
    expect(read['Extended key usage']).toContain('TLS server authentication');
    expect(read['Basic constraints']).toBe('Not a CA');
    expect(read['OCSP']).toBe('http://pki.acme.test/v1/ocsp/a1b2');
    expect(read['CA issuers']).toBe('http://pki.acme.test/v1/cert/a1b2');
    expect(read['CRL distribution points']).toBe('http://pki.acme.test/v1/crl/a1b2');
    expect(read['Policies']).toContain('2.23.140.1.2.2');
    expect(el.querySelector('.not-read')).toBeNull();
  });

  it('says so when it cannot read the certificate, and keeps the record and the file', async () => {
    const el = page(await open('c1'));
    expect(text(el, '.not-read')).toContain('The console could not read this certificate');
    expect(el.querySelector('.decoded-facts')).toBeNull();
    expect(facts(el, '.record-facts')['Subject']).toBe('CN=late.acme.test, O=Acme');
    expect(el.querySelector('.certificate-pem pre')?.textContent).toContain('BEGIN CERTIFICATE');
  });

  it('shows when and why a certificate was revoked, as the CIS answers', async () => {
    const el = page(await open('c3'));
    expect(text(el, 'h1')).toBe('CN=old.acme.test, O=Acme');
    // without a label the subject is the title, not repeated under it
    expect(el.querySelector('.issuer-subject')).toBeNull();
    expect(text(el, 'app-status-chip')).toBe('Revoked');
    const record = facts(el, '.record-facts');
    expect(record['Status']).toBe('Revoked');
    expect(record['Revoked']).toBeTruthy();
    expect(record['Reason']).toBe('Key Compromise');
    // the organization no longer has the issuer: named by the record, not linked
    expect(el.querySelector('.issuer-link')).toBeNull();
    expect(record['Issuer']).toBe('CN=Removed CA, O=Acme');
  });

  it('shows an Active certificate past its validity as Expired', async () => {
    const el = page(await open('c1'));
    expect(text(el, 'app-status-chip')).toBe('Expired');
    expect(facts(el, '.record-facts')['Valid until']).toMatch(/\(expired .* ago\)/);
  });

  it('keeps the recorded status when the status cannot be checked, and checks again', async () => {
    api.cis.getCertificateStatus.mockRejectedValueOnce(new RpcError('try later', 'UNAVAILABLE'));
    const h = await open('c3');
    const el = page(h);
    expect(text(el, '.status-error')).toContain('Could not check the status now');
    expect(text(el, 'app-status-chip')).toBe('Revoked');
    expect(facts(el, '.record-facts')['Reason']).toBeUndefined();
    click(el, '.status-error button');
    await flush(h);
    expect(el.querySelector('.status-error .request-error')).toBeNull();
    expect(facts(el, '.record-facts')['Reason']).toBe('Key Compromise');
  });

  describe('label and metadata', () => {
    it('shows them and changes them at the scope of the certificate', async () => {
      const h = await open('c5');
      const el = page(h);
      expect(facts(el, '.label-facts')).toEqual({
        Label: 'web-frontend',
        env: 'prod',
        owner: 'payments-team',
      });
      click(el, '.edit-button');
      await flush(h);
      expect(el.querySelector<HTMLInputElement>('.certificate-label')?.value).toBe('web-frontend');
      expect(el.querySelector<HTMLTextAreaElement>('.metadata-input')?.value).toBe(
        'env=prod\nowner=payments-team',
      );
      setValue(el, '.certificate-label', ' Web frontend ');
      setValue(el, '.metadata-input', 'owner=web-team\ntier=edge');
      await submit(h);
      expect(api.ca.updateCertificateLabel).toHaveBeenCalledWith({
        ID: 'c5',
        Label: 'Web frontend',
        Metadata: { owner: 'web-team', tier: 'edge' },
        ProjectID: '',
      });
      // the answer of the server is the page: no second read
      expect(api.ca.getCertificate).toHaveBeenCalledTimes(1);
      expect(el.querySelector('form')).toBeNull();
      expect(text(el, 'h1')).toBe('Web frontend');
      expect(facts(el, '.label-facts')).toEqual({
        Label: 'Web frontend',
        owner: 'web-team',
        tier: 'edge',
      });
    });

    it('does not send lines that are no metadata, nor an emptied metadata', async () => {
      const h = await open('c5');
      const el = page(h);
      click(el, '.edit-button');
      await flush(h);
      setValue(el, '.metadata-input', 'owner');
      await submit(h);
      expect(text(el, 'mat-error')).toBe('"owner" is not key=value');
      setValue(el, '.metadata-input', '');
      await submit(h);
      expect(text(el, 'mat-error')).toContain('leave at least one entry');
      expect(api.ca.updateCertificateLabel).not.toHaveBeenCalled();

      click(el, '.cancel-button');
      await flush(h);
      expect(el.querySelector('form')).toBeNull();
      expect(facts(el, '.label-facts')['owner']).toBe('payments-team');
    });

    it('keeps the refusal of the server with the form', async () => {
      api.ca.updateCertificateLabel.mockRejectedValueOnce(
        new RpcError('certificate not found', 'NOT_FOUND'),
      );
      const h = await open('c5');
      const el = page(h);
      click(el, '.edit-button');
      await flush(h);
      setValue(el, '.certificate-label', 'renamed');
      await submit(h);
      expect(text(el, 'app-request-error')).toContain('certificate not found');
      expect(el.querySelector<HTMLInputElement>('.certificate-label')?.value).toBe('renamed');
      await submit(h);
      expect(text(el, 'h1')).toBe('renamed');
    });

    it('changes the label alone when the form cannot hold the metadata', async () => {
      const h = await open('c2');
      const el = page(h);
      click(el, '.edit-button');
      await flush(h);
      expect(el.querySelector('.metadata-input')).toBeNull();
      expect(text(el, '.metadata-kept')).toContain('only the label is changed');
      setValue(el, '.certificate-label', 'payments issuing');
      await submit(h);
      // the project of the certificate, and no metadata: the server keeps it
      expect(api.ca.updateCertificateLabel).toHaveBeenCalledWith({
        ID: 'c2',
        Label: 'payments issuing',
        Metadata: {},
        ProjectID: 'p1',
      });
      expect(facts(el, '.label-facts')).toEqual({ Label: 'payments issuing', note: 'two\nlines' });
    });

    it('is read-only for a Viewer', async () => {
      api.auth.scope = callerScope(Role_Enum.Viewer, VIEWER_METHODS);
      signIn(api.user, 'org1', 'Viewer');
      const el = page(await open('c5'));
      expect(facts(el, '.label-facts')['Label']).toBe('web-frontend');
      expect(el.querySelector('.edit-button')).toBeNull();
    });
  });

  describe('revoke', () => {
    const dialog = () => document.querySelector<HTMLElement>('app-revoke-dialog');
    /** Opens the dialog from the page and returns its reason select */
    const openDialog = async (h: RouterTestingHarness) => {
      click(page(h), '.revoke-button');
      await flush(h);
      return TestbedHarnessEnvironment.documentRootLoader(h.fixture).getHarness(
        MatSelectHarness.with({ selector: 'app-revoke-dialog .reason-select' }),
      );
    };
    const note = (value: string) => {
      const input = dialog()?.querySelector<HTMLTextAreaElement>('.revoke-note');
      expect(input).not.toBeNull();
      if (input) {
        input.value = value;
        input.dispatchEvent(new Event('input'));
      }
    };
    const confirm = async (h: RouterTestingHarness) => {
      dialog()?.querySelector('form')?.dispatchEvent(new Event('submit'));
      await flush(h);
      // the dialog leaves the page after its closing animation
      await flush(h);
    };

    it('offers the reasons of RFC 5280, and no release from a hold', async () => {
      const h = await open('c5');
      const reason = await openDialog(h);
      expect(text(dialog(), 'h2')).toBe('Revoke certificate');
      expect(text(dialog(), '.revoke-subject strong')).toBe('web-frontend');
      expect(text(dialog(), '.revoke-subject code')).toBe('serial 15123918387413440488');
      expect(text(dialog(), '.revoke-consequence')).toContain('cannot be undone');
      expect(await reason.getValueText()).toBe('Unspecified');
      await reason.open();
      const options = await reason.getOptions();
      const names = await Promise.all(options.map((o) => o.getText()));
      expect(names.map((name) => name.replace(/\s+/g, ' '))).toEqual([
        'Unspecified No reason is given in the CRL',
        'Key Compromise The private key is, or may be, known to someone else',
        'CA Compromise The key of the CA that holds this certificate is compromised',
        'Affiliation Changed A name or other information in the certificate no longer holds',
        'Superseded Another certificate replaces this one',
        'Cessation of Operation The certificate is no longer needed for what it was issued for',
        'Certificate Hold Meant as temporary, but nothing here releases a hold',
        'Privilege Withdrawn A privilege the certificate carries was withdrawn',
        'AA Compromise For attribute certificates: the attribute authority is compromised',
      ]);
      expect(api.ca.revokeCertificate).not.toHaveBeenCalled();
    });

    it('revokes with the reason and the note, and shows the revocation', async () => {
      const h = await open('c5');
      const el = page(h);
      expect(text(el, 'app-status-chip')).toBe('Active');
      const reason = await openDialog(h);
      await reason.open();
      await reason.clickOptions({ text: /^Key Compromise/ });
      expect(await reason.getValueText()).toBe('Key Compromise');
      note('  laptop stolen ');
      await confirm(h);
      expect(api.ca.revokeCertificate).toHaveBeenCalledTimes(1);
      expect(api.ca.revokeCertificate).toHaveBeenCalledWith({
        ID: 'c5',
        Reason: ReasonCode_Enum.KeyCompromise,
        ReasonText: 'laptop stolen',
        ProjectID: '',
      });
      expect(dialog()).toBeNull();
      expect(text(el, 'app-status-chip')).toBe('Revoked');
      const record = facts(el, '.record-facts');
      expect(record['Status']).toBe('Revoked');
      expect(record['Revoked']).toBeTruthy();
      expect(record['Reason']).toBe('Key Compromise');
      expect(record['Note']).toBe('laptop stolen');
      // revoked once: nothing more to revoke, and the CIS was asked again
      expect(el.querySelector('.revoke-button')).toBeNull();
      expect(api.cis.getCertificateStatus).toHaveBeenCalledTimes(2);
      // the certificate and its files stay
      expect(el.querySelector('.certificate-pem')).not.toBeNull();
    });

    it('shows the revocation it made when the CIS does not answer after it', async () => {
      const h = await open('c5');
      const el = page(h);
      const reason = await openDialog(h);
      await reason.open();
      await reason.clickOptions({ text: /^Superseded/ });
      api.cis.getCertificateStatus.mockRejectedValueOnce(new RpcError('try later', 'UNAVAILABLE'));
      await confirm(h);
      expect(text(el, '.status-error')).toContain('Could not check the status now');
      expect(text(el, 'app-status-chip')).toBe('Revoked');
      expect(facts(el, '.record-facts')['Reason']).toBe('Superseded');
      expect(facts(el, '.record-facts')['Note']).toBeUndefined();
      expect(el.querySelector('.revoke-button')).toBeNull();
    });

    it('names the project of the certificate', async () => {
      const h = await open('c2');
      await openDialog(h);
      expect(text(dialog(), '.revoke-subject')).toContain('CN=Payments Issuing CA, O=Acme');
      await confirm(h);
      expect(api.ca.revokeCertificate).toHaveBeenCalledWith({
        ID: 'c2',
        Reason: ReasonCode_Enum.Unspecified,
        ReasonText: '',
        ProjectID: 'p1',
      });
    });

    it('says that a hold is not released', async () => {
      const h = await open('c5');
      const reason = await openDialog(h);
      expect(dialog()?.querySelector('.reason-warning')).toBeNull();
      await reason.open();
      await reason.clickOptions({ text: /^Certificate Hold/ });
      await flush(h);
      expect(text(dialog(), '.reason-warning')).toContain('A hold cannot be released');
      await reason.open();
      await reason.clickOptions({ text: /^Superseded/ });
      await flush(h);
      expect(dialog()?.querySelector('.reason-warning')).toBeNull();
    });

    it('refuses a note longer than the server keeps, counted in bytes', async () => {
      const h = await open('c5');
      await openDialog(h);
      // 131 characters of two bytes each: under 260 characters, over 260 bytes
      note('é'.repeat(131));
      await confirm(h);
      expect(api.ca.revokeCertificate).not.toHaveBeenCalled();
      expect(text(dialog(), 'mat-error')).toContain('At most 260 bytes');
      note('é'.repeat(130));
      await confirm(h);
      expect(api.ca.revokeCertificate).toHaveBeenCalledTimes(1);
      expect(dialog()).toBeNull();
    });

    it('keeps the refusal of the server in the dialog, and checks the status after it', async () => {
      const h = await open('c5');
      const el = page(h);
      await openDialog(h);
      // revoked by someone else since the page was read
      const [c5] = api.ca.certificates;
      api.ca.certificates = api.ca.certificates.map((c) =>
        c === c5 ? { ...c5, Status: CertificateStatus_Enum.Revoked } : c,
      );
      api.ca.revocations.set('c5', {
        RevokedAt: '2026-12-18T10:00:00Z',
        Reason: ReasonCode_Enum.Superseded,
      });
      await confirm(h);
      expect(text(dialog(), '.request-error')).toContain('The certificate was not revoked');
      expect(text(dialog(), '.request-error')).toContain('certificate is already revoked');
      expect(text(el, 'app-status-chip')).toBe('Active');
      click(dialog(), '[mat-dialog-close]');
      await flush(h);
      await flush(h);
      expect(dialog()).toBeNull();
      expect(text(el, 'app-status-chip')).toBe('Revoked');
      expect(facts(el, '.record-facts')['Reason']).toBe('Superseded');
      expect(el.querySelector('.revoke-button')).toBeNull();
    });

    it('revokes nothing when the dialog is cancelled', async () => {
      const h = await open('c5');
      const el = page(h);
      await openDialog(h);
      click(dialog(), '[mat-dialog-close]');
      await flush(h);
      await flush(h);
      expect(dialog()).toBeNull();
      expect(api.ca.revokeCertificate).not.toHaveBeenCalled();
      expect(text(el, 'app-status-chip')).toBe('Active');
      expect(el.querySelector('.revoke-button')).not.toBeNull();
    });

    it('is not offered for a revoked certificate', async () => {
      expect(page(await open('c3')).querySelector('.revoke-button')).toBeNull();
    });

    it('is offered for an expired certificate: the server does not refuse it', async () => {
      const el = page(await open('c1'));
      expect(text(el, 'app-status-chip')).toBe('Expired');
      expect(el.querySelector('.revoke-button')).not.toBeNull();
    });

    it('lets a Security member revoke, who may change nothing else of the certificate', async () => {
      api.auth.scope = callerScope(Role_Enum.Security, SECURITY_METHODS);
      signIn(api.user, 'org1', 'Security');
      const h = await open('c5');
      const el = page(h);
      // the label and the metadata are for who may call UpdateCertificateLabel
      expect(el.querySelector('.edit-button')).toBeNull();
      expect(el.querySelector('.revoke-button')).not.toBeNull();
      await openDialog(h);
      await confirm(h);
      expect(api.ca.revokeCertificate).toHaveBeenCalledWith({
        ID: 'c5',
        Reason: ReasonCode_Enum.Unspecified,
        ReasonText: '',
        ProjectID: '',
      });
      expect(text(el, 'app-status-chip')).toBe('Revoked');
    });

    it('is not offered to a Viewer', async () => {
      api.auth.scope = callerScope(Role_Enum.Viewer, VIEWER_METHODS);
      signIn(api.user, 'org1', 'Viewer');
      expect(page(await open('c5')).querySelector('.revoke-button')).toBeNull();
    });
  });

  it('offers the certificate, its chain and both in one file', async () => {
    const original = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
    let bundle: Blob | undefined;
    URL.createObjectURL = (blob) => {
      bundle = blob as Blob;
      return 'blob:certificate';
    };
    URL.revokeObjectURL = () => undefined;
    const names: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      names.push(this.download);
    });
    try {
      const el = page(await open('c5'));
      expect(el.querySelector('.certificate-pem pre')?.textContent).toBe(X509_RSA_LEAF_PEM);
      expect(el.querySelector('.chain-pem pre')?.textContent).toBe(X509_CA_PEM);
      click(el, '.certificate-pem button:last-of-type');
      click(el, '.chain-pem button:last-of-type');
      click(el, '.bundle-button');
      expect(names).toEqual([
        'web-frontend.pem',
        'web-frontend.chain.pem',
        'web-frontend.bundle.pem',
      ]);
      expect(await bundle?.text()).toBe(`${X509_RSA_LEAF_PEM}\n${X509_CA_PEM}\n`);
    } finally {
      URL.createObjectURL = original.create;
      URL.revokeObjectURL = original.revoke;
      vi.restoreAllMocks();
    }
  });

  it('says that there is no such certificate', async () => {
    const h = await open('nope');
    const el = page(h);
    expect(text(el, 'app-empty-state')).toContain('No such certificate');
    click(el, 'app-empty-state a');
    await flush(h);
    expect(url()).toBe('/certificates');
  });

  it('shows the unavailable state and retries', async () => {
    api.ca.getCertificate.mockRejectedValueOnce(
      new CaUnavailableError(new RpcError('CA is not available', 'UNAVAILABLE')),
    );
    const h = await open('c5');
    const el = page(h);
    expect(el.querySelector('app-ca-unavailable')).not.toBeNull();
    click(el, 'app-ca-unavailable .retry-button');
    await flush(h);
    expect(text(el, 'h1')).toBe('web-frontend');
  });

  it('is opened from a row of the list', async () => {
    const h = await RouterTestingHarness.create('/certificates');
    await flush(h);
    click(page(h), 'tbody tr');
    await flush(h);
    expect(url()).toBe('/certificates/c5');
    expect(text(page(h), 'h1')).toBe('web-frontend');
  });
});
