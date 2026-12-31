import type { PartialMessage } from '@protobuf-ts/runtime';
import { RpcError } from '@protobuf-ts/runtime-rpc';
import {
  ActivateIssuerRequest,
  ApprovalPolicy,
  ApproveCeremonyRequest,
  CancelCeremonyRequest,
  CeremoniesResponse,
  Ceremony,
  CeremonyApproval,
  CeremonyPreview,
  CertificateResponse,
  CertificatesResponse,
  CreateCeremonyRequest,
  CrlResponse,
  CrlsResponse,
  DeleteIssuerRequest,
  DeleteProfileRequest,
  ExecuteCeremonyRequest,
  ExecuteCeremonyResponse,
  GetCeremonyRequest,
  GetCertificateRequest,
  GetCrlRequest,
  GetIssuerRequest,
  GetKeyProvidersRequest,
  GetPolicyRequest,
  GetProfileRequest,
  ImportCrlRequest,
  ImportIssuerRequest,
  IssuerCertificateResponse,
  IssuersResponse,
  KeyProvidersResponse,
  OrgKeyProvidersMetadata,
  OrgKeyProvidersResponse,
  ListCeremoniesRequest,
  ListCertificatesRequest,
  ListIssuersRequest,
  ListProfilesRequest,
  ListRevokedCertificatesRequest,
  ProfileTemplatesResponse,
  ProfilesResponse,
  PublishCrlsRequest,
  RegisterIssuerRequest,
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
} from 'src/services/trustyca/protogen/ca';
import {
  CertificateStatusResponse,
  GetCertificateInfoRequest,
  GetIssuerInfoRequest,
  GetRootsRequest,
  IssuerInfo,
} from 'src/services/trustyca/protogen/cis';
import {
  ApprovalDecision_Enum,
  AuthorityType_Enum,
  CeremonyStatus_Enum,
  CeremonyType_Enum,
  CertProfile,
  Certificate,
  CertificateStatus_Enum,
  Crl,
  Issuer,
  IssuerConfig,
  IssuerStatus_Enum,
  IssuerURLMode_Enum,
  IssuerURLTemplates,
  IssuerURLs,
  KeyProvider,
  KeyProviderCredentialForm_Enum,
  KeyProviderKind_Enum,
  KeyProviderCheck_Enum,
  KeyProviderCloud_Enum,
  KeyProviderStatus_Enum,
  OrgKeyProvider,
  KeyProviderCredentials,
  ReasonCode_Enum,
  RootCertificate,
  Trust_Enum,
  X509Subject,
} from 'src/services/trustyca/protogen/pkix';
import { ItemStatus_Enum } from 'src/services/trustyca/protogen/types';
import { ICaService } from 'src/services/trustyca/rpc/CaService';
import { pemSha256 } from '../shared/pki/digest';
import { ICisService } from 'src/services/trustyca/rpc/CisService';

export const CERT_PEM =
  '-----BEGIN CERTIFICATE-----\nMIIBszCCAVoCCQDqIssuerCA\n-----END CERTIFICATE-----';
export const LEAF_PEM =
  '-----BEGIN CERTIFICATE-----\nMIIBszCCAVoCCQDqLeafCert\n-----END CERTIFICATE-----';
export const ROOT_PEM =
  '-----BEGIN CERTIFICATE-----\nMIIBszCCAVoCCQDqRootCA\n-----END CERTIFICATE-----';
export const CSR_PEM =
  '-----BEGIN CERTIFICATE REQUEST-----\nMIIBszCCAVoCCQDqRequest\n-----END CERTIFICATE REQUEST-----';
export const KEY_PEM =
  '-----BEGIN EC PRIVATE KEY-----\nMHcCAQEEIAkey\n-----END EC PRIVATE KEY-----';
export const CRL_PEM = '-----BEGIN X509 CRL-----\nMIIBszCCAVoCCQDqCrl\n-----END X509 CRL-----';
/**
 * The SHA-256 of the DER of CSR_PEM and of CERT_PEM, the certificate the
 * fake signs: the digests the console computes for the same texts
 */
export const REQUEST_SHA256 = 'b980987d31260fed4e55ef7fd80172de53df9c121f6e3f5c05a7064303ac40c4';
export const SIGNED_SHA256 = 'ed40e3e1383bbc6df33167b88c1769684ea9e2714a1f2d0ebeefaddc4eea5cdf';
/** What the server answers a signing step whose request has another digest than the one given */
const REQUEST_DIGEST_REFUSAL =
  'the SHA-256 of the request does not match: it is not the request the subordinate CA made';
/** A week, the default time a ceremony waits */
const CEREMONY_TTL_MS = 7 * 24 * 3600_000;

/** The runtime settings of the dev issuing CA */
export const ISSUER_CONFIG = IssuerConfig.create({
  AiaURL: 'http://localhost:8888/v1/cert/:ISSUER_ID',
  OcspURL: 'http://localhost:8888/v1/ocspi/:ISSUER_ID',
  CrlURL: 'http://localhost:8888/v1/crl/:ISSUER_ID',
  CrlExpiry: '48h',
  CrlRenewal: '12h',
  OcspExpiry: '1h',
  DelegatedOcspProfile: 'ocsp',
  AllowedProfiles: ['tenant_ca'],
  OmitDisabledExtensions: false,
});

/**
 * One public address as GetServerMetadata describes it: Restricted with a
 * list, Suggested with a default alone, Unconfigured with nothing
 */
export const urlTemplates = (offer = '', allowed: string[] = []): IssuerURLTemplates => {
  let mode = IssuerURLMode_Enum.Unconfigured;
  if (allowed.length > 0) {
    mode = IssuerURLMode_Enum.Restricted;
  } else if (offer) {
    mode = IssuerURLMode_Enum.Suggested;
  }
  return IssuerURLTemplates.create({ Mode: mode, Default: offer, Allowed: allowed });
};

/** An Active org-wide issuing CA, with the fields given */
export const issuer = (over: PartialMessage<Issuer> = {}): Issuer =>
  Issuer.create({
    ID: 'i1',
    OrgID: 'org1',
    ProjectID: '',
    Label: 'issuing',
    Type: AuthorityType_Enum.Issuing,
    Status: IssuerStatus_Enum.Active,
    ParentID: '',
    SKID: 'a1b2c3d4e5f6',
    IKID: 'f6e5d4c3b2a1',
    SerialNumber: '1234567890',
    Subject: 'CN=Acme Issuing CA, O=Acme',
    Issuer: 'CN=Trusty L1 CA, O=Trusty',
    Sha256: 'ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12',
    NotBefore: '2026-10-01T00:00:00Z',
    NotAfter: '2031-10-01T00:00:00Z',
    Certificate: CERT_PEM,
    Intermediates: '',
    Root: ROOT_PEM,
    Csr: '',
    KeyProvider: 'inmem',
    Config: IssuerConfig.create(ISSUER_CONFIG),
    CrlNumber: '3',
    CrlSign: true,
    CreatedAt: '2026-10-01T10:00:00Z',
    UpdatedAt: '2026-10-20T10:00:00Z',
    ...over,
  });

/** An upstream CA of the org: its certificate alone, the key is in another tier */
export const upstreamIssuer = (over: PartialMessage<Issuer> = {}): Issuer =>
  issuer({
    ID: 'u1',
    Label: 'upstream-0f1e2d3c4b5a6978',
    Type: AuthorityType_Enum.Intermediate,
    Status: IssuerStatus_Enum.External,
    SKID: '0f1e2d3c4b5a69788796a5b4c3d2e1f0a1b2c3d4',
    IKID: 'aa11bb22cc33',
    Subject: 'CN=Trusty L1 CA, O=Trusty',
    Issuer: 'CN=Trusty Root CA, O=Trusty',
    KeyProvider: '',
    Config: IssuerConfig.create({ CrlRenewal: '720h' }),
    CrlNumber: '',
    ...over,
  });

/** A key provider of the deployment, for the issuers of the types given, or of any type */
export const keyProvider = (
  name: string,
  kind: KeyProviderKind_Enum,
  description: string,
  types: AuthorityType_Enum[] = [],
  manufacturer = kind === KeyProviderKind_Enum.PKCS11 ? 'SoftHSM' : 'AWSKMS',
): KeyProvider =>
  KeyProvider.create({
    Name: name,
    Kind: kind,
    Description: description,
    AuthorityTypes: types,
    Manufacturer: manufacturer,
  });

const MANUFACTURERS: Partial<Record<KeyProviderCloud_Enum, string>> = {
  [KeyProviderCloud_Enum.AWS]: 'AWSKMS',
  [KeyProviderCloud_Enum.GCP]: 'GCPKMS',
};

/** What a deployment takes of the providers of orgs, with or without an AWS principal */
export const orgKeyProviderTerms = (awsRole: boolean): OrgKeyProvidersMetadata =>
  OrgKeyProvidersMetadata.create({
    Enabled: true,
    Providers: [
      {
        Cloud: KeyProviderCloud_Enum.AWS,
        Manufacturer: 'AWSKMS',
        Forms: awsRole
          ? [KeyProviderCredentialForm_Enum.Role, KeyProviderCredentialForm_Enum.AccessKey]
          : [KeyProviderCredentialForm_Enum.AccessKey],
      },
      {
        Cloud: KeyProviderCloud_Enum.GCP,
        Manufacturer: 'GCPKMS',
        Forms: [KeyProviderCredentialForm_Enum.ServiceAccountKey],
      },
    ],
  });

