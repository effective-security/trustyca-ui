# Trusty CA Console Design

The console serves tenant members. [PLAN.md](PLAN.md) tracks delivery and
the remaining live checks for deployment, first sign-in and handoff between
tiers. See [DEPLOYMENT.md](DEPLOYMENT.md) for the operator procedure and
[the changelog](../CHANGELOG.md) for user-facing changes.

The server reference is the sibling checkout `../trustyca` at `54ef220`,
including the issuer URL metadata in `bbcf036`. The server contracts are
in `api/pb/protos`, the tenancy and
signing rules in `Documentation/design/DESIGN.md`, and the approval and
file exchange rules in `Documentation/design/authorities.md`.
`Documentation/LOCAL_TESTING.md` sections 5–8 give the customer acceptance
flow. Section 8.9 below maps that flow to the console.

## 1. Scope

The console is the browser front end of Trusty CA for the people of a
tenant organization: it signs them in through the identity providers of the
server, lets them pick an organization and a project, and gives them the
management views of the CA: issuers and their chains, the ceremonies of
their key operations, trust anchors, certificate profiles and the catalog
they are copied from, issued and revoked certificates, CRLs, and the
organization itself (projects, members, API keys, the approval policy). A
person without an organization creates one, and a guide leads from there to
the first certificate. A dashboard summarizes the state of the tenant's PKI.

Non-goals for v1: the platform operator views (`privpb.Admin`, served to
`trustyca-admin` only), the signing plane API (`privpb.Backend`, service
identities over mTLS only), the Registration Authority product policy, OCSP
and AIA (binary routes for verifiers), the ceremonies of an offline tier (the
keys of a root and of a Level 1 CA that are kept off the service, and what
they sign: that is `xpkitui`, section 8.9), and mobile packaging. The
code is structured so a mobile wrapper (Capacitor or Cordova) can be added
later without touching the pages, which is what `IAppPlatform` is for.

## 2. The backend surface

The console talks to one host, the `wfe` listener of `trustycasvc`
(`https://localhost:8880` in the dev configuration). Every call is gRPC-Web.
The sign-in is a browser navigation to `/v1/auth/authorize`, and a cookie
session makes two REST calls because a gRPC response cannot replace or
remove its HttpOnly cookie: `POST /v1/auth/org` (switch org) and
`DELETE /pb.Auth/RevokeToken` (sign out).
Since the signing plane split of `trustyca` (commits `1cd22a8` and
`0c02438`, "Refactor Backend service"), the `wfe` serves the whole public CA
API to tenant tokens as a proxy of `privpb.Backend`; the issuer keys and the
CA tables stay behind the `backend` listener, which the browser never
reaches. Public `pb.CA` requests carry no `OrgID`: the org is the org of the
token.

| Service     | Transport from the browser                  | Used for                                                          |
| ----------- | ------------------------------------------- | ----------------------------------------------------------------- |
| `pb.Auth`   | gRPC-Web; the two calls of a cookie session above over REST | providers, code exchange, user token, org selection, caller scope, revoke |
| `pb.Orgs`   | gRPC-Web                                    | org, projects, members and invites, API keys                      |
| `pb.CA`     | gRPC-Web                                    | issuers, ceremonies and the approval policy, key providers, roots, profiles and their catalog, certificates, revocation, CRLs; every call is forwarded by the `wfe` to the signing plane with the org of the token |
| `pb.CIS`    | gRPC-Web                                    | public lookups by IKID, serial, SKID or SHA-256 and organization roots   |
| `pb.Status` | gRPC-Web (`Status.Version`, open to guests) | server version in the footer and the About dialog                 |

The customer CLI `trustyca` and the console use the same tenant APIs.
`trustyca auth org` selects the organization. A project operation takes
`--project`. The console never accepts an operator's `--org` override.
`trustycactl` uses `privpb.Admin` on the WFE or a separate admin listener.
Its cross-organization lists and support actions require operator access.
`privpb.Backend` runs on the private listener for service identities.

Facts of the server that shape the design:

- porto's `gserver` serves gRPC-Web natively on the HTTPS listener: a request
  with `Content-Type: application/grpc-web+proto` is upgraded to gRPC in
  process, and its `Origin` is checked against `cors.allowed_origins`. No
  Envoy or grpcwebproxy is needed. The dev configuration allows the Angular
  dev server (`http://localhost:4200`, and `https://app.local.trustyca.io:4200`
  for the cookie session), the headers the transport and the
  console send (`X-Grpc-Web`, `Grpc-Timeout`, `X-User-Agent`,
  `X-CSRF-Token`, `X-Device-ID`, `X-Correlation-ID`) and exposes the gRPC
  trailers (`Grpc-Status`, `Grpc-Message`) and `X-Correlation-ID`; deployed
  origins are added per environment.
- `pb.CA` is served on the `wfe` (`services: ca`, `/pb.CA` under
  `authz.allow_any_role`) and every method requires its `allowed_roles` and
  `ca:*`/`certs:*` scopes through `authctx.CheckAccess`. The `wfe` `ca`
  service is a proxy: it holds no issuer key, no issuer registry and reads
  no CA table. It copies every request into its `privpb.Backend`
  counterpart, sets `OrgID` to the org of the caller's token, and calls the
  `backend` listener with the caller's context, where the caller is
  authorized again and the method runs as that user (backend design §2.1).
  The console sees one API; what it has to handle is in section 2.1 below.
