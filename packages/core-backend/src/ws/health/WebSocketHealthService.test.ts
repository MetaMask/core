import { Messenger, MOCK_ANY_NAMESPACE } from '@metamask/messenger';
import type {
  MessengerActions,
  MessengerEvents,
  MockAnyNamespace,
} from '@metamask/messenger';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';

import { WebSocketState } from '../BackendWebSocketService.js';
import type {
  ServerNotificationMessage,
  WebSocketConnectionInfo,
} from '../BackendWebSocketService.js';
import {
  DEFAULT_HEALTH_DEBOUNCE_MS,
  WebSocketHealthService,
} from './WebSocketHealthService.js';
import type {
  DeliveryPolicy,
  DomainDeliveryChange,
  WebSocketHealthServiceMessenger,
  WebSocketHealthServiceOptions,
} from './WebSocketHealthService.js';

type AllActions = MessengerActions<WebSocketHealthServiceMessenger>;
type AllEvents = MessengerEvents<WebSocketHealthServiceMessenger>;

type RootMessenger = Messenger<MockAnyNamespace, AllActions, AllEvents>;

const DOMAIN = 'account-activity.v1';
const CHANNEL = `system-notifications.v1.${DOMAIN}`;

const FLOOR_MS = 300_000;
const FALLBACK_MS = 30_000;

/** A policy with no jitter, so only the debounce delays a publication. */
const POLICY: DeliveryPolicy = {
  floorIntervalMs: FLOOR_MS,
  fallbackIntervalMs: FALLBACK_MS,
  jitterMs: { min: 0, max: 0 },
};

const CONNECTION_INFO: Omit<WebSocketConnectionInfo, 'state'> = {
  url: 'ws://test',
  reconnectAttempts: 0,
  timeout: 1000,
  reconnectDelay: 500,
  maxReconnectDelay: 5000,
  requestTimeout: 30000,
};

type Setup = {
  service: WebSocketHealthService;
  rootMessenger: RootMessenger;
  addChannelListener: Mock;
  removeListener: Mock;
  onDeliveryChanged: Mock<(change: DomainDeliveryChange) => void>;
  /** Deliver a system notification the way the socket service would. */
  notify: (chainIds: unknown, status: unknown, channelName?: string) => void;
  setConnection: (state: WebSocketState) => void;
};

const setup = ({
  initialState = WebSocketState.CONNECTED,
  options = { domains: { [DOMAIN]: POLICY } },
}: {
  initialState?: WebSocketState;
  options?: WebSocketHealthServiceOptions;
} = {}): Setup => {
  const rootMessenger: RootMessenger = new Messenger({
    namespace: MOCK_ANY_NAMESPACE,
  });
  const messenger: WebSocketHealthServiceMessenger = new Messenger({
    namespace: 'WebSocketHealthService',
    parent: rootMessenger,
  });
  rootMessenger.delegate({
    actions: [
      'BackendWebSocketService:addChannelListener',
      'BackendWebSocketService:getConnectionInfo',
    ],
    events: ['BackendWebSocketService:connectionStateChanged'],
    messenger,
  });

  const listeners = new Map<
    string,
    (notification: ServerNotificationMessage) => void
  >();
  const removeListener = vi.fn();
  const addChannelListener = vi.fn(
    (listenerOptions: {
      channelName: string;
      callback: (notification: ServerNotificationMessage) => void;
    }) => {
      listeners.set(listenerOptions.channelName, listenerOptions.callback);
      return removeListener;
    },
  );
  rootMessenger.registerActionHandler(
    'BackendWebSocketService:addChannelListener',
    addChannelListener,
  );
  rootMessenger.registerActionHandler(
    'BackendWebSocketService:getConnectionInfo',
    () => ({ ...CONNECTION_INFO, state: initialState }),
  );

  const service = new WebSocketHealthService({ messenger, ...options });

  const onDeliveryChanged = vi.fn<(change: DomainDeliveryChange) => void>();
  rootMessenger.subscribe(
    'WebSocketHealthService:deliveryChanged',
    onDeliveryChanged,
  );

  return {
    service,
    rootMessenger,
    addChannelListener,
    removeListener,
    onDeliveryChanged,
    notify: (chainIds, status, channelName = CHANNEL): void => {
      listeners.get(channelName)?.({
        event: 'system-notification',
        channel: channelName,
        data: { chainIds, status },
        timestamp: 1,
      });
    },
    setConnection: (state): void => {
      rootMessenger.publish('BackendWebSocketService:connectionStateChanged', {
        ...CONNECTION_INFO,
        state,
      });
    },
  };
};

