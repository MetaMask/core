/**
 * This file is auto generated.
 * Do not edit manually.
 */

import type { PerpsController } from './PerpsController.js';

/**
 * Read cached market data for the currently active provider (or aggregated).
 * Returns null when no valid cache exists or when cache has expired.
 *
 * @param options - Optional settings.
 * @param options.skipTTL - When true, bypass the 5-minute TTL check.
 * Used during initial render so disk-hydrated structural data (with
 * placeholder prices) is returned regardless of age.
 * @returns The cached market data array, or null if no valid cache.
 */
export type PerpsControllerGetCachedMarketDataForActiveProviderAction = {
  type: `PerpsController:getCachedMarketDataForActiveProvider`;
  handler: PerpsController['getCachedMarketDataForActiveProvider'];
};

/**
 * Read cached user data for the currently active provider (or aggregated).
 * Returns null when no valid cache exists, cache has expired, or address
 * does not match the currently selected EVM account.
 *
 * @param options - Optional settings.
 * @param options.skipTTL - When true, bypass the 60s staleness check.
 * Used during initial render so disk-hydrated user data (positions/orders)
 * is returned regardless of age, avoiding a skeleton flash.
 * @returns The cached user data, or null if no valid cache.
 */
export type PerpsControllerGetCachedUserDataForActiveProviderAction = {
  type: `PerpsController:getCachedUserDataForActiveProvider`;
  handler: PerpsController['getCachedUserDataForActiveProvider'];
};

/**
 * Fetch, validate, and atomically cache a complete user-data snapshot.
 * This remains callable after mount so consumers can seed their live channel
 * from one coherent positions/orders/account result.
 *
 * @returns The accepted user-data snapshot.
 */
export type PerpsControllerGetUserDataSnapshotAction = {
  type: `PerpsController:getUserDataSnapshot`;
  handler: PerpsController['getUserDataSnapshot'];
};

/**
 * Initialize the PerpsController providers
 * Must be called before using any other methods
 * Prevents double initialization with promise caching
 *
 * @returns A promise that resolves when the operation completes.
 */
export type PerpsControllerInitAction = {
  type: `PerpsController:init`;
  handler: PerpsController['init'];
};

/**
 * Get the currently active provider.
 * In aggregated mode, returns AggregatedPerpsProvider which routes to underlying providers.
 * In single provider mode, returns HyperLiquidProvider directly.
 *
 * @returns The active provider (aggregated wrapper or direct provider based on mode)
 * @throws Error if provider is not initialized or reinitializing
 */
export type PerpsControllerGetActiveProviderAction = {
  type: `PerpsController:getActiveProvider`;
  handler: PerpsController['getActiveProvider'];
};

/**
 * Return whether the selected account can submit actions through the active
 * provider route. Providers without an account-support check remain
 * supported for backward compatibility.
 *
 * @param params - Optional provider route.
 * @returns The provider-owned account support result.
 */
export type PerpsControllerGetAccountSupportAction = {
  type: `PerpsController:getAccountSupport`;
  handler: PerpsController['getAccountSupport'];
};

/**
 * Check the selected wallet’s venue registration once, without signing.
 *
 * The named ID resolves against the provider registry, so a caller can ask
 * about a venue that is registered but not active. Unknown IDs and known
 * but unregistered venues reject with `PROVIDER_NOT_FOUND`; provider
 * errors propagate rather than reporting the wallet as unregistered.
 *
 * @param params - Explicit provider route.
 * @returns Registration status and the account index when the venue has one.
 */
export type PerpsControllerGetExchangeAccountStatusAction = {
  type: `PerpsController:getExchangeAccountStatus`;
  handler: PerpsController['getExchangeAccountStatus'];
};

/**
 * Refresh the venue balance and registration after a deposit or withdrawal
 * settles, or retry a failed snapshot read.
 *
 * @param params - Explicit provider route.
 * @returns Whether this refresh confirmed a fresh balance and registration,
 * failed, or was superseded by a context change or newer update.
 */
export type PerpsControllerRefreshVenueAccountAction = {
  type: `PerpsController:refreshVenueAccount`;
  handler: PerpsController['refreshVenueAccount'];
};

/**
 * Report the venue a withdrawal will sign on, using the same provider
 * resolution and the same refusal as `withdraw`.
 *
 * While several venues are registered, a withdrawal without an explicit
 * venue is refused with `PROVIDER_ROUTE_REQUIRED` rather than falling back
 * to the routing default. This query reports that refusal as a
 * `route_required` result instead of throwing, so callers cannot mistake it
 * for a provider error or fail open around it. An explicit route that names
 * an unknown venue, or that conflicts with the active direct provider,
 * still throws `PROVIDER_NOT_FOUND`, matching `getAccountSupport`.
 *
 * Note that a no-argument `getAccountSupport` read routes through the
 * routing default even when `withdraw` would refuse; use this method to
 * learn which venue a withdrawal would actually use.
 *
 * @param params - Optional provider route, matching the route `withdraw` accepts.
 * @returns The resolved venue, or the route-required refusal.
 */
export type PerpsControllerResolveWithdrawalRouteAction = {
  type: `PerpsController:resolveWithdrawalRoute`;
  handler: PerpsController['resolveWithdrawalRoute'];
};

/**
 * Get the currently active provider, returning null if not available
 * Use this method when the caller can gracefully handle a missing provider
 * (e.g., UI components during initialization or reconnection)
 *
 * @returns The active provider, or null if not initialized/reinitializing
 */
export type PerpsControllerGetActiveProviderOrNullAction = {
  type: `PerpsController:getActiveProviderOrNull`;
  handler: PerpsController['getActiveProviderOrNull'];
};

/**
 * Get order capabilities through the active provider route used by order
 * placement. The query waits for in-flight initialization and reports an
 * explicit unavailable status when no provider route can answer reliably.
 *
 * @param params - Market and optional provider route.
 * @returns Provider-owned order capabilities.
 */
export type PerpsControllerGetOrderCapabilitiesAction = {
  type: `PerpsController:getOrderCapabilities`;
  handler: PerpsController['getOrderCapabilities'];
};

/**
 * Get the margin mode the market is currently locked to by an open
 * position or resting order, through the active provider route used by
 * order placement. Never throws; failures report an unavailable status.
 *
 * @param params - Market and optional provider route.
 * @returns The provider-reported margin-mode lock.
 */
export type PerpsControllerGetMarginModeLockAction = {
  type: `PerpsController:getMarginModeLock`;
  handler: PerpsController['getMarginModeLock'];
};

/**
 * Get how much margin an isolated position can take in (`maxAdd`, what the
 * venue's isolated margin update accepts) and release (`maxRemove`),
 * through the active provider route used by order placement. Never throws;
 * failures report an unavailable status.
 *
 * @param params - Market and optional provider route.
 * @returns The limits, or a typed unavailable result.
 */
export type PerpsControllerGetMarginAdjustmentLimitsAction = {
  type: `PerpsController:getMarginAdjustmentLimits`;
  handler: PerpsController['getMarginAdjustmentLimits'];
};

/**
 * Get venue metadata (margin tiers, delisted, max leverage, isolated-only)
 * for one market, or for every market when `symbol` is omitted. Reads the
 * provider's own market list, which Hyperliquid builds from its session
 * `meta` cache, never a Terminal snapshot. In aggregated mode it reads one
 * venue: `providerId`, else the default provider.
 *
 * @param params - Optional market and provider route.
 * @returns One market's metadata when `symbol` is set, otherwise a list.
 * @throws `MARKET_NOT_FOUND` when no market has that symbol,
 * `PROVIDER_NOT_FOUND` when the route conflicts with the active provider or
 * names an unregistered venue, or the venue's error when its read fails.
 */
export type PerpsControllerGetMarketMetaAction = {
  type: `PerpsController:getMarketMeta`;
  handler: PerpsController['getMarketMeta'];
};

/**
 * Stream every market's metadata (margin tiers, delisting, max leverage,
 * Cross support) from the routed venue. The callback receives the current
 * list at once, from the provider's session cache, then a new list when the
 * venue's own stream shows that its markets changed (a listing or a
 * delisting) and after a reconnect. There is no timer, and nothing has to be
 * preloaded. A failed read goes to `onError`, leaves the last list current
 * and is retried with a bounded backoff; an empty list is never reported for
 * a failure. In aggregated mode an unrouted stream moves to a new default
 * provider.
 *
 * @param params - Optional provider route, callback and error handler.
 * @returns Cleanup function.
 */
export type PerpsControllerSubscribeToMarketMetaAction = {
  type: `PerpsController:subscribeToMarketMeta`;
  handler: PerpsController['subscribeToMarketMeta'];
};

/**
 * Stream an isolated position's margin adjustment limits from the routed
 * provider's live account and position streams, with no venue reads. The
 * callback receives the current limits at once, then each change: the
 * same result `getMarginAdjustmentLimits` returns. A provider without the
 * stream, or a route that conflicts with the active provider, reports
 * `unavailable`/`provider` once.
 *
 * @param params - Market, optional route, callback and error handler.
 * @returns Cleanup function.
 */
export type PerpsControllerSubscribeToMarginAdjustmentLimitsAction = {
  type: `PerpsController:subscribeToMarginAdjustmentLimits`;
  handler: PerpsController['subscribeToMarginAdjustmentLimits'];
};

/**
 * Stream the routed provider's WebSocket keepalive round trip, in whole
 * milliseconds. The callback receives the last measurement at once when
 * there is one, then each new one, at the keepalive's own cadence. A
 * provider without a keepalive measurement never calls back.
 *
 * @param params - Optional provider route, callback and error handler.
 * @returns Cleanup function.
 */
export type PerpsControllerSubscribeToConnectionLatencyAction = {
  type: `PerpsController:subscribeToConnectionLatency`;
  handler: PerpsController['subscribeToConnectionLatency'];
};

/**
 * Stream a market's post-discount fee rates for the selected account: the
 * `calculateFees` results for a taker and a maker fill, for `amount` when
 * given. The callback receives one read at once, then a new read only on
 * events: one of the account's own fills (its volume tier can change), an
 * account switch, a default provider change in aggregated mode, a Rewards
 * change (`rewards.subscribeToPerpsFeeChanges`), the expiry of a trading fee
 * grant, and `invalidateSubscriptionBenefits`. There is no repeating timer.
 * A failed read goes to `onError`, leaves the last rates current and is
 * retried with a bounded backoff; an unchanged read is not delivered.
 *
 * `calculateFees` prices the selected account only, so the stream takes no
 * account.
 *
 * @param params - Market, optional order type, amount and route, callback
 * and error handler.
 * @returns Cleanup function.
 */
