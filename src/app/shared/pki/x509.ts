import { pemDer } from './digest';

/**
 * What the console reads in an X.509 certificate (RFC 5280), from its DER,
 * to show it: the names, the key, the usages and the addresses its
 * extensions carry. It verifies nothing: no signature, no chain, no
 * validity. The server does that; this is a reading for a person.
 *
 * Framework-free. A certificate the reader cannot follow is refused with an
 * `X509Error` and never half read; an extension it knows and cannot follow
 * is named in `unread`, the rest of the certificate stays.
 */

export class X509Error extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'X509Error';
  }
}

export type AltNameKind = 'DNS' | 'IP' | 'Email' | 'URI' | 'Other';

export interface AltName {
  readonly kind: AltNameKind;
  readonly value: string;
}

export interface X509Extension {
  readonly oid: string;
  /** The name of the extension, its OID when the console has none */
  readonly name: string;
  readonly critical: boolean;
}

export interface X509Certificate {
  /** 1, 2 or 3 */
  readonly version: number;
  /** The serial number in lower case hex, as openssl prints it without the colons */
  readonly serialHex: string;
  readonly signatureAlgorithm: string;
  /** The algorithm of the key with its size or curve: 'RSA 2048 bits', 'ECDSA P-256' */
  readonly publicKey: string;
  /** The names as RFC 4514 writes them, the most specific first, as the server shows them */
  readonly subject: string;
  readonly issuer: string;
  readonly notBefore: Date;
  readonly notAfter: Date;
  readonly names: readonly AltName[];
  readonly keyUsages: readonly string[];
  readonly extendedKeyUsages: readonly string[];
  /** Undefined when the certificate has no basic constraints */
  readonly basicConstraints?: { readonly ca: boolean; readonly pathLen?: number };
  /** Lower case hex, '' when absent */
  readonly subjectKeyId: string;
  readonly authorityKeyId: string;
  readonly ocsp: readonly string[];
  readonly caIssuers: readonly string[];
  readonly crl: readonly string[];
  /** The policy OIDs */
  readonly policies: readonly string[];
  /** Every extension, in the order of the certificate */
  readonly extensions: readonly X509Extension[];
  /** The OIDs of the extensions the console knows and could not follow */
  readonly unread: readonly string[];
}

// --- DER ---

const UNIVERSAL = 0;
const CONTEXT = 2;
const TAG = {
  boolean: 1,
  integer: 2,
  bitString: 3,
  octetString: 4,
  oid: 6,
  utf8String: 12,
  sequence: 16,
  set: 17,
  printableString: 19,
  teletexString: 20,
  ia5String: 22,
  utcTime: 23,
  generalizedTime: 24,
  universalString: 28,
  bmpString: 30,
} as const;

interface Tlv {
  readonly cls: number;
  readonly tag: number;
  readonly content: Uint8Array;
  /** The offset after the value */
  readonly end: number;
}

function readTlv(bytes: Uint8Array, offset: number): Tlv {
  if (offset + 2 > bytes.length) {
    throw new X509Error('the data ends inside a value');
  }
  const first = bytes[offset];
  const tag = first & 0x1f;
  if (tag === 0x1f) {
    throw new X509Error('a tag number above 30 is not read');
  }
  let length = bytes[offset + 1];
  let at = offset + 2;
  if (length & 0x80) {
    const count = length & 0x7f;
    // DER has no indefinite length, and no certificate needs more than four bytes of it
    if (count === 0 || count > 4 || at + count > bytes.length) {
      throw new X509Error('a length is not DER');
    }
    length = 0;
    for (let i = 0; i < count; i++) {
      length = length * 256 + bytes[at++];
    }
  }
  const end = at + length;
  if (end > bytes.length) {
    throw new X509Error('a value is longer than the data');
  }
  return { cls: first >> 6, tag, content: bytes.subarray(at, end), end };
}

function children(content: Uint8Array): Tlv[] {
  const all: Tlv[] = [];
  let offset = 0;
  while (offset < content.length) {
    const tlv = readTlv(content, offset);
    all.push(tlv);
    offset = tlv.end;
  }
  return all;
}

