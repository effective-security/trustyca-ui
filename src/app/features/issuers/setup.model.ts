import { Ceremony } from 'src/services/trustyca/protogen/ca';
import {
  AuthorityType_Enum,
  CeremonyStatus_Enum,
  CeremonyType_Enum,
  CertProfile,
  Issuer,
  IssuerStatus_Enum,
} from 'src/services/trustyca/protogen/pkix';
import { ItemStatus_Enum } from 'src/services/trustyca/protogen/types';
import { approvalsText, ceremonyLink, isExpired, isOpen } from '../ceremonies/ceremony.model';
import { ANY_ISSUER, byLabelInScope } from '../profiles/profile.model';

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
  /** Empty for the organization overview. */
  readonly projectId: string;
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
  const changes = input.ceremonies.filter((c) => c.Type === CeremonyType_Enum.PolicyChange);
  const unread = input.approvals === 0;
  const one = input.approvals === 1;
  return {
    key: 'policy',
    title: 'People and approvals',
    state: changes.length ? 'waiting' : 'done',
    optional: true,
    summary: unread
      ? 'Your role in the organization does not read the approval policy: an Owner knows how many approvals a key operation needs.'
      : one
        ? 'One approval: who asks for a key operation also runs it.'
        : `${input.approvals} approvals: a key operation waits for ${input.approvals} people, the requester among them.`,
    notes: [
      ...changes.map((c) => `The policy change ${waitsFor(c)}.`),
      ...(one
        ? [
            'Add a second approver before raising the policy. In Members, grant Security at the policy scope. If invited, the approver must sign in first.',
            'For production, require two approvals or more before the first key is made.',
          ]
        : ['The approvers hold the Security role; the Owner changes the number.']),
    ],
    actions: [
      ...changes.slice(0, 1).map(ceremonyAction),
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

function authorityStep(input: SetupInput, parentTier: boolean): SetupStep {
  const base = { key: 'authority', title: 'Certification authority', optional: false } as const;
  const active = input.issuers.filter((i) => i.Status === IssuerStatus_Enum.Active);
  const pending = input.issuers.filter((i) => i.Status === IssuerStatus_Enum.Pending);
  const open = input.ceremonies.filter(
    (c) =>
      AUTHORITY_CEREMONIES.includes(c.Type) ||
      (!parentTier && c.Type === CeremonyType_Enum.IssuerCertificate),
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
      actions: [
        ...open.slice(0, 1).map(ceremonyAction),
        ...pending
          .slice(0, 1)
          .map((i) => ({ label: 'Open the request', commands: ['/issuers', i.ID, 'chain'] })),
        { label: 'Issuers', commands: ['/issuers'] },
      ],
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
        'In the parent project or organization, choose Sign CA request on the signing issuer or use trustyca ca issuer sign. An offline CA can use xpkitui.',
        'Return to the requesting project with the certificate, intermediates and root. Compare the certificate SHA-256 before activation.',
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
      'For an issuing CA with an OCSP URL, copy ocsp first. Set it as the delegated responder profile and include it in Allowed profiles.',
      'For a parent in another project or organization, send the request and its SHA-256 to that tier. The signed certificate activates the new CA.',
      'Before creating a root, copy root_ca from the catalog. Bind l1_ca to the root to sign intermediate CAs. Bind issuing_ca to the intermediate to sign issuing CAs.',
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
        label: 'Request an intermediate CA',
        commands: ['/issuers', 'register'],
        queryParams: { type: 'Intermediate', signing: 'external' },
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

interface SigningOption {
  profile: CertProfile;
  signer: Issuer;
  projectId: string;
}

function isParent(issuer: Issuer): boolean {
  return issuer.Type === AuthorityType_Enum.Root || issuer.Type === AuthorityType_Enum.Intermediate;
}

/** A project may inherit either side of the binding. Resolve both labels
 * before checking status, so an inactive local definition still shadows. */
function signingOptions(input: SetupInput, parentTier: boolean): SigningOption[] {
  const scopes = input.projectId
    ? [input.projectId]
    : new Set([
        '',
        ...input.issuers.map((i) => i.ProjectID),
        ...input.profiles.map((p) => p.ProjectID),
      ]);
  const options = new Map<CertProfile, SigningOption>();
  for (const projectId of scopes) {
    const issuers = byLabelInScope(input.issuers, projectId);
    const eligible = [...issuers.values()].filter(
      (i) =>
        i.Status === IssuerStatus_Enum.Active &&
        isParent(i) === parentTier &&
        (!parentTier || i.ProjectID === projectId),
    );
    if (!eligible.length) continue;
    const bound = new Map(eligible.map((i) => [i.Label, i]));
    for (const profile of byLabelInScope(input.profiles, projectId).values()) {
      if (
        options.has(profile) ||
        profile.Status !== ItemStatus_Enum.Active ||
        !!profile.CAConstraint?.IsCA !== parentTier ||
        profile.Usages.includes('ocsp signing')
      ) {
        continue;
      }
      const signer =
        profile.IssuerLabel === ANY_ISSUER
          ? eligible.find(
              (i) =>
                i.Config?.AllowedProfiles.includes(profile.Label) &&
                i.Config.DelegatedOcspProfile !== profile.Label,
            )
          : bound.get(profile.IssuerLabel);
      if (signer && signer.Config?.DelegatedOcspProfile !== profile.Label) {
        options.set(profile, { profile, signer, projectId });
      }
    }
  }
  return [...options.values()];
}

function profilesStep(usable: CertProfile[], ready: boolean, parentTier: boolean): SetupStep {
  const done = usable.length > 0;
  return {
    key: 'profiles',
    title: parentTier ? 'Subordinate CA profiles' : 'Profiles',
    state: done ? 'done' : ready ? 'current' : 'todo',
    optional: false,
    summary: done
      ? `${plural(usable.length, 'profile', 'profiles')} to issue certificates with: ${labels(usable)}.`
      : 'No profile to issue certificates with.',
    notes: done
      ? []
      : parentTier
        ? [
            'Copy l1_ca for a root or issuing_ca for an intermediate. Bind the copy to the signing issuer in its project.',
          ]
        : [
            'For a TLS certificate, copy server or client from the catalog and bind it to an active issuing CA. A delegated OCSP responder needs its own profile.',
          ],
    actions: [
      { label: 'Profile catalog', commands: ['/profiles', 'catalog'] },
      { label: 'Profiles', commands: ['/profiles'] },
    ],
  };
}

/** Quote labels from the server as literal POSIX shell arguments. */
function argument(value: string): string {
  return /^[a-zA-Z0-9_.-]+$/.test(value) ? value : "'" + value.replaceAll("'", "'\\''") + "'";
}

function signCommand({ profile, signer, projectId }: SigningOption): string {
  const parts = ['trustyca ca cert sign', `--profile ${argument(profile.Label)}`];
  if (projectId) parts.push(`--project ${argument(projectId)}`);
  if (profile.IssuerLabel === ANY_ISSUER) parts.push(`--issuer ${argument(signer.Label)}`);
  return [...parts, '--csr server.csr', '--out server.pem'].join(' ');
}

function certificateStep(
  input: SetupInput,
  parentTier: boolean,
  option?: SigningOption,
): SetupStep {
  const signing = input.ceremonies.find((c) => c.Type === CeremonyType_Enum.IssuerCertificate);
  if (parentTier && signing) {
    return {
      key: 'certificate',
      title: 'Sign a CA request',
      state: 'waiting',
      optional: false,
      summary: `The ceremony ${signing.Label} ${waitsFor(signing)}.`,
      notes: [
        'After execution, return the certificate, intermediates, root and certificate SHA-256 to the requesting tier.',
      ],
      actions: [ceremonyAction(signing), { label: 'Ceremonies', commands: ['/ceremonies'] }],
    };
  }
  const done = input.certificates > 0;
  return {
    key: 'certificate',
    title: parentTier ? 'Sign a CA request' : 'First certificate',
    state: done ? 'done' : option ? 'current' : 'todo',
    optional: false,
    summary: done
      ? `${plural(input.certificates, 'certificate', 'certificates')} issued.`
      : 'No certificate issued yet.',
    notes: parentTier
      ? [
          'Compare the request SHA-256 with the requesting tier. After execution, return the certificate, intermediates, root and certificate SHA-256.',
        ]
      : done
        ? []
        : [
            'Select this organization with trustyca auth org, sign a CSR with the customer CLI, then verify the certificate against the root and intermediates.',
          ],
    command: !parentTier && !done && option ? signCommand(option) : undefined,
    actions:
      parentTier && option
        ? [
            {
              label: 'Sign CA request',
              commands: ['/issuers', option.signer.ID, 'sign'],
              requires: [CEREMONY, '/pb.CA/SignIssuerCertificate'],
            },
          ]
        : [{ label: 'Certificates', commands: ['/certificates'] }],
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
  const scoped = {
    ...input,
    issuers: input.projectId
      ? input.issuers.filter((i) => i.ProjectID === input.projectId)
      : input.issuers,
    ceremonies: input.ceremonies.filter((c) => isOpen(c) && !isExpired(c)),
  };
  const active = scoped.issuers.filter((i) => i.Status === IssuerStatus_Enum.Active);
  const parentTier = active.length > 0 && active.every(isParent);
  const options = signingOptions(input, parentTier);
  // An org-wide issuer can serve a project without a local issuer.
  if (input.projectId && !active.length && options.length) {
    scoped.issuers = [...scoped.issuers, options[0].signer];
  }
  const authority = authorityStep(scoped, parentTier);
  const profiles = profilesStep(
    options.map((o) => o.profile),
    authority.state === 'done',
    parentTier,
  );
  const certificate = certificateStep(scoped, parentTier, options[0]);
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
    policyStep(scoped),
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