/** A template of the profile catalog: a profile that belongs to no org and names no issuer */
export const template = (label: string, over: PartialMessage<CertProfile> = {}): CertProfile =>
  CertProfile.create({
    Label: label,
    Expiry: '2160h',
    Backdate: '30m',
    Usages: ['signing'],
    ...over,
  });

/** A decision about a ceremony, an approval of the signed-in user by default */
export const approval = (over: PartialMessage<CeremonyApproval> = {}): CeremonyApproval =>
  CeremonyApproval.create({
    Principal: 'user:42',
    Email: 'user1@trustyca.io',
    Decision: ApprovalDecision_Enum.Approved,
    Comment: '',
    Digest: 'd1'.repeat(32),
    CreatedAt: '2026-11-01T10:00:00Z',
    ...over,
  });

/** A ceremony for the key of a new issuing CA that waits for a second approval */
export const ceremony = (over: PartialMessage<Ceremony> = {}): Ceremony =>
  Ceremony.create({
    ID: 'cm1',
    OrgID: 'org1',
    ProjectID: '',
    Type: CeremonyType_Enum.IssuerKey,
    Status: CeremonyStatus_Enum.Pending,
    Label: 'issuing-2',
    Description: '',
    Digest: 'd1'.repeat(32),
    Required: 2,
    Approvals: [approval()],
    RequestedBy: '42',
    Requester: 'user1@trustyca.io',
    Preview: CeremonyPreview.create({
      Subject: 'CN=Acme Issuing CA 2, O=Acme',
      KeyAlgorithm: 'ECDSA P-256',
      KeyProvider: 'kms-issuing',
    }),
    Request: '{"Label":"issuing-2"}',
    ExpiresAt: new Date(Date.now() + CEREMONY_TTL_MS).toISOString(),
    CreatedAt: '2026-11-01T10:00:00Z',
    UpdatedAt: '2026-11-01T10:00:00Z',
    ...over,
  });

/** A profile of the org, with the fields given */
export const profile = (over: PartialMessage<CertProfile> = {}): CertProfile =>
  CertProfile.create({
    ID: 'pf1',
    OrgID: 'org1',
    Label: 'server',
    IssuerLabel: 'issuing',
    Description: 'TLS server certificate',
    Expiry: '2160h',
    Backdate: '30m',
    Usages: ['signing', 'server auth'],
    AllowedExtensions: ['2.5.29.17'],
    Status: ItemStatus_Enum.Active,
    CreatedAt: '2026-10-01T10:00:00Z',
    UpdatedAt: '2026-10-20T10:00:00Z',
    ...over,
  });

/** An Active org-wide certificate of the `server` profile, signed by the issuing CA */
export const certificate = (over: PartialMessage<Certificate> = {}): Certificate =>
  Certificate.create({
    ID: 'c1',
    OrgID: 'org1',
    ProjectID: '',
    SKID: 'leaf-skid',
    IKID: 'a1b2c3d4e5f6',
    SerialNumber: '77001',
    NotBefore: '2026-12-18T10:00:00Z',
    NotAfter: '2099-03-18T10:00:00Z',
    Subject: 'CN=server.acme.test, O=Acme',
    Issuer: 'CN=Acme Issuing CA, O=Acme',
    Sha256: 'cd34ef56ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12cd34',
    Profile: 'server',
    Pem: LEAF_PEM,
    IssuersPem: CERT_PEM,
    Status: CertificateStatus_Enum.Active,
    CreatedAt: '2026-12-18T10:00:00Z',
    ...over,
  });

export const root = (
  id: string,
  subject: string,
  trust = Trust_Enum.Private,
  over: PartialMessage<RootCertificate> = {},
): RootCertificate =>
  RootCertificate.create({
    ID: id,
    OrgID: 'org1',
    SKID: '5b1d0' + (/\d+/.exec(id)?.[0] ?? '0'),
    NotBefore: '2026-01-01T00:00:00Z',
    NotAfter: '2046-01-01T00:00:00Z',
    Subject: subject,
    Sha256: 'ff' + id.repeat(10),
    Trust: trust,
    Pem: ROOT_PEM,
    CreatedAt: '2026-01-02T00:00:00Z',
    ...over,
  });

/** 'CN=x, O=y' of an X509Subject, as the server renders it */
export function subjectString(subject: PartialMessage<X509Subject> | undefined): string {
  if (!subject) {
    return '';
  }
  const parts = subject.CommonName ? [`CN=${subject.CommonName}`] : [];
  for (const n of subject.Names ?? []) {
    if (n.Organisation) {
      parts.push(`O=${n.Organisation}`);
    }
    if (n.OrganisationalUnit) {
      parts.push(`OU=${n.OrganisationalUnit}`);
    }
    if (n.Country) {
      parts.push(`C=${n.Country}`);
    }
  }
  return parts.join(', ');
}

const TRANSITIONS: Partial<Record<IssuerStatus_Enum, IssuerStatus_Enum>> = {
  [IssuerStatus_Enum.Active]: IssuerStatus_Enum.Archived,
  [IssuerStatus_Enum.Archived]: IssuerStatus_Enum.Destroyed,
};

/**
 * The CaService of the specs: the issuers and the roots of the org in
 * and the profiles in memory, with the rules of the server the pages rely on
 * (a Pending issuer for an external signature, the status transitions, the
 * filters of the lists, a profile replaced by its label in its scope, a
 * ceremony that collects the approvals of its policy and then runs the
 * operation it wraps, the CRL of an upstream CA, the filters of the
 * certificate list, a certificate by its ID, its label and its revocation);
 * the list of the revoked certificates answers an empty message until its
 * phase.
 */
export class FakeCaService implements ICaService {
  issuers: Issuer[] = [
    issuer(),
    issuer({
      ID: 'i2',
      ProjectID: 'p1',
      Label: 'payments-root',
      Type: AuthorityType_Enum.Root,
      ParentID: '',
      SKID: 'root-p1',
      IKID: 'root-p1',
      Subject: 'CN=Payments Root CA, O=Acme',
      Issuer: 'CN=Payments Root CA, O=Acme',
      Certificate: ROOT_PEM,
      Root: ROOT_PEM,
      CrlNumber: '0',
    }),
    issuer({
      ID: 'i3',
      Label: 'external',
      Status: IssuerStatus_Enum.Pending,
      SKID: 'skid-ext',
      IKID: '',
      SerialNumber: '',
      Subject: 'CN=Externally Signed CA, O=Acme',
      Issuer: '',
      Sha256: '',
      NotBefore: '',
      NotAfter: '',
      Certificate: '',
      Root: '',
      Csr: CSR_PEM,
      CsrSha256: REQUEST_SHA256,
      CrlNumber: '',
      // no certificate yet
      CrlSign: false,
    }),
    issuer({
      ID: 'i4',
      Label: 'legacy',
      Status: IssuerStatus_Enum.Archived,
      SKID: 'skid-old',
      IKID: 'ikid-old',
      Subject: 'CN=Legacy Issuing CA, O=Acme',
      NotAfter: '2026-11-15T00:00:00Z',
      CrlNumber: '41',
    }),
  ];
  roots: RootCertificate[] = [root('r1', 'CN=Payments Root CA, O=Acme')];
  profiles: CertProfile[] = [
    profile(),
    profile({
      ID: 'pf2',
      Label: 'client',
      Description: 'TLS client certificate',
      Usages: ['signing', 'client auth'],
    }),
    profile({
      ID: 'pf3',
      Label: 'tenant_ca',
      IssuerLabel: '*',
      Description: 'Issuing CA of an org',
      Expiry: '43800h',
      Usages: ['cert sign', 'crl sign'],
      CAConstraint: { IsCA: true, MaxPathLen: 0 },
      AllowedExtensions: [],
    }),
    profile({
      ID: 'pf4',
      ProjectID: 'p1',
      Label: 'payments-ca',
      IssuerLabel: 'payments-root',
      Description: 'CA under the payments root',
      Usages: ['cert sign', 'crl sign'],
    }),
  ];
  orgKeyProviders: OrgKeyProvider[] = [];
  /**
   * What the deployment takes of the providers of orgs (ca.org_key_providers),
   * as GetServerMetadata returns it; undefined for a server that does not say
   */
  orgKeyProviderTerms: OrgKeyProvidersMetadata | undefined = orgKeyProviderTerms(true);
  awsTrustPolicy = '';
  /** The key providers of the deployment, as GetKeyProviders names them */
  keyProviders: KeyProvider[] = [
    keyProvider('kms-issuing', KeyProviderKind_Enum.KMS, 'Cloud KMS of the issuing tier'),
    keyProvider('hsm-root', KeyProviderKind_Enum.PKCS11, 'HSM partition of the root tier', [
      AuthorityType_Enum.Root,
      AuthorityType_Enum.Intermediate,
    ]),
  ];
  /**
   * The public addresses the operator configured (ca.issuer_urls), as
   * GetServerMetadata returns them: nothing, unless a spec configures one
   */
  issuerUrls: IssuerURLs = IssuerURLs.create({
    AiaURL: urlTemplates(),
    OcspURL: urlTemplates(),
    CrlURL: urlTemplates(),
  });
  /** The profile catalog of the deployment */
  templates: CertProfile[] = [
    template('issuing_ca', {
      Description: 'Issuing CA under an intermediate',
      Expiry: '43800h',
      Usages: ['cert sign', 'crl sign'],
      CAConstraint: { IsCA: true, MaxPathLen: 0 },
    }),
    template('server', {
      Description: 'TLS server certificate',
      Usages: ['signing', 'server auth'],
      AllowedExtensions: ['2.5.29.17'],
    }),
    template('ocsp', {
      Description: 'Delegated OCSP responder',
      Expiry: '720h',
      Usages: ['signing', 'ocsp signing'],
    }),
  ];
  /** The policies the projects set for themselves, by project ID; the others inherit the org's */
  projectPolicies = new Map<string, ApprovalPolicy>();
  /** The approval policy of the org */
  policy = ApprovalPolicy.create({
    OrgID: 'org1',
    Approvals: 1,
    CeremonyTTL: '168h',
    UpdatedAt: '2026-10-01T10:00:00Z',
  });
  ceremonies: Ceremony[] = [];
  /** The CRLs the org has, published or imported, by the key identifier of their issuer */
  crls: Crl[] = [];
  /** The person behind the requests: the user the specs sign in */
  caller = { id: '42', email: 'user1@trustyca.io' };
  /** False for a caller that is no Owner: the execution of a policy change is refused */
  callerIsOwner = true;
  /** The upstream CA whose key signed the next imported CRL; the first one when empty */
  crlSignerId = '';
  private readonly operations = new Map<string, PartialMessage<CreateCeremonyRequest>>();
  private readonly signed = new Map<string, IssuerCertificateResponse>();
  private nextId = 10;

