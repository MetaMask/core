import type { Hex } from '@metamask/byte-utils';
import { TransactionType } from '@metamask/transaction-controller';
import type { TransactionMeta } from '@metamask/transaction-controller';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getMessengerMock } from '../../../tests/messenger-mock.js';
import { mockModuleExcept } from '../../../tests/mock-module-except.js';
import {
  ARBITRUM_USDC_ADDRESS,
  CHAIN_ID_ARBITRUM,
  CHAIN_ID_HYPERCORE,
  NATIVE_TOKEN_ADDRESS,
  PaymentOverride,
  POLYGON_USDCE_ADDRESS,
  TransactionPayStrategy,
} from '../../constants.js';
import type {
  GetDelegationTransactionCallback,
  QuoteRequest,
  TransactionPayFees,
} from '../../types.js';
import { getAssetAccount } from '../../utils/account.js';
import {
  getFeatureFlags,
  getSlippage,
  isEIP7702Chain,
  isServerGaslessEnabled,
} from '../../utils/feature-flags.js';
import { resolveGasStationCost } from '../../utils/gas-payment.js';
import { calculateGasCost, getGasFee } from '../../utils/gas.js';
import { applyHyperliquidActivationFee } from '../../utils/hyperliquid-activation.js';
import { getMaxQuotes, isAtomicMaxSupported } from '../../utils/max-quote.js';
import type { MaxQuotesRequest } from '../../utils/max-quote.js';
import {
  estimateSourceGas,
  getSourceTransactions,
} from '../../utils/quote-gas.js';
import {
  buildCaipAssetType,
  getAssetFiatRate,
  getNativeToken,
  getTokenBalance,
  getTokenFiatRate,
} from '../../utils/token.js';
import { TradeType } from '../../utils/trade-type.js';
import {
  SERVER_HYPERLIQUID_PERPS_USDC_ASSET,
  SERVER_LIGHTER_PERPS_USDC_ASSET,
} from './constants.js';
import { processLighterRequest } from './lighter.js';
import { fetchServerQuote } from './server-api.js';
import { getServerQuotes } from './server-quotes.js';
import {
  getServerSnapNetworkCost,
  getServerSnapSender,
  requoteServerSnapMax,
} from './server-snap.js';
import { validateServerQuotes } from './server-validation.js';
import type { ServerQuote } from './types.js';

vi.mock(import('./lighter.js'), async (importOriginal) => ({
  ...(await importOriginal()),
  processLighterRequest: vi.fn(),
}));
vi.mock(import('../../utils/feature-flags.js'), async (importOriginal) => ({
  ...(await importOriginal()),
  getFeatureFlags: vi.fn(),
  getSlippage: vi.fn(),
  isEIP7702Chain: vi.fn(),
  isServerGaslessEnabled: vi.fn(),
}));
vi.mock(import('./server-api.js'));
vi.mock(import('./server-snap.js'));
vi.mock(import('./server-validation.js'));
// `resolveGasPayment` is a pure resolver, so keep the real implementation and
// only stub the gas station lookup that performs network work. This lets the
// sponsorship and gas-fee-token modes be exercised for real.
vi.mock(import('../../utils/gas-payment.js'), async (importOriginal) => ({
  ...(await importOriginal()),
  resolveGasStationCost: vi.fn(),
}));
vi.mock(import('../../utils/gas.js'));
vi.mock(import('../../utils/hyperliquid-activation.js'));
vi.mock(import('../../utils/max-quote.js'));
vi.mock(import('../../utils/quote-gas.js'));
vi.mock(import('../../utils/token.js'), async (importOriginal) =>
  mockModuleExcept(await importOriginal(), [
    'buildCaipAssetType',
    'getEvmAsset',
    'getEvmQuoteSource',
    'isHyperliquidAsset',
    'isNonEvmAsset',
    'isPerpsBalanceAsset',
  ]),
);

vi.mock(import('../../utils/account.js'), async (importOriginal) => ({
  ...(await importOriginal()),
  getAssetAccount: vi.fn(),
}));

const FROM_MOCK = '0x1234567890123456789012345678901234567891' as Hex;
const SOURCE_TOKEN_ADDRESS_MOCK =
  '0xabc0000000000000000000000000000000000000' as Hex;
const TARGET_TOKEN_ADDRESS_MOCK =
  '0x1234567890123456789012345678901234567890' as Hex;
const SOURCE_ASSET_MOCK =
  `eip155:1/erc20:${SOURCE_TOKEN_ADDRESS_MOCK}` as const;
const TARGET_ASSET_MOCK =
  `eip155:2/erc20:${TARGET_TOKEN_ADDRESS_MOCK}` as const;
const TOKEN_TRANSFER_RECIPIENT_MOCK =
  '0x5678901234567890123456789012345678901234' as Hex;
const TOKEN_TRANSFER_DATA_MOCK =
  '0xa9059cbb0000000000000000000000005678901234567890123456789012345678901234000000000000000000000000000000000000000000000000000000000000007b' as Hex;
const HYPERLIQUID_BRIDGE_ADDRESS_MOCK =
  '0x2df1c51e09aecf9cacb7bc98cb1742757f163df7' as Hex;
const SOURCE_ACCOUNT_TRANSFER_DATA_MOCK =
  '0xa9059cbb0000000000000000000000001234567890123456789012345678901234567891000000000000000000000000000000000000000000000000000000000000007b' as Hex;

const TRANSACTION_META_MOCK = {
  txParams: { from: FROM_MOCK },
} as TransactionMeta;
const COMPLEX_TRANSACTION_META_MOCK = {
  txParams: { data: '0x1234', from: FROM_MOCK },
} as TransactionMeta;

const QUOTE_REQUEST_MOCK: QuoteRequest = {
  from: FROM_MOCK,
  sourceAccountId: `eip155:1:${FROM_MOCK}`,
  sourceAssetId: `eip155:1/erc20:${SOURCE_TOKEN_ADDRESS_MOCK}`,
  sourceBalanceRaw: '10000000000000000000',
  sourceTokenAmount: '1000000000000000000',
  targetAmountMinimum: '123',
  targetChainId: '0x2',
  targetTokenAddress: TARGET_TOKEN_ADDRESS_MOCK,
};

const FULFILLED_RESULT_MOCK = {
  provider: 'relay',
  quote: {
    duration: 42,
    fees: { metamask: '0', provider: '0.25', subsidized: false },
    gasless: true,
    id: 'quote-id',
    input: {
      asset: SOURCE_ASSET_MOCK,
      decimals: 18,
      formatted: '1.0',
      raw: '1000000000000000000',
    },
    output: {
      asset: TARGET_ASSET_MOCK,
      decimals: 6,
      formatted: '0.123',
      raw: '123',
    },
    steps: [
      {
        type: 'transaction' as const,
        chainId: 1,
        data: '0xdef' as Hex,
        to: '0x4560000000000000000000000000000000000000' as Hex,
        value: '0',
      },
    ],
  },
};

const SAFE_MOCK = '0x5afe000000000000000000000000000000000001' as Hex;
const DEPOSIT_WALLET_MOCK = '0xd000000000000000000000000000000000000001' as Hex;
const OVERRIDE_RECIPIENT_MOCK =
  '0xaaaa000000000000000000000000000000000002' as Hex;

const PREDICT_WITHDRAW_TRANSACTION_MOCK = {
  chainId: '0x1',
  txParams: {
    data: '0x6a761202',
    from: FROM_MOCK,
    gas: '0x186a0',
    to: SAFE_MOCK,
  },
  type: TransactionType.predictWithdraw,
} as unknown as TransactionMeta;

const DEPOSIT_STEP_MOCK = {
  chainId: 1,
  data: `0xa9059cbb${'1'.padStart(64, '0')}${'2'.padStart(64, '0')}` as Hex,
  to: SOURCE_TOKEN_ADDRESS_MOCK,
  type: 'transaction' as const,
  value: '0',
};

const NON_GASLESS_DEPOSIT_RESULT_MOCK = {
  ...FULFILLED_RESULT_MOCK,
  quote: {
    ...FULFILLED_RESULT_MOCK.quote,
    gasless: false,
    steps: [DEPOSIT_STEP_MOCK],
  },
};

const REJECTED_RESULT_MOCK = {
  error: { message: 'no route' },
  provider: 'relay',
};

const CONTRACT_CALL_TRANSACTION_MOCK = {
  nestedTransactions: [
    { data: '0x1234', to: '0xcontract' },
    { data: '0x5678', to: '0xcontract' },
  ],
  txParams: { from: FROM_MOCK },
} as TransactionMeta;

const DELEGATION_RESULT_MOCK = {
  authorizationList: [
    {
      address: '0x9990000000000000000000000000000000000000',
      chainId: '0x1',
      nonce: '0x2',
      r: '0x3',
      s: '0x4',
      yParity: '0x1',
    },
  ],
  data: '0x111' as Hex,
  to: '0x2220000000000000000000000000000000000000' as Hex,
  value: '0x333' as Hex,
} as Awaited<ReturnType<GetDelegationTransactionCallback>>;

