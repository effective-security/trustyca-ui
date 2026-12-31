import { CeremonyStatus_Enum, CeremonyType_Enum } from 'src/services/trustyca/protogen/pkix';
import { AuthorityType_Enum, IssuerStatus_Enum } from 'src/services/trustyca/protogen/pkix';
import { ItemStatus_Enum } from 'src/services/trustyca/protogen/types';
import {
  approval,
  ceremony,
  certificate,
  issuer,
  LEAF_PEM,
  profile,
  upstreamIssuer,
} from '../../testing/fake-ca';
import {
  X509_CA_PEM,
  X509_EC_LEAF_PEM,
  X509_OCSP_PEM,
  X509_RSA_LEAF_PEM,
} from '../../testing/x509-fixtures';
import { SetupInput, SetupStepKey, recordKind, setupComplete, setupSteps } from './setup.model';

const input = (over: Partial<SetupInput> = {}): SetupInput => ({
  orgName: 'Acme',
  scopeName: (projectId) => (projectId ? `Payments (${projectId})` : 'Organization'),
  projectId: '',
  projects: 0,
  approvals: 1,
  issuers: [],
  ceremonies: [],
  profiles: [],
  certificates: 0,
  ...over,
});
const step = (over: Partial<SetupInput>, key: SetupStepKey) => {
  const found = setupSteps(input(over)).find((s) => s.key === key);
  if (!found) {
    throw new Error(`no step ${key}`);
  }
  return found;
};
/** The link of the certificate step to the issue page, when it has one */
const issue = (over: Partial<SetupInput>) =>
  step(over, 'certificate').actions.find((a) => a.label === 'Issue certificate');
const states = (over: Partial<SetupInput> = {}) =>
  Object.fromEntries(setupSteps(input(over)).map((s) => [s.key, s.state]));
const pending = issuer({ ID: 'i3', Label: 'issuing', Status: IssuerStatus_Enum.Pending });

