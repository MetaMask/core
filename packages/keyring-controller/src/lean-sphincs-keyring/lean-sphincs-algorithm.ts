import type { PQSignatureAlgorithm } from '../pq-keyring/index.js';
import {
  LEAN_SPHINCS_MESSAGE_LENGTH,
  leanSphincsKeygen,
  leanSphincsSign,
} from './lean-sphincs.js';

/** leanSPHINCS algorithm name. */
export const LEAN_SPHINCS_NAME = 'leanSPHINCS';

/**
 * leanSPHINCS with the parameter set of `ethereum/lean-sphincs` (its context
 * string) and the standard pruning profile, which keeps 2^10 top leaves.
 */
const LEAN_SPHINCS_KEY_TYPE = 'leanSPHINCS-n18-h5.5.18-k16a10-w16v36T340-b10';

/**
 * leanSPHINCS (hash-based, stateless), verified on-chain by the reference EVM
 * verifier. Its secret key is the 32-byte seed. It signs 32-byte messages,
 * padded with four zero bytes to the scheme's 36-byte messages, as the
 * leanSPHINCS authenticator does.
 */
export const LEAN_SPHINCS: PQSignatureAlgorithm = {
  keygen: (seed) => ({
    publicKey: leanSphincsKeygen(seed),
    secretKey: seed.slice(),
  }),
  keyType: LEAN_SPHINCS_KEY_TYPE,
  name: LEAN_SPHINCS_NAME,
  sign: (message, secretKey) => {
    if (message.length !== 32) {
      throw new Error('leanSPHINCS signs 32-byte messages');
    }

    const padded = new Uint8Array(LEAN_SPHINCS_MESSAGE_LENGTH);
    padded.set(message);
    return leanSphincsSign(secretKey, padded);
  },
};
