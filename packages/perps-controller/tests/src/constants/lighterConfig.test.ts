import { describe, expect, it } from 'vitest';

import * as publicConstants from '../../../src/constants/index.js';
import {
  computeLighterMinOrderSize,
  fromLighterInteger,
  getLighterChainId,
  getLighterHttpEndpoint,
  getLighterTransactionOutcome,
  LIGHTER_ENDPOINTS,
  LIGHTER_MAINNET_CHAIN_ID,
  LIGHTER_TESTNET_CHAIN_ID,
  LIGHTER_TX_TYPE_CANCEL_ORDER,
  LIGHTER_TX_TYPE_CHANGE_PUB_KEY,
  LIGHTER_TX_TYPE_CREATE_ORDER,
  parseLighterStrictDecimal,
  toLighterInteger,
} from '../../../src/constants/lighterConfig.js';
import * as lighterPolicy from '../../../src/constants/lighterConfig.js';

describe('lighterConfig', () => {
  it('can read back the largest batch written into a nonce ledger', () => {
    expect(lighterPolicy.LIGHTER_NONCE_LEDGER_LIMIT).toBeGreaterThanOrEqual(
      lighterPolicy.LIGHTER_REST_BATCH_SIZE,
    );
  });
  it.each([
    ['LIGHTER_SCALE_SETTLEMENT_WINDOW_MS', 10000],
    ['LIGHTER_SCALE_SETTLEMENT_POLL_MS', 250],
    ['LIGHTER_CHASE_CANCEL_SETTLEMENT_WINDOW_MS', 10000],
    ['LIGHTER_CHASE_CANCEL_SETTLEMENT_POLL_MS', 250],
  ] as const)(
    'exports the %s settlement policy through both constants entrypoints',
    (name, value) => {
      const policy: Record<string, unknown> = lighterPolicy;
      const exported: Record<string, unknown> = publicConstants;
      expect(policy[name]).toBe(value);
      expect(exported[name]).toBe(value);
    },
  );

  describe('chain ids', () => {
    it('returns testnet chain id 300', () => {
      expect(getLighterChainId('testnet')).toBe(300);
      expect(LIGHTER_TESTNET_CHAIN_ID).toBe(300);
    });

    it('returns mainnet chain id 304', () => {
      expect(getLighterChainId('mainnet')).toBe(304);
      expect(LIGHTER_MAINNET_CHAIN_ID).toBe(304);
    });
  });

  describe('endpoints', () => {
    it('returns the testnet HTTP endpoint', () => {
      expect(getLighterHttpEndpoint('testnet')).toBe(
        'https://api.testnet.lighter.xyz',
      );
    });

    it('returns the mainnet HTTP endpoint', () => {
      expect(getLighterHttpEndpoint('mainnet')).toBe(
        'https://mainnet.zklighter.elliot.ai',
      );
    });

    it('defines websocket endpoints per network', () => {
      expect(LIGHTER_ENDPOINTS.testnet.ws).toBe(
        'wss://api.testnet.lighter.xyz/stream',
      );
      expect(LIGHTER_ENDPOINTS.mainnet.ws).toBe(
        'wss://mainnet.zklighter.elliot.ai/stream',
      );
    });
  });

  describe('transaction types', () => {
    it('matches the lighter-go txtypes constants', () => {
      expect(LIGHTER_TX_TYPE_CHANGE_PUB_KEY).toBe(8);
      expect(LIGHTER_TX_TYPE_CREATE_ORDER).toBe(14);
      expect(LIGHTER_TX_TYPE_CANCEL_ORDER).toBe(15);
    });

    it.each([
      [0, 'failed'],
      [1, 'pending'],
      [2, 'executed'],
      [3, 'pending-final'],
    ] as const)('maps documented transaction status %s', (status, outcome) => {
      expect(getLighterTransactionOutcome(status)).toBe(outcome);
    });

    it('rejects undocumented transaction statuses', () => {
      expect(getLighterTransactionOutcome(4)).toBeNull();
      expect(getLighterTransactionOutcome('2')).toBeNull();
    });
  });

  describe('integerization', () => {
    it('converts human values to wire integers', () => {
      expect(toLighterInteger(0.05, 5)).toBe(5000);
      expect(toLighterInteger(187.25, 1)).toBe(1873);
      expect(toLighterInteger(100000, 1)).toBe(1000000);
    });

    it('throws on values that overflow the safe-integer wire format', () => {
      // 1e300 * 10^5 = 1e305: finite, but stringifies as '1e+305' in
      // signer params instead of an integer.
      expect(() => toLighterInteger(1e300, 5)).toThrow(
        "outside Lighter's integer range",
      );
      expect(() => toLighterInteger(Infinity, 1)).toThrow(
        "outside Lighter's integer range",
      );
      expect(() => toLighterInteger(NaN, 1)).toThrow(
        "outside Lighter's integer range",
      );
      // The largest representable value (MAX_SAFE_INTEGER) still passes.
      expect(toLighterInteger(90071992547409.9, 2)).toBe(
        Number.MAX_SAFE_INTEGER,
      );
    });

    it('strict decimal parsing tolerates unvalidated runtime types and flags prefix-numerics', () => {
      // Venue REST is type-cast without runtime validation: missing/null/
      // numeric values must yield null for callers' explicit error paths,
      // never a TypeError that generic catches misread as a fetch failure.
      expect(parseLighterStrictDecimal(undefined)).toBeNull();
      expect(parseLighterStrictDecimal(null)).toBeNull();
      expect(parseLighterStrictDecimal(0.5)).toBeNull();
      expect(parseLighterStrictDecimal('0.1oops')).toBeNull();
      expect(parseLighterStrictDecimal('')).toBeNull();
      expect(parseLighterStrictDecimal(' 0.5 ')).toBe(0.5);
      expect(parseLighterStrictDecimal('-1.5e2')).toBe(-150);
      // Overflow exponent parses to Infinity: finiteness is the CALLER's
      // check, and every caller performs it.
      expect(parseLighterStrictDecimal('1e999')).toBe(Infinity);
    });

    it('returns zero/negative results as-is (positivity policy lives in the signer wrapper)', () => {
      // Generic converter contract: range-checked but sign-agnostic. The
      // provider's internal signer-wire wrapper enforces positive intent.
      expect(toLighterInteger(0.04, 1)).toBe(0);
      expect(toLighterInteger(1e-9, 5)).toBe(0);
      // Math.round rounds -.5 toward +Infinity.
      expect(toLighterInteger(-187.25, 1)).toBe(-1872);
    });

    it('round-trips wire integers back to human values', () => {
      expect(fromLighterInteger(5000, 5)).toBe(0.05);
      expect(fromLighterInteger(1873, 1)).toBe(187.3);
    });
  });

  describe('computeLighterMinOrderSize', () => {
    const market = {
      minBaseAmount: '0.00020',
      minQuoteAmount: '10.000000',
      supportedSizeDecimals: 5,
    };

    it('uses the quote minimum when it dominates', () => {
      // At $100/base, 10 USDC requires 0.1 base > 0.0002 base minimum.
      expect(computeLighterMinOrderSize(market, 100)).toBeCloseTo(0.1, 5);
    });

    it('uses the base minimum when the price is high', () => {
      // At $100k/base, 10 USDC requires 0.0001 base < 0.0002 base minimum.
      expect(computeLighterMinOrderSize(market, 100_000)).toBeCloseTo(
        0.0002,
        5,
      );
    });

    it('rounds up to the market size step', () => {
      const size = computeLighterMinOrderSize(market, 30_000);
      // 10/30000 = 0.000333... → rounded up to 0.00034 at 5 decimals.
      expect(size).toBeCloseTo(0.00034, 6);
    });

    it.each([
      [{ ...market, minBaseAmount: '0.0002oops' }, 100],
      [{ ...market, minQuoteAmount: 'missing' }, 100],
      [{ ...market, minBaseAmount: '1e999' }, 100],
      [{ ...market, supportedSizeDecimals: Number.NaN }, 100],
      [{ ...market, supportedSizeDecimals: 101 }, 100],
      [market, Number.NaN],
      [market, 0],
    ])('fails closed for malformed minimum-size input', (input, price) => {
      expect(() => computeLighterMinOrderSize(input, price)).toThrow(
        'Invalid Lighter venue data',
      );
    });
  });

  describe('fee collector account indexes', () => {
    it('labels one fee collector wallet per client', () => {
      // Source of truth: the Lighter partner thread with Hasan Bal
      // (Dylan Butler's message, 2026-11-12); Lighter confirmed the fee
      // collectors stay on the Standard tier.
      expect(lighterPolicy.LIGHTER_FEE_COLLECTOR_ACCOUNT_INDEXES).toStrictEqual(
        {
          terminal: 768703,
          mobile: 768706,
          extension: 768705,
        },
      );
    });

    it('derives the tier-move skip list from the union of every client', () => {
      const indexes = Object.values(
        lighterPolicy.LIGHTER_FEE_COLLECTOR_ACCOUNT_INDEXES,
      );
      // The guard protects a fee collector connecting through ANY client,
      // not just its own — so the skip list must carry every entry.
      expect(
        lighterPolicy.LIGHTER_TIER_MOVE_SKIP_ACCOUNT_INDEXES,
      ).toStrictEqual(expect.arrayContaining(indexes));
      expect(
        lighterPolicy.LIGHTER_TIER_MOVE_SKIP_ACCOUNT_INDEXES,
      ).toHaveLength(indexes.length);
      // One wallet per client: no duplicates, no client left out.
      expect(new Set(indexes).size).toBe(indexes.length);
    });
  });
});
