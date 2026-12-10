import { slh_dsa_sha2_128s as slhDsaSha2128s } from '@noble/post-quantum/slh-dsa.js';
import { describe, expect, it } from 'vitest';

import { SLH_DSA_SHA2_128S } from './slh-dsa-keyring.js';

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
