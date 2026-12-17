import { AccountWalletType, select } from '@metamask/account-api';
import type {
  AccountGroupId,
  AccountGroupType,
  AccountWalletId,
  AccountSelector,
  Bip44Account,
  MultichainAccountGroupId,
  MultichainAccountWalletId,
} from '@metamask/account-api';
import type { MultichainAccountWalletStatus } from '@metamask/account-api';
import type { AccountId } from '@metamask/accounts-controller';
import type { StateMetadata } from '@metamask/base-controller';
import { BaseController } from '@metamask/base-controller';
import type { TraceCallback } from '@metamask/controller-utils';
import type { EntropySourceId, KeyringAccount } from '@metamask/keyring-api';
import { isEvmAccountType } from '@metamask/keyring-api';
import type { InternalAccount } from '@metamask/keyring-internal-api';
import type {
  MultichainAccountGroupStatus,
  MultichainAccountWallet,
} from '@metamask/multichain-account-service';
import { assert } from '@metamask/type-utils';
import { isCaipChainId, isHexChecksumAddress } from '@metamask/utils';
import type { CaipChainId } from '@metamask/utils';

import type { BackupAndSyncEmitAnalyticsEventParams } from './backup-and-sync/analytics/index.js';
import {
  formatAnalyticsEvent,
  traceFallback,
} from './backup-and-sync/analytics/index.js';
import { BackupAndSyncService } from './backup-and-sync/service/index.js';
import type { BackupAndSyncContext } from './backup-and-sync/types.js';
import { createSyncMutationTracker } from './backup-and-sync/utils/index.js';
import type { RemoveAccountWalletFailure } from './errors.js';
import { reportRemoveAccountWalletError } from './errors.js';
import type { AccountGroupObject, AccountTypeOrderKey } from './group.js';
import {
  ACCOUNT_TYPE_TO_SORT_ORDER,
  isAccountGroupNameUnique,
  isAccountGroupNameUniqueFromWallet,
  isMultichainAccountGroup,
  MAX_SORT_ORDER,
} from './group.js';
import { projectLogger as log } from './logger.js';
import type { Rule } from './rule.js';
import { EntropyRule } from './rules/entropy.js';
import { KeyringRule } from './rules/keyring.js';
import { SnapRule } from './rules/snap.js';
import { exportState } from './state/export.js';
import { importState } from './state/import.js';
import type { ExportStateOptions } from './state/payload.js';
import type { AccountTreeSnapshot } from './state/snapshot.js';
import type {
  AccountTreeControllerConfig,
  AccountTreeControllerInternalBackupAndSyncConfig,
  AccountTreeControllerMessenger,
  AccountTreeControllerState,
} from './types.js';
import type { AccountWalletObject, AccountWalletObjectOf } from './wallet.js';
import { isMultichainAccountWallet } from './wallet.js';

export const controllerName = 'AccountTreeController';

const MESSENGER_EXPOSED_METHODS = [
  'isInitialized',
  'getSelectedAccountGroup',
  'setSelectedAccountGroup',
  'setSelectedAccountGroupByAccountId',
  'getAccountsFromSelectedAccountGroup',
  'getAccountFromSelectedAccountGroup',
  'getAccountContext',
  'getAccountContextByAddress',
  'setAccountWalletName',
  'setAccountGroupName',
  'setAccountGroupPinned',
  'setAccountGroupHidden',
  'getAccountWalletObject',
  'getAccountWalletObjects',
  'removeAccountWallet',
  'getAccountGroupObject',
  'clearState',
  'syncWithUserStorage',
  'syncWithUserStorageAtLeastOnce',
  'init',
  'reinit',
  'exportState',
  'importState',
] as const;

const accountTreeControllerMetadata: StateMetadata<AccountTreeControllerState> =
  {
    accountTree: {
      includeInStateLogs: true,
      persist: true,
      includeInDebugSnapshot: false,
      usedInUi: true,
    },
    selectedAccountGroup: {
      includeInStateLogs: true,
      persist: true,
      includeInDebugSnapshot: false,
      usedInUi: true,
    },
    isAccountTreeSyncingInProgress: {
      includeInStateLogs: false,
      persist: false,
      includeInDebugSnapshot: false,
      usedInUi: true,
    },
    hasAccountTreeSyncingSyncedAtLeastOnce: {
      includeInStateLogs: true,
      persist: true,
      includeInDebugSnapshot: false,
      usedInUi: true,
    },
    accountGroupsMetadata: {
      includeInStateLogs: true,
      persist: true,
      includeInDebugSnapshot: false,
      usedInUi: true,
    },
    accountWalletsMetadata: {
      includeInStateLogs: true,
      persist: true,
      includeInDebugSnapshot: false,
      usedInUi: true,
    },
  };

/**
 * Gets default state of the `AccountTreeController`.
 *
 * @returns The default state of the `AccountTreeController`.
 */
export function getDefaultAccountTreeControllerState(): AccountTreeControllerState {
  return {
    accountTree: {
      wallets: {},
    },
    selectedAccountGroup: '',
    isAccountTreeSyncingInProgress: false,
    hasAccountTreeSyncingSyncedAtLeastOnce: false,
    accountGroupsMetadata: {},
    accountWalletsMetadata: {},
  };
}

/**
 * Context for an account.
 */
export type AccountContext = {
  /**
   * Wallet ID associated to that account.
   */
  walletId: AccountWalletObject['id'];

  /**
   * Account group ID associated to that account.
   */
  groupId: AccountGroupObject['id'];

  /**
   * Sort order of the account.
   */
  sortOrder: (typeof ACCOUNT_TYPE_TO_SORT_ORDER)[AccountTypeOrderKey];
};

export class AccountTreeController extends BaseController<
  typeof controllerName,
  AccountTreeControllerState,
  AccountTreeControllerMessenger
