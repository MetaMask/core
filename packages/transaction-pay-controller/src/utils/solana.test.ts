import type { AccountsControllerGetStateAction } from '@metamask/accounts-controller';
import type {
  MessengerActions,
  MessengerEvents,
  MockAnyNamespace,
} from '@metamask/messenger';
import { Messenger, MOCK_ANY_NAMESPACE } from '@metamask/messenger';
import type {
  MultichainTransactionsControllerGetStateAction,
  MultichainTransactionsControllerState,
} from '@metamask/multichain-transactions-controller';
import type { SnapControllerHandleRequestAction } from '@metamask/snaps-controllers';
import type { SnapId } from '@metamask/snaps-sdk';
import type { CaipAccountId, CaipChainId } from '@metamask/utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockedFunction } from 'vitest';

import type { TransactionPayControllerMessenger } from '../types.js';
import type { AssetAccount } from './account.js';
import {
  computeSolanaFeeRaw,
  getSolanaNativeAssetId,
  getSolanaRentReserveRaw,
  getSolanaSource,
  isSolanaNativeRequest,
  isSolanaQuoteRequest,
  signAndSendSolanaTransaction,
  SOLANA_CONFIRMATION_TIMEOUT_MS,
  waitForSolanaTransactionConfirmed,
} from './solana.js';
import type { SolanaSource } from './solana.js';

const SCOPE = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp' as CaipChainId;
const PAYER = '7Ec4QeG8wF3RnTjHDrTuYP8hVV7WYuPFyM4hZUodkG6Z';
const RECEIVER = 'HZaWndaNWHFDd9Dhk5PQcJmR4aLQv3Y5nVf2gQmMEz2x';
const SNAP_ID = 'npm:@metamask/solana-wallet-snap' as SnapId;
const SIGNATURE = 'signature';

const SOURCE: SolanaSource = {
  accountId: 'wallet-account-uuid',
  address: PAYER,
  scope: SCOPE,
  snapId: SNAP_ID,
};

/**
 * Build a Solana internal account fixture.
 *
 * @param account - Account fields.
 * @param account.address - Account address.
 * @param account.id - Account ID.
 * @param account.scope - Chain the account supports.
 * @param account.snapId - Snap that owns the account, if any.
 * @returns The internal account.
 */
function buildAccount({
  address,
  id,
  scope = SCOPE,
  snapId = SNAP_ID,
}: {
  address: string;
  id: string;
  scope?: CaipChainId;
  snapId?: SnapId;
}): AssetAccount {
  return {
    address,
    id,
    metadata: {
      importTime: 0,
      keyring: { type: 'Snap Keyring' },
      name: id,
      ...(snapId ? { snap: { id: snapId } } : {}),
    },
    methods: [],
    options: {},
    scopes: [scope],
    type: 'solana:data-account',
  };
}

/**
 * Mock the accounts known to `AccountsController`.
 *
 * @param mock - `AccountsController:getState` mock.
 * @param accounts - Accounts to return.
 */
function mockAccounts(
  mock: MockedFunction<AccountsControllerGetStateAction['handler']>,
  accounts: AssetAccount[],
): void {
  mock.mockReturnValue({
    accountIdByAddress: {},
    internalAccounts: {
      accounts: Object.fromEntries(
        accounts.map((account) => [account.id, account]),
      ),
      selectedAccount: '',
    },
  });
}

/**
 * Build `MultichainTransactionsController` state holding one transaction of
 * the source account.
 *
 * @param status - Status of the transaction.
 * @param id - ID of the transaction, its signature.
 * @returns The state.
 */
function buildMultichainState(
  status: string,
  id = SIGNATURE,
): MultichainTransactionsControllerState {
  return {
    nonEvmTransactions: {
      [SOURCE.accountId]: {
        [SCOPE]: {
          lastUpdated: 0,
          next: null,
          transactions: [{ id, status } as never],
        },
      },
    },
  };
}

