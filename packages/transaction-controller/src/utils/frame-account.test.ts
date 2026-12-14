import { bytesToHex, hexToBytes } from '@metamask/utils';
import type { Hex } from '@metamask/utils';
import { keccak256 } from 'ethereum-cryptography/keccak';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { TransactionControllerMessenger } from '../TransactionController.js';
import type { TransactionMeta } from '../types.js';
import { getFrameAccount } from './frame-account.js';
import { rpcRequest } from './provider.js';

vi.mock('./provider.js');

const FROM_MOCK = '0x1234567890123456789012345678901234567890';
const DELEGATOR_MOCK = '0xfC06B0682304F296Ae04C1c255C3a734d55c1a45';
const DELEGATION_CODE_MOCK = `0xef0100${DELEGATOR_MOCK.slice(2)}` as Hex;
const ECDSA_DISABLED_CODE_MOCK = `0xef0101${DELEGATOR_MOCK.slice(2)}` as Hex;
const LEAN_SPHINCS_AUTHENTICATOR = '0xC4A8Ca7Cd1cbF6252A9750D4A6697817cD7cbEb3';
const ML_DSA_44_AUTHENTICATOR = '0xf891819cEdF11cdedDAACB18651289E9a2e28739';
const VALIDATE_FRAME_SELECTOR = '0x634b01e8';
const PUBLIC_KEY_MOCK: Hex = `0x${'12'.repeat(36)}`;
const ML_DSA_44_KEYRING_TYPE = 'ML-DSA-44 Keyring';
const LEAN_SPHINCS_KEYRING_TYPE = 'leanSPHINCS Keyring';

type KeyringMock = {
  accounts: string[];
  frameAccounts?: string[];
  type: string;
};

/**
 * Create a transaction.
 *
 * @param overrides - Transaction overrides.
 * @returns Transaction.
 */
function createTransaction(
  overrides: Partial<TransactionMeta> = {},
): TransactionMeta {
  return {
    chainId: '0x539',
    networkClientId: 'localhost',
    ...overrides,
    txParams: { from: FROM_MOCK, ...overrides.txParams },
  } as TransactionMeta;
}

/**
 * Encode a Keystore actor config storage word.
 *
 * @param authenticator - Authenticator, zero if the key is not an actor.
 * @returns Storage word.
 */
function encodeActorConfig(authenticator: string): Hex {
  return `0x${authenticator.slice(2).toLowerCase().padStart(64, '0')}`;
}

