import { Crl, IssuerConfig, IssuerStatus_Enum } from 'src/services/trustyca/protogen/pkix';
import { issuer } from '../../testing/test-api';
import {
  CRL_STATES,
  CrlSource,
  CrlState,
  DEFAULT_CRL_RENEWAL_MS,
  crlAdvice,
  crlFileName,
  crlRenewalMs,
  crlRows,
  crlSource,
  crlState,
  goDurationMs,
  isDue,
  issuesHere,
  publishDueRequest,
  publishIssuerRequest,
  publishedText,
  publishesCrl,
  revokedListRequest,
  servesCrl,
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

  describe('the CRL of one issuer', () => {
    const source = (Status: IssuerStatus_Enum, CrlSign = true) => crlSource({ Status, CrlSign });
    const STATUSES = [
      IssuerStatus_Enum.Unknown,
      IssuerStatus_Enum.Pending,
      IssuerStatus_Enum.Active,
      IssuerStatus_Enum.Archived,
      IssuerStatus_Enum.Destroyed,
      IssuerStatus_Enum.External,
    ];

    it('keeps the CRL an issuer signs apart from the one imported for an upstream CA', () => {
      expect(source(IssuerStatus_Enum.Active)).toBe('published');
      expect(source(IssuerStatus_Enum.Archived)).toBe('published');
      expect(source(IssuerStatus_Enum.External)).toBe('imported');
      // the key is gone: the last CRL stays
      expect(source(IssuerStatus_Enum.Destroyed)).toBe('ended');
      // no certificate yet, whatever the flag says
      expect(source(IssuerStatus_Enum.Pending)).toBe('pending');
      expect(source(IssuerStatus_Enum.Pending, false)).toBe('pending');
      expect(source(IssuerStatus_Enum.Unknown)).toBe('pending');
    });

    it('has no CRL of an issuer whose certificate does not sign CRLs', () => {
      // a STIR/SHAKEN authority: the policy administrator signs the CRL
      expect(source(IssuerStatus_Enum.Active, false)).toBe('other');
      expect(source(IssuerStatus_Enum.Archived, false)).toBe('other');
      expect(source(IssuerStatus_Enum.Destroyed, false)).toBe('other');
      // the server takes no CRL for such an upstream CA either
      expect(source(IssuerStatus_Enum.External, false)).toBe('other');
    });

    it('agrees with the rows of the Revocation page on who publishes', () => {
      for (const Status of STATUSES) {
        for (const CrlSign of [true, false]) {
          expect(crlSource({ Status, CrlSign }) === 'published').toBe(
            publishesCrl({ Status, CrlSign }),
          );
        }
      }
    });

    it('reads a CRL where the deployment may have one', () => {
      const sources: CrlSource[] = ['published', 'imported', 'ended', 'pending', 'other'];
      expect(sources.filter(servesCrl)).toEqual(['published', 'imported', 'ended']);
    });

    it('lists revoked certificates for an issuer that signed some here', () => {
      const sources: CrlSource[] = ['published', 'imported', 'ended', 'pending', 'other'];
      // an issuer without cRLSign issues, and its certificates are revoked as any other
      expect(sources.filter(issuesHere)).toEqual(['published', 'ended', 'other']);
    });

    it('says what a state asks for: a publish here, an import for an upstream CA', () => {
      const states: CrlState[] = ['missing', 'due', 'overdue', 'expired'];
      for (const state of states) {
        expect(crlAdvice('published', state)).not.toBe('');
        expect(crlAdvice('imported', state)).not.toBe('');
        expect(crlAdvice('published', state)).not.toBe(crlAdvice('imported', state));
      }
      expect(crlAdvice('published', 'due')).toContain('a publish signs it now');
      expect(crlAdvice('published', 'overdue')).toContain('Publish a new one');
      expect(crlAdvice('published', 'missing')).toContain('No CRL has been published yet');
      expect(crlAdvice('imported', 'due')).toContain('import it');
      expect(crlAdvice('imported', 'overdue')).toContain('Import the CRL');
      expect(crlAdvice('imported', 'missing')).toContain('No CRL has been imported');
      // an upstream CA is never told to publish
      for (const state of states) {
        expect(crlAdvice('imported', state).toLowerCase()).not.toContain('publish a');
        expect(crlAdvice('imported', state)).not.toContain('a publish');
      }
      // nothing to do for a current CRL, and nothing to say where none is renewed
      expect(crlAdvice('published', 'current')).toBe('');
      expect(crlAdvice('imported', 'current')).toBe('');
      expect(crlAdvice('ended', 'overdue')).toBe('');
      expect(crlAdvice('other', 'missing')).toBe('');
      expect(crlAdvice('pending', 'missing')).toBe('');
    });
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
