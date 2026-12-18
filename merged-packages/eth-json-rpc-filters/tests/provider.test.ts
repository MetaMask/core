import type { InternalProvider } from '@metamask/eth-json-rpc-provider';
import type { MiddlewareContext } from '@metamask/json-rpc-engine/v2';
import { describe, expectTypeOf, it } from 'vitest';

import type { FilterProvider } from '../src/types.js';

describe('FilterProvider', () => {
  it('accepts a provider with the default middleware context', () => {
    expectTypeOf<InternalProvider>().toExtend<FilterProvider>();
  });

  it('accepts a provider with a more specific middleware context, like the one that `NetworkController` creates', () => {
    type NetworkControllerProvider = InternalProvider<
      MiddlewareContext<
        { origin: string; skipCache: boolean } & Record<string, unknown>
      >
    >;

    expectTypeOf<NetworkControllerProvider>().toExtend<FilterProvider>();
  });
});
