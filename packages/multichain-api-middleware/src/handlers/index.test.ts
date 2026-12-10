import { createMethodMiddleware } from '@metamask/json-rpc-engine';
import { Messenger, MOCK_ANY_NAMESPACE } from '@metamask/messenger';
import { describe, expect, it } from 'vitest';

import { methodHandlers } from './index.js';
import type { MethodHandlerHooks } from './index.js';

const makeMockHooks = (): MethodHandlerHooks => ({
  sortAccountIdsByLastSelected: (accounts) => accounts,
  getCapabilities: () => Promise.resolve({}),
});

describe('methodHandlers', () => {
  it('constructs a method middleware from the handlers', () => {
    const middleware = createMethodMiddleware({
      handlers: methodHandlers,
      hooks: makeMockHooks(),
      messenger: new Messenger({ namespace: MOCK_ANY_NAMESPACE }),
    });
    expect(middleware).toBeDefined();
  });
});
