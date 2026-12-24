/**
 * This file is auto generated.
 * Do not edit manually.
 */

import type { RampsController } from './RampsController.js';

/**
 * Executes a request with caching, deduplication, and at most one in-flight
 * request per resource type.
 *
 * 1. **Same cache key in flight** – If a request with this cache key is
 * already pending, returns that promise (deduplication; no second request).
 *
 * 2. **Cache hit** – If valid, non-expired data exists in state.requests for
 * this key and forceRefresh is not set, returns that data without fetching.
 *
 * 3. **New request** – Creates an AbortController and fires the fetcher.
 * If options.resourceType is set, tags the pending request with that
 * resource type (so #abortDependentRequests can cancel it on region
 * change or cleanup) and ref-counts resource-level loading state.
 * On success or error, updates request state and resource error;
 * in finally, clears resource loading only if this request was not
 * aborted.
 *
 * @param cacheKey - Unique identifier for this request (e.g. from createCacheKey).
 * @param fetcher - Async function that performs the fetch. Receives an AbortSignal
 * that is aborted when this request is superseded by another for the same resource.
 * @param options - Optional forceRefresh, ttl, and resourceType for loading/error state.
 * @returns The result of the request (from cache, joined promise, or fetcher).
 */
export type RampsControllerExecuteRequestAction = {
  type: `RampsController:executeRequest`;
  handler: RampsController['executeRequest'];
};

/**
 * Aborts a pending request if one exists.
 *
 * @param cacheKey - The cache key of the request to abort.
 * @returns True if a request was aborted.
 */
export type RampsControllerAbortRequestAction = {
  type: `RampsController:abortRequest`;
  handler: RampsController['abortRequest'];
};

/**
 * Gets the state of a specific cached request.
 *
 * @param cacheKey - The cache key to look up.
 * @returns The request state, or undefined if not cached.
 */
export type RampsControllerGetRequestStateAction = {
  type: `RampsController:getRequestState`;
  handler: RampsController['getRequestState'];
};

/**
 * Sets the user's region manually (without fetching geolocation).
 * This allows users to override the detected region.
 *
 * @param region - The region code to set (e.g., "US-CA").
 * @param options - Options for cache behavior.
 * @returns The user region object.
 */
export type RampsControllerSetUserRegionAction = {
  type: `RampsController:setUserRegion`;
  handler: RampsController['setUserRegion'];
};

/**
 * Sets the user's selected provider.
 *
 * Accepts either a Provider object (stored directly) or a provider ID
 * string (looked up from state). The object form is preferred when the
 * caller already has the full data (e.g. from React Query cache).
 *
 * @param providerOrId - A Provider object, a provider ID string (e.g., "/providers/moonpay"), or null to clear.
 * @param options - Optional settings for the selection.
 * @param options.autoSelected - When true, marks the provider as system-guessed
 * (soft selection). The UI will silently auto-switch on token conflict instead
 * of showing the "Token Not Available" modal. Defaults to false.
 * @param options.userSelected - When true, also records the provider as the
 * user's own pick ({@link RampsControllerState.userSelectedProviderId}).
 * Defaults to false. Passing `null` as the provider always clears the pick.
 */
export type RampsControllerSetSelectedProviderAction = {
  type: `RampsController:setSelectedProvider`;
  handler: RampsController['setSelectedProvider'];
};

/**
 * Switches to the preferred provider in state that serves the given asset,
 * when the currently selected provider does not.
 *
 * This is the controller-level equivalent of UB2's BuildQuote tier-1
 * silent-switch effect and MMPay's `useEnsureCompatibleProvider` hook: it
 * keeps provider-asset compatibility logic in one place rather than
 * duplicating `providerServesAsset` + find-and-switch across multiple UI
 * layers.
 *
 * The compatibility check prefers the current provider's entry in
 * `providers.data` over the `providers.selected` copy, which can be stale
 * once a fresh providers list arrives.
 *
 * Among the providers that serve the asset, the new selection is:
 * 1. The first provider the user has completed an order with before (most
 * recent first). This keeps an existing KYC relationship instead of
 * moving the user to a new provider.
 * 2. Otherwise the first provider in `providers.data` (API ranking order).
 *
 * No-op when:
 * - `providers.data` is empty (providers not yet loaded)
 * - the currently selected provider already serves the asset
 * - no provider in the list serves the asset (no safe fallback)
 *
 * @param assetId - CAIP-19 asset id of the deposit asset.
 * @param options - Optional settings forwarded to `setSelectedProvider`.
 * @param options.autoSelected - When true, marks the new selection as
 * system-guessed (soft selection). Defaults to true.
 * @returns `true` if the selected provider was changed, `false` otherwise.
 */
export type RampsControllerSetSelectedProviderForAssetAction = {
  type: `RampsController:setSelectedProviderForAsset`;
  handler: RampsController['setSelectedProviderForAsset'];
};

/**
 * Selects the provider for the given asset and returns its id.
 *
 * Among the providers in `providers.data` that offer the asset (minus
 * `excludeProviderIds`), the first match wins:
 * 1. The user's own pick ({@link RampsControllerState.userSelectedProviderId}).
 * 2. The first provider in `aheadOfHistory`.
 * 3. The provider of the most recent completed buy, across all accounts,
 * from controller orders plus `extraHistory`.
 * 4. The first provider in API ranking order.
 *
 * With a `null` asset (no token chosen yet) every provider is a candidate
 * and step 2 is skipped, since that list only applies to assets its
 * providers offer.
 *
 * The selection is marked auto-selected unless it is the user's own pick.
 * The user's pick is kept when another provider is chosen, so it comes back
 * on the next asset it offers.
 *
 * @param assetId - CAIP-19 asset id the user is buying, or `null`.
 * @param options - Optional inputs.
 * @param options.aheadOfHistory - Provider ids that win over history.
 * @param options.extraHistory - Completed buys from outside controller state.
 * @param options.excludeProviderIds - Provider ids to leave out.
 * @returns The selected provider id, or `null` when providers are not loaded
 * or none offers the asset (the selection is left unchanged).
 */
export type RampsControllerSelectProviderForAssetAction = {
  type: `RampsController:selectProviderForAsset`;
  handler: RampsController['selectProviderForAsset'];
};

