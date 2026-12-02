"""Check the isolated liquidation price formula against Lighter's `liquidation_price`.

Collateral is `allocated_margin`:

  P = (s*q*entry - allocated_margin) / (q * (s - M))

also printed: the entry-based model (collateral = q*entry*I), which equals the
formula only while allocated margin has not moved from the initial margin:

  long  P = entry*(1 - I)/(1 - M)
  short P = entry*(1 + I)/(1 + M)

A venue value of 0 means no liquidation price.

Usage: python3 isolated_liquidation.py [max_positions]
"""

import sys

from common import load_account, load_markets, open_positions, sample_account_indexes


def main(max_positions: int) -> None:
    markets = load_markets()
    printed = 0
    for index in sample_account_indexes():
        if printed >= max_positions:
            break
        account = load_account(index)
        if account is None:
            continue
        for position in open_positions(account, 1):
            size = float(position["position"])
            sign = position["sign"]
            entry = float(position["avg_entry_price"])
            maintenance = markets[position["market_id"]]["maintenance_margin_fraction"] / 10_000
            initial = float(position["initial_margin_fraction"]) / 100
            allocated = float(position["allocated_margin"])
            venue = float(position["liquidation_price"])
            formula = (sign * size * entry - allocated) / (size * (sign - maintenance))
            entry_model = (
                entry * (1 - initial) / (1 - maintenance)
                if sign == 1
                else entry * (1 + initial) / (1 + maintenance)
            )
            print(
                f"{index} {position['symbol']} s={sign:+d}"
                f" allocated={allocated:.4f} q*entry*I={size * entry * initial:.4f}"
                f" venue={venue:.6f} formula={formula:.6f} entry_model={entry_model:.6f}"
            )
            printed += 1


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 14)
