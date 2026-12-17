# Lighter capabilities

What `LighterProvider` declares and implements. Lighter is a POC provider; how it is enabled is in [architecture.md](../../architecture.md).

## Activity history

| Read          | Lighter behavior                                                                                                                                                                                                                                                                                                  |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fills         | One row per execution, marked `isUnaggregated: true` even with `aggregateByTime`; the result limit is clamped to one REST page.                                                                                                                                                                                   |
| Funding       | Inclusive millisecond bounds, newest first. Defaults to 50 recent payments without a range or limit. The requested limit applies across pages; `offset` is not supported. If the default page or the five-page budget runs out while more pages remain, the oldest returned payment has `historyTruncated: true`. |
| Account scope | Explicit accounts must match the selected wallet. Invalid account or inverted funding bounds reject with `HISTORY_INVALID_REQUEST` in both read modes.                                                                                                                                                            |

## Batch cancellation and closing

Ordinary cancels and reduce-only market closes submit at most 15 transactions per request. `BATCH_SUBMISSION_UNCONFIRMED` means a submitted item might have landed; reconcile before retrying. An ambiguous response stops later chunks. Strategy cancellations do not enter the ordinary cancel batch.

## `getOrderCapabilities`

| Status                                    | When                                                    |
| ----------------------------------------- | ------------------------------------------------------- |
| `unavailable`, `invalid_symbol`           | Blank symbol                                            |
| `unavailable`, `provider_unavailable`     | Provider disconnected, or market metadata reload failed |
| `unavailable`, `market_not_found`         | Symbol not in the market list                           |
| `unavailable`, `order_market_unsupported` | Market not active, or not a perpetual                   |
| `ready`                                   | Otherwise, with the fields below                        |

| Field                          | Value                                                                                                                                                                                                                          |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `supportedStrategies`          | `scale`; `scale` and `chase` when the Chase probe is on, on testnet, with a signer bridge                                                                                                                                      |
| `strategyRules`                | `scale`: `minOrders` 2, `maxOrders` 20 (`SCALE_ORDER_COUNT`). With chase advertised, also `chase`: `defaultIntervalMs` 15,000, `minIntervalMs` 1,000, and no `maxActiveSessions`, since Lighter does not cap concurrent chases |
| `supportedMarginModes`         | `cross`, `isolated`                                                                                                                                                                                                            |
| `supportedTriggerOrderTypes`   | `stop_market`, `stop_limit`, `take_profit_market`, `take_profit_limit`                                                                                                                                                         |
| `attachedTpslGroupLimit`       | `takeProfit: 1`, `stopLoss: 1`                                                                                                                                                                                                 |
| `attachedTpsl`                 | `submission: 'native-oto-otoco'`, `childCoverage: 'venue-native-zero-size'`, `partialSizes: false`, `lifecycleVerification: 'pending'`, `cancellation: 'explicit-exact-owned-orders'`                                          |
| `positionTpsl`                 | `supportsExpectedPosition: true`, `childOrderIds: 'request-correlated'`, TP `take_profit_market`, SL `stop_market`, `defaultCoverage: 'position-snapshot'`                                                                     |
| `positionTpsl.partialCoverage` | `single: true`, `pair: 'equal-quantity-oco'`, `supportedPairs` `equal-quantity-oco` and `independent`, `replacement: 'cancel-before-create'`, `recovery: 'explicit-current-position-intent'`                                   |

- An equal-quantity pair is a native OCO. Independent legs have no sibling cancellation.
- Snapshot coverage does not resize with the position.
- TWAP is not advertised. `PerpsController.getOrderCapabilities` returns `not_implemented` for a provider without the method.

Code: `src/providers/LighterProvider.ts` `getOrderCapabilities`; `src/utils/orderTypes.ts` `TRIGGER_ORDER_TYPES`, `SCALE_ORDER_COUNT`; `src/PerpsController.ts` `getOrderCapabilities`.

## Order rules

| Order                               | Lighter time in force                                                                   | Expiry                                          |
| ----------------------------------- | --------------------------------------------------------------------------------------- | ----------------------------------------------- |
| Market                              | Immediate or cancel                                                                     | None (0)                                        |
| Limit                               | Good till time; `timeInForce: 'ALO'` sends post-only; `'IOC'` sends immediate or cancel | Signer default (−1, 28 days) for resting orders |
| `stop_market`, `take_profit_market` | Immediate or cancel once triggered                                                      | Signer default; triggers stay pending           |
| `stop_limit`, `take_profit_limit`   | Good till time                                                                          | Signer default                                  |

Other order types and strategies, except the ones below, are rejected with the provider's not-supported error.

