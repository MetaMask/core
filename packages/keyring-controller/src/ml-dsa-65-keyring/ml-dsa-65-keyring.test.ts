import { bytesToHex } from '@metamask/utils';
import { ml_dsa65 as mlDsa65 } from '@noble/post-quantum/ml-dsa.js';
import { describe, expect, it } from 'vitest';

import { getMonadAccountAddress } from '../pq-keyring/index.js';
import {
  ML_DSA_65,
  ML_DSA_65_MONAD_KEYRING_TYPE,
  ML_DSA_65_MONAD_SCHEME_ID,
  MLDSA65MonadKeyring,
} from './ml-dsa-65-keyring.js';

describe('ML_DSA_65', () => {
  it('is ML-DSA-65', async () => {
    const { publicKey, secretKey } = await ML_DSA_65.keygen(new Uint8Array(32));
    const message = new Uint8Array([1, 2, 3]);

    expect(ML_DSA_65.name).toBe('ML-DSA-65');
    expect(
      mlDsa65.verify(
        await ML_DSA_65.sign(message, secretKey),
        message,
        publicKey,
      ),
    ).toBe(true);
  });
});

describe('MLDSA65MonadKeyring', () => {
  it('has the Monad keyring type', () => {
    expect(new MLDSA65MonadKeyring().type).toBe(ML_DSA_65_MONAD_KEYRING_TYPE);
  });

  it('derives the address of the Monad FLEX_AUTH vectors', async () => {
    // Monad PR #2986 vectors: ML-DSA-65 key from the seed 0x11 * 32.
    const { publicKey } = await ML_DSA_65.keygen(new Uint8Array(32).fill(0x11));

    expect(
      getMonadAccountAddress({
        publicKey: bytesToHex(publicKey),
        schemeId: ML_DSA_65_MONAD_SCHEME_ID,
      }),
    ).toBe('0x85ef6b5542b47a4cea61617bfe7988d00dedcbb4');
  });
});
