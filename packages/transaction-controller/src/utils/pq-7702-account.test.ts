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
const LEAN_SPHINCS_AUTHENTICATOR = '0x918df38365496d7f930650869494eDC5594771b7';
const LEAN_SPHINCS_KEYRING_TYPE = 'leanSPHINCS Keyring';
const ML_DSA_44_KEYRING_TYPE = 'ML-DSA-44 Keyring';
const DIGEST_MOCK =
  '0x500488282385fbbd2d40e253626ba62ff4ac70e72f120e71a6f3592975b2f8fb';
const SIGNATURE_MOCK: Hex = `0x${'ab'.repeat(65)}`;

describe('PQ EIP-7702 account utils', () => {
  it('validates with a VERIFY frame calling validateFrame on the sender', () => {
    expect(
      getPQ7702Account(LEAN_SPHINCS_KEYRING_TYPE).getValidationFrames({
        chainId: '0x539',
        isDeployed: true,
        publicKey: '0x1234',
      }),
    ).toStrictEqual([
      {
        data: '0x634b01e8',
        gasLimit: 130_000,
        flags: FrameFlags.ApproveExecutionAndPayment,
        mode: FrameMode.Verify,
        stateGasLimit: 0,
        value: 0n,
      },
    ]);
  });

  it('prefixes the signature entry with the authenticator', () => {
    const account = getPQ7702Account(LEAN_SPHINCS_KEYRING_TYPE);

    expect(
      account.getSignatures({ publicKey: '0x1234', signature: '0xabcd' })[0]
        .signature,
    ).toBe(`${LEAN_SPHINCS_AUTHENTICATOR}1234abcd`);
    expect(
      account.getSignatures({ publicKey: '0x1234', signature: '0x' })[0]
        .signature,
    ).toBe('0x');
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

  it('encodes the Keystore changes registering a key and revoking ECDSA', () => {
    const data = getPQ7702RegisterKeyData({
      account: FROM_MOCK,
      disableECDSA: true,
      keyringType: ML_DSA_44_KEYRING_TYPE,
      publicKey: '0x1234',
      sequence: 0n,
      signature: SIGNATURE_MOCK,
    });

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
