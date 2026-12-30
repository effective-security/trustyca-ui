import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatSelectHarness } from '@angular/material/select/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { RpcError } from '@protobuf-ts/runtime-rpc';
import { ApprovalPolicy } from 'src/services/trustyca/protogen/ca';
import { Role_Enum } from 'src/services/trustyca/protogen/orgs';
import { CaUnavailableError } from 'src/services/trustyca/rpc/errors';
import { routes } from '../../app.routes';
import {
  callerScope,
  clearStorage,
  createTestApi,
  OWNER_METHODS,
  signIn,
  TestApi,
  VIEWER_METHODS,
} from '../../testing/test-api';
import {
  approvalsMeaning,
  buildPolicyCeremony,
  daysToTtl,
  policyChanges,
  ttlDays,
  ttlHours,
  ttlText,
} from './approval-policy.model';

describe('approval policy model', () => {
  it('reads the durations of the server', () => {
    expect(ttlHours('168h')).toBe(168);
    expect(ttlHours('168h0m0s')).toBe(168);
    expect(ttlHours('90m')).toBe(1.5);
    expect(ttlHours('1h30m')).toBe(1.5);
    expect(ttlHours('')).toBeUndefined();
    expect(ttlHours('a week')).toBeUndefined();
    expect(ttlText('168h')).toBe('7 days');
    expect(ttlText('24h0m0s')).toBe('1 day');
    expect(ttlText('36h')).toBe('36 hours');
    expect(ttlText('1h')).toBe('1 hour');
    expect(ttlText('a week')).toBe('a week');
    expect(ttlDays('168h')).toBe(7);
    expect(ttlDays('1h')).toBe(1 / 24);
    expect(ttlDays('')).toBe(7);
    expect(daysToTtl(7)).toBe('168h');
  });

  it('says what a number of approvals means', () => {
    expect(approvalsMeaning(1)).toBe('1: who asks for a key operation runs it alone');
    expect(approvalsMeaning(2)).toBe('2: who asks and 1 other person');
    expect(approvalsMeaning(3)).toBe('3: who asks and 2 other people');
  });

  it('knows a change from the policy in force, and builds its ceremony', () => {
    const policy = ApprovalPolicy.create({ Approvals: 2, CeremonyTTL: '168h0m0s' });
    expect(policyChanges(policy, { approvals: 2, days: 7, note: 'same' })).toBe(false);
    expect(policyChanges(policy, { approvals: 3, days: 7, note: '' })).toBe(true);
    expect(policyChanges(policy, { approvals: 2, days: 14, note: '' })).toBe(true);
    // a policy in hours is not the same as a different number of days
    expect(
      policyChanges(ApprovalPolicy.create({ Approvals: 2, CeremonyTTL: '36h' }), {
        approvals: 2,
        days: 2,
        note: '',
      }),
    ).toBe(true);
    expect(
      buildPolicyCeremony('p1', { approvals: 3, days: 14, note: ' audit finding 12 ' }),
    ).toEqual({
      ProjectID: 'p1',
      Description: 'audit finding 12',
      PolicyChange: { ProjectID: 'p1', Approvals: 3, CeremonyTTL: '336h' },
    });
  });
});

