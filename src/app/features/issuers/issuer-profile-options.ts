import { Injectable, computed, inject, resource } from '@angular/core';
import { CA_SERVICE } from '../../core/api/tokens';
import { AuthStore } from '../../core/auth/auth.store';
import { loadProfiles } from '../profiles/profile.model';

/** One catalog per form so Signing and Configuration see the same saved profiles. */
@Injectable()
export class IssuerProfileOptions {
  private readonly ca = inject(CA_SERVICE);
  private readonly session = inject(AuthStore);
  readonly profiles = resource({
    params: () => this.session.orgId() || undefined,
    loader: () => loadProfiles(this.ca, { ProjectID: '' }),
  });
  readonly rows = computed(() => (this.profiles.hasValue() ? this.profiles.value() : []));
}