> {
  readonly #accountIdToContext: Map<AccountId, AccountContext>;

  readonly #addressToAccountId: Map<string, AccountId>;

  readonly #accountIdToAddress: Map<AccountId, string>;

  readonly #groupIdToWalletId: Map<AccountGroupId, AccountWalletId>;

  /**
   * Service responsible for all backup and sync operations.
   */
  readonly #backupAndSyncService: BackupAndSyncService;

  readonly #rules: [EntropyRule, SnapRule, KeyringRule];

  readonly #trace: TraceCallback;

  readonly #backupAndSyncConfig: AccountTreeControllerInternalBackupAndSyncConfig;

  /**
   * Callbacks to migrate hidden and pinned account information from the account order controller
   */
  readonly #accountOrderCallbacks:
    | AccountTreeControllerConfig['accountOrderCallbacks']
    | undefined;

  #initialized: boolean;

  /**
   * Constructor for AccountTreeController.
   *
   * @param options - The controller options.
   * @param options.messenger - The messenger object.
   * @param options.state - Initial state to set on this controller
   * @param options.config - Optional configuration for the controller.
   */

  constructor({
    messenger,
    state,
    config,
  }: {
    messenger: AccountTreeControllerMessenger;
    state?: Partial<AccountTreeControllerState>;
    config?: AccountTreeControllerConfig;
  }) {
    super({
      messenger,
      name: controllerName,
      metadata: accountTreeControllerMetadata,
      state: {
        ...getDefaultAccountTreeControllerState(),
        ...state,
      },
    });

    // This will be set to true upon the first `init` call.
    this.#initialized = false;

    // Reverse map to allow fast node access from an account ID.
    this.#accountIdToContext = new Map();

    // Index accounts by address and keep the reverse mapping for removal by ID.
    this.#addressToAccountId = new Map();
    this.#accountIdToAddress = new Map();

    // Reverse map to allow fast wallet node access from a group ID.
    this.#groupIdToWalletId = new Map();

    // Rules to apply to construct the wallets tree.
    this.#rules = [
      // 1. We group by entropy-source
      new EntropyRule(this.messenger),
      // 2. We group by Snap ID
      new SnapRule(this.messenger),
      // 3. We group by wallet type (this rule cannot fail and will group all non-matching accounts)
      new KeyringRule(this.messenger),
    ];

    // Initialize trace function
    this.#trace = config?.trace ?? traceFallback;

    // Initialize backup and sync config
    this.#backupAndSyncConfig = {
      emitAnalyticsEventFn: (
        event: BackupAndSyncEmitAnalyticsEventParams,
      ): void => {
        return config?.backupAndSync?.onBackupAndSyncEvent?.(
          formatAnalyticsEvent(event),
        );
      },
    };

    // Used when migrating initial hidden/pinned state for groups (if available).
    this.#accountOrderCallbacks = config?.accountOrderCallbacks;

    // Initialize the backup and sync service
    this.#backupAndSyncService = new BackupAndSyncService(
      this.#createBackupAndSyncContext(),
    );

    // We build the initial tree (from the state), but this might get updated
    // after `init` got called. Having it available now, allow our consumers to
    // re-use the state that was already available before we restart/lock the
    // wallet.
    this.#initTreeContext(this.state.accountTree);

    this.messenger.subscribe('AccountsController:accountsAdded', (accounts) => {
      this.#handleAccountsAdded(accounts);
    });

    this.messenger.subscribe(
      'AccountsController:accountsRemoved',
      (accountIds) => {
        this.#handleAccountsRemoved(accountIds);
      },
    );

    this.messenger.subscribe(
      'AccountsController:selectedAccountChange',
      (account) => {
        this.#handleSelectedAccountChange(account);
      },
    );

    this.messenger.subscribe(
      'UserStorageController:stateChange',
      (userStorageControllerState) => {
        this.#backupAndSyncService.handleUserStorageStateChange(
          userStorageControllerState,
        );
      },
    );

    this.messenger.subscribe(
      'MultichainAccountService:walletStatusChange',
      (walletId, status) => {
        this.#handleMultichainAccountWalletStatusChange(walletId, status);
      },
    );

    this.messenger.subscribe(
      'MultichainAccountService:groupStatusChange',
      (groupId, status) => {
        this.#handleMultichainAccountGroupStatusChange(groupId, status);
      },
    );

    this.messenger.registerMethodActionHandlers(
      this,
      MESSENGER_EXPOSED_METHODS,
    );
  }

  /**
   * Initialize the account tree from the given state.
   *
   * @param tree The account tree state to initialize from.
   */
  #initTreeContext(tree: AccountTreeControllerState['accountTree']): void {
    // Fetch persisted accounts from the `AccountsController`.
    const accounts = new Map(
      this.#listAccounts().map((account) => [account.id, account]),
    );

    for (const [walletId, wallet] of Object.entries(tree.wallets) as [
      AccountWalletId,
      AccountWalletObject,
    ][]) {
      for (const [groupId, group] of Object.entries(wallet.groups) as [
        AccountGroupId,
        AccountGroupObject,
      ][]) {
        this.#groupIdToWalletId.set(groupId, walletId);

        // We still need to go through accounts for the sort order.
        for (const accountId of group.accounts) {
          const account = accounts.get(accountId);

          // NOTE: The account should always be available, but if it is not, we
          // still let it inside the tree with a max sort order to avoid blocking
          // the entire tree construction.
          let sortOrder = MAX_SORT_ORDER;
          if (account) {
            sortOrder = ACCOUNT_TYPE_TO_SORT_ORDER[account.type];
            this.#indexAccountAddress(account);
          }

          this.#accountIdToContext.set(accountId, {
            walletId,
            groupId,
            sortOrder,
          });
        }
      }
    }
  }

  /**
   * Initialize the controller's state.
   *
   * It constructs the initial state of the account tree (tree nodes, nodes
   * names, metadata, etc..) and will automatically update the controller's
   * state with it.
   */
  init(): void {
    if (this.#initialized) {
      // We prevent re-initilializing the state multiple times. Though, we can use
      // `reinit` to re-init everything from scratch.
      return;
    }

    log('Initializing...');

    const wallets: AccountTreeControllerState['accountTree']['wallets'] = {};

    // Clear mappings for fresh rebuild.
    this.#clearTreeContext();

    // Keep the current selected group to check if it's still part of the tree
    // after rebuilding it.
    const previousSelectedAccountGroup = this.state.selectedAccountGroup;

    // There's no guarantee that accounts would be sorted by their import time
    // with `listMultichainAccounts`. We have to sort them here before constructing
    // the tree.
    //
    // Because of the alignment mecanism, some accounts from the same group might not
    // have been imported at the same time, but at least of them should have been
    // imported at the right time, thus, inserting the group at the proper place too.
    //
    // Lastly, if one day we allow to have "gaps" in between groups, then this `sort`
    // won't be enough and we would have to use group properties instead (like group
    // index or maybe introduce a `importTime` at group level).
    const accounts = this.#listAccounts().sort(
      (a, b) => a.metadata.importTime - b.metadata.importTime,
    );

    // For now, we always re-compute all wallets, we do not re-use the existing state.
    for (const account of accounts) {
      this.#insert(wallets, account);
    }

    // Once we have the account tree, we can apply persisted metadata (names + UI states).
    let previousSelectedAccountGroupStillExists = false;
    this.update((state) => {
      state.accountTree.wallets = wallets;

      // Apply group metadata within the state update
      for (const wallet of Object.values(state.accountTree.wallets)) {
        this.#applyAccountWalletMetadata(state, wallet.id);

        // Used for default group default names (so we use human-indexing here).
        let nextNaturalNameIndex = 1;
        for (const group of Object.values(wallet.groups)) {
          this.#applyAccountGroupMetadata(state, wallet.id, group.id, {
            // We allow computed name when initializing the tree.
            // This will automatically handle account name migration for the very first init of the
            // tree. Once groups are created, their name will be persisted, thus, taking precedence
            // over the computed names (even if we re-init).
            allowComputedName: true,
            // FIXME: We should not need this kind of logic if we were not inserting accounts
            // 1 by 1. Instead, we should be inserting wallets and groups directly. This would
            // allow us to naturally insert a group in the tree AND update its metadata right
            // away...
            // But here, we have to wait for the entire group to be ready before updating
            // its metadata (mainly because we're dealing with single accounts rather than entire
            // groups).
            // That is why we need this kind of extra parameter.
            nextNaturalNameIndex,
          });

          if (group.id === previousSelectedAccountGroup) {
            previousSelectedAccountGroupStillExists = true;
          }
          nextNaturalNameIndex += 1;
        }
      }

      if (
        !previousSelectedAccountGroupStillExists ||
        previousSelectedAccountGroup === ''
      ) {
        // No group is selected yet OR group no longer exists, re-sync with the
        // AccountsController.
        state.selectedAccountGroup = this.#getDefaultSelectedAccountGroup(
          state.accountTree.wallets, // Re-use updated wallets with metadata here.
        );
      }
    });

    // We always fire the current selected group after init, even if it did not change, to ensure that
    // all subscribers are aware of it and can react accordingly (e.g. by fetching accounts from
    // the selected group on startup).
    log(`Selected (initial) group is: [${this.state.selectedAccountGroup}]`);
    this.messenger.publish(
      `${controllerName}:selectedAccountGroupChange`,
      this.state.selectedAccountGroup,
      previousSelectedAccountGroup,
    );

    this.#initialized = true;
    log('Initialized!');
    this.messenger.publish(`${controllerName}:initialized`, this.state);
  }

  /**
   * Re-initialize the controller's state.
   *
   * This is done in one single (atomic) `update` block to avoid having a temporary
   * cleared state. Use this when you need to force a full re-init even if already initialized.
   */
  reinit(): void {
    log('Re-initializing...');
    this.#initialized = false;
    this.init();
  }

  /**
   * Whether `init()` has completed and the account tree is ready to consume.
   * Returns false after `clearState()` until the next successful `init()`.
   *
   * @returns True when the controller has been initialized.
   */
  isInitialized(): boolean {
    return this.#initialized;
  }

  /**
   * Rule for entropy-base wallets.
   *
   * @returns The rule for entropy-based wallets.
   */
  #getEntropyRule(): EntropyRule {
    return this.#rules[0];
  }

  /**
   * Gets the entropy source ID of the primary HD keyring.
   *
   * @returns The primary entropy source ID, or `undefined` if no HD keyring exists.
   */
  #getPrimaryEntropySource(): EntropySourceId | undefined {
    return this.#getEntropyRule().getPrimaryEntropySource();
  }

  /**
   * Rule for Snap-base wallets.
   *
   * @returns The rule for snap-based wallets.
   */
  #getSnapRule(): SnapRule {
    return this.#rules[1];
  }

  /**
   * Rule for keyring-base wallets.
   *
   * This rule acts as a fallback and never fails since all accounts
   * comes from a keyring anyway.
   *
   * @returns The fallback rule for every accounts that did not match
   * any other rules.
   */
  #getKeyringRule(): KeyringRule {
    return this.#rules[2];
  }

  /**
   * Applies wallet metadata updates (name) by checking the persistent state
   * first, and then fallbacks to default values (based on the wallet's
   * type).
   *
   * @param state Controller state to update for persistence.
   * @param walletId The wallet ID to update.
   */
  #applyAccountWalletMetadata(
    state: AccountTreeControllerState,
    walletId: AccountWalletId,
  ): void {
    const wallet = state.accountTree.wallets[walletId];
    const persistedMetadata = state.accountWalletsMetadata[walletId];

    // Apply persisted name if available (including empty strings)
    if (persistedMetadata?.name !== undefined) {
      wallet.metadata.name = persistedMetadata.name.value;
    } else if (!wallet.metadata.name) {
      // Generate default name if none exists
      if (wallet.type === AccountWalletType.Entropy) {
        wallet.metadata.name =
          this.#getEntropyRule().getDefaultAccountWalletName(wallet);
      } else if (wallet.type === AccountWalletType.Snap) {
        wallet.metadata.name =
          this.#getSnapRule().getDefaultAccountWalletName(wallet);
      } else {
        wallet.metadata.name =
          this.#getKeyringRule().getDefaultAccountWalletName(wallet);
      }
      log(`[${wallet.id}] Set default name to: "${wallet.metadata.name}"`);
    }
  }

  /**
   * Gets the appropriate rule instance for a given wallet type.
   *
   * @param wallet - The wallet object to get the rule for.
   * @returns The rule instance that handles the wallet's type.
   */
  #getRuleForWallet<WalletType extends AccountWalletType>(
    wallet: AccountWalletObjectOf<WalletType>,
  ): Rule<WalletType, AccountGroupType> {
    switch (wallet.type) {
      case AccountWalletType.Entropy:
        return this.#getEntropyRule() as unknown as Rule<
          WalletType,
          AccountGroupType
        >;
      case AccountWalletType.Snap:
        return this.#getSnapRule() as unknown as Rule<
          WalletType,
          AccountGroupType
        >;
      default:
        return this.#getKeyringRule() as unknown as Rule<
          WalletType,
          AccountGroupType
        >;
    }
  }

  /**
   * Gets the computed name of a group (using its associated accounts).
   *
   * @param wallet The wallet containing the group.
   * @param group The account group to update.
   * @returns The computed name for the group or '' if there's no compute named for this group.
   */
  #getComputedAccountGroupName(
    wallet: AccountWalletObject,
    group: AccountGroupObject,
  ): string {
    let proposedName = ''; // Empty means there's no computed name for this group.

    for (const id of group.accounts) {
      const account = this.messenger.call('AccountsController:getAccount', id);
      if (!account?.metadata.name.length) {
        continue;
      }

      // We only pick a new proposed name if we don't have one yet.
      if (!proposedName) {
        proposedName = account.metadata.name;
      }

      // But EVM accounts take precedence over any other computed names.
      if (isEvmAccountType(account.type)) {
        // So we just overwrite the proposed name and stop looping right away.
        proposedName = account.metadata.name;
        break;
      }
    }

    // If this name already exists for whatever reason, we rename it to resolve this conflict.
    if (
      proposedName.length &&
      !isAccountGroupNameUniqueFromWallet(wallet, group.id, proposedName)
    ) {
      proposedName = this.#resolveNameConflict(wallet, group.id, proposedName);
    }

    return proposedName;
  }

  /**
   * Gets the default name of a group.
   *
   * @param state Controller state to update for persistence.
   * @param wallet The wallet containing the group.
   * @param group The account group to update.
   * @param nextNaturalNameIndex The next natural name index for this group.
   * @returns The default name for the group.
   */
  #getDefaultAccountGroupName(
    state: AccountTreeControllerState,
    wallet: AccountWalletObject,
    group: AccountGroupObject,
    nextNaturalNameIndex?: number,
  ): string {
    // Get the appropriate rule for this wallet type
    const rule = this.#getRuleForWallet(wallet);

    // Get the prefix for groups of this wallet
    const namePrefix = rule.getDefaultAccountGroupPrefix(wallet);

    // Parse the highest account index being used (similar to accounts-controller)
    let highestNameIndex = 0;
    for (const { id: otherGroupId } of Object.values(
      wallet.groups,
    ) as AccountGroupObject[]) {
      // Skip the current group being processed
      if (otherGroupId === group.id) {
        continue;
      }

      // We always get the name from the persisted map, since `init` will clear the
      // `state.accountTree.wallets`, thus, given empty `group.metadata.name`.
      // NOTE: If the other group has not been named yet, we just use an empty name.
      const otherGroupName =
        state.accountGroupsMetadata[otherGroupId]?.name?.value ?? '';

      // Parse the existing group name to extract the numeric index
      const nameMatch = otherGroupName.match(/account\s+(\d+)$/iu);
      if (nameMatch) {
        const nameIndex = parseInt(nameMatch[1], 10);
        if (nameIndex > highestNameIndex) {
          highestNameIndex = nameIndex;
        }
      }
    }

    // We just use the highest known index no matter the wallet type.
    //
    // For entropy-based wallets (bip44), if a multichain account group with group index 1
    // is inserted before another one with group index 0, then the naming will be:
    // - "Account 1" (group index 1)
    // - "Account 2" (group index 0)
    // This naming makes more sense for the end-user.
    //
    // For other type of wallets, since those wallets can create arbitrary gaps, we still
    // rely on the highest know index to avoid back-filling account with "old names".
    let proposedNameIndex = Math.max(
      // Use + 1 to use the next available index.
      highestNameIndex + 1,
      // In case all accounts have been renamed differently than the usual "Account <index>"
      // pattern, we want to use the next "natural" index, which is just the number of groups
      // in that wallet (e.g. ["Account A", "Another Account"], next natural index would be
      // "Account 3" in this case).
      nextNaturalNameIndex ?? Object.keys(wallet.groups).length,
    );

    // Find a unique name by checking for conflicts and incrementing if needed
    let proposedNameExists: boolean;
    let proposedName = '';
    do {
      proposedName = `${namePrefix} ${proposedNameIndex}`;

      // Check if this name already exists in the wallet (excluding current group)
      proposedNameExists = !isAccountGroupNameUniqueFromWallet(
        wallet,
        group.id,
        proposedName,
      );

      /* istanbul ignore next */
      if (proposedNameExists) {
        proposedNameIndex += 1; // Try next number
      }
    } while (proposedNameExists);

    return proposedName;
  }

  /**
   * Applies group metadata updates (name, pinned, hidden flags) by checking
   * the persistent state first, and then fallbacks to default values (based
   * on the wallet's
   * type).
   *
   * @param state Controller state to update for persistence.
   * @param walletId The wallet ID containing the group.
   * @param groupId The account group ID to update.
   * @param namingOptions Options around account group naming.
   * @param namingOptions.allowComputedName Allow to use original account names to compute the default name.
   * @param namingOptions.nextNaturalNameIndex The next natural name index for this group (only used for default names).
   */
  #applyAccountGroupMetadata(
    state: AccountTreeControllerState,
    walletId: AccountWalletId,
    groupId: AccountGroupId,
    {
      allowComputedName,
      nextNaturalNameIndex,
    }: {
      allowComputedName?: boolean;
      nextNaturalNameIndex?: number;
    } = {},
  ): void {
    const wallet = state.accountTree.wallets[walletId];
    const group = wallet.groups[groupId];
    const persistedGroupMetadata = state.accountGroupsMetadata[groupId];

    // Ensure metadata object exists once at the beginning
    state.accountGroupsMetadata[groupId] ??= {};

    // Apply persisted name if available (including empty strings)
    if (persistedGroupMetadata?.name !== undefined) {
      state.accountTree.wallets[walletId].groups[groupId].metadata.name =
        persistedGroupMetadata.name.value;
    } else if (!group.metadata.name) {
      let proposedName = '';

      // Computed names are usually only used for existing/old accounts. So this option
      // should be used only when we first initialize the tree.
      if (allowComputedName) {
        proposedName = this.#getComputedAccountGroupName(wallet, group);
      }

      // If we still don't have a valid name candidate, we fallback to a default name.
      if (!proposedName.length) {
        proposedName = this.#getDefaultAccountGroupName(
          state,
          wallet,
          group,
          nextNaturalNameIndex,
        );
      }

      state.accountTree.wallets[walletId].groups[groupId].metadata.name =
        proposedName;
      log(`[${group.id}] Set default name to: "${group.metadata.name}"`);

      // Persist the generated name to ensure consistency
      state.accountGroupsMetadata[groupId].name = {
        value: proposedName,
        // The `lastUpdatedAt` field is used for backup and sync, when comparing local names
        // with backed up names. In this case, the generated name should never take precedence
        // over a user-defined name, so we set `lastUpdatedAt` to 0.
        lastUpdatedAt: 0,
      };
    }

    // Apply persisted UI states
    if (persistedGroupMetadata?.pinned?.value === undefined) {
      let isPinned = false;

      if (this.#accountOrderCallbacks?.isPinnedAccount) {
        isPinned = group.accounts.some((account) =>
          this.#accountOrderCallbacks?.isPinnedAccount?.(account),
        );
      }
      state.accountGroupsMetadata[groupId].pinned = {
        value: isPinned,
        lastUpdatedAt: 0,
      };
      // If any accounts was previously pinned, then we consider the group to be pinned as well.
      group.metadata.pinned = isPinned;
    } else {
      group.metadata.pinned = persistedGroupMetadata.pinned.value;
    }

    if (persistedGroupMetadata?.hidden?.value === undefined) {
      let isHidden = false;

      if (this.#accountOrderCallbacks?.isHiddenAccount) {
        isHidden = group.accounts.some((account) =>
          this.#accountOrderCallbacks?.isHiddenAccount?.(account),
        );
      }
      state.accountGroupsMetadata[groupId].hidden = {
        value: isHidden,
        lastUpdatedAt: 0,
      };
      // If any accounts was previously hidden, then we consider the group to be hidden as well.
      group.metadata.hidden = isHidden;
    } else {
      group.metadata.hidden = persistedGroupMetadata.hidden.value;
    }

    // Apply persisted lastSelected (plain number, not synced).
    if (
      persistedGroupMetadata?.lastSelected !== undefined &&
      persistedGroupMetadata.lastSelected >= 0
    ) {
      group.metadata.lastSelected = persistedGroupMetadata.lastSelected;
    } else {
      // Automatiacally inject default value.
      state.accountGroupsMetadata[groupId].lastSelected = 0;

      group.metadata.lastSelected = 0;
    }
  }

  /**
   * Removes a non-multichain account wallet and all of its underlying accounts.
   *
   * @param wallet - The non-multichain account wallet to remove.
   * @returns An object indicating success or failure, with failure details if applicable.
   */
  async #removeNonMultichainAccountWallet(
    wallet: AccountWalletObject,
  ): Promise<
    { ok: true } | { ok: false; failures: RemoveAccountWalletFailure[] }
  > {
    const failures: RemoveAccountWalletFailure[] = [];

    // Snapshot IDs before the first removal. Each removeAccount call can
    // synchronously publish accountsRemoved and mutate wallet.groups.
    const accountIds = Object.values(wallet.groups).flatMap((group) => [
      ...group.accounts,
    ]);
    const accounts = this.messenger.call(
      'AccountsController:getAccounts',
      accountIds,
    );

    for (let i = 0; i < accountIds.length; i++) {
      const id = accountIds[i];
      const account = accounts[i];

      if (!account) {
        failures.push({ id, error: new Error('Account not found') });
        continue;
      }

      try {
        // For Snaps, SnapKeyring removes its local account before notifying the Snap
        // and catches Snap-side failures, so this also provides forced cleanup
        // for Snap accounts.
        //
        // For hardware wallets, removal is local and does not require the device
        // to be connected.
        await this.messenger.call(
          'KeyringController:removeAccount',
          account.address,
        );
      } catch (error) {
        failures.push({ id, error });
      }
    }

    return failures.length === 0 ? { ok: true } : { ok: false, failures };
  }

  /**
   * Removes an account wallet and all of its underlying accounts.
   *
   * The account tree is a derived view of AccountsController state, so this
   * method intentionally does not mutate tree nodes directly. Account removal
   * causes AccountsController to publish `accountsRemoved`, which lets
   * `#handleAccountsRemoved` consistently prune tree nodes, reverse mappings,
   * metadata, and selection state.
   *
   * @param walletId - Account wallet ID.
   * @throws If the account tree has not been initialized.
   * @throws If the wallet does not exist.
   * @throws If the wallet belongs to the primary HD keyring.
   */
  async removeAccountWallet(walletId: AccountWalletId): Promise<void> {
    if (!this.#initialized) {
      throw new Error('Account tree is not initialized');
    }

    // Track of failures during the removal process.
    const failures: RemoveAccountWalletFailure[] = [];

    this.#assertAccountWalletExists(walletId);
    const wallet = this.state.accountTree.wallets[walletId];

    if (wallet.type === AccountWalletType.Entropy) {
      // Handle removal of entropy-based account wallets.
      if (wallet.metadata.entropy.id === this.#getPrimaryEntropySource()) {
        throw new Error('Cannot remove the primary account wallet');
      }

      await this.messenger.call(
        'MultichainAccountService:removeMultichainAccountWallet',
        wallet.metadata.entropy.id,
      );
    } else {
      const result = await this.#removeNonMultichainAccountWallet(wallet);

      if (!result.ok) {
        failures.push(...result.failures);
      }
    }

    // Successful account removal normally prunes the wallet through
    // #handleAccountsRemoved. If there's a leftover, it indicates that removal
    // was not fully successful. This is a best-effort and may already have
    // produced irreversible side effects.
    const remainingWallet = this.getAccountWalletObject(walletId);
    if (remainingWallet) {
      let error = new Error('Account wallet removal is incomplete');

      // The wallet still exists in the tree after the removal attempt. That's
      // unexpected and indicates a failure in the removal process.
      const remainingAccountIds = Object.values(remainingWallet.groups).flatMap(
        (group) => group.accounts,
      );
      if (remainingAccountIds.length > 0) {
        failures.push(
          // Accounts still in the tree after all removals completed are also
          // failures - either removal threw (already in result.failures) or the
          // accountsRemoved event never arrived to prune them.
          ...remainingAccountIds.map((id) => ({
            id,
            error: new Error('Account was not removed from the tree'),
          })),
        );
      }

      if (remainingAccountIds.length === 0) {
        // This should not occur through the normal event flow because
        // #handleAccountsRemoved prunes an empty wallet atomically.
        /* istanbul ignore next */
        error = new Error(
          'Account wallet remains in the tree without accounts',
        );
      }

      reportRemoveAccountWalletError(
        this.messenger,
        error.message,
        error,
        failures,
      );
    }
  }

  /**
   * Gets the account wallet object from its ID.
   *
   * @param walletId - Account wallet ID.
   * @returns The account wallet object if found, undefined otherwise.
   */
  getAccountWalletObject(
    walletId: AccountWalletId,
  ): AccountWalletObject | undefined {
    const wallet = this.state.accountTree.wallets[walletId];
    if (!wallet) {
      return undefined;
    }

    return wallet;
  }

  /**
   * Gets all account wallet objects.
   *
   * @returns All account wallet objects.
   */
  getAccountWalletObjects(): AccountWalletObject[] {
    return Object.values(this.state.accountTree.wallets);
  }

  /**
   * Gets all underlying accounts from the currently selected account
   * group.
   *
   * It also support account selector, which allows to filter specific
   * accounts given some criterias (account type, address, scopes, etc...).
   *
   * @param selector - Optional account selector.
   * @returns Underlying accounts for the currently selected account (filtered
   * by the selector if provided).
   */
  getAccountsFromSelectedAccountGroup(
    selector?: AccountSelector<InternalAccount>,
  ): InternalAccount[] {
    const groupId = this.getSelectedAccountGroup();
    if (!groupId) {
      return [];
    }

    const group = this.getAccountGroupObject(groupId);
    // We should never reach this part, so we cannot cover it either.
    /* istanbul ignore next */
    if (!group) {
      return [];
    }

    const accounts: InternalAccount[] = [];
    for (const id of group.accounts) {
      const account = this.messenger.call('AccountsController:getAccount', id);

      // For now, we're filtering undefined account, but I believe
      // throwing would be more appropriate here.
      if (account) {
        accounts.push(account);
      }
    }

    return selector ? select(accounts, selector) : accounts;
  }

  /**
   * Gets an account from the currently selected account group, optionally
   * filtered by a CAIP-2 chain ID.
   *
   * This is the group-based replacement for both
   * `AccountsController:getSelectedAccount` and
   * `AccountsController:getSelectedMultichainAccount`.
   *
   * When no chain ID is provided, an account of the selected group is returned
   * using an EVM-priority rule: the first EVM account found in the group, or the
   * first account in the group if no EVM account is found. When a chain ID is
   * provided, the first account in the selected group whose scopes match the
   * given chain is returned.
   *
   * @param chainId - Optional CAIP-2 chain ID used to filter accounts by scope.
   * @returns The matching internal account from the selected group, or
   * undefined if no group is selected or no account matches.
   * @throws If `chainId` is provided but is not a valid CAIP-2 chain ID.
   */
  getAccountFromSelectedAccountGroup(
    chainId?: CaipChainId,
  ): InternalAccount | undefined {
    const groupId = this.getSelectedAccountGroup();
    if (!groupId) {
      return undefined;
    }

    if (!chainId) {
      return this.#getAccountFromAccountGroupId(groupId);
    }

    if (!isCaipChainId(chainId)) {
      throw new Error(`Invalid CAIP-2 chain ID: ${String(chainId)}`);
    }

    const accounts = this.getAccountsFromSelectedAccountGroup({
      scopes: [chainId],
    });

    return accounts[0];
  }

  /**
   * Gets the account group object from its ID.
   *
   * @param groupId - Account group ID.
   * @returns The account group object if found, undefined otherwise.
   */
  getAccountGroupObject(
    groupId: AccountGroupId,
  ): AccountGroupObject | undefined {
    const walletId = this.#groupIdToWalletId.get(groupId);
    if (!walletId) {
      return undefined;
    }

    const wallet = this.getAccountWalletObject(walletId);
    return wallet?.groups[groupId];
  }

  /**
   * Gets the account's context which contains its wallet ID, group ID, and sort order.
   *
   * @param accountId - Account ID.
   * @returns The account context if found, undefined otherwise.
   */
  getAccountContext(accountId: AccountId): AccountContext | undefined {
    return this.#accountIdToContext.get(accountId);
  }

  /**
   * Gets an account's context by its address in the account tree.
   * EVM addresses are matched case-insensitively.
   *
   * @param address - Account address.
   * @returns The account context if found, undefined otherwise.
   */
  getAccountContextByAddress(address: string): AccountContext | undefined {
    const accountId = this.#addressToAccountId.get(
      this.#getAddressKey(address),
    );
    return accountId === undefined
      ? undefined
      : this.getAccountContext(accountId);
  }

  /**
   * Adds an account to the address index and records its address for removal by ID.
   *
   * @param account - Account to index.
   */
  #indexAccountAddress(account: InternalAccount): void {
    const address = this.#getAddressKey(account.address);
    this.#addressToAccountId.set(address, account.id);
    this.#accountIdToAddress.set(account.id, address);
  }

  /**
   * Normalizes EVM addresses without changing case-sensitive addresses.
   *
   * @param address - Account address.
   * @returns The address key used by the index.
   */
  #getAddressKey(address: string): string {
    // isHexChecksumAddress accepts any casing of the hex digits after 0x.
    return isHexChecksumAddress(address) ? address.toLowerCase() : address;
  }

  /**
   * Removes an account from the address index.
   *
   * @param id - ID of the removed account.
   */
  #unindexAccountAddress(id: AccountId): void {
    const address = this.#accountIdToAddress.get(id);
    if (address !== undefined) {
      this.#addressToAccountId.delete(address);
      this.#accountIdToAddress.delete(id);
    }
  }

  /** Clears all in-memory reverse-lookup indexes for the tree. */
  #clearTreeContext(): void {
    this.#accountIdToContext.clear();
    this.#groupIdToWalletId.clear();
    this.#addressToAccountId.clear();
    this.#accountIdToAddress.clear();
  }

  /**
   * Handles "AccountsController:accountsAdded" event to insert
   * new accounts into the tree in a single state update.
   *
   * @param accounts - New accounts.
   */
  #handleAccountsAdded(accounts: InternalAccount[]): void {
    // We wait for the first `init` to be called to actually build up the tree and
    // mutate it. We expect the caller to first update the `AccountsController` state
    // to force the migration of accounts, and then call `init`.
    if (!this.#initialized) {
      return;
    }

    // Filter out accounts already known by the tree to avoid double-insertion.
    const newAccounts = accounts.filter(
      (account) => !this.#accountIdToContext.has(account.id),
    );

    if (newAccounts.length === 0) {
      return;
    }

    const createdGroups = new Map<AccountGroupId, AccountWalletId>();
    const updatedGroups = new Map<AccountGroupId, AccountWalletId>();

    this.update((state) => {
      for (const account of newAccounts) {
        const { walletId, groupId, created } = this.#insert(
          state.accountTree.wallets,
          account,
        );

        if (created) {
          createdGroups.set(groupId, walletId);
        } else if (!createdGroups.has(groupId)) {
          // ^ We check that the group has not been created in this same batch before adding it to the `updatedGroups`
          // map, to avoid sending both created and updated events for the same group:
          // - Account 1 + Account 2 + Account 3
          // - Account 1 and 3 belong to the same group
          // - Account 1 will create the group
          // - Account 3 will update the group (but we only want to send a created event, not an updated one)
          updatedGroups.set(groupId, walletId);
        }

        const wallet = state.accountTree.wallets[walletId];
        if (wallet) {
          this.#applyAccountWalletMetadata(state, walletId);
          this.#applyAccountGroupMetadata(state, walletId, groupId);
        }
      }
    });

    this.messenger.publish(
      `${controllerName}:accountTreeChange`,
      this.state.accountTree,
    );

    for (const [groupId, walletId] of createdGroups) {
      this.#publishAccountGroupCreated(walletId, groupId);
    }
    for (const [groupId, walletId] of updatedGroups) {
      this.#publishAccountGroupUpdated(walletId, groupId);
    }
  }

  /**
   * Handles "AccountsController:accountsRemoved" event to remove
   * given accounts from the tree in a single state update.
   *
   * @param accountIds - Removed account IDs.
   */
  #handleAccountsRemoved(accountIds: AccountId[]): void {
    // We wait for the first `init` to be called to actually build up the tree and
    // mutate it. We expect the caller to first update the `AccountsController` state
    // to force the migration of accounts, and then call `init`.
    if (!this.#initialized) {
      return;
    }

    const knownAccounts: { id: AccountId; context: AccountContext }[] = [];
    for (const id of accountIds) {
      const context = this.#accountIdToContext.get(id);
      if (context) {
        knownAccounts.push({ id, context });
      }
    }

    if (knownAccounts.length === 0) {
      return;
    }

    const previousSelectedAccountGroup = this.state.selectedAccountGroup;
    const updatedGroups = new Map<AccountGroupId, AccountWalletId>();
    const removedGroups = new Set<AccountGroupId>();

    this.update((state) => {
      for (const { id: accountId, context } of knownAccounts) {
        const { walletId, groupId } = context;
        const accounts =
          state.accountTree.wallets[walletId]?.groups[groupId]?.accounts;

        if (accounts) {
          const index = accounts.indexOf(accountId);
          if (index !== -1) {
            accounts.splice(index, 1);

            if (
              state.selectedAccountGroup === groupId &&
              accounts.length === 0
            ) {
              state.selectedAccountGroup = this.#getDefaultAccountGroupId(
                state.accountTree.wallets,
              );
            }
          }
          if (accounts.length === 0) {
            this.#pruneEmptyGroupAndWallet(state, walletId, groupId);

            // If the group gets pruned, we should not consider it as updated.
            updatedGroups.delete(groupId);
            removedGroups.add(groupId);
          } else {
            updatedGroups.set(groupId, walletId);
          }
        }
      }
    });

    // Clear reverse-mappings after the state update
    for (const { id } of knownAccounts) {
      this.#accountIdToContext.delete(id);
      this.#unindexAccountAddress(id);
    }

    this.messenger.publish(
      `${controllerName}:accountTreeChange`,
      this.state.accountTree,
    );

    for (const [groupId, walletId] of updatedGroups) {
      this.#publishAccountGroupUpdated(walletId, groupId);
    }
    for (const groupId of removedGroups) {
      this.#publishAccountGroupRemoved(groupId);
    }

    const newSelectedAccountGroup = this.state.selectedAccountGroup;
    if (newSelectedAccountGroup !== previousSelectedAccountGroup) {
      this.messenger.publish(
        `${controllerName}:selectedAccountGroupChange`,
        newSelectedAccountGroup,
        previousSelectedAccountGroup,
      );
    }
  }

  /**
   * Helper method to prune a group if it holds no accounts and additionally
   * prune the wallet if it holds no groups. This action should take place
   * after a singular account removal.
   *
   * NOTE: This method should only be used for a group that we know to be empty.
   *
   * @param state - The AccountTreeController state to prune.
   * @param walletId - The wallet ID to prune, the wallet should be the parent of the associated group that holds the removed account.
   * @param groupId - The group ID to prune, the group should be the parent of the associated account that was removed.
   * @returns The updated state.
   */
  #pruneEmptyGroupAndWallet(
    state: AccountTreeControllerState,
    walletId: AccountWalletId,
    groupId: AccountGroupId,
  ): AccountTreeControllerState {
    const { wallets } = state.accountTree;

    delete wallets[walletId].groups[groupId];
    this.#groupIdToWalletId.delete(groupId);

    // Clean up metadata for the pruned group
    delete state.accountGroupsMetadata[groupId];

    if (Object.keys(wallets[walletId].groups).length === 0) {
      delete wallets[walletId];
      // Clean up metadata for the pruned wallet
      delete state.accountWalletsMetadata[walletId];
    }
    return state;
  }

  /**
   * Publishes the `:accountGroupCreated` event for a newly added group.
   * No-op if the group is not in state (defensive).
   *
   * @param walletId - The parent wallet ID.
   * @param groupId - The newly created group's ID.
   */
  #publishAccountGroupCreated(
    walletId: AccountWalletId,
    groupId: AccountGroupId,
  ): void {
    const group = this.state.accountTree.wallets[walletId]?.groups[groupId];
    if (group) {
      this.messenger.publish(`${controllerName}:accountGroupCreated`, group);
    }
  }

  /**
   * Publishes the `:accountGroupUpdated` event for an existing group.
   * No-op if the group is not in state (e.g. it was pruned).
   *
   * @param walletId - The parent wallet ID.
   * @param groupId - The updated group's ID.
   */
  #publishAccountGroupUpdated(
    walletId: AccountWalletId,
    groupId: AccountGroupId,
  ): void {
    const group = this.state.accountTree.wallets[walletId]?.groups[groupId];
    if (group) {
      this.messenger.publish(`${controllerName}:accountGroupUpdated`, group);
    }
  }

  /**
   * Publishes the `:accountGroupRemoved` event for a pruned group.
   *
   * @param groupId - The removed group's ID.
   */
  #publishAccountGroupRemoved(groupId: AccountGroupId): void {
    this.messenger.publish(`${controllerName}:accountGroupRemoved`, groupId);
  }

  /**
   * Insert an account inside an account tree.
   *
   * We go over multiple rules to try to "match" the account following
   * specific criterias. If a rule "matches" an account, then this
   * account get added into its proper account wallet and account group.
   *
   * @param wallets - Account tree.
   * @param account - The account to be inserted.
   * @returns The wallet ID, group ID, and whether the group has been created or not.
   */
  #insert(
    wallets: AccountTreeControllerState['accountTree']['wallets'],
    account: InternalAccount,
  ): { walletId: AccountWalletId; groupId: AccountGroupId; created: boolean } {
    const result =
      this.#getEntropyRule().match(account) ??
      this.#getSnapRule().match(account) ??
      this.#getKeyringRule().match(account); // This one cannot fail.

    // Update controller's state.
    const walletId = result.wallet.id;
    let wallet = wallets[walletId];
    if (!wallet) {
      log(`[${walletId}] Added as new wallet`);
      wallets[walletId] = {
        ...result.wallet,
        status: isMultichainAccountWallet(result.wallet)
          ? this.#getMultichainAccountWalletStatus(
              result.wallet.metadata.entropy.id,
            )
          : 'ready',
        groups: {},
        metadata: {
          name: '', // Will get updated later.
          ...result.wallet.metadata,
        },
        // We do need to type-cast since we're not narrowing `result` with
        // the union tag `result.wallet.type`.
      } as AccountWalletObject;
      wallet = wallets[walletId];

      // Trigger atomic sync for new wallet (only for entropy wallets)
      if (isMultichainAccountWallet(wallet)) {
        this.#backupAndSyncService.enqueueSingleWalletSync(walletId);
      }
    }

    const groupId = result.group.id;
    let group = wallet.groups[groupId];
    const { type, id } = account;
    const sortOrder = ACCOUNT_TYPE_TO_SORT_ORDER[type];
    const created = !group;

    if (group) {
      group.accounts.push(id);
      // We need to do this at every insertion because race conditions can happen
      // during the account creation process where one provider completes before the other.
      // The discovery process in the service can also lead to some accounts being created "out of order".
      const { accounts } = group;
      accounts.sort(
        /* istanbul ignore next: Comparator branch execution (a===id vs b===id)
         * and return attribution vary across engines; final ordering is covered
         * by behavior tests. Ignoring the entire comparator avoids flaky line
         * coverage without reducing scenario coverage.
         */
        (a, b) => {
          const aSortOrder =
            a === id ? sortOrder : this.#accountIdToContext.get(a)?.sortOrder;
          const bSortOrder =
            b === id ? sortOrder : this.#accountIdToContext.get(b)?.sortOrder;
          return (
            (aSortOrder ?? MAX_SORT_ORDER) - (bSortOrder ?? MAX_SORT_ORDER)
          );
        },
      );
    } else {
      log(`[${walletId}] Add new group: [${groupId}]`);
      wallet.groups[groupId] = {
        ...result.group,
        // Type-wise, we are guaranteed to always have at least 1 account.
        accounts: [id],
        ...(isMultichainAccountGroup(result.group) &&
          isMultichainAccountWallet(result.wallet) && {
            status: this.#getMultichainAccountGroupStatus(
              result.wallet.metadata.entropy.id,
              result.group.metadata.entropy.groupIndex,
            ),
          }),
        metadata: {
          name: '',
          ...{ pinned: false, hidden: false, lastSelected: 0 }, // Default UI states
          ...result.group.metadata, // Allow rules to override defaults
        },
        // We do need to type-cast since we're not narrowing `result` with
        // the union tag `result.group.type`.
      } as AccountGroupObject;
      group = wallet.groups[groupId];

      // Map group ID to its containing wallet ID for efficient direct access
      this.#groupIdToWalletId.set(groupId, walletId);

      // Trigger atomic sync for new group (only for entropy wallets)
      if (isMultichainAccountWallet(wallet)) {
        this.#backupAndSyncService.enqueueSingleGroupSync(groupId);
      }
    }
    log(
      `[${groupId}] Add new account: { id: "${account.id}", type: "${account.type}", address: "${account.address}"`,
    );

    // Update the reverse mappings for this account.
    this.#accountIdToContext.set(account.id, {
      walletId: wallet.id,
      groupId: group.id,
      sortOrder,
    });
    this.#indexAccountAddress(account);

    return { walletId: wallet.id, groupId: group.id, created };
  }

  /**
   * List all internal accounts.
   *
   * @returns The list of all internal accounts.
   */
  #listAccounts(): InternalAccount[] {
    return this.messenger.call('AccountsController:listMultichainAccounts');
  }

  /**
   * Asserts that a group exists in the current account tree.
   *
   * @param groupId - The account group ID to validate.
   * @throws Error if the group does not exist.
   */
  #assertAccountGroupExists(groupId: AccountGroupId): void {
    const exists = this.#groupIdToWalletId.has(groupId);
    if (!exists) {
      throw new Error('Account group not found in tree');
    }
  }

  /**
   * Asserts that a wallet exists in the current account tree.
   *
   * @param walletId - The account wallet ID to validate.
   * @throws Error if the wallet does not exist.
   */
  #assertAccountWalletExists(walletId: AccountWalletId): void {
    const exists = Boolean(this.state.accountTree.wallets[walletId]);
    if (!exists) {
      throw new Error('Account wallet not found in tree');
    }
  }

  /**
   * Asserts that an account group name is unique within the same wallet.
   *
   * @param groupId - The account group ID to exclude from the check.
   * @param name - The name to validate for uniqueness.
   * @throws Error if the name already exists in another group within the same wallet.
   */
  #assertAccountGroupNameIsUnique(groupId: AccountGroupId, name: string): void {
    if (!isAccountGroupNameUnique(this.state, groupId, name)) {
      throw new Error('Account group name already exists');
    }
  }

  /**
   * Gets the currently selected account group ID.
   *
   * @returns The selected account group ID or empty string if none selected.
   */
  getSelectedAccountGroup(): AccountGroupId | '' {
    return this.state.selectedAccountGroup;
  }

  /**
   * Sets the selected account group and updates the AccountsController selectedAccount accordingly.
   *
   * @param groupId - The account group ID to select.
   * @param forwardSelectedAccount - Whether to forward the selected account to AccountsController. Defaults to true.
   */
  #setSelectedAccountGroup(
    groupId: AccountGroupId,
    forwardSelectedAccount: boolean = true,
  ): void {
    const previousSelectedAccountGroup = this.state.selectedAccountGroup;

    // Idempotent check - if the same group is already selected, do nothing
    if (previousSelectedAccountGroup === groupId) {
      return;
    }

    // Find the first account in this group to select
    const accountToSelect = this.#getAccountFromAccountGroupId(groupId);
    if (!accountToSelect) {
      throw new Error('No accounts found in group');
    }

    this.update((state) => {
      // Update our selected account group first.
      state.selectedAccountGroup = groupId;

      // Then update its associated metadata (lastSelected timestamp) to keep
      // track of the most recently selected groups.
      const now = Date.now();

      /* istanbul ignore next */
      if (!state.accountGroupsMetadata[groupId]) {
        state.accountGroupsMetadata[groupId] = {};
      }
      state.accountGroupsMetadata[groupId].lastSelected = now;

      const walletId = this.#groupIdToWalletId.get(groupId);
      if (walletId) {
        state.accountTree.wallets[walletId].groups[
          groupId
        ].metadata.lastSelected = now;
      }
    });

    log(`Selected group is now: [${this.state.selectedAccountGroup}]`);

    this.messenger.publish(
      `${controllerName}:selectedAccountGroupChange`,
      groupId,
      previousSelectedAccountGroup,
    );

    if (forwardSelectedAccount) {
      // Update AccountsController - this will trigger selectedAccountChange event,
      // but our handler is idempotent so it won't cause infinite loop
      this.messenger.call(
        'AccountsController:setSelectedAccount',
        accountToSelect.id,
      );

      log(`Selected account is now: ${accountToSelect.id}`);
    }
  }

  /**
   * Sets the selected account group and updates the AccountsController selectedAccount accordingly.
   *
   * @param groupId - The account group ID to select.
   */
  setSelectedAccountGroup(groupId: AccountGroupId): void {
    this.#setSelectedAccountGroup(groupId);
  }

  /**
   * Sets the selected account group and updates the AccountsController selectedAccount accordingly.
   *
   * @param accountId - The account ID to select the group for.
   */
  setSelectedAccountGroupByAccountId(accountId: AccountId): void {
    const context = this.#accountIdToContext.get(accountId);
    if (!context) {
      throw new Error('Account not found in the account tree');
    }
    this.setSelectedAccountGroup(context.groupId);
  }

  /**
   * Initializes the selectedAccountGroup based on the currently selected account from AccountsController.
   *
   * @param wallets - Wallets object to use for fallback logic
   * @returns The default selected account group ID or empty string if none selected.
   */
  #getDefaultSelectedAccountGroup(wallets: {
    [walletId: AccountWalletId]: AccountWalletObject;
  }): AccountGroupId | '' {
    const selectedAccount = this.messenger.call(
      'AccountsController:getSelectedMultichainAccount',
    );
    if (selectedAccount?.id) {
      const accountMapping = this.#accountIdToContext.get(selectedAccount.id);
      if (accountMapping) {
        const { groupId } = accountMapping;

        return groupId;
      }
    }

    // Default to the default group in case of errors.
    return this.#getDefaultAccountGroupId(wallets);
  }

  /**
   * Handles selected account change from AccountsController.
   * Updates selectedAccountGroup to match the selected account.
   *
   * @param account - The newly selected account.
   */
  #handleSelectedAccountChange(account: InternalAccount): void {
    const accountMapping = this.#accountIdToContext.get(account.id);
    if (!accountMapping) {
      // Account not in tree yet, might be during initialization
      return;
    }

    const { groupId } = accountMapping;

    // Avoid infinite loop since this method is triggered by selected account change.
    const forwardSelectedAccount = false;
    this.#setSelectedAccountGroup(groupId, forwardSelectedAccount);
  }

  /**
   * Handles multichain account wallet status change from
   * the MultichainAccountService.
   *
   * @param walletId - Multichain account wallet ID.
   * @param walletStatus - New multichain account wallet status.
   */
  #handleMultichainAccountWalletStatusChange(
    walletId: MultichainAccountWalletId,
    walletStatus: MultichainAccountWalletStatus,
  ): void {
    this.update((state) => {
      const wallet = state.accountTree.wallets[walletId];

      if (wallet) {
        wallet.status = walletStatus;
      }
    });
  }

  /**
   * Handles multichain account group status change from
   * the MultichainAccountService.
   *
   * @param groupId - Multichain account group ID.
   * @param groupStatus - New multichain account group status.
   */
  #handleMultichainAccountGroupStatusChange(
    groupId: MultichainAccountGroupId,
    groupStatus: MultichainAccountGroupStatus,
  ): void {
    this.update((state) => {
      const walletId = this.#groupIdToWalletId.get(groupId);
      if (walletId) {
        const group = state.accountTree.wallets[walletId]?.groups[groupId];
        if (group && isMultichainAccountGroup(group)) {
          group.status = groupStatus;
        }
      }
    });
  }

  /**
   * Finds the multichain account wallet matching an entropy source, or
   * `undefined` when the service has no record for it yet.
   *
   * @param entropySource - The entropy source ID of the wallet.
   * @returns The matching wallet, or `undefined` if not found.
   */
  #getMultichainAccountWallet(
    entropySource: string,
  ): MultichainAccountWallet<Bip44Account<KeyringAccount>> | undefined {
    return this.messenger
      .call('MultichainAccountService:getMultichainAccountWallets')
      .find((wallet) => wallet.entropySource === entropySource);
  }

  /**
   * Gets the multichain account wallet's current status from the service.
   * Falls back to `'uninitialized'` when the service has no record for the
   * wallet yet (e.g. the service hasn't finished its own `init` call).
   *
   * @param entropySource - The entropy source ID of the wallet.
   * @returns The wallet's current status, or `'uninitialized'` if unknown.
   */
  #getMultichainAccountWalletStatus(
    entropySource: string,
  ): MultichainAccountWalletStatus {
    return (
      this.#getMultichainAccountWallet(entropySource)?.status ?? 'uninitialized'
    );
  }

  /**
   * Gets the multichain account group's current status from the service.
   * Falls back to `'uninitialized'` when the service has no record for the
   * group yet (e.g. the service hasn't finished its group or hasn't finished
   * its own `init` call).
   *
   * @param entropySource - The entropy source ID of the wallet.
   * @param groupIndex - The group index within that wallet.
   * @returns The group's current status, or `'uninitialized'` if unknown.
   */
  #getMultichainAccountGroupStatus(
    entropySource: string,
    groupIndex: number,
  ): MultichainAccountGroupStatus {
    return (
      this.#getMultichainAccountWallet(
        entropySource,
      )?.getMultichainAccountGroup(groupIndex)?.status ?? 'uninitialized'
    );
  }

  /**
   * Gets account group object.
   *
   * @param groupId - The account group ID.
   * @returns The account group or undefined if not found.
   */
  #getAccountGroup(groupId: AccountGroupId): AccountGroupObject | undefined {
    const found = Object.values(this.state.accountTree.wallets).find(
      (wallet) => wallet.groups[groupId] !== undefined,
    );

    return found?.groups[groupId];
  }

  /**
   * Gets an account for the specified group using the EVM-priority rule.
   *
   * The account is the first EVM account found in the group, or the first
   * account in the group if no EVM account is found.
   *
   * @param groupId - The account group ID.
   * @returns The internal account in the group, or undefined if the group does
   * not exist or is empty.
   */
  #getAccountFromAccountGroupId(
    groupId: AccountGroupId,
  ): InternalAccount | undefined {
    const group = this.#getAccountGroup(groupId);

    if (group) {
      let candidateId: AccountId | undefined;
      for (const id of group.accounts) {
        const account = this.messenger.call(
          'AccountsController:getAccount',
          id,
        );

        if (account) {
          candidateId ??= id;

          if (isEvmAccountType(account.type)) {
            // EVM accounts have a higher priority, so if we find any, we just
            // use that account!
            return account;
          }
        }
      }

      return candidateId
        ? this.messenger.call('AccountsController:getAccount', candidateId)
        : undefined;
    }

    return undefined;
  }

  /**
   * Gets the default group id by selecting the most recently selected non-empty group.
   * Groups that have never been explicitly selected (lastSelected === 0) are still
   * considered as fallbacks. When timestamps are equal, groups containing EVM accounts
   * are preferred as a tiebreaker.
   *
   * @param wallets - The wallets object to search.
   * @returns The ID of the most recently selected non-empty group, or an empty string if none found.
   */
  #getDefaultAccountGroupId(wallets: {
    [walletId: AccountWalletId]: AccountWalletObject;
  }): AccountGroupId | '' {
    let candidate: AccountGroupObject | undefined;

    for (const wallet of Object.values(wallets)) {
      for (const group of Object.values(wallet.groups)) {
        if (group.accounts.length === 0) {
          continue;
        }
        if (!candidate) {
          candidate = group;
          continue;
        }
        if (group.metadata.lastSelected > candidate.metadata.lastSelected) {
          candidate = group;
        } else if (
          group.metadata.lastSelected === candidate.metadata.lastSelected &&
          this.#hasEvmAccount(group) &&
          !this.#hasEvmAccount(candidate)
        ) {
          candidate = group;
        }
      }
    }
    return candidate?.id ?? '';
  }

  /**
   * Checks if a group contains at least one EVM account.
   *
   * @param group - The account group to check.
   * @returns True if the group contains an EVM account, false otherwise.
   */
  #hasEvmAccount(group: AccountGroupObject): boolean {
    for (const id of group.accounts) {
      const account = this.messenger.call('AccountsController:getAccount', id);
      if (account && isEvmAccountType(account.type)) {
        return true;
      }
    }
    return false;
  }

  /**
   * Resolves name conflicts by adding a suffix to make the name unique.
   *
   * @internal
   * @param wallet - The wallet to check within.
   * @param groupId - The account group ID to exclude from the check.
   * @param name - The desired name that has a conflict.
   * @returns A unique name with suffix added if necessary.
   */
  #resolveNameConflict(
    wallet: AccountWalletObject,
    groupId: AccountGroupId,
    name: string,
  ): string {
    let suffix = 2;
    let candidateName = `${name} (${suffix})`;

    // Keep incrementing suffix until we find a unique name
    while (
      !isAccountGroupNameUniqueFromWallet(wallet, groupId, candidateName)
    ) {
      suffix += 1;
      candidateName = `${name} (${suffix})`;
    }

    return candidateName;
  }

  /**
   * Sets a custom name for an account group.
   *
   * @param groupId - The account group ID.
   * @param name - The custom name to set.
   * @param autoHandleConflict - If true, automatically resolves name conflicts by adding a suffix. If false, throws on conflicts.
   * @throws If the account group ID is not found in the current tree.
   * @throws If the account group name already exists and autoHandleConflict is false.
   */
  setAccountGroupName(
    groupId: AccountGroupId,
    name: string,
    autoHandleConflict: boolean = false,
  ): void {
    // Validate that the group exists in the current tree
    this.#assertAccountGroupExists(groupId);

    const walletId = this.#groupIdToWalletId.get(groupId);
    assert(walletId, 'Account group not found in tree');

    const wallet = this.state.accountTree.wallets[walletId];
    let finalName = name;

    // Handle name conflicts based on the autoHandleConflict flag
    if (
      autoHandleConflict &&
      !isAccountGroupNameUniqueFromWallet(wallet, groupId, name)
    ) {
      finalName = this.#resolveNameConflict(wallet, groupId, name);
    } else {
      // Validate that the name is unique
      this.#assertAccountGroupNameIsUnique(groupId, finalName);
    }

    log(
      `[${groupId}] Set new name to: "${finalName}" (auto handle conflict: ${autoHandleConflict})`,
    );

    this.update((state) => {
      /* istanbul ignore next */
      if (!state.accountGroupsMetadata[groupId]) {
        state.accountGroupsMetadata[groupId] = {};
      }

      // Update persistent metadata
      state.accountGroupsMetadata[groupId].name = {
        value: finalName,
        lastUpdatedAt: Date.now(),
      };

      // Update tree node directly using efficient mapping
      state.accountTree.wallets[walletId].groups[groupId].metadata.name =
        finalName;
    });

    this.#publishAccountGroupUpdated(walletId, groupId);

    // Trigger atomic sync for group rename (only for groups from entropy wallets)
    if (wallet.type === AccountWalletType.Entropy) {
      this.#backupAndSyncService.enqueueSingleGroupSync(groupId);
    }
  }

  /**
   * Sets a custom name for an account wallet.
   *
   * @param walletId - The account wallet ID.
   * @param name - The custom name to set.
   * @throws If the account wallet ID is not found in the current tree.
   */
  setAccountWalletName(walletId: AccountWalletId, name: string): void {
    // Validate that the wallet exists in the current tree
    this.#assertAccountWalletExists(walletId);

    this.update((state) => {
      // Update persistent metadata
      state.accountWalletsMetadata[walletId] ??= {};
      state.accountWalletsMetadata[walletId].name = {
        value: name,
        lastUpdatedAt: Date.now(),
      };

      // Update tree node directly
      state.accountTree.wallets[walletId].metadata.name = name;
    });

    // Trigger atomic sync for wallet rename (only for groups from entropy wallets)
    if (
      this.state.accountTree.wallets[walletId].type ===
      AccountWalletType.Entropy
    ) {
      this.#backupAndSyncService.enqueueSingleWalletSync(walletId);
    }
  }

  /**
   * Toggles the pinned state of an account group.
   *
   * @param groupId - The account group ID.
   * @param pinned - Whether the group should be pinned.
   * @throws If the account group ID is not found in the current tree.
   */
  setAccountGroupPinned(groupId: AccountGroupId, pinned: boolean): void {
    // Validate that the group exists in the current tree
    this.#assertAccountGroupExists(groupId);

    const walletId = this.#groupIdToWalletId.get(groupId);

    this.update((state) => {
      /* istanbul ignore next */
      if (!state.accountGroupsMetadata[groupId]) {
        state.accountGroupsMetadata[groupId] = {};
      }

      // Update persistent metadata
      state.accountGroupsMetadata[groupId].pinned = {
        value: pinned,
        lastUpdatedAt: Date.now(),
      };

      // Update tree node directly using efficient mapping
      if (walletId) {
        state.accountTree.wallets[walletId].groups[groupId].metadata.pinned =
          pinned;
      }
    });

    if (walletId) {
      this.#publishAccountGroupUpdated(walletId, groupId);
    }

    // Trigger atomic sync for group pinning (only for groups from entropy wallets)
    if (
      walletId &&
      this.state.accountTree.wallets[walletId].type ===
        AccountWalletType.Entropy
    ) {
      this.#backupAndSyncService.enqueueSingleGroupSync(groupId);
    }
  }

  /**
   * Toggles the hidden state of an account group.
   *
   * @param groupId - The account group ID.
   * @param hidden - Whether the group should be hidden.
   * @throws If the account group ID is not found in the current tree.
   */
  setAccountGroupHidden(groupId: AccountGroupId, hidden: boolean): void {
    // Validate that the group exists in the current tree
    this.#assertAccountGroupExists(groupId);

    const walletId = this.#groupIdToWalletId.get(groupId);

    this.update((state) => {
      /* istanbul ignore next */
      if (!state.accountGroupsMetadata[groupId]) {
        state.accountGroupsMetadata[groupId] = {};
      }

      // Update persistent metadata
      state.accountGroupsMetadata[groupId].hidden = {
        value: hidden,
        lastUpdatedAt: Date.now(),
      };

      // Update tree node directly using efficient mapping
      if (walletId) {
        state.accountTree.wallets[walletId].groups[groupId].metadata.hidden =
          hidden;
      }
    });

    if (walletId) {
      this.#publishAccountGroupUpdated(walletId, groupId);
    }

    // Trigger atomic sync for group hiding (only for groups from entropy wallets)
    if (
      walletId &&
      this.state.accountTree.wallets[walletId].type ===
        AccountWalletType.Entropy
    ) {
      this.#backupAndSyncService.enqueueSingleGroupSync(groupId);
    }
  }

  /**
   * Clears the controller state and resets to default values.
   * Also clears the backup and sync service state.
   */
  clearState(): void {
    log('Clearing state');

    const previousSelectedAccountGroup = this.state.selectedAccountGroup;

    this.update(() => {
      return {
        ...getDefaultAccountTreeControllerState(),
      };
    });
    this.#backupAndSyncService.clearState();

    // Clear in-memory reverse-lookup Maps so stale data is not accessible
    // between this call and the next init().
    this.#clearTreeContext();

    // Notify subscribers that the selected group has been cleared,
    // mirroring what #setSelectedAccountGroup does on normal transitions.
    this.messenger.publish(
      `${controllerName}:selectedAccountGroupChange`,
      '',
      previousSelectedAccountGroup,
    );

    // So we know we have to call `init` again.
    this.#initialized = false;
    this.messenger.publish(`${controllerName}:uninitialized`);
  }

  /**
   * Bi-directionally syncs the account tree with user storage.
   * This will perform a full sync, including both pulling updates
   * from user storage and pushing local changes to user storage.
   * This also performs legacy account syncing if needed.
   *
   * IMPORTANT:
   * If a full sync is already in progress, it will return the ongoing promise.
   *
   * @returns A promise that resolves when the sync is complete.
   */
  async syncWithUserStorage(): Promise<void> {
    return this.#backupAndSyncService.performFullSync();
  }

  /**
   * Bi-directionally syncs the account tree with user storage.
   * This will ensure at least one full sync is ran, including both pulling updates
   * from user storage and pushing local changes to user storage.
   * This also performs legacy account syncing if needed.
   *
   * IMPORTANT:
   * If the first ever full sync is already in progress, it will return the ongoing promise.
   * If the first ever full sync was previously completed, it will NOT start a new sync, and will resolve immediately.
   *
   * @returns A promise that resolves when the first ever full sync is complete.
   */
  async syncWithUserStorageAtLeastOnce(): Promise<void> {
    return this.#backupAndSyncService.performFullSyncAtLeastOnce();
  }

  /**
   * Produces a versioned snapshot of the current wallet and group state.
   *
   * When `options.includeSecrets` is `true`, `options.password` is required
   * and verified against the vault before any secret is read. Without
   * `includeSecrets`, only metadata (names, pinned, hidden) is exported and
   * no password is needed.
   *
   * @param options - Export options.
   * @returns A promise resolving to an `AccountTreeSnapshot`.
   * @throws If the vault is locked or the password is incorrect.
   */
  async exportState(
    options?: ExportStateOptions,
  ): Promise<AccountTreeSnapshot> {
    return exportState(
      { getState: () => this.state, messenger: this.messenger },
      options,
    );
  }

  /**
   * Applies a validated snapshot to the current state.
   *
   * Accepts an {@link AccountTreeSnapshot} only — untrusted wire data must be
   * parsed with {@link AccountTreeSnapshot.deserialize} first. Callers may
   * filter the snapshot with {@link AccountTreeSnapshot.filterWallets},
   * {@link AccountTreeSnapshot.filterGroups}, or
   * {@link AccountTreeSnapshot.filterAllGroups} before importing.
   *
   * New mnemonic wallets are imported via `MultichainAccountService` and new
   * private-key accounts via `KeyringController`. Metadata (name, pinned,
   * hidden) is applied to all existing and newly created wallets / groups.
   *
   * @param snapshot - The validated snapshot to import.
   * @returns A promise that resolves when the import is complete.
   */
  async importState(snapshot: AccountTreeSnapshot): Promise<void> {
    return importState(
      {
        getState: () => this.state,
        messenger: this.messenger,
        setWalletName: (id, name) => this.setAccountWalletName(id, name),
        setAccountGroupName: (id, name) =>
          this.setAccountGroupName(id, name, true),
        setAccountGroupPinned: (id, pinned) =>
          this.setAccountGroupPinned(id, pinned),
        setAccountGroupHidden: (id, hidden) =>
          this.setAccountGroupHidden(id, hidden),
      },
      snapshot,
    );
  }

  /**
   * Creates an backup and sync context for sync operations.
   * Used by the backup and sync service.
   *
   * @returns The backup and sync context.
   */
  #createBackupAndSyncContext(): BackupAndSyncContext {
    return {
      ...this.#backupAndSyncConfig,
      controller: this,
      messenger: this.messenger,
      controllerStateUpdateFn: this.update.bind(this),
      traceFn: this.#trace.bind(this),
      groupIdToWalletId: this.#groupIdToWalletId,
      mutationTracker: createSyncMutationTracker(),
    };
  }
}
