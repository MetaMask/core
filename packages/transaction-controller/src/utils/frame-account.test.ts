import type { Hex } from '@metamask/utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { TransactionControllerMessenger } from '../TransactionController.js';
import type { TransactionMeta } from '../types.js';
import { getFrameAccount } from './frame-account.js';
import { rpcRequest } from './provider.js';

vi.mock('./provider.js');

const FROM_MOCK = '0x1234567890123456789012345678901234567890';
const DELEGATOR_MOCK = '0xF270A40e88cc774D18eCFce416621E37c4cBfB1D';
const DELEGATOR_CODE_MOCK: Hex = `0x${'5f'.repeat(100)}`;
const DELEGATION_CODE_MOCK = `0xef0100${DELEGATOR_MOCK.slice(2)}` as Hex;
const KEY_HASH_0X12_MOCK =
  '0x5fa2358263196dbbf23d1ca7a509451f7a2f64c15837bfbb81298b1e3e24e4fa';
const KEY_HASH_MOCK = `0x${'11'.repeat(32)}`;
const LEAN_SPHINCS_AUTHENTICATOR = '0x345aAf9D8b1c9b747865B12C33ae7f011039E5DB';
const ML_DSA_44_AUTHENTICATOR = '0x644fAd4B11768342CDa03a9aE42CeF49e3a4bd5F';
const VALIDATE_FRAME_SELECTOR = '0x634b01e8';
const VERIFY_FRAME_SIGNATURE_MOCK = '0xabcd';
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
 * Encode a Keystore `getActorConfig` result.
 *
 * @param authenticator - Authenticator, zero if the key is not an actor.
 * @returns ABI-encoded result.
 */
function encodeActorConfig(authenticator: string): Hex {
  return `0x${authenticator.slice(2).toLowerCase().padStart(64, '0')}${'0'.repeat(128)}`;
}

/**
 * Encode the factory account key, `algorithm || keyHash`.
 *
 * @param algorithm - Algorithm ID.
 * @param keyHash - Key hash.
 * @returns ABI-encoded result.
 */
function encodeKey(algorithm: number, keyHash: string = KEY_HASH_MOCK): Hex {
  return `0x${algorithm.toString(16).padStart(64, '0')}${keyHash.slice(2)}`;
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

    rpcRequestMock.mockImplementation(async ({ method, params }) => {
      if (method !== 'eth_getCode') {
        return key;
      }

      return (params as Hex[])[0].toLowerCase() === DELEGATOR_MOCK.toLowerCase()
        ? DELEGATOR_CODE_MOCK
        : code;
    });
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
    it.each([
      { algorithm: 1, type: ML_DSA_44_KEYRING_TYPE },
      { algorithm: 2, type: LEAN_SPHINCS_KEYRING_TYPE },
    ])(
      'returns the PQ account for $type accounts',
      async ({ algorithm, type }) => {
        keyrings = [{ accounts: [FROM_MOCK], type }];

        const account = await getFrameAccount({
          messenger,
          transactionMeta: createTransaction(),
        });

        expect(
          account?.getValidationFrames({
            isDeployed: false,
            publicKey: '0x12',
          })[0].data,
        ).toBe(encodeKey(algorithm, KEY_HASH_0X12_MOCK));
        expect(rpcRequestMock).not.toHaveBeenCalled();
      },
    );

    it('returns the PQ EIP-7702 account if delegated with a linked key', async () => {
      mockAccount(DELEGATION_CODE_MOCK);

      const account = await getFrameAccount({
        messenger,
        transactionMeta: createTransaction(),
      });

      expect(
        account?.getValidationFrames({ isDeployed: true, publicKey: '0x' })[0]
          .data,
      ).toBe(VALIDATE_FRAME_SELECTOR);
    });

    it('returns the PQ EIP-7702 account if it adopted the DeleGator code', async () => {
      keyrings[1].type = LEAN_SPHINCS_KEYRING_TYPE;
      mockAccount(DELEGATOR_CODE_MOCK, LEAN_SPHINCS_AUTHENTICATOR);

      const account = await getFrameAccount({
        messenger,
        transactionMeta: createTransaction(),
      });

      expect(
        account?.getValidationFrames({ isDeployed: true, publicKey: '0x' })[0]
          .data,
      ).toBe(VALIDATE_FRAME_SELECTOR);
    });

    it('signs with the authenticator of the linked keyring', async () => {
      keyrings[1].type = LEAN_SPHINCS_KEYRING_TYPE;
      mockAccount(DELEGATION_CODE_MOCK, LEAN_SPHINCS_AUTHENTICATOR);

      const account = await getFrameAccount({
        messenger,
        transactionMeta: createTransaction(),
      });

      expect(
        account?.getSignatures({
          publicKey: '0x1234',
          signature: VERIFY_FRAME_SIGNATURE_MOCK,
        })[0].signature,
      ).toBe(`${LEAN_SPHINCS_AUTHENTICATOR}1234abcd`);
      expect(messenger.call).toHaveBeenCalledWith(
        'KeyringController:getFramePublicKey',
        { from: FROM_MOCK, keyringType: LEAN_SPHINCS_KEYRING_TYPE },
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
