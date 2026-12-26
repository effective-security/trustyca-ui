import { Injectable, Provider, computed, effect, inject, resource } from '@angular/core';
import { RpcError } from '@protobuf-ts/runtime-rpc';
import { IssuerConfig } from 'src/services/trustyca/protogen/pkix';
import { CA_SERVICE } from '../../core/api/tokens';
import { AuthStore } from '../../core/auth/auth.store';
import { IssuerConfigForm, urlTemplate } from './issuer-config.model';
import {
  NO_URL_POLICIES,
  URL_FIELDS,
  UninheritedAddress,
  allowedUrl,
  notUninherited,
  urlPolicies,
} from './issuer-urls.model';

/**
 * The public addresses the server offers and accepts for an issuer
 * (GetServerMetadata), one answer per form, or per page that has several
 * forms (provideIssuerUrlOptions). They are the configuration of
 * the server and nothing else: the console never derives an address from
 * its own origin or from the one of the API, which an offline tier or an
 * administrative host would get wrong.
 */
@Injectable()
export class IssuerUrlOptions {
  private readonly ca = inject(CA_SERVICE);
  private readonly session = inject(AuthStore);
  private readonly metadata = resource({
    params: () => this.session.orgId() || undefined,
    loader: async () => {
      try {
        return urlPolicies((await this.ca.getServerMetadata()).IssuerURLs);
      } catch (err) {
        // a server older than the call: the addresses are entered by hand
        if (err instanceof RpcError && err.code === 'UNIMPLEMENTED') {
          return NO_URL_POLICIES;
        }
        throw err;
      }
    },
  });
  /** What the server says of each address; undefined until it answered */
  readonly policies = computed(() =>
    this.metadata.hasValue() ? this.metadata.value() : undefined,
  );
  /** The failure of the lookup: the addresses are then entered by hand, and the server checks them */
  readonly error = this.metadata.error;

  reload(): void {
    this.metadata.reload();
  }

  /**
   * Keeps the URL controls of a form under what the server accepts, from
   * the constructor of the page: the form refuses what the request would be
   * refused for, whether or not its fields are on the screen. `kept` is the
   * configuration the issuer has, for an update, which may keep its
   * addresses. `uninherited` are the addresses of the issuer a renewal
   * replaces that the new issuer does not take.
   */
  attach(
    form: IssuerConfigForm,
    kept: () => IssuerConfig | undefined = () => undefined,
    uninherited: () => readonly UninheritedAddress[] = () => [],
  ): void {
    effect(() => {
      const policies = this.policies();
      const current = kept();
      const refused = uninherited();
      for (const field of URL_FIELDS) {
        const control = form.controls[field];
        const address = refused.find((a) => a.field === field)?.address;
        control.setValidators([
          urlTemplate(),
          allowedUrl(policies?.[field], current?.[field]),
          ...(address ? [notUninherited(address)] : []),
        ]);
        control.updateValueAndValidity();
      }
    });
  }
}

/**
 * The addresses for a form: the answer of the page around it when that page
 * asked (the Renew page, which says which addresses can be kept), or one of
 * its own.
 */
export function provideIssuerUrlOptions(): Provider {
  return {
    provide: IssuerUrlOptions,
    useFactory: () =>
      inject(IssuerUrlOptions, { skipSelf: true, optional: true }) ?? new IssuerUrlOptions(),
  };
}
