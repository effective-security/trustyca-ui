import { execFileSync } from 'node:child_process';
import { randomUUID, X509Certificate } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, type Page } from 'playwright/test';
import {
  download,
  executeApproved,
  openActiveIssuer,
  requestIssuer,
  signInLocally,
  signOut,
} from './console';

// A parent in another organization on the same server still has a local key.
// Use a temporary offline root so activation creates an External issuer.
function signOffline(request: string) {
  const cwd = mkdtempSync(join(tmpdir(), 'trustyca-parent-'));
  const run = (...args: string[]) => execFileSync('openssl', args, { cwd, stdio: 'pipe' });
  try {
    run(
      'req',
      '-x509',
      '-newkey',
      'ec',
      '-pkeyopt',
      'ec_paramgen_curve:P-256',
      '-nodes',
      '-keyout',
      'root.key',
      '-out',
      'root.pem',
      '-subj',
      '/CN=Offline test parent',
      '-days',
      '7',
      '-addext',
      'basicConstraints=critical,CA:TRUE,pathlen:1',
      '-addext',
      'keyUsage=critical,keyCertSign,cRLSign',
    );
    writeFileSync(
      join(cwd, 'ca.cnf'),
      `[ca]
default_ca = parent
[parent]
database = index
certificate = root.pem
private_key = root.key
default_md = sha256
default_crl_days = 1
crlnumber = number
crl_extensions = crl
[crl]
authorityKeyIdentifier = keyid:always
[intermediate]
basicConstraints = critical,CA:TRUE,pathlen:0
keyUsage = critical,keyCertSign,cRLSign
subjectKeyIdentifier = hash
authorityKeyIdentifier = keyid
`,
    );
    writeFileSync(join(cwd, 'index'), '');
    writeFileSync(join(cwd, 'number'), '01\n');
    run(
      'x509',
      '-req',
      '-in',
      request,
      '-CA',
      'root.pem',
      '-CAkey',
      'root.key',
      '-set_serial',
      '2',
      '-days',
      '3',
      '-extfile',
      'ca.cnf',
      '-extensions',
      'intermediate',
      '-out',
      'issuer.pem',
    );
    run('ca', '-gencrl', '-config', 'ca.cnf', '-out', 'parent.crl');
    const read = (name: string) => readFileSync(join(cwd, name), 'utf8');
    return { root: read('root.pem'), certificate: read('issuer.pem'), crl: read('parent.crl') };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

export async function importUpstreamCrl(page: Page) {
  const id = randomUUID().slice(0, 12);
  await signInLocally(page, 'upstream-' + id + '@example.com');
  await page.locator('.org-name').fill('upstream-' + id);
  await page.locator('.create-org-button').click();
  await page.locator('.create-project input[formControlName="Name"]').fill('downstream');
  await page.locator('.create-project button[type="submit"]').click();
  await expect(page.locator('#setup-title')).toContainText('downstream');
  await requestIssuer(page, 'downstream', 'child', { external: 'Intermediate' });
  await executeApproved(page);
  await page.locator('.result-link').click();
  await page.locator('.issuer-tabs').getByText('Chain', { exact: true }).click();
  const files = signOffline(await download(page, '.csr-viewer'));
  await page.locator('.activate-button').click();
  await page.locator('.certificate-input textarea').fill(files.certificate);
  await page.locator('.root-input textarea').fill(files.root);
  await page
    .locator('.expected-digest')
    .fill(new X509Certificate(files.certificate).fingerprint256);
  await page.locator('.activate-submit').click();
  await executeApproved(page);
  await openActiveIssuer(page, 'child');
  await page.goto('/issuers');
  await page.locator('.project-button').click();
  await page.locator('.project-item').filter({ hasText: 'All projects' }).click();
  await page.getByRole('row').filter({ hasText: 'Offline test parent' }).click();
  await expect(page.locator('.upstream-note')).toBeVisible();
  await page.locator('.issuer-tabs').getByText('Revocation', { exact: true }).click();
  await page.locator('.import-crl-button').click();
  await page.locator('.crl-input textarea').fill(files.crl);
  await page.locator('.crl-submit').click();
  await expect(page.locator('.crl-facts dd').first()).toHaveText('1');
  await page.reload();
  await expect(page.locator('.crl-pem .pem-text')).toHaveText(files.crl.trim());
  await signOut(page);
}
