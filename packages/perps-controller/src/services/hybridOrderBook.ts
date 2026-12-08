import { HYPERLIQUID_CONFIG } from '../constants/hyperLiquidConfig.js';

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
