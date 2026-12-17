import type { AnalyticsControllerGetStateAction } from '@metamask/analytics-controller';
import type {
  AuthenticatedUserStorageInvalidateQueriesAction,
  AuthenticatedUserStorageServiceGetNotificationPreferencesAction,
  AuthenticatedUserStorageServicePutNotificationPreferencesAction,
  NotificationPreferences,
  PerpsPreference,
  SocialAIPreference,
} from '@metamask/authenticated-user-storage';
import {
  DEFAULT_AGENTIC_CLI_PREFERENCES,
  DEFAULT_PRICE_ALERT_PREFERENCES,
} from '@metamask/authenticated-user-storage';
import type {
  ControllerGetStateAction,
  ControllerStateChangeEvent,
  StateMetadata,
} from '@metamask/base-controller';
import { BaseController } from '@metamask/base-controller';
import {
  isValidHexAddress,
  toChecksumHexAddress,
} from '@metamask/controller-utils';
import type {
  KeyringControllerStateChangeEvent,
  KeyringControllerGetStateAction,
  KeyringControllerLockEvent,
  KeyringControllerUnlockEvent,
  KeyringControllerState,
} from '@metamask/keyring-controller';
import type { Messenger } from '@metamask/messenger';
import type { AuthenticationController } from '@metamask/profile-sync-controller';
import { assert } from '@metamask/type-utils';
import { debounce } from 'lodash-es';
import log from 'loglevel';

import type {
  NotificationServicesPushControllerStateChangeEvent,
  NotificationServicesPushControllerOnNewNotificationEvent,
} from '../NotificationServicesPushController/index.js';
import type { NotificationServicesPushControllerMethodActions } from '../NotificationServicesPushController/NotificationServicesPushController-method-action-types.js';
import { TRIGGER_TYPES } from './constants/notification-schema.js';
import type { NormalisedAPINotification } from './index.js';
import type { NotificationServicesControllerMethodActions } from './NotificationServicesController-method-action-types.js';
import {
  processAndFilterNotifications,
  safeProcessNotification,
} from './processors/process-notifications.js';
import type { ENV } from './services/api-notifications.js';
import {
  getAPINotifications,
  getNotificationsApiConfigCached,
  markNotificationsAsRead,
  updateOnChainNotifications,
} from './services/api-notifications.js';
import { getFeatureAnnouncementNotifications } from './services/feature-announcements.js';
import type { PerpNotificationsServiceCreatePerpOrderNotificationAction } from './services/perp-notifications-method-action-types.js';
import type {
  INotification,
  MarkAsReadNotificationsParam,
} from './types/notification/notification.js';
import type { OrderInput } from './types/perps/index.js';

// Unique name for the controller
const controllerName = 'NotificationServicesController';

export const ACCOUNTS_UPDATE_DEBOUNCE_TIME_MS = 1000;

/**
 * State shape for NotificationServicesController
 */
export type NotificationServicesControllerState = {
  /**
   * We store and manage accounts that have been seen/visited through the
   * account subscription. This allows us to track and add notifications for new accounts and not previous accounts added.
   */
  subscriptionAccountsSeen: string[];

  /**
   * Flag that indicates if the metamask notifications feature has been seen
   */
  isMetamaskNotificationsFeatureSeen: boolean;

  /**
   * Flag that indicates if the metamask notifications are enabled
   */
  isNotificationServicesEnabled: boolean;

  /**
   * Flag that indicates if the feature announcements are enabled
   *
   * @deprecated Feature announcements follow marketing consent: they are the
   * AUS `marketing.inAppNotificationsEnabled` preference, seeded from
   * `AnalyticsController` consent. Nothing in this controller reads this flag,
   * and it will be removed.
   */
  isFeatureAnnouncementsEnabled: boolean;

  /**
   * List of metamask notifications
   */
  metamaskNotificationsList: INotification[];

  /**
   * List of read metamask notifications
   */
  metamaskNotificationsReadList: string[];
  /**
   * Flag that indicates that the creating notifications is in progress
   */
  isUpdatingMetamaskNotifications: boolean;
  /**
   * Flag that indicates that the fetching notifications is in progress
   * This is used to show a loading spinner in the UI
   * when fetching notifications
   */
  isFetchingMetamaskNotifications: boolean;
  /**
   * Flag that indicates that the updating notifications for a specific address is in progress
   */
  isUpdatingMetamaskNotificationsAccount: string[];
  /**
   * Flag that indicates that the checking accounts presence is in progress
   */
  isCheckingAccountsPresence: boolean;
};

