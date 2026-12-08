import { ml_dsa44 as mlDsa44 } from '@noble/post-quantum/ml-dsa.js';
import { describe, expect, it } from 'vitest';

import { ML_DSA_44 } from './ml-dsa-44-keyring.js';

describe('ML_DSA_44', () => {
  it('is ML-DSA-44', async () => {
    const { publicKey, secretKey } = await ML_DSA_44.keygen(new Uint8Array(32));
    const message = new Uint8Array([1, 2, 3]);

    expect(ML_DSA_44.name).toBe('ML-DSA-44');
    expect(
      mlDsa44.verify(
        await ML_DSA_44.sign(message, secretKey),
        message,
        publicKey,
      ),
    ).toBe(true);
  });
});
