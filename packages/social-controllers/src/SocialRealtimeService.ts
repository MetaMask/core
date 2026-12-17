import { WebSocketState } from '@metamask/core-backend';
import type {
  BackendWebSocketServiceMessenger,
  ServerNotificationMessage,
  WebSocketSubscription,
} from '@metamask/core-backend';

import { realtimeLog } from './logger.js';
import { parseRealtimeFeedItem } from './realtime-feed-item.js';
import type { RealtimeFeedEventData } from './realtime-feed-item.js';

export const SOCIAL_FEED_CHANNELS = {
  all: 'social.v1.feed.all',
  trending: 'social.v1.feed.trending',
} as const;

export type SocialFeedRealtimeScope = keyof typeof SOCIAL_FEED_CHANNELS;

export const SOCIAL_FEED_CHANNEL_TYPE = 'social.v1' as const;

export type SocialFeedEvent = {
  version: 1;
  kind: 'feed-item';
  eventId: string;
  feedItemId: string;
  revision: number;
  occurredAt: string;
  data: RealtimeFeedEventData;
};

export type SocialFeedEventListener = (
  event: SocialFeedEvent,
  scope: SocialFeedRealtimeScope,
) => void;
export type SocialFeedReconnectListener = () => void;

export type SocialRealtimeServiceOptions = {
  messenger: BackendWebSocketServiceMessenger;
  scopes: readonly SocialFeedRealtimeScope[];
  isEnabled?: () => boolean;
};

const normalizeScopes = (
  scopes: readonly SocialFeedRealtimeScope[],
): SocialFeedRealtimeScope[] => {
  const normalized = [...new Set(scopes)];
  if (normalized.length === 0) {
    throw new Error('At least one Social feed scope is required');
  }
  return normalized;
};

const haveSameScopes = (
  left: readonly SocialFeedRealtimeScope[],
  right: readonly SocialFeedRealtimeScope[],
): boolean =>
  left.length === right.length && left.every((scope) => right.includes(scope));

const scopeForChannel = (
  channel: string,
): SocialFeedRealtimeScope | undefined =>
  (Object.entries(SOCIAL_FEED_CHANNELS).find(
    ([, value]) => value === channel,
  )?.[0] as SocialFeedRealtimeScope | undefined) ?? undefined;

/**
 * Narrows a notification entry to a feed-item envelope.
 *
 * The payload itself is not validated — that is what this service deliberately
 * stopped doing. This is only the envelope discriminator: two `typeof` checks
 * and one string comparison, so it costs nothing per message, and it keeps a
 * future event `kind` on this channel from reaching listeners typed as a feed
 * item.
 *
 * @param value - One entry of a server notification's `data`.
 * @returns True when the entry is a feed-item event carrying an object payload.
 */
const isSocialFeedEvent = (value: unknown): value is SocialFeedEvent => {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const { kind, data } = value as { kind?: unknown; data?: unknown };
  return kind === 'feed-item' && typeof data === 'object' && data !== null;
};

/**
 * Maps one notification entry to a feed event, or drops it.
 *
 * `parseRealtimeFeedItem` reads a raw hydrated position without checking its
 * shape, so a payload the backend mis-sends throws here rather than rejecting
 * cleanly. Catching keeps one bad item from discarding the rest of its batch
 * and from escaping into the WebSocket message handler, which swallows errors
 * without a trace.
 *
 * @param value - One entry of a server notification's `data`.
 * @returns The feed event, or `undefined` when the entry cannot be used.
 */
const parseSocialFeedEvent = (value: unknown): SocialFeedEvent | undefined => {
  if (!isSocialFeedEvent(value)) {
    return undefined;
  }

  try {
    return {
      ...value,
      data: parseRealtimeFeedItem(value.data),
    };
  } catch (error) {
    realtimeLog('Dropped a malformed Social feed event', error);
    return undefined;
  }
};

const parseSocialFeedEvents = (data: unknown): SocialFeedEvent[] => {
  const entries = Array.isArray(data) ? data : [data];

  return entries.flatMap((entry) => parseSocialFeedEvent(entry) ?? []);
};

