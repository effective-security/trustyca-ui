import { ReasonCode_Enum } from 'src/services/trustyca/protogen/pkix';
import { ReasonCodeDisplayName } from 'src/services/trustyca/rpc/enums';
import { REVOCATION_REASONS, reasonWarning, revokeRequest } from './revoke.model';

describe('revocation rules', () => {
  it('offers the reasons of RFC 5280 in their order, without RemoveFromCRL', () => {
    expect(REVOCATION_REASONS.map((r) => r.value)).toEqual([
      ReasonCode_Enum.Unspecified,
      ReasonCode_Enum.KeyCompromise,
      ReasonCode_Enum.CACompromise,
      ReasonCode_Enum.AffiliationChanged,
      ReasonCode_Enum.Superseded,
      ReasonCode_Enum.CessationOfOperation,
      ReasonCode_Enum.CertificateHold,
      ReasonCode_Enum.PrivilegeWithdrawn,
      ReasonCode_Enum.AACompromise,
    ]);
  });

  it('offers every reason the server knows but the one it refuses', () => {
    const known = Object.values(ReasonCode_Enum).filter(
      (v): v is ReasonCode_Enum => typeof v === 'number',
    );
    const offered = new Set(REVOCATION_REASONS.map((r) => r.value));
    expect(known.filter((v) => !offered.has(v))).toEqual([ReasonCode_Enum.RemoveFromCRL]);
  });

  it('names each reason and says when it applies', () => {
    for (const reason of REVOCATION_REASONS) {
      expect(ReasonCodeDisplayName[reason.value]).toBeTruthy();
      expect(reason.hint).not.toBe('');
    }
  });

  it('warns that a hold is not released, and about no other reason', () => {
    expect(reasonWarning(ReasonCode_Enum.CertificateHold)).toContain('cannot be released');
    for (const reason of REVOCATION_REASONS) {
      if (reason.value !== ReasonCode_Enum.CertificateHold) {
        expect(reasonWarning(reason.value)).toBe('');
      }
    }
  });

  it('asks by the ID of the certificate, in its project, with the note trimmed', () => {
    expect(
      revokeRequest(
        { ID: 'c2', ProjectID: 'p1' },
        { reason: ReasonCode_Enum.Superseded, note: '  replaced by c9 \n' },
      ),
    ).toEqual({
      ID: 'c2',
      Reason: ReasonCode_Enum.Superseded,
      ReasonText: 'replaced by c9',
      ProjectID: 'p1',
    });
    expect(
      revokeRequest({ ID: 'c5', ProjectID: '' }, { reason: ReasonCode_Enum.Unspecified, note: '' }),
    ).toEqual({ ID: 'c5', Reason: ReasonCode_Enum.Unspecified, ReasonText: '', ProjectID: '' });
  });
});
