import { execFileSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { devNull } from 'node:os';
import { expect, test, type Page } from 'playwright/test';
import { choose, download } from './console';

function openssl(...args: string[]): string {
  return execFileSync('openssl', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function serverRequest(host: string): string {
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

export async function issue(
  page: Page,
  project: string,
  issuing: string,
  host: string,
  until?: string,
) {
  const request = serverRequest(host);

  await page.goto('/certificates/issue');
  await expect(page.locator('.project-select')).toContainText(project);
  await choose(page, '.profile-select', /^server/);
  await expect(page.locator('.signer-line strong')).toHaveText(issuing);
  await page.locator('.request-input textarea').fill(request);
  await page.locator('.certificate-label').fill(host);
  if (until) await page.locator('.not-after').fill(until);
  await page.locator('.issue-button').click();
  const pem = page.locator('.issued-certificate .pem-text');
  await expect(pem).toContainText('BEGIN CERTIFICATE');
  const leaf = new X509Certificate(await pem.innerText());
  expect(leaf.checkHost(host)).toBe(host);
  return leaf;
}

export async function exerciseTls(
  page: Page,
  project: string,
  issuing: string,
  host: string,
  verification?: { trustAnchor: string; templates: string[] },
) {
  let issuerKey = '';
  let verified: { file: string; chain: string; trustAnchor: string } | undefined;
  const certificate = await test.step('Issue and inspect the TLS certificate', async () => {
    const leaf = await issue(page, project, issuing, host);
    if (verification) {
      const file = await download(page, '.issued-certificate');
      const chain = await download(page, '.issued-chain');
      verified = { file, chain, trustAnchor: verification.trustAnchor };
      openssl(
        'verify',
        '-purpose',
        'sslserver',
        '-verify_hostname',
        host,
        '-CAfile',
        verification.trustAnchor,
        '-untrusted',
        chain,
        file,
      );
      const details = openssl('x509', '-in', file, '-text', '-noout');
      issuerKey = openssl('x509', '-in', file, '-noout', '-ext', 'authorityKeyIdentifier')
        .split('\n')[1]
        .trim()
        .replace(/^keyid:/, '')
        .replaceAll(':', '')
        .toLowerCase();
      expect(issuerKey).toMatch(/^[0-9a-f]+$/);
      for (const template of verification.templates) {
        expect(details).toContain(template.replace(':ISSUER_ID', issuerKey));
      }
    }
    await page.locator('.open-link').click();
    await expect(page.locator('.issuer-heading h1')).toHaveText(host);
    await expect(page.locator('.issuer-chips app-status-chip')).toHaveText('Active');
    return leaf;
  });

  if (verification) {
    await test.step('Check the guide and look up the issued leaf by thumbprint', async () => {
      await page.goto('/issuers/setup');
      await expect(page.locator('.step-certificate.state-done')).toContainText(host);
      await page.goto('/lookup');
      await choose(page, '.kind-select', 'SHA-256 thumbprint');
      await page.locator('.value-input').fill(certificate.fingerprint256);
      await page.locator('.find-button').click();
      await expect(page.locator('.certificate-result app-status-chip')).toHaveText('Active');
      await expect(page.locator('.certificate-facts')).toContainText(host);
      await page.locator('.record-link').click();
      await expect(page.locator('.issuer-heading h1')).toHaveText(host);
    });
  }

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
      .getByText(/^\s*CRL \S+ of \S+ published\s*$/);
    await expect(published).toBeVisible();
    const [, number, , label] = (await published.innerText()).trim().split(/\s+/);
    expect(label).toBe(issuing);
    await expect(page.locator('.crl-facts dd').first()).toHaveText(number);
    const file = await download(page, '.crl-pem');
    expect(revokedSerials(file)).toContain(BigInt('0x' + certificate.serialNumber));
  });

  if (verification) {
    await test.step('Find the revoked serial in Lookup and open its inventory row by keyboard', async () => {
      await page.goto('/lookup');
      await page.locator('.ikid-input').fill(issuerKey);
      await page.locator('.value-input').fill('0x' + certificate.serialNumber);
      await page.locator('.find-button').click();
      await expect(page.locator('.certificate-result app-status-chip')).toHaveText('Revoked');
      await expect(page.locator('.certificate-facts')).toContainText(host);
      await page.goto('/certificates');
      await choose(page, '.status-filter', /^Revoked$/);
      const row = page.getByRole('row').filter({ hasText: host });
      await expect(row).toContainText('Revoked');
      await expect(row).toContainText(issuing);
      await expect(row).toContainText('server');
      await expect(page.locator('.table-count')).toHaveText('1 loaded');
      await row.press('Enter');
      await expect(page.locator('.issuer-heading h1')).toHaveText(host);
    });
    await test.step('Show a short-lived certificate and the revocation on the dashboard', async () => {
      const ending = 'renew.acme.example';
      const until = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
      await issue(page, project, issuing, ending, until);
      await page.goto('/dashboard');
      await expect(page.locator('.tile-revoked .metric-value')).toHaveText('1');
      await expect(
        page.locator('.expiring-panel .attention-row').filter({ hasText: ending }),
      ).toHaveCount(1);
      await expect(
        page.locator('.expiring-panel .attention-row').filter({ hasText: host }),
      ).toHaveCount(0);
      const count = await page.locator('.expiring-panel .attention-row').count();
      await expect(page.locator('.tile-expiring .metric-value')).toHaveText(String(count));
    });
  }
  return verified;
}

/** Verify the revoked leaf against the original signing tier after its key is archived. */
export function verifyArchivedOcsp(files: NonNullable<Awaited<ReturnType<typeof exerciseTls>>>) {
  const { file, chain, trustAnchor } = files;
  const url = openssl('x509', '-in', file, '-noout', '-ocsp_uri').trim();
  // Only the dev listener is a test destination, even if a server offers other templates.
  expect(url).toMatch(/^http:\/\/localhost:8888\/v1\/ocspi\/[0-9a-f]+$/i);
  const response = openssl(
    'ocsp',
    '-issuer',
    chain,
    '-cert',
    file,
    '-url',
    url,
    '-no_nonce',
    '-timeout',
    '10',
    '-CAfile',
    trustAnchor,
    '-verify_other',
    chain,
  );
  expect(response).toContain(file + ': revoked');
}
