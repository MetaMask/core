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
  /** Notify price subscribers of the symbols whose quote changed. */
  notifySubscribers: (changedSymbols?: Set<string>) => void;
};

export type ProcessBboDataParams = {
  symbol: string;
  data: BboWsEvent;
  orderBookCache: Map<string, OrderBookCacheEntry>;
  cachedPriceData: Map<string, PriceUpdate> | null;
  createPriceUpdate: (symbol: string, price: string) => PriceUpdate;
  /** Notify price subscribers of the symbols whose quote changed. */
  notifySubscribers: (changedSymbols?: Set<string>) => void;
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
  });
}

/**
 * Store a symbol's best bid/ask and notify that symbol's price subscribers
 * when the quote changed.
 *
 * The venue resends the top of book on every tick, mostly with the same best
 * prices. Notifying only on a change, and only for this symbol, keeps one
 * market's book from redelivering every subscribed price on every tick.
 *
 * @param params - The new quote and the caches to update.
 * @param params.symbol - Symbol the quote belongs to.
 * @param params.bestBid - Best bid price.
 * @param params.bestAsk - Best ask price.
 * @param params.spread - Ask minus bid, when both sides exist.
 * @param params.orderBookCache - Top-of-book cache to update.
 * @param params.cachedPriceData - Price cache carrying the quote to subscribers.
 * @param params.createPriceUpdate - Builds a price update from the caches.
 * @param params.notifySubscribers - Notifies the changed symbols' subscribers.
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
}: Omit<ProcessBboDataParams, 'data'> & {
  bestBid?: string;
  bestAsk?: string;
  spread?: string;
}): void {
  const previous = orderBookCache.get(symbol);
  const isUnchanged =
    previous?.bestBid === bestBid &&
    previous?.bestAsk === bestAsk &&
    previous?.spread === spread;

  orderBookCache.set(symbol, {
    bestBid,
    bestAsk,
    spread,
    lastUpdated: Date.now(),
  });

  if (isUnchanged) {
    return;
  }

  const currentCachedPrice = cachedPriceData?.get(symbol);
  if (!currentCachedPrice || !cachedPriceData) {
    return;
  }

  cachedPriceData.set(
    symbol,
    createPriceUpdate(symbol, currentCachedPrice.price),
  );
  notifySubscribers(new Set([symbol]));
}