describe('setup guide model', () => {
  it('starts a new organization at its authority, with the three ways to get one', () => {
    const steps = setupSteps(input());
    expect(steps.map((s) => s.key)).toEqual([
      'org',
      'policy',
      'projects',
      'authority',
      'profiles',
      'certificate',
    ]);
    expect(states()).toEqual({
      org: 'done',
      policy: 'done',
      projects: 'done',
      authority: 'current',
      profiles: 'todo',
      certificate: 'todo',
    });
    expect(steps.filter((s) => s.optional).map((s) => s.key)).toEqual(['policy', 'projects']);
    const authority = step({}, 'authority');
    expect(authority.summary).toBe('No certification authority yet.');
    expect(authority.notes.join(' ')).toContain('root_ca');
    expect(authority.notes.join(' ')).toContain('ocsp');
    expect(authority.actions).toEqual([
      {
        label: 'Request an issuing CA',
        commands: ['/issuers', 'register'],
        queryParams: { type: 'Issuing', signing: 'external' },
        requires: ['/pb.CA/CreateCeremony', '/pb.CA/RegisterIssuer'],
      },
      {
        label: 'Request an intermediate CA',
        commands: ['/issuers', 'register'],
        queryParams: { type: 'Intermediate', signing: 'external' },
        requires: ['/pb.CA/CreateCeremony', '/pb.CA/RegisterIssuer'],
      },
      {
        label: 'Create a root',
        commands: ['/issuers', 'register'],
        queryParams: { type: 'Root' },
        requires: ['/pb.CA/CreateCeremony', '/pb.CA/RegisterIssuer'],
      },
      { label: 'Import a CA', commands: ['/issuers', 'import'], requires: ['/pb.CA/ImportIssuer'] },
    ]);
    expect(setupComplete(steps)).toBe(false);
  });

  it('says what the policy and the projects are, as choices', () => {
    expect(step({}, 'org').summary).toBe('Acme exists, and you are a member.');
    expect(step({ orgName: '' }, 'org').summary).toBe(
      'The organization exists, and you are a member.',
    );
    expect(step({}, 'policy').summary).toBe(
      'One approval: who asks for a key operation also runs it.',
    );
    expect(step({}, 'policy').notes[1]).toContain('require two approvals');
    expect(step({ approvals: 3 }, 'policy').summary).toBe(
      '3 approvals: a key operation waits for 3 people, the requester among them.',
    );
    // a caller that does not read the policy is not told it is one approval
    const unread = step({ approvals: 0 }, 'policy');
    expect(unread.summary).toBe(
      'Your role in the organization does not read the approval policy: an Owner knows how many approvals a key operation needs.',
    );
    expect(unread.notes).toEqual([
      'The approvers hold the Security role; the Owner changes the number.',
    ]);
    expect(unread.actions).toEqual([
      { label: 'Approvals', commands: ['/org', 'approvals'], requires: ['/pb.CA/GetPolicy'] },
      { label: 'Members', commands: ['/org', 'members'], requires: ['/pb.Orgs/GetMembers'] },
    ]);
    expect(step({}, 'projects').summary).toBe(
      'No project: every issuer and every profile belongs to the organization.',
    );
    expect(step({ projects: 1 }, 'projects').summary).toBe('1 project.');
    expect(step({ projects: 2 }, 'projects').summary).toBe('2 projects.');
  });

  it('waits with the ceremony of the first key', () => {
    const waits = ceremony({ ID: 'cm1', Label: 'issuing', Required: 2, Approvals: [approval()] });
    const authority = step({ ceremonies: [waits] }, 'authority');
    expect(authority.state).toBe('waiting');
    expect(authority.summary).toBe('The ceremony issuing waits for approvals (1 of 2).');
    expect(authority.actions[0]).toEqual({
      label: 'Open the ceremony',
      commands: ['/ceremonies', 'cm1'],
      queryParams: {},
    });
    expect(
      step(
        { ceremonies: [ceremony({ Status: CeremonyStatus_Enum.Approved, ProjectID: 'p1' })] },
        'authority',
      ),
    ).toMatchObject({
      summary: 'The ceremony issuing-2 is approved and waits to be executed.',
      actions: [{ queryParams: { project: 'p1' } }, { label: 'Ceremonies' }],
    });
    expect(
      step({ ceremonies: [ceremony({ Status: CeremonyStatus_Enum.Failed })] }, 'authority').summary,
    ).toBe('The ceremony issuing-2 failed and can be executed again.');
    // a ceremony that is over, or that leads to no issuer, does not count
    expect(
      states({ ceremonies: [ceremony({ Status: CeremonyStatus_Enum.Rejected })] }),
    ).toMatchObject({ authority: 'current' });
    expect(
      states({ ceremonies: [ceremony({ Type: CeremonyType_Enum.PolicyChange })] }),
    ).toMatchObject({ authority: 'current' });
    // one whose time passed while the answer travelled waits for nothing
    expect(states({ ceremonies: [ceremony({ ExpiresAt: '2026-01-01T00:00:00Z' })] })).toMatchObject(
      { authority: 'current' },
    );
  });

  it('waits with a Pending issuer for the certificate of the parent tier', () => {
    const authority = step({ issuers: [pending, upstreamIssuer()] }, 'authority');
    expect(authority.state).toBe('waiting');
    expect(authority.summary).toBe('issuing has its key and waits for its certificate.');
    expect(authority.notes[0]).toContain('SHA-256 of the request');
    expect(authority.notes[1]).toContain('trustyca ca issuer sign');
    expect(authority.actions).toEqual([
      { label: 'Open the request', commands: ['/issuers', 'i3', 'chain'] },
    ]);
    // its activation asked for: the ceremony is the next thing to open
    const activation = ceremony({
      ID: 'cm2',
      Type: CeremonyType_Enum.IssuerActivation,
      Label: 'issuing',
      Status: CeremonyStatus_Enum.Approved,
    });
    const asked = step({ issuers: [pending], ceremonies: [activation] }, 'authority');
    expect(asked.notes.at(-1)).toBe('The ceremony issuing is approved and waits to be executed.');
    expect(asked.actions.map((a) => a.label)).toEqual(['Open the request', 'Open the ceremony']);
  });

  it('moves on to the profiles once an issuer signs, and names what still waits', () => {
    const over = { issuers: [issuer(), issuer({ ID: 'i9', Label: 'second' }), pending] };
    expect(states(over)).toMatchObject({
      authority: 'done',
      profiles: 'current',
      certificate: 'todo',
    });
    const authority = step(over, 'authority');
    expect(authority.summary).toBe('2 issuers sign: issuing, second.');
    expect(authority.notes).toEqual([
      'issuing has its key and waits for its certificate.',
      'issuing · Organization · Active · ID i1',
      'issuing · Organization · Pending · ID i3',
    ]);
    // a renewed label: the retired generation holds it no more, and is not told apart
    const retired = issuer({ ID: 'i0', Status: IssuerStatus_Enum.Archived });
    expect(step({ issuers: [...over.issuers, retired] }, 'authority').notes).toEqual(
      authority.notes,
    );
    expect(step({ issuers: [issuer(), retired] }, 'authority').notes).toEqual([]);
    expect(step({ issuers: [issuer()] }, 'authority').summary).toBe('1 issuer signs: issuing.');
    // an upstream CA, an archived and a destroyed issuer sign nothing
    expect(
      states({
        issuers: [
          upstreamIssuer(),
          issuer({ Status: IssuerStatus_Enum.Archived }),
          issuer({ Status: IssuerStatus_Enum.Destroyed }),
        ],
      }),
    ).toMatchObject({ authority: 'current' });
  });

  it('says what is left of an authority that signs no more', () => {
    const retired = step(
      {
        issuers: [
          issuer({ Label: 'old-issuing', Status: IssuerStatus_Enum.Archived }),
          issuer({ ID: 'i8', Label: 'older', Status: IssuerStatus_Enum.Destroyed }),
          upstreamIssuer(),
        ],
      },
      'authority',
    );
    expect(retired.state).toBe('current');
    expect(retired.summary).toBe(
      'No issuer signs any more: old-issuing, older are archived or destroyed.',
    );
    expect(retired.notes[0]).toBe(
      'The organization keeps the 1 certificate of an upstream CA, and no issuer under it.',
    );
    expect(retired.notes.length).toBe(5);
    expect(
      step({ issuers: [issuer({ Status: IssuerStatus_Enum.Archived })] }, 'authority').summary,
    ).toBe('No issuer signs any more: issuing is archived or destroyed.');
    const upstreamOnly = step(
      { issuers: [upstreamIssuer(), upstreamIssuer({ ID: 'u2' })] },
      'authority',
    );
    expect(upstreamOnly.summary).toBe('No certification authority yet.');
    expect(upstreamOnly.notes[0]).toBe(
      'The organization keeps the 2 certificates of upstream CAs, and no issuer under them.',
    );
  });

  it('counts the profiles a certificate is issued with, not the CA ones', () => {
    const ca = profile({ Label: 'tenant_ca', CAConstraint: { IsCA: true, MaxPathLen: 0 } });
    const off = profile({ Label: 'old', Status: ItemStatus_Enum.Inactive });
    expect(states({ issuers: [issuer()], profiles: [ca, off] })).toMatchObject({
      profiles: 'current',
      certificate: 'todo',
    });
    const over = { issuers: [issuer()], profiles: [ca, profile(), profile({ Label: 'client' })] };
    expect(states(over)).toMatchObject({ profiles: 'done', certificate: 'current' });
    expect(step(over, 'profiles').summary).toBe(
      '2 profiles to issue certificates with: server, client.',
    );
    // the issue page opens with what the guide resolved
    expect(issue(over)).toEqual({
      label: 'Issue certificate',
      commands: ['/certificates', 'issue'],
      queryParams: { project: '', profile: 'server' },
      requires: ['/pb.CA/SignCertificate'],
    });
    expect(issue({})).toBeUndefined();
    // a profile of a project names it, and one of any issuer names an issuer that signs there
    const scoped = profile({ Label: 'pay-server', ProjectID: 'p1', IssuerLabel: '*' });
    expect(
      issue({
        issuers: [
          issuer({ ID: 'i7', Label: 'other', ProjectID: 'p2' }),
          issuer({ ID: 'i9', Label: 'denied', ProjectID: 'p1' }),
          issuer({
            ID: 'i8',
            Label: 'pay-issuing',
            ProjectID: 'p1',
            Config: { AllowedProfiles: ['pay-server'] },
          }),
        ],
        profiles: [scoped],
      })?.queryParams,
    ).toEqual({ project: 'p1', profile: 'pay-server', issuer: 'pay-issuing' });
    expect(issue({ profiles: [scoped] })).toBeUndefined();
    expect(states({ profiles: [profile()] })).toMatchObject({
      authority: 'current',
      profiles: 'todo',
      certificate: 'todo',
    });
  });

  it('resolves both labels in the selected project before checking status and binding', () => {
    const base = { projectId: 'l2', issuers: [issuer()], profiles: [profile()] };
    expect(issue(base)?.queryParams).toEqual({ project: 'l2', profile: 'server' });
    for (const over of [
      { issuers: [issuer({ ProjectID: 'l1' })] },
      { issuers: [issuer(), issuer({ ProjectID: 'l2', Status: IssuerStatus_Enum.Pending })] },
      { profiles: [profile(), profile({ ProjectID: 'l2', Status: ItemStatus_Enum.Inactive })] },
      { profiles: [profile({ IssuerLabel: '*' })] },
      {
        profiles: [profile({ Label: 'ocsp', Usages: ['ocsp signing'], IssuerLabel: '*' })],
        issuers: [issuer({ Config: { AllowedProfiles: ['ocsp'] } })],
      },
    ]) {
      expect(issue({ ...base, ...over })).toBeUndefined();
    }
    // a label is a parameter of the link, not a text to quote
    expect(
      issue({ ...base, profiles: [profile({ Label: '$(echo unsafe)' })] })?.queryParams,
    ).toEqual({ project: 'l2', profile: '$(echo unsafe)' });
  });

  it('offers a signing ceremony on a parent tier and resumes its pending reviews', () => {
    const over = {
      projectId: 'root',
      issuers: [
        issuer({ ID: 'root-id', Label: 'root', Type: AuthorityType_Enum.Root, ProjectID: 'root' }),
      ],
      profiles: [
        profile({
          Label: 'l1_ca',
          IssuerLabel: 'root',
          ProjectID: 'root',
          CAConstraint: { IsCA: true },
        }),
      ],
      ceremonies: [
        ceremony({ ID: 'sign', ProjectID: 'root', Type: CeremonyType_Enum.IssuerCertificate }),
        ceremony({ ID: 'change', ProjectID: 'root', Type: CeremonyType_Enum.PolicyChange }),
      ],
    };
    expect(step(over, 'certificate').state).toBe('waiting');
    expect(step(over, 'certificate').actions[0]).toMatchObject({
      commands: ['/ceremonies', 'sign'],
      queryParams: { project: 'root' },
    });
    expect(step(over, 'policy').state).toBe('waiting');
    expect(step(over, 'policy').actions[0].commands).toEqual(['/ceremonies', 'change']);
    expect(step({ ...over, ceremonies: [] }, 'certificate').actions[0].commands).toEqual([
      '/issuers',
      'root-id',
      'sign',
    ]);
    // a parent tier signs CA requests, not certificates of its own
    expect(issue(over)).toBeUndefined();
    expect(issue({ ...over, ceremonies: [] })).toBeUndefined();
    expect(
      step(
        {
          ...over,
          profiles: [profile({ Label: 'root_ca', IssuerLabel: '*', CAConstraint: { IsCA: true } })],
        },
        'profiles',
      ).state,
    ).toBe('current');
  });

  describe('the last step', () => {
    /** An issuing tier with an issuer and a profile: only the certificate is left */
    const tier = { issuers: [issuer()], profiles: [profile()] };
    const leaf = certificate({ ID: 'c7', Label: 'web', Pem: X509_EC_LEAF_PEM });
    const subordinate = certificate({
      ID: 'c2',
      Subject: 'CN=Acme L2 CA, O=Acme',
      Profile: 'issuing_ca',
      Pem: X509_CA_PEM,
    });
    const responder = certificate({ ID: 'c3', Profile: 'ocsp', Pem: X509_OCSP_PEM });
    /** A parent tier: a root with a CA profile */
    const parent = {
      projectId: 'root',
      issuers: [
        issuer({ ID: 'root-id', Label: 'root', Type: AuthorityType_Enum.Root, ProjectID: 'root' }),
      ],
      profiles: [
        profile({
          Label: 'l1_ca',
          IssuerLabel: 'root',
          ProjectID: 'root',
          CAConstraint: { IsCA: true },
        }),
      ],
    };

    it('reads what a certificate record is from the certificate', () => {
      expect(recordKind(X509_EC_LEAF_PEM)).toBe('leaf');
      expect(recordKind(X509_RSA_LEAF_PEM)).toBe('leaf');
      expect(recordKind(X509_CA_PEM)).toBe('ca');
      expect(recordKind(X509_OCSP_PEM)).toBe('responder');
      // a text that is no certificate decides nothing
      expect(recordKind(LEAF_PEM)).toBe('unread');
      expect(recordKind('')).toBe('unread');
    });

    it('is complete with the first end-entity certificate, named by its label', () => {
      const over = { ...tier, certificates: 1, issued: [leaf] };
      const steps = setupSteps(input(over));
      expect(steps.every((s) => s.state === 'done')).toBe(true);
      expect(setupComplete(steps)).toBe(true);
      const last = step(over, 'certificate');
      expect(last.summary).toBe('An end-entity certificate was issued: web.');
      expect(last.actions).toEqual([
        { label: 'Open the certificate', commands: ['/certificates', 'c7'] },
        { label: 'Certificates', commands: ['/certificates'] },
      ]);
      // once a certificate exists the step is done: the Certificates page has the action
      expect(issue(over)).toBeUndefined();
      // by its subject when it has no label
      expect(
        step({ ...over, issued: [certificate({ Pem: X509_RSA_LEAF_PEM })] }, 'certificate').summary,
      ).toBe('An end-entity certificate was issued: CN=server.acme.test, O=Acme.');
    });

    it('says issued, never verified', () => {
      const last = step({ ...tier, certificates: 1, issued: [leaf] }, 'certificate');
      expect(last.summary).not.toMatch(/verif|valid/i);
      expect(last.notes).toEqual([
        'The guide reads that it was issued, not that it is valid where it is used: verify it against the root and the intermediates there, as openssl verify does.',
      ]);
    });

    it('does not take the count of the summary for a certificate', () => {
      // a summary that counts records the list does not show: nothing was read to be one
      const counted = { ...tier, certificates: 12, issued: [] };
      expect(step(counted, 'certificate').state).toBe('current');
      expect(step(counted, 'certificate').summary).toBe('No certificate issued yet.');
      expect(setupComplete(setupSteps(input(counted)))).toBe(false);
      expect(issue(counted)).toBeDefined();
    });

    it('does not take the certificate of a subordinate CA for a first certificate', () => {
      // the overview of an organization that keeps its tiers: the root signed the L1, the L1 the L2
      const over = { ...tier, certificates: 2, issued: [subordinate, subordinate] };
      const last = step(over, 'certificate');
      expect(last.state).toBe('current');
      expect(last.summary).toBe('No end-entity certificate issued yet.');
      expect(last.notes).toContain(
        '2 certificate records are of a CA: a certificate signed for a CA below is a record of the project that signed it, and no first certificate.',
      );
      expect(issue(over)).toBeDefined();
      expect(setupComplete(setupSteps(input(over)))).toBe(false);
      // the leaf issued after them completes the step, whatever is around it
      expect(step({ ...over, issued: [subordinate, leaf, subordinate] }, 'certificate').state).toBe(
        'done',
      );
    });

    it('does not take a delegated OCSP responder for a first certificate', () => {
      const last = step({ ...tier, certificates: 1, issued: [responder] }, 'certificate');
      expect(last.state).toBe('current');
      expect(last.notes).toContain(
        '1 certificate record is of an OCSP responder, which serves the CA.',
      );
    });

    it('says what it could not read, and that it read the newest records only', () => {
      const unread = step({ ...tier, certificates: 1, issued: [certificate()] }, 'certificate');
      expect(unread.state).toBe('current');
      expect(unread.notes).toContain(
        'The console could not read 1 certificate record: open the Certificates page to see what it is.',
      );
      const more = step(
        { ...tier, certificates: 80, issued: [subordinate, subordinate], issuedMore: true },
        'certificate',
      );
      expect(more.state).toBe('current');
      expect(more.notes).toContain(
        'Only the newest 2 records were read: the Certificates page has the older ones.',
      );
    });

    it('does not guess for a caller who reads the count and not the records', () => {
      const last = step({ ...tier, certificates: 3 }, 'certificate');
      expect(last.state).toBe('current');
      expect(last.summary).toBe(
        '3 certificate records, which your role does not list: the guide cannot tell what they are.',
      );
      expect(step({ ...tier, certificates: 0 }, 'certificate').summary).toBe(
        'No certificate issued yet.',
      );
    });

    it('is done on a parent tier once a CA certificate was signed there, not activated', () => {
      expect(step(parent, 'certificate').title).toBe('Sign a CA request');
      expect(step({ ...parent, issued: [] }, 'certificate').state).toBe('current');
      expect(step({ ...parent, issued: [] }, 'certificate').summary).toBe(
        'No CA request signed yet.',
      );
      // an end-entity certificate is not what a parent tier is for
      expect(step({ ...parent, certificates: 1, issued: [leaf] }, 'certificate').state).toBe(
        'current',
      );
      const over = { ...parent, certificates: 1, issued: [subordinate] };
      const last = step(over, 'certificate');
      expect(last.state).toBe('done');
      expect(last.summary).toBe('A CA certificate was signed here: CN=Acme L2 CA, O=Acme.');
      expect(last.notes[0]).toBe(
        'The record says that the certificate was signed, not that the tier below activated its CA with it: that shows on the issuer of that tier.',
      );
      expect(last.actions.map((a) => a.commands)).toEqual([
        ['/certificates', 'c2'],
        ['/issuers', 'root-id', 'sign'],
      ]);
      expect(setupComplete(setupSteps(input(over)))).toBe(true);
    });
  });
});
