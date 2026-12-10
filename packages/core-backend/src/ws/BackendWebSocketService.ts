import type { TraceCallback } from '@metamask/controller-utils';
import { ExponentialBackoff } from '@metamask/controller-utils';
import type {
  KeyringControllerLockEvent,
  KeyringControllerUnlockEvent,
} from '@metamask/keyring-controller';
import type { Messenger } from '@metamask/messenger';
import type { AuthenticationController } from '@metamask/profile-sync-controller';
import { getErrorMessage } from '@metamask/utils';
import { v4 as uuidV4 } from 'uuid';

import { projectLogger, createModuleLogger } from '../logger.js';
import type { BackendWebSocketServiceMethodActions } from './BackendWebSocketService-method-action-types.js';
import { ChannelSubscriptionManager } from './ChannelSubscriptionManager.js';

const SERVICE_NAME = 'BackendWebSocketService' as const;

const log = createModuleLogger(projectLogger, SERVICE_NAME);

// WebSocket close codes and reasons for internal operations
const MANUAL_DISCONNECT_CODE = 4999 as const;
const MANUAL_DISCONNECT_REASON = 'Internal: Manual disconnect' as const;
const FORCE_RECONNECT_CODE = 4998 as const;
const FORCE_RECONNECT_REASON = 'Internal: Force reconnect' as const;

const MESSENGER_EXPOSED_METHODS = [
  'connect',
  'disconnect',
  'forceReconnection',
  'sendMessage',
  'sendRequest',
  'subscribe',
  'subscribeShared',
  'unsubscribeChannels',
  'getConnectionInfo',
  'channelHasSubscription',
  'findSubscriptionsByChannelPrefix',
  'addChannelCallback',
  'removeChannelCallback',
  'getChannelCallbacks',
  'addChannelListener',
] as const;

/**
 * Gets human-readable close reason from RFC 6455 close code
 *
 * @param code - WebSocket close code
 * @returns Human-readable close reason
 */
export function getCloseReason(code: number): string {
  switch (code) {
    case 1000:
      return 'Normal Closure';
    case 1001:
      return 'Going Away';
    case 1002:
      return 'Protocol Error';
    case 1003:
      return 'Unsupported Data';
    case 1004:
      return 'Reserved';
    case 1005:
      return 'No Status Received';
    case 1006:
      return 'Abnormal Closure';
    case 1007:
      return 'Invalid frame payload data';
    case 1008:
      return 'Policy Violation';
    case 1009:
      return 'Message Too Big';
    case 1010:
      return 'Mandatory Extension';
    case 1011:
      return 'Internal Server Error';
    case 1012:
      return 'Service Restart';
    case 1013:
      return 'Try Again Later';
    case 1014:
      return 'Bad Gateway';
    case 1015:
      return 'TLS Handshake';
    default:
      if (code >= 3000 && code <= 3999) {
        return 'Library/Framework Error';
      }
      if (code >= 4000 && code <= 4999) {
        return 'Application Error';
      }
      return 'Unknown';
  }
}

/**
 * Thrown by `subscribe` when the gateway answered the subscribe request and
 * did not open the channels: it listed them as `failed`, or its response had
 * no subscription id.
 *
 * Every other `subscribe` rejection means the request did not complete (the
 * socket was not connected, it closed, the request timed out, or the send
 * failed), so the gateway never refused anything and the subscribe can be
 * tried again on the next connect.
 */
export class SubscriptionRefusedError extends Error {
  /** Channels the gateway listed as failed. Empty for a malformed response. */
  readonly failed: readonly string[];

  constructor(message: string, failed: readonly string[]) {
    super(message);
    // `name` stays 'Error' so `String(error)` reads as it did before this
    // class existed. Consumers publish that string.
    this.failed = failed;
  }
}

/**
 * WebSocket connection states
 */
export enum WebSocketState {
  CONNECTING = 'connecting',
  CONNECTED = 'connected',
  /** @deprecated This value is no longer used internally and will be removed in a future major release */
  DISCONNECTING = 'disconnecting',
  DISCONNECTED = 'disconnected',
  /** @deprecated TThis value is no longer used internally and will be removed in a future major release */
  ERROR = 'error',
}

/**
 * WebSocket event types
 */
export enum WebSocketEventType {
  CONNECTED = 'connected',
  DISCONNECTED = 'disconnected',
  MESSAGE = 'message',
  ERROR = 'error',
  RECONNECTING = 'reconnecting',
  RECONNECTED = 'reconnected',
}

/**
 * Configuration options for the WebSocket service
 */
export type BackendWebSocketServiceOptions = {
  /** The WebSocket URL to connect to */
  url: string;

  /** The messenger for inter-service communication */
  messenger: BackendWebSocketServiceMessenger;

  /** Connection timeout in milliseconds (default: 10000) */
  timeout?: number;

  /** Initial reconnection delay in milliseconds (default: 10000) */
  reconnectDelay?: number;

  /** Maximum reconnection delay in milliseconds (default: 60000) */
  maxReconnectDelay?: number;

  /** Request timeout in milliseconds (default: 30000) */
  requestTimeout?: number;

  /** Optional callback to determine if connection should be enabled (default: always enabled) */
  isEnabled?: () => boolean;

  /**
   * Getter for basic functionality (matches the "Basic functionality" setting).
   * When it returns true, the backend WebSocket may connect. When false, the
   * service does not connect or reconnect, and an open socket is closed.
   * Defaults to () => true when omitted.
   */
  isBasicFunctionality?: () => boolean;

  /**
   * Called by the service with an onChange callback. The consumer subscribes to
   * its basic-functionality source and invokes onChange when the value changes.
   * The service re-reads `isBasicFunctionality()` and connects or disconnects.
   * May return an unsubscribe function, which is called on destroy. Optional.
   */
  subscribeToBasicFunctionalityChange?: (
    onChange: () => void,
  ) => void | (() => void);

  /** Optional callback to trace performance of WebSocket operations (default: no-op) */
  traceFn?: TraceCallback;
};

/**
 * Client Request message
 * Used when client sends a request to the server
 */
export type ClientRequestMessage = {
  event: string;
  data: {
    requestId: string;
    channels?: string[];
    [key: string]: unknown;
  };
};

/**
 * Server Response message
 * Used when server responds to a client request
 */
export type ServerResponseMessage = {
  event: string;
  data: {
    requestId: string;
    subscriptionId?: string;
    succeeded?: string[];
    failed?: string[];
    [key: string]: unknown;
  };
};

/**
 * Server Notification message
 * Used when server sends unsolicited data to client
 * subscriptionId is optional for system-wide notifications
 */
export type ServerNotificationMessage = {
  event: string;
  subscriptionId?: string;
  channel: string;
  data: Record<string, unknown>;
  timestamp: number;
};

/**
 * Union type for all WebSocket messages
 */
export type WebSocketMessage =
  | ClientRequestMessage
  | ServerResponseMessage
  | ServerNotificationMessage;

/**
 * Channel-based callback configuration
 */
export type ChannelCallback = {
  /** Channel name to match (also serves as the unique identifier) */
  channelName: string;
  /** Callback function */
  callback: (notification: ServerNotificationMessage) => void;
};

/**
 * Unified WebSocket subscription object used for both internal storage and external API
 */