export type PerpsControllerSubscribeToFeeRatesAction = {
  type: `PerpsController:subscribeToFeeRates`;
  handler: PerpsController['subscribeToFeeRates'];
};

/**
 * Report whether the selected (or given) account's trading agent is valid
 * for the routed venue (`PerpsTradingAgentValidity`). The callback receives
 * one read at once, then a new value on events only: an agent set or
 * cleared (`setAgentSigner`, `clearAgentSigners`), a venue rejection of the
 * agent, an account switch, and the agent's `validUntil` expiry, a single
 * timeout at that deadline. A venue without an agent step reports
 * `not_required`.
 *
 * @param params - Optional account and route, callback and error handler.
 * @returns Cleanup function.
 */
export type PerpsControllerSubscribeToTradingAgentValidityAction = {
  type: `PerpsController:subscribeToTradingAgentValidity`;
  handler: PerpsController['subscribeToTradingAgentValidity'];
};

/**
 * Build a Scale price ladder using the active provider's venue rules.
 *
 * @param params - Market, ladder bounds, count, optional sizing and explicit route.
 * @returns Provider-normalized prices with sizingPreview when supported, or a typed unavailable result.
 * @throws When bounds or sizing violate the provider's venue rules.
 */
export type PerpsControllerGetScalePriceLadderAction = {
  type: `PerpsController:getScalePriceLadder`;
  handler: PerpsController['getScalePriceLadder'];
};

/**
 * Place a new order
 * Thin delegation to TradingService
 *
 * @param params - The operation parameters.
 * @returns The order result with order ID and status.
 */
export type PerpsControllerPlaceOrderAction = {
  type: `PerpsController:placeOrder`;
  handler: PerpsController['placeOrder'];
};

/**
 * Edit an existing order
 * Thin delegation to TradingService
 *
 * @param params - The operation parameters.
 * @returns The updated order result with order ID and status.
 */
export type PerpsControllerEditOrderAction = {
  type: `PerpsController:editOrder`;
  handler: PerpsController['editOrder'];
};

/**
 * Cancel an existing order
 *
 * @param params - The operation parameters.
 * @returns The cancellation result with status.
 */
export type PerpsControllerCancelOrderAction = {
  type: `PerpsController:cancelOrder`;
  handler: PerpsController['cancelOrder'];
};

/**
 * Read venue-backed TWAP lifecycle records through the active provider.
 * Providers without native TWAP history return an empty list.
 *
 * @returns Current and terminal TWAP schedules with slice fills.
 */
export type PerpsControllerGetTwapOrdersAction = {
  type: `PerpsController:getTwapOrders`;
  handler: PerpsController['getTwapOrders'];
};

/**
 * Read the active provider's retained Chase lifecycle snapshots.
 * Providers without an emulated Chase implementation return an empty list.
 *
 * @returns Current Chase session snapshots.
 */
export type PerpsControllerGetChaseOrdersAction = {
  type: `PerpsController:getChaseOrders`;
  handler: PerpsController['getChaseOrders'];
};

/**
 * Observe durable ownership for an exact Chase handle through one provider.
 * Starts no signing, transport, continuation, cancellation or durable writes.
 * Original owner/child IDs are observations, never permission for cleanup in
 * a different context. Providers without durable history report unsupported.
 *
 * @param input - Opaque handle, explicit route and optional original owner.
 * @returns Complete local child history, unsupported, or explicit absence.
 * @throws On corrupt storage or account/network/provider/lifetime changes.
 */
export type PerpsControllerGetChaseOrderOwnershipAction = {
  type: `PerpsController:getChaseOrderOwnership`;
  handler: PerpsController['getChaseOrderOwnership'];
};

/**
 * Reconcile one retained exact Chase cancellation without any new cancellation.
 * Unsupported providers are never routed to ordinary financial cancellation.
 *
 * @param input - Original handle, owner, child and transaction identity.
 * @returns Proven terminal state, unresolved cleanup or unsupported capability.
 * @throws On invalid ownership or stale provider/account/network lifetime.
 */
export type PerpsControllerReconcileChaseOrderCancellationAction = {
  type: `PerpsController:reconcileChaseOrderCancellation`;
  handler: PerpsController['reconcileChaseOrderCancellation'];
};

/**
 * Stop Chase repricing for app backgrounding. HyperLiquid leaves current
 * children resting. The bounded Lighter probe attempts exact cancellation and
 * reports canceled or termination_pending rather than a resting status.
 *
 * @returns Chase snapshots after suspension.
 * @throws If an aggregated provider cannot suspend every active venue. Other
 * providers may already be suspended; callers can retry to reconcile them.
 */
export type PerpsControllerSuspendChaseOrdersAction = {
  type: `PerpsController:suspendChaseOrders`;
  handler: PerpsController['suspendChaseOrders'];
};

/**
 * Cancel multiple orders in parallel
 * Batch version of cancelOrder() that cancels multiple orders simultaneously
 *
 * @param params - The operation parameters.
 * @returns Per-order results, plus `status`: `all`, `partial` or `none`.
 */
export type PerpsControllerCancelOrdersAction = {
  type: `PerpsController:cancelOrders`;
  handler: PerpsController['cancelOrders'];
};

/**
 * Close a position (partial or full)
 * Thin delegation to TradingService
 *
 * @param params - The operation parameters.
 * @returns The order result from the close position request.
 */
export type PerpsControllerClosePositionAction = {
  type: `PerpsController:closePosition`;
  handler: PerpsController['closePosition'];
};

/**
 * Close multiple positions in parallel
 * Batch version of closePosition() that closes multiple positions simultaneously
 *
 * @param params - The operation parameters.
 * @returns Per-position results, plus `status`: `all`, `partial` or `none`.
 */
export type PerpsControllerClosePositionsAction = {
  type: `PerpsController:closePositions`;
  handler: PerpsController['closePositions'];
};

/**
 * Update TP/SL for an existing position
 *
 * @param params - The operation parameters.
 * @returns The order result from the TP/SL update.
 */
export type PerpsControllerUpdatePositionTPSLAction = {
  type: `PerpsController:updatePositionTPSL`;
  handler: PerpsController['updatePositionTPSL'];
};

/**
 * Replace only the take profit or only the stop loss of an existing
 * position. The other leg is left as it is, and the new leg keeps protecting
 * the whole position. Providers that cannot do this reject with
 * `TPSL_LEG_REPLACE_UNSUPPORTED`.
 *
 * @param params - The leg, its new trigger price and optional limit price.
 * @returns The order result from the leg replacement.
 */
export type PerpsControllerReplacePositionTPSLLegAction = {
  type: `PerpsController:replacePositionTPSLLeg`;
  handler: PerpsController['replacePositionTPSLLeg'];
};

/**
 * Update margin for an existing position (add or remove)
 *
 * @param params - The operation parameters.
 * @returns The margin update result.
 */
export type PerpsControllerUpdateMarginAction = {
  type: `PerpsController:updateMargin`;
  handler: PerpsController['updateMargin'];
};

/**
 * Flip position (reverse direction while keeping size and leverage)
 *
 * @param params - The operation parameters.
 * @returns The order result from the position flip.
 */
export type PerpsControllerFlipPositionAction = {
  type: `PerpsController:flipPosition`;
  handler: PerpsController['flipPosition'];
};

/**
 * Simplified deposit method that prepares transaction for confirmation screen
 * No complex state tracking - just sets a loading flag
 *
 * @param params - Parameters for the deposit flow
 * @param params.amount - Optional deposit amount
 * @param params.placeOrder - If true, uses addTransaction instead of submit to avoid navigation
 * @returns An object containing a promise that resolves to the transaction hash.
 */
export type PerpsControllerDepositWithConfirmationAction = {
  type: `PerpsController:depositWithConfirmation`;
  handler: PerpsController['depositWithConfirmation'];
};

/**
 * Same as depositWithConfirmation - prepares transaction for confirmation screen.
 *
 * @returns A promise that resolves to the string result.
 */
export type PerpsControllerDepositWithOrderAction = {
  type: `PerpsController:depositWithOrder`;
  handler: PerpsController['depositWithOrder'];
};

/**
 * Clear the last deposit result after it has been shown to the user
 */
export type PerpsControllerClearDepositResultAction = {
  type: `PerpsController:clearDepositResult`;
  handler: PerpsController['clearDepositResult'];
};

export type PerpsControllerClearWithdrawResultAction = {
  type: `PerpsController:clearWithdrawResult`;
  handler: PerpsController['clearWithdrawResult'];
};

/**
 * Update withdrawal request status when it completes, or remove it on failure.
 * This is called when a withdrawal is matched with a completed withdrawal from the API.
 * When status is `failed`, the request is removed from the queue (not retained).
 *
 * @param withdrawalId - The withdrawal transaction ID.
 * @param status - The current status.
 * @param txHash - The transaction hash.
 */
export type PerpsControllerUpdateWithdrawalStatusAction = {
  type: `PerpsController:updateWithdrawalStatus`;
  handler: PerpsController['updateWithdrawalStatus'];
};

/**
 * Complete a specific withdrawal detected via transaction history polling (FIFO queue).
 * Called when a completed withdrawal appears in the transaction history matching a pending request.
 *
 * Uses FIFO matching: oldest pending withdrawal is matched with first completed withdrawal
 * in history that happened after its submission time.
 *
 * @param withdrawalRequestId - The ID of the pending withdrawal request to mark as complete.
 * @param completedWithdrawal - The completed withdrawal data from the history API.
 * @param completedWithdrawal.txHash - The on-chain transaction hash.
 * @param completedWithdrawal.amount - The withdrawal amount.
 * @param completedWithdrawal.timestamp - The completion timestamp from the history API.
 * @param completedWithdrawal.asset - The asset symbol (e.g. USDC).
 */
export type PerpsControllerCompleteWithdrawalFromHistoryAction = {
  type: `PerpsController:completeWithdrawalFromHistory`;
  handler: PerpsController['completeWithdrawalFromHistory'];
};

/**
 * Update withdrawal progress (persistent across navigation)
 *
 * @param progress - The progress indicator.
 * @param activeWithdrawalId - The active withdrawal ID.
 */
export type PerpsControllerUpdateWithdrawalProgressAction = {
  type: `PerpsController:updateWithdrawalProgress`;
  handler: PerpsController['updateWithdrawalProgress'];
};

