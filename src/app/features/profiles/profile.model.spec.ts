import {
  CertProfile,
  Issuer,
  IssuerConfig,
  IssuerStatus_Enum,
} from 'src/services/trustyca/protogen/pkix';
import { ItemStatus_Enum } from 'src/services/trustyca/protogen/types';
import { readProfileFile } from './profile-file';
import {
  describeProfile,
  issuerUses,
  oidList,
  parseExtensions,
  parsePolicies,
  profileForm,
  profileToValues,
  respondsFor,
  scopesMeet,
  valuesToProfile,
} from './profile.model';

/** Every field of the definition set */
const FULL = CertProfile.create({
  Label: 'full',
  IssuerLabel: 'issuing',
  Description: 'Every field',
  Expiry: '2160h',
  MinExpiry: '24h',
  Backdate: '30m',
  Usages: ['signing', 'server auth'],
  CAConstraint: { IsCA: true, MaxPathLen: 1 },
  OcspNoCheck: true,
  AllowedKeyAlgorithms: ['rsa', 'ml-dsa'],
  AllowedExtensions: ['2.5.29.17', '1.3.6.1.5.5.7.1.1'],
  AllowedNames: '^a$',
  AllowedDns: '^b$',
  AllowedEmail: '^c$',
  AllowedUri: '^spiffe://trusty/.*$',
  AllowedFields: { Subject: true, Dns: false, Ip: true, Email: false, Uri: true },
  AllowedRoles: ['trusty-peer'],
  DeniedRoles: ['guest', 'intern'],
  Extensions: [{ ID: '1.2.3.4', Critical: true, Value: 'hex:0500' }],
  Policies: [{ ID: '2.23.140.1.2.1', Qualifiers: [{ Type: 'id-qt-cps', Value: 'https://x/cps' }] }],
  PoliciesCritical: true,
});

