# Agent task: Read a named exchange’s account independently of Perps home

**Package:** `@metamask/perps-controller` · **Source:** [Lighter non-default brief](./lighter-non-default.md) · **Follow-up to:** TAT-4756 (core #11746)

## Problem Statement

On MM Pay’s deposit and withdraw screens, each exchange row needs its own balance. With Hyperliquid selected on Perps home, `getAccountState()` returns Hyperliquid’s account. Using that result for both rows can show Hyperliquid’s $7.19 USDC as Lighter’s balance too. Naming Lighter in `getExchangeAccountStatus` does not solve the other half of the problem: the controller rejects the request because Lighter is not active. Mobile currently calls Lighter’s `/api/v1/accountsByL1Address` directly to learn whether the wallet is registered and obtain its account index.

## Solution

Let Confirmations name the exchange on each read. It can request Lighter’s status and one account state per balance row without changing Perps home or knowing Lighter’s API. Callers that do not name an exchange keep their existing account view.

## User Stories

1. As a depositor with Hyperliquid selected, I want to see my Lighter registration and account index so that I can deposit without switching exchanges.
2. As a first-time Lighter depositor, I want an unregistered wallet to be distinguishable from an unavailable provider so that Confirmations can show the right next step.
3. As a user depositing or withdrawing, I want each balance row to show funds on that exchange, even in aggregated mode, so that I do not mistake another venue’s funds for available funds.
4. As a Perps home user, I want my exchange selection and account view to stay intact so that I can return from MM Pay to the same balances I was viewing.
5. As a Mobile engineer, I want both reads on the published controller API so that I can remove the client-side Lighter lookup.
6. As an existing controller caller, I want account reads without a venue ID to retain their current meaning so that upgrading the package does not require a migration.

## Implementation Decisions

| Read                                                | Contract                                                                                                                                                                                                                                                                                                                                                       |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `getExchangeAccountStatus({ providerId })`          | The ID is required. Ask the named registered provider about the selected wallet. Preserve `ExchangeAccountStatus`: Lighter returns `{ registered: true, accountIndex }` or `{ registered: false }`. A registered provider without a status hook retains the existing `{ registered: true }` convention. Provider errors are not negative registration results. |
| `getAccountState({ providerId, ... })`              | Add optional `providerId` of type `PerpsProviderType` to the public `GetAccountStateParams`. When supplied, read only that registered venue and return its ordinary `AccountState`. Honor the existing wallet scope and read options; an explicit route must not silently use the standalone or active provider instead.                                       |
| `getAccountState()` or options without `providerId` | Leave the active-provider path intact, including standalone discovery, aggregated account results, and the existing rules for updating the active account snapshot.                                                                                                                                                                                            |

- **Route is not selection.** Resolve an explicit ID against the controller’s provider registry. `submitLighterTransfer` (core #11754) is precedent for looking up a non-active venue, **not** for falling back on a registry miss. Reject unknown IDs and known but unregistered providers with `PROVIDER_NOT_FOUND` from either read. `aggregated` is a view, not a registered venue. Do not query other venues, switch the active/default provider, or let an off-venue result overwrite the home balance.
- **Routing is not discovery.** The controller chooses the provider; Lighter determines wallet registration, owns the index, and resumes the account stream when a previously absent account is found. Delegate to that existing behavior. Do not add signing, a second discovery loop, or controller state for the index.
- **Simple, not just easy.** A familiar active-provider helper is the wrong abstraction for an explicit venue. Compose registry lookup with the two existing reads; keep status and balances as separate operations with plain data results. If logic is shared, share only the lookup, keeping validation pure where possible. Do not consolidate reads into a shape-dependent dispatcher, subclass providers, or add a cache for this task.

## Testing Decisions

Use the **public PerpsController reads** as the primary seam. Extend the existing default-provider routing and account-state tests using two registered providers with deliberately different balances. Assert returned data, rejection codes, and observable home state, not which private helper ran. Keep stream recovery at its existing Lighter provider seam, where the resumed stream is observable. Start with the currently failing cross-venue cases.

| Acceptance check           | Observable result                                                                                                                                                                                                                                           |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC1 — Status across venues | With Hyperliquid active and Lighter registered, requesting Lighter returns the wallet’s Lighter index when present and `{ registered: false }` when absent. Neither outcome changes the selection.                                                          |
| AC2 — Balance routing      | Repeat with Hyperliquid active, Lighter active, and aggregated mode. In **each** mode request both IDs: Lighter returns only Lighter’s balance; Hyperliquid returns only Hyperliquid’s. An off-venue read leaves the active or combined snapshot intact.    |
| AC3 — Compatibility        | Omit `providerId`: direct reads still return the active account, aggregated reads retain their existing combined or single-venue behavior, and existing standalone reads still work. Keep the existing public action names and result types.                |
| AC4 — Missing provider     | Exercise both reads with an unknown runtime ID and with a valid ID absent from the registry. Each rejects with `PROVIDER_NOT_FOUND`; neither returns another venue’s balance or reports an unregistered wallet.                                             |
| TAT-4756 regression        | With an account stream subscribed, a Lighter status check that discovers a previously absent account still resumes that stream. Retain the existing account-status and stream-lifecycle coverage rather than reproducing the transport in controller tests. |

Run the package tests (`yarn workspace @metamask/perps-controller run test run`), type checks, and changelog validation for the implementation.

## Out of Scope

Mobile UI changes, the Mobile dependency bump and removal of its direct API call; changes to write/withdrawal routing, provider registration or feature flags; new balance calculations, aggregate semantics, or Lighter endpoints.

## Further Notes

**AC5 — Release gate:** Add consumer-facing Unreleased changelog entries for the status fix and the optional account-state route. Use the normal package release process. A merged PR is not a published release: record the published `@metamask/perps-controller` version containing both changes for Mobile to consume.

**Downstream demo:** After Mobile adopts that version, leave Hyperliquid selected on Perps home. On an MM Pay deposit or withdraw screen, verify that the two rows show their respective venue balances and that Confirmations gets the Lighter index from core without its own Lighter API request.
