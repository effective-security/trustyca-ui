import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { RpcError } from '@protobuf-ts/runtime-rpc';
import { Role_Enum } from 'src/services/trustyca/protogen/orgs';
import { CertProfile } from 'src/services/trustyca/protogen/pkix';
import { CaUnavailableError } from 'src/services/trustyca/rpc/errors';
import { routes } from '../../app.routes';
import { TenantStore } from '../../core/tenant/tenant.store';
import {
  callerScope,
  clearStorage,
  createTestApi,
  profile,
  signIn,
  template,
  TestApi,
  VIEWER_METHODS,
} from '../../testing/test-api';
import { adoptedByTemplate, buildAdoptRequest, templateKind } from './profile-catalog.model';

describe('profile catalog model', () => {
  it('names what a template is for', () => {
    expect(templateKind(CertProfile.create())).toBe('End entity');
    expect(templateKind(CertProfile.create({ CAConstraint: { IsCA: false, MaxPathLen: 3 } }))).toBe(
      'End entity',
    );
    expect(templateKind(CertProfile.create({ CAConstraint: { IsCA: true, MaxPathLen: 0 } }))).toBe(
      'CA, path length 0',
    );
    expect(templateKind(CertProfile.create({ CAConstraint: { IsCA: true, MaxPathLen: -1 } }))).toBe(
      'CA',
    );
  });

  it('groups the profiles of the organization by the template they were copied from', () => {
    const a = profile({ ID: 'a', Template: 'server' });
    const b = profile({ ID: 'b', Label: 'server-eu', ProjectID: 'p1', Template: 'server' });
    const c = profile({ ID: 'c', Label: 'own' });
    const byTemplate = adoptedByTemplate([a, b, c]);
    expect([...byTemplate.keys()]).toEqual(['server']);
    expect(byTemplate.get('server')).toEqual([a, b]);
  });

  it('sends only what differs from the template', () => {
    const t = template('issuing_ca');
    expect(
      buildAdoptRequest(t, {
        projectId: 'p1',
        label: ' issuing_ca ',
        issuerLabel: ' l1 ',
        description: '  ',
        expiry: '',
      }),
    ).toEqual({
      ProjectID: 'p1',
      Template: 'issuing_ca',
      Profile: { Label: '', IssuerLabel: 'l1', Description: '', Expiry: '' },
    });
    expect(
      buildAdoptRequest(t, {
        projectId: '',
        label: 'issuing_ca_eu',
        issuerLabel: '*',
        description: 'Issuing CA of the EU tier',
        expiry: ' 26280h ',
      }),
    ).toEqual({
      ProjectID: '',
      Template: 'issuing_ca',
      Profile: {
        Label: 'issuing_ca_eu',
        IssuerLabel: '*',
        Description: 'Issuing CA of the EU tier',
        Expiry: '26280h',
      },
    });
  });
});