describe('profile model', () => {
  it('maps every field of a definition to the form and back', () => {
    expect(CertProfile.equals(valuesToProfile(profileToValues(FULL)), FULL)).toBe(true);
    const form = profileForm(profileToValues(FULL));
    expect(form.valid).toBe(true);
    expect(CertProfile.equals(valuesToProfile(form.getRawValue()), FULL)).toBe(true);
  });

  it('keeps an absent CA constraint and absent CSR fields absent', () => {
    const plain = valuesToProfile(
      profileToValues(
        CertProfile.create({ Label: 'p', IssuerLabel: '*', Expiry: '1h', Usages: ['signing'] }),
      ),
    );
    expect(plain.CAConstraint).toBeUndefined();
    expect(plain.AllowedFields).toBeUndefined();
    expect(plain.Extensions).toEqual([]);
    expect(plain.Policies).toEqual([]);
    const denyAll = CertProfile.create({ AllowedFields: {} });
    expect(valuesToProfile(profileToValues(denyAll)).AllowedFields).toEqual(denyAll.AllowedFields);
  });

  it('keeps the status of the profile it replaces and leaves a new one to the server', () => {
    const replaced = CertProfile.create({ ...FULL, Status: ItemStatus_Enum.Inactive });
    expect(valuesToProfile(profileToValues(replaced), replaced).Status).toBe(
      ItemStatus_Enum.Inactive,
    );
    expect(valuesToProfile(profileToValues(replaced)).Status).toBe(ItemStatus_Enum.Unknown);
  });

  it('sends no identity of the row', () => {
    const row = CertProfile.create({
      ...FULL,
      ID: '1',
      OrgID: '2',
      ProjectID: '3',
      CreatedAt: 'x',
      UpdatedAt: 'y',
    });
    const def = valuesToProfile(profileToValues(row), row);
    expect([def.ID, def.OrgID, def.ProjectID, def.CreatedAt, def.UpdatedAt]).toEqual([
      '',
      '',
      '',
      '',
      '',
    ]);
  });

  it('shows the key algorithms under their canonical names', () => {
    const v = profileToValues(CertProfile.create({ AllowedKeyAlgorithms: ['RSA', 'MLDSA'] }));
    expect(v.AllowedKeyAlgorithms).toEqual(['rsa', 'ml-dsa']);
  });

  it('starts a new profile with the backdate of the shipped ones, invalid until filled', () => {
    const form = profileForm();
    expect(form.controls.Backdate.value).toBe('30m');
    expect(form.controls.Label.hasError('required')).toBe(true);
    expect(form.controls.IssuerLabel.hasError('required')).toBe(true);
    expect(form.controls.Expiry.hasError('required')).toBe(true);
    expect(form.controls.Usages.hasError('required')).toBe(true);
  });

  it('validates the durations, the labels and the OIDs', () => {
    const form = profileForm(profileToValues(FULL));
    form.controls.Expiry.setValue('90 days');
    expect(form.controls.Expiry.hasError('goDuration')).toBe(true);
    form.controls.Expiry.setValue('1h30m');
    expect(form.controls.Expiry.valid).toBe(true);
    form.controls.Backdate.setValue('soon');
    expect(form.controls.Backdate.hasError('goDuration')).toBe(true);
    form.controls.Label.setValue('two words');
    expect(form.controls.Label.hasError('pattern')).toBe(true);
    form.controls.AllowedExtensions.setValue('2.5.29.17\nnot-an-oid');
    expect(form.controls.AllowedExtensions.getError('oidList')).toEqual({ value: 'not-an-oid' });
  });

  it('compares the durations as the server does', () => {
    const form = profileForm(profileToValues(FULL));
    const { Expiry, MinExpiry, Backdate } = form.controls;
    MinExpiry.setValue('a day');
    expect(MinExpiry.hasError('goDuration')).toBe(true);
    expect(MinExpiry.hasError('overExpiry')).toBe(false);
    MinExpiry.setValue('2160h1s');
    expect(MinExpiry.hasError('overExpiry')).toBe(true);
    MinExpiry.setValue('2160h');
    expect(form.valid).toBe(true);
    // the server counts the expiry in whole seconds, and takes no minimum below zero
    MinExpiry.setValue('-1h');
    expect(MinExpiry.hasError('negative')).toBe(true);
    Expiry.setValue('1h0.5s');
    MinExpiry.setValue('1h0.5s');
    expect(MinExpiry.hasError('overExpiry')).toBe(true);
    MinExpiry.setValue('1h');
    expect(MinExpiry.valid).toBe(true);
    Expiry.setValue('2160h');
    MinExpiry.setValue('2160h');
    // a change of the other field is checked too
    Expiry.setValue('720h');
    expect(MinExpiry.hasError('overExpiry')).toBe(true);
    expect(MinExpiry.touched).toBe(true);
    MinExpiry.setValue('');
    expect(form.valid).toBe(true);

    Expiry.setValue('30m59s');
    expect(Expiry.hasError('withinBackdate')).toBe(true);
    Expiry.setValue('31m');
    expect(Expiry.valid).toBe(true);
    Backdate.setValue('31m');
    expect(Expiry.hasError('withinBackdate')).toBe(true);
    // the signer backdates by five minutes when the profile says nothing
    Backdate.setValue('');
    expect(Expiry.valid).toBe(true);
    Expiry.setValue('5m');
    expect(Expiry.hasError('withinBackdate')).toBe(true);
    Expiry.setValue('6m');
    expect(Expiry.valid).toBe(true);
    Expiry.setValue('4.1m');
    Backdate.setValue('3.1m');
    expect(Expiry.valid).toBe(true);
    MinExpiry.setValue('246s');
    expect(MinExpiry.valid).toBe(true);
    // 966000.0000000001 in floating point
    Expiry.setValue('966s');
    MinExpiry.setValue('16.1m');
    expect(MinExpiry.valid).toBe(true);
    Expiry.setValue('8760.05h');
    MinExpiry.setValue('8760.05h');
    expect(MinExpiry.valid).toBe(true);
    MinExpiry.setValue('');
    // what is short by less than a millisecond is short all the same
    Expiry.setValue('31m');
    Backdate.setValue('30m0.0005s');
    expect(Expiry.hasError('withinBackdate')).toBe(true);
    Backdate.setValue('30m');
    Expiry.setValue('1h0.9995s');
    MinExpiry.setValue('1h1s');
    expect(MinExpiry.hasError('overExpiry')).toBe(true);
    MinExpiry.setValue('1h');
    expect(MinExpiry.valid).toBe(true);
    MinExpiry.setValue('');
    // a mistake in one field is not repeated in the other
    Backdate.setValue('soon');
    expect(Expiry.valid).toBe(true);
  });

  it('checks the durations of a profile that the form is filled with', () => {
    const wrong = { ...profileToValues(FULL), Expiry: '10m', MinExpiry: '1h' };
    const { Expiry, MinExpiry } = profileForm(wrong).controls;
    expect(Expiry.hasError('withinBackdate')).toBe(true);
    expect(MinExpiry.hasError('overExpiry')).toBe(true);
  });

  it('checks the OIDs of a list as text', () => {
    const check = (value: string) => oidList()({ value } as never);
    expect(check('')).toBeNull();
    expect(check('2.5.29.17, 1.3.6.1')).toBeNull();
    expect(check('2.5.29.17 3.1')).toEqual({ oidList: { value: '3.1' } });
  });

  it('takes the usages from a key usage extension as the CA does', () => {
    const form = profileForm();
    expect(form.controls.Usages.hasError('required')).toBe(true);
    form.controls.Extensions.setValue('[{ "ID": "2.5.29.15", "Value": "hex:03020780" }]');
    expect(form.controls.Usages.valid).toBe(true);
    form.controls.Extensions.setValue('[{ "ID": "1.2.3", "Value": "hex:0500" }]');
    expect(form.controls.Usages.hasError('required')).toBe(true);
  });

  it('checks the path length only for a CA', () => {
    const form = profileForm();
    const { IsCA, MaxPathLen } = form.controls;
    expect(MaxPathLen.disabled).toBe(true);
    IsCA.setValue(true);
    expect(MaxPathLen.enabled).toBe(true);
    MaxPathLen.setValue(-2);
    expect(MaxPathLen.invalid).toBe(true);
    MaxPathLen.setValue(-1);
    expect(MaxPathLen.valid).toBe(true);
    MaxPathLen.setValue(-2);
    IsCA.setValue(false);
    expect(MaxPathLen.disabled).toBe(true);
  });

  describe('the JSON editor', () => {
    it('takes what it shows', () => {
      const v = profileToValues(FULL);
      expect(parseExtensions(v.Extensions)).toEqual(FULL.Extensions);
      expect(parsePolicies(v.Policies)).toEqual(FULL.Policies);
    });

    it('treats an empty text as none', () => {
      expect(parseExtensions('  ')).toEqual([]);
      expect(parsePolicies('')).toEqual([]);
    });

    it.each([
      ['not json', /not valid JSON/],
      ['{}', /JSON array/],
      ['[{"ID":"1.2.3","Critical":"true","Value":"hex:0500"}]', /Critical must be/],
      ['[1]', /Extension 1 must be an object/],
      ['[{ "ID": "abc", "Value": "x" }]', /Extension 1 needs an object identifier/],
      ['[{ "ID": "1.2.3" }]', /Extension 1 needs a hex or base64 value/],
      ['[{ "ID": "1.2.3", "Value": "x", "Oops": 1 }]', /unknown field: Oops/],
      ['[{ "ID": "1.2.3", "Value": "x" }, { "ID": "1.2.3", "Value": "y" }]', /listed twice/],
    ])('refuses the extensions %s', (text, message) => {
      expect(() => parseExtensions(text)).toThrow(message);
    });

    it.each([
      ['not json', /not valid JSON/],
      ['[{ "ID": "abc" }]', /Policy 1 needs an object identifier/],
      ['[{ "ID": "1.2", "Qualifiers": {} }]', /Qualifiers must be an array/],
      ['[{ "ID": "1.2", "Qualifiers": [{ "Type": "id-qt-x" }] }]', /unknown qualifier type/],
      ['[{ "ID": "1.2", "Qualifiers": [{ "Oops": "x" }] }]', /unknown field: Oops/],
    ])('refuses the policies %s', (text, message) => {
      expect(() => parsePolicies(text)).toThrow(message);
    });

    it('reports the message on the control', () => {
      const form = profileForm();
      form.controls.Policies.setValue('[{ "ID": "abc" }]');
      expect(form.controls.Policies.getError('profileJson').message).toContain('Policy 1');
    });
  });

  describe('the issuers of a profile', () => {
    const issuer = (over: Partial<Issuer>) =>
      Issuer.create({ Label: 'issuing', Status: IssuerStatus_Enum.Active, ...over });
    const config = (over: Partial<IssuerConfig>) => IssuerConfig.create(over);

    it('binds by the issuer label', () => {
      const p = CertProfile.create({ Label: 'server', IssuerLabel: 'issuing' });
      expect(issuerUses(p, issuer({}), [])).toEqual(['Bound by its issuer label']);
      expect(issuerUses(p, issuer({ Label: 'other' }), [])).toEqual([]);
    });

    it('binds a profile of any issuer through the allowed profiles only', () => {
      const p = CertProfile.create({ Label: 'ocsp', IssuerLabel: '*' });
      expect(issuerUses(p, issuer({}), [])).toEqual([]);
      const allowed = issuer({ Config: config({ AllowedProfiles: ['ocsp'] }) });
      expect(issuerUses(p, allowed, [])).toEqual(['Allowed by its configuration']);
    });

    it('does not let the allowed profiles bind a profile of another issuer', () => {
      const p = CertProfile.create({ Label: 'server', IssuerLabel: 'other' });
      expect(
        issuerUses(p, issuer({ Config: config({ AllowedProfiles: ['server'] }) }), []),
      ).toEqual([]);
    });

    it('names the delegated OCSP responder', () => {
      const p = CertProfile.create({ Label: 'ocsp', IssuerLabel: '*' });
      const responder = issuer({
        Config: config({ AllowedProfiles: ['ocsp'], DelegatedOcspProfile: 'ocsp' }),
      });
      expect(issuerUses(p, responder, [])).toEqual([
        'Allowed by its configuration',
        'Its delegated OCSP responder',
      ]);
    });

    it('resolves the delegated OCSP responder in the scope of the issuer', () => {
      const orgWide = CertProfile.create({ Label: 'ocsp', IssuerLabel: '*' });
      const inProject = CertProfile.create({ ...orgWide, ProjectID: 'p1' });
      const responder = (over: Partial<Issuer> = {}) =>
        issuer({ Config: config({ DelegatedOcspProfile: 'ocsp' }), ...over });
      expect(respondsFor(orgWide, responder(), [orgWide])).toBe(true);
      expect(respondsFor(orgWide, responder({ ProjectID: 'p1' }), [orgWide])).toBe(true);
      expect(respondsFor(inProject, responder({ ProjectID: 'p1' }), [orgWide])).toBe(true);
      // the profile of the project takes the place of the one of the organization
      const both = [orgWide, inProject];
      expect(respondsFor(orgWide, responder({ ProjectID: 'p1' }), both)).toBe(false);
      expect(respondsFor(orgWide, responder({ ProjectID: 'p2' }), both)).toBe(true);
      expect(respondsFor(orgWide, responder(), both)).toBe(true);
      expect(respondsFor(inProject, responder({ ProjectID: 'p1' }), both)).toBe(true);
      // an issuer of the organization does not see the profiles of a project
      expect(respondsFor(inProject, responder(), [orgWide])).toBe(false);
      expect(respondsFor(inProject, responder({ ProjectID: 'p2' }), [orgWide])).toBe(false);
      expect(
        respondsFor(orgWide, responder({ Status: IssuerStatus_Enum.Destroyed }), [orgWide]),
      ).toBe(false);
      expect(
        respondsFor(orgWide, responder({ Status: IssuerStatus_Enum.External }), [orgWide]),
      ).toBe(false);
      expect(respondsFor(orgWide, issuer({}), [orgWide])).toBe(false);
      // no label in the form yet is not the issuer without a responder
      expect(respondsFor(CertProfile.create(), issuer({ Config: config({}) }), [orgWide])).toBe(
        false,
      );
    });

    it('leaves out a Destroyed issuer and the issuer of another project', () => {
      const p = CertProfile.create({ Label: 'server', IssuerLabel: 'issuing', ProjectID: 'p1' });
      expect(issuerUses(p, issuer({ Status: IssuerStatus_Enum.Destroyed }), [])).toEqual([]);
      expect(issuerUses(p, issuer({ ProjectID: 'p2' }), [])).toEqual([]);
      expect(issuerUses(p, issuer({ ProjectID: 'p1' }), []).length).toBe(1);
      expect(scopesMeet(p, issuer({}))).toBe(true);
      expect(scopesMeet(CertProfile.create(), issuer({ ProjectID: 'p2' }))).toBe(true);
    });
  });

  it('describes a definition in words', () => {
    const items = describeProfile(CertProfile.create({ IssuerLabel: '*', Expiry: '1h' }));
    const value = (key: string) => items.find((i) => i.key === key);
    expect(value('Issuer')?.value).toBe('Any allowed issuer');
    expect(value('Template')).toEqual({
      key: 'Template',
      value: '',
      mono: true,
      empty: 'None: written for the organization',
    });
    expect(
      describeProfile(CertProfile.create({ Template: 'issuing_ca' })).find(
        (i) => i.key === 'Template',
      )?.value,
    ).toBe('issuing_ca');
    expect(value('CA certificate')?.value).toBe('No');
    expect(value('Shortest validity')).toMatchObject({ value: '', empty: 'None' });
    expect(value('CSR fields copied')?.value).toBe('Every field');
    const full = describeProfile(FULL);
    expect(full.find((i) => i.key === 'Shortest validity')?.value).toBe('24h');
    expect(full.find((i) => i.key === 'CA certificate')?.value).toBe('Yes, path length 1');
    expect(full.find((i) => i.key === 'CSR fields copied')?.value).toBe('Subject, IP, URI');
    const unlimited = describeProfile(
      CertProfile.create({ CAConstraint: { IsCA: true, MaxPathLen: -1 } }),
    );
    expect(unlimited.find((i) => i.key === 'CA certificate')?.value).toBe(
      'Yes, no path length limit',
    );
  });
});

