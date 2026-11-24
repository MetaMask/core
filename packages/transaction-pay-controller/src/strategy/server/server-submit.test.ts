import type { Hex } from '@metamask/byte-utils';
import { successfulFetch } from '@metamask/controller-utils';
import {
  generateEIP7702BatchTransaction,
  TransactionStatus,
} from '@metamask/transaction-controller';
import type {
  TransactionMeta,
  TransactionType,
} from '@metamask/transaction-controller';
import { cloneDeep } from 'lodash-es';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockedFunction } from 'vitest';

import { getMessengerMock } from '../../../tests/messenger-mock.js';
import { PaymentOverride } from '../../constants.js';
import type { TransactionPayControllerGetPaymentOverrideDataAction } from '../../TransactionPayController-method-action-types.js';
import type {
  PayStrategyExecuteRequest,
  TransactionPayControllerGetStateAction,
  TransactionPayQuote,
} from '../../types.js';
import {
  getServerPollingInterval,
  getSlippage,
  isEIP7702Chain,
} from '../../utils/feature-flags.js';
import {
  submitPolymarketWithdraw,
  sweepPolymarketDepositWallet,
} from '../../utils/polymarket/withdraw.js';
import { rpcRequest } from '../../utils/provider.js';
import { submitSecondLeg } from '../../utils/second-leg.js';
import {
  buildCaipAssetType,
  getLiveTokenBalanceOrUndefined,
} from '../../utils/token.js';
import {
  collectTransactionIds,
  getTransaction,
  waitForTransactionConfirmed,
} from '../../utils/transaction.js';
import {
  fetchServerQuote,
  getServerStatus,
  ServerApiError,
  submitServerIntent,
} from './server-api.js';
import { getServerQuotes } from './server-quotes.js';
import { submitServerSolanaTransaction } from './server-solana.js';
import { getServerSubmitParams, submitServerQuotes } from './server-submit.js';
import { ServerStatus } from './types.js';
import type {
  ServerQuote,
  ServerSignatureStep,
  ServerTransactionStep,
} from './types.js';

vi.mock(import('@metamask/controller-utils'), async (importOriginal) => ({
  ...(await importOriginal()),
  successfulFetch: vi.fn(),
}));
vi.mock(import('@metamask/transaction-controller'), async (importOriginal) => ({
  ...(await importOriginal()),
  generateEIP7702BatchTransaction: vi.fn(),
}));
vi.mock(import('../../utils/feature-flags.js'));
vi.mock(import('../../utils/polymarket/withdraw.js'));
vi.mock(import('../../utils/provider.js'), async (importOriginal) => ({
  ...(await importOriginal()),
  rpcRequest: vi.fn(),
}));
vi.mock(import('../../utils/second-leg.js'));
vi.mock(import('./server-solana.js'));
vi.mock(import('../../utils/token.js'), async (importOriginal) => ({
  ...(await importOriginal()),
  getLiveTokenBalanceOrUndefined: vi.fn(),
  getTokenFiatRate: vi.fn(),
}));
vi.mock(import('../../utils/transaction.js'), async (importOriginal) => ({
  ...(await importOriginal()),
  collectTransactionIds: vi.fn(),
  getTransaction: vi.fn(),
  waitForTransactionConfirmed: vi.fn(),
}));
vi.mock(import('./server-api.js'), async (importOriginal) => ({
  ...(await importOriginal()),
  fetchServerQuote: vi.fn(),
  getServerStatus: vi.fn(),
  submitServerIntent: vi.fn(),
}));

const NETWORK_CLIENT_ID_MOCK = 'networkClientIdMock';
const ORIGINAL_TRANSACTION_ID_MOCK = 'original-transaction-id';
const ORIGINAL_FROM_MOCK = '0x1111111111111111111111111111111111111111' as Hex;
const QUOTE_FROM_MOCK = '0x2222222222222222222222222222222222222222' as Hex;
const SOURCE_CHAIN_ID_MOCK = '0x89' as Hex;
const SOURCE_TOKEN_ADDRESS_MOCK =
  '0x5555555555555555555555555555555555555555' as Hex;
const TARGET_HASH_MOCK = '0xtarget' as Hex;
const SOURCE_HASH_MOCK = '0xsource' as Hex;

const TRANSACTION_META_MOCK = {
  chainId: '0x1',
  id: ORIGINAL_TRANSACTION_ID_MOCK,
  networkClientId: 'mainnet',
  status: TransactionStatus.unapproved,
  time: 12345,
  txParams: {
    from: ORIGINAL_FROM_MOCK,
    nonce: '0x7',
    to: '0x3333333333333333333333333333333333333333',
    value: '0x0',
  },
} as TransactionMeta;

const ORIGINAL_QUOTE_MOCK: ServerQuote = {
  client: {
    gasLimits: [25000],
    is7702: false,
    maxFeePerGas: '1000000000',
    maxPriorityFeePerGas: '500000000',
  },
  duration: 30,
  fees: { metamask: '0', provider: '0', subsidized: false },
  gasless: true,
  id: 'server-intent-id',
  input: {
    asset: 'eip155:137/erc20:0x5555555555555555555555555555555555555555',
    decimals: 6,
    formatted: '1.23',
    raw: '1230000',
  },
  output: {
    asset: 'eip155:1/erc20:0x6666666666666666666666666666666666666666',
    decimals: 6,
    formatted: '1',
    raw: '1000000',
  },
  provider: 'relay',
  sender: ORIGINAL_FROM_MOCK,
  steps: [
    {
      type: 'transaction' as const,
      chainId: 137,
      data: '0xstepdata',
      to: '0x4444444444444444444444444444444444444444',
      value: '0x10',
    },
  ],
};

const SOURCE_STEP_MOCK = ORIGINAL_QUOTE_MOCK.steps[0] as ServerTransactionStep;

const BATCH_PARAMS_MOCK = {
  data: '0xbatchdata' as Hex,
  to: QUOTE_FROM_MOCK,
};

const QUOTE_MOCK = {
  dust: { fiat: '0', usd: '0' },
  estimatedDuration: 30,
  fees: {
    metaMask: { fiat: '0', usd: '0' },
    provider: { fiat: '0', usd: '0' },
    sourceNetwork: {
      estimate: { fiat: '0', human: '0', raw: '0', usd: '0' },
      max: { fiat: '0', human: '0', raw: '0', usd: '0' },
    },
    targetNetwork: { fiat: '0', usd: '0' },
  },
  original: ORIGINAL_QUOTE_MOCK,
  request: {
    from: QUOTE_FROM_MOCK,
    sourceAccountId: `eip155:137:${QUOTE_FROM_MOCK}`,
    sourceAssetId: `eip155:137/erc20:${SOURCE_TOKEN_ADDRESS_MOCK}`,
    sourceBalanceRaw: '10000000',
    sourceTokenAmount: '1230000',
    targetAmountMinimum: '1000000',
    targetChainId: '0x1',
    targetTokenAddress: '0x6666666666666666666666666666666666666666',
  },
  sourceAmount: { fiat: '1', human: '1', raw: '1230000', usd: '1' },
  strategy: 'server',
  targetAmount: { fiat: '1', usd: '1' },
} as TransactionPayQuote<ServerQuote>;

const DELEGATION_MOCK = {
  authorizationList: [
    {
      address: '0x7777777777777777777777777777777777777777' as Hex,
      chainId: '0x89' as Hex,
      nonce: '0x2' as Hex,
      r: '0xr' as Hex,
      s: '0xs' as Hex,
      yParity: '0x1' as Hex,
    },
  ],
  data: '0xdelegationdata' as Hex,
  to: '0x8888888888888888888888888888888888888888' as Hex,
  value: '0x10' as Hex,
};

