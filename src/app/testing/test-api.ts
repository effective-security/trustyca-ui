import { Provider } from '@angular/core';
import type { PartialMessage } from '@protobuf-ts/runtime';
import { RpcError } from '@protobuf-ts/runtime-rpc';
import { Token, UserInfo } from 'src/models/Auth';
import { PlatformInfo } from 'src/services/AppPlatform';
import { AppUser } from 'src/services/AppUser';
import { RuntimeConfig } from 'src/services/runtimeConfig';
import { StorageService } from 'src/services/storage';
import {
  AuthProvidersResponse,
  CallerScope,
  MethodAccess,
  ServiceAccessInfo,
  Token as PbToken,
  UserTokenResponse,
} from 'src/services/trustyca/protogen/auth';
import {
  AddMemberResponse,
  DeleteProjectRequest,
  MembersResponse,
  Membership,
  APIKey,
  APIKeysResponse,
  EventsResponse,
  GetProjectRequest,
  ListEventsRequest,
  ListProjectsRequest,
  Org,
  OrgAccess,
  Project,
  ProjectsResponse,
  RegisterOrgRequest,
  RegisterProjectRequest,
  Role_Enum,
  RoleSource_Enum,
  UpdateOrgRequest,
  UpdateProjectRequest,
  UserMemberships,
  UserOrgsResponse,
} from 'src/services/trustyca/protogen/orgs';
import { ServerStatusResponse } from 'src/services/trustyca/protogen/status';
import {
  Event as AuditEvent,
  ItemStatus_Enum,
  RecordsResult,
} from 'src/services/trustyca/protogen/types';
import { MATERIAL_ANIMATIONS } from '@angular/material/core';
import { AuthorizeOptions, IAuthService } from 'src/services/trustyca/rpc/AuthService';
import { IOrgsService } from 'src/services/trustyca/rpc/OrgsService';
import { IStatusService } from 'src/services/trustyca/rpc/StatusService';
import { FakeTransport } from 'src/services/trustyca/rpc/testing/fake-transport';
import { IAppPlatform } from 'src/types';
import {
  APP_PLATFORM,
  APP_USER,
  AUTH_SERVICE,
  CA_SERVICE,
  CIS_SERVICE,
  ORGS_SERVICE,
  RPC_TRANSPORT,
  RUNTIME_CONFIG,
  STATUS_SERVICE,
  STORAGE,
} from '../core/api/tokens';
import { FakeCaService, FakeCisService } from './fake-ca';

export * from './fake-ca';

export const TEST_CONFIG: RuntimeConfig = {
  apiUrl: 'https://localhost:8880',
  loginResponseType: 'code',
  appVersion: 'test',
};

/** The storage prefix of the specs; clearStorage() empties it */
export const TEST_PREFIX = 'test_';

export function clearStorage(): void {
  localStorage.clear();
  sessionStorage.clear();
}

/** The public methods an Owner may call, as the fake caller scope allows them */
export const OWNER_METHODS = [
  '/pb.Orgs/GetOrg',
  '/pb.Orgs/UpdateOrg',
  '/pb.Orgs/DeleteOrg',
  '/pb.Orgs/ListProjects',
  '/pb.Orgs/RegisterProject',
  '/pb.Orgs/UpdateProject',
  '/pb.Orgs/DeleteProject',
  '/pb.Orgs/GetMembers',
  '/pb.Orgs/AddMember',
  '/pb.Orgs/ChangeMemberRole',
  '/pb.Orgs/DeleteMember',
  '/pb.Orgs/DeleteInvite',
  '/pb.Orgs/ListAPIKeys',
  '/pb.Orgs/CreateAPIKey',
  '/pb.Orgs/DeleteAPIKey',
  '/pb.Orgs/ListEvents',
  '/pb.CA/ListIssuers',
  '/pb.CA/GetIssuer',
  '/pb.CA/RegisterIssuer',
  '/pb.CA/ImportIssuer',
  '/pb.CA/ActivateIssuer',
  '/pb.CA/UpdateIssuer',
  '/pb.CA/ListRoots',
  '/pb.CA/RegisterRoot',
  '/pb.CA/ListProfiles',
  '/pb.CA/GetProfile',
  '/pb.CA/RegisterProfile',
  '/pb.CA/DeleteProfile',
  '/pb.CA/ListCertificates',
  '/pb.CA/GetCertificate',
  '/pb.CA/UpdateCertificateLabel',
  '/pb.CA/RevokeCertificate',
  '/pb.CA/ListRevokedCertificates',
  '/pb.CA/PublishCrls',
  '/pb.CA/SignCertificate',
  '/pb.CA/SignIssuerCertificate',
  '/pb.CA/DeleteIssuer',
  '/pb.CA/GetKeyProviders',
  '/pb.CA/GetOrgKeyProviders',
  '/pb.CA/RegisterKeyProvider',
  '/pb.CA/UpdateKeyProvider',
  '/pb.CA/VerifyKeyProvider',
  '/pb.CA/DeleteKeyProvider',
  '/pb.CA/GetServerMetadata',
  '/pb.CA/GetProfileTemplates',
  '/pb.CA/GetCRL',
  '/pb.CA/ImportCrl',
  '/pb.CA/GetPolicy',
  '/pb.CA/SetPolicy',
  '/pb.CA/CreateCeremony',
  '/pb.CA/ApproveCeremony',
  '/pb.CA/RejectCeremony',
  '/pb.CA/CancelCeremony',
  '/pb.CA/ExecuteCeremony',
  '/pb.CA/GetCeremony',
  '/pb.CA/ListCeremonies',
  '/pb.CA/GetSummary',
];

