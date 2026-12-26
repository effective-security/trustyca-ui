import type { PartialMessage } from '@protobuf-ts/runtime';
import {
  RpcError,
  type RpcOptions,
  type RpcTransport,
  type UnaryCall,
} from '@protobuf-ts/runtime-rpc';
import {
  ActivateIssuerRequest,
  ApprovalPolicy,
  ApproveCeremonyRequest,
  CancelCeremonyRequest,
  CeremoniesResponse,
  Ceremony,
  CertificateResponse,
  CertificatesResponse,
  CreateCeremonyRequest,
  CrlResponse,
  CrlsResponse,
  DeleteIssuerRequest,
  DeleteKeyProviderRequest,
  DeleteProfileRequest,
  ExecuteCeremonyRequest,
  ExecuteCeremonyResponse,
  GetCeremonyRequest,
  GetCertificateRequest,
  GetCrlRequest,
  GetIssuerRequest,
  GetKeyProvidersRequest,
  GetOrgKeyProvidersRequest,
  GetPolicyRequest,
  GetProfileRequest,
  GetProfileTemplatesRequest,
  GetServerMetadataRequest,
  GetSummaryRequest,
  ImportCrlRequest,
  ImportIssuerRequest,
  IssuerCertificateResponse,
  IssuersResponse,
  KeyProvidersResponse,
  ListCeremoniesRequest,
  ListCertificatesRequest,
  ListIssuersRequest,
  ListProfilesRequest,
  ListRevokedCertificatesRequest,
  ListRootsRequest,
  OrgKeyProvidersResponse,
  ProfileTemplatesResponse,
  ProfilesResponse,
  PublishCrlsRequest,
  RegisterIssuerRequest,
  RegisterKeyProviderRequest,
  RegisterProfileRequest,
  RegisterRootRequest,
  RejectCeremonyRequest,
  RevokeCertificateRequest,
  RevokedCertificateResponse,
  RevokedCertificatesResponse,
  RootsResponse,
  ServerMetadata,
  SetPolicyRequest,
  SignCertificateRequest,
  SignIssuerCertificateRequest,
  SummaryResponse,
  UpdateCertificateLabelRequest,
  UpdateIssuerRequest,
  UpdateKeyProviderRequest,
  VerifyKeyProviderRequest,
} from 'src/services/trustyca/protogen/ca';
import { CAClient } from 'src/services/trustyca/protogen/ca.client';
import {
  CertProfile,
  Issuer,
  OrgKeyProvider,
  RootCertificate,
} from 'src/services/trustyca/protogen/pkix';
import { IAppUser } from 'src/types';
import { unary } from './call';
import { CaUnavailableError } from './errors';

export { CaUnavailableError, isCaUnavailable } from './errors';

/**
 * The deadline of the key operations: the wfe forwards them to the signing
 * plane, where a crypto provider may take seconds to generate a key or
 * sign. The server's own request timeout bounds it too (BE-7).
 */
export const KEY_OPERATION_TIMEOUT = 60_000;

/**
 * The CA of the tenant on the wfe, which forwards every call to the
 * signing plane with the org of the token: requests carry no org.
 * The list requests, GetSummary and PublishCrls take the project selection
 * when the page names no ProjectID (an explicit '' asks for every project);
 * the create, update, revoke and label requests name their project
 * themselves (a project Admin sets it from the selection, BE-5), and so do
 * the ceremony and policy requests, whose project is their scope.
 */
