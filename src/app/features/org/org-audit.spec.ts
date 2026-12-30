import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatSelectHarness } from '@angular/material/select/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { RpcError } from '@protobuf-ts/runtime-rpc';
import { EventsResponse, Role_Enum } from 'src/services/trustyca/protogen/orgs';
import { Event as AuditEvent, EventType_Enum } from 'src/services/trustyca/protogen/types';
import { routes } from '../../app.routes';
import { TenantStore } from '../../core/tenant/tenant.store';
import { callerScope, clearStorage, createTestApi, signIn, TestApi } from '../../testing/test-api';

const T = EventType_Enum;
const DAY = 86_400_000;
const pad = (n: number) => String(n).padStart(2, '0');
/** The local day `back` days ago, as a date field writes it */
const dayAgo = (back: number) => {
  const d = new Date(Date.now() - back * DAY);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
/** Noon of the local day `back` days ago */
const noonAgo = (back: number) => {
  const d = new Date(Date.now() - back * DAY);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12).toISOString();
};

const event = (over: Partial<AuditEvent>): AuditEvent =>
  AuditEvent.create({
    OrgID: 'org1',
    Email: 'user1@trustyca.io',
    Source: 'ca',
    ...over,
  });

describe('Organization audit', () => {
  let api: TestApi;

  beforeEach(() => {
    clearStorage();
    api = createTestApi();
    api.orgs.events = [
      event({
        ID: 'e1',
        Type: T.CertificateRevoked,
        Title: 'Certificate revoked',
        Description: 'certificate "CN=old.acme.test" revoked: KeyCompromise',
        ReferenceID: 'c4',
        CreatedAt: noonAgo(0),
      }),
      event({
        ID: 'e2',
        Type: T.CrlPublished,
        Title: 'CRL published',
        Description: 'CRL 4 of issuer "payments-root" published',
        ReferenceID: 'crl9',
        ProjectID: 'p1',
        Email: '',
        Source: 'crlrenewal',
        CreatedAt: noonAgo(2),
      }),
      event({
        ID: 'e3',
        Type: T.IssuerActivated,
        Title: 'Issuer activated',
        Description: 'issuer "issuing" activated',
        ReferenceID: 'i1',
        CreatedAt: noonAgo(10),
      }),
      event({
        ID: 'e4',
        Type: T.UserSignedIn,
        Title: 'User signed in',
        Email: 'user2@trustyca.io',
        Source: 'auth',
        CreatedAt: noonAgo(30),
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
  const open = async () => {
    const harness = await RouterTestingHarness.create('/org/audit');
    await flush(harness);
    return harness;
  };
  const page = (harness: RouterTestingHarness) => harness.fixture.nativeElement as HTMLElement;
  const texts = (root: ParentNode, selector: string) =>
    Array.from(root.querySelectorAll(selector)).map((e) =>
      (e.textContent ?? '').replace(/\s+/g, ' ').trim(),
    );
  const cells = (el: HTMLElement, row: number) => texts(el.querySelectorAll('tbody tr')[row], 'td');
  const setDay = async (harness: RouterTestingHarness, selector: string, value: string) => {
    const input = page(harness).querySelector<HTMLInputElement>(selector);
    if (input) {
      input.value = value;
      input.dispatchEvent(new Event('change'));
    }
    await flush(harness);
  };
  const lastRequest = () => api.orgs.listEvents.mock.calls.at(-1)?.[0];

  it('lists the events of the organization, newest first, with who and where', async () => {
    const el = page(await open());
    expect(texts(el, 'a[mat-tab-link]')).toContain('Audit');
    expect(texts(el, 'th')).toEqual(['When', 'Event', 'Type', 'By', 'Project']);
    expect(el.querySelectorAll('tbody tr').length).toBe(4);
    const first = cells(el, 0);
    expect(first[1]).toContain('Certificate revoked');
    expect(texts(el, 'tbody tr:first-child .event-description')).toEqual([
      'certificate "CN=old.acme.test" revoked: KeyCompromise',
    ]);
    expect(first[2]).toBe('Certificate Revoked');
    expect(first[3]).toBe('user1@trustyca.io');
    expect(first[4]).toBe('Organization');
    // what no person did is by the service; the project of an event is named
    const crl = cells(el, 1);
    expect(crl[3]).toBe('The service');
    expect(crl[4]).toBe('Payments (p1)');
    expect(api.orgs.listEvents).toHaveBeenCalledExactlyOnceWith({
      ProjectID: '',
      Type: T.Unknown,
      After: '',
      Before: '',
      Limit: expect.any(Number),
      Cursor: 'initial',
    });
  });

  it('links an event to the page of what it is about', async () => {
    const el = page(await open());
    const links = Array.from(el.querySelectorAll<HTMLAnchorElement>('tbody .event-link'));
    expect(links.map((a) => [a.textContent?.trim(), a.getAttribute('href')])).toEqual([
      ['Certificate revoked', '/certificates/c4'],
      ['CRL published', '/revocation'],
      ['Issuer activated', '/issuers/i1'],
    ]);
    // a sign-in has no page
    expect(cells(el, 3)[1]).toBe('User signed in');
  });

  it('includes org-wide invitations until the reader filters to the selected project', async () => {
    TestBed.inject(TenantStore).selectProject('p1');
    api.orgs.events.unshift(
      event({
        ID: 'invite',
        Type: T.OrgMemberInvited,
        Title: 'Member invited',
        CreatedAt: noonAgo(0),
      }),
    );
    const h = await open();
    const el = page(h);
    expect(lastRequest()).toMatchObject({ ProjectID: '' });
    expect(texts(el, 'tbody .event-link')).toContain('Member invited');
    el.querySelector<HTMLInputElement>('.project-only input')!.click();
    await flush(h);
    expect(lastRequest()).toMatchObject({ ProjectID: 'p1' });
    expect(el.querySelectorAll('tbody tr').length).toBe(1);
    expect(texts(el, '.panel-header p')[0]).toContain('What was done in Payments (p1)');
    el.querySelector<HTMLButtonElement>('.clear-filters')!.click();
    await flush(h);
    expect(texts(el, 'tbody .event-link')).toContain('Member invited');
    expect(api.user.projectId).toBe('p1');
  });

  it('filters by the type of the event', async () => {
    const harness = await open();
    const filter = await TestbedHarnessEnvironment.documentRootLoader(harness.fixture).getHarness(
      MatSelectHarness.with({ selector: '.type-filter' }),
    );
    await filter.open();
    const groups = await filter.getOptionGroups();
    expect(await Promise.all(groups.map((g) => g.getLabelText()))).toEqual([
      'Organization',
      'Projects',
      'Members',
      'Sign-in and API keys',
      'Key providers',
      'Issuers and roots',
      'Profiles',
      'Certificates and CRLs',
      'Ceremonies',
    ]);
    await filter.clickOptions({ text: 'Crl Published' });
    await flush(harness);
    expect(lastRequest()).toMatchObject({ Type: T.CrlPublished });
    expect(page(harness).querySelectorAll('tbody tr').length).toBe(1);
    page(harness).querySelector<HTMLButtonElement>('.clear-filters')?.click();
    await flush(harness);
    expect(lastRequest()).toMatchObject({ Type: T.Unknown });
    expect(page(harness).querySelectorAll('tbody tr').length).toBe(4);
    expect(page(harness).querySelector('.clear-filters')).toBeNull();
  });

  it('filters by days, both of them included', async () => {
    const harness = await open();
    await setDay(harness, '.from-filter', dayAgo(10));
    expect(lastRequest()).toMatchObject({
      After: new Date(new Date(noonAgo(10)).setHours(0)).toISOString(),
      Before: '',
    });
    expect(page(harness).querySelectorAll('tbody tr').length).toBe(3);
    await setDay(harness, '.to-filter', dayAgo(2));
    // the event of the last day and the one of the first are in
    expect(page(harness).querySelectorAll('tbody tr').length).toBe(2);
    expect(Date.parse(lastRequest()?.Before ?? '') - Date.parse(noonAgo(2))).toBe(DAY / 2);
  });

  it('asks nothing for a last day before the first, and says what is wrong', async () => {
    const harness = await open();
    await setDay(harness, '.from-filter', dayAgo(2));
    const calls = api.orgs.listEvents.mock.calls.length;
    await setDay(harness, '.to-filter', dayAgo(10));
    expect(texts(page(harness), '.range-error')).toEqual(['The last day is before the first.']);
    expect(page(harness).querySelector('app-data-table')).toBeNull();
    expect(api.orgs.listEvents.mock.calls.length).toBe(calls);
    await setDay(harness, '.to-filter', dayAgo(0));
    expect(page(harness).querySelector('.range-error')).toBeNull();
    expect(page(harness).querySelectorAll('tbody tr').length).toBe(2);
  });

  it('says when no event matches, and when none is recorded', async () => {
    const harness = await open();
    await setDay(harness, '.to-filter', dayAgo(60));
    expect(texts(page(harness), '.empty-state h3')).toEqual(['No event matches the filters']);
    api.orgs.events = [];
    page(harness).querySelector<HTMLButtonElement>('.clear-filters')?.click();
    await flush(harness);
    expect(texts(page(harness), '.empty-state h3')).toEqual(['No event yet']);
  });

  it('reads the next page with the cursor of the server', async () => {
    const all = api.orgs.events;
    api.orgs.listEvents.mockImplementation(async (req = {}) =>
      req.Cursor === 'c2'
        ? EventsResponse.create({ Events: all.slice(2) })
        : EventsResponse.create({ Events: all.slice(0, 2), NextPage: { Cursor: 'c2' } }),
    );
    const harness = await open();
    expect(page(harness).querySelectorAll('tbody tr').length).toBe(2);
    page(harness).querySelector<HTMLButtonElement>('.load-more')?.click();
    await flush(harness);
    expect(lastRequest()).toMatchObject({ Cursor: 'c2' });
    // the next page follows the first
    expect(page(harness).querySelectorAll('tbody tr').length).toBe(4);
    expect(cells(page(harness), 2)[1]).toContain('Issuer activated');
    expect(cells(page(harness), 3)[1]).toBe('User signed in');
    expect(page(harness).querySelector('.load-more')).toBeNull();
  });

  it('shows a refusal of the server with a retry', async () => {
    api.orgs.listEvents.mockRejectedValueOnce(new RpcError('database is down', 'INTERNAL'));
    const harness = await open();
    expect(page(harness).querySelector('tbody tr')).toBeNull();
    expect(page(harness).querySelector('.table-error')).not.toBeNull();
    Array.from(page(harness).querySelectorAll<HTMLButtonElement>('.table-error button'))
      .at(0)
      ?.click();
    await flush(harness);
    expect(page(harness).querySelectorAll('tbody tr').length).toBe(4);
  });

  it('has no tab for a role without the events, and asks nothing on a direct link', async () => {
    api.auth.scope = callerScope(Role_Enum.Viewer, ['/pb.Orgs/GetOrg', '/pb.Orgs/ListProjects']);
    signIn(api.user, 'org1', 'Viewer');
    const el = page(await open());
    expect(texts(el, 'a[mat-tab-link]')).toEqual(['General', 'Projects']);
    expect(api.orgs.listEvents).not.toHaveBeenCalled();
    expect(texts(el, '.panel-note')).toEqual([
      'Your role does not read the audit events of this organization.',
    ]);
  });
});
