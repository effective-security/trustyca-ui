import { Ceremony, CeremonyApproval } from 'src/services/trustyca/protogen/ca';
import {
  ApprovalDecision_Enum,
  Certificate,
  CeremonyStatus_Enum,
  CeremonyType_Enum,
} from 'src/services/trustyca/protogen/pkix';
import { KvItem } from '../../shared/kv-list/kv-list';
import { formatTime } from '../../shared/pipes/time';

/** The signed-in person, as the approvals of a ceremony name one */
export interface Person {
  /** The user ID of the token */
  readonly id: string;
  readonly email: string;
}

/** What the person may do with a ceremony now */
export interface CeremonyActions {
  readonly approve: boolean;
  readonly reject: boolean;
  readonly cancel: boolean;
  readonly execute: boolean;
}

/** The link of a ceremony page: its project is named, as a member of the project alone reads it */
export interface CeremonyLink {
  readonly commands: readonly string[];
  readonly queryParams: Record<string, string>;
}

const PRINCIPAL_USER = 'user:';

/** The statuses of a ceremony that still waits for a move */
const OPEN: readonly CeremonyStatus_Enum[] = [
  CeremonyStatus_Enum.Pending,
  CeremonyStatus_Enum.Approved,
  CeremonyStatus_Enum.Failed,
];

/** The types whose result is an issuer, named by the RefID of the ceremony */
const ISSUER_RESULTS: readonly CeremonyType_Enum[] = [
  CeremonyType_Enum.IssuerKey,
  CeremonyType_Enum.IssuerActivation,
  CeremonyType_Enum.IssuerImport,
  CeremonyType_Enum.IssuerDestruction,
];

/** What a ceremony of the type does, in the words of the page that asked for it */
const OPERATIONS: Record<CeremonyType_Enum, string> = {
  [CeremonyType_Enum.Unknown]: '',
  [CeremonyType_Enum.IssuerKey]: 'Makes the key of a new issuer',
  [CeremonyType_Enum.IssuerCertificate]: 'Signs the certificate of a CA from a request',
  [CeremonyType_Enum.IssuerActivation]: 'Activates an issuer with its signed certificate',
  [CeremonyType_Enum.IssuerImport]: 'Imports an issuer whose key exists in a provider',
  [CeremonyType_Enum.IssuerDestruction]: 'Destroys an issuer',
  [CeremonyType_Enum.PolicyChange]: 'Changes the approval policy',
};

/** True while the ceremony waits for an approval or its execution */
export function isOpen(c: Ceremony): boolean {
  return OPEN.includes(c.Status);
}

/**
 * True for a ceremony that waited past its ExpiresAt. The server answers
 * such a ceremony as Expired; this is for a page that was opened before.
 */
export function isExpired(c: Pick<Ceremony, 'Status' | 'ExpiresAt'>, now = Date.now()): boolean {
  const at = Date.parse(c.ExpiresAt);
  return OPEN.includes(c.Status) && !Number.isNaN(at) && at <= now;
}

/**
 * The methods whose roles the execution needs. The operation runs as the
 * person who executes: ExecuteCeremony is of an Admin, and a change of the
 * approval policy is of an Owner (SetPolicy).
 */
export function executeMethods(type: CeremonyType_Enum): readonly string[] {
  return type === CeremonyType_Enum.PolicyChange
    ? ['/pb.CA/ExecuteCeremony', '/pb.CA/SetPolicy']
    : ['/pb.CA/ExecuteCeremony'];
}

/** 'An Owner' for a change of the approval policy, 'An Admin' for the others */
export function executorText(type: CeremonyType_Enum): string {
  return type === CeremonyType_Enum.PolicyChange ? 'An Owner' : 'An Admin';
}

/** What the ceremony does, by its type: all a list knows, since its rows have no request */
export function operationText(type: CeremonyType_Enum): string {
  return OPERATIONS[type] ?? '';
}

/** What one ceremony does: a destruction says when its key is left */
export function ceremonyOperation(c: Pick<Ceremony, 'Type' | 'Request'>): string {
  const text = operationText(c.Type);
  return leavesKey(c) ? `${text} and leaves its key` : text;
}

/**
 * True for a destruction that does not ask the key provider to remove the
 * key (UpdateIssuerRequest.LeaveKey). It is read from the frozen request,
 * which is what runs: a server without the field drops it, and the
 * ceremony then does not say that the key is left.
 */
export function leavesKey(c: Pick<Ceremony, 'Type' | 'Request'>): boolean {
  if (c.Type !== CeremonyType_Enum.IssuerDestruction) {
    return false;
  }
  try {
    return (JSON.parse(c.Request) as { LeaveKey?: unknown } | null)?.LeaveKey === true;
  } catch {
    return false;
  }
}

export function ceremonyLink(c: Pick<Ceremony, 'ID' | 'ProjectID'>): CeremonyLink {
  return {
    commands: ['/ceremonies', c.ID],
    queryParams: c.ProjectID ? { project: c.ProjectID } : {},
  };
}

/** The decision of the person about the ceremony: a person counts once */
export function decisionOf(c: Ceremony, me: Person): CeremonyApproval | undefined {
  return c.Approvals.find(
    (a) =>
      (me.id !== '' && a.Principal === PRINCIPAL_USER + me.id) ||
      (me.email !== '' && a.Email === me.email),
  );
}

/** The approvals the ceremony has collected */
export function approvedCount(c: Ceremony): number {
  return c.Approvals.filter((a) => a.Decision === ApprovalDecision_Enum.Approved).length;
}