export type WebSocketSubscription = {
  /** The subscription ID from the server */
  subscriptionId: string;
  /** Channel names for this subscription */
  channels: string[];
  /** Channel type with version (e.g., 'account-activity.v1') extracted from first channel */
  channelType: string;
  /** Callback function for handling notifications (optional for external use) */
  callback?: (notification: ServerNotificationMessage) => void;
  /**
   * Channels the gateway refused on this subscribe. Empty when every requested
   * channel opened. Callers decide what to do with them.
   */
  failed?: string[];
  /**
   * Function to unsubscribe and clean up. Resolves with the channels the
   * gateway refused to close, which stay stored. The caller decides what to
   * do with them.
   */
  unsubscribe: (requestId?: string) => Promise<UnsubscribeResult>;
};

/**
 * Outcome of an unsubscribe the gateway acknowledged.
 */
export type UnsubscribeResult = {
  /** Channels the gateway refused to close. They stay stored locally. */
  failed: string[];
};

/**
 * One consumer's hold on a channel in the shared subscription registry,
 * returned by `subscribeShared`.
 */
export type SharedChannelSubscription = {
  /** The channel this hold is for. */
  channel: string;
  /**
   * Settles once, the first time the fate of the hold is known:
   * - Resolves when the channel is first open on the server.
   * - Stays pending while the hold is deferred, that is while the channel
   * is wanted but the socket could not open it yet. Do not block on it.
   * - Rejects with a `SubscriptionRefusedError` when the gateway refuses the
   * channel before it was ever open. The hold is then dropped.
   * - Rejects when the hold is released, or the service destroyed, before
   * the channel opened.
   *
   * The rejection is already handled, so it is safe to ignore.
   */
  ready: Promise<void>;
  /**
   * Release this hold and stop its callback. Safe to call at any time,
   * including before `ready` settles, and more than once. The channel is
   * closed on the server after a grace period once no holder is left.
   */
  unsubscribe: () => Promise<void>;
};

/**
 * A callback registered in the shared subscription registry.
 */
type ChannelListener = {
  /** Called for each notification that arrives on the channel. */
  callback: (notification: ServerNotificationMessage) => void;
  /** Called when the gateway refuses to restore the channel after a reconnect. */
  onError?: (error: string) => void;
  /**
   * Settles the `ready` promise of a `subscribeShared` hold. Present until
   * `ready` settles.
   */
  pendingReady?: { resolve: () => void; reject: (error: Error) => void };
  /** Releases a `subscribeShared` hold. */
  release?: () => Promise<void>;
};

/**
 * WebSocket connection info
 */
export type WebSocketConnectionInfo = {
  state: WebSocketState;
  url: string;
  reconnectAttempts: number;
  timeout: number;
  reconnectDelay: number;
  maxReconnectDelay: number;
  requestTimeout: number;
  connectedAt?: number;
};

// Action types for the messaging system - using generated method actions
export type BackendWebSocketServiceActions =
  BackendWebSocketServiceMethodActions;

type AllowedActions =
  AuthenticationController.AuthenticationControllerGetBearerTokenAction;

// Event types for WebSocket connection state changes
export type BackendWebSocketServiceConnectionStateChangedEvent = {
  type: 'BackendWebSocketService:connectionStateChanged';
  payload: [WebSocketConnectionInfo];
};

type AllowedEvents =
  | AuthenticationController.AuthenticationControllerStateChangeEvent
  | KeyringControllerLockEvent
  | KeyringControllerUnlockEvent;

export type BackendWebSocketServiceEvents =
  BackendWebSocketServiceConnectionStateChangedEvent;

export type BackendWebSocketServiceMessenger = Messenger<
  typeof SERVICE_NAME,
  BackendWebSocketServiceActions | AllowedActions,
  BackendWebSocketServiceEvents | AllowedEvents
>;

/**
 * WebSocket Service with automatic reconnection, session management and direct callback routing
 *
 * Connection Management:
 * - Automatically subscribes to AuthenticationController:stateChange (sign in/out)
 * - Automatically subscribes to KeyringController:lock/unlock events
 * - Idempotent connect() function safe for multiple rapid calls
 * - Auto-reconnects on unexpected disconnects (manualDisconnect = false)
 *
 * Platform Responsibilities:
 * - Call connect() when app opens/foregrounds
 * - Call disconnect() when app closes/backgrounds
 * - Provide isEnabled() callback (feature flag)
 * - Provide isBasicFunctionality() when Basic Functionality can be turned off
 * - Call destroy() on app termination
 *
 * Real-Time Performance Optimizations:
 * - Fast path message routing (zero allocations)
 * - Production mode removes try-catch overhead
 * - Optimized JSON parsing with fail-fast
 * - Direct callback routing bypasses event emitters
 * - Memory cleanup and resource management
 */
export class BackendWebSocketService {
  /**
   * The name of the service.
   */
  readonly name = SERVICE_NAME;

  readonly #messenger: BackendWebSocketServiceMessenger;

  readonly #options: Required<
    Pick<
      BackendWebSocketServiceOptions,
      | 'url'
      | 'timeout'
      | 'reconnectDelay'
      | 'maxReconnectDelay'
      | 'requestTimeout'
    >
  >;

  readonly #isEnabled: (() => boolean) | undefined;

  readonly #isBasicFunctionality: () => boolean;

  #unsubscribeBasicFunctionality: (() => void) | undefined;

  readonly #trace: TraceCallback;

  #ws: WebSocket | undefined;

  #state: WebSocketState = WebSocketState.DISCONNECTED;

  #reconnectAttempts = 0;

  #reconnectTimer: NodeJS.Timeout | null = null;

  #connectionTimeout: NodeJS.Timeout | null = null;

  #stableConnectionTimer: NodeJS.Timeout | null = null;

  // Track the current connection promise to handle concurrent connection attempts
  #connectionPromise: Promise<void> | null = null;

  readonly #pendingRequests = new Map<
    string,
    {
      resolve: (value: unknown) => void;
      reject: (error: Error) => void;
      timeout: NodeJS.Timeout;
    }
  >();

  #connectedAt: number = 0;

  // Simplified subscription storage (single flat map)
  // Key: subscription ID string (e.g., 'sub_abc123def456')
  // Value: WebSocketSubscription object with channels, callback and metadata
  readonly #subscriptions = new Map<string, WebSocketSubscription>();

  // Channel-based callback storage
  // Key: channel name (serves as unique identifier)
  // Value: ChannelCallback configuration
  readonly #channelCallbacks = new Map<string, ChannelCallback>();

  // Shared subscription registry: every callback for a channel, from both
  // `subscribeShared` and `addChannelListener`.
  // Key: the channel a notification arrives on
  readonly #channelListeners = new Map<string, Set<ChannelListener>>();

  // Shared subscription registry: reference counting, grace period, retries
  // and resubscribe-on-reconnect for the channels held through
  // `subscribeShared`. Created on first use.
  #sharedChannelManager: ChannelSubscriptionManager | undefined;

  // Backoff instance for reconnection delays (reset on stable connection)
  #backoff!: ReturnType<ExponentialBackoff<unknown>['next']>;

  // =============================================================================
  // 1. CONSTRUCTOR & INITIALIZATION
  // =============================================================================

  /**
   * Creates a new WebSocket service instance
   *
   * @param options - Configuration options for the WebSocket service
   */
  constructor(options: BackendWebSocketServiceOptions) {
    this.#messenger = options.messenger;
    this.#isEnabled = options.isEnabled;
    this.#isBasicFunctionality =
      options.isBasicFunctionality ?? ((): boolean => true);
    // Default to no-op trace function to keep core platform-agnostic
    this.#trace =
      options.traceFn ??
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (((_request: any, fn?: any) => fn?.()) as TraceCallback);

    this.#options = {
      url: options.url,
      timeout: options.timeout ?? 10000,
      reconnectDelay: options.reconnectDelay ?? 10000,
      maxReconnectDelay: options.maxReconnectDelay ?? 60000,
      requestTimeout: options.requestTimeout ?? 30000,
    };

