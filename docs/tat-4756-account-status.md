[Core] Perps: Lighter account status for deposit and withdraw

Demo: Confirmations reads whether the wallet has a Lighter account, and its account index, from a public controller action. After a first deposit they poll it until the account exists, and the balance then arrives on the live account stream without a reconnect.

Size: S (technical surface, not time). Split from TAT-4406 on Nov 22, 2026 so the Confirmations deposit and withdraw flows don't wait on the rest of TAT-4406.

Context
Confirmations asked for three reads: is the wallet registered with Lighter, its account index, and its balance. Their first deposit now creates the account, which takes about 2–3 minutes.

Registration and account index: core resolves both today, but privately. LighterProvider.#ensureAccountIndex looks the wallet up with accountsByL1Address, treats Lighter error 21100 or an empty sub-account list as LighterAccountNotFoundError, and caches the index only once it finds one. Nothing public exposes it. prepareTradingWallet returns EXCHANGE_ACCOUNT_NOT_FOUND, but it also starts API-key registration signing, so a deposit screen can't use it.

Balance: already public in @metamask/perps-controller 25.0.0. getAccountState() returns providerStates.lighter, and controller state holds perpsBalances per venue. A wallet with no Lighter account reads as EMPTY_ACCOUNT_STATE ($0), so the balance can't tell "not registered" from "registered with $0". That's why this action is needed. No new balance method.

Why polling, not the live stream: HyperLiquid deposits are detected by watching the live account stream for a balance increase (Mobile usePerpsDepositStatus), because a HyperLiquid account has no registration step. Lighter's account stream can't do that for a first deposit. subscribeToAccount resolves the account index once at setup, because its channels are keyed by it (user_stats/{accountIndex} and others). On LighterAccountNotFoundError it emits EMPTY_ACCOUNT_STATE and stops without retrying (LighterProvider.ts, account channel setup around lines 18685–18760). It stays at $0 after the account is created until something reconnects it.

Scope
PerpsController.getExchangeAccountStatus({ providerId }) returning { registered: boolean; accountIndex?: number }, with the messenger action PerpsController:getExchangeAccountStatus and its exported type. The name is a proposal.

An optional PerpsProvider.getExchangeAccountStatus, routed like getAccountSupport: an explicit providerId reaches that venue in aggregated mode, and an unknown venue fails with PROVIDER_NOT_FOUND. Venues without a registration step (HyperLiquid) don't implement it, and the controller reports { registered: true } for them.

LighterProvider implements it from the same lookup as #ensureAccountIndex, with the same Standard-account and ownership checks. It's read-only: no signatures and no API-key registration. A not-found result is never cached, so a later call sees the account once it exists. A Lighter failure other than not-found throws instead of reporting registered: false.

Restart the account stream when the account appears. When a status check, or any other lookup, finds an account for a wallet whose account stream settled on not-found, set up the Lighter account channels again for that wallet. Existing subscribeToAccount, position and order subscribers then get live data without a reconnect. Only for the same wallet binding: an account switch during the lookup must not subscribe channels for the previous wallet.

JSDoc says to poll after a first deposit (about 2–3 minutes) until registered is true, and that the balance then comes from the account stream or providerStates.lighter.

Pre-conditions: A wallet with a Lighter mainnet account and a fresh wallet without one.

Acceptance criteria
AC1 [state] A wallet without a Lighter account returns { registered: false }. Once the account exists, it returns { registered: true, accountIndex } with the master account index (tests against a mocked API).

AC2 [state] A not-found result isn't cached: a later call after the account appears returns registered: true (test).

AC3 [state] The action requests no signatures and registers no API key (test).

AC4 [state] In aggregated mode, providerId: 'lighter' routes to Lighter, and an unknown venue fails with PROVIDER_NOT_FOUND. An account switch during the read never returns the previous account's index (tests).

AC5 [state] A Lighter API error other than 21100 throws rather than reporting registered: false (test).

AC6 [state] The messenger action is exported, the CHANGELOG has an entry, and a release or preview build that Mobile can pin is published.

AC7 [state] With an account subscriber open on a wallet without an account, once a status check finds the account, the subscriber receives the Lighter account state without a reconnect. A wallet switch during that check subscribes nothing for the old wallet (tests).

Out of scope
Deposit routes, withdrawals, cross-venue transfers and _signTransfer (the rest of TAT-4406).

A core push event for account creation. Polling the status action is the supported path.

The Mobile package bump (TAT-4407).

Links
Parent: TAT-4406.

Consumers: Confirmations deposit and withdraw flows (TAT-4375, TAT-4417, TAT-4420).

Mobile bump that ships it: TAT-4407.
