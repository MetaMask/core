# TAT-4756 — [Core] Perps: Lighter account status for deposit and withdraw

> Spec written with the `to-spec` skill from `docs/tat-4756-account-status.md` and a read of `@metamask/perps-controller` on branch `TAT-4407-perps-data-layer` (base `780f706e3b3`). Split from TAT-4406 so the Confirmations deposit and withdraw flows don't wait on the rest of it.
>
> **Size:** S. **Labels:** `ready-for-agent`. **Parent:** TAT-4406. **Consumers:** TAT-4375, TAT-4417, TAT-4420 (Confirmations). **Ships to Mobile via:** TAT-4407.

## Problem Statement

The Confirmations deposit and withdraw flows need to know three things about the selected wallet on Lighter: whether it has a Lighter account, its account index, and its balance.

- **Registration and account index are private.** The Lighter provider already resolves both internally when it looks up the wallet's account, but no public controller action exposes them. The only public path that reports "no account" is `prepareTradingWallet` (`EXCHANGE_ACCOUNT_NOT_FOUND`), and it also starts API-key registration signing, so a deposit screen can't call it just to read status.
- **Balance can't tell "unregistered" from "empty".** Balance is already public (`getAccountState()` → `providerStates.lighter`, and `perpsBalances` per venue in controller state). A wallet with no Lighter account reads as an empty account state ($0), the same as a registered account with $0.
- **First deposit leaves the live balance stuck at $0.** A first deposit creates the Lighter account, which takes about 2–3 minutes. The Lighter account stream resolves the account index once when it starts, because its channels are keyed by that index. If the account doesn't exist yet, the stream emits the empty account state and stops without retrying. After the account is created, every account, position, order and fill subscriber stays at $0 or empty until something reconnects the stream. HyperLiquid detects deposits by watching the live stream for a balance increase, but that can't work here, because Lighter has no stream to watch until the account exists.

## Solution

From the Confirmations engineer's point of view:

- They call one read-only controller action, `PerpsController:getExchangeAccountStatus` with `{ providerId }`, and get `{ registered: boolean; accountIndex?: number }`. It never asks the user to sign and never registers an API key.
- For a fresh wallet on Lighter it returns `{ registered: false }`. After a first deposit, they poll it about every few seconds for up to about 2–3 minutes. As soon as Lighter has created the account, the next call returns `{ registered: true, accountIndex }`. A "not found" result is never cached, so polling always sees the account once it exists.
- For a venue with no registration step (HyperLiquid) the action returns `{ registered: true }`, so callers don't need venue-specific branches.
- When the status check finds the new account, live subscribers already open on that wallet (account, positions, orders, fills) start getting real Lighter data without a reconnect. The deposit screen just keeps its existing account subscription, or reads `providerStates.lighter`, and sees the balance arrive.
- A real Lighter failure (network, malformed data, anything other than "account not found") throws instead of reporting `registered: false`, so a flaky API never tells the user to register an account they already have.

## User Stories

### Registration status

1. As a Confirmations engineer, I want a public controller action that reports whether the selected wallet has a Lighter account, so that I can choose between the first-deposit and returning-user flows.
2. As a Confirmations engineer, I want the action to return the Lighter master account index when the wallet is registered, so that I can build the deposit and withdraw transactions for that account.
3. As a Confirmations engineer, I want the action to be read-only, with no signature prompts and no API-key registration, so that I can call it while a screen loads without disturbing the user.
4. As a Confirmations engineer, I want the action available through the messenger as `PerpsController:getExchangeAccountStatus` with an exported action type, so that Mobile can call it the same way as other Perps actions.
5. As a Confirmations engineer, I want to pass `providerId: 'lighter'` and reach Lighter even when the controller is in aggregated mode, so that I don't depend on which venue is the default.
6. As a Confirmations engineer, I want an unknown or unregistered `providerId` to fail with `PROVIDER_NOT_FOUND`, so that a routing mistake is obvious and never reads as "not registered".
7. As a Confirmations engineer, I want HyperLiquid to report `{ registered: true }`, so that my code can call the same action for every venue.
8. As a Confirmations engineer, I want a Lighter failure other than "account not found" to throw, so that a temporary outage never tells the user to register an account they already have.
9. As a Confirmations engineer, I want Premium accounts and accounts not owned by the selected wallet to be rejected exactly as they are for trading, so that status never reports an account the wallet can't use.
10. As a Perps user with a Lighter account, I want the app to recognise my account straight away, so that I'm not sent through a first-deposit flow I don't need.

### First deposit

11. As a Confirmations engineer, I want a "not registered" answer to never be cached, so that polling after a first deposit sees the account as soon as Lighter creates it.
12. As a Confirmations engineer, I want the JSDoc to tell me to poll after a first deposit (about 2–3 minutes) until `registered` is true, and where the balance comes from after that, so that I implement the supported pattern without reading provider internals.
13. As a Perps user making my first Lighter deposit, I want the deposit screen to show that my account is ready once Lighter creates it, so that I know the deposit worked.
14. As a Perps user making my first Lighter deposit, I want my Lighter balance to appear without restarting the app or reopening Perps, so that I can trade right away.
15. As a Perps user making my first Lighter deposit, I want my positions, orders and fills on Lighter to go live as well, not just my balance, so that the whole Perps UI is consistent.
16. As a Confirmations engineer, I want the live stream to recover whenever any lookup finds the account, not only my status call, so that the stream doesn't depend on which screen happened to look up the account first.

