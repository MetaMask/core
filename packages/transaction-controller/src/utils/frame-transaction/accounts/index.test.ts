import type { Hex } from '@metamask/utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { TransactionControllerMessenger } from '../../../TransactionController.js';
import type { TransactionMeta } from '../../../types.js';
import { rpcRequest } from '../../provider.js';
import { FrameFlags, FrameMode } from '../constants.js';
import {
  getFrameAccount,
  getPQ7702RegisterKeyData,
  isPQ7702DisableECDSAData,
  isPQ7702RegisterKeyData,
} from './index.js';
import { PQ_7702_ACCOUNT } from './pq-7702-account/pq-7702-account.js';
import { PQ_ACCOUNT } from './pq-account/pq-account.js';

vi.mock('../../provider.js');

const FROM_MOCK = '0x1234567890123456789012345678901234567890';
const DELEGATOR_MOCK = '0xB1F6b2e6B6E28bFcE0B670F284b4D3D9056FD2c7';
const LEGACY_DELEGATOR_MOCK = '0x03315D269B530Facbbfc43dB07dd673E2EB2892A';
const DELEGATION_CODE_MOCK = `0xef0100${DELEGATOR_MOCK.slice(2)}` as Hex;
const KEY_HASH_MOCK = `0x${'11'.repeat(32)}`;
const ZERO_HASH_MOCK = `0x${'00'.repeat(32)}`;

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

describe('Frame accounts', () => {
  const rpcRequestMock = vi.mocked(rpcRequest);
  let keyringType: string;

  const messenger = {
    call: vi.fn(() => ({
      keyrings: [{ accounts: [FROM_MOCK], type: keyringType }],
    })),
  } as unknown as TransactionControllerMessenger;

  /**
   * Mock the sender's code and registered key hash.
   *
   * @param code - Code.
   * @param keyHash - Registered key hash.
   */
  function mockAccount(code: Hex, keyHash: Hex = KEY_HASH_MOCK): void {
    rpcRequestMock.mockImplementation(async ({ method }) =>
      method === 'eth_getCode' ? code : keyHash,
    );
  }

  beforeEach(() => {
    keyringType = 'HD Key Tree';
    rpcRequestMock.mockReset();
  });

  describe('getFrameAccount', () => {
    it('returns the PQ account for PQ keyring accounts', async () => {
      keyringType = 'PQ Keyring';

      expect(
        await getFrameAccount({
          messenger,
          transactionMeta: createTransaction(),
        }),
      ).toBe(PQ_ACCOUNT);
    });

    it('returns the PQ EIP-7702 account if delegated with a registered key', async () => {
      mockAccount(DELEGATION_CODE_MOCK);

      expect(
        await getFrameAccount({
          messenger,
          transactionMeta: createTransaction(),
        }),
      ).toBe(PQ_7702_ACCOUNT);
    });

    it('returns the PQ EIP-7702 account if delegated to an older delegator', async () => {
      mockAccount(`0xef0100${LEGACY_DELEGATOR_MOCK.slice(2)}`);

      expect(
        await getFrameAccount({
          messenger,
          transactionMeta: createTransaction(),
        }),
      ).toBe(PQ_7702_ACCOUNT);
    });

    it('returns the PQ EIP-7702 account if ECDSA authority is disabled', async () => {
      mockAccount(`0xef0101${DELEGATOR_MOCK.slice(2)}`);

      expect(
        await getFrameAccount({
          messenger,
          transactionMeta: createTransaction(),
        }),
      ).toBe(PQ_7702_ACCOUNT);
    });

    it('returns undefined if delegated without a registered key', async () => {
      mockAccount(DELEGATION_CODE_MOCK, ZERO_HASH_MOCK);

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
      const data = getPQ7702RegisterKeyData('0x1234');

      expect(data).toBe(
        '0x6f2ac11c56570de287d73cd1cb6092bb8fdee6173974955fdef345ae579ee9f475ea7432',
      );
      expect(isPQ7702RegisterKeyData(data)).toBe(true);
      expect(isPQ7702RegisterKeyData('0x12345678')).toBe(false);
      expect(isPQ7702RegisterKeyData(undefined)).toBe(false);
      expect(isPQ7702DisableECDSAData(data)).toBe(false);
    });

    it('encodes the key registration call data disabling ECDSA', () => {
      const data = getPQ7702RegisterKeyData('0x1234', { disableECDSA: true });

      expect(data).toBe(
        '0xb73c86c956570de287d73cd1cb6092bb8fdee6173974955fdef345ae579ee9f475ea7432',
      );
      expect(isPQ7702RegisterKeyData(data)).toBe(true);
      expect(isPQ7702DisableECDSAData(data)).toBe(true);
    });
  });
});
