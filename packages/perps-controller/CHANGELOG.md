# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Add the error codes `SIGNING_HARDWARE_NOT_CONNECTED`, `SIGNING_REJECTED`, `SIGNING_BLIND_SIGNING_DISABLED`, `SIGNING_ACCOUNT_UNSUPPORTED` and `SIGNING_FAILED` for a wallet that fails to sign a HyperLiquid action ([#12250](https://github.com/MetaMask/core/pull/12250))
  - `PERPS_ERROR_COPY` has an entry for each, telling the user what to do next. Clients that translate error codes should handle them, or keep a catch-all for unknown codes.
- Add `attachErrorLogData` and `getErrorLogData` to `utils/errorContext`, which carry context such as the keyring type on a provider error to the layer that logs it ([#12250](https://github.com/MetaMask/core/pull/12250))
- Add the `MarginRemovalBlockedReason` type ([#12263](https://github.com/MetaMask/core/pull/12263))
- Lighter implements `getMarginAdjustmentLimits`: `maxAdd` is the account's available collateral (truncated to micro-USDC), `maxRemove` is the allocated margin above the position's initial margin (a conservative estimate; Lighter does not document its removal boundary), a cross position is `not_isolated` and a failed account read is `account_unknown` ([#12263](https://github.com/MetaMask/core/pull/12263))
- `getMarginAdjustmentLimits` and `subscribeToMarginAdjustmentLimits` set `removeBlockedReason: 'reduce_position'` (with `maxRemove: '0'`) on a HyperLiquid market that does not allow removing isolated margin, so clients can tell the user to reduce the position instead ([#12263](https://github.com/MetaMask/core/pull/12263))

### Changed

- **BREAKING:** Aggregated (multi-provider) mode now follows the version-gated `perpsLighterProviderEnabled` remote feature flag, and `perpsMultiProviderModeEnabled` is no longer read ([#12262](https://github.com/MetaMask/core/pull/12262))
  - A direct provider migrates to aggregated mode when `perpsLighterProviderEnabled` is on, and `enabled: false` (or a failed version gate) restores direct mode, also on a connected session. A missing flag or flags that are not loaded yet do not trigger a rollback
  - Clients must set `minimumVersion` on `perpsLighterProviderEnabled` to the first release that no longer calls `switchProvider` automatically (see the README's multi-provider rollout prerequisites)
- **BREAKING:** `PerpsErrorCode` adds `MARGIN_NOT_ISOLATED`, `MARGIN_ADD_EXCEEDS_AVAILABLE` and `MARGIN_REMOVE_REQUIRES_REDUCE`, with copy in `PERPS_ERROR_COPY` ([#12263](https://github.com/MetaMask/core/pull/12263))
  - Add the three codes to any exhaustive map over `PerpsErrorCode` (`Record<PerpsErrorCode, ...>`), such as Extension's `translate-perps-error.ts` and Terminal's refusal mapper, and add their locale strings.
- **BREAKING:** `MarginAdjustmentLimitsUnavailableReason` adds `not_isolated`. HyperLiquid `getMarginAdjustmentLimits` and `subscribeToMarginAdjustmentLimits` now report a cross-margin position as `not_isolated` instead of `no_isolated_position`, which now means only that the market has no position ([#12263](https://github.com/MetaMask/core/pull/12263))
  - Handle `not_isolated` wherever you switch on the reason: hide or disable margin editing and explain that the position uses cross margin.
- HyperLiquid `getMarginAdjustmentLimits` and `subscribeToMarginAdjustmentLimits` deduct open positions' unrealized losses from the Unified and Portfolio Margin `maxAdd` (free spot USDC). The spot `hold` leaves them out, and the venue refused a MAX of the bare free balance with `INSUFFICIENT_MARGIN` ([#12263](https://github.com/MetaMask/core/pull/12263))
- HyperLiquid `getMarginAdjustmentLimits` truncates `maxAdd` to micro-USDC, so the offered maximum never exceeds the free margin ([#12263](https://github.com/MetaMask/core/pull/12263))
- HyperLiquid `updateMargin` checks the request against the same limits before calling the venue. It returns `MARGIN_NOT_ISOLATED` for a cross position, `MARGIN_ADD_EXCEEDS_AVAILABLE` for an add above `maxAdd` (replacing the `spendableBalance` check, which did not match the venue on Standard accounts), and `MARGIN_REMOVE_REQUIRES_REDUCE` for a removal on a market that does not allow it. When the limits or market read fails or returns no limits, the venue decides as before. The amount is converted once to a signed micro-USDC integer, truncated toward zero, and that integer is both checked and sent; an amount below 0.000001 USDC is refused ([#12263](https://github.com/MetaMask/core/pull/12263))
- Lighter `updateMargin` returns `MARGIN_NOT_ISOLATED` for a cross position and `MARGIN_ADD_EXCEEDS_AVAILABLE` for an add above available collateral, as both `error` and `errorCode`, instead of free-text errors ([#12263](https://github.com/MetaMask/core/pull/12263))
- `LighterProvider.previewPositionModify` now projects isolated and Cross positions instead of returning `unsupported`. Cross margin uses the mark price, and previews retain the exact live fraction when placement would skip a leverage update, including an explicit matching margin mode at the same leverage. Cross liquidation is withheld for Unified Trading Accounts and enabled non-USDC margin assets. Margin and liquidation are independently unavailable when their inputs are missing or Lighter's isolated margin release is unknown. Previews never reuse a client position after an account read fails. ([#11865](https://github.com/MetaMask/core/pull/11865))
- Lighter order placement skips `UpdateLeverage` when the order explicitly matches an open position's margin mode and the requested leverage differs from the reported leverage by less than `0.5x`. The position keeps its exact live initial margin fraction. ([#11865](https://github.com/MetaMask/core/pull/11865))

### Fixed

- Lighter Chase snapshots omit `restingPrice` and `distanceChasedBps` until a child has rested on the venue, and keep reporting the last rested price during pending or refused reprices, matching the `ChaseOrder` contract and the Hyperliquid snapshot. On both venues, `distanceChasedBps` now rounds exact half-basis-point moves up without floating-point rounding errors. ([#12125](https://github.com/MetaMask/core/pull/12125))
  - Journals written before this update did not record whether a child rested. For those observations, snapshots treat non-terminal children as rested, including pending children. For terminal children, snapshots count them as rested only if they have a recorded fill, so a child that rested and was canceled without filling may no longer contribute a price or distance.
- Return empty Lighter fills, funding, ledger, and deposit/withdrawal history for confirmed unregistered wallets, including in strict mode, while preserving retryable lookup failures. ([#12268](https://github.com/MetaMask/core/pull/12268))
- Make the MetaMask tier move work against Lighter mainnet: the move now sends the `mm-base` `new_tier` value the venue accepts for the MetaMask Base tier, it runs on every wallet load and switch (once the key is ready), and it proceeds only once the account's `ApproveIntegrator` approval of the client's integrator account is confirmed — Lighter grants the private MetaMask tier only to accounts that have approved the integrator (Partner Attribution). ([#12207](https://github.com/MetaMask/core/pull/12207))
  - A Standard account that has not confirmed the approval is asked for it when its key becomes ready — once per session per account, with a declined or failed attempt remembered so the next setup does not prompt again; a read that confirms the approval re-kicks the deferred move. The move starts no signature itself.
  - The move and the approval run only on a session whose venue key is already set up: a passive read (an account view on a fresh device) never starts a key registration or its signature.
  - The approval's `personal_sign` no longer holds the account's venue write lock: orders, cancels and closes go out while the prompt is open. A write that uses the approval's nonce in the meantime supersedes the signed approval, which is then not sent; the next setup asks again.
  - A venue integrator refusal (including 62012) invalidates the cached tier and approval state but no longer starts an approval: the signature only comes from the guided pre-trade session or the signer setup.
  - The account's first order waits, bounded, for a move that is on its way to land and then signs with its integrator; it does not wait when no move or approval is in flight, and on a decline, a timeout, or a wallet switch it proceeds integrator-less, which the Standard tier accepts.
  - The venue's `mm-base` tier name now classifies as `metamask_base`; a tier name this client does not map classifies as `unknown`, and the move postpones on it instead of acting, so only confirmed Standard accounts are ever moved. The pre-dispatch tier read is always fresh, so an unavailable refresh postpones instead of moving on a cached tier.
- Charge at least the venue's 1 bp minimum integrator fee per side on Lighter orders signed by an account on a MetaMask tier: Lighter refuses attributed orders with a lower fee on either side, so a reward or subscription discount can no longer waive a side below the minimum. ([#12207](https://github.com/MetaMask/core/pull/12207))
  - `LIGHTER_INTEGRATOR_FEE_FLOORS` now floors every MetaMask-tier side at the new `LIGHTER_INTEGRATOR_MIN_MM_TIER_FEE_TICKS` (1 bp), and the fee quote reports the raised floor so previews cannot drift from the signed fee.
  - The fee quote reports no fee when an approval or platform cap sits below the minimum, because no valid fee can be signed under it.
- Stop signing integrator-less Lighter orders from MetaMask-tier accounts: the venue refuses them with 62012 ("account tier requires orders to carry its integrator with at least the minimum fees"). ([#12207](https://github.com/MetaMask/core/pull/12207))
  - The order entries warm the fee state before the write — a fresh tier read plus, on a MetaMask tier, the account's approval of the collector.
  - On a MetaMask tier, an order whose attribution cannot be resolved (an unconfirmed or expired approval, a full approved-integrator list, unverifiable caps, or caps below the 1 bp minimum) fails locally before any venue write — leverage updates and TP/SL cancellations included — with `INTEGRATOR_APPROVAL_REQUIRED`, `INTEGRATOR_APPROVAL_SLOTS_FULL` or `INTEGRATOR_FEE_REJECTED`, the same codes the venue's refusals map to.
  - A native edit whose recorded attribution is no longer usable (including a record below the 1 bp minimum) re-signs the account's current fee within the approval and caps, or fails the same way when that cannot be resolved.
  - 62012 now surfaces as `INTEGRATOR_FEE_REJECTED` and invalidates the cached tier and approval state like the other integrator refusals.
- Keep cross-venue market pairing when a Terminal global snapshot expires while a read is still pending. The live rows that replace an expired snapshot now keep its `marketKey`, `priceScale` and display fields, and `getMarkets` keeps its identity, so BTC and other shared markets no longer show up once per venue. Prices, funding, volume and open interest stay live. ([#12217](https://github.com/MetaMask/core/pull/12217))
- Report why the wallet failed to sign a HyperLiquid order, close, cancel, margin, TP/SL update or withdrawal instead of `UNKNOWN_ERROR` ([#12250](https://github.com/MetaMask/core/pull/12250))
  - The HyperLiquid SDK wraps every wallet failure in "Failed to sign the typed data using the wallet" and keeps the reason in `cause`. The whole `cause` chain is now read, and the result's `error` and `errorCode` name the reason: a disconnected hardware wallet, a rejected or cancelled signature (including a cancelled QR scan), blind signing turned off, an account that cannot sign typed data, or a locked keyring (`KEYRING_LOCKED`). Any other wallet failure is `SIGNING_FAILED`.
  - A TP/SL update or clear whose cancel of the old protection could not be signed keeps the old protection and returns that signing code instead of `TPSL_UPDATE_FAILED` or `TPSL_PROTECTION_LOST`.
  - A declined HyperLiquid withdrawal returns `SIGNING_REJECTED`.
  - A scale cancel whose order-ID and client-order-ID batches both failed to be signed returns the signing code. When one batch was signed and sent and the other was not, it still returns `ORDER_STRATEGY_CANCEL_INCOMPLETE`.
  - The error logged for a signing failure now includes the `keyringType` of the account that was asked to sign, read together with the signing address before any agent lookup. It is omitted when that account is not known or the wallet's error cannot take it.
- Report the HyperLiquid connection as `connecting` while the SDK reconnects a dropped WebSocket (lost network or unanswered keepalive ping), as `connected` once the socket reopens, and as `disconnected` once the SDK stops retrying. Before this, `getConnectionState()` and `subscribeToConnectionState` listeners stayed at `connected` through the outage and after the SDK gave up. After the SDK gives up, `disconnect()` still tears down its dead transport, so the next `initialize()` opens a new socket. ([#12252](https://github.com/MetaMask/core/pull/12252))
- Discard a HyperLiquid reconnect that finishes after a newer `disconnect()` or reconnect: it no longer sets the connection state, publishes WebSocket clients, closes the newer connection's transport, or schedules a retry that reconnects after an intentional disconnect. A `reconnect()` whose new socket closes while subscriptions are restored now retries instead of reporting `connected`, and the provider no longer resets stream channels when a disconnect starts during that restore. ([#12252](https://github.com/MetaMask/core/pull/12252))

## [31.0.0]

### Added

- Add `getSpendableBalanceForMarket({ accountState, symbol, positions })`, returning `{ spendableBalance }`: the balance one order in that market can draw on. For a Standard HyperLiquid account it is the market's own DEX balance (read from either the `getAccountState` or the account stream breakdown), plus the largest single other DEX balance for a HIP-3 market (what auto-transfer can bring in). Unified and portfolio-margin accounts keep `AccountState.spendableBalance`. `spendableBalance` is `undefined` when that DEX balance is unknown (including a Standard account state without a per-DEX breakdown, such as the standalone `getAccountState` read), or when a Standard account already holds a position in the HIP-3 market; keep the Max unavailable then. Use it when the side's `availableToTrade` is unavailable. ([#12248](https://github.com/MetaMask/core/pull/12248))
- Add optional `isBuy`, `maxSlippageBps`, `feeRate` and `marginTiers` to `getMaxAllowedAmount`, so the offered Max covers margin at the submitted price plus the fee. Callers that omit them get the previous result. ([#12248](https://github.com/MetaMask/core/pull/12248))
  - `isBuy: true` budgets a market buy's margin at the price it is submitted at: the market price plus `maxSlippageBps` (default `ORDER_SLIPPAGE_CONFIG.DefaultMarketSlippageBps`, 3%), on the venue price grid.
  - `feeRate` (from `calculateFees`) budgets the fee on the submitted notional. Do not also take fees off the balance you pass.
  - `marginTiers` (from `MarketInfo`) caps leverage by the margin tier the order's submitted notional falls in.
- Add optional `LighterSignerBridge.getReplaceableKeyIndices` so a bridge that generates Lighter keys locally can have its new key registered into an occupied slot it owns (an old key, an expired session key). The provider registers it through its nonce ledger and pending registration record, and only while the slot still holds the listed public key. With the hook present and nothing recoverable, the provider registers into a free slot instead of refusing. `getRecoverableKeyIndices` docs now say such a bridge reports only slots its current key was registered in. ([#12205](https://github.com/MetaMask/core/pull/12205))

### Changed

- **BREAKING:** Remove the `useTerminalApi` option from `GetMarketsParams` and `GetMarketDataWithPricesParams`. Direct HyperLiquid reads now always use the Terminal API and fall back to the provider when a Terminal request fails; aggregated and Lighter reads are unchanged. ([#12214](https://github.com/MetaMask/core/pull/12214))
  - Stop passing `useTerminalApi` to `getMarkets` and `getMarketDataWithPrices`.
  - The `useTerminalApi` tag is no longer set on the `GetMarkets` and `GetMarketDataWithPrices` traces.
- Import the moved helpers from `@metamask/byte-utils` and `@metamask/type-utils` instead of `@metamask/utils` ([#12228](https://github.com/MetaMask/core/pull/12228))

### Fixed

- Always set `error_message` on failed `Perp Trade Transaction`, `Perp Position Close Transaction`, `Perp Order Cancel Transaction` and `Perp Risk Management` events, keeping `failure_reason` and `price_delta_bps` on typed close rejections; a batch summary reports the first item message, then the batch error, then a code ([#12249](https://github.com/MetaMask/core/pull/12249))
  - Batch cancel and batch close failures now report the first per-item error, then the batch error. Before, they set `error_message` only when the batch threw. When the provider has no batch method, the summary classifies the raw per-item failures, so a rejection with no message reports a code rather than the `Unknown error` returned in the item.
  - A failure with no usable message now reports a `<site>:<class>` code instead of dropping the property or sending `Unknown error`. Examples: `cancel_order:nullish_thrown`, `close_position:empty_error_message`, `cancel_orders_batch:all_results_failed`, `update_tpsl:empty_result_error`.
  - Returned results, thrown errors and event names are unchanged.
- Send Lighter's current positions to a `subscribeToPositions` listener that joins after another account stream (such as fills or account) already received the positions snapshot, including an empty list for an account with no open positions. Before, such a listener on a flat account received nothing and stayed loading. After a wallet switch, the previous wallet's positions are no longer replayed: `subscribeToPositions` checks the selected wallet before replaying, and the switch retires the replay before it notifies existing listeners. ([#12247](https://github.com/MetaMask/core/pull/12247))
- Stop converting Lighter WebSocket open interest to USD a second time. The `market_stats` stream already reports it in USD, so `PriceUpdate.openInterest` was multiplied by the mark price and BTC showed in trillions. REST polling is unchanged: `orderBookDetails` reports base units and is still converted at the last trade price. ([#12206](https://github.com/MetaMask/core/pull/12206))

## [30.0.0]

### Added

- Add the public constant `LIGHTER_FIRST_DEPOSIT_CAP_PERCENT` (`bigint`, `90n`) in `lighterConfig.ts`: the percentage of available collateral a first Lighter deposit may use, consumed by the max-deposit calculation. It is a `bigint`, not a plain `number`, so callers doing percent math must use `BigInt` semantics. ([#12172](https://github.com/MetaMask/core/pull/12172))
- Seed confirmed per-venue balances, including `withdrawableBalance`, at initialization and wallet changes even when the venue is not active. Refreshing a venue removes its old balance until a new read or stream update confirms it. Provider rebuilds clear balances and registration before reseeding the remaining venues. ([#12172](https://github.com/MetaMask/core/pull/12172))
- Publish non-persisted `exchangeAccountStatuses` for the selected wallet (`loading`, `ready`, or `error` with a stable code in `error`). Entries refill after account, network, and provider changes. `refreshVenueAccount` refreshes both balance and registration after a deposit or withdrawal settles, or retries a failed read. It reports `ready`, `error`, or `skipped` if superseded. It rejects with `NO_ACCOUNT_SELECTED` if no wallet is selected. `getExchangeAccountStatus` remains a read-only query. ([#12172](https://github.com/MetaMask/core/pull/12172))
- Add provider-routed `getDepositDescriptor`, `getWithdrawRequiredAsset`, `updateDepositAmount`, `isDepositAccountCreation`, and `getMaxDepositAmount` actions. Lighter confirmations are mainnet-only; these actions reject testnet with `PROVIDER_NOT_AVAILABLE`. Empty and zero amounts produce a non-submittable draft that clients must rebuild with a valid amount. Withdrawal descriptors keep the Ethereum or Arbitrum USDC confirmation token and identify Lighter as the balance source. MAX applies the first-deposit cap and reports `DEPOSIT_MINIMUM_AMOUNT` with the minimum when the balance cannot fund a deposit. Invalid edits return a blocking error code instead of reusing old calldata. ([#12172](https://github.com/MetaMask/core/pull/12172))
- Add `DEPOSIT_AMOUNT_INVALID` for invalid or below-minimum deposit amounts and invalid MAX inputs, and `DEPOSIT_INVALID_CALLDATA` for a matched confirmation that cannot be safely edited. Add Lighter wire constants `LIGHTER_USDC_ASSET_ID`, `ERC20_APPROVE_SELECTOR`, `LIGHTER_L1_DEPOSIT_SELECTOR`, `LIGHTER_L1_USDC_ASSET_INDEX`, `LIGHTER_PERPS_ROUTE_TYPE`, and `LIGHTER_USDC_DECIMALS` to the constants exports. Use the builders rather than duplicating these values or cap math. ([#12172](https://github.com/MetaMask/core/pull/12172))
- Add optional `level` and `fingerprint` fields to the `PerpsLogger` error options, letting callers report at a lower severity and group related reports away from the default stack-trace grouping; consumers that do not forward the fields keep their existing behaviour. ([#12105](https://github.com/MetaMask/core/pull/12105))

### Changed

- **BREAKING:** `PerpsControllerState` now requires the `exchangeAccountStatuses` map. Complete typed fixtures should spread `getDefaultPerpsControllerState()` or set `exchangeAccountStatuses: {}`. Persisted and partial constructor state can still omit the map. ([#12172](https://github.com/MetaMask/core/pull/12172))
- Match abort errors anywhere in an error's `cause` chain: `isAbortError` now also returns true when the original abort rides as the `cause` of an SDK transport error (for example an `HttpRequestError` wrapping "Request aborted"), not only when the abort is the caught error itself. ([#12105](https://github.com/MetaMask/core/pull/12105))

### Fixed

- Speed up `HyperLiquidProvider.getMarkets` for wallets without a Hyperliquid account: it no longer runs the unified account setup, whose wallet check was repeated over the network (about 2 s) on every call. Trading actions, `getAccountSupport` and `getMarketDataWithPrices` still run it. ([#12192](https://github.com/MetaMask/core/pull/12192))
- Stop `PerpsController.init()` from waiting on in-flight standalone HyperLiquid reads: the standalone provider is now retired in the background, so provider creation and the streams gated on it no longer wait on slow startup preloads. ([#12185](https://github.com/MetaMask/core/pull/12185))
- Discard a pending balance refresh when the same venue’s account stream fails before its first update. ([#12178](https://github.com/MetaMask/core/pull/12178))
- Sign Lighter perps withdrawals with USDC asset ID 3 and route testnet withdrawals to Sepolia. ([#12178](https://github.com/MetaMask/core/pull/12178))
- Stop reporting device-side network failures to Sentry from Perps connection-error reporting: DNS resolution failures, offline devices, connection resets/closes and request timeouts — including iOS `NSURLErrorDomain` codes, Android Cronet connectivity codes, and the Hyperliquid SDK's `HttpRequestError` wrappers around them — are downgraded to debug logging by the HyperLiquid subscription service and by the Perps controller's `PerpsConnectionManager`-tagged error reporting, while order, position and other reporting is unchanged. TLS/certificate failures and genuine Hyperliquid API errors remain reportable. ([#12105](https://github.com/MetaMask/core/pull/12105))
- Report device-side network failures of the Terminal API market fetches to Sentry as warnings in a separate group: the browser fetch rejections (`TypeError: Failed to fetch`, `NetworkError when attempting to fetch resource`, `Load failed`), expected aborts and `TerminalMarketService`'s own fetch timeouts carry the `terminal_error_class` tag (`network_unreachable` / `timeout` / `abort`) and a `['perps', 'terminal-api', <method>, <class>]` fingerprint, and are rate-limited to once per service instance per method and error class. Real API failures — non-2xx responses and response-schema validation problems — still report at error severity with the default grouping. ([#12105](https://github.com/MetaMask/core/pull/12105))

## [29.1.1]

### Fixed

- Report take profit and stop loss on Lighter positions. Positions from the stream and from `getPositions` now carry `takeProfitPrice`, `stopLossPrice`, their counts and trigger orders, read from the open reduce-only trigger orders. They used to always report none, so clients dropped a TP/SL after the next update and could cancel the other leg when editing one. The TP/SL of a resting entry order is not counted until that entry fills, and Lighter orders now expose their parent order as `parentOrderId` only while that parent is still open. ([#12098](https://github.com/MetaMask/core/pull/12098))
- Resolve the market symbol of Lighter stream orders received before market metadata loaded. They carried the numeric market index as their symbol. ([#12098](https://github.com/MetaMask/core/pull/12098))

## [29.1.0]

### Added

- Add the MetaMask integrator fee on Lighter orders: a Standard account the provider moves to the MetaMask tier now pays MetaMask's 10 bps retail fee on Lighter perps trades, charged through Lighter's Partner Attribution (`integratorAccountIndex` / `integratorTakerFee` / `integratorMakerFee` tx attributes) and credited to the client's configured fee collector. ([#12077](https://github.com/MetaMask/core/pull/12077))
  - Clients pass their collector per network through `providerCredentials.lighter.integratorAccountIndexMainnet` / `integratorAccountIndexTestnet`; with no index configured the provider charges nothing.
  - The fee is resolved through the unified fee resolver scoped to `lighter`, so rewards, grants and the subscription waiver discount it exactly as they discount the HyperLiquid builder fee; the resolved rate is quantized on the same tenths-of-a-basis-point grid and raised to the tier's floor (the tier's venue fee plus the MetaMask fee must reach Lighter's public Premium fee) and clamped to the approved and platform maxima.
  - The provider requests the user's `ApproveIntegrator` approval (tx type 45, L1-signed) inside `prepareTradingWallet` for the platform maximum with perps-only spot caps of zero and a long expiry; approval state refreshes from the account's `approvedIntegrators[]` on every account read, and in-flight approvals are deduplicated with a refusal cache like the HyperLiquid builder-fee approval.
  - Every Lighter order signing site — create, grouped (attached TP/SL and OCO), Scale rungs, batch close, position TP/SL replacement, Chase and native-TWAP probes, and native edit — attaches the attribution through one shared helper, only while the account is on a MetaMask tier, the approval covers this collector and has not expired, and a collector is configured; otherwise the order signs without a fee, exactly as before. An edit re-signs the attribution its order was created with, from a bounded per-account placement record.
  - `calculateFees` reports the fee the order will sign (`chargesMetamaskBuilderFee: true`, the floor and cap the signing path clamps to via the new optional `metamaskFeeFloorRate` / `metamaskFeeCapRate` fields on `FeeCalculationResult`), and `applyFeeResolution` applies both bounds so a preview cannot drift from the charged fee.
  - Lighter fill rows' integrator fee ticks (`integrator_taker_fee` / `integrator_maker_fee` and their collector indexes) are parsed fail-closed: the fill's `fee` now includes the integrator charge, and the integrator portion is surfaced on the new optional `OrderFill.metamaskFee` field.
  - Venue integrator refusals surface as structured codes — `INTEGRATOR_APPROVAL_REQUIRED` (21149), `INTEGRATOR_APPROVAL_SLOTS_FULL` (21145) and `INTEGRATOR_FEE_REJECTED` (21150 / 21152 / 21520) — with client copy; a refusal invalidates the cached tier and approval state (a forced re-read prices the next order), the failed order is never blindly retried with the fee, and approval failures report to the error logger under the new `integrator_approval` action.
  - Add `LighterClientService.getSystemConfig`: the venue's integrator fee caps, which size approvals and bound the signed fees.
- Add the `scopeToChangedQuote` option to `processBboData`: publish only a quote that differs from the one in the price cache, and notify only that symbol's subscribers. Without it, every frame publishes and notifies all subscribers as before. ([#12061](https://github.com/MetaMask/core/pull/12061))

### Fixed

- Notify only the ticking symbol's price subscribers on a Hyperliquid best bid and offer tick, and only when it changes the published quote. Each tick used to redeliver every subscribed price. ([#12061](https://github.com/MetaMask/core/pull/12061))
- Apply Lighter order book deltas in place and select the best levels without sorting the whole book, building one book per requested depth. Busy Lighter markets no longer saturate the JS thread. ([#12061](https://github.com/MetaMask/core/pull/12061))

## [29.0.0]

### Added

- Add `LighterClientService.changeAccountTier`: move an account to another tier with `POST /api/v1/changeAccountTier`, form-encoded and authenticated with the account's own auth token. The request tier must carry a venue-confirmed `new_tier` value (the MetaMask Base tier's value is `metamask`); tiers without one are refused locally. The tier mapping now classifies the venue's `metamask` tier value as `metamask_base`. ([#12063](https://github.com/MetaMask/core/pull/12063))
- Add the optional `httpStatus` field on `LighterApiError`, carrying the HTTP status of the response that produced the error alongside its application `code`. ([#12064](https://github.com/MetaMask/core/pull/12064))
- Add the Lighter MetaMask tier move: when the Lighter provider is enabled for the user (the client's local `providerCredentials.lighter.enabled` override, else the version-gated remote `perpsLighterProviderEnabled` flag with a venue signer bridge), the provider moves a Standard-tier account to the MetaMask Base tier through `changeAccountTier` right after its signer becomes ready. The move never blocks or fails trading: only a confirmed Standard tier is moved (Plus, Premium, MetaMask tiers and VIP are skipped), fee collector accounts are never moved (one collector wallet per client — Terminal, Mobile, Extension — skipped as one union on every network), the per-account outcome persists in the disk cache with exponential backoff and a day-long hold after a venue 4xx refusal, the endpoint's ~8 calls/minute budget is respected, failures report under the `account_tier_change` error action without ever logging the auth token, and an acceptance force-refreshes the tier snapshot. ([#12064](https://github.com/MetaMask/core/pull/12064))
- Add optional `providerId` attribution to aggregated funding and ledger updates, and expose the attribution on `UserHistoryItem`. ([#11986](https://github.com/MetaMask/core/pull/11986))
- Add `throwOnUnavailable` to fills, cached fills, funding, user history, and non-funding ledger reads. Best-effort reads remain the default. ([#11986](https://github.com/MetaMask/core/pull/11986))
  - Aggregated strict reads throw the exported `HistoryDiscoveryError` with successful rows and per-venue error codes. Narrow `error.partial.method` for typed healthy rows; a shared venue failure code is also the top-level code.
  - Direct strict venue failures retain the original cause. `HISTORY_FAILED` is the fallback code.
  - Lighter rejects invalid history scope or range with `HISTORY_INVALID_REQUEST`, uses `HISTORY_UNSUPPORTED` for account capability gates, and uses `PROVIDER_LIFECYCLE_STALE` for session cancellation.
- Accept `{ address, providerId }` in `getBlockExplorerUrl` to select the venue that owns the activity. Address-only calls still work. If the named venue is unregistered, omit the link on `PROVIDER_NOT_FOUND`. ([#11986](https://github.com/MetaMask/core/pull/11986))
- Add `WaitingChaseSettled` and the HyperLiquid provider option `onWaitingChaseSettled`: a waiting Chase (a strategy accepted while its first child is still being refused) pushes its outcome once — `outcome: 'rested'` with the first resting child's ID and price, `outcome: 'ended'` when it stops without ever resting, or `outcome: 'unconfirmed'` when teardown prevents confirmation of a submitted child. `PerpsController` hands the push to `TradingService` for the Chase analytics boundary. ([#11887](https://github.com/MetaMask/core/pull/11887))
- Add optional `PerpsProvider.getChaseOrdersForBatchCancel` to discover local `BatchCancelChase` handles. When a venue cannot list handles, `OrderDiscoveryError.chases` carries the handles discovered elsewhere; `cancelOrders` still cancels known targets and reports unresolved venues in `discoveryFailures`. ([#11887](https://github.com/MetaMask/core/pull/11887))
- Add Lighter account tiers: the provider classifies the account's fee tier from the authenticated `accountLimits` read (`user_tier`/`user_tier_name`) and exposes it as `accountTier` on `AccountState` (REST reads and stream frames) and in `getOrderCapabilities`' ready result. `accountTier` is `'unknown'` when the venue reports a tier name this client does not map yet — the private MetaMask tier names are pending confirmation ([#12038](https://github.com/MetaMask/core/pull/12038))
- Add the `ACCOUNT_TIER_CAP_REACHED` error code with client copy: Lighter's `52002` — the Standard tier's trading cap, after which only closes and reductions are accepted — now surfaces as a structured code on placement, modification and cancellation results. ([#12038](https://github.com/MetaMask/core/pull/12038))

### Changed

- **BREAKING:** Aggregated fills, cached fills, funding, user history, and non-funding ledger reads sort results newest first. Non-funding ledger reads now include all active venues. ([#11986](https://github.com/MetaMask/core/pull/11986))
  - Consumers that re-sorted these results, assumed an ascending order, or assumed non-funding ledger reads only covered one venue must update that logic.
- **BREAKING:** Hyperliquid funding no longer exposes the all-zero placeholder as `transactionHash`. ([#11986](https://github.com/MetaMask/core/pull/11986))
  - Consumers that compared against the all-zero hash, or built explorer links from it, must treat the field as absent instead.
- **BREAKING:** `ChaseOrder.restingPrice` and `ChaseOrder.distanceChasedBps` are now optional and absent while a HyperLiquid Chase has never rested. A Chase that is waiting to retry confirmed post-only would-cross refusals owns no price at all, so it no longer publishes one that nothing rests at; a Chase that rested and has since been cancelled or filled keeps its last chased price. `ChaseOrderMaxDistanceReached.restingPrice` is likewise absent when the boundary stopped a Chase with no resting child. An unmeasurable distance is also omitted even if a resting price is known. Consumers must check each field before formatting or arithmetic. ([#11887](https://github.com/MetaMask/core/pull/11887))
- **BREAKING:** `placeOrder` resolves a waiting HyperLiquid Chase with `success: true`, the strategy handle, an empty `childOrderIds` and `placement: 'waiting'`. A handle is not a venue acceptance. ([#11887](https://github.com/MetaMask/core/pull/11887))
  - Consumers must not show a fill or a resting price while `restingOrderId` is null, and must handle `placement: 'waiting'` instead of assuming a resting child exists.
- **BREAKING:** A HyperLiquid Chase stopped while nothing rests now ends `canceled` with `stopReason` carrying why (`duration_reached`, `backgrounded` or `max_distance_reached`), matching the existing Lighter contract. The `duration_reached`, `backgrounded` and `max_distance_reached` statuses keep meaning a child still rests as an ordinary limit order. ([#11887](https://github.com/MetaMask/core/pull/11887))
  - Consumers that mapped these Chase outcomes from `status` alone must also read `stopReason` for `canceled` Chases.
- Lighter funding honors time bounds and result limits across up to five pages per refresh. If more pages remain after the default one-page read or the five-page budget, the oldest matching row is marked `historyTruncated`. Best-effort aggregation keeps all available rows. Strict aggregation bounds `error.partial.rows` at the newest marked cutoff and reports `HISTORY_TRUNCATED` for the affected venue. ([#11986](https://github.com/MetaMask/core/pull/11986))
- Lighter fill history reports `isUnaggregated: true` on per-execution rows, even when `aggregateByTime` is requested. ([#11986](https://github.com/MetaMask/core/pull/11986))
- Keep a HyperLiquid Chase running across confirmed post-only would-cross refusals instead of failing it after three in a row. A would-cross refusal means nothing rested on that attempt, so the session stays active, counts once toward the active-session cap, and is cancelable by its handle (also through `cancelOrders`) even before its first child rests; the next eligible cycle reprices the unfilled amount from the latest book and rests one ALO child. Oracle-distance refusals keep their existing three-in-a-row cap, and ambiguous outcomes still never retry. ([#11887](https://github.com/MetaMask/core/pull/11887))
- A waiting Chase tracks as `submitted` only (no duplicate `submitted`, no `executed` at placement, no data-lake "open" report); `executed` and the "open" report land exactly once when the session's first child rests, pushed by the provider's `onWaitingChaseSettled` callback (wired by `PerpsController`), with the full result property set and the completion duration from submit start. A Chase that never rests gets no result event: the chase snapshot's status is its outcome. ([#11887](https://github.com/MetaMask/core/pull/11887))
- Pin the documented Lighter web signer to the official lighter-go `v1.0.16` build (WASM SHA-256 `a079dffac5af1752e301f62a369c62a2bb76c5afe10205277fb8b3fdb6977c64`, built with `go1.26.8`). The signer provenance doc records the new pins, the unchanged Schnorr exports Core uses, and the new ECDSA exports that clients must keep behind the signer boundary. ([#12041](https://github.com/MetaMask/core/pull/12041))
- Bump `@metamask/transaction-controller` from `^74.7.0` to `^74.8.0` ([#11997](https://github.com/MetaMask/core/pull/11997))
- Lighter serves regular trading accounts (account kind 0) of every fee tier instead of refusing every non-Standard account. `account_type` is the account kind, not the tier: pool accounts (public pool, staking pool, LLP) and unverifiable account rows are still refused, with kind-named errors. ([#12038](https://github.com/MetaMask/core/pull/12038))
- Lighter `calculateFees` quotes the account's own effective fee from its `accountLimits` fee ticks instead of the market metadata's default (Standard) rate, so fee-bearing tiers are no longer quoted a false zero; a tier whose limits cannot be read fails the quote instead of fabricating a rate. ([#12038](https://github.com/MetaMask/core/pull/12038))

### Fixed

- Route `fetchHistoricalCandles` by `providerId` and support it in `AggregatedPerpsProvider`, so historical candles load in multi-provider mode. ([#12032](https://github.com/MetaMask/core/pull/12032))
- Use the live Lighter mainnet and testnet explorers for account links. ([#11986](https://github.com/MetaMask/core/pull/11986))
- Reject invalid account scopes on direct Lighter history reads, even in best-effort mode. Lighter funding also rejects inverted time ranges and pages that are not ordered newest first. ([#11986](https://github.com/MetaMask/core/pull/11986))
- Public batch cancellation includes active HyperLiquid Chase handles even when no child is visible in the venue's open orders. ([#11887](https://github.com/MetaMask/core/pull/11887))
- A HyperLiquid Chase child submission with an unknown outcome is not recorded as canceled. Cancellation remains incomplete until the venue identifies the submitted child by its client order ID. ([#11887](https://github.com/MetaMask/core/pull/11887))
- Lighter fills and trade history show the fee each side actually paid: the venue row's `maker_fee`/`taker_fee` is an effective rate in fee ticks (1e6 = 100%), and the USDC fee is `usd_amount × fee_ticks / 1e6`, floored to six decimals. Nonzero fees were previously refused as unverifiable instead of displayed. ([#12038](https://github.com/MetaMask/core/pull/12038))
- Lighter fill history and fill streams accept the venue's exact order identities: the ask/bid ids of a captured mainnet trade row exceed the safe-integer range, where the JSON number is rounded, so the paired decimal-string form (`ask_id_str`/`bid_id_str`/`trade_id_str`) is the identity a fill carries and a numeric id is only accepted alongside an agreeing string form. Recorded mainnet rows previously failed validation, dropping fills. ([#12038](https://github.com/MetaMask/core/pull/12038))
- Lighter fills derive their direction from the venue's signed position-before context: live mainnet rows report `*_position_size_before` signed (negative for shorts), so reducing fills read as `Close Short`/`Close Long` and flips as `Short > Long`/`Long > Short` from the position math alone, and `startPosition` is the signed pre-trade size on every row that carries context. The previous absolute-size reading mislabeled short-side fills. ([#12038](https://github.com/MetaMask/core/pull/12038))
- Canceling a HyperLiquid Chase during repricing waits for the child's final remainder before returning a snapshot. If the venue reports the child gone but still shows it open, the ending stays pending until a terminal status is available. ([#11887](https://github.com/MetaMask/core/pull/11887))

## [28.0.0]

### Added

- Add `perpsAccess` controller state: venue access for the selected wallet, resolved from the backend access policy (`GET /v1/perps/access-policy`) while the `perpsAccessEnabled` remote flag is on, and `null` while it is off ([#11700](https://github.com/MetaMask/core/pull/11700))
  - The policy is fetched on start and network switch, cached on disk per network and refreshed at most hourly. Without a policy younger than its `ttlSeconds`, the controller falls back to `GeolocationController` and the blocked-region list: an allowed region keeps today's venues, a blocked or unknown region gets every venue as `view`
  - Program enrollment comes from the venue provider's `getEnrollment`: approved wallets get the program's venues, reduce-only wallets get them as `view`, and wallets holding positions on a program venue without an approved state get those venues as `view`
  - Only providers with a venue are created; a provider without `setAccess` is created only when all its venues are listed and tradable, and providers are rebuilt when the set changes. `switchProvider` to an excluded provider fails with `not permitted by perps access`
  - Markets from venues that are not listed are dropped from `getMarkets`, `getMarketDataWithPrices` and cached market data, and the global snapshot is requested with the listed HyperLiquid venues as `dexes`
  - `isEligible` is derived from `perpsAccess` (any `trade` venue) while the flag is on
- Add types `PerpsAccess`, `PerpsAccessPolicy`, `PerpsProgram`, `PerpsVenueAccess`, `PerpsVenueAccessLevel` and `PerpsEnrollment`, and optional `setAccess` and `getEnrollment` members on `PerpsProvider` ([#11700](https://github.com/MetaMask/core/pull/11700))
- Add optional `terminalApi.accessPolicyUrl` to `PerpsPlatformDependencies` ([#11700](https://github.com/MetaMask/core/pull/11700))
- Add cross margin analytics. Trade, close, cancel and risk-management events now carry `margin_type` (`cross` or `isolated`), resolved from the order's `marginMode`, then the open position's `leverage.type`, then `TrackingData.marginType`, then the venue's margin mode lock (for markets with only resting orders). An order that names no mode and has no open position is reported as `isolated`, which is the mode both providers open it in. Batch cancel-all and close-all summary events carry `margin_type` when every item shares one, and omit it for a mixed batch. Add the optional `CrossMarginTrackingData` fields `marginRatio`, `accountLeverage`, `crossNotionalUsd` and `isolatedNotionalUsd` to `TrackingData` and `TPSLTrackingData`, emitted as `margin_ratio`, `account_leverage`, `cross_notional_usd` and `isolated_notional_usd` when present. Margin adjustment risk events are always `isolated`. ([#11970](https://github.com/MetaMask/core/pull/11970))
- Add `PERPS_EVENT_PROPERTY` keys for the cross margin properties and events (`MARGIN_TYPE`, `MARGIN_RATIO`, `ACCOUNT_LEVERAGE`, `HAS_CROSS_POSITION`, `CROSS_NOTIONAL_USD`, `ISOLATED_NOTIONAL_USD` and the keys the new UI interactions carry), the `PERPS_EVENT_VALUE.MARGIN_TYPE` values, and the cross margin `PERPS_EVENT_VALUE.INTERACTION_TYPE` values such as `margin_mode_changed` and `margin_ratio_alert_shown`. ([#11970](https://github.com/MetaMask/core/pull/11970))
- Add `ControllerGetAccountStateParams` with an optional `providerId` for `getAccountState`: read a named registered venue and get that venue's ordinary `AccountState` as a plain result, leaving the active provider selection and the home account snapshot untouched. Unknown venues and known but unregistered venues reject with `PROVIDER_NOT_FOUND`. The provider-facing `GetAccountStateParams` is unchanged. ([#11862](https://github.com/MetaMask/core/pull/11862))
- Add optional `orderType` to each `BatchCancelOrdersParams` target to preserve strategy-specific cancellation. ([#11900](https://github.com/MetaMask/core/pull/11900))
- Add optional `providerId` to `CancelOrdersParams` and `ClosePositionsParams` to restrict target selection and submission to one exchange. ([#11900](https://github.com/MetaMask/core/pull/11900))
- Export `LIGHTER_REST_BATCH_SIZE` and `LIGHTER_NONCE_LEDGER_LIMIT` from `@metamask/perps-controller/constants/lighterConfig`. ([#11900](https://github.com/MetaMask/core/pull/11900))
- Export `ORDER_RECONCILIATION_TTL_MS` from `@metamask/perps-controller/constants/perpsConfig`: how long an acknowledged Hyperliquid resting order is listed without a confirming `openOrders` snapshot, and how long the recorded size of an open order is kept after the order was last seen before a snapshot that no longer lists it releases it. ([#11976](https://github.com/MetaMask/core/pull/11976))
- Lighter submits ordinary cancellations and reduce-only market closes in chunks of up to 15 transactions. `BATCH_SUBMISSION_UNCONFIRMED` identifies submitted items whose acceptance could not be confirmed. ([#11900](https://github.com/MetaMask/core/pull/11900))

### Changed

- **BREAKING:** In multi-venue mode, unqualified cancel-all and close-all return `PROVIDER_ROUTE_REQUIRED` instead of acting across exchanges. Pass the chosen exchange's `providerId`. Explicit per-item `orders` and `targets` keep their venue-specific routing. ([#11900](https://github.com/MetaMask/core/pull/11900))
  - Before enabling multiple venues, migrate Mobile (`usePerpsCancelAllOrders` / `usePerpsCloseAllPositions`), Extension (`perps-view.tsx`) and Terminal (`ControllerPerpsProvider`). Mobile sends unqualified IDs/all or symbols, Extension sends unqualified all flags, and Terminal sends unqualified IDs or symbols. Each must pass the confirmed venue or venue-qualified items and localize `perps.errors.batchSubmissionUnconfirmed` for `BATCH_SUBMISSION_UNCONFIRMED`.
- Lighter TWAP orders now expose `orderType: 'twap'` rather than `'limit'`. Cancel-all reports `ORDER_STRATEGY_CANCEL_UNSUPPORTED` (`perps.errors.strategyCancelUnsupported`) instead of submitting ordinary cancellations. ([#11900](https://github.com/MetaMask/core/pull/11900))
- Bump `@metamask/controller-utils` from `^13.0.0` to `^13.1.0` ([#11966](https://github.com/MetaMask/core/pull/11966))
- Hyperliquid `placeOrder` and strategy orders now skip the pre-order `updateLeverage` exchange request when a live `activeAssetData` frame for the same account, market, and network already matches the requested margin mode and leverage, saving one round trip per repeat order. When the setting is unavailable or uncertain, the `updateLeverage` request is still sent. ([#11975](https://github.com/MetaMask/core/pull/11975))
- Hyperliquid open orders no longer wait for the throttled `openOrders` snapshot (0.4–5 s). A resting limit order placed through `placeOrder` is listed on the standard order stream as soon as the exchange acknowledges it (once its DEX has delivered a snapshot on the current connection; `includeSnapshotStatus: true` complete-snapshot subscribers wait for the confirming venue snapshot), and user-wide `orderUpdates` and `userFills` subscriptions on the existing WebSocket remove filled, cancelled or rejected orders and update partially filled sizes right away. Snapshots stay authoritative. Within one WebSocket connection epoch, a delayed snapshot cannot bring back an order already reported final, including one reported while its HIP-3 DEX was disabled, and the smallest remaining size seen in any snapshot or stream frame is shown for the same order version. Stream reconciliation adds no extra WebSocket connection or steady-state HTTP polling; an on-demand `clearinghouseState` read may still run if a margin-mode lock check races a fill before the position stream catches up. ([#11976](https://github.com/MetaMask/core/pull/11976))

### Removed

- **BREAKING:** Remove `getUnroutedCancelOrdersRefusal` from `@metamask/perps-controller/utils/cancelOrders`; it had no production caller. Batch venue routing is resolved with `resolveBatchRoute` from `@metamask/perps-controller/utils/batchRoute`. ([#11900](https://github.com/MetaMask/core/pull/11900))

### Fixed

- Fix `getExchangeAccountStatus` rejecting a registered venue that is not active: the named venue is now resolved from the provider registry instead of the active provider, so a caller can read Lighter registration and account index while Hyperliquid is selected. A cold status read still rejects with `CLIENT_NOT_INITIALIZED` but leaves `lastError` and `lastUpdateTimestamp` unchanged. Unknown venues and known but unregistered venues still reject with `PROVIDER_NOT_FOUND`, and provider errors still propagate instead of reporting the wallet as unregistered. ([#11862](https://github.com/MetaMask/core/pull/11862))

## [27.0.0]

### Added

- Add optional `stopReason` and `cancellationFailure` (`rejected`, `unconfirmed`, `not_sent`) to `ChaseOrder`: why a Chase whose child is cancelled on stop ended, and why its cleanup is still pending ([#11828](https://github.com/MetaMask/core/pull/11828))
- Add optional `Position.allocatedMargin`: the collateral the venue allocated to an isolated position, unrealized PnL excluded. Lighter sets it from `allocated_margin` when the venue sends a valid value ([#11827](https://github.com/MetaMask/core/pull/11827))
- Export `PERPS_EVENT_VALUE.INTERACTION_TYPE.TRADE_ON_SHEET_OPENED` and `TRADE_ON_VENUE_CHANGED` for the Lite market page's per-order venue selector ([#11778](https://github.com/MetaMask/core/pull/11778))
- Report Lighter wallet registration in `AccountState.exchangeAccountStatus` on account reads and subscriptions. Export `LIGHTER_ACCOUNT_DISCOVERY_CONFIG` (from `constants/lighterConfig`) for the discovery interval and deadline. ([#11746](https://github.com/MetaMask/core/pull/11746))
- Add `PerpsController:getExchangeAccountStatus` for read-only registration checks on an explicit venue. Export `GetExchangeAccountStatusParams`, `ExchangeAccountStatus`, `PerpsControllerGetExchangeAccountStatusAction`, and an optional provider hook. Lighter returns the master account index when registered; venues without a registration step return `{ registered: true }`. ([#11746](https://github.com/MetaMask/core/pull/11746))
- Add `PERPS_ERROR_CODES.ORDERS_STREAM_PAUSED`. Lighter orders subscribers receive it through `onError` as a `PerpsControllerError` when the orders stream waits for a usable trading key, after a signer reset or when no retained key matches the venue. Show it as a waiting state, not a failure; the stream resumes once trading is set up. ([#11746](https://github.com/MetaMask/core/pull/11746))
- Add `subscribeToMarketMeta`: every market's metadata (margin tiers, delisting, max leverage, Cross support), read from the provider's cache at once (afresh when the provider reports, as the stream opens, a change no reader heard) and read again when the venue's own push shows a listing or a delisting and after a reconnect. It needs no preload and adds no timer; a failed or empty read goes to `onError`, keeps the last list and is retried with a bounded backoff ([#11742](https://github.com/MetaMask/core/pull/11742))
  - Optional `PerpsProvider.subscribeToMarketChanges` (type `SubscribeMarketChangesParams`), implemented for HyperLiquid (`assetCtxs`) and Lighter (`market_stats`) and routed by `AggregatedPerpsProvider`
- Add `subscribeToMarginAdjustmentLimits`: the result `getMarginAdjustmentLimits` returns, computed by HyperLiquid from its live account and position streams with no venue reads. Providers without the stream report `unavailable`/`provider` ([#11742](https://github.com/MetaMask/core/pull/11742))
- Add `subscribeToConnectionLatency`: the round trip of the WebSocket keepalive ping the HyperLiquid transport already sends, in milliseconds, starting with the last measurement. No ping or timer is added ([#11742](https://github.com/MetaMask/core/pull/11742))
- Add `subscribeToFeeRates` (types `SubscribeFeeRatesParams`, `PerpsFeeRates`): the selected account's `calculateFees` taker and maker results for a market, and for an `amount` when given, read once, then again after the account's own fills (including catch-up snapshots after reconnect), an account switch, a default provider change, a Rewards change, a trading fee grant's expiry or `invalidateSubscriptionBenefits` ([#11742](https://github.com/MetaMask/core/pull/11742))
  - Optional `PerpsPlatformDependencies.rewards.subscribeToPerpsFeeChanges`: the client reports that a Rewards answer may have changed
- Add optional `PerpsProvider.subscribeToChaseOrderChanges` (type `SubscribeChaseOrderChangesParams`), implemented for HyperLiquid and Lighter and fanned out by `AggregatedPerpsProvider`, and optional `LiveChaseOrderSource.subscribeToChaseOrderChanges` ([#11742](https://github.com/MetaMask/core/pull/11742))
- Add optional `onError` to `SubscribePricesParams`, `SubscribePositionsParams`, `SubscribeAccountParams`, `SubscribeOICapsParams` and `SubscribeTwapOrdersParams`: a stream that cannot open, cannot be restored after a reconnect, or whose first read fails, is reported instead of staying silent; Lighter reports position and account setup failures too ([#11742](https://github.com/MetaMask/core/pull/11742))
- Add `STREAM_RETRY_CONFIG`: the backoff of a stream that failed ([#11742](https://github.com/MetaMask/core/pull/11742))
- Add `subscribeToTradingAgentValidity` (types `SubscribeTradingAgentValidityParams`, `PerpsTradingAgentValidity`): whether the account's trading agent is `valid`, `invalid` (`no_agent`, `not_approved`, `expired`, `rejected`), `unknown` or `not_required`. HyperLiquid reads its `extraAgents` list once, then pushes on `setAgentSigner`/`clearAgentSigners`, a venue rejection, an account switch and one timeout at the agent's `validUntil`; venues without an agent step report `not_required` ([#11742](https://github.com/MetaMask/core/pull/11742))
  - Optional `PerpsProvider.subscribeToTradingAgentValidity`, routed by `AggregatedPerpsProvider`
- Add optional `feeAmountUsd` to `estimateCrossLiquidation`: the fee is taken from the Cross collateral as the fill takes it; without one the estimate excludes the fee, and a negative or non-finite fee makes the estimate `unavailable` ([#11742](https://github.com/MetaMask/core/pull/11742))
- Add optional `skipCache` to `FeeCalculationParams`: HyperLiquid reads the account's fee rates again instead of its five-minute copy, and rejects when that read fails ([#11742](https://github.com/MetaMask/core/pull/11742))
- Add optional `skipCache` and `requireComplete` to `getMarkets`: HyperLiquid and Lighter read the venue's market metadata afresh and refresh their cache, and HyperLiquid rejects when a HIP-3 DEX could not be read instead of leaving its markets out ([#11742](https://github.com/MetaMask/core/pull/11742))
- Add `getStreamSnapshot(stream, params)` (messenger action `PerpsController:getStreamSnapshot`; types `PerpsStreamName`, `PerpsStreamParams`, `PerpsStreamSnapshot`, `PerpsStreamSnapshotParams`): the last callback arguments of the channel a `subscribeTo*` call with the same parameters reads, or `undefined`, for React's `useSyncExternalStore` ([#11742](https://github.com/MetaMask/core/pull/11742))
- Add `resubscribeStreams()` (messenger action `PerpsController:resubscribeStreams`): stops and restarts every open stream's venue subscription, keeping subscribers and last values, for a socket that reports open but stopped delivering ([#11742](https://github.com/MetaMask/core/pull/11742))
- Add optional `onReset` to every `Subscribe*Params` routed through `StreamChannelManager`: called when the stream moves to another provider or account and its last value no longer applies ([#11742](https://github.com/MetaMask/core/pull/11742))
- Add `StreamChannelManager` (types `StreamChannelKey`, `StreamChannelManagerOptions`, `StreamChannelSource`, `StreamChannelSubscriber`, `StreamConnectionWatcher`, `StreamRebindOptions`): one ref-counted channel per key, each opening a `StreamChannelSource` once for all its subscribers, with the last value replayed to late subscribers, a throttle per subscriber, a REST `read` only while the connection is down, and a bounded reopen of a failed source ([#11742](https://github.com/MetaMask/core/pull/11742))
  - `subscribe`, `getLast`, `rebind` (move channels to a new provider or account), `pause` (ref-counted, values held), `reopenAll`, `clear` and `size`
  - `StreamChannelSource.open` and `read` receive the channel key; `reduce` and `delivery` say how a source's deltas and events reach late, throttled and paused subscribers, and `open` receives a `report` for failures the source recovers from by itself
  - `StreamChannelManagerOptions.onError` receives subscriber failures with the key of their channel

### Changed

- **BREAKING:** `subscribeToAccount`, `subscribeToTwapOrders`, `subscribeToAvailableToTrade` and `subscribeToMarginAdjustmentLimits` no longer deliver `null`, `[]`, an `onError` or `unavailable` when an aggregated provider is replaced or the default provider changes ([#11742](https://github.com/MetaMask/core/pull/11742))
  - Pass `onReset` and clear the value you show there; the next delivery is the new provider's. A client that relied on the old delivery keeps showing the previous provider's value until then
- **BREAKING:** `createLiveTwapOrderList` and `createLiveChaseOrderList` no longer read on a timer, and no longer take `refreshIntervalMs`; `TWAP_ORDER_CONFIG.RefreshIntervalMs` and `CHASE_ORDER_CONFIG.RefreshIntervalMs` are removed ([#11742](https://github.com/MetaMask/core/pull/11742))
  - Pass a source whose `subscribeToTwapOrders` carries slice fills, and a `subscribeToChaseOrderChanges`. `PerpsController.subscribeToLiveTwapOrders` and `subscribeToChaseOrderLists` need no change
- Add the partner's permissioned `ignp` HIP-3 dex to `TESTNET_HIP3_CONFIG.EnabledDexs`, so testnet loads and trades `ignp:*` markets alongside `xyz` ([#11701](https://github.com/MetaMask/core/pull/11701))
- Every `subscribeTo*` method except `subscribeToConnectionState` and `subscribeToProviderHealth` now goes through one shared `StreamChannelManager`: one ref-counted venue subscription per parameter set, the last value replayed to later subscribers, a throttle per subscriber, and REST read only while the transport is down. Callers keep the same API ([#11742](https://github.com/MetaMask/core/pull/11742))
  - Every `Subscribe*Params` type routed through it takes an optional `throttleMs`: the minimum time between deliveries to that subscriber, without affecting other subscribers of the same channel
  - A channel whose venue subscription fails reopens it itself, with a bounded backoff and again on reconnect. Subscribers keep their subscription and hear each failure through `onError`; they do not resubscribe. In aggregated mode one venue's failure leaves the other venues streaming and only that venue is reopened
  - `subscribeToPrices` replays, snapshots and throttles every symbol: venues send only the symbols that changed, and those are merged. Throttled fills and public trades are queued, not dropped
  - `subscribeToOrderFills` replays the venue's snapshot, with the fills that followed it, to late subscribers of every venue
  - `subscribeToCandles` and `subscribeToPublicTrades` reopen after a reconnect
  - The venue subscription always reports failures to the channel, so every subscriber with an `onError` hears them, not only when the subscriber that opened the channel passed one
  - Subscriptions follow the controller context instead of going dead: a `subscribeTo*` call made before `init` opens when init succeeds; after a re-initialization (`init` after `disconnect`, `switchProvider`, `toggleTestnet`, aggregated rollback) every channel moves to the new provider; on a selected-account change, default-account streams move to the new account. Subscribers keep their unsubscribe and get `onReset`, then the new context's data. Channels stop their venue subscription when init starts and on `disconnect`
  - In aggregated mode `setDefaultProvider` moves every stream that follows the default provider, with `onReset`
  - When a provider comes up, streams for the selected wallet open before streams for a named wallet so a subscription queued before init cannot take the selected wallet's HyperLiquid binding
  - `subscribeToPrices` subscribers that pass the same symbols in a different order share one channel
  - Stream pauses during writes (`cancelOrders`) now pause Core's own channels: what arrives is held and delivered when the operation ends
- Hyperliquid `subscribeToTwapOrders` carries slice fills, from `userTwapSliceFills`, and raises execution totals from them ([#11742](https://github.com/MetaMask/core/pull/11742))
- Hyperliquid `subscribeToOrderBook` keeps books of one coin with different `nSigFigs`, `mantissa` or `fast` on different sockets, drops a frame older than the last one, and reports a subscription that fails after it opened ([#11742](https://github.com/MetaMask/core/pull/11742))
- Hyperliquid user streams (`subscribeToPositions`, `subscribeToOrders`, `subscribeToOICaps`) refuse another wallet with `PROVIDER_NOT_AVAILABLE` while one wallet's streams are open, as `subscribeToAccount` does, instead of delivering that wallet's data ([#11742](https://github.com/MetaMask/core/pull/11742))
- A Hyperliquid subscription the venue refuses to restore after a short disconnection is reported to its readers and opened again, instead of staying silent ([#11742](https://github.com/MetaMask/core/pull/11742))
- While a chase change subscription is open, Hyperliquid `getChaseOrders` reads a child order's status only after the venue pushed a change of it ([#11742](https://github.com/MetaMask/core/pull/11742))
- Hyperliquid connection latency is timed with `PerpsPlatformDependencies.performance`, not the wall clock ([#11742](https://github.com/MetaMask/core/pull/11742))
- Hyperliquid price updates carry `openInterest` and `volume24h` for every `subscribeToPrices` subscriber, list subscribers (`includeMarketData: false`) included, from the per-DEX `assetCtxs` feed every price subscription already keeps open ([#11742](https://github.com/MetaMask/core/pull/11742))
- Bump `@metamask/utils` from `^12.0.2` to `^12.1.0` ([#11796](https://github.com/MetaMask/core/pull/11796))

### Deprecated

- `PerpsPlatformDependencies.streamManager` (`pauseChannel`, `resumeChannel`): Core pauses its own channels. It is still called for one release ([#11742](https://github.com/MetaMask/core/pull/11742))

### Fixed

- Lighter Chase reports why it stopped in `ChaseOrder.stopReason` (`duration_reached`, `repricing_limit_reached`, `max_distance_reached`, `backgrounded` or `canceled`). Its status stays `canceled` because Lighter cancels the child, and a quote that crosses the maximum distance while placing a replacement now stops with `max_distance_reached` instead of `failed` ([#11828](https://github.com/MetaMask/core/pull/11828))
- Lighter `getMarkets({ symbols })` returns only the requested markets instead of every market ([#11828](https://github.com/MetaMask/core/pull/11828))
- `estimateCloseReceive` returns `marginReturned` and `receive` for a Lighter isolated close that carries `allocatedMargin`, where both were `undefined` and clients could not close the position. Without `allocatedMargin`, as for a position cached by an earlier version, both stay `undefined`. `marginUsed` and `returnOnEquity` are unchanged ([#11827](https://github.com/MetaMask/core/pull/11827))
- `subscribeToAvailableToTrade` reports `onError` when the active provider, or the requested route, cannot report available to trade, instead of a silent no-op that left the value unknown, so clients can fall back to the order venue's own `spendableBalance`. `AggregatedPerpsProvider` does the same for a route without support ([#11827](https://github.com/MetaMask/core/pull/11827))
  - Any `onError` on the stream also drops its last value, so `getStreamSnapshot` and a late subscriber no longer see a value the venue invalidated
  - `LighterProvider` now implements `subscribeToAvailableToTrade` from its account stream: both sides carry the account's `spendableBalance` (Lighter `available_balance`). It reports `onError` when it has no WebSocket transport, after a wallet switch or deselection, and when the first account frame is malformed or has no stats
  - Consumer note: clients that fall back on `onError` to an aggregate account balance rather than the order venue's own `spendableBalance` (such as MetaMask Mobile 26.2.0+) will now enter that fallback for unsupported providers or routes instead of staying unknown (`"--"`), until they scope the fallback to the order venue or distinguish unsupported-route errors from transient failures (tracked as a follow-up in MetaMask Mobile)
- Deliver the latest HyperLiquid `activeAssetData` frame at once to a `subscribeToActiveAssetData` stream opened while another stream for the same wallet and market is live, instead of after the venue's next push (several seconds). The venue sends no snapshot to a subscriber that joins a shared subscription. A frame from a failed stream or an earlier connection is not replayed ([#11809](https://github.com/MetaMask/core/pull/11809))
- Resume existing Lighter account, position, fill and order subscriptions by automatically checking for the account created by a first deposit, without reconnecting, prompting for a trading key, or replacing a ready trading signer. ([#11746](https://github.com/MetaMask/core/pull/11746))
- After a Lighter signer reset, report the interrupted orders stream through `onError` and stop replaying its cached orders in both direct and multi-venue subscriptions until a fresh authenticated snapshot arrives. ([#11746](https://github.com/MetaMask/core/pull/11746))
- Keep Lighter order updates flowing after a malformed frame on an initialized stream. Request a fresh authenticated orders snapshot without reconnecting unrelated channels or reporting an unconfirmed empty list. If the repair token refresh fails, keep known open orders visible in both direct and multi-venue subscriptions and retry on the next orders update. Report `onError` when no orders can be replayed, including when the repaired snapshot is malformed too. ([#11746](https://github.com/MetaMask/core/pull/11746))
- Reduce the JS-thread block when validating the Terminal global snapshot: market `trend` data is now checked with a single struct instead of per-point tuples ([TAT-4706](https://consensyssoftware.atlassian.net/browse/TAT-4706)) ([#11757](https://github.com/MetaMask/core/pull/11757))

## [26.2.0]

### Added

- Add `PerpsController.submitLighterTransfer` and `LighterProvider.submitTransfer` to sign and send the Lighter L2 transfer that Relay returns for a Lighter withdrawal, with the new `LighterTransferParams` and `LighterTransferResult` types, and expose it as the `PerpsController:submitLighterTransfer` messenger action ([#11754](https://github.com/MetaMask/core/pull/11754))
  - `LighterTransferParams.eoa` and `accountIndex` name the wallet and Lighter account the transfer was quoted for, and `submitTransfer` refuses it when the selected wallet or the Lighter account it would sign for is another one.

## [26.1.0]

### Added

- Add optional `notifyPerpsApi.baseUrl` platform dependency and enroll the Lighter account index with notify-perps after every Lighter `placeOrder` and `closePosition` ([#11690](https://github.com/MetaMask/core/pull/11690))
  - Calls `POST ${baseUrl}/api/v1/lighter/accounts` with `{ account_index }` and the bearer token, retrying like the Hyperliquid order report; skipped on testnet and when `baseUrl` is not provided
  - The account index comes from the provider that executed the order, read when the order succeeds
  - New optional `PerpsProvider.getNotificationAccountIndex` method, implemented by the Lighter provider and the aggregated provider
- Add `NOTIFY_PERPS_API_CONFIG` with `LighterNotificationAccountsPath`, `MaxRetries` and `RetryDelayMs` ([#11690](https://github.com/MetaMask/core/pull/11690))

### Changed

- Lighter orders are no longer reported to `https://perps.api.cx.metamask.io/api/v1/orders`, which only holds Hyperliquid orders ([#11690](https://github.com/MetaMask/core/pull/11690))
  - Clients must pass `notifyPerpsApi.baseUrl` to enroll Lighter accounts instead; until they do, Lighter orders make no notify-perps call
- Tag the client order index of Lighter stop loss and take profit orders so notify-perps can recognize their fills ([#11706](https://github.com/MetaMask/core/pull/11706))
  - Applies to attached TP/SL, standalone stop and take profit orders (market and limit), and `updatePositionTPSL`
  - Bits 47 to 32 are `0xA5C3`, bit 31 is 0 for stop loss and 1 for take profit, and bits 30 to 0 are random
  - Every other Lighter order redraws its random index when it would carry the `0xA5C3` prefix

## [26.0.0]

### Added

- Expose the confirmed Hyperliquid `AccountState.accountMode` and optional `includeSnapshotStatus` on direct Hyperliquid position and order subscriptions. Opted-in callbacks wait for complete wallet and connection coverage of their own channel. ([TAT-4746](https://consensyssoftware.atlassian.net/browse/TAT-4746)) ([#11695](https://github.com/MetaMask/core/pull/11695))
- Add `PerpsController.resolveWithdrawalRoute` (messenger action `PerpsController:resolveWithdrawalRoute`) to report which venue a withdrawal will sign on, using the same provider resolution and `PROVIDER_ROUTE_REQUIRED` refusal as `withdraw` ([#11676](https://github.com/MetaMask/core/pull/11676))
  - Returns `{ status: 'resolved', providerId }` with the resolved `PerpsProviderType`, or `{ status: 'route_required', error: 'PROVIDER_ROUTE_REQUIRED' }` when several venues are registered and no route is named — returned as a value rather than thrown, so clients cannot fail open around the refusal
  - Explicit routes that name an unknown venue or conflict with the active direct provider still throw `PROVIDER_NOT_FOUND`, matching `getAccountSupport`
  - New types `WithdrawalRoute`, `ResolveWithdrawalRouteParams` and `PerpsControllerResolveWithdrawalRouteAction`
- Lighter reads its own Terminal global snapshot. With `terminalApi.globalSnapshotUrl` set, `getMarketDataWithPrices` adds the snapshot's `name`, `description`, `iconUrl`, `marketType`, `categories`, `keywords`, `tags`, `listedAt`, `volume`, `openInterest` and `marketKey` to each Lighter market it lists. Price, change, funding, leverage and the `getMarkets` trading rules stay with `LighterProvider` ([#11698](https://github.com/MetaMask/core/pull/11698))
  - `TerminalMarketService.fetchGlobalSnapshot` accepts `provider: 'lighter'` with `enabledDexes: ['main']`, and `PerpsGlobalSnapshotRequest.provider` is now `'hyperliquid' | 'lighter'`
  - A Lighter row's `category` sets its `marketType`. Lighter lists stocks, FX and commodities on its one DEX, so `main` does not mean crypto there as it does for HyperLiquid
  - A missing or invalid Lighter snapshot leaves the Lighter rows as the provider returned them
  - Lighter v4 daily changes use the venue's last trade price as their reference
- Add optional `marketKey` and `priceScale` to `PerpsMarketData` and `MarketInfo`, and `iconUrl` to `PerpsMarketData`, mapped from either provider's global snapshot. Rows served directly from a v4 snapshot also carry its validated `providerId` ([#11698](https://github.com/MetaMask/core/pull/11698))
- Export `groupMarketsByMarketKey` to group rows with an explicit backend key and `priceScale: 1`. Each row has a stable `rowId` and carries its original venue data, default venue first. Rows with absent keys or absent or different scales remain separate and omit `marketKey`. Saved, they keep the bare symbol on the legacy venue and use `venue:<provider>:<symbol>` on another venue ([#11698](https://github.com/MetaMask/core/pull/11698), [#11702](https://github.com/MetaMask/core/pull/11702))
- Watchlist and recently viewed actions accept an optional market key. `resolveSavedPerpsMarkets` opens legacy symbols only on their original venue, `venue:` references only on their named venue, and explicit keys among unit-scale rows. Grouped watchlist and recently viewed actions accept the venue rows and an optional `legacyProvider` (default `hyperliquid`, as in `resolveSavedPerpsMarkets`), and replace the entry a matching unit-scale group row saved while ungrouped: its symbol on that venue or its `venue:` reference on another ([#11698](https://github.com/MetaMask/core/pull/11698), [#11702](https://github.com/MetaMask/core/pull/11702))
  - When the watchlist syncs to AuthenticatedUserStorageService (direct HyperLiquid mode), a grouped favorite is saved by its venue symbol and its market key only matches as an alias. `market-key:` and `venue:` entries stay in local state and are never written to the shared list, which Mobile and Extension match by symbol
- Accept optional `marketKey`, `priceScale` and `venueMarketId` on global snapshot markets. A malformed value rejects that provider's snapshot, so that provider falls back ([#11698](https://github.com/MetaMask/core/pull/11698))
- Export type `GlobalSnapshotContext` ([#11698](https://github.com/MetaMask/core/pull/11698))
- Export `buildProviderCacheKey(providerId, isTestnet)`, the `provider:network` key the controller caches per-venue data under, so clients key their caches the same way ([#11699](https://github.com/MetaMask/core/pull/11699))
- Add `roundPerpsPrice({ price, pricePrecision })`, which rounds a price onto the grid in `PerpsOrderCapabilities.pricePrecision` ([#11699](https://github.com/MetaMask/core/pull/11699))
  - A Hyperliquid `significant_figures` grid gives the same string as `formatHyperLiquidPrice`; a Lighter `fixed_decimals` grid rounds half up to its tick, so Lighter prices no longer go through Hyperliquid's grid
  - Returns `undefined` for a missing, non-positive or zero-rounding price
- Add `calculateCloseSize`, which converts a percent or USD amount of a position into the size to close, with types `CloseSizeParams`, `CloseSize` and `CloseSizeRounding` ([#11699](https://github.com/MetaMask/core/pull/11699), [#11713](https://github.com/MetaMask/core/pull/11713))
  - Rounds half up to `sizeDecimals` and adds one size step when rounding leaves the size below the request, as Mobile's close form does, but in exact decimal arithmetic: a request already on the size grid gets no extra step (Mobile's float math turns 7% of 10 into 0.8). The size never exceeds the position, and a USD amount above the position's value closes all of it
  - Returns `undefined` instead of zero for a missing, out-of-range or non-numeric input or an empty position
  - `rounding: 'down'` (type `CloseSizeRounding`, default `'up'`) rounds a partial size down to `sizeDecimals` instead, so split take-profit levels never add up to more than the position; a request for the whole position still returns the exact position size, and a request below one size step returns `undefined` rather than a zero size
- Add the order-book grouping helpers clients each kept a copy of ([#11699](https://github.com/MetaMask/core/pull/11699))
  - `calculateOrderBookGroupingOptions` and `selectDefaultOrderBookGrouping(options)`: the grouping ladder and its default, from the new `ORDER_BOOK_GROUPING_CONFIG`; options are rounded to six decimals and deduplicated, as Extension does ([#11713](https://github.com/MetaMask/core/pull/11713))
    - `calculateOrderBookGroupingOptions(midPrice)` or `calculateOrderBookGroupingOptions({ midPrice, tickSize, ladder })` (types `OrderBookGroupingOptionsParams`, `OrderBookGroupingLadder`). The `decade` ladder is Mobile's: a decade four below the mid price times 1, 2, 5, 10, 100 and 1000. The `tick` ladder, the default when `tickSize` is given, is the market tick times 1, 2, 5, 10, 20 and 50 (`ORDER_BOOK_GROUPING_CONFIG.TickMultipliers`), keeping only widths that are a whole number of the buckets `calculateOrderBookAggregationParams` streams. That filter is Hyperliquid's `nSigFigs`/`mantissa` grid, so on Lighter use the `decade` ladder or group raw tick widths client-side. Pass `tickSize` as `getPriceTick`'s number
  - `calculateOrderBookAggregationParams(grouping, price)`: the `nSigFigs`/`mantissa` to subscribe a book at for a grouping width, typed `OrderBookAggregationParams`
  - `calculateOrderBookSpread({ bestBid, bestAsk })`: spread, mid price and spread percent in exact decimals, typed `OrderBookSpread`, or `undefined` when a side is missing
- Add fee display helpers matching Extension's order, close and flip fees ([#11699](https://github.com/MetaMask/core/pull/11699))
  - `calculateFeeNotionalUsd`: the USD notional a fee is charged on, from a USD amount or size and price, scaled by an optional close percent and multiplier, typed `FeeNotionalParams`. A take-profit and stop-loss pair passes both trigger prices and the higher one sets the notional, as in Extension; a blank (`''`) leg counts as unset. Strings may carry `$` or `,`; an empty or malformed string such as `12oops` gives `undefined`
  - `getUndiscountedFeeRate(feeResult)`: protocol rate plus `undiscountedMetamaskFeeRate` when a discount applied, otherwise `feeRate`
  - `calculateUndiscountedFeeAmount({ notionalUsd, feeResult })`: the fee before the MetaMask discount
- Add `isTriggerPriceOnValidSide({ orderType, isBuy, triggerPrice, referencePrice })`, the side check for a stop or take-profit price: a buy stop and a sell take profit must sit above the reference price, a buy take profit and a sell stop below it ([#11699](https://github.com/MetaMask/core/pull/11699))
  - Returns `undefined` when either price is missing or not positive
- Add `estimateOrderBookSlippage`, the slippage a market order takes sweeping the visible book, with types `OrderBookSlippageParams` and `OrderBookSlippageEstimate` ([#11699](https://github.com/MetaMask/core/pull/11699))
  - Returns the volume-weighted and worst-level slippage in basis points from the mid (or a given reference) price, floored at zero, matching Extension's estimate and Mobile's worst-level figure
  - `canFill` is `false` when the visible book cannot hold the order; fields are `undefined` when the size or price is unknown
- Add fill identity helpers ([#11699](https://github.com/MetaMask/core/pull/11699))
  - `getOrderFillKey(fill)`: the key to deduplicate REST and live fills on; the venue's `fillId` when reported, otherwise the `orderId-timestamp-size-price` content key Mobile and Extension use
  - `getFillAggregationKey(fill)`: the key that seeds which fills show as one trade, matching Mobile; closes, sells and auto-deleveraging group by market, direction and second, other fills by market, direction and order id
  - Both keys are prefixed with `providerId:` when the fill carries one, so two venues trading the same symbol never merge
- Add `getPositionDirection(size)`, which reads `long` or `short` from a signed position size and returns `undefined` for a zero or unreadable size rather than defaulting to a side ([#11699](https://github.com/MetaMask/core/pull/11699))
- Add optional `PerpsMarketData.numericValues` (type `PerpsMarketNumericValues`): the unformatted `price`, `change24hPercent` (in percent), and USD `volume` and `openInterest` behind a row's display strings. Hyperliquid, Lighter and global snapshot rows set it and leave out a value the venue did not report ([#11713](https://github.com/MetaMask/core/pull/11713))
  - Lighter open interest is converted from base units to USD at the last trade price; a Lighter market without a price has no `openInterest` value
  - A Lighter row merged with its global snapshot takes `volume` and `openInterest` from the snapshot, with the strings it shows
  - Rows hydrated from the disk cache drop `price` and `change24hPercent`, which they show as placeholders, and keep `volume` and `openInterest`
- Add `calculateAccountReturnOnEquity({ unrealizedPnl, marginUsed })` (type `AccountReturnOnEquityParams`): account return on equity in percent from its totals, the margin-weighted RoE of its positions, or `undefined` when the margin is not positive or an input is not finite. The aggregated account state and Lighter's account RoE use the same formula, and still report `'0'` only when no margin is used ([#11713](https://github.com/MetaMask/core/pull/11713))
  - The Hyperliquid account stream's `returnOnEquity` is unchanged: it weights each position's venue RoE, which is over the position's entry margin, by margin used, so it can differ from this helper
- Add `PerpsController.estimateCrossLiquidation` (messenger action `PerpsController:estimateCrossLiquidation`) and optional `PerpsProvider.estimateCrossLiquidation`, returning a `CrossLiquidationEstimate` for a Cross order (`EstimateCrossLiquidationParams`: `symbol`, `direction`, `size`, `entryPrice`, `leverage`, `providerId`) that never rejects ([#11713](https://github.com/MetaMask/core/pull/11713))
  - `{ status: 'price', price }`, `{ status: 'none', reason: 'covered_by_account' }` when no price liquidates the resulting position at the account's collateral, or `{ status: 'unavailable', reason: 'missing_inputs' | 'account_unknown' | 'provider' }`
  - Hyperliquid prices openings, adds, reduces and flips of the market's position, without the fee; Lighter and providers without the method return `unavailable`/`provider`
- Add `PositionPreviewUnavailableReason` (`'covered_by_account' | 'missing_inputs'`) and an optional `reason` on the unavailable branch of `PositionPreviewValue`, set on Hyperliquid Cross `resulting.liquidationPrice` ([#11713](https://github.com/MetaMask/core/pull/11713))
- Add `PerpsController.getMarginAdjustmentLimits({ symbol, providerId? })` and messenger action `PerpsController:getMarginAdjustmentLimits`, returning `{ status: 'available', maxAdd, maxRemove }` or `{ status: 'unavailable', reason: 'no_isolated_position' | 'account_unknown' | 'provider' }` for an isolated position, with types `GetMarginAdjustmentLimitsParams`, `MarginAdjustmentLimits` and `MarginAdjustmentLimitsUnavailableReason` ([#11713](https://github.com/MetaMask/core/pull/11713))
  - On Hyperliquid Unified and Portfolio Margin accounts `maxAdd` is free spot USDC (total less all margin in use, Cross included), and on Standard accounts the position DEX's perps `withdrawable`; `maxRemove` is `calculateMaxRemovableMargin`, or 0 on a strict isolated market
  - `account_unknown` covers an account change during the read, unknown position inputs and a failed venue read (retry); `provider` means the provider or account mode has no isolated margin limits
- Add `PerpsController.getMarketMeta({ symbol?, providerId? })` and messenger action `PerpsController:getMarketMeta`, returning a `PerpsMarketMeta` (`{ symbol, marginTiers, isDelisted, maxLeverage, onlyIsolated }`) for one market, or a list when `symbol` is omitted, from the provider's session market cache, with type `GetMarketMetaParams` ([#11713](https://github.com/MetaMask/core/pull/11713))
- Add `isCrossMarginSupported` (`constants/hyperLiquidConfig`) ([#11713](https://github.com/MetaMask/core/pull/11713))
- Export `isMarginRemovalAllowed` (`utils/hyperLiquidPositionPreview`) ([#11713](https://github.com/MetaMask/core/pull/11713))
- Add `PriceUpdate.oraclePrice`: the venue oracle/index price (Hyperliquid `oraclePx`, Lighter `index_price`), as the venue's decimal string ([#11713](https://github.com/MetaMask/core/pull/11713))
- Add `marginTiers` to `MarketInfo` and to ready `getOrderCapabilities` results, resolved from the cached Hyperliquid `meta.marginTables` ([#11713](https://github.com/MetaMask/core/pull/11713))
  - `adaptMarketFromSDK` takes an optional second argument, `marginTables`
- Add Cross liquidation and preview helpers to the `./utils` subpaths: `classifyCrossLiquidationPrice` (with `CrossLiquidationPriceParams`, `CrossLiquidationClassification`), `projectHyperLiquidCrossPositionModify` (with `ProjectHyperLiquidCrossPositionModifyParams`, `HyperLiquidCrossPositionModifyProjection`, `HyperLiquidCrossAccount`) and `previewHyperLiquidCrossPositionModify` ([#11713](https://github.com/MetaMask/core/pull/11713))
- Add `formatLeverage(value, { formatters?, minimumFractionDigits?, maximumFractionDigits? })`, the `PerpsLeverageFormatOptions` type and `PERPS_DISPLAY_PRECISION.Leverage` (2) to format a leverage multiplier ("0.2x", "0.20x" with `minimumFractionDigits: 2`); a missing, non-finite or negative value renders `PERPS_CONSTANTS.FallbackDataDisplay` ([#11713](https://github.com/MetaMask/core/pull/11713))
- Add `TP_SL_ROE_PRESETS`, the TP/SL form's quick-pick RoE percentages: `TakeProfit` `[10, 25, 50, 100]` and `StopLoss` `[-5, -10, -25, -50]` ([#11702](https://github.com/MetaMask/core/pull/11702))
- Add `CROSS_MARGIN_RATIO_THRESHOLDS` (`Warning: 0.5`, `Danger: 0.75`) and `getCrossMarginRatioTone(ratio)`, which rates `PerpsAccountSummary.accountRatio` as `safe`, `warning` or `danger` (type `CrossMarginRatioTone`) the way Mobile does, or `undefined` for a missing ratio ([#11699](https://github.com/MetaMask/core/pull/11699))
- Add the analytics keys Mobile, Extension and Terminal defined locally to `PERPS_EVENT_PROPERTY` and `PERPS_EVENT_VALUE`, with the same strings; existing keys are unchanged ([#11699](https://github.com/MetaMask/core/pull/11699))
  - Chart interaction (`INTERACTION_TYPE.CHART_INTERACTED`, `SOURCE.CHART`) with properties `CHART_INTERACTION`, `CHART_TYPE`, `PREVIOUS_CANDLE_PERIOD`, `PREVIOUS_CHART_TYPE`, `PROVIDER`, `ORDER_ID`, `PRICE_DISTANCE_PCT`, `OLD_PRICE`, `NEW_PRICE`, `TP_SL_TYPE`, `INDICATOR_NAME`, `INDICATOR_COUNT`, `DRAWING_NAME` and `DRAWING_COUNT`, and values `PERPS_EVENT_VALUE.CHART_INTERACTION` (fullscreen is `FULLSCREEN_ENTERED` / `FULLSCREEN_EXITED`); `TP_SL_TYPE` takes the existing `PERPS_EVENT_VALUE.ACTION.TP` / `ACTION.SL` ([#11713](https://github.com/MetaMask/core/pull/11713))
    - The rest of a chart event uses existing keys: `ENVIRONMENT_TYPE` for the platform, `CANDLE_PERIOD` for the new timeframe and `CHART_TYPE` for the new style (their previous values go in `PREVIOUS_CANDLE_PERIOD` and `PREVIOUS_CHART_TYPE`), `OPEN_POSITION` and `OPEN_ORDER` as counts, `DIRECTION` for a position's side and `TIME_ON_SCREEN_MS` in milliseconds for the time the chart was shown
    - Chart statuses `STATUS.CRAFTED`, `DRAGGED`, `DROPPED`, `CANCELLED`, `MODIFIED` and `TAPPED`, and actions `ACTION.ADD`, `REMOVE`, `EDIT`, `FAVORITE` and `UNFAVORITE`
    - `SOURCE.CHART` is a trade, cancel or close started by acting on the chart itself, inline or fullscreen; `SOURCE.FULL_SCREEN_CHART` stays a flow opened from the controls of a fullscreen chart screen
  - Search funnel properties: `QUERY_COUNT`, `TIME_IN_SEARCH_MS`, `TIME_TO_TAP_MS`, `QUERY_LENGTH`, `HAS_RESULTS`, `ACTIVE_CHIPS`. The query text is the existing `SEARCH_QUERY`
  - Chase: property `FILL_PCT_AT_TERMINATE` and interactions `CHASE_CONCURRENCY_LIMIT_HIT`, `CHASE_MAX_DISTANCE_HIT`, `CHASE_REPRICE`
  - Close-all, chart and order-book interactions: `CLOSE_ALL_TAPPED`, `CLOSE_ALL_CONFIRMED`, `CLOSE_ALL_CANCELLED`, `CHART_OPENED`, `CHART_CLOSED`, `ORDER_BOOK_OPENED`, `ORDER_BOOK_CLOSED`
  - Related markets: properties `SOURCE_MARKET` and `CATEGORY`, source `RELATED_MARKETS` and interactions `RELATED_MARKET_CLICKED`, `RELATED_MARKETS_HEADER_TAPPED`. The tapped market and its one-based slot use the existing `ASSET` and `RESULT_RANK`
- Add the oracle price deviation limit as a venue-reported order limit ([#11699](https://github.com/MetaMask/core/pull/11699))
  - New optional `PerpsOrderLimits.maxOraclePriceDeviation`; Hyperliquid reports the limit it was configured with (`fallbackPriceDeviationLimit`, default `HYPERLIQUID_CONFIG.OraclePriceDeviationLimit`, `0.95`) and Lighter omits it, so clients stop applying Hyperliquid's limit to other venues
  - `getPriceDeviationBand(referencePrice, maxDeviation)` and `isPriceOutsideDeviationBand(price, referencePrice, maxDeviation)` apply `|price - reference| / reference <= maxDeviation`, the rule `isMarketTradable` uses, computed in exact decimals; the check uses the same numeric bounds `getPriceDeviationBand` returns, so a price on either bound is inside. A missing price or limit never reads as outside the band. Mobile's local check accepts prices up to `reference / (1 - maxDeviation)`, so adopting these helpers narrows its upper bound to `reference × (1 + maxDeviation)`
- Add optional `attachedTpslGroupLimit` (`{ takeProfit, stopLoss }`) to ready `PerpsOrderCapabilities`: the most take-profit and stop-loss legs one order can attach. Hyperliquid and Lighter both report one of each; clients should read it instead of hard-coding a limit ([#11699](https://github.com/MetaMask/core/pull/11699))
- Add `recomputePositionAtPrice(position, price)`, which revalues a position's `unrealizedPnl`, `positionValue` and `returnOnEquity` at a live price between account updates, matching Mobile's live PnL ([#11699](https://github.com/MetaMask/core/pull/11699))
  - Keeps the venue's `returnOnEquity` while leverage is unreported instead of assuming 1x; returns the position unchanged for an unusable price, entry price or size
- Add `normalizeHyperLiquidScalePriceLadder` and `sizeHyperLiquidScaleLadder`, the Hyperliquid scale ladder Mobile's Pro order form builds locally ([#11699](https://github.com/MetaMask/core/pull/11699))
  - `normalizeHyperLiquidScalePriceLadder({ minPrice, maxPrice, count, szDecimals })` returns the rung prices on Hyperliquid's grid, the same prices `getScalePriceLadder` and Hyperliquid placement use
  - `sizeHyperLiquidScaleLadder({ prices, sizeDecimals, skew?, size | usdAmount })` matches Mobile's sizing. An exact size must be on the size grid and its rungs must add up to it exactly, otherwise `ORDER_SCALE_SIZE_CONSERVATION_FAILED` (a very large size can lose a step in the float split). A USD amount is a target the ladder meets, starting from the amount over the skew-weighted average price rounded up and searching upward when the rungs fall short. When that first guess starves a skewed rung, the smallest smaller total (within 10,000 size steps) that splits and reaches the target is used, where Mobile fails; a first guess past the safe-integer range fails at once. Unlike `sizeScaleLadder`, the result can exceed the USD amount slightly; `totalSize` is always the sum of the rungs

### Changed

- **BREAKING:** Add error code `MARKET_NOT_FOUND` to `PerpsErrorCode`, thrown by `getMarketMeta` for an unknown market ([#11713](https://github.com/MetaMask/core/pull/11713))
  - Clients with an exhaustive `PerpsErrorCode` map must add an entry for it; `PERPS_ERROR_COPY` maps it to `perps.errors.marketNotFound`
- **BREAKING:** `PriceUpdate.markPrice` is now the venue mark price (Hyperliquid `markPx`, Lighter `mark_price`), not the oracle price ([#11713](https://github.com/MetaMask/core/pull/11713))
  - Read `oraclePrice` wherever the oracle was meant (oracle deviation checks, oracle reference prices)
- **BREAKING:** Hyperliquid `calculateLiquidationPrice` with `marginType: 'cross'` delegates to `estimateCrossLiquidation`: it estimates adds, reduces and flips of an existing position, and resolves `'0'` instead of rejecting with `LIQUIDATION_PRICE_UNAVAILABLE` when no positive price liquidates the resulting position, matching the isolated estimate ([#11713](https://github.com/MetaMask/core/pull/11713))
  - Treat `'0'` as no liquidation risk, as for isolated; call `estimateCrossLiquidation` to tell it apart from an unavailable estimate
- `PerpsController.previewPositionModify` projects Hyperliquid Cross positions (add, reduce, flip, full close) instead of returning `{ status: 'unsupported', reason: 'cross_margin' }` ([#11713](https://github.com/MetaMask/core/pull/11713))
  - `resulting.margin` is the resulting notional at `leverage`; the liquidation price uses the account's Cross collateral after the fill-price move and the fee on an add or flip, and the maintenance of every Cross position with this one's replaced
- Hyperliquid Cross liquidation estimates support HIP-3 markets on Standard accounts, priced against the DEX's own clearinghouse as placement leaves it after moving margin in and returning the excess ([#11713](https://github.com/MetaMask/core/pull/11713))
- `calculateAccountSummary` accepts `accountMode` (`AccountState['accountMode']`). On a Standard account (`disabled`, `default`), `accountLeverage` is cross notional divided by the cross account value, matching Hyperliquid's Cross Account Leverage; Unified, Portfolio Margin and unknown modes keep cross notional divided by total equity ([#11713](https://github.com/MetaMask/core/pull/11713))
- Hyperliquid `getAccountState` sets `accountMode` to the account's `userAbstraction`, as the account stream already does; it is absent when that read fails ([#11713](https://github.com/MetaMask/core/pull/11713))
- `getMarginModeLock` reads live position, open-order and TWAP streams when they are current for the account, and only falls back to REST otherwise ([#11713](https://github.com/MetaMask/core/pull/11713))
  - A lock from a resting order or TWAP takes the market's margin mode from a live `subscribeToAvailableToTrade` stream for that market when one is open
  - The REST lock ignores unreadable TWAP history entries, as the TWAP stream does
- In aggregated mode each venue reads its own global snapshot: HyperLiquid rows come from the HyperLiquid snapshot and Lighter rows take the Lighter snapshot's metadata. Each venue falls back to its provider alone when its snapshot is missing or invalid ([#11698](https://github.com/MetaMask/core/pull/11698))
  - `AggregatedPerpsProvider.getMarketDataWithPrices` takes an optional per-venue reader
  - Each venue uses its provider data if its snapshot expires during an aggregate read. An expired snapshot slice also invalidates the aggregated preload so clients refresh the market list
  - After initialization, the aggregated preload requires a slice only from a provider that registered, so a Lighter module that is missing or fails to load no longer keeps the preload invalid, even with a stale `lighter:<network>` slice on disk
- Point the `LIGHTER_ENDPOINTS.testnet` API and WebSocket endpoints at `https://api.testnet.lighter.xyz` and `wss://api.testnet.lighter.xyz/stream`, replacing their `testnet.zklighter.elliot.ai` hosts; the testnet block explorer link is unchanged ([#11698](https://github.com/MetaMask/core/pull/11698), [#11702](https://github.com/MetaMask/core/pull/11702))
- `matchesCategory(market, 'crypto')` now uses `getMarketTypeFilter`, so a main-DEX market whose `marketType` is set to another category (such as a Lighter stock) no longer matches `crypto`; a main-DEX market without a `marketType` still matches it ([#11698](https://github.com/MetaMask/core/pull/11698))
- `matchesCategory(market, 'memecoin')` matches a main-DEX market tagged `memecoin` whatever its `marketType`, and no longer matches a HIP-3 market, even one categorized as crypto, as Mobile's `isMemecoinMarket` ([#11713](https://github.com/MetaMask/core/pull/11713))
- `sortMarkets` sorts on unformatted values and puts markets without a value last in either direction ([#11713](https://github.com/MetaMask/core/pull/11713))
  - It reads `PerpsMarketData.numericValues` and parses the display string only for a row built without them; a missing funding rate or price change no longer sorts as zero
  - `sortBy` also accepts `'price'` and `'name'` (type `MarketSortField`); `SortField` is unchanged. `'name'` sorts ascending when no `direction` is given. `GetMarketDataWithPricesParams.sortBy` (used by `getMarketDataWithPrices` and `applyMarketFilters`) accepts the same fields
  - New optional `missing: 'last'` states the placement of markets without a value; it is the default and only option
  - Clients that overlay live values on rows before sorting (such as Mobile's `usePerpsTopMovers`) must update `numericValues` too, or rows rank on the stale numbers while showing the live ones
- `getMarketDataWithPrices` in direct mode sets `providerId` to the active provider on rows that lack it, as aggregated rows already carry, so saved watchlist and recently viewed references keep a direct Lighter row's venue ([#11702](https://github.com/MetaMask/core/pull/11702))
- `selectIsWatchlistMarket(state, symbol, marketKey?, venues?, legacyProvider?)` accepts the same optional arguments as `PerpsController.isWatchlistMarket`, so it matches `market-key:` and `venue:` entries; called with a symbol only it behaves as before ([#11702](https://github.com/MetaMask/core/pull/11702))
- `isMarketTradable` (and `PriceUpdate.isTradable`) checks the deviation with `isPriceOutsideDeviationBand` in exact decimals instead of float division. Results differ only for a price within float error of the band edge ([#11702](https://github.com/MetaMask/core/pull/11702))
- Order book streams compute `spread`, `midPrice` and `spreadPercentage` with `calculateOrderBookSpread` in exact decimals, keeping each stream's string format. A Lighter book with one empty side now reports a `spread` of `'0'` instead of the other side's price ([#11702](https://github.com/MetaMask/core/pull/11702))
- Make `TrackingData.totalFee` and `TrackingData.marketPrice` optional, so clients can send tracking data when the fee or price is unknown instead of dropping the whole object; events omit the fee and asset price properties when they are missing ([#11699](https://github.com/MetaMask/core/pull/11699))

### Deprecated

- Deprecate `ServiceContext.globalSnapshot` in favor of `globalSnapshots`, with one `GlobalSnapshotContext` per provider ([#11698](https://github.com/MetaMask/core/pull/11698))

### Fixed

- Lighter open interest is in USD, as `PriceUpdate.openInterest` and market rows document, instead of the venue's base-unit amount ([#11713](https://github.com/MetaMask/core/pull/11713))
  - Market rows convert it at the last trade price, and show `PERPS_CONSTANTS.FallbackPriceDisplay` instead of `$0` without a price, as Hyperliquid rows do
  - Live `PriceUpdate.openInterest` (WebSocket market stats and REST price polling) converts it at the update's mark price, else its last trade price, and is left unset without a price instead of reporting base units or 0
- Lighter's live `user_stats` account `returnOnEquity` is over margin used, as `getAccountState` reports it, instead of over collateral ([#11713](https://github.com/MetaMask/core/pull/11713))
- Fix Hyperliquid Unified account balances, which counted unrealized PnL twice and dropped HIP-3 account value while subtracting its margin ([#11713](https://github.com/MetaMask/core/pull/11713))
  - `totalBalance` is now the spot USDC total (hyperliquid.xyz account value)
  - `spendableBalance` and `withdrawableBalance` are now the free spot USDC (total minus hold), which is the maximum margin the venue lets you add to an isolated position
  - On Unified accounts `totalBalance` drops by the double-counted unrealized PnL, and `spendableBalance` / `withdrawableBalance` drop to free spot USDC, which lowers the max order size, the withdraw max and the add-margin limit clients derive from them
  - Standard accounts are unchanged
  - A strict read (`getAccountState({ throwOnUnavailable: true })`) rejects with `ACCOUNT_STATE_FAILED` when the Unified spot ledger lists USDC with a missing or invalid `total` or `hold`; lenient reads and the account stream keep the perps-only figures
- Use complete current-wallet Hyperliquid streams to price Cross openings without repeat account requests. Incomplete streams still use fresh venue reads. ([TAT-4746](https://consensyssoftware.atlassian.net/browse/TAT-4746)) ([#11695](https://github.com/MetaMask/core/pull/11695))
- `formatHyperLiquidPrice` and `roundPerpsPrice` on a `significant_figures` grid now round half up on the price's decimal form, as hyperliquid.xyz does, so `69.9425` becomes `69.943` instead of `69.942` from its binary float. Both use one shared implementation ([#11702](https://github.com/MetaMask/core/pull/11702))
- Reject `withdraw` calls whose explicit `providerId` conflicts with the active direct provider with `PROVIDER_NOT_FOUND` before withdrawal tracking or signing begins ([#11676](https://github.com/MetaMask/core/pull/11676))

## [25.0.0]

### Added

- Add optional `maxSlippageBps` to `UpdatePositionTPSLParams`, the slippage cap for a HyperLiquid market-executed TP/SL leg ([#11650](https://github.com/MetaMask/core/pull/11650))
- Add `crossMarginUnavailableReason` to HyperLiquid order capabilities when Cross is restricted, distinguishing the venue's no-Cross and strict-isolated modes from generic isolated-only markets. ([#11629](https://github.com/MetaMask/core/pull/11629))
- **BREAKING:** Add exported `HyperLiquidErrorDetails` and widen `PerpsErrorDetails` to `PriceMovedErrorDetails | HyperLiquidErrorDetails`. Every normalized Hyperliquid failure now carries `{ code, provider: 'hyperliquid' }` details, so clients can translate stable codes without parsing venue messages. `PRICE_MOVED` keeps its existing numeric payload. ([#11206](https://github.com/MetaMask/core/pull/11206))
  - Code that reads `PriceMovedErrorDetails` fields must first narrow on `errorDetails.code === PERPS_ERROR_CODES.PRICE_MOVED`. `HyperLiquidErrorDetails['code']` never includes `PRICE_MOVED`, so that check still narrows.
  - Mobile accepts `HyperLiquidErrorDetails` in `isPerpsErrorDetails`, so known codes keep their localized copy ([metamask-mobile#39018](https://github.com/MetaMask/metamask-mobile/pull/39018)). Extension translates the same codes in [metamask-extension#47686](https://github.com/MetaMask/metamask-extension/pull/47686).
- Add `Position.displayMarginUsed`, the margin Hyperliquid shows for a cross position: `marginUsed × accountValue / totalMarginUsed` when cross equity is below the cross initial margin, otherwise `marginUsed`. `marginUsed` keeps the raw venue figure. `adaptPositionFromSDK` takes the clearinghouse `crossMarginSummary` as an optional second argument to compute it ([#11629](https://github.com/MetaMask/core/pull/11629))
- Add `AccountState.unavailableSubAccounts`, the Hyperliquid DEXs (`''` for the main DEX) whose account state is unavailable. Account reads set it when some DEXs fail, and the account stream sets it while a configured DEX has not published or its subscription failed, so clients can show the totals as partial ([#11629](https://github.com/MetaMask/core/pull/11629))
- Add the `PERPS_ERROR_CODES.ORDERS_FAILED` error code ([#11629](https://github.com/MetaMask/core/pull/11629))
  - On the package bump, Mobile's exhaustive error map and Extension's translation map and coverage test need entries for both `ORDERS_FAILED` and `LIQUIDATION_PRICE_UNAVAILABLE`. Terminal should keep failed orders distinct from an empty order list and show an unavailable estimate on the typed liquidation rejection.
- Add optional `PositionTriggerOrder.coverageUnavailable` to distinguish an active trigger from unconfirmed position coverage while live position data is unavailable ([#11629](https://github.com/MetaMask/core/pull/11629))
- Add an optional `marginUsed` to `ReturnOnEquityInput`. `calculateWeightedReturnOnEquity` weighs each account by it when given ([#11629](https://github.com/MetaMask/core/pull/11629))
- Add `PERPS_ERROR_CODES.ORDER_POST_ONLY_WOULD_CROSS` and `PERPS_ERROR_CODES.ORDER_POST_ONLY_WINDOW`, returned on Hyperliquid provider results when a post-only order would cross the spread or when the venue only accepts post-only orders after a network upgrade. ([#11206](https://github.com/MetaMask/core/pull/11206))
  - Clients without a catch-all for unknown codes should map both. Mobile maps them in [metamask-mobile#39018](https://github.com/MetaMask/metamask-mobile/pull/39018) and Extension maps them in [metamask-extension#47686](https://github.com/MetaMask/metamask-extension/pull/47686).
  - `ORDER_POST_ONLY_WOULD_CROSS` on a failed `editOrder` means Hyperliquid has already cancelled the original resting order. Clients read `errorCode` rather than venue wording. Mobile does that in `isPostOnlyWouldCrossError`, `isPostOnlyWindowError`, and `normalizeOrderEditRejection` ([metamask-mobile#39018](https://github.com/MetaMask/metamask-mobile/pull/39018)).
- Add `PERPS_ERROR_CODES.ORDER_NO_LONGER_OPEN` for Hyperliquid rejections that an order or TWAP was never placed, was already canceled, or filled. Cancellation remains unsuccessful, but clients can distinguish an already-gone order from an unknown failure without parsing venue text. The code does not establish whether the order filled or was canceled. ([#11206](https://github.com/MetaMask/core/pull/11206))
- Add optional `errorCode` and `errorDetails` to `MarginResult`, `WithdrawResult`, `TransferBetweenDexsResult`, `InitializeResult`, `ReadyToTradeResult`, `DisconnectResult`, `ToggleTestnetResult`, `ClosePositionsResult`, and each `ClosePositionsResult.results` entry. ([#11206](https://github.com/MetaMask/core/pull/11206))
- Add venue-neutral TWAP, chase and scale rules to `getOrderCapabilities`, and helpers that read them, so clients no longer copy advanced-order logic ([#11592](https://github.com/MetaMask/core/pull/11592))
  - `PerpsOrderCapabilities` gains optional `strategyRules` (type `PerpsStrategyRules`): `twap` (`minDurationMinutes`, `maxDurationMinutes`, `minNotionalUsd`, `sliceIntervalSeconds`), `chase` (`maxActiveSessions` when the venue caps it, `defaultIntervalMs`, `minIntervalMs`) and `scale` (`minOrders`, `maxOrders`). HyperLiquid reports all three; Lighter reports `scale`, and `chase` without a session cap where it runs chase. A strategy missing from `supportedStrategies` has no rules, and the helpers below return `ORDER_STRATEGY_MARKET_UNSUPPORTED` for it
  - `getStrategyRules(capabilities, strategy)` reads one strategy's rules
  - Extension has no client copy for these exports to replace: at `metamask-extension` `9da7231b`, its order form offers only market and limit orders (`ui/components/app/perps/order-entry/components/order-type-toggle/order-type-toggle.tsx`), and the strategy error codes map to the generic order copy in `ui/components/app/perps/utils/translate-perps-error.ts`. It adopts the exports when it adds TWAP, chase or scale
- Add TWAP helpers and a live TWAP list ([#11592](https://github.com/MetaMask/core/pull/11592))
  - `TWAP_ORDER_ACTIVE_STATUSES`, `isTwapOrderActive` and `partitionTwapOrders` split active from ended TWAPs. They replace Mobile `proTwapViews.ts` `selectActiveTwapOrders`/`selectHistoricalTwapOrders` and the Terminal `TwapOrders.tsx` status filter
  - `reconcileTwapExecution` raises execution totals from slice fills, and `mergeTwapOrders` merges reads and stream pushes by schedule. They replace Mobile `utils/twapOrderUtils.ts` `reconcileTwapOrderExecution` with `hooks/usePerpsTwapOrders.ts` `mergeTwapOrder`, and Terminal `infra/perps-controller/twap-execution.ts`
  - `PerpsController.subscribeToLiveTwapOrders({ callback, onError? })` (messenger action `PerpsController:subscribeToLiveTwapOrders`, type `PerpsControllerSubscribeToLiveTwapOrdersAction`) and `createLiveTwapOrderList({ source, callback })` keep one list from reads and the stream. They re-read once when a push reports a TWAP or status no read explains, and every `TWAP_ORDER_CONFIG.RefreshIntervalMs` (5 s) while a TWAP runs or after a failed read. The controller list drops held rows as soon as the selected account, active provider or network changes, even while a read is pending, and discards any read that answered for the old context (`LiveTwapOrderSource.getContextKey` and `subscribeToContextChanges`). On that change the list also closes its stream and opens one for the new context, ignoring pushes from the old stream; the controller opens it once the provider is ready, and again each time the controller finishes initializing, so a provider or network switch, or a client reconnect in the same context, gets a working stream. They replace the stream and poll merging in Mobile `hooks/usePerpsTwapOrders.ts` and Terminal `queries/account-history-queries.ts` `useTwapOrders`/`withReadFills`
  - `validateTwapOrder({ rules, durationMinutes, usdAmount })` checks running time and minimum value, replacing Mobile `usePerpsProOrderForm.ts` TWAP duration and minimum checks and Terminal `domain/Order/validation.ts` TWAP rules
  - `computeTwapSlicePreview({ rules, durationMinutes, size, sizeDecimals, price? })` returns the slice count, interval, a size per slice floored to the venue grid, and the value per slice. It replaces Mobile's `usePerpsProOrderForm.ts` suborder preview and `PERPS_TWAP_UI_CONFIG.SuborderIntervalSeconds`, and Terminal `order/utils/twapSummary.ts` `formatTwapSuborderSize`/`SUBORDERS_PER_MINUTE`
  - `HYPERLIQUID_TWAP_LIMITS.SliceIntervalSeconds` (30) and `TWAP_ORDER_CONFIG`
- Add chase helpers and live chase lists ([#11592](https://github.com/MetaMask/core/pull/11592))
  - `CHASE_ORDER_RUNNING_STATUSES`, `isChaseOrderRunning` and `isChaseOrderCancelable` (running, or stopped with a child still resting). They replace Mobile `CHASE_RETAINED_STATUSES`/`CHASE_HISTORY_STATUSES` and Terminal `isRunningChase`
  - `checkChasePlacement({ rules, chaseOrders })` pre-checks the venue's active-chase cap and counts only chases still chasing, as the provider does. It replaces Mobile's `usePerpsProOrderForm.ts` `occupiesChasePlacementSlot`, which also counted chases waiting on a cancel
  - `mergeChaseOrderHistory`, `PerpsController.subscribeToChaseOrderLists({ callback, onError? })` (messenger action `PerpsController:subscribeToChaseOrderLists`, type `PerpsControllerSubscribeToChaseOrderListsAction`) and `createLiveChaseOrderList({ source, callback })` return `{ running, history }` lists (type `ChaseOrderLists`). They re-read every `CHASE_ORDER_CONFIG.RefreshIntervalMs` (1 s), keep up to `CHASE_ORDER_CONFIG.HistoryLimit` (50) ended chases after the provider drops them, and keep a running chase one read omits for `CHASE_ORDER_CONFIG.OmissionGraceReads` (1) read, since an aggregated read drops a provider whose read failed. The controller lists reset as soon as the selected account, active provider or network changes, even while a read is pending, so a chase from another account never offers a cancel (`LiveChaseOrderSource.getContextKey` and `subscribeToContextChanges`). When a chase cancel through `PerpsController.cancelOrder` succeeds with a known ending (`CancelOrderResult.chaseOrder`) in the account, provider and network it started in, the controller lists record that ending, including for a chase no read has listed yet or while a read is pending, and keep it in history after the provider drops the session; a read that still offers the cancel (running, or stopped with a child resting) cannot restore it. A cancel that finishes after a switch leaves the lists alone. A list callback that throws on that ending does not fail the cancel or keep the ending from the other lists. A cancel without a known ending changes nothing, so the chase follows its reads and the omission grace (`LiveChaseOrderSource.subscribeToChaseCancellations`, type `CanceledChaseOrder`). They replace Mobile `hooks/usePerpsChaseOrders.ts` history retention and polling, and the filled-or-canceled ending in its `mergeAfterSuccessfulCancellation`. Mobile keeps that function's unobserved-child handling (`termination_pending`) and its venue-history fill match for a cancel without a known ending. They also replace Terminal `account-history-queries.ts` `boundedChases`/`CHASE_HISTORY_LIMIT`/`CHASE_REFRESH_MS`. The `canceling` state in Terminal `ChaseOrders.tsx` (a cancel still in flight) and `withChaseHistory`'s match against venue fill records stay in Terminal
  - Chase validation and the quote price stay on `validateOrderParams`, `CHASE_ORDER_CONFIG` and `computeChaseQuotePrice`, which replace Terminal `domain/Order/validation.ts` chase rules, Mobile's `usePerpsProOrderForm.ts` reference price and Terminal `OrderFormManualPanel.tsx` `ChasePriceRow` best bid/ask
- Add scale helpers ([#11592](https://github.com/MetaMask/core/pull/11592))
  - `sizeScaleLadder({ prices, sizeDecimals, skew?, size | usdAmount })` sizes a ladder by one rule for any venue: an exact size is split as given, and a USD amount buys the largest grid size whose ladder value stays within it. Lighter sizing now runs through it; HyperLiquid placement and `getScalePriceLadder` are unchanged
  - The two internal `sizeScaleLadder` guards throw the new `PERPS_ERROR_CODES.ORDER_SCALE_SIZE_CONSERVATION_FAILED` and `ORDER_SCALE_EXPOSURE_EXCEEDS_INTENT`. Valid input does not reach them
  - `validateScaleOrder({ rules, minPrice, maxPrice, count, skew?, preview? })` checks the range, rung count, skew and, given a venue preview, the per-rung minimum. It replaces Mobile `usePerpsProOrderForm.ts` scale validation and sizing (lines 1489-1683) and Terminal `domain/Order/validation.ts` scale rules with their literal $10 rung minimum
  - `classifyScalePriceWarnings({ prices, isBuy, bestBid?, bestAsk?, reduceOnly? })` returns `crosses_market` and `partially_crosses_market` against the opposite touch (best ask for a buy), and `far_from_market` (with `distancePercent`) past `ORDER_PRICE_WARNING_CONFIG.FarFromMarketRatio` (5%) from the near touch (best bid for a buy). It replaces Mobile `utils/triggerOrderValidation.ts` `getScalePriceCrossingWarning` and the scale branch of `utils/limitPriceFarFromMarket.ts`
- Add `formatPerpsDuration(durationMs, { formatters?, unitDisplay? })` (type `PerpsDurationFormatOptions`) to render TWAP running and elapsed time, slice intervals and chase windows in the client's locale ("1 hr 30 min"). It replaces Mobile `PerpsProTwapFields.tsx` `formatTwapRuntimeSummary` and Terminal `twapSummary.ts` `formatTwapRuntime` ([#11592](https://github.com/MetaMask/core/pull/11592))
- Add optional `chaseOrder` to `CancelOrderResult`: the chase's final snapshot when a chase cancel succeeds and the provider knows how it ended. HyperLiquid sets it, and leaves it out when the venue reports the child gone and its status cannot be read ([#11592](https://github.com/MetaMask/core/pull/11592))
- Add types `TwapSlicePreview`, `ChaseOrderLists`, `ChasePlacementCheck`, `ScaleLadderSizing`, `ScalePriceWarning`, `SubscribeLiveTwapOrdersParams`, `SubscribeChaseOrderListsParams`, `AdvancedOrderValidationResult`, `LiveTwapOrderSource`, `LiveChaseOrderSource` and `CanceledChaseOrder` ([#11592](https://github.com/MetaMask/core/pull/11592))
- Add `PERPS_ERROR_CODES.BATCH_INCOMPLETE` and `failures` (`{ providerId, error }[]`) on `ClosePositionsResult` and `CancelOrdersResult`. When any venue's batch throws or returns an error, `error` is `BATCH_INCOMPLETE` and `failures` keeps every venue's error, so a merged batch error stays a translatable code without hiding which venues failed ([#11461](https://github.com/MetaMask/core/pull/11461))
- Add optional `PerpsProvider.getProviderIds()` to list an aggregating provider's registered venues, including venues whose positions or balances are unavailable ([#11461](https://github.com/MetaMask/core/pull/11461))
- Add optional `SubscribeAccountParams.requireCompleteAccount`: the venue emits `null` instead of a snapshot that is missing part of its account. HyperLiquid's account is complete once every configured DEX has published on the current connection and the spot balance has loaded; after a reconnect it is incomplete until every DEX republishes ([#11461](https://github.com/MetaMask/core/pull/11461))
- Add optional `PerpsProvider.supportsFeeResolution(providerId)` to identify venues that consume fee resolutions, and an optional third `RewardsIntegrationService.resolveFee` argument for subscription notional already reserved by earlier venues in a batch ([#11461](https://github.com/MetaMask/core/pull/11461))
- Add `CancelOrdersParams.orders` with `{ orderId, providerId }` targets, matched on both fields so an ID collision never selects another venue's order. Legacy `orderIds` is supported only with one registered venue; use `orders` for a venue-specific cancel ([#11461](https://github.com/MetaMask/core/pull/11461), [#11552](https://github.com/MetaMask/core/pull/11552))
- Add venue routing to market streams: `subscribeToCandles`, `subscribeToOICaps` and `subscribeToOrderBook` take an optional `providerId` ([#11461](https://github.com/MetaMask/core/pull/11461))
  - An explicit route reaches that venue even when both venues list the same symbol (a Lighter chart shows Lighter prices), and stays pinned when the routing default changes
  - Omitting `providerId` keeps the previous default-routed behavior, including rebinding when the default changes
  - A route that is not registered is reported as a `PROVIDER_NOT_FOUND` error through the params' `onError` (or thrown when there is no `onError`); the stream never silently subscribes to a different venue
- Expose `buildAggregatedAccountState`, `getAccountAggregateMetadata`, `aggregateAccountTotals` and the `AggregatedAccountTotals` type through `@metamask/perps-controller/utils/accountAggregation` ([#11461](https://github.com/MetaMask/core/pull/11461))
- Add venue attribution to money-movement records: deposit and withdrawal request records in controller state take an optional `providerId`, resolved from the chosen route (otherwise the executing provider) during preparation and never relabeled by later provider or default changes. Records persisted before this change omit the field and keep their original shape ([#11461](https://github.com/MetaMask/core/pull/11461))
- Add `ClosePositionsParams.targets` and `ClosePositionsTarget` for venue-tagged closes, and optional venue attribution on batch close and cancel results ([#11461](https://github.com/MetaMask/core/pull/11461))
- Expose `resolveCancelSelection`, `getUnroutedCancelOrdersRefusal` and the `CancelSelection` type through `@metamask/perps-controller/utils/cancelOrders`, `resolveCloseSelection` and the `CloseSelection` type through `@metamask/perps-controller/utils/closePositions`, and `hasFeeSetter` through `@metamask/perps-controller/utils/feeSupport` ([#11461](https://github.com/MetaMask/core/pull/11461))

### Changed

- **BREAKING:** HyperLiquid `PerpsController.calculateLiquidationPrice` now rejects invalid input with `LIQUIDATION_PRICE_UNAVAILABLE` instead of resolving `'0.00'`. Valid prices still resolve as decimal strings. Cross openings use the selected account and market tiers, require a sized order, and reject unavailable estimates. Lighter rejects cross previews with the same code. ([#11629](https://github.com/MetaMask/core/pull/11629))
- **BREAKING:** `Position.cumulativeFunding` and `Position.leverage.value` are optional. Lighter positions omit `cumulativeFunding` instead of reporting `'0'`, and a flat row without a usable initial margin fraction leaves `leverage.value` undefined instead of reporting 1x. Flip trade events omit `leverage` when it is unknown ([#11629](https://github.com/MetaMask/core/pull/11629))
- **BREAKING:** `queryStandaloneClearinghouseStates` returns `{ results, failedDexs }` (new `StandaloneClearinghouseStatesResult` type) instead of only the states that answered ([#11629](https://github.com/MetaMask/core/pull/11629))
- **BREAKING:** `aggregateAccountStates([])` throws `ACCOUNT_STATE_FAILED` instead of returning `'--'` in every numeric field ([#11629](https://github.com/MetaMask/core/pull/11629))
- **BREAKING:** Lighter `getAccountState` throws `ACCOUNT_STATE_FAILED` on a failed read or a missing account row, as it already did with `throwOnUnavailable`, instead of returning a zero balance. A wallet without a Lighter account still reads as empty. A valid balance still returns when the optional cross-margin summary is unavailable ([#11629](https://github.com/MetaMask/core/pull/11629))
- **BREAKING:** Lighter `getOpenOrders`, `getOrders` and `getPositions` reject failed reads with `ORDERS_FAILED` or `POSITIONS_FAILED` and a cause. Malformed venue data and stale sessions also reject. A confirmed absent Lighter account still returns empty orders and positions ([#11629](https://github.com/MetaMask/core/pull/11629))
- **BREAKING:** `AggregatedPerpsProvider` `getOpenOrders`, `getOrders` and `getPositions` reject when any venue's read fails, rethrowing `ORDERS_FAILED`/`POSITIONS_FAILED` or `PROVIDER_LIFECYCLE_STALE` and wrapping other errors (such as a Lighter data-integrity error) in `ORDERS_FAILED`/`POSITIONS_FAILED` with the cause, instead of returning the other venues' results alone ([#11629](https://github.com/MetaMask/core/pull/11629))
  - Ordinary reads reject an incomplete order or position snapshot. Explicit cancellation discovery (`getOpenOrders({ throwOnUnavailable: true })`) uses `OrderDiscoveryError` to retain known orders and identify failed venues or DEXs, so a partial read can drive targeted cancellations without being displayed as complete
  - Hyperliquid can return a discovered whole-position TP/SL trigger with size `'0'` when it cannot load the position used for sizing. The ID remains available for cancellation, and the trigger's quantity is unknown.
- **BREAKING:** Hyperliquid `getOpenOrders`, `getOrders` and `getPositions` reject with `ORDERS_FAILED` or `POSITIONS_FAILED` when a required read fails, including failed DEX reads in standalone mode ([#11629](https://github.com/MetaMask/core/pull/11629))
  - Direct `getPositions` preserves `PROVIDER_LIFECYCLE_STALE` if a disconnect invalidates DEX discovery.
- **BREAKING:** Hyperliquid standalone `getAccountState` throws `ACCOUNT_STATE_FAILED` when no DEX answers, and sets `unavailableSubAccounts` when some fail, instead of returning `'--'` placeholders or totals that silently skip DEXs ([#11629](https://github.com/MetaMask/core/pull/11629))
- **BREAKING:** Lighter `calculateLiquidationPrice` throws `PRICE_UNAVAILABLE` or `ORDER_LEVERAGE_INVALID` for an invalid entry price or leverage instead of returning `'0.00'` ([#11629](https://github.com/MetaMask/core/pull/11629))
- **BREAKING:** `calculateFees` leaves `feeRate` and `feeAmount` undefined when the protocol fee is unavailable. Clients should show an unavailable total and can still display the known MetaMask fee separately ([#11629](https://github.com/MetaMask/core/pull/11629))
- **BREAKING:** `previewPositionModify` and `previewHyperLiquidIsolatedPositionModify` treat an omitted, NaN or negative `feeAmountUsd` as unknown: the resulting margin and liquidation price of an increase or flip are unavailable instead of computed with a $0 fee. Pass `0` only for a known zero fee ([#11629](https://github.com/MetaMask/core/pull/11629))
- **BREAKING:** `getDepositRoutes` and `getWithdrawalRoutes` return routes from every active venue rather than only the default. Filter by `route.providerId` for venue-local money movement; identical asset/chain routes on different venues remain distinct ([#11461](https://github.com/MetaMask/core/pull/11461))
  - `depositWithConfirmation` selects the explicit `providerId`, otherwise the routing default, and fails closed when that venue has no route instead of funding another exchange
- **BREAKING:** Aggregated `getAccountState` and `subscribeToAccount` now expose per-venue snapshots and combined totals instead of the routing default's account. Consumers must use `providerStates[providerId]` for venue-local balances and margin detail ([#11461](https://github.com/MetaMask/core/pull/11461), [#11552](https://github.com/MetaMask/core/pull/11552))
  - `AggregatedPerpsProvider.getAccountState` fans out to every registered venue and returns top-level `totalBalance`, `spendableBalance`, `withdrawableBalance`, `marginUsed` and `unrealizedPnl` as decimal-safe combined totals over the venues that reported data, plus `returnOnEquity` as a margin-weighted combined rate (`100 × Σ unrealizedPnl ÷ Σ marginUsed`, `0` when no margin is used)
  - New optional `AccountState.providerStates` entries, keyed by provider id, hold each venue's own snapshot — including venue-local `crossMarginSummary` and `subAccountBreakdown`, which are never merged into the top level. Identical sub-account names at different venues do not collide
  - New optional `AccountState.aggregate` metadata (`{ status, availableProviders, unavailableProviders, pendingProviders? }`) says whether the totals cover every enabled venue. A `partial` total is a subtotal: consumers must not present it as the complete portfolio value. A failed venue read or a snapshot with a missing or non-finite additive field is an explicit `unavailable` entry — never a zero balance; a confirmed zero or missing venue account is an `available` entry with zero balances
  - Aggregated account reads pass `throwOnUnavailable: true`. HyperLiquid rejects that read when any DEX clearinghouse read or the spot clearinghouse read fails, so the venue is `unavailable` and the combined total is `partial`. Callers that omit the flag receive the reachable DEXs' total when one DEX or the spot read fails; incomplete DEX balances are identified by `unavailableSubAccounts`
  - Aggregated account streams set `requireCompleteAccount` on every venue. While a HyperLiquid DEX account subscription has failed or the spot balance has not loaded, HyperLiquid is `pending` (or `unavailable` after a snapshot) and the combined total is `partial`, rather than counting the reachable DEXs' total as HyperLiquid's complete balance. Direct and single-venue streams keep the lenient total
  - When no venue has usable data, the read throws (REST) or emits `null` (stream) instead of manufacturing an all-zero total
  - The aggregated result carries no venue `providerId`; per-venue attribution lives in `providerStates`. Aggregated wrappers with a single registered venue keep passing the direct result through unchanged
  - `AggregatedPerpsProvider.subscribeToAccount` subscribes to every enabled venue through the multiplexer and emits the same combined contract on each update. The stream is venue fan-out, not default-routed: changing the routing default neither drops a venue's subscription nor erases a still-valid all-venue total. Before a venue's first snapshot it is `pending`, including on `null`; its persisted balance is retained until the venue reports or the account/network context changes. After a snapshot, `null` makes it `unavailable` and removes its balance entry. The callback's optional second argument carries `AccountAggregateMetadata` even when the combined state is `null`, so consumers can distinguish pending from unavailable venues
  - Each simultaneous account subscription owns its venue cache, so one subscription's cleanup never erases another subscription's venue data
  - `PerpsController` now writes `perpsBalances[providerId]` from live account updates: one entry per available venue with `totalBalance`, `unrealizedPnl` and `lastUpdated`. Live updates do not carry historical values forward; all entries are cleared when the selected account changes or the network is toggled. A direct or single-venue stream removes entries for other venues, and changing the provider selection or migrating out of aggregated mode clears them. A stream for an explicit `accountId` other than the selected account only reaches its own callback: it neither writes nor clears `accountState` or balance entries. A venue whose data becomes unavailable has its entry removed rather than left looking live, and a `null` aggregate clears `accountState` but removes only explicitly unavailable venues' balance entries
  - User-data preload assigns each aggregated venue's account state to its own provider cache bucket; the combined total is never stored in a venue's bucket
  - New exported types `PerpsProviderAccountStateEntry` and `AccountAggregateMetadata`
  - A combined snapshot is not replaced by a one-venue fallback while multiple venues remain registered, including when the fallback names the routing default
  - Lighter's optional venue-local `crossMarginSummary` is best-effort: valid balances still contribute when the summary cannot be derived. Core-read failures and malformed balances remain unavailable
- **BREAKING:** `perpsBalances[*].accountValue1dAgo` is optional. State readers must handle a missing historical observation; live account updates never fabricate it from the current balance ([#11461](https://github.com/MetaMask/core/pull/11461))
- **BREAKING:** `setDefaultProvider` no longer moves or invalidates multi-venue account subscriptions: they keep reporting all enabled venues. Combined account snapshots survive default changes; direct or single-venue snapshots are cleared. In-flight account reads are checked against their execution context rather than a subsequently selected default ([#11461](https://github.com/MetaMask/core/pull/11461))
- **BREAKING:** Multi-venue `cancelOrders` and `closePositions` no longer refuse every batch: cancel-all and close-all fan out to enabled venues, and scoped targets execute only on their named venue. Non-empty legacy `symbols` or bare `orderIds` cancel filters and symbols-only closes still require an unambiguous venue and are refused with `PROVIDER_ROUTE_REQUIRED` ([#11461](https://github.com/MetaMask/core/pull/11461))
  - Batch-close fee resolutions are scoped to each execution venue through the optional `providerId` argument of `PerpsProvider.setUserFeeResolution`, including when position pricing fails or matches no positions
  - A supplied `targets` list takes precedence over `closeAll` and `symbols`, and an empty `targets` list closes nothing instead of falling through to close-all. An omitted or empty legacy `symbols` list still closes every position
  - Venues without a fee setter get no fee lookup, and a bounded subscription allowance is reserved venue by venue, so two venues cannot both spend the same remaining allowance
  - Batch-close fee pricing reads each execution venue independently, allowing a reachable venue to use its fee waiver when another venue's positions are unavailable ([#11629](https://github.com/MetaMask/core/pull/11629))
  - Tagged close targets work in single-venue and multi-venue execution, including per-position fallbacks. Missing or throwing venues retain explicit per-target failures, and a venue whose position lookup fails during close-all is reported in `failures` rather than treated as having nothing to close
- **BREAKING:** `PerpsController.cancelOrders` and `PerpsController.closePositions` and their messenger actions now require `status: 'all' | 'partial' | 'none'` in their return types ([#11639](https://github.com/MetaMask/core/pull/11639))
  - Existing result readers can keep using `success`, counts and rows. Typed implementations and handler mocks should return `{ ...result, status: getBatchOperationStatus(result) }` when adapting a provider result.
- `getOrderCapabilities` now reports `pricePrecision` and `orderLimits` for HyperLiquid and Lighter markets, with the new `PerpsPricePrecision` and `PerpsOrderLimits` types ([#11639](https://github.com/MetaMask/core/pull/11639))
  - HyperLiquid: a `significant_figures` grid (5 significant figures, `6 - szDecimals` decimals), size decimals, the $10 minimum order value, Scale rung bounds and TWAP duration and value bounds
  - Lighter: a `fixed_decimals` grid with its `tickSize`, size decimals, minimum order size and value, and Scale rung bounds
  - `orderLimits.minimumAppliesTo` names the orders the minimums apply to: `all_orders` on HyperLiquid, `resting_limit_orders` on Lighter (market and IOC orders are exempt)
  - Both fields are optional. Lighter reports maker bounds as a pair only when both are valid and reachable within the price and size wire limits
- Add `aggregateOrderBookLevels` and `groupOrderBook` to group an order book at a price step with exact decimal bucketing, plus the `GroupedOrderBook` type ([#11639](https://github.com/MetaMask/core/pull/11639))
- Add `estimateCrossMaintenanceMargin` and `estimateCrossLiquidationPrice` for HyperLiquid cross-margin positions, plus the `CrossMarginPosition` type ([#11639](https://github.com/MetaMask/core/pull/11639))
- Add `PERPS_ERROR_COPY` and `getPerpsErrorCopy`, a translation key and English default for every `PERPS_ERROR_CODES` value, and `PERPS_ORDER_TYPE_LABELS` for every `OrderType`, with the `PerpsErrorCopy` and `PerpsOrderTypeLabel` types ([#11639](https://github.com/MetaMask/core/pull/11639))
- Add `getBatchOperationStatus` and the `BatchOperationStatus` and `WithBatchOperationStatus` types ([#11639](https://github.com/MetaMask/core/pull/11639))
- Document these in `docs/client-contract.md` ([#11639](https://github.com/MetaMask/core/pull/11639))
- Publish the `docs/` folder with the package, so clients read the docs for the controller version they install ([#11620](https://github.com/MetaMask/core/pull/11620))
- Correct Perps code comments and the published traces doc where they no longer matched the code: the `PRICE_RANGES_UNIVERSAL` examples and the `PRICE_THRESHOLD.VERY_SMALL` note now describe the sub-floor `<$0` output instead of promising `$0.000001`, the Lighter `getOrderCapabilities` doc lists the margin modes and strategies it returns, the initialization retry backoff reads `1s, 2s`, `AccountState.totalBalance` names `marginSummary.accountValue`, and the traces doc no longer lists the removed names below ([#11604](https://github.com/MetaMask/core/pull/11604))
- **BREAKING:** Normalize known Hyperliquid venue failures to stable `PerpsErrorCode` values on every provider result boundary, including order placement and cancellation, edits, closes, TP/SL updates, margin changes, withdrawals, transfers, and readiness failures. ([#11206](https://github.com/MetaMask/core/pull/11206))
  - Result `error` fields now hold the stable code instead of venue text, and unknown failures return `UNKNOWN_ERROR`. Clients read `errorCode` instead. Mobile does this in [metamask-mobile#39018](https://github.com/MetaMask/metamask-mobile/pull/39018) and Extension in [metamask-extension#47686](https://github.com/MetaMask/metamask-extension/pull/47686).
  - Failed Perps analytics events emitted from Hyperliquid result failures (trade, edit, cancel, close, flip, margin, and withdrawal) now carry the stable `PerpsErrorCode` in `error_message` instead of venue text. Unrecognized failures are grouped as `UNKNOWN_ERROR`; dashboards that group by `error_message` must use code-based buckets. Original venue details remain in error-reporting causes, not analytics properties.
  - Already-closed position detection must check `errorCode === PERPS_ERROR_CODES.POSITION_NOT_FOUND` instead of matching `No position found` in `error`. Mobile migrates `isNoPositionFoundError` and tests close and TP/SL reconciliation in [metamask-mobile#39018](https://github.com/MetaMask/metamask-mobile/pull/39018).
  - Already-gone order cancellation detection must recognize `PERPS_ERROR_CODES.ORDER_NO_LONGER_OPEN` instead of matching `Order was never placed, already canceled, or filled` in `error`. Extension must migrate `isOrderNoLongerOpenError` and its cancel modal before adopting this contract; the paired PR does not yet include that migration.
  - Terminal pins `^23.1.0` and is unaffected until it upgrades. Its order and close refusals and its `POSITION_NOT_FOUND` copy already read `errorCode`. On upgrade it must map `ORDER_POST_ONLY_WOULD_CROSS` and `ORDER_POST_ONLY_WINDOW`, and translate codes on its `editOrder`, `cancelOrder` and `withdraw` results, which otherwise show the raw code.
  - The exported `createErrorResult` now normalizes every input: `error` holds a stable code (or `UNKNOWN_ERROR`), and `errorCode` and provider-tagged `errorDetails` are populated, except that `PRICE_MOVED` retains its existing payload. The normalized error is attached as non-enumerable internal metadata, with the original failure on its `cause`, rather than exposing venue text.
  - Hyperliquid `prepareTradingWallet` errors include `errorCode` and provider-tagged `errorDetails` even when the signer is locked or the wallet has no exchange account yet. A pending setup step still returns `ready: false` without an error.
  - A structured failure the provider raises itself without details, such as the `ORDER_SIZE_MIN` returned when the venue rejects an opening order below its minimum, now also carries provider-tagged details. `PRICE_MOVED` is unchanged.
  - The original failure is never copied into result fields. It stays the `cause` of the reported error, including when `TradingService` reports a failed `closePosition`, `cancelOrder`, or `flipPosition` result, and when it reports a mixed `closePositions` batch.
- **BREAKING:** `HyperLiquidProvider.subscribeToAccount` throws `PROVIDER_NOT_AVAILABLE` if its shared feed is owned by another wallet. Close the old feed's subscriptions before opening a different wallet. Through `PerpsController`, this reports an unavailable balance to the subscriber and leaves other venues live ([#11629](https://github.com/MetaMask/core/pull/11629))
- Publish the `docs/` folder with the package, so clients read the docs for the controller version they install ([#11620](https://github.com/MetaMask/core/pull/11620))
- Correct Perps code comments and the published traces doc where they no longer matched the code: the `PRICE_RANGES_UNIVERSAL` examples and the `PRICE_THRESHOLD.VERY_SMALL` note now describe the sub-floor `<$0` output instead of promising `$0.000001`, the Lighter `getOrderCapabilities` doc lists the margin modes and strategies it returns, the initialization retry backoff reads `1s, 2s`, `AccountState.totalBalance` names `marginSummary.accountValue`, and the traces doc no longer lists the removed names below ([#11604](https://github.com/MetaMask/core/pull/11604))
- Bump `uuid` from `^14.0.2` to `^14.0.3` ([#11645](https://github.com/MetaMask/core/pull/11645))

### Removed

- **BREAKING:** Remove the unused `PERPS_EVENT_PROPERTY.AB_TEST_BUTTON_COLOR` property, the `PERPS_EVENT_VALUE.AB_TEST` values, the `perps.screen.*` and `perps.ui.*` members of `PerpsMeasurementName`, and the `PerpsTraceOperations.MarketData` operation. No Core code imports them, and no checked-in Mobile or Extension source imports them ([#11604](https://github.com/MetaMask/core/pull/11604))

### Fixed

- `PerpsController.flipPosition` now signs the flip at the saved max slippage (`setMaxSlippage`); with nothing saved it uses `ORDER_SLIPPAGE_CONFIG.DefaultMarketSlippageBps` on both venues ([#11650](https://github.com/MetaMask/core/pull/11650))
- HyperLiquid `validateOrder` now rejects leverage `0`, `NaN` or below `1` with `ORDER_LEVERAGE_INVALID`, a non-finite or negative size (or `usdAmount`) with `ORDER_SIZE_POSITIVE`, invalid reduce-only coin caps alongside USD sizes, non-finite limit or current prices with `ORDER_PRICE_POSITIVE`, and a non-finite trigger with `ORDER_TRIGGER_PRICE_POSITIVE` ([#11650](https://github.com/MetaMask/core/pull/11650))
- HyperLiquid refreshes expired account support before ordinary SDK signing and at dispatch. The SDK accessor records multi-sig venue rejections, including singular TWAP status errors. TWAP and Scale can roll back an acknowledged placement after teardown when the account and network still match ([#11650](https://github.com/MetaMask/core/pull/11650))
- `PerpsController.updatePositionTPSL` applies the per-call `maxSlippageBps`, saved preference or 10% default to whole-position market stop losses on HyperLiquid. Its take-profit leg stays a limit at the trigger. `replacePositionTPSLLeg` applies the cap to either leg when no explicit limit is supplied. Market limits round inward from the signed trigger. Standalone partial legs and explicit fill prices retain their pricing. An invalid cap used by a whole-position market leg or an invalid limit refuses the update before existing protection is canceled ([#11650](https://github.com/MetaMask/core/pull/11650))
- Lighter market entries now refresh market metadata and require an active perpetual market. They report the existing `ORDER_UNKNOWN_COIN` code if the market is unavailable for entry. Reduce-only closes stay available ([#11650](https://github.com/MetaMask/core/pull/11650))
- Batch cancellation rejects malformed selections and stops if the issuing account or provider changes before submission. Strict discovery validates fresh venue responses and preserves available orders alongside venue discovery errors. ([#11650](https://github.com/MetaMask/core/pull/11650))
- A TP/SL replacement refused inside SDK signing keeps `TPSL_UPDATE_FAILED` or `PROVIDER_NOT_AVAILABLE` after the SDK wraps the refusal, including when the old protection is restored ([#11650](https://github.com/MetaMask/core/pull/11650))
- Return combined portfolio totals and per-venue completeness metadata from aggregated cached user-data reads, including disk-hydrated startup data, instead of returning only HyperLiquid's account snapshot ([#11461](https://github.com/MetaMask/core/pull/11461))
- Prevent account streams opened without an `accountId` from overwriting or clearing selected-account state after the selected wallet changes ([#11461](https://github.com/MetaMask/core/pull/11461))
- Clear live account state and per-venue balances when the selected EVM wallet changes, is cleared, or a group with no EVM wallet is selected. A repeat selection preserves balances known to belong to that wallet. Pending venues do not inherit restored balances with no wallet attribution ([#11629](https://github.com/MetaMask/core/pull/11629))
  - Account streams and REST reads share the selected group's EVM wallet. A REST response for another wallet can still be returned to the caller but cannot overwrite the selected balance.
  - HyperLiquid account streams replay only balances scoped to the stream's wallet.
- Reject failed position discovery in the per-position `closePositions` fallback instead of treating an unavailable venue account as having no positions to close ([#11461](https://github.com/MetaMask/core/pull/11461))
- Withhold bounded batch-close fee waivers when any selected position has a non-finite value instead of pricing the venue from an understated subtotal ([#11461](https://github.com/MetaMask/core/pull/11461))
- Exclude Lighter from aggregated account totals when `getAccountState` or `subscribeToAccount` requests an account other than the selected wallet; unsupported scopes reject instead of returning or streaming the selected wallet's balance, and an aggregate keeps healthy venues live while marking Lighter unavailable ([#11461](https://github.com/MetaMask/core/pull/11461))
- Report batch-cancel discovery failures in the result instead of throwing or silently skipping orders. When open orders cannot be read from a venue or a HyperLiquid DEX, `cancelOrders` (including cancel-all) still cancels the orders it could discover and returns `error: BATCH_INCOMPLETE` with the unavailable venues and unresolved order IDs in the new `CancelOrdersResult.discoveryFailures` ([#11461](https://github.com/MetaMask/core/pull/11461))
  - `failureCount` includes unresolved requested IDs, or one failure per unavailable venue when its order count is unknown
  - `GetPositionsParams` and `GetOrdersParams` accept optional `throwOnUnavailable` for strict position and open-order discovery; strict open-order reads throw the exported `OrderDiscoveryError` with the orders read from reachable venues and DEXs plus per-venue failures
- Fall back to individual order cancellations for venues without `cancelOrders`, including Lighter, preserving each order's venue and success or failure in mixed-venue batches ([#11461](https://github.com/MetaMask/core/pull/11461))
- Preserve exact decimal `marginUsed` and `unrealizedPnl` totals and the margin-weighted `returnOnEquity` in `aggregateAccountStates` by sharing the account-total calculation with cross-venue aggregation instead of using binary floating-point arithmetic ([#11461](https://github.com/MetaMask/core/pull/11461), [#11552](https://github.com/MetaMask/core/pull/11552))
- Avoid cancelling all orders when `CancelOrdersParams.orderIds` or `symbols` is an empty list; empty filters now select no orders ([#11461](https://github.com/MetaMask/core/pull/11461), [#11552](https://github.com/MetaMask/core/pull/11552))
- Fix `LighterProvider` account subscribers receiving an all-zero `AccountState` when the wallet switches accounts or is deselected. They now receive `null` (balance not yet known), so the aggregated account stream marks Lighter `unavailable` after a prior snapshot (or keeps it `pending` before its first snapshot) instead of recording a confirmed $0 for the new account. A wallet the venue confirms has no Lighter account still receives the empty state ([#11461](https://github.com/MetaMask/core/pull/11461))
- HyperLiquid chase cancels whose child the venue reports gone now read that child's status. A child that filled before the cancel ends the chase as `filled` with its final unfilled size, instead of `canceled` with the size from the last read ([#11592](https://github.com/MetaMask/core/pull/11592))
  - When that status cannot be read, the chase keeps its last status instead of `canceled`. A session kept for HIP-3 collateral cleanup asks for the child's status again on each `getChaseOrders` read until the venue reports it
- HyperLiquid `getChaseOrders` lists only chases placed by the current account on the current network, so a chase started under another account no longer shows, with its cancel action, after the account or network changes ([#11592](https://github.com/MetaMask/core/pull/11592))
  - With no account selected it returns an empty list. Any other failure to read the account rejects instead of reporting no chases, so the live chase lists keep their rows and report the error through `onError`
- HyperLiquid counts the chase cap per account and network, the scope `getChaseOrders` lists, so chases still running for another account or network no longer refuse a placement with `ORDER_CHASE_LIMIT_REACHED` after `checkChasePlacement` allowed it ([#11592](https://github.com/MetaMask/core/pull/11592))
- HyperLiquid TWAP reads raise `executedSize`, `remainingSize`, `executedNotional`, `averagePrice` and `fillProgressBps` from slice fills, so they rise while a TWAP runs instead of staying at the venue's stale 0 ([#11592](https://github.com/MetaMask/core/pull/11592))
- Send the `add_margin` and `remove_margin` Risk Management actions through `PERPS_EVENT_VALUE` constants instead of string literals ([#11608](https://github.com/MetaMask/core/pull/11608))
- HyperLiquid now allows Cross margin on HIP-3 markets whose venue `marginMode` is `normal` or absent: `getOrderCapabilities` reports `supportedMarginModes` `['isolated', 'cross']` for them and Cross orders are accepted ([#11610](https://github.com/MetaMask/core/pull/11610))
  - HIP-3 markets with `marginMode` `noCross` or `strictIsolated`, or `onlyIsolated`, still report `['isolated']` and refuse Cross with `ORDER_MARGIN_MODE_UNSUPPORTED`
  - With manual HIP-3 transfers (`useUnifiedAccount: false`), adding to a Cross position now transfers the new order's margin instead of the whole position's, plus the margin the existing position needs when the order lowers its leverage ([#11623](https://github.com/MetaMask/core/pull/11623))
  - `adaptMarketFromSDK` and `getMarkets` no longer return `marginMode: 'normal'`, a value outside `MarketInfo.marginMode`; a market without a restriction now has no `marginMode`, and the Terminal global snapshot no longer fails schema validation when a market sends `normal`
- The Hyperliquid account stream waits for HIP-3 DEX discovery and at least one DEX account state before publishing, excludes disabled DEXs, and sets `unavailableSubAccounts` while a configured DEX, including one enabled at runtime, has not published or its subscription failed ([#11629](https://github.com/MetaMask/core/pull/11629))
- `calculateWeightedReturnOnEquity` no longer drops accounts whose RoE is 0 when `marginUsed` is given; the Hyperliquid account stream passes it ([#11629](https://github.com/MetaMask/core/pull/11629))
- Lighter account and position reads reject a payload without the expected account or `positions`. Position reads also reject a malformed position value or unrealized PnL, or an open position without a usable initial margin fraction, instead of reporting zero PnL, `NaN` or an invented 1x margin and RoE. The cross margin summary is omitted for an open cross position without a usable initial margin fraction ([#11629](https://github.com/MetaMask/core/pull/11629))

## [24.1.0]

### Added

- Add `AccountState.spotCollateral`, the spot USDC that counts as cross collateral, so clients can pass it to `calculateAccountSummary` instead of assuming spot collateral is `0` ([#11457](https://github.com/MetaMask/core/pull/11457))
  - The value is a canonical USDC decimal string. It is absent while the spot state or the Hyperliquid abstraction mode is still unknown, and `calculateAccountSummary` then leaves `accountRatio` and `crossMarginUsage` undefined
  - Hyperliquid Standard (`disabled` and `default`) reports `'0'`: spot is a separate ledger and is not collateral
  - Hyperliquid Unified and portfolio margin report free spot USDC, `max(0, spot.total - spot.hold)`, counting USDC only. A USDC balance with a missing or non-finite `total` or `hold`, or a response whose `balances` is not a list, leaves the field absent instead of counting the bad amount as `0`. A response that lists no USDC balance is a genuine `'0'`
  - The live account stream republishes when a previously unknown abstraction mode resolves to Standard (`disabled` or `default`). Unknown and Standard both keep spot out of spendable balance, so the stream compares the published `spotCollateral` and pushes `'0'` without waiting for the next balance tick
  - A known Lighter account reports `'0'`. That venue has no separate spot ledger; its collateral is already in the account value. A failed Lighter read still omits the field
- Add `getCrossMarginSpotCollateral(spotState, abstractionMode)`, the same free-spot USDC calculation published as `AccountState.spotCollateral` ([#11457](https://github.com/MetaMask/core/pull/11457))
  - Returns `undefined` while the spot state or the abstraction mode is unknown, `'0'` for Standard (`disabled` and `default`), and free spot USDC for Unified and portfolio margin
- Export the `HyperLiquidAbstractionMode` type (`unifiedAccount`, `portfolioMargin`, `disabled`, `default`), the mode argument of `getCrossMarginSpotCollateral` ([#11457](https://github.com/MetaMask/core/pull/11457))
- Add `PerpsController.getProviderHealth(providerId)` and `PerpsController.subscribeToProviderHealth({ providerId, callback })` (messenger actions `PerpsController:getProviderHealth` and `PerpsController:subscribeToProviderHealth`) to report each provider's health separately, including in aggregated mode ([#11502](https://github.com/MetaMask/core/pull/11502))
  - New types `PerpsProviderHealth`, `PerpsProviderHealthReason` and `SubscribeProviderHealthParams`, and messenger action types `PerpsControllerGetProviderHealthAction` and `PerpsControllerSubscribeToProviderHealthAction`
  - Status is `healthy`, `degraded` (with `reasons`: `socket_down`, `server_errors`, `rate_limited`) or `unavailable` when the provider is not registered, or is disconnected with no reconnect pending. It describes the provider, not its socket: Lighter still reports `healthy` after closing its socket because nothing listens
  - Lighter reports `degraded` while its socket stays down for more than 10 seconds with live streams, after 3 consecutive 5xx responses, or during a 429/405 cooldown, and returns to `healthy` when the socket reopens, a response other than 5xx, 429 or 405 arrives, or the cooldown ends
  - HyperLiquid's health is derived from its connection state and reconnect attempt: `degraded` while it reconnects after a drop or stays disconnected after reconnect attempts, and `unavailable` while it is disconnected with no reconnect attempt (not started, disconnected on purpose, or after a failed first connect)
  - `PerpsProvider` has optional `getProviderHealth` and `subscribeToProviderHealth` methods
- Add `providerCredentials.lighter.socketIdleCloseMs` to set how long the Lighter socket stays open after its last listener leaves (default 30 seconds) ([#11502](https://github.com/MetaMask/core/pull/11502))
- Expose the new Lighter limits and the provider health helpers through subpath exports ([#11502](https://github.com/MetaMask/core/pull/11502))
  - `@metamask/perps-controller/constants` and `@metamask/perps-controller/constants/lighterConfig`: `LIGHTER_REST_REQUESTS_PER_MINUTE`, `LIGHTER_REST_BUDGET_WINDOW_MS`, `LIGHTER_RATE_LIMIT_BASE_COOLDOWN_MS`, `LIGHTER_RATE_LIMIT_MAX_COOLDOWN_MS`, `LIGHTER_SERVER_ERROR_DEGRADED_THRESHOLD`, `LIGHTER_CHANNEL_RELEASE_DELAY_MS`, `LIGHTER_SOCKET_IDLE_CLOSE_MS`, `LIGHTER_RECONNECT_BASE_DELAY_MS`, `LIGHTER_RECONNECT_MAX_DELAY_MS` and `LIGHTER_SOCKET_DOWN_GRACE_MS`
  - `@metamask/perps-controller/utils/providerHealth`: `getHealthFromConnectionState`, `getProviderHealthOf`, `subscribeToProviderHealthOf` and the `ProviderHealthSource` type
  - `@metamask/perps-controller/providers/lighter`: `getLighterReconnectDelayMs`
- Add funding display formatters, so Mobile, Extension and Terminal stop formatting funding locally. Each formatter takes the same `formatters` and `sign` (default `exceptZero`) options as the other display formatters and renders `$---` for a missing value ([#11529](https://github.com/MetaMask/core/pull/11529))
  - `formatPositionFunding(sinceOpen, options)` formats funding since a position opened, with the venue's sign (positive = paid), as Mobile and Extension show it: `formatPositionFunding('1.2345')` returns `-$1.23`, `formatPositionFunding(-1234.5)` returns `+$1,234.50`, and under half a cent `formatPositionFunding(0.0049)` returns `$0.00`
  - `getPositionFundingDirection(sinceOpen)` returns `cost`, `payment` or `none` with the same half-cent threshold, for colouring: `getPositionFundingDirection(0.005)` returns `cost`
  - `formatFundingPayment(amount, options)` formats one funding payment with the trader's sign (positive = received). From a cent up it matches Mobile: `formatFundingPayment(-12.5)` returns `-$12.50`. Below a cent it keeps up to 6 fraction digits, never in exponent notation: `formatFundingPayment(0.003421)` returns `+$0.003421`, and `formatFundingPayment(0.0000004)` returns `$0.00`
  - Type `PerpsFundingDirection`
- Add `PERPS_DISPLAY_PRECISION` values for Terminal's depth chart and TWAP summary: `OrderBookDepthRangePercent` 4, `OrderBookDepthZoomRangePercentMax` 5 and `TwapSuborderSize` 5 ([#11529](https://github.com/MetaMask/core/pull/11529))
- Add `source: 'pasted'` to `formatPerpsUsdInput` for clipboard text, whose decimal point may be `.` in any locale: `formatPerpsUsdInput('1234.56', { formatters: createFormatters({ locale: 'es' }), source: 'pasted' })` returns `{ value: '1234.56', display: '1234,56' }`, where typed text reads `123456` ([#11529](https://github.com/MetaMask/core/pull/11529))
  - Separators still group thousands when 1-3 digits are followed by groups of exactly 3: `1.234.567` and `12.345` stay 1234567 and 12345. Uneven groups keep the last separator as the decimal point: `1.234.5` reads 1234.5
  - Where the locale's decimal is `.`, pasted text reads as typed
- Add margin adjustment calculations for an isolated position, following Mobile's margin utilities, so Mobile and Terminal stop keeping their own copies ([#11529](https://github.com/MetaMask/core/pull/11529))
  - `calculateMaxRemovableMargin(params)` returns the margin that can be removed: the margin above `max(notional / positionLeverage, notional × MARGIN_ADJUSTMENT_CONFIG.MarginRemovalSafetyBuffer)`, less a price-move headroom (`priceMoveBufferRatio`). `calculateMaxRemovableMargin({ currentMargin: 3000, positionLeverage: 50, positionSize: 10, currentPrice: 2000 })` returns `800`
  - `estimateLiquidationPriceAfterMarginChange(params)` estimates the liquidation price after adding or removing margin, anchored on the venue's current one. Adding $1,000 to a 0.5 BTC long liquidating at 80,000 with max leverage 20 returns about `77948.72`
  - `MARGIN_ADJUSTMENT_CONFIG.MarginRemovalPriceMoveBuffer` (0.01), the default headroom
  - Types `MaxRemovableMarginParams` and `LiquidationPriceAfterMarginChangeParams`
- Add `calculateExpectedTriggerPnl({ triggerPrice, entryPrice, size, closingFee })`, the expected PnL when a take profit or stop loss closes a position, net of the closing fee, as Mobile's TP/SL form shows it: `calculateExpectedTriggerPnl({ triggerPrice: 110, entryPrice: 100, size: 2, closingFee: 0.1 })` returns `19.9`. Type `ExpectedTriggerPnlParams` ([#11529](https://github.com/MetaMask/core/pull/11529))
- Add `formatCrossMarginRatio` so Mobile and Extension can render a 0..1 cross margin ratio as an unsigned percentage with at most one decimal ([#11456](https://github.com/MetaMask/core/pull/11456))
  - `formatCrossMarginRatio(0.174)` returns `17.4%`, `formatCrossMarginRatio(0.63)` returns `63%` and `formatCrossMarginRatio(0)` returns `0%`. A negative ratio keeps its minus: `formatCrossMarginRatio(-0.174)` returns `-17.4%`. A missing ratio returns `--%`
  - Pass `createFormatters({ locale })` as `formatters` and the locale's percent style renders the value, so separators, rounding and the `%` placement follow the locale: `formatCrossMarginRatio(0.174, { formatters: createFormatters({ locale: 'de' }) })` returns `17,4 %` (no-break space) and Turkish returns `%17,4`. The ratio is passed to the formatter as is, so decimal ties round as `Intl` percent formatting does (`0.0255` returns `2.6%`, `-0.0255` returns `-2.6%`). A ratio that rounds to zero is `0%`, never `-0%`. The minus sign is the shared `-`, the same prefix as the other display formatters
  - This is the percent-style formatter. `formatPercentage`, `formatFundingRate` and `formatLiquidationDistance` still append a bare `%` after a fixed-decimal number, so in `de` this returns `17,4 %` while `formatPercentage(17.4, { decimals: 1, sign: 'never' })` returns `17,4%`. A follow-up should move those three onto the same percent style
  - `PERPS_DISPLAY_PRECISION.CrossMarginRatioPercent` is 1, the most decimals shown

### Changed

- Bump `@metamask/utils` from `^12.0.1` to `^12.0.2` ([#11474](https://github.com/MetaMask/core/pull/11474))
- Bump `@metamask/authenticated-user-storage` from `^4.1.0` to `^4.2.0` ([#11488](https://github.com/MetaMask/core/pull/11488))
- Bump `@metamask/keyring-controller` from `^28.2.0` to `^28.2.2` ([#11474](https://github.com/MetaMask/core/pull/11474), [#11537](https://github.com/MetaMask/core/pull/11537))
- Bump `@metamask/profile-sync-controller` from `^36.1.1` to `^36.1.2` ([#11474](https://github.com/MetaMask/core/pull/11474))
- Bump `@metamask/subscription-controller` from `^15.2.1` to `^15.2.2` ([#11472](https://github.com/MetaMask/core/pull/11472))
- Bump `@metamask/transaction-controller` from `^73.1.2` to `^74.0.0` ([#11472](https://github.com/MetaMask/core/pull/11472))
- Lighter releases a stream channel 5 seconds after its last listener leaves: it sends `unsubscribe`, drops the channel from the reconnect set and drops its cached order book, candle series or price snapshot ([#11502](https://github.com/MetaMask/core/pull/11502))
  - Applies to `order_book`, `candle`, `trade` and `market_stats` channels; account channels are released as a group once no account, position, order or fill listener is left
  - A listener that returns within the wait keeps the channel without new frames
  - Frames that arrive after a release are ignored, so they no longer refill cached prices, positions or orders, or trigger an order-book resync
- Lighter keeps its socket open for an idle period after the last listener leaves instead of closing it at once, so moving between screens does not reconnect, re-authenticate or re-request account channels ([#11502](https://github.com/MetaMask/core/pull/11502))
- Lighter reconnects with exponential backoff and jitter (1 second doubling to 30 seconds) instead of every 5 seconds, and resets the delay after a successful open ([#11502](https://github.com/MetaMask/core/pull/11502))
  - Connection-state listeners receive the pending attempt number with `disconnected`, and attempt 0 when the socket closed because nothing listens
  - A reconnect subscribes only channels that still have listeners
  - A new subscription made while a reconnect is pending waits for it instead of connecting at once
  - The debug logger records the subscribed-channel count and each reconnect attempt and delay
- Lighter holds its REST reads back during a 429/405 cooldown (Retry-After, else 1 second doubling, capped at 60 seconds) and within a 60-requests-per-minute budget ([#11502](https://github.com/MetaMask/core/pull/11502))
  - Never held back: order submission, nonce and transaction lookups, the order-book and exact-order reads that chase flows check for freshness, and every request made during an order, close, edit, cancel, TP/SL, recovery-protection, margin or withdrawal call, including its fresh-price, market, account and signer reads
  - A read still held when the provider disconnects is cancelled without being sent
  - A non-2xx Lighter response with a non-JSON body (such as a rate-limit page) now fails with the HTTP status as its error code instead of a JSON parse error

## [24.0.0]

### Added

- Add `PerpsController.setDefaultProvider` (messenger action `PerpsController:setDefaultProvider`) to save the default venue for aggregated-mode routing, and a persisted `defaultProvider` state field separate from `activeProvider` ([#11421](https://github.com/MetaMask/core/pull/11421))
  - Unlike `switchProvider`, changing the default never re-initializes the controller or reconnects provider transports: the live aggregated provider's routing default is updated in place and both venues stay connected
  - Default-routed streams (account, available to trade, candles, order book, open-interest caps, TWAP and connection-state listeners) move to the new venue, and the cached `accountState` snapshot is cleared until the new venue delivers matching data
  - Default-routed TWAP subscribers receive an empty snapshot when the default changes, replacing the previous venue's schedules even when the new venue has no native TWAP stream
  - Available-to-trade subscriptions without an explicit route invalidate the previous venue's value through `onError` before moving; explicitly routed subscriptions stay on their venue
  - `getAccountState` responses are attributed to the provider that served them: the provider id is captured before the venue request is awaited, so changing the default mid-request does not mislabel the balance in the user-data preloader's provider bucket
  - REST account responses are validated against the active direct venue, or the default venue in aggregated mode, so a different saved default does not block direct-mode balance updates. A response from a previous venue, such as one that resolves after the default moved, is discarded instead of overwriting the new venue's balance snapshot
  - An account-stream consumer is notified with an unavailable (`null`) snapshot when the default changes, so a channel that caches the balance separately from `accountState` does not keep showing the previous venue's value while the new venue's first update pends
  - A stream whose previous venue fails to unsubscribe, or that fails to re-open, is reported instead of aborting the move for the other streams. A stream that fails to re-open is retried on the next `setDefaultProvider` call
  - The saved `defaultProvider` is kept when its venue is temporarily unavailable: aggregated mode uses HyperLiquid as an in-memory fallback, accepts its account balances, and restores the saved route on a later successful initialization
  - Returns the new `SetDefaultProviderResult` type (`{ success, defaultProvider, error? }`)
  - Persist `hasExplicitDefaultProviderSelection` when `setDefaultProvider` succeeds, including unchanged defaults, so migration preserves user choices across cold starts but still infers the direct venue when `defaultProvider` was only automatically persisted ([#11421](https://github.com/MetaMask/core/pull/11421))
  - New messenger action type `PerpsControllerSetDefaultProviderAction`
- Add migration to aggregated mode behind the version-gated `perpsMultiProviderModeEnabled` remote feature flag ([#11421](https://github.com/MetaMask/core/pull/11421))
  - When the flag is on, a persisted direct `activeProvider` (`hyperliquid` or `lighter`) migrates to `aggregated`, preserving an existing saved `defaultProvider` or inferring it from the previous direct venue for legacy state, so both venues' positions and balances are read at the same time
  - A default saved with `setDefaultProvider` before initialization is preserved even if the multi-provider flag arrives later
  - An explicit `switchProvider` to a direct venue is honored while `perpsMultiProviderModeEnabled` is on, and is preserved across later initialization (network toggle, disconnect/init, cold start) through the persisted `hasExplicitProviderSelection` flag, so the switch result, `activeProvider` and the active provider instance agree
  - When the flag is explicitly disabled or fails its version gate, direct-provider mode is restored, including for existing aggregated sessions. The saved default preference is kept, unrouted writes are allowed again, and switches back to aggregated mode are rejected while disabled. Missing flags or pending validation do not trigger a rollback
  - `hasMigratedToMultiProvider` is persisted separately from explicit user selections, so re-enabling the flag after an unavailable venue forced a direct-mode fallback does not overwrite the previously inferred default, including across restarts
  - Existing Core subscriptions are rebound to the replacement provider during automatic rollback and subsequent initialization retries, keeping their original cleanup functions until successful recovery, unsubscribe or an explicit context change
  - Mobile rollout requires removing navigation-driven `switchProvider` calls before the flag's minimum supported version; see the README's multi-provider rollout prerequisites
- Add a structured `PROVIDER_ROUTE_REQUIRED` error code: in aggregated mode with multiple registered venues, a write that does not name a venue is refused with it instead of silently falling back to the default provider ([#11421](https://github.com/MetaMask/core/pull/11421))
  - Applies to `placeOrder`, `editOrder`, `cancelOrder`, `closePosition`, `updatePositionTPSL`, `replacePositionTPSLLeg`, `updateMargin`, `withdraw` and `flipPosition` (a flip names its venue through `position.providerId`)
  - `cancelOrders` and `closePositions` cannot name a venue, so they are always refused while multiple venues are registered instead of reaching the default venue. The refusal has zero counts, empty `results` and the code in a batch-level `error`
  - `CancelOrdersResult` has a new optional batch-level `error` field, matching `ClosePositionsResult`
  - Direct single-provider modes and aggregated wrappers with one registered venue, including HyperLiquid-only fallback when Lighter is unavailable, accept writes without an explicit route: they already have exactly one destination
  - A write queued across a cold-start migration to aggregated mode is checked against the provider it actually reaches
  - `PROVIDER_ROUTE_REQUIRED` widens the exported `PerpsErrorCode` union. Clients that key an exhaustive `Record<PerpsErrorCode, …>` must add an entry when they upgrade
- Add `PerpsController.getPublicTrades` and `PerpsController.subscribeToPublicTrades` (messenger actions `PerpsController:getPublicTrades` and `PerpsController:subscribeToPublicTrades`) to read and stream a market's public trades, every user's trades rather than only the account's fills, on the active provider ([#11460](https://github.com/MetaMask/core/pull/11460))
  - `getPublicTrades({ symbol, limit?, providerId? })` resolves to the most recent trades, newest first (default 50; Hyperliquid returns its last 10 and Lighter at most 100). It rejects a `limit` that is not a positive integer, and resolves to `[]` when the active provider changes before the venue answers
  - `subscribeToPublicTrades({ symbol, callback, onError?, providerId? })` returns a cleanup function, like `subscribeToOrderBook` and `subscribeToCandles`. The callback receives each batch of new trades the venue pushes, newest first. Only a subscription that opens the venue channel may first receive the venue's recent trades, and one that joins a market another subscription already streams receives only new trades, so seed the list with `getPublicTrades` and dedupe on `id`. Nothing is delivered after cleanup, after the provider that opened the stream stops being the active one, or for another symbol. On Hyperliquid, like `subscribeToCandles`, the stream is not restored after the client service reconnects its WebSocket, so resubscribe after a reconnect
  - Hyperliquid and Lighter implement both on testnet and mainnet with the same `PublicTrade` shape: `{ id, symbol, price, size, side, timestamp, txHash?, providerId }`, where `side` is the aggressor's (`buy` or `sell`). `AggregatedPerpsProvider` routes to `providerId`, else the default provider. Like `subscribeToCandles`, an unrouted stream moves to the new default when `setDefaultProvider` changes it, and an unrouted read resolves to `[]` if the default changes before the venue answers
  - New optional `PerpsProvider.getPublicTrades` and `PerpsProvider.subscribeToPublicTrades` members, and types `PublicTrade`, `GetPublicTradesParams`, `SubscribePublicTradesParams`, `PerpsControllerGetPublicTradesAction` and `PerpsControllerSubscribeToPublicTradesAction`
  - Subpath exports `@metamask/perps-controller/constants/lighterConfig` and `@metamask/perps-controller/utils/*` also expose `LIGHTER_RECENT_TRADES_MAX_LIMIT`, `buildPublicTrade`, `sortPublicTradesNewestFirst`, `PublicTradeFields`, `adaptPublicTradesFromHyperLiquid` and `adaptPublicTradesFromLighter`

### Changed

- **BREAKING:** `tradeConfigurations` state is keyed by provider and then market symbol (`{ [network]: { [providerId]: { [symbol]: config } } }`), so leverage, order-book grouping, margin mode and pending config saved for one venue no longer apply to the same symbol on another venue ([#11421](https://github.com/MetaMask/core/pull/11421))
  - Persisted state written by older versions migrates automatically: entries move under the venue that was active when they were saved
  - The trade-configuration methods (`getTradeConfiguration`, `saveTradeConfiguration`, `savePendingTradeConfiguration`, `getPendingTradeConfiguration`, `clearPendingTradeConfiguration`, `getOrderBookGrouping`, `saveOrderBookGrouping`, `getMarginMode`, `saveMarginMode`) and the `selectTradeConfiguration`, `selectPendingTradeConfiguration`, `selectOrderBookGrouping` and `selectMarginMode` selectors take an optional trailing `providerId` argument. Omitting it keeps the previous behaviour: the active provider in direct mode, the default provider in aggregated mode
  - Implicit trade-configuration reads, writes and selectors resolve against the live venue during fallback and recovery, rather than the saved preference. The live venue is exposed as non-persisted `effectiveProvider` state while `defaultProvider` stays unchanged; explicit `providerId` routes still take priority
  - `effectiveProvider` is cleared when switching providers or networks and during initialization, so implicit trade-configuration reads, writes and selectors use the selected destination while reconnecting instead of the previous venue's settings
  - Types `PerpsPendingTradeConfiguration`, `PerpsTradeConfiguration` and `PerpsProviderTradeConfigurations`

### Fixed

- Stop a HyperLiquid Chase from re-pricing one tick above its own order when it rests at a whole-number price: the book prints that level as `74676.0` while the order was placed at `74676`, so the Chase no longer reads its own order as the touch and walks its price every interval ([#11459](https://github.com/MetaMask/core/pull/11459))
- Retry a HyperLiquid Chase replacement the venue refuses as post-only (or too far from the oracle) at the next interval instead of ending the Chase as `failed`; `getChaseOrders` reports it `active` with `restingOrderId: null` until the remainder rests again, and the Chase ends `failed` after three refusals in a row ([#11459](https://github.com/MetaMask/core/pull/11459))
  - A book read that fails while the retry is due keeps the Chase running instead of ending it as `failed`
  - `suspendChaseOrders` reports a Chase that has nothing resting while the retry is due as `failed`, not `backgrounded`
  - A Chase whose `chaseMaxDurationMs` window closes while the retry is due, with nothing resting, ends `failed`, not `duration_reached`
  - `cancelOrder` and `cancelOrders` with the order ID of the child the refused replacement was meant to replace still stop that Chase, so no replacement is placed after the cancel
- End a HyperLiquid Chase as `filled` when a partial fill leaves a remainder worth less than the venue's $10 order minimum, with that remainder as `remainingSize`, instead of submitting it and ending as `failed` ([#11459](https://github.com/MetaMask/core/pull/11459))
- Fix `updateMargin` dropping its `providerId` route before reaching the provider, so an explicit venue now answers in aggregated mode ([#11421](https://github.com/MetaMask/core/pull/11421))
- Harden the trade-configuration state writes against prototype pollution: `symbol` and venue keys are validated before they index persisted state, so a `__proto__`/`constructor`/`prototype` key (or an unknown venue id) from a JS caller or tampered persisted state is ignored instead of corrupting the record's prototype chain ([#11421](https://github.com/MetaMask/core/pull/11421))

## [23.1.0]

### Added

- Add display formatters for the perps values Mobile, Extension and Terminal still format locally. Each takes the same `formatters` and `sign` options and renders the shared placeholder for a missing value ([#11415](https://github.com/MetaMask/core/pull/11415))
  - `formatFeeBps(rate, options)` formats a fee rate in basis points: `formatFeeBps(0.00045)` returns `4.5 bps`
  - `formatLiquidationDistance(entryPrice, liquidationPrice, options)` formats the distance to the liquidation price: `formatLiquidationDistance(100, 70)` returns `30.00%`, and a missing or non-positive price returns `--%`
  - `formatPerpsCompact(value, { field })` abbreviates with `K`, `M`, `B` or `T` for the field shown: `volume` (`$1.23M`, `$123K`, `$999.50`), `orderBookUsd` (`$2.1K`, and `PRICE_RANGES_UNIVERSAL` below 1,000) and `orderBookSize` (`604.9K`, and `formatPositionSize` with `szDecimals` below 1,000). A volume that rounds up to 1,000 at its scale moves to the next one (`999999` returns `$1.00M`)
  - `getPerpsOrderBookPriceFormat(grouping, { midPrice, szDecimals })` and `formatPerpsOrderBookPrice(price, format, options)` render every order book price with the decimals of the selected grouping, capped at `MaxPriceDecimals` minus `szDecimals`, abbreviated (`$87K`) when that is not longer
  - `formatPerpsUsdInput(input, options)` masks a USD amount input to 2 decimals and 9 digits with the locale's separators, and returns the canonical `value` and the `display`. Typed text reads the locale's decimal separator, so in `de` `1.2345` returns `{ value: '12345', display: '12.345' }`; pass `source: 'value'` for a stored canonical amount: `formatPerpsUsdInput('1234567.5', { formatters: createFormatters({ locale: 'de' }), source: 'value' })` returns `{ value: '1234567.5', display: '1.234.567,5' }`
  - Types `PerpsCompactField`, `PerpsCompactFormatOptions`, `PerpsOrderBookLadderOptions`, `PerpsOrderBookPriceFormat`, `PerpsOrderBookPriceFormatOptions`, `PerpsPercentageFormatOptions`, `PerpsUsdInput` and `PerpsUsdInputFormatOptions`
- Add a `symbol` option to `formatPerpsFiat` and `formatPerpsOrderBookPrice`: `false` omits the currency symbol for chart labels, e.g. `formatPerpsFiat(2480.37, { ranges: PRICE_RANGES_UNIVERSAL, symbol: false })` returns `2,480.4` ([#11415](https://github.com/MetaMask/core/pull/11415))
- Add a `stripTrailingZeros` option to `formatPercentage`, for TWAP progress: `formatPercentage(25, { decimals: PERPS_DISPLAY_PRECISION.TwapProgressPercent, stripTrailingZeros: true, sign: 'never' })` returns `25%` ([#11415](https://github.com/MetaMask/core/pull/11415))
  - It takes a percentage: Mobile's `formatTwapProgressPercent` takes basis points and clamps to 0–100%, so callers divide by 100 and clamp before switching
- Add `PERPS_DISPLAY_PRECISION` values for these displays, following Mobile: `FeeBps` 2, `LiquidationDistancePercent` 2, `TwapProgressPercent` 2, `UsdInput` 2, `UsdInputMaxDigits` 9, `VolumeCompact` 2, `VolumeCompactThousands` 0, `OrderBookCompact` 1 and `OrderBookAbbreviatedPriceMax` 3 ([#11415](https://github.com/MetaMask/core/pull/11415))

## [23.0.0]

### Added

- Add `PerpsController.replacePositionTPSLLeg` (messenger action `PerpsController:replacePositionTPSLLeg`) to replace only the take profit or only the stop loss of an open position ([#11410](https://github.com/MetaMask/core/pull/11410))
  - Takes `{ symbol, leg: 'tp' | 'sl', triggerPrice, limitPrice?, maxSlippageBps?, expectedPosition?, trackingData?, providerId? }`. Omit `limitPrice` to execute at market when the trigger fires, capped by `maxSlippageBps`, else the saved `maxSlippageBps` preference, else the 10% TP/SL default
  - Hyperliquid cancels only triggers on the requested side and places the new leg position-bound (whole position, size 0). The other leg keeps its order id. `updatePositionTPSL` is unchanged
  - Lighter, or any provider without the method, rejects with the new `TPSL_LEG_REPLACE_UNSUPPORTED` error code without cancelling or placing any order
  - `TPSL_LEG_REPLACE_UNSUPPORTED` widens the exported `PerpsErrorCode` union. Clients that key an exhaustive `Record<PerpsErrorCode, …>` must add an entry when they upgrade: Mobile's `app/components/UI/Perps/utils/translatePerpsError.ts` and Extension's `ui/components/app/perps/utils/translate-perps-error.ts`
  - New optional `PerpsProvider.replacePositionTPSLLeg` member, and types `PositionTPSLLeg`, `ReplacePositionTPSLLegParams` and `PerpsControllerReplacePositionTPSLLegAction`
- Add a `formatters`, `decimals` and `sign` options object to the display formatters so Mobile, Extension and Terminal can drop their local copies ([#11406](https://github.com/MetaMask/core/pull/11406))
  - `formatPercentage(value, decimalsOrOptions)` and `formatPositionSize(size, szDecimalsOrOptions)` still take the number they took before, or an options object
  - `formatPnl(pnl, options)`, `formatPerpsFiat(balance, options)` and `formatFundingRate(value, options)` take the same `formatters`, `decimals` and `sign` options
  - `formatters` gives the locale: pass `createFormatters({ locale })` from `@metamask/client-utils`, built once per locale. `formatPnl(1234.5, { formatters: createFormatters({ locale: 'es' }) })` returns `+1234,50 $`. Without it the output stays `en-US`. This package does not depend on `@metamask/client-utils`
  - `sign` is `auto`, `always`, `exceptZero` or `never`. Defaults keep today's output: `always` for `formatPercentage` and `formatPnl`, `auto` otherwise
  - Types `PerpsDisplayFormatOptions`, `PerpsFiatFormatOptions`, `PerpsFundingRateFormatOptions`, `PerpsIntlFormatters` and `PerpsSignDisplay`
- Add `PERPS_DISPLAY_PRECISION`, the decimals to pass as `decimals` for each displayed value ([#11406](https://github.com/MetaMask/core/pull/11406))
  - `RoePercent` 1, `SlippageEstimatePercent` 4, `FundingRatePercent` 4, `FeeRatePercent` 3, `Percentage` 2, `Pnl` 2, `Fee` 2 and `MaxPriceDecimals` 6
- Add `PerpsController.subscribeToAvailableToTrade` and the `PerpsController:subscribeToAvailableToTrade` messenger action to stream one market's available to trade per side, as the venue reports it ([#11405](https://github.com/MetaMask/core/pull/11405))
  - The callback receives `PerpsAvailableToTrade` (`providerId`, `symbol`, `long`, `short`, decimal USD strings). Hyperliquid reads it from `activeAssetData.availableToTrade`, which includes the market's open position, its PnL, resting orders and leverage, and pushes a new value when they change
  - Until the first value arrives it is unknown: clients keep `undefined` and show a placeholder. Providers that cannot read it from their venue (Lighter today) never call back, so it stays `undefined`; nothing is computed locally
  - The stream is reopened after the WebSocket transport is replaced and ends when the controller disconnects
  - Transient venue failures are retried on the same transport (3 attempts) before `onError` is called
  - `onError` receives a failure to open the stream or one that stops it later (for example a rejected resubscription), so clients can reset the value to `undefined`. It is not terminal: keep the subscription, since the stream reopens when the transport is replaced
  - Optional provider method `PerpsProvider.subscribeToAvailableToTrade`; types `PerpsAvailableToTrade`, `SubscribeAvailableToTradeParams` and `PerpsControllerSubscribeToAvailableToTradeAction`
  - `AccountState.spendableBalance` and `withdrawableBalance` are unchanged: they stay the account-wide withdrawable that clients label "Available" today

### Changed

- **BREAKING:** Display formatters render the shared placeholder for a missing value (`undefined`, `null`, an empty or non-numeric string, `NaN` or an infinite value) instead of a formatted zero ([#11406](https://github.com/MetaMask/core/pull/11406))
  - `formatPercentage` and `formatFundingRate` return `--%` (`PERPS_CONSTANTS.FallbackPercentageDisplay`) instead of `0.00%` and `0.0000%`; `formatFundingRate` with `showZero: false` still returns an empty string
  - `formatPnl` and `formatPerpsFiat` return `$---` (`PERPS_CONSTANTS.FallbackPriceDisplay`) instead of `$0.00`, or `<$0.01` for `null`
  - `formatPositionSize` returns `--` (`PERPS_CONSTANTS.FallbackDataDisplay`) instead of `0`
  - `formatPercentage(null)` and `formatPositionSize(null)` no longer throw
  - Migration: code that detects a missing value by comparing the output with a zero string must compare it with the placeholder instead, before reading a leading `-` as a negative value. Mobile's `PerpsMarketStatisticsCard` compares `formatFundingRate` output with `FUNDING_RATE_CONFIG.ZeroDisplay` and then reads `startsWith('-')` as a negative rate, so a missing rate would show `--%` in the negative colour; it must check `PERPS_CONSTANTS.FallbackPercentageDisplay` first. This ships with the Mobile upgrade (TAT-4533). Terminal's order book parses `formatPositionSize` output with `Number`, so a `NaN` size there shows `NaN` instead of `0` until Terminal adopts the placeholder (TAT-4568). Extension's TP/SL price editor strips `formatPerpsFiat` output, but only for a finite price
- A value that rounds to zero at the displayed precision has no minus sign: `formatPercentage(-0.004)` returns `+0.00%` instead of `-0.00%`, and `formatPositionSize(-0.004, 0)` returns `0` instead of `-0` ([#11406](https://github.com/MetaMask/core/pull/11406))
- `formatPerpsFiat` keeps the sign of a negative value below the range threshold: `formatPerpsFiat(-0.004)` returns `-<$0.01` instead of `<$0.01` ([#11406](https://github.com/MetaMask/core/pull/11406))
- `formatPerpsFiat` returns a range's `customFormat` output unchanged instead of stripping its trailing zeros ([#11406](https://github.com/MetaMask/core/pull/11406))
- `formatPercentage` and `formatFundingRate` group thousands: `formatPercentage(1234.56)` returns `+1,234.56%` instead of `+1234.56%` ([#11406](https://github.com/MetaMask/core/pull/11406))

### Fixed

- Bound `subscribeToAvailableToTrade` retries on Hyperliquid: open and post-open transient failures share one 3-attempt budget that resets only when a value arrives, so a venue that accepts the stream and then keeps failing it now reaches `onError` once instead of retrying indefinitely ([#11413](https://github.com/MetaMask/core/pull/11413))

## [22.3.0]

### Added

- Export `estimateCloseReceive` so Mobile, Extension and Terminal show the same "You'll receive" amount when closing a position ([#11378](https://github.com/MetaMask/core/pull/11378))
  - It returns `marginReturned`, `realizedPnl`, `fee` and `receive` in USD for a full or partial close of `closeSize` base units at the close `price`. A `closeSize` above the position size closes the whole position
  - Margin returned is the closed share of `marginUsed`, less the unrealized PnL for Hyperliquid isolated margin, which holds it. Cross margin is taken as reported. Lighter isolated `marginUsed` is the margin the position requires, not its allocated collateral, so a Lighter isolated close has `undefined` `marginReturned` and `receive`. Pass the provider holding the position as `providerId`: `Position.providerId` is only set under aggregation. For isolated margin on an unknown provider, `marginReturned` and `receive` are `undefined` too
  - `fee` is the closed notional times the supplied `feeRate`. Pass `FeeCalculationResult.feeRate` from `calculateFees` for the close: it already applies the maker or taker rate and any fee discount
  - `receive` is margin with its PnL less the fee, each rounded to cents (half away from zero) first, so a margin row that includes the PnL and a fee row add up to it
  - A figure is `undefined` while an input it needs is missing or unusable, never 0
  - Types `CloseReceiveEstimateParams` and `CloseReceiveEstimate`
  - Migration: it replaces Terminal's `estimateCloseReceive` and `CloseReceiveEstimate` in `src/features/perpetuals/order/utils/close-sizing.ts`, Mobile's `receiveAmount` in `usePerpsClosePositionForm.ts` and Extension's `youWillReceive` in `close-position-modal.tsx`
  - Terminal calls it in `useCloseReceiveEstimate` (`src/features/perpetuals/order/components/TradeActivityPanel/CloseReceiveBreakdown.tsx`), passes `feeRate` instead of the quoted fee amount and `providerId` instead of `marginIncludesUnrealizedPnl`, and uses `undefined` where it used `null`, for `price` as well as the result. Terminal rounded margin and PnL apart, so a total can move by a cent: 62.42 becomes 62.43 when margin of 62.5625 and a PnL of -0.125 meet a fee of 0.01
  - Mobile and Extension change in four ways. They subtracted unrealized PnL from `marginUsed` on cross positions too, understating a winning cross close and overstating a losing one. Their `Math.round` rounded 1.005 to 1.00 and 8.995 to 8.99, where this gives 1.01 and 9.00. A fee rate not yet quoted gave a fee of 0, where this gives `undefined`. A market close passes the live price, and its PnL is computed at that price rather than read from `unrealizedPnl`
  - On every client, a Lighter isolated close shows no receive amount until Lighter's allocated collateral is on `Position`, where it showed one built on the required margin
- Export `calculateNetClosedPnl` to show a fill's closed PnL net of its fee: `OrderFill.pnl` less `OrderFill.fee`, or `undefined` when either is missing, empty or not a number ([#11378](https://github.com/MetaMask/core/pull/11378))
  - Type `NetClosedPnlParams`
  - Migration: in Terminal's `formatClosedPnl` (`src/features/perpetuals/order/components/AccountHistory/history-format.ts`) it replaces the net computation (`gross - cost`), and the formatting stays there. Terminal passes `{ pnl: realizedPnl, fee }` and reads `undefined` where it read `null`. It also replaces the PnL-minus-fee in Mobile's and Extension's `transactionTransforms.ts`. Mobile and Extension read a missing fee as 0, where this returns `undefined`
- Export `estimateIsolatedLeverageChange` so clients show what changing an isolated position's leverage, with no size change, does to its margin and liquidation price ([#11378](https://github.com/MetaMask/core/pull/11378))
  - It returns `removableMargin`, `margin` and `liquidationPrice` for `position` moving to `leverage`. Pass the provider as `providerId`, the position's `MarketInfo` from `getMarkets` as `market`, and the asset's `marginTiers` from `resolveHyperLiquidMarginTiers`
  - Hyperliquid keeps an isolated position's margin when its leverage changes. On a rise, `removableMargin` is the drop in initial margin at mark, notional / current leverage less notional / new leverage. It is capped so the margin left covers the larger of the new initial margin and `MARGIN_ADJUSTMENT_CONFIG.MarginRemovalSafetyBuffer` of notional, plus 1% of notional for price movement. Margin the user added and unrealized profit stay. `margin` and `liquidationPrice` assume `removableMargin` is removed
  - On a strict isolated market (`MarketInfo.marginMode` `strictIsolated`), Hyperliquid does not let margin leave an open position, so `removableMargin` is 0 and `margin` and `liquidationPrice` keep the margin held. `noCross` only rules out cross margin, so margin can leave as on a market without `marginMode`
  - A fall frees nothing. Hyperliquid rejects a fall the margin cannot cover, so every figure is then `undefined`
  - Every figure is also `undefined` for cross margin, for a provider other than Hyperliquid (Lighter isolated `marginUsed` is the required margin, not the collateral), while `market` is `undefined`, has a `marginMode` this does not know, or has `onlyIsolated` without `marginMode` (as `getMarkets` returns markets from the Terminal API with `useTerminalApi` and no global snapshot URL, which may then be strict isolated or `noCross`), for a leverage above the max leverage of the margin tier the position's notional is in, and for a missing or unusable input. Without margin tiers the leverage cap is not checked and `liquidationPrice` is `undefined`
  - Types `IsolatedLeverageChangeParams` and `IsolatedLeverageChange`
  - Migration: Terminal's leverage write, `useUpdateLeverage` in `src/features/perpetuals/queries/update-leverage-mutation.ts` (called from the `OrderFormLeverageEditor` and `OrderFormMarginModeEditor` dialogs), can release `removableMargin` with `updateIsolatedMargin` after `updateLeverage` when it is above 0. This restores the release Terminal removed pending this helper, which computed the amount with its local `calculateMaxRemovableMargin` from `src/features/perpetuals/order/utils/margin-adjustment.ts` at the new leverage. That amount included added margin and unrealized profit
  - Migration: Terminal's `ControllerPerpsProvider.estimateIsolatedLeverageChange` (`src/features/perpetuals/infra/perps-controller/ControllerPerpsProvider.ts`) must pass `market`, the symbol's `MarketInfo` from `getMarkets`; the call does not compile without it. Treat an `undefined` `removableMargin` as releasing nothing

### Fixed

- `previewHyperLiquidIsolatedPositionModify`, and so `PerpsController.previewPositionModify` for Hyperliquid, keeps an isolated position's existing margin when the order leverage differs from the position's, as the venue does, and adds only the order's own margin. It used to re-margin the whole position at the order leverage ([#11378](https://github.com/MetaMask/core/pull/11378))
  - A 2x BTC short of 0.00014 raised to 3x, with a second 0.00014 short at 76,148, now previews 8.87 of margin, which Hyperliquid testnet held, where it showed 7.09
  - At a lower order leverage, margin above the new initial margin now stays: 1,200 on a $2,000 5x long with a 0.5 order at 4x previews 1,450, not 750
  - At a lower order leverage the existing margin cannot cover, Hyperliquid rejects the leverage change, so `resulting.margin` and `resulting.liquidationPrice` are unavailable and `resulting.leverage` is the order leverage. They used to show the position topped up
  - `resulting.leverage` is mark notional over the resulting margin, so it can sit below the order leverage when margin is kept from before a rise

## [22.2.0]

### Added

- Export shared TP/SL calculations so Mobile, Extension and Terminal compute the same RoE and trigger prices ([#11343](https://github.com/MetaMask/core/pull/11343))
  - `calculatePriceForRoE` and `calculateSignedRoEForPrice` convert between a trigger price and a signed RoE (positive at a gain, negative at a loss, for take profit and stop loss alike), scaled by leverage, with a stop loss's loss capped at 99% per 1x of leverage
  - `calculateRoEForPrice` returns the RoE on the trigger's own side, a take profit's gain or a stop loss's loss, and zero for a trigger on the wrong side
  - The RoE calculations need a known `leverage`: they return `''` while it is missing rather than assume 1x, and `''` for a non-finite price, leverage or RoE
  - RoE is measured from `entryPrice` when set and from `currentPrice` when it is omitted; a set `entryPrice` that is not a finite number above zero, such as `0` or `NaN`, gives `''` rather than falling back to `currentPrice`
  - `calculatePriceForPercentage` and `calculatePercentageForPrice` convert between a trigger price and a price move
  - `calculatePriceForRoE` and `calculatePriceForPercentage` keep the decimals a trigger price needs at its price, as set by `TP_SL_PRECISION_CONFIG`, without trailing zeros; the provider rounds the price to the asset's precision when the order is sent
  - `getMaxStopLossPercentage` and `isValidStopLossPercentage` bound the stop loss percentage
  - `isPositiveTriggerPrice`, `isValidTakeProfitPrice`, `isValidStopLossPrice` and `isStopLossSafeFromLiquidation` check a trigger price's sign, side and distance from liquidation
  - `validateTPSLPrices` checks a take profit and stop loss pair and returns `valid`, `invalid` or `unresolved`. A set price that does not read as a positive number, or a stop loss beyond liquidation, is `invalid` even without a reference price; a set price that cannot be checked for lack of a reference price, side or readable liquidation price is `unresolved`
  - `formatRoePercent` rounds a RoE for display
  - `TP_SL_PRECISION_CONFIG` sets the decimals these calculations keep: per price band on a trigger price, and on a RoE or price-move percentage
  - Types `TpslCalculationParams` and `TpslValidationResult`
- Export `calculateAccountSummary` and `getCrossCollateral` to derive account ratio, account leverage and cross margin usage from `AccountState.crossMarginSummary`, with account leverage as cross notional over total account equity, isolated margin included, as Hyperliquid computes it ([#11343](https://github.com/MetaMask/core/pull/11343))
  - Types `PerpsAccountSummary`, `CalculateAccountSummaryParams` and `CrossMarginSummaryInput`

### Changed

- Bump `@metamask/abi-utils` from `^2.0.4` to `^3.0.0` ([#11356](https://github.com/MetaMask/core/pull/11356))

## [22.1.2]

### Changed

- Bump `uuid` from `^14.0.1` to `^14.0.2` ([#11305](https://github.com/MetaMask/core/pull/11305))

### Fixed

- Hyperliquid account balance aggregation now uses decimal-safe arithmetic and emits canonical six-decimal USDC balances, preventing equivalent unified-account balances from differing by one atomic unit ([#11253](https://github.com/MetaMask/core/pull/11253))
- Include `number_orders_canceled` in batch `OrderCancelTransaction` events, counting successful cancellations and reporting zero for empty or failed batches. ([#11276](https://github.com/MetaMask/core/pull/11276))

## [22.1.1]

### Changed

- Bump `uuid` from `^14.0.0` to `^14.0.1` ([#11179](https://github.com/MetaMask/core/pull/11179))

### Fixed

- Prevent HyperLiquid `userFills` from going silent after a WebSocket reconnect when an in-flight subscribe races with `restoreSubscriptions` (same pending + generation pattern TWAP already uses) ([#11160](https://github.com/MetaMask/core/pull/11160))
  - Without this, live fills can keep attaching to a dead pre-reconnect listener (MetaMask/metamask-extension#47287).

## [22.1.0]

### Added

- Add `getAccountSupport` to the controller, messenger, and optional provider contract. Hyperliquid detects native multi-signature accounts, caches successful checks per account/network session, and blocks exchange mutations for unsupported accounts. Transient detection failures remain retryable, authoritative exchange rejections correct cached support, and actions reject stale account, network, or provider contexts before signing. ([#10693](https://github.com/MetaMask/core/pull/10693))
- Map `onlyIsolated` and `marginMode` from Terminal v4 global snapshot markets into the `MarketInfo` that `getMarkets()` returns, so a client reading only the snapshot can withhold Cross margin on isolated-only markets ([#11030](https://github.com/MetaMask/core/pull/11030))
  - Snapshots without these fields, or with `null` values, still validate. An unrecognized `marginMode` rejects the snapshot, so snapshot-backed reads fall back to the provider.
- Add optional `AccountState.crossMarginSummary` (`accountValue`, `maintenanceMargin`, `marginUsed`, `notional`) and the `CrossMarginSummary` type, so clients can show account ratio, maintenance margin, account leverage and cross margin usage for Hyperliquid and Lighter ([#11148](https://github.com/MetaMask/core/pull/11148))
  - Hyperliquid fills it from `crossMarginSummary` and `crossMaintenanceMarginUsed`, summed across HIP-3 DEXs. A malformed value fails the read.
  - Lighter fills it from `getAccountState` (not the `user_stats` stream) using the account's cross positions; account value is the total balance less isolated positions' unrealized PnL. It is omitted when the account response has no positions list or market margin metadata (including a market's maintenance fraction) cannot be read; `throwOnUnavailable` callers get an error instead.
- Add `GetAccountStateParams.throwOnUnavailable`: when `true`, a failed Lighter account read throws `ACCOUNT_STATE_FAILED` (with the original error as `cause`) instead of returning zero balances ([#11148](https://github.com/MetaMask/core/pull/11148))
  - Callers that omit it see no change. A wallet without a Lighter account still reads as empty.

### Changed

- Bump `@metamask/subscription-controller` from `^15.1.0` to `^15.1.2` ([#11120](https://github.com/MetaMask/core/pull/11120), [#11203](https://github.com/MetaMask/core/pull/11203))
- Bump `@metamask/transaction-controller` from `^72.3.0` to `^73.0.0` ([#11203](https://github.com/MetaMask/core/pull/11203))
- Bump `@metamask/utils` from `^12.0.0` to `^12.0.1` ([#11107](https://github.com/MetaMask/core/pull/11107))
- `HyperLiquidProvider.placeOrder` no longer resubmits an opening order 1.5% larger when Hyperliquid rejects it for the minimum order value; it returns a failed result with `errorCode: 'ORDER_SIZE_MIN'` instead ([#11122](https://github.com/MetaMask/core/pull/11122))
  - The client should re-quote and ask the user to confirm a new size. No order larger than the one the user approved is submitted.
  - Reduce-only and strategy (TWAP, scale, chase) orders are unchanged: they are submitted once and keep Hyperliquid's error message.
- Bump `uuid` from `^11.1.1` to `^14.0.0` ([#10941](https://github.com/MetaMask/core/pull/10941))

### Fixed

- `FeatureFlagConfigurationService` reports each invalid HIP-3 allowlist or blocklist pattern once per service lifetime, keyed by field name and pattern, instead of on every remote feature flag state change ([#11190](https://github.com/MetaMask/core/pull/11190))
  - Invalid patterns are still dropped and the current configuration is retained.
- Lighter `Position.returnOnEquity` is now a fraction (`-0.107` for -10.7%), the same unit as Hyperliquid positions, instead of a percent, so clients that multiply it by 100 no longer show Lighter position PnL % 100x too large ([#11080](https://github.com/MetaMask/core/pull/11080))
  - Lighter `AccountState.returnOnEquity` is unchanged: it stays a percent, like Hyperliquid's.

## [22.0.0]

### Added

- Accept an optional `environmentType` string on `TrackingData`, `TPSLTrackingData`, and `WithdrawParams`. ([#10899](https://github.com/MetaMask/core/pull/10899))
  - Trade, close, cancel, order, flip, and TP/SL events that already copy attribution include `environment_type` when the field is set.
  - An order edit includes only `environment_type` from `newOrder.trackingData`.
  - The withdrawal `executed` and `failed` events emitted by `withdraw()` include `environment_type` the same way. Withdrawal events from `updateWithdrawalStatus` and `completeWithdrawalFromHistory` do not.
  - The key is omitted when `environmentType` is absent.
- Add support for Node.js 26 ([#10981](https://github.com/MetaMask/core/pull/10981))
- Add the `@metamask/perps-controller/providers/lighter` export and optional `LighterCredentials.loadProvider`, so a web client whose bundler cannot load the controller's own Lighter import (such as Next.js) passes `loadProvider: () => import('@metamask/perps-controller/providers/lighter')` and bundles Lighter itself ([#10996](https://github.com/MetaMask/core/pull/10996))
  - Without `loadProvider` the controller keeps its bundler-ignored import, so clients that do not pass it, such as the extension, still bundle no Lighter code.

### Changed

- `switchProvider('lighter')` returns why the Lighter provider failed to load instead of only `Provider lighter not available`, and points to `providerCredentials.lighter.loadProvider` when the client passed none ([#10996](https://github.com/MetaMask/core/pull/10996))

### Fixed

- **BREAKING:** Set `USDC_ARBITRUM_TESTNET_ADDRESS` and `HYPERLIQUID_ASSET_CONFIGS.usdc.testnet` to USDC2 (`0x1baAbB04529D43a73232B713C0FE471f7c7334d5`), the token the Arbitrum Sepolia bridge credits, so testnet deposit and withdrawal routes name the token that is deposited and paid out ([#10991](https://github.com/MetaMask/core/pull/10991))
  - The exported literal type of `USDC_ARBITRUM_TESTNET_ADDRESS` changes to the USDC2 address. Code typed against `typeof USDC_ARBITRUM_TESTNET_ADDRESS` with the previous value no longer compiles.
  - On testnet, `withdraw` rejects the previous asset ID (`0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d`). Read `HYPERLIQUID_ASSET_CONFIGS.usdc.testnet` or `getWithdrawalRoutes()` instead of hardcoding it, and update test fixtures that pin the previous asset ID.
- On a testnet session, `depositWithConfirmation` now prepares an Arbitrum Sepolia transfer to the Hyperliquid testnet bridge instead of an Arbitrum One transfer to the mainnet bridge; `DepositService.prepareTransaction` takes deposit routes for the provider's own network instead of forcing mainnet ([#10991](https://github.com/MetaMask/core/pull/10991))
- The `Perp Position Close Transaction` summary event that `closePositions` emits now includes `order_type: 'market'`, so close-all events no longer report an unset order type ([#11027](https://github.com/MetaMask/core/pull/11027))
- Treat a Lighter provider module that cannot be fetched (`Failed to fetch dynamically imported module` and its Firefox and Safari equivalents) or resolved (`ERR_MODULE_NOT_FOUND`) like `MODULE_NOT_FOUND`: debug-logged instead of reported through `logger.error`. Other Lighter load failures are still reported through `logger.error`. ([#10996](https://github.com/MetaMask/core/pull/10996))

## [21.0.0]

### Added

- Add optional `change5m`, `changePercent5m`, `change1h`, and `changePercent1h` on `PerpsMarketData`, mapped from the v4 Terminal global snapshot. A null wire pair is `--` and `--%`, which means that window is unavailable. Disk hydration replaces a stored rolling change with those same placeholders, as it already does for the 24h change. ([#10855](https://github.com/MetaMask/core/pull/10855))
- Add the optional route-aware `PerpsPlatformDependencies.rewards.getPerpsTradingFeeGrant(scope)` integration and exported `PerpsTradingFeeGrant` type for independent, expiring fee candidates. Candidates carry `providerId` and `isTestnet`; Core accepts only an exact match for the routed resolver scope. The corresponding Mobile integration supplies Hyperliquid mainnet candidates, while Core remains provider-agnostic for future routes such as Lighter. ([#10664](https://github.com/MetaMask/core/pull/10664))
- Add optional `FeeCalculationResult.feeSource`, reporting the winning source (`default`, `rewards`, `grant`, or `subscription`) from the same operation that repriced a fee preview. It is absent when no resolution applies or the placement carries no MetaMask builder fee; submission resolves again against its actual provider route. ([#10664](https://github.com/MetaMask/core/pull/10664))

### Changed

- **BREAKING:** `TerminalMarketService.fetchGlobalSnapshot` requires Terminal global snapshot schema version 4 and rejects schema version 3 ([#10855](https://github.com/MetaMask/core/pull/10855))
  - Point `terminalApi.globalSnapshotUrl` at `GET /v4/perpetuals` before upgrading. A v3 URL fails validation on every request and falls back to the provider path.
- **BREAKING:** `PerpsGlobalSnapshotResult.marketInfos` is required ([#10855](https://github.com/MetaMask/core/pull/10855))
  - `fetchGlobalSnapshot` must return `marketInfos` with `markets`, in the same order. `getMarkets` reads that trading-rule list from the snapshot.
- Ignore unknown fields on the Terminal global snapshot envelope and on each market instead of rejecting the snapshot ([#10855](https://github.com/MetaMask/core/pull/10855))
- When `terminalApi.globalSnapshotUrl` is set, `getMarkets` builds its list from the same global snapshot fetch and cache as `getMarketDataWithPrices` and does not call `GET /v1/perpetuals`. `useTerminalApi` does not gate that list. A rejected or unavailable snapshot falls back to the provider. Without a snapshot URL, `getMarkets` still uses the legacy Terminal `/v1` path ([#10855](https://github.com/MetaMask/core/pull/10855))
  - Snapshot list rows omit `marginMode`, `onlyIsolated`, and `isDelisted`, and set `marginTableId` to `0`. The v4 market payload has no margin table.
  - `skipFilters: true` uses provider discovery to include markets on DEXes outside the snapshot's configured set.
- **BREAKING:** Add `'grant'` to `PerpsFeeSource`; exhaustive consumers must handle the new winner. Keep `getPerpsDiscountForAccount` as `Promise<number | null>` for VIP/season and retrieve grants independently through optional `getPerpsTradingFeeGrant`. ([#10664](https://github.com/MetaMask/core/pull/10664))
  - Clients that expose grants return the requested `providerId` and `isTestnet` with an absolute `feeBips` and Unix-millisecond `expiresAt`. Core retrieves both rewards candidates concurrently, validates fee, expiry, and exact route scope after they settle, selects the lowest valid fee after venue quantization, and does not cache grants.
- Restrict grant retrieval to explicitly scoped previews and submissions. Calls without provider scope retain VIP/season, subscription, and default resolution without invoking the optional grant dependency; scoped calls are provider-agnostic and reject mismatched candidates. ([#10664](https://github.com/MetaMask/core/pull/10664))
- Bump `@metamask/base-controller` from `^10.0.0` to `^10.1.0` ([#10864](https://github.com/MetaMask/core/pull/10864))
- Bump `@metamask/subscription-controller` from `^14.0.0` to `^14.0.1` ([#10896](https://github.com/MetaMask/core/pull/10896))

### Fixed

- Resolve submission fees only after acquiring the serialized provider fee context, preventing a grant from expiring while its order waits behind another submission and then being applied stale. ([#10664](https://github.com/MetaMask/core/pull/10664))
- Route `flipPosition` through `position.providerId` so the fee grant and the flip `placeOrder` use the same venue. Aggregated providers otherwise resolve the grant for the position's venue and submit the order to the default provider.

## [20.1.0]

### Added

- Add `PERPS_EVENT_VALUE.SECTION_NAME.EXPLORE` (`explore`) and `RECENTLY_ADDED` (`recently_added`) so home impressions for the Explore table and the Recently added rail use controller constants ([#10824](https://github.com/MetaMask/core/pull/10824))
- Add `PERPS_ERROR_CODES.PRICE_MOVED` and optional `errorCode` and `errorDetails` on `OrderResult`, so a failed placement can be localized without parsing `OrderResult.error` ([#10385](https://github.com/MetaMask/core/pull/10385))
  - Export `isPerpsErrorCode`, `PriceMovedErrorDetails`, and `PerpsErrorDetails`. `PriceMovedErrorDetails` carries unformatted `priceDeltaBps`, `maxSlippageBps`, `expectedPrice`, and `currentPrice`
  - `createErrorResult` copies `errorCode` and `errorDetails` when the failure is a structured controller error. HyperLiquid mapped rejections, including an immediate-match rejection (`IOC_CANCEL`) and `EXCHANGE_ACCOUNT_NOT_FOUND`, now set `errorCode`; `OrderResult.error` stays the same message
  - A USD-derived order whose price moved past `maxSlippageBps` (or the default market slippage) reports `PRICE_MOVED`. The message still starts with `Price moved too much:`; the expected and current prices in it use HyperLiquid price formatting
- Add `PERPS_EVENT_PROPERTY.PRICE_DELTA_BPS` (`price_delta_bps`) and export `PerpsMaxSlippageSource`. Trade and close analytics now include `failure_reason` from `errorCode` when one is present, `price_delta_bps` for a `PRICE_MOVED` rejection, and `max_slippage_pct`, `max_slippage_source`, and `estimated_slippage_pct` from the caller's tracking data. Raw `error_message` is still sent. Failed close events also include `close_type`, derived from the requested size, including when the provider throws. That property previously appeared only on executed closes ([#10385](https://github.com/MetaMask/core/pull/10385))

### Changed

- Bump `reselect` from `^5.1.1` to `^5.3.0` ([#10532](https://github.com/MetaMask/core/pull/10532))
- Bump `@metamask/abi-utils` from `^2.0.3` to `^2.0.4` ([#10715](https://github.com/MetaMask/core/pull/10715))
- Perps error logs include bounded `feature`, `operation`, `action`, and `component` tags for connection, order, position, deposit, and withdrawal failures, while retaining diagnostic values in the log context ([#10681](https://github.com/MetaMask/core/pull/10681))
- Trade traces pass an explicit `ok` or `error` status to `PerpsTracer.endTrace`, the place-order payment-token attribute is named `pay_token_symbol` so Sentry does not scrub its value, and Lighter trading failures are forwarded to Sentry with their original provider message and bounded operation/action tags ([#10685](https://github.com/MetaMask/core/pull/10685))

### Fixed

- Log deposit transaction failures that reject after confirmation, for both deposit-only and deposit-and-order, with `financial_operations` / `financial_deposit` tags, and leave user cancellation unlogged ([#10681](https://github.com/MetaMask/core/pull/10681))
- Log flip results that resolve `success: false` with `position_management` / `flip_position` tags, and leave `KEYRING_LOCKED` and `EXCHANGE_ACCOUNT_NOT_FOUND` unlogged ([#10681](https://github.com/MetaMask/core/pull/10681))
- Add optional `OrderParams.deferProviderErrorReport`. A flip sets it so HyperLiquid and Lighter do not log `place_order` for that failure, and `flipPosition` logs it once as `position_management` / `flip_position`. Delegated close failures likewise log once as `position_management` / `close_position`. Expected signer, account, session, and selected local-validation outcomes stay unlogged ([#10681](https://github.com/MetaMask/core/pull/10681))
- Skip the calculation-time price guard for exact-size HyperLiquid orders, including a full close that submits the live position size. Those orders are no longer rejected locally when `priceAtCalculation` is stale; the venue's slippage-capped limit still applies. The guard still runs for USD-derived sizing ([#10385](https://github.com/MetaMask/core/pull/10385))

## [20.0.0]

### Added

- Add `reconcileChaseOrderCancellation` to the controller, messenger and optional provider contract. Lighter reconciles an already attempted cancellation under its exact original owner, handle, child and transaction identity with local settlement writes but no new financial dispatch, even if acknowledgement becomes failure while the child remains open. Missing, malformed or stale original ownership rejects; unknown outcomes remain unresolved. Aggregated mode routes only the explicit provider and unsupported providers never fall back to ordinary cancellation. ([#10638](https://github.com/MetaMask/core/pull/10638))
- Export `LIGHTER_SCALE_SETTLEMENT_WINDOW_MS`, `LIGHTER_SCALE_SETTLEMENT_POLL_MS`, `LIGHTER_CHASE_CANCEL_SETTLEMENT_WINDOW_MS` and `LIGHTER_CHASE_CANCEL_SETTLEMENT_POLL_MS` through the `constants` and `constants/lighterConfig` package entrypoints for shared settlement policy. ([#10638](https://github.com/MetaMask/core/pull/10638))
- Support explicit independent Lighter partial TP/SL pairs, including captured full-position siblings, through cancellation-first durable per-leg dispatch. Expose supported pair linkages and role-bound protection receipts without changing native OCO defaults. ([#10638](https://github.com/MetaMask/core/pull/10638))
- Support explicit Lighter `marginMode` selections with required leverage, authoritative position/order locks and exact mode transaction execution before dependent exposure. Ready active perpetual capabilities report both native modes. ([#10638](https://github.com/MetaMask/core/pull/10638))
- Add `getChaseOrderOwnership({handle, providerId, owner?})` to the controller, messenger and optional provider contract. Lighter returns validated durable local history for every exact child under its original wallet/network/account/key owner, including superseded and unresolved attempts, without signing, transport, automatic continuation or durable writes. Missing handles and owner mismatches return unavailable; corrupt storage rejects. Aggregated mode routes one explicit provider; providers without durable history return unsupported. Existing Chase and disabled TWAP behavior remain unchanged. ([#10638](https://github.com/MetaMask/core/pull/10638))
- Add the default-off testnet-only `chaseTestnetProbe` constructor option to `LighterProvider` for bounded, durable native Chase cancel/replace. Production strategy capabilities remain unavailable. ([#10638](https://github.com/MetaMask/core/pull/10638))
- Implement Lighter `getChaseOrders`, `suspendChaseOrders` and `cancelOrder` with `orderType: 'chase'`. Unbound or recordless absent accounts return empty management state; absent venue discovery retains remembered wallet/network cleanup obligations without signing authority. Confirmed cancel-on-stop reports `canceled`; native records retain the first `stopReason` and uncertain cleanup remains `termination_pending`. ([#10638](https://github.com/MetaMask/core/pull/10638))
- Expose `LIGHTER_MAX_CLIENT_ORDER_INDEX`, `LIGHTER_NATIVE_PROBE_MAX_NOTIONAL` and `LIGHTER_CHASE_*` bounds/defaults through `constants/lighterConfig` for shared native identity and Chase policy validation. ([#10638](https://github.com/MetaMask/core/pull/10638))
- Expose `utils/lighterChase.readLighterChaseQuote`, `reconcileLighterChaseChild` and `identifyLighterChaseChild` for native quotes, exact fill accounting and immutable child validation. ([#10638](https://github.com/MetaMask/core/pull/10638))
- Reconcile failed or expired never-landed Chase transactions without releasing uncertain ownership. Keep accepted orders active through indexer lag, use absolute duration deadlines, and interrupt replacements synchronously when cancellation is requested. Retain TWAP exclusion when expired-placement order evidence is incomplete. Fence starts waiting on preparation, signer readiness or the account mutex when suspension occurs; preserve duration cleanup after a wrong-symbol cancellation. Report confirmed explicit cleanup independently of an earlier failed stop cause, and keep basis-point conversion independent of policy limits. ([#10638](https://github.com/MetaMask/core/pull/10638))
- Support native Lighter same-order price and size edits for verified unfilled ordinary perpetual limits. Add `OrderResult.orderEdit` and `OrderEditObservation` for durable pending, settled, failed and terminal outcomes; acceptance alone is pending. Export the seven-argument `LighterSignModifyOrderWireParams` bridge contract. Trigger, strategy and protection children remain unsupported. ([#10638](https://github.com/MetaMask/core/pull/10638))
- Preserve attached exact-failure settlement across review and nonce-ledger retries. Explicit attached review can settle fresh complete exact-leg acceptance into an acknowledgeable recovered outcome when the transaction hash is absent and its nonce advanced; saved IDs alone remain insufficient. Bound history by preparation time and page/row budgets, reporting optional `AttachedOrderGroup.historyStatus` for incomplete reviews. ([#10638](https://github.com/MetaMask/core/pull/10638))
- Expose `OrderResult.attachedOrderGroup`, `AttachedOrderGroup`, `ReadyPerpsOrderCapabilities.attachedTpsl`, optional provider `getAttachedOrderGroups`/`reviewAttachedOrderGroups`, and controller messenger actions `PerpsControllerGetAttachedOrderGroupsAction`/`PerpsControllerReviewAttachedOrderGroupsAction`. The group submission union includes `completed` for exactly correlated terminal legs. ([#10638](https://github.com/MetaMask/core/pull/10638))
- Export `LIGHTER_MAX_WIRE_PRICE`, `LIGHTER_GROUPING_ONE_TRIGGERS_THE_OTHER` and `LIGHTER_GROUPING_ONE_TRIGGERS_OCO` through `constants` and `constants/lighterConfig`. The public `utils/lighterAttachedOrders` subpath exposes `LighterAttachedGroup`, `parseLighterAttachedGroups`, `correlateLighterAttachedOrders`, `toAttachedOrderGroup`, `LIGHTER_ATTACHED_MAX_GROUPS` and `LIGHTER_ATTACHED_HANDLE_PREFIX`. ([#10638](https://github.com/MetaMask/core/pull/10638))
- Add optional `OrderParams.expectedScaleLadder` and exported `ExpectedScaleLadder` to bind Lighter Scale placement to approved prices, quantities, totals, minimums and size precision. Refuse stale or malformed constraints with `ORDER_SCALE_PREVIEW_STALE` before writes. Snapshot caller intent before readiness and fee waits, and recheck the complete normalized ladder and venue precision/minimums before signing and final dispatch, preserving accepted child receipts when later metadata changes. Omission preserves unbound placement-time normalization; other providers refuse the constraint. ([#10638](https://github.com/MetaMask/core/pull/10638))
- Add optional `GetScalePriceLadderParams.sizing` for exact base size or bounded quote budget and optional skew. Lighter returns venue-valid `PerpsScalePriceLadder.sizingPreview` quantities, totals and maker minimums without account or signer setup; unsupported providers leave the preview absent. ([#10638](https://github.com/MetaMask/core/pull/10638))
- Add durable Lighter Scale ladders with exact-grid preview, aggregate exposure checks, uncertain-child retention and exact group cancellation. ([#10638](https://github.com/MetaMask/core/pull/10638))
- Add optional `getScaleOrderGroups` and `reviewScaleOrderGroups` provider methods and controller actions, with the exported `ScaleOrderGroup` inventory type. ([#10638](https://github.com/MetaMask/core/pull/10638))
- Attribute real Lighter Scale order rows through `strategyGroupId`; keep rows that contradict durably rejected children unattributed and retain ordinary order reads when optional attribution is unavailable. ([#10638](https://github.com/MetaMask/core/pull/10638))
- Reconcile Scale dispatch proof across review, expiry and nonce recovery, and poll bounded venue visibility after placement and cancellation. ([#10638](https://github.com/MetaMask/core/pull/10638))
- Support ordinary Lighter post-only limit placement with native TIF 2, fresh crossing checks and durable dispatch recovery; TWAP and production Chase capabilities remain unavailable. ([#10638](https://github.com/MetaMask/core/pull/10638))
- Add the default-off `nativeTwapTestnetProbe` constructor option for bounded Lighter native TWAP validation with durable account/network/slot ownership. Unresolved TWAP and Chase probes exclude further probe placement on the same account. ([#10638](https://github.com/MetaMask/core/pull/10638))
- Add provider-only `getNativeTwapObservations()` for exact parent/client-ID reads and complete child-trade reconciliation. Cancellation acknowledgment retains ownership pending independently verified terminal mapping. ([#10638](https://github.com/MetaMask/core/pull/10638))
- Expose `utils/lighterTwapReconciliation.reconcileLighterTwapObservation` and `identifyLighterTwapParent` for exact native reconciliation and immutable cancellation ownership. Exact cancellation remains available when mutable fill history is unavailable. ([#10638](https://github.com/MetaMask/core/pull/10638))
- Release provably unsent native probe transactions and expired, never-landed TWAP transactions while retaining attempted and uncertain cleanup obligations. Validate optional native trade string IDs against numeric counterparts. ([#10638](https://github.com/MetaMask/core/pull/10638))
- Add `utils/lighterTwap.prepareLighterTwapOrder` for exact native TWAP wire preparation only. Keep Lighter TWAP unavailable pending authoritative parent-fill and terminal-cancellation semantics. Reject unsupported management reads and TWAP cancellation before signer setup rather than reporting an empty inventory or treating generic cancel acknowledgment as schedule termination. ([#10638](https://github.com/MetaMask/core/pull/10638))
- Support fixed partial Lighter position protection with single triggers or equal-quantity OCO pairs, exact downward quantity normalization and cancellation-first replacement. Expose optional `positionTpsl.defaultCoverage`, `positionTpsl.partialCoverage` and `PerpsPendingManualRecovery.partialIntent`. Lighter reports snapshot defaults, equal-quantity OCO and explicit current-position recovery; `HYPERLIQUID_ORDER_CAPABILITIES` reports dynamic defaults, independent partial pairs and provider-default recovery. Release proven-unsent partial attempts without removing prior protection or unresolved dispatched obligations. ([#10638](https://github.com/MetaMask/core/pull/10638))
- Expose `LIGHTER_RECOVERY_ACCOUNT_INDEX_LIMIT` through `constants` and `constants/lighterConfig` to bound the durable wallet/network recovery account index. Record verified account identity before venue mutation so pending dispatches remain discoverable after account absence. ([#10638](https://github.com/MetaMask/core/pull/10638))
- Add native Lighter parent orders with attached TP/SL through OTO and OTOCO groups, durable parent/child identities, local `getAttachedOrderGroups`, explicit read-only `reviewAttachedOrderGroups`, and exact group cancellation. Preserve local groups for confirmed absent and known Premium accounts. Explicit partial child sizes and position linkage remain unsupported; activation, partial-fill coverage and automatic cancellation guarantees remain unverified. Persist exact terminal non-acceptance before nonce evidence retirement. Dispatched intent requires fresh absent transaction/order evidence after expiry, or exact transaction failure, before abandonment. Review traverses bounded history, batches reads per market, skips unchanged writes and reclaims only proven terminal groups. ([#10638](https://github.com/MetaMask/core/pull/10638))
- Add strict provider-scoped `reviewRecoveryVenue` and explicit `resolveRecoveryProtection` controller/provider capabilities, including opaque manual-obligation identities, original-slot reconciliation and durable source-to-successor protection settlement. Review uses matching registered read authority without registration or financial writes; unsupported providers report a distinct capability result. Manual and dispatch rows expose optional provider, wallet and network metadata; aggregate rows carry their owning provider. Ordinary protection changes refuse pending selected transfers across trading slots. Pending or unknown transaction statuses remain unresolved even when order books already match; executed (2), pending-final (3) with matching books, or definitive failure resolves them. ([#10638](https://github.com/MetaMask/core/pull/10638))
- Add optional `reconcileRecoveredDispatches` provider capability and controller action for explicit non-financial venue checks with local persistence. Lighter checks owner-null dispatches across trading slots without signing, retrying or acknowledging outcomes; unsupported providers return their local listing. Reject account, network or provider changes while readiness, reconciliation or fallback listing completes; propagate provider failures unchanged. ([#10638](https://github.com/MetaMask/core/pull/10638))
- Expose `utils/positionProtection.assertExpectedPosition` and `utils/guardedHyperLiquidClient.createGuardedHyperLiquidClient` through the existing public wildcard exports for position snapshot validation and operation-local signed-dispatch guards ([#10638](https://github.com/MetaMask/core/pull/10638))
- Add optional `UpdatePositionTPSLParams.expectedPosition` signed-size and entry-price preconditions. Lighter and HyperLiquid reject stale or invalid protection preconditions with `TPSL_UPDATE_FAILED` before setup and recheck before writes ([#10638](https://github.com/MetaMask/core/pull/10638))
- Report `positionTpsl` precondition support, receipt identity guarantees and native TP/SL execution types in ready order capabilities ([#10638](https://github.com/MetaMask/core/pull/10638))
- Return exact `OrderResult.childOrderIds` receipts for settled Lighter full-position TP/SL updates and HyperLiquid updates with complete response- or signed-client-ID-correlated IDs. Removals return an empty receipt; IDs may already be terminal and do not imply resting protection. HyperLiquid position-protection client IDs reserve the subscription program layout; only the fee-reduction flag, not the marker alone, attributes a discount ([#10638](https://github.com/MetaMask/core/pull/10638))
- Support native Lighter standalone `stop_market`, `stop_limit`, `take_profit_market` and `take_profit_limit` placement and validation for active perpetual markets, preserving trigger levels, execution protection and reduce-only quantities. Report the supported types through `getOrderCapabilities` and expose the fixed venue grid as optional `MarketInfo.priceDecimals` ([#10638](https://github.com/MetaMask/core/pull/10638))
- Export `LIGHTER_ORDER_TYPE_STOP_LOSS_LIMIT` and `LIGHTER_ORDER_TYPE_TAKE_PROFIT_LIMIT` from both `constants` and `constants/lighterConfig` ([#10638](https://github.com/MetaMask/core/pull/10638))
- Export Lighter trading-slot bounds/count, registration visibility timeout/poll/attempt cap and fill replay capacity from both `constants` and `constants/lighterConfig`: `LIGHTER_MIN_TRADING_API_KEY_INDEX`, `LIGHTER_MAX_TRADING_API_KEY_INDEX`, `LIGHTER_TRADING_API_KEY_COUNT`, `LIGHTER_KEY_REGISTRATION_VISIBILITY_TIMEOUT_MS`, `LIGHTER_KEY_REGISTRATION_VISIBILITY_POLL_MS`, `LIGHTER_KEY_REGISTRATION_VISIBILITY_MAX_ATTEMPTS`, and `LIGHTER_FILL_REPLAY_LIMIT` ([#10618](https://github.com/MetaMask/core/pull/10618))
- Add optional `supportedTriggerOrderTypes` to ready order capabilities and the public `HYPERLIQUID_ORDER_CAPABILITIES` constant. Hyperliquid reports its implemented standalone stop/take-profit placements; missing declarations mean unsupported, independently of strategy and attached TP/SL support ([#10638](https://github.com/MetaMask/core/pull/10638))
- Add optional `LighterSignerBridge.getRecoverableKeyIndices` and `getStoredKeyIndices` discovery, and an optional `walletAddress` binding on client creation and discovery. Hosts can restore wallet-derived trading keys; Core verifies registered public keys before reuse and skips unrelated candidate ledgers without changing them ([#10618](https://github.com/MetaMask/core/pull/10618))
- Add optional `onError` callbacks and delivery provider identifiers to order and fill subscriptions, including empty aggregated updates, so clients can identify the provider delivering an update. Lighter currently reports detectable subscription setup failures; other providers may not invoke `onError` ([#10618](https://github.com/MetaMask/core/pull/10618))
- Add optional `PerpsAccountSigner.getChainId`. When set, HyperLiquid user-signed actions (builder fee approval, withdrawals, transfers) are signed for the chain it returns instead of chain 1, so a wallet that only signs for its connected chain does not switch chains ([#10643](https://github.com/MetaMask/core/pull/10643))
- Add optional `feeSource` to `FeeCalculationResult`, reporting which fee source (`default`, `rewards` or `subscription`) won the fee resolution the quoted MetaMask fee was priced from, so clients can attribute the discount shown in a fee preview without re-deriving it from the rates ([#10650](https://github.com/MetaMask/core/pull/10650))
  - Absent when the quote was not re-priced from a fee resolution, for example a placement that carries no MetaMask builder fee
  - `rewards` can carry a 0% discount, so check `metamaskFeeRate` before presenting it as a reduction
- Add optional `metamaskFeeDiscountBips` and `undiscountedMetamaskFeeRate` to `FeeCalculationResult`, so clients can show the original MetaMask fee next to the discounted one without the default builder fee constant ([#10683](https://github.com/MetaMask/core/pull/10683))
  - `metamaskFeeDiscountBips` is the discount the winning fee source applied, in basis points off the default builder fee; `undiscountedMetamaskFeeRate` is the MetaMask fee rate before it
  - `metamaskFeeDiscountBips` is `0` when no reduction applied: when `default` won, or when `rewards` won with a 0% discount. A `feeSource` other than `default` does not imply a discount
  - `metamaskFeeRate` is already discounted; do not apply `metamaskFeeDiscountBips` to it again
  - Absent whenever `feeSource` is absent, for example a placement that carries no MetaMask builder fee

### Changed

- **BREAKING:** Lighter `placeOrder` and `validateOrder` now accept supported native attached TP/SL instead of refusing all attachments; omitted `tpslLinkage` defaults to `order`. Mobile and Extension must gate forwarding on `attachedTpsl` and their rollout policy. Native lifecycle verification remains pending; client adoption is not included. ([#10638](https://github.com/MetaMask/core/pull/10638))
- **BREAKING:** Grouped Lighter signer calls require grouping/count `1/2` or `2/2` with two orders, or `3/3` with three orders. Update `LighterSignCreateGroupedOrdersWireParams` and `LighterWasmCall<'_signCreateGroupedOrders'>` callers to these tuple unions; each order retains its ten-field wire tuple. ([#10638](https://github.com/MetaMask/core/pull/10638))
- **BREAKING:** Add `canceled` to `ScaleOrderChild.state` for accepted children canceled after placement. Consumers exhaustively matching this union must handle the new state. Scale receipts distinguish submitted, accepted and known filled exposure. ([#10638](https://github.com/MetaMask/core/pull/10638))
- **BREAKING:** Add `order_market_unsupported` to `DirectProviderOrderCapabilitiesUnavailableReason` and `OrderCapabilitiesUnavailableReason` for known markets that are inactive or not perpetual and cannot accept native triggers. Consumers exhaustively matching these unions must include the new reason; Scale price-ladder reasons are unchanged ([#10638](https://github.com/MetaMask/core/pull/10638))
- **BREAKING:** Refuse stray `triggerPrice` on Lighter basic market and limit orders with `ORDER_TRIGGER_PRICE_NOT_SUPPORTED` rather than silently ignoring it. Omit the field or select an explicit trigger order type ([#10638](https://github.com/MetaMask/core/pull/10638))
- **BREAKING:** Lighter position TP/SL replacement and removal preserve independent partial triggers and trigger limits. Legacy unrecorded trigger-market orders count as protection only on the closing side with exactly the in-lock position quantity and a known restorable time-in-force. Cancel independent orders and pre-upgrade protection whose quantity no longer matches explicitly ([#10638](https://github.com/MetaMask/core/pull/10638))
- **BREAKING:** `OrderFill.pnl` is optional when the venue omits realized PnL. Consumers must preserve missing amounts as unknown when aggregating or displaying fills; only a reported `'0'` is zero ([#10605](https://github.com/MetaMask/core/pull/10605))
- Treat `lighterAuthConfig.apiKeyIndex` as a preferred slot when key discovery is available; `getRecoverableKeyIndices` takes precedence over `getStoredKeyIndices` ([#10618](https://github.com/MetaMask/core/pull/10618))
- List local recovery obligations across all trading slots with optional `PerpsRecoveredDispatch.apiKeyIndex` and opaque wallet/network/account/slot-bound IDs. Raw pending dispatches have `acknowledgeable:false`; only resolved stored outcomes can be acknowledged, and legacy IDs must be unique across the account ([#10618](https://github.com/MetaMask/core/pull/10618))
- Wait for in-flight key selection in recovery readers and retain unfinished TP/SL journals after failed signer initialization ([#10618](https://github.com/MetaMask/core/pull/10618))
- `HyperLiquidProvider.getExchangeClient` initializes the provider's SDK clients before returning the exchange client, so it signs L1 actions with the provider's agent ([#10643](https://github.com/MetaMask/core/pull/10643))

### Fixed

- Retain each Lighter Scale child cancellation identity and acknowledgement before transport completion so unresolved requests and provider restarts reconcile without signing or sending again. Permit explicit retry only after exact failure or expired, venue-confirmed never-landed evidence; legacy acknowledgement omissions remain uncertain. Reobserve exact active/history overlaps while preserving strict identity and cumulative-fill checks. ([#10638](https://github.com/MetaMask/core/pull/10638))
- Give Lighter Scale placement a dedicated ten-second visibility window and share one ten-second deadline across a group's exact child cancellations. ([#10638](https://github.com/MetaMask/core/pull/10638))
- Wait for exact Lighter Chase cancellation settlement and reconcile retained attempts without signing or sending again, preserving session authority and cumulative fill evidence. Save transport acceptance and exact nonfailed transaction observations under their original owner before nonce retirement, including across session changes. Keep accepted placement and cancellation journals readable when completion reads, parsing or matching fail. Keep conflicting and legacy unknown evidence unresolved; expiry release also requires explicit unacknowledged evidence, a fresh unconsumed slot nonce and exact owned order evidence. ([#10638](https://github.com/MetaMask/core/pull/10638))
- Recognize and cancel exact Lighter Chase children when the venue order nonce differs from the signed transaction nonce, preserving transaction and order ownership checks. ([#10638](https://github.com/MetaMask/core/pull/10638))
- Wait for bounded exact transaction and order settlement after an accepted Lighter native edit, without signing or sending the edit again. Preserve pending outcomes when visibility does not settle within the polling bound. ([#10638](https://github.com/MetaMask/core/pull/10638))
- Wait for bounded exact transaction execution reads before completing Lighter margin mode and collateral updates, without resubmitting pending transactions. ([#10638](https://github.com/MetaMask/core/pull/10638))
- Retire the exact HyperLiquid agent signature when a post-signing guard refuses dispatch, preserving the original wallet attribution, other pending requests and the guard error. ([#10638](https://github.com/MetaMask/core/pull/10638))
- Select and persist the bounded testnet Chase child's final book quote after preparation and nonce acquisition, retaining five-second quote freshness, original duration and dispatch safety checks. ([#10638](https://github.com/MetaMask/core/pull/10638))
- Reject Scale children above Lighter's native base-amount maximum before preview readiness or trading setup, and validate the same limit in durable records. Preserve valid larger aggregates split across bounded children. ([#10638](https://github.com/MetaMask/core/pull/10638))
- Resolve public perps constant and utility subpaths from source during monorepo checks without requiring built outputs; retain separate compiled consumer validation. ([#10638](https://github.com/MetaMask/core/pull/10638))
- Preserve exact replacement child receipts when reconciling committed protection successors; omit unavailable identities and reserve empty receipts for confirmed removal. ([#10638](https://github.com/MetaMask/core/pull/10638))
- Require fresh isolated-position identity and collateral bounds for Lighter margin adjustments, recheck before signing and dispatch, and report success only after exact transaction execution. Preserve unresolved collateral/mode transactions across expiry, nonce advance and restart until exact terminal proof; require exact micro-USDC amounts. ([#10638](https://github.com/MetaMask/core/pull/10638))
- Keep ordinary Lighter orders unattributed when a live row contradicts a durably rejected Scale child. ([#10638](https://github.com/MetaMask/core/pull/10638))
- Return `ORDER_SCALE_PREVIEW_STALE` as an unsuccessful order result for malformed Scale expectations passed directly to `TradingService`, before fee resolution or placement ([#10638](https://github.com/MetaMask/core/pull/10638))
- Preserve Lighter Chase cancellation capacity when venue account authority is absent. Persist repeated local stop intent without adding cancellation attempts, retain uncertain dispatched cleanup across restart, and allow exact cleanup after the original authority returns. ([#10638](https://github.com/MetaMask/core/pull/10638))
- Treat confirmed absent and known Premium Lighter accounts as local-only recovery inventories without acknowledgment. Verify account ownership and index before caching or recording recovery authority. Preserve durable obligations and refuse transport, storage, ownership or unverified account-type failures; Premium trading remains unsupported. ([#10638](https://github.com/MetaMask/core/pull/10638))
- Persist guarded Lighter protection removals as non-resumable before dispatch. Recovery reconciles attempted cancellations and preserves surviving orders for explicit review even when saving a later refusal fails; fully settled removals clear without an obsolete warning ([#10638](https://github.com/MetaMask/core/pull/10638))
- Recheck HyperLiquid position protection after SDK signing and correlate partial SDK acknowledgments by exact signed child IDs. Preserve uncertain outcomes and restore only exact pre-call reduce-only protection when replacement becomes stale after cancellation; report protection loss if restoration fails ([#10638](https://github.com/MetaMask/core/pull/10638))
- Release only proven-unsent Lighter TP/SL attempts, ownership and nonce reservations after final position rejection, allowing a refreshed update or close while retaining older uncertain attempts ([#10638](https://github.com/MetaMask/core/pull/10638))
- Refuse position-protection dispatch when the final Lighter account response is ambiguous, belongs to another account or has an invalid position sign, while preserving old protection and allowing a refreshed retry ([#10638](https://github.com/MetaMask/core/pull/10638))
- Keep newly created Lighter TP/SL ownership across resizing and restart. Bound history reads to one page, reclaim only proven terminal or expired IDs, and retain uncertain IDs when history is unavailable ([#10638](https://github.com/MetaMask/core/pull/10638))
- Keep Lighter TP/SL recovery obligations for venue-accepted submissions when a later lookup cannot find them, so recovery cannot discard live protection ([#10638](https://github.com/MetaMask/core/pull/10638))
- Allow removal of proven managed Lighter TP/SL IDs when the position disappears, becomes zero or falls below the size tick after preflight. Require an authoritative account/positions response, preserve unrecorded protection without valid live quantity and side, and retain replacement size/side guards ([#10638](https://github.com/MetaMask/core/pull/10638))
- Restore canceled HyperLiquid protection after definitive top-level exchange rejection, invalidate rejected agents, preserve venue error details and reconcile partial or lost restoration responses by signed child IDs. Triggered and unknown in-flight children retain their exact IDs and block duplicate restoration. Probe multisig eligibility at each signed protection dispatch without caching readiness ([#10638](https://github.com/MetaMask/core/pull/10638))
- Reconcile non-selected-slot Lighter protection journals using their original transaction identity without signing follow-up operations. Block new protection changes while attempts remain unsettled, preserve surviving orders for current-key review, and clear previous-slot warnings only after an explicit update settles their recorded orders and obligations ([#10618](https://github.com/MetaMask/core/pull/10618))
- Reject recovered-dispatch acknowledgment when the selected wallet, network, provider or provider lifetime changes during readiness or acknowledgment, including failed provider/network switch rollbacks and legacy recovery IDs. A stale-context rejection after provider success does not undo acknowledgment in the issuing account; callers must re-list outcomes before acting again ([#10618](https://github.com/MetaMask/core/pull/10618))
- Refuse stale signer readiness after a wallet switch or bridge reset while setup finishes, preserving unfinished TP/SL recovery visibility ([#10618](https://github.com/MetaMask/core/pull/10618))
- Fence Lighter financial writes across every local account key slot so migration cannot bypass a pending or quarantined dispatch. Reconcile exact transaction identities under an account-wide write mutex; discovery and key registration share this mutex but bypass other-slot financial obligations. Nonterminal or mismatched transactions stay unresolved and cannot be acknowledged ([#10618](https://github.com/MetaMask/core/pull/10618))
- Reuse matching Lighter trading keys before allocating a free slot, preserve occupied device keys and wait for new registration visibility. Persist pending registration identity across reconnects and provider restarts so an accepted but invisible key cannot allocate another slot. Remember exact execution observed during reconnect before later expired index absence can authorize another registration ([#10618](https://github.com/MetaMask/core/pull/10618))
- Deliver Lighter signer setup failures to the current wallet's subscribers. Replay confirmed empty orders and validated newest-first fill history to late subscribers in the same authenticated session; malformed order/trade containers, null order/trade rows and rejected order rows never authorize empty replay; omitted orders or trades containers leave the last snapshot unchanged; throwing error listeners cannot suppress sibling delivery or prevent setup retries ([#10618](https://github.com/MetaMask/core/pull/10618))
- Accept Lighter trades that omit position-sign flags and preserve omitted account PnL, including closing and flipping fill PnL, as unknown for Activity and late-subscriber replay. Retain side-only fill directions when lifecycle context is ambiguous ([#10605](https://github.com/MetaMask/core/pull/10605), [#10618](https://github.com/MetaMask/core/pull/10618))
- Detect a revoked or expired HyperLiquid agent that the venue answers with "Must deposit before performing actions" ([#10643](https://github.com/MetaMask/core/pull/10643))
  - The provider then checks `extraAgents` for the agent that signed the answered request. When it is missing or past its `validUntil`, the write fails with `KEYRING_LOCKED`, the agent is dropped and `onAgentRejected` is called. Requests signed by the main account, or by a wallet of an earlier network or session, are not checked
  - When the agent is still listed (an account with no funds), or the list cannot be read, the venue error is returned as before
- Sign a HyperLiquid L1 action the SDK queued before a network switch with the agent of the network it was queued on, not the new network's ([#10643](https://github.com/MetaMask/core/pull/10643))
- Attribute a HyperLiquid "User or API Wallet ... does not exist" rejection to the network of the request it answers, so an agent used on both networks is dropped, and `onAgentRejected` called, only for that network ([#10643](https://github.com/MetaMask/core/pull/10643))
- Stop asking again for a HyperLiquid builder fee approval the venue refused for a reason signing again cannot fix, such as "Builder has insufficient balance to be approved" ([#10643](https://github.com/MetaMask/core/pull/10643))
  - Until the provider disconnects, the approval is not requested again: orders are sent as after any failed approval, TP/SL updates fail with `TPSL_UPDATE_FAILED`, and `prepareTradingWallet` returns the venue error
- Stop reporting HyperLiquid WebSocket transport failures (a closed or terminated socket, request timeout or abort) during the unified-account setup as errors ([#10651](https://github.com/MetaMask/core/pull/10651))
  - After such a failure, provider entry waits one minute before running the setup again instead of retrying every time; `reconnect()` or `disconnect()` ends the wait, and trading and withdraw still run the setup
  - Venue rejections, signing failures and other setup errors are still reported
- Degrade without logging an error when the host does not provide an optional messenger action, whether it is unregistered or not delegated to `PerpsController` ([#10665](https://github.com/MetaMask/core/pull/10665))
  - `SubscriptionController:getBenefits` (fee waiver): an undelegated action now reads as no subscription source, as an unregistered one already did, instead of logging an error when no injected `subscription` source is wired
  - `NetworkController:getState` / `getNetworkClientById` (rewards discount): no discount instead of an error
  - `AuthenticationController:getBearerToken` (data-lake report): skipped instead of logged and retried; a report skipped for a missing account or token now also ends its trace
  - `AuthenticatedUserStorageService:getNotificationPreferences` / `putNotificationPreferences` (watchlist sync): the local watchlist is kept instead of logging an error and reverting the toggle. AUS stays the source of truth: with the read but not the write, a toggle is replaced by the next hydration from AUS queued after it, which every initialization runs (`init()`, including after `disconnect()`, `toggleTestnet()` and `switchProvider()`)
  - Only a missing handler for the exact action called counts. A delegated handler that fails is still reported, including when it fails on a missing handler for another action (such as AUS missing `AuthenticationController:getBearerToken`, or a `NetworkController` read missing the other one), and so is a failure of the injected `rewards` dependency. The exceptions are unchanged: when an injected `subscription` source is wired, a failing `SubscriptionController:getBenefits` handler still falls back to it, and so does a `registerAddress` handler that throws synchronously (an asynchronous `registerAddress` rejection skips registration)
  - The "Chain ID not found" error for the rewards discount now includes the `getNetworkClientById` failure that caused it
  - `RemoteFeatureFlagController:getState` in the constructor and `startEligibilityMonitoring`, `GeolocationController`, `KeyringController` and `TransactionController` are unchanged and still report errors
- Keep watchlist toggles made while an AuthenticatedUserStorageService hydration is queued or in flight, applying them on top of the remote watchlist instead of overwriting them with it ([#10665](https://github.com/MetaMask/core/pull/10665), [#10670](https://github.com/MetaMask/core/pull/10670))
  - A hydration started by a re-initialization (`init()` after `disconnect()`, `toggleTestnet()`, `switchProvider()`) now waits for earlier watchlist writes, so it no longer drops a star made just before it. Re-initialization no longer replaces the AUS queue, so a hydration read that never settles now also holds later watchlist writes
- Undo only the failed toggle when syncing a watchlist toggle to AuthenticatedUserStorageService fails, instead of restoring the watchlist from before that toggle, which also discarded hydrated markets and later toggles of other markets ([#10670](https://github.com/MetaMask/core/pull/10670))
  - An unstarred market goes back to its position
  - A toggle is not undone when a later toggle of the same market supersedes it; that toggle's own sync decides the market's state

## [19.0.0]

### Added

- Add `TWAP_SLICE`, `VAULT_CLOSE` and `SPOT_DUST_CONVERSION` to `DETAILED_ORDER_TYPES` for the HyperLiquid order types added in `@nktkas/hyperliquid` 0.33.3 ([#10591](https://github.com/MetaMask/core/pull/10591))
- Add `PerpsController.getMarginModeLock` (and the `PerpsController:getMarginModeLock` messenger action) plus the optional `PerpsProvider.getMarginModeLock`, reporting the margin mode an asset is locked to by an open position or resting order/TWAP so clients can keep their margin-mode picker in sync with what order placement will accept. HyperLiquid implements it; other providers report `not_implemented`. ([#10414](https://github.com/MetaMask/core/pull/10414))
- Implement `getMarginModeLock` for Lighter, reporting the mode an open position binds to its market. ([#10414](https://github.com/MetaMask/core/pull/10414))
- Add optional `supportedMarginModes` to ready order capabilities; HyperLiquid reports `['isolated', 'cross']` for main-DEX markets and `['isolated']` for HIP-3 or isolated-only assets, so clients stop inferring margin-mode support from the provider. ([#10414](https://github.com/MetaMask/core/pull/10414))
- Persist the Isolated/Cross margin-mode pick per market and network in `tradeConfigurations[network][symbol].marginMode`, so clients can restore it after the order form remounts and share it across Mobile and Extension ([#10464](https://github.com/MetaMask/core/pull/10464))
  - Add `getMarginMode(symbol)` and `saveMarginMode(symbol, marginMode)` methods, exposed as the `PerpsController:getMarginMode` and `PerpsController:saveMarginMode` messenger actions (`PerpsControllerGetMarginModeAction`, `PerpsControllerSaveMarginModeAction`). `saveMarginMode` ignores values other than `isolated` or `cross`.
  - Add the `selectMarginMode(state, symbol)` selector and an optional `marginMode` field on `TradeConfiguration`.
- Add optional `accountSigner` to `PerpsPlatformDependencies` so clients without a `KeyringController` can sign through their own wallet ([#10559](https://github.com/MetaMask/core/pull/10559))
  - Export the new `PerpsAccountSigner` and `PerpsTypedDataPayload` types
  - When set, HyperLiquid typed-data signing and Lighter `personal_sign` go through it and never call the `KeyringController:*` messenger actions; the signing address still comes from the messenger's selected account
  - `isReady()` returning `false` fails signing with the existing `KEYRING_LOCKED` error code
  - `requiresSignatureConfirmation()` defers HyperLiquid's optional init-time signing prompts like a hardware keyring does; when omitted, the selected account's keyring type decides
- Add HyperLiquid agent signing so orders, cancels and other L1 actions are signed by a host-owned agent key instead of prompting the main wallet ([#10559](https://github.com/MetaMask/core/pull/10559))
  - Add optional `providerCredentials.hyperliquid.getAgentSigner(account)`, which resolves the approved agent (new exported `PerpsAgentSigner` and `PerpsAgentAccount` types) when an L1 action is signed for that main account and network, including the unified-account migration the provider may sign while connecting
  - An agent `getAgentSigner` returns is kept for the provider's lifetime or until `setAgentSigner`/`clearAgentSigners`; `null` and failures are asked again at the next L1 action
  - An agent whose signing throws fails that action with `KEYRING_LOCKED` and stays in use, so a host calls `clearAgentSigners` when its agent key locks
  - Add `PerpsController:setAgentSigner(account, agentSigner)` (`PerpsControllerSetAgentSignerAction`) to bind an agent to an explicit main account and network, or pin that account to the main wallet with `null`; the controller keeps bindings across provider re-creation; `setAgentSigner()` can be called on the controller before `init`, and the messenger action is available once `init` has run
  - Add `PerpsController:clearAgentSigners` (`PerpsControllerClearAgentSignersAction`) to forget every agent, for example when the wallet locks, so the next L1 action asks `getAgentSigner` again
  - Add optional `PerpsProvider.clearAgentSigners`, implemented by the HyperLiquid provider
  - An agent the venue rejects as unknown (revoked or expired, for example after the user approves another unnamed agent) is dropped, together with a `setAgentSigner` binding to it, so the next L1 action asks `getAgentSigner` again; the rejected action fails with `KEYRING_LOCKED` instead of `EXCHANGE_ACCOUNT_NOT_FOUND`
  - Add optional `providerCredentials.hyperliquid.onAgentRejected(account, agentAddress)`, called with the agent's address as the client supplied it for each write the venue rejects with that agent, so the client can re-check its approval
  - The exported `HyperLiquidProvider` accepts the matching optional `getAgentSigner` and `onAgentRejected` constructor options and implements `clearAgentSigners`
  - An agent only ever signs for the main account and network it was set or resolved for, and user-signed actions (builder fee, withdraw, ...) always stay on the main account; approving the agent remains the client's job
  - Export `HYPERLIQUID_L1_ACTION_PRIMARY_TYPE` and `HYPERLIQUID_L1_ACTION_DOMAIN_NAME`, the EIP-712 shape that marks an L1 action
- Add `PerpsController:prepareTradingWallet` (`PerpsControllerPrepareTradingWalletAction`) and optional `PerpsProvider.prepareTradingWallet` to run the deferred trading setup before the first order, so its signatures happen in a guided session: account migration, builder fee and referral on HyperLiquid, venue-key registration on Lighter ([#10559](https://github.com/MetaMask/core/pull/10559))
  - The builder fee and the Lighter registration are signed by the main account; with an agent, the HyperLiquid referral and unified-account migration are signed by the agent
  - Resolves a `ReadyToTradeResult` that is `ready: true` once an account is selected, the main-account signer is ready and none of these steps will need a signature again before the first order, and `ready: false` while one will be retried, including after an agent could not sign; `ready: false` carries `KEYRING_LOCKED` while the signer is not ready, `EXCHANGE_ACCOUNT_NOT_FOUND` for a wallet with no account on the venue yet, `NO_ACCOUNT_SELECTED`, `PROVIDER_LIFECYCLE_STALE` when the provider or account changed during setup, or the message of the logged error that stopped setup; the aggregated provider prepares every provider in turn
  - A HyperLiquid referral whose MetaMask referral code is not ready yet does not hold the result back; the next `prepareTradingWallet` checks the code again, and orders do not
  - Implemented by the exported `HyperLiquidProvider` and by the Lighter provider, which resolves `ready: true` at once when it is read-only (no signer bridge), an account is selected and the main-account signer is ready
- Add optional `isTestnet` to `AggregatedProviderConfig`, which tags the errors the aggregated provider logs with the network ([#10559](https://github.com/MetaMask/core/pull/10559))

### Changed

- **BREAKING:** `OrderFill.liquidation.liquidatedUser` is now optional, since HyperLiquid omits it on some liquidation fills ([#10591](https://github.com/MetaMask/core/pull/10591))
- **BREAKING:** The exported `FrontendOrder.orderType` union adds `Twap Slice`, `Vault Close` and `Spot Dust Conversion`, so exhaustive handling of it must cover these values; historical orders of these types report `orderType: 'market'` ([#10591](https://github.com/MetaMask/core/pull/10591))
- Bump `@nktkas/hyperliquid` from `^0.33.1` to `^0.33.3` ([#10591](https://github.com/MetaMask/core/pull/10591))
  - Drop the yarn patch on the SDK, which `0.33.3` no longer needs
- Bump `deepmerge` from `^4.2.2` to `^4.3.1` ([#10437](https://github.com/MetaMask/core/pull/10437))

### Removed

- **BREAKING:** Remove the `LighterPersonalSigner` type and the `personalSigner` and `l1Address` fields of `LighterAuthConfig` ([#10559](https://github.com/MetaMask/core/pull/10559))
  - `PerpsController` never forwarded these fields to the Lighter provider, so they had no effect for controller clients
  - To sign Lighter L1 messages without a `KeyringController`, set `PerpsPlatformDependencies.accountSigner.signPersonalMessage`; the L1 address comes from the messenger's selected account
- Remove the HyperLiquid `dexAbstraction` to Unified Account migration, which prompted the main wallet through `userSetAbstraction`; HyperLiquid retired the `dexAbstraction` mode, and `default` / `disabled` accounts still migrate through `agentSetAbstraction` ([#10591](https://github.com/MetaMask/core/pull/10591))

### Fixed

- HyperLiquid historical orders report `rejected` for the venue's specific rejection statuses (`tickRejected`, `perpMarginRejected`, `tooManyOpenOrdersRejected`, ...) and `canceled` for `outcomeSettledCanceled` and `internalCancel`, instead of `queued` ([#10591](https://github.com/MetaMask/core/pull/10591))
- Only one HyperLiquid unified-account migration runs at a time when several callers wait on an attempt that ends without a cached result, such as a migration deferred at init for a hardware wallet ([#10591](https://github.com/MetaMask/core/pull/10591))
- HyperLiquid writes that fail because the keyring is locked now fail with `KEYRING_LOCKED` and are no longer reported as errors by the provider or `TradingService` ([#10559](https://github.com/MetaMask/core/pull/10559))
  - Before, they failed with the SDK's "Failed to sign the typed data using the wallet" message, or with `TPSL_UPDATE_FAILED` for a TP/SL update whose builder fee was not approved yet
  - Covers orders, edits, single and batch cancels (TWAP, scale and chase cancels included), position closes, TP/SL updates and clears, margin updates, withdrawals and transfers between DEXs, including the HIP-3 transfers around an order
- HyperLiquid `cancelOrders` reports each order of a batch with its own result when an entry fails: orders the venue cancelled are no longer reported as failed with the batch's error ([#10559](https://github.com/MetaMask/core/pull/10559))
- HyperLiquid orders that set leverage without `marginMode` now keep the open position's margin mode instead of switching to isolated, so flipping a Cross position no longer fails with "Cannot switch leverage type with open position" ([#10588](https://github.com/MetaMask/core/pull/10588))
- Wait up to `PERPS_CONSTANTS.ConnectionTimeoutMs` for the client's follow-up `init()` when a controller action (such as `placeOrder`) was waiting on a `disconnect()`, so an order submitted during a disconnect-then-init reconnect is placed instead of failing with `CLIENT_NOT_INITIALIZED` ([#10589](https://github.com/MetaMask/core/pull/10589))
  - If that reconnect switched the selected account, the network or the active provider, the action fails with `PROVIDER_LIFECYCLE_STALE` instead of running under the new context.

## [18.0.1]

### Fixed

- Accept Terminal v3 HIP-3 snapshot markets whose `provider` is the Hyperliquid venue while `dex` carries the HIP-3 DEX (for example `xyz`). ([#10429](https://github.com/MetaMask/core/pull/10429))
  - Previous validation required `provider === dex` for non-`main` markets, which rejected the live Terminal payload (`provider: "hyperliquid"`, `dex: "xyz"`) and forced clients onto the Hyperliquid fallback without tags/`listedAt`.

## [18.0.0]

### Added

- Add optional `subscriptionWaiverKind` (`'full' | 'partial'`) and `subscriptionCoveredNotionalUsd` fields to `PerpsFeeResolution`, reporting how much of an order the subscription allowance covered. ([#10294](https://github.com/MetaMask/core/pull/10294))
- Add the `perpsSubscriptionFeeWaiverEnabled` remote feature flag, which disables the subscription fee source on its own without affecting rewards or the default builder fee. An absent or malformed flag reads as enabled. ([#10294](https://github.com/MetaMask/core/pull/10294))
- Export the subscription fee-waiver helpers from the `utils` barrel, including `hasFeeReductionAppliedFlag` and `isSubscriptionProgramCloid` for decoding a marked client order ID, and add an exact `./utils` subpath export so the barrel is importable as `@metamask/perps-controller/utils`. ([#10294](https://github.com/MetaMask/core/pull/10294))
- Add an optional `chargesMetamaskBuilderFee` field to `FeeCalculationResult`, which reports whether a placement can carry a MetaMask builder fee at all. A `metamaskFeeRate` of `0` is otherwise ambiguous between a venue or order type that has no builder field and a fully waived fee. ([#10294](https://github.com/MetaMask/core/pull/10294))
- Add an optional `registerTradingAddress` hook to the injected `subscription` dependency, for registering the current HyperLiquid trading address (CAIP-10) against the subscription profile. The injected hook remains a fallback for clients that do not provide `SubscriptionController:registerAddress`. ([#10294](https://github.com/MetaMask/core/pull/10294))
- Add optional `fillId` field to the `OrderFill` type, an opaque execution identifier (built from HyperLiquid `coin`, `time` and `tid`, or Lighter `tradeId`) so clients can tell apart two executions of one order that share `orderId`, `timestamp`, `size` and `price` ([#10384](https://github.com/MetaMask/core/pull/10384))

### Changed

- **BREAKING:** `PerpsControllerAllowedActions` now includes `SubscriptionController:getBenefits` and the structural `SubscriptionController:registerAddress` action, so benefits hydration can run over the action `@metamask/subscription-controller` already exposes. Its micro-USD allowances are converted to USD at the boundary. ([#10294](https://github.com/MetaMask/core/pull/10294))
  - This is a type break for every client, including clients that do not register the action. `Messenger` requires each child action to exist in the parent action union, so a strict parent messenger type must include both action types before it will build; the registration handler accepts a CAIP-10 string and returns `Promise<void>`. Runtime behavior is unchanged for those clients — an unregistered action falls back to the injected `subscription` dependency — but the build does not pass without the type. Coordinate the Mobile and Extension messenger updates with this release.
- **BREAKING:** `PerpsController.calculateFees` now quotes the subscription fee waiver as a blended rate derived from the order notional, so `feeRate`, `feeAmount`, `metamaskFeeRate`, and `metamaskFeeAmount` can differ from previous releases when a subscription waiver applies. ([#10294](https://github.com/MetaMask/core/pull/10294))
  - Pass the order notional (USD) as `FeeCalculationParams.amount`. It is now required for quote/submit parity, and omitting it changes the quote rather than preserving the previous one: a waiver whose remaining allowance is bounded is withheld entirely from a quote with no notional, so the preview reports the next-lowest source while a submit that can derive a notional still applies the waiver. A waiver with no reported allowance bound is unaffected.
  - Quoted rates are also repriced when rewards win, not only under a subscription waiver, and are quantized to the venue's tenths of a basis point so a quote equals the charged rate.
- Resolve the subscription fee waiver as `0` bips when the remaining allowance covers the order notional and `MaxFee × (1 − remaining / orderNotional)` otherwise, and let that rate compete in the lowest-fee comparison — a partial waiver can now lose to a VIP or season discount. ([#10294](https://github.com/MetaMask/core/pull/10294))
- Mark the order's client order ID with the subscription program marker and a `fee_reduction_applied` flag on every placement, replace, TP/SL, batch-close, modify, and chase path when the subscription source wins and actually reduced the fee. Any other fee source leaves the client order ID untouched, as does a subscription waiver whose remaining allowance is too small to change the charged fee. ([#10294](https://github.com/MetaMask/core/pull/10294))
  - A client order ID supplied by the caller through `OrderParams.clientOrderId` is never rewritten, so such orders are submitted exactly as requested and are not attributed to the subscription program. Only client order IDs this package generates carry the marking, and that provenance is tracked explicitly rather than inferred from the ID's leading bytes — a caller-supplied ID beginning with a reserved marker is still preserved.
  - Scale-ladder client order IDs keep their own group marker and rung index, so group recovery and cancel-by-client-order-ID are unaffected. A ladder's reserved flag byte is set when the waiver applies, but `hasFeeReductionAppliedFlag` does not report it — see the Fixed entry below. Scale fills and fills on caller-supplied client order IDs therefore receive the discount without a decodable marker; attributing them needs a correlation other than the client order ID.
  - The subscription program marker is the registered id `0x0100`, zero-extended into the 4-byte marker field.
- Register the current HyperLiquid trading address with the subscription profile during `calculateFees`, and re-register it after the selected account changes. ([#10294](https://github.com/MetaMask/core/pull/10294))
  - The CAIP-10 identifier names HyperLiquid's own chain (`eip155:999`, or `eip155:998` on testnet), not the wallet's currently selected network, so it matches the chain a fill decoded off the HyperLiquid fan-out reports.

### Deprecated

- Deprecate `PerpsController.approveSubscriptionBuilderFee`, `PerpsProvider.approveSubscriptionBuilderFee`, and the dedicated subscription builder address configuration. Subscription attribution now rides on the order's client order ID rather than a separate approved builder, so the controller method is a no-op that always resolves `true` — nothing needs approving, and a `false` would read as a setup failure to a caller that branches on it. The provider-side approval machinery is retained but unreachable from order construction. ([#10294](https://github.com/MetaMask/core/pull/10294))

### Fixed

- Report `source: 'subscription'` only when the waiver survives the venue's fee quantization. The builder fee is submitted in integer tenths of a basis point, so a blend a fraction below the default rounds to the same charge; such an order was labelled as subscription-sourced with a `0` bips discount while paying full price, disagreeing with the client order ID, which already withheld its marking in that case. ([#10294](https://github.com/MetaMask/core/pull/10294))
- Leave a fee tie to the source that already holds it, rather than claiming it for the subscription waiver. A blend that merely matched the winning rate — a 5-bip blend against a 5-bip VIP discount, or a full waiver against a rewards rate already at `0` — was reported as `source: 'subscription'`, which marks the client order ID and spends the remaining allowance without making the order any cheaper. The waiver now has to be strictly cheaper at venue precision to win. ([#10294](https://github.com/MetaMask/core/pull/10294))
- Reprice a quote whose `metamaskFeeRate` reads `0` because a concurrent fully waived submit left that rate in provider state. An ordinary preview racing such a submit inherited the other order's waiver and quoted no MetaMask fee; the provider's own builder-fee policy now distinguishes that from a placement that genuinely carries no fee. Repricing a `0` rate is opt-in: a provider that does not report `chargesMetamaskBuilderFee` keeps its own rate, so a `PerpsProvider` implementation written before that field existed cannot gain a MetaMask fee it does not charge. ([#10294](https://github.com/MetaMask/core/pull/10294))
- Reject client order IDs that match the subscription program marker and length but contain non-hex characters from `isSubscriptionProgramCloid`, which no longer treats such a value as a marked ID. ([#10294](https://github.com/MetaMask/core/pull/10294))
- Trust the `fee_reduction_applied` flag only on a client order ID carrying the subscription program marker. The flag byte occupies a position that held random entropy in Scale-ladder client order IDs placed before this release, so reading it on any other client order ID reports roughly half of those historical ladders as fee-waived. As a result `hasFeeReductionAppliedFlag` returns `false` for a marked Scale rung, which keeps its own group marker; Scale attribution needs a correlation other than the client order ID. ([#10294](https://github.com/MetaMask/core/pull/10294))
- Mark the client order ID of every chase replacement when the chase was placed under a subscription waiver. The marking read the live fee resolution, which the trading service clears as soon as the initial placement returns, so a replacement paid the discounted fee the session captured while shipping an unmarked ID. The decision is now captured with the session's builder fee, for the same reason. ([#10294](https://github.com/MetaMask/core/pull/10294))
- Withhold the subscription waiver when the allowance is bounded and the order notional cannot be determined. Such an order previously resolved as a full waiver, charging nothing on an order of unknown size and over-consuming the allowance. An unbounded allowance is unaffected. ([#10294](https://github.com/MetaMask/core/pull/10294))
- Price a batch close from the positions of the provider that submits it. The notional previously summed every aggregated provider's positions, while the batch routes to one, which could inflate the notional and shrink the waiver. ([#10294](https://github.com/MetaMask/core/pull/10294))
- Honor `closeAll` ahead of `symbols` when pricing a batch close, matching the provider's own selection precedence. A `closeAll` request that also carried a symbol list was priced from the filtered subset while the batch closed every position, so the waiver was granted against a smaller notional than the order submitted. ([#10294](https://github.com/MetaMask/core/pull/10294))
- Price a partial TP/SL update from the trigger size it submits rather than the whole position. `takeProfitSize` and `stopLossSize` are honored by the provider, so a partial trigger on a large position was priced against the full position notional and blended a fee on an order the remaining allowance covered outright. The larger of the two sizes prices the action, since both triggers are submitted under one builder context. ([#10294](https://github.com/MetaMask/core/pull/10294))
- Price each TP/SL trigger from its own price and absolute size, using the full position size when a trigger size is omitted. If any included trigger cannot be priced, withhold a bounded waiver for the batch. ([#10294](https://github.com/MetaMask/core/pull/10294))
- Discard a trading-address registration whose profile was invalidated while it was in flight. The completion previously cached the address regardless, so a new profile reusing that address skipped its own registration and left its fills unattributable. ([#10294](https://github.com/MetaMask/core/pull/10294))
- Preserve a cached benefits snapshot when a registered `SubscriptionController:getBenefits` handler rejects or throws synchronously and no injected `subscription` dependency exists to fall back to. The rejection was previously swallowed and stored as a successful "no subscription" result, erasing a waiver the user was still entitled to. ([#10294](https://github.com/MetaMask/core/pull/10294))
- Drop a cached subscription waiver when `SubscriptionController:getBenefits` reports the profile is not subscribed. That rejection is a definitive answer rather than a failed read — the controller clears its own benefits state on the same path — so preserving the cached snapshot kept granting the waiver for the rest of the staleness window after entitlement ended. ([#10294](https://github.com/MetaMask/core/pull/10294))
- Stop marking the client order ID of an order edit. HyperLiquid's `modify` action carries no builder field, so no MetaMask fee is charged on it, and marking reported a fee reduction on an order that paid nothing. The replacement inherits the resting order's own attribution. ([#10294](https://github.com/MetaMask/core/pull/10294))
- Price a trigger placement (stop or take-profit) from its trigger price. Such an order carries no limit price, so its notional could not be derived and a bounded waiver was withheld from an order the provider prices later. ([#10294](https://github.com/MetaMask/core/pull/10294))
- Price a Scale ladder from the midpoint of `scaleMinPrice` and `scaleMaxPrice`. A Scale placement states no single price, so its notional could not be derived and a bounded waiver was withheld at submit after a preview that quoted one. A stated `usdAmount` still takes precedence. Chase and TWAP placements state no price at all and remain priced from `usdAmount` or the quoted market price. ([#10294](https://github.com/MetaMask/core/pull/10294))
- Read the subscription metadata attached to a fee preview from the same resolution as the quoted rates. They were two separate reads, so a cache invalidation or feature-flag change between them could return metadata describing a waiver the rates did not reflect. ([#10294](https://github.com/MetaMask/core/pull/10294))
- Require positive evidence of a perps benefit before granting the waiver. `products.perps` is always present on the benefits response, so its existence proved nothing: a profile eligible for other products but carrying no perps builder fee, allowance or cap was granted an unbounded full waiver. ([#10294](https://github.com/MetaMask/core/pull/10294))
- Reject a malformed client order ID in `hasFeeReductionAppliedFlag` and `readSubscriptionCloidFlags`. Only length and prefix were validated, so a flag byte such as `1z` parsed as `1` and reported the order as fee-reduced. ([#10294](https://github.com/MetaMask/core/pull/10294))
- Leave quoted fee amounts untouched when the supplied order notional is zero or negative. Such a value is not an order size and previously produced negative `feeAmount` and `metamaskFeeAmount` figures. ([#10294](https://github.com/MetaMask/core/pull/10294))
- Distinguish an unregistered benefits action from a handler that throws on its first call. The latter was treated as the former and cached as a successful "no subscription" result. ([#10294](https://github.com/MetaMask/core/pull/10294))
- Reprice a fee preview to the undiscounted builder fee when the default source wins, rather than returning the provider's own rate. The provider's rate reflects the discount the last submit pushed into it, so a concurrent order could leak its discount into an unrelated quote. ([#10294](https://github.com/MetaMask/core/pull/10294))
- Price a take-profit/stop-loss update from the position read back through the routed provider when the caller supplies neither a position snapshot nor tracking data. Both are optional, and a bounded waiver is withheld without a notional, so a valid update silently lost the waiver. ([#10294](https://github.com/MetaMask/core/pull/10294))
- Price a close from the position the write can actually reach. A close read positions across every active provider and matched on symbol alone, so in aggregated mode a batch close summed positions it could not close, and a routed single close could price another provider's position for the same symbol. ([#10294](https://github.com/MetaMask/core/pull/10294))
- Quantize the previewed MetaMask builder fee to the venue's tenths of a basis point, matching what submit charges. A blended rate of 6.667 bips was previously quoted as 6.667 and charged as 6.6. ([#10294](https://github.com/MetaMask/core/pull/10294))
- Hydrate subscription benefits for a client that registers `SubscriptionController:getBenefits` without also injecting the optional `subscription` dependency. Both the eligibility read and the benefits refresh previously required the injected dependency, so a client adopting only the controller action always resolved as having no subscription source and never received a waiver. ([#10294](https://github.com/MetaMask/core/pull/10294))
- Price a position close from the loaded position when the close parameters do not carry a notional. A full close commonly passes only a symbol, which previously resolved as an unbounded waiver rather than blending against the position's value; a partial close is now priced from the position's value per unit. ([#10294](https://github.com/MetaMask/core/pull/10294))
- Resolve the subscription fee waiver against the order notional on the submit path, not just in previews. Order placement, order edits, position closes, batch closes, take-profit/stop-loss updates, and position flips previously resolved the waiver with no notional, so a bounded allowance always resolved as a full waiver — an order was quoted a blended rate and then charged nothing, over-consuming the allowance and marking its client order ID as fully waived. ([#10294](https://github.com/MetaMask/core/pull/10294))
- Register the newly selected trading address immediately on an account switch. Clearing the session's registrations alone only re-registered on the next fee preview, so an order submitted straight after a switch went unattributed. ([#10294](https://github.com/MetaMask/core/pull/10294))

## [17.4.0]

### Added

- Add optional `id` field to `PerpsMarketData` type, populated from the v3 Terminal snapshot endpoint ([#10356](https://github.com/MetaMask/core/pull/10356))

### Changed

- Bump `GLOBAL_SNAPSHOT_SCHEMA_VERSION` from `2` to `3` to consume the v3 `/perpetuals` Terminal endpoint, which adds a stable `id` per market ([#10356](https://github.com/MetaMask/core/pull/10356))

## [17.3.0]

### Fixed

- Use Lighter's reported executed amount for order filled sizes so canceled orders do not appear fully filled. ([#10308](https://github.com/MetaMask/core/pull/10308))

## [17.2.0]

### Changed

- Bump `@metamask/utils` from `^11.12.0` to `^12.0.0` ([#10192](https://github.com/MetaMask/core/pull/10192))
- Bump `uuid` from `^9.0.1` to `^11.1.1` ([#10243](https://github.com/MetaMask/core/pull/10243))

### Fixed

- Normalize Lighter order timestamps from seconds to milliseconds for client date displays. ([#10187](https://github.com/MetaMask/core/pull/10187))
- Accept omitted Lighter fill PnL only when the account's validated pre-trade position is zero; retain strict PnL validation for existing positions and malformed supplied values. ([#10187](https://github.com/MetaMask/core/pull/10187))

## [17.1.0]

### Added

- Add `MarketCategory.Memecoin` (`'memecoin'`) as a new UI-only filter category and expose it via `MARKET_CATEGORIES` and `MarketTypeFilter`. ([#10168](https://github.com/MetaMask/core/pull/10168))
  - Derived in `matchesCategory` from a non-HIP-3 crypto market carrying the `'memecoin'` tag.
  - Overlaps with the `'crypto'` filter by design — memecoin markets appear under both pills.

### Changed

- Bump `uuid` from `^8.3.2` to `^9.0.1` ([#10117](https://github.com/MetaMask/core/pull/10117))
- Bump `@metamask/utils` from `^11.12.0` to `^12.0.0` ([#10192](https://github.com/MetaMask/core/pull/10192))

## [17.0.0]

### Changed

- **BREAKING:** Drop CommonJS support ([#9536](https://github.com/MetaMask/core/pull/9536))
  - This package is now ESM-only, but can still be used in CommonJS projects via `require(esm)` in modern Node.js versions (22+), or dynamic imports in older Node.js versions.
- **BREAKING:** Bump minimum Node.js version to 22 ([#9976](https://github.com/MetaMask/core/pull/9976))
- **BREAKING:** Bump TypeScript target to ES2022 ([#10019](https://github.com/MetaMask/core/pull/10019))
  - This package now ships ES2022 code, requiring a compatible modern environment or bundler configuration to consume.
- Bump `@metamask/base-controller` from `^9.1.0` to `^10.0.0` ([#10160](https://github.com/MetaMask/core/pull/10160))
- Bump `@metamask/controller-utils` from `^12.3.0` to `^13.0.0` ([#10160](https://github.com/MetaMask/core/pull/10160))
- Bump `@metamask/messenger` from `^2.0.0` to `^3.0.0` ([#10160](https://github.com/MetaMask/core/pull/10160))

## [16.2.0]

### Added

- Add `ORDER_MARGIN_MODE_INVALID`, `ORDER_MARGIN_MODE_UNSUPPORTED`, `ORDER_MARGIN_MODE_POSITION_OPEN`, and `ORDER_MARGIN_MODE_ORDER_OPEN` to the exported `PerpsErrorCode` union. ([#10136](https://github.com/MetaMask/core/pull/10136))
  - Expanding `PerpsErrorCode` is a minor. Clients should handle unknown codes in a catch-all rather than an exhaustive `Record<PerpsErrorCode, …>`. Existing callers that omit `marginMode` keep the same runtime behavior.
- Add explicit HyperLiquid `OrderParams.marginMode` selection with market-capability and open-position/order/TWAP guards, and expose the venue's `MarketInfo.marginMode` capability. ([#10136](https://github.com/MetaMask/core/pull/10136))

### Fixed

- Keep the terminal HyperLiquid TWAP record when a completing fill ties `lastUpdated` with the activation, so a finished schedule is no longer reported as live. ([#10122](https://github.com/MetaMask/core/pull/10122))
  - The venue reports one lifecycle as several `twapHistory` entries, an activation plus a terminal record, and slice fills are looked up by `twapId` so every entry of a schedule receives the same fills. `entry.time` is a whole-second value, so when the final fill is what completed the schedule its millisecond timestamp outranks both entries' own timestamps and both derive an identical `lastUpdated`.
  - Collapsing entries with `>=` admitted that tie. The venue returns the terminal record first, so the activation was iterated last and overwrote it, `resolveTwapOrderStatus` mapped `activated` to `Active`, and the schedule stayed listed as live carrying the activation's zero executed size while offering a cancel the venue can no longer act on. Schedules that were `terminated` stop seconds after their last fill, never tie, and were unaffected.
  - Terminality is now decided before timestamps, and `lastUpdated` is compared strictly so an equal value keeps the record already collapsed. Termination is still only ever taken from venue status and never inferred from elapsed time, so collateral cannot be reclaimed from a live TWAP. Both the polled read and the subscription adapter are corrected.
- Handle zero minimum order amounts and margin fractions reported by Lighter for inactive markets by omitting unusable retired rows, while keeping valid delisted metadata and active market values strict. ([#10110](https://github.com/MetaMask/core/pull/10110))
- Resolve Lighter accounts from sparse address-discovery rows and every API-key slot, settle confirmed missing accounts to an empty state, and preserve the last authoritative state across transport, authentication, and malformed-response failures. ([#10119](https://github.com/MetaMask/core/pull/10119))
- Accept Lighter trade rows that omit the counterparty's realized PnL while continuing to require a valid PnL for the selected account. ([#10119](https://github.com/MetaMask/core/pull/10119))
- Stop emitting a debug log for every Lighter price-stream frame. ([#10119](https://github.com/MetaMask/core/pull/10119))

## [16.1.0]

### Fixed

- Revalidate HyperLiquid positions over HTTP before reporting a WebSocket cache miss during a TP/SL update. ([#10101](https://github.com/MetaMask/core/pull/10101))
  - A current DEX slice is stamped with the connection epoch, which proves it belongs to the live subscription but not that it has caught up with the most recent fill. `updatePositionTPSL` therefore treated the post-fill window, where the position exists on the venue but has not yet been published, as identical to a position that was closed, and returned `POSITION_NOT_FOUND` without making a request.
  - Only `updatePositionTPSL` opts in. `closePosition`, `closePositions` and the margin operations keep failing closed on a cache miss, because they act on a position the user is looking at: an unpublished position is not rendered, so those flows cannot reach the post-fill window. TP/SL attachment is the one path a client fires automatically within milliseconds of placing an order, with no human in the loop. Keeping the opt-in narrow also keeps the added REST traffic off the batch paths.
  - A cache hit still returns the WebSocket slice untouched, so a stale size on a symbol that is present is resolved exactly as before, and the reduce-only sizing guarantees added in [#10037](https://github.com/MetaMask/core/pull/10037) are unaffected.

## [16.0.0]

### Added

- Add `reduce_only` intent to every `Perp Trade Transaction` lifecycle event while preserving canonical `order_type` values ([#10091](https://github.com/MetaMask/core/pull/10091))
- Add `POSITION_NOT_FOUND` as the provider-neutral error code for operations targeting a position the venue no longer holds ([#10083](https://github.com/MetaMask/core/pull/10083))

### Changed

- Bump `@metamask/transaction-controller` from `^69.7.0` to `^69.8.0` ([#10080](https://github.com/MetaMask/core/pull/10080))
- Bump `@metamask/utils` from `^11.11.0` to `^11.12.0` ([#10076](https://github.com/MetaMask/core/pull/10076))

### Removed

- **BREAKING:** Remove all MYX protocol support ([#10038](https://github.com/MetaMask/core/pull/10038))
  - `PerpsProviderType` is now `'hyperliquid' | 'lighter'`. Drop any `'myx'` case from exhaustive switches, and stop passing `activeProvider: 'myx'` or `providerId: 'myx'`.
  - Removes the `MYXCredentials` type and the `providerCredentials.myx` option from `PerpsControllerOptions`, all `MYX_*` exports (chain ids, endpoints, decimals, fees, asset configs), the `getMYXChainId` / `getMYXHttpEndpoint` helpers, the `fromMYX*` / `toMYX*` converters, the MYX-only `USDT_BNB_TESTNET` / `USDT_BNB_MAINNET` addresses, and `PROVIDER_CONFIG.MYX_TESTNET_ONLY`.
  - No migration is required for stored client state: an `activeProvider` value naming a removed venue falls back to `'hyperliquid'` and is rewritten on next launch.
  - The `perpsMyxProviderEnabled` remote feature flag and the `MM_PERPS_MYX_PROVIDER_ENABLED` env override are no longer read; clients can retire both.
  - HyperLiquid and Lighter behavior is unchanged.

## [15.1.0]

### Added

- Add provider-routed Scale price normalization through `PerpsController:getScalePriceLadder`, the optional `PerpsProvider.getScalePriceLadder` hook, and their exported action, parameter, and result types. `DirectProviderScalePriceLadderUnavailableReason` and `ScalePriceLadderUnavailableReason` limit unavailable results to direct-provider and routed failures respectively ([#10021](https://github.com/MetaMask/core/pull/10021), [#10065](https://github.com/MetaMask/core/pull/10065))
- Add an optional batch-level `error` to `ClosePositionsResult` for an operation-level close failure, including cases that also populate per-position results ([#10037](https://github.com/MetaMask/core/pull/10037))
- Add `PerpsController.subscribeToTwapOrders` and the optional `PerpsProvider.subscribeToTwapOrders` hook for streaming TWAP updates, implemented for HyperLiquid ([#10056](https://github.com/MetaMask/core/pull/10056))

### Fixed

- Prevent stale HyperLiquid positions from driving TP/SL, close, batch-close, margin-update, and HIP-3 margin calculations ([#10037](https://github.com/MetaMask/core/pull/10037))
  - Symbol operations use the current DEX slice or an HTTP read. Batch operations require a complete current WebSocket or REST snapshot. Partial reads fail with `PROVIDER_NOT_AVAILABLE`; REST and WebSocket data are never merged.
  - Selected-symbol `closePositions` loads only the market groups those symbols belong to. A complete all-DEX snapshot is required only for `closeAll` or an empty `symbols` list. A `PROVIDER_NOT_AVAILABLE` failure on one requested DEX does not abort closes on the others; those symbols are reported as per-position failures.
  - A delayed `clearinghouseState` payload from a replaced subscription client is ignored so it cannot stamp stale size or side with the new connection epoch.
- Floor TP/SL and reduce-only edit sizes to the venue size grid instead of rounding above the position ([#10037](https://github.com/MetaMask/core/pull/10037))
  - Sub-increment sizes fail before side effects with `ORDER_TPSL_SIZE_INVALID` or `ORDER_SIZE_POSITIVE`.

## [15.0.0]

### Added

- Add Lighter as a perps venue (initial implementation, disabled by default) ([#9889](https://github.com/MetaMask/core/pull/9889), [#10015](https://github.com/MetaMask/core/pull/10015))
  - **BREAKING:** `PerpsProviderType` gains `'lighter'`. Consumers with exhaustive provider switches must handle the new value. Enablement requires client opt-in: `providerCredentials.lighter.enabled`, or the `perpsLighterProviderEnabled` remote feature flag combined with a client-supplied `providerCredentials.lighter.signerBridge` (without a bridge the provider is read-only). Lighter follows the global network toggle on both testnet and mainnet (reads and writes).
  - The client-supplied signer bridge owns venue-key creation and persistence; Core never derives or receives the venue-key seed/private key. Lighter deposits are not advertised until the provider can build the required approval plus bridge-deposit call.
  - New Lighter types/constants exports, `KeyringController:signPersonalMessage` in the allowed messenger actions (type-only), and durable-settlement surfacing on the controller: `getPendingManualRecoveries`, `getRecoveredDispatches`, `acknowledgeRecoveredDispatch` actions with `PerpsPendingManualRecovery` / `PerpsRecoveredDispatch` exported types and `OrderResult.partialState`.
  - `LiquidationPriceParams` and `MaintenanceMarginParams` gain an optional `providerId`, and `getMaxLeverage` accepts the same optional route, so aggregated calculations use the provider that owns the market or position.

### Fixed

- Preserve accepted HyperLiquid Scale orders when part of a batch is rejected ([#9989](https://github.com/MetaMask/core/pull/9989))

## [14.0.0]

### Added

- **BREAKING:** Add `PerpsController.previewPositionModify` and `PerpsProvider.previewPositionModify` so clients can read an isolated-margin post-trade projection without placing an order ([#9968](https://github.com/MetaMask/core/pull/9968))
  - Mobile supplies the live position and proposed order; the HyperLiquid provider fetches the asset's margin table and applies selected leverage to the whole resulting position (matching `updateLeverage` before placement).
  - The result is a discriminated union (`none` / `unsupported` / `full_close` / `open`) so a non-modifying preview cannot carry a flip kind and a full close cannot report remaining size. Margin and liquidation availability are independent: a missing live liquidation or missing multi-tier table withholds only liquidation.
  - Isolated increases, leverage changes (up or down), reductions, flips, and full closes are projected for both longs and shorts. `price` is the expected fill or resting limit; the preview does not distinguish order types. Same-direction `reduceOnly` and increases/flips without a positive price return `{ status: 'none' }`. `resulting.leverage` is mark notional / remaining isolated margin. Liquidation uses the projected mark (not average entry) because isolated `marginUsed` is mark-based equity. A missing margin-table identity withholds liquidation rather than inventing a single-tier schedule. Aggregated providers route by `providerId` / `position.providerId`. Cross-margin returns `{ status: 'unsupported', reason: 'cross_margin' }`. MYX returns `{ status: 'unsupported', reason: 'provider' }`.
  - Consumers that implement `PerpsProvider` must add `previewPositionModify`. Clients should use `resulting.direction` (not the order direction) when validating TP/SL against the projected liquidation.

### Fixed

- Prevent transient HyperLiquid WebSocket disconnects from failing the first TP/SL update by checking builder-fee approval over HTTP ([#9997](https://github.com/MetaMask/core/pull/9997))
- Stop reporting `TPSL_UPDATE_FAILED` from `updatePositionTPSL` when HyperLiquid accepts a trigger with `waitingForTrigger`; accepted triggers without response order IDs are reconciled before mixed-failure cleanup ([#9995](https://github.com/MetaMask/core/pull/9995))

## [13.1.0]

### Added

- Include `direction` on pending trade configurations so a 30-second draft restores long/short with size ([#9992](https://github.com/MetaMask/core/pull/9992))

### Fixed

- Preserve trigger prices and normalized trigger order types in HyperLiquid historical orders while retaining their lifecycle and execution semantics. ([#9982](https://github.com/MetaMask/core/pull/9982))
- Classify `xyz:CBRS` and `xyz:SPCX` as stocks in the Hyperliquid fallback market map ([#9988](https://github.com/MetaMask/core/pull/9988))

## [13.0.0]

### Added

- Add the public Chase lifecycle API (`getChaseOrders` and
  `suspendChaseOrders`), aggregated-provider routing, retained lifecycle
  snapshots, directional max-distance stopping, and idempotent termination of
  stale or already-gone child orders. Clients should map the new
  `ORDER_CHASE_MAX_DISTANCE_INVALID` validation code when
  exposing Chase configuration errors. Adds typed analytics interaction values
  for background conversion and termination. An incomplete termination reports
  `termination_pending` while its child remains cancellable. Consumers can use
  the exported `CHASE_ORDER_STATUS` values instead of duplicating lifecycle
  strings ([#9961](https://github.com/MetaMask/core/pull/9961)).
- **BREAKING:** Add persisted `selectedOrderType`, `orderBookPreferences`, and `visibleCandleCount` fields to `PerpsControllerState`, with controller methods and selectors for updating and reading each preference ([#9922](https://github.com/MetaMask/core/pull/9922))
  - `selectedOrderType` is shared across markets, order-book listed-by preferences default to USD totals, and visible candle count defaults to 30 with a supported range of 10–250.
  - Consumers constructing a full `PerpsControllerState` must include the new fields; default state, getters, and selectors remain backward-compatible with older persisted state.
- Add per-market strategy capabilities, TWAP lifecycle records, recoverable Scale group IDs, and the Chase max-distance event ([#9948](https://github.com/MetaMask/core/pull/9948))
- **BREAKING:** Add `ORDER_STRATEGY_ROUTE_UNAVAILABLE`, `PROVIDER_NOT_FOUND`, `PROVIDER_LIFECYCLE_STALE`, and `TPSL_PROTECTION_LOST` to `PerpsErrorCode` ([#9948](https://github.com/MetaMask/core/pull/9948))

### Changed

- **BREAKING:** Support strategy orders on HyperLiquid HIP-3, route an optional `providerId` consistently, return zero MetaMask builder fee for TWAP through a provider-owned fee policy, and use 15-second unbounded Chase defaults ([#9961](https://github.com/MetaMask/core/pull/9961), [#9948](https://github.com/MetaMask/core/pull/9948))
- Bound HyperLiquid combined-price debug payloads so large spot-market maps do not stall React Native DevTools and other CDP clients ([#9942](https://github.com/MetaMask/core/pull/9942))
- Default `DEFAULT_PRO_LAYOUT_PREFERENCES.chartExpanded` to `true` so the chart is visible when a user first enters Pro mode; a persisted `chartExpanded` value still wins, so users who hid the chart keep it hidden ([#9920](https://github.com/MetaMask/core/pull/9920))
- Restore pending trade configurations for 30 seconds instead of five minutes, include the `reduceOnly` setting, and clear the draft after a successful order while retaining leverage and the selected order type ([#9922](https://github.com/MetaMask/core/pull/9922))
- Bump `@metamask/transaction-controller` from `^69.5.2` to `^69.6.1` ([#9960](https://github.com/MetaMask/core/pull/9960), [#9969](https://github.com/MetaMask/core/pull/9969))
- Bump `@metamask/network-controller` from `^35.0.1` to `^36.0.0` ([#9969](https://github.com/MetaMask/core/pull/9969))
- Bump `@metamask/remote-feature-flag-controller` from `^5.0.0` to `^6.0.0` ([#9945](https://github.com/MetaMask/core/pull/9945))
- Bump `@metamask/authenticated-user-storage` from `^3.0.1` to `^3.0.2` ([#9972](https://github.com/MetaMask/core/pull/9972))

### Fixed

- Keep selectively allowlisted HIP-3 markets aligned with their volume, open-interest, funding, and previous-price contexts ([#9971](https://github.com/MetaMask/core/pull/9971))
- Display tiny nonzero funding rates as `<0.0001%` or `-<0.0001%` instead of `0.0000%` ([#9971](https://github.com/MetaMask/core/pull/9971))
- Harden strategy and TP/SL lifecycles across partial failures, suspension, reconnects, provider changes, and teardown; validation and fee quotes now wait for initialization ([#9948](https://github.com/MetaMask/core/pull/9948))
- Ignore missing optional MYX constructors when a consumer excludes the MYX module from its bundle ([#9942](https://github.com/MetaMask/core/pull/9942))
- Consume rejected HyperLiquid candle unsubscriptions so cleanup cannot emit an unhandled promise rejection ([#9939](https://github.com/MetaMask/core/pull/9939))

## [12.2.0]

### Added

- Add `OrderParams.scaleSkew`, which weights a `scale` ladder's size across its rungs instead of spreading it evenly ([#9919](https://github.com/MetaMask/core/pull/9919))
  - Rung weights ramp linearly from 1 at `scaleMinPrice` to `scaleSkew` at `scaleMaxPrice`, in that direction for a buy and a sell alike. Above 1 puts more size at `scaleMaxPrice`, below 1 at `scaleMinPrice`; omitted or exactly 1 is the existing even split, unchanged.
  - `splitScaleSizes` takes a matching optional `skew` and stays the single source of truth for the sizes, so a client previewing a ladder computes what placement submits. Sizes are allocated in whole size-grid units: each rung floors to its share and the leftover units go to the largest discarded fractions, ties by ascending index. The even split keeps putting its leftover on the first rung.
  - A `scaleSkew` that is not a finite number above 0 is rejected by `validateOrderParams` with the existing `ORDER_SCALE_RANGE_INVALID` error code, and carrying it on any non-`scale` order type is rejected with the existing `ORDER_STRATEGY_PARAMS_NOT_SUPPORTED`.
  - A skew that pushes a rung below the venue's per-order minimum or onto a zero size-grid slice is rejected before anything is signed, with the existing `ORDER_SCALE_NOTIONAL_TOO_SMALL` / `ORDER_SCALE_SIZE_TOO_SMALL`.
- Add `resolvePositionTriggerSummaryPrice` to `@metamask/perps-controller/utils`, which resolves the scalar TP/SL summary price a position reports for one direction from its trigger orders ([#9912](https://github.com/MetaMask/core/pull/9912))

### Fixed

- Report the take profit (or stop loss) price on a `Position` when its only trigger for that direction is a partial, quantity-scoped one ([#9912](https://github.com/MetaMask/core/pull/9912))
  - `takeProfitPrice`/`stopLossPrice` were only ever scanned from position-bound triggers, so a position whose sole take profit closed it partially reported `takeProfitCount: 1` with no price, and clients rendering the scalar showed none. Applies to the REST `getPositions`, `getUserDataSnapshot`, and WebSocket position paths alike.
  - Two or more triggers in a direction still report the scanned price, because no single price describes them and clients render the count instead.

## [12.1.0]

### Added

- Add the optional `PerpsPerformance.onControllerConstructed` post-hydration timestamp hook ([#9906](https://github.com/MetaMask/core/pull/9906))
- Add an explicit trace ID overload to `PerpsTracer.setMeasurement`, allowing clients to target preload measurements to their named trace ([#9906](https://github.com/MetaMask/core/pull/9906))
- Add `PERPS_EVENT_PROPERTY.PREVIOUS_LEVERAGE` (`previous_leverage`) for Perp UI Interaction `leverage_changed` events so clients can import the Segment property key from `@metamask/perps-controller` instead of a local interim constant ([#9881](https://github.com/MetaMask/core/pull/9881))

### Changed

- Target market and user preload measurements to their named traces, and omit wallet addresses from user-preload trace data ([#9906](https://github.com/MetaMask/core/pull/9906))

## [12.0.0]

### Added

- **BREAKING:** Add `ordersSideFilter`, `ordersSortField`, and `ordersSortDirection` to the flat `ProLayoutPreferences` object (defaults `'all'`, `'time'`, `'desc'`) so Pro Orders panel side-filter and sort preferences persist independently of Positions across markets and app restarts via the existing `getProLayoutPreferences()` / `setProLayoutPreferences(patch)` API; export `ProOrdersSideFilter`, `ProOrdersSortField`, and `ProOrdersSortDirection` ([#9862](https://github.com/MetaMask/core/pull/9862))
  - Consumers that construct a full `ProLayoutPreferences` object (instead of using `DEFAULT_PRO_LAYOUT_PREFERENCES`, the getter, or the patch setter) must include the new fields. Persisted state that predates them remains valid at runtime because the getter/selector merge over defaults.
  - Orders side filter (`all` | `long` | `short`) is independent of `positionsSideFilter`. Orders sort fields are `orderValue` | `size` | `price` | `time`.
- Add `PERPS_EVENT_PROPERTY.PERPS_MODE` (`perps_mode`) for Lite/Pro interface mode analytics (`'lite' | 'pro'`), distinct from existing `PERPS_EVENT_PROPERTY.MODE` (`mode`) which is search intent (`discovery` / `intent` / `browse`) ([#9819](https://github.com/MetaMask/core/pull/9819))
- **BREAKING:** Add `positionsSideFilter`, `positionsSortField`, and `positionsSortDirection` to the flat `ProLayoutPreferences` object (defaults `'all'`, `'positionValue'`, `'desc'`) so Pro Positions/Orders panel sort and side-filter preferences persist across markets and app restarts via the existing `getProLayoutPreferences()` / `setProLayoutPreferences(patch)` API; export `ProPositionsSideFilter`, `ProPositionsSortField`, and `ProPositionsSortDirection` ([#9838](https://github.com/MetaMask/core/pull/9838))
  - Consumers that construct a full `ProLayoutPreferences` object (instead of using `DEFAULT_PRO_LAYOUT_PREFERENCES`, the getter, or the patch setter) must include the new fields. Persisted state that predates them remains valid at runtime because the getter/selector merge over defaults.
- **BREAKING:** Add strategy placement order types to `OrderType`: `twap`, `scale`, and `chase`, placeable through `placeOrder` alongside the existing `market`, `limit`, and trigger types ([#9832](https://github.com/MetaMask/core/pull/9832))
  - `OrderType` is a wider union again, so — exactly as for the trigger types added in 11.0.0 — any consumer signature that narrows it back to a smaller set no longer accepts a value typed `OrderType`. Such signatures must widen to `OrderType` or narrow explicitly at the call site.
  - A strategy placement expands one request into an execution schedule rather than a single resting order, so `OrderResult.orderId` carries a _handle_ — a venue TWAP id, or a client-generated group/session id — rather than an exchange order id. Its documentation says so; the individual exchange ids are in `childOrderIds`.
  - `twap` slices the size over `OrderParams.twapDuration` whole minutes, optionally varying each suborder's size by up to ±20% with `OrderParams.twapRandomize`. On HyperLiquid it is submitted through the venue's own TWAP action, not the order book, and `HYPERLIQUID_TWAP_LIMITS` bounds the window to the pinned SDK's 5–1440-minute range.
  - `scale` fans out `OrderParams.scaleNumOrders` limit orders on an inclusive price ladder between `OrderParams.scaleMinPrice` and `OrderParams.scaleMaxPrice`, submitted as a single batch. Sizes are split in whole units of the asset's size grid, so the rungs sum to exactly the submitted size. The batch is not atomic — the venue can rest some rungs and reject others — so `OrderResult.submittedSize` reports only the rungs that actually rested.
  - The venue applies its minimum order value to what it receives, not to the strategy total: a `scale` ladder's notional must leave every submitted rung above the per-order minimum, and a `twap`'s total must clear the venue's own minimum TWAP size (`HYPERLIQUID_TWAP_LIMITS.MinNotionalUsd`). Both are rejected locally rather than by the exchange. The ladder check needs the asset's size grid, so it runs during placement — before anything is signed — rather than in `validateOrder`, which cannot see the grid and could only guess.
  - A `chase` verifies its order is still live whenever its own price stops showing on the book, so an order that fills without the loop noticing ends the session and releases its concurrency slot instead of holding both until the window closes.
  - A `chase` interrupted by `disconnect` resolves as a failure with `ORDER_CHASE_ABANDONED` rather than a success, because no strategy is running behind it. Interrupted anywhere before its submission it signs nothing at all. Interrupted while that submission is in flight — the one window it cannot check ahead of — it tries to take the order back before returning, through the client it signed with rather than one asked for after the teardown, so an account switch cannot strand it. That attempt is best-effort: the venue can refuse the cancel, and the transport underneath the client may already be closing. When it does not take, the order is reported in `OrderResult.childOrderIds`, where the ordinary single-order cancel can still reach it for as long as the provider signs as the account that placed it.
  - `chase` prices against a book with _every_ chase this provider is running on that side netted out, not only its own order. Two chases each netting only themselves would read the other as the external touch and improve on it in turn, walking each other across an unchanged market. Resting inside the spread makes the chase its own best bid or ask, so reading the raw book would show its own quote as the touch and stop it re-pricing.
  - At most `CHASE_ORDER_CONFIG.MaxActiveSessions` chases run at once, matching the venue's documented cap; a further placement is refused with `ORDER_CHASE_LIMIT_REACHED` before any signing setup or leverage change, and a placement reserves its slot for the round trips before its session registers so concurrent placements cannot overshoot.
  - `chase` re-prices by cancelling and re-placing, and sizes each replacement from what the cancelled order left unfilled — read after the cancel has landed, when no further fill can reach it — so a child that partially filled is not re-placed at the original size.
  - `chase` rests a post-only order one tick inside the spread — above the best bid for a buy, below the best ask for a sell, joining the touch when the spread is a single tick — and re-prices it as the touch moves, bounded by `OrderParams.chaseIntervalMs`, `OrderParams.chaseMaxDurationMs`, and `OrderParams.chaseMaxRepricings` (see the newly exported `CHASE_ORDER_CONFIG` for the defaults). No supported venue exposes a native chase action, so it is emulated client-side; the re-pricing loop is stopped by `cancelOrder` and by `disconnect`.
  - The params model stays provider-agnostic: no protocol vocabulary appears in `OrderParams`, so a second provider can map the same fields onto its own execution primitives.
- **BREAKING:** Narrow `CalculateOrderPriceAndSizeParams.orderType` and `BuildOrdersArrayParams.orderType` to the new `OrdinaryOrderType` (`Exclude<OrderType, StrategyOrderType>`) ([#9832](https://github.com/MetaMask/core/pull/9832))
  - These helpers resolve a single order the exchange can be handed directly. A strategy placement derives its own prices and sizes and never reaches them; passing one would price a `chase` as a limit order it carries no price for, and serialize a `twap` or `scale` as an ordinary market order.
- **BREAKING:** Narrow `ClosePositionParams.orderType` to `Exclude<OrderType, StrategyOrderType>` ([#9832](https://github.com/MetaMask/core/pull/9832))
  - `closePosition` has no path that executes a strategy placement and `ClosePositionParams` carries none of the fields one needs, so the strategy types are refused at the type level rather than at runtime. A consumer passing a value typed `OrderType` into this field must narrow it at the call site.
- **BREAKING:** Add nineteen `PERPS_ERROR_CODES` entries covering strategy placement, editing and cancellation: `ORDER_STRATEGY_PARAMS_NOT_SUPPORTED`, `ORDER_STRATEGY_FIELD_UNSUPPORTED`, `ORDER_STRATEGY_MARKET_UNSUPPORTED`, `ORDER_STRATEGY_HANDLE_UNKNOWN`, `ORDER_STRATEGY_CANCEL_INCOMPLETE`, `ORDER_EDIT_STRATEGY_UNSUPPORTED`, `ORDER_TWAP_DURATION_REQUIRED`, `ORDER_TWAP_DURATION_INVALID`, `ORDER_TWAP_NOTIONAL_TOO_SMALL`, `ORDER_SCALE_RANGE_REQUIRED`, `ORDER_SCALE_RANGE_INVALID`, `ORDER_SCALE_COUNT_INVALID`, `ORDER_SCALE_SIZE_TOO_SMALL`, `ORDER_SCALE_NOTIONAL_TOO_SMALL`, `ORDER_CHASE_INTERVAL_INVALID`, `ORDER_CHASE_DURATION_INVALID`, `ORDER_CHASE_LIMIT_REACHED`, `ORDER_CHASE_ABANDONED`, and `ORDER_CHASE_TOUCH_UNAVAILABLE` ([#9832](https://github.com/MetaMask/core/pull/9832))
  - Like `EXCHANGE_ACCOUNT_NOT_FOUND` and the multi-sig codes in 11.0.0, this widens the exported `PerpsErrorCode` union, so consumers that key an exhaustive `Record<PerpsErrorCode, …>` stop compiling until they add an entry for every new code. Both first-party clients do: Mobile's `app/components/UI/Perps/utils/translatePerpsError.ts` and Extension's `ui/components/app/perps/utils/translate-perps-error.ts`.
  - These cover the rejections this package decides for itself: each is a typed code rather than an opaque exchange error, and none of them reaches the venue as a signed request. Most are decided before any request at all. The exceptions are the ladder's `ORDER_SCALE_SIZE_TOO_SMALL` and `ORDER_SCALE_NOTIONAL_TOO_SMALL`, which need the asset's size precision and so follow one read of its metadata, and `ORDER_CHASE_TOUCH_UNAVAILABLE`, which follows the order-book read — all still before anything is signed. A submission the venue itself rejects is not among them: as for an ordinary order, that surfaces through the provider's existing error mapping carrying the venue's own message. `ORDER_STRATEGY_CANCEL_INCOMPLETE` and `ORDER_CHASE_ABANDONED` describe what happened after a request and are not rejections at all.
  - What the non-parameter codes mean: `ORDER_STRATEGY_MARKET_UNSUPPORTED` — a strategy was requested on a market the provider cannot run it on (on HyperLiquid, a HIP-3 sub-exchange). `ORDER_EDIT_STRATEGY_UNSUPPORTED` — `editOrder` cannot modify a strategy placement. `ORDER_STRATEGY_HANDLE_UNKNOWN` — `cancelOrder` was given a strategy handle this provider does not hold. `ORDER_STRATEGY_CANCEL_INCOMPLETE` — a cancel left part of the placement resting, and the handle stays valid for a retry. `ORDER_CHASE_TOUCH_UNAVAILABLE` — the order book had no price on the side a chase must rest at. `ORDER_CHASE_LIMIT_REACHED` — the venue's cap on simultaneous chases is already in use. `ORDER_CHASE_ABANDONED` — the provider was torn down while a chase was being placed.
- Add `CancelOrderParams.orderType`, which selects the cancellation path for a strategy handle: the venue's TWAP cancel action for `twap`, a batch cancel of every child for `scale`, and stopping the session plus cancelling its live order for `chase` ([#9832](https://github.com/MetaMask/core/pull/9832))
  - Omitting it — what every existing caller does — cancels a single resting order exactly as before.
  - A cancel that leaves part of a strategy resting returns `ORDER_STRATEGY_CANCEL_INCOMPLETE` and keeps the handle valid, so the caller can retry with it.
- `editOrder` now rejects a strategy placement with `ORDER_EDIT_STRATEGY_UNSUPPORTED` instead of submitting it as an ordinary order modification ([#9832](https://github.com/MetaMask/core/pull/9832))
  - A strategy placement is not a single resting order, so there is nothing to rewrite: the edit would have gone through as a plain market/limit modification and quietly dropped the TWAP schedule, the ladder, or the chase loop. Cancel by the strategy handle and place again.
- A cancel refused because the order had already filled or been cancelled now completes rather than reporting `ORDER_STRATEGY_CANCEL_INCOMPLETE` ([#9832](https://github.com/MetaMask/core/pull/9832))
  - The venue answers a cancel it cannot match with a rejection, but nothing of that order is resting, which is what the caller asked for. Only a rejection that leaves the order on the book keeps the strategy handle open for a retry.
- Add `OrderResult.childOrderIds`, the exchange ids a strategy placement expanded into ([#9832](https://github.com/MetaMask/core/pull/9832))
  - For a `scale` ladder these stay valid — the rungs are placed once and never replaced — so a consumer that has lost the session-scoped handle can still cancel them through the existing batch cancel.
  - For a `chase` this is only the order resting at placement time. The strategy cancels and re-places as the touch moves, and each replacement's id is held in the session rather than reported here, so the value goes stale on the first re-price; cancel a live chase by its handle.
- Add `OrderParams.twapDuration`, `OrderParams.twapRandomize`, `OrderParams.scaleMinPrice`, `OrderParams.scaleMaxPrice`, `OrderParams.scaleNumOrders`, `OrderParams.chaseIntervalMs`, `OrderParams.chaseMaxDurationMs`, and `OrderParams.chaseMaxRepricings` ([#9832](https://github.com/MetaMask/core/pull/9832))
  - Each field is required by the placement that owns it and rejected on every other one, so a stray field can never be silently dropped. A strategy placement also rejects `price`, `triggerPrice`, `timeInForce`, `clientOrderId`, and attached TP/SL, all of which the strategy decides for itself or cannot express — a TWAP action carries no client id, a scale ladder is many orders where a client id must be unique per order, and a chase replaces its order on every re-price.
  - Invalid parameters are rejected with a typed `PERPS_ERROR_CODES` value, and nothing invalid is ever signed; see the new error codes entry below for the full list and for which few are decided after a read rather than before any request.
- Add `twap`, `scale` and `chase` to `PERPS_EVENT_VALUE.ORDER_TYPE`, which dashboards key on and which `TradingService` emits verbatim ([#9832](https://github.com/MetaMask/core/pull/9832))
- Add the `StrategyOrderType` and `OrdinaryOrderType` types, plus `STRATEGY_ORDER_TYPES`, `isStrategyOrderType`, `SCALE_ORDER_COUNT`, `computeScalePriceLadder`, `splitScaleSizes`, `computeChaseQuotePrice`, `getPriceTick`, `CHASE_ORDER_CONFIG`, and `HYPERLIQUID_TWAP_LIMITS` ([#9832](https://github.com/MetaMask/core/pull/9832))
- Add an optional schema-v2 Terminal market snapshot path with strict identity, freshness, completeness, unit, and payload validation before falling back to HyperLiquid. ([#9815](https://github.com/MetaMask/core/pull/9815))
- Add `PerpsController.getUserDataSnapshot()` to fetch and cache positions, open orders, and account state as one account- and DEX-scoped result. ([#9815](https://github.com/MetaMask/core/pull/9815))
- Add a subscription fee-waiver source to the MetaMask builder fee, wired through the optional `PerpsPlatformDependencies.subscription.getPerpsBenefits()` dependency, along with the `PerpsSubscriptionBenefits`, `PerpsSubscriptionUsage`, `PerpsSubscriptionFeeWaiverStatus`, `PerpsFeeSource`, and `PerpsFeeResolution` types and the `SUBSCRIPTION_BENEFITS_CACHE` constant ([#9857](https://github.com/MetaMask/core/pull/9857))
  - `RewardsIntegrationService.resolveFee()` returns the lowest fee across the default, rewards (VIP and season, already collapsed by `RewardsController`), and subscription sources, together with the winning source and the subscription gate outcome. The subscription source contributes `0` bips only when the eligibility gate — `status=active`, `perpsFeeWaiver` entitled, `usage=available`, not exhausted — passes on the cached benefits snapshot.
  - `RewardsIntegrationService.resolveFee()` and `getSubscriptionFeeWaiverStatus()` are pure cache consumers and never start a subscription request on the order-signing path. `PerpsController.calculateFees()` owns preview hydration through `refreshSubscriptionBenefits()`. A snapshot older than `SUBSCRIPTION_BENEFITS_CACHE.MaxStaleMs` can no longer grant the waiver, and a failed or unreachable refresh falls back to the next-lowest source instead of erroring or over-granting.
  - Refreshes are throttled on the last read _attempt_ rather than the last success, so a benefits outage retries at most once per `FreshMs` window instead of once per preview.
  - `PerpsController.invalidateSubscriptionBenefits()` (also exposed as the `PerpsController:invalidateSubscriptionBenefits` messenger action) drops the cached snapshot. Call it on sign-out or a profile switch: the snapshot carries no profile identity, so without it the previous profile's benefits keep answering until the next successful refresh. A read already in flight when it is called is discarded rather than written back, so it cannot repopulate the cache for the previous identity.
  - Clients that do not wire `subscription` are unaffected: the resolver keeps returning the rewards or default fee.
- Add `FeeCalculationResult.subscription`, surfacing the subscription waiver's `eligible`, `reason`, and `remainingNotionalUsd` on `PerpsController.calculateFees()` from the same cached benefits snapshot ([#9857](https://github.com/MetaMask/core/pull/9857))
  - The preview refreshes the benefits cache when needed, but does not adjust the quoted fee rates or mutate the notional cap. The field is omitted entirely when no `subscription` dependency is wired.

### Changed

- `RewardsIntegrationService.calculateUserFeeDiscount()` now returns the unified resolver's winning discount instead of the rewards discount alone, while preserving `undefined` when no source has resolved. TradingService passes the full `PerpsFeeResolution` to providers, isolates it across concurrent operations, and applies it to flip orders. HyperLiquid uses the configured subscription builder only after account-scoped approval through `PerpsController.approveSubscriptionBuilderFee()`; otherwise it uses the ordinary builder at the standard fee ([#9857](https://github.com/MetaMask/core/pull/9857))
- `getTriggerExecution` now reports `'limit'` for `scale` and `chase`, which rest limit orders on the book without carrying an `OrderParams.price`, and `'market'` for `twap`, whose suborders cross it ([#9832](https://github.com/MetaMask/core/pull/9832))
  - This is what decides the fee tier and the max order value, so a scale ladder and a chase are no longer quoted at the taker rate or held to the tighter market-order cap. `calculateFees` additionally quotes `chase` at the maker rate regardless of `isMaker`, because a post-only order can only fill as a maker.
  - `isLimitExecutionOrderType` is unchanged: it answers the narrower question of whether `OrderParams.price` carries a real limit price, which for a strategy placement it does not.
- `TriggerOrderType` is now spelled out as `'stop_market' | 'stop_limit' | 'take_profit_market' | 'take_profit_limit'` instead of being derived as `Exclude<OrderType, 'market' | 'limit'>` ([#9832](https://github.com/MetaMask/core/pull/9832))
  - The resolved type is unchanged for existing consumers. Deriving it meant that any order type added to `OrderType` that was neither `market` nor `limit` was pulled into the trigger union automatically and started demanding a trigger price it had no concept of.
- Reuse provider DEX discovery for subscriptions, and start account preloading independently from market preloading to reduce cold-start blocking. ([#9815](https://github.com/MetaMask/core/pull/9815))
- Require a selected EVM address and the current Hyperliquid network/HIP-3/DEX identity before returning cached account data; legacy or mismatched entries now fail closed and refresh. ([#9815](https://github.com/MetaMask/core/pull/9815))

### Fixed

- Prevent `CLIENT_NOT_INITIALIZED` errors during cold-start and reconnection by awaiting in-flight initialization in trading action methods (`placeOrder`, `editOrder`, `cancelOrder`, `closePosition`, `deposit`, `withdraw`, etc.) ([#9032](https://github.com/MetaMask/core/pull/9032))
- Fix compound error string (`CLIENT_NOT_INITIALIZED: <reason>`) breaking i18n translation lookup — now always throws the plain `CLIENT_NOT_INITIALIZED` code ([#9032](https://github.com/MetaMask/core/pull/9032))
- Recreate all four SDK clients (including `ExchangeClient` and HTTP `InfoClient`) during WebSocket reconnection so `isInitialized()` returns `true` after reconnect ([#9032](https://github.com/MetaMask/core/pull/9032))
- Bring the HyperLiquid SDK clients up before the provider's first asset-metadata read, so a trading action taken during cold start or after a disconnect waits for the clients instead of failing with `CLIENT_NOT_INITIALIZED` ([#9865](https://github.com/MetaMask/core/pull/9865))
  - `placeOrder` resolves asset info before it ensures trading readiness, so waiting for controller initialization alone was not enough: the metadata read still hit an uninitialized `InfoClient` and the order failed. Warm reads are unaffected — the cached path returns before the client check.
- Publish WebSocket-backed SDK clients only after reconnection succeeds, while keeping HTTP-backed metadata and trading clients available during retries ([#9868](https://github.com/MetaMask/core/pull/9868))

## [11.0.0]

### Added

- **BREAKING:** Add trigger placement order types to `OrderType`: `stop_market`, `stop_limit`, `take_profit_market`, and `take_profit_limit`, placeable through `placeOrder` alongside the existing `market` and `limit` types ([#9674](https://github.com/MetaMask/core/pull/9674))
  - `OrderType` is a wider union, so any consumer signature that narrows it back to `'market' | 'limit'` no longer accepts a value typed `OrderType` — including anything fed from `OrderFormState.type` or `selectPendingTradeConfiguration`. Mobile has six such signatures (`usePerpsOrderFees`, `usePerpsTPSLForm`, `PerpsLeverageBottomSheet`, `usePerpsClosePosition`, the `PerpsTPSL` route params in `types/navigation.ts`, and `determineMakerStatus` in `utils/orderUtils.ts`); they must widen to `OrderType` (or narrow explicitly at the call site) in the client update that adopts this release.
  - `OrderParams.triggerPrice` sets the price at which the resting order activates. It is required for the four trigger types and rejected for `market`/`limit` orders, so a stray trigger price can never be silently dropped.
  - `*_limit` types execute at `OrderParams.price` once triggered; `*_market` types execute as market orders, with a limit price derived from the trigger price and capped by `OrderParams.maxSlippageBps`, falling back to `ORDER_SLIPPAGE_CONFIG.DefaultTpslSlippageBps` when the caller does not set a tolerance.
  - The params model stays provider-agnostic: no protocol vocabulary (HyperLiquid's `tpsl`, `triggerPx`, `isMarket`) appears in `OrderParams`, so a second provider can map the same fields.
- Add partial (quantity-scoped) TP/SL via `OrderParams.takeProfitSize` / `OrderParams.stopLossSize` and `UpdatePositionTPSLParams.takeProfitSize` / `UpdatePositionTPSLParams.stopLossSize`; omitting a size keeps the previous whole-order/whole-position behavior ([#9674](https://github.com/MetaMask/core/pull/9674))
  - On HyperLiquid, a size cannot be expressed under `positionTpsl` grouping, so `updatePositionTPSL` submits partial TP/SL as standalone reduce-only trigger orders with `na` grouping and explicit sizes. In both the partial and whole-position paths the pre-cancel sweep clears previously placed standalone reduce-only triggers for the symbol so repeated calls stay idempotent, but never a TP/SL child of another pending order. Note that this includes standalone triggers the caller placed independently through `placeOrder` (for example a manual reduce-only stop on the same market), which are cancelled as part of the replace.
- Add `Position.takeProfitOrders` and `Position.stopLossOrders` (`PositionTriggerOrder[]`), the complete view of the trigger orders attached to a position — including partial ones, which the scalar `takeProfitPrice`/`stopLossPrice` fields cannot represent. Each entry carries `orderId`, `direction`, `orderType`, `triggerPrice`, `size` (resolved to the position size when the protocol encodes "whole position"), `isPartial`, and `reduceOnly` ([#9674](https://github.com/MetaMask/core/pull/9674))
  - `direction` (`'stop' | 'take_profit'`) is always present and is what sorts a trigger into one array or the other. `orderType` is optional: HyperLiquid sometimes reports a bare `Trigger`, naming neither direction nor execution, and while the direction is recoverable from the trigger price against the entry, the execution mode is not — so it is left unstated rather than guessed. Such an order is still reported, in both the arrays and the counts derived from them.
  - A trigger sitting exactly at the entry price is classified as a stop on both sides, matching the legacy price fallback the scalar `takeProfitPrice`/`stopLossPrice` fields use, so the arrays and the scalars cannot disagree about the same order.
- Add `Order.triggerOrderType`, the normalized placement type of an open trigger order, so open-orders state round-trips the placement type alongside the existing `triggerPrice`, `reduceOnly`, and size fields ([#9674](https://github.com/MetaMask/core/pull/9674))
- Add `OrderParams.tpslLinkage` (`'none' | 'order' | 'position'`), a provider-agnostic way to say how an attached TP/SL is linked — to this order, to the resulting position, or absent — replacing the HyperLiquid-shaped `grouping` without removing it ([#9674](https://github.com/MetaMask/core/pull/9674))
  - `grouping` (`'na' | 'normalTpsl' | 'positionTpsl'`) is deprecated but still honoured for `'normalTpsl'`, so those callers keep working. `tpslLinkage` takes precedence; supplying both with different meanings is rejected with the new `ORDER_TPSL_LINKAGE_CONFLICT` error rather than silently resolved. `'positionTpsl'` is no longer accepted on `placeOrder` at all, and `'na'` is no longer accepted when the order carries an attached TP/SL — see the breaking entry under Changed.
  - `adaptTpslLinkageToGrouping` maps the linkage onto HyperLiquid's grouping inside the adapter layer, keeping protocol wording out of `OrderParams`.
- Add the `TriggerOrderType`, `OrderExecution`, `TriggerDirection`, `TpslLinkage`, and `PositionTriggerOrder` types ([#9674](https://github.com/MetaMask/core/pull/9674))
- Add order-type helpers `TRIGGER_ORDER_TYPES`, `isTriggerOrderType`, `isLimitExecutionOrderType`, `getTriggerExecution`, `getTriggerDirection`, `buildTriggerOrderType`, and `buildPositionTriggerOrderFromOrder`, plus the HyperLiquid mappers `adaptTriggerOrderTypeFromSDK` and `adaptPositionTriggerOrderFromSDK` ([#9674](https://github.com/MetaMask/core/pull/9674))
- Add an executable proof of the advanced order-type contract under `tests/`: a case matrix shared by a Jest guard (`tests/src/e2e/advanced-orders.contract.test.ts`, simulated, runs in CI) and a script (`tests/e2e/advanced-orders.e2e.ts`) that replays it against HyperLiquid testnet. The matrix also probes the venue behaviours the controller's refusals rest on — that a `positionTpsl` batch containing a plain order is rejected, that a zero `triggerPx` or zero cap price is rejected, that a zero-size trigger is read as whole-position, and that `na`-grouped children outlive a cancelled parent — so each guard is justified by observed behaviour rather than assumption ([#9674](https://github.com/MetaMask/core/pull/9674))
- Add order validation error codes `ORDER_TRIGGER_PRICE_REQUIRED`, `ORDER_TRIGGER_PRICE_POSITIVE`, `ORDER_TRIGGER_PRICE_NOT_SUPPORTED`, `ORDER_TRIGGER_TPSL_UNSUPPORTED`, `ORDER_TPSL_SIZE_INVALID`, `ORDER_EDIT_TRIGGER_UNSUPPORTED`, `ORDER_EDIT_ORDER_UNVERIFIABLE`, `ORDER_TPSL_LINKAGE_CONFLICT`, `ORDER_TPSL_POSITION_LINKAGE_UNSUPPORTED`, `ORDER_TPSL_LINKAGE_REQUIRED`, and `ORDER_TIME_IN_FORCE_NOT_SUPPORTED` ([#9674](https://github.com/MetaMask/core/pull/9674))
- Add `floorToSizeDecimals(size, szDecimals)` (exported from `@metamask/perps-controller/utils/*`), which rounds an order size down onto an asset's size grid, snapping values that floating-point error leaves just below a grid point. The result is never greater than the input: a value genuinely below a grid point is truncated rather than snapped up ([#9719](https://github.com/MetaMask/core/pull/9719))
- **BREAKING:** Add `EXCHANGE_ACCOUNT_NOT_FOUND` to `PERPS_ERROR_CODES`, returned by `HyperLiquidProvider.placeOrder` when the wallet has no HyperLiquid account yet (TAT-3343) ([#9709](https://github.com/MetaMask/core/pull/9709))
  - This widens the exported `PerpsErrorCode` union, so consumers that key an exhaustive `Record<PerpsErrorCode, …>` stop compiling until they add an entry for the new code. Both first-party clients do: Mobile's `app/components/UI/Perps/utils/translatePerpsError.ts` and Extension's `ui/components/app/perps/utils/translate-perps-error.ts`.
  - To migrate: add a translation entry for `EXCHANGE_ACCOUNT_NOT_FOUND`. It signals that the wallet has no HyperLiquid account yet, so the message should direct the user to fund the account before trading.
- **BREAKING:** Add `EXCHANGE_MULTI_SIG_REQUIRED` and `EXCHANGE_INVALID_NONCE` to `PERPS_ERROR_CODES` for HyperLiquid exchange rejections that previously surfaced as raw `"multi-sig required"` / `"invalid nonce"` strings (TAT-3633) ([#9750](https://github.com/MetaMask/core/pull/9750))
  - Like `EXCHANGE_ACCOUNT_NOT_FOUND` above, this widens the exported `PerpsErrorCode` union, so consumers that key an exhaustive `Record<PerpsErrorCode, …>` stop compiling until they add entries for both new codes — including Mobile's `app/components/UI/Perps/utils/translatePerpsError.ts` and Extension's `ui/components/app/perps/utils/translate-perps-error.ts`.
  - To migrate: add translation entries for both codes before bumping. `EXCHANGE_MULTI_SIG_REQUIRED` means the account requires a multi-sig wrapper for exchange writes; `EXCHANGE_INVALID_NONCE` means the action nonce was stale or reused and the request should be retried.
- Add `isHyperLiquidMultiSigRequiredError(error)` (exported from `@metamask/perps-controller/utils/*`), which classifies HyperLiquid's `Multi-sig required` rejection — matching the hyphenated spelling observed in the wild and the unhyphenated variant defensively (TAT-3214) ([#9769](https://github.com/MetaMask/core/pull/9769))

### Changed

- Bump `@metamask/account-tree-controller` from `^7.5.5` to `^7.6.0` ([#9779](https://github.com/MetaMask/core/pull/9779))
- Bump `@metamask/network-controller` from `^35.0.0` to `^35.0.1` ([#9758](https://github.com/MetaMask/core/pull/9758))
- **BREAKING:** `placeOrder` now rejects `OrderParams.grouping: 'positionTpsl'` (and the equivalent `tpslLinkage: 'position'`) with `ORDER_TPSL_POSITION_LINKAGE_UNSUPPORTED`, where it was previously accepted and passed through to the exchange ([#9674](https://github.com/MetaMask/core/pull/9674))
  - The rejection is not new behaviour so much as an earlier, clearer one: HyperLiquid requires every order in a `positionTpsl` batch to be a trigger, and the parent being placed is an ordinary market or limit order, so the venue rejected the whole batch. This was confirmed against HyperLiquid testnet rather than assumed. A caller that previously sent this combination did not get position-bound TP/SL; it got a failed submission, further from the call site and without a typed error.
  - To bind TP/SL to the position, call `updatePositionTPSL` once the parent has filled — a position must exist before anything can be bound to it. To attach TP/SL to the order itself, use `tpslLinkage: 'order'` (legacy `grouping: 'normalTpsl'`), which is unchanged.
  - `grouping: 'na'` with an attached TP/SL is rejected on the same grounds with `ORDER_TPSL_LINKAGE_REQUIRED`: it submits the children bound to nothing, so an unfilled parent leaves orphan reduce-only triggers that fire against whatever position happens to exist.
- `validateOrderParams` accepts the new placement fields (`triggerPrice`, `takeProfitPrice`, `stopLossPrice`, `takeProfitSize`, `stopLossSize`) and enforces them: trigger types need a positive trigger price, `*_limit` types need a limit price, `market`/`limit` orders reject a trigger price, a trigger placement cannot carry attached TP/SL, and a partial TP/SL size must be positive, no larger than the order size, and paired with its price ([#9674](https://github.com/MetaMask/core/pull/9674))
- `getMaxOrderValue`, `calculateOrderPriceAndSize`, `buildOrdersArray`, and `FeeCalculationParams` accept the full `OrderType` union; trigger types follow their execution mode (`*_limit` is treated as a limit order, `*_market` as a market order) for order-value limits and fee tiers ([#9674](https://github.com/MetaMask/core/pull/9674))
- `validateOrder` falls back to the trigger price when validating the notional of a market-executing trigger order that has no current or limit price ([#9674](https://github.com/MetaMask/core/pull/9674))
- `editOrder` rejects modifying a resting order into a trigger placement with `ORDER_EDIT_TRIGGER_UNSUPPORTED` instead of dropping the trigger, since HyperLiquid's `modify` rebuilds the order as a plain limit/market order ([#9674](https://github.com/MetaMask/core/pull/9674))
  - The resting side of the edit is verified too, and fails closed: when the WebSocket order cache cannot confirm the order's placement type, `editOrder` queries `frontendOpenOrders` and rejects with `ORDER_EDIT_TRIGGER_UNSUPPORTED` for a resting trigger, or `ORDER_EDIT_ORDER_UNVERIFIABLE` when the order is no longer listed. Previously an unverifiable order was edited anyway, which could rebuild a protective stop as a plain order and report success. Both refusals happen before the trading setup that may prompt for a signature and write builder-fee and referral approvals, so a refused edit costs the caller nothing.
- `validateOrderParams` rejects position linkage on an order placement (`tpslLinkage: 'position'` or `grouping: 'positionTpsl'`) with `ORDER_TPSL_POSITION_LINKAGE_UNSUPPORTED`, whether or not a TP/SL is attached; every order in a `positionTpsl` batch must be a trigger order, and no order placement produces one — with an attached TP/SL the batch carries the ordinary parent order, and without one it is that parent alone, so HyperLiquid rejected both. Use `updatePositionTPSL` on the position instead ([#9674](https://github.com/MetaMask/core/pull/9674))
- `validateOrderParams` also rejects an attached TP/SL with no linkage (`tpslLinkage: 'none'` or `grouping: 'na'` alongside `takeProfitPrice`/`stopLossPrice`) with `ORDER_TPSL_LINKAGE_REQUIRED`; `na` grouping submits the TP/SL as standalone triggers bound to neither the parent order nor the position, so an unfilled parent left them behind as orphan reduce-only triggers ([#9674](https://github.com/MetaMask/core/pull/9674))
- `adaptOrderToSDK` now throws where it previously never threw: `ORDER_TRIGGER_PRICE_REQUIRED` when a trigger placement has no trigger price, and `ORDER_TIME_IN_FORCE_NOT_SUPPORTED` when a market order or trigger placement carries a time in force ([#9674](https://github.com/MetaMask/core/pull/9674))
- `PERPS_EVENT_VALUE.ORDER_TYPE` lists the four trigger placement types, which `TradingService` emits verbatim in the `order_type` analytics property ([#9674](https://github.com/MetaMask/core/pull/9674))
- `Order.parentOrderId` is now populated for real TP/SL child orders on the WebSocket order stream (previously only ever set by clients for synthetic display rows), which is what lets position state tell a position's own triggers apart from another order's ([#9674](https://github.com/MetaMask/core/pull/9674))
- Bump `@metamask/superstruct` from `^3.1.0` to `^3.4.1` ([#9754](https://github.com/MetaMask/core/pull/9754))

### Fixed

- Hydrate trading readiness before coin validation in `HyperLiquidProvider.cancelOrder`, so a cold start with an empty prefetch asset map self-heals instead of returning `ORDER_UNKNOWN_COIN` for valid markets (TAT-3633) ([#9750](https://github.com/MetaMask/core/pull/9750))
- Map HyperLiquid `"multi-sig required"` and `"invalid nonce"` exchange rejections to `EXCHANGE_MULTI_SIG_REQUIRED` and `EXCHANGE_INVALID_NONCE` across `placeOrder`, `cancelOrder`, and `cancelOrders`, attaching cached abstraction mode to account-mode error log context (TAT-3633) ([#9750](https://github.com/MetaMask/core/pull/9750))
  - `cancelOrder` now reads the per-status error HyperLiquid returns when it rejects a cancel without throwing, so `CancelOrderResult.error` carries the mapped code instead of the generic `'Order cancellation failed'` string. That generic string is still returned when the status entry carries no error text.
  - `cancelOrders` maps both thrown batch failures and per-status rejections the same way, so `CancelOrdersResult.results[].error` carries a `PerpsErrorCode` rather than the raw exchange message for recognized rejections.
- **BREAKING:** `OrderParams.timeInForce` now controls the HyperLiquid time-in-force for plain limit orders instead of being ignored; `GTC`, `IOC`, and post-only `ALO` map to their corresponding SDK values ([#9674](https://github.com/MetaMask/core/pull/9674))
  - Order shapes that cannot carry a time in force — market orders and trigger placements, whose execution is decided when they fire — now reject it with `ORDER_TIME_IN_FORCE_NOT_SUPPORTED`, where previously the field was accepted and ignored for every order type. Callers passing `timeInForce` on anything other than a `limit` order must drop it.
  - The rejection happens in `validateOrderParams`, before `placeOrder` changes leverage on-chain or moves margin to a HIP-3 DEX, so a rejected order leaves no side effects behind.
- Streamed `takeProfitCount` / `stopLossCount` can no longer disagree with the arrays they summarize. A symbol whose triggers produced no array entry fell back to the legacy count, so a position could report a count of 1 beside an empty array — a state no subscriber can render ([#9674](https://github.com/MetaMask/core/pull/9674))
- `getPositions` now populates `takeProfitCount` / `stopLossCount` on the REST path, which previously always reported `0` there while the WebSocket path counted them. Both counts and the new trigger arrays use one definition on both transports: reduce-only triggers on the market that are not a child of another pending order, de-duplicated by order ID. The WebSocket path derives its counts from the same arrays, so a standalone or partial trigger is counted identically on both transports; orders whose placement type HyperLiquid does not name (its ambiguous `Trigger`) are absent from both, where the legacy WebSocket count included them. The legacy scalar `takeProfitPrice` / `stopLossPrice` fields keep their previous behaviour and may still reflect a pending order's TP/SL child, so they can disagree with the arrays and counts; this is documented on the `Position` fields ([#9674](https://github.com/MetaMask/core/pull/9674))
- `updatePositionTPSL` now cancels standalone reduce-only triggers left by an earlier partial update when replacing whole-position TP/SL, where previously those leftovers survived the replace and could fire beside the new position-bound orders ([#9674](https://github.com/MetaMask/core/pull/9674))
- `editOrder` no longer reports the edited order's ID back as `OrderResult.orderId`. HyperLiquid does not edit in place: it cancels the target and rests a replacement under a new order ID, which the SDK's modify response does not carry, so the returned ID named an order the venue had already cancelled ([#9674](https://github.com/MetaMask/core/pull/9674))
  - The replacement is now resolved from the open orders read after the modify, and is returned only when exactly one newly-rested order carries the submitted market, side and size. Novelty is judged against a snapshot taken before the modify, so an order that was already resting with the same attributes cannot be mistaken for the replacement.
  - When the replacement cannot be identified unambiguously — a market edit that filled rather than rested, a read that has not yet caught up, or more than one candidate — the result stays successful and the optional `orderId` is omitted rather than reporting an ID that may be wrong. Callers reading `orderId` after an edit must handle it being absent.
- A partial TP/SL size that rounds away at the asset's precision (for example `0.0004` against `szDecimals: 3`) is now rejected with `ORDER_TPSL_SIZE_INVALID` in both `placeOrder` and `updatePositionTPSL`. Validation only saw the requested size, so such a size passed and was then submitted as `'0'` — which HyperLiquid reads as covering the whole position, silently turning a partial TP/SL into a full close ([#9674](https://github.com/MetaMask/core/pull/9674))
  - The check runs before either method takes a side effect, so a rejected update leaves the account as it found it: `updatePositionTPSL` rejects before its pre-cancel sweep, so the position keeps the triggers it already had, and `placeOrder` rejects before signing prompts, the leverage change, and any HIP-3 margin transfer.
- A price that rounds away at the asset's precision is rejected the same way, and at the same point, as a size that does. An asset quotes to `DECIMAL_PRECISION_CONFIG.MaxPriceDecimals - szDecimals` places, so a positive price below that tick was formatted to `'0'` and submitted as a zero `triggerPx`, which the SDK rejects — previously only after `placeOrder` had completed trading setup, the leverage change, and any HIP-3 margin handling. `OrderParams.triggerPrice` is rejected with `ORDER_TRIGGER_PRICE_POSITIVE`; an attached or position `takeProfitPrice` / `stopLossPrice` with `ORDER_PRICE_POSITIVE` ([#9674](https://github.com/MetaMask/core/pull/9674))
- `updatePositionTPSL` now runs its trading setup — the step that can prompt a hardware wallet and write the referral and builder-fee approvals — only after every validation has passed, where previously it ran first. A rejected update (invalid partial size, a size missing its price, a size that rounds away) no longer leaves those writes behind ([#9674](https://github.com/MetaMask/core/pull/9674))
- `adaptOrderToSDK` derives the slippage cap price for `stop_market` / `take_profit_market` orders from the trigger price when the caller supplies none, instead of emitting `p: '0'`, which the SDK rejects before the request is made ([#9674](https://github.com/MetaMask/core/pull/9674))
  - The cap follows the order's own `maxSlippageBps` (or the deprecated decimal `slippage`), falling back to `ORDER_SLIPPAGE_CONFIG.DefaultTpslSlippageBps` only when neither is set, so the same order priced through this helper and through `placeOrder` gets the same execution bound.
- Streamed positions now emit when a standalone or partial trigger order is placed or cancelled: the position change hash covers `takeProfitOrders` / `stopLossOrders`, where previously such a change altered neither the scalar TP/SL fields nor the counts and so was never delivered to position subscribers ([#9674](https://github.com/MetaMask/core/pull/9674))
- `Position.takeProfitOrders` / `stopLossOrders` re-resolve a position-bound trigger's size against the current position instead of reporting the size it was resolved to when the order was first adapted. A position-bound TP/SL covers whatever the position is, so after the position was resized the entry reported a stale size — and, when the position had grown, wrongly reported `isPartial: true` for a trigger that still covered the whole position ([#9674](https://github.com/MetaMask/core/pull/9674))
  - That hash covers each trigger's placement type too, so a trigger modified in place from market to limit execution — keeping its order ID, trigger price, and size — is delivered rather than leaving subscribers on stale execution semantics.
- `Order.orderType` now reports how a trigger order executes rather than always reporting `limit`: HyperLiquid sets `limitPx` on trigger orders as a slippage cap, so a `Stop Market`/`Take Profit Market` order was previously read back as a limit order ([#9674](https://github.com/MetaMask/core/pull/9674))
- Stop `closePosition` from submitting reduce-only orders that HyperLiquid rejects with "Reduce only order would increase position" ([#9719](https://github.com/MetaMask/core/pull/9719))
  - The position snapshot callers pass (to avoid a `getPositions()` REST call) is now re-validated against the freshest WebSocket position cache, so the order side and size follow the live position instead of a snapshot that a concurrent TP/SL fill, liquidation, or repeated close has already invalidated. No additional network request is made when the cache covers the symbol's DEX: a missing entry there means the position is already closed, so the close now fails fast with `No position found for <symbol>` instead of submitting a doomed order. When the cache does not cover that DEX — a HIP-3 DEX whose subscription has not published this session — the absence proves nothing, so a single `clearinghouseState` request for that DEX alone supplies live data, which keeps the outcome attributable to the symbol's own DEX: if the DEX answers without this symbol — including when it reports no positions at all — the position is genuinely closed and the close fails with `No position found for <symbol>`; only if that request fails does the caller's snapshot stand, since a failed lookup proves nothing and must not block a position that is open and closable. `HyperLiquidSubscriptionService` exposes the new `getCachedPositionsForDex(dexName)` method this uses, which returns that DEX's own cached positions rather than the cross-DEX aggregate: the aggregate is only rebuilt once every expected DEX has published, so after a WebSocket reconnect it can sit frozen at pre-reconnect contents while the per-DEX slices keep updating.
  - A caller-supplied close size is clamped to the live position size, and that clamp is binding: for a partial close the `usdAmount` clients also send can no longer recompute the size above it. A close size that is supplied but not a positive number (e.g. `'0'` or `'abc'`) now fails with `ORDER_SIZE_POSITIVE`; only an omitted or empty `size` means "close 100%".
  - The batch `closePositions` path also rounds each reduce-only size down onto the asset's size grid, instead of letting `formatHyperLiquidSize`'s half-up rounding push it above the position. A position smaller than one size increment is skipped rather than submitted as a zero-size order, and the remaining positions still close. Each skipped position is reported in `results` with `success: false` and `error: ORDER_SIZE_POSITIVE` and counted in `failureCount`, so a caller cannot read "closed everything" from a batch that left one open. `results` keeps the order of the requested positions, so a consumer correlating results to positions by index is unaffected by a skip.
  - A close that covers the whole position — no `size`, or a `size` that reaches (or was clamped to) the position size — now submits exactly the live position size. The `usdAmount` clients send for slippage protection is no longer forwarded for such a close, because `placeOrder` treats it as the source of truth and would recompute the size from it, discarding the clamp and rounding the size up. Genuine partial closes still use `usdAmount`. As a result, a close of the entire position requested via an explicit `size` is now treated as a full close for validation too, so it skips the USD/$10-minimum check as an omitted `size` already did. The `priceAtCalculation` staleness check is unaffected: `calculateFinalPositionSize` now runs it whenever a caller supplies that field, rather than only inside its `usdAmount` branch, so a full close that drifted past `maxSlippageBps` is still rejected with "Price moved too much" even though its size no longer comes from `usdAmount`.
  - `placeOrder` no longer retries **any** reduce-only order that the exchange rejected for the $10 minimum order value with a 1.5% larger size; the minimum-value error is surfaced instead. This covers reduce-only limit and TP/SL orders submitted directly through `placeOrder`, not just closes. **It is a behaviour change for partial closes**, which previously recovered from that rejection by closing ~1.5% more than requested: a reduce-only order can no longer grow past the position (full close) or past the size the caller asked to close (partial close), so the retry could only be rejected again or resubmit an identical order.
  - `calculateFinalPositionSize` throws `ORDER_SIZE_POSITIVE` when a `reduceOnly` call supplies a `size` that is not a positive number, in both its `usdAmount` and legacy-size branches, instead of capping the USD-derived size to that value or passing it through to be formatted as a zero or negative size.
  - `calculateFinalPositionSize` accepts an optional `reduceOnly` flag. When set, the size is rounded down onto the asset's size grid and the "add one increment to meet the requested USD" adjustment is skipped, so a reduce-only size can never round up past the position. If rounding down leaves a size of `0` (the order is worth less than one size increment), it throws `ORDER_SIZE_POSITIVE` rather than submitting a zero-size order. **This is a behaviour change for a reduce-only close between half an increment and one full increment**: `formatHyperLiquidSize` uses `toFixed`, which rounds half-up, so such a close previously succeeded by closing one whole increment and now fails client-side instead. It is most visible on coarse-grid (low `szDecimals`) assets, and reachable from any partial close that omits `usdAmount` — Mobile limit partial closes do (`usePerpsClosePosition` sends `usdAmount: undefined` for limit orders).
- Map HyperLiquid's `"User or API Wallet 0x... does not exist."` order rejection to `PERPS_ERROR_CODES.EXCHANGE_ACCOUNT_NOT_FOUND` instead of returning the raw exchange message as `OrderResult.error`, so clients can render an actionable "fund your account" message (TAT-3343) ([#9709](https://github.com/MetaMask/core/pull/9709))
- Stop reporting the `"User or API Wallet 0x... does not exist."` order rejection to the error logger; it is an expected pre-account state, matching the handling already applied to the other user-scoped HyperLiquid exchange writes (TAT-3343) ([#9709](https://github.com/MetaMask/core/pull/9709))
- Size the max order amount off the price a resting limit order is submitted at, fixing `order 0: insufficient margin to place order` rejections on max-size limit orders resting above the market price ([#9694](https://github.com/MetaMask/core/pull/9694))
  - `getMaxAllowedAmount` derived the maximum from the market price, but HyperLiquid reserves initial margin for a resting order against the price that order is submitted at. A max-size limit order resting above the market price - typically a sell - therefore reserved more margin than the account had and the exchange rejected it.
  - `getMaxAllowedAmount` now accepts optional `orderType` and `limitPrice` params. When a limit order rests above the market price the maximum is scaled by `limitPrice / marketPrice`; orders at or below the market price, and market orders, are unchanged. Both params are optional, so existing callers keep the previous behavior.
- Skip the unified-account migration for HyperLiquid multi-sig accounts, fixing the `ApiRequestError: Multi-sig required` error raised on every Perps entry for such an account (TAT-3214) ([#9769](https://github.com/MetaMask/core/pull/9769))
  - HyperLiquid rejects every single-signer exchange write for an account converted to multi-sig, so the silent `agentSetAbstraction` (and user-signed `userSetAbstraction`) migration could never succeed. `HyperLiquidProvider` now reads `userToMultiSigSigners` immediately before the migration write and, for a multi-sig account, skips it, emits the `Perp Account Setup` event with `status: not_applicable` / `error_message: multi_sig_account`, and records `{ attempted: true, enabled: false }` in the trading-readiness cache so the attempt is not repeated. The signer lookup only runs when a migration write would otherwise be made, so accounts already on `unifiedAccount` / `portfolioMargin` and deferred `dexAbstraction` accounts are unaffected.
  - The same rejection is now classified in the migration's error handler, covering the case where the account is converted between the lookup and the write, so it is no longer reported to the error logger as a failed setup.
  - Unified account mode stays off for these accounts; HIP-3 collateral continues to be handled by the existing programmatic transfer fallback.

## [10.0.0]

### Added

- Add `AggregatedOrderBookConnection` service (with the `processAggregatedOrderBook` helper and the `OrderBookConnectionStatus`, `SubscribeAggregatedOrderBookParams`, and `AggregatedOrderBookConnectionOptions` types) for managing a dedicated, reference-counted aggregated order book subscription ([#9549](https://github.com/MetaMask/core/pull/9549))
- Add `BOTTOM_NAV_BAR` to `PERPS_EVENT_VALUE.SOURCE` for bottom navigation bar analytics attribution ([#9551](https://github.com/MetaMask/core/pull/9551))

### Changed

- Bump `@metamask/transaction-controller` from `^69.1.0` to `^69.3.0` ([#9589](https://github.com/MetaMask/core/pull/9589), [#9593](https://github.com/MetaMask/core/pull/9593), [#9693](https://github.com/MetaMask/core/pull/9693))
- Gate HIP-3 markets to USDC collateral only, following HyperLiquid's USDH sunset (TAT-3304) ([#9530](https://github.com/MetaMask/core/pull/9530))
  - Market discovery (`getMarkets`) now filters a HIP-3 DEX out entirely when its collateral token positively resolves to something other than USDC, so such a market can never be surfaced to trade, even via an allowlist entry naming the DEX.
  - `getMarketDataWithPrices` applies the same check before merging each HIP-3 DEX's results (both the initial fetch and the empty-universe retry), and before caching the snapshot used for stale fallbacks, so a non-USDC-collateral HIP-3 DEX can no longer appear in overview data (fresh or stale) while order placement rejects it.
  - Placing an order on a non-USDC-collateral HIP-3 DEX now fails immediately with a new `UNSUPPORTED_COLLATERAL` error code instead of attempting the previous USDC→USDH auto-swap path.
  - The collateral check fails closed: it only treats a DEX as USDC-collateral when the collateral token positively resolves to USDC against spot metadata, so missing or stale metadata never lets a non-USDC-collateral DEX through.
  - Removed the now-unreachable USDH auto-swap machinery this replaces (spot USDH/USDC balance lookups, the USDC→USDH spot swap, and the auto-swap orchestration).
- Subscribe to HyperLiquid's `fastAssetCtxs` WebSocket feed for mark/mid price updates, replacing `assetCtxs` as the latency-sensitive price source now that HyperLiquid has slowed the public `assetCtxs` feed cadence ([#9530](https://github.com/MetaMask/core/pull/9530))
  - `assetCtxs` continues to populate funding, open interest, volume, and oracle price data, and no longer writes prices for any symbol `fastAssetCtxs` covers, so a slower `assetCtxs` batch tick can't overwrite a fresher `fastAssetCtxs` price; it remains the price source only for symbols outside `fastAssetCtxs`' coverage (e.g. HIP-3 DEX markets).
  - `fastAssetCtxs` is a single global subscription (the HyperLiquid SDK exposes no per-DEX variant): the first message is a full snapshot keyed by coin, and later messages contain diffs for only the coins that changed. A coin is only marked as covered by `fastAssetCtxs` (deferring `assetCtxs`) once a usable price has actually been received for it; every coin with a usable price is cached regardless of whether it currently has a subscriber, so a later subscriber gets an immediate baseline, while notifications remain scoped to coins with an active subscriber.
  - Established alongside the global `allMids` subscription, restored together on WebSocket reconnect, and torn down on `clearAll()`. Subscribe attempts use the same 3-attempt/500ms-backoff retry as `assetCtxs` for transient SDK errors.

### Removed

- **BREAKING:** Remove the `USDH_CONFIG` export, following HyperLiquid's USDH sunset (TAT-3304) ([#9530](https://github.com/MetaMask/core/pull/9530))
  - This constant configured the now-removed USDC→USDH auto-swap path; consumers importing it should remove the reference, as USDH-collateral HIP-3 DEXs are no longer supported (see the collateral gating change above).

### Fixed

- Scope `#notifyAllPriceSubscribers` to the symbols that actually changed, instead of always fanning out to every price subscriber ([#9530](https://github.com/MetaMask/core/pull/9530))
  - The `allMids` handler now tracks a per-symbol `changedSymbols` set (replacing the previous all-or-nothing `hasUpdates` boolean) and only notifies subscribers of symbols whose price changed.
  - The `activeAssetCtx` handler now notifies only the subscribers of the symbol it just updated, instead of re-notifying every subscribed symbol on each tick.
  - This eliminates redundant reference-equal `PriceUpdate` deliveries to list-view subscribers (e.g. market overview, watchlist) whenever an unrelated symbol's fast-stream price ticks.

## [9.3.0]

### Added

- Add `proLayoutPreferences` state field (`orderBookExpanded`, `chartExpanded`, `orderBookPosition`, `orderFormPosition`) to `PerpsControllerState` for persisting Pro-mode layout across markets, along with the exported `ProLayoutPreferences` type and `DEFAULT_PRO_LAYOUT_PREFERENCES` constant, `getProLayoutPreferences()` / `setProLayoutPreferences(patch)` controller methods (exposed as messenger actions with exported `PerpsControllerGetProLayoutPreferencesAction` / `PerpsControllerSetProLayoutPreferencesAction` types), and a `selectProLayoutPreferences` selector; the getter and selector merge over defaults so callers always receive a fully-populated object ([#9550](https://github.com/MetaMask/core/pull/9550))
- Add a `PerpsMode` enum (`Lite`/`Pro`) and a persisted `mode` state field (defaulting to `PerpsMode.Lite`) to `PerpsControllerState`, along with an exported `DEFAULT_PERPS_MODE` constant, a `setPerpsMode(mode)` controller method (exposed as a messenger action with an exported `PerpsControllerSetPerpsModeAction` type), and a `selectPerpsMode` selector that falls back to the default mode ([#9550](https://github.com/MetaMask/core/pull/9550))

### Changed

- Bump `@metamask/account-tree-controller` from `^7.5.3` to `7.5.4` ([#9429](https://github.com/MetaMask/core/pull/9429))
- Report the effective leverage (`positionUSD / marginUSD`, rounded to 1 decimal place) on `PERPS_POSITION_CLOSE_TRANSACTION` analytics instead of the configured `leverage.value`, and populate it for every close including TP/SL triggers ([#9471](https://github.com/MetaMask/core/pull/9471))
- Emit an additional `partially_filled` `PERPS_TRADE_TRANSACTION` event with `order_size` (the final submitted size), `amount_filled`, and `remaining_amount` when an open trade fills for less than the size actually submitted to the exchange, mirroring the close path so partial fills are visible in analytics; classification uses the provider's post-normalization submitted size (returned as `OrderResult.submittedSize`) rather than the caller's pre-normalization `size`, so a complete fill of the normalized size is not misreported as partial; full fills are unchanged ([#9471](https://github.com/MetaMask/core/pull/9471))
- Widen the `TradeAction` type to include `flip_long_to_short` and `flip_short_to_long` (already forwarded verbatim at runtime), so clients no longer need casts when deriving flip actions ([#9471](https://github.com/MetaMask/core/pull/9471))
- Add `number_positions_closed` (the successful-close count) to the batch `PERPS_POSITION_CLOSE_TRANSACTION` summary event emitted by `closePositions`, which previously carried only status/completion_duration/bulk_action_id ([#9471](https://github.com/MetaMask/core/pull/9471))

### Fixed

- Emit the failed Perp Risk Management analytics event when `updateMargin` receives a non-throwing `{ success: false }` provider result, which previously lost the terminal event (only the thrown-error path emitted it); the event fires exactly once per operation ([#9471](https://github.com/MetaMask/core/pull/9471))
- Fix the CommonJS build inlining an absolute `file:` path in place of the `@nktkas/hyperliquid` specifier ([#9471](https://github.com/MetaMask/core/pull/9471))
  - `dist/services/HyperLiquidClientService.cjs` and `dist/utils/standaloneInfoClient.cjs` in `9.2.1` emitted `require("file:///home/runner/work/hyperliquid/hyperliquid/src/mod.ts")` instead of `require("@nktkas/hyperliquid")`, breaking any CommonJS/Jest/bundler consumer with "Cannot find module".
  - Root cause: `@nktkas/hyperliquid@0.33.0`+ ships `.d.ts` files carrying `/// <amd-module name="file:///home/runner/work/hyperliquid/hyperliquid/src/mod.ts" />` triple-slash directives (an artifact of its Deno/`dnt` build). `ts-bridge` uses that `amd-module` name as the CommonJS `require()` target, so the absolute path leaks into the emitted `.cjs`. A yarn patch (applied via monorepo `resolutions`) strips those directives so the build emits the bare `@nktkas/hyperliquid` specifier; the published dependency range stays `^0.33.1`.

## [9.2.1]

### Changed

- Bump `@metamask/messenger` from `^1.2.0` to `^2.0.0` ([#9392](https://github.com/MetaMask/core/pull/9392))

### Fixed

- Fix `adaptOrderFromSDK` dropping `takeProfitPrice`/`stopLossPrice` for child TP/SL orders whose `triggerPx` is an empty string (HyperLiquid's representation of "no trigger price" when the price is instead carried in `limitPx`) ([#9398](https://github.com/MetaMask/core/pull/9398))
  - `??` only falls back on `null`/`undefined`, so an empty-string `triggerPx` was never replaced by `limitPx`, leaving `takeProfitPrice`/`stopLossPrice` (and their order IDs) `undefined` on the resulting `Order`. Switched back to `||`, which correctly treats `''` as falsy.

## [9.2.0]

### Added

- Add optional `description?: string` to `PerpsMarketData` and `TerminalAssetMetadata`, exposing the human-readable asset description sourced from the Terminal API when available ([#9334](https://github.com/MetaMask/core/pull/9334))
  - `TerminalMarketService` now reads the `description` field from Terminal API items (ignoring `null`/empty values) and includes it in per-symbol metadata.
  - `MarketDataService.getMarketDataWithPrices` merges the description into `PerpsMarketData` when the Terminal API backend (`useTerminalApi`) is enabled; markets without a Terminal description keep the field `undefined`.

## [9.1.0]

### Added

- Add Auto Close TP/SL RoE sign toggle analytics constants to `PERPS_EVENT_PROPERTY` and `PERPS_EVENT_VALUE` so mobile and extension can import them from `@metamask/perps-controller` instead of local mirrors ([#9322](https://github.com/MetaMask/core/pull/9322))
  - New `PERPS_EVENT_PROPERTY` key: `ROE_SIGN` (`roe_sign`)
  - New `PERPS_EVENT_VALUE.INTERACTION_TYPE` entry: `TPSL_ROE_SIGN_TOGGLED` (`tpsl_roe_sign_toggled`)
- Add `listedAt` (epoch ms) to `PerpsMarketData` and `TerminalAssetMetadata`, sourced from the Terminal API and normalized from either a numeric epoch value or an ISO 8601 string. Clients can use this field to surface recently added markets (e.g. markets listed within the last 30 days). ([#9308](https://github.com/MetaMask/core/pull/9308))
- Add recently viewed markets tracking to `PerpsController`: ([#9308](https://github.com/MetaMask/core/pull/9308))
  - New `recentlyViewedMarkets` persisted state (per-network: `testnet`/`mainnet`), containing `{ symbol, viewedAt }` entries ordered newest-first and capped at 10.
  - New `recordMarketViewed(symbol)` method — call when the user opens a market. Deduplicates and prepends the entry; no remote sync.
  - New `getRecentlyViewedMarkets()` method — returns up to 10 symbol strings for the current network, filtered to entries within the last 24 hours, ordered newest-first. Returns `[]` when none qualify.
  - New `selectRecentlyViewedMarkets` selector that applies the same TTL/limit/ordering logic for Redux subscribers.
  - New `PerpsControllerRecordMarketViewedAction` and `PerpsControllerGetRecentlyViewedMarketsAction` messenger action types.
- Consolidate the Perps analytics contract so clients import a single source of truth from `@metamask/perps-controller` ([#9311](https://github.com/MetaMask/core/pull/9311))
  - Add five new `PerpsAnalyticsEvent` members: `TransactionConsidered` (`Perp Transaction Considered`), `TradeQuoteReceived` (`Perp Trade Quote Received`), `SearchQuery` (`Perp Search Query`), `SearchResultTapped` (`Perp Search Result Tapped`), `SearchAbandoned` (`Perp Search Abandoned`)
  - Add new `PERPS_EVENT_PROPERTY` keys: `entry_point`, `discovery_source`, `perp_discovery_source`, `utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, `utm_term`, `watchlisted`, `hl_fee_rate`, `bulk_action_id`, `environment_type`, `order_context`, `order_size_percent`, `limit_price_input_type`, `limit_price_input_preset`, `order_has_tp`, `order_has_sl`, `quote_latency_ms`, `error_reason`, `saved_order`, `default_payment_token`, `default_size_amount`, `default_leverage`, `default_auto_close`, `order_execution_latency_ms`, `screen_context`, `from_token`, `from_chain`, `to_token`, `to_chain`, `search_query`, `results_count`, `result_rank`, `mode`, `current_token`, `sort_field`, `sort_direction`, `filter_category`, `time_on_screen_ms`
  - Add new `PERPS_EVENT_VALUE` entries: `INTERACTION_TYPE.{SORT_APPLIED, FILTER_APPLIED, SEARCH_RESULT_TAPPED, SEARCH_CHIP_TAPPED, SEARCH_SIGNAL_TILE_TAPPED, PAYMENT_TOKEN_SELECTOR_DISMISSED}`, `ACTION.ABANDON_ORDER`, `BUTTON_CLICKED.{PLACE_ORDER, CLOSE, REDUCE_EXPOSURE}`, `SCREEN_TYPE.{SEARCH_RESULTS_SHOWN, SEARCH_NO_RESULTS}`
  - Add `PerpsAttributionContext` type and `setAttributionContext` / `getAttributionContext` / `clearAttributionContext` / `mergeAttributionContext` on `PerpsController` (with matching messenger actions) for transient UTM attribution propagation
  - Extend `TrackingData` with `entryPoint`, `discoverySource`, `perpDiscoverySource`, `hlFeeRate`; extend `TPSLTrackingData` with `entryPoint`, `discoverySource`, `perpDiscoverySource`; add optional `trackingData` to `CancelOrderParams`
- Add Perps Advanced Chart analytics constants to `PERPS_EVENT_PROPERTY` and `PERPS_EVENT_VALUE` so mobile can import chart instrumentation keys from `@metamask/perps-controller` instead of maintaining a local mirror ([#9221](https://github.com/MetaMask/core/pull/9221))
  - New `PERPS_EVENT_PROPERTY` keys: `CHART_LIBRARY`, `ASSET_TYPE`
  - New `PERPS_EVENT_VALUE.CHART_LIBRARY` group: `lightweight`, `advanced`
  - New `PERPS_EVENT_VALUE.ASSET_TYPE` group: `spot`, `perp`
- Add `fast?: boolean` to `SubscribeOrderBookParams`: when set to `true`, the order book subscription uses Hyperliquid's fast l2Book mode (5 levels @ ~0.5 s cadence) instead of the default (20 levels @ ~2 s) ([#9160](https://github.com/MetaMask/core/pull/9160))
  - No change to `#processOrderBookData` or cumulative-total math; callers opting into `fast: true` receive up to 5 levels per side instead of 20.

### Changed

- Consolidate the Perps transaction analytics pipeline in `TradingService` ([#9311](https://github.com/MetaMask/core/pull/9311))
  - Emit a `status: 'submitted'` event before the provider round-trip for trade (`placeOrder`), close (`closePosition`), cancel (`cancelOrder`) and risk-management (`updatePositionTPSL`) operations
  - Populate `metamask_fee` on successful `flipPosition` trades from `trackingData`
  - Add `leverage` to `Perp Position Close Transaction` event properties
  - Add `hl_fee_rate` to trade and close events when present in `trackingData`; omit it entirely when unavailable
  - Generate a `bulk_action_id` UUID for `closePositions` / `cancelOrders` and attach it to each per-item event and the batch summary event
  - Propagate `entry_point`, `discovery_source`, `perp_discovery_source` from `trackingData` onto trade/close/cancel/risk events; the legacy `source` field on `TPSLTrackingData` is now deprecated
- On `subscribeToPrices` calls with `includeMarketData: true` (focused detail/ticket screens), the `price` field in each `PriceUpdate` is now driven by the per-symbol `activeAssetCtx` WebSocket stream (`midPx`, falling back to `markPx`) rather than the main-DEX `allMids` snapshot, which Hyperliquid throttles to a ~5 s push cadence ([#9160](https://github.com/MetaMask/core/pull/9160))
  - Price source selection is **per-subscriber**: focused (`includeMarketData: true`) callbacks receive the fast-stream price; list/overview (`includeMarketData: false`) callbacks always receive the raw `allMids` baseline, even when both subscriber types share the same symbol.
  - The fast-stream price is preferred only while it is fresh (within a 10 s staleness window); `allMids` takes back over automatically once the `activeAssetCtx` stream goes quiet.
  - A startup guard prevents any `'0'` price from being emitted: if `activeAssetCtx` fires before `allMids` with no `midPx`/`markPx`, no notification is sent until a usable price arrives from either source.
  - No new WebSocket subscriptions are created; `activeAssetCtx` was already established for `includeMarketData: true` subscriptions.
- Bump `@nktkas/hyperliquid` from `^0.32.2` to `^0.33.1`: adds support for the `fast` field on `l2Book` subscriptions ([#9160](https://github.com/MetaMask/core/pull/9160))

## [9.0.0]

### Added

- **BREAKING:** Sync `watchlistMarkets` with `AuthenticatedUserStorageService` so the watchlist is persisted server-side per authenticated user account ([#9010](https://github.com/MetaMask/core/pull/9010))
- `toggleWatchlistMarket` now performs an optimistic local-state update followed by an async AUS read-merge-write; on failure the local state is reverted.
- On `init()`, `state.watchlistMarkets` is hydrated from AUS (source of truth). If no remote watchlist exists yet for the active exchange, any existing local markets are migrated to AUS in a one-time push.
- When unauthenticated, or when the active provider is not mapped to an AUS exchange key (e.g. `'aggregated'`), the controller falls back to local-only state without surfacing errors to callers.
- `toggleWatchlistMarket` return type changed from `void` to `Promise<void>` to allow callers to await the remote write.
- Add `resolveWatchlistExchangeKey(activeProvider)` helper that maps a `PerpsActiveProviderMode` to the corresponding `PerpsWatchlistMarkets` exchange key, returning `null` for unsupported modes ([#9010](https://github.com/MetaMask/core/pull/9010))

### Fixed

- Fix `#syncWatchlistFromRemote` to use exchange-key presence instead of symbol count when deciding whether to hydrate from AUS, so an intentionally cleared remote watchlist is honored rather than overwritten by stale local favorites ([#9010](https://github.com/MetaMask/core/pull/9010))

## [8.3.0]

### Added

- Add Terminal API integration for market data, controlled via `useTerminalApi` parameter on `GetMarketsParams` / `GetMarketDataWithPricesParams` ([#9137](https://github.com/MetaMask/core/pull/9137))
  - `TerminalMarketService` fetches structured market metadata from the injected `terminalApiUrl` with a 5-minute cache TTL.
  - When enabled, `getMarkets()` attempts the Terminal API first; on failure or empty response, falls back silently to HyperLiquid. Terminal results respect the same allowlist/blocklist filtering as the provider path.
  - `getMarketDataWithPrices()` enriches provider data with Terminal API metadata (name, keywords, tags, categories).
  - `PerpsPlatformDependencies` gains an optional `terminalApiUrl?: string` field and an optional `terminalMarketService?: PerpsTerminalMarketService` field; clients can inject a pre-built service instance or let the controller create one from the URL.
  - `PerpsMarketData` gains optional `keywords`, `tags`, and `categories` fields.
  - Market search (`getMarketMatchRank`, `rankMarketsByQuery`) now indexes the `keywords` field for richer search results.
  - `HYPERLIQUID_ASSET_NAMES` and `HIP3_ASSET_MARKET_TYPES` remain intact as fallback for assets absent from the Terminal API.
- Surface per-market trading availability so clients can warn before placing an order that would be rejected ([#9205](https://github.com/MetaMask/core/pull/9205))
  - Add an `isTradable` boolean to `PriceUpdate` that defaults to `true`. It is `false` when a market's mid price has drifted past the protocol's oracle-deviation limit (HyperLiquid rejects orders more than 95% away from the reference price, which most often affects HIP-3 markets); a provider with no such rule, or that cannot yet assess tradability, reports `true`.
  - Add an optional, protocol-agnostic `fallbackPriceDeviationLimit` to `PerpsControllerConfig` so clients can tune the deviation threshold; each provider applies its own default when omitted.
  - Export the pure `isMarketTradable` helper and add `HYPERLIQUID_CONFIG.OraclePriceDeviationLimit` (`0.95`, the HyperLiquid default).

### Changed

- Bump `@metamask/controller-utils` from `^12.2.0` to `^12.3.0` ([#9218](https://github.com/MetaMask/core/pull/9218))

### Fixed

- Add a 10-second fetch timeout to `TerminalMarketService` so a stalled Terminal API degrades to the provider promptly instead of blocking indefinitely ([#9224](https://github.com/MetaMask/core/pull/9224))
- Only override the provider display name when Terminal supplies a non-null value, preventing symbol fallback from replacing good provider names ([#9224](https://github.com/MetaMask/core/pull/9224))

## [8.2.0]

### Added

- Add Perps Discovery analytics constants to `PERPS_EVENT_PROPERTY` and `PERPS_EVENT_VALUE` so mobile can import them from `@metamask/perps-controller` instead of maintaining a local mirror ([#9178](https://github.com/MetaMask/core/pull/9178))
  - New `PERPS_EVENT_PROPERTY` keys: `SOURCE_SECTION`, `RESULT_COUNT`, `SECTION_NAME`, `SECTION_INDEX`, `SECTIONS_DISPLAYED`, `WATCHLIST_COUNT`, `WATCHLIST_MARKETS`
  - New `PERPS_EVENT_VALUE.SOURCE_SECTION` group: values for home sections (`positions`, `orders`, `watchlist`, `whats_happening`, `products`, `top_gainers`, `top_losers`, `crypto`, `commodity`, `stock`, `forex`), explore sections (`perps_movers`, `perps_crypto`, `perps_stocks_commodities`, `perps_markets`), and market-list sections (`all_markets`, `new`, `active_search`)
  - New `PERPS_EVENT_VALUE.SECTION_NAME` group: `balance`, `positions`, `orders`, `watchlist`, `whats_happening`, `products`, `top_movers`, `explore_crypto`, `explore_commodities`, `explore_stocks`, `explore_forex`, `recent_activity`
  - Extended `PERPS_EVENT_VALUE.INTERACTION_TYPE` with `MARKET_LIST_FILTER`
  - Extended `PERPS_EVENT_VALUE.BUTTON_CLICKED` with `WATCHLIST`, `TOP_MOVERS`, `WHATS_HAPPENING`
  - Extended `PERPS_EVENT_VALUE.BUTTON_LOCATION` with `ASSET_DETAILS`

### Changed

- Bump `@metamask/utils` from `^11.9.0` to `^11.11.0` ([#9074](https://github.com/MetaMask/core/pull/9074))

## [8.1.0]

### Added

- Add observational hard timeout for order submission: tag the `Perps Order Submission` trace and emit a breadcrumb when a provider round-trip exceeds `PlaceOrderTimeoutMs` (60s), without cancelling the in-flight order ([#8994](https://github.com/MetaMask/core/pull/8994))
- Add `HYPERLIQUID_ASSET_NAMES` (a curated `symbol → human-readable name` map, e.g. `BTC → 'Bitcoin'`, `xyz:AAPL → 'Apple'`, `xyz:GOLD → 'Gold'`) and the `getHyperLiquidAssetName(symbol, names?)` helper, both exported from `@metamask/perps-controller/constants`, so clients can match and display markets by full name ([#9082](https://github.com/MetaMask/core/pull/9082))
  - HyperLiquid does not expose a per-asset human-readable name; this map is maintained client-side and keyed like `HIP3_ASSET_MARKET_TYPES` (bare `SYMBOL` for crypto, `dex:SYMBOL` for HIP-3). Unmapped assets fall back to their ticker.
- Add `rankMarketsByQuery(markets, query)` and `getMarketMatchRank(market, query)` helpers (and the `MarketMatchRank` enum) for relevance-ranked market search by ticker symbol or human-readable name (exact > prefix > substring, stable within a rank) ([#9082](https://github.com/MetaMask/core/pull/9082))
  - Complements the existing unranked `filterMarketsByQuery`; same match semantics (case-insensitive substring on `symbol` and `name`), but ordered by relevance. No fuzzy/phonetic matching.

### Changed

- Deliver HyperLiquid positions, orders, and account/spot balance via per-DEX `clearinghouseState` and `openOrders` subscriptions on all paths, removing the dependency on the deprecated `webData2` snapshot channel ([#9081](https://github.com/MetaMask/core/pull/9081))
  - The non-HIP-3 (main-DEX-only) user data path previously used `webData2`, which HyperLiquid is throttling to a 15s push interval and deprecating. It now uses the same sub-second per-DEX subscriptions as the HIP-3 path, with `webData3` retained only for open-interest caps (not latency-sensitive).
- Surface late order completions via trace `reason: 'late_success' | 'late_error'` ([#8994](https://github.com/MetaMask/core/pull/8994))
- `PerpsMarketData.name` returned by `getMarketDataWithPrices()` is now the human-readable market name (resolved via `HYPERLIQUID_ASSET_NAMES`) instead of a copy of the ticker symbol; unmapped assets are unchanged (still equal the symbol) ([#9082](https://github.com/MetaMask/core/pull/9082))
  - `transformMarketData` gains an optional `assetNames` parameter (defaults to the bundled map) to override the name source.
- Bump `@metamask/controller-utils` from `^12.1.0` to `^12.2.0` ([#9058](https://github.com/MetaMask/core/pull/9058), [#9083](https://github.com/MetaMask/core/pull/9083))

### Removed

- Remove unused `Perps Order Submission Toast` trace name from the `PerpsTraceName` union ([#8994](https://github.com/MetaMask/core/pull/8994))

### Fixed

- Fix `late_error` never being emitted in the `placeOrder` catch path when a provider call succeeded past `PlaceOrderTimeoutMs` but a subsequent step threw; the trace `reason` now correctly reflects `'late_error'` whenever the submission threshold was exceeded, regardless of where the exception originated ([#8994](https://github.com/MetaMask/core/pull/8994))

## [8.0.0]

### Added

- Centralise market category classification so consumers share one model instead of re-deriving it per client ([#9009](https://github.com/MetaMask/core/pull/9009))
  - Export `getMarketTypeFilter` (resolves a market to its UI category filter with singular values aligned to `MarketCategory`) and `isHip3Market`. `getMarketTypeFilter` and `matchesCategory` treat a `marketSource` DEX id as a HIP-3 signal consistently, so partial (route-param) markets classify the same way in both.
  - Export the pure `matchesCategory` and `applyMarketFilters` helpers (moved from `MarketDataService`).

### Changed

- **BREAKING:** Align `MarketTypeFilter` and `MARKET_CATEGORIES` values with `MarketCategory` singular values ([#9009](https://github.com/MetaMask/core/pull/9009))
  - Replace `stocks` with `stock`, `indices` with `index`, `etfs` with `etf`, and `commodities` with `commodity`.
- Reclassify `xyz:CBRS` (Cerebras) from `stock` to `pre-ipo` and add `xyz:IPOP` (Quantinuum) as `pre-ipo` in `HIP3_ASSET_MARKET_TYPES`, so all three Pre-IPO Perpetual markets on trade.xyz (CBRS, SPCX, IPOP) display under the Pre-IPO category ([#9038](https://github.com/MetaMask/core/pull/9038))

## [7.0.0]

### Added

- Add `MarketCategory` enum, `MARKET_CATEGORIES` ordered array (7 data-model category pills), and `getMarketCategories` messenger action ([#8892](https://github.com/MetaMask/core/pull/8892))
- Expand `HIP3_ASSET_MARKET_TYPES` with new stock, ETF, pre-IPO, forex, and commodity markets ([#8892](https://github.com/MetaMask/core/pull/8892))
- Add `categories`, `sortBy`, `direction`, `limit`, and `excludeSymbols` optional params to `GetMarketDataWithPricesParams` and `getMarketDataWithPrices()` for post-processing filtering, sorting, and pagination of market data ([#8892](https://github.com/MetaMask/core/pull/8892))
- Export `SortField`, `SortDirection`, and `GetMarketDataWithPricesParams` types from the package root ([#8892](https://github.com/MetaMask/core/pull/8892))

### Changed

- **BREAKING:** Replace `'equity'` with granular `MarketType` values: `'stock'`, `'pre-ipo'`, `'index'`, and `'etf'` ([#8892](https://github.com/MetaMask/core/pull/8892))
  - Update any code matching `marketType === 'equity'` to use the specific sub-type.

## [6.3.0]

### Added

- Add slippage controls so users can configure per-order slippage tolerance for market trades ([#8871](https://github.com/MetaMask/core/pull/8871))
- Track `vip_tier` and `vip_discount` properties on perps trading events for fee analytics ([#8871](https://github.com/MetaMask/core/pull/8871))
- Surface an in-app banner during an ongoing HyperLiquid outage so users see degraded trading status ([#8871](https://github.com/MetaMask/core/pull/8871))
- Expose subpath `exports` for `./constants`, `./constants/*`, `./types`, and `./utils/*` so consumers using legacy `node` module resolution can deep-import compiled entry points without losing tree-shaking ([#8883](https://github.com/MetaMask/core/pull/8883))

### Fixed

- Prefer the currently selected EVM account when resolving the trading account so account switching is honored across providers ([#8871](https://github.com/MetaMask/core/pull/8871))
- Suppress `User or API Wallet does not exist` Sentry noise from unfunded wallets that have not interacted with HyperLiquid ([#8871](https://github.com/MetaMask/core/pull/8871))
- Approve the HyperLiquid builder fee when missing so order submission succeeds after fresh wallet setup ([#8871](https://github.com/MetaMask/core/pull/8871))

## [6.2.0]

### Changed

- Pass `isInternal: true` to all internal `addTransaction` calls to adopt the explicit `isInternal` flag introduced in `@metamask/transaction-controller` ([#8633](https://github.com/MetaMask/core/pull/8633))
- Bump `@metamask/transaction-controller` from `^65.4.0` to `^66.0.0` ([#8848](https://github.com/MetaMask/core/pull/8848))

## [6.1.0]

### Changed

- Pass the perps builder base fee into rewards discount resolution and treat unhydrated rewards subscription state as retryable instead of a definitive no-discount result ([#8803](https://github.com/MetaMask/core/pull/8803))
- Bump `@metamask/controller-utils` from `^12.0.0` to `^12.1.0` ([#8774](https://github.com/MetaMask/core/pull/8774))
- Bump `@metamask/transaction-controller` from `^65.3.0` to `^65.4.0` ([#8796](https://github.com/MetaMask/core/pull/8796))

### Fixed

- Defer signing-backed HyperLiquid unified-account setup for hardware wallets across migratable abstraction modes, including Ledger, Trezor, OneKey, Lattice, and QR keyrings, to avoid repeated signing prompts while browsing ([#8803](https://github.com/MetaMask/core/pull/8803))
- Improve logging and retry classification for failed cancel/close/TP-SL operations and SDK-wrapped keyring-locked errors ([#8803](https://github.com/MetaMask/core/pull/8803))

## [6.0.1]

### Changed

- Bump `@metamask/controller-utils` from `^11.20.0` to `^12.0.0` ([#8755](https://github.com/MetaMask/core/pull/8755))

## [6.0.0]

### Changed

- **BREAKING:** Rename `AccountState.availableBalance` to `spendableBalance` and `AccountState.availableToTradeBalance` to `withdrawableBalance` for clearer semantics across abstraction modes ([#8678](https://github.com/MetaMask/core/pull/8678))
- Mode-aware spot fold: `addSpotBalanceToAccountState` now folds free spot USDC into both `spendableBalance` and `withdrawableBalance` for Unified/Portfolio modes, while Standard/DEX-abstraction modes keep spot separate ([#8678](https://github.com/MetaMask/core/pull/8678))
- Add throttled WS-driven `userAbstraction` refresh so HL-web mode flips propagate back without requiring a restart or account switch ([#8678](https://github.com/MetaMask/core/pull/8678))
- Fix position direction display for flipped positions ([#8707](https://github.com/MetaMask/core/pull/8707))

## [5.0.0]

### Added

- **BREAKING:** `HyperLiquidClientService` now forces the `dexAbstraction → unifiedAccount` migration via a new internal flow, deferred until first `withdraw`, `placeOrder`, or other action entry point so users see unified collateral on their first trade/withdrawal ([#8658](https://github.com/MetaMask/core/pull/8658))
- **BREAKING:** `addSpotBalanceToAccountState` and `HyperLiquidSubscriptionService` are now mode-aware: spot USDC is only folded into tradeable collateral for `unifiedAccount` / `portfolioMargin` modes, and `userAbstraction` is propagated through subscriptions ([#8658](https://github.com/MetaMask/core/pull/8658))

### Changed

- Bump `@nktkas/hyperliquid` from `^0.30.2` to `^0.32.2` for `userAbstraction` / `userSetAbstraction` / `agentSetAbstraction` API surface ([#8658](https://github.com/MetaMask/core/pull/8658))
- Replace `agentSetAbstraction` wire-code magic string with a typed constant ([#8658](https://github.com/MetaMask/core/pull/8658))
- Bump `@metamask/keyring-controller` from `^25.3.0` to `^25.4.0` ([#8665](https://github.com/MetaMask/core/pull/8665))
- Bump `@metamask/account-tree-controller` from `^7.1.0` to `^7.2.0` ([#8665](https://github.com/MetaMask/core/pull/8665))
- Bump `@metamask/transaction-controller` from `^64.4.0` to `^65.0.0` ([#8613](https://github.com/MetaMask/core/pull/8613))
- Bump `@metamask/messenger` from `^1.1.1` to `^1.2.0` ([#8632](https://github.com/MetaMask/core/pull/8632))

### Fixed

- Keep users on `portfolioMargin` mode and recover the resolved abstraction mode after migration instead of evicting it ([#8658](https://github.com/MetaMask/core/pull/8658))
- Retry abstraction mode after transient `userAbstraction` failures and reset the memoized readiness promise after silent migration failures ([#8658](https://github.com/MetaMask/core/pull/8658))
- Close WebSocket-vs-REST race that could fold spot for Standard users and preserve abstraction REST results across active subscribers ([#8658](https://github.com/MetaMask/core/pull/8658))
- Drop the pre-fetch generation guard so `userAbstraction` always resolves; treat cached balances as an unambiguous spot owner ([#8658](https://github.com/MetaMask/core/pull/8658))
- Restore HyperLiquid withdrawal for Unified Account Mode users and support arb USDC withdraw balance in unified mode ([#8658](https://github.com/MetaMask/core/pull/8658))
- Harden unified-account migration handling and close MM Pay `$0` + analytics gaps ([#8658](https://github.com/MetaMask/core/pull/8658))

## [4.0.0]

### Added

- Add `coalescePerpsRestRequest` utility for deduplicating concurrent REST requests with account-scoped cache keys ([#8560](https://github.com/MetaMask/core/pull/8560))
- Add `accountUtils` helpers for resolving the active perps account id and pinning it to forwarded provider params ([#8560](https://github.com/MetaMask/core/pull/8560))

### Changed

- Account-scope the REST cache and guard cache writes so mount load stays cacheable without cross-account bleed ([#8560](https://github.com/MetaMask/core/pull/8560))
- Make `forceRefresh` provider-agnostic and align rate-limit handling with the extension ([#8560](https://github.com/MetaMask/core/pull/8560))
- Regenerate `PerpsController` method action types; shrink rate-limit diff and drop verbose history logs ([#8560](https://github.com/MetaMask/core/pull/8560))

### Removed

- **BREAKING:** Drop the dead `spotState` parameter from `adaptAccountStateFromSDK`. Spot balances are layered on by `addSpotBalanceToAccountState`, which enforces the USDC-only policy via `SPOT_COLLATERAL_COINS`; removing the dormant branch keeps one source of truth and prevents a future caller from silently getting ALL-coins behavior ([#8560](https://github.com/MetaMask/core/pull/8560))

### Fixed

- HyperLiquid Unified-mode live balance: subscribe to `spotState` WS and compute tradeable/total balance from on-chain math ([#8560](https://github.com/MetaMask/core/pull/8560))
- Complete spot-balance parity with the extension consumer ([#8560](https://github.com/MetaMask/core/pull/8560))
- Preserve integer trailing zeros when `szDecimals=0` in `perpsFormatters` ([#8560](https://github.com/MetaMask/core/pull/8560))
- Preserve candle pagination cancellation and skip coalesce for explicit-`endTime` candle paging to avoid stale pages ([#8560](https://github.com/MetaMask/core/pull/8560))
- Defer account resolution on the non-paginated cache path to prevent race conditions ([#8560](https://github.com/MetaMask/core/pull/8560))
- Force-refresh on activity mount and evict expired coalesce entries so stale promises cannot resolve to cache ([#8560](https://github.com/MetaMask/core/pull/8560))
- Normalize `event.user` to lowercase when caching the spot-state WS address so `#ensureSpotState` hits the cache instead of triggering a redundant REST `spotClearinghouseState` refetch when HyperLiquid returns a checksummed address ([#8560](https://github.com/MetaMask/core/pull/8560))

## [3.2.0]

### Added

- Add `isAbortError` utility export from `utils` for distinguishing expected cancellation errors from real failures ([#8515](https://github.com/MetaMask/core/pull/8515))

### Changed

- `TradingService.flipPosition()` no longer passes stale position `entryPrice` as `currentPrice` on reverse-position orders; providers now validate and price flips against live market data ([#8515](https://github.com/MetaMask/core/pull/8515))

### Removed

- Remove unused `ESTIMATED_FEE_RATE` export from `constants/hyperLiquidConfig` (dead code after reverse-position fee precheck was removed) ([#8515](https://github.com/MetaMask/core/pull/8515))

### Fixed

- Suppress noisy Sentry reports from expected historical-candle fetch cancellations (`AbortError`) during navigation, while preserving real error reporting in `HyperLiquidClientService` and `MarketDataService` ([#8515](https://github.com/MetaMask/core/pull/8515))

## [3.1.1]

### Fixed

- Preserve the `webpackIgnore` safeguard on the `MYXProvider` dynamic import in built dist files so extension consumers do not statically resolve the intentionally-unpublished MYX provider module ([#8473](https://github.com/MetaMask/core/pull/8473))
- Use HTTP transport for HyperLiquid candle snapshots and refresh DEX discovery cache handling to avoid rapid market-switching 429s after syncing the latest mobile perps controller state ([#8473](https://github.com/MetaMask/core/pull/8473))

## [3.1.0]

### Added

- Add disk-backed cold-start cache for instant data display on launch ([#8460](https://github.com/MetaMask/core/pull/8460))
- Add `skipTTL` option to `getCachedMarketDataForActiveProvider` and `getCachedUserDataForActiveProvider` ([#8460](https://github.com/MetaMask/core/pull/8460))
- Add perps decimal formatters (`perpsFormatters`) for shared formatting utilities ([#8460](https://github.com/MetaMask/core/pull/8460))
- Add `FUNDING_RATE_CONFIG` constants for funding rate display formatting ([#8460](https://github.com/MetaMask/core/pull/8460))
- Add `buildProviderCacheKey` and `getProviderNetworkKey` helper exports ([#8460](https://github.com/MetaMask/core/pull/8460))

### Changed

- Bump `@metamask/transaction-controller` from `^64.0.0` to `^64.1.0` ([#8432](https://github.com/MetaMask/core/pull/8432))
- Bump `@metamask/base-controller` from `^9.0.1` to `^9.1.0` ([#8457](https://github.com/MetaMask/core/pull/8457))

### Fixed

- Fix TP/SL orders disappearing after creating a market order by filtering on `isPositionTpsl` ([#8460](https://github.com/MetaMask/core/pull/8460))
- Fix missing latest funding payments by using paginated fetch with auto-split ([#8460](https://github.com/MetaMask/core/pull/8460))
- Fix WebSocket reconnection on foreground return when socket is still alive ([#8460](https://github.com/MetaMask/core/pull/8460))

## [3.0.0]

### Added

- Export `PerpsControllerGetStateAction` type ([#8352](https://github.com/MetaMask/core/pull/8352))
- Expose missing public `PerpsController` methods through its messenger ([#8352](https://github.com/MetaMask/core/pull/8352))
  - The following actions are now available:
    - `PerpsController:calculateLiquidationPrice`
    - `PerpsController:calculateMaintenanceMargin`
    - `PerpsController:clearDepositResult`
    - `PerpsController:clearWithdrawResult`
    - `PerpsController:completeWithdrawalFromHistory`
    - `PerpsController:depositWithConfirmation`
    - `PerpsController:depositWithOrder`
    - `PerpsController:fetchHistoricalCandles`
    - `PerpsController:flipPosition`
    - `PerpsController:getActiveProvider`
    - `PerpsController:getActiveProviderOrNull`
    - `PerpsController:getAvailableDexs`
    - `PerpsController:getBlockExplorerUrl`
    - `PerpsController:getCachedMarketDataForActiveProvider`
    - `PerpsController:getCachedUserDataForActiveProvider`
    - `PerpsController:getCurrentNetwork`
    - `PerpsController:getMarketDataWithPrices`
    - `PerpsController:getMaxLeverage`
    - `PerpsController:getWatchlistMarkets`
    - `PerpsController:getWebSocketConnectionState`
    - `PerpsController:getWithdrawalProgress`
    - `PerpsController:getWithdrawalRoutes`
    - `PerpsController:init`
    - `PerpsController:isCurrentlyReinitializing`
    - `PerpsController:isFirstTimeUserOnCurrentNetwork`
    - `PerpsController:isWatchlistMarket`
    - `PerpsController:reconnect`
    - `PerpsController:setLiveDataConfig`
    - `PerpsController:startMarketDataPreload`
    - `PerpsController:stopMarketDataPreload`
    - `PerpsController:subscribeToAccount`
    - `PerpsController:subscribeToCandles`
    - `PerpsController:subscribeToConnectionState`
    - `PerpsController:subscribeToOICaps`
    - `PerpsController:subscribeToOrderBook`
    - `PerpsController:subscribeToOrderFills`
    - `PerpsController:subscribeToOrders`
    - `PerpsController:subscribeToPositions`
    - `PerpsController:subscribeToPrices`
    - `PerpsController:switchProvider`
    - `PerpsController:toggleWatchlistMarket`
    - `PerpsController:updateMargin`
    - `PerpsController:updatePositionTPSL`
    - `PerpsController:updateWithdrawalProgress`
    - `PerpsController:updateWithdrawalStatus`
    - `PerpsController:validateClosePosition`
    - `PerpsController:validateOrder`
    - `PerpsController:validateWithdrawal`
  - Corresponding action types are available as well.
- Add `completeWithdrawalFromHistory` method for FIFO-based withdrawal completion matching ([#8333](https://github.com/MetaMask/core/pull/8333))
- Add `lastCompletedWithdrawalTimestamp` and `lastCompletedWithdrawalTxHashes` state fields ([#8333](https://github.com/MetaMask/core/pull/8333))

### Changed

- Refactor pending withdraw/deposit tracking to FIFO queue design ([#8333](https://github.com/MetaMask/core/pull/8333))
- Centralize Arbitrum network check in deposit hooks to prevent missing network errors ([#8333](https://github.com/MetaMask/core/pull/8333))
- Provider credentials, builder fee injection, and env var centralization ([#8333](https://github.com/MetaMask/core/pull/8333))
- Reduce max order amount by 0.5% buffer to avoid insufficient margin rejections ([#8333](https://github.com/MetaMask/core/pull/8333))
- Bump `@metamask/account-tree-controller` from `^6.0.0` to `^7.0.0` ([#8325](https://github.com/MetaMask/core/pull/8325))
- Bump `@metamask/profile-sync-controller` from `^28.0.1` to `^28.0.2` ([#8325](https://github.com/MetaMask/core/pull/8325))
- Bump `@metamask/controller-utils` from `^11.19.0` to `^11.20.0` ([#8344](https://github.com/MetaMask/core/pull/8344))
- Bump `@metamask/messenger` from `^1.0.0` to `^1.1.1` ([#8364](https://github.com/MetaMask/core/pull/8364), [#8373](https://github.com/MetaMask/core/pull/8373))
- Move `@myx-trade/sdk` from `dependencies` to `optionalDependencies` so consumers (extension, mobile) do not install it automatically ([#8398](https://github.com/MetaMask/core/pull/8398))
  - Combined with the MYX adapter export removal below, this prevents `@myx-trade/sdk` from entering the consumer's static webpack/metro import graph
  - `MYXProvider` continues to load `@myx-trade/sdk` via dynamic `import()` when `MM_PERPS_MYX_PROVIDER_ENABLED=true`
- Add `/* webpackIgnore: true */` magic comment to the `MYXProvider` dynamic import so webpack (extension) skips static resolution of the intentionally-unshipped module ([#8398](https://github.com/MetaMask/core/pull/8398))

### Removed

- **BREAKING:** Remove `adaptMarketFromMYX`, `adaptPriceFromMYX`, `adaptMarketDataFromMYX`, `filterMYXExclusiveMarkets`, `isOverlappingMarket`, `buildPoolSymbolMap`, `buildSymbolPoolsMap`, and `extractSymbolFromPoolId` from the public package exports to prevent `@myx-trade/sdk` from being included in the static webpack bundle ([#8398](https://github.com/MetaMask/core/pull/8398))
  - These functions are still used internally by `MYXProvider`, which is loaded via dynamic import
  - Consumers that imported these utilities directly should instead import from `@metamask/perps-controller/src/utils/myxAdapter` or duplicate the logic locally

### Fixed

- Preserve `/* webpackIgnore: true */` magic comment in built dist files by using a variable for the MYXProvider dynamic import path, preventing ts-bridge from rewriting the AST node and stripping the comment ([#8424](https://github.com/MetaMask/core/pull/8424))
- Fix incorrect fee estimate when flipping a position ([#8333](https://github.com/MetaMask/core/pull/8333))
- Fix incorrect PnL and order size displayed after SL execution ([#8333](https://github.com/MetaMask/core/pull/8333))
- Fix stop loss not showing up in recent activity ([#8333](https://github.com/MetaMask/core/pull/8333))
- Fix incorrect market categories ([#8333](https://github.com/MetaMask/core/pull/8333))
- Fix TP/SL decimal precision for PUMP ([#8333](https://github.com/MetaMask/core/pull/8333))
- Fix missing decimal on price input when using preset on limit price ([#8333](https://github.com/MetaMask/core/pull/8333))

## [2.0.0]

### Changed

- Sync mobile perps code to core (mobile branch `feat/perps/core-resolver`) ([#8291](https://github.com/MetaMask/core/pull/8291))
- Add `@metamask/geolocation-controller` dependency for eligibility geolocation checks ([#8291](https://github.com/MetaMask/core/pull/8291))
- Exclude `MYXWalletService` from published package files ([#8291](https://github.com/MetaMask/core/pull/8291))
- MYX provider improvements: enhanced error handling, wallet service integration ([#8291](https://github.com/MetaMask/core/pull/8291))
- HyperLiquid provider improvements: subscription reliability, order book processing ([#8291](https://github.com/MetaMask/core/pull/8291))
- Eligibility service refactored for geolocation-based region blocking ([#8291](https://github.com/MetaMask/core/pull/8291))
- Bump `@metamask/base-controller` from `^9.0.0` to `^9.0.1` ([#8317](https://github.com/MetaMask/core/pull/8317))
- Bump `@metamask/messenger` from `^0.3.0` to `^1.0.0` ([#8317](https://github.com/MetaMask/core/pull/8317))

## [1.3.0]

### Changed

- Exclude `@myx-trade/sdk` from build output by default, reducing bundled size by ~57% ([#8234](https://github.com/MetaMask/core/pull/8234))
- MYX provider files are excluded from the package when publishing
- Static import of `MYXProvider` replaced with dynamic `import()` that depends upon `MM_PERPS_MYX_PROVIDER_ENABLED=true` to break the eager dependency chain

## [1.2.0]

### Added

- Add `stopEligibilityMonitoring()` method to pause geo-blocking eligibility checks when basic functionality is disabled ([#8214](https://github.com/MetaMask/core/pull/8214))

## [1.1.0]

### Added

- feat: defer eligibility to allow for onboarding to proceed without le… ([#8197](https://github.com/MetaMask/core/pull/8197))

## [1.0.1]

### Changed

- Bump `@metamask/profile-sync-controller` from `^27.1.0` to `^28.0.0` ([#8162](https://github.com/MetaMask/core/pull/8162))
- Bump `@metamask/account-tree-controller` from `^5.0.0` to `^5.0.1` ([#8162](https://github.com/MetaMask/core/pull/8162))

## [1.0.0]

### Added

- Initial release ([#7654](https://github.com/MetaMask/core/pull/7654), [#7941](https://github.com/MetaMask/core/pull/7941))
  - Add full `PerpsController` with multi-provider architecture, state management, and messenger integration
  - Add `HyperLiquidProvider` with complete DEX integration: trading, market data, order book, WebSocket subscriptions, wallet operations, and HIP-3 builder-deployed perpetuals support
  - Add `MYXProvider` with DEX integration: trading, market data, and account management
  - Add `AggregatedPerpsProvider` for multi-provider aggregation and unified market/position views
  - Add `ProviderRouter` for routing operations to the appropriate provider based on market configuration
  - Add `SubscriptionMultiplexer` for real-time WebSocket data aggregation across providers
  - Add `TradingService` for order placement, modification, cancellation, and position management
  - Add `MarketDataService` for market listing, pricing, funding rates, and order book data
  - Add `AccountService` for account state, balances, positions, and open orders
  - Add `DepositService` for deposit flow handling
  - Add `EligibilityService` for user eligibility verification
  - Add `FeatureFlagConfigurationService` for runtime feature flag management
  - Add `HyperLiquidClientService`, `HyperLiquidSubscriptionService`, and `HyperLiquidWalletService` for HyperLiquid-specific operations
  - Add `MYXClientService` for MYX-specific API operations
  - Add `DataLakeService` for data lake integration
  - Add `RewardsIntegrationService` for rewards system integration
  - Add `TradingReadinessCache` for caching trading readiness state
  - Add `ServiceContext` for service dependency injection
  - Add comprehensive type definitions for perps, HyperLiquid, MYX, configuration, tokens, and transactions
  - Add utility functions for market data transformation, order calculations, account operations, validation, and adapters
  - Add state selectors for accessing controller state
  - Add error code definitions for structured error handling
  - Add configuration constants for HyperLiquid, MYX, charts, order types, and performance metrics
  - Add platform-agnostic design via `PerpsPlatformDependencies` injection interface
  - Add generated method action types for messenger-exposed methods

### Changed

- Bump `@metamask/controller-utils` from `^11.18.0` to `^11.19.0` ([#7995](https://github.com/MetaMask/core/pull/7995))

[Unreleased]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@31.0.0...HEAD
[31.0.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@30.0.0...@metamask/perps-controller@31.0.0
[30.0.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@29.1.1...@metamask/perps-controller@30.0.0
[29.1.1]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@29.1.0...@metamask/perps-controller@29.1.1
[29.1.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@29.0.0...@metamask/perps-controller@29.1.0
[29.0.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@28.0.0...@metamask/perps-controller@29.0.0
[28.0.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@27.0.0...@metamask/perps-controller@28.0.0
[27.0.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@26.2.0...@metamask/perps-controller@27.0.0
[26.2.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@26.1.0...@metamask/perps-controller@26.2.0
[26.1.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@26.0.0...@metamask/perps-controller@26.1.0
[26.0.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@25.0.0...@metamask/perps-controller@26.0.0
[25.0.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@24.1.0...@metamask/perps-controller@25.0.0
[24.1.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@24.0.0...@metamask/perps-controller@24.1.0
[24.0.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@23.1.0...@metamask/perps-controller@24.0.0
[23.1.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@23.0.0...@metamask/perps-controller@23.1.0
[23.0.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@22.3.0...@metamask/perps-controller@23.0.0
[22.3.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@22.2.0...@metamask/perps-controller@22.3.0
[22.2.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@22.1.2...@metamask/perps-controller@22.2.0
[22.1.2]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@22.1.1...@metamask/perps-controller@22.1.2
[22.1.1]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@22.1.0...@metamask/perps-controller@22.1.1
[22.1.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@22.0.0...@metamask/perps-controller@22.1.0
[22.0.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@21.0.0...@metamask/perps-controller@22.0.0
[21.0.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@20.1.0...@metamask/perps-controller@21.0.0
[20.1.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@20.0.0...@metamask/perps-controller@20.1.0
[20.0.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@19.0.0...@metamask/perps-controller@20.0.0
[19.0.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@18.0.1...@metamask/perps-controller@19.0.0
[18.0.1]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@18.0.0...@metamask/perps-controller@18.0.1
[18.0.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@17.4.0...@metamask/perps-controller@18.0.0
[17.4.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@17.3.0...@metamask/perps-controller@17.4.0
[17.3.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@17.2.0...@metamask/perps-controller@17.3.0
[17.2.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@17.1.0...@metamask/perps-controller@17.2.0
[17.1.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@17.0.0...@metamask/perps-controller@17.1.0
[17.0.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@16.2.0...@metamask/perps-controller@17.0.0
[16.2.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@16.1.0...@metamask/perps-controller@16.2.0
[16.1.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@16.0.0...@metamask/perps-controller@16.1.0
[16.0.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@15.1.0...@metamask/perps-controller@16.0.0
[15.1.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@15.0.0...@metamask/perps-controller@15.1.0
[15.0.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@14.0.0...@metamask/perps-controller@15.0.0
[14.0.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@13.1.0...@metamask/perps-controller@14.0.0
[13.1.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@13.0.0...@metamask/perps-controller@13.1.0
[13.0.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@12.2.0...@metamask/perps-controller@13.0.0
[12.2.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@12.1.0...@metamask/perps-controller@12.2.0
[12.1.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@12.0.0...@metamask/perps-controller@12.1.0
[12.0.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@11.0.0...@metamask/perps-controller@12.0.0
[11.0.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@10.0.0...@metamask/perps-controller@11.0.0
[10.0.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@9.3.0...@metamask/perps-controller@10.0.0
[9.3.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@9.2.1...@metamask/perps-controller@9.3.0
[9.2.1]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@9.2.0...@metamask/perps-controller@9.2.1
[9.2.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@9.1.0...@metamask/perps-controller@9.2.0
[9.1.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@9.0.0...@metamask/perps-controller@9.1.0
[9.0.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@8.3.0...@metamask/perps-controller@9.0.0
[8.3.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@8.2.0...@metamask/perps-controller@8.3.0
[8.2.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@8.1.0...@metamask/perps-controller@8.2.0
[8.1.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@8.0.0...@metamask/perps-controller@8.1.0
[8.0.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@7.0.0...@metamask/perps-controller@8.0.0
[7.0.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@6.3.0...@metamask/perps-controller@7.0.0
[6.3.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@6.2.0...@metamask/perps-controller@6.3.0
[6.2.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@6.1.0...@metamask/perps-controller@6.2.0
[6.1.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@6.0.1...@metamask/perps-controller@6.1.0
[6.0.1]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@6.0.0...@metamask/perps-controller@6.0.1
[6.0.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@5.0.0...@metamask/perps-controller@6.0.0
[5.0.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@4.0.0...@metamask/perps-controller@5.0.0
[4.0.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@3.2.0...@metamask/perps-controller@4.0.0
[3.2.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@3.1.1...@metamask/perps-controller@3.2.0
[3.1.1]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@3.1.0...@metamask/perps-controller@3.1.1
[3.1.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@3.0.0...@metamask/perps-controller@3.1.0
[3.0.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@2.0.0...@metamask/perps-controller@3.0.0
[2.0.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@1.3.0...@metamask/perps-controller@2.0.0
[1.3.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@1.2.0...@metamask/perps-controller@1.3.0
[1.2.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@1.1.0...@metamask/perps-controller@1.2.0
[1.1.0]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@1.0.1...@metamask/perps-controller@1.1.0
[1.0.1]: https://github.com/MetaMask/core/compare/@metamask/perps-controller@1.0.0...@metamask/perps-controller@1.0.1
[1.0.0]: https://github.com/MetaMask/core/releases/tag/@metamask/perps-controller@1.0.0