  listIssuers = vi.fn(async (req: PartialMessage<ListIssuersRequest>) => {
    const rows = this.issuers.filter(
      (i) =>
        (!req.ProjectID || i.ProjectID === req.ProjectID) &&
        (!req.Status || i.Status === req.Status) &&
        (!req.Type || i.Type === req.Type) &&
        (!req.IDs?.length || req.IDs.includes(i.ID)) &&
        // the key identifiers the certificates carry: the SKID of their issuer
        (!req.IKIDs?.length || req.IKIDs.includes(i.SKID)),
    );
    return IssuersResponse.create({ Issuers: rows });
  });

  getIssuer = vi.fn(async (req: PartialMessage<GetIssuerRequest>) => {
    const matching = this.issuers.filter(
      (x) => x.Label === req.Label && x.ProjectID === (req.ProjectID ?? ''),
    );
    const i = req.Label
      ? (matching.find((x) => x.Status === IssuerStatus_Enum.Active) ??
        matching.find((x) => x.Status === IssuerStatus_Enum.Pending) ??
        matching.at(-1))
      : this.issuers.find((x) => (req.ID ? x.ID === req.ID : x.SKID === req.IKID));
    if (!i) {
      throw new RpcError('issuer not found', 'NOT_FOUND');
    }
    return i;
  });

  private replacement(
    req: { Label?: string; ProjectID?: string; Type?: AuthorityType_Enum; ReplaceID?: string },
    pending = false,
  ) {
    const matches = this.issuers.filter(
      (i) => i.ProjectID === (req.ProjectID ?? '') && i.Label === req.Label,
    );
    const old = matches.find((i) => i.Status === IssuerStatus_Enum.Active);
    if (pending) {
      if (req.ReplaceID || matches.some((i) => i.Status === IssuerStatus_Enum.Pending)) {
        throw new RpcError('issuer label is already registered', 'FAILED_PRECONDITION');
      }
    } else if ((old?.ID ?? '') !== (req.ReplaceID ?? '') || (old && old.Type !== req.Type)) {
      throw new RpcError(
        'the issuer to replace is not active or has another type',
        'FAILED_PRECONDITION',
      );
    }
    return old;
  }

  private archive(old?: Issuer) {
    if (old) this.replace(Issuer.create({ ...old, Status: IssuerStatus_Enum.Archived }));
  }

  registerIssuer = vi.fn(async (req: PartialMessage<RegisterIssuerRequest>) => {
    const pending = req.Type !== AuthorityType_Enum.Root && !req.ParentID;
    const old = this.replacement(req, pending);
    const id = 'i' + this.nextId++;
    const created = issuer({
      ID: id,
      ProjectID: req.ProjectID ?? '',
      Label: req.Label ?? '',
      Type: req.Type ?? AuthorityType_Enum.Unknown,
      Status: pending ? IssuerStatus_Enum.Pending : IssuerStatus_Enum.Active,
      ParentID: req.ParentID ?? '',
      SKID: 'skid-' + id,
      IKID: pending ? '' : 'ikid-' + id,
      SerialNumber: pending ? '' : '99' + this.nextId,
      Subject: subjectString(req.Subject),
      Issuer: pending ? '' : 'CN=Parent CA',
      Sha256: pending ? '' : 'cc'.repeat(32),
      NotBefore: pending ? '' : '2026-10-31T00:00:00Z',
      NotAfter: pending ? '' : '2036-10-31T00:00:00Z',
      Certificate: pending ? '' : CERT_PEM,
      Root: pending ? '' : ROOT_PEM,
      Csr: pending ? CSR_PEM : '',
      CsrSha256: pending ? REQUEST_SHA256 : '',
      KeyProvider: req.KeyProvider || 'inmem',
      KeyProviderID: this.orgKeyProviders.find((p) => p.Name === req.KeyProvider)?.ID ?? '',
      KeySpec: { Algo: req.KeySpec?.Algo || 'ECDSA', Size: req.KeySpec?.Size || 256 },
      CAProfile: pending ? '' : (req.Profile ?? ''),
      Config: IssuerConfig.create(req.Config ?? old?.Config),
      CrlNumber: '0',
      CreatedAt: new Date().toISOString(),
      UpdatedAt: new Date().toISOString(),
    });
    if (!pending) this.archive(old);
    this.issuers = [...this.issuers, created];
    return created;
  });

  importIssuer = vi.fn(async (req: PartialMessage<ImportIssuerRequest>) => {
    const old = this.replacement(req);
    const id = 'i' + this.nextId++;
    const created = issuer({
      ID: id,
      ProjectID: req.ProjectID ?? '',
      Label: req.Label ?? '',
      Type: req.Type ?? AuthorityType_Enum.Unknown,
      SKID: 'skid-' + id,
      IKID: 'ikid-' + id,
      Subject: 'CN=Imported CA',
      Certificate: req.Certificate ?? '',
      Intermediates: req.Intermediates ?? '',
      Root: req.Root ?? '',
      KeyProvider: req.KeyProvider || (req.KeyURI ? 'pkcs11' : 'inmem'),
      KeyProviderID: this.orgKeyProviders.find((p) => p.Name === req.KeyProvider)?.ID ?? '',
      Config: IssuerConfig.create(req.Config ?? old?.Config),
      CrlNumber: '0',
    });
    this.archive(old);
    this.issuers = [...this.issuers, created];
    return created;
  });

  activateIssuer = vi.fn(async (req: PartialMessage<ActivateIssuerRequest>) => {
    const current = this.find(req.ID);
    if (current.Status !== IssuerStatus_Enum.Pending) {
      throw new RpcError('issuer is not pending', 'FAILED_PRECONDITION');
    }
    const activated = Issuer.create({
      ...current,
      Status: IssuerStatus_Enum.Active,
      IKID: 'ikid-' + current.ID,
      SerialNumber: '77' + current.ID,
      Issuer: 'CN=External Root CA',
      Certificate: req.Certificate ?? '',
      Intermediates: req.Intermediates ?? '',
      Root: req.Root ?? '',
      Csr: '',
      CsrSha256: '',
      NotBefore: '2026-10-31T00:00:00Z',
      NotAfter: '2036-10-31T00:00:00Z',
      UpdatedAt: new Date().toISOString(),
    });
    this.archive(this.replacement({ ...current, ReplaceID: req.ReplaceID }));
    this.replace(activated);
    return activated;
  });

  updateIssuer = vi.fn(async (req: PartialMessage<UpdateIssuerRequest>) => {
    const current = this.find(req.ID);
    let next = Issuer.create({ ...current, UpdatedAt: new Date().toISOString() });
    if (req.Status) {
      if (TRANSITIONS[current.Status] !== req.Status) {
        throw new RpcError(
          `issuer status ${IssuerStatus_Enum[current.Status]} cannot change to ${IssuerStatus_Enum[req.Status]}`,
          'FAILED_PRECONDITION',
        );
      }
      next = Issuer.create({ ...next, Status: req.Status });
    }
    if (req.Config) {
      next = Issuer.create({ ...next, Config: IssuerConfig.create(req.Config) });
    }
    this.replace(next);
    return next;
  });

