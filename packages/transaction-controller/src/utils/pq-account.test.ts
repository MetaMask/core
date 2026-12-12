import { bytesToHex, concatBytes, hexToBytes } from '@metamask/utils';
import { keccak256 } from 'ethereum-cryptography/keccak';
import { describe, expect, it } from 'vitest';

import { FrameFlags, FrameMode } from './frame.js';
import { getPQAccount } from './pq-account.js';

const DELEGATOR_MOCK = 'fc06b0682304f296ae04c1c255c3a734d55c1a45';
const DETERMINISTIC_DEPLOYER = '0x4e59b44847b379578588920ca78fbf26c0b4956c';
const INIT_CODE_TEMPLATE_PREFIX = '606038605f19015f395f';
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
        gasLimit: 20_000,
        flags: FrameFlags.ApproveExecutionAndPayment,
        mode: FrameMode.Verify,
        stateGasLimit: 0,
        value: 0n,
      },
    ]);
  });

  it('creates undeployed accounts with the deterministic deployer', () => {
    const [deployFrame, verifyFrame] = getPQAccount(
      LEAN_SPHINCS_KEYRING_TYPE,
    ).getValidationFrames({
      chainId: '0x539',
      isDeployed: false,
      publicKey: PUBLIC_KEY_MOCK,
    });

    expect(deployFrame).toMatchObject({
      gasLimit: 100_000 - 13_300 - 20_000,
      mode: FrameMode.Default,
      stateGasLimit: 500_000,
      target: DETERMINISTIC_DEPLOYER,
    });
    expect(deployFrame.data).toMatch(
      new RegExp(`^0x${'00'.repeat(32)}${INIT_CODE_TEMPLATE_PREFIX}`, 'u'),
    );
    expect(verifyFrame.gasLimit).toBe(20_000);
  });

  it('encodes the delegator, authenticator and actor ID in the init code', () => {
    const [deployFrame] = getPQAccount(
      ML_DSA_44_KEYRING_TYPE,
    ).getValidationFrames({
      chainId: '0x539',
      isDeployed: false,
      publicKey: PUBLIC_KEY_MOCK,
    });

    expect(deployFrame.data).toMatch(
      new RegExp(
        `${DELEGATOR_MOCK.padStart(64, '0')}${ML_DSA_44_AUTHENTICATOR.padStart(64, '0')}${PUBLIC_KEY_HASH_MOCK}$`,
        'u',
      ),
    );
  });

  it('matches the delegation framework golden vector', () => {
    const [deployFrame] = getPQAccount(
      LEAN_SPHINCS_KEYRING_TYPE,
    ).getValidationFrames({
      chainId: '0x539',
      isDeployed: false,
      publicKey: `0x${'01'.repeat(32)}`,
    });

    const data = hexToBytes(deployFrame.data);
    const initCodeHash = keccak256(data.slice(32));

    const address = keccak256(
      concatBytes([
        new Uint8Array([0xff]),
        hexToBytes(DETERMINISTIC_DEPLOYER),
        data.slice(0, 32),
        initCodeHash,
      ]),
    ).slice(12);

    expect(bytesToHex(initCodeHash)).toBe(
      '0xb3eefb95479222caa3991a740bb321a1f3a858bdbc243deba8035ae54f592db1',
    );
    expect(bytesToHex(address)).toBe(
      '0xc7343fce833a77bada1a56c9a9f90374464e681b',
    );
  });

  it('throws if the chain has no DeleGator', () => {
    expect(() =>
      getPQAccount(ML_DSA_44_KEYRING_TYPE).getValidationFrames({
        chainId: '0x1',
        isDeployed: false,
        publicKey: PUBLIC_KEY_MOCK,
      }),
    ).toThrow('PQ EIP-7702 DeleGator is not supported on 0x1');
  });
});