/**
 * Initializes the controller by fetching the user's region from geolocation.
 * This should be called once at app startup to set up the initial region.
 *
 * Idempotent: subsequent calls return the same promise unless forceRefresh is set.
 * Force-refetches the countries catalog on startup (bypassing the in-session
 * request cache) so region preset amounts stay current. The catalog is not
 * persisted, so a cold start always re-fetches it regardless. Skips
 * geolocation when userRegion already exists.
 *
 * @param options - Options for cache behavior. forceRefresh bypasses idempotency and re-runs the full flow.
 * @returns Promise that resolves when initialization is complete.
 */
export type RampsControllerInitAction = {
  type: `RampsController:init`;
  handler: RampsController['init'];
};

/**
 * Fetches the list of supported countries.
 * The API returns countries with support information for both buy and sell actions.
 * The countries are saved in the controller state once fetched.
 *
 * @param options - Options for cache behavior.
 * @returns An array of countries.
 */
export type RampsControllerGetCountriesAction = {
  type: `RampsController:getCountries`;
  handler: RampsController['getCountries'];
};

/**
 * Fetches the list of available tokens for a given region and action.
 * The tokens are saved in the controller state once fetched.
 *
 * @param region - The region code (e.g., "us", "fr", "us-ny"). If not provided, uses the user's region from controller state.
 * @param action - The ramp action type ('buy' or 'sell').
 * @param options - Options for cache behavior and query filters.
 * @param options.provider - Provider ID(s) to filter by.
 * @returns The tokens response containing topTokens and allTokens.
 */
export type RampsControllerGetTokensAction = {
  type: `RampsController:getTokens`;
  handler: RampsController['getTokens'];
};

/**
 * Resolves an incoming CAIP-19 asset id to the canonical catalog spelling.
 *
 * Pure read: it never throws and never mutates state. Returns `undefined`
 * when the id is structurally malformed (catalog-independent), when the
 * token catalog is not yet loaded, or when the id does not resolve to a
 * catalog token. Resolution covers exact matches, case-insensitive `eip155`
 * ERC-20, and the native `slip44:.` placeholder (and `slip44` drift) per
 * chain; the returned string is the catalog token's own `assetId`.
 *
 * @param assetId - The incoming CAIP-19 asset id, in any valid case form.
 * @returns The canonical catalog asset id, or `undefined`.
 */
export type RampsControllerGetCanonicalAssetIdAction = {
  type: `RampsController:getCanonicalAssetId`;
  handler: RampsController['getCanonicalAssetId'];
};

/**
 * Sets the user's selected token by asset ID.
 * Looks up the token from the current tokens in state and automatically
 * fetches payment methods for that token.
 *
 * @param assetId - The asset identifier in CAIP-19 format (e.g., "eip155:1/erc20:0x..."), or undefined to clear.
 * @throws If the asset id is structurally malformed, region is not set, tokens are not loaded, or token is not found.
 */
export type RampsControllerSetSelectedTokenAction = {
  type: `RampsController:setSelectedToken`;
  handler: RampsController['setSelectedToken'];
};

/**
 * Fetches the list of providers for a given region.
 * The providers are saved in the controller state once fetched.
 *
 * @param region - The region code (e.g., "us", "fr", "us-ny"). If not provided, uses the user's region from controller state.
 * @param options - Options for cache behavior and query filters.
 * @param options.provider - Provider ID(s) to filter by.
 * @param options.crypto - Crypto currency ID(s) to filter by.
 * @param options.payments - Payment method ID(s) to filter by.
 * @returns The providers response containing providers array.
 */
export type RampsControllerGetProvidersAction = {
  type: `RampsController:getProviders`;
  handler: RampsController['getProviders'];
};

/**
 * Fetches the list of payment methods for a given context.
 * The payment methods are saved in the controller state once fetched.
 *
 * @param region - User's region code (e.g. "fr", "us-ny").
 * @param options - Query parameters for filtering payment methods.
 * @param options.assetId - CAIP-19 cryptocurrency identifier.
 * @param options.provider - Provider ID path.
 * @returns The payment methods response containing payments array.
 */
export type RampsControllerGetPaymentMethodsAction = {
  type: `RampsController:getPaymentMethods`;
  handler: RampsController['getPaymentMethods'];
};

/**
 * Fetches payment methods for a quoting context without coupling callers to
 * the Buy flow's globally selected provider/token catalog.
 *
 * Provider contribution mirrors {@link getQuotes}:
 * - explicit `providers` (optionally filtered when
 * `restrictToKnownOrNativeProviders` is set)
 * - auto-select / restrict path, including `moneyHeadlessAllProviders`
 * widening: flag off uses the restricted/native resolver; flag on uses
 * supporting providers, intersected with the flag allowlist when that
 * allowlist is non-empty (pick-survivor set for picker methods)
 * - when those resolution flags and `providers` are omitted, uses only
 * `providers.selected` (UB2 selected-provider context)
 *
 * By default this is request-only: it does **not** mutate
 * `paymentMethods.data` or `paymentMethods.selected`. Pass `updateState:
 * true` only when the caller explicitly wants Buy-catalog write semantics
 * (UB2). Headless / MM Pay selection stays TPC-owned. `updateState: true`
 * throws when the resolved provider set holds more than one provider, because
 * the write guards cannot tell two such requests apart.
 *
 * Methods are request-eligible for the resolved provider set; they are not
 * guaranteed to produce a quote for every amount (provider fiat limits still
 * apply at quote time).
 *
 * @param options - Context for the payment-method fetch.
 * @param options.region - Region code. Defaults to `userRegion`.
 * @param options.assetId - Required CAIP-19 quoting asset.
 * @param options.providers - Explicit provider ids.
 * @param options.autoSelectProvider - Resolve providers like `getQuotes`.
 * @param options.preferredProviderIds - Preferred ids for auto-selection.
 * @param options.restrictToKnownOrNativeProviders - Headless gating.
 * @param options.updateState - When true, write `paymentMethods` state.
 * @param options.preferPaymentMethodId - Preserve this id when still present.
 * @param options.forceRefresh - Bypass request cache for provider fetches.
 * @param options.ttl - Custom TTL for provider payment-method fetches.
 * @returns Deduped methods, a request-only suggested selection, and the
 * provider ids that contributed.
 */
export type RampsControllerGetPaymentMethodsForContextAction = {
  type: `RampsController:getPaymentMethodsForContext`;
  handler: RampsController['getPaymentMethodsForContext'];
};

/**
 * Sets the user's selected payment method.
 *
 * Accepts either a payment method ID (looked up from state) or a full
 * PaymentMethod object (stored directly). The object form is preferred
 * when the caller already has the full data (e.g. from React Query cache),
 * as it avoids depending on controller state being populated.
 *
 * @param paymentMethodOrId - A PaymentMethod object, a payment method ID string, or undefined/null to clear.
 */
