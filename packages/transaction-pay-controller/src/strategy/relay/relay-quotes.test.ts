import type {
  AccountsControllerGetStateAction,
  AccountsControllerState,
} from '@metamask/accounts-controller';
import { toHex } from '@metamask/controller-utils';
import type { KeyringControllerGetStateAction } from '@metamask/keyring-controller';
import {
  TransactionType,
  generateEIP7702BatchTransaction,
} from '@metamask/transaction-controller';
import type {
  GasFeeToken,
  TransactionControllerEstimateGasBatchAction,
  TransactionControllerGetGasFeeTokensAction,
  TransactionMeta,
} from '@metamask/transaction-controller';
import type { Hex } from '@metamask/utils';
import { cloneDeep } from 'lodash-es';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockedFunction, MockInstance } from 'vitest';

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
  CHAIN_ID_POLYGON,
  NATIVE_TOKEN_ADDRESS,
  PaymentOverride,
  POLYGON_USDCE_ADDRESS,
} from '../../constants.js';
import type { TransactionPayControllerGetAmountDataAction } from '../../TransactionPayController-method-action-types.js';
import type {
  GetDelegationTransactionCallback,
  QuoteRequest,
  TransactionData,
  TransactionPaymentToken,
  TransactionPayRequiredToken,
  TransactionPaySourceAmount,
} from '../../types.js';
import { accountSupports7702 } from '../../utils/account.js';
import {
  DEFAULT_RELAY_ORIGIN_GAS_OVERHEAD,
  DEFAULT_RELAY_QUOTE_URL,
  DEFAULT_SLIPPAGE,
  isEIP7702Chain,
  isRelayExecuteEnabled,
  getGasBuffer,
  getSlippage,
} from '../../utils/feature-flags.js';
import { calculateGasCost, calculateGasFeeTokenCost } from '../../utils/gas.js';
import {
  buildCaipAssetType,
  getNativeToken,
  getTokenBalance,
  getTokenFiatRate,
  getTokenInfo,
} from '../../utils/token.js';
import { getRelayQuotes } from './relay-quotes.js';
import { validateRelayQuotes } from './relay-validation.js';
import type {
  RelayQuote,
  RelayQuoteRequest,
  RelayTransactionStep,
} from './types.js';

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
    'isEvmSourceAsset',
    'isNonEvmPaymentToken',
    'normalizeTokenAddress',
  ]),
);
vi.mock(import('../../utils/gas.js'), async (importOriginal) => ({
  ...(await importOriginal()),
  calculateGasCost: vi.fn(),
  calculateGasFeeTokenCost: vi.fn(),
}));
vi.mock(import('../../utils/feature-flags.js'), async (importOriginal) => ({
  ...(await importOriginal()),
  isEIP7702Chain: vi.fn(),
  isRelayExecuteEnabled: vi.fn(),
  getGasBuffer: vi.fn(),
  getSlippage: vi.fn(),
}));
vi.mock(import('./relay-validation.js'));

const FROM_MOCK = '0x1234567890123456789012345678901234567891' as Hex;
const OVERRIDE_ACCOUNT_ID_MOCK = 'override-account-id';
const OVERRIDE_ADDRESS_MOCK = '0xaa00000000000000000000000000000000000001';
const PAYER_ACCOUNT_ID_MOCK = 'payer-account-id';
const TRANSACTION_META_MOCK = {
  txParams: { from: FROM_MOCK },
} as TransactionMeta;
const PERPS_DEPOSIT_TRANSACTION_MOCK = {
  txParams: {
    from: FROM_MOCK,
    to: ARBITRUM_USDC_ADDRESS,
    // transfer(HL bridge, 1000000)
    data: '0xa9059cbb0000000000000000000000002df1c51e09aecf9cacb7bc98cb1742757f163df700000000000000000000000000000000000000000000000000000000000f4240',
  },
} as TransactionMeta;
const PREDICT_WITHDRAW_TRANSACTION_MOCK = {
  txParams: { from: FROM_MOCK },
  nestedTransactions: [{ type: TransactionType.predictWithdraw }],
} as TransactionMeta;
const TOKEN_TRANSFER_RECIPIENT_MOCK =
  '0x5678901234567890123456789012345678901234';
const NESTED_TRANSACTION_DATA_MOCK = '0xdef' as Hex;
const NETWORK_CLIENT_ID_MOCK = 'networkClientIdMock';
const CHAIN_ID_LINEA = '0xe708' as Hex;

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
  targetTokenAddress: '0x1234567890123456789012345678901234567890',
};

const PAYMENT_TOKEN_MOCK: TransactionPaymentToken = {
  ...STRATEGY_REQUEST_PAYMENT_TOKEN_MOCK,
  assetId: 'eip155:1/erc20:0xabc',
  balanceRaw: '10000000000000000000',
};