describe('Frame account utils', () => {
  const rpcRequestMock = vi.mocked(rpcRequest);
  let keyrings: KeyringMock[];

  const messenger = {
    call: vi.fn((action: string) =>
      action === 'KeyringController:getState' ? { keyrings } : '0x1234',
    ),
  } as unknown as TransactionControllerMessenger;

  /**
   * Mock the sender's code and the authenticator of its linked key.
   *
   * @param code - Code.
   * @param authenticator - Authenticator of the linked key in the Keystore.
   */
  function mockAccount(
    code: Hex,
    authenticator: string = ML_DSA_44_AUTHENTICATOR,
  ): void {
    const key = encodeActorConfig(authenticator);

    rpcRequestMock.mockImplementation(async ({ method }) =>
      method === 'eth_getCode' ? code : key,
    );
  }

  beforeEach(() => {
    keyrings = [
      { accounts: [FROM_MOCK], type: 'HD Key Tree' },
      {
        accounts: [],
        frameAccounts: [FROM_MOCK],
        type: ML_DSA_44_KEYRING_TYPE,
      },
    ];
    rpcRequestMock.mockReset();
  });

  describe('getFrameAccount', () => {
    it.each([ML_DSA_44_KEYRING_TYPE, LEAN_SPHINCS_KEYRING_TYPE])(
      'returns the PQ account for %s accounts',
      async (type) => {
        keyrings = [{ accounts: [FROM_MOCK], type }];

        const account = await getFrameAccount({
          messenger,
          transactionMeta: createTransaction(),
        });

        const frames = account?.getValidationFrames({
          chainId: '0x539',
          isDeployed: true,
          publicKey: PUBLIC_KEY_MOCK,
        });

        expect(frames).toHaveLength(1);
        expect(frames?.[0].data).toMatch(
          new RegExp(`^${VALIDATE_FRAME_SELECTOR}`, 'u'),
        );
        expect(rpcRequestMock).not.toHaveBeenCalled();
      },
    );

    it.each([
      ['delegated', DELEGATION_CODE_MOCK],
      ['delegated with ECDSA disabled', ECDSA_DISABLED_CODE_MOCK],
    ])(
      'returns the PQ EIP-7702 account if %s with a linked key',
      async (_title, code) => {
        mockAccount(code);

        const account = await getFrameAccount({
          messenger,
          transactionMeta: createTransaction(),
        });

        expect(
          account?.getValidationFrames({
            chainId: '0x539',
            isDeployed: true,
            publicKey: PUBLIC_KEY_MOCK,
          })[0].data,
        ).toMatch(new RegExp(`^${VALIDATE_FRAME_SELECTOR}`, 'u'));
      },
    );

    it('signs with the authenticator of the linked keyring', async () => {
      keyrings[1].type = LEAN_SPHINCS_KEYRING_TYPE;
      mockAccount(DELEGATION_CODE_MOCK, LEAN_SPHINCS_AUTHENTICATOR);

      const account = await getFrameAccount({
        messenger,
        transactionMeta: createTransaction(),
      });

      expect(
        account?.getValidationFrames({
          chainId: '0x539',
          isDeployed: true,
          publicKey: PUBLIC_KEY_MOCK,
        })[0].data,
      ).toBe(
        `${VALIDATE_FRAME_SELECTOR}${LEAN_SPHINCS_AUTHENTICATOR.slice(2).toLowerCase()}${bytesToHex(keccak256(hexToBytes(PUBLIC_KEY_MOCK))).slice(2)}`,
      );
      expect(messenger.call).toHaveBeenCalledWith(
        'KeyringController:getFramePublicKey',
        { from: FROM_MOCK, keyringType: LEAN_SPHINCS_KEYRING_TYPE },
      );
      expect(rpcRequestMock).toHaveBeenCalledWith(
        expect.objectContaining({
          method: 'eth_getStorageAt',
          params: [
            FROM_MOCK,
            expect.stringMatching(/^0x[0-9a-f]{64}$/u),
            'latest',
          ],
        }),
      );
    });

    it('returns undefined if the account is not linked', async () => {
      keyrings[1].frameAccounts = [];
      mockAccount(DELEGATION_CODE_MOCK);

      expect(
        await getFrameAccount({
          messenger,
          transactionMeta: createTransaction(),
        }),
      ).toBeUndefined();
    });

    it('throws if the linked key uses another authenticator', async () => {
      mockAccount(DELEGATION_CODE_MOCK, LEAN_SPHINCS_AUTHENTICATOR);

      await expect(
        getFrameAccount({ messenger, transactionMeta: createTransaction() }),
      ).rejects.toThrow(
        `Account ${FROM_MOCK} is linked to a ML-DSA-44 Keyring but its Keystore key requires leanSPHINCS Keyring`,
      );
    });

    it('returns undefined if the linked key is not a Keystore actor', async () => {
      mockAccount(DELEGATION_CODE_MOCK, `0x${'00'.repeat(20)}`);

      expect(
        await getFrameAccount({
          messenger,
          transactionMeta: createTransaction(),
        }),
      ).toBeUndefined();
    });

    it('returns undefined if delegated to another contract', async () => {
      mockAccount(`0xef0100${'22'.repeat(20)}`);

      expect(
        await getFrameAccount({
          messenger,
          transactionMeta: createTransaction(),
        }),
      ).toBeUndefined();
    });

    it('returns undefined if the account has other code', async () => {
      mockAccount(`0x${'60'.repeat(100)}`);

      expect(
        await getFrameAccount({
          messenger,
          transactionMeta: createTransaction(),
        }),
      ).toBeUndefined();
    });

    it('returns undefined if the transaction has an authorization list', async () => {
      mockAccount(DELEGATION_CODE_MOCK);

      expect(
        await getFrameAccount({
          messenger,
          transactionMeta: createTransaction({
            txParams: {
              authorizationList: [{ address: DELEGATOR_MOCK }],
              from: FROM_MOCK,
            },
          }),
        }),
      ).toBeUndefined();
    });

    it('returns undefined if the transaction forces ECDSA signing', async () => {
      mockAccount(DELEGATION_CODE_MOCK);

      expect(
        await getFrameAccount({
          messenger,
          transactionMeta: createTransaction({ isECDSAForced: true }),
        }),
      ).toBeUndefined();
    });

    it('returns undefined on chains without the PQ EIP-7702 DeleGator', async () => {
      expect(
        await getFrameAccount({
          messenger,
          transactionMeta: createTransaction({ chainId: '0x1' }),
        }),
      ).toBeUndefined();

      expect(rpcRequestMock).not.toHaveBeenCalled();
    });
  });
});
