import { Pipe, PipeTransform, inject } from '@angular/core';
import { TenantStore } from '../../core/tenant/tenant.store';

/**
 * TenantStore.scopeLabel: the organization for an empty ProjectID, else the
 * project with its ID. Impure: the name arrives when the project list loads.
 */
@Pipe({ name: 'scopeName', pure: false })
export class ScopeNamePipe implements PipeTransform {
  private readonly tenant = inject(TenantStore);

  transform(projectId: string | null | undefined): string {
    return this.tenant.scopeLabel(projectId ?? '');
  }
}