export type RampsControllerSetSelectedPaymentMethodAction = {
  type: `RampsController:setSelectedPaymentMethod`;
  handler: RampsController['setSelectedPaymentMethod'];
};

/**
 * Fetches quotes from all providers for a given set of parameters.
 * Uses the controller's request cache; callers manage the response in local state.
 *
 * @param options - The parameters for fetching quotes.
 * @param options.region - User's region code. If not provided, uses userRegion from state.
 * @param options.fiat - Fiat currency code. If not provided, uses userRegion currency.
 * @param options.assetId - CAIP-19 cryptocurrency identifier.
 * @param options.amount - The amount (in fiat for buy, crypto for sell).
 * @param options.walletAddress - The destination wallet address.
 * @param options.paymentMethods - Array of payment method IDs. If not provided, uses paymentMethods from state.
 * @param options.providers - Optional provider IDs to filter quotes.
 * @param options.autoSelectProvider - When true and `providers` is omitted,
 * resolves a provider that supports `assetId` for this request only (no
 * state mutation). Ignored when `providers` is passed.
 * @param options.preferredProviderIds - Optional provider IDs to prefer
 * during auto-selection, in priority order (e.g. derived by the caller
 * from completed-order history). Only used when `autoSelectProvider` is
 * true and `providers` is omitted.
 * @param options.restrictToKnownOrNativeProviders - Headless-buy v0 gating. When
 * true, auto-selection resolves only a native provider, and an explicitly
 * passed `providers` list is filtered to those supporting the region and
 * asset. If nothing qualifies, `getQuotes` returns an empty response
 * instead of quoting other providers.
 * @param options.redirectUrl - Optional redirect URL after order completion.
 * @param options.action - The ramp action type. Defaults to 'buy'.
 * @param options.forceRefresh - Whether to bypass cache.
 * @param options.ttl - Custom TTL for this request.
 * @returns The quotes response containing success, sorted, error, and customActions.
 */
export type RampsControllerGetQuotesAction = {
  type: `RampsController:getQuotes`;
  handler: RampsController['getQuotes'];
};

/**
 * Fetches the best on-ramp quote for a request and, when the resolved
 * provider is Transak Native, reconciles its fees to match what Transak
 * Native actually charges.
 *
 * The aggregator `/quotes` estimate of Transak's fee does not match the
 * native integration. When the resolved provider is Transak Native this
 * fetches the native buy quote (an unauthenticated, API-key-only lookup, so
 * it is safe at estimate time) and rewrites the returned quote's fee fields
 * to its `totalFee`, keeping the aggregator's `networkFee` on the network
 * line and placing the remainder in the provider fee so the breakdown
 * survives and `providerFee + networkFee` still equals the native total. A
 * non-native provider, a failed lookup, or an unusable native fee returns the
 * aggregator quote unchanged.
 *
 * Consumers (e.g. `TransactionPayController`) call this instead of owning the
 * provider check, asset-id parsing, and second native quote themselves.
 *
 * @param options - Quote options; see {@link getQuotes}, plus the fee mode.
 * @param options.amount - Fiat amount for the quote.
 * @param options.assetId - CAIP-19 asset id being bought.
 * @param options.fiat - Optional fiat currency; defaults like {@link getQuotes}.
 * @param options.paymentMethods - Optional payment method ids.
 * @param options.walletAddress - Wallet address receiving the on-ramped asset.
 * @param options.isFeeExcludedFromFiat - Whether Transak adds its fee on top
 * of the fiat amount (`true`, fee-on-top) or carves it out (`false`). Must
 * mirror the eventual checkout mode so the estimate equals the charge.
 * Defaults to `true`.
 * @param options.providers - See {@link getQuotes}.
 * @param options.autoSelectProvider - See {@link getQuotes}.
 * @param options.restrictToKnownOrNativeProviders - See {@link getQuotes}.
 * @param options.preferredProviderIds - See {@link getQuotes}.
 * @param options.region - See {@link getQuotes}.
 * @param options.redirectUrl - See {@link getQuotes}.
 * @param options.action - See {@link getQuotes}.
 * @param options.forceRefresh - See {@link getQuotes}.
 * @param options.ttl - See {@link getQuotes}.
 * @returns The best quote with native-reconciled fees, or `undefined` when
 * no quote is available.
 */
export type RampsControllerGetQuoteWithFeesAction = {
  type: `RampsController:getQuoteWithFees`;
  handler: RampsController['getQuoteWithFees'];
};

/**
 * Adds or updates a V2 order in controller state.
 * If an order with the same internal order code already exists, the incoming
 * fields are merged on top of the existing order so that fields not present
 * in the update (e.g. paymentDetails from the Transak API) are preserved.
 * Unchanged syncable payloads (including unchanged poll results) are ignored
 * so `lastUpdatedAt` is not bumped and User Storage is not rewritten.
 *
 * When network access is denied, the order is still written locally and the
 * remote push is deferred to the next full sync.
 *
 * @param order - The RampsOrder to add or update.
 */
export type RampsControllerAddOrderAction = {
  type: `RampsController:addOrder`;
  handler: RampsController['addOrder'];
};

/**
 * Removes a V2 order from controller state by providerOrderId.
 *
 * When network access is denied, the order is still removed locally and the
 * remote tombstone is deferred to the next full sync.
 *
 * @param providerOrderId - The provider order ID to remove.
 */
export type RampsControllerRemoveOrderAction = {
  type: `RampsController:removeOrder`;
  handler: RampsController['removeOrder'];
};

/**
 * Bidirectionally syncs V2 ramps orders with User Storage.
 * Hosts should call this on unlock / when ramps syncing is enabled.
 *
 * Overlapping calls are coalesced into the in-flight worker. After the worker
 * settles, this method loops when `#orderSyncQueued` is still set so a
 * request that arrived between the worker's last loop check and promise
 * resolution is not dropped.
 */
export type RampsControllerSyncOrdersWithUserStorageAction = {
  type: `RampsController:syncOrdersWithUserStorage`;
  handler: RampsController['syncOrdersWithUserStorage'];
};

/**
 * Adds or updates a local autoramp last-seen cursor (e.g. after create).
 *
 * @param accountOrInput - Full account or create fields.
 * @returns The upserted {@link AutorampAccount}.
 */
export type RampsControllerAddAutorampAction = {
  type: `RampsController:addAutoramp`;
  handler: RampsController['addAutoramp'];
};

