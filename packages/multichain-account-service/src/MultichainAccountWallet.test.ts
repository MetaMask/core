import type { Bip44Account } from '@metamask/account-api';
import {
  AccountWalletType,
  toAccountGroupId,
  toDefaultAccountGroupId,
  toMultichainAccountGroupId,
  toMultichainAccountWalletId,
} from '@metamask/account-api';
import type { EntropySourceId } from '@metamask/keyring-api';
import {
  EthAccountType,
  SolAccountType,
  KeyringAccountEntropyTypeOption,
  AccountCreationType,
} from '@metamask/keyring-api';
import type { InternalAccount } from '@metamask/keyring-internal-api';
import { createDeferredPromise } from '@metamask/utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { MockAccountProvider, RootMessenger } from '../tests/index.js';
import {
  MOCK_HD_ACCOUNT_1,
  MOCK_HD_KEYRING_1,
  MOCK_SNAP_ACCOUNT_2,
  MOCK_SOL_ACCOUNT_1,
  MOCK_WALLET_1_BTC_P2TR_ACCOUNT,
  MOCK_WALLET_1_BTC_P2WPKH_ACCOUNT,
  MOCK_WALLET_1_ENTROPY_SOURCE,
  MOCK_WALLET_1_EVM_ACCOUNT,
  MOCK_WALLET_1_SOL_ACCOUNT,
  MockAccountBuilder,
  mockCreateAccountsOnce,
  setupBip44AccountProvider,
  getMultichainAccountServiceMessenger,
  getRootMessenger,
} from '../tests/index.js';
import type { WalletState } from './MultichainAccountWallet.js';
import { MultichainAccountWallet } from './MultichainAccountWallet.js';
import type { RemoveMultichainAccountWalletFailureContext } from './MultichainAccountWallet.js';
import { TimeoutError } from './providers/index.js';
import type { MultichainAccountServiceMessenger } from './types.js';
import { createSentryError } from './utils.js';
import type { SentryError } from './utils.js';

function setup({
  entropySource = MOCK_WALLET_1_ENTROPY_SOURCE,
  messenger = getRootMessenger(),
  providers,
  accounts = [
    [MOCK_WALLET_1_EVM_ACCOUNT],
    [
      MOCK_WALLET_1_SOL_ACCOUNT,
      MOCK_WALLET_1_BTC_P2WPKH_ACCOUNT,
      MOCK_WALLET_1_BTC_P2TR_ACCOUNT,
      MOCK_SNAP_ACCOUNT_2, // Non-BIP-44 account.
    ],
  ],
}: {
  entropySource?: EntropySourceId;
  messenger?: RootMessenger;
  providers?: MockAccountProvider[];
  accounts?: InternalAccount[][];
} = {}): {
  wallet: MultichainAccountWallet<Bip44Account<InternalAccount>>;
  providers: MockAccountProvider[];
  messenger: MultichainAccountServiceMessenger;
} {
  const providersList =
    providers ??
    accounts.map((providerAccounts, i) => {
      return setupBip44AccountProvider({
        name: `Mocked Provider ${i}`,
        accounts: providerAccounts,
        index: i,
      });
    });

  const serviceMessenger = getMultichainAccountServiceMessenger(messenger);

  const wallet = new MultichainAccountWallet<Bip44Account<InternalAccount>>({
    entropySource,
    providers: providersList,
    messenger: serviceMessenger,
  });

  const walletState = accounts.reduce<WalletState>(
    (state, providerAccounts, idx) => {
      const providerName = providersList[idx].getName();
      for (const account of providerAccounts) {
        if (
          'options' in account &&
          account.options?.entropy?.type ===
            KeyringAccountEntropyTypeOption.Mnemonic
        ) {
          const groupIndexKey = account.options.entropy.groupIndex;
          state[groupIndexKey] ??= {};
          const groupState = state[groupIndexKey];
          groupState[providerName] ??= [];
          groupState[providerName].push(account.id);
        }
      }
      return state;
    },
    {},
  );

  wallet.init(walletState);

  return { wallet, providers: providersList, messenger: serviceMessenger };
}

async function waitForOtherProvidersToHaveBeenCalled(
  providers: MockAccountProvider[] = [],
): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  for (const provider of providers) {
    await new Promise<void>((resolve) => {
      setTimeout(() => resolve(), 0);
    });
  }
}

