import {
  LOOKUP_KINDS,
  hexDigits,
  lookupParams,
  lookupQuery,
  lookupRequest,
  lookupSubject,
  serialNumber,
} from './lookup.model';

const SHA256 = 'cd34ef56ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12cd34';
const params = (values: Record<string, string>) => ({
  get: (name: string) => values[name] ?? null,
});

describe('lookup rules', () => {
  it('offers the four ways the CIS finds a certificate', () => {
    expect(LOOKUP_KINDS.map((k) => k.value)).toEqual(['serial', 'sha256', 'skid', 'id']);
  });

  it('reads hexadecimal as openssl and people write it, into what the server stores', () => {
    expect(hexDigits('A1:B2:C3:D4')).toBe('a1b2c3d4');
    expect(hexDigits('  a1 b2 c3 d4 ')).toBe('a1b2c3d4');
    expect(hexDigits('0xA1B2')).toBe('a1b2');
    expect(hexDigits('a1b2c3d4')).toBe('a1b2c3d4');
    // not hexadecimal, and not whole bytes
    expect(hexDigits('leaf-skid')).toBe('');
    expect(hexDigits('a1b')).toBe('');
    expect(hexDigits('')).toBe('');
  });

  it('reads a serial number in decimal or in hexadecimal, into decimal', () => {
    expect(serialNumber('15123918387413440488')).toBe('15123918387413440488');
    expect(serialNumber(' 0077001 ')).toBe('77001');
    expect(serialNumber('0xD1E2F3A4B5C6D7E8')).toBe('15123918387413440488');
    expect(serialNumber('d1:e2:f3:a4:b5:c6:d7:e8')).toBe('15123918387413440488');
    expect(serialNumber('D1E2F3A4B5C6D7E8')).toBe('15123918387413440488');
    // digits alone are decimal; a colon makes them hexadecimal
    expect(serialNumber('1020')).toBe('1020');
    expect(serialNumber('10:20')).toBe('4128');
    // longer than a number of JavaScript holds
    expect(serialNumber('0x' + 'ff'.repeat(20))).toBe(
      '1461501637330902918203684832716283019655932542975',
    );
    expect(serialNumber('')).toBe('');
    expect(serialNumber('12 34')).toBe('');
    expect(serialNumber('serial')).toBe('');
  });

  it('asks by issuer and serial number', () => {
    expect(lookupRequest({ kind: 'serial', value: '0x12D29', ikid: 'A1:B2:C3:D4:E5:F6' })).toEqual({
      request: { IssuerSerial: { IKID: 'a1b2c3d4e5f6', SerialNumber: '77097' } },
    });
  });

  it('says at each field what a lookup by serial number misses', () => {
    expect(lookupRequest({ kind: 'serial', value: '', ikid: '' }).problems).toEqual({
      value: 'Enter the serial number.',
      ikid: 'Enter the key identifier of the issuer: a serial number is unique under one issuer only.',
    });
    expect(lookupRequest({ kind: 'serial', value: 'x1', ikid: 'a1b2' }).problems).toEqual({
      value: 'Not a serial number: decimal digits, or hexadecimal with 0x or colons.',
    });
    expect(lookupRequest({ kind: 'serial', value: '77001', ikid: 'issuing' }).problems).toEqual({
      ikid: 'Not a key identifier: hexadecimal digits, in whole bytes.',
    });
  });

  it('asks by a thumbprint of 64 hexadecimal digits', () => {
    expect(lookupRequest({ kind: 'sha256', value: SHA256.toUpperCase(), ikid: '' })).toEqual({
      request: { Sha256: SHA256 },
    });
    const colons = SHA256.replace(/(..)(?=.)/g, '$1:');
    expect(lookupRequest({ kind: 'sha256', value: colons, ikid: '' }).request).toEqual({
      Sha256: SHA256,
    });
    expect(lookupRequest({ kind: 'sha256', value: SHA256.slice(2), ikid: '' }).problems).toEqual({
      value: 'Not a SHA-256 thumbprint: 64 hexadecimal digits.',
    });
    expect(lookupRequest({ kind: 'sha256', value: ' ', ikid: '' }).problems).toEqual({
      value: 'Enter the SHA-256 thumbprint.',
    });
  });

  it('asks by a subject key identifier', () => {
    expect(lookupRequest({ kind: 'skid', value: 'F6:2A:75:7E', ikid: 'ignored' })).toEqual({
      request: { SKID: 'f62a757e' },
    });
    expect(lookupRequest({ kind: 'skid', value: 'key', ikid: '' }).problems).toEqual({
      value: 'Not a key identifier: hexadecimal digits, in whole bytes.',
    });
    expect(lookupRequest({ kind: 'skid', value: '', ikid: '' }).problems).toEqual({
      value: 'Enter the subject key identifier.',
    });
  });

  it('asks by an ID, which is a positive number', () => {
    expect(lookupRequest({ kind: 'id', value: ' 96421 ', ikid: '' })).toEqual({
      request: { ID: '96421' },
    });
    for (const value of ['c5', '0', '-4', '1.5']) {
      expect(lookupRequest({ kind: 'id', value, ikid: '' }).problems).toEqual({
        value: 'Not a certificate ID: digits only.',
      });
    }
    expect(lookupRequest({ kind: 'id', value: '', ikid: '' }).problems).toEqual({
      value: 'Enter the certificate ID.',
    });
  });

  it('keeps a lookup in the address as it was typed, and reads it back', () => {
    const serial = { kind: 'serial', value: ' 0x12D29 ', ikid: ' A1:B2 ' } as const;
    expect(lookupParams(serial)).toEqual({ by: 'serial', q: '0x12D29', ikid: 'A1:B2' });
    expect(lookupQuery(params(lookupParams(serial)))).toEqual({
      kind: 'serial',
      value: '0x12D29',
      ikid: 'A1:B2',
    });
    // the key of an issuer belongs to a lookup by serial number only
    expect(lookupParams({ kind: 'sha256', value: SHA256, ikid: 'a1b2' })).toEqual({
      by: 'sha256',
      q: SHA256,
    });
    expect(lookupQuery(params({ by: 'skid', q: 'a1b2', ikid: 'ffff' }))).toEqual({
      kind: 'skid',
      value: 'a1b2',
      ikid: '',
    });
    expect(lookupQuery(params({ by: 'id' }))).toEqual({ kind: 'id', value: '', ikid: '' });
  });

  it('reads no lookup in an address that names none it knows', () => {
    expect(lookupQuery(params({}))).toBeUndefined();
    expect(lookupQuery(params({ q: 'a1b2' }))).toBeUndefined();
    expect(lookupQuery(params({ by: 'subject', q: 'CN=x' }))).toBeUndefined();
  });

  it('names what was looked for', () => {
    expect(lookupSubject({ kind: 'serial', value: '77001', ikid: 'a1b2' })).toBe(
      'the serial number 77001 under the issuer key a1b2',
    );
    expect(lookupSubject({ kind: 'sha256', value: 'ab', ikid: '' })).toBe(
      'the SHA-256 thumbprint ab',
    );
    expect(lookupSubject({ kind: 'skid', value: 'ab', ikid: '' })).toBe(
      'the subject key identifier ab',
    );
    expect(lookupSubject({ kind: 'id', value: '7', ikid: '' })).toBe('the ID 7');
  });
});