/** The read methods of a Viewer of the whole console */
export const VIEWER_METHODS = [
  '/pb.Orgs/GetOrg',
  '/pb.Orgs/ListProjects',
  '/pb.Orgs/ListEvents',
  '/pb.CA/ListIssuers',
  '/pb.CA/GetIssuer',
  '/pb.CA/ListRoots',
  '/pb.CA/ListProfiles',
  '/pb.CA/GetProfile',
  '/pb.CA/ListCertificates',
  '/pb.CA/GetCertificate',
  '/pb.CA/ListRevokedCertificates',
  '/pb.CA/GetProfileTemplates',
  '/pb.CA/GetServerMetadata',
  '/pb.CA/GetCRL',
  '/pb.CA/GetPolicy',
  '/pb.CA/GetCeremony',
  '/pb.CA/ListCeremonies',
  '/pb.CA/GetSummary',
];

/**
 * What a Security member adds to a Viewer, as the API allows the role: the
 * decisions about a ceremony, the revocation of a certificate, and the
 * CRLs (publishing them, importing the one of an upstream CA)
 */
export const SECURITY_METHODS = [
  ...VIEWER_METHODS,
  '/pb.CA/ApproveCeremony',
  '/pb.CA/RejectCeremony',
  '/pb.CA/RevokeCertificate',
  '/pb.CA/ImportCrl',
  '/pb.CA/PublishCrls',
];

/** The MethodAccess rows of a caller scope that allows exactly these methods */
export const allowMethods = (...methods: string[]): MethodAccess[] =>
  methods.map((m) => MethodAccess.create({ Method: m, Allowed: true }));

/** A caller scope with an org-wide role that allows the methods, the Owner's by default */
export const callerScope = (
  role = Role_Enum.Owner,
  methods: readonly string[] = OWNER_METHODS,
): CallerScope =>
  CallerScope.create({
    OrgID: 'org1',
    Role: role,
    RoleSource: RoleSource_Enum.Direct,
    Methods: allowMethods(...methods),
  });

export const org = (id: string, name: string, role = Role_Enum.Owner): OrgAccess =>
  OrgAccess.create({
    OrgID: id,
    OrgName: name,
    OrgAlias: name.toLowerCase(),
    Role: role,
    RoleSource: RoleSource_Enum.Direct,
  });

/** The person the specs sign in, and the second person of a dual control */
export const USER_ONE = { id: '42', name: 'User One', email: 'user1@trustyca.io' };
export const USER_TWO = { id: '43', name: 'User Two', email: 'user2@trustyca.io' };

/** Signs the user in with a bearer token of an hour, in the org when one is given */
export function signIn(
  user: AppUser,
  orgId = 'org1',
  role = 'Owner',
  expiresInMs = 3600_000,
  who = USER_ONE,
): void {
  user.setToken(
    new Token(
      'jwt-test',
      'Bearer',
      new Date(Date.now() + expiresInMs),
      new Date(),
      'https://localhost:8880',
      '',
      'local',
    ),
    new UserInfo(who.id, who.name, who.email, true, {}, orgId, orgId ? role : ''),
  );
}

/** Signs in as the second person: the one who approves what the first asked for */
export function signInAsSecond(user: AppUser): void {
  signIn(user, 'org1', 'Owner', 3600_000, USER_TWO);
}

