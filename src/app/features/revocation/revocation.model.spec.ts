import { Crl, IssuerConfig, IssuerStatus_Enum } from 'src/services/trustyca/protogen/pkix';
import { issuer } from '../../testing/test-api';
import {
  CRL_STATES,
  DEFAULT_CRL_RENEWAL_MS,
  crlFileName,
  crlRenewalMs,
  crlRows,
  crlState,
  goDurationMs,
  isDue,
  publishDueRequest,
  publishIssuerRequest,
  publishedText,
  publishesCrl,
  revokedListRequest,
} from './revocation.model';

const HOUR = 3_600_000;
const NOW = Date.parse('2026-12-19T12:00:00Z');
const at = (hours: number) => new Date(NOW + hours * HOUR).toISOString();
const renewal = (CrlRenewal: string) => ({ Config: IssuerConfig.create({ CrlRenewal }) });
const crl = (IKID: string, nextInHours: number, Number = '1') =>
  Crl.create({ IKID, Number, ThisUpdate: at(nextInHours - 48), NextUpdate: at(nextInHours) });

describe('revocation rules', () => {
  it('reads a Go duration', () => {
    expect(goDurationMs('12h')).toBe(12 * HOUR);
    expect(goDurationMs('1h30m')).toBe(1.5 * HOUR);
    expect(goDurationMs('36h0m0s')).toBe(36 * HOUR);
    expect(goDurationMs('1.5h')).toBe(1.5 * HOUR);
    expect(goDurationMs('90s')).toBe(90_000);
    expect(goDurationMs('250ms')).toBe(250);
    expect(goDurationMs('-2h')).toBe(-2 * HOUR);
    expect(goDurationMs(' 8h ')).toBe(8 * HOUR);
    expect(goDurationMs('')).toBeUndefined();
    expect(goDurationMs('12')).toBeUndefined();
    expect(goDurationMs('2 days')).toBeUndefined();
  });

  it('renews within the period of the issuer, or the 12 hours of the server', () => {
    expect(crlRenewalMs(renewal('6h'))).toBe(6 * HOUR);
    expect(DEFAULT_CRL_RENEWAL_MS).toBe(12 * HOUR);
    // none, one that is no duration and one that is not positive fall back, as the server does
    expect(crlRenewalMs(renewal(''))).toBe(12 * HOUR);
    expect(crlRenewalMs(renewal('soon'))).toBe(12 * HOUR);
    expect(crlRenewalMs(renewal('0s'))).toBe(12 * HOUR);
    expect(crlRenewalMs({ Config: undefined })).toBe(12 * HOUR);
  });

  it('says where a CRL stands against its schedule', () => {
    const i = { NotAfter: at(24 * 365), ...renewal('12h') };
    expect(crlState(i, undefined, NOW)).toBe('missing');
    expect(crlState(i, { NextUpdate: '' }, NOW)).toBe('missing');
    expect(crlState(i, { NextUpdate: at(-1) }, NOW)).toBe('overdue');
    // the next update is not after now
    expect(crlState(i, { NextUpdate: at(0) }, NOW)).toBe('overdue');
    expect(crlState(i, { NextUpdate: at(1) }, NOW)).toBe('due');
    // the next update is within the renewal period, its end included
    expect(crlState(i, { NextUpdate: at(12) }, NOW)).toBe('due');
    expect(crlState(i, { NextUpdate: at(12.01) }, NOW)).toBe('current');
    expect(crlState(i, { NextUpdate: at(40) }, NOW)).toBe('current');
  });

  it('judges due by the renewal period of each issuer', () => {
    const next = { NextUpdate: at(20) };
    expect(crlState({ NotAfter: at(9000), ...renewal('24h') }, next, NOW)).toBe('due');
    expect(crlState({ NotAfter: at(9000), ...renewal('12h') }, next, NOW)).toBe('current');
    expect(crlState({ NotAfter: at(9000), ...renewal('') }, next, NOW)).toBe('current');
  });

  it('says that an issuer whose certificate has ended publishes none', () => {
    const ended = { NotAfter: at(-1), ...renewal('12h') };
    expect(crlState(ended, { NextUpdate: at(40) }, NOW)).toBe('expired');
    expect(crlState(ended, undefined, NOW)).toBe('expired');
    expect(isDue('expired')).toBe(false);
  });

  it('counts as due what a publish of the due CRLs signs', () => {
    expect(isDue('missing')).toBe(true);
    expect(isDue('overdue')).toBe(true);
    expect(isDue('due')).toBe(true);
    expect(isDue('current')).toBe(false);
    expect(Object.keys(CRL_STATES).sort()).toEqual([
      'current',
      'due',
      'expired',
      'missing',
      'overdue',
    ]);
  });

  it('knows which issuers publish a CRL', () => {
    const signs = (Status: IssuerStatus_Enum, CrlSign = true) => publishesCrl({ Status, CrlSign });
    expect(signs(IssuerStatus_Enum.Active)).toBe(true);
    expect(signs(IssuerStatus_Enum.Archived)).toBe(true);
    expect(signs(IssuerStatus_Enum.Pending)).toBe(false);
    expect(signs(IssuerStatus_Enum.External)).toBe(false);
    expect(signs(IssuerStatus_Enum.Destroyed)).toBe(false);
    // its certificates name the CRL of another party
    expect(signs(IssuerStatus_Enum.Active, false)).toBe(false);
  });

  describe('rows', () => {
    const issuers = [
      issuer({ ID: 'i1', Label: 'web', SKID: 'aa', NotAfter: at(9000) }),
      issuer({ ID: 'i2', Label: 'payments', SKID: 'bb', ProjectID: 'p1', NotAfter: at(9000) }),
      issuer({ ID: 'i3', Label: 'waiting', SKID: 'cc', Status: IssuerStatus_Enum.Pending }),
      issuer({ ID: 'i4', Label: 'upstream', SKID: 'dd', Status: IssuerStatus_Enum.External }),
      issuer({ ID: 'i5', Label: 'shaken', SKID: 'ee', CrlSign: false, NotAfter: at(9000) }),
      issuer({
        ID: 'i6',
        Label: 'archive',
        SKID: 'ff',
        Status: IssuerStatus_Enum.Archived,
        NotAfter: at(9000),
      }),
    ];
    const crls = new Map([
      ['aa', crl('aa', 40, '7')],
      ['ff', crl('ff', 3, '12')],
      // the CRL of an issuer that publishes none is not a row
      ['dd', crl('dd', 40)],
    ]);

    it('lists the issuers that publish, by label, each with its current CRL', () => {
      const rows = crlRows(issuers, crls, '', NOW);
      expect(rows.map((r) => [r.issuer.Label, r.state, r.crl?.Number])).toEqual([
        ['archive', 'due', '12'],
        ['payments', 'missing', undefined],
        ['web', 'current', '7'],
      ]);
    });

    it('lists the issuers of the selected project, which a publish for it signs', () => {
      expect(crlRows(issuers, crls, 'p1', NOW).map((r) => r.issuer.Label)).toEqual(['payments']);
      expect(crlRows(issuers, crls, 'p2', NOW)).toEqual([]);
    });
  });

  it('publishes one issuer now, in its project', () => {
    expect(publishIssuerRequest({ SKID: 'aa', ProjectID: '' })).toEqual({
      ProjectID: '',
      IKID: 'aa',
      Force: true,
    });
    expect(publishIssuerRequest({ SKID: 'bb', ProjectID: 'p1' })).toEqual({
      ProjectID: 'p1',
      IKID: 'bb',
      Force: true,
    });
  });

  it('publishes the due CRLs of the organization or of the project, not forced', () => {
    expect(publishDueRequest('')).toEqual({ ProjectID: '', IKID: '', Force: false });
    expect(publishDueRequest('p1')).toEqual({ ProjectID: 'p1', IKID: '', Force: false });
  });

  it('says what a publish did', () => {
    expect(publishedText([{ Number: '8' }], 'web')).toBe('CRL 8 of web published');
    expect(publishedText([], 'web')).toBe('The CRL of web was not published');
    expect(publishedText([])).toBe('No CRL was due');
    expect(publishedText([{ Number: '8' }])).toBe('1 CRL published');
    expect(publishedText([{ Number: '8' }, { Number: '2' }])).toBe('2 CRLs published');
  });

  it('asks for the revoked certificates of the filters', () => {
    expect(revokedListRequest({ projectId: 'p1', ikid: 'aa' }, 25, 'initial')).toEqual({
      ProjectID: 'p1',
      IKID: 'aa',
      Limit: 25,
      Cursor: 'initial',
    });
    expect(revokedListRequest({ projectId: '', ikid: '' }, 50, 'next')).toEqual({
      ProjectID: '',
      IKID: '',
      Limit: 50,
      Cursor: 'next',
    });
  });

  it('names the file of a CRL after its issuer', () => {
    expect(crlFileName('Payments Root')).toBe('payments-root.crl.pem');
    expect(crlFileName('issuing')).toBe('issuing.crl.pem');
    expect(crlFileName(' / ')).toBe('issuer.crl.pem');
  });
});