  signIssuerCertificate = vi.fn(async (req: PartialMessage<SignIssuerCertificateRequest>) => {
    const signer = this.find(req.IssuerID);
    if (signer.Status !== IssuerStatus_Enum.Active) {
      throw new RpcError('issuer is not active', 'FAILED_PRECONDITION');
    }
    const requestSha256 = await this.requestDigest(req);
    const id = 'c' + this.nextId++;
    return IssuerCertificateResponse.create({
      Certificate: Certificate.create({
        ID: id,
        OrgID: 'org1',
        ProjectID: signer.ProjectID,
        IKID: signer.SKID,
        SerialNumber: '55' + id,
        Subject: 'CN=Requested CA, O=Partner',
        Issuer: signer.Subject,
        Sha256: SIGNED_SHA256,
        Profile: req.Profile ?? '',
        Pem: CERT_PEM,
        IssuersPem: signer.Certificate,
        Label: req.Label ?? '',
        NotBefore: '2026-11-01T00:00:00Z',
        NotAfter: req.NotAfter || '2031-11-01T00:00:00Z',
      }),
      Intermediates: signer.Type === AuthorityType_Enum.Root ? '' : signer.Certificate,
      Root: signer.Root || signer.Certificate,
      RequestSha256: requestSha256,
    });
  });

  /** The digest of the request of a signing step; refused when the caller expects another one */
  private async requestDigest(
    req: PartialMessage<SignIssuerCertificateRequest> | undefined,
  ): Promise<string> {
    const digest = await pemSha256(req?.Request);
    if (!digest) {
      throw new RpcError('failed to sign issuer certificate: invalid request', 'INVALID_ARGUMENT');
    }
    if (req?.RequestSha256 && req.RequestSha256 !== digest) {
      throw new RpcError(REQUEST_DIGEST_REFUSAL, 'INVALID_ARGUMENT');
    }
    return digest;
  }

  deleteIssuer = vi.fn(async (req: PartialMessage<DeleteIssuerRequest>) => {
    const current = this.find(req.ID);
    if (
      current.Status !== IssuerStatus_Enum.Pending &&
      current.Status !== IssuerStatus_Enum.External
    ) {
      throw new RpcError(
        'issuer is not pending: an issuer that was active is archived, not deleted',
        'FAILED_PRECONDITION',
      );
    }
    if (
      current.Status === IssuerStatus_Enum.External &&
      this.issuers.some((i) => i.ID !== current.ID && i.IKID === current.SKID)
    ) {
      throw new RpcError(
        'an issuer of the org is under the upstream CA: it is removed after them',
        'FAILED_PRECONDITION',
      );
    }
    this.issuers = this.issuers.filter((i) => i.ID !== current.ID);
    this.crls = this.crls.filter((c) => c.IKID !== current.SKID);
  });

  getOrgKeyProviders = vi.fn<ICaService['getOrgKeyProviders']>(async () =>
    OrgKeyProvidersResponse.create({ Providers: this.orgKeyProviders }),
  );

  private providerIdentity(credentials?: PartialMessage<KeyProviderCredentials>): string {
    return (
      credentials?.RoleARN ||
      credentials?.AccessKeyID ||
      (credentials?.ServiceAccountKey ? 'signer@example.test' : '')
    );
  }

  registerKeyProvider = vi.fn<ICaService['registerKeyProvider']>(async (req) => {
    const aws = req.Cloud === KeyProviderCloud_Enum.AWS;
    const row = OrgKeyProvider.create({
      ID: 'kp' + this.nextId++,
      Name: req.Name,
      Description: req.Description,
      Cloud: req.Cloud,
      Region: req.Region,
      KeyRing: req.KeyRing,
      AuthorityTypes: req.AuthorityTypes,
      Manufacturer: MANUFACTURERS[req.Cloud ?? KeyProviderCloud_Enum.Unknown] ?? '',
      Identity: this.providerIdentity(req.Credentials),
      Status: KeyProviderStatus_Enum.Pending,
      ExternalID: aws ? 'external-id' : '',
      TrustPolicy: aws ? this.awsTrustPolicy : '',
    });
    this.orgKeyProviders.push(row);
    return row;
  });

  private verifiedProvider(
    id?: string,
    credentials?: PartialMessage<KeyProviderCredentials>,
  ): OrgKeyProvider {
    const p = this.orgKeyProviders.find((row) => row.ID === id);
    if (!p) throw new RpcError('Provider not found', 'NOT_FOUND');
    const identity = credentials ? this.providerIdentity(credentials) : p.Identity;
    if (!identity) throw new RpcError('Credentials are required', 'INVALID_ARGUMENT');
    const updated = OrgKeyProvider.create({
      ...p,
      Identity: identity,
      Status: KeyProviderStatus_Enum.Active,
      VerifiedAt: new Date().toISOString(),
      RoleCheck: KeyProviderCheck_Enum.Unknown,
      CheckedAt: '',
    });
    this.orgKeyProviders = this.orgKeyProviders.map((row) => (row === p ? updated : row));
    return updated;
  }

  verifyKeyProvider = vi.fn<ICaService['verifyKeyProvider']>(async (req) =>
    this.verifiedProvider(req.ID),
  );
  updateKeyProvider = vi.fn<ICaService['updateKeyProvider']>(async (req) =>
    this.verifiedProvider(req.ID, req.Credentials),
  );

  deleteKeyProvider = vi.fn<ICaService['deleteKeyProvider']>(async (req) => {
    if (
      this.issuers.some(
        (i) => i.KeyProviderID === req.ID && i.Status !== IssuerStatus_Enum.Destroyed,
      )
    ) {
      throw new RpcError('An issuer still uses this provider', 'FAILED_PRECONDITION');
    }
    this.orgKeyProviders = this.orgKeyProviders.filter((p) => p.ID !== req.ID);
  });

  getKeyProviders = vi.fn(async (req: PartialMessage<GetKeyProvidersRequest>) =>
    KeyProvidersResponse.create({
      Providers: [
        ...this.orgKeyProviders
          .filter(
            (p) =>
              p.Status === KeyProviderStatus_Enum.Active &&
              p.RoleCheck !== KeyProviderCheck_Enum.Open &&
              p.RoleCheck !== KeyProviderCheck_Enum.Denied,
          )
          .map((p) =>
            KeyProvider.create({
              ID: p.ID,
              Name: p.Name,
              Description: p.Description,
              AuthorityTypes: p.AuthorityTypes,
              Manufacturer: p.Manufacturer,
              Kind: KeyProviderKind_Enum.KMS,
            }),
          ),
        ...this.keyProviders,
      ].filter(
        (p) => !req.Type || p.AuthorityTypes.length === 0 || p.AuthorityTypes.includes(req.Type),
      ),
    }),
  );

  getServerMetadata = vi.fn<ICaService['getServerMetadata']>(async () =>
    ServerMetadata.create({
      IssuerURLs: this.issuerUrls,
      OrgKeyProviders: this.orgKeyProviderTerms,
    }),
  );

  listRoots = vi.fn<ICaService['listRoots']>(async () =>
    RootsResponse.create({ Roots: this.roots }),
  );

  registerRoot = vi.fn(async (req: PartialMessage<RegisterRootRequest>) => {
    const id = 'r' + this.nextId++;
    const created = root(id, 'CN=Imported Root CA, O=Partner', req.Trust ?? Trust_Enum.Any, {
      Pem: req.Pem ?? '',
    });
    this.roots = [...this.roots, created];
    return created;
  });

  getProfileTemplates = vi.fn(async () =>
    ProfileTemplatesResponse.create({ Templates: this.templates }),
  );

  /**
   * Refuses a change of the profile of a scope and label that takes the
   * delegated OCSP responder of an issuer, as the server does
   * (checkResponderIssuers): next is what the label resolves to after it
   */
  private checkResponders(changed: CertProfile, next: CertProfile | undefined): void {
    const resolves = (label: string, projectId: string) =>
      this.profiles.find((p) => p.Label === label && p.ProjectID === projectId);
    const serves = (p: CertProfile | undefined, i: Issuer) =>
      !!p &&
      p.Status === ItemStatus_Enum.Active &&
      p.Usages.includes('ocsp signing') &&
      (p.IssuerLabel === i.Label ||
        (p.IssuerLabel === '*' && !!i.Config?.AllowedProfiles.includes(p.Label)));
    for (const i of this.issuers) {
      const depends =
        i.Config?.DelegatedOcspProfile === changed.Label &&
        i.Status !== IssuerStatus_Enum.Destroyed &&
        i.Status !== IssuerStatus_Enum.External &&
        (changed.ProjectID
          ? i.ProjectID === changed.ProjectID
          : !i.ProjectID || !resolves(changed.Label, i.ProjectID));
      const current = resolves(changed.Label, i.ProjectID) ?? resolves(changed.Label, '');
      if (depends && serves(current, i) && !serves(next, i)) {
        throw new RpcError(
          `profile "${changed.Label}" is the delegated OCSP responder of issuer ${i.Label} (${i.ID}), which would sign nothing: delegated OCSP profile "${changed.Label}" is not found`,
          'FAILED_PRECONDITION',
        );
      }
    }
  }

