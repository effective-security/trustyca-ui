import { Ceremony } from 'src/services/trustyca/protogen/ca';
import {
  CeremonyStatus_Enum,
  CeremonyType_Enum,
  CertProfile,
  Issuer,
  IssuerStatus_Enum,
} from 'src/services/trustyca/protogen/pkix';
import { ItemStatus_Enum } from 'src/services/trustyca/protogen/types';
import { approvalsText, ceremonyLink, isExpired, isOpen } from '../ceremonies/ceremony.model';
import { ANY_ISSUER } from '../profiles/profile.model';

/** Where a step stands: done, the one to do next, waiting for someone, or to do later */
export type StepState = 'done' | 'current' | 'waiting' | 'todo';

/** A link of a step, shown to the callers that hold every method it needs */
export interface SetupAction {
  readonly label: string;
  readonly commands: readonly string[];
  readonly queryParams?: Readonly<Record<string, string>>;
  readonly requires?: readonly string[];
}

export type SetupStepKey = 'org' | 'policy' | 'projects' | 'authority' | 'profiles' | 'certificate';

/** One step of the onboarding, as the guide shows it */
export interface SetupStep {
  readonly key: SetupStepKey;
  readonly title: string;
  readonly state: StepState;
  /** True for a step the organization may leave as it is */
  readonly optional: boolean;
  /** What is there, in a sentence */
  readonly summary: string;
  /** What the step is for, or what to do next */
  readonly notes: readonly string[];
  /** A command of the CLI that does the step, when the console has no page for it */
  readonly command?: string;
  readonly actions: readonly SetupAction[];
}

/** What the guide reads of the organization */
export interface SetupInput {
  readonly orgName: string;
  /** The projects of the organization that are in use */
  readonly projects: number;
  /** The approvals a key operation needs; 0 when the caller cannot read the policy */
  readonly approvals: number;
  readonly issuers: readonly Issuer[];
  /** The ceremonies that wait: Pending, Approved or Failed */
  readonly ceremonies: readonly Ceremony[];
  readonly profiles: readonly CertProfile[];
  /** The certificates the organization has issued, of every status */
  readonly certificates: number;
}

const CEREMONY = '/pb.CA/CreateCeremony';
/** The ceremonies that lead to an issuer */
const AUTHORITY_CEREMONIES: readonly CeremonyType_Enum[] = [
  CeremonyType_Enum.IssuerKey,
  CeremonyType_Enum.IssuerImport,
  CeremonyType_Enum.IssuerActivation,
];

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const labels = (rows: readonly { Label: string }[]) => rows.map((r) => r.Label).join(', ');

/** What a ceremony that is open waits for */
function waitsFor(c: Ceremony): string {
  switch (c.Status) {
    case CeremonyStatus_Enum.Pending:
      return `waits for approvals (${approvalsText(c)})`;
    case CeremonyStatus_Enum.Failed:
      return 'failed and can be executed again';
    default:
      return 'is approved and waits to be executed';
  }
}

function ceremonyAction(c: Ceremony): SetupAction {
  const link = ceremonyLink(c);
  return { label: 'Open the ceremony', commands: link.commands, queryParams: link.queryParams };
}

function policyStep(input: SetupInput): SetupStep {
  const unread = input.approvals === 0;
  const one = input.approvals === 1;
  return {
    key: 'policy',
    title: 'People and approvals',
    state: 'done',
    optional: true,
    summary: unread
      ? 'Your role in the organization does not read the approval policy: an Owner knows how many approvals a key operation needs.'
      : one
        ? 'One approval: who asks for a key operation also runs it.'
        : `${input.approvals} approvals: a key operation waits for ${input.approvals} people, the requester among them.`,
    notes: one
      ? [
          'Invite the people who run and approve the key operations, and give the approvers the Security role.',
          'For production, require two approvals or more before the first key is made.',
        ]
      : ['The approvers hold the Security role; the Owner changes the number.'],
    actions: [
      { label: 'Approvals', commands: ['/org', 'approvals'], requires: ['/pb.CA/GetPolicy'] },
      { label: 'Members', commands: ['/org', 'members'], requires: ['/pb.Orgs/GetMembers'] },
    ],
  };
}

