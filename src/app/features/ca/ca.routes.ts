import { Routes } from '@angular/router';
import { provideCaApi } from '../../core/api/ca-providers';
import { IssuerPage } from '../issuers/issuer-page';

/**
 * The CA pages of the console shell. Their services, and with them the CA
 * messages, load with the first CA page.
 */
export const CA_ROUTES: Routes = [
  {
    path: '',
    providers: [provideCaApi()],
    children: [
      {
        path: 'dashboard',
        title: 'Dashboard · Trusty CA',
        loadComponent: () => import('../dashboard/dashboard').then((m) => m.Dashboard),
      },
      {
        path: 'issuers',
        title: 'Issuers · Trusty CA',
        loadComponent: () => import('../issuers/issuers').then((m) => m.Issuers),
      },
      {
        path: 'issuers/setup',
        title: 'Setup guide · Trusty CA',
        loadComponent: () => import('../issuers/setup-guide').then((m) => m.SetupGuide),
      },
      {
        path: 'issuers/register',
        title: 'Register issuer · Trusty CA',
        loadComponent: () => import('../issuers/register-issuer').then((m) => m.RegisterIssuer),
      },
      {
        path: 'issuers/import',
        title: 'Import issuer · Trusty CA',
        loadComponent: () => import('../issuers/import-issuer').then((m) => m.ImportIssuer),
      },
      {
        path: 'issuers/:id',
        title: 'Issuer · Trusty CA',
        providers: [IssuerPage],
        loadComponent: () => import('../issuers/issuer-details').then((m) => m.IssuerDetails),
        children: [
          { path: '', pathMatch: 'full', redirectTo: 'overview' },
          {
            path: 'overview',
            loadComponent: () => import('../issuers/issuer-overview').then((m) => m.IssuerOverview),
          },
          {
            path: 'chain',
            loadComponent: () => import('../issuers/issuer-chain').then((m) => m.IssuerChain),
          },
          {
            path: 'profiles',
            loadComponent: () => import('../issuers/issuer-profiles').then((m) => m.IssuerProfiles),
          },
          {
            path: 'revocation',
            loadComponent: () =>
              import('../issuers/issuer-revocation').then((m) => m.IssuerRevocation),
          },
          {
            path: 'configuration',
            loadComponent: () =>
              import('../issuers/issuer-configuration').then((m) => m.IssuerConfiguration),
          },
          {
            path: 'renew',
            title: 'Renew issuer · Trusty CA',
            loadComponent: () => import('../issuers/renew-issuer').then((m) => m.RenewIssuer),
          },
          {
            path: 'sign',
            title: 'Sign CA request · Trusty CA',
            loadComponent: () => import('../issuers/sign-request').then((m) => m.SignRequest),
          },
        ],
      },
      {
        path: 'ceremonies',
        title: 'Ceremonies · Trusty CA',
        loadComponent: () => import('../ceremonies/ceremonies').then((m) => m.Ceremonies),
      },
      {
        path: 'ceremonies/:id',
        title: 'Ceremony · Trusty CA',
        loadComponent: () =>
          import('../ceremonies/ceremony-details').then((m) => m.CeremonyDetails),
      },
      {
        path: 'certificates',
        title: 'Certificates · Trusty CA',
        loadComponent: () => import('../certificates/certificates').then((m) => m.Certificates),
      },
      {
        path: 'certificates/issue',
        title: 'Issue certificate · Trusty CA',
        loadComponent: () =>
          import('../certificates/issue-certificate').then((m) => m.IssueCertificate),
      },
      {
        path: 'certificates/:id',
        title: 'Certificate · Trusty CA',
        loadComponent: () =>
          import('../certificates/certificate-details').then((m) => m.CertificateDetails),
      },
      {
        path: 'profiles',
        title: 'Profiles · Trusty CA',
        loadComponent: () => import('../profiles/profiles').then((m) => m.Profiles),
      },
      {
        path: 'profiles/catalog',
        title: 'Profile catalog · Trusty CA',
        loadComponent: () => import('../profiles/profile-catalog').then((m) => m.ProfileCatalog),
      },
      {
        path: 'profiles/register',
        title: 'Register profile · Trusty CA',
        loadComponent: () => import('../profiles/profile-editor').then((m) => m.ProfileEditor),
      },
      {
        path: 'profiles/:id',
        title: 'Profile · Trusty CA',
        loadComponent: () => import('../profiles/profile-details').then((m) => m.ProfileDetails),
      },
      {
        path: 'profiles/:id/edit',
        title: 'Edit profile · Trusty CA',
        loadComponent: () => import('../profiles/profile-editor').then((m) => m.ProfileEditor),
      },
      {
        path: 'roots',
        title: 'Trust anchors · Trusty CA',
        loadComponent: () => import('../roots/roots').then((m) => m.Roots),
      },
      {
        path: 'revocation',
        title: 'Revocation · Trusty CA',
        loadComponent: () => import('../revocation/revocation').then((m) => m.Revocation),
      },
      {
        path: 'lookup',
        title: 'Lookup · Trusty CA',
        loadComponent: () => import('../lookup/lookup').then((m) => m.Lookup),
      },
    ],
  },
];
