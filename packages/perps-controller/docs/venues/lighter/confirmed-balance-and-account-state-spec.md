# Agent Spec: Confirmed Lighter Balance and Account Status State (TAT-5017)

## Problem Statement

Confirmations currently cannot read a confirmed Lighter withdrawable balance or Lighter account registration status from `PerpsController` state via plain Redux selectors:

- `PerpsControllerState.perpsBalances[venue]` stores `totalBalance` and `unrealizedPnl`, but omits `withdrawableBalance`, and is only populated for Lighter when aggregated mode is active.
- `getExchangeAccountStatus({ providerId: 'lighter' })` is an imperative RPC call with no backing controller state.
- As a result, MetaMask Mobile's Confirmations layer added client-side retry loops (`useLighterAccountState` retrying `CLIENT_NOT_INITIALIZED`, `CLIENT_REINITIALIZING`, and `PROVIDER_LIFECYCLE_STALE`), leaked `isLoading` and `isUnavailable` states into the central `useTransactionPayBalance` hook, and introduced a module-level `LighterLookupState` singleton class in `useSyncPerpsLighterTransactionType`.

## Solution

Extend `PerpsController` state and lifecycle management so that:

1. Confirmed per-venue `withdrawableBalance` is stored in controller state (`perpsBalances[venue].withdrawableBalance`) and refreshed for registered venues regardless of which exchange is active on Perps home. Unconfirmed, loading, or failed reads never expose `'0'`—the entry is absent until confirmed.
2. Per-venue account registration status (`exchangeAccountStatuses[venue]`) is stored in non-persisted controller state, scoped to the selected wallet and network, and refreshed inside the controller with built-in initialization/lifecycle handling.
3. Clients read both via plain Redux selectors—removing `useLighterAccountState`, `LighterLookupState`, and loading/unavailable uncertainty from `useTransactionPayBalance`.

## User Stories

1. As a Confirmations developer building `useTransactionPayBalance`, I want to read Lighter's confirmed `withdrawableBalance` from `PerpsController` state via a plain selector, so that the pay balance hook only ever sees confirmed balances and has no loading or retry state.
2. As a user opening a MetaMask Pay confirmation while HyperLiquid is the active exchange on Perps home, I want Lighter's confirmed balance to be available in `PerpsController` state, so that Lighter can be offered as a payment option when I have confirmed funds.
3. As a user whose Lighter balance is still loading or failed to fetch, I want `PerpsController` to omit Lighter's confirmed balance rather than reporting `'0'`, so that Confirmations does not offer Lighter as a payment option until the balance is confirmed.
4. As a user with a confirmed zero Lighter balance (or a confirmed unregistered Lighter account), I want `PerpsController` to distinguish confirmed zero from unavailable/loading, so that UI surfaces never conflate outages with a zero balance.
5. As a user who switches accounts or toggles testnet/mainnet, I want `PerpsController` to immediately clear stale Lighter balance and account registration state and refresh for the new wallet/network, so that Confirmations never displays another account's balance or registration status.
6. As a Confirmations developer building `useSyncPerpsLighterTransactionType`, I want to read Lighter's account registration state (`idle`, `loading`, `ready`, `error`, plus `registered` and `accountIndex` when ready) from `PerpsController` state via a plain selector, so that I can delete the class-level `LighterLookupState` singleton.
7. As a Confirmations developer triggering an on-demand Lighter account status refresh (for example when the user selects Lighter as a deposit destination), I want a controller action that updates `exchangeAccountStatuses.lighter` in controller state while handling in-flight initialization/reinitialization internally, so that clients do not implement retry timers.
8. As a Perps controller maintainer, I want the state additions to be strictly backwards-compatible with persisted state, so that Mobile and Extension do not require a Redux state migration.
9. As a Perps controller maintainer, I want `PerpsController` to remain free of `@metamask/transaction-controller`'s `TransactionType` enum, so that selection-to-`TransactionType` mapping stays in the client.
10. As a Perps Mobile developer, I want existing consumers of `perpsBalances` (portfolio balance, Perps home breakdown, and venue balance rows) to remain unaffected or cleanly handle the optional `withdrawableBalance` field without regressions.

## Implementation Decisions

- **Confirmed balance in `perpsBalances` (backwards-compatible):**
  - Add optional `withdrawableBalance?: string` to each venue entry in `PerpsControllerState.perpsBalances`.
  - Keep `perpsBalances` semantics strict: an entry exists only when the venue's balance is confirmed (`available`). When a venue is loading, uninitialized, or unavailable/errored, do not write `'0'`—delete or omit the entry.
  - Populate `perpsBalances.lighter` (including `withdrawableBalance`) when Lighter is registered, even when HyperLiquid is the active direct provider, so clients no longer need temporary fallbacks.
  - Clear `perpsBalances` on account switch and network change (preserving existing reset behavior).
