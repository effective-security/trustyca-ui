import { importUpstreamCrl } from './upstream';
import { exerciseTls, issue, verifyArchivedOcsp } from './tls';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createHash, randomUUID, X509Certificate } from 'node:crypto';
import { expect, test, type Page } from 'playwright/test';
import {
  adopt,
  choose,
  download,
  executeApproved,
  openActiveIssuer,
  requestIssuer,
  signInLocally,
  signOut,
} from './console';

const restricted = process.env['TRUSTYCA_REQUIRE_INVITATIONS'] === 'true';
const rootProject = 'offline-root';
const l1Project = 'offline-l1';

async function selectProject(page: Page, name: string) {
  await page.locator('.project-button').click();
  await page.locator('.project-item').filter({ hasText: name }).click();
  // a project has its ID after the name
  await expect(page.locator('.project-label')).toContainText(name);
}

// Only compare fingerprints in memory. Never report the cookie values.
async function sessionCookies(page: Page, sessionCookieName: string) {
  const cookies = await page.context().cookies(page.url());
  function fingerprint(name: string, httpOnly: boolean) {
    const cookie = cookies.find((c) => c.name === name);
    if (!cookie?.value || !cookie.secure || cookie.httpOnly !== httpOnly) {
      throw new Error(`Missing or incorrectly configured dev cookie: ${name}`);
    }
    return createHash('sha256').update(cookie.value).digest('hex');
  }
  return {
    auth: fingerprint(sessionCookieName, true),
    csrf: fingerprint(sessionCookieName.replace(/access_token$/, 'csrf_token'), false),
  };
}

async function recoverSetup(page: Page, org: string) {
  const cookies = await page.context().cookies(page.url());
  // The dev backend may configure a shared prefix for its session and CSRF cookies.
  const sessionCookie = cookies.find(({ name }) => /(^|_)trustyca_access_token$/.test(name))?.name;
  const selection = sessionCookie ? '**/v1/auth/org' : '**/pb.Auth/SelectOrg';
  // Registration succeeds, but the browser loses connectivity before selection.
  await page.route(selection, (route) => route.abort('failed'), { times: 1 });
  await page.locator('.org-name').fill(org);
  await page.locator('.create-org-button').click();
  await expect(page.locator('.create-org-button')).toHaveText('Open the organization');
  await page.reload();
  await expect(page.locator('.org-option')).toHaveCount(1);
  const before = sessionCookie ? await sessionCookies(page, sessionCookie) : undefined;
  await page.locator('.org-option').filter({ hasText: org }).click();
  await expect(page.locator('app-first-project .login-eyebrow')).toContainText(org);
  if (sessionCookie && before) {
    const after = await sessionCookies(page, sessionCookie);
    expect(after.auth !== before.auth, 'Session cookie rotated on selection').toBe(true);
    expect(after.csrf !== before.csrf, 'CSRF cookie rotated on selection').toBe(true);
  }

  // Deliver the real write once and drop only its response. The project must
  // be found through ListProjects, including after a full browser reload.
  await page.route(
    '**/pb.Orgs/RegisterProject',
    async (route) => {
      try {
        const response = await route.fetch().catch(() => {
          // Playwright's fetch error includes the session headers.
          throw new Error(
            'Could not forward RegisterProject. Check API hostname and connectivity.',
          );
        });
        await response.dispose();
      } finally {
        await route.abort('failed');
      }
    },
    { times: 1 },
  );
  await page.locator('.create-project input[formControlName="Name"]').fill(rootProject);
  await page.locator('.create-project button[type="submit"]').click();
  const resume = page.locator('.resume-project');
  await expect(resume).toHaveText([rootProject]);
  await page.reload();
  await expect(resume).toHaveText([rootProject]);
  await resume.click();
  await expect(page.locator('#setup-title')).toContainText(rootProject);
}

async function registerProject(page: Page, name: string) {
  await page.locator('app-org-projects .register-button').click();
  await page.locator('app-project-dialog input[formControlName="Name"]').fill(name);
  await page.locator('app-project-dialog .save-button').click();
  await expect(page.locator('app-org-projects tbody tr').filter({ hasText: name })).toHaveCount(1);
}

async function prepareProjects(page: Page) {
  await page.goto('/org/projects');
  const rows = page.locator('app-org-projects tbody tr');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText(rootProject);
  await registerProject(page, l1Project);
  await expect(rows).toHaveCount(2);
  await selectProject(page, 'All projects');
}