### Account switching and safety

17. As a Perps user who switches accounts while a status check is running, I want the result never to show my previous account's index, so that I never deposit to or withdraw from the wrong account.
18. As a Perps user who switches accounts while a status check is running, I want no live channels opened for the wallet I just left, so that its data never shows up under my new wallet.
19. As a Perps user, I want a status check on one wallet never to cache another wallet's index, so that a later trade can't use the wrong account.
20. As a Perps user with no live subscribers open, I want a status check not to open account channels on its own, so that a plain read doesn't start background streams.
21. As a Mobile engineer, I want the change published in a release or preview build of `@metamask/perps-controller` with a CHANGELOG entry, so that I can pin it in TAT-4407.

## Implementation Decisions

### Public contract

- **New controller method and messenger action:** `PerpsController.getExchangeAccountStatus(params)`, exposed as `PerpsController:getExchangeAccountStatus`, and added to the list of methods the messenger exposes. The action type is generated in the method action types file and exported from the package index. The name follows the proposal in the ticket. Keep it unless review asks for a change.
- **Params and result types (new, exported):**

  ```ts
  type GetExchangeAccountStatusParams = { providerId: PerpsProviderType };
  type ExchangeAccountStatus = { registered: boolean; accountIndex?: number };
  ```

  `providerId` is required. Confirmations always knows which venue it is depositing to, and a required venue avoids routing through the default provider by accident. `accountIndex` is only set when `registered` is true and the venue has an account index. HyperLiquid leaves it out.
- **Optional provider hook:** add `getExchangeAccountStatus?(params): Promise<ExchangeAccountStatus>` to the `PerpsProvider` interface, next to `getAccountSupport`, with the same "optional; omitted means no registration step" doc.

### Routing (same shape as `getAccountSupport`)

- **Controller:** wait for the active provider to be ready. If the requested `providerId` conflicts with the active direct provider, throw `PROVIDER_NOT_FOUND`. Otherwise call the provider's hook if it has one, or return `{ registered: true }` if it doesn't.
- **Aggregated provider:** resolve the explicit `providerId` to the registered venue through the same lookup `getAccountSupport` uses. Because `providerId` is required, the default-provider fallback never applies. An unknown venue throws `PROVIDER_NOT_FOUND`. Forward the call to the venue's hook if it has one, or return `{ registered: true }` if it doesn't.
- **HyperLiquid:** no change. It doesn't implement the hook, so it gets the `{ registered: true }` default.

### Lighter provider

- **Public `getExchangeAccountStatus`** reuses the existing private account-index resolution (the same lookup that already handles the configured-index path, the address lookup, choosing the lowest-index sub-account as master, the Standard-account check, the ownership check, and the session-generation retry on account switch). Map the result:
  - The account resolves → `{ registered: true, accountIndex }`.
  - The "account not found" error (Lighter code 21100, or an empty sub-account list) → `{ registered: false }`.
  - Anything else (transport error, other `LighterApiError` codes, Premium account, ownership mismatch, malformed index, no bound wallet) → rethrow unchanged.
- **Read-only:** the path must not reach auth-token creation, API-key registration, signing, nonce handling, or any `prepareTradingWallet` code.
- **No negative caching:** the cached account index is set only when an account resolves. Not-found leaves it null, so the next call queries Lighter again. A resolved index stays cached for the wallet binding, and every successful status call after that is served from the cache.
- **Account-switch safety:** a call that started on wallet A and finishes after a switch to wallet B must never return A's index. The existing generation check in the resolver (re-bind, compare generation, retry) handles this. The public method adds no cache of its own.

### Restarting the account stream when the account appears

- **Trigger:** the account index goes from unresolved to resolved for the current wallet binding, *and* the account-channel setup for that binding has already settled on "not found". Today that setup emits the empty state and clears its in-flight promise, so nothing retries it.
- **Where:** in the one place the provider records a newly resolved index for the bound wallet, so every path that resolves it triggers the restart. That covers the status action, the account-index resolver used by trading and reads, and the recovery-inventory lookup, which also sets the index. Do not limit the restart to the status method.
- **What:** if any account-scoped subscriber exists (account, positions, orders, fills) and no account-channel setup is in flight, run the existing account-channel setup again. It requests `user_stats`, `account_all_positions`, `account_all_trades` and the authenticated `account_all_orders` channels for the new index, and existing subscribers receive the venue's snapshots through their current callbacks. If nobody is subscribed, do nothing. A later subscriber triggers setup on its own.
- **Binding guard:** capture the session generation and bound address before the lookup. Only restart if both still match after it. If the wallet switched, do not request channels for the old wallet. The switch already runs its own reset and rebuild for the new wallet.
- **Track the not-found result explicitly** for the current binding, for example a flag set where the setup emits the not-found reset and cleared on wallet rebind or disconnect. Don't infer it from the in-flight promise being null, so an idle provider doesn't start channels just because a lookup ran.
- **Disconnected provider:** if the provider is disconnected, never restart.

