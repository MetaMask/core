import { describe, expect, it } from 'vitest';

import { FrameFlags, FrameMode } from './frame.js';
import { getPQAccount } from './pq-account.js';

const KEYSTORE_MOCK = '0x813012Bd8D971928475235BBac6F0488c4A100AC';
const LEAN_SPHINCS_KEYRING_TYPE = 'leanSPHINCS Keyring';
const ML_DSA_44_AUTHENTICATOR = '644fad4b11768342cda03a9ae42cef49e3a4bd5f';
const ML_DSA_44_KEYRING_TYPE = 'ML-DSA-44 Keyring';
const PUBLIC_KEY_MOCK = '0x123456';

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
        data: '0x634b01e8',
        gasLimit: 32_000,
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
      gasLimit: 200_000 - 100 - 120_000,
      mode: FrameMode.Default,
      stateGasLimit: 500_000,
      target: KEYSTORE_MOCK,
    });
    expect(deployFrame.data).toMatch(/^0x28ecd68b/u);
    expect(verifyFrame.gasLimit).toBe(120_000);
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
    expect(deployFrame.data).toContain(
      // keccak256(0x123456)
      '6adf031833174bbe4c85eafe59ddb54e6584648c2c962c6f94791ab49caa0ad4',
    );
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
