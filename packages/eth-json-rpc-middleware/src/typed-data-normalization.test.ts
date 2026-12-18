import { bytesToHex } from '@metamask/byte-utils';
import { SignTypedDataVersion, TypedDataUtils } from '@metamask/eth-sig-util';
import type { MessageTypes, TypedMessage } from '@metamask/eth-sig-util';
import { JsonRpcEngineV2 } from '@metamask/json-rpc-engine/v2';
import type { JsonRpcMiddleware } from '@metamask/json-rpc-engine/v2';
import type { Json } from '@metamask/type-utils';
import type { JsonRpcRequest } from '@metamask/utils';
import { describe, expect, it } from 'vitest';

import { createHandleParams } from '../test/util/helpers.js';
import type { TypedMessageParams, WalletMiddlewareContext } from './index.js';
import {
  createTypedDataNormalizationMiddleware,
  createWalletMiddleware,
} from './index.js';

const ACCOUNT = '0xbe93f9bacbcffc8ee6663f2647917ed7a20a57bb';

const FIRST_ADDRESS = '0xcccccccccccccccccccccccccccccccccccccccc';

const SIGNATURE = '0x1234';

/**
 * Build an ERC-20 `Permit` typed message.
 *
 * @param message - The fields of the message to override.
 * @returns The typed message.
 */
function buildPermit(
  message: Record<string, unknown> = {},
): TypedMessage<MessageTypes> {
  return {
    types: {
      EIP712Domain: [
        { name: 'name', type: 'string' },
        { name: 'version', type: 'string' },
        { name: 'chainId', type: 'uint256' },
        { name: 'verifyingContract', type: 'address' },
      ],
      Permit: [
        { name: 'owner', type: 'address' },
        { name: 'spender', type: 'address' },
        { name: 'value', type: 'uint256' },
        { name: 'nonce', type: 'uint256' },
        { name: 'deadline', type: 'uint256' },
      ],
    },
    primaryType: 'Permit',
    domain: {
      name: 'USD Coin',
      version: '2',
      chainId: 1,
      verifyingContract: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
    },
    message: {
      owner: ACCOUNT,
      spender: '0x63605E53D422C4F1ac0e01390AC59aAf84C44A51',
      value: '1000',
      nonce: 0,
      deadline: 4482689033,
      ...message,
    },
  };
}

/**
 * Build a `Delegation` typed message.
 *
 * @param delegator - The delegator.
 * @returns The typed message.
 */
function buildDelegation(delegator: string): TypedMessage<MessageTypes> {
  return {
    types: {
      EIP712Domain: [
        { name: 'name', type: 'string' },
        { name: 'version', type: 'string' },
        { name: 'chainId', type: 'uint256' },
        { name: 'verifyingContract', type: 'address' },
      ],
      Delegation: [
        { name: 'delegate', type: 'address' },
        { name: 'delegator', type: 'address' },
        { name: 'authority', type: 'bytes32' },
        { name: 'caveats', type: 'Caveat[]' },
        { name: 'salt', type: 'uint256' },
      ],
      Caveat: [
        { name: 'enforcer', type: 'address' },
        { name: 'terms', type: 'bytes' },
      ],
    },
    primaryType: 'Delegation',
    domain: {
      name: 'DelegationManager',
      version: '1',
      chainId: 1,
      verifyingContract: '0xdb9B1e94B5b69Df7e401DDbedE43491141047dB3',
    },
    message: {
      delegate: FIRST_ADDRESS,
      delegator,
      authority: `0x${'f'.repeat(64)}`,
      caveats: [],
      salt: '1',
    },
  };
}

/**
 * Hash a typed message.
 *
 * @param typedData - The typed message, as a JSON string.
 * @returns The hash, as hex.
 */
function hash(typedData: string): string {
  return bytesToHex(
    TypedDataUtils.eip712Hash(parse(typedData), SignTypedDataVersion.V4),
  );
}

/**
 * Parse a typed message.
 *
 * @param typedData - The typed message, as a JSON string.
 * @returns The typed message.
 */
function parse(typedData: string): TypedMessage<MessageTypes> {
  const parsed: TypedMessage<MessageTypes> = JSON.parse(typedData);
  return parsed;
}

/**
 * Create an engine with the normalization middleware, followed by a middleware
 * that records the request it receives.
 *
 * @returns The engine and the requests received after normalization.
 */
