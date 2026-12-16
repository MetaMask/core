/* eslint-disable @typescript-eslint/explicit-function-return-type */
/* eslint-disable vitest/no-restricted-matchers */
import type {
  AssetsControllerAddCustomAssetAction,
  AssetsControllerGetAssetsAction,
} from '@metamask/assets-controller';
import { deriveStateFromMetadata } from '@metamask/base-controller';
import type {
  BridgeControllerMessenger,
  QuoteResponseV1,
  QuoteMetadata,
  TxData,
  TronTradeData,
} from '@metamask/bridge-controller';
import {
  ActionTypes,
  ChainId,
  FeeType,
  StatusTypes,
  getNativeAssetForChainId,
  FeatureId,
  getQuotesReceivedProperties,
  UnifiedSwapBridgeEventName,
  MetaMetricsSwapsEventSource,
  mergeQuoteMetadata,
  validateQuoteResponseV1,
  toQuoteResponseV2,
} from '@metamask/bridge-controller';
import { numberToHex } from '@metamask/byte-utils';
import type { Hex } from '@metamask/byte-utils';
import type { TraceRequest } from '@metamask/controller-utils';
import { Messenger, MOCK_ANY_NAMESPACE } from '@metamask/messenger';
import type {
  MessengerActions,
  MessengerEvents,
  MockAnyNamespace,
} from '@metamask/messenger';
import type { NetworkState, Provider } from '@metamask/network-controller';
import {
  CHAIN_IDS,
  GasFeeEstimateType,
  TransactionType,
  TransactionStatus,
} from '@metamask/transaction-controller';
import type {
  TransactionMeta,
  TransactionParams,
} from '@metamask/transaction-controller';
import type { CaipAssetType } from '@metamask/utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock, MockInstance } from 'vitest';

import { flushPromises } from '../../../tests/vitest/helpers.js';
import { BridgeStatusController } from './bridge-status-controller.js';
import {
  BRIDGE_STATUS_CONTROLLER_NAME,
  DEFAULT_BRIDGE_STATUS_CONTROLLER_STATE,
  DEFAULT_MAX_PENDING_HISTORY_ITEM_AGE_MS,
  MAX_ATTEMPTS,
  TraceName,
} from './constants.js';
import {
  QUOTE_STATUS_BACKFILL_WINDOW_MS,
  QuoteStatusState,
} from './quote-status-manager/constants.js';
import { QuoteStatusManager } from './quote-status-manager/quotes-status-manager.js';
import { BridgeClientId } from './types.js';
import type {
  BridgeId,
  StartPollingForBridgeTxStatusArgs,
  BridgeHistoryItem,
  BridgeStatusControllerState,
  BridgeStatusControllerMessenger,
  StatusResponse,
} from './types.js';
import * as bridgeStatusUtils from './utils/bridge-status.js';
import * as historyUtils from './utils/history.js';
import * as metricsUtils from './utils/metrics.js';
import * as transactionUtils from './utils/transaction.js';

type AllBridgeStatusControllerActions =
  MessengerActions<BridgeStatusControllerMessenger>;

type AllBridgeStatusControllerEvents =
  MessengerEvents<BridgeStatusControllerMessenger>;

type AllBridgeControllerActions = MessengerActions<BridgeControllerMessenger>;

type AllBridgeControllerEvents = MessengerEvents<BridgeControllerMessenger>;

type RootMessenger = Messenger<
  MockAnyNamespace,
  AllBridgeStatusControllerActions | AllBridgeControllerActions,
  AllBridgeStatusControllerEvents | AllBridgeControllerEvents
>;

vi.mock('uuid', () => ({
  v4: () => 'test-uuid-1234',
}));

const mockIsEthUsdt = vi.fn();
vi.mock(import('@metamask/bridge-controller'), async (importOriginal) => ({
  ...(await importOriginal()),
  isEthUsdt: (): boolean => mockIsEthUsdt(),
}));

const mockGenerateBatchId = vi.fn();
vi.mock(import('@metamask/transaction-controller'), async (importOriginal) => ({
  ...(await importOriginal()),
  generateBatchId: (): `0x${string}` => mockGenerateBatchId(),
}));

const EMPTY_INIT_STATE: BridgeStatusControllerState = {
  ...DEFAULT_BRIDGE_STATUS_CONTROLLER_STATE,
};

const MockStatusResponse = {
  getPending: ({
    srcTxHash = '0xsrcTxHash1',
    srcChainId = 42161,
    destChainId = 10,
  } = {}) => ({
    status: 'PENDING' as StatusTypes,
    srcChain: {
      chainId: srcChainId,
      txHash: srcTxHash === 'undefined' ? undefined : srcTxHash,
      amount: '991250000000000',
      token: {
        address: '0x0000000000000000000000000000000000000000',
        chainId: srcChainId,
        symbol: 'ETH',
        decimals: 18,
        name: 'ETH',
        coinKey: 'ETH',
        logoURI:
          'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2/logo.png',
        priceUSD: '2518.47',
        icon: 'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2/logo.png',
      },
    },
    destChain: {
      chainId: destChainId,
      token: {},
    },
  }),
  getComplete: ({
    srcTxHash = '0xsrcTxHash1',
    destTxHash = '0xdestTxHash1',
    srcChainId = 42161,
    destChainId = 10,
  } = {}) => ({
    status: 'COMPLETE' as StatusTypes,
    isExpectedToken: true,
    bridge: 'across' as BridgeId,
    srcChain: {
      chainId: srcChainId,
      txHash: srcTxHash,
      amount: '991250000000000',
      token: {
        address: '0x0000000000000000000000000000000000000000',
        assetId: `eip155:${srcChainId}/slip44:60` as CaipAssetType,
        chainId: srcChainId,
        symbol: 'ETH',
        decimals: 18,
        name: 'ETH',
        coinKey: 'ETH',
        logoURI:
          'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2/logo.png',
        priceUSD: '2478.7',
        icon: 'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2/logo.png',
      },
    },
    destChain: {
      chainId: destChainId,
      txHash: destTxHash,
      amount: '990654755978611',
      token: {
        address: '0x0000000000000000000000000000000000000000',
        chainId: destChainId,
        symbol: 'ETH',
        decimals: 18,
        name: 'ETH',
        coinKey: 'ETH',
        logoURI:
          'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2/logo.png',
        priceUSD: '2478.63',
        icon: 'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2/logo.png',
      },
    },
  }),
  getFailed: ({
    srcTxHash = '0xsrcTxHash1',
    srcChainId = 42161,
    destChainId = 10,
  } = {}): StatusResponse => ({
    status: 'FAILED' as StatusTypes,
    bridge: 'debridge',
    srcChain: {
      chainId: srcChainId,
      txHash: srcTxHash,
      amount: '991250000000000',
      token: {
        address: '0x0000000000000000000000000000000000000000',
        assetId: `eip155:${srcChainId}/slip44:60`,
        chainId: srcChainId,
        symbol: 'ETH',
        decimals: 18,
        name: 'ETH',
        coinKey: 'ETH',
        iconUrl:
          'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2/logo.png',
        icon: 'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2/logo.png',
      },
    },
    destChain: {
      chainId: destChainId,
      token: {},
    },
  }),
};

const getMockQuote = ({ srcChainId = 42161, destChainId = 10 } = {}) => ({
  requestId: '197c402f-cb96-4096-9f8c-54aed84ca776',
  srcChainId,
  srcTokenAmount: '991250000000000',
  srcAsset: {
    address: '0x0000000000000000000000000000000000000000',
    assetId: `eip155:${srcChainId}/slip44:60` as CaipAssetType,
    chainId: srcChainId,
    symbol: 'ETH',
    decimals: 18,
    name: 'ETH',
    coinKey: 'ETH',
    logoURI:
      'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2/logo.png',
    priceUSD: '2478.7',
    icon: 'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2/logo.png',
  },
  destChainId,
  destTokenAmount: '990654755978612',
  minDestTokenAmount: '941000000000000',
  destAsset: {
    address: '0x0000000000000000000000000000000000000000',
    assetId: `eip155:${destChainId}/slip44:60` as CaipAssetType,
    chainId: destChainId,
    symbol: 'ETH',
    decimals: 18,
    name: 'ETH',
    coinKey: 'ETH',
    logoURI:
      'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2/logo.png',
    priceUSD: '2478.63',
    icon: 'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2/logo.png',
  },
  feeData: {
    metabridge: {
      amount: '8750000000000',
      asset: {
        address: '0x0000000000000000000000000000000000000000',
        assetId: `eip155:${srcChainId}/slip44:60` as CaipAssetType,
        chainId: srcChainId,
        symbol: 'ETH',
        decimals: 18,
        name: 'ETH',
        coinKey: 'ETH',
        logoURI:
          'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2/logo.png',
        priceUSD: '2478.7',
        icon: 'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2/logo.png',
      },
    },
  },
  bridgeId: 'lifi',
  bridges: ['across'],
  steps: [
    {
      action: 'bridge' as ActionTypes,
      srcChainId,
      destChainId,
      protocol: {
        name: 'across',
        displayName: 'Across',
        icon: 'https://raw.githubusercontent.com/lifinance/types/main/src/assets/icons/bridges/acrossv2.png',
      },
      srcAsset: {
        address: '0x0000000000000000000000000000000000000000',
        assetId: `eip155:${srcChainId}/slip44:60` as CaipAssetType,
        chainId: srcChainId,
        symbol: 'ETH',
        decimals: 18,
        name: 'ETH',
        coinKey: 'ETH',
        logoURI:
          'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2/logo.png',
        priceUSD: '2478.7',
        icon: 'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2/logo.png',
      },
      destAsset: {
        address: '0x0000000000000000000000000000000000000000',
        assetId: `eip155:${destChainId}/slip44:60` as CaipAssetType,
        chainId: destChainId,
        symbol: 'ETH',
        decimals: 18,
        name: 'ETH',
        coinKey: 'ETH',
        logoURI:
          'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2/logo.png',
        priceUSD: '2478.63',
        icon: 'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2/logo.png',
      },
      srcAmount: '991250000000000',
      destAmount: '990654755978612',
    },
  ],
});

const getMockStartPollingForBridgeTxStatusArgs = ({
  txMetaId = 'bridgeTxMetaId1',
  srcTxHash = '0xsrcTxHash1',
  account = '0xaccount1',
  srcChainId = 42161,
  destChainId = 10,
  isStxEnabled = false,
} = {}): StartPollingForBridgeTxStatusArgs => ({
  bridgeTxMeta: {
    id: txMetaId,
    hash: srcTxHash === 'undefined' ? undefined : srcTxHash,
  },
  quoteResponse: {
    ...{
      quote: getMockQuote({ srcChainId, destChainId }),
      trade: {
        chainId: srcChainId,
        to: '0x23981fC34e69eeDFE2BD9a0a9fCb0719Fe09DbFC',
        from: account as Hex,
        value: '0x038d7ea4c68000',
        data: '0x3ce33bff0000000000000000000000000000000000000000000000000000000000000080000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000038d7ea4c6800000000000000000000000000000000000000000000000000000000000000000c0000000000000000000000000000000000000000000000000000000000000000d6c6966694164617074657256320000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000001c0000000000000000000000000e397c4883ec89ed4fc9d258f00c689708b2799c9000000000000000000000000e397c4883ec89ed4fc9d258f00c689708b2799c9000000000000000000000000000000000000000000000000000000000000000a000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000038589602234000000000000000000000000000000000000000000000000000000000000000140000000000000000000000000000000000000000000000000000007f544a44c0000000000000000000000000056ca675c3633cc16bd6849e2b431d4e8de5e23bf000000000000000000000000000000000000000000000000000000000000006c5a39b10a4f4f0747826140d2c5fe6ef47965741f6f7a4734bf784bf3ae3f24520000000a000222266cc2dca0671d2a17ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffd00dfeeddeadbeef8932eb23bad9bddb5cf81426f78279a53c6c3b7100000000000000000000000000000000000000009ce3c510b3f58edc8d53ae708056e30926f62d0b42d5c9b61c391bb4e8a2c1917f8ed995169ffad0d79af2590303e83c57e15a9e0b248679849556c2e03a1c811b',
        gasLimit: 282915,
      },
      approval: undefined,
      estimatedProcessingTimeInSeconds: 15,
    },
    ...{
      sentAmount: {
        amount: '1.234',
        valueInCurrency: undefined,
        usd: undefined,
      },
      toTokenAmount: {
        amount: '1.234',
        valueInCurrency: undefined,
        usd: undefined,
      },
      minToTokenAmount: {
        amount: '1.17',
        valueInCurrency: undefined,
        usd: undefined,
      },
      totalNetworkFee: {
        amount: '1.234',
        valueInCurrency: undefined,
        usd: undefined,
      },
      gasFee: {
        total: { amount: '1.234', valueInCurrency: undefined, usd: '2.5778' },
      },
      adjustedReturn: { valueInCurrency: undefined, usd: undefined },
      swapRate: '1.234',
      cost: { valueInCurrency: undefined, usd: undefined },
    },
  },
  accountAddress: account,
  startTime: 1729964825189,
  slippagePercentage: 0,
  initialDestAssetBalance: undefined,
  targetContractAddress: '0x23981fC34e69eeDFE2BD9a0a9fCb0719Fe09DbFC',
  isStxEnabled,
  location: MetaMetricsSwapsEventSource.MainView,
});

const MockTxHistory = {
  getInitNoSrcTxHash: ({
    txMetaId = 'bridgeTxMetaId1',
    actionId = undefined,
    account = '0xaccount1',
    srcChainId = 42161,
    destChainId = 10,
    srcTxHash = '0xsrcTxHash1',
  } = {}): Record<string, BridgeHistoryItem> => ({
    [txMetaId]: {
      txMetaId,
      actionId,
      originalTransactionId: txMetaId,
      quote: getMockQuote({ srcChainId, destChainId }),
      startTime: 1729964825189,
      estimatedProcessingTimeInSeconds: 15,
      slippagePercentage: 0,
      account,
      targetContractAddress: '0x23981fC34e69eeDFE2BD9a0a9fCb0719Fe09DbFC',
      initialDestAssetBalance: undefined,
      pricingData: { amountSent: '1.234' },
      status: MockStatusResponse.getPending({
        srcTxHash,
        srcChainId,
      }),
      hasApprovalTx: false,
      approvalTxId: undefined,
      location: undefined,
    },
  }),
  getInit: ({
    txMetaId = 'bridgeTxMetaId1',
    actionId = undefined,
    account = '0xaccount1',
    srcChainId = 42161,
    destChainId = 10,
  } = {}): Record<string, BridgeHistoryItem> => ({
    [txMetaId]: {
      txMetaId,
      actionId,
      originalTransactionId: txMetaId,
      quote: getMockQuote({ srcChainId, destChainId }),
      startTime: 1729964825189,
      estimatedProcessingTimeInSeconds: 15,
      slippagePercentage: 0,
      account,
      targetContractAddress: '0x23981fC34e69eeDFE2BD9a0a9fCb0719Fe09DbFC',
      initialDestAssetBalance: undefined,
      pricingData: { amountSent: '1.234' },
      status: MockStatusResponse.getPending({
        srcChainId,
      }),
      hasApprovalTx: false,
      location: undefined,
    },
  }),
  getPending: ({
    txMetaId = 'bridgeTxMetaId1',
    batchId = undefined,
    actionId = undefined,
    approvalTxId = undefined,
    srcTxHash = '0xsrcTxHash1',
    account = '0xaccount1',
    srcChainId = 42161,
    destChainId = 10,
    featureId = undefined,
    attempts = undefined as BridgeHistoryItem['attempts'],
    startTime = 1729964825189,
  } = {}): Record<string, BridgeHistoryItem> => ({
    [txMetaId]: {
      txMetaId,
      actionId,
      originalTransactionId: txMetaId,
      batchId,
      quote: getMockQuote({ srcChainId, destChainId }),
      startTime,
      estimatedProcessingTimeInSeconds: 15,
      slippagePercentage: 0,
      account,
      status: MockStatusResponse.getPending({
        srcTxHash,
        srcChainId,
      }),
      targetContractAddress: '0x23981fC34e69eeDFE2BD9a0a9fCb0719Fe09DbFC',
      initialDestAssetBalance: undefined,
      pricingData: {
        amountSent: '1.234',
        amountSentInUsd: undefined,
        quotedGasAmount: '1.234',
        quotedGasInUsd: '2.5778',
        quotedReturnInUsd: undefined,
      },
      approvalTxId,
      isStxEnabled: false,
      hasApprovalTx: false,
      completionTime: undefined,
      attempts,
      featureId,
      location: MetaMetricsSwapsEventSource.MainView,
      quoteId: undefined,
    },
  }),
  getUnknown: ({
    txMetaId = 'bridgeTxMetaId2',
    actionId = undefined,
    srcTxHash = '0xsrcTxHash2',
    account = '0xaccount1',
    srcChainId = 42161,
    destChainId = 10,
  } = {}): Record<string, BridgeHistoryItem> => ({
    [txMetaId]: {
      txMetaId,
      actionId,
      originalTransactionId: txMetaId,
      quote: getMockQuote({ srcChainId, destChainId }),
      startTime: 1729964825189,
      estimatedProcessingTimeInSeconds: 15,
      slippagePercentage: 0,
      account,
      status: {
        status: StatusTypes.UNKNOWN,
        srcChain: {
          chainId: srcChainId,
          txHash: srcTxHash,
        },
      },
      targetContractAddress: '0x23981fC34e69eeDFE2BD9a0a9fCb0719Fe09DbFC',
      initialDestAssetBalance: undefined,
      pricingData: {
        amountSent: '1.234',
        amountSentInUsd: undefined,
        quotedGasInUsd: undefined,
        quotedReturnInUsd: undefined,
      },
      approvalTxId: undefined,
      hasApprovalTx: false,
      completionTime: undefined,
      location: undefined,
      quoteId: undefined,
    },
  }),
  getPendingSwap: ({
    txMetaId = 'swapTxMetaId1',
    actionId = undefined,
    srcTxHash = '0xsrcTxHash1',
    account = '0xaccount1',
    srcChainId = 42161,
    destChainId = 42161,
    featureId = undefined,
    startTime = 1729964825189,
  } = {}): Record<string, BridgeHistoryItem> => ({
    [txMetaId]: {
      txMetaId,
      actionId,
      originalTransactionId: txMetaId,
      quote: getMockQuote({ srcChainId, destChainId }),
      startTime,
      estimatedProcessingTimeInSeconds: 15,
      slippagePercentage: 0,
      account,
      status: MockStatusResponse.getPending({
        srcTxHash,
        srcChainId,
      }),
      targetContractAddress: '0x23981fC34e69eeDFE2BD9a0a9fCb0719Fe09DbFC',
      initialDestAssetBalance: undefined,
      pricingData: {
        amountSent: '1.234',
        amountSentInUsd: undefined,
        quotedGasInUsd: undefined,
        quotedReturnInUsd: undefined,
      },
      approvalTxId: undefined,
      isStxEnabled: false,
      hasApprovalTx: false,
      completionTime: undefined,
      featureId,
      location: undefined,
      quoteId: undefined,
    },
  }),
  getComplete: ({
    txMetaId = 'bridgeTxMetaId1',
    actionId = undefined,
    batchId = undefined,
    srcTxHash = '0xsrcTxHash1',
    account = '0xaccount1',
    srcChainId = 42161,
    destChainId = 10,
  } = {}): Record<string, BridgeHistoryItem> => ({
    [txMetaId]: {
      txMetaId,
      actionId,
      originalTransactionId: txMetaId,
      batchId,
      featureId: undefined,
      quote: getMockQuote({ srcChainId, destChainId }),
      startTime: 1729964825189,
      completionTime: 1736277625746,
      estimatedProcessingTimeInSeconds: 15,
      slippagePercentage: 0,
      account,
      status: MockStatusResponse.getComplete({ srcTxHash }),
      targetContractAddress: '0x23981fC34e69eeDFE2BD9a0a9fCb0719Fe09DbFC',
      initialDestAssetBalance: undefined,
      pricingData: {
        amountSent: '1.234',
        amountSentInUsd: undefined,
        quotedGasAmount: '1.234',
        quotedGasInUsd: '2.5778',
        quotedReturnInUsd: undefined,
      },
      approvalTxId: undefined,
      isStxEnabled: true,
      hasApprovalTx: false,
      attempts: undefined,
      location: MetaMetricsSwapsEventSource.MainView,
      quoteId: undefined,
    },
  }),
};

const addTransactionBatchFn = vi.fn();

const createTraceCallback = (traceRequests: TraceRequest[]) =>
  vi
    .fn()
    .mockImplementation(
      async (request: TraceRequest, callback?: () => unknown) => {
        traceRequests.push(request);
        return await callback?.();
      },
    );

const getSwapOperationCompletedTrace = (
  traceRequests: TraceRequest[],
): TraceRequest | undefined =>
  traceRequests.find(({ name }) => name === TraceName.SwapOperationCompleted);

function getRootMessenger(): RootMessenger {
  return new Messenger({ namespace: MOCK_ANY_NAMESPACE });
}

function getControllerMessenger(
  rootMessenger: RootMessenger,
): BridgeStatusControllerMessenger {
  const messenger = new Messenger({
    namespace: BRIDGE_STATUS_CONTROLLER_NAME,
    parent: rootMessenger,
  }) as unknown as BridgeStatusControllerMessenger;
  rootMessenger.delegate({
    messenger,
    actions: [
      'AccountsController:getAccountByAddress',
      'AssetsController:addCustomAsset',
      'AssetsController:getAssets',
      'NetworkController:findNetworkClientIdByChainId',
      'NetworkController:getState',
      'NetworkController:getNetworkClientById',
      'SnapController:handleRequest',
      'TransactionController:getState',
      'TransactionController:updateTransaction',
      'TransactionController:addTransaction',
      'TransactionController:estimateGasFee',
      'TransactionController:isAtomicBatchSupported',
      'BridgeController:trackUnifiedSwapBridgeEvent',
      'BridgeController:stopPollingForQuotes',
      'RemoteFeatureFlagController:getState',
      'AuthenticationController:getBearerToken',
      'KeyringController:signTypedMessage',
    ],
    events: [
      'TransactionController:transactionStatusUpdated',
      'MultichainTransactionsController:transactionConfirmed',
      'MultichainTransactionsController:transactionFailed',
    ],
  });
  return messenger;
}

const MOCK_IMPORT_ACCOUNT_ID = 'mock-account-id-1';

type AddCustomAssetMock = Mock<AssetsControllerAddCustomAssetAction['handler']>;

type GetAssetsMock = Mock<AssetsControllerGetAssetsAction['handler']>;

/**
 * Replaces the default `getAccountByAddress`, `addCustomAsset` and
 * `getAssets` handlers with mocks used to assert the destination asset import.
 *
 * @param rootMessenger - The root messenger with default handlers registered.
 * @param options - Handler overrides.
 * @param options.addCustomAsset - The `addCustomAsset` handler, or `null` to
 * leave the action unregistered.
 * @param options.getAssets - The `getAssets` handler, or `null` to leave the
 * action unregistered.
 * @param options.account - The account returned by `getAccountByAddress`, or
 * `null` to simulate an account that cannot be found.
 * @returns The registered mocks.
 */
function registerDestinationAssetImportHandlers(
  rootMessenger: RootMessenger,
  {
    addCustomAsset = vi
      .fn<AssetsControllerAddCustomAssetAction['handler']>()
      .mockResolvedValue(undefined),
    getAssets = vi
      .fn<AssetsControllerGetAssetsAction['handler']>()
      .mockResolvedValue({}),
    account = {
      id: MOCK_IMPORT_ACCOUNT_ID,
      address: '0xaccount1',
      metadata: { keyring: { type: 'any' } },
    },
  }: {
    addCustomAsset?: AddCustomAssetMock | null;
    getAssets?: GetAssetsMock | null;
    account?: Record<string, unknown> | null;
  } = {},
): {
  addCustomAsset: AddCustomAssetMock | null;
  getAssets: GetAssetsMock | null;
  getAccountByAddress: Mock;
} {
  const getAccountByAddress = vi.fn().mockReturnValue(account ?? undefined);
  rootMessenger.unregisterActionHandler(
    'AccountsController:getAccountByAddress',
  );
  rootMessenger.registerActionHandler(
    'AccountsController:getAccountByAddress',
    getAccountByAddress,
  );
  rootMessenger.unregisterActionHandler('AssetsController:addCustomAsset');
  if (addCustomAsset) {
    rootMessenger.registerActionHandler(
      'AssetsController:addCustomAsset',
      addCustomAsset,
    );
  }
  rootMessenger.unregisterActionHandler('AssetsController:getAssets');
  if (getAssets) {
    rootMessenger.registerActionHandler(
      'AssetsController:getAssets',
      getAssets,
    );
  }
  return { addCustomAsset, getAssets, getAccountByAddress };
}

function registerDefaultActionHandlers(
  rootMessenger: RootMessenger,
  {
    account = '0xaccount1',
    srcChainId = 42161,
    txHash = '0xsrcTxHash1',
    txMetaId = 'bridgeTxMetaId1',
    status = TransactionStatus.confirmed,
    provider,
    maxPendingHistoryItemAgeMs = DEFAULT_MAX_PENDING_HISTORY_ITEM_AGE_MS,
  }: {
    account?: string;
    srcChainId?: number;
    txHash?: string;
    txMetaId?: string;
    status?: TransactionStatus;
    provider?: 'undefined' | Partial<Provider>;
    maxPendingHistoryItemAgeMs?: number;
  } = {},
) {
  rootMessenger.registerActionHandler(
    'AccountsController:getAccountByAddress',
    () =>
      ({
        address: account,
        metadata: { keyring: { type: 'any' } },
      }) as never,
  );

  rootMessenger.registerActionHandler(
    'AssetsController:addCustomAsset',
    vi
      .fn<AssetsControllerAddCustomAssetAction['handler']>()
      .mockResolvedValue(undefined),
  );

  rootMessenger.registerActionHandler(
    'AssetsController:getAssets',
    vi.fn<AssetsControllerGetAssetsAction['handler']>().mockResolvedValue({}),
  );

  rootMessenger.registerActionHandler(
    'BridgeController:trackUnifiedSwapBridgeEvent',
    vi.fn(),
  );

  rootMessenger.registerActionHandler(
    'NetworkController:findNetworkClientIdByChainId',
    () => {
      if (provider === 'undefined') {
        throw new Error('Provider is undefined');
      }
      return 'networkClientId';
    },
  );

  rootMessenger.registerActionHandler(
    'NetworkController:getState',
    () =>
      ({
        selectedNetworkClientId: 'networkClientId',
      }) as NetworkState,
  );

  const mockProvider = {
    request: vi.fn().mockResolvedValue('0xreceipt1'),
    sendAsync: vi.fn(),
    send: vi.fn(),
    ...(provider && provider !== 'undefined' ? provider : {}),
  };

  rootMessenger.registerActionHandler(
    'NetworkController:getNetworkClientById',
    () =>
      ({
        configuration: {
          chainId: numberToHex(srcChainId),
        } as never,
        provider: mockProvider as never,
      }) as never,
  );

  rootMessenger.registerActionHandler(
    'TransactionController:getState',
    () =>
      ({
        transactions: [
          {
            id: txMetaId === 'undefined' ? undefined : txMetaId,
            hash: txHash,
            status,
          } as TransactionMeta,
        ],
      }) as never,
  );

  rootMessenger.registerActionHandler(
    'RemoteFeatureFlagController:getState',
    () => ({
      remoteFeatureFlags: {
        bridgeConfig: {
          maxPendingHistoryItemAgeMs,
        },
      },
      cacheTimestamp: 1776474747215,
    }),
  );

  rootMessenger.registerActionHandler(
    'AuthenticationController:getBearerToken',
    () => Promise.resolve('auth-token'),
  );
}

type WithControllerCallback<ReturnValue> = (payload: {
  controller: BridgeStatusController;
  rootMessenger: RootMessenger;
  messenger: BridgeStatusControllerMessenger;
  startPollingForBridgeTxStatusSpy: Mock;
}) => Promise<ReturnValue> | ReturnValue;

type WithControllerOptions = {
  options?: Partial<ConstructorParameters<typeof BridgeStatusController>[0]>;
  mockMessengerCall?: Mock;
};

let mockTraceFn: Mock;

async function withController<ReturnValue>(
  ...args:
    | [WithControllerCallback<ReturnValue>]
    | [WithControllerOptions, WithControllerCallback<ReturnValue>]
): Promise<ReturnValue> {
  const [{ options = {}, mockMessengerCall = undefined }, testFunction] =
    args.length === 2 ? args : [{}, args[0]];
  const rootMessenger = getRootMessenger();
  const messenger = getControllerMessenger(rootMessenger);
  if (mockMessengerCall) {
    vi.spyOn(messenger, 'call').mockImplementation(mockMessengerCall);
  }
  const controller = new BridgeStatusController({
    messenger,
    clientId: BridgeClientId.EXTENSION,
    clientProduct: 'test-client-product',
    fetchFn: vi.fn(),
    addTransactionBatchFn,
    traceFn: mockTraceFn,
    ...options,
  });
  const startPollingForBridgeTxStatusSpy = vi.fn();
  if (mockMessengerCall) {
    vi.spyOn(controller, 'startPolling').mockImplementation(
      startPollingForBridgeTxStatusSpy,
    );
  }
  return await testFunction({
    controller,
    rootMessenger,
    messenger,
    startPollingForBridgeTxStatusSpy,
  });
}

const executePollingWithPendingStatus = async () => {
  // Setup
  vi.useFakeTimers();
  const fetchBridgeTxStatusSpy = vi
    .spyOn(bridgeStatusUtils, 'fetchBridgeTxStatus')
    .mockResolvedValueOnce({
      status: MockStatusResponse.getPending(),
      validationFailures: [],
    });

  const rootMessenger = getRootMessenger();
  registerDefaultActionHandlers(rootMessenger);
  const messenger = getControllerMessenger(rootMessenger);
  const bridgeStatusController = new BridgeStatusController({
    messenger,
    clientId: BridgeClientId.EXTENSION,
    clientProduct: 'test-client-product',
    fetchFn: vi.fn(),
    addTransactionBatchFn: vi.fn(),
    config: {},
    traceFn: mockTraceFn,
  });
  const startPollingSpy = vi.spyOn(bridgeStatusController, 'startPolling');

  // Execution
  rootMessenger.call(
    'BridgeStatusController:startPollingForBridgeTxStatus',
    getMockStartPollingForBridgeTxStatusArgs(),
  );
  fetchBridgeTxStatusSpy.mockImplementationOnce(async () => {
    return {
      status: MockStatusResponse.getPending(),
      validationFailures: [],
    };
  });
  vi.advanceTimersByTime(10000);
  await flushPromises();

  return {
    bridgeStatusController,
    rootMessenger,
    startPollingSpy,
    fetchBridgeTxStatusSpy,
  };
};

// Define mocks at the top level
const mockSelectedAccount = {
  id: 'test-account-id',
  address: '0xaccount1',
  type: 'eth',
  metadata: {
    keyring: {
      type: ['any'],
    },
  },
};

describe('BridgeStatusController constructor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.clearAllTimers();
  });

  it('should setup correctly', async () => {
    await withController(async ({ controller }) => {
      expect(controller.state).toStrictEqual(EMPTY_INIT_STATE);
    });
  });

  it('rehydrates the tx history state', async () => {
    await withController(
      { options: { state: { txHistory: MockTxHistory.getPending() } } },
      async ({ controller }) => {
        // Assertion
        expect(controller.state.txHistory).toMatchSnapshot();
        controller.stopAllPolling();
      },
    );
  });

  it('restarts polling for history items that are not complete', async () => {
    // Setup
    vi.useFakeTimers();
    const fetchBridgeTxStatusSpy = vi.spyOn(
      bridgeStatusUtils,
      'fetchBridgeTxStatus',
    );
    const provider = {
      request: vi.fn().mockResolvedValueOnce('txReceipt1'),
    };

    vi.spyOn(historyUtils, 'isHistoryItemTooOld').mockReturnValue(false);

    await withController(
      {
        options: {
          state: {
            txHistory: {
              ...MockTxHistory.getPending(),
              ...MockTxHistory.getUnknown(),
              ...MockTxHistory.getPendingSwap({
                srcTxHash: '0xswapSrcTxHash',
              }),
              ...MockTxHistory.getInitNoSrcTxHash({
                txMetaId: 'oldBridgeTxMetaId',
                srcTxHash: '0xoldSrcTxHash',
              }),
            },
          },
          fetchFn: vi
            .fn()
            .mockResolvedValueOnce(MockStatusResponse.getPending())
            .mockResolvedValueOnce(MockStatusResponse.getComplete())
            .mockResolvedValueOnce(MockStatusResponse.getPending()),
        },
      },
      async ({ controller, rootMessenger }) => {
        registerDefaultActionHandlers(rootMessenger, {
          provider,
        });
        const initialStatuses = {
          bridgeTxMetaId1: 'PENDING',
          bridgeTxMetaId2: 'UNKNOWN',
          swapTxMetaId1: 'PENDING',
          oldBridgeTxMetaId: 'PENDING',
        };
        expect(
          Object.entries(controller.state.txHistory).reduce(
            (acc, [key, value]) => ({
              ...acc,
              [key]: value.status.status,
            }),
            {},
          ),
        ).toStrictEqual(initialStatuses);

        expect(
          Object.entries(controller.state.txHistory).reduce(
            (acc, [key, value]) => ({
              ...acc,
              [key]: value.status.srcChain.txHash,
            }),
            {},
          ),
        ).toMatchInlineSnapshot(`
            {
              "bridgeTxMetaId1": "0xsrcTxHash1",
              "bridgeTxMetaId2": "0xsrcTxHash2",
              "oldBridgeTxMetaId": "0xoldSrcTxHash",
              "swapTxMetaId1": "0xswapSrcTxHash",
            }
          `);

        vi.advanceTimersByTime(10000);
        await flushPromises();

        // Assertions
        expect(fetchBridgeTxStatusSpy).toHaveBeenCalledTimes(3);
        expect(provider.request.mock.calls.flat()).toMatchInlineSnapshot(`[]`);

        expect(controller.state.txHistory.bridgeTxMetaId1.status.status).toBe(
          StatusTypes.PENDING,
        );
        expect(controller.state.txHistory.bridgeTxMetaId2.status.status).toBe(
          StatusTypes.COMPLETE,
        );
        expect(controller.state.txHistory.swapTxMetaId1.status.status).toBe(
          StatusTypes.PENDING,
        );
        expect(controller.state.txHistory.oldBridgeTxMetaId.status.status).toBe(
          StatusTypes.PENDING,
        );
        controller.stopAllPolling();
      },
    );
  });

  it.each([
    {
      title: 'tx hash, provider returns receipt',
      txHash: '0xsrcTxHash2',
      providerAction: async () => await Promise.resolve('txReceipt1'),
      expectedHistoryTxMetaId: 'unknownTxMetaId1',
      expectedStatusFetchCount: 1,
    },
    {
      title: 'tx hash, provider returns receipt, status is complete',
      txHash: '0xsrcTxHash2',
      providerAction: async () => await Promise.resolve('txReceipt1'),
      expectedHistoryTxMetaId: 'unknownTxMetaId1',
      expectedStatusFetchCount: 1,
      statusResponse: MockStatusResponse.getComplete,
    },
    {
      title: 'tx hash, provider returns no receipt',
      txHash: '0xsrcTxHash2',
      providerAction: async () => await Promise.resolve(),
      expectedStatusFetchCount: 1,
    },
    {
      title: 'tx hash, provider throws error',
      txHash: '0xsrcTxHash2',
      providerAction: async () =>
        await Promise.reject(new Error('Provider error')),
      expectedStatusFetchCount: 1,
    },
    {
      title: 'tx hash, no provider',
      txHash: '0xsrcTxHash2',
      provider: 'undefined' as const,
      expectedStatusFetchCount: 1,
      expectedHistoryTxMetaId: 'unknownTxMetaId1',
    },
    {
      title: 'no tx hash, has txMeta',
      txMeta: {
        id: 'txMetaId2',
        hash: '0xsrcTxHash3',
      },
      expectedStatusFetchCount: 1,
    },
    {
      title: 'no tx hash, no txMeta',
      txMeta: {
        id: 'undefined',
      },
    },
    {
      title: 'solana srcChainId, no tx hash, no txMeta',
      txMeta: {
        id: 'solanaTxMetaId1',
      },
      srcChainId: ChainId.SOLANA,
      expectedStatusFetchCount: 1,
      txHash: 'solanaTxHash',
    },
    {
      title: 'no txHash, no txMeta, provider returns no receipt',
      txMeta: {
        id: 'undefined',
      },
      providerAction: async () => await Promise.resolve(),
    },
    {
      title: 'no txHash, no txMeta, provider returns receipt',
      txMeta: {
        id: 'undefined',
      },
      providerAction: async () => await Promise.resolve('txReceipt1'),
    },
    {
      title: 'no txHash, no txMeta, provider throws error',
      txMeta: {
        id: 'undefined',
      },
      providerAction: async () =>
        await Promise.reject(new Error('Provider error')),
    },
  ])(
    'when history has $title and is older than 2 days',
    async ({
      txHash = 'undefined',
      providerAction = () => Promise.resolve(),
      txMeta,
      expectedHistoryTxMetaId,
      srcChainId,
      provider: providerParam,
      expectedStatusFetchCount = 0,
      statusResponse = MockStatusResponse.getPending,
    }) => {
      // Setup
      vi.useFakeTimers();
      const fetchBridgeTxStatusSpy = vi.spyOn(
        bridgeStatusUtils,
        'fetchBridgeTxStatus',
      );
      const provider = {
        request: vi
          .fn()
          .mockImplementationOnce(async () => await providerAction()),
      };
      const consoleWarnSpy = vi
        .spyOn(console, 'warn')
        .mockImplementationOnce(() => vi.fn());

      const [historyKey, txHistoryItem] = Object.entries(
        MockTxHistory.getPending({
          txMetaId: txMeta?.id ?? 'unknownTxMetaId1',
          srcTxHash: txHash,
          srcChainId,
        }),
      )[0];

      const startTime =
        Date.now() - DEFAULT_MAX_PENDING_HISTORY_ITEM_AGE_MS - 1000;

      await withController(
        {
          options: {
            state: {
              txHistory: {
                [historyKey]: {
                  ...txHistoryItem,
                  attempts: undefined,
                  startTime,
                },
              },
            },
            fetchFn: vi.fn().mockResolvedValueOnce(
              statusResponse({
                srcTxHash: txMeta?.hash ?? txHash,
              }),
            ),
          },
        },
        async ({ controller, rootMessenger, messenger }) => {
          const stopPollingSpy = vi.spyOn(
            controller,
            'stopPollingByPollingToken',
          );
          const messengerCallSpy = vi.spyOn(messenger, 'call');

          registerDefaultActionHandlers(rootMessenger, {
            provider: providerParam ?? provider,
            txMetaId: txMeta?.id,
            txHash: txMeta?.hash,
          });
          controller.startPolling({ bridgeTxMetaId: historyKey });

          expect(
            controller.state.txHistory[historyKey].status.status,
          ).toStrictEqual(StatusTypes.PENDING);

          vi.advanceTimersByTime(11000);
          await flushPromises();

          // Assertions
          expect(fetchBridgeTxStatusSpy.mock.calls).toHaveLength(
            expectedStatusFetchCount,
          );
          expect(controller.state.txHistory[historyKey]?.txMetaId).toBe(
            expectedHistoryTxMetaId,
          );
          expect(
            consoleWarnSpy.mock.calls.map((call) => JSON.stringify(call)),
          ).toStrictEqual([]);

          expect(controller.state.txHistory[historyKey]?.status.status).toBe(
            expectedHistoryTxMetaId ? statusResponse()?.status : undefined,
          );
          expect(
            controller.state.txHistory[historyKey]?.attempts?.counter,
          ).toBeUndefined();

          // Should always stop polling for the tx after 2 days
          expect(stopPollingSpy.mock.calls).toStrictEqual(
            expectedHistoryTxMetaId &&
              statusResponse()?.status !== StatusTypes.COMPLETE
              ? []
              : [['test-uuid-1234']],
          );

          expect(
            controller.state.txHistory[historyKey]?.status.srcChain.txHash,
          ).toBe(expectedHistoryTxMetaId ? txHash : undefined);

          expect(provider.request.mock.calls.flat()).toMatchSnapshot(
            'provider tx receipt calls',
          );

          expect(
            messengerCallSpy.mock.calls.find(
              (call) =>
                call[1] === UnifiedSwapBridgeEventName.PollingStatusUpdated,
            ),
          ).toStrictEqual(
            expectedHistoryTxMetaId
              ? undefined
              : [
                  'BridgeController:trackUnifiedSwapBridgeEvent',
                  'Unified SwapBridge Polling Status Updated',
                  {
                    account_hardware_type: null,
                    action_type: 'swapbridge-v1',
                    actual_time_minutes: 0,
                    allowance_reset_transaction: undefined,
                    approval_transaction: undefined,
                    chain_id_destination: 'eip155:10',
                    // eslint-disable-next-line vitest/no-conditional-expect
                    chain_id_source: expect.any(String),
                    custom_slippage: false,
                    destination_transaction: 'PENDING',
                    feature_id: 'unified_swap_bridge',
                    gas_included: false,
                    gas_included_7702: false,
                    is_hardware_wallet: false,
                    location: 'Main View',
                    polling_status: 'invalid_transaction_hash',
                    price_impact: 0,
                    provider: 'lifi_across',
                    quote_vs_execution_ratio: 0,
                    quoted_time_minutes: 0.25,
                    quoted_vs_used_gas_ratio: 0,
                    retry_attempts: 0,
                    security_warnings: [],
                    slippage_limit: 0,
                    // eslint-disable-next-line vitest/no-conditional-expect
                    source_transaction: expect.any(String),
                    stx_enabled: false,
                    swap_type: 'crosschain',
                    token_address_destination: 'eip155:10/slip44:60',
                    // eslint-disable-next-line vitest/no-conditional-expect
                    token_address_source: expect.any(String),
                    token_security_type_destination: null,
                    token_symbol_destination: 'ETH',
                    token_symbol_source: 'ETH',
                    usd_actual_gas: 0,
                    usd_actual_return: 0,
                    usd_amount_source: 0,
                    usd_quoted_gas: 2.5778,
                    usd_quoted_return: 0,
                  },
                ],
          );

          vi.advanceTimersByTime(11000);
          await flushPromises();

          // Assertions
          expect(controller.state.txHistory[historyKey]?.status.status).toBe(
            expectedHistoryTxMetaId ? statusResponse()?.status : undefined,
          );
        },
      );
    },
  );
});