describe('Profile catalog', () => {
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
    Array.from(root?.querySelectorAll(selector) ?? []).map((e) =>
      e.textContent?.replace(/\s+/g, ' ').trim(),
    );
  const click = (root: ParentNode | null | undefined, selector: string) =>
    root?.querySelector<HTMLElement>(selector)?.click();
  const setValue = (input: Element | null | undefined, value: string) => {
    if (input instanceof HTMLInputElement) {
      input.value = value;
      input.dispatchEvent(new Event('input'));
    }
  };
  const submit = (form: Element | null | undefined) => form?.dispatchEvent(new Event('submit'));
  const dialog = () => document.querySelector('app-adopt-profile-dialog');

  it('opens from the profiles and lists the templates with what they are for', async () => {
    api.ca.profiles = [
      ...api.ca.profiles,
      profile({ ID: 'pf8', Label: 'server-eu', ProjectID: 'p1', Template: 'server' }),
    ];
    const h = await open('/profiles');
    const el = page(h);
    click(el, '.catalog-link');
    await flush(h);
    expect(url()).toBe('/profiles/catalog');
    expect(el.querySelector('h1')?.textContent).toBe('Profile catalog');
    expect(api.ca.getProfileTemplates).toHaveBeenCalledTimes(1);
    expect(texts(el, '.template-name')).toEqual(['issuing_ca', 'server', 'ocsp']);
    expect(texts(el, '.template-description')).toEqual([
      'Issuing CA under an intermediate',
      'TLS server certificate',
      'Delegated OCSP responder',
    ]);
    const rows = Array.from(el.querySelectorAll('.template-row'));
    expect(texts(rows[0], '.template-facts li')).toEqual([
      'CA, path length 0',
      'Valid 43800h',
      'cert sign, crl sign',
    ]);
    expect(texts(rows[1], '.template-facts li')).toEqual([
      'End entity',
      'Valid 2160h',
      'signing, server auth',
    ]);
    // the copies the organization already has, each in its scope
    expect(texts(el, '.template-adopted')).toEqual(['Copied as server-eu (Payments (p1))']);
    expect(rows[1].querySelector('.template-adopted a')?.getAttribute('href')).toBe(
      '/profiles/pf8',
    );
    expect(el.querySelectorAll('.adopt-button').length).toBe(3);
  });

  it('copies a template into the organization and opens the copy', async () => {
    const h = await open('/profiles/catalog');
    const el = page(h);
    click(el, '.adopt-button');
    await flush(h);
    expect(dialog()?.textContent).toContain('Copy issuing_ca');
    expect(dialog()?.textContent).toContain('Issuing CA under an intermediate (CA, path length 0)');
    expect(dialog()?.querySelector<HTMLInputElement>('.label-input')?.value).toBe('issuing_ca');
    // the template names no issuer: the copy must
    submit(dialog()?.querySelector('form'));
    await flush(h);
    expect(texts(dialog(), 'mat-error')).toEqual(['An issuer label, or *, is required.']);
    expect(api.ca.registerProfile).not.toHaveBeenCalled();
    // the issuers of the scope, not an upstream CA and not a destroyed one
    expect(
      Array.from(dialog()?.querySelectorAll('datalist option') ?? []).map((o) =>
        o.getAttribute('value'),
      ),
    ).toEqual(['*', 'external', 'issuing', 'legacy']);

    setValue(dialog()?.querySelector('.issuer-input'), 'issuing');
    setValue(dialog()?.querySelector('.expiry-input'), 'five years');
    submit(dialog()?.querySelector('form'));
    await flush(h);
    expect(texts(dialog(), 'mat-error')).toEqual(['A duration such as 2160h or 1h30m.']);
    setValue(dialog()?.querySelector('.expiry-input'), '');
    submit(dialog()?.querySelector('form'));
    await flush(h);
    expect(api.ca.registerProfile).toHaveBeenCalledWith({
      ProjectID: '',
      Template: 'issuing_ca',
      Profile: { Label: '', IssuerLabel: 'issuing', Description: '', Expiry: '' },
    });
    expect(dialog()).toBeNull();
    const saved = api.ca.profiles.find((p) => p.Template === 'issuing_ca');
    expect(saved).toMatchObject({
      Label: 'issuing_ca',
      IssuerLabel: 'issuing',
      Expiry: '43800h',
      CAConstraint: { IsCA: true, MaxPathLen: 0 },
    });
    expect(url()).toBe(`/profiles/${saved?.ID}`);
    expect(el.querySelector('h1')?.textContent).toBe('issuing_ca');
    // the page of the copy names its template
    const keys = texts(el, '.kv-list dt');
    expect(texts(el, '.kv-list dd')[keys.indexOf('Template')]).toBe('issuing_ca');
  });

  it('copies under another label with its own validity, and keeps a refusal in the dialog', async () => {
    api.ca.registerProfile.mockRejectedValueOnce(
      new RpcError('failed to register profile: invalid expiry', 'INVALID_ARGUMENT'),
    );
    const h = await open('/profiles/catalog');
    const el = page(h);
    click(el.querySelectorAll('.template-row')[1], '.adopt-button');
    await flush(h);
    expect(dialog()?.textContent).toContain('Copy server');
    setValue(dialog()?.querySelector('.label-input'), 'server eu');
    submit(dialog()?.querySelector('form'));
    await flush(h);
    expect(texts(dialog(), 'mat-error')).toContain('A label has no spaces.');
    setValue(dialog()?.querySelector('.label-input'), 'server-eu');
    setValue(dialog()?.querySelector('.issuer-input'), '*');
    setValue(dialog()?.querySelector('.description-input'), 'Servers of the EU region');
    setValue(dialog()?.querySelector('.expiry-input'), '720h');
    submit(dialog()?.querySelector('form'));
    await flush(h);
    expect(api.ca.registerProfile).toHaveBeenCalledWith({
      ProjectID: '',
      Template: 'server',
      Profile: {
        Label: 'server-eu',
        IssuerLabel: '*',
        Description: 'Servers of the EU region',
        Expiry: '720h',
      },
    });
    expect(dialog()?.querySelector('app-request-error')?.textContent).toContain('invalid expiry');
    expect(url()).toBe('/profiles/catalog');

    submit(dialog()?.querySelector('form'));
    await flush(h);
    const saved = api.ca.profiles.find((p) => p.Label === 'server-eu');
    expect(saved).toMatchObject({ Template: 'server', Expiry: '720h', IssuerLabel: '*' });
    expect(url()).toBe(`/profiles/${saved?.ID}`);
  });

  it('asks before a copy replaces the profile that has the label in the scope', async () => {
    // the org has a profile `server` of its own making
    api.ca.profiles = api.ca.profiles.map((p) =>
      p.ID === 'pf1' ? profile({ Description: 'Tuned by hand', Expiry: '24h' }) : p,
    );
    const h = await open('/profiles/catalog');
    const el = page(h);
    const confirmDialog = () => document.querySelector('app-confirm-dialog');
    click(el.querySelectorAll('.template-row')[1], '.adopt-button');
    await flush(h);
    setValue(dialog()?.querySelector('.issuer-input'), 'issuing');
    submit(dialog()?.querySelector('form'));
    await flush(h);
    expect(api.ca.getProfile).toHaveBeenCalledWith({ ProjectID: '', Label: 'server' });
    expect(confirmDialog()?.querySelector('h2')?.textContent).toBe('Replace the profile server?');
    expect(confirmDialog()?.textContent).toContain('already exists in this scope');
    // declined: nothing is registered and the dialog stays for another label
    click(confirmDialog(), 'mat-dialog-actions button:first-child');
    await flush(h);
    expect(api.ca.registerProfile).not.toHaveBeenCalled();
    expect(api.ca.profiles.find((p) => p.ID === 'pf1')).toMatchObject({ Expiry: '24h' });
    expect(dialog()).not.toBeNull();

    // another label that is taken asks as well
    setValue(dialog()?.querySelector('.label-input'), 'client');
    submit(dialog()?.querySelector('form'));
    await flush(h);
    expect(confirmDialog()?.querySelector('h2')?.textContent).toBe('Replace the profile client?');
    click(confirmDialog(), 'mat-dialog-actions button:first-child');
    await flush(h);

    // agreed: the copy replaces it
    setValue(dialog()?.querySelector('.label-input'), 'server');
    submit(dialog()?.querySelector('form'));
    await flush(h);
    click(confirmDialog(), '.confirm-button');
    await flush(h);
    expect(api.ca.registerProfile).toHaveBeenCalledTimes(1);
    expect(api.ca.profiles.find((p) => p.ID === 'pf1')).toMatchObject({
      Template: 'server',
      Description: 'TLS server certificate',
      Expiry: '2160h',
    });
    expect(url()).toBe('/profiles/pf1');
  });

  it('does not ask when the label is taken in another scope only', async () => {
    const h = await open('/profiles/catalog');
    const el = page(h);
    TestBed.inject(TenantStore).selectProject('p1');
    await flush(h);
    click(el.querySelectorAll('.template-row')[1], '.adopt-button');
    await flush(h);
    setValue(dialog()?.querySelector('.issuer-input'), 'issuing');
    submit(dialog()?.querySelector('form'));
    await flush(h);
    // `server` is a profile of the org: the project gets one of its own
    expect(api.ca.getProfile).toHaveBeenCalledWith({ ProjectID: 'p1', Label: 'server' });
    expect(document.querySelector('app-confirm-dialog')).toBeNull();
    expect(api.ca.registerProfile).toHaveBeenCalledTimes(1);
    expect(api.ca.profiles.filter((p) => p.Label === 'server').map((p) => p.ProjectID)).toEqual([
      '',
      'p1',
    ]);
  });

  it('keeps a failed lookup of the label in the dialog and registers nothing', async () => {
    api.ca.getProfile.mockRejectedValueOnce(new RpcError('database is down', 'INTERNAL'));
    const h = await open('/profiles/catalog');
    const el = page(h);
    click(el, '.adopt-button');
    await flush(h);
    setValue(dialog()?.querySelector('.issuer-input'), 'issuing');
    submit(dialog()?.querySelector('form'));
    await flush(h);
    expect(dialog()?.querySelector('app-request-error')?.textContent).toContain(
      'Could not copy the template',
    );
    expect(api.ca.registerProfile).not.toHaveBeenCalled();
  });

  it('copies into the selected project', async () => {
    const h = await open('/profiles/catalog');
    const el = page(h);
    TestBed.inject(TenantStore).selectProject('p1');
    await flush(h);
    click(el, '.adopt-button');
    await flush(h);
    expect(dialog()?.querySelector('.scope-select')?.textContent).toContain('Payments (p1)');
    // the issuers of the project and the org-wide ones
    expect(
      Array.from(dialog()?.querySelectorAll('datalist option') ?? []).map((o) =>
        o.getAttribute('value'),
      ),
    ).toEqual(['*', 'external', 'issuing', 'legacy', 'payments-root']);
    setValue(dialog()?.querySelector('.issuer-input'), 'payments-root');
    submit(dialog()?.querySelector('form'));
    await flush(h);
    expect(api.ca.registerProfile).toHaveBeenCalledWith(
      expect.objectContaining({
        ProjectID: 'p1',
        Template: 'issuing_ca',
        Profile: expect.objectContaining({ IssuerLabel: 'payments-root' }),
      }),
    );
  });

  it('shows a Viewer the catalog without the copy', async () => {
    api.auth.scope = callerScope(Role_Enum.Viewer, VIEWER_METHODS);
    const h = await open('/profiles/catalog');
    const el = page(h);
    expect(texts(el, '.template-name')).toEqual(['issuing_ca', 'server', 'ocsp']);
    expect(el.querySelector('.adopt-button')).toBeNull();
  });

  it('says when the deployment has no catalog, and when the CA does not answer', async () => {
    api.ca.templates = [];
    const h = await open('/profiles/catalog');
    const el = page(h);
    expect(el.querySelector('app-empty-state h3')?.textContent).toBe(
      'This deployment has no profile catalog',
    );
    expect(el.querySelector('app-empty-state a')?.getAttribute('href')).toBe('/profiles/register');

    api.ca.getProfileTemplates.mockRejectedValueOnce(
      new CaUnavailableError(new RpcError('CA is not available', 'UNAVAILABLE')),
    );
    await h.navigateByUrl('/profiles');
    await h.navigateByUrl('/profiles/catalog');
    await flush(h);
    expect(el.querySelector('app-ca-unavailable')).not.toBeNull();
    api.ca.templates = [template('server', { IssuerLabel: '*' })];
    click(el, 'app-ca-unavailable button');
    await flush(h);
    expect(texts(el, '.template-name')).toEqual(['server']);
    expect(texts(el, '.template-facts li')).toContain('Any allowed issuer');
  });
});
