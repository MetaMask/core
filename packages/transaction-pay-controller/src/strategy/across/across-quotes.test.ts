import { Interface } from '@ethersproject/abi';
import type {
  AccountsControllerGetStateAction,
  AccountsControllerState,
} from '@metamask/accounts-controller';
import { successfulFetch } from '@metamask/controller-utils';
import type { KeyringControllerGetStateAction } from '@metamask/keyring-controller';
import {
  TransactionType,
  generateEIP7702BatchTransaction,
} from '@metamask/transaction-controller';
import type {
  GasFeeToken,
  TransactionControllerGetGasFeeTokensAction,
  TransactionMeta,
} from '@metamask/transaction-controller';
import type { Hex } from '@metamask/utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockedFunction } from 'vitest';

import { getDefaultRemoteFeatureFlagControllerState } from '../../../../remote-feature-flag-controller/src/remote-feature-flag-controller.js';
import { getMessengerMock } from '../../../tests/messenger-mock.js';
import { mockModuleExcept } from '../../../tests/mock-module-except.js';
import {
  buildStrategyRequest,
  STRATEGY_REQUEST_PAYMENT_TOKEN_MOCK,
  STRATEGY_REQUEST_REQUIRED_TOKEN_MOCK,
  STRATEGY_REQUEST_SOURCE_AMOUNT_MOCK,
} from '../../../tests/strategy-request.js';
import {
  ARBITRUM_USDC_ADDRESS,
  CHAIN_ID_ARBITRUM,
  CHAIN_ID_HYPERCORE,
  TransactionPayStrategy,
} from '../../constants.js';
import type {
  QuoteRequest,
  TransactionData,
  TransactionPaymentToken,
  TransactionPayRequiredToken,
  TransactionPaySourceAmount,
} from '../../types.js';
import { accountSupports7702 } from '../../utils/account.js';
import {
  getGasBuffer,
  getSlippage,
  isEIP7702Chain,
} from '../../utils/feature-flags.js';
import { calculateGasCost, calculateGasFeeTokenCost } from '../../utils/gas.js';
import * as quoteGasUtils from '../../utils/quote-gas.js';
import { getTokenBalance, getTokenFiatRate } from '../../utils/token.js';
import { getAcrossQuotes } from './across-quotes.js';
import { ACROSS_HYPERCORE_USDC_PERPS_ADDRESS } from './perps.js';
import * as acrossTransactions from './transactions.js';
import type { AcrossSwapApprovalResponse } from './types.js';

vi.mock(import('../../utils/account.js'), async (importOriginal) => ({
  ...(await importOriginal()),
  accountSupports7702: vi.fn(),
}));
vi.mock(import('../../utils/token.js'), async (importOriginal) =>
  mockModuleExcept(await importOriginal(), [
    'buildCaipAssetType',
    'getEvmAsset',
    'getEvmPaymentToken',
    'getEvmQuoteSource',
    'getPostQuoteDestinationToken',
    'isNonEvmPaymentToken',
  ]),
);
vi.mock(import('../../utils/gas.js'), async (importOriginal) => ({
  ...(await importOriginal()),
  calculateGasCost: vi.fn(),
  calculateGasFeeTokenCost: vi.fn(),
}));
vi.mock(import('../../utils/feature-flags.js'), async (importOriginal) => ({
  ...(await importOriginal()),
  getGasBuffer: vi.fn(),
  isEIP7702Chain: vi.fn(),
  getSlippage: vi.fn(),
}));

vi.mock(import('@metamask/controller-utils'), async (importOriginal) => ({
  ...(await importOriginal()),
  successfulFetch: vi.fn(),
}));

const FROM_MOCK = '0x1234567890123456789012345678901234567891' as Hex;

const TRANSACTION_META_MOCK = {
  txParams: {
    from: FROM_MOCK,
  },
} as TransactionMeta;
const PREDICT_WITHDRAW_TRANSACTION_MOCK = {
  txParams: {
    from: FROM_MOCK,
  },
  nestedTransactions: [{ type: TransactionType.predictWithdraw }],
} as TransactionMeta;

const SOURCE_CHAIN_ID_MOCK = '0x1' as Hex;
const SOURCE_TOKEN_ADDRESS_MOCK = '0xabc' as Hex;

const QUOTE_REQUEST_MOCK: QuoteRequest = {
  from: FROM_MOCK,
  sourceAccountId: `eip155:1:${FROM_MOCK}`,
  sourceAssetId: 'eip155:1/erc20:0xabc',
  sourceBalanceRaw: '10000000000000000000',
  sourceTokenAmount: '1000000000000000000',
  targetAmountMinimum: '123',
  targetChainId: '0x2',
  targetTokenAddress: '0xdef',
};

const PAYMENT_TOKEN_MOCK: TransactionPaymentToken = {
  ...STRATEGY_REQUEST_PAYMENT_TOKEN_MOCK,
  assetId: 'eip155:1/erc20:0xabc',
  balanceRaw: '10000000000000000000',
};

const REQUIRED_TOKEN_MOCK: TransactionPayRequiredToken = {
  ...STRATEGY_REQUEST_REQUIRED_TOKEN_MOCK,
  address: '0xdef',
  amountRaw: '123',
  chainId: '0x2',
};

const SOURCE_AMOUNT_MOCK: TransactionPaySourceAmount = {
  ...STRATEGY_REQUEST_SOURCE_AMOUNT_MOCK,
  sourceAmountRaw: '1000000000000000000',
  targetTokenAddress: REQUIRED_TOKEN_MOCK.address,
};

const TRANSACTION_DATA_MOCK: Partial<TransactionData> = {
  paymentToken: PAYMENT_TOKEN_MOCK,
  sourceAmounts: [SOURCE_AMOUNT_MOCK],
  tokens: [REQUIRED_TOKEN_MOCK],
};

const DESTINATION_TOKEN_MOCK: TransactionPaymentToken = {
  ...STRATEGY_REQUEST_PAYMENT_TOKEN_MOCK,
  assetId: 'eip155:2/erc20:0xdef',
};

const POST_QUOTE_SOURCE_AMOUNT_MOCK: TransactionPaySourceAmount = {
  ...SOURCE_AMOUNT_MOCK,
  sourceBalanceRaw: '10000000000000000000',
  sourceChainId: SOURCE_CHAIN_ID_MOCK,
  sourceTokenAddress: SOURCE_TOKEN_ADDRESS_MOCK,
};

const POST_QUOTE_TRANSACTION_DATA_MOCK: Partial<TransactionData> = {
  isPostQuote: true,
  paymentToken: DESTINATION_TOKEN_MOCK,
  sourceAmounts: [POST_QUOTE_SOURCE_AMOUNT_MOCK],
  tokens: [],
};

const QUOTE_MOCK: AcrossSwapApprovalResponse = {
  approvalTxns: [],
  expectedFillTime: 300,
  expectedOutputAmount: '200',
  fees: {
    total: { amountUsd: '1.23' },
    originGas: { amountUsd: '0.45' },
    destinationGas: { amountUsd: '0.67' },
  },
  inputAmount: '1000000000000000000',
  inputToken: {
    address: '0xabc',
    chainId: 1,
    decimals: 18,
    symbol: 'ETH',
  },
  minOutputAmount: '150',
  outputToken: {
    address: '0xdef',
    chainId: 2,
    decimals: 6,
    symbol: 'USDC',
  },
  swapTx: {
    chainId: 1,
    to: '0x000000000000000000000000000000000000a5a5',
    data: '0xdeadbeef',
    maxFeePerGas: '0x1',
    maxPriorityFeePerGas: '0x1',
  },
};

const TOKEN_TRANSFER_INTERFACE = new Interface([
  'function transfer(address to, uint256 amount)',
]);
const SAFE_FACTORY_INTERFACE = new Interface([
  'function createProxy(address paymentToken, uint256 payment, address payable paymentReceiver, (uint8 v, bytes32 r, bytes32 s) createSig)',
]);
const SAFE_INTERFACE = new Interface([
  'function execTransaction(address to, uint256 value, bytes data, uint8 operation, uint256 safeTxGas, uint256 baseGas, uint256 gasPrice, address gasToken, address refundReceiver, bytes signatures)',
]);

const TRANSFER_RECIPIENT = '0xabcdefabcdefabcdefabcdefabcdefabcdefabcd';
const HYPERLIQUID_BRIDGE_ADDRESS = '0x2df1c51e09aecf9cacb7bc98cb1742757f163df7';
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';
const FACTORY_ADDRESS = '0xfac7fac7fac7fac7fac7fac7fac7fac7fac7fac7' as Hex;
const SAFE_ADDRESS = '0x5afe5afe5afe5afe5afe5afe5afe5afe5afe5afe' as Hex;
const SAFE_TX_TARGET = '0xc0ffee254729296a45a3885639AC7E10F9d54979';
const SAFE_TX_DATA = '0x12345678';
const SAFE_SIGNATURE_BYTES = '0xabcdef';
const CREATE_PROXY_R = `0x${'11'.repeat(32)}`;
const CREATE_PROXY_S = `0x${'22'.repeat(32)}`;

function buildTransferData(
  recipient: string = TRANSFER_RECIPIENT,
  amount = 1,
): Hex {
  return TOKEN_TRANSFER_INTERFACE.encodeFunctionData('transfer', [
    recipient,
    amount,
  ]) as Hex;
}

function buildCreateProxyData(): Hex {
  return SAFE_FACTORY_INTERFACE.encodeFunctionData('createProxy', [
    ZERO_ADDRESS,
    '0',
    ZERO_ADDRESS,
    {
      r: CREATE_PROXY_R,
      s: CREATE_PROXY_S,
      v: 27,
    },
  ]) as Hex;
}

function buildExecTransactionData(): Hex {
  return SAFE_INTERFACE.encodeFunctionData('execTransaction', [
    SAFE_TX_TARGET,
    '0',
    SAFE_TX_DATA,
    0,
    0,
    0,
    0,
    ZERO_ADDRESS,
    ZERO_ADDRESS,
    SAFE_SIGNATURE_BYTES,
  ]) as Hex;
}

function getRequestBody(): { actions: unknown[] } {
  const [, options] = vi.mocked(successfulFetch).mock.calls[0];

  return JSON.parse((options?.body as string) ?? '{}') as {
    actions: unknown[];
  };
}

