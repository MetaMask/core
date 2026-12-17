import { Bip44Account, isBip44Account } from '@metamask/account-api';
import { mnemonicPhraseToBytes } from '@metamask/key-tree';
import type {
  CreateAccountOptions,
  KeyringAccount,
} from '@metamask/keyring-api';
import {
  AccountCreationType,
  BtcAccountType,
  EthAccountType,
  SolAccountType,
  TrxAccountType,
  XlmAccountType,
} from '@metamask/keyring-api';
import type { Keyring } from '@metamask/keyring-api/v2';
import { KeyringType } from '@metamask/keyring-api/v2';
import type { KeyringObject } from '@metamask/keyring-controller';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';

import type { RootMessenger, MockAccountProvider } from '../tests/index.js';
import {
  MOCK_HARDWARE_ACCOUNT_1,
  MOCK_HD_ACCOUNT_1,
  MOCK_HD_ACCOUNT_2,
  MOCK_MNEMONIC,
  MOCK_SNAP_ACCOUNT_1,
  MOCK_SNAP_ACCOUNT_2,
  MOCK_SOL_ACCOUNT_1,
  MockAccountBuilder,
} from '../tests/index.js';
import {
  MOCK_HD_KEYRING_1,
  MOCK_HD_KEYRING_2,
  getMultichainAccountServiceMessenger,
  getRootMessenger,
  makeMockAccountProvider,
  setupBip44AccountProvider,
} from '../tests/index.js';
import { traceFallback } from './analytics/index.js';
import { isPerfEnabled, withLocalPerfTrace } from './analytics/perf.js';
import type {
  MultichainAccountServiceOptions,
  RemoveMultichainAccountWalletFailureContext,
} from './MultichainAccountService.js';
import { MultichainAccountService } from './MultichainAccountService.js';
import { MultichainAccountWallet } from './MultichainAccountWallet.js';
import { AccountProviderWrapper } from './providers/AccountProviderWrapper.js';
import {
  BTC_ACCOUNT_PROVIDER_NAME,
  BtcAccountProvider,
} from './providers/BtcAccountProvider.js';
import {
  EVM_ACCOUNT_PROVIDER_NAME,
  EvmAccountProvider,
} from './providers/EvmAccountProvider.js';
import type { Bip44AccountProvider } from './providers/index.js';
import { TimeoutError } from './providers/index.js';
import {
  SOL_ACCOUNT_PROVIDER_NAME,
  SolAccountProvider,
} from './providers/SolAccountProvider.js';
import {
  TRX_ACCOUNT_PROVIDER_NAME,
  TrxAccountProvider,
} from './providers/TrxAccountProvider.js';
import {
  XLM_ACCOUNT_PROVIDER_NAME,
  XlmAccountProvider,
} from './providers/XlmAccountProvider.js';
import type { MultichainAccountServiceMessenger } from './types.js';
import type { SentryError } from './utils.js';

// Mock perf helpers so tests can control isPerfEnabled() without setting DEBUG env var.
vi.mock('./analytics/perf', () => ({
  isPerfEnabled: vi.fn().mockReturnValue(false),
  withLocalPerfTrace: vi.fn((trace) => trace),
}));

// Mock providers.
vi.mock('./providers/EvmAccountProvider', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('./providers/EvmAccountProvider.js')
  >()),
  EvmAccountProvider: vi.fn(),
}));
vi.mock('./providers/SolAccountProvider', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('./providers/SolAccountProvider.js')
  >()),
  SolAccountProvider: vi.fn(),
}));
vi.mock('./providers/BtcAccountProvider', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('./providers/BtcAccountProvider.js')
  >()),
  BtcAccountProvider: vi.fn(),
}));
vi.mock('./providers/TrxAccountProvider', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('./providers/TrxAccountProvider.js')
  >()),
  TrxAccountProvider: vi.fn(),
}));
vi.mock('./providers/XlmAccountProvider', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('./providers/XlmAccountProvider.js')
  >()),
  XlmAccountProvider: vi.fn(),
}));

type Mocks = {
  // eslint-disable-next-line @typescript-eslint/naming-convention
  KeyringController: {
    keyrings: KeyringObject[];
    getState: Mock;
    getKeyringsByType: Mock;
    addNewKeyring: Mock;
    createNewVaultAndKeychain: Mock;
    createNewVaultAndRestore: Mock;
    withKeyring: Mock;
    removeAccount: Mock;
  };
  // eslint-disable-next-line @typescript-eslint/naming-convention
  AccountsController: {
    listMultichainAccounts: Mock;
  };
  // eslint-disable-next-line @typescript-eslint/naming-convention
  ErrorReportingService: {
    captureException: Mock;
  };
  // eslint-disable-next-line @typescript-eslint/naming-convention
  EvmAccountProvider: MockAccountProvider;
  // eslint-disable-next-line @typescript-eslint/naming-convention
  SolAccountProvider: MockAccountProvider;
  // eslint-disable-next-line @typescript-eslint/naming-convention
  BtcAccountProvider: MockAccountProvider;
  // eslint-disable-next-line @typescript-eslint/naming-convention
  TrxAccountProvider: MockAccountProvider;
  // eslint-disable-next-line @typescript-eslint/naming-convention
  XlmAccountProvider: MockAccountProvider;
};

function mockAccountProvider<Provider extends Bip44AccountProvider>(
  providerClass: new (messenger: MultichainAccountServiceMessenger) => Provider,
  mocks: MockAccountProvider,
  accounts: KeyringAccount[],
  idx: number,
  _type: KeyringAccount['type'],
): void {
  vi.mocked(providerClass).mockImplementation(function (...args) {
    mocks.constructor(...args);
    return mocks as unknown as Provider;
  });

  setupBip44AccountProvider({
    mocks,
    accounts,
    index: idx,
  });

  // Provide stable provider name and compatibility logic for grouping
  if (providerClass === (EvmAccountProvider as unknown)) {
    mocks.getName.mockReturnValue(EVM_ACCOUNT_PROVIDER_NAME);
    mocks.isAccountCompatible?.mockImplementation(
      (account: KeyringAccount) => account.type === EthAccountType.Eoa,
    );
  } else if (providerClass === (SolAccountProvider as unknown)) {
    mocks.getName.mockReturnValue(SOL_ACCOUNT_PROVIDER_NAME);
    mocks.isAccountCompatible?.mockImplementation(
      (account: KeyringAccount) => account.type === SolAccountType.DataAccount,
    );
  } else if (providerClass === (BtcAccountProvider as unknown)) {
    mocks.getName.mockReturnValue(BTC_ACCOUNT_PROVIDER_NAME);
    mocks.isAccountCompatible?.mockImplementation(
      (account: KeyringAccount) => account.type === BtcAccountType.P2wpkh,
    );
  } else if (providerClass === (TrxAccountProvider as unknown)) {
    mocks.getName.mockReturnValue(TRX_ACCOUNT_PROVIDER_NAME);
    mocks.isAccountCompatible?.mockImplementation(
      (account: KeyringAccount) => account.type === TrxAccountType.Eoa,
    );
  } else if (providerClass === (XlmAccountProvider as unknown)) {
    mocks.getName.mockReturnValue(XLM_ACCOUNT_PROVIDER_NAME);
    mocks.isAccountCompatible?.mockImplementation(
      (account: KeyringAccount) => account.type === XlmAccountType.Account,
    );
  }

  // Mirror production behavior: a provider's tracked account IDs are only
  // those it can manage (per `isAccountCompatible`). `setupBip44AccountProvider`
  // initially populates every provider with every account, so we re-filter
  // here once the compatibility predicate has been wired up.
  const compatiblePredicate = mocks.isAccountCompatible.getMockImplementation();
  if (compatiblePredicate) {
    mocks.accounts = new Set(
      accounts
        .filter((account) =>
          compatiblePredicate(account as Bip44Account<KeyringAccount>),
        )
        .map((account) => account.id),
    );
  }
}