export interface ICaService {
  registerIssuer(req: PartialMessage<RegisterIssuerRequest>): Promise<Issuer>;
  updateIssuer(req: PartialMessage<UpdateIssuerRequest>): Promise<Issuer>;
  importIssuer(req: PartialMessage<ImportIssuerRequest>): Promise<Issuer>;
  activateIssuer(req: PartialMessage<ActivateIssuerRequest>): Promise<Issuer>;
  /** The signing step of a tier: a CA certificate for a request from outside the scope */
  signIssuerCertificate(
    req: PartialMessage<SignIssuerCertificateRequest>,
  ): Promise<IssuerCertificateResponse>;
  /** Removes a Pending issuer with its key, or an upstream CA nothing of the org is under */
  deleteIssuer(req: PartialMessage<DeleteIssuerRequest>): Promise<void>;
  /** The key providers a new issuer of the type may use, by name */
  getKeyProviders(req: PartialMessage<GetKeyProvidersRequest>): Promise<KeyProvidersResponse>;
  /** Owner operations always use the session organization, regardless of project selection. */
  getOrgKeyProviders(): Promise<OrgKeyProvidersResponse>;
  registerKeyProvider(req: PartialMessage<RegisterKeyProviderRequest>): Promise<OrgKeyProvider>;
  verifyKeyProvider(req: PartialMessage<VerifyKeyProviderRequest>): Promise<OrgKeyProvider>;
  updateKeyProvider(req: PartialMessage<UpdateKeyProviderRequest>): Promise<OrgKeyProvider>;
  deleteKeyProvider(req: PartialMessage<DeleteKeyProviderRequest>): Promise<void>;
  /**
   * What the deployment tells the people who set up an issuer: the public
   * addresses its operator configured. A server older than the call
   * answers UNIMPLEMENTED.
   */
  getServerMetadata(req?: PartialMessage<GetServerMetadataRequest>): Promise<ServerMetadata>;
  getIssuer(req: PartialMessage<GetIssuerRequest>): Promise<Issuer>;
  listIssuers(req: PartialMessage<ListIssuersRequest>): Promise<IssuersResponse>;
  registerRoot(req: PartialMessage<RegisterRootRequest>): Promise<RootCertificate>;
  listRoots(req: PartialMessage<ListRootsRequest>): Promise<RootsResponse>;
  registerProfile(req: PartialMessage<RegisterProfileRequest>): Promise<CertProfile>;
  /** The templates of the profile catalog of the deployment */
  getProfileTemplates(
    req?: PartialMessage<GetProfileTemplatesRequest>,
  ): Promise<ProfileTemplatesResponse>;
  getProfile(req: PartialMessage<GetProfileRequest>): Promise<CertProfile>;
  listProfiles(req: PartialMessage<ListProfilesRequest>): Promise<ProfilesResponse>;
  deleteProfile(req: PartialMessage<DeleteProfileRequest>): Promise<void>;
  signCertificate(req: PartialMessage<SignCertificateRequest>): Promise<CertificateResponse>;
  getCertificate(req: PartialMessage<GetCertificateRequest>): Promise<CertificateResponse>;
  listCertificates(req: PartialMessage<ListCertificatesRequest>): Promise<CertificatesResponse>;
  updateCertificateLabel(
    req: PartialMessage<UpdateCertificateLabelRequest>,
  ): Promise<CertificateResponse>;
  revokeCertificate(
    req: PartialMessage<RevokeCertificateRequest>,
  ): Promise<RevokedCertificateResponse>;
  listRevokedCertificates(
    req: PartialMessage<ListRevokedCertificatesRequest>,
  ): Promise<RevokedCertificatesResponse>;
  getCRL(req: PartialMessage<GetCrlRequest>): Promise<CrlResponse>;
  publishCrls(req: PartialMessage<PublishCrlsRequest>): Promise<CrlsResponse>;
  /** Stores the CRL an upstream CA of the org signed elsewhere */
  importCrl(req: PartialMessage<ImportCrlRequest>): Promise<CrlResponse>;
  getPolicy(req: PartialMessage<GetPolicyRequest>): Promise<ApprovalPolicy>;
  setPolicy(req: PartialMessage<SetPolicyRequest>): Promise<ApprovalPolicy>;
  createCeremony(req: PartialMessage<CreateCeremonyRequest>): Promise<Ceremony>;
  approveCeremony(req: PartialMessage<ApproveCeremonyRequest>): Promise<Ceremony>;
  rejectCeremony(req: PartialMessage<RejectCeremonyRequest>): Promise<Ceremony>;
  cancelCeremony(req: PartialMessage<CancelCeremonyRequest>): Promise<Ceremony>;
  executeCeremony(req: PartialMessage<ExecuteCeremonyRequest>): Promise<ExecuteCeremonyResponse>;
  getCeremony(req: PartialMessage<GetCeremonyRequest>): Promise<Ceremony>;
  listCeremonies(req: PartialMessage<ListCeremoniesRequest>): Promise<CeremoniesResponse>;
  getSummary(req: PartialMessage<GetSummaryRequest>): Promise<SummaryResponse>;
}

