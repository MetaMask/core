import type { Hex } from '@metamask/byte-utils';
import { cloneDeep } from 'lodash-es';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { simulateTransactions } from '../api/simulation-api.js';
import type {
  GasFeeToken,
  TransactionControllerMessenger,
  TransactionMeta,
} from '../index.js';
import { isNativeBalanceSufficientForGas } from './balance.js';
import { doesChainSupportEIP7702 } from './eip7702.js';
import { getEIP7702UpgradeContractAddress } from './feature-flags.js';
import type { GetGasFeeTokensRequest } from './gas-fee-tokens.js';
import {
  checkGasFeeTokenBeforePublish,
  getGasFeeTokens,
} from './gas-fee-tokens.js';

vi.mock('../api/simulation-api');
vi.mock('./eip7702');
vi.mock('./feature-flags');
vi.mock('./balance');

const CHAIN_ID_MOCK = '0x1';
const TOKEN_ADDRESS_1_MOCK =
  '0x1234567890abcdef1234567890abcdef12345678' as Hex;
const TOKEN_ADDRESS_2_MOCK = '0xabcdef1234567890abcdef1234567890abcdef12';
const UPGRADE_CONTRACT_ADDRESS_MOCK =
  '0xabcdefabcdefabcdefabcdefabcdefabcdefabcdef';

const TRANSACTION_META_MOCK = {
  txParams: {
    from: '0xabcdefabcdefabcdefabcdefabcdefabcdefabcdef',
    to: '0x1234567890abcdef1234567890abcdef1234567a',
    value: '0x1000000000000000000',
    data: '0x',
  },
} as TransactionMeta;

const MESSENGER_MOCK = {} as TransactionControllerMessenger;

const REQUEST_MOCK: GetGasFeeTokensRequest = {
  chainId: CHAIN_ID_MOCK,
  isEIP7702GasFeeTokensEnabled: vi.fn().mockResolvedValue(true),
  messenger: MESSENGER_MOCK,
  publicKeyEIP7702: '0x123',
  transactionMeta: TRANSACTION_META_MOCK,
};

