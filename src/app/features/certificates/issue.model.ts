import type { PartialMessage } from '@protobuf-ts/runtime';
import { SignCertificateRequest } from 'src/services/trustyca/protogen/ca';
import {
  CertProfile,
  EncodingFormat_Enum,
  Issuer,
  IssuerStatus_Enum,
  X509Subject,
} from 'src/services/trustyca/protogen/pkix';
import { ItemStatus_Enum } from 'src/services/trustyca/protogen/types';
import { goDurationNs } from '../../shared/forms/duration';
import { endOfDay } from '../issuers/sign-request.model';
import { issuersByLabel } from '../issuers/issuer-list';
import { ANY_ISSUER, DEFAULT_BACKDATE_NS, byLabelInScope } from '../profiles/profile.model';

/**
 * Issuing a certificate from a request (DESIGN.md section 8.4), without
 * Angular: which profiles and issuers `SignCertificate` resolves in a
 * project, as the registry of the server does (`internal/ca/registry.go`),
 * and the request the form sends.
 */

/** A profile a certificate may be issued with in a project, and who signs it */
export interface IssueOption {
  readonly profile: CertProfile;
  /**
   * The issuers that sign with the profile: the one it is bound to, or for
   * a profile of any issuer the active ones that allow it
   */
  readonly signers: readonly Issuer[];
  /** Why nothing signs with the profile; '' when something does */
  readonly problem: string;
}

/**
 * The end-entity profiles of a project, each with its signers. A request
 * names a project, or none for the organization: the server takes the
 * profile and the issuer of the project when it has one with the label,
 * else the one of the organization. A definition of the project shadows
 * the one of the organization also when it cannot be used, so an inactive
 * profile or issuer there is not replaced. A CA profile is left out: the
 * certificate of a CA is signed with Sign CA request.
 */
export function issueOptions(
  profiles: readonly CertProfile[],
  issuers: readonly Issuer[],
  projectId: string,
): IssueOption[] {
  const scoped = issuersByLabel(issuers, projectId);
  const active = [...scoped.values()].filter((i) => i.Status === IssuerStatus_Enum.Active);
  return [...byLabelInScope(profiles, projectId).values()]
    .filter((p) => p.Status === ItemStatus_Enum.Active && !p.CAConstraint?.IsCA)
    .map((profile) => {
      if (profile.IssuerLabel === ANY_ISSUER) {
        const signers = active.filter((i) => i.Config?.AllowedProfiles.includes(profile.Label));
        return {
          profile,
          signers,
          problem: signers.length ? '' : 'No active issuer allows this profile',
        };
      }
      const bound = scoped.get(profile.IssuerLabel);
      if (!bound) {
        return { profile, signers: [], problem: `Its issuer ${profile.IssuerLabel} is not here` };
      }
      return bound.Status === IssuerStatus_Enum.Active
        ? { profile, signers: [bound], problem: '' }
        : { profile, signers: [], problem: `Its issuer ${bound.Label} is not active` };
    })
    .sort((a, b) => a.profile.Label.localeCompare(b.profile.Label));
}

/** The names of a text, one per line or separated by commas or spaces, each once */
export function parseNames(text: string): string[] {
  return [...new Set(text.split(/[\s,;]+/).filter(Boolean))];
}

export interface Metadata {
  readonly values: Record<string, string>;
  /** The first line that is not `key=value`, or names a key again; '' when every line is fine */
  readonly problem: string;
}

/** The bytes of UTF-8 a certificate label may have (`MaxLenForName` of the server) */
export const MAX_CERTIFICATE_LABEL = 260;

/** The metadata of a certificate from a text of `key=value` lines */
export function parseMetadata(text: string): Metadata {
  const values: Record<string, string> = {};
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) {
      continue;
    }
    const at = line.indexOf('=');
    const key = at > 0 ? line.slice(0, at).trim() : '';
    if (!key) {
      return { values, problem: `"${line}" is not key=value` };
    }
    if (key in values) {
      return { values, problem: `The key ${key} is there twice` };
    }
    values[key] = line.slice(at + 1).trim();
  }
  return { values, problem: '' };
}

const utcDay = (time: number) => new Date(time).toISOString().slice(0, 10);

/** What a profile says of the validity of its certificates */
type Validity = Pick<CertProfile, 'Expiry' | 'MinExpiry' | 'Backdate'>;

const DAY_MS = 86_400_000;
const SECOND_NS = 1_000_000_000n;

/**
 * When the validity of a certificate starts that is issued now, as the signer
 * counts it: the nearest minute less the backdate, in whole seconds; undefined
 * for a backdate this console cannot read
 */
function startOf(profile: Pick<Validity, 'Backdate'>, now: number): number | undefined {
  const backdate = profile.Backdate.trim() ? goDurationNs(profile.Backdate) : 0n;
  if (backdate === undefined) {
    return undefined;
  }
  const minute = BigInt(Math.round(now / 60_000)) * 60n * SECOND_NS;
  return Number((minute - (backdate || DEFAULT_BACKDATE_NS)) / SECOND_NS) * 1000;
}

