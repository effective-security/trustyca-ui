import { randomUUID } from 'node:crypto';
import { expect, test } from 'playwright/test';
import {
  adopt,
  executeApproved,
  openActiveIssuer,
  requestIssuer,
  signInLocally,
  signOut,
} from './console';

// The dev KMS emulator accepts synthetic access keys. Never supply cloud credentials.
test('an Owner creates an issuer with an organization KMS provider', async ({ page }) => {
  const id = randomUUID().slice(0, 12);
  const project = 'KMS project';
  await signInLocally(page, `provider-${id}@trustyca.io`);
  await page.locator('.org-name').fill('KMS ' + id);
  await page.locator('.create-org-button').click();
  await page.locator('.create-project input[formControlName="Name"]').fill(project);
  await page.locator('.create-project button[type="submit"]').click();
  await expect(page).toHaveURL(/\/issuers\/setup/);

  await page.goto('/org/key-providers');
  await page.getByRole('button', { name: 'Register provider' }).click();
  const form = page.locator('app-key-provider-dialog');
  await form.locator('.provider-cloud').click();
  await page.getByRole('option', { name: 'AWS KMS' }).click();
  // The form always names the role, and says so where the server does not admit one.
  await form.locator('.credential-method').click();
  const role = page.getByRole('option', { name: 'AWS IAM role' });
  await expect(role).toHaveCount(1);
  const roleOffered = (await role.getAttribute('aria-disabled')) !== 'true';
  await expect(form.getByText('AWS IAM role is not available')).toHaveCount(roleOffered ? 0 : 1);
  await page.getByRole('option', { name: 'AWS access key' }).click();
  await form.locator('input[formControlName=name]').fill('org-kms');
  await form.getByLabel('AWS region').fill('us-west-2');
  async function credentials(secret: string) {
    await form.getByLabel('Access key ID').fill('AKIACUSTOMERACME0000');
    await form.getByLabel('Secret access key').fill(secret);
    await form.locator('button[type="submit"]').click();
    await expect(form).toBeHidden();
  }
  await credentials('emulator-only');
  const provider = page.locator('section.provider');
  await expect(provider.locator('app-status-chip')).toHaveText('Pending');
  // A provider has a trust policy exactly where the deployment admits a role.
  await expect(provider.getByText('This deployment has no AWS principal')).toHaveCount(
    roleOffered ? 0 : 1,
  );
  await provider.getByRole('button', { name: 'Verify access' }).click();
  await expect(provider.locator('app-status-chip')).toHaveText('Active');
  await provider.getByRole('button', { name: 'Replace credentials' }).click();
  await credentials('emulator-only-rotated');
  await expect(provider.locator('app-status-chip')).toHaveText('Active');
  await expect(provider.locator('dt:has-text("Manufacturer") + dd')).toHaveText('AWSKMS');
  await expect(provider.locator('dt:has-text("Authority types") + dd')).toHaveText('All types');
  // The software provider of the dev configuration is shared by the deployment.
  await expect(
    page.locator('.shared-provider').filter({ hasText: 'Software' }).first(),
  ).toContainText('inmem');
  const providerID = await provider.locator('dt:has-text("Provider ID") + dd').innerText();
  expect(providerID).toBeTruthy();

  await adopt(page, project, 'root_ca', '*');
  await requestIssuer(page, project, 'kms-root', { self: true }, /^org-kms/);
  await executeApproved(page);
  await openActiveIssuer(page, 'kms-root');
  await expect(page.locator('app-issuer-overview')).toContainText(providerID);
  await page.goto('/org/key-providers');
  await provider.getByRole('button', { name: 'Delete' }).click();
  await page.locator('app-confirm-dialog .confirm-button').click();
  await expect(page.getByText(/Could not delete provider/)).toBeVisible();
  await expect(provider).toBeVisible();
  // Provider events belong to the organization: Audit lists them with a project selected too.
  await page.goto('/org/audit');
  await expect(page.locator('.project-button')).toContainText(project);
  await expect(
    page.locator('a.event-link').filter({ hasText: 'Key provider verified' }).first(),
  ).toHaveAttribute('href', '/org/key-providers');
  await signOut(page);
});