Code: `src/providers/LighterProvider.ts` `placeOrder`, `isLighterMakerOrder`; `src/constants/lighterConfig.ts` `LIGHTER_TIME_IN_FORCE_IMMEDIATE_OR_CANCEL`, `LIGHTER_TIME_IN_FORCE_GOOD_TILL_TIME`, `LIGHTER_TIME_IN_FORCE_POST_ONLY`, `LIGHTER_ORDER_EXPIRY_NONE`.

## Strategies

| Strategy | Rules                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Scale    | Advertised. Cancellations in one group share a 10 s settlement window (`LIGHTER_SCALE_SETTLEMENT_WINDOW_MS`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Chase    | Testnet only, signer required. `chaseTestnetProbe` throws on mainnet and the controller passes it only on testnet. Opening orders only, at existing 1x leverage, notional at most $20 (`LIGHTER_NATIVE_PROBE_MAX_NOTIONAL`). Defaults 15 s interval (`strategyRules.chase.defaultIntervalMs`), 60 s duration, 1 repricing, 100 bps distance; limits 300 s and 20 repricings. On stop, Lighter cancels its child so settled self-stops keep status `canceled` with the cause in `stopReason`, while unresolved cleanup stays `termination_pending` with `cancellationFailure`. |
| TWAP     | Only behind the testnet-only `nativeTwapTestnetProbe` constructor option, which `PerpsController` does not pass                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

Code: `src/providers/LighterProvider.ts` constructor, `#placeChaseProbe`, `#placeNativeTwapProbe`; `src/services/LighterChaseService.ts` `toLighterChaseOrder`; `src/PerpsController.ts` `registerLighterProvider`; `src/constants/lighterConfig.ts` `LIGHTER_CHASE_*`, `LIGHTER_NATIVE_PROBE_MAX_NOTIONAL`, `LIGHTER_SCALE_SETTLEMENT_WINDOW_MS`.

## Other features

| Feature                     | Status                                                                                                                                                                                                                                             |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Accounts                    | Regular trading accounts (account kind 0) of any fee tier. Pool kinds — public pool (1), staking pool (2), LLP (3) — and unverifiable account rows are refused across the account-bound surface. The fee tier is read from `accountLimits`.        |
| Writes                      | Need a `signerBridge`; without one the provider is read-only                                                                                                                                                                                       |
| Close                       | Whole position, or partial by `size` or `usdAmount`                                                                                                                                                                                                |
| Edit                        | Native edit of the same active, unfilled, ordinary perpetual limit (GTC or post-only) with no linked or trigger protection. The ABI has no order version, so the final venue race remains.                                                         |
| `updateMargin`              | Implemented                                                                                                                                                                                                                                        |
| `previewPositionModify`     | Isolated and Cross on regular trading accounts. Cross liquidation needs reported Cross equity; isolated reductions and flips withhold margin and liquidation. See the [client contract](../../client-contract.md#controller-liquidation-previews). |
| `estimateCrossLiquidation`  | Returns `{ status: 'unavailable', reason: 'provider' }`                                                                                                                                                                                            |
| `getMarginAdjustmentLimits` | Not implemented; the controller returns `{ status: 'unavailable', reason: 'provider' }`                                                                                                                                                            |
| `getMarketMeta`             | From `getMarkets`: `marginTiers` is `null` (Lighter has no margin tables), `isDelisted` is true for a market whose status is not `active`, `maxLeverage` is the venue's from margin metadata, and `onlyIsolated` is `false`                        |
| Deposits                    | `getDepositRoutes()` returns `[]`                                                                                                                                                                                                                  |
| Withdrawals                 | USDC bridge on Ethereum mainnet or Sepolia                                                                                                                                                                                                         |
| Live data                   | WebSocket market, account, position, order, fill, order-book and candle streams; REST price polling every 5 s (`LIGHTER_PRICE_POLLING_INTERVAL_MS`) when no WebSocket exists. Available to trade: `available_balance`                              |

Code: `src/providers/LighterProvider.ts` `#assertTradingAccount`, `closePosition`, `editOrder`, `updateMargin`, `previewPositionModify`, `estimateCrossLiquidation`, `getDepositRoutes`, `getWithdrawalRoutes`; `src/utils/lighterNativeEdit.ts`; `src/PerpsController.ts` `getMarginAdjustmentLimits`, `getMarketMeta`; `src/utils/lighterAdapter.ts` `adaptMarketFromLighter`.

The L2 withdrawal fix from [#12178](https://github.com/MetaMask/core/pull/12178) ships alongside the confirmation builders but is independent of their L1 contract. The signer uses the venue’s USDC asset ID (3, not ETH’s 1); direct withdrawals can settle on Sepolia even though the Pay confirmation builders are mainnet-only.

With `terminalApi.globalSnapshotUrl` set, `getMarketDataWithPrices` adds the Lighter snapshot's name, description, icon, category, keywords, tags, listing time, volume, open interest and `marketKey` to each market it lists. Price, change, funding, leverage and the `getMarkets` trading rules stay with the venue; the volume and open interest sort values in `numericValues` come from the snapshot with their display strings. Without a snapshot, Lighter reports open interest in base units, and the adapter converts it to USD at the last trade price (no mark price is in that response); a market without a price has no open interest sort value. `getMarkets` keeps the venue's trading rules and joins only the snapshot's `marketKey` and `priceScale` to each Lighter market of the same name, directly or in aggregated mode. A missing or invalid Lighter snapshot leaves the venue rows unchanged.

Code: `src/services/MarketDataService.ts` `getMarketDataWithPrices`.

## Account tiers

`account_type` on the account endpoints is the account KIND, not the fee tier: regular accounts (including builders and fee collectors) report 0, public pools 1, staking pools 2 and the LLP pool 3. The kind guard (`#assertTradingAccount`) refuses everything but kind 0, because pool accounts hold other users' funds under an operator's authority.

The fee TIER of a regular account is reported only by the authenticated `GET /api/v1/accountLimits` (`user_tier`, `user_tier_name`, plus the account's current `current_maker_fee_tick`/`current_taker_fee_tick`). The provider resolves it once per session with a short TTL refresh (`LIGHTER_ACCOUNT_LIMITS_TTL_MS`), through the account's existing auth token, and:

- exposes it as `accountTier` on `AccountState` (REST reads and stream frames) and in `getOrderCapabilities`' ready result, classified by `getLighterAccountTier` from `src/utils/lighterAccountTier.js` (`standard`, `plus`, `premium`, the staked-LIT `premium_1`..`7` levels, `metamask` as the MetaMask Base tier, and the private MetaMask VIP tier once its reported name is confirmed — see TAT-4400);
- never gates trading on the tier: an account whose tier name is not mapped yet trades normally and reports `accountTier: 'unknown'`;
- omits `accountTier` when the tier read is undetermined (no auth token yet, read-only session, venue outage) — absence means unknown, never a fabricated tier.

While Lighter is enabled for the user — the same gate that registers this provider (`PerpsController.#isLighterProviderEnabled`: the client's local `providerCredentials.lighter.enabled` override, else the version-gated remote `perpsLighterProviderEnabled` flag with a venue signer bridge) — the provider also MOVES an account up to the MetaMask Base tier (`POST /api/v1/changeAccountTier`, `new_tier=metamask`, the account's own auth token) right after its signer becomes ready. The move is detached best-effort work that never blocks or fails trading and onboarding:

- only a tier classified `standard` is moved; Plus and Premium are never downgraded, an account already on a MetaMask tier is left alone, VIP is handled manually by Lighter, and an undetermined tier is postponed rather than guessed;
- MetaMask's fee collector accounts are never moved: `LIGHTER_FEE_COLLECTOR_ACCOUNT_INDEXES` labels one collector wallet per client (Terminal, Mobile, Extension, from the Lighter partner thread with Hasan Bal, 2026-11-12 — Lighter confirmed the collectors stay on Standard), and `LIGHTER_TIER_MOVE_SKIP_ACCOUNT_INDEXES` is their union, applied on every network, because a fee collector may connect through any client; Lighter's testnet fee collector indexes are not known yet;
- the outcome persists per account in the disk cache (`lighterTierMove:<network>:<accountIndex>`): `moved` and `skipped` end the flow for that account, `postponed` schedules the next attempt — transient failures back off exponentially to at most a day, a venue 4xx refusal holds for a day, and the endpoint's own ~8 calls/minute budget is respected on top of the shared REST budget;
- a failure is reported to the error logger under the `account_tier_change` action; the auth token never reaches any log;
- after a venue acceptance the tier snapshot is force-refreshed, so `accountTier` and the fee quote pick the new tier up at once.

Code: `src/providers/LighterProvider.ts` `#isLighterEnabled`, `#ensureMetaMaskTier`, `#moveToMetaMaskTier`, `#kickMetaMaskTierMove`; `src/services/LighterClientService.ts` `changeAccountTier`; `src/utils/lighterAccountTier.ts` `getLighterChangeAccountTierValue`; `src/constants/lighterConfig.ts` `LIGHTER_TIER_MOVE_CONFIG`, `LIGHTER_TIER_MOVE_SKIP_ACCOUNT_INDEXES`.

## Fees

`calculateFees` quotes the account's own effective fee from its `accountLimits` ticks (`current_maker_fee_tick`/`current_taker_fee_tick`, 1e6 = 100%), so every tier — Standard's zero, the MetaMask private tiers, staking-adjusted Premium — is priced from venue truth, never from the market metadata's default (Standard) rate. When the tier limits cannot be read, the quote fails closed instead of risking a false zero.

MetaMask's retail fee (TAT-4400) rides on top through Lighter's Partner Attribution: when a collector is configured for the client (`providerCredentials.lighter.integratorAccountIndexMainnet`/`Testnet`), the account is on a MetaMask tier, and the account's `ApproveIntegrator` approval covers that collector, every order the provider signs carries `integratorAccountIndex` plus the per-side `integratorTakerFee`/`integratorMakerFee` ticks, and `chargesMetamaskBuilderFee` is true. The rate is MetaMask's 10 bps default resolved through the unified fee resolver scoped to `lighter` (rewards, grants and the subscription waiver discount it exactly as they discount the HyperLiquid builder fee), quantized on the same tenths-of-a-basis-point grid, raised to the tier's floor (the tier's venue fee plus the MetaMask fee must reach Lighter's public Premium fee: on MetaMask Base the taker floor is 2.3 bps and the maker floor none; on MetaMask VIP 2.5 and 0.1), and clamped to the approved maximum and the `systemConfig` platform cap. A trade never fails because of fees: any failed gate — no collector, the collector itself, a Standard or unknown tier, an unknown or expired approval, unverifiable ceilings — signs the order with no fee at all, byte-identically to how this provider has always signed.

The approval (`POST`ed as tx type 45) is requested inside `prepareTradingWallet`, the same guided pre-trade session that registers the venue key, because it needs the user's L1 `personal_sign`; it approves the platform maximum (perps only, spot caps zero) for a long expiry so discount changes never need a re-approval. Approval state refreshes from the account's `approvedIntegrators[]` on every account read; in-flight approvals are deduplicated and refusals the venue will repeat whoever signs (a full 4-integrator slot list) are kept until the account's approval state changes. Approval failures report to the error logger under the `integrator_approval` action; a declined signature stays silent and retryable.

Fills and trade history show the fee each side actually paid: the venue row's `maker_fee`/`taker_fee` is the venue's effective rate in fee ticks (omitted when zero), the row's `integrator_maker_fee`/`integrator_taker_fee` is the integrator's separate charge, and the USDC fee is `usd_amount × fee_ticks / 1e6` floored to the USDC ledger's six decimals — the fill's `fee` is the sum, and the integrator portion is surfaced on `metamaskFee` when the venue reports one. Fill identity and direction come from the row's own context: the ask/bid order ids are exact decimal-string identities (`*_id_str`) because captured mainnet ids exceed the safe-integer range, and `*_position_size_before` is the signed pre-trade position (negative for shorts), which makes every fill's lifecycle (`Open`, `Close`, flip) definitive and its `startPosition` exact.

A venue refusal with code `52002` — the Standard tier's trading cap, after which only closes and reductions are accepted — surfaces as the structured `ACCOUNT_TIER_CAP_REACHED` error code on placement, modification and cancellation results. A venue refusal of the integrator fee itself (21149 not approved/expired, 21145 slots full, 21150/21152 above the approved or platform maximum, 21520 a fee-free tier) surfaces as `INTEGRATOR_APPROVAL_REQUIRED`, `INTEGRATOR_APPROVAL_SLOTS_FULL` or `INTEGRATOR_FEE_REJECTED`; the failed order is never retried with the fee, and the cached tier and approval state are invalidated so the next order prices nothing until fresh reads re-approve one.

Code: `src/providers/LighterProvider.ts` `calculateFees`, `#resolveIntegratorAttribution`, `#resolveEditIntegratorAttribution`, `#ensureIntegratorApproval`, `#tierErrorCode`, `#integratorFeeErrorCode`; `src/utils/lighterAdapter.ts` `adaptFillFromLighterTrade`, `deriveLighterFillDirection`; `src/utils/lighterAccountTier.ts`; `src/utils/subscriptionFeeWaiver.ts` `applyFeeResolution`; `src/constants/lighterConfig.ts` `LIGHTER_FEE_TICK_SCALE`, `LIGHTER_INTEGRATOR_DEFAULT_FEE_TICKS`, `LIGHTER_INTEGRATOR_FEE_FLOORS`, `LIGHTER_TX_TYPE_APPROVE_INTEGRATOR`, `LIGHTER_API_ERROR_TIER_TRADING_CAP`, `isLighterVenueOrderId`. Recorded payload fixtures: `tests/fixtures/lighterMainnetSamples.ts`.
