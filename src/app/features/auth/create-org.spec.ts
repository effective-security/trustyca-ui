import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { RpcError } from '@protobuf-ts/runtime-rpc';
import { routes } from '../../app.routes';
import { clearStorage, createTestApi, signIn, TestApi } from '../../testing/test-api';

describe('Create organization', () => {
  let api: TestApi;

  beforeEach(() => {
    clearStorage();
    api = createTestApi();
    TestBed.configureTestingModule({ providers: [provideRouter(routes), ...api.providers] });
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
  const setValue = (input: Element | null | undefined, value: string) => {
    if (input instanceof HTMLInputElement) {
      input.value = value;
      input.dispatchEvent(new Event('input'));
    }
  };
  const submit = (el: HTMLElement) =>
    el.querySelector('form.create-org')?.dispatchEvent(new Event('submit'));

  it('lets the first person of a deployment create the organization and opens the setup guide', async () => {
    // a new deployment: the person is signed in and no organization exists
    signIn(api.user, '');
    api.orgs.orgs = [];
    api.ca.issuers = [];
    api.ca.profiles = [];
    const h = await open('/auth/noorg');
    const el = page(h);
    expect(el.querySelector('h1')?.textContent).toBe('No organization yet');
    expect(el.textContent).toContain('you become its Owner');
    submit(el);
    await flush(h);
    expect(api.orgs.registerOrg).not.toHaveBeenCalled();
    expect(el.querySelector('mat-error')?.textContent).toBe('A name is required.');
    setValue(el.querySelector('.org-name'), '   ');
    submit(el);
    await flush(h);
    expect(api.orgs.registerOrg).not.toHaveBeenCalled();

    setValue(el.querySelector('.org-name'), 'é'.repeat(40));
    submit(el);
    await flush(h);
    expect(api.orgs.registerOrg).not.toHaveBeenCalled();
    expect(el.querySelector('mat-error')?.textContent).toContain('64 bytes');

    setValue(el.querySelector('.org-name'), ' mycompany-prod ');
    setValue(el.querySelector('.org-description'), ' Production authorities ');
    submit(el);
    await flush(h);
    expect(api.orgs.registerOrg).toHaveBeenCalledWith({
      Name: 'mycompany-prod',
      Description: 'Production authorities',
    });
    // the session moves to the new organization, and the guide starts
    expect(api.auth.selectOrg).toHaveBeenCalledWith('org10', expect.anything());
    expect(api.user.orgId).toBe('org10');
    expect(url()).toBe('/issuers/setup');
    expect(el.querySelector('.step-org .step-summary')?.textContent).toBe(
      'mycompany-prod exists, and you are a member.',
    );
    expect(el.querySelector('.step-authority app-status-chip')?.textContent?.trim()).toBe('Next');
  });

  it('keeps the refusal of the server on the form, and still checks for an invitation', async () => {
    signIn(api.user, '');
    api.orgs.orgs = [];
    api.orgs.registerOrg.mockRejectedValueOnce(
      new RpcError('failed to register org: the name is taken', 'ALREADY_EXISTS'),
    );
    const h = await open('/auth/noorg');
    const el = page(h);
    setValue(el.querySelector('.org-name'), 'Acme');
    submit(el);
    await flush(h);
    expect(el.querySelector('app-request-error')?.textContent).toContain('the name is taken');
    expect(url()).toBe('/auth/noorg');
    expect(api.auth.selectOrg).not.toHaveBeenCalled();

    el.querySelector<HTMLButtonElement>('.check-again')?.click();
    await flush(h);
    expect(el.querySelector('.notice.error')?.textContent).toContain('Still no organization');
  });

  it('opens an organization it created when the first try could not, without a second one', async () => {
    signIn(api.user, '');
    api.orgs.orgs = [];
    api.ca.issuers = [];
    api.auth.selectOrg.mockRejectedValueOnce(new RpcError('the token service is down', 'INTERNAL'));
    const h = await open('/auth/noorg');
    const el = page(h);
    setValue(el.querySelector('.org-name'), 'mycompany-prod');
    submit(el);
    await flush(h);
    expect(api.orgs.registerOrg).toHaveBeenCalledTimes(1);
    // it exists: the form says so, and what failed is the opening
    expect(el.querySelector('.created-note')?.textContent).toContain(
      'The organization mycompany-prod was created. It could not be opened.',
    );
    expect(el.querySelector('app-request-error')?.textContent).toContain(
      'Could not open the organization',
    );
    expect(el.querySelector('.create-org-button')?.textContent?.trim()).toBe(
      'Open the organization',
    );
    expect(el.querySelector<HTMLInputElement>('.org-name')?.disabled).toBe(true);
    expect(url()).toBe('/auth/noorg');

    submit(el);
    await flush(h);
    expect(api.orgs.registerOrg).toHaveBeenCalledTimes(1);
    expect(api.auth.selectOrg).toHaveBeenCalledTimes(2);
    expect(api.user.orgId).toBe('org10');
    expect(url()).toBe('/issuers/setup');
  });

  it('lets a member of organizations make another one', async () => {
    signIn(api.user);
    const h = await open('/auth/select-org');
    const el = page(h);
    expect(el.querySelector('form.create-org')).toBeNull();
    el.querySelector<HTMLButtonElement>('.new-org-button')?.click();
    await flush(h);
    expect(el.querySelector('.new-org-button')).toBeNull();
    setValue(el.querySelector('.org-name'), 'mycompany-dev');
    submit(el);
    await flush(h);
    expect(api.orgs.registerOrg).toHaveBeenCalledWith({ Name: 'mycompany-dev', Description: '' });
    expect(api.user.orgId).toBe('org10');
    expect(url()).toBe('/issuers/setup');
  });
});
