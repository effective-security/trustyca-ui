import { RpcError } from '@protobuf-ts/runtime-rpc';
import { Token, UserInfo } from 'src/models/Auth';
import { AppUser } from 'src/services/AppUser';
import { StorageService } from 'src/services/storage';
import { CaService, CaUnavailableError, isCaUnavailable, KEY_OPERATION_TIMEOUT } from './CaService';
import { Issuer, IssuerURLField_Enum, KeyProviderCloud_Enum } from '../protogen/pkix';
import { FakeTransport } from './testing/fake-transport';

describe('CaService', () => {
  let user: AppUser;
  let transport: FakeTransport;
  let ca: CaService;

  beforeEach(() => {
    user = new AppUser(new StorageService());
    user.setToken(
      new Token('jwt', 'Bearer', new Date(Date.now() + 3600_000)),
      new UserInfo('42', 'u', 'u@x', true, {}, 'org1', 'Admin'),
    );
    transport = new FakeTransport();
    ca = new CaService(transport, user);
  });

  it('decodes the packed enum of issuer addresses from the server wire format', () => {
    // pkix.proto field 29, wire type 2, three enum values. Independent of the TS writer.
    const row = Issuer.fromBinary(Uint8Array.of(0xea, 0x01, 3, 1, 2, 3));
    expect(row.UnlistedURLs).toEqual([
      IssuerURLField_Enum.AiaURL,
      IssuerURLField_Enum.OcspURL,
      IssuerURLField_Enum.CrlURL,
    ]);
  });

  it('decodes what an issuer reports for its renewal from the server wire format', () => {
    // pkix.proto: CAProfile 30 (string), KeySpec 31 (message: Algo 1, Size 2),
    // UninheritedURLs 32 (packed enum), KeySpecUnsupported 33 (bool)
    const row = Issuer.fromBinary(
      Uint8Array.of(
        ...[0xf2, 0x01, 2, 0x63, 0x61],
        ...[0xfa, 0x01, 8, 0x0a, 3, 0x52, 0x53, 0x41, 0x10, 0x80, 0x20],
        ...[0x82, 0x02, 2, 1, 3],
        ...[0x88, 0x02, 1],
      ),
    );
    expect(row.CAProfile).toBe('ca');
    expect(row.KeySpec).toEqual({ Algo: 'RSA', Size: 4096 });
    expect(row.UninheritedURLs).toEqual([IssuerURLField_Enum.AiaURL, IssuerURLField_Enum.CrlURL]);
    expect(row.KeySpecUnsupported).toBe(true);
  });

  it('keeps replacement IDs and omitted configuration through ceremony requests', async () => {
    for (const operation of [
      { IssuerKey: { ReplaceID: 'old' } },
      { IssuerImport: { ReplaceID: 'old' } },
      { IssuerActivation: { ID: 'pending', ReplaceID: 'old' } },
    ]) {
      await ca.createCeremony(operation);
      const input = transport.last('CreateCeremony')?.input;
      expect(input).toMatchObject(operation);
      expect(input).not.toHaveProperty('IssuerKey.Config');
      expect(input).not.toHaveProperty('IssuerImport.Config');
    }
  });

  it('manages providers in the session organization without a project or ceremony', async () => {
    user.setProjectId('p1');
    await ca.getOrgKeyProviders();
    await ca.registerKeyProvider({
      Name: 'kms',
      Cloud: KeyProviderCloud_Enum.AWS,
      Region: 'us-east-1',
    });
    await ca.updateKeyProvider({ ID: 'kp', Credentials: { RoleARN: 'arn' } });
    await ca.verifyKeyProvider({ ID: 'kp' });
    await ca.deleteKeyProvider({ ID: 'kp' });
    expect(transport.last('GetOrgKeyProviders')?.input).toEqual({});
    expect(transport.last('RegisterKeyProvider')?.input).toMatchObject({
      Name: 'kms',
      Region: 'us-east-1',
    });
    expect(transport.last('RegisterKeyProvider')?.input).not.toHaveProperty('Credentials');
    expect(transport.last('UpdateKeyProvider')?.input).toMatchObject({
      ID: 'kp',
      Credentials: { RoleARN: 'arn' },
    });
    expect(transport.last('VerifyKeyProvider')?.input).toEqual({ ID: 'kp' });
    expect(transport.last('DeleteKeyProvider')?.input).toEqual({ ID: 'kp' });
    for (const method of ['RegisterKeyProvider', 'UpdateKeyProvider', 'VerifyKeyProvider']) {
      const call = transport.last(method);
      expect(call?.input).not.toHaveProperty('ProjectID');
      expect(call?.input).not.toHaveProperty('OrgID');
      expect(call?.options.timeout).toBe(KEY_OPERATION_TIMEOUT);
    }
  });

  it('names the selected project in the list requests a page leaves open', async () => {
    user.setProjectId('p1');
    await ca.listIssuers({ Limit: 10 });
    expect(transport.last('ListIssuers')?.input).toMatchObject({ ProjectID: 'p1', Limit: 10 });

    await ca.listCertificates({ ProjectID: '' });
    expect(transport.last('ListCertificates')?.input).toMatchObject({ ProjectID: '' });

    await ca.listProfiles({ ProjectID: 'p2' });
    expect(transport.last('ListProfiles')?.input).toMatchObject({ ProjectID: 'p2' });

    await ca.listRevokedCertificates({});
    expect(transport.last('ListRevokedCertificates')?.input).toMatchObject({ ProjectID: 'p1' });

    await ca.publishCrls({ Force: true });
    expect(transport.last('PublishCrls')?.input).toMatchObject({ ProjectID: 'p1', Force: true });

    await ca.getSummary({});
    expect(transport.last('GetSummary')?.input).toMatchObject({ ProjectID: 'p1' });
    expect(transport.last('GetSummary')?.options.timeout).toBeUndefined();

    await ca.listCeremonies({ Limit: 25 });
    expect(transport.last('ListCeremonies')?.input).toMatchObject({ ProjectID: 'p1', Limit: 25 });
  });

  it('leaves the scope of a create, revoke or lookup to the page', async () => {
    user.setProjectId('p1');
    await ca.registerIssuer({ Label: 'issuing' });
    await ca.signCertificate({ Profile: 'server' });
    await ca.revokeCertificate({ ID: 'c1' });
    await ca.getIssuer({ ID: 'i1' });
    await ca.createCeremony({ Label: 'root' });
    await ca.getPolicy({});
    await ca.getKeyProviders({});
    await ca.deleteIssuer({ ID: 'i1' });
    for (const m of [
      'RegisterIssuer',
      'SignCertificate',
      'RevokeCertificate',
      'GetIssuer',
      'CreateCeremony',
      'GetPolicy',
      'GetKeyProviders',
      'DeleteIssuer',
    ]) {
      expect(transport.last(m)?.input).toMatchObject({ ProjectID: '' });
    }
  });

  it('gives the key operations the longer deadline and the reads the default', async () => {
    await ca.registerIssuer({});
    await ca.importIssuer({});
    await ca.activateIssuer({});
    await ca.updateIssuer({});
    await ca.signCertificate({});
    await ca.publishCrls({});
    await ca.signIssuerCertificate({});
    await ca.deleteIssuer({});
    await ca.createCeremony({});
    await ca.executeCeremony({});
    for (const m of [
      'RegisterIssuer',
      'ImportIssuer',
      'ActivateIssuer',
      'UpdateIssuer',
      'SignCertificate',
      'PublishCrls',
      'SignIssuerCertificate',
      'DeleteIssuer',
      'CreateCeremony',
      'ExecuteCeremony',
    ]) {
      expect(transport.last(m)?.options.timeout).toBe(KEY_OPERATION_TIMEOUT);
    }
    await ca.listIssuers({});
    await ca.approveCeremony({});
    await ca.importCrl({});
    for (const m of ['ListIssuers', 'ApproveCeremony', 'ImportCrl']) {
      expect(transport.last(m)?.options.timeout).toBeUndefined();
    }
  });

  it('reports an unreachable CA as CaUnavailableError and passes other failures through', async () => {
    transport.respond('ListIssuers', new RpcError('CA is not available', 'UNAVAILABLE'));
    const err = await ca.listIssuers({}).catch((e: unknown) => e);
    expect(isCaUnavailable(err)).toBe(true);
    expect(err).toBeInstanceOf(CaUnavailableError);
    expect((err as RpcError).serviceName).toBe('pb.CA');
    expect((err as RpcError).methodName).toBe('ListIssuers');

    transport.respond('GetIssuer', new RpcError('issuer not found', 'NOT_FOUND'));
    const notFound = await ca.getIssuer({ ID: 'x' }).catch((e: unknown) => e);
    expect(isCaUnavailable(notFound)).toBe(false);
    expect((notFound as RpcError).code).toBe('NOT_FOUND');
  });

  it('reaches every method of pb.CA the console uses', async () => {
    await ca.registerRoot({});
    await ca.listRoots({});
    await ca.registerProfile({});
    await ca.getProfile({});
    await ca.deleteProfile({});
    await ca.getCertificate({});
    await ca.updateCertificateLabel({});
    await ca.getCRL({});
    await ca.getProfileTemplates();
    await ca.getKeyProviders({});
    await ca.getServerMetadata();
    await ca.importCrl({ Crl: 'pem' });
    await ca.getPolicy({});
    await ca.setPolicy({ Approvals: 2 });
    await ca.approveCeremony({ ID: 'c1', Digest: 'd1' });
    await ca.rejectCeremony({ ID: 'c1' });
    await ca.cancelCeremony({ ID: 'c1' });
    await ca.getCeremony({ ID: 'c1' });
    expect(new Set(transport.calls.map((c) => c.service))).toEqual(new Set(['pb.CA']));
    expect(transport.calls.map((c) => c.method)).toEqual([
      'RegisterRoot',
      'ListRoots',
      'RegisterProfile',
      'GetProfile',
      'DeleteProfile',
      'GetCertificate',
      'UpdateCertificateLabel',
      'GetCRL',
      'GetProfileTemplates',
      'GetKeyProviders',
      'GetServerMetadata',
      'ImportCrl',
      'GetPolicy',
      'SetPolicy',
      'ApproveCeremony',
      'RejectCeremony',
      'CancelCeremony',
      'GetCeremony',
    ]);
    expect(transport.last('ImportCrl')?.input).toMatchObject({ Crl: 'pem' });
    expect(transport.last('SetPolicy')?.input).toMatchObject({ Approvals: 2 });
    expect(transport.last('ApproveCeremony')?.input).toMatchObject({ ID: 'c1', Digest: 'd1' });
  });
});
