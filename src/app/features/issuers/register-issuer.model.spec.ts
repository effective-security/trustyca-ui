import { AuthorityType_Enum } from 'src/services/trustyca/protogen/pkix';
import { configToValues } from './issuer-config.model';
import {
  KEY_ALGOS,
  KEY_SIZES,
  RegisterIssuerValues,
  buildIssuerKeyCeremony,
  buildRegisterIssuerRequest,
  hasSubject,
  keyLabel,
  keySpecLabel,
  parseLines,
  renewalKey,
  requestedSigning,
  signingModes,
  subjectText,
  toX509Subject,
  validateRegistration,
} from './register-issuer.model';

const values = (over: Partial<RegisterIssuerValues> = {}): RegisterIssuerValues => ({
  projectId: '',
  label: 'issuing2',
  type: AuthorityType_Enum.Issuing,
  subject: {
    CommonName: 'Acme Issuing CA 2',
    Organisation: 'Acme',
    OrganisationalUnit: '',
    Country: 'US',
    State: '',
    Locality: '',
    SerialNumber: '',
  },
  san: '',
  keyAlgo: 'ECDSA',
  keySize: 256,
  keyProvider: '',
  signing: 'parent',
  parentId: 'i1',
  profile: 'tenant_ca',
  config: configToValues(undefined),
  note: '',
  ...over,
});

const emptySubject = {
  CommonName: '',
  Organisation: '',
  OrganisationalUnit: '',
  Country: '',
  State: '',
  Locality: '',
  SerialNumber: '',
};

