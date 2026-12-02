[Core] perps-controller: read Lighter account status and balance when another exchange is selected

Demo: With Hyperliquid selected on perps home, the MM Pay transaction page shows each exchange's own balance and gets the Lighter account index from core, with no direct Lighter API call.

Size: S (technical surface, not time). Follow-up to TAT-4756, which merged in core #11746 on Nov 26, 2026 but only works when Lighter is the exchange selected on perps home.

Context
Confirmations needs, on the deposit and withdraw screens, whichever exchange is selected on perps home:

whether the wallet is registered with Lighter, and its account index

the Lighter balance and the Hyperliquid balance, each on its own row

What core does today:

getExchangeAccountStatus({ providerId: 'lighter' }) resolves the active provider and throws PROVIDER_NOT_FOUND when another exchange is selected (#hasConflictingProviderRoute).

getAccountState() has no providerId. With Hyperliquid selected it returns only Hyperliquid's account, so the MM Pay page shows the same balance ($7.19 USDC) on both rows.

submitLighterTransfer (core #11754) already reads this.providers.get('lighter') whichever exchange is selected. This ticket uses the same approach.

Until this ships, Confirmations calls Lighter's /api/v1/accountsByL1Address directly from Mobile (metamask-mobile #40124).

Scope
getExchangeAccountStatus({ providerId }) reads the registered provider for providerId (this.providers.get(providerId)) instead of the active one. Unknown or unregistered providers still throw PROVIDER_NOT_FOUND.

GetAccountStateParams gains an optional providerId. When it is set, getAccountState returns that provider's account. Without it, behavior is unchanged. (Implementation note, agreed in review: the route lives on the controller-level `PerpsGetAccountStateParams`, so the provider-facing `GetAccountStateParams` stays venue-local and does not advertise the route.)

The Lighter account stream still restarts when a status check finds an account that was not found before (from TAT-4756).

Release @metamask/perps-controller with both changes and a CHANGELOG entry, so Mobile can bump and Confirmations can drop the direct Lighter API call.

Acceptance criteria
AC1 [state] With Hyperliquid active, getExchangeAccountStatus({ providerId: 'lighter' }) returns the Lighter registration and account index instead of throwing.

AC2 [state] With Hyperliquid active, getAccountState({ providerId: 'lighter' }) returns Lighter's balance, and getAccountState({ providerId: 'hyperliquid' }) returns Hyperliquid's. The same holds with Lighter active and in aggregated mode.

AC3 [state] getAccountState() without providerId returns the same result as before.

AC4 [state] An unknown or unregistered providerId throws PROVIDER_NOT_FOUND from both methods.

AC5 [state] A @metamask/perps-controller release containing this change is published, with a CHANGELOG entry.
