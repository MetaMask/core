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
 * How a processed quote is published. By default every frame publishes and
 * `notifySubscribers` is called with no argument. With `scopeToChangedQuote`,
 * a quote equal to the one already in the price cache is not published again,
 * and `notifySubscribers` receives the changed symbol.
 */
export type QuotePublishing =
  | {
      scopeToChangedQuote?: false;
      notifySubscribers: () => void;
    }
  | {
      scopeToChangedQuote: true;
      notifySubscribers: (changedSymbols?: Set<string>) => void;
    };

type QuoteCaches = {
  symbol: string;
  orderBookCache: Map<string, OrderBookCacheEntry>;
  cachedPriceData: Map<string, PriceUpdate> | null;
  createPriceUpdate: (symbol: string, price: string) => PriceUpdate;
};

/**
 * Parameters for processing L2 book data
 */
export type ProcessL2BookDataParams = QuoteCaches & {
  data: L2BookResponse;
  notifySubscribers: () => void;
};

export type ProcessBboDataParams = QuoteCaches & {
  data: BboWsEvent;
} & QuotePublishing;

/**
 * Process Level 2 order book data and update caches
 *
 * Extracts best bid/ask prices from order book levels, calculates spread,
 * and updates the order book cache and price data cache.
 *
 * @param params - Processing parameters
 */
export function processL2BookData(params: ProcessL2BookDataParams): void {
  const { symbol, data } = params;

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
    ...params,
    bestBid: bestBid?.px,
    bestAsk: bestAsk?.px,
    spread,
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
  const { symbol, data } = params;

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
    ...params,
    bestBid: bestBid?.px,
    bestAsk: bestAsk?.px,
    spread,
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
function updateQuote(
  params: QuoteCaches &
    QuotePublishing & {
      bestBid?: string;
      bestAsk?: string;
      spread?: string;
    },
): void {
  const {
    symbol,
    bestBid,
    bestAsk,
    spread,
    orderBookCache,
    cachedPriceData,
    createPriceUpdate,
  } = params;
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
    params.scopeToChangedQuote &&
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
  if (params.scopeToChangedQuote) {
    params.notifySubscribers(new Set([symbol]));
  } else {
    params.notifySubscribers();
  }
}
