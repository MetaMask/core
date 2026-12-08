# HyperLiquid init flow

Which client entry point starts the flow, and when, is client code. Controller registration and `PerpsController.init()` are in [architecture.md](../../architecture.md). This page covers what `HyperLiquidProvider` calls on HyperLiquid.

```mermaid
sequenceDiagram
    participant C as PerpsController
    participant HLP as HyperLiquidProvider
    participant SS as SubscriptionService
    participant API as HyperLiquid API

    C->>HLP: a provider method that needs setup
    HLP->>HLP: #ensureReady()
    Note over HLP: SDK clients (#ensureClientsInitialized), no info calls
    Note over HLP: Phase 1, asset mapping
    HLP->>API: perpDexs (via #dexDiscoveryCache)
    par each enabled DEX, Promise.allSettled
        HLP->>API: metaAndAssetCtxs(dex)
    end
    HLP->>SS: setDexMetaCache, setDexAssetCtxsCache
    Note over HLP: Phase 2, unified account
    HLP->>API: userNonFundingLedgerUpdates (registration probe)
    HLP->>API: userAbstraction
    Note over HLP: Phase 3, separate: getMarketDataWithPrices calls #ensureReady() first
    HLP->>SS: allMids snapshot, asset contexts
    HLP->>API: allMids / metaAndAssetCtxs only on a miss
```

## `initialize()` and `#ensureReady()`

- `PerpsController.init()` does not call `initialize()`. `#ensureReady()` creates the SDK clients through `#ensureClientsInitialized` on first use. `initialize()` does the same and makes no info call.
- Most provider methods run `#ensureReady()` lazily; `getPositions()` only initializes the SDK clients. Concurrent callers share `#ensureReadyPromise`.
- `#ensureReadyPromise` is dropped, so the next caller runs setup again, when setup throws, when DEX discovery was degraded, when the unified-account step needs a retry, or during the transport cooldown.

Code: `src/providers/HyperLiquidProvider.ts` `initialize`, `#ensureClientsInitialized`, `#ensureReady`.

## Phase 1, asset mapping

`#buildAssetMapping` runs when `#symbolToAssetId` is empty or DEX discovery is incomplete.

1. `#getValidatedDexs` returns the main DEX only when `hip3Enabled` is off. Otherwise it reads `perpDexs` once and `DexDiscoveryCacheManager` filters it by the HIP-3 config on testnet and by the DEXes the market allowlist names on mainnet, unless `AutoDiscoverAll` is set. Concurrent callers share one pending request. A failed read returns the main DEX only and is not cached.
2. For each DEX not already in `#cachedMetaByDex`, `metaAndAssetCtxs` (not `meta`), in parallel with `Promise.allSettled`.
3. `#symbolToAssetId` is filled. `#cacheDexMetadata` writes the provider cache and hands meta and asset contexts to the subscription service.

The DEX count depends on `perpDexs`, `hip3Enabled` and the allowlist, so the call count is not fixed.

Code: `src/providers/HyperLiquidProvider.ts` `#buildAssetMapping`, `#getValidatedDexs`, `#fetchValidatedDexsInternal`, `#cacheDexMetadata`; `src/services/DexDiscoveryCacheManager.ts`.

## Phase 2, unified account

`#ensureReady` calls `#ensureUnifiedAccountEnabled` unless the provider is disconnected or in the transport cooldown. Software wallets run it with signing allowed; wallets where `requiresSignatureConfirmation()` is true (hardware, QR) run it without.

- Skipped when `TradingReadinessCache` holds a final outcome for this network and address. Deferred, unregistered and retry outcomes are not final, so the next entry reads again.
- `userNonFundingLedgerUpdates` probes whether the wallet is registered on HyperLiquid. A positive answer is cached. An unregistered wallet is skipped.
- `userAbstraction` reads the mode.

| Mode                                       | Action at init                                                                                                        |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| `unifiedAccount`, `portfolioMargin`        | No write; success cached                                                                                              |
| `default`, `disabled`, signing allowed     | `userToMultiSigSigners` probe, then silent `agentSetAbstraction`. A multi-sig account is skipped and cached as final. |
| `default`, `disabled`, signing not allowed | Deferred to action time; cache untouched                                                                              |
| Any other mode, including `dexAbstraction` | Log and skip                                                                                                          |

Referral (`referral`) and builder-fee approval (`maxBuilderFee`) do not run at init. `#ensureReadyForTrading` runs them before the first trade or withdrawal.

