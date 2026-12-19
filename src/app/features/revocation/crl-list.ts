import { RpcError } from '@protobuf-ts/runtime-rpc';
import { Crl, Issuer } from 'src/services/trustyca/protogen/pkix';
import { ICaService } from 'src/services/trustyca/rpc/CaService';

/**
 * The CRL the deployment serves for each of the issuers, by its key
 * identifier: one `GetCRL` an issuer. An issuer without a CRL yet answers
 * NOT_FOUND and has no entry; any other failure fails the read.
 */
export async function loadCrls(
  ca: Pick<ICaService, 'getCRL'>,
  issuers: readonly Pick<Issuer, 'SKID'>[],
): Promise<Map<string, Crl>> {
  const found = await Promise.all(
    issuers.map(({ SKID }) =>
      ca.getCRL({ IKID: SKID }).then(
        (res) => res.Crl,
        (err: unknown) => {
          if (err instanceof RpcError && err.code === 'NOT_FOUND') {
            return undefined;
          }
          throw err;
        },
      ),
    ),
  );
  const crls = new Map<string, Crl>();
  issuers.forEach(({ SKID }, i) => {
    const crl = found[i];
    if (crl) {
      crls.set(SKID, crl);
    }
  });
  return crls;
}
