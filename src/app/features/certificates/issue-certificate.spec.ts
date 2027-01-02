import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatSelectHarness } from '@angular/material/select/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { RpcError } from '@protobuf-ts/runtime-rpc';
import { Role_Enum } from 'src/services/trustyca/protogen/orgs';
import { IssuerStatus_Enum } from 'src/services/trustyca/protogen/pkix';
import { routes } from '../../app.routes';
import {
  CERT_PEM,
  CSR_PEM,
  LEAF_PEM,
  REQUEST_SHA256,
  callerScope,
  clearStorage,
  createTestApi,
  issuer,
  profile,
  signIn,
  TestApi,
} from '../../testing/test-api';

describe('Issue certificate', () => {
  let api: TestApi;

  beforeEach(() => {
    clearStorage();
    api = createTestApi();
    TestBed.configureTestingModule({ providers: [provideRouter(routes), ...api.providers] });
    signIn(api.user);
    // an org with two server profiles of its issuer, a CA profile, and a profile of a project
    api.ca.issuers = [issuer()];
    api.ca.profiles = [
      profile(),
      profile({ ID: 'pf2', Label: 'client', Description: 'TLS client certificate' }),
      profile({ ID: 'pf3', Label: 'tenant_ca', CAConstraint: { IsCA: true, MaxPathLen: 0 } }),
      profile({ ID: 'pf4', Label: 'pay-server', ProjectID: 'p1', Description: 'Payments TLS' }),
    ];
  });

  afterEach(() => clearStorage());

  /** Lets the fakes answer and renders the page */
  const flush = async (harness: RouterTestingHarness) => {
    await harness.fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve));
    harness.detectChanges();
    TestBed.inject(ApplicationRef).tick();
  };
  const open = async (path = '/certificates/issue') => {
    const harness = await RouterTestingHarness.create(path);
    await flush(harness);
    await flush(harness);
    return harness;
  };
  const page = (harness: RouterTestingHarness) => harness.fixture.nativeElement as HTMLElement;
  const texts = (root: ParentNode | null | undefined, selector: string) =>
    Array.from(root?.querySelectorAll(selector) ?? []).map((e) =>
      e.textContent?.replace(/\s+/g, ' ').trim(),
    );
  const setValue = (input: Element | null | undefined, value: string) => {
    if (input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement) {
      input.value = value;
      input.dispatchEvent(new Event('input'));
    }
  };
  const select = (h: RouterTestingHarness, selector: string) =>
    TestbedHarnessEnvironment.loader(h.fixture).getHarness(MatSelectHarness.with({ selector }));
  const choose = async (h: RouterTestingHarness, selector: string, text: string | RegExp) => {
    await (await select(h, selector)).clickOptions({ text });
    await flush(h);
  };
  const options = async (h: RouterTestingHarness, selector: string) => {
    const list = await select(h, selector);
    await list.open();
    const found = await Promise.all(
      (await list.getOptions()).map(async (o) => [await o.getText(), await o.isDisabled()]),
    );
    await list.close();
    return found;
  };
  const submit = async (h: RouterTestingHarness) => {
    page(h).querySelector('form')?.dispatchEvent(new Event('submit'));
    await flush(h);
    await flush(h);
  };
  const request = () => api.ca.signCertificate.mock.lastCall?.[0];

  it('offers the profiles the project resolves, and signs a pasted request with the chosen one', async () => {
    const h = await open();
    const el = page(h);
    expect(el.querySelector('h1')?.textContent).toBe('Issue certificate');
    expect(await (await select(h, '.project-select')).getValueText()).toBe('Organization');
    // the CA profile is not offered, nor the profile of a project
    expect(await options(h, '.profile-select')).toEqual([
      ['clientTLS client certificate', false],
      ['serverTLS server certificate', false],
    ]);
    // nothing is sent without a profile and a request
    await submit(h);
    expect(api.ca.signCertificate).not.toHaveBeenCalled();
    expect(el.textContent).toContain('Choose the profile.');
    expect(el.textContent).toContain('Certificate request is required.');

    await choose(h, '.profile-select', /^server/);
    expect(el.querySelector('.profile-facts')?.textContent).toContain('Valid for 2160h');
    expect(el.querySelector('.profile-facts')?.textContent).toContain('signing, server auth');
    expect(el.querySelector('.signer-line')?.textContent?.replace(/\s+/g, ' ')).toContain(
      'Signed by issuing, CN=Acme Issuing CA, O=Acme',
    );
    expect(el.querySelector('.issuer-select')).toBeNull();
    setValue(el.querySelector('.request-input textarea'), CSR_PEM);
    await flush(h);
    await flush(h);
    expect(el.querySelector('.request-digest code')?.textContent?.replace(/\s/g, '')).toBe(
      REQUEST_SHA256,
    );
    await submit(h);

    expect(api.ca.signCertificate).toHaveBeenCalledTimes(1);
    expect(request()).toMatchObject({
      ProjectID: '',
      Profile: 'server',
      IssuerLabel: '',
      SAN: [],
      NotAfter: '',
      Label: '',
      Metadata: {},
    });
    expect(request()?.Subject).toBeUndefined();
    expect(new TextDecoder().decode(request()?.Request)).toBe(CSR_PEM);

    // the certificate in place of the form
    expect(el.querySelector('form')).toBeNull();
    expect(el.querySelector('#issued-title')?.textContent).toBe('Certificate issued');
    const facts = texts(el, '.issued-panel .kv-list dd');
    expect(facts).toContain('CN=server.acme.test, O=Acme');
    expect(facts).toContain('CN=Acme Issuing CA, O=Acme');
    expect(facts).toContain('server');
    expect(facts).toContain('Organization');
    expect(facts).toContain('77001');
    expect(el.querySelector('.issued-certificate pre')?.textContent).toBe(LEAF_PEM);
    expect(el.querySelector('.issued-chain pre')?.textContent).toBe(CERT_PEM);
  });

  it('offers the days that the shortest validity of the profile allows', async () => {
    api.ca.profiles = [
      profile({ MinExpiry: '720h' }),
      profile({ ID: 'pf2', Label: 'client', Description: 'TLS client certificate' }),
    ];
    const h = await open();
    const el = page(h);
    const utcDay = (days: number) =>
      new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
    const first = () => el.querySelector<HTMLInputElement>('.not-after')?.min ?? '';
    await choose(h, '.profile-select', /^server/);
    expect(el.querySelector('.profile-facts')?.textContent).toContain('at least 720h');
    expect(first() >= utcDay(29)).toBe(true);
    setValue(el.querySelector('.request-input textarea'), CSR_PEM);
    setValue(el.querySelector('.not-after'), utcDay(10));
    await flush(h);
    await submit(h);
    expect(api.ca.signCertificate).not.toHaveBeenCalled();
    expect(el.textContent).toContain(`The profile asks for at least until ${first()}.`);

    // the other profile has no minimum: the same day is fine
    await choose(h, '.profile-select', /^client/);
    expect(first()).toBe(utcDay(0));
    await submit(h);
    expect(request()).toMatchObject({ Profile: 'client', NotAfter: `${utcDay(10)}T23:59:59Z` });
  });

  it('offers the days from the time the profile is chosen', async () => {
    // two profiles: the only one would be chosen as the page opens
    const day = { Expiry: '24h', Backdate: '30m' };
    api.ca.profiles = [profile(day), profile({ ...day, ID: '9999', Label: 'other' })];
    const now = vi.spyOn(Date, 'now');
    try {
      now.mockReturnValue(Date.parse('2026-12-18T00:28:00Z'));
      const h = await open();
      now.mockReturnValue(Date.parse('2026-12-18T00:31:00Z'));
      await choose(h, '.profile-select', /^server/);
      const input = page(h).querySelector<HTMLInputElement>('.not-after');
      expect([input?.min, input?.max]).toEqual(['2026-12-18', '2026-12-18']);
      // and again as the person comes to the field
      now.mockReturnValue(Date.parse('2026-12-19T00:31:00Z'));
      input?.dispatchEvent(new Event('focus'));
      await flush(h);
      expect([input?.min, input?.max]).toEqual(['2026-12-19', '2026-12-19']);
    } finally {
      now.mockRestore();
    }
  });

  it('checks the day again when the form is sent', async () => {
    api.ca.profiles = [profile({ MinExpiry: '12h', Backdate: '30m' })];
    const now = vi.spyOn(Date, 'now');
    try {
      now.mockReturnValue(Date.parse('2026-12-18T12:28:00Z'));
      const h = await open();
      const el = page(h);
      await choose(h, '.profile-select', /^server/);
      setValue(el.querySelector('.request-input textarea'), CSR_PEM);
      setValue(el.querySelector('.not-after'), '2026-12-18');
      await flush(h);
      // the page stays open until 12 hours do not end today any more
      now.mockReturnValue(Date.parse('2026-12-18T12:31:00Z'));
      await submit(h);
      expect(api.ca.signCertificate).not.toHaveBeenCalled();
      expect(el.textContent).toContain('The profile asks for at least until 2026-12-19.');
      // and the picker offers the day it asks for
      expect(el.querySelector<HTMLInputElement>('.not-after')?.min).toBe('2026-12-19');
    } finally {
      now.mockRestore();
    }
  });

  it('sends the names, the subject, the validity, the label and the metadata that were added', async () => {
    const h = await open();
    const el = page(h);
    await choose(h, '.profile-select', /^server/);
    setValue(el.querySelector('.request-input textarea'), CSR_PEM);
    setValue(el.querySelector('.san-input'), 'www.acme.test, 10.0.0.7');
    setValue(el.querySelector('.common-name'), 'www.acme.test');
    setValue(el.querySelector('.country'), 'USA');
    setValue(el.querySelector('.certificate-label'), 'web front');
    setValue(el.querySelector('.metadata-input'), 'owner');
    // a day past what the profile gives (90 days), a country of three letters, a line without a value
    setValue(el.querySelector('.not-after'), '2031-01-01');
    await flush(h);
    await submit(h);
    expect(api.ca.signCertificate).not.toHaveBeenCalled();
    expect(el.textContent).toContain('The profile gives at most until');
    expect(el.textContent).toContain('Two letters, as in US.');
    expect(el.textContent).toContain('"owner" is not key=value');

    const soon = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
    setValue(el.querySelector('.not-after'), soon);
    setValue(el.querySelector('.country'), 'US');
    setValue(el.querySelector('.metadata-input'), 'owner=web-team\nticket=OPS-7');
    await flush(h);
    await submit(h);
    expect(request()).toMatchObject({
      Profile: 'server',
      SAN: ['www.acme.test', '10.0.0.7'],
      Subject: { CommonName: 'www.acme.test', Names: [{ Country: 'US' }] },
      NotAfter: `${soon}T23:59:59Z`,
      Label: 'web front',
      Metadata: { owner: 'web-team', ticket: 'OPS-7' },
    });
    expect(texts(el, '.issued-panel .kv-list dd')).toContain('web front');
  });

  it('takes the profiles and the issuers of a project first, and the issuer of a profile of any issuer', async () => {
    api.ca.issuers = [
      issuer({ Config: { AllowedProfiles: ['device'] } }),
      issuer({
        ID: 'i5',
        ProjectID: 'p1',
        Label: 'pay-issuing',
        Subject: 'CN=Payments Issuing CA, O=Acme',
        Config: { AllowedProfiles: ['device'] },
      }),
      issuer({ ID: 'i6', Label: 'legacy', Status: IssuerStatus_Enum.Archived }),
    ];
    api.ca.profiles = [
      profile({ ID: 'pf5', Label: 'device', IssuerLabel: '*', Description: 'Device identity' }),
      profile({ ID: 'pf6', Label: 'old-server', IssuerLabel: 'legacy' }),
      profile({ ID: 'pf4', Label: 'pay-server', ProjectID: 'p1', IssuerLabel: 'pay-issuing' }),
    ];
    const h = await open();
    const el = page(h);
    // a profile whose issuer does not sign is shown, with the reason, and cannot be chosen
    expect(await options(h, '.profile-select')).toEqual([
      ['deviceDevice identity', false],
      ['old-serverIts issuer legacy is not active', true],
    ]);
    // the only usable profile is chosen, and its only signer
    expect(await (await select(h, '.profile-select')).getValueText()).toContain('device');
    expect(await (await select(h, '.issuer-select')).getValueText()).toContain('issuing');

    await choose(h, '.project-select', 'Payments (p1)');
    expect((await options(h, '.profile-select')).map(([text]) => text)).toEqual([
      'deviceDevice identity',
      'old-serverIts issuer legacy is not active',
      'pay-serverTLS server certificate',
    ]);
    // in the project two issuers allow the profile: the person chooses
    expect((await options(h, '.issuer-select')).map(([text]) => text)).toEqual([
      'issuingCN=Acme Issuing CA, O=Acme',
      'pay-issuingCN=Payments Issuing CA, O=Acme',
    ]);
    await choose(h, '.issuer-select', /^pay-issuing/);
    setValue(el.querySelector('.request-input textarea'), CSR_PEM);
    await flush(h);
    await submit(h);
    expect(request()).toMatchObject({
      ProjectID: 'p1',
      Profile: 'device',
      IssuerLabel: 'pay-issuing',
    });
    expect(texts(el, '.issued-panel .kv-list dd')).toContain('Payments (p1)');
    expect(texts(el, '.issued-panel .kv-list dd')).toContain('CN=Payments Issuing CA, O=Acme');
  });

  it('opens with the project, the profile and the issuer of a link, and reads a request in DER', async () => {
    api.ca.issuers = [
      issuer({ Config: { AllowedProfiles: ['device'] } }),
      issuer({ ID: 'i5', Label: 'devices', Config: { AllowedProfiles: ['device'] } }),
    ];
    api.ca.profiles = [
      profile(),
      profile({ ID: 'pf5', Label: 'device', IssuerLabel: '*', ProjectID: 'p1' }),
    ];
    const h = await open('/certificates/issue?project=p1&profile=device&issuer=devices');
    const el = page(h);
    expect(await (await select(h, '.project-select')).getValueText()).toBe('Payments (p1)');
    expect(await (await select(h, '.profile-select')).getValueText()).toContain('device');
    expect(await (await select(h, '.issuer-select')).getValueText()).toContain('devices');

    // a file in DER becomes the PEM the server takes
    const der = Uint8Array.from(atob('MIIBszCCAVoCCQDqRequest'), (c) => c.charCodeAt(0));
    const file = new File([der], 'server.csr');
    const input = el.querySelector<HTMLInputElement>('.request-input .file-input');
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    input?.dispatchEvent(new Event('change'));
    await flush(h);
    await flush(h);
    expect(el.querySelector<HTMLTextAreaElement>('.request-input textarea')?.value).toContain(
      '-----BEGIN CERTIFICATE REQUEST-----',
    );
    await submit(h);
    expect(request()).toMatchObject({ ProjectID: 'p1', Profile: 'device', IssuerLabel: 'devices' });
    expect(new TextDecoder().decode(request()?.Request)).toContain(
      '-----BEGIN CERTIFICATE REQUEST-----\nMIIBszCCAVoCCQDqRequ',
    );
  });

  it('keeps the refusal of the server with the form, then issues another with the same profile', async () => {
    const original = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
    URL.createObjectURL = () => 'blob:issued';
    URL.revokeObjectURL = () => undefined;
    const names: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      names.push(this.download);
    });
    try {
      api.ca.signCertificate.mockRejectedValueOnce(
        new RpcError(
          'failed to sign certificate: DNS Name does not match allowed list: www.evil.test',
          'INVALID_ARGUMENT',
        ),
      );
      const h = await open();
      const el = page(h);
      await choose(h, '.profile-select', /^client/);
      setValue(el.querySelector('.request-input textarea'), CSR_PEM);
      setValue(el.querySelector('.certificate-label'), 'Laptop 7');
      await flush(h);
      await submit(h);
      expect(el.querySelector('app-request-error')?.textContent).toContain(
        'DNS Name does not match allowed list: www.evil.test',
      );
      expect(el.querySelector('.issued-panel')).toBeNull();
      // the form is as it was: sending it again issues the certificate
      await submit(h);
      expect(api.ca.signCertificate).toHaveBeenCalledTimes(2);
      expect(el.querySelector('.issued-panel')).not.toBeNull();

      el.querySelector<HTMLButtonElement>('.bundle-button')?.click();
      el.querySelector<HTMLButtonElement>('.issued-certificate button:last-of-type')?.click();
      expect(names).toEqual(['laptop-7.bundle.pem', 'laptop-7.pem']);

      el.querySelector<HTMLButtonElement>('.another-button')?.click();
      await flush(h);
      expect(el.querySelector('.issued-panel')).toBeNull();
      expect(await (await select(h, '.profile-select')).getValueText()).toContain('client');
      expect(el.querySelector<HTMLTextAreaElement>('.request-input textarea')?.value).toBe('');
      expect(el.querySelector<HTMLInputElement>('.certificate-label')?.value).toBe('');
      expect(el.querySelector('app-request-error')?.textContent?.trim()).toBe('');
    } finally {
      URL.createObjectURL = original.create;
      URL.revokeObjectURL = original.revoke;
    }
  });

  it('says so when no profile of the scope issues certificates', async () => {
    api.ca.profiles = [
      profile({ ID: 'pf3', Label: 'tenant_ca', CAConstraint: { IsCA: true, MaxPathLen: 0 } }),
    ];
    const h = await open();
    expect(await options(h, '.profile-select')).toEqual([
      ['No profile to issue with here: copy one from the catalog', true],
    ]);
  });

  it('is reached from the Certificates page by who may issue', async () => {
    const h = await open('/certificates');
    const link = page(h).querySelector<HTMLAnchorElement>('.issue-link');
    expect(link?.textContent).toContain('Issue certificate');
    expect(link?.getAttribute('href')).toBe('/certificates/issue');
  });

  it('does not ask the server for anything without the right to issue', async () => {
    api.auth.scope = callerScope(Role_Enum.Viewer, ['/pb.Orgs/GetOrg', '/pb.CA/ListCertificates']);
    signIn(api.user, 'org1', 'Viewer');
    api.ca.listProfiles.mockClear();
    const h = await open();
    expect(page(h).querySelector('.not-allowed')?.textContent).toContain(
      'Your role does not issue certificates.',
    );
    expect(page(h).querySelector('form')).toBeNull();
    expect(api.ca.listProfiles).not.toHaveBeenCalled();
    // nor does the Certificates page offer the way here
    await h.navigateByUrl('/certificates');
    await flush(h);
    expect(page(h).querySelector('h1')?.textContent).toBe('Certificates');
    expect(page(h).querySelector('.issue-link')).toBeNull();
  });
});