Code: `src/providers/HyperLiquidProvider.ts` `#ensureUnifiedAccountEnabled`, `#isWalletOnHyperliquid`, `#getAccountSupportForContext`, `#ensureReadyForTrading`, `#ensureReferralSet`, `#ensureBuilderFeeApproval`; `src/utils/hyperLiquidAbstraction.ts` `shouldDeferUnifiedAccountSetup`; `src/services/TradingReadinessCache.ts`.

## Phase 3, `getMarketDataWithPrices`

1. Awaits `#ensureReady`, so the meta cache is filled first.
2. Uses the HTTP info client.
3. Per DEX with cached meta, takes asset contexts from the subscription service cache. When their length differs from the universe length it refetches `metaAndAssetCtxs`.
4. Per DEX without cached meta, `#fetchSingleDexFresh` calls `metaAndAssetCtxs`.
5. Mid prices come from the WebSocket `allMids` snapshot; REST `allMids` runs only when no snapshot exists.

Code: `src/providers/HyperLiquidProvider.ts` `getMarketDataWithPrices`, `#fetchSingleDexFresh`, `#getAllMids`; `src/services/HyperLiquidSubscriptionService.ts` `getLastAllMidsSnapshot`, `getDexAssetCtxsCache`.

## Caches

| Cache                | Owner                      | Key for main DEX | Holds                                                                                               |
| -------------------- | -------------------------- | ---------------- | --------------------------------------------------------------------------------------------------- |
| `#symbolToAssetId`   | Provider                   |                  | Symbol to asset ID                                                                                  |
| `#cachedMetaByDex`   | Provider                   | `null`           | `MetaResponse` per DEX                                                                              |
| `#dexDiscoveryCache` | `DexDiscoveryCacheManager` |                  | Raw and validated `perpDexs`                                                                        |
| `#dexMetaCache`      | Subscription service       | `''`             | Meta, written only when the provider also has asset contexts. On a miss the service fetches `meta`. |
| `#dexAssetCtxsCache` | Subscription service       | `''`             | Asset contexts used by `getMarketDataWithPrices`                                                    |

What `disconnect()` clears is in [architecture.md](../../architecture.md).

Code: `src/providers/HyperLiquidProvider.ts` `#symbolToAssetId`, `#cachedMetaByDex`, `#dexDiscoveryCache`; `src/services/HyperLiquidSubscriptionService.ts` `setDexMetaCache`, `setDexAssetCtxsCache`, `#dexMetaCache`, `#dexAssetCtxsCache`.

## Transports

| Client                                                               | Transport | Use                                                                  |
| -------------------------------------------------------------------- | --------- | -------------------------------------------------------------------- |
| `ExchangeClient`                                                     | HTTP      | Writes (orders, approvals)                                           |
| `InfoClient` (`#infoClient`, default)                                | WebSocket | Reads such as `perpDexs` and `metaAndAssetCtxs` during asset mapping |
| `InfoClient` (`#infoClientHttp`, `getInfoClient({ useHttp: true })`) | HTTP      | Market data, REST position reads, price fallback                     |
| `SubscriptionClient`                                                 | WebSocket | Live channels                                                        |

`getInfoClient` throws when the clients are not initialized. The provider picks the transport per call; the controller never sees it.

Code: `src/services/HyperLiquidClientService.ts` `#createAllClients`, `#createHttpClients`, `getInfoClient`.

## Subscriptions

| Channel              | Scope              | Feeds                               |
| -------------------- | ------------------ | ----------------------------------- |
| `clearinghouseState` | Per DEX            | Positions and account               |
| `openOrders`         | Per DEX            | Orders                              |
| `orderUpdates`       | User               | Order status changes                |
| `spotState`          | User               | Spot balances                       |
| `webData3`           | User               | Account mode and open-interest caps |
| `allMids`            | Global and per DEX | Mid prices                          |
| `assetCtxs`          | Per DEX            | Funding, open interest, mark price  |
| `fastAssetCtxs`      | Global             | Price updates                       |

Direct Hyperliquid account updates can include `accountMode` from `webData3`
for the bound wallet on the current WebSocket connection. Cross opening
previews reuse live data only when that mode and the required account slices
are current. Standard mode uses the main DEX account slice. Unified mode also
requires current spot balances and account coverage for every configured
position DEX. After a wallet switch, reconnect, or mode change, a preview
uses fresh venue reads while the required inputs are still arriving.