const is = (tlv: Tlv | undefined, tag: number, cls: number = UNIVERSAL): tlv is Tlv =>
  tlv !== undefined && tlv.cls === cls && tlv.tag === tag;

function expect(tlv: Tlv | undefined, tag: number, what: string): Tlv {
  if (!is(tlv, tag)) {
    throw new X509Error(`${what} is not where a certificate has it`);
  }
  return tlv;
}

const hex = (bytes: Uint8Array): string =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

function oidText(content: Uint8Array): string {
  if (content.length === 0) {
    throw new X509Error('an object identifier is empty');
  }
  const arcs: number[] = [];
  let value = 0;
  for (const b of content) {
    value = value * 128 + (b & 0x7f);
    if (!(b & 0x80)) {
      arcs.push(value);
      value = 0;
    }
  }
  const [head, ...rest] = arcs;
  const first = Math.min(Math.floor(head / 40), 2);
  return [first, head - first * 40, ...rest].join('.');
}

function stringText(tlv: Tlv): string {
  switch (tlv.cls === UNIVERSAL ? tlv.tag : -1) {
    case TAG.bmpString: {
      let text = '';
      for (let i = 0; i + 1 < tlv.content.length; i += 2) {
        text += String.fromCharCode((tlv.content[i] << 8) | tlv.content[i + 1]);
      }
      return text;
    }
    case TAG.universalString: {
      let text = '';
      for (let i = 0; i + 3 < tlv.content.length; i += 4) {
        const view = new DataView(tlv.content.buffer, tlv.content.byteOffset + i, 4);
        text += String.fromCodePoint(view.getUint32(0));
      }
      return text;
    }
    case TAG.teletexString:
      return new TextDecoder('latin1').decode(tlv.content);
    case TAG.utf8String:
    case TAG.printableString:
    case TAG.ia5String:
      return new TextDecoder().decode(tlv.content);
    default:
      // a value of another type, as RFC 4514 writes it
      return '#' + hex(tlv.content);
  }
}

function timeValue(tlv: Tlv): Date {
  const text = new TextDecoder().decode(tlv.content);
  let match: RegExpExecArray | null = null;
  let year = 0;
  if (is(tlv, TAG.utcTime)) {
    match = /^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(text);
    // RFC 5280 section 4.1.2.5.1: 50 to 99 are the years of 19xx
    year = match ? Number(match[1]) + (Number(match[1]) >= 50 ? 1900 : 2000) : 0;
  } else if (is(tlv, TAG.generalizedTime)) {
    match = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(text);
    year = match ? Number(match[1]) : 0;
  }
  if (!match) {
    throw new X509Error('a time of the validity is not read');
  }
  const [, , month, day, hour, minute, second] = match.map(Number);
  return new Date(Date.UTC(year, month - 1, day, hour, minute, second));
}

// --- names ---

const ATTRIBUTE_NAMES: Record<string, string> = {
  '2.5.4.3': 'CN',
  '2.5.4.5': 'SERIALNUMBER',
  '2.5.4.6': 'C',
  '2.5.4.7': 'L',
  '2.5.4.8': 'ST',
  '2.5.4.9': 'STREET',
  '2.5.4.10': 'O',
  '2.5.4.11': 'OU',
  '2.5.4.17': 'POSTALCODE',
  '0.9.2342.19200300.100.1.25': 'DC',
  '1.2.840.113549.1.9.1': 'emailAddress',
};