function projectsStep(input: SetupInput): SetupStep {
  return {
    key: 'projects',
    title: 'Projects',
    state: 'done',
    optional: true,
    summary:
      input.projects === 0
        ? 'No project: every issuer and every profile is org-wide.'
        : `${plural(input.projects, 'project', 'projects')}.`,
    notes: [
      'A project keeps the issuers, the profiles and the members of one tier or of one use apart: root-certs and l1-certs for the tiers the organization keeps here, one per product for the certificates.',
    ],
    actions: [{ label: 'Projects', commands: ['/org', 'projects'] }],
  };
}

function authorityStep(input: SetupInput): SetupStep {
  const base = { key: 'authority', title: 'Certification authority', optional: false } as const;
  const active = input.issuers.filter((i) => i.Status === IssuerStatus_Enum.Active);
  const pending = input.issuers.filter((i) => i.Status === IssuerStatus_Enum.Pending);
  const open = input.ceremonies.filter(
    (c) => isOpen(c) && !isExpired(c) && AUTHORITY_CEREMONIES.includes(c.Type),
  );
  // what is left of an authority that signs no more, and what is above one kept elsewhere
  const retired = input.issuers.filter(
    (i) => i.Status === IssuerStatus_Enum.Archived || i.Status === IssuerStatus_Enum.Destroyed,
  );
  const upstream = input.issuers.filter((i) => i.Status === IssuerStatus_Enum.External);
  const waiting = [
    ...pending.map((i) => `${i.Label} has its key and waits for its certificate.`),
    ...open.map((c) => `The ceremony ${c.Label} ${waitsFor(c)}.`),
  ];
  if (active.length > 0) {
    return {
      ...base,
      state: 'done',
      summary: `${plural(active.length, 'issuer signs', 'issuers sign')}: ${labels(active)}.`,
      notes: waiting,
      actions: [{ label: 'Issuers', commands: ['/issuers'] }],
    };
  }
  if (pending.length > 0) {
    const [first] = pending;
    return {
      ...base,
      state: 'waiting',
      summary: `${first.Label} has its key and waits for its certificate.`,
      notes: [
        'Take its signing request and the SHA-256 of the request to the tier that has the parent key.',
        'That tier signs it: an organization of this service with Sign CA request on the page of its issuer, another instance with trustycactl ca issuer sign, an offline CA in a signing session of xpkitui.',
        'Bring back the certificate, the chain and the root, and activate the issuer with them.',
        ...open.map((c) => `The ceremony ${c.Label} ${waitsFor(c)}.`),
      ],
      actions: [
        { label: 'Open the request', commands: ['/issuers', first.ID, 'chain'] },
        ...open.slice(0, 1).map(ceremonyAction),
      ],
    };
  }
  if (open.length > 0) {
    const [first] = open;
    return {
      ...base,
      state: 'waiting',
      summary: `The ceremony ${first.Label} ${waitsFor(first)}.`,
      notes: waiting.slice(1),
      actions: [ceremonyAction(first), { label: 'Ceremonies', commands: ['/ceremonies'] }],
    };
  }
  return {
    ...base,
    state: 'current',
    summary:
      retired.length > 0
        ? `No issuer signs any more: ${labels(retired)} ${retired.length === 1 ? 'is' : 'are'} archived or destroyed.`
        : 'No certification authority yet.',
    notes: [
      ...(upstream.length > 0
        ? [
            `The organization keeps the ${plural(upstream.length, 'certificate of an upstream CA', 'certificates of upstream CAs')}, and no issuer under ${upstream.length === 1 ? 'it' : 'them'}.`,
          ]
        : []),
      'An issuing CA under a parent kept elsewhere: its key is made here, its request goes to the parent tier as a file, and the certificate that comes back activates it. The usual case for production, where the root and the L1 are offline.',
      'A root of this organization, then the CAs it signs: for a tier the organization keeps in this service, or for development.',
      'An import: a CA whose key already exists in a provider of the deployment, made with xpkitui or hsm-tool.',
    ],
    actions: [
      {
        label: 'Request an issuing CA',
        commands: ['/issuers', 'register'],
        queryParams: { type: 'Issuing', signing: 'external' },
        requires: [CEREMONY, '/pb.CA/RegisterIssuer'],
      },
      {
        label: 'Create a root',
        commands: ['/issuers', 'register'],
        queryParams: { type: 'Root' },
        requires: [CEREMONY, '/pb.CA/RegisterIssuer'],
      },
      {
        label: 'Import a CA',
        commands: ['/issuers', 'import'],
        requires: ['/pb.CA/ImportIssuer'],
      },
    ],
  };
}

