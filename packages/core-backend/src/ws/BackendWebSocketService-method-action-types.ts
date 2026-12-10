/**
 * This file is auto generated.
 * Do not edit manually.
 */

import type { BackendWebSocketService } from './BackendWebSocketService.js';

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
export type BackendWebSocketServiceConnectAction = {
  type: `BackendWebSocketService:connect`;
  handler: BackendWebSocketService['connect'];
};

/**
 * Closes the WebSocket and cancels a queued reconnect.
 *
 * The timer is cleared before the early return. Lock, sign-out, and Basic
 * Functionality off all call this, including when the socket is already gone
 * and `onclose` will not run. `clearTimeout` has to run first: assigning
 * `#reconnectTimer` to null leaves the callback scheduled.
 */
export type BackendWebSocketServiceDisconnectAction = {
  type: `BackendWebSocketService:disconnect`;
  handler: BackendWebSocketService['disconnect'];
};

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
export type BackendWebSocketServiceForceReconnectionAction = {
  type: `BackendWebSocketService:forceReconnection`;
  handler: BackendWebSocketService['forceReconnection'];
};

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
export type BackendWebSocketServiceSendMessageAction = {
  type: `BackendWebSocketService:sendMessage`;
  handler: BackendWebSocketService['sendMessage'];
};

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
export type BackendWebSocketServiceSendRequestAction = {
  type: `BackendWebSocketService:sendRequest`;
  handler: BackendWebSocketService['sendRequest'];
};

/**
 * Gets current connection information
 *
 * @returns Current connection status and details
 */
export type BackendWebSocketServiceGetConnectionInfoAction = {
  type: `BackendWebSocketService:getConnectionInfo`;
  handler: BackendWebSocketService['getConnectionInfo'];
};

/**
 * Checks if a channel has a subscription
 *
 * @param channel - The channel name to check
 * @returns True if the channel has a subscription, false otherwise
 */
export type BackendWebSocketServiceChannelHasSubscriptionAction = {
  type: `BackendWebSocketService:channelHasSubscription`;
  handler: BackendWebSocketService['channelHasSubscription'];
};

/**
 * Finds all subscriptions that have channels starting with the specified prefix
 *
 * @param channelPrefix - The channel prefix to search for (e.g., "account-activity.v1")
 * @returns Array of subscription info for matching subscriptions
 */
export type BackendWebSocketServiceFindSubscriptionsByChannelPrefixAction = {
  type: `BackendWebSocketService:findSubscriptionsByChannelPrefix`;
  handler: BackendWebSocketService['findSubscriptionsByChannelPrefix'];
};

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
 * channelName: 'system-notifications.v1',
 * callback: (notification) => {
 * console.log('System notification:', notification.data);
 * }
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
export type BackendWebSocketServiceAddChannelCallbackAction = {
  type: `BackendWebSocketService:addChannelCallback`;
  handler: BackendWebSocketService['addChannelCallback'];
};

/**
 * Remove a channel callback
 *
 * @param channelName - The channel name returned from addChannelCallback
 * @returns True if callback was found and removed, false otherwise
 */
export type BackendWebSocketServiceRemoveChannelCallbackAction = {
  type: `BackendWebSocketService:removeChannelCallback`;
  handler: BackendWebSocketService['removeChannelCallback'];
};

/**
 * Get all registered channel callbacks (for debugging)
 *
 * @returns Array of all registered channel callbacks
 */
export type BackendWebSocketServiceGetChannelCallbacksAction = {
  type: `BackendWebSocketService:getChannelCallbacks`;
  handler: BackendWebSocketService['getChannelCallbacks'];
};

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
export type BackendWebSocketServiceAddChannelListenerAction = {
  type: `BackendWebSocketService:addChannelListener`;
  handler: BackendWebSocketService['addChannelListener'];
};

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
export type BackendWebSocketServiceSubscribeSharedAction = {
  type: `BackendWebSocketService:subscribeShared`;
  handler: BackendWebSocketService['subscribeShared'];
};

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
 * channels: ['account-activity.v1.eip155:0:0x1234...'],
 * callback: (notification) => {
 * this.handleAccountActivity(notification.data);
 * }
 * });
 *
 * // Later, clean up
 * await subscription.unsubscribe();
 * ```
 *
 * @see addChannelCallback for local callbacks without server-side subscription
 */
export type BackendWebSocketServiceSubscribeAction = {
  type: `BackendWebSocketService:subscribe`;
  handler: BackendWebSocketService['subscribe'];
};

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
export type BackendWebSocketServiceUnsubscribeChannelsAction = {
  type: `BackendWebSocketService:unsubscribeChannels`;
  handler: BackendWebSocketService['unsubscribeChannels'];
};

/**
 * Union of all BackendWebSocketService action types.
 */
export type BackendWebSocketServiceMethodActions =
  | BackendWebSocketServiceConnectAction
  | BackendWebSocketServiceDisconnectAction
  | BackendWebSocketServiceForceReconnectionAction
  | BackendWebSocketServiceSendMessageAction
  | BackendWebSocketServiceSendRequestAction
  | BackendWebSocketServiceGetConnectionInfoAction
  | BackendWebSocketServiceChannelHasSubscriptionAction
  | BackendWebSocketServiceFindSubscriptionsByChannelPrefixAction
  | BackendWebSocketServiceAddChannelCallbackAction
  | BackendWebSocketServiceRemoveChannelCallbackAction
  | BackendWebSocketServiceGetChannelCallbacksAction
  | BackendWebSocketServiceAddChannelListenerAction
  | BackendWebSocketServiceSubscribeSharedAction
  | BackendWebSocketServiceSubscribeAction
  | BackendWebSocketServiceUnsubscribeChannelsAction;
