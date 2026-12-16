/**
 * Account Activity Service for monitoring account transactions and balance changes
 *
 * This service subscribes to account activity and receives all transactions
 * and balance updates for those accounts via the comprehensive AccountActivityMessage format.
 */

import type {
  AccountTreeControllerSelectedAccountGroupChangeEvent,
  AccountTreeControllerGetAccountsFromSelectedAccountGroupAction,
} from '@metamask/account-tree-controller';
import type { TraceCallback } from '@metamask/controller-utils';
import type { InternalAccount } from '@metamask/keyring-internal-api';
import type { Messenger } from '@metamask/messenger';
import type {
  FeatureFlags,
  RemoteFeatureFlagControllerGetStateAction,
  RemoteFeatureFlagControllerStateChangeEvent,
} from '@metamask/remote-feature-flag-controller';
import { isObject } from '@metamask/type-utils';

import { projectLogger, createModuleLogger } from '../logger.js';
import type {
  Transaction,
  AccountActivityMessage,
  BalanceUpdate,
} from '../types.js';
import type { BackendWebSocketServiceMethodActions } from './BackendWebSocketService-method-action-types.js';
import type {
  WebSocketConnectionInfo,
  BackendWebSocketServiceConnectionStateChangedEvent,
  ServerNotificationMessage,
} from './BackendWebSocketService.js';
import { WebSocketState } from './BackendWebSocketService.js';

// =============================================================================
// Types and Constants
// =============================================================================

/**
 * System notification data for chain status updates
 */
export type SystemNotificationData = {
  /** Array of chain IDs affected (e.g., ['eip155:137', 'eip155:1']) */
  chainIds: string[];
  /** Status of the chains: 'down' or 'up' */
  status: 'down' | 'up';
  /** Timestamp of the notification */
  timestamp?: number;
};

const SERVICE_NAME = 'AccountActivityService';

const log = createModuleLogger(projectLogger, SERVICE_NAME);

const MESSENGER_EXPOSED_METHODS = [] as const;

const SUBSCRIPTION_NAMESPACE = 'account-activity.v1';

// Window (in ms) over which consecutive system notifications are accumulated
// before a single batched `statusChanged` event is published. Coalescing bursts
// of chain up/down notifications avoids flooding consumers.
const STATUS_CHANGE_DEBOUNCE_MS = 1000;

// Maximum random jitter (in ms) added to the debounce window before publishing.
// Spreading the publish across a random delay prevents many clients reacting to
// the same system notification from publishing in lockstep (a thundering herd
// on downstream consumers).
const STATUS_CHANGE_JITTER_MS = 1000;

// EVM subscriptions are always enabled.
const ALWAYS_SUPPORTED_CHAIN_PREFIXES = ['eip155'] as const;

// Non-EVM chains are gated behind the
// per-network snaps-migration remote feature flags: a chain is
// enabled when its flag payload has `stage >= 1`.
const CHAIN_PREFIX_FEATURE_FLAGS = {
  solana: 'networkAssetsSnapsMigrationSolana',
  tron: 'networkAssetsSnapsMigrationTron',
  stellar: 'networkAssetsSnapsMigrationStellar',
} as const;

/**
 * Account subscription options
 */
export type SubscriptionOptions = {
  /**
   * Array of addresses to subscribe to, each in CAIP-10 format (e.g., "eip155:0:0x1234..." or "solana:0:ABC123...")
   */
  addresses: string[];
};

/**
 * Configuration options for the account activity service
 */
export type AccountActivityServiceOptions = {
  /** Custom subscription namespace (default: 'account-activity.v1') */
  subscriptionNamespace?: string;
  /** Optional callback to trace performance of account activity operations (default: no-op) */
  traceFn?: TraceCallback;
};

// =============================================================================
// Action and Event Types
// =============================================================================

// Action types for the messaging system
export type AccountActivityServiceActions = never;

// Allowed actions that AccountActivityService can call on other controllers
export const ACCOUNT_ACTIVITY_SERVICE_ALLOWED_ACTIONS = [
  'AccountTreeController:getAccountsFromSelectedAccountGroup',
  'BackendWebSocketService:connect',
  'BackendWebSocketService:forceReconnection',
  'BackendWebSocketService:subscribe',
  'BackendWebSocketService:getConnectionInfo',
  'BackendWebSocketService:channelHasSubscription',
  'BackendWebSocketService:findSubscriptionsByChannelPrefix',
  'BackendWebSocketService:addChannelCallback',
  'BackendWebSocketService:removeChannelCallback',
  'RemoteFeatureFlagController:getState',
] as const;

