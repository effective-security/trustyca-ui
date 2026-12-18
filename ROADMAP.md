# Trusty CA UI roadmap

[PLAN.md](Documentation/PLAN.md) tracks implementation and verification.
[DESIGN.md §8.1](Documentation/DESIGN.md#81-issuers) describes the issuer wizard.

## Issuer registration

Start at `/issuers/register?type=Root`. The same controls serve intermediate
and issuing CAs where applicable.

| Work                 | Status                      | Outcome                                                                                                                                                                                                                               |
| -------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Signing profile      | Implemented                 | Choose an active CA profile in the signer's scope. Respect issuer bindings and the parent's allowed profiles. External signing needs no local choice.                                                                                 |
| Manage profiles      | Implemented                 | Add or edit a profile, or copy a template without leaving Signing. Refresh the choices after saving and keep the wizard draft.                                                                                                        |
| Allowed profiles     | Implemented                 | Select multiple wildcard profiles in Configuration. Preserve existing labels on edit and import, including labels outside the current list.                                                                                           |
| Public URL templates | Waiting for trustyca RM-015 | Populate AIA, OCSP and CRL distribution point (CDP) URLs from public templates approved by the operator. Offer alternatives when available. Keep manual entry for older deployments and preserve explicit edits and inherited values. |

After RM-015, test separate public and administrative hosts, an offline CA
publishing through an online tier, an omitted responder, and a server without
metadata. Never infer a certificate URL from the browser or API origin.
