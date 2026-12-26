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

type Signing = { parent: string } | { external: 'Intermediate' | 'Issuing' } | { self: true };

export async function requestIssuer(
  page: Page,
  project: string,
  label: string,
  signing: Signing = { self: true },
  provider = /^inmem/,
  renew = false,
) {
  const type = 'external' in signing ? signing.external : 'parent' in signing ? 'Issuing' : 'Root';
  return test.step(`Request the key ceremony for ${label}`, async () => {
    async function next(title: string) {
      await page.locator('.step-next').click();
      await expect(page.locator('.step-title')).toHaveText(title);
    }

    if (renew) {
      await page.locator('.renew-link').click();
      await expect(page.locator('.step-title')).toHaveText('Subject');
    } else {
      await page.goto('/issuers/register?type=' + type);
      await expect(page.locator('.scope-select')).toContainText(project);
      await page.locator('input[formControlName="label"]').fill(label);
      await next('Type');
      await next('Subject');
    }
    await page.locator('input[formControlName="CommonName"]').fill(label);
    await page.locator('input[formControlName="Organisation"]').fill(project);
    await next('Key');
    // A renewal starts in the provider that holds the current key, and from that key.
    if (renew) {
      await expect(page.locator('.provider-select')).toContainText(provider);
      await expect(page.locator('.current-key')).toContainText('The new key starts from it');
    }
    await choose(page, '.provider-select', provider);
    await next('Signing');
    if ('external' in signing) {
      await page.getByRole('radio', { name: /In another tier/ }).check();
    } else {
      if ('parent' in signing) await choose(page, '.parent-select', signing.parent);
      const profile = type === 'Root' ? 'root_ca' : 'issuing_ca';
      // The server reports the CA profile that signed the current certificate.
      if (renew) await expect(page.locator('.profile-select')).toContainText(profile);
      await choose(page, '.profile-select', new RegExp('^' + profile));
    }
    await next('Configuration');
    // The dev server may restrict public addresses to a list of templates.
    const address = (field: string) =>
      page
        .locator(field)
        .locator('input, mat-select')
        .evaluate((el) => (el instanceof HTMLInputElement ? el.value : el.textContent.trim()));
    await expect.poll(() => address('.crl-url')).toMatch(/^https?:\/\//);
    const templates: string[] = [];
    if (renew) {
      await expect(page.locator('app-renew-issuer')).toContainText('inherit settings');
    } else if ('external' in signing && signing.external === 'Issuing') {
      await page.locator('input[formControlName="DelegatedOcspProfile"]').fill('ocsp');
      await choose(page, '.allowed-select', /^ocsp$/);
      await page.keyboard.press('Escape');
      for (const field of ['.aia-url', '.ocsp-url', '.crl-url']) {
        const template = await address(field);
        expect(template).toContain(':ISSUER_ID');
        templates.push(template);
      }
    } else if (await page.locator('.ocsp-url mat-select').isVisible()) {
      await choose(page, '.ocsp-url mat-select', /^None/);
    } else {
      await page.locator('.ocsp-url input').clear();
    }
    await next('Review');
    await page.locator('.register-button').click();

    await expect(page.locator('.ceremony-digest')).toBeVisible();
    if (renew && 'external' in signing) {
      // The key of a Pending issuer replaces nothing: its ceremony names the Active issuer.
      await expect(page.locator('.preview-list')).toContainText('Active issuer when requested');
      await expect(page.locator('.renews')).toContainText('The ceremony replaces nothing');
    }
    return templates;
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

export async function download(page: Page, viewer: string) {
  const downloading = page.waitForEvent('download');
  await page.locator(viewer).getByRole('button', { name: 'Download' }).click();
  return (await downloading).path();
}
