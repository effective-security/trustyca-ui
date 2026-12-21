import { expect, test, type Page } from 'playwright/test';

export async function signInLocally(page: Page, email: string) {
  await page.goto('/login');
  await page.locator('input[type="email"]').fill('local+' + email);
  await page.locator('button[data-provider="local"]').click();
}

export async function signOut(page: Page) {
  await page.locator('button[title="Open profile menu"]').click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login(\?|$)/);
}

export async function choose(page: Page, field: string, name: string | RegExp) {
  await page.locator(field).click();
  await page.getByRole('option', { name }).click();
}

export async function adopt(page: Page, project: string, template: string, issuer: string) {
  await test.step(`Register the ${template} profile`, async () => {
    await page.goto('/profiles/catalog');
    const row = page.locator('.template-row').filter({
      has: page.getByRole('heading', { name: template, exact: true }),
    });
    await row.locator('.adopt-button').click();
    const dialog = page.locator('app-adopt-profile-dialog');
    await expect(dialog.locator('.scope-select')).toContainText(project);
    await expect(dialog.locator('.label-input')).toHaveValue(template);
    await dialog.locator('.issuer-input').fill(issuer);
    await dialog.locator('.adopt-submit').click();
    await expect(page.locator('.profile-page h1')).toHaveText(template);
  });
}

export async function requestIssuer(page: Page, project: string, label: string, parent?: string) {
  const type = parent ? 'Issuing' : 'Root';
  await test.step(`Request the key ceremony for ${label}`, async () => {
    async function next(title: string) {
      await page.locator('.step-next').click();
      await expect(page.locator('.step-title')).toHaveText(title);
    }

    await page.goto('/issuers/register?type=' + type);
    await expect(page.locator('.scope-select')).toContainText(project);
    await page.locator('input[formControlName="label"]').fill(label);
    await next('Type');
    await next('Subject');
    await page.locator('input[formControlName="CommonName"]').fill(label);
    await page.locator('input[formControlName="Organisation"]').fill(project);
    await next('Key');
    await choose(page, '.provider-select', /^inmem/);
    await next('Signing');
    if (parent) {
      await choose(page, '.parent-select', parent);
    }
    await choose(page, '.profile-select', type === 'Root' ? /^root_ca/ : /^issuing_ca/);
    await next('Configuration');
    // Keep the dev CRL distribution point. Neither CA runs an OCSP responder.
    await expect(page.locator('.crl-url input')).toHaveValue(/^https?:\/\//);
    await page.locator('.ocsp-url input').clear();
    await next('Review');
    await page.locator('.register-button').click();

    await expect(page.locator('.ceremony-digest')).toBeVisible();
  });
}

export async function executeApproved(page: Page) {
  await expect(page.locator('.ceremony-note')).toContainText('Approved');
  await page.locator('.execute-button').click();
  await page.locator('app-confirm-dialog .confirm-button').click();
  await expect(page.locator('.ceremony-note')).toContainText('Executed by');
}

export async function openActiveIssuer(page: Page, label: string) {
  await page.locator('.ceremony-note .result-link').click();
  await expect(page.locator('.issuer-heading h1')).toHaveText(label);
  await expect(page.locator('.issuer-chips app-status-chip')).toHaveText('Active');
}
