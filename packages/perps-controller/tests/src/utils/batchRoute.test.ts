import { describe, expect, it } from 'vitest';

import { PERPS_ERROR_CODES } from '../../../src/perpsErrorCodes.js';
import type {
  PerpsProvider,
  PerpsProviderType,
} from '../../../src/types/index.js';
import {
  batchRouteRefusal,
  resolveBatchRoute,
} from '../../../src/utils/batchRoute.js';
import { resolveCancelSelection } from '../../../src/utils/cancelOrders.js';

const orders = [{ orderId: 'one', providerId: 'hyperliquid' as const }];

const multiVenueProvider = {
  protocolId: 'aggregated',
  getProviderIds: () => ['hyperliquid', 'lighter'],
} as PerpsProvider;

describe('resolveBatchRoute', () => {
  it.each([
    { orderIds: ['one'] },
    { symbols: ['BTC'] },
    { cancelAll: true },
    {},
  ])('refuses non-empty legacy filters %j', (params) => {
    expect(
      resolveBatchRoute(multiVenueProvider, {}, resolveCancelSelection(params))
        .kind,
    ).toBe('refused');
  });
  it.each([{ orders }, { orders: [] }, { orderIds: [] }, { symbols: [] }])(
    'leaves unambiguous selections %j unrouted',
    (params) => {
      expect(
        resolveBatchRoute(
          multiVenueProvider,
          {},
          resolveCancelSelection(params),
        ).kind,
      ).toBe('unrouted');
    },
  );
  it('allows legacy filters on a direct single-venue provider', () => {
    expect(
      resolveBatchRoute(
        { protocolId: 'hyperliquid' } as PerpsProvider,
        {},
        resolveCancelSelection({ orderIds: ['one'] }),
      ).kind,
    ).toBe('unrouted');
  });
  it('infers the venue for legacy filters on a single-venue wrapper', () => {
    expect(
      resolveBatchRoute(
        {
          protocolId: 'aggregated',
          getProviderIds: (): PerpsProviderType[] => ['hyperliquid'],
        } as PerpsProvider,
        {},
        resolveCancelSelection({ orderIds: ['one'] }),
      ),
    ).toStrictEqual({ kind: 'routed', providerId: 'hyperliquid' });
  });
  it('fails closed for an aggregated wrapper with unknown membership', () => {
    expect(
      resolveBatchRoute(
        { protocolId: 'aggregated' } as PerpsProvider,
        {},
        resolveCancelSelection({ symbols: ['BTC'] }),
      ).kind,
    ).toBe('refused');
  });
  it('reports a refusal through PROVIDER_ROUTE_REQUIRED', () => {
    expect(batchRouteRefusal().error).toBe(
      PERPS_ERROR_CODES.PROVIDER_ROUTE_REQUIRED,
    );
  });
  it('rejects an explicit route to an unregistered venue', () => {
    expect(() =>
      resolveBatchRoute(
        multiVenueProvider,
        { providerId: 'unknown' as PerpsProviderType },
        resolveCancelSelection({ orders }),
      ),
    ).toThrow(PERPS_ERROR_CODES.PROVIDER_NOT_FOUND);
  });
  it('flags item routes that contradict the explicit batch venue', () => {
    expect(
      resolveBatchRoute(
        multiVenueProvider,
        {
          providerId: 'lighter',
          orders: [{ orderId: 'one', providerId: 'hyperliquid' }],
        },
        resolveCancelSelection({ orders }),
      ).kind,
    ).toBe('refused');
  });
});
