# Trusty CA UI roadmap

The [execution plan](Documentation/PLAN.md) tracks implementation and
acceptance checks against `trustyca` at `0d62708`.

## [Organization key providers](Documentation/PLAN.md#phase-13--organization-key-providers)

Check AWS trust policies, scheduled role checks and Google Cloud
access separately on deployments with the required cloud accounts.
Check the page where the deployment takes no providers and where it admits
an AWS role. Show provider events in Audit while a project is selected.

## [Issuer renewal](Documentation/PLAN.md#phase-14--issuer-renewal-under-one-label)

Check renewal with a key URI and inherited profile permissions on a
provider-backed deployment. Check an OCSP address that names the key of
the current issuer, and an address list without the old address.

## [Unlisted issuer addresses](Documentation/PLAN.md#phase-15--unlisted-issuer-addresses)

Validate warnings for existing issuer addresses across a live change to
`ca.issuer_urls`. Check that unrelated edits preserve the address and that
selecting an allowed template clears its warning.

## [Scope names](Documentation/PLAN.md#phase-16--scope-names)

Show a project by its name and ID together, and tell the organization
choice apart from a project, wherever a scope is chosen or shown.

## [Delegated OCSP responders](Documentation/PLAN.md#other-open-work)

Cover the server's protection of delegated responders when a profile is
replaced or deleted. Keep the draft available and identify the issuer
that depends on the profile.
