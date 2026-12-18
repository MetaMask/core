import type { BlockTracker } from '@metamask/eth-block-tracker';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';

import { createEthFilterMiddleware } from '../src/index.js';
import type { FilterProvider } from '../src/types.js';

/**
 * Create the filter middleware with a stubbed block tracker and provider.
 *
 * @returns The middleware.
 */
function createMiddleware(): ReturnType<typeof createEthFilterMiddleware> {
  // Type assertions: the stubs only implement the methods that are used.
  const blockTracker = {
    getLatestBlock: vi.fn(async () => '0x1'),
    on: vi.fn(),
    removeListener: vi.fn(),
  } as unknown as BlockTracker;
  const provider = {
    request: vi.fn(async () => null),
    sendAsync: vi.fn(
      (_payload: unknown, callback: (...args: unknown[]) => void) =>
        callback(null, { result: [] }),
    ),
  } as unknown as FilterProvider;
  return createEthFilterMiddleware({ blockTracker, provider });
}

describe('installed filters', () => {
  it('have an ID that can be used without a cast, for block filters', async () => {
    const middleware = createMiddleware();

    const filter = await middleware.newBlockFilter();

    expectTypeOf(filter.id).toEqualTypeOf<number>();
    expectTypeOf(filter.idHex).toEqualTypeOf<string>();
    expect(await middleware.getFilterChanges(filter.idHex)).toStrictEqual([]);
    expect(await middleware.uninstallFilter(filter.idHex)).toBe(true);
  });

  it('have an ID that can be used without a cast, for transaction filters', async () => {
    const middleware = createMiddleware();

    const filter = await middleware.newPendingTransactionFilter();

    expectTypeOf(filter.idHex).toEqualTypeOf<string>();
    expect(await middleware.getFilterChanges(filter.idHex)).toStrictEqual([]);
    expect(await middleware.uninstallFilter(filter.idHex)).toBe(true);
  });

  it('have an ID that can be used without a cast, for log filters', async () => {
    const middleware = createMiddleware();

    const filter = await middleware.newLogFilter();

    expectTypeOf(filter.idHex).toEqualTypeOf<string>();
    expect(await middleware.getFilterLogs(filter.idHex)).toStrictEqual([]);
    expect(await middleware.uninstallFilter(filter.idHex)).toBe(true);
  });
});
