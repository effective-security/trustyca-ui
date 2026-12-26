import { computed, inject, signal } from '@angular/core';
import { TenantStore } from '../../core/tenant/tenant.store';

/** Members and Audit include org-wide records unless the reader narrows the list. */
export class OrgListScope {
  private readonly tenant = inject(TenantStore);
  readonly projectOnly = signal(false);
  readonly canFilter = computed(() => this.tenant.hasOrgWideRole() && !!this.tenant.projectId());
  readonly filtered = computed(() => this.canFilter() && this.projectOnly());
  readonly projectId = computed(() =>
    this.tenant.hasOrgWideRole() && !this.projectOnly() ? '' : this.tenant.projectId(),
  );
}
