"""Check the Cross liquidation price formula against Lighter's `liquidation_price`.

For position i (signed size s*q), holding every other position at its mark:

  TAV(P) = A + s*q*P,  A = collateral + sum_{j!=i} uPnL_j - s*q*entry_i
  MMR(P) = B + q*M_i*P, B = sum_{j!=i} position_value_j * M_j
  liquidation when TAV(P) = MMR(P)  =>  P = (B - A) / (q * (s - M_i))

Only accounts with at most 3 Cross positions are printed. A venue value of 0
means no liquidation price (the formula would be negative or unreachable).

Usage: python3 cross_liquidation.py [max_positions]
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
        positions = open_positions(account, 0)
        if not positions or len(positions) > 3:
            continue
        collateral = float(account["collateral"])
        pnls = [float(p["unrealized_pnl"]) for p in positions]
        values = [float(p["position_value"]) for p in positions]
        maintenance = [
            markets[p["market_id"]]["maintenance_margin_fraction"] / 10_000 for p in positions
        ]
        for i, position in enumerate(positions):
            venue = float(position["liquidation_price"])
            if venue <= 0:
                continue
            size = float(position["position"])
            sign = position["sign"]
            entry = float(position["avg_entry_price"])
            a = collateral + sum(p for j, p in enumerate(pnls) if j != i) - sign * size * entry
            b = sum(v * m for j, (v, m) in enumerate(zip(values, maintenance)) if j != i)
            computed = (b - a) / (size * (sign - maintenance[i]))
            print(
                f"{index} {position['symbol']} s={sign:+d}"
                f" venue={venue:.6f} calc={computed:.6f}"
                f" rel_err={abs(computed - venue) / venue:.2e}"
            )
            printed += 1


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 30)
