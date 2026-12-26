import { Router } from '@angular/router';

export const SETUP_ROUTE = '/issuers/setup';
export const SETUP_RETURN = { return: 'setup' } as const;

/** Carry only the known guide marker through tabs and form submissions. */
export function setupReturn(router: Router) {
  const url = router.lastSuccessfulNavigation()?.finalUrl;
  return url?.queryParams['return'] === SETUP_RETURN.return ? SETUP_RETURN : undefined;
}