async function grantSecurity(alice: Page, bob: Page, org: string, email: string) {
  // Make Bob an existing local user so Add member grants access immediately.
  await signInLocally(bob, email);
  await expect(bob.locator('.check-again')).toBeVisible();
  await alice.goto('/org/members');
  await alice.locator('app-org-members .register-button').click();
  const dialog = alice.locator('app-add-member-dialog');
  await dialog.locator('input[type="email"]').fill(email);
  await expect(dialog.locator('mat-select[formControlName="ProjectID"]')).toHaveText(
    'Organization',
  );
  await choose(alice, 'app-add-member-dialog mat-select[formControlName="Role"]', /^Security$/);
  await dialog.locator('.save-button').click();
  const member = alice.locator('app-org-members tbody tr').filter({ hasText: email });
  await expect(member).toContainText('Security');
  await expect(member).toContainText('Organization');
  await expect(member.locator('app-status-chip')).toHaveText('Member');
  await bob.locator('.check-again').click();
  await bob.locator('.org-option').filter({ hasText: org }).click();
  await expect(bob.locator('button[title="Switch organization"]')).toContainText(org);
}

async function requireTwoApprovals(page: Page) {
  await page.goto('/org/approvals');
  await expect(page.locator('.scope-select')).toHaveText('Organization');
  await page.locator('app-org-approvals .edit-button').click();
  await expect(page.locator('.approvals-input')).toHaveValue('1');
  await page.locator('.approvals-input').fill('2');
  await page.locator('.policy-submit').click();
  // The original policy governs its own replacement.
  await expect(page.locator('.approvals-tag')).toHaveText('1 of 1 approvals');
  await executeApproved(page);
  await selectProject(page, rootProject);
  await page.goto('/issuers/setup');
  await expect(page.locator('.step-policy .step-summary')).toContainText('2 approvals');
}

async function approveOffline(
  alice: Page,
  bob: Page,
  label: string,
  step: 'authority' | 'certificate' = 'authority',
) {
  await expect(alice.locator('.approvals-tag')).toHaveText('1 of 2 approvals');
  await expect(alice.locator('.execute-button')).toHaveCount(0);
  await expect(alice.locator('.preview-list')).toContainText(label);
  const digest = await alice.locator('.ceremony-digest').innerText();
  expect(digest.replace(/\s/g, '')).toMatch(/^[\da-f]{64}$/i);
  const ceremony = alice.url();
  await alice.goto('/issuers/setup');
  const guideStep = alice.locator('.step-' + step);
  await expect(guideStep).toContainText('waits for approvals (1 of 2)');

  await bob.goto(ceremony);
  await expect(bob.locator('.preview-list')).toContainText(label);
  await expect(bob.locator('.ceremony-digest')).toHaveText(digest);
  await bob.locator('.approve-button').click();
  await expect(bob.locator('.decision-digest')).toHaveText(digest);
  await bob.locator('.decision-submit').click();
  await expect(bob.locator('.approvals-tag')).toHaveText('2 of 2 approvals');
  await expect(bob.locator('.approve-button')).toHaveCount(0);
  await expect(bob.locator('.execute-button')).toHaveCount(0);

  await alice.locator('.refresh-button').click();
  await expect(guideStep).toContainText('approved and waits to be executed');
  await guideStep.getByRole('link', { name: 'Open the ceremony' }).click();
  await expect(alice.locator('.ceremony-digest')).toHaveText(digest);
  await executeApproved(alice);
}

async function switchScope(page: Page, project: string, org?: string) {
  if (org) {
    await page.locator('.workspace-label').click();
    await page.locator('.org-item').filter({ hasText: org }).click();
    await expect(page.locator('.workspace-label')).toContainText(org);
  }
  await selectProject(page, project);
  await page.goto('/issuers/setup');
  await expect(page.locator('#setup-title')).toContainText(project);
}

async function checkSigner(page: Page, host: string, expected: string) {
  await issue(page, 'l2', 'l2', host);
  await page.locator('.open-link').click();
  await expect(page.locator('.issuer-link')).toHaveAttribute(
    'href',
    '/issuers/' + new URL(expected).pathname.split('/')[2],
  );
  return page.url();
}

interface Handoff {
  renewalOf?: string;
  type: 'Intermediate' | 'Issuing';
  label: string;
  project: string;
  org?: string;
  parentOrg?: string;
  parentProject: string;
  parentUrl: string;
  profile: string;
  trustAnchor: string;
}

