import type { PartialMessage } from '@protobuf-ts/runtime';
import { CreateCeremonyRequest, RegisterIssuerRequest } from 'src/services/trustyca/protogen/ca';
import { AuthorityType_Enum, Issuer, X509Subject } from 'src/services/trustyca/protogen/pkix';
import { IssuerConfigValues, valuesToConfig } from './issuer-config.model';

/**
 * How the certificate of a new issuer is signed (DESIGN.md section 8.1):
 * by its own key (a Root), by an Active issuer of the scope, or in another
 * tier (a Pending issuer with a signing request, the request step of a
 * ceremony between tiers)
 */
export type SigningMode = 'self' | 'parent' | 'external';

export type KeyAlgo = 'ECDSA' | 'RSA' | 'ML-DSA';

/**
 * The sizes the server accepts per algorithm (`internal/ca/keys.go`): the
 * curve, the modulus in bits, or the parameter set of ML-DSA (FIPS 204)
 */
export const KEY_SIZES: Record<KeyAlgo, readonly number[]> = {
  ECDSA: [256, 384],
  RSA: [2048, 3072, 4096],
  'ML-DSA': [44, 65, 87],
};

export const KEY_ALGOS: readonly KeyAlgo[] = ['ECDSA', 'RSA', 'ML-DSA'];

/** The longest note the server keeps with a ceremony */
export const MAX_CEREMONY_NOTE = 1024;

/** The key the server generates when the request names none */
export const DEFAULT_KEY = { algo: 'ECDSA' as KeyAlgo, size: 256 };

export interface IssuerTypeOption {
  readonly value: AuthorityType_Enum;
  readonly label: string;
  readonly description: string;
}

export const ISSUER_TYPES: readonly IssuerTypeOption[] = [
  {
    value: AuthorityType_Enum.Root,
    label: 'Root',
    description:
      'A self-signed trust anchor. It signs subordinate CAs, not end-entity certificates.',
  },
  {
    value: AuthorityType_Enum.Intermediate,
    label: 'Intermediate',
    description: 'Signs subordinate CAs only, under a root or another intermediate.',
  },
  {
    value: AuthorityType_Enum.Issuing,
    label: 'Issuing',
    description: 'Signs end-entity certificates with the profiles bound to it.',
  },
  {
    value: AuthorityType_Enum.Shaken,
    label: 'SHAKEN',
    description: 'A STIR/SHAKEN authority for telephone number certificates.',
  },
  {
    value: AuthorityType_Enum.ShakenDelegated,
    label: 'SHAKEN delegated',
    description: 'A STIR/SHAKEN delegated authority, signed by a SHAKEN CA.',
  },
];

export interface SubjectValues {
  readonly CommonName: string;
  readonly Organisation: string;
  readonly OrganisationalUnit: string;
  readonly Country: string;
  readonly State: string;
  readonly Locality: string;
  readonly SerialNumber: string;
}

export interface RegisterIssuerValues {
  /** '' for an org-wide issuer */
  readonly projectId: string;
  readonly label: string;
  readonly type: AuthorityType_Enum;
  readonly subject: SubjectValues;
  /** The subject alternative names, one per line */
  readonly san: string;
  readonly keyAlgo: KeyAlgo;
  readonly keySize: number;
  /** '' for the default provider of the server */
  readonly keyProvider: string;
  readonly signing: SigningMode;
  /** The Active issuer of the scope that signs, for 'parent' */
  readonly parentId: string;
  /** The CA profile the signer uses; required unless the signing is external */
  readonly profile: string;
  readonly config: IssuerConfigValues;
  readonly renewal?: { id: string; inherit: boolean };
  /** What the approvers of the ceremony should know; optional */
  readonly note: string;
}

/** The signing modes a type allows: a Root signs itself, the others are signed */
export function signingModes(type: AuthorityType_Enum): SigningMode[] {
  return type === AuthorityType_Enum.Root ? ['self'] : ['parent', 'external'];
}

/** The signing mode a link asks for ('?signing=external'), when the type allows it */
export function requestedSigning(
  value: string | null | undefined,
  type: AuthorityType_Enum,
): SigningMode | undefined {
  return signingModes(type).find((mode) => mode === value);
}