    // Initialize backoff for reconnection delays
    this.#newBackoff();

    // Subscribe to authentication and keyring controller events
    this.#subscribeEvents();

    // Register action handlers using the method actions pattern
    this.#messenger.registerMethodActionHandlers(
      this,
      MESSENGER_EXPOSED_METHODS,
    );

    if (options.subscribeToBasicFunctionalityChange) {
      const unsubscribe = options.subscribeToBasicFunctionalityChange(() => {
        this.#handleBasicFunctionalityChange();
      });
      if (typeof unsubscribe === 'function') {
        this.#unsubscribeBasicFunctionality = unsubscribe;
      }
    }
  }

  /**
   * Whether a connection attempt is allowed.
   *
   * Both gates are required when provided: the product feature flag and the
   * user's Basic Functionality setting.
   *
   * @returns True when the socket may connect.
   */
  #isConnectionAllowed(): boolean {
    if (this.#isEnabled && !this.#isEnabled()) {
      return false;
    }
    return this.#isBasicFunctionality();
  }

  /**
   * Apply a Basic Functionality change. The getter is the source of truth.
   *
   * Turning the setting off uses the same `disconnect()` path as lock and
   * sign-out. `connect()` already refuses to open a socket while the setting
   * is off.
   */
  #handleBasicFunctionalityChange(): void {
    if (!this.#isBasicFunctionality()) {
      this.disconnect();
      return;
    }

    // eslint-disable-next-line @typescript-eslint/no-floating-promises
    this.connect();
  }

  /**
   * Setup event handling for authentication and wallet lock state
   *
   * Three event sources trigger connection/disconnection:
   * 1. AuthenticationController:stateChange (sign in/out)
   * 2. KeyringController:unlock (wallet unlocked)
   * 3. KeyringController:lock (wallet locked)
   *
   * All connect() calls are idempotent and validate all requirements.
   */
  #subscribeEvents(): void {
    // Subscribe to authentication state changes (sign in/out)
    this.#messenger.subscribe(
      'AuthenticationController:stateChange',
      (state: AuthenticationController.AuthenticationControllerState) => {
        if (state.isSignedIn) {
          // eslint-disable-next-line @typescript-eslint/no-floating-promises
          this.connect();
        } else {
          this.disconnect();
        }
      },
      (state) => ({ isSignedIn: state.isSignedIn }),
    );

    // Subscribe to wallet unlock event
    this.#messenger.subscribe('KeyringController:unlock', () => {
      // eslint-disable-next-line @typescript-eslint/no-floating-promises
      this.connect();
    });

    // Subscribe to wallet lock event
    this.#messenger.subscribe('KeyringController:lock', () => {
      this.disconnect();
    });
  }

  // =============================================================================
  // 2. PUBLIC API METHODS
  // =============================================================================

  /**
   * Establishes WebSocket connection with smart reconnection behavior
   *
   * Connection Requirements (all must be true):
   * 1. Feature enabled (isEnabled() = true)
   * 2. Basic functionality enabled (isBasicFunctionality() = true)
   * 3. Wallet unlocked (checked by getBearerToken)
   * 4. User signed in (checked by getBearerToken)
   *
   * Platform code should call this when app opens/foregrounds.
   * Automatically called on KeyringController:unlock event.
   *
   * @returns Promise that resolves when connection is established
   */
  async connect(): Promise<void> {
    // Feature flag and Basic Functionality must both allow the socket.
    // A closed gate does not open a socket. Closing an open socket is
    // disconnect(), which Basic Functionality off calls directly.
    if (!this.#isConnectionAllowed()) {
      return;
    }

    // If already connected, return immediately
    if (this.#state === WebSocketState.CONNECTED) {
      return;
    }

    // If already connecting, wait for the existing connection attempt to complete
    if (this.#connectionPromise) {
      await this.#connectionPromise;
      return;
    }

    // If a reconnect is already scheduled, defer to it to avoid bypassing exponential backoff
    // This prevents rapid loops when server accepts then immediately closes connections
    if (this.#reconnectTimer) {
      return;
    }

    // Create and store the connection promise IMMEDIATELY (before any async operations)
    // This ensures subsequent connect() calls will wait for this promise instead of creating new connections
    const connectionPromise = (async (): Promise<void> => {
      // Priority 2: Check authentication requirements (signed in)
      let bearerToken: string;
      try {
        const token = await this.#messenger.call(
          'AuthenticationController:getBearerToken',
        );
        if (!token) {
          throw new Error('Authentication required: user not signed in');
        }
        bearerToken = token;
      } catch (error) {
        log('Failed to check authentication requirements', { error });
        throw error;
      }

      // A gate may have closed while awaiting the token
      if (!this.#isConnectionAllowed()) {
        return;
      }

      // Establish the actual WebSocket connection
      await this.#establishConnection(bearerToken);
    })();
    this.#connectionPromise = connectionPromise;

    try {
      await connectionPromise;
    } catch {
      // Always schedule reconnect on any failure
      // Exponential backoff will prevent aggressive retries
      this.#scheduleReconnect();
    } finally {
      // Only clear the attempt this call owns. onclose nulls the field before
      // this runs, and a newer connect() may already have stored its promise.
      if (this.#connectionPromise === connectionPromise) {
        this.#connectionPromise = null;
      }
    }
  }

  /**
   * Closes the WebSocket and cancels a queued reconnect.
   *
   * The timer is cleared before the early return. Lock, sign-out, and Basic
   * Functionality off all call this, including when the socket is already gone
   * and `onclose` will not run. `clearTimeout` has to run first: assigning
   * `#reconnectTimer` to null leaves the callback scheduled.
   */
  disconnect(): void {
    if (this.#reconnectTimer) {
      clearTimeout(this.#reconnectTimer);
      this.#reconnectTimer = null;
    }

    if (this.#state === WebSocketState.DISCONNECTED || !this.#ws) {
      return;
    }

    this.#ws.close(MANUAL_DISCONNECT_CODE, MANUAL_DISCONNECT_REASON);

    log('WebSocket manually disconnected');
  }

  /**
   * Forces a WebSocket reconnection to clean up subscription state
   *
   * This method is useful when subscription state may be out of sync and needs to be reset.
   * It performs a controlled disconnect-then-reconnect sequence:
   * - Disconnects cleanly to trigger subscription cleanup
   * - Schedules reconnection with exponential backoff to prevent rapid loops
   * - All subscriptions will be cleaned up automatically on disconnect
   * - Channels held through `subscribeShared` are opened again for every
   * holder once the socket reconnects. Subscriptions created with `subscribe`
   * are not restored; their owners resubscribe on `connectionStateChanged`
   *
   * Use cases:
   * - Recovering from subscription/unsubscription issues
   * - Cleaning up orphaned subscriptions
   * - Forcing a fresh subscription state
   *
   * @returns Promise that resolves when disconnection is complete (reconnection is scheduled)
   */
  async forceReconnection(): Promise<void> {
    if (this.#state === WebSocketState.DISCONNECTED || !this.#ws) {
      log('WebSocket already disconnected, scheduling reconnect');
      this.#scheduleReconnect();
      return;
    }

    log('Forcing WebSocket reconnection to clean up subscription state');

    // This ensures ws.onclose will schedule a reconnect (not treat it as manual disconnect)
    this.#ws.close(FORCE_RECONNECT_CODE, FORCE_RECONNECT_REASON);
  }

  /**
   * Sends a message through the WebSocket (fire-and-forget, no response expected)
   *
   * This is a low-level method for sending messages without waiting for a response.
   * Most consumers should use `sendRequest()` instead, which handles request-response
   * correlation and provides proper error handling with timeouts.
   *
   * Use this method only when:
   * - You don't need a response from the server
   * - You're implementing custom message protocols
   * - You need fine-grained control over message timing
   *
   * @param message - The message to send
   * @throws Error if WebSocket is not connected or send fails
   *
   * @see sendRequest for request-response pattern with automatic correlation
   */
  sendMessage(message: ClientRequestMessage): void {
    if (this.#state !== WebSocketState.CONNECTED || !this.#ws) {
      throw new Error(`Cannot send message: WebSocket is ${this.#state}`);
    }

    try {
      this.#ws.send(JSON.stringify(message));
    } catch (error) {
      const errorMessage = getErrorMessage(error);
      this.#handleError(new Error(errorMessage));
      throw new Error(errorMessage);
    }
  }

  /**
   * Sends a request and waits for a correlated response (recommended for most use cases)
   *
   * This is the recommended high-level method for request-response communication.
   * It automatically handles:
   * - Request ID generation and correlation
   * - Response matching with timeout protection
   * - Automatic reconnection on timeout
   * - Proper cleanup of pending requests
   *
   * @param message - The request message (can include optional requestId for testing)
   * @returns Promise that resolves with the response data
   * @throws Error if WebSocket is not connected, request times out, or response indicates failure
   *
   * @see sendMessage for fire-and-forget messaging without response handling
   */
  async sendRequest<Type = ServerResponseMessage['data']>(
    message: Omit<ClientRequestMessage, 'data'> & {
      data?: Omit<ClientRequestMessage['data'], 'requestId'> & {
        requestId?: string;
      };
    },
  ): Promise<Type> {
    if (this.#state !== WebSocketState.CONNECTED) {
      throw new Error(`Cannot send request: WebSocket is ${this.#state}`);
    }

    // Use provided requestId if available, otherwise generate a new one
    const requestId = message.data?.requestId ?? uuidV4();
    const requestMessage: ClientRequestMessage = {
      event: message.event,
      data: {
        ...message.data,
        requestId, // Set after spread to ensure it's not overwritten by undefined
      },
    };

    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.#pendingRequests.delete(requestId);
        log('Request timeout - triggering reconnection', {
          timeout: this.#options.requestTimeout,
        });

        // Trigger reconnection on request timeout as it may indicate stale connection
        if (this.#state === WebSocketState.CONNECTED && this.#ws) {
          // Force close the current connection to trigger reconnection logic
          this.#ws.close(3000, 'Request timeout - forcing reconnect');
        }

        reject(
          new Error(`Request timeout after ${this.#options.requestTimeout}ms`),
        );
      }, this.#options.requestTimeout);

      // Store in pending requests for response correlation
      this.#pendingRequests.set(requestId, {
        resolve: resolve as (value: unknown) => void,
        reject,
        timeout,
      });

      // Send the request
      try {
        this.sendMessage(requestMessage);
      } catch (error) {
        this.#pendingRequests.delete(requestId);
        clearTimeout(timeout);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  /**
   * Gets current connection information
   *
   * @returns Current connection status and details
   */
  getConnectionInfo(): WebSocketConnectionInfo {
    return {
      state: this.#state,
      url: this.#options.url,
      timeout: this.#options.timeout,
      reconnectDelay: this.#options.reconnectDelay,
      maxReconnectDelay: this.#options.maxReconnectDelay,
      requestTimeout: this.#options.requestTimeout,
      reconnectAttempts: this.#reconnectAttempts,
      connectedAt: this.#connectedAt,
    };
  }

  /**
   * Checks if a channel has a subscription
   *
   * @param channel - The channel name to check
   * @returns True if the channel has a subscription, false otherwise
   */
  channelHasSubscription(channel: string): boolean {
    for (const subscription of this.#subscriptions.values()) {
      if (subscription.channels.includes(channel)) {
        return true;
      }
    }
    return false;
  }

  /**
   * Finds all subscriptions that have channels starting with the specified prefix
   *
   * @param channelPrefix - The channel prefix to search for (e.g., "account-activity.v1")
   * @returns Array of subscription info for matching subscriptions
   */
  findSubscriptionsByChannelPrefix(
    channelPrefix: string,
  ): WebSocketSubscription[] {
    const matchingSubscriptions: WebSocketSubscription[] = [];

    for (const [subscriptionId, subscription] of this.#subscriptions) {
      // Check if any channel in this subscription starts with the prefix
      const hasMatchingChannel = subscription.channels.some((channel) =>
        channel.startsWith(channelPrefix),
      );

      if (hasMatchingChannel) {
        matchingSubscriptions.push({
          subscriptionId,
          channels: subscription.channels,
          channelType: subscription.channelType,
          unsubscribe: subscription.unsubscribe,
        });
      }
    }

    return matchingSubscriptions;
  }

  /**
   * Register a callback for specific channels (local callback only, no server subscription)
   *
   * **Key Difference from `subscribe()`:**
   * - `addChannelCallback()`: Registers a local callback without creating a server-side subscription.
   * The callback triggers on ANY message matching the channel name, regardless of subscriptionId.
   * Useful for system-wide notifications or when you don't control the subscription lifecycle.
   *
   * - `subscribe()`: Creates a proper server-side subscription with a subscriptionId.
   * The callback only triggers for messages with the matching subscriptionId.
   * Includes proper lifecycle management (unsubscribe, automatic cleanup on disconnect).
   *
   * **When to use `addChannelCallback()`:**
   * - Listening to system-wide notifications (e.g., 'system-notifications.v1')
   * - Monitoring channels where subscriptions are managed elsewhere
   * - Debug/logging scenarios where you want to observe all channel messages
   *
   * **When to use `subscribe()` instead:**
   * - Creating new subscriptions that need server-side registration
   * - When you need proper cleanup via unsubscribe
   * - Most application use cases (recommended approach)
   *
   * @param options - Channel callback configuration
   * @param options.channelName - Channel name to match exactly
   * @param options.callback - Function to call when channel matches
   *
   * @example
   * ```typescript
   * // Listen to system notifications (no server subscription needed)
   * webSocketService.addChannelCallback({
   *   channelName: 'system-notifications.v1',
   *   callback: (notification) => {
   *     console.log('System notification:', notification.data);
   *   }
   * });
   *
   * // For account-specific subscriptions, use subscribe() instead:
   * // const sub = await webSocketService.subscribe({
   * //   channels: ['account-activity.v1.eip155:0:0x1234...'],
   * //   callback: (notification) => { ... }
   * // });
   * ```
   *
   * @see subscribe for creating proper server-side subscriptions with lifecycle management
   */
  addChannelCallback(options: {
    channelName: string;
    callback: (notification: ServerNotificationMessage) => void;
  }): void {
    const channelCallback: ChannelCallback = {
      channelName: options.channelName,
      callback: options.callback,
    };

    // Check if callback already exists for this channel
    if (this.#channelCallbacks.has(options.channelName)) {
      return;
    }

    this.#channelCallbacks.set(options.channelName, channelCallback);
  }

  /**
   * Remove a channel callback
   *
   * @param channelName - The channel name returned from addChannelCallback
   * @returns True if callback was found and removed, false otherwise
   */
  removeChannelCallback(channelName: string): boolean {
    return this.#channelCallbacks.delete(channelName);
  }

  /**
   * Get all registered channel callbacks (for debugging)
   *
   * @returns Array of all registered channel callbacks
   */
  getChannelCallbacks(): ChannelCallback[] {
    return Array.from(this.#channelCallbacks.values());
  }

  /**
   * Register a callback for a channel in the shared subscription registry,
   * without creating a server subscription.
   *
   * Unlike `addChannelCallback`, any number of consumers can listen to the
   * same channel, and each gets every notification whose `channel` matches,
   * whether or not the notification also belongs to a subscription. Use it for
   * channels the gateway delivers on without a subscription of their own, such
   * as `system-notifications.v1.<domain>` or a top level channel that carries
   * batches for per-asset subscriptions (for example `market-stats.v1`).
   *
   * @param options - Listener configuration
   * @param options.channelName - Channel name to match exactly
   * @param options.callback - Function to call for each matching notification
   * @returns A function that removes this listener. Calling it more than once
   * is a no-op.
   */
  addChannelListener(options: {
    channelName: string;
    callback: (notification: ServerNotificationMessage) => void;
  }): () => void {
    return this.#addChannelListener(options.channelName, {
      callback: options.callback,
    });
  }

  /**
   * Hold a channel through the shared subscription registry.
   *
   * Use this instead of `subscribe` when several consumers may want the same
   * channel, or when the subscription should survive a reconnect:
   * - The first holder opens the channel on the server. Later holders of the
   * same channel reuse that server subscription.
   * - Every holder has its own callback, called for each notification whose
   * `channel` equals the held channel. A domain that delivers batches on a
   * top level channel needs `addChannelListener` for that channel as well.
   * - The channel is closed on the server only after the last holder releases
   * it and a grace period passes. A holder that arrives during the grace
   * period reuses the open subscription.
   * - After a reconnect, including one caused by `forceReconnection`, every
   * channel that still has a holder is opened again.
   * - A hold stays wanted until it is released, even when the channel could
   * not be opened yet: the socket was not connected (wallet locked, signed
   * out, connecting), or the subscribe was interrupted by a disconnect or a
   * forced reconnection. Such a hold is deferred and the channel is opened on
   * the next connect.
   * - A hold can be released before `ready` settles. The release then waits
   * for the subscribe in flight, so the channel is closed on the server and
   * not left open with no holder. A deferred hold that is released is not
   * opened on the next connect.
   *
   * A gateway refusal is different from a deferral and is never retried in a
   * loop. The gateway answered the subscribe request and did not open the
   * channel, for example because of a per-session limit:
   * - A hold that was never open is dropped and `ready` rejects with a
   * `SubscriptionRefusedError`.
   * - A hold that was open before and is refused after a reconnect is kept.
   * `onError` is called, and the channel is tried once more on each later
   * reconnect.
   *
   * Do not hold a channel here that another consumer opens with `subscribe`.
   * The registry would reuse and later close that consumer's subscription.
   *
   * @param options - Hold configuration
   * @param options.channel - Fully-qualified channel name
   * @param options.channelType - Channel type with version (e.g.,
   * 'account-activity.v1') for tracing and monitoring. The holder that opens
   * the channel sets it.
   * @param options.callback - Handler for notifications on the channel
   * @param options.onError - Called when the gateway refuses to open a channel
   * again after a reconnect, for a hold that was open before. The hold is kept
   * and tried again on the next reconnect. Not called when the restore merely
   * did not complete; that is retried on the next connect without a report.
   * @returns The hold, with a `ready` promise and an `unsubscribe` function.
   * See `SharedChannelSubscription` for when `ready` settles.
   */
  subscribeShared(options: {
    channel: string;
    channelType: string;
    callback: (notification: ServerNotificationMessage) => void;
    onError?: (error: string) => void;
  }): SharedChannelSubscription {
    const { channel, channelType, callback, onError } = options;
    const manager = this.#getSharedChannelManager();

    const listener: ChannelListener = { callback, onError };
    const ready = new Promise<void>((resolve, reject) => {
      listener.pendingReady = { resolve, reject };
    });
    // The caller may never look at `ready`. Mark the rejection as handled so
    // it does not surface as an unhandled rejection.
    ready.catch(() => undefined);
    const removeListener = this.#addChannelListener(channel, listener);

    // Whether this hold has a reference in the manager to give back. A
    // deferred hold has one: the manager opens the channel on the next connect
    // and `onChannelOpen` settles `ready` then.
    const referenceHeld = manager.acquire(channel, { channelType }).then(
      (result) => {
        if (result === 'open') {
          this.#settleReady(listener);
        }
        return true;
      },
      (error: Error) => {
        removeListener();
        this.#settleReady(listener, error);
        return false;
      },
    );

    let released: Promise<void> | undefined;
    const release = async (): Promise<void> => {
      removeListener();
      this.#settleReady(
        listener,
        new Error(`Hold on ${channel} was released before the channel opened`),
      );
      // Wait for the subscribe in flight before giving the reference back, so
      // a subscribe that completes after this release is still closed.
      if (await referenceHeld) {
        await manager.unsubscribe(channel);
      }
    };
    listener.release = (): Promise<void> => {
      released ??= release();
      return released;
    };

    return { channel, ready, unsubscribe: listener.release };
  }

  /**
   * Destroy the service and clean up resources
   * Called when service is being destroyed or app is terminating
   */
  destroy(): void {
    this.#sharedChannelManager?.destroy();
    for (const listeners of this.#channelListeners.values()) {
      for (const listener of listeners) {
        this.#settleReady(
          listener,
          new Error('BackendWebSocketService was destroyed'),
        );
      }
    }
    this.#channelListeners.clear();

    this.#unsubscribeBasicFunctionality?.();
    this.#unsubscribeBasicFunctionality = undefined;

    // Always clear timers first to prevent reconnection attempts after destruction
    // This handles the case where destroy() is called while DISCONNECTED with a pending reconnect timer
    this.#clearTimers();

    // Reset reconnect attempts to prevent any future reconnection logic
    this.#reconnectAttempts = 0;

    // Disconnect the WebSocket if connected (will be no-op if already disconnected)
    this.disconnect();
  }

  /**
   * Create and manage a subscription with server-side registration (recommended for most use cases)
   *
   * This is the recommended subscription API for high-level services. It creates a proper
   * server-side subscription and routes notifications based on subscriptionId.
   *
   * **Key Features:**
   * - Creates server-side subscription with unique subscriptionId
   * - Callback triggered only for messages with matching subscriptionId
   * - Automatic lifecycle management (cleanup on disconnect)
   * - Includes unsubscribe method for proper cleanup
   * - Request-response pattern with error handling
   *
   * **When to use `subscribe()`:**
   * - Creating new subscriptions (account activity, price updates, etc.)
   * - When you need proper cleanup/unsubscribe functionality
   * - Most application use cases
   *
   * **When to use `addChannelCallback()` instead:**
   * - System-wide notifications without server-side subscription
   * - Observing channels managed elsewhere
   * - Debug/logging scenarios
   *
   * @param options - Subscription configuration
   * @param options.channels - Array of channel names to subscribe to
   * @param options.callback - Callback function for handling notifications
   * @param options.requestId - Optional request ID for testing (will generate UUID if not provided)
   * @param options.channelType - Channel type identifier
   * @returns Subscription for the channels the gateway accepted. `failed` lists
   * the channels it refused. A response that accepts nothing rejects.
   *
   * @example
   * ```typescript
   * // AccountActivityService usage
   * const subscription = await webSocketService.subscribe({
   *   channels: ['account-activity.v1.eip155:0:0x1234...'],
   *   callback: (notification) => {
   *     this.handleAccountActivity(notification.data);
   *   }
   * });
   *
   * // Later, clean up
   * await subscription.unsubscribe();
   * ```
   *
   * @see addChannelCallback for local callbacks without server-side subscription
   */
  async subscribe(options: {
    /** Channel names to subscribe to */
    channels: string[];
    /** Channel type with version (e.g., 'account-activity.v1') for tracing and monitoring */
    channelType: string;
    /** Handler for incoming notifications */
    callback: (notification: ServerNotificationMessage) => void;
    /** Optional request ID for testing (will generate UUID if not provided) */
    requestId?: string;
  }): Promise<WebSocketSubscription> {
    const { channels, channelType, callback, requestId } = options;

    if (this.#state !== WebSocketState.CONNECTED) {
      throw new Error(
        `Cannot create subscription(s) ${channels.join(', ')}: WebSocket is ${this.#state}`,
      );
    }

    // Send subscription request and wait for response
    const subscriptionResponse = await this.sendRequest({
      event: 'subscribe',
      data: { channels, requestId },
    });

    const succeeded = subscriptionResponse?.succeeded ?? [];
    const failed = subscriptionResponse?.failed ?? [];

    // From here on the gateway has answered, so a failure is a refusal and
    // not a request that did not complete.
    if (succeeded.length === 0) {
      throw new SubscriptionRefusedError(
        failed.length > 0
          ? `Request failed: ${failed.join(', ')}`
          : 'Invalid subscription response: missing subscription ID',
        failed,
      );
    }

    if (!subscriptionResponse?.subscriptionId) {
      throw new SubscriptionRefusedError(
        'Invalid subscription response: missing subscription ID',
        failed,
      );
    }

    const { subscriptionId } = subscriptionResponse;
    const stored = {
      subscriptionId,
      channels: [...succeeded],
      channelType,
      callback,
    };

    const unsubscribe = (
      unsubRequestId?: string,
    ): Promise<UnsubscribeResult> => {
      const current = this.#subscriptions.get(subscriptionId);
      return this.#unsubscribeChannels(
        subscriptionId,
        current?.channels ?? stored.channels,
        unsubRequestId,
      );
    };

    this.#subscriptions.set(subscriptionId, {
      ...stored,
      unsubscribe,
    });

    return {
      subscriptionId,
      channels: [...succeeded],
      channelType,
      failed,
      unsubscribe,
    };
  }

  /**
   * Remove these channels from the server.
   *
   * Channels stored on the same subscription go out in one unsubscribe frame.
   * A channel the server does not have is skipped. A refusal on one
   * subscription does not skip the others.
   *
   * Channels the gateway refuses are returned in `failed` and stay stored. The
   * caller decides whether to retry or give up. A request that fails outright,
   * or a reply that does not acknowledge the removal, rejects instead.
   *
   * @param channels - Fully-qualified channel names to close.
   * @returns The channels the gateway refused to close.
   */
  async unsubscribeChannels(
    channels: readonly string[],
  ): Promise<UnsubscribeResult> {
    const grouped = new Map<string, string[]>();
    for (const channel of channels) {
      for (const [subscriptionId, subscription] of this.#subscriptions) {
        if (!subscription.channels.includes(channel)) {
          continue;
        }
        const removing = grouped.get(subscriptionId);
        if (!removing) {
          grouped.set(subscriptionId, [channel]);
          continue;
        }
        if (!removing.includes(channel)) {
          removing.push(channel);
        }
      }
    }

    const failures: unknown[] = [];
    const failed: string[] = [];
    for (const [subscriptionId, removing] of grouped) {
      try {
        const result = await this.#unsubscribeChannels(
          subscriptionId,
          removing,
        );
        failed.push(...result.failed);
      } catch (error) {
        failures.push(error);
      }
    }
    if (failures.length === 1) {
      const [failure] = failures;
      throw failure instanceof Error ? failure : new Error(String(failure));
    }
    if (failures.length > 1) {
      throw new AggregateError(failures, 'unsubscribe failed');
    }
    return { failed };
  }

  /**
   * Unsubscribe specific channels from a stored subscription and drop them
   * locally when the gateway accepts the removal. Channels the gateway refuses
   * stay stored and are returned for the caller to handle.
   *
   * @param subscriptionId - Server subscription that owns the channels.
   * @param channelsToRemove - Channels to remove. Channels no longer stored are skipped.
   * @param requestId - Optional request id for the unsubscribe frame.
   * @returns The channels the gateway refused to close.
   */
  async #unsubscribeChannels(
    subscriptionId: string,
    channelsToRemove: readonly string[],
    requestId?: string,
  ): Promise<UnsubscribeResult> {
    const subscription = this.#subscriptions.get(subscriptionId);
    if (!subscription || channelsToRemove.length === 0) {
      return { failed: [] };
    }

    const removing = channelsToRemove.filter((channel) =>
      subscription.channels.includes(channel),
    );
    if (removing.length === 0) {
      return { failed: [] };
    }

    const response = await this.sendRequest({
      event: 'unsubscribe',
      data: {
        subscription: subscriptionId,
        channels: removing,
        requestId,
      },
    });
    // A reply without a `failed` list (for example an error payload) is not an
    // acknowledgement. Keep the channels locally so they stay tracked and can
    // be retried, rather than dropping them while the gateway still holds them.
    if (!Array.isArray(response?.failed)) {
      throw new Error(
        `Invalid unsubscribe response: missing failed list for ${removing.join(', ')}`,
      );
    }
    const refused = response.failed;
    const removed = removing.filter((channel) => !refused.includes(channel));
    subscription.channels = subscription.channels.filter(
      (channel) => !removed.includes(channel),
    );
    if (subscription.channels.length === 0) {
      this.#subscriptions.delete(subscriptionId);
    }
    return { failed: refused };
  }

  /**
   * Add a callback to the shared subscription registry.
   *
   * @param channel - The channel to listen on.
   * @param listener - The callback and its optional error handler.
   * @returns A function that removes the callback.
   */
  #addChannelListener(channel: string, listener: ChannelListener): () => void {
    let listeners = this.#channelListeners.get(channel);
    if (!listeners) {
      listeners = new Set();
      this.#channelListeners.set(channel, listeners);
    }
    listeners.add(listener);

    return (): void => {
      const current = this.#channelListeners.get(channel);
      if (!current?.delete(listener)) {
        return;
      }
      if (current.size === 0) {
        this.#channelListeners.delete(channel);
      }
    };
  }

  /**
   * Settle the `ready` promise of a `subscribeShared` hold, once.
   *
   * @param listener - The hold's registry entry.
   * @param error - Rejects `ready` with this error. Resolves it when omitted.
   */
  #settleReady(listener: ChannelListener, error?: Error): void {
    const pending = listener.pendingReady;
    if (!pending) {
      return;
    }
    listener.pendingReady = undefined;

    if (error === undefined) {
      pending.resolve();
      return;
    }
    pending.reject(error);
  }

  /**
   * Get the manager behind `subscribeShared`, creating it on first use.
   *
   * It is one `ChannelSubscriptionManager` for every consumer, driven through
   * this service's own messenger actions. It keeps the reference counts, the
   * grace period, the unsubscribe retries, the channels that could not be
   * opened yet and the resubscribe on reconnect. Notifications do not go
   * through it: `#notifyChannelListeners` delivers them by channel name.
   *
   * @returns The shared manager.
   */
  #getSharedChannelManager(): ChannelSubscriptionManager {
    this.#sharedChannelManager ??= new ChannelSubscriptionManager({
      messenger: this.#messenger,
      // Every `acquire` passes its own channel type.
      channelType: SERVICE_NAME,
      logPrefix: 'Shared',
      flushOtherChannelsOnSubscribe: false,
      keepUnopenedChannels: true,
      onMessage: (): void => undefined,
      onChannelOpen: (channel): void => {
        for (const listener of this.#channelListeners.get(channel) ?? []) {
          this.#settleReady(listener);
        }
      },
      onResubscribeError: (channel, error, { refused, cause }): void => {
        if (!refused) {
          // The request did not complete. The hold stays deferred and the
          // next connect tries again.
          return;
        }
        for (const listener of [
          ...(this.#channelListeners.get(channel) ?? []),
        ]) {
          if (listener.pendingReady && listener.release) {
            // Never open: a refusal ends the hold, like a refusal of the
            // first subscribe does.
            this.#settleReady(listener, cause as Error);
            // eslint-disable-next-line no-void
            void listener.release();
          } else {
            listener.onError?.(error);
          }
        }
      },
    });
    return this.#sharedChannelManager;
  }

  // =============================================================================
  // 3. CONNECTION MANAGEMENT (PRIVATE)
  // =============================================================================

  /**
   * Builds an authenticated WebSocket URL with bearer token as query parameter.
   * Uses query parameter for WebSocket authentication since native WebSocket
   * doesn't support custom headers during handshake.
   *
   * @param bearerToken - The bearer token to use for authentication
   * @returns The authenticated WebSocket URL
   */
  #buildAuthenticatedUrl(bearerToken: string): string {
    const baseUrl = this.#options.url;

    // Add token as query parameter to the WebSocket URL
    const url = new URL(baseUrl);
    url.searchParams.set('token', bearerToken);

    return url.toString();
  }

  /**
   * Establishes the actual WebSocket connection
   *
   * @param bearerToken - The bearer token to use for authentication
   * @returns Promise that resolves when connection is established
   */
  async #establishConnection(bearerToken: string): Promise<void> {
    const wsUrl = this.#buildAuthenticatedUrl(bearerToken);

    // Transition to CONNECTING state before creating WebSocket
    this.#setState(WebSocketState.CONNECTING);
    return this.#trace(
      {
        name: `${SERVICE_NAME} Connection`,
        data: {
          reconnectAttempt: this.#reconnectAttempts,
        },
        tags: {
          service: SERVICE_NAME,
        },
      },
      () => {
        return new Promise<void>((resolve, reject) => {
          // eslint-disable-next-line no-restricted-globals
          const ws = new WebSocket(wsUrl);
          this.#connectionTimeout = setTimeout(() => {
            log('WebSocket connection timeout - forcing close', {
              timeout: this.#options.timeout,
            });
            // Close the WebSocket - onclose will handle rejection and state change
            ws.close();
          }, this.#options.timeout);

          ws.onopen = (): void => {
            if (this.#connectionTimeout) {
              clearTimeout(this.#connectionTimeout);
              this.#connectionTimeout = null;
            }

            this.#ws = ws;
            this.#setState(WebSocketState.CONNECTED);
            this.#connectedAt = Date.now();

            // Basic Functionality may have turned off during the handshake
            if (!this.#isBasicFunctionality()) {
              this.disconnect();
              resolve();
              return;
            }

            // Only reset after connection stays stable for a period (10 seconds)
            // This prevents rapid reconnect loops when server accepts then immediately closes
            this.#stableConnectionTimer = setTimeout(() => {
              this.#stableConnectionTimer = null;
              this.#reconnectAttempts = 0;
              // Create new backoff sequence for fresh start on next disconnect
              this.#newBackoff();
              log('Connection stable - reset reconnect attempts and backoff');
            }, 10000);

            resolve();
          };

          ws.onclose = (event: CloseEvent): void => {
            log('WebSocket onclose event triggered', {
              code: event.code,
              reason: event.reason || getCloseReason(event.code),
              wasClean: event.wasClean,
            });

            // Guard against duplicate close events
            if (this.#state === WebSocketState.DISCONNECTED) {
              return;
            }

            const isManualDisconnect =
              event.code === MANUAL_DISCONNECT_CODE &&
              event.reason === MANUAL_DISCONNECT_REASON;

            // If connection hasn't been established yet, handle the connection promise
            if (this.#state === WebSocketState.CONNECTING) {
              if (isManualDisconnect) {
                // Manual disconnect during connection - resolve to prevent reconnection
                resolve();
              } else {
                // Failed connection attempt - reject to trigger reconnection
                reject(
                  new Error(
                    `WebSocket connection closed during connection: ${event.code} ${event.reason}`,
                  ),
                );
              }
            }

            // Calculate connection duration before we clear state (only if we were connected)
            const connectionDurationMs =
              this.#connectedAt > 0 ? Date.now() - this.#connectedAt : 0;

            // Clear all timers
            this.#clearTimers();

            // Clear WebSocket reference to allow garbage collection
            this.#ws = undefined;

            // Clear connection tracking
            this.#connectionPromise = null;
            this.#connectedAt = 0;

            this.#clearPendingRequests(
              new Error(
                `WebSocket connection closed: ${event.code} ${event.reason || getCloseReason(event.code)}`,
              ),
            );
            this.#clearSubscriptions();

            // Update state to disconnected
            this.#setState(WebSocketState.DISCONNECTED);

            // Check if this was a manual disconnect
            if (isManualDisconnect) {
              // Manual disconnect - reset attempts and don't reconnect
              this.#reconnectAttempts = 0;
            } else {
              // Unexpected disconnect - schedule reconnection
              this.#scheduleReconnect();
            }

            // eslint-disable-next-line @typescript-eslint/no-floating-promises
            this.#trace({
              name: `${SERVICE_NAME} Disconnection`,
              data: {
                code: event.code,
                reason: event.reason || getCloseReason(event.code),
                wasClean: event.wasClean,
                reconnectAttempts: this.#reconnectAttempts,
                ...(connectionDurationMs > 0 && {
                  connectionDuration_ms: connectionDurationMs,
                }),
              },
              tags: {
                service: SERVICE_NAME,
              },
            });
          };

          // Set up message handler immediately - no need to wait for connection
          ws.onmessage = (event: MessageEvent): void => {
            try {
              const rawData =
                typeof event.data === 'string'
                  ? event.data
                  : String(event.data);
              this.#handleMessage(this.#parseMessage(rawData));
            } catch {
              // Silently ignore invalid JSON messages
            }
          };
        });
      },
    );
  }

  // =============================================================================
  // 4. MESSAGE HANDLING (PRIVATE)
  // =============================================================================

  /**
   * Handles incoming WebSocket messages
   *
   * @param message - The WebSocket message to handle
   */
  #handleMessage(message: WebSocketMessage): void {
    if (this.#isServerResponse(message)) {
      this.#handleServerResponse(message);
      return;
    }

    if (this.#isChannelMessage(message)) {
      this.#notifyChannelListeners(message);
    }

    if (
      this.#isSubscriptionNotification(message) &&
      this.#handleSubscriptionNotification(message)
    ) {
      return;
    }

    if (this.#isChannelMessage(message)) {
      this.#handleChannelMessage(message);
    }
  }

  /**
   * Checks if a message is a server response (correlated with client requests)
   *
   * @param message - The message to check
   * @returns True if the message is a server response
   */
  #isServerResponse(
    message: WebSocketMessage,
  ): message is ServerResponseMessage {
    return (
      'data' in message &&
      message.data &&
      typeof message.data === 'object' &&
      'requestId' in message.data
    );
  }

  /**
   * Checks if a message is a subscription notification (has subscriptionId)
   *
   * @param message - The message to check
   * @returns True if the message is a subscription notification with subscriptionId
   */
  #isSubscriptionNotification(
    message: WebSocketMessage,
  ): message is ServerNotificationMessage {
    return 'subscriptionId' in message;
  }

  /**
   * Checks if a message has a channel property (system or subscription notification)
   *
   * @param message - The message to check
   * @returns True if the message has a channel property
   */
  #isChannelMessage(
    message: WebSocketMessage,
  ): message is ServerNotificationMessage {
    return 'channel' in message;
  }

  /**
   * Handles server response messages (correlated with client requests)
   *
   * @param message - The server response message to handle
   */
  #handleServerResponse(message: ServerResponseMessage): void {
    const { requestId } = message.data;

    const request = this.#pendingRequests.get(requestId);
    if (!request) {
      return;
    }

    this.#pendingRequests.delete(requestId);
    clearTimeout(request.timeout);

    // `failed` names channels the gateway refused on a response it otherwise
    // accepted. Subscribe and unsubscribe keep the rest. Rejecting here would
    // drop every channel in a market-stats batch when one asset is refused.
    request.resolve(message.data);
  }

  /**
   * Handles messages with channel properties by triggering channel callbacks
   *
   * @param message - The message with channel property to handle
   */
  #handleChannelMessage(message: ServerNotificationMessage): void {
    this.#channelCallbacks.get(message.channel)?.callback(message);
  }

  /**
   * Delivers a notification to every shared registry callback for its channel.
   *
   * A callback that throws does not stop the others.
   *
   * @param message - The notification to deliver
   */
  #notifyChannelListeners(message: ServerNotificationMessage): void {
    const listeners = this.#channelListeners.get(message.channel);
    if (!listeners) {
      return;
    }

    for (const listener of [...listeners]) {
      try {
        listener.callback(message);
      } catch (error) {
        log('Channel listener threw', { channel: message.channel, error });
      }
    }
  }

  /**
   * Handles server notifications with subscription IDs
   *
   * @param message - The server notification message to handle
   * @returns True if the message was handled, false if it should fall through to channel handling
   */
  #handleSubscriptionNotification(message: ServerNotificationMessage): boolean {
    const { subscriptionId, timestamp, channel } = message;

    // Only handle if subscriptionId is defined and not null (allows "0" as valid ID)
    if (subscriptionId === null || subscriptionId === undefined) {
      return false;
    }

    const subscription = this.#subscriptions.get(subscriptionId);
    if (!subscription?.callback) {
      return false;
    }

    // Calculate notification latency: time from server sent to client received
    const receivedAt = Date.now();
    const latency = receivedAt - timestamp;

    // Trace notification processing with latency data
    // Use stored channelType instead of parsing each time
    // Promise result intentionally not awaited
    // eslint-disable-next-line @typescript-eslint/no-floating-promises
    this.#trace(
      {
        name: `${SERVICE_NAME} Notification`,
        data: {
          channel,
          latency_ms: latency,
          subscriptionId,
        },
        tags: {
          service: SERVICE_NAME,
          notification_type: subscription.channelType,
        },
      },
      () => {
        subscription.callback?.(message);
      },
    );
    return true;
  }

  /**
   * Parse WebSocket message data
   *
   * @param data - The raw message data to parse
   * @returns Parsed message
   */
  #parseMessage(data: string): WebSocketMessage {
    return JSON.parse(data);
  }

  // =============================================================================
  // 5. EVENT HANDLERS (PRIVATE)
  // =============================================================================

  /**
   * Handles WebSocket errors
   *
   * @param _error - Error that occurred (unused)
   */
  #handleError(_error: Error): void {
    // Placeholder for future error handling logic
  }

  // =============================================================================
  // 6. STATE MANAGEMENT (PRIVATE)
  // =============================================================================

  /**
   * Schedules a connection attempt with exponential backoff and jitter
   *
   * This method is used for automatic reconnection with Cockatiel's exponential backoff:
   * - Prevents duplicate reconnection timers (idempotent)
   * - Applies exponential backoff with jitter based on previous failures
   * - Jitter uses decorrelated formula to prevent thundering herd problem
   * - Used ONLY for automatic retries, not user-initiated actions
   *
   * Call this from:
   * - connect() catch block (on connection failure)
   * - ws.onclose handler (on unexpected disconnect)
   *
   * For user-initiated actions (sign in, unlock), call connect() directly instead.
   *
   * If a reconnect is already scheduled, this is a no-op to prevent:
   * - Orphaned timers (memory leak)
   * - Inflated reconnect attempts counter
   * - Prematurely long delays
   */
  #scheduleReconnect(): void {
    // If a reconnect is already scheduled, don't schedule another one
    if (this.#reconnectTimer) {
      return;
    }

    // Increment attempts BEFORE calculating delay so backoff grows properly
    this.#reconnectAttempts += 1;

    // Use Cockatiel's exponential backoff to get delay with jitter
    const delay = this.#backoff.duration;

    // Progress to next backoff state for future reconnect attempts
    // Pass attempt number as context (though ExponentialBackoff doesn't use it)
    this.#backoff = this.#backoff.next({ attempt: this.#reconnectAttempts });

    log('Scheduling reconnect', {
      attempt: this.#reconnectAttempts,
      delay_ms: delay,
    });

    this.#reconnectTimer = setTimeout(() => {
      // Null the timer before connect(). connect() returns early while a
      // timer id is still set, including when a gate is closed.
      this.#reconnectTimer = null;

      // eslint-disable-next-line @typescript-eslint/no-floating-promises
      this.connect();
    }, delay);
  }

  /**
   * Creates a new exponential backoff sequence
   */
  #newBackoff(): void {
    this.#backoff = new ExponentialBackoff({
      initialDelay: this.#options.reconnectDelay,
      maxDelay: this.#options.maxReconnectDelay,
    }).next();
  }

  #clearTimers(): void {
    if (this.#reconnectTimer) {
      clearTimeout(this.#reconnectTimer);
      this.#reconnectTimer = null;
    }
    if (this.#connectionTimeout) {
      clearTimeout(this.#connectionTimeout);
      this.#connectionTimeout = null;
    }
    if (this.#stableConnectionTimer) {
      clearTimeout(this.#stableConnectionTimer);
      this.#stableConnectionTimer = null;
    }
  }

  /**
   * Clears all pending requests and rejects them with the given error
   *
   * @param error - Error to reject with
   */
  #clearPendingRequests(error: Error): void {
    for (const [, request] of this.#pendingRequests) {
      clearTimeout(request.timeout);
      request.reject(error);
    }
    this.#pendingRequests.clear();
  }

  /**
   * Clears all active subscriptions
   */
  #clearSubscriptions(): void {
    this.#subscriptions.clear();
  }

  /**
   * Sets the connection state and emits state change events
   *
   * @param newState - The new WebSocket state
   */
  #setState(newState: WebSocketState): void {
    const oldState = this.#state;
    this.#state = newState;

    if (oldState !== newState) {
      // Publish connection state change event
      // Messenger handles listener errors internally, no need for try-catch
      this.#messenger.publish(
        'BackendWebSocketService:connectionStateChanged',
        this.getConnectionInfo(),
      );
    }
  }
}
