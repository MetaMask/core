import { personalSign } from '@metamask/eth-sig-util';
import { asV2Middleware } from '@metamask/json-rpc-engine';
import {
  createMethodMiddleware,
  createOriginMiddleware,
  JsonRpcEngineV2,
  JsonRpcServer,
} from '@metamask/json-rpc-engine/v2';
import {
  Messenger,
  MOCK_ANY_NAMESPACE,
  MockAnyNamespace,
} from '@metamask/messenger';
import {
  createSelectedNetworkMiddleware,
  SelectedNetworkControllerGetNetworkClientIdForDomainAction,
} from '@metamask/selected-network-controller';
import { bytesToHex, hexToBytes, stringToBytes } from '@metamask/utils';
import { describe, it, expect } from 'vitest';

import { PersonalSignActions, personalSignHandler } from './personal-sign.js';

const origin = 'https://metamask.io';
const privateKey = hexToBytes(
  '0x4af1bceebf7f3634ec3cff8a2c38e51178d5d4ce585c52d6043e5e2cc3418bb0',
);
const address = '0x29c76e6ad8f28bb1004902578fb108c507be341b';

function setup() {
  const messenger = new Messenger<
    MockAnyNamespace,
    | PersonalSignActions
    | SelectedNetworkControllerGetNetworkClientIdForDomainAction
  >({
    namespace: MOCK_ANY_NAMESPACE,
  });

  messenger.registerActionHandler(
    'SelectedNetworkController:getNetworkClientIdForDomain',
    () => 'mainnet',
  );

  messenger.registerActionHandler(
    'NetworkController:getNetworkClientById',
    (id) =>
      id === 'mainnet' ? { configuration: { chainId: '0x1' } } : undefined,
  );

  messenger.registerActionHandler('PermissionController:getCaveat', () => ({
    value: {
      requiredScopes: {},
      optionalScopes: {
        'eip155:1': { accounts: [`eip155:1:${address}`] },
      },
      sessionProperties: {},
      isMultichainOrigin: false,
    },
  }));

  messenger.registerActionHandler(
    'SignatureController:newUnsignedPersonalMessage',
    async ({ data }) => personalSign({ privateKey, data }),
  );

  const engine = new JsonRpcEngineV2({
    middleware: [
      createOriginMiddleware(origin),
      asV2Middleware(createSelectedNetworkMiddleware(messenger)),
      createMethodMiddleware({
        handlers: { ['personal_sign']: personalSignHandler },
        messenger,
        hooks: {},
      }),
    ],
  });

  const server = new JsonRpcServer({ engine });

  return { engine, server, messenger };
}

describe('personal_sign', () => {
  it('prompts the user to sign a message', async () => {
    const { server } = setup();

    expect(
      await server.handle({
        id: 1,
        method: 'personal_sign',
        params: [bytesToHex(stringToBytes('foo')), address],
      }),
    ).toStrictEqual(
      expect.objectContaining({
        result:
          '0xc1c2645795b64d01bbabb6cab3544cc76309689ad6935a9e18ef37af63ce9a6601e32fa61cf48a2d8732dad4afa4e68edcd7f6d464d777076751b29c4781bf171c',
      }),
    );
  });

  it('recovers from swapped parameters', async () => {
    const { server } = setup();

    expect(
      await server.handle({
        id: 1,
        method: 'personal_sign',
        params: [address, bytesToHex(stringToBytes('foo'))],
      }),
    ).toStrictEqual(
      expect.objectContaining({
        result:
          '0xc1c2645795b64d01bbabb6cab3544cc76309689ad6935a9e18ef37af63ce9a6601e32fa61cf48a2d8732dad4afa4e68edcd7f6d464d777076751b29c4781bf171c',
      }),
    );
  });

  it.each([
    { params: [bytesToHex(stringToBytes('foo'))], code: -32000 },
    { params: [bytesToHex(stringToBytes('foo')), 1], code: -32602 },
  ])('rejects invalid parameters: $params', async ({ params, code }) => {
    const { server } = setup();

    expect(
      await server.handle({ id: 1, method: 'personal_sign', params }),
    ).toStrictEqual(
      expect.objectContaining({ error: expect.objectContaining({ code }) }),
    );
  });

  it('rejects accounts the origin is not permitted to use', async () => {
    const { server } = setup();

    expect(
      await server.handle({
        id: 1,
        method: 'personal_sign',
        params: [
          bytesToHex(stringToBytes('foo')),
          '0x0000000000000000000000000000000000000001',
        ],
      }),
    ).toStrictEqual(
      expect.objectContaining({
        error: expect.objectContaining({ code: 4100 }),
      }),
    );
  });
});