describe('submitServerQuotes', () => {
  const getLiveTokenBalanceMock = vi.mocked(getLiveTokenBalanceOrUndefined);
  const getServerPollingIntervalMock = vi.mocked(getServerPollingInterval);
  const getServerStatusMock = vi.mocked(getServerStatus);
  const submitServerIntentMock = vi.mocked(submitServerIntent);
  const generateEIP7702BatchTransactionMock = vi.mocked(
    generateEIP7702BatchTransaction,
  );

  const {
    addTransactionMock: addTxMock,
    addTransactionBatchMock: addTxBatchMock,
    findNetworkClientIdByChainIdMock,
    getControllerStateMock,
    getDelegationTransactionMock,
    getKeyringControllerStateMock,
    getPaymentOverrideDataMock,
    getTransactionControllerStateMock,
    lighterSubmitTransferMock,
    messenger,
    updateTransactionMock,
  } = getMessengerMock();

  let currentTransaction: TransactionMeta;
  let request: PayStrategyExecuteRequest<ServerQuote>;

  beforeEach(() => {
    vi.resetAllMocks();

    currentTransaction = cloneDeep(TRANSACTION_META_MOCK);
    request = {
      accountSupports7702: true,
      isSmartTransaction: (): boolean => false,
      messenger,
      quotes: [cloneDeep(QUOTE_MOCK)],
      transaction: cloneDeep(TRANSACTION_META_MOCK),
    };

    getKeyringControllerStateMock.mockReturnValue({
      isUnlocked: true,
      keyrings: [
        {
          type: 'HD Key Tree',
          accounts: [ORIGINAL_FROM_MOCK, QUOTE_FROM_MOCK],
          metadata: { id: 'hd-keyring', name: 'HD Key Tree' },
        },
      ],
    });

    findNetworkClientIdByChainIdMock.mockReturnValue(NETWORK_CLIENT_ID_MOCK);
    generateEIP7702BatchTransactionMock.mockReturnValue(BATCH_PARAMS_MOCK);
    getDelegationTransactionMock.mockResolvedValue(DELEGATION_MOCK);
    getLiveTokenBalanceMock.mockResolvedValue('999999999999999999');
    getServerPollingIntervalMock.mockReturnValue(0);
    getServerStatusMock.mockResolvedValue({
      status: ServerStatus.Confirmed,
      targetHash: TARGET_HASH_MOCK,
    });
    getTransactionControllerStateMock.mockImplementation(
      () => ({ transactions: [currentTransaction] }) as never,
    );
    submitServerIntentMock.mockResolvedValue({ success: true });
    updateTransactionMock.mockImplementation((transaction) => {
      currentTransaction = transaction;
    });
  });

  it('submits with mapped fields from the quote and delegation', async () => {
    await submitServerQuotes(request);

    expect(submitServerIntentMock).toHaveBeenCalledWith(messenger, {
      authorizationList: [
        {
          address: DELEGATION_MOCK.authorizationList[0].address,
          chainId: 137,
          nonce: 2,
          r: DELEGATION_MOCK.authorizationList[0].r,
          s: DELEGATION_MOCK.authorizationList[0].s,
          yParity: 1,
        },
      ],
      chainId: 137,
      data: DELEGATION_MOCK.data,
      id: ORIGINAL_QUOTE_MOCK.id,
      provider: 'relay',
      to: DELEGATION_MOCK.to,
      value: '16',
    });
  });

  it('includes the quote signature in the submit request', async () => {
    request.quotes[0].original.signature = 'signature-mock';

    await submitServerQuotes(request);

    expect(submitServerIntentMock).toHaveBeenCalledWith(
      messenger,
      expect.objectContaining({ signature: 'signature-mock' }),
    );
  });

  it('omits signature when the quote has no signature', async () => {
    await submitServerQuotes(request);

    expect(submitServerIntentMock).toHaveBeenCalledWith(
      messenger,
      expect.not.objectContaining({ signature: expect.anything() }),
    );
  });

  it('polls status with the ID returned by submit', async () => {
    submitServerIntentMock.mockResolvedValue({
      id: 'submitted-id-mock',
      success: true,
    });

    await submitServerQuotes(request);

    expect(getServerStatusMock).toHaveBeenCalledWith(
      messenger,
      expect.objectContaining({ id: 'submitted-id-mock' }),
    );
  });

  it('polls status with the quote ID when submit returns no ID', async () => {
    await submitServerQuotes(request);

    expect(getServerStatusMock).toHaveBeenCalledWith(
      messenger,
      expect.objectContaining({ id: ORIGINAL_QUOTE_MOCK.id }),
    );
  });

  it('omits authorizationList when delegation has no authorization entries', async () => {
    getDelegationTransactionMock.mockResolvedValue({
      ...DELEGATION_MOCK,
      authorizationList: [],
    });

    await submitServerQuotes(request);

    expect(submitServerIntentMock).toHaveBeenCalledWith(
      messenger,
      expect.not.objectContaining({ authorizationList: expect.anything() }),
    );
  });

  it('uses quote.request.from for the delegation transaction', async () => {
    await submitServerQuotes(request);

    expect(getDelegationTransactionMock).toHaveBeenCalledWith({
      isSubsidized: false,
      transaction: expect.objectContaining({
        chainId: SOURCE_CHAIN_ID_MOCK,
        nestedTransactions: [
          {
            data: ORIGINAL_QUOTE_MOCK.steps[0].data,
            to: ORIGINAL_QUOTE_MOCK.steps[0].to,
            value: ORIGINAL_QUOTE_MOCK.steps[0].value,
          },
        ],
        networkClientId: NETWORK_CLIENT_ID_MOCK,
        txParams: expect.objectContaining({ from: QUOTE_FROM_MOCK }),
      }),
    });
  });

  it('builds subsidized delegation caveats for subsidized quotes', async () => {
    request.quotes[0].original.fees.subsidized = true;

    await submitServerQuotes(request);

    expect(getDelegationTransactionMock).toHaveBeenCalledWith(
      expect.objectContaining({ isSubsidized: true }),
    );
  });

  it('uses the single source call as the delegation transaction params', async () => {
    await submitServerQuotes(request);

    expect(getDelegationTransactionMock).toHaveBeenCalledWith(
      expect.objectContaining({
        transaction: expect.objectContaining({
          txParams: expect.objectContaining({
            data: SOURCE_STEP_MOCK.data,
            from: QUOTE_FROM_MOCK,
            to: SOURCE_STEP_MOCK.to,
            value: SOURCE_STEP_MOCK.value,
          }),
        }),
      }),
    );
  });

  it('wraps multiple source calls into a batch for the delegation transaction params', async () => {
    const secondStep: ServerTransactionStep = {
      chainId: 137,
      data: '0xseconddata',
      to: '0x7777777777777777777777777777777777777777',
      type: 'transaction',
      value: '0x0',
    };

    request.quotes[0].original.steps = [
      ...ORIGINAL_QUOTE_MOCK.steps,
      secondStep,
    ];

    await submitServerQuotes(request);

    expect(generateEIP7702BatchTransactionMock).toHaveBeenCalledWith(
      QUOTE_FROM_MOCK,
      [
        {
          data: SOURCE_STEP_MOCK.data,
          to: SOURCE_STEP_MOCK.to,
          value: SOURCE_STEP_MOCK.value,
        },
        { data: secondStep.data, to: secondStep.to, value: secondStep.value },
      ],
    );
    expect(getDelegationTransactionMock).toHaveBeenCalledWith(
      expect.objectContaining({
        transaction: expect.objectContaining({
          txParams: expect.objectContaining({
            data: BATCH_PARAMS_MOCK.data,
            from: QUOTE_FROM_MOCK,
            to: BATCH_PARAMS_MOCK.to,
            value: '0x0',
          }),
        }),
      }),
    );
  });

  it('throws when the submit response is unsuccessful', async () => {
    submitServerIntentMock.mockResolvedValue({
      error: 'provider rejected',
      success: false,
    });

    await expect(submitServerQuotes(request)).rejects.toThrow(
      'Server submit failed: provider rejected',
    );
  });

  it('falls back to unknown when submit response has no error message', async () => {
    submitServerIntentMock.mockResolvedValue({ success: false });

    await expect(submitServerQuotes(request)).rejects.toThrow(
      'Server submit failed: unknown',
    );
  });

  it('polls until confirmed and returns the target hash', async () => {
    getServerStatusMock
      .mockResolvedValueOnce({ status: ServerStatus.Submitted })
      .mockResolvedValueOnce({
        status: ServerStatus.Confirmed,
        targetHash: TARGET_HASH_MOCK,
      });

    const result = await submitServerQuotes(request);

    expect(result).toStrictEqual({ transactionHash: TARGET_HASH_MOCK });
    expect(getServerStatusMock).toHaveBeenCalledTimes(2);
  });

  describe('true exact output', () => {
    beforeEach(() => {
      request.quotes = [
        {
          ...cloneDeep(QUOTE_MOCK),
          request: { ...QUOTE_MOCK.request, isTrueExactOutput: true },
        },
      ];
    });

    it('returns the target hash', async () => {
      const result = await submitServerQuotes(request);

      expect(result).toStrictEqual({ transactionHash: TARGET_HASH_MOCK });
    });

    it('throws when the intent confirmed without a target hash', async () => {
      getServerStatusMock.mockResolvedValue({
        status: ServerStatus.Confirmed,
        targetHash: undefined,
      });

      await expect(submitServerQuotes(request)).rejects.toThrow(
        'Missing target hash for true exact output',
      );
    });

    it('does not mark the intent complete when the target hash is missing', async () => {
      getServerStatusMock.mockResolvedValue({
        status: ServerStatus.Confirmed,
        targetHash: undefined,
      });

      await expect(submitServerQuotes(request)).rejects.toThrow(
        'Missing target hash for true exact output',
      );

      expect(currentTransaction.isIntentComplete).toBeUndefined();
    });
  });

  describe('Solana source', () => {
    beforeEach(() => {
      request.quotes[0].request = {
        ...request.quotes[0].request,
        sourceAccountId:
          'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp:7Ec4QeG8wF3RnTjHDrTuYP8hVV7WYuPFyM4hZUodkG6Z',
        sourceAssetId: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/slip44:501',
      };
    });

    it('submits the Solana transaction instead of the EVM steps, then polls the server', async () => {
      const result = await submitServerQuotes(request);

      expect(submitServerSolanaTransaction).toHaveBeenCalledWith(
        request.quotes[0],
        messenger,
        request.transaction,
      );
      expect(submitServerIntentMock).not.toHaveBeenCalled();
      expect(addTxMock).not.toHaveBeenCalled();
      expect(addTxBatchMock).not.toHaveBeenCalled();
      expect(result).toStrictEqual({ transactionHash: TARGET_HASH_MOCK });
    });

    it('does not poll the server when the Solana transaction fails', async () => {
      vi.mocked(submitServerSolanaTransaction).mockRejectedValue(
        new Error('Solana transaction expired'),
      );

      await expect(submitServerQuotes(request)).rejects.toThrow(
        'Solana transaction expired',
      );
      expect(getServerStatusMock).not.toHaveBeenCalled();
    });
  });

  describe('second leg', () => {
    const SECOND_LEG_HASH_MOCK = '0xsecondleg' as Hex;
    const RECIPIENT_MOCK = '0x9999999999999999999999999999999999999999' as Hex;

    const submitSecondLegMock = vi.mocked(submitSecondLeg);

    beforeEach(() => {
      submitSecondLegMock.mockResolvedValue({
        transactionHash: SECOND_LEG_HASH_MOCK,
      });

      getServerStatusMock.mockResolvedValue({
        status: ServerStatus.Confirmed,
        targetHash: TARGET_HASH_MOCK,
      });

      request.quotes = [{ ...cloneDeep(QUOTE_MOCK), requiresSecondLeg: true }];
    });

    it('submits the second leg with the settlement hash and target token address', async () => {
      const result = await submitServerQuotes(request);

      expect(submitSecondLegMock).toHaveBeenCalledWith({
        chainId: '0x1',
        from: QUOTE_FROM_MOCK,
        getCalls: undefined,
        messenger,
        settlementHash: TARGET_HASH_MOCK,
        tokenAddress: '0x6666666666666666666666666666666666666666',
        transaction: expect.objectContaining({
          id: ORIGINAL_TRANSACTION_ID_MOCK,
        }),
      });
      expect(result).toStrictEqual({ transactionHash: SECOND_LEG_HASH_MOCK });
    });

    it('persists that a second leg is required before submitting', async () => {
      submitServerIntentMock.mockImplementation(async () => {
        expect(currentTransaction.metamaskPay?.requiresSecondLeg).toBe(true);
        return { id: 'submitted-id-mock', success: true };
      });

      await submitServerQuotes(request);

      expect(submitServerIntentMock).toHaveBeenCalled();
      expect(currentTransaction.metamaskPay).toStrictEqual(
        expect.objectContaining({
          provider: ORIGINAL_QUOTE_MOCK.provider,
          requestId: 'submitted-id-mock',
          requiresSecondLeg: true,
        }),
      );
    });

    it('submits from the quote recipient when set', async () => {
      request.quotes = [
        {
          ...cloneDeep(QUOTE_MOCK),
          request: { ...QUOTE_MOCK.request, recipient: RECIPIENT_MOCK },
          requiresSecondLeg: true,
        },
      ];

      await submitServerQuotes(request);

      expect(submitSecondLegMock).toHaveBeenCalledWith(
        expect.objectContaining({ from: RECIPIENT_MOCK }),
      );
    });

    it('funds and submits deferred calls from the execution account when payer and payout differ', async () => {
      vi.mocked(isEIP7702Chain).mockReturnValue(true);
      vi.mocked(getSlippage).mockReturnValue(0.005);
      vi.mocked(fetchServerQuote).mockResolvedValue({
        results: [
          {
            provider: ORIGINAL_QUOTE_MOCK.provider,
            quote: { ...ORIGINAL_QUOTE_MOCK, callsDeferred: true },
          },
        ],
      });

      const transaction: TransactionMeta = {
        ...request.transaction,
        isGasFeeSponsored: true,
        nestedTransactions: [{ data: '0x1234', to: ORIGINAL_FROM_MOCK }],
      };
      const quotes = await getServerQuotes({
        accountSupports7702: true,
        from: QUOTE_FROM_MOCK,
        messenger: request.messenger,
        requests: [
          {
            ...QUOTE_MOCK.request,
            atomic: true,
            recipient: RECIPIENT_MOCK,
          },
        ],
        transaction,
      });

      expect(fetchServerQuote).toHaveBeenCalledTimes(1);
      expect(fetchServerQuote).toHaveBeenCalledWith(
        request.messenger,
        expect.objectContaining({
          recipient: ORIGINAL_FROM_MOCK,
          sender: QUOTE_FROM_MOCK,
          supportsDeferredCalls: true,
        }),
        undefined,
      );
      expect(quotes).toHaveLength(1);
      expect(quotes[0].request.recipient).toBe(ORIGINAL_FROM_MOCK);
      expect(quotes[0].requiresSecondLeg).toBe(true);

      await submitServerQuotes({ ...request, quotes, transaction });

      expect(submitSecondLegMock).toHaveBeenCalledWith(
        expect.objectContaining({
          from: ORIGINAL_FROM_MOCK,
          settlementHash: TARGET_HASH_MOCK,
          transaction,
        }),
      );
    });

    it('falls back to the settlement hash when the second leg returns none', async () => {
      submitSecondLegMock.mockResolvedValue({ transactionHash: undefined });

      const result = await submitServerQuotes(request);

      expect(result).toStrictEqual({ transactionHash: TARGET_HASH_MOCK });
    });

    it('passes no settlement hash when the intent confirmed without one', async () => {
      getServerStatusMock.mockResolvedValue({
        status: ServerStatus.Confirmed,
        targetHash: undefined,
      });

      await submitServerQuotes(request);

      expect(submitSecondLegMock).toHaveBeenCalledWith(
        expect.objectContaining({ settlementHash: undefined }),
      );
    });

    it('builds post-quote calls from the payment override for the settled amount', async () => {
      const overrideCalls = [
        { data: '0xdeposit' as Hex, to: RECIPIENT_MOCK, value: '0x0' as Hex },
      ];

      getControllerStateMock.mockReturnValue({
        transactionData: { [ORIGINAL_TRANSACTION_ID_MOCK]: { tokens: [] } },
        transactions: [],
      });
      getPaymentOverrideDataMock.mockResolvedValue({ calls: overrideCalls });

      request.quotes = [
        {
          ...cloneDeep(QUOTE_MOCK),
          request: { ...QUOTE_MOCK.request, atomic: false, isPostQuote: true },
          requiresSecondLeg: true,
        },
      ];

      await submitServerQuotes(request);

      const { getCalls } = submitSecondLegMock.mock.calls[0][0];

      expect(await getCalls?.('1500000')).toStrictEqual(overrideCalls);
      expect(getPaymentOverrideDataMock).toHaveBeenCalledWith({
        amount: '1.5',
        transaction: expect.objectContaining({
          id: ORIGINAL_TRANSACTION_ID_MOCK,
        }),
        transactionData: { tokens: [] },
      });
    });

    it('passes no call builder when the flow is not post-quote', async () => {
      await submitServerQuotes(request);

      expect(submitSecondLegMock).toHaveBeenCalledWith(
        expect.objectContaining({ getCalls: undefined }),
      );
    });

    it('is skipped when the quote embedded the calls', async () => {
      request.quotes = [cloneDeep(QUOTE_MOCK)];

      const result = await submitServerQuotes(request);

      expect(submitSecondLegMock).not.toHaveBeenCalled();
      expect(result).toStrictEqual({ transactionHash: TARGET_HASH_MOCK });
    });

    it('marks the intent complete only after the second leg is submitted', async () => {
      let isIntentCompleteDuringSecondLeg: boolean | undefined;

      submitSecondLegMock.mockImplementation(async () => {
        isIntentCompleteDuringSecondLeg = currentTransaction.isIntentComplete;
        return { transactionHash: SECOND_LEG_HASH_MOCK };
      });

      await submitServerQuotes(request);

      expect(isIntentCompleteDuringSecondLeg).toBeUndefined();
      expect(currentTransaction.isIntentComplete).toBe(true);
    });

    it('does not mark the intent complete when the second leg fails', async () => {
      submitSecondLegMock.mockRejectedValue(new Error('Second leg failed'));

      await expect(submitServerQuotes(request)).rejects.toThrow(
        'Second leg failed',
      );

      expect(currentTransaction.isIntentComplete).toBeUndefined();
    });
  });

  it('marks the parent transaction isIntentComplete after confirmation', async () => {
    getServerStatusMock.mockResolvedValue({
      status: ServerStatus.Confirmed,
      targetHash: TARGET_HASH_MOCK,
    });

    await submitServerQuotes(request);

    const completionUpdate = updateTransactionMock.mock.calls.find(
      ([, note]) => note === 'Intent complete after Server completion',
    );
    expect(completionUpdate).toBeDefined();
    expect(completionUpdate?.[0]).toStrictEqual(
      expect.objectContaining({ isIntentComplete: true }),
    );
  });

  it('does not mark isIntentComplete when polling fails', async () => {
    getServerStatusMock.mockResolvedValue({ status: ServerStatus.Failed });

    await expect(submitServerQuotes(request)).rejects.toThrow(
      'Server intent failed',
    );

    const completionUpdate = updateTransactionMock.mock.calls.find(
      ([, note]) => note === 'Intent complete after Server completion',
    );
    expect(completionUpdate).toBeUndefined();
  });

  it('throws on failed status', async () => {
    getServerStatusMock.mockResolvedValue({ status: ServerStatus.Failed });

    await expect(submitServerQuotes(request)).rejects.toThrow(
      'Server intent failed',
    );
  });

  it('throws on refunded status', async () => {
    getServerStatusMock.mockResolvedValue({ status: ServerStatus.Refunded });

    await expect(submitServerQuotes(request)).rejects.toThrow(
      'Server intent refunded',
    );
  });

  it('keeps polling while pending without a local timeout', async () => {
    const dateNowMock = vi
      .spyOn(Date, 'now')
      .mockReturnValueOnce(100)
      .mockReturnValue(Number.MAX_SAFE_INTEGER);

    getServerStatusMock
      .mockResolvedValueOnce({ status: ServerStatus.Pending })
      .mockResolvedValue({
        status: ServerStatus.Confirmed,
        targetHash: TARGET_HASH_MOCK,
      });

    await submitServerQuotes(request);

    expect(getServerStatusMock).toHaveBeenCalledTimes(2);

    dateNowMock.mockRestore();
  });

  it('throws when the server reports a timeout, including the last status', async () => {
    getServerStatusMock
      .mockResolvedValueOnce({ status: ServerStatus.Pending })
      .mockResolvedValue({ status: ServerStatus.Timeout });

    await expect(submitServerQuotes(request)).rejects.toThrow(
      'Server intent timed out (last status: PENDING)',
    );
  });

  it('omits last status detail when the first status is a timeout', async () => {
    getServerStatusMock.mockResolvedValue({ status: ServerStatus.Timeout });

    await expect(submitServerQuotes(request)).rejects.toThrow(
      /^Server intent timed out$/u,
    );
  });

  it('sends the elapsed time since polling started', async () => {
    const dateNowMock = vi
      .spyOn(Date, 'now')
      .mockReturnValueOnce(100)
      .mockReturnValue(350);

    await submitServerQuotes(request);

    expect(getServerStatusMock).toHaveBeenCalledWith(
      messenger,
      expect.objectContaining({ elapsedMs: 250 }),
    );

    dateNowMock.mockRestore();
  });

  it('emits the source hash once when it appears in status', async () => {
    getServerStatusMock
      .mockResolvedValueOnce({
        sourceHash: SOURCE_HASH_MOCK,
        status: ServerStatus.Submitted,
      })
      .mockResolvedValueOnce({
        sourceHash: '0xsecondsource',
        status: ServerStatus.Confirmed,
        targetHash: TARGET_HASH_MOCK,
      });

    await submitServerQuotes(request);

    const sourceHashUpdates = updateTransactionMock.mock.calls.filter(
      ([, note]) => note === 'Add source hash from server status',
    );

    expect(sourceHashUpdates).toHaveLength(1);
    expect(currentTransaction.metamaskPay?.sourceHash).toBe(SOURCE_HASH_MOCK);
  });

  it('does not call TransactionController submit actions', async () => {
    await submitServerQuotes(request);

    expect(addTxMock).not.toHaveBeenCalled();
    expect(addTxBatchMock).not.toHaveBeenCalled();
  });

  it('falls back to 0x / 0x0 for undefined data and value in override calls', async () => {
    getControllerStateMock.mockReturnValue({
      transactionData: {},
      transactions: [],
    });
    getPaymentOverrideDataMock.mockResolvedValue({
      calls: [{ to: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' as Hex }],
      recipient: undefined,
      authorizationList: undefined,
    });

    const req = {
      ...request,
      quotes: [
        {
          ...cloneDeep(QUOTE_MOCK),
          request: {
            ...QUOTE_MOCK.request,
            paymentOverride: PaymentOverride.MoneyAccount,
          },
        },
      ],
    };

    await submitServerQuotes(req);

    expect(submitServerIntentMock).toHaveBeenCalledWith(
      messenger,
      expect.objectContaining({ data: DELEGATION_MOCK.data }),
    );
  });

  it('continues polling when getServerStatus throws a network error', async () => {
    getServerStatusMock
      .mockRejectedValueOnce(new Error('network error'))
      .mockResolvedValue({ status: ServerStatus.Confirmed });

    await submitServerQuotes(request);

    expect(getServerStatusMock).toHaveBeenCalledTimes(2);
  });

  it('stops polling and throws when getServerStatus returns a client error', async () => {
    getServerStatusMock
      .mockRejectedValueOnce(new ServerApiError(400, '400 - Missing logs'))
      .mockResolvedValue({ status: ServerStatus.Confirmed });

    await expect(submitServerQuotes(request)).rejects.toThrow(
      '400 - Missing logs',
    );

    expect(getServerStatusMock).toHaveBeenCalledTimes(1);
  });

  it.each([408, 429])(
    'continues polling when getServerStatus returns retryable client error %s',
    async (status) => {
      getServerStatusMock
        .mockRejectedValueOnce(new ServerApiError(status, String(status)))
        .mockResolvedValue({ status: ServerStatus.Confirmed });

      await submitServerQuotes(request);

      expect(getServerStatusMock).toHaveBeenCalledTimes(2);
    },
  );

  it('continues polling when getServerStatus returns a server error', async () => {
    getServerStatusMock
      .mockRejectedValueOnce(new ServerApiError(500, '500 - Internal error'))
      .mockResolvedValue({ status: ServerStatus.Confirmed });

    await submitServerQuotes(request);

    expect(getServerStatusMock).toHaveBeenCalledTimes(2);
  });

  describe('status logs', () => {
    const getTransactionMock = vi.mocked(getTransaction);
    const rpcRequestMock = vi.mocked(rpcRequest);

    const LOG_MOCK = {
      address: '0x9999999999999999999999999999999999999999',
      data: '0xlogdata' as Hex,
      topics: ['0xtopic1', '0xtopic2'],
    };

    beforeEach(() => {
      getTransactionMock.mockReturnValue({
        ...TRANSACTION_META_MOCK,
        metamaskPay: { sourceHash: SOURCE_HASH_MOCK },
      });
    });

    it('sends trimmed receipt logs from the transaction matching the source hash', async () => {
      currentTransaction = {
        ...currentTransaction,
        hash: SOURCE_HASH_MOCK.toUpperCase(),
        txReceipt: {
          logs: [
            {
              ...LOG_MOCK,
              blockNumber: '0x1',
              logIndex: '0x0',
              transactionHash: SOURCE_HASH_MOCK,
            } as never,
          ],
        },
      };

      await submitServerQuotes(request);

      expect(getServerStatusMock).toHaveBeenCalledWith(messenger, {
        elapsedMs: expect.any(Number),
        hash: SOURCE_HASH_MOCK,
        id: ORIGINAL_QUOTE_MOCK.id,
        logs: [LOG_MOCK],
        provider: 'relay',
      });
    });

    it('omits logs when no transaction matches the source hash', async () => {
      currentTransaction = { ...currentTransaction, hash: '0xother' };

      await submitServerQuotes(request);

      expect(getServerStatusMock).toHaveBeenCalledWith(messenger, {
        elapsedMs: expect.any(Number),
        hash: SOURCE_HASH_MOCK,
        id: ORIGINAL_QUOTE_MOCK.id,
        logs: undefined,
        provider: 'relay',
      });
    });

    it('fetches receipt logs from the network when the matching transaction has none', async () => {
      currentTransaction = {
        ...currentTransaction,
        hash: SOURCE_HASH_MOCK,
        txReceipt: {},
      };

      rpcRequestMock.mockResolvedValue({
        logs: [{ ...LOG_MOCK, logIndex: '0x0' }],
      });

      await submitServerQuotes(request);

      expect(rpcRequestMock).toHaveBeenCalledWith({
        messenger,
        chainId: currentTransaction.chainId,
        method: 'eth_getTransactionReceipt',
        params: [SOURCE_HASH_MOCK],
      });

      expect(getServerStatusMock).toHaveBeenCalledWith(
        messenger,
        expect.objectContaining({ logs: [LOG_MOCK] }),
      );
    });

    it('reuses fetched logs across polls', async () => {
      currentTransaction = { ...currentTransaction, hash: SOURCE_HASH_MOCK };

      rpcRequestMock.mockResolvedValue({ logs: [LOG_MOCK] });

      getServerStatusMock
        .mockResolvedValueOnce({ status: ServerStatus.Pending })
        .mockResolvedValue({ status: ServerStatus.Confirmed });

      await submitServerQuotes(request);

      expect(getServerStatusMock).toHaveBeenCalledTimes(2);
      expect(rpcRequestMock).toHaveBeenCalledTimes(1);
    });

    it('omits logs when the network receipt is unavailable', async () => {
      currentTransaction = { ...currentTransaction, hash: SOURCE_HASH_MOCK };

      rpcRequestMock.mockResolvedValue(null);

      await submitServerQuotes(request);

      expect(getServerStatusMock).toHaveBeenCalledWith(
        messenger,
        expect.objectContaining({ logs: undefined }),
      );
    });

    it('omits logs when fetching the network receipt fails', async () => {
      currentTransaction = { ...currentTransaction, hash: SOURCE_HASH_MOCK };

      rpcRequestMock.mockRejectedValue(new Error('rpc error'));

      await submitServerQuotes(request);

      expect(getServerStatusMock).toHaveBeenCalledWith(
        messenger,
        expect.objectContaining({ logs: undefined }),
      );
    });

    it('omits logs when there is no source hash', async () => {
      getTransactionMock.mockReturnValue(undefined);

      await submitServerQuotes(request);

      expect(getServerStatusMock).toHaveBeenCalledWith(messenger, {
        elapsedMs: expect.any(Number),
        hash: undefined,
        id: ORIGINAL_QUOTE_MOCK.id,
        logs: undefined,
        provider: 'relay',
      });
    });
  });

  describe('Polymarket deposit wallet', () => {
    const DEPOSIT_DATA_MOCK =
      `0xa9059cbb${'1'.padStart(64, '0')}${'2'.padStart(64, '0')}` as Hex;
    const PRE_SUBMIT_BALANCE_MOCK = 5n;

    const submitPolymarketWithdrawMock = vi.mocked(submitPolymarketWithdraw);
    const sweepPolymarketDepositWalletMock = vi.mocked(
      sweepPolymarketDepositWallet,
    );

    beforeEach(() => {
      submitPolymarketWithdrawMock.mockResolvedValue({
        preSubmitUsdceBalance: PRE_SUBMIT_BALANCE_MOCK,
        sourceHash: SOURCE_HASH_MOCK,
      });

      getServerStatusMock.mockResolvedValue({
        status: ServerStatus.Confirmed,
        targetHash: TARGET_HASH_MOCK,
      });

      request.quotes = [
        {
          ...cloneDeep(QUOTE_MOCK),
          original: {
            ...ORIGINAL_QUOTE_MOCK,
            gasless: false,
            steps: [
              {
                chainId: 137,
                data: DEPOSIT_DATA_MOCK,
                to: '0x4444444444444444444444444444444444444444',
                type: 'transaction' as const,
                value: '0',
              },
            ],
          },
          request: { ...QUOTE_MOCK.request, isPolymarketDepositWallet: true },
        },
      ];
    });

    it('unwraps to the deposit address instead of submitting the quote steps', async () => {
      const result = await submitServerQuotes(request);

      expect(submitPolymarketWithdrawMock).toHaveBeenCalledWith({
        depositData: DEPOSIT_DATA_MOCK,
        from: QUOTE_FROM_MOCK,
        messenger,
        sourceAmountRaw: QUOTE_MOCK.sourceAmount.raw,
      });
      expect(submitServerIntentMock).not.toHaveBeenCalled();
      expect(addTxMock).not.toHaveBeenCalled();
      expect(addTxBatchMock).not.toHaveBeenCalled();
      expect(result).toStrictEqual({ transactionHash: TARGET_HASH_MOCK });
    });

    it('records the unwrap hash as the source hash', async () => {
      await submitServerQuotes(request);

      expect(currentTransaction.metamaskPay?.sourceHash).toBe(SOURCE_HASH_MOCK);
    });

    it('does not persist the server request', async () => {
      await submitServerQuotes(request);

      expect(currentTransaction.metamaskPay?.requestId).toBeUndefined();
    });

    it('sweeps leftover USDC.e after confirmation', async () => {
      await submitServerQuotes(request);

      expect(sweepPolymarketDepositWalletMock).toHaveBeenCalledWith({
        from: QUOTE_FROM_MOCK,
        isRefund: false,
        messenger,
        preSubmitUsdceBalance: PRE_SUBMIT_BALANCE_MOCK,
      });
    });

    it('sweeps the refund before reporting a refunded intent', async () => {
      getServerStatusMock.mockResolvedValue({ status: ServerStatus.Refunded });

      await expect(submitServerQuotes(request)).rejects.toThrow(
        'Server intent refunded',
      );

      expect(sweepPolymarketDepositWalletMock).toHaveBeenCalledWith(
        expect.objectContaining({ isRefund: true }),
      );
    });

    it('sweeps before reporting a timed out intent', async () => {
      getServerStatusMock.mockResolvedValue({ status: ServerStatus.Timeout });

      await expect(submitServerQuotes(request)).rejects.toThrow(
        'Server intent timed out',
      );

      expect(sweepPolymarketDepositWalletMock).toHaveBeenCalledWith(
        expect.objectContaining({ isRefund: false }),
      );
    });

    it('sweeps before reporting a failed intent', async () => {
      getServerStatusMock.mockResolvedValue({ status: ServerStatus.Failed });

      await expect(submitServerQuotes(request)).rejects.toThrow(
        'Server intent failed',
      );

      expect(sweepPolymarketDepositWalletMock).toHaveBeenCalledWith(
        expect.objectContaining({ isRefund: false }),
      );
    });

    it('does not sweep for other flows', async () => {
      request.quotes = [cloneDeep(QUOTE_MOCK)];

      await submitServerQuotes(request);

      expect(sweepPolymarketDepositWalletMock).not.toHaveBeenCalled();
    });
  });

  describe('non-gasless fallback', () => {
    const collectTransactionIdsMock = vi.mocked(collectTransactionIds);
    const getTransactionMock = vi.mocked(getTransaction);
    const waitForTransactionConfirmedMock = vi.mocked(
      waitForTransactionConfirmed,
    );
    const SUBMITTED_TX_ID_MOCK = 'submitted-tx-id';
    const SUBMITTED_TX_HASH_MOCK = '0xsubmittedtx' as Hex;

    beforeEach(() => {
      collectTransactionIdsMock.mockImplementation(
        (_chainId, _from, _messenger, onTransactionId) => {
          onTransactionId(SUBMITTED_TX_ID_MOCK);
          return { end: vi.fn() };
        },
      );
      getTransactionMock.mockReturnValue({
        hash: SUBMITTED_TX_HASH_MOCK,
      } as TransactionMeta);
      waitForTransactionConfirmedMock.mockResolvedValue(undefined);
      addTxMock.mockResolvedValue({
        result: Promise.resolve(SUBMITTED_TX_HASH_MOCK),
      });
      addTxBatchMock.mockResolvedValue({
        batchId: 'batch-id',
      });
    });

    const buildNonGaslessRequest = (
      overrides: Partial<ServerQuote> = {},
    ): PayStrategyExecuteRequest<ServerQuote> => {
      const quote = cloneDeep(QUOTE_MOCK);
      quote.original = {
        ...quote.original,
        gasless: false,
        ...overrides,
      };
      return {
        accountSupports7702: true,
        isSmartTransaction: (): boolean => false,
        messenger,
        quotes: [quote],
        transaction: cloneDeep(TRANSACTION_META_MOCK),
      };
    };

    it('uses addTransaction when the quote has a single step', async () => {
      await submitServerQuotes(buildNonGaslessRequest());

      expect(addTxMock).toHaveBeenCalledTimes(1);
      expect(addTxBatchMock).not.toHaveBeenCalled();
      expect(submitServerIntentMock).not.toHaveBeenCalled();
    });

    it('passes the semantic type as an option rather than in the transaction params', async () => {
      const singleStepRequest = buildNonGaslessRequest();
      singleStepRequest.transaction.type = 'predictDeposit' as TransactionType;

      await submitServerQuotes(singleStepRequest);

      const [txParams, options] = addTxMock.mock.calls[0];

      // `TransactionParams.type` is the EVM envelope type, so leaking the
      // semantic type into it makes the controller reject the envelope.
      expect(txParams).not.toHaveProperty('type');
      expect(options).toMatchObject({ type: 'predictRelayDeposit' });
    });

    it('uses addTransactionBatch when the quote has multiple steps', async () => {
      await submitServerQuotes(
        buildNonGaslessRequest({
          steps: [
            ORIGINAL_QUOTE_MOCK.steps[0],
            {
              type: 'transaction' as const,
              chainId: 137,
              data: '0xseconddata',
              to: '0x9999999999999999999999999999999999999999',
              value: '0x20',
            },
          ],
        }),
      );

      expect(addTxBatchMock).toHaveBeenCalledTimes(1);
      expect(addTxMock).not.toHaveBeenCalled();
    });

    describe('authorization list', () => {
      const AUTHORIZATION_MOCK = {
        address: '0x7777777777777777777777777777777777777777' as Hex,
        chainId: 137,
        nonce: 2,
        r: '0xr' as Hex,
        s: '0xs' as Hex,
        yParity: 1,
      };

      const SAME_CHAIN_OVERRIDES: Partial<ServerQuote> = {
        authorizationList: [AUTHORIZATION_MOCK],
        output: {
          ...ORIGINAL_QUOTE_MOCK.output,
          asset: 'eip155:137/erc20:0x6666666666666666666666666666666666666666',
        },
      };

      const BATCH_STEPS: ServerQuote['steps'] = [
        ORIGINAL_QUOTE_MOCK.steps[0],
        {
          type: 'transaction' as const,
          chainId: 137,
          data: '0xseconddata',
          to: '0x9999999999999999999999999999999999999999',
          value: '0x20',
        },
      ];

      function withoutAccountOverride(
        executeRequest: PayStrategyExecuteRequest<ServerQuote>,
      ): PayStrategyExecuteRequest<ServerQuote> {
        executeRequest.transaction.txParams.from = QUOTE_FROM_MOCK;
        return executeRequest;
      }

      it('passes the address and chain ID to a same-chain single transaction', async () => {
        await submitServerQuotes(
          withoutAccountOverride(buildNonGaslessRequest(SAME_CHAIN_OVERRIDES)),
        );

        expect(addTxMock).toHaveBeenCalledWith(
          expect.objectContaining({
            authorizationList: [
              { address: AUTHORIZATION_MOCK.address, chainId: '0x89' },
            ],
          }),
          expect.anything(),
        );
      });

      it('omits it from a cross-chain single transaction', async () => {
        await submitServerQuotes(
          withoutAccountOverride(
            buildNonGaslessRequest({
              authorizationList: [AUTHORIZATION_MOCK],
            }),
          ),
        );

        expect(addTxMock).toHaveBeenCalledWith(
          expect.not.objectContaining({
            authorizationList: expect.anything(),
          }),
          expect.anything(),
        );
      });

      it('omits it when the quote has no authorizations', async () => {
        await submitServerQuotes(
          withoutAccountOverride(
            buildNonGaslessRequest({
              output: SAME_CHAIN_OVERRIDES.output,
            }),
          ),
        );

        expect(addTxMock).toHaveBeenCalledWith(
          expect.not.objectContaining({
            authorizationList: expect.anything(),
          }),
          expect.anything(),
        );
      });

      it('passes the signed authorizations to a same-chain batch with an account override', async () => {
        await submitServerQuotes(
          buildNonGaslessRequest({
            ...SAME_CHAIN_OVERRIDES,
            steps: BATCH_STEPS,
          }),
        );

        expect(addTxBatchMock).toHaveBeenCalledWith(
          expect.objectContaining({
            authorizationList: [
              {
                address: AUTHORIZATION_MOCK.address,
                chainId: '0x89',
                nonce: '0x2',
                r: '0xr',
                s: '0xs',
                yParity: '0x1',
              },
            ],
          }),
        );
      });

      it('omits it from a same-chain batch without an account override', async () => {
        await submitServerQuotes(
          withoutAccountOverride(
            buildNonGaslessRequest({
              ...SAME_CHAIN_OVERRIDES,
              steps: BATCH_STEPS,
            }),
          ),
        );

        expect(addTxBatchMock).toHaveBeenCalledWith(
          expect.not.objectContaining({
            authorizationList: expect.anything(),
          }),
        );
      });
    });

    it('passes gasFeeToken when fees.isSourceGasFeeToken is true', async () => {
      const reqWithGasFeeToken = buildNonGaslessRequest();
      reqWithGasFeeToken.quotes[0].fees.isSourceGasFeeToken = true;

      await submitServerQuotes(reqWithGasFeeToken);

      expect(addTxMock).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          excludeNativeTokenForFee: true,
          gasFeeToken: SOURCE_TOKEN_ADDRESS_MOCK,
        }),
      );
    });

    it('passes gasFeeToken to the batch when fees.isSourceGasFeeToken is true', async () => {
      const reqWithGasFeeToken = buildNonGaslessRequest({
        steps: [
          ORIGINAL_QUOTE_MOCK.steps[0],
          {
            type: 'transaction' as const,
            chainId: 137,
            data: '0xseconddata' as Hex,
            to: '0x9999999999999999999999999999999999999999' as Hex,
            value: '0x20',
          },
        ],
      });

      reqWithGasFeeToken.quotes[0].fees.isSourceGasFeeToken = true;

      await submitServerQuotes(reqWithGasFeeToken);

      expect(addTxBatchMock).toHaveBeenCalledTimes(1);
      expect(addTxBatchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          excludeNativeTokenForFee: true,
          gasFeeToken: SOURCE_TOKEN_ADDRESS_MOCK,
        }),
      );
    });

    const buildSponsoredRequest = (
      overrides: Partial<ServerQuote> = {},
    ): PayStrategyExecuteRequest<ServerQuote> => {
      const sponsoredRequest = buildNonGaslessRequest(overrides);
      const { chainId } = sponsoredRequest.transaction;

      // Sponsorship only applies when the quote never leaves the parent
      // transaction's chain.
      sponsoredRequest.quotes[0].request.sourceAssetId = buildCaipAssetType(
        chainId,
        SOURCE_TOKEN_ADDRESS_MOCK,
      );
      sponsoredRequest.quotes[0].request.targetChainId = chainId;
      sponsoredRequest.transaction.isGasFeeSponsored = true;

      return sponsoredRequest;
    };

    it('passes isGasFeeSponsored when the parent is sponsored and the route is same-chain', async () => {
      await submitServerQuotes(buildSponsoredRequest());

      expect(addTxMock).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ isGasFeeSponsored: true }),
      );
    });

    it('suppresses gasFeeToken when sponsored', async () => {
      const sponsoredRequest = buildSponsoredRequest();

      // Sponsorship outranks the gas fee token, so the user must not also be
      // billed in the source token for gas MetaMask is covering.
      sponsoredRequest.quotes[0].fees.isSourceGasFeeToken = true;

      await submitServerQuotes(sponsoredRequest);

      const [, options] = addTxMock.mock.calls[0];

      expect(options).toMatchObject({ isGasFeeSponsored: true });
      expect(options?.gasFeeToken).toBeUndefined();
      expect(options?.excludeNativeTokenForFee).toBeUndefined();
    });

    it('passes isGasFeeSponsored to the batch when sponsored', async () => {
      await submitServerQuotes(
        buildSponsoredRequest({
          steps: [
            ORIGINAL_QUOTE_MOCK.steps[0],
            {
              type: 'transaction' as const,
              chainId: 137,
              data: '0xseconddata' as Hex,
              to: '0x9999999999999999999999999999999999999999' as Hex,
              value: '0x20',
            },
          ],
        }),
      );

      expect(addTxBatchMock).toHaveBeenCalledWith(
        expect.objectContaining({ isGasFeeSponsored: true }),
      );
    });

    it('passes isGasFeeSponsored as false when the parent is explicitly unsponsored', async () => {
      const unsponsoredRequest = buildSponsoredRequest();
      unsponsoredRequest.transaction.isGasFeeSponsored = false;

      await submitServerQuotes(unsponsoredRequest);

      // An explicit `false` and an absent flag are not equivalent to the
      // `TransactionController`, so the evaluated result must be forwarded.
      expect(addTxMock).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ isGasFeeSponsored: false }),
      );
    });

    it('omits isGasFeeSponsored when the parent sponsorship is unknown', async () => {
      await submitServerQuotes(buildNonGaslessRequest());

      const [, options] = addTxMock.mock.calls[0];

      expect(options?.isGasFeeSponsored).toBeUndefined();
    });

    it('does not sponsor a cross-chain route even when the parent is sponsored', async () => {
      const crossChainRequest = buildSponsoredRequest();
      crossChainRequest.quotes[0].request.sourceAssetId = buildCaipAssetType(
        '0x89',
        SOURCE_TOKEN_ADDRESS_MOCK,
      );

      await submitServerQuotes(crossChainRequest);

      expect(addTxMock).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ isGasFeeSponsored: false }),
      );
    });

    it('records submitted transaction ids onto requiredTransactionIds', async () => {
      await submitServerQuotes(buildNonGaslessRequest());

      const requiredUpdate = updateTransactionMock.mock.calls.find(
        ([, note]) =>
          note === 'Add required transaction ID from server submission',
      );
      expect(requiredUpdate).toBeDefined();
    });

    it('still polls /status after submitting via TransactionController', async () => {
      await submitServerQuotes(buildNonGaslessRequest());

      expect(getServerStatusMock).toHaveBeenCalled();
    });

    it('throws when the quote has no steps', async () => {
      await expect(
        submitServerQuotes(buildNonGaslessRequest({ steps: [] })),
      ).rejects.toThrow('Server quote has no steps to submit');
    });

    it('records source hash onto transaction after non-gasless submission', async () => {
      await submitServerQuotes(buildNonGaslessRequest());

      const sourceHashUpdate = updateTransactionMock.mock.calls.find(
        ([, note]) =>
          note === 'Add source hash from server transaction submission',
      );
      expect(sourceHashUpdate).toBeDefined();
      expect(sourceHashUpdate?.[0]).toStrictEqual(
        expect.objectContaining({
          metamaskPay: expect.objectContaining({
            sourceHash: SUBMITTED_TX_HASH_MOCK,
          }),
        }),
      );
    });

    it('skips source hash update when no transaction ids were collected', async () => {
      collectTransactionIdsMock.mockImplementation(() => ({ end: vi.fn() }));

      await submitServerQuotes(buildNonGaslessRequest());

      const sourceHashUpdate = updateTransactionMock.mock.calls.find(
        ([, note]) =>
          note === 'Add source hash from server transaction submission',
      );
      expect(sourceHashUpdate).toBeUndefined();
    });

    it('includes gas fields in transaction params when step provides them', async () => {
      await submitServerQuotes(
        buildNonGaslessRequest({
          steps: [
            {
              ...(ORIGINAL_QUOTE_MOCK.steps[0] as ServerTransactionStep),
              gasLimit: '21000',
              maxFeePerGas: '1000000000',
              maxPriorityFeePerGas: '500000000',
            },
          ],
        }),
      );

      expect(addTxMock).toHaveBeenCalledWith(
        expect.objectContaining({
          gas: expect.any(String),
          maxFeePerGas: expect.any(String),
          maxPriorityFeePerGas: expect.any(String),
        }),
        expect.anything(),
      );
    });

    it('uses step.gasLimit when no client gasLimit is provided for the step', async () => {
      const req = buildNonGaslessRequest({
        client: {
          gasLimits: [],
          is7702: false,
          maxFeePerGas: '1000000000',
          maxPriorityFeePerGas: '500000000',
        },
        steps: [
          {
            ...(ORIGINAL_QUOTE_MOCK.steps[0] as ServerTransactionStep),
            gasLimit: '30000',
          },
        ],
      });

      await submitServerQuotes(req);

      expect(addTxMock).toHaveBeenCalledWith(
        expect.objectContaining({ gas: expect.any(String) }),
        expect.anything(),
      );
    });

    it('omits gas fields when neither client gasLimit nor step gasLimit is present', async () => {
      const req = buildNonGaslessRequest({
        client: {
          gasLimits: [],
          is7702: false,
          maxFeePerGas: undefined,
          maxPriorityFeePerGas: undefined,
        },
        steps: [{ ...ORIGINAL_QUOTE_MOCK.steps[0] }],
      });

      await submitServerQuotes(req);

      expect(addTxMock).toHaveBeenCalledWith(
        expect.objectContaining({ gas: undefined }),
        expect.anything(),
      );
    });

    it('uses is7702 gasLimit7702 and disable7702:false when quote is 7702 with multiple steps', async () => {
      const req = buildNonGaslessRequest({
        client: {
          gasLimits: [21000, 25000],
          is7702: true,
          maxFeePerGas: '1000000000',
          maxPriorityFeePerGas: '500000000',
        },
        steps: [
          ORIGINAL_QUOTE_MOCK.steps[0],
          {
            type: 'transaction' as const,
            chainId: 137,
            data: '0xseconddata',
            to: '0x9999999999999999999999999999999999999999',
            value: '0x20',
          },
        ],
      });

      await submitServerQuotes(req);

      expect(addTxBatchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          disable7702: false,
          gasLimit7702: '0x5208',
          transactions: [
            expect.objectContaining({
              params: expect.objectContaining({ gas: undefined }),
            }),
            expect.objectContaining({
              params: expect.objectContaining({ gas: undefined }),
            }),
          ],
        }),
      );
    });
  });

  describe('signature steps', () => {
    const SIGNATURE_MOCK = `0x${'a'.repeat(64)}${'b'.repeat(64)}1c`;
    const SIGNATURE_STEP_MOCK: ServerSignatureStep = {
      type: 'signature' as const,
      sign: {
        domain: { name: 'Test', chainId: 137 },
        types: { Order: [{ name: 'amount', type: 'uint256' }] },
        primaryType: 'Order',
        value: { amount: '1000' },
      },
      post: {
        endpoint: 'https://api.example.com/sign',
        method: 'POST',
        body: { orderId: 'abc' },
        signatureFormat: 'queryParam' as const,
      },
    };

    const signTypedMessageMock = vi.fn();
    const successfulFetchMock = vi.mocked(successfulFetch);

    // Register the handler once — can't re-register after the first test.
    // The outer beforeEach resets mock implementations so we re-apply in
    // our own beforeEach which runs after the outer one.
    beforeAll(() => {
      messenger.registerActionHandler(
        'KeyringController:signTypedMessage',
        signTypedMessageMock as never,
      );
    });

    beforeEach(() => {
      signTypedMessageMock.mockResolvedValue(SIGNATURE_MOCK);
      successfulFetchMock.mockResolvedValue({
        json: vi.fn().mockResolvedValue({ success: true }),
      } as never);
    });

    const buildSignatureRequest = (
      overrides: Partial<ServerQuote> = {},
    ): PayStrategyExecuteRequest<ServerQuote> => {
      const quote = cloneDeep(QUOTE_MOCK);
      quote.original = {
        ...quote.original,
        steps: [SIGNATURE_STEP_MOCK],
        gasless: true,
        ...overrides,
      };
      return {
        accountSupports7702: true,
        isSmartTransaction: (): boolean => false,
        messenger,
        quotes: [quote],
        transaction: cloneDeep(TRANSACTION_META_MOCK),
      };
    };

    it('signs and POSTs signature step with queryParam format', async () => {
      await submitServerQuotes(buildSignatureRequest());

      expect(successfulFetchMock).toHaveBeenCalledWith(
        `${SIGNATURE_STEP_MOCK.post.endpoint}?signature=${SIGNATURE_MOCK}`,
        expect.objectContaining({ method: 'POST' }),
      );
    });

    it('signs and POSTs signature step with rsv format', async () => {
      successfulFetchMock.mockResolvedValue({
        json: vi.fn().mockResolvedValue({ status: 'ok' }),
      } as never);

      const rsvStep: ServerSignatureStep = {
        ...SIGNATURE_STEP_MOCK,
        post: { ...SIGNATURE_STEP_MOCK.post, signatureFormat: 'rsv' as const },
      };

      await submitServerQuotes(buildSignatureRequest({ steps: [rsvStep] }));

      expect(successfulFetchMock).toHaveBeenCalledWith(
        SIGNATURE_STEP_MOCK.post.endpoint,
        expect.objectContaining({
          body: expect.stringContaining('"signature"'),
        }),
      );
    });

    it('throws when rsv POST response status is not ok', async () => {
      successfulFetchMock.mockResolvedValue({
        json: vi
          .fn()
          .mockResolvedValue({ status: 'error', message: 'rejected' }),
      } as never);

      const rsvStep: ServerSignatureStep = {
        ...SIGNATURE_STEP_MOCK,
        post: { ...SIGNATURE_STEP_MOCK.post, signatureFormat: 'rsv' as const },
      };

      await expect(
        submitServerQuotes(buildSignatureRequest({ steps: [rsvStep] })),
      ).rejects.toThrow('Signature step rejected by server');
    });

    it('throws when signature POST fails', async () => {
      successfulFetchMock.mockRejectedValue(new Error('network error'));

      await expect(submitServerQuotes(buildSignatureRequest())).rejects.toThrow(
        'Signature step POST failed: network error',
      );
    });

    it('no-ops transaction phase when gasless quote has only signature steps', async () => {
      await submitServerQuotes(buildSignatureRequest());

      expect(addTxMock).not.toHaveBeenCalled();
      expect(addTxBatchMock).not.toHaveBeenCalled();
      expect(submitServerIntentMock).not.toHaveBeenCalled();
      expect(getServerStatusMock).toHaveBeenCalled();
    });

    it('does not throw for a signature-only non-gasless quote (no transaction steps)', async () => {
      const quote = cloneDeep(QUOTE_MOCK);
      quote.original.steps = [SIGNATURE_STEP_MOCK];
      quote.original.gasless = false;

      successfulFetchMock.mockResolvedValue({
        json: async () => ({}),
        ok: true,
      } as Response);

      const req: PayStrategyExecuteRequest<ServerQuote> = {
        accountSupports7702: true,
        isSmartTransaction: (): boolean => false,
        messenger,
        quotes: [quote],
        transaction: cloneDeep(TRANSACTION_META_MOCK),
      };

      await submitServerQuotes(req);

      expect(successfulFetchMock).toHaveBeenCalled();
    });
  });

  describe('Lighter transfer steps', () => {
    const getTransactionMock = vi.mocked(getTransaction);

    const LIGHTER_STEP_MOCK = {
      type: 'lighterTransfer' as const,
      toAccountIndex: 723071,
      assetIndex: 3,
      fromRouteType: 0,
      toRouteType: 0,
      amount: 1000000,
      usdcFee: 3000000,
      memo: `0x${'ab'.repeat(32)}` as const,
    };

    const buildLighterRequest = (): PayStrategyExecuteRequest<ServerQuote> => {
      const quote = cloneDeep(QUOTE_MOCK);
      quote.original = {
        ...quote.original,
        sender: '770167',
        steps: [LIGHTER_STEP_MOCK],
        gasless: false,
      };
      return {
        accountSupports7702: true,
        isSmartTransaction: (): boolean => false,
        messenger,
        quotes: [quote],
        transaction: cloneDeep(TRANSACTION_META_MOCK),
      };
    };

    const mockTransferResult = (result: {
      success: boolean;
      error?: string;
      txHash?: string;
    }): void => {
      lighterSubmitTransferMock.mockResolvedValue(result);
    };

    beforeEach(() => {
      mockTransferResult({ success: true, txHash: '0x1234' });
    });

    it('sends the transfer to Lighter for the account that owns the Lighter account, which is the payer', async () => {
      await submitServerQuotes(buildLighterRequest());

      expect(lighterSubmitTransferMock).toHaveBeenCalledTimes(1);
      expect(lighterSubmitTransferMock).toHaveBeenCalledWith({
        accountIndex: 770167,
        eoa: QUOTE_FROM_MOCK,
        toAccountIndex: LIGHTER_STEP_MOCK.toAccountIndex,
        assetIndex: LIGHTER_STEP_MOCK.assetIndex,
        fromRouteType: LIGHTER_STEP_MOCK.fromRouteType,
        toRouteType: LIGHTER_STEP_MOCK.toRouteType,
        amount: LIGHTER_STEP_MOCK.amount,
        usdcFee: LIGHTER_STEP_MOCK.usdcFee,
        memo: LIGHTER_STEP_MOCK.memo,
      });
    });

    it('polls the status without a source hash', async () => {
      getTransactionMock.mockReturnValue({
        ...TRANSACTION_META_MOCK,
        metamaskPay: { sourceHash: 'a'.repeat(80) as Hex },
      });

      await submitServerQuotes(buildLighterRequest());

      expect(getServerStatusMock).toHaveBeenCalledWith(messenger, {
        elapsedMs: expect.any(Number),
        hash: undefined,
        id: ORIGINAL_QUOTE_MOCK.id,
        logs: undefined,
        provider: 'relay',
      });
    });

    it('throws with the Lighter error and does not poll status when the transfer fails', async () => {
      mockTransferResult({ success: false, error: 'nonce too low' });

      await expect(submitServerQuotes(buildLighterRequest())).rejects.toThrow(
        'nonce too low',
      );
      expect(getServerStatusMock).not.toHaveBeenCalled();
    });

    it('throws a generic error when a failed transfer has no message', async () => {
      mockTransferResult({ success: false });

      await expect(submitServerQuotes(buildLighterRequest())).rejects.toThrow(
        'Lighter transfer failed',
      );
    });

    it('sends each transfer step in order', async () => {
      const lighterRequest = buildLighterRequest();
      const secondMemo = `0x${'cd'.repeat(32)}` as const;
      lighterRequest.quotes[0].original.steps = [
        LIGHTER_STEP_MOCK,
        { ...LIGHTER_STEP_MOCK, memo: secondMemo },
      ];

      await submitServerQuotes(lighterRequest);

      expect(lighterSubmitTransferMock).toHaveBeenCalledTimes(2);
      expect(lighterSubmitTransferMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ memo: secondMemo }),
      );
    });

    it('does not submit on-chain transactions for a Lighter-only quote', async () => {
      await submitServerQuotes(buildLighterRequest());

      expect(addTxMock).not.toHaveBeenCalled();
      expect(addTxBatchMock).not.toHaveBeenCalled();
      expect(submitServerIntentMock).not.toHaveBeenCalled();
      expect(getServerStatusMock).toHaveBeenCalled();
    });
  });

  describe('validateSourceBalance', () => {
    beforeEach(() => {
      // Needed by the cases that get past the balance check and go on to
      // submit.
      vi.mocked(collectTransactionIds).mockImplementation(
        (_chainId, _from, _messenger, onTransactionId) => {
          onTransactionId('submitted-tx-id');
          return { end: vi.fn() };
        },
      );
      vi.mocked(getTransaction).mockReturnValue({
        hash: '0xsubmitted' as Hex,
      } as TransactionMeta);
      vi.mocked(waitForTransactionConfirmed).mockResolvedValue(undefined);
    });

    it('throws when source balance is insufficient', async () => {
      vi.mocked(getLiveTokenBalanceOrUndefined).mockResolvedValue('0');

      const quote = cloneDeep(QUOTE_MOCK);
      quote.original.gasless = false;
      const req: PayStrategyExecuteRequest<ServerQuote> = {
        accountSupports7702: true,
        isSmartTransaction: (): boolean => false,
        messenger,
        quotes: [quote],
        transaction: cloneDeep(TRANSACTION_META_MOCK),
      };

      await expect(submitServerQuotes(req)).rejects.toThrow(
        'Insufficient source token balance',
      );
    });

    it('submits anyway when the live balance is unavailable', async () => {
      // An unreadable balance is unknown, not insufficient, so submission
      // proceeds and the server and the chain reject if truly underfunded.
      vi.mocked(getLiveTokenBalanceOrUndefined).mockResolvedValue(undefined);

      const quote = cloneDeep(QUOTE_MOCK);
      quote.original.gasless = false;
      const req: PayStrategyExecuteRequest<ServerQuote> = {
        accountSupports7702: true,
        isSmartTransaction: (): boolean => false,
        messenger,
        quotes: [quote],
        transaction: cloneDeep(TRANSACTION_META_MOCK),
      };

      await submitServerQuotes(req);

      expect(addTxMock).toHaveBeenCalled();
    });
  });

  describe('buildTransactionParams', () => {
    const buildRequest = (
      overrides: Partial<TransactionPayQuote<ServerQuote>> = {},
    ): PayStrategyExecuteRequest<ServerQuote> => {
      const quote = { ...cloneDeep(QUOTE_MOCK), ...overrides };
      quote.original.gasless = false;
      return {
        accountSupports7702: true,
        isSmartTransaction: (): boolean => false,
        messenger,
        quotes: [quote],
        transaction: cloneDeep(TRANSACTION_META_MOCK),
      };
    };

    beforeEach(() => {
      vi.mocked(collectTransactionIds).mockImplementation(
        (_chainId, _from, _messenger, onTransactionId) => {
          onTransactionId('submitted-tx-id');
          return { end: vi.fn() };
        },
      );
      vi.mocked(getTransaction).mockReturnValue({
        hash: '0xsubmitted' as Hex,
      } as TransactionMeta);
      vi.mocked(waitForTransactionConfirmed).mockResolvedValue(undefined);
      addTxMock.mockResolvedValue({
        result: Promise.resolve('0xsubmitted' as Hex),
      });
      getControllerStateMock.mockReturnValue({
        transactionData: {},
        transactions: [],
      });
    });

    it('skips prepend when paymentOverride returns empty calls', async () => {
      getPaymentOverrideDataMock.mockResolvedValue({
        calls: [],
        recipient: undefined,
        authorizationList: undefined,
      });

      await submitServerQuotes(
        buildRequest({
          request: {
            ...QUOTE_MOCK.request,
            paymentOverride: PaymentOverride.MoneyAccount,
          },
        }),
      );

      // No calls prepended — relay step submitted directly via TransactionController
      expect(addTxMock).toHaveBeenCalled();
    });

    it('prepends payment override calls before relay steps', async () => {
      const overrideCall = {
        data: '0xoverridedata' as Hex,
        to: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' as Hex,
        value: '0x0' as Hex,
      };

      getPaymentOverrideDataMock.mockResolvedValue({
        calls: [overrideCall],
        recipient: undefined,
        authorizationList: undefined,
      });

      await submitServerQuotes(
        buildRequest({
          request: {
            ...QUOTE_MOCK.request,
            paymentOverride: PaymentOverride.MoneyAccount,
          },
        }),
      );

      expect(addTxBatchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          transactions: expect.arrayContaining([
            expect.objectContaining({
              params: expect.objectContaining({ to: overrideCall.to }),
            }),
          ]),
        }),
      );
    });

    it('prepends original tx before relay steps in post-quote flow (no account override)', async () => {
      const transaction = cloneDeep(TRANSACTION_META_MOCK);

      await submitServerQuotes(
        buildRequest({
          request: {
            ...QUOTE_MOCK.request,
            from: ORIGINAL_FROM_MOCK,
            isPostQuote: true,
          },
          original: {
            ...ORIGINAL_QUOTE_MOCK,
            gasless: false,
          },
        }),
      );

      expect(addTxBatchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          transactions: expect.arrayContaining([
            expect.objectContaining({
              params: expect.objectContaining({
                to: transaction.txParams.to,
                maxFeePerGas: expect.any(String),
                maxPriorityFeePerGas: expect.any(String),
              }),
            }),
          ]),
        }),
      );
    });

    it('does not prepend payment override calls for non-atomic flows', async () => {
      await submitServerQuotes(
        buildRequest({
          request: {
            ...QUOTE_MOCK.request,
            atomic: false,
            paymentOverride: PaymentOverride.MoneyAccount,
          },
        }),
      );

      expect(getPaymentOverrideDataMock).not.toHaveBeenCalled();
      expect(addTxMock).toHaveBeenCalled();
    });

    it('prepends the original tx for non-atomic Money Account post-quote flows', async () => {
      await submitServerQuotes(
        buildRequest({
          request: {
            ...QUOTE_MOCK.request,
            atomic: false,
            from: ORIGINAL_FROM_MOCK,
            isPostQuote: true,
            paymentOverride: PaymentOverride.MoneyAccount,
          },
        }),
      );

      expect(getPaymentOverrideDataMock).not.toHaveBeenCalled();
      expect(addTxBatchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          transactions: [
            expect.objectContaining({
              params: expect.objectContaining({
                to: TRANSACTION_META_MOCK.txParams.to,
              }),
            }),
            expect.objectContaining({
              params: expect.objectContaining({
                to: '0x4444444444444444444444444444444444444444',
              }),
            }),
          ],
        }),
      );
    });

    it('assigns the leading gas limit to the prepended original tx', async () => {
      await submitServerQuotes(
        buildRequest({
          original: {
            ...ORIGINAL_QUOTE_MOCK,
            client: {
              ...ORIGINAL_QUOTE_MOCK.client,
              gasLimits: [100000, 50000],
            },
            gasless: false,
          },
          request: {
            ...QUOTE_MOCK.request,
            from: ORIGINAL_FROM_MOCK,
            isPostQuote: true,
          },
        }),
      );

      expect(addTxBatchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          transactions: [
            expect.objectContaining({
              params: expect.objectContaining({ gas: '0x186a0' }),
            }),
            expect.objectContaining({
              params: expect.objectContaining({ gas: '0xc350' }),
            }),
          ],
        }),
      );
    });

    it('prepends original tx with undefined fee caps when client has no fee estimates', async () => {
      const transaction = cloneDeep(TRANSACTION_META_MOCK);

      await submitServerQuotes(
        buildRequest({
          request: {
            ...QUOTE_MOCK.request,
            from: ORIGINAL_FROM_MOCK,
            isPostQuote: true,
          },
          original: {
            ...ORIGINAL_QUOTE_MOCK,
            client: {
              ...ORIGINAL_QUOTE_MOCK.client,
              maxFeePerGas: undefined,
              maxPriorityFeePerGas: undefined,
            },
            gasless: false,
          },
        }),
      );

      expect(addTxBatchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          transactions: expect.arrayContaining([
            expect.objectContaining({
              params: expect.objectContaining({
                to: transaction.txParams.to,
                maxFeePerGas: undefined,
                maxPriorityFeePerGas: undefined,
              }),
            }),
          ]),
        }),
      );
    });

    it('prepends delegation tx before relay steps in post-quote flow with account override', async () => {
      await submitServerQuotes(
        buildRequest({
          request: {
            ...QUOTE_MOCK.request,
            from: QUOTE_FROM_MOCK,
            isPostQuote: true,
          },
          original: {
            ...ORIGINAL_QUOTE_MOCK,
            gasless: false,
          },
        }),
      );

      expect(getDelegationTransactionMock).toHaveBeenCalled();
      expect(addTxBatchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          transactions: expect.arrayContaining([
            expect.objectContaining({
              params: expect.objectContaining({
                to: DELEGATION_MOCK.to,
                maxFeePerGas: expect.any(String),
                maxPriorityFeePerGas: expect.any(String),
              }),
            }),
          ]),
        }),
      );
    });

    it('resolves effective type through batch transaction to nested perps type', async () => {
      const batchTransaction: TransactionMeta = {
        ...TRANSACTION_META_MOCK,
        type: 'batch' as never,
        nestedTransactions: [
          {
            type: 'relayPerpsDeposit' as never,
            to: '0x1111111111111111111111111111111111111111',
            data: '0x',
          },
        ],
      };

      const req: PayStrategyExecuteRequest<ServerQuote> = {
        accountSupports7702: true,
        isSmartTransaction: (): boolean => false,
        messenger,
        quotes: [
          {
            ...cloneDeep(QUOTE_MOCK),
            original: { ...ORIGINAL_QUOTE_MOCK, gasless: false },
          },
        ],
        transaction: batchTransaction,
      };

      await submitServerQuotes(req);

      expect(addTxMock).toHaveBeenCalled();
    });
  });

  describe('resume', () => {
    const getTransactionMock = vi.mocked(getTransaction);

    it('persists the server request for a single quote', async () => {
      await submitServerQuotes(request);

      expect(currentTransaction.metamaskPay).toStrictEqual(
        expect.objectContaining({
          provider: ORIGINAL_QUOTE_MOCK.provider,
          requestId: ORIGINAL_QUOTE_MOCK.id,
        }),
      );
    });

    it('persists the server request before submitting', async () => {
      submitServerIntentMock.mockImplementation(async () => {
        expect(currentTransaction.metamaskPay?.requestId).toBe(
          ORIGINAL_QUOTE_MOCK.id,
        );
        return { success: true };
      });

      await submitServerQuotes(request);

      expect(submitServerIntentMock).toHaveBeenCalled();
    });

    it('persists the ID returned by submit', async () => {
      submitServerIntentMock.mockResolvedValue({
        id: 'submitted-id-mock',
        success: true,
      });

      await submitServerQuotes(request);

      expect(currentTransaction.metamaskPay).toStrictEqual(
        expect.objectContaining({
          provider: ORIGINAL_QUOTE_MOCK.provider,
          requestId: 'submitted-id-mock',
        }),
      );
    });

    it('does not persist the ID returned by submit for multiple quotes', async () => {
      request.quotes = [cloneDeep(QUOTE_MOCK), cloneDeep(QUOTE_MOCK)];

      submitServerIntentMock.mockResolvedValue({
        id: 'submitted-id-mock',
        success: true,
      });

      await submitServerQuotes(request);

      expect(currentTransaction.metamaskPay?.requestId).toBeUndefined();
    });

    it('does not persist the server request for multiple quotes', async () => {
      request.quotes = [cloneDeep(QUOTE_MOCK), cloneDeep(QUOTE_MOCK)];

      await submitServerQuotes(request);

      expect(currentTransaction.metamaskPay?.provider).toBeUndefined();
      expect(currentTransaction.metamaskPay?.requestId).toBeUndefined();
    });

    it('does not persist a second leg when the quote embedded the calls', async () => {
      await submitServerQuotes(request);

      expect(currentTransaction.metamaskPay?.requiresSecondLeg).toBeUndefined();
    });

    it('persists the payment override', async () => {
      const controllerStateMock: MockedFunction<
        TransactionPayControllerGetStateAction['handler']
      > = getControllerStateMock;
      const paymentOverrideDataMock: MockedFunction<
        TransactionPayControllerGetPaymentOverrideDataAction['handler']
      > = getPaymentOverrideDataMock;

      controllerStateMock.mockReturnValue({ transactionData: {} });
      paymentOverrideDataMock.mockResolvedValue({ calls: [] });

      request.quotes[0].request.paymentOverride = PaymentOverride.MoneyAccount;

      await submitServerQuotes(request);

      expect(currentTransaction.metamaskPay?.paymentOverride).toBe(
        PaymentOverride.MoneyAccount,
      );
    });

    it('does not persist a payment override when there is none', async () => {
      await submitServerQuotes(request);

      expect(currentTransaction.metamaskPay).not.toHaveProperty(
        'paymentOverride',
      );
    });

    it('measures elapsed time from the parent submitted time', async () => {
      const dateNowMock = vi.spyOn(Date, 'now').mockReturnValue(5000);

      getTransactionMock.mockReturnValue({
        ...TRANSACTION_META_MOCK,
        submittedTime: 1000,
      });

      await submitServerQuotes(request);

      expect(getServerStatusMock).toHaveBeenCalledWith(
        messenger,
        expect.objectContaining({ elapsedMs: 4000 }),
      );

      dateNowMock.mockRestore();
    });
  });
});

describe('getServerSubmitParams', () => {
  const { messenger } = getMessengerMock();

  it('returns the params for the quote transaction steps', async () => {
    const params = await getServerSubmitParams(
      QUOTE_MOCK,
      messenger,
      TRANSACTION_META_MOCK,
    );

    expect(params).toStrictEqual([
      {
        data: '0xstepdata',
        from: QUOTE_FROM_MOCK,
        gas: '0x61a8',
        maxFeePerGas: '0x3b9aca00',
        maxPriorityFeePerGas: '0x1dcd6500',
        to: '0x4444444444444444444444444444444444444444',
        value: '0x10',
      },
    ]);
  });
});