/**
 * Get current withdrawal progress
 *
 * @returns The withdrawal progress, last update timestamp, and active withdrawal ID.
 */
export type PerpsControllerGetWithdrawalProgressAction = {
  type: `PerpsController:getWithdrawalProgress`;
  handler: PerpsController['getWithdrawalProgress'];
};

/**
 * Withdraw funds from trading account
 *
 * The withdrawal process varies by provider and may involve:
 * - Direct on-chain transfers
 * - Bridge operations
 * - Multi-step validation processes
 *
 * Check the specific provider documentation for detailed withdrawal flows.
 *
 * @param params Withdrawal parameters
 * @returns WithdrawResult with withdrawal ID and tracking info
 * @throws When no provider is initialized or the provider lifecycle changes
 * while waiting for it, or when the explicit `providerId` route conflicts
 * with the active direct provider (`PROVIDER_NOT_FOUND`). The aggregated-mode
 * refusals are returned as `{ success: false, error }` values rather than
 * thrown.
 */
export type PerpsControllerWithdrawAction = {
  type: `PerpsController:withdraw`;
  handler: PerpsController['withdraw'];
};

/**
 * Send an L2 transfer from the user's Lighter account to another Lighter
 * account, as a provider that moves funds out of Lighter (for example a
 * Relay withdrawal) quotes it.
 *
 * Always goes through the Lighter provider, whichever provider is active,
 * as long as it is registered or is the active provider. Exposed as the
 * `PerpsController:submitLighterTransfer` messenger action.
 *
 * @param params - The transfer to sign and send. It fails when `eoa` is not
 * the selected wallet.
 * @returns Whether Lighter accepted the transfer.
 * @throws When no Lighter provider is available (`PROVIDER_NOT_FOUND`).
 */
export type PerpsControllerSubmitLighterTransferAction = {
  type: `PerpsController:submitLighterTransfer`;
  handler: PerpsController['submitLighterTransfer'];
};

/**
 * Build the calls and collateral descriptor for a deposit.
 *
 * @param params - Explicit provider route and confirmation inputs.
 * @returns The provider-owned result.
 */
export type PerpsControllerGetDepositDescriptorAction = {
  type: `PerpsController:getDepositDescriptor`;
  handler: PerpsController['getDepositDescriptor'];
};

/**
 * Build the collateral descriptor for a withdrawal.
 *
 * @param params - Explicit provider route and confirmation inputs.
 * @returns The provider-owned result.
 */
export type PerpsControllerGetWithdrawRequiredAssetAction = {
  type: `PerpsController:getWithdrawRequiredAsset`;
  handler: PerpsController['getWithdrawRequiredAsset'];
};

/**
 * Update a deposit confirmation for a new amount.
 *
 * @param params - Explicit provider route and confirmation inputs.
 * @returns The provider-owned result.
 */
export type PerpsControllerUpdateDepositAmountAction = {
  type: `PerpsController:updateDepositAmount`;
  handler: PerpsController['updateDepositAmount'];
};

/**
 * Check whether a confirmation creates a venue account.
 *
 * @param params - Explicit provider route and confirmation inputs.
 * @returns The provider-owned result.
 */
export type PerpsControllerIsDepositAccountCreationAction = {
  type: `PerpsController:isDepositAccountCreation`;
  handler: PerpsController['isDepositAccountCreation'];
};

/**
 * Calculate the maximum deposit for the available collateral.
 *
 * @param params - Explicit provider route and confirmation inputs.
 * @returns The provider-owned result.
 */
export type PerpsControllerGetMaxDepositAmountAction = {
  type: `PerpsController:getMaxDepositAmount`;
  handler: PerpsController['getMaxDepositAmount'];
};

/**
 * Get current positions
 * Thin delegation to MarketDataService
 *
 * For standalone mode, bypasses getActiveProvider() to allow position queries
 * without full perps initialization (e.g., for showing positions on token details page)
 *
 * @param params - The operation parameters.
 * @returns Array of open positions for the active provider.
 */
export type PerpsControllerGetPositionsAction = {
  type: `PerpsController:getPositions`;
  handler: PerpsController['getPositions'];
};

/**
 * Get historical user fills (trade executions)
 * Thin delegation to MarketDataService
 *
 * @param params - The operation parameters.
 * @param options - Optional call modifiers.
 * @param options.forceRefresh - Bypass the request-coalesce cache
 * end-to-end (user-initiated refresh).
 * @returns Array of historical trade executions (fills).
 */
export type PerpsControllerGetOrderFillsAction = {
  type: `PerpsController:getOrderFills`;
  handler: PerpsController['getOrderFills'];
};

/**
 * List TP/SL protection changes the active provider parked for
 * explicit manual re-establishment. Providers without durable
 * settlement state return an empty list. Lighter includes previous-key and
 * pre-initialization journals for the selected wallet/account, waits for any
 * in-flight key selection and keeps failed-setup obligations visible. A
 * current-key update does not clear an earlier key's unfinished journal.
 *
 * @returns Pending manual-recovery entries.
 */
export type PerpsControllerGetPendingManualRecoveriesAction = {
  type: `PerpsController:getPendingManualRecoveries`;
  handler: PerpsController['getPendingManualRecoveries'];
};

/**
 * Review native attached lifecycle through provider-owned read authority.
 *
 * @returns Exact venue identities without financial replay or key registration.
 */
export type PerpsControllerReviewAttachedOrderGroupsAction = {
  type: `PerpsController:reviewAttachedOrderGroups`;
  handler: PerpsController['reviewAttachedOrderGroups'];
};

/**
 * List durable attached identities for the selected provider and account.
 *
 * @returns Stored intent without venue writes, signer setup or automatic replay.
 */
export type PerpsControllerGetAttachedOrderGroupsAction = {
  type: `PerpsController:getAttachedOrderGroups`;
  handler: PerpsController['getAttachedOrderGroups'];
};

/**
 * READ-ONLY list of recovered-dispatch outcomes (previously ambiguous
 * submissions later resolved) from the active provider, and from a registered
 * Lighter provider that is not active. Providers without durable dispatch
 * state contribute no rows. Any failure rejects the whole list, so a blocked
 * provider is never reported as clear. Lighter scans the bounded
 * local trading-slot range, including skipped keys, without signing or
 * changing quarantine. After controller initialization, this works before
 * Lighter signer initialization and after signer setup failure; an in-flight
 * selection settles first. Preserve opaque recovery IDs exactly. Raw pending
 * dispatches report unknown with acknowledgeable:false and cannot be cleared
 * by acknowledgment, including current-session in-flight submissions. Listing
 * starts no background reconciliation. A later financial action re-checks
 * authoritative state for all account slots before dispatch and remains
 * blocked while an obligation is unresolved.
 *
 * @returns Pending recovered-dispatch outcomes, with their original key slot
 * when supplied by the provider.
 */
export type PerpsControllerGetRecoveredDispatchesAction = {
  type: `PerpsController:getRecoveredDispatches`;
  handler: PerpsController['getRecoveredDispatches'];
};

/**
 * Execute an explicit successor for one selected durable protection obligation.
 *
 * @param params - Owning provider, opaque source ID and new protection intent.
 * @returns Settled, unresolved or unsupported recovery result.
 */
export type PerpsControllerResolveRecoveryProtectionAction = {
  type: `PerpsController:resolveRecoveryProtection`;
  handler: PerpsController['resolveRecoveryProtection'];
};

/**
 * Read durable Scale groups without placing or replaying any child.
 * @returns Groups belonging to the issuing controller context.
 */
export type PerpsControllerGetScaleOrderGroupsAction = {
  type: `PerpsController:getScaleOrderGroups`;
  handler: PerpsController['getScaleOrderGroups'];
};

/**
 * Reconcile durable Scale groups for an explicitly selected provider.
 * @param params - Issuing provider route.
 * @param params.providerId - Provider to review.
 * @returns Fresh durable groups; never replays placement.
 */
export type PerpsControllerReviewScaleOrderGroupsAction = {
  type: `PerpsController:reviewScaleOrderGroups`;
  handler: PerpsController['reviewScaleOrderGroups'];
};

/**
 * Review fresh venue positions and orders for one issuing provider context.
 * Auth signing may be required; registration and financial writes are forbidden.
 *
 * @param params - Owning provider route.
 * @param params.providerId - Explicit provider identifier.
 * @returns Strict venue review or honest unsupported capability.
 */
export type PerpsControllerReviewRecoveryVenueAction = {
  type: `PerpsController:reviewRecoveryVenue`;
  handler: PerpsController['reviewRecoveryVenue'];
};

/**
 * Explicit non-financial reconciliation with local persistence. Never signs,
 * retries or acknowledges dispatches. Unsupported providers return their local
 * listed state, or an empty list when neither capability is available. Covers
 * the same providers as {@link getRecoveredDispatches}. Rejects account,
 * network or provider changes while controller readiness, reconciliation or
 * fallback listing completes. Provider rejections propagate unchanged.
 *
 * @returns Newly scoped pending and recovered dispatches.
 */
export type PerpsControllerReconcileRecoveredDispatchesAction = {
  type: `PerpsController:reconcileRecoveredDispatches`;
  handler: PerpsController['reconcileRecoveredDispatches'];
};

/**
 * Acknowledge ONE recovered-dispatch outcome by its stable id, after
 * refreshing venue state. Goes to the active provider, or to a registered
 * Lighter provider when the active one has no durable dispatch state. Throws
 * when neither has it or the id no longer matches. Lighter scopes IDs to
 * wallet/network/account/key and accepts legacy IDs only when unambiguous
 * across local account ledgers. Acknowledgment removes one stored outcome,
 * never an unresolved dispatch or a TP/SL journal, and authorizes no retry.
 * Rejects account, network, provider or lifecycle changes while readiness or
 * acknowledgment completes. A stale rejection after provider success does
 * not undo removal in the issuing account. Re-list outcomes before acting
 * again. Provider rejections propagate unchanged.
 *
 * @param recoveryId - Opaque stable id from {@link getRecoveredDispatches}.
 * @returns Resolves when the outcome is acknowledged.
 */
export type PerpsControllerAcknowledgeRecoveredDispatchAction = {
  type: `PerpsController:acknowledgeRecoveredDispatch`;
  handler: PerpsController['acknowledgeRecoveredDispatch'];
};

/**
 * Get historical user orders (order lifecycle)
 * Thin delegation to MarketDataService
 *
 * @param params - The operation parameters.
 * @param options - Optional call modifiers.
 * @param options.forceRefresh - Bypass the request-coalesce cache
 * end-to-end (user-initiated refresh).
 * @returns Array of historical orders.
 */
