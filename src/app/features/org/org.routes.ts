import { Routes } from '@angular/router';
import { provideCaApi } from '../../core/api/ca-providers';

/**
 * The tabs of the organization page (DESIGN.md section 8.7). Approvals and
 * key providers load the CA services on their own routes.
 */
export const ORG_ROUTES: Routes = [
  {
    path: '',
    loadComponent: () => import('./organization').then((m) => m.Organization),
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'general' },
      {
        path: 'general',
        title: 'Organization · Trusty CA',
        loadComponent: () => import('./org-general').then((m) => m.OrgGeneral),
      },
      {
        path: 'projects',
        title: 'Projects · Trusty CA',
        loadComponent: () => import('./org-projects').then((m) => m.OrgProjects),
      },
      {
        path: 'members',
        title: 'Members · Trusty CA',
        loadComponent: () => import('./org-members').then((m) => m.OrgMembers),
      },
      {
        path: 'api-keys',
        title: 'API keys · Trusty CA',
        loadComponent: () => import('./org-api-keys').then((m) => m.OrgApiKeys),
      },
      {
        path: 'approvals',
        title: 'Approvals · Trusty CA',
        providers: [provideCaApi()],
        loadComponent: () => import('./org-approvals').then((m) => m.OrgApprovals),
      },
      {
        path: 'key-providers',
        title: 'Key providers · Trusty CA',
        providers: [provideCaApi()],
        loadComponent: () => import('./org-key-providers').then((m) => m.OrgKeyProviders),
      },
      {
        path: 'audit',
        title: 'Audit · Trusty CA',
        loadComponent: () => import('./org-audit').then((m) => m.OrgAudit),
      },
    ],
  },
];
