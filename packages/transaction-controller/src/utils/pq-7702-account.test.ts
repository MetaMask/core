import type { Hex } from '@metamask/utils';
import { describe, expect, it } from 'vitest';

import { FrameFlags, FrameMode } from './frame.js';
import {
  PQ_7702_ACCOUNT,
  getPQ7702Key,
  getPQ7702KeyRegistrationHash,
  getPQ7702RegisterKeyData,
  getPQ7702RegisterKeyKeyringType,
  isPQ7702DisableECDSAData,
  isPQ7702RegisterKeyData,
} from './pq-7702-account.js';

const FROM_MOCK = '0x1234567890123456789012345678901234567890';
const KEY_HASH_MOCK = `0x${'11'.repeat(32)}`;
const LEAN_SPHINCS_KEYRING_TYPE = 'leanSPHINCS Keyring';
const ML_DSA_44_KEYRING_TYPE = 'ML-DSA-44 Keyring';

/**
 * Encode a `pqKey()` result.
 *
 * @param algorithm - Algorithm ID.
 * @param keyHash - Key hash.
 * @returns ABI-encoded result.
 */
function encodeKey(algorithm: number, keyHash: string = KEY_HASH_MOCK): Hex {
  return `0x${algorithm.toString(16).padStart(64, '0')}${keyHash.slice(2)}`;
}

describe('PQ EIP-7702 account utils', () => {
  it('validates with a VERIFY frame calling validateFrame on the sender', () => {
    expect(
      PQ_7702_ACCOUNT.getValidationFrames({
        isDeployed: true,
        publicKey: '0x1234',
      }),
    ).toStrictEqual([
      {
        data: '0x634b01e8',
        gasLimit: 60_000,
        flags: FrameFlags.ApproveExecutionAndPayment,
        mode: FrameMode.Verify,
        stateGasLimit: 0,
        value: 0n,
      },
    ]);
  });

  it('encodes the key registration call data', () => {
    const data = getPQ7702RegisterKeyData('0x1234', {
      keyringType: LEAN_SPHINCS_KEYRING_TYPE,
      signature: '0xabcd',
    });

    expect(data).toBe(
      `0x4baf1965${'2'.padStart(64, '0')}${'60'.padStart(64, '0')}${'a0'.padStart(64, '0')}${'2'.padStart(64, '0')}${'1234'.padEnd(64, '0')}${'2'.padStart(64, '0')}${'abcd'.padEnd(64, '0')}`,
    );
    expect(getPQ7702RegisterKeyKeyringType(data)).toBe(
      LEAN_SPHINCS_KEYRING_TYPE,
    );
    expect(getPQ7702RegisterKeyKeyringType('0x12345678')).toBeUndefined();
    expect(isPQ7702RegisterKeyData(data)).toBe(true);
    expect(isPQ7702RegisterKeyData('0x12345678')).toBe(false);
    expect(isPQ7702RegisterKeyData(undefined)).toBe(false);
    expect(isPQ7702DisableECDSAData(data)).toBe(false);
  });

  it('encodes the key registration call data disabling ECDSA', () => {
    const data = getPQ7702RegisterKeyData('0x1234', {
      disableECDSA: true,
      keyringType: ML_DSA_44_KEYRING_TYPE,
      signature: '0xabcd',
    });

    expect(data).toBe(
      `0x5cce31a6${'1'.padStart(64, '0')}${'60'.padStart(64, '0')}${'a0'.padStart(64, '0')}${'2'.padStart(64, '0')}${'1234'.padEnd(64, '0')}${'2'.padStart(64, '0')}${'abcd'.padEnd(64, '0')}`,
    );
    expect(getPQ7702RegisterKeyKeyringType(data)).toBe(ML_DSA_44_KEYRING_TYPE);
    expect(isPQ7702RegisterKeyData(data)).toBe(true);
    expect(isPQ7702DisableECDSAData(data)).toBe(true);
  });

  it('gets the key registration hash', () => {
    expect(
      getPQ7702KeyRegistrationHash({
        account: FROM_MOCK,
        chainId: '0x539',
        keyringType: LEAN_SPHINCS_KEYRING_TYPE,
        publicKey: '0x1234',
      }),
    ).toBe(
      '0x67121c5459f143e6623b6483654fd9c3757114954feedc7e298bc7b28bb81d5d',
    );
  });

  it('decodes the registered key', async () => {
    expect(await getPQ7702Key(async () => encodeKey(2))).toStrictEqual({
      keyHash: KEY_HASH_MOCK,
      keyringType: LEAN_SPHINCS_KEYRING_TYPE,
    });
    expect(await getPQ7702Key(async () => '0x')).toBeUndefined();
  });
});
