import { ml_dsa65 as mlDsa65 } from '@noble/post-quantum/ml-dsa.js';

import type {
  PQKeyringHooks,
  PQSignatureAlgorithm,
} from '../pq-keyring/index.js';
import { PQKeyring, getMonadAccountAddress } from '../pq-keyring/index.js';

/** ML-DSA-65 keyring type. */
export const ML_DSA_65_KEYRING_TYPE = 'ML-DSA-65 Keyring';

/** ML-DSA-65 keyring type of Monad native accounts. */
export const ML_DSA_65_MONAD_KEYRING_TYPE = 'ML-DSA-65 Monad Keyring';

/** ML-DSA-65 algorithm name. */
export const ML_DSA_65_NAME = 'ML-DSA-65';

/** ML-DSA-65 (NIST FIPS 204, security category 3). */
export const ML_DSA_65: PQSignatureAlgorithm = {
  keygen: (seed) => mlDsa65.keygen(seed),
  keyType: 'ML-DSA-65',
  name: ML_DSA_65_NAME,
  sign: (message, secretKey) => mlDsa65.sign(message, secretKey),
};

/** Post-quantum keyring using ML-DSA-65. */
export class MLDSA65Keyring extends PQKeyring {
  static type = ML_DSA_65_KEYRING_TYPE;

  constructor({ getAddress }: PQKeyringHooks) {
    super({
      algorithm: ML_DSA_65,
      getAddress,
      type: ML_DSA_65_KEYRING_TYPE,
    });
  }
}

/** Monad FLEX_AUTH scheme ID of ML-DSA-65. */
export const ML_DSA_65_MONAD_SCHEME_ID = 1;

/**
 * Post-quantum keyring using ML-DSA-65 for Monad native accounts, whose
 * addresses commit to the FLEX_AUTH scheme and key.
 */
export class MLDSA65MonadKeyring extends PQKeyring {
  static type = ML_DSA_65_MONAD_KEYRING_TYPE;

  constructor() {
    super({
      algorithm: ML_DSA_65,
      getAddress: (publicKey) =>
        getMonadAccountAddress({
          publicKey,
          schemeId: ML_DSA_65_MONAD_SCHEME_ID,
        }),
      type: ML_DSA_65_MONAD_KEYRING_TYPE,
    });
  }
}