/** The profiles a certificate of a person or a service is issued with: not the CA ones */
function endEntityProfiles(profiles: readonly CertProfile[]): CertProfile[] {
  return profiles.filter((p) => !p.CAConstraint?.IsCA && p.Status !== ItemStatus_Enum.Inactive);
}

function profilesStep(input: SetupInput, ready: boolean): SetupStep {
  const usable = endEntityProfiles(input.profiles);
  const done = usable.length > 0;
  return {
    key: 'profiles',
    title: 'Profiles',
    state: done ? 'done' : ready ? 'current' : 'todo',
    optional: false,
    summary: done
      ? `${plural(usable.length, 'profile', 'profiles')} to issue certificates with: ${labels(usable)}.`
      : 'No profile to issue certificates with.',
    notes: done
      ? []
      : [
          'Copy the profiles of the catalog into the organization and bind them to the issuer: server, client, and the delegated OCSP responder when the issuer names one.',
        ],
    actions: [
      { label: 'Profile catalog', commands: ['/profiles', 'catalog'] },
      { label: 'Profiles', commands: ['/profiles'] },
    ],
  };
}

/**
 * The command that signs a first certificate with the profile: its project
 * when it is of one, and an issuer when the profile is bound to none
 */
function signCommand(profile: CertProfile | undefined, issuers: readonly Issuer[]): string {
  const parts = ['trustyca cert sign', `--profile ${profile?.Label ?? '<profile>'}`];
  if (profile?.ProjectID) {
    parts.push(`--project ${profile.ProjectID}`);
  }
  if (profile?.IssuerLabel === ANY_ISSUER) {
    const signer = issuers.find(
      (i) =>
        i.Status === IssuerStatus_Enum.Active &&
        (!i.ProjectID || i.ProjectID === profile.ProjectID) &&
        i.Config?.AllowedProfiles.includes(profile.Label),
    );
    parts.push(`--issuer ${signer?.Label ?? '<issuer>'}`);
  }
  return [...parts, '--csr server.csr', '--out server.pem'].join(' ');
}

function certificateStep(input: SetupInput, ready: boolean): SetupStep {
  const done = input.certificates > 0;
  const [first] = endEntityProfiles(input.profiles);
  return {
    key: 'certificate',
    title: 'First certificate',
    state: done ? 'done' : ready ? 'current' : 'todo',
    optional: false,
    summary: done
      ? `${plural(input.certificates, 'certificate', 'certificates')} issued.`
      : 'No certificate issued yet.',
    notes: done
      ? []
      : [
          'Sign a request with a profile and verify the certificate to the root. The console does not sign certificates yet: use the CLI or the API.',
        ],
    command: done ? undefined : signCommand(first, input.issuers),
    actions: [{ label: 'Certificates', commands: ['/certificates'] }],
  };
}

/**
 * The steps of the onboarding (DESIGN.md section 8.9) with where each
 * stands, derived from what the organization has: nothing is stored, so
 * the guide is right whoever did a step, and with which tool. The
 * organization exists once a person reads this; people, approvals and
 * projects are choices it may leave; the authority, the profiles and the
 * first certificate follow each other.
 */
export function setupSteps(input: SetupInput): SetupStep[] {
  const authority = authorityStep(input);
  const profiles = profilesStep(input, authority.state === 'done');
  const certificate = certificateStep(
    input,
    authority.state === 'done' && profiles.state === 'done',
  );
  return [
    {
      key: 'org',
      title: 'Organization',
      state: 'done',
      optional: false,
      summary: `${input.orgName || 'The organization'} exists, and you are a member.`,
      notes: [],
      actions: [{ label: 'Organization', commands: ['/org'] }],
    },
    policyStep(input),
    projectsStep(input),
    authority,
    profiles,
    certificate,
  ];
}

/** True when every step that is not a choice is done */
export function setupComplete(steps: readonly SetupStep[]): boolean {
  return steps.every((s) => s.optional || s.state === 'done');
}