describe('Organization approvals', () => {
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
    if (input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement) {
      input.value = value;
      input.dispatchEvent(new Event('input'));
    }
  };
  const submit = (el: HTMLElement) =>
    el.querySelector('form.policy-form')?.dispatchEvent(new Event('submit'));
  const select = async (harness: RouterTestingHarness, option: string) => {
    const loader = TestbedHarnessEnvironment.loader(harness.fixture);
    const field = await loader.getHarness(MatSelectHarness.with({ selector: '.scope-select' }));
    await field.open();
    await field.clickOptions({ text: option });
    await flush(harness);
  };

  it('shows the policy of the organization on its tab', async () => {
    const h = await open('/org');
    const el = page(h);
    expect(texts(el, '.org-tabs a')).toEqual([
      'General',
      'Projects',
      'Members',
      'API keys',
      'Approvals',
      'Key providers',
      'Audit',
    ]);
    click(el, '.org-tabs a:nth-child(5)');
    await flush(h);
    expect(url()).toBe('/org/approvals');
    expect(api.ca.getPolicy).toHaveBeenCalledWith({ ProjectID: '' });
    expect(texts(el, '.kv-list dt')).toEqual(['Approvals', 'A ceremony waits', 'Set for', 'Set']);
    expect(texts(el, '.kv-list dd').slice(0, 3)).toEqual([
      '1: who asks for a key operation runs it alone',
      '7 days',
      'The organization, and the projects that set none',
    ]);
    expect(el.querySelector('.edit-button')).not.toBeNull();
  });

  it.each(['1h', '36h', '1h30m'])('keeps %s when editing only the approval count', async (ttl) => {
    api.ca.policy.CeremonyTTL = ttl;
    const h = await open('/org/approvals');
    const el = page(h);
    click(el, '.edit-button');
    await flush(h);
    setValue(el.querySelector('.approvals-input'), '2.5');
    submit(el);
    await flush(h);
    expect(api.ca.createCeremony).not.toHaveBeenCalled();
    expect(el.querySelector('mat-error')?.textContent).toContain('whole number');
    setValue(el.querySelector('.approvals-input'), '2');
    submit(el);
    await flush(h);
    expect(api.ca.createCeremony.mock.calls[0][0].PolicyChange).toMatchObject({
      Approvals: 2,
      CeremonyTTL: ttl,
    });
  });

  it('asks for a change as a ceremony, which changes the policy once executed', async () => {
    const h = await open('/org/approvals');
    const el = page(h);
    click(el, '.edit-button');
    await flush(h);
    expect(el.querySelector<HTMLInputElement>('.approvals-input')?.value).toBe('1');
    expect(el.querySelector<HTMLInputElement>('.days-input')?.value).toBe('7');
    expect(el.textContent).toContain('with 1 approval today');
    // nothing changed: nothing is asked for
    submit(el);
    await flush(h);
    expect(el.querySelector('.policy-unchanged')?.textContent).toContain('nothing to change');
    expect(api.ca.createCeremony).not.toHaveBeenCalled();

    setValue(el.querySelector('.approvals-input'), '0');
    setValue(el.querySelector('.days-input'), '120');
    submit(el);
    await flush(h);
    expect(texts(el, 'mat-error')).toEqual([
      'A whole number from 1 to 20.',
      'From 1 hour to 90 days.',
    ]);
    expect(api.ca.createCeremony).not.toHaveBeenCalled();

    setValue(el.querySelector('.approvals-input'), '2');
    setValue(el.querySelector('.days-input'), '14');
    setValue(el.querySelector('.note-input'), ' before the production root ');
    submit(el);
    await flush(h);
    expect(api.ca.createCeremony).toHaveBeenCalledWith({
      ProjectID: '',
      Description: 'before the production root',
      PolicyChange: { ProjectID: '', Approvals: 2, CeremonyTTL: '336h' },
    });
    expect(api.ca.setPolicy).not.toHaveBeenCalled();
    expect(url()).toBe('/ceremonies/cm10');

    click(el, '.execute-button');
    await flush(h);
    click(document.querySelector('app-confirm-dialog'), '.confirm-button');
    await flush(h);
    expect(api.ca.policy).toMatchObject({ Approvals: 2, CeremonyTTL: '336h' });
    await h.navigateByUrl('/org/approvals');
    await flush(h);
    expect(texts(el, '.kv-list dd').slice(0, 2)).toEqual([
      '2: who asks and 1 other person',
      '14 days',
    ]);
  });

  it('shows a project that inherits, and gives it a policy of its own', async () => {
    const h = await open('/org/approvals?return=setup');
    const el = page(h);
    await select(h, 'Payments (p1)');
    expect(api.ca.getPolicy).toHaveBeenLastCalledWith({ ProjectID: 'p1' });
    expect(texts(el, '.kv-list dd')[2]).toBe(
      'The organization: this project has no policy of its own',
    );
    click(el, '.edit-button');
    await flush(h);
    // the same numbers still make a policy of the project
    submit(el);
    await flush(h);
    expect(api.ca.createCeremony).toHaveBeenCalledWith({
      ProjectID: 'p1',
      Description: '',
      PolicyChange: { ProjectID: 'p1', Approvals: 1, CeremonyTTL: '168h' },
    });
    expect(url()).toBe('/ceremonies/cm10?project=p1&return=setup');
    expect(texts(el, '.setup-return')).toEqual(['Back to Setup guide']);
    click(el, '.execute-button');
    await flush(h);
    click(document.querySelector('app-confirm-dialog'), '.confirm-button');
    await flush(h);
    await h.navigateByUrl('/org/approvals');
    await flush(h);
    await select(h, 'Payments (p1)');
    expect(texts(el, '.kv-list dd')[2]).toBe('This project');
  });

  it('keeps the refusal of the server on the form', async () => {
    api.ca.createCeremony.mockRejectedValueOnce(
      new RpcError(
        'the policy asks for 5 approvals and 2 members can approve',
        'FAILED_PRECONDITION',
      ),
    );
    const h = await open('/org/approvals');
    const el = page(h);
    click(el, '.edit-button');
    await flush(h);
    setValue(el.querySelector('.approvals-input'), '5');
    submit(el);
    await flush(h);
    expect(el.querySelector('app-request-error')?.textContent).toContain('2 members can approve');
    expect(url()).toBe('/org/approvals');
    click(el, '.policy-form button[type="button"]');
    await flush(h);
    expect(el.querySelector('.policy-form')).toBeNull();
  });

  it('shows the policy without the change to who is not an Owner', async () => {
    api.auth.scope = callerScope(
      Role_Enum.Admin,
      OWNER_METHODS.filter((m) => m !== '/pb.CA/SetPolicy'),
    );
    const h = await open('/org/approvals');
    const el = page(h);
    expect(texts(el, '.kv-list dd')[1]).toBe('7 days');
    expect(el.querySelector('.edit-button')).toBeNull();
  });

  it('hides the tab from a caller that may not read the policy', async () => {
    api.auth.scope = callerScope(
      Role_Enum.Viewer,
      VIEWER_METHODS.filter((m) => m !== '/pb.CA/GetPolicy'),
    );
    const h = await open('/org');
    expect(texts(page(h), '.org-tabs a')).not.toContain('Approvals');
  });

  it('shows the unavailable state when the CA does not answer and tries again', async () => {
    api.ca.getPolicy.mockRejectedValueOnce(
      new CaUnavailableError(new RpcError('CA is not available', 'UNAVAILABLE')),
    );
    const h = await open('/org/approvals');
    const el = page(h);
    expect(el.querySelector('app-ca-unavailable')).not.toBeNull();
    click(el, 'app-ca-unavailable button');
    await flush(h);
    expect(texts(el, '.kv-list dd')[1]).toBe('7 days');
  });
});
