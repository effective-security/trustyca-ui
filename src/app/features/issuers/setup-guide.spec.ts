import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { RpcError } from '@protobuf-ts/runtime-rpc';
import {
  CeremoniesResponse,
  CertificatesResponse,
  SummaryResponse,
} from 'src/services/trustyca/protogen/ca';
import { Role_Enum } from 'src/services/trustyca/protogen/orgs';
import {
  AuthorityType_Enum,
  CeremonyStatus_Enum,
  CertificateStatus_Enum,
} from 'src/services/trustyca/protogen/pkix';
import { CaUnavailableError } from 'src/services/trustyca/rpc/errors';
import { routes } from '../../app.routes';
import { TenantStore } from '../../core/tenant/tenant.store';
import {
  callerScope,
  certificate,
  clearStorage,
  createTestApi,
  signIn,
  TestApi,
  VIEWER_METHODS,
} from '../../testing/test-api';
import { X509_CA_PEM, X509_EC_LEAF_PEM } from '../../testing/x509-fixtures';

describe('Setup guide', () => {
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
  const chips = (el: HTMLElement) => texts(el, '.setup-step app-status-chip');
  const links = (el: HTMLElement, step: string) =>
    Array.from(el.querySelectorAll<HTMLAnchorElement>(`.step-${step} .step-actions a`)).map((a) => [
      a.textContent?.trim(),
      a.getAttribute('href'),
    ]);

  it('leads a new organization from the empty Issuers page to its first authority', async () => {
    api.ca.issuers = [];
    api.ca.profiles = [];
    const h = await open('/issuers');
    const el = page(h);
    expect(el.querySelector('app-empty-state')?.textContent).toContain('The setup guide leads');
    click(el, '.start-setup');
    await flush(h);
    expect(url()).toBe('/issuers/setup');
    expect(el.querySelector('h1')?.textContent).toBe('Setup guide');
    expect(texts(el, '.setup-step h3')).toEqual([
      'Organization',
      'People and approvals',
      'Projects',
      'Certification authority',
      'Profiles',
      'First certificate',
    ]);
    expect(chips(el)).toEqual(['Done', 'Done', 'Done', 'Next', 'To do', 'To do']);
    expect(texts(el, '.step-summary')).toEqual([
      'Acme exists, and you are a member.',
      'One approval: who asks for a key operation also runs it.',
      '2 projects.',
      'No certification authority yet.',
      'No profile to issue certificates with.',
      'No certificate issued yet.',
    ]);
    expect(texts(el, '.step-optional').length).toBe(2);
    expect(links(el, 'authority')).toEqual([
      ['Request an issuing CA', '/issuers/register?type=Issuing&signing=external&return=setup'],
      [
        'Request an intermediate CA',
        '/issuers/register?type=Intermediate&signing=external&return=setup',
      ],
      ['Create a root', '/issuers/register?type=Root&return=setup'],
      ['Import a CA', '/issuers/import?return=setup'],
    ]);
    expect(links(el, 'policy')).toEqual([
      ['Approvals', '/org/approvals?return=setup'],
      ['Members', '/org/members?return=setup'],
    ]);
    expect(el.querySelector('.setup-done')).toBeNull();
    // the ceremonies that wait, by status: found however many have ended since
    expect(api.ca.listCeremonies.mock.calls.map(([req]) => req)).toEqual([
      { ProjectID: '', Status: CeremonyStatus_Enum.Pending, Limit: 100, Cursor: 'initial' },
      { ProjectID: '', Status: CeremonyStatus_Enum.Approved, Limit: 100, Cursor: 'initial' },
      { ProjectID: '', Status: CeremonyStatus_Enum.Failed, Limit: 100, Cursor: 'initial' },
    ]);

    // the usual production case: the key here, the certificate from the parent tier
    const content = el.querySelector<HTMLElement>('mat-sidenav-content')!;
    content.scrollTop = 450;
    click(el, '.step-authority .step-actions a');
    await flush(h);
    expect(url()).toBe('/issuers/register?type=Issuing&signing=external&return=setup');
    expect(content.scrollTop).toBe(0);
    expect(texts(el, '.setup-return')).toEqual(['Back to Setup guide']);
  });

  it('keeps a way back through the organization tabs and ignores unknown return targets', async () => {
    const h = await open('/issuers/setup');
    const el = page(h);
    click(el, '.step-org .step-actions a');
    await flush(h);
    expect(url()).toBe('/org/general?return=setup');
    click(el, 'a[mat-tab-link][href^="/org/projects"]');
    await flush(h);
    expect(url()).toBe('/org/projects?return=setup');
    click(el, '.setup-return');
    await flush(h);
    expect(url()).toBe('/issuers/setup');
    expect(el.querySelector('.setup-return')).toBeNull();
    await h.navigateByUrl('/org/projects?return=https://example.com');
    await flush(h);
    expect(el.querySelector('.setup-return')).toBeNull();
  });

  it('follows the ceremony and the request of the first issuer', async () => {
    api.ca.issuers = [];
    api.ca.profiles = [];
    api.ca.policy = { ...api.ca.policy, Approvals: 2 };
    await api.ca.createCeremony({
      IssuerKey: { Label: 'issuing', Subject: { CommonName: 'Acme Issuing CA' } },
    });
    api.ca.listCeremonies.mockResolvedValueOnce(
      CeremoniesResponse.create({ NextPage: { Cursor: 'pending-2' } }),
    );
    const h = await open('/issuers/setup');
    const el = page(h);
    expect(chips(el)[3]).toBe('Waiting');
    expect(texts(el, '.step-authority .step-summary')).toEqual([
      'The ceremony issuing waits for approvals (1 of 2).',
    ]);
    expect(texts(el, '.step-policy .step-summary')).toEqual([
      '2 approvals: a key operation waits for 2 people, the requester among them.',
    ]);
    expect(links(el, 'authority')).toEqual([
      ['Open the ceremony', '/ceremonies/cm10?return=setup'],
      ['Ceremonies', '/ceremonies?return=setup'],
    ]);

    // approved by a second person and executed elsewhere: the issuer waits for its certificate
    api.ca.caller = { id: '43', email: 'user2@trustyca.io' };
    await api.ca.approveCeremony({ ID: 'cm10', Digest: api.ca.ceremonies[0].Digest });
    await api.ca.executeCeremony({ ID: 'cm10' });
    click(el, '.refresh-button');
    await flush(h);
    const made = api.ca.issuers[0];
    expect(texts(el, '.step-authority .step-summary')).toEqual([
      'issuing has its key and waits for its certificate.',
    ]);
    expect(links(el, 'authority')).toEqual([
      ['Open the request', `/issuers/${made.ID}/chain?return=setup`],
    ]);
    click(el, '.step-authority .step-actions a');
    await flush(h);
    expect(url()).toBe(`/issuers/${made.ID}/chain?return=setup`);
    expect(el.querySelector('.csr-digest')).not.toBeNull();
  });

  it('refreshes a second approval without executing the root or completing the next tier', async () => {
    const tenant = TestBed.inject(TenantStore);
    tenant.selectProject('p1');
    api.ca.issuers = [];
    api.ca.profiles = [];
    api.ca.policy = { ...api.ca.policy, Approvals: 2 };
    const c = await api.ca.createCeremony({
      ProjectID: 'p1',
      IssuerKey: {
        ProjectID: 'p1',
        Label: 'offline-root',
        Type: AuthorityType_Enum.Root,
        Subject: { CommonName: 'Offline Root' },
        Profile: 'root_ca',
      },
    });
    const h = await open('/issuers/setup');
    const el = page(h);
    const summary = () => texts(el, '.step-authority .step-summary')[0];
    expect(summary()).toContain('waits for approvals (1 of 2)');

    const owner = api.ca.caller;
    api.ca.caller = { id: '43', email: 'bob@example.com' };
    await api.ca.approveCeremony({ ID: c.ID, ProjectID: 'p1', Digest: c.Digest });
    api.ca.caller = owner;
    click(el, '.refresh-button');
    await flush(h);
    expect(summary()).toContain('approved and waits to be executed');
    click(el, '.step-authority .step-actions a');
    await flush(h);
    expect(url()).toBe(`/ceremonies/${c.ID}?project=p1&return=setup`);
    expect(texts(el, '.approvals-tag')).toEqual(['2 of 2 approvals']);
    expect(api.ca.executeCeremony).not.toHaveBeenCalled();
    click(el, '.execute-button');
    await flush(h);
    click(document.querySelector('app-confirm-dialog'), '.confirm-button');
    await flush(h);
    expect(api.ca.executeCeremony).toHaveBeenCalledWith({ ID: c.ID, ProjectID: 'p1' });
    await h.navigateByUrl('/issuers/setup');
    await flush(h);
    expect(summary()).toContain('offline-root');
    tenant.selectProject('p2');
    await flush(h);
    expect(summary()).toBe('No certification authority yet.');
    expect(texts(el, '.step-policy .step-summary')[0]).toContain('2 approvals');
  });

  it('shows an organization that issues certificates as set up', async () => {
    api.ca.getSummary.mockResolvedValue(
      SummaryResponse.create({
        Certificates: [
          { Status: CertificateStatus_Enum.Active, Count: 4 },
          { Status: CertificateStatus_Enum.Revoked, Count: 1 },
        ],
      }),
    );
    api.ca.certificates = [certificate({ ID: 'c9', Label: 'web', Pem: X509_EC_LEAF_PEM })];
    const h = await open('/issuers/setup');
    const el = page(h);
    expect(api.ca.listCertificates).toHaveBeenCalledWith({
      ProjectID: '',
      Limit: 50,
      Cursor: 'initial',
    });
    expect(chips(el)).toEqual(['Done', 'Done', 'Done', 'Done', 'Done', 'Done']);
    expect(el.querySelector('.setup-done')?.textContent).toContain('The organization is set up');
    expect(el.querySelector('.setup-done')?.textContent).toContain('verifies no chain');
    expect(texts(el, '.step-authority .step-summary')).toEqual([
      '2 issuers sign: issuing, payments-root.',
    ]);
    // the Pending issuer of the organization still waits
    expect(texts(el, '.step-authority .step-notes li')).toEqual([
      'external has its key and waits for its certificate.',
    ]);
    expect(texts(el, '.step-profiles .step-summary')).toEqual([
      '2 profiles to issue certificates with: server, client.',
    ]);
    expect(texts(el, '.step-certificate .step-summary')).toEqual([
      'An end-entity certificate was issued: web.',
    ]);
    expect(links(el, 'certificate')).toEqual([
      ['Open the certificate', '/certificates/c9?return=setup'],
      ['Certificates', '/certificates?return=setup'],
    ]);
  });

  it('is not set up by the count of the summary, nor by the certificate of a CA below', async () => {
    // the records of an organization that keeps its tiers: what its CAs signed for each other
    api.ca.getSummary.mockResolvedValue(
      SummaryResponse.create({
        Certificates: [{ Status: CertificateStatus_Enum.Active, Count: 2 }],
      }),
    );
    api.ca.certificates = [
      certificate({ ID: 'c1', Subject: 'CN=Acme L2 CA', Pem: X509_CA_PEM }),
      certificate({ ID: 'c2', Subject: 'CN=Acme L1 CA', Pem: X509_CA_PEM }),
    ];
    const h = await open('/issuers/setup');
    const el = page(h);
    expect(texts(el, '.step-certificate app-status-chip')).toEqual(['Next']);
    expect(el.querySelector('.setup-done')).toBeNull();
    expect(texts(el, '.step-certificate .step-summary')).toEqual([
      'No end-entity certificate issued yet.',
    ]);
    expect(texts(el, '.step-certificate .step-notes li').join(' ')).toContain(
      '2 certificate records are of a CA',
    );
    expect(links(el, 'certificate')[0]).toEqual([
      'Issue certificate',
      '/certificates/issue?project=&profile=server&return=setup',
    ]);
  });

  it('reads the records of the selected project, and says when there are older ones', async () => {
    TestBed.inject(TenantStore).selectProject('p1');
    api.ca.listCertificates.mockResolvedValueOnce(
      CertificatesResponse.create({
        // p1 has a root alone: a tier that signs CA requests, which this record is not
        Certificates: [certificate({ ID: 'c1', ProjectID: 'p1', Pem: X509_EC_LEAF_PEM })],
        NextPage: { Cursor: 'older' },
      }),
    );
    const el = page(await open('/issuers/setup'));
    expect(api.ca.listCertificates).toHaveBeenCalledWith({
      ProjectID: 'p1',
      Limit: 50,
      Cursor: 'initial',
    });
    expect(texts(el, '.step-certificate .step-summary')).toEqual(['No CA request signed yet.']);
    expect(el.textContent).toContain('Only the newest 1 record was read');
  });

  it('does not guess for a caller who may not list the certificates', async () => {
    api.auth.scope = callerScope(
      Role_Enum.Viewer,
      VIEWER_METHODS.filter((m) => m !== '/pb.CA/ListCertificates'),
    );
    signIn(api.user, 'org1', 'Viewer');
    api.ca.getSummary.mockResolvedValue(
      SummaryResponse.create({
        Certificates: [{ Status: CertificateStatus_Enum.Active, Count: 3 }],
      }),
    );
    const el = page(await open('/issuers/setup'));
    expect(api.ca.listCertificates).not.toHaveBeenCalled();
    expect(texts(el, '.step-certificate app-status-chip')).toEqual(['Next']);
    expect(texts(el, '.step-certificate .step-summary')).toEqual([
      '3 certificate records, which your role does not list: the guide cannot tell what they are.',
    ]);
  });

  it('sends who has an issuer and a profile to the issue page, with what it resolved', async () => {
    const h = await open('/issuers/setup');
    const el = page(h);
    expect(texts(el, '.step-certificate app-status-chip')).toEqual(['Next']);
    expect(links(el, 'certificate')).toEqual([
      ['Issue certificate', '/certificates/issue?project=&profile=server&return=setup'],
      ['Certificates', '/certificates?return=setup'],
    ]);
  });

  it('switches tiers without carrying over a sibling project’s authority or approval count', async () => {
    const tenant = TestBed.inject(TenantStore);
    tenant.selectProject('p1');
    api.ca.profiles = [];
    api.ca.issuers = api.ca.issuers.filter((i) => i.ProjectID === 'p1');
    const h = await open('/issuers/setup');
    const el = page(h);
    expect(chips(el)[3]).toBe('Done');
    expect(el.textContent).toContain('Subordinate CA profiles');
    expect(api.ca.getSummary).toHaveBeenCalledWith({ ProjectID: 'p1' });
    expect(api.ca.getPolicy).toHaveBeenCalledWith({ ProjectID: 'p1' });
    api.ca.policy = { ...api.ca.policy, Approvals: 2 };
    await api.ca.createCeremony({ ProjectID: 'p2', IssuerKey: { ProjectID: 'p2', Label: 'l1' } });
    tenant.selectProject('p2');
    await flush(h);
    expect(api.ca.listCeremonies).toHaveBeenCalledWith(
      expect.objectContaining({ ProjectID: 'p2' }),
    );
    expect(chips(el)[3]).toBe('Waiting');
    expect(el.textContent).toContain('waits for approvals (1 of 2)');
    expect(links(el, 'authority')[0]).toEqual([
      'Open the ceremony',
      '/ceremonies/cm10?project=p2&return=setup',
    ]);
    click(el, '.step-authority .step-actions a');
    await flush(h);
    expect(url()).toBe('/ceremonies/cm10?project=p2&return=setup');
    expect(api.ca.executeCeremony).not.toHaveBeenCalled();
  });

  it('shows a Viewer the steps without the links it may not follow', async () => {
    api.ca.issuers = [];
    api.auth.scope = callerScope(
      Role_Enum.Viewer,
      VIEWER_METHODS.filter((m) => m !== '/pb.CA/GetPolicy'),
    );
    const h = await open('/issuers/setup');
    const el = page(h);
    expect(chips(el)[3]).toBe('Next');
    expect(links(el, 'authority')).toEqual([]);
    expect(api.ca.getPolicy).not.toHaveBeenCalled();
    expect(texts(el, '.step-policy .step-summary')).toEqual([
      'Your role in the organization does not read the approval policy: an Owner knows how many approvals a key operation needs.',
    ]);
    // the page of the policy is not offered to who cannot read it
    expect(links(el, 'policy')).toEqual([]);
  });

  it('shows the unavailable state when the CA does not answer and tries again', async () => {
    api.ca.listIssuers.mockRejectedValueOnce(
      new CaUnavailableError(new RpcError('CA is not available', 'UNAVAILABLE')),
    );
    const h = await open('/issuers/setup');
    const el = page(h);
    expect(el.querySelector('app-ca-unavailable')).not.toBeNull();
    expect(el.querySelector('.setup-steps')).toBeNull();
    click(el, 'app-ca-unavailable button');
    await flush(h);
    expect(texts(el, '.setup-step h3').length).toBe(6);
  });
});
