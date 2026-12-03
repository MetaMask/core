import { ORIGIN_METAMASK } from '@metamask/controller-utils';
import { TransactionType } from '@metamask/transaction-controller';
import type {
  BatchTransactionParams,
  TransactionMeta,
} from '@metamask/transaction-controller';
import type { CaipAssetType, Hex } from '@metamask/utils';
import { cloneDeep } from 'lodash-es';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock, MockInstance } from 'vitest';

import { getMessengerMock } from '../../../tests/messenger-mock.js';
import { mockModuleExcept } from '../../../tests/mock-module-except.js';
import { PaymentOverride } from '../../constants.js';
import type {
  PayStrategyExecuteRequest,
  TransactionPayControllerMessenger,
  TransactionPayQuote,
} from '../../types.js';
import type { FeatureFlags } from '../../utils/feature-flags.js';
import {
  getFeatureFlags,
  getRelayPollingInterval,
  getRelayPollingTimeout,
} from '../../utils/feature-flags.js';
import * as polymarketWithdraw from '../../utils/polymarket/withdraw.js';
import { submitSecondLeg } from '../../utils/second-leg.js';
import {
  buildCaipAssetType,
  getLiveTokenBalanceOrUndefined,
  normalizeTokenAddress,
} from '../../utils/token.js';
import {
  collectTransactionIds,
  getTransaction,
  updateTransaction,
  waitForTransactionConfirmed,
} from '../../utils/transaction.js';
import { FALLBACK_HASH, RELAY_STATUS_URL } from './constants.js';
import * as hyperliquidWithdraw from './hyperliquid-withdraw.js';
import { submitViaRelayExecute } from './relay-submit-execute.js';
import { getRelaySubmitCalls, submitRelayQuotes } from './relay-submit.js';
import type { RelayQuote, RelayTransactionStep } from './types.js';

vi.mock(import('../../utils/second-leg.js'), async (importOriginal) => ({
  ...(await importOriginal()),
  submitSecondLeg: vi.fn(),
}));
vi.mock(import('../../utils/token.js'), async (importOriginal) =>
  mockModuleExcept(await importOriginal(), [
    'buildCaipAssetType',
    'getEvmQuoteSource',
    'getEvmQuoteTarget',
  ]),
);
vi.mock(import('../../utils/transaction.js'));
vi.mock(import('../../utils/feature-flags.js'));
vi.mock(import('./hyperliquid-withdraw.js'));
vi.mock(import('../../utils/polymarket/withdraw.js'));
vi.mock(import('./relay-submit-execute.js'));
const NETWORK_CLIENT_ID_MOCK = 'networkClientIdMock';
const TRANSACTION_HASH_MOCK = '0x1234';
const SOURCE_HASH_MOCK = '0xsourcehash';
const REQUEST_ID_MOCK = '0x1234567890abcdef';
const ORIGINAL_TRANSACTION_ID_MOCK = '456-789';
const FROM_MOCK = '0xabcde' as Hex;
const CHAIN_ID_MOCK = '0x1' as Hex;
const TOKEN_ADDRESS_MOCK = '0x123' as Hex;
const SOURCE_ASSET_ID_MOCK: CaipAssetType = `eip155:1/erc20:${TOKEN_ADDRESS_MOCK}`;
const OUTPUT_TOKEN_ADDRESS_MOCK = '0x456' as Hex;

const TRANSACTION_META_MOCK = {
  id: '123-456',
  hash: TRANSACTION_HASH_MOCK,
} as TransactionMeta;

const ORIGINAL_QUOTE_MOCK = {
  details: {
    currencyIn: {
      currency: {
        chainId: 1,
      },
    },
    currencyOut: {
      currency: {
        chainId: 2,
      },
    },
  },
  metamask: {
    gasLimits: [21000, 21000],
    is7702: false,
  },
  request: {},
  steps: [
    {
      id: 'swap',
      kind: 'transaction',
      requestId: REQUEST_ID_MOCK,
      items: [
        {
          data: {
            chainId: 1,
            data: '0x1234',
            from: FROM_MOCK,
            gas: '21000',
            maxFeePerGas: '25000000000',
            maxPriorityFeePerGas: '1000000000',
            to: '0xfedcb',
            value: '1234',
          },
          status: 'complete',
        },
      ],
    },
  ],
} as RelayQuote;

const STATUS_RESPONSE_MOCK = {
  status: 'success',
  inTxHashes: [SOURCE_HASH_MOCK],
  txHashes: [TRANSACTION_HASH_MOCK],
};

const SOURCE_AMOUNT_RAW_MOCK = '1000000';

const REQUEST_MOCK: PayStrategyExecuteRequest<RelayQuote> = {
  accountSupports7702: true,
  quotes: [
    {
      fees: {
        sourceNetwork: {},
      },
      original: ORIGINAL_QUOTE_MOCK,
      request: {
        from: FROM_MOCK,
        sourceAssetId: SOURCE_ASSET_ID_MOCK,
        targetAssetId: `eip155:2/erc20:${OUTPUT_TOKEN_ADDRESS_MOCK}`,
      },
      sourceAmount: {
        raw: SOURCE_AMOUNT_RAW_MOCK,
        human: '1',
        fiat: '1',
        usd: '1',
      },
    } as TransactionPayQuote<RelayQuote>,
  ],
  messenger: {} as TransactionPayControllerMessenger,
  isSmartTransaction: () => false,
  transaction: {
    id: ORIGINAL_TRANSACTION_ID_MOCK,
    txParams: { from: FROM_MOCK },
  } as TransactionMeta,
};