async function handoff(alice: Page, bob: Page, tier: Handoff) {
  const { type, label, project, org, parentOrg, parentProject, parentUrl, profile, trustAnchor } =
    tier;
  async function execute() {
    if (type === 'Intermediate') {
      await approveOffline(alice, bob, label);
    } else {
      await expect(alice.locator('.approvals-tag')).toHaveText('1 of 1 approvals');
      await executeApproved(alice);
    }
  }
  const csr = await test.step('Download the signing request for ' + label, async () => {
    if (tier.renewalOf) await alice.goto(tier.renewalOf);
    const templates = await requestIssuer(
      alice,
      project,
      label,
      { external: type },
      /^inmem/,
      !!tier.renewalOf,
    );
    await execute();
    await alice.locator('.ceremony-note .result-link').click();
    await expect(alice.locator('.issuer-chips app-status-chip')).toHaveText('Pending');
    await alice.locator('.issuer-tabs').getByText('Chain', { exact: true }).click();
    const digest = await alice.locator('.csr-digest code').innerText();
    const file = await download(alice, '.csr-viewer');
    const der = execFileSync('openssl', ['req', '-in', file, '-outform', 'DER']);
    expect(digest.replace(/\s/g, '')).toBe(createHash('sha256').update(der).digest('hex'));
    if (tier.renewalOf) await checkSigner(alice, 'pending.acme.example', tier.renewalOf);
    return { file, digest, templates };
  });
  const signed = await test.step('Sign the request in ' + parentProject, async () => {
    await switchScope(alice, parentProject, parentOrg);
    await alice.goto(parentUrl);
    await alice.locator('.sign-link').click();
    await alice.locator('.request-input .file-input').setInputFiles(csr.file);
    await expect(alice.locator('.request-digest code')).toHaveText(csr.digest);
    await alice.locator('.expected-digest').fill(csr.digest);
    await choose(alice, '.profile-select', profile);
    await alice.locator('.sign-button').click();
    await approveOffline(alice, bob, label, 'certificate');
    const certificate = await download(alice, '.signed-certificate');
    const digest = await alice.locator('.signed-digest').innerText();
    const cert = new X509Certificate(readFileSync(certificate));
    expect(digest.replace(/\s/g, '')).toBe(createHash('sha256').update(cert.raw).digest('hex'));
    const root = await download(alice, '.signed-root');
    expect(readFileSync(root, 'utf8').trim()).toEqual(readFileSync(trustAnchor, 'utf8').trim());
    const chain = type === 'Issuing' ? await download(alice, '.signed-intermediates') : undefined;
    await alice.goto('/issuers/setup');
    await expect(alice.locator('.step-certificate.state-done')).toContainText(
      'A CA certificate was signed here',
    );
    return { certificate, chain, root, digest };
  });
  return test.step('Reject a mismatched certificate digest and activate ' + label, async () => {
    await switchScope(alice, project, org);
    await alice.getByRole('link', { name: 'Open the request' }).click();
    await expect(alice.locator('.issuer-heading h1')).toHaveText(label);
    await alice.locator('.activate-button').click();
    await alice.locator('.certificate-input .file-input').setInputFiles(signed.certificate);
    if (signed.chain)
      await alice.locator('.intermediates-input .file-input').setInputFiles(signed.chain);
    await alice.locator('.root-input .file-input').setInputFiles(signed.root);
    await expect(alice.locator('.certificate-digest code')).toHaveText(signed.digest);
    if (tier.renewalOf) {
      await expect(alice.locator('.activate-submit')).toBeDisabled();
      await expect(alice.locator('.replacement-digest')).toContainText(
        new URL(tier.renewalOf).pathname.split('/')[2],
      );
      await alice.locator('.confirm-replacement input').check();
    }
    await alice.locator('.expected-digest').fill('00'.repeat(32));
    await alice.locator('.activate-submit').click();
    await expect(alice.locator('.digest-mismatch')).toContainText('Nothing was sent');
    await alice.locator('.expected-digest').fill(signed.digest);
    await alice.locator('.activate-submit').click();
    await execute();
    await openActiveIssuer(alice, label);
    return { url: alice.url(), templates: csr.templates };
  });
}

