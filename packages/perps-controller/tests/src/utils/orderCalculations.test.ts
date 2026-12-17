import { describe, expect, it } from 'vitest';

import { PerpsControllerError } from '../../../src/errors.js';
import { PERPS_ERROR_CODES } from '../../../src/perpsErrorCodes.js';
import {
  calculateFinalPositionSize,
  calculateOrderPriceAndSize,
  calculatePositionSize,
  floorToSizeDecimals,
  formatPartialTpslSize,
  getMaxAllowedAmount,
  validateOrderPrecision,
} from '../../../src/utils/orderCalculations.js';

/**
 * Margin HyperLiquid reserves for a resting order, which is based on the price
 * the order is submitted at, not the market price the size was derived from.
 *
 * @param options - The order details.
 * @param options.usdAmount - Order notional in USD, priced at the market price.
 * @param options.assetPrice - Current market (mid) price of the asset.
 * @param options.assetSzDecimals - Size decimals for the asset.
 * @param options.leverage - Leverage the order is placed with.
 * @param options.orderPrice - Price the order is submitted at.
 * @returns The margin the exchange reserves for the resulting order.
 */
function exchangeRequiredMargin({
  usdAmount,
  assetPrice,
  assetSzDecimals,
  leverage,
  orderPrice,
}: {
  usdAmount: number;
  assetPrice: number;
  assetSzDecimals: number;
  leverage: number;
  orderPrice: number;
}): number {
  const { finalPositionSize } = calculateFinalPositionSize({
    usdAmount: usdAmount.toString(),
    currentPrice: assetPrice,
    szDecimals: assetSzDecimals,
    leverage,
  });

  return (finalPositionSize * orderPrice) / leverage;
}

describe('getMaxAllowedAmount', () => {
  it('returns 0 when inputs are missing', () => {
    expect(
      getMaxAllowedAmount({
        spendableBalance: 0,
        assetPrice: 100000,
        assetSzDecimals: 5,
        leverage: 3,
      }),
    ).toBe(0);

    expect(
      getMaxAllowedAmount({
        spendableBalance: 100,
        assetPrice: 0,
        assetSzDecimals: 5,
        leverage: 3,
      }),
    ).toBe(0);
  });

  // Regression: TAT-3344 - "order 0: insufficient margin to place order".
  // A limit order resting above the market price has margin reserved at that
  // submitted price, so the max must be sized off it and not off the mid.
  it('keeps a max limit order resting above the market price within the balance', () => {
    const spendableBalance = 1000;
    const assetPrice = 100000;
    const assetSzDecimals = 5;
    const leverage = 5;
    const limitPrice = assetPrice * 1.05;

    const maxAmount = getMaxAllowedAmount({
      spendableBalance,
      assetPrice,
      assetSzDecimals,
      leverage,
      orderType: 'limit',
      limitPrice,
    });

    expect(maxAmount).toBeGreaterThan(0);
    expect(
      exchangeRequiredMargin({
        usdAmount: maxAmount,
        assetPrice,
        assetSzDecimals,
        leverage,
        orderPrice: limitPrice,
      }),
    ).toBeLessThanOrEqual(spendableBalance);
  });

  it('scales the reduction with how far above the market price the order rests', () => {
    const params = {
      spendableBalance: 1000,
      assetPrice: 100000,
      assetSzDecimals: 5,
      leverage: 5,
      orderType: 'limit' as const,
    };

    const near = getMaxAllowedAmount({
      ...params,
      limitPrice: params.assetPrice * 1.02,
    });
    const far = getMaxAllowedAmount({
      ...params,
      limitPrice: params.assetPrice * 1.2,
    });

    expect(far).toBeLessThan(near);
    expect(
      exchangeRequiredMargin({
        usdAmount: far,
        assetPrice: params.assetPrice,
        assetSzDecimals: params.assetSzDecimals,
        leverage: params.leverage,
        orderPrice: params.assetPrice * 1.2,
      }),
    ).toBeLessThanOrEqual(params.spendableBalance);
  });

  it('does not reduce the max for orders that are not priced above the market', () => {
    const params = {
      spendableBalance: 1000,
      assetPrice: 100000,
      assetSzDecimals: 5,
      leverage: 5,
    };
    const uncapped = getMaxAllowedAmount(params);

    // A resting buy sits below the market price, so it reserves less margin.
    expect(
      getMaxAllowedAmount({
        ...params,
        orderType: 'limit',
        limitPrice: params.assetPrice * 0.9,
      }),
    ).toBe(uncapped);

    // A marketable order is charged at the fill price, not the padded price it
    // is submitted with, so it is unaffected too.
    expect(getMaxAllowedAmount({ ...params, orderType: 'market' })).toBe(
      uncapped,
    );

    expect(uncapped).toBeLessThanOrEqual(
      params.spendableBalance * params.leverage,
    );
  });

  it('steps down by one size increment when rounding pushes margin over the balance', () => {
    // szDecimals 0 means the size increment is a whole unit, so the rounded-up
    // size can exceed the balance without the step-down.
    const spendableBalance = 100;
    const assetPrice = 30;
    const assetSzDecimals = 0;
    const leverage = 3;

    const maxAmount = getMaxAllowedAmount({
      spendableBalance,
      assetPrice,
      assetSzDecimals,
      leverage,
    });

    expect(
      exchangeRequiredMargin({
        usdAmount: maxAmount,
        assetPrice,
        assetSzDecimals,
        leverage,
        orderPrice: assetPrice,
      }),
    ).toBeLessThanOrEqual(spendableBalance);
  });
});