export type PerpsControllerGetOrdersAction = {
  type: `PerpsController:getOrders`;
  handler: PerpsController['getOrders'];
};

/**
 * Get currently open orders (real-time status)
 * Thin delegation to MarketDataService
 *
 * For standalone mode, bypasses getActiveProvider() to allow open order queries
 * without full perps initialization (e.g., for background preloading)
 *
 * @param params - The operation parameters.
 * @returns A promise that resolves to the result.
 */
export type PerpsControllerGetOpenOrdersAction = {
  type: `PerpsController:getOpenOrders`;
  handler: PerpsController['getOpenOrders'];
};

/**
 * Get historical user funding history (funding payments)
 * Thin delegation to MarketDataService
 *
 * @param params - The operation parameters.
 * @param options - Optional call modifiers.
 * @param options.forceRefresh - Bypass the request-coalesce cache
 * end-to-end (user-initiated refresh).
 * @returns Array of historical funding payments.
 */
export type PerpsControllerGetFundingAction = {
  type: `PerpsController:getFunding`;
  handler: PerpsController['getFunding'];
};

/**
 * Standalone reads without a route skip initialization so callers can discover funds by address.
 * With `providerId`, read only that registered venue without updating the home account snapshot.
 *
 * @param params - The operation parameters.
 * @returns A promise that resolves to the result.
 */
export type PerpsControllerGetAccountStateAction = {
  type: `PerpsController:getAccountState`;
  handler: PerpsController['getAccountState'];
};

/**
 * Get historical portfolio data
 * Thin delegation to MarketDataService
 *
 * @param params - The operation parameters.
 * @returns The historical portfolio data points.
 */
export type PerpsControllerGetHistoricalPortfolioAction = {
  type: `PerpsController:getHistoricalPortfolio`;
  handler: PerpsController['getHistoricalPortfolio'];
};

/**
 * Get available markets with optional filtering
 * Thin delegation to MarketDataService
 *
 * For standalone mode, bypasses getActiveProvider() to allow market discovery
 * without full perps initialization (e.g., for discovery banners on spot screens)
 *
 * @param params - The operation parameters.
 * @returns Array of available markets matching the filter criteria.
 */
export type PerpsControllerGetMarketsAction = {
  type: `PerpsController:getMarkets`;
  handler: PerpsController['getMarkets'];
};

/**
 * Get market data with prices (includes price, volume, 24h change).
 * Optionally filter by category, sort, and limit the results.
 *
 * For standalone mode, bypasses getActiveProvider() to allow market data queries
 * without full perps initialization (e.g., for background preloading on app start)
 *
 * @param params - The operation parameters.
 * @param params.standalone - Whether to use standalone mode.
 * @param params.categories - Filter to markets matching any of these categories.
 * @param params.sortBy - Sort results by this field.
 * @param params.direction - Sort direction (default: desc).
 * @param params.limit - Maximum number of results to return.
 * @returns A promise that resolves to the market data.
 */
export type PerpsControllerGetMarketDataWithPricesAction = {
  type: `PerpsController:getMarketDataWithPrices`;
  handler: PerpsController['getMarketDataWithPrices'];
};

/**
 * Start background market data preloading.
 * Fetches market data immediately and refreshes every 5 minutes.
 * Watches for isTestnet and hip3ConfigVersion changes to re-preload.
 */
export type PerpsControllerStartMarketDataPreloadAction = {
  type: `PerpsController:startMarketDataPreload`;
  handler: PerpsController['startMarketDataPreload'];
};

/**
 * Stop background market data preloading.
 */
export type PerpsControllerStopMarketDataPreloadAction = {
  type: `PerpsController:stopMarketDataPreload`;
  handler: PerpsController['stopMarketDataPreload'];
};

/**
 * Get list of available HIP-3 builder-deployed DEXs
 *
 * @param params - Optional parameters for filtering
 * @returns Array of DEX names
 */
export type PerpsControllerGetAvailableDexsAction = {
  type: `PerpsController:getAvailableDexs`;
  handler: PerpsController['getAvailableDexs'];
};

/**
 * Fetch historical candle data
 * Thin delegation to MarketDataService
 *
 * @param options - The configuration options.
 * @param options.symbol - The trading pair symbol.
 * @param options.interval - The candle interval period.
 * @param options.limit - Maximum number of items to fetch.
 * @param options.endTime - End timestamp in milliseconds.
 * @param options.providerId - Venue to read from in multi-provider mode.
 * @returns The historical candle data for the requested symbol and interval.
 */
export type PerpsControllerFetchHistoricalCandlesAction = {
  type: `PerpsController:fetchHistoricalCandles`;
  handler: PerpsController['fetchHistoricalCandles'];
};

/**
 * Calculate liquidation price for a position
 * Uses provider-specific formulas based on protocol rules
 *
 * @param params - The operation parameters.
 * @returns A promise that resolves to the string result.
 */
export type PerpsControllerCalculateLiquidationPriceAction = {
  type: `PerpsController:calculateLiquidationPrice`;
  handler: PerpsController['calculateLiquidationPrice'];
};

/**
 * Project the position that would remain after a proposed order.
 * Margin and liquidation availability are independent: a missing liquidation
 * does not hide a valid margin projection. Hyperliquid projects Cross
 * positions against the account's Cross collateral.
 *
 * @param params - Live position plus the proposed order.
 * @returns Discriminated preview of the resulting position.
 */
export type PerpsControllerPreviewPositionModifyAction = {
  type: `PerpsController:previewPositionModify`;
  handler: PerpsController['previewPositionModify'];
};

/**
 * Estimate the liquidation price of the Cross position an order would
 * leave: an opening, or an add, reduce or flip of the market's position.
 * Never rejects: `price`, `none` when no price liquidates it at the
 * account's collateral, or `unavailable` with a typed reason.
 *
 * @param params - The proposed Cross order.
 * @returns The typed estimate.
 */
export type PerpsControllerEstimateCrossLiquidationAction = {
  type: `PerpsController:estimateCrossLiquidation`;
  handler: PerpsController['estimateCrossLiquidation'];
};

/**
 * Calculate maintenance margin for a specific asset
 * Returns a percentage (e.g., 0.0125 for 1.25%)
 *
 * @param params - The operation parameters.
 * @returns A promise that resolves to the numeric result.
 */
export type PerpsControllerCalculateMaintenanceMarginAction = {
  type: `PerpsController:calculateMaintenanceMargin`;
  handler: PerpsController['calculateMaintenanceMargin'];
};

/**
 * Get maximum leverage allowed for an asset
 *
 * @param asset - The asset identifier.
 * @param providerId - Optional provider route for aggregated markets.
 * @returns A promise that resolves to the numeric result.
 */
export type PerpsControllerGetMaxLeverageAction = {
  type: `PerpsController:getMaxLeverage`;
  handler: PerpsController['getMaxLeverage'];
};

/**
 * Validate order parameters according to protocol-specific rules
 *
 * @param params - The operation parameters.
 * @returns True if the condition is met.
 */
export type PerpsControllerValidateOrderAction = {
  type: `PerpsController:validateOrder`;
  handler: PerpsController['validateOrder'];
};

/**
 * Validate close position parameters according to protocol-specific rules
 *
 * @param params - The operation parameters.
 * @returns A promise that resolves to the result.
 */
export type PerpsControllerValidateClosePositionAction = {
  type: `PerpsController:validateClosePosition`;
  handler: PerpsController['validateClosePosition'];
};

/**
 * Validate withdrawal parameters according to protocol-specific rules
 *
 * @param params - The operation parameters.
 * @returns True if the condition is met.
 */
export type PerpsControllerValidateWithdrawalAction = {
  type: `PerpsController:validateWithdrawal`;
  handler: PerpsController['validateWithdrawal'];
};

/**
 * Get supported withdrawal routes - returns complete asset and routing information
 *
 * @returns Array of supported asset routes for withdrawals.
 */
export type PerpsControllerGetWithdrawalRoutesAction = {
  type: `PerpsController:getWithdrawalRoutes`;
  handler: PerpsController['getWithdrawalRoutes'];
};

/**
 * Set the transient UTM / discovery attribution context.
 * Replaces any previously set context. Held in-memory only — not persisted.
 *
 * @param context - The attribution context (UTM fields) to store.
 */
export type PerpsControllerSetAttributionContextAction = {
  type: `PerpsController:setAttributionContext`;
  handler: PerpsController['setAttributionContext'];
};

/**
 * Get a copy of the current attribution context.
 *
 * @returns A shallow copy of the stored attribution context.
 */
export type PerpsControllerGetAttributionContextAction = {
  type: `PerpsController:getAttributionContext`;
  handler: PerpsController['getAttributionContext'];
};

/**
 * Clear the stored attribution context.
 */
export type PerpsControllerClearAttributionContextAction = {
  type: `PerpsController:clearAttributionContext`;
  handler: PerpsController['clearAttributionContext'];
};

/**
 * Toggle between testnet and mainnet
 *
 * @returns The toggle result with success status and current network mode.
 */
export type PerpsControllerToggleTestnetAction = {
  type: `PerpsController:toggleTestnet`;
  handler: PerpsController['toggleTestnet'];
};

/**
 * Switch to a different provider
 * Uses a full reinit approach: disconnect() → update state → init()
 * This ensures complete state reset including WebSocket connections and caches.
 *
 * @param providerId - The provider identifier.
 * @returns The switch result with success status and active provider.
 */
export type PerpsControllerSwitchProviderAction = {
  type: `PerpsController:switchProvider`;
  handler: PerpsController['switchProvider'];
};

/**
 * Set the default provider used by aggregated-mode routing.
 *
 * Persists the choice and, when the active provider is the aggregated
 * wrapper, updates its routing default in place. Unlike `switchProvider`
 * this never re-initializes the controller or reconnects provider transports:
 * default-routed streams move, but both venues stay connected and per-venue
 * writes are unaffected.
 *
 * @param providerId - The provider to use as the aggregated default.
 * @returns The result with the new default provider.
 */
export type PerpsControllerSetDefaultProviderAction = {
  type: `PerpsController:setDefaultProvider`;
  handler: PerpsController['setDefaultProvider'];
};

/**
 * Get current network (mainnet/testnet)
 *
 * @returns Either 'mainnet' or 'testnet' based on the current configuration.
 */
