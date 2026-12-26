import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { TestBed } from '@angular/core/testing';
import { MatSelectHarness } from '@angular/material/select/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { RpcError } from '@protobuf-ts/runtime-rpc';
import { Role_Enum } from 'src/services/trustyca/protogen/orgs';
import {
  KeyProviderCheck_Enum as Check,
  KeyProviderCloud_Enum as Cloud,
  KeyProviderStatus_Enum as Status,
  OrgKeyProvider,
} from 'src/services/trustyca/protogen/pkix';
import { routes } from '../../app.routes';
import {
  callerScope,
  clearStorage,
  createTestApi,
  signIn,
  TestApi,
  VIEWER_METHODS,
} from '../../testing/test-api';

describe('Organization key providers', () => {
  let api: TestApi;
  let harness: RouterTestingHarness;
  beforeEach(() => {
    clearStorage();
    api = createTestApi();
    TestBed.configureTestingModule({ providers: [provideRouter(routes), ...api.providers] });
    signIn(api.user);
  });
  afterEach(() => {
    clearStorage();
    Reflect.deleteProperty(navigator, 'clipboard');
  });

  async function flush() {
    await harness.fixture.whenStable();
    harness.detectChanges();
    TestBed.tick();
  }
  async function open() {
    harness = await RouterTestingHarness.create('/org/key-providers');
    await flush();
  }
  const page = () => harness.fixture.nativeElement as HTMLElement;
  const dialog = () => document.querySelector('app-key-provider-dialog');
  async function click(selector: string) {
    const button = document.querySelector<HTMLButtonElement>(selector);
    expect(button, selector).toBeTruthy();
    button!.click();
    await flush();
  }
  function input(name: string, value: string) {
    const field = dialog()!.querySelector<HTMLInputElement>(`[formControlName="${name}"]`)!;
    field.value = value;
    field.dispatchEvent(new Event('input'));
  }
  async function method(text: string) {
    const loader = TestbedHarnessEnvironment.documentRootLoader(harness.fixture);
    const select = await loader.getHarness(
      MatSelectHarness.with({ selector: '.credential-method' }),
    );
    await select.open();
    await select.clickOptions({ text });
    await flush();
  }
  const save = () => click('app-key-provider-dialog button[type=submit]');
  const access = () => {
    input('accessKeyId', 'test-access-key');
    input('secret', 'test-secret');
  };

  it('hides the tab and skips the request on a direct visit without Owner access', async () => {
    api.auth.scope = callerScope(Role_Enum.Admin, [...VIEWER_METHODS, '/pb.CA/GetKeyProviders']);
    signIn(api.user, 'org1', 'Admin');
    await open();
    expect(page().querySelector('.org-tabs')?.textContent).not.toContain('Key providers');
    expect(page().textContent).toContain('Only an organization Owner');
    expect(api.ca.getOrgKeyProviders).not.toHaveBeenCalled();
    expect(page().querySelector('.register-button')).toBeNull();
  });

  it('registers an access key, verifies, keeps the old identity after failed rotation and checks in-use deletion', async () => {
    await open();
    await click('.register-button');
    input('name', 'company');
    input('region', 'us-east-1');
    access();
    await save();
    expect(api.ca.registerKeyProvider).toHaveBeenCalledWith({
      Name: 'company',
      Description: '',
      Cloud: Cloud.AWS,
      Region: 'us-east-1',
      KeyRing: '',
      Types: [],
      Credentials: { AccessKeyID: 'test-access-key', SecretAccessKey: 'test-secret' },
    });
    expect(dialog()).toBeNull();
    expect(page().textContent).toContain('Pending');
    expect(page().textContent).toContain('no AWS principal');
    expect(page().textContent).not.toContain('test-secret');
    const id = api.ca.orgKeyProviders[0].ID;
    await click('.provider .verify');
    expect(api.ca.verifyKeyProvider).toHaveBeenCalledWith({ ID: id });
    expect(page().querySelector('.provider app-status-chip')?.textContent).toContain('Active');
    api.ca.updateKeyProvider.mockRejectedValueOnce(
      new RpcError('Account mismatch', 'FAILED_PRECONDITION'),
    );
    await click('.provider .credentials');
    expect(dialog()?.querySelector('.credential-method')).toBeNull();
    input('accessKeyId', 'another-account');
    input('secret', 'another-secret');
    await save();
    expect(dialog()?.textContent).toContain('Account mismatch');
    expect(dialog()?.querySelector<HTMLInputElement>('[formControlName=secret]')?.value).toBe('');
    expect(page().textContent).toContain('test-access-key');
    await click('app-key-provider-dialog [mat-dialog-close]');
    api.ca.issuers[0].KeyProviderID = id;
    await click('.provider .danger-button');
    expect(api.ca.deleteKeyProvider).not.toHaveBeenCalled();
    await click('app-confirm-dialog .confirm-button');
    expect(document.body.textContent).toContain('An issuer still uses this provider');
    expect(page().querySelector('.provider')).not.toBeNull();
    api.ca.issuers[0].KeyProviderID = '';
    await click('.provider .danger-button');
    await click('app-confirm-dialog .confirm-button');
    expect(page().querySelector('.provider')).toBeNull();
    expect(api.ca.createCeremony).not.toHaveBeenCalled();
  });

  it('asks for a cleared secret again and sends a role again as it is', async () => {
    await open();
    await click('.register-button');
    input('name', 'company');
    input('region', 'us-east-1');
    access();
    api.ca.registerKeyProvider.mockRejectedValueOnce(new RpcError('try later', 'UNAVAILABLE'));
    await save();
    expect(dialog()?.querySelector<HTMLInputElement>('[formControlName=secret]')?.value).toBe('');
    // Try again would send a form without its secret
    expect(dialog()?.querySelector('.retry-button')).toBeNull();
    expect(dialog()?.querySelector('.reenter')?.textContent).toContain('Enter it again');
    await method('AWS IAM role');
    expect(dialog()?.querySelector('.reenter')).toBeNull();
    api.ca.registerKeyProvider.mockRejectedValueOnce(new RpcError('try later', 'UNAVAILABLE'));
    await save();
    expect(dialog()?.querySelector('.reenter')).toBeNull();
    await click('app-key-provider-dialog .retry-button');
    expect(api.ca.registerKeyProvider).toHaveBeenCalledTimes(3);
    expect(dialog()).toBeNull();
  });

  it('registers without credentials, copies the AWS trust policy and submits only the role ARN', async () => {
    api.ca.awsTrustPolicy = '{"Condition":"external-id"}';
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    await open();
    await click('.register-button');
    input('name', 'role');
    input('region', 'us-west-2');
    access();
    await method('AWS IAM role');
    await save();
    expect(api.ca.registerKeyProvider.mock.calls[0][0].Credentials).toBeUndefined();
    expect(page().textContent).toContain('external-id');
    expect(page().querySelector('pre')?.textContent).toBe(api.ca.awsTrustPolicy);
    await click('.policy button');
    expect(writeText).toHaveBeenCalledWith(api.ca.awsTrustPolicy);
    await click('.provider .credentials');
    const arn = 'arn:aws:iam::123456789012:role/signer';
    input('roleArn', arn);
    await save();
    expect(api.ca.updateKeyProvider).toHaveBeenCalledWith({
      ID: api.ca.orgKeyProviders[0].ID,
      Credentials: { RoleARN: arn },
    });
    expect(page().textContent).toContain('No scheduled check yet');
    expect(page().textContent).toContain(arn);
  });

  it('keeps a Google key separate from a previous AWS draft and shows disabled registration', async () => {
    await open();
    await click('.register-button');
    input('name', 'google');
    access();
    await method('Google Cloud service account');
    input('keyRing', 'projects/p/locations/us/keyRings/ca');
    const json = '{"client_email":"signer@example.test","private_key":"test"}';
    input('serviceAccount', json);
    api.ca.registerKeyProvider.mockRejectedValueOnce(
      new RpcError('Org key providers disabled', 'INVALID_ARGUMENT'),
    );
    await save();
    expect(dialog()?.textContent).toContain('Org key providers disabled');
    expect(dialog()?.querySelector('textarea')?.value).toBe('');
    input('serviceAccount', json);
    await save();
    expect(api.ca.registerKeyProvider).toHaveBeenLastCalledWith({
      Name: 'google',
      Description: '',
      Cloud: Cloud.GCP,
      Region: '',
      KeyRing: 'projects/p/locations/us/keyRings/ca',
      Types: [],
      Credentials: { ServiceAccountKey: json },
    });
    expect(page().textContent).toContain('Google Cloud KMS');
    expect(page().textContent).not.toContain('Role check');
  });

  it('offers no registration where the deployment takes no provider of an organization', async () => {
    api.ca.orgKeyProviderTerms = { Enabled: false, AWSRole: false };
    api.ca.orgKeyProviders = [
      OrgKeyProvider.create({
        ID: '1',
        Name: 'earlier',
        Cloud: Cloud.AWS,
        Status: Status.Active,
        Identity: 'arn:aws:iam::123456789012:role/signer',
        TrustPolicy: '{}',
      }),
    ];
    await open();
    expect(api.ca.getServerMetadata).toHaveBeenCalledTimes(1);
    expect(page().querySelector('.register-button')).toBeNull();
    expect(page().querySelector('.not-taken')?.textContent).toContain(
      'takes no key providers of organizations',
    );
    expect(page().querySelector('.not-taken')?.textContent).toContain(
      'registered, verified or given new credentials',
    );
    // a provider registered before stays in the list, and can be deleted
    expect(page().querySelector('.provider h2')?.textContent).toBe('earlier');
    expect(page().querySelector('.provider .danger-button')).not.toBeNull();
    // the server refuses its verification and new credentials: neither is offered
    expect(page().querySelector('.provider .verify')).toBeNull();
    expect(page().querySelector('.provider .credentials')).toBeNull();
  });

  it('starts the credentials of a provider with a trust policy on the access key where no role is admitted', async () => {
    api.ca.orgKeyProviderTerms = { Enabled: true, AWSRole: false };
    api.ca.orgKeyProviders = [
      OrgKeyProvider.create({
        ID: '1',
        Name: 'earlier',
        Cloud: Cloud.AWS,
        Status: Status.Pending,
        TrustPolicy: '{}',
      }),
    ];
    await open();
    await click('.provider .credentials');
    expect(dialog()?.querySelector('[formControlName=accessKeyId]')).not.toBeNull();
    expect(dialog()?.querySelector('[formControlName=roleArn]')).toBeNull();
  });

  it('asks again what the deployment takes on Refresh after a lookup that failed', async () => {
    api.ca.orgKeyProviderTerms = { Enabled: true, AWSRole: false };
    api.ca.getServerMetadata.mockRejectedValueOnce(new RpcError('later', 'UNAVAILABLE'));
    await open();
    await click('.refresh-button');
    expect(api.ca.getServerMetadata).toHaveBeenCalledTimes(2);
    expect(api.ca.getOrgKeyProviders).toHaveBeenCalledTimes(2);
    await click('.register-button');
    expect(await methods()).toEqual(['AWS access key', 'Google Cloud service account']);
  });

  /** The credential forms the registration offers; the first one stays chosen */
  async function methods() {
    const loader = TestbedHarnessEnvironment.documentRootLoader(harness.fixture);
    const select = await loader.getHarness(
      MatSelectHarness.with({ selector: '.credential-method' }),
    );
    await select.open();
    const options = await select.getOptions();
    const texts = await Promise.all(options.map((o) => o.getText()));
    await options[0].click();
    await flush();
    return texts;
  }

  it('offers no AWS role where the deployment admits none', async () => {
    api.ca.orgKeyProviderTerms = { Enabled: true, AWSRole: false };
    await open();
    await click('.register-button');
    expect(await methods()).toEqual(['AWS access key', 'Google Cloud service account']);
  });

  it('names the access key as the way out only when the server does not say whether it admits a role', async () => {
    await open();
    await click('.register-button');
    expect(await methods()).toContain('AWS IAM role');
    await method('AWS IAM role');
    expect(dialog()?.textContent).toContain('Register first to obtain the external ID');
    expect(dialog()?.textContent).not.toContain('If this deployment has no AWS principal');
  });

  it('offers everything when the server does not report what it takes, or does not answer', async () => {
    api.ca.orgKeyProviderTerms = undefined;
    await open();
    await click('.register-button');
    expect(await methods()).toContain('AWS IAM role');
    await method('AWS IAM role');
    expect(dialog()?.textContent).toContain('If this deployment has no AWS principal');
  });

  it('offers the registration when the metadata request fails', async () => {
    api.ca.getServerMetadata.mockRejectedValueOnce(new RpcError('later', 'UNAVAILABLE'));
    await open();
    expect(page().querySelector('.not-taken')).toBeNull();
    await click('.register-button');
    expect(await methods()).toContain('AWS IAM role');
  });

  it('closes the credentials form when the session changes organization', async () => {
    await open();
    await click('.register-button');
    access();
    signIn(api.user, 'org2');
    await flush();
    expect(dialog()).toBeNull();
    expect(api.ca.registerKeyProvider).not.toHaveBeenCalled();
  });

  it('shows scheduled checks separately from verification and keeps unsafe roles out of the issuer picker', async () => {
    api.ca.orgKeyProviders = [Check.Open, Check.Denied, Check.Passed].map((RoleCheck, index) =>
      OrgKeyProvider.create({
        ID: String(index + 1),
        Name: 'aws-' + index,
        Cloud: Cloud.AWS,
        Status: Status.Active,
        Identity: 'arn:aws:iam::123456789012:role/signer',
        TrustPolicy: '{}',
        RoleCheck,
        CheckedAt: '2026-12-25T11:00:00Z',
        VerifiedAt: '2026-12-24T09:00:00Z',
      }),
    );
    await open();
    expect(page().querySelectorAll('.blocked')).toHaveLength(2);
    for (const label of ['Open ·', 'Denied ·', 'Passed ·', 'Last checked', 'Last verified']) {
      expect(page().textContent).toContain(label);
    }
    const choices = async () => (await api.ca.getKeyProviders({})).Providers.map((p) => p.Name);
    expect(await choices()).toEqual(['aws-2', 'kms-issuing', 'hsm-root']);
    await click('.provider .verify');
    expect(page().querySelectorAll('.blocked')).toHaveLength(1);
    expect(await choices()).toEqual(['aws-0', 'aws-2', 'kms-issuing', 'hsm-root']);
  });
});