describe('getMaxAllowedAmount with fees, slippage and margin tiers', () => {
  // HyperLiquid taker plus MetaMask builder fee.
  const feeRate = 0.00145;
  const base = {
    spendableBalance: 100,
    assetPrice: 100000,
    assetSzDecimals: 5,
    leverage: 20,
  };

  /**
   * Balance a market buy at `usdAmount` consumes: margin at the submitted
   * (slippage-capped) price, at the leverage the tier allows, plus the fee on
   * that notional.
   *
   * @param options - The order details.
   * @param options.usdAmount - Order notional in USD at the market price.
   * @param options.slippageBps - Slippage cap the buy is submitted with.
   * @param options.leverage - Leverage the venue applies to this notional.
   * @param options.fee - Fee rate charged on the submitted notional.
   * @returns Margin plus fee in USD.
   */
  function marketBuyCost({
    usdAmount,
    slippageBps,
    leverage,
    fee = feeRate,
  }: {
    usdAmount: number;
    slippageBps: number;
    leverage: number;
    fee?: number;
  }): number {
    const orderPrice = base.assetPrice * (1 + slippageBps / 10_000);
    const submittedNotional = exchangeRequiredMargin({
      usdAmount,
      assetPrice: base.assetPrice,
      assetSzDecimals: base.assetSzDecimals,
      leverage: 1,
      orderPrice,
    });
    return submittedNotional / leverage + submittedNotional * fee;
  }

  it('returns the previous result when no order details are passed', () => {
    // 100 × 20 = 2000, less the 0.5% buffer.
    expect(getMaxAllowedAmount(base)).toBe(1990);
  });

  it('keeps the previous whole-dollar result for a fractional balance', () => {
    // 105.6 × 10 = 1056, less the 0.5% buffer. Dividing by the reciprocal
    // leverage gives 1055.99…, which would floor to 1049.
    expect(
      getMaxAllowedAmount({
        spendableBalance: 105.6,
        assetPrice: 1000,
        assetSzDecimals: 3,
        leverage: 10,
      }),
    ).toBe(1050);
  });

  // Regression: TAT-4010 — the previous Max needed margin at the market price
  // only, so taking it at 20x left no room for the ~2.9%-of-margin fee or the
  // 3% slippage cap a market buy is submitted with.
  it('keeps a Max market buy within the balance once slippage and fees are counted', () => {
    const previousMax = getMaxAllowedAmount(base);
    expect(
      marketBuyCost({ usdAmount: previousMax, slippageBps: 300, leverage: 20 }),
    ).toBeGreaterThan(base.spendableBalance);

    const maxAmount = getMaxAllowedAmount({
      ...base,
      orderType: 'market',
      isBuy: true,
      feeRate,
    });

    expect(maxAmount).toBeGreaterThan(0);
    expect(maxAmount).toBeLessThan(previousMax);
    expect(
      marketBuyCost({ usdAmount: maxAmount, slippageBps: 300, leverage: 20 }),
    ).toBeLessThanOrEqual(base.spendableBalance);
  });

  it('budgets the slippage cap the order is submitted with', () => {
    const tight = getMaxAllowedAmount({
      ...base,
      isBuy: true,
      maxSlippageBps: 50,
    });
    const wide = getMaxAllowedAmount({
      ...base,
      isBuy: true,
      maxSlippageBps: 500,
    });

    expect(wide).toBeLessThan(tight);
    expect(
      marketBuyCost({
        usdAmount: wide,
        slippageBps: 500,
        leverage: 20,
        fee: 0,
      }),
    ).toBeLessThanOrEqual(base.spendableBalance);
  });

  it('does not add slippage margin to a market sell', () => {
    expect(getMaxAllowedAmount({ ...base, isBuy: false })).toBe(
      getMaxAllowedAmount(base),
    );
  });

  it('budgets fees on a limit order at its submitted price', () => {
    const limitPrice = base.assetPrice * 1.02;
    const maxAmount = getMaxAllowedAmount({
      ...base,
      orderType: 'limit',
      limitPrice,
      feeRate,
    });
    const margin = exchangeRequiredMargin({
      usdAmount: maxAmount,
      assetPrice: base.assetPrice,
      assetSzDecimals: base.assetSzDecimals,
      leverage: base.leverage,
      orderPrice: limitPrice,
    });

    expect(margin + margin * base.leverage * feeRate).toBeLessThanOrEqual(
      base.spendableBalance,
    );
  });

  describe('on a multi-tier market', () => {
    // HyperLiquid testnet BTC (margin table 54).
    const marginTiers = [
      { lowerBound: 0, maxLeverage: 40 },
      { lowerBound: 10000, maxLeverage: 25 },
      { lowerBound: 50000, maxLeverage: 10 },
    ];

    it('stops at the tier boundary when the next tier cannot be afforded', () => {
      // 300 × 40 = 12000 crosses into the 25x tier, where 12000 needs 480.
      const maxAmount = getMaxAllowedAmount({
        ...base,
        spendableBalance: 300,
        leverage: 40,
        marginTiers,
      });

      expect(
        getMaxAllowedAmount({ ...base, spendableBalance: 300, leverage: 40 }),
      ).toBe(11940);
      // 10000 itself is in the 25x tier, so the size steps down below it.
      expect(maxAmount).toBe(9949);
    });

    it('sizes within a higher tier at that tier leverage', () => {
      // 1000 at 25x is 25000, inside the 25x tier.
      const maxAmount = getMaxAllowedAmount({
        ...base,
        spendableBalance: 1000,
        leverage: 40,
        marginTiers,
      });

      expect(maxAmount).toBeGreaterThanOrEqual(10000);
      expect(maxAmount).toBeLessThan(50000);
      expect(
        exchangeRequiredMargin({
          usdAmount: maxAmount,
          assetPrice: base.assetPrice,
          assetSzDecimals: base.assetSzDecimals,
          leverage: 25,
          orderPrice: base.assetPrice,
        }),
      ).toBeLessThanOrEqual(1000);
    });

    it('applies tiers, fees and slippage together', () => {
      const maxAmount = getMaxAllowedAmount({
        ...base,
        spendableBalance: 1000,
        leverage: 40,
        isBuy: true,
        feeRate,
        marginTiers,
      });

      expect(
        marketBuyCost({ usdAmount: maxAmount, slippageBps: 300, leverage: 25 }),
      ).toBeLessThanOrEqual(1000);
    });

    it('picks the tier from the submitted notional, not the market-price notional', () => {
      // A sell resting at 110000 with the market at 100000. Sized on market
      // dollars, the 9949 Max is 10944 at the limit price, inside the 25x tier,
      // and needs more than the balance there.
      const limitOrder = {
        ...base,
        spendableBalance: 300,
        leverage: 40,
        orderType: 'limit',
        limitPrice: 110000,
        feeRate,
        marginTiers,
      } as const;
      const limitCost = (usdAmount: number, leverage: number): number => {
        const margin = exchangeRequiredMargin({
          usdAmount,
          assetPrice: base.assetPrice,
          assetSzDecimals: base.assetSzDecimals,
          leverage,
          orderPrice: limitOrder.limitPrice,
        });
        return margin + margin * leverage * feeRate;
      };
      expect(limitCost(9949, 25)).toBeGreaterThan(300);

      const maxAmount = getMaxAllowedAmount(limitOrder);

      expect(maxAmount).toBe(9044);
      expect(
        (maxAmount * limitOrder.limitPrice) / base.assetPrice,
      ).toBeLessThan(10000);
      expect(limitCost(maxAmount, 40)).toBeLessThanOrEqual(300);
    });

    it('picks the tier from the cap price on the venue price grid', () => {
      // At 3.35 with five size decimals the 3% cap (3.4505) is sent as 3.5.
      const assetPrice = 3.35;
      const submittedNotional = (usdAmount: number): number => {
        const size = Number(
          calculatePositionSize({
            amount: String(usdAmount),
            price: assetPrice,
            szDecimals: base.assetSzDecimals,
          }),
        );
        const { formattedPrice } = calculateOrderPriceAndSize({
          orderType: 'market',
          isBuy: true,
          finalPositionSize: size,
          currentPrice: assetPrice,
          maxSlippageBps: 300,
          szDecimals: base.assetSzDecimals,
        });
        return size * Number(formattedPrice);
      };
      // Sized at the unformatted cap, the Max is sent above the 10000 boundary.
      const unformattedCapMax = getMaxAllowedAmount({
        ...base,
        assetPrice,
        spendableBalance: 300,
        leverage: 40,
        orderType: 'limit',
        limitPrice: assetPrice * 1.03,
        marginTiers,
      });
      expect(submittedNotional(unformattedCapMax)).toBeGreaterThan(10000);

      const maxAmount = getMaxAllowedAmount({
        ...base,
        assetPrice,
        spendableBalance: 300,
        leverage: 40,
        isBuy: true,
        maxSlippageBps: 300,
        marginTiers,
      });

      expect(maxAmount).toBe(9523);
      expect(submittedNotional(maxAmount)).toBeLessThan(10000);
      expect(submittedNotional(maxAmount) / 40).toBeLessThanOrEqual(300);
    });

    it('keeps the requested leverage when it is below every tier cap', () => {
      expect(getMaxAllowedAmount({ ...base, leverage: 5, marginTiers })).toBe(
        getMaxAllowedAmount({ ...base, leverage: 5 }),
      );
    });
  });
});

