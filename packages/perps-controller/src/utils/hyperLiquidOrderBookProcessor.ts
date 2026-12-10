import type { BboWsEvent, L2BookResponse } from '@nktkas/hyperliquid';

import type { PriceUpdate } from '../types/index.js';

/**
 * HyperLiquid Order Book Processor
 *
 * Utility functions for processing Level 2 order book data from HyperLiquid WebSocket.
 * Extracts best bid/ask prices, calculates spreads, and updates caches.
 */

/**
 * Order book cache entry structure
 */
export type OrderBookCacheEntry = {
  bestBid?: string;
  bestAsk?: string;
  spread?: string;
  lastUpdated: number;
};

/**
 * Parameters for processing L2 book data
 */
export type ProcessL2BookDataParams = {
  symbol: string;
  data: L2BookResponse;
  orderBookCache: Map<string, OrderBookCacheEntry>;
  cachedPriceData: Map<string, PriceUpdate> | null;
  createPriceUpdate: (symbol: string, price: string) => PriceUpdate;
  /**
   * Notify price subscribers. Called with the changed symbol when
   * `scopeToChangedQuote` is set, otherwise with no argument.
   */
  notifySubscribers: (changedSymbols?: Set<string>) => void;
  /**
   * Publish only when the quote differs from the one already in the price
   * cache, and notify only this symbol's subscribers. Off by default: every
   * frame then publishes and notifies all subscribers.
   */
  scopeToChangedQuote?: boolean;
};

export type ProcessBboDataParams = {
  symbol: string;
  data: BboWsEvent;
  orderBookCache: Map<string, OrderBookCacheEntry>;
  cachedPriceData: Map<string, PriceUpdate> | null;
  createPriceUpdate: (symbol: string, price: string) => PriceUpdate;
  /**
   * Notify price subscribers. Called with the changed symbol when
   * `scopeToChangedQuote` is set, otherwise with no argument.
   */
  notifySubscribers: (changedSymbols?: Set<string>) => void;
  /**
   * Publish only when the quote differs from the one already in the price
   * cache, and notify only this symbol's subscribers. Off by default: every
   * frame then publishes and notifies all subscribers.
   */
  scopeToChangedQuote?: boolean;
};

/**
 * Process Level 2 order book data and update caches
 *
 * Extracts best bid/ask prices from order book levels, calculates spread,
 * and updates the order book cache and price data cache.
 *
 * @param params - Processing parameters
 */
export function processL2BookData(params: ProcessL2BookDataParams): void {
  const {
    symbol,
    data,
    orderBookCache,
    cachedPriceData,
    createPriceUpdate,
    notifySubscribers,
    scopeToChangedQuote,
  } = params;

  if (data?.coin !== symbol || !data?.levels) {
    return;
  }

  // Extract best bid and ask from order book
  const bestBid = data.levels[0]?.[0]; // First bid level
  const bestAsk = data.levels[1]?.[0]; // First ask level

  if (!bestBid && !bestAsk) {
    return;
  }

  const bidPrice = bestBid ? parseFloat(bestBid.px) : 0;
  const askPrice = bestAsk ? parseFloat(bestAsk.px) : 0;
  const spread =
    bidPrice > 0 && askPrice > 0 ? (askPrice - bidPrice).toFixed(5) : undefined;

  updateQuote({
    symbol,
    bestBid: bestBid?.px,
    bestAsk: bestAsk?.px,
    spread,
    orderBookCache,
    cachedPriceData,
    createPriceUpdate,
    notifySubscribers,
    scopeToChangedQuote,
  });
}

/**
 * Process BBO (best bid/offer) data and update caches
 *
 * BBO is lightweight and independent from L2Book aggregation parameters,
 * making it ideal for spread / top-of-book display.
 *
 * @param params - The BBO processing parameters including symbol, data, and caches.
 */
export function processBboData(params: ProcessBboDataParams): void {
  const {
    symbol,
    data,
    orderBookCache,
    cachedPriceData,
    createPriceUpdate,
    notifySubscribers,
    scopeToChangedQuote,
  } = params;

  if (data?.coin !== symbol || !Array.isArray(data?.bbo)) {
    return;
  }

  const [bestBid, bestAsk] = data.bbo;
  if (!bestBid && !bestAsk) {
    return;
  }

  const bidPrice = bestBid ? parseFloat(bestBid.px) : 0;
  const askPrice = bestAsk ? parseFloat(bestAsk.px) : 0;
  const spread =
    bidPrice > 0 && askPrice > 0 ? (askPrice - bidPrice).toFixed(5) : undefined;

  updateQuote({
    symbol,
    bestBid: bestBid?.px,
    bestAsk: bestAsk?.px,
    spread,
    orderBookCache,
    cachedPriceData,
    createPriceUpdate,
    notifySubscribers,
    scopeToChangedQuote,
  });
}

/**
 * Store a symbol's best bid/ask and publish it with the symbol's price.
 *
 * With `scopeToChangedQuote`, a quote equal to the one already published is
 * not published again, and only this symbol's subscribers are notified: the
 * venue resends the top of book on every tick, mostly with the same best
 * prices. The comparison is against the published price, not the previous
 * frame, so a quote that never reached the price cache is still published
 * once the price arrives.
 *
 * @param params - The new quote and the caches to update.
 * @param params.symbol - Symbol the quote belongs to.
 * @param params.bestBid - Best bid price.
 * @param params.bestAsk - Best ask price.
 * @param params.spread - Ask minus bid, when both sides exist.
 * @param params.orderBookCache - Top-of-book cache to update.
 * @param params.cachedPriceData - Price cache carrying the quote to subscribers.
 * @param params.createPriceUpdate - Builds a price update from the caches.
 * @param params.notifySubscribers - Notifies price subscribers.
 * @param params.scopeToChangedQuote - Publish only changed quotes, to this symbol.
 */
function updateQuote({
  symbol,
  bestBid,
  bestAsk,
  spread,
  orderBookCache,
  cachedPriceData,
  createPriceUpdate,
  notifySubscribers,
  scopeToChangedQuote = false,
}: Omit<ProcessBboDataParams, 'data'> & {
  bestBid?: string;
  bestAsk?: string;
  spread?: string;
}): void {
  orderBookCache.set(symbol, {
    bestBid,
    bestAsk,
    spread,
    lastUpdated: Date.now(),
  });

  const currentCachedPrice = cachedPriceData?.get(symbol);
  if (!currentCachedPrice || !cachedPriceData) {
    return;
  }
  if (
    scopeToChangedQuote &&
    currentCachedPrice.bestBid === bestBid &&
    currentCachedPrice.bestAsk === bestAsk &&
    currentCachedPrice.spread === spread
  ) {
    return;
  }

  cachedPriceData.set(
    symbol,
    createPriceUpdate(symbol, currentCachedPrice.price),
  );
  if (scopeToChangedQuote) {
    notifySubscribers(new Set([symbol]));
  } else {
    notifySubscribers();
  }
}
