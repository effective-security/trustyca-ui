# Trusty CA UI roadmap

[PLAN.md](Documentation/PLAN.md) tracks implementation and verification.
[DESIGN.md §8.1](Documentation/DESIGN.md#81-issuers) describes the issuer wizard.

## Issuer registration

Start at `/issuers/register?type=Root`. The same controls serve intermediate
and issuing CAs where applicable.

| Work                 | Status      | Outcome                                                                                                                                                                                                                                               |
| -------------------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Signing profile      | Implemented | Choose an active CA profile in the signer's scope. Respect issuer bindings and the parent's allowed profiles. External signing needs no local choice.                                                                                                 |
| Manage profiles      | Implemented | Add or edit a profile, or copy a template without leaving Signing. Refresh the choices after saving and keep the wizard draft.                                                                                                                        |
| Allowed profiles     | Implemented | Select multiple wildcard profiles in Configuration. Preserve existing labels on edit and import, including labels outside the current list.                                                                                                           |
| Public URL templates | Implemented | Populate AIA, OCSP and CRL distribution point (CDP) URLs from the public templates of `GetServerMetadata` (trustyca RM-015). Offer the listed alternatives. Keep manual entry for older deployments and preserve explicit edits and inherited values. |

The specs cover a public host that is neither the console nor the API (the
case of an offline CA publishing through an online tier), an omitted
responder, a list of allowed templates and a server without metadata. Still
to check in a browser: `ca.issuer_urls` of a live deployment with an `allowed`
list, and the refusal of the server for an address outside it. Never infer a
certificate URL from the browser or API origin.
