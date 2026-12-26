import { FormControl } from '@angular/forms';
import {
  IssuerConfig,
  IssuerURLField_Enum,
  IssuerURLMode_Enum,
  IssuerURLTemplates,
  IssuerURLs,
} from 'src/services/trustyca/protogen/pkix';
import { issuerConfigForm } from './issuer-config.model';
import {
  NO_URL_POLICIES,
  allowedUrl,
  isRestricted,
  normalUrlTemplate,
  notUninherited,
  offerUrlDefaults,
  keepableAddresses,
  replaceUninherited,
  restoreUninherited,
  suggestedHost,
  uninheritedAddresses,
  urlAccepted,
  urlHost,
  urlOptions,
  urlPolicies,
} from './issuer-urls.model';

describe('issuer URL model', () => {
  const AIA = 'http://pki.acme.test/v1/cert/:ISSUER_ID';
  const ALT = 'https://pki-b.acme.test/v1/cert/:ISSUER_ID';
  const OLD = 'http://localhost:8888/v1/cert/:ISSUER_ID';
  const entry = (offer = '', allowed: string[] = [], mode = IssuerURLMode_Enum.Unknown) =>
    IssuerURLTemplates.create({ Mode: mode, Default: offer, Allowed: allowed });
  const suggested = urlPolicies(IssuerURLs.create({ AiaURL: entry(AIA) })).AiaURL;
  const restricted = urlPolicies(IssuerURLs.create({ AiaURL: entry(AIA, [AIA, ALT]) })).AiaURL;

  it('reads an answer: one spelling of the placeholder, every address, its mode', () => {
    const policies = urlPolicies(
      IssuerURLs.create({
        AiaURL: entry(' http://pki.acme.test/v1/cert/${ISSUER_ID} ', [
          'http://pki.acme.test/v1/cert/${ISSUER_ID}',
          AIA,
          ALT,
        ]),
        OcspURL: entry('http://pki.acme.test/v1/ocspi/:ISSUER_ID'),
      }),
    );
    expect(policies.AiaURL).toEqual(entry(AIA, [AIA, ALT], IssuerURLMode_Enum.Restricted));
    expect(policies.OcspURL.Mode).toBe(IssuerURLMode_Enum.Suggested);
    // an entry the answer has not configures nothing
    expect(policies.CrlURL).toEqual(entry('', [], IssuerURLMode_Enum.Unconfigured));
    expect(NO_URL_POLICIES.AiaURL.Mode).toBe(IssuerURLMode_Enum.Unconfigured);
    expect(isRestricted(policies.AiaURL)).toBe(true);
    expect(isRestricted(policies.OcspURL)).toBe(false);
    expect(isRestricted(undefined)).toBe(false);
    expect(normalUrlTemplate(' http://a/${ISSUER_ID}/x ')).toBe('http://a/:ISSUER_ID/x');
  });

  it('keeps the mode Restricted of the server without a list: no address is accepted', () => {
    const none = urlPolicies(
      IssuerURLs.create({ OcspURL: entry('', [], IssuerURLMode_Enum.Restricted) }),
    ).OcspURL;
    expect(none).toEqual(entry('', [], IssuerURLMode_Enum.Restricted));
    expect(isRestricted(none)).toBe(true);
    expect(urlAccepted(none, '')).toBe(true);
    expect(urlAccepted(none, OLD)).toBe(false);
    // an update may still repeat the address the issuer has
    expect(urlAccepted(none, OLD, OLD)).toBe(true);
    expect(allowedUrl(none)(new FormControl(OLD, { nonNullable: true }))).toEqual({
      urlNotAllowed: true,
    });
    expect(urlOptions(none, '')).toEqual([]);
    expect(urlOptions(none, OLD)).toEqual([{ value: OLD, note: 'Not accepted by the server' }]);
    expect(suggestedHost(none, OLD)).toBeUndefined();

    // a default outside the list of a restricted address is not offered: it would be refused
    const stray = urlPolicies(
      IssuerURLs.create({
        AiaURL: entry(OLD, [], IssuerURLMode_Enum.Restricted),
        CrlURL: entry(OLD, [AIA], IssuerURLMode_Enum.Restricted),
      }),
    );
    expect(stray.AiaURL.Default).toBe('');
    expect(stray.CrlURL.Default).toBe('');
    const form = issuerConfigForm();
    offerUrlDefaults(form, stray);
    expect(form.controls.AiaURL.value).toBe('');

    // a list restricts under a mode that does not say so, as the check of the server does
    const listed = urlPolicies(
      IssuerURLs.create({ AiaURL: entry(AIA, [AIA], IssuerURLMode_Enum.Suggested) }),
    ).AiaURL;
    expect(listed.Mode).toBe(IssuerURLMode_Enum.Restricted);
    expect(urlAccepted(listed, OLD)).toBe(false);
    expect(isRestricted(entry('', [AIA], IssuerURLMode_Enum.Unknown))).toBe(true);
  });

  it('accepts what the server accepts: none, any without a list, a listed one, the one in place', () => {
    expect(urlAccepted(undefined, OLD)).toBe(true);
    expect(urlAccepted(suggested, OLD)).toBe(true);
    expect(urlAccepted(restricted, '')).toBe(true);
    expect(urlAccepted(restricted, '  ')).toBe(true);
    expect(urlAccepted(restricted, ALT)).toBe(true);
    expect(urlAccepted(restricted, 'https://pki-b.acme.test/v1/cert/${ISSUER_ID}')).toBe(true);
    expect(urlAccepted(restricted, OLD)).toBe(false);
    // an update may repeat the address the issuer has, and nothing else outside the list
    expect(urlAccepted(restricted, OLD, OLD)).toBe(true);
    expect(urlAccepted(restricted, OLD + '/x', OLD)).toBe(false);

    const control = new FormControl(OLD, { nonNullable: true });
    expect(allowedUrl(restricted)(control)).toEqual({ urlNotAllowed: true });
    expect(allowedUrl(restricted, OLD)(control)).toBeNull();
    expect(allowedUrl(suggested)(control)).toBeNull();
    expect(allowedUrl(undefined)(control)).toBeNull();
  });

  it('names the host the server suggests when a template is on another one', () => {
    expect(urlHost(AIA)).toBe('pki.acme.test');
    expect(urlHost('http://PKI.acme.test:8080/${ISSUER_ID}')).toBe('pki.acme.test:8080');
    expect(urlHost('pki.acme.test/cert')).toBeUndefined();
    expect(suggestedHost(suggested, OLD)).toBe('pki.acme.test');
    expect(suggestedHost(suggested, 'http://pki.acme.test/other/:ISSUER_ID')).toBeUndefined();
    expect(suggestedHost(suggested, '')).toBeUndefined();
    expect(suggestedHost(suggested, 'not a url')).toBeUndefined();
    // a list decides for itself, and a server that suggests nothing has no host
    expect(suggestedHost(restricted, OLD)).toBeUndefined();
    expect(suggestedHost(NO_URL_POLICIES.AiaURL, OLD)).toBeUndefined();
    expect(suggestedHost(undefined, OLD)).toBeUndefined();
  });

  it('lists the choices of an address: the list, then what the issuer and the form hold', () => {
    expect(urlOptions(restricted, '')).toEqual([
      { value: AIA, note: 'Suggested by the server' },
      { value: ALT, note: '' },
    ]);
    expect(urlOptions(restricted, ALT, OLD).slice(2)).toEqual([
      { value: OLD, note: 'The address of the issuer; no longer listed by the server' },
    ]);
    expect(urlOptions(restricted, OLD).slice(2)).toEqual([
      { value: OLD, note: 'Not accepted by the server' },
    ]);
    // the other spelling of a listed template is that template
    const spelled = 'https://pki-b.acme.test/v1/cert/${ISSUER_ID}';
    expect(urlOptions(restricted, spelled).slice(2)).toEqual([{ value: spelled, note: '' }]);
  });

  it('offers the default for an address nobody entered, and for no other', () => {
    const policies = urlPolicies(
      IssuerURLs.create({
        AiaURL: entry(AIA),
        OcspURL: entry('http://pki.acme.test/v1/ocspi/:ISSUER_ID'),
        CrlURL: entry('', ['http://pki.acme.test/v1/crl/:ISSUER_ID']),
      }),
    );
    const form = issuerConfigForm();
    form.controls.AiaURL.setValue(OLD);
    form.controls.OcspURL.markAsDirty();
    offerUrlDefaults(form, policies);
    // a value in place stays, and so does an address the person emptied
    expect(form.controls.AiaURL.value).toBe(OLD);
    expect(form.controls.OcspURL.value).toBe('');
    // a list without a default offers nothing
    expect(form.controls.CrlURL.value).toBe('');

    const fresh = issuerConfigForm();
    offerUrlDefaults(fresh, policies);
    expect(fresh.controls.AiaURL.value).toBe(AIA);
    expect(fresh.controls.OcspURL.value).toBe('http://pki.acme.test/v1/ocspi/:ISSUER_ID');
    expect(fresh.dirty).toBe(false);
  });

  it('names the addresses a new issuer does not take, and replaces them with the offer', () => {
    const FIXED = 'http://ca.acme.test/issuing.crt';
    const OCSP = 'http://ca.acme.test/ocsp/0a1b';
    const issuer = {
      UninheritedURLs: [IssuerURLField_Enum.AiaURL, IssuerURLField_Enum.OcspURL],
      Config: IssuerConfig.create({ AiaURL: FIXED, OcspURL: OCSP, CrlURL: OLD }),
    };
    const addresses = uninheritedAddresses(issuer);
    expect(addresses.map((a) => [a.field, a.name, a.address])).toEqual([
      ['AiaURL', 'AIA', FIXED],
      ['OcspURL', 'OCSP', OCSP],
    ]);
    expect(addresses[0].reason).toContain('one fixed address without :ISSUER_ID');
    expect(addresses[1].reason).toContain('key identifier of the current issuer');
    expect(uninheritedAddresses({ UninheritedURLs: [], Config: issuer.Config })).toEqual([]);

    // the address of the current issuer is refused in either spelling; another one and none pass
    const check = notUninherited('http://ca.acme.test/cert/${ISSUER_ID}/x ');
    expect(check(new FormControl('http://ca.acme.test/cert/:ISSUER_ID/x'))).toEqual({
      urlUninherited: true,
    });
    expect(check(new FormControl(AIA))).toBeNull();
    expect(check(new FormControl(''))).toBeNull();

    const policies = urlPolicies(IssuerURLs.create({ AiaURL: entry(AIA) }));
    const form = issuerConfigForm();
    form.reset({ ...form.getRawValue(), AiaURL: FIXED, OcspURL: OCSP, CrlURL: OLD });
    replaceUninherited(form, policies, addresses);
    // the offer of the server takes the place, as an edit; an address without an offer stays
    expect(form.controls.AiaURL.value).toBe(AIA);
    expect(form.controls.AiaURL.dirty).toBe(true);
    expect(form.controls.OcspURL.value).toBe(OCSP);
    expect(form.controls.OcspURL.dirty).toBe(false);
    expect(form.controls.CrlURL.value).toBe(OLD);

    // what the person entered is not replaced
    const edited = issuerConfigForm();
    edited.controls.AiaURL.setValue(ALT);
    edited.controls.AiaURL.markAsDirty();
    replaceUninherited(edited, policies, addresses);
    expect(edited.controls.AiaURL.value).toBe(ALT);

    // keeping the addresses puts back the one the offer replaced, and leaves the rest
    restoreUninherited(form, policies, addresses);
    expect(form.controls.AiaURL.value).toBe(FIXED);
    expect(form.controls.OcspURL.value).toBe(OCSP);
    restoreUninherited(edited, policies, addresses);
    expect(edited.controls.AiaURL.value).toBe(ALT);
    // and the choice can be taken back
    replaceUninherited(form, policies, addresses);
    expect(form.controls.AiaURL.value).toBe(AIA);

    // a request can name what the deployment allows; its list has no exception for a renewal
    const listed = urlPolicies(IssuerURLs.create({ AiaURL: entry(AIA, [AIA, ALT]) }));
    expect(keepableAddresses(policies, addresses).map((a) => a.field)).toEqual([
      'AiaURL',
      'OcspURL',
    ]);
    expect(keepableAddresses(listed, addresses).map((a) => a.field)).toEqual(['OcspURL']);
    // without an answer of the server all of them count, and the server checks
    expect(keepableAddresses(undefined, addresses)).toHaveLength(2);
    // an address the list does not have is not put back
    restoreUninherited(form, listed, addresses);
    expect(form.controls.AiaURL.value).toBe(AIA);
  });
});
