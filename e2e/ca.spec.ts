import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { exerciseTls } from './tls';
import { expect, test } from 'playwright/test';
import {
  adopt,
  choose,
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
    await expect(page.locator('.project-label')).toContainText(project);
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

  await test.step('Renew the issuing CA and verify both generations', async () => {
    const previous = page.url();
    const oldId = new URL(previous).pathname.split('/')[2];
    await requestIssuer(page, project, issuing, { parent: root }, /^inmem/, true);
    const competingCeremony = page.url();
    await page.goto(previous);
    await requestIssuer(page, project, issuing, { parent: root }, /^inmem/, true);
    await expect(page.locator('.preview-list')).toContainText(oldId);
    await expect(page.locator('.preview-list')).toContainText('Replaced certificate SHA-256');
    await executeApproved(page);
    await openActiveIssuer(page, issuing);
    expect(new URL(page.url()).pathname.split('/')[2]).not.toBe(oldId);
    await page.goto(competingCeremony);
    await expect(page.getByText(/This issuer is no longer Active/)).toBeVisible();
    await expect(page.locator('.execute-button')).toHaveCount(0);
    await exerciseTls(page, project, issuing, 'renewed.smoke.example');
    await page.goto('/certificates');
    await page.getByRole('row').filter({ hasText: host }).click();
    await page.locator('.issuer-link').click();
    await expect(page.locator('.issuer-chips app-status-chip')).toHaveText('Archived');
    await expect(page.locator('.issuer-chips')).toContainText(oldId);
    await page.goto(previous);
    await expect(page.locator('.revoked-panel tbody')).toContainText(host);
  });

  await test.step('Sign out and verify the certificate list requires login', async () => {
    await signOut(page);
    await page.goto('/certificates');
    await expect(page).toHaveURL(/\/login(\?|$)/);
    await expect(page.locator('button[data-provider="local"]')).toBeVisible();
  });
});

test('import renewal requires a new key and archives the old root', async ({ page }) => {
  const id = randomUUID().slice(0, 12);
  await signInLocally(page, 'import-' + id + '@example.com');
  await page.locator('.org-name').fill('Import ' + id);
  await page.locator('.create-org-button').click();
  await page.locator('.create-project input[formControlName="Name"]').fill(project);
  await page.locator('.create-project button[type="submit"]').click();
  await expect(page).toHaveURL(/\/issuers\/setup/);

  const cwd = mkdtempSync(join(tmpdir(), 'trustyca-import-'));
  function key(name: string, curve = 'P-256') {
    execFileSync(
      'openssl',
      ['genpkey', '-algorithm', 'EC', '-pkeyopt', 'ec_paramgen_curve:' + curve, '-out', name],
      { cwd },
    );
    return join(cwd, name);
  }
  async function submit(privateKey: string) {
    const certificate = execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-key',
        privateKey,
        '-subj',
        '/CN=Import ' + id,
        '-days',
        '7',
        '-addext',
        'basicConstraints=critical,CA:TRUE',
        '-addext',
        'keyUsage=critical,keyCertSign,cRLSign',
      ],
      { encoding: 'utf8' },
    );
    await page.locator('.certificate-input textarea').fill(certificate);
    await page.locator('.key-input .file-input').setInputFiles(privateKey);
    await page.locator('.import-button').click();
  }
  try {
    // The address fields take their shape from the metadata of the server.
    const frame = () =>
      page.evaluate(() => new Promise((done) => requestAnimationFrame(() => done(null))));
    const settled = async (start: () => Promise<unknown>) => {
      const metadata = page.waitForResponse((r) => r.url().includes('GetServerMetadata'));
      await start();
      await metadata;
      await frame();
    };
    await settled(() => page.goto('/issuers/import'));
    await page.locator('input[formControlName="label"]').fill('import-root');
    await choose(page, '.type-select', /^Root/);
    await page.getByRole('radio', { name: 'The key in PEM' }).check();
    await expect(page.locator('.crl-url')).toContainText(/CRL/);
    // Where the server takes any address, the root gets one fixed AIA address.
    const aia = page.locator('.aia-url input');
    const fixed = (await aia.isVisible()) ? 'http://localhost:8888/v1/cert/import-' + id : '';
    if (fixed) await aia.fill(fixed);
    if (await page.locator('.ocsp-url mat-select').isVisible())
      await choose(page, '.ocsp-url mat-select', /^None/);
    else await page.locator('.ocsp-url input').clear();
    // The service imports a P-521 key and generates none: a renewal asks for its key.
    const first = key('original.pem', 'P-521');
    await submit(first);
    const status = page.locator('.issuer-chips app-status-chip');
    await expect(status).toHaveText('Active');
    const old = page.url();
    // The Renew page asks once, for its notice and for either form.
    await settled(() => page.locator('.renew-link').click());
    if (fixed) {
      // The server reports that the new issuer does not take the fixed address.
      await expect(page.locator('app-renew-issuer .uninherited')).toContainText(fixed);
    }
    await page.locator('input[formControlName="CommonName"]').fill('Import ' + id);
    await page.locator('.step-next').click();
    await expect(page.locator('.current-key')).toContainText('ECDSA P-521');
    await expect(page.locator('.current-key')).toContainText('The service makes no such key');
    await expect(page.locator('.size-select')).toContainText('ECDSA P-256');
    await page.getByRole('radio', { name: 'Import a certificate and new key' }).check();
    await page.getByRole('radio', { name: 'The key in PEM' }).check();
    await frame();
    if (fixed && (await aia.inputValue()) === fixed) {
      // The server offers no address: the form refuses the old one until another is named.
      await submit(first);
      await expect(page.locator('.aia-url mat-error')).toContainText('does not take this address');
      await aia.fill('http://localhost:8888/v1/cert/renewed-' + id + '/:ISSUER_ID');
    } else if (fixed) {
      // The form put the address the server offers in its place.
      expect(await aia.inputValue()).toContain(':ISSUER_ID');
    }
    // The address of the new issuer: the one offered, or the one entered. Neither has the old one in it.
    const named = fixed ? await aia.inputValue() : '';
    expect(named).not.toContain(fixed || 'no fixed address');
    await submit(first);
    await expect(page.locator('app-import-issuer .request-error')).toContainText(
      /new key|already registered/,
    );
    await expect(page.locator('.key-input textarea')).toHaveValue('');
    await submit(key('replacement.pem'));
    await expect(status).toHaveText('Active');
    await expect(page.locator('app-import-issuer')).toHaveCount(0);
    expect(page.url()).not.toBe(old);
    if (fixed) {
      // The request named its settings, and the server took them.
      await page.locator('.issuer-tabs').getByText('Configuration', { exact: true }).click();
      const settings = page.locator('app-issuer-configuration');
      await expect(settings).toContainText('AIA issuer URL');
      await expect(settings).toContainText(named);
      await expect(settings).not.toContainText(fixed);
    }
    await page.goto(old);
    await expect(status).toHaveText('Archived');
    await signOut(page);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