// Allowed events that AccountActivityService can listen to
export const ACCOUNT_ACTIVITY_SERVICE_ALLOWED_EVENTS = [
  'AccountTreeController:selectedAccountGroupChange',
  'BackendWebSocketService:connectionStateChanged',
  'RemoteFeatureFlagController:stateChange',
] as const;

export type AllowedActions =
  | AccountTreeControllerGetAccountsFromSelectedAccountGroupAction
  | BackendWebSocketServiceMethodActions
  | RemoteFeatureFlagControllerGetStateAction;

// Event types for the messaging system

export type AccountActivityServiceTransactionUpdatedEvent = {
  type: `AccountActivityService:transactionUpdated`;
  payload: [Transaction];
};

export type AccountActivityServiceBalanceUpdatedEvent = {
  type: `AccountActivityService:balanceUpdated`;
  payload: [{ address: string; chain: string; updates: BalanceUpdate[] }];
};

export type AccountActivityServiceSubscriptionErrorEvent = {
  type: `AccountActivityService:subscriptionError`;
  payload: [{ addresses: string[]; error: string; operation: string }];
};

export type AccountActivityServiceStatusChangedEvent = {
  type: `AccountActivityService:statusChanged`;
  payload: [
    {
      chainIds: string[];
      status: 'up' | 'down';
      timestamp?: number;
    },
  ];
};

export type AccountActivityServiceEvents =
  | AccountActivityServiceTransactionUpdatedEvent
  | AccountActivityServiceBalanceUpdatedEvent
  | AccountActivityServiceSubscriptionErrorEvent
  | AccountActivityServiceStatusChangedEvent;

export type AllowedEvents =
  | AccountTreeControllerSelectedAccountGroupChangeEvent
  | BackendWebSocketServiceConnectionStateChangedEvent
  | RemoteFeatureFlagControllerStateChangeEvent;

export type AccountActivityServiceMessenger = Messenger<
  typeof SERVICE_NAME,
  AccountActivityServiceActions | AllowedActions,
  AccountActivityServiceEvents | AllowedEvents
>;

// =============================================================================
// Main Service Class
// =============================================================================

/**
 * High-performance service for real-time account activity monitoring using optimized
 * WebSocket subscriptions with direct callback routing. Automatically subscribes to
 * the currently selected account and switches subscriptions when the selected account changes.
 * Receives transactions and balance updates using the comprehensive AccountActivityMessage format.
 *
 * Performance Features:
 * - Direct callback routing (no EventEmitter overhead)
 * - Minimal subscription tracking (no duplication with BackendWebSocketService)
 * - Optimized cleanup for mobile environments
 * - Single-account subscription (only selected account)
 * - Comprehensive balance updates with transfer tracking
 *
 * Architecture:
 * - Uses messenger pattern to communicate with BackendWebSocketService
 * - AccountActivityService tracks channel-to-subscriptionId mappings via messenger calls
 * - Automatically subscribes to selected account on initialization
 * - Switches subscriptions when selected account changes
 * - No direct dependency on BackendWebSocketService (uses messenger instead)
 *
 * @example
 * ```typescript
 * const service = new AccountActivityService({
 *   messenger: activityMessenger,
 * });
 *
 * // Service automatically subscribes to the currently selected account
 * // When user switches accounts, service automatically resubscribes
 *
 * // All transactions and balance updates are received via optimized
 * // WebSocket callbacks and processed with zero-allocation routing
 * // Balance updates include comprehensive transfer details and post-transaction balances
 * ```
 */
export class AccountActivityService {
  /**
   * The name of the service.
   */
  readonly name = SERVICE_NAME;

  readonly #messenger: AccountActivityServiceMessenger;

  readonly #options: Required<Omit<AccountActivityServiceOptions, 'traceFn'>>;

  readonly #trace: TraceCallback;

  // Track chains that are currently up (based on system notifications)
  readonly #chainsUp: Set<string> = new Set();

