import { describe, expect, it } from 'vitest';

import { mergeHybridBookLevels } from '../../../src/services/hybridOrderBook.js';

describe('mergeHybridBookLevels', () => {
  type Levels = Parameters<typeof mergeHybridBookLevels>[0]['fast'];
  type Side = Levels[0];

  /**
   * Levels with one-unit steps around a mid.
   *
   * @param mid - Mid price.
   * @param depth - Levels per side.
   * @returns Bids and asks, best first.
   */
  const ladder = (mid: number, depth: number): Levels => {
    const side = (direction: 1 | -1): Side =>
      Array.from({ length: depth }, (_, index) => ({
        px: String(mid + direction * (index + 1)),
        sz: '1',
        n: 1,
      }));
    return [side(-1), side(1)];
  };
  const prices = (side: Side): string[] => side.map(({ px }) => px);

  it('extends the fast levels with the deeper levels of a calm book', () => {
    const fast: Levels = [
      ladder(100, 5)[0].map((level) => ({ ...level, sz: '9' })),
      ladder(100, 5)[1],
    ];

    const result = mergeHybridBookLevels({
      fast,
      deep: ladder(100, 20),
      levels: 20,
    });

    expect(result.starved).toBe(false);
    expect(prices(result.levels[0])).toStrictEqual(prices(ladder(100, 20)[0]));
    expect(prices(result.levels[1])).toStrictEqual(prices(ladder(100, 20)[1]));
    expect(result.levels[0].slice(0, 5).every(({ sz }) => sz === '9')).toBe(
      true,
    );
  });

  it('keeps a thin book as it is', () => {
    const result = mergeHybridBookLevels({
      fast: ladder(100, 3),
      deep: ladder(100, 3),
      levels: 20,
    });

    expect(result.starved).toBe(false);
    expect(result.levels.map((side) => side.length)).toStrictEqual([3, 3]);
  });

  it('is not starved when the deep book itself is shorter than requested', () => {
    const result = mergeHybridBookLevels({
      fast: ladder(100, 5),
      deep: ladder(100, 8),
      levels: 20,
    });

    expect(result.starved).toBe(false);
    expect(result.levels.map((side) => side.length)).toStrictEqual([8, 8]);
  });

  it('is starved when the price drifted past the deep snapshot', () => {
    const result = mergeHybridBookLevels({
      fast: ladder(112, 5),
      deep: ladder(100, 20),
      levels: 20,
    });

    expect(result.starved).toBe(true);
    expect(prices(result.levels[1])).toStrictEqual([
      '113',
      '114',
      '115',
      '116',
      '117',
      '118',
      '119',
      '120',
    ]);
    expect(result.levels[0]).toHaveLength(20);
    expect(result.levels[0][5].px).toBe('99');
  });

  it('is starved before the first deep snapshot', () => {
    const result = mergeHybridBookLevels({
      fast: ladder(100, 5),
      deep: undefined,
      levels: 20,
    });

    expect(result.starved).toBe(true);
    expect(result.levels.map((side) => side.length)).toStrictEqual([5, 5]);
  });

  it('is not starved when the fast levels cover the request', () => {
    const result = mergeHybridBookLevels({
      fast: ladder(100, 5),
      deep: undefined,
      levels: 5,
    });

    expect(result.starved).toBe(false);
  });
});
