import type { AbstractRpcService } from '@metamask/network-controller';
import { describe, it, expectTypeOf } from 'vitest';

import type { AbstractRpcServiceLike } from './types.js';

describe('AbstractRpcServiceLike', () => {
  // Confirm that the `AbstractRpcServiceLike` type in this repo is compatible
  // with the type of the `request` method from `AbstractRpcService` in
  // `@metamask/network-controller` (from where it was copied).
  it('is compatible with `AbstractRpcService` from `@metamask/network-controller`', () => {
    expectTypeOf<AbstractRpcService>().toExtend<AbstractRpcServiceLike>();
  });
});
