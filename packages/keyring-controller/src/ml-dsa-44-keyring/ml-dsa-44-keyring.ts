import { ml_dsa44 as mlDsa44 } from '@noble/post-quantum/ml-dsa.js';

import type { PQSignatureAlgorithm } from '../pq-keyring/index.js';
import { PQKeyring } from '../pq-keyring/index.js';

/** ML-DSA-44 keyring type. */
export const ML_DSA_44_KEYRING_TYPE = 'ML-DSA-44 Keyring';

/** ML-DSA-44 algorithm name. */
export const ML_DSA_44_NAME = 'ML-DSA-44';

/** EIP-8130 Keystore authenticator of ML-DSA-44 keys. */
const ML_DSA_44_AUTHENTICATOR = '0x644fAd4B11768342CDa03a9aE42CeF49e3a4bd5F';

/** ML-DSA-44 (NIST FIPS 204, security category 2). */
export const ML_DSA_44: PQSignatureAlgorithm = {
  keygen: (seed) => mlDsa44.keygen(seed),
  keyType: 'ML-DSA-44',
  name: ML_DSA_44_NAME,
  sign: (message, secretKey) => mlDsa44.sign(message, secretKey),
};

/** Post-quantum keyring using ML-DSA-44. */
export class MLDSA44Keyring extends PQKeyring {
  static type = ML_DSA_44_KEYRING_TYPE;

  constructor() {
    super({
      algorithm: ML_DSA_44,
      authenticator: ML_DSA_44_AUTHENTICATOR,
      type: ML_DSA_44_KEYRING_TYPE,
    });
  }
}
