import type { Hex } from '@metamask/utils';
import { describe, expect, it, vi } from 'vitest';

import { FrameFlags, FrameMode } from './frame.js';
import {
  getPQ7702Account,
  getPQ7702ChangeSequence,
  getPQ7702KeyAuthenticator,
  getPQ7702KeyRegistrationHash,
  getPQ7702RegisterKeyData,
  getPQ7702RegisterKeyKeyringType,
  getPQ7702RegisterKeyRecipient,
  isPQ7702DisableECDSAData,
  isPQ7702RegisterKeyData,
} from './pq-7702-account.js';

const FROM_MOCK = '0x1234567890123456789012345678901234567890';
const KEYSTORE_MOCK = '0x813012Bd8D971928475235BBac6F0488c4A100AC';
const LEAN_SPHINCS_AUTHENTICATOR = '0x5F18CFd4F8B334e606a4D537D91aA2631Aa7eC0f';
const LEAN_SPHINCS_KEYRING_TYPE = 'leanSPHINCS Keyring';
const ML_DSA_44_KEYRING_TYPE = 'ML-DSA-44 Keyring';
const DIGEST_MOCK =
  '0x46ed8342e7b890778edf6a1aaa1094195db8d5f1c23206e14fe6e893e1f6cb3f';
const SIGNATURE_MOCK: Hex = `0x${'ab'.repeat(65)}`;
const PUBLIC_KEY_MOCK: Hex = `0x${'12'.repeat(32)}`;

describe('PQ EIP-7702 account utils', () => {
  it('validates with a VERIFY frame calling validateFrame on the sender', () => {
    expect(
      getPQ7702Account(LEAN_SPHINCS_KEYRING_TYPE).getValidationFrames({
        chainId: '0x539',
        isDeployed: true,
        publicKey: PUBLIC_KEY_MOCK,
      }),
    ).toStrictEqual([
      {
        data: `0x634b01e8${LEAN_SPHINCS_AUTHENTICATOR.slice(2).toLowerCase()}${'12'.repeat(32)}`,
        gasLimit: 25_000,
        flags: FrameFlags.ApproveExecutionAndPayment,
        mode: FrameMode.Verify,
        stateGasLimit: 0,
        value: 0n,
      },
    ]);
  });

  it('proves the key with the protocol verifier of its algorithm', () => {
    const account = getPQ7702Account(LEAN_SPHINCS_KEYRING_TYPE);

    expect(
      account.getProofs({ publicKey: PUBLIC_KEY_MOCK, signature: '0xabcd' }),
    ).toStrictEqual([
      {
        gasLimit: 13_300,
        key: PUBLIC_KEY_MOCK,
        proof: '0xabcd',
        verifier: '0x00000000000000000000000000000000000081a3',
      },
    ]);
    expect(account.getProofs({ publicKey: PUBLIC_KEY_MOCK })[0].proof).toBe(
      7740,
    );
  });

  it('encodes the Keystore changes registering a key', () => {
    const data = getPQ7702RegisterKeyData({
      account: FROM_MOCK,
      keyringType: LEAN_SPHINCS_KEYRING_TYPE,
      publicKey: '0x1234',
      sequence: 0n,
      signature: SIGNATURE_MOCK,
    });

    expect(data.startsWith('0x20c4a62c')).toBe(true);
    expect(data).toContain(
      `0000000000000000000000000000000000000001${'ab'.repeat(65)}`,
    );
    expect(getPQ7702RegisterKeyKeyringType(data)).toBe(
      LEAN_SPHINCS_KEYRING_TYPE,
    );
    expect(isPQ7702RegisterKeyData(data)).toBe(true);
    expect(isPQ7702DisableECDSAData(data)).toBe(false);
  });

  it('wraps the Keystore changes revoking ECDSA in registerAndDisableECDSA', () => {
    const data = getPQ7702RegisterKeyData({
      account: FROM_MOCK,
      disableECDSA: true,
      keyringType: ML_DSA_44_KEYRING_TYPE,
      publicKey: '0x1234',
      sequence: 0n,
      signature: SIGNATURE_MOCK,
    });

    expect(data.startsWith('0x38e73522')).toBe(true);
    expect(data).toContain('20c4a62c');
    expect(getPQ7702RegisterKeyKeyringType(data)).toBe(ML_DSA_44_KEYRING_TYPE);
    expect(isPQ7702RegisterKeyData(data)).toBe(true);
    expect(isPQ7702DisableECDSAData(data)).toBe(true);
  });

  it('does not match other call data', () => {
    expect(getPQ7702RegisterKeyKeyringType('0x12345678')).toBeUndefined();
    expect(getPQ7702RegisterKeyKeyringType('0x20c4a62c1234')).toBeUndefined();
    expect(isPQ7702RegisterKeyData('0x12345678')).toBe(false);
    expect(isPQ7702RegisterKeyData(undefined)).toBe(false);
    expect(isPQ7702DisableECDSAData(undefined)).toBe(false);
    expect(isPQ7702DisableECDSAData('0x38e735221234')).toBe(false);
  });

  it('gets the Keystore changes digest', () => {
    // The canonical Keystore's `_changesDigest`, as the upgrade flow verifies on-chain.
    expect(
      getPQ7702KeyRegistrationHash({
        account: FROM_MOCK,
        chainId: '0x539',
        keyringType: LEAN_SPHINCS_KEYRING_TYPE,
        publicKey: '0x1234',
        sequence: 0n,
      }),
    ).toBe(DIGEST_MOCK);
  });

  it('sends to the Keystore, or the account when disabling ECDSA', () => {
    expect(
      getPQ7702RegisterKeyRecipient({
        chainId: '0x539',
        disableECDSA: false,
        from: FROM_MOCK,
      }),
    ).toBe(KEYSTORE_MOCK);
    expect(
      getPQ7702RegisterKeyRecipient({
        chainId: '0x539',
        disableECDSA: true,
        from: FROM_MOCK,
      }),
    ).toBe(FROM_MOCK);
  });

  it('gets the key authenticator from the Keystore', async () => {
    const call = vi
      .fn()
      .mockResolvedValueOnce(
        `0x${LEAN_SPHINCS_AUTHENTICATOR.slice(2).toLowerCase().padStart(64, '0')}${'0'.repeat(128)}`,
      )
      .mockResolvedValueOnce(`0x${'0'.repeat(192)}`);

    const request = {
      account: FROM_MOCK as Hex,
      call,
      chainId: '0x539' as Hex,
      publicKey: '0x1234' as Hex,
    };

    expect(await getPQ7702KeyAuthenticator(request)).toBe(
      LEAN_SPHINCS_AUTHENTICATOR.toLowerCase(),
    );
    expect(call).toHaveBeenCalledWith({
      data: expect.stringMatching(/^0xd1a62df4/u),
      to: KEYSTORE_MOCK,
    });
    expect(await getPQ7702KeyAuthenticator(request)).toBeUndefined();
    expect(
      await getPQ7702KeyAuthenticator({ ...request, chainId: '0x1' }),
    ).toBeUndefined();
  });

  it('gets the change sequence from the Keystore', async () => {
    const call = vi
      .fn()
      .mockResolvedValue(
        `0x${'5'.padStart(64, '0')}${'2'.padStart(64, '0')}${'3'.padStart(64, '0')}`,
      );

    expect(
      await getPQ7702ChangeSequence({
        account: FROM_MOCK,
        call,
        chainId: '0x539',
      }),
    ).toBe(2n * 2n ** 32n + 3n);
  });
});
