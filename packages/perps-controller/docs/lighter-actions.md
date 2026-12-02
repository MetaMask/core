[core] perps-controller: Lighter supports position-modify preview and verified Cross margin

Demo: On Lighter, preview a position change on an isolated and a Cross position, then open, adjust and close a Cross position.

Context
LighterProvider already covers market, limit and trigger orders, TP/SL, edit, cancel, margin and leverage. `previewPositionModify` still returns `{status: 'unsupported'}` on Lighter, and Cross margin has not been confirmed on mainnet.

Affected
`@metamask/perps-controller`: `LighterProvider` (`previewPositionModify`, margin mode handling).

Acceptance criteria
AC1 [state] When `previewPositionModify` is called on Lighter with a position, direction, size, price and leverage, it returns a `PositionModifyPreviewResult` (`status: 'open'`, `kind`, `current` and `resulting` margin and liquidation price) built from Lighter's margin fractions with the formula under "Margin formula", for isolated and Cross positions. A value it cannot compute is `{available: false}` with a reason, not a guess. `HyperLiquidProvider.previewPositionModify` is the shape reference.
AC2 [state] When a Lighter order is placed with an explicit `marginMode: 'cross'` and a whole-number leverage of at least 1 on mainnet, the position opens as Cross. After changing its size or leverage, `getPositions` reports a `marginUsed` and a venue-supplied `liquidationPrice` that match Lighter's own UI for the same account (manual run). After closing it, `getPositions` no longer returns the position.
AC3 [state] Each new behavior has a unit test against recorded Lighter fixtures.

Pre-conditions: A funded Lighter mainnet test account (AC2).

Out of scope
`getHistoricalPortfolio` stays unsupported on Lighter and is not advertised; tracked in TAT-4874. Limit orders with TP and SL are tracked in TAT-4873. Batch cancel and close all are tracked in TAT-4872.

Cross liquidation outside the preview: `calculateLiquidationPrice` keeps rejecting Cross (Cross liquidation is account-wide) and `estimateCrossLiquidation` stays `unavailable` on Lighter. Only `previewPositionModify` computes a Cross liquidation price, with the settled formula below. AC2 checks the venue-reported value on live positions.

Adding margin to a Cross position: not a Cross concept on Lighter. "Adjust" in AC2 means changing size or leverage.

Implementation notes
Read the files `AGENTS.md` lists before changing code (development workflow, package guidelines, changelog process). Add a changelog entry under `[Unreleased]` in `packages/perps-controller/CHANGELOG.md`. Test at the `LighterProvider` seam using the builder in `tests/helpers/lighterProvider.ts`. AC2 is a manual mainnet check and is not part of the agent's task. `tests/e2e/lighter.e2e.ts` cannot run it: its trading phases are testnet-only and its only mainnet phase reads markets, prices and candles.

Margin formula (settled)
Source: Lighter's "Liquidations & LLP (Insurance Fund)" docs page, checked against live mainnet `/account` and `/orderBookDetails` with `packages/perps-controller/scripts/lighter-margin-check/`. State it in the PR description.

For market `i` with signed position `s*q` (`s` is +1 or -1) and mark price `mark`:

- `M = maintenance_margin_fraction / 10000` (`120` = 1.2%). `I = max(user-set fraction, min_initial_margin_fraction / 10000)`. A position's `initial_margin_fraction` is a percent string (`"5.00"` = 5%).
- `IMR = sum(q * mark * I)` and `MMR = sum(q * mark * M)`.
- Cross account value `TAV = collateral + sum((mark - entry) * s * q)`. Liquidation starts when `TAV < MMR`.
- Cross liquidation price of position `i`, other positions held at their marks: `P = mark - (TAV - MMR) / (q * (s - M))`. Long: `mark - (TAV - MMR) / (q * (1 - M))`. Short: `mark + (TAV - MMR) / (q * (1 + M))`.
- Isolated is the same with collateral `allocated_margin`: `P = (s * q * entry - allocated_margin) / (q * (s - M))`. `calculateLiquidationPrice` is the special case `allocated_margin = q * entry * I`, so it is only right for a position at entry.
- A result of 0 or below means no liquidation price (Core reports `null`).

Checked on about 40 live Cross accounts: IMR, MMR and `cross_asset_value` match the venue to six decimals, and the Cross liquidation price matches the venue's `liquidation_price` (mostly under 1e-6 relative, worst 2.5e-4). Isolated matches to about 1e-5 when collateral is `allocated_margin`; the entry-based model was off by up to 20% where allocated margin had moved.

Open points for AC1

- Mark price: the formulas use mark price (Lighter's `position_value` does too), but Core's market margin cache holds `lastTradePrice` and its types do not carry `mark_price`. Read `mark_price` from `orderBookDetails`.
- Isolated margin on a modify: Lighter's docs say only that isolated collateral is `AllocatedMargin`. How it is allocated or released when a position is added to or reduced is not documented and not verified. Confirm on testnet, or use existing `allocated_margin` plus the added notional times `I` for an add and return unavailable for a reduce or flip.
- Unified accounts with non-USDC collateral: the docs use a "Total Account Liquidation Threshold" there, which is not verified. Return unavailable (`missing_inputs`) for those accounts, and for Cross whenever the account's positions cannot be read.
- Fees and funding are not in the formula. Lighter charges 0 maker and taker fees on standard accounts today, and funding is already in `collateral`.
- Cross versus isolated: the Cross inputs are already readable from the account payload (Core builds a venue-local `crossMarginSummary` from it), so a Lighter Cross preview does not need data Core cannot read. For the resulting Cross position, recompute `TAV` and `MMR` with this position's size, entry and notional replaced and every other Cross position unchanged, then apply the Cross liquidation formula. If the account's positions cannot be read, return unavailable (`missing_inputs`).

Links
Related: TAT-4116, TAT-4319, TAT-4320, TAT-4322 (web-pilot bugs; include only the ones whose root cause is in `perps-controller`, each as its own AC with a testable line).

Split into: TAT-4872 (batch cancel and close all), TAT-4873 (limit order TP and SL), TAT-4874 (portfolio history).