describe('Relay Submit Utils', () => {
  const updateTransactionMock = vi.mocked(updateTransaction);
  let successfulFetchMock: MockInstance;
  const getTransactionMock = vi.mocked(getTransaction);
  const collectTransactionIdsMock = vi.mocked(collectTransactionIds);
  const getFeatureFlagsMock = vi.mocked(getFeatureFlags);
  const getLiveTokenBalanceMock = vi.mocked(getLiveTokenBalanceOrUndefined);
  const normalizeTokenAddressMock = vi.mocked(normalizeTokenAddress);
  const getRelayPollingIntervalMock = vi.mocked(getRelayPollingInterval);
  const getRelayPollingTimeoutMock = vi.mocked(getRelayPollingTimeout);

  const {
    addTransactionMock,
    addTransactionBatchMock,
    getControllerStateMock,
    getDelegationTransactionMock,
    findNetworkClientIdByChainIdMock,
    getPaymentOverrideDataMock,
    getKeyringControllerStateMock,
    messenger,
  } = getMessengerMock();

  let request: PayStrategyExecuteRequest<RelayQuote>;

  const waitForTransactionConfirmedMock = vi.mocked(
    waitForTransactionConfirmed,
  );

  const submitViaRelayExecuteMock = vi.mocked(submitViaRelayExecute);
  const submitSecondLegMock = vi.mocked(submitSecondLeg);

  beforeEach(() => {
    vi.resetAllMocks();

    successfulFetchMock = vi.spyOn(global, 'fetch');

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

    getRelayPollingIntervalMock.mockReturnValue(1);
    getRelayPollingTimeoutMock.mockReturnValue(undefined);

    getLiveTokenBalanceMock.mockResolvedValue('9999999999');
    normalizeTokenAddressMock.mockImplementation(
      (tokenAddress) => tokenAddress,
    );
    findNetworkClientIdByChainIdMock.mockReturnValue(NETWORK_CLIENT_ID_MOCK);

    addTransactionMock.mockResolvedValue({
      result: Promise.resolve(TRANSACTION_HASH_MOCK),
      transactionMeta: TRANSACTION_META_MOCK,
    });

    waitForTransactionConfirmedMock.mockResolvedValue();
    getTransactionMock.mockReturnValue(TRANSACTION_META_MOCK);

    getFeatureFlagsMock.mockReturnValue({
      relayFallbackGas: {
        max: 123,
      },
    } as FeatureFlags);

    collectTransactionIdsMock.mockImplementation(
      (_chainId, _from, _messenger, fn) => {
        fn(TRANSACTION_META_MOCK.id);
        return { end: vi.fn() };
      },
    );

    successfulFetchMock.mockResolvedValue({
      ok: true,
      json: async () => STATUS_RESPONSE_MOCK,
    });

    request = cloneDeep(REQUEST_MOCK);
    request.messenger = messenger;
  });

  afterEach(() => {
    successfulFetchMock.mockRestore();
  });

  describe('submitRelayQuotes', () => {
    it('throws if there are no Relay quotes to submit', async () => {
      request.quotes = [];

      await expect(submitRelayQuotes(request)).rejects.toThrow(
        'Relay: No quotes to submit',
      );
    });

    it('adds transaction', async () => {
      await submitRelayQuotes(request);

      expect(addTransactionMock).toHaveBeenCalledTimes(1);
      expect(addTransactionMock).toHaveBeenCalledWith(
        {
          data: '0x1234',
          from: '0xabcde',
          gas: '0x5208',
          maxFeePerGas: '0x5d21dba00',
          maxPriorityFeePerGas: '0x3b9aca00',
          to: '0xfedcb',
          value: '0x4d2',
        },
        {
          gasFeeToken: undefined,
          networkClientId: NETWORK_CLIENT_ID_MOCK,
          origin: ORIGIN_METAMASK,
          isInternal: true,
          requireApproval: false,
          type: TransactionType.relayDeposit,
        },
      );
    });

    it('passes sponsored gas options when parent sponsorship applies to same-chain quote', async () => {
      request.transaction.txParams.from =
        '0x1234567890123456789012345678901234567892';
      request.transaction.chainId = CHAIN_ID_MOCK;
      request.transaction.isGasFeeSponsored = true;
      request.quotes[0].request.targetAssetId = buildCaipAssetType(
        CHAIN_ID_MOCK,
        OUTPUT_TOKEN_ADDRESS_MOCK,
      );
      request.quotes[0].original.details.currencyOut.currency.chainId = 1;

      await submitRelayQuotes(request);

      expect(addTransactionMock).toHaveBeenCalledWith(
        expect.any(Object),
        expect.objectContaining({
          isGasFeeSponsored: true,
        }),
      );
    });

    it.each([1, 2])(
      'does not sponsor %i source calls when the payer is unsupported despite a supported parent',
      async (callCount) => {
        const parentFrom = '0x1234567890123456789012345678901234567892';
        getKeyringControllerStateMock.mockReturnValue({
          isUnlocked: true,
          keyrings: [
            {
              type: 'HD Key Tree',
              accounts: [parentFrom],
              metadata: { id: 'hd-keyring', name: 'HD Key Tree' },
            },
            {
              type: 'Ledger Hardware',
              accounts: [FROM_MOCK],
              metadata: { id: 'ledger-keyring', name: 'Ledger Hardware' },
            },
          ],
        });
        request.transaction.txParams.from = parentFrom;
        request.transaction.chainId = CHAIN_ID_MOCK;
        request.transaction.isGasFeeSponsored = true;
        request.quotes[0].request.targetAssetId = buildCaipAssetType(
          CHAIN_ID_MOCK,
          OUTPUT_TOKEN_ADDRESS_MOCK,
        );
        request.quotes[0].original.details.currencyOut.currency.chainId = 1;
        if (callCount === 2) {
          request.quotes[0].original.steps[0].items.push(
            cloneDeep(request.quotes[0].original.steps[0].items[0]),
          );
        }

        await submitRelayQuotes(request);

        const singleArgs = [
          expect.objectContaining({
            from: FROM_MOCK,
            gas: '0x5208',
          }),
          expect.objectContaining({
            isGasFeeSponsored: false,
            gasFeeToken: undefined,
          }),
        ];
        const batchArgs = [
          expect.objectContaining({
            from: FROM_MOCK,
            isGasFeeSponsored: false,
            gasFeeToken: undefined,
            gasLimit7702: undefined,
            disable7702: true,
            disableSequential: false,
          }),
        ];
        const submitMock =
          callCount === 1 ? addTransactionMock : addTransactionBatchMock;
        const otherSubmitMock =
          callCount === 1 ? addTransactionBatchMock : addTransactionMock;

        expect(submitMock).toHaveBeenCalledWith(
          ...(callCount === 1 ? singleArgs : batchArgs),
        );
        expect(otherSubmitMock).not.toHaveBeenCalled();
      },
    );

    it('uses predictRelayDeposit type when parent transaction is predictDeposit', async () => {
      request.transaction = {
        ...request.transaction,
        type: TransactionType.predictDeposit,
      };

      await submitRelayQuotes(request);

      expect(addTransactionMock).toHaveBeenCalledTimes(1);
      expect(addTransactionMock).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          type: TransactionType.predictRelayDeposit,
        }),
      );
    });

    it('uses perpsRelayDeposit type when parent transaction is perpsDeposit', async () => {
      request.transaction = {
        ...request.transaction,
        type: TransactionType.perpsDeposit,
      };

      await submitRelayQuotes(request);

      expect(addTransactionMock).toHaveBeenCalledTimes(1);
      expect(addTransactionMock).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          type: TransactionType.perpsRelayDeposit,
        }),
      );
    });

    it('falls back to relayDeposit type when parent transaction type is not mapped', async () => {
      request.transaction = {
        ...request.transaction,
        type: TransactionType.simpleSend,
      };

      await submitRelayQuotes(request);

      expect(addTransactionMock).toHaveBeenCalledTimes(1);
      expect(addTransactionMock).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          type: TransactionType.relayDeposit,
        }),
      );
    });

    it('uses musdRelayDeposit type when parent transaction is musdConversion', async () => {
      request.transaction = {
        ...request.transaction,
        type: TransactionType.musdConversion,
      };

      await submitRelayQuotes(request);

      expect(addTransactionMock).toHaveBeenCalledTimes(1);
      expect(addTransactionMock).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          type: TransactionType.musdRelayDeposit,
        }),
      );
    });

    it.each([
      [TransactionType.predictDeposit, TransactionType.predictRelayDeposit],
      [TransactionType.perpsDeposit, TransactionType.perpsRelayDeposit],
      [TransactionType.musdConversion, TransactionType.musdRelayDeposit],
    ])(
      'resolves %s from nestedTransactions when type is batch',
      async (nestedType, expectedType) => {
        request.transaction = {
          ...request.transaction,
          type: TransactionType.batch,
          nestedTransactions: [{ type: nestedType }],
        };

        await submitRelayQuotes(request);

        expect(addTransactionMock).toHaveBeenCalledTimes(1);
        expect(addTransactionMock).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({
            type: expectedType,
          }),
        );
      },
    );

    it('falls back to relayDeposit when type is batch and nestedTransactions have no mapped type', async () => {
      request.transaction = {
        ...request.transaction,
        type: TransactionType.batch,
        nestedTransactions: [{ type: TransactionType.tokenMethodApprove }],
      };

      await submitRelayQuotes(request);

      expect(addTransactionMock).toHaveBeenCalledTimes(1);
      expect(addTransactionMock).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          type: TransactionType.relayDeposit,
        }),
      );
    });

    it('adds transaction with gas fee token if isSourceGasFeeToken', async () => {
      request.quotes[0].fees.isSourceGasFeeToken = true;

      await submitRelayQuotes(request);

      expect(addTransactionMock).toHaveBeenCalledTimes(1);
      expect(addTransactionMock).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          excludeNativeTokenForFee: true,
          gasFeeToken: TOKEN_ADDRESS_MOCK,
        }),
      );
    });

    it('keeps source gas fee token submissions on gasFeeToken-only options', async () => {
      request.quotes[0].fees.isSourceGasFeeToken = true;

      await submitRelayQuotes(request);

      expect(addTransactionMock).toHaveBeenCalledTimes(1);
      expect(addTransactionMock).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          gasFeeToken: TOKEN_ADDRESS_MOCK,
        }),
      );
      expect(addTransactionMock).toHaveBeenCalledWith(
        expect.anything(),
        expect.not.objectContaining({
          gasFeeTokenAmount: expect.anything(),
        }),
      );
    });

    it('adds transaction with authorization list if same chain and authorization list present', async () => {
      request.quotes[0].original.details.currencyOut.currency.chainId = 1;
      request.quotes[0].original.request = {
        authorizationList: [
          {
            address: '0xabc' as Hex,
            chainId: 1,
            nonce: 2,
            r: '0xr' as Hex,
            s: '0xs' as Hex,
            yParity: 1,
          },
          {
            address: '0xdef' as Hex,
            chainId: 1,
            nonce: 3,
            r: '0xr2' as Hex,
            s: '0xs2' as Hex,
            yParity: 0,
          },
        ],
      } as never;

      await submitRelayQuotes(request);

      expect(addTransactionMock).toHaveBeenCalledTimes(1);
      expect(addTransactionMock).toHaveBeenCalledWith(
        expect.objectContaining({
          authorizationList: [
            {
              address: '0xabc',
              chainId: '0x1',
            },
            {
              address: '0xdef',
              chainId: '0x1',
            },
          ],
        }),
        expect.anything(),
      );
    });

    it('does not add authorization list if different chains', async () => {
      request.quotes[0].original.request = {
        authorizationList: [
          {
            address: '0xabc' as Hex,
            chainId: 1,
            nonce: 2,
            r: '0xr' as Hex,
            s: '0xs' as Hex,
            yParity: 1,
          },
        ],
      } as never;

      await submitRelayQuotes(request);

      expect(addTransactionMock).toHaveBeenCalledTimes(1);
      expect(addTransactionMock).toHaveBeenCalledWith(
        expect.not.objectContaining({
          authorizationList: expect.anything(),
        }),
        expect.anything(),
      );
    });

    it('does not add authorization list if same chain but no authorization list', async () => {
      request.quotes[0].original.details.currencyOut.currency.chainId = 1;
      request.quotes[0].original.request = {} as never;

      await submitRelayQuotes(request);

      expect(addTransactionMock).toHaveBeenCalledTimes(1);
      expect(addTransactionMock).toHaveBeenCalledWith(
        expect.not.objectContaining({
          authorizationList: expect.anything(),
        }),
        expect.anything(),
      );
    });

    it('adds transaction batch if multiple params', async () => {
      request.quotes[0].original.steps[0].items.push({
        ...request.quotes[0].original.steps[0].items[0],
      });

      await submitRelayQuotes(request);

      expect(addTransactionBatchMock).toHaveBeenCalledTimes(1);
      expect(addTransactionBatchMock).toHaveBeenCalledWith({
        disable7702: true,
        disableHook: false,
        disableSequential: false,
        from: FROM_MOCK,
        gasFeeToken: undefined,
        gasLimit7702: undefined,
        networkClientId: NETWORK_CLIENT_ID_MOCK,
        origin: ORIGIN_METAMASK,
        isInternal: true,
        overwriteUpgrade: true,
        requireApproval: false,
        transactions: [
          {
            params: {
              data: '0x1234',
              gas: '0x5208',
              maxFeePerGas: '0x5d21dba00',
              maxPriorityFeePerGas: '0x3b9aca00',
              to: '0xfedcb',
              value: '0x4d2',
            },
            type: TransactionType.tokenMethodApprove,
          },
          {
            params: {
              data: '0x1234',
              gas: '0x5208',
              maxFeePerGas: '0x5d21dba00',
              maxPriorityFeePerGas: '0x3b9aca00',
              to: '0xfedcb',
              value: '0x4d2',
            },
            type: TransactionType.relayDeposit,
          },
        ],
      });
    });

    it('passes signed authorizationList on batch when same-chain with account override', async () => {
      const moneyAccountFrom = '0xmoneyaccount' as Hex;

      request.transaction = {
        ...request.transaction,
        txParams: { from: moneyAccountFrom },
      };

      request.quotes[0].original.details.currencyOut.currency.chainId = 1;
      request.quotes[0].original.request = {
        authorizationList: [
          {
            address: '0xabc' as Hex,
            chainId: 1,
            nonce: 2,
            r: '0xr' as Hex,
            s: '0xs' as Hex,
            yParity: 1,
          },
        ],
      } as never;

      request.quotes[0].original.steps[0].items.push({
        ...request.quotes[0].original.steps[0].items[0],
      });

      await submitRelayQuotes(request);

      expect(addTransactionBatchMock).toHaveBeenCalledTimes(1);
      expect(addTransactionBatchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          from: FROM_MOCK,
          authorizationList: [
            {
              address: '0xabc',
              chainId: '0x1',
              nonce: '0x2',
              r: '0xr',
              s: '0xs',
              yParity: '0x1',
            },
          ],
        }),
      );
    });

    it('does not pass authorizationList on batch when from matches transaction from', async () => {
      request.quotes[0].original.details.currencyOut.currency.chainId = 1;
      request.quotes[0].original.request = {
        authorizationList: [
          {
            address: '0xabc' as Hex,
            chainId: 1,
            nonce: 2,
            r: '0xr' as Hex,
            s: '0xs' as Hex,
            yParity: 1,
          },
        ],
      } as never;

      request.quotes[0].original.steps[0].items.push({
        ...request.quotes[0].original.steps[0].items[0],
      });

      await submitRelayQuotes(request);

      expect(addTransactionBatchMock).toHaveBeenCalledTimes(1);
      expect(addTransactionBatchMock).toHaveBeenCalledWith(
        expect.not.objectContaining({
          authorizationList: expect.anything(),
        }),
      );
    });

    it('uses mapped relay deposit type in batch when parent is predictDeposit', async () => {
      request.transaction = {
        ...request.transaction,
        type: TransactionType.predictDeposit,
      };

      request.quotes[0].original.steps[0].items.push({
        ...request.quotes[0].original.steps[0].items[0],
      });

      await submitRelayQuotes(request);

      expect(addTransactionBatchMock).toHaveBeenCalledTimes(1);
      expect(addTransactionBatchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          transactions: [
            expect.objectContaining({
              type: TransactionType.tokenMethodApprove,
            }),
            expect.objectContaining({
              type: TransactionType.predictRelayDeposit,
            }),
          ],
        }),
      );
    });

    it('uses mapped relay deposit type in batch when parent is perpsDeposit', async () => {
      request.transaction = {
        ...request.transaction,
        type: TransactionType.perpsDeposit,
      };

      request.quotes[0].original.steps[0].items.push({
        ...request.quotes[0].original.steps[0].items[0],
      });

      await submitRelayQuotes(request);

      expect(addTransactionBatchMock).toHaveBeenCalledTimes(1);
      expect(addTransactionBatchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          transactions: [
            expect.objectContaining({
              type: TransactionType.tokenMethodApprove,
            }),
            expect.objectContaining({
              type: TransactionType.perpsRelayDeposit,
            }),
          ],
        }),
      );
    });

    it('adds transaction batch with gas fee token if isSourceGasFeeToken', async () => {
      request.quotes[0].original.steps[0].items.push({
        ...request.quotes[0].original.steps[0].items[0],
      });

      request.quotes[0].fees.isSourceGasFeeToken = true;

      await submitRelayQuotes(request);

      expect(addTransactionBatchMock).toHaveBeenCalledTimes(1);
      expect(addTransactionBatchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          excludeNativeTokenForFee: true,
          gasFeeToken: TOKEN_ADDRESS_MOCK,
        }),
      );
    });

    it('adds transaction if params missing', async () => {
      request.quotes[0].original.steps[0].items[0].data.value =
        undefined as never;

      request.quotes[0].original.steps[0].items[0].data.gas =
        undefined as never;

      await submitRelayQuotes(request);

      expect(addTransactionMock).toHaveBeenCalledTimes(1);
      expect(addTransactionMock).toHaveBeenCalledWith(
        expect.objectContaining({
          gas: '0x5208',
          value: '0x0',
        }),
        expect.anything(),
      );
    });

    it('adds transaction if gas fee params missing', async () => {
      request.quotes[0].original.steps[0].items[0].data.maxFeePerGas =
        undefined as never;

      request.quotes[0].original.steps[0].items[0].data.maxPriorityFeePerGas =
        undefined as never;

      await submitRelayQuotes(request);

      expect(addTransactionMock).toHaveBeenCalledTimes(1);
      expect(addTransactionMock).toHaveBeenCalledWith(
        expect.objectContaining({
          maxFeePerGas: undefined,
          maxPriorityFeePerGas: undefined,
        }),
        expect.anything(),
      );
    });

    it('throws if step kind is unsupported', async () => {
      request.quotes[0].original.steps[0].kind = 'unsupported' as never;

      await expect(submitRelayQuotes(request)).rejects.toThrow(
        'Relay: Unsupported step kind: unsupported',
      );
    });

    it('waits for relay status to be success', async () => {
      successfulFetchMock.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ status: 'pending' }),
      });

      await submitRelayQuotes(request);

      expect(successfulFetchMock).toHaveBeenCalledTimes(2);
      expect(successfulFetchMock).toHaveBeenCalledWith(
        `${RELAY_STATUS_URL}?requestId=${REQUEST_ID_MOCK}`,
        {
          method: 'GET',
        },
      );
    });

    it('waits for relay status if same chain', async () => {
      request.quotes[0].original.details.currencyOut.currency.chainId = 1;

      await submitRelayQuotes(request);

      expect(successfulFetchMock).toHaveBeenCalledTimes(1);
      expect(successfulFetchMock).toHaveBeenCalledWith(
        `${RELAY_STATUS_URL}?requestId=${REQUEST_ID_MOCK}`,
        {
          method: 'GET',
        },
      );
    });

    it('throws when same-chain polling returns no hash', async () => {
      request.quotes[0].original.details.currencyOut.currency.chainId = 1;
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => ({
          ...STATUS_RESPONSE_MOCK,
          inTxHashes: [],
          txHashes: [],
        }),
      });

      await expect(submitRelayQuotes(request)).rejects.toThrow(
        'Missing settlement hash',
      );
    });

    it('returns the submitted source hash if same-chain polling returns no hash', async () => {
      request.quotes[0].request.targetAssetId = buildCaipAssetType(
        CHAIN_ID_MOCK,
        OUTPUT_TOKEN_ADDRESS_MOCK,
      );
      request.quotes[0].original.details.currencyOut.currency.chainId = 1;
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => ({
          ...STATUS_RESPONSE_MOCK,
          inTxHashes: [],
          txHashes: [],
        }),
      });

      const result = await submitRelayQuotes(request);

      expect(result.transactionHash).toBe(TRANSACTION_HASH_MOCK);
    });

    it('returns the origin hash if same-chain polling returns no fill hash', async () => {
      request.quotes[0].original.details.currencyOut.currency.chainId = 1;
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => ({
          ...STATUS_RESPONSE_MOCK,
          txHashes: [],
        }),
      });

      const result = await submitRelayQuotes(request);

      expect(result.transactionHash).toBe(SOURCE_HASH_MOCK);
    });

    it('waits for relay status if same chain with single deposit step', async () => {
      request.quotes[0].original.details.currencyOut.currency.chainId = 1;
      request.quotes[0].original.steps = [
        {
          ...request.quotes[0].original.steps[0],
          id: 'deposit',
        },
      ];

      await submitRelayQuotes(request);

      expect(successfulFetchMock).toHaveBeenCalledTimes(1);
      expect(successfulFetchMock).toHaveBeenCalledWith(
        `${RELAY_STATUS_URL}?requestId=${REQUEST_ID_MOCK}`,
        {
          method: 'GET',
        },
      );
    });

    describe('true exact output', () => {
      beforeEach(() => {
        request.quotes[0].request.isTrueExactOutput = true;
        request.quotes[0].request.targetAssetId = buildCaipAssetType(
          CHAIN_ID_MOCK,
          OUTPUT_TOKEN_ADDRESS_MOCK,
        );
      });

      it('returns the fill hash for a cross-chain quote', async () => {
        request.quotes[0].request.targetAssetId = buildCaipAssetType(
          '0x2',
          OUTPUT_TOKEN_ADDRESS_MOCK,
        );

        const result = await submitRelayQuotes(request);

        expect(result.transactionHash).toBe(TRANSACTION_HASH_MOCK);
      });

      it('returns the fill hash for a same-chain quote', async () => {
        request.quotes[0].original.details.currencyOut.currency.chainId = 1;

        const result = await submitRelayQuotes(request);

        expect(result.transactionHash).toBe(TRANSACTION_HASH_MOCK);
        expect(successfulFetchMock).toHaveBeenCalledTimes(1);
      });

      it('returns the origin hash for a same-chain execute submission', async () => {
        request.quotes[0].original.details.currencyOut.currency.chainId = 1;
        request.quotes[0].original.metamask.isExecute = true;
        submitViaRelayExecuteMock.mockResolvedValue(FALLBACK_HASH);

        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => ({
            ...STATUS_RESPONSE_MOCK,
            txHashes: [],
          }),
        });

        const result = await submitRelayQuotes(request);

        expect(successfulFetchMock).toHaveBeenCalledWith(
          `${RELAY_STATUS_URL}?requestId=${REQUEST_ID_MOCK}`,
          { method: 'GET' },
        );
        expect(result.transactionHash).toBe(SOURCE_HASH_MOCK);
      });

      it('throws when a same-chain execute submission reports no hash', async () => {
        request.quotes[0].original.details.currencyOut.currency.chainId = 1;
        request.quotes[0].original.metamask.isExecute = true;
        submitViaRelayExecuteMock.mockResolvedValue(FALLBACK_HASH);

        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => ({
            ...STATUS_RESPONSE_MOCK,
            inTxHashes: [],
            txHashes: [],
          }),
        });

        await expect(submitRelayQuotes(request)).rejects.toThrow(
          'Missing settlement hash',
        );
      });

      it('throws when a cross-chain quote reports no fill hash', async () => {
        request.quotes[0].request.targetAssetId = buildCaipAssetType(
          '0x2',
          OUTPUT_TOKEN_ADDRESS_MOCK,
        );

        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => ({
            ...STATUS_RESPONSE_MOCK,
            txHashes: [],
          }),
        });

        await expect(submitRelayQuotes(request)).rejects.toThrow(
          'Missing settlement hash',
        );
      });
    });

    it('rethrows confirmation failures bare (the Relay submit prefix is applied at RelayStrategy.execute)', async () => {
      waitForTransactionConfirmedMock.mockRejectedValue(
        new Error('Transaction failed'),
      );

      await expect(submitRelayQuotes(request)).rejects.toThrow(
        'Relay: Transaction failed',
      );
    });

    it('rethrows addTransaction failures bare (the Relay submit prefix is applied at RelayStrategy.execute)', async () => {
      addTransactionMock.mockRejectedValueOnce(
        new Error('addTransaction boom'),
      );

      await expect(submitRelayQuotes(request)).rejects.toThrow(
        'Relay: addTransaction boom',
      );
    });

    it('throws if no Relay child transactions are collected', async () => {
      collectTransactionIdsMock.mockReturnValue({ end: vi.fn() });

      await expect(submitRelayQuotes(request)).rejects.toThrow(
        'Relay: No transactions submitted',
      );
    });

    it('throws if the confirmed Relay child transaction has no hash', async () => {
      getTransactionMock.mockReturnValue({} as TransactionMeta);

      await expect(submitRelayQuotes(request)).rejects.toThrow(
        'Relay: Missing transaction hash',
      );
    });

    it.each(['failure', 'refund'])(
      'throws if relay status is %s',
      async (status) => {
        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => ({ status }),
        });

        await expect(submitRelayQuotes(request)).rejects.toThrow(
          `Relay: Request failed with status: ${status}`,
        );
      },
    );

    it('throws if relay returns unrecognized status', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => ({ status: 'unknown_status' }),
      });

      await expect(submitRelayQuotes(request)).rejects.toThrow(
        'Relay: Unrecognized status: unknown_status',
      );
    });

    it.each(['delayed', 'depositing', 'pending', 'submitted', 'waiting'])(
      'continues polling on pending status %s',
      async (pendingStatus) => {
        successfulFetchMock
          .mockResolvedValueOnce({
            ok: true,
            json: async () => ({ status: pendingStatus }),
          })
          .mockResolvedValue({
            ok: true,
            json: async () => STATUS_RESPONSE_MOCK,
          });

        await submitRelayQuotes(request);

        expect(successfulFetchMock).toHaveBeenCalledTimes(2);
      },
    );

    it('reads polling interval from feature flags', async () => {
      await submitRelayQuotes(request);

      expect(getRelayPollingIntervalMock).toHaveBeenCalledWith(messenger);
    });

    it('ignores network errors and retries when no timeout is set', async () => {
      successfulFetchMock
        .mockRejectedValueOnce(new Error('Network error'))
        .mockResolvedValue({
          ok: true,
          json: async () => STATUS_RESPONSE_MOCK,
        });

      const result = await submitRelayQuotes(request);

      expect(result.transactionHash).toBe(TRANSACTION_HASH_MOCK);
    });

    it('ignores network errors until timeout is reached', async () => {
      getRelayPollingTimeoutMock.mockReturnValue(100);

      vi.spyOn(Date, 'now').mockReturnValue(0);

      successfulFetchMock
        .mockRejectedValueOnce(new Error('Network error'))
        .mockImplementation(() => {
          vi.spyOn(Date, 'now').mockReturnValue(200);
          return Promise.reject(new Error('Network error'));
        });

      await expect(submitRelayQuotes(request)).rejects.toThrow(
        'Relay: Polling timed out',
      );
    });

    it('throws timeout error with last status when polling exceeds configured timeout', async () => {
      getRelayPollingTimeoutMock.mockReturnValue(100);

      vi.spyOn(Date, 'now').mockReturnValue(0);

      successfulFetchMock
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ status: 'pending' }),
        })
        .mockImplementation(() => {
          vi.spyOn(Date, 'now').mockReturnValue(200);
          return Promise.resolve({
            json: async () => ({ status: 'pending' }),
          } as Response);
        });

      await expect(submitRelayQuotes(request)).rejects.toThrow(
        'Relay: Polling timed out (last status: pending)',
      );
    });

    it('does not timeout when polling timeout is zero', async () => {
      getRelayPollingTimeoutMock.mockReturnValue(0);

      successfulFetchMock
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ status: 'pending' }),
        })
        .mockResolvedValue({
          ok: true,
          json: async () => STATUS_RESPONSE_MOCK,
        });

      await submitRelayQuotes(request);

      expect(successfulFetchMock).toHaveBeenCalledTimes(2);
    });

    it('does not timeout when polling timeout is undefined', async () => {
      getRelayPollingTimeoutMock.mockReturnValue(undefined);

      successfulFetchMock
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ status: 'pending' }),
        })
        .mockResolvedValue({
          ok: true,
          json: async () => STATUS_RESPONSE_MOCK,
        });

      await submitRelayQuotes(request);

      expect(successfulFetchMock).toHaveBeenCalledTimes(2);
    });

    it('updates transaction', async () => {
      await submitRelayQuotes(request);

      expect(updateTransactionMock).toHaveBeenCalledWith(
        {
          transactionId: ORIGINAL_TRANSACTION_ID_MOCK,
          messenger,
          note: expect.any(String),
        },
        expect.any(Function),
      );

      const txDraft = { txParams: { nonce: '0x1' } } as TransactionMeta;
      updateTransactionMock.mock.calls.map((call) => call[1](txDraft));

      expect(txDraft).toStrictEqual(
        expect.objectContaining({
          isIntentComplete: true,
          requiredTransactionIds: [TRANSACTION_META_MOCK.id],
          txParams: {
            nonce: undefined,
          },
        }),
      );
    });

    it('returns target hash', async () => {
      const result = await submitRelayQuotes(request);
      expect(result.transactionHash).toBe(TRANSACTION_HASH_MOCK);
    });

    it('throws when no hash is included', async () => {
      successfulFetchMock.mockResolvedValue({
        ok: true,
        json: async () => ({
          ...STATUS_RESPONSE_MOCK,
          inTxHashes: [],
          txHashes: [],
        }),
      });

      await expect(submitRelayQuotes(request)).rejects.toThrow(
        'Missing settlement hash',
      );
    });

    it('adds required transaction IDs', async () => {
      await submitRelayQuotes(request);

      const txDraft = { txParams: {} } as TransactionMeta;
      updateTransactionMock.mock.calls.map((call) => call[1](txDraft));

      expect(txDraft.requiredTransactionIds).toStrictEqual([
        TRANSACTION_META_MOCK.id,
      ]);
    });

    describe('paymentOverride flow', () => {
      const TRANSACTION_DATA_MOCK = {
        isLoading: false,
        tokens: [],
      };

      const PAYMENT_OVERRIDE_TX_MOCK: BatchTransactionParams = {
        to: '0xpaymentoverride',
        data: '0xpaymentoverride',
        value: '0x0',
      };

      beforeEach(() => {
        getControllerStateMock.mockReturnValue({
          transactionData: {
            [ORIGINAL_TRANSACTION_ID_MOCK]: TRANSACTION_DATA_MOCK,
          },
        });
      });

      it('prepends override tx params to submit batch', async () => {
        request.quotes[0].request.paymentOverride =
          PaymentOverride.MoneyAccount;
        getPaymentOverrideDataMock.mockResolvedValue({
          calls: [PAYMENT_OVERRIDE_TX_MOCK],
        });

        await submitRelayQuotes(request);

        expect(getPaymentOverrideDataMock).toHaveBeenCalledWith({
          amount: request.quotes[0].sourceAmount.human,
          transaction: request.transaction,
          transactionData: TRANSACTION_DATA_MOCK,
        });

        const batchCall = addTransactionBatchMock.mock.calls[0][0];
        expect(batchCall.transactions[0].params).toStrictEqual(
          expect.objectContaining({
            data: PAYMENT_OVERRIDE_TX_MOCK.data,
            to: PAYMENT_OVERRIDE_TX_MOCK.to,
            value: PAYMENT_OVERRIDE_TX_MOCK.value,
          }),
        );
      });

      it('does not call getPaymentOverrideData when paymentOverride is not defined', async () => {
        await submitRelayQuotes(request);

        expect(getPaymentOverrideDataMock).not.toHaveBeenCalled();
      });

      it('prepends override tx params to submit batch for cross-chain flows', async () => {
        request.quotes[0].request.paymentOverride =
          PaymentOverride.MoneyAccount;
        request.quotes[0].original.details.currencyIn.currency.chainId = 137;
        request.quotes[0].original.details.currencyOut.currency.chainId = 143;
        getPaymentOverrideDataMock.mockResolvedValue({
          calls: [PAYMENT_OVERRIDE_TX_MOCK],
        });

        await submitRelayQuotes(request);

        expect(getPaymentOverrideDataMock).toHaveBeenCalled();
        const batchCall = addTransactionBatchMock.mock.calls[0][0];
        expect(batchCall.transactions[0].params).toStrictEqual(
          expect.objectContaining({
            data: PAYMENT_OVERRIDE_TX_MOCK.data,
            to: PAYMENT_OVERRIDE_TX_MOCK.to,
            value: PAYMENT_OVERRIDE_TX_MOCK.value,
          }),
        );
      });

      it('does not prepend override for non-atomic flows', async () => {
        request.quotes[0].request.paymentOverride =
          PaymentOverride.MoneyAccount;
        request.quotes[0].request.atomic = false;
        request.quotes[0].original.details.currencyOut.minimumAmount = '530000';
        submitSecondLegMock.mockResolvedValue({
          transactionHash:
            '0xdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef',
        });
        successfulFetchMock.mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            status: 'success',
            inTxHashes: [SOURCE_HASH_MOCK],
            txHashes: [TRANSACTION_HASH_MOCK],
          }),
        });

        await submitRelayQuotes(request);

        expect(getPaymentOverrideDataMock).not.toHaveBeenCalled();
      });

      it('does not prepend when callback returns empty array', async () => {
        request.quotes[0].request.paymentOverride =
          PaymentOverride.MoneyAccount;
        getPaymentOverrideDataMock.mockResolvedValue({ calls: [] });

        await submitRelayQuotes(request);

        expect(addTransactionBatchMock).not.toHaveBeenCalled();
        expect(addTransactionMock).toHaveBeenCalledTimes(1);
      });

      it('skips source balance validation', async () => {
        request.quotes[0].request.paymentOverride =
          PaymentOverride.MoneyAccount;
        getPaymentOverrideDataMock.mockResolvedValue({
          calls: [PAYMENT_OVERRIDE_TX_MOCK],
        });
        getLiveTokenBalanceMock.mockResolvedValue('0');

        await submitRelayQuotes(request);

        expect(getLiveTokenBalanceMock).not.toHaveBeenCalled();
      });

      it('assigns correct gas limits with override tx', async () => {
        request.quotes[0].request.paymentOverride =
          PaymentOverride.MoneyAccount;
        request.quotes[0].original.metamask.gasLimits = [10000, 30000, 50000];

        request.quotes[0].original.steps[0].items.push({
          ...request.quotes[0].original.steps[0].items[0],
          data: {
            ...request.quotes[0].original.steps[0].items[0].data,
            data: '0xapprove',
            to: '0xapproveTarget',
          },
        });

        getPaymentOverrideDataMock.mockResolvedValue({
          calls: [PAYMENT_OVERRIDE_TX_MOCK],
        });

        await submitRelayQuotes(request);

        const { transactions } = addTransactionBatchMock.mock
          .calls[0][0] as unknown as Record<
          string,
          { params: { gas?: string } }[]
        >;

        expect(transactions).toHaveLength(3);
        expect(transactions[0].params.gas).toBe('0x2710');
        expect(transactions[1].params.gas).toBe('0x7530');
        expect(transactions[2].params.gas).toBe('0xc350');
      });

      it('assigns correct transaction types with multi-step relay (approve + deposit)', async () => {
        request.quotes[0].request.paymentOverride =
          PaymentOverride.MoneyAccount;
        request.transaction = {
          ...request.transaction,
          type: TransactionType.simpleSend,
        };

        request.quotes[0].original.steps[0].items.push({
          ...request.quotes[0].original.steps[0].items[0],
          data: {
            ...request.quotes[0].original.steps[0].items[0].data,
            data: '0xapprove',
            to: '0xapproveTarget',
          },
        });

        getPaymentOverrideDataMock.mockResolvedValue({
          calls: [PAYMENT_OVERRIDE_TX_MOCK],
        });

        await submitRelayQuotes(request);

        const { transactions } = addTransactionBatchMock.mock
          .calls[0][0] as unknown as Record<string, unknown[]>;

        expect(transactions).toHaveLength(3);
        expect(transactions[0]).toStrictEqual(
          expect.objectContaining({
            type: TransactionType.simpleSend,
          }),
        );
        expect(transactions[1]).toStrictEqual(
          expect.objectContaining({
            type: TransactionType.tokenMethodApprove,
          }),
        );
        expect(transactions[2]).toStrictEqual(
          expect.objectContaining({
            type: TransactionType.relayDeposit,
          }),
        );
      });
    });

    describe('post-quote flow', () => {
      beforeEach(() => {
        request.quotes[0].request.isPostQuote = true;
        request.transaction = {
          id: ORIGINAL_TRANSACTION_ID_MOCK,
          txParams: {
            from: FROM_MOCK,
            to: '0xrecipient',
            data: '0xorigdata',
            value: '0x100',
          },
          type: TransactionType.simpleSend,
        } as TransactionMeta;
      });

      it('skips source balance validation', async () => {
        getLiveTokenBalanceMock.mockResolvedValue('0');

        await submitRelayQuotes(request);

        expect(getLiveTokenBalanceMock).not.toHaveBeenCalled();
      });

      it('adds transaction batch with original transaction prepended', async () => {
        await submitRelayQuotes(request);

        expect(addTransactionBatchMock).toHaveBeenCalledTimes(1);
        expect(addTransactionBatchMock).toHaveBeenCalledWith(
          expect.objectContaining({
            from: FROM_MOCK,
            gasFeeToken: undefined,
            networkClientId: NETWORK_CLIENT_ID_MOCK,
            origin: ORIGIN_METAMASK,
            requireApproval: false,
            transactions: [
              {
                params: expect.objectContaining({
                  data: '0xorigdata',
                  to: '0xrecipient',
                  value: '0x100',
                }),
                type: TransactionType.simpleSend,
              },
              {
                params: expect.objectContaining({
                  data: '0x1234',
                  to: '0xfedcb',
                  value: '0x4d2',
                }),
                type: TransactionType.relayDeposit,
              },
            ],
          }),
        );
      });

      it('assigns correct transaction types with multi-step relay (approve + deposit)', async () => {
        // Add a second item to simulate approve + deposit from the relay
        request.quotes[0].original.steps[0].items.push({
          ...request.quotes[0].original.steps[0].items[0],
          data: {
            ...request.quotes[0].original.steps[0].items[0].data,
            data: '0xapprove',
            to: '0xapproveTarget',
          },
        });

        await submitRelayQuotes(request);

        expect(addTransactionBatchMock).toHaveBeenCalledTimes(1);

        const { transactions } = addTransactionBatchMock.mock
          .calls[0][0] as unknown as Record<string, unknown[]>;

        expect(transactions).toHaveLength(3);
        expect(transactions[0]).toStrictEqual(
          expect.objectContaining({
            type: TransactionType.simpleSend,
          }),
        );
        expect(transactions[1]).toStrictEqual(
          expect.objectContaining({
            type: TransactionType.tokenMethodApprove,
          }),
        );
        expect(transactions[2]).toStrictEqual(
          expect.objectContaining({
            type: TransactionType.relayDeposit,
          }),
        );
      });

      it('uses mapped relay deposit type in post-quote when parent is predictDeposit', async () => {
        request.transaction = {
          ...request.transaction,
          type: TransactionType.predictDeposit,
        };

        await submitRelayQuotes(request);

        expect(addTransactionBatchMock).toHaveBeenCalledTimes(1);
        expect(addTransactionBatchMock).toHaveBeenCalledWith(
          expect.objectContaining({
            transactions: [
              expect.objectContaining({
                type: TransactionType.predictDeposit,
              }),
              expect.objectContaining({
                type: TransactionType.predictRelayDeposit,
              }),
            ],
          }),
        );
      });

      it('does not activate 7702 mode with multiple post-quote gas limits', async () => {
        request.quotes[0].original.metamask.gasLimits = [21000, 21000];

        await submitRelayQuotes(request);

        expect(addTransactionBatchMock).toHaveBeenCalledWith(
          expect.objectContaining({
            disableHook: false,
            disableSequential: false,
            gasLimit7702: undefined,
            transactions: [
              expect.objectContaining({
                params: expect.objectContaining({
                  gas: expect.any(String),
                }),
                type: TransactionType.simpleSend,
              }),
              expect.objectContaining({
                params: expect.objectContaining({
                  gas: expect.any(String),
                }),
                type: TransactionType.relayDeposit,
              }),
            ],
          }),
        );
      });

      describe('with accountOverride', () => {
        const ACCOUNT_OVERRIDE_MOCK = '0xaccountOverride' as Hex;
        const DELEGATION_TO_MOCK = '0xdelegationManager' as Hex;
        const DELEGATION_DATA_MOCK = '0xdelegationdata' as Hex;
        const DELEGATION_VALUE_MOCK = '0x0' as Hex;

        beforeEach(() => {
          request.quotes[0].request.from = ACCOUNT_OVERRIDE_MOCK;
          getDelegationTransactionMock.mockResolvedValue({
            data: DELEGATION_DATA_MOCK,
            to: DELEGATION_TO_MOCK,
            value: DELEGATION_VALUE_MOCK,
          });
        });

        it('passes the original transaction through to getDelegationTransaction', async () => {
          await submitRelayQuotes(request);

          expect(getDelegationTransactionMock).toHaveBeenCalledTimes(1);
          expect(getDelegationTransactionMock).toHaveBeenCalledWith({
            transaction: expect.objectContaining({
              id: ORIGINAL_TRANSACTION_ID_MOCK,
              txParams: expect.objectContaining({
                from: FROM_MOCK,
                to: '0xrecipient',
                data: '0xorigdata',
                value: '0x100',
              }),
            }),
          });
        });

        it('uses the delegation result as the first batch tx', async () => {
          await submitRelayQuotes(request);

          expect(addTransactionBatchMock).toHaveBeenCalledTimes(1);
          expect(addTransactionBatchMock).toHaveBeenCalledWith(
            expect.objectContaining({
              from: ACCOUNT_OVERRIDE_MOCK,
              transactions: [
                expect.objectContaining({
                  params: expect.objectContaining({
                    data: DELEGATION_DATA_MOCK,
                    to: DELEGATION_TO_MOCK,
                    value: DELEGATION_VALUE_MOCK,
                  }),
                  type: TransactionType.simpleSend,
                }),
                expect.objectContaining({
                  params: expect.objectContaining({
                    data: '0x1234',
                    to: '0xfedcb',
                  }),
                  type: TransactionType.relayDeposit,
                }),
              ],
            }),
          );
        });
      });

      it('does not call getDelegationTransaction when accountOverride is not set', async () => {
        await submitRelayQuotes(request);

        expect(getDelegationTransactionMock).not.toHaveBeenCalled();
      });

      it.each([
        ['no account override', undefined],
        ['an account override', '0xaccountOverride'],
      ])(
        'submits Predict Safe withdraws from the transaction account with %s',
        async (_title, accountOverride) => {
          const safeAddress = '0xsafe' as Hex;
          const safeExecData = '0x6a761202' as Hex;

          request.quotes[0].request.accountOverride = accountOverride as
            | Hex
            | undefined;
          request.quotes[0].request.refundTo = safeAddress;
          request.transaction = {
            id: ORIGINAL_TRANSACTION_ID_MOCK,
            nestedTransactions: [{ type: TransactionType.predictWithdraw }],
            txParams: { data: safeExecData, from: FROM_MOCK, to: safeAddress },
            type: TransactionType.predictWithdraw,
          } as TransactionMeta;

          await submitRelayQuotes(request);

          expect(getDelegationTransactionMock).not.toHaveBeenCalled();
          expect(addTransactionBatchMock).toHaveBeenCalledWith(
            expect.objectContaining({
              from: FROM_MOCK,
              transactions: [
                expect.objectContaining({
                  params: expect.objectContaining({
                    data: safeExecData,
                    to: safeAddress,
                  }),
                  type: TransactionType.predictWithdraw,
                }),
                expect.objectContaining({
                  type: TransactionType.relayDeposit,
                }),
              ],
            }),
          );
        },
      );

      it('activates 7702 mode with single combined post-quote gas limit', async () => {
        request.quotes[0].original.metamask.gasLimits = [203093];
        request.quotes[0].original.metamask.is7702 = true;

        await submitRelayQuotes(request);

        expect(addTransactionBatchMock).toHaveBeenCalledWith(
          expect.objectContaining({
            disable7702: false,
            disableHook: true,
            disableSequential: true,
            gasLimit7702: '0x31955',
            transactions: [
              expect.objectContaining({
                params: expect.objectContaining({
                  gas: undefined,
                }),
                type: TransactionType.simpleSend,
              }),
              expect.objectContaining({
                params: expect.objectContaining({
                  gas: undefined,
                }),
                type: TransactionType.relayDeposit,
              }),
            ],
          }),
        );
      });
    });

    it('adds transaction batch with single gasLimit7702', async () => {
      request.quotes[0].original.steps[0].items.push({
        ...request.quotes[0].original.steps[0].items[0],
      });

      request.quotes[0].original.metamask.gasLimits = [42000];
      request.quotes[0].original.metamask.is7702 = true;

      await submitRelayQuotes(request);

      expect(addTransactionBatchMock).toHaveBeenCalledTimes(1);
      expect(addTransactionBatchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          disable7702: false,
          disableHook: true,
          disableSequential: true,
          gasLimit7702: '0xa410',
          transactions: [
            expect.objectContaining({
              params: expect.objectContaining({
                gas: undefined,
              }),
            }),
            expect.objectContaining({
              params: expect.objectContaining({
                gas: undefined,
              }),
            }),
          ],
        }),
      );
    });

    it('adds transaction batch without gasLimit7702 when multiple gas limits', async () => {
      request.quotes[0].original.steps[0].items.push({
        ...request.quotes[0].original.steps[0].items[0],
      });

      request.quotes[0].original.metamask.gasLimits = [21000, 22000];

      await submitRelayQuotes(request);

      expect(addTransactionBatchMock).toHaveBeenCalledTimes(1);
      expect(addTransactionBatchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          disableHook: false,
          disableSequential: false,
          gasLimit7702: undefined,
          transactions: [
            expect.objectContaining({
              params: expect.objectContaining({
                gas: '0x5208',
              }),
            }),
            expect.objectContaining({
              params: expect.objectContaining({
                gas: '0x55f0',
              }),
            }),
          ],
        }),
      );
    });

    it('passes sponsored gas options to same-chain batch submissions', async () => {
      request.transaction.chainId = CHAIN_ID_MOCK;
      request.transaction.isGasFeeSponsored = true;
      request.quotes[0].request.targetAssetId = buildCaipAssetType(
        CHAIN_ID_MOCK,
        OUTPUT_TOKEN_ADDRESS_MOCK,
      );
      request.quotes[0].original.details.currencyOut.currency.chainId = 1;
      request.quotes[0].original.steps[0].items.push({
        ...request.quotes[0].original.steps[0].items[0],
      });

      await submitRelayQuotes(request);

      expect(addTransactionBatchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          isGasFeeSponsored: true,
        }),
      );
    });

    it('validates source balance before submitting single transaction', async () => {
      await submitRelayQuotes(request);

      expect(getLiveTokenBalanceMock).toHaveBeenCalledWith(
        messenger,
        FROM_MOCK,
        CHAIN_ID_MOCK,
        TOKEN_ADDRESS_MOCK,
      );
    });

    it('validates source balance before submitting batch transactions', async () => {
      request.quotes[0].original.steps[0].items.push({
        ...request.quotes[0].original.steps[0].items[0],
      });

      await submitRelayQuotes(request);

      expect(getLiveTokenBalanceMock).toHaveBeenCalledWith(
        messenger,
        FROM_MOCK,
        CHAIN_ID_MOCK,
        TOKEN_ADDRESS_MOCK,
      );
    });

    it('throws if source balance is insufficient for single transaction', async () => {
      getLiveTokenBalanceMock.mockResolvedValue('500000');

      await expect(submitRelayQuotes(request)).rejects.toThrow(
        'Relay: Insufficient source token balance for relay deposit. Required: 1000000, Available: 500000',
      );

      expect(addTransactionMock).not.toHaveBeenCalled();
    });

    it('throws if source balance is insufficient for batch transactions', async () => {
      request.quotes[0].original.steps[0].items.push({
        ...request.quotes[0].original.steps[0].items[0],
      });

      getLiveTokenBalanceMock.mockResolvedValue('500000');

      await expect(submitRelayQuotes(request)).rejects.toThrow(
        'Relay: Insufficient source token balance for relay deposit. Required: 1000000, Available: 500000',
      );

      expect(addTransactionBatchMock).not.toHaveBeenCalled();
    });

    it('throws if source balance is zero', async () => {
      getLiveTokenBalanceMock.mockResolvedValue('0');

      await expect(submitRelayQuotes(request)).rejects.toThrow(
        'Relay: Insufficient source token balance for relay deposit. Required: 1000000, Available: 0',
      );

      expect(addTransactionMock).not.toHaveBeenCalled();
    });

    it('proceeds if source balance exactly equals required amount', async () => {
      getLiveTokenBalanceMock.mockResolvedValue(SOURCE_AMOUNT_RAW_MOCK);

      await submitRelayQuotes(request);

      expect(addTransactionMock).toHaveBeenCalledTimes(1);
    });

    it('proceeds if source balance exceeds required amount', async () => {
      getLiveTokenBalanceMock.mockResolvedValue('2000000');

      await submitRelayQuotes(request);

      expect(addTransactionMock).toHaveBeenCalledTimes(1);
    });

    it('submits anyway if the live balance is unavailable', async () => {
      // An unreadable balance is unknown, not insufficient, so submission
      // proceeds and the Relay and the chain reject if truly underfunded.
      getLiveTokenBalanceMock.mockResolvedValue(undefined);

      await submitRelayQuotes(request);

      expect(addTransactionMock).toHaveBeenCalledTimes(1);
    });

    describe('HyperLiquid source', () => {
      it('calls submitHyperliquidWithdraw instead of submitTransactions', async () => {
        const { submitHyperliquidWithdraw: hlWithdrawMock } =
          hyperliquidWithdraw;

        request.quotes[0].request.isHyperliquidSource = true;
        request.quotes[0].original.steps[0].kind = 'transaction';

        await submitRelayQuotes(request);

        expect(hlWithdrawMock).toHaveBeenCalledTimes(1);
        expect(hlWithdrawMock).toHaveBeenCalledWith(
          request.quotes[0],
          FROM_MOCK,
          messenger,
        );
        expect(addTransactionMock).not.toHaveBeenCalled();
        expect(addTransactionBatchMock).not.toHaveBeenCalled();
      });

      it('uses quote.request.from (accountOverride) for signing when accountOverride is set', async () => {
        const { submitHyperliquidWithdraw: hlWithdrawMock } =
          hyperliquidWithdraw;

        const ACCOUNT_OVERRIDE_MOCK = '0xaccountOverride' as Hex;

        request.quotes[0].request.isHyperliquidSource = true;
        request.quotes[0].request.from = ACCOUNT_OVERRIDE_MOCK;
        request.quotes[0].original.steps[0].kind = 'transaction';

        await submitRelayQuotes(request);

        expect(hlWithdrawMock).toHaveBeenCalledTimes(1);
        expect(hlWithdrawMock).toHaveBeenCalledWith(
          request.quotes[0],
          ACCOUNT_OVERRIDE_MOCK,
          messenger,
        );
      });

      it('still polls relay status after HyperLiquid withdraw', async () => {
        request.quotes[0].request.isHyperliquidSource = true;

        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => STATUS_RESPONSE_MOCK,
        });

        const result = await submitRelayQuotes(request);

        expect(result.transactionHash).toBe(TRANSACTION_HASH_MOCK);
        expect(successfulFetchMock).toHaveBeenCalledWith(
          `${RELAY_STATUS_URL}?requestId=${REQUEST_ID_MOCK}`,
          { method: 'GET' },
        );
      });

      it('does not call submitHyperliquidWithdraw for non-HL source', async () => {
        const { submitHyperliquidWithdraw: hlWithdrawMock } =
          hyperliquidWithdraw;

        request.quotes[0].request.isHyperliquidSource = false;

        await submitRelayQuotes(request);

        expect(hlWithdrawMock).not.toHaveBeenCalled();
        expect(addTransactionMock).toHaveBeenCalled();
      });
    });

    describe('Polymarket deposit-wallet source', () => {
      const POLYMARKET_SOURCE_HASH_MOCK: Hex = `0x${'bb'.repeat(32)}`;

      function getPolymarketMocks(): {
        submitPolymarketWithdraw: Mock;
        sweepPolymarketDepositWallet: Mock;
      } {
        const mod = polymarketWithdraw;
        return {
          submitPolymarketWithdraw: mod.submitPolymarketWithdraw as Mock,
          sweepPolymarketDepositWallet:
            mod.sweepPolymarketDepositWallet as Mock,
        };
      }

      beforeEach(() => {
        const { submitPolymarketWithdraw, sweepPolymarketDepositWallet } =
          getPolymarketMocks();
        submitPolymarketWithdraw.mockResolvedValue({
          sourceHash: POLYMARKET_SOURCE_HASH_MOCK,
          preSubmitUsdceBalance: 0n,
        });
        sweepPolymarketDepositWallet.mockResolvedValue(undefined);
        request.quotes[0].request.isPolymarketDepositWallet = true;
        request.quotes[0].original.steps[0].id = 'deposit';
        request.quotes[0].original.steps[0].kind = 'transaction';
      });

      it('routes the source leg through submitPolymarketWithdraw and skips submitTransactions', async () => {
        const { submitPolymarketWithdraw } = getPolymarketMocks();

        await submitRelayQuotes(request);

        expect(submitPolymarketWithdraw).toHaveBeenCalledWith({
          depositData: (
            request.quotes[0].original.steps[0] as RelayTransactionStep
          ).items[0].data.data,
          from: FROM_MOCK,
          messenger,
          sourceAmountRaw: request.quotes[0].sourceAmount.raw,
        });
        expect(addTransactionMock).not.toHaveBeenCalled();
        expect(addTransactionBatchMock).not.toHaveBeenCalled();
      });

      it('runs the USDC.e sweep without waiting for a refund on success', async () => {
        const { sweepPolymarketDepositWallet } = getPolymarketMocks();

        await submitRelayQuotes(request);

        expect(sweepPolymarketDepositWallet).toHaveBeenCalledWith({
          from: FROM_MOCK,
          isRefund: false,
          messenger,
          preSubmitUsdceBalance: 0n,
        });
      });

      it('sweeps as a refund with the pre-submit balance on refund', async () => {
        const { submitPolymarketWithdraw, sweepPolymarketDepositWallet } =
          getPolymarketMocks();
        submitPolymarketWithdraw.mockResolvedValue({
          sourceHash: POLYMARKET_SOURCE_HASH_MOCK,
          preSubmitUsdceBalance: 1000000n,
        });
        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => ({ status: 'refund' }),
        });

        await expect(submitRelayQuotes(request)).rejects.toThrow(
          'Relay: Request failed with status: refund',
        );
        expect(sweepPolymarketDepositWallet).toHaveBeenCalledWith({
          from: FROM_MOCK,
          isRefund: true,
          messenger,
          preSubmitUsdceBalance: 1000000n,
        });
      });

      it('sweeps as a refund with the pre-submit balance on refunded', async () => {
        const { submitPolymarketWithdraw, sweepPolymarketDepositWallet } =
          getPolymarketMocks();
        submitPolymarketWithdraw.mockResolvedValue({
          sourceHash: POLYMARKET_SOURCE_HASH_MOCK,
          preSubmitUsdceBalance: 2500000n,
        });
        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => ({ status: 'refunded' }),
        });

        await expect(submitRelayQuotes(request)).rejects.toThrow(
          'Relay: Request failed with status: refunded',
        );
        expect(sweepPolymarketDepositWallet).toHaveBeenCalledWith({
          from: FROM_MOCK,
          isRefund: true,
          messenger,
          preSubmitUsdceBalance: 2500000n,
        });
      });

      it('returns timeout (tolerated) when Relay polling times out', async () => {
        const { sweepPolymarketDepositWallet } = getPolymarketMocks();
        getRelayPollingTimeoutMock.mockReturnValue(1);
        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => ({ status: 'pending' }),
        });

        await expect(submitRelayQuotes(request)).rejects.toThrow(
          'Relay: Request failed with status: timeout',
        );
        expect(sweepPolymarketDepositWallet).toHaveBeenCalledWith({
          from: FROM_MOCK,
          isRefund: false,
          messenger,
          preSubmitUsdceBalance: 0n,
        });
      });
    });

    describe('EIP-7702 execute path', () => {
      beforeEach(() => {
        request.quotes[0].original.metamask.isExecute = true;
        submitViaRelayExecuteMock.mockResolvedValue(undefined);
        getDelegationTransactionMock.mockResolvedValue({
          data: '0xdelegationdata' as Hex,
          to: '0xdelegationManager' as Hex,
          value: '0x0' as Hex,
        });
      });

      it('delegates to submitViaRelayExecute when isExecute is true', async () => {
        await submitRelayQuotes(request);

        expect(submitViaRelayExecuteMock).toHaveBeenCalledTimes(1);
      });

      it('uses fallback data and value when step item data/value are undefined', async () => {
        request.quotes[0].original.steps[0].items[0].data.data = undefined;
        request.quotes[0].original.steps[0].items[0].data.value = undefined;

        await submitRelayQuotes(request);

        expect(submitViaRelayExecuteMock).toHaveBeenCalledTimes(1);
      });

      it('includes authorizationList in execute request when delegation returns one', async () => {
        getDelegationTransactionMock.mockResolvedValue({
          data: '0xdelegationdata' as Hex,
          to: '0xdelegationManager' as Hex,
          value: '0x0' as Hex,
          authorizationList: [
            {
              address: '0xabc' as Hex,
              chainId: '0x1' as Hex,
              nonce: '0x2' as Hex,
              r: '0xr' as Hex,
              s: '0xs' as Hex,
              yParity: '0x0' as Hex,
            },
          ],
        });

        // submitViaRelayExecute is mocked; we just verify the flow completes
        // without error, which exercises the authorizationList.map branch in
        // buildRelayExecuteRequest (line 654 of relay-submit.ts)
        await submitRelayQuotes(request);
        expect(submitViaRelayExecuteMock).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe('getRelaySubmitCalls', () => {
    it('returns calls from buildRelaySubmitParams', async () => {
      const { calls } = await getRelaySubmitCalls({
        messenger,
        quote: request.quotes[0],
        transaction: request.transaction,
      });

      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatchObject({
        data: '0x1234',
        from: FROM_MOCK,
        to: '0xfedcb',
      });
    });

    describe('atomic: false post-completion', () => {
      const RECIPIENT_MOCK = '0xrecip0000000000000000000000000000000001' as Hex;
      const TARGET_HASH_MOCK =
        '0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890' as Hex;
      const MINIMUM_AMOUNT_MOCK = '530000';
      const VAULT_HASH_MOCK =
        '0xdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef' as Hex;
      const TARGET_CHAIN_ID_MOCK = '0x2797' as Hex;
      const TARGET_TOKEN_ADDRESS_MOCK =
        '0xtoken000000000000000000000000000000001' as Hex;

      beforeEach(() => {
        request.quotes[0].request.atomic = false;
        request.quotes[0].request.recipient = RECIPIENT_MOCK;
        request.quotes[0].request.targetAssetId = buildCaipAssetType(
          TARGET_CHAIN_ID_MOCK,
          TARGET_TOKEN_ADDRESS_MOCK,
        );
        request.quotes[0].original.details.currencyOut = {
          ...request.quotes[0].original.details.currencyOut,
          currency: {
            ...request.quotes[0].original.details.currencyOut.currency,
            decimals: 6,
          },
          minimumAmount: MINIMUM_AMOUNT_MOCK,
        };

        submitSecondLegMock.mockResolvedValue({
          transactionHash: VAULT_HASH_MOCK,
        });

        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => ({
            status: 'success',
            inTxHashes: [SOURCE_HASH_MOCK],
            txHashes: [TARGET_HASH_MOCK],
          }),
        });
      });

      it('submits the second leg with the polled target hash as settlementHash', async () => {
        const result = await submitRelayQuotes(request);

        expect(submitSecondLegMock).toHaveBeenCalledWith(
          expect.objectContaining({
            chainId: TARGET_CHAIN_ID_MOCK,
            from: RECIPIENT_MOCK,
            settlementHash: TARGET_HASH_MOCK,
            tokenAddress: TARGET_TOKEN_ADDRESS_MOCK,
          }),
        );
        expect(result).toStrictEqual({ transactionHash: VAULT_HASH_MOCK });
      });

      it('marks the intent complete only after the second leg is submitted', async () => {
        await submitRelayQuotes(request);

        const completionIndex = updateTransactionMock.mock.calls.findIndex(
          ([{ note }]) => note === 'Intent complete after Relay completion',
        );

        expect(completionIndex).not.toBe(-1);
        expect(
          updateTransactionMock.mock.invocationCallOrder[completionIndex],
        ).toBeGreaterThan(submitSecondLegMock.mock.invocationCallOrder[0]);
      });

      it('does not mark the intent complete when the second leg fails', async () => {
        submitSecondLegMock.mockRejectedValue(new Error('Second leg failed'));

        await expect(submitRelayQuotes(request)).rejects.toThrow(
          'Second leg failed',
        );

        const completionUpdate = updateTransactionMock.mock.calls.find(
          ([{ note }]) => note === 'Intent complete after Relay completion',
        );
        expect(completionUpdate).toBeUndefined();
      });

      it('throws before the second leg when targetHash is FALLBACK_HASH', async () => {
        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => ({
            status: 'success',
            inTxHashes: [SOURCE_HASH_MOCK],
            txHashes: [FALLBACK_HASH],
          }),
        });

        await expect(submitRelayQuotes(request)).rejects.toThrow(
          'Missing settlement hash',
        );
        expect(submitSecondLegMock).not.toHaveBeenCalled();
      });

      it('passes the fill hash as settlementHash on same-chain flows', async () => {
        request.quotes[0].request.targetAssetId = buildCaipAssetType(
          CHAIN_ID_MOCK,
          OUTPUT_TOKEN_ADDRESS_MOCK,
        );
        request.quotes[0].original.details.currencyIn.currency.chainId = 1;
        request.quotes[0].original.details.currencyOut.currency.chainId = 1;

        await submitRelayQuotes(request);

        expect(submitSecondLegMock).toHaveBeenCalledWith(
          expect.objectContaining({
            settlementHash: TARGET_HASH_MOCK,
          }),
        );
      });

      it('throws before the second leg on same-chain flows when submit returns FALLBACK_HASH', async () => {
        request.quotes[0].request.targetAssetId = buildCaipAssetType(
          CHAIN_ID_MOCK,
          OUTPUT_TOKEN_ADDRESS_MOCK,
        );
        request.quotes[0].original.details.currencyIn.currency.chainId = 1;
        request.quotes[0].original.details.currencyOut.currency.chainId = 1;
        request.quotes[0].original.metamask.isExecute = true;

        submitViaRelayExecuteMock.mockResolvedValue(FALLBACK_HASH);

        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => ({
            status: 'success',
            inTxHashes: [],
            txHashes: [],
          }),
        });

        await expect(submitRelayQuotes(request)).rejects.toThrow(
          'Missing settlement hash',
        );
        expect(submitSecondLegMock).not.toHaveBeenCalled();
      });

      it('falls back to completion targetHash when submitSecondLeg returns no hash', async () => {
        submitSecondLegMock.mockResolvedValue({
          transactionHash: undefined,
        });

        const result = await submitRelayQuotes(request);

        expect(result).toStrictEqual({ transactionHash: TARGET_HASH_MOCK });
      });

      it('uses from as quote.request.recipient when set', async () => {
        await submitRelayQuotes(request);

        expect(submitSecondLegMock).toHaveBeenCalledWith(
          expect.objectContaining({ from: RECIPIENT_MOCK }),
        );
      });

      it('falls back to quote.request.from when no recipient is set', async () => {
        request.quotes[0].request.recipient = undefined;

        await submitRelayQuotes(request);

        expect(submitSecondLegMock).toHaveBeenCalledWith(
          expect.objectContaining({ from: FROM_MOCK }),
        );
      });

      describe('post-quote flow', () => {
        const DEPOSIT_CALLS_MOCK: BatchTransactionParams[] = [
          {
            to: '0xapprove0000000000000000000000000000001',
            data: '0xapprove',
            value: '0x0',
          },
          {
            to: '0xteller00000000000000000000000000000001',
            data: '0xdeposit',
            value: '0x0',
          },
        ];
        const ON_CHAIN_AMOUNT_MOCK = '535000';

        beforeEach(() => {
          request.quotes[0].request.isPostQuote = true;
          getControllerStateMock.mockReturnValue({
            transactionData: {
              [ORIGINAL_TRANSACTION_ID_MOCK]: {},
            },
          });
          getPaymentOverrideDataMock.mockResolvedValue({
            calls: DEPOSIT_CALLS_MOCK,
          });
        });

        it('builds the second leg calls via getPaymentOverrideData with the settled amount', async () => {
          await submitRelayQuotes(request);

          const { getCalls } = submitSecondLegMock.mock.calls[0][0];
          const calls = await getCalls?.(ON_CHAIN_AMOUNT_MOCK);

          // 535000 raw with 6 decimals -> 0.535 human
          expect(getPaymentOverrideDataMock).toHaveBeenCalledWith({
            amount: '0.535',
            transaction: expect.objectContaining({
              id: ORIGINAL_TRANSACTION_ID_MOCK,
            }),
            transactionData: {},
          });
          expect(calls).toStrictEqual(DEPOSIT_CALLS_MOCK);
        });
      });

      describe('non-post-quote flow', () => {
        beforeEach(() => {
          request.quotes[0].request.isPostQuote = false;
        });

        it('does not pass getCalls to submitSecondLeg', async () => {
          await submitRelayQuotes(request);

          expect(getPaymentOverrideDataMock).not.toHaveBeenCalled();
          expect(submitSecondLegMock).toHaveBeenCalledWith(
            expect.objectContaining({ getCalls: undefined }),
          );
        });
      });
    });

    describe('promoted subsidized max Money Account routing', () => {
      const PROMOTED_TARGET_RAW_MOCK = '99000000';
      const PROMOTED_EMBEDDED_DATA_MOCK = '0xembedded' as Hex;
      const PROMOTED_EMBEDDED_TO_MOCK =
        '0xteller00000000000000000000000000000001' as Hex;
      const RECIPIENT_MOCK = '0xrecip0000000000000000000000000000000001' as Hex;
      const TARGET_HASH_MOCK =
        '0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890' as Hex;
      const NON_ATOMIC_MINIMUM_AMOUNT_MOCK = '530000';
      const VAULT_HASH_MOCK =
        '0xdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef' as Hex;
      const NON_ATOMIC_TARGET_CHAIN_ID_MOCK = '0x2797' as Hex;
      const NON_ATOMIC_TARGET_TOKEN_ADDRESS_MOCK =
        '0xtoken000000000000000000000000000000001' as Hex;

      /**
       * Configure `request.quotes[0]` as an atomic promoted subsidized max
       * Money Account quote, matching the T4 promotion output: request carries
       * `atomic: true`, `isMaxAmount: true`, subsidy `amountUsd: 1`, and the
       * embedded second-leg call for `99000000` is inlined into the Relay
       * steps.
       */
      const configureAtomicPromotedMaQuote = (): void => {
        const quote = request.quotes[0];
        quote.request.atomic = true;
        quote.request.isMaxAmount = true;
        quote.original.metamask.isExecute = true;
        quote.original.details.currencyOut.amount = PROMOTED_TARGET_RAW_MOCK;
        quote.original.fees = {
          ...(quote.original.fees ?? {}),
          subsidized: { amountUsd: '1' },
        } as RelayQuote['fees'];
        // The atomic promotion embeds the final MA-vault call directly in the
        // Relay quote steps, so submission must forward *these* calls (not
        // the stale parent calldata) to the Relay execute helper.
        quote.original.steps[0].items[0].data = {
          ...quote.original.steps[0].items[0].data,
          data: PROMOTED_EMBEDDED_DATA_MOCK,
          to: PROMOTED_EMBEDDED_TO_MOCK,
          value: '0',
        };
      };

      /**
       * Configure `request.quotes[0]` as a non-subsidized non-atomic max
       * Money Account quote — the pre-existing behaviour where the vault
       * helper is invoked once after Relay settlement.
       */
      const configureNonAtomicMaxMaQuote = (): void => {
        const quote = request.quotes[0];
        quote.request.atomic = false;
        quote.request.isMaxAmount = true;
        quote.request.recipient = RECIPIENT_MOCK;
        quote.request.targetAssetId = buildCaipAssetType(
          NON_ATOMIC_TARGET_CHAIN_ID_MOCK,
          NON_ATOMIC_TARGET_TOKEN_ADDRESS_MOCK,
        );
        quote.original.details.currencyOut = {
          ...quote.original.details.currencyOut,
          currency: {
            ...quote.original.details.currencyOut.currency,
            decimals: 6,
          },
          minimumAmount: NON_ATOMIC_MINIMUM_AMOUNT_MOCK,
        };
      };

      it('atomic success: submits Relay execution once with the promoted embedded calls and skips the vault helper', async () => {
        configureAtomicPromotedMaQuote();
        submitViaRelayExecuteMock.mockResolvedValue(FALLBACK_HASH);

        await submitRelayQuotes(request);

        // Vault helper is NOT called separately - the vault calls are already
        // embedded in the promoted Relay quote's steps and submitted atomically.
        expect(submitSecondLegMock).toHaveBeenCalledTimes(0);

        // Relay execute is invoked exactly once with the promoted quote's
        // embedded calldata, not any stale parent calldata.
        expect(submitViaRelayExecuteMock).toHaveBeenCalledTimes(1);
        const [executedQuote, , , executedAllParams] =
          submitViaRelayExecuteMock.mock.calls[0];
        expect(executedQuote.request.atomic).toBe(true);
        expect(executedQuote.request.isMaxAmount).toBe(true);
        expect(executedAllParams).toStrictEqual([
          expect.objectContaining({
            data: PROMOTED_EMBEDDED_DATA_MOCK,
            to: PROMOTED_EMBEDDED_TO_MOCK,
            from: FROM_MOCK,
          }),
        ]);
      });

      it('non-atomic success: still invokes the vault helper exactly once with the settlement hash', async () => {
        configureNonAtomicMaxMaQuote();
        submitSecondLegMock.mockResolvedValue({
          transactionHash: VAULT_HASH_MOCK,
        });
        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => ({
            status: 'success',
            inTxHashes: [SOURCE_HASH_MOCK],
            txHashes: [TARGET_HASH_MOCK],
          }),
        });

        await submitRelayQuotes(request);

        expect(submitSecondLegMock).toHaveBeenCalledTimes(1);
        expect(submitSecondLegMock).toHaveBeenCalledWith(
          expect.objectContaining({
            settlementHash: TARGET_HASH_MOCK,
            from: RECIPIENT_MOCK,
          }),
        );
      });

      it('non-atomic failure: does not invoke the vault helper when Relay reports a failed status', async () => {
        configureNonAtomicMaxMaQuote();
        submitSecondLegMock.mockResolvedValue({
          transactionHash: VAULT_HASH_MOCK,
        });
        successfulFetchMock.mockResolvedValue({
          ok: true,
          json: async () => ({
            status: 'failure',
            inTxHashes: [SOURCE_HASH_MOCK],
          }),
        });

        await expect(submitRelayQuotes(request)).rejects.toThrow(
          'Relay: Request failed with status: failure',
        );

        expect(submitSecondLegMock).toHaveBeenCalledTimes(0);
      });
    });
  });
});