describe('Across Quotes', () => {
  const accountSupports7702Mock = vi.mocked(accountSupports7702);
  const successfulFetchMock = vi.mocked(successfulFetch);
  const getTokenFiatRateMock = vi.mocked(getTokenFiatRate);
  const getGasBufferMock = vi.mocked(getGasBuffer);
  const getSlippageMock = vi.mocked(getSlippage);
  const isEIP7702ChainMock = vi.mocked(isEIP7702Chain);
  const calculateGasCostMock = vi.mocked(calculateGasCost);
  const calculateGasFeeTokenCostMock = vi.mocked(calculateGasFeeTokenCost);
  const getTokenBalanceMock = vi.mocked(getTokenBalance);

  const {
    messenger,
    estimateGasMock,
    estimateGasBatchMock,
    findNetworkClientIdByChainIdMock,
    getAccountsControllerStateMock: accountsControllerStateMock,
    getGasFeeTokensMock,
    getKeyringControllerStateMock: keyringControllerStateMock,
    getRemoteFeatureFlagControllerStateMock,
  } = getMessengerMock();

  // The destructure above widens the mocks to `any`. Re-type the gas fee token
  // mock so new tests do not add `no-unsafe-call` violations to this file.
  const gasFeeTokensMock = getGasFeeTokensMock as MockedFunction<
    TransactionControllerGetGasFeeTokensAction['handler']
  >;
  const getAccountsControllerStateMock =
    accountsControllerStateMock as MockedFunction<
      AccountsControllerGetStateAction['handler']
    >;
  const getKeyringControllerStateMock =
    keyringControllerStateMock as MockedFunction<
      KeyringControllerGetStateAction['handler']
    >;

  const GAS_FEE_TOKEN_MOCK: GasFeeToken = {
    amount: '0x64',
    balance: '0x1000',
    decimals: 18,
    gas: '0x5208',
    maxFeePerGas: '0x1',
    maxPriorityFeePerGas: '0x1',
    rateWei: '0x1',
    recipient: FROM_MOCK,
    symbol: 'ETH',
    tokenAddress: SOURCE_TOKEN_ADDRESS_MOCK,
  };

  beforeEach(() => {
    vi.resetAllMocks();

    accountSupports7702Mock.mockReturnValue(true);

    getKeyringControllerStateMock.mockReturnValue({
      isUnlocked: true,
      keyrings: [],
    });

    getRemoteFeatureFlagControllerStateMock.mockReturnValue({
      ...getDefaultRemoteFeatureFlagControllerState(),
      remoteFeatureFlags: {
        confirmations_pay: {
          payStrategies: {
            across: {
              enabled: true,
              apiBase: 'https://test.across.to/api',
            },
          },
        },
      },
    });

    getTokenFiatRateMock.mockReturnValue({
      usdRate: '2.0',
      fiatRate: '4.0',
    });

    calculateGasCostMock.mockReturnValue({
      fiat: '4.56',
      human: '1.725',
      raw: '1725000000000000000',
      usd: '3.45',
    });

    calculateGasFeeTokenCostMock.mockReturnValue({
      fiat: '0.0004',
      human: '0.0001',
      raw: '100',
      usd: '0.0002',
    });

    getTokenBalanceMock.mockReturnValue('1725000000000000000');
    getGasBufferMock.mockReturnValue(1.0);
    getSlippageMock.mockReturnValue(0.005);
    isEIP7702ChainMock.mockReturnValue(false);

    findNetworkClientIdByChainIdMock.mockReturnValue('mainnet');
    estimateGasMock.mockResolvedValue({
      gas: '0x5208',
      simulationFails: undefined,
    });
  });

  describe('getAcrossQuotes', () => {
    it('fetches and normalizes quotes from Across', async () => {
      successfulFetchMock.mockResolvedValue({
        json: async () => QUOTE_MOCK,
      } as Response);

      const result = await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(result).toHaveLength(1);
      expect(result[0].strategy).toBe(TransactionPayStrategy.Across);
      expect(result[0].estimatedDuration).toBe(300);
      expect(result[0].fees.provider.usd).toBe('1.23');
    });

    it('returns the quote request derived from the strategy request', async () => {
      successfulFetchMock.mockResolvedValue({
        json: async () => QUOTE_MOCK,
      } as Response);

      const result = await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(result[0].request).toStrictEqual({
        ...QUOTE_REQUEST_MOCK,
        atomic: undefined,
        isMaxAmount: false,
        paymentOverride: undefined,
        refundTo: undefined,
      });
    });

    it('returns no quotes when there is no source amount', async () => {
      const request = buildStrategyRequest({
        messenger,
        transaction: TRANSACTION_META_MOCK,
        transactionData: TRANSACTION_DATA_MOCK,
      });

      const result = await getAcrossQuotes({
        ...request,
        transactionData: { ...request.transactionData, sourceAmounts: [] },
      });

      expect(result).toStrictEqual([]);
      expect(successfulFetchMock).not.toHaveBeenCalled();
    });

    it('checks 7702 support for the account sending the quote', async () => {
      successfulFetchMock.mockResolvedValue({
        json: async () => QUOTE_MOCK,
      } as Response);

      await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(accountSupports7702Mock).toHaveBeenCalledWith(
        messenger,
        QUOTE_REQUEST_MOCK.from,
      );
    });

    it('filters out requests with zero target amount', async () => {
      const result = await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: {
            ...TRANSACTION_DATA_MOCK,
            tokens: [{ ...REQUIRED_TOKEN_MOCK, amountRaw: '0' }],
          },
        }),
      );

      expect(result).toStrictEqual([]);
      expect(successfulFetchMock).not.toHaveBeenCalled();
    });

    it('throws wrapped error when quote fetching fails', async () => {
      successfulFetchMock.mockRejectedValue(new Error('Network error'));

      await expect(
        getAcrossQuotes(
          buildStrategyRequest({
            messenger,
            transaction: TRANSACTION_META_MOCK,
            transactionData: TRANSACTION_DATA_MOCK,
          }),
        ),
      ).rejects.toThrow(/Failed to fetch Across quotes/u);
    });

    it('uses exactInput trade type for max amount quotes', async () => {
      successfulFetchMock.mockResolvedValue({
        json: async () => QUOTE_MOCK,
      } as Response);

      const result = await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: { ...TRANSACTION_DATA_MOCK, isMaxAmount: true },
        }),
      );

      expect(result[0].isInputBased).toBe(true);

      const [url] = successfulFetchMock.mock.calls[0];
      const params = new URL(url as string).searchParams;

      expect(params.get('tradeType')).toBe('exactInput');
      expect(params.get('amount')).toBe(QUOTE_REQUEST_MOCK.sourceTokenAmount);
    });

    it('uses exactInput trade type without destination actions for post-quote predict withdraws with source-chain authorization lists', async () => {
      const refundTo = '0x5afe000000000000000000000000000000000001' as Hex;

      successfulFetchMock.mockResolvedValue({
        json: async () => QUOTE_MOCK,
      } as Response);

      await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...PREDICT_WITHDRAW_TRANSACTION_MOCK,
            txParams: {
              ...PREDICT_WITHDRAW_TRANSACTION_MOCK.txParams,
              authorizationList: [{ address: '0xabc' }],
              data: '0x12345678',
              to: '0x000000000000000000000000000000000000dEaD',
            },
          },
          transactionData: { ...POST_QUOTE_TRANSACTION_DATA_MOCK, refundTo },
        }),
      );

      const [url] = successfulFetchMock.mock.calls[0];
      const params = new URL(url as string).searchParams;

      expect(params.get('tradeType')).toBe('exactInput');
      expect(params.get('amount')).toBe(QUOTE_REQUEST_MOCK.sourceTokenAmount);
      expect(params.get('refundAddress')).toBe(refundTo);
      expect(getRequestBody().actions).toStrictEqual([]);
    });

    it.each([
      ['no account override', undefined, FROM_MOCK],
      [
        'an account override',
        'override-account-id',
        '0xaa00000000000000000000000000000000000002',
      ],
    ])(
      'quotes Predict Safe withdraws from the transaction account with %s',
      async (_title, accountOverride, recipient) => {
        const refundTo = '0x5afe000000000000000000000000000000000001' as Hex;

        successfulFetchMock.mockResolvedValue({
          json: async () => QUOTE_MOCK,
        } as Response);

        accountSupports7702Mock.mockReturnValue(false);

        getAccountsControllerStateMock.mockReturnValue({
          accountIdByAddress: {},
          internalAccounts: {
            accounts: {
              'override-account-id': {
                address: '0xaa00000000000000000000000000000000000002',
                scopes: ['eip155:0'],
              },
            },
            selectedAccount: 'override-account-id',
          },
        } as unknown as AccountsControllerState);

        await getAcrossQuotes(
          buildStrategyRequest({
            messenger,
            transaction: PREDICT_WITHDRAW_TRANSACTION_MOCK,
            transactionData: {
              ...POST_QUOTE_TRANSACTION_DATA_MOCK,
              refundTo,
              accountOverride,
            },
          }),
        );

        const [url] = successfulFetchMock.mock.calls[0];
        const params = new URL(url as string).searchParams;

        expect(params.get('depositor')).toBe(FROM_MOCK);
        expect(params.get('recipient')).toBe(recipient);
        expect(params.get('refundAddress')).toBe(refundTo);
      },
    );

    it('ignores invalid original transaction gas for post-quote predict withdraws', async () => {
      successfulFetchMock.mockResolvedValue({
        json: async () => QUOTE_MOCK,
      } as Response);

      const result = await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...PREDICT_WITHDRAW_TRANSACTION_MOCK,
            txParams: {
              ...PREDICT_WITHDRAW_TRANSACTION_MOCK.txParams,
              gas: '0x0',
              to: '0x000000000000000000000000000000000000dEaD',
            },
          },
          transactionData: POST_QUOTE_TRANSACTION_DATA_MOCK,
        }),
      );

      expect(result[0].original.metamask.gasLimits).toStrictEqual([
        {
          estimate: 21000,
          max: 21000,
        },
      ]);
    });

    it('adds original transaction gas to EIP-7702 gas limits for post-quote predict withdraws', async () => {
      estimateGasBatchMock.mockResolvedValue({
        gasLimits: [51000],
      });

      successfulFetchMock.mockResolvedValue({
        json: async () => ({
          ...QUOTE_MOCK,
          approvalTxns: [
            {
              chainId: 1,
              data: '0xaaaa' as Hex,
              to: '0x000000000000000000000000000000000000a001' as Hex,
            },
          ],
        }),
      } as Response);

      const result = await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...PREDICT_WITHDRAW_TRANSACTION_MOCK,
            txParams: {
              ...PREDICT_WITHDRAW_TRANSACTION_MOCK.txParams,
              gas: '0x5208',
              to: '0x000000000000000000000000000000000000dEaD',
            },
          },
          transactionData: POST_QUOTE_TRANSACTION_DATA_MOCK,
        }),
      );

      expect(result[0].original.metamask.gasLimits).toStrictEqual([
        {
          estimate: 72000,
          max: 72000,
        },
      ]);
      expect(result[0].original.metamask.is7702).toBe(true);
    });

    it('caps excessive prefunded post-quote batch gas at Across fallback gas', async () => {
      const refundTo = '0x5afe000000000000000000000000000000000001' as Hex;

      getRemoteFeatureFlagControllerStateMock.mockReturnValue({
        ...getDefaultRemoteFeatureFlagControllerState(),
        remoteFeatureFlags: {
          confirmations_pay: {
            payStrategies: {
              across: {
                enabled: true,
                apiBase: 'https://test.across.to/api',
                fallbackGas: {
                  estimate: 900001,
                  max: 1500001,
                },
              },
            },
          },
        },
      });

      estimateGasBatchMock.mockResolvedValue({
        gasLimits: [42000000],
      });
      getTokenBalanceMock.mockReturnValue('0');
      isEIP7702ChainMock.mockReturnValue(true);
      getGasFeeTokensMock.mockResolvedValue([GAS_FEE_TOKEN_MOCK]);

      successfulFetchMock
        .mockResolvedValueOnce({
          json: async () => ({
            ...QUOTE_MOCK,
            approvalTxns: [
              {
                chainId: 1,
                data: '0xaaaa' as Hex,
                to: '0x000000000000000000000000000000000000a001' as Hex,
              },
            ],
            inputAmount: '1000000000000000000',
          }),
        } as Response)
        .mockResolvedValueOnce({
          json: async () => ({
            ...QUOTE_MOCK,
            approvalTxns: [
              {
                chainId: 1,
                data: '0xaaaa' as Hex,
                to: '0x000000000000000000000000000000000000a001' as Hex,
              },
            ],
            inputAmount: '999999999999999900',
          }),
        } as Response);

      const result = await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...PREDICT_WITHDRAW_TRANSACTION_MOCK,
            txParams: {
              ...PREDICT_WITHDRAW_TRANSACTION_MOCK.txParams,
              gas: '0x5208',
              to: '0x000000000000000000000000000000000000dEaD',
            },
          },
          transactionData: {
            ...POST_QUOTE_TRANSACTION_DATA_MOCK,
            refundTo,
            sourceAmounts: [
              { ...POST_QUOTE_SOURCE_AMOUNT_MOCK, sourceBalanceRaw: '0' },
            ],
          },
        }),
      );

      expect(result[0].original.metamask.gasLimits).toStrictEqual([
        {
          estimate: 921001,
          max: 1521001,
        },
      ]);
      expect(calculateGasCostMock).toHaveBeenCalledWith(
        expect.objectContaining({
          gas: 900001,
        }),
      );
      expect(calculateGasCostMock).toHaveBeenCalledWith(
        expect.objectContaining({
          gas: 1500001,
          isMax: true,
        }),
      );
    });

    it('preserves Across per-leg gas pricing when adding original post-quote gas fees', async () => {
      estimateGasBatchMock.mockResolvedValue({
        gasLimits: [21000, 21000],
      });

      const amountByMaxFeePerGas = {
        '0x2': { estimate: '20', max: '200' },
        '0x3': { estimate: '30', max: '300' },
        '0x5': { estimate: '50', max: '500' },
      };

      calculateGasCostMock.mockImplementation(({ isMax, maxFeePerGas }) => {
        const amounts =
          amountByMaxFeePerGas[
            maxFeePerGas as keyof typeof amountByMaxFeePerGas
          ];
        const raw = isMax ? amounts.max : amounts.estimate;

        return {
          fiat: raw,
          human: raw,
          raw,
          usd: raw,
        };
      });

      successfulFetchMock.mockResolvedValue({
        json: async () => ({
          ...QUOTE_MOCK,
          approvalTxns: [
            {
              chainId: 1,
              data: '0xaaaa' as Hex,
              maxFeePerGas: '0x2',
              maxPriorityFeePerGas: '0x1',
              to: '0x000000000000000000000000000000000000a001' as Hex,
            },
          ],
          swapTx: {
            ...QUOTE_MOCK.swapTx,
            maxFeePerGas: '0x3',
            maxPriorityFeePerGas: '0x1',
          },
        }),
      } as Response);

      const result = await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...PREDICT_WITHDRAW_TRANSACTION_MOCK,
            chainId: '0x1',
            txParams: {
              ...PREDICT_WITHDRAW_TRANSACTION_MOCK.txParams,
              gas: '0x5208',
              maxFeePerGas: '0x5',
              maxPriorityFeePerGas: '0x1',
              to: '0x000000000000000000000000000000000000dEaD',
            },
          },
          transactionData: POST_QUOTE_TRANSACTION_DATA_MOCK,
        }),
      );

      expect(result[0].fees.sourceNetwork.estimate.raw).toBe('100');
      expect(result[0].fees.sourceNetwork.max.raw).toBe('1000');
      expect(calculateGasCostMock).toHaveBeenCalledWith(
        expect.objectContaining({
          gas: 21000,
          maxFeePerGas: '0x5',
        }),
      );
    });

    it('re-quotes max amount quotes after reserving source token for gas fee token', async () => {
      const adjustedSourceAmount = '999999999999999900';

      getTokenBalanceMock.mockReturnValue('0');
      isEIP7702ChainMock.mockReturnValue(true);
      getGasFeeTokensMock.mockResolvedValue([
        {
          amount: '0x64',
          balance: '0x1000',
          decimals: 18,
          gas: '0x5208',
          maxFeePerGas: '0x1',
          maxPriorityFeePerGas: '0x1',
          rateWei: '0x1',
          recipient: FROM_MOCK,
          symbol: 'ETH',
          tokenAddress: SOURCE_TOKEN_ADDRESS_MOCK,
        },
      ]);

      successfulFetchMock
        .mockResolvedValueOnce({
          json: async () => QUOTE_MOCK,
        } as Response)
        .mockResolvedValueOnce({
          json: async () => ({
            ...QUOTE_MOCK,
            inputAmount: adjustedSourceAmount,
          }),
        } as Response);

      const result = await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: { ...TRANSACTION_DATA_MOCK, isMaxAmount: true },
        }),
      );

      expect(successfulFetchMock).toHaveBeenCalledTimes(2);

      const [phase1Url] = successfulFetchMock.mock.calls[0];
      const [phase2Url] = successfulFetchMock.mock.calls[1];

      expect(new URL(phase1Url as string).searchParams.get('amount')).toBe(
        QUOTE_REQUEST_MOCK.sourceTokenAmount,
      );
      expect(new URL(phase2Url as string).searchParams.get('amount')).toBe(
        adjustedSourceAmount,
      );
      expect(result[0].sourceAmount.raw).toBe(adjustedSourceAmount);
      expect(result[0].fees.isSourceGasFeeToken).toBe(true);
    });

    it('re-quotes post-quote predict withdraws after reserving source token for gas fee token', async () => {
      const refundTo = '0x5afe000000000000000000000000000000000001' as Hex;
      const adjustedSourceAmount = '900';

      getTokenBalanceMock.mockReturnValue('0');
      isEIP7702ChainMock.mockReturnValue(true);
      getGasFeeTokensMock.mockResolvedValue([GAS_FEE_TOKEN_MOCK]);

      successfulFetchMock
        .mockResolvedValueOnce({
          json: async () => ({
            ...QUOTE_MOCK,
            inputAmount: '1000',
          }),
        } as Response)
        .mockResolvedValueOnce({
          json: async () => ({
            ...QUOTE_MOCK,
            inputAmount: adjustedSourceAmount,
          }),
        } as Response);

      const result = await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...PREDICT_WITHDRAW_TRANSACTION_MOCK,
            txParams: {
              ...PREDICT_WITHDRAW_TRANSACTION_MOCK.txParams,
              gas: '0x5208',
              to: '0x000000000000000000000000000000000000dEaD',
            },
          },
          transactionData: {
            ...POST_QUOTE_TRANSACTION_DATA_MOCK,
            refundTo,
            sourceAmounts: [
              {
                ...POST_QUOTE_SOURCE_AMOUNT_MOCK,
                sourceAmountRaw: '1000',
                sourceBalanceRaw: '0',
              },
            ],
          },
        }),
      );

      expect(successfulFetchMock).toHaveBeenCalledTimes(2);
      expect(getGasFeeTokensMock).toHaveBeenCalledWith(
        expect.objectContaining({
          from: FROM_MOCK,
        }),
      );

      const [phase1Url] = successfulFetchMock.mock.calls[0];
      const [phase2Url] = successfulFetchMock.mock.calls[1];
      expect(new URL(phase1Url as string).searchParams.get('amount')).toBe(
        '1000',
      );
      expect(new URL(phase2Url as string).searchParams.get('amount')).toBe(
        adjustedSourceAmount,
      );
      expect(result[0].sourceAmount.raw).toBe(adjustedSourceAmount);
      expect(result[0].fees.isSourceGasFeeToken).toBe(true);
    });

    it('prices the original transaction and every quote transaction as a gas station batch for post-quote flows', async () => {
      const refundTo = '0x5afe000000000000000000000000000000000001' as Hex;
      const originalTo = '0x000000000000000000000000000000000000dEaD' as Hex;
      const approvalTransaction = {
        chainId: 1,
        data: '0xaaaa' as Hex,
        to: '0x000000000000000000000000000000000000a001' as Hex,
      };

      getTokenBalanceMock.mockReturnValue('0');
      isEIP7702ChainMock.mockReturnValue(true);
      gasFeeTokensMock.mockResolvedValue([GAS_FEE_TOKEN_MOCK]);

      successfulFetchMock
        .mockResolvedValueOnce({
          json: async () => ({
            ...QUOTE_MOCK,
            approvalTxns: [approvalTransaction],
            inputAmount: '1000',
          }),
        } as Response)
        .mockResolvedValueOnce({
          json: async () => ({
            ...QUOTE_MOCK,
            approvalTxns: [approvalTransaction],
            inputAmount: '900',
          }),
        } as Response);

      await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...PREDICT_WITHDRAW_TRANSACTION_MOCK,
            txParams: {
              ...PREDICT_WITHDRAW_TRANSACTION_MOCK.txParams,
              gas: '0x5208',
              to: originalTo,
            },
          },
          transactionData: {
            ...POST_QUOTE_TRANSACTION_DATA_MOCK,
            refundTo,
            sourceAmounts: [
              {
                ...POST_QUOTE_SOURCE_AMOUNT_MOCK,
                sourceAmountRaw: '1000',
                sourceBalanceRaw: '0',
              },
            ],
          },
        }),
      );

      const batch = generateEIP7702BatchTransaction(FROM_MOCK, [
        { data: '0x', to: originalTo, value: '0x0' },
        {
          data: approvalTransaction.data,
          to: approvalTransaction.to,
          value: '0x0',
        },
        {
          data: QUOTE_MOCK.swapTx.data,
          to: QUOTE_MOCK.swapTx.to,
          value: '0x0',
        },
      ]);

      expect(getGasFeeTokensMock).toHaveBeenCalledWith({
        chainId: SOURCE_CHAIN_ID_MOCK,
        data: batch.data,
        from: FROM_MOCK,
        to: FROM_MOCK,
        value: '0x0',
      });
    });

    it('does not return unsafe post-quote predict withdraw source gas quotes when gas consumes the source amount', async () => {
      const refundTo = '0x5afe000000000000000000000000000000000001' as Hex;

      getTokenBalanceMock.mockReturnValue('0');
      isEIP7702ChainMock.mockReturnValue(true);
      getGasFeeTokensMock.mockResolvedValue([GAS_FEE_TOKEN_MOCK]);

      successfulFetchMock.mockResolvedValue({
        json: async () => ({
          ...QUOTE_MOCK,
          inputAmount: '100',
        }),
      } as Response);

      await expect(
        getAcrossQuotes(
          buildStrategyRequest({
            messenger,
            transaction: {
              ...PREDICT_WITHDRAW_TRANSACTION_MOCK,
              txParams: {
                ...PREDICT_WITHDRAW_TRANSACTION_MOCK.txParams,
                gas: '0x5208',
                to: '0x000000000000000000000000000000000000dEaD',
              },
            },
            transactionData: {
              ...POST_QUOTE_TRANSACTION_DATA_MOCK,
              refundTo,
              sourceAmounts: [
                {
                  ...POST_QUOTE_SOURCE_AMOUNT_MOCK,
                  sourceAmountRaw: '100',
                  sourceBalanceRaw: '0',
                },
              ],
            },
          }),
        ),
      ).rejects.toThrow(/cannot cover source gas fee token/u);

      expect(successfulFetchMock).toHaveBeenCalledTimes(1);
    });

    it('prefers source gas fee token pricing for post-quote predict withdraws even when native balance is available', async () => {
      const refundTo = '0x5afe000000000000000000000000000000000001' as Hex;

      isEIP7702ChainMock.mockReturnValue(true);
      getGasFeeTokensMock.mockResolvedValue([GAS_FEE_TOKEN_MOCK]);

      successfulFetchMock
        .mockResolvedValueOnce({
          json: async () => ({
            ...QUOTE_MOCK,
            inputAmount: '1000',
          }),
        } as Response)
        .mockResolvedValueOnce({
          json: async () => ({
            ...QUOTE_MOCK,
            inputAmount: '900',
          }),
        } as Response);

      const result = await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...PREDICT_WITHDRAW_TRANSACTION_MOCK,
            txParams: {
              ...PREDICT_WITHDRAW_TRANSACTION_MOCK.txParams,
              gas: '0x5208',
              to: '0x000000000000000000000000000000000000dEaD',
            },
          },
          transactionData: {
            ...POST_QUOTE_TRANSACTION_DATA_MOCK,
            refundTo,
            sourceAmounts: [
              { ...POST_QUOTE_SOURCE_AMOUNT_MOCK, sourceAmountRaw: '1000' },
            ],
          },
        }),
      );

      expect(getGasFeeTokensMock).toHaveBeenCalledWith(
        expect.objectContaining({
          from: FROM_MOCK,
        }),
      );
      expect(result[0].fees.isSourceGasFeeToken).toBe(true);
      expect(result[0].fees.sourceNetwork.max.raw).toBe('100');
    });

    it('rejects post-quote predict withdraws when phase 2 loses gas fee token eligibility', async () => {
      const refundTo = '0x5afe000000000000000000000000000000000001' as Hex;
      const sourceFiatRate = {
        fiatRate: '4.0',
        usdRate: '2.0',
      };

      getTokenFiatRateMock
        .mockReturnValueOnce(sourceFiatRate)
        .mockReturnValueOnce(undefined)
        .mockReturnValueOnce(sourceFiatRate)
        .mockReturnValueOnce(undefined)
        .mockReturnValueOnce(undefined);
      isEIP7702ChainMock.mockReturnValue(true);
      getGasFeeTokensMock
        .mockResolvedValueOnce([GAS_FEE_TOKEN_MOCK])
        .mockResolvedValueOnce([]);

      successfulFetchMock
        .mockResolvedValueOnce({
          json: async () => ({
            ...QUOTE_MOCK,
            inputAmount: '1000',
          }),
        } as Response)
        .mockResolvedValueOnce({
          json: async () => ({
            ...QUOTE_MOCK,
            inputAmount: '900',
          }),
        } as Response);

      await expect(
        getAcrossQuotes(
          buildStrategyRequest({
            messenger,
            transaction: {
              ...PREDICT_WITHDRAW_TRANSACTION_MOCK,
              txParams: {
                ...PREDICT_WITHDRAW_TRANSACTION_MOCK.txParams,
                gas: '0x5208',
                to: '0x000000000000000000000000000000000000dEaD',
              },
            },
            transactionData: {
              ...POST_QUOTE_TRANSACTION_DATA_MOCK,
              refundTo,
              sourceAmounts: [
                { ...POST_QUOTE_SOURCE_AMOUNT_MOCK, sourceAmountRaw: '1000' },
              ],
            },
          }),
        ),
      ).rejects.toThrow(/lost source gas fee token eligibility/u);

      expect(successfulFetchMock).toHaveBeenCalledTimes(2);
    });

    it('rejects post-quote predict withdraws when phase 2 exceeds the source amount', async () => {
      const refundTo = '0x5afe000000000000000000000000000000000001' as Hex;

      isEIP7702ChainMock.mockReturnValue(true);
      getGasFeeTokensMock.mockResolvedValue([GAS_FEE_TOKEN_MOCK]);
      calculateGasFeeTokenCostMock
        .mockReturnValueOnce({
          fiat: '0.0004',
          human: '0.0001',
          raw: '100',
          usd: '0.0002',
        })
        .mockReturnValueOnce({
          fiat: '0.000404',
          human: '0.000101',
          raw: '101',
          usd: '0.000202',
        });

      successfulFetchMock
        .mockResolvedValueOnce({
          json: async () => ({
            ...QUOTE_MOCK,
            inputAmount: '1000',
          }),
        } as Response)
        .mockResolvedValueOnce({
          json: async () => ({
            ...QUOTE_MOCK,
            inputAmount: '900',
          }),
        } as Response);

      await expect(
        getAcrossQuotes(
          buildStrategyRequest({
            messenger,
            transaction: {
              ...PREDICT_WITHDRAW_TRANSACTION_MOCK,
              txParams: {
                ...PREDICT_WITHDRAW_TRANSACTION_MOCK.txParams,
                gas: '0x5208',
                to: '0x000000000000000000000000000000000000dEaD',
              },
            },
            transactionData: {
              ...POST_QUOTE_TRANSACTION_DATA_MOCK,
              refundTo,
              sourceAmounts: [
                { ...POST_QUOTE_SOURCE_AMOUNT_MOCK, sourceAmountRaw: '1000' },
              ],
            },
          }),
        ),
      ).rejects.toThrow(/exceeds source amount/u);

      expect(successfulFetchMock).toHaveBeenCalledTimes(2);
    });

    it('keeps native gas for post-quote predict withdraws when the account cannot use 7702', async () => {
      const refundTo = '0x5afe000000000000000000000000000000000001' as Hex;

      isEIP7702ChainMock.mockReturnValue(true);
      getGasFeeTokensMock.mockResolvedValue([GAS_FEE_TOKEN_MOCK]);

      successfulFetchMock.mockResolvedValue({
        json: async () => QUOTE_MOCK,
      } as Response);

      accountSupports7702Mock.mockReturnValue(false);

      const result = await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...PREDICT_WITHDRAW_TRANSACTION_MOCK,
            txParams: {
              ...PREDICT_WITHDRAW_TRANSACTION_MOCK.txParams,
              gas: '0x5208',
              to: '0x000000000000000000000000000000000000dEaD',
            },
          },
          transactionData: {
            ...POST_QUOTE_TRANSACTION_DATA_MOCK,
            refundTo,
            sourceAmounts: [
              { ...POST_QUOTE_SOURCE_AMOUNT_MOCK, sourceAmountRaw: '100' },
            ],
          },
        }),
      );

      expect(getGasFeeTokensMock).not.toHaveBeenCalled();
      expect(result[0].fees.isSourceGasFeeToken).toBeUndefined();
      expect(result[0].fees.sourceNetwork.max.raw).toBe('3450000000000000000');
    });

    it('uses fiat-derived source gas fee token pricing for post-quote predict withdraws when gas station cannot price the source token', async () => {
      const refundTo = '0x5afe000000000000000000000000000000000001' as Hex;

      getTokenBalanceMock.mockReturnValue('0');
      isEIP7702ChainMock.mockReturnValue(true);
      getGasFeeTokensMock.mockResolvedValue([
        {
          ...GAS_FEE_TOKEN_MOCK,
          tokenAddress: '0xdifferent' as Hex,
        },
      ]);

      successfulFetchMock
        .mockResolvedValueOnce({
          json: async () => ({
            ...QUOTE_MOCK,
            inputAmount: '10000000000000000000',
          }),
        } as Response)
        .mockResolvedValueOnce({
          json: async () => ({
            ...QUOTE_MOCK,
            inputAmount: '6550000000000000000',
          }),
        } as Response);

      const result = await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...PREDICT_WITHDRAW_TRANSACTION_MOCK,
            txParams: {
              ...PREDICT_WITHDRAW_TRANSACTION_MOCK.txParams,
              gas: '0x5208',
              to: '0x000000000000000000000000000000000000dEaD',
            },
          },
          transactionData: {
            ...POST_QUOTE_TRANSACTION_DATA_MOCK,
            refundTo,
            sourceAmounts: [
              {
                ...POST_QUOTE_SOURCE_AMOUNT_MOCK,
                sourceAmountRaw: '10000000000000000000',
              },
            ],
          },
        }),
      );

      expect(getGasFeeTokensMock).toHaveBeenCalledWith(
        expect.objectContaining({
          from: FROM_MOCK,
        }),
      );
      expect(result[0].fees.isSourceGasFeeToken).toBe(true);
      expect(result[0].fees.sourceNetwork.max).toStrictEqual({
        fiat: '13.8',
        human: '3.45',
        raw: '3450000000000000000',
        usd: '6.9',
      });
    });

    it('keeps native gas for post-quote predict withdraws when fallback source fiat rate is unavailable', async () => {
      const refundTo = '0x5afe000000000000000000000000000000000001' as Hex;
      const sourceFiatRate = {
        fiatRate: '4.0',
        usdRate: '2.0',
      };

      getTokenBalanceMock.mockReturnValue('0');
      getTokenFiatRateMock
        .mockReturnValueOnce(sourceFiatRate)
        .mockReturnValueOnce(undefined)
        .mockReturnValueOnce(undefined);
      isEIP7702ChainMock.mockReturnValue(true);
      getGasFeeTokensMock.mockResolvedValue([
        {
          ...GAS_FEE_TOKEN_MOCK,
          tokenAddress: '0xdifferent' as Hex,
        },
      ]);

      successfulFetchMock.mockResolvedValue({
        json: async () => ({
          ...QUOTE_MOCK,
          inputAmount: '10000000000000000000',
        }),
      } as Response);

      const result = await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...PREDICT_WITHDRAW_TRANSACTION_MOCK,
            txParams: {
              ...PREDICT_WITHDRAW_TRANSACTION_MOCK.txParams,
              gas: '0x5208',
              to: '0x000000000000000000000000000000000000dEaD',
            },
          },
          transactionData: {
            ...POST_QUOTE_TRANSACTION_DATA_MOCK,
            refundTo,
            sourceAmounts: [
              {
                ...POST_QUOTE_SOURCE_AMOUNT_MOCK,
                sourceAmountRaw: '10000000000000000000',
              },
            ],
          },
        }),
      );

      expect(result[0].fees.isSourceGasFeeToken).toBeUndefined();
      expect(result[0].fees.sourceNetwork.max.raw).toBe('3450000000000000000');
    });

    it('keeps native gas for post-quote predict withdraws when fallback gas token amount is invalid', async () => {
      const refundTo = '0x5afe000000000000000000000000000000000001' as Hex;
      const sourceFiatRate = {
        fiatRate: '4.0',
        usdRate: '2.0',
      };

      getTokenBalanceMock.mockReturnValue('0');
      getTokenFiatRateMock
        .mockReturnValueOnce(sourceFiatRate)
        .mockReturnValueOnce(undefined)
        .mockReturnValueOnce({
          fiatRate: '4.0',
          usdRate: '0',
        });
      isEIP7702ChainMock.mockReturnValue(true);
      getGasFeeTokensMock.mockResolvedValue([
        {
          ...GAS_FEE_TOKEN_MOCK,
          tokenAddress: '0xdifferent' as Hex,
        },
      ]);

      successfulFetchMock.mockResolvedValue({
        json: async () => ({
          ...QUOTE_MOCK,
          inputAmount: '10000000000000000000',
        }),
      } as Response);

      const result = await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...PREDICT_WITHDRAW_TRANSACTION_MOCK,
            txParams: {
              ...PREDICT_WITHDRAW_TRANSACTION_MOCK.txParams,
              gas: '0x5208',
              to: '0x000000000000000000000000000000000000dEaD',
            },
          },
          transactionData: {
            ...POST_QUOTE_TRANSACTION_DATA_MOCK,
            refundTo,
            sourceAmounts: [
              {
                ...POST_QUOTE_SOURCE_AMOUNT_MOCK,
                sourceAmountRaw: '10000000000000000000',
              },
            ],
          },
        }),
      );

      expect(result[0].fees.isSourceGasFeeToken).toBeUndefined();
      expect(result[0].fees.sourceNetwork.max.raw).toBe('3450000000000000000');
    });

    it('estimates post-quote predict withdraw Across transactions from the EOA', async () => {
      const refundTo = '0x5afe000000000000000000000000000000000001' as Hex;

      successfulFetchMock.mockResolvedValue({
        json: async () => QUOTE_MOCK,
      } as Response);

      await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: PREDICT_WITHDRAW_TRANSACTION_MOCK,
          transactionData: { ...POST_QUOTE_TRANSACTION_DATA_MOCK, refundTo },
        }),
      );

      expect(estimateGasMock).toHaveBeenCalledWith(
        expect.objectContaining({
          data: QUOTE_MOCK.swapTx.data,
          from: FROM_MOCK,
          to: QUOTE_MOCK.swapTx.to,
        }),
        'mainnet',
      );
    });

    it('uses relaxed separate gas estimates for prefunded post-quote predict withdraws', async () => {
      const refundTo = '0x5afe000000000000000000000000000000000001' as Hex;

      estimateGasBatchMock.mockRejectedValueOnce(
        new Error('Batch estimation failed'),
      );
      estimateGasMock
        .mockResolvedValueOnce({
          gas: '0x1000',
          simulationFails: undefined,
        })
        .mockResolvedValueOnce({
          gas: '0x2000',
          simulationFails: true,
        });

      successfulFetchMock.mockResolvedValue({
        json: async () => ({
          ...QUOTE_MOCK,
          approvalTxns: [
            {
              chainId: 1,
              data: '0x095ea7b3' as Hex,
              to: '0x000000000000000000000000000000000000a001' as Hex,
            },
          ],
        }),
      } as Response);

      const result = await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: PREDICT_WITHDRAW_TRANSACTION_MOCK,
          transactionData: {
            ...POST_QUOTE_TRANSACTION_DATA_MOCK,
            refundTo,
            sourceAmounts: [
              {
                ...POST_QUOTE_SOURCE_AMOUNT_MOCK,
                sourceAmountRaw: '1000',
                sourceBalanceRaw: '100',
              },
            ],
          },
        }),
      );

      expect(estimateGasBatchMock).toHaveBeenCalledTimes(1);
      expect(estimateGasBatchMock).toHaveBeenCalledWith({
        chainId: SOURCE_CHAIN_ID_MOCK,
        from: FROM_MOCK,
        transactions: expect.any(Array),
      });
      expect(estimateGasMock).toHaveBeenCalledTimes(2);
      expect(result[0].original.metamask.is7702).toBe(false);
      expect(result[0].original.metamask.gasLimits).toStrictEqual([
        {
          estimate: 4096,
          max: 4096,
        },
        expect.objectContaining({
          estimate: expect.any(Number),
          max: expect.any(Number),
        }),
      ]);
      expect(result[0].original.metamask.gasLimits[1].estimate).toBeGreaterThan(
        8192,
      );
    });

    it('falls back to phase 1 max amount quote when adjusted quote is not affordable', async () => {
      getTokenBalanceMock.mockReturnValue('0');
      isEIP7702ChainMock.mockReturnValue(true);
      calculateGasFeeTokenCostMock
        .mockReturnValueOnce({
          fiat: '0.0004',
          human: '0.0001',
          raw: '100',
          usd: '0.0002',
        })
        .mockReturnValueOnce({
          fiat: '0.0008',
          human: '0.0002',
          raw: '200',
          usd: '0.0004',
        });
      getGasFeeTokensMock.mockResolvedValue([
        {
          amount: '0x64',
          balance: '0x1000',
          decimals: 18,
          gas: '0x5208',
          maxFeePerGas: '0x1',
          maxPriorityFeePerGas: '0x1',
          rateWei: '0x1',
          recipient: FROM_MOCK,
          symbol: 'ETH',
          tokenAddress: SOURCE_TOKEN_ADDRESS_MOCK,
        },
      ]);

      successfulFetchMock
        .mockResolvedValueOnce({
          json: async () => QUOTE_MOCK,
        } as Response)
        .mockResolvedValueOnce({
          json: async () => ({
            ...QUOTE_MOCK,
            inputAmount: '999999999999999900',
          }),
        } as Response);

      const result = await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: { ...TRANSACTION_DATA_MOCK, isMaxAmount: true },
        }),
      );

      expect(successfulFetchMock).toHaveBeenCalledTimes(2);
      expect(result[0].sourceAmount.raw).toBe(QUOTE_MOCK.inputAmount);
    });

    it('falls back to phase 1 max amount quote when gas subtraction consumes the source amount', async () => {
      getTokenBalanceMock.mockReturnValue('0');
      isEIP7702ChainMock.mockReturnValue(true);
      getGasFeeTokensMock.mockResolvedValue([GAS_FEE_TOKEN_MOCK]);

      successfulFetchMock.mockResolvedValue({
        json: async () => QUOTE_MOCK,
      } as Response);

      const result = await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: {
            ...TRANSACTION_DATA_MOCK,
            isMaxAmount: true,
            sourceAmounts: [{ ...SOURCE_AMOUNT_MOCK, sourceAmountRaw: '100' }],
          },
        }),
      );

      expect(successfulFetchMock).toHaveBeenCalledTimes(1);
      expect(result[0].sourceAmount.raw).toBe(QUOTE_MOCK.inputAmount);
      expect(result[0].fees.isSourceGasFeeToken).toBe(true);
    });

    it('falls back to phase 1 max amount quote when phase 2 loses gas fee token eligibility', async () => {
      getTokenBalanceMock.mockReturnValue('0');
      isEIP7702ChainMock.mockReturnValue(true);
      getGasFeeTokensMock
        .mockResolvedValueOnce([GAS_FEE_TOKEN_MOCK])
        .mockResolvedValueOnce([]);

      successfulFetchMock
        .mockResolvedValueOnce({
          json: async () => QUOTE_MOCK,
        } as Response)
        .mockResolvedValueOnce({
          json: async () => ({
            ...QUOTE_MOCK,
            inputAmount: '999999999999999900',
          }),
        } as Response);

      const result = await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: { ...TRANSACTION_DATA_MOCK, isMaxAmount: true },
        }),
      );

      expect(successfulFetchMock).toHaveBeenCalledTimes(2);
      expect(result[0].sourceAmount.raw).toBe(QUOTE_MOCK.inputAmount);
      expect(result[0].fees.isSourceGasFeeToken).toBe(true);
    });

    it('falls back to phase 1 max amount quote when phase 2 fetching fails', async () => {
      getTokenBalanceMock.mockReturnValue('0');
      isEIP7702ChainMock.mockReturnValue(true);
      getGasFeeTokensMock.mockResolvedValue([GAS_FEE_TOKEN_MOCK]);

      successfulFetchMock
        .mockResolvedValueOnce({
          json: async () => QUOTE_MOCK,
        } as Response)
        .mockRejectedValueOnce(new Error('Phase 2 quote failed'));

      const result = await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: { ...TRANSACTION_DATA_MOCK, isMaxAmount: true },
        }),
      );

      expect(successfulFetchMock).toHaveBeenCalledTimes(2);
      expect(result[0].sourceAmount.raw).toBe(QUOTE_MOCK.inputAmount);
      expect(result[0].fees.isSourceGasFeeToken).toBe(true);
    });

    it('forwards the abort signal to the underlying fetch', async () => {
      successfulFetchMock.mockResolvedValue({
        json: async () => QUOTE_MOCK,
      } as Response);

      const controller = new AbortController();

      await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          signal: controller.signal,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      const [, options] = successfulFetchMock.mock.calls[0];

      expect((options as RequestInit).signal).toBe(controller.signal);
    });

    it('uses exactOutput trade type for non-max amount quotes', async () => {
      successfulFetchMock.mockResolvedValue({
        json: async () => QUOTE_MOCK,
      } as Response);

      await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      const [url] = successfulFetchMock.mock.calls[0];
      const params = new URL(url as string).searchParams;

      expect(params.get('tradeType')).toBe('exactOutput');
      expect(params.get('amount')).toBe(QUOTE_REQUEST_MOCK.targetAmountMinimum);
    });

    it('includes slippage when available', async () => {
      getSlippageMock.mockReturnValue(0.02);

      successfulFetchMock.mockResolvedValue({
        json: async () => QUOTE_MOCK,
      } as Response);

      await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      const [url] = successfulFetchMock.mock.calls[0];
      const params = new URL(url as string).searchParams;

      expect(params.get('slippage')).toBe('0.02');
    });

    it('does not include locally-configured app fee or integrator query params', async () => {
      getRemoteFeatureFlagControllerStateMock.mockReturnValue({
        ...getDefaultRemoteFeatureFlagControllerState(),
        remoteFeatureFlags: {
          confirmations_pay: {
            metaMaskFee: {
              recipient: '0x1234567890123456789012345678901234567890',
              fee: '0.001',
            },
            payStrategies: {
              across: {
                enabled: true,
                apiBase: 'https://test.across.to/api',
                integratorId: 'metamask-test',
              },
            },
          },
        },
      });

      successfulFetchMock.mockResolvedValue({
        json: async () => QUOTE_MOCK,
      } as Response);

      await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      const [url] = successfulFetchMock.mock.calls[0];
      const params = new URL(url as string).searchParams;

      expect(params.has('appFee')).toBe(false);
      expect(params.has('appFeeRecipient')).toBe(false);
      expect(params.has('integratorId')).toBe(false);
    });

    it('uses POST approval request with empty actions by default', async () => {
      successfulFetchMock.mockResolvedValue({
        json: async () => QUOTE_MOCK,
      } as Response);

      await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      const [, options] = successfulFetchMock.mock.calls[0];
      const body = getRequestBody();

      expect(options).toMatchObject({
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        method: 'POST',
      });
      expect(body.actions).toStrictEqual([]);
    });

    it('converts supported perps deposits to Across HyperCore direct deposits', async () => {
      successfulFetchMock.mockResolvedValue({
        json: async () => QUOTE_MOCK,
      } as Response);

      await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...TRANSACTION_META_MOCK,
            txParams: {
              from: FROM_MOCK,
              to: ARBITRUM_USDC_ADDRESS,
              data: buildTransferData(HYPERLIQUID_BRIDGE_ADDRESS, 1),
            },
          },
          transactionData: {
            ...TRANSACTION_DATA_MOCK,
            sourceAmounts: [
              {
                ...SOURCE_AMOUNT_MOCK,
                targetTokenAddress: ARBITRUM_USDC_ADDRESS,
              },
            ],
            tokens: [
              {
                ...REQUIRED_TOKEN_MOCK,
                address: ARBITRUM_USDC_ADDRESS,
                amountRaw: '1000000',
                chainId: CHAIN_ID_ARBITRUM,
              },
            ],
          },
        }),
      );

      const [url] = successfulFetchMock.mock.calls[0];
      const params = new URL(url as string).searchParams;

      expect(params.get('amount')).toBe('1000000');
      expect(params.get('destinationChainId')).toBe(
        String(parseInt(CHAIN_ID_HYPERCORE, 16)),
      );
      expect(params.get('outputToken')).toBe(
        ACROSS_HYPERCORE_USDC_PERPS_ADDRESS,
      );
      expect(params.get('recipient')).toBe(FROM_MOCK);
      expect(getRequestBody().actions).toStrictEqual([]);
    });

    it('throws if Across returns unexpected USDC-PERPS decimals for perps deposits', async () => {
      successfulFetchMock.mockResolvedValue({
        json: async () => ({
          ...QUOTE_MOCK,
          outputToken: {
            ...QUOTE_MOCK.outputToken,
            address: ACROSS_HYPERCORE_USDC_PERPS_ADDRESS,
            chainId: parseInt(CHAIN_ID_HYPERCORE, 16),
            decimals: 8,
          },
        }),
      } as Response);

      await expect(
        getAcrossQuotes(
          buildStrategyRequest({
            messenger,
            transaction: {
              ...TRANSACTION_META_MOCK,
              txParams: {
                from: FROM_MOCK,
                to: ARBITRUM_USDC_ADDRESS,
                data: buildTransferData(HYPERLIQUID_BRIDGE_ADDRESS, 1),
              },
            },
            transactionData: {
              ...TRANSACTION_DATA_MOCK,
              sourceAmounts: [
                {
                  ...SOURCE_AMOUNT_MOCK,
                  targetTokenAddress: ARBITRUM_USDC_ADDRESS,
                },
              ],
              tokens: [
                {
                  ...REQUIRED_TOKEN_MOCK,
                  address: ARBITRUM_USDC_ADDRESS,
                  amountRaw: '1000000',
                  chainId: CHAIN_ID_ARBITRUM,
                },
              ],
            },
          }),
        ),
      ).rejects.toThrow(
        'Unexpected Across USDC-PERPS decimals - Expected: 6 | Received: 8',
      );
    });

    it('uses transfer recipient for token transfer transactions', async () => {
      const transferData = buildTransferData(TRANSFER_RECIPIENT);

      successfulFetchMock.mockResolvedValue({
        json: async () => QUOTE_MOCK,
      } as Response);

      await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...TRANSACTION_META_MOCK,
            txParams: {
              from: FROM_MOCK,
              data: transferData,
            },
          },
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      const [url] = successfulFetchMock.mock.calls[0];
      const params = new URL(url as string).searchParams;

      expect(params.get('recipient')).toBe(TRANSFER_RECIPIENT.toLowerCase());
      expect(getRequestBody().actions).toStrictEqual([]);
    });

    it('uses transfer recipient from nested transactions', async () => {
      const transferData = buildTransferData(TRANSFER_RECIPIENT);

      successfulFetchMock.mockResolvedValue({
        json: async () => QUOTE_MOCK,
      } as Response);

      await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...TRANSACTION_META_MOCK,
            nestedTransactions: [{ data: transferData }],
          },
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      const [url] = successfulFetchMock.mock.calls[0];
      const params = new URL(url as string).searchParams;

      expect(params.get('recipient')).toBe(TRANSFER_RECIPIENT.toLowerCase());
      expect(getRequestBody().actions).toStrictEqual([]);
    });

    it('uses direct recipient for predict transfer-only transactions', async () => {
      const transferData = buildTransferData(TRANSFER_RECIPIENT);

      successfulFetchMock.mockResolvedValue({
        json: async () => QUOTE_MOCK,
      } as Response);

      await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...TRANSACTION_META_MOCK,
            type: TransactionType.predictDeposit,
            txParams: {
              from: FROM_MOCK,
              data: transferData,
            },
          },
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      const [url] = successfulFetchMock.mock.calls[0];
      const params = new URL(url as string).searchParams;

      expect(params.get('recipient')).toBe(TRANSFER_RECIPIENT.toLowerCase());
      expect(getRequestBody().actions).toStrictEqual([]);
    });

    it('uses direct recipient for nested predict transfer-only transactions', async () => {
      const transferData = buildTransferData(TRANSFER_RECIPIENT);

      successfulFetchMock.mockResolvedValue({
        json: async () => QUOTE_MOCK,
      } as Response);

      await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...TRANSACTION_META_MOCK,
            type: TransactionType.predictDeposit,
            nestedTransactions: [{ data: transferData }],
          },
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      const [url] = successfulFetchMock.mock.calls[0];
      const params = new URL(url as string).searchParams;

      expect(params.get('recipient')).toBe(TRANSFER_RECIPIENT.toLowerCase());
      expect(getRequestBody().actions).toStrictEqual([]);
    });

    it('uses decoded actions for supported setup transactions', async () => {
      const createProxyData = buildCreateProxyData();
      const execTransactionData = buildExecTransactionData();
      const transferData = buildTransferData(TRANSFER_RECIPIENT, 0);

      successfulFetchMock.mockResolvedValue({
        json: async () => QUOTE_MOCK,
      } as Response);

      await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...TRANSACTION_META_MOCK,
            nestedTransactions: [
              { to: FACTORY_ADDRESS, data: createProxyData },
              { to: SAFE_ADDRESS, data: execTransactionData },
              { to: QUOTE_REQUEST_MOCK.targetTokenAddress, data: transferData },
            ],
          },
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      const [url] = successfulFetchMock.mock.calls[0];
      const params = new URL(url as string).searchParams;

      expect(params.get('recipient')).toBe(TRANSFER_RECIPIENT.toLowerCase());
      expect(getRequestBody().actions).toStrictEqual([
        {
          args: [
            {
              populateDynamically: false,
              value: ZERO_ADDRESS,
            },
            {
              populateDynamically: false,
              value: '0',
            },
            {
              populateDynamically: false,
              value: ZERO_ADDRESS,
            },
            {
              populateDynamically: false,
              value: ['27', CREATE_PROXY_R, CREATE_PROXY_S],
            },
          ],
          functionSignature:
            'function createProxy(address paymentToken, uint256 payment, address payable paymentReceiver, (uint8 v, bytes32 r, bytes32 s) createSig)',
          isNativeTransfer: false,
          target: FACTORY_ADDRESS,
          value: '0',
        },
        {
          args: [
            {
              populateDynamically: false,
              value: SAFE_TX_TARGET.toLowerCase(),
            },
            {
              populateDynamically: false,
              value: '0',
            },
            {
              populateDynamically: false,
              value: SAFE_TX_DATA,
            },
            {
              populateDynamically: false,
              value: '0',
            },
            {
              populateDynamically: false,
              value: '0',
            },
            {
              populateDynamically: false,
              value: '0',
            },
            {
              populateDynamically: false,
              value: '0',
            },
            {
              populateDynamically: false,
              value: ZERO_ADDRESS,
            },
            {
              populateDynamically: false,
              value: ZERO_ADDRESS,
            },
            {
              populateDynamically: false,
              value: SAFE_SIGNATURE_BYTES,
            },
          ],
          functionSignature:
            'function execTransaction(address to, uint256 value, bytes data, uint8 operation, uint256 safeTxGas, uint256 baseGas, uint256 gasPrice, address gasToken, address refundReceiver, bytes signatures)',
          isNativeTransfer: false,
          target: SAFE_ADDRESS,
          value: '0',
        },
      ]);
    });

    it('falls back to target token address for setup transfer actions without an explicit target', async () => {
      const createProxyData = buildCreateProxyData();
      const transferData = buildTransferData(TRANSFER_RECIPIENT, 0);

      successfulFetchMock.mockResolvedValue({
        json: async () => QUOTE_MOCK,
      } as Response);

      await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...TRANSACTION_META_MOCK,
            nestedTransactions: [
              { to: FACTORY_ADDRESS, data: createProxyData },
              { data: transferData },
            ],
          },
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      const body = getRequestBody();
      const [url] = successfulFetchMock.mock.calls[0];
      const params = new URL(url as string).searchParams;

      expect(params.get('recipient')).toBe(TRANSFER_RECIPIENT.toLowerCase());
      expect(body.actions).toHaveLength(1);
      expect(body.actions[0]).toMatchObject({
        functionSignature:
          'function createProxy(address paymentToken, uint256 payment, address payable paymentReceiver, (uint8 v, bytes32 r, bytes32 s) createSig)',
        target: FACTORY_ADDRESS,
      });
    });

    it('uses the first transfer in a batch as recipient and keeps later transfers as post-swap actions', async () => {
      const firstTransferRecipient =
        '0x1111111111111111111111111111111111111111' as Hex;
      const secondTransferRecipient =
        '0x2222222222222222222222222222222222222222' as Hex;
      const firstTransferData = buildTransferData(firstTransferRecipient, 0);
      const secondTransferData = buildTransferData(secondTransferRecipient, 0);

      successfulFetchMock.mockResolvedValue({
        json: async () => QUOTE_MOCK,
      } as Response);

      await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...TRANSACTION_META_MOCK,
            nestedTransactions: [
              {
                to: QUOTE_REQUEST_MOCK.targetTokenAddress,
                data: firstTransferData,
              },
              {
                to: QUOTE_REQUEST_MOCK.targetTokenAddress,
                data: secondTransferData,
              },
            ],
          },
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      const [url] = successfulFetchMock.mock.calls[0];
      const params = new URL(url as string).searchParams;

      expect(params.get('recipient')).toBe(
        firstTransferRecipient.toLowerCase(),
      );
      expect(getRequestBody().actions).toStrictEqual([
        {
          args: [
            {
              populateDynamically: false,
              value: secondTransferRecipient.toLowerCase(),
            },
            {
              balanceSourceToken: QUOTE_REQUEST_MOCK.targetTokenAddress,
              populateDynamically: true,
              value: '0',
            },
          ],
          functionSignature: 'function transfer(address to, uint256 value)',
          isNativeTransfer: false,
          target: QUOTE_REQUEST_MOCK.targetTokenAddress,
          value: '0',
        },
      ]);
    });

    it('uses from address when no destination calldata exists', async () => {
      successfulFetchMock.mockResolvedValue({
        json: async () => QUOTE_MOCK,
      } as Response);

      await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      const [url] = successfulFetchMock.mock.calls[0];
      const params = new URL(url as string).searchParams;

      expect(params.get('recipient')).toBe(FROM_MOCK);
      expect(getRequestBody().actions).toStrictEqual([]);
    });

    it('falls back to top-level setup calldata when no nested calldata exists', async () => {
      const createProxyData = buildCreateProxyData();

      successfulFetchMock.mockResolvedValue({
        json: async () => QUOTE_MOCK,
      } as Response);

      await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...TRANSACTION_META_MOCK,
            txParams: {
              from: FROM_MOCK,
              to: FACTORY_ADDRESS,
              data: createProxyData,
            },
          },
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      const [url] = successfulFetchMock.mock.calls[0];
      const params = new URL(url as string).searchParams;

      expect(params.get('recipient')).toBe(FROM_MOCK);
      expect(getRequestBody().actions).toStrictEqual([
        {
          args: [
            {
              populateDynamically: false,
              value: ZERO_ADDRESS,
            },
            {
              populateDynamically: false,
              value: '0',
            },
            {
              populateDynamically: false,
              value: ZERO_ADDRESS,
            },
            {
              populateDynamically: false,
              value: ['27', CREATE_PROXY_R, CREATE_PROXY_S],
            },
          ],
          functionSignature:
            'function createProxy(address paymentToken, uint256 payment, address payable paymentReceiver, (uint8 v, bytes32 r, bytes32 s) createSig)',
          isNativeTransfer: false,
          target: FACTORY_ADDRESS,
          value: '0',
        },
      ]);
    });

    it('throws for unsupported setup calldata', async () => {
      successfulFetchMock.mockResolvedValue({
        json: async () => QUOTE_MOCK,
      } as Response);

      await expect(
        getAcrossQuotes(
          buildStrategyRequest({
            messenger,
            transaction: {
              ...TRANSACTION_META_MOCK,
              nestedTransactions: [
                {
                  to: FACTORY_ADDRESS,
                  data: '0xdeadbeef',
                },
              ],
            },
            transactionData: TRANSACTION_DATA_MOCK,
          }),
        ),
      ).rejects.toThrow(/Destination selector: 0xdeadbeef/u);
    });

    it('throws when createProxy calldata is missing target', async () => {
      const createProxyData = buildCreateProxyData();

      successfulFetchMock.mockResolvedValue({
        json: async () => QUOTE_MOCK,
      } as Response);

      await expect(
        getAcrossQuotes(
          buildStrategyRequest({
            messenger,
            transaction: {
              ...TRANSACTION_META_MOCK,
              nestedTransactions: [{ data: createProxyData }],
            },
            transactionData: TRANSACTION_DATA_MOCK,
          }),
        ),
      ).rejects.toThrow(/Across only supports direct token transfers/u);
    });

    it('throws when execTransaction calldata is missing target', async () => {
      const execTransactionData = buildExecTransactionData();

      successfulFetchMock.mockResolvedValue({
        json: async () => QUOTE_MOCK,
      } as Response);

      await expect(
        getAcrossQuotes(
          buildStrategyRequest({
            messenger,
            transaction: {
              ...TRANSACTION_META_MOCK,
              nestedTransactions: [{ data: execTransactionData }],
            },
            transactionData: TRANSACTION_DATA_MOCK,
          }),
        ),
      ).rejects.toThrow(/Across only supports direct token transfers/u);
    });

    it('throws when destination flow is not transfer-style', async () => {
      await expect(
        getAcrossQuotes(
          buildStrategyRequest({
            messenger,
            transaction: {
              ...TRANSACTION_META_MOCK,
              txParams: {
                from: FROM_MOCK,
                data: '0xabc',
              },
            },
            transactionData: TRANSACTION_DATA_MOCK,
          }),
        ),
      ).rejects.toThrow(/Across only supports direct token transfers/u);
    });

    it('throws when txParams include authorization list', async () => {
      await expect(
        getAcrossQuotes(
          buildStrategyRequest({
            messenger,
            transaction: {
              ...TRANSACTION_META_MOCK,
              txParams: {
                from: FROM_MOCK,
                data: '0xabc',
                authorizationList: [{ address: '0xabc' }],
              },
            },
            transactionData: TRANSACTION_DATA_MOCK,
          }),
        ),
      ).rejects.toThrow(/Across does not support type-4\/EIP-7702/u);

      expect(successfulFetchMock).not.toHaveBeenCalled();
    });

    it('calculates dust from expected vs minimum output', async () => {
      successfulFetchMock.mockResolvedValue({
        json: async () => ({
          ...QUOTE_MOCK,
          expectedOutputAmount: '200',
          minOutputAmount: '150',
        }),
      } as Response);

      const result = await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(parseFloat(result[0].dust.usd)).toBeGreaterThan(0);
    });

    it('uses total fee as provider fee when provided', async () => {
      successfulFetchMock.mockResolvedValue({
        json: async () => ({
          ...QUOTE_MOCK,
          fees: {
            ...QUOTE_MOCK.fees,
            total: { amountUsd: '0.5' },
          },
        }),
      } as Response);

      const result = await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(result[0].fees.provider.usd).toBe('0.5');
      expect(result[0].fees.provider.fiat).toBe('1');
    });

    it('uses input-output delta when provider fee is not available', async () => {
      successfulFetchMock.mockResolvedValue({
        json: async () => ({
          ...QUOTE_MOCK,
          fees: {
            destinationGas: { amountUsd: '0.67' },
            originGas: { amountUsd: '0.45' },
          },
        }),
      } as Response);

      const result = await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(result[0].fees.provider.usd).toBe('1.9996');
      expect(result[0].fees.provider.fiat).toBe('3.9992');
    });

    it('uses zero provider fee when expected output is zero and total fee is missing', async () => {
      successfulFetchMock.mockResolvedValue({
        json: async () => ({
          ...QUOTE_MOCK,
          expectedOutputAmount: '0',
          fees: {
            destinationGas: { amountUsd: '0.67' },
            originGas: { amountUsd: '0.45' },
          },
          minOutputAmount: '150',
        }),
      } as Response);

      const result = await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(result[0].fees.provider.usd).toBe('0');
      expect(result[0].fees.provider.fiat).toBe('0');
      expect(result[0].dust.usd).toBe('0');
    });

    it('uses zero provider fee when expected output is worth more than input', async () => {
      successfulFetchMock.mockResolvedValue({
        json: async () => ({
          ...QUOTE_MOCK,
          expectedOutputAmount: '2000000',
          fees: {
            destinationGas: { amountUsd: '0.67' },
            originGas: { amountUsd: '0.45' },
          },
        }),
      } as Response);

      const result = await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(result[0].fees.provider.usd).toBe('0');
      expect(result[0].fees.provider.fiat).toBe('0');
    });

    it('uses a zero minimum output when the quote minimum is missing and the request has no minimum', async () => {
      const requestTransactionData: Partial<TransactionData> = {
        ...TRANSACTION_DATA_MOCK,
        isMaxAmount: true,
        tokens: [{ ...REQUIRED_TOKEN_MOCK, amountRaw: '0' }],
      };

      successfulFetchMock.mockResolvedValue({
        json: async () => ({
          ...QUOTE_MOCK,
          minOutputAmount: undefined,
        }),
      } as Response);

      const result = await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: requestTransactionData,
        }),
      );

      expect(result[0].dust.usd).toBe('0.0004');
    });

    it('uses zero for estimated duration when not provided', async () => {
      successfulFetchMock.mockResolvedValue({
        json: async () => ({
          ...QUOTE_MOCK,
          expectedFillTime: undefined,
        }),
      } as Response);

      const result = await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(result[0].estimatedDuration).toBe(0);
    });

    it('handles missing destination gas fee', async () => {
      successfulFetchMock.mockResolvedValue({
        json: async () => ({
          ...QUOTE_MOCK,
          fees: {
            total: { amountUsd: '1.23' },
          },
        }),
      } as Response);

      const result = await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(result[0].fees.targetNetwork.usd).toBe('0');
    });

    it('handles missing input amount', async () => {
      successfulFetchMock.mockResolvedValue({
        json: async () => ({
          ...QUOTE_MOCK,
          inputAmount: undefined,
        }),
      } as Response);

      const result = await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(result[0].sourceAmount.raw).toBe('0');
    });

    it('uses fallback gas estimate when estimation fails', async () => {
      getRemoteFeatureFlagControllerStateMock.mockReturnValue({
        ...getDefaultRemoteFeatureFlagControllerState(),
        remoteFeatureFlags: {
          confirmations_pay: {
            payStrategies: {
              across: {
                enabled: true,
                apiBase: 'https://test.across.to/api',
                fallbackGas: {
                  estimate: 111000,
                  max: 222000,
                },
              },
            },
          },
        },
      });

      estimateGasMock.mockRejectedValue(new Error('Gas estimation failed'));

      successfulFetchMock.mockResolvedValue({
        json: async () => QUOTE_MOCK,
      } as Response);

      const result = await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(result).toHaveLength(1);
      expect(calculateGasCostMock).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          gas: 111000,
        }),
      );
      expect(calculateGasCostMock).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          gas: 222000,
          isMax: true,
        }),
      );
    });

    it('uses source gas fee token pricing when native balance is insufficient', async () => {
      getTokenBalanceMock.mockReturnValue('0');
      isEIP7702ChainMock.mockReturnValue(true);
      getGasFeeTokensMock.mockResolvedValue([GAS_FEE_TOKEN_MOCK]);

      successfulFetchMock.mockResolvedValue({
        json: async () => QUOTE_MOCK,
      } as Response);

      const result = await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(getGasFeeTokensMock).toHaveBeenCalledWith({
        chainId: SOURCE_CHAIN_ID_MOCK,
        data: QUOTE_MOCK.swapTx.data,
        from: FROM_MOCK,
        to: QUOTE_MOCK.swapTx.to,
        value: '0x0',
      });
      expect(result[0].fees.isSourceGasFeeToken).toBe(true);
      expect(result[0].fees.sourceNetwork.max.raw).toBe('100');
      expect(result[0].fees.sourceNetwork.estimate.raw).toBe('100');
    });

    it('preserves authorization-list metadata when source gas fee token pricing is used', async () => {
      estimateGasBatchMock.mockResolvedValue({
        totalGasLimit: 51000,
        gasLimits: [51000],
        requiresAuthorizationList: true,
      });
      getTokenBalanceMock.mockReturnValue('0');
      isEIP7702ChainMock.mockReturnValue(true);
      getGasFeeTokensMock.mockResolvedValue([GAS_FEE_TOKEN_MOCK]);

      successfulFetchMock.mockResolvedValue({
        json: async () => ({
          ...QUOTE_MOCK,
          approvalTxns: [
            {
              chainId: 1,
              data: '0xaaaa' as Hex,
              to: '0x000000000000000000000000000000000000a001' as Hex,
              value: '0x1' as Hex,
            },
          ],
        }),
      } as Response);

      const result = await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(result[0].fees.isSourceGasFeeToken).toBe(true);
      expect(result[0].original.metamask.requiresAuthorizationList).toBe(true);
    });

    it('does not use source gas fee token pricing when gas station is disabled for the source chain', async () => {
      getRemoteFeatureFlagControllerStateMock.mockReturnValue({
        ...getDefaultRemoteFeatureFlagControllerState(),
        remoteFeatureFlags: {
          confirmations_pay: {
            payStrategies: {
              across: {
                enabled: true,
                apiBase: 'https://test.across.to/api',
              },
            },
            relayDisabledGasStationChains: [SOURCE_CHAIN_ID_MOCK],
          },
        },
      });
      getTokenBalanceMock.mockReturnValue('0');
      isEIP7702ChainMock.mockReturnValue(true);

      successfulFetchMock.mockResolvedValue({
        json: async () => QUOTE_MOCK,
      } as Response);

      const result = await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(getGasFeeTokensMock).not.toHaveBeenCalled();
      expect(result[0].fees.isSourceGasFeeToken).toBeUndefined();
      expect(result[0].fees.sourceNetwork.max.raw).toBe('1725000000000000000');
    });

    it('does not use source gas fee token pricing when gas station cannot price the source token', async () => {
      getTokenBalanceMock.mockReturnValue('0');
      isEIP7702ChainMock.mockReturnValue(true);
      getGasFeeTokensMock.mockResolvedValue([
        {
          ...GAS_FEE_TOKEN_MOCK,
          tokenAddress: '0xdifferent' as Hex,
        },
      ]);

      successfulFetchMock.mockResolvedValue({
        json: async () => QUOTE_MOCK,
      } as Response);

      const result = await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(getGasFeeTokensMock).toHaveBeenCalledTimes(1);
      expect(result[0].fees.isSourceGasFeeToken).toBeUndefined();
      expect(result[0].fees.sourceNetwork.max.raw).toBe('1725000000000000000');
    });

    it('includes approval gas costs and gas limits when approval transactions exist', async () => {
      estimateGasBatchMock.mockResolvedValue({
        totalGasLimit: 951000,
        gasLimits: [900000, 30000, 21000],
      });

      successfulFetchMock.mockResolvedValue({
        json: async () => ({
          ...QUOTE_MOCK,
          approvalTxns: [
            {
              chainId: 1,
              data: '0xaaaa' as Hex,
              to: '0x000000000000000000000000000000000000a001' as Hex,
              value: '0x1' as Hex,
            },
            {
              chainId: 1,
              data: '0xbbbb' as Hex,
              to: '0x000000000000000000000000000000000000a002' as Hex,
            },
          ],
        }),
      } as Response);

      const result = await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(calculateGasCostMock).toHaveBeenCalledTimes(6);
      expect(calculateGasCostMock).toHaveBeenCalledWith(
        expect.objectContaining({
          chainId: '0x1',
          gas: 900000,
        }),
      );
      expect(calculateGasCostMock).toHaveBeenCalledWith(
        expect.objectContaining({
          chainId: '0x1',
          gas: 30000,
        }),
      );
      expect(calculateGasCostMock).toHaveBeenCalledWith(
        expect.objectContaining({
          chainId: '0x1',
          gas: 21000,
        }),
      );
      expect(result[0].original.metamask.gasLimits).toStrictEqual([
        {
          estimate: 900000,
          max: 900000,
        },
        {
          estimate: 30000,
          max: 30000,
        },
        {
          estimate: 21000,
          max: 21000,
        },
      ]);
    });

    it('uses a combined batch gas limit when batch estimation returns a single gas limit', async () => {
      estimateGasBatchMock.mockResolvedValue({
        totalGasLimit: 51000,
        gasLimits: [51000],
        requiresAuthorizationList: true,
      });

      successfulFetchMock.mockResolvedValue({
        json: async () => ({
          ...QUOTE_MOCK,
          approvalTxns: [
            {
              chainId: 1,
              data: '0xaaaa' as Hex,
              to: '0x000000000000000000000000000000000000a001' as Hex,
              value: '0x1' as Hex,
            },
          ],
        }),
      } as Response);

      const result = await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(estimateGasBatchMock).toHaveBeenCalledWith({
        chainId: '0x1',
        from: FROM_MOCK,
        transactions: [
          expect.objectContaining({
            data: '0xaaaa',
            to: '0x000000000000000000000000000000000000a001',
            value: '0x1',
          }),
          expect.objectContaining({
            data: QUOTE_MOCK.swapTx.data,
            to: QUOTE_MOCK.swapTx.to,
          }),
        ],
      });
      expect(result[0].original.metamask.gasLimits).toStrictEqual([
        {
          estimate: 51000,
          max: 51000,
        },
      ]);
      expect(result[0].original.metamask.is7702).toBe(true);
      expect(result[0].original.metamask.requiresAuthorizationList).toBe(true);
      expect(calculateGasCostMock).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          chainId: '0x1',
          gas: 51000,
          maxFeePerGas: '0x1',
          maxPriorityFeePerGas: '0x1',
        }),
      );
      expect(calculateGasCostMock).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          chainId: '0x1',
          gas: 51000,
          isMax: true,
          maxFeePerGas: '0x1',
          maxPriorityFeePerGas: '0x1',
        }),
      );
    });

    it('omits requiresAuthorizationList when batch estimation does not include it', async () => {
      estimateGasBatchMock.mockResolvedValue({
        totalGasLimit: 51000,
        gasLimits: [51000],
      });

      successfulFetchMock.mockResolvedValue({
        json: async () => ({
          ...QUOTE_MOCK,
          approvalTxns: [
            {
              chainId: 1,
              data: '0xaaaa' as Hex,
              to: '0x000000000000000000000000000000000000a001' as Hex,
              value: '0x1' as Hex,
            },
          ],
        }),
      } as Response);

      const result = await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(result[0].original.metamask.is7702).toBe(true);
      expect(
        result[0].original.metamask.requiresAuthorizationList,
      ).toBeUndefined();
    });

    it('returns separate gas limits when account does not support 7702', async () => {
      estimateGasBatchMock.mockResolvedValue({
        totalGasLimit: 42000,
        gasLimits: [21000, 21000],
      });

      successfulFetchMock.mockResolvedValue({
        json: async () => ({
          ...QUOTE_MOCK,
          approvalTxns: [
            {
              chainId: 1,
              data: '0xaaaa' as Hex,
              to: '0x000000000000000000000000000000000000a001' as Hex,
              value: '0x1' as Hex,
            },
          ],
        }),
      } as Response);

      accountSupports7702Mock.mockReturnValue(false);

      const result = await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(result[0].original.metamask.is7702).toBe(false);
      expect(result[0].original.metamask.gasLimits).toHaveLength(2);
    });

    it('throws when the shared gas estimator marks a quote as 7702 without a combined gas limit', async () => {
      const estimateQuoteGasLimitsSpy = vi.spyOn(
        quoteGasUtils,
        'estimateQuoteGasLimits',
      );

      estimateQuoteGasLimitsSpy.mockResolvedValueOnce({
        gasLimits: [],
        is7702: true,
        totalGasEstimate: 0,
        totalGasLimit: 0,
        usedBatch: true,
      });

      successfulFetchMock.mockResolvedValue({
        json: async () => ({
          ...QUOTE_MOCK,
          approvalTxns: [
            {
              chainId: 1,
              data: '0xaaaa' as Hex,
              to: '0x000000000000000000000000000000000000a001' as Hex,
            },
          ],
        }),
      } as Response);

      await expect(
        getAcrossQuotes(
          buildStrategyRequest({
            messenger,
            transaction: TRANSACTION_META_MOCK,
            transactionData: TRANSACTION_DATA_MOCK,
          }),
        ),
      ).rejects.toThrow(
        'Failed to fetch Across quotes: Error: Across combined batch gas estimate missing',
      );

      estimateQuoteGasLimitsSpy.mockRestore();
    });

    it('throws when batch estimation fails for multiple transactions', async () => {
      estimateGasBatchMock.mockRejectedValue(
        new Error('Batch estimation failed'),
      );

      successfulFetchMock.mockResolvedValue({
        json: async () => ({
          ...QUOTE_MOCK,
          approvalTxns: [
            {
              chainId: 1,
              data: '0xaaaa' as Hex,
              to: '0x000000000000000000000000000000000000a001' as Hex,
              value: '0x1' as Hex,
            },
          ],
        }),
      } as Response);

      await expect(
        getAcrossQuotes(
          buildStrategyRequest({
            messenger,
            transaction: TRANSACTION_META_MOCK,
            transactionData: TRANSACTION_DATA_MOCK,
          }),
        ),
      ).rejects.toThrow(
        'Failed to fetch Across quotes: Error: Batch estimation failed',
      );

      expect(estimateGasBatchMock).toHaveBeenCalledTimes(1);
      expect(estimateGasMock).not.toHaveBeenCalled();
    });

    it('uses swapTx.gas from Across response when provided', async () => {
      successfulFetchMock.mockResolvedValue({
        json: async () => ({
          ...QUOTE_MOCK,
          swapTx: {
            ...QUOTE_MOCK.swapTx,
            gas: '0x6000',
          },
        }),
      } as Response);

      const result = await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(estimateGasMock).not.toHaveBeenCalled();
      expect(result[0].original.metamask.gasLimits).toStrictEqual([
        {
          estimate: 24576,
          max: 24576,
        },
      ]);
      expect(calculateGasCostMock).toHaveBeenCalledWith(
        expect.objectContaining({
          chainId: '0x1',
          gas: 24576,
        }),
      );
    });

    it('falls back to local swap gas estimate when swapTx.gas is invalid', async () => {
      successfulFetchMock.mockResolvedValue({
        json: async () => ({
          ...QUOTE_MOCK,
          swapTx: {
            ...QUOTE_MOCK.swapTx,
            gas: 'invalid',
          },
        }),
      } as Response);

      const result = await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(estimateGasMock).toHaveBeenCalledTimes(1);
      expect(result[0].original.metamask.gasLimits).toStrictEqual([
        {
          estimate: 21000,
          max: 21000,
        },
      ]);
    });

    it('falls back to the swap chain id when an approval transaction chain id is missing during cost calculation', async () => {
      const estimateQuoteGasLimitsSpy = vi.spyOn(
        quoteGasUtils,
        'estimateQuoteGasLimits',
      );
      const orderedTransactionsSpy = vi.spyOn(
        acrossTransactions,
        'getAcrossOrderedTransactions',
      );

      estimateQuoteGasLimitsSpy.mockResolvedValueOnce({
        gasLimits: [
          {
            estimate: 30000,
            max: 35000,
          },
          {
            estimate: 21000,
            max: 22000,
          },
        ],
        is7702: false,
        totalGasEstimate: 51000,
        totalGasLimit: 57000,
        usedBatch: false,
      });
      orderedTransactionsSpy.mockReturnValueOnce([
        {
          chainId: 1,
          data: '0xaaaa',
          kind: 'approval',
          to: '0x000000000000000000000000000000000000a001',
        },
        {
          ...QUOTE_MOCK.swapTx,
          kind: 'swap',
        },
      ]);

      successfulFetchMock.mockResolvedValue({
        json: async () => ({
          ...QUOTE_MOCK,
          approvalTxns: [
            {
              chainId: undefined,
              data: '0xaaaa' as Hex,
              to: '0x000000000000000000000000000000000000a001' as Hex,
            },
          ],
        }),
      } as Response);

      await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(calculateGasCostMock).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          chainId: '0x1',
          gas: 30000,
        }),
      );
      expect(calculateGasCostMock).toHaveBeenNthCalledWith(
        3,
        expect.objectContaining({
          chainId: '0x1',
          gas: 35000,
          isMax: true,
        }),
      );

      orderedTransactionsSpy.mockRestore();
      estimateQuoteGasLimitsSpy.mockRestore();
    });

    it('handles missing approval transactions in Across quote response', async () => {
      successfulFetchMock.mockResolvedValue({
        json: async () => ({
          ...QUOTE_MOCK,
          approvalTxns: undefined,
        }),
      } as Response);

      const result = await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(result[0].original.metamask.gasLimits).toStrictEqual([
        {
          estimate: 21000,
          max: 21000,
        },
      ]);
      expect(calculateGasCostMock).toHaveBeenCalledTimes(2);
    });

    it('applies gas buffer to estimated gas', async () => {
      getRemoteFeatureFlagControllerStateMock.mockReturnValue({
        ...getDefaultRemoteFeatureFlagControllerState(),
        remoteFeatureFlags: {
          confirmations_pay: {
            gasBuffer: {
              default: 1.5,
            },
            payStrategies: {
              across: { enabled: true },
            },
          },
        },
      });

      getGasBufferMock.mockReturnValue(1.5);

      estimateGasMock.mockResolvedValue({
        gas: '0x10000',
        simulationFails: undefined,
      });

      successfulFetchMock.mockResolvedValue({
        json: async () => QUOTE_MOCK,
      } as Response);

      const result = await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(result).toHaveLength(1);
    });

    it('handles missing expected output amount', async () => {
      successfulFetchMock.mockResolvedValue({
        json: async () => ({
          ...QUOTE_MOCK,
          expectedOutputAmount: undefined,
          fees: {
            destinationGas: { amountUsd: '0.67' },
            originGas: { amountUsd: '0.45' },
          },
          minOutputAmount: '150',
        }),
      } as Response);

      const result = await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(result[0].targetAmount.raw).toBe('150');
      expect(result[0].dust.usd).toBe('0');
      expect(result[0].fees.provider.usd).toBe('0');
      expect(result[0].fees.provider.fiat).toBe('0');
    });

    it('uses total provider fee when expected output is missing', async () => {
      successfulFetchMock.mockResolvedValue({
        json: async () => ({
          ...QUOTE_MOCK,
          expectedOutputAmount: undefined,
          fees: {
            ...QUOTE_MOCK.fees,
            total: { amountUsd: '0.5' },
          },
          minOutputAmount: '150',
        }),
      } as Response);

      const result = await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(result[0].fees.provider.usd).toBe('0.5');
      expect(result[0].fees.provider.fiat).toBe('1');
    });

    it('handles missing min output amount', async () => {
      successfulFetchMock.mockResolvedValue({
        json: async () => ({
          ...QUOTE_MOCK,
          expectedOutputAmount: undefined,
          minOutputAmount: undefined,
        }),
      } as Response);

      const result = await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(result[0].targetAmount.raw).toBe(
        QUOTE_REQUEST_MOCK.targetAmountMinimum,
      );
    });

    it('handles a zero target amount minimum for max amount requests', async () => {
      const requestTransactionData: Partial<TransactionData> = {
        ...TRANSACTION_DATA_MOCK,
        isMaxAmount: true,
        tokens: [{ ...REQUIRED_TOKEN_MOCK, amountRaw: '0' }],
      };

      successfulFetchMock.mockResolvedValue({
        json: async () => ({
          ...QUOTE_MOCK,
          expectedOutputAmount: undefined,
          minOutputAmount: undefined,
        }),
      } as Response);

      const result = await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: requestTransactionData,
        }),
      );

      expect(result[0].targetAmount.raw).toBe('0');
    });

    it('uses from address as recipient when no transfer data', async () => {
      successfulFetchMock.mockResolvedValue({
        json: async () => QUOTE_MOCK,
      } as Response);

      await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      const [url] = successfulFetchMock.mock.calls[0];
      const params = new URL(url as string).searchParams;

      expect(params.get('recipient')).toBe(FROM_MOCK);
    });

    it('throws when nested transactions mix a transfer with unsupported calldata', async () => {
      const transferData = buildTransferData(TRANSFER_RECIPIENT);

      successfulFetchMock.mockResolvedValue({
        json: async () => QUOTE_MOCK,
      } as Response);

      await expect(
        getAcrossQuotes(
          buildStrategyRequest({
            messenger,
            transaction: {
              ...TRANSACTION_META_MOCK,
              nestedTransactions: [{ data: transferData }, { data: '0xbeef' }],
              txParams: {
                from: FROM_MOCK,
                data: '0xabc',
              },
            },
            transactionData: TRANSACTION_DATA_MOCK,
          }),
        ),
      ).rejects.toThrow(/Across only supports direct token transfers/u);
    });

    it('uses txParams data when single nested transaction has no data', async () => {
      successfulFetchMock.mockResolvedValue({
        json: async () => QUOTE_MOCK,
      } as Response);

      await expect(
        getAcrossQuotes(
          buildStrategyRequest({
            messenger,
            transaction: {
              ...TRANSACTION_META_MOCK,
              nestedTransactions: [{ to: '0xabc' }],
              txParams: {
                from: FROM_MOCK,
                data: '0xdeadbeef',
              },
            },
            transactionData: TRANSACTION_DATA_MOCK,
          }),
        ),
      ).rejects.toThrow(/Destination selector: 0xdeadbeef/u);
    });

    it('omits slippage param when slippage is undefined', async () => {
      getSlippageMock.mockReturnValue(undefined as never);

      successfulFetchMock.mockResolvedValue({
        json: async () => QUOTE_MOCK,
      } as Response);

      await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      const [url] = successfulFetchMock.mock.calls[0];
      const params = new URL(url as string).searchParams;

      expect(params.has('slippage')).toBe(false);
    });

    it('throws when source token fiat rate not found', async () => {
      getTokenFiatRateMock.mockReturnValue(undefined);

      successfulFetchMock.mockResolvedValue({
        json: async () => QUOTE_MOCK,
      } as Response);

      await expect(
        getAcrossQuotes(
          buildStrategyRequest({
            messenger,
            transaction: TRANSACTION_META_MOCK,
            transactionData: TRANSACTION_DATA_MOCK,
          }),
        ),
      ).rejects.toThrow(/Failed to fetch Across quotes/u);
    });

    it('uses source fiat rate as fallback for target when not found', async () => {
      getTokenFiatRateMock
        .mockReturnValueOnce({
          usdRate: '2.0',
          fiatRate: '4.0',
        })
        .mockReturnValueOnce(undefined);

      successfulFetchMock.mockResolvedValue({
        json: async () => QUOTE_MOCK,
      } as Response);

      const result = await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(result).toHaveLength(1);
    });

    it('throws when nested transactions include unsupported calldata before a transfer', async () => {
      const transferData = buildTransferData(TRANSFER_RECIPIENT);

      successfulFetchMock.mockResolvedValue({
        json: async () => QUOTE_MOCK,
      } as Response);

      await expect(
        getAcrossQuotes(
          buildStrategyRequest({
            messenger,
            transaction: {
              ...TRANSACTION_META_MOCK,
              nestedTransactions: [{ data: '0xother' }, { data: transferData }],
              txParams: {
                from: FROM_MOCK,
                data: '0xnonTransferData',
              },
            },
            transactionData: TRANSACTION_DATA_MOCK,
          }),
        ),
      ).rejects.toThrow(/Across only supports direct token transfers/u);
    });

    it('handles nested transactions with undefined data', async () => {
      const transferData = buildTransferData(TRANSFER_RECIPIENT);

      successfulFetchMock.mockResolvedValue({
        json: async () => QUOTE_MOCK,
      } as Response);

      await getAcrossQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...TRANSACTION_META_MOCK,
            nestedTransactions: [{ to: '0xabc' }, { data: transferData }],
            txParams: {
              from: FROM_MOCK,
              data: '0xnonTransferData',
            },
          },
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      const [url] = successfulFetchMock.mock.calls[0];
      const params = new URL(url as string).searchParams;

      expect(params.get('recipient')).toBe(TRANSFER_RECIPIENT.toLowerCase());
    });

    it('throws for multi-nested non-transfer calldata when txParams data is empty', async () => {
      successfulFetchMock.mockResolvedValue({
        json: async () => QUOTE_MOCK,
      } as Response);

      await expect(
        getAcrossQuotes(
          buildStrategyRequest({
            messenger,
            transaction: {
              ...TRANSACTION_META_MOCK,
              nestedTransactions: [
                { data: '0xdeadbeef' },
                { data: '0xcafebabe' },
              ],
              txParams: {
                from: FROM_MOCK,
                data: undefined,
              },
            },
            transactionData: TRANSACTION_DATA_MOCK,
          }),
        ),
      ).rejects.toThrow(/Destination selector: 0xdeadbeef/u);
    });
  });
});
