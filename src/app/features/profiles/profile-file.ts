import {
  CAConstraint,
  CSRAllowedFields,
  CertProfile,
  CertificatePolicy,
  X509Extension,
} from 'src/services/trustyca/protogen/pkix';
import { checkExtensions, checkPolicies, fieldsOf } from './profile.model';

/**
 * The keys of a profile file: the YAML shape of the profiles of a ca-config
 * file (xpki `authority.CertProfile`), which `trustycactl ca profile register`
 * reads and `etc/dev/profiles` ships
 */
const PROFILE_KEYS = [
  'issuer_label',
  'description',
  'usages',
  'ca_constraint',
  'ocsp_no_check',
  'expiry',
  'min_expiry',
  'backdate',
  'extensions',
  'allowed_extensions',
  'allowed_names',
  'allowed_dns',
  'allowed_email',
  'allowed_uri',
  'allowed_fields',
  'policies',
  'policies_critical',
  'allowed_roles',
  'denied_roles',
  'allowed_key_algorithms',
];

type Fields = Record<string, unknown>;

function text(f: Fields, key: string): string {
  const v = f[key] ?? '';
  if (typeof v !== 'string') {
    throw new Error(`${key} must be a string.`);
  }
  return v;
}

function flag(f: Fields, key: string): boolean {
  const v = f[key] ?? false;
  if (typeof v !== 'boolean') {
    throw new Error(`${key} must be true or false.`);
  }
  return v;
}

function list(f: Fields, key: string): unknown[] {
  const v = f[key] ?? [];
  if (!Array.isArray(v)) {
    throw new Error(`${key} must be a list.`);
  }
  return v;
}

/** The entries of a list of scalars; YAML reads an OID like 1.2 as a number */
function strings(f: Fields, key: string): string[] {
  return list(f, key).map((v) => {
    if (typeof v !== 'string') {
      throw new Error(`${key} must be a list of strings. Quote numeric values such as OIDs.`);
    }
    return v;
  });
}

function caConstraint(value: unknown): CAConstraint | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  const f = fieldsOf(value, 'ca_constraint', ['is_ca', 'max_path_len']);
  const maxPathLen = f['max_path_len'] ?? 0;
  if (typeof maxPathLen !== 'number' || !Number.isInteger(maxPathLen)) {
    throw new Error('max_path_len must be an integer.');
  }
  return CAConstraint.create({ IsCA: flag(f, 'is_ca'), MaxPathLen: maxPathLen });
}

function allowedFields(value: unknown): CSRAllowedFields | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  const f = fieldsOf(value, 'allowed_fields', ['subject', 'dns', 'ip', 'email', 'uri']);
  return CSRAllowedFields.create({
    Subject: flag(f, 'subject'),
    Dns: flag(f, 'dns'),
    Ip: flag(f, 'ip'),
    Email: flag(f, 'email'),
    Uri: flag(f, 'uri'),
  });
}

function extensions(f: Fields): X509Extension[] {
  return checkExtensions(
    list(f, 'extensions').map((raw, i) => {
      const e = fieldsOf(raw, `Extension ${i + 1}`, ['id', 'critical', 'value']);
      return X509Extension.create({
        ID: text(e, 'id'),
        Critical: flag(e, 'critical'),
        Value: text(e, 'value'),
      });
    }),
  );
}

function policies(f: Fields): CertificatePolicy[] {
  return checkPolicies(
    list(f, 'policies').map((raw, i) => {
      const what = `Policy ${i + 1}`;
      const p = fieldsOf(raw, what, ['oid', 'qualifiers']);
      return CertificatePolicy.create({
        ID: text(p, 'oid'),
        Qualifiers: list(p, 'qualifiers').map((q) => {
          const r = fieldsOf(q, `${what}, its qualifier`, ['type', 'value']);
          return { Type: text(r, 'type'), Value: text(r, 'value') };
        }),
      });
    }),
  );
}

/** The file name without its extension: the label of the profile, as the CLI names it */
function labelOf(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(0, dot) : base;
}

/** JSON as such, and anything else as YAML, whose parser loads with the first such file */
async function parseFile(fileName: string, content: string): Promise<unknown> {
  if (/\.json$/i.test(fileName)) {
    try {
      return JSON.parse(content);
    } catch {
      throw new Error(`${fileName} is not valid JSON.`);
    }
  }
  const { parse } = await import('yaml');
  try {
    return parse(content);
  } catch (err) {
    throw new Error(
      `${fileName} is not valid YAML: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err },
    );
  }
}

/**
 * The profile of a YAML or JSON file, labelled after the file. A key the
 * shape does not have is refused rather than dropped, so that nothing the
 * file says is lost on the way to the form; the throw names the mistake.
 */
export async function readProfileFile(fileName: string, content: string): Promise<CertProfile> {
  const f = fieldsOf(await parseFile(fileName, content), fileName, PROFILE_KEYS);
  return CertProfile.create({
    Label: labelOf(fileName),
    IssuerLabel: text(f, 'issuer_label'),
    Description: text(f, 'description'),
    Usages: strings(f, 'usages'),
    CAConstraint: caConstraint(f['ca_constraint']),
    OcspNoCheck: flag(f, 'ocsp_no_check'),
    Expiry: text(f, 'expiry'),
    MinExpiry: text(f, 'min_expiry'),
    Backdate: text(f, 'backdate'),
    Extensions: extensions(f),
    AllowedExtensions: strings(f, 'allowed_extensions'),
    AllowedNames: text(f, 'allowed_names'),
    AllowedDns: text(f, 'allowed_dns'),
    AllowedEmail: text(f, 'allowed_email'),
    AllowedUri: text(f, 'allowed_uri'),
    AllowedFields: allowedFields(f['allowed_fields']),
    Policies: policies(f),
    PoliciesCritical: flag(f, 'policies_critical'),
    AllowedRoles: strings(f, 'allowed_roles'),
    DeniedRoles: strings(f, 'denied_roles'),
    AllowedKeyAlgorithms: strings(f, 'allowed_key_algorithms'),
  });
}
