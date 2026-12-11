import { deriveStateFromMetadata } from '@metamask/base-controller';
import type {
  AccountTransactionsUpdatedEventPayload,
  CaipAssetType,
  Transaction,
  TransactionsPage,
} from '@metamask/keyring-api';
import {
  BtcAccountType,
  BtcMethod,
  EthAccountType,
  EthMethod,
  SolAccountType,
  SolMethod,
  SolScope,
} from '@metamask/keyring-api';
import { KeyringTypes } from '@metamask/keyring-controller';
import type { InternalAccount } from '@metamask/keyring-internal-api';
import { Messenger, MOCK_ANY_NAMESPACE } from '@metamask/messenger';
import type {
  MessengerActions,
  MessengerEvents,
  MockAnyNamespace,
} from '@metamask/messenger';
import type { CaipChainId } from '@metamask/utils';
import { v4 as uuidv4 } from 'uuid';
import { describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';

import { MultichainNetwork } from './constants.js';
import {
  MultichainTransactionsController,
  extractTokensByChain,
  getDefaultMultichainTransactionsControllerState,
} from './MultichainTransactionsController.js';
import type {
  MultichainTransactionsControllerState,
  MultichainTransactionsControllerMessenger,
} from './MultichainTransactionsController.js';

const mockBtcAccount = {
  address: 'bc1qssdcp5kvwh6nghzg9tuk99xsflwkdv4hgvq58q',
  id: uuidv4(),
  metadata: {
    name: 'Bitcoin Account 1',
    importTime: Date.now(),
    keyring: {
      type: KeyringTypes.snap,
    },
    snap: {
      id: 'mock-btc-snap',
      name: 'mock-btc-snap',
      enabled: true,
    },
    lastSelected: 0,
  },
  options: {},
  methods: Object.values(BtcMethod),
  type: BtcAccountType.P2wpkh,
  scopes: [],
};

const mockSolAccount = {
  address: 'EBBYfhQzVzurZiweJ2keeBWpgGLs1cbWYcz28gjGgi5x',
  id: uuidv4(),
  metadata: {
    name: 'Solana Account 1',
    importTime: Date.now(),
    keyring: {
      type: KeyringTypes.snap,
    },
    snap: {
      id: 'mock-sol-snap',
      name: 'mock-sol-snap',
      enabled: true,
    },
    lastSelected: 0,
  },
  scopes: [SolScope.Devnet],
  options: {},
  methods: [SolMethod.SendAndConfirmTransaction],
  type: SolAccountType.DataAccount,
};

const mockEthAccount = {
  address: '0x807dE1cf8f39E83258904b2f7b473E5C506E4aC1',
  id: uuidv4(),
  metadata: {
    name: 'Ethereum Account 1',
    importTime: Date.now(),
    keyring: {
      type: KeyringTypes.snap,
    },
    snap: {
      id: 'mock-eth-snap',
      name: 'mock-eth-snap',
      enabled: true,
    },
    lastSelected: 0,
  },
  options: {},
  methods: [EthMethod.SignTypedDataV4, EthMethod.SignTransaction],
  type: EthAccountType.Eoa,
  scopes: [],
};

const mockTransactionResult = {
  data: [
    {
      id: '123',
      account: mockBtcAccount.id,
      chain: 'bip122:000000000019d6689c085ae165831e93' as CaipChainId,
      type: 'send' as const,
      status: 'confirmed' as const,
      timestamp: Date.now(),
      from: [{ address: 'from-address', asset: null }],
      to: [{ address: 'to-address', asset: null }],
      fees: [
        {
          type: 'base' as const,
          asset: {
            unit: 'BTC',
            type: 'bip122:000000000019d6689c085ae165831e93/slip44:0' as CaipAssetType,
            amount: '1000',
            fungible: true as const,
          },
        },
      ],
      events: [
        {
          status: 'confirmed' as const,
          timestamp: Date.now(),
        },
      ],
    },
  ],
  next: null,
};

const controllerName = 'MultichainTransactionsController';

type AllMultichainTransactionsControllerActions =
  MessengerActions<MultichainTransactionsControllerMessenger>;

type AllMultichainTransactionsControllerEvents =
  MessengerEvents<MultichainTransactionsControllerMessenger>;

type RootMessenger = Messenger<
  MockAnyNamespace,
  AllMultichainTransactionsControllerActions,
  AllMultichainTransactionsControllerEvents
>;

/**
 * Creates and returns a root messenger for testing
 *
 * @returns A messenger instance
 */
function getRootMessenger(): RootMessenger {
  return new Messenger({
    namespace: MOCK_ANY_NAMESPACE,
  });
}

const setupController = ({
  state = getDefaultMultichainTransactionsControllerState(),
  mocks,
}: {
  state?: MultichainTransactionsControllerState;
  mocks?: {
    listMultichainAccounts?: InternalAccount[];
    handleRequestReturnValue?: TransactionsPage;
  };
} = {}): {
  controller: MultichainTransactionsController;
  rootMessenger: RootMessenger;
  messenger: MultichainTransactionsControllerMessenger;
  mockSnapHandleRequest: Mock;
  mockListMultichainAccounts: Mock;
  mockGetKeyringState: Mock;
  mockBulkScanTokens: Mock;
} => {
  const rootMessenger = getRootMessenger();

  const multichainTransactionsControllerMessenger = new Messenger<
    typeof controllerName,
    AllMultichainTransactionsControllerActions,
    AllMultichainTransactionsControllerEvents,
    RootMessenger
  >({
    namespace: controllerName,
    parent: rootMessenger,
  });
  rootMessenger.delegate({
    messenger: multichainTransactionsControllerMessenger,
    actions: [
      'SnapController:handleRequest',
      'AccountsController:listMultichainAccounts',
      'KeyringController:getState',
      'PhishingController:bulkScanTokens',
    ],
    events: [
      'AccountsController:accountAdded',
      'AccountsController:accountRemoved',
      'AccountsController:accountTransactionsUpdated',
      'AccountActivityService:transactionUpdated',
    ],
  });

  const mockSnapHandleRequest = vi.fn();
  rootMessenger.registerActionHandler(
    'SnapController:handleRequest',
    mockSnapHandleRequest.mockReturnValue(
      mocks?.handleRequestReturnValue ?? mockTransactionResult,
    ),
  );

  const mockListMultichainAccounts = vi.fn();
  rootMessenger.registerActionHandler(
    'AccountsController:listMultichainAccounts',
    mockListMultichainAccounts.mockReturnValue(
      mocks?.listMultichainAccounts ?? [mockBtcAccount, mockEthAccount],
    ),
  );

  const mockGetKeyringState = vi.fn().mockReturnValue({
    isUnlocked: true,
  });
  rootMessenger.registerActionHandler(
    'KeyringController:getState',
    mockGetKeyringState,
  );

  const mockBulkScanTokens = vi.fn().mockResolvedValue({});
  rootMessenger.registerActionHandler(
    'PhishingController:bulkScanTokens',
    mockBulkScanTokens,
  );

  const controller = new MultichainTransactionsController({
    messenger: multichainTransactionsControllerMessenger,
    state,
  });

  return {
    controller,
    rootMessenger,
    messenger: multichainTransactionsControllerMessenger,
    mockSnapHandleRequest,
    mockListMultichainAccounts,
    mockGetKeyringState,
    mockBulkScanTokens,
  };
};

/**
 * Utility function that waits for all pending promises to be resolved.
 * This is necessary when testing asynchronous execution flows that are
 * initiated by synchronous calls.
 *
 * @returns A promise that resolves when all pending promises are completed.
 */
async function waitForAllPromises(): Promise<void> {
  // `setImmediate` runs after the microtask queue, so an awaited token scan
  // started by a synchronous publish has settled before this resolves.
  await new Promise((resolve) => setImmediate(resolve));
}

/**
 * Sets up a controller with one submitted pending transaction in state for
 * the mock BTC account, ready to be driven to a terminal status.
 *
 * @returns The controller setup plus the pending transaction.
 */
const setupPendingTransaction = async (): Promise<
  ReturnType<typeof setupController> & { pendingTransaction: Transaction }
> => {
  const pendingTransaction = {
    ...mockTransactionResult.data[0],
    id: 'pending-tx-id',
    status: 'submitted' as const,
  };
  const setup = setupController();
  // Flush the constructor's initial history fetch so it does not
  // overwrite the pending entry published below.
  await waitForAllPromises();
  setup.rootMessenger.publish('AccountsController:accountTransactionsUpdated', {
    transactions: {
      [mockBtcAccount.id]: [pendingTransaction],
    },
  });
  await waitForAllPromises();
  return { ...setup, pendingTransaction };
};

const NEW_ACCOUNT_ID = 'new-account-id';
const TEST_ACCOUNT_ID = 'test-account-id';

describe('MultichainTransactionsController', () => {
  it('initialize with default state', () => {
    const { controller } = setupController({});
    expect(controller.state).toStrictEqual({ nonEvmTransactions: {} });
  });

  it('updates transactions when "AccountsController:accountAdded" is fired', async () => {
    const { controller, rootMessenger, mockListMultichainAccounts } =
      setupController({
        mocks: {
          listMultichainAccounts: [],
        },
      });

    mockListMultichainAccounts.mockReturnValue([mockBtcAccount]);
    rootMessenger.publish('AccountsController:accountAdded', mockBtcAccount);

    await waitForAllPromises();

    const { chain } = mockTransactionResult.data[0];
    expect(
      controller.state.nonEvmTransactions[mockBtcAccount.id][chain],
    ).toStrictEqual({
      transactions: mockTransactionResult.data,
      next: null,
      lastUpdated: expect.any(Number),
    });
  });

  it('updates transactions when "AccountsController:accountRemoved" is fired', async () => {
    const { controller, rootMessenger, mockListMultichainAccounts } =
      setupController();

    await controller.updateTransactionsForAccount(mockBtcAccount.id);

    const { chain } = mockTransactionResult.data[0];
    expect(
      controller.state.nonEvmTransactions[mockBtcAccount.id][chain],
    ).toStrictEqual({
      transactions: mockTransactionResult.data,
      next: null,
      lastUpdated: expect.any(Number),
    });

    rootMessenger.publish(
      'AccountsController:accountRemoved',
      mockBtcAccount.id,
    );
    mockListMultichainAccounts.mockReturnValue([]);

    expect(controller.state.nonEvmTransactions).toStrictEqual({});
  });

  it('does not track balances for EVM accounts', async () => {
    const { controller, rootMessenger, mockListMultichainAccounts } =
      setupController({
        mocks: {
          listMultichainAccounts: [],
        },
      });

    mockListMultichainAccounts.mockReturnValue([mockEthAccount]);
    rootMessenger.publish('AccountsController:accountAdded', mockEthAccount);

    expect(controller.state).toStrictEqual({
      nonEvmTransactions: {},
    });
  });

  it('updates transactions for a specific account', async () => {
    const { controller } = setupController();
    await controller.updateTransactionsForAccount(mockBtcAccount.id);

    const { chain } = mockTransactionResult.data[0];
    expect(
      controller.state.nonEvmTransactions[mockBtcAccount.id][chain],
    ).toStrictEqual({
      transactions: mockTransactionResult.data,
      next: null,
      lastUpdated: expect.any(Number),
    });
  });

  it('stores transactions by chain for accounts', async () => {
    const mockSolTransaction = {
      account: mockSolAccount.id,
      type: 'send' as const,
      status: 'confirmed' as const,
      timestamp: Date.now(),
      from: [],
      to: [],
      fees: [],
      events: [
        {
          status: 'confirmed' as const,
          timestamp: Date.now(),
        },
      ],
    };
    const mockSolTransactions = {
      data: [
        {
          ...mockSolTransaction,
          id: '3',
          chain: MultichainNetwork.Solana,
        },
        {
          ...mockSolTransaction,
          id: '1',
          chain: MultichainNetwork.SolanaTestnet,
        },
        {
          ...mockSolTransaction,
          id: '2',
          chain: MultichainNetwork.SolanaDevnet,
        },
      ],
      next: null,
    };

    const { controller, mockSnapHandleRequest } = setupController({
      mocks: {
        listMultichainAccounts: [mockSolAccount],
      },
    });
    mockSnapHandleRequest.mockReturnValueOnce(mockSolTransactions);

    await controller.updateTransactionsForAccount(mockSolAccount.id);

    expect(
      Object.keys(controller.state.nonEvmTransactions[mockSolAccount.id]),
    ).toHaveLength(4);

    expect(
      controller.state.nonEvmTransactions[mockSolAccount.id][
        MultichainNetwork.Solana
      ].transactions,
    ).toHaveLength(1);
    expect(
      controller.state.nonEvmTransactions[mockSolAccount.id][
        MultichainNetwork.Solana
      ].transactions[0],
    ).toStrictEqual(mockSolTransactions.data[0]);

    expect(
      controller.state.nonEvmTransactions[mockSolAccount.id][
        MultichainNetwork.SolanaTestnet
      ].transactions,
    ).toHaveLength(1);
    expect(
      controller.state.nonEvmTransactions[mockSolAccount.id][
        MultichainNetwork.SolanaTestnet
      ].transactions[0],
    ).toStrictEqual(mockSolTransactions.data[1]);

    expect(
      controller.state.nonEvmTransactions[mockSolAccount.id][
        MultichainNetwork.SolanaDevnet
      ].transactions,
    ).toHaveLength(1);
    expect(
      controller.state.nonEvmTransactions[mockSolAccount.id][
        MultichainNetwork.SolanaDevnet
      ].transactions[0],
    ).toStrictEqual(mockSolTransactions.data[2]);
  });

  it('handles pagination when fetching transactions', async () => {
    const firstPage = {
      data: [
        {
          id: '1',
          account: mockBtcAccount.id,
          chain: 'bip122:000000000933ea01ad0ee984209779ba',
          type: 'send' as const,
          status: 'confirmed' as const,
          timestamp: Date.now(),
          from: [],
          to: [],
          fees: [],
          events: [
            {
              status: 'confirmed' as const,
              timestamp: Date.now(),
            },
          ],
        },
      ],
      next: 'page2',
    };

    const secondPage = {
      data: [
        {
          id: '2',
          account: mockBtcAccount.id,
          chain: 'bip122:000000000933ea01ad0ee984209779ba',
          type: 'send' as const,
          status: 'confirmed' as const,
          timestamp: Date.now(),
          from: [],
          to: [],
          fees: [],
          events: [
            {
              status: 'confirmed' as const,
              timestamp: Date.now(),
            },
          ],
        },
      ],
      next: null,
    };

    const { controller, mockSnapHandleRequest } = setupController();
    mockSnapHandleRequest
      .mockReturnValueOnce(firstPage)
      .mockReturnValueOnce(secondPage);

    await controller.updateTransactionsForAccount(mockBtcAccount.id);

    expect(mockSnapHandleRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        request: expect.objectContaining({
          method: 'keyring_listAccountTransactions',
        }),
      }),
    );
  });

  it('handles errors gracefully when updating transactions', async () => {
    const { controller, mockSnapHandleRequest, mockListMultichainAccounts } =
      setupController({
        mocks: {
          listMultichainAccounts: [],
        },
      });

    mockSnapHandleRequest.mockReset();
    mockSnapHandleRequest.mockImplementation(() =>
      Promise.reject(new Error('Failed to fetch')),
    );
    mockListMultichainAccounts.mockReturnValue([mockBtcAccount]);

    await controller.updateTransactionsForAccount(mockBtcAccount.id);
    await waitForAllPromises();

    expect(controller.state.nonEvmTransactions).toStrictEqual({});
  });

  it('handles errors gracefully when constructing the controller', async () => {
    // This method will be used in the constructor of that controller.
    const updateTransactionsForAccountSpy = vi.spyOn(
      MultichainTransactionsController.prototype,
      'updateTransactionsForAccount',
    );
    updateTransactionsForAccountSpy.mockRejectedValue(
      new Error('Something unexpected happen'),
    );

    const { controller } = setupController({
      mocks: {
        listMultichainAccounts: [mockBtcAccount],
      },
    });

    expect(controller.state.nonEvmTransactions).toStrictEqual({});
  });

  it('updates transactions when receiving "AccountsController:accountTransactionsUpdated" event', async () => {
    const mockSolAccountWithId = {
      ...mockSolAccount,
      id: TEST_ACCOUNT_ID,
    };

    const { chain } = mockTransactionResult.data[0];
    const existingTransaction = {
      ...mockTransactionResult.data[0],
      id: '123',
      status: 'confirmed' as const,
      chain,
    };

    const newTransaction = {
      ...mockTransactionResult.data[0],
      id: '456',
      status: 'submitted' as const,
      chain,
    };

    const updatedExistingTransaction = {
      ...mockTransactionResult.data[0],
      id: '123',
      status: 'failed' as const,
      chain,
    };

    const { controller, rootMessenger } = setupController({
      state: {
        nonEvmTransactions: {
          [mockSolAccountWithId.id]: {
            [chain]: {
              transactions: [existingTransaction],
              next: null,
              lastUpdated: Date.now(),
            },
          },
        },
      },
    });

    rootMessenger.publish('AccountsController:accountTransactionsUpdated', {
      transactions: {
        [mockSolAccountWithId.id]: [updatedExistingTransaction, newTransaction],
      },
    });

    await waitForAllPromises();

    const finalTransactions =
      controller.state.nonEvmTransactions[mockSolAccountWithId.id][chain]
        .transactions;
    expect(finalTransactions).toStrictEqual([
      updatedExistingTransaction,
      newTransaction,
    ]);
  });

  it('handles empty transaction updates gracefully', async () => {
    const { chain } = mockTransactionResult.data[0];
    const { controller, rootMessenger } = setupController({
      state: {
        nonEvmTransactions: {
          [TEST_ACCOUNT_ID]: {
            [chain]: {
              transactions: [],
              next: null,
              lastUpdated: Date.now(),
            },
          },
        },
      },
    });

    rootMessenger.publish('AccountsController:accountTransactionsUpdated', {
      transactions: {},
    });

    await waitForAllPromises();

    expect(
      controller.state.nonEvmTransactions[TEST_ACCOUNT_ID][chain],
    ).toStrictEqual({
      transactions: [],
      next: null,
      lastUpdated: expect.any(Number),
    });
  });

  it('initializes new accounts with empty transactions array when receiving updates', async () => {
    const { chain } = mockTransactionResult.data[0];

    const { controller, rootMessenger } = setupController({
      state: {
        nonEvmTransactions: {},
      },
    });

    rootMessenger.publish('AccountsController:accountTransactionsUpdated', {
      transactions: {
        [NEW_ACCOUNT_ID]: mockTransactionResult.data,
      },
    });

    await waitForAllPromises();
    expect(
      controller.state.nonEvmTransactions[NEW_ACCOUNT_ID][chain],
    ).toStrictEqual({
      transactions: mockTransactionResult.data,
      next: null,
      lastUpdated: expect.any(Number),
    });
  });

  it('handles undefined transactions in update payload', async () => {
    const { chain } = mockTransactionResult.data[0];
    const { controller, rootMessenger } = setupController({
      state: {
        nonEvmTransactions: {
          [TEST_ACCOUNT_ID]: {
            [chain]: {
              transactions: [],
              next: null,
              lastUpdated: Date.now(),
            },
          },
        },
      },
      mocks: {
        listMultichainAccounts: [],
        handleRequestReturnValue: {
          data: [],
          next: null,
        },
      },
    });

    const initialStateSnapshot = {
      [TEST_ACCOUNT_ID]: {
        [chain]: {
          ...controller.state.nonEvmTransactions[TEST_ACCOUNT_ID][chain],
          lastUpdated: expect.any(Number),
        },
      },
    };

    rootMessenger.publish('AccountsController:accountTransactionsUpdated', {
      transactions: undefined,
    } as unknown as AccountTransactionsUpdatedEventPayload);

    await waitForAllPromises();

    expect(controller.state.nonEvmTransactions).toStrictEqual(
      initialStateSnapshot,
    );
  });

  it('sorts transactions by timestamp (newest first)', async () => {
    const { chain } = mockTransactionResult.data[0];
    const olderTransaction = {
      ...mockTransactionResult.data[0],
      id: '123',
      timestamp: 1000,
    };
    const newerTransaction = {
      ...mockTransactionResult.data[0],
      id: '456',
      timestamp: 2000,
    };

    const { controller, rootMessenger } = setupController({
      state: {
        nonEvmTransactions: {
          [TEST_ACCOUNT_ID]: {
            [chain]: {
              transactions: [olderTransaction],
              next: null,
              lastUpdated: Date.now(),
            },
          },
        },
      },
    });

    rootMessenger.publish('AccountsController:accountTransactionsUpdated', {
      transactions: {
        [TEST_ACCOUNT_ID]: [newerTransaction],
      },
    });

    await waitForAllPromises();

    const finalTransactions =
      controller.state.nonEvmTransactions[TEST_ACCOUNT_ID][chain].transactions;
    expect(finalTransactions).toStrictEqual([
      newerTransaction,
      olderTransaction,
    ]);
  });

  it('sorts transactions by timestamp and handles null timestamps', async () => {
    const { chain } = mockTransactionResult.data[0];
    const nullTimestampTx1 = {
      ...mockTransactionResult.data[0],
      id: '123',
      timestamp: null,
    };
    const nullTimestampTx2 = {
      ...mockTransactionResult.data[0],
      id: '456',
      timestamp: null,
    };
    const withTimestampTx = {
      ...mockTransactionResult.data[0],
      id: '789',
      timestamp: 1000,
    };

    const { controller, rootMessenger } = setupController({
      state: {
        nonEvmTransactions: {
          [TEST_ACCOUNT_ID]: {
            [chain]: {
              transactions: [nullTimestampTx1],
              next: null,
              lastUpdated: Date.now(),
            },
          },
        },
      },
    });

    rootMessenger.publish('AccountsController:accountTransactionsUpdated', {
      transactions: {
        [TEST_ACCOUNT_ID]: [withTimestampTx, nullTimestampTx2],
      },
    });

    await waitForAllPromises();

    const finalTransactions =
      controller.state.nonEvmTransactions[TEST_ACCOUNT_ID][chain].transactions;
    expect(finalTransactions).toStrictEqual([
      withTimestampTx,
      nullTimestampTx1,
      nullTimestampTx2,
    ]);
  });

  it('resumes updating transactions after unlocking KeyringController', async () => {
    const { controller, mockGetKeyringState } = setupController();

    mockGetKeyringState.mockReturnValue({ isUnlocked: false });

    await controller.updateTransactionsForAccount(mockBtcAccount.id);
    expect(
      controller.state.nonEvmTransactions[mockBtcAccount.id],
    ).toBeUndefined();

    mockGetKeyringState.mockReturnValue({ isUnlocked: true });

    await controller.updateTransactionsForAccount(mockBtcAccount.id);

    const { chain } = mockTransactionResult.data[0];
    expect(
      controller.state.nonEvmTransactions[mockBtcAccount.id][chain],
    ).toStrictEqual({
      transactions: mockTransactionResult.data,
      next: null,
      lastUpdated: expect.any(Number),
    });
  });

  it('updates transactions by chain when receiving transaction updates', async () => {
    const mockSolAccountWithId = {
      ...mockSolAccount,
      id: TEST_ACCOUNT_ID,
    };

    const mockSolTransaction = {
      type: 'send' as const,
      status: 'confirmed' as const,
      timestamp: Date.now(),
      from: [],
      to: [],
      fees: [],
      account: mockSolAccountWithId.id,
      events: [
        {
          status: 'confirmed' as const,
          timestamp: Date.now(),
        },
      ],
    };

    const mainnetTransaction = {
      ...mockSolTransaction,
      id: '1',
      chain: MultichainNetwork.Solana,
    };

    const devnetTransaction = {
      ...mockSolTransaction,
      id: '2',
      chain: MultichainNetwork.SolanaDevnet,
    };

    const { controller, rootMessenger } = setupController({
      state: {
        nonEvmTransactions: {
          [mockSolAccountWithId.id]: {
            [MultichainNetwork.Solana]: {
              transactions: [],
              next: null,
              lastUpdated: Date.now(),
            },
          },
        },
      },
    });

    rootMessenger.publish('AccountsController:accountTransactionsUpdated', {
      transactions: {
        [mockSolAccountWithId.id]: [mainnetTransaction, devnetTransaction],
      },
    });

    await waitForAllPromises();

    expect(
      Object.keys(controller.state.nonEvmTransactions[mockSolAccountWithId.id]),
    ).toHaveLength(2);

    expect(
      controller.state.nonEvmTransactions[mockSolAccountWithId.id][
        MultichainNetwork.Solana
      ].transactions,
    ).toHaveLength(1);
    expect(
      controller.state.nonEvmTransactions[mockSolAccountWithId.id][
        MultichainNetwork.Solana
      ].transactions[0],
    ).toBe(mainnetTransaction);

    expect(
      controller.state.nonEvmTransactions[mockSolAccountWithId.id][
        MultichainNetwork.SolanaDevnet
      ].transactions,
    ).toHaveLength(1);
    expect(
      controller.state.nonEvmTransactions[mockSolAccountWithId.id][
        MultichainNetwork.SolanaDevnet
      ].transactions[0],
    ).toBe(devnetTransaction);
  });

  it('publishes transactionConfirmed event when transaction is confirmed', async () => {
    const { rootMessenger, messenger } = setupController();

    const confirmedTransaction = {
      ...mockTransactionResult.data[0],
      id: '123',
      status: 'confirmed' as const,
    };

    const publishSpy = vi.spyOn(messenger, 'publish');

    rootMessenger.publish('AccountsController:accountTransactionsUpdated', {
      transactions: {
        [mockBtcAccount.id]: [confirmedTransaction],
      },
    });

    await waitForAllPromises();

    expect(publishSpy).toHaveBeenCalledWith(
      'MultichainTransactionsController:transactionConfirmed',
      confirmedTransaction,
    );
  });

  it('publishes transactionSubmitted event when transaction is submitted', async () => {
    const { rootMessenger, messenger } = setupController();

    const submittedTransaction = {
      ...mockTransactionResult.data[0],
      id: '123',
      status: 'submitted' as const,
    };

    const publishSpy = vi.spyOn(messenger, 'publish');

    rootMessenger.publish('AccountsController:accountTransactionsUpdated', {
      transactions: {
        [mockBtcAccount.id]: [submittedTransaction],
      },
    });

    await waitForAllPromises();

    expect(publishSpy).toHaveBeenCalledWith(
      'MultichainTransactionsController:transactionSubmitted',
      submittedTransaction,
    );
  });

  it('publishes transactionFailed event when transaction fails', async () => {
    const { rootMessenger, messenger } = setupController();

    const failedTransaction = {
      ...mockTransactionResult.data[0],
      id: '123',
      status: 'failed' as const,
    };

    const publishSpy = vi.spyOn(messenger, 'publish');

    rootMessenger.publish('AccountsController:accountTransactionsUpdated', {
      transactions: {
        [mockBtcAccount.id]: [failedTransaction],
      },
    });

    await waitForAllPromises();

    expect(publishSpy).toHaveBeenCalledWith(
      'MultichainTransactionsController:transactionFailed',
      failedTransaction,
    );
  });

  it('does not publish events for other transaction statuses', async () => {
    const { rootMessenger } = setupController();

    const pendingTransaction = {
      ...mockTransactionResult.data[0],
      id: '123',
      status: 'unconfirmed' as const,
    };

    const publishSpy = vi.spyOn(rootMessenger, 'publish');

    rootMessenger.publish('AccountsController:accountTransactionsUpdated', {
      transactions: {
        [mockBtcAccount.id]: [pendingTransaction],
      },
    });

    await waitForAllPromises();

    expect(publishSpy).not.toHaveBeenCalledWith(
      'MultichainTransactionsController:transactionConfirmed',
      expect.anything(),
    );
    expect(publishSpy).not.toHaveBeenCalledWith(
      'MultichainTransactionsController:transactionSubmitted',
      expect.anything(),
    );
    expect(publishSpy).not.toHaveBeenCalledWith(
      'MultichainTransactionsController:transactionFailed',
      expect.anything(),
    );
  });

  it('publishes correct events for multiple transactions with different statuses', async () => {
    const { rootMessenger, messenger } = setupController();

    const transactions = [
      {
        ...mockTransactionResult.data[0],
        id: '123',
        status: 'confirmed' as const,
      },
      {
        ...mockTransactionResult.data[0],
        id: '456',
        status: 'submitted' as const,
      },
      {
        ...mockTransactionResult.data[0],
        id: '789',
        status: 'unconfirmed' as const,
      },
      {
        ...mockTransactionResult.data[0],
        id: 'abc',
        status: 'failed' as const,
      },
    ];

    const publishSpy = vi.spyOn(messenger, 'publish');

    rootMessenger.publish('AccountsController:accountTransactionsUpdated', {
      transactions: {
        [mockBtcAccount.id]: transactions,
      },
    });

    await waitForAllPromises();

    expect(publishSpy).toHaveBeenCalledWith(
      'MultichainTransactionsController:transactionConfirmed',
      transactions[0],
    );
    expect(publishSpy).toHaveBeenCalledWith(
      'MultichainTransactionsController:transactionSubmitted',
      transactions[1],
    );
    expect(publishSpy).toHaveBeenCalledWith(
      'MultichainTransactionsController:transactionFailed',
      transactions[3],
    );
  });

  describe('AccountActivityService:transactionUpdated', () => {
    it('marks a pending transaction as confirmed and publishes transactionConfirmed', async () => {
      const { rootMessenger, messenger, controller, pendingTransaction } =
        await setupPendingTransaction();
      const transactionConfirmedListener = vi.fn();
      messenger.subscribe(
        'MultichainTransactionsController:transactionConfirmed',
        transactionConfirmedListener,
      );

      rootMessenger.publish('AccountActivityService:transactionUpdated', {
        id: pendingTransaction.id,
        chain: pendingTransaction.chain,
        status: 'confirmed',
        timestamp: Date.now(),
        from: 'from-address',
        to: 'to-address',
      });

      await waitForAllPromises();

      const entry =
        controller.state.nonEvmTransactions[mockBtcAccount.id][
          pendingTransaction.chain
        ];
      expect(
        entry.transactions.find((tx) => tx.id === pendingTransaction.id)
          ?.status,
      ).toBe('confirmed');
      expect(transactionConfirmedListener).toHaveBeenCalledWith({
        ...pendingTransaction,
        status: 'confirmed',
        timestamp: expect.any(Number),
      });
    });

    it('marks a pending transaction as failed and publishes transactionFailed', async () => {
      const { rootMessenger, messenger, controller, pendingTransaction } =
        await setupPendingTransaction();
      const transactionFailedListener = vi.fn();
      messenger.subscribe(
        'MultichainTransactionsController:transactionFailed',
        transactionFailedListener,
      );

      rootMessenger.publish('AccountActivityService:transactionUpdated', {
        id: pendingTransaction.id,
        chain: pendingTransaction.chain,
        status: 'failed',
        timestamp: Date.now(),
        from: 'from-address',
        to: 'to-address',
      });

      await waitForAllPromises();

      const entry =
        controller.state.nonEvmTransactions[mockBtcAccount.id][
          pendingTransaction.chain
        ];
      expect(
        entry.transactions.find((tx) => tx.id === pendingTransaction.id)
          ?.status,
      ).toBe('failed');
      expect(transactionFailedListener).toHaveBeenCalledWith({
        ...pendingTransaction,
        status: 'failed',
        timestamp: expect.any(Number),
      });
    });

    it('ignores updates with an invalid chain id', async () => {
      const { rootMessenger, messenger, controller, pendingTransaction } =
        await setupPendingTransaction();
      const transactionConfirmedListener = vi.fn();
      messenger.subscribe(
        'MultichainTransactionsController:transactionConfirmed',
        transactionConfirmedListener,
      );

      rootMessenger.publish('AccountActivityService:transactionUpdated', {
        id: pendingTransaction.id,
        chain: 'not-a-caip-chain-id',
        status: 'confirmed',
        timestamp: Date.now(),
        from: 'from-address',
        to: 'to-address',
      });

      await waitForAllPromises();

      const entry =
        controller.state.nonEvmTransactions[mockBtcAccount.id][
          pendingTransaction.chain
        ];
      expect(
        entry.transactions.find((tx) => tx.id === pendingTransaction.id)
          ?.status,
      ).toBe('submitted');
      expect(transactionConfirmedListener).not.toHaveBeenCalled();
    });

    it('ignores updates for unknown transaction ids', async () => {
      const { rootMessenger, messenger, controller, pendingTransaction } =
        await setupPendingTransaction();
      const transactionConfirmedListener = vi.fn();
      messenger.subscribe(
        'MultichainTransactionsController:transactionConfirmed',
        transactionConfirmedListener,
      );

      rootMessenger.publish('AccountActivityService:transactionUpdated', {
        id: 'some-other-tx',
        chain: pendingTransaction.chain,
        status: 'confirmed',
        timestamp: Date.now(),
        from: 'from-address',
        to: 'to-address',
      });

      await waitForAllPromises();

      const entry =
        controller.state.nonEvmTransactions[mockBtcAccount.id][
          pendingTransaction.chain
        ];
      expect(
        entry.transactions.find((tx) => tx.id === pendingTransaction.id)
          ?.status,
      ).toBe('submitted');
      expect(transactionConfirmedListener).not.toHaveBeenCalled();
    });

    it('ignores non-terminal statuses', async () => {
      const { rootMessenger, messenger, controller, pendingTransaction } =
        await setupPendingTransaction();
      const transactionConfirmedListener = vi.fn();
      messenger.subscribe(
        'MultichainTransactionsController:transactionConfirmed',
        transactionConfirmedListener,
      );

      rootMessenger.publish('AccountActivityService:transactionUpdated', {
        id: pendingTransaction.id,
        chain: pendingTransaction.chain,
        status: 'submitted',
        timestamp: Date.now(),
        from: 'from-address',
        to: 'to-address',
      });

      await waitForAllPromises();

      const entry =
        controller.state.nonEvmTransactions[mockBtcAccount.id][
          pendingTransaction.chain
        ];
      expect(
        entry.transactions.find((tx) => tx.id === pendingTransaction.id)
          ?.status,
      ).toBe('submitted');
      expect(transactionConfirmedListener).not.toHaveBeenCalled();
    });

    it('does not overwrite a transaction that already reached a terminal status', async () => {
      const confirmedTransaction = {
        ...mockTransactionResult.data[0],
        id: 'confirmed-tx-id',
        status: 'confirmed' as const,
      };
      const { rootMessenger, messenger, controller } = setupController();
      await waitForAllPromises();
      rootMessenger.publish('AccountsController:accountTransactionsUpdated', {
        transactions: {
          [mockBtcAccount.id]: [confirmedTransaction],
        },
      });
      const transactionFailedListener = vi.fn();
      messenger.subscribe(
        'MultichainTransactionsController:transactionFailed',
        transactionFailedListener,
      );

      rootMessenger.publish('AccountActivityService:transactionUpdated', {
        id: confirmedTransaction.id,
        chain: confirmedTransaction.chain,
        status: 'failed',
        timestamp: Date.now(),
        from: 'from-address',
        to: 'to-address',
      });

      await waitForAllPromises();

      const entry =
        controller.state.nonEvmTransactions[mockBtcAccount.id][
          confirmedTransaction.chain
        ];
      expect(
        entry.transactions.find((tx) => tx.id === confirmedTransaction.id)
          ?.status,
      ).toBe('confirmed');
      expect(transactionFailedListener).not.toHaveBeenCalled();
    });
  });

  describe('metadata', () => {
    it('includes expected state in debug snapshots', () => {
      const { controller } = setupController();

      expect(
        deriveStateFromMetadata(
          controller.state,
          controller.metadata,
          'includeInDebugSnapshot',
        ),
      ).toMatchInlineSnapshot(`{}`);
    });

    it('includes expected state in state logs', () => {
      const { controller } = setupController();

      expect(
        deriveStateFromMetadata(
          controller.state,
          controller.metadata,
          'includeInStateLogs',
        ),
      ).toMatchInlineSnapshot(`
        {
          "nonEvmTransactions": {},
        }
      `);
    });

    it('persists expected state', () => {
      const { controller } = setupController();

      expect(
        deriveStateFromMetadata(
          controller.state,
          controller.metadata,
          'persist',
        ),
      ).toMatchInlineSnapshot(`
        {
          "nonEvmTransactions": {},
        }
      `);
    });

    it('exposes expected state to UI', () => {
      const { controller } = setupController();

      expect(
        deriveStateFromMetadata(
          controller.state,
          controller.metadata,
          'usedInUi',
        ),
      ).toMatchInlineSnapshot(`
        {
          "nonEvmTransactions": {},
        }
      `);
    });
  });

  describe('token scanning', () => {
    const SOLANA_MAINNET_CHAIN = MultichainNetwork.Solana;
    const MINT_A = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
    const MINT_B = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB';
    const MINT_FEE = 'So11111111111111111111111111111111111111112';

    const createSolanaTokenTransaction = (
      id: string,
      mints: string[],
    ): Transaction => ({
      id,
      account: mockSolAccount.id,
      chain: SOLANA_MAINNET_CHAIN,
      type: 'receive' as const,
      status: 'confirmed' as const,
      timestamp: Date.now(),
      from: [],
      to: mints.map((mint) => ({
        address: mockSolAccount.address,
        asset: {
          unit: 'TOKEN',
          type: `${SOLANA_MAINNET_CHAIN}/token:${mint}` as CaipAssetType,
          amount: '1',
          fungible: true as const,
        },
      })),
      fees: [],
      events: [{ status: 'confirmed' as const, timestamp: Date.now() }],
    });

    it('extractTokensByChain dedupes by chain namespace and skips slip44 and non-fungible assets', () => {
      const tx1: Transaction = {
        id: 'tx-1',
        account: mockSolAccount.id,
        chain: SOLANA_MAINNET_CHAIN,
        type: 'swap' as const,
        status: 'confirmed' as const,
        timestamp: Date.now(),
        from: [
          {
            address: mockSolAccount.address,
            asset: {
              unit: 'USDC',
              type: `${SOLANA_MAINNET_CHAIN}/token:${MINT_A}` as CaipAssetType,
              amount: '10',
              fungible: true as const,
            },
          },
          {
            address: mockSolAccount.address,
            asset: {
              unit: 'SOL',
              type: `${SOLANA_MAINNET_CHAIN}/slip44:501` as CaipAssetType,
              amount: '1',
              fungible: true as const,
            },
          },
          {
            address: mockSolAccount.address,
            asset: null,
          },
        ],
        to: [
          {
            address: mockSolAccount.address,
            asset: {
              unit: 'USDC',
              type: `${SOLANA_MAINNET_CHAIN}/token:${MINT_A}` as CaipAssetType,
              amount: '10',
              fungible: true as const,
            },
          },
          {
            address: mockSolAccount.address,
            asset: {
              unit: 'USDT',
              type: `${SOLANA_MAINNET_CHAIN}/token:${MINT_B}` as CaipAssetType,
              amount: '5',
              fungible: true as const,
            },
          },
          {
            address: mockSolAccount.address,
            asset: {
              type: `${SOLANA_MAINNET_CHAIN}/token:NonFungibleMint` as CaipAssetType,
              fungible: false as const,
            } as unknown as NonNullable<Transaction['to'][number]['asset']>,
          },
        ],
        fees: [
          {
            type: 'base' as const,
            asset: {
              unit: 'WSOL',
              type: `${SOLANA_MAINNET_CHAIN}/token:${MINT_FEE}` as CaipAssetType,
              amount: '0.001',
              fungible: true as const,
            },
          },
          {
            type: 'base' as const,
            asset: {
              unit: 'SOL',
              type: `${SOLANA_MAINNET_CHAIN}/slip44:501` as CaipAssetType,
              amount: '0.000005',
              fungible: true as const,
            },
          },
        ],
        events: [{ status: 'confirmed' as const, timestamp: Date.now() }],
      };

      const tx2: Transaction = {
        ...createSolanaTokenTransaction('tx-2', [MINT_B]),
        chain: 'tron:728126428',
        to: [
          {
            address: 'TAddress',
            asset: {
              unit: 'USDT',
              type: 'tron:728126428/trc20:TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t',
              amount: '100',
              fungible: true as const,
            },
          },
        ],
      };

      const result = extractTokensByChain([tx1, tx2]);

      expect(result).toStrictEqual(
        new Map([
          ['solana', [MINT_A, MINT_B, MINT_FEE]],
          ['tron', ['TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t']],
        ]),
      );
    });

    it('extractTokensByChain includes trc20 and stellar asset namespaces and skips unsupported namespaces', () => {
      const fungibleMovement = (type: string): Transaction['from'][number] => ({
        address: 'address',
        asset: {
          unit: 'TOKEN',
          type: type as CaipAssetType,
          amount: '1',
          fungible: true as const,
        },
      });

      const tx: Transaction = {
        id: 'tx-multi-namespace',
        account: mockSolAccount.id,
        chain: 'tron:728126428',
        type: 'swap' as const,
        status: 'confirmed' as const,
        timestamp: Date.now(),
        from: [
          fungibleMovement(
            'tron:728126428/trc20:TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t',
          ),
          fungibleMovement('tron:728126428/trc10:1002000'),
          fungibleMovement('tron:728126428/slip44:195'),
        ],
        to: [
          fungibleMovement(
            'stellar:pubnet/asset:USDC-GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN',
          ),
          fungibleMovement('stellar:pubnet/slip44:148'),
          fungibleMovement(
            'eip155:1/erc20:0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
          ),
        ],
        fees: [],
        events: [{ status: 'confirmed' as const, timestamp: Date.now() }],
      };

      const result = extractTokensByChain([tx]);

      expect(result).toStrictEqual(
        new Map([
          ['tron', ['TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t']],
          [
            'stellar',
            ['USDC-GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN'],
          ],
        ]),
      );
    });

    it('scans tokens from persisted transactions on initialization', async () => {
      const persistedTx = createSolanaTokenTransaction('persisted-1', [
        MINT_A,
        MINT_B,
      ]);

      const { mockBulkScanTokens } = setupController({
        state: {
          nonEvmTransactions: {
            [mockSolAccount.id]: {
              [SOLANA_MAINNET_CHAIN]: {
                transactions: [persistedTx],
                next: null,
                lastUpdated: Date.now(),
              },
            },
          },
        },
        mocks: {
          listMultichainAccounts: [],
        },
      });

      await waitForAllPromises();

      expect(mockBulkScanTokens).toHaveBeenCalledTimes(1);
      expect(mockBulkScanTokens).toHaveBeenCalledWith({
        chainId: 'solana',
        tokens: [MINT_A, MINT_B],
      });
    });

    it('scans tokens from transactions fetched by updateTransactionsForAccount', async () => {
      const fetchedTx = createSolanaTokenTransaction('fetched-1', [MINT_A]);

      const { controller, mockBulkScanTokens, mockSnapHandleRequest } =
        setupController({
          mocks: {
            listMultichainAccounts: [mockSolAccount],
            handleRequestReturnValue: {
              data: [],
              next: null,
            },
          },
        });
      await waitForAllPromises();
      mockBulkScanTokens.mockClear();

      mockSnapHandleRequest.mockResolvedValueOnce({
        data: [fetchedTx],
        next: null,
      });

      await controller.updateTransactionsForAccount(mockSolAccount.id);
      await waitForAllPromises();

      expect(mockBulkScanTokens).toHaveBeenCalledTimes(1);
      expect(mockBulkScanTokens).toHaveBeenCalledWith({
        chainId: 'solana',
        tokens: [MINT_A],
      });
    });

    it('scans tokens from AccountsController:accountTransactionsUpdated events', async () => {
      const updatedTx = createSolanaTokenTransaction('updated-1', [MINT_B]);

      const { rootMessenger, mockBulkScanTokens } = setupController({
        mocks: {
          listMultichainAccounts: [],
        },
      });

      rootMessenger.publish('AccountsController:accountTransactionsUpdated', {
        transactions: {
          [mockSolAccount.id]: [updatedTx],
        },
      });

      await waitForAllPromises();

      expect(mockBulkScanTokens).toHaveBeenCalledTimes(1);
      expect(mockBulkScanTokens).toHaveBeenCalledWith({
        chainId: 'solana',
        tokens: [MINT_B],
      });
    });

    it('batches more than 100 tokens into chunks of 100 plus remainder', async () => {
      const mints = Array.from({ length: 125 }, (_, index) => `Mint${index}`);
      const largeTx = createSolanaTokenTransaction('large-1', mints);

      const { rootMessenger, mockBulkScanTokens } = setupController({
        mocks: {
          listMultichainAccounts: [],
        },
      });

      rootMessenger.publish('AccountsController:accountTransactionsUpdated', {
        transactions: {
          [mockSolAccount.id]: [largeTx],
        },
      });

      await waitForAllPromises();

      expect(mockBulkScanTokens).toHaveBeenCalledTimes(2);
      expect(mockBulkScanTokens).toHaveBeenNthCalledWith(1, {
        chainId: 'solana',
        tokens: mints.slice(0, 100),
      });
      expect(mockBulkScanTokens).toHaveBeenNthCalledWith(2, {
        chainId: 'solana',
        tokens: mints.slice(100),
      });
    });

    it('fails open and still stores transactions when bulkScanTokens rejects', async () => {
      const consoleErrorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => undefined);
      const tx = createSolanaTokenTransaction('fail-open-1', [MINT_A]);

      const { controller, rootMessenger, mockBulkScanTokens } = setupController(
        {
          mocks: {
            listMultichainAccounts: [],
          },
        },
      );
      mockBulkScanTokens.mockRejectedValueOnce(new Error('Scan API down'));

      rootMessenger.publish('AccountsController:accountTransactionsUpdated', {
        transactions: {
          [mockSolAccount.id]: [tx],
        },
      });

      await waitForAllPromises();

      expect(
        controller.state.nonEvmTransactions[mockSolAccount.id][
          SOLANA_MAINNET_CHAIN
        ].transactions,
      ).toStrictEqual([tx]);
      expect(consoleErrorSpy).toHaveBeenCalledWith(
        'Failed to scan transaction tokens:',
        expect.any(Error),
      );

      consoleErrorSpy.mockRestore();
    });

    it('completes token scan before storing transactions in state', async () => {
      let resolveScan!: () => void;
      const scanPromise = new Promise<Record<string, never>>((resolve) => {
        resolveScan = (): void => resolve({});
      });
      const tx = createSolanaTokenTransaction('ordered-1', [MINT_A]);

      const { controller, rootMessenger, mockBulkScanTokens } = setupController(
        {
          mocks: {
            listMultichainAccounts: [],
          },
        },
      );
      mockBulkScanTokens.mockReturnValueOnce(scanPromise);

      rootMessenger.publish('AccountsController:accountTransactionsUpdated', {
        transactions: {
          [mockSolAccount.id]: [tx],
        },
      });

      await waitForAllPromises();

      // Transaction is not stored while the scan is still in flight.
      expect(
        controller.state.nonEvmTransactions[mockSolAccount.id],
      ).toBeUndefined();

      resolveScan();
      await waitForAllPromises();

      expect(
        controller.state.nonEvmTransactions[mockSolAccount.id][
          SOLANA_MAINNET_CHAIN
        ].transactions,
      ).toStrictEqual([tx]);
    });
  });
});