describe('Gas Fee Tokens Utils', () => {
  const simulateTransactionsMock = vi.mocked(simulateTransactions);
  const doesChainSupportEIP7702Mock = vi.mocked(doesChainSupportEIP7702);

  const isNativeBalanceSufficientForGasMock = vi.mocked(
    isNativeBalanceSufficientForGas,
  );

  const getEIP7702UpgradeContractAddressMock = vi.mocked(
    getEIP7702UpgradeContractAddress,
  );

  beforeEach(() => {
    vi.resetAllMocks();

    getEIP7702UpgradeContractAddressMock.mockReturnValue(
      UPGRADE_CONTRACT_ADDRESS_MOCK,
    );

    isNativeBalanceSufficientForGasMock.mockResolvedValue(false);
  });

  describe('getGasFeeTokens', () => {
    it('returns tokens using simulation API', async () => {
      simulateTransactionsMock.mockResolvedValueOnce({
        transactions: [
          {
            fees: [
              {
                gas: '0x1',
                maxFeePerGas: '0x2',
                maxPriorityFeePerGas: '0x3',
                tokenFees: [
                  {
                    token: {
                      address: TOKEN_ADDRESS_1_MOCK,
                      decimals: 3,
                      symbol: 'TEST1',
                    },
                    balanceNeededToken: '0x4',
                    currentBalanceToken: '0x5',
                    feeRecipient: '0x6',
                    rateWei: '0x7',
                    transferEstimate: '0x7a',
                    serviceFee: '0x7b',
                  },
                  {
                    token: {
                      address: TOKEN_ADDRESS_2_MOCK,
                      decimals: 4,
                      symbol: 'TEST2',
                    },
                    balanceNeededToken: '0x8',
                    currentBalanceToken: '0x9',
                    feeRecipient: '0xa',
                    rateWei: '0xb',
                    transferEstimate: '0xba',
                    serviceFee: '0xbb',
                  },
                ],
              },
            ],
            return: '0x',
          },
        ],
        sponsorship: {
          isSponsored: true,
          error: null,
        },
      });

      const result = await getGasFeeTokens(REQUEST_MOCK);

      expect(result).toStrictEqual({
        gasFeeTokens: [
          {
            amount: '0x4',
            balance: '0x5',
            decimals: 3,
            fee: '0x7b',
            gas: '0x1',
            gasTransfer: '0x7a',
            maxFeePerGas: '0x2',
            maxPriorityFeePerGas: '0x3',
            rateWei: '0x7',
            recipient: '0x6',
            symbol: 'TEST1',
            tokenAddress: TOKEN_ADDRESS_1_MOCK,
          },
          {
            amount: '0x8',
            balance: '0x9',
            decimals: 4,
            fee: '0xbb',
            gas: '0x1',
            gasTransfer: '0xba',
            maxFeePerGas: '0x2',
            maxPriorityFeePerGas: '0x3',
            rateWei: '0xb',
            recipient: '0xa',
            symbol: 'TEST2',
            tokenAddress: TOKEN_ADDRESS_2_MOCK,
          },
        ],
        isGasFeeSponsored: true,
      });
    });

    it('uses first fee level from simulation response', async () => {
      simulateTransactionsMock.mockResolvedValueOnce({
        transactions: [
          {
            fees: [
              {
                gas: '0x1',
                maxFeePerGas: '0x2',
                maxPriorityFeePerGas: '0x3',
                tokenFees: [
                  {
                    token: {
                      address: TOKEN_ADDRESS_1_MOCK,
                      decimals: 3,
                      symbol: 'TEST1',
                    },
                    balanceNeededToken: '0x4',
                    currentBalanceToken: '0x5',
                    feeRecipient: '0x6',
                    rateWei: '0x7',
                    transferEstimate: '0x7a',
                    serviceFee: '0x7b',
                  },
                ],
              },
              {
                gas: '0x8',
                maxFeePerGas: '0x9',
                maxPriorityFeePerGas: '0xa',
                tokenFees: [
                  {
                    token: {
                      address: TOKEN_ADDRESS_2_MOCK,
                      decimals: 4,
                      symbol: 'TEST2',
                    },
                    balanceNeededToken: '0xb',
                    currentBalanceToken: '0xc',
                    feeRecipient: '0xd',
                    rateWei: '0xe',
                    transferEstimate: '0xee',
                    serviceFee: '0xef',
                  },
                ],
              },
            ],
            return: '0x',
          },
        ],
        sponsorship: {
          isSponsored: true,
          error: null,
        },
      });

      const result = await getGasFeeTokens(REQUEST_MOCK);

      expect(result).toStrictEqual({
        gasFeeTokens: [
          {
            amount: '0x4',
            balance: '0x5',
            decimals: 3,
            fee: '0x7b',
            gas: '0x1',
            gasTransfer: '0x7a',
            maxFeePerGas: '0x2',
            maxPriorityFeePerGas: '0x3',
            rateWei: '0x7',
            recipient: '0x6',
            symbol: 'TEST1',
            tokenAddress: TOKEN_ADDRESS_1_MOCK,
          },
        ],
        isGasFeeSponsored: true,
      });
    });

    it('returns sponsor if gas fee is sponsored', async () => {
      simulateTransactionsMock.mockResolvedValueOnce({
        transactions: [
          {
            fees: [
              {
                gas: '0x1',
                maxFeePerGas: '0x2',
                maxPriorityFeePerGas: '0x3',
                tokenFees: [
                  {
                    token: {
                      address: TOKEN_ADDRESS_1_MOCK,
                      decimals: 3,
                      symbol: 'TEST1',
                    },
                    balanceNeededToken: '0x4',
                    currentBalanceToken: '0x5',
                    feeRecipient: '0x6',
                    rateWei: '0x7',
                    transferEstimate: '0x7a',
                  },
                ],
              },
            ],
            return: '0x',
          },
        ],
        sponsorship: {
          isSponsored: true,
          error: '',
          sponsor: 'Uniswap',
        },
      });

      const result = await getGasFeeTokens(REQUEST_MOCK);

      expect(result.gasFeeTokens[0].sponsor).toBe('Uniswap');
      expect(result.gasFeeSponsor).toBe('Uniswap');
      expect(result.isGasFeeSponsored).toBe(true);
    });

    it('returns sponsor if gas fee is sponsored without token fees', async () => {
      simulateTransactionsMock.mockResolvedValueOnce({
        transactions: [
          {
            fees: [
              {
                gas: '0x1',
                maxFeePerGas: '0x2',
                maxPriorityFeePerGas: '0x3',
                tokenFees: [],
              },
            ],
            return: '0x',
          },
        ],
        sponsorship: {
          isSponsored: true,
          error: '',
          sponsor: 'Uniswap',
        },
      });

      const result = await getGasFeeTokens(REQUEST_MOCK);

      expect(result).toStrictEqual({
        gasFeeTokens: [],
        gasFeeSponsor: 'Uniswap',
        isGasFeeSponsored: true,
      });
    });

    it('does not return sponsor if gas fee is not sponsored', async () => {
      simulateTransactionsMock.mockResolvedValueOnce({
        transactions: [
          {
            fees: [
              {
                gas: '0x1',
                maxFeePerGas: '0x2',
                maxPriorityFeePerGas: '0x3',
                tokenFees: [
                  {
                    token: {
                      address: TOKEN_ADDRESS_1_MOCK,
                      decimals: 3,
                      symbol: 'TEST1',
                    },
                    balanceNeededToken: '0x4',
                    currentBalanceToken: '0x5',
                    feeRecipient: '0x6',
                    rateWei: '0x7',
                    transferEstimate: '0x7a',
                  },
                ],
              },
            ],
            return: '0x',
          },
        ],
        sponsorship: {
          isSponsored: false,
          error: '',
          sponsor: 'Uniswap',
        },
      });

      const result = await getGasFeeTokens(REQUEST_MOCK);

      expect(result.gasFeeTokens[0]).not.toHaveProperty('sponsor');
      expect(result).not.toHaveProperty('gasFeeSponsor');
    });

    it('treats gas fee as not sponsored when sponsorship error is non-empty', async () => {
      simulateTransactionsMock.mockResolvedValueOnce({
        transactions: [
          {
            fees: [
              {
                gas: '0x1',
                maxFeePerGas: '0x2',
                maxPriorityFeePerGas: '0x3',
                tokenFees: [
                  {
                    token: {
                      address: TOKEN_ADDRESS_1_MOCK,
                      decimals: 3,
                      symbol: 'TEST1',
                    },
                    balanceNeededToken: '0x4',
                    currentBalanceToken: '0x5',
                    feeRecipient: '0x6',
                    rateWei: '0x7',
                    transferEstimate: '0x7a',
                  },
                ],
              },
            ],
            return: '0x',
          },
        ],
        sponsorship: {
          isSponsored: true,
          error: 'Sponsorship limit exceeded',
          sponsor: 'Uniswap',
        },
      });

      const result = await getGasFeeTokens(REQUEST_MOCK);

      expect(result.isGasFeeSponsored).toBe(false);
      expect(result.gasFeeSponsor).toBeUndefined();
      expect(result.gasFeeTokens).toHaveLength(1);
      expect(result.gasFeeTokens[0]).not.toHaveProperty('sponsor');
    });

    it('treats gas fee as not sponsored when isSponsored is false and sponsorship error is non-empty', async () => {
      simulateTransactionsMock.mockResolvedValueOnce({
        transactions: [
          {
            fees: [
              {
                gas: '0x1',
                maxFeePerGas: '0x2',
                maxPriorityFeePerGas: '0x3',
                tokenFees: [
                  {
                    token: {
                      address: TOKEN_ADDRESS_1_MOCK,
                      decimals: 3,
                      symbol: 'TEST1',
                    },
                    balanceNeededToken: '0x4',
                    currentBalanceToken: '0x5',
                    feeRecipient: '0x6',
                    rateWei: '0x7',
                    transferEstimate: '0x7a',
                  },
                ],
              },
            ],
            return: '0x',
          },
        ],
        sponsorship: {
          isSponsored: false,
          error: 'Transaction not eligible',
          sponsor: 'Uniswap',
        },
      });

      const result = await getGasFeeTokens(REQUEST_MOCK);

      expect(result.isGasFeeSponsored).toBe(false);
      expect(result.gasFeeSponsor).toBeUndefined();
      expect(result.gasFeeTokens).toHaveLength(1);
      expect(result.gasFeeTokens[0]).not.toHaveProperty('sponsor');
    });

    it('treats gas fee as sponsored when sponsorship error is whitespace only', async () => {
      simulateTransactionsMock.mockResolvedValueOnce({
        transactions: [
          {
            fees: [
              {
                gas: '0x1',
                maxFeePerGas: '0x2',
                maxPriorityFeePerGas: '0x3',
                tokenFees: [],
              },
            ],
            return: '0x',
          },
        ],
        sponsorship: {
          isSponsored: true,
          error: '   ',
          sponsor: 'Uniswap',
        },
      });

      const result = await getGasFeeTokens(REQUEST_MOCK);

      expect(result).toStrictEqual({
        gasFeeSponsor: 'Uniswap',
        gasFeeTokens: [],
        isGasFeeSponsored: true,
      });
    });

    it('returns empty if error', async () => {
      simulateTransactionsMock.mockImplementationOnce(() => {
        throw new Error('Simulation error');
      });

      const result = await getGasFeeTokens(REQUEST_MOCK);

      expect(result).toStrictEqual({
        gasFeeTokens: [],
        isGasFeeSponsored: false,
      });
    });

    it('with 7702 if isEIP7702GasFeeTokensEnabled and chain supports EIP-7702', async () => {
      vi.mocked(REQUEST_MOCK.isEIP7702GasFeeTokensEnabled).mockResolvedValue(
        true,
      );

      doesChainSupportEIP7702Mock.mockReturnValueOnce(true);

      simulateTransactionsMock.mockResolvedValueOnce({
        transactions: [],
        sponsorship: {
          isSponsored: false,
          error: null,
        },
      });

      await getGasFeeTokens(REQUEST_MOCK);

      expect(simulateTransactionsMock).toHaveBeenCalledWith(
        MESSENGER_MOCK,
        CHAIN_ID_MOCK,
        expect.anything(),
        { getSimulationConfig: undefined },
      );
      expect(
        simulateTransactionsMock.mock.calls[0][2].suggestFees,
      ).toMatchObject({
        with7702: true,
        withExactExecutionBatchEnforcer: true,
        withRedeemerEnforcer: true,
      });
    });

    it('without 7702 if isEIP7702GasFeeTokensEnabled but chain does not support EIP-7702', async () => {
      vi.mocked(REQUEST_MOCK.isEIP7702GasFeeTokensEnabled).mockResolvedValue(
        true,
      );

      doesChainSupportEIP7702Mock.mockReturnValueOnce(false);

      simulateTransactionsMock.mockResolvedValueOnce({
        transactions: [],
        sponsorship: {
          isSponsored: false,
          error: null,
        },
      });

      await getGasFeeTokens(REQUEST_MOCK);

      expect(simulateTransactionsMock).toHaveBeenCalledWith(
        MESSENGER_MOCK,
        CHAIN_ID_MOCK,
        expect.anything(),
        { getSimulationConfig: undefined },
      );
      expect(
        simulateTransactionsMock.mock.calls[0][2].suggestFees,
      ).toMatchObject({
        with7702: false,
        withExactExecutionBatchEnforcer: false,
        withRedeemerEnforcer: false,
      });
    });

    it('with authorizationList if isEIP7702GasFeeTokensEnabled and chain supports EIP-7702 and no delegation address', async () => {
      vi.mocked(REQUEST_MOCK.isEIP7702GasFeeTokensEnabled).mockResolvedValue(
        true,
      );

      doesChainSupportEIP7702Mock.mockReturnValueOnce(true);

      simulateTransactionsMock.mockResolvedValueOnce({
        transactions: [],
        sponsorship: {
          isSponsored: false,
          error: null,
        },
      });

      await getGasFeeTokens(REQUEST_MOCK);

      expect(simulateTransactionsMock).toHaveBeenCalledWith(
        MESSENGER_MOCK,
        CHAIN_ID_MOCK,
        expect.objectContaining({
          transactions: [
            expect.objectContaining({
              authorizationList: [
                {
                  address: UPGRADE_CONTRACT_ADDRESS_MOCK,
                  from: REQUEST_MOCK.transactionMeta.txParams.from,
                },
              ],
            }),
          ],
        }),
        { getSimulationConfig: undefined },
      );
    });

    it('with authorizationList if in transaction params', async () => {
      vi.mocked(REQUEST_MOCK.isEIP7702GasFeeTokensEnabled).mockResolvedValue(
        false,
      );

      simulateTransactionsMock.mockResolvedValueOnce({
        transactions: [],
        sponsorship: {
          isSponsored: false,
          error: null,
        },
      });

      const request = cloneDeep(REQUEST_MOCK);

      request.transactionMeta.txParams.authorizationList = [
        {
          address: TOKEN_ADDRESS_2_MOCK,
        },
      ];

      await getGasFeeTokens(request);

      expect(simulateTransactionsMock).toHaveBeenCalledWith(
        MESSENGER_MOCK,
        CHAIN_ID_MOCK,
        expect.objectContaining({
          transactions: [
            expect.objectContaining({
              authorizationList: [
                {
                  address: TOKEN_ADDRESS_2_MOCK,
                  from: REQUEST_MOCK.transactionMeta.txParams.from,
                },
              ],
            }),
          ],
        }),
        { getSimulationConfig: undefined },
      );
    });

    it('forwards the messenger to simulateTransactions', async () => {
      await getGasFeeTokens(REQUEST_MOCK);

      expect(simulateTransactionsMock).toHaveBeenCalledTimes(1);
      expect(simulateTransactionsMock).toHaveBeenCalledWith(
        MESSENGER_MOCK,
        expect.any(String),
        expect.any(Object),
        { getSimulationConfig: undefined },
      );
    });
  });

  describe('checkGasFeeTokenBeforePublish', () => {
    let request: Parameters<typeof checkGasFeeTokenBeforePublish>[0];

    beforeEach(() => {
      request = {
        messenger: {} as TransactionControllerMessenger,
        networkClientId: 'testNetworkClientId',
        fetchGasFeeTokens: vi.fn(),
        transaction: cloneDeep(TRANSACTION_META_MOCK),
        updateTransaction: vi.fn(),
      };
    });

    it('throws if gas fee token not found in gas fee tokens', async () => {
      request.transaction.isGasFeeTokenIgnoredIfBalance = true;
      request.transaction.selectedGasFeeToken = TOKEN_ADDRESS_1_MOCK;
      request.transaction.gasFeeTokens = [];
      request.transaction.isExternalSign = true;

      vi.mocked(request.fetchGasFeeTokens).mockResolvedValueOnce([]);

      await expect(checkGasFeeTokenBeforePublish(request)).rejects.toThrow(
        'Gas fee token not found and insufficient native balance',
      );

      vi.mocked(request.updateTransaction).mock.calls[0][1](
        request.transaction,
      );

      expect(request.transaction.isExternalSign).toBe(false);
      expect(request.transaction.gasFeeTokens).toStrictEqual([]);
    });

    it('updates gas fee tokens', async () => {
      request.transaction.isGasFeeTokenIgnoredIfBalance = true;
      request.transaction.selectedGasFeeToken = TOKEN_ADDRESS_1_MOCK;
      request.transaction.gasFeeTokens = undefined;

      vi.mocked(request.fetchGasFeeTokens).mockResolvedValueOnce([
        {
          tokenAddress: TOKEN_ADDRESS_1_MOCK,
        } as GasFeeToken,
      ]);

      await checkGasFeeTokenBeforePublish(request);

      expect(request.fetchGasFeeTokens).toHaveBeenCalledTimes(1);
      expect(request.fetchGasFeeTokens).toHaveBeenCalledWith(
        expect.objectContaining({
          isExternalSign: true,
        }),
      );
    });

    it('sets external sign to true if gas fee token found', async () => {
      request.transaction.isGasFeeTokenIgnoredIfBalance = true;
      request.transaction.selectedGasFeeToken = TOKEN_ADDRESS_1_MOCK;
      request.transaction.gasFeeTokens = [];
      request.transaction.isExternalSign = false;

      vi.mocked(request.fetchGasFeeTokens).mockResolvedValueOnce([
        {
          tokenAddress: TOKEN_ADDRESS_1_MOCK,
        } as GasFeeToken,
      ]);

      await checkGasFeeTokenBeforePublish(request);

      vi.mocked(request.updateTransaction).mock.calls[0][1](
        request.transaction,
      );

      expect(request.transaction.isExternalSign).toBe(true);
    });

    it('removes nonce if gas fee token found', async () => {
      request.transaction.isGasFeeTokenIgnoredIfBalance = true;
      request.transaction.selectedGasFeeToken = TOKEN_ADDRESS_1_MOCK;
      request.transaction.gasFeeTokens = [];
      request.transaction.txParams.nonce = '0x1';

      vi.mocked(request.fetchGasFeeTokens).mockResolvedValueOnce([
        {
          tokenAddress: TOKEN_ADDRESS_1_MOCK,
        } as GasFeeToken,
      ]);

      await checkGasFeeTokenBeforePublish(request);

      vi.mocked(request.updateTransaction).mock.calls[0][1](
        request.transaction,
      );

      expect(request.transaction.txParams.nonce).toBeUndefined();
    });

    it('sets external sign when native token is excluded for fees', async () => {
      request.transaction.excludeNativeTokenForFee = true;
      request.transaction.isGasFeeTokenIgnoredIfBalance = false;
      request.transaction.selectedGasFeeToken = TOKEN_ADDRESS_1_MOCK;
      request.transaction.gasFeeTokens = [];
      request.transaction.isExternalSign = false;
      request.transaction.txParams.nonce = '0x1';

      vi.mocked(request.fetchGasFeeTokens).mockResolvedValueOnce([
        {
          tokenAddress: TOKEN_ADDRESS_1_MOCK,
        } as GasFeeToken,
      ]);

      await checkGasFeeTokenBeforePublish(request);

      vi.mocked(request.updateTransaction).mock.calls[0][1](
        request.transaction,
      );

      expect(isNativeBalanceSufficientForGasMock).not.toHaveBeenCalled();
      expect(request.fetchGasFeeTokens).toHaveBeenCalledWith(
        expect.objectContaining({
          isExternalSign: true,
        }),
      );
      expect(request.transaction.isExternalSign).toBe(true);
      expect(request.transaction.txParams.nonce).toBeUndefined();
    });

    it('removes selected gas fee token if native balance sufficient', async () => {
      request.transaction.isGasFeeTokenIgnoredIfBalance = true;
      request.transaction.selectedGasFeeToken = TOKEN_ADDRESS_1_MOCK;
      request.transaction.isExternalSign = true;

      isNativeBalanceSufficientForGasMock.mockResolvedValueOnce(true);

      await checkGasFeeTokenBeforePublish(request);

      vi.mocked(request.updateTransaction).mock.calls[0][1](
        request.transaction,
      );

      expect(request.transaction.selectedGasFeeToken).toBeUndefined();
      expect(request.transaction.isExternalSign).toBe(false);
    });

    it('does nothing if no selected gas fee token', async () => {
      await checkGasFeeTokenBeforePublish(request);

      expect(request.updateTransaction).not.toHaveBeenCalled();
    });

    it('does nothing if not ignoring gas fee token and native token is allowed for fees', async () => {
      request.transaction.selectedGasFeeToken = TOKEN_ADDRESS_1_MOCK;
      request.transaction.isGasFeeTokenIgnoredIfBalance = false;

      await checkGasFeeTokenBeforePublish(request);

      expect(request.updateTransaction).not.toHaveBeenCalled();
    });
  });
});
