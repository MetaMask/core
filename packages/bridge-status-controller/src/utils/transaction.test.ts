/* eslint-disable @typescript-eslint/explicit-function-return-type */
import {
  ChainId,
  FeeType,
  formatChainIdToCaip,
  formatChainIdToHex,
  getNativeAssetForChainId,
} from '@metamask/bridge-controller';
import type {
  QuoteMetadata,
  QuoteResponseV1,
  TxData,
} from '@metamask/bridge-controller';
import {
  GasFeeEstimateType,
  TransactionStatus,
  TransactionType,
} from '@metamask/transaction-controller';
import type { TransactionMeta } from '@metamask/transaction-controller';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { APPROVAL_DELAY_MS } from '../constants.js';
import type {
  BridgeStatusControllerMessenger,
  QuoteAndTxMetadata,
} from '../types.js';
import { getStatusRequestParams } from './bridge-status.js';
import * as snaps from './snaps.js';
import {
  handleApprovalDelay,
  handleMobileHardwareWalletDelay,
  getAddTransactionBatchParams,
  getTransactionMetaByActionId,
  toQuoteAndTxMetadata,
  waitForTxConfirmation,
  isTradeTx,
  findAllTransactionsInBatch,
  isApprovalTx,
  updateTransactionsInBatch,
} from './transaction.js';

