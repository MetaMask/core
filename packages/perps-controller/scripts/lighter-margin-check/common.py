"""Shared helpers for the Lighter margin-formula checks.

Standard library only. Reads Lighter's public mainnet REST API; no keys.
"""

import json
import urllib.request

BASE = "https://mainnet.zklighter.elliot.ai/api/v1/"

# Markets whose recent trades are sampled for account indexes.
SAMPLE_MARKET_IDS = (0, 1, 2, 3, 5, 7, 10, 24)


def get(path: str):
    """GET a Lighter API path (relative to /api/v1/) and decode the JSON."""
    with urllib.request.urlopen(BASE + path, timeout=20) as response:
        return json.load(response)


def load_markets() -> dict:
    """Perp and spot market details keyed by market_id.

    `maintenance_margin_fraction`, `closeout_margin_fraction` and
    `min_initial_margin_fraction` are in 1/10_000 (120 = 1.2%).
    """
    rows = get("orderBookDetails")["order_book_details"]
    return {row["market_id"]: row for row in rows}


def sample_account_indexes(market_ids=SAMPLE_MARKET_IDS) -> list:
    """Account indexes seen in recent trades; a spread of real retail accounts."""
    indexes = set()
    for market_id in market_ids:
        try:
            trades = get(f"recentTrades?market_id={market_id}&limit=100")["trades"]
        except Exception:  # a market may be empty or rate limited
            continue
        for trade in trades:
            indexes.add(trade["ask_account_id"])
            indexes.add(trade["bid_account_id"])
    return sorted(indexes)


def load_account(index: int):
    """The account row, or None if it is missing or not a standard account."""
    try:
        account = get(f"account?by=index&value={index}")["accounts"][0]
    except Exception:
        return None
    # account_type 0 is a standard account; pools and others differ.
    return account if account.get("account_type") == 0 else None


def open_positions(account: dict, margin_mode: int) -> list:
    """Non-flat positions in one margin mode (0 = cross, 1 = isolated)."""
    return [
        position
        for position in account.get("positions", [])
        if float(position["position"]) != 0 and position["margin_mode"] == margin_mode
    ]
