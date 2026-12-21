import { execFileSync } from 'node:child_process';
import { randomUUID, X509Certificate } from 'node:crypto';
import { devNull } from 'node:os';
import { expect, test, type Page } from 'playwright/test';

const project = 'Smoke project';
const root = 'smoke-root';
const issuing = 'smoke-issuing';
const host = 'www.smoke.example';

function openssl(...args: string[]): string {
  return execFileSync('openssl', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function serverRequest(): string {
  // Only the public request enters the browser. Discard the throwaway private key.
  return openssl(
    'req',
    '-new',
    '-newkey',
    'ec',
    '-pkeyopt',
    'ec_paramgen_curve:P-256',
    '-nodes',
    '-keyout',
    devNull,
    '-subj',
    '/CN=' + host,
    '-addext',
    'subjectAltName=DNS:' + host,
  );
}

function revokedSerials(file: string): bigint[] {
  const crl = openssl('crl', '-in', file, '-noout', '-text');
  return Array.from(crl.matchAll(/Serial Number:\s*([0-9a-f]+)/gi), ([, hex]) =>
    BigInt('0x' + hex),
  );
}

async function choose(page: Page, field: string, name: RegExp) {
  await page.locator(field).click();
  await page.getByRole('option', { name }).click();
}

async function adopt(page: Page, template: string, issuer: string) {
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

async function registerIssuer(page: Page, type: 'Root' | 'Issuing') {
  const label = type === 'Root' ? root : issuing;
  await test.step(`Register and execute the key ceremony for ${label}`, async () => {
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
    if (type === 'Issuing') {
      await choose(page, '.parent-select', /^smoke-root/);
    }
    await choose(page, '.profile-select', type === 'Root' ? /^root_ca/ : /^issuing_ca/);
    await next('Configuration');
    // Keep the dev CRL distribution point. Neither CA runs an OCSP responder.
    await expect(page.locator('.crl-url input')).toHaveValue(/^https?:\/\//);
    await page.locator('.ocsp-url input').clear();
    await next('Review');
    await page.locator('.register-button').click();

    // In a fresh org the requester's approval satisfies the default policy.
    await expect(page.locator('.ceremony-note')).toContainText('Approved');
    await page.locator('.execute-button').click();
    await page.locator('app-confirm-dialog .confirm-button').click();
    await page.locator('.ceremony-note .result-link').click();
    await expect(page.locator('.issuer-heading h1')).toHaveText(label);
    await expect(page.locator('.issuer-chips app-status-chip')).toHaveText('Active');
  });
}

test('local owner issues and revokes a TLS certificate and publishes its CRL', async ({ page }) => {
  const id = randomUUID().slice(0, 12);
  const org = 'Smoke ' + id;
  const request = serverRequest();

  await test.step('Sign in locally and select a new organization and project', async () => {
    await page.goto('/login');
    await page.locator('input[type="email"]').fill(`local+smoke-${id}@trustyca.io`);
    await page.locator('button[data-provider="local"]').click();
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

  await adopt(page, 'root_ca', '*');
  await registerIssuer(page, 'Root');
  await adopt(page, 'issuing_ca', root);
  await registerIssuer(page, 'Issuing');
  await adopt(page, 'server', issuing);

  const certificate = await test.step('Issue and inspect the TLS certificate', async () => {
    await page.goto('/certificates/issue');
    await expect(page.locator('.project-select')).toContainText(project);
    await choose(page, '.profile-select', /^server/);
    await expect(page.locator('.signer-line strong')).toHaveText(issuing);
    await page.locator('.request-input textarea').fill(request);
    await page.locator('.certificate-label').fill(host);
    await page.locator('.issue-button').click();
    const pem = page.locator('.issued-certificate .pem-text');
    await expect(pem).toContainText('BEGIN CERTIFICATE');
    const leaf = new X509Certificate(await pem.innerText());
    expect(leaf.checkHost(host)).toBe(host);
    await page.locator('.open-link').click();
    await expect(page.locator('.issuer-heading h1')).toHaveText(host);
    await expect(page.locator('.issuer-chips app-status-chip')).toHaveText('Active');
    return leaf;
  });

  await test.step('Revoke the certificate and confirm the saved status', async () => {
    await page.locator('.revoke-button').click();
    await page.locator('app-revoke-dialog .revoke-confirm').click();
    const status = page.locator('.issuer-chips app-status-chip');
    await expect(status).toHaveText('Revoked');
    await page.reload();
    await expect(status).toHaveText('Revoked');
  });

  await test.step('Publish the issuer CRL and check the revoked serial', async () => {
    await page.locator('.issuer-link').click();
    await expect(page.locator('.issuer-heading h1')).toHaveText(issuing);
    await page.locator('.issuer-tabs').getByText('Revocation', { exact: true }).click();
    await expect(page.locator('.revoked-panel tbody')).toContainText(host);
    await page.locator('.publish-crl').click();
    // The previous CRL can still be on screen while the issuer reloads.
    const published = page
      .locator('mat-snack-bar-container')
      .getByText(/^CRL \S+ of smoke-issuing published$/);
    await expect(published).toBeVisible();
    const number = (await published.innerText()).trim().split(/\s+/)[1];
    await expect(page.locator('.crl-facts dd').first()).toHaveText(number);
    const downloading = page.waitForEvent('download');
    await page.locator('.crl-pem').getByRole('button', { name: 'Download' }).click();
    const file = await (await downloading).path();
    expect(revokedSerials(file)).toContain(BigInt('0x' + certificate.serialNumber));
  });

  await test.step('Sign out and verify the certificate list requires login', async () => {
    await page.locator('button[title="Open profile menu"]').click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/login(\?|$)/);
    await page.goto('/certificates');
    await expect(page).toHaveURL(/\/login(\?|$)/);
    await expect(page.locator('button[data-provider="local"]')).toBeVisible();
  });
});