/** '1 of 2': the approvals it has and the number its policy asked for */
export function approvalsText(c: Ceremony): string {
  return `${approvedCount(c)} of ${c.Required}`;
}

/** The approvals still missing, never below zero */
export function missingApprovals(c: Ceremony): number {
  return Math.max(0, c.Required - approvedCount(c));
}

/**
 * The moves the status, the time and the caller scope allow. The caller
 * scope is the one of the organization: a person whose roles are granted
 * in a project only is offered none, and the server has the last word.
 */
export function ceremonyActions(
  c: Ceremony,
  me: Person,
  can: (method: string) => boolean,
  now = Date.now(),
): CeremonyActions {
  const waits = isOpen(c) && !isExpired(c, now);
  const undecided = waits && c.Status === CeremonyStatus_Enum.Pending && !decisionOf(c, me);
  return {
    approve: undecided && can('/pb.CA/ApproveCeremony'),
    reject: undecided && can('/pb.CA/RejectCeremony'),
    cancel: waits && can('/pb.CA/CancelCeremony'),
    execute:
      waits &&
      (c.Status === CeremonyStatus_Enum.Approved || c.Status === CeremonyStatus_Enum.Failed) &&
      executeMethods(c.Type).every(can),
  };
}

/** The route of the issuer the ceremony made or changed; undefined for another result */
export function issuerResult(c: Ceremony): string[] | undefined {
  return c.Status === CeremonyStatus_Enum.Executed && c.RefID && ISSUER_RESULTS.includes(c.Type)
    ? ['/issuers', c.RefID]
    : undefined;
}

/** True for a signing step that ran: its certificate can be read again */
export function hasSignedCertificate(c: Ceremony): boolean {
  return (
    c.Status === CeremonyStatus_Enum.Executed && c.Type === CeremonyType_Enum.IssuerCertificate
  );
}

const COMMON_NAME = /(?:^|,\s*)CN=([^,]+)/i;
const DEFAULT_STEM = 'ca-certificate';

/**
 * The name of the files of a signed certificate, without extension: the
 * label of its record, else the common name of its subject. The ceremony
 * is labelled after the issuer that signed, which is not what the files
 * are.
 */
export function signedFileStem(cert: Pick<Certificate, 'Label' | 'Subject'> | undefined): string {
  const name = cert?.Label.trim() || COMMON_NAME.exec(cert?.Subject ?? '')?.[1] || '';
  return (
    name
      .trim()
      .replace(/[^A-Za-z0-9._-]+/g, '-')
      .replace(/^[-.]+|[-.]+$/g, '') || DEFAULT_STEM
  );
}

/**
 * What a reviewer compares before approving (the rehearsal of the step):
 * the certificate that would be signed, or the one at hand, with the
 * digests the other tier shows. Only what the server filled is listed.
 */
export function previewItems(c: Ceremony): KvItem[] {
  const p = c.Preview;
  if (!p) {
    return [];
  }
  const items: KvItem[] = [];
  const add = (key: string, value: string, mono = false) => {
    if (value) {
      items.push({ key, value, mono });
    }
  };
  add('Subject', p.Subject, true);
  add('Issued by', p.Issuer, true);
  add('Issuer', p.IssuerLabel);
  add('Replaces issuer', p.ReplaceID, true);
  add('Replaced certificate SHA-256', p.ReplaceSha256, true);
  // as they were when the ceremony was created: the issuer may be archived since
  add('Active issuer when requested', p.ActiveID, true);
  add('Its certificate SHA-256 when requested', p.ActiveSha256, true);
  add('Signed by', p.SignerLabel);
  add('Profile', p.Profile);
  if (p.NotBefore || p.NotAfter) {
    add('Validity', `${formatTime(p.NotBefore, 'date')} to ${formatTime(p.NotAfter, 'date')}`);
  }
  if (p.IsCA) {
    add('Basic constraints', p.PathLen < 0 ? 'CA' : `CA, path length ${p.PathLen}`);
  }
  add('Key usage', p.KeyUsages.join(', '));
  add('Key', p.KeyAlgorithm);
  add('Key provider', p.KeyProvider);
  if (c.Type === CeremonyType_Enum.IssuerDestruction) {
    add(
      'Private key',
      leavesKey(c)
        ? `Left in ${p.KeyProvider}, which is not asked to remove it`
        : 'Destroyed, unless its key provider removes no keys',
    );
  }
  add('Signature', p.SignatureAlgorithm);
  add('Issuer certificate URL', p.IssuerURLs.join(', '), true);
  add('OCSP URL', p.OcspURLs.join(', '), true);
  add('CRL URL', p.CrlURLs.join(', '), true);
  add('SHA-256 of the request', p.RequestSha256, true);
  add('SHA-256 of the certificate', p.Sha256, true);
  return items;
}

/** The request the ceremony froze, indented; as stored when it is not JSON */
export function requestText(c: Ceremony): string {
  try {
    return JSON.stringify(JSON.parse(c.Request), null, 2);
  } catch {
    return c.Request;
  }
}

/**
 * The record of a ceremony to keep as a file: what was asked, its digest,
 * who decided and who ran it. It is not sealed: the sealed evidence of a
 * tier run with `xpkitui` is the one of its session.
 */
export function ceremonyRecord(c: Ceremony): string {
  return JSON.stringify(Ceremony.toJson(c, { emitDefaultValues: false }), null, 2) + '\n';
}

/** 'ceremony-<id>.json' */
export function recordFileName(c: Ceremony): string {
  return `ceremony-${c.ID}.json`;
}