const keyOperation: RpcOptions = { timeout: KEY_OPERATION_TIMEOUT };

export class CaService implements ICaService {
  private readonly $rpc: CAClient;

  constructor(
    transport: RpcTransport,
    private readonly user: IAppUser,
  ) {
    this.$rpc = new CAClient(transport);
  }

  registerIssuer(req: PartialMessage<RegisterIssuerRequest>): Promise<Issuer> {
    return this.call(
      'registerIssuer',
      RegisterIssuerRequest.create(req),
      (i, o) => this.$rpc.registerIssuer(i, o),
      keyOperation,
    );
  }

  updateIssuer(req: PartialMessage<UpdateIssuerRequest>): Promise<Issuer> {
    return this.call(
      'updateIssuer',
      UpdateIssuerRequest.create(req),
      (i, o) => this.$rpc.updateIssuer(i, o),
      keyOperation,
    );
  }

  importIssuer(req: PartialMessage<ImportIssuerRequest>): Promise<Issuer> {
    return this.call(
      'importIssuer',
      ImportIssuerRequest.create(req),
      (i, o) => this.$rpc.importIssuer(i, o),
      keyOperation,
    );
  }

  activateIssuer(req: PartialMessage<ActivateIssuerRequest>): Promise<Issuer> {
    return this.call(
      'activateIssuer',
      ActivateIssuerRequest.create(req),
      (i, o) => this.$rpc.activateIssuer(i, o),
      keyOperation,
    );
  }

  signIssuerCertificate(
    req: PartialMessage<SignIssuerCertificateRequest>,
  ): Promise<IssuerCertificateResponse> {
    return this.call(
      'signIssuerCertificate',
      SignIssuerCertificateRequest.create(req),
      (i, o) => this.$rpc.signIssuerCertificate(i, o),
      keyOperation,
    );
  }

  async deleteIssuer(req: PartialMessage<DeleteIssuerRequest>): Promise<void> {
    await this.call(
      'deleteIssuer',
      DeleteIssuerRequest.create(req),
      (i, o) => this.$rpc.deleteIssuer(i, o),
      keyOperation,
    );
  }

  getKeyProviders(req: PartialMessage<GetKeyProvidersRequest>): Promise<KeyProvidersResponse> {
    return this.call('getKeyProviders', GetKeyProvidersRequest.create(req), (i, o) =>
      this.$rpc.getKeyProviders(i, o),
    );
  }

  getOrgKeyProviders(): Promise<OrgKeyProvidersResponse> {
    return this.call('getOrgKeyProviders', GetOrgKeyProvidersRequest.create(), (i, o) =>
      this.$rpc.getOrgKeyProviders(i, o),
    );
  }

  registerKeyProvider(req: PartialMessage<RegisterKeyProviderRequest>): Promise<OrgKeyProvider> {
    return this.call(
      'registerKeyProvider',
      RegisterKeyProviderRequest.create(req),
      (i, o) => this.$rpc.registerKeyProvider(i, o),
      keyOperation,
    );
  }

  verifyKeyProvider(req: PartialMessage<VerifyKeyProviderRequest>): Promise<OrgKeyProvider> {
    return this.call(
      'verifyKeyProvider',
      VerifyKeyProviderRequest.create(req),
      (i, o) => this.$rpc.verifyKeyProvider(i, o),
      keyOperation,
    );
  }

  updateKeyProvider(req: PartialMessage<UpdateKeyProviderRequest>): Promise<OrgKeyProvider> {
    return this.call(
      'updateKeyProvider',
      UpdateKeyProviderRequest.create(req),
      (i, o) => this.$rpc.updateKeyProvider(i, o),
      keyOperation,
    );
  }

  async deleteKeyProvider(req: PartialMessage<DeleteKeyProviderRequest>): Promise<void> {
    await this.call('deleteKeyProvider', DeleteKeyProviderRequest.create(req), (i, o) =>
      this.$rpc.deleteKeyProvider(i, o),
    );
  }

  getServerMetadata(req: PartialMessage<GetServerMetadataRequest> = {}): Promise<ServerMetadata> {
    return this.call('getServerMetadata', GetServerMetadataRequest.create(req), (i, o) =>
      this.$rpc.getServerMetadata(i, o),
    );
  }

