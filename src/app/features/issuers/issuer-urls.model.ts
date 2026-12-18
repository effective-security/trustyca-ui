import { AbstractControl, ValidationErrors, ValidatorFn } from '@angular/forms';
import {
  IssuerURLMode_Enum,
  IssuerURLTemplates,
  IssuerURLs,
} from 'src/services/trustyca/protogen/pkix';
import { ISSUER_ID_PLACEHOLDER, IssuerConfigForm } from './issuer-config.model';

/** The URL templates of an IssuerConfig: the public addresses of an issuer */
export const URL_FIELDS = ['AiaURL', 'OcspURL', 'CrlURL'] as const;
export type UrlField = (typeof URL_FIELDS)[number];

/**
 * What the server says of each address (GetServerMetadata, DESIGN.md
 * section 8.1): the template it offers first and the ones it accepts.
 * Every address has an entry, with the templates spelled with `:ISSUER_ID`.
 */
export type IssuerUrlPolicies = Readonly<Record<UrlField, IssuerURLTemplates>>;

/** The other spelling of the placeholder the API takes: the two are one template */
const ISSUER_ID_VARIABLE = '${ISSUER_ID}';
/** Stands for the key identifier of an issuer where a template is read as a URL */
const SAMPLE_ISSUER_ID = '0123456789abcdef0123456789abcdef01234567';

/** The template trimmed, with `:ISSUER_ID` in place of `${ISSUER_ID}` */
export function normalUrlTemplate(template: string): string {
  return template.trim().replaceAll(ISSUER_ID_VARIABLE, ISSUER_ID_PLACEHOLDER);
}

/**
 * One address as the console reads it. The lists decide, as in the check
 * of the server: a list of allowed templates restricts, a default alone
 * suggests. The mode restates them, so one this console does not know
 * changes nothing here.
 */
function urlPolicy(entry: IssuerURLTemplates | undefined): IssuerURLTemplates {
  const allowed = [...new Set((entry?.Allowed ?? []).map(normalUrlTemplate).filter(Boolean))];
  const offer = normalUrlTemplate(entry?.Default ?? '');
  let mode = IssuerURLMode_Enum.Unconfigured;
  if (allowed.length > 0) {
    mode = IssuerURLMode_Enum.Restricted;
  } else if (offer) {
    mode = IssuerURLMode_Enum.Suggested;
  }
  return IssuerURLTemplates.create({ Mode: mode, Default: offer, Allowed: allowed });
}

/** The addresses of an answer; an entry the server left out configures nothing */
export function urlPolicies(urls: IssuerURLs | undefined): IssuerUrlPolicies {
  return {
    AiaURL: urlPolicy(urls?.AiaURL),
    OcspURL: urlPolicy(urls?.OcspURL),
    CrlURL: urlPolicy(urls?.CrlURL),
  };
}

/** A server that offers nothing and accepts any address: one older than the call */
export const NO_URL_POLICIES: IssuerUrlPolicies = urlPolicies(undefined);

/** True when the server accepts the listed templates only */
export function isRestricted(policy: IssuerURLTemplates | undefined): boolean {
  return !!policy && policy.Allowed.length > 0;
}

/**
 * True when the server takes the template for the address: no address at
 * all, any template without a list, a listed one, or the one the issuer
 * has (`kept`, for an update), which the server lets it keep.
 */
export function urlAccepted(
  policy: IssuerURLTemplates | undefined,
  template: string,
  kept = '',
): boolean {
  const text = template.trim();
  return (
    text === '' ||
    !isRestricted(policy) ||
    text === kept ||
    !!policy?.Allowed.includes(normalUrlTemplate(text))
  );
}

/** Valid when the server accepts the template; error `urlNotAllowed` */
export function allowedUrl(policy: IssuerURLTemplates | undefined, kept = ''): ValidatorFn {
  return (control: AbstractControl): ValidationErrors | null => {
    const v: unknown = control.value;
    return urlAccepted(policy, typeof v === 'string' ? v : '', kept)
      ? null
      : { urlNotAllowed: true };
  };
}

/** The host of a template, with its port; undefined for a text that is no URL */
export function urlHost(template: string): string | undefined {
  const text = normalUrlTemplate(template).replaceAll(ISSUER_ID_PLACEHOLDER, SAMPLE_ISSUER_ID);
  try {
    return new URL(text).host || undefined;
  } catch {
    return undefined;
  }
}

/**
 * The public host the server suggests for the address, when the template
 * names another one: the server accepts it, and the person is told. Nothing
 * for an address with a list, where the list decides.
 */
export function suggestedHost(
  policy: IssuerURLTemplates | undefined,
  template: string,
): string | undefined {
  if (!policy?.Default || isRestricted(policy) || template.trim() === '') {
    return undefined;
  }
  const offered = urlHost(policy.Default);
  const host = urlHost(template);
  return offered && host && host !== offered ? offered : undefined;
}

/** A choice of the list of an address */
export interface UrlOption {
  readonly value: string;
  /** What the second line says of it; empty for a listed template */
  readonly note: string;
}

/**
 * The choices of an address with a list: the listed templates in the order
 * of the server, then the address the issuer has and the one in the form
 * when the list does not hold them, each with what the server does with it.
 */
export function urlOptions(policy: IssuerURLTemplates, value: string, kept = ''): UrlOption[] {
  const options: UrlOption[] = policy.Allowed.map((template) => ({
    value: template,
    note: template === policy.Default ? 'Suggested by the server' : '',
  }));
  for (const text of new Set([kept, value.trim()])) {
    if (text === '' || policy.Allowed.includes(text)) {
      continue;
    }
    let note = 'Not accepted by the server';
    if (text === kept) {
      note = 'The address of the issuer; no longer listed by the server';
    } else if (urlAccepted(policy, text)) {
      note = '';
    }
    options.push({ value: text, note });
  }
  return options;
}

/**
 * Fills the addresses nobody entered with the template the server offers
 * first. A value typed, chosen or inherited stays, and so does an address
 * the person emptied.
 */
export function offerUrlDefaults(form: IssuerConfigForm, policies: IssuerUrlPolicies): void {
  for (const field of URL_FIELDS) {
    const control = form.controls[field];
    const offer = policies[field].Default;
    if (offer && control.pristine && control.value.trim() === '') {
      control.setValue(offer);
    }
  }
}