describe('BridgeStatusController', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.clearAllTimers();
    vi.spyOn(historyUtils, 'isHistoryItemTooOld').mockReturnValue(false);
    mockTraceFn = vi.fn(async (_request, fn): Promise<void> => await fn?.());
    mockGenerateBatchId.mockReturnValue('0x1234BatchId');
  });

  describe('startPolling - error handling', () => {
    const consoleFn = console.warn;
    let consoleFnSpy: MockInstance;

    beforeEach(() => {
      vi.clearAllMocks();
      vi.clearAllTimers();
      // eslint-disable-next-line no-empty-function
      consoleFnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    });

    afterEach(() => {
      console.warn = consoleFn;
    });

    it('should handle network errors during fetchBridgeTxStatus', async () => {
      // Setup
      vi.useFakeTimers();
      const fetchBridgeTxStatusSpy = vi.spyOn(
        bridgeStatusUtils,
        'fetchBridgeTxStatus',
      );

      await withController(
        {
          options: {
            fetchFn: vi.fn().mockRejectedValueOnce(new Error('Network error')),
          },
        },
        async ({ controller, rootMessenger }) => {
          registerDefaultActionHandlers(rootMessenger);

          // Execution
          rootMessenger.call(
            'BridgeStatusController:startPollingForBridgeTxStatus',
            getMockStartPollingForBridgeTxStatusArgs(),
          );

          // Trigger polling
          vi.advanceTimersByTime(10000);
          await flushPromises();

          // Assertions
          expect(fetchBridgeTxStatusSpy).toHaveBeenCalledTimes(1);
          // Transaction should still be in history but status should remain unchanged
          expect(controller.state.txHistory).toHaveProperty('bridgeTxMetaId1');
          expect(controller.state.txHistory.bridgeTxMetaId1.status.status).toBe(
            'PENDING',
          );

          // Should increment attempts counter
          expect(
            controller.state.txHistory.bridgeTxMetaId1.attempts?.counter,
          ).toBe(1);
          expect(
            controller.state.txHistory.bridgeTxMetaId1.attempts
              ?.lastAttemptTime,
          ).toBeDefined();

          controller.stopAllPolling();
          expect(consoleFnSpy.mock.calls).toMatchInlineSnapshot(`
            [
              [
                "Failed to fetch bridge tx status",
                [Error: Network error],
              ],
            ]
          `);
        },
      );
    });

    it('should stop polling after max attempts are reached', async () => {
      // Setup
      vi.useFakeTimers();
      const fetchBridgeTxStatusSpy = vi.spyOn(
        bridgeStatusUtils,
        'fetchBridgeTxStatus',
      );

      await withController(
        {
          options: {
            fetchFn: vi.fn().mockRejectedValue(new Error('Persistent error')),
          },
        },
        async ({ controller, rootMessenger }) => {
          registerDefaultActionHandlers(rootMessenger);

          // Execution
          rootMessenger.call(
            'BridgeStatusController:startPollingForBridgeTxStatus',
            getMockStartPollingForBridgeTxStatusArgs(),
          );

          // Trigger polling with exponential backoff timing
          for (let i = 0; i < MAX_ATTEMPTS * 2; i++) {
            vi.advanceTimersByTime(10_000 * 2 ** i);
            await flushPromises();
          }

          // Assertions
          expect(fetchBridgeTxStatusSpy).toHaveBeenCalledTimes(MAX_ATTEMPTS);
          expect(
            controller.state.txHistory.bridgeTxMetaId1?.attempts?.counter,
          ).toBe(MAX_ATTEMPTS);

          // Verify polling stops after max attempts - even with a long wait, no more calls
          const callCountBeforeExtraTime =
            fetchBridgeTxStatusSpy.mock.calls.length;
          vi.advanceTimersByTime(1_000_000_000);
          await flushPromises();
          expect(fetchBridgeTxStatusSpy).toHaveBeenCalledTimes(
            callCountBeforeExtraTime,
          );
          controller.stopAllPolling();
          expect(consoleFnSpy.mock.calls).toMatchInlineSnapshot(`
            [
              [
                "Failed to fetch bridge tx status",
                [Error: Persistent error],
              ],
              [
                "Failed to fetch bridge tx status",
                [Error: Persistent error],
              ],
              [
                "Failed to fetch bridge tx status",
                [Error: Persistent error],
              ],
              [
                "Failed to fetch bridge tx status",
                [Error: Persistent error],
              ],
              [
                "Failed to fetch bridge tx status",
                [Error: Persistent error],
              ],
              [
                "Failed to fetch bridge tx status",
                [Error: Persistent error],
              ],
              [
                "Failed to fetch bridge tx status",
                [Error: Persistent error],
              ],
            ]
          `);
        },
      );
    });
  });

  describe('startPollingForBridgeTxStatus', () => {
    it('throws error when bridgeTxMeta.id is not provided', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const argsWithoutId = getMockStartPollingForBridgeTxStatusArgs();
        // Remove the id from bridgeTxMeta
        argsWithoutId.bridgeTxMeta = {} as never;

        expect(() => {
          rootMessenger.call(
            'BridgeStatusController:startPollingForBridgeTxStatus',
            argsWithoutId,
          );
        }).toThrow(
          'Cannot start polling: bridgeTxMeta.id is required for polling',
        );

        controller.stopAllPolling();
      });
    });

    it('throws error when bridgeTxMeta is undefined', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const argsWithoutMeta = getMockStartPollingForBridgeTxStatusArgs();
        // Remove bridgeTxMeta entirely
        argsWithoutMeta.bridgeTxMeta = undefined;

        expect(() => {
          rootMessenger.call(
            'BridgeStatusController:startPollingForBridgeTxStatus',
            argsWithoutMeta,
          );
        }).toThrow(
          'Cannot start polling: bridgeTxMeta.id is required for polling',
        );

        controller.stopAllPolling();
      });
    });

    it('sets the inital tx history state', async () => {
      await withController(
        {
          options: {
            fetchFn: vi
              .fn()
              .mockResolvedValueOnce(MockStatusResponse.getPending()),
          },
        },
        async ({ controller, rootMessenger }) => {
          // Execution
          rootMessenger.call(
            'BridgeStatusController:startPollingForBridgeTxStatus',
            getMockStartPollingForBridgeTxStatusArgs(),
          );

          // Assertion
          expect(controller.state.txHistory).toMatchSnapshot();
          controller.stopAllPolling();
        },
      );
    });

    it('starts polling and updates the tx history when the status response is received', async () => {
      const {
        bridgeStatusController,
        startPollingSpy,
        fetchBridgeTxStatusSpy,
      } = await executePollingWithPendingStatus();

      // Assertions
      expect(startPollingSpy).toHaveBeenCalledTimes(1);
      expect(fetchBridgeTxStatusSpy).toHaveBeenCalled();
      expect(bridgeStatusController.state.txHistory).toStrictEqual(
        MockTxHistory.getPending(),
      );
      bridgeStatusController.stopAllPolling();
    });

    describe('quote status manager integration', () => {
      it('fetches status via the quote status manager instead of the bridge API when the history item has a quoteId', async () => {
        vi.useFakeTimers();
        const fetchBridgeTxStatusSpy = vi.spyOn(
          bridgeStatusUtils,
          'fetchBridgeTxStatus',
        );
        const fetchBridgeQuoteStatusSpy = vi
          .spyOn(bridgeStatusUtils, 'fetchBridgeQuoteStatus')
          .mockResolvedValueOnce({
            status: MockStatusResponse.getPending(),
            validationFailures: [],
          });

        await withController(
          {
            options: {
              isQuoteStatusManagerEnabled: () => true,
              state: {
                txHistory: {
                  bridgeTxMetaId1: {
                    ...MockTxHistory.getPending().bridgeTxMetaId1,
                    quoteId: 'quote-1',
                  },
                },
              },
            },
          },
          async ({ controller, rootMessenger }) => {
            registerDefaultActionHandlers(rootMessenger);
            controller.startPolling({ bridgeTxMetaId: 'bridgeTxMetaId1' });

            vi.advanceTimersByTime(10000);
            await flushPromises();

            expect(fetchBridgeQuoteStatusSpy).toHaveBeenCalledWith(
              expect.anything(),
              'quote-1',
            );
            expect(fetchBridgeTxStatusSpy).not.toHaveBeenCalled();
            expect(
              controller.state.txHistory.bridgeTxMetaId1.status.status,
            ).toBe(StatusTypes.PENDING);

            controller.stopAllPolling();
            vi.restoreAllMocks();
          },
        );
      });

      it('falls back to the bridge API when the quote status manager has no status yet', async () => {
        vi.useFakeTimers();
        const fetchBridgeTxStatusSpy = vi
          .spyOn(bridgeStatusUtils, 'fetchBridgeTxStatus')
          .mockResolvedValueOnce({
            status: MockStatusResponse.getPending(),
            validationFailures: [],
          });
        const fetchBridgeQuoteStatusSpy = vi
          .spyOn(bridgeStatusUtils, 'fetchBridgeQuoteStatus')
          .mockResolvedValueOnce(null);

        await withController(
          {
            options: {
              isQuoteStatusManagerEnabled: () => true,
              state: {
                txHistory: {
                  bridgeTxMetaId1: {
                    ...MockTxHistory.getPending().bridgeTxMetaId1,
                    quoteId: 'quote-1',
                  },
                },
              },
            },
          },
          async ({ controller, rootMessenger }) => {
            registerDefaultActionHandlers(rootMessenger);
            controller.startPolling({ bridgeTxMetaId: 'bridgeTxMetaId1' });

            vi.advanceTimersByTime(10000);
            await flushPromises();

            expect(fetchBridgeQuoteStatusSpy).toHaveBeenCalledWith(
              expect.anything(),
              'quote-1',
            );
            expect(fetchBridgeTxStatusSpy).toHaveBeenCalledTimes(1);
            expect(
              controller.state.txHistory.bridgeTxMetaId1.status.status,
            ).toBe(StatusTypes.PENDING);

            controller.stopAllPolling();
            vi.restoreAllMocks();
          },
        );
      });

      it('does not call the quote status manager when the history item has no quoteId', async () => {
        vi.useFakeTimers();
        const fetchBridgeTxStatusSpy = vi
          .spyOn(bridgeStatusUtils, 'fetchBridgeTxStatus')
          .mockResolvedValueOnce({
            status: MockStatusResponse.getPending(),
            validationFailures: [],
          });
        const fetchBridgeQuoteStatusSpy = vi.spyOn(
          bridgeStatusUtils,
          'fetchBridgeQuoteStatus',
        );

        await withController(
          {
            options: {
              isQuoteStatusManagerEnabled: () => true,
              state: {
                txHistory: MockTxHistory.getPending(),
              },
            },
          },
          async ({ controller, rootMessenger }) => {
            registerDefaultActionHandlers(rootMessenger);
            controller.startPolling({ bridgeTxMetaId: 'bridgeTxMetaId1' });

            vi.advanceTimersByTime(10000);
            await flushPromises();

            expect(fetchBridgeQuoteStatusSpy).not.toHaveBeenCalled();
            expect(fetchBridgeTxStatusSpy).toHaveBeenCalledTimes(1);

            controller.stopAllPolling();
            vi.restoreAllMocks();
          },
        );
      });
    });

    it('stops polling when the status response is complete', async () => {
      // Setup
      vi.useFakeTimers();
      vi.spyOn(Date, 'now').mockImplementation(() => {
        return MockTxHistory.getComplete().bridgeTxMetaId1.completionTime ?? 10;
      });

      await withController(async ({ controller, messenger, rootMessenger }) => {
        registerDefaultActionHandlers(rootMessenger);
        const messengerCallSpy = vi.spyOn(messenger, 'call');
        const messengerPublishSpy = vi.spyOn(messenger, 'publish');
        const fetchBridgeTxStatusSpy = vi.spyOn(
          bridgeStatusUtils,
          'fetchBridgeTxStatus',
        );
        const stopPollingByNetworkClientIdSpy = vi.spyOn(
          controller,
          'stopPollingByPollingToken',
        );

        // Execution
        rootMessenger.call(
          'BridgeStatusController:startPollingForBridgeTxStatus',
          getMockStartPollingForBridgeTxStatusArgs({ isStxEnabled: true }),
        );
        fetchBridgeTxStatusSpy.mockImplementationOnce(async () => {
          return {
            status: MockStatusResponse.getComplete(),
            validationFailures: [],
          };
        });
        vi.advanceTimersByTime(10000);
        await flushPromises();

        // Assertions
        expect(fetchBridgeTxStatusSpy).toHaveBeenCalledTimes(1);
        expect(stopPollingByNetworkClientIdSpy).toHaveBeenCalledTimes(1);
        expect(controller.state.txHistory).toStrictEqual(
          MockTxHistory.getComplete(),
        );
        const completedEventCall = messengerCallSpy.mock.calls.find(
          ([, eventName]) => eventName === UnifiedSwapBridgeEventName.Completed,
        );
        expect(completedEventCall?.[2]).toStrictEqual(
          expect.objectContaining({
            transaction_internal_id: 'bridgeTxMetaId1',
          }),
        );

        expect(messengerCallSpy.mock.calls).toMatchSnapshot();
        expect(messengerPublishSpy.mock.calls.at(-1)).toMatchSnapshot();
        // Cleanup
        vi.restoreAllMocks();
      });
    });

    it('does not poll if the srcTxHash is not available', async () => {
      // Setup
      vi.useFakeTimers();

      await withController(async ({ controller, rootMessenger }) => {
        // Register handlers - but TransactionController:getState returns hash: undefined
        registerDefaultActionHandlers(rootMessenger);

        rootMessenger.unregisterActionHandler('TransactionController:getState');
        rootMessenger.registerActionHandler(
          'TransactionController:getState',
          () =>
            ({
              transactions: [
                { id: 'bridgeTxMetaId1', hash: undefined } as TransactionMeta,
              ],
            }) as never,
        );

        const fetchBridgeTxStatusSpy = vi.spyOn(
          bridgeStatusUtils,
          'fetchBridgeTxStatus',
        );

        // Start polling with args that have no srcTxHash
        const startPollingArgs = getMockStartPollingForBridgeTxStatusArgs({
          srcTxHash: 'undefined',
        });
        rootMessenger.call(
          'BridgeStatusController:startPollingForBridgeTxStatus',
          startPollingArgs,
        );

        // Advance timer to trigger polling
        vi.advanceTimersByTime(10000);
        await flushPromises();

        // Assertions
        expect(fetchBridgeTxStatusSpy).not.toHaveBeenCalled();
        expect(controller.state.txHistory).toHaveProperty('bridgeTxMetaId1');
        expect(
          controller.state.txHistory.bridgeTxMetaId1.status.srcChain.txHash,
        ).toBeFalsy();

        // Cleanup
        vi.restoreAllMocks();
      });
    });

    it('emits bridgeTransactionComplete event when the status response is complete', async () => {
      // Setup
      vi.useFakeTimers();
      vi.spyOn(Date, 'now').mockImplementation(() => {
        return MockTxHistory.getComplete().bridgeTxMetaId1.completionTime ?? 10;
      });

      await withController(async ({ rootMessenger }) => {
        registerDefaultActionHandlers(rootMessenger);
        const fetchBridgeTxStatusSpy = vi
          .spyOn(bridgeStatusUtils, 'fetchBridgeTxStatus')
          .mockImplementationOnce(async () => {
            return {
              status: MockStatusResponse.getComplete(),
              validationFailures: [],
            };
          });

        // Execution
        rootMessenger.call(
          'BridgeStatusController:startPollingForBridgeTxStatus',
          getMockStartPollingForBridgeTxStatusArgs(),
        );
        vi.advanceTimersByTime(10000);
        await flushPromises();

        // Assertions
        expect(fetchBridgeTxStatusSpy).toHaveBeenCalledTimes(1);

        // Cleanup
        vi.restoreAllMocks();
      });
    });

    describe('importing the destination asset', () => {
      const MOCK_ACCOUNT_ID = MOCK_IMPORT_ACCOUNT_ID;
      const OPTIMISM_USDC_ADDRESS =
        '0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85';
      const OPTIMISM_USDC_ASSET_ID: CaipAssetType = `eip155:10/erc20:${OPTIMISM_USDC_ADDRESS}`;
      const OPTIMISM_USDC_DEST_QUOTE = {
        destAsset: {
          ...getMockQuote().destAsset,
          address: OPTIMISM_USDC_ADDRESS,
          assetId: OPTIMISM_USDC_ASSET_ID,
        },
      };
      const MEGAETH_NATIVE_DEST_QUOTE = {
        destChainId: ChainId.MEGAETH,
        destAsset: {
          ...getMockQuote().destAsset,
          chainId: ChainId.MEGAETH,
          assetId: 'eip155:4326/slip44:60' as CaipAssetType,
        },
      };
      const SOLANA_ACCOUNT_ADDRESS = 'solanaAccountAddress1';
      const SOLANA_USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
      const SOLANA_DEST_ASSET_ID: CaipAssetType = `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/token:${SOLANA_USDC_MINT}`;
      const SOLANA_DEST_QUOTE = {
        destChainId: ChainId.SOLANA,
        destAsset: {
          ...getMockQuote().destAsset,
          address: SOLANA_USDC_MINT,
          chainId: ChainId.SOLANA,
          assetId: SOLANA_DEST_ASSET_ID,
        },
      };

      const setupAndPoll = async ({
        rootMessenger,
        status,
        quote,
        ...handlerOverrides
      }: {
        rootMessenger: RootMessenger;
        status: StatusResponse;
        quote?: Partial<BridgeHistoryItem['quote']>;
      } & Parameters<
        typeof registerDestinationAssetImportHandlers
      >[1]): Promise<
        ReturnType<typeof registerDestinationAssetImportHandlers>
      > => {
        vi.useFakeTimers();
        registerDefaultActionHandlers(rootMessenger);
        const mocks = registerDestinationAssetImportHandlers(
          rootMessenger,
          handlerOverrides,
        );
        vi.spyOn(
          bridgeStatusUtils,
          'fetchBridgeTxStatus',
        ).mockResolvedValueOnce({ status, validationFailures: [] });

        const args = getMockStartPollingForBridgeTxStatusArgs();
        rootMessenger.call(
          'BridgeStatusController:startPollingForBridgeTxStatus',
          {
            ...args,
            quoteResponse: {
              ...args.quoteResponse,
              quote: { ...args.quoteResponse.quote, ...quote },
            },
          },
        );
        vi.advanceTimersByTime(10000);
        await flushPromises();

        return mocks;
      };

      afterEach(() => {
        vi.restoreAllMocks();
      });

      it('imports a token destination asset for the history account, bypassing the server cache, when the status is complete', async () => {
        await withController(async ({ rootMessenger }) => {
          const { addCustomAsset, getAssets, getAccountByAddress } =
            await setupAndPoll({
              rootMessenger,
              status: MockStatusResponse.getComplete(),
              quote: OPTIMISM_USDC_DEST_QUOTE,
            });

          expect(getAccountByAddress).toHaveBeenCalledWith('0xaccount1');
          expect(addCustomAsset).toHaveBeenCalledTimes(1);
          expect(addCustomAsset).toHaveBeenCalledWith(
            MOCK_ACCOUNT_ID,
            OPTIMISM_USDC_ASSET_ID,
            undefined,
            true,
          );
          expect(getAssets).not.toHaveBeenCalled();
        });
      });

      it('refreshes the destination chain for the history account, bypassing the server cache, instead of importing a native destination asset', async () => {
        await withController(async ({ rootMessenger }) => {
          const { addCustomAsset, getAssets } = await setupAndPoll({
            rootMessenger,
            status: MockStatusResponse.getComplete(),
          });

          expect(addCustomAsset).not.toHaveBeenCalled();
          expect(getAssets).toHaveBeenCalledTimes(1);
          expect(getAssets).toHaveBeenCalledWith(
            [expect.objectContaining({ id: MOCK_ACCOUNT_ID })],
            {
              chainIds: ['eip155:10'],
              forceUpdate: true,
              bypassServerCache: true,
            },
          );
        });
      });

      it('refreshes the MegaETH chain instead of importing its native asset, whose bridge asset ID differs from the AssetsController native asset ID', async () => {
        await withController(async ({ rootMessenger }) => {
          const { addCustomAsset, getAssets } = await setupAndPoll({
            rootMessenger,
            status: MockStatusResponse.getComplete(),
            quote: MEGAETH_NATIVE_DEST_QUOTE,
          });

          expect(addCustomAsset).not.toHaveBeenCalled();
          expect(getAssets).toHaveBeenCalledTimes(1);
          expect(getAssets).toHaveBeenCalledWith(
            [expect.objectContaining({ id: MOCK_ACCOUNT_ID })],
            {
              chainIds: ['eip155:4326'],
              forceUpdate: true,
              bypassServerCache: true,
            },
          );
        });
      });

      it('imports the destination asset for the account that owns the quote destination wallet address', async () => {
        await withController(async ({ rootMessenger }) => {
          const { addCustomAsset, getAccountByAddress } = await setupAndPoll({
            rootMessenger,
            status: MockStatusResponse.getComplete(),
            quote: {
              ...SOLANA_DEST_QUOTE,
              destWalletAddress: SOLANA_ACCOUNT_ADDRESS,
            },
            account: {
              id: 'solana-account-id-1',
              address: SOLANA_ACCOUNT_ADDRESS,
              metadata: { keyring: { type: 'any' } },
            },
          });

          expect(getAccountByAddress).toHaveBeenCalledWith(
            SOLANA_ACCOUNT_ADDRESS,
          );
          expect(addCustomAsset).toHaveBeenCalledTimes(1);
          expect(addCustomAsset).toHaveBeenCalledWith(
            'solana-account-id-1',
            SOLANA_DEST_ASSET_ID,
            undefined,
            true,
          );
        });
      });

      it('does not import the destination asset when the destination chain uses another account type and the quote has no destination wallet address', async () => {
        await withController(async ({ rootMessenger }) => {
          const { addCustomAsset } = await setupAndPoll({
            rootMessenger,
            status: MockStatusResponse.getComplete(),
            quote: SOLANA_DEST_QUOTE,
          });

          expect(addCustomAsset).not.toHaveBeenCalled();
        });
      });

      it('does not import the destination asset when the status is failed', async () => {
        await withController(async ({ rootMessenger }) => {
          const { addCustomAsset, getAssets } = await setupAndPoll({
            rootMessenger,
            status: MockStatusResponse.getFailed(),
          });

          expect(addCustomAsset).not.toHaveBeenCalled();
          expect(getAssets).not.toHaveBeenCalled();
        });
      });

      it('does not import the destination asset when the history account is not found', async () => {
        const consoleWarnSpy = vi.spyOn(console, 'warn');

        await withController(async ({ rootMessenger }) => {
          const { addCustomAsset, getAssets } = await setupAndPoll({
            rootMessenger,
            status: MockStatusResponse.getComplete(),
            account: null,
          });

          expect(addCustomAsset).not.toHaveBeenCalled();
          expect(getAssets).not.toHaveBeenCalled();
          expect(consoleWarnSpy).not.toHaveBeenCalledWith(
            'Failed to import destination asset',
            expect.anything(),
          );
        });
      });

      it('keeps the completed status when importing the destination asset rejects', async () => {
        const consoleWarnSpy = vi
          .spyOn(console, 'warn')
          .mockImplementation(() => undefined);

        await withController(async ({ controller, rootMessenger }) => {
          await setupAndPoll({
            rootMessenger,
            status: MockStatusResponse.getComplete(),
            quote: OPTIMISM_USDC_DEST_QUOTE,
            addCustomAsset: vi
              .fn<AssetsControllerAddCustomAssetAction['handler']>()
              .mockRejectedValue(new Error('addCustomAsset failed')),
          });

          const historyItem = controller.state.txHistory.bridgeTxMetaId1;
          expect(historyItem.status.status).toBe(StatusTypes.COMPLETE);
          expect(historyItem.attempts).toBeUndefined();
          expect(consoleWarnSpy).toHaveBeenCalledWith(
            'Failed to import destination asset',
            expect.objectContaining({ message: 'addCustomAsset failed' }),
          );
        });
      });

      it('keeps the completed status when refreshing the destination chain rejects', async () => {
        const consoleWarnSpy = vi
          .spyOn(console, 'warn')
          .mockImplementation(() => undefined);

        await withController(async ({ controller, rootMessenger }) => {
          await setupAndPoll({
            rootMessenger,
            status: MockStatusResponse.getComplete(),
            getAssets: vi
              .fn<AssetsControllerGetAssetsAction['handler']>()
              .mockRejectedValue(new Error('getAssets failed')),
          });

          const historyItem = controller.state.txHistory.bridgeTxMetaId1;
          expect(historyItem.status.status).toBe(StatusTypes.COMPLETE);
          expect(historyItem.attempts).toBeUndefined();
          expect(consoleWarnSpy).toHaveBeenCalledWith(
            'Failed to import destination asset',
            expect.objectContaining({ message: 'getAssets failed' }),
          );
        });
      });

      it('keeps the completed status when the destination asset ID cannot be parsed', async () => {
        const consoleWarnSpy = vi
          .spyOn(console, 'warn')
          .mockImplementation(() => undefined);

        await withController(async ({ controller, rootMessenger }) => {
          const { addCustomAsset, getAssets } = await setupAndPoll({
            rootMessenger,
            status: MockStatusResponse.getComplete(),
            quote: {
              destAsset: {
                ...OPTIMISM_USDC_DEST_QUOTE.destAsset,
                assetId: 'invalid-asset-id' as CaipAssetType,
              },
            },
          });

          const historyItem = controller.state.txHistory.bridgeTxMetaId1;
          expect(historyItem.status.status).toBe(StatusTypes.COMPLETE);
          expect(historyItem.attempts).toBeUndefined();
          expect(addCustomAsset).not.toHaveBeenCalled();
          expect(getAssets).not.toHaveBeenCalled();
          expect(consoleWarnSpy).toHaveBeenCalledWith(
            'Failed to import destination asset',
            expect.any(Error),
          );
        });
      });

      it('keeps the completed status when AssetsController:addCustomAsset is not registered', async () => {
        const consoleWarnSpy = vi
          .spyOn(console, 'warn')
          .mockImplementation(() => undefined);

        await withController(async ({ controller, rootMessenger }) => {
          await setupAndPoll({
            rootMessenger,
            status: MockStatusResponse.getComplete(),
            quote: OPTIMISM_USDC_DEST_QUOTE,
            addCustomAsset: null,
          });

          const historyItem = controller.state.txHistory.bridgeTxMetaId1;
          expect(historyItem.status.status).toBe(StatusTypes.COMPLETE);
          expect(historyItem.attempts).toBeUndefined();
          expect(consoleWarnSpy).toHaveBeenCalledWith(
            'Failed to import destination asset',
            expect.any(Error),
          );
        });
      });

      it('keeps the completed status when AssetsController:getAssets is not registered', async () => {
        const consoleWarnSpy = vi
          .spyOn(console, 'warn')
          .mockImplementation(() => undefined);

        await withController(async ({ controller, rootMessenger }) => {
          await setupAndPoll({
            rootMessenger,
            status: MockStatusResponse.getComplete(),
            getAssets: null,
          });

          const historyItem = controller.state.txHistory.bridgeTxMetaId1;
          expect(historyItem.status.status).toBe(StatusTypes.COMPLETE);
          expect(historyItem.attempts).toBeUndefined();
          expect(consoleWarnSpy).toHaveBeenCalledWith(
            'Failed to import destination asset',
            expect.any(Error),
          );
        });
      });
    });

    it('emits bridgeTransactionFailed event when the status response is failed', async () => {
      // Setup
      vi.useFakeTimers();
      vi.spyOn(Date, 'now').mockImplementation(() => {
        return MockTxHistory.getComplete().bridgeTxMetaId1.completionTime ?? 10;
      });

      await withController(async ({ rootMessenger, messenger }) => {
        registerDefaultActionHandlers(rootMessenger);
        const messengerCallSpy = vi.spyOn(messenger, 'call');
        const messengerPublishSpy = vi.spyOn(messenger, 'publish');
        const fetchBridgeTxStatusSpy = vi
          .spyOn(bridgeStatusUtils, 'fetchBridgeTxStatus')
          .mockImplementationOnce(async () => {
            return {
              status: MockStatusResponse.getFailed(),
              validationFailures: [],
            };
          });

        // Execution
        rootMessenger.call(
          'BridgeStatusController:startPollingForBridgeTxStatus',
          getMockStartPollingForBridgeTxStatusArgs(),
        );
        vi.advanceTimersByTime(10000);
        await flushPromises();

        // Assertions
        expect(fetchBridgeTxStatusSpy).toHaveBeenCalledTimes(1);
        expect(messengerCallSpy.mock.calls).toMatchSnapshot();
        const failedCall = messengerCallSpy.mock.calls.find(
          ([action, eventName]) =>
            action === 'BridgeController:trackUnifiedSwapBridgeEvent' &&
            eventName === UnifiedSwapBridgeEventName.Failed,
        );
        expect(failedCall?.[2]).toStrictEqual(
          expect.objectContaining({
            failure_phase: 'source_execution',
            error_code: 'status_failed_without_reason',
            source_hash_present: true,
            destination_hash_present: false,
          }),
        );
        expect(messengerPublishSpy).not.toHaveBeenCalledWith(
          'BridgeStatusController:destinationTransactionCompleted',
        );

        // Cleanup
        vi.restoreAllMocks();
      });
    });

    describe('swap operation completion tracing', () => {
      it.each([
        {
          name: 'success',
          result: 'success',
          response: (): StatusResponse => MockStatusResponse.getComplete(),
          destinationTxHash: '0xdestTxHash1',
        },
        {
          name: 'failure',
          result: 'error',
          response: (): StatusResponse => MockStatusResponse.getFailed(),
          destinationTxHash: undefined,
        },
      ])('records $name', async (scenario) => {
        vi.useFakeTimers();
        const startTime = 1729964825189;
        const completionTime = 1736277625746;
        vi.spyOn(Date, 'now').mockImplementation(() => completionTime);
        const traceRequests: TraceRequest[] = [];

        await withController(
          {
            options: {
              traceFn: createTraceCallback(traceRequests),
            },
          },
          async ({ rootMessenger }) => {
            registerDefaultActionHandlers(rootMessenger);
            vi.spyOn(
              bridgeStatusUtils,
              'fetchBridgeTxStatus',
            ).mockResolvedValueOnce({
              status: scenario.response(),
              validationFailures: [],
            });

            rootMessenger.call(
              'BridgeStatusController:startPollingForBridgeTxStatus',
              getMockStartPollingForBridgeTxStatusArgs(),
            );
            vi.advanceTimersByTime(10000);
            await flushPromises();

            const trace = getSwapOperationCompletedTrace(traceRequests);
            expect(trace).toStrictEqual(
              expect.objectContaining({
                name: TraceName.SwapOperationCompleted,
                startTime,
                data: expect.objectContaining({
                  srcChainId: 'eip155:42161',
                  destChainId: 'eip155:10',
                  provider: 'lifi_across',
                  swap_type: 'crosschain',
                  terminal_stage: 'destination',
                  quote_id: '197c402f-cb96-4096-9f8c-54aed84ca776',
                  transaction_id: 'bridgeTxMetaId1',
                  src_tx_hash: '0xsrcTxHash1',
                  result: scenario.result,
                }),
              }),
            );
            expect(trace?.data?.dest_tx_hash ?? null).toBe(
              scenario.destinationTxHash ?? null,
            );
            expect(
              traceRequests.filter(
                ({ name }) => name === TraceName.SwapOperationCompleted,
              ),
            ).toHaveLength(1);
          },
        );
      });

      it.each([
        {
          name: 'same-chain success',
          history: () => MockTxHistory.getPendingSwap(),
          transactionId: 'swapTxMetaId1',
          transactionType: TransactionType.swap,
          transactionStatus: TransactionStatus.confirmed,
          result: 'success',
          swapType: 'single_chain',
        },
        {
          name: 'cross-chain source failure',
          history: () => MockTxHistory.getPending(),
          transactionId: 'bridgeTxMetaId1',
          transactionType: TransactionType.bridge,
          transactionStatus: TransactionStatus.failed,
          result: 'error',
          swapType: 'crosschain',
        },
      ])(
        'records $name',
        async ({
          history,
          transactionId,
          transactionType,
          transactionStatus,
          result,
          swapType,
        }) => {
          const traceRequests: TraceRequest[] = [];

          await withController(
            {
              options: {
                state: {
                  txHistory: history(),
                },
                traceFn: createTraceCallback(traceRequests),
              },
            },
            async ({ rootMessenger }) => {
              registerDefaultActionHandlers(rootMessenger);
              rootMessenger.publish(
                'TransactionController:transactionStatusUpdated',
                {
                  transactionMeta: {
                    chainId: CHAIN_IDS.ARBITRUM,
                    hash: '0xsourceTxHash',
                    networkClientId: 'eth-id',
                    time: Date.now(),
                    txParams: {} as unknown as TransactionParams,
                    type: transactionType,
                    status: transactionStatus,
                    id: transactionId,
                  },
                },
              );
              await flushPromises();

              expect(
                getSwapOperationCompletedTrace(traceRequests),
              ).toStrictEqual(
                expect.objectContaining({
                  name: TraceName.SwapOperationCompleted,
                  data: expect.objectContaining({
                    result,
                    swap_type: swapType,
                    terminal_stage: 'source',
                    transaction_id: transactionId,
                  }),
                }),
              );
            },
          );
        },
      );

      it('lets caller catch throws from a synchronous traceFn', async () => {
        const traceFn = vi.fn(() => {
          throw new Error('trace failed');
        });

        await withController(
          {
            options: {
              state: {
                txHistory: MockTxHistory.getPendingSwap(),
              },
              traceFn,
            },
          },
          async ({ controller, rootMessenger }) => {
            registerDefaultActionHandlers(rootMessenger);
            rootMessenger.publish(
              'TransactionController:transactionStatusUpdated',
              {
                transactionMeta: {
                  chainId: CHAIN_IDS.ARBITRUM,
                  hash: '0xsourceTxHash',
                  networkClientId: 'eth-id',
                  time: Date.now(),
                  txParams: {} as unknown as TransactionParams,
                  type: TransactionType.swap,
                  status: TransactionStatus.confirmed,
                  id: 'swapTxMetaId1',
                },
              },
            );
            await flushPromises();

            expect(traceFn).toHaveBeenCalled();
            expect(
              controller.state.txHistory.swapTxMetaId1?.status.status,
            ).toBe(StatusTypes.COMPLETE);
          },
        );
      });

      it('includes the confirmation hash in the completion trace when history has no source hash yet', async () => {
        const traceRequests: TraceRequest[] = [];
        const historyKey = 'lateHashSwapTxMetaId';
        const confirmationHash = '0xlateAssignedHash';

        await withController(
          {
            options: {
              state: {
                txHistory: MockTxHistory.getPendingSwap({
                  txMetaId: historyKey,
                  srcTxHash: 'undefined',
                }),
              },
              traceFn: createTraceCallback(traceRequests),
            },
          },
          async ({ controller, rootMessenger }) => {
            registerDefaultActionHandlers(rootMessenger);
            rootMessenger.publish(
              'TransactionController:transactionStatusUpdated',
              {
                transactionMeta: {
                  chainId: CHAIN_IDS.ARBITRUM,
                  hash: confirmationHash,
                  networkClientId: 'eth-id',
                  time: Date.now(),
                  txParams: {} as unknown as TransactionParams,
                  type: TransactionType.batch,
                  status: TransactionStatus.confirmed,
                  id: historyKey,
                  nestedTransactions: [{ type: TransactionType.swap }],
                },
              },
            );
            await flushPromises();

            expect(
              controller.state.txHistory[historyKey]?.status.srcChain.txHash,
            ).toBe(confirmationHash);
            expect(getSwapOperationCompletedTrace(traceRequests)).toStrictEqual(
              expect.objectContaining({
                name: TraceName.SwapOperationCompleted,
                data: expect.objectContaining({
                  result: 'success',
                  terminal_stage: 'source',
                  transaction_id: historyKey,
                  src_tx_hash: confirmationHash,
                }),
              }),
            );
          },
        );
      });
    });

    it.each([
      {
        status: TransactionStatus.confirmed,
      },
      { status: TransactionStatus.failed },
      { status: TransactionStatus.dropped },
      { status: TransactionStatus.rejected },
      { status: TransactionStatus.signed, shouldSetSrcTxHash: false },
    ])(
      'updates the srcTxHash when one is available, with status %s',
      async ({ status, shouldSetSrcTxHash = true }) => {
        // Setup
        vi.useFakeTimers();
        let getStateCallCount = 0;

        await withController(
          {
            options: {
              fetchFn: vi
                .fn()
                .mockResolvedValueOnce(MockStatusResponse.getPending()),
              traceFn: vi.fn(),
            },
          },
          async ({ controller, rootMessenger }) => {
            registerDefaultActionHandlers(rootMessenger);

            rootMessenger.unregisterActionHandler(
              'TransactionController:getState',
            );
            rootMessenger.registerActionHandler(
              'TransactionController:getState',
              () => {
                getStateCallCount += 1;
                return {
                  transactions: [
                    {
                      id: 'bridgeTxMetaId1',
                      hash: getStateCallCount === 0 ? undefined : '0xnewTxHash',
                      status,
                    } as TransactionMeta,
                  ],
                } as never;
              },
            );

            // Start polling with no srcTxHash
            const startPollingArgs = getMockStartPollingForBridgeTxStatusArgs({
              srcTxHash: 'undefined',
            });
            rootMessenger.call(
              'BridgeStatusController:startPollingForBridgeTxStatus',
              startPollingArgs,
            );

            // Verify initial state has no srcTxHash
            expect(
              controller.state.txHistory.bridgeTxMetaId1.status.srcChain.txHash,
            ).toBeUndefined();

            // Advance timer to trigger polling with new hash
            vi.advanceTimersByTime(10000);
            await flushPromises();

            // Verify the srcTxHash was updated
            expect(
              controller.state.txHistory.bridgeTxMetaId1.status.srcChain.txHash,
            ).toBe(shouldSetSrcTxHash ? '0xsrcTxHash1' : undefined);

            // Cleanup
            controller.stopAllPolling();
            vi.restoreAllMocks();
          },
        );
      },
    );
  });

  describe('importing the destination asset of same-chain EVM swaps', () => {
    const ARBITRUM_USDC_ADDRESS = '0xaf88d065e77c8cC2239327C5EDb3A432268e5831';
    const ARBITRUM_USDT_ADDRESS = '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9';

    beforeEach(() => {
      vi.useFakeTimers();
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    });

    afterEach(() => {
      vi.restoreAllMocks();
      vi.useRealTimers();
    });

    const withDestAsset = (
      historyItem: BridgeHistoryItem,
      destAsset: { address: string; assetId: CaipAssetType },
    ): BridgeHistoryItem => ({
      ...historyItem,
      quote: {
        ...historyItem.quote,
        destAsset: { ...historyItem.quote.destAsset, ...destAsset },
      },
    });

    const publishTransactionStatusUpdated = (
      rootMessenger: RootMessenger,
      transactionMeta: Partial<TransactionMeta> = {},
    ): void => {
      rootMessenger.publish('TransactionController:transactionStatusUpdated', {
        transactionMeta: {
          chainId: CHAIN_IDS.ARBITRUM,
          hash: '0xsrcTxHash1',
          networkClientId: 'eth-id',
          time: Date.now(),
          txParams: {} as unknown as TransactionParams,
          type: TransactionType.swap,
          status: TransactionStatus.confirmed,
          id: 'swapTxMetaId1',
          ...transactionMeta,
        },
      });
    };

    it('refreshes the destination chain, bypassing the server cache, instead of importing a native destination asset when the swap transaction is confirmed', async () => {
      await withController(
        { options: { state: { txHistory: MockTxHistory.getPendingSwap() } } },
        async ({ controller, rootMessenger }) => {
          registerDefaultActionHandlers(rootMessenger);
          const { addCustomAsset, getAssets, getAccountByAddress } =
            registerDestinationAssetImportHandlers(rootMessenger);

          publishTransactionStatusUpdated(rootMessenger);
          await flushPromises();

          expect(controller.state.txHistory.swapTxMetaId1.status.status).toBe(
            StatusTypes.COMPLETE,
          );
          expect(getAccountByAddress).toHaveBeenCalledWith('0xaccount1');
          expect(addCustomAsset).not.toHaveBeenCalled();
          expect(getAssets).toHaveBeenCalledTimes(1);
          expect(getAssets).toHaveBeenCalledWith(
            [expect.objectContaining({ id: MOCK_IMPORT_ACCOUNT_ID })],
            {
              chainIds: ['eip155:42161'],
              forceUpdate: true,
              bypassServerCache: true,
            },
          );
        },
      );
    });

    it('imports each unique token destination asset of a 7702 batch sell and refreshes the chain of its native destination asset, skipping quotes without a history item', async () => {
      const destAssetA = {
        address: ARBITRUM_USDC_ADDRESS,
        assetId: `eip155:42161/erc20:${ARBITRUM_USDC_ADDRESS}` as const,
      };
      const destAssetB = {
        address: ARBITRUM_USDT_ADDRESS,
        assetId: `eip155:42161/erc20:${ARBITRUM_USDT_ADDRESS}` as const,
      };
      const nativeDestAsset = {
        address: '0x0000000000000000000000000000000000000000',
        assetId: 'eip155:42161/slip44:60' as const,
      };
      const parentKey = 'batchSellTxMetaId1';
      const baseItem = MockTxHistory.getPendingSwap({
        txMetaId: parentKey,
      })[parentKey];
      const batchSellData = { transactions: [] } as never;
      const quoteItem = (
        destAsset: Parameters<typeof withDestAsset>[1],
      ): BridgeHistoryItem => ({
        ...withDestAsset(baseItem, destAsset),
        txMetaId: undefined,
        batchSellData,
      });

      await withController(
        {
          options: {
            state: {
              txHistory: {
                [parentKey]: {
                  ...withDestAsset(baseItem, destAssetA),
                  batchSellData,
                  quoteIds: [
                    'quoteId1',
                    'quoteId2',
                    'quoteId3',
                    'quoteId4',
                    'missingQuoteId',
                  ],
                },
                quoteId1: quoteItem(destAssetA),
                quoteId2: quoteItem(destAssetB),
                quoteId3: quoteItem(nativeDestAsset),
                quoteId4: quoteItem(nativeDestAsset),
              },
            },
          },
        },
        async ({ rootMessenger }) => {
          registerDefaultActionHandlers(rootMessenger);
          const { addCustomAsset, getAssets } =
            registerDestinationAssetImportHandlers(rootMessenger);

          publishTransactionStatusUpdated(rootMessenger, {
            id: parentKey,
            type: TransactionType.batch,
            nestedTransactions: [{ type: TransactionType.swap }],
          });
          await flushPromises();

          expect(addCustomAsset).toHaveBeenCalledTimes(2);
          expect(addCustomAsset).toHaveBeenCalledWith(
            MOCK_IMPORT_ACCOUNT_ID,
            destAssetA.assetId,
            undefined,
            true,
          );
          expect(addCustomAsset).toHaveBeenCalledWith(
            MOCK_IMPORT_ACCOUNT_ID,
            destAssetB.assetId,
            undefined,
            true,
          );
          expect(getAssets).toHaveBeenCalledTimes(1);
          expect(getAssets).toHaveBeenCalledWith(
            [expect.objectContaining({ id: MOCK_IMPORT_ACCOUNT_ID })],
            {
              chainIds: ['eip155:42161'],
              forceUpdate: true,
              bypassServerCache: true,
            },
          );
        },
      );
    });

    it('does not import the destination asset when the swap transaction fails', async () => {
      await withController(
        { options: { state: { txHistory: MockTxHistory.getPendingSwap() } } },
        async ({ controller, rootMessenger }) => {
          registerDefaultActionHandlers(rootMessenger);
          const { addCustomAsset, getAssets } =
            registerDestinationAssetImportHandlers(rootMessenger);

          publishTransactionStatusUpdated(rootMessenger, {
            status: TransactionStatus.failed,
          });
          await flushPromises();

          expect(controller.state.txHistory.swapTxMetaId1.status.status).toBe(
            StatusTypes.FAILED,
          );
          expect(addCustomAsset).not.toHaveBeenCalled();
          expect(getAssets).not.toHaveBeenCalled();
        },
      );
    });

    it('does not import the destination asset of an intent swap when its transaction is confirmed', async () => {
      const swapItem = MockTxHistory.getPendingSwap().swapTxMetaId1;

      await withController(
        {
          options: {
            state: {
              txHistory: {
                swapTxMetaId1: {
                  ...swapItem,
                  quote: {
                    ...swapItem.quote,
                    intent: {
                      protocol: 'cowswap',
                      order: {
                        sellToken: '0x0000000000000000000000000000000000000001',
                        buyToken: '0x0000000000000000000000000000000000000002',
                        validTo: 1717027200,
                        appData: 'some-app-data',
                        appDataHash: '0xabcd',
                        feeAmount: '100',
                        kind: 'sell',
                        partiallyFillable: false,
                        sellAmount: '1000',
                      },
                      typedData: {
                        types: {},
                        primaryType: 'Order',
                        domain: {},
                        message: {},
                      },
                    },
                  },
                },
              },
            },
          },
        },
        async ({ rootMessenger }) => {
          registerDefaultActionHandlers(rootMessenger);
          const { addCustomAsset, getAssets } =
            registerDestinationAssetImportHandlers(rootMessenger);

          publishTransactionStatusUpdated(rootMessenger);
          await flushPromises();

          expect(addCustomAsset).not.toHaveBeenCalled();
          expect(getAssets).not.toHaveBeenCalled();
        },
      );
    });
  });

  describe('resetState', () => {
    it('resets the state', async () => {
      const { bridgeStatusController, rootMessenger } =
        await executePollingWithPendingStatus();

      expect(bridgeStatusController.state.txHistory).toStrictEqual(
        MockTxHistory.getPending(),
      );
      rootMessenger.call('BridgeStatusController:resetState');
      expect(bridgeStatusController.state.txHistory).toStrictEqual(
        EMPTY_INIT_STATE.txHistory,
      );
    });
  });

  describe('getBridgeHistoryItemByTxMetaId', () => {
    it('returns the bridge history item when it exists', async () => {
      const { rootMessenger } = await executePollingWithPendingStatus();

      const txMetaId = 'bridgeTxMetaId1';
      const bridgeHistoryItem = rootMessenger.call(
        'BridgeStatusController:getBridgeHistoryItemByTxMetaId',
        txMetaId,
      );

      expect(bridgeHistoryItem).toBeDefined();
      expect(bridgeHistoryItem?.quote.srcChainId).toBe(42161);
      expect(bridgeHistoryItem?.quote.destChainId).toBe(10);
      expect(bridgeHistoryItem?.status.status).toBe(StatusTypes.PENDING);
    });

    it('returns undefined when the transaction does not exist', async () => {
      const { rootMessenger } = await executePollingWithPendingStatus();

      const txMetaId = 'nonExistentTxId';
      const bridgeHistoryItem = rootMessenger.call(
        'BridgeStatusController:getBridgeHistoryItemByTxMetaId',
        txMetaId,
      );

      expect(bridgeHistoryItem).toBeUndefined();
    });

    it('handles the case when txHistory is empty', async () => {
      await withController(
        { options: { state: EMPTY_INIT_STATE } },
        async ({ rootMessenger }) => {
          const bridgeHistoryItem = rootMessenger.call(
            'BridgeStatusController:getBridgeHistoryItemByTxMetaId',
            'anyTxId',
          );
          expect(bridgeHistoryItem).toBeUndefined();
        },
      );
    });

    it('returns the correct transaction when multiple transactions exist', async () => {
      await withController(
        {
          options: {
            state: {
              txHistory: {
                bridgeTxMetaId1: {
                  ...MockTxHistory.getPending().bridgeTxMetaId1,
                  quote: {
                    ...MockTxHistory.getPending().bridgeTxMetaId1.quote,
                    srcChainId: 10,
                    destChainId: 137,
                  },
                },
                anotherTxId: {
                  ...MockTxHistory.getPending().bridgeTxMetaId1,
                  txMetaId: 'anotherTxId',
                  quote: {
                    ...MockTxHistory.getPending().bridgeTxMetaId1.quote,
                    srcChainId: 1,
                    destChainId: 42161,
                  },
                },
              },
            },
          },
        },
        async ({ rootMessenger }) => {
          // Get the first transaction
          const firstTransaction = rootMessenger.call(
            'BridgeStatusController:getBridgeHistoryItemByTxMetaId',
            'bridgeTxMetaId1',
          );
          expect(firstTransaction?.quote.srcChainId).toBe(10);
          expect(firstTransaction?.quote.destChainId).toBe(137);

          // Get the second transaction
          const secondTransaction = rootMessenger.call(
            'BridgeStatusController:getBridgeHistoryItemByTxMetaId',
            'anotherTxId',
          );
          expect(secondTransaction?.quote.srcChainId).toBe(1);
          expect(secondTransaction?.quote.destChainId).toBe(42161);
        },
      );
    });
  });

  describe('wipeBridgeStatus', () => {
    beforeEach(() => {
      vi.clearAllTimers();
      vi.clearAllMocks();
    });

    it('wipes the bridge status for the given address', async () => {
      // Setup
      vi.useFakeTimers();

      await withController(async ({ controller, rootMessenger, messenger }) => {
        registerDefaultActionHandlers(rootMessenger, {
          account: '0xaccount1',
        });
        const messengerCallSpy = vi.spyOn(messenger, 'call');

        const fetchBridgeTxStatusSpy = vi
          .spyOn(bridgeStatusUtils, 'fetchBridgeTxStatus')
          .mockImplementationOnce(async () => {
            return {
              status: MockStatusResponse.getComplete(),
              validationFailures: [],
            };
          })
          .mockImplementationOnce(async () => {
            return {
              status: MockStatusResponse.getComplete({
                srcTxHash: '0xsrcTxHash2',
                destTxHash: '0xdestTxHash2',
              }),
              validationFailures: [],
            };
          });

        rootMessenger.call(
          'BridgeStatusController:startPollingForBridgeTxStatus',
          getMockStartPollingForBridgeTxStatusArgs(),
        );
        vi.advanceTimersToNextTimer();
        await flushPromises();
        vi.advanceTimersByTime(10_000);
        expect(fetchBridgeTxStatusSpy).toHaveBeenCalledTimes(1);

        // Start polling for 0xaccount2
        rootMessenger.call(
          'BridgeStatusController:startPollingForBridgeTxStatus',
          getMockStartPollingForBridgeTxStatusArgs({
            txMetaId: 'bridgeTxMetaId2',
            srcTxHash: '0xsrcTxHash2',
            account: '0xaccount2',
          }),
        );
        vi.advanceTimersByTime(10_000);
        vi.advanceTimersToNextTimer();
        await flushPromises();
        expect(fetchBridgeTxStatusSpy).toHaveBeenCalledTimes(2);

        // Check that both accounts have a tx history entry
        expect(controller.state.txHistory).toHaveProperty('bridgeTxMetaId1');
        expect(controller.state.txHistory).toHaveProperty('bridgeTxMetaId2');

        // Wipe the status for 1 account only
        rootMessenger.call('BridgeStatusController:wipeBridgeStatus', {
          address: '0xaccount1',
          ignoreNetwork: false,
        });

        // Assertions
        const txHistoryItems = Object.values(controller.state.txHistory);
        expect(txHistoryItems).toHaveLength(1);
        expect(txHistoryItems[0].account).toBe('0xaccount2');
        expect(
          messengerCallSpy.mock.calls.map((call) => call.slice(0, 2)),
        ).toMatchSnapshot();
      });
    });

    it('wipes the bridge status for all networks if ignoreNetwork is true', async () => {
      // Setup
      vi.useFakeTimers();
      await withController(async ({ controller, rootMessenger }) => {
        registerDefaultActionHandlers(rootMessenger);
        const fetchBridgeTxStatusSpy = vi
          .spyOn(bridgeStatusUtils, 'fetchBridgeTxStatus')
          .mockImplementationOnce(async () => {
            return {
              status: MockStatusResponse.getComplete(),
              validationFailures: [],
            };
          })
          .mockImplementationOnce(async () => {
            return {
              status: MockStatusResponse.getComplete({
                srcTxHash: '0xsrcTxHash2',
              }),
              validationFailures: [],
            };
          });

        // Start polling for chainId 42161 to chainId 1
        rootMessenger.call(
          'BridgeStatusController:startPollingForBridgeTxStatus',
          getMockStartPollingForBridgeTxStatusArgs({
            account: '0xaccount1',
            srcTxHash: '0xsrcTxHash1',
            txMetaId: 'bridgeTxMetaId1',
            srcChainId: 42161,
            destChainId: 1,
          }),
        );
        vi.advanceTimersToNextTimer();
        vi.advanceTimersToNextTimer();
        await flushPromises();
        expect(fetchBridgeTxStatusSpy).toHaveBeenCalledTimes(1);

        // Start polling for chainId 10 to chainId 123
        rootMessenger.call(
          'BridgeStatusController:startPollingForBridgeTxStatus',
          getMockStartPollingForBridgeTxStatusArgs({
            account: '0xaccount1',
            srcTxHash: '0xsrcTxHash2',
            txMetaId: 'bridgeTxMetaId2',
            srcChainId: 10,
            destChainId: 123,
          }),
        );
        vi.advanceTimersToNextTimer();
        await flushPromises();
        expect(fetchBridgeTxStatusSpy).toHaveBeenCalledTimes(2);

        // Check we have a tx history entry for each chainId
        expect(
          controller.state.txHistory.bridgeTxMetaId1.quote.srcChainId,
        ).toBe(42161);
        expect(
          controller.state.txHistory.bridgeTxMetaId1.quote.destChainId,
        ).toBe(1);

        expect(
          controller.state.txHistory.bridgeTxMetaId2.quote.srcChainId,
        ).toBe(10);
        expect(
          controller.state.txHistory.bridgeTxMetaId2.quote.destChainId,
        ).toBe(123);

        rootMessenger.call('BridgeStatusController:wipeBridgeStatus', {
          address: '0xaccount1',
          ignoreNetwork: true,
        });

        // Assertions
        const txHistoryItems = Object.values(controller.state.txHistory);
        expect(txHistoryItems).toHaveLength(0);
      });
    });

    it('wipes the bridge status only for the current network if ignoreNetwork is false', async () => {
      // Setup
      vi.useFakeTimers();
      await withController(async ({ controller, rootMessenger }) => {
        // This is what controls the selectedNetwork and what gets wiped in this test
        registerDefaultActionHandlers(rootMessenger);
        const fetchBridgeTxStatusSpy = vi
          .spyOn(bridgeStatusUtils, 'fetchBridgeTxStatus')
          .mockImplementationOnce(async () => {
            return {
              status: MockStatusResponse.getComplete(),
              validationFailures: [],
            };
          })
          .mockImplementationOnce(async () => {
            return {
              status: MockStatusResponse.getComplete({
                srcTxHash: '0xsrcTxHash2',
              }),
              validationFailures: [],
            };
          });

        // Start polling for chainId 42161 to chainId 1
        rootMessenger.call(
          'BridgeStatusController:startPollingForBridgeTxStatus',
          getMockStartPollingForBridgeTxStatusArgs({
            account: '0xaccount1',
            srcTxHash: '0xsrcTxHash1',
            txMetaId: 'bridgeTxMetaId1',
            srcChainId: 42161,
            destChainId: 1,
          }),
        );
        vi.advanceTimersToNextTimer();
        await flushPromises();
        vi.advanceTimersByTime(10_000);
        expect(fetchBridgeTxStatusSpy).toHaveBeenCalledTimes(1);

        // Start polling for chainId 10 to chainId 123
        rootMessenger.call(
          'BridgeStatusController:startPollingForBridgeTxStatus',
          getMockStartPollingForBridgeTxStatusArgs({
            account: '0xaccount1',
            srcTxHash: '0xsrcTxHash2',
            txMetaId: 'bridgeTxMetaId2',
            srcChainId: 10,
            destChainId: 123,
          }),
        );
        vi.advanceTimersToNextTimer();
        await flushPromises();
        vi.advanceTimersByTime(10_000);
        expect(fetchBridgeTxStatusSpy).toHaveBeenCalledTimes(2);

        // Check we have a tx history entry for each chainId
        expect(
          controller.state.txHistory.bridgeTxMetaId1.quote.srcChainId,
        ).toBe(42161);
        expect(
          controller.state.txHistory.bridgeTxMetaId1.quote.destChainId,
        ).toBe(1);

        expect(
          controller.state.txHistory.bridgeTxMetaId2.quote.srcChainId,
        ).toBe(10);
        expect(
          controller.state.txHistory.bridgeTxMetaId2.quote.destChainId,
        ).toBe(123);

        rootMessenger.call('BridgeStatusController:wipeBridgeStatus', {
          address: '0xaccount1',
          ignoreNetwork: false,
        });

        // Assertions
        const txHistoryItems = Object.values(controller.state.txHistory);
        expect(txHistoryItems).toHaveLength(1);
        expect(txHistoryItems[0].quote.srcChainId).toBe(10);
        expect(txHistoryItems[0].quote.destChainId).toBe(123);
      });
    });
  });

  describe('submitTx: Solana bridge', () => {
    const mockQuote: QuoteResponseV1<string> = {
      quote: {
        requestId: '123',
        srcChainId: ChainId.SOLANA,
        destChainId: ChainId.ETH,
        srcTokenAmount: '1000000000',
        srcAsset: {
          chainId: ChainId.SOLANA,
          address: 'native',
          symbol: 'SOL',
          name: 'Solana',
          decimals: 9,
          assetId: getNativeAssetForChainId(ChainId.SOLANA).assetId,
        },
        destTokenAmount: '0.5',
        minDestTokenAmount: '0.475',
        destAsset: {
          chainId: ChainId.ETH,
          address: '0x...',
          symbol: 'ETH',
          name: 'Ethereum',
          decimals: 18,
          assetId: 'eip155:1/slip44:60',
        },
        bridgeId: 'test-bridge',
        bridges: ['test-bridge'],
        steps: [
          {
            action: ActionTypes.BRIDGE,
            srcChainId: ChainId.SOLANA,
            destChainId: ChainId.ETH,
            srcAsset: {
              chainId: ChainId.SOLANA,
              address: 'native',
              symbol: 'SOL',
              name: 'Solana',
              decimals: 9,
              assetId: getNativeAssetForChainId(ChainId.SOLANA).assetId,
            },
            destAsset: {
              chainId: ChainId.ETH,
              address: '0x...',
              symbol: 'ETH',
              name: 'Ethereum',
              decimals: 18,
              assetId: 'eip155:1/slip44:60',
            },
          },
        ],
        feeData: {
          [FeeType.METABRIDGE]: {
            amount: '1000000',
            asset: {
              chainId: ChainId.SOLANA,
              address: 'native',
              symbol: 'SOL',
              name: 'Solana',
              decimals: 9,
              assetId: getNativeAssetForChainId(ChainId.SOLANA).assetId,
            },
          },
        },
      },
      estimatedProcessingTimeInSeconds: 300,
      trade:
        'AQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAAQAHDXLY8oVRIwA8ZdRSGjM5RIZJW8Wv+Twyw3NqU4Hov+OHoHp/dmeDvstKbICW3ezeGR69t3/PTAvdXgZVdJFJXaxkoKXUTWfEAyQyCCG9nwVoDsd10OFdnM9ldSi+9SLqHpqWVDV+zzkmftkF//DpbXxqeH8obNXHFR7pUlxG9uNVOn64oNsFdeUvD139j1M51iRmUY839Y25ET4jDRscT081oGb+rLnywLjLSrIQx6MkqNBhCFbxqY1YmoGZVORW/QMGRm/lIRcy/+ytunLDm+e8jOW7xfcSayxDmzpAAAAAjJclj04kifG7PRApFI4NgwtaE5na/xCEBI572Nvp+FkAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAbd9uHXZaGT2cvhRs7reawctIXtX1s3kTqM9YV+/wCpBHnVW/IxwG7udMVuzmgVB/2xst6j9I5RArHNola8E4+0P/on9df2SnTAmx8pWHneSwmrNt/J3VFLMhqns4zl6JmXkZ+niuxMhAGrmKBaBo94uMv2Sl+Xh3i+VOO0m5BdNZ1ElenbwQylHQY+VW1ydG1MaUEeNpG+EVgswzPMwPoLBgAFAsBcFQAGAAkDQA0DAAAAAAAHBgABAhMICQAHBgADABYICQEBCAIAAwwCAAAAUEYVOwAAAAAJAQMBEQoUCQADBAETCgsKFw0ODxARAwQACRQj5RfLl3rjrSoBAAAAQ2QAAVBGFTsAAAAAyYZnBwAAAABkAAAJAwMAAAEJDAkAAAIBBBMVCQjGASBMKQwnooTbKNxdBwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUHTKomh4KXvNgA0ovYKS5F8GIOBgAAAAAAAAAAAAAAAAAQgAAAAAAAAAAAAAAAAAAAAAAAEIF7RFOAwAAAAAAAAAAAAAAaAIAAAAAAAC4CwAAAAAAAOAA2mcAAAAAAAAAAAAAAAAAAAAApapuIXG0FuHSfsU8qME9s/kaic0AAwGCsZdSuxV5eCm+Ria4LEQPgTg4bg65gNrTAefEzpAfPQgCABIMAgAAAAAAAAAAAAAACAIABQwCAAAAsIOFAAAAAAADWk6DVOZO8lMFQg2r0dgfltD6tRL/B1hH3u00UzZdgqkAAxEqIPdq2eRt/F6mHNmFe7iwZpdrtGmHNJMFlK7c6Bc6k6kjBezr6u/tAgvu3OGsJSwSElmcOHZ21imqH/rhJ2KgqDJdBPFH4SYIM1kBAAA=',
    };
    const mockQuoteResponse = {
      ...mockQuote,
      ...{
        sentAmount: {
          amount: '1',
          valueInCurrency: '100',
          usd: '100',
        },
        toTokenAmount: {
          amount: '0.5',
          valueInCurrency: '1000',
          usd: '1000',
        },
        minToTokenAmount: {
          amount: '0.475',
          valueInCurrency: '950',
          usd: '950',
        },
        totalNetworkFee: {
          amount: '0.1',
          valueInCurrency: '10',
          usd: '10',
        },
        gasFee: {
          total: { amount: '0.05', valueInCurrency: '5', usd: '5' },
        },
        adjustedReturn: {
          valueInCurrency: '985',
          usd: '985',
        },
        cost: {
          valueInCurrency: '15',
          usd: '15',
        },
        swapRate: '0.5',
      },
    };

    const mockSolanaAccount = {
      id: 'solana-account-1',
      address: '0x123...',
      metadata: {
        snap: {
          id: 'test-snap',
        },
        keyring: {
          type: 'any',
        },
      },
      options: { scope: 'solana-chain-id' },
    };

    let mockMessengerCall: Mock;
    beforeEach(() => {
      vi.clearAllMocks();
      vi.clearAllTimers();
      vi.spyOn(Date, 'now').mockReturnValueOnce(1234567890);
      vi.spyOn(Date, 'now').mockReturnValueOnce(1234567891);
      mockMessengerCall = vi.fn();
      mockMessengerCall.mockImplementationOnce(vi.fn()); // stopPollingForQuotes
    });

    it('should successfully submit a transaction', async () => {
      mockMessengerCall.mockReturnValueOnce(mockSolanaAccount);
      mockMessengerCall.mockImplementationOnce(vi.fn()); // track event
      mockMessengerCall.mockResolvedValueOnce('signature');
      mockMessengerCall.mockReturnValueOnce(mockSolanaAccount);
      mockMessengerCall.mockReturnValueOnce({
        transactions: [],
      });

      await withController(
        { mockMessengerCall },
        async ({
          controller,
          rootMessenger,
          startPollingForBridgeTxStatusSpy,
        }) => {
          const result = await rootMessenger.call(
            'BridgeStatusController:submitTx',
            {
              accountAddress: 'SOLaccountAddress',
              quoteResponses: [mockQuoteResponse],
              isStxEnabled: false,
            },
          );
          controller.stopAllPolling();

          expect(mockMessengerCall.mock.calls).toMatchSnapshot();
          expect(result).toMatchSnapshot();
          expect(startPollingForBridgeTxStatusSpy).toHaveBeenCalledTimes(1);
          expect(
            startPollingForBridgeTxStatusSpy.mock.lastCall?.[0],
          ).toMatchSnapshot();
          expect(controller.state.txHistory[result.id]).toMatchSnapshot();
        },
      );
    });

    it('should throw error when snap ID is missing', async () => {
      const accountWithoutSnap = {
        ...mockSolanaAccount,
        metadata: { keyring: { type: 'any' }, snap: undefined },
      };
      mockMessengerCall.mockReturnValueOnce(accountWithoutSnap);
      mockMessengerCall.mockImplementationOnce(vi.fn()); // track event

      await withController(
        { mockMessengerCall },
        async ({ rootMessenger, startPollingForBridgeTxStatusSpy }) => {
          await expect(
            rootMessenger.call('BridgeStatusController:submitTx', {
              accountAddress: 'SOLaccountAddress',
              quoteResponses: [mockQuoteResponse],
              isStxEnabled: false,
            }),
          ).rejects.toThrow(
            'Failed to submit cross-chain swap transaction: undefined snap id',
          );
          expect(startPollingForBridgeTxStatusSpy).not.toHaveBeenCalled();
          expect(mockMessengerCall.mock.calls).toMatchSnapshot();
        },
      );
    });

    it('should throw error when account is missing', async () => {
      mockMessengerCall.mockReturnValueOnce(undefined);

      await withController(
        { mockMessengerCall },
        async ({ rootMessenger, startPollingForBridgeTxStatusSpy }) => {
          await expect(
            rootMessenger.call('BridgeStatusController:submitTx', {
              accountAddress: 'SOLaccountAddress',
              quoteResponses: [mockQuoteResponse],
              isStxEnabled: false,
            }),
          ).rejects.toThrow(
            'Failed to submit cross-chain swap transaction: undefined multichain account',
          );
          expect(startPollingForBridgeTxStatusSpy).not.toHaveBeenCalled();
        },
      );
    });

    it('should handle snap controller errors', async () => {
      mockMessengerCall.mockReturnValueOnce(mockSolanaAccount);
      mockMessengerCall.mockImplementationOnce(vi.fn()); // track event
      mockMessengerCall.mockRejectedValueOnce(new Error('Snap error'));

      await withController(
        { mockMessengerCall },
        async ({ rootMessenger, startPollingForBridgeTxStatusSpy }) => {
          await expect(
            rootMessenger.call('BridgeStatusController:submitTx', {
              accountAddress: 'SOLaccountAddress',
              quoteResponses: [mockQuoteResponse],
              isStxEnabled: false,
            }),
          ).rejects.toThrow('Snap error');
          expect(mockMessengerCall.mock.calls).toMatchSnapshot();
          expect(startPollingForBridgeTxStatusSpy).not.toHaveBeenCalled();
        },
      );
    });
  });

  describe('submitTx: Solana swap', () => {
    const mockQuoteResponse: QuoteResponseV1<string> & QuoteMetadata = {
      quote: {
        requestId: '123',
        srcChainId: ChainId.SOLANA,
        destChainId: ChainId.SOLANA,
        srcTokenAmount: '1000000000',
        srcAsset: {
          chainId: ChainId.SOLANA,
          address: 'native',
          symbol: 'SOL',
          name: 'Solana',
          decimals: 9,
          assetId: getNativeAssetForChainId(ChainId.SOLANA).assetId,
        },
        destTokenAmount: '500000000000000000s',
        minDestTokenAmount: '475000000000000000s',
        destAsset: {
          chainId: ChainId.SOLANA,
          address: '0x...',
          symbol: 'USDC',
          name: 'USDC',
          decimals: 18,
          assetId: `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/token:EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`,
        },
        bridgeId: 'test-bridge',
        bridges: [],
        steps: [
          {
            action: ActionTypes.SWAP,
            srcChainId: ChainId.SOLANA,
            destChainId: ChainId.SOLANA,
            srcAsset: {
              chainId: ChainId.SOLANA,
              address: 'native',
              symbol: 'SOL',
              name: 'Solana',
              decimals: 9,
              assetId: getNativeAssetForChainId(ChainId.SOLANA).assetId,
            },
            destAsset: {
              chainId: ChainId.SOLANA,
              address: '0x...',
              symbol: 'USDC',
              name: 'USDC',
              decimals: 18,
              assetId:
                'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/token:EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
            },
          },
        ],
        feeData: {
          [FeeType.METABRIDGE]: {
            amount: '1000000',
            asset: {
              chainId: ChainId.SOLANA,
              address: 'native',
              symbol: 'SOL',
              name: 'Solana',
              decimals: 9,
              assetId: getNativeAssetForChainId(ChainId.SOLANA).assetId,
            },
          },
        },
      },
      estimatedProcessingTimeInSeconds: 300,
      trade:
        'AQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAAQAHDXLY8oVRIwA8ZdRSGjM5RIZJW8Wv+Twyw3NqU4Hov+OHoHp/dmeDvstKbICW3ezeGR69t3/PTAvdXgZVdJFJXaxkoKXUTWfEAyQyCCG9nwVoDsd10OFdnM9ldSi+9SLqHpqWVDV+zzkmftkF//DpbXxqeH8obNXHFR7pUlxG9uNVOn64oNsFdeUvD139j1M51iRmUY839Y25ET4jDRscT081oGb+rLnywLjLSrIQx6MkqNBhCFbxqY1YmoGZVORW/QMGRm/lIRcy/+ytunLDm+e8jOW7xfcSayxDmzpAAAAAjJclj04kifG7PRApFI4NgwtaE5na/xCEBI572Nvp+FkAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAbd9uHXZaGT2cvhRs7reawctIXtX1s3kTqM9YV+/wCpBHnVW/IxwG7udMVuzmgVB/2xst6j9I5RArHNola8E4+0P/on9df2SnTAmx8pWHneSwmrNt/J3VFLMhqns4zl6JmXkZ+niuxMhAGrmKBaBo94uMv2Sl+Xh3i+VOO0m5BdNZ1ElenbwQylHQY+VW1ydG1MaUEeNpG+EVgswzPMwPoLBgAFAsBcFQAGAAkDQA0DAAAAAAAHBgABAhMICQAHBgADABYICQEBCAIAAwwCAAAAUEYVOwAAAAAJAQMBEQoUCQADBAETCgsKFw0ODxARAwQACRQj5RfLl3rjrSoBAAAAQ2QAAVBGFTsAAAAAyYZnBwAAAABkAAAJAwMAAAEJDAkAAAIBBBMVCQjGASBMKQwnooTbKNxdBwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUHTKomh4KXvNgA0ovYKS5F8GIOBgAAAAAAAAAAAAAAAAAQgAAAAAAAAAAAAAAAAAAAAAAAEIF7RFOAwAAAAAAAAAAAAAAaAIAAAAAAAC4CwAAAAAAAOAA2mcAAAAAAAAAAAAAAAAAAAAApapuIXG0FuHSfsU8qME9s/kaic0AAwGCsZdSuxV5eCm+Ria4LEQPgTg4bg65gNrTAefEzpAfPQgCABIMAgAAAAAAAAAAAAAACAIABQwCAAAAsIOFAAAAAAADWk6DVOZO8lMFQg2r0dgfltD6tRL/B1hH3u00UzZdgqkAAxEqIPdq2eRt/F6mHNmFe7iwZpdrtGmHNJMFlK7c6Bc6k6kjBezr6u/tAgvu3OGsJSwSElmcOHZ21imqH/rhJ2KgqDJdBPFH4SYIM1kBAAA=',
      sentAmount: {
        amount: '1',
        valueInCurrency: '100',
        usd: '100',
      },
      toTokenAmount: {
        amount: '0.5',
        valueInCurrency: '1000',
        usd: '1000',
      },
      minToTokenAmount: {
        amount: '0.475',
        valueInCurrency: '950',
        usd: '950',
      },
      totalNetworkFee: {
        amount: '0.1',
        valueInCurrency: '10',
        usd: '10',
      },
      gasFee: {
        total: { amount: '0.05', valueInCurrency: '5', usd: '5' },
      },
      adjustedReturn: {
        valueInCurrency: '985',
        usd: '985',
      },
      cost: {
        valueInCurrency: '15',
        usd: '15',
      },
      swapRate: '0.5',
    };

    const mockSolanaAccount = {
      id: 'solana-account-1',
      address: '0x123...',
      metadata: {
        snap: {
          id: 'test-snap',
        },
        keyring: {
          type: 'QR Hardware Wallet Device',
        },
      },
      options: { scope: 'solana-chain-id' },
    };
    let mockMessengerCall: Mock;

    beforeEach(() => {
      vi.clearAllMocks();
      vi.clearAllTimers();
      mockMessengerCall = vi.fn();
      vi.spyOn(Date, 'now').mockReturnValueOnce(1234567890);
      vi.spyOn(Date, 'now').mockReturnValueOnce(1234567891);
      mockMessengerCall.mockImplementationOnce(vi.fn()); // stopPollingForQuotes
    });

    it('should successfully submit a transaction', async () => {
      mockMessengerCall.mockReturnValueOnce(mockSolanaAccount);
      mockMessengerCall.mockImplementationOnce(vi.fn()); // track event
      mockMessengerCall.mockResolvedValueOnce({
        signature: 'signature',
      });
      mockMessengerCall.mockReturnValueOnce(mockSolanaAccount);
      mockMessengerCall.mockReturnValueOnce({
        transactions: [],
      });

      await withController(
        { mockMessengerCall },
        async ({
          controller,
          rootMessenger,
          startPollingForBridgeTxStatusSpy,
        }) => {
          const result = await rootMessenger.call(
            'BridgeStatusController:submitTx',
            {
              accountAddress: 'SOLaccountAddress',
              quoteResponses: [mockQuoteResponse],
              isStxEnabled: false,
            },
          );
          controller.stopAllPolling();

          expect(mockMessengerCall.mock.calls).toMatchSnapshot();
          expect(result).toMatchSnapshot();
          expect(controller.state.txHistory[result.id]).toMatchSnapshot();
          expect(
            mockMessengerCall.mock.calls.find(
              ([, eventName]) =>
                eventName === UnifiedSwapBridgeEventName.Completed,
            ),
          ).toStrictEqual([
            'BridgeController:trackUnifiedSwapBridgeEvent',
            UnifiedSwapBridgeEventName.Completed,
            expect.not.objectContaining({
              transaction_internal_id: expect.anything(),
            }),
          ]);
          expect(startPollingForBridgeTxStatusSpy).toHaveBeenCalledTimes(0);
        },
      );
    });

    it('settles an XRPL swap by polling the Snap transaction hash, not through a Snap event', async () => {
      const sourceAsset = getNativeAssetForChainId(ChainId.XRPL);
      const destAssetId = 'xrpl:0/token:USD.rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh';
      const txHex = '120000abCD';
      const transactionId = 'AB'.repeat(32);
      const account = { ...mockSolanaAccount, options: { scope: 'xrpl:0' } };
      mockMessengerCall.mockReturnValueOnce(account);
      mockMessengerCall.mockImplementationOnce(vi.fn()); // track event
      mockMessengerCall.mockResolvedValueOnce({ transactionId });
      mockMessengerCall.mockReturnValue(account);
      const srcChain = { txHash: transactionId, chainId: ChainId.XRPL };
      const fetchFn = vi
        .fn()
        .mockResolvedValue({ status: StatusTypes.COMPLETE, srcChain });

      await withController(
        {
          mockMessengerCall,
          options: { fetchFn, isQuoteStatusManagerEnabled: () => true },
        },
        async ({
          controller,
          rootMessenger,
          startPollingForBridgeTxStatusSpy,
        }) => {
          const result = await rootMessenger.call(
            'BridgeStatusController:submitTx',
            {
              accountAddress: account.address,
              quoteResponses: [
                {
                  ...mockQuoteResponse,
                  quoteId: 'xrpl-quote-id',
                  trade: { txHex },
                  quote: {
                    ...mockQuoteResponse.quote,
                    srcChainId: ChainId.XRPL,
                    destChainId: ChainId.XRPL,
                    bridgeId: 'xrpl_native',
                    bridges: ['xrpl_native'],
                    srcAsset: sourceAsset,
                    destAsset: { ...sourceAsset, assetId: destAssetId },
                  },
                },
              ],
              inputPrimaryDenomination: 'token_amount',
              isStxEnabled: false,
            },
          );
          controller.stopAllPolling();

          expect(mockMessengerCall).toHaveBeenCalledWith(
            'SnapController:handleRequest',
            expect.objectContaining({
              request: expect.objectContaining({
                method: 'signAndSendTransaction',
                params: {
                  accountId: account.id,
                  scope: 'xrpl:0',
                  transaction: txHex,
                  options: { sourceAssetId: sourceAsset.assetId, destAssetId },
                },
              }),
            }),
          );
          expect(result.id).toBe(transactionId);
          expect(
            controller.state.txHistory[transactionId].status,
          ).toMatchObject({
            status: StatusTypes.PENDING,
            srcChain: { txHash: transactionId, chainId: ChainId.XRPL },
          });
          expect(
            startPollingForBridgeTxStatusSpy,
          ).toHaveBeenCalledExactlyOnceWith({
            bridgeTxMetaId: transactionId,
          });
          expect(mockMessengerCall).not.toHaveBeenCalledWith(
            'BridgeController:trackUnifiedSwapBridgeEvent',
            UnifiedSwapBridgeEventName.Completed,
            expect.anything(),
          );

          expect(
            controller.state.txHistory[transactionId].reportedSubmittedTxHash,
          ).toBe(transactionId);
          const reportFinalisedSpy = vi.spyOn(
            QuoteStatusManager.prototype,
            'reportFinalised',
          );
          try {
            rootMessenger.publish(
              'MultichainTransactionsController:transactionConfirmed',
              { id: transactionId } as never,
            );
            expect(reportFinalisedSpy).not.toHaveBeenCalled();

            await controller._executePoll({ bridgeTxMetaId: transactionId });

            expect(reportFinalisedSpy).toHaveBeenCalledExactlyOnceWith(
              transactionId,
              true,
              ChainId.XRPL,
              transactionId,
            );
          } finally {
            reportFinalisedSpy.mockRestore();
          }

          expect(mockMessengerCall).toHaveBeenCalledWith(
            'BridgeController:trackUnifiedSwapBridgeEvent',
            UnifiedSwapBridgeEventName.Completed,
            expect.objectContaining({
              input_primary_denomination: 'token_amount',
            }),
          );
          expect(fetchFn).toHaveBeenCalledWith(
            expect.stringContaining(`srcTxHash=${transactionId}&`),
            expect.anything(),
          );
          expect(
            controller.state.txHistory[transactionId].status,
          ).toMatchObject({
            status: StatusTypes.COMPLETE,
            srcChain,
          });
        },
      );
    });

    it('does not finalize the quote status at broadcast', async () => {
      mockMessengerCall.mockReturnValueOnce(mockSolanaAccount);
      mockMessengerCall.mockImplementationOnce(vi.fn()); // track event
      mockMessengerCall.mockResolvedValueOnce({
        signature: 'signature',
      });
      mockMessengerCall.mockReturnValueOnce(mockSolanaAccount);
      mockMessengerCall.mockReturnValueOnce({
        transactions: [],
      });
      const reportFinalisedSpy = vi.spyOn(
        QuoteStatusManager.prototype,
        'reportFinalised',
      );

      try {
        await withController(
          { mockMessengerCall },
          async ({ controller, rootMessenger }) => {
            await rootMessenger.call('BridgeStatusController:submitTx', {
              accountAddress: 'SOLaccountAddress',
              quoteResponses: [mockQuoteResponse],
              isStxEnabled: false,
            });
            controller.stopAllPolling();

            expect(reportFinalisedSpy).not.toHaveBeenCalled();
          },
        );
      } finally {
        reportFinalisedSpy.mockRestore();
      }
    });

    it.each([
      ['MultichainTransactionsController:transactionConfirmed', true],
      ['MultichainTransactionsController:transactionFailed', false],
    ] as const)(
      'finalizes the quote status on %s for the swap transaction',
      async (eventType, success) => {
        mockMessengerCall.mockReturnValueOnce(mockSolanaAccount);
        mockMessengerCall.mockImplementationOnce(vi.fn()); // track event
        mockMessengerCall.mockResolvedValueOnce({
          signature: 'signature',
        });
        mockMessengerCall.mockReturnValueOnce(mockSolanaAccount);
        mockMessengerCall.mockReturnValueOnce({
          transactions: [],
        });
        const reportFinalisedSpy = vi.spyOn(
          QuoteStatusManager.prototype,
          'reportFinalised',
        );

        try {
          await withController(
            { mockMessengerCall },
            async ({ controller, rootMessenger }) => {
              await rootMessenger.call('BridgeStatusController:submitTx', {
                accountAddress: 'SOLaccountAddress',
                quoteResponses: [
                  { ...mockQuoteResponse, quoteId: 'solana-quote-id' },
                ],
                isStxEnabled: false,
              });
              controller.stopAllPolling();

              rootMessenger.publish(eventType, { id: 'signature' } as never);

              expect(reportFinalisedSpy).toHaveBeenCalledTimes(1);
              expect(reportFinalisedSpy).toHaveBeenCalledWith(
                'signature',
                success,
                ChainId.SOLANA,
                'signature',
              );
            },
          );
        } finally {
          reportFinalisedSpy.mockRestore();
        }
      },
    );

    it('ignores Snap transaction updates for transactions it did not submit', async () => {
      mockMessengerCall.mockReturnValueOnce(mockSolanaAccount);
      mockMessengerCall.mockImplementationOnce(vi.fn()); // track event
      mockMessengerCall.mockResolvedValueOnce({
        signature: 'signature',
      });
      mockMessengerCall.mockReturnValueOnce(mockSolanaAccount);
      mockMessengerCall.mockReturnValueOnce({
        transactions: [],
      });
      const reportFinalisedSpy = vi.spyOn(
        QuoteStatusManager.prototype,
        'reportFinalised',
      );

      try {
        await withController(
          { mockMessengerCall },
          async ({ controller, rootMessenger }) => {
            await rootMessenger.call('BridgeStatusController:submitTx', {
              accountAddress: 'SOLaccountAddress',
              quoteResponses: [
                { ...mockQuoteResponse, quoteId: 'solana-quote-id' },
              ],
              isStxEnabled: false,
            });
            controller.stopAllPolling();

            rootMessenger.publish(
              'MultichainTransactionsController:transactionConfirmed',
              { id: 'other-signature' } as never,
            );

            expect(reportFinalisedSpy).not.toHaveBeenCalled();
          },
        );
      } finally {
        reportFinalisedSpy.mockRestore();
      }
    });

    it('should throw error when snap ID is missing', async () => {
      const accountWithoutSnap = {
        ...mockSolanaAccount,
        metadata: { keyring: { type: 'any' }, snap: undefined },
      };
      mockMessengerCall.mockReturnValueOnce(accountWithoutSnap);
      mockMessengerCall.mockImplementationOnce(vi.fn()); // track event

      await withController(
        { mockMessengerCall },
        async ({ rootMessenger, startPollingForBridgeTxStatusSpy }) => {
          await expect(
            rootMessenger.call('BridgeStatusController:submitTx', {
              accountAddress: 'SOLaccountAddress',
              quoteResponses: [mockQuoteResponse],
              isStxEnabled: false,
            }),
          ).rejects.toThrow(
            'Failed to submit cross-chain swap transaction: undefined snap id',
          );
          expect(mockMessengerCall.mock.calls).toMatchSnapshot();
          expect(startPollingForBridgeTxStatusSpy).not.toHaveBeenCalled();
        },
      );
    });

    it('should throw error when account is missing', async () => {
      mockMessengerCall.mockReturnValueOnce(undefined);

      await withController(
        { mockMessengerCall },
        async ({ rootMessenger, startPollingForBridgeTxStatusSpy }) => {
          await expect(
            rootMessenger.call('BridgeStatusController:submitTx', {
              accountAddress: 'SOLaccountAddress',
              quoteResponses: [mockQuoteResponse],
              isStxEnabled: false,
            }),
          ).rejects.toThrow(
            'Failed to submit cross-chain swap transaction: undefined multichain account',
          );
          expect(mockMessengerCall.mock.calls).toMatchSnapshot();
          expect(startPollingForBridgeTxStatusSpy).not.toHaveBeenCalled();
        },
      );
    });

    it('should handle snap controller errors', async () => {
      mockMessengerCall.mockReturnValueOnce(mockSolanaAccount);
      mockMessengerCall.mockImplementationOnce(vi.fn()); // track event
      mockMessengerCall.mockRejectedValueOnce(new Error('Snap error'));

      await withController(
        { mockMessengerCall },
        async ({ rootMessenger, startPollingForBridgeTxStatusSpy }) => {
          await expect(
            rootMessenger.call('BridgeStatusController:submitTx', {
              accountAddress: 'SOLaccountAddress',
              quoteResponses: [mockQuoteResponse],
              isStxEnabled: false,
            }),
          ).rejects.toThrow('Snap error');
          expect(mockMessengerCall.mock.calls).toMatchSnapshot();
          expect(startPollingForBridgeTxStatusSpy).not.toHaveBeenCalled();
        },
      );
    });

    it('swallows a rejected swap-operation-completed trace', async () => {
      mockMessengerCall.mockReturnValueOnce(mockSolanaAccount);
      mockMessengerCall.mockImplementationOnce(vi.fn());
      mockMessengerCall.mockResolvedValueOnce({
        signature: 'signature',
      });
      mockMessengerCall.mockReturnValueOnce(mockSolanaAccount);
      mockMessengerCall.mockReturnValueOnce({
        transactions: [],
      });
      mockTraceFn.mockImplementation(async (request, fn) => {
        if (request.name === TraceName.SwapOperationCompleted) {
          throw new Error('trace boom');
        }
        return await fn?.();
      });

      await withController(
        { mockMessengerCall },
        async ({ controller, rootMessenger }) => {
          await expect(
            rootMessenger.call('BridgeStatusController:submitTx', {
              accountAddress: 'SOLaccountAddress',
              quoteResponses: [mockQuoteResponse],
              isStxEnabled: false,
            }),
          ).resolves.toBeDefined();
          controller.stopAllPolling();
        },
      );
    });
  });

  describe('submitTx: Tron swap with approval', () => {
    const mockTronApproval: TronTradeData = {
      raw_data_hex:
        '0a02aabb22084dde86d0f68ae3e5403a680801b2630a31747970652e676f6f676c65617069732e636f6d2f70726f746f636f6c2e54726967676572536d617274436f6e747261637412330a15418f7ea8cce9f8bba67d7ae59cd49a1965d617e71a121541a614f803b6fd780986a42c78ec9c7f77e6ded13c',
    };

    const mockTronTrade: TronTradeData = {
      raw_data_hex:
        '0a02aabb22084dde86d0f68ae3e5403a680801b2630a31747970652e676f6f676c65617069732e636f6d2f70726f746f636f6c2e54726967676572536d617274436f6e747261637412330a15418f7ea8cce9f8bba67d7ae59cd49a1965d617e71b121541a614f803b6fd780986a42c78ec9c7f77e6ded13c',
    };

    const mockQuoteResponse: QuoteResponseV1<TronTradeData, TronTradeData> &
      QuoteMetadata = {
      quote: {
        requestId: '123',
        srcChainId: ChainId.TRON,
        destChainId: ChainId.TRON,
        srcTokenAmount: '1000000',
        srcAsset: {
          chainId: ChainId.TRON,
          address: 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t', // USDT on Tron
          symbol: 'USDT',
          name: 'Tether USD',
          decimals: 6,
          assetId: 'tron:728126428/trc20:TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t',
        },
        destTokenAmount: '500000000',
        minDestTokenAmount: '475000000',
        destAsset: {
          chainId: ChainId.TRON,
          address: 'native',
          symbol: 'TRX',
          name: 'Tron',
          decimals: 6,
          assetId: 'tron:728126428/slip44:195',
        },
        bridgeId: 'test-bridge',
        bridges: [],
        steps: [
          {
            action: ActionTypes.SWAP,
            srcChainId: ChainId.TRON,
            destChainId: ChainId.TRON,
            srcAsset: {
              chainId: ChainId.TRON,
              address: 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t',
              symbol: 'USDT',
              name: 'Tether USD',
              decimals: 6,
              assetId:
                'tron:728126428/trc20:TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t',
            },
            destAsset: {
              chainId: ChainId.TRON,
              address: 'native',
              symbol: 'TRX',
              name: 'Tron',
              decimals: 6,
              assetId: 'tron:728126428/slip44:195',
            },
          },
        ],
        feeData: {
          [FeeType.METABRIDGE]: {
            amount: '10000',
            asset: {
              chainId: ChainId.TRON,
              address: 'native',
              symbol: 'TRX',
              name: 'Tron',
              decimals: 6,
              assetId: 'tron:728126428/slip44:195',
            },
          },
        },
      },
      estimatedProcessingTimeInSeconds: 30,
      approval: mockTronApproval,
      trade: mockTronTrade,
      sentAmount: {
        amount: '1',
        valueInCurrency: '1',
        usd: '1',
      },
      toTokenAmount: {
        amount: '500',
        valueInCurrency: '500',
        usd: '500',
      },
      minToTokenAmount: {
        amount: '475',
        valueInCurrency: '475',
        usd: '475',
      },
      totalNetworkFee: {
        amount: '0.01',
        valueInCurrency: '0.01',
        usd: '0.01',
      },
      gasFee: {
        total: { amount: '0.005', valueInCurrency: '0.005', usd: '0.005' },
      },
      adjustedReturn: {
        valueInCurrency: '499.99',
        usd: '499.99',
      },
      cost: {
        valueInCurrency: '0.01',
        usd: '0.01',
      },
      swapRate: '500',
    };

    const mockTronAccount = {
      id: 'tron-account-1',
      address: 'TRX123...',
      metadata: {
        snap: {
          id: 'npm:@metamask/tron-snap',
        },
        keyring: {
          type: 'any',
        },
      },
      options: { scope: 'tron-chain-id' },
    };

    let mockMessengerCall: Mock;
    beforeEach(() => {
      vi.clearAllMocks();
      vi.clearAllTimers();
      vi.spyOn(Date, 'now').mockReturnValueOnce(1234567890);
      vi.spyOn(Date, 'now').mockReturnValueOnce(1234567891);
      vi.spyOn(Date, 'now').mockReturnValueOnce(1234567892);
      mockMessengerCall = vi.fn();
      mockMessengerCall.mockImplementationOnce(vi.fn()); // stopPollingForQuotes
    });

    it('should successfully submit a Tron swap with approval transaction', async () => {
      mockMessengerCall.mockReturnValueOnce(mockTronAccount);
      mockMessengerCall.mockImplementationOnce(vi.fn()); // track event
      mockMessengerCall.mockResolvedValueOnce('approval-signature'); // approval tx
      mockMessengerCall.mockResolvedValueOnce('swap-signature'); // swap tx

      await withController(
        { mockMessengerCall },
        async ({
          controller,
          rootMessenger,
          startPollingForBridgeTxStatusSpy,
        }) => {
          const result = await rootMessenger.call(
            'BridgeStatusController:submitTx',
            {
              accountAddress: 'TRXaccountAddress',
              quoteResponses: [mockQuoteResponse],
              isStxEnabled: false,
            },
          );
          controller.stopAllPolling();

          expect(mockMessengerCall.mock.calls).toMatchSnapshot();
          expect(result).toMatchSnapshot();
          // Tron swaps start polling for async settlement
          expect(startPollingForBridgeTxStatusSpy).toHaveBeenCalledTimes(1);
          expect(controller.state.txHistory[result.id]).toMatchSnapshot();
        },
      );
    });

    it('should handle approval transaction errors', async () => {
      mockMessengerCall.mockReturnValueOnce(mockTronAccount);
      mockMessengerCall.mockImplementationOnce(vi.fn()); // track event
      mockMessengerCall.mockRejectedValueOnce(
        new Error('Approval transaction failed'),
      ); // approval tx error

      await withController(
        { mockMessengerCall },
        async ({ rootMessenger, startPollingForBridgeTxStatusSpy }) => {
          await expect(
            rootMessenger.call('BridgeStatusController:submitTx', {
              accountAddress: 'TRXaccountAddress',
              quoteResponses: [mockQuoteResponse],
              isStxEnabled: false,
            }),
          ).rejects.toThrow('Approval transaction failed');
          expect(startPollingForBridgeTxStatusSpy).not.toHaveBeenCalled();
          expect(mockMessengerCall.mock.calls).toMatchSnapshot();
        },
      );
    });

    it('should successfully submit a Tron bridge with approval transaction', async () => {
      const mockTronBridgeQuote = {
        ...mockQuoteResponse,
        quote: {
          ...mockQuoteResponse.quote,
          destChainId: ChainId.ETH, // Different chain = bridge
          destAsset: {
            chainId: ChainId.ETH,
            address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
            symbol: 'USDC',
            name: 'USD Coin',
            decimals: 6,
            assetId:
              'eip155:1/erc20:0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48' as CaipAssetType,
          },
          steps: [
            {
              ...mockQuoteResponse.quote.steps[0],
              action: ActionTypes.BRIDGE,
              destChainId: ChainId.ETH,
              destAsset: {
                chainId: ChainId.ETH,
                address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
                symbol: 'USDC',
                name: 'USD Coin',
                decimals: 6,
                assetId:
                  'eip155:1/erc20:0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48' as CaipAssetType,
              },
            },
          ],
        },
      };

      mockMessengerCall.mockReturnValueOnce(mockTronAccount);
      mockMessengerCall.mockImplementationOnce(vi.fn()); // track event
      mockMessengerCall.mockResolvedValueOnce('approval-signature'); // approval tx
      mockMessengerCall.mockResolvedValueOnce('bridge-signature'); // bridge tx

      await withController(
        { mockMessengerCall },
        async ({
          controller,
          rootMessenger,
          startPollingForBridgeTxStatusSpy,
        }) => {
          const result = await rootMessenger.call(
            'BridgeStatusController:submitTx',
            {
              accountAddress: 'TRXaccountAddress',
              quoteResponses: [mockTronBridgeQuote],
              isStxEnabled: false,
            },
          );
          controller.stopAllPolling();

          expect(mockMessengerCall.mock.calls).toMatchSnapshot();
          expect(result).toMatchSnapshot();
          expect(startPollingForBridgeTxStatusSpy).toHaveBeenCalledTimes(1);
          expect(
            startPollingForBridgeTxStatusSpy.mock.lastCall?.[0],
          ).toMatchSnapshot();
          expect(controller.state.txHistory[result.id]).toMatchSnapshot();
        },
      );
    });
  });

  describe('submitTx: EVM bridge', () => {
    const mockEvmQuoteResponse: QuoteResponseV1 & QuoteMetadata = {
      quote: {
        ...getMockQuote(),
        srcChainId: 42161, // Arbitrum
        destChainId: 10, // Optimism
      },
      estimatedProcessingTimeInSeconds: 15,
      sentAmount: { amount: '1.234', valueInCurrency: '2.00', usd: '1.01' },
      toTokenAmount: {
        amount: '1.5',
        valueInCurrency: '2.9999',
        usd: '0.134214',
      },
      minToTokenAmount: {
        amount: '1.425',
        valueInCurrency: '2.85',
        usd: '0.127',
      },
      totalNetworkFee: {
        amount: '.00055',
        valueInCurrency: undefined,
        usd: '2.5778',
      },
      gasFee: {
        total: { amount: '.00055', valueInCurrency: undefined, usd: '2.5778' },
      },
      adjustedReturn: { valueInCurrency: undefined, usd: undefined },
      swapRate: '1.234',
      cost: { valueInCurrency: undefined, usd: undefined },
      trade: {
        from: '0xaccount1',
        to: '0xbridgeContract',
        value: '0x0',
        data: '0xdata',
        chainId: 42161,
        gasLimit: 21000,
      },
      approval: {
        from: '0xaccount1',
        to: '0xtokenContract',
        value: '0x0',
        data: '0xapprovalData',
        chainId: 42161,
        gasLimit: 21000,
      },
    };
    validateQuoteResponseV1(mockEvmQuoteResponse);

    const mockEvmTxMeta = {
      id: 'test-tx-id',
      actionId: '1111111111.223',
      hash: '0xevmTxHash',
      time: 1234567890,
      status: 'unapproved',
      type: TransactionType.bridge,
      chainId: '0xa4b1', // 42161 in hex
      txParams: {
        from: '0xaccount1',
        to: '0xbridgeContract',
        value: '0x0',
        data: '0xdata',
        chainId: '0xa4b1',
        gasLimit: '0x5208',
      },
      txReceipt: {
        gasUsed: '0x2c92a',
        effectiveGasPrice: '0x1880a',
      },
    };

    const mockApprovalTxMeta = {
      id: 'test-approval-tx-id',
      actionId: '1111111111.222',
      hash: '0xapprovalTxHash',
      time: 1234567890,
      status: 'unapproved',
      type: TransactionType.bridgeApproval,
      chainId: '0xa4b1', // 42161 in hex
      txParams: {
        from: '0xaccount1',
        to: '0xtokenContract',
        value: '0x0',
        data: '0xapprovalData',
        chainId: '0xa4b1',
        gasLimit: '0x5208',
      },
      txReceipt: {
        gasUsed: '0x2c92a',
        effectiveGasPrice: '0x1880a',
      },
    };

    const mockEstimateGasFeeResult = {
      estimates: {
        type: GasFeeEstimateType.FeeMarket,
        high: {
          suggestedMaxFeePerGas: '0x1234',
          suggestedMaxPriorityFeePerGas: '0x5678',
        },
      },
    };

    let mockMessengerCall: Mock;

    beforeEach(() => {
      vi.clearAllMocks();
      vi.clearAllTimers();
      mockMessengerCall = vi.fn();
      vi.spyOn(Date, 'now').mockReturnValueOnce(1234567890);
      vi.spyOn(Date, 'now').mockReturnValueOnce(1234567891);
      vi.spyOn(Date, 'now').mockReturnValueOnce(1234567892);
      vi.spyOn(Date, 'now').mockReturnValueOnce(1234567893);
      vi.spyOn(Date, 'now').mockReturnValueOnce(1234567894);
      vi.spyOn(Math, 'random').mockReturnValueOnce(0.456);
      vi.spyOn(Math, 'random').mockReturnValueOnce(0.457);
      vi.spyOn(Math, 'random').mockReturnValueOnce(0.458);
      vi.spyOn(Math, 'random').mockReturnValueOnce(0.459);
      mockMessengerCall.mockImplementationOnce(vi.fn()); // stopPollingForQuotes
    });

    const setupEventTrackingMocks = (mockCall: Mock) => {
      mockCall.mockReturnValueOnce(mockSelectedAccount);
      mockCall.mockImplementationOnce(vi.fn()); // track event
      mockCall.mockReturnValueOnce([]); // isAtomicBatchSupported
    };

    const setupApprovalMocks = (mockCall: Mock) => {
      mockCall.mockReturnValueOnce(mockSelectedAccount);
      mockCall.mockReturnValueOnce('arbitrum-client-id');
      mockMessengerCall.mockResolvedValueOnce(mockEstimateGasFeeResult);
      mockMessengerCall.mockResolvedValueOnce({
        transactionMeta: mockApprovalTxMeta,
        result: Promise.resolve('0xapprovalTxHash'),
      });
      mockCall.mockReturnValueOnce({
        transactions: [mockApprovalTxMeta],
      });
    };

    const setupBridgeMocks = (mockCall: Mock) => {
      mockCall.mockReturnValueOnce(mockSelectedAccount);
      mockCall.mockReturnValueOnce('arbitrum');
      mockCall.mockResolvedValueOnce(mockEstimateGasFeeResult);
      mockCall.mockResolvedValueOnce({
        transactionMeta: mockEvmTxMeta,
        result: Promise.resolve('0xevmTxHash'),
      });
      mockCall.mockReturnValueOnce({
        transactions: [mockEvmTxMeta],
      });

      mockCall.mockReturnValueOnce(mockSelectedAccount);

      mockCall.mockReturnValue({
        transactions: [mockEvmTxMeta],
      });
    };

    const setupBridgeStxMocks = (mockCall: Mock) => {
      mockGenerateBatchId.mockReturnValueOnce('batchId1');
      mockCall.mockReturnValueOnce(mockSelectedAccount);
      mockCall.mockReturnValueOnce('arbitrum');
      mockCall.mockResolvedValueOnce(mockEstimateGasFeeResult);
      addTransactionBatchFn.mockResolvedValueOnce({
        batchId: 'batchId1',
      });
      mockCall.mockReturnValueOnce({
        transactions: [{ ...mockEvmTxMeta, batchId: 'batchId1' }],
      });

      mockCall.mockReturnValueOnce(mockSelectedAccount);

      mockCall.mockReturnValueOnce({
        transactions: [{ ...mockEvmTxMeta, batchId: 'batchId1' }],
      });
    };

    it('should successfully submit an EVM bridge transaction with approval', async () => {
      setupEventTrackingMocks(mockMessengerCall);
      setupApprovalMocks(mockMessengerCall);
      setupBridgeMocks(mockMessengerCall);

      await withController(
        { mockMessengerCall },
        async ({
          controller,
          rootMessenger,
          startPollingForBridgeTxStatusSpy,
        }) => {
          const result = await rootMessenger.call(
            'BridgeStatusController:submitTx',
            {
              accountAddress: 'otherAccount',
              quoteResponses: [mockEvmQuoteResponse],
              isStxEnabled: false,
            },
          );

          expect(result).toMatchSnapshot();
          expect(startPollingForBridgeTxStatusSpy).toHaveBeenCalledTimes(0);
          expect(controller.state.txHistory[result.id]).toMatchSnapshot();
          expect(mockMessengerCall.mock.calls).toMatchSnapshot();
          controller.stopAllPolling();
        },
      );
    });

    it('should successfully submit an EVM bridge transaction with no approval', async () => {
      setupEventTrackingMocks(mockMessengerCall);
      setupBridgeMocks(mockMessengerCall);

      await withController(
        { mockMessengerCall },
        async ({
          controller,
          rootMessenger,
          startPollingForBridgeTxStatusSpy,
        }) => {
          const erc20Token = {
            address: '0x0000000000000000000000000000000000000032',
            assetId: `eip155:10/slip44:60` as CaipAssetType,
            chainId: 10,
            symbol: 'WETH',
            decimals: 18,
            name: 'WETH',
            coinKey: 'WETH',
            logoURI:
              'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2/logo.png',
            priceUSD: '2478.63',
            icon: 'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2/logo.png',
          };
          const { approval, ...quoteWithoutApproval } = mockEvmQuoteResponse;
          const result = await rootMessenger.call(
            'BridgeStatusController:submitTx',
            {
              accountAddress: (quoteWithoutApproval.trade as TxData).from,
              quoteResponses: [
                {
                  ...quoteWithoutApproval,
                  quote: {
                    ...quoteWithoutApproval.quote,
                    destAsset: erc20Token,
                  },
                },
              ],
              isStxEnabled: false,
            },
          );

          expect(result).toMatchSnapshot();
          expect(startPollingForBridgeTxStatusSpy).toHaveBeenCalledTimes(0);
          expect(controller.state.txHistory[result.id]).toMatchSnapshot();
          expect(mockMessengerCall.mock.calls).toMatchSnapshot();
        },
      );
    });

    it('should handle smart transactions and include quotesReceivedContext', async () => {
      setupEventTrackingMocks(mockMessengerCall);
      setupBridgeStxMocks(mockMessengerCall);
      addTransactionBatchFn.mockResolvedValueOnce({
        batchId: 'batchId1',
      });

      await withController(
        { mockMessengerCall },
        async ({
          controller,
          rootMessenger,
          startPollingForBridgeTxStatusSpy,
        }) => {
          const { approval, ...quoteWithoutApproval } = mockEvmQuoteResponse;
          const quoteResponseV2 = mergeQuoteMetadata(
            toQuoteResponseV2(quoteWithoutApproval),
            quoteWithoutApproval,
          );
          const quotesReceivedContext = getQuotesReceivedProperties(
            quoteResponseV2,
            ['low_return'],
            true,
          );
          const result = await rootMessenger.call(
            'BridgeStatusController:submitTx',
            {
              accountAddress: (quoteWithoutApproval.trade as TxData).from,
              quoteResponses: [quoteWithoutApproval],
              isStxEnabled: true,
              quotesReceivedContext,
            },
          );
          controller.stopAllPolling();

          expect(result).toMatchSnapshot();
          expect(startPollingForBridgeTxStatusSpy).toHaveBeenCalledTimes(0);
          expect(controller.state.txHistory[result.id]).toMatchSnapshot();
          expect(addTransactionBatchFn.mock.calls).toMatchSnapshot();
          expect(mockMessengerCall.mock.calls).toMatchSnapshot();
        },
      );
    });

    it('should throw an error if account is not found', async () => {
      setupEventTrackingMocks(mockMessengerCall);
      mockMessengerCall.mockReturnValueOnce(undefined);
      mockMessengerCall.mockReturnValueOnce({});
      mockMessengerCall.mockReturnValueOnce({});
      mockMessengerCall.mockReturnValueOnce({});

      await withController(
        { mockMessengerCall },
        async ({
          controller,
          rootMessenger,
          startPollingForBridgeTxStatusSpy,
        }) => {
          const { approval, ...quoteWithoutApproval } = mockEvmQuoteResponse;

          await expect(
            rootMessenger.call('BridgeStatusController:submitTx', {
              accountAddress: (quoteWithoutApproval.trade as TxData).from,
              quoteResponses: [quoteWithoutApproval],
              isStxEnabled: false,
            }),
          ).rejects.toThrow(
            'Failed to submit cross-chain swap transaction: unknown account in trade data',
          );
          controller.stopAllPolling();

          expect(startPollingForBridgeTxStatusSpy).toHaveBeenCalledTimes(0);
          const addTransactionCall = mockMessengerCall.mock.calls.find(
            (call) => call[0] === 'TransactionController:addTransaction',
          );
          expect(addTransactionCall).toBeUndefined();
        },
      );
    });

    it('should throw an error if EVM trade data is not valid', async () => {
      setupEventTrackingMocks(mockMessengerCall);
      mockMessengerCall.mockReturnValueOnce(undefined);

      await withController(
        { mockMessengerCall },
        async ({
          controller,
          rootMessenger,
          startPollingForBridgeTxStatusSpy,
        }) => {
          const { approval, ...quoteWithoutApproval } = mockEvmQuoteResponse;

          await expect(
            rootMessenger.call('BridgeStatusController:submitTx', {
              accountAddress: (quoteWithoutApproval.trade as TxData).from,
              quoteResponses: [
                {
                  ...quoteWithoutApproval,
                  trade: (quoteWithoutApproval.trade as TxData).data,
                },
              ],
              isStxEnabled: false,
            }),
          ).rejects.toThrow(
            'Failed to submit cross-chain swap transaction: trade is not an EVM transaction',
          );
          controller.stopAllPolling();

          expect(startPollingForBridgeTxStatusSpy).toHaveBeenCalledTimes(0);
          const addTransactionCall = mockMessengerCall.mock.calls.find(
            (call) => call[0] === 'TransactionController:addTransaction',
          );
          expect(addTransactionCall).toBeUndefined();
        },
      );
    });

    it('should throw an error if Solana trade data is not valid', async () => {
      setupEventTrackingMocks(mockMessengerCall);
      mockMessengerCall.mockReturnValueOnce(undefined);

      await withController(
        { mockMessengerCall },
        async ({
          controller,
          rootMessenger,
          startPollingForBridgeTxStatusSpy,
        }) => {
          const { approval, ...quoteWithoutApproval } = mockEvmQuoteResponse;

          await expect(
            rootMessenger.call('BridgeStatusController:submitTx', {
              accountAddress: (quoteWithoutApproval.trade as TxData).from,
              quoteResponses: [
                {
                  ...quoteWithoutApproval,
                  quote: {
                    ...quoteWithoutApproval.quote,
                    srcChainId: ChainId.SOLANA,
                  },
                },
              ],
              isStxEnabled: false,
            }),
          ).rejects.toThrow(
            'Failed to submit cross-chain swap transaction: trade is not a non-EVM transaction',
          );
          controller.stopAllPolling();

          expect(startPollingForBridgeTxStatusSpy).toHaveBeenCalledTimes(0);
          const addTransactionCall = mockMessengerCall.mock.calls.find(
            (call) => call[0] === 'TransactionController:addTransaction',
          );
          expect(addTransactionCall).toBeUndefined();
        },
      );
    });

    it('should reset USDT allowance', async () => {
      setupEventTrackingMocks(mockMessengerCall);
      mockIsEthUsdt.mockReturnValueOnce(true);

      // USDT approval reset
      setupApprovalMocks(mockMessengerCall);

      // Approval tx
      setupApprovalMocks(mockMessengerCall);

      // Bridge transaction
      setupBridgeMocks(mockMessengerCall);

      await withController(
        { mockMessengerCall },
        async ({
          controller,
          rootMessenger,
          startPollingForBridgeTxStatusSpy,
        }) => {
          const result = await rootMessenger.call(
            'BridgeStatusController:submitTx',
            {
              accountAddress: (mockEvmQuoteResponse.trade as TxData).from,
              quoteResponses: [
                {
                  ...mockEvmQuoteResponse,
                  resetApproval: {
                    chainId: 1,
                    data: '0x095ea7b3000000000000000000000000881d40237659c251811cec9c364ef91dc08d300c0000000000000000000000000000000000000000000000000000000000000000',
                    from: '0xaccount1',
                    gasLimit: 21000,
                    to: '0xtokenContract',
                    value: '0x0',
                  },
                },
              ],
              isStxEnabled: false,
            },
          );
          controller.stopAllPolling();

          expect(result).toMatchSnapshot();
          expect(startPollingForBridgeTxStatusSpy).toHaveBeenCalledTimes(0);
          expect(controller.state.txHistory[result.id]).toMatchSnapshot();
          expect(mockMessengerCall.mock.calls).toMatchSnapshot();
        },
      );
    });

    it('should handle smart transactions with USDT reset', async () => {
      mockGenerateBatchId.mockReturnValueOnce('batchId1');
      setupEventTrackingMocks(mockMessengerCall);
      mockMessengerCall.mockReturnValueOnce(mockSelectedAccount);
      mockMessengerCall.mockReturnValueOnce('arbitrum');
      mockMessengerCall.mockResolvedValueOnce(mockEstimateGasFeeResult);
      mockMessengerCall.mockResolvedValueOnce(mockEstimateGasFeeResult);
      mockMessengerCall.mockResolvedValueOnce(mockEstimateGasFeeResult);
      addTransactionBatchFn.mockResolvedValueOnce({
        batchId: 'batchId1',
      });
      mockMessengerCall.mockReturnValueOnce({
        transactions: [{ ...mockEvmTxMeta, batchId: 'batchId1' }],
      });
      mockMessengerCall.mockReturnValueOnce(mockSelectedAccount);

      await withController(
        { mockMessengerCall },
        async ({
          controller,
          rootMessenger,
          startPollingForBridgeTxStatusSpy,
        }) => {
          const result = await rootMessenger.call(
            'BridgeStatusController:submitTx',
            {
              accountAddress: (mockEvmQuoteResponse.trade as TxData).from,
              quoteResponses: [
                {
                  ...mockEvmQuoteResponse,
                  resetApproval: {
                    chainId: 1,
                    data: '0x095ea7b3000000000000000000000000881d40237659c251811cec9c364ef91dc08d300c0000000000000000000000000000000000000000000000000000000000000000',
                    from: '0xaccount1',
                    gasLimit: 21000,
                    to: '0xtokenContract',
                    value: '0x0',
                  },
                },
              ],
              isStxEnabled: true,
            },
          );
          controller.stopAllPolling();

          expect(startPollingForBridgeTxStatusSpy).toHaveBeenCalledTimes(0);
          const { quote, txMetaId, batchId } =
            controller.state.txHistory[result.id];
          expect(quote).toBeDefined();
          expect(txMetaId).toBe(result.id);
          expect(batchId).toBe('batchId1');
          const mockCalls = mockMessengerCall.mock.calls;
          expect(
            mockCalls.filter(
              ([action]) => action === 'TransactionController:estimateGasFee',
            ),
          ).toHaveLength(3);
          expect(
            mockCalls.filter(
              ([action]) => action === 'TransactionController:addTransaction',
            ),
          ).toHaveLength(0);
          expect(addTransactionBatchFn).toHaveBeenCalledTimes(1);
          expect(
            mockCalls.filter(
              ([action]) =>
                action === 'TransactionController:updateTransaction',
            ),
          ).toHaveLength(1);
          expect(mockMessengerCall).toHaveBeenCalledTimes(11);
        },
      );
    });

    it('should throw an error if approval tx fails (before adding tx)', async () => {
      mockGenerateBatchId.mockReturnValueOnce('batchId1');
      setupEventTrackingMocks(mockMessengerCall);
      mockMessengerCall.mockReturnValueOnce(mockSelectedAccount);
      mockMessengerCall.mockReturnValueOnce('arbitrum-client-id');
      mockMessengerCall.mockResolvedValueOnce(mockEstimateGasFeeResult);
      mockMessengerCall.mockRejectedValueOnce(new Error('Approval tx failed'));
      mockMessengerCall.mockReturnValueOnce({});
      mockMessengerCall.mockReturnValueOnce({});

      await withController(
        { mockMessengerCall },
        async ({ rootMessenger, startPollingForBridgeTxStatusSpy }) => {
          await expect(
            rootMessenger.call('BridgeStatusController:submitTx', {
              accountAddress: (mockEvmQuoteResponse.trade as TxData).from,
              quoteResponses: [mockEvmQuoteResponse],
              isStxEnabled: false,
            }),
          ).rejects.toThrow('Approval tx failed');

          expect(startPollingForBridgeTxStatusSpy).toHaveBeenCalledTimes(0);
          expect(
            mockMessengerCall.mock.calls.filter(
              ([action]) =>
                action === 'BridgeController:trackUnifiedSwapBridgeEvent',
            ),
          ).toMatchSnapshot();
        },
      );
    });

    it('should throw an error if approval tx fails (after adding tx)', async () => {
      mockGenerateBatchId.mockReturnValueOnce('batchId1');
      setupEventTrackingMocks(mockMessengerCall);
      mockMessengerCall.mockReturnValueOnce(mockSelectedAccount);
      mockMessengerCall.mockReturnValueOnce('arbitrum-client-id');
      mockMessengerCall.mockResolvedValueOnce(mockEstimateGasFeeResult);
      mockMessengerCall.mockRejectedValueOnce(new Error('Approval tx failed'));
      mockMessengerCall.mockReturnValueOnce({
        transactions: [{ ...mockEvmTxMeta, batchId: 'batchId1' }],
      });
      mockMessengerCall.mockReturnValueOnce({
        transactions: [{ ...mockEvmTxMeta, batchId: 'batchId1' }],
      });

      await withController(
        { mockMessengerCall },
        async ({ rootMessenger, startPollingForBridgeTxStatusSpy }) => {
          await expect(
            rootMessenger.call('BridgeStatusController:submitTx', {
              accountAddress: (mockEvmQuoteResponse.trade as TxData).from,
              quoteResponses: [mockEvmQuoteResponse],
              isStxEnabled: false,
            }),
          ).rejects.toThrow('Approval tx failed');

          expect(startPollingForBridgeTxStatusSpy).toHaveBeenCalledTimes(0);
          expect(
            mockMessengerCall.mock.calls.filter(
              ([action]) =>
                action === 'BridgeController:trackUnifiedSwapBridgeEvent',
            ),
          ).toMatchSnapshot();
        },
      );
    });

    it('should throw an error if approval tx meta does not exist', async () => {
      setupEventTrackingMocks(mockMessengerCall);
      mockMessengerCall.mockReturnValueOnce(mockSelectedAccount);
      mockMessengerCall.mockReturnValueOnce('arbitrum-client-id');
      mockMessengerCall.mockResolvedValueOnce(mockEstimateGasFeeResult);
      mockMessengerCall.mockResolvedValueOnce({
        transactionMeta: undefined,
        result: new Promise((resolve) => resolve('0xevmTxHash')),
      });
      mockMessengerCall.mockReturnValueOnce({
        transactions: [],
      });

      setupBridgeMocks(mockMessengerCall);

      await withController(
        { mockMessengerCall },
        async ({ rootMessenger, startPollingForBridgeTxStatusSpy }) => {
          await expect(
            rootMessenger.call('BridgeStatusController:submitTx', {
              accountAddress: (mockEvmQuoteResponse.trade as TxData).from,
              quoteResponses: [mockEvmQuoteResponse],
              isStxEnabled: false,
            }),
          ).rejects.toThrow(
            'Failed to submit cross-chain swap tx: txMeta for txHash was not found',
          );

          expect(startPollingForBridgeTxStatusSpy).toHaveBeenCalledTimes(0);
          expect(mockMessengerCall.mock.calls).toMatchSnapshot();
        },
      );
    });

    it('should delay after submitting linea approval', async () => {
      const handleLineaDelaySpy = vi
        .spyOn(transactionUtils, 'handleApprovalDelay')
        .mockResolvedValueOnce();

      setupEventTrackingMocks(mockMessengerCall);
      setupApprovalMocks(mockMessengerCall);
      setupBridgeMocks(mockMessengerCall);

      await withController(
        { mockMessengerCall, options: { traceFn: mockTraceFn } },
        async ({
          controller,
          rootMessenger,
          startPollingForBridgeTxStatusSpy,
        }) => {
          const lineaQuoteResponse = {
            ...mockEvmQuoteResponse,
            quote: { ...mockEvmQuoteResponse.quote, srcChainId: 59144 },
            trade: {
              ...(mockEvmQuoteResponse.trade as TxData),
              gasLimit: null,
            },
          };

          const result = await rootMessenger.call(
            'BridgeStatusController:submitTx',
            {
              accountAddress: 'otherAccount',
              quoteResponses: [lineaQuoteResponse],
              isStxEnabled: false,
            },
          );
          controller.stopAllPolling();

          expect(mockTraceFn).toHaveBeenCalledTimes(2);
          expect(handleLineaDelaySpy).toHaveBeenCalledTimes(1);
          expect(result).toMatchSnapshot();
          expect(startPollingForBridgeTxStatusSpy).toHaveBeenCalledTimes(0);
          expect(controller.state.txHistory[result.id]).toMatchSnapshot();
          expect(mockMessengerCall.mock.calls).toMatchSnapshot();
          expect(mockTraceFn.mock.calls).toMatchSnapshot();
        },
      );
    });

    it('should delay after submitting base approval', async () => {
      const handleBaseDelaySpy = vi
        .spyOn(transactionUtils, 'handleApprovalDelay')
        .mockResolvedValueOnce();

      setupEventTrackingMocks(mockMessengerCall);
      setupApprovalMocks(mockMessengerCall);
      setupBridgeMocks(mockMessengerCall);

      await withController(
        { mockMessengerCall, options: { traceFn: mockTraceFn } },
        async ({
          controller,
          rootMessenger,
          startPollingForBridgeTxStatusSpy,
        }) => {
          const baseQuoteResponse = {
            ...mockEvmQuoteResponse,
            quote: { ...mockEvmQuoteResponse.quote, srcChainId: 8453 },
            trade: {
              ...(mockEvmQuoteResponse.trade as TxData),
              gasLimit: null,
            },
          };

          const result = await rootMessenger.call(
            'BridgeStatusController:submitTx',
            {
              accountAddress: 'otherAccount',
              quoteResponses: [baseQuoteResponse],
              isStxEnabled: false,
            },
          );
          controller.stopAllPolling();

          expect(mockTraceFn).toHaveBeenCalledTimes(2);
          expect(handleBaseDelaySpy).toHaveBeenCalledTimes(1);
          expect(result).toMatchSnapshot();
          expect(startPollingForBridgeTxStatusSpy).toHaveBeenCalledTimes(0);
          expect(controller.state.txHistory[result.id]).toMatchSnapshot();
          expect(mockMessengerCall.mock.calls).toMatchSnapshot();
          expect(mockTraceFn.mock.calls).toMatchSnapshot();
        },
      );
    });

    it('waits for approval tx confirmation before swap for hardware wallet on mobile', async () => {
      const waitForTxConfirmationSpy = vi
        .spyOn(transactionUtils, 'waitForTxConfirmation')
        .mockResolvedValueOnce({
          ...mockApprovalTxMeta,
          status: TransactionStatus.confirmed,
        } as never);
      const handleMobileHardwareWalletDelaySpy = vi
        .spyOn(transactionUtils, 'handleMobileHardwareWalletDelay')
        .mockResolvedValueOnce();

      // Mock for hardware wallet check
      mockMessengerCall.mockReturnValueOnce({
        ...mockSelectedAccount,
        metadata: {
          ...mockSelectedAccount.metadata,
          keyring: {
            type: 'Ledger Hardware',
          },
        },
      });
      mockMessengerCall.mockImplementationOnce(vi.fn()); // track event
      mockMessengerCall.mockReturnValueOnce([]); // isAtomicBatchSupported

      setupApprovalMocks(mockMessengerCall);
      setupBridgeMocks(mockMessengerCall);

      await withController(
        {
          mockMessengerCall,
          options: { traceFn: mockTraceFn, clientId: BridgeClientId.MOBILE },
        },
        async ({
          controller,
          rootMessenger,
          startPollingForBridgeTxStatusSpy,
        }) => {
          const result = await rootMessenger.call(
            'BridgeStatusController:submitTx',
            {
              accountAddress: (mockEvmQuoteResponse.trade as TxData).from,
              quoteResponses: [mockEvmQuoteResponse],
              isStxEnabled: false,
            },
          );
          controller.stopAllPolling();

          expect(mockTraceFn).toHaveBeenCalledTimes(2);
          expect(handleMobileHardwareWalletDelaySpy).toHaveBeenCalledTimes(1);
          expect(handleMobileHardwareWalletDelaySpy).toHaveBeenCalledWith(true);
          expect(
            handleMobileHardwareWalletDelaySpy.mock.invocationCallOrder[0],
          ).toBeLessThan(waitForTxConfirmationSpy.mock.invocationCallOrder[0]);
          expect(waitForTxConfirmationSpy).toHaveBeenCalledWith(
            expect.any(Object),
            mockApprovalTxMeta.id,
          );
          expect(result).toMatchSnapshot();
          expect(startPollingForBridgeTxStatusSpy).toHaveBeenCalledTimes(0);
          expect(controller.state.txHistory[result.id]).toMatchSnapshot();
          expect(mockMessengerCall.mock.calls).toMatchSnapshot();
          expect(mockTraceFn.mock.calls).toMatchSnapshot();
        },
      );
    });

    it('should not call handleMobileHardwareWalletDelay on extension', async () => {
      const handleMobileHardwareWalletDelaySpy = vi
        .spyOn(transactionUtils, 'handleMobileHardwareWalletDelay')
        .mockResolvedValueOnce();

      setupEventTrackingMocks(mockMessengerCall);
      setupApprovalMocks(mockMessengerCall);
      setupBridgeMocks(mockMessengerCall);

      await withController(
        {
          mockMessengerCall,
          options: {
            traceFn: mockTraceFn,
            clientId: BridgeClientId.EXTENSION,
          },
        },
        async ({
          controller,
          rootMessenger,
          startPollingForBridgeTxStatusSpy,
        }) => {
          const result = await rootMessenger.call(
            'BridgeStatusController:submitTx',
            {
              accountAddress: 'otherAccount',
              quoteResponses: [mockEvmQuoteResponse],
              isStxEnabled: false,
            },
          );
          controller.stopAllPolling();

          expect(mockTraceFn).toHaveBeenCalledTimes(2);
          // Should call the function but with false since it's Extension
          expect(handleMobileHardwareWalletDelaySpy).toHaveBeenCalledTimes(1);
          expect(handleMobileHardwareWalletDelaySpy).toHaveBeenCalledWith(
            false,
          );
          expect(result).toMatchSnapshot();
          expect(startPollingForBridgeTxStatusSpy).toHaveBeenCalledTimes(0);
          expect(controller.state.txHistory[result.id]).toMatchSnapshot();
          expect(mockMessengerCall.mock.calls).toMatchSnapshot();
          expect(mockTraceFn.mock.calls).toMatchSnapshot();
        },
      );
    });

    it('should not call handleMobileHardwareWalletDelay with true for non-hardware wallet on mobile', async () => {
      const handleMobileHardwareWalletDelaySpy = vi
        .spyOn(transactionUtils, 'handleMobileHardwareWalletDelay')
        .mockResolvedValueOnce();

      // Mock for non-hardware wallet check
      mockMessengerCall.mockReturnValueOnce({
        ...mockSelectedAccount,
        metadata: {
          ...mockSelectedAccount.metadata,
          keyring: {
            type: 'HD Key Tree', // Not a hardware wallet
          },
        },
      });
      mockMessengerCall.mockImplementationOnce(vi.fn()); // track event
      mockMessengerCall.mockReturnValueOnce([]); // isAtomicBatchSupported

      setupApprovalMocks(mockMessengerCall);
      setupBridgeMocks(mockMessengerCall);

      await withController(
        {
          mockMessengerCall,
          options: { traceFn: mockTraceFn, clientId: BridgeClientId.MOBILE },
        },
        async ({
          controller,
          rootMessenger,
          startPollingForBridgeTxStatusSpy,
        }) => {
          const result = await rootMessenger.call(
            'BridgeStatusController:submitTx',
            {
              accountAddress: (mockEvmQuoteResponse.trade as TxData).from,
              quoteResponses: [mockEvmQuoteResponse],
              isStxEnabled: false,
            },
          );
          controller.stopAllPolling();

          expect(mockTraceFn).toHaveBeenCalledTimes(2);
          // Should call the function but with false since it's not a hardware wallet
          expect(handleMobileHardwareWalletDelaySpy).toHaveBeenCalledTimes(1);
          expect(handleMobileHardwareWalletDelaySpy).toHaveBeenCalledWith(
            false,
          );
          expect(result).toMatchSnapshot();
          expect(startPollingForBridgeTxStatusSpy).toHaveBeenCalledTimes(0);
          expect(controller.state.txHistory[result.id]).toMatchSnapshot();
          expect(mockMessengerCall.mock.calls).toMatchSnapshot();
          expect(mockTraceFn.mock.calls).toMatchSnapshot();
        },
      );
    });

    describe('actionId tracking and rekeying', () => {
      it('should add pre-submission history keyed by actionId and rekey to txMeta.id after success', async () => {
        // Mock generateActionId to return a predictable value
        vi.spyOn(transactionUtils, 'generateActionId').mockReturnValueOnce(
          '1234567890.456',
        );

        setupEventTrackingMocks(mockMessengerCall);
        // No approval for this test - direct to bridge tx
        const { approval, ...quoteWithoutApproval } = mockEvmQuoteResponse;
        setupBridgeMocks(mockMessengerCall);

        await withController(
          { mockMessengerCall },
          async ({
            controller,
            rootMessenger,
            startPollingForBridgeTxStatusSpy,
          }) => {
            const result = await rootMessenger.call(
              'BridgeStatusController:submitTx',
              {
                accountAddress: (quoteWithoutApproval.trade as TxData).from,
                quoteResponses: [quoteWithoutApproval],
                isStxEnabled: false, // STX disabled - uses non-batch path
              },
            );
            controller.stopAllPolling();

            // Verify the final history is keyed by txMeta.id (not actionId)
            expect(controller.state.txHistory[result.id]).toBeDefined();
            expect(controller.state.txHistory[result.id].txMetaId).toBe(
              result.id,
            );
            expect(controller.state.txHistory[result.id].actionId).toBe(
              '1111111111.223',
            );

            // Verify the actionId key no longer exists (was rekeyed)
            expect(
              controller.state.txHistory['1234567890.456'],
            ).toBeUndefined();

            // Verify srcTxHash was updated during rekey
            expect(
              controller.state.txHistory[result.id].status.srcChain.txHash,
            ).toBe(result.hash);

            expect(startPollingForBridgeTxStatusSpy).toHaveBeenCalledTimes(0);
          },
        );
      });

      it('should preserve pre-submission history for tracking when trade tx submission fails (before adding tx to state)', async () => {
        const mockActionId = '9876543210.789';
        vi.spyOn(transactionUtils, 'generateActionId')
          .mockReturnValueOnce('9876543210.789')
          .mockReturnValueOnce('9876543210.790');

        setupEventTrackingMocks(mockMessengerCall);
        const { approval, ...quoteWithoutApproval } = mockEvmQuoteResponse;

        // Setup for trade tx (no approval)
        mockMessengerCall.mockReturnValueOnce(mockSelectedAccount);
        mockMessengerCall.mockReturnValueOnce('arbitrum-client-id');
        mockMessengerCall.mockResolvedValueOnce({
          estimates: {
            type: GasFeeEstimateType.FeeMarket,
            high: {
              suggestedMaxFeePerGas: '0x1234',
              suggestedMaxPriorityFeePerGas: '0x5678',
            },
          },
        });

        // Trade tx fails during submission
        mockMessengerCall.mockRejectedValueOnce(
          new Error('Trade tx submission failed'),
        );
        mockMessengerCall.mockReturnValueOnce({});
        mockMessengerCall.mockReturnValueOnce({});
        mockMessengerCall.mockReturnValueOnce({});

        await withController(
          { mockMessengerCall },
          async ({
            controller,
            rootMessenger,
            startPollingForBridgeTxStatusSpy,
          }) => {
            await expect(
              rootMessenger.call('BridgeStatusController:submitTx', {
                accountAddress: (quoteWithoutApproval.trade as TxData).from,
                quoteResponses: [quoteWithoutApproval],
                isStxEnabled: false,
              }),
            ).rejects.toThrow('Trade tx submission failed');

            // Verify: Pre-submission history should still exist keyed by actionId
            // This allows failed event tracking to find the quote data
            expect(controller.state.txHistory[mockActionId]).toBeDefined();
            expect(controller.state.txHistory[mockActionId].actionId).toBe(
              mockActionId,
            );
            expect(
              controller.state.txHistory[mockActionId].txMetaId,
            ).toBeUndefined();
            expect(
              controller.state.txHistory[mockActionId].status.srcChain.txHash,
            ).toBeUndefined(); // Empty since tx w submitted

            expect(startPollingForBridgeTxStatusSpy).toHaveBeenCalledTimes(0);
            const expectedProperties = {
              account_hardware_type: null,
              action_type: 'swapbridge-v1',
              chain_id_destination: 'eip155:10',
              chain_id_source: 'eip155:42161',
              custom_slippage: false,
              destination_hash_present: false,
              feature_id: 'unified_swap_bridge',
              gas_included: false,
              gas_included_7702: false,
              is_hardware_wallet: false,
              location: 'Unknown',
              price_impact: 0,
              provider: 'lifi_across',
              quoted_time_minutes: 0.25,
              slippage_limit: 0,
              source_hash_present: false,
              stx_enabled: false,
              swap_type: 'crosschain',
              token_address_destination: 'eip155:10/slip44:60',
              token_address_source: 'eip155:42161/slip44:60',
              token_security_type_destination: null,
              token_symbol_destination: 'ETH',
              token_symbol_source: 'ETH',
              usd_amount_source: 1.01,
              usd_quoted_gas: 2.5778,
              usd_quoted_return: 0,
            };

            expect(
              mockMessengerCall.mock.calls.filter(
                ([action]) =>
                  action === 'BridgeController:trackUnifiedSwapBridgeEvent',
              ),
            ).toStrictEqual([
              [
                'BridgeController:trackUnifiedSwapBridgeEvent',
                'Unified SwapBridge Submitted',
                expectedProperties,
              ],
              [
                'BridgeController:trackUnifiedSwapBridgeEvent',
                'Unified SwapBridge Failed',
                {
                  ...expectedProperties,
                  actual_time_minutes: 0.000016666666666666667,
                  allowance_reset_transaction: undefined,
                  approval_transaction: undefined,
                  destination_transaction: 'FAILED',
                  error_code: 'unknown',
                  error_message: 'Trade tx submission failed',
                  failure_phase: 'broadcast',
                  source_transaction: 'PENDING',
                  quote_vs_execution_ratio: 0,
                  quoted_vs_used_gas_ratio: 0,
                  security_warnings: [],
                  usd_actual_gas: 0,
                  usd_actual_return: 0,
                  usd_quoted_return: 0.134214,
                },
              ],
            ]);
          },
        );
      });

      it('should use provided actionId from addTransactionFn result', async () => {
        vi.spyOn(transactionUtils, 'generateActionId')
          .mockReturnValueOnce('1111111111.222')
          .mockReturnValueOnce('1111111111.223');

        setupEventTrackingMocks(mockMessengerCall);
        setupApprovalMocks(mockMessengerCall);
        setupBridgeMocks(mockMessengerCall);

        await withController(
          { mockMessengerCall },
          async ({
            controller,
            rootMessenger,
            startPollingForBridgeTxStatusSpy,
          }) => {
            const result = await rootMessenger.call(
              'BridgeStatusController:submitTx',
              {
                accountAddress: (mockEvmQuoteResponse.trade as TxData).from,
                quoteResponses: [mockEvmQuoteResponse],
                isStxEnabled: false,
              },
            );
            controller.stopAllPolling();
            expect(result).toMatchInlineSnapshot(`
              {
                "actionId": "1111111111.223",
                "chainId": "0xa4b1",
                "hash": "0xevmTxHash",
                "id": "test-tx-id",
                "status": "unapproved",
                "time": 1234567890,
                "txParams": {
                  "chainId": "0xa4b1",
                  "data": "0xdata",
                  "from": "0xaccount1",
                  "gasLimit": "0x5208",
                  "to": "0xbridgeContract",
                  "value": "0x0",
                },
                "txReceipt": {
                  "effectiveGasPrice": "0x1880a",
                  "gasUsed": "0x2c92a",
                },
                "type": "bridge",
              }
            `);

            // Verify actionId is stored in the history item
            expect(controller.state.txHistory[result.id].actionId).toBe(
              '1111111111.223',
            );
            expect(startPollingForBridgeTxStatusSpy).toHaveBeenCalledTimes(0);
          },
        );
      });
    });
  });

  describe('submitTx: EVM swap', () => {
    const mockEvmQuoteResponse = {
      ...getMockQuote(),
      quote: {
        ...getMockQuote(),
        srcChainId: 42161,
        destChainId: 42161,
      },
      estimatedProcessingTimeInSeconds: 0,
      sentAmount: { amount: '1.234', valueInCurrency: '2.00', usd: '1.01' },
      toTokenAmount: {
        amount: '1.5',
        valueInCurrency: '2.9999',
        usd: '0.134214',
      },
      minToTokenAmount: {
        amount: '1.425',
        valueInCurrency: '2.85',
        usd: '0.127',
      },
      totalNetworkFee: {
        amount: '1.234',
        valueInCurrency: undefined,
        usd: undefined,
      },
      gasFee: {
        total: { amount: '1.234', valueInCurrency: undefined, usd: '2.5778' },
      },
      adjustedReturn: { valueInCurrency: undefined, usd: undefined },
      swapRate: '1.234',
      cost: { valueInCurrency: undefined, usd: undefined },
      trade: {
        from: '0xaccount1',
        to: '0xbridgeContract',
        value: '0x0',
        data: '0xdata',
        chainId: 42161,
        gasLimit: 21000,
      },
      approval: {
        from: '0xaccount1',
        to: '0xtokenContract',
        value: '0x0',
        data: '0xapprovalData',
        chainId: 42161,
        gasLimit: 21000,
      },
    } as const;

    const mockEvmTxMeta = {
      id: 'test-tx-id',
      hash: '0xevmTxHash',
      time: 1234567890,
      status: 'unapproved',
      type: TransactionType.swap,
      chainId: '0xa4b1', // 42161 in hex
      txParams: {
        from: '0xaccount1',
        to: '0xbridgeContract',
        value: '0x0',
        data: '0xdata',
        chainId: '0xa4b1',
        gasLimit: '0x5208',
      },
    };

    const mockApprovalTxMeta = {
      id: 'test-approval-tx-id',
      hash: '0xapprovalTxHash',
      time: 1234567890,
      status: 'unapproved',
      type: TransactionType.swapApproval,
      chainId: '0xa4b1', // 42161 in hex
      txParams: {
        from: '0xaccount1',
        to: '0xtokenContract',
        value: '0x0',
        data: '0xapprovalData',
        chainId: '0xa4b1',
        gasLimit: '0x5208',
      },
    };

    const mockEstimateGasFeeResult = {
      estimates: {
        type: GasFeeEstimateType.FeeMarket,
        high: {
          suggestedMaxFeePerGas: '0x1234',
          suggestedMaxPriorityFeePerGas: '0x5678',
        },
      },
    };
    let mockMessengerCall: Mock;

    beforeEach(() => {
      vi.clearAllMocks();
      mockMessengerCall = vi.fn();
      vi.spyOn(Date, 'now').mockReturnValueOnce(1234567890);
      vi.spyOn(Date, 'now').mockReturnValueOnce(1234567891);
      vi.spyOn(Date, 'now').mockReturnValueOnce(1234567892);
      vi.spyOn(Date, 'now').mockReturnValueOnce(1234567893);
      vi.spyOn(Date, 'now').mockReturnValueOnce(1234567894);
      vi.spyOn(Date, 'now').mockReturnValueOnce(1234567895);
      vi.spyOn(Date, 'now').mockReturnValueOnce(1234567896);
      vi.spyOn(Date, 'now').mockReturnValueOnce(1234567897);
      vi.spyOn(Date, 'now').mockReturnValueOnce(1234567898);
      vi.spyOn(Math, 'random').mockReturnValueOnce(0.456);
      vi.spyOn(Math, 'random').mockReturnValueOnce(0.457);
      vi.spyOn(Math, 'random').mockReturnValueOnce(0.458);
      mockMessengerCall.mockImplementationOnce(vi.fn()); // stopPollingForQuotes
    });

    const setupEventTrackingMocks = (mockCall: Mock) => {
      mockCall.mockReturnValueOnce(mockSelectedAccount);
      mockCall.mockImplementationOnce(vi.fn()); // track event
      mockCall.mockReturnValueOnce([]); // isAtomicBatchSupported
    };

    const setupApprovalMocks = () => {
      mockMessengerCall.mockReturnValueOnce(mockSelectedAccount);
      mockMessengerCall.mockReturnValueOnce('arbitrum-client-id');
      mockMessengerCall.mockResolvedValueOnce(mockEstimateGasFeeResult);
      mockMessengerCall.mockResolvedValueOnce({
        transactionMeta: mockApprovalTxMeta,
        result: Promise.resolve('0xapprovalTxHash'),
      });
      mockMessengerCall.mockReturnValueOnce({
        transactions: [mockApprovalTxMeta],
      });
    };

    const setupBridgeMocks = () => {
      mockMessengerCall.mockReturnValueOnce(mockSelectedAccount);
      mockMessengerCall.mockReturnValueOnce('arbitrum');
      mockMessengerCall.mockResolvedValueOnce(mockEstimateGasFeeResult);
      mockMessengerCall.mockResolvedValueOnce({
        transactionMeta: mockEvmTxMeta,
        result: Promise.resolve('0xevmTxHash'),
      });
      mockMessengerCall.mockReturnValueOnce({
        transactions: [mockEvmTxMeta],
      });

      mockMessengerCall.mockReturnValueOnce(mockSelectedAccount);
    };

    it('should successfully submit an EVM swap transaction with approval', async () => {
      setupEventTrackingMocks(mockMessengerCall);
      setupApprovalMocks();
      setupBridgeMocks();

      await withController(
        { mockMessengerCall },
        async ({
          controller,
          rootMessenger,
          startPollingForBridgeTxStatusSpy,
        }) => {
          const result = await rootMessenger.call(
            'BridgeStatusController:submitTx',
            {
              accountAddress: (mockEvmQuoteResponse.trade as TxData).from,
              quoteResponses: [mockEvmQuoteResponse],
              isStxEnabled: false,
            },
          );
          controller.stopAllPolling();

          expect(result).toMatchSnapshot();
          expect(startPollingForBridgeTxStatusSpy).toHaveBeenCalledTimes(0);
          const { approvalTxId } = controller.state.txHistory[result.id];
          expect(approvalTxId).toBe('test-approval-tx-id');
          expect(
            mockMessengerCall.mock.calls.filter(
              ([action]) => action === 'TransactionController:addTransaction',
            ),
          ).toHaveLength(2);
          expect(mockMessengerCall).toHaveBeenCalledTimes(14);
        },
      );
    });

    it('should successfully submit an EVM swap transaction with featureId=perps', async () => {
      mockMessengerCall.mockReturnValueOnce(mockSelectedAccount);
      mockMessengerCall.mockReturnValueOnce([]); // isAtomicBatchSupported
      setupApprovalMocks();
      setupBridgeMocks();

      await withController(
        { mockMessengerCall },
        async ({
          controller,
          rootMessenger,
          startPollingForBridgeTxStatusSpy,
        }) => {
          const result = await rootMessenger.call(
            'BridgeStatusController:submitTx',
            {
              accountAddress: (mockEvmQuoteResponse.trade as TxData).from,
              quoteResponses: [
                {
                  ...mockEvmQuoteResponse,
                  featureId: FeatureId.PERPS,
                },
              ],
              isStxEnabled: false,
            },
          );
          controller.stopAllPolling();

          expect(result).toMatchSnapshot();
          expect(startPollingForBridgeTxStatusSpy).toHaveBeenCalledTimes(0);
          const { approvalTxId } = controller.state.txHistory[result.id];
          expect(approvalTxId).toBe('test-approval-tx-id');
          expect(controller.state.txHistory[result.id].featureId).toBe(
            FeatureId.PERPS,
          );
          expect(mockMessengerCall.mock.calls).toMatchSnapshot();
        },
      );
    });

    it('should handle a gasless swap transaction with approval', async () => {
      mockGenerateBatchId.mockReturnValueOnce('batchId1');
      setupEventTrackingMocks(mockMessengerCall);
      mockMessengerCall.mockReturnValueOnce(mockSelectedAccount);
      mockMessengerCall.mockReturnValueOnce('arbitrum');
      addTransactionBatchFn.mockResolvedValueOnce({
        batchId: 'batchId1',
      });
      mockMessengerCall.mockReturnValueOnce({
        transactions: [{ ...mockEvmTxMeta, batchId: 'batchId1' }],
      });

      const getAddTransactionBatchParamsSpy = vi.spyOn(
        transactionUtils,
        'getAddTransactionBatchParams',
      );

      await withController(
        { mockMessengerCall },
        async ({
          controller,
          rootMessenger,
          startPollingForBridgeTxStatusSpy,
        }) => {
          const result = await rootMessenger.call(
            'BridgeStatusController:submitTx',
            {
              accountAddress: (mockEvmQuoteResponse.trade as TxData).from,
              quoteResponses: [
                {
                  ...mockEvmQuoteResponse,
                  quote: {
                    ...mockEvmQuoteResponse.quote,
                    gasIncluded: true,
                    feeData: {
                      ...mockEvmQuoteResponse.quote.feeData,
                      txFee: {
                        amount: '100',
                        asset: getNativeAssetForChainId(42161),
                        maxFeePerGas: '123',
                        maxPriorityFeePerGas: '123',
                      },
                    },
                  },
                },
              ],
              isStxEnabled: true,
            },
          );
          controller.stopAllPolling();

          const { txParams, ...resultsToCheck } = result;
          expect(resultsToCheck).toMatchInlineSnapshot(`
            {
              "batchId": "batchId1",
              "chainId": "0xa4b1",
              "hash": "0xevmTxHash",
              "id": "test-tx-id",
              "status": "unapproved",
              "time": 1234567890,
              "type": "swap",
            }
          `);
          expect(startPollingForBridgeTxStatusSpy).toHaveBeenCalledTimes(0);
          expect(addTransactionBatchFn).toHaveBeenCalledTimes(1);
          expect(
            mockMessengerCall.mock.calls.filter(
              ([action]) => action === 'TransactionController:addTransaction',
            ),
          ).toHaveLength(0);
          expect(mockMessengerCall).toHaveBeenCalledTimes(8);
          expect(controller.state.txHistory[result.id]).toMatchSnapshot();
        },
      );

      const { messenger, tradeData, ...params } =
        getAddTransactionBatchParamsSpy.mock.calls[0][0];
      expect(params).toMatchInlineSnapshot(`
        {
          "atomic": true,
          "batchId": "batchId1",
          "disable7702": true,
          "isDelegatedAccount": false,
          "isGasFeeIncluded": false,
          "isGasFeeSponsored": false,
          "requireApproval": false,
        }
      `);
    });

    it('should handle a gasless swap transaction with fees paid in ERC20', async () => {
      mockGenerateBatchId.mockReturnValueOnce('batchId1');
      setupEventTrackingMocks(mockMessengerCall);
      mockMessengerCall.mockReturnValueOnce(mockSelectedAccount);
      mockMessengerCall.mockReturnValueOnce('arbitrum');
      addTransactionBatchFn.mockResolvedValueOnce({
        batchId: 'batchId1',
      });
      mockMessengerCall.mockReturnValueOnce({
        transactions: [{ ...mockEvmTxMeta, batchId: 'batchId1' }],
      });

      const getAddTransactionBatchParamsSpy = vi.spyOn(
        transactionUtils,
        'getAddTransactionBatchParams',
      );

      await withController(
        { mockMessengerCall },
        async ({
          controller,
          rootMessenger,
          startPollingForBridgeTxStatusSpy,
        }) => {
          const result = await rootMessenger.call(
            'BridgeStatusController:submitTx',
            {
              accountAddress: (mockEvmQuoteResponse.trade as TxData).from,
              quoteResponses: [
                {
                  ...mockEvmQuoteResponse,
                  quote: {
                    ...mockEvmQuoteResponse.quote,
                    gasIncluded: true,
                    feeData: {
                      ...mockEvmQuoteResponse.quote.feeData,
                      txFee: {
                        amount: '100',
                        asset: {
                          address: '0x0000000000000000000000000000000000000032',
                          symbol: 'WETH',
                          chainId: 10,
                          assetId: 'eip155:10/slip44:60',
                          name: 'WETH',
                          decimals: 18,
                        },
                        maxFeePerGas: '123',
                        maxPriorityFeePerGas: '123',
                      },
                    },
                  },
                },
              ],
              isStxEnabled: true,
            },
          );
          controller.stopAllPolling();

          expect(startPollingForBridgeTxStatusSpy).toHaveBeenCalledTimes(0);
          expect(addTransactionBatchFn).toHaveBeenCalledTimes(1);
          expect(
            mockMessengerCall.mock.calls.filter(
              ([action]) => action === 'TransactionController:addTransaction',
            ),
          ).toHaveLength(0);
          expect(mockMessengerCall).toHaveBeenCalledTimes(8);
          const { quote, ...history } = controller.state.txHistory[result.id];
          expect(history).toMatchSnapshot();
        },
      );

      const { messenger, tradeData, ...params } =
        getAddTransactionBatchParamsSpy.mock.calls[0][0];
      expect(params).toMatchInlineSnapshot(`
        {
          "atomic": true,
          "batchId": "batchId1",
          "disable7702": true,
          "isDelegatedAccount": false,
          "isGasFeeIncluded": false,
          "isGasFeeSponsored": false,
          "requireApproval": false,
        }
      `);
    });

    it('should successfully submit an EVM swap transaction with no approval', async () => {
      setupEventTrackingMocks(mockMessengerCall);
      setupBridgeMocks();

      await withController(
        { mockMessengerCall },
        async ({
          controller,
          rootMessenger,
          startPollingForBridgeTxStatusSpy,
        }) => {
          const erc20Token = {
            address: '0x0000000000000000000000000000000000000032',
            assetId: `eip155:10/slip44:60` as CaipAssetType,
            chainId: 10,
            symbol: 'WETH',
            decimals: 18,
            name: 'WETH',
            coinKey: 'WETH',
            logoURI:
              'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2/logo.png',
            priceUSD: '2478.63',
            icon: 'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2/logo.png',
          };
          const { approval, ...quoteWithoutApproval } = mockEvmQuoteResponse;
          const result = await rootMessenger.call(
            'BridgeStatusController:submitTx',
            {
              accountAddress: (mockEvmQuoteResponse.trade as TxData).from,
              quoteResponses: [
                {
                  ...quoteWithoutApproval,
                  quote: {
                    ...quoteWithoutApproval.quote,
                    destAsset: erc20Token,
                  },
                  gasFee: undefined as never,
                },
              ],
              isStxEnabled: false,
            },
          );

          expect(mockTraceFn.mock.calls).toMatchInlineSnapshot(`
            [
              [
                {
                  "data": {
                    "feature_id": "unified_swap_bridge",
                    "srcChainId": "eip155:42161",
                    "stxEnabled": false,
                  },
                  "name": "Swap Transaction Completed",
                  "tags": {
                    "feature": "swap",
                  },
                },
                [Function],
              ],
              [
                {
                  "data": {
                    "feature_id": "unified_swap_bridge",
                    "srcChainId": "eip155:42161",
                    "stxEnabled": false,
                  },
                  "name": "Swap Transaction Approval Completed",
                  "tags": {
                    "feature": "swap",
                  },
                },
                [Function],
              ],
            ]
          `);

          expect(result).toMatchSnapshot();
          expect(startPollingForBridgeTxStatusSpy).toHaveBeenCalledTimes(0);
          expect(controller.state.txHistory[result.id]).toMatchSnapshot();
          expect(mockMessengerCall.mock.calls).toMatchSnapshot();
        },
      );
    });

    it('should use quote txFee when gasIncluded is true and STX is off (Max native token swap)', async () => {
      setupEventTrackingMocks(mockMessengerCall);
      // Setup for single tx path - no gas estimation needed since gasIncluded=true
      mockMessengerCall.mockReturnValueOnce(mockSelectedAccount);
      mockMessengerCall.mockReturnValueOnce('arbitrum');
      // Skip GasFeeController mock since we use quote's txFee directly
      mockMessengerCall.mockResolvedValueOnce({
        transactionMeta: mockEvmTxMeta,
        result: Promise.resolve('0xevmTxHash'),
      });
      mockMessengerCall.mockReturnValueOnce({
        transactions: [mockEvmTxMeta],
      });
      mockMessengerCall.mockReturnValueOnce(mockSelectedAccount);

      await withController(
        { mockMessengerCall },
        async ({
          controller,
          rootMessenger,
          startPollingForBridgeTxStatusSpy,
        }) => {
          const { approval, ...quoteWithoutApproval } = mockEvmQuoteResponse;
          const result = await rootMessenger.call(
            'BridgeStatusController:submitTx',
            {
              accountAddress: (mockEvmQuoteResponse.trade as TxData).from,
              quoteResponses: [
                {
                  ...quoteWithoutApproval,
                  quote: {
                    ...quoteWithoutApproval.quote,
                    gasIncluded: true,
                    gasIncluded7702: false,
                    feeData: {
                      ...quoteWithoutApproval.quote.feeData,
                      txFee: {
                        amount:
                          quoteWithoutApproval.quote.feeData.metabridge.amount,
                        asset:
                          quoteWithoutApproval.quote.feeData.metabridge.asset,
                        maxFeePerGas: '1395348', // Decimal string from quote
                        maxPriorityFeePerGas: '1000001',
                      },
                    },
                  },
                },
              ],
              isStxEnabled: false, // isStxEnabledOnClient = FALSE (key for this test)
            },
          );
          controller.stopAllPolling();

          const mockCalls = mockMessengerCall.mock.calls;

          // Should use single tx path (addTransactionFn), NOT batch path
          const addTransactionCalls = mockCalls.filter(
            ([action]) => action === 'TransactionController:addTransaction',
          );
          expect(addTransactionCalls).toHaveLength(1);
          // Should NOT estimate gas (uses quote's txFee instead)
          const estimateGasFeeCalls = mockCalls.filter(
            ([action]) => action === 'TransactionController:estimateGasFee',
          );
          expect(estimateGasFeeCalls).toHaveLength(0);

          // Verify the tx params have hex-converted gas fees from quote
          const txParams = addTransactionCalls[0]?.[1];
          expect(txParams.maxFeePerGas).toBe('0x154a94'); // toHex(1395348)
          expect(txParams.maxPriorityFeePerGas).toBe('0xf4241'); // toHex(1000001)
          expect(txParams.gas).toBe('0x5208');

          expect(result).toMatchSnapshot();
          expect(startPollingForBridgeTxStatusSpy).toHaveBeenCalledTimes(0);
          expect(controller.state.txHistory[result.id]).toMatchSnapshot();
        },
      );
    });

    it('should use quote txFee when gasIncluded is true and STX is off (null gasLimit)', async () => {
      setupEventTrackingMocks(mockMessengerCall);
      // Setup for single tx path - no gas estimation needed since gasIncluded=true
      mockMessengerCall.mockReturnValueOnce(mockSelectedAccount);
      mockMessengerCall.mockReturnValueOnce('arbitrum');
      // Skip GasFeeController mock since we use quote's txFee directly
      mockMessengerCall.mockResolvedValueOnce({
        transactionMeta: mockEvmTxMeta,
        result: Promise.resolve('0xevmTxHash'),
      });
      mockMessengerCall.mockReturnValueOnce({
        transactions: [mockEvmTxMeta],
      });
      mockMessengerCall.mockReturnValueOnce(mockSelectedAccount);

      const { approval, ...quoteWithoutApproval } = mockEvmQuoteResponse;
      const mockQuote = {
        ...quoteWithoutApproval,
        quote: {
          ...quoteWithoutApproval.quote,
          slippage: 0.01,
          gasIncluded: true,
          gasIncluded7702: false,
          feeData: {
            ...quoteWithoutApproval.quote.feeData,
            txFee: {
              amount: '100',
              asset: mockEvmQuoteResponse.quote.feeData.metabridge.asset,
              maxFeePerGas: '1395348', // Decimal string from quote
              maxPriorityFeePerGas: '1000001',
            },
          },
        },
        trade: {
          ...(quoteWithoutApproval.trade as TxData),
          gasLimit: null,
        },
        sentAmount: {
          amount: undefined,
          valueInCurrency: undefined,
          usd: undefined,
        },
      };
      validateQuoteResponseV1(mockQuote);

      await withController(
        { mockMessengerCall },
        async ({
          controller,
          rootMessenger,
          startPollingForBridgeTxStatusSpy,
        }) => {
          const result = await rootMessenger.call(
            'BridgeStatusController:submitTx',
            {
              accountAddress: (mockEvmQuoteResponse.trade as TxData).from,
              quoteResponses: [mockQuote],
              isStxEnabled: false,
            },
          );
          controller.stopAllPolling();

          const mockCalls = mockMessengerCall.mock.calls;

          // Should NOT estimate gas (uses quote's txFee instead)
          expect(
            mockCalls.filter(
              ([action]) => action === 'TransactionController:estimateGasFee',
            ),
          ).toHaveLength(0);
          expect(
            mockCalls.filter(
              ([action]) =>
                action === 'TransactionController:addTransactionBatch',
            ),
          ).toHaveLength(0);

          // Should use single tx path (addTransactionFn), NOT batch path
          const addTransactionCalls = mockCalls.filter(
            ([action]) => action === 'TransactionController:addTransaction',
          );
          expect(addTransactionCalls).toHaveLength(1);
          // Verify the tx params have hex-converted gas fees from quote
          const txParams = addTransactionCalls[0]?.[1];
          expect(txParams.maxFeePerGas).toBe('0x154a94'); // toHex(1395348)
          expect(txParams.maxPriorityFeePerGas).toBe('0xf4241'); // toHex(1000001)
          expect(txParams.gas).toBeUndefined();

          expect(result).toMatchSnapshot();
          expect(startPollingForBridgeTxStatusSpy).toHaveBeenCalledTimes(0);
          expect(controller.state.txHistory[result.id]).toMatchSnapshot();
        },
      );
    });

    it('should estimate gas when gasIncluded is false and STX is off', async () => {
      setupEventTrackingMocks(mockMessengerCall);
      setupBridgeMocks();
      await withController(
        { mockMessengerCall },
        async ({
          controller,
          rootMessenger,
          startPollingForBridgeTxStatusSpy,
        }) => {
          const { approval, ...quoteWithoutApproval } = mockEvmQuoteResponse;
          const result = await rootMessenger.call(
            'BridgeStatusController:submitTx',
            {
              accountAddress: (mockEvmQuoteResponse.trade as TxData).from,
              quoteResponses: [
                {
                  ...quoteWithoutApproval,
                  quote: {
                    ...quoteWithoutApproval.quote,
                    gasIncluded: false,
                    gasIncluded7702: false,
                  },
                },
              ],
              isStxEnabled: false,
            },
          );
          controller.stopAllPolling();

          // Should estimate gas since gasIncluded is false
          const mockCalls = mockMessengerCall.mock.calls;
          expect(
            mockCalls.filter(
              ([action]) => action === 'TransactionController:estimateGasFee',
            ),
          ).toHaveLength(1);
          expect(
            mockCalls.filter(
              ([action]) => action === 'TransactionController:addTransaction',
            ),
          ).toHaveLength(1);
          expect(
            mockCalls.filter(
              ([action]) =>
                action === 'TransactionController:addTransactionBatch',
            ),
          ).toHaveLength(0);
          expect(startPollingForBridgeTxStatusSpy).toHaveBeenCalledTimes(0);
          expect(result).toMatchSnapshot();
        },
      );
    });

    it('should use batch path when account is delegated', async () => {
      mockGenerateBatchId.mockReturnValueOnce('batchId1');
      setupEventTrackingMocks(mockMessengerCall);
      mockMessengerCall.mockReturnValueOnce(mockSelectedAccount);
      mockMessengerCall.mockReturnValueOnce('arbitrum');
      addTransactionBatchFn.mockResolvedValueOnce({
        batchId: 'batchId1',
      });
      mockMessengerCall.mockReturnValueOnce({
        transactions: [{ ...mockEvmTxMeta, batchId: 'batchId1' }],
      });

      const checkIsDelegatedAccountSpy = vi
        .spyOn(transactionUtils, 'checkIsDelegatedAccount')
        .mockResolvedValueOnce(true);

      const getAddTransactionBatchParamsSpy = vi.spyOn(
        transactionUtils,
        'getAddTransactionBatchParams',
      );

      await withController(
        { mockMessengerCall },
        async ({
          controller,
          rootMessenger,
          startPollingForBridgeTxStatusSpy,
        }) => {
          const { approval, ...quoteWithoutApproval } = mockEvmQuoteResponse;
          const result = await rootMessenger.call(
            'BridgeStatusController:submitTx',
            {
              accountAddress: (mockEvmQuoteResponse.trade as TxData).from,
              quoteResponses: [
                {
                  ...quoteWithoutApproval,
                  quote: {
                    ...quoteWithoutApproval.quote,
                    gasIncluded: false,
                    gasIncluded7702: false,
                  },
                },
              ],
              isStxEnabled: false,
            },
          );
          controller.stopAllPolling();

          // Should use batch path because gasIncluded7702 = true
          expect(addTransactionBatchFn).toHaveBeenCalledTimes(1);
          const mockCalls = mockMessengerCall.mock.calls;
          expect(
            mockCalls.filter(
              ([action]) => action === 'TransactionController:addTransaction',
            ),
          ).toHaveLength(0);
          expect(startPollingForBridgeTxStatusSpy).toHaveBeenCalledTimes(0);
          expect(result).toMatchSnapshot();
        },
      );

      expect(checkIsDelegatedAccountSpy).toHaveBeenCalledTimes(1);

      const { messenger, tradeData, ...params } =
        getAddTransactionBatchParamsSpy.mock.calls[0][0];
      expect(params).toMatchInlineSnapshot(`
        {
          "atomic": true,
          "batchId": "batchId1",
          "disable7702": false,
          "isDelegatedAccount": true,
          "isGasFeeIncluded": false,
          "isGasFeeSponsored": false,
          "requireApproval": false,
        }
      `);
    });

    it('should use batch path when gasIncluded7702 is true regardless of STX setting', async () => {
      mockGenerateBatchId.mockReturnValueOnce('batchId1');
      setupEventTrackingMocks(mockMessengerCall);
      mockMessengerCall.mockReturnValueOnce(mockSelectedAccount);
      mockMessengerCall.mockReturnValueOnce('arbitrum');
      addTransactionBatchFn.mockResolvedValueOnce({
        batchId: 'batchId1',
      });
      mockMessengerCall.mockReturnValueOnce({
        transactions: [{ ...mockEvmTxMeta, batchId: 'batchId1' }],
      });

      await withController(
        { mockMessengerCall },
        async ({
          controller,
          rootMessenger,
          startPollingForBridgeTxStatusSpy,
        }) => {
          const { approval, ...quoteWithoutApproval } = mockEvmQuoteResponse;
          const result = await rootMessenger.call(
            'BridgeStatusController:submitTx',
            {
              accountAddress: (mockEvmQuoteResponse.trade as TxData).from,
              quoteResponses: [
                {
                  ...quoteWithoutApproval,
                  quote: {
                    ...quoteWithoutApproval.quote,
                    gasIncluded: true,
                    gasIncluded7702: true, // 7702 takes precedence → batch path
                    feeData: {
                      ...quoteWithoutApproval.quote.feeData,
                      txFee: {
                        amount:
                          quoteWithoutApproval.quote.feeData.metabridge.amount,
                        asset:
                          quoteWithoutApproval.quote.feeData.metabridge.asset,
                        maxFeePerGas: '1395348',
                        maxPriorityFeePerGas: '1000001',
                      },
                    },
                  },
                },
              ],
              isStxEnabled: false, // STX off, but gasIncluded7702 = true forces batch path
            },
          );
          controller.stopAllPolling();

          // Should use batch path because gasIncluded7702 = true
          expect(addTransactionBatchFn).toHaveBeenCalledTimes(1);
          const mockCalls = mockMessengerCall.mock.calls;
          expect(
            mockCalls.filter(
              ([action]) => action === 'TransactionController:addTransaction',
            ),
          ).toHaveLength(0);
          expect(startPollingForBridgeTxStatusSpy).toHaveBeenCalledTimes(0);
          expect(result).toMatchSnapshot();
        },
      );
    });

    it('should use batch path when gasIncluded7702 is true regardless of STX setting (with approval)', async () => {
      mockGenerateBatchId.mockReturnValueOnce('batchId1');
      setupEventTrackingMocks(mockMessengerCall);
      mockMessengerCall.mockReturnValueOnce(mockSelectedAccount);
      mockMessengerCall.mockReturnValueOnce('arbitrum');
      addTransactionBatchFn.mockResolvedValueOnce({
        batchId: 'batchId1',
      });
      mockMessengerCall.mockReturnValueOnce({
        transactions: [
          { ...mockApprovalTxMeta, batchId: 'batchId1' },
          { ...mockEvmTxMeta, batchId: 'batchId1' },
        ],
      });
      mockMessengerCall.mockReturnValueOnce({
        transactions: [
          { ...mockApprovalTxMeta, batchId: 'batchId1' },
          { ...mockEvmTxMeta, batchId: 'batchId1' },
        ],
      });

      const getAddTransactionBatchParamsSpy = vi.spyOn(
        transactionUtils,
        'getAddTransactionBatchParams',
      );

      await withController(
        { mockMessengerCall },
        async ({ controller, rootMessenger }) => {
          const result = await rootMessenger.call(
            'BridgeStatusController:submitTx',
            {
              accountAddress: (mockEvmQuoteResponse.trade as TxData).from,
              quoteResponses: [
                {
                  ...mockEvmQuoteResponse,
                  quote: {
                    ...mockEvmQuoteResponse.quote,
                    gasIncluded: true,
                    gasIncluded7702: true, // 7702 takes precedence → batch path
                    feeData: {
                      ...mockEvmQuoteResponse.quote.feeData,
                      txFee: {
                        amount:
                          mockEvmQuoteResponse.quote.feeData.metabridge.amount,
                        asset:
                          mockEvmQuoteResponse.quote.feeData.metabridge.asset,
                        maxFeePerGas: '1395348',
                        maxPriorityFeePerGas: '1000001',
                      },
                    },
                  },
                },
              ],
              isStxEnabled: false, // STX off, but gasIncluded7702 = true forces batch path
            },
          );
          controller.stopAllPolling();

          expect(result).toMatchSnapshot();
        },
      );

      const { messenger, tradeData, ...params } =
        getAddTransactionBatchParamsSpy.mock.calls[0][0];
      expect(params).toMatchInlineSnapshot(`
        {
          "atomic": true,
          "batchId": "batchId1",
          "disable7702": false,
          "isDelegatedAccount": false,
          "isGasFeeIncluded": true,
          "isGasFeeSponsored": false,
          "requireApproval": false,
        }
      `);
    });

    it('should handle smart transactions', async () => {
      mockGenerateBatchId.mockReturnValueOnce('batchId1');
      setupEventTrackingMocks(mockMessengerCall);
      mockMessengerCall.mockReturnValueOnce(mockSelectedAccount);
      mockMessengerCall.mockReturnValueOnce('arbitrum');
      mockMessengerCall.mockResolvedValueOnce(mockEstimateGasFeeResult);
      mockMessengerCall.mockResolvedValueOnce(mockEstimateGasFeeResult);
      addTransactionBatchFn.mockResolvedValueOnce({
        batchId: 'batchId1',
      });
      mockMessengerCall.mockReturnValueOnce({
        transactions: [{ ...mockEvmTxMeta, batchId: 'batchId1' }],
      });
      mockMessengerCall.mockReturnValueOnce({
        transactions: [{ ...mockEvmTxMeta, batchId: 'batchId1' }],
      });
      mockMessengerCall.mockReturnValueOnce({
        transactions: [{ ...mockEvmTxMeta, batchId: 'batchId1' }],
      });

      const getAddTransactionBatchParamsSpy = vi.spyOn(
        transactionUtils,
        'getAddTransactionBatchParams',
      );

      await withController(
        { mockMessengerCall },
        async ({
          controller,
          rootMessenger,
          startPollingForBridgeTxStatusSpy,
        }) => {
          const result = await rootMessenger.call(
            'BridgeStatusController:submitTx',
            {
              accountAddress: (mockEvmQuoteResponse.trade as TxData).from,
              quoteResponses: [mockEvmQuoteResponse],
              isStxEnabled: true,
            },
          );
          controller.stopAllPolling();

          expect(result).toMatchSnapshot();
          expect(startPollingForBridgeTxStatusSpy).toHaveBeenCalledTimes(0);
          expect(controller.state.txHistory[result.id]).toMatchSnapshot();
          expect(addTransactionBatchFn.mock.calls).toMatchSnapshot();
          expect(mockMessengerCall.mock.calls).toMatchSnapshot();
        },
      );

      const { messenger, tradeData, ...params } =
        getAddTransactionBatchParamsSpy.mock.calls[0][0];
      expect(params).toMatchInlineSnapshot(`
        {
          "atomic": true,
          "batchId": "batchId1",
          "disable7702": true,
          "isDelegatedAccount": false,
          "isGasFeeIncluded": false,
          "isGasFeeSponsored": false,
          "requireApproval": false,
        }
      `);
    });

    it('should silence updateTransaction error if tx has been added to state', async () => {
      mockGenerateBatchId.mockReturnValueOnce('batchId1');
      setupEventTrackingMocks(mockMessengerCall);
      mockMessengerCall.mockReturnValueOnce(mockSelectedAccount);
      mockMessengerCall.mockReturnValueOnce('arbitrum');
      mockMessengerCall.mockResolvedValueOnce(mockEstimateGasFeeResult);
      mockMessengerCall.mockResolvedValueOnce(mockEstimateGasFeeResult);
      addTransactionBatchFn.mockResolvedValueOnce({
        batchId: 'batchId1',
      });
      mockMessengerCall.mockReturnValueOnce({
        transactions: [
          { ...mockEvmTxMeta, batchId: 'batchId1', type: 'batch' },
        ],
      });
      mockMessengerCall.mockImplementationOnce(() => {
        throw new Error('Update transaction failed');
      });
      mockMessengerCall.mockReturnValueOnce({
        transactions: [{ ...mockEvmTxMeta, batchId: 'batchId1' }],
      });

      const getAddTransactionBatchParamsSpy = vi.spyOn(
        transactionUtils,
        'getAddTransactionBatchParams',
      );

      await withController(
        { mockMessengerCall },
        async ({
          controller,
          rootMessenger,
          startPollingForBridgeTxStatusSpy,
        }) => {
          const result = await rootMessenger.call(
            'BridgeStatusController:submitTx',
            {
              accountAddress: (mockEvmQuoteResponse.trade as TxData).from,
              quoteResponses: [mockEvmQuoteResponse],
              isStxEnabled: true,
            },
          );
          controller.stopAllPolling();

          expect(result).toMatchSnapshot();
          expect(startPollingForBridgeTxStatusSpy).toHaveBeenCalledTimes(0);
          const { quote, pricingData, ...txHistoryItem } =
            controller.state.txHistory[result.id];
          expect(quote).toBeDefined();
          expect(txHistoryItem).toMatchSnapshot();
          expect(addTransactionBatchFn.mock.calls).toMatchSnapshot();
          expect(
            mockMessengerCall.mock.calls.filter(
              ([action]) =>
                action === 'BridgeController:trackUnifiedSwapBridgeEvent',
            ),
          ).toMatchSnapshot();
        },
      );

      const { messenger, tradeData, ...params } =
        getAddTransactionBatchParamsSpy.mock.calls[0][0];
      expect(params).toMatchInlineSnapshot(`
        {
          "atomic": true,
          "batchId": "batchId1",
          "disable7702": true,
          "isDelegatedAccount": false,
          "isGasFeeIncluded": false,
          "isGasFeeSponsored": false,
          "requireApproval": false,
        }
      `);
    });

    it('should rethrow addTransactionBatchFn error if tx has not been added to state', async () => {
      mockGenerateBatchId.mockReturnValueOnce('batchId1');
      setupEventTrackingMocks(mockMessengerCall);
      mockMessengerCall.mockReturnValueOnce(mockSelectedAccount);
      mockMessengerCall.mockReturnValueOnce('arbitrum');
      mockMessengerCall.mockResolvedValueOnce(mockEstimateGasFeeResult);
      mockMessengerCall.mockResolvedValueOnce(mockEstimateGasFeeResult);
      addTransactionBatchFn.mockRejectedValueOnce(
        'Error adding transaction batch',
      );
      mockMessengerCall.mockReturnValueOnce({
        transactions: [],
      });
      mockMessengerCall.mockReturnValueOnce({
        transactions: [],
      });
      mockMessengerCall.mockReturnValueOnce({
        transactions: [],
      });

      const getAddTransactionBatchParamsSpy = vi.spyOn(
        transactionUtils,
        'getAddTransactionBatchParams',
      );

      await withController(
        { mockMessengerCall },
        async ({
          controller,
          rootMessenger,
          startPollingForBridgeTxStatusSpy,
        }) => {
          await expect(
            rootMessenger.call('BridgeStatusController:submitTx', {
              accountAddress: (mockEvmQuoteResponse.trade as TxData).from,
              quoteResponses: [mockEvmQuoteResponse],
              isStxEnabled: true,
            }),
          ).rejects.toBe('Error adding transaction batch');
          controller.stopAllPolling();

          expect(startPollingForBridgeTxStatusSpy).toHaveBeenCalledTimes(0);
          const { quote, ...txHistoryItem } =
            controller.state.txHistory['batchId1'];
          expect(txHistoryItem).toMatchSnapshot();
          expect(addTransactionBatchFn.mock.calls).toMatchSnapshot();
          expect(mockMessengerCall.mock.calls).toMatchSnapshot();
        },
      );

      const { messenger, tradeData, ...params } =
        getAddTransactionBatchParamsSpy.mock.calls[0][0];
      expect(params).toMatchInlineSnapshot(`
        {
          "atomic": true,
          "batchId": "batchId1",
          "disable7702": true,
          "isDelegatedAccount": false,
          "isGasFeeIncluded": false,
          "isGasFeeSponsored": false,
          "requireApproval": false,
        }
      `);
    });

    it('should throw error if account is not found', async () => {
      setupEventTrackingMocks(mockMessengerCall);
      mockMessengerCall.mockReturnValueOnce(undefined);
      mockMessengerCall.mockReturnValueOnce(undefined);
      mockMessengerCall.mockReturnValueOnce({ transactions: [] });
      mockMessengerCall.mockImplementationOnce(vi.fn());

      await withController(
        { mockMessengerCall },
        async ({
          controller,
          rootMessenger,
          startPollingForBridgeTxStatusSpy,
        }) => {
          await expect(
            rootMessenger.call('BridgeStatusController:submitTx', {
              accountAddress: (mockEvmQuoteResponse.trade as TxData).from,
              quoteResponses: [mockEvmQuoteResponse],
              isStxEnabled: true,
            }),
          ).rejects.toThrow(
            'Failed to submit cross-chain swap batch transaction: unknown account in trade data',
          );
          controller.stopAllPolling();

          expect(startPollingForBridgeTxStatusSpy).not.toHaveBeenCalled();
          const mockCalls = mockMessengerCall.mock.calls;
          expect(
            mockCalls.filter(
              ([action]) => action === 'TransactionController:estimateGasFee',
            ),
          ).toHaveLength(0);
          expect(
            mockCalls.filter(
              ([action]) => action === 'TransactionController:addTransaction',
            ),
          ).toHaveLength(0);
          expect(
            mockCalls.filter(
              ([action]) =>
                action === 'TransactionController:addTransactionBatch',
            ),
          ).toHaveLength(0);

          expect(mockMessengerCall).toHaveBeenCalledTimes(8);
          expect(
            mockCalls.filter(
              ([action]) =>
                action === 'BridgeController:trackUnifiedSwapBridgeEvent',
            ),
          ).toMatchInlineSnapshot(`
            [
              [
                "BridgeController:trackUnifiedSwapBridgeEvent",
                "Unified SwapBridge Submitted",
                {
                  "account_hardware_type": null,
                  "action_type": "swapbridge-v1",
                  "chain_id_destination": "eip155:42161",
                  "chain_id_source": "eip155:42161",
                  "custom_slippage": false,
                  "destination_hash_present": false,
                  "feature_id": "unified_swap_bridge",
                  "gas_included": false,
                  "gas_included_7702": false,
                  "is_hardware_wallet": false,
                  "location": "Unknown",
                  "price_impact": 0,
                  "provider": "lifi_across",
                  "quoted_time_minutes": 0,
                  "slippage_limit": 0,
                  "source_hash_present": false,
                  "stx_enabled": true,
                  "swap_type": "single_chain",
                  "token_address_destination": "eip155:10/slip44:60",
                  "token_address_source": "eip155:42161/slip44:60",
                  "token_security_type_destination": null,
                  "token_symbol_destination": "ETH",
                  "token_symbol_source": "ETH",
                  "usd_amount_source": 1.01,
                  "usd_quoted_gas": 2.5778,
                  "usd_quoted_return": 0,
                },
              ],
              [
                "BridgeController:trackUnifiedSwapBridgeEvent",
                "Unified SwapBridge Failed",
                {
                  "account_hardware_type": null,
                  "action_type": "swapbridge-v1",
                  "actual_time_minutes": 0.000016666666666666667,
                  "allowance_reset_transaction": undefined,
                  "approval_transaction": "PENDING",
                  "batch_id": "0x1234BatchId",
                  "chain_id_destination": "eip155:42161",
                  "chain_id_source": "eip155:42161",
                  "custom_slippage": false,
                  "destination_hash_present": false,
                  "destination_transaction": "FAILED",
                  "error_code": "unknown",
                  "error_message": "Failed to submit cross-chain swap batch transaction: unknown account in trade data",
                  "failure_phase": "broadcast",
                  "feature_id": "unified_swap_bridge",
                  "gas_included": false,
                  "gas_included_7702": false,
                  "is_hardware_wallet": false,
                  "location": "Unknown",
                  "price_impact": 0,
                  "provider": "lifi_across",
                  "quote_vs_execution_ratio": 0,
                  "quoted_time_minutes": 0,
                  "quoted_vs_used_gas_ratio": 0,
                  "security_warnings": [],
                  "slippage_limit": 0,
                  "source_hash_present": false,
                  "source_transaction": "PENDING",
                  "stx_enabled": true,
                  "swap_type": "single_chain",
                  "token_address_destination": "eip155:10/slip44:60",
                  "token_address_source": "eip155:42161/slip44:60",
                  "token_security_type_destination": null,
                  "token_symbol_destination": "ETH",
                  "token_symbol_source": "ETH",
                  "usd_actual_gas": 0,
                  "usd_actual_return": 0,
                  "usd_amount_source": 1.01,
                  "usd_quoted_gas": 2.5778,
                  "usd_quoted_return": 0.134214,
                },
              ],
            ]
          `);
        },
      );
    });

    it('should throw error if batched tx is not found', async () => {
      mockGenerateBatchId.mockReturnValueOnce('batchId1');
      setupEventTrackingMocks(mockMessengerCall);
      mockMessengerCall.mockReturnValueOnce(mockSelectedAccount);
      mockMessengerCall.mockReturnValueOnce('arbitrum');
      mockMessengerCall.mockResolvedValueOnce(mockEstimateGasFeeResult);
      mockMessengerCall.mockResolvedValueOnce(mockEstimateGasFeeResult);
      addTransactionBatchFn.mockResolvedValueOnce({
        batchId: 'batchId1',
      });
      mockMessengerCall.mockReturnValueOnce({
        transactions: [{ ...mockEvmTxMeta, batchId: 'batchIdUnknown' }],
      });
      mockMessengerCall.mockReturnValueOnce(mockSelectedAccount);
      mockMessengerCall.mockReturnValueOnce({
        transactions: [{ ...mockEvmTxMeta, batchId: 'batchIdUnknown' }],
      });

      await withController(
        { mockMessengerCall },
        async ({
          controller,
          rootMessenger,
          startPollingForBridgeTxStatusSpy,
        }) => {
          await expect(
            rootMessenger.call('BridgeStatusController:submitTx', {
              accountAddress: (mockEvmQuoteResponse.trade as TxData).from,
              quoteResponses: [mockEvmQuoteResponse],
              isStxEnabled: true,
            }),
          ).rejects.toThrow(
            'Failed to update cross-chain swap transaction batch: tradeMeta not found',
          );
          controller.stopAllPolling();

          expect(startPollingForBridgeTxStatusSpy).toHaveBeenCalledTimes(0);
          const mockCalls = mockMessengerCall.mock.calls;
          expect(
            mockCalls.filter(
              ([action]) => action === 'TransactionController:estimateGasFee',
            ),
          ).toHaveLength(2);
          expect(
            mockCalls.filter(
              ([action]) => action === 'TransactionController:addTransaction',
            ),
          ).toHaveLength(0);
          expect(addTransactionBatchFn).toHaveBeenCalledTimes(1);
          expect(mockCalls.map(([action]) => action)).toMatchInlineSnapshot(`
            [
              "BridgeController:stopPollingForQuotes",
              "AccountsController:getAccountByAddress",
              "BridgeController:trackUnifiedSwapBridgeEvent",
              "TransactionController:isAtomicBatchSupported",
              "AccountsController:getAccountByAddress",
              "NetworkController:findNetworkClientIdByChainId",
              "TransactionController:estimateGasFee",
              "TransactionController:estimateGasFee",
              "TransactionController:getState",
              "AccountsController:getAccountByAddress",
              "TransactionController:getState",
              "BridgeController:trackUnifiedSwapBridgeEvent",
            ]
          `);
          expect(mockMessengerCall).toHaveBeenCalledTimes(12);
          expect(
            mockCalls.filter(
              ([action]) =>
                action === 'BridgeController:trackUnifiedSwapBridgeEvent',
            ),
          ).toMatchInlineSnapshot(`
            [
              [
                "BridgeController:trackUnifiedSwapBridgeEvent",
                "Unified SwapBridge Submitted",
                {
                  "account_hardware_type": null,
                  "action_type": "swapbridge-v1",
                  "chain_id_destination": "eip155:42161",
                  "chain_id_source": "eip155:42161",
                  "custom_slippage": false,
                  "destination_hash_present": false,
                  "feature_id": "unified_swap_bridge",
                  "gas_included": false,
                  "gas_included_7702": false,
                  "is_hardware_wallet": false,
                  "location": "Unknown",
                  "price_impact": 0,
                  "provider": "lifi_across",
                  "quoted_time_minutes": 0,
                  "slippage_limit": 0,
                  "source_hash_present": false,
                  "stx_enabled": true,
                  "swap_type": "single_chain",
                  "token_address_destination": "eip155:10/slip44:60",
                  "token_address_source": "eip155:42161/slip44:60",
                  "token_security_type_destination": null,
                  "token_symbol_destination": "ETH",
                  "token_symbol_source": "ETH",
                  "usd_amount_source": 1.01,
                  "usd_quoted_gas": 2.5778,
                  "usd_quoted_return": 0,
                },
              ],
              [
                "BridgeController:trackUnifiedSwapBridgeEvent",
                "Unified SwapBridge Failed",
                {
                  "account_hardware_type": null,
                  "action_type": "swapbridge-v1",
                  "actual_time_minutes": 0.000016666666666666667,
                  "allowance_reset_transaction": undefined,
                  "approval_transaction": "PENDING",
                  "batch_id": "batchId1",
                  "chain_id_destination": "eip155:42161",
                  "chain_id_source": "eip155:42161",
                  "custom_slippage": false,
                  "destination_hash_present": false,
                  "destination_transaction": "FAILED",
                  "error_code": "unknown",
                  "error_message": "Failed to update cross-chain swap transaction batch: tradeMeta not found",
                  "failure_phase": "broadcast",
                  "feature_id": "unified_swap_bridge",
                  "gas_included": false,
                  "gas_included_7702": false,
                  "is_hardware_wallet": false,
                  "location": "Unknown",
                  "price_impact": 0,
                  "provider": "lifi_across",
                  "quote_vs_execution_ratio": 0,
                  "quoted_time_minutes": 0,
                  "quoted_vs_used_gas_ratio": 0,
                  "security_warnings": [],
                  "slippage_limit": 0,
                  "source_hash_present": false,
                  "source_transaction": "PENDING",
                  "stx_enabled": true,
                  "swap_type": "single_chain",
                  "token_address_destination": "eip155:10/slip44:60",
                  "token_address_source": "eip155:42161/slip44:60",
                  "token_security_type_destination": null,
                  "token_symbol_destination": "ETH",
                  "token_symbol_source": "ETH",
                  "usd_actual_gas": 0,
                  "usd_actual_return": 0,
                  "usd_amount_source": 1.01,
                  "usd_quoted_gas": 2.5778,
                  "usd_quoted_return": 0.134214,
                },
              ],
            ]
          `);
        },
      );
    });

    it('should gracefully handle isAtomicBatchSupported failure', async () => {
      // Manually set up mocks without setupEventTrackingMocks
      // to control the isAtomicBatchSupported mock
      mockMessengerCall.mockReturnValueOnce(mockSelectedAccount); // getAccountByAddress
      mockMessengerCall.mockImplementationOnce(vi.fn()); // track event
      mockMessengerCall.mockRejectedValueOnce(
        new Error('isAtomicBatchSupported failed'),
      ); // isAtomicBatchSupported throws
      setupApprovalMocks();
      setupBridgeMocks();

      await withController(
        { mockMessengerCall },
        async ({ controller, rootMessenger }) => {
          const result = await rootMessenger.call(
            'BridgeStatusController:submitTx',
            {
              accountAddress: (mockEvmQuoteResponse.trade as TxData).from,
              quoteResponses: [mockEvmQuoteResponse],
              isStxEnabled: false, // STX disabled - uses non-batch path
            },
          );
          controller.stopAllPolling();

          // Should fall back to non-batch path when isAtomicBatchSupported throws
          const mockCalls = mockMessengerCall.mock.calls;
          expect(
            mockCalls.filter(
              ([action]) => action === 'TransactionController:estimateGasFee',
            ),
          ).toHaveLength(2);
          expect(
            mockCalls.filter(
              ([action]) => action === 'TransactionController:addTransaction',
            ),
          ).toHaveLength(2);
          expect(mockMessengerCall).toHaveBeenCalledTimes(14);
          expect(addTransactionBatchFn).not.toHaveBeenCalled();
          expect(mockCalls).toMatchSnapshot();
          expect(result).toMatchInlineSnapshot(`
            {
              "chainId": "0xa4b1",
              "hash": "0xevmTxHash",
              "id": "test-tx-id",
              "status": "unapproved",
              "time": 1234567890,
              "txParams": {
                "chainId": "0xa4b1",
                "data": "0xdata",
                "from": "0xaccount1",
                "gasLimit": "0x5208",
                "to": "0xbridgeContract",
                "value": "0x0",
              },
              "type": "swap",
            }
          `);
        },
      );
    });
  });

  describe('resetAttempts', () => {
    const defaultState = {
      txHistory: {
        ...MockTxHistory.getPending({
          txMetaId: 'bridgeTxMetaId1',
          srcTxHash: '0xsrcTxHash1',
        }),
        ...MockTxHistory.getPendingSwap({
          txMetaId: 'swapTxMetaId1',
          srcTxHash: '0xswapTxHash1',
        }),
      },
    };

    describe('success cases', () => {
      it('should reset attempts by txMetaId for bridge transaction', async () => {
        await withController(
          {
            options: {
              state: {
                txHistory: {
                  bridgeTxMetaId1: {
                    ...MockTxHistory.getPending({ txMetaId: 'bridgeTxMetaId1' })
                      .bridgeTxMetaId1,
                    attempts: { counter: 5, lastAttemptTime: Date.now() },
                  },
                },
              },
            },
          },
          async ({ controller, rootMessenger }) => {
            registerDefaultActionHandlers(rootMessenger);
            expect(
              controller.state.txHistory.bridgeTxMetaId1.attempts?.counter,
            ).toBe(5);

            rootMessenger.call(
              'BridgeStatusController:restartPollingForFailedAttempts',
              { txMetaId: 'bridgeTxMetaId1' },
            );

            expect(
              controller.state.txHistory.bridgeTxMetaId1.attempts,
            ).toBeUndefined();
          },
        );
      });

      it('should reset attempts by txHash for bridge transaction', async () => {
        await withController(
          {
            options: {
              state: {
                txHistory: {
                  bridgeTxMetaId1: {
                    ...MockTxHistory.getPending({ txMetaId: 'bridgeTxMetaId1' })
                      .bridgeTxMetaId1,
                    attempts: { counter: 3, lastAttemptTime: Date.now() },
                  },
                },
              },
            },
          },
          async ({ controller, rootMessenger }) => {
            registerDefaultActionHandlers(rootMessenger);
            expect(
              controller.state.txHistory.bridgeTxMetaId1.attempts?.counter,
            ).toBe(3);

            rootMessenger.call(
              'BridgeStatusController:restartPollingForFailedAttempts',
              { txHash: '0xsrcTxHash1' },
            );

            expect(
              controller.state.txHistory.bridgeTxMetaId1.attempts,
            ).toBeUndefined();
          },
        );
      });

      it('should prioritize txMetaId when both txMetaId and txHash are provided', async () => {
        await withController(
          {
            options: {
              state: {
                txHistory: {
                  bridgeTxMetaId1: {
                    ...MockTxHistory.getPending({ txMetaId: 'bridgeTxMetaId1' })
                      .bridgeTxMetaId1,
                    attempts: { counter: 3, lastAttemptTime: Date.now() },
                  },
                  swapTxMetaId1: {
                    ...MockTxHistory.getPendingSwap({
                      txMetaId: 'swapTxMetaId1',
                    }).swapTxMetaId1,
                    attempts: { counter: 5, lastAttemptTime: Date.now() },
                  },
                },
              },
            },
          },
          async ({ controller, rootMessenger }) => {
            registerDefaultActionHandlers(rootMessenger);
            // Execute with both identifiers - should use txMetaId (bridgeTxMetaId1)
            rootMessenger.call(
              'BridgeStatusController:restartPollingForFailedAttempts',
              { txMetaId: 'bridgeTxMetaId1', txHash: '0xswapTxHash1' },
            );

            // Assert - only bridgeTxMetaId1 should have attempts reset
            expect(
              controller.state.txHistory.bridgeTxMetaId1.attempts,
            ).toBeUndefined();
            expect(
              controller.state.txHistory.swapTxMetaId1.attempts?.counter,
            ).toBe(5);
          },
        );
      });

      it('should restart polling for bridge transaction when attempts are reset', async () => {
        vi.useFakeTimers();
        const fetchBridgeTxStatusSpy = vi.spyOn(
          bridgeStatusUtils,
          'fetchBridgeTxStatus',
        );
        fetchBridgeTxStatusSpy
          .mockImplementationOnce(async () => ({
            status: MockStatusResponse.getPending(),
            validationFailures: [],
          }))
          .mockImplementationOnce(async () => ({
            status: MockStatusResponse.getPending(),
            validationFailures: [],
          }));

        await withController(
          {
            options: {
              state: {
                txHistory: {
                  bridgeTxMetaId1: {
                    ...MockTxHistory.getPending({ txMetaId: 'bridgeTxMetaId1' })
                      .bridgeTxMetaId1,
                    attempts: {
                      counter: MAX_ATTEMPTS + 1,
                      lastAttemptTime: Date.now() - 60000,
                    },
                  },
                },
              },
            },
          },
          async ({ controller, rootMessenger }) => {
            registerDefaultActionHandlers(rootMessenger);

            expect(
              controller.state.txHistory.bridgeTxMetaId1.attempts?.counter,
            ).toBe(MAX_ATTEMPTS + 1);

            rootMessenger.call(
              'BridgeStatusController:restartPollingForFailedAttempts',
              { txMetaId: 'bridgeTxMetaId1' },
            );

            expect(
              controller.state.txHistory.bridgeTxMetaId1.attempts,
            ).toBeUndefined();
            expect(fetchBridgeTxStatusSpy).toHaveBeenCalledTimes(0);

            // Advance in steps to allow recursive setTimeout to be set up properly with Jest 28
            vi.advanceTimersByTime(0);
            await flushPromises();
            vi.advanceTimersByTime(10000);
            await flushPromises();

            expect(fetchBridgeTxStatusSpy).toHaveBeenCalledTimes(2);
            expect(
              controller.state.txHistory.bridgeTxMetaId1.attempts?.counter,
            ).toBeUndefined();
          },
        );
      });
    });

    describe('error cases', () => {
      it('should throw error when no identifier is provided', async () => {
        await withController(
          { options: { state: defaultState } },
          async ({ rootMessenger }) => {
            expect(() => {
              rootMessenger.call(
                'BridgeStatusController:restartPollingForFailedAttempts',
                {},
              );
            }).toThrow('Either txMetaId or txHash must be provided');
          },
        );
      });

      it('should throw error when txMetaId is not found', async () => {
        await withController(
          { options: { state: defaultState } },
          async ({ rootMessenger }) => {
            expect(() => {
              rootMessenger.call(
                'BridgeStatusController:restartPollingForFailedAttempts',
                { txMetaId: 'nonexistentTxMetaId' },
              );
            }).toThrow(
              'No bridge transaction history found for txMetaId: nonexistentTxMetaId',
            );
          },
        );
      });

      it('should throw error when txHash is not found', async () => {
        await withController(
          { options: { state: defaultState } },
          async ({ rootMessenger }) => {
            expect(() => {
              rootMessenger.call(
                'BridgeStatusController:restartPollingForFailedAttempts',
                { txHash: '0xnonexistentTxHash' },
              );
            }).toThrow(
              'No bridge transaction history found for txHash: 0xnonexistentTxHash',
            );
          },
        );
      });

      it('should throw error when txMetaId is empty string', async () => {
        await withController(
          { options: { state: defaultState } },
          async ({ rootMessenger }) => {
            expect(() => {
              rootMessenger.call(
                'BridgeStatusController:restartPollingForFailedAttempts',
                { txMetaId: '' },
              );
            }).toThrow('Either txMetaId or txHash must be provided');
          },
        );
      });

      it('should throw error when txHash is empty string', async () => {
        await withController(
          { options: { state: defaultState } },
          async ({ rootMessenger }) => {
            expect(() => {
              rootMessenger.call(
                'BridgeStatusController:restartPollingForFailedAttempts',
                { txHash: '' },
              );
            }).toThrow('Either txMetaId or txHash must be provided');
          },
        );
      });
    });

    describe('edge cases', () => {
      it('should handle transaction with no srcChain.txHash when searching by txHash', async () => {
        await withController(
          {
            options: {
              state: {
                txHistory: {
                  noHashTx: {
                    ...MockTxHistory.getPending({ txMetaId: 'noHashTx' })
                      .noHashTx,
                    status: {
                      ...MockTxHistory.getPending({ txMetaId: 'noHashTx' })
                        .noHashTx.status,
                      srcChain: {
                        ...MockTxHistory.getPending({ txMetaId: 'noHashTx' })
                          .noHashTx.status.srcChain,
                        txHash: undefined,
                      },
                    },
                  },
                },
              },
            },
          },
          async ({ rootMessenger }) => {
            expect(() => {
              rootMessenger.call(
                'BridgeStatusController:restartPollingForFailedAttempts',
                { txHash: '0xsomeHash' },
              );
            }).toThrow(
              'No bridge transaction history found for txHash: 0xsomeHash',
            );
          },
        );
      });

      it('should handle transaction that exists but has no attempts to reset', async () => {
        await withController(
          { options: { state: defaultState } },
          async ({ controller, rootMessenger }) => {
            expect(
              controller.state.txHistory.bridgeTxMetaId1.attempts,
            ).toBeUndefined();

            expect(() => {
              rootMessenger.call(
                'BridgeStatusController:restartPollingForFailedAttempts',
                { txMetaId: 'bridgeTxMetaId1' },
              );
            }).not.toThrow();

            expect(
              controller.state.txHistory.bridgeTxMetaId1.attempts,
            ).toBeUndefined();
          },
        );
      });
    });
  });

  describe('subscription handlers', () => {
    let mockMessenger: RootMessenger;
    let mockBridgeStatusMessenger: Messenger<
      'BridgeStatusController',
      MessengerActions<BridgeStatusControllerMessenger>,
      MessengerEvents<BridgeStatusControllerMessenger>,
      RootMessenger
    >;
    let bridgeStatusController: BridgeStatusController;

    let mockFetchFn: Mock;
    const consoleFn = console.warn;
    let consoleFnSpy: MockInstance;

    beforeEach(() => {
      vi.useFakeTimers();
      vi.clearAllTimers();
      vi.clearAllMocks();
      // eslint-disable-next-line no-empty-function
      consoleFnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      mockMessenger = new Messenger({ namespace: MOCK_ANY_NAMESPACE });
      mockBridgeStatusMessenger = new Messenger({
        namespace: BRIDGE_STATUS_CONTROLLER_NAME,
        parent: mockMessenger,
      });
      mockMessenger.delegate({
        messenger: mockBridgeStatusMessenger,
        actions: [
          'TransactionController:getState',
          'BridgeController:trackUnifiedSwapBridgeEvent',
          'AccountsController:getAccountByAddress',
          'RemoteFeatureFlagController:getState',
        ],
        events: ['TransactionController:transactionStatusUpdated'],
      });

      vi.spyOn(mockBridgeStatusMessenger, 'call').mockImplementation(
        (..._args) => {
          return Promise.resolve();
        },
      );

      mockFetchFn = vi
        .fn()
        .mockResolvedValueOnce(MockStatusResponse.getPending());

      vi.setSystemTime(1779988919707);

      // Create base history item for actionId-keyed entries
      const baseHistoryItem = MockTxHistory.getPending().bridgeTxMetaId1;

      bridgeStatusController = new BridgeStatusController({
        messenger: mockBridgeStatusMessenger,
        clientId: BridgeClientId.EXTENSION,
        clientProduct: 'test-client-product',
        fetchFn: mockFetchFn,
        traceFn: mockTraceFn,
        addTransactionBatchFn: vi.fn(),
        state: {
          txHistory: {
            ...MockTxHistory.getPending(),
            ...MockTxHistory.getPendingSwap(),
            ...MockTxHistory.getPending({
              txMetaId: 'bridgeTxMetaId1WithApproval',
              approvalTxId: 'bridgeApprovalTxMetaId1' as never,
            }),
            ...MockTxHistory.getPendingSwap({
              txMetaId: 'perpsSwapTxMetaId1',
              featureId: FeatureId.PERPS as never,
            }),
            ...MockTxHistory.getPending({
              txMetaId: 'perpsBridgeTxMetaId1',
              srcTxHash: '0xperpsSrcTxHash1',
              featureId: FeatureId.PERPS as never,
            }),
            ...MockTxHistory.getPendingSwap({
              txMetaId: 'quickBuyBridgeTxMetaId1',
              srcTxHash: '0xquickBuySrcTxHash1',
              featureId: FeatureId.QUICK_BUY_FOLLOW_TRADING as never,
            }),
            ...MockTxHistory.getPendingSwap({
              txMetaId: 'quickBuyExploreBridgeTxMetaId1',
              srcTxHash: '0xquickBuyExploreSrcTxHash1',
              featureId: FeatureId.QUICK_BUY_EXPLORE as never,
            }),
            // ActionId-keyed entries for pre-submission failure tests
            'pre-submission-action-id': {
              ...baseHistoryItem,
              actionId: 'pre-submission-action-id',
              txMetaId: undefined,
            },
            'action-id-for-tracking': {
              ...baseHistoryItem,
              actionId: 'action-id-for-tracking',
              txMetaId: undefined,
            },
            'action-id-for-rejection': {
              ...baseHistoryItem,
              actionId: 'action-id-for-rejection',
              txMetaId: undefined,
            },
            '0xbatchsellparent': {
              ...baseHistoryItem,
              txMetaId: undefined,
              batchId: '0xbatchsellparent',
              batchSellData: { transactions: [] },
            },
            '0xatomicbatchparent': {
              ...baseHistoryItem,
              txMetaId: undefined,
              batchId: '0xatomicbatchparent',
            },
          },
        },
      });
    });

    afterEach(() => {
      bridgeStatusController.stopAllPolling();
      console.warn = consoleFn;
      vi.useRealTimers();
    });

    describe('TransactionController:transactionStatusUpdated (failed)', () => {
      it('should track failed event for bridge transaction', () => {
        const messengerCallSpy = vi.spyOn(mockBridgeStatusMessenger, 'call');
        mockMessenger.publish(
          'TransactionController:transactionStatusUpdated',
          {
            transactionMeta: {
              error: { name: 'Error', message: 'tx-error' },
              chainId: CHAIN_IDS.ARBITRUM,
              networkClientId: 'eth-id',
              time: Date.now(),
              txParams: {} as unknown as TransactionParams,
              type: TransactionType.bridge,
              status: TransactionStatus.failed,
              id: 'bridgeTxMetaId1',
              batchId: '0xBatchIdFailed1',
            },
          },
        );

        expect(
          bridgeStatusController.state.txHistory.bridgeTxMetaId1.status.status,
        ).toBe(StatusTypes.FAILED);
        expect(messengerCallSpy.mock.lastCall).toMatchSnapshot();
      });

      it('should use txMeta properties if history item does not exist', () => {
        const messengerCallSpy = vi.spyOn(mockBridgeStatusMessenger, 'call');

        const transactionMeta = {
          error: { name: 'Error', message: 'tx-error' },
          chainId: CHAIN_IDS.ARBITRUM,
          networkClientId: 'eth-id',
          time: Date.now(),
          txParams: {} as unknown as TransactionParams,
          type: TransactionType.bridge,
          status: TransactionStatus.failed,
          id: 'bridgeTxMetaId1',
        };
        const getEVMTxPropertiesFromTransactionMetaSpy = vi
          .spyOn(metricsUtils, 'getEVMTxPropertiesFromTransactionMeta')
          .mockImplementationOnce(() => {
            bridgeStatusController.wipeBridgeStatus({
              address: 'otherAccount',
              ignoreNetwork: true,
            });
            return metricsUtils.getEVMTxPropertiesFromTransactionMeta(
              transactionMeta,
            );
          });
        mockMessenger.publish(
          'TransactionController:transactionStatusUpdated',
          {
            transactionMeta,
          },
        );

        expect(getEVMTxPropertiesFromTransactionMetaSpy).toHaveBeenCalledTimes(
          2,
        );
        expect(bridgeStatusController.state.txHistory).toStrictEqual({});
        expect(messengerCallSpy.mock.lastCall).toMatchInlineSnapshot(`
          [
            "BridgeController:trackUnifiedSwapBridgeEvent",
            "Unified SwapBridge Failed",
            {
              "account_hardware_type": null,
              "action_type": "swapbridge-v1",
              "actual_time_minutes": 0,
              "chain_id_destination": "eip155:42161",
              "chain_id_source": "eip155:42161",
              "custom_slippage": false,
              "destination_hash_present": false,
              "error_code": "unknown",
              "error_message": "Transaction failed. tx-error",
              "failure_phase": "broadcast",
              "feature_id": "unified_swap_bridge",
              "gas_included": false,
              "gas_included_7702": false,
              "is_hardware_wallet": false,
              "location": "Unknown",
              "price_impact": 0,
              "provider": "",
              "quote_vs_execution_ratio": 0,
              "quoted_time_minutes": 0,
              "quoted_vs_used_gas_ratio": 0,
              "security_warnings": [],
              "slippage_limit": 0,
              "source_hash_present": false,
              "source_transaction": "FAILED",
              "stx_enabled": false,
              "swap_type": "crosschain",
              "token_address_destination": "eip155:42161/slip44:60",
              "token_address_source": "eip155:42161/slip44:60",
              "token_security_type_destination": null,
              "token_symbol_destination": "",
              "token_symbol_source": "",
              "usd_actual_gas": 0,
              "usd_actual_return": 0,
              "usd_amount_source": 0,
              "usd_quoted_gas": 0,
              "usd_quoted_return": 0,
            },
          ]
        `);
      });

      it('should include ab_tests and active_ab_tests from history in tracked event properties', () => {
        const abTestsTxMetaId = 'bridgeTxMetaIdAbTests';
        mockMessenger.call(
          'BridgeStatusController:startPollingForBridgeTxStatus',
          {
            ...getMockStartPollingForBridgeTxStatusArgs({
              txMetaId: abTestsTxMetaId,
              srcTxHash: '0xsrcTxHashAbTests',
            }),
            abTests: { token_details_layout: 'treatment' },
            activeAbTests: [
              { key: 'bridge_quote_sorting', value: 'variant_b' },
            ],
          },
        );

        const messengerCallSpy = vi.spyOn(mockBridgeStatusMessenger, 'call');
        mockMessenger.publish(
          'TransactionController:transactionStatusUpdated',
          {
            transactionMeta: {
              error: { name: 'Error', message: 'tx-error' },
              chainId: CHAIN_IDS.ARBITRUM,
              networkClientId: 'eth-id',
              time: Date.now(),
              txParams: {} as unknown as TransactionParams,
              type: TransactionType.bridge,
              status: TransactionStatus.failed,
              id: abTestsTxMetaId,
            },
          },
        );

        expect(messengerCallSpy).toHaveBeenCalledWith(
          'BridgeController:trackUnifiedSwapBridgeEvent',
          expect.anything(),
          expect.objectContaining({
            ab_tests: { token_details_layout: 'treatment' },
            active_ab_tests: [
              { key: 'bridge_quote_sorting', value: 'variant_b' },
            ],
            feature_id: FeatureId.UNIFIED_SWAP_BRIDGE,
          }),
        );
      });

      it('should track failed event for bridge transaction if approval is dropped', () => {
        const messengerCallSpy = vi.spyOn(mockBridgeStatusMessenger, 'call');
        mockMessenger.publish(
          'TransactionController:transactionStatusUpdated',
          {
            transactionMeta: {
              error: { name: 'Error', message: 'tx-error' },
              chainId: CHAIN_IDS.ARBITRUM,
              networkClientId: 'eth-id',
              time: Date.now(),
              txParams: {} as unknown as TransactionParams,
              type: TransactionType.bridgeApproval,
              status: TransactionStatus.dropped,
              id: 'bridgeApprovalTxMetaId1',
            },
          },
        );

        mockMessenger.publish(
          'TransactionController:transactionStatusUpdated',
          {
            transactionMeta: {
              error: { name: 'Error', message: 'tx-error' },
              chainId: CHAIN_IDS.ARBITRUM,
              networkClientId: 'eth-id',
              time: Date.now(),
              txParams: {} as unknown as TransactionParams,
              type: TransactionType.bridge,
              status: TransactionStatus.dropped,
              id: 'bridgeTxMetaId1WithApproval',
            },
          },
        );

        expect(messengerCallSpy.mock.calls).toMatchSnapshot();
        expect(
          bridgeStatusController.state.txHistory.bridgeTxMetaId1WithApproval
            .status.status,
        ).toBe(StatusTypes.FAILED);
      });

      it('should not track failed event for bridge transaction with featureId=perps', () => {
        const messengerCallSpy = vi.spyOn(mockBridgeStatusMessenger, 'call');
        mockMessenger.publish(
          'TransactionController:transactionStatusUpdated',
          {
            transactionMeta: {
              error: { name: 'Error', message: 'tx-error' },
              chainId: CHAIN_IDS.ARBITRUM,
              networkClientId: 'eth-id',
              time: Date.now(),
              txParams: {} as unknown as TransactionParams,
              type: TransactionType.bridge,
              status: TransactionStatus.failed,
              id: 'perpsBridgeTxMetaId1',
            },
          },
        );

        expect(
          bridgeStatusController.state.txHistory.perpsBridgeTxMetaId1.status
            .status,
        ).toBe(StatusTypes.FAILED);
        expect(messengerCallSpy.mock.calls).toMatchInlineSnapshot(`[]`);
      });

      it('should track failed event for transaction with featureId=quick_buy_follow_trading', () => {
        const messengerCallSpy = vi.spyOn(mockBridgeStatusMessenger, 'call');
        mockMessenger.publish(
          'TransactionController:transactionStatusUpdated',
          {
            transactionMeta: {
              error: { name: 'Error', message: 'tx-error' },
              chainId: CHAIN_IDS.ARBITRUM,
              networkClientId: 'eth-id',
              time: Date.now(),
              txParams: {} as unknown as TransactionParams,
              type: TransactionType.bridge,
              status: TransactionStatus.failed,
              id: 'quickBuyBridgeTxMetaId1',
              batchId: '0xBatchId3',
            },
          },
        );

        expect(
          bridgeStatusController.state.txHistory.quickBuyBridgeTxMetaId1.status
            .status,
        ).toBe(StatusTypes.FAILED);
        expect(messengerCallSpy.mock.calls).toMatchInlineSnapshot(`
          [
            [
              "AccountsController:getAccountByAddress",
              "0xaccount1",
            ],
            [
              "TransactionController:getState",
            ],
            [
              "BridgeController:trackUnifiedSwapBridgeEvent",
              "Unified SwapBridge Failed",
              {
                "account_hardware_type": null,
                "action_type": "swapbridge-v1",
                "actual_time_minutes": 833734.9086333333,
                "allowance_reset_transaction": undefined,
                "approval_transaction": undefined,
                "batch_id": "0xBatchId3",
                "chain_id_destination": "eip155:42161",
                "chain_id_source": "eip155:42161",
                "custom_slippage": true,
                "destination_hash_present": false,
                "destination_transaction": "FAILED",
                "error_code": "unknown",
                "error_message": "Transaction failed. tx-error",
                "failure_phase": "source_execution",
                "feature_id": "quick_buy_follow_trading",
                "gas_included": false,
                "gas_included_7702": false,
                "is_hardware_wallet": false,
                "location": "Unknown",
                "price_impact": 0,
                "provider": "lifi_across",
                "quote_vs_execution_ratio": 0,
                "quoted_time_minutes": 0.25,
                "quoted_vs_used_gas_ratio": 0,
                "security_warnings": [],
                "slippage_limit": 0,
                "source_hash_present": true,
                "source_transaction": "COMPLETE",
                "stx_enabled": false,
                "swap_type": "single_chain",
                "token_address_destination": "eip155:42161/slip44:60",
                "token_address_source": "eip155:42161/slip44:60",
                "token_security_type_destination": null,
                "token_symbol_destination": "ETH",
                "token_symbol_source": "ETH",
                "usd_actual_gas": 0,
                "usd_actual_return": 0,
                "usd_amount_source": 0,
                "usd_quoted_gas": 0,
                "usd_quoted_return": 0,
              },
            ],
          ]
        `);
      });

      it('should track failed event for transaction with featureId=quick_buy_explore', () => {
        const messengerCallSpy = vi.spyOn(mockBridgeStatusMessenger, 'call');
        mockMessenger.publish(
          'TransactionController:transactionStatusUpdated',
          {
            transactionMeta: {
              error: { name: 'Error', message: 'tx-error' },
              chainId: CHAIN_IDS.ARBITRUM,
              networkClientId: 'eth-id',
              time: Date.now(),
              txParams: {} as unknown as TransactionParams,
              type: TransactionType.bridge,
              status: TransactionStatus.failed,
              id: 'quickBuyExploreBridgeTxMetaId1',
              batchId: '0xBatchId3',
            },
          },
        );

        expect(
          bridgeStatusController.state.txHistory.quickBuyExploreBridgeTxMetaId1
            .status.status,
        ).toBe(StatusTypes.FAILED);
        expect(messengerCallSpy.mock.calls).toMatchInlineSnapshot(`
          [
            [
              "AccountsController:getAccountByAddress",
              "0xaccount1",
            ],
            [
              "TransactionController:getState",
            ],
            [
              "BridgeController:trackUnifiedSwapBridgeEvent",
              "Unified SwapBridge Failed",
              {
                "account_hardware_type": null,
                "action_type": "swapbridge-v1",
                "actual_time_minutes": 833734.9086333333,
                "allowance_reset_transaction": undefined,
                "approval_transaction": undefined,
                "batch_id": "0xBatchId3",
                "chain_id_destination": "eip155:42161",
                "chain_id_source": "eip155:42161",
                "custom_slippage": true,
                "destination_hash_present": false,
                "destination_transaction": "FAILED",
                "error_code": "unknown",
                "error_message": "Transaction failed. tx-error",
                "failure_phase": "source_execution",
                "feature_id": "quick_buy_explore",
                "gas_included": false,
                "gas_included_7702": false,
                "is_hardware_wallet": false,
                "location": "Unknown",
                "price_impact": 0,
                "provider": "lifi_across",
                "quote_vs_execution_ratio": 0,
                "quoted_time_minutes": 0.25,
                "quoted_vs_used_gas_ratio": 0,
                "security_warnings": [],
                "slippage_limit": 0,
                "source_hash_present": true,
                "source_transaction": "COMPLETE",
                "stx_enabled": false,
                "swap_type": "single_chain",
                "token_address_destination": "eip155:42161/slip44:60",
                "token_address_source": "eip155:42161/slip44:60",
                "token_security_type_destination": null,
                "token_symbol_destination": "ETH",
                "token_symbol_source": "ETH",
                "usd_actual_gas": 0,
                "usd_actual_return": 0,
                "usd_amount_source": 0,
                "usd_quoted_gas": 0,
                "usd_quoted_return": 0,
              },
            ],
          ]
        `);
      });

      it('should track failed event for swap transaction if approval fails', () => {
        const messengerCallSpy = vi.spyOn(mockBridgeStatusMessenger, 'call');
        mockMessenger.publish(
          'TransactionController:transactionStatusUpdated',
          {
            transactionMeta: {
              error: { name: 'Error', message: 'approval-tx-error' },
              chainId: CHAIN_IDS.ARBITRUM,
              networkClientId: 'eth-id',
              time: Date.now(),
              txParams: {} as unknown as TransactionParams,
              type: TransactionType.swapApproval,
              status: TransactionStatus.failed,
              id: 'bridgeApprovalTxMetaId1',
            },
          },
        );

        expect(messengerCallSpy.mock.lastCall).toMatchSnapshot();
        expect(
          bridgeStatusController.state.txHistory.bridgeTxMetaId1WithApproval
            .status.status,
        ).toBe(StatusTypes.FAILED);
        expect(
          bridgeStatusController.state.txHistory.bridgeTxMetaId1WithApproval
            .status.srcChain.txHash,
        ).toBe('0xsrcTxHash1');
        expect(
          bridgeStatusController.state.txHistory.bridgeTxMetaId1WithApproval
            .approvalTxId,
        ).toBe('bridgeApprovalTxMetaId1');
      });

      it('should track failed event for bridge transaction if not in txHistory', () => {
        const messengerCallSpy = vi.spyOn(mockBridgeStatusMessenger, 'call');
        const expectedHistory = bridgeStatusController.state.txHistory;
        mockMessenger.publish(
          'TransactionController:transactionStatusUpdated',
          {
            transactionMeta: {
              error: { name: 'Error', message: 'tx-error' },
              chainId: CHAIN_IDS.ARBITRUM,
              networkClientId: 'eth-id',
              time: Date.now(),
              txParams: {} as unknown as TransactionParams,
              type: TransactionType.bridge,
              status: TransactionStatus.failed,
              id: 'bridgeTxMetaIda',
            },
          },
        );

        expect(bridgeStatusController.state.txHistory).toStrictEqual(
          expectedHistory,
        );
        expect(messengerCallSpy.mock.calls).toMatchSnapshot();
      });

      it('should track failed event for swap transaction', () => {
        const messengerCallSpy = vi.spyOn(mockBridgeStatusMessenger, 'call');
        mockMessenger.publish(
          'TransactionController:transactionStatusUpdated',
          {
            transactionMeta: {
              error: { name: 'Error', message: 'tx-error' },
              chainId: CHAIN_IDS.ARBITRUM,
              networkClientId: 'eth-id',
              time: Date.now(),
              txParams: {} as unknown as TransactionParams,
              type: TransactionType.swap,
              status: TransactionStatus.failed,
              id: 'swapTxMetaId1',
            },
          },
        );

        expect(
          bridgeStatusController.state.txHistory.swapTxMetaId1.status.status,
        ).toBe(StatusTypes.FAILED);
        expect(messengerCallSpy.mock.calls).toMatchSnapshot();
      });

      it('should not call getAccountByAddress with undefined when txParams.from is missing', () => {
        const messengerCallSpy = vi.spyOn(mockBridgeStatusMessenger, 'call');
        mockMessenger.publish(
          'TransactionController:transactionStatusUpdated',
          {
            transactionMeta: {
              error: { name: 'Error', message: 'tx-error' },
              chainId: CHAIN_IDS.ARBITRUM,
              networkClientId: 'eth-id',
              time: Date.now(),
              txParams: {} as unknown as TransactionParams,
              type: TransactionType.bridge,
              status: TransactionStatus.failed,
              id: 'bridgeTxMetaId1',
            },
          },
        );

        const accountLookupCalls = messengerCallSpy.mock.calls.filter(
          (call) => call[0] === 'AccountsController:getAccountByAddress',
        );
        expect(accountLookupCalls).not.toContainEqual([
          'AccountsController:getAccountByAddress',
          undefined,
        ]);
      });

      it('should call getAccountByAddress when txParams.from is set', () => {
        const messengerCallSpy = vi.spyOn(mockBridgeStatusMessenger, 'call');
        mockMessenger.publish(
          'TransactionController:transactionStatusUpdated',
          {
            transactionMeta: {
              error: { name: 'Error', message: 'tx-error' },
              chainId: CHAIN_IDS.ARBITRUM,
              networkClientId: 'eth-id',
              time: Date.now(),
              txParams: { from: '0xaccount1' },
              type: TransactionType.bridge,
              status: TransactionStatus.failed,
              id: 'bridgeTxMetaId1',
            },
          },
        );

        expect(messengerCallSpy).toHaveBeenCalledWith(
          'AccountsController:getAccountByAddress',
          '0xaccount1',
        );
      });

      it('should not track failed event for signed status', () => {
        const messengerCallSpy = vi.spyOn(mockBridgeStatusMessenger, 'call');
        mockMessenger.publish(
          'TransactionController:transactionStatusUpdated',
          {
            transactionMeta: {
              error: { name: 'Error', message: 'tx-error' },
              chainId: CHAIN_IDS.ARBITRUM,
              networkClientId: 'eth-id',
              time: Date.now(),
              txParams: {} as unknown as TransactionParams,
              type: TransactionType.swap,
              status: TransactionStatus.signed,
              id: 'swapTxMetaId1',
            },
          },
        );

        expect(messengerCallSpy.mock.calls).toMatchSnapshot();
      });

      it('should not track failed event for approved status', () => {
        const messengerCallSpy = vi.spyOn(mockBridgeStatusMessenger, 'call');
        mockMessenger.publish(
          'TransactionController:transactionStatusUpdated',
          {
            transactionMeta: {
              error: { name: 'Error', message: 'tx-error' },
              chainId: CHAIN_IDS.ARBITRUM,
              networkClientId: 'eth-id',
              time: Date.now(),
              txParams: {} as unknown as TransactionParams,
              type: TransactionType.swap,
              status: TransactionStatus.approved,
              id: 'swapTxMetaId1',
            },
          },
        );

        expect(messengerCallSpy.mock.calls).toMatchSnapshot();
      });

      it('should not track failed event for other transaction types', () => {
        const messengerCallSpy = vi.spyOn(mockBridgeStatusMessenger, 'call');
        mockMessenger.publish(
          'TransactionController:transactionStatusUpdated',
          {
            transactionMeta: {
              error: { name: 'Error', message: 'tx-error' },
              chainId: CHAIN_IDS.ARBITRUM,
              networkClientId: 'eth-id',
              time: Date.now(),
              txParams: {} as unknown as TransactionParams,
              type: TransactionType.simpleSend,
              status: TransactionStatus.failed,
              id: 'simpleSendTxMetaId1',
            },
          },
        );

        expect(messengerCallSpy.mock.calls).toMatchSnapshot();
      });

      it('does not store the approval hash or finalise the quote when pre-submit history shares the approval actionId', () => {
        const actionId = 'pre-submission-action-id';
        const reportFinalisedSpy = vi.spyOn(
          QuoteStatusManager.prototype,
          'reportFinalised',
        );

        try {
          mockMessenger.publish(
            'TransactionController:transactionStatusUpdated',
            {
              transactionMeta: {
                error: { name: 'Error', message: 'approval-tx-error' },
                chainId: CHAIN_IDS.ARBITRUM,
                networkClientId: 'eth-id',
                time: Date.now(),
                txParams: {} as unknown as TransactionParams,
                type: TransactionType.swapApproval,
                status: TransactionStatus.failed,
                id: 'approval-tx-id',
                hash: '0xapprovalHash',
                actionId,
              },
            },
          );

          expect(
            bridgeStatusController.state.txHistory[actionId].status.status,
          ).toBe(StatusTypes.FAILED);
          expect(
            bridgeStatusController.state.txHistory[actionId].status.srcChain
              .txHash,
          ).toBe('0xsrcTxHash1');
          expect(reportFinalisedSpy).not.toHaveBeenCalledWith(
            'approval-tx-id',
            false,
            CHAIN_IDS.ARBITRUM,
            '0xapprovalHash',
          );
        } finally {
          reportFinalisedSpy.mockRestore();
        }
      });

      it('should find history by actionId when txMeta.id not in history (pre-submission failure)', () => {
        // The history entry keyed by actionId is set up in beforeEach
        const actionId = 'pre-submission-action-id';
        const unknownTxMetaId = 'unknown-tx-meta-id';

        const messengerCallSpy = vi.spyOn(mockBridgeStatusMessenger, 'call');
        mockMessenger.publish(
          'TransactionController:transactionStatusUpdated',
          {
            transactionMeta: {
              error: { name: 'Error', message: 'tx-error' },
              chainId: CHAIN_IDS.ARBITRUM,
              networkClientId: 'eth-id',
              time: Date.now(),
              txParams: {} as unknown as TransactionParams,
              type: TransactionType.bridge,
              status: TransactionStatus.failed,
              id: unknownTxMetaId,
              actionId, // ActionId matches the history entry
            },
          },
        );

        // Verify: History entry keyed by actionId should be marked as failed
        expect(
          bridgeStatusController.state.txHistory[actionId].status.status,
        ).toBe(StatusTypes.FAILED);
        expect(messengerCallSpy.mock.lastCall).toMatchSnapshot();
      });

      it('should track failed event using actionId lookup when id not found', () => {
        // The history entry keyed by actionId is set up in beforeEach
        const actionId = 'action-id-for-tracking';

        const messengerCallSpy = vi.spyOn(mockBridgeStatusMessenger, 'call');

        mockMessenger.publish(
          'TransactionController:transactionStatusUpdated',
          {
            transactionMeta: {
              error: { name: 'Error', message: 'tx-error' },
              chainId: CHAIN_IDS.ARBITRUM,
              networkClientId: 'eth-id',
              time: Date.now(),
              txParams: {} as unknown as TransactionParams,
              type: TransactionType.bridge,
              status: TransactionStatus.failed,
              id: 'non-existent-tx-id',
              actionId,
            },
          },
        );

        // The Failed event should be tracked with the history data from actionId lookup
        expect(messengerCallSpy).toHaveBeenCalled();
        expect(
          bridgeStatusController.state.txHistory[actionId].status.status,
        ).toBe(StatusTypes.FAILED);
      });

      it('should not track failed event when transaction is rejected', () => {
        // The history entry keyed by actionId is set up in beforeEach
        const actionId = 'action-id-for-rejection';

        const messengerCallSpy = vi.spyOn(mockBridgeStatusMessenger, 'call');

        mockMessenger.publish(
          'TransactionController:transactionStatusUpdated',
          {
            transactionMeta: {
              error: { name: 'Error', message: 'User rejected' },
              chainId: CHAIN_IDS.ARBITRUM,
              networkClientId: 'eth-id',
              time: Date.now(),
              txParams: {} as unknown as TransactionParams,
              type: TransactionType.bridge,
              status: TransactionStatus.rejected,
              id: 'rejected-tx-id',
              actionId,
            },
          },
        );

        // Status should still be marked as failed
        expect(
          bridgeStatusController.state.txHistory[actionId].status.status,
        ).toBe(StatusTypes.FAILED);
        // But Failed event should NOT be tracked for rejected status
        // (check that call was not made for tracking - only for marking failed)
        expect(messengerCallSpy).not.toHaveBeenCalled();
      });
    });

    describe('TransactionController:transactionStatusUpdated (confirmed)', () => {
      it('should start polling for bridge tx if status response is invalid', async () => {
        const messengerCallSpy = vi.spyOn(mockBridgeStatusMessenger, 'call');

        mockFetchFn.mockClear();
        mockFetchFn.mockResolvedValueOnce({
          ...MockStatusResponse.getComplete(),
          status: 'INVALID',
        });
        const oldHistoryItem = mockMessenger.call(
          'BridgeStatusController:getBridgeHistoryItemByTxMetaId',
          'bridgeTxMetaId1',
        );
        mockMessenger.publish(
          'TransactionController:transactionStatusUpdated',
          {
            transactionMeta: {
              chainId: CHAIN_IDS.ARBITRUM,
              networkClientId: 'eth-id',
              time: Date.now(),
              txParams: {} as unknown as TransactionParams,
              type: TransactionType.bridge,
              status: TransactionStatus.confirmed,
              id: 'bridgeTxMetaId1',
            },
          },
        );

        vi.advanceTimersByTime(500);
        bridgeStatusController.stopAllPolling();
        await flushPromises();

        expect(messengerCallSpy.mock.calls).toMatchSnapshot();
        expect(mockFetchFn).toHaveBeenCalledTimes(3);
        expect(mockFetchFn).toHaveBeenCalledWith(
          'https://bridge.api.cx.metamask.io/getTxStatus?bridgeId=lifi&srcTxHash=0xsrcTxHash1&bridge=across&srcChainId=42161&destChainId=10&refuel=false&requestId=197c402f-cb96-4096-9f8c-54aed84ca776',
          {
            headers: { 'X-Client-Id': BridgeClientId.EXTENSION },
          },
        );
        expect(
          mockMessenger.call(
            'BridgeStatusController:getBridgeHistoryItemByTxMetaId',
            'bridgeTxMetaId1',
          ),
        ).toStrictEqual({
          ...oldHistoryItem,
          attempts: expect.objectContaining({
            counter: 1,
          }),
        });
        expect(consoleFnSpy.mock.calls).toMatchSnapshot();
      });

      it('should start polling for completed bridge tx with featureId=perps', async () => {
        const messengerCallSpy = vi.spyOn(mockBridgeStatusMessenger, 'call');

        mockFetchFn.mockClear();
        mockFetchFn.mockResolvedValueOnce(
          MockStatusResponse.getComplete({ srcTxHash: '0xperpsSrcTxHash1' }),
        );
        mockMessenger.publish(
          'TransactionController:transactionStatusUpdated',
          {
            transactionMeta: {
              chainId: CHAIN_IDS.ARBITRUM,
              networkClientId: 'eth-id',
              time: Date.now(),
              txParams: {} as unknown as TransactionParams,
              type: TransactionType.bridge,
              status: TransactionStatus.confirmed,
              id: 'perpsBridgeTxMetaId1',
            },
          },
        );

        vi.advanceTimersByTime(30500);
        bridgeStatusController.stopAllPolling();
        await flushPromises();

        expect(messengerCallSpy.mock.calls).toStrictEqual([
          ['AuthenticationController:getBearerToken'],
          ['AuthenticationController:getBearerToken'],
          ['AccountsController:getAccountByAddress', '0xaccount1'],
          [
            'AssetsController:getAssets',
            [expect.any(Promise)],
            {
              bypassServerCache: true,
              chainIds: ['eip155:10'],
              forceUpdate: true,
            },
          ],
        ]);
        expect(mockFetchFn).toHaveBeenCalledWith(
          'https://bridge.api.cx.metamask.io/getTxStatus?bridgeId=lifi&srcTxHash=0xperpsSrcTxHash1&bridge=across&srcChainId=42161&destChainId=10&refuel=false&requestId=197c402f-cb96-4096-9f8c-54aed84ca776',
          {
            headers: { 'X-Client-Id': BridgeClientId.EXTENSION },
          },
        );
        expect(
          mockMessenger.call(
            'BridgeStatusController:getBridgeHistoryItemByTxMetaId',
            'perpsBridgeTxMetaId1',
          )?.status,
        ).toMatchSnapshot();
        expect(consoleFnSpy).not.toHaveBeenCalled();
      });

      it('should start polling for failed bridge tx with featureId=perps', async () => {
        const messengerCallSpy = vi.spyOn(mockBridgeStatusMessenger, 'call');

        mockFetchFn.mockClear();
        mockFetchFn.mockResolvedValueOnce(
          MockStatusResponse.getFailed({ srcTxHash: '0xperpsSrcTxHash1' }),
        );
        mockMessenger.publish(
          'TransactionController:transactionStatusUpdated',
          {
            transactionMeta: {
              chainId: CHAIN_IDS.ARBITRUM,
              networkClientId: 'eth-id',
              time: Date.now(),
              txParams: {} as unknown as TransactionParams,
              type: TransactionType.bridge,
              status: TransactionStatus.confirmed,
              id: 'perpsBridgeTxMetaId1',
            },
          },
        );

        vi.advanceTimersByTime(40500);
        bridgeStatusController.stopAllPolling();
        await flushPromises();

        expect(messengerCallSpy.mock.calls).toMatchInlineSnapshot(`
          [
            [
              "AuthenticationController:getBearerToken",
            ],
            [
              "AuthenticationController:getBearerToken",
            ],
          ]
        `);
        expect(mockFetchFn).toHaveBeenCalledWith(
          'https://bridge.api.cx.metamask.io/getTxStatus?bridgeId=lifi&srcTxHash=0xperpsSrcTxHash1&bridge=across&srcChainId=42161&destChainId=10&refuel=false&requestId=197c402f-cb96-4096-9f8c-54aed84ca776',
          {
            headers: { 'X-Client-Id': BridgeClientId.EXTENSION },
          },
        );
        expect(
          mockMessenger.call(
            'BridgeStatusController:getBridgeHistoryItemByTxMetaId',
            'perpsBridgeTxMetaId1',
          )?.status,
        ).toMatchSnapshot();
        expect(consoleFnSpy).not.toHaveBeenCalled();
      });

      it('should track completed event for swap transaction', () => {
        const messengerCallSpy = vi.spyOn(mockBridgeStatusMessenger, 'call');
        mockMessenger.publish(
          'TransactionController:transactionStatusUpdated',
          {
            transactionMeta: {
              chainId: CHAIN_IDS.ARBITRUM,
              networkClientId: 'eth-id',
              time: Date.now(),
              txParams: {} as unknown as TransactionParams,
              type: TransactionType.swap,
              status: TransactionStatus.confirmed,
              id: 'swapTxMetaId1',
            },
          },
        );

        const completedEventCall = messengerCallSpy.mock.calls.find(
          ([, eventName]) => eventName === UnifiedSwapBridgeEventName.Completed,
        );
        expect(completedEventCall?.[2]).toStrictEqual(
          expect.objectContaining({
            transaction_internal_id: 'swapTxMetaId1',
          }),
        );
        expect(messengerCallSpy.mock.calls.slice(0, -1)).toMatchSnapshot();
        expect(messengerCallSpy).toHaveBeenLastCalledWith(
          'AssetsController:getAssets',
          [expect.any(Promise)],
          {
            bypassServerCache: true,
            chainIds: ['eip155:42161'],
            forceUpdate: true,
          },
        );
      });

      it('should not track completed event for swap transaction with perps featureId', () => {
        const messengerCallSpy = vi.spyOn(mockBridgeStatusMessenger, 'call');
        mockMessenger.publish(
          'TransactionController:transactionStatusUpdated',
          {
            transactionMeta: {
              chainId: CHAIN_IDS.ARBITRUM,
              networkClientId: 'eth-id',
              time: Date.now(),
              txParams: {} as unknown as TransactionParams,
              type: TransactionType.swap,
              status: TransactionStatus.confirmed,
              id: 'perpsSwapTxMetaId1',
            },
          },
        );

        expect(messengerCallSpy).not.toHaveBeenCalledWith(
          'BridgeController:trackUnifiedSwapBridgeEvent',
          expect.anything(),
          expect.anything(),
        );
      });

      it('should not track completed event for other transaction types', () => {
        const messengerCallSpy = vi.spyOn(mockBridgeStatusMessenger, 'call');
        mockMessenger.publish(
          'TransactionController:transactionStatusUpdated',
          {
            transactionMeta: {
              chainId: CHAIN_IDS.ARBITRUM,
              networkClientId: 'eth-id',
              time: Date.now(),
              txParams: {} as unknown as TransactionParams,
              type: TransactionType.bridge,
              status: TransactionStatus.confirmed,
              id: 'bridgeTxMetaId1',
            },
          },
        );

        expect(messengerCallSpy.mock.calls).toMatchSnapshot();
      });

      it('should not start poll or track completed event if the transaction is an approval', () => {
        const messengerCallSpy = vi.spyOn(mockBridgeStatusMessenger, 'call');
        const startPollingSpy = vi.spyOn(
          bridgeStatusController,
          'startPolling',
        );

        mockMessenger.publish(
          'TransactionController:transactionStatusUpdated',
          {
            transactionMeta: {
              chainId: CHAIN_IDS.ARBITRUM,
              networkClientId: 'eth-id',
              time: Date.now(),
              txParams: {} as unknown as TransactionParams,
              type: TransactionType.contractInteraction,
              status: TransactionStatus.confirmed,
              id: 'bridgeApprovalTxMetaId1',
            },
          },
        );

        expect(messengerCallSpy.mock.calls).toHaveLength(0);
        expect(startPollingSpy).not.toHaveBeenCalled();
      });

      it('should not start polling for bridge tx if tx is not in txHistory', () => {
        const messengerCallSpy = vi.spyOn(mockBridgeStatusMessenger, 'call');
        mockMessenger.publish(
          'TransactionController:transactionStatusUpdated',
          {
            transactionMeta: {
              chainId: CHAIN_IDS.ARBITRUM,
              networkClientId: 'eth-id',
              time: Date.now(),
              txParams: {} as unknown as TransactionParams,
              type: TransactionType.bridge,
              status: TransactionStatus.confirmed,
              id: 'bridgeTxMetaId1Unknown',
            },
          },
        );

        expect(messengerCallSpy.mock.calls).toMatchSnapshot();
      });

      it('should not append auth token to status request when getBearerToken throws an error', async () => {
        const messengerCallSpy = vi.spyOn(mockBridgeStatusMessenger, 'call');
        consoleFnSpy = vi
          .spyOn(console, 'error')
          .mockImplementationOnce(vi.fn());
        consoleFnSpy.mockImplementationOnce(vi.fn());

        messengerCallSpy.mockReturnValueOnce({
          remoteFeatureFlags: {
            bridgeConfig: {
              maxPendingHistoryItemAgeMs:
                DEFAULT_MAX_PENDING_HISTORY_ITEM_AGE_MS,
            },
          },
          cacheTimestamp: Date.now(),
        });

        messengerCallSpy.mockImplementationOnce(() => {
          throw new Error(
            'AuthenticationController:getBearerToken not implemented',
          );
        });

        messengerCallSpy.mockReturnValueOnce({
          remoteFeatureFlags: {
            bridgeConfig: {
              maxPendingHistoryItemAgeMs:
                DEFAULT_MAX_PENDING_HISTORY_ITEM_AGE_MS,
            },
          },
          cacheTimestamp: Date.now(),
        });
        messengerCallSpy.mockImplementationOnce(() => {
          throw new Error(
            'AuthenticationController:getBearerToken not implemented',
          );
        });

        mockFetchFn.mockClear();
        mockFetchFn.mockResolvedValueOnce(
          MockStatusResponse.getComplete({ srcTxHash: '0xperpsSrcTxHash1' }),
        );
        mockMessenger.publish(
          'TransactionController:transactionStatusUpdated',
          {
            transactionMeta: {
              chainId: CHAIN_IDS.ARBITRUM,
              networkClientId: 'eth-id',
              time: 1729964825189,
              txParams: {} as unknown as TransactionParams,
              type: TransactionType.bridge,
              status: TransactionStatus.confirmed,
              id: 'perpsBridgeTxMetaId1',
            },
          },
        );

        vi.advanceTimersByTime(30500);
        bridgeStatusController.stopAllPolling();
        await flushPromises();

        expect(messengerCallSpy.mock.calls).toMatchInlineSnapshot(`
          [
            [
              "AuthenticationController:getBearerToken",
            ],
            [
              "AuthenticationController:getBearerToken",
            ],
            [
              "AccountsController:getAccountByAddress",
              "0xaccount1",
            ],
            [
              "TransactionController:getState",
            ],
          ]
        `);
        expect(mockFetchFn).toHaveBeenCalledWith(
          'https://bridge.api.cx.metamask.io/getTxStatus?bridgeId=lifi&srcTxHash=0xperpsSrcTxHash1&bridge=across&srcChainId=42161&destChainId=10&refuel=false&requestId=197c402f-cb96-4096-9f8c-54aed84ca776',
          {
            headers: { 'X-Client-Id': BridgeClientId.EXTENSION },
          },
        );
        expect(consoleFnSpy.mock.calls).toMatchInlineSnapshot(`
          [
            [
              "Error getting JWT token for bridge-api request",
              [Error: AuthenticationController:getBearerToken not implemented],
            ],
          ]
        `);
      });
    });
  });

  describe('reporting submitted quote status updates', () => {
    let fetchSpy: MockInstance;

    beforeEach(() => {
      vi.useFakeTimers();
      // Keep the quote-status update request in-flight so the manager never
      // resolves and mutates state after the assertions/teardown.
      fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockReturnValue(new Promise(() => undefined));
    });

    afterEach(() => {
      fetchSpy.mockRestore();
      vi.clearAllTimers();
      vi.useRealTimers();
    });

    it('reports SUBMITTED once and persists the quote status store', async () => {
      await withController(
        {
          options: {
            isQuoteStatusManagerEnabled: () => true,
            state: {
              txHistory: {
                bridgeTxMetaId1: {
                  ...MockTxHistory.getPending().bridgeTxMetaId1,
                  quoteId: 'quote-1',
                },
              },
            },
          },
          mockMessengerCall: vi.fn(),
        },
        async ({ controller, rootMessenger }) => {
          rootMessenger.publish(
            'TransactionController:transactionStatusUpdated',
            {
              transactionMeta: {
                chainId: CHAIN_IDS.ARBITRUM,
                networkClientId: 'eth-id',
                time: Date.now(),
                txParams: {} as unknown as TransactionParams,
                type: TransactionType.bridge,
                status: TransactionStatus.submitted,
                id: 'bridgeTxMetaId1',
                hash: '0xsrcTxHash1',
              },
            },
          );

          expect(
            controller.state.txHistory.bridgeTxMetaId1.reportedSubmittedTxHash,
          ).toBe('0xsrcTxHash1');
          expect(
            Object.keys(controller.state.quoteUpdateStatusStore),
          ).toStrictEqual(['quote-1:0xsrcTxHash1']);

          // A second update for the same hash is a no-op (already reported).
          rootMessenger.publish(
            'TransactionController:transactionStatusUpdated',
            {
              transactionMeta: {
                chainId: CHAIN_IDS.ARBITRUM,
                networkClientId: 'eth-id',
                time: Date.now(),
                txParams: {} as unknown as TransactionParams,
                type: TransactionType.bridge,
                status: TransactionStatus.submitted,
                id: 'bridgeTxMetaId1',
                hash: '0xsrcTxHash1',
              },
            },
          );

          expect(
            Object.keys(controller.state.quoteUpdateStatusStore),
          ).toStrictEqual(['quote-1:0xsrcTxHash1']);

          controller.resetState();
        },
      );
    });

    it('does not report SUBMITTED when the history item has no quoteId', async () => {
      await withController(
        {
          options: {
            isQuoteStatusManagerEnabled: () => true,
            state: {
              txHistory: {
                bridgeTxMetaId1: MockTxHistory.getPending().bridgeTxMetaId1,
              },
            },
          },
          mockMessengerCall: vi.fn(),
        },
        async ({ controller, rootMessenger }) => {
          rootMessenger.publish(
            'TransactionController:transactionStatusUpdated',
            {
              transactionMeta: {
                chainId: CHAIN_IDS.ARBITRUM,
                networkClientId: 'eth-id',
                time: Date.now(),
                txParams: {} as unknown as TransactionParams,
                type: TransactionType.bridge,
                status: TransactionStatus.submitted,
                id: 'bridgeTxMetaId1',
                hash: '0xsrcTxHash1',
              },
            },
          );

          expect(
            controller.state.txHistory.bridgeTxMetaId1.reportedSubmittedTxHash,
          ).toBeUndefined();
          expect(controller.state.quoteUpdateStatusStore).toStrictEqual({});
        },
      );
    });

    it('handles a confirmed swap with no matching history item', async () => {
      await withController(
        { mockMessengerCall: vi.fn() },
        async ({ controller, rootMessenger }) => {
          expect(() =>
            rootMessenger.publish(
              'TransactionController:transactionStatusUpdated',
              {
                transactionMeta: {
                  chainId: CHAIN_IDS.ARBITRUM,
                  networkClientId: 'eth-id',
                  time: Date.now(),
                  txParams: {} as unknown as TransactionParams,
                  type: TransactionType.swap,
                  status: TransactionStatus.confirmed,
                  id: 'unmatched-tx-id',
                  hash: '0xunmatchedHash',
                },
              },
            ),
          ).not.toThrow();

          expect(controller.state.txHistory).toStrictEqual({});
        },
      );
    });

    it('ignores a nested-swap batch with no matching history item', async () => {
      const mockMessengerCall = vi.fn();
      await withController(
        { mockMessengerCall },
        async ({ controller, rootMessenger }) => {
          mockMessengerCall.mockClear();

          expect(() =>
            rootMessenger.publish(
              'TransactionController:transactionStatusUpdated',
              {
                transactionMeta: {
                  chainId: CHAIN_IDS.ARBITRUM,
                  networkClientId: 'eth-id',
                  time: Date.now(),
                  txParams: {} as unknown as TransactionParams,
                  type: TransactionType.batch,
                  status: TransactionStatus.failed,
                  id: 'unmatched-batch-id',
                  hash: '0xunmatchedBatchHash',
                  nestedTransactions: [{ type: TransactionType.swap }],
                  error: { name: 'Error', message: 'tx-error' },
                },
              },
            ),
          ).not.toThrow();

          expect(controller.state.txHistory).toStrictEqual({});
          expect(controller.state.quoteUpdateStatusStore).toStrictEqual({});
          expect(mockMessengerCall).not.toHaveBeenCalled();
        },
      );
    });

    describe('early reporting during submitTx for EVM txs', () => {
      const EVM_TRADE_HASH = '0xevmEarlySrcTxHash';
      const EVM_TX_META_ID = 'evmEarlyTxMetaId';
      const EVM_QUOTE_ID = 'evm-early-quote-1';

      const mockEvmSwapQuoteResponse: QuoteResponseV1 & QuoteMetadata = {
        ...getMockQuote({ srcChainId: 42161, destChainId: 42161 }),
        quoteId: EVM_QUOTE_ID,
        quote: {
          ...getMockQuote({ srcChainId: 42161, destChainId: 42161 }),
          srcChainId: 42161,
          destChainId: 42161,
        },
        estimatedProcessingTimeInSeconds: 0,
        sentAmount: { amount: '1.234', valueInCurrency: '2.00', usd: '1.01' },
        toTokenAmount: {
          amount: '1.5',
          valueInCurrency: '2.9999',
          usd: '0.134214',
        },
        minToTokenAmount: {
          amount: '1.425',
          valueInCurrency: '2.85',
          usd: '0.127',
        },
        totalNetworkFee: {
          amount: '1.234',
          valueInCurrency: undefined,
          usd: undefined,
        },
        gasFee: {
          total: {
            amount: '1.234',
            valueInCurrency: undefined,
            usd: undefined,
          },
        },
        adjustedReturn: { valueInCurrency: undefined, usd: undefined },
        swapRate: '1.234',
        cost: { valueInCurrency: undefined, usd: undefined },
        trade: {
          from: '0xaccount1',
          to: '0xbridgeContract',
          value: '0x0',
          data: '0xdata',
          chainId: 42161,
          gasLimit: 21000,
        },
      };

      const mockTradeTxMeta = {
        id: EVM_TX_META_ID,
        hash: EVM_TRADE_HASH,
        status: TransactionStatus.submitted,
        type: TransactionType.swap,
        chainId: '0xa4b1',
        txParams: { from: '0xaccount1' } as unknown as TransactionParams,
      } as unknown as TransactionMeta;

      const registerSubmitTxHandlers = (rootMessenger: RootMessenger) => {
        rootMessenger.registerActionHandler(
          'BridgeController:stopPollingForQuotes',
          vi.fn(),
        );
        rootMessenger.registerActionHandler(
          'AccountsController:getAccountByAddress',
          (() => mockSelectedAccount) as never,
        );
        rootMessenger.registerActionHandler(
          'BridgeController:trackUnifiedSwapBridgeEvent',
          vi.fn(),
        );
        rootMessenger.registerActionHandler(
          'TransactionController:isAtomicBatchSupported',
          (() => []) as never,
        );
        rootMessenger.registerActionHandler(
          'NetworkController:findNetworkClientIdByChainId',
          () => 'networkClientId',
        );
        rootMessenger.registerActionHandler(
          'TransactionController:estimateGasFee',
          (async () => ({
            estimates: {
              type: GasFeeEstimateType.FeeMarket,
              high: {
                suggestedMaxFeePerGas: '0x1234',
                suggestedMaxPriorityFeePerGas: '0x5678',
              },
            },
          })) as never,
        );
        rootMessenger.registerActionHandler(
          'TransactionController:addTransaction',
          (() => ({
            transactionMeta: mockTradeTxMeta,
            result: Promise.resolve(EVM_TRADE_HASH),
          })) as never,
        );
        rootMessenger.registerActionHandler(
          'TransactionController:getState',
          (() => ({ transactions: [mockTradeTxMeta] })) as never,
        );
        rootMessenger.registerActionHandler(
          'AuthenticationController:getBearerToken',
          async () => 'auth-token',
        );
      };

      it('reports SUBMITTED at submission time, before any status event', async () => {
        await withController(
          { options: { isQuoteStatusManagerEnabled: () => true } },
          async ({ controller, rootMessenger }) => {
            registerSubmitTxHandlers(rootMessenger);

            const result = await rootMessenger.call(
              'BridgeStatusController:submitTx',
              {
                accountAddress: (mockEvmSwapQuoteResponse.trade as TxData).from,
                quoteResponses: [mockEvmSwapQuoteResponse],
                isStxEnabled: false,
              },
            );
            controller.stopAllPolling();

            // Reported during submission, without any transactionStatusUpdated event.
            expect(result.id).toBe(EVM_TX_META_ID);
            expect(
              controller.state.txHistory[EVM_TX_META_ID]
                .reportedSubmittedTxHash,
            ).toBe(EVM_TRADE_HASH);
            expect(
              Object.keys(controller.state.quoteUpdateStatusStore),
            ).toStrictEqual([`${EVM_QUOTE_ID}:${EVM_TRADE_HASH}`]);

            // A later submitted event for the same hash is a no-op.
            rootMessenger.publish(
              'TransactionController:transactionStatusUpdated',
              { transactionMeta: mockTradeTxMeta },
            );
            expect(
              Object.keys(controller.state.quoteUpdateStatusStore),
            ).toStrictEqual([`${EVM_QUOTE_ID}:${EVM_TRADE_HASH}`]);

            controller.resetState();
          },
        );
      });

      it('reports SUBMITTED again when the trade hash is replaced after submission', async () => {
        await withController(
          { options: { isQuoteStatusManagerEnabled: () => true } },
          async ({ controller, rootMessenger }) => {
            registerSubmitTxHandlers(rootMessenger);

            await rootMessenger.call('BridgeStatusController:submitTx', {
              accountAddress: (mockEvmSwapQuoteResponse.trade as TxData).from,
              quoteResponses: [mockEvmSwapQuoteResponse],
              isStxEnabled: false,
            });
            controller.stopAllPolling();

            const replacementHash = '0xevmReplacementSrcTxHash';
            rootMessenger.publish(
              'TransactionController:transactionStatusUpdated',
              {
                transactionMeta: { ...mockTradeTxMeta, hash: replacementHash },
              },
            );

            expect(mockTraceFn.mock.calls).toMatchInlineSnapshot(`
              [
                [
                  {
                    "data": {
                      "feature_id": "unified_swap_bridge",
                      "srcChainId": "eip155:42161",
                      "stxEnabled": false,
                    },
                    "name": "Swap Transaction Completed",
                    "tags": {
                      "feature": "swap",
                    },
                  },
                  [Function],
                ],
                [
                  {
                    "data": {
                      "feature_id": "unified_swap_bridge",
                      "srcChainId": "eip155:42161",
                      "stxEnabled": false,
                    },
                    "name": "Swap Transaction Approval Completed",
                    "tags": {
                      "feature": "swap",
                    },
                  },
                  [Function],
                ],
              ]
            `);
            expect(
              controller.state.txHistory[EVM_TX_META_ID]
                .reportedSubmittedTxHash,
            ).toBe(replacementHash);
            expect(
              Object.keys(controller.state.quoteUpdateStatusStore).sort(),
            ).toStrictEqual(
              [
                `${EVM_QUOTE_ID}:${EVM_TRADE_HASH}`,
                `${EVM_QUOTE_ID}:${replacementHash}`,
              ].sort(),
            );

            controller.resetState();
          },
        );
      });

      it('does not report SUBMITTED when the rekeyed history item is missing', async () => {
        await withController(
          { options: { isQuoteStatusManagerEnabled: () => true } },
          async ({ controller, rootMessenger }) => {
            registerSubmitTxHandlers(rootMessenger);

            // Simulate a rekey that finds no pre-submission history item: the
            // item is never moved to the trade-meta key, so the subsequent
            // `#reportSubmittedOnce` runs against a non-existent history item
            // and must bail out safely without reporting or throwing.
            vi.spyOn(historyUtils, 'rekeyHistoryItemInState').mockReturnValue(
              false,
            );

            await rootMessenger.call('BridgeStatusController:submitTx', {
              accountAddress: (mockEvmSwapQuoteResponse.trade as TxData).from,
              quoteResponses: [mockEvmSwapQuoteResponse],
              isStxEnabled: false,
            });
            controller.stopAllPolling();

            // Nothing was rekeyed onto the trade-meta id, so no submitted
            // status was reported for it.
            expect(controller.state.txHistory[EVM_TX_META_ID]).toBeUndefined();
            expect(controller.state.quoteUpdateStatusStore).toStrictEqual({});

            controller.resetState();
          },
        );
      });
    });

    describe('7702/nested batch sell', () => {
      const BATCH_TX_META_ID = 'batchTxMetaId';
      const BATCH_SRC_TX_HASH = '0xbatchSrcTxHash';
      const BATCH_QUOTE_1 = 'batch-quote-1';
      const BATCH_QUOTE_2 = 'batch-quote-2';
      const BATCH_KEY_1 = `${BATCH_QUOTE_1}:${BATCH_SRC_TX_HASH}`;
      const BATCH_KEY_2 = `${BATCH_QUOTE_2}:${BATCH_SRC_TX_HASH}`;

      /**
       * Builds a 7702/nested batch history: a parent item that lists its child
       * quotes via `quoteIds`, plus one child history item per quote. The
       * parent's `startTime` is left at the (old) mock default so startup
       * seeding is skipped and each test drives reporting via events.
       *
       * @returns The batch txHistory keyed by history id.
       */
      function buildBatchHistory(): Record<string, BridgeHistoryItem> {
        const parent = {
          ...MockTxHistory.getPending({
            txMetaId: BATCH_TX_META_ID,
            srcTxHash: BATCH_SRC_TX_HASH,
          })[BATCH_TX_META_ID],
          featureId: FeatureId.BATCH_SELL,
          // The parent reports its quotes via `quoteIds`, not its own quoteId.
          quoteId: undefined,
          quoteIds: ['batchChild1', 'batchChild2'],
        };
        const child1 = {
          ...MockTxHistory.getPending({
            txMetaId: 'batchChild1',
            srcTxHash: BATCH_SRC_TX_HASH,
          }).batchChild1,
          featureId: FeatureId.BATCH_SELL,
          txMetaId: undefined,
          quoteId: BATCH_QUOTE_1,
        };
        const child2 = {
          ...MockTxHistory.getPending({
            txMetaId: 'batchChild2',
            srcTxHash: BATCH_SRC_TX_HASH,
          }).batchChild2,
          featureId: FeatureId.BATCH_SELL,
          txMetaId: undefined,
          quoteId: BATCH_QUOTE_2,
        };
        return {
          [BATCH_TX_META_ID]: parent,
          batchChild1: child1,
          batchChild2: child2,
        };
      }

      const getBatchMessengerCall = () =>
        vi.fn((...args: unknown[]) => {
          const action = args[0] as string;
          if (action === 'TransactionController:getState') {
            return { transactions: [] };
          }
          if (action === 'AccountsController:getAccountByAddress') {
            return mockSelectedAccount;
          }
          return;
        });

      it('reports SUBMITTED for every quote in the batch under the shared tx hash', async () => {
        await withController(
          {
            options: {
              isQuoteStatusManagerEnabled: () => true,
              state: { txHistory: buildBatchHistory() },
            },
            mockMessengerCall: vi.fn(),
          },
          async ({ controller, rootMessenger }) => {
            rootMessenger.publish(
              'TransactionController:transactionStatusUpdated',
              {
                transactionMeta: {
                  chainId: CHAIN_IDS.ARBITRUM,
                  networkClientId: 'eth-id',
                  time: Date.now(),
                  txParams: {} as unknown as TransactionParams,
                  type: TransactionType.swap,
                  status: TransactionStatus.submitted,
                  id: BATCH_TX_META_ID,
                  hash: BATCH_SRC_TX_HASH,
                },
              },
            );

            // One entry is created per quote in the batch, all keyed by the
            // shared source tx hash.
            expect(
              Object.keys(controller.state.quoteUpdateStatusStore).sort(),
            ).toStrictEqual([BATCH_KEY_1, BATCH_KEY_2].sort());
            expect(
              controller.state.quoteUpdateStatusStore[BATCH_KEY_1].status,
            ).toBe(QuoteStatusState.Submitted);
            expect(
              controller.state.quoteUpdateStatusStore[BATCH_KEY_2].status,
            ).toBe(QuoteStatusState.Submitted);
            expect(
              controller.state.txHistory[BATCH_TX_META_ID]
                .reportedSubmittedTxHash,
            ).toBe(BATCH_SRC_TX_HASH);

            controller.resetState();
          },
        );
      });

      it('does not re-report the batch quotes on a repeat submitted event', async () => {
        await withController(
          {
            options: {
              isQuoteStatusManagerEnabled: () => true,
              state: { txHistory: buildBatchHistory() },
            },
            mockMessengerCall: vi.fn(),
          },
          async ({ controller, rootMessenger }) => {
            const submittedEvent = {
              transactionMeta: {
                chainId: CHAIN_IDS.ARBITRUM,
                networkClientId: 'eth-id',
                time: Date.now(),
                txParams: {} as unknown as TransactionParams,
                type: TransactionType.swap,
                status: TransactionStatus.submitted,
                id: BATCH_TX_META_ID,
                hash: BATCH_SRC_TX_HASH,
              },
            };

            rootMessenger.publish(
              'TransactionController:transactionStatusUpdated',
              submittedEvent,
            );
            rootMessenger.publish(
              'TransactionController:transactionStatusUpdated',
              submittedEvent,
            );

            // The already-reported guard keeps the store to exactly one entry
            // per quote despite the duplicate event.
            expect(
              Object.keys(controller.state.quoteUpdateStatusStore).sort(),
            ).toStrictEqual([BATCH_KEY_1, BATCH_KEY_2].sort());

            controller.resetState();
          },
        );
      });

      it('finalizes every quote in the batch as success when the batch confirms', async () => {
        await withController(
          {
            options: {
              isQuoteStatusManagerEnabled: () => true,
              state: { txHistory: buildBatchHistory() },
            },
            mockMessengerCall: getBatchMessengerCall(),
          },
          async ({ controller, rootMessenger }) => {
            // A confirmed batch reports SUBMITTED for each quote (via the nested
            // swap) and then finalizes them all under the shared txMetaId.
            rootMessenger.publish(
              'TransactionController:transactionStatusUpdated',
              {
                transactionMeta: {
                  chainId: CHAIN_IDS.ARBITRUM,
                  networkClientId: 'eth-id',
                  time: Date.now(),
                  txParams: {} as unknown as TransactionParams,
                  type: TransactionType.batch,
                  status: TransactionStatus.confirmed,
                  id: BATCH_TX_META_ID,
                  hash: BATCH_SRC_TX_HASH,
                  nestedTransactions: [{ type: TransactionType.swap }],
                },
              },
            );

            expect(
              Object.keys(controller.state.quoteUpdateStatusStore).sort(),
            ).toStrictEqual([BATCH_KEY_1, BATCH_KEY_2].sort());
            expect(
              controller.state.quoteUpdateStatusStore[BATCH_KEY_1].status,
            ).toBe(QuoteStatusState.FinalizedSuccess);
            expect(
              controller.state.quoteUpdateStatusStore[BATCH_KEY_2].status,
            ).toBe(QuoteStatusState.FinalizedSuccess);

            controller.resetState();
          },
        );
      });

      it('finalizes every quote in the batch as failure when the batch fails', async () => {
        await withController(
          {
            options: {
              isQuoteStatusManagerEnabled: () => true,
              state: { txHistory: buildBatchHistory() },
            },
            mockMessengerCall: getBatchMessengerCall(),
          },
          async ({ controller, rootMessenger }) => {
            // Report SUBMITTED for the batch quotes first (failure reporting does
            // not create entries on its own).
            rootMessenger.publish(
              'TransactionController:transactionStatusUpdated',
              {
                transactionMeta: {
                  chainId: CHAIN_IDS.ARBITRUM,
                  networkClientId: 'eth-id',
                  time: Date.now(),
                  txParams: {} as unknown as TransactionParams,
                  type: TransactionType.swap,
                  status: TransactionStatus.submitted,
                  id: BATCH_TX_META_ID,
                  hash: BATCH_SRC_TX_HASH,
                },
              },
            );

            rootMessenger.publish(
              'TransactionController:transactionStatusUpdated',
              {
                transactionMeta: {
                  chainId: CHAIN_IDS.ARBITRUM,
                  networkClientId: 'eth-id',
                  time: Date.now(),
                  txParams: {} as unknown as TransactionParams,
                  type: TransactionType.swap,
                  status: TransactionStatus.failed,
                  id: BATCH_TX_META_ID,
                  hash: BATCH_SRC_TX_HASH,
                },
              },
            );

            expect(
              controller.state.quoteUpdateStatusStore[BATCH_KEY_1].status,
            ).toBe(QuoteStatusState.FinalizedFailed);
            expect(
              controller.state.quoteUpdateStatusStore[BATCH_KEY_2].status,
            ).toBe(QuoteStatusState.FinalizedFailed);

            controller.resetState();
          },
        );
      });

      it('seeds a SUBMITTED entry for every batch quote from persisted history on startup', async () => {
        await withController(
          {
            options: {
              isQuoteStatusManagerEnabled: () => true,
              state: {
                txHistory: {
                  ...buildBatchHistory(),
                  // A recent startTime makes the parent eligible for backfill.
                  [BATCH_TX_META_ID]: {
                    ...buildBatchHistory()[BATCH_TX_META_ID],
                    startTime: Date.now(),
                  },
                },
              },
            },
            mockMessengerCall: getBatchMessengerCall(),
          },
          async ({ controller }) => {
            // Startup seeding replays reportSubmitted for each quote in the batch
            // without waiting for a transaction event.
            expect(
              Object.keys(controller.state.quoteUpdateStatusStore).sort(),
            ).toStrictEqual([BATCH_KEY_1, BATCH_KEY_2].sort());
            expect(
              controller.state.txHistory[BATCH_TX_META_ID]
                .reportedSubmittedTxHash,
            ).toBe(BATCH_SRC_TX_HASH);

            controller.resetState();
          },
        );
      });
    });

    describe('intent-based swaps', () => {
      const INTENT_TX_META_ID = 'intentTxMetaId1';
      const INTENT_SRC_TX_HASH = '0xintentSrcTxHash1';

      /**
       * Builds a history item for an intent-based order. The quote carries
       * `intent` data, which is what marks the trade as backend-tracked.
       *
       * @param startTime - When the trade started, used to decide whether
       * startup seeding considers the item.
       * @returns The intent txHistory keyed by history id.
       */
      function buildIntentHistory(
        startTime = 1729964825189,
      ): Record<string, BridgeHistoryItem> {
        const item = MockTxHistory.getPending({
          txMetaId: INTENT_TX_META_ID,
          srcTxHash: INTENT_SRC_TX_HASH,
          startTime,
        })[INTENT_TX_META_ID];

        return {
          [INTENT_TX_META_ID]: {
            ...item,
            quoteId: 'intent-quote-1',
            quote: {
              ...item.quote,
              intent: {
                protocol: 'cowswap',
                order: {
                  sellToken: '0x0000000000000000000000000000000000000001',
                  buyToken: '0x0000000000000000000000000000000000000002',
                  validTo: 1717027200,
                  appData: 'some-app-data',
                  appDataHash: '0xabcd',
                  feeAmount: '100',
                  kind: 'sell',
                  partiallyFillable: false,
                  sellAmount: '1000',
                },
                typedData: {
                  types: {},
                  primaryType: 'Order',
                  domain: {},
                  message: {},
                },
              },
            },
          },
        };
      }

      const getIntentMessengerCall = () =>
        vi.fn((...args: unknown[]) => {
          const action = args[0] as string;
          if (action === 'TransactionController:getState') {
            return { transactions: [] };
          }
          if (action === 'AuthenticationController:getBearerToken') {
            return Promise.resolve('auth-token');
          }
          return;
        });

      it.each([
        {
          description: 'submitted',
          status: TransactionStatus.submitted,
          type: TransactionType.swap,
        },
        {
          description: 'confirmed',
          status: TransactionStatus.confirmed,
          type: TransactionType.swap,
        },
        {
          description: 'failed',
          status: TransactionStatus.failed,
          type: TransactionType.swap,
        },
      ])(
        'does not report any quote status when the intent tx is $description',
        async ({ status, type }) => {
          const onQuoteStatusManagerError = vi.fn();

          await withController(
            {
              options: {
                isQuoteStatusManagerEnabled: () => true,
                onQuoteStatusManagerError,
                state: { txHistory: buildIntentHistory() },
              },
              mockMessengerCall: getIntentMessengerCall(),
            },
            async ({ controller, rootMessenger }) => {
              rootMessenger.publish(
                'TransactionController:transactionStatusUpdated',
                {
                  transactionMeta: {
                    chainId: CHAIN_IDS.ARBITRUM,
                    networkClientId: 'eth-id',
                    time: Date.now(),
                    txParams: {} as unknown as TransactionParams,
                    type,
                    status,
                    id: INTENT_TX_META_ID,
                    hash: INTENT_SRC_TX_HASH,
                  },
                },
              );

              // The backend owns the quote status of intent orders, so the
              // client neither creates a tracking entry nor marks the history
              // item as reported.
              expect(controller.state.quoteUpdateStatusStore).toStrictEqual({});
              expect(
                controller.state.txHistory[INTENT_TX_META_ID]
                  .reportedSubmittedTxHash,
              ).toBeUndefined();
              // Finalizing an untracked quote surfaces a "entry was not found"
              // error, so silence here proves finalization was never attempted.
              expect(onQuoteStatusManagerError).not.toHaveBeenCalled();
            },
          );
        },
      );

      it('does not seed a quote status entry for an intent order on startup', async () => {
        await withController(
          {
            options: {
              isQuoteStatusManagerEnabled: () => true,
              state: { txHistory: buildIntentHistory(Date.now()) },
            },
            mockMessengerCall: getIntentMessengerCall(),
          },
          async ({ controller }) => {
            expect(controller.state.quoteUpdateStatusStore).toStrictEqual({});
            expect(
              controller.state.txHistory[INTENT_TX_META_ID]
                .reportedSubmittedTxHash,
            ).toBeUndefined();
          },
        );
      });
    });
  });

  describe('seeding quote status entries from history on startup', () => {
    let fetchSpy: MockInstance;

    beforeEach(() => {
      vi.useFakeTimers();
      // Keep the quote-status update request in-flight so the manager never
      // resolves and mutates state after the assertions/teardown.
      fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockReturnValue(new Promise(() => undefined));
    });

    afterEach(() => {
      fetchSpy.mockRestore();
      vi.clearAllTimers();
      vi.useRealTimers();
    });

    const getSeedMessengerCall = (transactions: TransactionMeta[] = []) =>
      vi.fn((...args: unknown[]) => {
        const actionType = args[0] as string;
        if (actionType === 'TransactionController:getState') {
          return { transactions };
        }
        if (actionType === 'AuthenticationController:getBearerToken') {
          return Promise.resolve('auth-token');
        }
        return;
      });

    const getSeedHistoryItem = ({
      txMetaId,
      quoteId,
      srcTxHash,
      startTime,
      reportedSubmittedTxHash,
    }: {
      txMetaId: string;
      quoteId?: string;
      srcTxHash?: string;
      startTime: number;
      reportedSubmittedTxHash?: string;
    }): BridgeHistoryItem => ({
      ...MockTxHistory.getPending({
        txMetaId,
        srcTxHash: srcTxHash ?? 'undefined',
        startTime,
      })[txMetaId],
      quoteId,
      ...(reportedSubmittedTxHash ? { reportedSubmittedTxHash } : {}),
    });

    it('seeds a missing quote status entry from a recent history item', async () => {
      await withController(
        {
          options: {
            isQuoteStatusManagerEnabled: () => true,
            state: {
              txHistory: {
                seedTx1: getSeedHistoryItem({
                  txMetaId: 'seedTx1',
                  quoteId: 'seed-quote-1',
                  srcTxHash: '0xseedHash1',
                  startTime: Date.now(),
                }),
              },
            },
          },
          mockMessengerCall: getSeedMessengerCall(),
        },
        async ({ controller }) => {
          expect(
            controller.state.txHistory.seedTx1.reportedSubmittedTxHash,
          ).toBe('0xseedHash1');
          expect(
            Object.keys(controller.state.quoteUpdateStatusStore),
          ).toStrictEqual(['seed-quote-1:0xseedHash1']);

          controller.resetState();
        },
      );
    });

    it('falls back to the transaction hash when the history item has no source hash', async () => {
      const txMeta = {
        id: 'seedTx2',
        hash: '0xfallbackHash2',
        status: TransactionStatus.submitted,
        type: TransactionType.bridge,
        chainId: numberToHex(42161),
        txParams: {} as unknown as TransactionParams,
      } as unknown as TransactionMeta;

      await withController(
        {
          options: {
            isQuoteStatusManagerEnabled: () => true,
            state: {
              txHistory: {
                seedTx2: getSeedHistoryItem({
                  txMetaId: 'seedTx2',
                  quoteId: 'seed-quote-2',
                  srcTxHash: 'undefined',
                  startTime: Date.now(),
                }),
              },
            },
          },
          mockMessengerCall: getSeedMessengerCall([txMeta]),
        },
        async ({ controller }) => {
          expect(
            Object.keys(controller.state.quoteUpdateStatusStore),
          ).toStrictEqual(['seed-quote-2:0xfallbackHash2']);

          controller.resetState();
        },
      );
    });

    it('skips history items older than the backfill window', async () => {
      await withController(
        {
          options: {
            isQuoteStatusManagerEnabled: () => true,
            state: {
              txHistory: {
                seedTx3: getSeedHistoryItem({
                  txMetaId: 'seedTx3',
                  quoteId: 'seed-quote-3',
                  srcTxHash: '0xseedHash3',
                  startTime:
                    Date.now() - QUOTE_STATUS_BACKFILL_WINDOW_MS - 1000,
                }),
              },
            },
          },
          mockMessengerCall: getSeedMessengerCall(),
        },
        async ({ controller }) => {
          expect(controller.state.quoteUpdateStatusStore).toStrictEqual({});
          expect(
            controller.state.txHistory.seedTx3.reportedSubmittedTxHash,
          ).toBeUndefined();
        },
      );
    });

    it('skips history items without a quoteId', async () => {
      await withController(
        {
          options: {
            isQuoteStatusManagerEnabled: () => true,
            state: {
              txHistory: {
                seedTx4: getSeedHistoryItem({
                  txMetaId: 'seedTx4',
                  srcTxHash: '0xseedHash4',
                  startTime: Date.now(),
                }),
              },
            },
          },
          mockMessengerCall: getSeedMessengerCall(),
        },
        async ({ controller }) => {
          expect(controller.state.quoteUpdateStatusStore).toStrictEqual({});
        },
      );
    });

    it('skips history items without a txMetaId', async () => {
      await withController(
        {
          options: {
            isQuoteStatusManagerEnabled: () => true,
            state: {
              txHistory: {
                seedTx5: {
                  ...getSeedHistoryItem({
                    txMetaId: 'seedTx5',
                    quoteId: 'seed-quote-5',
                    srcTxHash: '0xseedHash5',
                    startTime: Date.now(),
                  }),
                  txMetaId: undefined,
                },
              },
            },
          },
          mockMessengerCall: getSeedMessengerCall(),
        },
        async ({ controller }) => {
          expect(controller.state.quoteUpdateStatusStore).toStrictEqual({});
        },
      );
    });

    it('skips when neither the history item nor the transaction has a source hash', async () => {
      await withController(
        {
          options: {
            isQuoteStatusManagerEnabled: () => true,
            state: {
              txHistory: {
                seedTx6: getSeedHistoryItem({
                  txMetaId: 'seedTx6',
                  quoteId: 'seed-quote-6',
                  srcTxHash: 'undefined',
                  startTime: Date.now(),
                }),
              },
            },
          },
          mockMessengerCall: getSeedMessengerCall([]),
        },
        async ({ controller }) => {
          expect(controller.state.quoteUpdateStatusStore).toStrictEqual({});
        },
      );
    });

    it('does not re-seed an entry that was already reported', async () => {
      await withController(
        {
          options: {
            isQuoteStatusManagerEnabled: () => true,
            state: {
              txHistory: {
                seedTx7: getSeedHistoryItem({
                  txMetaId: 'seedTx7',
                  quoteId: 'seed-quote-7',
                  srcTxHash: '0xseedHash7',
                  startTime: Date.now(),
                  reportedSubmittedTxHash: '0xseedHash7',
                }),
              },
            },
          },
          mockMessengerCall: getSeedMessengerCall(),
        },
        async ({ controller }) => {
          expect(controller.state.quoteUpdateStatusStore).toStrictEqual({});
        },
      );
    });

    it('does not seed when the quote status manager is disabled', async () => {
      await withController(
        {
          options: {
            isQuoteStatusManagerEnabled: () => false,
            state: {
              txHistory: {
                seedTx8: getSeedHistoryItem({
                  txMetaId: 'seedTx8',
                  quoteId: 'seed-quote-8',
                  srcTxHash: '0xseedHash8',
                  startTime: Date.now(),
                }),
              },
            },
          },
          mockMessengerCall: getSeedMessengerCall(),
        },
        async ({ controller }) => {
          expect(controller.state.quoteUpdateStatusStore).toStrictEqual({});
          // The guard must not persist `reportedSubmittedTxHash`: doing so
          // would mark the history item as already reported even though no
          // store entry or backend update was ever created, so it could never
          // be seeded once the manager is re-enabled.
          expect(
            controller.state.txHistory.seedTx8.reportedSubmittedTxHash,
          ).toBeUndefined();
        },
      );
    });
  });

  describe('metadata', () => {
    it('includes expected state in debug snapshots', async () => {
      await withController(async ({ controller }) => {
        expect(
          deriveStateFromMetadata(
            controller.state,
            controller.metadata,
            'includeInDebugSnapshot',
          ),
        ).toMatchInlineSnapshot(`{}`);
      });
    });

    it('includes expected state in state logs', async () => {
      await withController(async ({ controller }) => {
        expect(
          deriveStateFromMetadata(
            controller.state,
            controller.metadata,
            'includeInStateLogs',
          ),
        ).toMatchInlineSnapshot(`
          {
            "txHistory": {},
          }
        `);
      });
    });

    it('persists expected state', async () => {
      await withController(async ({ controller }) => {
        expect(
          deriveStateFromMetadata(
            controller.state,
            controller.metadata,
            'persist',
          ),
        ).toMatchInlineSnapshot(`
          {
            "quoteUpdateStatusStore": {},
            "txHistory": {},
          }
        `);
      });
    });

    it('exposes expected state to UI', async () => {
      await withController(async ({ controller }) => {
        expect(
          deriveStateFromMetadata(
            controller.state,
            controller.metadata,
            'usedInUi',
          ),
        ).toMatchInlineSnapshot(`
          {
            "txHistory": {},
          }
        `);
      });
    });
  });
});
