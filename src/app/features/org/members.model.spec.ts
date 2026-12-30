import { CallerScope } from 'src/services/trustyca/protogen/auth';
import {
  Invite,
  Membership,
  RoleSource_Enum,
  Role_Enum,
} from 'src/services/trustyca/protogen/orgs';
import { canManage, canWithdraw, grantableRoles, isInvite, isLastOwner } from './members.model';

describe('members model', () => {
  const PROJECT = [
    Role_Enum.Viewer,
    Role_Enum.User,
    Role_Enum.Support,
    Role_Enum.Security,
    Role_Enum.Admin,
  ];
  const scope = (role: Role_Enum, projectRoles: Record<string, string> = {}) =>
    CallerScope.create({
      OrgID: 'org1',
      Role: role,
      RoleSource: RoleSource_Enum.Direct,
      ProjectRoles: projectRoles,
    });
  const member = (userId: string, role: Role_Enum, projectId = '') =>
    Membership.create({
      ID: 'm' + userId + projectId,
      UserID: userId,
      Role: role,
      ProjectID: projectId,
    });

  it('grants what the server lets the caller grant at a scope', () => {
    expect(grantableRoles(scope(Role_Enum.Owner), '')).toEqual([
      ...PROJECT,
      Role_Enum.Billing,
      Role_Enum.Owner,
    ]);
    expect(grantableRoles(scope(Role_Enum.Admin), '')).toEqual([...PROJECT, Role_Enum.Billing]);
    // a project takes neither Owner nor Billing, whoever grants
    expect(grantableRoles(scope(Role_Enum.Owner), 'p1')).toEqual(PROJECT);
    expect(grantableRoles(scope(Role_Enum.Admin), 'p1')).toEqual(PROJECT);
    expect(grantableRoles(scope(Role_Enum.Security), '')).toEqual([]);
    expect(grantableRoles(scope(Role_Enum.Security), 'p1')).toEqual([]);
    expect(grantableRoles(undefined, '')).toEqual([]);

    // an Admin of a project grants in that project and nowhere else
    const projectAdmin = CallerScope.create({
      Role: Role_Enum.Admin,
      RoleSource: RoleSource_Enum.Project,
      ProjectRoles: { p1: 'Admin', p2: 'Viewer' },
    });
    expect(grantableRoles(projectAdmin, 'p1')).toEqual(PROJECT);
    expect(grantableRoles(projectAdmin, 'p2')).toEqual([]);
    expect(grantableRoles(projectAdmin, '')).toEqual([]);
    expect(grantableRoles(scope(Role_Enum.Viewer, { p1: 'Admin' }), 'p1')).toEqual(PROJECT);
  });

  it('knows the last Owner of the org', () => {
    const owner = member('1', Role_Enum.Owner);
    const second = member('2', Role_Enum.Owner);
    const admin = member('3', Role_Enum.Admin);
    expect(isLastOwner(owner, [owner, admin])).toBe(true);
    expect(isLastOwner(owner, [owner, second, admin])).toBe(false);
    expect(isLastOwner(admin, [owner, admin])).toBe(false);
    // a list narrowed to a project holds no Owner: nothing there is the last one
    expect(isLastOwner(member('4', Role_Enum.Admin, 'p1'), [])).toBe(false);
  });

  it('withdraws an invitation of a role the caller may grant, or one that has expired', () => {
    const now = Date.parse('2026-12-30T12:00:00Z');
    const invite = (role: Role_Enum, over: Partial<Invite> = {}) =>
      Invite.create({ Role: role, ExpiresAt: '2027-01-05T12:00:00Z', ...over });
    const admin = scope(Role_Enum.Admin);
    expect(canWithdraw(invite(Role_Enum.Owner), scope(Role_Enum.Owner), now)).toBe(true);
    expect(canWithdraw(invite(Role_Enum.Owner), admin, now)).toBe(false);
    expect(canWithdraw(invite(Role_Enum.Admin), admin, now)).toBe(true);
    const expired = invite(Role_Enum.Owner, { ExpiresAt: '2026-12-30T12:00:00Z' });
    expect(canWithdraw(expired, admin, now)).toBe(true);
    // an Admin of a project withdraws the invitations of that project
    const projectAdmin = scope(Role_Enum.Viewer, { p1: 'Admin' });
    expect(canWithdraw(invite(Role_Enum.User, { ProjectID: 'p1' }), projectAdmin, now)).toBe(true);
    expect(canWithdraw(invite(Role_Enum.User, { ProjectID: 'p2' }), projectAdmin, now)).toBe(false);
    expect(canWithdraw(invite(Role_Enum.User), projectAdmin, now)).toBe(false);
  });

  it('manages a grant the caller may grant, but not its own nor the last Owner', () => {
    const owner = member('1', Role_Enum.Owner);
    const second = member('2', Role_Enum.Owner);
    const security = member('3', Role_Enum.Security);
    const inProject = member('3', Role_Enum.Viewer, 'p1');
    const all = [owner, second, security, inProject];
    expect(canManage(security, all, scope(Role_Enum.Owner), '1')).toBe(true);
    expect(canManage(second, all, scope(Role_Enum.Owner), '1')).toBe(true);
    expect(canManage(owner, all, scope(Role_Enum.Owner), '1')).toBe(false);
    expect(canManage(owner, [owner, security], scope(Role_Enum.Owner), '9')).toBe(false);
    // an Admin does not reach an Owner
    expect(canManage(second, all, scope(Role_Enum.Admin), '9')).toBe(false);
    expect(canManage(security, all, scope(Role_Enum.Admin), '9')).toBe(true);
    expect(canManage(inProject, all, scope(Role_Enum.Viewer, { p1: 'Admin' }), '9')).toBe(true);
    expect(canManage(security, all, scope(Role_Enum.Viewer, { p1: 'Admin' }), '9')).toBe(false);
    expect(isInvite(security)).toBe(false);
  });
});
