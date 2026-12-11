import { describe, expect, it } from 'vitest';

import { FrameFlags, FrameMode } from './frame.js';
import { getPQAccount } from './pq-account.js';

const KEYSTORE_MOCK = '0x813012Bd8D971928475235BBac6F0488c4A100AC';
const LEAN_SPHINCS_KEYRING_TYPE = 'leanSPHINCS Keyring';
const ML_DSA_44_AUTHENTICATOR = 'f891819cedf11cdeddaacb18651289e9a2e28739';
const ML_DSA_44_KEYRING_TYPE = 'ML-DSA-44 Keyring';
const PUBLIC_KEY_MOCK = '0x123456';
// keccak256(PUBLIC_KEY_MOCK), the ML-DSA-44 claim key and actor ID.
const PUBLIC_KEY_HASH_MOCK =
  '6adf031833174bbe4c85eafe59ddb54e6584648c2c962c6f94791ab49caa0ad4';

describe('PQ account utils', () => {
  it('validates deployed accounts with a VERIFY frame only', () => {
    expect(
      getPQAccount(ML_DSA_44_KEYRING_TYPE).getValidationFrames({
        chainId: '0x539',
        isDeployed: true,
        publicKey: PUBLIC_KEY_MOCK,
      }),
    ).toStrictEqual([
      {
        data: `0x634b01e8${ML_DSA_44_AUTHENTICATOR}${PUBLIC_KEY_HASH_MOCK}`,
        gasLimit: 25_000,
        flags: FrameFlags.ApproveExecutionAndPayment,
        mode: FrameMode.Verify,
        stateGasLimit: 0,
        value: 0n,
      },
    ]);
  });

  it('creates undeployed accounts with the Keystore createAccount', () => {
    const [deployFrame, verifyFrame] = getPQAccount(
      LEAN_SPHINCS_KEYRING_TYPE,
    ).getValidationFrames({
      chainId: '0x539',
      isDeployed: false,
      publicKey: PUBLIC_KEY_MOCK,
    });

    expect(deployFrame).toMatchObject({
      gasLimit: 150_000 - 13_300 - 25_000,
      mode: FrameMode.Default,
      stateGasLimit: 500_000,
      target: KEYSTORE_MOCK,
    });
    expect(deployFrame.data).toMatch(/^0x28ecd68b/u);
    expect(verifyFrame.gasLimit).toBe(25_000);
  });

  it('encodes the key as the only admin actor with its authenticator', () => {
    const [deployFrame] = getPQAccount(
      ML_DSA_44_KEYRING_TYPE,
    ).getValidationFrames({
      chainId: '0x539',
      isDeployed: false,
      publicKey: PUBLIC_KEY_MOCK,
    });

    expect(deployFrame.data).toContain(ML_DSA_44_AUTHENTICATOR);
    expect(deployFrame.data).toContain(PUBLIC_KEY_HASH_MOCK);
  });

  it('throws if the chain has no Keystore', () => {
    expect(() =>
      getPQAccount(ML_DSA_44_KEYRING_TYPE).getValidationFrames({
        chainId: '0x1',
        isDeployed: false,
        publicKey: PUBLIC_KEY_MOCK,
      }),
    ).toThrow('EIP-8130 Keystore is not supported on 0x1');
  });
});