  registerProfile = vi.fn(async (req: PartialMessage<RegisterProfileRequest>) => {
    const def = this.definition(req);
    const projectId = req.ProjectID ?? '';
    const current = this.profiles.find((p) => p.Label === def.Label && p.ProjectID === projectId);
    const saved = CertProfile.create({
      ...def,
      ID: current?.ID ?? 'pf' + this.nextId++,
      OrgID: 'org1',
      ProjectID: projectId,
      Status: def.Status || ItemStatus_Enum.Active,
      CreatedAt: current?.CreatedAt ?? new Date().toISOString(),
      UpdatedAt: new Date().toISOString(),
    });
    this.checkResponders(saved, saved);
    this.profiles = current
      ? this.profiles.map((p) => (p === current ? saved : p))
      : [...this.profiles, saved];
    return saved;
  });

  getProfile = vi.fn(async (req: PartialMessage<GetProfileRequest>) => {
    const byLabel = (projectId: string) =>
      this.profiles.find((p) => p.Label === req.Label && p.ProjectID === projectId);
    const found = req.ID
      ? this.profiles.find((p) => p.ID === req.ID)
      : (byLabel(req.ProjectID ?? '') ?? byLabel(''));
    if (!found) {
      throw new RpcError('profile not found', 'NOT_FOUND');
    }
    return found;
  });

  listProfiles = vi.fn(async (req: PartialMessage<ListProfilesRequest>) =>
    ProfilesResponse.create({
      Profiles: this.profiles.filter(
        (p) =>
          (!req.ProjectID || p.ProjectID === req.ProjectID) &&
          (!req.IssuerLabel || p.IssuerLabel === req.IssuerLabel) &&
          (!req.Labels?.length || req.Labels.includes(p.Label)),
      ),
    }),
  );

  deleteProfile = vi.fn(async (req: PartialMessage<DeleteProfileRequest>) => {
    const found = this.profiles.find((p) => p.ID === req.ID);
    if (!found || (req.ProjectID && found.ProjectID !== req.ProjectID)) {
      throw new RpcError('profile not found', 'NOT_FOUND');
    }
    this.checkResponders(
      found,
      found.ProjectID
        ? this.profiles.find((p) => p.Label === found.Label && !p.ProjectID)
        : undefined,
    );
    this.profiles = this.profiles.filter((p) => p !== found);
  });
  /** The certificates of the org, newest first: the ones a spec gives and the ones it signs */
  certificates: Certificate[] = [];
  /**
   * Signs as the server resolves the request: the profile in the project,
   * else in the org, and its issuer; a CA profile and a missing issuer of a
   * profile of any issuer are refused
   */
  signCertificate = vi.fn(async (req: PartialMessage<SignCertificateRequest> = {}) => {
    const projectId = req.ProjectID ?? '';
    const inScope = <T extends { ProjectID: string; Label: string }>(rows: T[], label?: string) =>
      rows.find((r) => r.Label === label && r.ProjectID === projectId) ??
      rows.find((r) => r.Label === label && !r.ProjectID);
    const used = inScope(this.profiles, req.Profile);
    if (!used || used.Status !== ItemStatus_Enum.Active) {
      throw new RpcError(`profile not found: ${req.Profile}`, 'NOT_FOUND');
    }
    if (used.CAConstraint?.IsCA) {
      throw new RpcError(`profile "${req.Profile}" is a CA profile`, 'INVALID_ARGUMENT');
    }
    if (used.IssuerLabel === '*' && !req.IssuerLabel) {
      throw new RpcError(
        `issuer label is required for profile: ${req.Profile}`,
        'INVALID_ARGUMENT',
      );
    }
    const signer = inScope(this.issuers, req.IssuerLabel || used.IssuerLabel);
    if (!signer) {
      throw new RpcError(`issuer not found for profile: ${req.Profile}`, 'NOT_FOUND');
    }
    const certificate = Certificate.create({
      ID: 'c' + (this.certificates.length + 1),
      OrgID: 'org1',
      ProjectID: projectId,
      SKID: 'leaf-skid',
      IKID: signer.SKID,
      SerialNumber: '7700' + (this.certificates.length + 1),
      NotBefore: '2026-12-18T10:00:00Z',
      NotAfter: req.NotAfter || '2027-03-18T10:00:00Z',
      Subject: `CN=${req.Subject?.CommonName || 'server.acme.test'}, O=Acme`,
      Issuer: signer.Subject,
      Sha256: 'cd34ef56ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12cd34',
      Profile: used.Label,
      Pem: LEAF_PEM,
      IssuersPem: signer.Certificate,
      Label: req.Label ?? '',
      Metadata: req.Metadata ?? {},
      Status: CertificateStatus_Enum.Active,
      CreatedAt: '2026-12-18T10:00:00Z',
    });
    this.certificates = [certificate, ...this.certificates];
    return CertificateResponse.create({ Certificate: certificate });
  });
  /** When and why the Revoked certificates were revoked, by the ID of the certificate */
  revocations = new Map<
    string,
    { RevokedAt: string; Reason: ReasonCode_Enum; ReasonText?: string }
  >();
  /** A certificate of the org by its ID: one of the list, or the one a signing step made */
  getCertificate = vi.fn(async (req: PartialMessage<GetCertificateRequest> = {}) => {
    const found =
      this.certificates.find((c) => c.ID === req.ID) ??
      [...this.signed.values()].find((r) => r.Certificate?.ID === req.ID)?.Certificate;
    if (!found) {
      throw new RpcError('certificate not found', 'NOT_FOUND');
    }
    return CertificateResponse.create({ Certificate: found });
  });
  /**
   * The certificates as the server filters them: the stored status, the
   * key of the issuer, the label of the profile, and a validity that ends
   * before ExpiringBefore, whatever the status
   */
  listCertificates = vi.fn(async (req: PartialMessage<ListCertificatesRequest> = {}) => {
    const before = req.ExpiringBefore ? Date.parse(req.ExpiringBefore) : undefined;
    return CertificatesResponse.create({
      Certificates: this.certificates.filter(
        (c) =>
          (!req.ProjectID || c.ProjectID === req.ProjectID) &&
          (!req.IKID || c.IKID === req.IKID) &&
          (!req.Profile || c.Profile === req.Profile) &&
          (!req.Status || c.Status === req.Status) &&
          (before === undefined || Date.parse(c.NotAfter) < before),
      ),
    });
  });
  /**
   * Replaces the label, and the metadata when the request carries entries:
   * a request without any keeps the metadata, as the server does. A
   * certificate of another project than the one named is not found.
   */
  updateCertificateLabel = vi.fn(
    async (req: PartialMessage<UpdateCertificateLabelRequest> = {}) => {
      const label = req.Label ?? '';
      if (new TextEncoder().encode(label).length > 260) {
        throw new RpcError('invalid label length', 'INVALID_ARGUMENT');
      }
      const found = this.certificates.find((c) => c.ID === req.ID);
      if (!found || (req.ProjectID && found.ProjectID !== req.ProjectID)) {
        throw new RpcError('certificate not found', 'NOT_FOUND');
      }
      const entries = Object.entries(req.Metadata ?? {}).filter(
        (entry): entry is [string, string] => entry[1] !== undefined,
      );
      const updated = Certificate.create({
        ...found,
        Label: label,
        Metadata: entries.length > 0 ? Object.fromEntries(entries) : found.Metadata,
      });
      this.certificates = this.certificates.map((c) => (c === found ? updated : c));
      return CertificateResponse.create({ Certificate: updated });
    },
  );
  /**
   * Revokes as the server does: RemoveFromCRL and a note over 260 bytes
   * are refused, a certificate of another project than the one named is
   * not found, and one that is revoked already is a failed precondition
   */
  revokeCertificate = vi.fn(async (req: PartialMessage<RevokeCertificateRequest> = {}) => {
    const reason = req.Reason ?? ReasonCode_Enum.Unspecified;
    if (reason === ReasonCode_Enum.RemoveFromCRL) {
      throw new RpcError(
        'reason RemoveFromCRL releases a certificate from hold: not a revocation reason',
        'INVALID_ARGUMENT',
      );
    }
    const note = req.ReasonText ?? '';
    if (new TextEncoder().encode(note).length > 260) {
      throw new RpcError('invalid reason text length', 'INVALID_ARGUMENT');
    }
    const found = this.certificates.find((c) => c.ID === req.ID);
    if (!found || (req.ProjectID && found.ProjectID !== req.ProjectID)) {
      throw new RpcError('certificate not found', 'NOT_FOUND');
    }
    if (found.Status === CertificateStatus_Enum.Revoked) {
      throw new RpcError('certificate is already revoked', 'FAILED_PRECONDITION');
    }
    const revoked = Certificate.create({ ...found, Status: CertificateStatus_Enum.Revoked });
    const revokedAt = new Date().toISOString();
    this.certificates = this.certificates.map((c) => (c === found ? revoked : c));
    this.revocations.set(revoked.ID, { RevokedAt: revokedAt, Reason: reason, ReasonText: note });
    return RevokedCertificateResponse.create({
      Revoked: { Certificate: revoked, RevokedAt: revokedAt, Reason: reason, ReasonText: note },
    });
  });
  /**
   * The revoked certificates of the scope with their revocation, the
   * newest revocation first, as the server lists them
   */
  listRevokedCertificates = vi.fn(
    async (req: PartialMessage<ListRevokedCertificatesRequest> = {}) =>
      RevokedCertificatesResponse.create({
        RevokedCertificates: this.certificates
          .filter(
            (c) =>
              c.Status === CertificateStatus_Enum.Revoked &&
              (!req.ProjectID || c.ProjectID === req.ProjectID) &&
              (!req.IKID || c.IKID === req.IKID),
          )
          .map((c) => ({ Certificate: c, ...this.revocations.get(c.ID) }))
          .sort((a, b) => (b.RevokedAt ?? '').localeCompare(a.RevokedAt ?? '')),
      }),
  );
  getCRL = vi.fn(async (req: PartialMessage<GetCrlRequest> = {}) => {
    const crl = this.crls.find((c) => c.IKID === req.IKID);
    if (!crl) {
      throw new RpcError('CRL not found', 'NOT_FOUND');
    }
    return CrlResponse.create({ Crl: crl });
  });
  /**
   * Publishes as the server does. One issuer, named by its key: an
   * upstream CA, an issuer that is not Active or Archived, one without
   * cRLSign and one whose certificate has ended are failed preconditions;
   * its CRL is signed when it is due or the request forces it. A scope:
   * the due CRLs of its Active and Archived issuers, every one when
   * forced, without those that publish none. A CRL is due within the
   * renewal period of the issuer (whole hours here), 12h by default.
   */
  publishCrls = vi.fn(async (req: PartialMessage<PublishCrlsRequest> = {}) => {
    const now = Date.now();
    const live = (i: Issuer) =>
      i.Status === IssuerStatus_Enum.Active || i.Status === IssuerStatus_Enum.Archived;
    const expired = (i: Issuer) => Date.parse(i.NotAfter) <= now;
    const due = (i: Issuer) => {
      const current = this.crls.find((c) => c.IKID === i.SKID);
      const hours = Number(/^(\d+)h$/.exec(i.Config?.CrlRenewal ?? '')?.[1] ?? 12);
      return !current || Date.parse(current.NextUpdate) <= now + hours * 3_600_000;
    };
    const publish = (i: Issuer): Crl => {
      const number = String(Number(i.CrlNumber || '0') + 1);
      const crl = Crl.create({
        ID: 'crl' + this.nextId++,
        OrgID: i.OrgID,
        IssuerID: i.ID,
        IKID: i.SKID,
        Number: number,
        ThisUpdate: new Date(now).toISOString(),
        NextUpdate: new Date(now + 48 * 3_600_000).toISOString(),
        Issuer: i.Subject,
        Pem: `-----BEGIN X509 CRL-----\nCRL ${number} of ${i.Label}\n-----END X509 CRL-----\n`,
      });
      this.crls = [...this.crls.filter((c) => c.IKID !== i.SKID), crl];
      this.issuers = this.issuers.map((x) => (x.ID === i.ID ? { ...x, CrlNumber: number } : x));
      return crl;
    };
    if (req.IKID) {
      const found = this.issuers.find((i) => i.SKID === req.IKID);
      if (!found || (req.ProjectID && found.ProjectID !== req.ProjectID)) {
        throw new RpcError('issuer not found', 'NOT_FOUND');
      }
      if (found.Status === IssuerStatus_Enum.External) {
        throw new RpcError(
          'issuer is external: the tier that has its key signs its CRL, which is imported',
          'FAILED_PRECONDITION',
        );
      }
      if (!live(found)) {
        throw new RpcError(
          `issuer is ${IssuerStatus_Enum[found.Status].toLowerCase()}`,
          'FAILED_PRECONDITION',
        );
      }
      if (!found.CrlSign) {
        throw new RpcError(
          'issuer does not sign CRLs: its certificate has no cRLSign key usage',
          'FAILED_PRECONDITION',
        );
      }
      if (expired(found)) {
        throw new RpcError('issuer certificate has expired', 'FAILED_PRECONDITION');
      }
      return CrlsResponse.create({ Crls: req.Force || due(found) ? [publish(found)] : [] });
    }
    const scope = this.issuers.filter(
      (i) =>
        live(i) &&
        i.CrlSign &&
        !expired(i) &&
        (!req.ProjectID || i.ProjectID === req.ProjectID) &&
        (req.Force || due(i)),
    );
    return CrlsResponse.create({ Crls: scope.map(publish) });
  });