export class FakePlatform implements IAppPlatform {
  readonly window = window;
  readonly appVersion = 'test';
  readonly isLocal = true;
  readonly isAndroid = false;
  readonly isCordova = false;
  readonly isEmbedded = false;
  readonly isiOS = false;
  readonly isOutlook = false;
  readonly userAgent = 'test';
  readonly locationHost = 'localhost';
  readonly locationUrl = 'http://localhost:4200';
  readonly deviceID = 'device-test';
  isNetworkOnline = true;
  isSinglePageView = false;
  openUrl = vi.fn<(url: string) => void>();
  redirect = vi.fn<(url: string) => void>();
  replaceHistoryUrl = vi.fn<(url: string) => void>();
}

/** The AuthService of the specs: answers from its fields and drives AppUser as the real one does */
export class FakeAuthService implements IAuthService {
  providers = AuthProvidersResponse.create({ AuthURL: '', ProviderNames: ['github', 'local'] });
  scope = callerScope();
  /** The org the profile of the next GetUserToken selects; '' for none */
  loginOrgId = 'org1';

  constructor(private readonly user: AppUser) {}

  getProviders = vi.fn(async (email?: string) => {
    void email;
    return this.providers;
  });
  authorizeUrl = vi.fn(
    async (opts: AuthorizeOptions) =>
      `https://localhost:8880/v1/auth/authorize?provider=${opts.provider ?? ''}`,
  );
  exchangeCode = vi.fn(async (code: string) => PbToken.create({ AccessToken: 'jwt-' + code }));
  getUserToken = vi.fn(async (accessToken?: string) => {
    void accessToken;
    signIn(this.user, this.loginOrgId);
    return UserTokenResponse.create();
  });
  selectOrg = vi.fn(async (orgId: string) => {
    signIn(this.user, orgId);
    return UserTokenResponse.create();
  });
  getCallerScope = vi.fn(async () => this.scope);
  getAllowedMethods = vi.fn(async () => ServiceAccessInfo.create());
  revokeToken = vi.fn(async () => undefined);
}

export const project = (id: string, name: string, status = ItemStatus_Enum.Active): Project =>
  Project.create({
    ID: id,
    OrgID: 'org1',
    Alias: name.toLowerCase(),
    Name: name,
    Status: status,
    CreatedAt: '2026-10-01T10:00:00Z',
  });

/**
 * The OrgsService of the specs: the user orgs, the org and its projects
 * (kept in memory, so a register, update or delete shows in the next list),
 * the memberships and the events
 */
export class FakeOrgsService implements Partial<IOrgsService> {
  orgs: OrgAccess[] = [org('org1', 'Acme'), org('org2', 'Globex', Role_Enum.Viewer)];
  org = Org.create({
    ID: 'org1',
    Name: 'Acme',
    Alias: 'acme',
    Description: 'Acme Corporation',
    Status: ItemStatus_Enum.Active,
    CreatedAt: '2026-09-01T09:00:00Z',
  });
  projects: Project[] = [
    project('p1', 'Payments'),
    project('p2', 'Web'),
    project('p3', 'Legacy', ItemStatus_Enum.Inactive),
  ];
  members = MembersResponse.create();
  getMembers = vi.fn<IOrgsService['getMembers']>(async ({ ProjectID }) =>
    MembersResponse.create({
      Memberships: this.members.Memberships.filter((m) => !ProjectID || m.ProjectID === ProjectID),
      Invites: this.members.Invites.filter((i) => !ProjectID || i.ProjectID === ProjectID),
    }),
  );
  addMember = vi.fn<IOrgsService['addMember']>(async (req) => {
    const result = AddMemberResponse.create(
      req.Email === USER_TWO.email
        ? { Membership: { ...req, ID: 'member2', UserID: USER_TWO.id, Name: USER_TWO.name } }
        : { Invite: { ...req, ID: 'invite1', ExpiresAt: '2030-12-31T00:00:00Z' } },
    );
    if (result.Membership) this.members.Memberships.push(result.Membership);
    if (result.Invite) this.members.Invites.push(result.Invite);
    return result;
  });