  // Debouncing for rapid status changes: buffers the latest status per chain
  // and coalesces bursts of system notifications into fewer downstream
  // `statusChanged` events.
  readonly #statusChangeDebouncer: {
    timer: NodeJS.Timeout | null;
    pendingChanges: Map<string, 'up' | 'down'>;
  } = {
    timer: null,
    pendingChanges: new Map(),
  };

  // =============================================================================
  // Constructor and Initialization
  // =============================================================================

  /**
   * Creates a new Account Activity service instance
   *
   * @param options - Configuration options including messenger
   */
  constructor(
    options: AccountActivityServiceOptions & {
      messenger: AccountActivityServiceMessenger;
    },
  ) {
    this.#messenger = options.messenger;

    // Set configuration with defaults
    this.#options = {
      subscriptionNamespace:
        options.subscriptionNamespace ?? SUBSCRIPTION_NAMESPACE,
    };

    // Default to no-op trace function to keep core platform-agnostic
    this.#trace =
      options.traceFn ??
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (((_request: any, fn?: any) => fn?.()) as TraceCallback);

    this.#messenger.registerMethodActionHandlers(
      this,
      MESSENGER_EXPOSED_METHODS,
    );
    this.#messenger.subscribe(
      'AccountTreeController:selectedAccountGroupChange',
      // Promise result intentionally not awaited
      // eslint-disable-next-line @typescript-eslint/no-misused-promises
      async () => await this.#handleSelectedAccountChange(),
    );
    this.#messenger.subscribe(
      'BackendWebSocketService:connectionStateChanged',
      // Promise result intentionally not awaited
      // eslint-disable-next-line @typescript-eslint/no-misused-promises
      (connectionInfo: WebSocketConnectionInfo) =>
        this.#handleWebSocketStateChange(connectionInfo),
    );
    this.#messenger.subscribe(
      'RemoteFeatureFlagController:stateChange',
      // Promise result intentionally not awaited
      // eslint-disable-next-line @typescript-eslint/no-misused-promises
      async () => await this.#handleFeatureFlagsStateChange(),
      // Only react to changes in the set of enabled chain prefixes. The
      // messenger compares selector results with strict equality, so the
      // selector must return a primitive rather than a fresh object.
      (state) =>
        this.#getSupportedChainPrefixes(state.remoteFeatureFlags).join(','),
    );
    this.#messenger.call('BackendWebSocketService:addChannelCallback', {
      channelName: `system-notifications.v1.${this.#options.subscriptionNamespace}`,
      callback: (notification: ServerNotificationMessage) =>
        this.#handleSystemNotification(notification),
    });
  }

  /**
   * Subscribe to account activity (transactions and balance updates)
   * Addresses should be in CAIP-10 format (e.g., "eip155:0:0x1234..." or "solana:0:ABC123...")
   *
   * @param subscription - The subscription configuration
   * @param subscription.addresses - Array of addresses to subscribe to, each in CAIP-10 format
   * or an `addresses` array for batch subscription
   */
  async #subscribe({ addresses }: SubscriptionOptions): Promise<void> {
    try {
      await this.#messenger.call('BackendWebSocketService:connect');

      // Derive new subscriptions to be created from the provided addresses,
      // filtering out any channels that already have an active subscription
      const channels = addresses
        .map((address) => `${this.#options.subscriptionNamespace}.${address}`)
        .filter(
          (channel) =>
            !this.#messenger.call(
              'BackendWebSocketService:channelHasSubscription',
              channel,
            ),
        );

      if (channels.length === 0) {
        return;
      }

      // Create subscription using the proper subscribe method (this will be stored in WebSocketService's internal tracking)
      const subscription = await this.#messenger.call(
        'BackendWebSocketService:subscribe',
        {
          channels,
          channelType: this.#options.subscriptionNamespace, // e.g., 'account-activity.v1'
          callback: (notification: ServerNotificationMessage) => {
            this.#handleAccountActivityUpdate(
              notification.data as AccountActivityMessage,
            );
          },
        },
      );

      // A refusal sticks: an unsupported account, or the session channel cap
      // shared with other subscribers. Reconnecting resends it and bounces
      // the socket. Accepted channels stay open.
      const failed = subscription.failed ?? [];
      if (failed.length > 0) {
        log('Gateway refused some account channels', { failed });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // `subscribe` throws this only when the gateway accepted nothing.
      // The socket itself is fine, so reconnecting cannot succeed.
      if (message.includes('Request failed')) {
        log('Gateway refused account channels', { error });
        return;
      }

      log('Subscription failed, forcing reconnection', { error });
      await this.#forceReconnection();
    }
  }

  /**
   * Handle account activity updates (transactions + balance changes)
   * Processes the comprehensive AccountActivityMessage format with detailed balance updates and transfers
   *
   * @param payload - The account activity message containing transaction and balance updates
   * @example AccountActivityMessage format handling:
   * Input: {
   *   address: "0xd14b52362b5b777ffa754c666ddec6722aaeee08",
   *   tx: { id: "0x1cde...", chain: "eip155:8453", status: "confirmed", timestamp: 1760099871, ... },
   *   updates: [{
   *     asset: { fungible: true, type: "eip155:8453/erc20:0x833...", unit: "USDC", decimals: 6 },
   *     postBalance: { amount: "0xc350" },
   *     transfers: [{ from: "0x7b07...", to: "0xd14b...", amount: "0x2710" }]
   *   }]
   * }
   * Output: Transaction and balance updates published separately
   */
  #handleAccountActivityUpdate(payload: AccountActivityMessage): void {
    const { address, tx, updates } = payload;

    // Calculate time elapsed between transaction time and message receipt
    const txTimestampMs = tx.timestamp * 1000; // Convert Unix timestamp (seconds) to milliseconds
    const elapsedMs = Date.now() - txTimestampMs;

    log('Handling account activity update', {
      address,
      updateCount: updates.length,
      elapsedMs,
    });

    // Trace message receipt with latency from transaction time to now
    // Promise result intentionally not awaited
    // eslint-disable-next-line @typescript-eslint/no-floating-promises
    this.#trace(
      {
        name: `${SERVICE_NAME} Transaction Message`,
        data: {
          chain: tx.chain,
          status: tx.status,
          elapsed_ms: elapsedMs,
        },
        tags: {
          service: SERVICE_NAME,
          notification_type: this.#options.subscriptionNamespace,
        },
      },
      () => {
        // Process transaction update
        this.#messenger.publish(
          `AccountActivityService:transactionUpdated`,
          tx,
        );

        // Publish comprehensive balance updates with transfer details
        this.#messenger.publish(`AccountActivityService:balanceUpdated`, {
          address,
          chain: tx.chain,
          updates,
        });
      },
    );
  }

  /**
   * Handle selected account change event
   */
  async #handleSelectedAccountChange(): Promise<void> {
    const selectedAccounts = this.#messenger.call(
      'AccountTreeController:getAccountsFromSelectedAccountGroup',
    );

    try {
      // Drop the previous account's channels without releasing tracked chains.
      // Chain status is unchanged on an account switch.
      await this.#unsubscribeFromAllAccountActivity();

      // Subscribe to the new selected accounts in CAIP-10 format
      await this.#subscribe({
        addresses: this.#convertToCaip10Addresses(selectedAccounts),
      });
    } catch (error) {
      log('Account change failed', { error });
    }
  }

  /**
   * Handle system notification for chain status changes
   * Publishes only the status change (delta) for affected chains
   *
   * @param notification - Server notification message containing chain status updates and timestamp
   */
  #handleSystemNotification(notification: ServerNotificationMessage): void {
    const data = notification.data as SystemNotificationData;

    // Validate required fields
    if (!data.chainIds || !Array.isArray(data.chainIds) || !data.status) {
      throw new Error(
        'Invalid system notification data: missing chainIds or status',
      );
    }

    if (data.status === 'up') {
      for (const chainId of data.chainIds) {
        this.#chainsUp.add(chainId);
      }
    } else {
      for (const chainId of data.chainIds) {
        this.#chainsUp.delete(chainId);
      }
    }

    for (const chainId of data.chainIds) {
      this.#statusChangeDebouncer.pendingChanges.set(chainId, data.status);
    }

    if (this.#statusChangeDebouncer.timer) {
      clearTimeout(this.#statusChangeDebouncer.timer);
    }

    // Debounce window plus a random jitter, so clients reacting to the same
    // system notification don't publish in lockstep.
    const delay =
      STATUS_CHANGE_DEBOUNCE_MS + Math.random() * STATUS_CHANGE_JITTER_MS;

    this.#statusChangeDebouncer.timer = setTimeout(() => {
      this.#processAccumulatedStatusChanges();
    }, delay);

    log(`WebSocket status change - Buffered chains as ${data.status}`, {
      count: data.chainIds.length,
      chains: data.chainIds,
      status: data.status,
    });
  }

  /**
   * Publish the buffered status changes as batched `statusChanged` events, one
   * per status (`up`/`down`), then reset the buffer and timer.
   */
  #processAccumulatedStatusChanges(): void {
    const changes = Array.from(
      this.#statusChangeDebouncer.pendingChanges.entries(),
    );
    this.#statusChangeDebouncer.pendingChanges.clear();
    this.#statusChangeDebouncer.timer = null;

    // Group buffered chains by their latest status. A chain can only appear in
    // one group because the buffer keeps a single entry per chain.
    const grouped: Record<'up' | 'down', string[]> = { up: [], down: [] };
    for (const [chainId, status] of changes) {
      grouped[status].push(chainId);
    }

    for (const status of ['up', 'down'] as const) {
      const chainIds = grouped[status];
      if (chainIds.length === 0) {
        continue;
      }

      this.#messenger.publish(`AccountActivityService:statusChanged`, {
        chainIds,
        status,
      });

      log(`WebSocket status change - Published batched chains as ${status}`, {
        count: chainIds.length,
        chains: chainIds,
        status,
      });
    }
  }

  /**
   * Handle WebSocket connection state changes for fallback polling and resubscription
   *
   * @param connectionInfo - WebSocket connection state information
   */
  async #handleWebSocketStateChange(
    connectionInfo: WebSocketConnectionInfo,
  ): Promise<void> {
    const { state } = connectionInfo;

    if (state === WebSocketState.CONNECTED) {
      // WebSocket connected - resubscribe to selected account
      // The system notification will automatically provide the list of chains that are up
      await this.#subscribeToSelectedAccount();
    } else if (state === WebSocketState.DISCONNECTED) {
      this.#publishTrackedChainsDown(
        'WebSocket disconnection - Published tracked chains as down',
      );
    }
  }

  /**
   * Publish every tracked chain, including any status still buffered, as
   * `down`, then forget them.
   *
   * Used on WebSocket disconnect and when enabled chain prefixes change.
   * Account switches leave tracked chains alone so AssetsController does not
   * rebuild active-chain subscriptions. The next system notification restores
   * chains that are up after resubscribe or reconnect.
   *
   * @param reason - Log message describing why the chains were released.
   */
  #publishTrackedChainsDown(reason: string): void {
    if (this.#statusChangeDebouncer.timer) {
      clearTimeout(this.#statusChangeDebouncer.timer);
      this.#statusChangeDebouncer.timer = null;
    }

    const chainsToMarkDown = new Set(this.#chainsUp);
    for (const chainId of this.#statusChangeDebouncer.pendingChanges.keys()) {
      chainsToMarkDown.add(chainId);
    }
    this.#statusChangeDebouncer.pendingChanges.clear();

    if (chainsToMarkDown.size === 0) {
      return;
    }

    const chainIds = Array.from(chainsToMarkDown);
    this.#messenger.publish(`AccountActivityService:statusChanged`, {
      chainIds,
      status: 'down',
      timestamp: Date.now(),
    });

    log(reason, {
      count: chainIds.length,
      chains: chainIds,
    });

    this.#chainsUp.clear();
  }

  // =============================================================================
  // Private Methods - Subscription Management
  // =============================================================================

  /**
   * Subscribe to the currently selected account only
   */
  async #subscribeToSelectedAccount(): Promise<void> {
    const selectedAccounts = this.#messenger.call(
      'AccountTreeController:getAccountsFromSelectedAccountGroup',
    );

    await this.#subscribe({
      addresses: this.#convertToCaip10Addresses(selectedAccounts),
    });
  }

  /**
   * Unsubscribe from all account activity subscriptions for this service.
   * Finds all channels matching the service's namespace and unsubscribes from
   * them.
   */
  async #unsubscribeFromAllAccountActivity(): Promise<void> {
    const accountActivitySubscriptions = this.#messenger.call(
      'BackendWebSocketService:findSubscriptionsByChannelPrefix',
      this.#options.subscriptionNamespace,
    );

    for (const subscription of accountActivitySubscriptions) {
      await subscription.unsubscribe();
    }
  }

  // =============================================================================
  // Private Methods - Utility Functions
  // =============================================================================

  /**
   * Convert a list of InternalAccount addresses to CAIP-10 format, using the first
   * supported chain prefix matching the account's scopes
   *
   * @param accounts - The internal accounts to convert
   * @returns The CAIP-10 formatted addresses (e.g. [`eip155:0:address`], meaning
   * all chains of that namespace), or an empty array if none of the account's
   * scopes are supported
   */
  #convertToCaip10Addresses(accounts: InternalAccount[]): string[] {
    const supportedChainPrefixes = this.#getSupportedChainPrefixes();
    return accounts.reduce<string[]>((result, account) => {
      const accountPrefix = supportedChainPrefixes.find((prefix) =>
        account.scopes.some((scope) => scope.startsWith(`${prefix}:`)),
      );

      if (!accountPrefix) {
        // Skip unsupported accounts
        return result;
      }

      result.push(`${accountPrefix}:0:${account.address}`);
      return result;
    }, []);
  }

  /**
   * Get the chain prefixes currently enabled for subscriptions: EVM is always
   * enabled, while other chains are gated behind their per-network remote
   * feature flag (enabled when the flag payload has `stage >= 1`).
   *
   * @param remoteFeatureFlags - The remote feature flags state to check for enabled chains.
   * @returns An array of enabled CAIP-2 namespace prefixes (e.g. `['eip155', 'solana']`)
   */
  #getSupportedChainPrefixes(
    remoteFeatureFlags: FeatureFlags = this.#messenger.call(
      'RemoteFeatureFlagController:getState',
    ).remoteFeatureFlags,
  ): string[] {
    const prefixes: string[] = [...ALWAYS_SUPPORTED_CHAIN_PREFIXES];
    for (const [prefix, flagName] of Object.entries(
      CHAIN_PREFIX_FEATURE_FLAGS,
    )) {
      const flagValue = remoteFeatureFlags[flagName];
      if (
        isObject(flagValue) &&
        typeof flagValue.stage === 'number' &&
        flagValue.stage >= 1
      ) {
        prefixes.push(prefix);
      }
    }
    return prefixes;
  }

  /**
   * Handle remote feature flag changes: if the set of enabled chain prefixes
   * changed while connected, release every tracked chain, unsubscribe, then
   * resubscribe with the new prefixes. The next system notification restores
   * chains that are up.
   */
  async #handleFeatureFlagsStateChange(): Promise<void> {
    try {
      const { state } = this.#messenger.call(
        'BackendWebSocketService:getConnectionInfo',
      );
      if (state !== WebSocketState.CONNECTED) {
        // Not connected: the next connection will subscribe with fresh flags
        return;
      }

      await this.#unsubscribeFromAllAccountActivity();
      this.#publishTrackedChainsDown(
        'Feature flag change - Published tracked chains as down',
      );
      await this.#subscribeToSelectedAccount();
    } catch (error) {
      log('Feature flag change handling failed', { error });
    }
  }

  /**
   * Force WebSocket reconnection to clean up subscription state
   */
  async #forceReconnection(): Promise<void> {
    log('Forcing WebSocket reconnection to clean up subscription state');

    // Use the dedicated forceReconnection method which performs a controlled
    // disconnect-then-connect sequence to clean up subscription state
    await this.#messenger.call('BackendWebSocketService:forceReconnection');
  }

  // =============================================================================
  // Public Methods - Cleanup
  // =============================================================================

  /**
   * Destroy the service and clean up all resources
   * Optimized for fast cleanup during service destruction or mobile app termination
   */
  destroy(): void {
    // Cancel any pending batched status-change flush
    if (this.#statusChangeDebouncer.timer) {
      clearTimeout(this.#statusChangeDebouncer.timer);
      this.#statusChangeDebouncer.timer = null;
    }

    // Clean up system notification callback
    this.#messenger.call(
      'BackendWebSocketService:removeChannelCallback',
      `system-notifications.v1.${this.#options.subscriptionNamespace}`,
    );
  }
}
