import { PartialMessage } from '@protobuf-ts/runtime';
import { ListEventsRequest } from 'src/services/trustyca/protogen/orgs';
import { Event, EventType_Enum } from 'src/services/trustyca/protogen/types';

/**
 * The rules of the audit events, without Angular (DESIGN.md sections 8.7
 * and 9, `server/service/orgs/events.go` of trustyca): what the filters
 * send to `Orgs.ListEvents`, how the types are grouped, who an event is by
 * and which page shows what it is about.
 */

const T = EventType_Enum;

/** The event types of the filter, by what they are about; every type but Unknown is in one group */
export const EVENT_GROUPS: readonly { label: string; types: readonly EventType_Enum[] }[] = [
  {
    label: 'Organization',
    types: [
      T.OrgCreated,
      T.OrgUpdated,
      T.OrgDeleted,
      T.OrganizationDisabled,
      T.OrganizationEnabled,
      T.PolicyChanged,
    ],
  },
  { label: 'Projects', types: [T.ProjectCreated, T.ProjectUpdated, T.ProjectDeleted] },
  {
    label: 'Members',
    types: [
      T.OrgMemberInvited,
      T.OrgMemberInviteDeleted,
      T.OrgMemberAccepted,
      T.OrgMemberAdded,
      T.OrgMemberRoleChanged,
      T.OrgMemberRemoved,
      T.ProjectMemberInvited,
      T.ProjectMemberInviteDeleted,
      T.ProjectMemberAccepted,
      T.ProjectMemberAdded,
      T.ProjectMemberRoleChanged,
      T.ProjectMemberRemoved,
    ],
  },
  {
    label: 'Sign-in and API keys',
    types: [
      T.UserSignup,
      T.UserSignedIn,
      T.UserSignedOut,
      T.UserDisabled,
      T.UserEnabled,
      T.TokenRevoked,
      T.APIKeyCreated,
      T.APIKeyLogin,
      T.APIKeyDeleted,
    ],
  },
  {
    label: 'Key providers',
    types: [
      T.KeyProviderRegistered,
      T.KeyProviderVerified,
      T.KeyProviderUpdated,
      T.KeyProviderDeleted,
      T.KeyProviderCheckFailed,
      T.KeyProviderCheckPassed,
    ],
  },
  {
    label: 'Issuers and roots',
    types: [
      T.IssuerRegistered,
      T.IssuerActivated,
      T.IssuerUpdated,
      T.IssuerDeleted,
      T.RootRegistered,
    ],
  },
  { label: 'Profiles', types: [T.ProfileRegistered, T.ProfileDeleted] },
  {
    label: 'Certificates and CRLs',
    types: [T.CertificateIssued, T.CertificateRevoked, T.CrlPublished, T.CrlImported],
  },
  {
    label: 'Ceremonies',
    types: [
      T.CeremonyCreated,
      T.CeremonyApproved,
      T.CeremonyRejected,
      T.CeremonyExecuted,
      T.CeremonyCanceled,
    ],
  },
];

export interface EventFilters {
  /** The project of the toolbar, '' for the org and every project the caller reads */
  readonly projectId: string;
  /** Unknown for every type */
  readonly type: EventType_Enum;
  /** The first and the last day, 'YYYY-MM-DD' in local time; '' for no bound */
  readonly from: string;
  readonly to: string;
}

/** The start of the local day `offset` days after 'YYYY-MM-DD', in RFC3339; '' for no day or an invalid one */
function dayBound(day: string, offset: number): string {
  const [, y, m, d] = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day) ?? [];
  if (!y) {
    return '';
  }
  const date = new Date(Number(y), Number(m) - 1, Number(d) + offset);
  return isNaN(date.getTime()) ? '' : date.toISOString();
}

/** What is wrong with the days of the filter, '' when nothing: the server refuses an end that is not after the start */
export function rangeError(from: string, to: string): string {
  return from && to && to < from ? 'The last day is before the first.' : '';
}

/**
 * ListEvents for the filters. `After` is inclusive and `Before` exclusive
 * on the server, so the first day starts the range and the day after the
 * last ends it: both days are in.
 */
export function eventListRequest(
  filters: EventFilters,
  limit: number,
  cursor: string,
): PartialMessage<ListEventsRequest> {
  return {
    ProjectID: filters.projectId,
    Type: filters.type,
    After: dayBound(filters.from, 0),
    Before: dayBound(filters.to, 1),
    Limit: limit,
    Cursor: cursor,
  };
}

/** Who an event is by: the person, or the service for what a task or the server did by itself */
export function eventActor(event: Pick<Event, 'Email'>): string {
  return event.Email || 'The service';
}

const MEMBER_EVENTS: ReadonlySet<EventType_Enum> = new Set(
  EVENT_GROUPS.find((g) => g.label === 'Members')?.types,
);

/**
 * The page that shows what an event is about, as router commands, or
 * undefined: the record the event names (`ReferenceID`) when the console
 * has a page of it, or else the list it belongs to. The record may be gone
 * since: its page says so.
 */
export function eventTarget(event: Pick<Event, 'Type' | 'ReferenceID'>): string[] | undefined {
  const id = event.ReferenceID;
  switch (event.Type) {
    case T.IssuerRegistered:
    case T.IssuerActivated:
    case T.IssuerUpdated:
      return id ? ['/issuers', id] : ['/issuers'];
    case T.IssuerDeleted:
      return ['/issuers'];
    case T.RootRegistered:
      return ['/roots'];
    case T.ProfileRegistered:
      return id ? ['/profiles', id] : ['/profiles'];
    case T.ProfileDeleted:
      return ['/profiles'];
    case T.CertificateRevoked:
      return id ? ['/certificates', id] : ['/revocation'];
    case T.CertificateIssued:
      // the event names no certificate
      return ['/certificates'];
    case T.CrlPublished:
    case T.CrlImported:
      return ['/revocation'];
    case T.CeremonyCreated:
    case T.CeremonyApproved:
    case T.CeremonyRejected:
    case T.CeremonyExecuted:
    case T.CeremonyCanceled:
      return id ? ['/ceremonies', id] : ['/ceremonies'];
    case T.PolicyChanged:
      return ['/org/approvals'];
    case T.ProjectCreated:
    case T.ProjectUpdated:
    case T.ProjectDeleted:
      return ['/org/projects'];
    case T.APIKeyCreated:
    case T.APIKeyDeleted:
      return ['/org/api-keys'];
    case T.KeyProviderRegistered:
    case T.KeyProviderVerified:
    case T.KeyProviderUpdated:
    case T.KeyProviderDeleted:
    case T.KeyProviderCheckFailed:
    case T.KeyProviderCheckPassed:
      return ['/org/key-providers'];
    default:
      return MEMBER_EVENTS.has(event.Type) ? ['/org/members'] : undefined;
  }
}