describe('MultichainAccountWallet', () => {
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('constructor', () => {
    it('constructs a multichain account wallet', () => {
      const entropySource = MOCK_WALLET_1_ENTROPY_SOURCE;
      const { wallet } = setup({
        entropySource,
      });

      const expectedWalletId = toMultichainAccountWalletId(entropySource);
      expect(wallet.id).toStrictEqual(expectedWalletId);
      expect(wallet.status).toBe('ready');
      expect(wallet.type).toBe(AccountWalletType.Entropy);
      expect(wallet.entropySource).toStrictEqual(entropySource);
      expect(wallet.getMultichainAccountGroups()).toHaveLength(1); // All internal accounts are using index 0, so it means only 1 multichain account.
    });
  });

  describe('deleteAllMultichainAccountGroups', () => {
    it('resolves when the wallet has no groups', async () => {
      const { wallet, providers } = setup({ accounts: [[], []] });

      await wallet.deleteAllMultichainAccountGroups();

      expect(providers[0].deleteAccounts).toHaveBeenCalledWith([]);
      expect(providers[1].deleteAccounts).not.toHaveBeenCalled();
    });

    it('resolves when a stale EVM group id is no longer tracked by the provider', async () => {
      const { wallet, providers } = setup();
      providers[0].accounts.delete(MOCK_WALLET_1_EVM_ACCOUNT.id);

      await wallet.deleteAllMultichainAccountGroups();

      expect(providers[0].getAccounts).toHaveBeenCalled();
      expect(providers[0].deleteAccounts).toHaveBeenCalledWith([]);
      expect(wallet.getMultichainAccountGroups()).toHaveLength(0);
    });

    it('deletes every owned account across providers', async () => {
      const { wallet, providers } = setup();

      await wallet.deleteAllMultichainAccountGroups();

      expect(providers[0].deleteAccounts).toHaveBeenCalledWith([
        MOCK_WALLET_1_EVM_ACCOUNT.id,
      ]);
      expect(providers[1].deleteAccounts).toHaveBeenCalledWith([
        MOCK_WALLET_1_SOL_ACCOUNT.id,
        MOCK_WALLET_1_BTC_P2WPKH_ACCOUNT.id,
        MOCK_WALLET_1_BTC_P2TR_ACCOUNT.id,
      ]);
      expect(wallet.getMultichainAccountGroups()).toHaveLength(0);
      expect(wallet.getNextGroupIndex()).toBe(0);
    });

    it('reports non-EVM failures and still resolves', async () => {
      const { wallet, providers, messenger } = setup();
      const captureExceptionSpy = vi.spyOn(messenger, 'captureException');
      const error = new Error('snap is unavailable');
      providers[1].deleteAccount.mockRejectedValueOnce(error);

      await wallet.deleteAllMultichainAccountGroups();

      expect(captureExceptionSpy).toHaveBeenCalledTimes(1);
      const sentryError = captureExceptionSpy.mock
        .calls[0]?.[0] as SentryError<RemoveMultichainAccountWalletFailureContext>;
      expect(sentryError.message).toBe(
        'Failed to delete one or more accounts during wallet removal',
      );
      expect(sentryError.context?.failures).toStrictEqual([
        expect.objectContaining({
          provider: 'Mocked Provider 1',
          id: MOCK_WALLET_1_SOL_ACCOUNT.id,
        }),
      ]);
    });

    it('holds the wallet lock while provider deletions are in flight', async () => {
      const mockEvmAccount0 = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withGroupIndex(0)
        .get();
      const mockEvmAccount1 = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withGroupIndex(1)
        .get();
      const mockSolAccount0 = MockAccountBuilder.from(MOCK_SOL_ACCOUNT_1)
        .withGroupIndex(0)
        .get();
      const { wallet, providers, messenger } = setup({
        accounts: [[mockEvmAccount0, mockEvmAccount1], [mockSolAccount0]],
      });
      const evmDeleteDeferred = createDeferredPromise<{ ok: true }>();
      providers[0].deleteAccounts.mockReturnValueOnce(
        evmDeleteDeferred.promise,
      );
      const statusChanges: string[] = [];
      messenger.subscribe(
        'MultichainAccountService:walletStatusChange',
        (_walletId, status) => {
          statusChanges.push(status);
        },
      );

      const deletePromise = wallet.deleteAllMultichainAccountGroups();
      await Promise.resolve();

      const alignPromise = wallet.alignAccounts();
      await Promise.resolve();

      expect(wallet.status).toBe('in-progress:delete-accounts');
      expect(providers[1].createAccounts).not.toHaveBeenCalled();

      evmDeleteDeferred.resolve({ ok: true });
      await deletePromise;

      expect(wallet.getMultichainAccountGroups()).toHaveLength(0);
      expect(statusChanges).toStrictEqual([
        'in-progress:delete-accounts',
        'ready',
        'in-progress:alignment',
      ]);

      await alignPromise;
      expect(providers[1].createAccounts).not.toHaveBeenCalled();

      expect(statusChanges.pop()).toBe('ready');
    });

    it('does not recreate accounts via alignAccounts after a successful deletion', async () => {
      const mockEvmAccount0 = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withGroupIndex(0)
        .get();
      const mockEvmAccount1 = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withGroupIndex(1)
        .get();
      const mockSolAccount0 = MockAccountBuilder.from(MOCK_SOL_ACCOUNT_1)
        .withGroupIndex(0)
        .get();
      const { wallet, providers } = setup({
        accounts: [[mockEvmAccount0, mockEvmAccount1], [mockSolAccount0]],
      });

      await wallet.deleteAllMultichainAccountGroups();
      await wallet.alignAccounts();

      expect(providers[0].createAccounts).not.toHaveBeenCalled();
      expect(providers[1].createAccounts).not.toHaveBeenCalled();
      expect(wallet.isAligned()).toBe(true);
    });

    it('prunes empty groups, deletes orphaned non-EVM accounts, and throws when EVM deletion partially fails', async () => {
      const group1Evm = MockAccountBuilder.from(MOCK_WALLET_1_EVM_ACCOUNT)
        .withGroupIndex(1)
        .withId('mock-evm-group-1')
        .get();
      const group1Sol = MockAccountBuilder.from(MOCK_WALLET_1_SOL_ACCOUNT)
        .withGroupIndex(1)
        .withId('mock-sol-group-1')
        .get();
      const { wallet, providers, messenger } = setup({
        accounts: [
          [MOCK_WALLET_1_EVM_ACCOUNT, group1Evm],
          [MOCK_WALLET_1_SOL_ACCOUNT, group1Sol],
        ],
      });
      const captureExceptionSpy = vi.spyOn(messenger, 'captureException');
      const error = new Error('cannot delete group 0');
      providers[0].deleteAccounts.mockResolvedValueOnce({
        ok: false,
        failures: [{ id: MOCK_WALLET_1_EVM_ACCOUNT.id, error }],
      });
      providers[1].deleteAccount.mockImplementation(async (id: string) => {
        providers[1].accounts.delete(id);
      });

      expect(wallet.getNextGroupIndex()).toBe(2);

      await expect(wallet.deleteAllMultichainAccountGroups()).rejects.toThrow(
        'Failed to delete EVM accounts during wallet removal',
      );

      expect(providers[1].deleteAccounts).toHaveBeenCalledWith([group1Sol.id]);
      expect(wallet.getMultichainAccountGroup(1)).toBeUndefined();
      expect(wallet.getMultichainAccountGroup(0)).toBeDefined();
      expect(wallet.getNextGroupIndex()).toBe(1);
      expect(captureExceptionSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('getMultichainAccountGroup', () => {
    it('gets a multichain account group from its index', () => {
      const { wallet } = setup();

      const groupIndex = 0;
      const multichainAccountGroup =
        wallet.getMultichainAccountGroup(groupIndex);
      expect(multichainAccountGroup).toBeDefined();
      expect(multichainAccountGroup?.groupIndex).toBe(groupIndex);

      // We can still get a multichain account group as a "basic" account group too.
      const group = wallet.getAccountGroup(
        toMultichainAccountGroupId(wallet.id, groupIndex),
      );
      expect(group).toBeDefined();
      expect(group?.id).toBe(multichainAccountGroup?.id);
    });
  });

  describe('getAccountGroup', () => {
    it('gets the default multichain account group', () => {
      const { wallet } = setup();

      const group = wallet.getAccountGroup(toDefaultAccountGroupId(wallet.id));
      expect(group).toBeDefined();
      expect(group?.id).toBe(toMultichainAccountGroupId(wallet.id, 0));
    });

    it('gets a multichain account group when using a multichain account group id', () => {
      const { wallet } = setup();

      const group = wallet.getAccountGroup(toDefaultAccountGroupId(wallet.id));
      expect(group).toBeDefined();
      expect(group?.id).toBe(toMultichainAccountGroupId(wallet.id, 0));
    });

    it('returns undefined when using a bad multichain account group id', () => {
      const { wallet } = setup();

      const group = wallet.getAccountGroup(toAccountGroupId(wallet.id, 'bad'));
      expect(group).toBeUndefined();
    });
  });

  describe('createMultichainAccountGroup', () => {
    it('creates a multichain account group for a given index (waitForAllProvidersToFinishCreatingAccounts = false)', async () => {
      const groupIndex = 0;

      const { wallet, providers } = setup({
        accounts: [[], []], // 2 providers: EVM + SOL
      });

      const [evmProvider, solProvider] = providers;
      const mockNextEvmAccount = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(groupIndex)
        .get();
      evmProvider.createAccounts.mockResolvedValueOnce([mockNextEvmAccount]);
      evmProvider.getAccounts.mockReturnValueOnce([mockNextEvmAccount]);
      evmProvider.getAccount.mockReturnValueOnce(mockNextEvmAccount);

      // By default (wait=false), only the EVM provider creates the group immediately.
      // Non-EVM account creation is deferred via fire-and-forget alignAccounts, which
      // uses the batch Bip44DeriveIndexRange API.
      const specificGroup =
        await wallet.createMultichainAccountGroup(groupIndex);
      expect(specificGroup.groupIndex).toBe(groupIndex);

      // EVM provider is called during group creation.
      expect(evmProvider.createAccounts).toHaveBeenCalled();

      // Alignment fires as fire-and-forget, so wait for this.
      await waitForOtherProvidersToHaveBeenCalled([solProvider]);

      expect(solProvider.createAccounts).toHaveBeenCalledWith({
        type: AccountCreationType.Bip44DeriveIndexRange,
        entropySource: wallet.entropySource,
        range: { from: groupIndex, to: groupIndex },
      });
    });

    it('returns the same reference when re-creating using the same index (waitForAllProvidersToFinishCreatingAccounts = false)', async () => {
      const { wallet } = setup({
        accounts: [[MOCK_HD_ACCOUNT_1]],
      });

      const group = wallet.getMultichainAccountGroup(0);
      const newGroup = await wallet.createMultichainAccountGroup(0);

      expect(newGroup).toBe(group);
    });

    it('fails to create an account beyond the next index (waitForAllProvidersToFinishCreatingAccounts = false)', async () => {
      const { wallet } = setup({
        accounts: [[MOCK_HD_ACCOUNT_1]],
      });

      const groupIndex = 10;
      await expect(
        wallet.createMultichainAccountGroup(groupIndex),
      ).rejects.toThrow(
        `Bad group index, groupIndex (${groupIndex}) cannot be higher than the next available one (<= 1)`,
      );
    });

    it('still registers the account group when only some of the providers fail to create its account (waitForAllProvidersToFinishCreatingAccounts = true)', async () => {
      const groupIndex = 1;

      // Baseline accounts at index 0 for two providers
      const mockEvmAccount = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(0)
        .get();
      const mockSolAccount = MockAccountBuilder.from(MOCK_SOL_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(0)
        .get();

      const { wallet, providers } = setup({
        accounts: [[mockEvmAccount], [mockSolAccount]], // 2 providers
      });

      const [succeedingProvider, failingProvider] = providers;

      // Arrange: first provider fails, second succeeds creating one account at index 1
      failingProvider.createAccounts.mockRejectedValueOnce(
        new Error('Unable to create accounts'),
      );

      const mockNextEvmAccount = MockAccountBuilder.from(mockEvmAccount)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(groupIndex)
        .get();

      succeedingProvider.createAccounts.mockResolvedValueOnce([
        mockNextEvmAccount,
      ]);

      succeedingProvider.getAccounts.mockReturnValueOnce([mockNextEvmAccount]);
      succeedingProvider.getAccount.mockReturnValue(mockNextEvmAccount);

      // The provider failure is still a hard error...
      await expect(
        wallet.createMultichainAccountGroup(groupIndex, {
          waitForAllProvidersToFinishCreatingAccounts: true,
        }),
      ).rejects.toThrow('Unable to create accounts');

      // ...but the group is registered with the accounts that were created, so
      // the account tree shows it as `misaligned` instead of `uninitialized`.
      const group = wallet.getMultichainAccountGroup(groupIndex);
      expect(group).toBeDefined();
      expect(group?.getAccounts().map((account) => account.id)).toStrictEqual([
        mockNextEvmAccount.id,
      ]);
    });

    it('keeps every group in the range that got accounts when a provider fails (waitForAllProvidersToFinishCreatingAccounts = true)', async () => {
      const { wallet, providers } = setup({
        accounts: [[MOCK_WALLET_1_EVM_ACCOUNT], [MOCK_WALLET_1_SOL_ACCOUNT]],
      });

      const [evmProvider, solProvider] = providers;

      // Group 0 already exists from `setup`, so the range below creates 1 and 2.
      const evmAccounts = [1, 2].map((groupIndex) =>
        MockAccountBuilder.from(MOCK_WALLET_1_EVM_ACCOUNT)
          .withEntropySource(MOCK_WALLET_1_ENTROPY_SOURCE)
          .withGroupIndex(groupIndex)
          .withUuid()
          .get(),
      );

      for (const account of evmAccounts) {
        evmProvider.accounts.add(account.id);
      }

      evmProvider.createAccounts.mockResolvedValueOnce(evmAccounts);
      solProvider.createAccounts.mockRejectedValueOnce(
        new Error('Solana failed'),
      );

      await expect(
        wallet.createMultichainAccountGroups(
          { from: 0, to: 2 },
          { waitForAllProvidersToFinishCreatingAccounts: true },
        ),
      ).rejects.toThrow('Solana failed');

      // One provider failing must not discard the whole range. Every index that
      // got an account keeps its group, and the next group index stays correct.
      expect(
        wallet.getAccountGroups().map((group) => group.groupIndex),
      ).toStrictEqual([0, 1, 2]);
      expect(wallet.getNextGroupIndex()).toBe(3);

      // The groups that are missing the failed provider's account report as
      // misaligned, rather than being lost.
      expect(wallet.getMultichainAccountGroup(1)?.status).toBe('misaligned');
      expect(wallet.getMultichainAccountGroup(2)?.status).toBe('misaligned');
    });

    it('captures an error when a provider fails to create its account', async () => {
      const groupIndex = 1;
      const { wallet, providers, messenger } = setup({
        accounts: [[MOCK_HD_ACCOUNT_1]],
      });
      const [provider] = providers;
      const providerError = new Error('Unable to create accounts');
      provider.createAccounts.mockRejectedValueOnce(providerError);
      const captureExceptionSpy = vi.spyOn(messenger, 'captureException');
      await expect(
        wallet.createMultichainAccountGroup(groupIndex),
      ).rejects.toThrow('Unable to create accounts');
      expect(captureExceptionSpy).toHaveBeenCalledWith(
        createSentryError(
          'Unable to create some accounts with provider "Mocked Provider 0"',
          providerError,
          {
            isBatching: false,
            provider: 'Mocked Provider 0',
            range: { from: 1, to: 1 },
          },
        ),
      );
      expect(captureExceptionSpy.mock.lastCall[0]).toHaveProperty(
        'cause',
        providerError,
      );
    });

    it('does not capture exception when a provider times out creating accounts', async () => {
      const groupIndex = 1;
      const { wallet, providers, messenger } = setup({
        accounts: [[MOCK_HD_ACCOUNT_1]],
      });
      const [provider] = providers;
      provider.createAccounts.mockRejectedValueOnce(
        new TimeoutError('Timed out after: 500ms'),
      );
      const captureExceptionSpy = vi.spyOn(messenger, 'captureException');
      const consoleWarnSpy = vi
        .spyOn(console, 'warn')
        .mockImplementation(() => undefined);
      const consoleErrorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => undefined);
      await expect(
        wallet.createMultichainAccountGroup(groupIndex),
      ).rejects.toThrow('Timed out after: 500ms');
      expect(captureExceptionSpy).not.toHaveBeenCalled();
      expect(consoleWarnSpy).toHaveBeenCalled();
      expect(consoleErrorSpy).not.toHaveBeenCalled();
      consoleWarnSpy.mockRestore();
      consoleErrorSpy.mockRestore();
    });

    it('defers non-EVM account creation to alignment after group creation (waitForAllProvidersToFinishCreatingAccounts = false)', async () => {
      const groupIndex = 1;

      const mockEvmAccount0 = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(0)
        .get();
      const mockEvmAccount1 = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(groupIndex)
        .get();

      const { wallet, providers } = setup({
        accounts: [[mockEvmAccount0], []], // EVM has group 0, SOL has none
      });

      const [evmProvider, solProvider] = providers;
      evmProvider.createAccounts.mockResolvedValueOnce([mockEvmAccount1]);
      evmProvider.getAccounts.mockReturnValueOnce([mockEvmAccount1]);
      evmProvider.getAccount.mockReturnValueOnce(mockEvmAccount1);

      await wallet.createMultichainAccountGroup(groupIndex);

      // Alignment fires as fire-and-forget, so wait for this.
      await waitForOtherProvidersToHaveBeenCalled([solProvider]);

      expect(solProvider.createAccounts).toHaveBeenCalledWith({
        type: AccountCreationType.Bip44DeriveIndexRange,
        entropySource: wallet.entropySource,
        range: { from: groupIndex, to: groupIndex },
      });
    });
  });

  describe('createNextMultichainAccountGroup', () => {
    it('does not schedule alignment (uses all providers synchronously)', async () => {
      const mockEvmAccount = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(0)
        .get();
      const mockSolAccount = MockAccountBuilder.from(MOCK_SOL_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(0)
        .get();

      const { wallet, providers } = setup({
        accounts: [
          [mockEvmAccount], // EVM provider.
          [mockSolAccount], // Solana provider.
        ],
      });

      const mockNextEvmAccount = MockAccountBuilder.from(mockEvmAccount)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(1)
        .get();
      const mockNextSolAccount = MockAccountBuilder.from(mockSolAccount)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(1)
        .withUuid()
        .get();

      const [evmAccountProvider, solAccountProvider] = providers;
      for (const [mockAccountProvider, mockNextAccount] of [
        [evmAccountProvider, mockNextEvmAccount],
        [solAccountProvider, mockNextSolAccount],
      ] as const) {
        mockAccountProvider.createAccounts.mockResolvedValueOnce([
          mockNextAccount,
        ]);
        mockAccountProvider.getAccounts.mockReturnValueOnce([mockNextAccount]);
        mockAccountProvider.getAccount.mockReturnValueOnce(mockNextAccount);
      }

      const alignAccountsOfSpy = vi.spyOn(wallet, 'alignAccountsOf');
      const alignAccountsSpy = vi.spyOn(wallet, 'alignAccounts');

      await wallet.createNextMultichainAccountGroup();

      // createNextMultichainAccountGroup uses wait=true, so no alignment is scheduled.
      expect(alignAccountsOfSpy).not.toHaveBeenCalled();
      expect(alignAccountsSpy).not.toHaveBeenCalled();
    });

    it('creates the next multichain account group (with multiple providers)', async () => {
      const mockEvmAccount = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(0)
        .get();
      const mockSolAccount = MockAccountBuilder.from(MOCK_SOL_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(0)
        .get();

      const { wallet, providers } = setup({
        accounts: [
          [mockEvmAccount], // EVM provider.
          [mockSolAccount], // Solana provider.
        ],
      });

      const mockNextEvmAccount = MockAccountBuilder.from(mockEvmAccount)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(1)
        .get();
      const mockNextSolAccount = MockAccountBuilder.from(mockSolAccount)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(1)
        .withUuid() // Required by KeyringClient.
        .get();

      // We need to mock every call made to the providers when creating an accounts:
      const [evmAccountProvider, solAccountProvider] = providers;
      for (const [mockAccountProvider, mockNextAccount] of [
        [evmAccountProvider, mockNextEvmAccount],
        [solAccountProvider, mockNextSolAccount],
      ] as const) {
        mockAccountProvider.createAccounts.mockResolvedValueOnce([
          mockNextAccount,
        ]);
        mockAccountProvider.getAccounts.mockReturnValueOnce([mockNextAccount]);
        mockAccountProvider.getAccount.mockReturnValueOnce(mockNextAccount);
      }

      const nextGroup = await wallet.createNextMultichainAccountGroup();
      expect(nextGroup.groupIndex).toBe(1);

      const internalAccounts = nextGroup.getAccounts();
      expect(internalAccounts).toHaveLength(2); // EVM + SOL.
      expect(internalAccounts[0].type).toBe(EthAccountType.Eoa);
      expect(internalAccounts[1].type).toBe(SolAccountType.DataAccount);
      expect(wallet.getAccountGroups()).toHaveLength(2);
    });
  });

  describe('createMultichainAccountGroups', () => {
    it('creates multiple groups from 0 to maxGroupIndex when no groups exist (waitForAllProvidersToFinishCreatingAccounts = false)', async () => {
      const { wallet, providers } = setup({
        accounts: [[], []],
      });

      const [evmProvider, solProvider] = providers;

      // Mock EVM provider to return accounts for groups 0, 1, 2.
      const evmAccounts = [
        MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
          .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
          .withGroupIndex(0)
          .get(),
        MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
          .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
          .withGroupIndex(1)
          .get(),
        MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
          .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
          .withGroupIndex(2)
          .get(),
      ];
      evmProvider.createAccounts.mockResolvedValueOnce(evmAccounts);

      // With wait=false (default), only the EVM provider creates accounts immediately.
      const groups = await wallet.createMultichainAccountGroups({ to: 2 });

      expect(groups).toHaveLength(3);
      expect(groups[0].groupIndex).toBe(0);
      expect(groups[1].groupIndex).toBe(1);
      expect(groups[2].groupIndex).toBe(2);
      expect(wallet.getAccountGroups()).toHaveLength(3);

      // EVM is called for creation; SOL is called by fire-and-forget alignment
      // covering the full batch range via the Bip44DeriveIndexRange API.
      expect(evmProvider.createAccounts).toHaveBeenCalled();

      // Alignment fires as fire-and-forget, so wait for this.
      await waitForOtherProvidersToHaveBeenCalled([solProvider]);

      expect(solProvider.createAccounts).toHaveBeenCalledWith({
        type: AccountCreationType.Bip44DeriveIndexRange,
        entropySource: wallet.entropySource,
        range: { from: 0, to: 2 },
      });
    });

    it('returns existing groups and creates new ones when some groups already exist (waitForAllProvidersToFinishCreatingAccounts = false)', async () => {
      const mockEvmAccount0 = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(0)
        .get();
      const mockSolAccount0 = MockAccountBuilder.from(MOCK_SOL_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(0)
        .get();

      const { wallet, providers } = setup({
        accounts: [[mockEvmAccount0], [mockSolAccount0]],
      });

      const [evmProvider, solProvider] = providers;

      // Mock EVM provider to return accounts for groups 1, 2 (group 0 already exists).
      const evmAccounts = [
        MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
          .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
          .withGroupIndex(1)
          .get(),
        MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
          .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
          .withGroupIndex(2)
          .get(),
      ];
      evmProvider.createAccounts.mockResolvedValueOnce(evmAccounts);

      // We use a non-resolving mock for SOL provider because we want to verify
      // that it's not called during group creation, but rather during the deferred alignment.
      const {
        promise: mockSolCreateAccountsPromise,
        resolve: mockSolCreateAccountsResolve,
      } = createDeferredPromise();
      vi.spyOn(solProvider, 'createAccounts').mockImplementationOnce(
        () => mockSolCreateAccountsPromise,
      );

      // With wait=false (default), only EVM accounts are created immediately.
      const groups = await wallet.createMultichainAccountGroups({ to: 2 });

      // At this point, only EVM provider should have been called to create accounts for groups 1 and 2, but
      // the SOL provider is has been scheduled, so it shouldn't block.
      expect(groups).toHaveLength(3);
      expect(groups[0].groupIndex).toBe(0); // Existing group.
      expect(groups[1].groupIndex).toBe(1); // New group.
      expect(groups[2].groupIndex).toBe(2); // New group.
      expect(wallet.getAccountGroups()).toHaveLength(3);

      // SOL provider is not called during group creation; it's deferred to alignment.
      mockSolCreateAccountsResolve();
      await mockSolCreateAccountsPromise;
      expect(solProvider.createAccounts).toHaveBeenCalled();
    });

    it('returns all existing groups when maxGroupIndex is less than nextGroupIndex', async () => {
      const mockEvmAccount0 = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(0)
        .get();
      const mockEvmAccount1 = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(1)
        .get();
      const mockEvmAccount2 = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(2)
        .get();

      const { wallet } = setup({
        accounts: [[mockEvmAccount0, mockEvmAccount1, mockEvmAccount2]],
      });

      // Request groups 0-1 when groups 0-2 exist.
      const groups = await wallet.createMultichainAccountGroups({ to: 1 });

      expect(groups).toHaveLength(2);
      expect(groups[0].groupIndex).toBe(0);
      expect(groups[1].groupIndex).toBe(1);
      // Verify we didn't create any new groups.
      expect(wallet.getAccountGroups()).toHaveLength(3);
    });

    it('throws when maxGroupIndex is negative', async () => {
      const { wallet } = setup({
        accounts: [[]],
      });

      const badIndex = -1;
      await expect(
        wallet.createMultichainAccountGroups({ to: badIndex }),
      ).rejects.toThrow(`Bad range, to (${badIndex}) must be >= 0`);
    });

    it('captures an error with batch mode message when EVM provider fails', async () => {
      const { wallet, providers, messenger } = setup({
        accounts: [[]],
      });

      const [evmProvider] = providers;
      const providerError = new Error('EVM provider failed');
      evmProvider.createAccounts.mockRejectedValueOnce(providerError);

      const captureExceptionSpy = vi.spyOn(messenger, 'captureException');

      await expect(
        wallet.createMultichainAccountGroups({ to: 2 }),
      ).rejects.toThrow('EVM provider failed');

      expect(captureExceptionSpy).toHaveBeenCalledWith(
        createSentryError(
          'Unable to create some accounts (batch) with provider "Mocked Provider 0"',
          providerError,
          {
            isBatching: true,
            provider: 'Mocked Provider 0',
            range: { from: 0, to: 2 },
          },
        ),
      );
      expect(captureExceptionSpy.mock.lastCall[0]).toHaveProperty(
        'cause',
        providerError,
      );
    });

    it('does not capture exception when a provider times out creating accounts in batch', async () => {
      const { wallet, providers, messenger } = setup({
        accounts: [[]],
      });

      const [evmProvider] = providers;
      evmProvider.createAccounts.mockRejectedValueOnce(
        new TimeoutError('Timed out after: 500ms'),
      );

      const captureExceptionSpy = vi.spyOn(messenger, 'captureException');
      const consoleWarnSpy = vi
        .spyOn(console, 'warn')
        .mockImplementation(() => undefined);
      const consoleErrorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => undefined);

      await expect(
        wallet.createMultichainAccountGroups({ to: 2 }),
      ).rejects.toThrow('Timed out after: 500ms');

      expect(captureExceptionSpy).not.toHaveBeenCalled();
      expect(consoleWarnSpy).toHaveBeenCalled();
      expect(consoleErrorSpy).not.toHaveBeenCalled();
      consoleWarnSpy.mockRestore();
      consoleErrorSpy.mockRestore();
    });

    it('creates accounts for all providers synchronously when waitForAllProvidersToFinishCreatingAccounts is true', async () => {
      const { wallet, providers } = setup({
        accounts: [[], []],
      });

      const [evmProvider, solProvider] = providers;

      // Mock EVM provider.
      const evmAccount = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(0)
        .get();
      evmProvider.createAccounts.mockResolvedValueOnce([evmAccount]);

      // Mock SOL provider.
      const solAccount = MockAccountBuilder.from(MOCK_SOL_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(0)
        .get();
      solProvider.createAccounts.mockResolvedValueOnce([solAccount]);

      const alignAccountsSpy = vi.spyOn(wallet, 'alignAccounts');

      const groups = await wallet.createMultichainAccountGroups(
        { to: 0 },
        {
          waitForAllProvidersToFinishCreatingAccounts: true,
        },
      );

      expect(groups).toHaveLength(1);
      expect(groups[0].groupIndex).toBe(0);

      // Both providers are called synchronously; no alignment is scheduled.
      expect(evmProvider.createAccounts).toHaveBeenCalled();
      expect(solProvider.createAccounts).toHaveBeenCalled();
      expect(alignAccountsSpy).not.toHaveBeenCalled();
    });

    it('defers non-EVM account creation to alignment after group creation (waitForAllProvidersToFinishCreatingAccounts = false)', async () => {
      const { wallet, providers } = setup({
        accounts: [[], []],
      });

      const [evmProvider, solProvider] = providers;

      const evmAccount = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(0)
        .get();
      evmProvider.createAccounts.mockResolvedValueOnce([evmAccount]);

      await wallet.createMultichainAccountGroups({ to: 0 });

      // Alignment fires as fire-and-forget, so wait for this.
      await waitForOtherProvidersToHaveBeenCalled([solProvider]);

      expect(solProvider.createAccounts).toHaveBeenCalledWith({
        type: AccountCreationType.Bip44DeriveIndexRange,
        entropySource: wallet.entropySource,
        range: { from: 0, to: 0 },
      });
    });

    it('includes existing groups beyond a gap in deferred alignment', async () => {
      const account0 = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(0)
        .get();
      const account2 = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(2)
        .withUuid()
        .get();

      // Wallet with groups 0 and 2, gap at 1.
      const { wallet, providers } = setup({
        accounts: [[account0, account2], []],
      });

      const [evmProvider, solProvider] = providers;
      const readiness = createDeferredPromise<void>();
      solProvider.ensureReady.mockReturnValueOnce(readiness.promise);
      const existingGroup = wallet.getMultichainAccountGroup(2);

      const account1 = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(1)
        .withUuid()
        .get();
      const account2Updated = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(2)
        .withUuid()
        .get();
      // Provider returns accounts for both gap (1) and existing (2) indices.
      evmProvider.createAccounts.mockResolvedValueOnce([
        account1,
        account2Updated,
      ]);

      // Request range [0..2]: pre-loop pushes group 0, then creates [1..2].
      // Group 1 is new (created), group 2 already exists (updated — hits update branch).
      const groups = await wallet.createMultichainAccountGroups({
        from: 0,
        to: 2,
      });

      readiness.resolve();
      await vi.waitFor(() => {
        expect(solProvider.createAccounts).toHaveBeenCalledExactlyOnceWith({
          type: AccountCreationType.Bip44DeriveIndexRange,
          entropySource: wallet.entropySource,
          range: { from: 0, to: 2 },
        });
      });

      expect(groups).toHaveLength(3); // group 0 (pre-loop) + group 1 (created) + group 2 (updated).
      expect(groups[0].groupIndex).toBe(0);
      expect(groups[1].groupIndex).toBe(1);
      expect(groups[2].groupIndex).toBe(2);
      // Group 2 was updated (not re-created), still exists.
      expect(groups[2]).toBe(existingGroup);
    });

    it('does not throw if a group cannot be created if it has no accounts', async () => {
      const { wallet, providers } = setup({
        accounts: [[]],
      });

      const [evmProvider] = providers;

      // Provider only returns an account for group 0, not group 1 in the range [0..1].
      const account0 = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(0)
        .get();
      evmProvider.createAccounts.mockResolvedValueOnce([account0]);

      // Request range [0..1] BUT group 1 has no accounts.
      const groups = await wallet.createMultichainAccountGroups(
        { from: 0, to: 1 },
        { waitForAllProvidersToFinishCreatingAccounts: true },
      );

      expect(groups).toHaveLength(1);
      expect(groups[0].groupIndex).toBe(0);
      expect(wallet.getMultichainAccountGroup(1)).toBeUndefined();
    });

    it('calls ensureReady on non-EVM providers before acquiring the wallet lock in the fire-and-forget alignment path', async () => {
      const { wallet, providers } = setup({
        accounts: [[MOCK_WALLET_1_EVM_ACCOUNT], []],
      });

      const [, solProvider] = providers;
      const statusAtEnsureReady: string[] = [];

      solProvider.ensureReady.mockImplementation(async () => {
        // The wallet lock must NOT be held when ensureReady is called.
        statusAtEnsureReady.push(wallet.status);
      });

      await wallet.createMultichainAccountGroups({ from: 0, to: 0 });

      // Wait for the fire-and-forget alignment to complete.
      await waitForOtherProvidersToHaveBeenCalled([solProvider]);

      expect(solProvider.ensureReady).toHaveBeenCalledTimes(1);
      expect(statusAtEnsureReady[0]).toBe('ready');
    });

    it.each([
      {
        finalStatus: 'aligned',
        finishReadiness: (
          readiness: ReturnType<typeof createDeferredPromise<void>>,
        ): void => readiness.resolve(),
        createCalls: 1,
        statuses: ['misaligned', 'aligned'],
      },
      {
        finalStatus: 'misaligned',
        finishReadiness: (
          readiness: ReturnType<typeof createDeferredPromise<void>>,
        ): void => readiness.reject(new Error('Snap platform not ready')),
        createCalls: 0,
        statuses: ['misaligned'],
      },
    ])(
      'reports misaligned during deferred creation and $finalStatus after readiness',
      async ({ finalStatus, finishReadiness, createCalls, statuses }) => {
        const { wallet, providers, messenger } = setup({
          accounts: [[], []],
        });
        const [evmProvider, solProvider] = providers;
        const readiness = createDeferredPromise<void>();
        solProvider.ensureReady.mockReturnValueOnce(readiness.promise);
        mockCreateAccountsOnce(evmProvider, [MOCK_WALLET_1_EVM_ACCOUNT]);
        mockCreateAccountsOnce(solProvider, [MOCK_WALLET_1_SOL_ACCOUNT]);
        const statusChanged = vi.fn((groupId: string) =>
          wallet.getMultichainAccountGroups().find(({ id }) => id === groupId),
        );
        messenger.subscribe(
          'MultichainAccountService:groupStatusChange',
          statusChanged,
        );

        const [group] = await wallet.createMultichainAccountGroups({
          from: 0,
          to: 0,
        });

        expect(group.status).toBe('misaligned');
        expect(statusChanged).toHaveNthReturnedWith(1, group);
        expect(wallet.status).toBe('ready');
        expect(solProvider.createAccounts).not.toHaveBeenCalled();

        finishReadiness(readiness);

        await waitForOtherProvidersToHaveBeenCalled([solProvider]);
        expect(group.status).toBe(finalStatus);
        expect(statusChanged.mock.calls).toStrictEqual(
          statuses.map((status) => [group.id, status]),
        );
        expect(solProvider.createAccounts).toHaveBeenCalledTimes(createCalls);
      },
    );

    it('leaves existing groups misaligned if extending the range fails', async () => {
      const { wallet, providers } = setup({
        accounts: [[MOCK_WALLET_1_EVM_ACCOUNT], []],
      });
      const [evmProvider, solProvider] = providers;
      const group = wallet.getMultichainAccountGroup(0);
      evmProvider.createAccounts.mockRejectedValueOnce(
        new Error('EVM creation failed'),
      );

      await expect(
        wallet.createMultichainAccountGroups({ from: 0, to: 1 }),
      ).rejects.toThrow('EVM creation failed');

      expect(group?.status).toBe('misaligned');
      expect(solProvider.ensureReady).not.toHaveBeenCalled();
    });

    it('aligns surviving groups but skips a group replaced during deferred readiness', async () => {
      const originalAccount = MockAccountBuilder.from(MOCK_WALLET_1_EVM_ACCOUNT)
        .withGroupIndex(1)
        .withUuid()
        .get();
      const replacementAccount = MockAccountBuilder.from(originalAccount)
        .withUuid()
        .get();
      const { wallet, providers, messenger } = setup({
        accounts: [[MOCK_WALLET_1_EVM_ACCOUNT, originalAccount], []],
      });
      const [evmProvider, solProvider] = providers;
      const readiness = createDeferredPromise<void>();
      solProvider.ensureReady.mockReturnValueOnce(readiness.promise);

      const [survivingGroup, originalGroup] =
        await wallet.createMultichainAccountGroups({ from: 0, to: 1 });

      vi.spyOn(messenger, 'captureException').mockImplementation(
        () => undefined,
      );
      evmProvider.deleteAccounts.mockResolvedValueOnce({
        ok: false,
        failures: [
          {
            id: MOCK_WALLET_1_EVM_ACCOUNT.id,
            error: new Error('Cannot delete group 0'),
          },
        ],
      });
      await expect(wallet.deleteAllMultichainAccountGroups()).rejects.toThrow(
        'Failed to delete EVM accounts during wallet removal',
      );

      mockCreateAccountsOnce(evmProvider, [replacementAccount]);
      const replacement = await wallet.createMultichainAccountGroup(1, {
        waitForAllProvidersToFinishCreatingAccounts: true,
      });
      expect(replacement).not.toBe(originalGroup);
      expect(replacement.id).toBe(originalGroup.id);
      solProvider.createAccounts.mockClear();
      mockCreateAccountsOnce(solProvider, [MOCK_WALLET_1_SOL_ACCOUNT]);

      readiness.resolve();
      await vi.waitFor(() => expect(survivingGroup.isAligned()).toBe(true));

      expect(solProvider.createAccounts).toHaveBeenCalledExactlyOnceWith({
        type: AccountCreationType.Bip44DeriveIndexRange,
        entropySource: wallet.entropySource,
        range: { from: 0, to: 0 },
      });
      expect(replacement.isAligned()).toBe(false);
    });

    it('does not start deferred alignment when no provider becomes ready', async () => {
      const { wallet, providers, messenger } = setup({
        accounts: [[MOCK_WALLET_1_EVM_ACCOUNT], []],
      });
      const [, solProvider] = providers;
      solProvider.ensureReady.mockRejectedValueOnce(
        new Error('Snap platform not ready'),
      );
      const statusChanged = vi.fn();
      messenger.subscribe(
        'MultichainAccountService:walletStatusChange',
        statusChanged,
      );

      await wallet.createMultichainAccountGroups({ to: 0 });
      await waitForOtherProvidersToHaveBeenCalled([solProvider]);

      expect(solProvider.ensureReady).toHaveBeenCalledTimes(1);
      expect(solProvider.createAccounts).not.toHaveBeenCalled();
      expect(statusChanged).not.toHaveBeenCalledWith(
        wallet.id,
        'in-progress:alignment',
      );
    });

    it('skips a provider that fails ensureReady but still aligns the others', async () => {
      // EVM + two non-EVM providers; SOL fails ensureReady, BTC succeeds.
      const { wallet, providers } = setup({
        accounts: [
          [MOCK_WALLET_1_EVM_ACCOUNT],
          [], // SOL — will fail ensureReady
          [], // BTC — will succeed ensureReady
        ],
      });

      const [, solProvider, btcProvider] = providers;

      solProvider.ensureReady.mockRejectedValueOnce(
        new Error('Snap platform not ready'),
      );

      // Use a deferred promise as a reliable signal that the BTC alignment ran.
      const { promise: btcAligned, resolve: resolveBtcAligned } =
        createDeferredPromise();
      btcProvider.createAccounts.mockImplementationOnce(async () => {
        resolveBtcAligned();
        return [];
      });

      await wallet.createMultichainAccountGroups({ from: 0, to: 0 });

      // Wait until BTC alignment has actually run.
      await btcAligned;

      // SOL was excluded (ensureReady failed); BTC proceeded normally.
      expect(solProvider.createAccounts).not.toHaveBeenCalled();
      expect(btcProvider.createAccounts).toHaveBeenCalled();
    });

    it('logs an error to console when post-alignment fails unexpectedly', async () => {
      const { wallet, providers } = setup({
        accounts: [[MOCK_WALLET_1_EVM_ACCOUNT], []],
      });

      const [, solProvider] = providers;
      mockCreateAccountsOnce(solProvider, [MOCK_WALLET_1_SOL_ACCOUNT]);
      const [group] = wallet.getMultichainAccountGroups();
      const alignmentError = new Error('Unexpected alignment failure');
      vi.spyOn(group, 'update').mockImplementationOnce(() => {
        throw alignmentError;
      });

      const consoleErrorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => undefined);

      const from = 0;
      const to = 2;
      await wallet.createMultichainAccountGroups({ from, to });

      // Wait for the fire-and-forget alignment to have run and failed.
      await waitForOtherProvidersToHaveBeenCalled([solProvider]);

      expect(consoleErrorSpy).toHaveBeenCalledWith(
        `Unable to align non-EVM accounts from group index ${from} to ${to}`,
        alignmentError,
      );
    });
  });

  describe('alignAccounts', () => {
    it('creates missing accounts only for providers with no accounts associated with a particular group index', async () => {
      const mockEvmAccount1 = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(0)
        .get();
      const mockEvmAccount2 = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(1)
        .get();
      const mockSolAccount = MockAccountBuilder.from(MOCK_SOL_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(0)
        .get();
      const { wallet, providers, messenger } = setup({
        accounts: [[mockEvmAccount1, mockEvmAccount2], [mockSolAccount]],
      });

      const mockWalletStatusChange = vi
        .fn()
        // 1. Triggered when group alignment begins.
        .mockImplementationOnce((walletId, status) => {
          expect(walletId).toBe(wallet.id);
          expect(status).toBe('in-progress:alignment');
        })
        // 2. Triggered when group alignment ends.
        .mockImplementationOnce((walletId, status) => {
          expect(walletId).toBe(wallet.id);
          expect(status).toBe('ready');
        });

      messenger.subscribe(
        'MultichainAccountService:walletStatusChange',
        mockWalletStatusChange,
      );

      await wallet.alignAccounts();

      // Sol provider is missing group 1 only; it should be called for that
      // missing sub-range only, NOT the already-aligned group 0.
      expect(providers[1].createAccounts).toHaveBeenCalledWith({
        type: AccountCreationType.Bip44DeriveIndexRange,
        entropySource: wallet.entropySource,
        range: { from: 1, to: 1 },
      });
      expect(providers[1].createAccounts).not.toHaveBeenCalledWith(
        expect.objectContaining({ range: { from: 0, to: 1 } }),
      );

      // EVM provider already has both groups aligned, so it must not be asked
      // to create (or re-trace) any account during alignment.
      expect(providers[0].createAccounts).not.toHaveBeenCalled();
    });

    it('does not re-create accounts for providers that are already aligned across the whole range', async () => {
      // Both groups have EVM + SOL accounts already; nothing is missing for SOL,
      // but EVM is missing group 1 to force the wallet out of the aligned state.
      const mockEvmAccount0 = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(0)
        .get();
      const mockSolAccount0 = MockAccountBuilder.from(MOCK_SOL_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(0)
        .get();
      const mockSolAccount1 = MockAccountBuilder.from(MOCK_SOL_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(1)
        .withUuid()
        .get();

      const { wallet, providers } = setup({
        // EVM only has group 0 (missing group 1), SOL has both groups.
        accounts: [[mockEvmAccount0], [mockSolAccount0, mockSolAccount1]],
      });

      await wallet.alignAccounts();

      // SOL is aligned for every group in the range, so it must be skipped
      // entirely (no spans, no work).
      expect(providers[1].createAccounts).not.toHaveBeenCalled();
    });

    it('creates accounts only for the non-contiguous missing sub-ranges', async () => {
      // EVM present for groups 0, 1, 2, 3. SOL present for groups 0 and 2, so it
      // is missing the non-contiguous indices 1 and 3.
      const evmAccounts = [0, 1, 2, 3].map((groupIndex) =>
        MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
          .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
          .withGroupIndex(groupIndex)
          .withUuid()
          .get(),
      );
      const solAccounts = [0, 2].map((groupIndex) =>
        MockAccountBuilder.from(MOCK_SOL_ACCOUNT_1)
          .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
          .withGroupIndex(groupIndex)
          .withUuid()
          .get(),
      );

      const { wallet, providers } = setup({
        accounts: [evmAccounts, solAccounts],
      });

      await wallet.alignAccounts();

      // Two separate single-index sub-ranges, one per gap.
      expect(providers[1].createAccounts).toHaveBeenCalledWith({
        type: AccountCreationType.Bip44DeriveIndexRange,
        entropySource: wallet.entropySource,
        range: { from: 1, to: 1 },
      });
      expect(providers[1].createAccounts).toHaveBeenCalledWith({
        type: AccountCreationType.Bip44DeriveIndexRange,
        entropySource: wallet.entropySource,
        range: { from: 3, to: 3 },
      });
      expect(providers[1].createAccounts).toHaveBeenCalledTimes(2);
    });

    it('updates a group when a provider returns accounts during alignment', async () => {
      const mockEvmAccount = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(0)
        .get();
      const mockSolAccount = MockAccountBuilder.from(MOCK_SOL_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(0)
        .withUuid()
        .get();

      const { wallet, providers } = setup({
        accounts: [[mockEvmAccount], []], // SOL provider has no accounts yet
      });

      // SOL provider returns an account for group 0 during alignment (also updates internal mock state)
      mockCreateAccountsOnce(providers[1], [mockSolAccount]);

      await wallet.alignAccounts();

      // The group should now include the newly aligned SOL account
      const group = wallet.getMultichainAccountGroup(0);
      expect(group).toBeDefined();
      expect(group?.getAccounts()).toContainEqual(
        expect.objectContaining({ id: mockSolAccount.id }),
      );
    });

    it('logs a warning and does not throw when a provider fails during alignment', async () => {
      const mockEvmAccount = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(0)
        .get();

      const { wallet, providers } = setup({
        accounts: [[mockEvmAccount], []], // EVM + SOL
      });

      const consoleWarnSpy = vi
        .spyOn(console, 'warn')
        .mockImplementation(() => undefined);

      providers[1].createAccounts.mockRejectedValueOnce(
        new Error('alignment provider failed'),
      );

      // Should not throw; failures during alignment are best-effort
      expect(await wallet.alignAccounts()).toBeUndefined();
      expect(consoleWarnSpy).toHaveBeenCalledWith(
        expect.stringContaining('Unable to align some accounts'),
      );
    });

    it('is a no-op when the wallet is already aligned', async () => {
      const { wallet, providers } = setup({
        accounts: [[MOCK_WALLET_1_EVM_ACCOUNT], [MOCK_WALLET_1_SOL_ACCOUNT]],
      });

      await wallet.alignAccounts();

      expect(providers[0].createAccounts).not.toHaveBeenCalled();
      expect(providers[1].createAccounts).not.toHaveBeenCalled();
    });

    it('tracks alignment for a large range without exhausting the call stack', async () => {
      const groupCount = 10_000;
      const evmAccounts = Array.from({ length: groupCount }, (_, groupIndex) =>
        MockAccountBuilder.from(MOCK_WALLET_1_EVM_ACCOUNT)
          .withGroupIndex(groupIndex)
          .withUuid()
          .get(),
      );
      const { wallet, providers } = setup({ accounts: [evmAccounts, []] });
      const groups = wallet.getMultichainAccountGroups();
      let statusesDuringAlignment: Set<string> | undefined;
      providers[1].createAccounts.mockImplementationOnce(async () => {
        statusesDuringAlignment = new Set(groups.map((group) => group.status));
        return [];
      });

      await wallet.alignAccounts();

      expect(groups).toHaveLength(groupCount);
      expect(statusesDuringAlignment).toStrictEqual(new Set(['misaligned']));
      expect(new Set(groups.map((group) => group.status))).toStrictEqual(
        new Set(['misaligned']),
      );
    });

    it('publishes aligned only after missing accounts are added to the group', async () => {
      const evmAccount0 = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(0)
        .get();
      const solAccount0 = MockAccountBuilder.from(MOCK_SOL_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(0)
        .get();
      const evmAccount1 = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(1)
        .withUuid()
        .get();
      const solAccount1 = MockAccountBuilder.from(MOCK_SOL_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(1)
        .withUuid()
        .get();

      const { wallet, providers, messenger } = setup({
        accounts: [[evmAccount0, evmAccount1], [solAccount0]],
      });
      const group0 = wallet.getMultichainAccountGroup(0);
      const group1 = wallet.getMultichainAccountGroup(1);
      expect(group0?.status).toBe('aligned');
      expect(group1?.status).toBe('misaligned');

      const statusEvents: [string, string][] = [];
      messenger.subscribe(
        'MultichainAccountService:groupStatusChange',
        (groupId, status) => {
          statusEvents.push([groupId, status]);
        },
      );

      let observedGroup0Status: string | undefined;
      let observedGroup1Status: string | undefined;
      providers[1].createAccounts.mockImplementationOnce(async () => {
        observedGroup0Status = group0?.status;
        observedGroup1Status = group1?.status;
        providers[1].mockAccounts.push(solAccount1);
        providers[1].accounts.add(solAccount1.id);
        return [solAccount1];
      });

      await wallet.alignAccounts();

      expect(observedGroup0Status).toBe('aligned');
      expect(observedGroup1Status).toBe('misaligned');
      expect(group0?.status).toBe('aligned');
      expect(group1?.status).toBe('aligned');
      expect(statusEvents).toStrictEqual([[group1?.id, 'aligned']]);
    });

    it('keeps the group misaligned without publishing an event when alignment fails', async () => {
      const mockEvmAccount = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(0)
        .get();

      const { wallet, providers, messenger } = setup({
        accounts: [[mockEvmAccount], []],
      });
      const group = wallet.getMultichainAccountGroup(0);
      expect(group?.status).toBe('misaligned');

      const statusEvents: [string, string][] = [];
      messenger.subscribe(
        'MultichainAccountService:groupStatusChange',
        (groupId, status) => {
          statusEvents.push([groupId, status]);
        },
      );

      const consoleWarnSpy = vi
        .spyOn(console, 'warn')
        .mockImplementation(() => undefined);

      let observedStatus: string | undefined;
      providers[1].createAccounts.mockImplementationOnce(async () => {
        observedStatus = group?.status;
        throw new Error('alignment failed');
      });

      await wallet.alignAccounts();

      expect(observedStatus).toBe('misaligned');
      expect(group?.status).toBe('misaligned');
      expect(statusEvents).toStrictEqual([]);

      consoleWarnSpy.mockRestore();
    });
  });

  describe('alignGroup', () => {
    it('aligns a specific multichain account group', async () => {
      const mockEvmAccount = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(0)
        .get();
      const mockSolAccount = MockAccountBuilder.from(MOCK_SOL_ACCOUNT_1)
        .withEntropySource(MOCK_HD_KEYRING_1.metadata.id)
        .withGroupIndex(1)
        .get();
      const { wallet, providers, messenger } = setup({
        accounts: [[mockEvmAccount], [mockSolAccount]],
      });

      const mockWalletStatusChange = vi
        .fn()
        // 1. Triggered when group alignment begins.
        .mockImplementationOnce((walletId, status) => {
          expect(walletId).toBe(wallet.id);
          expect(status).toBe('in-progress:alignment');
        })
        // 2. Triggered when group alignment ends.
        .mockImplementationOnce((walletId, status) => {
          expect(walletId).toBe(wallet.id);
          expect(status).toBe('ready');
        });

      messenger.subscribe(
        'MultichainAccountService:walletStatusChange',
        mockWalletStatusChange,
      );

      await wallet.alignAccountsOf(0);

      // Sol provider is missing group 0; should be called via the batch range API for that group only.
      expect(providers[1].createAccounts).toHaveBeenCalledWith({
        type: AccountCreationType.Bip44DeriveIndexRange,
        entropySource: wallet.entropySource,
        range: { from: 0, to: 0 },
      });

      expect(providers[1].createAccounts).not.toHaveBeenCalledWith({
        type: AccountCreationType.Bip44DeriveIndexRange,
        entropySource: wallet.entropySource,
        range: { from: 1, to: 1 },
      });
    });

    it('is a no-op when the group is already aligned', async () => {
      const { wallet, providers } = setup({
        accounts: [[MOCK_WALLET_1_EVM_ACCOUNT], [MOCK_WALLET_1_SOL_ACCOUNT]],
      });

      await wallet.alignAccountsOf(0);

      expect(providers[0].createAccounts).not.toHaveBeenCalled();
      expect(providers[1].createAccounts).not.toHaveBeenCalled();
    });
  });

  describe('isAligned', () => {
    it('returns true when all groups are aligned', () => {
      const { wallet } = setup({
        accounts: [[MOCK_WALLET_1_EVM_ACCOUNT], [MOCK_WALLET_1_SOL_ACCOUNT]],
      });

      expect(wallet.isAligned()).toBe(true);
    });

    it('returns false when at least one group is not aligned', () => {
      const { wallet } = setup({
        accounts: [
          [MOCK_WALLET_1_EVM_ACCOUNT],
          [], // second provider has no accounts, so the group is not aligned
        ],
      });

      expect(wallet.isAligned()).toBe(false);
    });

    it('returns true for a wallet with no groups', () => {
      const serviceMessenger =
        getMultichainAccountServiceMessenger(getRootMessenger());
      const wallet = new MultichainAccountWallet<Bip44Account<InternalAccount>>(
        {
          entropySource: MOCK_WALLET_1_ENTROPY_SOURCE,
          providers: [],
          messenger: serviceMessenger,
        },
      );
      wallet.init({});

      expect(wallet.isAligned()).toBe(true);
    });
  });

  describe('discoverAccounts', () => {
    it('runs discovery', async () => {
      const { wallet, providers, messenger } = setup({
        accounts: [[], []],
      });

      providers[0].discoverAccounts
        .mockImplementationOnce(async () => [MOCK_HD_ACCOUNT_1])
        .mockImplementationOnce(async () => []);
      providers[1].discoverAccounts
        .mockImplementationOnce(async () => [MOCK_SOL_ACCOUNT_1])
        .mockImplementationOnce(async () => []);

      const mockWalletStatusChange = vi
        .fn()
        // 1. Triggered when group alignment begins.
        .mockImplementationOnce((walletId, status) => {
          expect(walletId).toBe(wallet.id);
          expect(status).toBe('in-progress:discovery');
        })
        // 2. Triggered when group alignment ends.
        .mockImplementationOnce((walletId, status) => {
          expect(walletId).toBe(wallet.id);
          expect(status).toBe('ready');
        });

      messenger.subscribe(
        'MultichainAccountService:walletStatusChange',
        mockWalletStatusChange,
      );

      await wallet.discoverAccounts();

      expect(providers[0].discoverAccounts).toHaveBeenCalledTimes(2);
      expect(providers[1].discoverAccounts).toHaveBeenCalledTimes(2);
    });

    it('fast-forwards lagging providers to the highest group index', async () => {
      const { wallet, providers } = setup({
        accounts: [[], []],
      });

      providers[0].getName.mockImplementation(() => 'EVM');
      providers[1].getName.mockImplementation(() => 'Solana');

      // Fast provider: succeeds at indices 0,1 then stops at 2
      providers[0].discoverAccounts
        .mockImplementationOnce(() => Promise.resolve([{}]))
        .mockImplementationOnce(() => Promise.resolve([{}]))
        .mockImplementationOnce(() => Promise.resolve([]));

      // Slow provider: first call (index 0) resolves on a later tick, then it should be
      // rescheduled directly at index 2 (the max group index) and stop there
      providers[1].discoverAccounts
        .mockImplementationOnce(
          () => new Promise((resolve) => setTimeout(() => resolve([{}]), 100)),
        )
        .mockImplementationOnce(() => Promise.resolve([]));

      vi.useFakeTimers();
      const discovery = wallet.discoverAccounts();
      // Allow fast provider microtasks to run and advance maxGroupIndex first
      await Promise.resolve(); // Mutex lock.
      await Promise.resolve();
      await Promise.resolve();
      vi.advanceTimersByTime(100);
      await discovery;

      // Assert call order per provider shows skipping ahead
      const fastIndices = Array.from(
        providers[0].discoverAccounts.mock.calls,
      ).map((c) => Number(c[0].groupIndex));
      expect(fastIndices).toStrictEqual([0, 1, 2]);

      const slowIndices = Array.from(
        providers[1].discoverAccounts.mock.calls,
      ).map((c) => Number(c[0].groupIndex));
      expect(slowIndices).toStrictEqual([0, 2]);
    });

    it('stops scheduling a provider when it returns no accounts', async () => {
      const { wallet, providers } = setup({
        accounts: [[MOCK_HD_ACCOUNT_1], []],
      });

      providers[0].getName.mockImplementation(() => 'EVM');
      providers[1].getName.mockImplementation(() => 'Solana');

      // First provider finds one at 0 then stops at 1
      providers[0].discoverAccounts
        .mockImplementationOnce(() => Promise.resolve([{}]))
        .mockImplementationOnce(() => Promise.resolve([]));

      // Second provider stops immediately at 0
      providers[1].discoverAccounts.mockImplementationOnce(() =>
        Promise.resolve([]),
      );

      await wallet.discoverAccounts();

      expect(providers[0].discoverAccounts).toHaveBeenCalledTimes(2);
      expect(providers[1].discoverAccounts).toHaveBeenCalledTimes(1);
    });

    it('marks a provider stopped on error and does not reschedule it', async () => {
      const { wallet, providers } = setup({
        accounts: [[], []],
      });

      providers[0].getName.mockImplementation(() => 'EVM');
      providers[1].getName.mockImplementation(() => 'Solana');

      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => undefined);

      // First provider throws on its first step
      providers[0].discoverAccounts.mockImplementationOnce(() =>
        Promise.reject(new Error('Failed to discover accounts')),
      );
      // Second provider stops immediately
      providers[1].discoverAccounts.mockImplementationOnce(() =>
        Promise.resolve([]),
      );

      await wallet.discoverAccounts();

      // Thrown provider should have been called once and not rescheduled
      expect(providers[0].discoverAccounts).toHaveBeenCalledTimes(1);
      expect(consoleSpy).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(Error),
      );
      expect((consoleSpy.mock.calls[0][1] as Error).message).toBe(
        'Failed to discover accounts',
      );

      // Other provider proceeds normally
      expect(providers[1].discoverAccounts).toHaveBeenCalledTimes(1);
    });

    it('captures an error when a provider fails to discover its accounts', async () => {
      const { wallet, providers, messenger } = setup({
        accounts: [[], []],
      });
      const providerError = new Error('Unable to discover accounts');
      providers[0].discoverAccounts.mockRejectedValueOnce(providerError);
      const captureExceptionSpy = vi.spyOn(messenger, 'captureException');
      // Ensure the other provider stops immediately to finish the Promise.all
      providers[1].discoverAccounts.mockResolvedValueOnce([]);
      await wallet.discoverAccounts();
      expect(captureExceptionSpy).toHaveBeenCalledWith(
        createSentryError(
          'Unable to discover accounts with provider "Mocked Provider 0"',
          providerError,
          { groupIndex: 0, provider: 'Mocked Provider 0' },
        ),
      );
      expect(captureExceptionSpy.mock.lastCall[0]).toHaveProperty(
        'cause',
        providerError,
      );
    });

    it('does not capture exception when a provider times out during account discovery', async () => {
      const { wallet, providers, messenger } = setup({
        accounts: [[], []],
      });
      providers[0].discoverAccounts.mockRejectedValueOnce(
        new TimeoutError('Timed out after: 500ms'),
      );
      const captureExceptionSpy = vi.spyOn(messenger, 'captureException');
      const consoleWarnSpy = vi
        .spyOn(console, 'warn')
        .mockImplementation(() => undefined);
      const consoleErrorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => undefined);
      providers[1].discoverAccounts.mockResolvedValueOnce([]);
      await wallet.discoverAccounts();
      expect(captureExceptionSpy).not.toHaveBeenCalled();
      expect(consoleWarnSpy).toHaveBeenCalled();
      expect(consoleErrorSpy).not.toHaveBeenCalled();
      consoleWarnSpy.mockRestore();
      consoleErrorSpy.mockRestore();
    });
  });
});
