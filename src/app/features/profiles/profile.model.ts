import { AbstractControl, FormControl, FormGroup, ValidatorFn, Validators } from '@angular/forms';
import type { PartialMessage } from '@protobuf-ts/runtime';
import { ListProfilesRequest } from 'src/services/trustyca/protogen/ca';
import {
  CAConstraint,
  CSRAllowedFields,
  CertProfile,
  CertificatePolicy,
  Issuer,
  IssuerStatus_Enum,
  X509Extension,
} from 'src/services/trustyca/protogen/pkix';
import { ItemStatus_Enum } from 'src/services/trustyca/protogen/types';
import { ICaService } from 'src/services/trustyca/rpc/CaService';
import { loadAllPages } from '../../core/api/paged-resource';
import { textControl } from '../../shared/forms/controls';
import { OID_PATTERN, goDuration, maxBytes } from '../../shared/forms/validators';
import { KvItem } from '../../shared/kv-list/kv-list';
import { formatTime } from '../../shared/pipes/time';
import { parseLabels } from '../issuers/issuer-config.model';
import { goDurationMs } from '../revocation/revocation.model';

/** The issuer label of a profile that binds to any issuer listing it in AllowedProfiles */
export const ANY_ISSUER = '*';

/** What a save or a delete tells about the cache of a remote signing backend (RM-007) */
export const SIGNING_CACHE_NOTE =
  'A remote signing backend applies the change within ca.issuer_cache_ttl.';

/** The names the CA takes in Usages (xpki `oid.KeyUsage`) */
export const KEY_USAGES: readonly string[] = [
  'signing',
  'digital signature',
  'content commitment',
  'key encipherment',
  'key agreement',
  'data encipherment',
  'cert sign',
  'crl sign',
  'encipher only',
  'decipher only',
];

/** The names the CA takes in Usages (xpki `oid.ExtKeyUsage`) */
export const EXTENDED_KEY_USAGES: readonly string[] = [
  'any',
  'server auth',
  'client auth',
  'code signing',
  'email protection',
  's/mime',
  'ipsec end system',
  'ipsec tunnel',
  'ipsec user',
  'timestamping',
  'ocsp signing',
  'microsoft sgc',
  'netscape sgc',
];

/** The names of AllowedKeyAlgorithms */
export const KEY_ALGORITHMS: readonly { readonly value: string; readonly label: string }[] = [
  { value: 'rsa', label: 'RSA' },
  { value: 'ecdsa', label: 'ECDSA' },
  { value: 'ed25519', label: 'Ed25519' },
  { value: 'ml-dsa', label: 'ML-DSA' },
];

const MINUTE_MS = 60_000;

/**
 * Half a nanosecond, the precision of a duration of the server: what two
 * durations may differ by in floating point (4.1m is 245999.99999999997 ms)
 */
const TOLERANCE_MS = 5e-7;

/** The backdate of the signer for a profile that sets none */
export const DEFAULT_BACKDATE_MS = 5 * MINUTE_MS;

const POLICY_QUALIFIERS: readonly string[] = ['', 'id-qt-unotice', 'id-qt-cps'];

/** The form values of a profile: a list that has no picker is a text, one entry per line */
export interface ProfileValues {
  readonly ProjectID: string;
  readonly Label: string;
  readonly IssuerLabel: string;
  readonly Description: string;
  readonly Expiry: string;
  readonly MinExpiry: string;
  readonly Backdate: string;
  readonly Usages: string[];
  readonly IsCA: boolean;
  readonly MaxPathLen: number;
  readonly OcspNoCheck: boolean;
  readonly AllowedKeyAlgorithms: string[];
  readonly AllowedExtensions: string;
  readonly AllowedNames: string;
  readonly AllowedDns: string;
  readonly AllowedEmail: string;
  readonly AllowedUri: string;
  readonly RestrictFields: boolean;
  readonly FieldSubject: boolean;
  readonly FieldDns: boolean;
  readonly FieldIp: boolean;
  readonly FieldEmail: boolean;
  readonly FieldUri: boolean;
  readonly AllowedRoles: string;
  readonly DeniedRoles: string;
  readonly Extensions: string;
  readonly Policies: string;
  readonly PoliciesCritical: boolean;
}

export type ProfileForm = FormGroup<{
  [K in keyof ProfileValues]: FormControl<ProfileValues[K]>;
}>;

