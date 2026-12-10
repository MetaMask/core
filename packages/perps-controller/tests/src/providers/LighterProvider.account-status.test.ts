import { beforeEach, describe, expect, it, vi } from 'vitest';

import { PerpsControllerError } from '../../../src/errors.js';
import { PERPS_ERROR_CODES } from '../../../src/perpsErrorCodes.js';
import { LighterApiError } from '../../../src/services/LighterClientService.js';
import {
  ACCOUNT,
  buildProvider,
  fakeStreamCtor,
  ownershipController,
  StreamFakeWebSocket,
} from '../../helpers/lighterProvider.js';
import type { BuiltProvider } from '../../helpers/lighterProvider.js';
import type { Deferred } from '../../helpers/serviceMocks.js';
import { createDeferred } from '../../helpers/serviceMocks.js';

vi.mock(
  import('../../../src/services/LighterClientService'),
  async (importOriginal) => ({
    ...(await importOriginal()),
    LighterClientService: vi.fn(),
  }),
);
vi.mock('../../../src/services/LighterWalletService');

const route = { providerId: 'lighter' } as const;
const absent = { subAccounts: [] };
const tick = async (): Promise<void> =>
  await new Promise((resolve) => setImmediate(resolve));

/**
 * Wait until the predicate holds, bounded across macrotask rounds.
 *
 * @param predicate - Completion check polled between rounds.
 */
const waitFor = async (predicate: () => boolean): Promise<void> => {
  for (let i = 0; i < 100; i += 1) {
    if (predicate()) {
      return;
    }
    await tick();
  }
};

const streamProvider = (registeredKey?: string): BuiltProvider =>
  buildProvider({
    configuredAccountIndex: null,
    webSocketCtor: fakeStreamCtor,
    registeredKey,
  });