export type PerpsControllerGetCurrentNetworkAction = {
  type: `PerpsController:getCurrentNetwork`;
  handler: PerpsController['getCurrentNetwork'];
};

/**
 * Get the ordered list of all market categories for HIP-3 markets.
 * Returns a stable, explicitly ordered array so the UI can render
 * category filter tabs without deriving order from config insertion.
 *
 * @returns Ordered array of {@link MarketTypeFilter} values. Does not include the 'all' or 'new' sentinels — those are separate UI controls.
 */
export type PerpsControllerGetMarketCategoriesAction = {
  type: `PerpsController:getMarketCategories`;
  handler: PerpsController['getMarketCategories'];
};

/**
 * Get the current WebSocket connection state from the active provider.
 * Used by the UI to monitor connection health and show notifications.
 *
 * @returns The current WebSocket connection state, or DISCONNECTED if not supported
 */
export type PerpsControllerGetWebSocketConnectionStateAction = {
  type: `PerpsController:getWebSocketConnectionState`;
  handler: PerpsController['getWebSocketConnectionState'];
};

/**
 * Subscribe to WebSocket connection state changes from the active provider.
 * The listener will be called immediately with the current state and whenever the state changes.
 *
 * @param listener - Callback function that receives the new connection state and reconnection attempt
 * @returns Unsubscribe function to remove the listener, or no-op if not supported
 */
export type PerpsControllerSubscribeToConnectionStateAction = {
  type: `PerpsController:subscribeToConnectionState`;
  handler: PerpsController['subscribeToConnectionState'];
};

/**
 * Get one provider's health, in any mode: aggregated mode reports each
 * venue separately, so a Lighter outage never reads as HyperLiquid's.
 *
 * @param providerId - Provider to report on.
 * @returns Its health; `unavailable` when it is not registered.
 */
export type PerpsControllerGetProviderHealthAction = {
  type: `PerpsController:getProviderHealth`;
  handler: PerpsController['getProviderHealth'];
};

/**
 * Watch one provider's health. The callback receives the current value at
 * once, then each change. In an aggregated session a controller
 * re-initialization rebinds it to the replacement provider; otherwise
 * callers resubscribe after re-initialization, as with other streams.
 *
 * @param params - Provider to watch and the callback.
 * @param params.providerId - Provider to watch.
 * @param params.callback - Receives each health snapshot.
 * @returns Cleanup function.
 */
export type PerpsControllerSubscribeToProviderHealthAction = {
  type: `PerpsController:subscribeToProviderHealth`;
  handler: PerpsController['subscribeToProviderHealth'];
};

/**
 * Manually trigger a WebSocket reconnection attempt.
 * Used by the UI retry button when connection is lost.
 */
export type PerpsControllerReconnectAction = {
  type: `PerpsController:reconnect`;
  handler: PerpsController['reconnect'];
};

/**
 * The last value a stream's channel delivered, for a synchronous first
 * render (such as React's `useSyncExternalStore`). Uses the same channel
 * as a `subscribeTo*` call with these parameters.
 *
 * @param stream - Stream name.
 * @param params - The `subscribeTo*` parameters; callbacks and throttle are
 * ignored.
 * @returns The callback arguments last delivered, or `undefined` when the
 * channel is not open or has no value yet.
 */
export type PerpsControllerGetStreamSnapshotAction = {
  type: `PerpsController:getStreamSnapshot`;
  handler: PerpsController['getStreamSnapshot'];
};

/**
 * Stop and restart every open stream's venue subscription, keeping readers
 * and last values. For a socket that reports open but no longer delivers,
 * such as after an app returns to the foreground.
 */
export type PerpsControllerResubscribeStreamsAction = {
  type: `PerpsController:resubscribeStreams`;
  handler: PerpsController['resubscribeStreams'];
};

/**
 * Subscribe to live price updates
 *
 * @param params - The operation parameters.
 * @returns A cleanup function to remove the subscription.
 */
export type PerpsControllerSubscribeToPricesAction = {
  type: `PerpsController:subscribeToPrices`;
  handler: PerpsController['subscribeToPrices'];
};

/**
 * Subscribe to live position updates
 *
 * @param params - The operation parameters.
 * @returns A cleanup function to remove the subscription.
 */
export type PerpsControllerSubscribeToPositionsAction = {
  type: `PerpsController:subscribeToPositions`;
  handler: PerpsController['subscribeToPositions'];
};

/**
 * Subscribe to live order fill updates
 *
 * @param params - The operation parameters.
 * @returns A cleanup function to remove the subscription.
 */
export type PerpsControllerSubscribeToOrderFillsAction = {
  type: `PerpsController:subscribeToOrderFills`;
  handler: PerpsController['subscribeToOrderFills'];
};

/**
 * Stream TWAP lifecycle updates through the active provider.
 *
 * Providers without a native TWAP push channel do not implement this, and
 * the returned cleanup does nothing.
 *
 * @param params - Subscription parameters including callback and account ID.
 * @returns A cleanup function to remove the subscription.
 */
export type PerpsControllerSubscribeToTwapOrdersAction = {
  type: `PerpsController:subscribeToTwapOrders`;
  handler: PerpsController['subscribeToTwapOrders'];
};

/**
 * Keep one merged, live TWAP list for the active provider: one read and the
 * venue stream merged by schedule, execution totals raised from the slice
 * fills the stream carries. Split it with `partitionTwapOrders`. Follows the
 * selected account.
 *
 * @param params - Listener and optional error listener.
 * @returns A cleanup function that stops reads and the stream.
 */
export type PerpsControllerSubscribeToLiveTwapOrdersAction = {
  type: `PerpsController:subscribeToLiveTwapOrders`;
  handler: PerpsController['subscribeToLiveTwapOrders'];
};

/**
 * Keep running and history chase lists for the active provider, read when
 * the provider reports a chase change and never on a timer. Ended
 * chases stay in history after the provider drops them, up to
 * `CHASE_ORDER_CONFIG.HistoryLimit`.
 *
 * @param params - Listener and optional error listener.
 * @returns A cleanup function that stops reads.
 */
export type PerpsControllerSubscribeToChaseOrderListsAction = {
  type: `PerpsController:subscribeToChaseOrderLists`;
  handler: PerpsController['subscribeToChaseOrderLists'];
};

/**
 * Subscribe to live order updates
 *
 * @param params - The operation parameters.
 * @returns A cleanup function to remove the subscription.
 */
export type PerpsControllerSubscribeToOrdersAction = {
  type: `PerpsController:subscribeToOrders`;
  handler: PerpsController['subscribeToOrders'];
};

/**
 * Subscribe to live account updates.
 * Updates controller state (Redux) when new account data arrives so consumers
 * like usePerpsBalanceTokenFilter (PayWithModal) see the latest balance.
 *
 * @param params - The operation parameters.
 * @returns A cleanup function to remove the subscription.
 */
export type PerpsControllerSubscribeToAccountAction = {
  type: `PerpsController:subscribeToAccount`;
  handler: PerpsController['subscribeToAccount'];
};

/**
 * Subscribe to full order book updates with multiple depth levels
 * Creates a dedicated L2Book subscription for real-time order book data
 *
 * @param params - The operation parameters.
 * @returns A cleanup function to remove the subscription.
 */
export type PerpsControllerSubscribeToOrderBookAction = {
  type: `PerpsController:subscribeToOrderBook`;
  handler: PerpsController['subscribeToOrderBook'];
};

/**
 * Stream one market's per-side available to trade, as the venue reports it,
 * through the provider route used by order placement. The venue pushes a
 * new value when the market's position, leverage or mark price changes.
 *
 * The callback only ever receives venue values. Until the first arrives the
 * value is unknown (`undefined` in clients). A call made while no provider
 * is active (before init or while reinitializing) opens once one is. When
 * the route conflicts with the active provider, or the provider cannot read
 * the value from its venue, `onError` is called so clients can fall back to
 * the order venue's own spendable balance.
 *
 * @param params - Market, optional route/account, callback and error handler.
 * @returns A cleanup function to remove the subscription.
 */
export type PerpsControllerSubscribeToAvailableToTradeAction = {
  type: `PerpsController:subscribeToAvailableToTrade`;
  handler: PerpsController['subscribeToAvailableToTrade'];
};

/**
 * Read a market's most recent public trades (every user's trades, not only
 * the account's fills), newest first, from the active provider.
 *
 * Every trade has the same shape on every provider and carries its
 * `providerId`. If the active provider changes before the venue answers,
 * or in aggregated mode the default provider changes before an unrouted
 * read answers, this resolves to an empty list, so a previous provider's
 * trades never reach a client that already moved on.
 *
 * @param params - Market, optional limit (default 50) and provider route.
 * @returns The trades, newest first.
 * @throws When no provider is initialized, the route conflicts with the
 * active provider (`PROVIDER_NOT_FOUND`), the provider has no public trade
 * feed, `limit` is not a positive integer, or the venue request fails.
 */
export type PerpsControllerGetPublicTradesAction = {
  type: `PerpsController:getPublicTrades`;
  handler: PerpsController['getPublicTrades'];
};

/**
 * Stream a market's public trades (every user's trades) from the active
 * provider, like the other market-data subscriptions.
 *
 * The callback receives each batch of new trades the venue pushes, newest
 * first. Only a subscription that opens the venue channel may first
 * receive the venue's recent trades; one that joins a market another
 * subscription already streams receives only new trades. Seed the list with
 * `getPublicTrades` and dedupe batches on `id`. Nothing is delivered
 * after the returned cleanup runs, after the provider that opened the
 * stream stops being the active one (provider
 * switch, testnet toggle, reinitialization), or for any other symbol.
 * Subscribe again once the new provider is active. In aggregated mode an
 * unrouted stream follows the default provider: `setDefaultProvider` moves
 * it to the new venue, like `subscribeToCandles`. After a reconnect, and
 * after a failure, the channel reopens the venue stream itself.
 *
 * When no provider is active, the route conflicts with the active
 * provider, or the provider has no public trade feed, this returns a no-op
 * cleanup and never calls back.
 *
 * @param params - Market, optional route, callback and error handler.
 * @returns A cleanup function to remove the subscription.
 */
export type PerpsControllerSubscribeToPublicTradesAction = {
  type: `PerpsController:subscribeToPublicTrades`;
  handler: PerpsController['subscribeToPublicTrades'];
};

/**
 * Subscribe to live candle updates
 *
 * @param params - The operation parameters.
 * @returns A cleanup function to remove the subscription.
 */
