/**
 * Shared health observer for the domains of the backend WebSocket.
 *
 * It turns the socket's connection state and the gateway's
 * `system-notifications.v1.<domain>` messages into a delivery recommendation
 * for each chain of a domain: trust push, or poll. Debounce and jitter are
 * applied here, once, so a consumer does not parse system notifications or
 * stagger its own reaction.
 *
 * The service only reports. It does not poll, fetch, or subscribe to a
 * channel, and it does not decide whether network work is allowed at all
 * (wallet lock, closed UI, backgrounding). A consumer applies that gate itself
 * before it acts on a recommendation.
 */

import type { Messenger } from '@metamask/messenger';

import { projectLogger, createModuleLogger } from '../../logger.js';
import type {
  BackendWebSocketServiceAddChannelListenerAction,
  BackendWebSocketServiceGetConnectionInfoAction,
} from '../BackendWebSocketService-method-action-types.js';
import { WebSocketState } from '../BackendWebSocketService.js';
import type {
  BackendWebSocketServiceConnectionStateChangedEvent,
  ServerNotificationMessage,
  WebSocketConnectionInfo,
} from '../BackendWebSocketService.js';
import { readSystemNotification } from '../market-stats/structs.js';
import type { WebSocketHealthServiceMethodActions } from './WebSocketHealthService-method-action-types.js';

// =============================================================================
// Constants
// =============================================================================

const SERVICE_NAME = 'WebSocketHealthService';

const log = createModuleLogger(projectLogger, SERVICE_NAME);

const MESSENGER_EXPOSED_METHODS = [
  'registerDomain',
  'getDelivery',
  'getDomainDelivery',
] as const;

/**
 * Prefix of the channels the gateway reports upstream health on. The full
 * channel is this prefix followed by the domain, for example
 * `system-notifications.v1.account-activity.v1`.
 */
export const SYSTEM_NOTIFICATIONS_CHANNEL_PREFIX = 'system-notifications.v1.';

/**
 * Default time (in ms) to wait after the first change before a domain's
 * recommendations are recomputed. Changes that arrive in that window are
 * published together.
 */
export const DEFAULT_HEALTH_DEBOUNCE_MS = 1000;

// =============================================================================
// Types
// =============================================================================

/**
 * Upstream health of one chain of a domain, as last reported by the gateway.
 * `unknown` means the gateway has not reported the chain since the socket
 * last connected.
 */
export type ChainHealth = 'up' | 'down' | 'unknown';

/**
 * How a consumer should get its data.
 * - `push`: push is healthy. Keep only the slow reconciling poll, if any.
 * - `poll`: push cannot be trusted. Poll at the fallback interval.
 */
export type DeliveryMode = 'push' | 'poll';

/**
 * A domain's delivery policy. The observer does not act on the intervals. It
 * hands them back in the recommendation that matches the current health.
 */
export type DeliveryPolicy = {
  /**
   * Interval (in ms) of the reconciling poll to keep while push is healthy.
   * Push delivery is not guaranteed, so most domains want one. `null` when
   * the domain has nothing to poll.
   */
  floorIntervalMs: number | null;
  /** Interval (in ms) to poll at while push cannot be trusted. */
  fallbackIntervalMs: number;
  /**
   * Range (in ms) of the random delay added before a change is published, so
   * that clients reacting to the same outage do not start polling together.
   * `{ min: 0, max: 0 }` turns it off.
   */
  jitterMs: { min: number; max: number };
  /**
   * Time (in ms) to wait after the first change before recomputing. Defaults
   * to the service's `debounceMs` option.
   */
  debounceMs?: number;
  /**
   * What to recommend, while the socket is connected, for a chain the gateway
   * has not reported. Defaults to `poll`. Use `push` for a domain that is not
   * documented to send its state after a subscribe and that would otherwise
   * poll at the fallback interval until the first outage.
   */
  unknownHealth?: DeliveryMode;
};

/**
 * What the observer recommends for one chain of a domain.
 */
export type DeliveryRecommendation = {
  /** Whether to trust push or to poll. */
  mode: DeliveryMode;
  /**
   * The interval (in ms) to poll at: the policy's floor interval in `push`
   * mode, its fallback interval in `poll` mode. `null` means no poll.
   */
  pollIntervalMs: number | null;
  /** Health of the chain behind this recommendation. */
  health: ChainHealth;
  /** Whether the socket was connected. `false` always gives `poll`. */
  connected: boolean;
};