  getIssuer(req: PartialMessage<GetIssuerRequest>): Promise<Issuer> {
    return this.call('getIssuer', GetIssuerRequest.create(req), (i, o) =>
      this.$rpc.getIssuer(i, o),
    );
  }

  listIssuers(req: PartialMessage<ListIssuersRequest>): Promise<IssuersResponse> {
    return this.call('listIssuers', ListIssuersRequest.create(this.withProject(req)), (i, o) =>
      this.$rpc.listIssuers(i, o),
    );
  }

  registerRoot(req: PartialMessage<RegisterRootRequest>): Promise<RootCertificate> {
    return this.call('registerRoot', RegisterRootRequest.create(req), (i, o) =>
      this.$rpc.registerRoot(i, o),
    );
  }

  listRoots(req: PartialMessage<ListRootsRequest>): Promise<RootsResponse> {
    return this.call('listRoots', ListRootsRequest.create(req), (i, o) =>
      this.$rpc.listRoots(i, o),
    );
  }

  registerProfile(req: PartialMessage<RegisterProfileRequest>): Promise<CertProfile> {
    return this.call('registerProfile', RegisterProfileRequest.create(req), (i, o) =>
      this.$rpc.registerProfile(i, o),
    );
  }

  getProfileTemplates(
    req: PartialMessage<GetProfileTemplatesRequest> = {},
  ): Promise<ProfileTemplatesResponse> {
    return this.call('getProfileTemplates', GetProfileTemplatesRequest.create(req), (i, o) =>
      this.$rpc.getProfileTemplates(i, o),
    );
  }

  getProfile(req: PartialMessage<GetProfileRequest>): Promise<CertProfile> {
    return this.call('getProfile', GetProfileRequest.create(req), (i, o) =>
      this.$rpc.getProfile(i, o),
    );
  }

  listProfiles(req: PartialMessage<ListProfilesRequest>): Promise<ProfilesResponse> {
    return this.call('listProfiles', ListProfilesRequest.create(this.withProject(req)), (i, o) =>
      this.$rpc.listProfiles(i, o),
    );
  }

  async deleteProfile(req: PartialMessage<DeleteProfileRequest>): Promise<void> {
    await this.call('deleteProfile', DeleteProfileRequest.create(req), (i, o) =>
      this.$rpc.deleteProfile(i, o),
    );
  }

  signCertificate(req: PartialMessage<SignCertificateRequest>): Promise<CertificateResponse> {
    return this.call(
      'signCertificate',
      SignCertificateRequest.create(req),
      (i, o) => this.$rpc.signCertificate(i, o),
      keyOperation,
    );
  }

  getCertificate(req: PartialMessage<GetCertificateRequest>): Promise<CertificateResponse> {
    return this.call('getCertificate', GetCertificateRequest.create(req), (i, o) =>
      this.$rpc.getCertificate(i, o),
    );
  }

  listCertificates(req: PartialMessage<ListCertificatesRequest>): Promise<CertificatesResponse> {
    return this.call(
      'listCertificates',
      ListCertificatesRequest.create(this.withProject(req)),
      (i, o) => this.$rpc.listCertificates(i, o),
    );
  }

  updateCertificateLabel(
    req: PartialMessage<UpdateCertificateLabelRequest>,
  ): Promise<CertificateResponse> {
    return this.call('updateCertificateLabel', UpdateCertificateLabelRequest.create(req), (i, o) =>
      this.$rpc.updateCertificateLabel(i, o),
    );
  }

  revokeCertificate(
    req: PartialMessage<RevokeCertificateRequest>,
  ): Promise<RevokedCertificateResponse> {
    return this.call('revokeCertificate', RevokeCertificateRequest.create(req), (i, o) =>
      this.$rpc.revokeCertificate(i, o),
    );
  }

  listRevokedCertificates(
    req: PartialMessage<ListRevokedCertificatesRequest>,
  ): Promise<RevokedCertificatesResponse> {
    return this.call(
      'listRevokedCertificates',
      ListRevokedCertificatesRequest.create(this.withProject(req)),
      (i, o) => this.$rpc.listRevokedCertificates(i, o),
    );
  }

