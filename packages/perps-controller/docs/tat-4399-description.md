Summary: [core] perps-controller: Lighter supports position-modify preview and verified Cross margin

**Demo:** On Lighter, preview a position change on an isolated and a Cross position, then open, adjust and close a Cross position.

## Context

LighterProvider already covers market, limit and trigger orders, TP/SL, edit, cancel, margin and leverage. `previewPositionModify` still returns `{status: 'unsupported'}` on Lighter, and Cross margin has not been confirmed on mainnet.

## Affected

`@metamask/perps-controller`: `LighterProvider` (`previewPositionModify`, margin mode handling).

## Acceptance criteria

- AC1 [state] When `previewPositionModify` is called on Lighter with a position, direction, size, price and leverage, it returns a `PositionModifyPreviewResult` (`status: 'open'`, `kind`, `current` and `resulting` margin and liquidation price) built from Lighter's maintenance margin fractions, for isolated and Cross positions. A value it cannot compute is `{available: false}` with a reason, not a guess. `HyperLiquidProvider.previewPositionModify` is the shape reference.
- AC2 [state] A Cross-margin position on Lighter can be opened, adjusted and closed on mainnet with correct reported margin and liquidation values.
- AC3 [state] Each new behavior has a unit test against recorded Lighter fixtures.

**Pre-conditions:** A funded Lighter mainnet test account (AC2).

## Out of scope

`getHistoricalPortfolio` stays unsupported on Lighter and is not advertised; tracked in `lighter-portfolio-history.md`. Limit orders with TP and SL are tracked in `lighter-limit-tpsl.md`. Batch cancel and close all are tracked in `lighter-batch-actions.md`.

## Implementation notes

Read the files `AGENTS.md` lists before changing code (development workflow, package guidelines, changelog process). Add a changelog entry under `[Unreleased]` in `packages/perps-controller/CHANGELOG.md`. Test at the `LighterProvider` seam using the builder in `tests/helpers/lighterProvider.ts`. AC2 is a manual mainnet check and is not part of the agent's task.

## Open points for AC1

- Margin formula: `LighterProvider` already reads `maintenanceMarginFraction` from market details. How Lighter combines it with leverage for liquidation price is not confirmed. Derive it from the Lighter API or docs and state the formula in the PR description.
- Cross versus isolated: the `PositionModifyPreviewParams` docs describe how Hyperliquid margins a Cross position against the account's collateral and every other Cross position. A Lighter Cross preview needs the equivalent account-level data. If it cannot be read, return unavailable (`missing_inputs`) instead of approximating.

## Links

Related: TAT-4116, TAT-4319, TAT-4320, TAT-4322 (web-pilot bugs; include only the ones whose root cause is in `perps-controller`, each as its own AC with a testable line).
