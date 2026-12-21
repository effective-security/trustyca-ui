import { createHash, randomUUID } from 'node:crypto';
import { expect, test, type Page } from 'playwright/test';
import {
  adopt,
  choose,
  executeApproved,
  openActiveIssuer,
  requestIssuer,
  signInLocally,
  signOut,
} from './console';

const restricted = process.env['TRUSTYCA_REQUIRE_INVITATIONS'] === 'true';
const sessionCookieName = 'trustyca_access_token';
const rootProject = 'offline-root';
const l1Project = 'offline-l1';

async function selectProject(page: Page, name: string) {
  await page.locator('.project-button').click();
  await page.locator('.project-item').filter({ hasText: name }).click();
  await expect(page.locator('.project-label')).toHaveText(name);
}

// Only compare fingerprints in memory. Never report the cookie values.
async function sessionCookies(page: Page) {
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
    csrf: fingerprint('trustyca_csrf_token', false),
  };
}

async function recoverSetup(page: Page, org: string) {
  const cookies = await page.context().cookies(page.url());
  const cookieMode = cookies.some((cookie) => cookie.name === sessionCookieName);
  const selection = cookieMode ? '**/v1/auth/org' : '**/pb.Auth/SelectOrg';
  // Registration succeeds, but the browser loses connectivity before selection.
  await page.route(selection, (route) => route.abort('failed'), { times: 1 });
  await page.locator('.org-name').fill(org);
  await page.locator('.create-org-button').click();
  await expect(page.locator('.create-org-button')).toHaveText('Open the organization');
  await page.reload();
  await expect(page.locator('.org-option')).toHaveCount(1);
  const before = cookieMode ? await sessionCookies(page) : undefined;
  await page.locator('.org-option').filter({ hasText: org }).click();
  await expect(page.locator('app-first-project .login-eyebrow')).toContainText(org);
  if (before) {
    const after = await sessionCookies(page);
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

async function prepareProjects(page: Page) {
  await page.goto('/org/projects');
  const rows = page.locator('app-org-projects tbody tr');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText(rootProject);
  await page.locator('app-org-projects .register-button').click();
  await page.locator('app-project-dialog input[formControlName="Name"]').fill(l1Project);
  await page.locator('app-project-dialog .save-button').click();
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: l1Project })).toHaveCount(1);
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
  await expect(dialog.locator('mat-select[formControlName="ProjectID"]')).toHaveText('Org-wide');
  await choose(alice, 'app-add-member-dialog mat-select[formControlName="Role"]', /^Security$/);
  await dialog.locator('.save-button').click();
  const member = alice.locator('app-org-members tbody tr').filter({ hasText: email });
  await expect(member).toContainText('Security');
  await expect(member).toContainText('Org-wide');
  await expect(member.locator('app-status-chip')).toHaveText('Member');
  await bob.locator('.check-again').click();
  await bob.locator('.org-option').filter({ hasText: org }).click();
  await expect(bob.locator('button[title="Switch organization"]')).toContainText(org);
}

async function requireTwoApprovals(page: Page) {
  await page.goto('/org/approvals');
  await expect(page.locator('.scope-select')).toHaveText('The organization');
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

async function approveRoot(alice: Page, bob: Page, root: string) {
  await expect(alice.locator('.approvals-tag')).toHaveText('1 of 2 approvals');
  await expect(alice.locator('.execute-button')).toHaveCount(0);
  await expect(alice.locator('.preview-list')).toContainText(root);
  const digest = await alice.locator('.ceremony-digest').innerText();
  expect(digest.replace(/\s/g, '')).toMatch(/^[\da-f]{64}$/i);
  const ceremony = alice.url();
  await alice.goto('/issuers/setup');
  const authority = alice.locator('.step-authority');
  await expect(authority).toContainText('waits for approvals (1 of 2)');

  await bob.goto(ceremony);
  await expect(bob.locator('.preview-list')).toContainText(root);
  await expect(bob.locator('.ceremony-digest')).toHaveText(digest);
  await bob.locator('.approve-button').click();
  await expect(bob.locator('.decision-digest')).toHaveText(digest);
  await bob.locator('.decision-submit').click();
  await expect(bob.locator('.approvals-tag')).toHaveText('2 of 2 approvals');
  await expect(bob.locator('.approve-button')).toHaveCount(0);
  await expect(bob.locator('.execute-button')).toHaveCount(0);

  await alice.locator('.refresh-button').click();
  await expect(authority).toContainText('approved and waits to be executed');
  await authority.getByRole('link', { name: 'Open the ceremony' }).click();
  await expect(alice.locator('.ceremony-digest')).toHaveText(digest);
  await executeApproved(alice);
  await openActiveIssuer(alice, root);
}

test.describe('Open registration', () => {
  test.skip(restricted, 'A new owner requires open registration');
  test('resume onboarding and approve a root with a second local user', async ({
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
        approveRoot(alice, bob, root));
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