/**
 * Creates an autoramp via the neo-bank proxy and applies the returned
 * snapshot as the local last-seen cursor.
 *
 * The vendor `customer_id` is resolved via
 * {@link RampsController.resolveAutorampCustomerId} and injected into the
 * request (any caller-supplied `customer_id` is overwritten). The caller
 * supplies the fiat body. When that body names a source fiat and a
 * recipient wallet, the idempotency key is derived from the `(fiat,
 * destination)` route (`eur-usdc-monad`, `brl-musd-monad`, …), the customer,
 * the wallet, and rejected or cancelled autoramp ids for that same route. A
 * caller-supplied key is used only when the body has no source fiat or
 * recipient address. The key's destination comes from the body's
 * `destination_currency`, or from {@link getDefaultAutorampDestination} when
 * the body names none; the body itself is forwarded unchanged.
 *
 * When the create returns HTTP 409 (conflict), the method refetches the
 * autoramp list and returns the open route stored for the same customer,
 * wallet and `(fiat, destination)` route, or an open route whose stored fiat
 * or destination is unknown. A rejected or cancelled row never resolves a
 * 409. An open candidate whose stored fiat or destination is known and
 * differs throws {@link AutorampDestinationConflictError}, preferring one on
 * the requested fiat. When no candidate is found for the wallet after a 409,
 * an error is thrown with a descriptive message.
 *
 * @param request - CreateAutoramp payload, including the source fiat.
 * @param options - Optional idempotency key forwarded when the body does
 * not identify a fiat route.
 * @param options.idempotencyKey - Value sent as `Idempotency-Key`.
 * @returns The created/updated local {@link AutorampAccount}.
 */
export type RampsControllerCreateAutorampAction = {
  type: `RampsController:createAutoramp`;
  handler: RampsController['createAutoramp'];
};

/**
 * Registers a Money Account wallet with MoonPay Iron via neobank-proxy.
 *
 * @param params - Money Account wallet registration parameters.
 * @param params.address - Monad Money Account address.
 * @returns The registration state, or `{ type: 'lookupUnavailable' }` when
 * the address-list lookup fails (never treated as unregistered).
 */
export type RampsControllerRegisterMoneyAccountWalletAction = {
  type: `RampsController:registerMoneyAccountWallet`;
  handler: RampsController['registerMoneyAccountWallet'];
};

/**
 * Reads VBA onboarding facts. Hosts map the returned
 * {@link VbaOnboardingSnapshot} onto their own funnel; this method does not
 * name screens.
 *
 * The read uses the persisted KYC session. `refreshKyc` performs one
 * session-status GET when a session id is already stored and `finalStatus`
 * is not terminal. `refreshAutoramps` lists autoramps when KYC is approved,
 * unless a stored route already confirms the requested route. A route whose
 * fiat or destination is unknown does not confirm a requested fiat or
 * destination, so it never skips a refresh. An approved session with no
 * usable autoramp returns `needs_wallet_registration` or
 * `needs_source_currency` only when
 * `GET /neobank/customers/{external_id}/external` reports
 * `status: 'Active'`. Any other customer status returns `not_ready`.
 *
 * A route the caller names with `sourceCurrency` and `destination` makes
 * "usable" mean a route for that `(fiat, destination)`: a stored route for
 * another fiat or token is not usable, while a stored route whose fiat or
 * destination is unknown is. When an open route leaves a requested fiat or
 * destination unknown, this lists autoramps so rows persisted before the
 * cursor carried the route can learn it: once per wallet per session without
 * `refreshAutoramps`, and on every call with it, since the refresh was asked
 * for. A failed or still-unsettled fetch falls back to the stored answer, and
 * an unrequested list is not fetched again for that wallet in this session.
 *
 * It does not sign, post a self-hosted address, create an autoramp, or start
 * KYC polling.
 *
 * Overlapping calls for the same wallet and route share one run; a call that
 * names another route runs on its own, since the answer is route-specific.
 *
 * @param params - VBA onboarding parameters.
 * @param params.walletAddress - Monad Money Account wallet address.
 * @param params.refreshKyc - When true, fetch session status once for a
 * non-terminal persisted session. A failed GET keeps that session. Defaults
 * to false.
 * @param params.refreshAutoramps - When true, replace the autoramp cursor
 * from `GET /neobank/autoramps` unless a stored route already confirms the
 * requested route. Defaults to false.
 * @param params.sourceCurrency - Fiat code the usable route must serve. When
 * absent, any stored fiat matches.
 * @param params.destination - Token and chain the usable route must fund.
 * When absent, any stored destination matches.
 * @returns Independent KYC and autoramp facts for the current customer.
 */
export type RampsControllerHydrateVbaOnboardingAction = {
  type: `RampsController:hydrateVbaOnboarding`;
  handler: RampsController['hydrateVbaOnboarding'];
};

/**
 * Removes a local autoramp last-seen cursor by id.
 *
 * @param autorampId - MoonPay autoramp id.
 */
export type RampsControllerRemoveAutorampAction = {
  type: `RampsController:removeAutoramp`;
  handler: RampsController['removeAutoramp'];
};

/**
 * Marks that the UI has already notified for the autoramp's current status.
 *
 * @param autorampId - MoonPay autoramp id.
 */
export type RampsControllerMarkAutorampAsNotifiedAction = {
  type: `RampsController:markAutorampAsNotified`;
  handler: RampsController['markAutorampAsNotified'];
};

/**
 * Applies a remote autoramp snapshot from a websocket / webhook push. A push
 * for a known withdrawal autoramp only updates its status in
 * `withdrawalAutoramps`, and the deposit autoramps stay as they are.
 *
 * @param remote - Remote autoramp snapshot.
 * @returns The updated local account. For a withdrawal autoramp, the
 * snapshot as an account that is not stored in `autoramps`.
 */
export type RampsControllerApplyAutorampStatusFromPushAction = {
  type: `RampsController:applyAutorampStatusFromPush`;
  handler: RampsController['applyAutorampStatusFromPush'];
};

/**
 * Fetches one autoramp from the neo-bank proxy and applies it to the
 * last-seen cursor. Does not recreate a cursor that was removed while the
 * request was in flight.
 *
 * @param autorampId - MoonPay autoramp id.
 * @returns The updated local account, or an unpersisted snapshot if the
 * cursor was removed during the fetch.
 */
export type RampsControllerRefreshAutorampAction = {
  type: `RampsController:refreshAutoramp`;
  handler: RampsController['refreshAutoramp'];
};