describe('floorToSizeDecimals', () => {
  it('never returns a size larger than its input', () => {
    // The invariant the helper exists to enforce: a reduce-only size may be
    // reduced, never increased. Covers grid-aligned values, values just below
    // and just above a grid point, dust, and magnitudes where the tolerance
    // exceeds half a grid increment.
    const cases: [number, number][] = [
      [0.1229999995, 3],
      [3000000000.000006, 5],
      [0.123, 3],
      [0.12356, 3],
      [1048580.0694, 5],
      [0.0004, 3],
      [0.1, 3],
      [1.5, 4],
      [0.099999999999, 3],
      [123456789.123456, 5],
      [1e-8, 5],
      [0, 3],
    ];

    for (const [size, szDecimals] of cases) {
      expect(floorToSizeDecimals(size, szDecimals)).toBeLessThanOrEqual(size);
    }
  });

  it('truncates a value that sits just below a grid point instead of snapping up', () => {
    // 0.1229999995 * 1000 = 122.9999995, within the old tolerance of 123, so the
    // previous implementation returned 0.123 — larger than the input
    expect(floorToSizeDecimals(0.1229999995, 3)).toBe(0.122);
  });

  it('truncates at magnitudes where the tolerance exceeds half a grid increment', () => {
    // 3000000000.000006 * 1e5 scales past 1e14, where a magnitude-scaled
    // tolerance is wider than one increment and would round to nearest
    expect(floorToSizeDecimals(3000000000.000006, 5)).toBeLessThanOrEqual(
      3000000000.000006,
    );
    expect(floorToSizeDecimals(3000000000.000006, 5)).toBe(3000000000);
  });

  it('still recovers a grid-aligned value whose scaled form lands just below the grid point', () => {
    // 0.123 * 1000 === 122.99999999999999 and 1048580.0694 * 1e5 is 1.5e-5 off
    // its grid point: both are exactly representable, so neither may be shaved
    expect(floorToSizeDecimals(0.123, 3)).toBe(0.123);
    expect(floorToSizeDecimals(1048580.0694, 5)).toBe(1048580.0694);
  });

  it('holds the invariant for inputs a fraction of an ulp below a grid point', () => {
    // size * multiplier rounds to exactly the grid integer for these, so
    // flooring the scaled value returns the grid point the input sits below
    expect(floorToSizeDecimals(0.8999999999999999, 1)).toBeLessThanOrEqual(
      0.8999999999999999,
    );
    expect(floorToSizeDecimals(0.11699999999999999, 3)).toBeLessThanOrEqual(
      0.11699999999999999,
    );
  });

  it('holds the invariant across a sweep of one-ulp-below-grid inputs', () => {
    // The case the earlier boundary/property tests never sampled: grid points
    // approached from below by 1-3 ulp, across every supported precision
    for (let szDecimals = 0; szDecimals <= 6; szDecimals += 1) {
      const multiplier = Math.pow(10, szDecimals);
      for (let gridPoint = 1; gridPoint <= 500; gridPoint += 1) {
        let size = gridPoint / multiplier;
        for (let ulp = 0; ulp < 3; ulp += 1) {
          size -= Math.abs(size) * Number.EPSILON;
          expect(floorToSizeDecimals(size, szDecimals)).toBeLessThanOrEqual(
            size,
          );
        }
      }
    }
  });

  it('terminates and holds the invariant where the scaled size reaches 2^53', () => {
    // Past 2^53 `units -= 1` is a no-op, so a step-down loop cannot converge.
    // Each case must return (the test timing out is the failure mode) and must
    // still not exceed its input.
    const cases: [number, number][] = [
      [998999999.9999998, 8],
      [902999999999.9995, 4],
      [8390000000000000, 6],
      [1e18, 7],
      [Number.MAX_SAFE_INTEGER, 0],
      [Number.MAX_VALUE, 2],
      [Infinity, 3],
    ];

    for (const [size, szDecimals] of cases) {
      const result = floorToSizeDecimals(size, szDecimals);

      expect(Number.isNaN(result)).toBe(false);
      expect(result).toBeLessThanOrEqual(size);
    }
  });

  it('holds the invariant for negative sizes', () => {
    // For a negative input the tolerance snap rounds towards zero, i.e. upward,
    // so the step-down has to run for negatives too
    expect(floorToSizeDecimals(-1.0000000001, 0)).toBeLessThanOrEqual(
      -1.0000000001,
    );
    expect(floorToSizeDecimals(-0.1220000001, 3)).toBeLessThanOrEqual(
      -0.1220000001,
    );
    expect(floorToSizeDecimals(-1.5, 4)).toBe(-1.5);
    expect(floorToSizeDecimals(-0.123, 3)).toBe(-0.123);
  });

  it('holds the invariant across a sweep of negative one-tick-below-grid inputs', () => {
    for (let szDecimals = 0; szDecimals <= 5; szDecimals += 1) {
      const multiplier = Math.pow(10, szDecimals);
      for (let gridPoint = 1; gridPoint <= 400; gridPoint += 1) {
        let size = -(gridPoint / multiplier);
        for (let tick = 0; tick < 3; tick += 1) {
          size -= Math.abs(size) * Number.EPSILON;
          expect(floorToSizeDecimals(size, szDecimals)).toBeLessThanOrEqual(
            size,
          );
        }
      }
    }
  });

  it('holds the invariant for negative sizes below one grid increment', () => {
    // Below the tolerance the snap produces -0, which `units !== 0` alone cannot
    // step down because -0 === 0. This region sits under one grid increment, so
    // the grid-point sweeps never reach it.
    expect(floorToSizeDecimals(-1e-9, 0)).toBeLessThanOrEqual(-1e-9);
    expect(floorToSizeDecimals(-5e-7, 0)).toBeLessThanOrEqual(-5e-7);
    expect(floorToSizeDecimals(-1e-12, 5)).toBeLessThanOrEqual(-1e-12);
    expect(floorToSizeDecimals(-1e-8, 2)).toBeLessThanOrEqual(-1e-8);
    // A negative zero is already its own floor and must not be stepped down
    expect(floorToSizeDecimals(-0, 3)).toBe(-0);
    // A positive sub-tolerance size still floors to zero
    expect(floorToSizeDecimals(1e-9, 3)).toBe(0);
  });

  it('holds the invariant across a sweep of sub-increment negative magnitudes', () => {
    // Magnitudes from 1e-14 up to 1e-3 across every supported precision: spans
    // sub-tolerance (snap-to--0), sub-increment, and above-increment regions
    for (let szDecimals = 0; szDecimals <= 5; szDecimals += 1) {
      for (const magnitude of [
        1e-14, 1e-12, 1e-10, 1e-9, 5e-7, 1e-6, 1e-5, 1e-3,
      ]) {
        for (let step = 1; step <= 40; step += 1) {
          const size = -(magnitude * step);
          expect(floorToSizeDecimals(size, szDecimals)).toBeLessThanOrEqual(
            size,
          );
        }
      }
    }
  });

  it('terminates and holds the invariant for negative sizes past 2^53', () => {
    const cases: [number, number][] = [
      [-998999999.9999998, 8],
      [-8390000000000000, 6],
      [-Number.MAX_VALUE, 2],
      [-Infinity, 3],
    ];

    for (const [size, szDecimals] of cases) {
      const result = floorToSizeDecimals(size, szDecimals);

      expect(Number.isNaN(result)).toBe(false);
      expect(result).toBeLessThanOrEqual(size);
    }
  });

  it('holds the invariant across a swept range of sizes and precisions', () => {
    // Property sweep: every result must be <= its input and on the size grid
    for (const szDecimals of [0, 1, 3, 5]) {
      const multiplier = Math.pow(10, szDecimals);
      for (let step = 0; step < 400; step += 1) {
        const size = step * 0.00731 + step / 997;
        const result = floorToSizeDecimals(size, szDecimals);

        expect(result).toBeLessThanOrEqual(size);
        expect(
          Math.abs(result * multiplier - Math.round(result * multiplier)),
        ).toBeLessThan(1e-6);
      }
    }
  });
});

