import { defaultAbiCoder } from '@ethersproject/abi';
import { bytesToHex, hexToBytes } from '@metamask/utils';
import type { Hex } from '@metamask/utils';
import { keccak256 } from 'ethereum-cryptography/keccak';
import { describe, expect, it, vi } from 'vitest';

import { FrameFlags, FrameMode } from './eip8141.js';
import {
  getPQ7702Account,
  getPQ7702ChangeSequence,
  getPQ7702KeyAuthenticator,
  getPQ7702KeyRegistrationHash,
  getPQ7702RegisterKeyData,
  getPQ7702RegisterKeyKeyringType,
  getPQ7702RegisterKeyRecipient,
  getPQ7702SupportedKeyringTypes,
  isPQ7702DisableECDSAData,
  isPQ7702RegisterKeyData,
} from './metamask-sca.js';

const FROM_MOCK = '0x1234567890123456789012345678901234567890';
const KEYSTORE_MOCK = '0x813012Bd8D971928475235BBac6F0488c4A100AC';
const LEAN_SPHINCS_AUTHENTICATOR = '0xC4A8Ca7Cd1cbF6252A9750D4A6697817cD7cbEb3';
const LEAN_SPHINCS_KEYRING_TYPE = 'leanSPHINCS Keyring';
const ML_DSA_65_AUTHENTICATOR = '0xf891819cEdF11cdedDAACB18651289E9a2e28739';
const ML_DSA_65_KEYRING_TYPE = 'ML-DSA-65 Keyring';
const SLH_DSA_KEYRING_TYPE = 'SLH-DSA-SHA2-128s Keyring';
const DIGEST_MOCK =
  '0x41f846e3e8d16697ec62b21c2cd8eb4226c975c1718c029fcb42ba77364e8ceb';
const SIGNATURE_MOCK: Hex = `0x${'ab'.repeat(65)}`;
const PUBLIC_KEY_MOCK: Hex = `0x${'12'.repeat(36)}`;
const CLAIM_KEY_MOCK = bytesToHex(keccak256(hexToBytes(PUBLIC_KEY_MOCK)));

