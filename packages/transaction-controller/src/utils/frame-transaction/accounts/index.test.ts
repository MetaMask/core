import type { Hex } from '@metamask/utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { TransactionControllerMessenger } from '../../../TransactionController.js';
import type { TransactionMeta } from '../../../types.js';
import { rpcRequest } from '../../provider.js';
import { FrameFlags, FrameMode } from '../constants.js';
import {
  PQ_7702_ACCOUNT,
  getFrameAccount,
  getPQ7702Key,
  getPQ7702KeyRegistrationHash,
  getPQ7702RegisterKeyData,
  getPQ7702RegisterKeyKeyringType,
  isPQ7702DisableECDSAData,
  isPQ7702RegisterKeyData,
} from './index.js';

vi.mock('../../provider.js');

const FROM_MOCK = '0x1234567890123456789012345678901234567890';
const DELEGATOR_MOCK = '0xCC3FB3758e089da2cE58080A427981bd4fF8d2c7';
const DELEGATOR_CODE_MOCK: Hex = `0x${'5f'.repeat(100)}`;
const DELEGATION_CODE_MOCK = `0xef0100${DELEGATOR_MOCK.slice(2)}` as Hex;
const KEY_HASH_0X12_MOCK =
  '0x5fa2358263196dbbf23d1ca7a509451f7a2f64c15837bfbb81298b1e3e24e4fa';
const KEY_HASH_MOCK = `0x${'11'.repeat(32)}`;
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
 * Encode a `pqKey()` result.
 *
 * @param algorithm - Algorithm ID.
 * @param keyHash - Key hash.
 * @returns ABI-encoded result.
 */
function encodeKey(algorithm: number, keyHash: string = KEY_HASH_MOCK): Hex {
  return `0x${algorithm.toString(16).padStart(64, '0')}${keyHash.slice(2)}`;
}

describe('Frame accounts', () => {
  const rpcRequestMock = vi.mocked(rpcRequest);
  let keyrings: KeyringMock[];

  const messenger = {
    call: vi.fn(() => ({ keyrings })),
  } as unknown as TransactionControllerMessenger;

  /**
   * Mock the sender's code and registered key.
   *
   * @param code - Code.
   * @param key - `pqKey()` result.
   */
  function mockAccount(code: Hex, key: Hex = encodeKey(1)): void {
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

      expect(
        await getFrameAccount({
          messenger,
          transactionMeta: createTransaction(),
        }),
      ).toBe(PQ_7702_ACCOUNT);
    });

    it('returns the PQ EIP-7702 account if it adopted the DeleGator code', async () => {
      keyrings[1].type = LEAN_SPHINCS_KEYRING_TYPE;
      mockAccount(DELEGATOR_CODE_MOCK, encodeKey(2));

      expect(
        await getFrameAccount({
          messenger,
          transactionMeta: createTransaction(),
        }),
      ).toBe(PQ_7702_ACCOUNT);
    });

    it('throws if the registered key is not linked', async () => {
      keyrings[1].frameAccounts = [];
      mockAccount(DELEGATION_CODE_MOCK);

      await expect(
        getFrameAccount({ messenger, transactionMeta: createTransaction() }),
      ).rejects.toThrow(
        `Account ${FROM_MOCK} has a post-quantum key but is not linked to a keyring`,
      );
    });

    it('throws if the registered key uses another algorithm', async () => {
      mockAccount(DELEGATION_CODE_MOCK, encodeKey(2));

      await expect(
        getFrameAccount({ messenger, transactionMeta: createTransaction() }),
      ).rejects.toThrow(
        `Account ${FROM_MOCK} is linked to a ML-DSA-44 Keyring but its registered key requires leanSPHINCS Keyring`,
      );
    });

    it('returns undefined if delegated without a registered key', async () => {
      mockAccount(DELEGATION_CODE_MOCK, encodeKey(0, `0x${'00'.repeat(32)}`));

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

  describe('PQ EIP-7702 account', () => {
    it('validates with a VERIFY frame calling validateFrame on the sender', () => {
      expect(
        PQ_7702_ACCOUNT.getValidationFrames({
          isDeployed: true,
          publicKey: '0x1234',
        }),
      ).toStrictEqual([
        {
          data: '0x634b01e8',
          executionGas: 60_000,
          flags: FrameFlags.ApproveExecutionAndPayment,
          mode: FrameMode.Verify,
          stateGas: 0,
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
      expect(getPQ7702RegisterKeyKeyringType(data)).toBe(
        ML_DSA_44_KEYRING_TYPE,
      );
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
});