describe('register issuer model', () => {
  it('offers self-signing to a Root and the signed modes to the others', () => {
    expect(signingModes(AuthorityType_Enum.Root)).toEqual(['self']);
    for (const t of [
      AuthorityType_Enum.Intermediate,
      AuthorityType_Enum.Issuing,
      AuthorityType_Enum.Shaken,
      AuthorityType_Enum.ShakenDelegated,
    ]) {
      // there is no platform issuer: a parent is of the org, or in another tier
      expect(signingModes(t)).toEqual(['parent', 'external']);
    }
  });

  it('takes the signing mode of a link when the type allows it', () => {
    expect(requestedSigning('external', AuthorityType_Enum.Issuing)).toBe('external');
    expect(requestedSigning('parent', AuthorityType_Enum.Intermediate)).toBe('parent');
    expect(requestedSigning('self', AuthorityType_Enum.Root)).toBe('self');
    expect(requestedSigning('external', AuthorityType_Enum.Root)).toBeUndefined();
    expect(requestedSigning('self', AuthorityType_Enum.Issuing)).toBeUndefined();
    expect(requestedSigning('platform', AuthorityType_Enum.Issuing)).toBeUndefined();
    expect(requestedSigning(null, AuthorityType_Enum.Issuing)).toBeUndefined();
    expect(requestedSigning('', AuthorityType_Enum.Issuing)).toBeUndefined();
  });

  it('requires a subject, a parent unless Root or external, and a CA profile with a signer', () => {
    expect(validateRegistration(values())).toEqual([]);
    expect(validateRegistration(values({ subject: emptySubject }))).toEqual([
      'The subject needs a common name or at least one name field.',
    ]);
    expect(hasSubject({ ...emptySubject, Organisation: 'Acme' })).toBe(true);
    expect(validateRegistration(values({ parentId: '' }))).toEqual(['Choose the parent issuer.']);
    expect(validateRegistration(values({ signing: 'external', profile: '' }))).toEqual([]);
    expect(validateRegistration(values({ profile: ' ' }))).toEqual([
      'The CA profile the signer uses is required.',
    ]);
    expect(
      validateRegistration(
        values({
          type: AuthorityType_Enum.Root,
          signing: 'self',
          parentId: '',
          profile: 'root_ca',
        }),
      ),
    ).toEqual([]);
    expect(validateRegistration(values({ type: AuthorityType_Enum.Root }))).toEqual([
      'A Root issuer is self-signed.',
    ]);
    expect(validateRegistration(values({ signing: 'self' }))).toEqual([
      'Choose how the issuer certificate is signed.',
    ]);
    expect(validateRegistration(values({ label: '  ', type: AuthorityType_Enum.Unknown }))).toEqual(
      ['A label is required.', 'Choose the type of the authority.'],
    );
    expect(validateRegistration(values({ keyAlgo: 'RSA', keySize: 256 }))).toEqual([
      'RSA does not accept a key of 256 bits.',
    ]);
    expect(validateRegistration(values({ keyAlgo: 'ML-DSA', keySize: 65 }))).toEqual([]);
    expect(validateRegistration(values({ keyAlgo: 'ML-DSA', keySize: 256 }))).toEqual([
      'ML-DSA does not accept a key of 256 bits.',
    ]);
  });

  it('offers the algorithms and sizes the server accepts', () => {
    expect(KEY_ALGOS).toEqual(['ECDSA', 'RSA', 'ML-DSA']);
    expect(KEY_SIZES).toEqual({
      ECDSA: [256, 384],
      RSA: [2048, 3072, 4096],
      'ML-DSA': [44, 65, 87],
    });
  });

  it('builds the request of an issuer signed by a parent of the org', () => {
    const req = buildRegisterIssuerRequest(values({ san: 'ca.acme.test\n\n ocsp.acme.test , x' }));
    expect(req).toEqual({
      ProjectID: '',
      Label: 'issuing2',
      Type: AuthorityType_Enum.Issuing,
      Subject: {
        CommonName: 'Acme Issuing CA 2',
        SerialNumber: '',
        Names: [
          {
            Country: 'US',
            State: '',
            Locality: '',
            Organisation: 'Acme',
            OrganisationalUnit: '',
            SerialNumber: '',
          },
        ],
      },
      KeySpec: { Algo: 'ECDSA', Size: 256 },
      KeyProvider: '',
      ParentID: 'i1',
      Profile: 'tenant_ca',
      Config: expect.objectContaining({ AllowedProfiles: [] }),
      SAN: ['ca.acme.test', 'ocsp.acme.test', 'x'],
      Extensions: [],
    });
  });

  it('builds a self-signed Root without a parent', () => {
    const root = buildRegisterIssuerRequest(
      values({
        type: AuthorityType_Enum.Root,
        signing: 'self',
        parentId: 'ignored',
        profile: 'root_ca',
        keyAlgo: 'RSA',
        keySize: 4096,
        keyProvider: ' softhsm ',
        subject: { ...emptySubject, CommonName: 'Acme Root' },
      }),
    );
    expect(root.ParentID).toBe('');
    expect(root.Profile).toBe('root_ca');
    expect(root.KeySpec).toEqual({ Algo: 'RSA', Size: 4096 });
    expect(root.KeyProvider).toBe('softhsm');
    expect(root.Subject?.Names).toEqual([]);
  });

  it('wraps the request in a ceremony of the scope of the issuer, with the note', () => {
    const v = values({ projectId: 'p1', note: '  for the payments tier \n' });
    expect(buildIssuerKeyCeremony(v)).toEqual({
      ProjectID: 'p1',
      Description: 'for the payments tier',
      IssuerKey: buildRegisterIssuerRequest(v),
    });
    const orgWide = buildIssuerKeyCeremony(values());
    expect(orgWide.ProjectID).toBe('');
    expect(orgWide.Description).toBe('');
    expect(orgWide.IssuerKey?.Label).toBe('issuing2');
  });

  it('builds an external request without a parent and without a profile', () => {
    const req = buildRegisterIssuerRequest(values({ signing: 'external', profile: 'kept-out' }));
    expect(req.ParentID).toBe('');
    expect(req.Profile).toBe('');
    expect(req.Type).toBe(AuthorityType_Enum.Issuing);
  });

  it('renders the subject and the key for the review', () => {
    expect(subjectText(values().subject)).toBe('CN=Acme Issuing CA 2, O=Acme, C=US');
    expect(subjectText(emptySubject)).toBe('');
    expect(toX509Subject(emptySubject)).toEqual({ CommonName: '', SerialNumber: '', Names: [] });
    expect(keyLabel('ECDSA', 384)).toBe('ECDSA P-384');
    expect(keyLabel('RSA', 2048)).toBe('RSA 2048');
    expect(keyLabel('ML-DSA', 87)).toBe('ML-DSA-87');
    expect(parseLines(' a \n\n b,c ')).toEqual(['a', 'b', 'c']);
  });

  it('starts a renewal from the key of the issuer when the server makes such a key', () => {
    const spec = (Algo: string, Size: number, KeySpecUnsupported = false) => ({
      KeySpec: { Algo, Size },
      KeySpecUnsupported,
    });
    expect(renewalKey(spec('ECDSA', 384))).toEqual({ algo: 'ECDSA', size: 384 });
    expect(renewalKey(spec('rsa', 4096))).toEqual({ algo: 'RSA', size: 4096 });
    expect(renewalKey(spec('MLDSA', 65))).toEqual({ algo: 'ML-DSA', size: 65 });
    // a key the server does not generate, a size or an algorithm this console does not know
    expect(renewalKey(spec('ECDSA', 521, true))).toBeUndefined();
    expect(renewalKey(spec('ECDSA', 521))).toBeUndefined();
    expect(renewalKey(spec('Ed25519', 256))).toBeUndefined();
    expect(renewalKey({ KeySpec: undefined, KeySpecUnsupported: false })).toBeUndefined();
    expect(keySpecLabel({ Algo: 'ECDSA', Size: 521 })).toBe('ECDSA P-521');
    expect(keySpecLabel({ Algo: 'mldsa', Size: 87 })).toBe('ML-DSA-87');
    expect(keySpecLabel({ Algo: 'Ed25519', Size: 256 })).toBe('Ed25519 256');
  });
});