/**
 * Fetches the MoonPay customer's rail abilities from the neo-bank proxy and
 * stores them in `vbaCustomerAbilities`. A failed fetch throws and leaves the
 * stored value unchanged.
 *
 * @returns The fetched abilities.
 */
export type RampsControllerRefreshCustomerAbilitiesAction = {
  type: `RampsController:refreshCustomerAbilities`;
  handler: RampsController['refreshCustomerAbilities'];
};

/**
 * Fetches the saved bank accounts, Pix keys and withdrawal autoramps, and
 * replaces `withdrawalAccounts` and `withdrawalAutoramps` with them. Each
 * withdrawal autoramp is linked to its saved account while the account
 * numbers are in memory; only the account id is stored. Overlapping calls
 * share one fetch. When any list fails, the call throws and the stored
 * state stays as it was.
 *
 * @returns The stored withdrawal accounts and autoramps, empty when the
 * state was cleared for another profile during the fetch.
 */
export type RampsControllerRefreshWithdrawalStateAction = {
  type: `RampsController:refreshWithdrawalState`;
  handler: RampsController['refreshWithdrawalState'];
};

/**
 * Loads what the withdraw entry point needs when Money opens: the saved
 * accounts and withdrawal autoramps (see
 * {@link RampsController.refreshWithdrawalState}), the payout abilities in
 * `vbaCustomerAbilities` and the remaining limit in `withdrawalLimit`. The
 * parts load in parallel, and a part whose fetch fails keeps its stored
 * value, so the call does not reject for a failed part. A 404 from the
 * abilities or limit read means there is no customer yet and is not a
 * failure: the limit becomes null and the abilities stay as they are.
 * `withdrawalStateFetchedAt` is set only when every part loads. A call
 * joins a running load that covers all its currencies; otherwise a new load
 * for both sets of currencies starts once the running one ends.
 *
 * A registered account in an open currency with no open withdrawal
 * autoramp, left by an add that stopped early, gets its autoramp here,
 * unless MoonPay rejected the account's last one. A failed create does not
 * fail the load. An account is asked for at most once until the profile
 * changes, once created or refused by the limit.
 *
 * @param params - Load parameters.
 * @param params.payoutCurrencies - The payout currencies open for
 * withdrawals. When empty, nothing is fetched. Otherwise every part loads
 * for every currency.
 * @returns Whether the load was skipped, and the parts that failed.
 */
export type RampsControllerLoadWithdrawalStateAction = {
  type: `RampsController:loadWithdrawalState`;
  handler: RampsController['loadWithdrawalState'];
};

/**
 * Saves a US bank account for withdrawals: registers it with MoonPay, waits
 * until it is `Registered`, creates its withdrawal autoramp (mUSD on Monad
 * to USD by ACH) and waits until MoonPay approves it with a deposit
 * address, then
 * refreshes `withdrawalAccounts` and `withdrawalAutoramps`.
 *
 * An account already saved with the same numbers is reused, and an open
 * withdrawal autoramp already linked to it is returned instead of a new one,
 * so calling again for the same account creates nothing more. Overlapping
 * calls for one account share one add. When MoonPay takes longer than the
 * add waits, it returns with `ready: false` and a later
 * {@link RampsController.loadWithdrawalState} finishes the save.
 *
 * @param details - The account to save.
 * @returns The saved account and its autoramp.
 * @throws {@link WithdrawalAccountError} when the details are refused
 * (`invalid_details`), the account belongs to someone else and the
 * customer may not withdraw to it (`third_party_not_allowed`), MoonPay
 * fails the registration (`registration_failed`) or refuses the autoramp
 * (`limit_reached`, `autoramp_rejected`). Other failed requests are
 * rethrown.
 */
export type RampsControllerAddUsBankWithdrawalAccountAction = {
  type: `RampsController:addUsBankWithdrawalAccount`;
  handler: RampsController['addUsBankWithdrawalAccount'];
};

/**
 * Saves a Pix key for withdrawals, like
 * {@link RampsController.addUsBankWithdrawalAccount}: registers it, waits
 * until it is `Registered`, creates its withdrawal autoramp (mUSD on Monad
 * to BRL by Pix) and waits until MoonPay approves it with a deposit
 * address. A key already saved with the same type is reused.
 *
 * @param details - The key to save.
 * @returns The saved key and its autoramp.
 * @throws {@link WithdrawalAccountError} when the key is refused
 * (`invalid_details`), MoonPay fails the registration
 * (`registration_failed`) or refuses the autoramp (`limit_reached`,
 * `autoramp_rejected`). Other failed requests are rethrown.
 */
export type RampsControllerAddPixWithdrawalAccountAction = {
  type: `RampsController:addPixWithdrawalAccount`;
  handler: RampsController['addPixWithdrawalAccount'];
};

/**
 * Refreshes all known local autoramps from MoonPay.
 * Intended for app resume / unlock catch-up when webhooks were missed.
 *
 * @returns Updated autoramp accounts (failed fetches are skipped).
 */
export type RampsControllerRefreshAutorampsAction = {
  type: `RampsController:refreshAutoramps`;
  handler: RampsController['refreshAutoramps'];
};

/**
 * Fetches the newest page of transactions for one autoramp and calls
 * `trackAutorampTransactionStatusChanged` for each new id or status change.
 *
 * The updated record is written before the callback runs. A failed fetch
 * leaves the record untouched. Concurrent calls for the same autoramp share
 * one request. The first successful fetch seeds the record and calls
 * nothing. When this autoramp was on the cursor at the start of the fetch
 * and was removed before the response is applied (`removeAutoramp`, a cursor
 * replace that drops the id, or a foreign VBA session discard), the record
 * is not restored and the callback is not called. A callback that throws
 * is ignored, so one failing change does not drop the rest of the batch.
 *
 * @param autorampId - MoonPay autoramp id.
 * @returns Transaction summaries from the newest page.
 */
export type RampsControllerRefreshAutorampTransactionsAction = {
  type: `RampsController:refreshAutorampTransactions`;
  handler: RampsController['refreshAutorampTransactions'];
};

/**
 * Starts polling all pending V2 orders at a fixed interval.
 * Each poll cycle iterates orders with non-terminal statuses,
 * respects pollingSecondsMinimum and backoff from error count.
 */
export type RampsControllerStartOrderPollingAction = {
  type: `RampsController:startOrderPolling`;
  handler: RampsController['startOrderPolling'];
};

/**
 * Stops order polling and clears the interval.
 */
export type RampsControllerStopOrderPollingAction = {
  type: `RampsController:stopOrderPolling`;
  handler: RampsController['stopOrderPolling'];
};

