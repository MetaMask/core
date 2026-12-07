import { HdKeyring } from '@metamask/eth-hd-keyring';
import { hexToBytes } from '@metamask/utils';
import { ml_dsa44 as mlDsa44 } from '@noble/post-quantum/ml-dsa.js';
import { describe, expect, it } from 'vitest';

import {
  getFrameTransactionKeyring,
  getHDFrameTransactionKeyring,
} from './hd-frame-keyring.js';

const HASH_MOCK =
  '0x1111111111111111111111111111111111111111111111111111111111111111';

const MNEMONIC_MOCK =
  'test test test test test test test test test test test junk';

/**
 * Create an HD keyring with accounts.
 *
 * @param count - Number of accounts.
 * @returns Keyring.
 */
async function createHdKeyring(count: number): Promise<HdKeyring> {
  const keyring = new HdKeyring();
  await keyring.deserialize({
    mnemonic: MNEMONIC_MOCK,
    numberOfAccounts: count,
  });
  return keyring;
}

describe('getHDFrameTransactionKeyring', () => {
  it('derives a different public key for each account', async () => {
    const keyring = await createHdKeyring(2);
    const [first, second] = await keyring.getAccounts();
    const frameKeyring = getHDFrameTransactionKeyring(keyring);

    const firstKey = await frameKeyring.getFramePublicKey(first);

    expect(hexToBytes(firstKey)).toHaveLength(1312);
    expect(await frameKeyring.getFramePublicKey(second)).not.toBe(firstKey);
  });

  it('derives the same public key for the same SRP and index', async () => {
    const [address] = await (await createHdKeyring(1)).getAccounts();

    expect(
      await getHDFrameTransactionKeyring(
        await createHdKeyring(1),
      ).getFramePublicKey(address),
    ).toBe(
      await getHDFrameTransactionKeyring(
        await createHdKeyring(3),
      ).getFramePublicKey(address),
    );
  });

  it('signs with the key of the public key', async () => {
    const keyring = await createHdKeyring(1);
    const [address] = await keyring.getAccounts();
    const frameKeyring = getHDFrameTransactionKeyring(keyring);

    const signature = await frameKeyring.signFrameTransactionHash(
      address,
      HASH_MOCK,
    );

    expect(
      mlDsa44.verify(
        hexToBytes(signature),
        hexToBytes(HASH_MOCK),
        hexToBytes(await frameKeyring.getFramePublicKey(address)),
      ),
    ).toBe(true);
  });

  it('throws if the account is not in the keyring', async () => {
    const frameKeyring = getHDFrameTransactionKeyring(await createHdKeyring(1));

    await expect(
      frameKeyring.getFramePublicKey(
        '0x0000000000000000000000000000000000000001',
      ),
    ).rejects.toThrow('HD account not found');
  });

  it('throws if the keyring is not initialized', async () => {
    const frameKeyring = getHDFrameTransactionKeyring(new HdKeyring());

    await expect(
      frameKeyring.getFramePublicKey(
        '0x0000000000000000000000000000000000000001',
      ),
    ).rejects.toThrow('HD keyring is not initialized');
  });
});

describe('getFrameTransactionKeyring', () => {
  it('returns derived methods for HD keyrings', async () => {
    const keyring = await createHdKeyring(1);

    expect(getFrameTransactionKeyring(keyring).getFramePublicKey).toBeDefined();
  });

  it('returns other keyrings unchanged', () => {
    const keyring = { type: 'Simple Key Pair' };

    expect(getFrameTransactionKeyring(keyring)).toBe(keyring);
  });
});