  /** Stores the CRL for the first upstream CA of the org, with the next number */
  importCrl = vi.fn(async (req: PartialMessage<ImportCrlRequest>) => {
    if (!req.Crl?.includes('X509 CRL')) {
      throw new RpcError('invalid CRL: the PEM has no X509 CRL block', 'INVALID_ARGUMENT');
    }
    // the server finds the CA by the authority key identifier of the CRL
    const upstream = this.issuers.find(
      (i) =>
        i.Status === IssuerStatus_Enum.External && (!this.crlSignerId || i.ID === this.crlSignerId),
    );
    if (!upstream) {
      throw new RpcError('no upstream CA of the org signed the CRL', 'NOT_FOUND');
    }
    const number = String(Number(upstream.CrlNumber || '0') + 1);
    const crl = Crl.create({
      ID: 'crl' + this.nextId++,
      OrgID: 'org1',
      IssuerID: upstream.ID,
      IKID: upstream.SKID,
      Number: number,
      ThisUpdate: '2026-11-01T00:00:00Z',
      NextUpdate: '2026-12-01T00:00:00Z',
      Issuer: upstream.Subject,
      Pem: req.Crl,
    });
    this.crls = [...this.crls.filter((c) => c.IKID !== crl.IKID), crl];
    this.replace(Issuer.create({ ...upstream, CrlNumber: number }));
    return CrlResponse.create({ Crl: crl });
  });

  /** The policy that applies to the scope: the one of the project when it has one, else the org's */
  getPolicy = vi.fn(async (req: PartialMessage<GetPolicyRequest> = {}) =>
    this.policyOf(req.ProjectID),
  );

  /** The direct change: refused once the policy asks for more than one approval */
  setPolicy = vi.fn(async (req: PartialMessage<SetPolicyRequest>) => {
    const approvals = this.policyOf(req.ProjectID).Approvals;
    if (approvals > 1) {
      throw new RpcError(
        `a ceremony with ${approvals} approvals is required`,
        'FAILED_PRECONDITION',
      );
    }
    return this.changePolicy(req);
  });

  createCeremony = vi.fn(async (req: PartialMessage<CreateCeremonyRequest>) => {
    const type = ceremonyType(req);
    if (type === CeremonyType_Enum.Unknown) {
      throw new RpcError('a ceremony wraps exactly one operation', 'INVALID_ARGUMENT');
    }
    if (req.IssuerImport?.KeyPem) {
      throw new RpcError('a key in PEM is never put in a ceremony', 'INVALID_ARGUMENT');
    }
    // the server rehearses the operation: a request with another digest is refused here
    const requestSha256 = req.IssuerCertificate
      ? await this.requestDigest(req.IssuerCertificate)
      : '';
    const required = this.policyOf(req.ProjectID).Approvals;
    const id = 'cm' + this.nextId++;
    const digest = id.padEnd(64, '0');
    const now = new Date().toISOString();
    const registration = req.IssuerKey ?? req.IssuerImport;
    const pending =
      !!req.IssuerKey && req.IssuerKey.Type !== AuthorityType_Enum.Root && !req.IssuerKey.ParentID;
    const old = registration
      ? this.replacement(registration, pending)
      : req.IssuerActivation
        ? this.replacement({
            ...this.find(req.IssuerActivation.ID),
            ReplaceID: req.IssuerActivation.ReplaceID,
          })
        : undefined;
    if (old && registration && !registration.Config) {
      req = req.IssuerKey
        ? { ...req, IssuerKey: { ...req.IssuerKey, Config: old.Config } }
        : { ...req, IssuerImport: { ...req.IssuerImport, Config: old.Config } };
    }
    const preview = this.preview(req, requestSha256);
    if (!pending && old) {
      preview.ReplaceID = old.ID;
      preview.ReplaceSha256 = old.Sha256;
    } else if (old && req.IssuerKey) {
      // the key of a Pending issuer replaces nothing: it names the Active one of its label
      preview.ActiveID = old.ID;
      preview.ActiveSha256 = old.Sha256;
    }
    const created = Ceremony.create({
      ID: id,
      OrgID: 'org1',
      ProjectID: req.ProjectID ?? '',
      Type: type,
      Status: required <= 1 ? CeremonyStatus_Enum.Approved : CeremonyStatus_Enum.Pending,
      Label: req.Label || this.operationLabel(req),
      Description: req.Description ?? '',
      Digest: digest,
      Required: required,
      Approvals: [this.decision(ApprovalDecision_Enum.Approved, digest, '')],
      RequestedBy: this.caller.id,
      Requester: this.caller.email,
      Preview: preview,
      Request: JSON.stringify(operationOf(req)),
      ExpiresAt: new Date(Date.now() + CEREMONY_TTL_MS).toISOString(),
      CreatedAt: now,
      UpdatedAt: now,
    });
    this.operations.set(id, req);
    this.ceremonies = [created, ...this.ceremonies];
    return created;
  });

