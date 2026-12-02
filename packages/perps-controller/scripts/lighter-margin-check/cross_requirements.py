"""Check the Cross margin requirements against Lighter's own account fields.

  IMR = sum(position_value * initial_margin_fraction)
  MMR = sum(position_value * maintenance_margin_fraction)
  cross account value = collateral + sum(unrealized_pnl)

compared with `cross_initial_margin_requirement`,
`cross_maintenance_margin_requirement` and `cross_asset_value`.

Usage: python3 cross_requirements.py [max_accounts]
"""

import sys

from common import get, load_account, load_markets, open_positions, sample_account_indexes


def main(max_accounts: int) -> None:
    markets = load_markets()
    checked = 0
    for index in sample_account_indexes():
        if checked >= max_accounts:
            break
        account = load_account(index)
        if account is None:
            continue
        positions = open_positions(account, 0)
        if not positions:
            continue
        imr = mmr = unrealized = 0.0
        for position in positions:
            value = float(position["position_value"])
            maintenance = markets[position["market_id"]]["maintenance_margin_fraction"] / 10_000
            initial = float(position["initial_margin_fraction"]) / 100
            imr += value * initial
            mmr += value * maintenance
            unrealized += float(position["unrealized_pnl"])
        collateral = float(account["collateral"])
        print(
            f"{index} n={len(positions)}"
            f" IMR api={float(account['cross_initial_margin_requirement']):.6f} calc={imr:.6f}"
            f" | MMR api={float(account['cross_maintenance_margin_requirement']):.6f} calc={mmr:.6f}"
            f" | crossAV api={float(account['cross_asset_value']):.6f} calc={collateral + unrealized:.6f}"
        )
        checked += 1


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 30)