  /** The grant of a user at a scope; NOT_FOUND as the server answers for none */
  private grant(userId: string | undefined, projectId: string | undefined): Membership {
    const found = this.members.Memberships.find(
      (m) => m.UserID === userId && m.ProjectID === (projectId ?? ''),
    );
    if (!found) {
      throw new RpcError('unable to find member', 'NOT_FOUND');
    }
    return found;
  }
  /** The server neither removes nor demotes the last Owner of the org */
  private keepOwner(member: Membership): void {
    const owns = (m: Membership) => !m.ProjectID && m.Role === Role_Enum.Owner;
    if (owns(member) && this.members.Memberships.filter(owns).length <= 1) {
      throw new RpcError('the org must keep at least one owner', 'FAILED_PRECONDITION');
    }
  }
  changeMemberRole = vi.fn<IOrgsService['changeMemberRole']>(async (req) => {
    const member = this.grant(req.UserID, req.ProjectID);
    if (member.Role !== req.Role) {
      this.keepOwner(member);
    }
    const changed = Membership.create({ ...member, Role: req.Role });
    this.members.Memberships = this.members.Memberships.map((m) => (m === member ? changed : m));
    return changed;
  });
  deleteMember = vi.fn<IOrgsService['deleteMember']>(async (req) => {
    const member = this.grant(req.UserID, req.ProjectID);
    this.keepOwner(member);
    this.members.Memberships = this.members.Memberships.filter((m) => m !== member);
  });
  deleteInvite = vi.fn<IOrgsService['deleteInvite']>(async (req) => {
    this.members.Invites = this.members.Invites.filter(
      (i) => !(i.Email === req.Email && i.ProjectID === (req.ProjectID ?? '')),
    );
  });

  /** The API keys of the org, newest first as the server lists them; none carries its secret */
  apiKeys: APIKey[] = [];
  private nextKeyId = 100;
  listAPIKeys = vi.fn<IOrgsService['listAPIKeys']>(async (req) => {
    const all = this.apiKeys.filter((k) => !req.ProjectID || k.ProjectID === req.ProjectID);
    const start = !req.Cursor || req.Cursor === 'initial' ? 0 : Number(req.Cursor);
    const end = start + (req.Limit || 500);
    return APIKeysResponse.create({
      APIKeys: all.slice(start, end),
      NextPage: end < all.length ? { Cursor: String(end) } : undefined,
    });
  });
  /** The secret is in the answer of the creation only, as on the server */
  createAPIKey = vi.fn<IOrgsService['createAPIKey']>(async (req) => {
    const id = String(this.nextKeyId++);
    const key = APIKey.create({
      ID: id,
      OrgID: 'org1',
      ProjectID: req.ProjectID ?? '',
      Label: req.Label ?? '',
      Key: `sk_org1_${id}`,
      Scopes: req.Scopes ?? [],
      Status: ItemStatus_Enum.Active,
      CreatedAt: new Date().toISOString(),
      ExpiresAt: req.ExpiresAt ?? '',
      Metadata: [{ Key: 'created_by', Value: USER_ONE.email }],
    });
    this.apiKeys = [key, ...this.apiKeys];
    return APIKey.create({ ...key, Secret: `secret-of-${id}` });
  });
  deleteAPIKey = vi.fn<IOrgsService['deleteAPIKey']>(async (req) => {
    const key = this.apiKeys.find((k) => k.ID === req.ID);
    if (!key || (req.ProjectID && key.ProjectID !== req.ProjectID)) {
      throw new RpcError('unable to get API key', 'NOT_FOUND');
    }
    this.apiKeys = this.apiKeys.filter((k) => k !== key);
    return RecordsResult.create({ Deleted: '1' });
  });

  private nextProjectId = 10;

  private nextOrgId = 10;

