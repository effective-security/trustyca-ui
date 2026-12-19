import { CertificateStatus_Enum, IssuerStatus_Enum } from 'src/services/trustyca/protogen/pkix';
import { certificate, issuer, profile, upstreamIssuer } from '../../testing/fake-ca';
import {
  CertificateFilters,
  certificateListRequest,
  certificateStatus,
  expiringBefore,
  issuerOptions,
  profileOptions,
  statusForWindow,
  unknownIssuerKeys,
} from './certificates.model';

describe('certificates model', () => {
  const NOW = Date.parse('2026-12-19T12:00:00Z');
  const filters = (over: Partial<CertificateFilters> = {}): CertificateFilters => ({
    projectId: '',
    ikid: '',
    profile: '',
    status: CertificateStatus_Enum.Unknown,
    expiringBefore: '',
    ...over,
  });

  it('sends every filter with the page', () => {
    expect(certificateListRequest(filters(), 25, 'initial')).toEqual({
      ProjectID: '',
      IKID: '',
      Profile: '',
      Status: CertificateStatus_Enum.Unknown,
      ExpiringBefore: '',
      Limit: 25,
      Cursor: 'initial',
    });
    expect(
      certificateListRequest(
        filters({
          projectId: 'p1',
          ikid: 'root-p1',
          profile: 'server',
          status: CertificateStatus_Enum.Revoked,
          expiringBefore: '2027-01-18T12:00:00.000Z',
        }),
        50,
        'c2',
      ),
    ).toEqual({
      ProjectID: 'p1',
      IKID: 'root-p1',
      Profile: 'server',
      Status: CertificateStatus_Enum.Revoked,
      ExpiringBefore: '2027-01-18T12:00:00.000Z',
      Limit: 50,
      Cursor: 'c2',
    });
  });

  it('ends an expiry window that many days from now, in RFC3339', () => {
    expect(expiringBefore(7, NOW)).toBe('2026-12-26T12:00:00.000Z');
    expect(expiringBefore(30, NOW)).toBe('2027-01-18T12:00:00.000Z');
    expect(expiringBefore(90, NOW)).toBe('2027-03-19T12:00:00.000Z');
    expect(expiringBefore(0, NOW)).toBe('');
  });

  it('lists the Active certificates for a window unless a status was picked', () => {
    expect(statusForWindow(CertificateStatus_Enum.Unknown, 30)).toBe(CertificateStatus_Enum.Active);
    expect(statusForWindow(CertificateStatus_Enum.Revoked, 30)).toBe(
      CertificateStatus_Enum.Revoked,
    );
    expect(statusForWindow(CertificateStatus_Enum.Unknown, 0)).toBe(CertificateStatus_Enum.Unknown);
    expect(statusForWindow(CertificateStatus_Enum.Active, 0)).toBe(CertificateStatus_Enum.Active);
  });

  it('shows an Active certificate past its validity as Expired', () => {
    const at = (Status: CertificateStatus_Enum, NotAfter: string) =>
      certificateStatus({ Status, NotAfter }, NOW);
    expect(at(CertificateStatus_Enum.Active, '2027-03-18T10:00:00Z')).toBe(
      CertificateStatus_Enum.Active,
    );
    expect(at(CertificateStatus_Enum.Active, '2026-12-19T11:59:59Z')).toBe(
      CertificateStatus_Enum.Expired,
    );
    // a revocation outlives the validity
    expect(at(CertificateStatus_Enum.Revoked, '2026-01-01T00:00:00Z')).toBe(
      CertificateStatus_Enum.Revoked,
    );
    expect(at(CertificateStatus_Enum.Expired, '2026-01-01T00:00:00Z')).toBe(
      CertificateStatus_Enum.Expired,
    );
    // a date the console cannot read changes nothing
    expect(at(CertificateStatus_Enum.Active, '')).toBe(CertificateStatus_Enum.Active);
  });

  describe('issuer filter', () => {
    const issuers = [
      issuer(),
      issuer({ ID: 'i2', ProjectID: 'p1', Label: 'payments-root', SKID: 'root-p1' }),
      issuer({ ID: 'i3', Label: 'external', Status: IssuerStatus_Enum.Pending, SKID: 'skid-ext' }),
      issuer({ ID: 'i4', Label: 'legacy', Status: IssuerStatus_Enum.Archived, SKID: 'skid-old' }),
      issuer({ ID: 'i5', Label: 'gone', Status: IssuerStatus_Enum.Destroyed, SKID: 'skid-gone' }),
      issuer({ ID: 'i6', ProjectID: 'p2', Label: 'web', SKID: 'skid-web' }),
      upstreamIssuer(),
    ];
    const keys = (projectId: string) => issuerOptions(issuers, projectId).map((o) => o.ikid);

    it('offers the issuers that signed here, the retired ones included, by label', () => {
      expect(keys('')).toEqual(['skid-gone', 'a1b2c3d4e5f6', 'skid-old', 'root-p1', 'skid-web']);
      expect(issuerOptions(issuers, '')[0]).toEqual({
        ikid: 'skid-gone',
        label: 'gone',
        projectId: '',
        status: IssuerStatus_Enum.Destroyed,
      });
    });

    it('keeps to the issuers of the project and the org-wide ones', () => {
      expect(keys('p1')).toEqual(['skid-gone', 'a1b2c3d4e5f6', 'skid-old', 'root-p1']);
      expect(keys('p2')).toEqual(['skid-gone', 'a1b2c3d4e5f6', 'skid-old', 'skid-web']);
    });

    it('offers a key once and skips an issuer without one', () => {
      const twice = [
        issuer(),
        issuer({ ID: 'i7', Label: 'again' }),
        issuer({ ID: 'i8', Label: 'none', SKID: '' }),
      ];
      expect(issuerOptions(twice, '').map((o) => o.label)).toEqual(['issuing']);
    });
  });

  it('offers the profile labels of the scope once each', () => {
    const profiles = [
      profile(),
      profile({ ID: 'pf2', Label: 'client' }),
      profile({ ID: 'pf4', ProjectID: 'p1', Label: 'payments-ca' }),
      profile({ ID: 'pf5', ProjectID: 'p1', Label: 'server' }),
      profile({ ID: 'pf6', ProjectID: 'p2', Label: 'web' }),
    ];
    expect(profileOptions(profiles, '')).toEqual(['client', 'payments-ca', 'server', 'web']);
    expect(profileOptions(profiles, 'p1')).toEqual(['client', 'payments-ca', 'server']);
    expect(profileOptions(profiles, 'p2')).toEqual(['client', 'server', 'web']);
  });

  it('names the issuer keys of a page that are not known, once each', () => {
    const page = [
      certificate(),
      certificate({ ID: 'c2', IKID: 'skid-old' }),
      certificate({ ID: 'c3', IKID: 'skid-old' }),
      certificate({ ID: 'c4', IKID: 'root-p1' }),
      certificate({ ID: 'c5', IKID: '' }),
    ];
    expect(unknownIssuerKeys(page, (ikid) => ikid === 'a1b2c3d4e5f6')).toEqual([
      'skid-old',
      'root-p1',
    ]);
    expect(unknownIssuerKeys(page, () => true)).toEqual([]);
  });
});
