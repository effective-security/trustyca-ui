import { SummaryResponse } from 'src/services/trustyca/protogen/ca';
import {
  AuthorityType_Enum,
  CertificateStatus_Enum,
  Crl,
  IssuerStatus_Enum,
} from 'src/services/trustyca/protogen/pkix';
import { certificate, issuer, upstreamIssuer } from '../../testing/fake-ca';
import {
  countText,
  crlIssuers,
  crlsToRenew,
  dashboardTiles,
  derivedCounts,
  expiringPerWeek,
  expiringRows,
  hasCrlsToRenew,
  issuedPerDay,
  issuedWithin,
  pendingIssuers,
  summaryCounts,
  trustRows,
} from './dashboard.model';

const NOW = Date.parse('2026-12-19T12:00:00Z');
const DAY = 86_400_000;
const inDays = (days: number) => new Date(NOW + days * DAY).toISOString();

const crl = (IKID: string, nextInDays: number) =>
  Crl.create({
    IKID,
    Number: '7',
    ThisUpdate: inDays(nextInDays - 2),
    NextUpdate: inDays(nextInDays),
  });

const summary = (over: Partial<SummaryResponse> = {}) =>
  SummaryResponse.create({
    At: '2026-12-19T12:00:00Z',
    Issuers: [
      { Status: IssuerStatus_Enum.Pending, Count: 1 },
      { Status: IssuerStatus_Enum.Active, Count: 3 },
      { Status: IssuerStatus_Enum.Archived, Count: 0 },
      { Status: IssuerStatus_Enum.Destroyed, Count: 2 },
      { Status: IssuerStatus_Enum.External, Count: 1 },
    ],
    Certificates: [
      { Status: CertificateStatus_Enum.Active, Count: 240 },
      { Status: CertificateStatus_Enum.Expired, Count: 12 },
      { Status: CertificateStatus_Enum.Revoked, Count: 4 },
    ],
    Expiring: [
      { Days: 7, Count: 2 },
      { Days: 30, Count: 9 },
      { Days: 90, Count: 31 },
    ],
    Crls: { Issuers: 4, Current: 2, Due: 1, Overdue: 1, Missing: 0 },
    ...over,
  });

const tile = (tiles: ReturnType<typeof dashboardTiles>, key: string) =>
  tiles.find((t) => t.key === key);

