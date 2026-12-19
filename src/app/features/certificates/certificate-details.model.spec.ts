import { parseCertificatePem } from '../../shared/pki/x509';
import { certificate } from '../../testing/fake-ca';
import { X509_CA_PEM, X509_EC_LEAF_PEM, X509_RSA_LEAF_PEM } from '../../testing/x509-fixtures';
import {
  certificateBundle,
  decodedFacts,
  labelRequest,
  metadataEditable,
  metadataProblem,
  metadataText,
} from './certificate-details.model';

describe('certificate details model', () => {
  it('writes the metadata as key=value lines, by key', () => {
    expect(metadataText({ owner: 'payments-team', env: 'prod', note: '' })).toBe(
      'env=prod\nnote=\nowner=payments-team',
    );
    expect(metadataText({})).toBe('');
  });

  it('holds only the metadata that reads back from its lines', () => {
    expect(metadataEditable({})).toBe(true);
    expect(metadataEditable({ owner: 'payments-team', url: 'https://a.test/?q=1' })).toBe(true);
    // what an API client can set and a line cannot say
    expect(metadataEditable({ 'a=b': 'c' })).toBe(false);
    expect(metadataEditable({ note: 'two\nlines' })).toBe(false);
    expect(metadataEditable({ note: ' padded ' })).toBe(false);
    expect(metadataEditable({ ' key': 'v' })).toBe(false);
  });

  it('refuses lines that are no metadata, and an emptied metadata the server would keep', () => {
    expect(metadataProblem('owner=payments-team\nenv=prod', {})).toBe('');
    expect(metadataProblem('', {})).toBe('');
    expect(metadataProblem('owner', {})).toBe('"owner" is not key=value');
    expect(metadataProblem('a=1\na=2', {})).toBe('The key a is there twice');
    expect(metadataProblem(' \n', { owner: 'payments-team' })).toContain(
      'leave at least one entry',
    );
    expect(metadataProblem('env=prod', { owner: 'payments-team' })).toBe('');
  });

  it('sends the label, the metadata of the form and the project of the certificate', () => {
    const cert = certificate({ ID: 'c7', ProjectID: 'p1', Metadata: { owner: 'payments-team' } });
    expect(
      labelRequest(cert, { label: '  web frontend ', metadata: 'owner=web\nenv=prod' }),
    ).toEqual({
      ID: 'c7',
      Label: 'web frontend',
      Metadata: { owner: 'web', env: 'prod' },
      ProjectID: 'p1',
    });
    // an empty label removes it
    expect(labelRequest(certificate(), { label: '', metadata: '' })).toEqual({
      ID: 'c1',
      Label: '',
      Metadata: {},
      ProjectID: '',
    });
  });

  it('leaves alone the metadata the form cannot hold', () => {
    const cert = certificate({ Metadata: { note: 'two\nlines' } });
    expect(labelRequest(cert, { label: 'kept', metadata: 'anything=else' }).Metadata).toEqual({});
  });

  it('bundles the certificate before its chain', () => {
    expect(certificateBundle({ Pem: 'LEAF\n', IssuersPem: '\nCA1\nCA2\n' })).toBe(
      'LEAF\nCA1\nCA2\n',
    );
    expect(certificateBundle({ Pem: 'LEAF', IssuersPem: '' })).toBe('LEAF\n');
  });

  describe('what the certificate says', () => {
    const facts = (pem: string) =>
      Object.fromEntries(decodedFacts(parseCertificatePem(pem)).map((f) => [f.key, f.value]));

    it('words a leaf with its names, usages and addresses', () => {
      expect(facts(X509_RSA_LEAF_PEM)).toEqual({
        'Public key': 'RSA 2048 bits',
        Signature: 'ECDSA with SHA-384',
        'Serial number (hex)': 'd1e2f3a4b5c6d7e8',
        Names:
          'DNS: server.acme.test, DNS: *.acme.test, IP: 192.0.2.10, IP: 2001:db8::1, Email: ops@acme.test, URI: spiffe://acme.test/web',
        'Key usage': 'Digital signature, Key encipherment',
        'Extended key usage': 'TLS server authentication, TLS client authentication',
        'Basic constraints': 'Not a CA',
        OCSP: 'http://pki.acme.test/v1/ocsp/a1b2',
        'CA issuers': 'http://pki.acme.test/v1/cert/a1b2',
        'CRL distribution points': 'http://pki.acme.test/v1/crl/a1b2',
        Policies: '2.23.140.1.2.2, 1.3.6.1.4.1.99999.1.1',
        Extensions:
          'Basic constraints (critical), Key usage (critical), Extended key usage, Subject key identifier, Authority key identifier, Subject alternative name, Authority information access, CRL distribution points, Certificate policies',
      });
    });

    it('says what a certificate does not have', () => {
      const rows = decodedFacts(parseCertificatePem(X509_EC_LEAF_PEM));
      const row = (key: string) => rows.find((f) => f.key === key);
      expect(row('OCSP')).toEqual({ key: 'OCSP', value: '', empty: 'None: no responder is named' });
      expect(row('CRL distribution points')?.empty).toBe('None: no CRL is named');
      expect(row('Policies')).toEqual({ key: 'Policies', value: '', empty: 'None' });
      // an extension the console has no name for is there by its OID
      expect(row('Extensions')?.value).toContain('1.3.6.1.4.1.99999.2');
      expect(row('Not read')).toBeUndefined();
    });

    it('words the constraints of a CA', () => {
      expect(facts(X509_CA_PEM)['Basic constraints']).toBe(
        'CA, with at most 0 CAs below it in a chain',
      );
      expect(facts(X509_CA_PEM)['Key usage']).toBe('Certificate signing, CRL signing');
      const parsed = parseCertificatePem(X509_CA_PEM);
      const wording = (basicConstraints: { ca: boolean; pathLen?: number } | undefined) =>
        decodedFacts({ ...parsed, basicConstraints }).find((f) => f.key === 'Basic constraints');
      expect(wording({ ca: true })?.value).toBe('CA, with CAs of any depth below it');
      expect(wording({ ca: true, pathLen: 1 })?.value).toBe(
        'CA, with at most 1 CA below it in a chain',
      );
      expect(wording(undefined)).toEqual({ key: 'Basic constraints', value: '', empty: 'None' });
    });

    it('names an extension it knows and could not follow', () => {
      const parsed = parseCertificatePem(X509_EC_LEAF_PEM);
      const rows = decodedFacts({ ...parsed, unread: ['2.5.29.15', '1.2.3.4'] });
      expect(rows.find((f) => f.key === 'Not read')?.value).toBe('Key usage, 1.2.3.4');
    });
  });
});
