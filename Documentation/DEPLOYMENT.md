# Deploy the Trusty CA Console

The console is a static Angular application served at the root of its own
origin. The image runs unprivileged nginx on HTTP port 8080. The browser
loads the UI from nginx and calls the Trusty CA web front end (`wfe`)
directly. The console image has no database and makes no upstream API calls.

For local development, see [Run locally](../README.md#run-locally).
For tenant setup after sign-in, see [the setup guide](DESIGN.md#89-tiers-onboarding-and-the-setup-guide).

## Prepare the two origins

For example, use `https://console.example.com` for the console and
`https://api.example.com` for the public `wfe`. Substitute your own hosts
throughout. The following settings belong to the **backend**.

1. Serve the console and API over HTTPS with certificates trusted by the
   browser. Confirm the browser can reach the API hostname. A Docker network
   alias usually resolves only inside that network.
2. Add `console.example.com` to `auth.allowed_redirect_domains`. The browser
   starts sign-in at the API's `/v1/auth/authorize` and returns to
   `https://console.example.com/auth/authenticated`. Allow this deep link
   through the console's proxy.
3. Add the exact console origin, including any nondefault port, to
   `cors.allowed_origins` on the `wfe`. Keep the gRPC-Web preflight, request
   headers and exposed response headers from the backend's
   `etc/dev/trustyca-config.yaml`. In particular, preserve `Authorization`,
   `X-Grpc-Web`, `X-Device-ID` and `X-CSRF-Token` on requests and expose
   `Grpc-Status`, `Grpc-Message` and `X-Correlation-ID` on responses.
4. Ensure the `wfe` can reach the private signing backend. Sign-in and the
   version endpoint can work even when CA operations are unavailable.
   Configure the public certificate, OCSP and CRL addresses separately under
   `ca.issuer_urls`. Changing the console's API origin does not change them.

### Choose a session mode

| Mode | What to configure |
| ---- | ----------------- |
| `code` (default) | The browser exchanges an authorization code using PKCE. The bearer token stays in the tab unless the user selects **Remember me**. Allow the authorization header on the API. |
| `cookie` | Serve both hosts under the configured `identity_map.cookies.domain` and enable credentialed CORS for the exact console origin. The API sets an HttpOnly session cookie and a readable CSRF cookie. Allow `POST /v1/auth/org` to replace both cookies and `DELETE /pb.Auth/RevokeToken` to clear them. |

Access is determined by the server's invitation policy and grants. If
`auth.require_invitations` is enabled, arrange access for the first owner
before testing sign-in. The `local+` sign-in flow is for the local dev stack.

## Build and start the image

From the repository root, build a tag you can identify later. The image
build installs dependencies from the lockfile and runs the production build.

```sh
IMAGE=trustyca-ui:$(git rev-parse --short HEAD)
make test-docker IMAGE="$IMAGE"
docker run -d --name trustyca-console -p 127.0.0.1:8080:8080 \
  -e TRUSTYCA_APP_API_URL=https://api.example.com \
  "$IMAGE"
```

This example assumes a TLS reverse proxy on the same host forwarding the
console origin to `http://127.0.0.1:8080`. For cookie mode add
`-e TRUSTYCA_APP_LOGIN_RESPONSE_TYPE=cookie` before the image argument.

| Container variable | Default | Accepted input |
| ------------------ | ------- | -------------- |
| `TRUSTYCA_APP_API_URL` | `https://localhost:8880` | Browser-facing HTTP(S) origin with a DNS name or IPv4 address and optional port 1–65535. One trailing slash is removed. Omit paths, credentials, query strings and fragments. |
| `TRUSTYCA_APP_LOGIN_RESPONSE_TYPE` | `code` | `code` or `cookie` in lowercase. |

At startup [40-config.sh](../docker/40-config.sh) writes the public
`/config.js` and an nginx include under `/tmp/trustyca`. The include sets
the API origin in the Content Security Policy (CSP). Both files must be
writable at startup. Keep secrets out of these settings. Recreate the
container to change them and reload open tabs.

## Verify a deployment

Check the public console origin through the same proxy users reach.

```sh
console=https://console.example.com
curl -fsS -D - "$console/config.js"
curl -fsSI "$console/issuers/setup"
curl -sS -o /dev/null -w '%{http_code}\n' "$console/chunk-missing.js"
```

- The first response should contain the intended `API_URL` and
  `LOGIN_RESPONSE_TYPE` with `Cache-Control: no-store`.
- The deep link should return HTML with status 200, `Cache-Control: no-cache`
  and the same API origin in CSP `connect-src`. The missing script should
  return 404. A browser refresh on an authenticated route should keep the route.
- Sign in with an authorized test account. Check the server version in the
  footer: the console needs the baseline of the [plan](PLAN.md#server-baseline-and-client-update)
  or a later server, so upgrade the server first. An earlier one does not
  list the services of key providers, and the console then offers no
  registration. Open **Issuers** to exercise the signing backend. If you have
  two organizations, switch between them and verify the selected organization
  and project after reload. Sign out and confirm that opening
  `/certificates` requires sign-in.

`make test-docker` checks the image locally using Docker and curl, including
both session configurations, invalid origins, headers and routing. It uses
no live API. To exercise issuance and revocation against a disposable local
backend, follow the [browser smoke test](../README.md#browser-smoke-test).
That test creates persistent CA records.

### Proxy and static hosting

Keep the response headers in [default.conf](../docker/default.conf) intact.
Serve `index.html` for application routes, including the authentication
callback. Missing assets must return 404. Only hashed `main`, `chunk` and
`styles` bundles receive a one-year immutable cache lifetime. Preserve the
callback query when forwarding requests and omit it from access logs.

For hosting without the image, publish `dist/trustyca-ui/browser/` at
`/` after `npm run build`. Supply [the runtime object](DESIGN.md#123-runtime-configuration)
in `config.js` and reproduce the same routing, CSP and caching rules. The
static build alone ships an empty runtime object and falls back to localhost.

## Troubleshoot and roll back

| Symptom | First check |
| ------- | ----------- |
| Container exits before serving HTTP | Inspect `docker logs trustyca-console` for an invalid origin, session mode or unwritable runtime directory. |
| Login shows **Server unreachable** | Compare the browser's `/config.js` with the API origin in CSP. Open the API's `/v1/status/version` in that browser and check DNS, TLS trust and the CORS preflight. |
| Sign-in returns `access_denied` | Check the provider, invitation expiry and active membership for the verified email. Check the redirect domain if the callback never reaches the console. |
| Cookie login or switching organizations loses the session | Check HTTPS on both hosts, the shared cookie domain, credentialed CORS, the CSRF header and whether the proxy forwards both `Set-Cookie` headers. |
| Login works but CA pages report `UNAVAILABLE` | Check the `wfe` CA service and its connection to the signing backend. |
| An old tab fails to load a lazy route after an upgrade | Reload it and check the HTML and bundle cache policies. Keep prior hashed assets available during rollout if the hosting layer supports it. |

Record the image digest and both runtime settings before an upgrade. To
roll back, redeploy the prior image with its matching settings, then repeat
the checks above. Replacing the UI leaves server-side organizations, keys,
ceremonies and revocations unchanged.