/**
 * A recommendation for a chain the gateway has reported.
 */
export type ChainDeliveryRecommendation = DeliveryRecommendation & {
  /** Chain id as the gateway sends it, for example `eip155:1`. */
  chainId: string;
};

/**
 * The recommendations of one domain.
 */
export type DomainDelivery = {
  /** The domain, for example `account-activity.v1`. */
  domain: string;
  /** Whether the socket was connected. */
  connected: boolean;
  /**
   * One entry per chain the gateway has reported. A chain stays listed, with
   * health `unknown`, after the socket disconnects.
   */
  chains: ChainDeliveryRecommendation[];
  /** The recommendation for every chain that is not in `chains`. */
  unreported: DeliveryRecommendation;
};

/**
 * Payload of `WebSocketHealthService:deliveryChanged`: the domain's
 * recommendations after the change, and what differs from before.
 */
export type DomainDeliveryChange = DomainDelivery & {
  /** Chains in `chains` whose recommendation changed. */
  changedChainIds: string[];
  /** Whether `unreported` changed. */
  unreportedChanged: boolean;
};

/**
 * Configuration options for the health service.
 */
export type WebSocketHealthServiceOptions = {
  /** Domains to register at construction, with their policies. */
  domains?: Record<string, DeliveryPolicy>;
  /**
   * Time (in ms) to wait after the first change before recomputing, for
   * policies that do not set their own. Defaults to 1000.
   */
  debounceMs?: number;
};

// =============================================================================
// Action and Event Types
// =============================================================================

export type WebSocketHealthServiceActions = WebSocketHealthServiceMethodActions;

export const WEB_SOCKET_HEALTH_SERVICE_ALLOWED_ACTIONS = [
  'BackendWebSocketService:addChannelListener',
  'BackendWebSocketService:getConnectionInfo',
] as const;

export const WEB_SOCKET_HEALTH_SERVICE_ALLOWED_EVENTS = [
  'BackendWebSocketService:connectionStateChanged',
] as const;

export type AllowedActions =
  | BackendWebSocketServiceAddChannelListenerAction
  | BackendWebSocketServiceGetConnectionInfoAction;

/**
 * Published when the recommendations of a domain change, after the domain's
 * debounce and jitter. Not published for the state a domain starts in.
 */
export type WebSocketHealthServiceDeliveryChangedEvent = {
  type: `WebSocketHealthService:deliveryChanged`;
  payload: [DomainDeliveryChange];
};

export type WebSocketHealthServiceEvents =
  WebSocketHealthServiceDeliveryChangedEvent;

export type AllowedEvents = BackendWebSocketServiceConnectionStateChangedEvent;

export type WebSocketHealthServiceMessenger = Messenger<
  typeof SERVICE_NAME,
  WebSocketHealthServiceActions | AllowedActions,
  WebSocketHealthServiceEvents | AllowedEvents
>;

// =============================================================================
// Internal Types and Helpers
// =============================================================================

/**
 * The inputs a set of recommendations is derived from.
 */
type DomainSnapshot = {
  connected: boolean;
  policy: DeliveryPolicy;
  health: Map<string, ChainHealth>;
};

type DomainEntry = {
  policy: DeliveryPolicy;
  /** Health as last observed. Updated as soon as a notification arrives. */
  health: Map<string, ChainHealth>;
  /** What consumers were last told. Replaced when the timer fires. */
  published: DomainSnapshot;
  timer: ReturnType<typeof setTimeout> | null;
  removeListener: () => void;
};

/**
 * Check that a value is a finite number that is not negative.
 *
 * @param value - The value to check.
 * @returns Whether the value can be used as a delay.
 */