- No tenant request carries `OrgID`: `pb.Orgs` and `pb.CA` take the org
  from the token. The two exceptions name an org on purpose: `Auth.SelectOrg`
  switches to it, and `CIS.GetRoots` looks up the public anchors of an org
  (empty selects the caller's organization). `ProjectID` is optional everywhere and
  selects project scope.
- Authorization is role-based with a hierarchy (Owner > Admin > Security,
  Support, Billing > User > Viewer; `APIKey` is a machine role). The server
  resolves roles from the grants in the database; the console never decides
  access itself, it only hides or disables what `Auth.GetCallerScope` reports
  as not allowed.
- Lists page with `Limit`, 500 by default and at most, and `Cursor` (empty or
  "initial", then the returned cursor) and answer `NextPage{Cursor}`, absent on
  the last page. A cursor is a transient token. There is no total count and no
  offset.
- Timestamps are RFC 3339 strings; IDs are strings; enums are `*_Enum`
  numbers with display names generated into `rpc/enums.ts`.

### 2.1 What the signing plane split means for the console

| Behaviour of the server                                                                                   | Console response                                                                                              |
| --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Every `pb.CA` method fails with `UNAVAILABLE` ("CA is not available", "CA is not configured") when the `wfe` cannot reach a backend; the next call tries again | the CA pages (issuers, roots, profiles, certificates, revocation, the dashboard tiles) show a "CA service unavailable" state with Retry instead of a generic error; sign-in, the organization pages and the CIS lookup keep working |
| Every CA call crosses to the backend; the key operations (`RegisterIssuer`, `ImportIssuer`, `ActivateIssuer`, `UpdateIssuer`, `DeleteIssuer`, `SignIssuerCertificate`, `CreateCeremony`, which rehearses its operation, `ExecuteCeremony`, `SignCertificate`, `PublishCrls`) add the crypto provider, and a KMS key generation can take seconds | the key operations carry a longer `grpc-timeout` and a progress state on the button; the reads keep the default deadline |
| A `FailedPrecondition` from the backend comes back as HTTP 409 `conflict` (a label in use, an inactive org or issuer, a parent that signs no CA) | shown as a conflict notice with the server text next to the form, not as a failure of the console |
| The issuer registry of a remote backend sees a profile replaced through the `wfe` after `ca.issuer_cache_ttl` (ROADMAP RM-007) | the profile editor says that signing with a changed profile may take up to the TTL to apply on a multi-pod deployment |
| `pb.CA` requests carry no `OrgID` (field 1 is reserved; commit `0c02438`): the `wfe` sets the org of the token on the forwarded copy | the console never sends tenancy to the CA; `CaService` fills `ProjectID` from the project selection when a page passes none |
| The `wfe` registers no JSON route for `pb.CA` (an open follow-up of the backend plan "for the Web UI") | not needed: the console speaks gRPC-Web, which porto upgrades to gRPC on the same path and authorizes with the same rules; a JSON route would serve `curl` and REST clients only |

## 3. Architecture

```
┌───────────────────────────────── Angular 22 application ─────────────────────────────────┐
│  features/            pages: login, auth callback, dashboard, issuers, roots, profiles,   │
│                       certificates, revocation, organization, account, settings           │
│  layout/              console shell: sidenav, toolbar, org and project switcher, profile  │
│  shared/              Material based building blocks: data table, status chips, PEM       │
│                       viewer, key-value list, confirm dialog, enum pipes, empty states    │
│  core/                Angular boundary: DI tokens and providers, AuthStore and            │
│                       TenantStore (signals), guards, error mapping, runtime config        │
├──────────────────────────────── framework-free TypeScript ───────────────────────────────┤
│  services/AppUser     user state: token, profile, selected org, preferences, persistence  │
│  services/AppPlatform platform facts: window, host, device id, network, embedding         │
│  services/storage     memory, session and local storage with a per-host prefix            │
│  services/trustyca/   rpc/: AuthService, OrgsService, CaService, CisService, StatusService│
│                       protogen/: generated messages and clients (never edited by hand)    │
│  models/, types/      Token, UserInfo and the I* interfaces the layers share              │
│  libts/               logging, json, strings, objects, datetime, storage primitives       │
├──────────────────────────────────── transport ───────────────────────────────────────────┤
│  @protobuf-ts GrpcWebFetchTransport (binary, device and auth interceptors)               │
│  fetch for the two calls of a cookie session: POST /v1/auth/org, DELETE RevokeToken       │
└──────────────────────────────────────────────────────────────────────────────────────────┘
```

Two rules keep the layers honest:

1. Everything under `src/services`, `src/models`, `src/types` and `src/libts`
   is plain TypeScript with no Angular import. It is the part shared with a
   future mobile shell and it is unit tested with Vitest alone. This is the
   same split `secdi-ui` has, and the folders were copied from it.
2. Pages never import generated clients. They inject the `I*Service`
   interfaces (or the stores built on them) through DI tokens, so a page test
   gets a fake service and the generated code is only exercised in the service
   tests.

### 3.1 Dependency injection

`core/api/providers.ts` exports `provideTrustyApi()` which builds, once per
application:

| Token             | Value                                                               |
| ----------------- | ------------------------------------------------------------------- |
| `RUNTIME_CONFIG`  | `{ apiUrl, loginResponseType, appVersion }` (section 12.3)          |
| `APP_PLATFORM`    | `AppPlatformService` over `PlatformInfo(window)`                    |
| `STORAGE`         | `StorageService(platform, apiHost + '_')`                           |
| `APP_USER`        | `AppUser(storage, document)`                                        |
| `RPC_TRANSPORT`   | `GrpcWebFetchTransport` with the device and auth interceptors       |
| `AUTH_SERVICE`, `ORGS_SERVICE`, `STATUS_SERVICE` | the services of the session         |

`provideCaApi()` adds `CA_SERVICE` and `CIS_SERVICE` on the lazy routes of
the CA pages (`features/ca/ca.routes.ts`), so the CA messages (about 125 kB)
load with the first CA page and not with the login; a service an injector
above already provides (the fakes of a spec) is reused.

`AuthStore` and `TenantStore` are `providedIn: 'root'` Angular services that
turn `AppUser.subscribe` and the discovery calls into signals, so templates
and guards read `auth.profile()`, `auth.isAuthenticated()`, `auth.can(…)`,
`tenantStore.projectId()` without subscriptions.

## 4. Authentication and session

### 4.1 The server's flow

The server implements the same OAuth front door as `secdi`:

| Step | Call | Notes |
| ---- | ---- | ----- |
| providers | `Auth.GetProviders{Email?}` → `{AuthURL, ProviderNames}` | with an email the server answers the one provider of its domain, or refuses an address that is neither in an allowed domain nor invited; without, every configured provider (`local`, `github` in dev) |
| authorize | browser navigates to `<apiUrl>/v1/auth/authorize?client_id=trustyca&provider=<name>&redirect_uri=<origin>/auth/authenticated&response_type=code&response_mode=query&scope=openid email profile&code_challenge=<S256>&code_challenge_method=S256&device_id=<id>&idpuser.email=<email>&login_hint=<email>&remember_me=<bool>&nonce=<random>` | built on the API URL of the console, not `AuthURL`: the callback that sets the cookies of a cookie session runs on the host of this request, and `auth.auth_url` stays on localhost for the CLI. `idpuser.email` binds the login to an address (the email flow, and the `local` provider, which signs `local+user1@x` in as `user1@x`); `redirect_uri` host must be in `auth.allowed_redirect_domains` (`localhost`, `app.local.trustyca.io`, `app.dev.trustyca.io`) |
| callback | the IdP returns to `/v1/auth/callback`; the server accepts valid pending invitations and selects the first accessible organization | Without grants, an unrestricted login returns a session without org claims. With `auth.require_invitations`, a missing grant after acceptance denies login, subject to the configured operator exception for that login method. |
| landing | the server redirects to `redirect_uri` with the result | `code`: `?code=<otc>&expires_in=30`; `cookie`: `?cookie_set=true&csrf=<csrf cookie name>&expires_in=…` and sets the cookies; `token`: `?token=<jwt>` (CLI only, never for the SPA); failure after the state decoded: `?error=<RFC 6749 code>&error_description=…` |
| exchange | `Auth.ExchangeCode{Code, Verifier}` → `Token{AccessToken, ExpiresIn}` | the one-time code lives 30 s and is bound to the PKCE verifier |
| profile | `Auth.GetUserToken` with `Authorization: Bearer` (or the cookie and `x-csrf-token`) → `UserTokenResponse{Token, UserInfo}` | `OrgID`, `OrgRole`, `OrgRoleSource` describe the selected org; `UserInfo.Orgs` is empty here (only `SelectOrg` fills it), so the console lists the orgs with `Orgs.GetUserOrgs`; `Token.Provider` names the IdP; `Token.AccessToken` is empty in cookie mode |
| switch org | bearer: `Auth.SelectOrg{OrgID, RememberMe}` → `UserTokenResponse`; cookie: `POST /v1/auth/org` with the same JSON, which re-sets both cookies | the only tenant request that carries `OrgID`; returns a new token with the same expiry |
| sign out | bearer: `Auth.RevokeToken`; cookie: `DELETE /pb.Auth/RevokeToken`, which removes both cookies whatever the outcome and revokes the token | a revoked token is refused at once by the process that revoked it, by the others within 5 minutes; `/v1/auth/removecookie` is not needed |

### 4.2 Two session modes

The console supports both modes of `secdi-ui`, selected by the runtime
configuration `loginResponseType`:

- **`code` (default): bearer token.** PKCE code exchange, token kept by
  `AppUser` in `sessionStorage`, or in `localStorage` when the user ticks
  "Remember me". Every gRPC-Web call carries `authorization: Bearer <token>`
  through the interceptor. Works from any origin the server lists under
  `allowed_redirect_domains` and `cors.allowed_origins`, including
  `http://localhost:4200`. `SelectOrg` simply replaces the stored token.
- **`cookie`: HttpOnly session cookie.** The server sets
  `trustyca_access_token` (HttpOnly) and `trustyca_csrf_token`
  (readable) on `identity_map.cookies.domain` (`.local.trustyca.io` in dev),
  `SameSite=None; Secure`. The console stores only the CSRF cookie *name*
  from the `csrf` query parameter, reads the cookie on every call and sends
  `x-csrf-token` (without it the server ignores the cookie and the caller
  is a guest); the transport uses `credentials: 'include'`. This mode needs
  the console and the API on hosts under that cookie domain, over https:
  `npm run start:cookie` serves the console on
  `https://app.local.trustyca.io:4200` against
  `https://api.local.trustyca.io:8880` (both in `/etc/hosts`; the server
  certificate names `api.local.trustyca.io`). The org switch and the
  sign-out are the REST calls of section 4.1 (BE-2, done).

`AppUser.isAuthenticated` is the single source of truth: a bearer token
with a non-empty `AccessToken`, or a `cookie` token, both unexpired. A
bearer session never sends cookies (`credentials: 'same-origin'`).

### 4.3 Client flow and routes

```
/login ──(GetProviders, store PKCE verifier and after-auth route)──▶ AuthURL (server) ──▶ IdP
                                                                                            │
/auth/authenticated?code=… ◀────────────────────────────────────────────────────────────────┘
   │ dedupe the code (memory storage), clean the address bar
   │ ExchangeCode ──▶ GetUserToken ──▶ AppUser.setToken(token, profile)
   │
   ├─ profile.OrgID set         ──▶ GetCallerScope and GetOrg, then the after-auth route or /dashboard
   │                                (no org role and no project role: /auth/norole)
   ├─ no OrgID ──▶ GetUserOrgs
   │               ├─ memberships ──▶ /auth/select-org
   │               ├─ lookup failed ▶ /auth/select-org with Retry
   │               └─ empty ────────▶ /auth/noorg → /auth/first-project → /issuers/setup
   └─ OAuth, exchange or initial session failure ──▶ /login with error and description
```

| Route                 | Guard         | Purpose                                                              |
| --------------------- | ------------- | -------------------------------------------------------------------- |
| `/login`              | `loginGuard`  | provider buttons (from `ProviderNames`), email for enterprise domains, remember me, error banner from `?error`; a signed-in user goes to the requested page |
| `/auth/authenticated` | none          | landing for `code`, `cookie_set` and `error`; exchange and profile load; never renders the token |
| `/auth/select-org` | authenticated | `GetUserOrgs` with roles, retry, select or create another organization |
| `/auth/noorg` | `authGuard`, `noOrgGuard` | confirmed empty membership list, create an organization, check again or sign out |
| `/auth/first-project` | `authGuard`, `firstProjectGuard` | resume the new Owner's project step after loading caller scope and checking `RegisterProject` |
| `/auth/norole`        | authenticated | org selected but every method denied (an `APIKey`-only or disabled role); sign out |
| everything else       | `authGuard` then `orgGuard` | the console shell                                     |

`authGuard` replaces today's `previewGuard`: unauthenticated users go to
`/login?returnUrl=…` and the return URL is stored as the after-auth route
(same origin, not `/login`, as the scaffold already validates). `orgGuard`
sends an authenticated user without `OrgID` to `/auth/select-org` or
`/auth/noorg`, and a user whose caller scope has no org role and no project
role to `/auth/norole` on every console navigation, not only after the
sign-in (the scope loads once per org; when it cannot load, the page opens
and shows its own failures).

### 4.4 Expiry and sign-out

- `AppUser` knows `ExpiresAt`; `AuthStore` schedules a timer that signs
  the user out with the expired flag (`AppUser.logout(true)`) a minute
  before. The shell shows a "session expired" bar with a sign-in link that
  returns to the page, and the login a notice; a call refused with gRPC
  `UNAUTHENTICATED` (16) on the session does the same (auth interceptor).
- Sign-out calls `RevokeToken` (REST in cookie mode so the cookies are
  cleared, gRPC otherwise), then `AppUser.logout()`, which clears the
  persisted token, the per-org data and the in-memory caches, and routes to
  `/login`.
- `PERMISSION_DENIED` (7) is not a sign-out: it is shown as "not allowed"
  and the capability is re-read, except on `GetUserToken` and `SelectOrg`,
  where it means the token is no good and the user is signed out.

## 5. Authorization in the UI

The console asks the server once per org selection: `Auth.GetCallerScope`
returns the resolved org role, the project roles, the token scopes and, for
every public method, the roles it requires and `Allowed` at org scope.
`AuthStore.can(method)` reads that map, and templates use it as
`@if (auth.can('/pb.CA/RegisterIssuer'))`. The verdict is at org scope; for a
member whose grant is only in a project, `CallerScope.ProjectRoles` tells
which project, and the shell offers only those projects in the selector.

Rules the pages follow (from the proto options):

| Area          | Read (list, get)      | Change                                                           |
| ------------- | --------------------- | ---------------------------------------------------------------- |
| Issuers, roots, profiles | Viewer     | Admin (register, import, activate, update, archive, destroy, delete profile) |
| Certificates  | Viewer                | User: issue, label and metadata; User or Security: revoke        |
| CRLs          | Viewer                | Admin or Security: publish                                       |
| Org           | Viewer                | Admin: update; Owner: delete                                     |
| Projects      | Viewer                | Admin                                                            |
| Members       | Support or Security   | Admin; Owner for the Owner role                                  |
| API keys      | Admin                 | Admin                                                            |

Hidden is not secure: the server re-checks every call, and the console
shows the server's error when a hidden action is reached by URL.

## 6. Tenancy: organization and project

- The **organization** is the token. The org switcher in the toolbar lists
  `Orgs.GetUserOrgs` (name, alias, resolved role, source) and calls
  `SelectOrg`. Switching clears every cached resource (`TenantStore.reset()`).
- The **project** is a client-side filter persisted per org in `AppUser`
  (`perOrg[orgId].projectId`, the way `secdi` keeps `cloudId`). The project
  selector offers "All projects" plus `Orgs.ListProjects`; a member with
  project grants only gets the granted projects and no "All". The selected
  `ProjectID` goes into every CA list and create request and into
  `ListAPIKeys`. Members and Audit include org-wide records by default
  for people with an organization role. They can limit either list to
  the toolbar project without changing the selection for other pages.
  Project-only readers stay within the selected project. Scope dropdowns
  group the projects under a non-selectable Projects heading.
- A scope has one text wherever it is chosen or shown
  (`TenantStore.scopeLabel`, and the `scopeName` pipe over it): an empty
  `ProjectID` is **Organization**, and a project is its name with its ID,
  `Default (123412341)`. The ID tells a project from the organization, whatever
  its name is, and from another project with a like name. A project without a
  name has its alias, and one that the project list does not hold has the ID
  alone. The toolbar, the scope selectors of the forms, the scope columns, the
  dialogs, the account page and the notes of the setup guide use this text; the
  Projects tab has a name and an ID of its own.
- An issuer or profile of the organization is inherited by every project.

## 7. Navigation

The sidebar groups CA work and organization administration. The profile
menu holds personal settings and session actions.

```
Dashboard               /dashboard
Issuers                 /issuers               (also /issuers/setup, the setup guide)
Ceremonies              /ceremonies            (key operations that wait for approvals or execution)
Certificates            /certificates          (also /certificates/issue, a certificate from a request)
Profiles                /profiles              (also /profiles/catalog, the templates of the deployment)
Trust anchors           /roots
Revocation              /revocation            (CRLs per issuer, revoked certificates)
Lookup                  /lookup                (CIS: status of any certificate by serial, SKID, SHA-256)
Organization            /org                   (General, Projects, Members, API keys, Approvals, Key providers, Audit)
---
profile menu            Account, Settings, Switch organization, Sign out
```

The sidebar shows the entries in two groups, "Workspace" (the CA pages) and
"Administration" (Organization); an entry names the method it needs and is
hidden once the caller scope denies it (Ceremonies needs `ListCeremonies`;
the Organization tabs Members, API keys, Approvals, Key providers and Audit do the same
with `GetMembers`, `ListAPIKeys`, `CA.GetPolicy`, `CA.GetOrgKeyProviders` and `ListEvents`). The org switcher
is the organization block at the top of the sidebar: a menu of
`GetUserOrgs` (read when it first opens) that calls `SelectOrg` and lands
on the home of the new org; "All organizations" opens the selection page,
which also makes a new organization (section 8.9).
The toolbar shows the breadcrumb (org and section), the project selector,
the role and the profile menu. The footer shows the server build from
`Status.Version` and the console version.

## 8. Pages

Every list page has the same shape: a heading with the primary action, a
filter row, a Material table with server-side cursor paging ("Load more"
and a page size), row click to the details page, status chips, and empty,
loading and error states. Every details page has a header with identity
and status, action buttons gated by `can()`, and tabs. Every CA page shares the
unavailable state of section 2.1 through one component, and the key
operations (register, import, activate, update and delete an issuer; sign
the certificate of a CA; create and execute a ceremony; issue a certificate;
publish CRLs) get the longer deadline `CaService` sets. The operations on a
key are asked for as ceremonies (section 8.10).

### 8.1 Issuers

Every issuer belongs to the organization: there is no platform issuer
(`trustyca` `Documentation/design/authorities.md`). The key operations below
are asked for as ceremonies (section 8.10) and the page opens the ceremony.

- **List** `CA.ListIssuers{ProjectID, Status, Type, Limit, Cursor}`:
  label, ID, type, status, subject, scope, not after, CRL number; filters by
  status and type; actions: Setup guide (section 8.9), Register, Import. An
  upstream CA (below) is listed with the status `External`. The empty list
  leads to the setup guide.
  Active and Pending rows flag the fields in `Issuer.UnlistedURLs`.
  The Configuration tab shows their saved AIA, OCSP and CRL values.
  The list marks the Active and Pending rows of pages with
  `IssuersResponse.URLsUnchecked` and retains the warning until the list
  reloads.
- **Details** `CA.GetIssuer{ID}` with tabs. The state of the page lives as
  long as the route configuration, so an issuer that is opened again is read
  again: a ceremony executed on another page may have changed it.
  - Overview: subject, issuer, type, status, SKID, IKID, serial, SHA-256,
    validity, key provider and its `KeyProviderID` for an organization provider,
    parent (link), scope, timestamps.
  - Chain: PEM viewer for `Certificate`, `Intermediates`, `Root` with copy
    and download (`.pem`, `.crt`). While Pending: the request packet for the
    tier that signs, which is `Csr` and `CsrSha256`, the SHA-256 of the DER of
    the request in groups of four, and the three ways it is signed (an
    organization here, another project or instance with `trustyca ca issuer sign`,
    an offline CA with `xpkitui`).
  - Profiles: the profiles bound by their issuer label
    (`ListProfiles{IssuerLabel}`; an `Issuer` has no profiles of its own) and `Config.AllowedProfiles` resolved with `ListProfiles{Labels}`,
    linking to the profile pages; an allowed label that no profile answers is
    pointed out, since signing with it fails.
  - Revocation: the CRL the deployment serves for the key of the issuer
    (`CA.GetCRL{IKID: SKID}`; NOT_FOUND is "none yet") and the certificates
    of the issuer that were revoked, with the rules and the table of the
    Revocation page (section 8.5). What the tab offers follows where the
    CRL comes from (`crlSource` of `revocation.model.ts`), and the two
    kinds of CRL are never mixed:

    | The issuer | The CRL | Offered |
    | ---------- | ------- | ------- |
    | Active or Archived, with cRLSign | The one it signs here: its state against its schedule, number, signer, this and next update, the renewal window, the PEM with copy and download | "Publish CRL" (`PublishCrls{ProjectID: the issuer's, IKID, Force: true}`, Admin or Security), unless its certificate has ended |
    | External (upstream CA), with cRLSign | The one its tier signed, as imported: the same facts, and the state against the window of the row (`Config.CrlRenewal`, 30 days when the row is made), which asks for the next CRL of that tier | "Import CRL" in the heading of the page. Never Publish: the server refuses it |
    | Destroyed, with cRLSign | The last one it signed, without a state: none follows | Nothing |
    | Any status, without cRLSign (`Issuer.CrlSign` false: a CA made from the STIR/SHAKEN templates) | None, and none is asked of the server: the tab says that another party signs the CRL its certificates name | Nothing |
    | Pending | None: no certificate yet | The tab is not shown |

    After a publish or an import the issuer is read again and the CRL
    with it, whatever the answer; the CRL in place stays on the page
    meanwhile. The revoked certificates are
    `ListRevokedCertificates{ProjectID: '', IKID: SKID}`: the certificates
    an issuer signs are records of the project each was issued in, so the
    list names no project and does not follow the toolbar; it has no
    issuer column. It is left out for an upstream CA, whose certificates
    are records of its own tier, and for a caller who may not list them.
  - Configuration: `IssuerConfig` form (AIA, OCSP and CRL URL templates with
    `:ISSUER_ID` or `${ISSUER_ID}`, CRL expiry and renewal, OCSP expiry, delegated OCSP
    profile, required with an OCSP URL since the issuer key signs no OCSP
    response, allowed profiles), saved with
    `UpdateIssuer{Config}`. The URL fields follow the public addresses of
    the server (below); an address the issuer has stays until the person
    changes it. An empty URL reads "None: the certificates carry no
    address", since the server applies no default in its place.
  - Actions, each for the status that allows it:

    | Action | Status | Call |
    | ------ | ------ | ---- |
    | Renew | Active | Open `/issuers/:id/renew` to generate a key or import a replacement with the same label, scope and type |
    | Activate | Pending | A dialog takes the signed certificate, the intermediates and the root, shows the SHA-256 of the certificate and compares it with the one the signing tier showed when the person enters it (a different certificate is not sent); then `CreateCeremony{IssuerActivation}` |
    | Delete | Pending | `DeleteIssuer`: the server destroys the Pending key and frees the Pending slot for a new request |
    | Sign CA request | Active | The page `/issuers/:id/sign` (section 8.9); then `CreateCeremony{IssuerCertificate}` |
    | Archive | Active | `UpdateIssuer{Status: Archived}`, directly: CRL and OCSP keep being served and no key is touched |
    | Destroy | Archived | `CreateCeremony{IssuerDestruction}` after a confirmation that says nothing is destroyed yet; the label is typed when the ceremony is executed. **Leave the key in** the provider, a checkbox that is off, sets `LeaveKey` |
    | Import CRL, Remove | External | `ImportCrl`, `DeleteIssuer` (upstream CAs, below) |

    `LeaveKey` destroys the issuer without asking its key provider to remove
    the key: for a key that was removed there, or a provider that refuses for
    good or is gone. The dialog says that a key that is left can still sign.
    It is not offered for a software key (`KeyProvider` `inmem` without a
    `KeyProviderID`), where the server refuses it. When the execution of a
    destruction fails because the provider refuses, cancel the ceremony and
    ask again with the key left.

    Activate, Sign CA request and Destroy need `CreateCeremony` and the method
    of the operation in the caller scope. Archive, Destroy, Delete and Remove
    run one at a time: while a request of the page is in flight a progress
    bar shows and their buttons wait.
- **Renew** uses the registration and import forms. The form keeps the scope,
  label and type fixed. An unchanged configuration omits `Config` so the server
  copies the current settings, including allowed profiles, into the request.
  Editing any setting sends the complete configuration. The Key step starts
  in the key provider of the current issuer while the server still offers it:
  the same name with the same provider ID. A URI import starts in the
  organization provider of the current issuer, and refuses one that is no
  longer offered until another is chosen. If the server restricts an address
  after the Configuration step, the request returns to that step and shows
  the error. The server checks the new key, public addresses and delegated
  responder before replacement.
  - The forms start from what the issuer reports. `Issuer.KeySpec` sets the
    algorithm and size of the Key step. With `KeySpecUnsupported`, or a key
    this console does not know, the step names the current key and keeps the
    default. `Issuer.CAProfile` sets the CA profile of the Signing step
    while the profile is still eligible for the signer. Overview shows both.
  - `Issuer.UninheritedURLs` names the addresses the server does not copy:
    an AIA or CRL address without `:ISSUER_ID`, and an OCSP address with the
    key identifier of the issuer. The Renew page lists them with the reason
    before either form opens. Each such field takes the template the server
    offers first (`GetServerMetadata`). Without an offer the field keeps the
    old address and refuses it until the person enters another or clears it.
    The server takes such an address when the request names it, so the
    notice has a choice to keep these addresses: it puts them back and the
    form accepts them. The list of a deployment has no exception for the
    address of the issuer a renewal replaces, so the choice covers only the
    addresses the list still allows. The notice says which ones must change,
    and offers no choice when none can be kept. The notice and both forms
    read one answer of `GetServerMetadata`. A change of the choice on
    Review collects the values again, so the review shows what the request
    sends. The request then always sends `Config`: the server would refuse
    to inherit.
  - Registration with a local signer and import send `ReplaceID`. For external
    signing, registration first creates a Pending key without `ReplaceID`.
    Activation resolves the label in the Pending issuer's scope and asks for
    confirmation before sending both the Pending ID and the Active `ReplaceID`.
  - The key ceremony of a Pending issuer replaces nothing. Its preview
    names the issuer that was Active under the label when the ceremony was
    created (`ActiveID`, `ActiveSha256`). The page labels both as of the
    request, never as current, links to the issuer and says that the
    activation names the issuer it replaces. The state of that issuer
    blocks no approval.
  - The ceremony links to the replaced issuer and shows `ReplaceSha256`.
    A stale target blocks approval and execution. The page reads the target
    again before it opens the approval and after the execution is confirmed.
    The server checks once more when the ceremony runs. Execution archives the
    prior issuer. Destroying its key requires a separate ceremony.
  - Profiles still bind by label. Within a scope the Active issuer takes
    precedence over Pending and historical issuers. Certificate and revocation
    filters identify each signing key by SKID and certificate links use IKID.
- **Register** (`CreateCeremony{IssuerKey}` with the `RegisterIssuer` request), a
  stepper: scope and label; type (Root, Intermediate, Issuing, Shaken, Shaken
  delegated); subject (`X509Subject` fields, SAN); key (`KeySpec` ECDSA P-256
  default and P-384, RSA 2048 to 4096, ML-DSA 44, 65 and 87; the key provider
  from `GetKeyProviders{ProjectID, Type}` (Admin, `ca:read`), which lists eligible
  organization providers first, followed by deployment providers. The picker
  marks organization entries by their `ID` and sends the selected name in
  `KeyProvider`. An empty name uses the server default); signing
  (self-signed for Root; a parent issuer from the Active issuers of the scope
  with the CA profile label; or "in another tier": the issuer gets its key and
  waits, Pending, for the certificate of a request); configuration
  (`IssuerConfig` defaults from the parent); review, with a note for the
  approvers. The links `?type=` and `?signing=` of the setup guide choose the
  type and the signing. The page ends on the ceremony, whose preview is the
  certificate the server would sign.
  Signing lists active CA profiles after resolving project overrides. A root
  uses its own scope. A parent uses its own scope and accepts a matching
  issuer label or an explicitly allowed wildcard profile. Administrators
  can add, edit or copy a template in a dialog and keep their draft.
  Configuration lists active wildcard profiles in the new issuer's scope
  for multiple selection. It retains previously configured labels even when
  unavailable.
- **Public addresses** (`GetServerMetadata`, BE-15): the Register stepper,
  the Import form and the Configuration tab ask the server once for
  `IssuerURLs` and show each of `AiaURL`, `OcspURL` and `CrlURL` by what the
  operator configured for it. The addresses are that answer and nothing
  else: never infer one from the console host or the API origin, which an
  administrative host or an offline tier would get wrong, and never
  overwrite a value the operator entered or inherited.

  | The server | The field | A new issuer (Register, Import) |
  | ---------- | --------- | ------------------------------- |
  | lists `Allowed` templates (`Restricted`) | A choice: none, the listed templates with the default marked, and the address in place when the list does not hold it | Starts from `Default`, when there is one. An address outside the list is refused before the request is sent (`urlNotAllowed`) |
  | names a `Default` only (`Suggested`) | A text; the default is one click away ("Use it"), and a template on another host than the default is pointed out | Starts from `Default`; any other address is accepted |
  | says nothing (`Unconfigured`), or is older than the call (`UNIMPLEMENTED`) | A text, as before | Starts empty |

  Only an address nobody entered is filled: in Register the configuration
  is the parent's while the form is untouched, and the default fills what
  the parent has not; "Copy from" copies the parent as it is. An address
  the person emptied stays empty. A default OCSP URL asks for the delegated
  responder profile at once, as a typed one does; a deployment without a
  responder leaves `ocsp` unconfigured. The Configuration tab fills
  nothing: the address of the issuer is shown, and under a list it may stay
  (the server lets an update keep it) but cannot be chosen again once
  changed. The two spellings of the placeholder are one template. `Restricted`
  stands whatever its list: without a template in it the field offers
  "none" only and refuses any address, except the one the issuer has. A
  list restricts under any other mode too, as the check of the server does,
  which is also what a mode this console does not know falls back on. A
  lookup that
  fails otherwise is shown with a retry while the fields stay usable: the
  server checks what is sent.
- **Import** (`ImportIssuer`): label, type, certificate, intermediates and
  root PEM paste or file drop, configuration, and the key. A key by the URI of
  a provider (made with `xpkitui` or `hsm-tool`) is imported in a ceremony
  (`CreateCeremony{IssuerImport}`). The provider must admit the organization and
  type. The URI picker uses `GetKeyProviders{ProjectID, Type}`. An organization
  provider is selected by ID and sent by name in `ImportIssuerRequest.KeyProvider`.
  A deployment URI leaves that field empty. A provider key label starts with `trustyca/{org_id}/{project_id}/`
  (project `0` for org-wide). The URI is stored as the key of the
  issuer and read by the approvers, so one with a PIN (`pin-value`,
  `pin-source`) is not sent, and the server refuses it. A key in PEM is for
  development: it is
  never put in a ceremony, so it is sent once with `ImportIssuer`, never stored
  client-side, and the server takes it only while the policy asks for one
  approval.
- **Upstream CAs.** A CA above an issuer of the organization whose key is in
  another tier has a row of its own with the status `External`, added by the
  server on activation or import for verified ancestors missing from the
  organization whose keys are absent from the deployment (`authorities.md`
  section 9). An ancestor in another project on this deployment need not
  produce an External row. The prefix `upstream-` is reserved.
  The External issuer page has the Overview, Chain and Revocation tabs, without
  Profiles and Configuration since it signs nothing here, a note that says
  what it is, and on its Revocation tab the CRL its tier signed, as the
  organization serves it (`GetCRL{IKID: SKID}`; none imported yet is said
  in words). "Import CRL" (`ImportCrl{Crl}`, `Admin` or `Security`) takes a PEM
  text or a file in PEM or DER, which the console wraps in a `X509 CRL` block;
  the server finds the CA by the key identifier and refuses a CRL that is not
  newer; a CRL of another upstream CA than the one of the page is imported for
  that CA, and the page says so. "Remove" (`DeleteIssuer`) is refused by the
  server while an issuer of the organization is under the CA.

### 8.2 Trust anchors

`CA.ListRoots{Limit, Cursor}` lists the organization's anchors with
subject, SKID, SHA-256, trust, validity,
PEM download. `RegisterRoot{Pem, Trust}` for an external anchor.

### 8.3 Profiles

- **List** `CA.ListProfiles{ProjectID, IssuerLabel, Limit, Cursor}`: label and
  description, issuer label (`*` shown as "any allowed issuer"), expiry, usages,
  scope, status. The project selection is the scope filter, as on the other CA
  lists: the server has no filter for the org-wide rows alone, and a selected
  project lists its own rows, not the org-wide ones it inherits. The issuer
  filter reads the issuer list on first open, as on Certificates.
- **Catalog** (`/profiles/catalog`, `GetProfileTemplates`): the templates of the
  deployment (`ca.profile_catalog`), each with what it is for (a CA with its
  path length, or an end entity), its validity, its usages, and the profiles of
  the organization that were copied from it (`CertProfile.Template`). A template
  signs nothing. "Copy to the organization" (`RegisterProfile{ProjectID,
  Template, Profile}`) asks for the scope, the label (the name of the template
  by default), the issuer label, which a template without one requires, and
  optionally another description and validity; only what differs from the
  template is sent, since an empty field keeps the value of the template.
  `RegisterProfile` replaces the profile that has the label in the scope, so
  the dialog looks for one first (as the editor does) and asks before the copy
  replaces it; a failed lookup registers nothing. The copy belongs to the
  organization: it is edited as any profile, and a later change of the catalog
  does not reach it. A deployment without a catalog says
  so and offers the editor.
- **Details** (`/profiles/:id`, `GetProfile{ID}`): the definition with the
  template it was copied from, the extensions
  and policies as JSON, and the issuers that use the profile, linked: bound by
  its issuer label, allowed by `Config.AllowedProfiles` for a profile of any
  issuer, or naming it as `Config.DelegatedOcspProfile`, the rules of the signing
  plane (`internal/ca/registry.go`).
- **Edit and create** (`/profiles/:id/edit`, `/profiles/register`): `CertProfile`
  is the YAML profile shape of the CA configuration. The editor is a form for the
  common fields (scope, label, issuer label with the labels of the scope
  suggested, description, expiry, shortest validity and backdate, usages, CA constraint, allowed
  names, DNS, email and URI patterns, allowed key algorithms, allowed CSR
  extensions and fields, OCSP no-check, allowed and denied roles) and a JSON
  editor for extensions and policies, with client-side validation of durations,
  OIDs and the JSON, and of what the server compares (the expiry is a minute or
  more over the backdate, and the shortest validity not over the expiry); the patterns are Go regular expressions, which only the
  server can judge. `RegisterProfile` creates or replaces by the label in the
  scope, so an edit keeps both fixed, keeps the status of the row, and a new
  profile whose label exists in the same scope (`GetProfile{ProjectID, Label}`
  also answers from the org above the project, so the scope of the answer is
  compared) asks before replacing it. The save confirmation notes that a remote
  signing backend picks the change up within `ca.issuer_cache_ttl` (section 2.1).
- **Duplicate** (`/profiles/register?from=<id>`) fills a new profile from an
  existing one, with an empty label. **Import** fills a new one from a YAML or
  JSON file of the `etc/dev/profiles` shape, labelled after the file like
  `trustyca ca profile register`, with a key the shape does not have refused
  rather than dropped; the form then shows what the file left out (a shipped
  template names no issuer) and nothing is sent until the user registers it.
- **Delete** (`DeleteProfile{ID, ProjectID}`) with a confirm dialog that names the
  issuers that have the profile as their delegated OCSP responder, each with its
  ID. The server refuses the deletion while one of them depends on it, and the
  page shows its answer; a profile of a project may go when the one of the
  organization with the label takes its place.
- **Responders**: the editor names the issuers that have the profile of the form
  as their delegated OCSP responder (`respondsFor`: an issuer resolves the label
  in its own scope, so the profile of a project takes the place of the one of
  the organization, and a Destroyed or External issuer signs nothing). It names
  them without links, which would leave the draft or open a tab without the
  session, and says when it could not check them, with a retry. The server refuses a definition that would leave one of them
  without a responder. The form keeps the draft and shows the refusal.

### 8.4 Certificates

- **List** `CA.ListCertificates{ProjectID, IKID, Profile, Status,
  ExpiringBefore, Limit, Cursor}`, newest first: label or subject, issuer
  (label resolved by IKID: `ListIssuers{IKIDs}` for the IKIDs of the page
  that the cache does not hold, BE-6), profile, serial, status,
  not after with an "expires in" hint, project. Filters: issuer, profile,
  status, expiring within 7, 30, 90 days. Action: Issue certificate.
  - The project of the toolbar is `ProjectID`. The issuer filter sends the
    SKID of the issuer as `IKID` and offers the issuers of the scope that
    can have signed: not a Pending one, not an upstream CA; an Archived or
    Destroyed one is marked. The profile filter offers the labels of the
    profiles of the scope. Opening each filter starts its own request. The
    issuer filter follows all cursors. The profile filter reads 200 records
    at a time, with Load more profiles for the next cursor. Both selections
    reset when the project changes.
  - `ExpiringBefore` is now plus the window, fixed when the window is
    chosen so that the pages of one listing share it. The server compares
    `NotAfter` alone, so a window selects the status Active unless the
    person picked one; the status stays theirs to change.
  - The status is the stored one, except that an Active certificate past
    its `NotAfter` shows as Expired: the server marks it with a task some
    time later. A revoked certificate has no "expires in" hint.
  - Rows appear without waiting for the issuer and profile lookups. Each
    page batches uncached keys in `ListIssuers{ProjectID: "", IKIDs}` and
    labels in `ListProfiles{ProjectID: "", Labels}`, following the cursors.
    Missing keys are skipped for the rest of the visit. Failed lookups
    can retry on a later page. The certificate retains its issuer name and
    profile label either way.
  - A profile label links to the current definition when the caller can
    read it. The certificate's project takes precedence over the org-wide
    definition. The definition may have changed since the certificate
    was issued.
- **Details** (`/certificates/:id`) `CA.GetCertificate{ID}`: subject, issuer,
  serial, SKID, IKID,
  SHA-256, validity, profile, label, metadata (editable key-value list,
  `UpdateCertificateLabel`), locations, status with the revocation reason
  and time when revoked (`CIS.GetCertificateStatus`), PEM viewer for the
  certificate and the chain (download leaf, chain, full bundle), parsed
  extensions (SAN, key usages, basic constraints, AIA and CRL URLs) decoded
  client-side from the PEM.
  - The issuer is linked when the organization still has the issuer with
    that key (`ListIssuers{IKIDs}`). The status is the answer of the CIS;
    until it answers, and when it fails, the page shows the recorded status
    (Expired once the validity of an Active certificate ended) and offers
    to check again.
  - Label and metadata are edited in place: the label (260 bytes, empty
    removes it) and the metadata as `key=value` lines, sent as
    `UpdateCertificateLabel{ID, Label, Metadata, ProjectID}` with the
    project of the certificate. The server replaces the metadata only when
    the request carries entries, so the last entry cannot be removed here
    and the form says so. Metadata with an entry a line cannot hold (a key
    with `=`, a value over several lines) is left alone: the form then
    changes the label only.
  - "In the certificate" is read in the browser by `shared/pki/x509.ts`, a
    DER reader without a dependency: the public key with its size or
    curve, the signature algorithm, the serial in hex, the alternative
    names, the usages, the basic constraints, the OCSP, CA issuers and CRL
    addresses, the policies, and every extension by name or OID with its
    critical mark. It verifies no signature and no chain. A certificate it
    cannot read is said so; the record and the files stay.
- **Revoke**: dialog with the `ReasonCode` list (RFC 5280; `RemoveFromCRL`
  omitted, since the server refuses it), free text, confirm;
  `RevokeCertificate{ID, Reason, ReasonText, ProjectID}`.
  - Offered on the certificate page for a certificate that is not revoked,
    to who may call the method. The server revokes an expired certificate
    too, so the page offers it.
  - The dialog is the confirmation. It says what cannot be taken back: the
    status is Revoked at once, the CRL lists the certificate when its
    issuer publishes the next one, and an OCSP answer already given lasts
    until it expires.
  - `CertificateHold` is offered with a warning: the server has no call
    that releases a hold, so the certificate stays revoked.
  - The note is at most 260 bytes of UTF-8 (`MaxLenForName`), kept with
    the revocation and not published. The CIS does not answer it, so the
    page shows the note of a revocation it made itself only.
  - `ProjectID` is the project of the certificate, the scope a role
    granted in a project is authorized at.
  - A certificate revoked meanwhile is a failed precondition, kept in the
    dialog; the page asks the CIS for the status when the dialog closes.
- **Issue** (`SignCertificate`, `/certificates/issue`): resolve `Profile` and
  issuer in `ProjectID` first, then org-wide. A shadowing inactive row blocks
  fallback. Require an active end-entity profile and active signer. With `*`,
  send `IssuerLabel` and require the issuer to list the profile in
  `AllowedProfiles`. CA requests go to Sign CA request (§8.9).
  - The form: project (the toolbar's, or `?project=` of a link), profile,
    and the issuer only for a `*` profile; the only usable profile and the
    only signer are chosen for the person. A profile whose issuer is missing
    or not active, or a `*` profile no active issuer allows, is listed
    disabled with the reason. CA profiles and inactive profiles are not
    listed. `IssuerLabel` is sent for a `*` profile only.
  - The request: pasted, or a file in PEM or DER; a DER file becomes a
    `CERTIFICATE REQUEST` block and `RequestFormat` is always PEM. The page
    shows its SHA-256.
  - Optional: SAN (when given, they replace the names of the request),
    subject fields (a filled field replaces the one of the request), "Valid
    until" (end of that day in UTC, checked against now − backdate + the
    profile `Expiry`, and `MinExpiry` for the first day; a duration the console cannot read is left to the
    server), label (260 bytes) and metadata as `key=value` lines.
  - A refusal stays with the form (`app-request-error`), which keeps its
    values. The result replaces the form: subject, issuer, serial, validity,
    SHA-256, PEM viewers for the certificate and the chain, one file with
    both, and "Issue another" with the same project, profile and issuer.
  - Without `/pb.CA/SignCertificate` the page loads nothing and says so, and
    the Certificates page does not link to it.
  Writing the private key for the user is out of scope: the console signs
  requests, it does not generate keys.

### 8.5 Revocation

- **CRLs**: one row per Active or Archived issuer with the current CRL
  (`GetCRL`): number, this update, next update, "due" when inside the
  issuer's renewal window, download; "Publish" per issuer and "Publish due
  CRLs" for the scope (`PublishCrls{ProjectID?, Force}`).
  - **Who publishes**: an Active or Archived issuer whose certificate has
    the cRLSign key usage (`Issuer.CrlSign`). The CRL of an upstream CA is
    signed in its tier and imported on its issuer page; the certificates
    of an issuer without cRLSign name the CRL of another party. Neither
    is a row. The Revocation tab of an issuer page (section 8.1) shows
    the CRL of that one issuer, of either kind.
  - **State**, as the server counts it (`internal/ca/crl.go`): no CRL yet;
    overdue when the next update is not after now; due when it is within
    the renewal period (`Config.CrlRenewal`, 12h when it names none or
    one that is not positive); current otherwise. An issuer whose
    certificate has ended publishes none: its row says so and offers no
    publish. The time is the one the CRLs were read at.
  - **Scope**: the issuers are read once for the organization, with one
    `GetCRL` each (NOT_FOUND is "no CRL yet", any other failure fails the
    list). No selection shows every issuer the caller reads; a selected
    project shows the issuers of that project, which is what
    `PublishCrls{ProjectID}` signs, so the count of due CRLs and the
    button agree.
  - **Publish** (Admin or Security). On a row: `{ProjectID: the issuer's,
    IKID, Force: true}`, since a person who asks wants the CRL now, which
    is how a revocation reaches it before its schedule. For the scope:
    `{ProjectID: the selection, Force: false}`. One at a time; the CRLs
    are read again after every answer, because a publish of a scope that
    fails has published the others. A failure that may pass offers Retry;
    the notice does not hold the page, and a Retry chosen while another
    publish runs is sent once that one has ended
    (`shared/ca-state/row-action.ts`, which the organization tabs use too).
- **Revoked certificates**: `ListRevokedCertificates{ProjectID, IKID}`: certificate, revoked at, reason, note; links to the certificate.
  Newest revocation first, paged; the issuer filter has the issuers that
  may have signed in the scope and starts empty in another scope. The
  panel is left out for a caller who may not list them. The table is
  `app-revoked-table` (`features/revocation/revoked-table.ts`), which the
  Revocation tab of an issuer page shows too, without the issuer column.

### 8.6 Lookup (CIS)

A support view that works across tenants, since the CIS carries no tenancy:
find by ID, SKID, SHA-256, or issuer key ID and serial
(`CIS.GetCertificate`, `CIS.GetCertificateStatus`), show the issuer chain
and its AIA, CRL and OCSP URLs (`CIS.GetIssuer{IKID}`), fetch a CRL
(`CIS.GetCRL`). Results carry no org, profile, label or metadata.

- **What is typed**: the server compares a key identifier and a thumbprint
  as lowercase hexadecimal and a serial number as decimal, each as it
  stored it. The form accepts what openssl prints and people paste:
  colons, spaces, capitals and `0x` are removed from hexadecimal; a serial
  number of digits alone is decimal, and one with `0x`, a colon or a
  letter is hexadecimal. A lookup by serial number needs the key
  identifier of the issuer, since a serial number is unique under one
  issuer only. A SHA-256 is 64 digits, an ID a positive number. What is
  wrong is said at its field, and nothing is sent.
- **The address** names the lookup (`/lookup?by=serial|sha256|skid|id&q=`
  and `ikid=` with a serial number) as it was typed, so a result is linked
  and Back returns to it. The same lookup asked again asks the server
  again.
- **By subject key** the CIS answers the newest certificate of the key: a
  renewed key keeps its identifier.
- **The result**: the public view, the status now with the time and the
  reason of a revocation (the recorded status with a retry when the
  status call fails), what the console reads in the certificate (section
  8.4, verifying nothing), and the files.
- **The issuer** by the issuer key identifier of the certificate: label,
  type, status, validity, the CRL, OCSP and CA issuers addresses as the
  server expands them ("Not published" when it has none), the issuer
  certificate, the intermediates and the root. An issuer the service does
  not have (a certificate under a key it never held) is said so. The
  current CRL is fetched on request, with its number and its times.
- **The record**: the view does not say whose the certificate is. The
  page asks `CA.GetCertificate{ID}` when the caller may; an answer means
  the certificate is one of the organization that the caller reads, and
  the page links to its record. A refusal links to nothing.
- "No certificate found" is a state of its own, in the words of the
  lookup; any other failure offers a retry.

### 8.7 Organization

Tabs under `/org`:

- **General**: `Orgs.GetOrg` as the shell loaded it, name and description
  edited in place (`UpdateOrg`, Admin, the server's refusal next to the
  form); Delete (Owner, the alias typed to confirm). `DeleteOrg`
  deactivates the org, so the console then opens the org selection: the
  token still names the deleted org, and the next org selection issues a
  new one.
- **Projects**: the list of the `TenantStore` (every page of
  `ListProjects`), register (name, description, optional alias) and edit (name,
  description) in a dialog that keeps the server's refusal, delete
  (deactivate) with the alias typed to confirm; the store reloads and the
  project selector follows, and a deleted selection goes back to all
  projects. The server generates an omitted alias. Names and aliases are
  limited to 64 UTF-8 bytes. Inactive projects stay in the list and leave
  the selector.
- **Members** lists memberships and invitations with role, scope and
  invitation expiry. `GetMembers{ProjectID}` lists direct grants and
  invitations when limited to a project. The unfiltered request includes
  org-wide and project records. Adding a grant outside the project filter
  clears that filter so the new row is visible.
  `AddMember{Email, Role, ProjectID}` returns a membership or an invitation.
  Only an Owner can grant Owner. Projects exclude Owner
  and Billing. The last org Owner cannot be removed or demoted. An invitation
  is deleted only by a person who may grant its role, so an Admin has no
  delete button on the one of an Owner until it expires. An invite
  does not count towards the approval threshold until accepted at login.

  A row is changed at its own scope, the `ProjectID` of the grant, never the
  toolbar selection: a person may hold a role in the org and another in a
  project, and each is a grant of its own.

  | Action | Row | Call |
  | ------ | --- | ---- |
  | Change role | A member | A dialog with the roles the caller grants at the scope, the current one chosen; `ChangeMemberRole{UserID, Role, ProjectID}`. The refusal of the server stays in the dialog |
  | Remove | A member | A confirmation that names the role and the scope and says the other grants stay; `DeleteMember{UserID, ProjectID}` |
  | Delete invitation | An invitation | A confirmation; `DeleteInvite{Email, ProjectID}` |

  The actions follow the rules of the server (`members.model.ts`): the
  caller changes or removes a grant whose role it may grant at that scope,
  so an Admin does not reach an Owner, and Add member offers the same roles.
  The only Owner of the org has no action and says why. The grant of the
  person signed in has none either: another Admin changes it, so nobody
  locks themselves out and the caller scope of the session stays true. One
  request runs at a time, and the list is read again after each, also after
  a refusal, which often means the list had changed. `can()` is the verdict
  at org scope, so an Admin of a project only does not see the actions yet.
- **API keys**: `ListAPIKeys{ProjectID, Limit, Cursor}` for the organization
  or the project of the toolbar, newest first, a page of the size chosen in Settings at a time. A row
  shows the label and the name of the key (`sk_<org>_…`, what a client
  sends, not a secret), its scope, its scopes as chips, its state, its last
  sign-in with the count, and who created it. The state is what the sign-in
  of the server does: a key past its expiry is refused though its status
  stays Active, so it is shown as Expired. The list has no status filter:
  the server filters on the stored status, which an expiry does not change.

  Create (`CreateAPIKey{Label, ProjectID, Scopes, ExpiresAt}`) takes a
  label, the organization or one project, the scopes and an expiry. The
  scopes are the ones the server knows (`api-keys.model.ts`): `org:read`,
  `project:read`, `ca:read`, `ca:write`, `certs:read`, `certs:issue`,
  `certs:revoke`, each with what an API key may do with it, the wildcards
  `ca:*` and `certs:*`, and `*`. A wildcard also covers what the server adds
  later, and the form says so; the scopes it covers follow it, and the
  request carries the least scopes that say the same. The form starts with
  the three scopes the server gives a key without any, and requires one. The
  expiry is 30, 90 (the default of the server), 180 or 365 days from the
  request, or the end of a day.

  The answer carries the secret, this once. It goes from the form to one
  dialog, which shows the name and the secret with a copy button each and
  closes with its button only, not with Escape or a click outside. Nothing
  else holds it: the page keeps no reference, the list never has it, and
  `log.debug` redacts `Secret`. A lost secret means a new key.

  Delete (`DeleteAPIKey{ID, ProjectID}`) asks first, and says that a token
  the key already got lasts up to an hour. It runs as the member actions do
  (`row-action.ts`): one request at a time, the list read again after it,
  and Retry on a failure that may pass sends the same request again.
- **Approvals**: `CA.GetPolicy{ProjectID}` for the organization or a project,
  initially the toolbar selection. It shows the number of approvals with what it means for who asks, how long a ceremony
  waits, and whether a project has a policy of its own or inherits the one of
  the organization (the `ProjectID` of the answer). An Owner changes the number
  (1 to 20 in the form; the server takes no more than the members who can
  approve) and the expiry (1 hour to 90 days). The console asks for the change as a
  ceremony (`CreateCeremony{PolicyChange}`), which is under the policy in
  force, so one person cannot lower the number and then act alone. The tab
  loads the CA services (`provideCaApi()` on its route).
- **Key providers** at `/org/key-providers` uses the Owner permissions for
  `CA.GetOrgKeyProviders`, `RegisterKeyProvider`, `VerifyKeyProvider`,
  `UpdateKeyProvider` and `DeleteKeyProvider`. The session determines the
  organization. The project selector and ceremony policy do not apply.
  Registration takes `Name`, `Description`, `AuthorityTypes` (empty allows all),
  `Cloud`, AWS `Region` or Google Cloud `KeyRing`, and optional `Credentials`.
  Verify a Pending provider by ID after registering an AWS access key
  (`AccessKeyID`, `SecretAccessKey`) or Google JSON key (`ServiceAccountKey`).
  For an AWS role, register without credentials, install the returned
  `TrustPolicy` with its `ExternalID`, then submit `RoleARN` through Update.
  An empty policy means the deployment cannot accept roles.
  `GetServerMetadata` says what the deployment takes
  (`OrgKeyProviders`). With `Enabled` false the page offers no
  registration, verification or new credentials, which the server refuses,
  and says so; providers registered before stay listed and can be deleted.
  The form offers the entries of `Providers` by name and, for each, the
  credentials of its `Forms`, both in the order of the server, and starts on the
  first. The fields of a form are required only while it is chosen. A form the
  deployment does not take is listed as not available with the reason: an AWS
  role needs a principal that the operator configures. A cloud the server does
  not list is not offered, and with no entry at all the page says that none can be
  registered. New credentials start on the form that the provider has. Where the
  deployment takes none for the cloud of a provider, its row gives the reason in
  place of the action. `key-provider.model.ts` has these rules. A server that does not
  report the entry, or does not answer, gets the full form and refuses what it
  does not take. Refresh asks for the providers and the entry again. Update verifies
  replacement credentials before storing them. Delete asks for confirmation
  and the server refuses while any issuer using the provider is still
  Active, Pending or Archived.

  Below them the page lists the key providers of the deployment that the
  organization can use (`GetKeyProviders`, the entries without an `ID`), with
  their kind, manufacturer and authority types. A PKCS#11 token is one of these:
  the operator configures it and an organization cannot register one.

  Each row shows the manufacturer, the authority types, identity and `VerifiedAt` separately from the scheduled
  AWS `RoleCheck` and `CheckedAt`. Open and Denied block new keys, imports
  and renewals until verification or another check succeeds. Audit groups
  registration, verification, replacement, deletion and role check events
  under Key providers and links them to this tab. They belong to the
  organization, and Audit lists them unless it is limited to the selected project. A change of
  organization closes the credential form.
- **Audit** lists events from `Orgs.ListEvents` (BE-3), newest first.
  The organization view includes events from all accessible projects.
  The project filter sends the toolbar selection as `ProjectID`.
  A row has the time, the title of the event with its description, its
  type, who did it (the email, or "The service" for what a task or the
  server did by itself) and the project. Cursor paging, with the page size
  of the settings. Its rules are `features/org/events.model.ts`.

  | Filter | Sends |
  | ------ | ----- |
  | Event | `Type`: one event type, offered in groups (organization, projects, members, sign-in and API keys, issuers and roots, profiles, certificates and CRLs, ceremonies); every type of the API is in one group, which a test holds |
  | From, To | Two days in local time. `After` is the start of the first, `Before` the start of the day after the last, so both days are in: the server takes `After` inclusive and `Before` exclusive. One bound alone is sent alone. |

  A last day before the first is refused by the server, so the console
  sends nothing then and says what is wrong. The title of an event links
  to the page of what it is about: the record `ReferenceID` names when the
  console has its page (an issuer, a profile, a ceremony, a revoked
  certificate), or else the list or the tab it belongs to (Certificates
  for an issued certificate, which the event does not name; Revocation for
  a CRL; Roots; the Members, API keys, Approvals and Projects tabs). A
  sign-in and a change of the organization itself link nowhere. The record
  may be gone since: its page says so.

### 8.8 Account and settings

Account: the profile from `UserInfo` (name, email, verified, provider), the
memberships from `Orgs.GetUserMemberships`, the token expiry, "Sign out
everywhere" (revoke).

Settings: the preferences of the console, kept in the preferences of
`AppUser` (`core/preferences`). A preference has a value of the person,
which holds in every organization, and may have another one in the
organization of the session, which wins there
(`inForce(org, user, default)`). A change applies at once; choosing the
default takes the stored value away.

- **Rows per page** (25, 50 or 100; 25 by default): the `Limit` of the
  lists that page. Issuers, profiles and ceremonies start their footer
  selector at it; trust anchors and API keys load that many rows at a time.
- **Dates and times**: in words in local time (`Oct 31, 2026, 11:25 AM`, the
  default), in numbers in local time (`2026-10-31 11:25`), or in numbers in
  UTC (`2026-10-31 10:25 UTC`). `formatTime` and the `rfc3339Date` pipe write
  the format in force, which the `PreferencesStore` sets when the user
  changes. The pipe is pure, so a page that is open keeps what it wrote: the
  format shows on the pages opened next. Durations ("expires in 12 days")
  do not change.
- **Start in**, of an organization only: the project selected when a
  session starts there (a sign-in, or a switch to the organization), every
  project, or the one used last (the default). `AuthStore.completeSignIn`
  applies it; a reload of the page keeps the selection of the visit.

`AppUser` stores them per account in the storage "Remember me" selects: in
the browser when the person asked to be remembered, else in the tab until
it closes, and the page says which. Nothing goes to the server, so another
browser has its own. There is no theme to choose: the console has one.

### 8.9 Tiers, onboarding and the setup guide

The server side is `trustyca` `Documentation/design/authorities.md`. Every
issuer belongs to an organization. A hierarchy is made of tiers, and a tier is
where a key is held. This can be a project, an organization, another instance of the
service that is reachable only locally, or an offline CA run with `xpkitui`
(`../xpkitui`) or `hsm-tool`. In production the root and the L1 CA are such
tiers, and the organization of a tenant has the issuing CA. What goes between
two tiers is a file: the request of the lower tier, then the certificate, the
chain and the root back. The console has a page for each side of the exchange:

```mermaid
sequenceDiagram
  actor A as Admin of the org
  participant C as Console
  participant S as trustyca
  participant P as Parent tier
  opt Delegated OCSP responder
    C->>S: RegisterProfile with Template ocsp
  end
  A->>C: subject, key specification, provider and public URLs
  C->>S: CreateCeremony, IssuerKey
  Note over C,S: approvals, ExecuteCeremony
  S-->>C: Pending issuer, request, SHA-256
  A->>P: the request and its SHA-256
  Note over P: Compare CSR digest, review IssuerCertificate, approve and execute in parent scope
  P-->>A: certificate, chain, root, SHA-256
  A->>C: files and certificate digest in requesting scope
  C->>S: CreateCeremony, IssuerActivation
  Note over C,S: approvals, ExecuteCeremony
  A->>C: end-entity profiles from the catalog
  C->>S: RegisterProfile with Template
```

The new key signs its own CSR. Activation binds the returned certificate to that key. An organization whose CA key
exists already uses Import (section 8.1).

**File digests.** The people of two tiers compare the SHA-256 of the DER
of the request and of the certificate, in lower case hex, which the server
(`Issuer.CsrSha256`, the preview and the result of a ceremony), `trustyca`
and `xpkitui` show the same way. `shared/pki/digest.ts` computes it in the
browser with Web Crypto for a pasted PEM, takes a digest however a person
writes it (upper case, colons, groups), and shows it in groups of four. Where
a person enters the digest the other tier showed, a text with another digest
is not sent. The check in the browser is a convenience: the server compares
`RequestSha256` again, and verifies the key and the chain of an activation.

**First sign-in.** The login callback never provisions a default organization.
An OAuth denial stays on the login page with the server's description.
An invitation-only deployment needs a configured operator for initial
setup. A project grant alone provides derived Viewer access to the org
and routes the member into the console.

1. Only a successful empty `GetUserOrgs` opens the first organization form.
   `RegisterOrg{Name, Description}` makes its creator Owner. Retain the ID
   after creation, so a failed switch retries selection. After an uncertain
   registration, recheck memberships before another attempt.
2. Select the org with the session-specific call in §4.1. Load the new
   caller scope before showing the project form. A tab-scoped marker keyed
   by user ID stores the new org ID through refresh. It grants no access.
3. List projects through `TenantStore`. A failed read offers retry. Offer
   existing active projects when present, otherwise submit
   `RegisterProject{Name, Description, Alias}`. The optional alias comes
   last and defaults to server generation. Reload the list even on
   failure to recover a committed project after a lost response. Select
   the project, clear the marker and open `/issuers/setup`.
4. Returning users can create another organization from the picker and
   go directly to the guide. Use Organization → Projects to add its tiers.
   Project creation is a console onboarding choice. Org-wide authorities
   remain valid on the server.

**Setup guide.** The toolbar selects the project. All projects shows the
organization overview. Refresh and re-entry rebuild the steps from server
state, including changes made with the CLI or by another member. No guide
action approves or executes a ceremony automatically. Step links add
`return=setup` to show **Back to Setup guide** above the destination.
Organization tabs and redirects after submission keep the marker.

| Step | What the guide reads and offers |
| ---- | ------------------------------- |
| Organization and projects | Membership and the active project count. The selected project becomes the initial scope of registration and Approvals. |
| People and approvals | Effective `GetPolicy{ProjectID}` and open policy changes. Use Members to grant Security at the policy scope. Wait for the second approver to sign in before requesting two approvals. |
| Certification authority | Local active and pending issuers, open key, import, signing and activation ceremonies. Open the pending issuer's Chain tab or a ceremony with its own project in the URL. Offer root, intermediate, issuing and import paths for a new tier. |
| Profiles | Resolve issuer and profile labels in the project before org-wide fallback. Require an active binding or explicit wildcard allowance. An OCSP responder does not satisfy the end-entity step. A tier with only active roots or intermediates needs a CA profile for a subordinate. |
| First certificate | A parent tier links to Sign CA request. An issuing tier with a matching profile links to Issue certificate (§8.4) with the project, the profile and, for `*`, the issuer label, for callers who may sign. The step is decided by what the certificate records are, below, never by the count of `GetSummary{ProjectID}`. |

**What was issued.** A certificate signed for a CA below is a record of
the project that signed it, as an end-entity certificate is a record of
the project it was issued in. `GetSummary` counts both, of every status,
so its number proves no first certificate: the overview of an
organization that keeps its tiers has two records before any subscriber
has one. The guide reads the newest records of the scope
(`ListCertificates{ProjectID, Limit: 50}`, one page) and reads each
certificate itself (`recordKind` of `setup.model.ts`, with
`shared/pki/x509.ts`): a CA by its basic constraints, a delegated OCSP
responder by its extended key usage, an end-entity certificate otherwise.

| The scope | Done when | The step says |
| --------- | --------- | ------------- |
| An issuing tier, and the overview | An end-entity certificate is among the records read | Which one, with a link to it, and that the guide reads it was issued, not that it is valid: the person verifies it against the root and the intermediates |
| A parent tier (its active issuers are roots and intermediates) | The certificate of a CA is among them | Which one, and that the record says signed, not that the tier below activated its CA |

A record that is neither is named in a note: of a CA or a responder in an
issuing tier, one the console could not read, and that only the newest
were read when the list has more. A caller who reads the summary and may
not list the certificates is told the number and that the guide cannot
tell what the records are; the step stays open. Nothing in the guide says
verified: the console checks no signature and no chain (section 8.4).

Read visible issuers and profiles across pages so inherited definitions
remain available. For policy, summary, the certificate records and each
`ListCeremonies` status (`Pending`, `Approved`, `Failed`), use the selected
project or an empty `ProjectID` for the overview. Omit restricted reads.
Expired ceremonies do not count as waiting.

**Three-tier example** from the server's local walkthrough. The names below
are examples from the dev catalog and provider configuration. Load available
providers by type and scope. Copy templates before referring to them.

| Organization / project | Before registration | Operation and handoff |
| --- | --- | --- |
| offline-org / offline-root | Copy `root_ca` and bind `l1_ca` to `root`. | Self-sign Root `root` with `root_ca`. Save the root PEM. Sign the L1 CSR with `l1_ca`. |
| offline-org / offline-l1 | Bind `issuing_ca` to `l1`. | Request Intermediate `l1` with external signing. Activate the signed result here. Sign the L2 CSR with `issuing_ca`. |
| acme / l2 | Copy `ocsp` before configuring the OCSP URL. Set `DelegatedOcspProfile` and include the label in `AllowedProfiles`. | Request Issuing `l2` with external signing. Activate here. Copy `server` bound to `l2` and sign a TLS CSR. |

Use `ParentID` only for an active parent in the same project or org-wide,
with room in the chain for the subordinate path length. Sibling projects
exchange files even inside one organization. Configure public AIA and CRL
URLs before signing. Only later certificates receive changed URLs.
Compare the CSR and certificate digests separately from the ceremony digest.
Transfer the certificate, optional intermediates and self-signed root as
separate PEM values. Keep each private key in its originating tier.

**Sign a CA request** `/issuers/:id/sign`, from the page of an `Active` issuer:
the signing step of a tier that is an organization here. It takes the request
of the tier below (PEM text or file), shows its SHA-256 and compares it with
the one the requesting tier showed, and offers the CA profiles the issuer signs
with: bound to it by their issuer label, or of any issuer and allowed by its
settings. The server resolves the profile in the scope of the signing issuer,
its project and then the organization, and takes an active one, so a profile
of another project and an inactive one are not offered (one profile is taken
at once). Optional: a last day of validity (the end of that day in UTC), a label
of the certificate, a note for the approvers. It asks for
`CreateCeremony{IssuerCertificate}` in the scope of the issuer with
`RequestSha256`, where the server shows the certificate it would sign. Once
executed, the page of the ceremony has the certificate, the intermediates, the
root and the SHA-256 of the certificate to read back to the requesting tier,
each to copy and download; the files are named after the CA that was signed
(the label of the certificate, else the common name of its subject), not after
the issuer that signed. They are read again later with `ExecuteCeremony`,
which signs nothing the second time. On both pages that compare a digest, the
digest is computed inside the request, so a second submit meanwhile does
nothing, and the alert of a mismatch goes when either text changes.

What the console takes from `xpkitui`, the terminal program that runs the
ceremonies of the offline tiers, and what it does not:

| `xpkitui` | Console |
| --------- | ------- |
| A plan, which is a file, linted before the day | The form is the plan, with the checks of the stepper; the server has the last word, and rehearses the operation when the ceremony is created |
| The review of a step, then the typed word `approve` | The page of the ceremony: the preview, the digest of what is approved, the approvals of as many people as the policy says, then Execute, with the label typed for a destruction |
| The rehearsal, in memory | The preview of the ceremony (`CeremonyPreview`): the certificate the server would sign, built without a signature after every check of the signature |
| A digest of each request and certificate, compared by the people of both sessions | The same SHA-256 on both sides, as above |
| Every result is verified after its step | The server verifies the key and the chain; the page shows the result of the ceremony with its digest |
| Resume after a failure | The setup guide reads the state from the issuers and the ceremonies; a Failed ceremony is executed again |
| Evidence, sealed, with a transcript | The ceremony is the record: who asked, who approved what digest and when, who executed, the result; it is downloaded as a JSON file. It is not sealed: the sealed evidence is the one of the offline session |
| `HANDOVER.md` | Two packets: the request with its SHA-256 on the Chain tab of a Pending issuer, and the signed certificate with its chain, root and SHA-256 on the page of the signing ceremony |
| The wizard of provider configurations, the keys of a token, PINs | Deployment provider configuration stays with the operator. Owners manage cloud accounts in Organization → Key providers (§8.7) |
| Creating a root, signing with a root or an L1 key | Only for a tier that is an organization of this service; the keys of an offline tier never come online |

Decisions of the earlier design, as they were closed:

| ID | Decision | Outcome |
| -- | -------- | ------- |
| S1 | Who reads a request and a certificate in the browser | The server: the preview of the ceremony says what is in them. The handoff pages only digest the DER. The page of an issued certificate reads it for display (section 8.4), which decides nothing |
| S2 | A rehearsal of the setup | The preview of the ceremony |
| S3 | Two persons: one asks, another approves | The approval policy of the server, enforced there; the requester counts as one |
| S4 | CRLs of the offline root and L1 | `ImportCrl` for the upstream CAs of the organization (section 8.1) |

Trust anchors stay explicit: the server stores an anchor with a root issuer of
the organization, and the root above an issuer that was activated is registered
on the Trust anchors page when relying parties should find it there.

### 8.10 Ceremonies

A key operation is a ceremony (`authorities.md` section 5): it is asked for,
approved by as many different people as the policy of its scope says, the
requester among them, then executed.

| Operation | Type | Asked for by |
| --------- | ---- | ------------ |
| The key of a new issuer, with its certificate when it is signed here | `IssuerKey` | The Register stepper |
| The certificate of a CA below, for its request | `IssuerCertificate` | Sign CA request |
| The activation of a Pending issuer | `IssuerActivation` | The Activate dialog |
| The import of a CA with a key in a provider | `IssuerImport` | The Import page |
| The destruction of the key of an Archived issuer | `IssuerDestruction` | Destroy |
| A change of the approval policy | `PolicyChange` | The Approvals tab |

The policy defaults to one approval and seven days. A project inherits the
organization policy until it sets its own. The server checks the current
threshold again at execution. Cancel and recreate a ceremony that no longer
meets a raised threshold. API keys cannot participate in ceremonies.

Except for direct PEM import (§8.1), the console asks for a ceremony even with one
approval. The review and record are the same under every policy. With one approval the ceremony is Approved at
once and its page offers Execute. Not under the policy, and so direct: Archive,
the settings of an issuer, the removal of a Pending issuer or of an upstream
CA, the profiles, the trust anchors, and the CRLs.

- **List** `/ceremonies`, `ListCeremonies{ProjectID, Status, Type, Limit,
  Cursor}`: label, type, status, the approvals it has of those it needs, scope,
  who asked, and how long it still waits; filters by status and type. A row
  opens the review with its project in the link, since a member of a project
  must name it.
- **Review** `/ceremonies/:id` (`?project=`), `GetCeremony`: what the ceremony
  does, its status in words, the preview (`CeremonyPreview`: subject, issuer,
  validity, usages, CA and path length, key, provider, profile, the SHA-256 of
  the request, the signer), the digest of what is approved, the note, the
  approvals with who decided what and when, and the frozen request as text. A
  key in PEM is never part of a ceremony. For a destruction the preview says
  what becomes of the private key: it is destroyed, unless its key provider
  removes no keys, or it is left with the provider, which the confirmation of
  the execution repeats. The audit event has the outcome. The page reads
  `LeaveKey` from the frozen request: a server that does not know the field
  drops it, and the person who asked is warned to cancel the ceremony, also
  when its page does not open. The rows of a list have no request and say only
  that an issuer is destroyed.
- **Decisions.** Approve (`ApproveCeremony{ID, ProjectID, Comment, Digest}`,
  `Security`) sends the digest the person saw, so that an approval is of that
  content; Reject (`RejectCeremony`) ends the ceremony. A person counts once,
  the requester included: the buttons are not offered to who has decided, and
  the server refuses a second decision, so who asked cancels and does not
  reject. Cancel (`CancelCeremony`) is for an open ceremony. A dialog that is
  closed without a decision reads the ceremony again, since a refusal often
  means that someone else moved it.
- **Execute** (`ExecuteCeremony`, `Admin`), offered once Approved and again
  when Failed, after a confirmation; the label of the issuer is typed for a
  destruction. The operation runs as the person who executes, so a change of
  the approval policy is executed by an Owner (`SetPolicy`): the button needs
  both methods, and the page says who executes. A refusal of the roles or of
  the checks before the operation leaves the ceremony Approved; a failure
  while it runs leaves it Failed. The confirmation of an activation says that
  the CRLs of the upstream CAs it registers are brought as files (Import CRL).
  The result links to the issuer (`RefID`), or, for a signing step, shows the
  signed certificate with its chain, root and SHA-256.
- **Time.** The server answers a ceremony that waited past `ExpiresAt` as
  `Expired`. A page that was open before offers nothing for it: the move is
  not sent, the page says that it expired and reads it again.
- **Who is offered the moves.** The caller scope the console has is the one
  of the organization (section 5). A person whose roles are granted in a
  project only reads the ceremonies of the project and is offered no move
  here; the CLI and the API serve them, since the server decides at the scope
  of the ceremony.
- **Lengths.** The server bounds a comment, a note (1024) and a label (64) in
  bytes of UTF-8, so the forms validate bytes, not characters.
- **Record**: the ceremony as the server gives it, as a JSON file to download
  (`ceremony-<id>.json`), with the digest, the approvals and the result. It has
  no key material: the request of an import names its key by a URI, which
  carries no PIN.

## 9. Dashboard

The dashboard answers "is my PKI healthy and what needs attention": the
counts as tiles, then the trust map and the rows that ask for something to
be done. Its scope is the project of the toolbar, or the organization:
org-wide and every project the caller reads. The page is a route of
`features/ca/ca.routes.ts`, as it calls the CA; its rules are
`features/dashboard/dashboard.model.ts`, without Angular.

**Tiles.** One `CA.GetSummary{ProjectID}` (BE-4) a load gives the counts:
exact, taken at one time (`At`, shown under the tiles), every status and
bucket present with zero when empty. A `wfe` that answers `UNIMPLEMENTED`
has them derived from the lists instead, one first page each (100 rows;
500 for the list of the expiring ones, which the chart below shares); a
count of a list that goes on (`NextPage`) reads "100+", and the note under
the tiles says so. Any other failure of the summary fails the page, with
Retry; `UNAVAILABLE` shows the CA unavailable state (section 3).

| Tile         | Number                             | Next to it                         | From `GetSummary`               | Derived, without it |
| ------------ | ---------------------------------- | ---------------------------------- | ------------------------------- | ------------------- |
| Issuers      | Active                             | pending, archived, upstream        | `Issuers` by status             | `ListIssuers`, every page, by status |
| Certificates | Active                             | expired                            | `Certificates` by status        | `ListCertificates{Status: Active}`; the expired are not counted |
| Expiring     | Active, ending within 30 days      | within 7 days, within 90           | `Expiring` (cumulative buckets) | The list of the expiring certificates below, by window, without the ones already past their end |
| Revoked      | Revoked                            |                                    | `Certificates` by status        | `ListRevokedCertificates`, the newest page |
| CRLs         | To renew: due, overdue or none yet | current of all, overdue, without one | `Crls`                        | `GetCRL` an issuer, with the state rule of section 8.5 |

A tile is a link to the page that lists what it counts. It is marked when
its number asks for something: a pending issuer, a certificate that ends
within 7 days, a CRL that is overdue or not there. A CRL within its renewal
period is counted and not marked: the server renews it on its next run. A
group the role does not read has no tile.

**Trust map.** The issuers as the chains they form, each under the one
that signed it, the roots first and the siblings by label: the signer is
the issuer `ParentID` names, or else the one whose key the certificate
names (`IKID` against `SKID`), which hangs an issuer that another tier
signed under its upstream CA. A selected project shows its issuers with the
chain above each, wherever that is kept. A Destroyed issuer shows only
while something under it is not. Each row links to the issuer and carries
its status when that is not Active. Without any issuer the panel leads to
the setup guide (section 8.9).

**What needs attention.** Three panels, each present when the role reads
its source:

| Panel | Rows | Each row |
| ----- | ---- | -------- |
| Expiring certificates | The Active ones whose validity ends within 30 days and has not ended, the soonest first, eight of them; from `ListCertificates{Status: Active, ExpiringBefore: now + 13 weeks, Limit: 500}`, the one list of the panel and of the expiry chart | Opens the certificate; the date to renew by |
| Issuers waiting for their certificate | The Pending issuers of the scope, the oldest first | "Activate" for who may ask for the ceremony, "Open" otherwise: the Chain tab of the issuer |
| CRLs to renew | Overdue, then none yet, then due, for the issuers that publish a CRL and the upstream CAs whose CRL is imported, without an issuer whose certificate has ended | "Publish" (`PublishCrls{ProjectID, IKID, Force}`) for who may publish; "Import" to the Revocation tab for an upstream CA, never Publish |

Reading the CRLs is one `GetCRL` an issuer, so the dashboard does it only
when the summary counts a CRL to renew, or when there is no summary. A
publish reads the dashboard again, whatever its answer. The due and
overdue rule, the publish request and its notice are those of the
Revocation page (`revocation.model.ts`, `loadCrls` of `crl-list.ts`).

**Charts.** Two, under the trust map, each for a role that lists
certificates:

| Chart | Columns | From |
| ----- | ------- | ---- |
| Issued per day | The certificates of every status issued on each of the last 14 days, today the last, by the local day of `CreatedAt`; the heading says how many in the last 7 days and today | `ListCertificates{ProjectID, Limit: 500}`, the newest records; only their times are kept |
| Expiring per week | The Active certificates whose validity ends in each of the next 13 weeks, a week being seven days from now | The list of the expiring certificates above |

Neither chart draws what it did not read. When the newest 500 records do
not reach back 14 days, the day of the oldest one and the days before it
are left out, so every column is a whole count, and a note says that the
chart is shorter. When more than 500 certificates end within 13 weeks,
each week is written as at least its number, with a note. A chart with
nothing to draw is a sentence.

A page binds a chart through the `ChartComponent` interface
(`shared/chart/chart.ts`): the points (`ChartPoint`: a short axis label,
a full name, a value, and its text when that is not the number alone), the
chart in a sentence, and the headings of its two columns as a table.
`BarChart` (`app-bar-chart`) implements it in SVG, with the layout as
plain functions (`chart.model.ts`): columns of at most 24 units on one
baseline at 0 with a gap between them, a scale of whole numbers with a
round top and at most four steps, the axis labelled where labels fit and
always at the last band, the largest value written on its column. The
pointer reads any column, a value of none too; "Show as a table" gives
every value to the keyboard and to who does not see the drawing, and the
SVG carries the sentence as its name. One series has one color, checked
for contrast on the panel; text keeps the text colors. Chart.js stays
out: a library would implement the same interface if a chart needs one.

**Recent activity.** Under the grid, for a role that lists events: the
newest eight of `Orgs.ListEvents{ProjectID, Limit: 8}` for the scope of
the dashboard, each with its title and description, how long ago and by
whom, the title linked as on the Audit tab (section 8.7), and a link to
that tab. The events come from the organization service, not from the CA,
so the panel has its own read: it shows while the CA is not available,
and a failure of its read stays in the panel, with Retry. Refresh and a
publish from the dashboard read it again.

## 10. Data access layer

### 10.1 Transport

```ts
new GrpcWebFetchTransport({
  baseUrl: config.apiUrl,
  format: 'binary',
  fetchInit: { credentials: cookieMode ? 'include' : 'same-origin' },
  timeout: 15_000,
  interceptors: [deviceInterceptor(deviceId), authInterceptor(user)],
})
```

The auth interceptor is `secdi`'s: unless the call already sets
`authorization`, it merges `AppUser.rpcMetadata()` (bearer header, or
`x-csrf-token` in cookie mode), and a call refused with `UNAUTHENTICATED`
on the session signs the user out with the expired flag. The device
interceptor adds `x-device-id`. The two REST calls of a cookie session use
`fetch` with `credentials: 'include'` and `X-CSRF-Token`, and map an HTTP
failure to an `RpcError` with the matching gRPC code, so the error mapping
is one.

`CaService` passes a longer `timeout` option on the key operations (section
2.1), which protobuf-ts sends as `grpc-timeout` (the `wfe` CORS allows the
header); the server sets no deadline of its own on a forwarded call, so that
deadline is the only bound of a key operation (BE-7).

### 10.2 Services

One handwritten class per proto service under `src/services/trustyca/rpc`,
each with an `I*Service` interface, a `$rpc` generated client, `log.debug`
on entry and `log.error` on failure, returning `Promise<Response>` (the
`secdi` pattern, which keeps the services testable with a mocked client).
`pb.CA` requests carry no tenancy but `ProjectID`; `CaService` fills it from
the project selection in the list requests and `PublishCrls` when the page
names none (an explicit `''` asks for every project), while create, revoke
and label requests name their project themselves. It owns the longer
deadline of the key operations (60 s) and turns `UNAVAILABLE` into
`CaUnavailableError` (section 2.1). `AuthService` owns the authorize URL,
the REST cookie calls and the `setToken` into `AppUser`, as `secdi`'s
`AuthService` does. Requests are logged with `KeyPem`, `KeyURI`, `Secret`,
`Credentials`, `SecretAccessKey`, `ServiceAccountKey`, `Request`, `AccessToken`,
`Code` and `Verifier` redacted.

### 10.3 Resources and caching

Angular's `resource()` and `rxResource()` are the page-level primitive: a
request signal (filters, cursor, project) drives a loader that calls the
service, and the template reads `value()`, `isLoading()`, `error()`.
Cursor paging accumulates pages in a small `PagedResource<T>` helper
(`items`, `hasMore`, `isLoading`, `error`, `loadMore()`, `reload()`). The
resource keeps the cursor private and drops responses for older filters.

`AuthStore` keeps the session: the user, the selected org (`GetOrg`) and
its caller scope, loaded once per org. `TenantStore` keeps what every page
of the org needs and what is costly to re-fetch: the projects (every page
of `ListProjects`, as a resource keyed by the org, so an org switch reloads
it and `invalidateProjects()` refreshes it after a mutation), the project
selection (persisted per org in `AppUser`; a member with project grants
only is kept on one of its projects), and the issuer labels by IKID that
the CA pages collect (the issuer list of the filters and the trust map,
and `ListIssuers{IKIDs}` per page of certificates, BE-6). For certificate
links it keeps profile IDs by label and project after all scopes for that
label have loaded. Saving, copying or deleting a profile invalidates the
label. Changing the org clears both caches. This replaces `secdi`'s `StoreV2` and its
`Resource` class; the behaviour is the same, the mechanism is signals.

### 10.4 Errors

`RpcError` from protobuf-ts carries the gRPC `code` string and message.
`core/api/errors.ts` maps it to a `UiError{kind, title, detail, retry}`:

| gRPC code                  | UI                                                        |
| -------------------------- | --------------------------------------------------------- |
| UNAUTHENTICATED            | session expired, sign-in bar                              |
| PERMISSION_DENIED          | "not allowed" notice; on auth calls a sign-out            |
| NOT_FOUND                  | inline empty state ("no such issuer in this project")     |
| INVALID_ARGUMENT           | form errors next to the field named in the message        |
| FAILED_PRECONDITION, ABORTED | conflict notice with the server text (a label in use, an inactive org or issuer, a parent that signs no CA); the backend answers these with HTTP 409 |
| UNAVAILABLE on a `pb.CA` method ("CA is not available", "CA is not configured") | "CA service unavailable" state on the CA pages with Retry; the other services are unaffected |
| UNAVAILABLE, DEADLINE_EXCEEDED, network | retry snackbar                               |
| everything else            | error snackbar with the message and a correlation hint    |

### 10.5 Generated code

`make proto` regenerates `src/services/trustyca/protogen` (protobuf-ts,
`long_type_string`, `use_proto_field_name`) and `rpc/enums.ts` (display
names and parsers from the `es.api.enum_display` options). The generated
files are committed. Prettier skips `protogen` and formats `rpc/enums.ts`.
See [API clients](../README.md#api-clients) for regeneration.

## 11. Shared UI

- **Theme**: the scaffold's Material 3 theme (green primary) stays. Status
  colors are tokens: `active` green, `pending` amber, `archived` grey,
  `destroyed` and `revoked` red, `expired` orange, with the same palette in
  chips, tiles and charts.
- **`app-data-table`**: wraps `MatTable`; the columns are projected
  `*appColumn` templates (`of` names the rows so the row is typed), the rows
  come from an array or from a `PagedResource`, which also drives the
  loading state, the failure and "Load more"; sticky header, row click,
  page size, loading skeleton, empty state with an action slot, error state
  with Retry. Each header names its column, including Actions. On a focused
  row in a table with a page size, Page Up and Page Down move by that size.
  When Page Down loads another page, it preserves the offset within that
  page and stops at the last row if the page is short. Keyboard activation
  of Load more or its retry moves focus to the first appended row. Both
  leave focus alone if no rows arrived or the user moved to another control.
  The table announces the loaded count. No sort in v1 (the API has none).
- **`app-status-chip`**: one chip for every enum, with the display name
  from `enums.ts` (`enumName`) and a tone (`active`, `pending`, `archived`,
  `destroyed`, `revoked`, `expired`, `neutral`) that `status-tone.ts` derives
  from the issuer, certificate and item statuses. Against the chip background
  the text has at least 4.5:1 contrast and the dot at least 3:1.
- **`app-pem-viewer`** shows PEM block types and offers copy and download.
  Certificate details use `shared/pki/x509.ts` to read the subject, SAN,
  validity and key usages. Parsing does not verify the certificate chain.
- **`app-kv-list`** for metadata and claims, editable variant for
  certificate metadata.
- **`app-confirm-dialog`** (`ConfirmService.confirm()`) focuses the
  confirmation input when typing is required and Cancel otherwise.
  Dialog forms use `appFocusInvalid` to focus the first invalid field on
  submission. `NotifyService` shows a `UiError`
  as a snackbar with Retry when trying again may help.
- **Pipes**: `enumName` (a number or a name the server hands out, such as
  the `OrgRole` of the token), `relativeTime`, `rfc3339Date`, `expiresIn`,
  `fingerprint` (groups hex pairs), `scopeName` (the scope text of a
  `ProjectID`, section 6).
- **Forms**: typed reactive forms; durations validated as Go durations
  (`168h`, `30m`); OIDs as dotted numbers; PEM blocks by header
  (`parsePemBlocks` also feeds the PEM viewer). `app-pem-input` is the PEM
  field: paste, choose a file or drop one, the blocks found and the errors
  by name. A requirement that depends on another field (the parent of a
  signing mode, the key of an import) is set on the control when the mode
  changes, since `mat-error` shows only for the field's own control.
  Set `subscriptSizing="dynamic"` on each `mat-form-field` so wrapped hints
  and errors push the next field down. Keeping this setting in the templates
  preserves lazy loading of Material form fields.
- **CA state** (`shared/ca-state`): `app-ca-unavailable` is the state of
  section 2.1 with the server's text and Retry; `app-request-error` renders
  a failure next to the form that sent it, a conflict as a notice with the
  server's text; `Operation` holds the busy state and the failure of one
  request, for the key operations with the longer deadline.
- **`app-stepper`** (`shared/stepper`): a linear stepper of the console's
  own, `StepperState` and the rail. Register issuer focuses the new step's
  heading after navigation and the first invalid field on a failed Next.
  Material's stepper imports `MatIcon` and with it `HttpClient` into the
  initial bundle.
- **`app-pem-dialog`**: a PEM viewer in a dialog, for the rows of a list that
  hold a certificate.

## 12. Platform, storage and configuration

### 12.1 AppPlatform

`PlatformInfo(appVersion, window)` and `AppPlatformService(storage,
platform)` are ported unchanged from `secdi` (`src/types/IAppPlatform.ts`,
`IPlatformInfo.ts` are already in place). In Angular the `window` comes
from `DOCUMENT.defaultView`, which keeps the services testable under jsdom.
`openUrl` and the embedding flags are where a mobile shell plugs in.

### 12.2 AppUser and storage

`AppUser` is ported with its persistence (`trustyca_user` in session or
local storage, chosen by "Remember me"), per-org data (`projectId` instead
of `cloudId`), user, org and project preferences, PKCE helpers (Web Crypto
S256) and `rpcMetadata`. The per-org data and the preferences are kept per
user ID (`trustyca_user_data`) and leave memory on sign-out, so another
account on the same browser inherits neither. It has no RxJS:
`subscribe(listener)` returns the function that removes the listener, and
`AuthStore` holds the signals. A refused session ends only when the token
that made the call is still the current one.

`StorageService` prefixes keys with the API host, so two environments in
one browser do not share sessions, and falls back to memory when the
browser refuses its storage (reading `window.localStorage` throws
`SecurityError` when site data is blocked). The values of a login in
progress, the `otc_binding` verifier and the after-auth route, always live
in the session storage of the tab: they survive the redirect to the
identity provider, and a login in another tab cannot overwrite them. The
`csrf_token_name` key follows the persisted storage.

### 12.3 Runtime configuration

At container startup, `docker/40-config.sh` validates
`TRUSTYCA_APP_API_URL` and `TRUSTYCA_APP_LOGIN_RESPONSE_TYPE` before
writing `/tmp/trustyca/config.js` and `/tmp/trustyca/api.conf`. The latter
sets the same API origin for nginx's CSP. The public defaults are shown below.

```js
window.__TRUSTYCA_RUNTIME_CONFIG__ = { API_URL: 'https://localhost:8880', LOGIN_RESPONSE_TYPE: 'code' }
```

`index.html` loads it before the bundle; the committed `public/config.js`
assigns an empty object. `RUNTIME_CONFIG` falls back to the Angular
environment (`environment.development.ts` for `npm start`: bearer on
`https://localhost:8880`; `environment.cookie.ts` for `npm run start:cookie`;
none in production) and then to `https://localhost:8880` in bearer mode.

## 13. Project layout

```
Documentation/           DESIGN.md, PLAN.md, DEPLOYMENT.md
docker/                  nginx configuration, runtime settings and image checks
e2e/                     Playwright browser tests and shared console actions
public/                  brand, favicon, config.js (dev default)
src/
  app/
    core/                api/ (providers, ca-providers, tokens, errors, paged resource), auth/ (guards, AuthStore), tenant/ (TenantStore)
    layout/              console shell: navigation, org switcher, project selector, profile menu
    features/            login, auth, ca (lazy routes of the CA pages), dashboard, issuers, ceremonies, roots,
                         profiles, certificates, revocation, lookup, org (lazy routes of the tabs), account,
                         settings
    testing/             fakes of the services for the specs
    shared/              components, pipes, forms, pki (the SHA-256 of a request or a certificate), theme tokens
  libts/                 framework-free utilities (from secdi, trimmed)
  models/, types/        Token, UserInfo, I* interfaces
  services/
    AppPlatform/, AppUser/, storage/, runtimeConfig.ts
    trustyca/protogen/   generated
    trustyca/rpc/        AuthService, OrgsService, CaService, CisService, StatusService, enums.ts (generated),
                         testing/fake-transport.ts
    trustyca/transport.ts  gRPC-Web transport, auth and device interceptors
  environments/          build-time fallback of the runtime configuration
```

TypeScript resolves `src/...` imports through `paths` in `tsconfig.json`,
which the copied folders already use.

## 14. Testing

- **Unit (Vitest, jsdom, `ng test`)**: `libts`, `models`, `AppUser`,
  `StorageService`, every rpc service running its generated client against
  `rpc/testing/fake-transport.ts` (Angular's unit-test builder bundles the
  specs and refuses `vi.mock` of project files, so the `secdi` pattern does
  not apply), error mapping, guards and stores with the fakes of
  `src/app/testing/test-api.ts`, pipes.
- **Component**: pages with `TestBed` and fake `I*Service` providers (the
  CA pages with `FakeCaService` and `FakeCisService`, which keep the issuers
  and the roots in memory with the server's rules the pages rely on);
  router harness tests as in `app.spec.ts` for the auth redirects and the
  org and project switching.
- **Contract**: the service specs reach every method through the generated
  clients and the fake transport, so a proto regeneration that renames a
  method fails a spec, not the user.
- **Image checks** run `docker/test-image.sh` against the production build
  in both session modes. They check startup validation, runtime config,
  deep links, headers and missing bundles without contacting the API.
- **Browser smoke test** runs [e2e/ca.spec.ts](../e2e/ca.spec.ts) with a
  fresh local identity, organization and project. It copies the `root_ca`,
  `issuing_ca` and `server` profiles, executes two issuer ceremonies with
  `inmem`, checks the issued hostname, revokes the certificate, reloads the
  record and checks its serial in the downloaded CRL. After sign-out it
  checks that a protected page requires login. This single-owner test
  leaves its records in the dev database. See the
  [run instructions](../README.md#browser-smoke-test).
- **Onboarding acceptance** uses [separate browser contexts](../e2e/onboarding.spec.ts)
  for the Owner and Security officer. It interrupts the first org selection
  and discards the first project response after forwarding the request.
  The guide must recover without duplicates, reflect the second approval
  after refresh and keep execution explicit. The test transfers CSRs and
  signed chains from root to intermediate to issuing CA across two organizations.
  [TLS checks](../e2e/tls.ts) verify the chain against the downloaded root,
  compare public URLs with the selected templates, look up the leaf before
  and after revocation and check dashboard counts. A separate [offline
  parent](../e2e/upstream.ts) signs a CRL for import without giving its key
  to the server. A restricted deployment checks uninvited sign-in denial. See the
  [run instructions](../README.md#onboarding-acceptance-tests) and
  [tier handoff checks](PLAN.md#browser-acceptance-against-the-local-walkthrough).

## 15. Build and deployment

- `npm start` serves on `http://localhost:4200` against the dev server,
  whose CORS allows that origin and whose redirect domains include
  `localhost`.
- `npm run build` produces `dist/trustyca-ui/browser`; a multi-stage
  Dockerfile serves it with nginx (SPA fallback to `index.html`, `config.js`
  from the entrypoint, `Cache-Control` for hashed assets, CSP). The nginx
  process runs unprivileged on port 8080. The entrypoint writes the API
  origin to both the runtime configuration and the CSP `connect-src`.
  Production disables critical CSS inlining because the generated inline
  script that enables the full stylesheet would be blocked. The initial
  bundle budget warns at 500 kB and fails at 1 MB. See the
  [deployment guide](DEPLOYMENT.md) for proxy and static hosting settings.
- CI runs `npm ci`, `npm run lint`, `npm run format`, `npm run typecheck`,
  `npx playwright test --list`, `npm test` and `make test-docker` (including
  `npm run build`). Discovery loads both Playwright suites without running
  the browser or contacting a backend. Checking
  the generated clients with `make proto` and `git diff --exit-code` still
  needs access to the pinned backend checkout.

## 16. Security

- The SPA never receives a token in the URL: the `code` flow exchanges a
  30-second one-time code bound to a PKCE verifier; the landing page replaces
  the history entry before doing anything else.
- Bearer tokens live in `sessionStorage` unless the user asks to be
  remembered; nothing is written to `localStorage` on a shared device
  (`StorageService.persisted` decides).
- Cookie mode is HttpOnly plus CSRF header, `SameSite=None; Secure`, and
  needs the shared cookie domain.
- The key provider form clears credentials on method changes and close.
  It clears secret fields after every submission, so a failed access key or
  Google request asks for the secret again and offers no retry. A role request
  can be sent again as it is. Request logging redacts
  the entire `Credentials` object and both secret fields at any depth.
- Imported keys (`ImportIssuer.KeyPem`) and API key secrets are shown or
  sent once and never cached or logged; `log.debug` of requests redacts
  `KeyPem`, `KeyURI`, `Secret` and `Request` (CSR bytes). A key URI is no
  secret, but it is where a PIN would be if someone put one there, so it is
  refused with a PIN and kept out of the logs.
- The image allows scripts from the console origin, permits inline styles,
  and limits connections to the console and configured API origins. The
  nginx access log omits query strings and referrers on the login callback.
- The UI gates by the server's `CallerScope` and shows server errors; it
  does not implement the role hierarchy.

## 17. Backend prerequisites and open items

| ID   | Change in `trustyca`                                                                                       | Needed by           |
| ---- | ---------------------------------------------------------------------------------------------------------- | ------------------- |
| BE-0 | Done in `trustyca` commit `0c02438`: the `wfe` CORS allows `http://localhost:4200`, the gRPC-Web and console headers, and exposes the gRPC trailers; deployed origins are added per environment | done |
| BE-1 | Done in `trustyca` commits `1cd22a8` and `0c02438` ("Refactor Backend service"): `pb.CA` on the `wfe` for tenant tokens, every call forwarded to `privpb.Backend` with the org of the token | done |
| BE-2 | Done in `trustyca` commit `c28383e`: `POST /v1/auth/org` selects the org of a cookie session and re-sets both cookies | done |
| BE-3 | Done in `trustyca` (2026-10-31): `Orgs.ListEvents{ProjectID?, Type?, After?, Before?, Limit, Cursor}` returning `EventsResponse`, cursor only, `Viewer,APIKey` with `org:read` | done |
| BE-4 | Done in `trustyca`: `CA.GetSummary`, the issuers by status, the certificates by status and by expiry bucket (7, 30, 90 days), the CRLs by state (current, due, overdue, missing), for the org or a `ProjectID` | exact dashboard tiles |
| BE-5 | Done in `trustyca` (2026-10-30, ROADMAP RM-004 closed): optional `ProjectID` on `UpdateIssuerRequest`, `ActivateIssuerRequest` and `DeleteProfileRequest`, so a project Admin acts on the rows of its project; the console sets it from the project selection as it does for `UpdateCertificateLabel` | done |
| BE-10 | Closed without a change: there is no platform issuer any more (`trustyca` `authorities.md`). A parent is an issuer of the organization, or in another tier, which signs a request | nothing |
| BE-11 | Done in `trustyca`: `Issuer.Profiles` (field 22), which no code filled, is removed and its number reserved. `ListProfiles` with the label of the issuer lists the profiles bound to it, as the Profiles tab does | done |
| BE-6 | Done in `trustyca`: `ListIssuers{IDs, IKIDs}` and `ListProfiles{IDs, Labels}`, at most 500 each, resolve the issuers and profiles of a page of certificates in one call each | large tenants |
| BE-7 | Done (verified 2026-10-30, no change): `timeout.request` is porto's shutdown drain timeout and the listeners set no write deadline; the gRPC server takes the console's `grpc-timeout` as the deadline the `ca` proxy forwards | done |
| BE-8 | Done in `0c02438` (ROADMAP RM-006): `OrgID` dropped from the public `pb.CA` requests (field 1 reserved); the stubs are regenerated | done |
| BE-9 | Done in `0c02438`: the `service CA` comment describes the tenant API on the `wfe` | done |
| BE-12 | Done in `trustyca` (RM-011): `CA.GetKeyProviders{ProjectID, Type}` names the key providers of the deployment an issuer of the type may use, with their kind and description and nothing of their configuration | done |
| BE-13 | Done in `trustyca` (RM-011): `CA.DeleteIssuer` gives up a `Pending` issuer with its key and frees its label, and removes an upstream CA | done |
| BE-14 | Done in `trustyca` (`authorities.md`, phases 11 to 18): ceremonies and the approval policy (`CreateCeremony`, `ApproveCeremony`, `RejectCeremony`, `CancelCeremony`, `ExecuteCeremony`, `GetCeremony`, `ListCeremonies`, `GetPolicy`, `SetPolicy`), the signing step of a tier (`SignIssuerCertificate`, `Issuer.CsrSha256`), the profile catalog (`GetProfileTemplates`, `RegisterProfile{Template}`, `CertProfile.Template`), and upstream CAs with their CRLs (the issuer status `External`, `ImportCrl`) | sections 8.1, 8.3, 8.7, 8.9, 8.10 |
| BE-15 | Done in `trustyca` (RM-015): `CA.GetServerMetadata` returns `IssuerURLs`, the public addresses the operator configured (`ca.issuer_urls`) for `AiaURL`, `OcspURL` and `CrlURL`, each with a default template, the allowed list and a mode; a list is enforced where the settings of an issuer are written | section 8.1 |
| BE-16 | Done in `trustyca` (RM-017): `ServerMetadata.OrgKeyProviders` (`Enabled` and, since phase 22 of its plan, `Providers` with their credential `Forms`); `Issuer.CAProfile`, `KeySpec`, `KeySpecUnsupported` and `UninheritedURLs`; `CeremonyPreview.ActiveID` and `ActiveSha256` for the key of a Pending issuer | sections 8.1, 8.7 and 8.10 |

The console does not need the JSON route of `pb.CA` on the `wfe` that the
backend plan lists as a follow-up for the Web UI (section 2.1).

Open items of the console itself: client-side CSR and key generation (Web
Crypto, download of a PKCS#8 key), delta views of CRLs, dark theme, and the
mobile shell.