describe('the dashboard model', () => {
  describe('the counts of the summary', () => {
    it('are exact and of one time', () => {
      const counts = summaryCounts(summary());
      expect(counts.at).toBe('2026-12-19T12:00:00Z');
      expect(counts.issuers).toEqual({
        active: { value: 3, more: false },
        pending: { value: 1, more: false },
        archived: { value: 0, more: false },
        external: { value: 1, more: false },
      });
      expect(counts.certificates?.active.value).toBe(240);
      expect(counts.certificates?.revoked?.value).toBe(4);
      expect(counts.expiring).toEqual({
        week: { value: 2, more: false },
        month: { value: 9, more: false },
        quarter: { value: 31, more: false },
      });
      expect(counts.crls).toEqual({ issuers: 4, current: 2, due: 1, overdue: 1, missing: 0 });
    });

    it('count a status the answer lacks as none', () => {
      const counts = summaryCounts(SummaryResponse.create());
      expect(counts.issuers?.active.value).toBe(0);
      expect(counts.certificates?.expired?.value).toBe(0);
      expect(counts.expiring?.month.value).toBe(0);
      expect(counts.crls).toEqual({ issuers: 0, current: 0, due: 0, overdue: 0, missing: 0 });
    });

    it('say when a CRL is to renew', () => {
      expect(hasCrlsToRenew(summary())).toBe(true);
      expect(
        hasCrlsToRenew(
          summary({ Crls: { Issuers: 2, Current: 2, Due: 0, Overdue: 0, Missing: 0 } }),
        ),
      ).toBe(false);
      expect(hasCrlsToRenew(SummaryResponse.create())).toBe(false);
    });
  });

  describe('the tiles', () => {
    it('show the counts of the summary with what stands next to them', () => {
      const tiles = dashboardTiles(summaryCounts(summary()));
      expect(tiles.map((t) => t.key)).toEqual([
        'issuers',
        'certificates',
        'expiring',
        'revoked',
        'crls',
      ]);
      expect(tile(tiles, 'issuers')).toMatchObject({
        value: '3',
        detail: '1 pending · 1 upstream',
        attention: true,
        commands: ['/issuers'],
      });
      expect(tile(tiles, 'certificates')).toMatchObject({ value: '240', detail: '12 expired' });
      expect(tile(tiles, 'expiring')).toMatchObject({
        value: '9',
        detail: '2 within 7 days · 31 within 90',
        attention: true,
      });
      expect(tile(tiles, 'revoked')).toMatchObject({ value: '4', commands: ['/revocation'] });
      // one due and one overdue are to renew; the overdue one asks for attention
      expect(tile(tiles, 'crls')).toMatchObject({
        value: '2',
        detail: '2 of 4 current · 1 overdue',
        attention: true,
      });
    });

    it('ask for no attention when nothing waits', () => {
      const tiles = dashboardTiles(
        summaryCounts(
          summary({
            Issuers: [{ Status: IssuerStatus_Enum.Active, Count: 2 }],
            Expiring: [
              { Days: 7, Count: 0 },
              { Days: 30, Count: 3 },
              { Days: 90, Count: 3 },
            ],
            Crls: { Issuers: 2, Current: 1, Due: 1, Overdue: 0, Missing: 0 },
          }),
        ),
      );
      expect(tiles.filter((t) => t.attention)).toEqual([]);
      expect(tile(tiles, 'issuers')?.detail).toBe('None waits for its certificate');
      // a CRL within its renewal period is renewed by the server: counted, not alarming
      expect(tile(tiles, 'crls')).toMatchObject({ value: '1', detail: '1 of 2 current' });
    });

    it('say that no issuer serves a CRL', () => {
      const tiles = dashboardTiles(summaryCounts(SummaryResponse.create()));
      expect(tile(tiles, 'crls')).toMatchObject({ value: '0', detail: 'No issuer serves a CRL' });
    });

    it('leave out what was not read', () => {
      expect(dashboardTiles({ at: '' })).toEqual([]);
      const tiles = dashboardTiles(derivedCounts({ projectId: '', now: NOW, issuers: [issuer()] }));
      expect(tiles.map((t) => t.key)).toEqual(['issuers']);
    });
  });

  describe('the counts derived from the lists', () => {
    const issuers = [
      issuer(),
      issuer({ ID: 'i2', ProjectID: 'p1', Label: 'payments', SKID: 'k2' }),
      issuer({ ID: 'i3', Label: 'waiting', SKID: 'k3', Status: IssuerStatus_Enum.Pending }),
      issuer({ ID: 'i4', Label: 'old', SKID: 'k4', Status: IssuerStatus_Enum.Archived }),
      upstreamIssuer(),
    ];

    it('count the issuers of the scope by status', () => {
      const org = derivedCounts({ projectId: '', now: NOW, issuers });
      expect(org.at).toBe('');
      expect(org.issuers).toEqual({
        active: { value: 2, more: false },
        pending: { value: 1, more: false },
        archived: { value: 1, more: false },
        external: { value: 1, more: false },
      });
      const p1 = derivedCounts({ projectId: 'p1', now: NOW, issuers });
      expect(p1.issuers?.active.value).toBe(1);
      expect(p1.issuers?.pending.value).toBe(0);
    });

    it('say "at least" for a list that has more pages', () => {
      const page = Array.from({ length: 100 }, (_, i) => certificate({ ID: 'c' + i }));
      const counts = derivedCounts({
        projectId: '',
        now: NOW,
        active: { items: page, more: true },
        revoked: { items: [{}, {}], more: false },
      });
      expect(counts.certificates?.active).toEqual({ value: 100, more: true });
      expect(countText(counts.certificates!.active)).toBe('100+');
      expect(countText(counts.certificates!.revoked!)).toBe('2');
      // the statuses the lists do not count are not shown as none
      expect(counts.certificates?.expired).toBeUndefined();
      const tiles = dashboardTiles(counts);
      expect(tile(tiles, 'certificates')).toMatchObject({
        value: '100+',
        detail: 'Of every issuer of the scope',
      });
    });

    it('count the expiring certificates by window, without the ones that ended', () => {
      const expiring = [
        certificate({ ID: 'a', NotAfter: inDays(3) }),
        certificate({ ID: 'b', NotAfter: inDays(20) }),
        // past its end and still Active: the status task has not marked it yet
        certificate({ ID: 'c', NotAfter: inDays(-1) }),
        certificate({ ID: 'd', NotAfter: inDays(80) }),
        // of the last week of the chart, past the 90 days of the tile
        certificate({ ID: 'e', NotAfter: inDays(90.5) }),
      ];
      const counts = derivedCounts({
        projectId: '',
        now: NOW,
        expiring: { items: expiring, more: false },
      });
      expect(counts.expiring).toEqual({
        week: { value: 1, more: false },
        month: { value: 2, more: false },
        quarter: { value: 3, more: false },
      });
      const atLeast = derivedCounts({
        projectId: '',
        now: NOW,
        expiring: { items: expiring, more: true },
      });
      expect(countText(atLeast.expiring!.month)).toBe('2+');
    });

    it('count the CRLs as the summary does: published and imported, not of an ended issuer', () => {
      const all = [
        ...issuers,
        issuer({ ID: 'i5', Label: 'shaken', SKID: 'k5', CrlSign: false }),
        issuer({ ID: 'i6', Label: 'ended', SKID: 'k6', NotAfter: inDays(-3) }),
      ];
      const crls = new Map([
        ['a1b2c3d4e5f6', crl('a1b2c3d4e5f6', 5)],
        ['k2', crl('k2', -1)],
        [upstreamIssuer().SKID, crl(upstreamIssuer().SKID, 10)],
      ]);
      const counts = derivedCounts({ projectId: '', now: NOW, issuers: all, crls });
      // issuing current; payments overdue; old (Archived) none yet; the upstream one is
      // within its 30 days; no CRL for the Pending, the one without cRLSign, the ended
      expect(counts.crls).toEqual({ issuers: 4, current: 1, due: 1, overdue: 1, missing: 1 });
      // without the CRLs nothing is said of them
      expect(derivedCounts({ projectId: '', now: NOW, issuers: all }).crls).toBeUndefined();
    });
  });

  describe('what needs attention', () => {
    it('lists the Active certificates that end within 30 days, the soonest first', () => {
      const rows = expiringRows(
        [
          certificate({ ID: 'late', NotAfter: inDays(25) }),
          certificate({ ID: 'soon', NotAfter: inDays(2) }),
          certificate({ ID: 'far', NotAfter: inDays(45) }),
          certificate({ ID: 'ended', NotAfter: inDays(-2) }),
          certificate({
            ID: 'revoked',
            NotAfter: inDays(5),
            Status: CertificateStatus_Enum.Revoked,
          }),
        ],
        NOW,
      );
      expect(rows.map((c) => c.ID)).toEqual(['soon', 'late']);
    });

    it('lists the issuers of the scope that wait for their certificate, the oldest first', () => {
      const issuers = [
        issuer(),
        issuer({
          ID: 'b',
          Label: 'newer',
          Status: IssuerStatus_Enum.Pending,
          CreatedAt: '2026-12-10T00:00:00Z',
        }),
        issuer({
          ID: 'a',
          Label: 'older',
          ProjectID: 'p1',
          Status: IssuerStatus_Enum.Pending,
          CreatedAt: '2026-12-01T00:00:00Z',
        }),
      ];
      expect(pendingIssuers(issuers, '').map((i) => i.Label)).toEqual(['older', 'newer']);
      expect(pendingIssuers(issuers, 'p1').map((i) => i.Label)).toEqual(['older']);
    });

    it('reads the CRL of the issuers that renew one', () => {
      const issuers = [
        issuer(),
        issuer({ ID: 'i3', SKID: 'k3', Status: IssuerStatus_Enum.Pending }),
        issuer({ ID: 'i5', SKID: 'k5', CrlSign: false }),
        issuer({ ID: 'i7', SKID: 'k7', Status: IssuerStatus_Enum.Destroyed }),
        upstreamIssuer(),
      ];
      expect(crlIssuers(issuers).map((i) => i.ID)).toEqual(['i1', 'u1']);
    });

    it('lists the CRLs to renew, the most pressing first', () => {
      const issuers = [
        issuer({ ID: 'a', Label: 'current', SKID: 'ka' }),
        issuer({ ID: 'b', Label: 'due', SKID: 'kb' }),
        issuer({ ID: 'c', Label: 'none', SKID: 'kc', ProjectID: 'p1' }),
        issuer({ ID: 'd', Label: 'overdue', SKID: 'kd' }),
        issuer({ ID: 'e', Label: 'ended', SKID: 'ke', NotAfter: inDays(-1) }),
        upstreamIssuer({ ID: 'f', Label: 'upstream', SKID: 'kf' }),
      ];
      const crls = new Map([
        ['ka', crl('ka', 5)],
        // within the 12 h before its next update
        ['kb', crl('kb', 0.25)],
        ['kd', crl('kd', -1)],
        ['ke', crl('ke', -1)],
      ]);
      const rows = crlsToRenew(issuers, crls, '', NOW);
      expect(rows.map((r) => [r.issuer.Label, r.state, r.imported])).toEqual([
        ['overdue', 'overdue', false],
        ['none', 'missing', false],
        ['upstream', 'missing', true],
        ['due', 'due', false],
      ]);
      expect(crlsToRenew(issuers, crls, 'p1', NOW).map((r) => r.issuer.Label)).toEqual(['none']);
    });
  });

  describe('the trust map', () => {
    const root = issuer({
      ID: 'r',
      Label: 'root',
      Type: AuthorityType_Enum.Root,
      SKID: 'kr',
      IKID: 'kr',
    });
    const l1 = issuer({
      ID: 'l1',
      Label: 'l1',
      Type: AuthorityType_Enum.Intermediate,
      ParentID: 'r',
      SKID: 'kl1',
      IKID: 'kr',
    });
    const issuingB = issuer({
      ID: 'ib',
      Label: 'b-issuing',
      ProjectID: 'p1',
      ParentID: 'l1',
      SKID: 'kib',
      IKID: 'kl1',
    });
    const issuingA = issuer({
      ID: 'ia',
      Label: 'a-issuing',
      ParentID: 'l1',
      SKID: 'kia',
      IKID: 'kl1',
    });
    const map = (rows: ReturnType<typeof trustRows>) =>
      rows.map((r) => `${'  '.repeat(r.depth)}${r.issuer.Label}`);

    it('puts each issuer under the one that signed it, the siblings by label', () => {
      expect(map(trustRows([issuingB, l1, issuingA, root], ''))).toEqual([
        'root',
        '  l1',
        '    a-issuing',
        '    b-issuing',
      ]);
    });

    it('hangs an issuer signed in another tier under its upstream CA, by the key', () => {
      const upstream = upstreamIssuer({ ID: 'u', Label: 'upstream-l1', SKID: 'ku', IKID: 'kx' });
      const tenant = issuer({ ID: 't', Label: 'tenant', ParentID: '', SKID: 'kt', IKID: 'ku' });
      // a parent the caller does not read leaves the issuer at the top
      const orphan = issuer({ ID: 'o', Label: 'orphan', ParentID: 'gone', SKID: 'ko', IKID: 'kz' });
      expect(map(trustRows([tenant, orphan, upstream], ''))).toEqual([
        'orphan',
        'upstream-l1',
        '  tenant',
      ]);
    });

    it('shows a project with the chain above its issuers', () => {
      expect(map(trustRows([root, l1, issuingA, issuingB], 'p1'))).toEqual([
        'root',
        '  l1',
        '    b-issuing',
      ]);
      expect(trustRows([root, l1, issuingA], 'p1')).toEqual([]);
    });

    it('shows a Destroyed issuer only while something under it is not', () => {
      const gone = (over: Parameters<typeof issuer>[0]) =>
        issuer({ ...over, Status: IssuerStatus_Enum.Destroyed });
      const deadLeaf = gone({
        ID: 'x',
        Label: 'dead-leaf',
        ParentID: 'l1',
        SKID: 'kx',
        IKID: 'kl1',
      });
      expect(map(trustRows([root, l1, issuingA, deadLeaf], ''))).toEqual([
        'root',
        '  l1',
        '    a-issuing',
      ]);
      const deadL1 = { ...l1, Status: IssuerStatus_Enum.Destroyed };
      expect(map(trustRows([root, deadL1, issuingA], ''))).toEqual([
        'root',
        '  l1',
        '    a-issuing',
      ]);
      expect(map(trustRows([root, deadL1, deadLeaf], ''))).toEqual(['root']);
    });

    it('does not loop on issuers that name each other, and loses none', () => {
      const a = issuer({ ID: 'a', Label: 'a', ParentID: 'b', SKID: 'ka', IKID: 'kb' });
      const b = issuer({ ID: 'b', Label: 'b', ParentID: 'a', SKID: 'kb', IKID: 'ka' });
      expect(map(trustRows([b, a], ''))).toEqual(['a', '  b']);
      expect(map(trustRows([a, b, root], ''))).toEqual(['root', 'a', '  b']);
    });
  });

  describe('the charts', () => {
    // local days: the chart counts by the day of the person
    const now = new Date(2026, 11, 19, 15).getTime();
    const issued = (back: number, hour = 10) => ({
      CreatedAt: new Date(2026, 11, 19 - back, hour).toISOString(),
    });

    it('counts the certificates issued on each of the last 14 days, today the last', () => {
      const series = issuedPerDay(
        [issued(0), issued(0, 1), issued(1), issued(13, 0), issued(14, 23), issued(40)],
        false,
        now,
      );
      expect(series.points.length).toBe(14);
      expect(series.points.map((p) => p.value)).toEqual([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2]);
      expect(series.points[13]).toMatchObject({ label: 'Dec 19', name: 'Dec 19, 2026' });
      expect(series.points[0].label).toBe('Dec 6');
      expect(series).toMatchObject({ total: 4, partial: false });
      expect(issuedWithin(series, 7)).toBe(3);
      expect(issuedWithin(series, 1)).toBe(2);
    });

    it('leaves out the days a longer list does not cover in whole', () => {
      // the oldest record read is of three days ago: older ones of that day may follow
      const series = issuedPerDay([issued(0), issued(2), issued(3, 14)], true, now);
      expect(series.points.map((p) => [p.label, p.value])).toEqual([
        ['Dec 17', 1],
        ['Dec 18', 0],
        ['Dec 19', 1],
      ]);
      expect(series.partial).toBe(true);
      expect(issuedWithin(series, 7)).toBeUndefined();
      expect(issuedWithin(series, 1)).toBe(1);
      // a page that does not reach back a day shows none
      expect(issuedPerDay([issued(0), issued(0, 2)], true, now).points).toEqual([]);
    });

    it('counts the Active certificates that end in each of the next 13 weeks', () => {
      const ending = (days: number, over = {}) =>
        certificate({ NotAfter: new Date(now + days * DAY).toISOString(), ...over });
      const series = expiringPerWeek(
        [
          ending(3),
          ending(7),
          ending(7.5),
          ending(90),
          ending(91),
          ending(92),
          ending(-1),
          ending(2, { Status: CertificateStatus_Enum.Revoked }),
        ],
        false,
        now,
      );
      expect(series.points.map((p) => p.value)).toEqual([2, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2]);
      expect(series.points[0]).toMatchObject({
        label: 'Dec 19',
        name: 'Dec 19, 2026 to Dec 26, 2026',
      });
      expect(series.points[0].text).toBeUndefined();
      expect(series).toMatchObject({ total: 5, partial: false });
    });

    it('writes "at least" on the weeks of a list that went on', () => {
      const series = expiringPerWeek(
        [certificate({ NotAfter: new Date(now + 2 * DAY).toISOString() })],
        true,
        now,
      );
      expect(series.partial).toBe(true);
      expect(series.points[0]).toMatchObject({ value: 1, text: '1+' });
      expect(series.points[1].text).toBeUndefined();
    });
  });
});
