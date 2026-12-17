import type {
  PublishHookResult,
  TransactionMeta,
} from '@metamask/transaction-controller';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getMessengerMock } from '../../tests/messenger-mock.js';
import { PaymentOverride, TransactionPayStrategy } from '../index.js';
import type {
  TransactionData,
  TransactionPayControllerState,
  TransactionPayQuote,
} from '../types.js';
import { getStrategyByName } from '../utils/strategy.js';
import { TransactionPayPublishHook } from './TransactionPayPublishHook.js';

vi.mock(import('../utils/strategy.js'));

const TRANSACTION_META_MOCK = {
  id: '123-456',
  txParams: {
    from: '0xabc',
  },
} as TransactionMeta;

const QUOTE_MOCK = {
  request: { sourceAssetId: 'eip155:1/slip44:60' },
  strategy: TransactionPayStrategy.Across,
} as unknown as TransactionPayQuote<unknown>;

describe('TransactionPayPublishHook', () => {
  const isSmartTransactionMock = vi.fn();
  const executeMock = vi.fn();
  const getStrategyByNameMock = vi.mocked(getStrategyByName);

  const {
    messenger,
    getControllerStateMock,
    getKeyringControllerStateMock,
    getTransactionControllerStateMock,
    updateTransactionMock,
  } = getMessengerMock();

  let hook: TransactionPayPublishHook;

  /**
   * Run the publish hook.
   *
   * @returns  The result of the publish hook.
   */
  function runHook(): Promise<PublishHookResult> {
    return hook.getHook()(TRANSACTION_META_MOCK, '0x1234');
  }

  /**
   * Mock controller state for the default transaction.
   *
   * @param data - Partial transaction pay data.
   */
  function mockTransactionData(
    data: Partial<Record<keyof TransactionData, unknown>>,
  ): void {
    getControllerStateMock.mockReturnValue({
      transactionData: {
        [TRANSACTION_META_MOCK.id]: data,
      },
    });
  }

  beforeEach(() => {
    vi.resetAllMocks();

    getKeyringControllerStateMock.mockReturnValue({
      isUnlocked: true,
      keyrings: [
        {
          type: 'HD Key Tree',
          accounts: ['0xabc'],
          metadata: { id: 'hd-keyring', name: 'HD Key Tree' },
        },
      ],
    });

    hook = new TransactionPayPublishHook({
      isSmartTransaction: isSmartTransactionMock,
      messenger,
    });

    getStrategyByNameMock.mockReturnValue({
      execute: executeMock,
      getQuotes: vi.fn(),
    });

    isSmartTransactionMock.mockReturnValue(false);

    getControllerStateMock.mockReturnValue({
      transactionData: {
        [TRANSACTION_META_MOCK.id]: {
          quotes: [QUOTE_MOCK, QUOTE_MOCK],
        },
      },
    });

    getTransactionControllerStateMock.mockReturnValue({
      transactions: [TRANSACTION_META_MOCK],
    });
  });

  it('executes strategy with quotes', async () => {
    await runHook();

    expect(executeMock).toHaveBeenCalledWith(
      expect.objectContaining({
        accountSupports7702: true,
        quotes: [QUOTE_MOCK, QUOTE_MOCK],
      }),
    );
  });

  it('selects strategy from quote', async () => {
    await runHook();

    expect(getStrategyByNameMock).toHaveBeenCalledWith(QUOTE_MOCK.strategy);
  });

  it('does nothing if no quotes in state', async () => {
    getControllerStateMock.mockReturnValue({
      transactionData: {},
    });

    await runHook();

    expect(executeMock).not.toHaveBeenCalled();
  });

  it('does nothing if transaction data has no pay config and no quotes', async () => {
    getControllerStateMock.mockReturnValue({
      transactionData: {
        [TRANSACTION_META_MOCK.id]: {
          isLoading: false,
          tokens: [],
        },
      },
    });

    const result = await runHook();

    expect(result).toStrictEqual({ transactionHash: undefined });
    expect(executeMock).not.toHaveBeenCalled();
    expect(updateTransactionMock).not.toHaveBeenCalled();
  });

  it('does nothing if isPostQuote is true with no payment token or source amounts', async () => {
    mockTransactionData({
      isLoading: false,
      isPostQuote: true,
      tokens: [],
    });

    const result = await runHook();

    expect(result).toStrictEqual({ transactionHash: undefined });
    expect(executeMock).not.toHaveBeenCalled();
    expect(updateTransactionMock).not.toHaveBeenCalled();
  });

  it('throws if payment token is selected without quotes or a no-op quote', async () => {
    mockTransactionData({
      isLoading: false,
      paymentToken: { assetId: 'eip155:1/erc20:0x123' },
      tokens: [],
    });

    await expect(runHook()).rejects.toThrow('MetaMask Pay: Missing quote');
    expect(executeMock).not.toHaveBeenCalled();
    expect(updateTransactionMock).not.toHaveBeenCalled();
  });

  it('throws if sourceAmounts is non-empty without executable quotes', async () => {
    mockTransactionData({
      isLoading: false,
      paymentToken: { assetId: 'eip155:137/erc20:0x456' },
      quotes: [
        {
          request: { sourceAssetId: 'eip155:137/erc20:0x456' },
          strategy: TransactionPayStrategy.None,
        },
      ],
      sourceAmounts: [{ sourceAmountRaw: '100', targetTokenAddress: '0x456' }],
      tokens: [],
    });

    await expect(runHook()).rejects.toThrow('MetaMask Pay: Missing quote');
    expect(executeMock).not.toHaveBeenCalled();
    expect(updateTransactionMock).not.toHaveBeenCalled();
  });

  it('throws if isQuoteRequired is true without executable quotes', async () => {
    mockTransactionData({
      isLoading: false,
      isQuoteRequired: true,
      paymentToken: { assetId: 'eip155:1/erc20:0x123' },
      quotes: [
        {
          request: { sourceAssetId: 'eip155:1/erc20:0x123' },
          strategy: TransactionPayStrategy.None,
        },
      ],
      tokens: [],
    });

    await expect(runHook()).rejects.toThrow('MetaMask Pay: Missing quote');
    expect(executeMock).not.toHaveBeenCalled();
    expect(updateTransactionMock).not.toHaveBeenCalled();
  });

  it('throws if paymentOverride is set without executable quotes', async () => {
    mockTransactionData({
      isLoading: false,
      paymentOverride: PaymentOverride.MoneyAccount,
      quotes: [],
      tokens: [],
    });

    await expect(runHook()).rejects.toThrow('MetaMask Pay: Missing quote');
    expect(executeMock).not.toHaveBeenCalled();
    expect(updateTransactionMock).not.toHaveBeenCalled();
  });

  it('throws if isHyperliquidSource is true without executable quotes', async () => {
    mockTransactionData({
      isHyperliquidSource: true,
      isLoading: false,
      quotes: [],
      tokens: [],
    });

    await expect(runHook()).rejects.toThrow('MetaMask Pay: Missing quote');
    expect(executeMock).not.toHaveBeenCalled();
    expect(updateTransactionMock).not.toHaveBeenCalled();
  });

  it('throws if isPolymarketDepositWallet is true without executable quotes', async () => {
    mockTransactionData({
      isLoading: false,
      isPolymarketDepositWallet: true,
      quotes: [],
      tokens: [],
    });

    await expect(runHook()).rejects.toThrow('MetaMask Pay: Missing quote');
    expect(executeMock).not.toHaveBeenCalled();
    expect(updateTransactionMock).not.toHaveBeenCalled();
  });

  it('throws if no-op quote sourceAssetId does not match paymentToken', async () => {
    mockTransactionData({
      isLoading: false,
      paymentToken: { assetId: 'eip155:137/erc20:0x456' },
      quotes: [
        {
          request: { sourceAssetId: 'eip155:143/erc20:0x123' },
          strategy: TransactionPayStrategy.None,
        },
      ],
      tokens: [],
    });

    await expect(runHook()).rejects.toThrow('MetaMask Pay: Missing quote');
    expect(executeMock).not.toHaveBeenCalled();
    expect(updateTransactionMock).not.toHaveBeenCalled();
  });

  it('does nothing if only a matching no-op quote is present', async () => {
    mockTransactionData({
      isLoading: false,
      paymentToken: { assetId: 'eip155:1/erc20:0x123' },
      quotes: [
        {
          request: { sourceAssetId: 'eip155:1/erc20:0x123' },
          strategy: TransactionPayStrategy.None,
        },
      ],
      tokens: [],
    });

    const result = await runHook();

    expect(result).toStrictEqual({ transactionHash: undefined });
    expect(executeMock).not.toHaveBeenCalled();
    expect(updateTransactionMock).not.toHaveBeenCalled();
  });

  it('throws if fiat payment is selected but no quotes are in state', async () => {
    getControllerStateMock.mockReturnValue({
      transactionData: {
        [TRANSACTION_META_MOCK.id]: {
          fiatPayment: {
            selectedPaymentMethodId: 'debit-card',
          },
          isLoading: false,
          tokens: [],
        },
      },
    });

    await expect(runHook()).rejects.toThrow(
      'MetaMask Pay: Fiat: Missing quote',
    );
    expect(executeMock).not.toHaveBeenCalled();
    expect(updateTransactionMock).not.toHaveBeenCalled();
  });

  it('sets submittedTime on the transaction before executing strategy', async () => {
    await runHook();

    expect(updateTransactionMock).toHaveBeenCalledWith(
      expect.objectContaining({
        id: TRANSACTION_META_MOCK.id,
        submittedTime: expect.any(Number),
      }),
      'Set submittedTime at pay publish hook start',
    );
  });

  it('sets submittedTime before strategy.execute is called', async () => {
    const callOrder: string[] = [];

    updateTransactionMock.mockImplementation(() => {
      callOrder.push('updateTransaction');
    });

    executeMock.mockImplementation(() => {
      callOrder.push('execute');
      return { transactionHash: '0x123' };
    });

    await runHook();

    expect(callOrder).toStrictEqual(['updateTransaction', 'execute']);
  });

  it('does not set submittedTime if no quotes', async () => {
    getControllerStateMock.mockReturnValue({
      transactionData: {},
    });

    await runHook();

    expect(updateTransactionMock).not.toHaveBeenCalled();
  });

  it('defaults to accountSupports7702 false when keyring not found', async () => {
    getKeyringControllerStateMock.mockReturnValue({
      isUnlocked: true,
      keyrings: [],
    });

    await runHook();

    expect(executeMock).toHaveBeenCalledWith(
      expect.objectContaining({
        accountSupports7702: false,
      }),
    );
  });

  it('sets accountSupports7702 false for hardware wallet keyring', async () => {
    getKeyringControllerStateMock.mockReturnValue({
      isUnlocked: true,
      keyrings: [
        {
          type: 'Ledger Hardware',
          accounts: ['0xabc'],
          metadata: { id: 'ledger', name: 'Ledger' },
        },
      ],
    });

    await runHook();

    expect(executeMock).toHaveBeenCalledWith(
      expect.objectContaining({
        accountSupports7702: false,
      }),
    );
  });

  it('sets accountSupports7702 true for money keyring', async () => {
    getKeyringControllerStateMock.mockReturnValue({
      isUnlocked: true,
      keyrings: [
        {
          type: 'Money Keyring',
          accounts: ['0xabc'],
          metadata: { id: 'money-keyring', name: 'Money Keyring' },
        },
      ],
    });

    await runHook();

    expect(executeMock).toHaveBeenCalledWith(
      expect.objectContaining({
        accountSupports7702: true,
      }),
    );
  });

  it('throws errors from submit prefixed with MetaMask Pay', async () => {
    const error = new Error('Test error');
    executeMock.mockRejectedValue(error);

    const thrown = await runHook().catch((caught) => caught);

    expect(thrown).toBe(error);
    expect(thrown.message).toBe('MetaMask Pay: Test error');
  });

  it('cascades MetaMask Pay prefix on top of strategy-level prefixes', async () => {
    executeMock.mockRejectedValue(new Error('Relay: Execute: backend boom'));

    await expect(runHook()).rejects.toThrow(
      'MetaMask Pay: Relay: Execute: backend boom',
    );
  });

  it('wraps non-Error throws with the MetaMask Pay prefix', async () => {
    executeMock.mockRejectedValue('boom');

    await expect(runHook()).rejects.toThrow('MetaMask Pay: boom');
  });
});