function isDelay(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/**
 * Throw when a policy cannot be applied.
 *
 * @param domain - The domain the policy is for, used in the error.
 * @param policy - The policy to check.
 */
function assertValidPolicy(domain: string, policy: DeliveryPolicy): void {
  const { floorIntervalMs, fallbackIntervalMs, jitterMs, debounceMs } = policy;
  const problems: string[] = [];

  if (!isDelay(fallbackIntervalMs) || fallbackIntervalMs === 0) {
    problems.push('fallbackIntervalMs must be a positive number');
  }
  if (
    floorIntervalMs !== null &&
    (!isDelay(floorIntervalMs) || floorIntervalMs === 0)
  ) {
    problems.push('floorIntervalMs must be a positive number or null');
  }
  if (
    !isDelay(jitterMs?.min) ||
    !isDelay(jitterMs.max) ||
    jitterMs.min > jitterMs.max
  ) {
    problems.push('jitterMs must be { min, max } with 0 <= min <= max');
  }
  if (debounceMs !== undefined && !isDelay(debounceMs)) {
    problems.push('debounceMs must be a number that is not negative');
  }

  if (problems.length > 0) {
    throw new Error(
      `Invalid delivery policy for "${domain}": ${problems.join('; ')}`,
    );
  }
}

/**
 * Derive the recommendation for one chain.
 *
 * @param snapshot - The connection state, policy and health to derive from.
 * @param health - The health of the chain.
 * @returns The recommendation.
 */
function recommend(
  snapshot: DomainSnapshot,
  health: ChainHealth,
): DeliveryRecommendation {
  const { connected, policy } = snapshot;
  const pushIsHealthy =
    connected &&
    (health === 'up' ||
      (health === 'unknown' && policy.unknownHealth === 'push'));

  return {
    mode: pushIsHealthy ? 'push' : 'poll',
    pollIntervalMs: pushIsHealthy
      ? policy.floorIntervalMs
      : policy.fallbackIntervalMs,
    health,
    connected,
  };
}

/**
 * Compare two recommendations.
 *
 * @param a - One recommendation.
 * @param b - The other recommendation.
 * @returns Whether they recommend the same thing for the same reason.
 */
function isSameRecommendation(
  a: DeliveryRecommendation,
  b: DeliveryRecommendation,
): boolean {
  return (
    a.mode === b.mode &&
    a.pollIntervalMs === b.pollIntervalMs &&
    a.health === b.health &&
    a.connected === b.connected
  );
}

/**
 * Build the public view of a snapshot.
 *
 * @param domain - The domain the snapshot belongs to.
 * @param snapshot - The snapshot to describe.
 * @returns The recommendations of the domain.
 */
function describe(domain: string, snapshot: DomainSnapshot): DomainDelivery {
  return {
    domain,
    connected: snapshot.connected,
    chains: [...snapshot.health].map(([chainId, health]) => ({
      chainId,
      ...recommend(snapshot, health),
    })),
    unreported: recommend(snapshot, 'unknown'),
  };
}

// =============================================================================
// Main Service Class
// =============================================================================

/**
 * One place that tracks, for every registered domain of the backend
 * WebSocket, whether push can be trusted for each chain.
 *
 * Inputs:
 * - `BackendWebSocketService:connectionStateChanged`. While the socket is not
 * connected every chain of every domain is in `poll` mode. A disconnect also
 * resets every chain to `unknown`, because the gateway does not replay what
 * was missed and the health seen before the disconnect may be stale.
 * - `system-notifications.v1.<domain>`, which lists chains that went `up` or
 * `down`. The gateway sends these once a client holds a subscription in the
 * domain. The observer only listens and opens no subscription itself, so a
 * domain nobody subscribes to stays `unknown`.
 *
 * Output: a {@link DeliveryRecommendation} per domain and chain, read with
 * `getDelivery` or `getDomainDelivery`, and
 * `WebSocketHealthService:deliveryChanged` when it changes.
 *
 * Timing: the first change for a domain starts one timer of that domain's
 * debounce plus a random jitter. Changes that arrive before it fires are
 * folded into the same publication, and a chain that flaps back inside the
 * window publishes nothing. The getters return what was last published, so a
 * consumer that reads instead of listening does not get ahead of the jitter.
 *
 * @example
 * ```typescript
 * const service = new WebSocketHealthService({
 *   messenger,
 *   domains: {
 *     'account-activity.v1': {
 *       floorIntervalMs: 300_000,
 *       fallbackIntervalMs: 30_000,
 *       jitterMs: { min: 0, max: 30_000 },
 *     },
 *   },
 * });
 *
 * messenger.subscribe(
 *   'WebSocketHealthService:deliveryChanged',
 *   ({ domain, chains }) => {
 *     for (const { chainId, pollIntervalMs } of chains) {
 *       setPollInterval(domain, chainId, pollIntervalMs);
 *     }
 *   },
 * );
 * ```
 */
export class WebSocketHealthService {
  /**
   * The name of the service.
   */
  readonly name = SERVICE_NAME;

  readonly #messenger: WebSocketHealthServiceMessenger;

  readonly #debounceMs: number;

  readonly #domains = new Map<string, DomainEntry>();

  readonly #onConnectionStateChanged: (
    connectionInfo: WebSocketConnectionInfo,
  ) => void;

  #connected: boolean;

  /**
   * Creates the service and registers the domains passed in the options.
   *
   * `BackendWebSocketService` has to be constructed first: the constructor
   * reads the connection state from it.
   *
   * @param options - Configuration options including the messenger.
   * @param options.messenger - The messenger for this service.
   * @param options.domains - Domains to register, with their policies.
   * @param options.debounceMs - Debounce for policies that do not set one.
   */
  constructor({
    messenger,
    domains = {},
    debounceMs = DEFAULT_HEALTH_DEBOUNCE_MS,
  }: WebSocketHealthServiceOptions & {
    messenger: WebSocketHealthServiceMessenger;
  }) {
    if (!isDelay(debounceMs)) {
      throw new Error('debounceMs must be a number that is not negative');
    }

    this.#messenger = messenger;
    this.#debounceMs = debounceMs;
    this.#connected =
      this.#messenger.call('BackendWebSocketService:getConnectionInfo')
        .state === WebSocketState.CONNECTED;

    this.#messenger.registerMethodActionHandlers(
      this,
      MESSENGER_EXPOSED_METHODS,
    );

    this.#onConnectionStateChanged = (connectionInfo): void =>
      this.#handleConnectionStateChange(connectionInfo);
    this.#messenger.subscribe(
      'BackendWebSocketService:connectionStateChanged',
      this.#onConnectionStateChanged,
    );

    for (const [domain, policy] of Object.entries(domains)) {
      this.registerDomain({ domain, policy });
    }
  }

  // =============================================================================
  // Public Methods
  // =============================================================================

  /**
   * Start observing a domain, or replace the policy of a domain that is
   * already observed.
   *
   * The first registration listens to `system-notifications.v1.<domain>` and
   * starts with every chain `unknown`. No subscription is opened: the gateway
   * sends the notifications once a consumer subscribes to a channel of the
   * domain.
   *
   * A domain has one policy. Registering it again replaces the policy and
   * keeps the health seen so far. Recommendations that differ under the new
   * policy are published after the usual debounce and jitter.
   *
   * @param options - The domain and its policy.
   * @param options.domain - The domain, for example `account-activity.v1`.
   * @param options.policy - The intervals and jitter for the domain.
   */
  registerDomain({
    domain,
    policy,
  }: {
    domain: string;
    policy: DeliveryPolicy;
  }): void {
    assertValidPolicy(domain, policy);
    const ownPolicy = { ...policy, jitterMs: { ...policy.jitterMs } };

    const existing = this.#domains.get(domain);
    if (existing) {
      existing.policy = ownPolicy;
      this.#scheduleFlush(domain, existing);
      return;
    }

    const removeListener = this.#messenger.call(
      'BackendWebSocketService:addChannelListener',
      {
        channelName: `${SYSTEM_NOTIFICATIONS_CHANNEL_PREFIX}${domain}`,
        callback: (notification: ServerNotificationMessage) =>
          this.#handleSystemNotification(domain, notification),
      },
    );

    this.#domains.set(domain, {
      policy: ownPolicy,
      health: new Map(),
      published: {
        connected: this.#connected,
        policy: ownPolicy,
        health: new Map(),
      },
      timer: null,
      removeListener,
    });
  }

  /**
   * Get the recommendation for one chain of a domain, as last published.
   *
   * @param options - What to look up.
   * @param options.domain - A registered domain.
   * @param options.chainId - The chain, as the gateway names it (for example
   * `eip155:1`). Leave it out for a domain that is not split by chain, or to
   * get the recommendation for chains the gateway has not reported.
   * @returns The recommendation. A chain the gateway has not reported gets
   * health `unknown`.
   * @throws If the domain is not registered.
   */
  getDelivery({
    domain,
    chainId,
  }: {
    domain: string;
    chainId?: string;
  }): DeliveryRecommendation {
    const { published } = this.#getDomain(domain);
    const health =
      chainId === undefined ? undefined : published.health.get(chainId);
    return recommend(published, health ?? 'unknown');
  }

  /**
   * Get every recommendation of a domain, as last published.
   *
   * @param domain - A registered domain.
   * @returns The connection state, one recommendation per reported chain,
   * and the recommendation for every other chain.
   * @throws If the domain is not registered.
   */
  getDomainDelivery(domain: string): DomainDelivery {
    return describe(domain, this.#getDomain(domain).published);
  }

  /**
   * Stop observing: cancel pending publications and remove every listener.
   */
  destroy(): void {
    this.#messenger.unsubscribe(
      'BackendWebSocketService:connectionStateChanged',
      this.#onConnectionStateChanged,
    );
    for (const entry of this.#domains.values()) {
      if (entry.timer) {
        clearTimeout(entry.timer);
      }
      entry.removeListener();
    }
    this.#domains.clear();
  }

  // =============================================================================
  // Private Methods
  // =============================================================================

  #getDomain(domain: string): DomainEntry {
    const entry = this.#domains.get(domain);
    if (!entry) {
      throw new Error(
        `Domain "${domain}" is not registered with ${SERVICE_NAME}`,
      );
    }
    return entry;
  }

  /**
   * Record the chain health a system notification reports.
   *
   * @param domain - The domain the notification is for.
   * @param notification - The message from the gateway.
   */
  #handleSystemNotification(
    domain: string,
    notification: ServerNotificationMessage,
  ): void {
    const entry = this.#domains.get(domain);
    if (!entry) {
      return;
    }

    const data = readSystemNotification(notification.data);
    if (!data) {
      log('Ignoring unreadable system notification', {
        domain,
        data: notification.data,
      });
      return;
    }

    for (const chainId of data.chainIds) {
      entry.health.set(chainId, data.status);
    }
    this.#scheduleFlush(domain, entry);
  }

  /**
   * Track whether the socket is connected. Leaving the connected state
   * resets every chain to `unknown`.
   *
   * @param connectionInfo - The connection state from the socket service.
   */
  #handleConnectionStateChange(connectionInfo: WebSocketConnectionInfo): void {
    const connected = connectionInfo.state === WebSocketState.CONNECTED;
    if (connected === this.#connected) {
      return;
    }
    this.#connected = connected;

    for (const [domain, entry] of this.#domains) {
      if (!connected) {
        for (const chainId of entry.health.keys()) {
          entry.health.set(chainId, 'unknown');
        }
      }
      this.#scheduleFlush(domain, entry);
    }
  }

  /**
   * Start the domain's timer unless one is already running. The window is
   * fixed from the first change, so a steady stream of notifications cannot
   * postpone the publication.
   *
   * @param domain - The domain that changed.
   * @param entry - The domain's state.
   */
  #scheduleFlush(domain: string, entry: DomainEntry): void {
    if (entry.timer) {
      return;
    }

    const { jitterMs, debounceMs = this.#debounceMs } = entry.policy;
    const delay =
      debounceMs + jitterMs.min + Math.random() * (jitterMs.max - jitterMs.min);

    if (delay === 0) {
      this.#flush(domain, entry);
      return;
    }

    entry.timer = setTimeout(() => {
      entry.timer = null;
      this.#flush(domain, entry);
    }, delay);
  }

  /**
   * Publish the recommendations that differ from what was last published.
   *
   * @param domain - The domain to publish for.
   * @param entry - The domain's state.
   */
  #flush(domain: string, entry: DomainEntry): void {
    const previous = entry.published;
    const next: DomainSnapshot = {
      connected: this.#connected,
      policy: entry.policy,
      health: new Map(entry.health),
    };
    entry.published = next;

    const changedChainIds = [...next.health]
      .filter(
        ([chainId, health]) =>
          !isSameRecommendation(
            recommend(previous, previous.health.get(chainId) ?? 'unknown'),
            recommend(next, health),
          ),
      )
      .map(([chainId]) => chainId);
    const unreportedChanged = !isSameRecommendation(
      recommend(previous, 'unknown'),
      recommend(next, 'unknown'),
    );

    if (changedChainIds.length === 0 && !unreportedChanged) {
      return;
    }

    log('Delivery changed', { domain, changedChainIds, unreportedChanged });

    this.#messenger.publish('WebSocketHealthService:deliveryChanged', {
      ...describe(domain, next),
      changedChainIds,
      unreportedChanged,
    });
  }
}