export type PerpsControllerSubscribeToCandlesAction = {
  type: `PerpsController:subscribeToCandles`;
  handler: PerpsController['subscribeToCandles'];
};

/**
 * Subscribe to open interest cap updates
 * Zero additional network overhead - data comes from existing webData3 subscription
 *
 * @param params - The operation parameters.
 * @returns A cleanup function to remove the subscription.
 */
export type PerpsControllerSubscribeToOICapsAction = {
  type: `PerpsController:subscribeToOICaps`;
  handler: PerpsController['subscribeToOICaps'];
};

/**
 * Configure live data throttling
 *
 * @param config - The configuration object.
 */
export type PerpsControllerSetLiveDataConfigAction = {
  type: `PerpsController:setLiveDataConfig`;
  handler: PerpsController['setLiveDataConfig'];
};

/**
 * Calculate trading fees through the active provider route.
 * Each provider owns its fee policy. An explicit provider route overrides
 * the active/default provider used by placement.
 *
 * @param params - The operation parameters.
 * @returns The fee calculation result for the trade.
 */
export type PerpsControllerCalculateFeesAction = {
  type: `PerpsController:calculateFees`;
  handler: PerpsController['calculateFees'];
};

/**
 * Sign HyperLiquid L1 actions (orders, cancels, leverage, ...) for a main
 * account on a network with an approved agent, or pin them to the main
 * account with null (`getAgentSigner` is then not asked for that account and
 * network until `clearAgentSigners`). User-signed actions stay on the main
 * account, and the agent is never used for another account or network. The
 * controller keeps the binding across provider re-creation (a provider or
 * network switch, or re-initialization), so it can also be set before
 * `init`. Like every controller action, it is available through the
 * messenger once `init` has run.
 *
 * @param account - The main account and network the agent is approved for.
 * @param agentSigner - The host-owned agent signer, or null to pin the main
 * account.
 */
export type PerpsControllerSetAgentSignerAction = {
  type: `PerpsController:setAgentSigner`;
  handler: PerpsController['setAgentSigner'];
};

/**
 * Forget every HyperLiquid agent, set or resolved, so the next L1 action
 * asks `providerCredentials.hyperliquid.getAgentSigner` again; an answer
 * still pending is discarded too. Call it when the wallet locks (with
 * `getAgentSigner` returning null while locked) and nothing signs with an
 * agent until it returns one again. Like every controller action, it is
 * available through the messenger once `init` has run.
 */
export type PerpsControllerClearAgentSignersAction = {
  type: `PerpsController:clearAgentSigners`;
  handler: PerpsController['clearAgentSigners'];
};

/**
 * Run the active provider's deferred trading setup ahead of the first order
 * (HyperLiquid account migration, builder fee and referral; Lighter
 * venue-key registration), so its signatures happen in one guided session,
 * such as agent setup, instead of at order time. The builder fee and
 * Lighter's registration are signed by the main account; with an agent,
 * the referral and the account migration are L1 actions the agent signs.
 *
 * @returns `ready: true` when none of these steps will need a signature
 * again before the first order, and only while an account is selected and
 * the main account can sign, whichever provider answered (including
 * providers without deferred setup, for example in aggregated mode). A
 * HyperLiquid referral whose MetaMask referral code is not ready yet is
 * checked again at the next call, not before orders, so it does not hold
 * it back. Otherwise `ready: false`, without an error while a step will
 * be asked again (a declined HyperLiquid migration, builder fee or Lighter
 * registration, or a step the agent could not sign), or with:
 * - `KEYRING_LOCKED` when the main account cannot sign, before or during
 * setup;
 * - `EXCHANGE_ACCOUNT_NOT_FOUND` for a wallet with no account on the venue
 * yet;
 * - `NO_ACCOUNT_SELECTED` when no account is selected;
 * - `PROVIDER_LIFECYCLE_STALE` when the provider disconnected or the account
 * changed during setup;
 * - provider-tagged `UNKNOWN_ERROR` when HyperLiquid refused the builder fee
 * approval for a reason signing again cannot fix (for example the builder
 * wallet cannot be approved). The venue sentence stays on the error cause
 * and in the debug log; it is not logged to Sentry, and the approval is not
 * asked for again until the provider disconnects;
 * - otherwise a provider-tagged code for the error that stopped setup,
 * which is logged. Text that is not a known code becomes `UNKNOWN_ERROR`.
 * @throws Like the other provider-backed actions, `CLIENT_NOT_INITIALIZED`
 * before `init`, and `CLIENT_REINITIALIZING` or `PROVIDER_NOT_AVAILABLE`
 * when no active provider is available.
 */
export type PerpsControllerPrepareTradingWalletAction = {
  type: `PerpsController:prepareTradingWallet`;
  handler: PerpsController['prepareTradingWallet'];
};

/**
 * Approve the dedicated subscription builder outside order submission.
 *
 * @deprecated ADR 0064 replaced the dedicated subscription builder with cloid
 * marking on the standard builder, so there is nothing left to approve. Kept
 * as a no-op so clients still calling it keep building while they migrate;
 * remove it once cloid marking is verified in shadow mode.
 *
 * Resolves `true`, not `false`. The method answers "is the subscription
 * builder ready?", and the honest answer is now "nothing needs approving" —
 * a `false` would read as a setup failure to a caller that branches on it and
 * could block a waiver that is already fully in effect.
 * @returns Always `true`; no approval is required.
 */
export type PerpsControllerApproveSubscriptionBuilderFeeAction = {
  type: `PerpsController:approveSubscriptionBuilderFee`;
  handler: PerpsController['approveSubscriptionBuilderFee'];
};

/**
 * Drop the cached subscription benefits snapshot.
 *
 * Call this when the identity behind the benefits changes — sign-out, or a
 * profile switch. The snapshot carries no profile identity of its own, so
 * without this it keeps answering for the previous profile until the next
 * successful refresh. The next fee resolution reports the waiver as
 * unavailable, so it is withheld until preview or lifecycle hydration.
 */
export type PerpsControllerInvalidateSubscriptionBenefitsAction = {
  type: `PerpsController:invalidateSubscriptionBenefits`;
  handler: PerpsController['invalidateSubscriptionBenefits'];
};

/**
 * Disconnect provider and cleanup subscriptions
 * Call this when navigating away from Perps screens to prevent battery drain
 */
export type PerpsControllerDisconnectAction = {
  type: `PerpsController:disconnect`;
  handler: PerpsController['disconnect'];
};

/**
 * Resume eligibility monitoring after onboarding completes.
 * Clears the deferred flag and triggers an immediate eligibility check
 * using the current remote feature flag state.
 */
export type PerpsControllerStartEligibilityMonitoringAction = {
  type: `PerpsController:startEligibilityMonitoring`;
  handler: PerpsController['startEligibilityMonitoring'];
};

/**
 * Stops geo-blocking eligibility monitoring.
 * Call this when the user disables basic functionality (e.g. useExternalServices becomes false).
 * Prevents geolocation calls until startEligibilityMonitoring() is called again.
 * Safe to call multiple times.
 */
export type PerpsControllerStopEligibilityMonitoringAction = {
  type: `PerpsController:stopEligibilityMonitoring`;
  handler: PerpsController['stopEligibilityMonitoring'];
};

export type PerpsControllerRefreshEligibilityAction = {
  type: `PerpsController:refreshEligibility`;
  handler: PerpsController['refreshEligibility'];
};

/**
 * Get block explorer URL for an address or just the base URL.
 *
 * @param params - Account address or a venue-qualified explorer request.
 * @returns Block explorer URL.
 * @throws If an explicitly requested venue is not registered (`PROVIDER_NOT_FOUND`).
 */
export type PerpsControllerGetBlockExplorerUrlAction = {
  type: `PerpsController:getBlockExplorerUrl`;
  handler: PerpsController['getBlockExplorerUrl'];
};

/**
 * Check if user is first-time for the current network
 *
 * @returns True if the condition is met.
 */
export type PerpsControllerIsFirstTimeUserOnCurrentNetworkAction = {
  type: `PerpsController:isFirstTimeUserOnCurrentNetwork`;
  handler: PerpsController['isFirstTimeUserOnCurrentNetwork'];
};

/**
 * Mark that the user has completed the tutorial/onboarding
 * This prevents the tutorial from showing again
 */
export type PerpsControllerMarkTutorialCompletedAction = {
  type: `PerpsController:markTutorialCompleted`;
  handler: PerpsController['markTutorialCompleted'];
};

export type PerpsControllerMarkFirstOrderCompletedAction = {
  type: `PerpsController:markFirstOrderCompleted`;
  handler: PerpsController['markFirstOrderCompleted'];
};

/**
 * Reset first-time user state for both networks
 * This is useful for testing the tutorial flow
 * Called by Reset Account feature in settings
 */
export type PerpsControllerResetFirstTimeUserStateAction = {
  type: `PerpsController:resetFirstTimeUserState`;
  handler: PerpsController['resetFirstTimeUserState'];
};

/**
 * Clear pending/bridging withdrawal and deposit requests
 * This is useful when users want to clear stuck pending indicators
 * Called by Reset Account feature in settings
 */
export type PerpsControllerClearPendingTransactionRequestsAction = {
  type: `PerpsController:clearPendingTransactionRequests`;
  handler: PerpsController['clearPendingTransactionRequests'];
};

/**
 * Get saved trade configuration for a market on a venue
 *
 * @param symbol - The trading pair symbol.
 * @param providerId - Optional venue the configuration was saved for.
 * Defaults to the live effective venue, or the active/saved default venue
 * before initialization.
 * @returns The resulting string value.
 */
export type PerpsControllerGetTradeConfigurationAction = {
  type: `PerpsController:getTradeConfiguration`;
  handler: PerpsController['getTradeConfiguration'];
};

/**
 * Save trade configuration for a market on a venue
 *
 * @param symbol - Market symbol
 * @param leverage - Leverage value
 * @param providerId - Optional venue to key the configuration under.
 * Defaults to the live effective venue, or the active/saved default venue
 * before initialization.
 */
export type PerpsControllerSaveTradeConfigurationAction = {
  type: `PerpsController:saveTradeConfiguration`;
  handler: PerpsController['saveTradeConfiguration'];
};