const metadata: StateMetadata<NotificationServicesControllerState> = {
  subscriptionAccountsSeen: {
    includeInStateLogs: true,
    persist: true,
    includeInDebugSnapshot: true,
    usedInUi: true,
  },

  isMetamaskNotificationsFeatureSeen: {
    includeInStateLogs: true,
    persist: true,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  isNotificationServicesEnabled: {
    includeInStateLogs: true,
    persist: true,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  isFeatureAnnouncementsEnabled: {
    includeInStateLogs: true,
    persist: true,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  metamaskNotificationsList: {
    includeInStateLogs: true,
    persist: true,
    includeInDebugSnapshot: true,
    usedInUi: true,
  },
  metamaskNotificationsReadList: {
    includeInStateLogs: false,
    persist: true,
    includeInDebugSnapshot: true,
    usedInUi: true,
  },
  isUpdatingMetamaskNotifications: {
    includeInStateLogs: false,
    persist: false,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  isFetchingMetamaskNotifications: {
    includeInStateLogs: false,
    persist: false,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  isUpdatingMetamaskNotificationsAccount: {
    includeInStateLogs: false,
    persist: false,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  isCheckingAccountsPresence: {
    includeInStateLogs: false,
    persist: false,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
};
export const defaultState: NotificationServicesControllerState = {
  subscriptionAccountsSeen: [],
  isMetamaskNotificationsFeatureSeen: false,
  isNotificationServicesEnabled: false,
  isFeatureAnnouncementsEnabled: false,
  metamaskNotificationsList: [],
  metamaskNotificationsReadList: [],
  isUpdatingMetamaskNotifications: false,
  isFetchingMetamaskNotifications: false,
  isUpdatingMetamaskNotificationsAccount: [],
  isCheckingAccountsPresence: false,
};

export type NotificationServicesControllerEnableNotificationsOptions = {
  /**
   * @deprecated Ignored. Marketing notifications are seeded from
   * `AnalyticsController` marketing consent. This option will be removed.
   */
  hasMarketingConsent?: boolean;
  /**
   * @deprecated Ignored. Marketing in-app notifications (feature
   * announcements) are seeded from `AnalyticsController` marketing consent.
   * This option will be removed.
   */
  productAnnouncementEnabled?: boolean;
  /**
   * Whether to attempt FCM/device push registration after notification
   * preferences are initialized or refreshed. This does not request OS push
   * permission.
   *
   * @default true
   */
  registerPushNotifications?: boolean;
};

export type NotificationServicesControllerCreateOnChainTriggersOptions =
  NotificationServicesControllerEnableNotificationsOptions;

export type NotificationServicesControllerEnableMetamaskNotificationsOptions =
  NotificationServicesControllerEnableNotificationsOptions;

const locallyPersistedNotificationTypes = new Set<TRIGGER_TYPES>([
  TRIGGER_TYPES.SNAP,
]);

/**
 * Hardcoded default Perps notification preferences. Applied when notification
 * preferences are initialized for the first time.
 */
export const DEFAULT_PERPS_PREFERENCES: PerpsPreference = {
  inAppNotificationsEnabled: true,
  pushNotificationsEnabled: true,
};

/**
 * Hardcoded default Social AI notification preferences. Applied when
 * notification preferences are initialized for the first time.
 */
export const DEFAULT_SOCIAL_AI_PREFERENCES: Required<SocialAIPreference> = {
  inAppNotificationsEnabled: true,
  pushNotificationsEnabled: true,
  txAmountLimit: 500,
  mutedTraderProfileIds: [],
};

export {
  DEFAULT_AGENTIC_CLI_PREFERENCES,
  DEFAULT_PRICE_ALERT_PREFERENCES,
} from '@metamask/authenticated-user-storage';

/**
 * Returns the subset of `accounts` that has a wallet-activity subscription in
 * the Trigger API, which is the source of truth for the per-address enabled bit.
 *
 * The address universe is always supplied by the caller from the keyring, so the
 * result cannot contain an address this installation does not hold.
 *
 * @param bearerToken - JWT used to query the Trigger API.
 * @param accounts - The keyring accounts to check.
 * @param env - The environment to use for the Trigger API call.
 * @returns The enabled addresses, as returned by the Trigger API, or `null` if
 * the Trigger API could not be read.
 */
const getEnabledAccounts = async (
  bearerToken: string,
  accounts: string[],
  env: ENV,
): Promise<string[] | null> => {
  const triggerConfig = await getNotificationsApiConfigCached(
    bearerToken,
    accounts,
    env,
  );

  if (triggerConfig === null) {
    return null;
  }

  return triggerConfig
    .filter((addressConfig) => Boolean(addressConfig.enabled))
    .map((addressConfig) => addressConfig.address);
};

/**
 * Builds a fresh `NotificationPreferences` blob using hardcoded defaults for
 * Perps, Social AI, and Agentic CLI and the user's marketing consent.
 *
 * `walletActivity` is written only because the blob schema requires the field;
 * nothing reads it back. Both channels are always on, and subscriptions are
 * held per address by the Trigger API rather than here — addresses are scoped
 * to a keyring, but this blob is keyed by canonical profile ID, which pairing
 * shares across every SRP belonging to the same user.
 *
 * @param hasMarketingConsent - Whether the user consents to marketing. Both
 * marketing channels (push, and in-app feature announcements) follow it.
 * @returns A complete `NotificationPreferences` object.
 */
const buildFreshPreferences = (
  hasMarketingConsent: boolean,
): NotificationPreferences => ({
  walletActivity: {
    inAppNotificationsEnabled: true,
    pushNotificationsEnabled: true,
    accounts: [],
  },
  marketing: {
    inAppNotificationsEnabled: hasMarketingConsent,
    pushNotificationsEnabled: hasMarketingConsent,
  },
  perps: { ...DEFAULT_PERPS_PREFERENCES },
  socialAI: { ...DEFAULT_SOCIAL_AI_PREFERENCES },
  agenticCli: { ...DEFAULT_AGENTIC_CLI_PREFERENCES },
  priceAlerts: { ...DEFAULT_PRICE_ALERT_PREFERENCES },
});

const MESSENGER_EXPOSED_METHODS = [
  'init',
  'enablePushNotifications',
  'disablePushNotifications',
  'checkAccountsPresence',
  'setFeatureAnnouncementsEnabled',
  'createOnChainTriggers',
  'enableMetamaskNotifications',
  'disableNotificationServices',
  'disableAccounts',
  'enableAccounts',
  'fetchAndUpdateMetamaskNotifications',
  'getNotificationsByType',
  'deleteNotificationById',
  'deleteNotificationsById',
  'markMetamaskNotificationsAsRead',
  'updateMetamaskNotificationsList',
  'sendPerpPlaceOrderNotification',
  'updateNotificationPreferences',
  'resetState',
] as const;

export type NotificationServicesControllerGetStateAction =
  ControllerGetStateAction<
    typeof controllerName,
    NotificationServicesControllerState
  >;

// Messenger Actions
export type Actions =
  | NotificationServicesControllerGetStateAction
  | NotificationServicesControllerMethodActions;

// Allowed Actions
type AllowedActions =
  // Keyring Controller Requests
  | KeyringControllerGetStateAction
  // Auth Controller Requests
  | AuthenticationController.AuthenticationControllerGetBearerTokenAction
  | AuthenticationController.AuthenticationControllerIsSignedInAction
  | AuthenticationController.AuthenticationControllerPerformSignInAction
  // Authenticated User Storage Requests
  | AuthenticatedUserStorageInvalidateQueriesAction
  | AuthenticatedUserStorageServiceGetNotificationPreferencesAction
  | AuthenticatedUserStorageServicePutNotificationPreferencesAction
  // Analytics Controller Requests
  | AnalyticsControllerGetStateAction
  // Push Notifications Controller Requests
  | NotificationServicesPushControllerMethodActions
  // Perp Notifications Service Requests
  | PerpNotificationsServiceCreatePerpOrderNotificationAction;

// Events
export type NotificationServicesControllerStateChangeEvent =
  ControllerStateChangeEvent<
    typeof controllerName,
    NotificationServicesControllerState
  >;

export type NotificationListUpdatedEvent = {
  type: `${typeof controllerName}:notificationsListUpdated`;
  payload: [INotification[]];
};

export type MarkNotificationsAsReadEvent = {
  type: `${typeof controllerName}:markNotificationsAsRead`;
  payload: [INotification[]];
};

// Events
export type Events =
  | NotificationServicesControllerStateChangeEvent
  | NotificationListUpdatedEvent
  | MarkNotificationsAsReadEvent;

// Allowed Events
type AllowedEvents =
  // Keyring Events
  | KeyringControllerStateChangeEvent
  | KeyringControllerLockEvent
  | KeyringControllerUnlockEvent
  // Push Notification Events
  | NotificationServicesPushControllerOnNewNotificationEvent
  | NotificationServicesPushControllerStateChangeEvent;

// Type for the messenger of NotificationServicesController
export type NotificationServicesControllerMessenger = Messenger<
  typeof controllerName,
  Actions | AllowedActions,
  Events | AllowedEvents
>;

/**
 * The `code` of {@link MarketingConsentRequiredError}.
 */
export const MARKETING_CONSENT_REQUIRED_ERROR_CODE =
  'MARKETING_CONSENT_REQUIRED';

/**
 * Thrown when marketing notifications are turned on without marketing
 * consent. Ask the user for consent first, then retry. Match on `code`.
 */
export class MarketingConsentRequiredError extends Error {
  readonly code = MARKETING_CONSENT_REQUIRED_ERROR_CODE;

  constructor() {
    super('Marketing notifications require marketing consent');
    this.name = 'MarketingConsentRequiredError';
  }
}

/**
 * A change to notification preferences: any sections, and any fields within a
 * section. Fields left out keep their stored value. Arrays and maps are
 * replaced whole.
 */
export type NotificationPreferencesUpdate = {
  [Section in keyof NotificationPreferences]?: Partial<
    NotificationPreferences[Section]
  >;
};

/**
 * Applies an update over stored preferences. Sections and fields the update
 * leaves out keep their stored value, and fields set to `undefined` are
 * ignored, so a field can never be reset by leaving it out.
 *
 * @param storedPreferences - The preferences stored in AUS.
 * @param update - The sections and fields the caller sent.
 * @returns The preferences to write.
 */
const mergeNotificationPreferences = (
  storedPreferences: NotificationPreferences,
  update: NotificationPreferencesUpdate,
): NotificationPreferences => {
  const preferences = { ...storedPreferences };
  for (const [section, requestedFields] of Object.entries(update)) {
    const changes = Object.fromEntries(
      Object.entries(requestedFields ?? {}).filter(
        ([, value]) => value !== undefined,
      ),
    );
    Object.assign(preferences, {
      [section]: {
        ...storedPreferences[section as keyof NotificationPreferences],
        ...changes,
      },
    });
  }
  return preferences;
};

type FeatureAnnouncementEnv = {
  spaceId: string;
  accessToken: string;
  platform: 'extension' | 'mobile';
  platformVersion?: string;
};

/**
 * Controller that enables wallet notifications and feature announcements
 */
export class NotificationServicesController extends BaseController<
  typeof controllerName,
  NotificationServicesControllerState,
  NotificationServicesControllerMessenger
> {
  readonly #keyringController = {
    isUnlocked: false,

    setupLockedStateSubscriptions: (onUnlock: () => Promise<void>): void => {
      const { isUnlocked } = this.messenger.call('KeyringController:getState');
      this.#keyringController.isUnlocked = isUnlocked;

      this.messenger.subscribe('KeyringController:unlock', (): void => {
        this.#keyringController.isUnlocked = true;
        // messaging system cannot await promises
        // we don't need to wait for a result on this.
        // eslint-disable-next-line @typescript-eslint/no-floating-promises
        onUnlock();
      });

      this.messenger.subscribe('KeyringController:lock', (): void => {
        this.#keyringController.isUnlocked = false;
      });
    },
  };

  readonly #auth = {
    getBearerToken: async (): Promise<string | null> => {
      return await this.messenger.call(
        'AuthenticationController:getBearerToken',
      );
    },
    isSignedIn: (): boolean => {
      return this.messenger.call('AuthenticationController:isSignedIn');
    },
    signIn: async (): Promise<string[]> => {
      return await this.messenger.call(
        'AuthenticationController:performSignIn',
      );
    },
  };

  // Invalidate setup that is awaiting auth, preferences or triggers when the
  // user disables notifications or resets the wallet.
  #activationGeneration = 0;

  readonly #pushNotifications = {
    // Flag to check is notifications have been setup when the browser/extension is initialized.
    // We want to re-initialize push notifications when the browser/extension is refreshed
    // To ensure we subscribe to the most up-to-date notifications
    isSetup: false,

    subscribeToPushNotifications: async (): Promise<void> => {
      await this.messenger.call(
        'NotificationServicesPushController:subscribeToPushNotifications',
      );
    },
    enablePushNotifications: async (addresses: string[]): Promise<void> => {
      try {
        await this.messenger.call(
          'NotificationServicesPushController:enablePushNotifications',
          addresses,
        );
      } catch {
        // Do nothing, failing silently.
      }
    },
    addPushNotificationLinks: async (addresses: string[]): Promise<void> => {
      try {
        await this.messenger.call(
          'NotificationServicesPushController:addPushNotificationLinks',
          addresses,
        );
      } catch {
        // Do nothing, failing silently.
      }
    },
    disablePushNotifications: async (): Promise<void> => {
      try {
        await this.messenger.call(
          'NotificationServicesPushController:disablePushNotifications',
        );
      } catch {
        // Do nothing, failing silently.
      }
    },
    deletePushNotificationLinks: async (addresses: string[]): Promise<void> => {
      try {
        await this.messenger.call(
          'NotificationServicesPushController:deletePushNotificationLinks',
          addresses,
        );
      } catch {
        // Do nothing, failing silently.
      }
    },
    subscribe: (): void => {
      // Coalesce pushes: at most one fetch in-flight, one queued.
      // Re-fetch after completion because the new row may not be visible yet when the push arrives.
      let pushFetchInFlight = false;
      let pendingPushRefetch = false;

      const fetchOnPush = async (): Promise<void> => {
        pushFetchInFlight = true;
        try {
          await this.fetchAndUpdateMetamaskNotifications();
        } finally {
          pushFetchInFlight = false;
          if (pendingPushRefetch) {
            pendingPushRefetch = false;
            // eslint-disable-next-line @typescript-eslint/no-floating-promises
            fetchOnPush();
          }
        }
      };

      this.messenger.subscribe(
        'NotificationServicesPushController:onNewNotifications',
        (): void => {
          if (pushFetchInFlight) {
            pendingPushRefetch = true;
            return;
          }
          // eslint-disable-next-line @typescript-eslint/no-floating-promises
          fetchOnPush();
        },
      );

      this.messenger.subscribe(
        'NotificationServicesPushController:stateChange',
        (pushState): void => {
          // A resolved enable call can be a no-op (e.g. no OS permission).
          // Only a completed registration should suppress retries on unlock.
          if (!pushState.isUpdatingFCMToken) {
            this.#pushNotifications.isSetup = Boolean(
              pushState.isPushEnabled && pushState.fcmToken,
            );
          }
        },
      );
    },
    initializePushNotifications: async (): Promise<void> => {
      if (!this.state.isNotificationServicesEnabled) {
        return;
      }
      if (this.#pushNotifications.isSetup) {
        return;
      }

      // If wallet is unlocked, we can create a fresh push subscription
      // Otherwise we can subscribe to original subscription
      try {
        if (!this.#keyringController.isUnlocked) {
          throw new Error('Keyring is locked');
        }
        await this.enablePushNotifications();
      } catch {
        await this.#pushNotifications
          .subscribeToPushNotifications()
          .catch(() => {
            // do nothing
          });
      }
    },
  };

  readonly #accounts = {
    // Flag to ensure we only setup once
    isNotificationAccountsSetup: false,

    getNotificationAccounts: (): string[] | null => {
      const { keyrings } = this.messenger.call('KeyringController:getState');
      const keyringAccounts = [
        ...new Set(
          keyrings
            .flatMap((keyring) => keyring.accounts)
            .map((address) => {
              try {
                return toChecksumHexAddress(address);
              } catch {
                return null;
              }
            })
            .filter(
              (address): address is string =>
                address !== null && isValidHexAddress(address),
            ),
        ),
      ];
      return keyringAccounts.length > 0 ? keyringAccounts : null;
    },

    /**
     * Used to get list of addresses from keyring (wallet addresses)
     *
     * @returns addresses removed, added, and latest list of addresses
     */
    listAccounts: (): {
      accountsAdded: string[];
      accountsRemoved: string[];
      accounts: string[];
    } => {
      // Get previous and current account sets
      const nonChecksumAccounts = this.#accounts.getNotificationAccounts();
      if (!nonChecksumAccounts) {
        return {
          accountsAdded: [],
          accountsRemoved: [],
          accounts: [],
        };
      }

      const accounts = nonChecksumAccounts
        .map((address) => toChecksumHexAddress(address))
        .filter((address) => isValidHexAddress(address));
      const currentAccountsSet = new Set(accounts);
      const prevAccountsSet = new Set(this.state.subscriptionAccountsSeen);

      // Invalid value you cannot have zero accounts
      // Only occurs when the Accounts controller is initializing.
      if (accounts.length === 0) {
        return {
          accountsAdded: [],
          accountsRemoved: [],
          accounts: [],
        };
      }

      // Calculate added and removed addresses
      const accountsAdded = accounts.filter(
        (account) => !prevAccountsSet.has(account),
      );
      const accountsRemoved = [...prevAccountsSet.values()].filter(
        (account) => !currentAccountsSet.has(account),
      );

      // Update accounts seen
      this.update((state) => {
        state.subscriptionAccountsSeen = [...currentAccountsSet];
      });

      return {
        accountsAdded,
        accountsRemoved,
        accounts,
      };
    },

    /**
     * Initializes the cache/previous list. This is handy so we have an accurate in-mem state of the previous list of accounts.
     */
    initialize: (): void => {
      if (
        this.#keyringController.isUnlocked &&
        !this.#accounts.isNotificationAccountsSetup
      ) {
        this.#accounts.listAccounts();
        this.#accounts.isNotificationAccountsSetup = true;
      }
    },

    /**
     * Subscription to any state change in the keyring controller (aka wallet accounts).
     * We can call the `listAccounts` defined above to find out about any accounts added, removed
     * And call effects to subscribe/unsubscribe to notifications.
     */
    subscribe: (): void => {
      const debouncedUpdateAccountNotifications = debounce(
        async (
          totalAccounts?: number,
          prevTotalAccounts?: number,
        ): Promise<void> => {
          const hasTotalAccountsChanged = totalAccounts !== prevTotalAccounts;
          if (
            !this.state.isNotificationServicesEnabled ||
            !hasTotalAccountsChanged
          ) {
            return;
          }

          const { accountsAdded, accountsRemoved } =
            this.#accounts.listAccounts();

          const promises: Promise<unknown>[] = [];
          if (accountsAdded.length > 0) {
            promises.push(this.enableAccounts(accountsAdded));
            // The push link covers every notification source for an address,
            // so it follows account ownership rather than the wallet-activity toggle.
            promises.push(
              this.#pushNotifications.addPushNotificationLinks(accountsAdded),
            );
          }
          if (accountsRemoved.length > 0) {
            promises.push(this.disableAccounts(accountsRemoved));
            promises.push(
              this.#pushNotifications.deletePushNotificationLinks(
                accountsRemoved,
              ),
            );
          }
          await Promise.allSettled(promises);
        },
        ACCOUNTS_UPDATE_DEBOUNCE_TIME_MS,
      );

      this.messenger.subscribe(
        'KeyringController:stateChange',
        // Using void return for async callback - result is intentionally ignored
        // eslint-disable-next-line @typescript-eslint/no-misused-promises
        debouncedUpdateAccountNotifications,
        (state: KeyringControllerState): number => {
          return (
            state?.keyrings?.flatMap?.((keyring) => keyring.accounts)?.length ??
            0
          );
        },
      );
    },
  };

  readonly #locale: () => string;

  readonly #featureAnnouncementEnv: FeatureAnnouncementEnv;

  /**
   * The last queued preferences update. Updates run one at a time so each
   * one merges over the result of the one before.
   */
  #preferencesUpdate: Promise<unknown> = Promise.resolve();

  /**
   * Preferences updates queued and not finished yet.
   */
  #queuedPreferencesUpdates = 0;

  /**
   * Whether a queued update has written preferences since they were last
   * re-read.
   */
  #preferencesWrittenSinceRefresh = false;

  readonly #env: ENV;

  /**
   * Creates a NotificationServicesController instance.
   *
   * @param args - The arguments to this function.
   * @param args.messenger - Messenger used to communicate with BaseV2 controller.
   * @param args.state - Initial state to set on this controller.
   * @param args.env - environment variables for a given controller.
   * @param args.env.featureAnnouncements - env variables for feature announcements.
   * @param args.env.locale - users locale for better dynamic server notifications
   * @param args.env.env - the environment to use for the controller
   */
  constructor({
    messenger,
    state,
    env,
  }: {
    messenger: NotificationServicesControllerMessenger;
    state?: Partial<NotificationServicesControllerState>;
    env: {
      featureAnnouncements: FeatureAnnouncementEnv;
      locale?: () => string;
      env?: ENV;
    };
  }) {
    super({
      messenger,
      metadata,
      name: controllerName,
      state: { ...defaultState, ...state },
    });

    this.#featureAnnouncementEnv = env.featureAnnouncements;
    this.#locale = env.locale ?? ((): string => 'en');
    this.#env = env.env ?? 'prd';

    this.messenger.registerMethodActionHandlers(
      this,
      MESSENGER_EXPOSED_METHODS,
    );

    this.#clearLoadingStates();
  }

  init(): void {
    this.#keyringController.setupLockedStateSubscriptions(
      async (): Promise<void> => {
        this.#accounts.initialize();
        await this.#pushNotifications.initializePushNotifications();
      },
    );

    this.#accounts.initialize();
    // eslint-disable-next-line @typescript-eslint/no-floating-promises
    this.#pushNotifications.initializePushNotifications();
    this.#accounts.subscribe();
    this.#pushNotifications.subscribe();
  }

  #clearLoadingStates(): void {
    this.update((state) => {
      state.isUpdatingMetamaskNotifications = false;
      state.isCheckingAccountsPresence = false;
      state.isFetchingMetamaskNotifications = false;
      state.isUpdatingMetamaskNotificationsAccount = [];
    });
  }

  #assertAuthEnabled(): void {
    if (!this.#auth.isSignedIn()) {
      this.update((state) => {
        state.isNotificationServicesEnabled = false;
      });
      throw new Error('User is not signed in.');
    }
  }

  async #enableAuth(): Promise<void> {
    const isSignedIn = this.#auth.isSignedIn();
    if (!isSignedIn) {
      await this.#auth.signIn();
    }
  }

  async #getBearerToken(): Promise<{ bearerToken: string }> {
    this.#assertAuthEnabled();

    const bearerToken = await this.#auth.getBearerToken();

    if (!bearerToken) {
      throw new Error('Missing BearerToken');
    }

    return { bearerToken };
  }

  /**
   * Registers this device for push notifications on the given addresses.
   *
   * Always register the device token, including when no addresses are enabled.
   * The links API rejects an empty list without removing the token.
   *
   * @param addresses - The addresses to receive push notifications for.
   */
  async #registerPushNotifications(addresses: string[]): Promise<void> {
    await this.#pushNotifications.enablePushNotifications(addresses);
  }

  /**
   * Sets the state of notification creation process.
   *
   * This method updates the `isUpdatingMetamaskNotifications` state, which can be used to indicate
   * whether the notification creation process is currently active or not. This is useful
   * for UI elements that need to reflect the state of ongoing operations, such as loading
   * indicators or disabled buttons during processing.
   *
   * @param isUpdatingMetamaskNotifications - A boolean value representing the new state of the notification creation process.
   */
  #setIsUpdatingMetamaskNotifications(
    isUpdatingMetamaskNotifications: boolean,
  ): void {
    this.update((state) => {
      state.isUpdatingMetamaskNotifications = isUpdatingMetamaskNotifications;
    });
  }

  /**
   * Updates the state to indicate whether fetching of MetaMask notifications is in progress.
   *
   * This method is used to set the `isFetchingMetamaskNotifications` state, which can be utilized
   * to show or hide loading indicators in the UI when notifications are being fetched.
   *
   * @param isFetchingMetamaskNotifications - A boolean value representing the fetching state.
   */
  #setIsFetchingMetamaskNotifications(
    isFetchingMetamaskNotifications: boolean,
  ): void {
    this.update((state) => {
      state.isFetchingMetamaskNotifications = isFetchingMetamaskNotifications;
    });
  }

  /**
   * Updates the state to indicate that the checking of accounts presence is in progress.
   *
   * This method modifies the `isCheckingAccountsPresence` state, which can be used to manage UI elements
   * that depend on the status of account presence checks, such as displaying loading indicators or disabling
   * buttons while the check is ongoing.
   *
   * @param isCheckingAccountsPresence - A boolean value indicating whether the account presence check is currently active.
   */
  #setIsCheckingAccountsPresence(isCheckingAccountsPresence: boolean): void {
    this.update((state) => {
      state.isCheckingAccountsPresence = isCheckingAccountsPresence;
    });
  }

  /**
   * Updates the state to indicate that account updates are in progress.
   * Removes duplicate accounts before updating the state.
   *
   * @param accounts - The accounts being updated.
   */
  #updateUpdatingAccountsState(accounts: string[]): void {
    this.update((state) => {
      const uniqueAccounts = new Set([
        ...state.isUpdatingMetamaskNotificationsAccount,
        ...accounts,
      ]);
      state.isUpdatingMetamaskNotificationsAccount = Array.from(uniqueAccounts);
    });
  }

  /**
   * Clears the state indicating that account updates are complete.
   *
   * @param accounts - The accounts that have finished updating.
   */
  #clearUpdatingAccountsState(accounts: string[]): void {
    this.update((state) => {
      state.isUpdatingMetamaskNotificationsAccount =
        state.isUpdatingMetamaskNotificationsAccount.filter(
          (existingAccount) => !accounts.includes(existingAccount),
        );
    });
  }

  /**
   * Public method to expose enabling push notifications
   */
  public async enablePushNotifications(): Promise<void> {
    try {
      const { accounts } = this.#accounts.listAccounts();
      if (!this.#keyringController.isUnlocked || accounts.length === 0) {
        // no keyring accounts could be caused by calling this function while keyring is locked
        // it does not mean the user does not have any enabled accounts on Trigger API
        return;
      }

      // The push link is this device's set of held addresses. Wallet-activity
      // delivery stays gated by the Trigger API, so a disabled account remains linked.
      await this.#registerPushNotifications(
        accounts.map((address) => address.toLowerCase()),
      );
    } catch {
      // Do nothing, failing silently.
    }
  }

  /**
   * Public method to expose disabling push notifications
   */
  public async disablePushNotifications(): Promise<void> {
    await this.#pushNotifications.disablePushNotifications();
  }

  public async checkAccountsPresence(
    accounts: string[],
  ): Promise<Record<string, boolean>> {
    try {
      this.#setIsCheckingAccountsPresence(true);

      const { bearerToken } = await this.#getBearerToken();
      const triggerConfig = await getNotificationsApiConfigCached(
        bearerToken,
        accounts,
        this.#env,
      );

      if (triggerConfig === null) {
        // Reporting every account as disabled would misrepresent the user's
        // settings, so surface the failure instead.
        throw new Error('Failed to read wallet-activity subscriptions');
      }

      const enabledByAddress = new Map(
        triggerConfig.map((addressConfig) => [
          addressConfig.address.toLowerCase(),
          Boolean(addressConfig.enabled),
        ]),
      );

      const result: Record<string, boolean> = {};
      for (const address of accounts) {
        result[address] = enabledByAddress.get(address.toLowerCase()) ?? false;
      }
      return result;
    } catch (error) {
      log.error('Failed to check accounts presence', error);
      throw error;
    } finally {
      this.#setIsCheckingAccountsPresence(false);
    }
  }

  /**
   * Sets the enabled state of feature announcements.
   *
   * **Action** - used in the notification settings to enable/disable feature announcements.
   *
   * @deprecated Feature announcements follow marketing consent (the AUS
   * `marketing.inAppNotificationsEnabled` preference). Nothing in this
   * controller reads the flag this sets, and it will be removed.
   *
   * @param featureAnnouncementsEnabled - A boolean value indicating the desired enabled state of the feature announcements.
   * @async
   * @throws {Error} If fails to update
   */
  public async setFeatureAnnouncementsEnabled(
    featureAnnouncementsEnabled: boolean,
  ): Promise<void> {
    try {
      this.update((state) => {
        state.isFeatureAnnouncementsEnabled = featureAnnouncementsEnabled;
      });
    } catch (error) {
      log.error('Unable to toggle feature announcements', error);
      throw new Error('Unable to toggle feature announcements');
    }
  }

  /**
   * This creates/re-creates on-chain triggers defined in User Storage.
   *
   * **Action** - Used during Sign In / Enabling of notifications.
   *
   * Notification preferences are initialized only when
   * {@link AuthenticatedUserStorageService} has no stored preferences yet.
   * Existing preferences are left as-is.
   *
   * When preferences are initialized, both marketing channels (push, and
   * in-app feature announcements) follow `AnalyticsController` marketing
   * consent.
   *
   * @param opts - optional options to mutate this functionality
   * @param opts.hasMarketingConsent - Deprecated and ignored.
   * @param opts.productAnnouncementEnabled - Deprecated and ignored.
   * @param opts.registerPushNotifications - Whether to attempt FCM/device push registration.
   * @returns The updated or newly created user storage.
   * @throws {Error} Throws an error if unauthenticated or from other operations.
   */
  public async createOnChainTriggers(
    opts: NotificationServicesControllerCreateOnChainTriggersOptions = {},
  ): Promise<void> {
    const generation = this.#activationGeneration;
    try {
      this.#setIsUpdatingMetamaskNotifications(true);

      const { accounts } = this.#accounts.listAccounts();
      if (!this.#keyringController.isUnlocked || accounts.length === 0) {
        // no keyring accounts could be caused by calling this function while keyring is locked
        // it does not mean the user does not have any enabled accounts on Trigger API
        return;
      }

      const { bearerToken } = await this.#getBearerToken();
      if (generation !== this.#activationGeneration) {
        return;
      }

      // 1. Read existing AUS notification preferences. Their absence is what
      // marks a first-time setup, and they are initialized in step 3.
      const preferences = await this.messenger.call(
        'AuthenticatedUserStorageService:getNotificationPreferences',
      );
      if (generation !== this.#activationGeneration) {
        return;
      }

      const isFirstTimeSetup = preferences === null;

      // 2. Subscribe the keyring's accounts on first-time setup only.
      //
      // This method also runs on the daily re-subscribe, so the absence of a
      // preferences blob — not the absence of subscriptions — is what marks a
      // genuine first-time setup. Keying off "no subscriptions" would re-enable
      // every account daily for a user who had turned them all off.
      //
      // Even at first-time setup, existing subscriptions win: a user upgrading
      // from a client that never wrote a preferences blob keeps whichever
      // accounts they had already disabled.
      const accountsWithNotifications = await getEnabledAccounts(
        bearerToken,
        accounts,
        this.#env,
      );
      if (generation !== this.#activationGeneration) {
        return;
      }

      if (accountsWithNotifications === null) {
        // An unreadable subscription list is not an empty one. Subscribing
        // every account here would re-enable ones the user had turned off,
        // so fail and let the caller retry.
        throw new Error('Failed to read wallet-activity subscriptions');
      }

      if (isFirstTimeSetup && accountsWithNotifications.length === 0) {
        await updateOnChainNotifications(
          bearerToken,
          accounts.map((address) => ({ address, enabled: true })),
          this.#env,
        );
      }

      // 3. Initialize the preferences blob, only once the subscriptions above
      // are in place. Its existence is what makes the next run a re-subscribe
      // rather than a first-time setup, so writing it earlier would let a
      // failed subscribe leave the user enabled with no accounts subscribed
      // and no second chance to seed them.
      if (isFirstTimeSetup && generation === this.#activationGeneration) {
        // Marketing notifications require marketing consent, read from its
        // source rather than from the caller.
        const { optedInToMarketing } = this.messenger.call(
          'AnalyticsController:getState',
        );
        await this.messenger.call(
          'AuthenticatedUserStorageService:putNotificationPreferences',
          buildFreshPreferences(optedInToMarketing === true),
          this.#featureAnnouncementEnv.platform,
        );
      }

      if (generation !== this.#activationGeneration) {
        return;
      }

      if (opts.registerPushNotifications ?? true) {
        // Link all held addresses independently of wallet-activity triggers.
        // A slow or failed push registration must not block in-app activation.
        this.#registerPushNotifications(
          accounts.map((address) => address.toLowerCase()),
        ).catch(() => undefined);
      }

      // Update the state of the controller
      this.update((state) => {
        // User is re-subscribing (daily resub to get latest notifications)
        if (state.isNotificationServicesEnabled) {
          // Keep their existing preferences on re-subscribe
          // No state updates needed - preserving user's current settings
        } else {
          // User is turning on notifications from a disabled state
          state.isNotificationServicesEnabled = true;
          state.isFeatureAnnouncementsEnabled = true;
          state.isMetamaskNotificationsFeatureSeen = true;
        }
      });
    } catch (error) {
      log.error('Failed to create On Chain triggers', error);
      throw new Error('Failed to create On Chain triggers');
    } finally {
      if (generation === this.#activationGeneration) {
        this.#setIsUpdatingMetamaskNotifications(false);
      }
    }
  }

  /**
   * Enables all MetaMask notifications for the user.
   * This is identical flow when initializing notifications for the first time.
   *
   * @param opts - Optional options to mutate this functionality.
   * @throws {Error} If there is an error during the process of enabling notifications.
   */
  public async enableMetamaskNotifications(
    opts: NotificationServicesControllerEnableMetamaskNotificationsOptions = {},
  ): Promise<void> {
    const generation = this.#activationGeneration;
    try {
      this.#setIsUpdatingMetamaskNotifications(true);
      await this.#enableAuth();
      if (generation === this.#activationGeneration) {
        await this.createOnChainTriggers(opts);
      }
    } catch (error) {
      log.error('Unable to enable notifications', error);
      throw new Error('Unable to enable notifications');
    } finally {
      if (generation === this.#activationGeneration) {
        this.#setIsUpdatingMetamaskNotifications(false);
      }
    }
  }

  /**
   * Disables all MetaMask notifications for the user.
   * This method ensures that the user is authenticated, retrieves all linked accounts,
   * and disables on-chain triggers for each account. It also sets the global notification
   * settings for MetaMask, feature announcements to false.
   *
   * @throws {Error} If the user is not authenticated or if there is an error during the process.
   */
  public async disableNotificationServices(): Promise<void> {
    this.#activationGeneration += 1;
    const generation = this.#activationGeneration;

    // Disable first so unlock and foreground sync cannot restart registration
    // while device cleanup is pending.
    const snapNotifications = this.state.metamaskNotificationsList.filter(
      (notification) => notification.type === TRIGGER_TYPES.SNAP,
    );
    this.update((state) => {
      state.isUpdatingMetamaskNotifications = true;
      state.isNotificationServicesEnabled = false;
      state.isFeatureAnnouncementsEnabled = false;
      // reassigning the notifications list with just snaps
      // since the disable shouldn't affect snaps notifications
      state.metamaskNotificationsList = snapNotifications;
    });

    await this.#pushNotifications.disablePushNotifications();
    if (generation === this.#activationGeneration) {
      this.#setIsUpdatingMetamaskNotifications(false);
    }
  }

  /**
   * Resets notification and push controller state and internal initialization
   * latches (for example on wallet reset) without making network requests.
   */
  public resetState(): void {
    this.#activationGeneration += 1;
    this.messenger.call('NotificationServicesPushController:resetState');
    this.#pushNotifications.isSetup = false;
    this.#accounts.isNotificationAccountsSetup = false;
    this.#preferencesWrittenSinceRefresh = false;
    this.update(() => ({ ...defaultState }));
  }

  /**
   * Disables wallet-activity subscriptions for the given accounts.
   *
   * This only writes the Trigger API. The device's FCM links stay in place,
   * because those links deliver every notification source for an address.
   *
   * **Action** - When a user disables wallet activity for a given account.
   *
   * @param accounts - The accounts whose wallet-activity subscriptions are disabled.
   * @throws {Error} Throws an error if unauthenticated or from other operations.
   */
  public async disableAccounts(accounts: string[]): Promise<void> {
    try {
      this.#updateUpdatingAccountsState(accounts);
      const { bearerToken } = await this.#getBearerToken();

      await updateOnChainNotifications(
        bearerToken,
        accounts.map((address) => ({ address, enabled: false })),
        this.#env,
      );
    } catch {
      throw new Error('Failed to delete OnChain triggers');
    } finally {
      this.#clearUpdatingAccountsState(accounts);
    }
  }

  /**
   * Enables wallet-activity subscriptions for the given accounts.
   *
   * This only writes the Trigger API. Linking the device token is handled
   * when the account is added or when notifications are enabled.
   *
   * **Action** - When a user enables wallet activity for an account.
   *
   * @param accounts - List of accounts to subscribe.
   * @throws {Error} Throws an error if unauthenticated or from other operations.
   */
  public async enableAccounts(accounts: string[]): Promise<void> {
    try {
      this.#updateUpdatingAccountsState(accounts);

      const { bearerToken } = await this.#getBearerToken();
      await updateOnChainNotifications(
        bearerToken,
        accounts.map((address) => ({ address, enabled: true })),
        this.#env,
      );
    } catch (error) {
      log.error('Failed to update OnChain triggers', error);
      throw new Error('Failed to update OnChain triggers');
    } finally {
      this.#clearUpdatingAccountsState(accounts);
    }
  }

  /**
   * Fetches the list of metamask notifications.
   * This includes OnChain notifications; Feature Announcements; and Snap Notifications.
   *
   * **Action** - When a user views the notification list page/dropdown
   *
   * @param previewToken - the preview token to use if needed
   * @returns A promise that resolves to the list of notifications.
   * @throws {Error} Throws an error if unauthenticated or from other operations.
   */
  public async fetchAndUpdateMetamaskNotifications(
    previewToken?: string,
  ): Promise<INotification[]> {
    try {
      this.#setIsFetchingMetamaskNotifications(true);

      // This is used by Feature Announcement & On Chain
      // Not used by Snaps
      const isGlobalNotifsEnabled = this.state.isNotificationServicesEnabled;
      const notificationPreferences = isGlobalNotifsEnabled
        ? await this.messenger
            .call('AuthenticatedUserStorageService:getNotificationPreferences')
            .catch(() => null)
        : null;

      // Raw Feature Notifications
      const rawAnnouncements =
        isGlobalNotifsEnabled &&
        notificationPreferences?.marketing.inAppNotificationsEnabled
          ? await getFeatureAnnouncementNotifications(
              this.#featureAnnouncementEnv,
              previewToken,
            ).catch(() => [])
          : [];

      // Raw On Chain Notifications
      const rawOnChainNotifications: NormalisedAPINotification[] = [];
      if (isGlobalNotifsEnabled) {
        try {
          const { bearerToken } = await this.#getBearerToken();
          // Addresses come from the keyring, so this installation can only ever
          // ask for activity on accounts it actually holds. The Trigger API
          // narrows that to the ones the user has enabled.
          const { accounts } = this.#accounts.listAccounts();
          const addressesWithNotifications = await getEnabledAccounts(
            bearerToken,
            accounts,
            this.#env,
          );
          if (addressesWithNotifications !== null) {
            const notifications = await getAPINotifications(
              bearerToken,
              addressesWithNotifications,
              this.#locale(),
              this.#featureAnnouncementEnv.platform,
              this.#env,
            ).catch(() => []);
            rawOnChainNotifications.push(...notifications);
          }
        } catch {
          // Do nothing
        }
      }

      // Snap Notifications (original)
      // We do not want to remove them
      const snapNotifications = this.state.metamaskNotificationsList.filter(
        (notification) => notification.type === TRIGGER_TYPES.SNAP,
      );

      const readIds = this.state.metamaskNotificationsReadList;

      // Combine Notifications
      const metamaskNotifications: INotification[] = [
        ...processAndFilterNotifications(rawAnnouncements, readIds),
        ...processAndFilterNotifications(rawOnChainNotifications, readIds),
        ...snapNotifications,
      ];

      // Sort Notifications
      metamaskNotifications.sort(
        (notificationA, notificationB) =>
          new Date(notificationB.createdAt).getTime() -
          new Date(notificationA.createdAt).getTime(),
      );

      // Update State
      this.update((state) => {
        state.metamaskNotificationsList = metamaskNotifications;
      });

      this.messenger.publish(
        `${controllerName}:notificationsListUpdated`,
        this.state.metamaskNotificationsList,
      );

      this.#setIsFetchingMetamaskNotifications(false);
      return metamaskNotifications;
    } catch (error) {
      this.#setIsFetchingMetamaskNotifications(false);
      log.error('Failed to fetch notifications', error);
      throw new Error('Failed to fetch notifications');
    }
  }

  /**
   * Gets the specified type of notifications from state.
   *
   * @param type - The trigger type.
   * @returns An array of notifications of the passed in type.
   * @throws Throws an error if an invalid trigger type is passed.
   */
  public getNotificationsByType(type: TRIGGER_TYPES): INotification[] {
    assert(
      Object.values(TRIGGER_TYPES).includes(type),
      'Invalid trigger type.',
    );
    return this.state.metamaskNotificationsList.filter(
      (notification) => notification.type === type,
    );
  }

  /**
   * Used to delete a notification by id.
   *
   * Note: This function should only be used for notifications that are stored
   * in this controller directly, currently only snaps notifications.
   *
   * @param id - The id of the notification to delete.
   */
  public async deleteNotificationById(id: string): Promise<void> {
    const fetchedNotification = this.state.metamaskNotificationsList.find(
      (notification) => notification.id === id,
    );

    assert(
      fetchedNotification,
      'The notification to be deleted does not exist.',
    );

    assert(
      locallyPersistedNotificationTypes.has(fetchedNotification.type),
      `The notification type of "${
        // notifications are guaranteed to have type properties which equate to strings
        fetchedNotification.type as string
      }" is not locally persisted, only the following types can use this function: ${[
        ...locallyPersistedNotificationTypes,
      ].join(', ')}.`,
    );

    const newList = this.state.metamaskNotificationsList.filter(
      (notification) => notification.id !== id,
    );

    this.update((state) => {
      state.metamaskNotificationsList = newList;
    });
  }

  /**
   * Used to batch delete notifications by id.
   *
   * Note: This function should only be used for notifications that are stored
   * in this controller directly, currently only snaps notifications.
   *
   * @param ids - The ids of the notifications to delete.
   */
  public async deleteNotificationsById(ids: string[]): Promise<void> {
    for (const id of ids) {
      await this.deleteNotificationById(id);
    }

    this.messenger.publish(
      `${controllerName}:notificationsListUpdated`,
      this.state.metamaskNotificationsList,
    );
  }

  /**
   * Marks specified metamask notifications as read.
   *
   * @param notifications - An array of notifications to be marked as read. Each notification should include its type and read status.
   * @returns A promise that resolves when the operation is complete.
   */
  public async markMetamaskNotificationsAsRead(
    notifications: MarkAsReadNotificationsParam,
  ): Promise<void> {
    let onchainNotificationIds: string[] = [];
    let featureAnnouncementNotificationIds: string[] = [];
    let snapNotificationIds: string[] = [];

    try {
      const [
        onChainNotifications,
        featureAnnouncementNotifications,
        snapNotifications,
      ] = notifications.reduce<
        [
          MarkAsReadNotificationsParam,
          MarkAsReadNotificationsParam,
          MarkAsReadNotificationsParam,
        ]
      >(
        (allNotifications, notification) => {
          if (!notification.isRead) {
            switch (notification.type) {
              case TRIGGER_TYPES.FEATURES_ANNOUNCEMENT:
                allNotifications[1].push(notification);
                break;
              case TRIGGER_TYPES.SNAP:
                allNotifications[2].push(notification);
                break;
              default:
                allNotifications[0].push(notification);
            }
          }
          return allNotifications;
        },
        [[], [], []],
      );

      // Mark On-Chain Notifications as Read
      if (onChainNotifications.length > 0) {
        const bearerToken = await this.#auth.getBearerToken();

        if (bearerToken) {
          onchainNotificationIds = onChainNotifications.map(
            (notification) => notification.id,
          );
          await markNotificationsAsRead(
            bearerToken,
            onchainNotificationIds,
            this.#env,
          ).catch(() => {
            onchainNotificationIds = [];
            log.warn('Unable to mark onchain notifications as read');
          });
        }
      }

      // Mark Off-Chain notifications as Read
      if (featureAnnouncementNotifications.length > 0) {
        featureAnnouncementNotificationIds =
          featureAnnouncementNotifications.map(
            (notification) => notification.id,
          );
      }

      if (snapNotifications.length > 0) {
        snapNotificationIds = snapNotifications.map(
          (notification) => notification.id,
        );
      }
    } catch (error) {
      log.warn('Something failed when marking notifications as read', error);
    }

    // Update the state (state is also used on counter & badge)
    this.update((state) => {
      const currentReadList = state.metamaskNotificationsReadList;
      const newReadIds = [
        ...featureAnnouncementNotificationIds,
        ...snapNotificationIds,
      ];
      state.metamaskNotificationsReadList = [
        ...new Set([...currentReadList, ...newReadIds]),
      ];

      state.metamaskNotificationsList = state.metamaskNotificationsList.map(
        (notification: INotification) => {
          if (
            newReadIds.includes(notification.id) ||
            onchainNotificationIds.includes(notification.id)
          ) {
            if (notification.type === TRIGGER_TYPES.SNAP) {
              return {
                ...notification,
                isRead: true,
                readDate: new Date().toISOString(),
              };
            }
            return { ...notification, isRead: true };
          }
          return notification;
        },
      );
    });

    this.messenger.publish(
      `${controllerName}:markNotificationsAsRead`,
      this.state.metamaskNotificationsList,
    );
  }

  /**
   * Updates the list of MetaMask notifications by adding a new notification at the beginning of the list.
   * This method ensures that the most recent notification is displayed first in the UI.
   *
   * @param notification - The new notification object to be added to the list.
   * @returns A promise that resolves when the notification list has been successfully updated.
   */
  public async updateMetamaskNotificationsList(
    notification: INotification,
  ): Promise<void> {
    if (
      this.state.metamaskNotificationsList.some(
        (existingNotification) => existingNotification.id === notification.id,
      )
    ) {
      return;
    }

    const processedNotification = safeProcessNotification(notification);

    if (processedNotification) {
      this.update((state) => {
        const existingNotificationIds = new Set(
          state.metamaskNotificationsList.map(
            (existingNotification) => existingNotification.id,
          ),
        );
        // Add the new notification only if its ID is not already present in the list
        if (!existingNotificationIds.has(processedNotification.id)) {
          state.metamaskNotificationsList = [
            processedNotification,
            ...state.metamaskNotificationsList,
          ];
        }
      });

      this.messenger.publish(
        `${controllerName}:notificationsListUpdated`,
        this.state.metamaskNotificationsList,
      );
    }
  }

  /**
   * Creates an perp order notification subscription.
   * Requires notifications and auth to be enabled to start receiving this notifications
   *
   * @param input perp input
   */
  public async sendPerpPlaceOrderNotification(
    input: OrderInput,
  ): Promise<void> {
    try {
      const { bearerToken } = await this.#getBearerToken();
      try {
        await this.messenger.call(
          'PerpNotificationsService:createPerpOrderNotification',
          bearerToken,
          input,
        );
      } catch (error) {
        console.error('Failed to create perp order notification', error);
      }
    } catch {
      // Do Nothing
    }
  }

  /**
   * Saves a change to the user's notification preferences in Authenticated
   * User Storage. Sections and fields left out keep their stored value, so
   * callers send only what they change.
   *
   * Marketing notifications require marketing consent, so an update that
   * turns a marketing channel on while the user has not consented is
   * rejected. Only the fields in the update are checked: a marketing channel
   * already on in storage doesn't block updates to other preferences. Turning
   * consent off turns marketing channels off on its own (see
   * `MarketingConsentSyncService`).
   *
   * Read preferences from `AuthenticatedUserStorageService:getNotificationPreferences`
   * (e.g. through `@metamask/react-data-query`), whose cache keeps UIs up to
   * date; write them through this method so the consent rule is enforced.
   *
   * @param update - The sections and fields to change.
   * @returns The saved preferences.
   * @throws {MarketingConsentRequiredError} If the update turns a marketing
   * channel on without marketing consent.
   * @throws If notification preferences have not been set up yet; they are
   * created when notifications are first enabled.
   */
  public async updateNotificationPreferences(
    update: NotificationPreferencesUpdate,
  ): Promise<NotificationPreferences> {
    this.#queuedPreferencesUpdates += 1;
    const result = this.#preferencesUpdate.then(async () => {
      try {
        return await this.#applyNotificationPreferencesUpdate(update);
      } finally {
        this.#queuedPreferencesUpdates -= 1;
        // Re-read once the queue drains, not after every write: UIs bound to
        // the AUS cache would otherwise briefly show a state without the
        // updates still queued.
        if (
          this.#queuedPreferencesUpdates === 0 &&
          this.#preferencesWrittenSinceRefresh
        ) {
          this.#preferencesWrittenSinceRefresh = false;
          await this.#refreshNotificationPreferences();
        }
      }
    });
    this.#preferencesUpdate = result.catch(() => undefined);
    return result;
  }

  /**
   * Re-reads notification preferences. A write only invalidates the cached
   * preferences; re-reading them publishes the new value to UIs bound to the
   * AUS cache. A failed re-read is logged; the UI catches up on its next read.
   */
  async #refreshNotificationPreferences(): Promise<void> {
    await this.messenger
      .call('AuthenticatedUserStorageService:getNotificationPreferences')
      .catch((error: unknown) => {
        log.error('Failed to refresh notification preferences', error);
      });
  }

  /**
   * Applies one queued preferences update.
   *
   * @param update - The sections and fields to change.
   * @returns The saved preferences.
   */
  async #applyNotificationPreferencesUpdate(
    update: NotificationPreferencesUpdate,
  ): Promise<NotificationPreferences> {
    const { marketing } = update;
    const { optedInToMarketing } = this.messenger.call(
      'AnalyticsController:getState',
    );
    if (
      (marketing?.pushNotificationsEnabled === true ||
        marketing?.inAppNotificationsEnabled === true) &&
      optedInToMarketing !== true
    ) {
      throw new MarketingConsentRequiredError();
    }

    // Merge over a fresh read: the AUS cache can be a minute old, and a stale
    // copy would bring back values changed since.
    await this.messenger.call(
      'AuthenticatedUserStorageService:invalidateQueries',
      {
        queryKey: [
          'AuthenticatedUserStorageService:getNotificationPreferences',
        ],
      },
    );
    const stored = await this.messenger.call(
      'AuthenticatedUserStorageService:getNotificationPreferences',
    );
    // Stored preferences mark first-time setup as done (see
    // `createOnChainTriggers`), so an update must never create them.
    if (!stored) {
      throw new Error('Notification preferences have not been set up yet');
    }

    const preferences = mergeNotificationPreferences(stored, update);
    await this.messenger.call(
      'AuthenticatedUserStorageService:putNotificationPreferences',
      preferences,
      this.#featureAnnouncementEnv.platform,
    );
    this.#preferencesWrittenSinceRefresh = true;

    return preferences;
  }
}
