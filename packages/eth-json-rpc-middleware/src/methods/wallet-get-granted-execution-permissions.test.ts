import type { Hex } from '@metamask/byte-utils';
import type { Json } from '@metamask/type-utils';
import type { JsonRpcRequest } from '@metamask/utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockedFunction } from 'vitest';

import type { WalletMiddlewareParams } from '../wallet.js';
import type {
  GetGrantedExecutionPermissionsResult,
  ProcessGetGrantedExecutionPermissionsHook,
} from './wallet-get-granted-execution-permissions.js';
import { createWalletGetGrantedExecutionPermissionsHandler } from './wallet-get-granted-execution-permissions.js';

const RESULT_MOCK: GetGrantedExecutionPermissionsResult = [
  {
    chainId: '0x01',
    from: '0x5B38Da6a701c568545dCfcB03FcB875f56beddC4',
    to: '0x016562aA41A8697720ce0943F003141f5dEAe006',
    permission: {
      type: 'native-token-allowance',
      isAdjustmentAllowed: true,
      data: {
        allowance: '0x1DCD65000000',
      },
    },
    context: '0x016562aA41A8697720ce0943F003141f5dEAe0060000771577157715',
    dependencies: [
      {
        factory: '0x1234567890123456789012345678901234567890',
        factoryData: '0xabcdef',
      },
    ],
    delegationManager: '0xAb8483F64d9C6d1EcF9b849Ae677dD3315835cb2',
  },
];

const REQUEST_MOCK = {
  params: [],
} as unknown as JsonRpcRequest;

describe('wallet_getGrantedExecutionPermissions', () => {
  let request: JsonRpcRequest;
  let processGetGrantedExecutionPermissionsMock: MockedFunction<ProcessGetGrantedExecutionPermissionsHook>;
  let context: WalletMiddlewareParams['context'];

  const callMethod = async (): Promise<Readonly<Json> | undefined> => {
    const handler = createWalletGetGrantedExecutionPermissionsHandler({
      processGetGrantedExecutionPermissions:
        processGetGrantedExecutionPermissionsMock,
    });
    return handler({ request, context } as WalletMiddlewareParams);
  };

  beforeEach(() => {
    vi.resetAllMocks();

    request = { ...REQUEST_MOCK };

    context = new Map([
      ['origin', 'test-origin'],
    ]) as WalletMiddlewareParams['context'];

    processGetGrantedExecutionPermissionsMock = vi.fn();
    processGetGrantedExecutionPermissionsMock.mockResolvedValue(RESULT_MOCK);
  });

  it('calls hook', async () => {
    await callMethod();
    expect(processGetGrantedExecutionPermissionsMock).toHaveBeenCalledWith(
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
      createWalletGetGrantedExecutionPermissionsHandler({})({
        request,
      } as WalletMiddlewareParams),
    ).rejects.toThrow(
      'wallet_getGrantedExecutionPermissions - no middleware configured',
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
