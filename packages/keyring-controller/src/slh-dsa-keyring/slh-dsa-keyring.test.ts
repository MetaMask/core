import { bytesToHex } from '@metamask/utils';
import { slh_dsa_sha2_128s as slhDsaSha2128s } from '@noble/post-quantum/slh-dsa.js';
import { describe, expect, it } from 'vitest';

import { getMonadAccountAddress } from '../pq-keyring/index.js';
import {
  SLH_DSA_MONAD_KEYRING_TYPE,
  SLH_DSA_MONAD_SCHEME_ID,
  SLH_DSA_SHA2_128S,
  SLHDSAMonadKeyring,
} from './slh-dsa-keyring.js';

describe('SLH_DSA_SHA2_128S', () => {
  it('is SLH-DSA-SHA2-128s', async () => {
    const { publicKey, secretKey } = await SLH_DSA_SHA2_128S.keygen(
      new Uint8Array(48),
    );
    const message = new Uint8Array(32).fill(1);
    const signature = await SLH_DSA_SHA2_128S.sign(message, secretKey);

    expect(SLH_DSA_SHA2_128S.name).toBe('SLH-DSA-SHA2-128s');
    expect(publicKey).toHaveLength(32);
    expect(signature).toHaveLength(7856);
    expect(slhDsaSha2128s.verify(signature, message, publicKey)).toBe(true);
  });
});

describe('SLHDSAMonadKeyring', () => {
  it('has the Monad keyring type', () => {
    expect(new SLHDSAMonadKeyring().type).toBe(SLH_DSA_MONAD_KEYRING_TYPE);
  });

  it('derives the address of the Monad FLEX_AUTH vectors', async () => {
    // Monad PR #2986 vectors: SLH-DSA-SHA2-128s key from the seed 0x22 * 48.
    const { publicKey } = await SLH_DSA_SHA2_128S.keygen(
      new Uint8Array(48).fill(0x22),
    );

    expect(
      getMonadAccountAddress({
        publicKey: bytesToHex(publicKey),
        schemeId: SLH_DSA_MONAD_SCHEME_ID,
      }),
    ).toBe('0x29b35627dd6c0cdf5f859a1be4e240c4c63d7132');
  });
});