- **Non-persisted account registration state (`exchangeAccountStatuses`):**
  - Add `exchangeAccountStatuses: Partial<Record<PerpsProviderType, ExchangeAccountStatusState>>` to `PerpsControllerState` with `persist: false`, `includeInStateLogs: true`, `usedInUi: true`, defaulting to `{}`.
  - Discriminated-union state shape (encoding the contract precisely):

```ts
type ExchangeAccountStatusState =
  | { status: 'loading'; accountAddress: string }
  | {
      status: 'ready';
      accountAddress: string;
      registered: boolean;
      accountIndex?: number;
      updatedAt: number;
    }
  | { status: 'error'; accountAddress: string; error: string };
```

- **Controller-owned lifecycle & staleness protection:**
  - `getExchangeAccountStatus({ providerId })` (and any background refresh triggered on init / account switch / network change) writes transitions (`loading` → `ready` | `error`) into `state.exchangeAccountStatuses[providerId]`.
  - Guard writes with the selected trading address and lifecycle generation so a slow response from a previous wallet or network never overwrites current state.
  - Clear `state.exchangeAccountStatuses` on account switch, network change, and provider reset.
  - Handle in-flight initialization/reinitialization inside the controller (`#awaitProviderLifecycleThen`) so clients do not need `INIT_RETRY_DELAY_MS` / `MAX_STALE_RETRIES` loops.
- **No `TransactionType` in Core:**
  - `PerpsController` does not store or emit `@metamask/transaction-controller`'s `TransactionType`. Clients map `(currentType, destination, source)` to `TransactionType` locally (`perps-lighter-transaction-type.ts`) and read `exchangeAccountStatuses.lighter` via plain selectors.
- **Package architecture & code rules compliance:**
  - Put new shared types in a dedicated topic file under `src/types/`, not in `src/types/index.ts`.
  - Keep any new or updated controller action within the 25-line body rule, taking a single named parameter object and returning an object.
  - Update `tests/architecture/public-api.txt` and generated messenger action types.

## Testing Decisions

### Primary Testing Seam

**Use the existing `PerpsController` public API + controller state seam (with registered `LighterProvider` and `HyperLiquidProvider` instances) as the single primary seam.**

- Drive initialization, account switch, network change, direct HyperLiquid mode, direct Lighter mode, and aggregated mode through `PerpsController`, and assert on `controller.state.perpsBalances` and `controller.state.exchangeAccountStatuses`.
- This tests the exact state contract that Mobile Redux selectors read, without coupling tests to private helper methods.

### What Makes a Good Test Here

- Assert only external controller state and returned values:
  - Confirmed Lighter balance (including `'0'`) writes `perpsBalances.lighter.withdrawableBalance` in direct-HyperLiquid, direct-Lighter, and aggregated modes.
  - Loading, uninitialized, or errored Lighter reads leave `perpsBalances.lighter` absent (never `'0'`).
  - `exchangeAccountStatuses.lighter` transitions `loading` → `ready` (`registered: true/false`, optional `accountIndex`) or `error`.
  - Account switch and network change immediately clear both `perpsBalances` and `exchangeAccountStatuses`, and stale in-flight responses from the previous wallet/network are discarded.
  - Unknown or unregistered `providerId` rejects with `PROVIDER_NOT_FOUND` without mutating state.
- Run the package's architecture tests, messenger action-type checks, and `public-api.txt` snapshot verification.

### Prior Art in the Codebase

- Existing `PerpsController` cross-venue account read tests (`TAT-4782` / core `#11862`) testing direct-HyperLiquid, direct-Lighter, and aggregated modes plus wallet/network-switch staleness.
- Existing `PerpsController` `perpsBalances` state update tests around `subscribeToAccount` and account/network resets.

## Out of Scope

- **Lighter L1 deposit/withdraw calldata and transaction builders:** Covered by `TAT-5016` (`deposit-and-withdraw-builders-spec.md`).
- **Mobile adoption & selector wiring:** Deleting `useLighterAccountState.ts`, `LighterLookupState`, temporary `perpsBalances` fallbacks (`usePerpsProviderBalance.ts`, `usePerpsTransferTarget.ts`), and simplifying `useTransactionPayBalance.ts` happen in the paired Mobile PRs validated against a Core preview build.
- **Storing `TransactionType` in `PerpsController` state.**

## Further Notes

- **Client validation mandate:** Implement `TAT-5016` and `TAT-5017` together in a single Core PR, publish a preview build, and validate against MetaMask Mobile (`#41647` + Perps Mobile follow-up, including portfolio/home balance surfaces that read `perpsBalances`) before merging Core.
- **Related tickets:** `TAT-3442` (Lighter Mobile v1.0 epic), `TAT-4782` (prior cross-venue read work, core `#11862`), `TAT-5016` (builders & calldata), `TAT-4375` (Confirmations screens).
