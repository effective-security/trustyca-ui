import { X509_CA_PEM, X509_EC_LEAF_PEM, X509_RSA_LEAF_PEM } from '../../testing/x509-fixtures';
import { pemDer } from './digest';
import { X509Error, extensionName, parseCertificate, parseCertificatePem } from './x509';

describe('x509', () => {
  it('reads an RSA leaf with its names, usages, addresses and policies', () => {
    const cert = parseCertificatePem(X509_RSA_LEAF_PEM);
    expect(cert.version).toBe(3);
    // the leading zero of a positive INTEGER is not part of the number
    expect(cert.serialHex).toBe('d1e2f3a4b5c6d7e8');
    expect(cert.signatureAlgorithm).toBe('ECDSA with SHA-384');
    expect(cert.publicKey).toBe('RSA 2048 bits');
    // as RFC 4514 and the server write a name: the most specific part first, a comma escaped
    expect(cert.subject).toBe(
      'CN=server.acme.test,OU=Web\\, Edge,O=Acme,L=Seattle,ST=Washington,C=US',
    );
    expect(cert.issuer).toBe('CN=Acme Issuing CA,O=Acme,C=US');
    expect(cert.notBefore.toISOString()).toBe('2026-12-18T10:00:00.000Z');
    expect(cert.notAfter.toISOString()).toBe('2027-03-18T10:00:00.000Z');
    expect(cert.names).toEqual([
      { kind: 'DNS', value: 'server.acme.test' },
      { kind: 'DNS', value: '*.acme.test' },
      { kind: 'IP', value: '192.0.2.10' },
      { kind: 'IP', value: '2001:db8::1' },
      { kind: 'Email', value: 'ops@acme.test' },
      { kind: 'URI', value: 'spiffe://acme.test/web' },
    ]);
    expect(cert.keyUsages).toEqual(['Digital signature', 'Key encipherment']);
    expect(cert.extendedKeyUsages).toEqual([
      'TLS server authentication',
      'TLS client authentication',
    ]);
    expect(cert.basicConstraints).toEqual({ ca: false });
    expect(cert.subjectKeyId).toBe('f62a757ed5171995080d1d46b180686bb0c77e77');
    expect(cert.authorityKeyId).toBe('89304a8be7bf5e8d592f129477ee66fbf4b3962c');
    expect(cert.ocsp).toEqual(['http://pki.acme.test/v1/ocsp/a1b2']);
    expect(cert.caIssuers).toEqual(['http://pki.acme.test/v1/cert/a1b2']);
    expect(cert.crl).toEqual(['http://pki.acme.test/v1/crl/a1b2']);
    expect(cert.policies).toEqual(['2.23.140.1.2.2', '1.3.6.1.4.1.99999.1.1']);
    expect(cert.extensions.map((e) => [e.name, e.critical])).toEqual([
      ['Basic constraints', true],
      ['Key usage', true],
      ['Extended key usage', false],
      ['Subject key identifier', false],
      ['Authority key identifier', false],
      ['Subject alternative name', false],
      ['Authority information access', false],
      ['CRL distribution points', false],
      ['Certificate policies', false],
    ]);
    expect(cert.unread).toEqual([]);
  });

  it('reads an ECDSA leaf and lists an extension it does not know by its OID', () => {
    const cert = parseCertificatePem(X509_EC_LEAF_PEM);
    expect(cert.serialHex).toBe('012cca');
    expect(cert.signatureAlgorithm).toBe('ECDSA with SHA-256');
    expect(cert.publicKey).toBe('ECDSA P-256');
    expect(cert.subject).toBe('CN=client.acme.test,O=Acme');
    // a GeneralizedTime: the validity ends after 2049
    expect(cert.notAfter.toISOString()).toBe('2057-01-01T00:00:00.000Z');
    expect(cert.names).toEqual([{ kind: 'DNS', value: 'client.acme.test' }]);
    expect(cert.keyUsages).toEqual(['Digital signature']);
    expect(cert.extendedKeyUsages).toEqual(['TLS client authentication']);
    expect(cert.ocsp).toEqual([]);
    expect(cert.crl).toEqual([]);
    expect(cert.policies).toEqual([]);
    expect(cert.extensions.map((e) => e.name)).toContain('1.3.6.1.4.1.99999.2');
    expect(cert.unread).toEqual([]);
  });

  it('reads a CA with its path length, and that it is its own issuer', () => {
    const cert = parseCertificatePem(X509_CA_PEM);
    expect(cert.publicKey).toBe('ECDSA P-384');
    expect(cert.subject).toBe(cert.issuer);
    expect(cert.basicConstraints).toEqual({ ca: true, pathLen: 0 });
    expect(cert.keyUsages).toEqual(['Certificate signing', 'CRL signing']);
    expect(cert.subjectKeyId).toBe('89304a8be7bf5e8d592f129477ee66fbf4b3962c');
    expect(cert.authorityKeyId).toBe('');
    expect(cert.names).toEqual([]);
  });

  it('keeps the certificate when one extension cannot be followed', () => {
    const der = pemDer(X509_EC_LEAF_PEM);
    expect(der).toBeDefined();
    if (!der) return;
    // the value of the key usage: OCTET STRING { BIT STRING 03 02 07 80 }; make the BIT STRING a NULL
    const at = der.findIndex(
      (_, i) =>
        der[i] === 0x03 && der[i + 1] === 0x02 && der[i + 2] === 0x07 && der[i + 3] === 0x80,
    );
    expect(at).toBeGreaterThan(0);
    const broken = der.slice();
    broken[at] = 0x05;
    const cert = parseCertificate(broken);
    expect(cert.unread).toEqual(['2.5.29.15']);
    expect(cert.keyUsages).toEqual([]);
    expect(cert.names).toEqual([{ kind: 'DNS', value: 'client.acme.test' }]);
  });

  it('refuses what is not a certificate', () => {
    expect(() => parseCertificatePem('')).toThrow(X509Error);
    expect(() => parseCertificatePem('no PEM here')).toThrow('no PEM block');
    // base64 that is no DER
    expect(() =>
      parseCertificatePem(
        '-----BEGIN CERTIFICATE-----\nMIIBszCCAVoCCQDqLeafCert\n-----END CERTIFICATE-----',
      ),
    ).toThrow(X509Error);
    const der = pemDer(X509_CA_PEM);
    expect(der).toBeDefined();
    if (!der) return;
    // cut short
    expect(() => parseCertificate(der.subarray(0, der.length - 10))).toThrow(X509Error);
    expect(() => parseCertificate(new Uint8Array())).toThrow(X509Error);
    // a SEQUENCE of something else
    expect(() => parseCertificate(new Uint8Array([0x30, 0x03, 0x02, 0x01, 0x05]))).toThrow(
      X509Error,
    );
    // an indefinite length is BER, not DER
    expect(() => parseCertificate(new Uint8Array([0x30, 0x80, 0x00, 0x00]))).toThrow(X509Error);
  });

  it('names the extensions it knows', () => {
    expect(extensionName('2.5.29.17')).toBe('Subject alternative name');
    expect(extensionName('1.3.6.1.5.5.7.1.26')).toBe('TN authorization list');
    expect(extensionName('1.2.3.4')).toBe('1.2.3.4');
  });
});