  getCRL(req: PartialMessage<GetCrlRequest>): Promise<CrlResponse> {
    return this.call('getCRL', GetCrlRequest.create(req), (i, o) => this.$rpc.getCRL(i, o));
  }

  publishCrls(req: PartialMessage<PublishCrlsRequest>): Promise<CrlsResponse> {
    return this.call(
      'publishCrls',
      PublishCrlsRequest.create(this.withProject(req)),
      (i, o) => this.$rpc.publishCrls(i, o),
      keyOperation,
    );
  }

  importCrl(req: PartialMessage<ImportCrlRequest>): Promise<CrlResponse> {
    return this.call('importCrl', ImportCrlRequest.create(req), (i, o) =>
      this.$rpc.importCrl(i, o),
    );
  }

  getPolicy(req: PartialMessage<GetPolicyRequest>): Promise<ApprovalPolicy> {
    return this.call('getPolicy', GetPolicyRequest.create(req), (i, o) =>
      this.$rpc.getPolicy(i, o),
    );
  }

  setPolicy(req: PartialMessage<SetPolicyRequest>): Promise<ApprovalPolicy> {
    return this.call('setPolicy', SetPolicyRequest.create(req), (i, o) =>
      this.$rpc.setPolicy(i, o),
    );
  }

  /** A key operation: the preview of a new issuer is built with a key that is thrown away */
  createCeremony(req: PartialMessage<CreateCeremonyRequest>): Promise<Ceremony> {
    return this.call(
      'createCeremony',
      CreateCeremonyRequest.create(req),
      (i, o) => this.$rpc.createCeremony(i, o),
      keyOperation,
    );
  }

  approveCeremony(req: PartialMessage<ApproveCeremonyRequest>): Promise<Ceremony> {
    return this.call('approveCeremony', ApproveCeremonyRequest.create(req), (i, o) =>
      this.$rpc.approveCeremony(i, o),
    );
  }

  rejectCeremony(req: PartialMessage<RejectCeremonyRequest>): Promise<Ceremony> {
    return this.call('rejectCeremony', RejectCeremonyRequest.create(req), (i, o) =>
      this.$rpc.rejectCeremony(i, o),
    );
  }

  cancelCeremony(req: PartialMessage<CancelCeremonyRequest>): Promise<Ceremony> {
    return this.call('cancelCeremony', CancelCeremonyRequest.create(req), (i, o) =>
      this.$rpc.cancelCeremony(i, o),
    );
  }

  /** A key operation: the ceremony runs the operation it wraps */
  executeCeremony(req: PartialMessage<ExecuteCeremonyRequest>): Promise<ExecuteCeremonyResponse> {
    return this.call(
      'executeCeremony',
      ExecuteCeremonyRequest.create(req),
      (i, o) => this.$rpc.executeCeremony(i, o),
      keyOperation,
    );
  }

  getCeremony(req: PartialMessage<GetCeremonyRequest>): Promise<Ceremony> {
    return this.call('getCeremony', GetCeremonyRequest.create(req), (i, o) =>
      this.$rpc.getCeremony(i, o),
    );
  }

  listCeremonies(req: PartialMessage<ListCeremoniesRequest>): Promise<CeremoniesResponse> {
    return this.call(
      'listCeremonies',
      ListCeremoniesRequest.create(this.withProject(req)),
      (i, o) => this.$rpc.listCeremonies(i, o),
    );
  }

  getSummary(req: PartialMessage<GetSummaryRequest>): Promise<SummaryResponse> {
    return this.call('getSummary', GetSummaryRequest.create(this.withProject(req)), (i, o) =>
      this.$rpc.getSummary(i, o),
    );
  }

  /** Names the selected project when the request names none */
  private withProject<T extends { ProjectID?: string }>(req: T): T {
    return req.ProjectID === undefined ? { ...req, ProjectID: this.user.projectId } : req;
  }

  private async call<I extends object, O extends object>(
    method: string,
    input: I,
    fn: (input: I, options?: RpcOptions) => UnaryCall<I, O>,
    options?: RpcOptions,
  ): Promise<O> {
    try {
      return await unary('CaService: ' + method, input, fn, options);
    } catch (err) {
      if (err instanceof RpcError && err.code === 'UNAVAILABLE') {
        throw new CaUnavailableError(err);
      }
      throw err;
    }
  }
}
