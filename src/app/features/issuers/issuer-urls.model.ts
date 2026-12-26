import { AbstractControl, ValidationErrors, ValidatorFn } from '@angular/forms';
import {
  Issuer,
  IssuerStatus_Enum,
  IssuerURLField_Enum,
  IssuerURLMode_Enum,
  IssuerURLTemplates,
  IssuerURLs,
} from 'src/services/trustyca/protogen/pkix';
import { ISSUER_ID_PLACEHOLDER, IssuerConfigForm } from './issuer-config.model';

/** The URL templates of an IssuerConfig: the public addresses of an issuer */
export const URL_FIELDS = ['AiaURL', 'OcspURL', 'CrlURL'] as const;
export type UrlField = (typeof URL_FIELDS)[number];

const URL_NAMES = { AiaURL: 'AIA', OcspURL: 'OCSP', CrlURL: 'CRL' };

/** The server reports UnlistedURLs for the issuers that sign, now or once activated. */
export function reportsAddresses(issuer: Pick<Issuer, 'Status'>): boolean {
  return issuer.Status === IssuerStatus_Enum.Active || issuer.Status === IssuerStatus_Enum.Pending;
}

export function unlistedAddresses(issuer: Issuer) {
  if (!reportsAddresses(issuer)) return [];
  return URL_FIELDS.filter((field) => issuer.UnlistedURLs.includes(IssuerURLField_Enum[field])).map(
    (field) => ({ name: URL_NAMES[field], address: issuer.Config?.[field] ?? '' }),
  );
}

/** An address of an Active issuer that a new issuer with its label does not take */
export interface UninheritedAddress {
  readonly field: UrlField;
  readonly name: string;
  readonly address: string;
  /** Why the server does not copy it */
  readonly reason: string;
}

/**
 * The addresses a renewal has to name (Issuer.UninheritedURLs): the server
 * refuses a request without a Config while the Active issuer has one.
 */
export function uninheritedAddresses(
  issuer: Pick<Issuer, 'UninheritedURLs' | 'Config'>,
): UninheritedAddress[] {
  return URL_FIELDS.filter((field) =>
    issuer.UninheritedURLs.includes(IssuerURLField_Enum[field]),
  ).map((field) => ({
    field,
    name: URL_NAMES[field],
    address: issuer.Config?.[field] ?? '',
    reason:
      field === 'OcspURL'
        ? 'it has the key identifier of the current issuer and answers for that issuer only'
        : 'it is one fixed address without ' +
          ISSUER_ID_PLACEHOLDER +
          ', where the certificates of the new issuer would find those of the current key',
  }));
}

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
 * One address as the console reads it. The mode Restricted of the server
 * stands, whatever its list: with no template in it the server accepts no
 * address at all. A list restricts under any other mode too, which is what
 * the check of the server does and what an answer with a mode this console
 * does not know falls back on; without a list a default suggests. The
 * default of a restricted address is offered only when the list holds it,
 * so nothing is filled in that would then be refused.
 */
function urlPolicy(entry: IssuerURLTemplates | undefined): IssuerURLTemplates {
  const allowed = [...new Set((entry?.Allowed ?? []).map(normalUrlTemplate).filter(Boolean))];
  let offer = normalUrlTemplate(entry?.Default ?? '');
  let mode = IssuerURLMode_Enum.Unconfigured;
  if (entry?.Mode === IssuerURLMode_Enum.Restricted || allowed.length > 0) {
    mode = IssuerURLMode_Enum.Restricted;
    if (!allowed.includes(offer)) {
      offer = '';
    }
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

/**
 * True when the server accepts the listed templates only, or no address:
 * by its mode, and by a list under a mode that does not say so
 */
export function isRestricted(policy: IssuerURLTemplates | undefined): boolean {
  return !!policy && (policy.Mode === IssuerURLMode_Enum.Restricted || policy.Allowed.length > 0);
}

/**
 * True when the server takes the template for the address: no address at
 * all, any template of an address that is not restricted, a listed one, or
 * the one the issuer has (`kept`, for an update), which the server lets it
 * keep. A restricted address without a list takes none but the one kept.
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

/**
 * Valid when the address is not the one of the current issuer that a new
 * issuer does not take; no address is valid. Error `urlUninherited`.
 */
export function notUninherited(address: string): ValidatorFn {
  const refused = normalUrlTemplate(address);
  return (control: AbstractControl): ValidationErrors | null => {
    const v: unknown = control.value;
    return refused !== '' && typeof v === 'string' && normalUrlTemplate(v) === refused
      ? { urlUninherited: true }
      : null;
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
 * for a restricted address, where the list decides.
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
 * The choices of a restricted address: the listed templates in the order
 * of the server (none, when it accepts no address), then the address the issuer has and the one in the form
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

/**
 * Puts the template the server offers first in place of an address the new
 * issuer does not take, while the field still has that address. The change
 * counts as an edit, so the request sends the configuration. An address
 * without an offer stays, and the form refuses it until the person names
 * another or chooses to keep it.
 */
export function replaceUninherited(
  form: IssuerConfigForm,
  policies: IssuerUrlPolicies,
  addresses: readonly UninheritedAddress[],
): void {
  for (const { field, address } of addresses) {
    const control = form.controls[field];
    const offer = policies[field].Default;
    const kept = normalUrlTemplate(control.value) === normalUrlTemplate(address);
    if (offer && kept && offer !== normalUrlTemplate(address)) {
      control.setValue(offer);
      control.markAsDirty();
    }
  }
}

/**
 * The addresses among them that a request can name: the server checks the
 * settings of a new issuer against the list of the deployment, with no
 * exception for the address of the issuer it replaces. Without an answer of
 * the server (undefined) all of them count, and the server checks.
 */
export function keepableAddresses(
  policies: IssuerUrlPolicies | undefined,
  addresses: readonly UninheritedAddress[],
): UninheritedAddress[] {
  return addresses.filter((a) => !policies || urlAccepted(policies[a.field], a.address));
}

/**
 * Puts the addresses of the current issuer back where the offer of the
 * server took their place: the person chose to keep them. What the person
 * entered stays, and so does the offer for an address the deployment no
 * longer allows.
 */
export function restoreUninherited(
  form: IssuerConfigForm,
  policies: IssuerUrlPolicies,
  addresses: readonly UninheritedAddress[],
): void {
  for (const { field, address } of keepableAddresses(policies, addresses)) {
    const control = form.controls[field];
    const offer = policies[field].Default;
    if (
      offer &&
      normalUrlTemplate(control.value) === offer &&
      offer !== normalUrlTemplate(address)
    ) {
      control.setValue(address);
      control.markAsDirty();
    }
  }
}
