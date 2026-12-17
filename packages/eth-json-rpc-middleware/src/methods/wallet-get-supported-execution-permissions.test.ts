import type { Hex } from '@metamask/byte-utils';
import type { Json } from '@metamask/type-utils';
import type { JsonRpcRequest } from '@metamask/utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockedFunction } from 'vitest';

import type { WalletMiddlewareParams } from '../wallet.js';
import type {
  GetSupportedExecutionPermissionsResult,
  ProcessGetSupportedExecutionPermissionsHook,
} from './wallet-get-supported-execution-permissions.js';
import { createWalletGetSupportedExecutionPermissionsHandler } from './wallet-get-supported-execution-permissions.js';

const RESULT_MOCK: GetSupportedExecutionPermissionsResult = {
  'native-token-allowance': {
    chainIds: ['0x123', '0x345'] as Hex[],
    ruleTypes: ['expiry', 'redeemer'],
  },
  'erc20-token-allowance': {
    chainIds: ['0x123'] as Hex[],
    ruleTypes: [],
  },
  'erc721-token-allowance': {
    chainIds: ['0x123'] as Hex[],
    ruleTypes: ['expiry', 'redeemer'],
  },
};

const REQUEST_MOCK = {
  params: [],
} as unknown as JsonRpcRequest;

describe('wallet_getSupportedExecutionPermissions', () => {
  let request: JsonRpcRequest;
  let processGetSupportedExecutionPermissionsMock: MockedFunction<ProcessGetSupportedExecutionPermissionsHook>;
  let context: WalletMiddlewareParams['context'];

  const callMethod = async (): Promise<Readonly<Json> | undefined> => {
    const handler = createWalletGetSupportedExecutionPermissionsHandler({
      processGetSupportedExecutionPermissions:
        processGetSupportedExecutionPermissionsMock,
    });
    return handler({ request, context } as WalletMiddlewareParams);
  };

  beforeEach(() => {
    vi.resetAllMocks();

    request = { ...REQUEST_MOCK };

    context = new Map([
      ['origin', 'test-origin'],
    ]) as WalletMiddlewareParams['context'];

    processGetSupportedExecutionPermissionsMock = vi.fn();
    processGetSupportedExecutionPermissionsMock.mockResolvedValue(RESULT_MOCK);
  });

  it('calls hook', async () => {
    await callMethod();
    expect(processGetSupportedExecutionPermissionsMock).toHaveBeenCalledWith(
      request,
      context,
    );
  });

  it('returns result from hook', async () => {
    const result = await callMethod();
    expect(result).toStrictEqual(RESULT_MOCK);
  });

  it('throws if no hook', async () => {
    await expect(
      createWalletGetSupportedExecutionPermissionsHandler({})({
        request,
      } as WalletMiddlewareParams),
    ).rejects.toThrow(
      'wallet_getSupportedExecutionPermissions - no middleware configured',
    );
  });

  describe('params validation', () => {
    it.each([
      ['undefined', undefined],
      ['empty array', []],
      ['empty object', {}],
    ])('accepts params as %s', async (_description, params) => {
      request = { ...REQUEST_MOCK, params };
      expect(await callMethod()).toStrictEqual(RESULT_MOCK);
    });

    it.each([
      ['non-empty array', [1]],
      ['non-empty object', { foo: 'bar' }],
      ['string', 'invalid'],
      ['number', 123],
      ['null', null],
    ])('rejects invalid params: %s', async (_description, params) => {
      request = { ...REQUEST_MOCK, params } as unknown as JsonRpcRequest;
      await expect(callMethod()).rejects.toThrow(/Invalid params/u);
    });
  });
});