/**
 * Save pending trade configuration for a market
 * This is a temporary configuration that expires after 30 seconds.
 *
 * @param symbol - Market symbol
 * @param config - Pending trade configuration (includes optional selected payment token from Pay row)
 * @param config.amount - The amount value.
 * @param config.leverage - The leverage multiplier.
 * @param config.takeProfitPrice - The take profit price.
 * @param config.stopLossPrice - The stop loss price.
 * @param config.limitPrice - The limit price.
 * @param config.orderType - The order type.
 * @param config.reduceOnly - Whether the order may only reduce a position.
 * @param config.direction - Long or short.
 * @param config.selectedPaymentToken - The selected payment token.
 * @param providerId - Optional venue to key the configuration under.
 * Defaults to the live effective venue, or the active/saved default venue
 * before initialization.
 */
export type PerpsControllerSavePendingTradeConfigurationAction = {
  type: `PerpsController:savePendingTradeConfiguration`;
  handler: PerpsController['savePendingTradeConfiguration'];
};

/**
 * Get pending trade configuration for a market
 * Returns undefined if config doesn't exist or has expired.
 *
 * @param symbol - Market symbol
 * @param providerId - Optional venue the configuration was saved for.
 * Defaults to the live effective venue, or the active/saved default venue
 * before initialization.
 * @returns Pending trade configuration or undefined
 */
export type PerpsControllerGetPendingTradeConfigurationAction = {
  type: `PerpsController:getPendingTradeConfiguration`;
  handler: PerpsController['getPendingTradeConfiguration'];
};

/**
 * Clear pending trade configuration for a market on a venue
 *
 * @param symbol - Market symbol
 * @param providerId - Optional venue the configuration was saved for.
 * Defaults to the live effective venue, or the active/saved default venue
 * before initialization.
 */
export type PerpsControllerClearPendingTradeConfigurationAction = {
  type: `PerpsController:clearPendingTradeConfiguration`;
  handler: PerpsController['clearPendingTradeConfiguration'];
};

/**
 * Get saved market filter preferences
 * Handles backward compatibility with legacy string format
 *
 * @returns The saved sort option ID and direction.
 */
export type PerpsControllerGetMarketFilterPreferencesAction = {
  type: `PerpsController:getMarketFilterPreferences`;
  handler: PerpsController['getMarketFilterPreferences'];
};

/**
 * Save market filter preferences
 *
 * @param optionId - Sort/filter option ID
 * @param direction - Sort direction ('asc' or 'desc')
 */
export type PerpsControllerSaveMarketFilterPreferencesAction = {
  type: `PerpsController:saveMarketFilterPreferences`;
  handler: PerpsController['saveMarketFilterPreferences'];
};

/**
 * Get the user's max slippage tolerance in basis points.
 *
 * @returns The configured max slippage bps, or undefined if never set (callers should default to 300 bps / 3%).
 */
export type PerpsControllerGetMaxSlippageAction = {
  type: `PerpsController:getMaxSlippage`;
  handler: PerpsController['getMaxSlippage'];
};

/**
 * Set the user's max slippage tolerance in basis points.
 *
 * @param bps - Max slippage in basis points (e.g. 300 = 3%). Clamped to 10–1000, snapped to step of 10.
 */
export type PerpsControllerSetMaxSlippageAction = {
  type: `PerpsController:setMaxSlippage`;
  handler: PerpsController['setMaxSlippage'];
};

/**
 * Get market-agnostic Pro order-book display preferences.
 *
 * @returns The current order-book display preferences.
 */
export type PerpsControllerGetOrderBookPreferencesAction = {
  type: `PerpsController:getOrderBookPreferences`;
  handler: PerpsController['getOrderBookPreferences'];
};

/**
 * Update market-agnostic Pro order-book display preferences.
 *
 * @param patch - Partial order-book preferences to update.
 */
export type PerpsControllerSetOrderBookPreferencesAction = {
  type: `PerpsController:setOrderBookPreferences`;
  handler: PerpsController['setOrderBookPreferences'];
};

/**
 * Get the selected order type shared by every market.
 *
 * @returns The selected order type.
 */
export type PerpsControllerGetSelectedOrderTypeAction = {
  type: `PerpsController:getSelectedOrderType`;
  handler: PerpsController['getSelectedOrderType'];
};

/**
 * Set the selected order type shared by every market.
 *
 * @param orderType - The selected order type.
 */
export type PerpsControllerSetSelectedOrderTypeAction = {
  type: `PerpsController:setSelectedOrderType`;
  handler: PerpsController['setSelectedOrderType'];
};

/**
 * Get the number of candles shown in Lite and Pro chart viewports.
 *
 * @returns The visible candle count.
 */
export type PerpsControllerGetVisibleCandleCountAction = {
  type: `PerpsController:getVisibleCandleCount`;
  handler: PerpsController['getVisibleCandleCount'];
};

/**
 * Set the number of candles shown in Lite and Pro chart viewports.
 *
 * @param count - Requested visible candle count.
 */
export type PerpsControllerSetVisibleCandleCountAction = {
  type: `PerpsController:setVisibleCandleCount`;
  handler: PerpsController['setVisibleCandleCount'];
};

/**
 * Get the user's pro-mode layout preferences (network-independent).
 *
 * @returns The current pro-mode layout preferences.
 */
export type PerpsControllerGetProLayoutPreferencesAction = {
  type: `PerpsController:getProLayoutPreferences`;
  handler: PerpsController['getProLayoutPreferences'];
};

/**
 * Update the user's pro-mode layout preferences.
 *
 * Patch-style setter: only the provided fields are updated, the rest are
 * preserved. This keeps the signature stable as new layout fields are added.
 *
 * @param patch - Partial set of pro-mode layout preferences to update.
 */
export type PerpsControllerSetProLayoutPreferencesAction = {
  type: `PerpsController:setProLayoutPreferences`;
  handler: PerpsController['setProLayoutPreferences'];
};

/**
 * Set the Perps interface mode (lite/pro).
 *
 * @param mode - The mode to switch to.
 */
export type PerpsControllerSetPerpsModeAction = {
  type: `PerpsController:setPerpsMode`;
  handler: PerpsController['setPerpsMode'];
};

/**
 * Set the selected payment token for the Perps order/deposit flow.
 * Pass null or a token with description PERPS_CONSTANTS.PerpsBalanceTokenDescription to select Perps balance.
 * Only required fields (address, chainId) are stored in state; description and symbol are optional.
 *
 * @param token - The token identifier.
 */
export type PerpsControllerSetSelectedPaymentTokenAction = {
  type: `PerpsController:setSelectedPaymentToken`;
  handler: PerpsController['setSelectedPaymentToken'];
};

/**
 * Reset the selected payment token to Perps balance (null).
 * Call when leaving the Perps order view so the next visit defaults to Perps balance.
 */
export type PerpsControllerResetSelectedPaymentTokenAction = {
  type: `PerpsController:resetSelectedPaymentToken`;
  handler: PerpsController['resetSelectedPaymentToken'];
};

/**
 * Get saved order book grouping for a market
 *
 * @param symbol - Market symbol
 * @param providerId - Optional venue the grouping was saved for. Defaults to
 * the live effective venue (active/saved default before initialization).
 * @returns The saved grouping value or undefined if not set
 */
export type PerpsControllerGetOrderBookGroupingAction = {
  type: `PerpsController:getOrderBookGrouping`;
  handler: PerpsController['getOrderBookGrouping'];
};

/**
 * Save order book grouping for a market on a venue
 *
 * @param symbol - Market symbol
 * @param grouping - Price grouping value
 * @param providerId - Optional venue to key the grouping under. Defaults to
 * the live effective venue (active/saved default before initialization).
 */
export type PerpsControllerSaveOrderBookGroupingAction = {
  type: `PerpsController:saveOrderBookGrouping`;
  handler: PerpsController['saveOrderBookGrouping'];
};

/**
 * Get the saved margin mode (Isolated/Cross) for a market on the current
 * network. Clients should still let a venue-enforced mode take priority.
 *
 * @param symbol - Market symbol
 * @param providerId - Optional venue the mode was saved for. Defaults to the
 * live effective venue (active/saved default before initialization).
 * @returns The saved margin mode or undefined if not set
 */
export type PerpsControllerGetMarginModeAction = {
  type: `PerpsController:getMarginMode`;
  handler: PerpsController['getMarginMode'];
};

/**
 * Save the margin mode (Isolated/Cross) picked for a market on a venue on
 * the current network. Values other than `isolated` or `cross` are ignored.
 *
 * @param symbol - Market symbol
 * @param marginMode - Margin mode to persist
 * @param providerId - Optional venue to key the mode under. Defaults to the
 * live effective venue (active/saved default before initialization).
 */
export type PerpsControllerSaveMarginModeAction = {
  type: `PerpsController:saveMarginMode`;
  handler: PerpsController['saveMarginMode'];
};

/**
 * Toggle watchlist status for a market.
 *
 * Updates local state immediately (optimistic UI) and then syncs the new
 * watchlist to AuthenticatedUserStorageService.  If the remote write fails,
 * the local state is reverted so it stays consistent with AUS.
 *
 * When the user is unauthenticated, or the active provider is not yet
 * supported by the AUS schema, the controller continues operating with
 * local-persisted state only — no error is surfaced to the caller.
 *
 * Watchlist markets are stored per network (testnet/mainnet).
 *
 * @param symbol - The trading pair symbol.
 * @param marketKey - Optional cross-venue key for a grouped market.
 * @param venues - Original rows from the group, used to match a legacy favorite.
 * @param legacyProvider - Venue that owned saved symbols before grouping.
 */
export type PerpsControllerToggleWatchlistMarketAction = {
  type: `PerpsController:toggleWatchlistMarket`;
  handler: PerpsController['toggleWatchlistMarket'];
};

/**
 * Check if a market is in the watchlist on the current network
 *
 * @param symbol - The trading pair symbol.
 * @param marketKey - Optional cross-venue key for a grouped market.
 * @param venues - Original rows from the group, used to match a legacy favorite.
 * @param legacyProvider - Venue that owned saved symbols before grouping.
 * @returns Whether the reference is saved.
 */
export type PerpsControllerIsWatchlistMarketAction = {
  type: `PerpsController:isWatchlistMarket`;
  handler: PerpsController['isWatchlistMarket'];
};

/**
 * Get all watchlist markets for the current network
 *
 * @returns Saved market references for the current network.
 */
export type PerpsControllerGetWatchlistMarketsAction = {
  type: `PerpsController:getWatchlistMarkets`;
  handler: PerpsController['getWatchlistMarkets'];
};