/**
 * Fetches the widget data from a quote for redirect providers.
 * Makes a request to the buyURL endpoint via the RampsService to get the
 * actual provider widget URL and optional order ID for polling.
 *
 * @param quote - The quote to fetch the widget URL from.
 * @returns Promise resolving to the full BuyWidget (url, browser, orderId), or null if not available (missing buyURL or empty url in response).
 * @throws Rethrows errors from the RampsService (e.g. HttpError, network failures) so clients can react to fetch failures.
 */
export type RampsControllerGetBuyWidgetDataAction = {
  type: `RampsController:getBuyWidgetData`;
  handler: RampsController['getBuyWidgetData'];
};

/**
 * Fetches the widget data for a quote's hosted-flow fallback (see
 * `getBuyWidgetFallback`), used when an embedded checkout turns the user away.
 *
 * @param fallback - The buy-widget fallback attached to the quote.
 * @param options - Optional request options.
 * @param options.redirectUrl - Where the hosted flow returns to; set as the
 * `redirectUrl` query parameter, replacing any existing value.
 * @returns Promise resolving to the hosted BuyWidget, or null if the fallback has no URL or the response has an empty url.
 * @throws TypeError if the fallback URL is not a valid URL.
 * @throws Rethrows errors from the RampsService (e.g. HttpError, network failures) so clients can react to fetch failures.
 */
export type RampsControllerGetFallbackBuyWidgetDataAction = {
  type: `RampsController:getFallbackBuyWidgetData`;
  handler: RampsController['getFallbackBuyWidgetData'];
};

/**
 * Registers an order ID for polling until the order is created or resolved.
 * Adds a minimal stub order to controller state; the existing order polling
 * will fetch the full order when the provider has created it.
 *
 * When network access is denied, the stub is still written locally and its
 * remote push is deferred to the next full sync.
 *
 * @param params - Object containing order identifiers and wallet info.
 * @param params.orderId - Full order ID (e.g. "/providers/paypal/orders/abc123") or order code.
 * @param params.providerCode - Canonical provider code (e.g. "paypal", "transak").
 * @param params.walletAddress - Wallet address for the order.
 * @param params.chainId - Chain ID for the order (decimal, hex, or CAIP-2). Must be non-empty.
 */
export type RampsControllerAddPrecreatedOrderAction = {
  type: `RampsController:addPrecreatedOrder`;
  handler: RampsController['addPrecreatedOrder'];
};

/**
 * Fetches an order from the unified V2 API endpoint.
 * Returns a normalized RampsOrder for all provider types (aggregator and native).
 *
 * @param providerCode - The provider code (e.g., "transak", "transak-native", "moonpay").
 * @param orderCode - The order identifier.
 * @param wallet - The wallet address associated with the order.
 * @returns The unified order data.
 */
export type RampsControllerGetOrderAction = {
  type: `RampsController:getOrder`;
  handler: RampsController['getOrder'];
};

/**
 * Extracts an order from a provider callback URL.
 * Sends the callback URL to the V2 backend for provider-specific parsing,
 * then fetches the full order. This is the V2 equivalent of the aggregator
 * SDK's `getOrderFromCallback`.
 *
 * @param providerCode - The provider code (e.g., "transak", "moonpay").
 * @param callbackUrl - The full callback URL the provider redirected to.
 * @param wallet - The wallet address associated with the order.
 * @returns The unified order data.
 */
export type RampsControllerGetOrderFromCallbackAction = {
  type: `RampsController:getOrderFromCallback`;
  handler: RampsController['getOrderFromCallback'];
};

/**
 * Sets the Transak API key used for all Transak API requests.
 *
 * @param apiKey - The Transak API key.
 */
export type RampsControllerTransakSetApiKeyAction = {
  type: `RampsController:transakSetApiKey`;
  handler: RampsController['transakSetApiKey'];
};

/**
 * Sets the Transak access token and marks the user as authenticated.
 *
 * @param token - The access token received from Transak auth.
 */
export type RampsControllerTransakSetAccessTokenAction = {
  type: `RampsController:transakSetAccessToken`;
  handler: RampsController['transakSetAccessToken'];
};

/**
 * Clears the Transak access token and marks the user as unauthenticated.
 */
export type RampsControllerTransakClearAccessTokenAction = {
  type: `RampsController:transakClearAccessToken`;
  handler: RampsController['transakClearAccessToken'];
};

/**
 * Updates the Transak authentication flag in controller state.
 *
 * @param isAuthenticated - Whether the user is authenticated with Transak.
 */
export type RampsControllerTransakSetAuthenticatedAction = {
  type: `RampsController:transakSetAuthenticated`;
  handler: RampsController['transakSetAuthenticated'];
};

/**
 * Resets all Transak state back to defaults (unauthenticated, no data).
 */
export type RampsControllerTransakResetStateAction = {
  type: `RampsController:transakResetState`;
  handler: RampsController['transakResetState'];
};

/**
 * Sends a one-time password to the user's email for Transak authentication.
 *
 * @param email - The user's email address.
 * @returns The OTP response containing a state token for verification.
 */
export type RampsControllerTransakSendUserOtpAction = {
  type: `RampsController:transakSendUserOtp`;
  handler: RampsController['transakSendUserOtp'];
};

/**
 * Verifies a one-time password and authenticates the user with Transak.
 * Updates the controller's authentication state on success.
 *
 * @param email - The user's email address.
 * @param verificationCode - The OTP code entered by the user.
 * @param stateToken - The state token from the sendUserOtp response.
 * @returns The access token for subsequent authenticated requests.
 */
export type RampsControllerTransakVerifyUserOtpAction = {
  type: `RampsController:transakVerifyUserOtp`;
  handler: RampsController['transakVerifyUserOtp'];
};

/**
 * Logs the user out of Transak. Clears authentication state and user details
 * regardless of whether the API call succeeds or fails.
 *
 * When network access is denied, the local session is cleared and a message
 * is returned without calling the Transak service.
 *
 * @returns A message indicating the logout result.
 */
export type RampsControllerTransakLogoutAction = {
  type: `RampsController:transakLogout`;
  handler: RampsController['transakLogout'];
};

/**
 * Fetches the authenticated user's details from Transak.
 * Updates the userDetails resource state with loading/success/error states.
 *
 * @returns The user's profile and KYC details.
 */
export type RampsControllerTransakGetUserDetailsAction = {
  type: `RampsController:transakGetUserDetails`;
  handler: RampsController['transakGetUserDetails'];
};

