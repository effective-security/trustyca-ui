import { CERT_PEM, CSR_PEM, REQUEST_SHA256, SIGNED_SHA256 } from '../../testing/fake-ca';
import {
  bytesToPem,
  digestProblem,
  groupDigest,
  isSha256,
  normalizeDigest,
  pemDer,
  pemSha256,
  sameDigest,
} from './digest';

// 'abc' in base64 is 'YWJj'; SHA-256('abc') is the FIPS 180 example
const ABC_PEM = '-----BEGIN CERTIFICATE REQUEST-----\nYWJj\n-----END CERTIFICATE REQUEST-----';
const ABC_SHA256 = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';

describe('digest', () => {
  it('reads the DER of the first PEM block', () => {
    expect(Array.from(pemDer(ABC_PEM) ?? [])).toEqual([0x61, 0x62, 0x63]);
    expect(Array.from(pemDer(`${ABC_PEM}\n${ABC_PEM.replace('YWJj', 'eHl6')}`) ?? [])).toEqual([
      0x61, 0x62, 0x63,
    ]);
    expect(pemDer('')).toBeUndefined();
    expect(pemDer(undefined)).toBeUndefined();
    expect(pemDer('not a PEM')).toBeUndefined();
    expect(pemDer('-----BEGIN X-----\nYQ\n-----END Y-----')).toBeUndefined();
  });

  it('digests the DER, not the text around it', async () => {
    expect(await pemSha256(ABC_PEM)).toBe(ABC_SHA256);
    expect(await pemSha256(`\n  ${ABC_PEM.replace('YWJj', 'YW\nJj')}\n\n`)).toBe(ABC_SHA256);
    expect(await pemSha256('no block')).toBe('');
  });

  it('takes a digest however it is written', () => {
    expect(normalizeDigest(' BA:78:16 bf ')).toBe('ba7816bf');
    expect(normalizeDigest('')).toBe('');
    expect(normalizeDigest(undefined)).toBe('');
    expect(normalizeDigest(' sha256:xyz ')).toBe('sha256:xyz');
    expect(sameDigest('BA:78', 'ba78')).toBe(true);
    expect(sameDigest('ba78', 'ba79')).toBe(false);
    expect(sameDigest('', '')).toBe(false);
    expect(isSha256(ABC_SHA256.toUpperCase())).toBe(true);
    expect(isSha256(ABC_SHA256.slice(2))).toBe(false);
    expect(isSha256('zz'.repeat(32))).toBe(false);
    expect(groupDigest('ba7816bf8f')).toBe('ba78 16bf 8f');
    expect(groupDigest('')).toBe('');
  });

  it('says why a text is not the one the other tier showed', () => {
    expect(digestProblem('request', 'requesting', ABC_SHA256, '')).toBe('');
    expect(digestProblem('request', 'requesting', ABC_SHA256, '  ')).toBe('');
    expect(digestProblem('request', 'requesting', ABC_SHA256, ABC_SHA256.toUpperCase())).toBe('');
    expect(digestProblem('request', 'requesting', ABC_SHA256, 'ff'.repeat(32))).toBe(
      'This is not the request the requesting tier showed: its SHA-256 is ' +
        `${groupDigest(ABC_SHA256)}. Nothing was sent.`,
    );
    // a text whose digest cannot be computed is never taken for the expected one
    expect(digestProblem('certificate', 'signing', '', ABC_SHA256)).toBe(
      'This is not the certificate the signing tier showed: its SHA-256 cannot be computed, ' +
        'the PEM is not base64. Nothing was sent.',
    );
  });

  it('computes the digests the fakes of the tests give', async () => {
    expect(await pemSha256(CSR_PEM)).toBe(REQUEST_SHA256);
    expect(await pemSha256(CERT_PEM)).toBe(SIGNED_SHA256);
  });

  it('wraps DER in a PEM block and keeps a PEM file as it is', () => {
    const der = new Uint8Array([0x30, 0x03, 0x02, 0x01, 0x05]);
    expect(bytesToPem(der, 'X509 CRL')).toBe(
      '-----BEGIN X509 CRL-----\nMAMCAQU=\n-----END X509 CRL-----',
    );
    expect(bytesToPem(new TextEncoder().encode(`  ${ABC_PEM}\n`), 'X509 CRL')).toBe(ABC_PEM);
    expect(bytesToPem(new TextEncoder().encode('hello'), 'X509 CRL')).toBeUndefined();
    expect(bytesToPem(new Uint8Array([0x30]), 'X509 CRL')).toBeUndefined();
    const long = bytesToPem(new Uint8Array([0x30, ...new Array<number>(100).fill(7)]), 'X509 CRL');
    expect(long?.split('\n').map((l) => l.length)).toEqual([24, 64, 64, 8, 22]);
  });
});
