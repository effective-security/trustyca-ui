# Trusty CA UI roadmap

The [execution plan](Documentation/PLAN.md) tracks implementation and
acceptance checks against `trustyca` at `52b6faa`.

## [Organization key providers](Documentation/PLAN.md#phase-13--organization-key-providers)

Check AWS trust policies, scheduled role checks and Google Cloud
access separately on deployments with the required cloud accounts.

## [Issuer renewal](Documentation/PLAN.md#phase-14--issuer-renewal-under-one-label)

Check renewal with a key URI and inherited profile permissions on a
provider-backed deployment. Check an OCSP address that names the key of
the current issuer, and an address list without the old address.

## [Unlisted issuer addresses](Documentation/PLAN.md#phase-15--unlisted-issuer-addresses)

Validate warnings for existing issuer addresses across a live change to
`ca.issuer_urls`. Check that unrelated edits preserve the address and that
selecting an allowed template clears its warning.
