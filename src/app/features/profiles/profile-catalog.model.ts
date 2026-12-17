import type { PartialMessage } from '@protobuf-ts/runtime';
import { RegisterProfileRequest } from 'src/services/trustyca/protogen/ca';
import { CertProfile } from 'src/services/trustyca/protogen/pkix';

/** What the form that copies a template collects */
export interface AdoptValues {
  /** The scope of the copy: a project, or '' for the whole organization */
  readonly projectId: string;
  /** The label of the copy; the name of the template when empty */
  readonly label: string;
  /** The issuer that signs with the copy, or * for any issuer that allows it */
  readonly issuerLabel: string;
  /** A description of the copy; the one of the template when empty */
  readonly description: string;
  /** The validity of the copy, as a duration; the one of the template when empty */
  readonly expiry: string;
}

/** What a template is for, in a word: the kind of certificate its copy signs */
export function templateKind(t: Pick<CertProfile, 'CAConstraint'>): string {
  const ca = t.CAConstraint;
  if (!ca?.IsCA) {
    return 'End entity';
  }
  return ca.MaxPathLen < 0 ? 'CA' : `CA, path length ${ca.MaxPathLen}`;
}

/**
 * The profiles of the organization that were copied from each template, by
 * the name of the template (CertProfile.Template): what the catalog shows
 * as already adopted
 */
export function adoptedByTemplate(profiles: readonly CertProfile[]): Map<string, CertProfile[]> {
  const byTemplate = new Map<string, CertProfile[]>();
  for (const p of profiles) {
    if (p.Template) {
      byTemplate.set(p.Template, [...(byTemplate.get(p.Template) ?? []), p]);
    }
  }
  return byTemplate;
}

/**
 * RegisterProfile with a template (DESIGN.md section 8.3): the server
 * copies the template and replaces the fields the Profile sets. An empty
 * value keeps the one of the template, so only what the person changed is
 * sent; a label that is the name of the template is left to the server.
 */
export function buildAdoptRequest(
  template: Pick<CertProfile, 'Label'>,
  values: AdoptValues,
): PartialMessage<RegisterProfileRequest> {
  const label = values.label.trim();
  return {
    ProjectID: values.projectId,
    Template: template.Label,
    Profile: {
      Label: label === template.Label ? '' : label,
      IssuerLabel: values.issuerLabel.trim(),
      Description: values.description.trim(),
      Expiry: values.expiry.trim(),
    },
  };
}
