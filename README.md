# Trusty CA Console

The Angular Material console for members of a Trusty CA organization. Use it
to manage projects and access, approve CA operations, issue certificates
from signing requests, and publish revocation lists. The browser calls the
`trustyca` web front end (`wfe`) over gRPC-Web.

- [Develop locally](#run-locally) or [run the browser smoke test](#browser-smoke-test).
- [Deploy and troubleshoot the console](Documentation/DEPLOYMENT.md).
- [Set up a CA across tiers](Documentation/DESIGN.md#89-tiers-onboarding-and-the-setup-guide).
- Read the [design](Documentation/DESIGN.md), [execution plan](Documentation/PLAN.md)
  and [changelog](CHANGELOG.md).

## Requirements

Node.js **22.22.3+** on the Node 22 line, **24.15+** on the Node 24 line, or
**26+**, and npm. The pinned development version is in `.nvmrc`. The generated
clients are committed, so you can build and run the unit tests with this
checkout alone.

```sh
nvm install
nvm use
npm ci
npm test
```

## Run locally

### 1. The server

If the local `trustycasvc` is already running, skip to the
[console](#2-the-console-bearer-session-default). Otherwise follow
`Documentation/LOCAL_TESTING.md` in the sibling `trustyca` checkout.
For a fresh development environment, run these commands from `../trustyca`.

```sh
make gen_test_certs start-localstack  # first setup
make start-sql-dev                    # persistent dev database on 55433
make build
export TRUSTYCA_DP_SEED="${TRUSTYCA_DP_SEED:-testseed}"
bin/trustycasvc --cfg-override trustyca-config.dev.yaml
```

The override selects the dev database. The base configuration uses the
unit-test database on 55432, which the backend tests can recreate. Keep
`TRUSTYCA_DP_SEED` consistent across restarts so the service can read existing
software keys. The dev default `testseed` is for local testing only.

Check the web front end from a second terminal. The all-in-one process also
runs the signing backend and the public AIA listener.

```sh
curl -fsS --cacert ~/.trustyca/certs/trusty_infra_root.pem https://localhost:8880/v1/status/version
```

For manual browser testing, trust the local infrastructure root that signed
the server certificate. Import your dev stack's
`~/.trustyca/certs/trusty_infra_root.pem` into the test browser's trusted
authorities. Open <https://localhost:8880/v1/status/version> in that browser
to check TLS before signing in. This root belongs to the development
infrastructure and is separate from the CAs you create in the console.

### 2. The console, bearer session (default)

```sh
npm start
```

Open <http://localhost:4200>. Type `local+user1@trustyca.io` and choose
**Continue with a local account** to sign in as `user1@trustyca.io` without
an external identity provider. The server accepts pending invitations and
selects the first accessible organization. With no memberships, create an
organization and your first project. An invitation-only deployment may deny
sign-in. **Remember me** keeps the bearer token in local storage instead of
session storage. **Sign out** revokes it.

Open **Issuers → Setup guide** (`/issuers/setup`) and select the project for
each tier. Follow the [three-tier walkthrough](Documentation/DESIGN.md#89-tiers-onboarding-and-the-setup-guide).
After a ceremony has enough approvals, an authorized user must still choose
**Execute**. The guide distinguishes CA and end-entity records. Verify the
resulting chain separately.

Once an issuing CA has a `server` profile, generate a request in a fresh
directory. Keep the private key on the requesting machine. Paste or upload
only `server.csr` under **Certificates → Issue certificate**.

```sh
openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes \
  -keyout server.key -out server.csr -subj "/CN=server.acme.test" \
  -addext "subjectAltName=DNS:server.acme.test"
```

### 3. The console, cookie session

The cookie session keeps the token in the HttpOnly cookie of the server on the
cookie domain `.local.trustyca.io`, so the console and the API must both be
served from hosts under it, over https:

```sh
# /etc/hosts
127.0.0.1 app.local.trustyca.io api.local.trustyca.io
```

```sh
npm run start:cookie
```

Open <https://app.local.trustyca.io:4200> in the test browser. Angular
generates a self-signed certificate for the dev server. The `cookie` configuration
(`src/environments/environment.cookie.ts`) points the console at
`https://api.local.trustyca.io:8880` with `LOGIN_RESPONSE_TYPE` `cookie`. The
server certificate must name `api.local.trustyca.io`. For older dev stacks,
see “Web UI sessions” in the `trustyca` README to reissue the server certificate.

### Configuration

`public/config.js` is loaded before the bundle and sets
`window.__TRUSTYCA_RUNTIME_CONFIG__`. The container generates its own copy
at startup from `TRUSTYCA_APP_API_URL` and `TRUSTYCA_APP_LOGIN_RESPONSE_TYPE`.
An empty object falls back to `src/environments/environment.development.ts`
for `npm start` and `environment.cookie.ts` for `npm run start:cookie`.
The production build defaults to `https://localhost:8880` in bearer mode.

## Run the production image

Stop the Angular dev server first if it occupies port 4200.

```sh
make docker
docker run --rm -p 127.0.0.1:4200:8080 \
  -e TRUSTYCA_APP_API_URL=https://localhost:8880 trustyca-ui:local
```

Open <http://localhost:4200>. This uses the production build with the local
API. Only Docker and Make are needed to build the image. The unprivileged
nginx process serves the console on port 8080. The browser connects directly
to the API.

Bearer mode (`code`) is the default. For `TRUSTYCA_APP_LOGIN_RESPONSE_TYPE=cookie`,
terminate TLS in front of nginx and use the shared cookie domain described
above. Recreate the container to change either setting. Both values are public
and appear in `/config.js`.

Use `make docker IMAGE=registry.example.com/trustyca-ui:dev` to choose a tag.
See the [deployment guide](Documentation/DEPLOYMENT.md) for API origin rules,
redirects, CORS, proxy settings, verification and rollback.

## Browser smoke test

Use the all-in-one dev server above with its default profiles, approval policy,
and `inmem` key provider. Install OpenSSL with `req -addext` support on your
PATH. After `npm ci`, run the following from the console checkout.

```sh
npx playwright install chromium
npm run smoke
```

Playwright starts Angular or reuses the console at `http://localhost:4200`.
To test the running Docker image without starting Angular, run
`TRUSTYCA_SMOKE_URL=http://localhost:4200 npm run smoke`. To use an installed
Google Chrome, skip the Chromium download and set `TRUSTYCA_SMOKE_CHANNEL=chrome`.

Use a disposable dev database. Each test signs in with a unique `local+` email
and leaves its user, organization, project and CA records there. The smoke
test issues and revokes TLS certificates before and after issuer renewal.
It checks the downloaded CRLs, the link to the archived issuer and access
after sign-out. The renewal starts from the key and CA profile the server
reports for the current issuer. A second test imports a P-521 root with one
fixed AIA address, checks that its renewal asks for a key and names that
address, checks rejection of key reuse and renews it with a new key. It
removes the temporary OpenSSL files on exit.
The test browser accepts the dev server's local TLS certificate.
For cookie mode, start `npm run start:cookie` separately and run
`TRUSTYCA_SMOKE_URL=https://app.local.trustyca.io:4200 npm run smoke`.

## Onboarding acceptance tests

Use the same local Playwright setup and disposable backend as the smoke
test. Install OpenSSL with support for `req -addext`, `verify`, `ocsp` and
`ca -gencrl`. Use the dev issuer URL templates for AIA, OCSP and CRLs.
The OCSP check only contacts `http://localhost:8888/v1/ocspi/:ISSUER_ID`.

With open registration, the tests exercise two workflows.

- Alice recovers interrupted organization selection and a lost project
  response. She grants Bob **Security** and sets a two-approval policy.
  They compare ceremony digests and exchange CSRs and signed certificates
  across three CA tiers in two organizations. OpenSSL verifies the issued
  TLS chain against the original root. The test checks public URLs, Lookup,
  revocation, the published CRL and dashboard expiry counts. A second
  handoff renews the issuing CA. The test checks which issuer signed
  before, during and after activation. OpenSSL checks the archived
  issuer's OCSP response for the revoked certificate.
- A temporary OpenSSL parent signs a separate intermediate and publishes
  a CRL. The test imports that CRL in the console and checks it after a
  reload. The parent key stays in a temporary directory removed after signing.

The development database retains the new users, organizations, projects,
policies, profiles, authorities, certificates and CRLs.

```sh
# Bearer session with the default dev server
npm run acceptance

# Cookie session with npm run start:cookie already running
TRUSTYCA_SMOKE_URL=https://app.local.trustyca.io:4200 npm run acceptance
```

The cookie run also checks that selecting the organization replaces both
the session and CSRF cookies. To check denial on a separate local backend
already configured with `auth.require_invitations: true`, run the following
against a console pointed at that backend.

```sh
TRUSTYCA_REQUIRE_INVITATIONS=true npm run acceptance
```

The flag selects the uninvited sign-in test and skips open registration.
It does not change the backend. Set `TRUSTYCA_SMOKE_URL` as above to run
this check in cookie mode. See the [browser walkthrough](Documentation/PLAN.md#browser-acceptance-against-the-local-walkthrough)
for the handoff between tiers.

## Organization key provider acceptance

Use the [local browser setup](#browser-smoke-test) with the dev KMS emulator,
open registration and `ca.org_key_providers.enabled`. Run
`npx playwright test e2e/key-providers.spec.ts`. The test uses synthetic AWS
access keys, verifies and replaces credentials, creates a root issuer in
the provider, and checks that deletion is refused while the key is in use.
It follows the provider's audit event back to the Key providers tab, and
checks that the form marks the AWS role as not available exactly where the
provider gets no trust policy. It leaves a fresh organization, provider, project, profile and
issuer in the disposable environment. The emulator has no STS. AWS roles and Google Cloud
are covered by component tests with fakes.

## Scripts

```sh
npm run build       # production output: dist/trustyca-ui/browser
npm test            # Vitest unit and component tests, once
npm run test:watch  # development test watcher
npx playwright test --list  # discover all browser tests without starting a browser or backend
npm run smoke       # Playwright against the dev backend
npm run acceptance  # onboarding or invitation denial against the local backend
npm run lint        # angular-eslint
npm run format      # Prettier check (format:fix writes)
npm run typecheck   # tsc over the app and the specs
make lint           # lint, format and typecheck together
make test-docker    # build and check both image configurations with Docker and curl
```

## Project structure

```text
docker/               nginx configuration, startup script and image checks
e2e/                  Playwright CA lifecycle and onboarding tests
public/
  brand/              SVG mark and full wordmark
  config.js           runtime configuration, rewritten by the container
src/app/
  core/
    api/              DI tokens, provideTrustyApi(), provideCaApi(), error mapping, paged resource
    auth/             AuthStore (signals), guards, return URL rules
    tenant/           TenantStore: projects, project selection, issuer labels of the org
  layout/             console shell: navigation, org switcher, project selector, profile menu, session bar
  features/
    auth/             landing, org selection, organization and first-project setup
    login/            providers, email sign-in, remember me
    ca/               lazy routes of the CA pages, with the CA services
    org/              General, Projects, Members, API keys, Approvals, Audit
    dashboard/ issuers/ ceremonies/ certificates/ profiles/ roots/ revocation/ lookup/
    account/ settings/
  shared/             brand, SVG icons, page heading, empty state, data table, status chip,
                      PEM viewer, key-value list, confirm dialog, notify (snackbar), pipes, validators
  testing/            fakes of the services for the specs
src/environments/     build-time fallback of the runtime configuration
src/libts/            framework-free utilities: logging, JSON, strings, dates, storage
src/models/           Token and UserInfo models
src/types/            interfaces shared by the layers (IAppUser, IAppPlatform, ...)
src/services/         framework-free: runtimeConfig, AppPlatform, AppUser, storage
src/services/trustyca/
  protogen/           generated protobuf messages and gRPC-Web clients (make proto)
  rpc/                AuthService, OrgsService, CaService, CisService, StatusService;
                      enums.ts is generated; testing/ holds the FakeTransport of the specs
  transport.ts        the gRPC-Web transport and its auth and device interceptors
src/styles.scss       Material theme and shared presentation styles
```

Nothing under `src/services`, `src/models`, `src/types` and `src/libts` imports
Angular: that layer is shared with a future mobile shell. Pages inject the
`I*Service` interfaces through the tokens of `core/api/tokens.ts`.

## API clients

Regenerate clients when the public protos change. The [server baseline](Documentation/PLAN.md)
includes `CA.GetServerMetadata`. Start with a clean working tree and Docker
running. The Makefile looks in `../trustyca` by default.

```sh
make proto TRUSTYCA_PROJ=/path/to/trustyca
git status --short
make lint
npm test
```

`make proto` replaces `src/services/trustyca/protogen` using `@protobuf-ts/protoc`.
The `config.protocVersion` field in `package.json` pins the compiler to
reproduce the checked-in files. The `effectivesecurity/protoc-gen-go` image
writes display names to
`src/services/trustyca/rpc/enums.ts`, then `npm run format:fix` formats the
repository. Review the diff and commit generated changes together. Avoid
hand edits to either output.

Most API calls use gRPC-Web. A cookie session uses `POST /v1/auth/org` to
switch organizations and `DELETE /pb.Auth/RevokeToken` to sign out. These
REST endpoints replace or remove the HttpOnly cookie. Sign-in starts with
a browser navigation to `/v1/auth/authorize`.