function createEngine(): {
  engine: JsonRpcEngineV2<JsonRpcRequest>;
  requests: JsonRpcRequest[];
} {
  const requests: JsonRpcRequest[] = [];
  const recorder: JsonRpcMiddleware<JsonRpcRequest, Json> = ({ request }) => {
    requests.push(request);
    return null;
  };

  return {
    engine: JsonRpcEngineV2.create({
      middleware: [createTypedDataNormalizationMiddleware(), recorder],
    }),
    requests,
  };
}

describe('createTypedDataNormalizationMiddleware', () => {
  describe.each(['eth_signTypedData_v3', 'eth_signTypedData_v4'])(
    '%s',
    (method) => {
      it('replaces the typed data with the normalized typed data', async () => {
        const { engine, requests } = createEngine();
        const typedData = JSON.stringify(buildPermit({ spender: '0x0' }));

        await engine.handle(
          ...createHandleParams({ method, params: [ACCOUNT, typedData] }),
        );

        expect(requests).toHaveLength(1);
        expect(requests[0].params).toStrictEqual([
          ACCOUNT,
          JSON.stringify(
            buildPermit({
              spender: '0x0000000000000000000000000000000000000000',
            }),
          ),
        ]);
      });

      it('normalizes typed data that is an object', async () => {
        const { engine, requests } = createEngine();
        const typedData = buildPermit({ nonce: ' 1' });

        await engine.handle(
          ...createHandleParams({
            method,
            params: [ACCOUNT, typedData as unknown as Json],
          }),
        );

        expect(requests[0].params).toStrictEqual([
          ACCOUNT,
          JSON.stringify(buildPermit({ nonce: '1' })),
        ]);
      });

      it('replaces typed data that is an already normalized object with a JSON string', async () => {
        const { engine, requests } = createEngine();
        const typedData = buildPermit();

        await engine.handle(
          ...createHandleParams({
            method,
            params: [ACCOUNT, typedData as unknown as Json],
          }),
        );

        expect(requests[0].params).toStrictEqual([
          ACCOUNT,
          JSON.stringify(typedData),
        ]);
      });

      it('does not change typed data that is already normalized', async () => {
        const { engine, requests } = createEngine();
        const typedData = JSON.stringify(buildPermit());

        await engine.handle(
          ...createHandleParams({ method, params: [ACCOUNT, typedData] }),
        );

        expect(requests[0].params).toStrictEqual([ACCOUNT, typedData]);
      });

      it('keeps additional params', async () => {
        const { engine, requests } = createEngine();

        await engine.handle(
          ...createHandleParams({
            method,
            params: [
              ACCOUNT,
              JSON.stringify(buildPermit({ spender: '0x0' })),
              'extra',
            ],
          }),
        );

        expect(requests[0].params).toHaveLength(3);
        expect((requests[0].params as Json[])[2]).toBe('extra');
      });

      it('does not change typed data that cannot be parsed', async () => {
        const { engine, requests } = createEngine();

        await engine.handle(
          ...createHandleParams({ method, params: [ACCOUNT, 'invalid'] }),
        );

        expect(requests[0].params).toStrictEqual([ACCOUNT, 'invalid']);
      });

      it.each(['1234', '0x1234', 'not-an-address'])(
        'does not change typed data with the invalid verifying contract %j',
        async (verifyingContract) => {
          const { engine, requests } = createEngine();
          const typedData = JSON.stringify({
            ...buildPermit({ spender: '0x0' }),
            domain: { ...buildPermit().domain, verifyingContract },
          });

          await engine.handle(
            ...createHandleParams({ method, params: [ACCOUNT, typedData] }),
          );

          expect(requests[0].params).toStrictEqual([ACCOUNT, typedData]);
        },
      );

      it.each([1, true, { address: '0x1234' }])(
        'does not change typed data with the verifying contract %j that is not a string',
        async (verifyingContract) => {
          const { engine, requests } = createEngine();
          const typedData = JSON.stringify({
            ...buildPermit({ spender: '0x0' }),
            domain: { ...buildPermit().domain, verifyingContract },
          });

          await engine.handle(
            ...createHandleParams({ method, params: [ACCOUNT, typedData] }),
          );

          expect(requests[0].params).toStrictEqual([ACCOUNT, typedData]);
        },
      );

      it('does not change typed data that is an object with an invalid verifying contract', async () => {
        const { engine, requests } = createEngine();
        const typedData = {
          ...buildPermit({ spender: '0x0' }),
          domain: { ...buildPermit().domain, verifyingContract: '1234' },
        };

        await engine.handle(
          ...createHandleParams({
            method,
            params: [ACCOUNT, typedData as unknown as Json],
          }),
        );

        expect(requests[0].params).toStrictEqual([ACCOUNT, typedData]);
      });

      it.each(['0x1', '0X1', ' 1', '0b1', '+1', '01', 1])(
        'keeps the chain ID %j while normalizing other values',
        async (chainId) => {
          const { engine, requests } = createEngine();
          const typedData = {
            ...buildPermit({ spender: '0x0' }),
            domain: { ...buildPermit().domain, chainId },
          };

          await engine.handle(
            ...createHandleParams({
              method,
              params: [ACCOUNT, JSON.stringify(typedData)],
            }),
          );

          const normalizedTypedData = (requests[0].params as string[])[1];
          expect(parse(normalizedTypedData).domain.chainId).toStrictEqual(
            chainId,
          );
          expect(parse(normalizedTypedData).message.spender).toBe(
            '0x0000000000000000000000000000000000000000',
          );
          expect(hash(normalizedTypedData)).toBe(
            hash(JSON.stringify(typedData)),
          );
        },
      );

      it('does not change typed data in which only the chain ID would be normalized', async () => {
        const { engine, requests } = createEngine();
        const typedData = JSON.stringify({
          ...buildPermit(),
          domain: { ...buildPermit().domain, chainId: '0X1' },
        });

        await engine.handle(
          ...createHandleParams({ method, params: [ACCOUNT, typedData] }),
        );

        expect(requests[0].params).toStrictEqual([ACCOUNT, typedData]);
      });

      it('normalizes typed data with a number that is not finite in an undeclared key, keeping the number and the hash', async () => {
        const { engine, requests } = createEngine();
        const permit = buildPermit({ nonce: ' 1', junk: 'NON_FINITE' });
        const typedData = JSON.stringify({
          ...permit,
          types: {
            ...permit.types,
            EIP712Domain: permit.types.EIP712Domain.slice(0, 3),
          },
          domain: { ...permit.domain, verifyingContract: undefined },
        }).replace('"NON_FINITE"', '1e400');

        await engine.handle(
          ...createHandleParams({ method, params: [ACCOUNT, typedData] }),
        );

        const normalizedTypedData = (requests[0].params as string[])[1];
        const normalizedMessage = parse(normalizedTypedData).message;
        expect(normalizedMessage.nonce).toBe('1');
        expect(normalizedMessage.junk).toBe(Infinity);
        expect(hash(normalizedTypedData)).toBe(hash(typedData));
      });

      it('normalizes typed data with a number that is not finite and a verifying contract', async () => {
        const { engine, requests } = createEngine();
        const typedData = JSON.stringify(buildPermit({ nonce: ' 1' })).replace(
          '"value":"1000"',
          '"value":1e400',
        );

        await engine.handle(
          ...createHandleParams({ method, params: [ACCOUNT, typedData] }),
        );

        expect(requests[0].params).toStrictEqual([
          ACCOUNT,
          JSON.stringify(buildPermit({ nonce: '1', value: null })),
        ]);
      });
    },
  );

  it('normalizes a long decimal address to the address that is signed', async () => {
    const { engine, requests } = createEngine();
    const spender = `${'0'.repeat(10_000)}${BigInt(FIRST_ADDRESS).toString(10)}`;
    const typedData = JSON.stringify(buildPermit({ spender }));

    await engine.handle(
      ...createHandleParams({
        method: 'eth_signTypedData_v4',
        params: [ACCOUNT, typedData],
      }),
    );

    const normalizedTypedData = (requests[0].params as string[])[1];
    expect(parse(normalizedTypedData).message.spender).toBe(FIRST_ADDRESS);
    expect(normalizedTypedData.length).toBeLessThan(2_000);
    expect(hash(normalizedTypedData)).toBe(hash(typedData));
  });

  it.each([
    ['other methods', { method: 'personal_sign', params: [ACCOUNT, '0x0'] }],
    [
      'V1 typed data',
      { method: 'eth_signTypedData', params: [[], ACCOUNT] as Json[] },
    ],
    [
      'requests without typed data',
      { method: 'eth_signTypedData_v4', params: [ACCOUNT] },
    ],
    [
      'requests with object params',
      { method: 'eth_signTypedData_v4', params: { address: ACCOUNT } },
    ],
  ])('does not change %s', async (_, request) => {
    const { engine, requests } = createEngine();

    await engine.handle(
      ...createHandleParams(request as Partial<JsonRpcRequest<Json[]>>),
    );

    expect(requests[0]).toStrictEqual(expect.objectContaining(request));
  });

  it('does not change requests without params', async () => {
    const { engine, requests } = createEngine();

    await engine.handle({
      jsonrpc: '2.0',
      id: 1,
      method: 'eth_signTypedData_v4',
    });

    expect(requests[0]).not.toHaveProperty('params');
  });

  describe('with the wallet middleware', () => {
    /**
     * Create an engine with the wallet middleware.
     *
     * @param options - Options bag.
     * @param options.normalize - Whether to add the normalization middleware
     * before the wallet middleware.
     * @returns The engine and the typed message params that are processed.
     */
    function createWalletEngine({ normalize = true } = {}): {
      engine: JsonRpcEngineV2<JsonRpcRequest, WalletMiddlewareContext>;
      processed: TypedMessageParams[];
    } {
      const processed: TypedMessageParams[] = [];
      const walletMiddleware = createWalletMiddleware({
        getAccounts: async () => [ACCOUNT],
        getNetworkClientById: () => ({
          configuration: { chainId: '0x1' },
        }),
        processTypedMessageV4: async (msgParams) => {
          processed.push(msgParams);
          return SIGNATURE;
        },
      });

      return {
        engine: JsonRpcEngineV2.create({
          middleware: normalize
            ? [createTypedDataNormalizationMiddleware(), walletMiddleware]
            : [walletMiddleware],
        }),
        processed,
      };
    }

    it('processes a decimal delegator as the hex address that is signed', async () => {
      const { engine, processed } = createWalletEngine();
      const typedData = JSON.stringify(
        buildDelegation(BigInt(ACCOUNT).toString(10)),
      );

      const result = await engine.handle(
        ...createHandleParams({
          method: 'eth_signTypedData_v4',
          params: [ACCOUNT, typedData],
        }),
      );

      expect(result).toBe(SIGNATURE);
      expect(parse(processed[0].data).message.delegator).toBe(ACCOUNT);
      expect(hash(processed[0].data)).toBe(hash(typedData));
    });

    it('processes a short hex delegator as the hex address that is signed', async () => {
      const delegator = '0x0dd9b8a3c1b4e6e3c5f0b0d3d0a7b1c2d3e4f5a6';
      const { engine, processed } = createWalletEngine();
      const typedData = JSON.stringify(
        buildDelegation(`0x${delegator.slice(3)}`),
      );

      await engine.handle(
        ...createHandleParams({
          method: 'eth_signTypedData_v4',
          params: [ACCOUNT, typedData],
        }),
      );

      expect(parse(processed[0].data).message.delegator).toBe(delegator);
      expect(hash(processed[0].data)).toBe(hash(typedData));
    });

    it('processes the same typed data without the normalization middleware', async () => {
      const { engine, processed: processedWithoutMiddleware } =
        createWalletEngine({ normalize: false });
      const { engine: normalizingEngine, processed: processedWithMiddleware } =
        createWalletEngine();
      const request = {
        method: 'eth_signTypedData_v4',
        params: [
          ACCOUNT,
          JSON.stringify(buildDelegation(BigInt(ACCOUNT).toString(10))),
        ],
      };

      await engine.handle(...createHandleParams(request));
      await normalizingEngine.handle(...createHandleParams(request));

      expect(processedWithoutMiddleware[0].data).toBe(
        processedWithMiddleware[0].data,
      );
    });

    it.each([
      ['canonical', buildPermit()],
      ['changed', buildPermit({ nonce: ' 1' })],
    ])(
      'processes %s typed data that is an object as a JSON string, with and without the normalization middleware',
      async (_, typedData) => {
        const { engine, processed: processedWithoutMiddleware } =
          createWalletEngine({ normalize: false });
        const {
          engine: normalizingEngine,
          processed: processedWithMiddleware,
        } = createWalletEngine();
        const request = {
          method: 'eth_signTypedData_v4',
          params: [ACCOUNT, typedData as unknown as Json],
        };

        await engine.handle(...createHandleParams(request));
        await normalizingEngine.handle(...createHandleParams(request));

        expect(typeof processedWithoutMiddleware[0].data).toBe('string');
        expect(processedWithoutMiddleware[0].data).toBe(
          processedWithMiddleware[0].data,
        );
        expect(hash(processedWithMiddleware[0].data)).toBe(
          hash(JSON.stringify(typedData)),
        );
      },
    );
  });
});
