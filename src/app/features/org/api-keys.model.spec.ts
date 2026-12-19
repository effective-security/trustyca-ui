import { APIKey } from 'src/services/trustyca/protogen/orgs';
import { ItemStatus_Enum } from 'src/services/trustyca/protogen/types';
import {
  ALL_SCOPES,
  DEFAULT_SCOPES,
  KNOWN_SCOPES,
  apiKeyState,
  createdBy,
  dayAfter,
  expiryAfter,
  expiryOn,
  isKnownScope,
  requestedScopes,
  scopeCovers,
  scopeLabel,
} from './api-keys.model';

describe('API keys model', () => {
  const NOW = new Date(2026, 11, 18, 12, 0, 0).getTime();

  it('knows the scopes of the server and its wildcards', () => {
    expect(KNOWN_SCOPES).toEqual([
      'org:read',
      'project:read',
      'ca:read',
      'ca:write',
      'certs:read',
      'certs:issue',
      'certs:revoke',
    ]);
    expect(DEFAULT_SCOPES.every(isKnownScope)).toBe(true);
    expect(isKnownScope(ALL_SCOPES)).toBe(true);
    expect(isKnownScope('certs:*')).toBe(true);
    expect(isKnownScope('ca:*')).toBe(true);
    expect(isKnownScope('certs:delete')).toBe(false);
    expect(isKnownScope('keys:*')).toBe(false);
    expect(isKnownScope('')).toBe(false);
  });

  it('covers a scope exactly, through * and through the prefix of its family', () => {
    expect(scopeCovers(['ca:read'], 'ca:read')).toBe(true);
    expect(scopeCovers(['ca:read'], 'ca:write')).toBe(false);
    expect(scopeCovers(['*'], 'certs:revoke')).toBe(true);
    expect(scopeCovers(['certs:*'], 'certs:revoke')).toBe(true);
    expect(scopeCovers(['certs:*'], 'ca:read')).toBe(false);
    expect(scopeCovers([' org:read '], 'org:read')).toBe(true);
    expect(scopeCovers([], 'org:read')).toBe(false);
  });

  it('asks for the least scopes that say what is selected, in the order of the server', () => {
    expect(requestedScopes(['certs:issue', 'org:read'])).toEqual(['org:read', 'certs:issue']);
    // a wildcard stands for its family, and * for everything
    expect(requestedScopes(['certs:read', 'certs:*', 'ca:read'])).toEqual(['ca:read', 'certs:*']);
    expect(requestedScopes(['ca:read', '*', 'certs:*'])).toEqual(['*']);
    expect(requestedScopes(['keys:rotate'])).toEqual([]);
    expect(requestedScopes([])).toEqual([]);
  });

  it('says what a scope allows, and nothing for one it does not know', () => {
    expect(scopeLabel('certs:issue')).toBe('Issue certificates and label them');
    expect(scopeLabel('*')).toBe('Everything an API key may call');
    expect(scopeLabel('ca:*')).toBe(
      'Certificate authority: every scope, also the ones added later',
    );
    expect(scopeLabel('keys:rotate')).toBe('');
  });

  it('shows an Active key past its expiry as expired, as the sign-in refuses it', () => {
    const key = (status: ItemStatus_Enum, expiresAt: string) =>
      APIKey.create({ Status: status, ExpiresAt: expiresAt });
    const later = new Date(NOW + 1000).toISOString();
    const earlier = new Date(NOW - 1000).toISOString();
    expect(apiKeyState(key(ItemStatus_Enum.Active, later), NOW)).toEqual({
      label: 'Active',
      tone: 'active',
    });
    expect(apiKeyState(key(ItemStatus_Enum.Active, earlier), NOW).label).toBe('Expired');
    expect(apiKeyState(key(ItemStatus_Enum.Active, ''), NOW).label).toBe('Active');
    expect(apiKeyState(key(ItemStatus_Enum.Inactive, later), NOW).label).toBe('Inactive');
    expect(apiKeyState(key(ItemStatus_Enum.Invalid, later), NOW).tone).toBe('destroyed');
    expect(apiKeyState(key(ItemStatus_Enum.Unknown, later), NOW).label).toBe('Unknown');
  });

  it('reads who created a key from its metadata', () => {
    expect(
      createdBy(APIKey.create({ Metadata: [{ Key: 'created_by', Value: 'a@acme.test' }] })),
    ).toBe('a@acme.test');
    expect(createdBy(APIKey.create())).toBe('');
  });

  it('writes an expiry the API takes: a lifetime from now, or the end of a local day', () => {
    expect(expiryAfter(90, Date.UTC(2026, 11, 18, 10, 30, 15, 250))).toBe('2027-03-18T10:30:15Z');
    const day = dayAfter(1, NOW);
    expect(day).toBe('2026-12-19');
    expect(expiryOn(day, NOW)).toBe(
      new Date(2026, 11, 19, 23, 59, 59).toISOString().replace('.000Z', 'Z'),
    );
    // today is still ahead until its end; a day that is over is refused, as the server would
    expect(expiryOn(dayAfter(0, NOW), NOW)).not.toBe('');
    expect(expiryOn(dayAfter(-1, NOW), NOW)).toBe('');
    expect(expiryOn('2027-02-30', NOW)).toBe('');
    expect(expiryOn('next week', NOW)).toBe('');
    expect(expiryOn('', NOW)).toBe('');
  });
});
