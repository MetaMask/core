[core] perps-controller: Lighter `getHistoricalPortfolio` returns account value history

Demo: On Lighter, load portfolio history for 1D, 1W and 1M and see account values matching Lighter's own UI.

Context
`LighterProvider.getHistoricalPortfolio` throws because account-value reconstruction needs verified flow semantics. Lighter's `GET /api/v1/pnl` (`by=index`, `resolution` `1h` or `1d`) returns PnL and flow series with no account value field: trade (`trade_pnl`, `trade_spot_pnl`), pool (`pool_pnl`, inflow, outflow), spot and staking flows, and account-level `inflow`/`outflow`. `1h` covers only the last 10 days; `1d` starts 2025-01-01. Zero fields may be omitted. `ignore_transfers` changes the series. Binary-options `portfolio/boPnl` is realized PnL per event, gross of fees, and is out of scope.

Decisions to make first (spike, recorded in the PR description)

- Reconstruction formula from the flow fields to account value.
- `ignore_transfers` setting.
- Behavior for ranges beyond the history window.
- Tolerance versus Lighter's UI (set before AC2).

Affected
`@metamask/perps-controller`: `LighterProvider.getHistoricalPortfolio`, `GetHistoricalPortfolioParams`, `HistoricalPortfolioResult`, Lighter client service, capabilities.

Acceptance criteria
AC1 [state] When `getHistoricalPortfolio` is called on Lighter, it returns the account's value series for the requested range instead of throwing.
AC2 [state] Values match Lighter's UI for a funded mainnet test account within the tolerance chosen above.
AC3 [state] When the PnL response omits zero or optional fields (including `staked_lit`), the decoder treats them as zero and does not fail.
AC4 [state] When the requested range exceeds the venue's window, the result follows the behavior chosen above.
AC5 [state] `LighterProvider` advertises historical portfolio support in capabilities.
AC6 [state] Unit tests cover the reconstruction against recorded `/api/v1/pnl` fixtures.

Pre-conditions: A funded Lighter mainnet test account.

Links
Split from `lighter-actions.md`.
