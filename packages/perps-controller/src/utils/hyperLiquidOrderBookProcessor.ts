import type { BboWsEvent, L2BookResponse } from '@nktkas/hyperliquid';

import { HYPERLIQUID_CONFIG } from '../constants/hyperLiquidConfig.js';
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
  notifySubscribers: () => void;
};

export type ProcessBboDataParams = {
  symbol: string;
  data: BboWsEvent;
  orderBookCache: Map<string, OrderBookCacheEntry>;
  cachedPriceData: Map<string, PriceUpdate> | null;
  createPriceUpdate: (symbol: string, price: string) => PriceUpdate;
  notifySubscribers: () => void;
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

  // Update order book cache
  orderBookCache.set(symbol, {
    bestBid: bestBid?.px,
    bestAsk: bestAsk?.px,
    spread,
    lastUpdated: Date.now(),
  });

  // Update cached price data with new order book data
  const currentCachedPrice = cachedPriceData?.get(symbol);
  if (!currentCachedPrice) {
    return;
  }

  const updatedPrice = createPriceUpdate(symbol, currentCachedPrice.price);

  // Ensure cache exists before setting
  if (cachedPriceData) {
    cachedPriceData.set(symbol, updatedPrice);
    notifySubscribers();
  }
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

  orderBookCache.set(symbol, {
    bestBid: bestBid?.px,
    bestAsk: bestAsk?.px,
    spread,
    lastUpdated: Date.now(),
  });

  const currentCachedPrice = cachedPriceData?.get(symbol);
  if (!currentCachedPrice) {
    return;
  }

  const updatedPrice = createPriceUpdate(symbol, currentCachedPrice.price);
  if (cachedPriceData) {
    cachedPriceData.set(symbol, updatedPrice);
    notifySubscribers();
  }
}

/** One price level of an `l2Book` frame. */
type BookLevel = { px: string; sz: string; n: number };

/** Bids then asks of an `l2Book` frame, best first. */
type BookLevels = [BookLevel[], BookLevel[]];

/**
 * Merge the fast and deep `l2Book` streams of one book. The fast levels are
 * authoritative; deep levels strictly beyond the last fast level of a side
 * extend it to `levels`. A fast side shorter than the fast stream's depth is
 * the whole side, so nothing is appended to it.
 *
 * A side is starved when its fast side is full but the merge is shorter than
 * the deep snapshot could fill: the price moved past the snapshot, or there is
 * no snapshot yet. A genuinely thin book is never starved.
 *
 * @param params - The books to merge.
 * @param params.fast - Levels of the newest fast frame.
 * @param params.deep - Levels of the newest deep snapshot, if any.
 * @param params.levels - Levels per side requested.
 * @returns The merged levels, and whether a side is starved.
 */
export function mergeHybridBookLevels(params: {
  fast: BookLevels;
  deep: BookLevels | undefined;
  levels: number;
}): { levels: BookLevels; starved: boolean } {
  const { fast, deep, levels } = params;
  let starved = false;
  const mergeSide = (side: 0 | 1): BookLevel[] => {
    const fastSide = fast[side];
    if (fastSide.length < HYPERLIQUID_CONFIG.FastOrderBookLevels) {
      return fastSide.slice(0, levels);
    }
    const deepSide = deep?.[side] ?? [];
    const edge = parseFloat(fastSide[fastSide.length - 1].px);
    const beyond = deepSide.filter(({ px }) =>
      side === 0 ? parseFloat(px) < edge : parseFloat(px) > edge,
    );
    const merged = [...fastSide, ...beyond].slice(0, levels);
    const fillable = deep ? Math.min(levels, deepSide.length) : levels;
    if (merged.length < fillable) {
      starved = true;
    }
    return merged;
  };
  return { levels: [mergeSide(0), mergeSide(1)], starved };
}