describe('profile files', () => {
  it('reads a shipped YAML template, labelled after the file', async () => {
    const p = await readProfileFile(
      'etc/dev/profiles/server.yaml',
      `---
# TLS server certificate.
description: TLS server certificate
expiry: 2160h
backdate: 30m
usages:
  - signing
  - server auth
allowed_extensions:
  - 2.5.29.17 # SAN
`,
    );
    expect(p.Label).toBe('server');
    expect(p.IssuerLabel).toBe('');
    expect(p.Description).toBe('TLS server certificate');
    expect(p.Expiry).toBe('2160h');
    expect(p.Backdate).toBe('30m');
    expect(p.Usages).toEqual(['signing', 'server auth']);
    expect(p.AllowedExtensions).toEqual(['2.5.29.17']);
    expect(p.CAConstraint).toBeUndefined();
    expect(p.AllowedFields).toBeUndefined();
  });

  it('reads every field of the shape', async () => {
    const p = await readProfileFile(
      'full.yml',
      `issuer_label: issuing
description: Every field
usages: [signing, server auth]
ca_constraint:
  is_ca: true
  max_path_len: 1
ocsp_no_check: true
expiry: 2160h
min_expiry: 24h
backdate: 30m
extensions:
  - id: 1.2.3.4
    critical: true
    value: hex:0500
allowed_extensions: [2.5.29.17, 1.3.6.1.5.5.7.1.1]
allowed_names: ^a$
allowed_dns: ^b$
allowed_email: ^c$
allowed_uri: ^spiffe://trusty/.*$
allowed_fields:
  subject: true
  ip: true
  uri: true
policies:
  - oid: 2.23.140.1.2.1
    qualifiers:
      - type: id-qt-cps
        value: https://x/cps
policies_critical: true
allowed_roles: [trusty-peer]
denied_roles: [guest, intern]
allowed_key_algorithms: [rsa, ml-dsa]
`,
    );
    expect(CertProfile.equals(p, FULL)).toBe(true);
  });

  it('reads a YAML flow mapping', async () => {
    const p = await readProfileFile('server.yaml', '{expiry: 2160h, usages: [signing]}');
    expect(p.Expiry).toBe('2160h');
  });

  it('reads the shape from JSON too', async () => {
    const p = await readProfileFile(
      'ocsp.json',
      JSON.stringify({
        issuer_label: '*',
        expiry: '168h',
        usages: ['digital signature', 'ocsp signing'],
        ocsp_no_check: true,
      }),
    );
    expect(p.Label).toBe('ocsp');
    expect(p.IssuerLabel).toBe('*');
    expect(p.OcspNoCheck).toBe(true);
  });

  it('tells a max_path_len of -1 from none', async () => {
    const p = await readProfileFile(
      'root.yaml',
      'ca_constraint:\n  is_ca: true\n  max_path_len: -1',
    );
    expect(p.CAConstraint).toEqual({ IsCA: true, MaxPathLen: -1 });
  });

  it.each([
    ['a.yaml', 'allowed_dnss: x', /unknown field: allowed_dnss/],
    ['a.yaml', 'profiles:\n  a: {}', /unknown field: profiles/],
    ['a.yaml', '- signing', /must be an object/],
    ['a.yaml', 'usages: signing', /usages must be a list/],
    ['a.yaml', 'expiry: 5', /expiry must be a string/],
    ['a.yaml', 'ocsp_no_check: maybe', /ocsp_no_check must be true or false/],
    ['a.yaml', 'ca_constraint:\n  max_path_len: x', /max_path_len must be an integer/],
    ['a.yaml', 'extensions:\n  - id: abc\n    value: x', /Extension 1 needs an object identifier/],
    ['a.yaml', 'policies:\n  - oid: abc', /Policy 1 needs an object identifier/],
    ['a.yaml', 'a: b: c', /not valid YAML/],
    ['a.yaml', 'allowed_extensions: [1.20]', /Quote numeric/],
    ['a.json', '{"allowed_extensions":[1.20]}', /Quote numeric/],
    ['a.json', '{ nope', /not valid JSON/],
  ])('refuses %s with %s', async (name, content, message) => {
    await expect(readProfileFile(name, content)).rejects.toThrow(message);
  });
});