const PUSH = {
  mode: 'push',
  pollIntervalMs: FLOOR_MS,
  health: 'up',
  connected: true,
};

const POLL_DOWN = {
  mode: 'poll',
  pollIntervalMs: FALLBACK_MS,
  health: 'down',
  connected: true,
};

const POLL_UNKNOWN = {
  mode: 'poll',
  pollIntervalMs: FALLBACK_MS,
  health: 'unknown',
  connected: true,
};

const POLL_DISCONNECTED = {
  mode: 'poll',
  pollIntervalMs: FALLBACK_MS,
  health: 'unknown',
  connected: false,
};

describe('WebSocketHealthService', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('constructor', () => {
    it('listens to the system notifications of each domain it is given', () => {
      const { addChannelListener } = setup({
        options: { domains: { [DOMAIN]: POLICY, 'ohlcv.v1': POLICY } },
      });

      expect(addChannelListener).toHaveBeenCalledTimes(2);
      expect(addChannelListener).toHaveBeenCalledWith({
        channelName: 'system-notifications.v1.account-activity.v1',
        callback: expect.any(Function),
      });
      expect(addChannelListener).toHaveBeenCalledWith({
        channelName: 'system-notifications.v1.ohlcv.v1',
        callback: expect.any(Function),
      });
    });

    it('registers no domain by default', () => {
      const { service, addChannelListener } = setup({ options: {} });

      expect(addChannelListener).not.toHaveBeenCalled();
      expect(service.name).toBe('WebSocketHealthService');
    });

    it('reads the connection state the socket is in', () => {
      const { service } = setup({ initialState: WebSocketState.DISCONNECTED });

      expect(service.getDelivery({ domain: DOMAIN })).toStrictEqual(
        POLL_DISCONNECTED,
      );
    });

    it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])(
      'rejects a debounce of %s',
      (debounceMs) => {
        expect(() => setup({ options: { debounceMs } })).toThrow(
          'debounceMs must be a number that is not negative',
        );
      },
    );
  });

  describe('registerDomain', () => {
    it('starts a domain with every chain unknown and publishes nothing', () => {
      const { service, onDeliveryChanged } = setup({ options: {} });

      service.registerDomain({ domain: DOMAIN, policy: POLICY });
      vi.runAllTimers();

      expect(service.getDomainDelivery(DOMAIN)).toStrictEqual({
        domain: DOMAIN,
        connected: true,
        chains: [],
        unreported: POLL_UNKNOWN,
      });
      expect(onDeliveryChanged).not.toHaveBeenCalled();
    });

    it('is available as a messenger action', () => {
      const { rootMessenger } = setup({ options: {} });

      rootMessenger.call('WebSocketHealthService:registerDomain', {
        domain: DOMAIN,
        policy: POLICY,
      });

      expect(
        rootMessenger.call('WebSocketHealthService:getDelivery', {
          domain: DOMAIN,
          chainId: 'eip155:1',
        }),
      ).toStrictEqual(POLL_UNKNOWN);
      expect(
        rootMessenger.call('WebSocketHealthService:getDomainDelivery', DOMAIN)
          .domain,
      ).toBe(DOMAIN);
    });

    it('does not keep a reference to the policy it is given', () => {
      const policy = { ...POLICY, jitterMs: { min: 0, max: 0 } };
      const { service, notify, onDeliveryChanged } = setup({
        options: { domains: { [DOMAIN]: policy } },
      });

      policy.jitterMs.max = 60_000;
      policy.fallbackIntervalMs = 1;
      vi.mocked(Math.random).mockReturnValue(0.5);
      notify(['eip155:1'], 'down');
      vi.advanceTimersByTime(DEFAULT_HEALTH_DEBOUNCE_MS);

      expect(onDeliveryChanged).toHaveBeenCalledTimes(1);
      expect(
        service.getDelivery({ domain: DOMAIN, chainId: 'eip155:1' }),
      ).toStrictEqual(POLL_DOWN);
    });

    it('replaces the policy of a registered domain and keeps its health', () => {
      const { service, notify, addChannelListener, onDeliveryChanged } =
        setup();
      notify(['eip155:1'], 'up');
      notify(['eip155:137'], 'down');
      vi.runAllTimers();
      onDeliveryChanged.mockClear();

      service.registerDomain({
        domain: DOMAIN,
        policy: { ...POLICY, floorIntervalMs: 60_000 },
      });

      expect(addChannelListener).toHaveBeenCalledTimes(1);
      expect(onDeliveryChanged).not.toHaveBeenCalled();

      vi.runAllTimers();

      expect(onDeliveryChanged).toHaveBeenCalledTimes(1);
      expect(onDeliveryChanged).toHaveBeenCalledWith({
        domain: DOMAIN,
        connected: true,
        chains: [
          { chainId: 'eip155:1', ...PUSH, pollIntervalMs: 60_000 },
          { chainId: 'eip155:137', ...POLL_DOWN },
        ],
        unreported: POLL_UNKNOWN,
        changedChainIds: ['eip155:1'],
        unreportedChanged: false,
      });
    });

    it('publishes nothing when the same policy is registered again', () => {
      const { service, notify, onDeliveryChanged } = setup();
      notify(['eip155:1'], 'up');
      vi.runAllTimers();
      onDeliveryChanged.mockClear();

      service.registerDomain({ domain: DOMAIN, policy: POLICY });
      vi.runAllTimers();

      expect(onDeliveryChanged).not.toHaveBeenCalled();
    });

    it.each([
      [
        'a fallback interval of zero',
        { fallbackIntervalMs: 0 },
        'fallbackIntervalMs must be a positive number',
      ],
      [
        'a fallback interval that is not a number',
        { fallbackIntervalMs: Number.NaN },
        'fallbackIntervalMs must be a positive number',
      ],
      [
        'a floor interval of zero',
        { floorIntervalMs: 0 },
        'floorIntervalMs must be a positive number or null',
      ],
      [
        'a negative floor interval',
        { floorIntervalMs: -1 },
        'floorIntervalMs must be a positive number or null',
      ],
      [
        'a missing jitter range',
        { jitterMs: undefined },
        'jitterMs must be { min, max } with 0 <= min <= max',
      ],
      [
        'a negative jitter minimum',
        { jitterMs: { min: -1, max: 10 } },
        'jitterMs must be { min, max } with 0 <= min <= max',
      ],
      [
        'a jitter maximum that is not finite',
        { jitterMs: { min: 0, max: Number.POSITIVE_INFINITY } },
        'jitterMs must be { min, max } with 0 <= min <= max',
      ],
      [
        'a jitter minimum above the maximum',
        { jitterMs: { min: 10, max: 5 } },
        'jitterMs must be { min, max } with 0 <= min <= max',
      ],
      [
        'a negative debounce',
        { debounceMs: -1 },
        'debounceMs must be a number that is not negative',
      ],
    ])('rejects a policy with %s', (_name, override, message) => {
      const { service, addChannelListener } = setup({ options: {} });

      expect(() =>
        service.registerDomain({
          domain: DOMAIN,
          policy: { ...POLICY, ...override } as DeliveryPolicy,
        }),
      ).toThrow(`Invalid delivery policy for "${DOMAIN}": ${message}`);
      expect(addChannelListener).not.toHaveBeenCalled();
    });

    it('names every problem of an invalid policy', () => {
      const { service } = setup({ options: {} });

      expect(() =>
        service.registerDomain({
          domain: DOMAIN,
          policy: { ...POLICY, fallbackIntervalMs: 0, floorIntervalMs: 0 },
        }),
      ).toThrow(
        'fallbackIntervalMs must be a positive number; floorIntervalMs must be a positive number or null',
      );
    });
  });

  describe('getDelivery and getDomainDelivery', () => {
    it('throw for a domain that is not registered', () => {
      const { service } = setup();

      expect(() => service.getDelivery({ domain: 'ohlcv.v1' })).toThrow(
        'Domain "ohlcv.v1" is not registered with WebSocketHealthService',
      );
      expect(() => service.getDomainDelivery('ohlcv.v1')).toThrow(
        'Domain "ohlcv.v1" is not registered with WebSocketHealthService',
      );
    });

    it('recommend the fallback poll for a chain that was never reported', () => {
      const { service } = setup();

      expect(
        service.getDelivery({ domain: DOMAIN, chainId: 'eip155:1' }),
      ).toStrictEqual(POLL_UNKNOWN);
      expect(service.getDelivery({ domain: DOMAIN })).toStrictEqual(
        POLL_UNKNOWN,
      );
    });

    it('recommend push for an unknown chain when the policy says so', () => {
      const { service } = setup({
        options: {
          domains: { [DOMAIN]: { ...POLICY, unknownHealth: 'push' } },
        },
      });

      expect(
        service.getDelivery({ domain: DOMAIN, chainId: 'eip155:1' }),
      ).toStrictEqual({ ...PUSH, health: 'unknown' });
    });

    it('recommend the fallback poll for an unknown chain while disconnected, whatever the policy', () => {
      const { service } = setup({
        initialState: WebSocketState.CONNECTING,
        options: {
          domains: { [DOMAIN]: { ...POLICY, unknownHealth: 'push' } },
        },
      });

      expect(service.getDelivery({ domain: DOMAIN })).toStrictEqual(
        POLL_DISCONNECTED,
      );
    });

    it('recommend no poll in push mode when the policy has no floor', () => {
      const { service, notify } = setup({
        options: {
          domains: { [DOMAIN]: { ...POLICY, floorIntervalMs: null } },
        },
      });

      notify(['eip155:1'], 'up');
      vi.runAllTimers();

      expect(
        service.getDelivery({ domain: DOMAIN, chainId: 'eip155:1' }),
      ).toStrictEqual({ ...PUSH, pollIntervalMs: null });
    });
  });

  describe('system notifications', () => {
    it('publishes push with the floor interval once a chain is reported up', () => {
      const { service, notify, onDeliveryChanged } = setup();

      notify(['eip155:1'], 'up');
      vi.advanceTimersByTime(DEFAULT_HEALTH_DEBOUNCE_MS - 1);

      // Not published yet: the getters agree with the last event.
      expect(onDeliveryChanged).not.toHaveBeenCalled();
      expect(
        service.getDelivery({ domain: DOMAIN, chainId: 'eip155:1' }),
      ).toStrictEqual(POLL_UNKNOWN);

      vi.advanceTimersByTime(1);

      expect(onDeliveryChanged).toHaveBeenCalledTimes(1);
      expect(onDeliveryChanged).toHaveBeenCalledWith({
        domain: DOMAIN,
        connected: true,
        chains: [{ chainId: 'eip155:1', ...PUSH }],
        unreported: POLL_UNKNOWN,
        changedChainIds: ['eip155:1'],
        unreportedChanged: false,
      });
      expect(
        service.getDelivery({ domain: DOMAIN, chainId: 'eip155:1' }),
      ).toStrictEqual(PUSH);
      expect(
        service.getDelivery({ domain: DOMAIN, chainId: 'eip155:137' }),
      ).toStrictEqual(POLL_UNKNOWN);
    });

    it('publishes the fallback poll once a chain is reported down', () => {
      const { notify, onDeliveryChanged } = setup();
      notify(['eip155:1', 'eip155:137'], 'up');
      vi.runAllTimers();
      onDeliveryChanged.mockClear();

      notify(['eip155:137'], 'down');
      vi.runAllTimers();

      expect(onDeliveryChanged).toHaveBeenCalledTimes(1);
      expect(onDeliveryChanged).toHaveBeenCalledWith({
        domain: DOMAIN,
        connected: true,
        chains: [
          { chainId: 'eip155:1', ...PUSH },
          { chainId: 'eip155:137', ...POLL_DOWN },
        ],
        unreported: POLL_UNKNOWN,
        changedChainIds: ['eip155:137'],
        unreportedChanged: false,
      });
    });

    it('publishes a burst of notifications as one change', () => {
      const { notify, onDeliveryChanged } = setup();

      notify(['eip155:1'], 'up');
      vi.advanceTimersByTime(200);
      notify(['eip155:137'], 'up');
      vi.advanceTimersByTime(200);
      notify(['eip155:10'], 'down');
      vi.runAllTimers();

      expect(onDeliveryChanged).toHaveBeenCalledTimes(1);
      expect(onDeliveryChanged.mock.calls[0][0].changedChainIds).toStrictEqual([
        'eip155:1',
        'eip155:137',
        'eip155:10',
      ]);
    });

    it('measures the window from the first change, so later ones do not postpone it', () => {
      const { notify, onDeliveryChanged } = setup();

      notify(['eip155:1'], 'up');
      vi.advanceTimersByTime(DEFAULT_HEALTH_DEBOUNCE_MS - 1);
      notify(['eip155:137'], 'up');
      vi.advanceTimersByTime(1);

      expect(onDeliveryChanged).toHaveBeenCalledTimes(1);
    });

    it('publishes nothing when a chain flaps back inside the window', () => {
      const { service, notify, onDeliveryChanged } = setup();
      notify(['eip155:1'], 'up');
      vi.runAllTimers();
      onDeliveryChanged.mockClear();

      notify(['eip155:1'], 'down');
      notify(['eip155:1'], 'up');
      vi.runAllTimers();

      expect(onDeliveryChanged).not.toHaveBeenCalled();
      expect(
        service.getDelivery({ domain: DOMAIN, chainId: 'eip155:1' }),
      ).toStrictEqual(PUSH);
    });

    it('publishes again for a change that arrives after the window closed', () => {
      const { notify, onDeliveryChanged } = setup();

      notify(['eip155:1'], 'up');
      vi.runAllTimers();
      notify(['eip155:1'], 'down');
      vi.runAllTimers();

      expect(onDeliveryChanged).toHaveBeenCalledTimes(2);
    });

    it.each([
      ['no chain list', undefined, 'up'],
      ['an empty chain list', [], 'up'],
      ['an unknown status', ['eip155:1'], 'degraded'],
      ['no status', ['eip155:1'], undefined],
    ])('ignores a notification with %s', (_name, chainIds, status) => {
      const { service, notify, onDeliveryChanged } = setup();

      expect(() => notify(chainIds, status)).not.toThrow();
      vi.runAllTimers();

      expect(onDeliveryChanged).not.toHaveBeenCalled();
      expect(service.getDomainDelivery(DOMAIN).chains).toStrictEqual([]);
    });

    it('keeps the readable chain ids of a notification', () => {
      const { service, notify } = setup();

      notify(['eip155:1', 5, ''], 'up');
      vi.runAllTimers();

      expect(service.getDomainDelivery(DOMAIN).chains).toStrictEqual([
        { chainId: 'eip155:1', ...PUSH },
      ]);
    });

    it('keeps the health of each domain apart', () => {
      const { service, notify, onDeliveryChanged } = setup({
        options: { domains: { [DOMAIN]: POLICY, 'ohlcv.v1': POLICY } },
      });

      notify(['eip155:1'], 'up', 'system-notifications.v1.ohlcv.v1');
      vi.runAllTimers();

      expect(onDeliveryChanged).toHaveBeenCalledTimes(1);
      expect(onDeliveryChanged.mock.calls[0][0].domain).toBe('ohlcv.v1');
      expect(
        service.getDelivery({ domain: 'ohlcv.v1', chainId: 'eip155:1' }),
      ).toStrictEqual(PUSH);
      expect(
        service.getDelivery({ domain: DOMAIN, chainId: 'eip155:1' }),
      ).toStrictEqual(POLL_UNKNOWN);
    });
  });

  describe('debounce and jitter', () => {
    it('adds a random delay inside the jitter range of the policy', () => {
      vi.mocked(Math.random).mockReturnValue(0.5);
      const { notify, onDeliveryChanged } = setup({
        options: {
          domains: {
            [DOMAIN]: { ...POLICY, jitterMs: { min: 2000, max: 6000 } },
          },
        },
      });

      notify(['eip155:1'], 'down');
      vi.advanceTimersByTime(DEFAULT_HEALTH_DEBOUNCE_MS + 4000 - 1);

      expect(onDeliveryChanged).not.toHaveBeenCalled();

      vi.advanceTimersByTime(1);

      expect(onDeliveryChanged).toHaveBeenCalledTimes(1);
    });

    it('waits at least the jitter minimum', () => {
      const { notify, onDeliveryChanged } = setup({
        options: {
          domains: {
            [DOMAIN]: { ...POLICY, jitterMs: { min: 2000, max: 6000 } },
          },
        },
      });

      notify(['eip155:1'], 'down');
      vi.advanceTimersByTime(DEFAULT_HEALTH_DEBOUNCE_MS + 2000 - 1);

      expect(onDeliveryChanged).not.toHaveBeenCalled();

      vi.advanceTimersByTime(1);

      expect(onDeliveryChanged).toHaveBeenCalledTimes(1);
    });

    it('uses the debounce of the service for a policy that sets none', () => {
      const { notify, onDeliveryChanged } = setup({
        options: { debounceMs: 5000, domains: { [DOMAIN]: POLICY } },
      });

      notify(['eip155:1'], 'up');
      vi.advanceTimersByTime(4999);

      expect(onDeliveryChanged).not.toHaveBeenCalled();

      vi.advanceTimersByTime(1);

      expect(onDeliveryChanged).toHaveBeenCalledTimes(1);
    });

    it('uses the debounce of the policy over the one of the service', () => {
      const { notify, onDeliveryChanged } = setup({
        options: {
          debounceMs: 5000,
          domains: { [DOMAIN]: { ...POLICY, debounceMs: 100 } },
        },
      });

      notify(['eip155:1'], 'up');
      vi.advanceTimersByTime(100);

      expect(onDeliveryChanged).toHaveBeenCalledTimes(1);
    });

    it('publishes at once when the policy has no debounce and no jitter', () => {
      const { notify, onDeliveryChanged } = setup({
        options: { domains: { [DOMAIN]: { ...POLICY, debounceMs: 0 } } },
      });

      notify(['eip155:1'], 'up');

      expect(onDeliveryChanged).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  describe('connection state', () => {
    it('recommends the fallback poll for every chain after a disconnect', () => {
      const { service, notify, setConnection, onDeliveryChanged } = setup();
      notify(['eip155:1'], 'up');
      notify(['eip155:137'], 'down');
      vi.runAllTimers();
      onDeliveryChanged.mockClear();

      setConnection(WebSocketState.DISCONNECTED);

      // The disconnect goes through the same debounce and jitter.
      expect(onDeliveryChanged).not.toHaveBeenCalled();
      expect(
        service.getDelivery({ domain: DOMAIN, chainId: 'eip155:1' }),
      ).toStrictEqual(PUSH);

      vi.runAllTimers();

      expect(onDeliveryChanged).toHaveBeenCalledTimes(1);
      expect(onDeliveryChanged).toHaveBeenCalledWith({
        domain: DOMAIN,
        connected: false,
        chains: [
          { chainId: 'eip155:1', ...POLL_DISCONNECTED },
          { chainId: 'eip155:137', ...POLL_DISCONNECTED },
        ],
        unreported: POLL_DISCONNECTED,
        changedChainIds: ['eip155:1', 'eip155:137'],
        unreportedChanged: true,
      });
    });

    it('keeps chains unknown after a reconnect until the gateway reports them', () => {
      const { service, notify, setConnection, onDeliveryChanged } = setup();
      notify(['eip155:1'], 'up');
      vi.runAllTimers();
      setConnection(WebSocketState.DISCONNECTED);
      vi.runAllTimers();
      onDeliveryChanged.mockClear();

      setConnection(WebSocketState.CONNECTING);
      vi.runAllTimers();

      expect(onDeliveryChanged).not.toHaveBeenCalled();

      setConnection(WebSocketState.CONNECTED);
      vi.runAllTimers();

      expect(onDeliveryChanged).toHaveBeenCalledTimes(1);
      expect(onDeliveryChanged).toHaveBeenCalledWith({
        domain: DOMAIN,
        connected: true,
        chains: [{ chainId: 'eip155:1', ...POLL_UNKNOWN }],
        unreported: POLL_UNKNOWN,
        changedChainIds: ['eip155:1'],
        unreportedChanged: true,
      });

      notify(['eip155:1'], 'up');
      vi.runAllTimers();

      expect(
        service.getDelivery({ domain: DOMAIN, chainId: 'eip155:1' }),
      ).toStrictEqual(PUSH);
    });

    it('does not trust the health seen before a reconnect that fits in one window', () => {
      const { notify, setConnection, onDeliveryChanged } = setup();
      notify(['eip155:1'], 'up');
      vi.runAllTimers();
      onDeliveryChanged.mockClear();

      setConnection(WebSocketState.DISCONNECTED);
      setConnection(WebSocketState.CONNECTING);
      setConnection(WebSocketState.CONNECTED);
      vi.runAllTimers();

      expect(onDeliveryChanged).toHaveBeenCalledTimes(1);
      expect(onDeliveryChanged).toHaveBeenCalledWith({
        domain: DOMAIN,
        connected: true,
        chains: [{ chainId: 'eip155:1', ...POLL_UNKNOWN }],
        unreported: POLL_UNKNOWN,
        changedChainIds: ['eip155:1'],
        unreportedChanged: false,
      });
    });

    it('publishes nothing when the gateway reports the chain up again inside the window of a reconnect', () => {
      const { notify, setConnection, onDeliveryChanged } = setup();
      notify(['eip155:1'], 'up');
      vi.runAllTimers();
      onDeliveryChanged.mockClear();

      setConnection(WebSocketState.DISCONNECTED);
      setConnection(WebSocketState.CONNECTED);
      notify(['eip155:1'], 'up');
      vi.runAllTimers();

      expect(onDeliveryChanged).not.toHaveBeenCalled();
    });

    it('moves a domain whose unknown chains are trusted between push and poll with the connection', () => {
      const { service, setConnection, onDeliveryChanged } = setup({
        options: {
          domains: { [DOMAIN]: { ...POLICY, unknownHealth: 'push' } },
        },
      });

      setConnection(WebSocketState.DISCONNECTED);
      vi.runAllTimers();

      expect(onDeliveryChanged).toHaveBeenLastCalledWith({
        domain: DOMAIN,
        connected: false,
        chains: [],
        unreported: POLL_DISCONNECTED,
        changedChainIds: [],
        unreportedChanged: true,
      });

      setConnection(WebSocketState.CONNECTED);
      vi.runAllTimers();

      expect(onDeliveryChanged).toHaveBeenCalledTimes(2);
      expect(service.getDelivery({ domain: DOMAIN })).toStrictEqual({
        ...PUSH,
        health: 'unknown',
      });
    });

    it('publishes for every registered domain', () => {
      const { setConnection, onDeliveryChanged } = setup({
        options: { domains: { [DOMAIN]: POLICY, 'ohlcv.v1': POLICY } },
      });

      setConnection(WebSocketState.DISCONNECTED);
      vi.runAllTimers();

      expect(
        onDeliveryChanged.mock.calls.map(([change]) => change.domain),
      ).toStrictEqual([DOMAIN, 'ohlcv.v1']);
    });

    it('draws a separate jitter for each domain', () => {
      const jitterMs = { min: 0, max: 10_000 };
      const { setConnection, onDeliveryChanged } = setup({
        options: {
          debounceMs: 0,
          domains: {
            [DOMAIN]: { ...POLICY, jitterMs },
            'ohlcv.v1': { ...POLICY, jitterMs },
          },
        },
      });
      vi.mocked(Math.random).mockReturnValueOnce(0.1).mockReturnValueOnce(0.9);

      setConnection(WebSocketState.DISCONNECTED);
      vi.advanceTimersByTime(1000);

      expect(
        onDeliveryChanged.mock.calls.map(([change]) => change.domain),
      ).toStrictEqual([DOMAIN]);

      vi.advanceTimersByTime(8000);

      expect(onDeliveryChanged).toHaveBeenCalledTimes(2);
    });

    it('ignores a state that leaves the socket as it was', () => {
      const { setConnection, onDeliveryChanged } = setup({
        initialState: WebSocketState.DISCONNECTED,
      });

      setConnection(WebSocketState.CONNECTING);
      setConnection(WebSocketState.DISCONNECTED);

      expect(vi.getTimerCount()).toBe(0);
      expect(onDeliveryChanged).not.toHaveBeenCalled();
    });
  });

  describe('destroy', () => {
    it('cancels a pending publication and removes its listeners', () => {
      const {
        service,
        notify,
        setConnection,
        removeListener,
        onDeliveryChanged,
      } = setup();
      notify(['eip155:1'], 'up');

      service.destroy();

      expect(vi.getTimerCount()).toBe(0);
      expect(removeListener).toHaveBeenCalledTimes(1);

      // A notification or a state change that still arrives is dropped.
      notify(['eip155:1'], 'down');
      setConnection(WebSocketState.DISCONNECTED);
      vi.runAllTimers();

      expect(onDeliveryChanged).not.toHaveBeenCalled();
      expect(() => service.getDomainDelivery(DOMAIN)).toThrow(
        'is not registered',
      );
    });

    it('can be called with nothing pending', () => {
      const { service, removeListener } = setup();

      service.destroy();

      expect(removeListener).toHaveBeenCalledTimes(1);
    });
  });
});
