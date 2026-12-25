import { EventType_Enum } from 'src/services/trustyca/protogen/types';
import {
  EVENT_GROUPS,
  eventActor,
  eventListRequest,
  eventTarget,
  rangeError,
} from './events.model';

const T = EventType_Enum;

describe('the audit events model', () => {
  it('has every event type but Unknown in one group of the filter', () => {
    const grouped = EVENT_GROUPS.flatMap((g) => g.types);
    const all = Object.values(EventType_Enum).filter(
      (v): v is EventType_Enum => typeof v === 'number' && v !== T.Unknown,
    );
    expect([...grouped].sort((a, b) => a - b)).toEqual(all.sort((a, b) => a - b));
    expect(new Set(grouped).size).toBe(grouped.length);
  });

  describe('the request', () => {
    const filters = { projectId: '', type: T.Unknown, from: '', to: '' };

    it('lists every event of the scope without filters', () => {
      expect(eventListRequest(filters, 50, 'initial')).toEqual({
        ProjectID: '',
        Type: T.Unknown,
        After: '',
        Before: '',
        Limit: 50,
        Cursor: 'initial',
      });
    });

    it('names the project, the type and the page', () => {
      expect(
        eventListRequest({ ...filters, projectId: 'p1', type: T.CertificateRevoked }, 25, 'c2'),
      ).toMatchObject({ ProjectID: 'p1', Type: T.CertificateRevoked, Limit: 25, Cursor: 'c2' });
    });

    it('covers both days: from the start of the first to the start of the day after the last', () => {
      const req = eventListRequest({ ...filters, from: '2026-12-01', to: '2026-12-19' }, 50, '');
      expect(req.After).toBe(new Date(2026, 11, 1).toISOString());
      expect(req.Before).toBe(new Date(2026, 11, 20).toISOString());
      // one day is a whole day
      const day = eventListRequest({ ...filters, from: '2026-12-31', to: '2026-12-31' }, 50, '');
      expect(day.After).toBe(new Date(2026, 11, 31).toISOString());
      expect(day.Before).toBe(new Date(2027, 0, 1).toISOString());
    });

    it('sends one bound alone, and none for what is not a day', () => {
      expect(eventListRequest({ ...filters, from: '2026-12-01' }, 50, '')).toMatchObject({
        After: new Date(2026, 11, 1).toISOString(),
        Before: '',
      });
      expect(eventListRequest({ ...filters, to: '2026-12-01' }, 50, '')).toMatchObject({
        After: '',
        Before: new Date(2026, 11, 2).toISOString(),
      });
      expect(
        eventListRequest({ ...filters, from: 'soon', to: '12/01/2026' }, 50, ''),
      ).toMatchObject({ After: '', Before: '' });
    });
  });

  it('refuses a last day before the first', () => {
    expect(rangeError('2026-12-19', '2026-12-01')).toBe('The last day is before the first.');
    expect(rangeError('2026-12-01', '2026-12-01')).toBe('');
    expect(rangeError('2026-12-01', '')).toBe('');
    expect(rangeError('', '2026-12-01')).toBe('');
  });

  it('names the person, or the service for what no person did', () => {
    expect(eventActor({ Email: 'user1@trustyca.io' })).toBe('user1@trustyca.io');
    expect(eventActor({ Email: '' })).toBe('The service');
  });

  describe('the page of what an event is about', () => {
    const target = (Type: EventType_Enum, ReferenceID = '') => eventTarget({ Type, ReferenceID });

    it('is the record the event names, when the console has its page', () => {
      expect(target(T.IssuerActivated, 'i1')).toEqual(['/issuers', 'i1']);
      expect(target(T.IssuerRegistered, 'i1')).toEqual(['/issuers', 'i1']);
      expect(target(T.ProfileRegistered, 'pf1')).toEqual(['/profiles', 'pf1']);
      expect(target(T.CertificateRevoked, 'c1')).toEqual(['/certificates', 'c1']);
      expect(target(T.CeremonyApproved, 'cm1')).toEqual(['/ceremonies', 'cm1']);
      expect(target(T.CeremonyExecuted, 'cm1')).toEqual(['/ceremonies', 'cm1']);
    });

    it('is the list for a record that is gone, or that the event does not name', () => {
      expect(target(T.IssuerDeleted, 'i1')).toEqual(['/issuers']);
      expect(target(T.ProfileDeleted, 'pf1')).toEqual(['/profiles']);
      expect(target(T.CertificateIssued)).toEqual(['/certificates']);
      expect(target(T.IssuerUpdated)).toEqual(['/issuers']);
      expect(target(T.CrlPublished, 'crl1')).toEqual(['/revocation']);
      expect(target(T.CrlImported, 'crl1')).toEqual(['/revocation']);
      expect(target(T.RootRegistered, 'r1')).toEqual(['/roots']);
    });

    it('is the tab of the organization for its own records', () => {
      expect(target(T.OrgMemberInvited, 'inv1')).toEqual(['/org/members']);
      expect(target(T.ProjectMemberRoleChanged)).toEqual(['/org/members']);
      expect(target(T.APIKeyCreated, 'k1')).toEqual(['/org/api-keys']);
      expect(target(T.KeyProviderRegistered, 'kp1')).toEqual(['/org/key-providers']);
      expect(target(T.KeyProviderCheckFailed, 'kp1')).toEqual(['/org/key-providers']);
      expect(target(T.KeyProviderDeleted, 'kp1')).toEqual(['/org/key-providers']);
      expect(target(T.PolicyChanged, 'pol1')).toEqual(['/org/approvals']);
      expect(target(T.ProjectCreated, 'p1')).toEqual(['/org/projects']);
    });

    it('is none for a sign-in or a change of the organization itself', () => {
      expect(target(T.UserSignedIn, '42')).toBeUndefined();
      expect(target(T.APIKeyLogin, 'k1')).toBeUndefined();
      expect(target(T.OrgUpdated, 'org1')).toBeUndefined();
      expect(target(T.Unknown)).toBeUndefined();
    });
  });
});