### Docs and release

- JSDoc on the controller method, the provider hook and the Lighter implementation must say: read-only, no signatures; after a first deposit, poll until `registered` is true (account creation takes about 2–3 minutes); after that, balance arrives on the live account stream (`subscribeToAccount`) or in `getAccountState().providerStates.lighter` and the per-venue `perpsBalances`. No new balance method; no push event for account creation.
- CHANGELOG entry under **Unreleased → Added** in `@metamask/perps-controller` describing the new action, its types, and the provider hook. Add a **Fixed** entry for the Lighter account stream now recovering when the account is created after subscribe. Link the PR.
- Publish a release or preview build that Mobile can pin (AC6).

## Testing Decisions

- **What makes a good test here:** assert observable behaviour through public methods: the returned status, errors thrown, which mocked Lighter endpoints were or weren't called, which WebSocket channels were requested, and what subscriber callbacks received. Do not assert private fields or the internal resolver's call count.
- **Seam 1 — Lighter provider (confirmed with the user).** Use the existing Lighter provider test harness (`tests/helpers/lighterProvider`) with mocked client service and mocked WebSocket, as in the `LighterProvider.streaming-and-session`, `stream-lifecycle` and `reads-and-orders` tests. Put the new tests in a new `LighterProvider.account-status` test file. Cover:
  - AC1: a 21100 error and an empty sub-account list each return `{ registered: false }`. A resolving lookup returns `{ registered: true, accountIndex }` with the lowest-index sub-account.
  - AC2: first call not-found, then the mock starts returning an account, and the second call returns registered with the index.
  - AC3: no signer, auth-token, API-key or nonce mock is called during the status call, either when registered or when not.
  - AC4 (switch): the wallet switches while the lookup is pending. The result is never the previous wallet's index.
  - AC5: a non-21100 `LighterApiError` and a transport error each reject. Premium and foreign-owner accounts reject.
  - AC7: open `subscribeToAccount` (and a position or order subscriber) on a wallet with no account, and get the empty state. Then a status check finds the account. The `user_stats/{index}` and the other account channels are requested, and a pushed `user_stats` frame reaches the original subscriber without a reconnect. Run the same flow through a non-status lookup (for example, a read that resolves the index). A wallet switch during the check requests no channels for the old index. With no subscribers, a status check requests no account channels.
- **Seam 2 — routing (confirmed with the user).** Use controller and aggregated-provider tests with mock providers, as in the existing `getAccountSupport` tests in `PerpsController.default-provider` and `AggregatedPerpsProvider` tests. Cover:
  - AC4 routing: in aggregated mode `providerId: 'lighter'` reaches the Lighter mock's hook; an unknown venue throws `PROVIDER_NOT_FOUND`; in direct mode a conflicting `providerId` throws `PROVIDER_NOT_FOUND`.
  - A provider without the hook (HyperLiquid) returns `{ registered: true }`.
  - AC6: `tests/public-api.test.ts` asserts the messenger action name and that the method exists, as it does for `getAccountSupport`.
- Keep coverage thresholds passing (`yarn workspace @metamask/perps-controller run test:coverage`), and run lint and `yarn changelog:validate`.

## Out of Scope

- Deposit routes, withdrawals, cross-venue transfers and `_signTransfer` (the rest of TAT-4406).
- A core push event or messenger event for account creation. Polling the status action is the supported path.
- A new balance method. Balance stays on `getAccountState()`, `providerStates.lighter`, `perpsBalances` and the account stream.
- Background polling inside core for account creation. Only an explicit lookup triggers the stream restart.
- The Mobile package bump and UI wiring (TAT-4407, and the Confirmations tickets).
- Changing `prepareTradingWallet` or API-key registration behaviour.

## Further Notes

- **Acceptance criteria (from the ticket):**
  - **AC1:** a wallet without an account returns `{ registered: false }`. Once the account exists, it returns `{ registered: true, accountIndex }` with the master index.
  - **AC2:** a not-found result isn't cached.
  - **AC3:** the action requests no signatures and registers no API key.
  - **AC4:** aggregated routing works and an unknown venue fails with `PROVIDER_NOT_FOUND`. An account switch during the read never returns the previous account's index.
  - **AC5:** a non-21100 error throws.
  - **AC6:** the action is exported, the CHANGELOG has an entry, and a build is published.
  - **AC7:** an open subscriber gets live state once a status check finds the account. A switch during the check subscribes nothing for the old wallet.
- **Manual pre-conditions:** one wallet with a Lighter mainnet account and one fresh wallet without one.
- **Recovery-inventory path:** the recovery-inventory lookup already caches the index for Standard accounts. It counts as "any other lookup" for the stream restart, so route its caching through the same record-and-restart step.
- **Polling cadence** is the consumer's choice. The JSDoc should suggest a few seconds between calls and stopping after a few minutes. A resolved index is cached, so polling after success costs nothing.
