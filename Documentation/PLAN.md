# Trusty CA Console Execution Plan

Phases 0–11 are implemented. **Live verification remains open for phases
10 and 12.** See the [design](DESIGN.md), [deployment guide](DEPLOYMENT.md)
and [changelog](../CHANGELOG.md). The server baseline is
`../trustyca` at `54ef220` (2026-12-18), especially
`Documentation/design/authorities.md` §§3–9 and 14,
`Documentation/design/DESIGN.md` §§2–9 and the customer walkthrough in
`Documentation/LOCAL_TESTING.md` §§5–8. Its CLI run is a reference for
the browser checks below. It does not verify the UI.

## Delivery order

1. Finish the phase 12 tier handoff and public address checks. Verify
   invitation denial on a separate restricted backend.
2. Check keyboard navigation and screen reader announcements in the
   running console. Exercise the remaining live checks for phases 6–9.

The UI uses the tenant API of `trustyca`. Operator setup and cross-org
support via `trustycactl` remain outside the console. The public protos and
their third-party definitions match between server commits `bbcf036` and
`54ef220`. The committed CA client includes `GetServerMetadata` (BE-15).

## Earlier implementation and verification

The following dated notes record the server and data at the time of each
run. For current onboarding use phase 12.

Phases 0, 1 and 2 are done (2026-10-23, committed as `5fbf243`, PR #3): the
toolchain is clean, the framework-free layer (runtime configuration,
platform, storage, `AppUser`, the rpc services and the gRPC-Web transport)
is ported and tested, and the console signs users in against the server in
both session modes and replaces the preview flag of the scaffold.

Phase 3 is done (2026-10-31, uncommitted on `dissoupov` on top of
`5fbf243`): the `TenantStore` (projects, the project selection per org, the
issuer labels), the navigation of DESIGN.md §7 with lazy stubs for the
pages to come, the org switcher and the project selector in the shell, the
shared building blocks (`app-data-table`, `app-status-chip`,
`app-pem-viewer`, `app-kv-list`, `app-confirm-dialog`, `NotifyService`, the
pipes and the validators) and the Organization page with its General and
Projects tabs. `npm run typecheck`, `npm run lint`, `npm run format`,
`npm test` (190 tests) and `npm run build` pass; the initial bundle is
481 kB (budget warning at 500 kB; see "Decisions and notes").

Phase 5 is done (2026-11-09, uncommitted on `dissoupov` on top of `9ccf9fb`):
the Profiles list, the profile page with the issuers that use it, the editor
with create, replace, duplicate and the import of a YAML or JSON file, delete
with its confirmation, and the issuer's Profiles tab linking both ways. `npm run
typecheck`, `npm run lint`, `npm run format`, `npm test` (316 tests, from
226) and `npm run build` pass; the initial bundle stays at 480 kB, and `yaml`
loads in a chunk of its own with the first YAML file.

Phase 11 is done (2026-12-17, uncommitted on `dissoupov`), ahead of phases 6
to 10, with the redesign of the server (`trustyca`
`Documentation/design/authorities.md`, its PLAN.md phases 11 to 18): every
issuer belongs to an organization, a hierarchy is made of tiers that exchange
files, and a key operation is a ceremony. The console has the ceremonies (list,
review, approve and reject, execute, record), the issuer pages on top of them
(register, import, activate, destroy, sign the request of a CA below, delete a
Pending issuer, upstream CAs and their CRLs), the profile catalog, the
Approvals tab of the organization, the form that creates an organization, and
the setup guide. `npm run typecheck`, `npm run lint`, `npm run format`,
`npm test` (424 tests in 43 files, from 316 in 35) and `npm run build` pass.

The server moved to cursor-only pagination with `trustyca` `3f181dc` (`Offset`
dropped from every list and from `NextPage`, `Limit` 500 by default and at most,
a cursor of another list refused, `ListAPIKeys` paged). The console already
paged by cursor, so the audit of the lists changed two callers that read only
the first page: `CIS.GetRoots`, whose `CisService.getRoots` now takes
`{OrgID, Limit, Cursor}`, and the
parent selector of the Register stepper, which follows the cursors. `ListProjects`,
`ListIssuers` and `ListRoots` were correct; `ListEvents`, `ListAPIKeys`,
`ListCertificates` and `ListRevokedCertificates` have no page yet and pass
`Limit` and `Cursor` through (phases 6, 7, 8 and 9 use `pagedResource`);
`GetUserOrgs` and `GetMembers` are not paged by the server (`MembersResponse` has
no `NextPage`). `loadAllPages` (`core/api/paged-resource.ts`) is the one loop over
the cursors, used by the `TenantStore` and the selectors, with repeated cursors reported as errors.

Cursor and phase 5 verification ran against the dev `trustycasvc` on 2026-11-09
with the framework-free services from Node (98 checks, no row left behind): the
`local` sign-in; each list above with `Limit: 1`, an empty and an `initial`
cursor the same first page, no repeat over the pages, no `NextPage` on the last;
a made-up cursor and a cursor of another list refused with `INVALID_ARGUMENT`, a
`Limit` of 1000 capped; the five `etc/dev/profiles/*.yaml` through
`readProfileFile`, the form and `RegisterProfile`, stored as the files say and
walked over five pages newest first; `GetProfile` by ID and by label, `NOT_FOUND`
for a free label; `ListProfiles{Labels}` and `{IssuerLabel}`; a replace keeping the
ID, the creation time and the status, with extensions, policies and CSR fields
from the editor; the stored definition through the form and back unchanged; a
label of the org resolving from a project, the same label as the project's own
row, `ListProfiles{Labels}` over both scopes and a delete naming the wrong project
refused; the refusals the editor shows inline (no expiry, no usages, an unknown
usage, a bad pattern, an unknown key algorithm, no issuer label); `DeleteProfile`,
`RevokeToken` and `UNAUTHENTICATED` on the next call. The dev database was reset
since phase 4 and has no issuer, so the rows beyond the first page of the other
lists, the Profiles tab against a real issuer and signing with a registered
profile (phase 6) are not exercised, and `Issuer.Profiles` being empty (BE-11) is
read from the code of the server, not observed. Still to do by hand in a browser:
the list and its filter, the profile page, the editor (the usage picker, the long
hints, the file chooser), duplicate, delete and the issuer's Profiles tab.

The stubs under `protogen` are regenerated from `trustyca` commit `3f181dc` by
`make proto` (2026-11-09). The earlier regeneration, from `311a0a6`
(2026-10-31), brought BE-3
(`Orgs.ListEvents`), BE-4 (`CA.GetSummary`), BE-5 (`ProjectID` on
`UpdateIssuerRequest`, `ActivateIssuerRequest` and `DeleteProfileRequest`)
and BE-6 (`IDs` and `IKIDs` on `ListIssuersRequest`, `IDs` and `Labels` on
`ListProfilesRequest`). `OrgsService.listEvents` and `CaService.getSummary`
(which takes the project selection like the lists) are in the service layer
and its contract specs; their pages are phase 9. The earlier backend
changes the console uses: BE-2 (`POST /v1/auth/org` re-sets the cookies of
a cookie session, `c28383e`), the sign-out of a cookie session
(`DELETE /pb.Auth/RevokeToken` revokes the token and removes both cookies),
token revocation that refuses a revoked token at once, the `provider` claim
of the login token, OAuth errors landing on the redirect URI with `error`
and `error_description`, the CORS origin `https://app.local.trustyca.io:4200`
of the cookie session, and the renumbered fields of the `pb.CA` requests
(field 1 is the reserved `OrgID`).

Phase 1 and 2 verification ran against the dev `trustycasvc`
(`v0.1.12-denis-ku128`, all-in-one) on 2026-10-23 with the framework-free
services from Node (the browser extension was not connected): `Status.Version`,
`GetProviders` (`local`, `github`), the `local` sign-in through
`/v1/auth/authorize` and the callback to `/auth/authenticated?code=…`,
`ExchangeCode` with the PKCE verifier, `GetUserToken`, `GetCallerScope`,
`GetOrg`, `GetUserOrgs`, `GetUserMemberships`, `SelectOrg`, `CA.ListIssuers`
(a newly created organization has no issuer until CA setup),
`CIS.GetRoots`, `RevokeToken`, and `UNAUTHENTICATED` on the next call. A
`curl` of the CORS preflight from `http://localhost:4200` with the headers
the transport sends is admitted. Still to do by hand in a browser: the login
page, reload, remember me, and the cookie session on
`https://app.local.trustyca.io:4200` (needs the `/etc/hosts` entries of
README.md); and, for phase 3, the org switcher, the project selector and
the Organization page in the browser.

Phase 4 is done (2026-10-31, uncommitted on `dissoupov` on top of
`30f0ec1`): the Issuers list (`ListIssuers` with the status and type filters,
the project selection, cursor paging, the labels remembered in the
`TenantStore` by the SKID of the issuer, the IKID its certificates carry), the issuer page (`/issuers/:id` with the Overview, Chain,
Profiles and Configuration tabs; Activate for a Pending issuer, Archive for an
Active one, Destroy for an Archived one, the consequences spelled out and the
label typed before a Destroy), the Register issuer stepper (scope and label,
type, subject and SAN, key, signing, configuration, review; a Pending issuer
ends on its signing request with "Activate now"), the Import issuer form
(key URI or key PEM, the PEM sent once and cleared), the Trust anchors page
(`ListRoots`, `CIS.GetRoots`, `RegisterRoot`) and the shared CA state of
DESIGN.md §2.1: `app-ca-unavailable` on `CaUnavailableError`,
`app-request-error` next to a form (a conflict as a notice with the server's
text), `Operation` for the busy state of the key operations, `app-pem-input`
(paste, file or drop), `app-pem-dialog` and `app-stepper`. `npm run
typecheck`, `npm run lint`, `npm run format`, `npm test` (225 tests, from
190) and `npm run build` pass; the initial bundle is 480 kB (see "Decisions
and notes" on the stepper).

Phase 4 verification ran against the dev `trustycasvc` (`v0.1.23`,
all-in-one, key provider `AWSKMS`) on 2026-10-31 with the framework-free
services from Node, the way the earlier phases did: the `local` sign-in,
`GetCallerScope` (every `pb.CA` method allowed to the Owner),
`ListIssuers{Limit: 25, Cursor: "initial"}` and the Active filter (both
empty at the time), `ListRoots` (empty),
`CIS.GetRoots{OrgID: ""}` (the platform root `CN=Test Trusty Root CA`),
`ListProfiles` (empty), then the shapes of the stepper: `RegisterIssuer`
without a parent (Pending, with its CSR and SKID), the CSR signed as a CA by
an `openssl` root, `ActivateIssuer{Certificate, Root}` (Active, the IKID of
the root, the chain stored), `GetIssuer`, `UpdateIssuer{Config}` (CRL expiry
72h, one allowed profile), `RegisterProfile` of a CA profile bound to the new
issuer, `RegisterIssuer{ParentID, Profile}` (an Active subordinate with one
intermediate), `UpdateIssuer{Status: Archived}`, Archived to Active refused
with `FAILED_PRECONDITION` ("issuer status Archived cannot change to
Active"), `UpdateIssuer{Status: Destroyed}`, `RegisterRoot{Pem, Trust:
Private}` of the `openssl` root, `ListRoots` and `ListIssuers` with the
Destroyed and Issuing filters, `RevokeToken` and `UNAUTHENTICATED` on the next
call. The dev database keeps the smoke rows: the Active issuer
`console-ext-mvwnnpjb` with its CA profile `console-ca-mvwnnpjb`, the
Destroyed `console-sub-mvwnnpjb` and the anchor `CN=Console Live Root
mvwnnpjb`. Not exercised: `ImportIssuer` with a key, and a project Admin. Still to do by hand
in a browser: the list and its filters, the issuer page and its tabs, the
stepper, the import form, the Activate dialog and the trust anchors.

Phase 3 verification ran against the dev `trustycasvc` (`v0.1.23`,
all-in-one) on 2026-10-31 with the framework-free services from Node, the
way phases 1 and 2 did: the `local` sign-in, `GetUserOrgs`,
`GetCallerScope` (Owner, `RoleSource` direct, every `pb.Orgs` method
allowed), `GetOrg`, the request of the `TenantStore`
(`ListProjects{Limit: 200, Cursor: "initial"}`, one page, no `NextPage`),
`UpdateOrg` with the same values, `RegisterProject`, `UpdateProject` (the
rename shows in the next list), `DeleteProject` (the project stays listed
as Inactive: `console-smoke-mvwcq7az` remains in the dev database),
`ListEvents{Limit: 5}` (newest first, with a cursor) and `CA.GetSummary`
(every status and bucket present with zero counts, `At` set), then
`RevokeToken` and `UNAUTHENTICATED` on the next call. The org switch was
not exercised: the seeded user has one org. Still to do by hand in a
browser: the switcher and the selector with two orgs and the dialogs of
the Organization page.

## Backend prerequisites

The console phases reference these dependencies on `trustyca`.

| ID   | Change                                                                                                  | Size | Blocks        |
| ---- | ------------------------------------------------------------------------------------------------------- | ---- | ------------- |
| BE-0 | Done (`0c02438`): the `wfe` CORS allows `http://localhost:4200`, the gRPC-Web and console headers, and exposes the gRPC trailers; deployed origins are added per environment | done | nothing |
| BE-1 | Done (`1cd22a8`, `0c02438`): `pb.CA` on the `wfe` for tenant tokens, every call forwarded to `privpb.Backend` with the org of the token; the backend roadmap still lists a two-app integration test through the `wfe` with a tenant token | done | nothing |
| BE-2 | Done (`c28383e`): `POST /v1/auth/org` selects the org of a cookie session and re-sets the auth and CSRF cookies; `DELETE /pb.Auth/RevokeToken` signs a cookie session out | done | nothing |
| BE-3 | Done in `trustyca` (2026-10-31, ROADMAP RM-010): `Orgs.ListEvents(ListEventsRequest) returns EventsResponse`, `Viewer,APIKey` with `org:read`; the request takes `ProjectID`, `Type`, `After`, `Before` (RFC3339), `Limit` and `Cursor` (cursor only: empty is the first page, there is no `Offset`); a member with project grants only gets the org-wide events and those of its projects, a `ProjectID` the events of that project. Stubs regenerated from `311a0a6` | done | nothing |
| BE-4 | Done in `trustyca` (2026-10-31, ROADMAP RM-010): `CA.GetSummary(GetSummaryRequest) returns SummaryResponse`, `Viewer,APIKey` with `ca:read`, forwarded like every CA call; the request takes an optional `ProjectID`; the response carries `At`, `Issuers` (every `IssuerStatus` with its count), `Certificates` (every `CertificateStatus`), `Expiring` (cumulative buckets of 7, 30 and 90 `Days`; a certificate past its `NotAfter` is not expiring) and `Crls` (`Issuers`, `Current`, `Due`, `Overdue`, `Missing`). A member with project grants only gets the org-wide rows and those of its projects. Stubs regenerated from `311a0a6` | done | nothing |
| BE-5 | Done in `trustyca` (`f2ef090`, 2026-10-30, ROADMAP RM-004 closed): optional `ProjectID` on `UpdateIssuerRequest`, `ActivateIssuerRequest` and `DeleteProfileRequest`, the scope the interceptor authorizes for a project Admin; the row must belong to it. Stubs regenerated from `311a0a6`; a page of a project Admin sets it from the project selection, as the pages set `ProjectID` on the create, update, revoke and label requests | done | nothing |
| BE-6 | Done in `trustyca` (2026-10-31): `ListIssuersRequest` takes `IDs` and `IKIDs` (the key identifiers the certificates carry), `ListProfilesRequest` takes `IDs` and `Labels`, at most 500 each, combined with the other filters and the scope of the request; the issuers and profiles of a page of certificates come in one call each. Stubs regenerated from `311a0a6` | done | nothing |
| BE-7 | Done (verified in `trustyca` on 2026-10-30, no change): `timeout.request` is porto's shutdown drain timeout, not a per-request deadline, and the listeners set no write deadline; a gRPC-Web call is served by the gRPC server, which takes the `grpc-timeout` of the console as the deadline the `ca` proxy forwards, so the 60 s deadline of the key operations is the only bound (`trustyca` codemap, `server/service/ca`) | done | nothing |
| BE-8 | Done (`0c02438`, ROADMAP RM-006): `OrgID` dropped from the public `pb.CA` requests; the stubs are regenerated | done | nothing |
| BE-9 | Done (`0c02438`): the `service CA` comment describes the tenant API on the `wfe` | done | nothing |
| BE-10 | Closed without a change: there is no platform issuer any more (`trustyca` `authorities.md`, section 2). A parent is an issuer of the organization, or in another tier, which signs a request; the "platform issuer" option of the Register stepper is gone | done | nothing |
| BE-11 | Open: `Issuer.Profiles` is filled by no code of the server (`internal/db/model/issuer_test.go` says "profiles are resolved by the service"; no service does), so the phase 4 tab that read it was always empty. The console now asks `ListProfiles`. Wanted: the service fills it, or the field goes | nothing; the field misleads |
| BE-12 | Done in `trustyca` (RM-011, its PLAN.md phase 13): `CA.GetKeyProviders{ProjectID, Type}`, `Admin` with `ca:read`, names the key providers of the deployment an issuer of the type may use (`Name`, `Kind`, `Description`, `Types`) and nothing of their configuration | done | nothing |
| BE-13 | Done in `trustyca` (RM-011, its PLAN.md phase 14): `CA.DeleteIssuer{ID, ProjectID}`, `Admin`, removes a `Pending` issuer with its key and frees its label; since phase 18 it also removes an upstream CA (`External`) that no issuer of the organization is under | done | nothing |
| BE-14 | Done in `trustyca` (its PLAN.md phases 11 to 18): the ceremonies and the approval policy, `SignIssuerCertificate` and `Issuer.CsrSha256`, the profile catalog (`GetProfileTemplates`, `RegisterProfile{Template}`), and upstream CAs with `ImportCrl`. Stubs regenerated with `make proto` from the working tree of `trustyca` | done | nothing |
| BE-15 | Done in `trustyca` `bbcf036` (RM-015, its DESIGN.md §5.6): `CA.GetServerMetadata` (`Viewer,APIKey`, `ca:read`) returns `IssuerURLs`, the configuration `ca.issuer_urls` of the signing pod: for each of `AiaURL`, `OcspURL` and `CrlURL` a `Default` template, the `Allowed` list and a mode (`Unconfigured`, `Suggested`, `Restricted`). A list is enforced by `RegisterIssuer`, `ImportIssuer`, `UpdateIssuer` and their ceremonies; an update may keep the address an issuer has. Stubs regenerated with `make proto` | done | nothing |

The JSON route for `pb.CA` on the `wfe` that the backend plan lists as a
follow-up "for the Web UI" is not needed by this console, which calls the
CA over gRPC-Web like every other service (DESIGN.md §2.1).

## Phase 0: toolchain and repository hygiene (S)

Goal: the copied code compiles, tests run under one runner, formatting is
one style, and the generated code is reproducible.

- [x] `tsconfig.json`: `"paths": { "src/*": ["./src/*"] }`; `noImplicitOverride`
      set to `false` with a comment pointing at the protobuf-ts output (one
      TypeScript program cannot relax it for one folder). Every other strict
      flag stays on.
- [x] `libts`: `exposure.ts` and its spec deleted; `datetime.ts` rewritten
      without `moment` (local-time formatting with English month names and
      moment's relative-time thresholds, same outputs); `json/fromJson.ts`
      without `@sentry/react` (`fromJsonSafe<T>` replaces the Sentry
      variants); `Log.spec.ts` and `fromJson.spec.ts` ported to `vi.*`; the
      copied specs made strict-mode clean; `Token` takes `Date | string` and
      keeps Dates; `Log.to` takes an `ILogTarget`. Open: the helpers of
      `libts` still accept `any` by design, so `no-explicit-any` is off for
      `src/libts/**` only, until they are typed with `unknown`.
- [x] `Makefile`: `status.proto` in the `proto` target, `auth.proto` in the
      enum generation (the `IDP` names), `npm run format:fix` after
      generation; `typecheck`, `format` and `lint` targets; npm scripts
      `format`, `format:fix`, `typecheck`, and `lint` from `angular-eslint`
      (installed with `ng add`, generated code and build output ignored).
- [x] Prettier: the scaffold's `.prettierrc` for the whole tree; the copied
      folders and `rpc/enums.ts` formatted; `.prettierignore` for `protogen`,
      build output and `Documentation`.
- [x] `npm run typecheck`, `npm test`, `npm run lint`, `npm run format` and
      `npm run build` green on Node 26 (the only version installed under nvm;
      `.nvmrc` still names 22.22.3, which `nvm use` cannot select here).
- [x] Commit the scaffold additions on `dissoupov` (`450854b`, PR #2).
- [x] CI workflow (`.github/workflows/ci.yml`): `npm ci`, lint, format check,
      typecheck, test, build. Open: the `make proto && git diff --exit-code`
      step needs a checkout of `trustyca` at a pinned commit (a deploy key or
      a token for the private repository) and docker for the enum image.
- [x] `README.md` documents the dev server (`make start-sql`, `trustycasvc`,
      `TRUSTYCA_DP_SEED`), the dev root in Chrome, both session modes and the
      pinned backend commit (`f869a50`).

Verification: clean clone, `nvm use && npm ci && make proto && make test &&
npm run build` succeed; `git status` clean after `make proto`.

## Phase 1: platform and API foundation (M)

Goal: the framework-free layer is complete and tested; Angular can inject a
working transport and services against the dev server.

- [x] `src/services/runtimeConfig.ts`: `resolveRuntimeConfig(window,
      fallback)` reads `window.__TRUSTYCA_RUNTIME_CONFIG__` (`API_URL`,
      `LOGIN_RESPONSE_TYPE`) from `public/config.js`, then the Angular
      environment passed by `provideTrustyApi()`, then
      `https://localhost:8880` in bearer mode. One resolved `RuntimeConfig`
      is injected (`RUNTIME_CONFIG`) instead of global getters.
- [x] Ported `AppPlatform/PlatformInfo.ts`, `AppPlatform/AppPlatform.ts`
      (plus `redirect` and `replaceHistoryUrl`, so the login and the landing
      are testable), `storage/StorageService.ts` (keys `trustyca_*`; PKCE
      S256 with Web Crypto, `pkceChallenge` checked against an independent
      implementation; a login in progress moves with "Remember me"),
      `AppUser/AppUser.ts` (`projectId` per org, preferences per user, org
      and project, `isAdmin` from `OrgRole`, the CSRF cookie name of a cookie
      session). `AppUser` has no RxJS: `subscribe(listener)` returns the
      unsubscribe function and `AuthStore` turns it into signals.
- [x] `src/services/trustyca/rpc`: `AuthService` (providers, the authorize
      URL, exchangeCode, getUserToken, selectOrg over gRPC in bearer mode and
      `POST /v1/auth/org` in cookie mode, getCallerScope, getAllowedMethods,
      revokeToken over gRPC in bearer mode and `DELETE /pb.Auth/RevokeToken`
      in cookie mode, which also removes the cookies, so `removecookie` is
      not needed), `OrgsService`, `CaService` (the list requests and
      `PublishCrls` take the project selection when the page names no
      `ProjectID`; 60 s deadline on the key operations; `UNAVAILABLE` becomes
      `CaUnavailableError`), `CisService`, `StatusService` (`pb.Status/Version`
      over gRPC-Web, not REST: every call to the `wfe` is gRPC-Web). The
      requests are logged with `KeyPem`, `Secret`, `Request`, `AccessToken`,
      `Code` and `Verifier` redacted. The specs run the generated clients
      against `rpc/testing/fake-transport.ts`: Angular's unit-test builder
      bundles the specs and refuses `vi.mock` of project files, and the fake
      transport doubles as the contract test of DESIGN.md §14 (a renamed
      method fails a spec).
- [x] `src/app/core/api`: `tokens.ts`, `providers.ts` (`provideTrustyApi()`:
      configuration, platform, storage with the API host as prefix, user,
      transport with the device and auth interceptors, Auth, Orgs, Status),
      `ca-providers.ts` (`provideCaApi()` for CA and CIS on the lazy CA routes
      of `features/ca/ca.routes.ts`, which keeps the CA messages out of the
      initial bundle: 548 kB with them, 448 kB without), `errors.ts`
      (`toUiError`, DESIGN.md §10.4), `paged-resource.ts` (cursor paging with
      signals; the answer of a page for older params is dropped).
- [x] `src/app/core/auth/auth.store.ts`: signals over `AppUser` (`profile`,
      `token`, `isAuthenticated`, `orgId`, `orgRole`, `projectId`,
      `sessionExpired`, `callerScope`, `org`, `can(method)`), `loadSession()`
      once per org, `completeSignIn()`, `selectOrg()`, `signOut()`, and the
      expiry timer a minute before the token expires.
- [x] `provideTrustyApi(environment)` in `app.config.ts` (the log goes to
      the console in development builds); the footer shows the server build
      from `StatusService`, the first live call.
- [x] `public/config.js` is the runtime hook with an empty object; the dev
      values are in `src/environments/environment.development.ts` (bearer,
      `https://localhost:8880`) and `environment.cookie.ts` (cookie,
      `https://api.local.trustyca.io:8880`, `npm run start:cookie` on
      `https://app.local.trustyca.io:4200`). README.md has the dev root step
      for Chrome.

Verification: done on 2026-10-23 (see "Earlier implementation and verification"); unit tests for every
service and store; the server build in the footer and the calls of the
browser itself still to be watched by hand.

## Phase 2: authentication and session (M)

Goal: real sign-in replaces the preview flag; the shell shows the signed-in
user and org.

- [x] `/login`: provider buttons from `GetProviders`; email field with
      `GetProviders{Email}` for the provider of the domain (`idpuser.email`
      binds the login to that address); the `local` provider signs in the
      typed address (`local+user1@trustyca.io`); remember me; error banner
      from `?error` and `?error_description`; the session-expired notice;
      the authorize URL of DESIGN.md §4.1 with PKCE, `device_id` and `nonce`
      on the API host of the console; stores the after-auth route.
      `loginGuard` sends a signed-in user to the requested page.
- [x] `/auth/authenticated`: query and fragment; `replaceState` first; the
      code deduplicated in memory storage; `code` → `ExchangeCode` →
      `GetUserToken`; `cookie_set` → the CSRF cookie name → `GetUserToken`;
      `error` or a failed call → sign the user out and back to
      `/login?error=…`. Then `completeSignIn()`: no `OrgID` → `GetUserOrgs`
      (the profile of `GetUserToken` carries no `Orgs`) → select-org or
      noorg; `GetCallerScope` with no org role and no project role → norole;
      else the after-auth route or `/dashboard`.
- [x] `/auth/select-org` (`GetUserOrgs` with roles, `SelectOrg`; also the
      "Switch organization" of the profile menu), `/auth/noorg` (check
      again, sign out), `/auth/norole`; all on a shared `app-auth-layout`.
- [x] `authGuard` and `orgGuard` replace `previewGuard`; `PreviewSession`
      is deleted; the preview badge and "Local workspace" labels are gone.
- [x] Shell: the org and role in the sidebar and toolbar, the profile menu
      with name, email and provider, Switch organization, Sign out
      (`RevokeToken`, whatever its outcome `AppUser.logout`); the
      session-expired bar; a call refused with `UNAUTHENTICATED` signs the
      user out with the expired flag (auth interceptor).
- [x] Account page: profile, provider, session kind and expiry, the role and
      grants of the org (`GetUserMemberships`), sign out. "Sign out
      everywhere" is not offered: `RevokeToken` revokes the token of the
      call, and the server has no call that revokes every token of a user.
- [x] Tests: router harness for the redirects (unauthenticated deep link,
      after-auth route, external URL rejected, reload, signed-in login, no
      org, org switch, sign out with and without a working revoke, expired
      token, session-expired bar); `AuthService` cookie and bearer branches;
      the landing state machine with a fake `IAuthService`; the login page;
      `AuthStore`.

Verification: the sign-in, the session calls and the revoke ran against the
dev server from Node (see "Earlier implementation and verification"). By hand in a browser: sign in with
the `local` provider, land on the dashboard, reload and stay signed in
(session and remembered variants), sign out and be bounced from `/issuers`
to `/login`; the same on `https://app.local.trustyca.io:4200` in cookie mode.

## Phase 3: console shell, tenancy and shared components (M)

Goal: the org and project context is in place and every page after this one
is built from the same parts. Needs only `pb.Orgs`.

- [x] `TenantStore` (`core/tenant/tenant.store.ts`): the projects as a
      resource keyed by the org (every page of `ListProjects`, `Limit` 200,
      `Cursor` from `initial`), so an org switch reloads them and
      `invalidateProjects()` refreshes them after a mutation; the project
      selection from `AppUser` (per org) with `selectProject()`,
      `selectableProjects` (the active projects for an org-wide role, the
      granted ones for a member with project grants only, who is kept on
      one of them), `selectionLabel`, `scopeLabel()` ("Org-wide" for an
      empty `ProjectID`); the issuer labels by IKID
      (`rememberIssuerLabels()`, `issuerLabel()`), dropped on an org switch;
      `reset()`. The org (`GetOrg`) and the caller scope stay in
      `AuthStore`, which gained `switchOrg()`, `orgUpdated()` and
      `refreshOrg()`.
- [x] Shell: the org block of the sidebar opens the org switcher menu
      (`GetUserOrgs` read on first open, `SelectOrg` through
      `AuthStore.switchOrg()`, "All organizations" to `/auth/select-org`);
      the toolbar has the project selector ("All projects" only for an
      org-wide role, "Manage projects" to `/org/projects`) and the
      breadcrumb shows the org and the section. The role badge now shows
      the role: the token carries the role name (`Owner`) and the generated
      `getRoleDisplayName` knew the number only, so phase 2 showed
      "Unknown"; `enumName()` parses the names.
- [x] Navigation of DESIGN.md §7 in two groups, "Workspace" (Dashboard,
      Issuers, Certificates, Profiles, Trust anchors, Revocation, Lookup)
      and "Administration" (Organization); lazy stubs for Profiles, Trust
      anchors, Revocation and Lookup on the CA routes; an entry names the
      method it needs and hides once the caller scope denies it
      (Organization needs `GetOrg`; the Members and API keys tabs need
      `GetMembers` and `ListAPIKeys`).
- [x] Shared: `app-data-table` (projected `*appColumn` templates typed by
      `of`, rows from an array or a `PagedResource` that also drives the
      loading state, the failure and "Load more"; page size, row click,
      skeleton, empty state with an action slot, error state with Retry),
      `app-status-chip` with `status-tone.ts`, `app-pem-viewer` (copy,
      download `.pem`, block summary; DER later), `app-kv-list`,
      `app-confirm-dialog` behind `ConfirmService.confirm()` (typed
      confirmation), `NotifyService` (snackbar for `UiError` with Retry);
      pipes `enumName`, `relativeTime`, `rfc3339Date`, `expiresIn`,
      `fingerprint`, `scopeName` (`shared/pipes`, with `time.ts` helpers);
      validators `goDuration`, `oid`, `pem` and `parsePemBlocks`
      (`shared/forms/validators.ts`); `downloadText()` (`shared/files`).
- [x] Organization page (`features/org`, lazy): General (the org of the
      shell, Edit in place with `UpdateOrg` for an Admin, the server's
      refusal next to the form; Delete for an Owner with the alias typed,
      then the org selection), Projects (the list of the store, Register and
      Edit in a dialog that keeps the server's refusal, Delete with the
      alias typed; the store reloads, a deleted selection goes back to all
      projects), Members and API keys as "Coming soon" tabs for phase 8.
- [x] Tests (190, from 159): `TenantStore` (pages, selection per org, the
      project-only member, invalidation, reset, failure), `app-data-table`
      with a host and a real `pagedResource`, pipes and validators, the
      shell (navigation and its hiding, the org switch from the menu, the
      project selection per org, the project-only member), the Organization
      page (tabs per scope, edit and refusal, delete with typed
      confirmation, projects list, register, edit, delete) with the fakes
      of `test-api.ts`, which gained the org, the projects and a caller
      scope with the methods of an Owner (`callerScope()`), and run Material
      without animations (`MATERIAL_ANIMATIONS`).

Verification: switch between two orgs of the dev database and see the
project selector and the organization page follow; create and rename a
project. The calls ran from Node on 2026-10-31 (see "Earlier implementation and verification"); the
browser pass with two orgs is still to do by hand.

## Phase 4: issuers and trust anchors (L)

Goal: the CA side of the console starts. Needs the all-in-one dev process
with the `backend` listener (every `pb.CA` call is forwarded there), BE-7
verified, and BE-5 for project Admins.

- [x] Issuers list (`features/issuers/issuers.ts`): `ListIssuers{ProjectID,
      Status, Type, Limit, Cursor}` as a `pagedResource` keyed by the project
      selection, the status and type filters and the page size; label with
      the subject, type, status chip, scope, "valid until" with the expiry
      hint, CRL number; row click to the issuer page; Register and Import
      gated by `RegisterIssuer` and `ImportIssuer`; every page of issuers
      feeds `TenantStore.rememberIssuerLabels()` by the SKID of the issuer,
      the IKID the certificates it issues carry (BE-6 looks them up so).
- [x] Issuer page (`/issuers/:id`, `IssuerPage` provided on the route: one
      `GetIssuer` per ID and org, replaced by the answer of a change): header
      with the label, the subject, the status, the scope and the key
      provider; tabs Overview (identity and lifecycle, the parent linked),
      Chain (PEM viewers for the certificate, the intermediates and the root,
      a bundle download, the CSR while Pending), Profiles (rewritten in phase
      5),
      Configuration (`IssuerConfig` form, `UpdateIssuer{ID, Config,
      ProjectID}` for an Admin, read-only otherwise, a conflict shown inline).
      Actions by status, as the server transitions them: Activate (Pending),
      Archive (Active; "stops signing, CRL and OCSP go on, no way back"),
      Destroy (Archived; the label typed, "the key is destroyed, no CRL and
      no OCSP"). A change names the issuer's own `ProjectID` (BE-5). The
      Revocation tab comes with phase 7.
- [x] Register issuer stepper (`register-issuer.ts`, `register-issuer.model.ts`
      for the pure parts): scope (org-wide or a selectable project) and
      label; type; subject (`X509Subject` fields, SAN one per line); key
      (ECDSA P-256 default, P-384, RSA 2048 to 4096, the key provider);
      signing (self-signed for a Root with its CA profile; a parent among
      the Active issuers visible from the scope, read with
      `ListIssuers{ProjectID: '', Status: Active, Limit: 200}` and filtered
      to the org-wide ones and the project's; or external, which creates a Pending
      issuer); configuration (defaults copied from the parent until the form
      is touched, "Copy from parent"); review (the summary, the problems of
      `validateRegistration`, the server's refusal inline). One
      `RegisterIssuer` with the longer deadline and a progress state; an
      Active issuer opens its page, a Pending one shows its CSR with
      "Activate now".
- [x] Activate pending issuer (`activate-issuer-dialog.ts`, from the issuer
      page and the stepper result): the certificate (required), the
      intermediates and the root as `app-pem-input` (paste, file or drop);
      `ActivateIssuer{ID, Certificate, Intermediates, Root, ProjectID}`; the
      refusal stays in the dialog.
- [x] Import issuer (`import-issuer.ts`): scope, label, type, certificate,
      intermediates, root; the key as a provider URI or as PEM (a private
      key block of any flavour), marked sensitive, sent once and cleared from
      the form; the configuration; `ImportIssuer`.
- [x] Trust anchors page (`features/roots`): the org roots
      (`ListRoots{Limit: 50, Cursor}`) in one table with subject, SKID, trust,
      valid until, SHA-256, view in `app-pem-dialog`, download `.pem`;
      `RegisterRoot{Pem, Trust}` in a dialog for an Admin.
- [x] CA availability handling (DESIGN.md §2.1): `app-ca-unavailable`
      (`shared/ca-state`) replaces the table or the page on a
      `CaUnavailableError`, with the server's text and Retry; the other
      failures keep the generic states. `Operation` carries the busy state
      of register, import, activate, archive, destroy and the configuration
      save, and `app-request-error` renders the refusal next to the form, a
      conflict (`FAILED_PRECONDITION`, `ABORTED`, `ALREADY_EXISTS`) as a
      notice with the server's text. Phases 5 to 9 reuse the three.
- [x] Tests (225, from 190): the registration model (signing modes per
      type, subject required, parent required unless Root or external, the
      CA profile with a signer, the request per shape), the configuration
      model (round trip, labels, templates, durations), the pages with the
      fakes of `test-api.ts` (`FakeCaService`, `FakeCisService` in
      `testing/fake-ca.ts`): the list and its filters, the labels
      remembered, the project selection, the Viewer, the unavailable state
      and its retry; the issuer page, its tabs, Activate, Archive, Destroy
      with the typed confirmation, the project of a project issuer, the
      configuration save and a conflict inline, a Viewer, a missing issuer;
      the stepper (a parent of the org with the parent's configuration, an
      external signature and the CSR result, a self-signed Root with a
      conflict, a project member and the parents of the project); the import
      (key PEM sent once, key URI, the server's refusal); the trust anchors
      (both lists, the PEM dialog, register, the refusal, the Viewer and the
      unavailable state of the org roots alone).

Verification: the 2026-10-31 run above predates ceremonies. For a live
recheck, use the phase 12 projects and file exchange. For lifecycle tests
use a disposable issuer with no dependents.

## Phase 5: certificate profiles (M)

Goal: profiles are managed from the console. Profile methods are forwarded
like every `pb.CA` call, so the all-in-one dev process is needed; no key
operation is involved.

- [x] Profiles list (`features/profiles/profiles.ts`): `ListProfiles{ProjectID,
      IssuerLabel, Limit, Cursor}` as a `pagedResource` keyed by the project
      selection, the issuer filter and the page size. The project selection is
      the scope filter, as on the other CA lists: `ListProfilesRequest` has no
      filter for the org-wide rows alone. Register gated by `RegisterProfile`.
- [x] Profile page (`profile-details.ts`, `/profiles/:id`): the definition, the
      extensions and policies as JSON, Edit, Duplicate and Delete by `can()`.
- [x] Profile editor (`profile-editor.ts`, `profile.model.ts` for the pure parts,
      `/profiles/register` and `/profiles/:id/edit`): a form for the common
      fields, `AllowedKeyAlgorithms` of `3f181dc` included; a JSON editor for
      extensions and policies; durations, OIDs and the JSON validated in the
      fields, the Go patterns left to the server, whose refusal shows next to the
      form. `RegisterProfile` creates or replaces: an edit keeps the label and
      the scope fixed and the status of the row, and a new profile with a label
      in use in the same scope asks first. "Duplicate" pre-fills from an existing
      profile (`?from=<id>`), with an empty label. "Import file" fills the form
      from a YAML or JSON file of the `etc/dev/profiles` shape (`profile-file.ts`),
      labelled after the file; a key the shape does not have is refused, and
      nothing is sent until the user registers.
- [x] Issuer page Profiles tab links both ways (`issuer-profiles.ts`): the bound
      profiles from `ListProfiles{IssuerLabel}` (`Issuer.Profiles` is never
      filled, BE-11), the allowed labels resolved with `ListProfiles{Labels}` and
      a label no profile answers pointed out, Register with the issuer prefilled;
      the profile page lists the issuers that use it, by the rules of
      `internal/ca/registry.go`, the delegated OCSP responder included.
- [x] The save confirmation and the delete dialog note that a remote signing
      backend applies a changed profile within `ca.issuer_cache_ttl` (RM-007); the
      delete dialog names the issuers that use it as their OCSP responder, which
      cannot load without it.
- [x] Tests (316, from 226): form to `CertProfile` mapping round trip with
      every field; durations, OIDs and the JSON editor; the file import from the
      shipped shape, every field and each refusal; the list, its filter, the
      project selection, cursor paging, a Viewer and the unavailable state; the
      page, its links and a missing profile; delete with its confirmation, the
      project of the row, the responder warning and a refusal; register, replace,
      a label taken only above the project, duplicate, edit and a conflict; the
      Profiles tab. `FakeCaService` holds the profiles with the server's rules.

Verification: register the `server` template profile for the issuing CA from the
console and sign with it in phase 6. The requests ran from Node on 2026-11-09 (see
"Earlier implementation and verification"); the dev org has no issuer, so the binding to a real one, signing
and the browser pass are still to do.

## Phase 6: certificates (L)

Goal: the daily work of a tenant: find, issue, label, revoke. Every method
is forwarded to the backend; `SignCertificate` is the key operation, with
the longer deadline.

- [x] Certificates list with issuer, profile, status and expiry filters,
      newest first, cursor paging, issuer labels from the cache.
      Built as `/certificates` (`features/certificates/certificates.ts`,
      rules in `certificates.model.ts`): `ListCertificates{ProjectID, IKID,
      Profile, Status, ExpiringBefore, Limit, Cursor}` as a `pagedResource`
      keyed by the project of the toolbar, the filters and the page size.
      An expiry window (7, 30 or 90 days) is fixed when it is chosen, so
      every page has the same end, and selects Active unless a status was
      picked: the server filters on `NotAfter` alone. An Active certificate
      past its validity shows as Expired until the status task of the
      server marks it. The issuer filter offers the issuers of the scope
      that can have signed (not Pending, not upstream), the retired ones
      marked; the issuer and profile filters start again in another
      project. An issuer key of a page that the label cache does not hold
      is asked for once a visit (`ListIssuers{IKIDs}`, BE-6); a certificate
      of an issuer the organization no longer has shows the name it
      carries. A row opens the certificate. Tested with the
      fake service, which filters as the server does and whose `IKIDs` now
      match the SKID of an issuer (538 tests on 2026-12-19). The live check
      from Node signed in on 2026-12-19, but the dev database has no
      organization for `local+user1`, so no request of the list ran
      against the server; not looked at in a browser.
- [x] Certificate details with the parsed summary (client-side X.509 decode:
      subject, SAN, validity, key usages, extensions, AIA and CRL URLs),
      metadata editor (`UpdateCertificateLabel`), downloads (leaf, chain,
      bundle), live status (`CIS.GetCertificateStatus`).
      Built as `/certificates/:id` (`features/certificates/certificate-details.ts`,
      rules in `certificate-details.model.ts`), opened from a row of the list
      and from the result of the issue page. The record of `GetCertificate{ID}`
      with the issuer of the organization linked (`ListIssuers{IKIDs}`); the
      status of `CIS.GetCertificateStatus{ID}` with the time and the reason of
      a revocation, and the recorded status with a retry when the CIS does
      not answer. The label and the metadata are edited in place as
      `key=value` lines and sent with the project of the certificate. The
      server keeps the metadata when a request carries none, so the form
      refuses to empty it, and it changes the label alone when an entry
      cannot be written as a line. `shared/pki/x509.ts` reads the DER
      without a dependency: the key, the signature algorithm, the names, the
      usages, the constraints, AIA, CRL distribution points and policies; an
      extension it knows and cannot follow is named, a text that is no
      certificate is said so and the record and the file stay. It verifies
      nothing. Tested with the fakes and with certificates made by openssl
      (RSA, ECDSA, a CA; an ML-DSA root was read by hand): 569 tests on
      2026-12-19. Not run against the dev `trustycasvc`, whose database has
      no organization for `local+user1`; not looked at in a browser.
- [x] Issue certificate (`SignCertificate`): profile and issuer selection,
      resolve active profiles and issuers project-first. Exclude CA profiles.
      Send `IssuerLabel` for an allowed wildcard. Use the guide's selected
      project and replace the CLI hint with the issue page.
      CSR paste or file (PEM or DER), SAN, subject override, validity within
      the profile, label and metadata; result with downloads; the longer
      deadline and the conflict handling of phase 4.
      Built as `/certificates/issue` (`features/certificates/issue-certificate.ts`,
      rules in `issue.model.ts`): the page resolves profiles and issuers as the
      registry of the server does, shows a profile whose issuer does not sign
      as disabled with the reason, and opens from the setup guide with
      `?project=&profile=&issuer=`. A DER file is wrapped into a PEM block and
      sent as PEM. Verified with the fake service only: the verification
      below (a real request against a backend with an active issuer) is
      still to do.
- [x] Revoke dialog with the RFC 5280 reasons (without `RemoveFromCRL`),
      note, confirmation; `RevokeCertificate`.
      Built as `features/certificates/revoke-dialog.ts` (rules in
      `revoke.model.ts`), opened by Revoke on the certificate page for who
      may call `RevokeCertificate`, for a certificate that is not revoked
      (an expired one included: the server does not refuse it). The dialog
      is the confirmation: it names the certificate, says that a revocation
      is not undone and when the CRL and OCSP show it, offers the nine
      reasons with when each applies, and warns that a hold is never
      released. The note is at most 260 bytes. The request names the
      certificate by its ID and its project. A refusal stays in the dialog.
      The page then shows the revocation as it was answered, with the note,
      whatever the CIS answers after it, and asks the CIS again when the
      dialog closes. Tested with the fakes: 588 tests on 2026-12-19. Not
      run against the dev `trustycasvc`; not looked at in a browser. The
      list has no revoke action: a certificate is revoked from its page.
- [x] Lookup page (CIS): by ID, SKID, SHA-256 or issuer and serial; issuer
      chain with AIA, CRL and OCSP URLs.
      Built as `/lookup` (`features/lookup/lookup.ts`, rules in
      `lookup.model.ts`). The server compares the texts as it stored them,
      so the form turns what is typed into that: key identifiers and
      thumbprints to lowercase hexadecimal without colons, spaces or `0x`;
      a serial number to decimal, read as hexadecimal when it has `0x`, a
      colon or a letter. A lookup the server would refuse is said at its
      field and not sent. The address keeps the lookup (`?by=&q=&ikid=`),
      so a result can be linked. The result is the public view
      (`CIS.GetCertificate`) with the status now (`GetCertificateStatus`),
      what the console reads in the certificate, the issuer with its chain
      and its CRL, OCSP and CA issuers addresses (`GetIssuer{IKID}`), the
      current CRL on request (`GetCRL`), and the files. A certificate the
      caller reads in the organization (`CA.GetCertificate{ID}` answers)
      links to its record, where it is revoked.
      Tested with the fakes, which now find a certificate, an issuer and a
      CRL as the CIS does: 622 tests on 2026-12-19. Against the dev
      `trustycasvc` (read-only, as `local+user1`, who has no organization):
      the four kinds of lookup are accepted and answer NOT_FOUND, and an ID
      that is no number is INVALID_ARGUMENT as the form says. No
      certificate of that database could be named, so no result was read
      from the real server; not looked at in a browser.
- [x] Tests: filter to request mapping, `ExpiringBefore` computation,
      X.509 decode of fixtures (RSA, ECDSA, with SAN and policies), revoke
      dialog reasons, issue form with a fake service.
      In `certificates.model.spec.ts`, `shared/pki/x509.spec.ts`,
      `revoke.model.spec.ts` and `issue-certificate.spec.ts`, each with the
      spec of its page; the lookup rules in `lookup.model.spec.ts`.

Verification: generate a CSR with `openssl`, issue a certificate with the
`server` profile, find it by serial in Lookup, revoke it, see it Revoked in
the list and in `GetCertificateStatus`.

## Phase 7: revocation and CRLs (S)

Goal: CRL state is visible and publishable. `PublishCrls` is the key
operation with the longer deadline; `GetCRL` and the revoked list are plain
reads.

- [x] Revocation page: CRLs per issuer (`GetCRL`, due and overdue from the
      issuer's `CrlRenewal` and `NextUpdate`), download, publish one or all
      due (`PublishCrls`, `Force`); revoked certificates list
      (`ListRevokedCertificates`).
      Built as `/revocation` (`features/revocation/revocation.ts`, rules in
      `revocation.model.ts`). One row for each issuer that publishes a CRL
      (Active or Archived with `CrlSign`; an upstream CA, a Pending issuer
      and one without cRLSign are left out), with its current CRL: one
      `GetCRL` per issuer, NOT_FOUND meaning none yet. The state is the one
      the server counts: no CRL yet, overdue (next update not after now),
      due (within `CrlRenewal`, 12h when the settings name none), current,
      and "Issuer expired" for a certificate that has ended, which
      publishes none. The issuers are read once for the organization; a
      selected project shows the issuers of the project, which is what a
      publish for it signs. Publish on a row is forced and names the
      project of the issuer; "Publish due CRLs" is not forced and names the
      selection. One publish at a time; the CRLs are read again after
      every answer, since a scope that fails has published the others.
      The revoked certificates follow the selection and an issuer filter,
      newest revocation first, and a row opens the certificate.
      The initial bundle is 482.75 kB (was 478.50): Angular core code the
      page needs, no module of the application.
      Tested with the fakes, which now publish and list as the server
      does: 664 tests on 2026-12-19. Not run against the dev `trustycasvc`
      (no organization for `local+user1`); not looked at in a browser.
- [x] Issuer page Revocation tab reuses the same components. Separate
      imported upstream CRLs from publishable local CRLs. Exclude issuers
      without cRLSign, including the shipped STIR/SHAKEN profiles.
      Built as `/issuers/:id/revocation`
      (`features/issuers/issuer-revocation.ts`), with the rules of
      `revocation.model.ts` and the revoked table of the Revocation page,
      now `app-revoked-table` (`features/revocation/revoked-table.ts`).
      `crlSource` says where the CRL of an issuer comes from, and the tab
      follows it: an Active or Archived issuer with cRLSign has the CRL it
      signs, its state, and Publish CRL (forced, in the project of the
      issuer) unless its certificate has ended; an upstream CA has the CRL
      its tier signed, judged against the window of its row, and is told
      to import the next one, never to publish; a Destroyed issuer has its
      last CRL without a state; an issuer without cRLSign has none, no
      `GetCRL` is sent for it, and the tab says that another party signs
      the CRL. A Pending issuer has no tab. The CRL panel of an upstream
      CA moved from the Overview to this tab, so an upstream CA has three
      tabs; Import CRL stays in the heading. The revoked certificates of
      the issuer name no project and do not follow the toolbar: an
      org-wide issuer signs for every project. They are still listed for
      an issuer without cRLSign, whose certificates are revoked as any
      other, and left out for an upstream CA.
      Tested with the fakes: 709 tests on 2026-12-19. Not run against the
      dev `trustycasvc` (no organization for `local+user1`); not looked at
      in a browser.
- [x] Tests: due and overdue computation; publish request per scope (org,
      project, one issuer).
      In `revocation.model.spec.ts`, and through the page in
      `revocation.spec.ts`. The tab of the issuer page has
      `issuer-revocation.spec.ts`, and the rules of the two kinds of CRL
      are in the model spec.

Verification: revoke a certificate, publish the CRL, download it, and
verify with `openssl crl -text` that the serial is listed.

## Phase 8: organization administration (M)

Goal: members, invites and API keys are managed from the console. Needs
only `pb.Orgs`, so it can run in parallel with phases 4 to 7.

- [x] List memberships and invitations by scope and role. Add a member
      by email, role and scope. Show grant errors inline. Test existing
      members, new invitations, role restrictions and read-only access.
- [x] Change roles, remove members and delete invitations (DESIGN.md
      §8.7). Each row acts at its own scope: `ChangeMemberRole{UserID, Role,
      ProjectID}` in a dialog that keeps the refusal of the server,
      `DeleteMember{UserID, ProjectID}` and `DeleteInvite{Email, ProjectID}`
      after a confirmation. `members.model.ts` holds the rules of the server
      without Angular (`grantableRoles`, `isLastOwner`, `canManage`), and Add
      member takes its roles from it. The own grant and the last Owner have
      no action. Tested with the fake service, which keeps the last Owner as
      the server does (474 tests on 2026-12-18). Not yet run against the dev
      `trustycasvc`.
- [x] API keys tab (DESIGN.md §8.7): the list with state, scopes, expiry
      and use (`ListAPIKeys{ProjectID, Limit, Cursor}`, pages of 50, newest
      first, the project of the toolbar); Create key with the known scopes
      and the wildcards `ca:*`, `certs:*` and `*`, the organization or a
      project, and an expiry of 30 to 365 days or a date; the secret in one
      dialog that only its button closes; Delete after a confirmation.
      `api-keys.model.ts` holds the rules of the server without Angular
      (`scopeCovers`, `requestedScopes`, `apiKeyState`, the expiry), and
      `row-action.ts` the request of a row, shared with Members. An Active
      key past its expiry shows as Expired. No status filter: the server
      filters on the stored status, which an expiry does not change. Tested
      with the fake service (492 tests on 2026-12-18). Not yet run against
      the dev `trustycasvc`, and the key not yet used with
      `Auth.AuthenticateAPIKey`.
- [x] Settings page (DESIGN.md §8.8): rows per page, the format of dates
      and times (in words, in numbers, in UTC) and the project a session
      starts in, kept in the preferences of `AppUser`. A value of the person
      holds everywhere and one of the organization wins there
      (`core/preferences`: a model without Angular and the
      `PreferencesStore`). The lists take their `Limit` from it (trust
      anchors and API keys went from a fixed 50 to the preference, 25 by
      default), `formatTime` and the date pipe write the format in force, and
      `completeSignIn` opens the start project. Kept in the browser, not on
      the server. No theme: the console has one. Tested with the fakes (502
      tests on 2026-12-18); not looked at in a browser.
- [x] Tests: member actions with a fake service (`org.spec.ts`); the
      secret is in one dialog, once, and nowhere after it closes; scope
      chips; the pages, the refusals and Retry of the keys (`api-keys.spec.ts`,
      `api-keys.model.spec.ts`).

Verification: invite a new email, sign in with it through the `local`
provider, see the invite accepted and the role in the members list; create
an API key and call `Auth.AuthenticateAPIKey` with it from the CLI.

## Phase 9: dashboard (M)

Goal: the landing page reports the health of the tenant's PKI.

- [x] Tiles from the lists (DESIGN.md §9) with "100+" when `NextPage` is
      set; expiring certificates panel; pending issuers panel; CRLs due
      panel; the trust map built from `ParentID`.
      The scaffold page is replaced. The dashboard is now a route of
      `features/ca/ca.routes.ts` and its rules are `dashboard.model.ts`.
      The trust map hangs an issuer under the one `ParentID` names, or
      else under the one whose key signed it, so an issuer signed in
      another tier sits under its upstream CA; a selected project shows
      the chain above its issuers. The expiring panel lists the Active
      certificates that end within 30 days and have not ended, the soonest
      eight. A pending issuer links to its Chain tab, "Activate" for who
      may ask for the ceremony. The CRL panel publishes one CRL for who
      may, and sends an upstream CA to its import. The derived tiles count
      one first page of each list (100 rows, 500 for the expiring ones,
      a list the expiry chart shares) and say "at least" past it; they
      do not count the expired certificates, and the issuance of the last
      day and week is with the charts. Three scaffold panels are gone:
      the picture of a chain, quick access and the organization tile,
      which repeated the shell.
- [x] Charts behind a `ChartComponent` interface (SVG first; Chart.js only
      if a chart needs it).
      `shared/chart`: the interface (`chart.ts`), `BarChart` in SVG
      (`app-bar-chart`) and its layout as plain functions
      (`chart.model.ts`). No chart library was added. The dashboard has
      two charts under the trust map. "Issued per day" counts the newest
      500 records of every status by the local day of `CreatedAt`, for 14
      days; when they do not reach that far back, the days not covered in
      whole are left out and a note says so. "Expiring per week" counts
      the Active certificates that end in each of the next 13 weeks; the
      expiring panel and the derived tile now share its one list, in
      place of the two lists of 30 and 90 days. A list that went on
      writes "at least". Each chart reads a column under the pointer and
      shows as a table on request. The layout was looked at as a rendered
      image of the SVG; the page itself was not looked at in a browser.
      Tested with the fakes: 783 tests on 2026-12-19 (`chart.spec.ts`,
      and the charts in the two dashboard specs). Not run against the dev
      `trustycasvc`.
- [x] Tiles from `CA.GetSummary` (BE-4, done in `trustyca`): the issuer,
      certificate, expiring (7, 30, 90 days) and CRL counts of the org or
      of the selected project as `ProjectID`, exact, with `At` as the
      "as of" time; the derived tiles of the first bullet stay the fallback
      of a `wfe` without the method.
      One `GetSummary` a load, read again on a change of project and on
      Refresh; the time of the counts and their scope are under the tiles.
      Only `UNIMPLEMENTED` falls back to the lists: any other failure
      shows with Retry. The CRLs are read (`GetCRL` an issuer) only when
      the summary counts one to renew. A role without `GetSummary` gets
      the tiles of the lists it reads.
- [x] The recent activity panel from `Orgs.ListEvents` (BE-3, done in
      `trustyca`) and an Audit tab under Organization: newest first, the
      `Type`, `After` and `Before` filters, cursor paging, the selected
      project as `ProjectID`.
      The Audit tab is `/org/audit` (`org-audit.ts`), for a role with
      `ListEvents`; its rules are `events.model.ts`. The type filter
      offers every event type of the API in groups. The days are two date
      fields in local time: `After` is the start of the first day and
      `Before` the start of the day after the last, so both are in; a last
      day before the first sends nothing and says so. The title of an
      event links to the record it names, or to the list or tab it
      belongs to. The dashboard lists the newest eight events under the
      grid, with its own read, so it shows while the CA is not available.
      The fake of the organization service now filters events as the
      server does, and the Viewer of the specs lists events, as the API
      allows. Tested with the fakes: 810 tests on 2026-12-19
      (`events.model.spec.ts`, `org-audit.spec.ts`, the activity tests of
      `dashboard.spec.ts`). Not run against the dev `trustycasvc`, so the
      texts of real events were read in the server code only; not looked
      at in a browser.
- [x] Tests: tile derivation from fixture pages; due computations shared
      with phase 7.
      `dashboard.model.spec.ts` (the counts of the summary and of the
      lists, the tiles, the rows that need attention, the trust map) and
      `dashboard.spec.ts` (the page against the fakes, by role and by
      project). The due rule is `crlState` of `revocation.model.ts`, and
      the Revocation page reads its CRLs with the same `loadCrls`. Tested
      with the fakes: 763 tests on 2026-12-19. Not run against the dev
      `trustycasvc`; not looked at in a browser. The tests of the charts
      and of the activity panel come with those items.

Verification: an organization with a few issued, one revoked and one
expiring certificate shows the right numbers and the right "needs
attention" rows.

## Phase 10: hardening and deployment (M)

- [x] Dockerfile (node build, nginx serve), `docker-entrypoint.d` writing
      `config.js` from `TRUSTYCA_APP_*`, SPA fallback, cache headers, CSP;
      `make docker`.
      `make test-docker` builds the image and checks both session modes,
      a deep link, the headers and a missing bundle. It checks the limits
      of the API port range and retries the startup request if Docker
      resets the connection before nginx listens.
- [x] Accessibility pass: focus order in the stepper and dialogs, table
      headers, chip contrast, keyboard paging.
      Component tests cover step navigation, invalid submissions, dialog
      cancellation and confirmation, column names, Page Up and Page Down,
      Load more and retry. The seven chip tones meet 4.5:1 for text and
      3:1 for dots. Live keyboard and screen reader checks remain open.
- [x] Performance: lazy chunks per feature, bundle budgets kept, cursor
      paging only, no full-list loads: the issuer labels of a page of
      certificates come from `ListIssuers{IKIDs}` and the profiles from
      `ListProfiles{Labels}` (BE-6, done in `trustyca`), cached per key in
      `TenantStore`; the full issuer list stays for the filters and the
      trust map. The inventory renders before the lookups finish. The
      profile label links to its current definition, resolving the
      certificate's project before the org. The two list pages load their
      issuer choices on first open. The certificate profile filter follows
      a separate cursor on demand. On 2026-12-21 all 830 tests passed,
      including request and cache checks with the fake CA. The production
      build was 482.64 kB initially, with no feature pages or CA messages
      in the initial chunks. Live requests remain unverified.
- [x] Playwright smoke suite against a dev server with the `local` provider:
      sign in, select org, register issuer, register profile, issue, revoke,
      publish CRL, sign out. `npm run smoke` creates an isolated organization
      and project, executes the root and issuing CA ceremonies with `inmem`,
      and checks the revoked serial in the downloaded CRL. On 2026-12-21
      Chrome passed this flow against the Angular dev server in bearer
      and cookie modes and the production image in bearer mode with the
      local v0.1.41 backend.
- [x] Updated the [README](../README.md) and [design](DESIGN.md) and added
      the [operator guide](DEPLOYMENT.md) and [changelog](../CHANGELOG.md).

On 2026-12-21 [CI for `b3cff32`](https://github.com/effective-security/trustyca-ui/actions/runs/50894693308)
passed the clean install, lint, formatting, type checks, Playwright discovery,
832 tests and `make test-docker`. The initial production bundle was 482.64 kB.
The image served the console with only `TRUSTYCA_APP_API_URL` set in bearer
mode and with the mode explicitly set in the cookie run.

To repeat the image check, start the [image](../README.md#run-the-production-image)
on port 4200 with the local dev API, then run
`TRUSTYCA_SMOKE_URL=http://localhost:4200 npm run smoke` as described in
the [browser smoke test](../README.md#browser-smoke-test). The explicit
URL prevents Angular from starting in place of the image.

## Phase 11: tiers, ceremonies and onboarding (L)

Done (2026-12-17). Goal: an Owner of a new organization gets from nothing to a
first certificate, with the keys of the root and of the L1 CA in tiers of
their own, and no key operation without the approvals the organization asks
for. The design is DESIGN.md sections 8.1, 8.3, 8.7, 8.9 and 8.10; the server
side is `trustyca` `Documentation/design/authorities.md`.

The phase was first planned as a wizard around `RegisterIssuer` and
`ActivateIssuer` (moved here from `xpkitui`, its PLAN.md, M9.7, on 2026-12-15).
The redesign of the server replaced that plan: the server has ceremonies with
previews and approvals, a signing step for the request of another tier, a
profile catalog, and no platform issuer. So the console got pages for these,
and the wizard became a guide that reads the state and links to them.

- [x] 11.1 The stubs of `trustyca` phases 11 to 18 (`make proto`), the new
      methods in `CaService` with the deadline of a key operation where a key
      or a rehearsal is involved, the display names of the new enums.
- [x] 11.2 Ceremonies: the list `/ceremonies` and the review `/ceremonies/:id`
      with the preview, the digest, the approvals, Approve and Reject with a
      comment, Cancel, Execute (the label typed for a destruction), the result
      of a signing step with its files and SHA-256, and the record to download.
      The navigation entry.
- [x] 11.3 `shared/pki/digest.ts`: the SHA-256 of the DER of a PEM block, the
      text a person compares between two tiers, equal to the one of the server,
      `trustyca` and `xpkitui`; a digest read however it is written.
- [x] 11.4 The Register stepper on `CreateCeremony{IssuerKey}`: no platform
      parent, "in another tier" as the third way of signing, ML-DSA 44, 65 and
      87, the provider from `GetKeyProviders`, a note for the approvers, the
      links of the guide (`?type=`, `?signing=`).
- [x] 11.5 The issuer page: the request packet of a Pending issuer with
      `CsrSha256`; Activate through a ceremony, with the digest of the
      certificate compared before anything is sent; Delete of a Pending issuer;
      Destroy through a ceremony; Import with a provider URI through a
      ceremony and with a PEM key directly; the page read again when it is
      opened again.
- [x] 11.6 Sign a CA request (`/issuers/:id/sign`): the signing step of a tier
      that is an organization here, with the digest of the request compared and
      sent as `RequestSha256`.
- [x] 11.7 Upstream CAs: the status `External` in the list and its filter, the
      page with two tabs, the CRL as the organization serves it, Import CRL,
      Remove.
- [x] 11.8 The profile catalog (`/profiles/catalog`) and the copy of a template
      into the organization; the template of a profile on its page.
- [x] 11.9 The Approvals tab of the organization: the policy of the
      organization or a project, changed through a ceremony.
- [x] 11.10 Onboarding: the form that creates an organization (the no-org page
      and the selection page), and the setup guide `/issuers/setup` with its
      model (`setup.model.ts`, without Angular, with its own tests).
- [x] Tests: the models (the ceremony requests, the digests, the steps of the
      guide for each state, the policy, the catalog) and the pages against the
      fakes, which keep the rules of the server the pages rely on (the
      approvals a policy asks for, one decision a person, the digest of a
      request, a template without an issuer label); every gate of `can()`.

After an independent review of the phase (2026-12-17) the pages changed where
they disagreed with the server or lost an action:

- The copy of a catalog template asks before it replaces a profile with the
  same label in the scope, as the editor does (`replace-profile.ts`).
- A change of the approval policy is executed by an Owner: Execute needs
  `SetPolicy` too, and the page says who executes.
- The original guide used an organization overview. It identified
  open ceremonies by status and flagged retired issuers. Phase 12 adds
  project selection and updates the customer CLI examples.
- Sign CA request offers the active CA profiles of the scope of the issuer
  only; the signed files are named after the CA that was signed.
- The confirmation of an activation says that the CRLs of the upstream CAs
  are brought as files.
- Archive, Destroy, Delete and Remove on the issuer page run one at a time,
  and the digest of a pasted request or certificate is computed inside the
  request, so a double submit does nothing.
- A ceremony that expired under an open page offers nothing; a dialog closed
  without a decision reads the ceremony again.
- Labels, notes and comments are bounded in bytes of UTF-8, as on the server.
- A key URI with a PIN is not sent, and `KeyURI` is redacted in the request
  log.
- An organization that was created and could not be opened is opened by the
  second submit, not created again.
- The fakes follow the server: the requester does not reject, a policy change
  is refused to a caller that is no Owner and stays Approved, a CRL is of the
  upstream CA whose key signed it, and a Viewer has no `GetKeyProviders`.

Not built, on purpose:

- A person whose roles are granted in a project only is offered no move on a
  ceremony: the caller scope the console has is the one of the organization
  (DESIGN.md section 8.10). The CLI serves them.
- The first certificate in the console: the certificate pages are phase 6. The
  guide shows the command of the CLI until then.
- Sorting a dropped bundle into certificate, intermediates and root, and
  reading what is in a certificate: the console had no X.509 decoder (DESIGN.md
  section 8.9, S1). The preview of the ceremony is the reading of the server.
  Since phase 6 `shared/pki/x509.ts` reads an issued certificate for display;
  a dropped bundle is still not sorted.
- Registering the root above an activated issuer as a trust anchor
  automatically: anchors stay explicit, on the Trust anchors page.

Verification: the checks of the list below pass (424 tests). The same flow is
exercised against a real server by `trustyca` itself, not through the browser:
`make dev-ca` (three tiers in two organizations, with files between them) and
`make docker-citest` (`test_tiers.sh`: two instances, the root on the offline
one, ceremonies with two approvals, an upstream CRL). Still to do by hand in a
browser against the dev `trustycasvc`: sign in without an organization,
create one, follow the guide with two members and a
policy of two approvals, sign the request with a second organization, and
verify a certificate to its root with `openssl verify`.

## Phase 12 — First sign-in and CA setup by project

In progress. See [DESIGN.md §8.9](DESIGN.md#89-tiers-onboarding-and-the-setup-guide).
A new deployment has providers and templates. The customer creates the
organization, projects, profiles and authorities explicitly.

- [x] Keep a selected organization on login, including derived Viewer
      access. Without `OrgID`, distinguish existing memberships, a failed
      lookup with retry and an empty list. Preserve the OAuth description
      for `access_denied` on invitation-only deployments.
- [x] Reuse the organization form. Save the created ID before switching
      with `SelectOrg` or `POST /v1/auth/org`. Restore scope before project
      setup. Recheck membership on reload and after uncertain registration.
- [x] Offer creation or selection at `/auth/first-project`. Reread projects
      after a lost response. Persist selection in `TenantStore`, allow
      sign-out and open `/issuers/setup`. Validate names and project aliases
      at 64 UTF-8 bytes. Let the server generate an omitted alias.
- [x] Follow the toolbar project for ceremony statuses, effective policy
      and summary. Preserve the All projects overview. Link to the pending
      CSR and to open ceremonies including policy changes and CA signing.
      Review, decisions and execution stay explicit.
- [x] Distinguish parent and issuing tiers. Explain prerequisites for
      `root_ca`, `l1_ca`, `issuing_ca` and `ocsp`. Offer an intermediate
      request. Resolve active profile and issuer labels before suggesting
      `trustyca ca cert sign`. Exclude delegated responder profiles.
- [x] Automated coverage for login and lookup failure, project-only access,
      retry after failed selection, project recovery, switching tiers,
      reviewing a ceremony at one of two approvals, inactive overrides,
      wildcard bindings and the customer CLI command.
- [x] [Issuer wizard improvements](../ROADMAP.md) include scoped CA profile
      selection, profile creation, editing and template copies, plus multiple
      selection of allowed profiles across register, import and edit.
- [x] Consume the public AIA, OCSP and CDP templates from BE-15
      (DESIGN.md §8.1, "Public addresses"). `IssuerUrlOptions` asks
      `GetServerMetadata` once per form; `issuer-urls.model.ts` holds the
      rules without Angular components. Register and Import fill an address
      nobody entered with the default; an inherited, typed or emptied
      address stays, and the Configuration tab never fills one. A list is a
      choice among its templates and refuses another address before the
      request is sent, except the one the issuer has. A template on another
      host than the suggested one is pointed out, not refused. A server
      that answers `UNIMPLEMENTED` keeps the manual fields; another failure
      is shown with a retry and the fields stay usable.
- [x] Check cookie rotation on selection, recovery after a committed
      registration, two-person approval and project isolation in Chrome.
- [ ] Complete the remaining tier handoff checks below in both session
      modes and verify denial on a deployment with `auth.require_invitations`.
- [x] With phase 6, distinguish a verified TLS leaf from a nonzero summary
      count. A subordinate certificate is a record in the signing project.
      Never infer successful chain verification from `GetSummary`.
      The last step of the guide no longer follows the count. The guide
      reads the newest 50 certificate records of the scope
      (`ListCertificates`) and what each is from the certificate itself
      (`recordKind` in `setup.model.ts`, with `shared/pki/x509.ts`): a CA,
      a delegated OCSP responder, or an end-entity certificate. An issuing
      tier and the overview are done with an end-entity certificate; a
      parent tier is done with the certificate of a CA it signed. The step
      names the certificate and links to it, and says issued or signed,
      never verified: the console checks no chain, and a record does not
      say that the tier below activated its CA. Records that are not what
      the step asks for are named in its notes, as is a list that has
      older records. A caller who may not list the certificates is told
      the count and that the guide cannot tell what they are. The console
      verifies no chain; `openssl verify` stays the check of the person.
      Tested with the fakes and certificates made by openssl, a responder
      among them: 720 tests on 2026-12-19. Not run against the dev
      `trustycasvc`; not looked at in a browser.

The 2026-12-18 checks cover the guide, the first-project flow and the
public addresses with the Angular router and fake services (468 tests).
The remaining live checks for public addresses require a
`ca.issuer_urls` with an `allowed` list on the dev `trustycasvc`, a
registration whose certificates carry the expanded URLs, and the
`InvalidArgument` of the server for an address outside the list.

### Browser acceptance against the local walkthrough

The [onboarding tests](../README.md#onboarding-acceptance-tests) automate
step 1 and the root ceremony and project isolation checks of step 2. They
also check cookie rotation on the local cookie host and offer a separate
invitation-only run. On 2026-12-21 Chrome passed the open-registration
scenario against the Angular dev server in both session modes and the
production image in bearer mode. Both the browser and Angular router
tests confirmed that the second approval appears after refresh, the
Owner still has to execute, and the root stays out of the empty L1
project. The local backend allowed registration, so Playwright skipped
the invitation-only case.

Use separate sessions for Alice and Bob. Use fresh names on an existing
database and leave existing keys and organizations intact.

1. Sign in through the local provider. Create offline-org and offline-root.
   Reload during setup and verify the project is created once. Add
   offline-l1 under Projects. In Members, grant Bob Security at org scope.
   If he is invited, sign in as Bob first. With All projects
   selected, request and execute the org policy change to two approvals.
2. Follow the profile and scope table in DESIGN.md §8.9. For each offline
   operation check the preview, compare the ceremony digest in Bob's
   session, approve once, refresh Alice's guide and execute explicitly.
   Confirm the active root does not complete the empty L1 project.
3. Transfer the L1 CSR to the root project. Compare the DER SHA-256.
   Return the signed result to L1 and check a wrong certificate digest
   blocks submission. Activate with the correct files.
4. Create acme and project l2. Configure the delegated responder before
   requesting the issuing key. Sign its CSR in offline-l1. Return to
   acme to activate. Its one-approval policy still requires Execute in
   the console. Check that switching orgs clears the previous guide.
5. Bind `server` to `l2`. Generate the CSR from LOCAL_TESTING.md §8, issue
   it at `/certificates/issue` and check the downloaded chain with
   `openssl verify`. Check the certificate in Lookup, revoke it and confirm
   its serial in the CRL published from the issuer's Revocation tab.
   Separately exercise upstream CRL import with a parent whose key is
   absent from this deployment.

## Verification checklist per phase

- `npm run typecheck`, `npm run lint`, `npm run format`, `npm test` and
  `npm run build` pass; `make proto` leaves the tree unchanged.
- New services have specs that run the generated client against
  `FakeTransport`; new pages have a spec with the fake services of
  `src/app/testing/test-api.ts`; router changes have a harness test.
- Every request field the page fills is named in the page's design section;
  every action is gated by `can()` and the server's error is shown when the
  gate is bypassed.
- No token, key or secret is logged, placed in a URL, or kept beyond the
  dialog that shows it.
- The phase is exercised once against the dev `trustycasvc` as described in
  its Verification paragraph, and the backend prerequisites it used are
  recorded as done above.

## Decisions and notes

- Every call to the `wfe` is gRPC-Web, straight to the listener: porto
  handles the content type and CORS in process, so no proxy is deployed with
  the console. That includes `pb.Status` (the footer) and `pb.CA`, which
  needs no JSON route. The exceptions are not calls but the browser cookie
  model: the sign-in is a navigation to `/v1/auth/authorize`, and a cookie
  session switches org with `POST /v1/auth/org` and signs out with
  `DELETE /pb.Auth/RevokeToken`, because a gRPC response cannot replace or
  remove the HttpOnly cookie.
- Bearer `code` mode is the default session mode: no cookie is used, and
  `npm start` serves the console on `http://localhost:4200`. The cookie mode
  is a configuration of its own, `npm run start:cookie`: the console on
  `https://app.local.trustyca.io:4200` and the API on
  `https://api.local.trustyca.io:8880`, so the page and the server share the
  cookie domain `.local.trustyca.io` (README.md, "Cookie session").
- `noImplicitOverride` is disabled because of the generated code; the rest
  of the strict flags, `strictTemplates` and the Angular strict injection
  flags stay on.
- No React dependency, and none of `moment`, `crypto-es` and `@sentry/react`:
  `Intl`, Web Crypto and the console's own error reporting cover the needs.
  Error reporting with Sentry's Angular SDK (`@sentry/angular`) is an open
  item for phase 10.
- Modern Angular throughout: signals, `resource()`, standalone components
  and the new control flow. `Resource` and `StoreV2` of `secdi` become
  `resource()` and the signal stores (`AuthStore`, `TenantStore`); `AppUser`
  drops the `BehaviorSubject` and RxJS for a plain `subscribe(listener)`,
  which keeps the framework-free layer without Angular and without RxJS,
  and `AuthStore` exposes it as signals. RxJS stays where Angular's own APIs
  hand out observables (router events, the breakpoint observer), converted
  with `toSignal`.
- The console does not generate private keys in v1. Issuance takes a CSR;
  client-side key generation with Web Crypto is an open item once the
  operators ask for it.
- Awareness of the signing plane is confined to `CaService` (the deadline of
  the key operations, the `UNAVAILABLE` mapping, `ProjectID` defaults) and
  one shared unavailable-state component; pages do not know that the `wfe`
  forwards their calls.
- The CA pages are lazy routes under `features/ca/ca.routes.ts`, which
  provide `CA_SERVICE` and `CIS_SERVICE` (`provideCaApi()`); phases 4 to 7
  add their pages there, and phase 9 moved the dashboard there, as its
  tiles call the CA. Code the login loads never imports a CA module.
- Services are tested against `FakeTransport`, pages and stores against the
  fakes of `src/app/testing/test-api.ts`; `vi.mock` of project files is not
  available under Angular's unit-test builder.
- The initial bundle grew from 448 kB to 481 kB in phase 3 while the shell
  stays lazy: the generated enum tables (`rpc/enums.ts`, 9 kB) are in the
  initial chunk because `AuthService` imports the IDP names, and `enumName`
  now keeps every table alive; the rest is Angular core (`resource`,
  `contentChildren`, `model`) and the rxjs schedulers of the CDK table that
  the lazy chunks share with the initial one. Phase 10 decides between
  splitting `enums.ts` per enum in the generator and raising the budget.
- Material's stepper is not used. `MatStepper` imports `MatIcon`, whose
  registry imports `HttpClient`, and `@angular/platform-browser` then carries
  `@angular/common/http` into the initial bundle (499 kB, 1 kB under the
  warning) for icons the console draws itself. `shared/stepper` is a linear
  stepper of a hundred lines: `StepperState` (Next marks the step's form
  touched and stays while it is invalid, a passed step reopens from the
  rail) and the rail `app-stepper`; the page renders the open step. The
  initial bundle is 480 kB with it.
- The CA pages are tested with `FakeCaService` and `FakeCisService`
  (`src/app/testing/fake-ca.ts`, the issuers and the roots in memory with
  the server's rules the pages rely on) provided at the root of the TestBed:
  `provideCaApi()` reuses a service an injector above it already provides
  (`inject(CA_SERVICE, { skipSelf: true, optional: true })`), so the fakes
  reach the lazy CA routes and the route configuration stays the real one.
  `TestBed.overrideProvider` was tried first: it does not reach the
  environment injector the router creates for a route's `providers`.
- A form dialog refuses Escape and a click outside while its request is in
  flight (`disableClose` follows `Operation.busy`), so a key operation the
  server completed is not lost to the page that opened the dialog.
- A change of an issuer (`UpdateIssuer`, `ActivateIssuer`) names the
  issuer's own `ProjectID`, which is the scope a project Admin is authorized
  at (BE-5) and makes no difference for an org-wide role; the create requests
  name the scope the form chose. The actions follow the server's
  transitions (Active to Archived to Destroyed): Archive is offered to an
  Active issuer, Destroy to an Archived one, Activate to a Pending one.
- The Register stepper offers ML-DSA 44, 65 and 87 since phase 11 (`KeySpec`
  takes `Algo: ML-DSA` since `5a0e107`).
- `yaml` is the one dependency phase 5 adds: `etc/dev/profiles` is YAML with
  comments, and a subset parser of our own would misread the next file. It loads
  through a dynamic `import()` with the first YAML file, so no page pays for it.
- A pattern of a profile is a Go regular expression, which JavaScript cannot judge
  (`(?i)` at the start is valid RE2 and a `SyntaxError` in `RegExp`), so the editor
  does not validate the patterns: the server's refusal names the one that failed.
- An editor keeps `Usages` and `AllowedKeyAlgorithms` it does not know in an extra
  option group: a `mat-select` drops a value without an option on the next change,
  and a usage added to xpki must not vanish from a profile that is merely edited.
- The console asks for every key operation as a ceremony, also under a policy
  of one approval, where the server would take the direct call (phase 11). One
  path means one set of pages, one record of who did what, and no page that
  starts failing the day an Owner raises the number of approvals. The cost is
  one more click, Execute, for an organization of one person. The exception is
  the import of a key in PEM, which a ceremony never carries.
- A digest is computed in the browser (`crypto.subtle`) only to show it and to
  stop a text that is not the one the other tier showed. It is no security
  boundary: the server compares `RequestSha256` and verifies an activation.
- The state of an issuer page is provided at its route, so it outlives a
  navigation away and back. `IssuerPage.select` reads the issuer again when the
  same ID is selected, since a ceremony executed on another page changes it.
- Group-level validators do not show in a Material field: `mat-error`
  renders only while the field's own control is invalid. The conditional
  requirements of the signing step and of the import key are set on the
  controls when the mode changes (`setValidators` in an effect), not on the
  group.
- `DeleteOrg` deactivates the org while the token still names it, so the
  console opens the org selection afterwards; the next `SelectOrg` issues a
  token for another org. The server has no call that drops the org of a
  token.
