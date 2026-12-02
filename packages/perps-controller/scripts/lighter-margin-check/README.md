# Lighter margin formula checks

Scripts that test the margin formulas `LighterProvider.previewPositionModify` (TAT-4399) relies on against Lighter's live mainnet API. They read public endpoints only (`orderBookDetails`, `recentTrades`, `account`), need no keys and use the Python 3 standard library.

The formulas come from Lighter's "Liquidations & LLP (Insurance Fund)" docs page.

| Script                    | Checks                                                                                                                                                        |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cross_requirements.py`   | `IMR`, `MMR` and Cross account value against `cross_initial_margin_requirement`, `cross_maintenance_margin_requirement` and `cross_asset_value`.              |
| `cross_liquidation.py`    | The Cross liquidation price against the venue's `liquidation_price`.                                                                                          |
| `isolated_liquidation.py` | The isolated liquidation price (collateral = `allocated_margin`) against `liquidation_price`, next to the entry-based model `calculateLiquidationPrice` uses. |

```bash
cd packages/perps-controller/scripts/lighter-margin-check
python3 cross_requirements.py [max_accounts]
python3 cross_liquidation.py [max_positions]
python3 isolated_liquidation.py [max_positions]
```

Each run samples accounts from recent trades, so results differ between runs. Small residuals (under 1e-4) come from marks and funding moving between the two requests.

## Units

- `maintenance_margin_fraction`, `closeout_margin_fraction`, `min_initial_margin_fraction`: 1/10,000 (`120` = 1.2%).
- Position `initial_margin_fraction`: a percent string (`"5.00"` = 5%).
- A venue `liquidation_price` of `0` means none.

## Not covered

Accounts with non-USDC margin assets (the docs use a "Total Account Liquidation Threshold" there), and how isolated margin is allocated or released when a position is added to or reduced.