/**
 * Record that the user viewed a market.
 *
 * The market reference is prepended to the per-network recently-viewed list (newest-first).
 * Any existing entry for the same reference, or for its legacy alias, is
 * removed first so there are no duplicates. The list is then capped at
 * PERPS_CONSTANTS.RecentlyViewedMarketsLimit.
 *
 * @param symbol - The trading pair symbol (e.g. 'BTC', 'ETH', 'xyz:TSLA').
 * @param marketKey - Optional cross-venue key for a grouped market.
 * @param venues - Original rows from the group, used to match a legacy entry.
 * @param legacyProvider - Venue that owned saved symbols before grouping.
 */
export type PerpsControllerRecordMarketViewedAction = {
  type: `PerpsController:recordMarketViewed`;
  handler: PerpsController['recordMarketViewed'];
};

/**
 * Get recently viewed markets for the current network.
 *
 * Returns up to PERPS_CONSTANTS.RecentlyViewedMarketsLimit references, ordered
 * newest-first, filtered to entries within the last
 * PERPS_CONSTANTS.RecentlyViewedMarketsTtlMs (24 hours). Returns an empty
 * array when no qualifying entries exist.
 *
 * @returns Ordered array of saved market references.
 */
export type PerpsControllerGetRecentlyViewedMarketsAction = {
  type: `PerpsController:getRecentlyViewedMarkets`;
  handler: PerpsController['getRecentlyViewedMarkets'];
};

/**
 * Check if the controller is currently reinitializing
 *
 * @returns true if providers are being reinitialized
 */
export type PerpsControllerIsCurrentlyReinitializingAction = {
  type: `PerpsController:isCurrentlyReinitializing`;
  handler: PerpsController['isCurrentlyReinitializing'];
};

/**
 * Union of all PerpsController action types.
 */
export type PerpsControllerMethodActions =
  | PerpsControllerGetCachedMarketDataForActiveProviderAction
  | PerpsControllerGetCachedUserDataForActiveProviderAction
  | PerpsControllerGetUserDataSnapshotAction
  | PerpsControllerInitAction
  | PerpsControllerGetActiveProviderAction
  | PerpsControllerGetAccountSupportAction
  | PerpsControllerGetExchangeAccountStatusAction
  | PerpsControllerRefreshVenueAccountAction
  | PerpsControllerResolveWithdrawalRouteAction
  | PerpsControllerGetActiveProviderOrNullAction
  | PerpsControllerGetOrderCapabilitiesAction
  | PerpsControllerGetMarginModeLockAction
  | PerpsControllerGetMarginAdjustmentLimitsAction
  | PerpsControllerGetMarketMetaAction
  | PerpsControllerSubscribeToMarketMetaAction
  | PerpsControllerSubscribeToMarginAdjustmentLimitsAction
  | PerpsControllerSubscribeToConnectionLatencyAction
  | PerpsControllerSubscribeToFeeRatesAction
  | PerpsControllerSubscribeToTradingAgentValidityAction
  | PerpsControllerGetScalePriceLadderAction
  | PerpsControllerPlaceOrderAction
  | PerpsControllerEditOrderAction
  | PerpsControllerCancelOrderAction
  | PerpsControllerGetTwapOrdersAction
  | PerpsControllerGetChaseOrdersAction
  | PerpsControllerGetChaseOrderOwnershipAction
  | PerpsControllerReconcileChaseOrderCancellationAction
  | PerpsControllerSuspendChaseOrdersAction
  | PerpsControllerCancelOrdersAction
  | PerpsControllerClosePositionAction
  | PerpsControllerClosePositionsAction
  | PerpsControllerUpdatePositionTPSLAction
  | PerpsControllerReplacePositionTPSLLegAction
  | PerpsControllerUpdateMarginAction
  | PerpsControllerFlipPositionAction
  | PerpsControllerDepositWithConfirmationAction
  | PerpsControllerDepositWithOrderAction
  | PerpsControllerClearDepositResultAction
  | PerpsControllerClearWithdrawResultAction
  | PerpsControllerUpdateWithdrawalStatusAction
  | PerpsControllerCompleteWithdrawalFromHistoryAction
  | PerpsControllerUpdateWithdrawalProgressAction
  | PerpsControllerGetWithdrawalProgressAction
  | PerpsControllerWithdrawAction
  | PerpsControllerSubmitLighterTransferAction
  | PerpsControllerGetDepositDescriptorAction
  | PerpsControllerGetWithdrawRequiredAssetAction
  | PerpsControllerUpdateDepositAmountAction
  | PerpsControllerIsDepositAccountCreationAction
  | PerpsControllerGetMaxDepositAmountAction
  | PerpsControllerGetPositionsAction
  | PerpsControllerGetOrderFillsAction
  | PerpsControllerGetPendingManualRecoveriesAction
  | PerpsControllerReviewAttachedOrderGroupsAction
  | PerpsControllerGetAttachedOrderGroupsAction
  | PerpsControllerGetRecoveredDispatchesAction
  | PerpsControllerResolveRecoveryProtectionAction
  | PerpsControllerGetScaleOrderGroupsAction
  | PerpsControllerReviewScaleOrderGroupsAction
  | PerpsControllerReviewRecoveryVenueAction
  | PerpsControllerReconcileRecoveredDispatchesAction
  | PerpsControllerAcknowledgeRecoveredDispatchAction
  | PerpsControllerGetOrdersAction
  | PerpsControllerGetOpenOrdersAction
  | PerpsControllerGetFundingAction
  | PerpsControllerGetAccountStateAction
  | PerpsControllerGetHistoricalPortfolioAction
  | PerpsControllerGetMarketsAction
  | PerpsControllerGetMarketDataWithPricesAction
  | PerpsControllerStartMarketDataPreloadAction
  | PerpsControllerStopMarketDataPreloadAction
  | PerpsControllerGetAvailableDexsAction
  | PerpsControllerFetchHistoricalCandlesAction
  | PerpsControllerCalculateLiquidationPriceAction
  | PerpsControllerPreviewPositionModifyAction
  | PerpsControllerEstimateCrossLiquidationAction
  | PerpsControllerCalculateMaintenanceMarginAction
  | PerpsControllerGetMaxLeverageAction
  | PerpsControllerValidateOrderAction
  | PerpsControllerValidateClosePositionAction
  | PerpsControllerValidateWithdrawalAction
  | PerpsControllerGetWithdrawalRoutesAction
  | PerpsControllerSetAttributionContextAction
  | PerpsControllerGetAttributionContextAction
  | PerpsControllerClearAttributionContextAction
  | PerpsControllerToggleTestnetAction
  | PerpsControllerSwitchProviderAction
  | PerpsControllerSetDefaultProviderAction
  | PerpsControllerGetCurrentNetworkAction
  | PerpsControllerGetMarketCategoriesAction
  | PerpsControllerGetWebSocketConnectionStateAction
  | PerpsControllerSubscribeToConnectionStateAction
  | PerpsControllerGetProviderHealthAction
  | PerpsControllerSubscribeToProviderHealthAction
  | PerpsControllerReconnectAction
  | PerpsControllerGetStreamSnapshotAction
  | PerpsControllerResubscribeStreamsAction
  | PerpsControllerSubscribeToPricesAction
  | PerpsControllerSubscribeToPositionsAction
  | PerpsControllerSubscribeToOrderFillsAction
  | PerpsControllerSubscribeToTwapOrdersAction
  | PerpsControllerSubscribeToLiveTwapOrdersAction
  | PerpsControllerSubscribeToChaseOrderListsAction
  | PerpsControllerSubscribeToOrdersAction
  | PerpsControllerSubscribeToAccountAction
  | PerpsControllerSubscribeToOrderBookAction
  | PerpsControllerSubscribeToAvailableToTradeAction
  | PerpsControllerGetPublicTradesAction
  | PerpsControllerSubscribeToPublicTradesAction
  | PerpsControllerSubscribeToCandlesAction
  | PerpsControllerSubscribeToOICapsAction
  | PerpsControllerSetLiveDataConfigAction
  | PerpsControllerCalculateFeesAction
  | PerpsControllerSetAgentSignerAction
  | PerpsControllerClearAgentSignersAction
  | PerpsControllerPrepareTradingWalletAction
  | PerpsControllerApproveSubscriptionBuilderFeeAction
  | PerpsControllerInvalidateSubscriptionBenefitsAction
  | PerpsControllerDisconnectAction
  | PerpsControllerStartEligibilityMonitoringAction
  | PerpsControllerStopEligibilityMonitoringAction
  | PerpsControllerRefreshEligibilityAction
  | PerpsControllerGetBlockExplorerUrlAction
  | PerpsControllerIsFirstTimeUserOnCurrentNetworkAction
  | PerpsControllerMarkTutorialCompletedAction
  | PerpsControllerMarkFirstOrderCompletedAction
  | PerpsControllerResetFirstTimeUserStateAction
  | PerpsControllerClearPendingTransactionRequestsAction
  | PerpsControllerGetTradeConfigurationAction
  | PerpsControllerSaveTradeConfigurationAction
  | PerpsControllerSavePendingTradeConfigurationAction
  | PerpsControllerGetPendingTradeConfigurationAction
  | PerpsControllerClearPendingTradeConfigurationAction
  | PerpsControllerGetMarketFilterPreferencesAction
  | PerpsControllerSaveMarketFilterPreferencesAction
  | PerpsControllerGetMaxSlippageAction
  | PerpsControllerSetMaxSlippageAction
  | PerpsControllerGetOrderBookPreferencesAction
  | PerpsControllerSetOrderBookPreferencesAction
  | PerpsControllerGetSelectedOrderTypeAction
  | PerpsControllerSetSelectedOrderTypeAction
  | PerpsControllerGetVisibleCandleCountAction
  | PerpsControllerSetVisibleCandleCountAction
  | PerpsControllerGetProLayoutPreferencesAction
  | PerpsControllerSetProLayoutPreferencesAction
  | PerpsControllerSetPerpsModeAction
  | PerpsControllerSetSelectedPaymentTokenAction
  | PerpsControllerResetSelectedPaymentTokenAction
  | PerpsControllerGetOrderBookGroupingAction
  | PerpsControllerSaveOrderBookGroupingAction
  | PerpsControllerGetMarginModeAction
  | PerpsControllerSaveMarginModeAction
  | PerpsControllerToggleWatchlistMarketAction
  | PerpsControllerIsWatchlistMarketAction
  | PerpsControllerGetWatchlistMarketsAction
  | PerpsControllerRecordMarketViewedAction
  | PerpsControllerGetRecentlyViewedMarketsAction
  | PerpsControllerIsCurrentlyReinitializingAction;
