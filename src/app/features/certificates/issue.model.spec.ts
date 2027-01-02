import { IssuerStatus_Enum } from 'src/services/trustyca/protogen/pkix';
import { ItemStatus_Enum } from 'src/services/trustyca/protogen/types';
import { CSR_PEM, issuer, profile } from '../../testing/fake-ca';
import {
  IssueValues,
  buildSignRequest,
  certificateFileStem,
  dayProblem,
  firstDay,
  issueOptions,
  lastDay,
  parseMetadata,
  parseNames,
  subjectOverride,
} from './issue.model';

describe('issue model', () => {
  const values = (over: Partial<IssueValues> = {}): IssueValues => ({
    projectId: '',
    issuer: '',
    request: CSR_PEM,
    san: '',
    commonName: '',
    organisation: '',
    organisationalUnit: '',
    country: '',
    state: '',
    locality: '',
    notAfter: '',
    label: '',
    metadata: '',
    ...over,
  });
  const labels = (options: ReturnType<typeof issueOptions>) =>
    options.map((o) => [o.profile.Label, o.signers.map((i) => i.ID), o.problem]);

  it('keeps signing with the Active generation regardless of list order', () => {
    const old = issuer({ ID: 'old', Status: IssuerStatus_Enum.Archived });
    const pending = issuer({ ID: 'pending', Status: IssuerStatus_Enum.Pending });
    const active = issuer();
    for (const rows of [
      [active, pending, old],
      [pending, old, active],
    ]) {
      expect(labels(issueOptions([profile()], rows, ''))).toEqual([['server', ['i1'], '']]);
    }
  });

  it('offers the active end-entity profiles of the scope with the issuer that signs each', () => {
    const profiles = [
      profile(),
      profile({ ID: 'pf2', Label: 'client' }),
      profile({ ID: 'pf3', Label: 'tenant_ca', CAConstraint: { IsCA: true, MaxPathLen: 0 } }),
      profile({ ID: 'pf5', Label: 'retired', Status: ItemStatus_Enum.Inactive }),
      profile({ ID: 'pf6', Label: 'old-server', IssuerLabel: 'legacy' }),
      profile({ ID: 'pf7', Label: 'orphan', IssuerLabel: 'gone' }),
      profile({ ID: 'pf8', Label: 'pay-server', ProjectID: 'p1' }),
    ];
    const issuers = [
      issuer(),
      issuer({ ID: 'i4', Label: 'legacy', Status: IssuerStatus_Enum.Archived }),
    ];
    // for the organization: its own profiles, sorted; a CA profile and an inactive one are left out
    expect(labels(issueOptions(profiles, issuers, ''))).toEqual([
      ['client', ['i1'], ''],
      ['old-server', [], 'Its issuer legacy is not active'],
      ['orphan', [], 'Its issuer gone is not here'],
      ['server', ['i1'], ''],
    ]);
    // a project adds its own, signed by the issuer of the organization it inherits
    expect(labels(issueOptions(profiles, issuers, 'p1')).map(([label]) => label)).toEqual([
      'client',
      'old-server',
      'orphan',
      'pay-server',
      'server',
    ]);
  });

  it('lets a definition of the project shadow the one of the organization, usable or not', () => {
    const issuers = [issuer(), issuer({ ID: 'i9', ProjectID: 'p1', Label: 'pay-issuing' })];
    // an inactive profile of the project hides the active one of the organization
    const shadowed = [
      profile(),
      profile({ ID: 'pf9', ProjectID: 'p1', Status: ItemStatus_Enum.Inactive }),
    ];
    expect(labels(issueOptions(shadowed, issuers, 'p1'))).toEqual([]);
    expect(labels(issueOptions(shadowed, issuers, 'p2'))).toEqual([['server', ['i1'], '']]);
    // a profile of the project replaces the one of the organization, with its own issuer
    const replaced = [
      profile(),
      profile({ ID: 'pf9', ProjectID: 'p1', IssuerLabel: 'pay-issuing' }),
    ];
    expect(labels(issueOptions(replaced, issuers, 'p1'))).toEqual([['server', ['i9'], '']]);
    // an issuer of the project that does not sign is not replaced by the one of the organization
    const pending = [
      issuer(),
      issuer({ ID: 'i8', ProjectID: 'p1', Status: IssuerStatus_Enum.Pending }),
    ];
    expect(labels(issueOptions([profile()], pending, 'p1'))).toEqual([
      ['server', [], 'Its issuer issuing is not active'],
    ]);
  });

  it('offers a profile of any issuer with the active issuers that allow it', () => {
    const any = profile({ ID: 'pf10', Label: 'device', IssuerLabel: '*' });
    const issuers = [
      issuer({ Config: { AllowedProfiles: ['device'] } }),
      issuer({ ID: 'i5', Label: 'devices', Config: { AllowedProfiles: ['device', 'server'] } }),
      issuer({ ID: 'i6', Label: 'other', Config: { AllowedProfiles: ['server'] } }),
      issuer({
        ID: 'i7',
        Label: 'paused',
        Status: IssuerStatus_Enum.Archived,
        Config: { AllowedProfiles: ['device'] },
      }),
    ];
    expect(labels(issueOptions([any], issuers, ''))).toEqual([['device', ['i1', 'i5'], '']]);
    expect(labels(issueOptions([any], [issuer()], ''))).toEqual([
      ['device', [], 'No active issuer allows this profile'],
    ]);
    // the label of the issuer goes with such a profile only
    expect(buildSignRequest(any, values({ issuer: 'devices' })).IssuerLabel).toBe('devices');
    expect(buildSignRequest(profile(), values({ issuer: 'devices' })).IssuerLabel).toBe('');
  });

  it('builds the request from what the form has, and leaves out what is empty', () => {
    const plain = buildSignRequest(profile(), values());
    expect(plain).toMatchObject({
      ProjectID: '',
      Profile: 'server',
      IssuerLabel: '',
      SAN: [],
      Subject: undefined,
      NotAfter: '',
      Label: '',
      Metadata: {},
    });
    expect(new TextDecoder().decode(plain.Request)).toBe(CSR_PEM);

    const full = buildSignRequest(
      profile(),
      values({
        projectId: 'p1',
        request: `\n${CSR_PEM}\n`,
        san: 'www.acme.test, 10.0.0.7\nwww.acme.test ops@acme.test',
        commonName: ' www.acme.test ',
        organisation: 'Acme',
        country: 'US',
        notAfter: '2027-01-31',
        label: ' web ',
        metadata: 'owner=payments\n\n ticket = OPS-7 ',
      }),
    );
    expect(full).toMatchObject({
      ProjectID: 'p1',
      SAN: ['www.acme.test', '10.0.0.7', 'ops@acme.test'],
      Subject: {
        CommonName: 'www.acme.test',
        Names: [
          { Country: 'US', State: '', Locality: '', Organisation: 'Acme', OrganisationalUnit: '' },
        ],
      },
      NotAfter: '2027-01-31T23:59:59Z',
      Label: 'web',
      Metadata: { owner: 'payments', ticket: 'OPS-7' },
    });
    expect(new TextDecoder().decode(full.Request)).toBe(CSR_PEM);
    // a common name alone names no other field
    expect(subjectOverride(values({ commonName: 'a.test' }))).toEqual({
      CommonName: 'a.test',
      Names: [],
    });
  });

  it('reads names and metadata, and says what is wrong with a line', () => {
    expect(parseNames('  a.test;b.test ,, a.test\n')).toEqual(['a.test', 'b.test']);
    expect(parseNames('')).toEqual([]);
    expect(parseMetadata('')).toEqual({ values: {}, problem: '' });
    expect(parseMetadata('url=https://a.test/?x=1').values).toEqual({
      url: 'https://a.test/?x=1',
    });
    expect(parseMetadata('owner').problem).toBe('"owner" is not key=value');
    expect(parseMetadata('=x').problem).toBe('"=x" is not key=value');
    expect(parseMetadata('a=1\na=2').problem).toBe('The key a is there twice');
  });

  it('keeps the validity within what the profile gives', () => {
    const now = Date.parse('2026-12-18T12:00:00Z');
    expect(firstDay(undefined, now)).toBe('2026-12-18');
    // 90 days from now less the backdate ends on 2027-03-18 at 11:30: the last whole day is the 17th
    const server = { Expiry: '2160h', Backdate: '30m', MinExpiry: '' };
    expect(lastDay(server, now)).toBe('2027-03-17');
    // without a backdate of its own the profile has the five minutes of the signer:
    // 36 hours end on the 19th at 23:55, before the end of that day
    expect(lastDay({ Expiry: '36h', Backdate: '' }, now)).toBe('2026-12-18');
    expect(lastDay({ Expiry: '36h5m', Backdate: '' }, now)).toBe('2026-12-19');
    expect(lastDay({ Expiry: '', Backdate: '' }, now)).toBe('');

    expect(dayProblem('', server, now)).toBe('');
    expect(dayProblem('2027-01-31', server, now)).toBe('');
    expect(dayProblem('2027-03-17', server, now)).toBe('');
    expect(dayProblem('2027-03-18', server, now)).toBe(
      'The profile gives at most until 2027-03-17.',
    );
    expect(dayProblem('2026-12-17', server, now)).toBe('The day is over.');
    expect(dayProblem('2026-12-18', server, now)).toBe('');
    expect(dayProblem('tomorrow', server, now)).toBe('Choose a day.');
    // without a profile, or with an expiry this console cannot read, the server decides
    expect(dayProblem('2031-01-01', undefined, now)).toBe('');
    expect(dayProblem('2031-01-01', { Expiry: 'P90D', Backdate: '', MinExpiry: '' }, now)).toBe('');
  });

  it('keeps the validity as long as the profile asks for', () => {
    const now = Date.parse('2026-12-18T12:00:00Z');
    // the validity starts at 11:30: 36h29m59s later is the end of the 19th
    const day = (MinExpiry: string) => ({ Expiry: '2160h', Backdate: '30m', MinExpiry });
    expect(firstDay(day(''), now)).toBe('2026-12-18');
    expect(firstDay(day('1h'), now)).toBe('2026-12-18');
    expect(firstDay(day('36h'), now)).toBe('2026-12-19');
    expect(firstDay(day('36h30m'), now)).toBe('2026-12-20');
    expect(firstDay(day('a day'), now)).toBe('2026-12-18');
    // the signer rounds now to the minute: 00:04:45 is 00:05, and the validity starts at 00:00
    const night = { Expiry: '2160h', Backdate: '', MinExpiry: '24h' };
    expect(firstDay(night, Date.parse('2026-12-18T00:04:29Z'))).toBe('2026-12-18');
    expect(firstDay(night, Date.parse('2026-12-18T00:04:45Z'))).toBe('2026-12-19');
    // a backdate below zero starts the validity later
    const later = { Expiry: '2160h', Backdate: '-12h', MinExpiry: '12h' };
    expect(firstDay(later, now)).toBe('2026-12-19');
    // and a certificate ends after it starts, also without a minimum
    expect(firstDay({ ...later, MinExpiry: '' }, now)).toBe('2026-12-19');
    // a part of a second of the backdate counts: the validity starts at 11:29:59
    const part = { Expiry: '24h', Backdate: '30m1ns', MinExpiry: '12h30m' };
    expect(firstDay(part, now)).toBe('2026-12-18');
    // the server decides on a backdate this console cannot read
    const unread = { Expiry: '36h', Backdate: '.5h', MinExpiry: '36h' };
    expect(firstDay(unread, now)).toBe('2026-12-18');
    expect(lastDay(unread, now)).toBe('');
    expect(dayProblem('2026-12-25', unread, now)).toBe('');

    expect(dayProblem('2026-12-18', day('36h'), now)).toBe(
      'The profile asks for at least until 2026-12-19.',
    );
    expect(dayProblem('2026-12-19', day('36h'), now)).toBe('');
    expect(dayProblem('2026-12-17', day('36h'), now)).toBe('The day is over.');
    // the shortest validity is the one of the profile: it ends within a day
    const one = day('2160h');
    for (const d of ['2027-03-17', '2027-03-18', '2027-03-19']) {
      expect(dayProblem(d, one, now)).toBe(
        'No day fits the validity of the profile. Leave this empty.',
      );
    }
  });

  it('names the files after the label, the common name or the ID', () => {
    const cert = { Label: '', Subject: 'CN=www.acme.test, O=Acme', ID: 'c1' };
    expect(certificateFileStem(cert)).toBe('www.acme.test');
    expect(certificateFileStem({ ...cert, Label: 'Web front / EU' })).toBe('web-front-eu');
    expect(certificateFileStem({ ...cert, Subject: 'O=Acme' })).toBe('c1');
    expect(certificateFileStem({ Label: '', Subject: '', ID: '' })).toBe('certificate');
  });
});
