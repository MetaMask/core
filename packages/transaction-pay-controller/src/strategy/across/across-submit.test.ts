import type { Hex } from '@metamask/byte-utils';
import { successfulFetch, toHex } from '@metamask/controller-utils';
import {
  TransactionStatus,
  TransactionType,
} from '@metamask/transaction-controller';
import type {
  TransactionControllerState,
  TransactionMeta,
} from '@metamask/transaction-controller';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getDefaultRemoteFeatureFlagControllerState } from '../../../../remote-feature-flag-controller/src/remote-feature-flag-controller.js';
import { getMessengerMock } from '../../../tests/messenger-mock.js';
import { TransactionPayStrategy } from '../../constants.js';
import type { TransactionPayQuote } from '../../types.js';
import { submitAcrossQuotes } from './across-submit.js';
import * as acrossTransactions from './transactions.js';
import type { AcrossQuote } from './types.js';

vi.mock(import('@metamask/controller-utils'), async (importOriginal) => ({
  ...(await importOriginal()),
  successfulFetch: vi.fn(),
}));

const FROM_MOCK = '0x1234567890123456789012345678901234567891' as Hex;

const TRANSACTION_META_MOCK = {
  id: 'tx-1',
  type: TransactionType.perpsDeposit,
  txParams: {
    from: FROM_MOCK,
  },
} as TransactionMeta;

const SOURCE_CHAIN_ID_MOCK = '0x1' as Hex;
const SOURCE_TOKEN_ADDRESS_MOCK = '0xabc' as Hex;

const QUOTE_MOCK: TransactionPayQuote<AcrossQuote> = {
  dust: { usd: '0', fiat: '0' },
  estimatedDuration: 0,
  fees: {
    metaMask: { usd: '0', fiat: '0' },
    provider: { usd: '0', fiat: '0' },
    sourceNetwork: {
      estimate: { usd: '0', fiat: '0', human: '0', raw: '0' },
      max: { usd: '0', fiat: '0', human: '0', raw: '0' },
    },
    targetNetwork: { usd: '0', fiat: '0' },
  },
  original: {
    metamask: {
      gasLimits: [
        { estimate: 21000, max: 21000 },
        { estimate: 22000, max: 22000 },
      ],
      is7702: false,
    },
    quote: {
      approvalTxns: [
        {
          chainId: 1,
          to: '0xapprove',
          data: '0xdeadbeef',
        },
      ],
      inputToken: {
        address: '0xabc',
        chainId: 1,
        decimals: 18,
      },
      outputToken: {
        address: '0xdef',
        chainId: 2,
        decimals: 6,
      },
      swapTx: {
        chainId: 1,
        to: '0xswap',
        data: '0xfeed',
        maxFeePerGas: '0x100',
        maxPriorityFeePerGas: '0x10',
      },
    },
    request: {
      actions: [],
      amount: '100',
      tradeType: 'exactOutput',
    },
  },
  request: {
    from: FROM_MOCK,
    sourceAccountId: `eip155:1:${FROM_MOCK}`,
    sourceAssetId: 'eip155:1/erc20:0xabc',
    sourceBalanceRaw: '100',
    sourceTokenAmount: '100',
    targetAmountMinimum: '100',
    targetChainId: '0x2',
    targetTokenAddress: '0xdef',
  },
  sourceAmount: { usd: '0', fiat: '0', human: '0', raw: '0' },
  targetAmount: { usd: '0', fiat: '0' },
  strategy: TransactionPayStrategy.Across,
};

