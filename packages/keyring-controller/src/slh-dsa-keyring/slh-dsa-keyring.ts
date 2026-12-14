import { slh_dsa_sha2_128s as slhDsaSha2128s } from '@noble/post-quantum/slh-dsa.js';

import type { PQSignatureAlgorithm } from '../pq-keyring/index.js';
import { PQKeyring, getMonadAccountAddress } from '../pq-keyring/index.js';

/** SLH-DSA-SHA2-128s keyring type. */
export const SLH_DSA_KEYRING_TYPE = 'SLH-DSA-SHA2-128s Keyring';

/** SLH-DSA-SHA2-128s keyring type of Monad native accounts. */
export const SLH_DSA_MONAD_KEYRING_TYPE = 'SLH-DSA-SHA2-128s Monad Keyring';

/** SLH-DSA-SHA2-128s algorithm name. */
export const SLH_DSA_NAME = 'SLH-DSA-SHA2-128s';

/** EIP-8130 Keystore authenticator of SLH-DSA-SHA2-128s keys. */
const SLH_DSA_AUTHENTICATOR = '0xc1B68904f30dfE493dc12BA660151eb08F7C833D';

/**
 * SLH-DSA-SHA2-128s (NIST FIPS 205, security category 1, small signatures):
 * pure SLH-DSA with an empty context. Its key generation seed is SK.seed,
 * SK.prf and PK.seed, 16 bytes each.
 */
export const SLH_DSA_SHA2_128S: PQSignatureAlgorithm = {
  keygen: (seed) => slhDsaSha2128s.keygen(seed),
  keyType: SLH_DSA_NAME,
  name: SLH_DSA_NAME,
  seedLength: 48,
  sign: (message, secretKey) => slhDsaSha2128s.sign(message, secretKey),
};

/** Post-quantum keyring using SLH-DSA-SHA2-128s. */
export class SLHDSAKeyring extends PQKeyring {
  static type = SLH_DSA_KEYRING_TYPE;

  constructor() {
    super({
      algorithm: SLH_DSA_SHA2_128S,
      authenticator: SLH_DSA_AUTHENTICATOR,
      type: SLH_DSA_KEYRING_TYPE,
    });
  }
}

/** Monad FLEX_AUTH scheme ID of SLH-DSA-SHA2-128s. */
export const SLH_DSA_MONAD_SCHEME_ID = 2;

/**
 * Post-quantum keyring using SLH-DSA-SHA2-128s for Monad native accounts,
 * whose addresses commit to the FLEX_AUTH scheme and key.
 */
export class SLHDSAMonadKeyring extends PQKeyring {
  static type = SLH_DSA_MONAD_KEYRING_TYPE;

  constructor() {
    super({
      algorithm: SLH_DSA_SHA2_128S,
      getAddress: (publicKey) =>
        getMonadAccountAddress({
          publicKey,
          schemeId: SLH_DSA_MONAD_SCHEME_ID,
        }),
      type: SLH_DSA_MONAD_KEYRING_TYPE,
    });
  }
}