  /** A new org of the caller, its Owner: listed from then on, and the one GetOrg returns */
  registerOrg = vi.fn(async (req: PartialMessage<RegisterOrgRequest>) => {
    const name = req.Name ?? '';
    if (this.orgs.some((o) => o.OrgName === name)) {
      throw new RpcError(`failed to register org: the name ${name} is taken`, 'ALREADY_EXISTS');
    }
    const created = Org.create({
      ID: 'org' + this.nextOrgId++,
      Name: name,
      Alias: name.toLowerCase().replace(/\s+/g, '-'),
      Description: req.Description ?? '',
      Status: ItemStatus_Enum.Active,
      CreatedAt: new Date().toISOString(),
    });
    this.orgs = [...this.orgs, org(created.ID, created.Name)];
    this.org = created;
    return created;
  });
  getUserOrgs = vi.fn(async () => UserOrgsResponse.create({ Orgs: this.orgs }));
  getOrg = vi.fn(async () => this.org);
  updateOrg = vi.fn(async (req: PartialMessage<UpdateOrgRequest>) => {
    this.org = Org.create({
      ...this.org,
      Name: req.Name ?? this.org.Name,
      Description: req.Description ?? this.org.Description,
    });
    return this.org;
  });
  deleteOrg = vi.fn(async () => Org.create({ ...this.org, Status: ItemStatus_Enum.Inactive }));
  listProjects = vi.fn(async (req: PartialMessage<ListProjectsRequest>) => {
    void req;
    return ProjectsResponse.create({ Projects: this.projects });
  });
  getProject = vi.fn(async (req: PartialMessage<GetProjectRequest>) => {
    const p = this.projects.find((x) => x.ID === req.ProjectID || x.Alias === req.Alias);
    if (!p) {
      throw new RpcError('project not found', 'NOT_FOUND');
    }
    return p;
  });
  registerProject = vi.fn(async (req: PartialMessage<RegisterProjectRequest>) => {
    const p = Project.create({
      ID: 'p' + this.nextProjectId++,
      OrgID: 'org1',
      Alias: req.Alias ?? '',
      Name: req.Name ?? '',
      Description: req.Description ?? '',
      Status: ItemStatus_Enum.Active,
      CreatedAt: new Date().toISOString(),
    });
    this.projects = [...this.projects, p];
    return p;
  });
  updateProject = vi.fn(async (req: PartialMessage<UpdateProjectRequest>) => {
    const current = this.projects.find((x) => x.ID === req.ProjectID);
    if (!current) {
      throw new RpcError('project not found', 'NOT_FOUND');
    }
    const p = Project.create({
      ...current,
      Name: req.Name ?? '',
      Description: req.Description ?? '',
    });
    this.projects = this.projects.map((x) => (x.ID === p.ID ? p : x));
    return p;
  });
  deleteProject = vi.fn(async (req: PartialMessage<DeleteProjectRequest>) => {
    const current = this.projects.find((x) => x.ID === req.ProjectID);
    if (!current) {
      throw new RpcError('project not found', 'NOT_FOUND');
    }
    const p = Project.create({ ...current, Status: ItemStatus_Enum.Inactive });
    this.projects = this.projects.map((x) => (x.ID === p.ID ? p : x));
    return p;
  });
  /** The audit events of the org; the list filters them as the server does and gives the newest first */
  events: AuditEvent[] = [];
  listEvents = vi.fn(async (req: PartialMessage<ListEventsRequest> = {}) => {
    const at = (e: AuditEvent) => Date.parse(e.CreatedAt);
    return EventsResponse.create({
      Events: this.events
        .filter(
          (e) =>
            (!req.ProjectID || e.ProjectID === req.ProjectID) &&
            (!req.Type || e.Type === req.Type) &&
            (!req.After || at(e) >= Date.parse(req.After)) &&
            (!req.Before || at(e) < Date.parse(req.Before)),
        )
        .sort((a, b) => at(b) - at(a))
        .slice(0, req.Limit || undefined),
    });
  });
  getUserMemberships = vi.fn(async () =>
    UserMemberships.create({ Org: this.orgs[0], Memberships: [] }),
  );
}

export interface TestApi {
  storage: StorageService;
  user: AppUser;
  platform: FakePlatform;
  auth: FakeAuthService;
  orgs: FakeOrgsService;
  ca: FakeCaService;
  cis: FakeCisService;
  status: IStatusService;
  transport: FakeTransport;
  providers: Provider[];
}

/**
 * The DI tokens of provideTrustyApi() with fakes behind them: the real
 * storage and AppUser over the browser storage of jsdom and fake services,
 * the CA and CIS ones included (provideCaApi() on the CA routes reuses a
 * service provided above it); the FakeTransport answers anything else
 */
export function createTestApi(config: Partial<RuntimeConfig> = {}): TestApi {
  const storage = new StorageService(new PlatformInfo('test', window), TEST_PREFIX);
  const user = new AppUser(storage, document);
  const platform = new FakePlatform();
  const auth = new FakeAuthService(user);
  const orgs = new FakeOrgsService();
  const ca = new FakeCaService();
  const cis = new FakeCisService(ca, () => user.orgId);
  const status: IStatusService = {
    version: vi.fn(async () => ({ Build: 'v0.1.12-test', Runtime: 'go1.27' })),
    server: vi.fn(async () => ServerStatusResponse.create()),
  };
  const transport = new FakeTransport();
  return {
    storage,
    user,
    platform,
    auth,
    orgs,
    ca,
    cis,
    status,
    transport,
    providers: [
      { provide: RUNTIME_CONFIG, useValue: { ...TEST_CONFIG, ...config } },
      { provide: STORAGE, useValue: storage },
      { provide: APP_USER, useValue: user },
      { provide: APP_PLATFORM, useValue: platform },
      { provide: AUTH_SERVICE, useValue: auth },
      { provide: ORGS_SERVICE, useValue: orgs },
      { provide: CA_SERVICE, useValue: ca },
      { provide: CIS_SERVICE, useValue: cis },
      { provide: STATUS_SERVICE, useValue: status },
      { provide: RPC_TRANSPORT, useValue: transport },
      // the menus and dialogs of the specs open and close at once
      { provide: MATERIAL_ANIMATIONS, useValue: { animationsDisabled: true } },
    ],
  };
}