/**
 * The first day a certificate may end on, in UTC: today, whose end is still
 * ahead, or the first day whose end gives the shortest validity of the profile.
 */
export function firstDay(
  profile: Pick<Validity, 'MinExpiry' | 'Backdate'> | undefined,
  now = Date.now(),
): string {
  const start = profile && startOf(profile, now);
  if (!profile || start === undefined) {
    return utcDay(now);
  }
  // a certificate ends a second after it starts, or later
  const minimum = goDurationNs(profile.MinExpiry) ?? 0n;
  const shortest = minimum > SECOND_NS ? minimum : SECOND_NS;
  const earliest = Math.max(now, start + Number((shortest + 999_999n) / 1_000_000n));
  const day = utcDay(earliest);
  return Date.parse(endOfDay(day)) >= earliest ? day : utcDay(earliest + DAY_MS);
}

/**
 * The last day a certificate of the profile may end on, in UTC: the server
 * counts the expiry of the profile from now less its backdate, and refuses
 * a longer life. '' for a profile whose durations this console cannot read.
 */
export function lastDay(profile: Pick<Validity, 'Expiry' | 'Backdate'>, now = Date.now()): string {
  const expiry = goDurationNs(profile.Expiry);
  const start = startOf(profile, now);
  if (!expiry || start === undefined) {
    return '';
  }
  const latest = start + Number(expiry / 1_000_000n);
  const day = utcDay(latest);
  return Date.parse(endOfDay(day)) <= latest ? day : utcDay(latest - DAY_MS);
}

/** Why a day is not one the certificate may end on; '' for none, or a fine one */
export function dayProblem(day: string, profile: Validity | undefined, now = Date.now()): string {
  if (!day) {
    return '';
  }
  if (!endOfDay(day)) {
    return 'Choose a day.';
  }
  if (day < firstDay(undefined, now)) {
    return 'The day is over.';
  }
  const first = firstDay(profile, now);
  const last = profile ? lastDay(profile, now) : '';
  if (last && first > last) {
    return 'No day fits the validity of the profile. Leave this empty.';
  }
  if (day < first) {
    return `The profile asks for at least until ${first}.`;
  }
  return last && day > last ? `The profile gives at most until ${last}.` : '';
}

/** What the form of the issue page collects */
export interface IssueValues {
  /** The project the certificate belongs to; '' for the organization */
  readonly projectId: string;
  /** The label of the issuer that signs, for a profile of any issuer */
  readonly issuer: string;
  /** The PKCS #10 request, in PEM */
  readonly request: string;
  /** Names that replace the ones of the request; a text of names */
  readonly san: string;
  readonly commonName: string;
  readonly organisation: string;
  readonly organisationalUnit: string;
  readonly country: string;
  readonly state: string;
  readonly locality: string;
  /** The last day of the certificate, 'YYYY-MM-DD'; '' for the expiry of the profile */
  readonly notAfter: string;
  readonly label: string;
  /** `key=value` lines */
  readonly metadata: string;
}

/** The subject fields a request overrides: the ones filled in; undefined for none */
export function subjectOverride(values: IssueValues): PartialMessage<X509Subject> | undefined {
  const name = {
    Country: values.country.trim(),
    State: values.state.trim(),
    Locality: values.locality.trim(),
    Organisation: values.organisation.trim(),
    OrganisationalUnit: values.organisationalUnit.trim(),
  };
  const named = Object.values(name).some(Boolean);
  const CommonName = values.commonName.trim();
  if (!CommonName && !named) {
    return undefined;
  }
  return { CommonName, Names: named ? [name] : [] };
}

/**
 * The request of SignCertificate. The label of the issuer goes with a
 * profile of any issuer only: a bound profile names its issuer itself.
 */
export function buildSignRequest(
  profile: Pick<CertProfile, 'Label' | 'IssuerLabel'>,
  values: IssueValues,
): PartialMessage<SignCertificateRequest> {
  return {
    ProjectID: values.projectId,
    Profile: profile.Label,
    IssuerLabel: profile.IssuerLabel === ANY_ISSUER ? values.issuer : '',
    RequestFormat: EncodingFormat_Enum.PEM,
    Request: new TextEncoder().encode(values.request.trim()),
    SAN: parseNames(values.san),
    Subject: subjectOverride(values),
    NotAfter: endOfDay(values.notAfter),
    Label: values.label.trim(),
    Metadata: parseMetadata(values.metadata).values,
  };
}

/** The file name of a certificate: its label, else its common name, else its ID */
export function certificateFileStem(cert: {
  readonly Label: string;
  readonly Subject: string;
  readonly ID: string;
}): string {
  const cn = /CN=((?:\\.|[^,])+)/.exec(cert.Subject)?.[1].replace(/\\(.)/g, '$1');
  const base = (cert.Label || cn || cert.ID || '').trim().replace(/[^A-Za-z0-9._-]+/g, '-');
  return (base.replace(/^-+|-+$/g, '') || 'certificate').toLowerCase();
}
