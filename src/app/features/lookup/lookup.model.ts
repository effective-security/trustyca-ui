import { PartialMessage } from '@protobuf-ts/runtime';
import { GetCertificateInfoRequest } from 'src/services/trustyca/protogen/cis';

/**
 * The rules of a lookup, without Angular (DESIGN.md section 8.6), as the
 * CIS of trustyca finds a certificate (`server/service/cis/cis.go`): by
 * its ID, by the key identifier of its issuer and its serial number, by
 * its SHA-256 thumbprint, or the newest certificate of a subject key. The
 * server compares the texts as it stored them: key identifiers and
 * thumbprints as lowercase hexadecimal, the serial number in decimal.
 */

export type LookupKind = 'serial' | 'sha256' | 'skid' | 'id';

export interface LookupOption {
  readonly value: LookupKind;
  /** The choice in the form */
  readonly label: string;
  /** The label of the field that takes the value */
  readonly field: string;
  readonly hint: string;
}

/** The ways to name a certificate, the one a relying party has first */
export const LOOKUP_KINDS: readonly LookupOption[] = [
  {
    value: 'serial',
    label: 'Issuer and serial number',
    field: 'Serial number',
    hint: 'Decimal, or hexadecimal written with 0x or with colons.',
  },
  {
    value: 'sha256',
    label: 'SHA-256 thumbprint',
    field: 'SHA-256 thumbprint',
    hint: 'The 64 hexadecimal digits of the hash of the certificate.',
  },
  {
    value: 'skid',
    label: 'Subject key identifier',
    field: 'Subject key identifier',
    hint: 'Finds the newest certificate of the key: a renewed key keeps its identifier.',
  },
  {
    value: 'id',
    label: 'Certificate ID',
    field: 'Certificate ID',
    hint: 'The ID the server gave the certificate.',
  },
];

/** A lookup as it is typed and as the address of the page keeps it */
export interface LookupQuery {
  readonly kind: LookupKind;
  readonly value: string;
  /** The key identifier of the issuer, for a lookup by serial number */
  readonly ikid: string;
}

/**
 * The hexadecimal digits of a key identifier or a thumbprint as the server
 * stores them: lowercase, without the colons or spaces of openssl and
 * without 0x. '' when the text is not whole bytes of hexadecimal.
 */
export function hexDigits(text: string): string {
  const digits = text.trim().replace(/^0x/i, '').replace(/[\s:]/g, '').toLowerCase();
  return /^[0-9a-f]+$/.test(digits) && digits.length % 2 === 0 ? digits : '';
}

/**
 * A serial number in decimal, as the server stores it. Digits alone are
 * decimal; 0x, a colon or a letter makes the text hexadecimal, which is
 * how openssl prints a long serial number. '' when it is neither.
 */
export function serialNumber(text: string): string {
  const typed = text.trim();
  if (/^\d+$/.test(typed)) {
    return BigInt(typed).toString();
  }
  const digits = typed.replace(/^0x/i, '').replace(/:/g, '');
  return /^[0-9a-f]+$/i.test(digits) ? BigInt(`0x${digits}`).toString() : '';
}

/** What is wrong with a lookup, by the field it is said at */
export interface LookupProblems {
  readonly value?: string;
  readonly ikid?: string;
}

export type LookupRequest =
  | { readonly request: PartialMessage<GetCertificateInfoRequest>; readonly problems?: undefined }
  | { readonly request?: undefined; readonly problems: LookupProblems };

/** The request of a lookup, or what the form says instead of sending one */
export function lookupRequest(query: LookupQuery): LookupRequest {
  const typed = query.value.trim();
  switch (query.kind) {
    case 'serial': {
      const serial = serialNumber(typed);
      const ikid = hexDigits(query.ikid);
      const problems: LookupProblems = {
        ...(serial
          ? {}
          : {
              value: typed
                ? 'Not a serial number: decimal digits, or hexadecimal with 0x or colons.'
                : 'Enter the serial number.',
            }),
        ...(ikid
          ? {}
          : {
              ikid: query.ikid.trim()
                ? 'Not a key identifier: hexadecimal digits, in whole bytes.'
                : 'Enter the key identifier of the issuer: a serial number is unique under one issuer only.',
            }),
      };
      return serial && ikid
        ? { request: { IssuerSerial: { IKID: ikid, SerialNumber: serial } } }
        : { problems };
    }
    case 'sha256': {
      const digest = hexDigits(typed);
      if (digest.length === 64) {
        return { request: { Sha256: digest } };
      }
      return {
        problems: {
          value: typed
            ? 'Not a SHA-256 thumbprint: 64 hexadecimal digits.'
            : 'Enter the SHA-256 thumbprint.',
        },
      };
    }
    case 'skid': {
      const skid = hexDigits(typed);
      if (skid) {
        return { request: { SKID: skid } };
      }
      return {
        problems: {
          value: typed
            ? 'Not a key identifier: hexadecimal digits, in whole bytes.'
            : 'Enter the subject key identifier.',
        },
      };
    }
    case 'id':
      // an ID of the server is a positive number
      if (/^\d+$/.test(typed) && !/^0+$/.test(typed)) {
        return { request: { ID: typed } };
      }
      return {
        problems: {
          value: typed ? 'Not a certificate ID: digits only.' : 'Enter the certificate ID.',
        },
      };
  }
}

/** The query parameters of a lookup: `by`, `q`, and `ikid` with a serial number */
export function lookupParams(query: LookupQuery): Record<string, string> {
  return {
    by: query.kind,
    q: query.value.trim(),
    ...(query.kind === 'serial' ? { ikid: query.ikid.trim() } : {}),
  };
}

/** The lookup an address names; undefined when it names none */
export function lookupQuery(params: { get(name: string): string | null }): LookupQuery | undefined {
  const kind = LOOKUP_KINDS.find((k) => k.value === params.get('by'))?.value;
  if (!kind) {
    return undefined;
  }
  return {
    kind,
    value: params.get('q') ?? '',
    ikid: kind === 'serial' ? (params.get('ikid') ?? '') : '',
  };
}

/** The words for the certificate that was not found */
export function lookupSubject(query: LookupQuery): string {
  const value = query.value.trim();
  switch (query.kind) {
    case 'serial':
      return `the serial number ${value} under the issuer key ${query.ikid.trim()}`;
    case 'sha256':
      return `the SHA-256 thumbprint ${value}`;
    case 'skid':
      return `the subject key identifier ${value}`;
    case 'id':
      return `the ID ${value}`;
  }
}