describe('server-quotes', () => {
  const fetchServerQuoteMock = vi.mocked(fetchServerQuote);
  const getSlippageMock = vi.mocked(getSlippage);
  const isEIP7702ChainMock = vi.mocked(isEIP7702Chain);
  const {
    getControllerStateMock,
    getDelegationTransactionMock,
    getPaymentOverrideDataMock,
    messenger,
    polymarketGetDepositWalletAddressMock,
  } = getMessengerMock();

  beforeEach(() => {
    vi.resetAllMocks();

    fetchServerQuoteMock.mockResolvedValue({
      results: [FULFILLED_RESULT_MOCK],
    });
    getDelegationTransactionMock.mockResolvedValue(DELEGATION_RESULT_MOCK);
    getSlippageMock.mockReturnValue(0.005);
    isEIP7702ChainMock.mockReturnValue(false);
    vi.mocked(isServerGaslessEnabled).mockReturnValue(true);
    vi.mocked(getFeatureFlags).mockReturnValue({
      relayFallbackGas: '0x5208',
    } as never);
    vi.mocked(getNativeToken).mockReturnValue(
      '0x0000000000000000000000000000000000000000',
    );
    vi.mocked(getTokenBalance).mockReturnValue('0');
    vi.mocked(calculateGasCost).mockReturnValue({
      fiat: '0',
      human: '0',
      raw: '0',
      usd: '0',
    });
    vi.mocked(getGasFee).mockReturnValue({
      estimatedBaseFee: undefined,
      maxFeePerGas: '1000000000',
      maxPriorityFeePerGas: '500000000',
    });
    vi.mocked(estimateSourceGas).mockResolvedValue({
      gasLimits: [25000],
      is7702: false,
      totalGasEstimate: '0x5208',
      totalGasLimit: '0x7530',
    } as never);
    vi.mocked(resolveGasStationCost).mockResolvedValue({ isAvailable: false });
    vi.mocked(getMaxQuotes).mockImplementation(
      async ({ fullRequest, getQuotes, request }) =>
        getQuotes(request, fullRequest.transaction),
    );
    vi.mocked(isAtomicMaxSupported).mockReturnValue(false);
    vi.mocked(requoteServerSnapMax).mockImplementation(async (quote) => quote);
    vi.mocked(applyHyperliquidActivationFee).mockImplementation(
      async (request) => request,
    );
  });

  it('validates the normalized quotes', async () => {
    const abortController = new AbortController();

    const result = await getServerQuotes({
      accountSupports7702: true,
      from: FROM_MOCK,
      messenger,
      requests: [QUOTE_REQUEST_MOCK],
      signal: abortController.signal,
      transaction: TRANSACTION_META_MOCK,
    });

    expect(vi.mocked(validateServerQuotes)).toHaveBeenCalledWith({
      messenger,
      quotes: result,
      signal: abortController.signal,
      transaction: TRANSACTION_META_MOCK,
    });
  });

  it('does not validate when there are no quotes', async () => {
    fetchServerQuoteMock.mockResolvedValue({ results: [] });

    await getServerQuotes({
      accountSupports7702: true,
      from: FROM_MOCK,
      messenger,
      requests: [QUOTE_REQUEST_MOCK],
      transaction: TRANSACTION_META_MOCK,
    });

    expect(vi.mocked(validateServerQuotes)).not.toHaveBeenCalled();
  });

  it('throws validation errors', async () => {
    vi.mocked(validateServerQuotes).mockRejectedValue(
      new Error('Quote simulation failed'),
    );

    await expect(
      getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [QUOTE_REQUEST_MOCK],
        transaction: TRANSACTION_META_MOCK,
      }),
    ).rejects.toThrow('Quote simulation failed');
  });

  it('maps transactions without bundled calls to EXACT_INPUT quote requests', async () => {
    await getServerQuotes({
      accountSupports7702: true,
      messenger,
      requests: [QUOTE_REQUEST_MOCK],
      transaction: TRANSACTION_META_MOCK,
    });

    expect(fetchServerQuoteMock).toHaveBeenCalledWith(
      messenger,
      {
        sourceAsset: SOURCE_ASSET_MOCK,
        targetAsset: TARGET_ASSET_MOCK,
        amount: QUOTE_REQUEST_MOCK.sourceTokenAmount,
        tradeType: TradeType.ExactInput,
        sender: FROM_MOCK,
        recipient: FROM_MOCK,
        slippage: 50,
        supportsGasless: false,
      },
      undefined,
    );
  });

  it('requests the Lighter perps asset with the account index as recipient when the payment override is PerpsLighter', async () => {
    vi.mocked(processLighterRequest).mockResolvedValue({
      recipient: '770167',
    });

    const result = await getServerQuotes({
      accountSupports7702: true,
      from: FROM_MOCK,
      messenger,
      requests: [
        {
          ...QUOTE_REQUEST_MOCK,
          paymentOverride: PaymentOverride.PerpsLighter,
        },
      ],
      transaction: TRANSACTION_META_MOCK,
    });

    expect(fetchServerQuoteMock).toHaveBeenCalledWith(
      messenger,
      expect.objectContaining({
        sourceAsset: SOURCE_ASSET_MOCK,
        targetAsset: SERVER_LIGHTER_PERPS_USDC_ASSET,
        recipient: '770167',
      }),
      undefined,
    );
    expect(processLighterRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        paymentOverride: PaymentOverride.PerpsLighter,
      }),
      TRANSACTION_META_MOCK.txParams.from,
    );
    // The account index is used in the request body, but the original
    // recipient (FROM_MOCK) is preserved in the quote result.
    expect(result[0].request.recipient).toBe(FROM_MOCK);
  });

  it('requests an exact output Lighter quote on the target amount for perpsLighterDepositAndOrder', async () => {
    vi.mocked(processLighterRequest).mockResolvedValue({
      recipient: '770167',
    });

    const result = await getServerQuotes({
      accountSupports7702: true,
      from: FROM_MOCK,
      messenger,
      requests: [
        {
          ...QUOTE_REQUEST_MOCK,
          paymentOverride: PaymentOverride.PerpsLighter,
        },
      ],
      transaction: {
        ...TRANSACTION_META_MOCK,
        type: TransactionType.perpsLighterDepositAndOrder,
      },
    });

    expect(fetchServerQuoteMock).toHaveBeenCalledWith(
      messenger,
      expect.objectContaining({
        amount: QUOTE_REQUEST_MOCK.targetAmountMinimum,
        recipient: '770167',
        sourceAsset: SOURCE_ASSET_MOCK,
        targetAsset: SERVER_LIGHTER_PERPS_USDC_ASSET,
        tradeType: TradeType.ExactOutput,
      }),
      undefined,
    );
    expect(result[0].isInputBased).toBe(false);
  });

  describe('with a declared non-EVM target asset', () => {
    const targetAssetIdOverride =
      'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/slip44:501';
    const solanaAddress = '7Ec4QeG8wF3RnTjHDrTuYP8hVV7WYuPFyM4hZUodkG6Z';

    beforeEach(() => {
      vi.mocked(getAssetAccount).mockReturnValue({
        address: solanaAddress,
      } as ReturnType<typeof getAssetAccount>);
    });

    it('requests the asset for the account on its chain in the account group of the execution account', async () => {
      const result = await getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [{ ...QUOTE_REQUEST_MOCK, targetAssetIdOverride }],
        transaction: TRANSACTION_META_MOCK,
      });

      expect(fetchServerQuoteMock).toHaveBeenCalledWith(
        messenger,
        expect.objectContaining({
          recipient: solanaAddress,
          targetAsset: targetAssetIdOverride,
        }),
        undefined,
      );
      expect(getAssetAccount).toHaveBeenCalledWith(messenger, {
        accountOverride: undefined,
        assetId: targetAssetIdOverride,
        from: TRANSACTION_META_MOCK.txParams.from,
      });
      expect(result[0].request.recipient).toBe(
        TRANSACTION_META_MOCK.txParams.from,
      );
    });

    it('does not embed calls or require a second leg', async () => {
      const result = await getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [{ ...QUOTE_REQUEST_MOCK, targetAssetIdOverride }],
        transaction: COMPLEX_TRANSACTION_META_MOCK,
      });

      expect(fetchServerQuoteMock).toHaveBeenCalledWith(
        messenger,
        expect.not.objectContaining({ calls: expect.anything() }),
        undefined,
      );
      expect(result[0].requiresSecondLeg).toBe(false);
    });

    it('returns no quotes if there is no account on the chain of the asset', async () => {
      vi.mocked(getAssetAccount).mockImplementation(() => {
        throw new Error('Asset account not found');
      });

      const result = await getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [{ ...QUOTE_REQUEST_MOCK, targetAssetIdOverride }],
        transaction: TRANSACTION_META_MOCK,
      });

      expect(result).toStrictEqual([]);
      expect(fetchServerQuoteMock).not.toHaveBeenCalled();
    });
  });

  it('requests the Lighter perps asset when the target asset is Lighter, leaving the payment override free', async () => {
    vi.mocked(processLighterRequest).mockResolvedValue({
      recipient: '770167',
    });

    await getServerQuotes({
      accountSupports7702: true,
      from: FROM_MOCK,
      messenger,
      requests: [
        {
          ...QUOTE_REQUEST_MOCK,
          paymentOverride: PaymentOverride.MoneyAccount,
          targetAssetIdOverride: 'lighter:mainnet/perps:usdc',
        },
      ],
      transaction: TRANSACTION_META_MOCK,
    });

    expect(fetchServerQuoteMock).toHaveBeenCalledWith(
      messenger,
      expect.objectContaining({
        sourceAsset: SOURCE_ASSET_MOCK,
        targetAsset: SERVER_LIGHTER_PERPS_USDC_ASSET,
        recipient: '770167',
      }),
      undefined,
    );
    expect(processLighterRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        paymentOverride: PaymentOverride.MoneyAccount,
        targetAssetIdOverride: 'lighter:mainnet/perps:usdc',
      }),
      TRANSACTION_META_MOCK.txParams.from,
    );
  });

  it('requests the Lighter perps asset as the source of a flow that is not post-quote, for the account of the payer', async () => {
    const payer = '0x3333333333333333333333333333333333333333' as Hex;
    vi.mocked(processLighterRequest).mockResolvedValue({
      sender: '770167',
    });

    await getServerQuotes({
      accountSupports7702: true,
      from: payer,
      messenger,
      requests: [
        {
          ...QUOTE_REQUEST_MOCK,
          from: payer,
          sourceAccountId: `lighter:mainnet:${payer}`,
          sourceAssetId: 'lighter:mainnet/perps:usdc',
        },
      ],
      transaction: TRANSACTION_META_MOCK,
    });

    expect(fetchServerQuoteMock).toHaveBeenCalledWith(
      messenger,
      expect.objectContaining({
        sourceAsset: 'lighter:mainnet/perps:usdc',
        sender: '770167',
        supportsGasless: false,
      }),
      undefined,
    );
    expect(fetchServerQuoteMock.mock.calls[0][1].calls).toBeUndefined();
    expect(processLighterRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        from: payer,
        sourceAssetId: 'lighter:mainnet/perps:usdc',
      }),
      TRANSACTION_META_MOCK.txParams.from,
    );
  });

  it('requests the Lighter perps asset with the account index as sender when the source is Lighter', async () => {
    vi.mocked(processLighterRequest).mockResolvedValue({
      sender: '770167',
    });

    await getServerQuotes({
      accountSupports7702: true,
      from: FROM_MOCK,
      messenger,
      requests: [
        {
          ...QUOTE_REQUEST_MOCK,
          isPostQuote: true,
          sourceAccountId: `lighter:mainnet:${FROM_MOCK}`,
          sourceAssetId: 'lighter:mainnet/perps:usdc',
        },
      ],
      transaction: TRANSACTION_META_MOCK,
    });

    expect(fetchServerQuoteMock).toHaveBeenCalledWith(
      messenger,
      expect.objectContaining({
        sourceAsset: SERVER_LIGHTER_PERPS_USDC_ASSET,
        sender: '770167',
        recipient: FROM_MOCK,
        supportsGasless: false,
      }),
      undefined,
    );
    expect(fetchServerQuoteMock.mock.calls[0][1].calls).toBeUndefined();
    expect(processLighterRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        isPostQuote: true,
        sourceAssetId: 'lighter:mainnet/perps:usdc',
      }),
      TRANSACTION_META_MOCK.txParams.from,
    );
  });

  it('prices a Lighter source as USDC using the USD to fiat rate of the target token', async () => {
    vi.mocked(processLighterRequest).mockResolvedValue({ sender: '770167' });
    vi.mocked(getTokenFiatRate).mockReturnValue({
      fiatRate: '3',
      usdRate: '1.5',
    });

    const result = await getServerQuotes({
      accountSupports7702: true,
      from: FROM_MOCK,
      messenger,
      requests: [
        {
          ...QUOTE_REQUEST_MOCK,
          isPostQuote: true,
          sourceAccountId: `lighter:mainnet:${FROM_MOCK}`,
          sourceAssetId: 'lighter:mainnet/perps:usdc',
        },
      ],
      transaction: TRANSACTION_META_MOCK,
    });

    expect(getTokenFiatRate).toHaveBeenCalledTimes(1);
    expect(getTokenFiatRate).toHaveBeenCalledWith(
      messenger,
      QUOTE_REQUEST_MOCK.targetTokenAddress,
      QUOTE_REQUEST_MOCK.targetChainId,
    );
    expect(result[0].sourceAmount).toStrictEqual(
      expect.objectContaining({ fiat: '2', usd: '1' }),
    );
  });

  describe('Lighter transfer step', () => {
    const LIGHTER_STEP_MOCK = {
      type: 'lighterTransfer',
      toAccountIndex: 731033,
      assetIndex: 3,
      fromRouteType: 0,
      toRouteType: 0,
      amount: 1000000,
      usdcFee: 1000000,
      memo: `0x${'ab'.repeat(32)}`,
    } as const;

    async function getQuoteFees(): Promise<TransactionPayFees> {
      vi.mocked(processLighterRequest).mockResolvedValue({
        sender: '770167',
      });
      fetchServerQuoteMock.mockResolvedValue({
        results: [
          {
            ...FULFILLED_RESULT_MOCK,
            quote: {
              ...FULFILLED_RESULT_MOCK.quote,
              steps: [LIGHTER_STEP_MOCK],
            },
          },
        ],
      });

      const quotes = await getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [
          {
            ...QUOTE_REQUEST_MOCK,
            isPostQuote: true,
            sourceAccountId: `lighter:mainnet:${FROM_MOCK}`,
            sourceAssetId: 'lighter:mainnet/perps:usdc',
          },
        ],
        transaction: TRANSACTION_META_MOCK,
      });

      return quotes[0].fees;
    }

    it('uses the server provider fee without adding the transfer step fee', async () => {
      const fees = await getQuoteFees();

      expect(fees.provider.usd).toBe('0.25');
    });

    it('has no source network fee', async () => {
      const fees = await getQuoteFees();

      expect(fees.sourceNetwork.estimate.raw).toBe('0');
    });

    it('keeps the sender of the quote request for the transfer', async () => {
      vi.mocked(processLighterRequest).mockResolvedValue({
        sender: '770167',
      });
      fetchServerQuoteMock.mockResolvedValue({
        results: [
          {
            ...FULFILLED_RESULT_MOCK,
            quote: {
              ...FULFILLED_RESULT_MOCK.quote,
              steps: [LIGHTER_STEP_MOCK],
            },
          },
        ],
      });

      const quotes = await getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [
          {
            ...QUOTE_REQUEST_MOCK,
            isPostQuote: true,
            sourceAccountId: `lighter:mainnet:${FROM_MOCK}`,
            sourceAssetId: 'lighter:mainnet/perps:usdc',
          },
        ],
        transaction: TRANSACTION_META_MOCK,
      });

      expect(quotes[0].original.sender).toBe('770167');
    });
  });

  it('requests native tokens as SLIP-44 assets', async () => {
    await getServerQuotes({
      accountSupports7702: true,
      from: FROM_MOCK,
      messenger,
      requests: [
        {
          ...QUOTE_REQUEST_MOCK,
          sourceAccountId: `eip155:137:${FROM_MOCK}`,
          sourceAssetId: 'eip155:137/slip44:966',
          targetTokenAddress: NATIVE_TOKEN_ADDRESS,
        },
      ],
      transaction: TRANSACTION_META_MOCK,
    });

    expect(fetchServerQuoteMock).toHaveBeenCalledWith(
      messenger,
      expect.objectContaining({
        sourceAsset: 'eip155:137/slip44:966',
        targetAsset: 'eip155:2/slip44:60',
      }),
      undefined,
    );
  });

  it('maps max-amount transactions to input-based EXACT_INPUT quotes', async () => {
    const result = await getServerQuotes({
      accountSupports7702: true,
      messenger,
      requests: [{ ...QUOTE_REQUEST_MOCK, isMaxAmount: true }],
      transaction: TRANSACTION_META_MOCK,
    });

    expect(result[0].isInputBased).toBe(true);
    expect(fetchServerQuoteMock).toHaveBeenCalledWith(
      messenger,
      expect.objectContaining({
        amount: QUOTE_REQUEST_MOCK.sourceTokenAmount,
        tradeType: TradeType.ExactInput,
      }),
      undefined,
    );
  });

  it('requests an exact output on the target amount to the transfer recipient when isTrueExactOutput is set', async () => {
    const result = await getServerQuotes({
      accountSupports7702: true,
      from: FROM_MOCK,
      messenger,
      requests: [{ ...QUOTE_REQUEST_MOCK, isTrueExactOutput: true }],
      transaction: {
        txParams: { data: TOKEN_TRANSFER_DATA_MOCK, from: FROM_MOCK },
      } as TransactionMeta,
    });

    const body = fetchServerQuoteMock.mock.calls[0][1];

    expect(body).toStrictEqual(
      expect.objectContaining({
        amount: QUOTE_REQUEST_MOCK.targetAmountMinimum,
        useTrueExactOutput: true,
        recipient: TOKEN_TRANSFER_RECIPIENT_MOCK,
        tradeType: TradeType.ExactOutput,
      }),
    );
    expect(body.calls).toBeUndefined();
    expect(result[0].isInputBased).toBe(false);
  });

  it('omits useTrueExactOutput from the request when isTrueExactOutput is not set', async () => {
    await getServerQuotes({
      accountSupports7702: true,
      from: FROM_MOCK,
      messenger,
      requests: [QUOTE_REQUEST_MOCK],
      transaction: TRANSACTION_META_MOCK,
    });

    expect(fetchServerQuoteMock.mock.calls[0][1]).not.toHaveProperty(
      'useTrueExactOutput',
    );
  });

  it('decodes ERC-20 transfer calldata and uses the transfer recipient', async () => {
    await getServerQuotes({
      accountSupports7702: true,
      messenger,
      requests: [QUOTE_REQUEST_MOCK],
      transaction: {
        txParams: { data: TOKEN_TRANSFER_DATA_MOCK },
      } as TransactionMeta,
    });

    expect(fetchServerQuoteMock).toHaveBeenCalledWith(
      messenger,
      expect.objectContaining({ recipient: TOKEN_TRANSFER_RECIPIENT_MOCK }),
      undefined,
    );
    expect(getDelegationTransactionMock).not.toHaveBeenCalled();
  });

  it('pays ordinary post-quote withdrawals to the selected receiving account', async () => {
    const result = await getServerQuotes({
      accountSupports7702: true,
      from: FROM_MOCK,
      messenger,
      requests: [{ ...QUOTE_REQUEST_MOCK, isPostQuote: true }],
      transaction: {
        ...TRANSACTION_META_MOCK,
        nestedTransactions: [{ data: TOKEN_TRANSFER_DATA_MOCK }],
        txParams: { from: OVERRIDE_RECIPIENT_MOCK },
      },
    });

    expect(fetchServerQuoteMock.mock.calls[0][1].recipient).toBe(FROM_MOCK);
    expect(result[0].request.recipient).toBe(FROM_MOCK);
    expect(getPaymentOverrideDataMock).not.toHaveBeenCalled();
  });

  it.each([undefined, TOKEN_TRANSFER_RECIPIENT_MOCK])(
    'funds the execution account for atomic deposits regardless of request recipient (%s)',
    async (recipient) => {
      const MONEY_ACCOUNT_MOCK =
        '0xaaaa000000000000000000000000000000000001' as Hex;

      const result = await getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [{ ...QUOTE_REQUEST_MOCK, recipient }],
        transaction: {
          nestedTransactions: [{ data: '0x1234' }],
          txParams: { from: MONEY_ACCOUNT_MOCK },
        } as TransactionMeta,
      });

      expect(fetchServerQuoteMock).toHaveBeenCalledWith(
        messenger,
        expect.objectContaining({
          recipient: MONEY_ACCOUNT_MOCK,
          sender: FROM_MOCK,
        }),
        undefined,
      );

      // The embedded transfer funds the same account as the quote recipient.
      expect(fetchServerQuoteMock.mock.calls[0][1].calls?.[0]).toStrictEqual({
        data: '0xa9059cbb000000000000000000000000aaaa000000000000000000000000000000000001000000000000000000000000000000000000000000000000000000000000007b',
        to: TARGET_TOKEN_ADDRESS_MOCK,
        value: '0x0',
      });

      expect(result[0].request.recipient).toBe(MONEY_ACCOUNT_MOCK);
      expect(result[0].requiresSecondLeg).toBe(false);
    },
  );

  it('settles on the sender when no account override is active', async () => {
    await getServerQuotes({
      accountSupports7702: true,
      messenger,
      requests: [QUOTE_REQUEST_MOCK],
      transaction: {
        nestedTransactions: [{ data: '0x1234' }],
        txParams: { from: FROM_MOCK },
      } as TransactionMeta,
    });

    expect(fetchServerQuoteMock).toHaveBeenCalledWith(
      messenger,
      expect.objectContaining({ recipient: FROM_MOCK }),
      undefined,
    );
  });

  it('decodes ERC-20 transfer calldata from a single nested transaction', async () => {
    await getServerQuotes({
      accountSupports7702: true,
      messenger,
      requests: [QUOTE_REQUEST_MOCK],
      transaction: {
        nestedTransactions: [{ data: TOKEN_TRANSFER_DATA_MOCK }],
        txParams: {},
      } as TransactionMeta,
    });

    expect(fetchServerQuoteMock).toHaveBeenCalledWith(
      messenger,
      expect.objectContaining({ recipient: TOKEN_TRANSFER_RECIPIENT_MOCK }),
      undefined,
    );
  });

  it('builds calls from delegation for complex non-transfer transactions', async () => {
    await getServerQuotes({
      accountSupports7702: true,
      messenger,
      requests: [QUOTE_REQUEST_MOCK],
      transaction: COMPLEX_TRANSACTION_META_MOCK,
    });

    expect(fetchServerQuoteMock).toHaveBeenCalledWith(
      messenger,
      expect.objectContaining({
        authorizationList: [
          {
            address: DELEGATION_RESULT_MOCK.authorizationList?.[0].address,
            chainId: 1,
            nonce: 2,
            r: '0x3',
            s: '0x4',
            yParity: 1,
          },
        ],
        calls: [
          {
            data: SOURCE_ACCOUNT_TRANSFER_DATA_MOCK,
            to: TARGET_TOKEN_ADDRESS_MOCK,
            value: '0x0',
          },
          {
            data: DELEGATION_RESULT_MOCK.data,
            to: DELEGATION_RESULT_MOCK.to,
            value: DELEGATION_RESULT_MOCK.value,
          },
        ],
      }),
      undefined,
    );
  });

  it('omits authorizationList when the delegation does not carry one', async () => {
    getDelegationTransactionMock.mockResolvedValue({
      ...DELEGATION_RESULT_MOCK,
      authorizationList: [],
    });

    await getServerQuotes({
      accountSupports7702: true,
      messenger,
      requests: [QUOTE_REQUEST_MOCK],
      transaction: COMPLEX_TRANSACTION_META_MOCK,
    });

    expect(fetchServerQuoteMock).toHaveBeenCalledWith(
      messenger,
      expect.not.objectContaining({ authorizationList: expect.anything() }),
      undefined,
    );
  });

  it('keeps the authorizationList on the quote when the calls are embedded', async () => {
    const result = await getServerQuotes({
      accountSupports7702: true,
      from: FROM_MOCK,
      messenger,
      requests: [QUOTE_REQUEST_MOCK],
      transaction: COMPLEX_TRANSACTION_META_MOCK,
    });

    expect(result[0].original.authorizationList).toStrictEqual([
      {
        address: DELEGATION_RESULT_MOCK.authorizationList?.[0].address,
        chainId: 1,
        nonce: 2,
        r: '0x3',
        s: '0x4',
        yParity: 1,
      },
    ]);
  });

  it('omits the authorizationList from the quote when the calls are deferred', async () => {
    fetchServerQuoteMock.mockResolvedValue({
      results: [
        {
          ...FULFILLED_RESULT_MOCK,
          quote: { ...FULFILLED_RESULT_MOCK.quote, callsDeferred: true },
        },
      ],
    });

    const result = await getServerQuotes({
      accountSupports7702: true,
      from: FROM_MOCK,
      messenger,
      requests: [QUOTE_REQUEST_MOCK],
      transaction: COMPLEX_TRANSACTION_META_MOCK,
    });

    expect(result[0].original).not.toHaveProperty('authorizationList');
  });

  it('does not build delegation calls for Hypercore transactions', async () => {
    await getServerQuotes({
      accountSupports7702: true,
      messenger,
      requests: [
        {
          ...QUOTE_REQUEST_MOCK,
          targetChainId: CHAIN_ID_HYPERCORE,
        },
      ],
      transaction: COMPLEX_TRANSACTION_META_MOCK,
    });

    expect(fetchServerQuoteMock).toHaveBeenCalledWith(
      messenger,
      expect.not.objectContaining({ calls: expect.any(Array) }),
      undefined,
    );
    expect(getDelegationTransactionMock).not.toHaveBeenCalled();
  });

  it('sets supportsGasless when the account supports 7702 and the source chain is EIP-7702-capable', async () => {
    isEIP7702ChainMock.mockReturnValue(true);

    await getServerQuotes({
      accountSupports7702: true,
      messenger,
      requests: [QUOTE_REQUEST_MOCK],
      transaction: TRANSACTION_META_MOCK,
    });

    expect(fetchServerQuoteMock).toHaveBeenCalledWith(
      messenger,
      expect.objectContaining({ supportsGasless: true }),
      undefined,
    );
  });

  it('leaves supportsGasless false when the gasless flag is disabled', async () => {
    isEIP7702ChainMock.mockReturnValue(true);
    vi.mocked(isServerGaslessEnabled).mockReturnValue(false);

    await getServerQuotes({
      accountSupports7702: true,
      from: FROM_MOCK,
      messenger,
      requests: [QUOTE_REQUEST_MOCK],
      transaction: TRANSACTION_META_MOCK,
    });

    expect(isServerGaslessEnabled).toHaveBeenCalledWith(messenger);
    expect(fetchServerQuoteMock).toHaveBeenCalledWith(
      messenger,
      expect.objectContaining({ supportsGasless: false }),
      undefined,
    );
  });

  it.each([
    ['account does not support 7702', false, true],
    ['source chain is not an EIP-7702 chain', true, false],
  ])(
    'leaves supportsGasless false when %s',
    async (_label, supports7702, eip7702Chain) => {
      isEIP7702ChainMock.mockReturnValue(eip7702Chain);

      await getServerQuotes({
        accountSupports7702: supports7702,
        messenger,
        requests: [QUOTE_REQUEST_MOCK],
        transaction: TRANSACTION_META_MOCK,
      });

      expect(fetchServerQuoteMock).toHaveBeenCalledWith(
        messenger,
        expect.objectContaining({ supportsGasless: false }),
        undefined,
      );
    },
  );

  it('returns an empty array when all providers return only rejected results', async () => {
    fetchServerQuoteMock.mockResolvedValue({
      results: [REJECTED_RESULT_MOCK],
    });

    const result = await getServerQuotes({
      accountSupports7702: true,
      messenger,
      requests: [QUOTE_REQUEST_MOCK],
      transaction: TRANSACTION_META_MOCK,
    });

    expect(result).toStrictEqual([]);
  });

  it('throws an amount too low quote error when a provider rejects the amount as below its minimum', async () => {
    fetchServerQuoteMock.mockResolvedValue({
      results: [
        {
          error: {
            code: 'AMOUNT_TOO_LOW',
            message: 'Lighter USDC (Perp) transfer amount is too small',
          },
          provider: 'relay',
        },
      ],
    });

    await expect(
      getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [QUOTE_REQUEST_MOCK],
        transaction: TRANSACTION_META_MOCK,
      }),
    ).rejects.toMatchObject({
      info: {
        message: 'Lighter USDC (Perp) transfer amount is too small',
        reason: 'amount-too-low',
      },
    });
  });

  it('throws an insufficient source balance quote error when a provider rejects an EVM source as insufficient', async () => {
    fetchServerQuoteMock.mockResolvedValue({
      results: [
        {
          error: { code: 'INSUFFICIENT_FUNDS', message: 'Insufficient ETH' },
          provider: 'relay',
        },
      ],
    });

    await expect(
      getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [QUOTE_REQUEST_MOCK],
        transaction: TRANSACTION_META_MOCK,
      }),
    ).rejects.toMatchObject({
      info: {
        detail: ['Insufficient ETH'],
        message: 'Insufficient source balance for quote',
        reason: 'insufficient-source-balance',
      },
    });
  });

  it('returns the quote when another provider quotes a source one provider rejects as insufficient', async () => {
    fetchServerQuoteMock.mockResolvedValue({
      results: [
        {
          error: { code: 'INSUFFICIENT_FUNDS', message: 'Insufficient ETH' },
          provider: 'across',
        },
        FULFILLED_RESULT_MOCK,
      ],
    });

    const result = await getServerQuotes({
      accountSupports7702: true,
      from: FROM_MOCK,
      messenger,
      requests: [QUOTE_REQUEST_MOCK],
      transaction: TRANSACTION_META_MOCK,
    });

    expect(result).toHaveLength(1);
  });

  it('returns the quote when another provider quotes an amount one provider rejects as too low', async () => {
    fetchServerQuoteMock.mockResolvedValue({
      results: [
        {
          error: { code: 'AMOUNT_TOO_LOW', message: 'too small' },
          provider: 'across',
        },
        FULFILLED_RESULT_MOCK,
      ],
    });

    const result = await getServerQuotes({
      accountSupports7702: true,
      from: FROM_MOCK,
      messenger,
      requests: [QUOTE_REQUEST_MOCK],
      transaction: TRANSACTION_META_MOCK,
    });

    expect(result).toHaveLength(1);
  });

  it('passes gasless through to the normalized quote', async () => {
    fetchServerQuoteMock.mockResolvedValue({
      results: [
        {
          ...FULFILLED_RESULT_MOCK,
          quote: { ...FULFILLED_RESULT_MOCK.quote, gasless: true },
        },
      ],
    });

    const result = await getServerQuotes({
      accountSupports7702: true,
      messenger,
      requests: [QUOTE_REQUEST_MOCK],
      transaction: TRANSACTION_META_MOCK,
    });

    expect(result[0].original.gasless).toBe(true);
  });

  it('reports network fee from gasless quote separately from provider fee', async () => {
    fetchServerQuoteMock.mockResolvedValue({
      results: [
        {
          ...FULFILLED_RESULT_MOCK,
          quote: {
            ...FULFILLED_RESULT_MOCK.quote,
            fees: { ...FULFILLED_RESULT_MOCK.quote.fees, network: '0.1' },
            gasless: true,
          },
        },
      ],
    });

    const result = await getServerQuotes({
      accountSupports7702: true,
      from: FROM_MOCK,
      messenger,
      requests: [QUOTE_REQUEST_MOCK],
      transaction: TRANSACTION_META_MOCK,
    });

    const network = { fiat: '0.1', human: '0', raw: '0', usd: '0.1' };

    expect(result[0].fees.provider).toStrictEqual({
      fiat: '0.15',
      usd: '0.15',
    });
    expect(result[0].fees.sourceNetwork).toStrictEqual({
      estimate: network,
      max: network,
    });
  });

  it('caps network fee from gasless quote at provider fee', async () => {
    fetchServerQuoteMock.mockResolvedValue({
      results: [
        {
          ...FULFILLED_RESULT_MOCK,
          quote: {
            ...FULFILLED_RESULT_MOCK.quote,
            fees: { ...FULFILLED_RESULT_MOCK.quote.fees, network: '1' },
            gasless: true,
          },
        },
      ],
    });

    const result = await getServerQuotes({
      accountSupports7702: true,
      from: FROM_MOCK,
      messenger,
      requests: [QUOTE_REQUEST_MOCK],
      transaction: TRANSACTION_META_MOCK,
    });

    expect(result[0].fees.provider).toStrictEqual({ fiat: '0', usd: '0' });
    expect(result[0].fees.sourceNetwork.estimate.usd).toBe('0.25');
  });

  it('passes signature through to the normalized quote', async () => {
    fetchServerQuoteMock.mockResolvedValue({
      results: [
        {
          ...FULFILLED_RESULT_MOCK,
          quote: {
            ...FULFILLED_RESULT_MOCK.quote,
            signature: 'signature-mock',
          },
        },
      ],
    });

    const result = await getServerQuotes({
      accountSupports7702: true,
      from: FROM_MOCK,
      messenger,
      requests: [QUOTE_REQUEST_MOCK],
      transaction: TRANSACTION_META_MOCK,
    });

    expect(result[0].original.signature).toBe('signature-mock');
  });

  it('omits signature from the normalized quote when not returned', async () => {
    const result = await getServerQuotes({
      accountSupports7702: true,
      from: FROM_MOCK,
      messenger,
      requests: [QUOTE_REQUEST_MOCK],
      transaction: TRANSACTION_META_MOCK,
    });

    expect(result[0].original).not.toHaveProperty('signature');
  });

  it('normalizes network fees to zero for gasless quotes and uses the server strategy', async () => {
    const result = await getServerQuotes({
      accountSupports7702: true,
      messenger,
      requests: [QUOTE_REQUEST_MOCK],
      transaction: TRANSACTION_META_MOCK,
    });

    const { quote } = FULFILLED_RESULT_MOCK;

    expect(result).toStrictEqual([
      {
        dust: { fiat: '0', usd: '0' },
        estimatedDuration: quote.duration,
        fees: {
          metaMask: { fiat: '0', usd: '0' },
          provider: { fiat: quote.fees.provider, usd: quote.fees.provider },
          sourceNetwork: {
            estimate: { fiat: '0', human: '0', raw: '0', usd: '0' },
            max: { fiat: '0', human: '0', raw: '0', usd: '0' },
          },
          targetNetwork: { fiat: '0', usd: '0' },
        },
        isInputBased: true,
        original: {
          client: {
            gasLimits: [],
            is7702: false,
            maxFeePerGas: undefined,
            maxPriorityFeePerGas: undefined,
          },
          duration: quote.duration,
          fees: quote.fees,
          gasless: true,
          id: quote.id,
          input: quote.input,
          output: quote.output,
          provider: FULFILLED_RESULT_MOCK.provider,
          sender: FROM_MOCK,
          steps: quote.steps,
        },
        request: {
          ...QUOTE_REQUEST_MOCK,
          hyperliquidActivationFeeUsd: undefined,
          recipient: FROM_MOCK,
        },
        requiresSecondLeg: false,
        sourceAmount: {
          fiat: '0',
          human: quote.input.formatted,
          raw: quote.input.raw,
          usd: '0',
        },
        strategy: TransactionPayStrategy.Server,
        targetAmount: { fiat: '0', usd: '0' },
      },
    ]);
  });

  it('computes sourceAmount fiat and usd from token fiat rate when available', async () => {
    vi.mocked(getTokenFiatRate).mockReturnValue({
      fiatRate: '2',
      usdRate: '1.5',
    });

    const result = await getServerQuotes({
      accountSupports7702: true,
      messenger,
      requests: [QUOTE_REQUEST_MOCK],
      transaction: TRANSACTION_META_MOCK,
    });

    const { quote } = FULFILLED_RESULT_MOCK;

    expect(result[0].sourceAmount).toStrictEqual({
      fiat: '2',
      human: quote.input.formatted,
      raw: quote.input.raw,
      usd: '1.5',
    });
  });

  it('computes targetAmount fiat and usd from the target token fiat rate', async () => {
    vi.mocked(getTokenFiatRate).mockReturnValue({
      fiatRate: '2',
      usdRate: '1.5',
    });

    const result = await getServerQuotes({
      accountSupports7702: true,
      messenger,
      requests: [QUOTE_REQUEST_MOCK],
      transaction: TRANSACTION_META_MOCK,
    });

    expect(getTokenFiatRate).toHaveBeenCalledWith(
      messenger,
      QUOTE_REQUEST_MOCK.targetTokenAddress,
      QUOTE_REQUEST_MOCK.targetChainId,
    );

    // Output is `0.123`, so fiat is `0.123 * 2` and USD is `0.123 * 1.5`.
    expect(result[0].targetAmount).toStrictEqual({
      fiat: '0.246',
      usd: '0.1845',
    });
  });

  it('filters zero target amount requests unless they are post-quote or max amount requests', async () => {
    await getServerQuotes({
      accountSupports7702: true,
      messenger,
      requests: [
        { ...QUOTE_REQUEST_MOCK, targetAmountMinimum: '0' },
        { ...QUOTE_REQUEST_MOCK, isPostQuote: true, targetAmountMinimum: '0' },
        { ...QUOTE_REQUEST_MOCK, isMaxAmount: true, targetAmountMinimum: '0' },
      ],
      transaction: TRANSACTION_META_MOCK,
    });

    expect(fetchServerQuoteMock).toHaveBeenCalledTimes(2);
  });

  it('logs and returns empty array when fetchServerQuote throws', async () => {
    fetchServerQuoteMock.mockRejectedValue(new Error('network error'));

    const result = await getServerQuotes({
      accountSupports7702: true,
      messenger,
      requests: [QUOTE_REQUEST_MOCK],
      transaction: TRANSACTION_META_MOCK,
    });

    expect(result).toStrictEqual([]);
  });

  it('throws an amount too high quote error when a provider rejects the amount as above its maximum', async () => {
    fetchServerQuoteMock.mockResolvedValue({
      results: [
        {
          error: {
            alternativeSourceAssets: [
              'eip155:1/erc20:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
            ],
            code: 'AMOUNT_TOO_HIGH',
            maxAmountUsd: 500000,
            message:
              'relay amount 600000 USD exceeds the maximum of 500000 USD',
          },
          provider: 'relay',
        },
      ],
    });

    await expect(
      getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [QUOTE_REQUEST_MOCK],
        transaction: TRANSACTION_META_MOCK,
      }),
    ).rejects.toMatchObject({
      info: {
        alternativeSourceAssets: [
          'eip155:1/erc20:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
        ],
        maxAmountUsd: 500000,
        message: 'relay amount 600000 USD exceeds the maximum of 500000 USD',
        reason: 'amount-too-high',
      },
    });
  });

  it('omits missing and empty amount too high details from the quote error', async () => {
    fetchServerQuoteMock.mockResolvedValue({
      results: [
        {
          error: {
            alternativeSourceAssets: [],
            code: 'AMOUNT_TOO_HIGH',
            message: 'too large',
          },
          provider: 'relay',
        },
      ],
    });

    await expect(
      getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [QUOTE_REQUEST_MOCK],
        transaction: TRANSACTION_META_MOCK,
      }),
    ).rejects.toHaveProperty('info', {
      message: 'too large',
      reason: 'amount-too-high',
    });
  });

  it('returns the quote when another provider quotes an amount one provider rejects as too high', async () => {
    fetchServerQuoteMock.mockResolvedValue({
      results: [
        {
          error: { code: 'AMOUNT_TOO_HIGH', message: 'too large' },
          provider: 'relay',
        },
        FULFILLED_RESULT_MOCK,
      ],
    });

    const result = await getServerQuotes({
      accountSupports7702: true,
      from: FROM_MOCK,
      messenger,
      requests: [QUOTE_REQUEST_MOCK],
      transaction: TRANSACTION_META_MOCK,
    });

    expect(result).toHaveLength(1);
  });

  describe('non-gasless source network cost', () => {
    const GAS_ESTIMATE_MOCK = {
      fiat: '0',
      human: '0.001',
      raw: '1000000000000000',
      usd: '0',
    };

    const NON_GASLESS_RESULT_MOCK = {
      ...FULFILLED_RESULT_MOCK,
      quote: {
        ...FULFILLED_RESULT_MOCK.quote,
        gasless: false,
        steps: [
          {
            type: 'transaction' as const,
            chainId: 1,
            data: '0xdef' as Hex,
            maxFeePerGas: '0x1',
            maxPriorityFeePerGas: '0x1',
            to: '0x4560000000000000000000000000000000000000' as Hex,
            value: '0',
          },
        ],
      },
    };

    beforeEach(() => {
      vi.mocked(calculateGasCost).mockReturnValue(GAS_ESTIMATE_MOCK);
      vi.mocked(getTokenBalance).mockReturnValue('999999999999999999999');
      vi.mocked(resolveGasStationCost).mockResolvedValue({ isAvailable: true });
      fetchServerQuoteMock.mockResolvedValue({
        results: [NON_GASLESS_RESULT_MOCK],
      });
    });

    describe('sponsored same-chain route', () => {
      const SPONSORED_TRANSACTION_MOCK = {
        chainId: '0x1',
        isGasFeeSponsored: true,
        txParams: {},
      } as TransactionMeta;

      // Sponsorship only applies when the quote never leaves the parent
      // transaction's chain.
      const SAME_CHAIN_REQUEST_MOCK: QuoteRequest = {
        ...QUOTE_REQUEST_MOCK,
        targetChainId: '0x1',
      };

      it('zeroes source network fees', async () => {
        const result = await getServerQuotes({
          accountSupports7702: true,
          messenger,
          requests: [SAME_CHAIN_REQUEST_MOCK],
          transaction: SPONSORED_TRANSACTION_MOCK,
        });

        expect(result[0].fees.sourceNetwork.estimate).toStrictEqual(
          expect.objectContaining({ raw: '0' }),
        );
        expect(result[0].fees.sourceNetwork.max).toStrictEqual(
          expect.objectContaining({ raw: '0' }),
        );
      });

      it('reports a zero gas limit in 7702 mode', async () => {
        const result = await getServerQuotes({
          accountSupports7702: true,
          messenger,
          requests: [SAME_CHAIN_REQUEST_MOCK],
          transaction: SPONSORED_TRANSACTION_MOCK,
        });

        // Sponsored transactions go through the EIP-7702 gas station hook, so
        // no user-paid gas is required.
        expect(result[0].original.client.gasLimits).toStrictEqual([0]);
        expect(result[0].original.client.is7702).toBe(true);
      });

      it('skips gas estimation entirely', async () => {
        await getServerQuotes({
          accountSupports7702: true,
          messenger,
          requests: [SAME_CHAIN_REQUEST_MOCK],
          transaction: SPONSORED_TRANSACTION_MOCK,
        });

        expect(vi.mocked(estimateSourceGas)).not.toHaveBeenCalled();
        expect(vi.mocked(resolveGasStationCost)).not.toHaveBeenCalled();
      });

      it('does not zero fees when the route is cross-chain', async () => {
        const result = await getServerQuotes({
          accountSupports7702: true,
          messenger,
          requests: [QUOTE_REQUEST_MOCK],
          transaction: SPONSORED_TRANSACTION_MOCK,
        });

        expect(result[0].fees.sourceNetwork.estimate).toBe(GAS_ESTIMATE_MOCK);
      });

      it('does not zero fees when the account cannot sign 7702 authorizations', async () => {
        const result = await getServerQuotes({
          accountSupports7702: false,
          messenger,
          requests: [SAME_CHAIN_REQUEST_MOCK],
          transaction: SPONSORED_TRANSACTION_MOCK,
        });

        expect(result[0].fees.sourceNetwork.estimate).toBe(GAS_ESTIMATE_MOCK);
      });

      it('does not zero fees when the parent transaction is not sponsored', async () => {
        const result = await getServerQuotes({
          accountSupports7702: true,
          messenger,
          requests: [SAME_CHAIN_REQUEST_MOCK],
          transaction: {
            ...SPONSORED_TRANSACTION_MOCK,
            isGasFeeSponsored: false,
          },
        });

        expect(result[0].fees.sourceNetwork.estimate).toBe(GAS_ESTIMATE_MOCK);
      });
    });

    it('returns gas cost estimate and max when native balance is sufficient', async () => {
      vi.mocked(getTokenBalance).mockReturnValue('9999999999999999999999');

      const result = await getServerQuotes({
        accountSupports7702: true,
        messenger,
        requests: [QUOTE_REQUEST_MOCK],
        transaction: TRANSACTION_META_MOCK,
      });

      expect(result[0].fees.sourceNetwork.estimate).toBe(GAS_ESTIMATE_MOCK);
      expect(result[0].fees.sourceNetwork.max).toBe(GAS_ESTIMATE_MOCK);
    });

    it('returns estimate and max when gas station is not supported', async () => {
      vi.mocked(getTokenBalance).mockReturnValue('0');
      vi.mocked(resolveGasStationCost).mockResolvedValue({
        isAvailable: false,
      });

      const result = await getServerQuotes({
        accountSupports7702: true,
        messenger,
        requests: [QUOTE_REQUEST_MOCK],
        transaction: TRANSACTION_META_MOCK,
      });

      expect(result[0].fees.sourceNetwork.estimate).toBe(GAS_ESTIMATE_MOCK);
    });

    it('returns estimate and max when gas station cost is unavailable', async () => {
      vi.mocked(getTokenBalance).mockReturnValue('0');
      vi.mocked(resolveGasStationCost).mockResolvedValue({
        amount: undefined,
        isAvailable: true,
      });

      const result = await getServerQuotes({
        accountSupports7702: true,
        messenger,
        requests: [QUOTE_REQUEST_MOCK],
        transaction: TRANSACTION_META_MOCK,
      });

      expect(result[0].fees.sourceNetwork.estimate).toBe(GAS_ESTIMATE_MOCK);
    });

    it('returns gas fee token cost when gas station provides a cost', async () => {
      const GAS_FEE_TOKEN_COST = {
        fiat: '0',
        human: '0.5',
        raw: '500000',
        usd: '0',
      };

      vi.mocked(getTokenBalance).mockReturnValue('0');

      vi.mocked(resolveGasStationCost).mockResolvedValue({
        amount: GAS_FEE_TOKEN_COST,
        isAvailable: true,
      });

      const result = await getServerQuotes({
        accountSupports7702: true,
        messenger,
        requests: [QUOTE_REQUEST_MOCK],
        transaction: TRANSACTION_META_MOCK,
      });

      expect(result[0].fees.sourceNetwork.estimate).toBe(GAS_FEE_TOKEN_COST);
      expect(result[0].fees.isSourceGasFeeToken).toBe(true);
    });

    it.each([true, false])(
      'passes accountSupports7702 as %s to gas station',
      async (accountSupports7702) => {
        vi.mocked(getTokenBalance).mockReturnValue('0');

        await getServerQuotes({
          accountSupports7702,
          from: FROM_MOCK,
          messenger,
          requests: [QUOTE_REQUEST_MOCK],
          transaction: TRANSACTION_META_MOCK,
        });

        expect(vi.mocked(resolveGasStationCost)).toHaveBeenCalledWith(
          expect.objectContaining({ accountSupports7702 }),
        );
      },
    );

    it('passes every source transaction to the gas station', async () => {
      const SECOND_STEP_MOCK = {
        ...DEPOSIT_STEP_MOCK,
        data: '0x1234' as Hex,
        to: '0x0000000000000000000000000000000000000003' as Hex,
      };
      const SOURCE_TRANSACTIONS_MOCK = [
        { data: '0xabcd', to: '0x0000000000000000000000000000000000000004' },
      ] as never;

      vi.mocked(getTokenBalance).mockReturnValue('0');
      vi.mocked(getSourceTransactions).mockReturnValue(
        SOURCE_TRANSACTIONS_MOCK,
      );
      fetchServerQuoteMock.mockResolvedValue({
        results: [
          {
            ...NON_GASLESS_DEPOSIT_RESULT_MOCK,
            quote: {
              ...NON_GASLESS_DEPOSIT_RESULT_MOCK.quote,
              steps: [DEPOSIT_STEP_MOCK, SECOND_STEP_MOCK],
            },
          },
        ],
      });

      await getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [QUOTE_REQUEST_MOCK],
        transaction: TRANSACTION_META_MOCK,
      });

      expect(getSourceTransactions).toHaveBeenCalledWith({
        request: expect.objectContaining(QUOTE_REQUEST_MOCK),
        transaction: TRANSACTION_META_MOCK,
        transactions: [DEPOSIT_STEP_MOCK, SECOND_STEP_MOCK].map((step) => ({
          chainId: '0x1',
          data: step.data,
          from: FROM_MOCK,
          to: step.to,
          value: step.value,
        })),
      });
      expect(resolveGasStationCost).toHaveBeenCalledWith(
        expect.objectContaining({ transactions: SOURCE_TRANSACTIONS_MOCK }),
      );
    });

    it('zeroes source network fees when steps array is empty', async () => {
      fetchServerQuoteMock.mockResolvedValue({
        results: [
          {
            ...NON_GASLESS_RESULT_MOCK,
            quote: { ...NON_GASLESS_RESULT_MOCK.quote, steps: [] },
          },
        ],
      });

      const result = await getServerQuotes({
        accountSupports7702: true,
        messenger,
        requests: [QUOTE_REQUEST_MOCK],
        transaction: TRANSACTION_META_MOCK,
      });

      expect(result[0].fees.sourceNetwork.estimate).toStrictEqual({
        fiat: '0',
        human: '0',
        raw: '0',
        usd: '0',
      });
    });

    it('falls back to zero when step does not include gas fee fields', async () => {
      vi.mocked(getTokenBalance).mockReturnValue('0');
      fetchServerQuoteMock.mockResolvedValue({
        results: [
          {
            ...NON_GASLESS_RESULT_MOCK,
            quote: {
              ...NON_GASLESS_RESULT_MOCK.quote,
              steps: [
                {
                  type: 'transaction' as const,
                  chainId: 1,
                  data: '0xdef',
                  to: '0x4560000000000000000000000000000000000000',
                  value: '0',
                },
              ],
            },
          },
        ],
      });

      const result = await getServerQuotes({
        accountSupports7702: true,
        messenger,
        requests: [QUOTE_REQUEST_MOCK],
        transaction: TRANSACTION_META_MOCK,
      });

      expect(result[0].fees.sourceNetwork.estimate).toBe(GAS_ESTIMATE_MOCK);
    });

    it('uses the combined gas limit when the batch is EIP-7702', async () => {
      vi.mocked(getTokenBalance).mockReturnValue('9999999999999999999999');
      vi.mocked(estimateSourceGas).mockResolvedValue({
        gasLimits: [50000],
        is7702: true,
        totalGasEstimate: 42000,
        totalGasLimit: 50000,
      });

      const result = await getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [QUOTE_REQUEST_MOCK],
        transaction: TRANSACTION_META_MOCK,
      });

      expect(result[0].original.client).toStrictEqual(
        expect.objectContaining({ gasLimits: [50000], is7702: true }),
      );
    });

    it('passes zero maxFeePerGas to calculateGasCost when gas fee estimate returns undefined', async () => {
      vi.mocked(getTokenBalance).mockReturnValue('9999999999999999999999');
      vi.mocked(getGasFee).mockReturnValue({
        estimatedBaseFee: undefined,
        maxFeePerGas: undefined,
        maxPriorityFeePerGas: undefined,
      });
      fetchServerQuoteMock.mockResolvedValue({
        results: [
          {
            ...NON_GASLESS_RESULT_MOCK,
            quote: {
              ...NON_GASLESS_RESULT_MOCK.quote,
              steps: [
                {
                  type: 'transaction' as const,
                  chainId: 1,
                  data: '0xdef',
                  to: '0x4560000000000000000000000000000000000000',
                  value: '0',
                },
              ],
            },
          },
        ],
      });

      const result = await getServerQuotes({
        accountSupports7702: true,
        messenger,
        requests: [QUOTE_REQUEST_MOCK],
        transaction: TRANSACTION_META_MOCK,
      });

      expect(result[0].fees.sourceNetwork.estimate).toBe(GAS_ESTIMATE_MOCK);
      expect(vi.mocked(calculateGasCost)).toHaveBeenCalledWith(
        expect.objectContaining({
          maxFeePerGas: '0',
          maxPriorityFeePerGas: '0',
        }),
      );
    });

    it('zeroes source network fees when quote has no steps and is not gasless', async () => {
      fetchServerQuoteMock.mockResolvedValue({
        results: [
          {
            ...FULFILLED_RESULT_MOCK,
            quote: {
              ...FULFILLED_RESULT_MOCK.quote,
              gasless: false,
              steps: [],
            },
          },
        ],
      });

      const result = await getServerQuotes({
        accountSupports7702: true,
        messenger,
        requests: [QUOTE_REQUEST_MOCK],
        transaction: TRANSACTION_META_MOCK,
      });

      expect(result[0].fees.sourceNetwork.estimate).toStrictEqual(
        expect.objectContaining({ raw: '0' }),
      );
    });
  });

  describe('post-quote payment override', () => {
    const DEPOSIT_AMOUNT_RAW_MOCK = '1500000';
    const OVERRIDE_CALL_MOCK = {
      data: '0xoverride' as Hex,
      to: '0xcccc000000000000000000000000000000000000' as Hex,
      value: '0x0' as Hex,
    };

    beforeEach(() => {
      getControllerStateMock.mockReturnValue({
        transactionData: {
          [TRANSACTION_META_MOCK.id]: {
            tokens: [
              { amountHuman: '1.5', amountRaw: DEPOSIT_AMOUNT_RAW_MOCK },
            ],
          },
        },
      });

      getPaymentOverrideDataMock.mockResolvedValue({
        calls: [OVERRIDE_CALL_MOCK],
        recipient: TOKEN_TRANSFER_RECIPIENT_MOCK,
        authorizationList: undefined,
      });
    });

    it('rejects a missing recipient even when the override returns empty calls', async () => {
      getPaymentOverrideDataMock.mockResolvedValue({ calls: [] });

      const result = await getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [
          {
            ...QUOTE_REQUEST_MOCK,
            isPostQuote: true,
            paymentOverride: PaymentOverride.MoneyAccount,
          },
        ],
        transaction: TRANSACTION_META_MOCK,
      });

      expect(result).toStrictEqual([]);
      expect(fetchServerQuoteMock).not.toHaveBeenCalled();
    });

    it('adds override calls to server quote body when isPostQuote + MoneyAccount', async () => {
      await getServerQuotes({
        accountSupports7702: true,
        messenger,
        requests: [
          {
            ...QUOTE_REQUEST_MOCK,
            isPostQuote: true,
            paymentOverride: PaymentOverride.MoneyAccount,
          },
        ],
        transaction: TRANSACTION_META_MOCK,
      });

      expect(fetchServerQuoteMock).toHaveBeenCalledWith(
        messenger,
        expect.objectContaining({
          calls: expect.arrayContaining([
            expect.objectContaining({ to: OVERRIDE_CALL_MOCK.to }),
          ]),
        }),
        undefined,
      );
    });

    it('prices the quote as exact output on the deposit amount', async () => {
      await getServerQuotes({
        accountSupports7702: true,
        messenger,
        requests: [
          {
            ...QUOTE_REQUEST_MOCK,
            isPostQuote: true,
            paymentOverride: PaymentOverride.MoneyAccount,
          },
        ],
        transaction: TRANSACTION_META_MOCK,
      });

      expect(fetchServerQuoteMock).toHaveBeenCalledWith(
        messenger,
        expect.objectContaining({
          amount: DEPOSIT_AMOUNT_RAW_MOCK,
          tradeType: TradeType.ExactOutput,
        }),
        undefined,
      );
    });

    it('settles on the money account and carries only the deposit calls', async () => {
      await getServerQuotes({
        accountSupports7702: true,
        messenger,
        requests: [
          {
            ...QUOTE_REQUEST_MOCK,
            isPostQuote: true,
            paymentOverride: PaymentOverride.MoneyAccount,
          },
        ],
        transaction: TRANSACTION_META_MOCK,
      });

      // The deposit calls are delegated from the money account, so the funds
      // must settle there directly rather than on the EOA behind a forwarding
      // transfer that only runs if the provider executes the calls.
      expect(fetchServerQuoteMock).toHaveBeenCalledWith(
        messenger,
        expect.objectContaining({
          calls: [OVERRIDE_CALL_MOCK],
          recipient: TOKEN_TRANSFER_RECIPIENT_MOCK,
        }),
        undefined,
      );
      expect(getPaymentOverrideDataMock).toHaveBeenCalledTimes(1);
    });

    it('rejects the quote when the override returns no recipient', async () => {
      getPaymentOverrideDataMock.mockResolvedValue({
        calls: [OVERRIDE_CALL_MOCK],
        recipient: undefined,
        authorizationList: undefined,
      });

      const result = await getServerQuotes({
        accountSupports7702: true,
        messenger,
        requests: [
          {
            ...QUOTE_REQUEST_MOCK,
            isPostQuote: true,
            paymentOverride: PaymentOverride.MoneyAccount,
          },
        ],
        transaction: TRANSACTION_META_MOCK,
      });

      expect(result).toStrictEqual([]);
      expect(fetchServerQuoteMock).not.toHaveBeenCalled();
    });

    it('attaches authorizationList when getPaymentOverrideData returns one', async () => {
      getPaymentOverrideDataMock.mockResolvedValue({
        calls: [OVERRIDE_CALL_MOCK],
        recipient: TOKEN_TRANSFER_RECIPIENT_MOCK,
        authorizationList: [
          {
            address: '0xaaaa000000000000000000000000000000000000',
            chainId: '0x1',
            nonce: '0x1',
            r: '0xr',
            s: '0xs',
            yParity: '0x1',
          },
        ],
      });

      await getServerQuotes({
        accountSupports7702: true,
        messenger,
        requests: [
          {
            ...QUOTE_REQUEST_MOCK,
            isPostQuote: true,
            paymentOverride: PaymentOverride.MoneyAccount,
          },
        ],
        transaction: TRANSACTION_META_MOCK,
      });

      expect(fetchServerQuoteMock).toHaveBeenCalledWith(
        messenger,
        expect.objectContaining({
          authorizationList: expect.arrayContaining([
            expect.objectContaining({
              address: '0xaaaa000000000000000000000000000000000000',
            }),
          ]),
        }),
        undefined,
      );
    });

    it('falls back to 0 amount when transactionData has no tokens', async () => {
      getControllerStateMock.mockReturnValue({
        transactionData: {},
      });

      await getServerQuotes({
        accountSupports7702: true,
        messenger,
        requests: [
          {
            ...QUOTE_REQUEST_MOCK,
            isPostQuote: true,
            paymentOverride: PaymentOverride.MoneyAccount,
          },
        ],
        transaction: TRANSACTION_META_MOCK,
      });

      expect(getPaymentOverrideDataMock).toHaveBeenCalledWith(
        expect.objectContaining({ amount: '0' }),
      );
    });

    it('defaults override call value to 0x0 when call.value is undefined', async () => {
      getPaymentOverrideDataMock.mockResolvedValue({
        calls: [
          {
            to: '0xcccc000000000000000000000000000000000000',
            data: '0xdata',
          },
        ],
        recipient: TOKEN_TRANSFER_RECIPIENT_MOCK,
        authorizationList: undefined,
      });

      await getServerQuotes({
        accountSupports7702: true,
        messenger,
        requests: [
          {
            ...QUOTE_REQUEST_MOCK,
            isPostQuote: true,
            paymentOverride: PaymentOverride.MoneyAccount,
          },
        ],
        transaction: TRANSACTION_META_MOCK,
      });

      expect(fetchServerQuoteMock).toHaveBeenCalledWith(
        messenger,
        expect.objectContaining({
          calls: expect.arrayContaining([
            expect.objectContaining({
              to: '0xcccc000000000000000000000000000000000000',
              value: '0x0',
            }),
          ]),
        }),
        undefined,
      );
    });

    it('skips override when getPaymentOverrideData returns empty calls', async () => {
      getPaymentOverrideDataMock.mockResolvedValue({
        calls: [],
        recipient: TOKEN_TRANSFER_RECIPIENT_MOCK,
        authorizationList: undefined,
      });

      await getServerQuotes({
        accountSupports7702: true,
        messenger,
        requests: [
          {
            ...QUOTE_REQUEST_MOCK,
            isPostQuote: true,
            paymentOverride: PaymentOverride.MoneyAccount,
          },
        ],
        transaction: TRANSACTION_META_MOCK,
      });

      expect(fetchServerQuoteMock).toHaveBeenCalledWith(
        messenger,
        expect.not.objectContaining({ calls: expect.anything() }),
        undefined,
      );
    });
  });

  describe('requiresSecondLeg', () => {
    it('is true when the quote could not embed the calls', async () => {
      const result = await getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [
          {
            ...QUOTE_REQUEST_MOCK,
            isMaxAmount: true,
            recipient: TOKEN_TRANSFER_RECIPIENT_MOCK,
          },
        ],
        transaction: {
          ...CONTRACT_CALL_TRANSACTION_MOCK,
          txParams: { from: OVERRIDE_RECIPIENT_MOCK },
        },
      });

      expect(result[0].requiresSecondLeg).toBe(true);
      expect(fetchServerQuoteMock.mock.calls[0][1].recipient).toBe(
        OVERRIDE_RECIPIENT_MOCK,
      );
      expect(result[0].request.recipient).toBe(OVERRIDE_RECIPIENT_MOCK);
    });

    it('is true when atomic is false, and the calls are left out of the quote', async () => {
      const result = await getServerQuotes({
        accountSupports7702: true,
        messenger,
        requests: [{ ...QUOTE_REQUEST_MOCK, atomic: false }],
        transaction: CONTRACT_CALL_TRANSACTION_MOCK,
      });

      expect(result[0].requiresSecondLeg).toBe(true);
      expect(fetchServerQuoteMock).toHaveBeenCalledWith(
        messenger,
        expect.not.objectContaining({ calls: expect.anything() }),
        undefined,
      );
    });

    it('is false when the calls are embedded in the quote', async () => {
      const result = await getServerQuotes({
        accountSupports7702: true,
        messenger,
        requests: [QUOTE_REQUEST_MOCK],
        transaction: CONTRACT_CALL_TRANSACTION_MOCK,
      });

      expect(result[0].requiresSecondLeg).toBe(false);
    });

    it('is false when there are no calls to run', async () => {
      const result = await getServerQuotes({
        accountSupports7702: true,
        messenger,
        requests: [{ ...QUOTE_REQUEST_MOCK, isMaxAmount: true }],
        transaction: TRANSACTION_META_MOCK,
      });

      expect(result[0].requiresSecondLeg).toBe(false);
    });

    it('is false for plain token transfers', async () => {
      const result = await getServerQuotes({
        accountSupports7702: true,
        messenger,
        requests: [{ ...QUOTE_REQUEST_MOCK, isMaxAmount: true }],
        transaction: {
          nestedTransactions: [{ data: TOKEN_TRANSFER_DATA_MOCK }],
          txParams: {},
        } as TransactionMeta,
      });

      expect(result[0].requiresSecondLeg).toBe(false);
    });

    it('is false when the nested calls carry no calldata', async () => {
      const result = await getServerQuotes({
        accountSupports7702: true,
        messenger,
        requests: [{ ...QUOTE_REQUEST_MOCK, isMaxAmount: true }],
        transaction: {
          nestedTransactions: [{ data: '0x' }],
          txParams: {},
        } as TransactionMeta,
      });

      expect(result[0].requiresSecondLeg).toBe(false);
    });

    it('is false when the resolved calldata is empty', async () => {
      const result = await getServerQuotes({
        accountSupports7702: true,
        messenger,
        requests: [{ ...QUOTE_REQUEST_MOCK, isMaxAmount: true }],
        transaction: {
          nestedTransactions: [{ data: '0x' }],
          txParams: { data: '0x' },
        } as TransactionMeta,
      });

      expect(result[0].requiresSecondLeg).toBe(false);
    });

    it('is false when the target chain is HyperCore', async () => {
      const result = await getServerQuotes({
        accountSupports7702: true,
        messenger,
        requests: [
          {
            ...QUOTE_REQUEST_MOCK,
            isMaxAmount: true,
            targetChainId: CHAIN_ID_HYPERCORE,
          },
        ],
        transaction: CONTRACT_CALL_TRANSACTION_MOCK,
      });

      expect(result[0].requiresSecondLeg).toBe(false);
    });

    it('is false when the source chain is HyperCore', async () => {
      const result = await getServerQuotes({
        accountSupports7702: true,
        messenger,
        requests: [
          {
            ...QUOTE_REQUEST_MOCK,
            isMaxAmount: true,
            sourceAssetId: buildCaipAssetType(
              CHAIN_ID_HYPERCORE,
              SOURCE_TOKEN_ADDRESS_MOCK,
            ),
          },
        ],
        transaction: CONTRACT_CALL_TRANSACTION_MOCK,
      });

      expect(result[0].requiresSecondLeg).toBe(false);
    });

    it('is false for perps deposits rewritten to HyperCore', async () => {
      const result = await getServerQuotes({
        accountSupports7702: true,
        messenger,
        requests: [
          {
            ...QUOTE_REQUEST_MOCK,
            targetChainId: CHAIN_ID_ARBITRUM,
            targetTokenAddress: ARBITRUM_USDC_ADDRESS,
          },
        ],
        transaction: {
          nestedTransactions: [
            { data: '0x1234', to: HYPERLIQUID_BRIDGE_ADDRESS_MOCK },
          ],
          txParams: {},
        } as TransactionMeta,
      });

      expect(fetchServerQuoteMock).toHaveBeenCalledWith(
        messenger,
        expect.objectContaining({
          targetAsset: SERVER_HYPERLIQUID_PERPS_USDC_ASSET,
        }),
        undefined,
      );
      expect(result[0].requiresSecondLeg).toBe(false);
    });

    it('is false for post-quote flows, which submit the original transaction separately', async () => {
      const result = await getServerQuotes({
        accountSupports7702: true,
        messenger,
        requests: [{ ...QUOTE_REQUEST_MOCK, isPostQuote: true }],
        transaction: CONTRACT_CALL_TRANSACTION_MOCK,
      });

      expect(result[0].requiresSecondLeg).toBe(false);
    });

    it('is true for non-atomic post-quote flows, whose override calls run after settlement', async () => {
      getControllerStateMock.mockReturnValue({ transactionData: {} });
      getPaymentOverrideDataMock.mockResolvedValue({
        calls: [],
        recipient: OVERRIDE_RECIPIENT_MOCK,
      });

      const result = await getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [{ ...QUOTE_REQUEST_MOCK, atomic: false, isPostQuote: true }],
        transaction: TRANSACTION_META_MOCK,
      });

      expect(result[0].requiresSecondLeg).toBe(true);
    });

    it('is true when the provider will not execute the embedded calls', async () => {
      fetchServerQuoteMock.mockResolvedValue({
        results: [
          {
            ...FULFILLED_RESULT_MOCK,
            quote: { ...FULFILLED_RESULT_MOCK.quote, callsDeferred: true },
          },
        ],
      });

      const result = await getServerQuotes({
        accountSupports7702: true,
        messenger,
        requests: [QUOTE_REQUEST_MOCK],
        transaction: CONTRACT_CALL_TRANSACTION_MOCK,
      });

      expect(result[0].requiresSecondLeg).toBe(true);
    });

    it('is false when the provider confirms it will not defer the embedded calls', async () => {
      fetchServerQuoteMock.mockResolvedValue({
        results: [
          {
            ...FULFILLED_RESULT_MOCK,
            quote: { ...FULFILLED_RESULT_MOCK.quote, callsDeferred: false },
          },
        ],
      });

      const result = await getServerQuotes({
        accountSupports7702: true,
        messenger,
        requests: [QUOTE_REQUEST_MOCK],
        transaction: CONTRACT_CALL_TRANSACTION_MOCK,
      });

      expect(result[0].requiresSecondLeg).toBe(false);
    });
  });

  describe('supportsDeferredCalls', () => {
    const SPONSORED_TRANSACTION_MOCK = {
      ...CONTRACT_CALL_TRANSACTION_MOCK,
      chainId: QUOTE_REQUEST_MOCK.targetChainId,
      isGasFeeSponsored: true,
      txParams: { from: OVERRIDE_RECIPIENT_MOCK },
    } as TransactionMeta;

    beforeEach(() => {
      isEIP7702ChainMock.mockReturnValue(true);
    });

    it.each([false, true])(
      'funds the execution account before quoting and uses the provider deferred-execution result (%s)',
      async (callsDeferred) => {
        fetchServerQuoteMock.mockResolvedValueOnce({
          results: [
            {
              ...FULFILLED_RESULT_MOCK,
              quote: { ...FULFILLED_RESULT_MOCK.quote, callsDeferred },
            },
          ],
        });
        const result = await getServerQuotes({
          accountSupports7702: true,
          from: FROM_MOCK,
          messenger,
          requests: [
            {
              ...QUOTE_REQUEST_MOCK,
              atomic: true,
              recipient: TOKEN_TRANSFER_RECIPIENT_MOCK,
            },
          ],
          transaction: SPONSORED_TRANSACTION_MOCK,
        });

        expect(fetchServerQuoteMock).toHaveBeenCalledTimes(1);
        expect(fetchServerQuoteMock).toHaveBeenCalledWith(
          messenger,
          expect.objectContaining({
            recipient: OVERRIDE_RECIPIENT_MOCK,
            sender: FROM_MOCK,
            supportsDeferredCalls: true,
          }),
          undefined,
        );
        expect(isEIP7702ChainMock).toHaveBeenCalledWith(
          messenger,
          QUOTE_REQUEST_MOCK.targetChainId,
        );
        expect(result[0].original.id).toBe('quote-id');
        expect(result[0].request.recipient).toBe(OVERRIDE_RECIPIENT_MOCK);
        expect(result[0].requiresSecondLeg).toBe(callsDeferred);
      },
    );

    it.each([
      ['the calls are left out of the quote', { request: { atomic: false } }],
      [
        'the flow submits its own calls',
        { expectedRecipient: FROM_MOCK, request: { isPostQuote: true } },
      ],
      [
        'the account cannot sign EIP-7702 authorizations',
        { accountSupports7702: false },
      ],
      ['gas is not sponsored', { transaction: { isGasFeeSponsored: false } }],
      [
        'the transaction is not on the target chain',
        { transaction: { chainId: '0x3' } },
      ],
      ['the target chain does not support EIP-7702', { eip7702Chain: false }],
      [
        'the calls are only on the top-level transaction',
        {
          expectedRecipient: FROM_MOCK,
          transaction: {
            nestedTransactions: undefined,
            txParams: { data: '0x1234', from: FROM_MOCK },
          },
        },
      ],
    ])(
      'is omitted when %s',
      async (
        _title,
        {
          accountSupports7702 = true,
          eip7702Chain = true,
          expectedRecipient = OVERRIDE_RECIPIENT_MOCK,
          request = {},
          transaction = {},
        }: {
          accountSupports7702?: boolean;
          eip7702Chain?: boolean;
          expectedRecipient?: Hex;
          request?: Partial<QuoteRequest>;
          transaction?: Partial<TransactionMeta>;
        },
      ) => {
        isEIP7702ChainMock.mockReturnValue(eip7702Chain);

        await getServerQuotes({
          accountSupports7702,
          messenger,
          requests: [{ ...QUOTE_REQUEST_MOCK, ...request }],
          transaction: { ...SPONSORED_TRANSACTION_MOCK, ...transaction },
        });

        expect(fetchServerQuoteMock).toHaveBeenCalledWith(
          messenger,
          expect.not.objectContaining({
            supportsDeferredCalls: expect.anything(),
          }),
          undefined,
        );
        expect(fetchServerQuoteMock.mock.calls[0][1].recipient).toBe(
          expectedRecipient,
        );
      },
    );
  });

  describe('refundTo', () => {
    it('honours the caller refund address for post-quote flows', async () => {
      await getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [
          { ...QUOTE_REQUEST_MOCK, isPostQuote: true, refundTo: SAFE_MOCK },
        ],
        transaction: TRANSACTION_META_MOCK,
      });

      expect(fetchServerQuoteMock).toHaveBeenCalledWith(
        messenger,
        expect.objectContaining({ refundTo: SAFE_MOCK }),
        undefined,
      );
    });

    it('ignores the caller refund address when the calls are embedded', async () => {
      await getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [{ ...QUOTE_REQUEST_MOCK, refundTo: SAFE_MOCK }],
        transaction: CONTRACT_CALL_TRANSACTION_MOCK,
      });

      expect(fetchServerQuoteMock).toHaveBeenCalledWith(
        messenger,
        expect.not.objectContaining({ refundTo: expect.anything() }),
        undefined,
      );
    });
  });

  describe('Polymarket deposit wallet', () => {
    const DEPOSIT_WALLET_REQUEST_MOCK: QuoteRequest = {
      ...QUOTE_REQUEST_MOCK,
      isPolymarketDepositWallet: true,
      isPostQuote: true,
      refundTo: SAFE_MOCK,
    };

    beforeEach(() => {
      polymarketGetDepositWalletAddressMock.mockResolvedValue(
        DEPOSIT_WALLET_MOCK,
      );
      isEIP7702ChainMock.mockReturnValue(true);
    });

    it('quotes the USDC.e unwrapped from the deposit wallet to a deposit address', async () => {
      await getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [DEPOSIT_WALLET_REQUEST_MOCK],
        transaction: PREDICT_WITHDRAW_TRANSACTION_MOCK,
      });

      expect(polymarketGetDepositWalletAddressMock).toHaveBeenCalledWith({
        eoa: FROM_MOCK,
      });
      expect(fetchServerQuoteMock).toHaveBeenCalledWith(
        messenger,
        expect.objectContaining({
          refundTo: DEPOSIT_WALLET_MOCK,
          sender: DEPOSIT_WALLET_MOCK,
          sourceAsset: `eip155:1/erc20:${POLYGON_USDCE_ADDRESS}`,
          supportsGasless: false,
          useDepositAddress: true,
        }),
        undefined,
      );
    });

    it('embeds no calls', async () => {
      await getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [{ ...DEPOSIT_WALLET_REQUEST_MOCK, isPostQuote: false }],
        transaction: CONTRACT_CALL_TRANSACTION_MOCK,
      });

      expect(getDelegationTransactionMock).not.toHaveBeenCalled();
      expect(fetchServerQuoteMock).toHaveBeenCalledWith(
        messenger,
        expect.not.objectContaining({ calls: expect.anything() }),
        undefined,
      );
    });

    it('ignores quotes that do not fund the deposit address with a plain token transfer', async () => {
      fetchServerQuoteMock.mockResolvedValue({
        results: [
          {
            ...NON_GASLESS_DEPOSIT_RESULT_MOCK,
            quote: {
              ...NON_GASLESS_DEPOSIT_RESULT_MOCK.quote,
              steps: [
                {
                  ...DEPOSIT_STEP_MOCK,
                  data: `${DEPOSIT_STEP_MOCK.data}abcd` as Hex,
                },
              ],
            },
          },
        ],
      });

      const result = await getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [DEPOSIT_WALLET_REQUEST_MOCK],
        transaction: { txParams: { from: FROM_MOCK } } as TransactionMeta,
      });

      expect(result).toStrictEqual([]);
    });

    it('does not charge source network fees, as the Polymarket relayer pays the gas', async () => {
      vi.mocked(calculateGasCost).mockReturnValue({
        fiat: '1',
        human: '1',
        raw: '1',
        usd: '1',
      });
      fetchServerQuoteMock.mockResolvedValue({
        results: [NON_GASLESS_DEPOSIT_RESULT_MOCK],
      });

      const result = await getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [DEPOSIT_WALLET_REQUEST_MOCK],
        transaction: { txParams: { from: FROM_MOCK } } as TransactionMeta,
      });

      const zeroAmount = { fiat: '0', human: '0', raw: '0', usd: '0' };

      expect(result[0].fees.sourceNetwork).toStrictEqual({
        estimate: zeroAmount,
        max: zeroAmount,
      });
      expect(estimateSourceGas).not.toHaveBeenCalled();
      expect(resolveGasStationCost).not.toHaveBeenCalled();
    });

    it('does not re-quote to reserve gas', async () => {
      fetchServerQuoteMock.mockResolvedValue({
        results: [NON_GASLESS_DEPOSIT_RESULT_MOCK],
      });

      await getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [
          {
            ...DEPOSIT_WALLET_REQUEST_MOCK,
            sourceBalanceRaw: DEPOSIT_WALLET_REQUEST_MOCK.sourceTokenAmount,
          },
        ],
        transaction: { txParams: { from: FROM_MOCK } } as TransactionMeta,
      });

      expect(fetchServerQuoteMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('non-atomic Money Account post-quote', () => {
    const NON_ATOMIC_REQUEST_MOCK: QuoteRequest = {
      ...QUOTE_REQUEST_MOCK,
      atomic: false,
      isPostQuote: true,
      paymentOverride: PaymentOverride.MoneyAccount,
    };

    beforeEach(() => {
      getControllerStateMock.mockReturnValue({
        transactionData: {
          [TRANSACTION_META_MOCK.id]: {
            tokens: [{ amountHuman: '1.5', amountRaw: '1500000' }],
          },
        },
      });

      getPaymentOverrideDataMock.mockResolvedValue({
        calls: [
          {
            data: '0xoverride',
            to: '0xcccc000000000000000000000000000000000000',
          },
        ],
        recipient: OVERRIDE_RECIPIENT_MOCK,
      });
    });

    it('settles on the Money Account without embedding the override calls', async () => {
      const result = await getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [NON_ATOMIC_REQUEST_MOCK],
        transaction: TRANSACTION_META_MOCK,
      });

      expect(fetchServerQuoteMock).toHaveBeenCalledWith(
        messenger,
        expect.objectContaining({ recipient: OVERRIDE_RECIPIENT_MOCK }),
        undefined,
      );
      expect(fetchServerQuoteMock).toHaveBeenCalledWith(
        messenger,
        expect.not.objectContaining({ calls: expect.anything() }),
        undefined,
      );
      expect(result[0].request.recipient).toBe(OVERRIDE_RECIPIENT_MOCK);
      expect(result[0].requiresSecondLeg).toBe(true);
      expect(getPaymentOverrideDataMock).toHaveBeenCalledTimes(1);
    });

    it('rejects the quote when the override has no recipient', async () => {
      getPaymentOverrideDataMock.mockResolvedValue({ calls: [] });

      const executionAccount =
        '0xaaaa000000000000000000000000000000000001' as Hex;

      const result = await getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [NON_ATOMIC_REQUEST_MOCK],
        transaction: {
          ...TRANSACTION_META_MOCK,
          txParams: { from: executionAccount },
        },
      });

      expect(result).toStrictEqual([]);
      expect(fetchServerQuoteMock).not.toHaveBeenCalled();
    });

    it('requires the target-side vault deposit after settling a HyperCore withdrawal', async () => {
      const result = await getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [{ ...NON_ATOMIC_REQUEST_MOCK, isHyperliquidSource: true }],
        transaction: TRANSACTION_META_MOCK,
      });

      expect(fetchServerQuoteMock.mock.calls[0][1].sourceAsset).toBe(
        SERVER_HYPERLIQUID_PERPS_USDC_ASSET,
      );
      expect(result[0].requiresSecondLeg).toBe(true);
      expect(result[0].request.recipient).toBe(OVERRIDE_RECIPIENT_MOCK);
    });

    it('does not replace the second-leg recipient with source transfer calldata', async () => {
      const result = await getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [NON_ATOMIC_REQUEST_MOCK],
        transaction: {
          ...TRANSACTION_META_MOCK,
          nestedTransactions: [{ data: TOKEN_TRANSFER_DATA_MOCK }],
        },
      });

      expect(fetchServerQuoteMock.mock.calls[0][1].recipient).toBe(
        OVERRIDE_RECIPIENT_MOCK,
      );
      expect(result[0].request.recipient).toBe(OVERRIDE_RECIPIENT_MOCK);
    });
  });

  describe('legacy Safe Predict withdraw source gas', () => {
    const SAFE_REQUEST_MOCK: QuoteRequest = {
      ...QUOTE_REQUEST_MOCK,
      isPostQuote: true,
      refundTo: SAFE_MOCK,
    };

    beforeEach(() => {
      vi.mocked(calculateGasCost).mockReturnValue({
        fiat: '0',
        human: '0.001',
        raw: '1000',
        usd: '0',
      });
      vi.mocked(resolveGasStationCost).mockResolvedValue({
        isAvailable: false,
      });
      fetchServerQuoteMock.mockResolvedValue({
        results: [NON_GASLESS_DEPOSIT_RESULT_MOCK],
      });
      vi.mocked(estimateSourceGas).mockResolvedValue({
        gasLimits: [100000, 50000],
        is7702: false,
        totalGasEstimate: 130000,
        totalGasLimit: 150000,
      });
    });

    it('estimates gas for the original transaction and the quote steps', async () => {
      const result = await getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [SAFE_REQUEST_MOCK],
        transaction: PREDICT_WITHDRAW_TRANSACTION_MOCK,
      });

      const [{ request, transaction, transactions }] =
        vi.mocked(estimateSourceGas).mock.calls[0];

      expect(request.isPostQuote).toBe(true);
      expect(transaction).toBe(PREDICT_WITHDRAW_TRANSACTION_MOCK);
      expect(transactions.map((tx) => tx.to)).toStrictEqual([
        DEPOSIT_STEP_MOCK.to,
      ]);
      expect(result[0].original.client.gasLimits).toStrictEqual([
        100000, 50000,
      ]);
    });

    it('estimates deposit routes from the Safe', async () => {
      await getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [SAFE_REQUEST_MOCK],
        transaction: PREDICT_WITHDRAW_TRANSACTION_MOCK,
      });

      expect(estimateSourceGas).toHaveBeenCalledWith(
        expect.objectContaining({ fromOverride: SAFE_MOCK }),
      );
    });

    it('estimates swap routes from the sender', async () => {
      fetchServerQuoteMock.mockResolvedValue({
        results: [
          {
            ...NON_GASLESS_DEPOSIT_RESULT_MOCK,
            quote: {
              ...NON_GASLESS_DEPOSIT_RESULT_MOCK.quote,
              steps: [{ ...DEPOSIT_STEP_MOCK, data: '0x12345678' }],
            },
          },
        ],
      });

      await getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [SAFE_REQUEST_MOCK],
        transaction: PREDICT_WITHDRAW_TRANSACTION_MOCK,
      });

      const [{ fromOverride, transactions }] =
        vi.mocked(estimateSourceGas).mock.calls[0];

      expect(fromOverride).toBeUndefined();
      expect(transactions.map((tx) => tx.from)).toStrictEqual([FROM_MOCK]);
    });

    it('looks up gas fee tokens on the Safe', async () => {
      await getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [SAFE_REQUEST_MOCK],
        transaction: PREDICT_WITHDRAW_TRANSACTION_MOCK,
      });

      expect(resolveGasStationCost).toHaveBeenCalledWith(
        expect.objectContaining({
          feeTokenAccount: SAFE_MOCK,
          totalGasEstimate: 130000,
          transactions: [
            {
              chainId: '0x1',
              data: DEPOSIT_STEP_MOCK.data,
              from: FROM_MOCK,
              to: DEPOSIT_STEP_MOCK.to,
              value: DEPOSIT_STEP_MOCK.value,
            },
          ],
        }),
      );
      expect(getSourceTransactions).not.toHaveBeenCalled();
    });
  });

  describe('post-quote gas reservation', () => {
    const GAS_FEE_TOKEN_COST_MOCK = {
      fiat: '0.1',
      human: '0.1',
      raw: '100000000000000000',
      usd: '0.1',
    };

    const POST_QUOTE_REQUEST_MOCK: QuoteRequest = {
      ...QUOTE_REQUEST_MOCK,
      isPostQuote: true,
      sourceBalanceRaw: QUOTE_REQUEST_MOCK.sourceTokenAmount,
    };

    const REQUOTE_RESULT_MOCK = {
      ...NON_GASLESS_DEPOSIT_RESULT_MOCK,
      quote: { ...NON_GASLESS_DEPOSIT_RESULT_MOCK.quote, id: 'requote-id' },
    };

    beforeEach(() => {
      vi.mocked(resolveGasStationCost).mockResolvedValue({
        amount: GAS_FEE_TOKEN_COST_MOCK,
        isAvailable: true,
      });
      fetchServerQuoteMock
        .mockResolvedValueOnce({ results: [NON_GASLESS_DEPOSIT_RESULT_MOCK] })
        .mockResolvedValueOnce({ results: [REQUOTE_RESULT_MOCK] });
    });

    it('re-quotes the same provider with gas reserved from the source amount', async () => {
      const result = await getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [POST_QUOTE_REQUEST_MOCK],
        transaction: TRANSACTION_META_MOCK,
      });

      expect(fetchServerQuoteMock).toHaveBeenCalledTimes(2);
      expect(fetchServerQuoteMock).toHaveBeenLastCalledWith(
        messenger,
        expect.objectContaining({
          amount: '890000000000000000',
          providers: [NON_GASLESS_DEPOSIT_RESULT_MOCK.provider],
        }),
        undefined,
      );
      expect(result).toHaveLength(1);
      expect(result[0].original.id).toBe('requote-id');
    });

    it('keeps the original quote when the provider does not re-quote', async () => {
      fetchServerQuoteMock.mockReset();
      fetchServerQuoteMock
        .mockResolvedValueOnce({ results: [NON_GASLESS_DEPOSIT_RESULT_MOCK] })
        .mockResolvedValueOnce({
          results: [{ ...REQUOTE_RESULT_MOCK, provider: 'across' }],
        });

      const result = await getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [POST_QUOTE_REQUEST_MOCK],
        transaction: TRANSACTION_META_MOCK,
      });

      expect(result[0].original.id).toBe(
        NON_GASLESS_DEPOSIT_RESULT_MOCK.quote.id,
      );
    });

    it('does not re-quote flows that are not post-quote', async () => {
      await getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [QUOTE_REQUEST_MOCK],
        transaction: TRANSACTION_META_MOCK,
      });

      expect(fetchServerQuoteMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('max amount', () => {
    const MAX_REQUEST_MOCK: QuoteRequest = {
      ...QUOTE_REQUEST_MOCK,
      isMaxAmount: true,
    };

    const getMaxQuotesMock = vi.mocked(getMaxQuotes);
    const isAtomicMaxSupportedMock = vi.mocked(isAtomicMaxSupported);

    function getMaxQuotesRequest(): MaxQuotesRequest<ServerQuote> {
      return getMaxQuotesMock.mock.calls[0][0] as MaxQuotesRequest<ServerQuote>;
    }

    async function getMaxQuoteDetails(): Promise<
      ReturnType<Parameters<typeof getMaxQuotes>[0]['getQuoteDetails']>
    > {
      await getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [MAX_REQUEST_MOCK],
        transaction: TRANSACTION_META_MOCK,
      });

      const { fullRequest, getQuoteDetails, getQuotes, request } =
        getMaxQuotesRequest();
      const [quote] = await getQuotes(request, fullRequest.transaction);

      return getQuoteDetails(quote);
    }

    it('returns the max quotes', async () => {
      const maxQuote = { id: 'max' } as never;
      getMaxQuotesMock.mockResolvedValue([maxQuote]);

      const result = await getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [MAX_REQUEST_MOCK],
        transaction: TRANSACTION_META_MOCK,
      });

      expect(result).toStrictEqual([maxQuote]);
      expect(getMaxQuotesRequest()).toStrictEqual(
        expect.objectContaining({
          fullRequest: expect.objectContaining({ messenger }),
          request: MAX_REQUEST_MOCK,
        }),
      );
    });

    it('returns no quotes if max quoting fails', async () => {
      getMaxQuotesMock.mockRejectedValue(new Error('Test error'));

      const result = await getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [MAX_REQUEST_MOCK],
        transaction: TRANSACTION_META_MOCK,
      });

      expect(result).toStrictEqual([]);
    });

    it('describes non-gasless quotes by their transaction steps', async () => {
      fetchServerQuoteMock.mockResolvedValue({
        results: [NON_GASLESS_DEPOSIT_RESULT_MOCK],
      });

      expect(await getMaxQuoteDetails()).toStrictEqual({
        gasLimits: [25000],
        gasStationTransactions: [
          {
            data: DEPOSIT_STEP_MOCK.data,
            to: DEPOSIT_STEP_MOCK.to,
            value: DEPOSIT_STEP_MOCK.value,
          },
        ],
        isGasless: false,
        isSubsidized: NON_GASLESS_DEPOSIT_RESULT_MOCK.quote.fees.subsidized,
        targetAmountRaw: NON_GASLESS_DEPOSIT_RESULT_MOCK.quote.output.raw,
      });
    });

    it('describes gasless quotes as gasless', async () => {
      expect((await getMaxQuoteDetails()).isGasless).toBe(true);
    });

    it('describes subsidized quotes as subsidized', async () => {
      fetchServerQuoteMock.mockResolvedValue({
        results: [
          {
            ...FULFILLED_RESULT_MOCK,
            quote: {
              ...FULFILLED_RESULT_MOCK.quote,
              fees: { ...FULFILLED_RESULT_MOCK.quote.fees, subsidized: true },
            },
          },
        ],
      });

      expect((await getMaxQuoteDetails()).isSubsidized).toBe(true);
    });

    it('describes signature-only quotes as gasless without transactions', async () => {
      fetchServerQuoteMock.mockResolvedValue({
        results: [
          {
            ...NON_GASLESS_DEPOSIT_RESULT_MOCK,
            quote: { ...NON_GASLESS_DEPOSIT_RESULT_MOCK.quote, steps: [] },
          },
        ],
      });

      expect(await getMaxQuoteDetails()).toStrictEqual(
        expect.objectContaining({
          gasStationTransactions: undefined,
          isGasless: true,
        }),
      );
    });

    it('quotes with the provided transaction', async () => {
      await getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [MAX_REQUEST_MOCK],
        transaction: TRANSACTION_META_MOCK,
      });

      const { getQuotes, request } = getMaxQuotesRequest();
      const transaction = { ...TRANSACTION_META_MOCK, id: 'updated' };
      const [quote] = await getQuotes(request, transaction);

      expect(quote.original.id).toBe('quote-id');
    });

    it('re-quotes the same provider', async () => {
      await getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [MAX_REQUEST_MOCK],
        transaction: TRANSACTION_META_MOCK,
      });

      const { fullRequest, getQuotes, request, requote } =
        getMaxQuotesRequest();
      const [quote] = await getQuotes(request, fullRequest.transaction);

      const requoted = await requote(
        quote,
        { ...quote.request, sourceTokenAmount: '500' },
        fullRequest.transaction,
      );

      expect(fetchServerQuoteMock).toHaveBeenLastCalledWith(
        messenger,
        expect.objectContaining({
          amount: '500',
          providers: [FULFILLED_RESULT_MOCK.provider],
        }),
        undefined,
      );
      expect(requoted.original.provider).toBe(FULFILLED_RESULT_MOCK.provider);
    });

    it('is not used for requests that are not max amount', async () => {
      await getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [QUOTE_REQUEST_MOCK],
        transaction: TRANSACTION_META_MOCK,
      });

      expect(getMaxQuotesMock).not.toHaveBeenCalled();
    });

    describe('atomic', () => {
      const SPONSORED_TRANSACTION_MOCK = {
        ...CONTRACT_CALL_TRANSACTION_MOCK,
        chainId: QUOTE_REQUEST_MOCK.targetChainId,
        isGasFeeSponsored: true,
      } as TransactionMeta;

      beforeEach(() => {
        isEIP7702ChainMock.mockReturnValue(true);
      });

      it('embeds calls as an exact output quote supporting deferred calls if atomic max is supported', async () => {
        isAtomicMaxSupportedMock.mockReturnValue(true);

        await getServerQuotes({
          accountSupports7702: true,
          from: FROM_MOCK,
          messenger,
          requests: [{ ...MAX_REQUEST_MOCK, atomic: true }],
          transaction: SPONSORED_TRANSACTION_MOCK,
        });

        const body = fetchServerQuoteMock.mock.calls[0][1];

        expect(body.calls).toHaveLength(2);
        expect(body.amount).toBe(QUOTE_REQUEST_MOCK.targetAmountMinimum);
        expect(body.tradeType).toBe(TradeType.ExactOutput);
        expect(body.supportsDeferredCalls).toBe(true);
        expect(isAtomicMaxSupportedMock).toHaveBeenCalledWith({
          messenger,
          request: expect.objectContaining({ isMaxAmount: true }),
          transaction: SPONSORED_TRANSACTION_MOCK,
        });
      });

      it('does not embed calls if atomic max is not supported', async () => {
        await getServerQuotes({
          accountSupports7702: true,
          from: FROM_MOCK,
          messenger,
          requests: [{ ...MAX_REQUEST_MOCK, atomic: true }],
          transaction: SPONSORED_TRANSACTION_MOCK,
        });

        const body = fetchServerQuoteMock.mock.calls[0][1];

        expect(body.calls).toBeUndefined();
        expect(body.tradeType).toBe(TradeType.ExactInput);
      });

      it('does not embed calls if not atomic', async () => {
        isAtomicMaxSupportedMock.mockReturnValue(true);

        await getServerQuotes({
          accountSupports7702: true,
          from: FROM_MOCK,
          messenger,
          requests: [{ ...MAX_REQUEST_MOCK, atomic: false }],
          transaction: SPONSORED_TRANSACTION_MOCK,
        });

        expect(fetchServerQuoteMock.mock.calls[0][1].calls).toBeUndefined();
      });
    });
  });

  describe('HyperLiquid activation fee', () => {
    const HYPERLIQUID_REQUEST_MOCK: QuoteRequest = {
      ...QUOTE_REQUEST_MOCK,
      isHyperliquidSource: true,
      isPostQuote: true,
      sourceAccountId: `eip155:42161:${FROM_MOCK}`,
      sourceAssetId: `eip155:42161/erc20:${ARBITRUM_USDC_ADDRESS}`,
      sourceTokenAmount: '4800000',
      targetAmountMinimum: '0',
    };

    const reserveFeeMock = async (
      request: QuoteRequest,
    ): Promise<QuoteRequest> => ({
      ...request,
      hyperliquidActivationFeeUsd: '1',
      sourceTokenAmount: '380000000',
    });

    it('applies the fee to the HyperCore-normalized request', async () => {
      const abortController = new AbortController();

      await getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [HYPERLIQUID_REQUEST_MOCK],
        signal: abortController.signal,
        transaction: TRANSACTION_META_MOCK,
      });

      expect(vi.mocked(applyHyperliquidActivationFee)).toHaveBeenCalledWith(
        expect.objectContaining({
          sourceAssetId: expect.stringMatching(
            new RegExp(`^eip155:${Number(CHAIN_ID_HYPERCORE)}/`, 'u'),
          ),
          sourceTokenAmount: '480000000',
        }),
        messenger,
        TRANSACTION_META_MOCK,
        abortController.signal,
      );
    });

    it('quotes the amount remaining after the fee is reserved', async () => {
      vi.mocked(applyHyperliquidActivationFee).mockImplementation(
        reserveFeeMock,
      );

      await getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [HYPERLIQUID_REQUEST_MOCK],
        transaction: TRANSACTION_META_MOCK,
      });

      expect(fetchServerQuoteMock.mock.calls[0][1].amount).toBe('380000000');
    });

    it('adds the reserved fee to the provider fee', async () => {
      vi.mocked(applyHyperliquidActivationFee).mockImplementation(
        reserveFeeMock,
      );

      const result = await getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [HYPERLIQUID_REQUEST_MOCK],
        transaction: TRANSACTION_META_MOCK,
      });

      expect(result[0].fees.provider).toStrictEqual({
        fiat: '1.25',
        usd: '1.25',
      });
      expect(result[0].request.hyperliquidActivationFeeUsd).toBe('1');
    });

    it('keeps the original source amount on the quote request', async () => {
      vi.mocked(applyHyperliquidActivationFee).mockImplementation(
        reserveFeeMock,
      );

      const result = await getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [HYPERLIQUID_REQUEST_MOCK],
        transaction: TRANSACTION_META_MOCK,
      });

      expect(result[0].request.sourceTokenAmount).toBe('4800000');
    });

    it('does not set the fee on the quote request when none is reserved', async () => {
      const result = await getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [HYPERLIQUID_REQUEST_MOCK],
        transaction: TRANSACTION_META_MOCK,
      });

      expect(result[0].request.hyperliquidActivationFeeUsd).toBeUndefined();
      expect(result[0].fees.provider).toStrictEqual({
        fiat: '0.25',
        usd: '0.25',
      });
    });
  });

  describe('Solana source', () => {
    const SOLANA_SCOPE = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp' as const;
    const SOLANA_ADDRESS = '7Ec4QeG8wF3RnTjHDrTuYP8hVV7WYuPFyM4hZUodkG6Z';
    const SOLANA_NATIVE_ASSET = `${SOLANA_SCOPE}/slip44:501` as const;
    const SOLANA_USDC_ASSET =
      `${SOLANA_SCOPE}/token:EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` as const;

    const SOLANA_REQUEST_MOCK: QuoteRequest = {
      ...QUOTE_REQUEST_MOCK,
      sourceAccountId: `${SOLANA_SCOPE}:${SOLANA_ADDRESS}`,
      sourceAssetId: SOLANA_USDC_ASSET,
    };

    const SOLANA_STEP_MOCK = {
      chainId: SOLANA_SCOPE,
      transaction: 'base64',
      type: 'snapTransaction' as const,
    };

    const SOLANA_FEE_MOCK = {
      fiat: '0.9',
      human: '0.000005',
      raw: '5000',
      usd: '1',
    };

    const SOLANA_QUOTE_MOCK = {
      feeRaw: '5000',
      nativeAssetId: SOLANA_NATIVE_ASSET,
      reserveRaw: '890880',
    };

    beforeEach(() => {
      fetchServerQuoteMock.mockResolvedValue({
        results: [
          {
            ...FULFILLED_RESULT_MOCK,
            quote: {
              ...FULFILLED_RESULT_MOCK.quote,
              gasless: false,
              input: {
                ...FULFILLED_RESULT_MOCK.quote.input,
                asset: SOLANA_USDC_ASSET,
                formatted: '2',
              },
              steps: [SOLANA_STEP_MOCK],
            },
          },
        ],
      });
      vi.mocked(getServerSnapSender).mockReturnValue(SOLANA_ADDRESS);
      vi.mocked(getServerSnapNetworkCost).mockResolvedValue({
        fee: SOLANA_FEE_MOCK,
        snap: SOLANA_QUOTE_MOCK,
      });
      vi.mocked(getAssetFiatRate).mockReturnValue({
        fiatRate: '0.9',
        usdRate: '1',
      });
    });

    it('sends the Solana asset with the Solana sender and refund address', async () => {
      await getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [SOLANA_REQUEST_MOCK],
        transaction: TRANSACTION_META_MOCK,
      });

      expect(fetchServerQuoteMock).toHaveBeenCalledWith(
        messenger,
        {
          amount: SOLANA_REQUEST_MOCK.sourceTokenAmount,
          recipient: FROM_MOCK,
          refundTo: SOLANA_ADDRESS,
          sender: SOLANA_ADDRESS,
          sourceAsset: SOLANA_USDC_ASSET,
          supportsGasless: false,
          targetAsset: TARGET_ASSET_MOCK,
          tradeType: TradeType.ExactInput,
        },
        undefined,
      );
    });

    it('throws an insufficient source balance quote error when the provider rejects the Solana source as insufficient', async () => {
      fetchServerQuoteMock.mockResolvedValue({
        results: [
          {
            error: {
              code: 'INSUFFICIENT_FUNDS',
              message: 'Insufficient SOL remaining for rent.',
            },
            provider: 'relay',
          },
        ],
      });

      await expect(
        getServerQuotes({
          accountSupports7702: true,
          from: FROM_MOCK,
          messenger,
          requests: [SOLANA_REQUEST_MOCK],
          transaction: CONTRACT_CALL_TRANSACTION_MOCK,
        }),
      ).rejects.toMatchObject({
        info: {
          detail: ['Insufficient SOL remaining for rent.'],
          message: 'Insufficient source balance for quote',
          reason: 'insufficient-source-balance',
        },
      });
    });

    it('returns no quotes when the provider rejects the Solana source for another reason', async () => {
      fetchServerQuoteMock.mockResolvedValue({
        results: [
          {
            error: { code: 'UNKNOWN', message: 'No route' },
            provider: 'relay',
          },
        ],
      });

      const result = await getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [SOLANA_REQUEST_MOCK],
        transaction: CONTRACT_CALL_TRANSACTION_MOCK,
      });

      expect(result).toStrictEqual([]);
    });

    it('runs the calls of a non-atomic request as a second leg without a payment override', async () => {
      const [quote] = await getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [{ ...SOLANA_REQUEST_MOCK, atomic: false }],
        transaction: CONTRACT_CALL_TRANSACTION_MOCK,
      });

      expect(SOLANA_REQUEST_MOCK.paymentOverride).toBeUndefined();
      expect(fetchServerQuoteMock.mock.calls[0][1]).toStrictEqual(
        expect.not.objectContaining({ calls: expect.anything() }),
      );
      expect(fetchServerQuoteMock.mock.calls[0][1].recipient).toBe(FROM_MOCK);
      expect(quote.requiresSecondLeg).toBe(true);
    });

    it('embeds the delegation calls of a contract call', async () => {
      await getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [SOLANA_REQUEST_MOCK],
        transaction: CONTRACT_CALL_TRANSACTION_MOCK,
      });

      expect(fetchServerQuoteMock.mock.calls[0][1]).toStrictEqual(
        expect.objectContaining({
          calls: expect.any(Array),
          sender: SOLANA_ADDRESS,
          tradeType: TradeType.ExactOutput,
        }),
      );
    });

    it('prices the Snap network fee and the source amount by asset ID', async () => {
      const [quote] = await getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [SOLANA_REQUEST_MOCK],
        transaction: TRANSACTION_META_MOCK,
      });

      expect(getServerSnapNetworkCost).toHaveBeenCalledWith({
        messenger,
        quoteRequest: expect.objectContaining({
          sourceAssetId: SOLANA_USDC_ASSET,
        }),
        steps: [SOLANA_STEP_MOCK],
      });
      expect(getAssetFiatRate).toHaveBeenCalledWith(
        messenger,
        SOLANA_USDC_ASSET,
      );
      expect(quote.fees.sourceNetwork).toStrictEqual({
        estimate: SOLANA_FEE_MOCK,
        max: SOLANA_FEE_MOCK,
      });
      expect(quote.original.snap).toStrictEqual(SOLANA_QUOTE_MOCK);
      expect(quote.original.client).toStrictEqual({
        gasLimits: [],
        is7702: false,
        maxFeePerGas: undefined,
        maxPriorityFeePerGas: undefined,
      });
      expect(quote.sourceAmount).toStrictEqual(
        expect.objectContaining({ fiat: '1.8', usd: '2' }),
      );
    });

    it('validates the quotes like any other server quote', async () => {
      const quotes = await getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [SOLANA_REQUEST_MOCK],
        transaction: TRANSACTION_META_MOCK,
      });

      expect(validateServerQuotes).toHaveBeenCalledWith(
        expect.objectContaining({ messenger, quotes }),
      );
    });

    it('re-quotes a max quote with the fee and reserve withheld', async () => {
      const maxQuote = { id: 'max' } as never;
      vi.mocked(requoteServerSnapMax).mockResolvedValue(maxQuote);

      const result = await getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [
          {
            ...SOLANA_REQUEST_MOCK,
            isMaxAmount: true,
            sourceAssetId: SOLANA_NATIVE_ASSET,
          },
        ],
        transaction: CONTRACT_CALL_TRANSACTION_MOCK,
      });

      expect(result).toStrictEqual([maxQuote]);
      expect(getMaxQuotes).toHaveBeenCalledTimes(1);
      expect(fetchServerQuoteMock.mock.calls[0][1].calls).toBeUndefined();

      const [, requote] = vi.mocked(requoteServerSnapMax).mock.calls[0];
      await requote('123');

      expect(fetchServerQuoteMock).toHaveBeenLastCalledWith(
        messenger,
        expect.objectContaining({ amount: '123', providers: ['relay'] }),
        undefined,
      );
    });

    it('does not re-quote a quote that is not max', async () => {
      await getServerQuotes({
        accountSupports7702: true,
        from: FROM_MOCK,
        messenger,
        requests: [SOLANA_REQUEST_MOCK],
        transaction: TRANSACTION_META_MOCK,
      });

      expect(requoteServerSnapMax).not.toHaveBeenCalled();
    });
  });
});