/**
 * Fetches a buy quote from Transak for the given parameters.
 * Updates the buyQuote resource state with loading/success/error states.
 *
 * @param fiatCurrency - The fiat currency code (e.g., "USD").
 * @param cryptoCurrency - The cryptocurrency identifier.
 * @param network - The blockchain network identifier.
 * @param paymentMethod - The payment method identifier.
 * @param fiatAmount - The fiat amount as a string.
 * @param isFeeExcludedFromFiat - Whether fees are added to the fiat amount.
 * Defaults to true to preserve Unified Buy's native Transak behavior.
 * @returns The buy quote with pricing and fee details.
 */
export type RampsControllerTransakGetBuyQuoteAction = {
  type: `RampsController:transakGetBuyQuote`;
  handler: RampsController['transakGetBuyQuote'];
};

/**
 * Fetches the KYC requirement for a given quote.
 * Updates the kycRequirement resource state with loading/success/error states.
 *
 * @param quoteId - The quote ID to check KYC requirements for.
 * @returns The KYC requirement status and whether the user can place an order.
 */
export type RampsControllerTransakGetKycRequirementAction = {
  type: `RampsController:transakGetKycRequirement`;
  handler: RampsController['transakGetKycRequirement'];
};

/**
 * Fetches additional KYC requirements (e.g., ID proof, address proof) for a quote.
 *
 * @param quoteId - The quote ID to check additional requirements for.
 * @returns The list of additional forms required.
 */
export type RampsControllerTransakGetAdditionalRequirementsAction = {
  type: `RampsController:transakGetAdditionalRequirements`;
  handler: RampsController['transakGetAdditionalRequirements'];
};

/**
 * Creates a new order on Transak. If an existing order conflicts (HTTP 409),
 * active orders are cancelled and the creation is retried.
 *
 * @param quoteId - The quote ID to create an order from.
 * @param walletAddress - The destination wallet address.
 * @param paymentMethodId - The payment method to use.
 * @returns The created deposit order.
 */
export type RampsControllerTransakCreateOrderAction = {
  type: `RampsController:transakCreateOrder`;
  handler: RampsController['transakCreateOrder'];
};

/**
 * Fetches an existing order from Transak by order ID.
 *
 * @param orderId - The order ID (deposit format or raw Transak format).
 * @param wallet - The wallet address associated with the order.
 * @param paymentDetails - Optional payment details to attach to the order.
 * @returns The deposit order details.
 */
export type RampsControllerTransakGetOrderAction = {
  type: `RampsController:transakGetOrder`;
  handler: RampsController['transakGetOrder'];
};

/**
 * Fetches the user's spending limits for a given currency and payment method.
 *
 * @param fiatCurrency - The fiat currency code.
 * @param paymentMethod - The payment method identifier.
 * @param kycType - The KYC level type.
 * @returns The user's limits, spending, and remaining amounts.
 */
export type RampsControllerTransakGetUserLimitsAction = {
  type: `RampsController:transakGetUserLimits`;
  handler: RampsController['transakGetUserLimits'];
};

/**
 * Requests a one-time token (OTT) for the Transak payment widget.
 *
 * @returns The OTT response containing the token.
 */
export type RampsControllerTransakRequestOttAction = {
  type: `RampsController:transakRequestOtt`;
  handler: RampsController['transakRequestOtt'];
};

/**
 * Generates a URL for the Transak payment widget with pre-filled parameters.
 *
 * @param ottToken - The one-time token for widget authentication.
 * @param quote - The buy quote to pre-fill in the widget.
 * @param walletAddress - The destination wallet address.
 * @param extraParams - Optional additional URL parameters.
 * @returns The fully constructed widget URL string.
 */
export type RampsControllerTransakGeneratePaymentWidgetUrlAction = {
  type: `RampsController:transakGeneratePaymentWidgetUrl`;
  handler: RampsController['transakGeneratePaymentWidgetUrl'];
};

/**
 * Creates a Transak payment widget URL via the ramps API proxy, which
 * injects the partner API key server-side. Replaces the OTT flow
 * ({@link transakRequestOtt} + {@link transakGeneratePaymentWidgetUrl}).
 *
 * @param quote - The buy quote to pre-fill in the widget.
 * @param walletAddress - The destination wallet address.
 * @param extraParams - Optional additional widget parameters (e.g. theming).
 * @returns The single-use widget URL.
 */
export type RampsControllerTransakCreateWidgetUrlAction = {
  type: `RampsController:transakCreateWidgetUrl`;
  handler: RampsController['transakCreateWidgetUrl'];
};

/**
 * Submits the user's purpose of usage form for KYC compliance.
 *
 * @param purpose - Array of purpose strings selected by the user.
 * @returns A promise that resolves when the form is submitted.
 */
export type RampsControllerTransakSubmitPurposeOfUsageFormAction = {
  type: `RampsController:transakSubmitPurposeOfUsageForm`;
  handler: RampsController['transakSubmitPurposeOfUsageForm'];
};

/**
 * Updates the user's personal or address details on Transak.
 *
 * @param data - The user data fields to update.
 * @returns The API response data.
 */
export type RampsControllerTransakPatchUserAction = {
  type: `RampsController:transakPatchUser`;
  handler: RampsController['transakPatchUser'];
};

/**
 * Submits the user's SSN for identity verification.
 *
 * @param ssn - The Social Security Number.
 * @param quoteId - The quote ID associated with the order requiring SSN.
 * @returns The API response data.
 */
export type RampsControllerTransakSubmitSsnDetailsAction = {
  type: `RampsController:transakSubmitSsnDetails`;
  handler: RampsController['transakSubmitSsnDetails'];
};

/**
 * Confirms payment for an order after the user has completed payment.
 *
 * @param orderId - The order ID to confirm payment for.
 * @param paymentMethodId - The payment method used.
 * @returns Whether the payment confirmation was successful.
 */
export type RampsControllerTransakConfirmPaymentAction = {
  type: `RampsController:transakConfirmPayment`;
  handler: RampsController['transakConfirmPayment'];
};

/**
 * Translates generic ramps identifiers to Transak-specific identifiers.
 *
 * @param request - The translation request with optional identifiers to translate.
 * @returns The translated Transak-specific identifiers.
 */
export type RampsControllerTransakGetTranslationAction = {
  type: `RampsController:transakGetTranslation`;
  handler: RampsController['transakGetTranslation'];
};

/**
 * Checks the status of an ID proof submission for KYC.
 *
 * @param workFlowRunId - The workflow run ID to check status for.
 * @returns The current ID proof status.
 */
