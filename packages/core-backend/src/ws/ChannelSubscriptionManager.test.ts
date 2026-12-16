import { Messenger, MOCK_ANY_NAMESPACE } from '@metamask/messenger';
import type { MockAnyNamespace } from '@metamask/messenger';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';

import { flushPromises } from '../../../../tests/vitest/helpers.js';
import type { BackendWebSocketServiceMethodActions } from './BackendWebSocketService-method-action-types.js';
import type {
  BackendWebSocketServiceConnectionStateChangedEvent,
  ServerNotificationMessage,
} from './BackendWebSocketService.js';
import {
  SubscriptionRefusedError,
  WebSocketState,
} from './BackendWebSocketService.js';
import { ChannelSubscriptionManager } from './ChannelSubscriptionManager.js';
import type { ChannelSubscriptionManagerOptions } from './ChannelSubscriptionManager.js';

// =============================================================================
// Test Helpers
// =============================================================================

type RootMessenger = Messenger<
  MockAnyNamespace,
  BackendWebSocketServiceMethodActions,
  BackendWebSocketServiceConnectionStateChangedEvent
>;

type TestMessenger = Messenger<
  'Test',
  BackendWebSocketServiceMethodActions,
  BackendWebSocketServiceConnectionStateChangedEvent,
  RootMessenger
>;

const completeAsyncOperations = async (timeoutMs = 0): Promise<void> => {
  for (let i = 0; i < 5; i++) {
    await flushPromises();
  }
  if (timeoutMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, timeoutMs));
  }
  await flushPromises();
};

const CHANNEL_TYPE = 'test.v1';
const CHANNEL = 'test.v1.chan-a';
const OTHER_CHANNEL = 'test.v1.chan-b';
const SYSTEM_CHANNEL = 'system-notifications.v1.test.v1';

const BASE_CONNECTION_INFO = {
  url: 'ws://test',
  reconnectAttempts: 0,
  timeout: 10000,
  reconnectDelay: 500,
  maxReconnectDelay: 5000,
  requestTimeout: 30000,
};

const getMessenger = (): {
  rootMessenger: RootMessenger;
  messenger: TestMessenger;
  mocks: {
    connect: Mock;
    subscribe: Mock;
    channelHasSubscription: Mock;
    unsubscribeChannels: Mock;
    forceReconnection: Mock;
    addChannelCallback: Mock;
    removeChannelCallback: Mock;
  };
} => {
  const rootMessenger: RootMessenger = new Messenger({
    namespace: MOCK_ANY_NAMESPACE,
  });
  const messenger: TestMessenger = new Messenger({
    namespace: 'Test',
    parent: rootMessenger,
  });

  rootMessenger.delegate({
    actions: [
      'BackendWebSocketService:connect',
      'BackendWebSocketService:forceReconnection',
      'BackendWebSocketService:subscribe',
      'BackendWebSocketService:unsubscribeChannels',
      'BackendWebSocketService:channelHasSubscription',
      'BackendWebSocketService:addChannelCallback',
      'BackendWebSocketService:removeChannelCallback',
    ],
    events: ['BackendWebSocketService:connectionStateChanged'],
    messenger,
  });

  const mocks = {
    connect: vi.fn().mockResolvedValue(undefined),
    subscribe: vi.fn().mockResolvedValue(undefined),
    channelHasSubscription: vi.fn().mockReturnValue(false),
    unsubscribeChannels: vi.fn().mockResolvedValue({ failed: [] }),
    forceReconnection: vi.fn().mockResolvedValue(undefined),
    addChannelCallback: vi.fn(),
    removeChannelCallback: vi.fn(),
  };

  rootMessenger.registerActionHandler(
    'BackendWebSocketService:connect',
    mocks.connect,
  );
  rootMessenger.registerActionHandler(
    'BackendWebSocketService:forceReconnection',
    mocks.forceReconnection,
  );
  rootMessenger.registerActionHandler(
    'BackendWebSocketService:subscribe',
    mocks.subscribe,
  );
  rootMessenger.registerActionHandler(
    'BackendWebSocketService:channelHasSubscription',
    mocks.channelHasSubscription,
  );
  rootMessenger.registerActionHandler(
    'BackendWebSocketService:unsubscribeChannels',
    mocks.unsubscribeChannels,
  );
  rootMessenger.registerActionHandler(
    'BackendWebSocketService:addChannelCallback',
    mocks.addChannelCallback,
  );
  rootMessenger.registerActionHandler(
    'BackendWebSocketService:removeChannelCallback',
    mocks.removeChannelCallback,
  );

  return { rootMessenger, messenger, mocks };
};