describe('calculateFinalPositionSize', () => {
  describe('USD amount as source of truth', () => {
    it('rounds to the size grid and tops up to meet the requested USD', () => {
      // 5000.5 / 50000 = 0.10001 → rounds to 0.1, whose notional (5000) falls
      // short of the request, so one increment is added
      const { finalPositionSize } = calculateFinalPositionSize({
        usdAmount: '5000.5',
        currentPrice: 50000,
        szDecimals: 3,
      });

      expect(finalPositionSize).toBeCloseTo(0.101, 10);
    });

    it('rounds down and skips the top-up for reduce-only orders', () => {
      // The top-up would submit more than the position holds, which HyperLiquid
      // rejects with "Reduce only order would increase position"
      const { finalPositionSize } = calculateFinalPositionSize({
        usdAmount: '5000.5',
        currentPrice: 50000,
        szDecimals: 3,
        reduceOnly: true,
      });

      expect(finalPositionSize).toBeCloseTo(0.1, 10);
    });

    it('rounds a reduce-only size down rather than to the nearest increment', () => {
      // 4599 / 50000 = 0.09198, which would round up to 0.092
      const { finalPositionSize } = calculateFinalPositionSize({
        usdAmount: '4599',
        currentPrice: 50000,
        szDecimals: 3,
        reduceOnly: true,
      });

      expect(finalPositionSize).toBeCloseTo(0.091, 10);
    });

    it('throws when a reduce-only size floors to zero', () => {
      // One increment (0.001 BTC) is worth $50, so $15 cannot be expressed
      expect(() =>
        calculateFinalPositionSize({
          usdAmount: '15',
          currentPrice: 50000,
          szDecimals: 3,
          reduceOnly: true,
        }),
      ).toThrow(PERPS_ERROR_CODES.ORDER_SIZE_POSITIVE);
    });

    it('throws instead of capping a reduce-only size at a non-positive size', () => {
      // The cap would make this a zero-size order, which the exchange rejects
      expect(() =>
        calculateFinalPositionSize({
          size: '0',
          usdAmount: '100',
          currentPrice: 50000,
          szDecimals: 3,
          reduceOnly: true,
        }),
      ).toThrow(PERPS_ERROR_CODES.ORDER_SIZE_POSITIVE);
    });

    it('throws instead of capping a reduce-only size at a negative size', () => {
      expect(() =>
        calculateFinalPositionSize({
          size: '-1',
          usdAmount: '100',
          currentPrice: 50000,
          szDecimals: 3,
          reduceOnly: true,
        }),
      ).toThrow(PERPS_ERROR_CODES.ORDER_SIZE_POSITIVE);
    });

    it('throws instead of capping a reduce-only size at a non-numeric size', () => {
      expect(() =>
        calculateFinalPositionSize({
          size: 'abc',
          usdAmount: '100',
          currentPrice: 50000,
          szDecimals: 3,
          reduceOnly: true,
        }),
      ).toThrow(PERPS_ERROR_CODES.ORDER_SIZE_POSITIVE);
    });

    it('leaves a non-positive size alone for orders that are not reduce-only', () => {
      // Opens still treat usdAmount as the only source of truth
      const { finalPositionSize } = calculateFinalPositionSize({
        size: '0',
        usdAmount: '100',
        currentPrice: 50000,
        szDecimals: 3,
      });

      expect(finalPositionSize).toBeCloseTo(0.002, 10);
    });

    it('ignores the provided size when a USD amount is given', () => {
      const { finalPositionSize } = calculateFinalPositionSize({
        size: '0.04',
        usdAmount: '2500',
        currentPrice: 50000,
        szDecimals: 5,
      });

      // For an opening order the USD amount wins outright
      expect(finalPositionSize).toBeCloseTo(0.05, 10);
    });

    it('caps a reduce-only size at the provided size', () => {
      // The caller already clamped 0.04 to the live position, so the USD amount
      // (worth 0.05 at this price) must not resurrect the larger size
      const { finalPositionSize } = calculateFinalPositionSize({
        size: '0.04',
        usdAmount: '2500',
        currentPrice: 50000,
        szDecimals: 5,
        reduceOnly: true,
      });

      expect(finalPositionSize).toBeCloseTo(0.04, 10);
    });

    it('keeps the USD-derived reduce-only size when it is below the provided size', () => {
      // An adverse price move shrinks the USD-derived size; the cap must not
      // raise it back up to the requested size
      const { finalPositionSize } = calculateFinalPositionSize({
        size: '0.05',
        usdAmount: '2000',
        currentPrice: 50000,
        szDecimals: 5,
        reduceOnly: true,
      });

      expect(finalPositionSize).toBeCloseTo(0.04, 10);
    });

    it('throws when the price moved beyond the allowed slippage', () => {
      const calculate = (): ReturnType<typeof calculateFinalPositionSize> =>
        calculateFinalPositionSize({
          usdAmount: '5000',
          currentPrice: 45000,
          priceAtCalculation: 50000,
          maxSlippageBps: 300,
          szDecimals: 3,
        });

      let thrownError: unknown;
      try {
        calculate();
      } catch (error: unknown) {
        thrownError = error;
      }

      expect(thrownError).toBeInstanceOf(PerpsControllerError);
      if (!(thrownError instanceof PerpsControllerError)) {
        throw new Error('Expected calculate() to throw a PerpsControllerError');
      }

      expect(thrownError.errorCode).toBe(PERPS_ERROR_CODES.PRICE_MOVED);
      expect(thrownError.errorDetails).toStrictEqual({
        code: PERPS_ERROR_CODES.PRICE_MOVED,
        priceDeltaBps: 1000,
        maxSlippageBps: 300,
        expectedPrice: 50000,
        currentPrice: 45000,
      });
    });

    it('does not reject an exact-size close when the snapshot is stale', () => {
      const result = calculateFinalPositionSize({
        size: '0.123',
        currentPrice: 45000,
        priceAtCalculation: 50000,
        maxSlippageBps: 300,
        szDecimals: 3,
        reduceOnly: true,
      });

      expect(result.finalPositionSize).toBeCloseTo(0.123, 10);
    });

    it('formats sub-cent price movement without collapsing prices to zero', () => {
      expect(() =>
        calculateFinalPositionSize({
          usdAmount: '100',
          currentPrice: 0.021,
          priceAtCalculation: 0.017,
          maxSlippageBps: 300,
          szDecimals: 0,
        }),
      ).toThrow('Expected: 0.017, Current: 0.021');
    });
  });

  describe('legacy size path', () => {
    it('uses the provided size verbatim', () => {
      const { finalPositionSize } = calculateFinalPositionSize({
        size: '0.12345',
        currentPrice: 50000,
        szDecimals: 3,
      });

      expect(finalPositionSize).toBeCloseTo(0.12345, 10);
    });

    it('floors a reduce-only size onto the size grid', () => {
      // formatHyperLiquidSize would otherwise toFixed(3) this up to 0.124
      const { finalPositionSize } = calculateFinalPositionSize({
        size: '0.12356',
        currentPrice: 50000,
        szDecimals: 3,
        reduceOnly: true,
      });

      expect(finalPositionSize).toBeCloseTo(0.123, 10);
    });

    it('keeps a grid-aligned reduce-only size intact despite float error', () => {
      // 0.123 * 1000 === 122.99999999999999, so a plain truncation would drop a
      // whole increment and leave dust in the position
      const { finalPositionSize } = calculateFinalPositionSize({
        size: '0.123',
        currentPrice: 50000,
        szDecimals: 3,
        reduceOnly: true,
      });

      expect(finalPositionSize).toBeCloseTo(0.123, 10);
    });

    it('keeps a grid-aligned reduce-only size intact at magnitudes where a fixed tolerance fails', () => {
      // 1048580.0694 * 1e5 lands 1.5e-5 off its grid point — past a fixed 1e-6
      // tolerance, which would floor it to 1048580.06939 and lose an increment
      const { finalPositionSize } = calculateFinalPositionSize({
        size: '1048580.0694',
        currentPrice: 1,
        szDecimals: 5,
        reduceOnly: true,
      });

      expect(finalPositionSize).toBe(1048580.0694);
    });

    it('throws when a reduce-only size floors to zero', () => {
      expect(() =>
        calculateFinalPositionSize({
          size: '0.0004',
          currentPrice: 50000,
          szDecimals: 3,
          reduceOnly: true,
        }),
      ).toThrow(PERPS_ERROR_CODES.ORDER_SIZE_POSITIVE);
    });

    it('throws for a non-positive reduce-only size, matching the USD branch', () => {
      // formatHyperLiquidSize would otherwise render '0.000' / '-1.000'
      expect(() =>
        calculateFinalPositionSize({
          size: '0',
          currentPrice: 50000,
          szDecimals: 3,
          reduceOnly: true,
        }),
      ).toThrow(PERPS_ERROR_CODES.ORDER_SIZE_POSITIVE);

      expect(() =>
        calculateFinalPositionSize({
          size: '-1',
          currentPrice: 50000,
          szDecimals: 3,
          reduceOnly: true,
        }),
      ).toThrow(PERPS_ERROR_CODES.ORDER_SIZE_POSITIVE);
    });

    it('leaves a zero size alone when the order is not reduce-only', () => {
      const { finalPositionSize } = calculateFinalPositionSize({
        size: '0',
        currentPrice: 50000,
        szDecimals: 3,
      });

      expect(finalPositionSize).toBe(0);
    });
  });
});

