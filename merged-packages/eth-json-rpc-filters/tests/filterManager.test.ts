import type { BlockTracker } from '@metamask/eth-block-tracker';
import { JsonRpcEngine } from '@metamask/json-rpc-engine';
import { Mutex } from 'async-mutex';
import { describe, expect, it, vi } from 'vitest';

import { createEthFilterMiddleware } from '../src/index.js';
import type { FilterProvider } from '../src/types.js';

describe('createEthFilterMiddleware', () => {
  it('responds with an error when the mutex cannot be acquired', async () => {
    vi.spyOn(Mutex.prototype, 'acquire').mockRejectedValue(
      new Error('Mutex failed'),
    );
    // Type assertions: the stubs only implement the methods that are used.
    const blockTracker = {
      getLatestBlock: vi.fn(async () => '0x1'),
      on: vi.fn(),
      removeListener: vi.fn(),
    } as unknown as BlockTracker;
    const provider = { request: vi.fn() } as unknown as FilterProvider;
    const engine = new JsonRpcEngine();
    engine.push(createEthFilterMiddleware({ blockTracker, provider }));

    const response = await engine.handle({
      id: 1,
      jsonrpc: '2.0',
      method: 'eth_newBlockFilter',
      params: [],
    });

    expect(response).toMatchObject({ error: { message: 'Mutex failed' } });
  }, 1000);
});
