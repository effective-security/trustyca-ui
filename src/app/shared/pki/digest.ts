import { parsePemBlocks } from '../forms/validators';

const PEM_LINE = 64;

/** The bytes of a base64 text */
function fromBase64(body: string): Uint8Array<ArrayBuffer> {
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/** The DER of the first PEM block of a text; undefined when it has none or its body is not base64 */
export function pemDer(text: string | null | undefined): Uint8Array<ArrayBuffer> | undefined {
  const [first] = parsePemBlocks(text);
  if (!first) {
    return undefined;
  }
  try {
    return fromBase64(first.body);
  } catch {
    return undefined;
  }
}

/**
 * The SHA-256 of the DER of the first PEM block, in lower case hex: the
 * digest of a signing request or of a certificate that the server,
 * `trustycactl` and `xpkitui` show, so that the people of two tiers compare
 * one text. '' when the text has no PEM block.
 */
export async function pemSha256(text: string | null | undefined): Promise<string> {
  const der = pemDer(text);
  if (!der) {
    return '';
  }
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', der));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * A digest as a person typed or pasted it, in the form the server compares:
 * lower case hex without the colons and the spaces. A text that is not hex
 * is returned trimmed, for the server to refuse.
 */
export function normalizeDigest(text: string | null | undefined): string {
  const trimmed = (text ?? '').trim();
  const hex = trimmed.replace(/[\s:]/g, '').toLowerCase();
  return /^[0-9a-f]*$/.test(hex) ? hex : trimmed;
}

/** True when both are the same digest, however they are written; false when either is empty */
export function sameDigest(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = normalizeDigest(a);
  return x !== '' && x === normalizeDigest(b);
}

/**
 * Why a pasted request or certificate is not sent: a person entered the
 * digest another tier showed, and the text has another one. '' when they
 * are the same or no digest was entered.
 */
export function digestProblem(
  what: 'request' | 'certificate',
  tier: string,
  digest: string,
  expected: string,
): string {
  if (!expected.trim() || sameDigest(digest, expected)) {
    return '';
  }
  const found = digest
    ? `its SHA-256 is ${groupDigest(digest)}`
    : 'its SHA-256 cannot be computed, the PEM is not base64';
  return `This is not the ${what} the ${tier} tier showed: ${found}. Nothing was sent.`;
}

/** True for the hex of a SHA-256, however it is written */
export function isSha256(text: string | null | undefined): boolean {
  return /^[0-9a-f]{64}$/.test(normalizeDigest(text));
}

/** A digest in groups of four characters, for two people who read it to each other */
export function groupDigest(hex: string | null | undefined): string {
  return (hex ?? '').match(/.{1,4}/g)?.join(' ') ?? '';
}

/**
 * A file as PEM text: a PEM file as it is, DER bytes wrapped in a block of
 * the type given (a CRL is published in DER). undefined for a file that is
 * neither: text without a PEM block.
 */
export function bytesToPem(bytes: Uint8Array, type: string): string | undefined {
  const text = new TextDecoder().decode(bytes);
  if (parsePemBlocks(text).length > 0) {
    return text.trim();
  }
  // DER starts with a SEQUENCE; anything else is not ASN.1 this console takes
  if (bytes.length < 2 || bytes[0] !== 0x30) {
    return undefined;
  }
  let binary = '';
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  const body =
    btoa(binary)
      .match(new RegExp(`.{1,${PEM_LINE}}`, 'g'))
      ?.join('\n') ?? '';
  return `-----BEGIN ${type}-----\n${body}\n-----END ${type}-----`;
}