const REQUIRED_TOKEN_MOCK: TransactionPayRequiredToken = {
  ...STRATEGY_REQUEST_REQUIRED_TOKEN_MOCK,
  address: '0x1234567890123456789012345678901234567890',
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
  assetId: 'eip155:2/erc20:0x1234567890123456789012345678901234567890',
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

const STEP_MOCK: RelayTransactionStep = {
  id: 'deposit',
  requestId: '0x1',
  kind: 'transaction',
  items: [
    {
      check: {
        endpoint: '/test',
        method: 'GET',
      },
      data: {
        chainId: 1,
        data: '0x123',
        from: FROM_MOCK,
        gas: '21000',
        maxFeePerGas: '1000000000',
        maxPriorityFeePerGas: '2000000000',
        to: '0x2',
        value: '300000',
      },
      status: 'complete',
    },
  ],
};

const QUOTE_MOCK = {
  details: {
    currencyIn: {
      amount: '1240000000000000000',
      amountFormatted: '1.24',
      amountUsd: '1.24',
    },
    currencyOut: {
      amount: '100',
      amountFormatted: '1.0',
      amountUsd: '1.23',
      currency: {
        decimals: 2,
      },
      minimumAmount: '125',
    },
    timeEstimate: 300,
    totalImpact: {
      usd: '1.11',
    },
  },
  fees: {
    relayer: {
      amountUsd: '1.11',
    },
  },
  metamask: {
    gasLimits: [21000],
    is7702: false,
  },
  steps: [STEP_MOCK],
} as RelayQuote & { steps: RelayTransactionStep[] };

const DELEGATION_RESULT_MOCK = {
  authorizationList: [
    {
      chainId: '0x1',
      nonce: '0x2',
      yParity: '0x1',
    },
  ],
  data: '0x111' as Hex,
  to: '0x222' as Hex,
  value: '0x333' as Hex,
} as Awaited<ReturnType<GetDelegationTransactionCallback>>;

const GAS_FEE_TOKEN_MOCK = {
  amount: toHex(1230000),
  gas: toHex(21000),
  tokenAddress: '0xabc' as Hex,
} as GasFeeToken;

const TOKEN_TRANSFER_DATA_MOCK =
  '0xa9059cbb0000000000000000000000005678901234567890123456789012345678901234000000000000000000000000000000000000000000000000000000000000007b' as Hex;

describe('Relay Quotes Utils', () => {
  const accountSupports7702Mock = vi.mocked(accountSupports7702);
  let successfulFetchMock: MockInstance;
  const getTokenFiatRateMock = vi.mocked(getTokenFiatRate);
  const calculateGasCostMock = vi.mocked(calculateGasCost);
  const calculateGasFeeTokenCostMock = vi.mocked(calculateGasFeeTokenCost);
  const getNativeTokenMock = vi.mocked(getNativeToken);
  const getTokenBalanceMock = vi.mocked(getTokenBalance);
  const isEIP7702ChainMock = vi.mocked(isEIP7702Chain);
  const isRelayExecuteEnabledMock = vi.mocked(isRelayExecuteEnabled);
  const getGasBufferMock = vi.mocked(getGasBuffer);
  const getSlippageMock = vi.mocked(getSlippage);
  const getAmountDataMock: MockedFunction<
    TransactionPayControllerGetAmountDataAction['handler']
  > = vi.fn();

  const {
    messenger,
    estimateGasMock,
    estimateGasBatchMock,
    findNetworkClientIdByChainIdMock,
    getAccountsControllerStateMock: accountsControllerStateMock,
    getControllerStateMock,
    getDelegationTransactionMock,
    getGasFeeTokensMock,
    getKeyringControllerStateMock,
    getPaymentOverrideDataMock,
    getRemoteFeatureFlagControllerStateMock,
    polymarketGetDepositWalletAddressMock,
  } = getMessengerMock();

  // The destructure above widens the mocks to `any`. Re-type the keyring mock
  // so new assertions do not add `no-unsafe-call` violations to this file.
  const keyringStateMock = getKeyringControllerStateMock as MockedFunction<
    KeyringControllerGetStateAction['handler']
  >;
  const gasBatchMock = estimateGasBatchMock as MockedFunction<
    TransactionControllerEstimateGasBatchAction['handler']
  >;
  const gasFeeTokensMock = getGasFeeTokensMock as MockedFunction<
    TransactionControllerGetGasFeeTokensAction['handler']
  >;
  const getAccountsControllerStateMock =
    accountsControllerStateMock as MockedFunction<
      AccountsControllerGetStateAction['handler']
    >;

  messenger.registerActionHandler(
    'TransactionPayController:getAmountData',
    getAmountDataMock,
  );

  beforeEach(() => {
    vi.resetAllMocks();

    accountSupports7702Mock.mockReturnValue(true);

    successfulFetchMock = vi.spyOn(global, 'fetch');

    getAccountsControllerStateMock.mockReturnValue({
      accountIdByAddress: {},
      internalAccounts: {
        accounts: {
          [OVERRIDE_ACCOUNT_ID_MOCK]: {
            address: OVERRIDE_ADDRESS_MOCK,
            scopes: ['eip155:0'],
          },
          [PAYER_ACCOUNT_ID_MOCK]: {
            address: FROM_MOCK,
            scopes: ['eip155:0'],
          },
        },
        selectedAccount: PAYER_ACCOUNT_ID_MOCK,
      },
    } as unknown as AccountsControllerState);

    getKeyringControllerStateMock.mockReturnValue({
      isUnlocked: true,
      keyrings: [
        {
          type: 'HD Key Tree',
          accounts: ['0x1234567890123456789012345678901234567891'],
          metadata: { id: 'hd-keyring', name: 'HD Key Tree' },
        },
      ],
    });

    getTokenFiatRateMock.mockReturnValue({
      usdRate: '2.0',
      fiatRate: '4.0',
    });

    calculateGasCostMock.mockReturnValue({
      fiat: '4.56',
      human: '1.725',
      raw: '1725000000000000',
      usd: '3.45',
    });

    calculateGasFeeTokenCostMock.mockReturnValue({
      fiat: '5.56',
      human: '2.725',
      raw: '2725000000000000',
      usd: '4.45',
    });

    getRemoteFeatureFlagControllerStateMock.mockReturnValue({
      ...getDefaultRemoteFeatureFlagControllerState(),
    });

    getNativeTokenMock.mockReturnValue(NATIVE_TOKEN_ADDRESS);
    isEIP7702ChainMock.mockReturnValue(true);
    isRelayExecuteEnabledMock.mockReturnValue(false);
    getGasBufferMock.mockReturnValue(1.0);
    getSlippageMock.mockReturnValue(DEFAULT_SLIPPAGE);
    getDelegationTransactionMock.mockResolvedValue(DELEGATION_RESULT_MOCK);
    getGasFeeTokensMock.mockResolvedValue([]);
    findNetworkClientIdByChainIdMock.mockReturnValue(NETWORK_CLIENT_ID_MOCK);
  });

  afterEach(() => {
    successfulFetchMock.mockRestore();
  });

  describe('getRelayQuotes', () => {
    it('checks 7702 support for the account sending the quote', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      await getRelayQuotes(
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

    it('pays an ordinary Money Account withdrawal to the selected receiving account', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...TRANSACTION_META_MOCK,
            nestedTransactions: [{ data: TOKEN_TRANSFER_DATA_MOCK }],
          },
          transactionData: POST_QUOTE_TRANSACTION_DATA_MOCK,
        }),
      );

      const body = JSON.parse(
        successfulFetchMock.mock.calls[0][1]?.body as string,
      );
      expect(body.recipient).toBe(FROM_MOCK);
      expect(body.txs).toBeUndefined();
      expect(getPaymentOverrideDataMock).not.toHaveBeenCalled();
    });

    it('defaults atomic deposits to the execution account rather than the payer', async () => {
      const executionAccount = '0xaaaa000000000000000000000000000000000001';
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...TRANSACTION_META_MOCK,
            nestedTransactions: [{ data: NESTED_TRANSACTION_DATA_MOCK }],
            txParams: { from: executionAccount },
          },
          transactionData: {
            ...TRANSACTION_DATA_MOCK,
            accountOverride: PAYER_ACCOUNT_ID_MOCK,
          },
        }),
      );

      const body = JSON.parse(
        successfulFetchMock.mock.calls[0][1]?.body as string,
      );
      expect(body.recipient).toBe(executionAccount);
      expect(body.txs[0].data).toContain(executionAccount.slice(2));
    });

    it('returns quotes from Relay', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      const result = await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(result).toStrictEqual([
        expect.objectContaining({
          original: QUOTE_MOCK,
        }),
      ]);
    });

    it('sends request to Relay', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(successfulFetchMock).toHaveBeenCalledWith(
        DEFAULT_RELAY_QUOTE_URL,
        expect.anything(),
      );

      const body = JSON.parse(
        successfulFetchMock.mock.calls[0][1]?.body as string,
      );

      expect(body).toStrictEqual(
        expect.objectContaining({
          amount: QUOTE_REQUEST_MOCK.sourceTokenAmount,
          destinationChainId: 2,
          destinationCurrency: QUOTE_REQUEST_MOCK.targetTokenAddress,
          originChainId: 1,
          originCurrency: SOURCE_TOKEN_ADDRESS_MOCK,
          recipient: QUOTE_REQUEST_MOCK.from,
          tradeType: 'EXACT_INPUT',
          user: QUOTE_REQUEST_MOCK.from,
        }),
      );

      expect(body.originGasOverhead).toBeUndefined();
      expect(body.metamask).toStrictEqual({ executeVersion: 2 });
    });

    it('includes originGasOverhead when relay execute is enabled on EIP-7702 chain', async () => {
      isRelayExecuteEnabledMock.mockReturnValue(true);

      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      const body = JSON.parse(
        successfulFetchMock.mock.calls[0][1]?.body as string,
      );

      expect(body.originGasOverhead).toBe(DEFAULT_RELAY_ORIGIN_GAS_OVERHEAD);
      expect(body.metamask).toStrictEqual({ executeVersion: 2 });
    });

    it('omits originGasOverhead when relay execute is enabled but chain does not support EIP-7702', async () => {
      isRelayExecuteEnabledMock.mockReturnValue(true);
      isEIP7702ChainMock.mockReturnValue(false);

      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      const body = JSON.parse(
        successfulFetchMock.mock.calls[0][1]?.body as string,
      );

      expect(body.originGasOverhead).toBeUndefined();
    });

    it('omits originGasOverhead when account does not support 7702 even on EIP-7702 chain with relay execute enabled', async () => {
      isRelayExecuteEnabledMock.mockReturnValue(true);

      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      accountSupports7702Mock.mockReturnValue(false);

      await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      const body = JSON.parse(
        successfulFetchMock.mock.calls[0][1]?.body as string,
      );

      expect(body.originGasOverhead).toBeUndefined();
    });

    it('sends request with EXACT_INPUT trade type when isMaxAmount is true', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      const result = await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: { ...TRANSACTION_DATA_MOCK, isMaxAmount: true },
        }),
      );

      expect(result[0].isInputBased).toBe(true);
      expect(result[0].request).toStrictEqual({
        ...QUOTE_REQUEST_MOCK,
        atomic: undefined,
        isMaxAmount: true,
        paymentOverride: undefined,
        recipient: FROM_MOCK,
        refundTo: undefined,
      });

      const body = JSON.parse(
        successfulFetchMock.mock.calls[0][1]?.body as string,
      );

      expect(body).toStrictEqual(
        expect.objectContaining({
          amount: QUOTE_REQUEST_MOCK.sourceTokenAmount,
          tradeType: 'EXACT_INPUT',
        }),
      );
    });

    it('returns gasless max quote without transaction steps', async () => {
      const quoteMock = cloneDeep(QUOTE_MOCK);
      quoteMock.metamask.isExecute = true;
      quoteMock.steps = [];

      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => quoteMock,
      });

      const result = await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: { ...TRANSACTION_DATA_MOCK, isMaxAmount: true },
        }),
      );

      expect(result).toHaveLength(1);
      expect(successfulFetchMock).toHaveBeenCalledTimes(1);
    });

    it('sends request with EXACT_INPUT trade type for token transfers', async () => {
      const quoteMock = cloneDeep(QUOTE_MOCK);
      quoteMock.details.currencyOut.minimumAmount = '100';

      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => quoteMock,
      });

      const result = await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...TRANSACTION_META_MOCK,
            txParams: { from: FROM_MOCK, data: TOKEN_TRANSFER_DATA_MOCK },
            type: TransactionType.simpleSend,
          },
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      const body = JSON.parse(
        successfulFetchMock.mock.calls[0][1]?.body as string,
      );

      expect(body).toStrictEqual(
        expect.objectContaining({
          amount: QUOTE_REQUEST_MOCK.sourceTokenAmount,
          tradeType: 'EXACT_INPUT',
        }),
      );
      expect(result[0].dust).toStrictEqual({ fiat: '0', usd: '0' });
    });

    it('sends a true exact output request to the transfer recipient when isTrueExactOutput is set', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      const result = await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...TRANSACTION_META_MOCK,
            txParams: {
              data: TOKEN_TRANSFER_DATA_MOCK,
              from: FROM_MOCK,
            },
            type: TransactionType.simpleSend,
          },
          transactionData: {
            ...TRANSACTION_DATA_MOCK,
            isTrueExactOutput: true,
          },
        }),
      );

      const [, init] = successfulFetchMock.mock.calls[0] as [
        string,
        RequestInit,
      ];
      const body = JSON.parse(init.body as string) as RelayQuoteRequest;

      expect(body).toStrictEqual(
        expect.objectContaining({
          amount: QUOTE_REQUEST_MOCK.targetAmountMinimum,
          enableTrueExactOutput: true,
          tradeType: 'EXACT_OUTPUT',
        }),
      );
      expect(body.txs).toBeUndefined();
      expect(result[0].isInputBased).toBe(false);
      expect(result[0].dust).toStrictEqual({ fiat: '0', usd: '0' });
    });

    it('omits enableTrueExactOutput when isTrueExactOutput is not set', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      const [, init] = successfulFetchMock.mock.calls[0] as [
        string,
        RequestInit,
      ];
      const body = JSON.parse(init.body as string) as RelayQuoteRequest;

      expect(body).not.toHaveProperty('enableTrueExactOutput');
    });

    it('sends request with EXACT_INPUT trade type for nested token transfers', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...TRANSACTION_META_MOCK,
            nestedTransactions: [
              {
                data: TOKEN_TRANSFER_DATA_MOCK,
                type: TransactionType.simpleSend,
              },
            ],
            type: TransactionType.batch,
          },
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      const body = JSON.parse(
        successfulFetchMock.mock.calls[0][1]?.body as string,
      );

      expect(body).toStrictEqual(
        expect.objectContaining({
          amount: QUOTE_REQUEST_MOCK.sourceTokenAmount,
          tradeType: 'EXACT_INPUT',
        }),
      );
    });

    it('skips transaction embedding when isMaxAmount is true and atomic is false', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...TRANSACTION_META_MOCK,
            txParams: {
              ...TRANSACTION_META_MOCK.txParams,
              data: '0xabc',
            },
          },
          transactionData: {
            ...TRANSACTION_DATA_MOCK,
            atomic: false,
            isMaxAmount: true,
          },
        }),
      );

      expect(successfulFetchMock).toHaveBeenCalledTimes(1);

      const body = JSON.parse(
        successfulFetchMock.mock.calls[0][1]?.body as string,
      );

      expect(body.tradeType).toBe('EXACT_INPUT');
      expect(body.txs).toBeUndefined();
    });

    it('includes transactions in request', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...TRANSACTION_META_MOCK,
            txParams: {
              ...TRANSACTION_META_MOCK.txParams,
              data: '0xabc',
            },
          },
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      const body = JSON.parse(
        successfulFetchMock.mock.calls[0][1]?.body as string,
      );

      expect(body).toStrictEqual(
        expect.objectContaining({
          amount: QUOTE_REQUEST_MOCK.targetAmountMinimum,
          authorizationList: [
            {
              chainId: 1,
              nonce: 2,
              yParity: 1,
            },
          ],
          tradeType: 'EXACT_OUTPUT',
          txs: [
            {
              to: QUOTE_REQUEST_MOCK.targetTokenAddress,
              data: '0xa9059cbb0000000000000000000000001234567890123456789012345678901234567891000000000000000000000000000000000000000000000000000000000000007b',
              value: '0x0',
            },
            {
              to: DELEGATION_RESULT_MOCK.to,
              data: DELEGATION_RESULT_MOCK.data,
              value: DELEGATION_RESULT_MOCK.value,
            },
          ],
        }),
      );
    });

    it.each([
      ['an explicit atomic hint', true],
      ['no atomic hint', undefined],
    ] as const)(
      'keeps a non-max quote non-atomic when the signing keyring requires MFA given %s',
      async (_title, atomic) => {
        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => QUOTE_MOCK,
        });
        keyringStateMock.mockReturnValue({
          isUnlocked: true,
          keyrings: [
            {
              type: 'MPC Money Keyring',
              accounts: [TRANSACTION_META_MOCK.txParams.from],
              metadata: { id: 'mpc-money-keyring', name: 'MPC Money Keyring' },
            },
          ],
        });

        const result = await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: {
              ...TRANSACTION_META_MOCK,
              txParams: {
                ...TRANSACTION_META_MOCK.txParams,
                data: '0xabc',
              },
            },
            transactionData: { ...TRANSACTION_DATA_MOCK, atomic },
          }),
        );

        const [, requestInit] = successfulFetchMock.mock.calls[0] as [
          unknown,
          RequestInit | undefined,
        ];
        const body = JSON.parse(requestInit?.body as string) as {
          txs?: unknown;
        };

        expect(body.txs).toBeUndefined();
        expect(result[0].request.atomic).toBe(false);
      },
    );

    it('funds the delegator (transaction.txParams.from) rather than request.from when they differ', async () => {
      const delegatorAddress =
        '0xabcdef0000000000000000000000000000000001' as Hex;

      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...TRANSACTION_META_MOCK,
            txParams: {
              from: delegatorAddress,
              data: '0xabc',
            },
          },
          transactionData: {
            ...TRANSACTION_DATA_MOCK,
            accountOverride: PAYER_ACCOUNT_ID_MOCK,
          },
        }),
      );

      const body = JSON.parse(
        successfulFetchMock.mock.calls[0][1]?.body as string,
      );

      expect(body.txs[0]).toStrictEqual({
        to: QUOTE_REQUEST_MOCK.targetTokenAddress,
        data: '0xa9059cbb000000000000000000000000abcdef0000000000000000000000000000000001000000000000000000000000000000000000000000000000000000000000007b',
        value: '0x0',
      });
    });

    it('includes request in quote', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      const result = await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(result[0].original.request).toStrictEqual({
        amount: QUOTE_REQUEST_MOCK.sourceTokenAmount,
        destinationChainId: 2,
        destinationCurrency: QUOTE_REQUEST_MOCK.targetTokenAddress,
        metamask: { executeVersion: 2 },
        originChainId: 1,
        originCurrency: SOURCE_TOKEN_ADDRESS_MOCK,
        recipient: QUOTE_REQUEST_MOCK.from,
        slippageTolerance: '50',
        tradeType: 'EXACT_INPUT',
        user: QUOTE_REQUEST_MOCK.from,
      });
    });

    it('includes the quote request in the quote', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      const result = await getRelayQuotes(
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
        recipient: FROM_MOCK,
        refundTo: undefined,
      });
    });

    it('includes the post-quote request in the quote', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      const result = await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: {
            ...POST_QUOTE_TRANSACTION_DATA_MOCK,
            accountOverride: OVERRIDE_ACCOUNT_ID_MOCK,
          },
        }),
      );

      expect(result[0].request).toStrictEqual({
        ...QUOTE_REQUEST_MOCK,
        accountOverride: OVERRIDE_ADDRESS_MOCK,
        atomic: undefined,
        isHyperliquidSource: undefined,
        isMaxAmount: false,
        isPolymarketDepositWallet: undefined,
        isPostQuote: true,
        paymentOverride: undefined,
        recipient: OVERRIDE_ADDRESS_MOCK,
        refundTo: undefined,
        targetAmountMinimum: '0',
      });
    });

    it('skips delegation for token transfers', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...TRANSACTION_META_MOCK,
            txParams: { from: FROM_MOCK, data: TOKEN_TRANSFER_DATA_MOCK },
          },
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(getDelegationTransactionMock).not.toHaveBeenCalled();
    });

    it.each([false, true])(
      'extracts recipient from token transfer with isMaxAmount %s',
      async (isMaxAmount) => {
        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => QUOTE_MOCK,
        });

        await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: {
              ...TRANSACTION_META_MOCK,
              txParams: { from: FROM_MOCK, data: TOKEN_TRANSFER_DATA_MOCK },
            },
            transactionData: { ...TRANSACTION_DATA_MOCK, isMaxAmount },
          }),
        );

        const body = JSON.parse(
          successfulFetchMock.mock.calls[0][1]?.body as string,
        );

        expect(body.recipient).toBe(
          TOKEN_TRANSFER_RECIPIENT_MOCK.toLowerCase(),
        );
      },
    );

    it('includes transactions from nested transactions', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...TRANSACTION_META_MOCK,
            nestedTransactions: [
              {
                data: NESTED_TRANSACTION_DATA_MOCK,
              },
            ],
            txParams: {
              ...TRANSACTION_META_MOCK.txParams,
              data: '0xabc',
            },
          },
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      const body = JSON.parse(
        successfulFetchMock.mock.calls[0][1]?.body as string,
      );

      expect(body).toStrictEqual(
        expect.objectContaining({
          authorizationList: [
            {
              chainId: 1,
              nonce: 2,
              yParity: 1,
            },
          ],
          recipient: QUOTE_REQUEST_MOCK.from,
          tradeType: 'EXACT_OUTPUT',
          txs: [
            {
              to: QUOTE_REQUEST_MOCK.targetTokenAddress,
              data: '0xa9059cbb0000000000000000000000001234567890123456789012345678901234567891000000000000000000000000000000000000000000000000000000000000007b',
              value: '0x0',
            },
            {
              to: DELEGATION_RESULT_MOCK.to,
              data: DELEGATION_RESULT_MOCK.data,
              value: DELEGATION_RESULT_MOCK.value,
            },
          ],
        }),
      );
    });

    it('skips delegation for token transfers in nested transactions', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...TRANSACTION_META_MOCK,
            nestedTransactions: [
              {
                data: TOKEN_TRANSFER_DATA_MOCK,
              },
            ],
            txParams: {
              ...TRANSACTION_META_MOCK.txParams,
              data: '0xabc',
            },
          },
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(getDelegationTransactionMock).not.toHaveBeenCalled();
    });

    it('extracts recipient from token transfer in nested transactions', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...TRANSACTION_META_MOCK,
            nestedTransactions: [
              {
                data: TOKEN_TRANSFER_DATA_MOCK,
              },
            ],
            txParams: {
              ...TRANSACTION_META_MOCK.txParams,
              data: '0xabc',
            },
          },
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      const body = JSON.parse(
        successfulFetchMock.mock.calls[0][1]?.body as string,
      );

      expect(body.recipient).toBe(TOKEN_TRANSFER_RECIPIENT_MOCK.toLowerCase());
    });

    it('extracts recipient and sets refundTo to sender when nested transactions include token transfer with delegation', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...TRANSACTION_META_MOCK,
            nestedTransactions: [
              {
                data: NESTED_TRANSACTION_DATA_MOCK,
              },
              {
                data: TOKEN_TRANSFER_DATA_MOCK,
              },
            ],
            txParams: {
              ...TRANSACTION_META_MOCK.txParams,
              data: '0xabc',
            },
          },
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      const body = JSON.parse(
        successfulFetchMock.mock.calls[0][1]?.body as string,
      );

      expect(body.recipient).toBe(TOKEN_TRANSFER_RECIPIENT_MOCK);
      expect(body.refundTo).toBe(QUOTE_REQUEST_MOCK.from);
    });

    it('skips delegation for Hypercore deposits', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...TRANSACTION_META_MOCK,
            txParams: {
              ...TRANSACTION_META_MOCK.txParams,
              data: '0xabc',
            },
          },
          transactionData: {
            ...TRANSACTION_DATA_MOCK,
            tokens: [{ ...REQUIRED_TOKEN_MOCK, chainId: CHAIN_ID_HYPERCORE }],
          },
        }),
      );

      expect(getDelegationTransactionMock).not.toHaveBeenCalled();
    });

    it('does not extract recipient for Hypercore deposits with token transfer signature', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...TRANSACTION_META_MOCK,
            txParams: {
              data: TOKEN_TRANSFER_DATA_MOCK,
              from: FROM_MOCK,
            },
          },
          transactionData: {
            ...TRANSACTION_DATA_MOCK,
            tokens: [{ ...REQUIRED_TOKEN_MOCK, chainId: CHAIN_ID_HYPERCORE }],
          },
        }),
      );

      const body = JSON.parse(
        successfulFetchMock.mock.calls[0][1]?.body as string,
      );

      expect(body.recipient).toBe(QUOTE_REQUEST_MOCK.from);
    });

    it('sends request to url from feature flag', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      const relayQuoteUrl = 'https://test.com/quote';

      isEIP7702ChainMock.mockReturnValue(false);

      getRemoteFeatureFlagControllerStateMock.mockReturnValue({
        ...getDefaultRemoteFeatureFlagControllerState(),
        remoteFeatureFlags: {
          confirmations_pay: {
            relayQuoteUrl,
          },
        },
      });

      await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(successfulFetchMock).toHaveBeenCalledWith(
        relayQuoteUrl,
        expect.anything(),
      );
    });

    it('ignores gas fee token requests (target=0 and source=0)', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: {
            ...TRANSACTION_DATA_MOCK,
            sourceAmounts: [{ ...SOURCE_AMOUNT_MOCK, sourceAmountRaw: '0' }],
            tokens: [{ ...REQUIRED_TOKEN_MOCK, amountRaw: '0' }],
          },
        }),
      );

      expect(successfulFetchMock).not.toHaveBeenCalled();
    });

    it('processes post-quote requests', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: POST_QUOTE_TRANSACTION_DATA_MOCK,
        }),
      );

      expect(successfulFetchMock).toHaveBeenCalled();

      const body = JSON.parse(
        successfulFetchMock.mock.calls[0][1]?.body as string,
      );

      expect(body.tradeType).toBe('EXACT_INPUT');
      expect(body.amount).toBe(QUOTE_REQUEST_MOCK.sourceTokenAmount);
    });

    it('ignores isTrueExactOutput for post-quote requests', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      const result = await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: {
            ...POST_QUOTE_TRANSACTION_DATA_MOCK,
            isTrueExactOutput: true,
          },
        }),
      );

      const [, init] = successfulFetchMock.mock.calls[0] as [
        string,
        RequestInit,
      ];
      const body = JSON.parse(init.body as string) as RelayQuoteRequest;

      expect(body.enableTrueExactOutput).toBeUndefined();
      expect(body.tradeType).toBe('EXACT_INPUT');
      expect(result[0].request.isTrueExactOutput).toBeUndefined();
    });

    it('ignores isHyperliquidSource for standard requests with an EVM payment token', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      const result = await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: {
            ...TRANSACTION_DATA_MOCK,
            isHyperliquidSource: true,
          },
        }),
      );

      const [, init] = successfulFetchMock.mock.calls[0] as [
        string,
        RequestInit,
      ];
      const body = JSON.parse(init.body as string) as RelayQuoteRequest;

      expect(body.originChainId).toBe(parseInt(SOURCE_CHAIN_ID_MOCK, 16));
      expect(body.originCurrency).toBe(SOURCE_TOKEN_ADDRESS_MOCK);
      expect(result[0].request.isHyperliquidSource).toBeUndefined();
    });

    it('sets refundTo in request body for post-quote when provided', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      const refundTo = '0xsafe000000000000000000000000000000000001' as Hex;

      await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: { ...POST_QUOTE_TRANSACTION_DATA_MOCK, refundTo },
        }),
      );

      const body = JSON.parse(
        successfulFetchMock.mock.calls[0][1]?.body as string,
      );

      expect(body.refundTo).toBe(refundTo);
    });

    it('does not set refundTo in request body for post-quote when not provided', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: POST_QUOTE_TRANSACTION_DATA_MOCK,
        }),
      );

      const body = JSON.parse(
        successfulFetchMock.mock.calls[0][1]?.body as string,
      );

      expect(body.refundTo).toBeUndefined();
    });

    it('includes original transaction in batch gas estimation for post-quote', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      estimateGasBatchMock.mockResolvedValue({
        gasLimits: [100000],
        totalGasEstimate: 100000,
        totalGasLimit: 100000,
      });

      const postQuoteTransaction = {
        ...TRANSACTION_META_MOCK,
        chainId: '0x1' as Hex,
        txParams: {
          from: FROM_MOCK,
          to: '0x9',
          data: '0xaaa',
          gas: '79000',
          value: '0',
        },
      } as TransactionMeta;

      await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: postQuoteTransaction,
          transactionData: POST_QUOTE_TRANSACTION_DATA_MOCK,
        }),
      );

      expect(estimateGasBatchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          transactions: expect.arrayContaining([
            expect.objectContaining({ data: '0xaaa' }),
          ]),
        }),
      );
    });

    it('returns combined 7702 gas limit for post-quote with original tx', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      getGasBufferMock.mockReturnValue(1);

      estimateGasBatchMock.mockResolvedValue({
        gasLimits: [100000],
        totalGasEstimate: 100000,
        totalGasLimit: 100000,
      });

      const result = await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...TRANSACTION_META_MOCK,
            chainId: '0x1',
            txParams: {
              from: FROM_MOCK,
              to: '0x9',
              data: '0xaaa',
              gas: '0x13498',
              value: '0',
            },
          },
          transactionData: POST_QUOTE_TRANSACTION_DATA_MOCK,
        }),
      );

      expect(result[0].original.metamask.gasLimits).toStrictEqual([100000]);
      expect(result[0].original.metamask.is7702).toBe(true);
    });

    it('prefers nestedTransactions gas over txParams.gas for post-quote batch estimation', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      getGasBufferMock.mockReturnValue(1);

      estimateGasBatchMock.mockResolvedValue({
        gasLimits: [71000],
        totalGasEstimate: 71000,
        totalGasLimit: 71000,
      });

      const result = await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...TRANSACTION_META_MOCK,
            chainId: '0x1',
            txParams: {
              from: FROM_MOCK,
              to: '0x9',
              data: '0xaaa',
              gas: '0x13498',
              value: '0',
            },
            nestedTransactions: [{ gas: '0xC350' }],
          },
          transactionData: POST_QUOTE_TRANSACTION_DATA_MOCK,
        }),
      );

      expect(estimateGasBatchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          transactions: expect.arrayContaining([
            expect.objectContaining({ gas: '0xC350' }),
          ]),
        }),
      );

      expect(result[0].original.metamask.gasLimits).toStrictEqual([71000]);
      expect(result[0].original.metamask.is7702).toBe(true);
    });

    it('returns combined 7702 gas limit for post-quote with multi-step relay', async () => {
      const multiStepQuote = {
        ...QUOTE_MOCK,
        steps: [
          {
            ...STEP_MOCK,
            items: [
              STEP_MOCK.items[0],
              {
                ...STEP_MOCK.items[0],
                data: {
                  ...STEP_MOCK.items[0].data,
                  gas: '30000',
                },
              },
            ],
          },
        ],
      } as RelayQuote;

      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => multiStepQuote,
      });

      getGasBufferMock.mockReturnValue(1);

      estimateGasBatchMock.mockResolvedValue({
        totalGasLimit: 130000,
        gasLimits: [130000],
      });

      const result = await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...TRANSACTION_META_MOCK,
            chainId: '0x1',
            txParams: {
              from: FROM_MOCK,
              to: '0x9',
              data: '0xaaa',
              gas: '0x13498',
              value: '0',
            },
          },
          transactionData: POST_QUOTE_TRANSACTION_DATA_MOCK,
        }),
      );

      expect(result[0].original.metamask.gasLimits).toStrictEqual([130000]);
      expect(result[0].original.metamask.is7702).toBe(true);
    });

    it('returns per-tx gas limits for post-quote with multi-step non-7702 relay', async () => {
      const multiStepQuote = {
        ...QUOTE_MOCK,
        steps: [
          {
            ...STEP_MOCK,
            items: [
              STEP_MOCK.items[0],
              {
                ...STEP_MOCK.items[0],
                data: {
                  ...STEP_MOCK.items[0].data,
                  gas: '30000',
                },
              },
            ],
          },
        ],
      } as RelayQuote;

      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => multiStepQuote,
      });

      getGasBufferMock.mockReturnValue(1);

      estimateGasBatchMock.mockResolvedValue({
        totalGasLimit: 130000,
        gasLimits: [79000, 21000, 30000],
      });

      const result = await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...TRANSACTION_META_MOCK,
            chainId: '0x1',
            txParams: {
              from: FROM_MOCK,
              to: '0x9',
              data: '0xaaa',
              gas: '0x13498',
              value: '0',
            },
          },
          transactionData: POST_QUOTE_TRANSACTION_DATA_MOCK,
        }),
      );

      expect(result[0].original.metamask.gasLimits).toStrictEqual([
        79000, 21000, 30000,
      ]);
      expect(result[0].original.metamask.is7702).toBe(false);
    });

    it('includes original tx without gas in batch estimation for post-quote', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      estimateGasBatchMock.mockResolvedValue({
        gasLimits: [80000],
        totalGasEstimate: 80000,
        totalGasLimit: 80000,
      });

      const result = await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...TRANSACTION_META_MOCK,
            chainId: '0x1',
            txParams: {
              from: FROM_MOCK,
              to: '0x9',
              data: '0xaaa',
              value: '0',
            },
          },
          transactionData: POST_QUOTE_TRANSACTION_DATA_MOCK,
        }),
      );

      expect(estimateGasBatchMock).toHaveBeenCalled();
      expect(result[0].original.metamask.gasLimits).toStrictEqual([80000]);
      expect(result[0].original.metamask.is7702).toBe(true);
    });

    it('uses batch estimation with original tx for post-quote even when relay step has no gas', async () => {
      const noGasQuote = cloneDeep(QUOTE_MOCK);
      delete noGasQuote.steps[0].items[0].data.gas;

      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => noGasQuote,
      });

      estimateGasBatchMock.mockResolvedValue({
        gasLimits: [1000000],
        totalGasEstimate: 1000000,
        totalGasLimit: 1000000,
      });

      getGasBufferMock.mockReturnValue(1);

      const result = await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...TRANSACTION_META_MOCK,
            chainId: '0x1',
            txParams: {
              from: FROM_MOCK,
              to: '0x9',
              data: '0xaaa',
              gas: '0x13498',
              value: '0',
            },
          },
          transactionData: POST_QUOTE_TRANSACTION_DATA_MOCK,
        }),
      );

      expect(estimateGasBatchMock).toHaveBeenCalled();
      expect(result[0].original.metamask.gasLimits).toStrictEqual([1000000]);
      expect(result[0].original.metamask.is7702).toBe(true);
    });

    it('defaults data and value for original tx when not present on txParams', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      estimateGasBatchMock.mockResolvedValue({
        gasLimits: [80000],
        totalGasEstimate: 80000,
        totalGasLimit: 80000,
      });

      await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...TRANSACTION_META_MOCK,
            chainId: '0x1',
            txParams: {
              from: FROM_MOCK,
              to: '0x9',
            },
          },
          transactionData: POST_QUOTE_TRANSACTION_DATA_MOCK,
        }),
      );

      const batchCall = estimateGasBatchMock.mock.calls[0][0];
      const originalTxParams = batchCall.transactions[0];
      expect(originalTxParams.data).toBe('0x');
      expect(originalTxParams.value).toBe('0x0');
    });

    it('does not prepend original transaction for post-quote when txParams.to is missing', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: POST_QUOTE_TRANSACTION_DATA_MOCK,
        }),
      );

      expect(estimateGasBatchMock).not.toHaveBeenCalled();
    });

    it('falls back to legacy gas combining when txParams.to is missing but gas is present for post-quote', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      getGasBufferMock.mockReturnValue(1);

      const result = await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...TRANSACTION_META_MOCK,
            txParams: {
              from: FROM_MOCK,
              gas: '0x13498',
            },
          },
          transactionData: POST_QUOTE_TRANSACTION_DATA_MOCK,
        }),
      );

      expect(estimateGasBatchMock).not.toHaveBeenCalled();
      expect(result[0].original.metamask.gasLimits).toStrictEqual([
        79000, 21000,
      ]);
      expect(result[0].original.metamask.is7702).toBe(false);
    });

    it('falls back to legacy 7702 gas combining when txParams.to is missing for post-quote with multi-step relay', async () => {
      const multiStepQuote = {
        ...QUOTE_MOCK,
        steps: [
          {
            ...STEP_MOCK,
            items: [
              STEP_MOCK.items[0],
              {
                ...STEP_MOCK.items[0],
                data: {
                  ...STEP_MOCK.items[0].data,
                  gas: '30000',
                },
              },
            ],
          },
        ],
      } as RelayQuote;

      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => multiStepQuote,
      });

      getGasBufferMock.mockReturnValue(1);

      estimateGasBatchMock.mockResolvedValue({
        totalGasLimit: 51000,
        gasLimits: [51000],
      });

      const result = await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...TRANSACTION_META_MOCK,
            txParams: {
              from: FROM_MOCK,
              gas: '0x13498',
            },
          },
          transactionData: POST_QUOTE_TRANSACTION_DATA_MOCK,
        }),
      );

      expect(result[0].original.metamask.gasLimits).toStrictEqual([130000]);
      expect(result[0].original.metamask.is7702).toBe(true);
    });

    it('uses refundTo as from for single gas estimation in predictWithdraw post-quote', async () => {
      const quoteMock = cloneDeep(QUOTE_MOCK);
      delete quoteMock.steps[0].items[0].data.gas;

      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => quoteMock,
      });

      estimateGasMock.mockResolvedValue({
        gas: toHex(50000),
        simulationFails: undefined,
      });

      const proxyAddress = '0xproxyAddress1234567890123456789012345678' as Hex;

      await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: PREDICT_WITHDRAW_TRANSACTION_MOCK,
          transactionData: {
            ...POST_QUOTE_TRANSACTION_DATA_MOCK,
            refundTo: proxyAddress,
          },
        }),
      );

      expect(estimateGasMock).toHaveBeenCalledWith(
        expect.objectContaining({
          from: proxyAddress,
        }),
        NETWORK_CLIENT_ID_MOCK,
      );
    });

    it('ignores relay params.gas and estimates when fromOverride is set for single path', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      estimateGasMock.mockResolvedValue({
        gas: toHex(50000),
        simulationFails: undefined,
      });

      const proxyAddress = '0xproxyAddress1234567890123456789012345678' as Hex;

      await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: PREDICT_WITHDRAW_TRANSACTION_MOCK,
          transactionData: {
            ...POST_QUOTE_TRANSACTION_DATA_MOCK,
            refundTo: proxyAddress,
          },
        }),
      );

      expect(estimateGasMock).toHaveBeenCalledWith(
        expect.objectContaining({
          from: proxyAddress,
        }),
        NETWORK_CLIENT_ID_MOCK,
      );
    });

    it('clears relay gas values in batch estimation when fromOverride is set', async () => {
      const quoteMock = cloneDeep(QUOTE_MOCK);
      quoteMock.steps[0].items[0].data.gas = '2500000';
      quoteMock.steps[0].items.push({
        data: {
          chainId: 1,
          from: FROM_MOCK,
          to: '0x3' as Hex,
          data: '0x456' as Hex,
          gas: '2500000',
        },
      } as never);

      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => quoteMock,
      });

      estimateGasBatchMock.mockResolvedValue({
        totalGasLimit: 100000,
        gasLimits: [50000, 50000],
      });

      const proxyAddress = '0xproxyAddress1234567890123456789012345678' as Hex;

      await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: PREDICT_WITHDRAW_TRANSACTION_MOCK,
          transactionData: {
            ...POST_QUOTE_TRANSACTION_DATA_MOCK,
            refundTo: proxyAddress,
          },
        }),
      );

      expect(estimateGasBatchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          from: proxyAddress,
          transactions: expect.arrayContaining([
            expect.objectContaining({ gas: undefined }),
          ]),
        }),
      );
    });

    it('uses refundTo as from for batch gas estimation in predictWithdraw post-quote', async () => {
      const quoteMock = cloneDeep(QUOTE_MOCK);
      quoteMock.steps[0].items.push({
        data: {
          chainId: 1,
          from: FROM_MOCK,
          to: '0x3' as Hex,
          data: '0x456' as Hex,
        },
      } as never);

      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => quoteMock,
      });

      estimateGasBatchMock.mockResolvedValue({
        totalGasLimit: 100000,
        gasLimits: [50000, 50000],
      });

      const proxyAddress = '0xproxyAddress1234567890123456789012345678' as Hex;

      await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: PREDICT_WITHDRAW_TRANSACTION_MOCK,
          transactionData: {
            ...POST_QUOTE_TRANSACTION_DATA_MOCK,
            refundTo: proxyAddress,
          },
        }),
      );

      expect(estimateGasBatchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          from: proxyAddress,
        }),
      );
    });

    it.each([
      ['no account override', undefined, FROM_MOCK],
      ['an account override', OVERRIDE_ACCOUNT_ID_MOCK, OVERRIDE_ADDRESS_MOCK],
    ])(
      'quotes Predict Safe withdraws from the transaction account with %s',
      async (_title, accountOverride, recipient) => {
        const safeAddress = '0x5afe000000000000000000000000000000000001' as Hex;
        const withdrawCall = {
          data: '0xa9059cbb' as Hex,
          to: SOURCE_TOKEN_ADDRESS_MOCK,
        };

        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => QUOTE_MOCK,
        });

        estimateGasBatchMock.mockResolvedValue({
          totalGasLimit: 100000,
          gasLimits: [50000, 50000],
        });

        const result = await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: {
              ...PREDICT_WITHDRAW_TRANSACTION_MOCK,
              chainId: '0x1',
              txParams: { ...withdrawCall, from: FROM_MOCK },
            },
            transactionData: {
              ...POST_QUOTE_TRANSACTION_DATA_MOCK,
              refundTo: safeAddress,
              accountOverride,
            },
          }),
        );

        expect(result[0].original.request).toStrictEqual(
          expect.objectContaining({
            recipient,
            refundTo: safeAddress,
            user: FROM_MOCK,
          }),
        );
        expect(estimateGasBatchMock).toHaveBeenCalledWith(
          expect.objectContaining({
            from: safeAddress,
            transactions: [
              expect.objectContaining(withdrawCall),
              expect.objectContaining({ data: '0x123', to: '0x2' }),
            ],
          }),
        );
      },
    );

    it('uses original from for non-predictWithdraw post-quote gas estimation', async () => {
      const quoteMock = cloneDeep(QUOTE_MOCK);
      delete quoteMock.steps[0].items[0].data.gas;

      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => quoteMock,
      });

      estimateGasMock.mockResolvedValue({
        gas: toHex(50000),
        simulationFails: undefined,
      });

      const proxyAddress = '0xproxyAddress1234567890123456789012345678' as Hex;

      await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: {
            ...POST_QUOTE_TRANSACTION_DATA_MOCK,
            refundTo: proxyAddress,
          },
        }),
      );

      expect(estimateGasMock).toHaveBeenCalledWith(
        expect.objectContaining({
          from: FROM_MOCK,
        }),
        NETWORK_CLIENT_ID_MOCK,
      );
    });

    it('uses original from for gas estimation when not post-quote', async () => {
      const quoteMock = cloneDeep(QUOTE_MOCK);
      delete quoteMock.steps[0].items[0].data.gas;

      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => quoteMock,
      });

      estimateGasMock.mockResolvedValue({
        gas: toHex(50000),
        simulationFails: undefined,
      });

      await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(estimateGasMock).toHaveBeenCalledWith(
        expect.objectContaining({
          from: FROM_MOCK,
        }),
        NETWORK_CLIENT_ID_MOCK,
      );
    });

    it('uses original from for batch gas estimation when not post-quote', async () => {
      const quoteMock = cloneDeep(QUOTE_MOCK);
      quoteMock.steps[0].items.push({
        data: {
          chainId: 1,
          from: FROM_MOCK,
          to: '0x3' as Hex,
          data: '0x456' as Hex,
        },
      } as never);

      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => quoteMock,
      });

      estimateGasBatchMock.mockResolvedValue({
        totalGasLimit: 100000,
        gasLimits: [50000, 50000],
      });

      await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(estimateGasBatchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          from: FROM_MOCK,
        }),
      );
    });

    it('uses original (EOA) from for predictWithdraw post-quote when route has no deposit step', async () => {
      // Same-chain swap routes (e.g. Polygon pUSD -> Polygon USDC) only emit
      // `approve` + `swap` steps. Simulating from the Safe proxy reverts in
      // the swap step because DEX aggregators reject contract callers, so the
      // override must be skipped and the relay params' EOA `from` used instead.
      const quoteMock = cloneDeep(QUOTE_MOCK);
      quoteMock.steps = [
        { ...STEP_MOCK, id: 'approve' },
        { ...STEP_MOCK, id: 'swap' },
      ];

      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => quoteMock,
      });

      estimateGasBatchMock.mockResolvedValue({
        totalGasLimit: 100000,
        gasLimits: [50000, 50000],
      });

      const proxyAddress = '0xproxyAddress1234567890123456789012345678' as Hex;

      await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: PREDICT_WITHDRAW_TRANSACTION_MOCK,
          transactionData: {
            ...POST_QUOTE_TRANSACTION_DATA_MOCK,
            refundTo: proxyAddress,
          },
        }),
      );

      expect(estimateGasBatchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          from: FROM_MOCK,
        }),
      );
    });

    it('still uses Safe proxy for gas-fee-token lookup on swap-only predictWithdraw routes', async () => {
      // The gas-fee-token lookup must always use the Safe proxy for Predict
      // withdraws (because the source token lives in the Safe, not the EOA),
      // even when the gas-estimation path falls back to the EOA `from`.
      const quoteMock = cloneDeep(QUOTE_MOCK);
      quoteMock.steps = [
        { ...STEP_MOCK, id: 'approve' },
        { ...STEP_MOCK, id: 'swap' },
      ];

      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => quoteMock,
      });

      estimateGasBatchMock.mockResolvedValue({
        totalGasLimit: 100000,
        gasLimits: [50000, 50000],
      });

      getTokenBalanceMock.mockReturnValue('0');
      getGasFeeTokensMock.mockResolvedValue([GAS_FEE_TOKEN_MOCK]);

      const proxyAddress = '0xproxyAddress1234567890123456789012345678' as Hex;

      const result = await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: PREDICT_WITHDRAW_TRANSACTION_MOCK,
          transactionData: {
            ...POST_QUOTE_TRANSACTION_DATA_MOCK,
            refundTo: proxyAddress,
          },
        }),
      );

      expect(getGasFeeTokensMock).toHaveBeenCalledWith(
        expect.objectContaining({ from: proxyAddress }),
      );
      expect(result[0].fees.isSourceGasFeeToken).toBe(true);
    });

    it('sets isSourceGasFeeToken for predictWithdraw post-quote when insufficient native balance', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      getTokenBalanceMock.mockReturnValue('0');
      getGasFeeTokensMock.mockResolvedValue([GAS_FEE_TOKEN_MOCK]);

      const result = await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: PREDICT_WITHDRAW_TRANSACTION_MOCK,
          transactionData: {
            ...POST_QUOTE_TRANSACTION_DATA_MOCK,
            refundTo: '0xproxy',
          },
        }),
      );

      expect(result[0].fees.isSourceGasFeeToken).toBe(true);
    });

    it('simulates with proxy address and scales gas fee token for predictWithdraw post-quote', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      getTokenBalanceMock.mockReturnValue('0');
      getGasFeeTokensMock.mockResolvedValue([GAS_FEE_TOKEN_MOCK]);

      await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: PREDICT_WITHDRAW_TRANSACTION_MOCK,
          transactionData: {
            ...POST_QUOTE_TRANSACTION_DATA_MOCK,
            refundTo: '0xproxy',
          },
        }),
      );

      expect(getGasFeeTokensMock).toHaveBeenCalledWith(
        expect.objectContaining({
          from: '0xproxy',
        }),
      );
      calculateGasFeeTokenCostMock.mock.calls.forEach(([params]) => {
        expect(Number(params.gasFeeToken.amount)).toBeGreaterThan(
          Number(GAS_FEE_TOKEN_MOCK.amount),
        );
      });
    });

    it('falls back to native gas cost for predictWithdraw post-quote when simulation returns no matching token', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      getTokenBalanceMock.mockReturnValue('0');
      getGasFeeTokensMock.mockResolvedValue([]);

      const result = await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: PREDICT_WITHDRAW_TRANSACTION_MOCK,
          transactionData: {
            ...POST_QUOTE_TRANSACTION_DATA_MOCK,
            refundTo: '0xproxy',
          },
        }),
      );

      expect(result[0].fees.isSourceGasFeeToken).toBeUndefined();
    });

    it('skips proxy simulation for non-predictWithdraw post-quote even with refundTo', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      getTokenBalanceMock.mockReturnValue('0');

      const result = await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: {
            ...POST_QUOTE_TRANSACTION_DATA_MOCK,
            refundTo: '0xproxy',
          },
        }),
      );

      expect(result[0].fees.isSourceGasFeeToken).toBeUndefined();
    });

    it('skips gas subtraction phase 2 for post-quote execute flows', async () => {
      const quoteMock = cloneDeep(QUOTE_MOCK);
      quoteMock.metamask.isExecute = true;

      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => quoteMock,
      });

      await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: {
            ...POST_QUOTE_TRANSACTION_DATA_MOCK,
            sourceAmounts: [
              {
                ...POST_QUOTE_SOURCE_AMOUNT_MOCK,
                sourceBalanceRaw: QUOTE_REQUEST_MOCK.sourceTokenAmount,
              },
            ],
          },
        }),
      );

      expect(successfulFetchMock).toHaveBeenCalledTimes(1);
    });

    it('subtracts gas cost and fetches phase 2 quote for post-quote flows', async () => {
      const phase2Mock = {
        ...QUOTE_MOCK,
        details: {
          ...QUOTE_MOCK.details,
          currencyOut: {
            ...QUOTE_MOCK.details.currencyOut,
            amountFormatted: '0.8',
            amountUsd: '0.80',
          },
        },
      };

      successfulFetchMock
        .mockResolvedValueOnce({
          ok: true,
          json: async () => QUOTE_MOCK,
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => phase2Mock,
        });

      getTokenBalanceMock.mockReturnValue('0');
      getGasFeeTokensMock.mockResolvedValue([GAS_FEE_TOKEN_MOCK]);
      calculateGasFeeTokenCostMock.mockReturnValue({
        fiat: '5.56',
        human: '2.725',
        isGasFeeToken: true,
        raw: '2725000000000000',
        usd: '4.45',
      });

      const result = await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: PREDICT_WITHDRAW_TRANSACTION_MOCK,
          transactionData: {
            ...POST_QUOTE_TRANSACTION_DATA_MOCK,
            refundTo: '0xproxy',
            sourceAmounts: [
              {
                ...POST_QUOTE_SOURCE_AMOUNT_MOCK,
                sourceBalanceRaw: QUOTE_REQUEST_MOCK.sourceTokenAmount,
              },
            ],
          },
        }),
      );

      expect(successfulFetchMock).toHaveBeenCalledTimes(2);

      const secondCall = successfulFetchMock.mock.calls[1];
      const secondBody = JSON.parse(
        (secondCall[1] as RequestInit).body as string,
      );
      // Gas cost is buffered by the default postQuoteGasBuffer (1.1)
      // ceil(2725000000000000 * 1.1) = 2997500000000000
      const bufferedGas = BigInt('2997500000000000');
      const adjustedAmount = (
        BigInt(QUOTE_REQUEST_MOCK.sourceTokenAmount) - bufferedGas
      ).toString();
      expect(secondBody.amount).toBe(adjustedAmount);

      expect(result[0].targetAmount).toStrictEqual(
        expect.objectContaining({ usd: expect.any(String) }),
      );
    });

    it('subtracts gas for Polygon native token address (0x1010) in post-quote flows', async () => {
      const phase2Mock = {
        ...QUOTE_MOCK,
        details: {
          ...QUOTE_MOCK.details,
          currencyOut: {
            ...QUOTE_MOCK.details.currencyOut,
            amountFormatted: '0.8',
            amountUsd: '0.80',
          },
        },
      };

      successfulFetchMock
        .mockResolvedValueOnce({
          ok: true,
          json: async () => QUOTE_MOCK,
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => phase2Mock,
        });

      calculateGasCostMock.mockReturnValue({
        fiat: '0.50',
        human: '0.5',
        raw: '500000000000000',
        usd: '0.50',
      });

      const result = await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: {
            ...POST_QUOTE_TRANSACTION_DATA_MOCK,
            sourceAmounts: [
              {
                ...POST_QUOTE_SOURCE_AMOUNT_MOCK,
                sourceBalanceRaw: QUOTE_REQUEST_MOCK.sourceTokenAmount,
                sourceChainId: '0x89',
                sourceTokenAddress: NATIVE_TOKEN_ADDRESS,
              },
            ],
          },
        }),
      );

      expect(successfulFetchMock).toHaveBeenCalledTimes(2);
      expect(result[0].targetAmount).toStrictEqual(
        expect.objectContaining({ usd: expect.any(String) }),
      );
    });

    it('subtracts gas for Polygon native zero address (0x0) in post-quote flows', async () => {
      const phase2Mock = {
        ...QUOTE_MOCK,
        details: {
          ...QUOTE_MOCK.details,
          currencyOut: {
            ...QUOTE_MOCK.details.currencyOut,
            amountFormatted: '0.8',
            amountUsd: '0.80',
          },
        },
      };

      successfulFetchMock
        .mockResolvedValueOnce({
          ok: true,
          json: async () => QUOTE_MOCK,
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => phase2Mock,
        });

      calculateGasCostMock.mockReturnValue({
        fiat: '0.50',
        human: '0.5',
        raw: '500000000000000',
        usd: '0.50',
      });

      const result = await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: {
            ...POST_QUOTE_TRANSACTION_DATA_MOCK,
            sourceAmounts: [
              {
                ...POST_QUOTE_SOURCE_AMOUNT_MOCK,
                sourceBalanceRaw: QUOTE_REQUEST_MOCK.sourceTokenAmount,
                sourceChainId: '0x89',
                sourceTokenAddress:
                  '0x0000000000000000000000000000000000000000',
              },
            ],
          },
        }),
      );

      expect(successfulFetchMock).toHaveBeenCalledTimes(2);
      expect(result[0].targetAmount).toStrictEqual(
        expect.objectContaining({ usd: expect.any(String) }),
      );
    });

    it('returns phase 1 quote when gas cost exceeds source amount for post-quote flows', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      getTokenBalanceMock.mockReturnValue('0');
      getGasFeeTokensMock.mockResolvedValue([GAS_FEE_TOKEN_MOCK]);
      calculateGasFeeTokenCostMock.mockReturnValue({
        fiat: '999',
        human: '999',
        isGasFeeToken: true,
        raw: '999000000000000000000',
        usd: '999',
      });

      const result = await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: PREDICT_WITHDRAW_TRANSACTION_MOCK,
          transactionData: {
            ...POST_QUOTE_TRANSACTION_DATA_MOCK,
            refundTo: '0xproxy',
            sourceAmounts: [
              { ...POST_QUOTE_SOURCE_AMOUNT_MOCK, sourceAmountRaw: '1' },
            ],
          },
        }),
      );

      expect(successfulFetchMock).toHaveBeenCalledTimes(1);
      expect(result).toHaveLength(1);
    });

    it('falls back to native cost when gas station simulation fails for post-quote', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      getTokenBalanceMock.mockReturnValue('0');
      getGasFeeTokensMock.mockRejectedValue(new Error('Simulation failed'));

      const result = await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: PREDICT_WITHDRAW_TRANSACTION_MOCK,
          transactionData: {
            ...POST_QUOTE_TRANSACTION_DATA_MOCK,
            refundTo: '0xproxy',
          },
        }),
      );

      expect(result[0].fees.isSourceGasFeeToken).toBeUndefined();
    });

    it('falls back to phase 1 quote when phase 2 fetch fails for post-quote flows', async () => {
      successfulFetchMock
        .mockResolvedValueOnce({
          ok: true,
          json: async () => QUOTE_MOCK,
        })
        .mockRejectedValueOnce(new Error('Relay API error'));

      getTokenBalanceMock.mockReturnValue('0');
      getGasFeeTokensMock.mockResolvedValue([GAS_FEE_TOKEN_MOCK]);
      calculateGasFeeTokenCostMock.mockReturnValue({
        fiat: '5.56',
        human: '2.725',
        isGasFeeToken: true,
        raw: '2725000000000000',
        usd: '4.45',
      });

      const result = await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: {
            ...POST_QUOTE_TRANSACTION_DATA_MOCK,
            refundTo: '0xproxy',
            sourceAmounts: [
              {
                ...POST_QUOTE_SOURCE_AMOUNT_MOCK,
                sourceBalanceRaw: QUOTE_REQUEST_MOCK.sourceTokenAmount,
              },
            ],
          },
        }),
      );

      expect(successfulFetchMock).toHaveBeenCalledTimes(2);
      expect(result).toHaveLength(1);
      expect(result[0].fees.isSourceGasFeeToken).toBe(true);
    });

    it('falls back to phase 1 when phase 2 loses gas fee token for post-quote flows', async () => {
      successfulFetchMock
        .mockResolvedValueOnce({
          ok: true,
          json: async () => QUOTE_MOCK,
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => QUOTE_MOCK,
        });

      getTokenBalanceMock
        .mockReturnValueOnce('0')
        .mockReturnValueOnce('1000000000000000000');

      getGasFeeTokensMock
        .mockResolvedValueOnce([GAS_FEE_TOKEN_MOCK])
        .mockResolvedValueOnce([]);

      calculateGasFeeTokenCostMock.mockReturnValue({
        fiat: '5.56',
        human: '2.725',
        isGasFeeToken: true,
        raw: '2725000000000000',
        usd: '4.45',
      });

      const result = await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: PREDICT_WITHDRAW_TRANSACTION_MOCK,
          transactionData: {
            ...POST_QUOTE_TRANSACTION_DATA_MOCK,
            refundTo: '0xproxy',
            sourceAmounts: [
              {
                ...POST_QUOTE_SOURCE_AMOUNT_MOCK,
                sourceBalanceRaw: QUOTE_REQUEST_MOCK.sourceTokenAmount,
              },
            ],
          },
        }),
      );

      expect(successfulFetchMock).toHaveBeenCalledTimes(2);
      expect(result[0].fees.isSourceGasFeeToken).toBe(true);
    });

    it('includes duration in quote', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      const result = await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(result[0].estimatedDuration).toBe(300);
    });

    it('includes zero metaMask fee when app fee is absent', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      const result = await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(result[0].fees.metaMask).toStrictEqual({
        usd: '0',
        fiat: '0',
      });
    });

    it('includes metaMask fee from app fee in quote', async () => {
      const quoteMock = cloneDeep(QUOTE_MOCK);
      quoteMock.details.totalImpact.usd = '1.86';
      quoteMock.fees.app = { amountUsd: '0.75' };

      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => quoteMock,
      });

      const result = await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(result[0].fees.metaMask).toStrictEqual({
        usd: '0.75',
        fiat: '1.5',
      });
    });

    it('subtracts app fee from provider fee', async () => {
      const quoteMock = cloneDeep(QUOTE_MOCK);
      quoteMock.details.totalImpact.usd = '1.86';
      quoteMock.fees.app = { amountUsd: '0.75' };

      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => quoteMock,
      });

      const result = await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(result[0].fees.provider).toStrictEqual({
        usd: '1.11',
        fiat: '2.22',
      });
    });

    it('includes provider fee', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      const result = await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(result[0].fees.provider).toStrictEqual({
        usd: '1.11',
        fiat: '2.22',
      });
    });

    it('sets provider fee to zero when subsidized fee is present', async () => {
      const quoteMock = cloneDeep(QUOTE_MOCK);
      quoteMock.fees.subsidized = {
        amount: '500000',
        amountFormatted: '0.50',
        amountUsd: '0.50',
        currency: {
          address: '0xdef',
          chainId: 1,
          decimals: 6,
        },
        minimumAmount: '500000',
      };

      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => quoteMock,
      });

      const result = await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(result[0].fees.provider).toStrictEqual({
        usd: '0',
        fiat: '0',
      });
    });

    it('uses amountFormatted for subsidized fee when fee token is a stablecoin', async () => {
      const quoteMock = cloneDeep(QUOTE_MOCK);
      quoteMock.fees.subsidized = {
        amount: '500000',
        amountFormatted: '0.50',
        amountUsd: '0.49',
        currency: {
          address: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
          chainId: 1,
          decimals: 6,
        },
        minimumAmount: '500000',
      };

      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => quoteMock,
      });

      const result = await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(result[0].fees.provider).toStrictEqual({
        usd: '0',
        fiat: '0',
      });
    });

    it('includes dust in quote', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      const result = await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(result[0].dust).toStrictEqual({
        usd: '0.0246',
        fiat: '0.0492',
      });
    });

    describe('includes source network fee', () => {
      it('in quote', async () => {
        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => QUOTE_MOCK,
        });

        const result = await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: TRANSACTION_META_MOCK,
            transactionData: TRANSACTION_DATA_MOCK,
          }),
        );

        expect(result[0].fees.sourceNetwork).toStrictEqual({
          estimate: {
            fiat: '4.56',
            human: '1.725',
            raw: '1725000000000000',
            usd: '3.45',
          },
          max: {
            fiat: '4.56',
            human: '1.725',
            raw: '1725000000000000',
            usd: '3.45',
          },
        });
      });

      it('using fallback if gas missing', async () => {
        const quoteMock = cloneDeep(QUOTE_MOCK);
        delete quoteMock.steps[0].items[0].data.gas;

        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => quoteMock,
        });

        await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: TRANSACTION_META_MOCK,
            transactionData: TRANSACTION_DATA_MOCK,
          }),
        );

        expect(calculateGasCostMock).toHaveBeenCalledWith(
          expect.objectContaining({ gas: 900000 }),
        );
      });

      it('zeroes source network fees and gas limits when parent sponsorship applies', async () => {
        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => QUOTE_MOCK,
        });

        const result = await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: {
              ...TRANSACTION_META_MOCK,
              chainId: SOURCE_CHAIN_ID_MOCK,
              isGasFeeSponsored: true,
            },
            transactionData: {
              ...TRANSACTION_DATA_MOCK,
              tokens: [
                { ...REQUIRED_TOKEN_MOCK, chainId: SOURCE_CHAIN_ID_MOCK },
              ],
            },
          }),
        );

        const zeroAmount = { fiat: '0', human: '0', raw: '0', usd: '0' };

        expect(result[0].fees.sourceNetwork.estimate).toStrictEqual(zeroAmount);
        expect(result[0].fees.sourceNetwork.max).toStrictEqual(zeroAmount);
        expect(result[0].original.metamask.gasLimits).toStrictEqual([0]);
        expect(result[0].original.metamask.is7702).toBe(true);
      });

      it.each([1, 2])(
        'charges source gas for %i calls when the payer cannot use same-chain parent sponsorship',
        async (callCount) => {
          const quote = cloneDeep(QUOTE_MOCK);
          if (callCount === 2) {
            quote.steps[0].items.push(cloneDeep(quote.steps[0].items[0]));
            estimateGasBatchMock.mockResolvedValue({
              totalGasLimit: 42000,
              gasLimits: [21000, 21000],
            });
          }
          successfulFetchMock.mockResolvedValue({
            ok: true,
            json: async () => quote,
          });
          getTokenBalanceMock.mockReturnValue('0');
          getGasFeeTokensMock.mockResolvedValue([GAS_FEE_TOKEN_MOCK]);

          accountSupports7702Mock.mockReturnValue(false);

          const result = await getRelayQuotes(
            buildStrategyRequest({
              messenger,
              transaction: {
                ...TRANSACTION_META_MOCK,
                txParams: {
                  from: '0x1234567890123456789012345678901234567892',
                },
                chainId: SOURCE_CHAIN_ID_MOCK,
                isGasFeeSponsored: true,
              },
              transactionData: {
                ...TRANSACTION_DATA_MOCK,
                tokens: [
                  { ...REQUIRED_TOKEN_MOCK, chainId: SOURCE_CHAIN_ID_MOCK },
                ],
              },
            }),
          );

          const expectedCost = {
            fiat: '4.56',
            human: '1.725',
            raw: '1725000000000000',
            usd: '3.45',
          };
          expect(result[0].fees.sourceNetwork).toStrictEqual({
            estimate: expectedCost,
            max: expectedCost,
          });
          expect(result[0].original.metamask).toStrictEqual({
            gasLimits: callCount === 1 ? [21000] : [21000, 21000],
            is7702: false,
          });
          expect(result[0].fees.isSourceGasFeeToken).toBeUndefined();
          expect(getGasFeeTokensMock).not.toHaveBeenCalled();
        },
      );

      it('does not zero source network fees when parent sponsorship is missing', async () => {
        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => QUOTE_MOCK,
        });

        const result = await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: {
              ...TRANSACTION_META_MOCK,
              chainId: SOURCE_CHAIN_ID_MOCK,
            },
            transactionData: {
              ...TRANSACTION_DATA_MOCK,
              tokens: [
                { ...REQUIRED_TOKEN_MOCK, chainId: SOURCE_CHAIN_ID_MOCK },
              ],
            },
          }),
        );

        expect(result[0].fees.sourceNetwork.estimate).toStrictEqual({
          fiat: '4.56',
          human: '1.725',
          raw: '1725000000000000',
          usd: '3.45',
        });
      });

      it('using gas total from multiple transactions', async () => {
        const quoteMock = cloneDeep(QUOTE_MOCK);

        quoteMock.steps[0].items.push({
          data: {
            chainId: 1,
            data: '0x456' as Hex,
            from: FROM_MOCK,
            gas: '480000',
            to: '0x3' as Hex,
          },
        } as never);

        quoteMock.steps.push({
          items: [
            {
              data: {
                chainId: 1,
                data: '0x789' as Hex,
                from: FROM_MOCK,
                gas: '1000',
                to: '0x4' as Hex,
              },
            },
            {
              data: {
                chainId: 1,
                data: '0xabc' as Hex,
                from: FROM_MOCK,
                gas: '2000',
                to: '0x5' as Hex,
              },
            },
          ],
          kind: 'transaction',
        } as never);

        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => quoteMock,
        });
        estimateGasBatchMock.mockResolvedValue({
          totalGasLimit: 504000,
          gasLimits: [21000, 480000, 1000, 2000],
        });

        await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: TRANSACTION_META_MOCK,
            transactionData: TRANSACTION_DATA_MOCK,
          }),
        );

        expect(calculateGasCostMock).toHaveBeenCalledWith(
          expect.objectContaining({ gas: 504000 }),
        );
      });

      it('using gas fee token cost if insufficient native balance', async () => {
        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => QUOTE_MOCK,
        });

        getTokenBalanceMock.mockReturnValue('1724999999999999');
        getGasFeeTokensMock.mockResolvedValue([GAS_FEE_TOKEN_MOCK]);

        const result = await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: TRANSACTION_META_MOCK,
            transactionData: TRANSACTION_DATA_MOCK,
          }),
        );

        expect(result[0].fees.isSourceGasFeeToken).toBe(true);
        expect(result[0].fees.sourceNetwork).toStrictEqual({
          estimate: {
            fiat: '5.56',
            human: '2.725',
            raw: '2725000000000000',
            usd: '4.45',
          },
          max: {
            fiat: '5.56',
            human: '2.725',
            raw: '2725000000000000',
            usd: '4.45',
          },
        });
      });

      it('does not use a gas fee token if account does not support EIP-7702', async () => {
        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => QUOTE_MOCK,
        });

        getTokenBalanceMock.mockReturnValue('1724999999999999');
        getGasFeeTokensMock.mockResolvedValue([GAS_FEE_TOKEN_MOCK]);

        accountSupports7702Mock.mockReturnValue(false);

        const result = await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: TRANSACTION_META_MOCK,
            transactionData: TRANSACTION_DATA_MOCK,
          }),
        );

        expect(result[0].fees.isSourceGasFeeToken).toBeUndefined();
        expect(getGasFeeTokensMock).not.toHaveBeenCalled();
      });

      it('simulates multiple relay params as an EIP-7702 batch if insufficient native balance', async () => {
        const quote = cloneDeep(QUOTE_MOCK);
        const firstItem = quote.steps[0].items[0].data;

        firstItem.data = '0x1234';
        firstItem.to = '0x0000000000000000000000000000000000000002';

        quote.steps[0].items.push({
          data: {
            chainId: 1,
            data: '0x4567' as Hex,
            from: FROM_MOCK,
            gas: '21000',
            to: '0x0000000000000000000000000000000000000003' as Hex,
          },
        } as never);

        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => quote,
        });
        estimateGasBatchMock.mockResolvedValue({
          totalGasLimit: 42000,
          gasLimits: [21000, 21000],
        });

        getTokenBalanceMock.mockReturnValue('1724999999999999');
        getGasFeeTokensMock.mockResolvedValue([GAS_FEE_TOKEN_MOCK]);

        await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: TRANSACTION_META_MOCK,
            transactionData: TRANSACTION_DATA_MOCK,
          }),
        );

        const batch = generateEIP7702BatchTransaction(FROM_MOCK, [
          {
            data: '0x1234',
            to: '0x0000000000000000000000000000000000000002',
            value: toHex(firstItem.value as string),
          },
          {
            data: '0x4567',
            to: '0x0000000000000000000000000000000000000003',
            value: '0x0',
          },
        ]);

        expect(getGasFeeTokensMock).toHaveBeenCalledWith({
          chainId: '0x1',
          data: batch.data,
          from: FROM_MOCK,
          to: FROM_MOCK,
          value: '0x0',
        });
        expect(calculateGasFeeTokenCostMock).toHaveBeenCalledWith(
          expect.objectContaining({ gasFeeToken: GAS_FEE_TOKEN_MOCK }),
        );
      });

      it('includes the original transaction in the gas station batch for post-quote flows', async () => {
        const ORIGINAL_TO_MOCK = '0x0000000000000000000000000000000000000009';
        const quote = cloneDeep(QUOTE_MOCK);
        const firstItem = quote.steps[0].items[0].data;

        firstItem.data = '0x1234';
        firstItem.to = '0x0000000000000000000000000000000000000002';

        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => quote,
        });
        gasBatchMock.mockResolvedValue({
          gasLimits: [21000, 21000],
          mode: 'separate',
          totalGasLimit: 42000,
        });

        getTokenBalanceMock.mockReturnValue('1724999999999999');
        gasFeeTokensMock.mockResolvedValue([GAS_FEE_TOKEN_MOCK]);

        await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: {
              ...TRANSACTION_META_MOCK,
              chainId: '0x1',
              txParams: {
                data: '0xaaaa',
                from: FROM_MOCK,
                gas: '0x5208',
                to: ORIGINAL_TO_MOCK,
                value: '0x0',
              },
            },
            transactionData: POST_QUOTE_TRANSACTION_DATA_MOCK,
          }),
        );

        const batch = generateEIP7702BatchTransaction(FROM_MOCK, [
          { data: '0xaaaa', to: ORIGINAL_TO_MOCK, value: '0x0' },
          {
            data: '0x1234',
            to: '0x0000000000000000000000000000000000000002',
            value: toHex(firstItem.value as string),
          },
        ]);

        expect(getGasFeeTokensMock).toHaveBeenCalledWith({
          chainId: '0x1',
          data: batch.data,
          from: FROM_MOCK,
          to: FROM_MOCK,
          value: '0x0',
        });
      });

      it('uses proxy simulation and scales gas fee token amount for post-quote with a single relay param', async () => {
        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => QUOTE_MOCK,
        });

        estimateGasBatchMock.mockResolvedValue({
          gasLimits: [42000],
          totalGasEstimate: 42000,
          totalGasLimit: 42000,
        });

        getTokenBalanceMock.mockReturnValue('1724999999999999');
        getGasFeeTokensMock.mockResolvedValue([GAS_FEE_TOKEN_MOCK]);

        await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: {
              ...PREDICT_WITHDRAW_TRANSACTION_MOCK,
              chainId: '0x1',
              txParams: {
                from: FROM_MOCK,
                to: '0x9',
                data: '0xaaa',
                gas: '0x5208',
                value: '0',
              },
            },
            transactionData: {
              ...POST_QUOTE_TRANSACTION_DATA_MOCK,
              refundTo: '0xproxy',
            },
          }),
        );

        expect(getGasFeeTokensMock).toHaveBeenCalledWith(
          expect.objectContaining({
            from: '0xproxy',
          }),
        );
        calculateGasFeeTokenCostMock.mock.calls.forEach(([params]) => {
          expect(Number(params.gasFeeToken.amount)).toBeGreaterThan(
            Number(GAS_FEE_TOKEN_MOCK.amount),
          );
        });
      });

      it('not using gas fee token if sufficient native balance', async () => {
        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => QUOTE_MOCK,
        });

        getTokenBalanceMock.mockReturnValue('1725000000000000');
        getGasFeeTokensMock.mockResolvedValue([GAS_FEE_TOKEN_MOCK]);

        const result = await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: TRANSACTION_META_MOCK,
            transactionData: TRANSACTION_DATA_MOCK,
          }),
        );

        expect(result[0].fees.isSourceGasFeeToken).toBeUndefined();
        expect(result[0].fees.sourceNetwork).toStrictEqual({
          estimate: {
            fiat: '4.56',
            human: '1.725',
            raw: '1725000000000000',
            usd: '3.45',
          },
          max: {
            fiat: '4.56',
            human: '1.725',
            raw: '1725000000000000',
            usd: '3.45',
          },
        });
      });

      it('not using gas fee token if source token not found', async () => {
        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => QUOTE_MOCK,
        });

        getTokenBalanceMock.mockReturnValue('1724999999999999');
        getGasFeeTokensMock.mockResolvedValue([
          { ...GAS_FEE_TOKEN_MOCK, tokenAddress: '0xdef' },
        ]);

        const result = await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: TRANSACTION_META_MOCK,
            transactionData: TRANSACTION_DATA_MOCK,
          }),
        );

        expect(result[0].fees.isSourceGasFeeToken).toBeUndefined();
        expect(result[0].fees.sourceNetwork).toStrictEqual({
          estimate: {
            fiat: '4.56',
            human: '1.725',
            raw: '1725000000000000',
            usd: '3.45',
          },
          max: {
            fiat: '4.56',
            human: '1.725',
            raw: '1725000000000000',
            usd: '3.45',
          },
        });
      });

      it('not using gas fee token if calculation fails', async () => {
        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => QUOTE_MOCK,
        });

        getTokenBalanceMock.mockReturnValue('1724999999999999');
        getGasFeeTokensMock.mockResolvedValue([GAS_FEE_TOKEN_MOCK]);
        calculateGasFeeTokenCostMock.mockReturnValue(undefined);

        const result = await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: TRANSACTION_META_MOCK,
            transactionData: TRANSACTION_DATA_MOCK,
          }),
        );

        expect(result[0].fees.isSourceGasFeeToken).toBeUndefined();
        expect(result[0].fees.sourceNetwork).toStrictEqual({
          estimate: {
            fiat: '4.56',
            human: '1.725',
            raw: '1725000000000000',
            usd: '3.45',
          },
          max: {
            fiat: '4.56',
            human: '1.725',
            raw: '1725000000000000',
            usd: '3.45',
          },
        });
      });

      it('using gas fee token cost with normalized value', async () => {
        const quote = cloneDeep(QUOTE_MOCK);
        quote.steps[0].items[0].data.value = undefined;

        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => quote,
        });

        getTokenBalanceMock.mockReturnValue('1724999999999999');
        getGasFeeTokensMock.mockResolvedValue([GAS_FEE_TOKEN_MOCK]);

        await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: TRANSACTION_META_MOCK,
            transactionData: TRANSACTION_DATA_MOCK,
          }),
        );

        expect(getGasFeeTokensMock).toHaveBeenCalledWith(
          expect.objectContaining({
            value: '0x0',
          }),
        );
      });

      it('not using gas fee token cost if chain disabled in feature flag', async () => {
        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => QUOTE_MOCK,
        });

        getTokenBalanceMock.mockReturnValue('1724999999999999');
        getGasFeeTokensMock.mockResolvedValue([GAS_FEE_TOKEN_MOCK]);

        getRemoteFeatureFlagControllerStateMock.mockReturnValue({
          ...getDefaultRemoteFeatureFlagControllerState(),
          remoteFeatureFlags: {
            confirmations_pay: {
              relayDisabledGasStationChains: [SOURCE_CHAIN_ID_MOCK],
            },
          },
        });

        const result = await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: TRANSACTION_META_MOCK,
            transactionData: TRANSACTION_DATA_MOCK,
          }),
        );

        expect(result[0].fees.isSourceGasFeeToken).toBeUndefined();
        expect(result[0].fees.sourceNetwork).toStrictEqual({
          estimate: {
            fiat: '4.56',
            human: '1.725',
            raw: '1725000000000000',
            usd: '3.45',
          },
          max: {
            fiat: '4.56',
            human: '1.725',
            raw: '1725000000000000',
            usd: '3.45',
          },
        });
      });

      it('not using gas fee token if insufficient native balance and chain does not support EIP-7702', async () => {
        const lineaQuoteTransactionData: Partial<TransactionData> = {
          ...TRANSACTION_DATA_MOCK,
          paymentToken: {
            ...PAYMENT_TOKEN_MOCK,
            assetId: buildCaipAssetType(
              CHAIN_ID_LINEA,
              SOURCE_TOKEN_ADDRESS_MOCK,
            ),
          },
        };

        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => QUOTE_MOCK,
        });

        getTokenBalanceMock.mockReturnValue('1724999999999999');
        isEIP7702ChainMock.mockReturnValue(true);

        const result = await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: TRANSACTION_META_MOCK,
            transactionData: lineaQuoteTransactionData,
          }),
        );

        expect(result[0].fees.isSourceGasFeeToken).toBeUndefined();
        expect(result[0].fees.sourceNetwork).toStrictEqual({
          estimate: {
            fiat: '4.56',
            human: '1.725',
            raw: '1725000000000000',
            usd: '3.45',
          },
          max: {
            fiat: '4.56',
            human: '1.725',
            raw: '1725000000000000',
            usd: '3.45',
          },
        });
      });
    });

    describe('zeroes source network fees for execute flow', () => {
      const ZERO_AMOUNT = { fiat: '0', human: '0', raw: '0', usd: '0' };

      it('sets source network fees to zero when quote has isExecute', async () => {
        const quoteMock = cloneDeep(QUOTE_MOCK);
        quoteMock.metamask.isExecute = true;

        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => quoteMock,
        });

        const result = await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: TRANSACTION_META_MOCK,
            transactionData: TRANSACTION_DATA_MOCK,
          }),
        );

        expect(result[0].fees.sourceNetwork).toStrictEqual({
          estimate: ZERO_AMOUNT,
          max: ZERO_AMOUNT,
        });
      });

      it('preserves isExecute from quote response on normalized quote', async () => {
        const quoteMock = cloneDeep(QUOTE_MOCK);
        quoteMock.metamask.isExecute = true;

        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => quoteMock,
        });

        const result = await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: TRANSACTION_META_MOCK,
            transactionData: TRANSACTION_DATA_MOCK,
          }),
        );

        expect(result[0].original.metamask.isExecute).toBe(true);
      });

      it('does not zero source network fees when quote does not have isExecute', async () => {
        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => QUOTE_MOCK,
        });

        const result = await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: TRANSACTION_META_MOCK,
            transactionData: TRANSACTION_DATA_MOCK,
          }),
        );

        expect(result[0].fees.sourceNetwork).not.toStrictEqual({
          estimate: ZERO_AMOUNT,
          max: ZERO_AMOUNT,
        });
      });

      it('returns empty gas limits when quote has isExecute', async () => {
        const quoteMock = cloneDeep(QUOTE_MOCK);
        quoteMock.metamask.isExecute = true;

        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => quoteMock,
        });

        const result = await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: TRANSACTION_META_MOCK,
            transactionData: TRANSACTION_DATA_MOCK,
          }),
        );

        expect(result[0].original.metamask.gasLimits).toStrictEqual([]);
      });

      it('adds extra gas when paymentOverride is set', async () => {
        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => QUOTE_MOCK,
        });

        const result = await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: TRANSACTION_META_MOCK,
            transactionData: {
              ...TRANSACTION_DATA_MOCK,
              paymentOverride: PaymentOverride.MoneyAccount,
            },
          }),
        );

        expect(calculateGasCostMock).toHaveBeenCalledWith(
          expect.objectContaining({ gas: 21000 + 75000 }),
        );

        expect(result[0].original.metamask.gasLimits).toStrictEqual([
          75000, 21000,
        ]);
      });

      it('adds extra gas to combined 7702 limit when paymentOverride is set', async () => {
        const multiStepQuote = {
          ...QUOTE_MOCK,
          steps: [
            {
              ...STEP_MOCK,
              items: [
                STEP_MOCK.items[0],
                {
                  ...STEP_MOCK.items[0],
                  data: { ...STEP_MOCK.items[0].data, gas: '30000' },
                },
              ],
            },
          ],
        };

        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => multiStepQuote,
        });

        estimateGasBatchMock.mockResolvedValue({
          totalGasLimit: 51000,
          gasLimits: [51000],
        });

        const result = await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: TRANSACTION_META_MOCK,
            transactionData: {
              ...TRANSACTION_DATA_MOCK,
              paymentOverride: PaymentOverride.MoneyAccount,
            },
          }),
        );

        expect(result[0].original.metamask.gasLimits).toStrictEqual([
          51000 + 75000,
        ]);
        expect(result[0].original.metamask.is7702).toBe(true);
      });
    });

    describe('post-quote payment override', () => {
      const TRANSACTION_ID_MOCK = 'money-account-tx-1';
      const MONEY_ACCOUNT_RECIPIENT_MOCK =
        '0xaa00000000000000000000000000000000000001' as Hex;
      const AMOUNT_HUMAN_MOCK = '100.5';
      const AMOUNT_RAW_MOCK = '100500000';
      const OVERRIDE_CALL_MOCK = {
        to: '0xbb00000000000000000000000000000000000001' as Hex,
        data: '0xcc' as Hex,
        value: '0x0' as Hex,
      };

      const MONEY_ACCOUNT_TX_MOCK = {
        ...TRANSACTION_META_MOCK,
        id: TRANSACTION_ID_MOCK,
      } as TransactionMeta;

      const MONEY_ACCOUNT_TRANSACTION_DATA_MOCK: Partial<TransactionData> = {
        ...POST_QUOTE_TRANSACTION_DATA_MOCK,
        paymentOverride: PaymentOverride.MoneyAccount,
      };

      function setupMoneyAccountMocks({
        amountHuman = AMOUNT_HUMAN_MOCK,
        amountRaw = AMOUNT_RAW_MOCK,
        overrideCalls = [OVERRIDE_CALL_MOCK],
        recipient = MONEY_ACCOUNT_RECIPIENT_MOCK,
        authorizationList = DELEGATION_RESULT_MOCK.authorizationList,
      }: {
        amountHuman?: string;
        amountRaw?: string;
        overrideCalls?: { to: Hex; data: Hex; value: Hex }[];
        recipient?: Hex;
        authorizationList?: typeof DELEGATION_RESULT_MOCK.authorizationList;
      } = {}): void {
        getControllerStateMock.mockReturnValue({
          transactionData: {
            [TRANSACTION_ID_MOCK]: {
              tokens: [{ amountHuman, amountRaw }],
            },
          },
        });

        getPaymentOverrideDataMock.mockResolvedValue({
          calls: overrideCalls,
          ...(recipient ? { recipient } : {}),
          ...(authorizationList ? { authorizationList } : {}),
        });
      }

      it('sets tradeType to EXACT_OUTPUT and amount from transactionData amountRaw', async () => {
        setupMoneyAccountMocks();
        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => QUOTE_MOCK,
        });

        await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: MONEY_ACCOUNT_TX_MOCK,
            transactionData: MONEY_ACCOUNT_TRANSACTION_DATA_MOCK,
          }),
        );

        const body = JSON.parse(
          successfulFetchMock.mock.calls[0][1]?.body as string,
        );

        expect(body.tradeType).toBe('EXACT_OUTPUT');
        expect(body.amount).toBe(AMOUNT_RAW_MOCK);
      });

      it('uses amountRaw rather than sourceTokenAmount when decimals differ', async () => {
        const destinationAmountRaw = '100000';
        const sourceTokenAmountWithDifferentDecimals = '10000000';

        setupMoneyAccountMocks({ amountRaw: destinationAmountRaw });
        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => QUOTE_MOCK,
        });

        await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: MONEY_ACCOUNT_TX_MOCK,
            transactionData: {
              ...MONEY_ACCOUNT_TRANSACTION_DATA_MOCK,
              sourceAmounts: [
                {
                  ...POST_QUOTE_SOURCE_AMOUNT_MOCK,
                  sourceAmountRaw: sourceTokenAmountWithDifferentDecimals,
                },
              ],
            },
          }),
        );

        const body = JSON.parse(
          successfulFetchMock.mock.calls[0][1]?.body as string,
        );

        expect(body.amount).toBe(destinationAmountRaw);
        expect(body.amount).not.toBe(sourceTokenAmountWithDifferentDecimals);
      });

      it('defaults amount to 0 when transactionData has no tokens', async () => {
        getControllerStateMock.mockReturnValue({
          transactionData: {
            [TRANSACTION_ID_MOCK]: {},
          },
        });

        getPaymentOverrideDataMock.mockResolvedValue({
          calls: [OVERRIDE_CALL_MOCK],
          recipient: MONEY_ACCOUNT_RECIPIENT_MOCK,
        });

        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => QUOTE_MOCK,
        });

        await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: MONEY_ACCOUNT_TX_MOCK,
            transactionData: MONEY_ACCOUNT_TRANSACTION_DATA_MOCK,
          }),
        );

        const body = JSON.parse(
          successfulFetchMock.mock.calls[0][1]?.body as string,
        );

        expect(body.amount).toBe('0');
      });

      it('defaults amount to 0 when transactionData is missing', async () => {
        getControllerStateMock.mockReturnValue({
          transactionData: {},
        });

        getPaymentOverrideDataMock.mockResolvedValue({
          calls: [OVERRIDE_CALL_MOCK],
          recipient: MONEY_ACCOUNT_RECIPIENT_MOCK,
        });

        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => QUOTE_MOCK,
        });

        await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: MONEY_ACCOUNT_TX_MOCK,
            transactionData: MONEY_ACCOUNT_TRANSACTION_DATA_MOCK,
          }),
        );

        const body = JSON.parse(
          successfulFetchMock.mock.calls[0][1]?.body as string,
        );

        expect(body.amount).toBe('0');
      });

      it('includes token transfer and override calls in txs', async () => {
        setupMoneyAccountMocks({ recipient: MONEY_ACCOUNT_RECIPIENT_MOCK });
        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => QUOTE_MOCK,
        });

        await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: MONEY_ACCOUNT_TX_MOCK,
            transactionData: MONEY_ACCOUNT_TRANSACTION_DATA_MOCK,
          }),
        );

        const body = JSON.parse(
          successfulFetchMock.mock.calls[0][1]?.body as string,
        );

        expect(body.txs).toHaveLength(2);
        expect(body.txs[0].to).toBe(QUOTE_REQUEST_MOCK.targetTokenAddress);
        expect(body.txs[1].to).toBe(OVERRIDE_CALL_MOCK.to);
        expect(body.txs[1].data).toBe(OVERRIDE_CALL_MOCK.data);
      });

      it.each([{ calls: [] }, { calls: [OVERRIDE_CALL_MOCK] }])(
        'rejects a missing funding recipient with calls %j',
        async ({ calls }) => {
          setupMoneyAccountMocks();
          getPaymentOverrideDataMock.mockResolvedValue({ calls });

          await expect(
            getRelayQuotes(
              buildStrategyRequest({
                messenger,
                transaction: MONEY_ACCOUNT_TX_MOCK,
                transactionData: MONEY_ACCOUNT_TRANSACTION_DATA_MOCK,
              }),
            ),
          ).rejects.toThrow('Missing post-quote payment override recipient');
          expect(successfulFetchMock).not.toHaveBeenCalled();
        },
      );

      it('uses override recipient as funding recipient when provided', async () => {
        setupMoneyAccountMocks({ recipient: MONEY_ACCOUNT_RECIPIENT_MOCK });
        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => QUOTE_MOCK,
        });

        await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: MONEY_ACCOUNT_TX_MOCK,
            transactionData: MONEY_ACCOUNT_TRANSACTION_DATA_MOCK,
          }),
        );

        const body = JSON.parse(
          successfulFetchMock.mock.calls[0][1]?.body as string,
        );

        expect(body.txs[0].data).toContain(
          MONEY_ACCOUNT_RECIPIENT_MOCK.slice(2).toLowerCase(),
        );
        expect(body.recipient).toBe(QUOTE_REQUEST_MOCK.from);
      });

      it('does not set txs when payment override returns no calls', async () => {
        setupMoneyAccountMocks({ overrideCalls: [] });
        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => QUOTE_MOCK,
        });

        await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: MONEY_ACCOUNT_TX_MOCK,
            transactionData: MONEY_ACCOUNT_TRANSACTION_DATA_MOCK,
          }),
        );

        const body = JSON.parse(
          successfulFetchMock.mock.calls[0][1]?.body as string,
        );

        expect(body.txs).toBeUndefined();
        expect(body.tradeType).not.toBe('EXACT_OUTPUT');
      });

      it('normalizes authorization list from payment override data', async () => {
        setupMoneyAccountMocks();
        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => QUOTE_MOCK,
        });

        await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: MONEY_ACCOUNT_TX_MOCK,
            transactionData: MONEY_ACCOUNT_TRANSACTION_DATA_MOCK,
          }),
        );

        const body = JSON.parse(
          successfulFetchMock.mock.calls[0][1]?.body as string,
        );

        expect(body.authorizationList).toStrictEqual([
          expect.objectContaining({
            chainId: 1,
            nonce: 2,
            yParity: 1,
          }),
        ]);
      });

      it('passes amountHuman and transactionData to getPaymentOverrideData', async () => {
        setupMoneyAccountMocks();
        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => QUOTE_MOCK,
        });

        await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: MONEY_ACCOUNT_TX_MOCK,
            transactionData: MONEY_ACCOUNT_TRANSACTION_DATA_MOCK,
          }),
        );

        expect(getPaymentOverrideDataMock).toHaveBeenCalledWith(
          expect.objectContaining({
            amount: AMOUNT_HUMAN_MOCK,
            transaction: MONEY_ACCOUNT_TX_MOCK,
          }),
        );
      });

      it('defaults amountHuman to 0 when transactionData has no tokens', async () => {
        getControllerStateMock.mockReturnValue({
          transactionData: {
            [TRANSACTION_ID_MOCK]: {},
          },
        });

        getPaymentOverrideDataMock.mockResolvedValue({
          calls: [OVERRIDE_CALL_MOCK],
          recipient: MONEY_ACCOUNT_RECIPIENT_MOCK,
        });

        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => QUOTE_MOCK,
        });

        await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: MONEY_ACCOUNT_TX_MOCK,
            transactionData: MONEY_ACCOUNT_TRANSACTION_DATA_MOCK,
          }),
        );

        expect(getPaymentOverrideDataMock).toHaveBeenCalledWith(
          expect.objectContaining({ amount: '0' }),
        );
      });

      it('defaults call value to 0x0 when override call omits value', async () => {
        getControllerStateMock.mockReturnValue({
          transactionData: {
            [TRANSACTION_ID_MOCK]: {
              tokens: [
                {
                  amountHuman: AMOUNT_HUMAN_MOCK,
                  amountRaw: AMOUNT_RAW_MOCK,
                },
              ],
            },
          },
        });

        getPaymentOverrideDataMock.mockResolvedValue({
          calls: [{ to: OVERRIDE_CALL_MOCK.to, data: OVERRIDE_CALL_MOCK.data }],
          recipient: MONEY_ACCOUNT_RECIPIENT_MOCK,
        });

        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => QUOTE_MOCK,
        });

        await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: MONEY_ACCOUNT_TX_MOCK,
            transactionData: MONEY_ACCOUNT_TRANSACTION_DATA_MOCK,
          }),
        );

        const body = JSON.parse(
          successfulFetchMock.mock.calls[0][1]?.body as string,
        );

        expect(body.txs[1].value).toBe('0x0');
      });
    });

    describe('non-atomic post-quote (atomic: false)', () => {
      const NON_ATOMIC_TRANSACTION_DATA: Partial<TransactionData> = {
        ...POST_QUOTE_TRANSACTION_DATA_MOCK,
        atomic: false,
      };

      const CALLBACK_RECIPIENT_MOCK =
        '0xbb00000000000000000000000000000000000042' as Hex;

      beforeEach(() => {
        getControllerStateMock.mockReturnValue({
          transactionData: {},
        });

        getPaymentOverrideDataMock.mockResolvedValue({
          calls: [],
          recipient: CALLBACK_RECIPIENT_MOCK,
        });

        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => QUOTE_MOCK,
        });
      });

      it('does not embed transactions in the quote body when atomic is false', async () => {
        await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: TRANSACTION_META_MOCK,
            transactionData: {
              ...NON_ATOMIC_TRANSACTION_DATA,
              paymentOverride: PaymentOverride.MoneyAccount,
            },
          }),
        );

        const body = JSON.parse(
          successfulFetchMock.mock.calls[0][1]?.body as string,
        );

        expect(body.txs).toBeUndefined();
      });

      it('uses recipient from getPaymentOverrideData when atomic is false', async () => {
        getPaymentOverrideDataMock.mockResolvedValue({
          calls: [],
          recipient: CALLBACK_RECIPIENT_MOCK,
        });

        const result = await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: TRANSACTION_META_MOCK,
            transactionData: NON_ATOMIC_TRANSACTION_DATA,
          }),
        );

        const body = JSON.parse(
          successfulFetchMock.mock.calls[0][1]?.body as string,
        );

        expect(body.recipient).toBe(CALLBACK_RECIPIENT_MOCK);
        expect(result[0].request.recipient).toBe(CALLBACK_RECIPIENT_MOCK);
      });

      it('rejects a missing non-atomic override recipient', async () => {
        getPaymentOverrideDataMock.mockResolvedValue({ calls: [] });

        await expect(
          getRelayQuotes(
            buildStrategyRequest({
              messenger,
              transaction: TRANSACTION_META_MOCK,
              transactionData: NON_ATOMIC_TRANSACTION_DATA,
            }),
          ),
        ).rejects.toThrow('Missing post-quote payment override recipient');
        expect(successfulFetchMock).not.toHaveBeenCalled();
      });

      it('uses transaction from as recipient for non-post-quote when atomic is false', async () => {
        const transactionFrom =
          '0xcc00000000000000000000000000000000000042' as Hex;

        const result = await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: {
              ...TRANSACTION_META_MOCK,
              txParams: { from: transactionFrom },
            },
            transactionData: {
              ...TRANSACTION_DATA_MOCK,
              atomic: false,
              accountOverride: PAYER_ACCOUNT_ID_MOCK,
            },
          }),
        );

        const body = JSON.parse(
          successfulFetchMock.mock.calls[0][1]?.body as string,
        );

        expect(getPaymentOverrideDataMock).not.toHaveBeenCalled();
        expect(body.recipient).toBe(transactionFrom);
        expect(result[0].request.recipient).toBe(transactionFrom);
      });

      it('uses the shared payer and execution account for non-atomic deposits', async () => {
        await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: TRANSACTION_META_MOCK,
            transactionData: { ...TRANSACTION_DATA_MOCK, atomic: false },
          }),
        );

        const body = JSON.parse(
          successfulFetchMock.mock.calls[0][1]?.body as string,
        );

        expect(body.recipient).toBe(TRANSACTION_META_MOCK.txParams.from);
      });

      it('honours caller-specified refundTo when atomic is false', async () => {
        const refundTo = '0xaa00000000000000000000000000000000000042' as Hex;

        await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: TRANSACTION_META_MOCK,
            transactionData: { ...NON_ATOMIC_TRANSACTION_DATA, refundTo },
          }),
        );

        const body = JSON.parse(
          successfulFetchMock.mock.calls[0][1]?.body as string,
        );

        expect(body.refundTo).toBe(refundTo);
      });
    });

    const SOURCE_CAP_RAW = '100000000';
    const OLD_DEPOSIT_RAW = '50000000';
    const DISCOVERY_OUTPUT_RAW = '99000000';
    const UPDATED_DEPOSIT_DATA = '0xfeed' as Hex;

    const MONEY_ACCOUNT_MAX_REQUEST: QuoteRequest = {
      ...QUOTE_REQUEST_MOCK,
      atomic: false,
      isMaxAmount: true,
      sourceBalanceRaw: SOURCE_CAP_RAW,
      sourceTokenAmount: SOURCE_CAP_RAW,
      targetAmountMinimum: '0',
    };

    const MONEY_ACCOUNT_MAX_TRANSACTION_DATA: Partial<TransactionData> = {
      ...TRANSACTION_DATA_MOCK,
      atomic: false,
      isMaxAmount: true,
      paymentToken: { ...PAYMENT_TOKEN_MOCK, balanceRaw: SOURCE_CAP_RAW },
      sourceAmounts: [
        { ...SOURCE_AMOUNT_MOCK, sourceAmountRaw: SOURCE_CAP_RAW },
      ],
      tokens: [{ ...REQUIRED_TOKEN_MOCK, amountRaw: '0' }],
    };

    const MONEY_ACCOUNT_MAX_TRANSACTION = {
      ...TRANSACTION_META_MOCK,
      id: 'money-account-max-tx-1',
      chainId: QUOTE_REQUEST_MOCK.targetChainId,
      isGasFeeSponsored: true,
      nestedTransactions: [
        {
          data: '0xaaaa',
          type: TransactionType.moneyAccountDeposit,
        },
      ],
      requiredAssets: [{ amount: toHex(OLD_DEPOSIT_RAW) }],
      txParams: {
        data: '0xaaaa',
        from: FROM_MOCK,
        to: '0xbb00000000000000000000000000000000000001',
      },
      type: TransactionType.moneyAccountDeposit,
    } as TransactionMeta;

    function buildRelayQuote({
      amountIn = SOURCE_CAP_RAW,
      amountOut = DISCOVERY_OUTPUT_RAW,
      isExecute = true,
      requestId = '0x1',
      subsidizedAmountUsd = '1',
      tradeType = 'EXACT_INPUT',
    }: {
      amountIn?: string;
      amountOut?: string;
      isExecute?: boolean;
      requestId?: string;
      subsidizedAmountUsd?: string;
      tradeType?: 'EXACT_INPUT' | 'EXACT_OUTPUT';
    } = {}): RelayQuote {
      return {
        ...cloneDeep(QUOTE_MOCK),
        details: {
          ...QUOTE_MOCK.details,
          currencyIn: {
            ...QUOTE_MOCK.details.currencyIn,
            amount: amountIn,
            amountFormatted: amountIn,
            amountUsd: '1',
          },
          currencyOut: {
            ...QUOTE_MOCK.details.currencyOut,
            amount: amountOut,
            amountFormatted: amountOut,
            amountUsd: '1',
            minimumAmount: amountOut,
          },
        },
        fees: {
          ...QUOTE_MOCK.fees,
          subsidized: {
            amount: subsidizedAmountUsd,
            amountFormatted: subsidizedAmountUsd,
            amountUsd: subsidizedAmountUsd,
            currency: {
              address: SOURCE_TOKEN_ADDRESS_MOCK,
              chainId: 1,
              decimals: 6,
            },
            minimumAmount: subsidizedAmountUsd,
          },
        },
        metamask: {
          ...QUOTE_MOCK.metamask,
          isExecute,
        },
        request: {
          amount: amountIn,
          destinationChainId: Number(QUOTE_REQUEST_MOCK.targetChainId),
          destinationCurrency: QUOTE_REQUEST_MOCK.targetTokenAddress,
          originChainId: Number(SOURCE_CHAIN_ID_MOCK),
          originCurrency: SOURCE_TOKEN_ADDRESS_MOCK,
          recipient: FROM_MOCK,
          tradeType,
          user: FROM_MOCK,
        },
        steps: [{ ...STEP_MOCK, requestId }],
      };
    }

    function mockRelayResponses(
      discoveryQuote = buildRelayQuote(),
      promotionQuote = buildRelayQuote({
        amountIn: DISCOVERY_OUTPUT_RAW,
        requestId: '0x2',
        tradeType: 'EXACT_OUTPUT',
      }),
    ): void {
      successfulFetchMock
        .mockResolvedValueOnce({
          ok: true,
          json: async () => discoveryQuote,
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => promotionQuote,
        });
    }

    const validateRelayQuotesMock = vi.mocked(validateRelayQuotes);

    describe('subsidized max Money Account promotion', () => {
      beforeEach(() => {
        getRemoteFeatureFlagControllerStateMock.mockReturnValue({
          ...getDefaultRemoteFeatureFlagControllerState(),
          remoteFeatureFlags: {
            confirmations_pay_extended: {
              payStrategies: {
                relay: { atomicMaxEnabled: { default: true } },
              },
            },
          },
        });
        vi.mocked(getTokenInfo).mockReturnValue({
          decimals: 6,
          symbol: 'USDC',
        });
        getAmountDataMock.mockResolvedValue({
          updates: [
            {
              data: UPDATED_DEPOSIT_DATA,
              nestedTransactionIndex: 0,
            },
          ],
        });
      });

      it('promotes a subsidized non-atomic max Money Account quote to an atomic exact-output quote', async () => {
        mockRelayResponses();
        const originalRequest = cloneDeep(MONEY_ACCOUNT_MAX_REQUEST);
        const originalTransaction = cloneDeep(MONEY_ACCOUNT_MAX_TRANSACTION);

        const result = await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: MONEY_ACCOUNT_MAX_TRANSACTION,
            transactionData: MONEY_ACCOUNT_MAX_TRANSACTION_DATA,
          }),
        );

        expect(successfulFetchMock).toHaveBeenCalledTimes(2);
        expect(getAmountDataMock).toHaveBeenCalledWith({
          amount: DISCOVERY_OUTPUT_RAW,
          transaction: expect.objectContaining({
            nestedTransactions: [expect.objectContaining({ data: '0xaaaa' })],
            requiredAssets: [
              expect.objectContaining({ amount: toHex(OLD_DEPOSIT_RAW) }),
            ],
          }),
        });

        const promotionBody = JSON.parse(
          successfulFetchMock.mock.calls[1][1]?.body as string,
        );
        expect(promotionBody).toStrictEqual(
          expect.objectContaining({
            amount: DISCOVERY_OUTPUT_RAW,
            tradeType: 'EXACT_OUTPUT',
            txs: [
              expect.objectContaining({
                data: expect.stringContaining(
                  BigInt(DISCOVERY_OUTPUT_RAW).toString(16).padStart(64, '0'),
                ),
              }),
              expect.objectContaining({ data: DELEGATION_RESULT_MOCK.data }),
            ],
          }),
        );

        expect(getDelegationTransactionMock).toHaveBeenLastCalledWith({
          transaction: expect.objectContaining({
            nestedTransactions: [
              expect.objectContaining({ data: UPDATED_DEPOSIT_DATA }),
            ],
            requiredAssets: [
              expect.objectContaining({ amount: toHex(DISCOVERY_OUTPUT_RAW) }),
            ],
          }),
        });
        expect(result[0].request).toStrictEqual({
          ...MONEY_ACCOUNT_MAX_REQUEST,
          atomic: true,
          paymentOverride: undefined,
          recipient: FROM_MOCK,
          refundTo: undefined,
          targetAmountMinimum: DISCOVERY_OUTPUT_RAW,
        });
        expect(result[0].isInputBased).toBe(false);
        expect(result[0].sourceAmount.raw).toBe(DISCOVERY_OUTPUT_RAW);
        expect(MONEY_ACCOUNT_MAX_REQUEST).toStrictEqual(originalRequest);
        expect(MONEY_ACCOUNT_MAX_TRANSACTION).toStrictEqual(
          originalTransaction,
        );
      });

      it('does not attempt promotion when the atomic max promotion flag is off', async () => {
        mockRelayResponses();
        getRemoteFeatureFlagControllerStateMock.mockReturnValue({
          ...getDefaultRemoteFeatureFlagControllerState(),
          remoteFeatureFlags: {
            confirmations_pay_extended: {
              payStrategies: {
                relay: { atomicMaxEnabled: { default: false } },
              },
            },
          },
        });

        const result = await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: MONEY_ACCOUNT_MAX_TRANSACTION,
            transactionData: MONEY_ACCOUNT_MAX_TRANSACTION_DATA,
          }),
        );

        expect(result[0].request.atomic).toBe(false);
        expect(successfulFetchMock).toHaveBeenCalledTimes(1);
      });

      it('does not attempt promotion when the signing keyring requires MFA', async () => {
        mockRelayResponses();
        // `txParams.from` signs the delegation an atomic quote needs, so the
        // MFA check reads that rather than the request's payer account.
        keyringStateMock.mockReturnValue({
          isUnlocked: true,
          keyrings: [
            {
              type: 'MPC Money Keyring',
              accounts: [MONEY_ACCOUNT_MAX_TRANSACTION.txParams.from],
              metadata: { id: 'mpc-money-keyring', name: 'MPC Money Keyring' },
            },
          ],
        });

        const result = await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: MONEY_ACCOUNT_MAX_TRANSACTION,
            transactionData: MONEY_ACCOUNT_MAX_TRANSACTION_DATA,
          }),
        );

        expect(result[0].request).toStrictEqual({
          ...MONEY_ACCOUNT_MAX_REQUEST,
          paymentOverride: undefined,
          recipient: FROM_MOCK,
          refundTo: undefined,
        });
        expect(getAmountDataMock).not.toHaveBeenCalled();
        expect(successfulFetchMock).toHaveBeenCalledTimes(1);

        // The real guarantee: no target calls embedded, so no delegation is
        // signed per quote.
        const [, requestInit] = successfulFetchMock.mock.calls[0] as [
          unknown,
          RequestInit | undefined,
        ];
        const body = JSON.parse(requestInit?.body as string) as {
          txs?: unknown;
        };
        expect(body.txs).toBeUndefined();
      });

      it('promotes when a non-MFA keyring holds the signing account', async () => {
        mockRelayResponses();
        keyringStateMock.mockReturnValue({
          isUnlocked: true,
          keyrings: [
            {
              type: 'Money Keyring',
              accounts: [MONEY_ACCOUNT_MAX_TRANSACTION.txParams.from],
              metadata: { id: 'money-keyring', name: 'Money Keyring' },
            },
          ],
        });

        const result = await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: MONEY_ACCOUNT_MAX_TRANSACTION,
            transactionData: MONEY_ACCOUNT_MAX_TRANSACTION_DATA,
          }),
        );

        expect(result[0].request.atomic).toBe(true);
      });

      it('does not quote atomically when the signing keyring requires MFA and atomic is true', async () => {
        mockRelayResponses();
        keyringStateMock.mockReturnValue({
          isUnlocked: true,
          keyrings: [
            {
              type: 'MPC Money Keyring',
              accounts: [MONEY_ACCOUNT_MAX_TRANSACTION.txParams.from],
              metadata: { id: 'mpc-money-keyring', name: 'MPC Money Keyring' },
            },
          ],
        });

        const result = await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: MONEY_ACCOUNT_MAX_TRANSACTION,
            transactionData: {
              ...MONEY_ACCOUNT_MAX_TRANSACTION_DATA,
              atomic: true,
            },
          }),
        );

        expect(result[0].request).toStrictEqual({
          ...MONEY_ACCOUNT_MAX_REQUEST,
          atomic: false,
          paymentOverride: undefined,
          recipient: FROM_MOCK,
          refundTo: undefined,
        });
        expect(getAmountDataMock).not.toHaveBeenCalled();
        expect(successfulFetchMock).toHaveBeenCalledTimes(1);

        const [, requestInit] = successfulFetchMock.mock.calls[0] as [
          unknown,
          RequestInit | undefined,
        ];
        const body = JSON.parse(requestInit?.body as string) as {
          txs?: unknown;
        };
        expect(body.txs).toBeUndefined();
      });

      it('does not attempt promotion when the discovery quote is not subsidized', async () => {
        const unsubsidizedQuote = buildRelayQuote({ subsidizedAmountUsd: '0' });
        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => unsubsidizedQuote,
        });

        const result = await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: MONEY_ACCOUNT_MAX_TRANSACTION,
            transactionData: MONEY_ACCOUNT_MAX_TRANSACTION_DATA,
          }),
        );

        expect(successfulFetchMock).toHaveBeenCalledTimes(1);
        expect(getAmountDataMock).not.toHaveBeenCalled();
        expect(result[0].request.atomic).toBe(false);
        expect(result[0].original.request.amount).toBe(
          unsubsidizedQuote.request.amount,
        );
      });

      it.each([true, undefined])(
        'quotes the source budget directly instead of the old required amount with atomic %s',
        async (atomic) => {
          mockRelayResponses(buildRelayQuote({ amountOut: SOURCE_CAP_RAW }));

          const result = await getRelayQuotes(
            buildStrategyRequest({
              messenger,
              transaction: MONEY_ACCOUNT_MAX_TRANSACTION,
              transactionData: {
                ...MONEY_ACCOUNT_MAX_TRANSACTION_DATA,
                atomic,
                tokens: [
                  { ...REQUIRED_TOKEN_MOCK, amountRaw: OLD_DEPOSIT_RAW },
                ],
              },
            }),
          );

          expect(successfulFetchMock).toHaveBeenCalledTimes(1);
          const body = JSON.parse(
            successfulFetchMock.mock.calls[0][1]?.body as string,
          );
          expect(getAmountDataMock).toHaveBeenCalledWith({
            amount: SOURCE_CAP_RAW,
            transaction: expect.objectContaining({
              nestedTransactions: [expect.objectContaining({ data: '0xaaaa' })],
              requiredAssets: [
                expect.objectContaining({ amount: toHex(OLD_DEPOSIT_RAW) }),
              ],
            }),
          });
          expect(getDelegationTransactionMock).toHaveBeenCalledWith({
            transaction: expect.objectContaining({
              nestedTransactions: [
                expect.objectContaining({ data: UPDATED_DEPOSIT_DATA }),
              ],
              requiredAssets: [
                expect.objectContaining({
                  amount: toHex(SOURCE_CAP_RAW),
                }),
              ],
            }),
          });

          expect(body).toStrictEqual(
            expect.objectContaining({
              amount: SOURCE_CAP_RAW,
              tradeType: 'EXACT_OUTPUT',
              txs: [
                expect.objectContaining({
                  data: expect.stringContaining(
                    BigInt(SOURCE_CAP_RAW).toString(16).padStart(64, '0'),
                  ),
                }),
                expect.objectContaining({ data: DELEGATION_RESULT_MOCK.data }),
              ],
            }),
          );
          expect(result[0].request).toStrictEqual({
            ...MONEY_ACCOUNT_MAX_REQUEST,
            atomic: true,
            paymentOverride: undefined,
            recipient: FROM_MOCK,
            refundTo: undefined,
            targetAmountMinimum: SOURCE_CAP_RAW,
          });
          expect(result[0].isInputBased).toBe(false);
        },
      );

      it.each([
        {
          sourceDecimals: 6,
          targetDecimals: 18,
          sourceAmount: '100000001',
          targetAmount: '100000001000000000000',
        },
        {
          sourceDecimals: 18,
          targetDecimals: 6,
          sourceAmount: '100000001999999999999',
          targetAmount: '100000001',
        },
      ])(
        'converts $sourceDecimals source decimals to $targetDecimals target decimals without rounding up',
        async ({
          sourceDecimals,
          targetDecimals,
          sourceAmount,
          targetAmount,
        }) => {
          vi.mocked(getTokenInfo).mockImplementation((_messenger, address) => ({
            decimals:
              address === SOURCE_TOKEN_ADDRESS_MOCK
                ? sourceDecimals
                : targetDecimals,
            symbol: 'USDC',
          }));
          mockRelayResponses(
            buildRelayQuote({
              amountIn: sourceAmount,
              amountOut: targetAmount,
            }),
          );
          const transaction = cloneDeep(MONEY_ACCOUNT_MAX_TRANSACTION);

          const [quote] = await getRelayQuotes(
            buildStrategyRequest({
              messenger,
              transaction,
              transactionData: {
                ...MONEY_ACCOUNT_MAX_TRANSACTION_DATA,
                atomic: true,
                paymentToken: {
                  ...PAYMENT_TOKEN_MOCK,
                  balanceRaw: sourceAmount,
                },
                sourceAmounts: [
                  { ...SOURCE_AMOUNT_MOCK, sourceAmountRaw: sourceAmount },
                ],
              },
            }),
          );

          const body = JSON.parse(
            successfulFetchMock.mock.calls[0][1]?.body as string,
          );
          expect(body.amount).toBe(targetAmount);
          expect(body.tradeType).toBe('EXACT_OUTPUT');
          expect(body.txs[0].data).toContain(
            BigInt(targetAmount).toString(16).padStart(64, '0'),
          );
          expect(quote.request.targetAmountMinimum).toBe(targetAmount);
          expect(getAmountDataMock).toHaveBeenCalledWith({
            amount: targetAmount,
            transaction: expect.any(Object),
          });
          expect(successfulFetchMock).toHaveBeenCalledTimes(1);
          expect(transaction).toStrictEqual(MONEY_ACCOUNT_MAX_TRANSACTION);
        },
      );

      it.each([true, false])(
        'supports a non-Money Account transaction with atomic %s when enabled by the flag',
        async (atomic) => {
          mockRelayResponses();
          const [quote] = await getRelayQuotes(
            buildStrategyRequest({
              messenger,
              transaction: {
                ...MONEY_ACCOUNT_MAX_TRANSACTION,
                type: TransactionType.contractInteraction,
                nestedTransactions: [
                  {
                    data: '0xaaaa',
                    type: TransactionType.contractInteraction,
                  },
                ],
              },
              transactionData: {
                ...MONEY_ACCOUNT_MAX_TRANSACTION_DATA,
                atomic,
              },
            }),
          );

          expect(quote.request.atomic).toBe(true);
          expect(successfulFetchMock).toHaveBeenCalledTimes(atomic ? 1 : 2);
        },
      );

      it.each(['source', 'target'])(
        'rejects atomic max when %s token decimals are unavailable',
        async (missingToken) => {
          vi.mocked(getTokenInfo).mockImplementation((_messenger, address) =>
            (address === SOURCE_TOKEN_ADDRESS_MOCK) ===
            (missingToken === 'source')
              ? undefined
              : { decimals: 6, symbol: 'USDC' },
          );

          await expect(
            getRelayQuotes(
              buildStrategyRequest({
                messenger,
                transaction: MONEY_ACCOUNT_MAX_TRANSACTION,
                transactionData: {
                  ...MONEY_ACCOUNT_MAX_TRANSACTION_DATA,
                  atomic: true,
                },
              }),
            ),
          ).rejects.toThrow('Token decimals not found for atomic max quote');
          expect(successfulFetchMock).not.toHaveBeenCalled();
        },
      );

      it('falls back to non-atomic exact-input when the atomic hint is not subsidized', async () => {
        mockRelayResponses(
          buildRelayQuote({ subsidizedAmountUsd: '0' }),
          buildRelayQuote({ subsidizedAmountUsd: '0' }),
        );

        const result = await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: MONEY_ACCOUNT_MAX_TRANSACTION,
            transactionData: {
              ...MONEY_ACCOUNT_MAX_TRANSACTION_DATA,
              atomic: true,
              tokens: [{ ...REQUIRED_TOKEN_MOCK, amountRaw: OLD_DEPOSIT_RAW }],
            },
          }),
        );

        expect(successfulFetchMock).toHaveBeenCalledTimes(2);
        const hintBody = JSON.parse(
          successfulFetchMock.mock.calls[0][1]?.body as string,
        );
        expect(hintBody.tradeType).toBe('EXACT_OUTPUT');
        expect(hintBody.amount).toBe(SOURCE_CAP_RAW);
        expect(hintBody.txs).toHaveLength(2);
        const fallbackBody = JSON.parse(
          successfulFetchMock.mock.calls[1][1]?.body as string,
        );
        expect(fallbackBody.tradeType).toBe('EXACT_INPUT');
        expect(fallbackBody.amount).toBe(SOURCE_CAP_RAW);
        expect(fallbackBody.txs).toBeUndefined();
        expect(getAmountDataMock).toHaveBeenCalledTimes(1);
        expect(result[0].request.atomic).toBe(false);
        expect(result[0].isInputBased).toBe(true);
      });

      it('preserves max discovery fetch errors without attempting promotion', async () => {
        const abortError = new Error('aborted');
        abortError.name = 'AbortError';
        successfulFetchMock.mockRejectedValue(abortError);

        await expect(
          getRelayQuotes(
            buildStrategyRequest({
              messenger,
              transaction: MONEY_ACCOUNT_MAX_TRANSACTION,
              transactionData: {
                ...MONEY_ACCOUNT_MAX_TRANSACTION_DATA,
                atomic: false,
                tokens: [
                  { ...REQUIRED_TOKEN_MOCK, amountRaw: DISCOVERY_OUTPUT_RAW },
                ],
              },
            }),
          ),
        ).rejects.toThrow('aborted');

        expect(successfulFetchMock).toHaveBeenCalledTimes(1);
      });

      it('uses the source budget for atomic max when the original target is zero', async () => {
        mockRelayResponses();

        const result = await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: MONEY_ACCOUNT_MAX_TRANSACTION,
            transactionData: {
              ...MONEY_ACCOUNT_MAX_TRANSACTION_DATA,
              atomic: true,
              tokens: [{ ...REQUIRED_TOKEN_MOCK, amountRaw: '0' }],
            },
          }),
        );

        expect(successfulFetchMock).toHaveBeenCalledTimes(1);
        const body = JSON.parse(
          successfulFetchMock.mock.calls[0][1]?.body as string,
        );
        expect(body.tradeType).toBe('EXACT_OUTPUT');
        expect(body.amount).toBe(SOURCE_CAP_RAW);
        expect(body.txs).toHaveLength(2);
        expect(result[0].request.atomic).toBe(true);
        expect(result[0].request.isMaxAmount).toBe(true);
      });

      it.each([true, undefined])(
        'rejects included max transactions when atomic max is disabled despite atomic %s',
        async (atomic) => {
          successfulFetchMock.mockResolvedValue({
            ok: true,
            json: async () => buildRelayQuote({ subsidizedAmountUsd: '0' }),
          });
          getRemoteFeatureFlagControllerStateMock.mockReturnValue({
            ...getDefaultRemoteFeatureFlagControllerState(),
            remoteFeatureFlags: {
              confirmations_pay_extended: {
                payStrategies: {
                  relay: { atomicMaxEnabled: { default: false } },
                },
              },
            },
          });

          await expect(
            getRelayQuotes(
              buildStrategyRequest({
                messenger,
                transaction: MONEY_ACCOUNT_MAX_TRANSACTION,
                transactionData: {
                  ...MONEY_ACCOUNT_MAX_TRANSACTION_DATA,
                  atomic,
                  tokens: [
                    { ...REQUIRED_TOKEN_MOCK, amountRaw: DISCOVERY_OUTPUT_RAW },
                  ],
                },
              }),
            ),
          ).rejects.toThrow(
            'Max amount quotes do not support included transactions',
          );
          expect(successfulFetchMock).not.toHaveBeenCalled();
          expect(getAmountDataMock).not.toHaveBeenCalled();
        },
      );

      it('leaves non-max atomic exact-output quoting unchanged', async () => {
        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () =>
            buildRelayQuote({
              amountIn: DISCOVERY_OUTPUT_RAW,
              requestId: '0x-non-max',
              tradeType: 'EXACT_OUTPUT',
            }),
        });

        await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: MONEY_ACCOUNT_MAX_TRANSACTION,
            transactionData: {
              ...MONEY_ACCOUNT_MAX_TRANSACTION_DATA,
              atomic: true,
              isMaxAmount: false,
              tokens: [
                { ...REQUIRED_TOKEN_MOCK, amountRaw: DISCOVERY_OUTPUT_RAW },
              ],
            },
          }),
        );

        expect(successfulFetchMock).toHaveBeenCalledTimes(1);
        const body = JSON.parse(
          successfulFetchMock.mock.calls[0][1]?.body as string,
        );
        expect(body.tradeType).toBe('EXACT_OUTPUT');
        expect(body.amount).toBe(DISCOVERY_OUTPUT_RAW);
      });

      it('fails atomic promotion terminally when promotion loses subsidy after positive subsidy detection', async () => {
        mockRelayResponses(
          buildRelayQuote(),
          buildRelayQuote({
            requestId: '0x2',
            subsidizedAmountUsd: '0',
            tradeType: 'EXACT_OUTPUT',
          }),
        );

        await expect(
          getRelayQuotes(
            buildStrategyRequest({
              messenger,
              transaction: MONEY_ACCOUNT_MAX_TRANSACTION,
              transactionData: MONEY_ACCOUNT_MAX_TRANSACTION_DATA,
            }),
          ),
        ).rejects.toMatchObject({
          info: expect.objectContaining({
            reason: 'no-quotes',
            message: expect.stringContaining('Atomic promotion failed'),
          }),
        });
      });

      it('promotes an ERC-20 max quote above the spend cap, leaving balance enforcement to validation', async () => {
        mockRelayResponses(
          buildRelayQuote(),
          buildRelayQuote({
            amountIn: SOURCE_CAP_RAW,
            isExecute: false,
            requestId: '0x2',
            tradeType: 'EXACT_OUTPUT',
          }),
        );
        getGasFeeTokensMock.mockResolvedValue([GAS_FEE_TOKEN_MOCK]);

        const result = await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: {
              ...MONEY_ACCOUNT_MAX_TRANSACTION,
              isGasFeeSponsored: false,
            },
            transactionData: MONEY_ACCOUNT_MAX_TRANSACTION_DATA,
          }),
        );

        expect(result[0].request.atomic).toBe(true);
        expect(result[0].request.isMaxAmount).toBe(true);
      });

      it('promotes an ERC-20 max quote when source-token gas is present', async () => {
        mockRelayResponses(
          buildRelayQuote(),
          buildRelayQuote({
            amountIn: DISCOVERY_OUTPUT_RAW,
            isExecute: false,
            requestId: '0x2',
            tradeType: 'EXACT_OUTPUT',
          }),
        );
        getGasFeeTokensMock.mockResolvedValue([GAS_FEE_TOKEN_MOCK]);
        calculateGasFeeTokenCostMock.mockReturnValue({
          fiat: '1',
          human: '1',
          raw: '1000000',
          usd: '1',
        });

        const result = await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: {
              ...MONEY_ACCOUNT_MAX_TRANSACTION,
              isGasFeeSponsored: false,
            },
            transactionData: MONEY_ACCOUNT_MAX_TRANSACTION_DATA,
          }),
        );

        expect(result[0].request.atomic).toBe(true);
        expect(result[0].request.isMaxAmount).toBe(true);
      });

      it('promotes a native max quote above the spend cap, leaving balance enforcement to validation', async () => {
        const nativeTransactionData: Partial<TransactionData> = {
          ...TRANSACTION_DATA_MOCK,
          atomic: false,
          isMaxAmount: true,
          paymentToken: {
            ...PAYMENT_TOKEN_MOCK,
            assetId: buildCaipAssetType(
              SOURCE_CHAIN_ID_MOCK,
              NATIVE_TOKEN_ADDRESS,
            ),
            balanceRaw: SOURCE_CAP_RAW,
          },
          sourceAmounts: [
            { ...SOURCE_AMOUNT_MOCK, sourceAmountRaw: SOURCE_CAP_RAW },
          ],
          tokens: [{ ...REQUIRED_TOKEN_MOCK, amountRaw: '0' }],
        };
        mockRelayResponses(
          buildRelayQuote(),
          buildRelayQuote({
            amountIn: '99900000',
            isExecute: false,
            requestId: '0x2',
            tradeType: 'EXACT_OUTPUT',
          }),
        );
        getGasFeeTokensMock.mockResolvedValue([
          { ...GAS_FEE_TOKEN_MOCK, tokenAddress: NATIVE_TOKEN_ADDRESS },
        ]);
        calculateGasFeeTokenCostMock.mockReturnValue({
          fiat: '2',
          human: '2',
          raw: '2000000',
          usd: '2',
        });

        const result = await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: {
              ...MONEY_ACCOUNT_MAX_TRANSACTION,
              isGasFeeSponsored: false,
            },
            transactionData: nativeTransactionData,
          }),
        );

        expect(result[0].request.atomic).toBe(true);
        expect(result[0].request.isMaxAmount).toBe(true);
      });

      it('wraps validation failure on a promoted batch as terminal prefixed failure', async () => {
        mockRelayResponses();
        validateRelayQuotesMock.mockRejectedValueOnce(
          new Error('validation boom'),
        );

        await expect(
          getRelayQuotes(
            buildStrategyRequest({
              messenger,
              transaction: MONEY_ACCOUNT_MAX_TRANSACTION,
              transactionData: MONEY_ACCOUNT_MAX_TRANSACTION_DATA,
            }),
          ),
        ).rejects.toMatchObject({
          info: expect.objectContaining({
            reason: 'no-quotes',
            message: expect.stringContaining('Atomic promotion failed'),
          }),
        });
      });

      it('rethrows validation failure unwrapped when no quote was promoted', async () => {
        mockRelayResponses(buildRelayQuote({ subsidizedAmountUsd: '0' }));
        validateRelayQuotesMock.mockRejectedValueOnce(
          new Error('validation boom'),
        );

        await expect(
          getRelayQuotes(
            buildStrategyRequest({
              messenger,
              transaction: MONEY_ACCOUNT_MAX_TRANSACTION,
              transactionData: MONEY_ACCOUNT_MAX_TRANSACTION_DATA,
            }),
          ),
        ).rejects.toThrow('validation boom');
      });

      it('rethrows validation failure unwrapped for a plain non-max quote', async () => {
        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => QUOTE_MOCK,
        });
        validateRelayQuotesMock.mockRejectedValueOnce(
          new Error('validation boom'),
        );

        await expect(
          getRelayQuotes(
            buildStrategyRequest({
              messenger,
              transaction: TRANSACTION_META_MOCK,
              transactionData: TRANSACTION_DATA_MOCK,
            }),
          ),
        ).rejects.toThrow('validation boom');
      });

      it('fails atomic promotion terminally when the discovery target is not a positive integer', async () => {
        mockRelayResponses(buildRelayQuote({ amountOut: '0' }));

        await expect(
          getRelayQuotes(
            buildStrategyRequest({
              messenger,
              transaction: MONEY_ACCOUNT_MAX_TRANSACTION,
              transactionData: MONEY_ACCOUNT_MAX_TRANSACTION_DATA,
            }),
          ),
        ).rejects.toMatchObject({
          info: expect.objectContaining({
            reason: 'no-quotes',
            message: expect.stringContaining('Atomic promotion failed'),
          }),
        });
      });

      it('fails atomic promotion terminally when amount data returns no updates', async () => {
        mockRelayResponses();
        getAmountDataMock.mockResolvedValue({ updates: [] });

        await expect(
          getRelayQuotes(
            buildStrategyRequest({
              messenger,
              transaction: MONEY_ACCOUNT_MAX_TRANSACTION,
              transactionData: MONEY_ACCOUNT_MAX_TRANSACTION_DATA,
            }),
          ),
        ).rejects.toMatchObject({
          info: expect.objectContaining({
            reason: 'no-quotes',
            message: expect.stringContaining('Atomic promotion failed'),
          }),
        });
      });

      it('fails atomic promotion terminally when nested transactions are missing', async () => {
        mockRelayResponses();

        await expect(
          getRelayQuotes(
            buildStrategyRequest({
              messenger,
              transaction: {
                ...MONEY_ACCOUNT_MAX_TRANSACTION,
                nestedTransactions: [],
              },
              transactionData: MONEY_ACCOUNT_MAX_TRANSACTION_DATA,
            }),
          ),
        ).rejects.toMatchObject({
          info: expect.objectContaining({
            reason: 'no-quotes',
            message: expect.stringContaining('Atomic promotion failed'),
          }),
        });
      });

      it('fails atomic promotion terminally when an amount update references a missing nested transaction', async () => {
        mockRelayResponses();
        getAmountDataMock.mockResolvedValue({
          updates: [
            {
              data: UPDATED_DEPOSIT_DATA,
              nestedTransactionIndex: 5,
            },
          ],
        });

        await expect(
          getRelayQuotes(
            buildStrategyRequest({
              messenger,
              transaction: MONEY_ACCOUNT_MAX_TRANSACTION,
              transactionData: MONEY_ACCOUNT_MAX_TRANSACTION_DATA,
            }),
          ),
        ).rejects.toMatchObject({
          info: expect.objectContaining({
            reason: 'no-quotes',
            message: expect.stringContaining('Atomic promotion failed'),
          }),
        });
      });

      it('fails atomic promotion terminally when required assets are missing', async () => {
        mockRelayResponses();

        await expect(
          getRelayQuotes(
            buildStrategyRequest({
              messenger,
              transaction: {
                ...MONEY_ACCOUNT_MAX_TRANSACTION,
                requiredAssets: [],
              },
              transactionData: MONEY_ACCOUNT_MAX_TRANSACTION_DATA,
            }),
          ),
        ).rejects.toMatchObject({
          info: expect.objectContaining({
            reason: 'no-quotes',
            message: expect.stringContaining('Atomic promotion failed'),
          }),
        });
      });

      it('promotes when the discovery target needs normalization', async () => {
        mockRelayResponses(buildRelayQuote({ amountOut: '099000000' }));

        const result = await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: MONEY_ACCOUNT_MAX_TRANSACTION,
            transactionData: MONEY_ACCOUNT_MAX_TRANSACTION_DATA,
          }),
        );

        expect(result[0].request.atomic).toBe(true);
        expect(result[0].request.isMaxAmount).toBe(true);
      });

      it('fails atomic promotion terminally with string detail when promotion fails with a non-error', async () => {
        mockRelayResponses();
        getAmountDataMock.mockRejectedValueOnce('boom-string');

        await expect(
          getRelayQuotes(
            buildStrategyRequest({
              messenger,
              transaction: MONEY_ACCOUNT_MAX_TRANSACTION,
              transactionData: MONEY_ACCOUNT_MAX_TRANSACTION_DATA,
            }),
          ),
        ).rejects.toMatchObject({
          info: expect.objectContaining({
            detail: ['Atomic promotion failed: boom-string'],
            reason: 'no-quotes',
            message: expect.stringContaining('Atomic promotion failed'),
          }),
        });
      });

      it('validates the promoted batch carrying the embedded calls', async () => {
        mockRelayResponses();

        await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: MONEY_ACCOUNT_MAX_TRANSACTION,
            transactionData: MONEY_ACCOUNT_MAX_TRANSACTION_DATA,
          }),
        );
        expect(validateRelayQuotesMock).toHaveBeenCalledTimes(1);
        const validatedQuotes = validateRelayQuotesMock.mock.calls[0][0].quotes;
        expect(validatedQuotes).toHaveLength(1);
        expect(validatedQuotes[0].request.atomic).toBe(true);
        expect(validatedQuotes[0].request.targetAmountMinimum).toBe(
          DISCOVERY_OUTPUT_RAW,
        );
      });
    });

    describe('HyperLiquid source (isHyperliquidSource)', () => {
      const HL_TRANSACTION_DATA: Partial<TransactionData> = {
        ...POST_QUOTE_TRANSACTION_DATA_MOCK,
        isHyperliquidSource: true,
        sourceAmounts: [
          {
            ...POST_QUOTE_SOURCE_AMOUNT_MOCK,
            sourceAmountRaw: '100000000',
            sourceChainId: CHAIN_ID_ARBITRUM,
            sourceTokenAddress: ARBITRUM_USDC_ADDRESS,
          },
        ],
      };

      it('overrides source chain and token to HyperCore', async () => {
        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => QUOTE_MOCK,
        });

        await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: TRANSACTION_META_MOCK,
            transactionData: HL_TRANSACTION_DATA,
          }),
        );

        const body = JSON.parse(
          successfulFetchMock.mock.calls[0][1]?.body as string,
        );

        expect(body.originChainId).toBe(parseInt(CHAIN_ID_HYPERCORE, 16));
        expect(body.originCurrency).toBe('0x00000000000000000000000000000000');
      });

      it('shifts source amount by 2 decimals (8→6)', async () => {
        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => QUOTE_MOCK,
        });

        await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: TRANSACTION_META_MOCK,
            transactionData: HL_TRANSACTION_DATA,
          }),
        );

        const body = JSON.parse(
          successfulFetchMock.mock.calls[0][1]?.body as string,
        );

        expect(body.amount).toBe('10000000000');
      });

      it('zeroes source network fees (gasless)', async () => {
        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => QUOTE_MOCK,
        });

        const result = await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: TRANSACTION_META_MOCK,
            transactionData: HL_TRANSACTION_DATA,
          }),
        );

        const zeroAmount = { fiat: '0', human: '0', raw: '0', usd: '0' };

        expect(result[0].fees.sourceNetwork.estimate).toStrictEqual(zeroAmount);
        expect(result[0].fees.sourceNetwork.max).toStrictEqual(zeroAmount);
      });

      it('uses Arbitrum USDC fiat rate for source', async () => {
        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => QUOTE_MOCK,
        });

        await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: TRANSACTION_META_MOCK,
            transactionData: HL_TRANSACTION_DATA,
          }),
        );

        expect(getTokenFiatRateMock).toHaveBeenCalledWith(
          expect.anything(),
          ARBITRUM_USDC_ADDRESS,
          CHAIN_ID_ARBITRUM,
        );
      });
    });

    it('includes target network fee in quote', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      const result = await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(result[0].fees.targetNetwork).toStrictEqual({
        usd: '0',
        fiat: '0',
      });
    });

    it('includes target amount in quote', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      const result = await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(result[0].targetAmount).toStrictEqual({
        usd: '1.23',
        fiat: '2.46',
      });
    });

    it('does not add subsidized fee to target amount', async () => {
      const quoteMock = cloneDeep(QUOTE_MOCK);
      quoteMock.fees.subsidized = {
        amount: '500000000000000',
        amountFormatted: '0.0005',
        amountUsd: '0.50',
        currency: {
          address: '0xdef',
          chainId: 1,
          decimals: 18,
        },
        minimumAmount: '500000000000000',
      };

      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => quoteMock,
      });

      const result = await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: { ...TRANSACTION_DATA_MOCK, isMaxAmount: true },
        }),
      );

      expect(result[0].targetAmount).toStrictEqual({
        usd: '1.23',
        fiat: '2.46',
      });
    });

    it('uses amountFormatted as usd for target amount when target is a stablecoin', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      const result = await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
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
                chainId: CHAIN_ID_ARBITRUM,
              },
            ],
          },
        }),
      );

      expect(result[0].targetAmount).toStrictEqual({
        usd: '1',
        fiat: '2',
      });
    });

    it('uses amountUsd for target amount when target is not a stablecoin', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      const result = await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(result[0].targetAmount).toStrictEqual({
        usd: '1.23',
        fiat: '2.46',
      });
    });

    it('throws if fetching quote fails', async () => {
      successfulFetchMock.mockRejectedValue(new Error('Fetch error'));

      await expect(
        getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: TRANSACTION_META_MOCK,
            transactionData: TRANSACTION_DATA_MOCK,
          }),
        ),
      ).rejects.toThrow('Fetch error');
    });

    it('throws if source token fiat rate is unavailable', async () => {
      getTokenFiatRateMock.mockReturnValue(undefined);

      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      await expect(
        getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: TRANSACTION_META_MOCK,
            transactionData: TRANSACTION_DATA_MOCK,
          }),
        ),
      ).rejects.toThrow(`Source token fiat rate not found`);
    });

    it('requests exact input for Hyperliquid deposits without embedded transactions', async () => {
      const arbitrumToHyperliquidTransactionData: Partial<TransactionData> = {
        ...TRANSACTION_DATA_MOCK,
        sourceAmounts: [
          { ...SOURCE_AMOUNT_MOCK, targetTokenAddress: ARBITRUM_USDC_ADDRESS },
        ],
        tokens: [
          {
            ...REQUIRED_TOKEN_MOCK,
            address: ARBITRUM_USDC_ADDRESS,
            chainId: CHAIN_ID_ARBITRUM,
          },
        ],
      };

      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      const result = await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...PERPS_DEPOSIT_TRANSACTION_MOCK,
            type: TransactionType.perpsDeposit,
          },
          transactionData: arbitrumToHyperliquidTransactionData,
        }),
      );

      const body = JSON.parse(
        successfulFetchMock.mock.calls[0][1]?.body as string,
      );

      expect(body).toStrictEqual(
        expect.objectContaining({
          amount: QUOTE_REQUEST_MOCK.sourceTokenAmount,
          destinationChainId: 1337,
          destinationCurrency: '0x00000000000000000000000000000000',
          tradeType: 'EXACT_INPUT',
        }),
      );
      expect(result[0].request).toStrictEqual({
        ...QUOTE_REQUEST_MOCK,
        atomic: undefined,
        isMaxAmount: false,
        paymentOverride: undefined,
        recipient: FROM_MOCK,
        refundTo: undefined,
        targetAmountMinimum: '12300',
        targetChainId: CHAIN_ID_HYPERCORE,
        targetTokenAddress: '0x00000000000000000000000000000000',
      });
    });

    it('requests exact output for Hyperliquid deposit-and-order flows', async () => {
      const arbitrumToHyperliquidTransactionData: Partial<TransactionData> = {
        ...TRANSACTION_DATA_MOCK,
        sourceAmounts: [
          { ...SOURCE_AMOUNT_MOCK, targetTokenAddress: ARBITRUM_USDC_ADDRESS },
        ],
        tokens: [
          {
            ...REQUIRED_TOKEN_MOCK,
            address: ARBITRUM_USDC_ADDRESS,
            chainId: CHAIN_ID_ARBITRUM,
          },
        ],
      };

      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...PERPS_DEPOSIT_TRANSACTION_MOCK,
            type: TransactionType.perpsDepositAndOrder,
          },
          transactionData: arbitrumToHyperliquidTransactionData,
        }),
      );

      const body = JSON.parse(
        successfulFetchMock.mock.calls[0][1]?.body as string,
      );

      expect(body).toStrictEqual(
        expect.objectContaining({
          amount: '12300',
          tradeType: 'EXACT_OUTPUT',
        }),
      );
    });

    it('requests exact output for batched Predict deposit-and-order flows', async () => {
      const predictDepositAndOrderTransactionData: Partial<TransactionData> = {
        ...TRANSACTION_DATA_MOCK,
        sourceAmounts: [
          { ...SOURCE_AMOUNT_MOCK, targetTokenAddress: ARBITRUM_USDC_ADDRESS },
        ],
        tokens: [
          {
            ...REQUIRED_TOKEN_MOCK,
            address: ARBITRUM_USDC_ADDRESS,
            chainId: CHAIN_ID_ARBITRUM,
          },
        ],
      };

      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...TRANSACTION_META_MOCK,
            nestedTransactions: [
              { type: TransactionType.predictDepositAndOrder },
            ],
            type: TransactionType.batch,
          },
          transactionData: predictDepositAndOrderTransactionData,
        }),
      );

      const body = JSON.parse(
        successfulFetchMock.mock.calls[0][1]?.body as string,
      );

      expect(body).toStrictEqual(
        expect.objectContaining({
          amount: QUOTE_REQUEST_MOCK.targetAmountMinimum,
          tradeType: 'EXACT_OUTPUT',
        }),
      );
    });

    it('requests exact input for Predict deposits without embedded transactions', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...TRANSACTION_META_MOCK,
            type: TransactionType.predictDeposit,
          },
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      const body = JSON.parse(
        successfulFetchMock.mock.calls[0][1]?.body as string,
      );

      expect(body).toStrictEqual(
        expect.objectContaining({
          amount: QUOTE_REQUEST_MOCK.sourceTokenAmount,
          tradeType: 'EXACT_INPUT',
        }),
      );
    });

    it('requests exact input for non-Hyperliquid targets without embedded transactions', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      const body = JSON.parse(
        successfulFetchMock.mock.calls[0][1]?.body as string,
      );

      expect(body).toStrictEqual(
        expect.objectContaining({
          amount: QUOTE_REQUEST_MOCK.sourceTokenAmount,
          tradeType: 'EXACT_INPUT',
        }),
      );
    });

    it('does not convert to Hyperliquid deposit when parent transaction is not a Perps deposit', async () => {
      const arbitrumUsdcTransactionData: Partial<TransactionData> = {
        ...TRANSACTION_DATA_MOCK,
        sourceAmounts: [
          { ...SOURCE_AMOUNT_MOCK, targetTokenAddress: ARBITRUM_USDC_ADDRESS },
        ],
        tokens: [
          {
            ...REQUIRED_TOKEN_MOCK,
            address: ARBITRUM_USDC_ADDRESS,
            chainId: CHAIN_ID_ARBITRUM,
          },
        ],
      };

      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: arbitrumUsdcTransactionData,
        }),
      );

      const body = JSON.parse(
        successfulFetchMock.mock.calls[0][1]?.body as string,
      );

      expect(body).toStrictEqual(
        expect.objectContaining({
          destinationChainId: Number(CHAIN_ID_ARBITRUM),
          destinationCurrency: ARBITRUM_USDC_ADDRESS,
        }),
      );
    });

    it('does not convert to Hyperliquid deposit for post-quote requests targeting Arbitrum USDC', async () => {
      const postQuoteTransactionData: Partial<TransactionData> = {
        ...POST_QUOTE_TRANSACTION_DATA_MOCK,
        paymentToken: {
          ...DESTINATION_TOKEN_MOCK,
          assetId: buildCaipAssetType(CHAIN_ID_ARBITRUM, ARBITRUM_USDC_ADDRESS),
        },
        sourceAmounts: [
          {
            ...POST_QUOTE_SOURCE_AMOUNT_MOCK,
            targetTokenAddress: ARBITRUM_USDC_ADDRESS,
          },
        ],
      };

      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: postQuoteTransactionData,
        }),
      );

      const body = JSON.parse(
        successfulFetchMock.mock.calls[0][1]?.body as string,
      );

      expect(body.destinationChainId).toBe(Number(CHAIN_ID_ARBITRUM));
      expect(body.destinationCurrency).toBe(ARBITRUM_USDC_ADDRESS);
    });

    it('updates request if source is polygon native', async () => {
      getNativeTokenMock.mockReturnValue(
        '0x0000000000000000000000000000000000001010',
      );

      isEIP7702ChainMock.mockReturnValue(true);

      const polygonToHyperliquidTransactionData: Partial<TransactionData> = {
        ...TRANSACTION_DATA_MOCK,
        paymentToken: {
          ...PAYMENT_TOKEN_MOCK,
          assetId: buildCaipAssetType(
            CHAIN_ID_POLYGON,
            '0x0000000000000000000000000000000000001010',
          ),
        },
      };

      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: polygonToHyperliquidTransactionData,
        }),
      );

      const body = JSON.parse(
        successfulFetchMock.mock.calls[0][1]?.body as string,
      );

      expect(body).toStrictEqual(
        expect.objectContaining({
          originCurrency: NATIVE_TOKEN_ADDRESS,
        }),
      );
    });

    it('updates request if target is polygon native', async () => {
      const polygonTargetTransactionData: Partial<TransactionData> = {
        ...TRANSACTION_DATA_MOCK,
        sourceAmounts: [
          {
            ...SOURCE_AMOUNT_MOCK,
            targetTokenAddress: '0x0000000000000000000000000000000000001010',
          },
        ],
        tokens: [
          {
            ...REQUIRED_TOKEN_MOCK,
            address: '0x0000000000000000000000000000000000001010',
            chainId: CHAIN_ID_POLYGON,
          },
        ],
      };

      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: polygonTargetTransactionData,
        }),
      );

      const body = JSON.parse(
        successfulFetchMock.mock.calls[0][1]?.body as string,
      );

      expect(body).toStrictEqual(
        expect.objectContaining({
          destinationCurrency: NATIVE_TOKEN_ADDRESS,
        }),
      );
    });

    it('estimates gas for single transaction', async () => {
      const quoteMock = cloneDeep(QUOTE_MOCK);
      delete quoteMock.steps[0].items[0].data.gas;

      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => quoteMock,
      });

      estimateGasMock.mockResolvedValue({
        gas: toHex(50000),
        simulationFails: undefined,
      });

      await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(estimateGasMock).toHaveBeenCalledWith(
        {
          data: quoteMock.steps[0].items[0].data.data,
          from: quoteMock.steps[0].items[0].data.from,
          to: quoteMock.steps[0].items[0].data.to,
          value: toHex(300000),
        },
        NETWORK_CLIENT_ID_MOCK,
      );

      expect(calculateGasCostMock).toHaveBeenCalledWith(
        expect.objectContaining({ gas: 50000 }),
      );
    });

    it('uses fallback gas when estimateGas throws', async () => {
      const quoteMock = cloneDeep(QUOTE_MOCK);
      delete quoteMock.steps[0].items[0].data.gas;

      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => quoteMock,
      });

      estimateGasMock.mockRejectedValue(new Error('Estimation failed'));

      await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(calculateGasCostMock).toHaveBeenCalledWith(
        expect.objectContaining({ gas: 900000 }),
      );
    });

    it('uses fallback gas when estimation fails', async () => {
      const quoteMock = cloneDeep(QUOTE_MOCK);
      delete quoteMock.steps[0].items[0].data.gas;

      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => quoteMock,
      });

      estimateGasMock.mockResolvedValue({
        gas: toHex(50000),
        simulationFails: {
          debug: {},
        },
      });

      await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(calculateGasCostMock).toHaveBeenCalledWith(
        expect.objectContaining({ gas: 900000 }),
      );
    });

    it('uses estimated gas for multiple transactions', async () => {
      const quoteMock = cloneDeep(QUOTE_MOCK);
      quoteMock.steps[0].items.push({
        data: {
          chainId: 1,
          from: FROM_MOCK,
          to: '0x3' as Hex,
          data: '0x456' as Hex,
        },
      } as never);

      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => quoteMock,
      });

      estimateGasBatchMock.mockResolvedValue({
        totalGasLimit: 100000,
        gasLimits: [50000, 50000],
      });

      await getRelayQuotes(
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
            data: quoteMock.steps[0].items[0].data.data,
            to: quoteMock.steps[0].items[0].data.to,
          }),
          expect.objectContaining({
            data: quoteMock.steps[0].items[1].data.data,
            to: quoteMock.steps[0].items[1].data.to,
          }),
        ],
      });

      expect(calculateGasCostMock).toHaveBeenCalledWith(
        expect.objectContaining({ gas: 100000 }),
      );
    });

    it('uses batch estimation for multiple transactions even when the source chain does not support EIP-7702', async () => {
      const quoteMock = cloneDeep(QUOTE_MOCK);
      quoteMock.steps[0].items[0].data.gas = '30000';
      quoteMock.steps[0].items.push({
        data: {
          chainId: 1,
          from: FROM_MOCK,
          to: '0x3' as Hex,
          data: '0x456' as Hex,
        },
      } as never);

      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => quoteMock,
      });

      isEIP7702ChainMock.mockReturnValue(false);
      estimateGasBatchMock.mockResolvedValue({
        totalGasLimit: 80000,
        gasLimits: [30000, 50000],
      });

      const result = await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(estimateGasBatchMock).toHaveBeenCalledTimes(1);
      expect(estimateGasMock).not.toHaveBeenCalled();
      expect(result[0].original.metamask.gasLimits).toStrictEqual([
        30000, 50000,
      ]);
    });

    it('throws when estimateGasBatch fails', async () => {
      const quoteMock = cloneDeep(QUOTE_MOCK);
      quoteMock.steps[0].items.push({
        data: {
          chainId: 1,
          from: FROM_MOCK,
          to: '0x3' as Hex,
          data: '0x456' as Hex,
        },
      } as never);

      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => quoteMock,
      });

      estimateGasBatchMock.mockRejectedValue(
        new Error('Batch estimation failed'),
      );

      await expect(
        getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: TRANSACTION_META_MOCK,
            transactionData: TRANSACTION_DATA_MOCK,
          }),
        ),
      ).rejects.toThrow('Batch estimation failed');
    });

    it('includes gas limits in quote', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => QUOTE_MOCK,
      });

      const result = await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(result[0].original.metamask).toStrictEqual({
        gasLimits: [21000],
        is7702: false,
      });
    });

    it('includes empty value when not defined', async () => {
      const quoteMock = cloneDeep(QUOTE_MOCK);
      delete quoteMock.steps[0].items[0].data.value;
      delete quoteMock.steps[0].items[0].data.gas;

      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => quoteMock,
      });

      await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      );

      expect(estimateGasMock).toHaveBeenCalledWith(
        expect.objectContaining({ value: '0x0' }),
        NETWORK_CLIENT_ID_MOCK,
      );
    });

    it('throws when later relay transactions omit required estimation fields', async () => {
      const quoteMock = cloneDeep(QUOTE_MOCK);
      quoteMock.steps[0].items.push({
        data: {},
      } as never);

      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => quoteMock,
      });

      await expect(
        getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: TRANSACTION_META_MOCK,
            transactionData: TRANSACTION_DATA_MOCK,
          }),
        ),
      ).rejects.toThrow(Error);
    });

    it('throws when relay transaction estimation fields are missing', async () => {
      const quoteMock = cloneDeep(QUOTE_MOCK);
      quoteMock.steps[0].items = [
        {
          ...quoteMock.steps[0].items[0],
          data: {} as RelayTransactionStep['items'][0]['data'],
        },
      ];

      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => quoteMock,
      });

      await expect(
        getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: TRANSACTION_META_MOCK,
            transactionData: TRANSACTION_DATA_MOCK,
          }),
        ),
      ).rejects.toThrow(Error);
    });

    describe('Polymarket deposit-wallet source (isPolymarketDepositWallet)', () => {
      const DEPOSIT_WALLET_MOCK =
        '0x2222222222222222222222222222222222222222' as Hex;
      const POLYMARKET_REQUEST: QuoteRequest = {
        ...QUOTE_REQUEST_MOCK,
        isPolymarketDepositWallet: true,
        isPostQuote: true,
      };

      const POLYMARKET_TRANSACTION_DATA: Partial<TransactionData> = {
        ...POST_QUOTE_TRANSACTION_DATA_MOCK,
        isPolymarketDepositWallet: true,
      };

      it('overrides origin currency, user, refundTo and useDepositAddress on the quote body', async () => {
        polymarketGetDepositWalletAddressMock.mockResolvedValue(
          DEPOSIT_WALLET_MOCK,
        );

        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => QUOTE_MOCK,
        });

        const result = await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: TRANSACTION_META_MOCK,
            transactionData: POLYMARKET_TRANSACTION_DATA,
          }),
        );

        const body = JSON.parse(
          successfulFetchMock.mock.calls[0][1]?.body as string,
        );

        expect(body.originCurrency).toBe(POLYGON_USDCE_ADDRESS);
        expect(body.user).toBe(DEPOSIT_WALLET_MOCK);
        expect(body.refundTo).toBe(DEPOSIT_WALLET_MOCK);
        expect(body.useDepositAddress).toBe(true);
        expect(body.strict).toBe(true);
        expect(result[0].request).toStrictEqual({
          ...POLYMARKET_REQUEST,
          accountOverride: undefined,
          atomic: undefined,
          isHyperliquidSource: undefined,
          isMaxAmount: false,
          paymentOverride: undefined,
          recipient: FROM_MOCK,
          refundTo: undefined,
          targetAmountMinimum: '0',
        });
      });

      it('zeroes source network fees (gasless)', async () => {
        polymarketGetDepositWalletAddressMock.mockResolvedValue(
          DEPOSIT_WALLET_MOCK,
        );

        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => QUOTE_MOCK,
        });

        const result = await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: TRANSACTION_META_MOCK,
            transactionData: POLYMARKET_TRANSACTION_DATA,
          }),
        );

        const zeroAmount = { fiat: '0', human: '0', raw: '0', usd: '0' };

        expect(result[0].fees.sourceNetwork.estimate).toStrictEqual(zeroAmount);
        expect(result[0].fees.sourceNetwork.max).toStrictEqual(zeroAmount);
        expect(estimateGasMock).not.toHaveBeenCalled();
      });
    });

    describe('gas buffer support', () => {
      it('applies buffer to single transaction gas estimate', async () => {
        const quoteMock = cloneDeep(QUOTE_MOCK);
        delete quoteMock.steps[0].items[0].data.gas;

        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => quoteMock,
        });

        estimateGasMock.mockResolvedValue({
          gas: toHex(50000),
          simulationFails: undefined,
        });

        getGasBufferMock.mockReturnValue(1.5);

        await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: TRANSACTION_META_MOCK,
            transactionData: TRANSACTION_DATA_MOCK,
          }),
        );

        expect(calculateGasCostMock).toHaveBeenCalledWith(
          expect.objectContaining({ gas: 75000 }),
        );
      });

      it('applies buffer to per-entry batch gas estimates when transactions are estimated', async () => {
        const quoteMock = cloneDeep(QUOTE_MOCK);
        delete quoteMock.steps[0].items[0].data.gas;
        quoteMock.steps[0].items.push({
          data: {
            chainId: 1,
            from: FROM_MOCK,
            to: '0x3' as Hex,
            data: '0x456' as Hex,
          },
        } as never);

        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => quoteMock,
        });

        estimateGasBatchMock.mockResolvedValue({
          totalGasLimit: 80000,
          gasLimits: [35000, 45000],
        });

        getGasBufferMock.mockReturnValue(1.5);

        await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: TRANSACTION_META_MOCK,
            transactionData: TRANSACTION_DATA_MOCK,
          }),
        );

        expect(calculateGasCostMock).toHaveBeenCalledWith(
          expect.objectContaining({ gas: 120000 }),
        );
      });

      it('does not apply buffer to batch transaction gas estimates when estimates match params', async () => {
        const quoteMock = cloneDeep(QUOTE_MOCK);
        quoteMock.steps[0].items[0].data.gas = '30000';
        quoteMock.steps[0].items.push({
          data: {
            chainId: 1,
            from: FROM_MOCK,
            to: '0x3' as Hex,
            data: '0x456' as Hex,
            gas: '40000',
          },
        } as never);

        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => quoteMock,
        });

        estimateGasBatchMock.mockResolvedValue({
          totalGasLimit: 70000,
          gasLimits: [30000, 40000],
        });

        getGasBufferMock.mockReturnValue(1.5);

        await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: TRANSACTION_META_MOCK,
            transactionData: TRANSACTION_DATA_MOCK,
          }),
        );

        expect(calculateGasCostMock).toHaveBeenCalledWith(
          expect.objectContaining({ gas: 70000 }),
        );
      });

      it('applies buffer to batch with single transaction', async () => {
        const quoteMock = cloneDeep(QUOTE_MOCK);
        quoteMock.steps[0].items[0].data.gas = '30000';
        quoteMock.steps[0].items.push({
          data: {
            chainId: 1,
            from: FROM_MOCK,
            to: '0x3' as Hex,
            data: '0x456' as Hex,
            gas: '40000',
          },
        } as never);

        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => quoteMock,
        });

        estimateGasBatchMock.mockResolvedValue({
          totalGasLimit: 60000,
          gasLimits: [60000],
        });

        getGasBufferMock.mockReturnValue(1.5);

        await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: TRANSACTION_META_MOCK,
            transactionData: TRANSACTION_DATA_MOCK,
          }),
        );

        expect(calculateGasCostMock).toHaveBeenCalledWith(
          expect.objectContaining({ gas: 90000 }),
        );
      });

      it('applies mixed buffer to batch transactions when some match params and others do not', async () => {
        const quoteMock = cloneDeep(QUOTE_MOCK);
        quoteMock.steps[0].items[0].data.gas = '30000';
        quoteMock.steps[0].items.push({
          data: {
            chainId: 1,
            from: FROM_MOCK,
            to: '0x3' as Hex,
            data: '0x456' as Hex,
          },
        } as never);

        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => quoteMock,
        });

        estimateGasBatchMock.mockResolvedValue({
          totalGasLimit: 70000,
          gasLimits: [30000, 50000],
        });

        getGasBufferMock.mockReturnValue(1.5);

        await getRelayQuotes(
          buildStrategyRequest({
            messenger,
            transaction: TRANSACTION_META_MOCK,
            transactionData: TRANSACTION_DATA_MOCK,
          }),
        );

        expect(calculateGasCostMock).toHaveBeenCalledWith(
          expect.objectContaining({ gas: 105000 }),
        );
      });
    });
  });

  describe('HyperLiquid activation fee', () => {
    const HYPERLIQUID_REQUEST_MOCK: QuoteRequest = {
      from: FROM_MOCK,
      isHyperliquidSource: true,
      isPostQuote: true,
      sourceAccountId: `eip155:1337:${FROM_MOCK}`,
      sourceAssetId: 'eip155:1337/erc20:0x00000000000000000000000000000000',
      sourceBalanceRaw: '4800000',
      // $4.80 at 6 decimals; normalizeRequest shifts to 8 decimals.
      sourceTokenAmount: '4800000',
      targetAmountMinimum: '0',
      targetChainId: CHAIN_ID_ARBITRUM,
      targetTokenAddress: ARBITRUM_USDC_ADDRESS,
    };

    const HYPERLIQUID_TRANSACTION_DATA_MOCK: Partial<TransactionData> = {
      ...POST_QUOTE_TRANSACTION_DATA_MOCK,
      isHyperliquidSource: true,
      paymentToken: {
        ...DESTINATION_TOKEN_MOCK,
        assetId: buildCaipAssetType(CHAIN_ID_ARBITRUM, ARBITRUM_USDC_ADDRESS),
      },
      sourceAmounts: [
        {
          ...POST_QUOTE_SOURCE_AMOUNT_MOCK,
          sourceAmountRaw: '4800000',
          sourceBalanceRaw: '4800000',
          sourceChainId: CHAIN_ID_HYPERCORE,
          sourceTokenAddress: '0x00000000000000000000000000000000',
          targetTokenAddress: ARBITRUM_USDC_ADDRESS,
        },
      ],
    };

    const HYPERLIQUID_QUOTE_MOCK = {
      details: {
        currencyIn: {
          amount: '380000000',
          amountFormatted: '3.8',
          amountUsd: '3.8',
          currency: { chainId: 1337, decimals: 8 },
        },
        currencyOut: {
          amount: '3720000',
          amountFormatted: '3.72',
          amountUsd: '3.72',
          currency: { chainId: 42161, decimals: 6 },
          minimumAmount: '0',
        },
        timeEstimate: 30,
        totalImpact: { usd: '0.08' },
      },
      fees: { relayer: { amountUsd: '0' } },
      steps: [],
    } as unknown as RelayQuote;

    const PERPS_WITHDRAW_TRANSACTION_MOCK = {
      txParams: { from: FROM_MOCK },
      type: TransactionType.perpsWithdraw,
    } as TransactionMeta;

    const enableActivationFeeFlag = (): void => {
      getRemoteFeatureFlagControllerStateMock.mockReturnValue({
        ...getDefaultRemoteFeatureFlagControllerState(),
        remoteFeatureFlags: {
          confirmations_pay_post_quote: {
            overrides: {
              perpsWithdraw: {
                hyperliquidActivationFee: { enabled: true },
              },
            },
          },
        },
      });
    };

    it('reserves the fee and adds it to the provider fee when unactivated', async () => {
      enableActivationFeeFlag();

      successfulFetchMock
        .mockResolvedValueOnce({
          ok: true,
          json: async () => [
            {
              delta: {
                type: 'send',
                user: '0x6b9e773128f453f5c2c60935ee2de2cbc5390a24',
                destination: FROM_MOCK,
              },
            },
          ],
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => HYPERLIQUID_QUOTE_MOCK,
        });

      const result = await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: PERPS_WITHDRAW_TRANSACTION_MOCK,
          transactionData: HYPERLIQUID_TRANSACTION_DATA_MOCK,
        }),
      );

      const relayBody = JSON.parse(
        successfulFetchMock.mock.calls[1][1]?.body as string,
      );

      // $4.80 (480000000 after the 8-decimal shift) - $1.00 (100000000).
      expect(relayBody.amount).toBe('380000000');
      expect(result[0].fees.provider.usd).toBe('1.08');
      expect(result[0].request).toStrictEqual({
        ...HYPERLIQUID_REQUEST_MOCK,
        accountOverride: undefined,
        atomic: undefined,
        hyperliquidActivationFeeUsd: '1',
        isMaxAmount: false,
        isPolymarketDepositWallet: undefined,
        paymentOverride: undefined,
        recipient: FROM_MOCK,
        refundTo: undefined,
        sourceTokenAmount: '380000000',
      });
    });

    it('does not reserve the fee when the account is activated', async () => {
      enableActivationFeeFlag();

      successfulFetchMock
        .mockResolvedValueOnce({
          ok: true,
          json: async () => [
            {
              delta: {
                type: 'send',
                user: FROM_MOCK,
                destination: '0x6b9e773128f453f5c2c60935ee2de2cbc5390a24',
              },
            },
          ],
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => HYPERLIQUID_QUOTE_MOCK,
        });

      const result = await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: PERPS_WITHDRAW_TRANSACTION_MOCK,
          transactionData: HYPERLIQUID_TRANSACTION_DATA_MOCK,
        }),
      );

      const relayBody = JSON.parse(
        successfulFetchMock.mock.calls[1][1]?.body as string,
      );

      expect(relayBody.amount).toBe('480000000');
      expect(result[0].fees.provider.usd).toBe('0.08');
    });

    it('does not query HyperLiquid when the feature is disabled', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => HYPERLIQUID_QUOTE_MOCK,
      });

      const result = await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: PERPS_WITHDRAW_TRANSACTION_MOCK,
          transactionData: HYPERLIQUID_TRANSACTION_DATA_MOCK,
        }),
      );

      // Only the relay quote fetch is made; no HyperLiquid info call.
      expect(successfulFetchMock).toHaveBeenCalledTimes(1);

      const relayBody = JSON.parse(
        successfulFetchMock.mock.calls[0][1]?.body as string,
      );

      expect(relayBody.amount).toBe('480000000');
      expect(result[0].fees.provider.usd).toBe('0.08');
    });

    it('surfaces the activation fee in the provider fee even when subsidized', async () => {
      enableActivationFeeFlag();

      const subsidizedQuote = {
        ...HYPERLIQUID_QUOTE_MOCK,
        fees: {
          relayer: { amountUsd: '0' },
          subsidized: {
            amount: '1',
            amountFormatted: '1',
            amountUsd: '1',
            currency: { chainId: 1, address: '0xother', decimals: 6 },
            minimumAmount: '0',
          },
        },
      } as unknown as RelayQuote;

      successfulFetchMock
        .mockResolvedValueOnce({
          ok: true,
          json: async () => [
            {
              delta: {
                type: 'send',
                user: '0x6b9e773128f453f5c2c60935ee2de2cbc5390a24',
                destination: FROM_MOCK,
              },
            },
          ],
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => subsidizedQuote,
        });

      const result = await getRelayQuotes(
        buildStrategyRequest({
          messenger,
          transaction: PERPS_WITHDRAW_TRANSACTION_MOCK,
          transactionData: HYPERLIQUID_TRANSACTION_DATA_MOCK,
        }),
      );

      // The relay provider fee is subsidized to zero, but the $1 activation fee
      // (withheld from the source send) is still surfaced.
      expect(result[0].fees.provider.usd).toBe('1');
    });
  });
});