  approveCeremony = vi.fn(async (req: PartialMessage<ApproveCeremonyRequest>) => {
    const current = this.findCeremony(req.ID);
    this.requireStatus(current, CeremonyStatus_Enum.Pending);
    if (req.Digest !== current.Digest) {
      throw new RpcError('the digest is not the one of the ceremony', 'INVALID_ARGUMENT');
    }
    this.requireUndecided(current);
    const approvals = [
      ...current.Approvals,
      this.decision(ApprovalDecision_Enum.Approved, current.Digest, req.Comment ?? ''),
    ];
    return this.replaceCeremony({
      ...current,
      Approvals: approvals,
      Status:
        approvals.length >= current.Required
          ? CeremonyStatus_Enum.Approved
          : CeremonyStatus_Enum.Pending,
    });
  });

  rejectCeremony = vi.fn(async (req: PartialMessage<RejectCeremonyRequest>) => {
    const current = this.findCeremony(req.ID);
    this.requireStatus(current, CeremonyStatus_Enum.Pending);
    // a person decides once, the requester included: who asked cancels, and does not reject
    this.requireUndecided(current);
    return this.replaceCeremony({
      ...current,
      Approvals: [
        ...current.Approvals,
        this.decision(ApprovalDecision_Enum.Rejected, current.Digest, req.Comment ?? ''),
      ],
      Status: CeremonyStatus_Enum.Rejected,
    });
  });

  cancelCeremony = vi.fn(async (req: PartialMessage<CancelCeremonyRequest>) => {
    const current = this.findCeremony(req.ID);
    this.requireStatus(
      current,
      CeremonyStatus_Enum.Pending,
      CeremonyStatus_Enum.Approved,
      CeremonyStatus_Enum.Failed,
    );
    return this.replaceCeremony({ ...current, Status: CeremonyStatus_Enum.Canceled });
  });

  /**
   * Runs the operation of an Approved ceremony with the methods above. A
   * signing step that ran answers its certificate again. The operation runs
   * as the caller: a refusal of its roles (a change of the policy is of an
   * Owner) leaves the ceremony as it is, and an operation that fails while
   * it runs leaves it Failed, to be executed again.
   */
  executeCeremony = vi.fn(async (req: PartialMessage<ExecuteCeremonyRequest>) => {
    const current = this.findCeremony(req.ID);
    const signed = this.signed.get(current.ID);
    if (current.Status === CeremonyStatus_Enum.Executed && signed) {
      return ExecuteCeremonyResponse.create({ Ceremony: current, IssuerCertificate: signed });
    }
    if (current.Status === CeremonyStatus_Enum.Pending) {
      throw new RpcError(
        `the ceremony is Pending: ${current.Required} approvals are required`,
        'FAILED_PRECONDITION',
      );
    }
    this.requireStatus(current, CeremonyStatus_Enum.Approved, CeremonyStatus_Enum.Failed);
    const op = this.operations.get(current.ID) ?? {};
    if (op.PolicyChange && !this.callerIsOwner) {
      throw new RpcError('the caller has no access to the method', 'PERMISSION_DENIED');
    }
    const done = (refId: string): Ceremony =>
      this.replaceCeremony({
        ...current,
        Status: CeremonyStatus_Enum.Executed,
        RefID: refId,
        Error: '',
        ExecutedAt: new Date().toISOString(),
        ExecutedBy: this.caller.email,
      });
    try {
      if (op.IssuerCertificate) {
        const res = await this.signIssuerCertificate(op.IssuerCertificate);
        this.signed.set(current.ID, res);
        return ExecuteCeremonyResponse.create({
          Ceremony: done(res.Certificate?.ID ?? ''),
          IssuerCertificate: res,
        });
      }
      if (op.PolicyChange) {
        const policy = this.changePolicy(op.PolicyChange);
        return ExecuteCeremonyResponse.create({ Ceremony: done(''), Policy: policy });
      }
      const issuer = op.IssuerKey
        ? await this.registerIssuer(op.IssuerKey)
        : op.IssuerActivation
          ? await this.activateIssuer(op.IssuerActivation)
          : op.IssuerImport
            ? await this.importIssuer(op.IssuerImport)
            : await this.updateIssuer(op.IssuerDestruction ?? {});
      return ExecuteCeremonyResponse.create({ Ceremony: done(issuer.ID), Issuer: issuer });
    } catch (err) {
      this.replaceCeremony({
        ...current,
        Status: CeremonyStatus_Enum.Failed,
        Error: err instanceof Error ? err.message : String(err),
      });
      throw err;
    }
  });

  getCeremony = vi.fn(async (req: PartialMessage<GetCeremonyRequest>) => this.findCeremony(req.ID));

  listCeremonies = vi.fn(async (req: PartialMessage<ListCeremoniesRequest>) =>
    CeremoniesResponse.create({
      Ceremonies: this.ceremonies.filter(
        (c) =>
          (!req.ProjectID || c.ProjectID === req.ProjectID) &&
          (!req.Status || c.Status === req.Status) &&
          (!req.Type || c.Type === req.Type),
      ),
    }),
  );

  getSummary = vi.fn(async () => SummaryResponse.create());

  /** The definition of a RegisterProfile request: its profile, or the template with its fields */
  private definition(req: PartialMessage<RegisterProfileRequest>): CertProfile {
    if (!req.Template) {
      return CertProfile.create({ ...req.Profile, Template: '' });
    }
    const from = this.templates.find((t) => t.Label === req.Template);
    if (!from) {
      throw new RpcError(`profile template not found: ${req.Template}`, 'INVALID_ARGUMENT');
    }
    const set = Object.fromEntries(
      Object.entries(req.Profile ?? {}).filter(
        ([, v]) => v !== '' && v !== undefined && !(Array.isArray(v) && v.length === 0),
      ),
    );
    const copy = CertProfile.create({ ...from, ...set, Template: from.Label });
    if (!copy.IssuerLabel) {
      throw new RpcError(
        `missing issuer label: the template ${from.Label} names no issuer`,
        'INVALID_ARGUMENT',
      );
    }
    return copy;
  }

  private policyOf(projectId: string | undefined): ApprovalPolicy {
    return (projectId && this.projectPolicies.get(projectId)) || this.policy;
  }

  private changePolicy(req: PartialMessage<SetPolicyRequest>): ApprovalPolicy {
    const projectId = req.ProjectID ?? '';
    const from = this.policyOf(projectId);
    const next = ApprovalPolicy.create({
      ...from,
      ProjectID: projectId,
      Approvals: req.Approvals ?? from.Approvals,
      CeremonyTTL: req.CeremonyTTL || from.CeremonyTTL,
      UpdatedAt: new Date().toISOString(),
    });
    if (projectId) {
      this.projectPolicies.set(projectId, next);
    } else {
      this.policy = next;
    }
    return next;
  }

  private decision(
    decision: ApprovalDecision_Enum,
    digest: string,
    comment: string,
  ): CeremonyApproval {
    return CeremonyApproval.create({
      Principal: 'user:' + this.caller.id,
      Email: this.caller.email,
      Decision: decision,
      Comment: comment,
      Digest: digest,
      CreatedAt: new Date().toISOString(),
    });
  }

  /** The label the server gives a ceremony that names none: the one of its operation */
  private operationLabel(req: PartialMessage<CreateCeremonyRequest>): string {
    const issuerId =
      req.IssuerCertificate?.IssuerID ?? req.IssuerActivation?.ID ?? req.IssuerDestruction?.ID;
    return (
      req.IssuerKey?.Label ??
      req.IssuerImport?.Label ??
      this.issuers.find((i) => i.ID === issuerId)?.Label ??
      'policy'
    );
  }

