import { PartialMessage } from '@protobuf-ts/runtime';
import { UpdateCertificateLabelRequest } from 'src/services/trustyca/protogen/ca';
import { Certificate } from 'src/services/trustyca/protogen/pkix';
import type { KvItem } from '../../shared/kv-list/kv-list';
import { X509Certificate, extensionName } from '../../shared/pki/x509';
import { parseMetadata } from './issue.model';

/**
 * The rules of the certificate page, without Angular (DESIGN.md section
 * 8.4): what the label form sends, as `UpdateCertificateLabel` of trustyca
 * takes it (`server/service/backend/cert.go`), and how the page words what
 * the X.509 reader found in the certificate.
 */

type MetadataValues = Readonly<Record<string, string>>;

/** The metadata as the text of the form: one `key=value` per line, by key */
export function metadataText(metadata: MetadataValues): string {
  return Object.keys(metadata)
    .sort((a, b) => a.localeCompare(b))
    .map((key) => `${key}=${metadata[key]}`)
    .join('\n');
}

/**
 * True when the form can hold the metadata: its lines read back as the
 * same entries. A key with '=' or a value over several lines, which an API
 * client may have set, cannot be written as lines; the form then leaves
 * the metadata alone.
 */
export function metadataEditable(metadata: MetadataValues): boolean {
  const { values, problem } = parseMetadata(metadataText(metadata));
  const keys = Object.keys(metadata);
  return (
    !problem &&
    keys.length === Object.keys(values).length &&
    keys.every((key) => values[key] === metadata[key])
  );
}

/**
 * Why the metadata of the form is not sent, '' when it is fine. The server
 * replaces the metadata only when the request carries entries: a request
 * without any keeps what the certificate has, so the last entry cannot be
 * removed here.
 */
export function metadataProblem(text: string, current: MetadataValues): string {
  const { values, problem } = parseMetadata(text);
  if (problem) {
    return problem;
  }
  if (Object.keys(values).length === 0 && Object.keys(current).length > 0) {
    return 'The server keeps the metadata it has when none is sent: leave at least one entry.';
  }
  return '';
}

export interface LabelValues {
  readonly label: string;
  /** `key=value` lines */
  readonly metadata: string;
}

/**
 * UpdateCertificateLabel for the form: the label, the metadata when the
 * form holds it, and the project of the certificate, the scope a role
 * granted in a project is authorized at
 */
export function labelRequest(
  cert: Pick<Certificate, 'ID' | 'ProjectID' | 'Metadata'>,
  values: LabelValues,
): PartialMessage<UpdateCertificateLabelRequest> {
  return {
    ID: cert.ID,
    Label: values.label.trim(),
    Metadata: metadataEditable(cert.Metadata) ? parseMetadata(values.metadata).values : {},
    ProjectID: cert.ProjectID,
  };
}

/** The certificate and its chain as one PEM file, the leaf first */
export function certificateBundle(cert: Pick<Certificate, 'Pem' | 'IssuersPem'>): string {
  return (
    [cert.Pem, cert.IssuersPem]
      .map((pem) => pem.trim())
      .filter(Boolean)
      .join('\n') + '\n'
  );
}

const NONE = 'None';
const list = (values: readonly string[]): string => values.join(', ');

function constraintsText(constraints: X509Certificate['basicConstraints']): string {
  if (!constraints) {
    return '';
  }
  if (!constraints.ca) {
    return 'Not a CA';
  }
  return constraints.pathLen === undefined
    ? 'CA, with CAs of any depth below it'
    : `CA, with at most ${constraints.pathLen} CA${constraints.pathLen === 1 ? '' : 's'} below it in a chain`;
}

/** What the console read in the certificate itself, as the rows of the page */
export function decodedFacts(cert: X509Certificate): KvItem[] {
  const facts: KvItem[] = [
    { key: 'Public key', value: cert.publicKey },
    { key: 'Signature', value: cert.signatureAlgorithm },
    { key: 'Serial number (hex)', value: cert.serialHex, mono: true },
    {
      key: 'Names',
      value: list(cert.names.map((name) => `${name.kind}: ${name.value}`)),
      empty: NONE,
    },
    { key: 'Key usage', value: list(cert.keyUsages), empty: NONE },
    { key: 'Extended key usage', value: list(cert.extendedKeyUsages), empty: NONE },
    { key: 'Basic constraints', value: constraintsText(cert.basicConstraints), empty: NONE },
    { key: 'OCSP', value: list(cert.ocsp), empty: 'None: no responder is named' },
    { key: 'CA issuers', value: list(cert.caIssuers), empty: NONE },
    { key: 'CRL distribution points', value: list(cert.crl), empty: 'None: no CRL is named' },
    { key: 'Policies', value: list(cert.policies), empty: NONE },
    {
      key: 'Extensions',
      value: list(cert.extensions.map((e) => (e.critical ? `${e.name} (critical)` : e.name))),
      empty: NONE,
    },
  ];
  if (cert.unread.length > 0) {
    facts.push({ key: 'Not read', value: list(cert.unread.map(extensionName)) });
  }
  return facts;
}
