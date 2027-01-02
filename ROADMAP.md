# Trusty CA UI roadmap

The [execution plan](Documentation/PLAN.md) tracks implementation and
acceptance checks against `trustyca` at `4b67652`.

## Validity picker

The console shows and takes a validity as the server writes it, a Go duration:
90 days is `2160h`. Create a shared component that takes an amount and a unit,
and show every validity in words.

- **Enter:** a number with a unit (minutes, hours, days, years), with common
  choices such as 90 days and 1 year. An optional field can stay empty and says
  what that means. Errors name the limit in the same words: "No longer than
  90 days".
- **Show:** "90 days" in place of `2160h` in the profile list, the profile page,
  the catalog and on the Issue page.
- **Use it for** the expiry, shortest validity and backdate of a profile, the
  validity in the dialog that copies a catalog profile, and the CRL and OCSP
  timings of an issuer. The approval policy already takes days and shows words
  (`approval-policy.model.ts`): share one implementation.
- **Keep the value:** the API and the profile files stay with Go durations. A
  value that no single unit gives, such as `1h30m`, is shown in full and is sent
  back unchanged unless the person edits it. A day is 24 hours, and a year 365
  days, as in the shipped profiles.
- **Accessible:** the amount and the unit have labels, work from the keyboard and
  fit a narrow screen.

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