  /** What a reviewer is shown: the certificate that would be signed, or the one at hand */
  private preview(
    req: PartialMessage<CreateCeremonyRequest>,
    requestSha256: string,
  ): CeremonyPreview {
    if (req.IssuerKey) {
      const parent = this.issuers.find((i) => i.ID === req.IssuerKey?.ParentID);
      const subject = subjectString(req.IssuerKey.Subject);
      const self = req.IssuerKey.Type === AuthorityType_Enum.Root;
      return CeremonyPreview.create({
        Subject: subject,
        Issuer: self ? subject : (parent?.Subject ?? ''),
        IsCA: true,
        PathLen: self || parent ? 0 : -1,
        KeyAlgorithm: `${req.IssuerKey.KeySpec?.Algo ?? 'ECDSA'} ${req.IssuerKey.KeySpec?.Size ?? 256}`,
        KeyProvider: req.IssuerKey.KeyProvider ?? '',
        Profile: req.IssuerKey.Profile ?? '',
        SignerID: parent?.ID ?? '',
        SignerLabel: parent?.Label ?? '',
      });
    }
    if (req.IssuerCertificate) {
      const signer = this.issuers.find((i) => i.ID === req.IssuerCertificate?.IssuerID);
      return CeremonyPreview.create({
        Subject: 'CN=Requested CA, O=Partner',
        Issuer: signer?.Subject ?? '',
        NotBefore: '2026-11-01T00:00:00Z',
        NotAfter: req.IssuerCertificate.NotAfter || '2031-11-01T00:00:00Z',
        KeyUsages: ['cert sign', 'crl sign'],
        IsCA: true,
        PathLen: 0,
        KeyAlgorithm: 'ECDSA P-256',
        SignatureAlgorithm: 'ECDSA-SHA256',
        Profile: req.IssuerCertificate.Profile ?? '',
        RequestSha256: requestSha256,
        SignerID: signer?.ID ?? '',
        SignerLabel: signer?.Label ?? '',
      });
    }
    if (req.IssuerActivation || req.IssuerDestruction) {
      const target = this.issuers.find(
        (i) => i.ID === (req.IssuerActivation?.ID ?? req.IssuerDestruction?.ID),
      );
      return CeremonyPreview.create({
        Subject: target?.Subject ?? '',
        Issuer: req.IssuerActivation ? 'CN=External Root CA' : (target?.Issuer ?? ''),
        IsCA: true,
        Sha256: req.IssuerActivation ? SIGNED_SHA256 : (target?.Sha256 ?? ''),
        IssuerID: target?.ID ?? '',
        IssuerLabel: target?.Label ?? '',
        KeyProvider: target?.KeyProvider ?? '',
      });
    }
    if (req.IssuerImport) {
      return CeremonyPreview.create({
        Subject: 'CN=Imported CA',
        IsCA: true,
        Sha256: SIGNED_SHA256,
        IssuerLabel: req.IssuerImport.Label ?? '',
        KeyProvider: req.IssuerImport.KeyProvider ?? '',
      });
    }
    return CeremonyPreview.create();
  }

  private findCeremony(id: string | undefined): Ceremony {
    const c = this.ceremonies.find((x) => x.ID === id);
    if (!c) {
      throw new RpcError('ceremony not found', 'NOT_FOUND');
    }
    return c;
  }

  private replaceCeremony(next: PartialMessage<Ceremony>): Ceremony {
    const saved = Ceremony.create({ ...next, UpdatedAt: new Date().toISOString() });
    this.ceremonies = this.ceremonies.map((c) => (c.ID === saved.ID ? saved : c));
    return saved;
  }

  private requireStatus(c: Ceremony, ...allowed: CeremonyStatus_Enum[]): void {
    if (!allowed.includes(c.Status)) {
      throw new RpcError(`the ceremony is ${CeremonyStatus_Enum[c.Status]}`, 'FAILED_PRECONDITION');
    }
  }

  private requireUndecided(c: Ceremony): void {
    if (c.Approvals.some((a) => a.Principal === 'user:' + this.caller.id)) {
      throw new RpcError(
        'the caller has already decided about the ceremony: a person counts once',
        'ALREADY_EXISTS',
      );
    }
  }

  private find(id: string | undefined): Issuer {
    const i = this.issuers.find((x) => x.ID === id);
    if (!i) {
      throw new RpcError('issuer not found', 'NOT_FOUND');
    }
    return i;
  }

  private replace(next: Issuer): void {
    this.issuers = this.issuers.map((x) => (x.ID === next.ID ? next : x));
  }
}

/** The one operation a ceremony request carries */
function operationOf(req: PartialMessage<CreateCeremonyRequest>): object | undefined {
  return (
    req.IssuerKey ??
    req.IssuerCertificate ??
    req.IssuerActivation ??
    req.IssuerImport ??
    req.IssuerDestruction ??
    req.PolicyChange
  );
}

/** The type of the ceremony a request asks for; Unknown unless it has exactly one operation */
function ceremonyType(req: PartialMessage<CreateCeremonyRequest>): CeremonyType_Enum {
  const types = [
    req.IssuerKey && CeremonyType_Enum.IssuerKey,
    req.IssuerCertificate && CeremonyType_Enum.IssuerCertificate,
    req.IssuerActivation && CeremonyType_Enum.IssuerActivation,
    req.IssuerImport && CeremonyType_Enum.IssuerImport,
    req.IssuerDestruction && CeremonyType_Enum.IssuerDestruction,
    req.PolicyChange && CeremonyType_Enum.PolicyChange,
  ].filter((t): t is CeremonyType_Enum => !!t);
  return types.length === 1 ? types[0] : CeremonyType_Enum.Unknown;
}

/** The CisService of the specs: the caller’s organization anchors, and empty lookups */
export class FakeCisService implements ICisService {
  constructor(
    private readonly ca: FakeCaService,
    private readonly callerOrgId: () => string,
  ) {}
  getRoots = vi.fn(async (req: PartialMessage<GetRootsRequest> = {}) =>
    RootsResponse.create({
      Roots: this.ca.roots.filter((r) => r.OrgID === (req.OrgID || this.callerOrgId())),
    }),
  );
  /** The CRLs the CIS serves, by the key identifier of their issuer */
  crls: Crl[] = [];
  /**
   * The public view of an issuer of the CA fake by its key identifier,
   * with its addresses expanded; a Pending issuer has no certificate and
   * is not found
   */
  getIssuer = vi.fn(async (req: PartialMessage<GetIssuerInfoRequest> = {}) => {
    const found = this.ca.issuers.find((i) => i.SKID === req.IKID);
    if (!found || found.Status === IssuerStatus_Enum.Pending || !found.Certificate) {
      throw new RpcError('issuer not found', 'NOT_FOUND');
    }
    const url = (template = '') => template.replaceAll(':ISSUER_ID', found.SKID);
    return IssuerInfo.create({
      Label: found.Label,
      Type: found.Type,
      Status: found.Status,
      SKID: found.SKID,
      Subject: found.Subject,
      NotBefore: found.NotBefore,
      NotAfter: found.NotAfter,
      Certificate: found.Certificate,
      Intermediates: found.Intermediates,
      Root: found.Root,
      CrlURL: url(found.Config?.CrlURL),
      OcspURL: url(found.Config?.OcspURL),
      AiaURL: url(found.Config?.AiaURL),
    });
  });
  /**
   * The certificate a request names, of any org, in the precedence of the
   * server: by ID, by issuer and serial number, by thumbprint, or the
   * newest of a subject key. The texts are compared as they are stored.
   */
  private find(req: PartialMessage<GetCertificateInfoRequest>): Certificate {
    const by = req.IssuerSerial;
    let found: Certificate | undefined;
    if (req.ID) {
      found = this.ca.certificates.find((c) => c.ID === req.ID);
    } else if (by?.IKID || by?.SerialNumber) {
      if (!by.IKID || !by.SerialNumber) {
        throw new RpcError('issuer key ID and serial number are required', 'INVALID_ARGUMENT');
      }
      found = this.ca.certificates.find(
        (c) => c.IKID === by.IKID && c.SerialNumber === by.SerialNumber,
      );
    } else if (req.Sha256) {
      found = this.ca.certificates.find((c) => c.Sha256 === req.Sha256);
    } else if (req.SKID) {
      // the list of the fake is newest first, as the server sorts
      found = this.ca.certificates.find((c) => c.SKID === req.SKID);
    } else {
      throw new RpcError(
        'certificate ID, SKID, SHA-256 or issuer serial is required',
        'INVALID_ARGUMENT',
      );
    }
    if (!found) {
      throw new RpcError('certificate not found', 'NOT_FOUND');
    }
    return found;
  }
  /** The public view: without the tenancy, the label, the metadata and the profile */
  getCertificate = vi.fn(async (req: PartialMessage<GetCertificateInfoRequest> = {}) =>
    CertificateResponse.create({
      Certificate: {
        ...this.find(req),
        OrgID: '',
        ProjectID: '',
        Profile: '',
        Label: '',
        Metadata: {},
      },
    }),
  );
  /**
   * The status of a certificate named as in getCertificate, as the CIS
   * answers it: Expired once the validity of an Active one ended, and the
   * time and the reason of a revocation
   */
  getCertificateStatus = vi.fn(async (req: PartialMessage<GetCertificateInfoRequest> = {}) => {
    const found = this.find(req);
    const expired =
      found.Status === CertificateStatus_Enum.Active && Date.parse(found.NotAfter) < Date.now();
    return CertificateStatusResponse.create({
      IKID: found.IKID,
      SerialNumber: found.SerialNumber,
      Status: expired ? CertificateStatus_Enum.Expired : found.Status,
      NotAfter: found.NotAfter,
      ...(found.Status === CertificateStatus_Enum.Revoked
        ? this.ca.revocations.get(found.ID)
        : undefined),
    });
  });
  /** The current CRL of an issuer, without its org */
  getCRL = vi.fn(async (req: PartialMessage<GetCrlRequest> = {}) => {
    const found = this.crls.find((c) => c.IKID === req.IKID);
    if (!found) {
      throw new RpcError('CRL not found', 'NOT_FOUND');
    }
    return CrlResponse.create({ Crl: { ...found, OrgID: '' } });
  });
}