describe('formatPartialTpslSize', () => {
  // A partial TP/SL is a reduce-only trigger, so its size may never exceed the
  // position it protects. formatHyperLiquidSize rounds half-up, so a size
  // sitting on a half-increment used to be submitted larger than the position
  // and HyperLiquid rejected it with "Reduce only order would increase
  // position" (TAT-3252).
  it.each([
    { size: 0.115, szDecimals: 2, expected: '0.11' },
    { size: 2.5, szDecimals: 0, expected: '2' },
    { size: 0.000055, szDecimals: 5, expected: '0.00005' },
  ])(
    'floors $size at szDecimals $szDecimals instead of rounding it up',
    ({ size, szDecimals, expected }) => {
      const formatted = formatPartialTpslSize({ size, szDecimals });

      expect(formatted).toBe(expected);
      expect(parseFloat(formatted)).toBeLessThanOrEqual(size);
    },
  );

  it('never exceeds the position for a size given as a string', () => {
    const formatted = formatPartialTpslSize({ size: '0.115', szDecimals: 2 });

    expect(parseFloat(formatted)).toBeLessThanOrEqual(0.115);
  });

  it('leaves a size already on the size grid untouched', () => {
    expect(formatPartialTpslSize({ size: 0.11, szDecimals: 2 })).toBe('0.11');
  });

  it('keeps a grid-aligned size intact despite float representation error', () => {
    // 0.07 * 3 is 0.21000000000000002 in IEEE 754; flooring must not shave a
    // whole increment off a size that is really on the grid.
    expect(formatPartialTpslSize({ size: 0.07 * 3, szDecimals: 2 })).toBe(
      '0.21',
    );
  });

  it('rejects a size that floors away at the asset precision', () => {
    // Rounding half-up would have turned this into '0.01'; the exchange reads a
    // zero-sized trigger as covering the whole position, so it must be refused.
    expect(() => formatPartialTpslSize({ size: 0.006, szDecimals: 2 })).toThrow(
      PERPS_ERROR_CODES.ORDER_TPSL_SIZE_INVALID,
    );
  });

  // Flooring widens the refused band from below half an increment to below a
  // whole one: a size in [0.5, 1) increment used to round *up* to one increment
  // and reach the exchange, and is now refused. That is the intended trade —
  // rounding a reduce-only size up is the defect being fixed — but it is
  // consumer-visible, so the boundary is pinned here rather than left to follow
  // incidentally from the flooring.
  it.each([
    { size: 0.0004, label: 'below half an increment' },
    { size: 0.0005, label: 'exactly half an increment' },
    { size: 0.0009, label: 'just below a whole increment' },
  ])('refuses a size $label ($size at szDecimals 3)', ({ size }) => {
    expect(() => formatPartialTpslSize({ size, szDecimals: 3 })).toThrow(
      PERPS_ERROR_CODES.ORDER_TPSL_SIZE_INVALID,
    );
  });

  it('accepts a size of exactly one increment, the first representable size', () => {
    expect(formatPartialTpslSize({ size: 0.001, szDecimals: 3 })).toBe('0.001');
  });

  it('rejects a non-numeric size', () => {
    expect(() => formatPartialTpslSize({ size: 'abc', szDecimals: 2 })).toThrow(
      PERPS_ERROR_CODES.ORDER_TPSL_SIZE_INVALID,
    );
  });
});