type Setup = ReturnType<typeof getMessenger> & {
  manager: ChannelSubscriptionManager;
  options: {
    onMessage: Mock;
    onSubscriptionError: Mock;
    onSystemNotification: Mock;
    onConnectionStateChange: Mock;
  };
};

const getManager = (
  overrides: Partial<ChannelSubscriptionManagerOptions> = {},
): Setup => {
  const base = getMessenger();
  const options = {
    onMessage: vi.fn(),
    onSubscriptionError: vi.fn(),
    onSystemNotification: vi.fn(),
    onConnectionStateChange: vi.fn(),
  };
  const manager = new ChannelSubscriptionManager({
    messenger: base.messenger,
    channelType: CHANNEL_TYPE,
    onMessage: options.onMessage,
    onSubscriptionError: options.onSubscriptionError,
    systemNotificationsChannel: SYSTEM_CHANNEL,
    onSystemNotification: options.onSystemNotification,
    onConnectionStateChange: options.onConnectionStateChange,
    ...overrides,
  });
  return { ...base, manager, options };
};

const getSubscribeCallback = (
  mocks: Setup['mocks'],
): ((notification: ServerNotificationMessage) => void) => {
  const call = mocks.subscribe.mock.calls.at(-1);
  if (!call) {
    throw new Error('subscribe was not called');
  }
  return (call[0] as { callback: (n: ServerNotificationMessage) => void })
    .callback;
};

// =============================================================================
// Tests
// =============================================================================

