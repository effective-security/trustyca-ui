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
import { endOfDay } from '../issuers/sign-request.model';
import { issuersByLabel } from '../issuers/issuer-list';
import { ANY_ISSUER, byLabelInScope } from '../profiles/profile.model';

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

const DURATION_PART = /(\d+(?:\.\d+)?)(ns|us|µs|μs|ms|s|m|h)/g;
const UNIT_MS: Record<string, number> = {
  ns: 1e-6,
  us: 1e-3,
  µs: 1e-3,
  μs: 1e-3,
  ms: 1,
  s: 1000,
  m: 60_000,
  h: 3_600_000,
};

/** A Go duration ("2160h", "1h30m") in milliseconds; 0 for an empty or another text */
export function goDurationMs(text: string): number {
  const value = text.trim();
  let total = 0;
  let matched = '';
  for (const [part, amount, unit] of value.matchAll(DURATION_PART)) {
    total += Number(amount) * UNIT_MS[unit];
    matched += part;
  }
  return matched === value ? total : 0;
}

/** The backdate of the signer for a profile that sets none */
const DEFAULT_BACKDATE_MS = 5 * 60_000;

const utcDay = (time: number) => new Date(time).toISOString().slice(0, 10);

/** The first day a certificate may end on: today in UTC, whose end is still ahead */
export function firstDay(now = Date.now()): string {
  return utcDay(now);
}

/**
 * The last day a certificate of the profile may end on, in UTC: the server
 * counts the expiry of the profile from now less its backdate, and refuses
 * a longer life. '' for a profile whose expiry this console cannot read.
 */
export function lastDay(
  profile: Pick<CertProfile, 'Expiry' | 'Backdate'>,
  now = Date.now(),
): string {
  const expiry = goDurationMs(profile.Expiry);
  if (!expiry) {
    return '';
  }
  const latest = now - (goDurationMs(profile.Backdate) || DEFAULT_BACKDATE_MS) + expiry;
  const day = utcDay(latest);
  return Date.parse(endOfDay(day)) <= latest ? day : utcDay(latest - 86_400_000);
}

/** Why a day is not one the certificate may end on; '' for none, or a fine one */
export function dayProblem(
  day: string,
  profile: Pick<CertProfile, 'Expiry' | 'Backdate'> | undefined,
  now = Date.now(),
): string {
  if (!day) {
    return '';
  }
  if (!endOfDay(day)) {
    return 'Choose a day.';
  }
  if (day < firstDay(now)) {
    return 'The day is over.';
  }
  const last = profile ? lastDay(profile, now) : '';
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
