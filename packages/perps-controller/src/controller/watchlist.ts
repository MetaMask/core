import type { PerpsWatchlistMarkets } from '@metamask/authenticated-user-storage';

import type { PerpsActiveProviderMode } from '../types/index.js';

/**
 * Maps an active provider mode to the corresponding exchange key used in the
 * AUS {@link PerpsWatchlistMarkets} schema.
 *
 * Returns `null` for modes that are not yet represented in the AUS schema
 * (e.g. `'aggregated'`), which signals callers to skip remote sync and fall
 * back to local state only.  Add new entries here as additional DEX providers
 * gain AUS watchlist support.
 *
 * @param activeProvider - The current active provider mode from controller state.
 * @returns The matching `PerpsWatchlistMarkets` key, or `null` if unsupported.
 */
export function resolveWatchlistExchangeKey(
  activeProvider: PerpsActiveProviderMode,
): keyof PerpsWatchlistMarkets | null {
  const map: Partial<
    Record<PerpsActiveProviderMode, keyof PerpsWatchlistMarkets>
  > = {
    hyperliquid: 'hyperliquid',
  };
  return map[activeProvider] ?? null;
}

/** A watchlist toggle, recorded so it can be replayed onto a remote list. */
export type WatchlistEdit = {
  network: 'testnet' | 'mainnet';
  symbol: string;
  add: boolean;
};

/**
 * Apply watchlist toggles, in order, on top of a watchlist.
 *
 * @param watchlist - The watchlist to start from.
 * @param watchlist.testnet - Testnet symbols.
 * @param watchlist.mainnet - Mainnet symbols.
 * @param edits - Toggles to apply.
 * @returns A new watchlist with the toggles applied.
 */
export function applyWatchlistEdits(
  watchlist: { testnet: string[]; mainnet: string[] },
  edits: WatchlistEdit[],
): { testnet: string[]; mainnet: string[] } {
  const result = {
    testnet: [...watchlist.testnet],
    mainnet: [...watchlist.mainnet],
  };
  for (const { network, symbol, add } of edits) {
    const rest = result[network].filter(
      (marketSymbol) => marketSymbol !== symbol,
    );
    result[network] = add ? [...rest, symbol] : rest;
  }
  return result;
}