describe('ChannelSubscriptionManager', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('subscribe', () => {
    it('connects and creates a WebSocket subscription for a new channel', async () => {
      const { manager, mocks } = getManager();

      await manager.subscribe(CHANNEL);

      expect(mocks.connect).toHaveBeenCalledTimes(1);
      expect(mocks.channelHasSubscription).toHaveBeenCalledWith(CHANNEL);
      expect(mocks.subscribe).toHaveBeenCalledWith({
        channels: [CHANNEL],
        channelType: CHANNEL_TYPE,
        callback: expect.any(Function),
      });
    });

    it('skips WS subscribe if the channel already has a subscription', async () => {
      const { manager, mocks } = getManager();
      mocks.channelHasSubscription.mockReturnValue(true);

      await manager.subscribe(CHANNEL);

      expect(mocks.subscribe).not.toHaveBeenCalled();
    });

    it('increments refCount on duplicate subscribe without WS traffic', async () => {
      const { manager, mocks } = getManager();
      await manager.subscribe(CHANNEL);
      mocks.subscribe.mockClear();
      mocks.connect.mockClear();

      await manager.subscribe(CHANNEL);

      expect(mocks.connect).not.toHaveBeenCalled();
      expect(mocks.subscribe).not.toHaveBeenCalled();
    });

    it('invokes onSubscriptionError when subscribe fails', async () => {
      const { manager, mocks, options } = getManager();
      mocks.connect.mockRejectedValueOnce(new Error('connection failed'));

      await manager.subscribe(CHANNEL);

      expect(options.onSubscriptionError).toHaveBeenCalledWith(
        CHANNEL,
        expect.stringContaining('connection failed'),
        'subscribe',
      );
    });
  });

  describe('acquire', () => {
    it('resolves once the WebSocket subscription is created', async () => {
      const { manager, mocks, options } = getManager();

      expect(await manager.acquire(CHANNEL)).toBe('open');
      expect(await manager.acquire(CHANNEL)).toBe('open');

      expect(mocks.subscribe).toHaveBeenCalledTimes(1);
      expect(mocks.subscribe).toHaveBeenCalledWith({
        channels: [CHANNEL],
        channelType: CHANNEL_TYPE,
        callback: expect.any(Function),
      });
      expect(options.onSubscriptionError).not.toHaveBeenCalled();
    });

    it('rejects and reports the error when the subscription cannot be created', async () => {
      const { manager, mocks, options } = getManager();
      mocks.subscribe.mockRejectedValueOnce(new Error('gateway refused'));

      await expect(manager.acquire(CHANNEL)).rejects.toThrow('gateway refused');

      expect(options.onSubscriptionError).toHaveBeenCalledWith(
        CHANNEL,
        'Error: gateway refused',
        'subscribe',
      );
    });

    it('does not track a channel whose subscription could not be created', async () => {
      const { manager, mocks, rootMessenger } = getManager();
      mocks.subscribe.mockRejectedValueOnce(new Error('gateway refused'));
      await expect(manager.acquire(CHANNEL)).rejects.toThrow('gateway refused');
      mocks.subscribe.mockClear();

      rootMessenger.publish('BackendWebSocketService:connectionStateChanged', {
        ...BASE_CONNECTION_INFO,
        state: WebSocketState.CONNECTED,
      });
      await completeAsyncOperations();

      expect(mocks.subscribe).not.toHaveBeenCalled();
    });

    it('opens and resubscribes the channel with the channel type it was acquired with', async () => {
      const { manager, mocks, rootMessenger } = getManager();

      await manager.acquire(CHANNEL, { channelType: 'other.v1' });
      await manager.acquire(OTHER_CHANNEL);

      expect(mocks.subscribe).toHaveBeenNthCalledWith(1, {
        channels: [CHANNEL],
        channelType: 'other.v1',
        callback: expect.any(Function),
      });
      expect(mocks.subscribe).toHaveBeenNthCalledWith(2, {
        channels: [OTHER_CHANNEL],
        channelType: CHANNEL_TYPE,
        callback: expect.any(Function),
      });

      mocks.subscribe.mockClear();
      rootMessenger.publish('BackendWebSocketService:connectionStateChanged', {
        ...BASE_CONNECTION_INFO,
        state: WebSocketState.CONNECTED,
      });
      await completeAsyncOperations();

      expect(mocks.subscribe).toHaveBeenNthCalledWith(1, {
        channels: [CHANNEL],
        channelType: 'other.v1',
        callback: expect.any(Function),
      });
      expect(mocks.subscribe).toHaveBeenNthCalledWith(2, {
        channels: [OTHER_CHANNEL],
        channelType: CHANNEL_TYPE,
        callback: expect.any(Function),
      });
    });

    it('keeps the channel type when the channel already has a WebSocket subscription', async () => {
      const { manager, mocks, rootMessenger } = getManager();
      mocks.channelHasSubscription.mockReturnValue(true);
      await manager.acquire(CHANNEL, { channelType: 'other.v1' });
      mocks.channelHasSubscription.mockReturnValue(false);

      rootMessenger.publish('BackendWebSocketService:connectionStateChanged', {
        ...BASE_CONNECTION_INFO,
        state: WebSocketState.CONNECTED,
      });
      await completeAsyncOperations();

      expect(mocks.subscribe).toHaveBeenCalledTimes(1);
      expect(mocks.subscribe).toHaveBeenCalledWith({
        channels: [CHANNEL],
        channelType: 'other.v1',
        callback: expect.any(Function),
      });
    });
  });

  describe('keepUnopenedChannels', () => {
    it('tracks a channel whose subscribe did not complete and opens it on the next connect', async () => {
      const onChannelOpen = vi.fn();
      const { manager, mocks, options, rootMessenger } = getManager({
        keepUnopenedChannels: true,
        onChannelOpen,
      });
      mocks.subscribe.mockRejectedValueOnce(
        new Error('WebSocket is disconnected'),
      );

      expect(await manager.acquire(CHANNEL)).toBe('deferred');
      expect(options.onSubscriptionError).not.toHaveBeenCalled();

      rootMessenger.publish('BackendWebSocketService:connectionStateChanged', {
        ...BASE_CONNECTION_INFO,
        state: WebSocketState.CONNECTED,
      });
      await completeAsyncOperations();

      expect(mocks.subscribe).toHaveBeenCalledTimes(2);
      expect(onChannelOpen).toHaveBeenCalledWith(CHANNEL);
    });

    it('reports whether a channel that is already tracked is open', async () => {
      const { manager, mocks } = getManager({ keepUnopenedChannels: true });
      mocks.subscribe.mockRejectedValueOnce(
        new Error('WebSocket is disconnected'),
      );
      await manager.acquire(CHANNEL);

      expect(await manager.acquire(CHANNEL)).toBe('deferred');

      mocks.channelHasSubscription.mockReturnValue(true);

      expect(await manager.acquire(CHANNEL)).toBe('open');
      expect(mocks.subscribe).toHaveBeenCalledTimes(1);
    });

    it('rejects and does not track a channel the gateway refuses', async () => {
      const { manager, mocks, options, rootMessenger } = getManager({
        keepUnopenedChannels: true,
      });
      mocks.subscribe.mockRejectedValueOnce(
        new SubscriptionRefusedError('Request failed', [CHANNEL]),
      );

      await expect(manager.acquire(CHANNEL)).rejects.toThrow('Request failed');
      expect(options.onSubscriptionError).toHaveBeenCalledWith(
        CHANNEL,
        'Error: Request failed',
        'subscribe',
      );

      rootMessenger.publish('BackendWebSocketService:connectionStateChanged', {
        ...BASE_CONNECTION_INFO,
        state: WebSocketState.CONNECTED,
      });
      await completeAsyncOperations();

      expect(mocks.subscribe).toHaveBeenCalledTimes(1);
    });

    it('does not open a deferred channel that was released before the next connect', async () => {
      const { manager, mocks, rootMessenger } = getManager({
        keepUnopenedChannels: true,
      });
      mocks.subscribe.mockRejectedValueOnce(
        new Error('WebSocket is disconnected'),
      );
      await manager.acquire(CHANNEL);
      await manager.unsubscribe(CHANNEL);

      rootMessenger.publish('BackendWebSocketService:connectionStateChanged', {
        ...BASE_CONNECTION_INFO,
        state: WebSocketState.CONNECTED,
      });
      await completeAsyncOperations();

      expect(mocks.subscribe).toHaveBeenCalledTimes(1);
    });
  });

  describe('message delivery', () => {
    it('forwards notifications on the channel to onMessage', async () => {
      const { manager, mocks, options } = getManager();
      await manager.subscribe(CHANNEL);

      const callback = getSubscribeCallback(mocks);
      const notification = {
        event: 'data',
        channel: CHANNEL,
        data: { hello: 'world' },
        timestamp: 123,
      } as ServerNotificationMessage;
      callback(notification);

      expect(options.onMessage).toHaveBeenCalledWith(CHANNEL, notification);
    });
  });

  describe('unsubscribe', () => {
    it('unsubscribes on the server after the grace period', async () => {
      const { manager, mocks } = getManager();

      await manager.subscribe(CHANNEL);
      await manager.unsubscribe(CHANNEL);

      expect(mocks.unsubscribeChannels).not.toHaveBeenCalled();

      vi.advanceTimersByTime(3000);
      await completeAsyncOperations();

      expect(mocks.unsubscribeChannels).toHaveBeenCalledWith([CHANNEL]);
    });

    it('reuses the subscription if a new subscriber arrives during the grace period', async () => {
      const { manager, mocks } = getManager();
      mocks.channelHasSubscription.mockReturnValue(true);

      await manager.subscribe(CHANNEL);
      await manager.unsubscribe(CHANNEL);
      await manager.subscribe(CHANNEL);

      vi.advanceTimersByTime(3000);
      await completeAsyncOperations();

      expect(mocks.unsubscribeChannels).not.toHaveBeenCalled();
    });

    it('forces a reconnection after unsubscribe retries are exhausted', async () => {
      const { manager, mocks } = getManager();
      mocks.unsubscribeChannels.mockRejectedValue(
        new Error('unsubscribe failed'),
      );

      await manager.subscribe(CHANNEL);
      await manager.unsubscribe(CHANNEL);

      vi.advanceTimersByTime(3000);
      await completeAsyncOperations();
      vi.advanceTimersByTime(1000);
      await completeAsyncOperations();
      vi.advanceTimersByTime(2000);
      await completeAsyncOperations();
      vi.advanceTimersByTime(4000);
      await completeAsyncOperations();

      expect(mocks.forceReconnection).toHaveBeenCalledTimes(1);
    });
  });

  describe('reconnect', () => {
    it('resubscribes active channels when the socket reconnects', async () => {
      const { manager, mocks, rootMessenger } = getManager();
      await manager.subscribe(CHANNEL);
      mocks.subscribe.mockClear();
      mocks.channelHasSubscription.mockReturnValue(false);

      rootMessenger.publish('BackendWebSocketService:connectionStateChanged', {
        ...BASE_CONNECTION_INFO,
        state: WebSocketState.CONNECTED,
      });
      await completeAsyncOperations();

      expect(mocks.subscribe).toHaveBeenCalledWith({
        channels: [CHANNEL],
        channelType: CHANNEL_TYPE,
        callback: expect.any(Function),
      });
    });

    it('invokes onResubscribeError when a channel cannot be restored', async () => {
      const onResubscribeError = vi.fn();
      const { manager, mocks, options, rootMessenger } = getManager({
        onResubscribeError,
      });
      await manager.subscribe(CHANNEL);
      mocks.subscribe.mockRejectedValueOnce(new Error('gateway refused'));

      rootMessenger.publish('BackendWebSocketService:connectionStateChanged', {
        ...BASE_CONNECTION_INFO,
        state: WebSocketState.CONNECTED,
      });
      await completeAsyncOperations();

      expect(onResubscribeError).toHaveBeenCalledTimes(1);
      expect(onResubscribeError).toHaveBeenCalledWith(
        CHANNEL,
        'Error: gateway refused',
        { refused: false, cause: new Error('gateway refused') },
      );
      expect(options.onSubscriptionError).not.toHaveBeenCalled();
    });

    it('marks a gateway refusal in onResubscribeError', async () => {
      const onResubscribeError = vi.fn();
      const { manager, mocks, rootMessenger } = getManager({
        onResubscribeError,
      });
      await manager.subscribe(CHANNEL);
      const refusal = new SubscriptionRefusedError('Request failed', [CHANNEL]);
      mocks.subscribe.mockRejectedValueOnce(refusal);

      rootMessenger.publish('BackendWebSocketService:connectionStateChanged', {
        ...BASE_CONNECTION_INFO,
        state: WebSocketState.CONNECTED,
      });
      await completeAsyncOperations();

      expect(onResubscribeError).toHaveBeenCalledWith(
        CHANNEL,
        'Error: Request failed',
        { refused: true, cause: refusal },
      );
    });

    it('invokes onChannelOpen for each tracked channel that is open after a reconnect', async () => {
      const onChannelOpen = vi.fn();
      const { manager, mocks, rootMessenger } = getManager({ onChannelOpen });
      await manager.subscribe(CHANNEL);
      await manager.subscribe(OTHER_CHANNEL);
      mocks.channelHasSubscription.mockImplementation(
        (channel: string) => channel === OTHER_CHANNEL,
      );

      rootMessenger.publish('BackendWebSocketService:connectionStateChanged', {
        ...BASE_CONNECTION_INFO,
        state: WebSocketState.CONNECTED,
      });
      await completeAsyncOperations();

      expect(onChannelOpen).toHaveBeenCalledTimes(2);
      expect(onChannelOpen).toHaveBeenNthCalledWith(1, CHANNEL);
      expect(onChannelOpen).toHaveBeenNthCalledWith(2, OTHER_CHANNEL);
    });

    it('invokes onConnectionStateChange for every state change', async () => {
      const { options, rootMessenger } = getManager();

      rootMessenger.publish('BackendWebSocketService:connectionStateChanged', {
        ...BASE_CONNECTION_INFO,
        state: WebSocketState.DISCONNECTED,
      });
      await completeAsyncOperations();

      expect(options.onConnectionStateChange).toHaveBeenCalledWith(
        expect.objectContaining({ state: WebSocketState.DISCONNECTED }),
      );
    });
  });

  describe('system notifications', () => {
    it('registers the system-notifications callback on init and routes messages', () => {
      const { manager, mocks, options } = getManager();

      manager.init();

      expect(mocks.addChannelCallback).toHaveBeenCalledWith({
        channelName: SYSTEM_CHANNEL,
        callback: expect.any(Function),
      });

      const call = mocks.addChannelCallback.mock.calls[0][0] as {
        callback: (n: ServerNotificationMessage) => void;
      };
      const notification = {
        event: 'data',
        channel: SYSTEM_CHANNEL,
        data: { status: 'up' },
        timestamp: 1,
      } as ServerNotificationMessage;
      call.callback(notification);

      expect(options.onSystemNotification).toHaveBeenCalledWith(notification);
    });

    it('does not register or remove a callback when no system channel is configured', () => {
      const { manager, mocks } = getManager({
        systemNotificationsChannel: undefined,
        onSystemNotification: undefined,
      });

      manager.init();
      manager.destroy();

      expect(mocks.addChannelCallback).not.toHaveBeenCalled();
      expect(mocks.removeChannelCallback).not.toHaveBeenCalled();
    });

    it('removes the system-notifications callback on destroy', () => {
      const { manager, mocks } = getManager();

      manager.destroy();

      expect(mocks.removeChannelCallback).toHaveBeenCalledWith(SYSTEM_CHANNEL);
    });
  });

  describe('flush', () => {
    it('flushes other grace-period channels before subscribing a new one', async () => {
      const { manager, mocks } = getManager();

      await manager.subscribe(CHANNEL);
      await manager.unsubscribe(CHANNEL);
      // CHANNEL is now in its grace period; subscribing OTHER_CHANNEL flushes it.
      await manager.subscribe(OTHER_CHANNEL);

      expect(mocks.unsubscribeChannels).toHaveBeenCalledWith([CHANNEL]);
    });

    it('leaves other grace-period channels alone when flushOtherChannelsOnSubscribe is false', async () => {
      const { manager, mocks } = getManager({
        flushOtherChannelsOnSubscribe: false,
      });

      await manager.subscribe(CHANNEL);
      await manager.unsubscribe(CHANNEL);
      await manager.subscribe(OTHER_CHANNEL);

      expect(mocks.unsubscribeChannels).not.toHaveBeenCalled();

      vi.advanceTimersByTime(3000);
      await completeAsyncOperations();

      expect(mocks.unsubscribeChannels).toHaveBeenCalledTimes(1);
      expect(mocks.unsubscribeChannels).toHaveBeenCalledWith([CHANNEL]);
    });
  });
});