/** A value of a name with the characters RFC 4514 escapes */
function escapeNameValue(value: string): string {
  return value
    .replace(/([,+"\\<>;])/g, '\\$1')
    .replace(/^([ #])/, '\\$1')
    .replace(/ $/, '\\ ');
}

function nameText(name: Tlv): string {
  const rdns = children(expect(name, TAG.sequence, 'A name').content).map((rdn) =>
    children(expect(rdn, TAG.set, 'A part of a name').content)
      .map((attribute) => {
        const [type, value] = children(expect(attribute, TAG.sequence, 'An attribute').content);
        const oid = oidText(expect(type, TAG.oid, 'The type of an attribute').content);
        if (!value) {
          throw new X509Error('an attribute of a name has no value');
        }
        const text = stringText(value);
        return `${ATTRIBUTE_NAMES[oid] ?? oid}=${text.startsWith('#') ? text : escapeNameValue(text)}`;
      })
      .join('+'),
  );
  return rdns.reverse().join(',');
}

// --- algorithms ---

const RSA = '1.2.840.113549.1.1.1';
const EC = '1.2.840.10045.2.1';

const KEY_ALGORITHMS: Record<string, string> = {
  [RSA]: 'RSA',
  '1.2.840.113549.1.1.10': 'RSA-PSS',
  [EC]: 'ECDSA',
  '1.3.101.112': 'Ed25519',
  '1.3.101.113': 'Ed448',
  '2.16.840.1.101.3.4.3.17': 'ML-DSA-44',
  '2.16.840.1.101.3.4.3.18': 'ML-DSA-65',
  '2.16.840.1.101.3.4.3.19': 'ML-DSA-87',
};

const CURVES: Record<string, string> = {
  '1.2.840.10045.3.1.7': 'P-256',
  '1.3.132.0.34': 'P-384',
  '1.3.132.0.35': 'P-521',
};

const SIGNATURE_ALGORITHMS: Record<string, string> = {
  '1.2.840.113549.1.1.5': 'RSA with SHA-1',
  '1.2.840.113549.1.1.10': 'RSA-PSS',
  '1.2.840.113549.1.1.11': 'RSA with SHA-256',
  '1.2.840.113549.1.1.12': 'RSA with SHA-384',
  '1.2.840.113549.1.1.13': 'RSA with SHA-512',
  '1.2.840.10045.4.1': 'ECDSA with SHA-1',
  '1.2.840.10045.4.3.2': 'ECDSA with SHA-256',
  '1.2.840.10045.4.3.3': 'ECDSA with SHA-384',
  '1.2.840.10045.4.3.4': 'ECDSA with SHA-512',
  '1.3.101.112': 'Ed25519',
  '1.3.101.113': 'Ed448',
  '2.16.840.1.101.3.4.3.17': 'ML-DSA-44',
  '2.16.840.1.101.3.4.3.18': 'ML-DSA-65',
  '2.16.840.1.101.3.4.3.19': 'ML-DSA-87',
};

/** The OID of an AlgorithmIdentifier and its parameters, when it has any */
function algorithm(tlv: Tlv | undefined, what: string): { oid: string; parameters?: Tlv } {
  const [oid, parameters] = children(expect(tlv, TAG.sequence, what).content);
  return { oid: oidText(expect(oid, TAG.oid, what).content), parameters };
}

/** The bits of an unsigned INTEGER: its length without the leading zeros */
function integerBits(content: Uint8Array): number {
  let at = 0;
  while (at < content.length - 1 && content[at] === 0) {
    at++;
  }
  return content.length === 0 ? 0 : (content.length - at - 1) * 8 + (32 - Math.clz32(content[at]));
}

function publicKeyText(spki: Tlv | undefined): string {
  const [id, key] = children(expect(spki, TAG.sequence, 'The public key').content);
  const { oid, parameters } = algorithm(id, 'The algorithm of the public key');
  const name = KEY_ALGORITHMS[oid] ?? oid;
  try {
    if (oid === RSA) {
      // the BIT STRING holds RSAPublicKey: the modulus, then the exponent
      const bits = expect(key, TAG.bitString, 'The public key').content.subarray(1);
      const [modulus] = children(expect(readTlv(bits, 0), TAG.sequence, 'The RSA key').content);
      return `${name} ${integerBits(expect(modulus, TAG.integer, 'The modulus').content)} bits`;
    }
    if (oid === EC && is(parameters, TAG.oid)) {
      const curve = oidText(parameters.content);
      return `${name} ${CURVES[curve] ?? curve}`;
    }
  } catch {
    // the algorithm alone
  }
  return name;
}

// --- extensions ---

const OID = {
  subjectKeyId: '2.5.29.14',
  keyUsage: '2.5.29.15',
  subjectAltName: '2.5.29.17',
  basicConstraints: '2.5.29.19',
  crlDistributionPoints: '2.5.29.31',
  certificatePolicies: '2.5.29.32',
  authorityKeyId: '2.5.29.35',
  extendedKeyUsage: '2.5.29.37',
  authorityInfoAccess: '1.3.6.1.5.5.7.1.1',
  ocsp: '1.3.6.1.5.5.7.48.1',
  caIssuers: '1.3.6.1.5.5.7.48.2',
} as const;

const EXTENSION_NAMES: Record<string, string> = {
  [OID.subjectKeyId]: 'Subject key identifier',
  [OID.keyUsage]: 'Key usage',
  [OID.subjectAltName]: 'Subject alternative name',
  '2.5.29.18': 'Issuer alternative name',
  [OID.basicConstraints]: 'Basic constraints',
  '2.5.29.30': 'Name constraints',
  [OID.crlDistributionPoints]: 'CRL distribution points',
  [OID.certificatePolicies]: 'Certificate policies',
  '2.5.29.33': 'Policy mappings',
  [OID.authorityKeyId]: 'Authority key identifier',
  '2.5.29.36': 'Policy constraints',
  [OID.extendedKeyUsage]: 'Extended key usage',
  '2.5.29.54': 'Inhibit any policy',
  [OID.authorityInfoAccess]: 'Authority information access',
  '1.3.6.1.5.5.7.1.11': 'Subject information access',
  '1.3.6.1.5.5.7.1.24': 'TLS feature',
  '1.3.6.1.5.5.7.1.26': 'TN authorization list',
  '1.3.6.1.5.5.7.48.1.5': 'OCSP no check',
  '1.3.6.1.4.1.11129.2.4.2': 'Signed certificate timestamps',
};

/** The key usages by their bit (RFC 5280 section 4.2.1.3) */
const KEY_USAGES = [
  'Digital signature',
  'Content commitment',
  'Key encipherment',
  'Data encipherment',
  'Key agreement',
  'Certificate signing',
  'CRL signing',
  'Encipher only',
  'Decipher only',
];

const EXTENDED_KEY_USAGES: Record<string, string> = {
  '2.5.29.37.0': 'Any purpose',
  '1.3.6.1.5.5.7.3.1': 'TLS server authentication',
  '1.3.6.1.5.5.7.3.2': 'TLS client authentication',
  '1.3.6.1.5.5.7.3.3': 'Code signing',
  '1.3.6.1.5.5.7.3.4': 'Email protection',
  '1.3.6.1.5.5.7.3.8': 'Time stamping',
  '1.3.6.1.5.5.7.3.9': 'OCSP signing',
};

/** The name of an extension, its OID when the console has none */
export function extensionName(oid: string): string {
  return EXTENSION_NAMES[oid] ?? oid;
}

function ipText(bytes: Uint8Array): string {
  if (bytes.length === 4) {
    return Array.from(bytes).join('.');
  }
  if (bytes.length !== 16) {
    return hex(bytes);
  }
  const groups: number[] = [];
  for (let i = 0; i < 16; i += 2) {
    groups.push((bytes[i] << 8) | bytes[i + 1]);
  }
  // the longest run of zero groups, of two or more, is written '::' (RFC 5952)
  let best = { start: -1, length: 1 };
  for (let i = 0; i < 8; i++) {
    let j = i;
    while (j < 8 && groups[j] === 0) {
      j++;
    }
    if (j - i > best.length) {
      best = { start: i, length: j - i };
    }
    i = Math.max(i, j - 1);
  }
  const text = (part: number[]) => part.map((g) => g.toString(16)).join(':');
  return best.start < 0
    ? text(groups)
    : `${text(groups.slice(0, best.start))}::${text(groups.slice(best.start + best.length))}`;
}

/** A GeneralName (RFC 5280 section 4.2.1.6) */
function generalName(tlv: Tlv): AltName {
  const ascii = () => new TextDecoder().decode(tlv.content);
  if (tlv.cls === CONTEXT) {
    switch (tlv.tag) {
      case 1:
        return { kind: 'Email', value: ascii() };
      case 2:
        return { kind: 'DNS', value: ascii() };
      case 6:
        return { kind: 'URI', value: ascii() };
      case 7:
        return { kind: 'IP', value: ipText(tlv.content) };
      case 4: {
        const [name] = children(tlv.content);
        return { kind: 'Other', value: nameText(name) };
      }
      case 8:
        return { kind: 'Other', value: oidText(tlv.content) };
    }
  }
  return { kind: 'Other', value: `[${tlv.tag}] ${hex(tlv.content)}` };
}

const uris = (names: readonly AltName[]): string[] =>
  names.filter((n) => n.kind === 'URI').map((n) => n.value);

interface Decoded {
  names: AltName[];
  keyUsages: string[];
  extendedKeyUsages: string[];
  basicConstraints?: { ca: boolean; pathLen?: number };
  subjectKeyId: string;
  authorityKeyId: string;
  ocsp: string[];
  caIssuers: string[];
  crl: string[];
  policies: string[];
}

/** The readers of the extensions the console shows, by OID; each takes the value of the extension */
const READERS: Record<string, (value: Uint8Array, into: Decoded) => void> = {
  [OID.subjectAltName]: (value, into) => {
    const names = expect(readTlv(value, 0), TAG.sequence, 'The alternative names');
    into.names = children(names.content).map(generalName);
  },
  [OID.keyUsage]: (value, into) => {
    const bits = expect(readTlv(value, 0), TAG.bitString, 'The key usage').content;
    into.keyUsages = KEY_USAGES.filter((_, bit) => {
      const byte = bits[1 + (bit >> 3)] ?? 0;
      return (byte & (0x80 >> (bit & 7))) !== 0;
    });
  },
  [OID.extendedKeyUsage]: (value, into) => {
    const usages = expect(readTlv(value, 0), TAG.sequence, 'The extended key usage');
    into.extendedKeyUsages = children(usages.content).map((usage) => {
      const oid = oidText(expect(usage, TAG.oid, 'An extended key usage').content);
      return EXTENDED_KEY_USAGES[oid] ?? oid;
    });
  },
  [OID.basicConstraints]: (value, into) => {
    const fields = children(expect(readTlv(value, 0), TAG.sequence, 'Basic constraints').content);
    const ca = is(fields[0], TAG.boolean) && fields[0].content[0] !== 0;
    const pathLen = fields.find((f) => is(f, TAG.integer));
    into.basicConstraints = pathLen
      ? { ca, pathLen: pathLen.content.reduce((n, b) => n * 256 + b, 0) }
      : { ca };
  },
  [OID.subjectKeyId]: (value, into) => {
    into.subjectKeyId = hex(expect(readTlv(value, 0), TAG.octetString, 'The key ID').content);
  },
  [OID.authorityKeyId]: (value, into) => {
    const fields = children(expect(readTlv(value, 0), TAG.sequence, 'The issuer key ID').content);
    // [0] keyIdentifier; the issuer and serial form is not shown
    const keyId = fields.find((f) => is(f, 0, CONTEXT));
    into.authorityKeyId = keyId ? hex(keyId.content) : '';
  },
  [OID.authorityInfoAccess]: (value, into) => {
    const list = expect(readTlv(value, 0), TAG.sequence, 'The authority information');
    for (const access of children(list.content)) {
      const [method, location] = children(expect(access, TAG.sequence, 'An access').content);
      const oid = oidText(expect(method, TAG.oid, 'An access method').content);
      const where = location ? generalName(location) : undefined;
      if (where?.kind !== 'URI') {
        continue;
      }
      if (oid === OID.ocsp) {
        into.ocsp.push(where.value);
      } else if (oid === OID.caIssuers) {
        into.caIssuers.push(where.value);
      }
    }
  },
  [OID.crlDistributionPoints]: (value, into) => {
    const points = expect(readTlv(value, 0), TAG.sequence, 'The CRL distribution points');
    for (const point of children(points.content)) {
      // DistributionPoint: [0] distributionPoint, in it [0] fullName, the GeneralNames
      const name = children(expect(point, TAG.sequence, 'A distribution point').content).find((f) =>
        is(f, 0, CONTEXT),
      );
      const fullName = name ? children(name.content).find((f) => is(f, 0, CONTEXT)) : undefined;
      if (fullName) {
        into.crl.push(...uris(children(fullName.content).map(generalName)));
      }
    }
  },
  [OID.certificatePolicies]: (value, into) => {
    const policies = expect(readTlv(value, 0), TAG.sequence, 'The policies');
    into.policies = children(policies.content).map((policy) => {
      const [id] = children(expect(policy, TAG.sequence, 'A policy').content);
      return oidText(expect(id, TAG.oid, 'A policy').content);
    });
  },
};

// --- the certificate ---

/**
 * Reads the DER of a certificate. Throws an X509Error for anything that is
 * not one.
 */
export function parseCertificate(der: Uint8Array): X509Certificate {
  const outer = expect(readTlv(der, 0), TAG.sequence, 'The certificate');
  const [tbs, signature] = children(outer.content);
  const fields = children(expect(tbs, TAG.sequence, 'The certificate').content);
  let at = 0;
  let version = 1;
  if (is(fields[at], 0, CONTEXT)) {
    const [number] = children(fields[at++].content);
    version = expect(number, TAG.integer, 'The version').content[0] + 1;
  }
  const serial = expect(fields[at++], TAG.integer, 'The serial number').content;
  at++; // the signature algorithm, again after the certificate
  const issuer = nameText(fields[at++]);
  const [notBefore, notAfter] = children(
    expect(fields[at++], TAG.sequence, 'The validity').content,
  );
  if (!notBefore || !notAfter) {
    throw new X509Error('the validity has no start or no end');
  }
  const subject = nameText(fields[at++]);
  const publicKey = publicKeyText(fields[at++]);

  const decoded: Decoded = {
    names: [],
    keyUsages: [],
    extendedKeyUsages: [],
    subjectKeyId: '',
    authorityKeyId: '',
    ocsp: [],
    caIssuers: [],
    crl: [],
    policies: [],
  };
  const extensions: X509Extension[] = [];
  const unread: string[] = [];
  // [3] EXPLICIT Extensions, after the optional unique identifiers [1] and [2]
  const wrapper = fields.slice(at).find((f) => is(f, 3, CONTEXT));
  if (wrapper) {
    const [list] = children(wrapper.content);
    for (const extension of children(expect(list, TAG.sequence, 'The extensions').content)) {
      const parts = children(expect(extension, TAG.sequence, 'An extension').content);
      const oid = oidText(expect(parts[0], TAG.oid, 'The type of an extension').content);
      const critical = is(parts[1], TAG.boolean) && parts[1].content[0] !== 0;
      const value = expect(parts[parts.length - 1], TAG.octetString, 'The value of an extension');
      extensions.push({ oid, name: extensionName(oid), critical });
      try {
        READERS[oid]?.(value.content, decoded);
      } catch {
        unread.push(oid);
      }
    }
  }

  const { oid } = algorithm(signature, 'The signature algorithm');
  return {
    version,
    serialHex: hex(serial.length > 1 && serial[0] === 0 ? serial.subarray(1) : serial),
    signatureAlgorithm: SIGNATURE_ALGORITHMS[oid] ?? oid,
    publicKey,
    subject,
    issuer,
    notBefore: timeValue(notBefore),
    notAfter: timeValue(notAfter),
    ...decoded,
    extensions,
    unread,
  };
}

/** Reads the first PEM block of a text as a certificate; throws an X509Error when it is none */
export function parseCertificatePem(pem: string | null | undefined): X509Certificate {
  const der = pemDer(pem);
  if (!der) {
    throw new X509Error('the text has no PEM block');
  }
  return parseCertificate(der);
}
