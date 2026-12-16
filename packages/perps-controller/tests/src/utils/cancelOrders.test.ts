import { describe, expect, it } from 'vitest';

import type { CancelOrdersParams } from '../../../src/types/index.js';
import { resolveCancelSelection } from '../../../src/utils/cancelOrders.js';

const orders = [{ orderId: 'one', providerId: 'hyperliquid' as const }];

describe('resolveCancelSelection', () => {
  it.each([
    [{}, { kind: 'all' }],
    [{ cancelAll: false }, { kind: 'all' }],
    [
      { cancelAll: true, orders: [], orderIds: [], symbols: [] },
      { kind: 'all' },
    ],
    [
      { orders, orderIds: ['ignored'], symbols: ['ignored'] },
      { kind: 'orders', orders },
    ],
    [{ orders: [], orderIds: ['ignored'] }, { kind: 'none' }],
    [
      { orderIds: ['one'], symbols: ['ignored'] },
      { kind: 'orderIds', orderIds: ['one'] },
    ],
    [{ orderIds: [], symbols: ['ignored'] }, { kind: 'none' }],
    [{ symbols: ['BTC'] }, { kind: 'symbols', symbols: ['BTC'] }],
    [{ symbols: [] }, { kind: 'none' }],
  ] satisfies [CancelOrdersParams, unknown][])(
    'resolves %j to %j',
    (params, expected) => {
      expect(resolveCancelSelection(params)).toStrictEqual(expected);
    },
  );
});
