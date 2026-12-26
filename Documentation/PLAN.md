# Trusty CA Console Execution Plan

The [roadmap](../ROADMAP.md) summarizes the open work. See the
[design](DESIGN.md) for current behavior, the [changelog](../CHANGELOG.md)
for delivered features and the [deployment guide](DEPLOYMENT.md) for setup.

## Server baseline and client update

Use `../trustyca` at `0d62708` (2026-12-26) as the tenant API baseline.
The contract is in `api/pb/protos/{ca,pkix,types}.proto`. The console calls
`pb.CA` over gRPC-Web with the organization from the session.

Follow the [generation instructions](../README.md#api-clients) after API
changes. The binary compatibility tests in `CaService.spec.ts` check
`Issuer.UnlistedURLs` as packed `IssuerURLField.Enum` values (field 29)
and what an issuer reports for its renewal: `CAProfile`, `KeySpec`,
`UninheritedURLs` and `KeySpecUnsupported` (fields 30 to 33).

## Phase 13 — Organization key providers

See the [provider controls](DESIGN.md#87-organization) and
[issuer forms](DESIGN.md#81-issuers). The server contract is in
`trustyca/Documentation/design/authorities.md` §§6.3 and 14 (RM-013).

- [ ] Verify role setup and scheduled check results on a deployment with
      `ca.org_key_providers.aws_principal` and AWS STS. Verify Google Cloud
      with a test service account. The local emulator only covers AWS
      access keys. Keep role and Google tests on fakes in local CI.
- [ ] Check the page against `ServerMetadata.OrgKeyProviders` on two more
      deployments: one with `ca.org_key_providers.enabled: false`, where
      Register provider is absent, and one with an `aws_principal`, where
      the form offers the role. The local server has providers enabled and
      no principal, and that case passed in Chrome.
- [ ] Show provider events in Audit while a project is selected. They
      belong to the organization, so the `ProjectID` of the toolbar hides
      them and a filter on the Key providers group comes back empty. Either
      list organization events for that group or say where they are.

## Phase 14 — Issuer renewal under one label

See `trustyca/Documentation/design/issuer-renewal.md` §§3–5 and 7
(RM-002, server phase 20).

- [ ] Check a provider-backed URI import with a second key under an
      existing label. Test the inherited allowed profiles and a complete
      configuration edit against a deployment with a suitable key URI.
- [ ] Check `Issuer.UninheritedURLs` for an OCSP address with the key
      identifier of the issuer, and for a server that restricts the address
      to a list without the old one. A fixed AIA address of an imported root
      passed in Chrome: the notice, the offered address in its place and the
      settings the server stored.

## Phase 15 — Unlisted issuer addresses

See `trustyca/Documentation/design/DESIGN.md` §5.6 (RM-015) and the
[issuer configuration](DESIGN.md#81-issuers).

- [ ] On a disposable deployment, register an issuer before restricting
      `ca.issuer_urls`. Exclude its address, verify the list and Configuration
      warnings survive an unrelated edit, then select a listed template
      and verify the warnings clear. Check both Active and Pending issuers.

## Phase 16 — Scope names

`Org-wide` next to a project named `Default` in one list does not say
which is the organization and which is a project. The console shows a
project by its name alone, and the setup guide prints its ID alone.

- [ ] Agree one format that shows the name and the ID of a project
      together, such as `Default (123412341)`, and that marks the
      organization choice as the organization. Record it in the
      [navigation design](DESIGN.md#8-pages) first.
- [ ] Apply it in `TenantStore.scopeLabel` and the `scopeName` pipe, so
      the project menu of the toolbar, the scope selectors of the issuer,
      profile, certificate, member and API key forms, and the scope columns
      and filters all read the same.
- [ ] Give the setup guide the project names. Its notes on issuers that
      share a label print `ProjectID` (`setup.model.ts`).

## Other open work

- [ ] **BE-11** — Resolve the server contract for `Issuer.Profiles` with the
      backend team. Continue using `ListProfiles` until the field is populated
      or removed.
- [ ] Cover delegated OCSP responder validation in the profile editor.
      Preserve drafts and show the affected issuer when a profile
      replacement or deletion would remove its responder. Test rejected
      issuer settings and a valid project-to-org profile fallback.
- [ ] Check generated clients in CI with the pinned server checkout and
      Docker enum generator.
- [ ] Replace `any` in `src/libts` with typed inputs or `unknown` and remove
      the lint exception.
- [ ] Evaluate `@sentry/angular` for error reporting with secret redaction.
- [ ] Share one warning style between the unlisted address notice, the
      blocked provider notice and `.row-hint.soon`.

Browser key generation stays deferred until operators request it.

## Verification per phase

- Test request fields and failures with `FakeTransport`, page state with
  the service fakes and navigation with the router harness. Check `can()`
  gates and server refusals. Update the relevant [page design](DESIGN.md#8-pages).
- Run `npm run typecheck`, `npm run lint`, `npm run format`, `npm test`
  and `npm run build`. Record the server revision and configuration for
  live checks and distinguish them from tests with fakes.

### Browser acceptance against the local walkthrough

Use the [smoke test](../README.md#browser-smoke-test) and
[onboarding tests](../README.md#onboarding-acceptance-tests) on a disposable
database in bearer and cookie modes. Follow `trustyca/Documentation/LOCAL_TESTING.md`
§§5–8 for the tier handoffs. Use separate sessions for the requester and
approver. Compare ceremony digests, transfer the CSR and signed chain between
tiers, then verify issuance, lookup, revocation and CRL publication. Repeat
the handoff for renewal, check both issuer IDs and compare the earlier
revocation with the archived issuer's OCSP response. Use a separate
invitation-only configuration for sign-in denial.
