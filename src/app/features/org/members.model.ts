import { CallerScope } from 'src/services/trustyca/protogen/auth';
import {
  Invite,
  Membership,
  RoleSource_Enum,
  Role_Enum,
} from 'src/services/trustyca/protogen/orgs';

/** A row of the Members tab: a grant, or an invitation that waits for a sign-in */
export type MemberRow = Membership | Invite;

export function isInvite(row: MemberRow): row is Invite {
  return 'ExpiresAt' in row;
}

/** The roles a project takes: the server refuses Owner and Billing there */
const PROJECT_ROLES: readonly Role_Enum[] = [
  Role_Enum.Viewer,
  Role_Enum.User,
  Role_Enum.Support,
  Role_Enum.Security,
  Role_Enum.Admin,
];

/**
 * The roles the caller may grant, change or take away at a scope, as the
 * server decides it (DESIGN.md section 8.7): an Admin of the org any role
 * but Owner, an Owner any role, and in a project its roles for an Admin of
 * the org or of that project. Nothing for anyone else.
 */
export function grantableRoles(scope: CallerScope | undefined, projectId: string): Role_Enum[] {
  if (!scope) {
    return [];
  }
  // a role resolved from a project grant is no role in the org itself
  const orgRole = scope.RoleSource === RoleSource_Enum.Project ? Role_Enum.None : scope.Role;
  const orgAdmin = orgRole === Role_Enum.Admin || orgRole === Role_Enum.Owner;
  if (projectId) {
    const projectAdmin = scope.ProjectRoles[projectId] === Role_Enum[Role_Enum.Admin];
    return orgAdmin || projectAdmin ? [...PROJECT_ROLES] : [];
  }
  if (!orgAdmin) {
    return [];
  }
  return orgRole === Role_Enum.Owner
    ? [...PROJECT_ROLES, Role_Enum.Billing, Role_Enum.Owner]
    : [...PROJECT_ROLES, Role_Enum.Billing];
}

/**
 * True when the grant is the only Owner of the org among the grants: the
 * server neither removes nor demotes it. The grants are those of the org,
 * which the list holds when no project narrows it.
 */
export function isLastOwner(member: Membership, memberships: readonly Membership[]): boolean {
  const owns = (m: Membership) => !m.ProjectID && m.Role === Role_Enum.Owner;
  return owns(member) && memberships.filter(owns).length <= 1;
}

/**
 * True when the caller may withdraw the invitation, as the server decides it:
 * its role is one the caller grants at its scope, or it has expired and grants
 * nothing any more.
 */
export function canWithdraw(
  invite: Invite,
  scope: CallerScope | undefined,
  now = Date.now(),
): boolean {
  const expiresAt = Date.parse(invite.ExpiresAt);
  return expiresAt <= now || grantableRoles(scope, invite.ProjectID).includes(invite.Role);
}

/**
 * True when the caller may change or remove the grant: its role is one the
 * caller grants at its scope, it is not the last Owner, and it is not the
 * caller's own, which another Admin changes.
 */
export function canManage(
  member: Membership,
  memberships: readonly Membership[],
  scope: CallerScope | undefined,
  callerId: string,
): boolean {
  return (
    member.UserID !== callerId &&
    grantableRoles(scope, member.ProjectID).includes(member.Role) &&
    !isLastOwner(member, memberships)
  );
}