/**
 * Social realtime subscription service built on the shared backend WebSocket.
 *
 * Clients explicitly select one or more global feed scopes. Additional Social
 * channels can be added here without creating another WebSocket connection.
 */
export class SocialRealtimeService {
  readonly name = 'SocialRealtimeService' as const;

  readonly #messenger: BackendWebSocketServiceMessenger;

  readonly #listeners = new Set<SocialFeedEventListener>();

  readonly #reconnectListeners = new Set<SocialFeedReconnectListener>();

  readonly #isEnabled: () => boolean;

  #scopes: SocialFeedRealtimeScope[];

  #scopeUpdatePromise: Promise<void> | undefined;

  #active = false;

  #subscription: WebSocketSubscription | undefined;

  #subscriptionToken: symbol | undefined;

  #subscriptionPromise: Promise<void> | undefined;

  readonly #pendingUnsubscriptions = new Set<WebSocketSubscription>();

  #connectionVersion = 0;

  #wasDisconnected = false;

  constructor({
    messenger,
    scopes,
    isEnabled = (): boolean => true,
  }: SocialRealtimeServiceOptions) {
    this.#messenger = messenger;
    this.#scopes = normalizeScopes(scopes);
    this.#isEnabled = isEnabled;

    this.#messenger.subscribe(
      'BackendWebSocketService:connectionStateChanged',
      ({ state }: { state: WebSocketState }): void => {
        if (state === WebSocketState.DISCONNECTED) {
          this.#connectionVersion += 1;
          this.#subscription = undefined;
          this.#subscriptionToken = undefined;
          this.#wasDisconnected = true;
        }

        if (state === WebSocketState.CONNECTED && this.#active) {
          const isReconnect = this.#wasDisconnected;
          this.#wasDisconnected = false;
          // eslint-disable-next-line no-void
          void this.#subscribeToFeed()
            .then(() => {
              if (isReconnect) {
                this.#reconnectListeners.forEach((listener) => listener());
              }
            })
            .catch(() => undefined);
        }
      },
    );
  }

  addListener(listener: SocialFeedEventListener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  addReconnectListener(listener: SocialFeedReconnectListener): () => void {
    this.#reconnectListeners.add(listener);
    return () => this.#reconnectListeners.delete(listener);
  }

  async setScopes(scopes: readonly SocialFeedRealtimeScope[]): Promise<void> {
    const normalizedScopes = normalizeScopes(scopes);

    const scopeUpdate = this.#scopeUpdatePromise
      ? this.#scopeUpdatePromise
          .catch(() => undefined)
          .then(() => this.#applyScopes(normalizedScopes))
      : this.#applyScopes(normalizedScopes);
    this.#scopeUpdatePromise = scopeUpdate;

    try {
      await scopeUpdate;
    } finally {
      if (this.#scopeUpdatePromise === scopeUpdate) {
        this.#scopeUpdatePromise = Promise.resolve();
      }
    }
  }

  async #applyScopes(
    normalizedScopes: SocialFeedRealtimeScope[],
  ): Promise<void> {
    if (!this.#active) {
      this.#scopes = normalizedScopes;
      return;
    }

    if (this.#subscription && haveSameScopes(this.#scopes, normalizedScopes)) {
      return;
    }

    const previousScopes = this.#scopes;
    const connectionVersion = this.#connectionVersion;
    this.#scopes = normalizedScopes;

    try {
      await this.#resubscribeToFeed();
    } catch (error) {
      if (
        this.#active &&
        this.#connectionVersion === connectionVersion &&
        this.#subscription
      ) {
        this.#scopes = previousScopes;
      }
      throw error;
    }
  }

  async setActive(active: boolean): Promise<void> {
    this.#active = active && this.#isEnabled();

    if (!this.#active) {
      await this.#unsubscribeFromFeed();
      return;
    }

    await this.#retryPendingUnsubscriptions();
    await this.#subscribeToFeed();
  }

  async #subscribeToFeed(): Promise<void> {
    if (!this.#active || this.#subscription) {
      return;
    }

    while (this.#subscriptionPromise) {
      await this.#subscriptionPromise;

      if (!this.#active || this.#subscription) {
        return;
      }
    }

    const subscriptionPromise = Promise.resolve().then(
      async (): Promise<void> => {
        await this.#messenger.call('BackendWebSocketService:connect');

        const subscriptionToken = Symbol('social-feed-subscription');

        // Each service needs its own callback and subscription lifecycle.
        const subscription = await this.#messenger.call(
          'BackendWebSocketService:subscribe',
          {
            channels: this.#scopes.map((scope) => SOCIAL_FEED_CHANNELS[scope]),
            channelType: SOCIAL_FEED_CHANNEL_TYPE,
            callback: (notification: ServerNotificationMessage) => {
              if (this.#subscriptionToken !== subscriptionToken) {
                return;
              }
              this.#handleNotification(notification);
            },
          },
        );

        if (!this.#active) {
          await subscription.unsubscribe();
          return;
        }

        this.#subscription = subscription;
        this.#subscriptionToken = subscriptionToken;
      },
    );
    this.#subscriptionPromise = subscriptionPromise;

    try {
      await subscriptionPromise;
    } finally {
      this.#subscriptionPromise = undefined;
    }
  }

  async #resubscribeToFeed(): Promise<void> {
    while (this.#subscriptionPromise) {
      await this.#subscriptionPromise;
    }

    await this.#retryPendingUnsubscriptions();

    const existingSubscription = this.#subscription;
    const existingSubscriptionToken = this.#subscriptionToken;
    const connectionVersion = this.#connectionVersion;
    this.#subscription = undefined;

    try {
      await this.#subscribeToFeed();
    } catch (error) {
      if (this.#active && this.#connectionVersion === connectionVersion) {
        this.#subscription = existingSubscription;
        this.#subscriptionToken = existingSubscriptionToken;
      } else {
        this.#subscription = undefined;
        this.#subscriptionToken = undefined;

        if (existingSubscription) {
          try {
            await existingSubscription.unsubscribe();
          } catch {
            this.#pendingUnsubscriptions.add(existingSubscription);
          }
        }
      }
      throw error;
    }

    const replacementSubscription = this.#subscription as
      | WebSocketSubscription
      | undefined;
    // The backend answers a repeat subscribe to the same channels with the same
    // subscription id. Unsubscribing the old handle would end the replacement.
    if (
      existingSubscription &&
      existingSubscription !== this.#subscription &&
      existingSubscription.subscriptionId !==
        replacementSubscription?.subscriptionId
    ) {
      try {
        await existingSubscription.unsubscribe();
      } catch (error) {
        if (this.#active && this.#connectionVersion === connectionVersion) {
          this.#subscription = existingSubscription;
          this.#subscriptionToken = existingSubscriptionToken;
        } else {
          this.#subscription = undefined;
          this.#subscriptionToken = undefined;
          this.#pendingUnsubscriptions.add(existingSubscription);
        }

        if (replacementSubscription) {
          try {
            await replacementSubscription.unsubscribe();
          } catch {
            this.#pendingUnsubscriptions.add(replacementSubscription);
          }
        }

        throw error;
      }
    }
  }

  async #unsubscribeFromFeed(): Promise<void> {
    const subscription = this.#subscription;
    this.#subscription = undefined;
    this.#subscriptionToken = undefined;

    try {
      if (subscription) {
        await subscription.unsubscribe();
      }
    } finally {
      await this.#retryPendingUnsubscriptions();
    }
  }

  async #retryPendingUnsubscriptions(): Promise<void> {
    for (const subscription of this.#pendingUnsubscriptions) {
      try {
        await subscription.unsubscribe();
        this.#pendingUnsubscriptions.delete(subscription);
      } catch {
        // Keep the subscription queued for a later cleanup attempt.
      }
    }
  }

  #handleNotification(notification: ServerNotificationMessage): void {
    const scope = scopeForChannel(notification.channel);
    if (!scope || !this.#scopes.includes(scope)) {
      return;
    }

    parseSocialFeedEvents(notification.data).forEach((event) => {
      this.#listeners.forEach((listener) => listener(event, scope));
    });
  }
}
