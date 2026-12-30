import { CeremonyPreview } from 'src/services/trustyca/protogen/ca';
import {
  ApprovalDecision_Enum,
  CeremonyStatus_Enum,
  CeremonyType_Enum,
} from 'src/services/trustyca/protogen/pkix';
import { approval, ceremony } from '../../testing/fake-ca';
import {
  approvalsText,
  approvedCount,
  ceremonyActions,
  ceremonyLink,
  ceremonyOperation,
  ceremonyRecord,
  decisionOf,
  executeMethods,
  executorText,
  hasSignedCertificate,
  isExpired,
  isOpen,
  issuerResult,
  leavesKey,
  missingApprovals,
  operationText,
  previewItems,
  recordFileName,
  requestText,
  signedFileStem,
} from './ceremony.model';

const ME = { id: '42', email: 'user1@trustyca.io' };
const OTHER = { id: '43', email: 'user2@trustyca.io' };
const all = () => true;
const none = () => false;

describe('ceremony model', () => {
  it('says which ceremonies still wait', () => {
    const open = [
      CeremonyStatus_Enum.Pending,
      CeremonyStatus_Enum.Approved,
      CeremonyStatus_Enum.Failed,
    ];
    for (const status of [
      CeremonyStatus_Enum.Pending,
      CeremonyStatus_Enum.Approved,
      CeremonyStatus_Enum.Rejected,
      CeremonyStatus_Enum.Canceled,
      CeremonyStatus_Enum.Expired,
      CeremonyStatus_Enum.Executed,
      CeremonyStatus_Enum.Failed,
    ]) {
      expect(isOpen(ceremony({ Status: status }))).toBe(open.includes(status));
    }
  });

  it('names the project of a ceremony in its link', () => {
    expect(ceremonyLink({ ID: 'cm1', ProjectID: '' })).toEqual({
      commands: ['/ceremonies', 'cm1'],
      queryParams: {},
    });
    expect(ceremonyLink({ ID: 'cm2', ProjectID: 'p1' })).toEqual({
      commands: ['/ceremonies', 'cm2'],
      queryParams: { project: 'p1' },
    });
  });

  it('finds the decision of a person by the user or the address', () => {
    const c = ceremony();
    expect(decisionOf(c, ME)?.Email).toBe('user1@trustyca.io');
    expect(decisionOf(c, { id: '42', email: '' })).toBeDefined();
    expect(decisionOf(c, { id: '', email: 'user1@trustyca.io' })).toBeDefined();
    expect(decisionOf(c, OTHER)).toBeUndefined();
    expect(decisionOf(c, { id: '', email: '' })).toBeUndefined();
    // the ID of another person that starts the same is another person
    expect(decisionOf(c, { id: '4', email: '' })).toBeUndefined();
  });

  it('counts the approvals, not the rejection', () => {
    const c = ceremony({
      Required: 3,
      Approvals: [
        approval(),
        approval({
          Principal: 'user:43',
          Email: 'user2@trustyca.io',
          Decision: ApprovalDecision_Enum.Rejected,
        }),
      ],
    });
    expect(approvedCount(c)).toBe(1);
    expect(approvalsText(c)).toBe('1 of 3');
    expect(missingApprovals(c)).toBe(2);
    expect(missingApprovals(ceremony({ Required: 1, Approvals: [approval(), approval()] }))).toBe(
      0,
    );
  });

  it('offers the moves of the status to who may make them', () => {
    const pending = ceremony();
    expect(ceremonyActions(pending, OTHER, all)).toEqual({
      approve: true,
      reject: true,
      cancel: true,
      execute: false,
    });
    // the requester approved by asking: a person counts once
    expect(ceremonyActions(pending, ME, all)).toEqual({
      approve: false,
      reject: false,
      cancel: true,
      execute: false,
    });
    expect(ceremonyActions(pending, OTHER, none)).toEqual({
      approve: false,
      reject: false,
      cancel: false,
      execute: false,
    });
    const security = (m: string) => m === '/pb.CA/ApproveCeremony' || m === '/pb.CA/RejectCeremony';
    expect(ceremonyActions(pending, OTHER, security)).toEqual({
      approve: true,
      reject: true,
      cancel: false,
      execute: false,
    });
    for (const status of [CeremonyStatus_Enum.Approved, CeremonyStatus_Enum.Failed]) {
      expect(ceremonyActions(ceremony({ Status: status }), OTHER, all)).toEqual({
        approve: false,
        reject: false,
        cancel: true,
        execute: true,
      });
    }
    for (const status of [
      CeremonyStatus_Enum.Executed,
      CeremonyStatus_Enum.Rejected,
      CeremonyStatus_Enum.Canceled,
      CeremonyStatus_Enum.Expired,
    ]) {
      expect(ceremonyActions(ceremony({ Status: status }), OTHER, all)).toEqual({
        approve: false,
        reject: false,
        cancel: false,
        execute: false,
      });
    }
  });

  it('leaves the execution of a policy change to an Owner', () => {
    const admin = (m: string) => m !== '/pb.CA/SetPolicy';
    const policy = ceremony({
      Type: CeremonyType_Enum.PolicyChange,
      Status: CeremonyStatus_Enum.Approved,
    });
    // the operation runs as who executes, and SetPolicy is of an Owner
    expect(ceremonyActions(policy, OTHER, admin)).toMatchObject({ execute: false, cancel: true });
    expect(ceremonyActions(policy, OTHER, all).execute).toBe(true);
    expect(
      ceremonyActions(ceremony({ Status: CeremonyStatus_Enum.Approved }), OTHER, admin).execute,
    ).toBe(true);
    expect(executeMethods(CeremonyType_Enum.PolicyChange)).toEqual([
      '/pb.CA/ExecuteCeremony',
      '/pb.CA/SetPolicy',
    ]);
    expect(executeMethods(CeremonyType_Enum.IssuerKey)).toEqual(['/pb.CA/ExecuteCeremony']);
    expect(executorText(CeremonyType_Enum.PolicyChange)).toBe('An Owner');
    expect(executorText(CeremonyType_Enum.IssuerDestruction)).toBe('An Admin');
  });

  it('offers nothing for a ceremony whose time has passed', () => {
    const now = Date.parse('2026-12-01T00:00:00Z');
    const past = '2026-11-30T23:59:59Z';
    const later = '2026-12-01T00:00:01Z';
    for (const status of [
      CeremonyStatus_Enum.Pending,
      CeremonyStatus_Enum.Approved,
      CeremonyStatus_Enum.Failed,
    ]) {
      const lapsed = ceremony({ Status: status, ExpiresAt: past });
      expect(isExpired(lapsed, now)).toBe(true);
      expect(ceremonyActions(lapsed, OTHER, all, now)).toEqual({
        approve: false,
        reject: false,
        cancel: false,
        execute: false,
      });
      expect(isExpired(ceremony({ Status: status, ExpiresAt: later }), now)).toBe(false);
    }
    expect(isExpired(ceremony({ ExpiresAt: '2026-12-01T00:00:00Z' }), now)).toBe(true);
    // one that ended did not expire, and one without a time does not
    expect(
      isExpired(ceremony({ Status: CeremonyStatus_Enum.Executed, ExpiresAt: past }), now),
    ).toBe(false);
    expect(isExpired(ceremony({ ExpiresAt: '' }), now)).toBe(false);
    expect(ceremonyActions(ceremony({ ExpiresAt: later }), OTHER, all, now).approve).toBe(true);
  });

  it('names the files of a signed certificate after the CA that was signed', () => {
    expect(signedFileStem({ Label: 'payments issuing', Subject: 'CN=Ignored' })).toBe(
      'payments-issuing',
    );
    expect(signedFileStem({ Label: '', Subject: 'CN=Acme Issuing CA 2, O=Acme' })).toBe(
      'Acme-Issuing-CA-2',
    );
    expect(signedFileStem({ Label: ' ', Subject: 'O=Acme, CN=l2.acme.example' })).toBe(
      'l2.acme.example',
    );
    expect(signedFileStem({ Label: '../../etc', Subject: '' })).toBe('etc');
    expect(signedFileStem({ Label: '', Subject: 'O=Acme' })).toBe('ca-certificate');
    expect(signedFileStem(undefined)).toBe('ca-certificate');
  });

  it('points to the issuer a ceremony made, and to nothing before it ran', () => {
    const executed = { Status: CeremonyStatus_Enum.Executed, RefID: 'i7' };
    for (const type of [
      CeremonyType_Enum.IssuerKey,
      CeremonyType_Enum.IssuerActivation,
      CeremonyType_Enum.IssuerImport,
      CeremonyType_Enum.IssuerDestruction,
    ]) {
      expect(issuerResult(ceremony({ ...executed, Type: type }))).toEqual(['/issuers', 'i7']);
    }
    // the RefID of a signing step is its certificate, a policy change has none
    expect(
      issuerResult(ceremony({ ...executed, Type: CeremonyType_Enum.IssuerCertificate })),
    ).toBeUndefined();
    expect(
      issuerResult(ceremony({ ...executed, Type: CeremonyType_Enum.PolicyChange, RefID: '' })),
    ).toBeUndefined();
    expect(issuerResult(ceremony({ RefID: 'i7' }))).toBeUndefined();
    expect(issuerResult(ceremony({ Status: CeremonyStatus_Enum.Executed }))).toBeUndefined();

    expect(
      hasSignedCertificate(ceremony({ ...executed, Type: CeremonyType_Enum.IssuerCertificate })),
    ).toBe(true);
    expect(hasSignedCertificate(ceremony({ Type: CeremonyType_Enum.IssuerCertificate }))).toBe(
      false,
    );
    expect(hasSignedCertificate(ceremony(executed))).toBe(false);
  });

  it('tells a destruction that leaves the key by its frozen request', () => {
    const destruction = (Request: string) =>
      ceremony({ Type: CeremonyType_Enum.IssuerDestruction, Request });
    expect(leavesKey(destruction('{"ID":"i4","LeaveKey":true}'))).toBe(true);
    for (const request of ['{"ID":"i4","LeaveKey":false}', '{"ID":"i4"}', 'null', '', 'not JSON']) {
      expect(leavesKey(destruction(request)), request).toBe(false);
    }
    // the field is of a destruction only
    expect(
      leavesKey(ceremony({ Type: CeremonyType_Enum.IssuerKey, Request: '{"LeaveKey":true}' })),
    ).toBe(false);
  });

  it('lists what the server filled of the preview, in the order a reviewer reads it', () => {
    expect(previewItems(ceremony({ Preview: undefined }))).toEqual([]);
    expect(previewItems(ceremony({ Preview: CeremonyPreview.create() }))).toEqual([]);
    // a request for a key alone: no certificate, so no path length to show
    expect(
      previewItems(
        ceremony({
          Preview: CeremonyPreview.create({
            Subject: 'CN=Issuing CA',
            IsCA: true,
            PathLen: -1,
            KeyAlgorithm: 'ECDSA 256',
            KeyProvider: 'kms-issuing',
            IssuerLabel: 'issuing',
          }),
        }),
      ),
    ).toEqual([
      { key: 'Subject', value: 'CN=Issuing CA', mono: true },
      { key: 'Issuer', value: 'issuing', mono: false },
      { key: 'Basic constraints', value: 'CA', mono: false },
      { key: 'Key', value: 'ECDSA 256', mono: false },
      { key: 'Key provider', value: 'kms-issuing', mono: false },
    ]);
    const signing = previewItems(
      ceremony({
        Preview: CeremonyPreview.create({
          Subject: 'CN=Issuing CA',
          Issuer: 'CN=L1 CA',
          NotBefore: '2026-11-01T12:00:00Z',
          NotAfter: '2031-11-01T12:00:00Z',
          KeyUsages: ['cert sign', 'crl sign'],
          IsCA: true,
          PathLen: 0,
          IssuerURLs: ['http://aia/cert'],
          OcspURLs: ['http://aia/ocsp'],
          CrlURLs: ['http://aia/crl', 'http://mirror/crl'],
          KeyAlgorithm: 'ECDSA 256',
          SignatureAlgorithm: 'ECDSA-SHA384',
          Profile: 'issuing_ca',
          RequestSha256: 'aa'.repeat(32),
          SignerLabel: 'l1',
        }),
      }),
    );
    expect(signing.map((i) => i.key)).toEqual([
      'Subject',
      'Issued by',
      'Signed by',
      'Profile',
      'Validity',
      'Basic constraints',
      'Key usage',
      'Key',
      'Signature',
      'Issuer certificate URL',
      'OCSP URL',
      'CRL URL',
      'SHA-256 of the request',
    ]);
    const value = (key: string) => signing.find((i) => i.key === key)?.value;
    expect(value('Basic constraints')).toBe('CA, path length 0');
    expect(value('Key usage')).toBe('cert sign, crl sign');
    expect(value('CRL URL')).toBe('http://aia/crl, http://mirror/crl');
    expect(value('Validity')).toMatch(/2026.* to .*2031/);
    expect(value('SHA-256 of the request')).toBe('aa'.repeat(32));
  });

  it('names the operation of every type', () => {
    expect(operationText(CeremonyType_Enum.IssuerKey)).toBe('Makes the key of a new issuer');
    expect(operationText(CeremonyType_Enum.PolicyChange)).toBe('Changes the approval policy');
    // a list has no request: it does not say what becomes of the key
    expect(operationText(CeremonyType_Enum.IssuerDestruction)).toBe('Destroys an issuer');
    expect(operationText(CeremonyType_Enum.Unknown)).toBe('');
    expect(operationText(99 as CeremonyType_Enum)).toBe('');
  });

  it('says what becomes of the key of a destruction', () => {
    const operation = (Type: CeremonyType_Enum, Request: string) =>
      ceremonyOperation(ceremony({ Type, Request }));
    expect(operation(CeremonyType_Enum.IssuerDestruction, '{"ID":"i4"}')).toBe(
      'Destroys an issuer',
    );
    expect(operation(CeremonyType_Enum.IssuerDestruction, '{"LeaveKey":true}')).toBe(
      'Destroys an issuer and leaves its key',
    );
    expect(operation(CeremonyType_Enum.PolicyChange, '{}')).toBe('Changes the approval policy');
  });

  it('shows the frozen request indented and keeps the record as JSON', () => {
    expect(requestText(ceremony({ Request: '{"Label":"issuing","Type":3}' }))).toBe(
      '{\n  "Label": "issuing",\n  "Type": 3\n}',
    );
    expect(requestText(ceremony({ Request: 'v1:not json' }))).toBe('v1:not json');
    const c = ceremony({ ID: 'cm9', Description: '' });
    const record = JSON.parse(ceremonyRecord(c)) as Record<string, unknown>;
    expect(record['ID']).toBe('cm9');
    expect(record['Digest']).toBe('d1'.repeat(32));
    expect(record['Required']).toBe(2);
    expect((record['Approvals'] as unknown[]).length).toBe(1);
    expect('Description' in record).toBe(false);
    expect(ceremonyRecord(c).endsWith('}\n')).toBe(true);
    expect(recordFileName(c)).toBe('ceremony-cm9.json');
  });
});