describe('PQ EIP-7702 account utils', () => {
  it('validates with a VERIFY frame calling validateFrame on the sender', () => {
    expect(
      getPQ7702Account(LEAN_SPHINCS_KEYRING_TYPE, '0x539').getValidationFrames({
        chainId: '0x539',
        isDeployed: true,
        publicKey: PUBLIC_KEY_MOCK,
      }),
    ).toStrictEqual([
      {
        data: `0x634b01e8${LEAN_SPHINCS_AUTHENTICATOR.slice(2).toLowerCase()}${CLAIM_KEY_MOCK.slice(2)}`,
        gasLimit: 20_000,
        flags: FrameFlags.ApproveExecutionAndPayment,
        mode: FrameMode.Verify,
        stateGasLimit: 0,
        value: 0n,
      },
    ]);
  });

  it('proves the key with the protocol verifier of its algorithm', () => {
    const account = getPQ7702Account(LEAN_SPHINCS_KEYRING_TYPE, '0x539');

    expect(
      account.getProofs({ publicKey: PUBLIC_KEY_MOCK, signature: '0xabcd' }),
    ).toStrictEqual([
      {
        gasLimit: 21_300,
        key: CLAIM_KEY_MOCK,
        proof: `${PUBLIC_KEY_MOCK}abcd`,
        verifier: '0x00000000000000000000000000000000000081a3',
      },
    ]);
    expect(account.getProofs({ publicKey: PUBLIC_KEY_MOCK })[0].proof).toBe(
      36 + 5646,
    );
  });

  it('wraps the Keystore changes registering a key in applyKeystoreChanges', () => {
    const data = getPQ7702RegisterKeyData({
      account: FROM_MOCK,
      chainId: '0x539',
      keyringType: LEAN_SPHINCS_KEYRING_TYPE,
      publicKey: '0x1234',
      sequence: 0n,
      signature: SIGNATURE_MOCK,
    });

    expect(data.startsWith('0xa9309d3b')).toBe(true);
    expect(data).toContain('20c4a62c');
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
      chainId: '0x539',
      disableECDSA: true,
      keyringType: ML_DSA_65_KEYRING_TYPE,
      publicKey: '0x1234',
      sequence: 0n,
      signature: SIGNATURE_MOCK,
    });

    expect(data.startsWith('0x38e73522')).toBe(true);
    expect(data).toContain('20c4a62c');
    expect(getPQ7702RegisterKeyKeyringType(data)).toBe(ML_DSA_65_KEYRING_TYPE);
    expect(isPQ7702RegisterKeyData(data)).toBe(true);
    expect(isPQ7702DisableECDSAData(data)).toBe(true);
  });

  it('does not match other call data', () => {
    const data = getPQ7702RegisterKeyData({
      account: FROM_MOCK,
      chainId: '0x539',
      keyringType: LEAN_SPHINCS_KEYRING_TYPE,
      publicKey: '0x1234',
      sequence: 0n,
      signature: SIGNATURE_MOCK,
    });

    expect(getPQ7702RegisterKeyKeyringType('0x12345678')).toBeUndefined();
    expect(getPQ7702RegisterKeyKeyringType('0x20c4a62c1234')).toBeUndefined();
    // Unwrapped Keystore changes, as sent to the Keystore on Base chains.
    expect(isPQ7702RegisterKeyData(`0x${data.slice(138)}`)).toBe(true);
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

  it('sends to the account itself', () => {
    expect(
      getPQ7702RegisterKeyRecipient({ chainId: '0x539', from: FROM_MOCK }),
    ).toBe(FROM_MOCK);
    expect(
      getPQ7702RegisterKeyRecipient({ chainId: '0x1', from: FROM_MOCK }),
    ).toBeUndefined();
  });

  it('gets the key authenticator from the account storage', async () => {
    const getStorageAt = vi
      .fn()
      .mockResolvedValueOnce(
        `0x${'00'.repeat(4)}${'ff'.repeat(6)}${LEAN_SPHINCS_AUTHENTICATOR.slice(2).toLowerCase()}`,
      )
      .mockResolvedValueOnce(`0x${'0'.repeat(64)}`);

    const request = {
      account: FROM_MOCK as Hex,
      chainId: '0x539' as Hex,
      getStorageAt,
      publicKey: '0x1234' as Hex,
    };

    expect(await getPQ7702KeyAuthenticator(request)).toBe(
      LEAN_SPHINCS_AUTHENTICATOR.toLowerCase(),
    );
    expect(getStorageAt).toHaveBeenCalledWith(
      FROM_MOCK,
      hashAbi(
        ['address', 'bytes32'],
        [
          FROM_MOCK,
          hashAbi(
            ['bytes32', 'uint256'],
            [bytesToHex(keccak256(hexToBytes('0x1234'))), 0],
          ),
        ],
      ),
    );
    expect(await getPQ7702KeyAuthenticator(request)).toBeUndefined();
    expect(
      await getPQ7702KeyAuthenticator({ ...request, chainId: '0x1' }),
    ).toBeUndefined();
  });

  it('gets the change sequence from the account storage', async () => {
    // flags = 1, localEpoch = 2, localSequence = 3, multichainSequence = 5.
    const getStorageAt = vi
      .fn()
      .mockResolvedValue(
        `0x${'01'.padStart(32, '0')}${'00000002'}${'00000003'}${'5'.padStart(16, '0')}`,
      );

    expect(
      await getPQ7702ChangeSequence({
        account: FROM_MOCK,
        chainId: '0x539',
        getStorageAt,
      }),
    ).toBe(2n * 2n ** 32n + 3n);
    expect(getStorageAt).toHaveBeenCalledWith(
      FROM_MOCK,
      hashAbi(['address', 'uint256'], [FROM_MOCK, 1]),
    );
  });

  it('gets the keyring types whose contracts are deployed', async () => {
    // Keystore, DeleGator, then the ML-DSA-65, leanSPHINCS and SLH-DSA
    // authenticators.
    const getCode = vi
      .fn()
      .mockResolvedValueOnce('0x1234')
      .mockResolvedValueOnce('0x1234')
      .mockResolvedValueOnce('0x')
      .mockResolvedValueOnce('0x1234')
      .mockResolvedValueOnce('0x1234');

    expect(
      await getPQ7702SupportedKeyringTypes({ chainId: '0x539', getCode }),
    ).toStrictEqual([LEAN_SPHINCS_KEYRING_TYPE, SLH_DSA_KEYRING_TYPE]);
    expect(getCode).toHaveBeenCalledWith(ML_DSA_65_AUTHENTICATOR);
    expect(
      await getPQ7702SupportedKeyringTypes({ chainId: '0x1', getCode }),
    ).toStrictEqual([]);
  });

  it('supports no keyring types if the Keystore is not deployed', async () => {
    const getCode = vi
      .fn()
      .mockResolvedValueOnce('0x')
      .mockResolvedValue('0x1234');

    expect(
      await getPQ7702SupportedKeyringTypes({ chainId: '0x539', getCode }),
    ).toStrictEqual([]);
    expect(getCode).toHaveBeenCalledWith(KEYSTORE_MOCK);
  });
});

/**
 * Get the keccak256 hash of ABI-encoded values.
 *
 * @param types - ABI types.
 * @param values - Values.
 * @returns Hash.
 */
function hashAbi(types: string[], values: unknown[]): Hex {
  return bytesToHex(
    keccak256(hexToBytes(defaultAbiCoder.encode(types, values))),
  );
}