describe('Bridge Status Controller Transaction Utils', () => {
  describe('waitForTxConfirmation', () => {
    it('resolves when confirmed', async () => {
      const messenger = {
        call: vi.fn(() => ({
          transactions: [
            {
              id: 'tx1',
              status: TransactionStatus.confirmed,
            } as TransactionMeta,
          ],
        })),
      } as unknown as BridgeStatusControllerMessenger;

      const promise = waitForTxConfirmation(messenger, 'tx1', {
        timeoutMs: 10,
        pollMs: 1,
      });
      expect(await promise).toStrictEqual(
        expect.objectContaining({ id: 'tx1' }),
      );
    });

    it('throws when rejected', async () => {
      const messenger = {
        call: vi.fn(() => ({
          transactions: [
            {
              id: 'tx1',
              status: TransactionStatus.rejected,
            } as TransactionMeta,
          ],
        })),
      } as unknown as BridgeStatusControllerMessenger;

      const promise = waitForTxConfirmation(messenger, 'tx1', {
        timeoutMs: 10,
        pollMs: 1,
      });
      expect(await promise.catch((error) => error)).toStrictEqual(
        expect.objectContaining({
          message: expect.stringMatching(/did not confirm/iu),
        }),
      );
    });

    it('keeps polling when the tx is not in state yet', async () => {
      const messenger = {
        call: vi
          .fn()
          .mockReturnValueOnce({ transactions: [] })
          .mockReturnValueOnce({
            transactions: [
              {
                id: 'tx1',
                status: TransactionStatus.confirmed,
              } as TransactionMeta,
            ],
          }),
      } as unknown as BridgeStatusControllerMessenger;

      expect(
        await waitForTxConfirmation(messenger, 'tx1', {
          timeoutMs: 50,
          pollMs: 1,
        }),
      ).toStrictEqual(expect.objectContaining({ id: 'tx1' }));
    });

    it('times out when status never changes', async () => {
      vi.useFakeTimers();
      const messenger = {
        call: vi.fn(() => ({
          transactions: [
            {
              id: 'tx1',
              status: TransactionStatus.submitted,
            } as TransactionMeta,
          ],
        })),
      } as unknown as BridgeStatusControllerMessenger;
      const nowSpy = vi.spyOn(Date, 'now');
      let now = 0;
      nowSpy.mockImplementation(() => now);

      const promise = waitForTxConfirmation(messenger, 'tx1', {
        timeoutMs: 5,
        pollMs: 1,
      });

      now = 10;
      vi.advanceTimersByTime(1);
      await Promise.resolve();

      expect(await promise.catch((error) => error)).toStrictEqual(
        expect.objectContaining({
          message: expect.stringMatching(/Timed out/iu),
        }),
      );

      nowSpy.mockRestore();
      vi.useRealTimers();
    });
  });

  describe('getTransactionMetaByActionId', () => {
    it('returns the tx with a matching actionId', () => {
      const messenger = {
        call: vi.fn(() => ({
          transactions: [
            { id: 'tx-other', actionId: 'other' },
            { id: 'tx1', actionId: 'action-1' },
          ],
        })),
      } as unknown as BridgeStatusControllerMessenger;

      expect(getTransactionMetaByActionId(messenger, 'action-1')?.id).toBe(
        'tx1',
      );
    });
  });

  describe('getStatusRequestParams', () => {
    it('should extract status request parameters from a quote response', () => {
      const mockQuoteResponse: QuoteResponseV1 = {
        quote: {
          bridgeId: 'bridge1',
          bridges: ['bridge1'],
          srcChainId: ChainId.ETH,
          destChainId: ChainId.POLYGON,
          srcTokenAmount: '1000000000000000000',
          destTokenAmount: '2000000000000000000',
          srcAsset: {
            address: '0x0000000000000000000000000000000000000000',
            decimals: 18,
            symbol: 'ETH',
          },
          destAsset: {
            address: '0x0000000000000000000000000000000000000000',
            decimals: 18,
            symbol: 'MATIC',
          },
          steps: ['step1'],
          feeData: {
            [FeeType.METABRIDGE]: {
              amount: '100000000000000000',
            },
          },
          refuel: false,
        },
        estimatedProcessingTimeInSeconds: 300,
        trade: {
          value: '0x0',
          gasLimit: 21000,
        },
      } as never;

      const result = getStatusRequestParams(mockQuoteResponse);

      expect(result).toStrictEqual({
        bridgeId: 'bridge1',
        bridge: 'bridge1',
        srcChainId: ChainId.ETH,
        destChainId: ChainId.POLYGON,
        quote: mockQuoteResponse.quote,
        refuel: false,
      });
    });

    it('should handle quote with refuel flag set to true', () => {
      const mockQuoteResponse: QuoteResponseV1 = {
        quote: {
          bridgeId: 'bridge1',
          bridges: ['bridge1'],
          srcChainId: ChainId.ETH,
          destChainId: ChainId.POLYGON,
          srcTokenAmount: '1000000000000000000',
          destTokenAmount: '2000000000000000000',
          srcAsset: {
            address: '0x0000000000000000000000000000000000000000',
            decimals: 18,
            symbol: 'ETH',
          },
          destAsset: {
            address: '0x0000000000000000000000000000000000000000',
            decimals: 18,
            symbol: 'MATIC',
          },
          steps: ['step1'],
          feeData: {
            [FeeType.METABRIDGE]: {
              amount: '100000000000000000',
            },
          },
          refuel: true,
        },
        estimatedProcessingTimeInSeconds: 300,
        trade: {
          value: '0x0',
          gasLimit: '21000',
        },
        approval: {
          gasLimit: '46000',
        },
      } as never;

      const result = getStatusRequestParams(mockQuoteResponse);

      expect(result.refuel).toBe(true);
    });

    it('should handle quote with multiple bridges', () => {
      const mockQuoteResponse: QuoteResponseV1 = {
        quote: {
          bridgeId: 'bridge1',
          bridges: ['bridge1', 'bridge2'],
          srcChainId: ChainId.ETH,
          destChainId: ChainId.POLYGON,
          srcTokenAmount: '1000000000000000000',
          destTokenAmount: '2000000000000000000',
          srcAsset: {
            address: '0x0000000000000000000000000000000000000000',
            decimals: 18,
            symbol: 'ETH',
          },
          destAsset: {
            address: '0x0000000000000000000000000000000000000000',
            decimals: 18,
            symbol: 'MATIC',
          },
          steps: ['step1'],
          feeData: {
            [FeeType.METABRIDGE]: {
              amount: '100000000000000000',
            },
          },
          refuel: false,
        },
        estimatedProcessingTimeInSeconds: 300,
        trade: {
          value: '0x0',
          gasLimit: '21000',
        },
        approval: {
          gasLimit: '46000',
        },
      } as never;

      const result = getStatusRequestParams(mockQuoteResponse);

      expect(result.bridge).toBe('bridge1'); // Should take the first bridge
    });
  });

  describe('getTxMetaFields', () => {
    it('should extract transaction meta fields from a quote response', () => {
      const mockQuoteResponse: QuoteResponseV1 & QuoteMetadata = {
        quote: {
          bridgeId: 'bridge1',
          bridges: ['bridge1'],
          srcChainId: ChainId.ETH,
          destChainId: ChainId.POLYGON,
          srcTokenAmount: '1000000000000000000',
          destTokenAmount: '2000000000000000000',
          srcAsset: {
            address: '0x0000000000000000000000000000000000000000',
            decimals: 18,
            symbol: 'ETH',
          },
          destAsset: {
            address: '0x0000000000000000000000000000000000000000',
            decimals: 18,
            symbol: 'MATIC',
          },
          steps: ['step1'],
          feeData: {
            [FeeType.METABRIDGE]: {
              amount: '100000000000000000',
            },
          },
        },
        estimatedProcessingTimeInSeconds: 300,
        trade: {
          value: '0x0',
          gasLimit: '21000',
        },
        approval: {
          gasLimit: '46000',
        },
        // QuoteMetadata fields
        sentAmount: {
          amount: '1.0',
          valueInCurrency: '1800',
          usd: '1800',
        },
        toTokenAmount: {
          amount: '2.0',
          valueInCurrency: '3600',
          usd: '3600',
        },
        minToTokenAmount: {
          amount: '1.9',
          valueInCurrency: '3420',
          usd: '3420',
        },
        swapRate: '2.0',
        totalNetworkFee: {
          amount: '0.1',
          valueInCurrency: '180',
          usd: '180',
        },
        totalMaxNetworkFee: {
          amount: '0.15',
          valueInCurrency: '270',
          usd: '270',
        },
        gasFee: {
          amount: '0.05',
          valueInCurrency: '90',
          usd: '90',
        },
        adjustedReturn: {
          valueInCurrency: '3420',
          usd: '3420',
        },
        cost: {
          valueInCurrency: '0.1',
          usd: '0.1',
        },
      } as never;

      const result = snaps.getTxMetaFields(mockQuoteResponse);

      expect(result).toStrictEqual({
        destinationChainId: formatChainIdToHex(ChainId.POLYGON),
        sourceTokenAmount: '1000000000000000000',
        sourceTokenSymbol: 'ETH',
        sourceTokenDecimals: 18,
        sourceTokenAddress: '0x0000000000000000000000000000000000000000',
        destinationTokenAmount: '2000000000000000000',
        destinationTokenSymbol: 'MATIC',
        destinationTokenDecimals: 18,
        destinationTokenAddress: '0x0000000000000000000000000000000000000000',
        approvalTxId: undefined,
        swapTokenValue: '1.0',
      });
    });

    it('should include approvalTxId when provided', () => {
      const mockQuoteResponse: QuoteResponseV1 & QuoteMetadata = {
        quote: {
          bridgeId: 'bridge1',
          bridges: ['bridge1'],
          srcChainId: ChainId.ETH,
          destChainId: ChainId.POLYGON,
          srcTokenAmount: '1000000000000000000',
          destTokenAmount: '2000000000000000000',
          srcAsset: {
            address: '0x0000000000000000000000000000000000000000',
            decimals: 18,
            symbol: 'ETH',
          },
          destAsset: {
            address: '0x0000000000000000000000000000000000000000',
            decimals: 18,
            symbol: 'MATIC',
          },
          steps: ['step1'],
          feeData: {
            [FeeType.METABRIDGE]: {
              amount: '100000000000000000',
            },
          },
        },
        estimatedProcessingTimeInSeconds: 300,
        trade: {
          value: '0x0',
          gasLimit: '21000',
        },
        approval: {
          gasLimit: '46000',
        },
        // QuoteMetadata fields
        sentAmount: {
          amount: '1.0',
          valueInCurrency: '1800',
          usd: '1800',
        },
        toTokenAmount: {
          amount: '2.0',
          valueInCurrency: '3600',
          usd: '3600',
        },
        minToTokenAmount: {
          amount: '1.9',
          valueInCurrency: '3420',
          usd: '3420',
        },
        swapRate: '2.0',
        totalNetworkFee: {
          amount: '0.1',
          valueInCurrency: '180',
          usd: '180',
        },
        totalMaxNetworkFee: {
          amount: '0.15',
          valueInCurrency: '270',
          usd: '270',
        },
        gasFee: {
          amount: '0.05',
          valueInCurrency: '90',
          usd: '90',
        },
        adjustedReturn: {
          valueInCurrency: '3420',
          usd: '3420',
        },
        cost: {
          valueInCurrency: '0.1',
          usd: '0.1',
        },
      } as never;

      const approvalTxId = '0x1234567890abcdef';
      const result = snaps.getTxMetaFields(mockQuoteResponse, approvalTxId);

      expect(result.approvalTxId).toBe(approvalTxId);
    });

    it('should use fallback chain ID for non-EVM destination chains', () => {
      const mockQuoteResponse = {
        quote: {
          bridgeId: 'bridge1',
          bridges: ['bridge1'],
          srcChainId: ChainId.ETH,
          destChainId: 'bip122:000000000019d6689c085ae165831e93', // Bitcoin CAIP format
          srcTokenAmount: '1000000000000000000',
          destTokenAmount: '100000', // satoshis
          srcAsset: {
            address: '0x0000000000000000000000000000000000000000',
            decimals: 18,
            symbol: 'ETH',
          },
          destAsset: {
            address: 'bc1qxxx',
            decimals: 8,
            symbol: 'BTC',
          },
          steps: ['step1'],
          feeData: {
            [FeeType.METABRIDGE]: {
              amount: '100000000000000000',
            },
          },
        },
        estimatedProcessingTimeInSeconds: 300,
        trade: {
          value: '0x0',
          gasLimit: '21000',
        },
        // QuoteMetadata fields
        sentAmount: {
          amount: '1.0',
          valueInCurrency: '3000',
          usd: '3000',
        },
        toTokenAmount: {
          amount: '0.001',
          valueInCurrency: '3000',
          usd: '3000',
        },
        minToTokenAmount: {
          amount: '0.00095',
          valueInCurrency: '2850',
          usd: '2850',
        },
        swapRate: '0.001',
        totalNetworkFee: {
          amount: '0.01',
          valueInCurrency: '30',
          usd: '30',
        },
        totalMaxNetworkFee: {
          amount: '0.015',
          valueInCurrency: '45',
          usd: '45',
        },
        gasFee: {
          amount: '0.01',
          valueInCurrency: '30',
          usd: '30',
        },
        adjustedReturn: {
          valueInCurrency: '2970',
          usd: '2970',
        },
        cost: {
          valueInCurrency: '30',
          usd: '30',
        },
      };

      const result = snaps.getTxMetaFields(mockQuoteResponse as never);

      // Should use fallback mainnet chain ID when CAIP format can't be converted to hex
      expect(result.destinationChainId).toBe('0x1');
      expect(result.destinationTokenSymbol).toBe('BTC');
      expect(result.destinationTokenDecimals).toBe(8);
    });
  });

  const snapId = 'snapId123';
  const selectedAccountAddress = 'solanaAccountAddress123';
  const mockSolanaAccount = {
    metadata: {
      snap: { id: snapId },
    },
    options: { scope: formatChainIdToCaip(ChainId.SOLANA) },
    id: 'test-account-id',
    address: selectedAccountAddress,
  } as never;

  describe('handleNonEvmTxResponse', () => {
    it('should handle string response format', () => {
      const mockQuoteResponse: QuoteResponseV1<string> & QuoteMetadata = {
        quote: {
          bridgeId: 'bridge1',
          bridges: ['bridge1'],
          srcChainId: ChainId.SOLANA,
          destChainId: ChainId.POLYGON,
          srcTokenAmount: '1000000000',
          destTokenAmount: '2000000000000000000',
          minDestTokenAmount: '1900000000000000000',
          srcAsset: {
            address: 'solanaNativeAddress',
            decimals: 9,
            symbol: 'SOL',
          },
          destAsset: {
            address: '0x0000000000000000000000000000000000000000',
            decimals: 18,
            symbol: 'MATIC',
          },
          steps: ['step1'],
          feeData: {
            [FeeType.METABRIDGE]: {
              amount: '100000000',
            },
          },
        },
        estimatedProcessingTimeInSeconds: 300,
        trade: 'ABCD',
        nonEvmFeesInNative: '5000',
        // QuoteMetadata fields
        sentAmount: {
          amount: '1.0',
          valueInCurrency: '100',
          usd: '100',
        },
        toTokenAmount: {
          amount: '2.0',
          valueInCurrency: '3600',
          usd: '3600',
        },
        minToTokenAmount: {
          amount: '1.9',
          valueInCurrency: '3420',
          usd: '3420',
        },
        swapRate: '2.0',
        totalNetworkFee: {
          amount: '0.1',
          valueInCurrency: '10',
          usd: '10',
        },
        totalMaxNetworkFee: {
          amount: '0.15',
          valueInCurrency: '15',
          usd: '15',
        },
        gasFee: {
          amount: '0.05',
          valueInCurrency: '5',
          usd: '5',
        },
        adjustedReturn: {
          valueInCurrency: '3585',
          usd: '3585',
        },
        cost: {
          valueInCurrency: '0.1',
          usd: '0.1',
        },
      } as never;

      const signature = 'solanaSignature123';

      const result = snaps.handleNonEvmTxResponse(
        signature,
        mockQuoteResponse.trade,
        mockQuoteResponse,
        {
          metadata: {
            snap: { id: undefined },
          },
          options: { scope: formatChainIdToCaip(ChainId.SOLANA) },
          id: 'test-account-id',
          address: selectedAccountAddress,
        } as never,
      );

      expect(result).toMatchObject({
        id: expect.any(String),
        chainId: formatChainIdToHex(ChainId.SOLANA),
        txParams: { from: selectedAccountAddress },
        type: TransactionType.bridge,
        status: TransactionStatus.submitted,
        hash: signature,
        isSolana: true,
        isBridgeTx: true,
        origin: undefined,
        destinationChainId: formatChainIdToHex(ChainId.POLYGON),
        sourceTokenAmount: '1000000000',
        sourceTokenSymbol: 'SOL',
        sourceTokenDecimals: 9,
        sourceTokenAddress: 'solanaNativeAddress',
        destinationTokenAmount: '2000000000000000000',
        destinationTokenSymbol: 'MATIC',
        destinationTokenDecimals: 18,
        destinationTokenAddress: '0x0000000000000000000000000000000000000000',
        swapTokenValue: '1.0',
      });
    });

    it('should handle object response format with signature', () => {
      const mockQuoteResponse: QuoteResponseV1<string> & QuoteMetadata = {
        quote: {
          bridgeId: 'bridge1',
          bridges: ['bridge1'],
          srcChainId: ChainId.SOLANA,
          destChainId: ChainId.POLYGON,
          srcTokenAmount: '1000000000',
          destTokenAmount: '2000000000000000000',
          minDestTokenAmount: '1900000000000000000',
          srcAsset: {
            address: 'solanaNativeAddress',
            decimals: 9,
            symbol: 'SOL',
          },
          destAsset: {
            address: '0x0000000000000000000000000000000000000000',
            decimals: 18,
            symbol: 'MATIC',
          },
          steps: ['step1'],
          feeData: {
            [FeeType.METABRIDGE]: {
              amount: '100000000',
            },
          },
        },
        estimatedProcessingTimeInSeconds: 300,
        trade: 'ABCD',
        nonEvmFeesInNative: '5000',
        // QuoteMetadata fields
        sentAmount: {
          amount: '1.0',
          valueInCurrency: '100',
          usd: '100',
        },
        toTokenAmount: {
          amount: '2.0',
          valueInCurrency: '3600',
          usd: '3600',
        },
        minToTokenAmount: {
          amount: '1.9',
          valueInCurrency: '3420',
          usd: '3420',
        },
        swapRate: '2.0',
        totalNetworkFee: {
          amount: '0.1',
          valueInCurrency: '10',
          usd: '10',
        },
        totalMaxNetworkFee: {
          amount: '0.15',
          valueInCurrency: '15',
          usd: '15',
        },
        gasFee: {
          amount: '0.05',
          valueInCurrency: '5',
          usd: '5',
        },
        adjustedReturn: {
          valueInCurrency: '3585',
          usd: '3585',
        },
        cost: {
          valueInCurrency: '0.1',
          usd: '0.1',
        },
      } as never;

      const snapResponse = {
        result: {
          signature: 'solanaSignature123',
        },
      };

      const result = snaps.handleNonEvmTxResponse(
        snapResponse,
        mockQuoteResponse.trade,
        mockQuoteResponse,
        mockSolanaAccount,
      );

      expect(result.hash).toBe('solanaSignature123');
    });

    it('should handle onClientRequest response format with signature', () => {
      const mockQuoteResponse: QuoteResponseV1<string> & QuoteMetadata = {
        quote: {
          bridgeId: 'bridge1',
          bridges: ['bridge1'],
          srcChainId: ChainId.SOLANA,
          destChainId: ChainId.SOLANA,
          srcTokenAmount: '1000000000',
          destTokenAmount: '2000000000000000000',
          minDestTokenAmount: '1900000000000000000',
          srcAsset: {
            address: 'solanaNativeAddress',
            decimals: 9,
            symbol: 'SOL',
          },
          destAsset: {
            address: '0x0000000000000000000000000000000000000000',
            decimals: 18,
            symbol: 'MATIC',
          },
          steps: ['step1'],
          feeData: {
            [FeeType.METABRIDGE]: {
              amount: '100000000',
            },
          },
        },
        estimatedProcessingTimeInSeconds: 300,
        trade: 'ABCD',
        nonEvmFeesInNative: '5000',
        // QuoteMetadata fields
        sentAmount: {
          amount: '1.0',
          valueInCurrency: '100',
          usd: '100',
        },
        toTokenAmount: {
          amount: '2.0',
          valueInCurrency: '3600',
          usd: '3600',
        },
        minToTokenAmount: {
          amount: '1.9',
          valueInCurrency: '3420',
          usd: '3420',
        },
        swapRate: '2.0',
        totalNetworkFee: {
          amount: '0.1',
          valueInCurrency: '10',
          usd: '10',
        },
        totalMaxNetworkFee: {
          amount: '0.15',
          valueInCurrency: '15',
          usd: '15',
        },
        gasFee: {
          amount: '0.05',
          valueInCurrency: '5',
          usd: '5',
        },
        adjustedReturn: {
          valueInCurrency: '3585',
          usd: '3585',
        },
        cost: {
          valueInCurrency: '0.1',
          usd: '0.1',
        },
      } as never;

      const snapResponse = {
        signature: 'solanaSignature123',
      };

      const result = snaps.handleNonEvmTxResponse(
        snapResponse,
        mockQuoteResponse.trade,
        mockQuoteResponse,
        mockSolanaAccount,
      );

      expect(result.hash).toBe('solanaSignature123');
      expect(result.type).toBe(TransactionType.swap);
    });

    it('should handle object response format with txid', () => {
      const mockQuoteResponse: QuoteResponseV1<string> & QuoteMetadata = {
        quote: {
          bridgeId: 'bridge1',
          bridges: ['bridge1'],
          srcChainId: ChainId.SOLANA,
          destChainId: ChainId.POLYGON,
          srcTokenAmount: '1000000000',
          destTokenAmount: '2000000000000000000',
          minDestTokenAmount: '1900000000000000000',
          srcAsset: {
            address: 'solanaNativeAddress',
            decimals: 9,
            symbol: 'SOL',
          },
          destAsset: {
            address: '0x0000000000000000000000000000000000000000',
            decimals: 18,
            symbol: 'MATIC',
          },
          steps: ['step1'],
          feeData: {
            [FeeType.METABRIDGE]: {
              amount: '100000000',
            },
          },
        },
        estimatedProcessingTimeInSeconds: 300,
        trade: 'ABCD',
        nonEvmFeesInNative: '5000',
        // QuoteMetadata fields
        sentAmount: {
          amount: '1.0',
          valueInCurrency: '100',
          usd: '100',
        },
        toTokenAmount: {
          amount: '2.0',
          valueInCurrency: '3600',
          usd: '3600',
        },
        minToTokenAmount: {
          amount: '1.9',
          valueInCurrency: '3420',
          usd: '3420',
        },
        swapRate: '2.0',
        totalNetworkFee: {
          amount: '0.1',
          valueInCurrency: '10',
          usd: '10',
        },
        totalMaxNetworkFee: {
          amount: '0.15',
          valueInCurrency: '15',
          usd: '15',
        },
        gasFee: {
          amount: '0.05',
          valueInCurrency: '5',
          usd: '5',
        },
        adjustedReturn: {
          valueInCurrency: '3585',
          usd: '3585',
        },
        cost: {
          valueInCurrency: '0.1',
          usd: '0.1',
        },
      } as never;

      const snapResponse = {
        result: {
          txid: 'solanaTxId123',
        },
      };

      const result = snaps.handleNonEvmTxResponse(
        snapResponse,
        mockQuoteResponse.trade,
        mockQuoteResponse,
        mockSolanaAccount,
      );

      expect(result.hash).toBe('solanaTxId123');
    });

    it('should handle object response format with hash', () => {
      const mockQuoteResponse: QuoteResponseV1<string> & QuoteMetadata = {
        quote: {
          bridgeId: 'bridge1',
          bridges: ['bridge1'],
          srcChainId: ChainId.SOLANA,
          destChainId: ChainId.POLYGON,
          srcTokenAmount: '1000000000',
          destTokenAmount: '2000000000000000000',
          minDestTokenAmount: '1900000000000000000',
          srcAsset: {
            address: 'solanaNativeAddress',
            decimals: 9,
            symbol: 'SOL',
          },
          destAsset: {
            address: '0x0000000000000000000000000000000000000000',
            decimals: 18,
            symbol: 'MATIC',
          },
          steps: ['step1'],
          feeData: {
            [FeeType.METABRIDGE]: {
              amount: '100000000',
            },
          },
        },
        estimatedProcessingTimeInSeconds: 300,
        trade: 'ABCD',
        nonEvmFeesInNative: '5000',
        // QuoteMetadata fields
        sentAmount: {
          amount: '1.0',
          valueInCurrency: '100',
          usd: '100',
        },
        toTokenAmount: {
          amount: '2.0',
          valueInCurrency: '3600',
          usd: '3600',
        },
        minToTokenAmount: {
          amount: '1.9',
          valueInCurrency: '3420',
          usd: '3420',
        },
        swapRate: '2.0',
        totalNetworkFee: {
          amount: '0.1',
          valueInCurrency: '10',
          usd: '10',
        },
        totalMaxNetworkFee: {
          amount: '0.15',
          valueInCurrency: '15',
          usd: '15',
        },
        gasFee: {
          amount: '0.05',
          valueInCurrency: '5',
          usd: '5',
        },
        adjustedReturn: {
          valueInCurrency: '3585',
          usd: '3585',
        },
        cost: {
          valueInCurrency: '0.1',
          usd: '0.1',
        },
      } as never;

      const snapResponse = {
        result: {
          hash: 'solanaHash123',
        },
      };

      const result = snaps.handleNonEvmTxResponse(
        snapResponse,
        mockQuoteResponse.trade,
        mockQuoteResponse,
        mockSolanaAccount,
      );

      expect(result.hash).toBe('solanaHash123');
    });

    it('should handle object response format with txHash', () => {
      const mockQuoteResponse: QuoteResponseV1<string> & QuoteMetadata = {
        quote: {
          bridgeId: 'bridge1',
          bridges: ['bridge1'],
          srcChainId: ChainId.SOLANA,
          destChainId: ChainId.POLYGON,
          srcTokenAmount: '1000000000',
          destTokenAmount: '2000000000000000000',
          minDestTokenAmount: '1900000000000000000',
          srcAsset: {
            address: 'solanaNativeAddress',
            decimals: 9,
            symbol: 'SOL',
          },
          destAsset: {
            address: '0x0000000000000000000000000000000000000000',
            decimals: 18,
            symbol: 'MATIC',
          },
          steps: ['step1'],
          feeData: {
            [FeeType.METABRIDGE]: {
              amount: '100000000',
            },
          },
        },
        estimatedProcessingTimeInSeconds: 300,
        trade: 'ABCD',
        nonEvmFeesInNative: '5000',
        // QuoteMetadata fields
        sentAmount: {
          amount: '1.0',
          valueInCurrency: '100',
          usd: '100',
        },
        toTokenAmount: {
          amount: '2.0',
          valueInCurrency: '3600',
          usd: '3600',
        },
        minToTokenAmount: {
          amount: '1.9',
          valueInCurrency: '3420',
          usd: '3420',
        },
        swapRate: '2.0',
        totalNetworkFee: {
          amount: '0.1',
          valueInCurrency: '10',
          usd: '10',
        },
        totalMaxNetworkFee: {
          amount: '0.15',
          valueInCurrency: '15',
          usd: '15',
        },
        gasFee: {
          amount: '0.05',
          valueInCurrency: '5',
          usd: '5',
        },
        adjustedReturn: {
          valueInCurrency: '3585',
          usd: '3585',
        },
        cost: {
          valueInCurrency: '0.1',
          usd: '0.1',
        },
      } as never;

      const snapResponse = {
        result: {
          txHash: 'solanaTxHash123',
        },
      };

      const result = snaps.handleNonEvmTxResponse(
        snapResponse,
        mockQuoteResponse.trade,
        mockQuoteResponse,
        mockSolanaAccount,
      );

      expect(result.hash).toBe('solanaTxHash123');
    });

    it('should handle new unified interface response with transactionId', () => {
      const mockQuoteResponse: QuoteResponseV1<string> & QuoteMetadata = {
        quote: {
          bridgeId: 'bridge1',
          bridges: ['bridge1'],
          srcChainId: ChainId.SOLANA,
          destChainId: ChainId.POLYGON,
          srcTokenAmount: '1000000000',
          destTokenAmount: '2000000000000000000',
          minDestTokenAmount: '1900000000000000000',
          srcAsset: {
            address: 'solanaNativeAddress',
            decimals: 9,
            symbol: 'SOL',
          },
          destAsset: {
            address: '0x0000000000000000000000000000000000000000',
            decimals: 18,
            symbol: 'MATIC',
          },
          steps: ['step1'],
          feeData: {
            [FeeType.METABRIDGE]: {
              amount: '100000000',
            },
          },
        },
        estimatedProcessingTimeInSeconds: 300,
        trade: 'ABCD',
        nonEvmFeesInNative: '5000',
        // QuoteMetadata fields
        sentAmount: {
          amount: '1.0',
          valueInCurrency: '100',
          usd: '100',
        },
        toTokenAmount: {
          amount: '2.0',
          valueInCurrency: '3600',
          usd: '3600',
        },
        minToTokenAmount: {
          amount: '1.9',
          valueInCurrency: '3420',
          usd: '3420',
        },
        swapRate: '2.0',
        totalNetworkFee: {
          amount: '0.1',
          valueInCurrency: '10',
          usd: '10',
        },
        totalMaxNetworkFee: {
          amount: '0.15',
          valueInCurrency: '15',
          usd: '15',
        },
        gasFee: {
          amount: '0.05',
          valueInCurrency: '5',
          usd: '5',
        },
        adjustedReturn: {
          valueInCurrency: '3585',
          usd: '3585',
        },
        cost: {
          valueInCurrency: '0.1',
          usd: '0.1',
        },
      } as never;

      const snapResponse = { transactionId: 'new-unified-tx-id-123' };

      const result = snaps.handleNonEvmTxResponse(
        snapResponse,
        mockQuoteResponse.trade,
        mockQuoteResponse,
        mockSolanaAccount,
      );

      expect(result.hash).toBe('new-unified-tx-id-123');
      expect(result.chainId).toBe(formatChainIdToHex(ChainId.SOLANA));
      expect(result.type).toBe(TransactionType.bridge);
      expect(result.status).toBe(TransactionStatus.submitted);
      expect(result.destinationTokenAmount).toBe('2000000000000000000');
      expect(result.destinationTokenSymbol).toBe('MATIC');
      expect(result.destinationTokenDecimals).toBe(18);
      expect(result.destinationTokenAddress).toBe(
        '0x0000000000000000000000000000000000000000',
      );
      expect(result.swapTokenValue).toBe('1.0');
      expect(result.isSolana).toBe(true);
      expect(result.isBridgeTx).toBe(true);
    });

    it('should handle empty or invalid response', () => {
      const mockQuoteResponse: QuoteResponseV1<string> & QuoteMetadata = {
        quote: {
          bridgeId: 'bridge1',
          bridges: ['bridge1'],
          srcChainId: ChainId.SOLANA,
          destChainId: ChainId.POLYGON,
          srcTokenAmount: '1000000000',
          destTokenAmount: '2000000000000000000',
          minDestTokenAmount: '1900000000000000000',
          srcAsset: {
            address: 'solanaNativeAddress',
            decimals: 9,
            symbol: 'SOL',
          },
          destAsset: {
            address: '0x0000000000000000000000000000000000000000',
            decimals: 18,
            symbol: 'MATIC',
          },
          steps: ['step1'],
          feeData: {
            [FeeType.METABRIDGE]: {
              amount: '100000000',
            },
          },
        },
        estimatedProcessingTimeInSeconds: 300,
        trade: 'ABCD',
        nonEvmFeesInNative: '5000',
        // QuoteMetadata fields
        sentAmount: {
          amount: '1.0',
          valueInCurrency: '100',
          usd: '100',
        },
        toTokenAmount: {
          amount: '2.0',
          valueInCurrency: '3600',
          usd: '3600',
        },
        minToTokenAmount: {
          amount: '1.9',
          valueInCurrency: '3420',
          usd: '3420',
        },
        swapRate: '2.0',
        totalNetworkFee: {
          amount: '0.1',
          valueInCurrency: '10',
          usd: '10',
        },
        totalMaxNetworkFee: {
          amount: '0.15',
          valueInCurrency: '15',
          usd: '15',
        },
        gasFee: {
          amount: '0.05',
          valueInCurrency: '5',
          usd: '5',
        },
        adjustedReturn: {
          valueInCurrency: '3585',
          usd: '3585',
        },
        cost: {
          valueInCurrency: '0.1',
          usd: '0.1',
        },
      } as never;

      const snapResponse = { result: {} };

      const result = snaps.handleNonEvmTxResponse(
        snapResponse,
        mockQuoteResponse.trade,
        mockQuoteResponse,
        mockSolanaAccount,
      );

      expect(result.hash).toBeUndefined();
    });

    it('should handle Bitcoin transaction with PSBT and non-EVM chain ID', () => {
      const mockBitcoinQuote = {
        quote: {
          bridgeId: 'bridge1',
          bridges: ['bridge1'],
          srcChainId: 'bip122:000000000019d6689c085ae165831e93',
          destChainId: ChainId.ETH,
          srcTokenAmount: '100000',
          destTokenAmount: '1000000000000000000',
          minDestTokenAmount: '950000000000000000',
          srcAsset: {
            address: 'bc1qxxx',
            decimals: 8,
            symbol: 'BTC',
          },
          destAsset: {
            address: '0x0000000000000000000000000000000000000000',
            decimals: 18,
            symbol: 'ETH',
          },
          steps: ['step1'],
          feeData: {
            [FeeType.METABRIDGE]: {
              amount: '500',
            },
          },
        },
        estimatedProcessingTimeInSeconds: 600,
        trade: {
          unsignedPsbtBase64: 'cHNidP8BAH0CAAAAAe...',
          inputsToSign: [],
        },
        // QuoteMetadata fields
        sentAmount: {
          amount: '0.001',
          valueInCurrency: '60',
          usd: '60',
        },
        toTokenAmount: {
          amount: '1.0',
          valueInCurrency: '3000',
          usd: '3000',
        },
        minToTokenAmount: {
          amount: '0.95',
          valueInCurrency: '2850',
          usd: '2850',
        },
        swapRate: '1000',
        totalNetworkFee: {
          amount: '0.00005',
          valueInCurrency: '3',
          usd: '3',
        },
        totalMaxNetworkFee: {
          amount: '0.00007',
          valueInCurrency: '4.2',
          usd: '4.2',
        },
        gasFee: {
          amount: '0.00005',
          valueInCurrency: '3',
          usd: '3',
        },
        adjustedReturn: {
          valueInCurrency: '2997',
          usd: '2997',
        },
        cost: {
          valueInCurrency: '3',
          usd: '3',
        },
      };

      const snapResponse = { transactionId: 'btc_tx_123' };

      const result = snaps.handleNonEvmTxResponse(
        snapResponse,
        mockBitcoinQuote.trade,
        mockBitcoinQuote as never,
        mockSolanaAccount,
      );

      // Should use fallback chain ID (0x1 - Ethereum mainnet) when Bitcoin CAIP format can't be converted
      expect(result.chainId).toBe('0x1');
      expect(result.hash).toBe('btc_tx_123');
      expect(result.type).toBe(TransactionType.bridge);
      expect(result.sourceTokenSymbol).toBe('BTC');
      expect(result.destinationTokenSymbol).toBe('ETH');
      expect(result.isBridgeTx).toBe(true);
    });
  });

  describe('handleApprovalDelay', () => {
    beforeEach(() => {
      vi.useFakeTimers();
      vi.clearAllMocks();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('should delay when source chain is Linea', async () => {
      // Create a minimal mock quote response with Linea as the source chain
      const mockQuoteResponse = {
        quote: {
          srcChainId: ChainId.LINEA,
          // Other required properties with minimal values
          requestId: 'test-request-id',
          srcAsset: { address: '0x123', symbol: 'ETH', decimals: 18 },
          srcTokenAmount: '1000000000000000000',
          destChainId: ChainId.ETH,
          destAsset: { address: '0x456', symbol: 'ETH', decimals: 18 },
          destTokenAmount: '1000000000000000000',
          bridgeId: 'test-bridge',
          bridges: ['test-bridge'],
          steps: [],
          feeData: {},
        },
        // Required properties for QuoteResponseV1
        trade: {} as TxData,
        estimatedProcessingTimeInSeconds: 60,
      } as unknown as QuoteResponseV1;

      // Create a promise that will resolve after the delay
      const delayPromise = handleApprovalDelay(
        mockQuoteResponse.quote.srcChainId,
      );

      // Verify that the timer was set with the correct delay
      expect(vi.getTimerCount()).toBe(1);

      // Fast-forward the timer
      vi.advanceTimersByTime(APPROVAL_DELAY_MS);

      // Wait for the promise to resolve
      await delayPromise;

      // Verify that the timer was cleared
      expect(vi.getTimerCount()).toBe(0);
    });

    it('should delay when source chain is Base', async () => {
      // Create a minimal mock quote response with Base as the source chain
      const mockQuoteResponse = {
        quote: {
          srcChainId: ChainId.BASE,
          // Other required properties with minimal values
          requestId: 'test-request-id',
          srcAsset: { address: '0x123', symbol: 'ETH', decimals: 18 },
          srcTokenAmount: '1000000000000000000',
          destChainId: ChainId.ETH,
          destAsset: { address: '0x456', symbol: 'ETH', decimals: 18 },
          destTokenAmount: '1000000000000000000',
          bridgeId: 'test-bridge',
          bridges: ['test-bridge'],
          steps: [],
          feeData: {},
        },
        // Required properties for QuoteResponseV1
        trade: {} as TxData,
        estimatedProcessingTimeInSeconds: 60,
      } as unknown as QuoteResponseV1;

      // Create a promise that will resolve after the delay
      const delayPromise = handleApprovalDelay(
        mockQuoteResponse.quote.srcChainId,
      );

      // Verify that the timer was set with the correct delay
      expect(vi.getTimerCount()).toBe(1);

      // Fast-forward the timer
      vi.advanceTimersByTime(APPROVAL_DELAY_MS);

      // Wait for the promise to resolve
      await delayPromise;

      // Verify that the timer was cleared
      expect(vi.getTimerCount()).toBe(0);
    });

    it('should not delay when source chain is not Linea or Base', async () => {
      // Create a minimal mock quote response with a non-Linea/Base source chain
      const mockQuoteResponse = {
        quote: {
          srcChainId: ChainId.ETH,
          // Other required properties with minimal values
          requestId: 'test-request-id',
          srcAsset: { address: '0x123', symbol: 'ETH', decimals: 18 },
          srcTokenAmount: '1000000000000000000',
          destChainId: ChainId.LINEA,
          destAsset: { address: '0x456', symbol: 'ETH', decimals: 18 },
          destTokenAmount: '1000000000000000000',
          bridgeId: 'test-bridge',
          bridges: ['test-bridge'],
          steps: [],
          feeData: {},
        },
        // Required properties for QuoteResponseV1
        trade: {} as TxData,
        estimatedProcessingTimeInSeconds: 60,
      } as unknown as QuoteResponseV1;

      // Create a promise that will resolve after the delay
      const delayPromise = handleApprovalDelay(
        mockQuoteResponse.quote.srcChainId,
      );

      // Verify that no timer was set
      expect(vi.getTimerCount()).toBe(0);

      // Wait for the promise to resolve
      await delayPromise;

      // Verify that no timer was set
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  describe('handleMobileHardwareWalletDelay', () => {
    beforeEach(() => {
      vi.useFakeTimers();
      vi.clearAllMocks();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('should delay when requireApproval is true', async () => {
      // Create a promise that will resolve after the delay
      const delayPromise = handleMobileHardwareWalletDelay(true);

      // Verify that the timer was set with the correct delay (1000ms)
      expect(vi.getTimerCount()).toBe(1);

      // Fast-forward the timer by 1000ms
      vi.advanceTimersByTime(1000);

      // Wait for the promise to resolve
      await delayPromise;

      // Verify that the timer was cleared
      expect(vi.getTimerCount()).toBe(0);
    });

    it('should not delay when requireApproval is false', async () => {
      // Create a promise that will resolve without delay
      const delayPromise = handleMobileHardwareWalletDelay(false);

      // Verify that no timer was set
      expect(vi.getTimerCount()).toBe(0);

      // Wait for the promise to resolve
      await delayPromise;

      // Verify that no timer was set
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  describe('getClientRequest', () => {
    it('should generate a valid client request', () => {
      const mockQuoteResponse: Omit<QuoteResponseV1<string>, 'approval'> &
        QuoteMetadata = {
        quote: {
          bridgeId: 'bridge1',
          bridges: ['bridge1'],
          srcChainId: ChainId.SOLANA,
          destChainId: ChainId.POLYGON,
          srcTokenAmount: '1000000000',
          destTokenAmount: '2000000000000000000',
          minDestTokenAmount: '1900000000000000000',
          srcAsset: {
            address: 'solanaNativeAddress',
            decimals: 9,
            symbol: 'SOL',
          },
          destAsset: {
            address: '0x0000000000000000000000000000000000000000',
            decimals: 18,
            symbol: 'MATIC',
          },
          steps: ['step1'],
          feeData: {
            [FeeType.METABRIDGE]: {
              amount: '100000000',
            },
          },
        },
        estimatedProcessingTimeInSeconds: 300,
        trade: 'ABCD',
        // QuoteMetadata fields
        sentAmount: {
          amount: '1.0',
          valueInCurrency: '100',
          usd: '100',
        },
        toTokenAmount: {
          amount: '2.0',
          valueInCurrency: '3600',
          usd: '3600',
        },
        minToTokenAmount: {
          amount: '1.9',
          valueInCurrency: '3420',
          usd: '3420',
        },
        swapRate: '2.0',
        totalNetworkFee: {
          amount: '0.1',
          valueInCurrency: '10',
          usd: '10',
        },
        totalMaxNetworkFee: {
          amount: '0.15',
          valueInCurrency: '15',
          usd: '15',
        },
        gasFee: {
          amount: '0.05',
          valueInCurrency: '5',
          usd: '5',
        },
        adjustedReturn: {
          valueInCurrency: '3585',
          usd: '3585',
        },
        cost: {
          valueInCurrency: '0.1',
          usd: '0.1',
        },
      } as never;

      const mockAccount = {
        id: 'test-account-id',
        address: '0x123456',
        metadata: {
          snap: { id: 'test-snap-id' },
        },
      };

      const result = snaps.getClientRequest(
        mockQuoteResponse.trade,
        mockQuoteResponse.quote.srcChainId,
        mockAccount.id,
        mockAccount.metadata.snap.id,
      );

      expect(result).toMatchObject({
        origin: 'metamask',
        snapId: 'test-snap-id',
        handler: 'onClientRequest',
        request: {
          id: expect.any(String),
          jsonrpc: '2.0',
          method: 'signAndSendTransaction',
          params: {
            transaction: 'ABCD',
            scope: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
            accountId: 'test-account-id',
          },
        },
      });
    });

    it('should include Tron options, including swap asset IDs, when trade is Tron', () => {
      const tronTrade = {
        raw_data_hex: 'abcdef',
        raw_data: {
          contract: [{ type: 'TransferContract' }],
        },
        visible: true,
      } as never;

      const mockAccount = {
        id: 'test-account-id',
        metadata: {
          snap: { id: 'test-snap-id' },
        },
      };

      const sourceAssetId =
        'tron:728126428/trc20:TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';
      const destAssetId =
        'eip155:1/erc20:0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';

      const result = snaps.getClientRequest(
        tronTrade,
        ChainId.TRON,
        mockAccount.id,
        mockAccount.metadata.snap.id,
        sourceAssetId,
        destAssetId,
      );

      expect(result).toMatchObject({
        origin: 'metamask',
        snapId: 'test-snap-id',
        handler: 'onClientRequest',
        request: {
          id: expect.any(String),
          jsonrpc: '2.0',
          method: 'signAndSendTransaction',
          params: {
            transaction: 'q83v',
            scope: formatChainIdToCaip(ChainId.TRON),
            accountId: 'test-account-id',
            options: {
              visible: true,
              type: 'TransferContract',
              sourceAssetId,
              destAssetId,
            },
          },
        },
      });
    });

    it('should omit Tron asset ID options when source and destination asset IDs are not provided', () => {
      const tronTrade = {
        raw_data_hex: 'abcdef',
        raw_data: {
          contract: [{ type: 'TransferContract' }],
        },
        visible: true,
      } as never;

      const mockAccount = {
        id: 'test-account-id',
        metadata: {
          snap: { id: 'test-snap-id' },
        },
      };

      const result = snaps.getClientRequest(
        tronTrade,
        ChainId.TRON,
        mockAccount.id,
        mockAccount.metadata.snap.id,
      );

      expect(result).toMatchObject({
        origin: 'metamask',
        snapId: 'test-snap-id',
        handler: 'onClientRequest',
        request: {
          id: expect.any(String),
          jsonrpc: '2.0',
          method: 'signAndSendTransaction',
          params: {
            transaction: 'q83v',
            scope: formatChainIdToCaip(ChainId.TRON),
            accountId: 'test-account-id',
            options: {
              visible: true,
              type: 'TransferContract',
            },
          },
        },
      });
      expect(
        (result.request.params as { options: Record<string, unknown> }).options,
      ).not.toHaveProperty('sourceAssetId');
      expect(
        (result.request.params as { options: Record<string, unknown> }).options,
      ).not.toHaveProperty('destAssetId');
    });

    it('should include Stellar source and destination asset IDs as options when trade is Stellar', () => {
      const stellarTrade = {
        xdrBase64: 'AAAABg==',
      } as never;

      const mockAccount = {
        id: 'test-account-id',
        metadata: {
          snap: { id: 'test-snap-id' },
        },
      };

      const sourceAssetId = getNativeAssetForChainId(ChainId.STELLAR).assetId;
      const destAssetId = getNativeAssetForChainId(ChainId.ETH).assetId;

      const result = snaps.getClientRequest(
        stellarTrade,
        ChainId.STELLAR,
        mockAccount.id,
        mockAccount.metadata.snap.id,
        sourceAssetId,
        destAssetId,
      );

      expect(result).toMatchObject({
        origin: 'metamask',
        snapId: 'test-snap-id',
        handler: 'onClientRequest',
        request: {
          id: expect.any(String),
          jsonrpc: '2.0',
          method: 'signAndSendTransaction',
          params: {
            transaction: 'AAAABg==',
            scope: formatChainIdToCaip(ChainId.STELLAR),
            accountId: 'test-account-id',
            options: {
              sourceAssetId,
              destAssetId,
            },
          },
        },
      });
    });

    it('should omit destAssetId option for Stellar trades when destination asset ID is not provided', () => {
      const stellarTrade = {
        xdr: 'AAAABg==',
      } as never;

      const mockAccount = {
        id: 'test-account-id',
        metadata: {
          snap: { id: 'test-snap-id' },
        },
      };

      const sourceAssetId = getNativeAssetForChainId(ChainId.STELLAR).assetId;

      const result = snaps.getClientRequest(
        stellarTrade,
        ChainId.STELLAR,
        mockAccount.id,
        mockAccount.metadata.snap.id,
        sourceAssetId,
      );

      expect(result).toMatchObject({
        request: {
          params: {
            options: {
              sourceAssetId,
            },
          },
        },
      });
      expect(
        (result.request.params as { options: Record<string, unknown> }).options,
      ).not.toHaveProperty('destAssetId');
    });

    it('should include XRPL source and destination asset IDs as options when trade is XRPL', () => {
      const xrplTrade = {
        txJson: '{"TransactionType":"Payment"}',
      } as never;

      const mockAccount = {
        id: 'test-account-id',
        metadata: {
          snap: { id: 'test-snap-id' },
        },
      };

      const sourceAssetId = getNativeAssetForChainId(ChainId.XRPL).assetId;
      const destAssetId = getNativeAssetForChainId(ChainId.ETH).assetId;

      const result = snaps.getClientRequest(
        xrplTrade,
        ChainId.XRPL,
        mockAccount.id,
        mockAccount.metadata.snap.id,
        sourceAssetId,
        destAssetId,
      );

      expect(result).toMatchObject({
        origin: 'metamask',
        snapId: 'test-snap-id',
        handler: 'onClientRequest',
        request: {
          id: expect.any(String),
          jsonrpc: '2.0',
          method: 'signAndSendTransaction',
          params: {
            transaction: '{"TransactionType":"Payment"}',
            scope: formatChainIdToCaip(ChainId.XRPL),
            accountId: 'test-account-id',
            options: {
              sourceAssetId,
              destAssetId,
            },
          },
        },
      });
    });

    it('should omit destAssetId option for XRPL trades when destination asset ID is not provided', () => {
      const xrplTrade = {
        tx_blob: '1200002280',
      } as never;

      const mockAccount = {
        id: 'test-account-id',
        metadata: {
          snap: { id: 'test-snap-id' },
        },
      };

      const sourceAssetId = getNativeAssetForChainId(ChainId.XRPL).assetId;

      const result = snaps.getClientRequest(
        xrplTrade,
        ChainId.XRPL,
        mockAccount.id,
        mockAccount.metadata.snap.id,
        sourceAssetId,
      );

      expect(result).toMatchObject({
        request: {
          params: {
            options: {
              sourceAssetId,
            },
          },
        },
      });
      expect(
        (result.request.params as { options: Record<string, unknown> }).options,
      ).not.toHaveProperty('destAssetId');
    });

    it('should include Bitcoin asset ID options when asset IDs are provided', () => {
      const bitcoinTrade = {
        unsignedPsbtBase64: 'AAAABg==',
      } as never;

      const mockAccount = {
        id: 'test-account-id',
        metadata: {
          snap: { id: 'test-snap-id' },
        },
      };

      const sourceAssetId = getNativeAssetForChainId(ChainId.BTC).assetId;
      const destAssetId = getNativeAssetForChainId(ChainId.ETH).assetId;

      const result = snaps.getClientRequest(
        bitcoinTrade,
        ChainId.BTC,
        mockAccount.id,
        mockAccount.metadata.snap.id,
        sourceAssetId,
        destAssetId,
      );

      expect(result).toMatchObject({
        origin: 'metamask',
        snapId: 'test-snap-id',
        handler: 'onClientRequest',
        request: {
          id: expect.any(String),
          jsonrpc: '2.0',
          method: 'signAndSendTransaction',
          params: {
            transaction: 'AAAABg==',
            scope: formatChainIdToCaip(ChainId.BTC),
            accountId: 'test-account-id',
            options: {
              sourceAssetId,
              destAssetId,
            },
          },
        },
      });
    });

    it('should omit Bitcoin asset ID options when source and destination asset IDs are not provided', () => {
      const bitcoinTrade = {
        unsignedPsbtBase64: 'AAAABg==',
      } as never;

      const mockAccount = {
        id: 'test-account-id',
        metadata: {
          snap: { id: 'test-snap-id' },
        },
      };

      const result = snaps.getClientRequest(
        bitcoinTrade,
        ChainId.BTC,
        mockAccount.id,
        mockAccount.metadata.snap.id,
      );

      expect(result.request.params).not.toHaveProperty('options');
    });

    it('should include Solana asset ID options when asset IDs are provided', () => {
      const solanaTrade = 'ABCD' as never;

      const mockAccount = {
        id: 'test-account-id',
        metadata: {
          snap: { id: 'test-snap-id' },
        },
      };

      const sourceAssetId = getNativeAssetForChainId(ChainId.SOLANA).assetId;
      const destAssetId = getNativeAssetForChainId(ChainId.ETH).assetId;

      const result = snaps.getClientRequest(
        solanaTrade,
        ChainId.SOLANA,
        mockAccount.id,
        mockAccount.metadata.snap.id,
        sourceAssetId,
        destAssetId,
      );

      expect(result).toMatchObject({
        origin: 'metamask',
        snapId: 'test-snap-id',
        handler: 'onClientRequest',
        request: {
          id: expect.any(String),
          jsonrpc: '2.0',
          method: 'signAndSendTransaction',
          params: {
            transaction: 'ABCD',
            scope: formatChainIdToCaip(ChainId.SOLANA),
            accountId: 'test-account-id',
            options: {
              sourceAssetId,
              destAssetId,
            },
          },
        },
      });
    });

    it('should omit Solana asset ID options when source and destination asset IDs are not provided', () => {
      const solanaTrade = 'ABCD' as never;

      const mockAccount = {
        id: 'test-account-id',
        metadata: {
          snap: { id: 'test-snap-id' },
        },
      };

      const result = snaps.getClientRequest(
        solanaTrade,
        ChainId.SOLANA,
        mockAccount.id,
        mockAccount.metadata.snap.id,
      );

      expect(result.request.params).not.toHaveProperty('options');
    });
  });

  describe('getAddTransactionBatchParams', () => {
    let mockMessagingSystem: BridgeStatusControllerMessenger;
    const mockAccount = {
      id: 'test-account-id',
      address: '0xUserAddress',
      metadata: {
        keyring: { type: 'simple' },
      },
    };

    const createMockQuoteResponse = (
      overrides: {
        gasIncluded?: boolean;
        gasIncluded7702?: boolean;
        includeApproval?: boolean;
        includeResetApproval?: boolean;
      } = {},
    ): QuoteResponseV1<TxData, TxData> & QuoteMetadata =>
      ({
        quote: {
          bridgeId: 'bridge1',
          bridges: ['bridge1'],
          srcChainId: ChainId.ETH,
          destChainId: ChainId.POLYGON,
          srcTokenAmount: '1000000000000000000',
          destTokenAmount: '2000000000000000000',
          srcAsset: {
            address: '0x0000000000000000000000000000000000000000',
            decimals: 18,
            symbol: 'ETH',
          },
          destAsset: {
            address: '0x0000000000000000000000000000000000000000',
            decimals: 18,
            symbol: 'MATIC',
          },
          steps: ['step1'],
          feeData: {
            [FeeType.METABRIDGE]: {
              amount: '100000000000000000',
            },
            ...(overrides.gasIncluded7702 || overrides.gasIncluded
              ? {
                  txFee: {
                    maxFeePerGas: '50000000000000000',
                    maxPriorityFeePerGas: '50000000000000000',
                  },
                }
              : {}),
          },
          gasIncluded: overrides.gasIncluded ?? false,
          gasIncluded7702: overrides.gasIncluded7702 ?? false,
        },
        estimatedProcessingTimeInSeconds: 300,
        trade: {
          value: '0x1000',
          gasLimit: 21000,
          to: '0xBridgeContract',
          data: '0xbridgeData',
          from: '0xUserAddress',
          chainId: ChainId.ETH,
        },
        ...(overrides.includeApproval && {
          approval: {
            to: '0xTokenContract',
            data: '0xapprovalData',
            from: '0xUserAddress',
            chainId: ChainId.ETH,
          },
        }),
        ...(overrides.includeResetApproval && {
          resetApproval: {
            to: '0xTokenContract',
            data: '0xresetData',
            from: '0xUserAddress',
            chainId: ChainId.ETH,
          },
        }),
        sentAmount: {
          amount: '1.0',
          valueInCurrency: '100',
          usd: '100',
        },
        toTokenAmount: {
          amount: '2.0',
          valueInCurrency: '200',
          usd: '200',
        },
      }) as never;

    const createMockMessagingSystem = (
      estimateGasFeeOverrides: Record<string, unknown> = { estimates: {} },
    ) =>
      ({
        call: vi.fn().mockImplementation((method: string) => {
          if (method === 'AccountsController:getAccountByAddress') {
            return mockAccount;
          }
          if (method === 'NetworkController:getNetworkConfiguration') {
            return {
              chainId: '0x1',
              rpcUrl: 'https://mainnet.infura.io/v3/API_KEY',
            };
          }
          if (method === 'TransactionController:estimateGasFee') {
            return estimateGasFeeOverrides;
          }
          return;
        }),
      }) as unknown as BridgeStatusControllerMessenger;

    beforeEach(() => {
      vi.clearAllMocks();
      mockMessagingSystem = createMockMessagingSystem();
    });

    it('should handle gasIncluded7702 flag set to true', async () => {
      const mockQuoteResponse = createMockQuoteResponse({
        gasIncluded7702: true,
        includeApproval: true,
      });

      const tradeData = toQuoteAndTxMetadata({
        quoteResponse: mockQuoteResponse,
        isBridgeTx: true,
      });

      const result = await getAddTransactionBatchParams({
        tradeData,
        requireApproval: false,
        messenger: mockMessagingSystem,
        disable7702: false,
        isGasFeeSponsored: false,
        isGasFeeIncluded: true,
        atomic: true,
      });

      expect(result.disable7702).toBe(false);
      expect(result.isGasFeeIncluded).toBe(true);

      // Should use txFee for gas calculation when gasIncluded7702 is true
      expect(result.transactions).toHaveLength(2);
      expect(result.transactions[0].type).toBe(TransactionType.bridgeApproval);
      expect(result.transactions[1].type).toBe(TransactionType.bridge);
      expect(result.transactions[1].params).toMatchInlineSnapshot(`
        {
          "data": "0xbridgeData",
          "from": "0xUserAddress",
          "gas": "0x5208",
          "maxFeePerGas": "0xb1a2bc2ec50000",
          "maxPriorityFeePerGas": "0xb1a2bc2ec50000",
          "to": "0xBridgeContract",
          "value": "0x1000",
        }
      `);
    });

    it('should handle gasIncluded7702 flag set to false', async () => {
      const mockQuoteResponse = createMockQuoteResponse({
        gasIncluded7702: false,
      });

      const tradeData = toQuoteAndTxMetadata({
        quoteResponse: mockQuoteResponse,
        isBridgeTx: false,
      });
      const result = await getAddTransactionBatchParams({
        messenger: mockMessagingSystem,
        tradeData,
        disable7702: true,
        isGasFeeSponsored: false,
        isGasFeeIncluded: false,
        atomic: true,
      });

      expect(result.disable7702).toBe(true);
      expect(result.isGasFeeIncluded).toBe(false);

      // Should not use txFee for gas calculation when both gasIncluded and gasIncluded7702 are false
      expect(result.transactions).toHaveLength(1);
      expect(result.transactions[0].type).toBe(TransactionType.swap);
      expect(result.transactions[0].params).toMatchInlineSnapshot(`
        {
          "data": "0xbridgeData",
          "from": "0xUserAddress",
          "gas": "0x5208",
          "maxFeePerGas": undefined,
          "maxPriorityFeePerGas": undefined,
          "to": "0xBridgeContract",
          "value": "0x1000",
        }
      `);
    });

    it('uses swap approval when approval provided and isBridgeTx is false', async () => {
      const mockQuoteResponse = createMockQuoteResponse({
        includeApproval: true,
      });

      const tradeData = toQuoteAndTxMetadata({
        quoteResponse: mockQuoteResponse,
        isBridgeTx: false,
      });
      const result = await getAddTransactionBatchParams({
        messenger: mockMessagingSystem,
        tradeData,
      });

      expect(result.transactions).toHaveLength(2);
      expect(result.transactions[0].type).toBe(TransactionType.swapApproval);
      expect(result.transactions[1].type).toBe(TransactionType.swap);
      expect(result.transactions[1].params).toMatchInlineSnapshot(`
        {
          "data": "0xbridgeData",
          "from": "0xUserAddress",
          "gas": "0x5208",
          "maxFeePerGas": undefined,
          "maxPriorityFeePerGas": undefined,
          "to": "0xBridgeContract",
          "value": "0x1000",
        }
      `);
    });

    it('uses swap approval type for resetApproval when isBridgeTx is false', async () => {
      const mockQuoteResponse = createMockQuoteResponse({
        includeResetApproval: true,
      });

      const tradeData = toQuoteAndTxMetadata({
        quoteResponse: mockQuoteResponse,
        isBridgeTx: false,
      });
      const result = await getAddTransactionBatchParams({
        messenger: mockMessagingSystem,
        tradeData,
      });

      expect(result.transactions).toHaveLength(2);
      expect(result.transactions[0].type).toBe(TransactionType.swapApproval);
      expect(result.transactions[1].type).toBe(TransactionType.swap);
    });

    it('should handle gasIncluded with gasIncluded7702', async () => {
      const mockQuoteResponse = createMockQuoteResponse({
        gasIncluded: true,
        gasIncluded7702: false,
        includeResetApproval: true,
      });

      const tradeData = toQuoteAndTxMetadata({
        quoteResponse: mockQuoteResponse,
        isBridgeTx: true,
      });

      const result = await getAddTransactionBatchParams({
        messenger: mockMessagingSystem,
        tradeData,
        disable7702: true,
        isGasFeeSponsored: false,
        isGasFeeIncluded: false,
        atomic: true,
      });

      expect(result.disable7702).toBe(true);
      expect(result.isGasFeeIncluded).toBe(false);

      // Should use txFee for gas calculation when gasIncluded is true
      expect(result.transactions).toHaveLength(2);
      expect(result.transactions[0].type).toBe(TransactionType.bridgeApproval);
      expect(result.transactions[1].type).toBe(TransactionType.bridge);
      expect(result.transactions[1].params).toMatchInlineSnapshot(`
        {
          "data": "0xbridgeData",
          "from": "0xUserAddress",
          "gas": "0x5208",
          "maxFeePerGas": "0xb1a2bc2ec50000",
          "maxPriorityFeePerGas": "0xb1a2bc2ec50000",
          "to": "0xBridgeContract",
          "value": "0x1000",
        }
      `);
    });

    it('should set isGasFeeIncluded to false and set disable7702 to true when gasIncluded7702 is undefined', async () => {
      const mockQuoteResponse = createMockQuoteResponse({
        gasIncluded7702: undefined,
      });

      const tradeData = toQuoteAndTxMetadata({
        quoteResponse: mockQuoteResponse,
        isBridgeTx: false,
      });
      const result = await getAddTransactionBatchParams({
        messenger: mockMessagingSystem,
        tradeData,
        disable7702: true,
        isGasFeeSponsored: false,
        isGasFeeIncluded: false,
        atomic: true,
      });

      expect(result.isGasFeeIncluded).toBe(false);
      expect(result.disable7702).toBe(true);
      expect(result).toMatchInlineSnapshot(`
        {
          "atomic": true,
          "disable7702": true,
          "from": "0xUserAddress",
          "isGasFeeIncluded": false,
          "isGasFeeSponsored": false,
          "isInternal": true,
          "networkClientId": undefined,
          "origin": "metamask",
          "requireApproval": false,
          "transactions": [
            {
              "assetsFiatValues": {
                "receiving": "200",
                "sending": "100",
              },
              "params": {
                "data": "0xbridgeData",
                "from": "0xUserAddress",
                "gas": "0x5208",
                "maxFeePerGas": undefined,
                "maxPriorityFeePerGas": undefined,
                "to": "0xBridgeContract",
                "value": "0x1000",
              },
              "type": "swap",
            },
          ],
        }
      `);
    });

    it('should set isGasFeeIncluded to true and disable7702 to false when gasIncluded7702 is true', async () => {
      const mockQuoteResponse = createMockQuoteResponse({
        gasIncluded7702: true,
      });

      const tradeData = toQuoteAndTxMetadata({
        quoteResponse: mockQuoteResponse,
        isBridgeTx: false,
      });
      const result = await getAddTransactionBatchParams({
        messenger: mockMessagingSystem,
        tradeData,
        disable7702: false,
        isGasFeeSponsored: false,
        isGasFeeIncluded: true,
        atomic: true,
      });

      expect(result.isGasFeeIncluded).toBe(true);
      expect(result.disable7702).toBe(false);
      expect(result).toMatchInlineSnapshot(`
        {
          "atomic": true,
          "disable7702": false,
          "from": "0xUserAddress",
          "isGasFeeIncluded": true,
          "isGasFeeSponsored": false,
          "isInternal": true,
          "networkClientId": undefined,
          "origin": "metamask",
          "requireApproval": false,
          "transactions": [
            {
              "assetsFiatValues": {
                "receiving": "200",
                "sending": "100",
              },
              "params": {
                "data": "0xbridgeData",
                "from": "0xUserAddress",
                "gas": "0x5208",
                "maxFeePerGas": "0xb1a2bc2ec50000",
                "maxPriorityFeePerGas": "0xb1a2bc2ec50000",
                "to": "0xBridgeContract",
                "value": "0x1000",
              },
              "type": "swap",
            },
          ],
        }
      `);
    });

    it('should set isGasFeeIncluded to false and disable7702 to true when gasIncluded7702 is false', async () => {
      const mockQuoteResponse = createMockQuoteResponse({
        gasIncluded7702: false,
      });

      const tradeData = toQuoteAndTxMetadata({
        quoteResponse: mockQuoteResponse,
        isBridgeTx: false,
      });
      const result = await getAddTransactionBatchParams({
        messenger: mockMessagingSystem,
        tradeData,
        disable7702: true,
        isGasFeeIncluded: false,
        isGasFeeSponsored: false,
        atomic: true,
      });

      expect(result.isGasFeeIncluded).toBe(false);
      expect(result.disable7702).toBe(true);
      expect(result).toMatchInlineSnapshot(`
        {
          "atomic": true,
          "disable7702": true,
          "from": "0xUserAddress",
          "isGasFeeIncluded": false,
          "isGasFeeSponsored": false,
          "isInternal": true,
          "networkClientId": undefined,
          "origin": "metamask",
          "requireApproval": false,
          "transactions": [
            {
              "assetsFiatValues": {
                "receiving": "200",
                "sending": "100",
              },
              "params": {
                "data": "0xbridgeData",
                "from": "0xUserAddress",
                "gas": "0x5208",
                "maxFeePerGas": undefined,
                "maxPriorityFeePerGas": undefined,
                "to": "0xBridgeContract",
                "value": "0x1000",
              },
              "type": "swap",
            },
          ],
        }
      `);
    });

    it('should enable 7702 but include gas fields when isDelegatedAccount is true and gasIncluded7702 is false', async () => {
      const mockQuoteResponse = createMockQuoteResponse({
        gasIncluded7702: false,
      });

      const mockMessenger = createMockMessagingSystem({
        estimates: {
          type: GasFeeEstimateType.FeeMarket,
          medium: {
            maxFeePerGas: '0xabc',
            maxPriorityFeePerGas: '0xdef',
          },
        },
      });
      const callSpy = vi.spyOn(mockMessenger, 'call');

      const tradeData = toQuoteAndTxMetadata({
        quoteResponse: mockQuoteResponse,
        isBridgeTx: true,
      });
      const result = await getAddTransactionBatchParams({
        messenger: mockMessenger,
        isDelegatedAccount: true,
        tradeData,
        disable7702: false,
        isGasFeeSponsored: Boolean(mockQuoteResponse.quote.gasSponsored),
        isGasFeeIncluded: Boolean(mockQuoteResponse.quote.gasIncluded7702),
      });

      // 7702 should be enabled for delegated accounts
      expect(result.disable7702).toBe(false);
      // Gas is NOT sponsored
      expect(result.isGasFeeIncluded).toBe(false);
      expect(callSpy.mock.calls).toMatchInlineSnapshot(`
        [
          [
            "AccountsController:getAccountByAddress",
            "0xUserAddress",
          ],
          [
            "NetworkController:findNetworkClientIdByChainId",
            "0x1",
          ],
          [
            "TransactionController:estimateGasFee",
            {
              "chainId": "0x1",
              "networkClientId": undefined,
              "transactionParams": {
                "data": "0xbridgeData",
                "from": "0xUserAddress",
                "gas": "0x5208",
                "to": "0xBridgeContract",
                "value": "0x1000",
              },
            },
          ],
        ]
      `);
      // Transaction params should include gas fields
      expect(result.transactions).toHaveLength(1);
      // TxFee values from the estimateGasFee call
      expect(result.transactions[0].params).toMatchInlineSnapshot(`
        {
          "data": "0xbridgeData",
          "from": "0xUserAddress",
          "gas": "0x5208",
          "maxFeePerGas": "0xabc",
          "maxPriorityFeePerGas": "0xdef",
          "to": "0xBridgeContract",
          "value": "0x1000",
        }
      `);
    });

    it('should enable 7702 and omit gas fields when isDelegatedAccount is true and gasIncluded7702 is true', async () => {
      const mockQuoteResponse = createMockQuoteResponse({
        gasIncluded7702: true,
      });

      const callSpy = vi.spyOn(mockMessagingSystem, 'call');

      const tradeData = toQuoteAndTxMetadata({
        quoteResponse: mockQuoteResponse,
        isBridgeTx: true,
      });

      const result = await getAddTransactionBatchParams({
        tradeData,
        messenger: mockMessagingSystem,
        isDelegatedAccount: true,
        disable7702: false,
        isGasFeeSponsored: Boolean(mockQuoteResponse.quote.gasSponsored),
        isGasFeeIncluded: Boolean(mockQuoteResponse.quote.gasIncluded7702),
      });

      // 7702 should be enabled
      expect(result.disable7702).toBe(false);
      // Gas IS sponsored
      expect(result.isGasFeeIncluded).toBe(true);
      // Gas estimation should NOT have been called (skipped because gas is sponsored)
      expect(
        callSpy.mock.calls.filter(
          ([action]) => action === 'TransactionController:estimateGasFee',
        ),
      ).toHaveLength(0);
      // Transaction params should NOT include gas fields
      expect(result.transactions).toHaveLength(1);
      // These are the txFee values from the quote response
      expect(result.transactions[0].params).toMatchInlineSnapshot(`
        {
          "data": "0xbridgeData",
          "from": "0xUserAddress",
          "gas": "0x5208",
          "maxFeePerGas": "0xb1a2bc2ec50000",
          "maxPriorityFeePerGas": "0xb1a2bc2ec50000",
          "to": "0xBridgeContract",
          "value": "0x1000",
        }
      `);
    });
  });

  describe('findAndUpdateTransactionsInBatch', () => {
    const batchId = 'test-batch-id';

    const findAndUpdateTransactionsInBatch = ({
      messenger,
      batchId: inputBatchId,
      tradeData,
    }: {
      messenger: BridgeStatusControllerMessenger;
      batchId: string;
      tradeData: QuoteAndTxMetadata[];
    }) => {
      const quoteAndTxMetas = findAllTransactionsInBatch({
        messenger,
        batchId: inputBatchId,
        tradeData,
      });

      const updatedQuoteAndTxMetas = updateTransactionsInBatch({
        messenger,
        allTradesWithMetadata: quoteAndTxMetas,
      });

      return {
        approvalMeta: updatedQuoteAndTxMetas.find(
          ({ type, txMeta }) => isApprovalTx(type) && txMeta,
        )?.txMeta,
        tradeMeta: updatedQuoteAndTxMetas.find(
          ({ type, txMeta }) => isTradeTx(type) && txMeta,
        )?.txMeta,
      };
    };
    const createMockTransaction = (overrides: {
      id: string;
      batchId?: string;
      data?: string;
      authorizationList?: string[];
      delegationAddress?: string;
      type?: TransactionType;
    }) => ({
      id: overrides.id,
      batchId: overrides.batchId ?? batchId,
      txParams: {
        data: overrides.data ?? '0xdefaultData',
        ...(overrides.authorizationList && {
          authorizationList: overrides.authorizationList,
        }),
      },
      ...(overrides.delegationAddress && {
        delegationAddress: overrides.delegationAddress,
      }),
      ...(overrides.type && { type: overrides.type }),
    });

    // Helper function to create mock messaging system with transactions
    const createMockMessagingSystemWithTxs = (
      txs: ReturnType<typeof createMockTransaction>[],
    ) => {
      return {
        call: vi.fn((method: string, ..._args: unknown[]) => {
          if (method === 'TransactionController:getState') {
            return { transactions: txs };
          }
          if (method === 'TransactionController:updateTransaction') {
            return {
              transactionMeta: { id: 'tx1', type: TransactionType.swap },
            };
          }
          return;
        }),
      } as unknown as BridgeStatusControllerMessenger;
    };

    it('should update transaction types for 7702 swap transactions', () => {
      const txs = [
        createMockTransaction({
          id: 'tx1',
          data: '0xbatchExecuteData',
          authorizationList: ['0xAuth1'], // 7702 transaction
          type: TransactionType.batch,
        }),
        createMockTransaction({
          id: 'tx2',
          data: '0xapprovalData',
        }),
      ];
      const mockMessagingSystem = createMockMessagingSystemWithTxs(txs);
      const callSpy = vi.spyOn(mockMessagingSystem, 'call');

      const tradeData = [
        {
          tx: { data: '0xswapData' },
          type: TransactionType.swap,
        },
        {
          tx: { data: '0xapprovalData' },
          type: TransactionType.swapApproval,
        },
      ] as unknown as QuoteAndTxMetadata[];

      findAndUpdateTransactionsInBatch({
        messenger: mockMessagingSystem,
        batchId,
        tradeData,
      });

      expect(
        callSpy.mock.calls.filter(
          ([action]) => action === 'TransactionController:updateTransaction',
        ),
      ).toMatchInlineSnapshot(`
        [
          [
            "TransactionController:updateTransaction",
            {
              "batchId": "test-batch-id",
              "id": "tx1",
              "txParams": {
                "authorizationList": [
                  "0xAuth1",
                ],
                "data": "0xbatchExecuteData",
              },
              "type": "swap",
            },
            "Update tx type to swap",
          ],
          [
            "TransactionController:updateTransaction",
            {
              "batchId": "test-batch-id",
              "id": "tx2",
              "txParams": {
                "data": "0xapprovalData",
              },
              "type": "swapApproval",
            },
            "Update tx type to swapApproval",
          ],
        ]
      `);
    });

    it('should handle 7702 transactions with delegationAddress', () => {
      const txs = [
        createMockTransaction({
          id: 'tx1',
          data: '0xbatchData',
          delegationAddress: '0xDelegationAddress', // 7702 transaction marker
          type: TransactionType.batch,
        }),
      ];

      const mockMessenger = createMockMessagingSystemWithTxs(txs);
      const callSpy = vi.spyOn(mockMessenger, 'call');
      const tradeData = [
        {
          tx: { data: '0xswapData' },
          type: TransactionType.swap,
        },
      ] as unknown as QuoteAndTxMetadata[];

      findAndUpdateTransactionsInBatch({
        messenger: mockMessenger,
        batchId,
        tradeData,
      });

      // Should identify and update 7702 transaction with delegationAddress
      expect(
        callSpy.mock.calls.find(
          ([action]) => action === 'TransactionController:updateTransaction',
        ),
      ).toMatchInlineSnapshot(`
        [
          "TransactionController:updateTransaction",
          {
            "batchId": "test-batch-id",
            "delegationAddress": "0xDelegationAddress",
            "id": "tx1",
            "txParams": {
              "data": "0xbatchData",
            },
            "type": "swap",
          },
          "Update tx type to swap",
        ]
      `);
    });

    it('should handle 7702 approval transactions', () => {
      const txs = [
        createMockTransaction({
          id: 'tx1',
          data: '0xapprovalData',
          authorizationList: ['0xAuth1'], // 7702 transaction
        }),
      ];

      const mockMessenger = createMockMessagingSystemWithTxs(txs);
      const callSpy = vi.spyOn(mockMessenger, 'call');

      const tradeData = [
        {
          tx: { data: '0xapprovalData' },
          type: TransactionType.swapApproval,
        },
      ] as unknown as QuoteAndTxMetadata[];
      findAndUpdateTransactionsInBatch({
        messenger: mockMessenger,
        batchId,
        tradeData,
      });

      // Should match 7702 approval transaction by data
      expect(
        callSpy.mock.calls.filter(
          (call) => call[0] === 'TransactionController:updateTransaction',
        ),
      ).toMatchInlineSnapshot(`
        [
          [
            "TransactionController:updateTransaction",
            {
              "batchId": "test-batch-id",
              "id": "tx1",
              "txParams": {
                "authorizationList": [
                  "0xAuth1",
                ],
                "data": "0xapprovalData",
              },
              "type": "swapApproval",
            },
            "Update tx type to swapApproval",
          ],
        ]
      `);
    });

    it('should handle non-7702 transactions normally', () => {
      const txs = [
        createMockTransaction({
          id: 'tx1',
          data: '0xswapData',
        }),
        createMockTransaction({
          id: 'tx2',
          data: '0xapprovalData',
        }),
      ];

      const mockMessenger = createMockMessagingSystemWithTxs(txs);
      const callSpy = vi.spyOn(mockMessenger, 'call');
      const tradeData = [
        {
          tx: { data: '0xswapData' },
          type: TransactionType.bridge,
        },
        {
          tx: { data: '0xapprovalData' },
          type: TransactionType.bridgeApproval,
        },
      ] as unknown as QuoteAndTxMetadata[];

      findAndUpdateTransactionsInBatch({
        messenger: mockMessenger,
        batchId,
        tradeData,
      });

      // Should update regular transactions by matching data
      expect(
        callSpy.mock.calls.filter(
          (call) => call[0] === 'TransactionController:updateTransaction',
        ),
      ).toMatchInlineSnapshot(`
        [
          [
            "TransactionController:updateTransaction",
            {
              "batchId": "test-batch-id",
              "id": "tx1",
              "txParams": {
                "data": "0xswapData",
              },
              "type": "bridge",
            },
            "Update tx type to bridge",
          ],
          [
            "TransactionController:updateTransaction",
            {
              "batchId": "test-batch-id",
              "id": "tx2",
              "txParams": {
                "data": "0xapprovalData",
              },
              "type": "bridgeApproval",
            },
            "Update tx type to bridgeApproval",
          ],
        ]
      `);
    });

    it('should not update transactions without matching batchId', () => {
      const txs = [
        createMockTransaction({
          id: 'tx1',
          batchId: 'different-batch-id',
          data: '0xswapData',
        }),
      ];

      const mockMessagingSystem = createMockMessagingSystemWithTxs(txs);
      const callSpy = vi.spyOn(mockMessagingSystem, 'call');
      const tradeData = [
        {
          tx: { data: '0xswapData' },
          type: TransactionType.swap,
        },
      ] as unknown as QuoteAndTxMetadata[];

      findAndUpdateTransactionsInBatch({
        messenger: mockMessagingSystem,
        batchId,
        tradeData,
      });

      // Should not update transactions with different batchId
      expect(
        callSpy.mock.calls.filter(
          (call) => call[0] === 'TransactionController:updateTransaction',
        ),
      ).toHaveLength(0);
    });

    it('should handle 7702 bridge transactions', () => {
      const txs = [
        createMockTransaction({
          id: 'tx1',
          data: '0xbatchData',
          authorizationList: ['0xAuth1'],
          type: TransactionType.batch,
        }),
      ];

      const mockMessagingSystem = createMockMessagingSystemWithTxs(txs);

      const tradeData = [
        {
          tx: { data: '0xbridgeData' },
          type: TransactionType.bridge,
        },
      ] as unknown as QuoteAndTxMetadata[];

      // Test with bridge transaction — should match batch type for 7702
      const result = findAndUpdateTransactionsInBatch({
        messenger: mockMessagingSystem,
        batchId,
        tradeData,
      });

      // Should match since 7702 bridge transactions use batch type
      expect(mockMessagingSystem.call).toHaveBeenCalledWith(
        'TransactionController:updateTransaction',
        {
          batchId,
          id: 'tx1',
          txParams: {
            authorizationList: ['0xAuth1'],
            data: '0xbatchData',
          },
          type: TransactionType.bridge,
        },
        'Update tx type to bridge',
      );
      expect(result.tradeMeta).toStrictEqual(
        expect.objectContaining({ id: 'tx1', type: TransactionType.bridge }),
      );
    });

    it('should handle 7702 bridgeApproval transactions by matching data', () => {
      const txs = [
        createMockTransaction({
          id: 'tx1',
          data: '0xapprovalData',
          authorizationList: ['0xAuth1'],
          type: TransactionType.batch,
        }),
      ];

      const mockMessagingSystem = createMockMessagingSystemWithTxs(txs);

      const tradeData = [
        {
          tx: { data: '0xapprovalData' },
          type: TransactionType.bridgeApproval,
        },
      ] as unknown as QuoteAndTxMetadata[];

      const result = findAndUpdateTransactionsInBatch({
        messenger: mockMessagingSystem,
        batchId,
        tradeData,
      });

      expect(mockMessagingSystem.call).toHaveBeenCalledWith(
        'TransactionController:updateTransaction',
        {
          batchId,
          id: 'tx1',
          txParams: {
            authorizationList: ['0xAuth1'],
            data: '0xapprovalData',
          },
          type: TransactionType.bridgeApproval,
        },
        'Update tx type to bridgeApproval',
      );
      expect(result.approvalMeta).toStrictEqual(
        expect.objectContaining({
          id: 'tx1',
          type: TransactionType.bridgeApproval,
        }),
      );
    });
  });
});
