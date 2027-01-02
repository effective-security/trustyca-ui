# Trusty CA Console changelog

## Unreleased

### For organization members

- Sign in with a bearer or cookie session, create an organization and first
  project, switch organizations and set a preferred starting project.
- Use the setup guide to prepare each CA tier. Request, review, approve and
  execute ceremonies for issuer keys, CA signing, activation and policy changes.
  Follow **Back to Setup guide** to resume setup after a step.
- Enter a project name first and leave the alias blank for the server to
  generate it. Scope menus group project names under **Projects**.
- Register or import issuers, manage trust anchors, copy certificate profiles
  from the server catalog and configure public issuer URLs.
- Renew an issuer under the same label by registration, import or external
  signing. Review the prior certificate and follow older certificates to
  their archived issuer. A renewal starts from the key, CA profile and key
  provider of the current issuer, and names the addresses the new issuer
  cannot take before the form opens.
- See unlisted AIA, OCSP and CRL addresses and when the server could not
  check a page of issuers.
- Issue a certificate from a CSR, inspect its contents and status, edit labels,
  revoke certificates and publish or download CRLs.
- Review the trust map, expiry charts and pending work on the dashboard.
  Manage members, invitations, API keys and approval policies, and inspect
  organization audit events.
- Members and Audit now include organization-wide invitations and events
  when a project is selected. People with organization access can narrow
  either list to the selected project.
- Owners can manage AWS and Google Cloud key providers in Organization,
  inspect AWS trust policies and role checks, and review provider events in
  Audit. Admins can choose organization providers for issuer keys and URI imports.
  Registration offers the services and credentials that the deployment takes,
  and gives the reason where an AWS role is not available. The page shows the
  manufacturer and authority types of each provider, and lists the providers
  that the deployment shares.
- Filter Audit by withdrawn organization and project invitations.
- Destroy an issuer and leave its key with the key provider, when the provider
  refuses to remove it or is gone. The review and the execution of the ceremony
  say that the key is left.
- Tell projects and the organization apart: every scope selector, list, dialog
  and setup note shows a project as its name with its ID, such as
  `Default (123412341)`, and the organization as **Organization**.
- See which issuers depend on a delegated OCSP responder profile before you
  edit or delete it. The editor keeps your changes when the server refuses them.
- Set the shortest validity of a profile, in the editor or in an imported file.
  Issue a certificate offers the days that the profile allows.

### For operators and developers

- Deploy the production build with unprivileged nginx, runtime API and session
  settings, deep-link routing and cache headers. See the
  [deployment guide](Documentation/DEPLOYMENT.md).
- Load CA features on demand and resolve issuer and profile links for the
  visible certificate inventory by key and label.
- Run image checks with `make test-docker` and the
  [Playwright smoke test](README.md#browser-smoke-test) against a local dev
  server. The [onboarding tests](README.md#onboarding-acceptance-tests) cover
  interrupted setup, two-person approval, three-tier issuance, TLS chain
  verification, revocation, upstream CRL import and invitation-only sign-in.
  CI checks test discovery and the image without a live backend.

### Fixes

- The issuer configuration no longer has the choice to drop the extensions that a
  profile does not allow: the server refuses a request with one.
- The profile editor says when the expiry is not a minute longer than the
  backdate, which the server refuses.
- Deleting a delegated OCSP responder profile no longer warns that its issuers
  will stop: the server refuses the deletion while an issuer depends on it.
- A profile of a project is no longer named as the OCSP responder of an issuer
  of the organization.
- An Admin is no longer offered to delete the invitation of an Owner, which
  the server refuses.
- Page Down preserves the focused row's offset when fetching another page
  and stops at the last available row on a short page.
- The image rejects API ports outside 1–65535 before writing configuration.
- Image tests retry connection resets during nginx startup and report the
  expected rejection of malformed origins as a successful check.
