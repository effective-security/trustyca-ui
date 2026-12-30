import {
  KeyProviderCloud_Enum as Cloud,
  KeyProviderCredentialForm_Enum as CredentialForm,
  OrgKeyProvider,
} from 'src/services/trustyca/protogen/pkix';
import { OrgKeyProviderOption } from 'src/services/trustyca/protogen/ca';

/**
 * What an organization can register as a key provider, without Angular
 * (DESIGN.md section 8.7): the entries of `ServerMetadata.OrgKeyProviders`
 * with the names of the console, and what the deployment does not take with
 * its reason.
 */

export interface CredentialChoice {
  readonly form: CredentialForm;
  readonly label: string;
  /** Why the deployment does not take the form; '' when it does */
  readonly unavailable: string;
}

export interface CloudChoice {
  readonly cloud: Cloud;
  readonly label: string;
  /** The forms the deployment takes in its order, then those it does not take */
  readonly credentials: readonly CredentialChoice[];
}

interface KnownCloud {
  readonly cloud: Cloud;
  readonly label: string;
  readonly forms: readonly CredentialForm[];
}

/** The clouds the console has a form for, with the credentials to prefer first */
const CLOUDS: readonly KnownCloud[] = [
  {
    cloud: Cloud.AWS,
    label: 'AWS KMS',
    forms: [CredentialForm.Role, CredentialForm.AccessKey],
  },
  {
    cloud: Cloud.GCP,
    label: 'Google Cloud KMS',
    forms: [CredentialForm.ServiceAccountKey],
  },
];

const LABELS: Partial<Record<CredentialForm, string>> = {
  [CredentialForm.Role]: 'AWS IAM role',
  [CredentialForm.AccessKey]: 'AWS access key',
  [CredentialForm.ServiceAccountKey]: 'Google Cloud service account',
};

const NO_PRINCIPAL = 'The operator of this deployment has not configured an AWS principal.';
const NOT_TAKEN = 'This deployment does not take it.';

function cloudChoice(known: KnownCloud, taken: readonly CredentialForm[]): CloudChoice {
  const offered = taken.filter((form) => known.forms.includes(form));
  const missing = known.forms.filter((form) => !offered.includes(form));
  return {
    cloud: known.cloud,
    label: known.label,
    credentials: [...offered, ...missing].map((form) => ({
      form,
      label: LABELS[form] ?? '',
      unavailable: offered.includes(form)
        ? ''
        : form === CredentialForm.Role && offered.length
          ? NO_PRINCIPAL
          : NOT_TAKEN,
    })),
  };
}

/** The name of the cloud of a provider */
export function cloudLabel(cloud: Cloud): string {
  return CLOUDS.find((c) => c.cloud === cloud)?.label ?? 'Unknown cloud';
}

/**
 * What a registration offers: the entries of the server in their order. A
 * cloud the console has no form for is left out. Everything the console knows
 * when the server did not say (undefined): it refuses what it does not take.
 */
export function registrationChoices(options?: readonly OrgKeyProviderOption[]): CloudChoice[] {
  if (!options) {
    return CLOUDS.map((known) => cloudChoice(known, known.forms));
  }
  return options.flatMap((option) => {
    const known = CLOUDS.find((c) => c.cloud === option.Cloud);
    return known ? [cloudChoice(known, option.Forms)] : [];
  });
}

/**
 * The credentials that a registered provider can be given. A role needs the
 * trust policy of the provider: without one the deployment has no principal.
 * Undefined for a cloud the console does not know.
 */
export function replacementChoice(
  provider: OrgKeyProvider,
  options?: readonly OrgKeyProviderOption[],
): CloudChoice | undefined {
  const known = CLOUDS.find((c) => c.cloud === provider.Cloud);
  if (!known) return undefined;
  const taken = options
    ? (options.find((o) => o.Cloud === provider.Cloud)?.Forms ?? [])
    : known.forms;
  return cloudChoice(
    known,
    taken.filter((form) => form !== CredentialForm.Role || !!provider.TrustPolicy),
  );
}

/**
 * Why a registered provider can be given no credentials at all; '' when it
 * can. There is nothing to ask in a form then.
 */
export function noCredentials(
  provider: OrgKeyProvider,
  options?: readonly OrgKeyProviderOption[],
): string {
  const choice = replacementChoice(provider, options);
  if (!choice) return 'This console cannot set the credentials of this cloud.';
  return choice.credentials.every((c) => c.unavailable)
    ? `This deployment takes no credentials for ${choice.label}.`
    : '';
}

/** The form a provider has now; undefined before it has any, and where there is one form only */
function currentForm(provider?: OrgKeyProvider | null): CredentialForm | undefined {
  if (provider?.Cloud !== Cloud.AWS || !provider.Identity) return undefined;
  return provider.Identity.startsWith('arn:') ? CredentialForm.Role : CredentialForm.AccessKey;
}

/** The form to start with: the one a provider has now, or the first the deployment takes */
export function firstCredentials(
  choice: CloudChoice | undefined,
  provider?: OrgKeyProvider | null,
): CredentialForm {
  const available = choice?.credentials.filter((c) => !c.unavailable).map((c) => c.form) ?? [];
  const current = currentForm(provider);
  if (current !== undefined && available.includes(current)) return current;
  return available[0] ?? CredentialForm.Unknown;
}