describe('Solana Utils', () => {
  const getAccountsControllerStateMock: MockedFunction<
    AccountsControllerGetStateAction['handler']
  > = vi.fn();
  const getMultichainStateMock: MockedFunction<
    MultichainTransactionsControllerGetStateAction['handler']
  > = vi.fn();
  const snapHandleRequestMock: MockedFunction<
    SnapControllerHandleRequestAction['handler']
  > = vi.fn();

  const rootMessenger = new Messenger<
    MockAnyNamespace,
    MessengerActions<TransactionPayControllerMessenger>,
    MessengerEvents<TransactionPayControllerMessenger>
  >({ namespace: MOCK_ANY_NAMESPACE });

  rootMessenger.registerActionHandler(
    'AccountsController:getState',
    getAccountsControllerStateMock,
  );
  rootMessenger.registerActionHandler(
    'MultichainTransactionsController:getState',
    getMultichainStateMock,
  );
  rootMessenger.registerActionHandler(
    'SnapController:handleRequest',
    snapHandleRequestMock,
  );

  const messenger =
    rootMessenger as unknown as TransactionPayControllerMessenger;

  /**
   * Publish a `MultichainTransactionsController` state change.
   *
   * @param state - New state.
   */
  function publishMultichainState(
    state: MultichainTransactionsControllerState,
  ): void {
    rootMessenger.publish(
      'MultichainTransactionsController:stateChange',
      state,
      [],
    );
  }

  beforeEach(() => {
    vi.resetAllMocks();
    getMultichainStateMock.mockReturnValue({ nonEvmTransactions: {} });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('isSolanaQuoteRequest', () => {
    it('returns true for a Solana source asset', () => {
      expect(
        isSolanaQuoteRequest({ sourceAssetId: getSolanaNativeAssetId(SCOPE) }),
      ).toBe(true);
    });

    it('returns false for an EVM source asset', () => {
      expect(
        isSolanaQuoteRequest({ sourceAssetId: 'eip155:1/slip44:60' }),
      ).toBe(false);
    });
  });

  describe('isSolanaNativeRequest', () => {
    it('returns true for native SOL', () => {
      expect(
        isSolanaNativeRequest({ sourceAssetId: `${SCOPE}/slip44:501` }),
      ).toBe(true);
    });

    it('returns false for an SPL token', () => {
      expect(
        isSolanaNativeRequest({ sourceAssetId: `${SCOPE}/token:${RECEIVER}` }),
      ).toBe(false);
    });
  });

  describe('getSolanaSource', () => {
    it('returns the account matching the CAIP-10 source account and its Snap', () => {
      mockAccounts(getAccountsControllerStateMock, [
        buildAccount({ address: RECEIVER, id: 'other-account-uuid' }),
        buildAccount({
          address: PAYER,
          id: 'other-scope-account-uuid',
          scope: 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1',
        }),
        buildAccount({ address: PAYER, id: 'wallet-account-uuid' }),
      ]);

      expect(
        getSolanaSource(messenger, {
          sourceAccountId: `${SCOPE}:${PAYER}` as CaipAccountId,
          sourceAssetId: getSolanaNativeAssetId(SCOPE),
        }),
      ).toStrictEqual(SOURCE);
    });

    it.each([
      ['no account matches', []],
      [
        'the account has no Snap',
        [
          buildAccount({
            address: PAYER,
            id: 'wallet-account-uuid',
            snapId: '' as SnapId,
          }),
        ],
      ],
    ])('throws if %s', (_label, accounts) => {
      mockAccounts(getAccountsControllerStateMock, accounts);

      expect(() =>
        getSolanaSource(messenger, {
          sourceAccountId: `${SCOPE}:${PAYER}` as CaipAccountId,
          sourceAssetId: getSolanaNativeAssetId(SCOPE),
        }),
      ).toThrow('Solana source account not found');
    });
  });

  describe('computeSolanaFeeRaw', () => {
    it('sums the Snap base and priority fees in lamports', async () => {
      snapHandleRequestMock.mockResolvedValue([
        { asset: { amount: '0.000005' }, type: 'base' },
        { asset: { amount: '0.0000001' }, type: 'priority' },
      ]);

      expect(await computeSolanaFeeRaw(messenger, SOURCE, 'base64')).toBe(
        '5100',
      );
      expect(snapHandleRequestMock).toHaveBeenCalledWith({
        handler: 'onClientRequest',
        origin: 'metamask',
        request: {
          id: expect.any(String),
          jsonrpc: '2.0',
          method: 'computeFee',
          params: {
            accountId: SOURCE.accountId,
            scope: SCOPE,
            transaction: 'base64',
          },
        },
        snapId: SNAP_ID,
      });
    });
  });

  describe('getSolanaRentReserveRaw', () => {
    it('reads the rent-exempt minimum through the Snap protocol handler', async () => {
      snapHandleRequestMock.mockResolvedValue(890880);

      expect(await getSolanaRentReserveRaw(messenger, SOURCE)).toBe('890880');
      expect(snapHandleRequestMock).toHaveBeenCalledWith(
        expect.objectContaining({
          handler: 'onProtocolRequest',
          request: expect.objectContaining({
            params: {
              request: expect.objectContaining({
                method: 'getMinimumBalanceForRentExemption',
              }),
              scope: SCOPE,
            },
          }),
          snapId: SNAP_ID,
        }),
      );
    });
  });

  describe('signAndSendSolanaTransaction', () => {
    it('sends one signAndSendTransaction request and returns the signature', async () => {
      snapHandleRequestMock.mockResolvedValue({ transactionId: SIGNATURE });

      expect(
        await signAndSendSolanaTransaction(messenger, SOURCE, 'base64'),
      ).toBe(SIGNATURE);
      expect(snapHandleRequestMock).toHaveBeenCalledTimes(1);
      expect(snapHandleRequestMock).toHaveBeenCalledWith({
        handler: 'onClientRequest',
        origin: 'metamask',
        request: {
          id: expect.any(String),
          jsonrpc: '2.0',
          method: 'signAndSendTransaction',
          params: {
            accountId: SOURCE.accountId,
            scope: SCOPE,
            transaction: 'base64',
          },
        },
        snapId: SNAP_ID,
      });
    });

    it.each([[undefined], [{}], [{ transactionId: '' }]])(
      'throws if the response %o has no signature',
      async (response) => {
        snapHandleRequestMock.mockResolvedValue(response);

        await expect(
          signAndSendSolanaTransaction(messenger, SOURCE, 'base64'),
        ).rejects.toThrow('Solana transaction signature missing');
      },
    );
  });

  describe('waitForSolanaTransactionConfirmed', () => {
    it.each([
      ['submitted', buildMultichainState('submitted')],
      ['unconfirmed', buildMultichainState('unconfirmed')],
      ['unknown', { nonEvmTransactions: {} }],
    ])(
      'resolves true once a %s transaction is reported as confirmed',
      async (_label, initialState) => {
        getMultichainStateMock.mockReturnValue(initialState);

        const promise = waitForSolanaTransactionConfirmed({
          messenger,
          signature: SIGNATURE,
          source: SOURCE,
        });

        publishMultichainState(buildMultichainState('confirmed'));

        expect(await promise).toBe(true);
      },
    );

    it('keeps waiting while the transaction is only submitted', async () => {
      const promise = waitForSolanaTransactionConfirmed({
        messenger,
        signature: SIGNATURE,
        source: SOURCE,
      });

      publishMultichainState(buildMultichainState('submitted'));
      publishMultichainState(buildMultichainState('confirmed'));

      expect(await promise).toBe(true);
    });

    it('resolves true if the transaction is already confirmed', async () => {
      getMultichainStateMock.mockReturnValue(buildMultichainState('confirmed'));

      expect(
        await waitForSolanaTransactionConfirmed({
          messenger,
          signature: SIGNATURE,
          source: SOURCE,
        }),
      ).toBe(true);
    });

    it('ignores other transactions of the source account', async () => {
      vi.useFakeTimers();

      const promise = waitForSolanaTransactionConfirmed({
        messenger,
        signature: SIGNATURE,
        source: SOURCE,
      });

      publishMultichainState(buildMultichainState('confirmed', 'other'));
      publishMultichainState(buildMultichainState('failed', 'other'));
      vi.advanceTimersByTime(SOLANA_CONFIRMATION_TIMEOUT_MS);

      expect(await promise).toBe(false);
    });

    it('throws if the transaction is reported as failed', async () => {
      const promise = waitForSolanaTransactionConfirmed({
        messenger,
        signature: SIGNATURE,
        source: SOURCE,
      });

      publishMultichainState(buildMultichainState('failed'));

      await expect(promise).rejects.toThrow('Solana transaction failed');
    });

    it('throws if the transaction already failed', async () => {
      getMultichainStateMock.mockReturnValue(buildMultichainState('failed'));

      await expect(
        waitForSolanaTransactionConfirmed({
          messenger,
          signature: SIGNATURE,
          source: SOURCE,
        }),
      ).rejects.toThrow('Solana transaction failed');
    });

    it('resolves false if the transaction is not reported in time', async () => {
      vi.useFakeTimers();

      const promise = waitForSolanaTransactionConfirmed({
        messenger,
        signature: SIGNATURE,
        source: SOURCE,
      });

      vi.advanceTimersByTime(SOLANA_CONFIRMATION_TIMEOUT_MS);

      expect(await promise).toBe(false);
    });

    it('stops listening once the transaction settles', async () => {
      vi.useFakeTimers();

      const promise = waitForSolanaTransactionConfirmed({
        messenger,
        signature: SIGNATURE,
        source: SOURCE,
      });

      publishMultichainState(buildMultichainState('confirmed'));
      expect(await promise).toBe(true);

      expect(() =>
        publishMultichainState(buildMultichainState('failed')),
      ).not.toThrow();
      expect(vi.getTimerCount()).toBe(0);
    });
  });
});