/** The lines of a text, trimmed, without the empty ones */
export function parseLines(text: string | null | undefined): string[] {
  return (text ?? '')
    .split(/\r?\n|,/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** True when the subject names anything: the server refuses an empty one */
export function hasSubject(subject: SubjectValues): boolean {
  return [
    subject.CommonName,
    subject.Organisation,
    subject.OrganisationalUnit,
    subject.Country,
    subject.State,
    subject.Locality,
    subject.SerialNumber,
  ].some((v) => v.trim() !== '');
}

/** The problems that stop the registration, for the review step; empty when it may go */
export function validateRegistration(values: RegisterIssuerValues): string[] {
  const problems: string[] = [];
  if (!values.label.trim()) {
    problems.push('A label is required.');
  }
  if (values.type === AuthorityType_Enum.Unknown) {
    problems.push('Choose the type of the authority.');
  }
  if (!hasSubject(values.subject)) {
    problems.push('The subject needs a common name or at least one name field.');
  }
  if (!KEY_SIZES[values.keyAlgo]?.includes(values.keySize)) {
    problems.push(`${values.keyAlgo} does not accept a key of ${values.keySize} bits.`);
  }
  if (!signingModes(values.type).includes(values.signing)) {
    problems.push(
      values.type === AuthorityType_Enum.Root
        ? 'A Root issuer is self-signed.'
        : 'Choose how the issuer certificate is signed.',
    );
  }
  if (values.signing === 'parent' && !values.parentId) {
    problems.push('Choose the parent issuer.');
  }
  if (values.signing !== 'external' && !values.profile.trim()) {
    problems.push('The CA profile the signer uses is required.');
  }
  return problems;
}

/** The X509Subject of the form; the name fields go in one X509Name */
export function toX509Subject(subject: SubjectValues): PartialMessage<X509Subject> {
  const name = {
    Country: subject.Country.trim(),
    State: subject.State.trim(),
    Locality: subject.Locality.trim(),
    Organisation: subject.Organisation.trim(),
    OrganisationalUnit: subject.OrganisationalUnit.trim(),
    SerialNumber: '',
  };
  const hasName = Object.values(name).some(Boolean);
  return {
    CommonName: subject.CommonName.trim(),
    SerialNumber: subject.SerialNumber.trim(),
    Names: hasName ? [name] : [],
  };
}

/** 'CN=x, O=y, OU=z, C=US' of the form values, for the review */
export function subjectText(subject: SubjectValues): string {
  const parts: string[] = [];
  const add = (k: string, v: string) => v.trim() && parts.push(`${k}=${v.trim()}`);
  add('CN', subject.CommonName);
  add('O', subject.Organisation);
  add('OU', subject.OrganisationalUnit);
  add('L', subject.Locality);
  add('ST', subject.State);
  add('C', subject.Country);
  add('serialNumber', subject.SerialNumber);
  return parts.join(', ');
}

/**
 * The RegisterIssuerRequest of the form: ParentID and Profile per signing
 * mode (a Root names no parent, an external signature neither), the key
 * spec always named, so the review shows what the server generates
 */
export function buildRegisterIssuerRequest(
  values: RegisterIssuerValues,
): PartialMessage<RegisterIssuerRequest> {
  const parentId = values.signing === 'parent' ? values.parentId : '';
  return {
    ProjectID: values.projectId,
    Label: values.label.trim(),
    Type: values.type,
    Subject: toX509Subject(values.subject),
    KeySpec: { Algo: values.keyAlgo, Size: values.keySize },
    KeyProvider: values.keyProvider.trim(),
    ParentID: parentId,
    Profile: values.signing === 'external' ? '' : values.profile.trim(),
    ...(values.renewal && values.signing !== 'external' ? { ReplaceID: values.renewal.id } : {}),
    ...(values.renewal?.inherit ? {} : { Config: valuesToConfig(values.config) }),
    SAN: parseLines(values.san),
    Extensions: [],
  };
}

/**
 * The ceremony of the registration (DESIGN.md section 8.10): the console
 * never calls RegisterIssuer itself, so that the page is the same under
 * every approval policy. The scope of the ceremony is the one of the new
 * issuer.
 */
export function buildIssuerKeyCeremony(
  values: RegisterIssuerValues,
): PartialMessage<CreateCeremonyRequest> {
  return {
    ProjectID: values.projectId,
    Description: values.note.trim(),
    IssuerKey: buildRegisterIssuerRequest(values),
  };
}

/** 'ECDSA P-256', 'RSA 3072', 'ML-DSA-65' */
export function keyLabel(algo: KeyAlgo, size: number): string {
  switch (algo) {
    case 'ECDSA':
      return `ECDSA P-${size}`;
    case 'ML-DSA':
      return `ML-DSA-${size}`;
    default:
      return `RSA ${size}`;
  }
}

/** The key of an issuer as the server reports it (Issuer.KeySpec), in the words of the Key step */
export function keySpecLabel(spec: { Algo: string; Size: number }): string {
  const algo = keyAlgoOf(spec.Algo);
  return algo ? keyLabel(algo, spec.Size) : spec.Algo + ' ' + spec.Size;
}

function keyAlgoOf(name: string): KeyAlgo | undefined {
  const text = name.trim().toUpperCase();
  return KEY_ALGOS.find((a) => a === text || a.replace('-', '') === text);
}

/**
 * The key a renewal starts from: the one of the current issuer, when the
 * server makes such a key. Nothing for a key it does not generate
 * (Issuer.KeySpecUnsupported), or one this console does not know: the
 * person chooses.
 */
export function renewalKey(
  issuer: Pick<Issuer, 'KeySpec' | 'KeySpecUnsupported'>,
): { algo: KeyAlgo; size: number } | undefined {
  const spec = issuer.KeySpec;
  if (!spec || issuer.KeySpecUnsupported) return undefined;
  const algo = keyAlgoOf(spec.Algo);
  return algo && KEY_SIZES[algo].includes(spec.Size) ? { algo, size: spec.Size } : undefined;
}
