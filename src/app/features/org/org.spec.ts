import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { MatSelectHarness } from '@angular/material/select/testing';
import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { RpcError } from '@protobuf-ts/runtime-rpc';
import {
  Invite,
  Membership,
  Role_Enum,
  RoleSource_Enum,
} from 'src/services/trustyca/protogen/orgs';
import { routes } from '../../app.routes';
import {
  callerScope,
  clearStorage,
  createTestApi,
  signIn,
  TestApi,
  USER_ONE,
  USER_TWO,
  OWNER_METHODS,
} from '../../testing/test-api';

describe('Organization page', () => {
  let api: TestApi;

  beforeEach(() => {
    clearStorage();
    api = createTestApi();
    TestBed.configureTestingModule({ providers: [provideRouter(routes), ...api.providers] });
    signIn(api.user);
  });

  afterEach(() => clearStorage());

  /** Lets the fakes answer and renders the page and the dialogs */
  const flush = async (harness: RouterTestingHarness) => {
    await harness.fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve));
    harness.detectChanges();
    TestBed.inject(ApplicationRef).tick();
  };
  const open = async (path: string) => {
    const harness = await RouterTestingHarness.create(path);
    await flush(harness);
    return harness;
  };
  const page = (harness: RouterTestingHarness) => harness.fixture.nativeElement as HTMLElement;
  const texts = (root: ParentNode, selector: string) =>
    Array.from(root.querySelectorAll(selector)).map((e) => e.textContent?.trim());
  const setValue = (input: Element | null | undefined, value: string) => {
    if (input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement) {
      input.value = value;
      input.dispatchEvent(new Event('input'));
    }
  };
  const submit = (form: Element | null | undefined) => form?.dispatchEvent(new Event('submit'));

  it('opens General with the org and the tabs of an Owner', async () => {
    const h = await open('/org');
    expect(TestBed.inject(Router).url).toBe('/org/general');
    const el = page(h);
    expect(el.querySelector('h1')?.textContent).toBe('Acme');
    expect(el.querySelector('.page-description')?.textContent).toContain('You are an Owner');
    expect(texts(el, 'a[mat-tab-link]')).toEqual([
      'General',
      'Projects',
      'Members',
      'API keys',
      'Approvals',
      'Key providers',
      'Audit',
    ]);
    const values = texts(el, '.kv-list dd');
    expect(values).toContain('Acme');
    expect(values).toContain('acme');
    expect(values).toContain('Acme Corporation');
    expect(el.querySelector('app-status-chip')?.textContent?.trim()).toBe('Active');
    expect(el.querySelector('.edit-button')).not.toBeNull();
    expect(el.querySelector('.danger-button')).not.toBeNull();
    expect(el.querySelector('.breadcrumb')?.textContent).toContain('Organization');
  });

  it('shows a Viewer the org without the actions and the admin tabs', async () => {
    api.auth.scope = callerScope(Role_Enum.Viewer, ['/pb.Orgs/GetOrg', '/pb.Orgs/ListProjects']);
    signIn(api.user, 'org1', 'Viewer');
    const h = await open('/org/general');
    const el = page(h);
    expect(texts(el, 'a[mat-tab-link]')).toEqual(['General', 'Projects']);
    expect(el.querySelector('.edit-button')).toBeNull();
    expect(el.querySelector('.danger-zone')).toBeNull();

    await h.navigateByUrl('/org/projects');
    await flush(h);
    expect(el.querySelector('.register-button')).toBeNull();
    expect(el.querySelectorAll('.edit-project')).toHaveLength(0);
    expect(texts(el, 'th')).toEqual(['Project', 'Description', 'Status', 'Created']);
  });

  describe('Members', () => {
    const form = async (h: RouterTestingHarness, email: string) => {
      page(h).querySelector<HTMLButtonElement>('.register-button')?.click();
      await flush(h);
      setValue(document.querySelector('app-add-member-dialog input'), email);
      const loader = TestbedHarnessEnvironment.documentRootLoader(h.fixture);
      const field = (name: string) =>
        loader.getHarness(
          MatSelectHarness.with({ selector: `app-add-member-dialog [formControlName="${name}"]` }),
        );
      return { role: await field('Role'), scope: await field('ProjectID') };
    };
    const save = async (h: RouterTestingHarness) => {
      submit(document.querySelector('app-add-member-dialog form'));
      await flush(h);
    };
    const THIRD = { id: '44', name: 'User Three', email: 'user3@trustyca.io' };
    const FOURTH = { id: '45', name: 'User Four', email: 'user4@trustyca.io' };
    /** A grant of a person, org-wide or in a project */
    const member = (who: typeof USER_ONE, role: Role_Enum, projectId = '') =>
      Membership.create({
        ID: `m${who.id}${projectId}`,
        UserID: who.id,
        Name: who.name,
        Email: who.email,
        Role: role,
        ProjectID: projectId,
      });
    /** The first row of the address */
    const rowOf = (el: HTMLElement, email: string) =>
      Array.from(el.querySelectorAll('tbody tr')).find((tr) => tr.textContent?.includes(email));
    /** Opens Change role for the address and returns its role select */
    const changeRole = async (h: RouterTestingHarness, email: string) => {
      rowOf(page(h), email)?.querySelector<HTMLButtonElement>('.change-role')?.click();
      await flush(h);
      return TestbedHarnessEnvironment.documentRootLoader(h.fixture).getHarness(
        MatSelectHarness.with({ selector: 'app-change-role-dialog .role-select' }),
      );
    };

    it('focuses invalid fields in order and returns to the opener on cancel', async () => {
      const h = await open('/org/members');
      const opener = page(h).querySelector<HTMLButtonElement>('.register-button')!;
      opener.focus();
      await form(h, '');
      const dialog = document.querySelector('app-add-member-dialog')!;
      const email = dialog.querySelector<HTMLInputElement>('input')!;
      const button = dialog.querySelector<HTMLButtonElement>('.save-button')!;
      button.focus();
      await save(h);
      expect(document.activeElement).toBe(email);
      setValue(email, USER_TWO.email);
      button.focus();
      await save(h);
      expect(document.activeElement).toBe(dialog.querySelector('[formControlName="Role"]'));
      dialog.querySelector<HTMLButtonElement>('[mat-dialog-close]')!.click();
      await flush(h);
      expect(document.activeElement).toBe(opener);
    });

    it('adds an existing approver org-wide and refreshes the grants', async () => {
      const h = await open('/org/members');
      const { role } = await form(h, USER_TWO.email);
      await role.open();
      await role.clickOptions({ text: 'Security' });
      await save(h);
      expect(api.orgs.addMember).toHaveBeenCalledWith({
        Email: USER_TWO.email,
        Role: Role_Enum.Security,
        ProjectID: '',
      });
      expect(api.orgs.getMembers).toHaveBeenCalledTimes(2);
      expect(texts(page(h), 'td')).toEqual([
        USER_TWO.email + ' ' + USER_TWO.name,
        'Security',
        'Organization',
        'Member',
        '',
      ]);
      // an Owner changes and removes the grant just made
      expect(page(h).querySelector('.change-role')).not.toBeNull();
      expect(page(h).querySelector('.remove-member')).not.toBeNull();
    });

    it('resets org-only roles on a scope change and distinguishes an invitation', async () => {
      const h = await open('/org/members');
      const { scope, role } = await form(h, 'invite@example.com');
      await role.open();
      await role.clickOptions({ text: 'Owner' });
      await scope.open();
      await scope.clickOptions({ text: 'Payments (p1)' });
      await save(h);
      expect(api.orgs.addMember).not.toHaveBeenCalled();
      await role.open();
      expect(await Promise.all((await role.getOptions()).map((o) => o.getText()))).toEqual([
        'Viewer',
        'User',
        'Support',
        'Security',
        'Admin',
      ]);
      await role.clickOptions({ text: 'Security' });
      await save(h);
      expect(api.orgs.addMember).toHaveBeenCalledWith({
        Email: 'invite@example.com',
        Role: Role_Enum.Security,
        ProjectID: 'p1',
      });
      expect(texts(page(h), 'td')).toEqual([
        'invite@example.com',
        'Security',
        'Payments (p1)',
        expect.stringContaining('Invited'),
        '',
      ]);
      expect(page(h).querySelector('.delete-invite')).not.toBeNull();
    });

    it('keeps a refused grant in the dialog and excludes Owner for Admin', async () => {
      api.auth.scope = callerScope(Role_Enum.Admin, OWNER_METHODS);
      api.orgs.addMember.mockRejectedValueOnce(
        new RpcError('user already member', 'ALREADY_EXISTS'),
      );
      const h = await open('/org/members');
      const { role } = await form(h, USER_TWO.email);
      await role.open();
      expect(await role.getOptions({ text: 'Owner' })).toHaveLength(0);
      await role.clickOptions({ text: 'Security' });
      await save(h);
      expect(document.querySelector('app-add-member-dialog .request-error')?.textContent).toContain(
        'user already member',
      );
      expect(document.querySelector<HTMLInputElement>('app-add-member-dialog input')?.value).toBe(
        USER_TWO.email,
      );
      await save(h);
      expect(document.querySelector('app-add-member-dialog')).toBeNull();
    });

    it('shows org-wide invitations even with a project selected and clears a conflicting filter after adding', async () => {
      api.user.setProjectId('p1');
      api.orgs.members.Memberships = [member(USER_ONE, Role_Enum.Owner)];
      const h = await open('/org/members');
      const el = page(h);
      expect(rowOf(el, USER_ONE.email)).toBeDefined();
      const toggle = el.querySelector<HTMLInputElement>('.project-only input')!;
      toggle.click();
      await flush(h);
      expect(api.orgs.getMembers).toHaveBeenLastCalledWith({ ProjectID: 'p1' });
      expect(rowOf(el, USER_ONE.email)).toBeUndefined();

      const { scope, role } = await form(h, THIRD.email);
      await scope.open();
      expect(await (await scope.getOptionGroups())[0].getLabelText()).toBe('Projects');
      await scope.clickOptions({ text: 'Organization' });
      await role.open();
      await role.clickOptions({ text: 'Owner' });
      await save(h);
      expect(toggle.checked).toBe(false);
      expect(api.orgs.getMembers).toHaveBeenLastCalledWith({ ProjectID: '' });
      expect(rowOf(el, THIRD.email)?.textContent).toContain('Invited');
      expect(api.user.projectId).toBe('p1');
    });

    it('offers only the list to a project-only reader and follows the selected project', async () => {
      api.user.setProjectId('p1');
      api.orgs.members.Memberships = [member(THIRD, Role_Enum.Viewer, 'p1')];
      api.auth.scope = callerScope(Role_Enum.Security, ['/pb.Orgs/GetMembers', '/pb.Orgs/GetOrg']);
      api.auth.scope.RoleSource = RoleSource_Enum.Project;
      api.auth.scope.ProjectRoles = { p1: 'Security' };
      const h = await open('/org/members');
      expect(api.orgs.getMembers).toHaveBeenCalledWith({ ProjectID: 'p1' });
      expect(page(h).querySelector('.project-only')).toBeNull();
      expect(page(h).querySelector('.register-button')).toBeNull();
      expect(texts(page(h), 'th')).toEqual(['Member', 'Role', 'Scope', 'Status']);
      expect(page(h).querySelector('.row-actions')).toBeNull();
    });

    it('changes a role at the scope of the grant and keeps the refusal of the server in the dialog', async () => {
      api.orgs.members.Memberships = [
        member(USER_ONE, Role_Enum.Owner),
        member(USER_TWO, Role_Enum.Security),
        member(THIRD, Role_Enum.Viewer, 'p1'),
      ];
      api.orgs.changeMemberRole.mockRejectedValueOnce(
        new RpcError('unable to find member', 'NOT_FOUND'),
      );
      const h = await open('/org/members');
      const el = page(h);
      // the own grant and the last Owner have no action
      expect(rowOf(el, USER_ONE.email)?.querySelector('.self-tag')?.textContent).toBe('You');
      expect(rowOf(el, USER_ONE.email)?.querySelector('.last-owner')?.textContent).toBe(
        'The organization keeps one Owner',
      );
      expect(rowOf(el, USER_ONE.email)?.querySelector('button')).toBeNull();

      const role = await changeRole(h, USER_TWO.email);
      const dialog = () => document.querySelector('app-change-role-dialog');
      expect(dialog()?.textContent).toContain(`${USER_TWO.email} is Security · Organization`);
      const saveButton = () => dialog()?.querySelector<HTMLButtonElement>('.save-button');
      expect(saveButton()?.disabled).toBe(true);
      await role.open();
      expect(await Promise.all((await role.getOptions()).map((o) => o.getText()))).toEqual([
        'Viewer',
        'User',
        'Support',
        'Security',
        'Admin',
        'Billing',
        'Owner',
      ]);
      await role.clickOptions({ text: 'Admin' });
      await flush(h);
      expect(saveButton()?.disabled).toBe(false);
      submit(dialog()?.querySelector('form'));
      await flush(h);
      expect(dialog()?.querySelector('.request-error')?.textContent).toContain(
        'unable to find member',
      );
      submit(dialog()?.querySelector('form'));
      await flush(h);
      expect(api.orgs.changeMemberRole).toHaveBeenLastCalledWith({
        UserID: USER_TWO.id,
        Role: Role_Enum.Admin,
        ProjectID: '',
      });
      expect(dialog()).toBeNull();
      expect(texts(rowOf(el, USER_TWO.email) as Element, 'td')[1]).toBe('Admin');

      // a grant in a project takes the roles of a project, and is changed there
      const projectRole = await changeRole(h, THIRD.email);
      expect(dialog()?.textContent).toContain(`${THIRD.email} is Viewer · Payments (p1)`);
      await projectRole.open();
      expect(await projectRole.getOptions({ text: /Owner|Billing/ })).toHaveLength(0);
      await projectRole.clickOptions({ text: 'Security' });
      submit(dialog()?.querySelector('form'));
      await flush(h);
      expect(api.orgs.changeMemberRole).toHaveBeenLastCalledWith({
        UserID: THIRD.id,
        Role: Role_Enum.Security,
        ProjectID: 'p1',
      });
      expect(texts(rowOf(el, THIRD.email) as Element, 'td').slice(1, 3)).toEqual([
        'Security',
        'Payments (p1)',
      ]);
    });

    it('offers an Admin no deletion of the invitation of an Owner', async () => {
      const invite = (ID: string, Role: Role_Enum) =>
        Invite.create({
          ID,
          Email: `${ID}@example.com`,
          Role,
          ExpiresAt: new Date(Date.now() + 3_600_000).toISOString(),
        });
      api.orgs.members.Invites = [
        invite('owner', Role_Enum.Owner),
        invite('viewer', Role_Enum.Viewer),
      ];
      api.auth.scope = callerScope(Role_Enum.Admin, OWNER_METHODS);
      const el = page(await open('/org/members'));
      expect(rowOf(el, 'owner@example.com')?.querySelector('.delete-invite')).toBeNull();
      expect(rowOf(el, 'viewer@example.com')?.querySelector('.delete-invite')).not.toBeNull();
    });

    it('removes a grant and deletes an invitation after a confirmation, each at its scope', async () => {
      api.orgs.members.Memberships = [
        member(USER_ONE, Role_Enum.Owner),
        member(USER_TWO, Role_Enum.Security),
        member(USER_TWO, Role_Enum.Admin, 'p1'),
      ];
      api.orgs.members.Invites = [
        Invite.create({
          ID: 'invite1',
          Email: 'new@example.com',
          Role: Role_Enum.Viewer,
          ProjectID: 'p2',
          ExpiresAt: '2030-12-31T00:00:00Z',
        }),
      ];
      const h = await open('/org/members');
      const el = page(h);
      const confirmDialog = () => document.querySelector('app-confirm-dialog');
      const answer = async (selector: string) => {
        confirmDialog()?.querySelector<HTMLButtonElement>(selector)?.click();
        await flush(h);
      };

      el.querySelectorAll<HTMLButtonElement>('.remove-member')[0].click();
      await flush(h);
      expect(document.activeElement).toBe(
        confirmDialog()?.querySelector('mat-dialog-actions button'),
      );
      expect(confirmDialog()?.textContent).toContain(`Remove ${USER_TWO.email}?`);
      expect(confirmDialog()?.textContent).toContain('loses the Security role · Organization');
      expect(confirmDialog()?.textContent).toContain('A role in a project is a grant of its own');
      await answer('mat-dialog-actions button:not(.confirm-button)');
      expect(api.orgs.deleteMember).not.toHaveBeenCalled();

      el.querySelectorAll<HTMLButtonElement>('.remove-member')[0].click();
      await flush(h);
      await answer('.confirm-button');
      expect(api.orgs.deleteMember).toHaveBeenCalledWith({ UserID: USER_TWO.id, ProjectID: '' });
      // the grant in the project is another grant: it stays
      expect(texts(el, 'td.primary')).toEqual([
        expect.stringContaining(USER_ONE.email),
        expect.stringContaining(USER_TWO.email),
        'new@example.com',
      ]);
      expect(texts(rowOf(el, USER_TWO.email) as Element, 'td').slice(1, 3)).toEqual([
        'Admin',
        'Payments (p1)',
      ]);

      el.querySelector<HTMLButtonElement>('.delete-invite')?.click();
      await flush(h);
      expect(confirmDialog()?.textContent).toContain('invited as Viewer · Web (p2)');
      await answer('.confirm-button');
      expect(api.orgs.deleteInvite).toHaveBeenCalledWith({
        Email: 'new@example.com',
        ProjectID: 'p2',
      });
      expect(rowOf(el, 'new@example.com')).toBeUndefined();

      // a refusal is shown, and the list is read again: it may be what changed
      api.orgs.deleteMember.mockRejectedValueOnce(
        new RpcError('unable to find member', 'NOT_FOUND'),
      );
      const reads = api.orgs.getMembers.mock.calls.length;
      el.querySelector<HTMLButtonElement>('.remove-member')?.click();
      await flush(h);
      await answer('.confirm-button');
      expect(api.orgs.deleteMember).toHaveBeenLastCalledWith({
        UserID: USER_TWO.id,
        ProjectID: 'p1',
      });
      expect(document.querySelector('.error-snackbar')?.textContent).toContain(
        'Could not remove the member',
      );
      expect(api.orgs.getMembers.mock.calls.length).toBe(reads + 1);
      expect(el.querySelector<HTMLButtonElement>('.remove-member')?.disabled).toBe(false);
      // a refusal that cannot pass offers no Retry
      const action = () =>
        document.querySelector<HTMLButtonElement>('.error-snackbar button')?.textContent?.trim();
      expect(action()).toBe('Dismiss');
    });

    it('sends a removal again when the server did not answer and the person asks to retry', async () => {
      api.orgs.members.Memberships = [
        member(USER_ONE, Role_Enum.Owner),
        member(USER_TWO, Role_Enum.Security),
      ];
      api.orgs.deleteMember.mockRejectedValueOnce(
        new RpcError('upstream connect error', 'UNAVAILABLE'),
      );
      const h = await open('/org/members');
      const el = page(h);
      el.querySelector<HTMLButtonElement>('.remove-member')?.click();
      await flush(h);
      document.querySelector<HTMLButtonElement>('app-confirm-dialog .confirm-button')?.click();
      await flush(h);
      expect(api.orgs.deleteMember).toHaveBeenCalledTimes(1);
      // the list is back and usable while the notice waits
      expect(rowOf(el, USER_TWO.email)).toBeDefined();
      expect(el.querySelector<HTMLButtonElement>('.remove-member')?.disabled).toBe(false);
      const retry = document.querySelector<HTMLButtonElement>('.error-snackbar button');
      expect(retry?.textContent?.trim()).toBe('Retry');
      retry?.click();
      await flush(h);
      await flush(h);
      // the same request, without another confirmation
      expect(document.querySelector('app-confirm-dialog')).toBeNull();
      expect(api.orgs.deleteMember).toHaveBeenCalledTimes(2);
      expect(api.orgs.deleteMember).toHaveBeenLastCalledWith({
        UserID: USER_TWO.id,
        ProjectID: '',
      });
      expect(rowOf(el, USER_TWO.email)).toBeUndefined();
    });

    it('leaves an Owner to the Owners, and offers an Admin the roles it grants', async () => {
      api.orgs.members.Memberships = [
        member(USER_ONE, Role_Enum.Admin),
        member(USER_TWO, Role_Enum.Owner),
        member(THIRD, Role_Enum.Owner),
        member(FOURTH, Role_Enum.Billing),
      ];
      api.auth.scope = callerScope(Role_Enum.Admin, OWNER_METHODS);
      signIn(api.user, 'org1', 'Admin');
      const h = await open('/org/members');
      const el = page(h);
      expect(rowOf(el, USER_TWO.email)?.querySelector('button')).toBeNull();
      expect(rowOf(el, THIRD.email)?.querySelector('button')).toBeNull();
      // two Owners: neither is the last one
      expect(el.querySelector('.last-owner')).toBeNull();
      expect(rowOf(el, USER_ONE.email)?.querySelector('button')).toBeNull();
      expect(rowOf(el, FOURTH.email)?.querySelector('.remove-member')).not.toBeNull();
      const role = await changeRole(h, FOURTH.email);
      await role.open();
      expect(await role.getOptions({ text: 'Owner' })).toHaveLength(0);
      expect(await role.getOptions({ text: 'Billing' })).toHaveLength(1);
    });

    it('does not request the list on a direct link without access', async () => {
      api.auth.scope = callerScope(Role_Enum.Viewer, ['/pb.Orgs/GetOrg']);
      const h = await open('/org/members');
      expect(api.orgs.getMembers).not.toHaveBeenCalled();
      expect(page(h).textContent).toContain('does not allow you to view members');
    });
  });

  it('edits the name and the description with UpdateOrg', async () => {
    const h = await open('/org/general');
    const el = page(h);
    el.querySelector<HTMLButtonElement>('.edit-button')?.click();
    h.detectChanges();
    expect(el.querySelector<HTMLInputElement>('input[formControlName="Name"]')?.value).toBe('Acme');
    setValue(el.querySelector('input[formControlName="Name"]'), 'Acme Inc');
    setValue(el.querySelector('textarea[formControlName="Description"]'), 'Rockets');
    submit(el.querySelector('form.org-form'));
    await flush(h);
    expect(api.orgs.updateOrg).toHaveBeenCalledWith({ Name: 'Acme Inc', Description: 'Rockets' });
    expect(el.querySelector('form.org-form')).toBeNull();
    expect(el.querySelector('h1')?.textContent).toBe('Acme Inc');
    expect(texts(el, '.kv-list dd')).toContain('Rockets');
  });

  it('keeps the refusal of UpdateOrg next to the form', async () => {
    api.orgs.updateOrg.mockRejectedValueOnce(
      new RpcError('org name is already in use', 'ALREADY_EXISTS'),
    );
    const h = await open('/org/general');
    const el = page(h);
    el.querySelector<HTMLButtonElement>('.edit-button')?.click();
    h.detectChanges();
    setValue(el.querySelector('input[formControlName="Name"]'), 'Globex');
    submit(el.querySelector('form.org-form'));
    await flush(h);
    expect(el.querySelector('.form-error')?.textContent).toContain('already in use');
    expect(el.querySelector('form.org-form')).not.toBeNull();
    expect(el.querySelector('h1')?.textContent).toBe('Acme');
  });

  it('deletes the org after a typed confirmation and asks for another org', async () => {
    const h = await open('/org/general');
    page(h).querySelector<HTMLButtonElement>('.danger-button')?.click();
    await flush(h);
    const dialog = document.querySelector('app-confirm-dialog');
    expect(dialog?.textContent).toContain('Delete Acme?');
    expect(document.activeElement).toBe(dialog?.querySelector('input'));
    expect(dialog?.querySelector('input')?.getAttribute('aria-describedby')).toContain(
      dialog?.querySelector('mat-hint')?.id,
    );
    const confirm = dialog?.querySelector<HTMLButtonElement>('.confirm-button');
    expect(confirm?.disabled).toBe(true);
    setValue(dialog?.querySelector('input'), 'acme');
    await flush(h);
    expect(confirm?.disabled).toBe(false);
    confirm?.click();
    await flush(h);
    expect(api.orgs.deleteOrg).toHaveBeenCalledTimes(1);
    expect(TestBed.inject(Router).url).toBe('/auth/select-org');
    expect(document.querySelector('app-confirm-dialog')).toBeNull();
  });

  it('lists the projects with their status and registers one', async () => {
    const h = await open('/org/projects');
    const el = page(h);
    expect(texts(el, 'td.primary .row-sub')).toEqual(['legacy', 'payments', 'web']);
    expect(texts(el, 'app-status-chip')).toEqual(['Inactive', 'Active', 'Active']);
    expect(el.querySelector('th:last-child')?.getAttribute('aria-label')).toBe('Actions');
    expect(el.querySelectorAll('.edit-project')).toHaveLength(3);
    expect(el.querySelectorAll('.delete-project')).toHaveLength(2);

    el.querySelector<HTMLButtonElement>('.register-button')?.click();
    await flush(h);
    const dialog = document.querySelector('app-project-dialog');
    expect(dialog).not.toBeNull();
    expect(texts(dialog!, 'mat-label')).toEqual(['Name', 'Description', 'Alias']);
    expect(dialog?.querySelector('mat-hint')?.textContent).toContain('Leave blank for the server');
    setValue(dialog?.querySelector('input[formControlName="Alias"]'), 'billing');
    setValue(dialog?.querySelector('input[formControlName="Name"]'), 'Billing');
    submit(dialog?.querySelector('form'));
    await flush(h);
    expect(api.orgs.registerProject).toHaveBeenCalledWith({
      Alias: 'billing',
      Name: 'Billing',
      Description: '',
    });
    expect(document.querySelector('app-project-dialog')).toBeNull();
    expect(api.orgs.listProjects).toHaveBeenCalledTimes(2);
    expect(texts(el, 'td.primary .row-sub')).toEqual(['billing', 'legacy', 'payments', 'web']);
  });

  it('keeps the refusal of RegisterProject in the dialog', async () => {
    api.orgs.registerProject.mockRejectedValueOnce(
      new RpcError('project alias is already in use', 'ALREADY_EXISTS'),
    );
    const h = await open('/org/projects');
    page(h).querySelector<HTMLButtonElement>('.register-button')?.click();
    await flush(h);
    const dialog = document.querySelector('app-project-dialog');
    submit(dialog?.querySelector('form'));
    await flush(h);
    expect(api.orgs.registerProject).not.toHaveBeenCalled();
    expect(texts(dialog as ParentNode, 'mat-error')).toEqual(['A name is required.']);

    setValue(dialog?.querySelector('input[formControlName="Alias"]'), 'web');
    setValue(dialog?.querySelector('input[formControlName="Name"]'), 'Web 2');
    submit(dialog?.querySelector('form'));
    await flush(h);
    expect(dialog?.querySelector('.form-error')?.textContent).toContain('already in use');
    expect(document.querySelector('app-project-dialog')).not.toBeNull();
    dialog?.querySelector<HTMLButtonElement>('button[mat-dialog-close]')?.click();
    await flush(h);
    expect(document.querySelector('app-project-dialog')).toBeNull();
  });

  it('edits a project, and deletes one after a typed confirmation, clearing its selection', async () => {
    api.user.setProjectId('p1');
    const h = await open('/org/projects');
    const el = page(h);
    el.querySelectorAll<HTMLButtonElement>('.edit-project')[1].click();
    await flush(h);
    const dialog = document.querySelector('app-project-dialog');
    const alias = dialog?.querySelector<HTMLInputElement>('input[formControlName="Alias"]');
    expect(alias?.value).toBe('payments');
    expect(alias?.readOnly).toBe(true);
    setValue(dialog?.querySelector('input[formControlName="Name"]'), 'Payments EU');
    submit(dialog?.querySelector('form'));
    await flush(h);
    expect(api.orgs.updateProject).toHaveBeenCalledWith({
      ProjectID: 'p1',
      Name: 'Payments EU',
      Description: '',
    });
    expect(texts(el, 'td.primary')).toContain('Payments EUpayments');

    el.querySelectorAll<HTMLButtonElement>('.delete-project')[0].click();
    await flush(h);
    const confirm = document.querySelector('app-confirm-dialog');
    expect(confirm?.textContent).toContain('Delete Payments EU?');
    setValue(confirm?.querySelector('input'), 'payments');
    await flush(h);
    confirm?.querySelector<HTMLButtonElement>('.confirm-button')?.click();
    await flush(h);
    expect(api.orgs.deleteProject).toHaveBeenCalledWith({ ProjectID: 'p1' });
    expect(api.user.projectId).toBe('');
    expect(texts(el, 'app-status-chip')).toEqual(['Inactive', 'Inactive', 'Active']);
  });
});