describe('Lighter exchange account status', () => {
  beforeEach(() => {
    StreamFakeWebSocket.instances = [];
  });

  it.each([
    [
      '21100',
      async (): Promise<never> => {
        throw new LighterApiError('not found', 21100);
      },
    ],
    ['empty list', async (): Promise<typeof absent> => absent],
  ] as const)(
    'retries %s and caches only the resolved master index without signing',
    async (_label, missing) => {
      const { provider, clientInstance, calls } = streamProvider();
      const lookup = clientInstance.getAccountsByL1Address;
      lookup.mockImplementationOnce(missing);
      lookup.mockResolvedValueOnce({
        subAccounts: [ACCOUNT, { ...ACCOUNT, index: 0 }],
      });
      expect(await provider.getExchangeAccountStatus(route)).toStrictEqual({
        registered: false,
      });
      const registered = { registered: true, accountIndex: 0 };
      expect(await provider.getExchangeAccountStatus(route)).toStrictEqual(
        registered,
      );
      expect(await provider.getExchangeAccountStatus(route)).toStrictEqual(
        registered,
      );
      expect(lookup).toHaveBeenCalledTimes(2);
      expect(StreamFakeWebSocket.instances).toHaveLength(0);
      expect(calls).toStrictEqual([]);
      expect(clientInstance.getApiKeys).not.toHaveBeenCalled();
      expect(clientInstance.getNextNonce).not.toHaveBeenCalled();
      expect(clientInstance.sendTx).not.toHaveBeenCalled();
    },
  );

  it('reports an invalid configured index as a venue error, not an unregistered wallet', async () => {
    const { provider, clientInstance } = buildProvider();
    const failure = new LighterApiError('not found', 21100);
    clientInstance.getAccountByIndex.mockRejectedValueOnce(failure);
    await expect(provider.getExchangeAccountStatus(route)).rejects.toBe(
      failure,
    );
    const { controller, host } = ownershipController(provider);
    await controller.init();
    expect(
      await host.messenger.call(
        'PerpsController:getExchangeAccountStatus',
        route,
      ),
    ).toStrictEqual({
      registered: true,
      accountIndex: ACCOUNT.index,
    });
    expect(clientInstance.getAccountsByL1Address).not.toHaveBeenCalled();
  });

  it.each([
    new LighterApiError('venue unavailable', 500),
    new Error('network down'),
  ])('propagates %s unchanged', async (error) => {
    const { provider, clientInstance } = streamProvider();
    clientInstance.getAccountsByL1Address.mockRejectedValueOnce(error);
    await expect(provider.getExchangeAccountStatus(route)).rejects.toBe(error);
  });

  it.each([
    [{ ...ACCOUNT, accountType: 1 }, 'not a regular trading account'],
    [{ ...ACCOUNT, l1Address: '0xdead' }, 'not owned'],
    [{ ...ACCOUNT, index: -1 }, 'index is invalid'],
  ] as const)(
    'rejects unusable accounts rather than reporting absence: %j',
    async (account, message) => {
      const { provider, clientInstance } = streamProvider();
      clientInstance.getAccountsByL1Address.mockResolvedValue({
        subAccounts: [account],
      });
      await expect(provider.getExchangeAccountStatus(route)).rejects.toThrow(
        message,
      );
    },
  );

  it('rejects a malformed list and a deselected wallet', async () => {
    const { provider, clientInstance, getUserAddressMock } = streamProvider();
    clientInstance.getAccountsByL1Address.mockResolvedValue({});
    await expect(provider.getExchangeAccountStatus(route)).rejects.toThrow(
      TypeError,
    );
    getUserAddressMock.mockImplementation(() => {
      throw new Error('no wallet');
    });
    await expect(provider.getExchangeAccountStatus(route)).rejects.toThrow(
      'no wallet',
    );
  });

  it.each([
    [
      'status',
      (provider): Promise<unknown> => provider.getExchangeAccountStatus(route),
    ],
    [
      'account read',
      (provider): Promise<unknown> => provider.getAccountState(),
    ],
    [
      'recovery inventory',
      (provider): Promise<unknown> => provider.getPendingManualRecoveries(),
    ],
  ] satisfies [
    string,
    (provider: BuiltProvider['provider']) => Promise<unknown>,
  ][])(
    'resumes the existing account stream when %s discovers the account',
    async (_label, lookup) => {
      const { provider, clientInstance } = streamProvider('9c'.repeat(40));
      clientInstance.getAccountsByL1Address.mockResolvedValueOnce(absent);
      const callback = vi.fn();
      const positions = vi.fn();
      provider.subscribeToAccount({ callback });
      provider.subscribeToPositions({ callback: positions });
      provider.subscribeToOrders({ callback: vi.fn() });
      await tick();
      expect(callback).toHaveBeenCalledWith(
        expect.objectContaining({ totalBalance: '0' }),
      );
      expect(positions).toHaveBeenCalledWith([]);
      const [socket] = StreamFakeWebSocket.instances;
      socket.open();
      await lookup(provider);
      await tick();
      expect(
        socket.sent.map((frame): unknown => JSON.parse(frame)),
      ).toStrictEqual(
        expect.arrayContaining([
          ...[
            'user_stats/28',
            'account_all_positions/28',
            'account_all_trades/28',
          ].map((channel) => ({ type: 'subscribe', channel })),
          {
            type: 'subscribe',
            channel: 'account_all_orders/28',
            auth: 'auth-token',
          },
        ]),
      );
      socket.onmessage?.({
        data: JSON.stringify({
          type: 'subscribed/user_stats',
          channel: 'user_stats:28',
          stats: {
            collateral: '100',
            portfolio_value: '110',
            leverage: '2',
            available_balance: '60',
            margin_usage: '40',
            buying_power: '0',
          },
        }),
      });
      expect(callback).toHaveBeenLastCalledWith(
        expect.objectContaining({
          totalBalance: '110',
          spendableBalance: '60',
        }),
      );
      expect(StreamFakeWebSocket.instances).toHaveLength(1);
      expect(clientInstance.sendTx).not.toHaveBeenCalled();
      await provider.disconnect();
    },
  );

  it.each(['9c'.repeat(40), undefined])(
    'restores a balance-only stream without probing or using a trading key (%s)',
    async (registeredKey) => {
      const { provider, clientInstance, calls } = streamProvider(registeredKey);
      clientInstance.getAccountsByL1Address.mockResolvedValueOnce(absent);
      provider.subscribeToAccount({ callback: vi.fn() });
      await tick();
      const [socket] = StreamFakeWebSocket.instances;
      socket.open();
      await provider.getExchangeAccountStatus(route);
      await tick();
      expect(socket.sent).toContain(
        JSON.stringify({ type: 'subscribe', channel: 'user_stats/28' }),
      );
      expect(clientInstance.getNextNonce).not.toHaveBeenCalled();
      expect(clientInstance.sendTx).not.toHaveBeenCalled();
      expect(calls).toStrictEqual([]);
      expect(clientInstance.getApiKeys).not.toHaveBeenCalled();

      // Once a registered trading key becomes available, the pending orders
      // channel joins the same socket without repeating the deposit check.
      clientInstance.getApiKeys.mockResolvedValue({
        apiKeys: [
          {
            accountIndex: ACCOUNT.index,
            apiKeyIndex: 7,
            publicKey: '9c'.repeat(40),
          },
        ],
      });
      await provider.getOpenOrders();
      await tick();
      expect(socket.sent).toContain(
        JSON.stringify({
          type: 'subscribe',
          channel: 'account_all_orders/28',
          auth: 'auth-token',
        }),
      );
      await provider.disconnect();
    },
  );

  it('does not lose a discovery that races an older empty stream lookup', async () => {
    const { provider, clientInstance } = streamProvider();
    const pending = createDeferred<typeof absent>();
    clientInstance.getAccountsByL1Address.mockReturnValueOnce(pending.promise);
    const callback = vi.fn();
    provider.subscribeToAccount({ callback });
    await tick();
    const [socket] = StreamFakeWebSocket.instances;
    socket.open();
    await provider.getExchangeAccountStatus(route);
    pending.resolve(absent);
    await tick();
    expect(socket.sent).toContain(
      JSON.stringify({ type: 'subscribe', channel: 'user_stats/28' }),
    );
    expect(callback).not.toHaveBeenCalledWith(
      expect.objectContaining({ totalBalance: '0' }),
    );
    await provider.disconnect();
  });

  it('replays the confirmed empty base to listeners that join during discovery', async () => {
    const { provider, clientInstance } = streamProvider();
    clientInstance.getAccountsByL1Address.mockResolvedValue(absent);
    const accountCallback = vi.fn();
    provider.subscribeToAccount({ callback: accountCallback });
    await tick();
    expect(accountCallback).toHaveBeenLastCalledWith(
      expect.objectContaining({ exchangeAccountStatus: { registered: false } }),
    );

    // Listeners that join after the venue confirmed the account absent
    // must get the same settled base, not wait on a stream that will not
    // carry account frames until discovery finds an index.
    const positions = vi.fn();
    provider.subscribeToPositions({ callback: positions });
    expect(positions).toHaveBeenCalledWith([]);
    const orders = vi.fn();
    provider.subscribeToOrders({ callback: orders });
    expect(orders).toHaveBeenCalledWith([]);
    await provider.disconnect();
  });

  it('does not read a registered wallet as absent when a stale empty lookup races the cached index', async () => {
    const { provider, clientInstance } = streamProvider();
    type Lookup = typeof absent | { subAccounts: (typeof ACCOUNT)[] };
    const pending: ((value: Lookup) => void)[] = [];
    clientInstance.getAccountsByL1Address.mockImplementation(
      () =>
        new Promise<Lookup>((resolve) => {
          pending.push(resolve);
        }),
    );
    // The account read starts the first lookup; the status check starts a
    // second one while the first is still in flight.
    const statePromise = provider.getAccountState();
    await tick();
    const statusPromise = provider.getExchangeAccountStatus(route);
    await tick();
    // The second lookup resolves first and caches the master index; the
    // stale first lookup then resolves empty and must not win.
    pending[1]({ subAccounts: [ACCOUNT] });
    await tick();
    pending[0](absent);
    const [state, status] = await Promise.all([statePromise, statusPromise]);
    expect(status).toStrictEqual({ registered: true, accountIndex: 28 });
    expect(state.exchangeAccountStatus).toStrictEqual({
      registered: true,
      accountIndex: 28,
    });
    await provider.disconnect();
  });

  it('retries the orders auth with mint access when a listener upgrades a read-only setup mid-flight', async () => {
    const { provider, clientInstance, fireReset } = streamProvider();
    // Establish the orders channel with a ready signer, then reset the
    // signer session: no ready signer and no orders channel remain.
    provider.subscribeToOrders({ callback: vi.fn() });
    await tick();
    const socket = StreamFakeWebSocket.instances[0];
    socket.open();
    await tick();
    expect(socket.sent).toContain(
      JSON.stringify({
        type: 'subscribe',
        channel: 'account_all_orders/28',
        auth: 'auth-token',
      }),
    );
    fireReset();
    await tick();

    // The next read-only rebuild (a balance listener joining) runs the
    // recovery review; hold it in flight.
    const reviewGate = createDeferred<{ code: number; apiKeys: never[] }>();
    const callsBefore = clientInstance.getApiKeys.mock.calls.length;
    clientInstance.getApiKeys.mockImplementationOnce(async () => {
      await reviewGate.promise;
      return { code: 200, apiKeys: [] };
    });
    provider.subscribeToPositions({ callback: vi.fn() });
    await waitFor(
      () => clientInstance.getApiKeys.mock.calls.length > callsBefore,
    );

    // An explicit orders listener joins mid-review, upgrading the setup's
    // permission; the read-only failure must retry with mint access.
    const onError = vi.fn();
    provider.subscribeToOrders({ callback: vi.fn(), onError });
    const sentBeforeUpgrade = socket.sent.length;
    reviewGate.resolve({ code: 200, apiKeys: [] });
    const expected = JSON.stringify({
      type: 'subscribe',
      channel: 'account_all_orders/28',
      auth: 'auth-token',
    });
    // Bounded wait for the upgraded setup to re-authenticate on its own.
    await waitFor(() =>
      socket.sent.slice(sentBeforeUpgrade).includes(expected),
    );
    // The upgraded setup re-authenticated with mint access on its own.
    expect(socket.sent.slice(sentBeforeUpgrade)).toContain(expected);
    expect(onError).not.toHaveBeenCalled();
    await provider.disconnect();
  });

  it('reports a missing retained key to orders listeners as a paused stream, not a failure', async () => {
    const { provider, clientInstance, fireReset } = streamProvider();
    const onError = vi.fn();
    const fillError = vi.fn();
    provider.subscribeToOrders({ callback: vi.fn(), onError });
    provider.subscribeToOrderFills({ callback: vi.fn(), onError: fillError });
    await tick();
    const socket = StreamFakeWebSocket.instances[0];
    socket.open();
    await tick();
    fireReset();
    await tick();
    expect(onError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        errorCode: PERPS_ERROR_CODES.ORDERS_STREAM_PAUSED,
      }),
    );

    // A read-only rebuild finds no retained key that matches the venue.
    clientInstance.getApiKeys.mockResolvedValue({ code: 200, apiKeys: [] });
    provider.subscribeToPositions({ callback: vi.fn() });
    await waitFor(() => onError.mock.calls.length > 1);
    expect(onError).toHaveBeenCalledTimes(2);
    const paused = onError.mock.lastCall?.[0];
    expect(paused).toBeInstanceOf(PerpsControllerError);
    expect(paused).toMatchObject({
      errorCode: PERPS_ERROR_CODES.ORDERS_STREAM_PAUSED,
      cause: expect.objectContaining({
        name: 'LighterRecoveryReadAuthorityError',
      }),
    });
    // The public fills channel does not wait on a trading key.
    expect(fillError).not.toHaveBeenCalled();
    await provider.disconnect();
  });

  it('does not resume channels after the last subscriber leaves', async () => {
    const { provider, clientInstance } = streamProvider();
    clientInstance.getAccountsByL1Address.mockResolvedValueOnce(absent);
    const unsubscribe = provider.subscribeToOrders({ callback: vi.fn() });
    await tick();
    const [socket] = StreamFakeWebSocket.instances;
    socket.open();
    unsubscribe();
    await provider.getExchangeAccountStatus(route);
    await tick();
    expect(socket.sent).toStrictEqual([]);
    expect(clientInstance.getApiKeys).not.toHaveBeenCalled();
    await provider.disconnect();
  });

  it('rejects a pending discovery on disconnect without reopening channels', async () => {
    const { provider, clientInstance } = streamProvider();
    const pending = createDeferred<unknown>();
    clientInstance.getAccountsByL1Address
      .mockResolvedValueOnce(absent)
      .mockReturnValueOnce(pending.promise);
    provider.subscribeToOrderFills({ callback: vi.fn() });
    await tick();
    const [socket] = StreamFakeWebSocket.instances;
    socket.open();
    const status = provider.getExchangeAccountStatus(route);
    await provider.disconnect();
    pending.resolve({ subAccounts: [ACCOUNT] });
    await expect(status).rejects.toThrow('disconnected');
    expect(socket.sent).toStrictEqual([]);
    expect(StreamFakeWebSocket.instances).toHaveLength(1);
  });

  it.each([
    ['present', (pending): void => pending.resolve({ subAccounts: [ACCOUNT] })],
    [
      'absent',
      (pending): void =>
        pending.reject(new LighterApiError('not found', 21100)),
    ],
  ] satisfies [string, (pending: Deferred<unknown>) => void][])(
    'discards the previous wallet’s delayed %s answer and opens channels only for the new wallet',
    async (_label, answer) => {
      const { provider, clientInstance, getUserAddressMock } = streamProvider();
      const delayed = createDeferred<unknown>();
      const nextAccount = { ...ACCOUNT, l1Address: '0xbbbb', index: 91 };
      clientInstance.getAccountsByL1Address
        .mockResolvedValueOnce(absent)
        .mockReturnValueOnce(delayed.promise)
        .mockResolvedValue({ subAccounts: [nextAccount] });
      provider.subscribeToAccount({ callback: vi.fn() });
      await tick();
      const status = provider.getExchangeAccountStatus(route);
      getUserAddressMock.mockReturnValue(nextAccount.l1Address);
      answer(delayed);
      expect(await status).toStrictEqual({
        registered: true,
        accountIndex: 91,
      });
      await tick();
      const [, socket] = StreamFakeWebSocket.instances;
      socket.open();
      await tick();
      expect(socket.sent).toContain(
        JSON.stringify({ type: 'subscribe', channel: 'user_stats/91' }),
      );
      expect(
        StreamFakeWebSocket.instances.flatMap((ws) => ws.sent).join(),
      ).not.toContain('/28');
      expect(clientInstance.sendTx).not.toHaveBeenCalled();
      expect(await provider.getNotificationAccountIndex()).toBe(91);
      await provider.disconnect();
    },
  );

  it('looks up an explicit address without disturbing the active session or streams', async () => {
    const explicitAddress = '0xAbCdEf1234567890AbCdEf1234567890AbCdEf12';
    const explicitMaster = {
      ...ACCOUNT,
      index: 77,
      l1Address: explicitAddress.toLowerCase(),
    };
    const { provider, clientInstance, getUserAddressMock } = streamProvider();
    const explicitPayload = {
      subAccounts: [{ ...explicitMaster, index: 99 }, explicitMaster],
    };
    clientInstance.getAccountsByL1Address
      .mockResolvedValueOnce({ subAccounts: [ACCOUNT] })
      .mockResolvedValueOnce(explicitPayload)
      .mockResolvedValueOnce(explicitPayload);

    // Warm the active session cache and open its account stream first.
    provider.subscribeToAccount({ callback: vi.fn() });
    await tick();
    const [socket] = StreamFakeWebSocket.instances;
    socket.open();
    expect(await provider.getExchangeAccountStatus(route)).toStrictEqual({
      registered: true,
      accountIndex: ACCOUNT.index,
    });

    // Checking a different address queries that address directly even when
    // the active account differs or is deselected.
    expect(
      await provider.getExchangeAccountStatus({
        ...route,
        address: explicitAddress,
      }),
    ).toStrictEqual({
      registered: true,
      accountIndex: 77,
    });

    getUserAddressMock.mockImplementation(() => {
      throw new Error('no wallet');
    });
    expect(
      await provider.getExchangeAccountStatus({
        ...route,
        address: explicitAddress,
      }),
    ).toStrictEqual({
      registered: true,
      accountIndex: 77,
    });

    // Active session's cached index remains untouched.
    getUserAddressMock.mockReturnValue(ACCOUNT.l1Address);
    expect(await provider.getExchangeAccountStatus(route)).toStrictEqual({
      registered: true,
      accountIndex: ACCOUNT.index,
    });
    expect(clientInstance.getAccountsByL1Address).toHaveBeenCalledWith(
      explicitAddress,
    );
    await provider.disconnect();
  });

  it('leaves session binding, streams, and cached accountIndex untouched on different-address lookup when wallet switches or getUserAddress throws', async () => {
    const explicitAddress = '0xAbCdEf1234567890AbCdEf1234567890AbCdEf12';
    const switchedAddress = '0x9999999999999999999999999999999999999999';
    const explicitMaster = {
      ...ACCOUNT,
      index: 77,
      l1Address: explicitAddress.toLowerCase(),
    };
    const accountCallback = vi.fn();
    const { provider, clientInstance, getUserAddressMock } = streamProvider();
    clientInstance.getAccountsByL1Address
      .mockResolvedValueOnce({ subAccounts: [ACCOUNT] })
      .mockResolvedValueOnce({ subAccounts: [explicitMaster] })
      .mockResolvedValueOnce({ subAccounts: [explicitMaster] });

    provider.subscribeToAccount({ callback: accountCallback });
    await tick();
    const [socket] = StreamFakeWebSocket.instances;
    const closeSpy = vi.spyOn(socket, 'close');
    socket.open();
    expect(await provider.getExchangeAccountStatus(route)).toStrictEqual({
      registered: true,
      accountIndex: ACCOUNT.index,
    });
    accountCallback.mockClear();

    getUserAddressMock.mockReturnValue(switchedAddress);
    expect(
      await provider.getExchangeAccountStatus({
        ...route,
        address: explicitAddress,
      }),
    ).toStrictEqual({
      registered: true,
      accountIndex: 77,
    });
    expect(accountCallback).not.toHaveBeenCalled();
    expect(closeSpy).not.toHaveBeenCalled();
    expect(StreamFakeWebSocket.instances).toHaveLength(1);
    expect(socket.readyState).toBe(1);

    getUserAddressMock.mockImplementation(() => {
      throw new Error('no wallet');
    });
    expect(
      await provider.getExchangeAccountStatus({
        ...route,
        address: explicitAddress,
      }),
    ).toStrictEqual({
      registered: true,
      accountIndex: 77,
    });
    expect(accountCallback).not.toHaveBeenCalled();
    expect(closeSpy).not.toHaveBeenCalled();
    expect(StreamFakeWebSocket.instances).toHaveLength(1);
    expect(socket.readyState).toBe(1);

    getUserAddressMock.mockReturnValue(ACCOUNT.l1Address);
    expect(await provider.getExchangeAccountStatus(route)).toStrictEqual({
      registered: true,
      accountIndex: ACCOUNT.index,
    });
    expect(clientInstance.getAccountsByL1Address).toHaveBeenCalledTimes(3);
    expect(clientInstance.getAccountsByL1Address).not.toHaveBeenCalledWith(
      switchedAddress,
    );
    await provider.disconnect();
  });

  it('uses the session cache when an explicit address matches the bound account case-insensitively', async () => {
    const { provider, clientInstance } = streamProvider();
    clientInstance.getAccountsByL1Address.mockResolvedValueOnce({
      subAccounts: [ACCOUNT],
    });

    expect(
      await provider.getExchangeAccountStatus({
        ...route,
        address: ACCOUNT.l1Address.toLowerCase(),
      }),
    ).toStrictEqual({
      registered: true,
      accountIndex: ACCOUNT.index,
    });
    expect(
      await provider.getExchangeAccountStatus({
        ...route,
        address: `0x${ACCOUNT.l1Address.slice(2).toUpperCase()}`,
      }),
    ).toStrictEqual({
      registered: true,
      accountIndex: ACCOUNT.index,
    });
    expect(await provider.getExchangeAccountStatus(route)).toStrictEqual({
      registered: true,
      accountIndex: ACCOUNT.index,
    });
    expect(clientInstance.getAccountsByL1Address).toHaveBeenCalledTimes(1);
  });

  it('honors configuredAccountIndex and caches when an explicit address matches the bound account case-insensitively', async () => {
    const { provider, clientInstance } = buildProvider();

    expect(
      await provider.getExchangeAccountStatus({
        ...route,
        address: ACCOUNT.l1Address.toLowerCase(),
      }),
    ).toStrictEqual({
      registered: true,
      accountIndex: ACCOUNT.index,
    });
    expect(
      await provider.getExchangeAccountStatus({
        ...route,
        address: ACCOUNT.l1Address,
      }),
    ).toStrictEqual({
      registered: true,
      accountIndex: ACCOUNT.index,
    });
    expect(clientInstance.getAccountByIndex).toHaveBeenCalledExactlyOnceWith(
      ACCOUNT.index,
    );
    expect(clientInstance.getAccountsByL1Address).not.toHaveBeenCalled();
  });

  it('ignores configuredAccountIndex and active account switches for an explicit address', async () => {
    const explicitAddress = '0xAbCdEf1234567890AbCdEf1234567890AbCdEf12';
    const pending = createDeferred<
      typeof absent | { subAccounts: (typeof ACCOUNT)[] }
    >();
    const { provider, clientInstance, getUserAddressMock } = buildProvider();
    clientInstance.getAccountsByL1Address.mockReturnValueOnce(pending.promise);

    const statusPromise = provider.getExchangeAccountStatus({
      ...route,
      address: explicitAddress,
    });
    await tick();

    // Switching the active wallet mid-flight must neither cancel nor redirect
    // the explicit-address lookup.
    getUserAddressMock.mockReturnValue(
      '0x9999999999999999999999999999999999999999',
    );
    pending.resolve({
      subAccounts: [{ ...ACCOUNT, index: 55, l1Address: explicitAddress }],
    });

    expect(await statusPromise).toStrictEqual({
      registered: true,
      accountIndex: 55,
    });
    expect(clientInstance.getAccountByIndex).not.toHaveBeenCalled();
    expect(clientInstance.getAccountsByL1Address).toHaveBeenCalledWith(
      explicitAddress,
    );
  });

  it.each([
    [
      '21100',
      async (): Promise<never> => {
        throw new LighterApiError('not found', 21100);
      },
    ],
    ['empty list', async (): Promise<typeof absent> => absent],
  ] as const)(
    'reports unregistered for an explicit address on %s without affecting active session',
    async (_label, missing) => {
      const explicitAddress = '0xAbCdEf1234567890AbCdEf1234567890AbCdEf12';
      const { provider, clientInstance } = streamProvider();
      clientInstance.getAccountsByL1Address
        .mockResolvedValueOnce({ subAccounts: [ACCOUNT] })
        .mockImplementationOnce(missing);

      expect(await provider.getExchangeAccountStatus(route)).toStrictEqual({
        registered: true,
        accountIndex: ACCOUNT.index,
      });
      expect(
        await provider.getExchangeAccountStatus({
          ...route,
          address: explicitAddress,
        }),
      ).toStrictEqual({ registered: false });
      expect(await provider.getExchangeAccountStatus(route)).toStrictEqual({
        registered: true,
        accountIndex: ACCOUNT.index,
      });
    },
  );

  it.each([
    [{ ...ACCOUNT, accountType: 1 }, 'not a regular trading account'],
    [{ ...ACCOUNT, l1Address: '0x1234' }, 'not owned'],
    [{ ...ACCOUNT, index: -1 }, 'index is invalid'],
  ] as const)(
    'rejects unusable accounts for an explicit address: %j',
    async (account, message) => {
      const explicitAddress = '0xAbCdEf1234567890AbCdEf1234567890AbCdEf12';
      const { provider, clientInstance } = streamProvider();
      clientInstance.getAccountsByL1Address.mockResolvedValueOnce({
        subAccounts: [account],
      });

      await expect(
        provider.getExchangeAccountStatus({
          ...route,
          address: explicitAddress,
        }),
      ).rejects.toThrow(message);
    },
  );

  it('rejects empty explicit address, propagates errors, and rejects on disconnect', async () => {
    const explicitAddress = '0xAbCdEf1234567890AbCdEf1234567890AbCdEf12';
    const { provider, clientInstance } = streamProvider();

    await expect(
      provider.getExchangeAccountStatus({ ...route, address: '  ' }),
    ).rejects.toThrow('non-empty address');

    const venueError = new LighterApiError('venue unavailable', 500);
    clientInstance.getAccountsByL1Address.mockRejectedValueOnce(venueError);
    await expect(
      provider.getExchangeAccountStatus({
        ...route,
        address: explicitAddress,
      }),
    ).rejects.toBe(venueError);

    const pending = createDeferred<typeof absent>();
    clientInstance.getAccountsByL1Address.mockReturnValueOnce(pending.promise);
    const statusPromise = provider.getExchangeAccountStatus({
      ...route,
      address: explicitAddress,
    });
    await provider.disconnect();
    pending.resolve(absent);
    await expect(statusPromise).rejects.toThrow('disconnected');
    await expect(
      provider.getExchangeAccountStatus({
        ...route,
        address: explicitAddress,
      }),
    ).rejects.toThrow('disconnected');
  });
});