export type RampsControllerTransakGetIdProofStatusAction = {
  type: `RampsController:transakGetIdProofStatus`;
  handler: RampsController['transakGetIdProofStatus'];
};

/**
 * Cancels a specific Transak order.
 *
 * @param depositOrderId - The deposit order ID to cancel.
 * @returns A promise that resolves when the order is cancelled.
 */
export type RampsControllerTransakCancelOrderAction = {
  type: `RampsController:transakCancelOrder`;
  handler: RampsController['transakCancelOrder'];
};

/**
 * Cancels all active Transak orders. Individual cancellation failures
 * are collected and returned rather than thrown.
 *
 * @returns An array of errors from any failed cancellations (empty if all succeeded).
 */
export type RampsControllerTransakCancelAllActiveOrdersAction = {
  type: `RampsController:transakCancelAllActiveOrders`;
  handler: RampsController['transakCancelAllActiveOrders'];
};

/**
 * Fetches all active Transak orders for the authenticated user.
 *
 * @returns The list of active orders.
 */
export type RampsControllerTransakGetActiveOrdersAction = {
  type: `RampsController:transakGetActiveOrders`;
  handler: RampsController['transakGetActiveOrders'];
};

/**
 * Submits MiCA consent for the authenticated user.
 *
 * @param consentedAt - ISO 8601 timestamp of consent.
 * @returns The submission response containing the status.
 */
export type RampsControllerTransakSubmitMicaConsentAction = {
  type: `RampsController:transakSubmitMicaConsent`;
  handler: RampsController['transakSubmitMicaConsent'];
};

/**
 * Submits source of income details for the authenticated user.
 *
 * @param monthlyVolume - Expected monthly transaction volume.
 * @param sourceOfFundsType - Source of funds (e.g., "salary", "business_income").
 * @returns The submission response containing the status.
 */
export type RampsControllerTransakSubmitSourceOfIncomeAction = {
  type: `RampsController:transakSubmitSourceOfIncome`;
  handler: RampsController['transakSubmitSourceOfIncome'];
};

/**
 * Submits additional nationality details for the authenticated user.
 *
 * @param employmentStatus - Employment status (e.g., "employed", "self_employed").
 * @param countryOfCitizenship - ISO 3166-1 alpha-2 country code.
 * @returns The submission response containing the status.
 */
export type RampsControllerTransakSubmitAdditionalDetailsNationalityAction = {
  type: `RampsController:transakSubmitAdditionalDetailsNationality`;
  handler: RampsController['transakSubmitAdditionalDetailsNationality'];
};

/**
 * Union of all RampsController action types.
 */
export type RampsControllerMethodActions =
  | RampsControllerExecuteRequestAction
  | RampsControllerAbortRequestAction
  | RampsControllerGetRequestStateAction
  | RampsControllerSetUserRegionAction
  | RampsControllerSetSelectedProviderAction
  | RampsControllerSetSelectedProviderForAssetAction
  | RampsControllerSelectProviderForAssetAction
  | RampsControllerInitAction
  | RampsControllerGetCountriesAction
  | RampsControllerGetTokensAction
  | RampsControllerGetCanonicalAssetIdAction
  | RampsControllerSetSelectedTokenAction
  | RampsControllerGetProvidersAction
  | RampsControllerGetPaymentMethodsAction
  | RampsControllerGetPaymentMethodsForContextAction
  | RampsControllerSetSelectedPaymentMethodAction
  | RampsControllerGetQuotesAction
  | RampsControllerGetQuoteWithFeesAction
  | RampsControllerAddOrderAction
  | RampsControllerRemoveOrderAction
  | RampsControllerSyncOrdersWithUserStorageAction
  | RampsControllerAddAutorampAction
  | RampsControllerCreateAutorampAction
  | RampsControllerRegisterMoneyAccountWalletAction
  | RampsControllerHydrateVbaOnboardingAction
  | RampsControllerRemoveAutorampAction
  | RampsControllerMarkAutorampAsNotifiedAction
  | RampsControllerApplyAutorampStatusFromPushAction
  | RampsControllerRefreshAutorampAction
  | RampsControllerRefreshCustomerAbilitiesAction
  | RampsControllerRefreshWithdrawalStateAction
  | RampsControllerLoadWithdrawalStateAction
  | RampsControllerAddUsBankWithdrawalAccountAction
  | RampsControllerAddPixWithdrawalAccountAction
  | RampsControllerRefreshAutorampsAction
  | RampsControllerRefreshAutorampTransactionsAction
  | RampsControllerStartOrderPollingAction
  | RampsControllerStopOrderPollingAction
  | RampsControllerGetBuyWidgetDataAction
  | RampsControllerGetFallbackBuyWidgetDataAction
  | RampsControllerAddPrecreatedOrderAction
  | RampsControllerGetOrderAction
  | RampsControllerGetOrderFromCallbackAction
  | RampsControllerTransakSetApiKeyAction
  | RampsControllerTransakSetAccessTokenAction
  | RampsControllerTransakClearAccessTokenAction
  | RampsControllerTransakSetAuthenticatedAction
  | RampsControllerTransakResetStateAction
  | RampsControllerTransakSendUserOtpAction
  | RampsControllerTransakVerifyUserOtpAction
  | RampsControllerTransakLogoutAction
  | RampsControllerTransakGetUserDetailsAction
  | RampsControllerTransakGetBuyQuoteAction
  | RampsControllerTransakGetKycRequirementAction
  | RampsControllerTransakGetAdditionalRequirementsAction
  | RampsControllerTransakCreateOrderAction
  | RampsControllerTransakGetOrderAction
  | RampsControllerTransakGetUserLimitsAction
  | RampsControllerTransakRequestOttAction
  | RampsControllerTransakGeneratePaymentWidgetUrlAction
  | RampsControllerTransakCreateWidgetUrlAction
  | RampsControllerTransakSubmitPurposeOfUsageFormAction
  | RampsControllerTransakPatchUserAction
  | RampsControllerTransakSubmitSsnDetailsAction
  | RampsControllerTransakConfirmPaymentAction
  | RampsControllerTransakGetTranslationAction
  | RampsControllerTransakGetIdProofStatusAction
  | RampsControllerTransakCancelOrderAction
  | RampsControllerTransakCancelAllActiveOrdersAction
  | RampsControllerTransakGetActiveOrdersAction
  | RampsControllerTransakSubmitMicaConsentAction
  | RampsControllerTransakSubmitSourceOfIncomeAction
  | RampsControllerTransakSubmitAdditionalDetailsNationalityAction;