/** The fields of an object of a file or of the JSON editor; a key it should not have is refused */
export function fieldsOf(
  value: unknown,
  what: string,
  keys: readonly string[],
): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${what} must be an object.`);
  }
  const unknownKey = Object.keys(value).find((k) => !keys.includes(k));
  if (unknownKey !== undefined) {
    throw new Error(`${what} has an unknown field: ${unknownKey}.`);
  }
  return value as Record<string, unknown>;
}

function jsonList(text: string, what: string): unknown[] {
  if (!text.trim()) {
    return [];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`${what} are not valid JSON.`);
  }
  if (!Array.isArray(parsed)) {
    throw new Error(`${what} must be a JSON array.`);
  }
  return parsed;
}

function oidOf(value: unknown, what: string): string {
  if (typeof value !== 'string' || !OID_PATTERN.test(value)) {
    throw new Error(`${what} needs an object identifier in dotted form.`);
  }
  return value;
}

/**
 * Checks extensions as the CA does (an OID once, a value) and returns them;
 * the error names what is wrong
 */
export function checkExtensions(list: readonly X509Extension[]): X509Extension[] {
  const seen = new Set<string>();
  for (const [i, e] of list.entries()) {
    const what = `Extension ${i + 1}`;
    oidOf(e.ID, what);
    if (!e.Value) {
      throw new Error(`${what} needs a hex or base64 value.`);
    }
    if (seen.has(e.ID)) {
      throw new Error(`Extension ${e.ID} is listed twice.`);
    }
    seen.add(e.ID);
  }
  return [...list];
}

/** Checks policies as the CA does (an OID, a known qualifier type) and returns them */
export function checkPolicies(list: readonly CertificatePolicy[]): CertificatePolicy[] {
  for (const [i, p] of list.entries()) {
    const what = `Policy ${i + 1}`;
    oidOf(p.ID, what);
    for (const q of p.Qualifiers) {
      if (!POLICY_QUALIFIERS.includes(q.Type)) {
        throw new Error(`${what} has an unknown qualifier type: ${q.Type}.`);
      }
    }
  }
  return [...list];
}

/** The extensions of the JSON editor; throws what is wrong with them */
export function parseExtensions(text: string): X509Extension[] {
  return checkExtensions(
    jsonList(text, 'The extensions').map((raw, i) => {
      const e = fieldsOf(raw, `Extension ${i + 1}`, ['ID', 'Critical', 'Value']);
      if ('Critical' in e && typeof e['Critical'] !== 'boolean') {
        throw new Error('Extension ' + (i + 1) + ' Critical must be true or false.');
      }
      return X509Extension.create({
        ID: typeof e['ID'] === 'string' ? e['ID'] : '',
        Critical: e['Critical'] === true,
        Value: typeof e['Value'] === 'string' ? e['Value'] : '',
      });
    }),
  );
}

/** The policies of the JSON editor; throws what is wrong with them */
export function parsePolicies(text: string): CertificatePolicy[] {
  return checkPolicies(
    jsonList(text, 'The policies').map((raw, i) => {
      const what = `Policy ${i + 1}`;
      const p = fieldsOf(raw, what, ['ID', 'Qualifiers']);
      const qualifiers = p['Qualifiers'] ?? [];
      if (!Array.isArray(qualifiers)) {
        throw new Error(`${what}: Qualifiers must be an array.`);
      }
      return CertificatePolicy.create({
        ID: typeof p['ID'] === 'string' ? p['ID'] : '',
        Qualifiers: qualifiers.map((q) => {
          const r = fieldsOf(q, `${what}, its qualifier`, ['Type', 'Value']);
          return {
            Type: typeof r['Type'] === 'string' ? r['Type'] : '',
            Value: typeof r['Value'] === 'string' ? r['Value'] : '',
          };
        }),
      });
    }),
  );
}

/** The JSON of the editor for a list, '' for none */
function jsonText(list: readonly object[]): string {
  return list.length > 0 ? JSON.stringify(list, null, 2) : '';
}

/** Valid when the parser takes the text; error `profileJson` with the parser's message */
function jsonOf(parse: (text: string) => unknown): ValidatorFn {
  return (control: AbstractControl) => {
    try {
      parse(typeof control.value === 'string' ? control.value : '');
      return null;
    } catch (err) {
      return { profileJson: { message: err instanceof Error ? err.message : String(err) } };
    }
  };
}

/** Valid when every entry of the text is a dotted OID; error `oidList` with the first other */
export function oidList(): ValidatorFn {
  return (control: AbstractControl) => {
    const value = control.value as unknown;
    const bad = parseLabels(typeof value === 'string' ? value : '').find(
      (s) => !OID_PATTERN.test(s),
    );
    return bad === undefined ? null : { oidList: { value: bad } };
  };
}

/** The canonical names of the key algorithms: the CA takes any case, and mldsa for ml-dsa */
function canonicalAlgorithm(name: string): string {
  const lower = name.trim().toLowerCase();
  return lower === 'mldsa' ? 'ml-dsa' : lower;
}

/** The form values of a profile, or of a new one with the shipped profiles' backdate */
export function profileToValues(profile?: CertProfile): ProfileValues {
  const p = profile ?? CertProfile.create({ Backdate: '30m' });
  const fields = p.AllowedFields;
  return {
    ProjectID: p.ProjectID,
    Label: p.Label,
    IssuerLabel: p.IssuerLabel,
    Description: p.Description,
    Expiry: p.Expiry,
    MinExpiry: p.MinExpiry,
    Backdate: p.Backdate,
    Usages: [...p.Usages],
    IsCA: p.CAConstraint?.IsCA ?? false,
    MaxPathLen: p.CAConstraint?.MaxPathLen ?? 0,
    OcspNoCheck: p.OcspNoCheck,
    AllowedKeyAlgorithms: p.AllowedKeyAlgorithms.map(canonicalAlgorithm),
    AllowedExtensions: p.AllowedExtensions.join('\n'),
    AllowedNames: p.AllowedNames,
    AllowedDns: p.AllowedDns,
    AllowedEmail: p.AllowedEmail,
    AllowedUri: p.AllowedUri,
    RestrictFields: fields !== undefined,
    FieldSubject: fields?.Subject ?? false,
    FieldDns: fields?.Dns ?? false,
    FieldIp: fields?.Ip ?? false,
    FieldEmail: fields?.Email ?? false,
    FieldUri: fields?.Uri ?? false,
    AllowedRoles: p.AllowedRoles.join('\n'),
    DeniedRoles: p.DeniedRoles.join('\n'),
    Extensions: jsonText(p.Extensions),
    Policies: jsonText(p.Policies),
    PoliciesCritical: p.PoliciesCritical,
  };
}

/**
 * The definition RegisterProfile takes. The status of a replaced profile
 * goes with it, since the server stores what the definition says; the
 * scope is a field of the request, and the identity belongs to the row.
 */
export function valuesToProfile(v: ProfileValues, replaced?: CertProfile): CertProfile {
  const restrict: PartialMessage<CSRAllowedFields> = {
    Subject: v.FieldSubject,
    Dns: v.FieldDns,
    Ip: v.FieldIp,
    Email: v.FieldEmail,
    Uri: v.FieldUri,
  };
  const maxPathLen = Number(v.MaxPathLen) || 0;
  return CertProfile.create({
    Label: v.Label.trim(),
    IssuerLabel: v.IssuerLabel.trim(),
    Description: v.Description.trim(),
    Expiry: v.Expiry.trim(),
    MinExpiry: v.MinExpiry.trim(),
    Backdate: v.Backdate.trim(),
    Usages: v.Usages,
    CAConstraint:
      v.IsCA || maxPathLen !== 0
        ? CAConstraint.create({ IsCA: v.IsCA, MaxPathLen: maxPathLen })
        : undefined,
    OcspNoCheck: v.OcspNoCheck,
    AllowedKeyAlgorithms: v.AllowedKeyAlgorithms,
    AllowedExtensions: parseLabels(v.AllowedExtensions),
    AllowedNames: v.AllowedNames.trim(),
    AllowedDns: v.AllowedDns.trim(),
    AllowedEmail: v.AllowedEmail.trim(),
    AllowedUri: v.AllowedUri.trim(),
    AllowedFields: v.RestrictFields ? CSRAllowedFields.create(restrict) : undefined,
    AllowedRoles: parseLabels(v.AllowedRoles),
    DeniedRoles: parseLabels(v.DeniedRoles),
    Extensions: parseExtensions(v.Extensions),
    Policies: parsePolicies(v.Policies),
    PoliciesCritical: v.PoliciesCritical,
    Status: replaced?.Status,
  });
}

/** The usages a definition needs, unless a raw key usage extension (2.5.29.15) stands for them */
const KEY_USAGE_EXTENSION = '2.5.29.15';

function usagesRequired(): ValidatorFn {
  return (control: AbstractControl) => {
    const usages = control.value as unknown;
    if (Array.isArray(usages) && usages.length > 0) {
      return null;
    }
    const extensions = control.parent?.get('Extensions')?.value as unknown;
    return typeof extensions === 'string' && extensions.includes(`"${KEY_USAGE_EXTENSION}"`)
      ? null
      : { required: true };
  };
}

/** The duration of a field of the form, or of the control itself; undefined for none the server takes */
function durationOf(control: AbstractControl | null | undefined): number | undefined {
  const value = control?.value as unknown;
  return typeof value === 'string' ? goDurationMs(value) : undefined;
}

/**
 * The expiry counts from the backdated start, in minutes: with less than a
 * minute after the backdate a certificate could be over when it is signed, so
 * the server refuses the profile; error `withinBackdate`. A field that is not a
 * duration has its own error.
 */
function beyondBackdate(): ValidatorFn {
  return (control: AbstractControl) => {
    const expiry = durationOf(control);
    const field = control.parent?.get('Backdate');
    const backdate = String(field?.value ?? '').trim() ? durationOf(field) : DEFAULT_BACKDATE_MS;
    return expiry === undefined ||
      backdate === undefined ||
      expiry - (backdate || DEFAULT_BACKDATE_MS) >= MINUTE_MS - TOLERANCE_MS
      ? null
      : { withinBackdate: true };
  };
}

/**
 * The shortest validity is not below zero, error `negative`, and not longer than
 * the expiry in whole seconds, as a certificate has it; error `overExpiry`
 */
function withinExpiry(): ValidatorFn {
  return (control: AbstractControl) => {
    const shortest = durationOf(control);
    const expiry = durationOf(control.parent?.get('Expiry'));
    if (shortest === undefined) {
      return null;
    }
    if (shortest < 0) {
      return { negative: true };
    }
    return expiry === undefined ||
      shortest <= Math.floor((expiry + TOLERANCE_MS) / 1000) * 1000 + TOLERANCE_MS
      ? null
      : { overExpiry: true };
  };
}

/** A form for a profile, with what the server refuses checked in the fields */
export function profileForm(values: ProfileValues = profileToValues()): ProfileForm {
  const flag = (value: boolean) => new FormControl(value, { nonNullable: true });
  const form: ProfileForm = new FormGroup({
    ProjectID: textControl(values.ProjectID),
    Label: textControl(values.Label, [
      Validators.required,
      maxBytes(64),
      Validators.pattern(/^\S+$/),
    ]),
    IssuerLabel: textControl(values.IssuerLabel, [Validators.required, Validators.maxLength(64)]),
    Description: textControl(values.Description),
    Expiry: textControl(values.Expiry, [Validators.required, goDuration(), beyondBackdate()]),
    MinExpiry: textControl(values.MinExpiry, [goDuration(), withinExpiry()]),
    Backdate: textControl(values.Backdate, [goDuration()]),
    Usages: new FormControl(values.Usages, {
      nonNullable: true,
      validators: [usagesRequired()],
    }),
    IsCA: flag(values.IsCA),
    MaxPathLen: new FormControl(values.MaxPathLen, {
      nonNullable: true,
      validators: [Validators.required, Validators.min(-1), Validators.pattern(/^-?\d+$/)],
    }),
    OcspNoCheck: flag(values.OcspNoCheck),
    AllowedKeyAlgorithms: new FormControl(values.AllowedKeyAlgorithms, { nonNullable: true }),
    AllowedExtensions: textControl(values.AllowedExtensions, [oidList()]),
    AllowedNames: textControl(values.AllowedNames),
    AllowedDns: textControl(values.AllowedDns),
    AllowedEmail: textControl(values.AllowedEmail),
    AllowedUri: textControl(values.AllowedUri),
    RestrictFields: flag(values.RestrictFields),
    FieldSubject: flag(values.FieldSubject),
    FieldDns: flag(values.FieldDns),
    FieldIp: flag(values.FieldIp),
    FieldEmail: flag(values.FieldEmail),
    FieldUri: flag(values.FieldUri),
    AllowedRoles: textControl(values.AllowedRoles),
    DeniedRoles: textControl(values.DeniedRoles),
    Extensions: textControl(values.Extensions, [jsonOf(parseExtensions)]),
    Policies: textControl(values.Policies, [jsonOf(parsePolicies)]),
    PoliciesCritical: flag(values.PoliciesCritical),
  });
  const { Usages, Extensions, IsCA, MaxPathLen, Expiry, MinExpiry, Backdate } = form.controls;
  // the usages validate against the extensions: first now that they have their
  // parent, and again with each change of the extensions
  Usages.updateValueAndValidity();
  Extensions.valueChanges.subscribe(() => Usages.updateValueAndValidity());
  // the expiry validates against the backdate, and the shortest validity against
  // the expiry: first now that they have their parent, and again with each change
  Expiry.valueChanges.subscribe(() => {
    MinExpiry.updateValueAndValidity();
    if (MinExpiry.invalid) {
      MinExpiry.markAsTouched();
    }
  });
  Expiry.updateValueAndValidity();
  Backdate.valueChanges.subscribe(() => {
    Expiry.updateValueAndValidity();
    if (Expiry.value.trim() && Expiry.invalid) {
      Expiry.markAsTouched();
    }
  });
  // the path length means nothing without a CA, and a hidden mistake blocks nothing
  const followIsCA = (isCA: boolean) => {
    if (isCA) {
      MaxPathLen.enable({ emitEvent: false });
    } else {
      MaxPathLen.disable({ emitEvent: false });
    }
  };
  followIsCA(IsCA.value);
  IsCA.valueChanges.subscribe(followIsCA);
  return form;
}

/* Resolve the signing scope before testing the issuer or profile binding or status.
 * A project definition shadows the org definition even if it is unusable. */
export function byLabelInScope<T extends { ProjectID: string; Label: string }>(
  rows: readonly T[],
  projectId: string,
): Map<string, T> {
  const scoped = new Map<string, T>();
  for (const row of rows) {
    if (row.ProjectID === projectId || (!row.ProjectID && !scoped.has(row.Label))) {
      scoped.set(row.Label, row);
    }
  }
  return scoped;
}

// A self-signed root has no parent binding. For a parent, resolve in the
// signer's scope even if the new issuer belongs to a different project.
export function caProfiles(
  rows: readonly CertProfile[],
  projectId: string,
  parent?: Issuer,
): CertProfile[] {
  const scoped = byLabelInScope(rows, parent?.ProjectID ?? projectId);
  return [...scoped.values()]
    .filter(
      (p) =>
        p.Status === ItemStatus_Enum.Active &&
        p.CAConstraint?.IsCA &&
        (!parent ||
          p.IssuerLabel === parent.Label ||
          (p.IssuerLabel === ANY_ISSUER && parent.Config?.AllowedProfiles.includes(p.Label))),
    )
    .sort((a, b) => a.Label.localeCompare(b.Label));
}

/** True when the profile can be used with the issuer as far as their scopes go */
export function scopesMeet(profile: CertProfile, issuer: Issuer): boolean {
  return !profile.ProjectID || !issuer.ProjectID || profile.ProjectID === issuer.ProjectID;
}

/**
 * True when the issuer has the profile as its delegated OCSP responder: it
 * names the label, which the server resolves in the scope of the issuer. So a
 * profile of a project is the responder of no issuer of the organization, and
 * one of the organization is not the responder of a project's issuer when the
 * project has a profile with the label: responders are the profiles of every
 * scope with it (loadProfileDependents). A Destroyed issuer and the certificate
 * of an upstream CA sign nothing.
 */
export function respondsFor(
  profile: Pick<CertProfile, 'Label' | 'ProjectID'>,
  issuer: Issuer,
  responders: readonly Pick<CertProfile, 'Label' | 'ProjectID'>[],
): boolean {
  if (
    !profile.Label ||
    issuer.Config?.DelegatedOcspProfile !== profile.Label ||
    issuer.Status === IssuerStatus_Enum.Destroyed ||
    issuer.Status === IssuerStatus_Enum.External
  ) {
    return false;
  }
  if (profile.ProjectID === issuer.ProjectID) {
    return true;
  }
  return (
    !profile.ProjectID &&
    !responders.some((p) => p.Label === profile.Label && p.ProjectID === issuer.ProjectID)
  );
}

/**
 * How an issuer uses a profile, as the signing plane binds them
 * (`internal/ca/registry.go`): by the issuer label of the profile, by its
 * allowed profiles for a profile of any issuer, and as the responder that
 * signs its OCSP answers. Empty when it does not, and for a Destroyed issuer.
 */
export function issuerUses(
  profile: CertProfile,
  issuer: Issuer,
  responders: readonly CertProfile[],
): string[] {
  if (issuer.Status === IssuerStatus_Enum.Destroyed || !scopesMeet(profile, issuer)) {
    return [];
  }
  const uses: string[] = [];
  if (profile.IssuerLabel === issuer.Label) {
    uses.push('Bound by its issuer label');
  }
  if (
    profile.IssuerLabel === ANY_ISSUER &&
    issuer.Config?.AllowedProfiles.includes(profile.Label)
  ) {
    uses.push('Allowed by its configuration');
  }
  if (respondsFor(profile, issuer, responders)) {
    uses.push('Its delegated OCSP responder');
  }
  return uses;
}

/** The text of an issuer label: `*` as a sentence */
export function issuerLabelText(label: string): string {
  return label === ANY_ISSUER ? 'Any allowed issuer' : label;
}

export function allowedFieldsText(fields: CSRAllowedFields | undefined): string {
  if (!fields) {
    return 'Every field';
  }
  const names = [
    fields.Subject && 'Subject',
    fields.Dns && 'DNS',
    fields.Ip && 'IP',
    fields.Email && 'Email',
    fields.Uri && 'URI',
  ].filter(Boolean);
  return names.length > 0 ? names.join(', ') : 'None';
}

function caText(ca: CAConstraint | undefined): string {
  if (!ca?.IsCA) {
    return 'No';
  }
  return ca.MaxPathLen < 0 ? 'Yes, no path length limit' : `Yes, path length ${ca.MaxPathLen}`;
}

/** The definition as a key-value list, for the profile page */
export function describeProfile(p: CertProfile): KvItem[] {
  const list = (values: readonly string[]) => values.join(', ');
  return [
    { key: 'Issuer', value: issuerLabelText(p.IssuerLabel) },
    {
      key: 'Template',
      value: p.Template,
      mono: true,
      empty: 'None: written for the organization',
    },
    { key: 'Expiry', value: p.Expiry, mono: true },
    { key: 'Shortest validity', value: p.MinExpiry, mono: true, empty: 'None' },
    { key: 'Backdate', value: p.Backdate, mono: true, empty: 'None' },
    { key: 'Usages', value: list(p.Usages), empty: 'From the key usage extension' },
    { key: 'CA certificate', value: caText(p.CAConstraint) },
    { key: 'OCSP no-check', value: p.OcspNoCheck ? 'Yes' : 'No' },
    {
      key: 'Key algorithms',
      value: list(p.AllowedKeyAlgorithms),
      empty: 'Every algorithm the CA can sign for',
    },
    { key: 'Allowed names', value: p.AllowedNames, mono: true, empty: 'Any' },
    { key: 'Allowed DNS', value: p.AllowedDns, mono: true, empty: 'Any' },
    { key: 'Allowed email', value: p.AllowedEmail, mono: true, empty: 'Any' },
    { key: 'Allowed URI', value: p.AllowedUri, mono: true, empty: 'Any' },
    { key: 'CSR fields copied', value: allowedFieldsText(p.AllowedFields) },
    {
      key: 'CSR extensions allowed',
      value: list(p.AllowedExtensions),
      mono: true,
      empty: 'None',
    },
    { key: 'Allowed roles', value: list(p.AllowedRoles), empty: 'Any role' },
    { key: 'Denied roles', value: list(p.DeniedRoles), empty: 'None' },
    { key: 'Updated', value: formatTime(p.UpdatedAt) },
    { key: 'Created', value: formatTime(p.CreatedAt) },
  ];
}

/** The page size of the profiles a page reads to the end */
const PROFILE_PAGE_SIZE = 200;

/** Every profile a request names, for a cross-link: a filter keeps the rows few */
export function loadProfiles(
  ca: Pick<ICaService, 'listProfiles'>,
  req: PartialMessage<ListProfilesRequest>,
): Promise<CertProfile[]> {
  return loadAllPages(async (cursor) => {
    const res = await ca.listProfiles({ ...req, Limit: PROFILE_PAGE_SIZE, Cursor: cursor });
    return { items: res.Profiles, next: res.NextPage?.Cursor ?? '' };
  });
}