async function setup({
  rootMessenger = getRootMessenger(),
  keyrings = [MOCK_HD_KEYRING_1, MOCK_HD_KEYRING_2],
  accounts,
  providers,
  providerConfigs,
  config,
}: {
  rootMessenger?: RootMessenger;
  keyrings?: KeyringObject[];
  accounts?: KeyringAccount[];
  providers?: MultichainAccountServiceOptions['providers'];
  providerConfigs?: MultichainAccountServiceOptions['providerConfigs'];
  config?: MultichainAccountServiceOptions['config'];
} = {}): Promise<{
  service: MultichainAccountService;
  rootMessenger: RootMessenger;
  messenger: MultichainAccountServiceMessenger;
  mocks: Mocks;
}> {
  const mocks: Mocks = {
    KeyringController: {
      keyrings,
      getState: vi.fn(),
      getKeyringsByType: vi.fn(),
      addNewKeyring: vi.fn(),
      createNewVaultAndKeychain: vi.fn(),
      createNewVaultAndRestore: vi.fn(),
      withKeyring: vi.fn(),
      removeAccount: vi.fn(),
    },
    AccountsController: {
      listMultichainAccounts: vi.fn(),
    },
    ErrorReportingService: {
      captureException: vi.fn(),
    },
    EvmAccountProvider: makeMockAccountProvider(),
    SolAccountProvider: makeMockAccountProvider(),
    BtcAccountProvider: makeMockAccountProvider(),
    TrxAccountProvider: makeMockAccountProvider(),
    XlmAccountProvider: makeMockAccountProvider(),
  };

  // Required for the `assert` on `MultichainAccountWallet.createMultichainAccountGroup`.
  Object.setPrototypeOf(mocks.EvmAccountProvider, EvmAccountProvider.prototype);

  mocks.KeyringController.getState.mockImplementation(() => ({
    isUnlocked: true,
    keyrings: mocks.KeyringController.keyrings,
  }));

  rootMessenger.registerActionHandler(
    'KeyringController:getState',
    mocks.KeyringController.getState,
  );

  rootMessenger.registerActionHandler(
    'KeyringController:getKeyringsByType',
    mocks.KeyringController.getKeyringsByType,
  );

  rootMessenger.registerActionHandler(
    'KeyringController:addNewKeyring',
    mocks.KeyringController.addNewKeyring,
  );

  rootMessenger.registerActionHandler(
    'KeyringController:createNewVaultAndKeychain',
    mocks.KeyringController.createNewVaultAndKeychain,
  );

  rootMessenger.registerActionHandler(
    'KeyringController:createNewVaultAndRestore',
    mocks.KeyringController.createNewVaultAndRestore,
  );

  rootMessenger.registerActionHandler(
    'KeyringController:removeAccount',
    mocks.KeyringController.removeAccount,
  );

  if (accounts) {
    mocks.AccountsController.listMultichainAccounts.mockImplementation(
      () => accounts,
    );

    rootMessenger.registerActionHandler(
      'AccountsController:listMultichainAccounts',
      mocks.AccountsController.listMultichainAccounts,
    );

    // Because we mock the entire class, this static field gets set to undefined, so we
    // force it here.
    EvmAccountProvider.NAME = EVM_ACCOUNT_PROVIDER_NAME;
    SolAccountProvider.NAME = SOL_ACCOUNT_PROVIDER_NAME;
    BtcAccountProvider.NAME = BTC_ACCOUNT_PROVIDER_NAME;
    TrxAccountProvider.NAME = TRX_ACCOUNT_PROVIDER_NAME;
    XlmAccountProvider.NAME = XLM_ACCOUNT_PROVIDER_NAME;

    mockAccountProvider<EvmAccountProvider>(
      EvmAccountProvider,
      mocks.EvmAccountProvider,
      accounts,
      0,
      EthAccountType.Eoa,
    );
    mockAccountProvider<SolAccountProvider>(
      SolAccountProvider,
      mocks.SolAccountProvider,
      accounts,
      1,
      SolAccountType.DataAccount,
    );
    mockAccountProvider<BtcAccountProvider>(
      BtcAccountProvider,
      mocks.BtcAccountProvider,
      accounts,
      2,
      BtcAccountType.P2wpkh,
    );
    mockAccountProvider<TrxAccountProvider>(
      TrxAccountProvider,
      mocks.TrxAccountProvider,
      accounts,
      3,
      TrxAccountType.Eoa,
    );
    mockAccountProvider<XlmAccountProvider>(
      XlmAccountProvider,
      mocks.XlmAccountProvider,
      accounts,
      4,
      XlmAccountType.Account,
    );
  }

  const messenger = getMultichainAccountServiceMessenger(rootMessenger);

  const service = new MultichainAccountService({
    messenger,
    providers,
    providerConfigs,
    config,
  });

  await service.ensureReady();

  return {
    service,
    rootMessenger,
    messenger,
    mocks,
  };
}

