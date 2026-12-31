import { CertProfile, IssuerConfig } from 'src/services/trustyca/protogen/pkix';
import { FakeCaService, issuer, profile } from '../../testing/fake-ca';
import { loadResponders } from './profile-dependents';

describe('loadResponders', () => {
  const responderOf = (label: string) =>
    issuer({ Config: IssuerConfig.create({ DelegatedOcspProfile: label }) });

  it('asks for no profile when no issuer names a responder', async () => {
    const ca = new FakeCaService();
    expect(await loadResponders(ca, [responderOf('')])).toEqual([]);
    expect(ca.listProfiles).not.toHaveBeenCalled();
  });

  it('asks for each label once, with no more labels in a request than the server takes', async () => {
    const ca = new FakeCaService();
    const labels = Array.from({ length: 501 }, (_, i) => `ocsp-${i}`);
    ca.profiles = [
      profile({ ID: 'first', Label: 'ocsp-0' }),
      profile({ ID: 'last', Label: 'ocsp-500', ProjectID: 'p1' }),
    ];
    const rows = await loadResponders(ca, [...labels, 'ocsp-0'].map(responderOf));
    expect(rows.map((p: CertProfile) => p.ID)).toEqual(['first', 'last']);
    const asked = ca.listProfiles.mock.calls.map(([req]) => req.Labels ?? []);
    expect(asked.map((l) => l.length)).toEqual([500, 1]);
    expect(asked.flat()).toEqual(labels);
  });
});