test.describe('Open registration', () => {
  test.skip(restricted, 'A new owner requires open registration');
  test('import a CRL signed by an offline parent', async ({ page }) => {
    await importUpstreamCrl(page);
  });
  test('recover onboarding and issue through three CA tiers with two approvers', async ({
    page: alice,
    browser,
    baseURL,
  }) => {
    const id = randomUUID().slice(0, 12);
    const org = 'offline-org-' + id;
    const root = 'root-' + id;
    await test.step('Recover the registered organization and first project without duplicates', async () => {
      await signInLocally(alice, `alice-${id}@example.com`);
      await expect(alice.locator('.check-again')).toBeVisible();
      await recoverSetup(alice, org);
      await prepareProjects(alice);
    });

    const bob = await browser.newPage({ baseURL, ignoreHTTPSErrors: true });
    try {
      await test.step('Grant Bob Security at organization scope', () =>
        grantSecurity(alice, bob, org, `bob-${id}@example.com`));
      await test.step('Execute the change to two approvals', () => requireTwoApprovals(alice));
      await adopt(alice, rootProject, 'root_ca', '*');
      await requestIssuer(alice, rootProject, root);
      await test.step('Compare digests, approve as Bob and execute as Alice', () =>
        approveOffline(alice, bob, root));
      await openActiveIssuer(alice, root);
      const rootUrl = alice.url();
      await alice.locator('.issuer-tabs').getByText('Chain', { exact: true }).click();
      const trustAnchor = await download(alice, '.certificate-viewer');
      await adopt(alice, rootProject, 'l1_ca', root);
      await test.step('Keep the active root out of the empty L1 project', async () => {
        await alice.goto('/issuers/setup');
        await expect(alice.locator('.step-authority.state-done')).toContainText(root);
        await selectProject(alice, l1Project);
        await expect(alice.locator('#setup-title')).toContainText(l1Project);
        await expect(alice.locator('.step-authority.state-current')).toContainText(
          'No certification authority yet',
        );
        await expect(alice.locator('.step-policy .step-summary')).toContainText('2 approvals');
      });
      await adopt(alice, l1Project, 'issuing_ca', 'l1');
      const intermediate = await handoff(alice, bob, {
        type: 'Intermediate',
        label: 'l1',
        project: l1Project,
        parentProject: rootProject,
        parentUrl: rootUrl,
        profile: 'l1_ca',
        trustAnchor,
      });
      const acme = 'acme-' + id;
      await test.step('Create the online organization and prepare its responder', async () => {
        await alice.goto('/auth/select-org');
        await alice.locator('.new-org-button').click();
        await alice.locator('.org-name').fill(acme);
        await alice.locator('.create-org-button').click();
        await expect(alice.locator('.workspace-label')).toContainText(acme);
        await expect(alice.locator('.step-authority')).toContainText(
          'No certification authority yet',
        );
        await alice.goto('/org/projects');
        await registerProject(alice, 'l2');
        await switchScope(alice, 'l2');
        await expect(alice.locator('#setup-title')).toContainText('l2');
        await expect(alice.locator('.step-authority')).toContainText(
          'No certification authority yet',
        );
        await adopt(alice, 'l2', 'ocsp', '*');
      });
      const online: Handoff = {
        type: 'Issuing',
        label: 'l2',
        project: 'l2',
        parentProject: l1Project,
        parentUrl: intermediate.url,
        profile: 'issuing_ca',
        trustAnchor,
        parentOrg: org,
        org: acme,
      };
      const issuing = await handoff(alice, bob, online);
      await adopt(alice, 'l2', 'server', 'l2');
      const revoked = await exerciseTls(alice, 'l2', 'l2', 'www.acme.example', {
        trustAnchor,
        templates: issuing.templates,
      });
      await test.step('Renew across tiers with continuous issuance under one label', async () => {
        const earlier = await checkSigner(alice, 'before.acme.example', issuing.url);
        const renewed = await handoff(alice, bob, { ...online, renewalOf: issuing.url });
        expect(renewed.url).not.toBe(issuing.url);
        await checkSigner(alice, 'after.acme.example', renewed.url);
        await alice.goto(earlier);
        await alice.locator('.issuer-link').click();
        await expect(alice.locator('.issuer-chips app-status-chip')).toHaveText('Archived');
        if (!revoked) throw new Error('Missing verified TLS chain');
        verifyArchivedOcsp(revoked);
      });
      await signOut(bob);
      await signOut(alice);
    } finally {
      await bob.context().close();
    }
  });
});

test.describe('Invitation-only deployment', () => {
  test.skip(!restricted, 'Requires auth.require_invitations on the local backend');
  test('refuse a new local identity', async ({ page }) => {
    await signInLocally(page, `uninvited-${randomUUID()}@example.com`);
    await expect(page).toHaveURL(/\/login\?.*error=access_denied/);
    await expect(page.locator('.notice.error')).toContainText(/not invited/i);
    await page.goto('/issuers/setup');
    await expect(page).toHaveURL(/\/login\?/);
  });
});
