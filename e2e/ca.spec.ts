import { randomUUID } from 'node:crypto';
import { exerciseTls } from './tls';
import { expect, test } from 'playwright/test';
import {
  adopt,
  executeApproved,
  openActiveIssuer,
  requestIssuer,
  signInLocally,
  signOut,
} from './console';

const project = 'Smoke project';
const root = 'smoke-root';
const issuing = 'smoke-issuing';
const host = 'www.smoke.example';

test('local owner issues and revokes a TLS certificate and publishes its CRL', async ({ page }) => {
  const id = randomUUID().slice(0, 12);
  const org = 'Smoke ' + id;

  await test.step('Sign in locally and select a new organization and project', async () => {
    await signInLocally(page, `smoke-${id}@trustyca.io`);
    await expect(page.getByRole('heading', { name: 'No organization yet' })).toBeVisible();
    await page.locator('.org-name').fill(org);
    await page.locator('.create-org-button').click();
    await expect(page.locator('app-first-project .login-eyebrow')).toContainText(org);
    await page.locator('.create-project input[formControlName="Name"]').fill(project);
    await page.locator('.create-project button[type="submit"]').click();
    await expect(page).toHaveURL(/\/issuers\/setup/);

    await page.goto('/auth/select-org');
    await page.locator('.org-option').filter({ hasText: org }).click();
    await expect(page.locator('button[title="Switch organization"]')).toContainText(org);
    await expect(page.locator('.project-label')).toHaveText(project);
  });

  await adopt(page, project, 'root_ca', '*');
  await requestIssuer(page, project, root);
  await executeApproved(page);
  await openActiveIssuer(page, root);
  await adopt(page, project, 'issuing_ca', root);
  await requestIssuer(page, project, issuing, { parent: root });
  await executeApproved(page);
  await openActiveIssuer(page, issuing);
  await adopt(page, project, 'server', issuing);

  await exerciseTls(page, project, issuing, host);

  await test.step('Sign out and verify the certificate list requires login', async () => {
    await signOut(page);
    await page.goto('/certificates');
    await expect(page).toHaveURL(/\/login(\?|$)/);
    await expect(page.locator('button[data-provider="local"]')).toBeVisible();
  });
});