// This is the pre-side-effect gate for updatePositionTPSL: it runs before
// trading setup prompts for signatures and before the pre-cancel sweep clears
// the position's existing triggers. It must therefore agree with the size that
// is actually submitted, which formatPartialTpslSize FLOORS. Checking with the
// half-up formatter accepted sizes in [0.5, 1) increments here and refused them
// only afterwards, once those side effects had already run.
describe('validateOrderPrecision', () => {
  it.each([
    { size: '0.0004', label: 'below half an increment' },
    { size: '0.0005', label: 'exactly half an increment' },
    { size: '0.0007', label: 'between half and one increment' },
    { size: '0.0009', label: 'just below one increment' },
  ])(
    'refuses a partial TP/SL size $label ($size at szDecimals 3)',
    ({ size }) => {
      expect(
        validateOrderPrecision({ takeProfitSize: size, szDecimals: 3 }),
      ).toStrictEqual({
        isValid: false,
        error: PERPS_ERROR_CODES.ORDER_TPSL_SIZE_INVALID,
      });
    },
  );

  it('refuses a limit price that formats to zero at the asset tick', () => {
    expect(
      validateOrderPrecision({ price: '0.0000001', szDecimals: 3 }),
    ).toStrictEqual({
      isValid: false,
      error: PERPS_ERROR_CODES.ORDER_PRICE_POSITIVE,
    });
  });

  it('accepts a limit price on the asset tick', () => {
    expect(
      validateOrderPrecision({ price: '44900', szDecimals: 3 }),
    ).toStrictEqual({ isValid: true });
  });

  it('accepts a size of exactly one increment, the smallest submittable size', () => {
    expect(
      validateOrderPrecision({ takeProfitSize: '0.001', szDecimals: 3 }),
    ).toStrictEqual({ isValid: true });
  });

  it('applies the same floor to a stop loss size', () => {
    expect(
      validateOrderPrecision({ stopLossSize: '0.0007', szDecimals: 3 }),
    ).toStrictEqual({
      isValid: false,
      error: PERPS_ERROR_CODES.ORDER_TPSL_SIZE_INVALID,
    });
  });

  it('agrees with the size formatPartialTpslSize would submit', () => {
    // The two must not disagree: anything this gate accepts has to survive
    // flooring, or the refusal lands after the side effects again.
    for (const size of ['0.0004', '0.0005', '0.0007', '0.0009', '0.001']) {
      const accepted = validateOrderPrecision({
        takeProfitSize: size,
        szDecimals: 3,
      }).isValid;

      let submits = true;
      try {
        formatPartialTpslSize({ size, szDecimals: 3 });
      } catch {
        submits = false;
      }

      expect(accepted).toBe(submits);
    }
  });
});