Direct Hyperliquid position and order subscriptions accept
`includeSnapshotStatus: true`. Each channel waits independently for all
configured DEXs to deliver that channel's snapshot for the bound wallet and
current connection. This includes confirmed empty snapshots. Position callbacks
receive `(positions, true)` and order callbacks receive
`(orders, undefined, true)`. Calls that omit the option keep their existing
delivery and callback signatures.

Throttled `openOrders` snapshots stay the authoritative order list. Two
faster sources correct the last snapshot of each DEX. A resting limit order is
listed from the exchange acknowledgement on the standard order stream, once
that DEX has delivered its snapshot on the current connection and only when the
current-epoch snapshot has not already listed it, until a snapshot carries it;
`includeSnapshotStatus: true` complete-snapshot order subscribers exclude
unconfirmed ACK-only rows and only receive venue-confirmed snapshots (with
live `orderUpdates` status and size reconciliation applied to venue-confirmed
orders). The single user-wide `orderUpdates` subscription opens independently
without blocking the baseline feeds (`webData3`, `clearinghouseState`,
`openOrders`) or `restoreSubscriptions()`, removes an order as soon as it is
filled or cancelled, and reports the remaining size of a partial fill. Statuses
are applied per order id in `statusTimestamp` order.

- Reconciliation state (final statuses, remaining-size overlays and
  acknowledged orders) is scoped to the active WebSocket connection epoch and
  rotated once per epoch change. Within one connection, a delayed snapshot
  cannot bring back an order already reported final, including one reported
  while its HIP-3 DEX was disabled. On a reconnect (transport replacement or
  SDK automatic reconnect), older-epoch records are discarded once while
  updates arriving on the new epoch before its first snapshot are kept.
- When `orderUpdates` is unavailable (failed to open, still pending, or dropped
  via error), the next `openOrders` snapshot is authoritative and drops any
  unconfirmed ACK-only rows it does not list, rather than retaining them until
  `ORDER_RECONCILIATION_TTL_MS`.
- Each DEX tracks a monotonic venue timestamp floor for `clearinghouseState`
  frames on the active connection epoch, raised by accepted
  `clearinghouseState` snapshots with a valid venue `time` and by full or
  partial fills reported on `orderUpdates` (using `statusTimestamp`). When
  `orderUpdates` reports a full or partial fill on a DEX, per-DEX cached
  position reads (`getCachedPositionsForDex`) return `null` until a
  `clearinghouseState` frame arrives for that DEX with a venue `time` at or
  after the fill's `statusTimestamp`, so callers such as `#readMarginModeLock`
  query live venue state instead of combining a stale flat position slice with
  an order list that already dropped the filled order. Once the floor is set
  for the current epoch, any subsequent `clearinghouseState` frame that is
  older than the floor or lacks a valid positive venue `time` is ignored before
  updating cached positions or account state, preventing delayed pre-fill
  frames from overwriting newer post-fill positions.
- Resting limit order ACKs capture the active stream binding, DEX binding, and
  connection epoch before dispatching the exchange order request. If the
  initiating context is retired before the ACK settles (for example, a
  same-wallet reconnect or DEX reset), the exchange response is still returned
  as accepted while the stale ACK cache write is skipped.
- For the same order version (same original size) on the same connection, the
  smallest remaining size seen in any snapshot or stream frame is shown, since
  fills only shrink an order. A modified order (new original size) shows the
  venue row.
- An acknowledged order that no snapshot confirms is dropped by the first
  `openOrders` snapshot, `orderUpdates` frame or `clearinghouseState` frame for
  its DEX after `ORDER_RECONCILIATION_TTL_MS`, or on a new connection. The
  displayed list and the raw list used for order validation change together.
- For parent orders with attached TP/SL children, terminal children are removed
  from both the top-level list and the parent's nested children and TP/SL
  metadata, while the venue snapshot's parent-to-child linkage is preserved
  until a subsequent snapshot confirms a topology change so orphaned
  reduce-only children are not classified as position protection.
- Disabling a HIP-3 DEX forgets its recorded sizes and acknowledged orders,
  so its first snapshot after it is enabled again sets the sizes. Final
  statuses for the current connection epoch are kept, including those
  `orderUpdates` reports while the DEX is disabled.

Code: `src/services/HyperLiquidSubscriptionService.ts` `#ensureClearinghouseStateSubscription`, `#ensureOpenOrdersSubscription`, `#ensureOrderUpdatesSubscription`, `captureOrderAckContext`, `reconcileRestingOrderAck`, `#ensureGlobalAllMidsSubscription`, `#createDexAllMidsSubscription`, `#createAssetCtxsSubscription`, `#ensureGlobalFastAssetCtxsSubscription`.