describe('MultichainAccountService', () => {
  describe('ensureReady', () => {
    it('publishes initial group and wallet statuses', async () => {
      const { service, rootMessenger } = await setup({
        accounts: [MOCK_HD_ACCOUNT_1],
      });
      const groupStatusChange = vi.fn();
      const walletStatusChange = vi.fn();
      rootMessenger.subscribe(
        'MultichainAccountService:groupStatusChange',
        groupStatusChange,
      );
      rootMessenger.subscribe(
        'MultichainAccountService:walletStatusChange',
        walletStatusChange,
      );

      await service.ensureReady();

      expect(groupStatusChange).toHaveBeenCalledTimes(1);
      expect(walletStatusChange).toHaveBeenCalledTimes(1);
      const wallet = service.getMultichainAccountWallet({
        entropySource: MOCK_HD_KEYRING_1.metadata.id,
      });
      const group = wallet.getMultichainAccountGroup(0);
      expect(groupStatusChange).toHaveBeenCalledWith(group?.id, group?.status);
      expect(walletStatusChange).toHaveBeenCalledWith(wallet.id, 'ready');
    });

    it('rebuilds the wallet index when called again', async () => {
      const { service, rootMessenger, mocks } = await setup({
        accounts: [MOCK_HD_ACCOUNT_1],
      });
      const entropySource = MOCK_HD_ACCOUNT_1.options.entropy.id;
      expect(
        service.getMultichainAccountGroups({ entropySource }),
      ).toHaveLength(1);

      mocks.AccountsController.listMultichainAccounts.mockReturnValue([]);
      await rootMessenger.call('MultichainAccountService:ensureReady');

      expect(() =>
        service.getMultichainAccountGroups({ entropySource }),
      ).toThrow('Unknown wallet, no wallet matching this entropy source');
    });
  });

  describe('constructor', () => {
    it('forwards configs to each provider', async () => {
      const providerConfigs: MultichainAccountServiceOptions['providerConfigs'] =
        {
          // NOTE: We use constants here, since `*AccountProvider` are mocked, thus, their `.NAME` will
          // be `undefined`.
          [EVM_ACCOUNT_PROVIDER_NAME]: {
            discovery: {
              timeoutMs: 1000,
              maxAttempts: 2,
              backOffMs: 1000,
            },
          },
          [SOL_ACCOUNT_PROVIDER_NAME]: {
            maxConcurrency: 3,
            discovery: {
              timeoutMs: 5000,
              maxAttempts: 4,
              backOffMs: 2000,
            },
            createAccounts: {
              timeoutMs: 3000,
            },
          },
          [XLM_ACCOUNT_PROVIDER_NAME]: {
            maxConcurrency: 1,
            discovery: {
              timeoutMs: 2000,
              maxAttempts: 3,
              backOffMs: 1000,
            },
            createAccounts: {
              timeoutMs: 3000,
            },
          },
        };

      const { mocks, messenger } = await setup({
        accounts: [MOCK_HD_ACCOUNT_1, MOCK_SOL_ACCOUNT_1],
        providerConfigs,
      });

      expect(mocks.EvmAccountProvider.constructor).toHaveBeenCalledWith(
        messenger,
        providerConfigs?.[EVM_ACCOUNT_PROVIDER_NAME],
        expect.any(Function), // TraceCallback
      );
      expect(mocks.SolAccountProvider.constructor).toHaveBeenCalledWith(
        messenger,
        providerConfigs?.[SOL_ACCOUNT_PROVIDER_NAME],
        expect.any(Function), // TraceCallback
      );
      expect(mocks.XlmAccountProvider.constructor).toHaveBeenCalledWith(
        messenger,
        providerConfigs?.[XLM_ACCOUNT_PROVIDER_NAME],
        expect.any(Function), // TraceCallback
      );
    });

    it('passes traceFallback to providers when no config.trace is provided and perf is disabled', async () => {
      vi.mocked(isPerfEnabled).mockReturnValue(false);

      const { mocks, messenger } = await setup({
        accounts: [MOCK_HD_ACCOUNT_1, MOCK_SOL_ACCOUNT_1],
      });

      expect(withLocalPerfTrace).not.toHaveBeenCalled();
      expect(mocks.EvmAccountProvider.constructor).toHaveBeenCalledWith(
        messenger,
        undefined,
        traceFallback,
      );
      expect(mocks.SolAccountProvider.constructor).toHaveBeenCalledWith(
        messenger,
        undefined,
        traceFallback,
      );
    });

    it('passes config.trace to providers when provided and perf is disabled', async () => {
      vi.mocked(isPerfEnabled).mockReturnValue(false);
      const customTrace = vi.fn();

      const { mocks, messenger } = await setup({
        accounts: [MOCK_HD_ACCOUNT_1, MOCK_SOL_ACCOUNT_1],
        config: { trace: customTrace },
      });

      expect(withLocalPerfTrace).not.toHaveBeenCalled();
      expect(mocks.EvmAccountProvider.constructor).toHaveBeenCalledWith(
        messenger,
        undefined,
        customTrace,
      );
      expect(mocks.SolAccountProvider.constructor).toHaveBeenCalledWith(
        messenger,
        undefined,
        customTrace,
      );
    });

    it('wraps trace with local perf trace and passes it to providers when perf is enabled', async () => {
      vi.mocked(isPerfEnabled).mockReturnValue(true);
      const wrappedTrace = vi.fn();
      vi.mocked(withLocalPerfTrace).mockReturnValue(wrappedTrace);

      const { mocks, messenger } = await setup({
        accounts: [MOCK_HD_ACCOUNT_1, MOCK_SOL_ACCOUNT_1],
      });

      expect(withLocalPerfTrace).toHaveBeenCalledTimes(1);
      expect(withLocalPerfTrace).toHaveBeenCalledWith(traceFallback);
      expect(mocks.EvmAccountProvider.constructor).toHaveBeenCalledWith(
        messenger,
        undefined,
        wrappedTrace,
      );
      expect(mocks.SolAccountProvider.constructor).toHaveBeenCalledWith(
        messenger,
        undefined,
        wrappedTrace,
      );
    });

    it('wraps config.trace with local perf trace when perf is enabled', async () => {
      vi.mocked(isPerfEnabled).mockReturnValue(true);
      const customTrace = vi.fn();
      const wrappedTrace = vi.fn();
      vi.mocked(withLocalPerfTrace).mockReturnValue(wrappedTrace);

      const { mocks } = await setup({
        accounts: [MOCK_HD_ACCOUNT_1, MOCK_SOL_ACCOUNT_1],
        config: { trace: customTrace },
      });

      expect(withLocalPerfTrace).toHaveBeenCalledWith(customTrace);
      expect(mocks.EvmAccountProvider.constructor).toHaveBeenCalledWith(
        expect.anything(),
        undefined,
        wrappedTrace,
      );
    });

    it('allows optional configs for some providers', async () => {
      const providerConfigs: MultichainAccountServiceOptions['providerConfigs'] =
        {
          // NOTE: We use constants here, since `*AccountProvider` are mocked, thus, their `.NAME` will
          // be `undefined`.
          [SOL_ACCOUNT_PROVIDER_NAME]: {
            maxConcurrency: 3,
            discovery: {
              timeoutMs: 5000,
              maxAttempts: 4,
              backOffMs: 2000,
            },
            createAccounts: {
              timeoutMs: 3000,
            },
          },
          // No `EVM_ACCOUNT_PROVIDER_NAME`, cause it's optional in this test.
        };

      const { mocks, messenger } = await setup({
        accounts: [MOCK_HD_ACCOUNT_1, MOCK_SOL_ACCOUNT_1],
        providerConfigs,
      });

      expect(mocks.EvmAccountProvider.constructor).toHaveBeenCalledWith(
        messenger,
        undefined,
        expect.any(Function), // TraceCallback
      );
      expect(mocks.SolAccountProvider.constructor).toHaveBeenCalledWith(
        messenger,
        providerConfigs?.[SOL_ACCOUNT_PROVIDER_NAME],
        expect.any(Function), // TraceCallback
      );
    });

    it('throws if a custom provider reuses a built-in provider name', async () => {
      const duplicateProvider = makeMockAccountProvider();
      duplicateProvider.getName.mockReturnValue(XLM_ACCOUNT_PROVIDER_NAME);

      await expect(
        setup({
          accounts: [MOCK_HD_ACCOUNT_1],
          providers: [duplicateProvider as unknown as Bip44AccountProvider],
        }),
      ).rejects.toThrow(
        `Duplicate account provider name "${XLM_ACCOUNT_PROVIDER_NAME}". Custom providers must not reuse a built-in or already-registered provider name.`,
      );
    });

    it('throws if two custom providers share the same name', async () => {
      const firstProvider = makeMockAccountProvider();
      firstProvider.getName.mockReturnValue('CustomProvider');
      const secondProvider = makeMockAccountProvider();
      secondProvider.getName.mockReturnValue('CustomProvider');

      await expect(
        setup({
          accounts: [MOCK_HD_ACCOUNT_1],
          providers: [
            firstProvider as unknown as Bip44AccountProvider,
            secondProvider as unknown as Bip44AccountProvider,
          ],
        }),
      ).rejects.toThrow(
        'Duplicate account provider name "CustomProvider". Custom providers must not reuse a built-in or already-registered provider name.',
      );
    });
  });

  describe('getMultichainAccountGroups', () => {
    it('gets multichain accounts', async () => {
      const { service } = await setup({
        accounts: [
          // Wallet 1:
          MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
            .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
            .withGroupIndex(0)
            .get(),
          MockAccountBuilder.from(MOCK_SNAP_ACCOUNT_1)
            .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
            .withGroupIndex(0)
            .get(),
          // Wallet 2:
          MockAccountBuilder.from(MOCK_HD_ACCOUNT_2)
            .withEntropySource(MOCK_HD_KEYRING_2.metadata.id)
            .withGroupIndex(0)
            .get(),
          // Not HD accounts
          MOCK_SNAP_ACCOUNT_2,
          MOCK_HARDWARE_ACCOUNT_1,
        ],
      });

      expect(
        service.getMultichainAccountGroups({
          entropySource: MOCK_HD_KEYRING_1.metadata.id,
        }),
      ).toHaveLength(1);
      expect(
        service.getMultichainAccountGroups({
          entropySource: MOCK_HD_KEYRING_2.metadata.id,
        }),
      ).toHaveLength(1);
    });

    it('gets multichain accounts with multiple wallets', async () => {
      const { service } = await setup({
        accounts: [
          // Wallet 1:
          MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
            .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
            .withGroupIndex(0)
            .get(),
          MockAccountBuilder.from(MOCK_SNAP_ACCOUNT_1)
            .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
            .withGroupIndex(1)
            .get(),
        ],
      });

      const groups = service.getMultichainAccountGroups({
        entropySource: MOCK_HD_KEYRING_1.metadata.id,
      });
      expect(groups).toHaveLength(2); // Group index 0 + 1.

      const internalAccounts0 = groups[0].getAccounts();
      expect(internalAccounts0).toHaveLength(1); // Just EVM.
      expect(internalAccounts0[0].type).toBe(EthAccountType.Eoa);

      const internalAccounts1 = groups[1].getAccounts();
      expect(internalAccounts1).toHaveLength(1); // Just SOL.
      expect(internalAccounts1[0].type).toBe(SolAccountType.DataAccount);
    });

    it('throws if trying to access an unknown wallet', async () => {
      const { service } = await setup({
        keyrings: [MOCK_HD_KEYRING_1],
        accounts: [
          // Wallet 1:
          MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
            .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
            .withGroupIndex(0)
            .get(),
        ],
      });

      // Wallet 2 should not exist, thus, this should throw.
      expect(() =>
        // NOTE: We use `getMultichainAccountGroups` which uses `#getWallet` under the hood.
        service.getMultichainAccountGroups({
          entropySource: MOCK_HD_KEYRING_2.metadata.id,
        }),
      ).toThrow('Unknown wallet, no wallet matching this entropy source');
    });
  });

  describe('getMultichainAccountGroup', () => {
    it('gets a specific multichain account', async () => {
      const accounts = [
        // Wallet 1:
        MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
          .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
          .withGroupIndex(0)
          .get(),
        MockAccountBuilder.from(MOCK_HD_ACCOUNT_2)
          .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
          .withGroupIndex(1)
          .get(),
      ];
      const { service } = await setup({
        accounts,
      });

      const groupIndex = 1;
      const group = service.getMultichainAccountGroup({
        entropySource: MOCK_HD_KEYRING_1.metadata.id,
        groupIndex,
      });
      expect(group.groupIndex).toBe(groupIndex);

      const internalAccounts = group.getAccounts();
      expect(internalAccounts).toHaveLength(1);
      expect(internalAccounts[0]).toStrictEqual(accounts[1]);
    });

    it('throws if trying to access an out-of-bound group index', async () => {
      const { service } = await setup({
        accounts: [
          // Wallet 1:
          MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
            .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
            .withGroupIndex(0)
            .get(),
        ],
      });

      const groupIndex = 1;
      expect(() =>
        service.getMultichainAccountGroup({
          entropySource: MOCK_HD_KEYRING_1.metadata.id,
          groupIndex,
        }),
      ).toThrow(`No multichain account for index: ${groupIndex}`);
    });
  });

  describe('createNextMultichainAccountGroup', () => {
    it('creates the next multichain account group', async () => {
      const mockEvmAccount = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(0)
        .get();

      const { service, mocks } = await setup({ accounts: [mockEvmAccount] });

      // Groups cannot be empty, we need mock the next account creation too.
      const mockNextEvmAccount = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withUuid()
        .withGroupIndex(1)
        .get();
      mocks.EvmAccountProvider.createAccounts.mockResolvedValueOnce([
        mockNextEvmAccount,
      ]);

      const nextGroup = await service.createNextMultichainAccountGroup({
        entropySource: MOCK_HD_KEYRING_1.metadata.id,
      });
      expect(nextGroup.groupIndex).toBe(1);

      // We always fetch account objects from the provider, so we also have
      // to mock this.
      mocks.EvmAccountProvider.getAccount.mockReturnValueOnce(
        mockNextEvmAccount,
      );
      const accounts = nextGroup.getAccounts();
      expect(mocks.EvmAccountProvider.getAccount).toHaveBeenCalledWith(
        mockNextEvmAccount.id,
      );
      expect(accounts).toHaveLength(1);
      expect(accounts[0]).toStrictEqual(mockNextEvmAccount);
    });

    it('emits multichainAccountGroupCreated event when creating next group', async () => {
      const mockEvmAccount = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(0)
        .get();

      const { service, messenger, mocks } = await setup({
        accounts: [mockEvmAccount],
      });
      const publishSpy = vi.spyOn(messenger, 'publish');

      // Groups cannot be empty, we need mock the next account creation too.
      const mockNextEvmAccount = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withUuid()
        .withGroupIndex(1)
        .get();
      mocks.EvmAccountProvider.createAccounts.mockResolvedValueOnce([
        mockNextEvmAccount,
      ]);

      const nextGroup = await service.createNextMultichainAccountGroup({
        entropySource: MOCK_HD_KEYRING_1.metadata.id,
      });

      expect(publishSpy).toHaveBeenCalledWith(
        'MultichainAccountService:multichainAccountGroupCreated',
        nextGroup,
      );
    });
  });

  describe('createMultichainAccountGroup', () => {
    it('creates a multichain account group with the given group index', async () => {
      const mockEvmAccount = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(0)
        .get();
      const mockSolAccount = MockAccountBuilder.from(MOCK_HD_ACCOUNT_2)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(1)
        .get();

      const { service } = await setup({
        accounts: [mockEvmAccount, mockSolAccount],
      });

      const firstGroup = await service.createMultichainAccountGroup({
        entropySource: MOCK_HD_KEYRING_1.metadata.id,
        groupIndex: 0,
      });

      const secondGroup = await service.createMultichainAccountGroup({
        entropySource: MOCK_HD_KEYRING_1.metadata.id,
        groupIndex: 1,
      });

      expect(firstGroup.groupIndex).toBe(0);
      expect(firstGroup.getAccounts()).toHaveLength(1);
      expect(firstGroup.getAccounts()[0]).toStrictEqual(mockEvmAccount);

      expect(secondGroup.groupIndex).toBe(1);
      expect(secondGroup.getAccounts()).toHaveLength(1);
      expect(secondGroup.getAccounts()[0]).toStrictEqual(mockSolAccount);
    });

    it('emits multichainAccountGroupCreated event when creating specific group', async () => {
      const mockEvmAccount = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(0)
        .get();

      const { service, messenger, mocks } = await setup({
        accounts: [mockEvmAccount],
      });
      const publishSpy = vi.spyOn(messenger, 'publish');

      // Groups cannot be empty, we need mock the next account creation too.
      const mockEvmAccount1 = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withUuid()
        .withGroupIndex(1)
        .get();
      mocks.EvmAccountProvider.createAccounts.mockResolvedValueOnce([
        mockEvmAccount1,
      ]);

      const group = await service.createMultichainAccountGroup({
        entropySource: MOCK_HD_KEYRING_1.metadata.id,
        groupIndex: 1,
      });

      expect(publishSpy).toHaveBeenCalledWith(
        'MultichainAccountService:multichainAccountGroupCreated',
        group,
      );
    });
  });

  describe('createMultichainAccountGroups', () => {
    it('creates multiple multichain account groups up to toGroupIndex', async () => {
      // Start with group 0 existing to initialize the wallet.
      const mockEvmAccount0 = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(0)
        .get();
      const mockSolAccount0 = MockAccountBuilder.from(MOCK_SOL_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(0)
        .get();

      const { service, mocks } = await setup({
        accounts: [mockEvmAccount0, mockSolAccount0],
      });

      // Mock accounts that will be returned when creating groups 1, 2.
      const mockEvmAccount1 = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(1)
        .get();
      const mockEvmAccount2 = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(2)
        .get();

      const mockSolAccount1 = MockAccountBuilder.from(MOCK_SOL_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(1)
        .get();
      const mockSolAccount2 = MockAccountBuilder.from(MOCK_SOL_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(2)
        .get();

      // Mock EVM provider to return new accounts for range 1-2.
      mocks.EvmAccountProvider.createAccounts.mockResolvedValueOnce([
        mockEvmAccount1,
        mockEvmAccount2,
      ]);

      // Mock SOL provider for new groups.
      mocks.SolAccountProvider.createAccounts.mockResolvedValueOnce([
        mockSolAccount1,
      ]);
      mocks.SolAccountProvider.createAccounts.mockResolvedValueOnce([
        mockSolAccount2,
      ]);

      const groups = await service.createMultichainAccountGroups({
        entropySource: MOCK_HD_KEYRING_1.metadata.id,
        toGroupIndex: 2,
      });

      expect(groups).toHaveLength(3);
      expect(groups[0].groupIndex).toBe(0); // Existing group.
      expect(groups[1].groupIndex).toBe(1); // New group.
      expect(groups[2].groupIndex).toBe(2); // New group.

      // Verify EVM provider was called with range for new groups.
      expect(mocks.EvmAccountProvider.createAccounts).toHaveBeenCalledWith({
        type: AccountCreationType.Bip44DeriveIndexRange,
        entropySource: MOCK_HD_KEYRING_1.metadata.id,
        range: {
          from: 1,
          to: 2,
        },
      });
    });

    it('creates multiple groups via messenger action handler', async () => {
      const mockEvmAccount0 = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(0)
        .get();
      const mockEvmAccount1 = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(1)
        .get();

      const { messenger } = await setup({
        accounts: [mockEvmAccount0, mockEvmAccount1],
      });

      const groups = await messenger.call(
        'MultichainAccountService:createMultichainAccountGroups',
        {
          entropySource: MOCK_HD_KEYRING_1.metadata.id,
          toGroupIndex: 1,
        },
      );

      expect(groups).toHaveLength(2);
      expect(groups[0].groupIndex).toBe(0);
      expect(groups[1].groupIndex).toBe(1);
    });

    it('publishes multichainAccountGroupCreated events for each new group', async () => {
      // Start with group 0 existing to initialize the wallet.
      const mockEvmAccount0 = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(0)
        .get();
      const mockSolAccount0 = MockAccountBuilder.from(MOCK_SOL_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(0)
        .get();

      const { service, messenger, mocks } = await setup({
        accounts: [mockEvmAccount0, mockSolAccount0],
      });

      const mockEvmAccount1 = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(1)
        .get();
      const mockSolAccount1 = MockAccountBuilder.from(MOCK_SOL_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(1)
        .get();

      // Mock EVM provider to return account for group 1.
      mocks.EvmAccountProvider.createAccounts.mockResolvedValueOnce([
        mockEvmAccount1,
      ]);

      // Mock SOL provider for group 1.
      mocks.SolAccountProvider.createAccounts.mockResolvedValueOnce([
        mockSolAccount1,
      ]);

      const publishSpy = vi.spyOn(messenger, 'publish');

      await service.createMultichainAccountGroups({
        entropySource: MOCK_HD_KEYRING_1.metadata.id,
        toGroupIndex: 1,
      });

      // Should publish event for the new group (group 1).
      // Group 0 already existed, so it shouldn't publish an event for it.
      expect(publishSpy).toHaveBeenCalledWith(
        'MultichainAccountService:multichainAccountGroupCreated',
        expect.objectContaining({ groupIndex: 1 }),
      );
    });
  });

  describe('alignWallets', () => {
    it('aligns all multichain account wallets', async () => {
      const mockEvmAccount1 = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(0)
        .get();
      const mockSolAccount1 = MockAccountBuilder.from(MOCK_SOL_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_2.metadata.id)
        .withGroupIndex(0)
        .get();
      const { service, mocks } = await setup({
        accounts: [mockEvmAccount1, mockSolAccount1],
      });

      await service.alignWallets();

      expect(mocks.EvmAccountProvider.createAccounts).toHaveBeenCalledWith({
        type: AccountCreationType.Bip44DeriveIndexRange,
        entropySource: MOCK_HD_KEYRING_2.metadata.id,
        range: { from: 0, to: 0 },
      });
      expect(mocks.SolAccountProvider.createAccounts).toHaveBeenCalledWith({
        type: AccountCreationType.Bip44DeriveIndexRange,
        entropySource: MOCK_HD_KEYRING_1.metadata.id,
        range: { from: 0, to: 0 },
      });
    });
  });

  describe('alignWallet', () => {
    it('aligns a specific multichain account wallet', async () => {
      const mockEvmAccount1 = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(0)
        .get();
      const mockSolAccount1 = MockAccountBuilder.from(MOCK_SOL_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_2.metadata.id)
        .withGroupIndex(0)
        .get();
      const { service, mocks } = await setup({
        accounts: [mockEvmAccount1, mockSolAccount1],
      });

      await service.alignWallet(MOCK_HD_KEYRING_1.metadata.id);

      expect(mocks.SolAccountProvider.createAccounts).toHaveBeenCalledWith({
        type: AccountCreationType.Bip44DeriveIndexRange,
        entropySource: MOCK_HD_KEYRING_1.metadata.id,
        range: { from: 0, to: 0 },
      });
    });
  });

  describe('removeMultichainAccountWallet', () => {
    const makeWalletAccount = <Account extends KeyringAccount>(
      template: Account,
    ): Account =>
      MockAccountBuilder.from(template)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(0)
        .get();

    it('calls deleteAccounts on the EVM provider for an EVM-only wallet and removes the wallet', async () => {
      const mockEvmAccount = makeWalletAccount(MOCK_HD_ACCOUNT_1);

      const { service, mocks } = await setup({
        accounts: [mockEvmAccount],
      });

      // Wallet should exist before removal.
      expect(
        service.getMultichainAccountWallet({
          entropySource: MOCK_HD_KEYRING_1.metadata.id,
        }),
      ).toBeDefined();

      await service.removeMultichainAccountWallet(
        MOCK_HD_KEYRING_1.metadata.id,
      );

      expect(mocks.EvmAccountProvider.deleteAccounts).toHaveBeenCalledTimes(1);
      expect(mocks.EvmAccountProvider.deleteAccounts).toHaveBeenCalledWith([
        mockEvmAccount.id,
      ]);
      expect(mocks.SolAccountProvider.deleteAccounts).not.toHaveBeenCalled();
      expect(() =>
        service.getMultichainAccountWallet({
          entropySource: MOCK_HD_KEYRING_1.metadata.id,
        }),
      ).toThrow('Unknown wallet, no wallet matching this entropy source');
    });

    it('passes account ids to deleteAccounts in enumeration order', async () => {
      const mockEvmAccounts = [0, 1, 2].map((groupIndex) =>
        MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
          .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
          .withGroupIndex(groupIndex)
          .withId(`mock-evm-id-${groupIndex}`)
          .withAddress(`0x${groupIndex}`)
          .get(),
      );

      const { service, mocks } = await setup({ accounts: mockEvmAccounts });

      await service.removeMultichainAccountWallet(
        MOCK_HD_KEYRING_1.metadata.id,
      );

      // Ordering constraints belong to the provider (EVM last-to-first),
      // not the service.
      expect(mocks.EvmAccountProvider.deleteAccounts).toHaveBeenCalledWith([
        'mock-evm-id-0',
        'mock-evm-id-1',
        'mock-evm-id-2',
      ]);
    });

    it('dispatches deleteAccounts per provider for a wallet with EVM and Sol accounts', async () => {
      const mockEvmAccount = makeWalletAccount(MOCK_HD_ACCOUNT_1);
      const mockSolAccount = makeWalletAccount(MOCK_SOL_ACCOUNT_1);

      const { service, mocks } = await setup({
        accounts: [mockEvmAccount, mockSolAccount],
      });

      await service.removeMultichainAccountWallet(
        MOCK_HD_KEYRING_1.metadata.id,
      );

      expect(mocks.EvmAccountProvider.deleteAccounts).toHaveBeenCalledTimes(1);
      expect(mocks.EvmAccountProvider.deleteAccounts).toHaveBeenCalledWith([
        mockEvmAccount.id,
      ]);
      expect(mocks.SolAccountProvider.deleteAccounts).toHaveBeenCalledTimes(1);
      expect(mocks.SolAccountProvider.deleteAccounts).toHaveBeenCalledWith([
        mockSolAccount.id,
      ]);
      // Providers that own no accounts for this wallet should be left alone.
      expect(mocks.BtcAccountProvider.deleteAccounts).not.toHaveBeenCalled();
      expect(mocks.TrxAccountProvider.deleteAccounts).not.toHaveBeenCalled();
      expect(mocks.XlmAccountProvider.deleteAccounts).not.toHaveBeenCalled();
      expect(() =>
        service.getMultichainAccountWallet({
          entropySource: MOCK_HD_KEYRING_1.metadata.id,
        }),
      ).toThrow('Unknown wallet, no wallet matching this entropy source');
    });

    it('continues with remaining providers and removes the wallet when one provider deleteAccounts call fails', async () => {
      const mockEvmAccount = makeWalletAccount(MOCK_HD_ACCOUNT_1);
      const mockSolAccount = makeWalletAccount(MOCK_SOL_ACCOUNT_1);

      const { service, messenger, mocks } = await setup({
        accounts: [mockEvmAccount, mockSolAccount],
      });
      const captureExceptionSpy = vi.spyOn(messenger, 'captureException');
      mocks.SolAccountProvider.deleteAccount.mockRejectedValueOnce(
        new Error('snap is unavailable'),
      );

      await service.removeMultichainAccountWallet(
        MOCK_HD_KEYRING_1.metadata.id,
      );

      expect(mocks.EvmAccountProvider.deleteAccounts).toHaveBeenCalledWith([
        mockEvmAccount.id,
      ]);
      expect(mocks.SolAccountProvider.deleteAccounts).toHaveBeenCalledWith([
        mockSolAccount.id,
      ]);
      // A single aggregated Sentry report is fired even though only one
      // account failed: the wallet-removal action is treated as one
      // coherent incident.
      expect(captureExceptionSpy).toHaveBeenCalledTimes(1);
      const sentryError = captureExceptionSpy.mock
        .calls[0]?.[0] as SentryError<RemoveMultichainAccountWalletFailureContext>;
      expect(sentryError.message).toBe(
        'Failed to delete one or more accounts during wallet removal',
      );
      expect(sentryError.context?.failures).toStrictEqual([
        expect.objectContaining({
          provider: SOL_ACCOUNT_PROVIDER_NAME,
          id: mockSolAccount.id,
        }),
      ]);
      expect(() =>
        service.getMultichainAccountWallet({
          entropySource: MOCK_HD_KEYRING_1.metadata.id,
        }),
      ).toThrow('Unknown wallet, no wallet matching this entropy source');
    });

    it('deletes only orphaned non-EVM accounts and keeps the wallet when EVM deletion partially fails', async () => {
      const mockEvmAccounts = [0, 1].map((groupIndex) =>
        MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
          .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
          .withGroupIndex(groupIndex)
          .withId(`mock-evm-id-${groupIndex}`)
          .withAddress(`0x${groupIndex}`)
          .get(),
      );
      const mockSolAccounts = [0, 1].map((groupIndex) =>
        MockAccountBuilder.from(MOCK_SOL_ACCOUNT_1)
          .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
          .withGroupIndex(groupIndex)
          .withId(`mock-sol-id-${groupIndex}`)
          .withAddress(`sol-${groupIndex}`)
          .get(),
      );

      const { service, messenger, mocks } = await setup({
        accounts: [...mockEvmAccounts, ...mockSolAccounts],
      });
      const captureExceptionSpy = vi.spyOn(messenger, 'captureException');
      const error = new Error('cannot delete group 0');
      mocks.EvmAccountProvider.deleteAccounts.mockResolvedValueOnce({
        ok: false,
        failures: [{ id: mockEvmAccounts[0].id, error }],
      });
      mocks.SolAccountProvider.deleteAccount.mockImplementation(
        async (id: string) => {
          mocks.SolAccountProvider.accounts.delete(id);
        },
      );

      await expect(
        service.removeMultichainAccountWallet(MOCK_HD_KEYRING_1.metadata.id),
      ).rejects.toThrow('Failed to delete EVM accounts during wallet removal');

      expect(mocks.SolAccountProvider.deleteAccounts).toHaveBeenCalledWith([
        mockSolAccounts[1].id,
      ]);
      expect(captureExceptionSpy).toHaveBeenCalledTimes(1);
      const sentryError = captureExceptionSpy.mock
        .calls[0]?.[0] as SentryError<RemoveMultichainAccountWalletFailureContext>;
      expect(sentryError.context?.failures).toStrictEqual([
        {
          provider: EVM_ACCOUNT_PROVIDER_NAME,
          id: mockEvmAccounts[0].id,
          error: error.message,
        },
      ]);

      const wallet = service.getMultichainAccountWallet({
        entropySource: MOCK_HD_KEYRING_1.metadata.id,
      });
      expect(wallet).toBeDefined();
      // Group 1 lost every account, so it must stop reserving its index.
      // Group 0 still holds the EVM account that could not be deleted.
      expect(wallet.getMultichainAccountGroup(1)).toBeUndefined();
      expect(
        wallet.getMultichainAccountGroup(0)?.getAccountIds(),
      ).toStrictEqual([mockEvmAccounts[0].id, mockSolAccounts[0].id]);
      expect(wallet.getNextGroupIndex()).toBe(1);
    });

    it('removes the wallet without re-enumerating non-EVM accounts', async () => {
      const mockEvmAccount = makeWalletAccount(MOCK_HD_ACCOUNT_1);
      const mockSolAccount = makeWalletAccount(MOCK_SOL_ACCOUNT_1);

      const { service, messenger, mocks } = await setup({
        accounts: [mockEvmAccount, mockSolAccount],
      });
      const captureExceptionSpy = vi.spyOn(messenger, 'captureException');
      mocks.SolAccountProvider.getAccounts.mockImplementation(() => {
        throw new Error('snap keyring unavailable');
      });

      await service.removeMultichainAccountWallet(
        MOCK_HD_KEYRING_1.metadata.id,
      );

      expect(mocks.EvmAccountProvider.deleteAccounts).toHaveBeenCalledWith([
        mockEvmAccount.id,
      ]);
      expect(mocks.SolAccountProvider.deleteAccounts).toHaveBeenCalledWith([
        mockSolAccount.id,
      ]);
      expect(captureExceptionSpy).not.toHaveBeenCalled();
      expect(() =>
        service.getMultichainAccountWallet({
          entropySource: MOCK_HD_KEYRING_1.metadata.id,
        }),
      ).toThrow('Unknown wallet, no wallet matching this entropy source');
    });

    it('reports an unexpected non-EVM batch failure and removes the wallet', async () => {
      const mockEvmAccount = makeWalletAccount(MOCK_HD_ACCOUNT_1);
      const mockSolAccount = makeWalletAccount(MOCK_SOL_ACCOUNT_1);

      const { service, messenger, mocks } = await setup({
        accounts: [mockEvmAccount, mockSolAccount],
      });
      const captureExceptionSpy = vi.spyOn(messenger, 'captureException');
      mocks.SolAccountProvider.deleteAccounts.mockRejectedValueOnce(
        new Error('provider exploded'),
      );

      await service.removeMultichainAccountWallet(
        MOCK_HD_KEYRING_1.metadata.id,
      );

      expect(captureExceptionSpy).toHaveBeenCalledTimes(1);
      const sentryError = captureExceptionSpy.mock
        .calls[0]?.[0] as SentryError<RemoveMultichainAccountWalletFailureContext>;
      expect(sentryError.context?.failures).toStrictEqual([
        {
          provider: SOL_ACCOUNT_PROVIDER_NAME,
          id: undefined,
          error: 'provider exploded',
        },
      ]);
      expect(() =>
        service.getMultichainAccountWallet({
          entropySource: MOCK_HD_KEYRING_1.metadata.id,
        }),
      ).toThrow('Unknown wallet, no wallet matching this entropy source');
    });

    it('throws when an EVM account deletion fails with a non-Error value', async () => {
      const mockEvmAccount = makeWalletAccount(MOCK_HD_ACCOUNT_1);

      const { service, messenger, mocks } = await setup({
        accounts: [mockEvmAccount],
      });
      const captureExceptionSpy = vi.spyOn(messenger, 'captureException');
      // Real keyring code only rejects with `Error`s, but downstream
      // messenger handlers can in principle reject with any value.
      mocks.EvmAccountProvider.deleteAccount.mockRejectedValueOnce(
        'plain string failure',
      );

      await expect(
        service.removeMultichainAccountWallet(MOCK_HD_KEYRING_1.metadata.id),
      ).rejects.toThrow('Failed to delete EVM accounts during wallet removal');

      expect(captureExceptionSpy).toHaveBeenCalledTimes(1);
      const sentryError = captureExceptionSpy.mock
        .calls[0]?.[0] as SentryError<RemoveMultichainAccountWalletFailureContext>;
      expect(sentryError.context?.failures[0]).toStrictEqual(
        expect.objectContaining({
          error: 'plain string failure',
        }),
      );
    });

    it('throws, keeps the wallet, and preserves non-EVM accounts when EVM deletion throws', async () => {
      const mockEvmAccount = makeWalletAccount(MOCK_HD_ACCOUNT_1);
      const mockSolAccount = makeWalletAccount(MOCK_SOL_ACCOUNT_1);

      const { service, messenger, mocks } = await setup({
        accounts: [mockEvmAccount, mockSolAccount],
      });
      const captureExceptionSpy = vi.spyOn(messenger, 'captureException');
      mocks.EvmAccountProvider.deleteAccounts.mockRejectedValueOnce(
        new Error('provider exploded'),
      );

      await expect(
        service.removeMultichainAccountWallet(MOCK_HD_KEYRING_1.metadata.id),
      ).rejects.toThrow('Failed to delete EVM accounts during wallet removal');

      expect(captureExceptionSpy).toHaveBeenCalledTimes(1);
      const sentryError = captureExceptionSpy.mock
        .calls[0]?.[0] as SentryError<RemoveMultichainAccountWalletFailureContext>;
      expect(sentryError.context?.failures).toStrictEqual([
        {
          provider: EVM_ACCOUNT_PROVIDER_NAME,
          id: undefined,
          error: 'provider exploded',
        },
      ]);
      expect(mocks.SolAccountProvider.deleteAccounts).not.toHaveBeenCalled();
      expect(
        service.getMultichainAccountWallet({
          entropySource: MOCK_HD_KEYRING_1.metadata.id,
        }),
      ).toBeDefined();
    });

    it('filters EVM delete targets against getAccounts during wallet removal', async () => {
      const mockEvmAccount = makeWalletAccount(MOCK_HD_ACCOUNT_1);
      const mockSolAccount = makeWalletAccount(MOCK_SOL_ACCOUNT_1);

      const { service, mocks } = await setup({
        accounts: [mockEvmAccount, mockSolAccount],
      });

      await service.removeMultichainAccountWallet(
        MOCK_HD_KEYRING_1.metadata.id,
      );

      expect(mocks.EvmAccountProvider.getAccounts).toHaveBeenCalled();
      expect(mocks.EvmAccountProvider.deleteAccounts).toHaveBeenCalledWith([
        mockEvmAccount.id,
      ]);
      expect(mocks.SolAccountProvider.deleteAccounts).toHaveBeenCalledWith([
        mockSolAccount.id,
      ]);
      expect(() =>
        service.getMultichainAccountWallet({
          entropySource: MOCK_HD_KEYRING_1.metadata.id,
        }),
      ).toThrow('Unknown wallet, no wallet matching this entropy source');
    });

    it('does not call captureException when all deletes succeed', async () => {
      const mockEvmAccount = makeWalletAccount(MOCK_HD_ACCOUNT_1);
      const mockSolAccount = makeWalletAccount(MOCK_SOL_ACCOUNT_1);

      const { service, messenger } = await setup({
        accounts: [mockEvmAccount, mockSolAccount],
      });
      const captureExceptionSpy = vi.spyOn(messenger, 'captureException');

      await service.removeMultichainAccountWallet(
        MOCK_HD_KEYRING_1.metadata.id,
      );

      expect(captureExceptionSpy).not.toHaveBeenCalled();
    });

    it('still deletes snap-backed accounts when basic functionality is disabled', async () => {
      const mockEvmAccount = makeWalletAccount(MOCK_HD_ACCOUNT_1);
      const mockSolAccount = makeWalletAccount(MOCK_SOL_ACCOUNT_1);

      const { service, mocks } = await setup({
        accounts: [mockEvmAccount, mockSolAccount],
      });

      // Turning basic functionality off disables the snap-backed provider
      // wrappers (Sol/Btc/Trx). EVM is intentionally left enabled.
      await service.setBasicFunctionality(false);

      await service.removeMultichainAccountWallet(
        MOCK_HD_KEYRING_1.metadata.id,
      );

      // EVM account must still be deleted.
      expect(mocks.EvmAccountProvider.deleteAccounts).toHaveBeenCalledWith([
        mockEvmAccount.id,
      ]);
      // Regression check: snap-backed account must NOT be orphaned just
      // because the wrapper is disabled. The wrapper's `deleteAccounts` is
      // already designed to forward unconditionally; the consumer must also
      // discover the account in the first place.
      expect(mocks.SolAccountProvider.deleteAccounts).toHaveBeenCalledWith([
        mockSolAccount.id,
      ]);
      expect(() =>
        service.getMultichainAccountWallet({
          entropySource: MOCK_HD_KEYRING_1.metadata.id,
        }),
      ).toThrow('Unknown wallet, no wallet matching this entropy source');
    });
  });

  describe('actions', () => {
    it('gets a multichain account with MultichainAccountService:getMultichainAccount', async () => {
      const accounts = [MOCK_HD_ACCOUNT_1];
      const { messenger } = await setup({ accounts });

      const group = messenger.call(
        'MultichainAccountService:getMultichainAccountGroup',
        { entropySource: MOCK_HD_KEYRING_1.metadata.id, groupIndex: 0 },
      );
      expect(group).toBeDefined();
    });

    it('gets multichain accounts with MultichainAccountService:getMultichainAccounts', async () => {
      const accounts = [MOCK_HD_ACCOUNT_1];
      const { messenger } = await setup({ accounts });

      const groups = messenger.call(
        'MultichainAccountService:getMultichainAccountGroups',
        { entropySource: MOCK_HD_KEYRING_1.metadata.id },
      );
      expect(groups.length).toBeGreaterThan(0);
    });

    it('gets multichain account wallet with MultichainAccountService:getMultichainAccountWallet', async () => {
      const accounts = [MOCK_HD_ACCOUNT_1];
      const { messenger } = await setup({ accounts });

      const wallet = messenger.call(
        'MultichainAccountService:getMultichainAccountWallet',
        { entropySource: MOCK_HD_KEYRING_1.metadata.id },
      );
      expect(wallet).toBeDefined();
    });

    it('gets multichain account wallet with MultichainAccountService:getMultichainAccountWallets', async () => {
      const accounts = [MOCK_HD_ACCOUNT_1];
      const { messenger } = await setup({ accounts });

      const wallets = messenger.call(
        'MultichainAccountService:getMultichainAccountWallets',
      );
      expect(wallets.length).toBeGreaterThan(0);
    });

    it('create the next multichain account group with MultichainAccountService:createNextMultichainAccountGroup', async () => {
      const accounts = [MOCK_HD_ACCOUNT_1];
      const { messenger, mocks } = await setup({ accounts });

      // Groups cannot be empty, we need mock the next account creation too.
      const mockNextEvmAccount = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withUuid()
        .withGroupIndex(1)
        .get();
      mocks.EvmAccountProvider.createAccounts.mockResolvedValueOnce([
        mockNextEvmAccount,
      ]);

      const nextGroup = await messenger.call(
        'MultichainAccountService:createNextMultichainAccountGroup',
        { entropySource: MOCK_HD_KEYRING_1.metadata.id },
      );
      expect(nextGroup.groupIndex).toBe(1);
    });

    it('creates a multichain account group with MultichainAccountService:createMultichainAccountGroup', async () => {
      const accounts = [MOCK_HD_ACCOUNT_1];
      const { messenger } = await setup({ accounts });

      const firstGroup = await messenger.call(
        'MultichainAccountService:createMultichainAccountGroup',
        {
          entropySource: MOCK_HD_KEYRING_1.metadata.id,
          groupIndex: 0,
        },
      );

      expect(firstGroup.groupIndex).toBe(0);
      expect(firstGroup.getAccounts()).toHaveLength(1);
      expect(firstGroup.getAccounts()[0]).toStrictEqual(MOCK_HD_ACCOUNT_1);
    });

    it('aligns a multichain account wallet with MultichainAccountService:alignWallet', async () => {
      const mockEvmAccount1 = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(0)
        .get();
      const mockSolAccount1 = MockAccountBuilder.from(MOCK_SOL_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_2.metadata.id)
        .withGroupIndex(0)
        .get();
      const { messenger, mocks } = await setup({
        accounts: [mockEvmAccount1, mockSolAccount1],
      });

      await messenger.call(
        'MultichainAccountService:alignWallet',
        MOCK_HD_KEYRING_1.metadata.id,
      );

      expect(mocks.SolAccountProvider.createAccounts).toHaveBeenCalledWith({
        type: AccountCreationType.Bip44DeriveIndexRange,
        entropySource: MOCK_HD_KEYRING_1.metadata.id,
        range: { from: 0, to: 0 },
      });
    });

    it('aligns all multichain account wallets with MultichainAccountService:alignWallets', async () => {
      const mockEvmAccount1 = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(0)
        .get();
      const mockSolAccount1 = MockAccountBuilder.from(MOCK_SOL_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_2.metadata.id)
        .withGroupIndex(0)
        .get();
      const { messenger, mocks } = await setup({
        accounts: [mockEvmAccount1, mockSolAccount1],
      });

      await messenger.call('MultichainAccountService:alignWallets');

      expect(mocks.EvmAccountProvider.createAccounts).toHaveBeenCalledWith({
        type: AccountCreationType.Bip44DeriveIndexRange,
        entropySource: MOCK_HD_KEYRING_2.metadata.id,
        range: { from: 0, to: 0 },
      });
      expect(mocks.SolAccountProvider.createAccounts).toHaveBeenCalledWith({
        type: AccountCreationType.Bip44DeriveIndexRange,
        entropySource: MOCK_HD_KEYRING_1.metadata.id,
        range: { from: 0, to: 0 },
      });
    });

    it('sets basic functionality with MultichainAccountService:setBasicFunctionality', async () => {
      const { messenger } = await setup({
        accounts: [MOCK_HD_ACCOUNT_1],
      });

      // This tests the action handler registration
      expect(
        await messenger.call(
          'MultichainAccountService:setBasicFunctionality',
          true,
        ),
      ).toBeUndefined();
      expect(
        await messenger.call(
          'MultichainAccountService:setBasicFunctionality',
          false,
        ),
      ).toBeUndefined();
    });

    it('creates a multichain account wallet with MultichainAccountService:createMultichainAccountWallet', async () => {
      const { messenger, mocks } = await setup({ accounts: [], keyrings: [] });

      const mnemonic = mnemonicPhraseToBytes(MOCK_MNEMONIC);

      mocks.KeyringController.getKeyringsByType.mockImplementationOnce(
        () => [],
      );

      mocks.KeyringController.addNewKeyring.mockImplementationOnce(() => ({
        id: 'abc',
        name: '',
      }));

      mocks.EvmAccountProvider.createAccounts.mockResolvedValueOnce([
        MOCK_HD_ACCOUNT_1,
      ]);

      const wallet = await messenger.call(
        'MultichainAccountService:createMultichainAccountWallet',
        { mnemonic, type: 'import' },
      );

      expect(wallet).toBeDefined();
      expect(wallet.entropySource).toBe('abc');
    });

    it('resync accounts with MultichainAccountService:resyncAccounts', async () => {
      const { messenger, mocks } = await setup({
        accounts: [MOCK_HD_ACCOUNT_1],
      });

      await messenger.call('MultichainAccountService:resyncAccounts');

      expect(mocks.EvmAccountProvider.resyncAccounts).toHaveBeenCalled();
      expect(mocks.SolAccountProvider.resyncAccounts).toHaveBeenCalled();
    });

    it('removes a multichain account wallet with MultichainAccountService:removeMultichainAccountWallet', async () => {
      const { messenger, mocks } = await setup({
        accounts: [MOCK_HD_ACCOUNT_1],
      });

      await messenger.call(
        'MultichainAccountService:removeMultichainAccountWallet',
        MOCK_HD_KEYRING_1.metadata.id,
      );

      expect(mocks.EvmAccountProvider.deleteAccounts).toHaveBeenCalledWith([
        MOCK_HD_ACCOUNT_1.id,
      ]);
    });
  });

  describe('resyncAccounts', () => {
    it('calls resyncAccounts on each providers', async () => {
      const { service, mocks } = await setup({ accounts: [MOCK_HD_ACCOUNT_1] });

      await service.resyncAccounts();

      expect(mocks.EvmAccountProvider.resyncAccounts).toHaveBeenCalled();
      expect(mocks.SolAccountProvider.resyncAccounts).toHaveBeenCalled();
    });

    it('filters BIP-44 accounts before calling providers', async () => {
      const accounts = [
        MOCK_HD_ACCOUNT_1,
        MOCK_SNAP_ACCOUNT_1, // Not a BIP-44 accounts.
        MOCK_HD_ACCOUNT_2,
      ];

      const { service, mocks } = await setup({
        accounts,
      });

      await service.resyncAccounts();

      const bip44Accounts = accounts.filter(isBip44Account);

      expect(mocks.EvmAccountProvider.resyncAccounts).toHaveBeenCalledWith(
        bip44Accounts,
      );
      expect(mocks.SolAccountProvider.resyncAccounts).toHaveBeenCalledWith(
        bip44Accounts,
      );
    });

    it('does not throw if any providers is throwing', async () => {
      const rootMessenger = getRootMessenger();
      const captureExceptionSpy = vi.spyOn(rootMessenger, 'captureException');

      const { service, mocks } = await setup({
        rootMessenger,
        accounts: [MOCK_HD_ACCOUNT_1],
      });

      const providerError = new Error('Unable to resync accounts');
      mocks.SolAccountProvider.resyncAccounts.mockRejectedValue(providerError);

      await service.resyncAccounts(); // Should not throw.

      expect(mocks.EvmAccountProvider.resyncAccounts).toHaveBeenCalled();
      expect(mocks.SolAccountProvider.resyncAccounts).toHaveBeenCalled();

      expect(captureExceptionSpy).toHaveBeenCalled();
      expect(captureExceptionSpy.mock.lastCall[0]).toHaveProperty(
        'cause',
        providerError,
      );
    });

    it('does not capture exception when provider throws a TimeoutError', async () => {
      const rootMessenger = getRootMessenger();
      const captureExceptionSpy = vi.spyOn(rootMessenger, 'captureException');
      const consoleWarnSpy = vi
        .spyOn(console, 'warn')
        .mockImplementation(() => undefined);
      const consoleErrorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => undefined);

      const { service, mocks } = await setup({
        rootMessenger,
        accounts: [MOCK_HD_ACCOUNT_1],
      });

      mocks.SolAccountProvider.resyncAccounts.mockRejectedValue(
        new TimeoutError('Timed out after: 500ms'),
      );

      await service.resyncAccounts(); // Should not throw.

      expect(captureExceptionSpy).not.toHaveBeenCalled();
      expect(consoleWarnSpy).toHaveBeenCalled();
      expect(consoleErrorSpy).not.toHaveBeenCalled();

      consoleWarnSpy.mockRestore();
      consoleErrorSpy.mockRestore();
    });
  });

  describe('setBasicFunctionality', () => {
    it('can be called with boolean true', async () => {
      const { service } = await setup({ accounts: [MOCK_HD_ACCOUNT_1] });

      // This tests the simplified parameter signature
      expect(await service.setBasicFunctionality(true)).toBeUndefined();
    });

    it('can be called with boolean false', async () => {
      const { service } = await setup({ accounts: [MOCK_HD_ACCOUNT_1] });

      // This tests the simplified parameter signature
      expect(await service.setBasicFunctionality(false)).toBeUndefined();
    });

    it('updates misaligned EVM-only groups to aligned and publishes groupStatusChange when disabled', async () => {
      const { service, rootMessenger } = await setup({
        accounts: [MOCK_HD_ACCOUNT_1],
      });
      const wallet = service.getMultichainAccountWallet({
        entropySource: MOCK_HD_KEYRING_1.metadata.id,
      });
      const group = wallet.getMultichainAccountGroup(0);
      expect(group?.status).toBe('misaligned');

      const groupStatusChange = vi.fn();
      rootMessenger.subscribe(
        'MultichainAccountService:groupStatusChange',
        groupStatusChange,
      );

      await service.setBasicFunctionality(false);

      expect(group?.status).toBe('aligned');
      expect(groupStatusChange).toHaveBeenCalledTimes(1);
      expect(groupStatusChange).toHaveBeenCalledWith(group?.id, 'aligned');
    });

    it('publishes misaligned on re-enable before alignment can fail', async () => {
      const { service, rootMessenger } = await setup({
        accounts: [MOCK_HD_ACCOUNT_1],
      });
      const wallet = service.getMultichainAccountWallet({
        entropySource: MOCK_HD_KEYRING_1.metadata.id,
      });
      const group = wallet.getMultichainAccountGroup(0);
      await service.setBasicFunctionality(false);
      expect(group?.status).toBe('aligned');

      const groupStatusChange = vi.fn();
      rootMessenger.subscribe(
        'MultichainAccountService:groupStatusChange',
        groupStatusChange,
      );
      const alignmentError = new Error('Alignment failed');
      const alignWallets = vi
        .spyOn(service, 'alignWallets')
        .mockRejectedValueOnce(alignmentError);

      await expect(service.setBasicFunctionality(true)).rejects.toThrow(
        alignmentError,
      );

      expect(group?.status).toBe('misaligned');
      expect(groupStatusChange).toHaveBeenCalledExactlyOnceWith(
        group?.id,
        'misaligned',
      );
      expect(groupStatusChange).toHaveBeenCalledBefore(alignWallets);
    });
  });

  describe('AccountProviderWrapper', () => {
    let wrapper: AccountProviderWrapper;
    let solProvider: SolAccountProvider;

    beforeEach(async () => {
      const { rootMessenger } = await setup({
        accounts: [MOCK_HD_ACCOUNT_1],
      });

      // Create actual SolAccountProvider instance for wrapping
      solProvider = new SolAccountProvider(
        getMultichainAccountServiceMessenger(rootMessenger),
      );

      // Spy on the provider methods
      vi.spyOn(solProvider, 'resyncAccounts');
      vi.spyOn(solProvider, 'getAccounts');
      vi.spyOn(solProvider, 'getAccount');
      vi.spyOn(solProvider, 'createAccounts');
      vi.spyOn(solProvider, 'discoverAccounts');
      vi.spyOn(solProvider, 'isAccountCompatible');

      wrapper = new AccountProviderWrapper(
        getMultichainAccountServiceMessenger(rootMessenger),
        solProvider,
      );
    });

    it('forwards capabilities from adapted provider', async () => {
      expect(wrapper.capabilities).toStrictEqual(solProvider.capabilities);
    });

    it('forwards resyncAccounts() if provider is enabled', async () => {
      const spy = vi.spyOn(solProvider, 'resyncAccounts');

      // Enable first - should work normally
      spy.mockResolvedValue(undefined);
      await wrapper.resyncAccounts([]);
      expect(spy).toHaveBeenCalledTimes(1);

      // Disable - should return empty array
      wrapper.setEnabled(false);
      await wrapper.resyncAccounts([]);
      expect(spy).toHaveBeenCalledTimes(1); // No new call, still 1 call
    });

    it('returns empty array when getAccounts() is disabled', () => {
      // Enable first - should work normally
      (solProvider.getAccounts as Mock).mockReturnValue([MOCK_HD_ACCOUNT_1]);
      expect(wrapper.getAccounts()).toStrictEqual([MOCK_HD_ACCOUNT_1]);

      // Disable - should return empty array
      wrapper.setEnabled(false);
      expect(wrapper.getAccounts()).toStrictEqual([]);
    });

    it('throws error when getAccount() is disabled', () => {
      // Enable first - should work normally
      (solProvider.getAccount as Mock).mockReturnValue(MOCK_HD_ACCOUNT_1);
      expect(wrapper.getAccount('test-id')).toStrictEqual(MOCK_HD_ACCOUNT_1);

      // Disable - should throw error
      wrapper.setEnabled(false);
      expect(() => wrapper.getAccount('test-id')).toThrow(
        'Provider is disabled',
      );
    });

    it('returns empty array when createAccounts() is disabled', async () => {
      const options: CreateAccountOptions = {
        type: AccountCreationType.Bip44DeriveIndex,
        entropySource: MOCK_HD_ACCOUNT_1.options.entropy.id,
        groupIndex: 0,
      };

      // Enable first - should work normally
      (solProvider.createAccounts as Mock).mockResolvedValue([
        MOCK_HD_ACCOUNT_1,
      ]);
      expect(await wrapper.createAccounts(options)).toStrictEqual([
        MOCK_HD_ACCOUNT_1,
      ]);

      // Disable - should return empty array and not call underlying provider
      wrapper.setEnabled(false);

      const result = await wrapper.createAccounts(options);
      expect(result).toStrictEqual([]);
    });

    it('returns empty array when discoverAccounts() is disabled', async () => {
      const options = {
        entropySource: MOCK_HD_ACCOUNT_1.options.entropy.id,
        groupIndex: 0,
      };

      // Enable first - should work normally
      (solProvider.discoverAccounts as Mock).mockResolvedValue([
        MOCK_HD_ACCOUNT_1,
      ]);
      expect(await wrapper.discoverAccounts(options)).toStrictEqual([
        MOCK_HD_ACCOUNT_1,
      ]);

      // Disable - should return empty array
      wrapper.setEnabled(false);

      const result = await wrapper.discoverAccounts(options);
      expect(result).toStrictEqual([]);
    });

    it('delegates isAccountCompatible() to wrapped provider', () => {
      // Mock the provider's compatibility check
      (solProvider.isAccountCompatible as Mock).mockReturnValue(true);
      expect(wrapper.isAccountCompatible(MOCK_HD_ACCOUNT_1)).toBe(true);
      expect(solProvider.isAccountCompatible).toHaveBeenCalledWith(
        MOCK_HD_ACCOUNT_1,
      );

      // Test with false return
      (solProvider.isAccountCompatible as Mock).mockReturnValue(false);
      expect(wrapper.isAccountCompatible(MOCK_HD_ACCOUNT_1)).toBe(false);
    });

    it('exposes the wrapped provider via unwrap() regardless of enabled state', () => {
      expect(wrapper.unwrap()).toBe(solProvider);

      // The escape hatch must keep working when the wrapper is disabled,
      // since cleanup flows rely on it to discover snap-backed accounts.
      wrapper.setEnabled(false);
      expect(wrapper.unwrap()).toBe(solProvider);
    });

    it('forwards deleteAccount() to the wrapped provider regardless of enabled state', async () => {
      const deleteAccountSpy = vi
        .spyOn(solProvider, 'deleteAccount')
        .mockResolvedValue(undefined);

      await wrapper.deleteAccount(MOCK_HD_ACCOUNT_1.id);
      expect(deleteAccountSpy).toHaveBeenCalledTimes(1);
      expect(deleteAccountSpy).toHaveBeenCalledWith(MOCK_HD_ACCOUNT_1.id);

      // Even when disabled, deletion must still go through so that wallet
      // removal can clean up snap-backed accounts.
      wrapper.setEnabled(false);
      await wrapper.deleteAccount(MOCK_HD_ACCOUNT_1.id);
      expect(deleteAccountSpy).toHaveBeenCalledTimes(2);
    });

    it('forwards deleteAccounts() to the wrapped provider regardless of enabled state', async () => {
      const deleteAccountsSpy = vi
        .spyOn(solProvider, 'deleteAccounts')
        .mockResolvedValue({ ok: true });
      const ids = [MOCK_HD_ACCOUNT_1.id];

      await wrapper.deleteAccounts(ids);
      expect(deleteAccountsSpy).toHaveBeenCalledTimes(1);
      expect(deleteAccountsSpy).toHaveBeenCalledWith(ids);

      wrapper.setEnabled(false);
      await wrapper.deleteAccounts(ids);
      expect(deleteAccountsSpy).toHaveBeenCalledTimes(2);
    });
  });

  describe('createMultichainAccountWallet', () => {
    it('does not register the wallet when first-group creation fails', async () => {
      const { mocks, service } = await setup({
        accounts: [],
        keyrings: [],
      });
      const error = new Error('Group creation failed');
      mocks.KeyringController.getKeyringsByType.mockReturnValueOnce([]);
      mocks.KeyringController.addNewKeyring.mockReturnValueOnce({
        id: 'abc',
        name: '',
      });
      vi.spyOn(
        MultichainAccountWallet.prototype,
        'createMultichainAccountGroup',
      ).mockRejectedValueOnce(error);

      await expect(
        service.createMultichainAccountWallet({
          mnemonic: mnemonicPhraseToBytes(MOCK_MNEMONIC),
          type: 'import',
        }),
      ).rejects.toBe(error);

      expect(service.getMultichainAccountWallets()).toStrictEqual([]);
      expect(() =>
        service.getMultichainAccountWallet({ entropySource: 'abc' }),
      ).toThrow('Unknown wallet, no wallet matching this entropy source');
    });

    it('does not register the wallet when initialization fails', async () => {
      const { mocks, service } = await setup({ accounts: [], keyrings: [] });
      const error = new Error('Initialization failed');
      mocks.KeyringController.getKeyringsByType.mockReturnValueOnce([]);
      mocks.KeyringController.addNewKeyring.mockReturnValueOnce({
        id: 'abc',
        name: '',
      });
      vi.spyOn(
        MultichainAccountWallet.prototype,
        'init',
      ).mockImplementationOnce(() => {
        throw error;
      });

      await expect(
        service.createMultichainAccountWallet({
          mnemonic: mnemonicPhraseToBytes(MOCK_MNEMONIC),
          type: 'import',
        }),
      ).rejects.toBe(error);

      expect(service.getMultichainAccountWallets()).toStrictEqual([]);
    });

    describe('createWalletByImport', () => {
      it('creates a new multichain account wallet by the import flow', async () => {
        const { mocks, service } = await setup({
          accounts: [],
          keyrings: [],
        });

        const mnemonic = mnemonicPhraseToBytes(MOCK_MNEMONIC);

        mocks.KeyringController.getKeyringsByType.mockImplementationOnce(() => [
          {},
        ]);

        mocks.KeyringController.addNewKeyring.mockImplementationOnce(() => ({
          id: 'abc',
          name: '',
        }));

        mocks.EvmAccountProvider.createAccounts.mockResolvedValueOnce([
          MOCK_HD_ACCOUNT_1,
        ]);

        const wallet = await service.createMultichainAccountWallet({
          mnemonic,
          type: 'import',
        });

        expect(wallet).toBeDefined();
        expect(wallet.entropySource).toBe('abc');
      });

      it("throws an error if there's already an existing keyring from the same mnemonic", async () => {
        const { service, mocks } = await setup({ accounts: [], keyrings: [] });

        const mnemonic = mnemonicPhraseToBytes(MOCK_MNEMONIC);

        mocks.KeyringController.getKeyringsByType.mockImplementationOnce(() => [
          {
            mnemonic,
          },
        ]);

        await expect(
          service.createMultichainAccountWallet({
            mnemonic,
            type: 'import',
          }),
        ).rejects.toThrow(
          'This Secret Recovery Phrase has already been imported.',
        );

        // Ensure we did not attempt to create a new keyring when duplicate is detected
        expect(mocks.KeyringController.addNewKeyring).not.toHaveBeenCalled();
      });
    });

    describe('createWalletByNewVault', () => {
      it('creates a new multichain account wallet by the new vault flow', async () => {
        const { service, mocks, rootMessenger } = await setup({
          accounts: [],
          keyrings: [],
        });

        const password = 'password';

        mocks.KeyringController.createNewVaultAndKeychain.mockImplementationOnce(
          () => {
            mocks.KeyringController.keyrings.push(MOCK_HD_KEYRING_1);
          },
        );

        rootMessenger.registerActionHandler(
          'KeyringController:withKeyringV2',
          async (_, operation) => {
            const newKeyring = mocks.KeyringController.keyrings.find(
              (keyring) => keyring.type === KeyringType.Hd,
            ) as KeyringObject;
            return operation({
              keyring: {} as unknown as Keyring,
              metadata: newKeyring.metadata,
            });
          },
        );

        mocks.EvmAccountProvider.createAccounts.mockResolvedValueOnce([
          MOCK_HD_ACCOUNT_1,
        ]);

        const newWallet = await service.createMultichainAccountWallet({
          password,
          type: 'create',
        });

        expect(newWallet).toBeDefined();
        expect(newWallet.entropySource).toBe(MOCK_HD_KEYRING_1.metadata.id);
      });
    });

    describe('createWalletByRestore', () => {
      it('creates a new multichain account wallet by the restore flow', async () => {
        const { service, mocks, rootMessenger } = await setup({
          accounts: [],
          keyrings: [],
        });

        const mnemonic = mnemonicPhraseToBytes(MOCK_MNEMONIC);
        const password = 'password';

        mocks.KeyringController.createNewVaultAndRestore.mockImplementationOnce(
          () => {
            mocks.KeyringController.keyrings.push(MOCK_HD_KEYRING_1);
          },
        );

        rootMessenger.registerActionHandler(
          'KeyringController:withKeyringV2',
          async (_, operation) => {
            const newKeyring = mocks.KeyringController.keyrings.find(
              (keyring) => keyring.type === 'HD Key Tree',
            ) as KeyringObject;
            return operation({
              keyring: {} as unknown as Keyring,
              metadata: newKeyring.metadata,
            });
          },
        );

        mocks.EvmAccountProvider.createAccounts.mockResolvedValueOnce([
          MOCK_HD_ACCOUNT_1,
        ]);

        const newWallet = await service.createMultichainAccountWallet({
          password,
          mnemonic,
          type: 'restore',
        });

        expect(newWallet).toBeDefined();
        expect(newWallet.entropySource).toBe(MOCK_HD_KEYRING_1.metadata.id);
      });
    });
  });
});