describe('Across Submit', () => {
  const successfulFetchMock = vi.mocked(successfulFetch);

  const {
    addTransactionBatchMock,
    addTransactionMock,
    estimateGasBatchMock,
    estimateGasMock,
    findNetworkClientIdByChainIdMock,
    getKeyringControllerStateMock,
    getRemoteFeatureFlagControllerStateMock,
    getTransactionControllerStateMock,
    messenger,
    publish,
    updateTransactionMock,
  } = getMessengerMock();

  beforeEach(() => {
    vi.resetAllMocks();

    getRemoteFeatureFlagControllerStateMock.mockReturnValue({
      ...getDefaultRemoteFeatureFlagControllerState(),
      remoteFeatureFlags: {
        confirmations_pay: {
          gasBuffer: {
            default: 1.0,
          },
        },
      },
    });
    getKeyringControllerStateMock.mockReturnValue({
      isUnlocked: true,
      keyrings: [
        {
          type: 'HD Key Tree',
          accounts: [FROM_MOCK],
          metadata: { id: 'hd-keyring', name: 'HD Key Tree' },
        },
      ],
    });

    estimateGasMock.mockResolvedValue({
      gas: '0x5208',
      simulationFails: undefined,
    });
    findNetworkClientIdByChainIdMock.mockReturnValue('networkClientId');
    getTransactionControllerStateMock.mockReturnValue({
      transactions: [TRANSACTION_META_MOCK],
    });
    addTransactionMock.mockResolvedValue({
      result: Promise.resolve('0xhash'),
      transactionMeta: TRANSACTION_META_MOCK,
    });
    successfulFetchMock.mockResolvedValue({
      json: async () => ({ status: 'success' }),
    } as Response);
  });

  describe('submitAcrossQuotes', () => {
    const setupConfirmedSubmission = (): void => {
      const confirmedTransaction = {
        id: 'new-tx',
        chainId: '0x1',
        networkClientId: 'mainnet',
        time: Date.now(),
        status: TransactionStatus.confirmed,
        hash: '0xconfirmed',
        txParams: {
          from: FROM_MOCK,
        },
      } as unknown as TransactionMeta;

      getTransactionControllerStateMock.mockReturnValue({
        transactions: [TRANSACTION_META_MOCK, confirmedTransaction],
      });

      addTransactionMock.mockImplementation(async () => {
        publish('TransactionController:unapprovedTransactionAdded', {
          id: confirmedTransaction.id,
          chainId: confirmedTransaction.chainId,
          txParams: confirmedTransaction.txParams,
        });

        return {
          result: Promise.resolve('0xhash'),
          transactionMeta: TRANSACTION_META_MOCK,
        };
      });
    };

    const buildDepositQuote = (): TransactionPayQuote<AcrossQuote> => ({
      ...QUOTE_MOCK,
      original: {
        ...QUOTE_MOCK.original,
        quote: {
          ...QUOTE_MOCK.original.quote,
          approvalTxns: [],
          id: 'deposit-id',
        },
      },
    });

    it('submits a batch when approvals exist', async () => {
      await submitAcrossQuotes({
        accountSupports7702: true,
        messenger,
        quotes: [QUOTE_MOCK],
        transaction: TRANSACTION_META_MOCK,
        isSmartTransaction: vi.fn(),
      });

      expect(addTransactionBatchMock).toHaveBeenCalledTimes(1);
      expect(addTransactionBatchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          transactions: [
            expect.objectContaining({
              type: TransactionType.tokenMethodApprove,
            }),
            expect.objectContaining({
              type: TransactionType.perpsAcrossDeposit,
            }),
          ],
        }),
      );
    });

    it('passes gas fee token to batch submission when source gas fee token is used', async () => {
      await submitAcrossQuotes({
        messenger,
        quotes: [
          {
            ...QUOTE_MOCK,
            fees: {
              ...QUOTE_MOCK.fees,
              isSourceGasFeeToken: true,
            },
          },
        ],
        transaction: TRANSACTION_META_MOCK,
        isSmartTransaction: vi.fn(),
      });

      expect(addTransactionBatchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          excludeNativeTokenForFee: true,
          gasFeeToken: SOURCE_TOKEN_ADDRESS_MOCK,
        }),
      );
    });

    it('submits a 7702 batch when the quote contains a combined batch gas limit', async () => {
      const batchGasQuote = {
        ...QUOTE_MOCK,
        original: {
          ...QUOTE_MOCK.original,
          metamask: {
            gasLimits: [
              {
                estimate: 43000,
                max: 64000,
              },
            ],
            is7702: true,
          },
        },
      } as unknown as TransactionPayQuote<AcrossQuote>;

      await submitAcrossQuotes({
        accountSupports7702: true,
        messenger,
        quotes: [batchGasQuote],
        transaction: TRANSACTION_META_MOCK,
        isSmartTransaction: vi.fn(),
      });

      expect(addTransactionBatchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          disable7702: false,
          disableHook: true,
          disableSequential: true,
          gasLimit7702: toHex(64000),
          transactions: [
            expect.objectContaining({
              params: expect.not.objectContaining({
                gas: expect.anything(),
              }),
              type: TransactionType.tokenMethodApprove,
            }),
            expect.objectContaining({
              params: expect.not.objectContaining({
                gas: expect.anything(),
              }),
              type: TransactionType.perpsAcrossDeposit,
            }),
          ],
        }),
      );
    });

    it('estimates 7702 batch gas when a post-quote original transaction was not priced in the quote', async () => {
      const postQuote = {
        ...QUOTE_MOCK,
        original: {
          ...QUOTE_MOCK.original,
          metamask: {
            gasLimits: [{ estimate: 43000, max: 64000 }],
            is7702: true,
          },
        },
        request: {
          ...QUOTE_MOCK.request,
          isPostQuote: true,
        },
      } as TransactionPayQuote<AcrossQuote>;

      getKeyringControllerStateMock.mockReturnValue({
        isUnlocked: true,
        keyrings: [
          {
            type: 'HD Key Tree',
            accounts: [FROM_MOCK],
            metadata: { id: 'hd-keyring', name: 'HD Key Tree' },
          },
        ],
      });
      estimateGasBatchMock.mockResolvedValue({
        gasLimits: [123456],
        mode: 'eip7702',
        totalGasLimit: 123456,
      });

      await submitAcrossQuotes({
        accountSupports7702: true,
        messenger,
        quotes: [postQuote],
        transaction: {
          ...TRANSACTION_META_MOCK,
          type: TransactionType.batch,
          nestedTransactions: [{ type: TransactionType.predictWithdraw }],
          txParams: {
            from: FROM_MOCK,
            to: '0x000000000000000000000000000000000000dEaD',
            data: '0x12345678',
          },
        },
        isSmartTransaction: vi.fn(),
      });

      expect(estimateGasBatchMock).toHaveBeenCalledWith({
        chainId: SOURCE_CHAIN_ID_MOCK,
        from: FROM_MOCK,
        transactions: [
          expect.objectContaining({
            data: '0x12345678',
            gas: undefined,
            to: '0x000000000000000000000000000000000000dEaD',
          }),
          expect.objectContaining({
            data: QUOTE_MOCK.original.quote.approvalTxns[0].data,
            gas: undefined,
            to: QUOTE_MOCK.original.quote.approvalTxns[0].to,
          }),
          expect.objectContaining({
            data: QUOTE_MOCK.original.quote.swapTx.data,
            gas: undefined,
            to: QUOTE_MOCK.original.quote.swapTx.to,
          }),
        ],
      });
      expect(addTransactionBatchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          disable7702: false,
          disableHook: true,
          disableSequential: true,
          gasLimit7702: toHex(123456),
          transactions: [
            expect.objectContaining({
              params: expect.objectContaining({
                data: '0x12345678',
                gas: undefined,
                to: '0x000000000000000000000000000000000000dEaD',
              }),
              type: TransactionType.predictWithdraw,
            }),
            expect.objectContaining({
              params: expect.objectContaining({
                data: QUOTE_MOCK.original.quote.approvalTxns[0].data,
                gas: undefined,
                to: QUOTE_MOCK.original.quote.approvalTxns[0].to,
              }),
              type: TransactionType.tokenMethodApprove,
            }),
            expect.objectContaining({
              params: expect.objectContaining({
                data: QUOTE_MOCK.original.quote.swapTx.data,
                gas: undefined,
                to: QUOTE_MOCK.original.quote.swapTx.to,
              }),
              type: TransactionType.predictAcrossWithdraw,
            }),
          ],
        }),
      );
    });

    it('reuses quoted 7702 batch gas when the post-quote original transaction already has gas', async () => {
      const postQuote = {
        ...QUOTE_MOCK,
        original: {
          ...QUOTE_MOCK.original,
          metamask: {
            gasLimits: [{ estimate: 43000, max: 64000 }],
            is7702: true,
          },
          quote: {
            ...QUOTE_MOCK.original.quote,
            approvalTxns: [],
          },
        },
        request: {
          ...QUOTE_MOCK.request,
          isPostQuote: true,
        },
      } as TransactionPayQuote<AcrossQuote>;

      await submitAcrossQuotes({
        accountSupports7702: true,
        messenger,
        quotes: [postQuote],
        transaction: {
          ...TRANSACTION_META_MOCK,
          type: TransactionType.swap,
          txParams: {
            from: FROM_MOCK,
            to: '0x000000000000000000000000000000000000dEaD',
            data: '0x12345678',
            gas: '0x5208',
          },
        },
        isSmartTransaction: vi.fn(),
      });

      expect(estimateGasBatchMock).not.toHaveBeenCalled();
      expect(addTransactionBatchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          disable7702: false,
          gasLimit7702: toHex(64000),
          transactions: [
            expect.objectContaining({
              params: expect.objectContaining({
                data: '0x12345678',
                gas: undefined,
                to: '0x000000000000000000000000000000000000dEaD',
              }),
              type: TransactionType.swap,
            }),
            expect.objectContaining({
              params: expect.objectContaining({
                data: QUOTE_MOCK.original.quote.swapTx.data,
                gas: undefined,
                to: QUOTE_MOCK.original.quote.swapTx.to,
              }),
              type: TransactionType.swap,
            }),
          ],
        }),
      );
    });

    it('submits 7702 batches without estimated gas when the account cannot sign authorizations', async () => {
      getKeyringControllerStateMock.mockReturnValue({
        isUnlocked: true,
        keyrings: [
          {
            type: 'Ledger Hardware',
            accounts: [FROM_MOCK],
            metadata: { id: 'ledger-keyring', name: 'Ledger Hardware' },
          },
        ],
      });

      await submitAcrossQuotes({
        accountSupports7702: true,
        messenger,
        quotes: [QUOTE_MOCK],
        transaction: {
          ...TRANSACTION_META_MOCK,
          txParams: {
            ...TRANSACTION_META_MOCK.txParams,
            authorizationList: [{ address: '0xabc' }],
          },
        },
        isSmartTransaction: vi.fn(),
      });

      expect(estimateGasBatchMock).not.toHaveBeenCalled();
      expect(addTransactionBatchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          disable7702: false,
          gasLimit7702: undefined,
        }),
      );
    });

    it('submits 7702 batches without estimated gas when estimation returns multiple gas limits', async () => {
      estimateGasBatchMock.mockResolvedValue({
        gasLimits: [123456, 234567],
        mode: 'separate',
        totalGasLimit: 358023,
      });

      await submitAcrossQuotes({
        accountSupports7702: true,
        messenger,
        quotes: [QUOTE_MOCK],
        transaction: {
          ...TRANSACTION_META_MOCK,
          txParams: {
            ...TRANSACTION_META_MOCK.txParams,
            authorizationList: [{ address: '0xabc' }],
          },
        },
        isSmartTransaction: vi.fn(),
      });

      expect(estimateGasBatchMock).toHaveBeenCalledTimes(1);
      expect(addTransactionBatchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          disable7702: false,
          gasLimit7702: undefined,
        }),
      );
    });

    it('submits 7702 batches without estimated gas when estimation returns a single separate gas limit', async () => {
      estimateGasBatchMock.mockResolvedValue({
        gasLimits: [123456],
        mode: 'separate',
        totalGasLimit: 123456,
      });

      await submitAcrossQuotes({
        accountSupports7702: true,
        messenger,
        quotes: [QUOTE_MOCK],
        transaction: {
          ...TRANSACTION_META_MOCK,
          txParams: {
            ...TRANSACTION_META_MOCK.txParams,
            authorizationList: [{ address: '0xabc' }],
          },
        },
        isSmartTransaction: vi.fn(),
      });

      expect(estimateGasBatchMock).toHaveBeenCalledTimes(1);
      expect(addTransactionBatchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          disable7702: false,
          gasLimit7702: undefined,
        }),
      );
    });

    it('detects an EIP-7702 outer result from the gas limit count if mode is missing', async () => {
      estimateGasBatchMock.mockResolvedValue({
        gasLimits: [123456],
        totalGasLimit: 123456,
      } as Awaited<ReturnType<typeof estimateGasBatchMock>>);

      await submitAcrossQuotes({
        accountSupports7702: true,
        messenger,
        quotes: [QUOTE_MOCK],
        transaction: {
          ...TRANSACTION_META_MOCK,
          txParams: {
            ...TRANSACTION_META_MOCK.txParams,
            authorizationList: [{ address: '0xabc' }],
          },
        },
        isSmartTransaction: vi.fn(),
      });

      expect(addTransactionBatchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          disable7702: false,
          gasLimit7702: expect.any(String),
        }),
      );
    });

    it('submits a single transaction when no approvals', async () => {
      const noApprovalQuote = {
        ...QUOTE_MOCK,
        original: {
          ...QUOTE_MOCK.original,
          quote: {
            ...QUOTE_MOCK.original.quote,
            approvalTxns: [],
          },
        },
      } as TransactionPayQuote<AcrossQuote>;

      await submitAcrossQuotes({
        accountSupports7702: true,
        messenger,
        quotes: [noApprovalQuote],
        transaction: TRANSACTION_META_MOCK,
        isSmartTransaction: vi.fn(),
      });

      expect(addTransactionMock).toHaveBeenCalledTimes(1);
      expect(addTransactionMock).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          type: TransactionType.perpsAcrossDeposit,
        }),
      );
    });

    it('passes gas fee token to single transaction submission when source gas fee token is used', async () => {
      const noApprovalQuote = {
        ...QUOTE_MOCK,
        fees: {
          ...QUOTE_MOCK.fees,
          isSourceGasFeeToken: true,
        },
        original: {
          ...QUOTE_MOCK.original,
          quote: {
            ...QUOTE_MOCK.original.quote,
            approvalTxns: [],
          },
        },
      } as TransactionPayQuote<AcrossQuote>;

      await submitAcrossQuotes({
        messenger,
        quotes: [noApprovalQuote],
        transaction: TRANSACTION_META_MOCK,
        isSmartTransaction: vi.fn(),
      });

      expect(addTransactionMock).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          excludeNativeTokenForFee: true,
          gasFeeToken: SOURCE_TOKEN_ADDRESS_MOCK,
        }),
      );
    });

    it('throws when the combined 7702 batch gas limit is missing', async () => {
      const missingBatchGasQuote = {
        ...QUOTE_MOCK,
        original: {
          ...QUOTE_MOCK.original,
          metamask: {
            gasLimits: [],
            is7702: true,
          },
        },
      } as TransactionPayQuote<AcrossQuote>;

      await expect(
        submitAcrossQuotes({
          accountSupports7702: true,
          messenger,
          quotes: [missingBatchGasQuote],
          transaction: TRANSACTION_META_MOCK,
          isSmartTransaction: vi.fn(),
        }),
      ).rejects.toThrow('Missing quote gas limit for Across 7702 batch');

      expect(addTransactionBatchMock).not.toHaveBeenCalled();
    });

    it('uses predict deposit type when transaction is predict deposit', async () => {
      const noApprovalQuote = {
        ...QUOTE_MOCK,
        original: {
          ...QUOTE_MOCK.original,
          quote: {
            ...QUOTE_MOCK.original.quote,
            approvalTxns: [],
          },
        },
      } as TransactionPayQuote<AcrossQuote>;

      await submitAcrossQuotes({
        accountSupports7702: true,
        messenger,
        quotes: [noApprovalQuote],
        transaction: {
          ...TRANSACTION_META_MOCK,
          type: TransactionType.predictDeposit,
        },
        isSmartTransaction: vi.fn(),
      });

      expect(addTransactionMock).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          type: TransactionType.predictAcrossDeposit,
        }),
      );
    });

    it('prepends the original transaction and uses predict withdraw type for post-quote predict withdraws', async () => {
      const postQuote = {
        ...QUOTE_MOCK,
        original: {
          ...QUOTE_MOCK.original,
          metamask: {
            gasLimits: [
              { estimate: 50000, max: 50000 },
              { estimate: 22000, max: 22000 },
            ],
            is7702: false,
          },
          quote: {
            ...QUOTE_MOCK.original.quote,
            approvalTxns: [],
          },
        },
        request: {
          ...QUOTE_MOCK.request,
          isPostQuote: true,
        },
      } as TransactionPayQuote<AcrossQuote>;

      await submitAcrossQuotes({
        messenger,
        quotes: [postQuote],
        transaction: {
          ...TRANSACTION_META_MOCK,
          type: TransactionType.batch,
          nestedTransactions: [{ type: TransactionType.predictWithdraw }],
          txParams: {
            from: FROM_MOCK,
            to: '0x000000000000000000000000000000000000dEaD',
            data: '0x12345678',
            value: '0x1',
          },
        },
        isSmartTransaction: vi.fn(),
      });

      expect(addTransactionBatchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          from: FROM_MOCK,
          transactions: [
            {
              params: expect.objectContaining({
                data: '0x12345678',
                gas: toHex(50000),
                to: '0x000000000000000000000000000000000000dEaD',
                value: '0x1',
              }),
              type: TransactionType.predictWithdraw,
            },
            {
              params: expect.objectContaining({
                data: QUOTE_MOCK.original.quote.swapTx.data,
                gas: toHex(22000),
                to: QUOTE_MOCK.original.quote.swapTx.to,
              }),
              type: TransactionType.predictAcrossWithdraw,
            },
          ],
        }),
      );
    });

    it('keeps Across gas limits aligned when post-quote original gas is absent', async () => {
      const postQuote = {
        ...QUOTE_MOCK,
        original: {
          ...QUOTE_MOCK.original,
          metamask: {
            gasLimits: [{ estimate: 22000, max: 22000 }],
            is7702: false,
          },
          quote: {
            ...QUOTE_MOCK.original.quote,
            approvalTxns: [],
          },
        },
        request: {
          ...QUOTE_MOCK.request,
          isPostQuote: true,
        },
      } as TransactionPayQuote<AcrossQuote>;

      await submitAcrossQuotes({
        messenger,
        quotes: [postQuote],
        transaction: {
          ...TRANSACTION_META_MOCK,
          type: TransactionType.batch,
          nestedTransactions: [{ type: TransactionType.predictWithdraw }],
          txParams: {
            from: FROM_MOCK,
            to: '0x000000000000000000000000000000000000dEaD',
            data: '0x12345678',
            value: '0x1',
          },
        },
        isSmartTransaction: vi.fn(),
      });

      expect(addTransactionBatchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          transactions: [
            {
              params: expect.objectContaining({
                data: '0x12345678',
                gas: undefined,
                to: '0x000000000000000000000000000000000000dEaD',
                value: '0x1',
              }),
              type: TransactionType.predictWithdraw,
            },
            {
              params: expect.objectContaining({
                data: QUOTE_MOCK.original.quote.swapTx.data,
                gas: toHex(22000),
                to: QUOTE_MOCK.original.quote.swapTx.to,
              }),
              type: TransactionType.predictAcrossWithdraw,
            },
          ],
        }),
      );
    });

    it('passes gas fee token for post-quote predict withdraw batches', async () => {
      const postQuote = {
        ...QUOTE_MOCK,
        fees: {
          ...QUOTE_MOCK.fees,
          isSourceGasFeeToken: true,
        },
        original: {
          ...QUOTE_MOCK.original,
          metamask: {
            gasLimits: [
              { estimate: 50000, max: 50000 },
              { estimate: 22000, max: 22000 },
            ],
            is7702: false,
          },
          quote: {
            ...QUOTE_MOCK.original.quote,
            approvalTxns: [],
          },
        },
        request: {
          ...QUOTE_MOCK.request,
          isPostQuote: true,
        },
      } as TransactionPayQuote<AcrossQuote>;

      await submitAcrossQuotes({
        messenger,
        quotes: [postQuote],
        transaction: {
          ...TRANSACTION_META_MOCK,
          type: TransactionType.predictWithdraw,
          txParams: {
            from: FROM_MOCK,
            to: '0x000000000000000000000000000000000000dEaD',
            data: '0x12345678',
          },
        },
        isSmartTransaction: vi.fn(),
      });

      expect(addTransactionBatchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          excludeNativeTokenForFee: true,
          gasFeeToken: SOURCE_TOKEN_ADDRESS_MOCK,
        }),
      );
    });

    it('submits post-quote predict withdraw parent authorization lists as 7702 batches', async () => {
      const postQuote = {
        ...QUOTE_MOCK,
        original: {
          ...QUOTE_MOCK.original,
          metamask: {
            gasLimits: [{ estimate: 22000, max: 22000 }],
            is7702: false,
          },
          quote: {
            ...QUOTE_MOCK.original.quote,
            approvalTxns: [],
          },
        },
        request: {
          ...QUOTE_MOCK.request,
          isPostQuote: true,
        },
      } as TransactionPayQuote<AcrossQuote>;

      await submitAcrossQuotes({
        messenger,
        quotes: [postQuote],
        transaction: {
          ...TRANSACTION_META_MOCK,
          type: TransactionType.batch,
          nestedTransactions: [{ type: TransactionType.predictWithdraw }],
          txParams: {
            authorizationList: [{ address: '0xabc' }],
            from: FROM_MOCK,
            to: '0x000000000000000000000000000000000000dEaD',
            data: '0x12345678',
          },
        },
        isSmartTransaction: vi.fn(),
      });

      expect(addTransactionBatchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          disable7702: false,
          disableHook: true,
          disableSequential: true,
          transactions: [
            {
              params: expect.objectContaining({
                data: '0x12345678',
                gas: undefined,
                to: '0x000000000000000000000000000000000000dEaD',
              }),
              type: TransactionType.predictWithdraw,
            },
            {
              params: expect.objectContaining({
                data: QUOTE_MOCK.original.quote.swapTx.data,
                gas: undefined,
                to: QUOTE_MOCK.original.quote.swapTx.to,
              }),
              type: TransactionType.predictAcrossWithdraw,
            },
          ],
        }),
      );
    });

    it('uses the original transaction type for non-predict post-quote batches', async () => {
      const postQuote = {
        ...QUOTE_MOCK,
        original: {
          ...QUOTE_MOCK.original,
          metamask: {
            gasLimits: [undefined as never, { estimate: 22000, max: 22000 }],
            is7702: false,
          },
          quote: {
            ...QUOTE_MOCK.original.quote,
            approvalTxns: [],
          },
        },
        request: {
          ...QUOTE_MOCK.request,
          isPostQuote: true,
        },
      } as TransactionPayQuote<AcrossQuote>;

      await submitAcrossQuotes({
        messenger,
        quotes: [postQuote],
        transaction: {
          ...TRANSACTION_META_MOCK,
          type: TransactionType.swap,
          txParams: {
            from: FROM_MOCK,
            to: '0x000000000000000000000000000000000000dEaD',
            data: '0x12345678',
          },
        },
        isSmartTransaction: vi.fn(),
      });

      expect(addTransactionBatchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          transactions: expect.arrayContaining([
            expect.objectContaining({
              params: expect.objectContaining({
                gas: undefined,
              }),
              type: TransactionType.swap,
            }),
          ]),
        }),
      );
    });

    it('preserves transaction type when not perps or predict', async () => {
      const noApprovalQuote = {
        ...QUOTE_MOCK,
        original: {
          ...QUOTE_MOCK.original,
          quote: {
            ...QUOTE_MOCK.original.quote,
            approvalTxns: [],
          },
        },
      } as TransactionPayQuote<AcrossQuote>;

      await submitAcrossQuotes({
        accountSupports7702: true,
        messenger,
        quotes: [noApprovalQuote],
        transaction: {
          ...TRANSACTION_META_MOCK,
          type: TransactionType.swap,
        },
        isSmartTransaction: vi.fn(),
      });

      expect(addTransactionMock).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          type: TransactionType.swap,
        }),
      );
    });

    it('uses perps across deposit type for perps deposit-and-order transactions', async () => {
      const noApprovalQuote = {
        ...QUOTE_MOCK,
        original: {
          ...QUOTE_MOCK.original,
          quote: {
            ...QUOTE_MOCK.original.quote,
            approvalTxns: [],
          },
        },
      } as TransactionPayQuote<AcrossQuote>;

      await submitAcrossQuotes({
        accountSupports7702: true,
        messenger,
        quotes: [noApprovalQuote],
        transaction: {
          ...TRANSACTION_META_MOCK,
          type: TransactionType.perpsDepositAndOrder,
        },
        isSmartTransaction: vi.fn(),
      });

      expect(addTransactionMock).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          type: TransactionType.perpsAcrossDeposit,
        }),
      );
    });

    it('defaults to perps across deposit when transaction type is undefined', async () => {
      const noApprovalQuote = {
        ...QUOTE_MOCK,
        original: {
          ...QUOTE_MOCK.original,
          quote: {
            ...QUOTE_MOCK.original.quote,
            approvalTxns: [],
          },
        },
      } as TransactionPayQuote<AcrossQuote>;

      await submitAcrossQuotes({
        accountSupports7702: true,
        messenger,
        quotes: [noApprovalQuote],
        transaction: {
          ...TRANSACTION_META_MOCK,
          type: undefined,
        },
        isSmartTransaction: vi.fn(),
      });

      expect(addTransactionMock).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          type: TransactionType.perpsAcrossDeposit,
        }),
      );
    });

    it('falls back to the Across deposit type when an ordered swap transaction has no explicit type', async () => {
      const orderedTransactionsSpy = vi.spyOn(
        acrossTransactions,
        'getAcrossOrderedTransactions',
      );
      const noApprovalQuote = {
        ...QUOTE_MOCK,
        original: {
          ...QUOTE_MOCK.original,
          quote: {
            ...QUOTE_MOCK.original.quote,
            approvalTxns: [],
          },
        },
      } as TransactionPayQuote<AcrossQuote>;

      orderedTransactionsSpy.mockReturnValueOnce([
        {
          ...QUOTE_MOCK.original.quote.swapTx,
          kind: 'swap',
          type: undefined,
        },
      ]);

      await submitAcrossQuotes({
        accountSupports7702: true,
        messenger,
        quotes: [noApprovalQuote],
        transaction: TRANSACTION_META_MOCK,
        isSmartTransaction: vi.fn(),
      });

      expect(addTransactionMock).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          type: TransactionType.perpsAcrossDeposit,
        }),
      );

      orderedTransactionsSpy.mockRestore();
    });

    it('removes nonce from skipped transaction', async () => {
      const noApprovalQuote = {
        ...QUOTE_MOCK,
        original: {
          ...QUOTE_MOCK.original,
          quote: {
            ...QUOTE_MOCK.original.quote,
            approvalTxns: [],
          },
        },
      } as TransactionPayQuote<AcrossQuote>;

      await submitAcrossQuotes({
        accountSupports7702: true,
        messenger,
        quotes: [noApprovalQuote],
        transaction: TRANSACTION_META_MOCK,
        isSmartTransaction: vi.fn(),
      });

      expect(updateTransactionMock).toHaveBeenCalledWith(
        expect.anything(),
        'Remove nonce from skipped transaction',
      );
    });

    it('collects transaction IDs and adds to required transactions', async () => {
      const confirmedTransaction = {
        id: 'new-tx',
        chainId: '0x1',
        networkClientId: 'mainnet',
        time: Date.now(),
        status: TransactionStatus.confirmed,
        hash: '0xconfirmed',
        txParams: {
          from: FROM_MOCK,
        },
      } as unknown as TransactionMeta;

      getTransactionControllerStateMock.mockReturnValue({
        transactions: [TRANSACTION_META_MOCK, confirmedTransaction],
      });

      addTransactionMock.mockImplementation(async () => {
        publish('TransactionController:unapprovedTransactionAdded', {
          id: confirmedTransaction.id,
          chainId: confirmedTransaction.chainId,
          txParams: confirmedTransaction.txParams,
        });

        return {
          result: Promise.resolve('0xhash'),
          transactionMeta: TRANSACTION_META_MOCK,
        };
      });

      const noApprovalQuote = {
        ...QUOTE_MOCK,
        original: {
          ...QUOTE_MOCK.original,
          quote: {
            ...QUOTE_MOCK.original.quote,
            approvalTxns: [],
          },
        },
      } as TransactionPayQuote<AcrossQuote>;

      const result = await submitAcrossQuotes({
        accountSupports7702: true,
        messenger,
        quotes: [noApprovalQuote],
        transaction: TRANSACTION_META_MOCK,
        isSmartTransaction: vi.fn(),
      });

      expect(updateTransactionMock).toHaveBeenCalledWith(
        expect.anything(),
        'Add required transaction ID from Across submission',
      );
      expect(result.transactionHash).toBe('0xconfirmed');
    });

    it('marks intent as complete after submission', async () => {
      const confirmedTransaction = {
        id: 'new-tx',
        chainId: '0x1',
        networkClientId: 'mainnet',
        time: Date.now(),
        status: TransactionStatus.confirmed,
        hash: '0xconfirmed',
        txParams: {
          from: FROM_MOCK,
        },
      } as unknown as TransactionMeta;

      getTransactionControllerStateMock.mockReturnValue({
        transactions: [TRANSACTION_META_MOCK, confirmedTransaction],
      });

      addTransactionMock.mockImplementation(async () => {
        publish('TransactionController:unapprovedTransactionAdded', {
          id: confirmedTransaction.id,
          chainId: confirmedTransaction.chainId,
          txParams: confirmedTransaction.txParams,
        });

        return {
          result: Promise.resolve('0xhash'),
          transactionMeta: TRANSACTION_META_MOCK,
        };
      });

      const noApprovalQuote = {
        ...QUOTE_MOCK,
        original: {
          ...QUOTE_MOCK.original,
          quote: {
            ...QUOTE_MOCK.original.quote,
            approvalTxns: [],
          },
        },
      } as TransactionPayQuote<AcrossQuote>;

      await submitAcrossQuotes({
        accountSupports7702: true,
        messenger,
        quotes: [noApprovalQuote],
        transaction: TRANSACTION_META_MOCK,
        isSmartTransaction: vi.fn(),
      });

      expect(updateTransactionMock).toHaveBeenCalledWith(
        expect.anything(),
        'Intent complete after Across submission',
      );
    });

    it('polls Across status endpoint with depositTxnRef from the source tx hash', async () => {
      const confirmedTransaction = {
        id: 'new-tx',
        chainId: '0x1',
        networkClientId: 'mainnet',
        time: Date.now(),
        status: TransactionStatus.confirmed,
        hash: '0xconfirmed',
        txParams: {
          from: FROM_MOCK,
        },
      } as unknown as TransactionMeta;

      getTransactionControllerStateMock.mockReturnValue({
        transactions: [TRANSACTION_META_MOCK, confirmedTransaction],
      });

      addTransactionMock.mockImplementation(async () => {
        publish('TransactionController:unapprovedTransactionAdded', {
          id: confirmedTransaction.id,
          chainId: confirmedTransaction.chainId,
          txParams: confirmedTransaction.txParams,
        });

        return {
          result: Promise.resolve('0xhash'),
          transactionMeta: TRANSACTION_META_MOCK,
        };
      });

      successfulFetchMock.mockResolvedValueOnce({
        json: async () => ({
          destinationTxHash: '0xtarget',
          status: 'success',
        }),
      } as Response);

      const noApprovalQuote = {
        ...QUOTE_MOCK,
        original: {
          ...QUOTE_MOCK.original,
          quote: {
            ...QUOTE_MOCK.original.quote,
            approvalTxns: [],
            id: 'deposit-id',
          },
        },
      } as TransactionPayQuote<AcrossQuote>;

      const result = await submitAcrossQuotes({
        accountSupports7702: true,
        messenger,
        quotes: [noApprovalQuote],
        transaction: TRANSACTION_META_MOCK,
        isSmartTransaction: vi.fn(),
      });

      expect(successfulFetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/deposit/status?depositTxnRef=0xconfirmed'),
        expect.objectContaining({ method: 'GET' }),
      );
      expect(result.transactionHash).toBe('0xtarget');
    });

    it('uses the configured proxy for approvals and deposit status polling', async () => {
      const proxyApiBase = 'https://intents.dev-api.cx.metamask.io/across';

      getRemoteFeatureFlagControllerStateMock.mockReturnValue({
        ...getDefaultRemoteFeatureFlagControllerState(),
        remoteFeatureFlags: {
          confirmations_pay: {
            payStrategies: {
              across: {
                apiBase: proxyApiBase,
              },
            },
          },
        },
      });

      setupConfirmedSubmission();

      successfulFetchMock
        .mockResolvedValueOnce({
          json: async () => ({
            ...QUOTE_MOCK.original.quote,
          }),
        } as Response)
        .mockResolvedValueOnce({
          json: async () => ({
            destinationTxHash: '0xtarget',
            status: 'success',
          }),
        } as Response);

      const result = await submitAcrossQuotes({
        messenger,
        quotes: [buildDepositQuote()],
        transaction: TRANSACTION_META_MOCK,
        isSmartTransaction: vi.fn(),
      });

      const [statusUrl, statusOptions] = successfulFetchMock.mock.calls[1];
      expect(statusUrl).toStrictEqual(
        expect.stringContaining(`${proxyApiBase}/deposit/status?`),
      );
      expect(statusOptions).toMatchObject({ method: 'GET' });
      expect(result.transactionHash).toBe('0xtarget');
    });

    it('throws when Across status endpoint reports failure', async () => {
      const confirmedTransaction = {
        id: 'new-tx',
        chainId: '0x1',
        networkClientId: 'mainnet',
        time: Date.now(),
        status: TransactionStatus.confirmed,
        hash: '0xconfirmed',
        txParams: {
          from: FROM_MOCK,
        },
      } as unknown as TransactionMeta;

      getTransactionControllerStateMock.mockReturnValue({
        transactions: [TRANSACTION_META_MOCK, confirmedTransaction],
      });

      addTransactionMock.mockImplementation(async () => {
        publish('TransactionController:unapprovedTransactionAdded', {
          id: confirmedTransaction.id,
          chainId: confirmedTransaction.chainId,
          txParams: confirmedTransaction.txParams,
        });

        return {
          result: Promise.resolve('0xhash'),
          transactionMeta: TRANSACTION_META_MOCK,
        };
      });

      successfulFetchMock.mockResolvedValueOnce({
        json: async () => ({
          status: 'failed',
        }),
      } as Response);

      const noApprovalQuote = {
        ...QUOTE_MOCK,
        original: {
          ...QUOTE_MOCK.original,
          quote: {
            ...QUOTE_MOCK.original.quote,
            approvalTxns: [],
            id: 'deposit-id',
          },
        },
      } as TransactionPayQuote<AcrossQuote>;

      await expect(
        submitAcrossQuotes({
          accountSupports7702: true,
          messenger,
          quotes: [noApprovalQuote],
          transaction: TRANSACTION_META_MOCK,
          isSmartTransaction: vi.fn(),
        }),
      ).rejects.toThrow('Across request failed with status: failed');
    });

    it('continues polling when Across status request fails transiently', async () => {
      vi.useFakeTimers();

      try {
        setupConfirmedSubmission();
        successfulFetchMock
          .mockRejectedValueOnce(new Error('Network error'))
          .mockResolvedValueOnce({
            json: async () => ({
              destinationTxHash: '0xtarget',
              status: 'success',
            }),
          } as Response);

        const resultPromise = submitAcrossQuotes({
          accountSupports7702: true,
          messenger,
          quotes: [buildDepositQuote()],
          transaction: TRANSACTION_META_MOCK,
          isSmartTransaction: vi.fn(),
        });

        await vi.runAllTimersAsync();
        const result = await resultPromise;

        expect(result.transactionHash).toBe('0xtarget');
        expect(successfulFetchMock).toHaveBeenCalledTimes(2);
      } finally {
        vi.useRealTimers();
      }
    });

    it('returns fill tx hash when destination hash is missing', async () => {
      setupConfirmedSubmission();
      successfulFetchMock.mockResolvedValueOnce({
        json: async () => ({
          fillTxHash: '0xfill',
          status: 'filled',
        }),
      } as Response);

      const result = await submitAcrossQuotes({
        accountSupports7702: true,
        messenger,
        quotes: [buildDepositQuote()],
        transaction: TRANSACTION_META_MOCK,
        isSmartTransaction: vi.fn(),
      });

      expect(result.transactionHash).toBe('0xfill');
    });

    it('returns fill txn ref when destination hash is missing', async () => {
      setupConfirmedSubmission();
      successfulFetchMock.mockResolvedValueOnce({
        json: async () => ({
          fillTxnRef: '0xfillref',
          status: 'filled',
        }),
      } as Response);

      const result = await submitAcrossQuotes({
        messenger,
        quotes: [buildDepositQuote()],
        transaction: TRANSACTION_META_MOCK,
        isSmartTransaction: vi.fn(),
      });

      expect(result.transactionHash).toBe('0xfillref');
    });

    it('returns tx hash when destination and fill hashes are missing', async () => {
      setupConfirmedSubmission();
      successfulFetchMock.mockResolvedValueOnce({
        json: async () => ({
          status: 'success',
          txHash: '0xbridge',
        }),
      } as Response);

      const result = await submitAcrossQuotes({
        accountSupports7702: true,
        messenger,
        quotes: [buildDepositQuote()],
        transaction: TRANSACTION_META_MOCK,
        isSmartTransaction: vi.fn(),
      });

      expect(result.transactionHash).toBe('0xbridge');
    });

    it('falls back to source transaction hash when success has no destination hash fields', async () => {
      setupConfirmedSubmission();
      successfulFetchMock.mockResolvedValueOnce({
        json: async () => ({
          status: 'completed',
        }),
      } as Response);

      const result = await submitAcrossQuotes({
        accountSupports7702: true,
        messenger,
        quotes: [buildDepositQuote()],
        transaction: TRANSACTION_META_MOCK,
        isSmartTransaction: vi.fn(),
      });

      expect(result.transactionHash).toBe('0xconfirmed');
    });

    it('keeps polling pending status until success is returned', async () => {
      vi.useFakeTimers();

      try {
        setupConfirmedSubmission();
        const pendingAttempts = 25;
        for (let attempt = 0; attempt < pendingAttempts; attempt++) {
          successfulFetchMock.mockResolvedValueOnce({
            json: async () => ({
              status: 'pending',
            }),
          } as Response);
        }

        successfulFetchMock.mockResolvedValueOnce({
          json: async () => ({
            status: 'success',
          }),
        } as Response);

        const resultPromise = submitAcrossQuotes({
          accountSupports7702: true,
          messenger,
          quotes: [buildDepositQuote()],
          transaction: TRANSACTION_META_MOCK,
          isSmartTransaction: vi.fn(),
        });

        await vi.runAllTimersAsync();
        const result = await resultPromise;

        expect(result.transactionHash).toBe('0xconfirmed');
        expect(successfulFetchMock).toHaveBeenCalledTimes(pendingAttempts + 1);
      } finally {
        vi.useRealTimers();
      }
    });

    it('keeps retrying failed status requests until success is returned', async () => {
      vi.useFakeTimers();

      try {
        setupConfirmedSubmission();
        const failureAttempts = 25;
        for (let attempt = 0; attempt < failureAttempts; attempt++) {
          successfulFetchMock.mockRejectedValueOnce(new Error('Network error'));
        }

        successfulFetchMock.mockResolvedValueOnce({
          json: async () => ({
            destinationTxHash: '0xtarget',
            status: 'success',
          }),
        } as Response);

        const resultPromise = submitAcrossQuotes({
          accountSupports7702: true,
          messenger,
          quotes: [buildDepositQuote()],
          transaction: TRANSACTION_META_MOCK,
          isSmartTransaction: vi.fn(),
        });

        await vi.runAllTimersAsync();
        const result = await resultPromise;

        expect(result.transactionHash).toBe('0xtarget');
        expect(successfulFetchMock).toHaveBeenCalledTimes(failureAttempts + 1);
      } finally {
        vi.useRealTimers();
      }
    });

    it('reuses max gas limits from quote when available', async () => {
      const noApprovalQuote = {
        ...QUOTE_MOCK,
        original: {
          ...QUOTE_MOCK.original,
          metamask: {
            gasLimits: [{ estimate: 22000, max: 33000 }],
          },
          quote: {
            ...QUOTE_MOCK.original.quote,
            approvalTxns: [],
          },
        },
      } as TransactionPayQuote<AcrossQuote>;

      await submitAcrossQuotes({
        accountSupports7702: true,
        messenger,
        quotes: [noApprovalQuote],
        transaction: TRANSACTION_META_MOCK,
        isSmartTransaction: vi.fn(),
      });

      const params = addTransactionMock.mock.calls[0][0] as { gas: Hex };

      expect(params.gas).toBe(toHex(33000));
      expect(estimateGasMock).not.toHaveBeenCalled();
    });

    it('throws when swap quote gas limit is missing', async () => {
      const missingSwapGasQuote = {
        ...QUOTE_MOCK,
        original: {
          ...QUOTE_MOCK.original,
          metamask: {
            gasLimits: [],
          },
          quote: {
            ...QUOTE_MOCK.original.quote,
            approvalTxns: [],
          },
        },
      } as unknown as TransactionPayQuote<AcrossQuote>;

      await expect(
        submitAcrossQuotes({
          accountSupports7702: true,
          messenger,
          quotes: [missingSwapGasQuote],
          transaction: TRANSACTION_META_MOCK,
          isSmartTransaction: vi.fn(),
        }),
      ).rejects.toThrow('Missing quote gas limit for Across swap transaction');

      expect(addTransactionMock).not.toHaveBeenCalled();
    });

    it('throws when approval quote gas limit is missing', async () => {
      const missingApprovalGasQuote = {
        ...QUOTE_MOCK,
        original: {
          ...QUOTE_MOCK.original,
          metamask: {
            gasLimits: [],
          },
        },
      } as TransactionPayQuote<AcrossQuote>;

      await expect(
        submitAcrossQuotes({
          accountSupports7702: true,
          messenger,
          quotes: [missingApprovalGasQuote],
          transaction: TRANSACTION_META_MOCK,
          isSmartTransaction: vi.fn(),
        }),
      ).rejects.toThrow(
        'Missing quote gas limit for Across approval transaction at index 0',
      );

      expect(addTransactionMock).not.toHaveBeenCalled();
      expect(addTransactionBatchMock).not.toHaveBeenCalled();
    });

    it('includes maxFeePerGas and maxPriorityFeePerGas in swap transaction', async () => {
      const noApprovalQuote = {
        ...QUOTE_MOCK,
        original: {
          ...QUOTE_MOCK.original,
          quote: {
            ...QUOTE_MOCK.original.quote,
            approvalTxns: [],
          },
        },
      } as TransactionPayQuote<AcrossQuote>;

      await submitAcrossQuotes({
        accountSupports7702: true,
        messenger,
        quotes: [noApprovalQuote],
        transaction: TRANSACTION_META_MOCK,
        isSmartTransaction: vi.fn(),
      });

      const params = addTransactionMock.mock.calls[0][0] as {
        maxFeePerGas: Hex;
        maxPriorityFeePerGas: Hex;
      };

      expect(params.maxFeePerGas).toBe('0x100');
      expect(params.maxPriorityFeePerGas).toBe('0x10');
    });

    it('converts decimal gas price strings to hex for swap transaction', async () => {
      const decimalGasQuote = {
        ...QUOTE_MOCK,
        original: {
          ...QUOTE_MOCK.original,
          quote: {
            ...QUOTE_MOCK.original.quote,
            approvalTxns: [],
            swapTx: {
              ...QUOTE_MOCK.original.quote.swapTx,
              maxFeePerGas: '256',
              maxPriorityFeePerGas: '16',
            },
          },
        },
      } as TransactionPayQuote<AcrossQuote>;

      await submitAcrossQuotes({
        accountSupports7702: true,
        messenger,
        quotes: [decimalGasQuote],
        transaction: TRANSACTION_META_MOCK,
        isSmartTransaction: vi.fn(),
      });

      const params = addTransactionMock.mock.calls[0][0] as {
        maxFeePerGas: Hex;
        maxPriorityFeePerGas: Hex;
      };

      expect(params.maxFeePerGas).toBe(toHex('256'));
      expect(params.maxPriorityFeePerGas).toBe(toHex('16'));
    });

    it('handles approval transactions without value', async () => {
      const quoteWithApproval = {
        ...QUOTE_MOCK,
        original: {
          ...QUOTE_MOCK.original,
          quote: {
            ...QUOTE_MOCK.original.quote,
            approvalTxns: [
              {
                chainId: 1,
                to: '0xapprove',
                data: '0xdeadbeef',
              },
            ],
          },
        },
      } as TransactionPayQuote<AcrossQuote>;

      await submitAcrossQuotes({
        accountSupports7702: true,
        messenger,
        quotes: [quoteWithApproval],
        transaction: TRANSACTION_META_MOCK,
        isSmartTransaction: vi.fn(),
      });

      expect(addTransactionBatchMock).toHaveBeenCalled();
    });

    it('handles swap transaction without value', async () => {
      const quoteWithoutValue = {
        ...QUOTE_MOCK,
        original: {
          ...QUOTE_MOCK.original,
          quote: {
            ...QUOTE_MOCK.original.quote,
            approvalTxns: [],
            swapTx: {
              chainId: QUOTE_MOCK.original.quote.swapTx.chainId,
              to: QUOTE_MOCK.original.quote.swapTx.to,
              data: QUOTE_MOCK.original.quote.swapTx.data,
              maxFeePerGas: QUOTE_MOCK.original.quote.swapTx.maxFeePerGas,
              maxPriorityFeePerGas:
                QUOTE_MOCK.original.quote.swapTx.maxPriorityFeePerGas,
              // value intentionally omitted to test the ?? '0x0' fallback
            },
          },
        },
      } as TransactionPayQuote<AcrossQuote>;

      await submitAcrossQuotes({
        accountSupports7702: true,
        messenger,
        quotes: [quoteWithoutValue],
        transaction: TRANSACTION_META_MOCK,
        isSmartTransaction: vi.fn(),
      });

      expect(addTransactionMock).toHaveBeenCalled();
      const params = addTransactionMock.mock.calls[0][0] as { value: Hex };
      expect(params.value).toBe('0x0');
    });

    it('processes multiple quotes sequentially', async () => {
      const quote1 = {
        ...QUOTE_MOCK,
        original: {
          ...QUOTE_MOCK.original,
          quote: {
            ...QUOTE_MOCK.original.quote,
            approvalTxns: [],
          },
        },
      } as TransactionPayQuote<AcrossQuote>;

      const quote2 = {
        ...QUOTE_MOCK,
        original: {
          ...QUOTE_MOCK.original,
          quote: {
            ...QUOTE_MOCK.original.quote,
            approvalTxns: [],
            swapTx: {
              ...QUOTE_MOCK.original.quote.swapTx,
              to: '0xswap2',
            },
          },
        },
      } as TransactionPayQuote<AcrossQuote>;

      const confirmedTransaction = {
        id: 'new-tx',
        chainId: '0x1',
        networkClientId: 'mainnet',
        time: Date.now(),
        status: TransactionStatus.confirmed,
        hash: '0xconfirmed',
        txParams: {
          from: FROM_MOCK,
        },
      } as unknown as TransactionMeta;

      getTransactionControllerStateMock.mockReturnValue({
        transactions: [TRANSACTION_META_MOCK, confirmedTransaction],
      });

      addTransactionMock.mockImplementation(async () => {
        publish('TransactionController:unapprovedTransactionAdded', {
          id: confirmedTransaction.id,
          chainId: confirmedTransaction.chainId,
          txParams: confirmedTransaction.txParams,
        });

        return {
          result: Promise.resolve('0xhash'),
          transactionMeta: TRANSACTION_META_MOCK,
        };
      });

      await submitAcrossQuotes({
        accountSupports7702: true,
        messenger,
        quotes: [quote1, quote2],
        transaction: TRANSACTION_META_MOCK,
        isSmartTransaction: vi.fn(),
      });

      expect(addTransactionMock).toHaveBeenCalledTimes(2);
    });

    it('unsubscribes transaction collector if submission throws', async () => {
      const unsubscribeSpy = vi.spyOn(messenger, 'unsubscribe');
      const noApprovalQuote = {
        ...QUOTE_MOCK,
        original: {
          ...QUOTE_MOCK.original,
          quote: {
            ...QUOTE_MOCK.original.quote,
            approvalTxns: [],
          },
        },
      } as TransactionPayQuote<AcrossQuote>;

      addTransactionMock.mockRejectedValue(new Error('submission failed'));

      await expect(
        submitAcrossQuotes({
          accountSupports7702: true,
          messenger,
          quotes: [noApprovalQuote],
          transaction: TRANSACTION_META_MOCK,
          isSmartTransaction: vi.fn(),
        }),
      ).rejects.toThrow('submission failed');

      expect(unsubscribeSpy).toHaveBeenCalledWith(
        'TransactionController:unapprovedTransactionAdded',
        expect.any(Function),
      );
    });
  });
});
