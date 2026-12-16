import type { BlockTracker } from '@metamask/eth-block-tracker';
import { JsonRpcEngine } from '@metamask/json-rpc-engine';
import { describe, expect, it, vi } from 'vitest';

import type { FilterProvider } from '../src/types.js';
import { createSubscriptionMiddleware } from '../src/index.js';

/**
 * Create an engine with the subscription middleware, and a function that sends
 * a request with the given params through it.
 *
 * @returns A function that sends a request and returns the response.
 */
function createSubscriptionEngine(): (
  method: string,
  params: unknown,
) => Promise<{ result?: unknown; error?: { message: string } }> {
  // Type assertions: the stubs only implement the methods that are used.
  const blockTracker = {
    getLatestBlock: vi.fn(async () => '0x1'),
    on: vi.fn(),
    removeListener: vi.fn(),
  } as unknown as BlockTracker;
  const provider = { request: vi.fn() } as unknown as FilterProvider;
  const { middleware } = createSubscriptionMiddleware({
    blockTracker,
    provider,
  });
  const engine = new JsonRpcEngine();
  engine.push(middleware);

  let id = 0;
  return async (method, params) => {
    id += 1;
    // Type assertion: the params are not valid JSON-RPC params on purpose, to
    // test that params that are keyed by position are accepted.
    const response = await engine.handle({
      id,
      jsonrpc: '2.0',
      method,
      params,
    } as never);
    // Type assertion: the response is either a result or an error.
    return response as { result?: unknown; error?: { message: string } };
  };
}

describe('subscription middleware params', () => {
  it('subscribes with positional params', async () => {
    const send = createSubscriptionEngine();

    const response = await send('eth_subscribe', ['newHeads']);

    expect(response.result).toBeTypeOf('string');
  });

  it('subscribes with object params that are keyed by position', async () => {
    const send = createSubscriptionEngine();

    const response = await send('eth_subscribe', { 0: 'newHeads' });

    expect(response.result).toBeTypeOf('string');
  });

  it('rejects an unsupported subscription type without params', async () => {
    const send = createSubscriptionEngine();

    const response = await send('eth_subscribe', {});

    expect(response.error?.message).toContain(
      'unsupported subscription type "undefined"',
    );
  });

  it('unsubscribes with positional params', async () => {
    const send = createSubscriptionEngine();
    const { result: subId } = await send('eth_subscribe', ['newHeads']);

    const response = await send('eth_unsubscribe', [subId]);

    expect(response.result).toBe(true);
  });

  it('unsubscribes with object params that are keyed by position', async () => {
    const send = createSubscriptionEngine();
    const { result: subId } = await send('eth_subscribe', ['newHeads']);

    const response = await send('eth_unsubscribe', { 0: subId });

    expect(response.result).toBe(true);
  });

  it('returns false when unsubscribing from an unknown subscription', async () => {
    const send = createSubscriptionEngine();

    expect((await send('eth_unsubscribe', ['0x1234'])).result).toBe(false);
    expect((await send('eth_unsubscribe', { 0: '0x1234' })).result).toBe(false);
  });

  it('returns false when unsubscribing without params', async () => {
    const send = createSubscriptionEngine();

    const response = await send('eth_unsubscribe', {});

    expect(response.result).toBe(false);
  });
});
