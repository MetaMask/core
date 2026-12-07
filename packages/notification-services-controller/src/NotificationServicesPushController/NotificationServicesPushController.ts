import type {
  ControllerGetStateAction,
  ControllerStateChangeEvent,
  StateMetadata,
} from '@metamask/base-controller';
import { BaseController } from '@metamask/base-controller';
import type { Messenger } from '@metamask/messenger';
import type { AuthenticationController } from '@metamask/profile-sync-controller';
import log from 'loglevel';

import type { NotificationServicesPushControllerMethodActions } from './NotificationServicesPushController-method-action-types.js';
import type { ENV } from './services/endpoints.js';
import type { RegToken } from './services/services.js';
import {
  activatePushNotifications,
  deleteLinksAPI,
  deactivatePushNotifications,
  updateLinksAPI,
} from './services/services.js';
import type {
  PushAnalyticsPayload,
  PushNotificationEnv,
} from './types/index.js';
import type { PushService } from './types/push-service-interface.js';

const controllerName = 'NotificationServicesPushController';

export type NotificationServicesPushControllerState = {
  isPushEnabled: boolean;
  fcmToken: string;
  isUpdatingFCMToken: boolean;
};

const MESSENGER_EXPOSED_METHODS = [
  'subscribeToPushNotifications',
  'enablePushNotifications',
  'addPushNotificationLinks',
  'disablePushNotifications',
  'updateTriggerPushNotifications',
  'deletePushNotificationLinks',
  'resetState',
] as const;

export type NotificationServicesPushControllerGetStateAction =
  ControllerGetStateAction<
    typeof controllerName,
    NotificationServicesPushControllerState
  >;

export type Actions =
  | NotificationServicesPushControllerGetStateAction
  | NotificationServicesPushControllerMethodActions;

type AllowedActions =
  AuthenticationController.AuthenticationControllerGetBearerTokenAction;

export type NotificationServicesPushControllerStateChangeEvent =
  ControllerStateChangeEvent<
    typeof controllerName,
    NotificationServicesPushControllerState
  >;

export type NotificationServicesPushControllerOnNewNotificationEvent = {
  type: `${typeof controllerName}:onNewNotifications`;
  payload: [PushAnalyticsPayload];
};

export type NotificationServicesPushControllerPushNotificationClickedEvent = {
  type: `${typeof controllerName}:pushNotificationClicked`;
  payload: [PushAnalyticsPayload];
};

export type Events =
  | NotificationServicesPushControllerStateChangeEvent
  | NotificationServicesPushControllerOnNewNotificationEvent
  | NotificationServicesPushControllerPushNotificationClickedEvent;

export type NotificationServicesPushControllerMessenger = Messenger<
  typeof controllerName,
  Actions | AllowedActions,
  Events
>;

export const defaultState: NotificationServicesPushControllerState = {
  isPushEnabled: false,
  fcmToken: '',
  isUpdatingFCMToken: false,
};
const metadata: StateMetadata<NotificationServicesPushControllerState> = {
  isPushEnabled: {
    includeInStateLogs: true,
    persist: true,
    includeInDebugSnapshot: true,
    usedInUi: true,
  },
  fcmToken: {
    includeInStateLogs: false,
    persist: true,
    includeInDebugSnapshot: true,
    usedInUi: true,
  },
  isUpdatingFCMToken: {
    includeInStateLogs: false,
    persist: false,
    includeInDebugSnapshot: true,
    usedInUi: true,
  },
};

const defaultPushEnv: PushNotificationEnv = {
  apiKey: '',
  authDomain: '',
  storageBucket: '',
  projectId: '',
  messagingSenderId: '',
  appId: '',
  measurementId: '',
  vapidKey: '',
};

export type ControllerConfig = {
  /**
   * User locale for server push notifications
   */
  getLocale?: () => string;

  /**
   * App or extension version to include when registering push tokens.
   */
  appVersion?: string;

  /**
   * Global switch to determine to use push notifications
   * Allows us to control Builds on extension (MV2 vs MV3)
   */
  isPushFeatureEnabled?: boolean;

  /**
   * determine the config used for push notification services
   */
  platform: 'extension' | 'mobile';

  /**
   * Mobile operating system to include when registering push tokens.
   */
  os?: 'android' | 'ios';

  /**
   * Push Service Interface
   * - create reg token
   * - delete reg token
   * - subscribe to push notifications
   */
  pushService: PushService;

  env?: ENV;
};

type StateCommand =
  | { type: 'enable'; fcmToken: string }
  | { type: 'disable' }
  | { type: 'update'; fcmToken: string };

type RegistrationTokenMetadata = Pick<
  RegToken,
  'appVersion' | 'locale' | 'os' | 'platform'
>;

/**
 * Manages push notifications for the application, including enabling, disabling, and updating triggers for push notifications.
 * This controller integrates with Firebase Cloud Messaging (FCM) to handle the registration and management of push notifications.
 * It is responsible for registering and unregistering the service worker that listens for push notifications,
 * managing the FCM token, and communicating with the server to register or unregister the device for push notifications.
 * Additionally, it provides functionality to update the server with new UUIDs that should trigger push notifications.
 */
export class NotificationServicesPushController extends BaseController<
  typeof controllerName,
  NotificationServicesPushControllerState,
  NotificationServicesPushControllerMessenger
> {
  #pushListenerUnsubscribe: (() => void) | undefined = undefined;

  readonly #env: PushNotificationEnv;

  readonly #config: ControllerConfig;

  constructor({
    messenger,
    state,
    env,
    config,
  }: {
    messenger: NotificationServicesPushControllerMessenger;
    state: NotificationServicesPushControllerState;
    /** Push Environment is only required for extension */
    env?: PushNotificationEnv;
    config: ControllerConfig;
  }) {
    super({
      messenger,
      metadata,
      name: controllerName,
      state: { ...defaultState, ...state },
    });

    this.#env = env ?? defaultPushEnv;
    this.#config = config;

    this.messenger.registerMethodActionHandlers(
      this,
      MESSENGER_EXPOSED_METHODS,
    );

    this.#clearLoadingStates();
  }

  #clearLoadingStates(): void {
    this.update((state) => {
      state.isUpdatingFCMToken = false;
    });
  }

  async #getAndAssertBearerToken(): Promise<string> {
    const bearerToken = await this.messenger.call(
      'AuthenticationController:getBearerToken',
    );
    if (!bearerToken) {
      throw new Error('BearerToken token is missing');
    }

    return bearerToken;
  }

  #updatePushState(command: StateCommand): void {
    if (command.type === 'enable') {
      this.update((state) => {
        state.isPushEnabled = true;
        state.fcmToken = command.fcmToken;
        state.isUpdatingFCMToken = false;
      });
    }

    if (command.type === 'disable') {
      this.update((state) => {
        // Note we do not want to clear the old FCM token
        // We can send it as an old token to our backend to cleanup next time turned on
        state.isPushEnabled = false;
        state.isUpdatingFCMToken = false;
      });
    }

    if (command.type === 'update') {
      this.update((state) => {
        state.isPushEnabled = true;
        state.fcmToken = command.fcmToken;
        state.isUpdatingFCMToken = false;
      });
    }
  }

  #getRegistrationTokenMetadata(): RegistrationTokenMetadata {
    const tokenMetadata: RegistrationTokenMetadata = {
      platform: this.#config.platform,
      locale: this.#config.getLocale?.() ?? 'en',
    };

    if (this.#config.os) {
      tokenMetadata.os = this.#config.os;
    }

    if (this.#config.appVersion) {
      tokenMetadata.appVersion = this.#config.appVersion;
    }

    return tokenMetadata;
  }

  public async subscribeToPushNotifications(): Promise<void> {
    if (!this.#config.isPushFeatureEnabled) {
      return;
    }

    if (this.#pushListenerUnsubscribe) {
      this.#pushListenerUnsubscribe();
      this.#pushListenerUnsubscribe = undefined;
    }

    try {
      this.#pushListenerUnsubscribe =
        (await this.#config.pushService.subscribeToPushNotifications(
          this.#env,
        )) ?? undefined;
    } catch {
      // Do nothing, we are silently failing if push notification registration fails
    }
  }

  /**
   * Enables push notifications for the application.
   *
   * This method sets up the necessary infrastructure for handling push notifications by:
   * 1. Registering the service worker to listen for messages.
   * 2. Fetching the Firebase Cloud Messaging (FCM) token from Firebase.
   * 3. Sending the FCM token to the server responsible for sending notifications, to register the device.
   *
   * @param addresses - An array of addresses to enable push notifications for.
   */
  public async enablePushNotifications(addresses: string[]): Promise<void> {
    if (!this.#config.isPushFeatureEnabled) {
      return;
    }

    this.update((state) => {
      state.isUpdatingFCMToken = true;
    });

    // Handle creating new reg token (if available)
    try {
      const bearerToken = await this.#getAndAssertBearerToken().catch(
        () => null,
      );

      // If there is a bearer token, lets try to refresh/create new reg token
      if (bearerToken) {
        // Activate Push Notifications
        const fcmToken = await activatePushNotifications({
          bearerToken,
          addresses,
          env: this.#env,
          createRegToken: this.#config.pushService.createRegToken,
          regToken: {
            ...this.#getRegistrationTokenMetadata(),
            oldToken: this.state.fcmToken,
          },
          controllerEnv: this.#config.env ?? 'prd',
        });

        if (fcmToken) {
          this.#updatePushState({ type: 'enable', fcmToken });
        }
      }
    } catch {
      // Do nothing, we are silently failing
    }

    // New token created, (re)subscribe to push notifications
    try {
      await this.subscribeToPushNotifications();
    } catch {
      // Do nothing we are silently failing
    }

    this.update((state) => {
      state.isUpdatingFCMToken = false;
    });
  }

  /**
   * Disables push notifications for the application.
   * This removes the registration token on this device, and ensures we unsubscribe from any listeners
   */
  public async disablePushNotifications(): Promise<void> {
    if (!this.#config.isPushFeatureEnabled) {
      return;
    }

    this.update((state) => {
      state.isUpdatingFCMToken = true;
    });

    try {
      // Send a request to the server to unregister the token/device
      await deactivatePushNotifications({
        env: this.#env,
        deleteRegToken: this.#config.pushService.deleteRegToken,
        regToken: this.state.fcmToken,
      });
    } catch (error) {
      const errorMessage = `Failed to disable push notifications: ${
        error as string
      }`;
      log.error(errorMessage);
      throw new Error(errorMessage);
    } finally {
      this.update((state) => {
        state.isUpdatingFCMToken = false;
      });
    }

    // Unsubscribe from push notifications
    this.#pushListenerUnsubscribe?.();

    // Update State
    this.#updatePushState({ type: 'disable' });
  }

  /**
   * Resets push notification controller state and unsubscribes any active
   * foreground listener without calling deactivation endpoints.
   */
  public resetState(): void {
    this.#pushListenerUnsubscribe?.();
    this.#pushListenerUnsubscribe = undefined;
    this.update(() => ({ ...defaultState }));
  }

  /**
   * Adds backend push notification links for the given addresses using the current FCM token.
   * This is used when accounts are added after push notifications have already been enabled,
   * so backend can link the existing device token to the newly added addresses.
   *
   * @param addresses - Addresses that should be linked to push notifications.
   * @returns Whether the add request succeeded.
   */
  public async addPushNotificationLinks(addresses: string[]): Promise<boolean> {
    if (
      !this.#config.isPushFeatureEnabled ||
      addresses.length === 0 ||
      !this.state.fcmToken
    ) {
      return false;
    }

    try {
      const bearerToken = await this.#getAndAssertBearerToken();
      return await updateLinksAPI({
        bearerToken,
        addresses,
        regToken: {
          token: this.state.fcmToken,
          ...this.#getRegistrationTokenMetadata(),
        },
        env: this.#config.env ?? 'prd',
      });
    } catch {
      return false;
    }
  }

  /**
   * Deletes backend push notification links for the given addresses on the current platform.
   * This is used when accounts are removed (for example SRP removal), so backend can remove
   * all associated FCM tokens for those address/platform pairs.
   *
   * @param addresses - Addresses that should be unlinked from push notifications.
   * @returns Whether the delete request succeeded.
   */
  public async deletePushNotificationLinks(
    addresses: string[],
  ): Promise<boolean> {
    if (
      !this.#config.isPushFeatureEnabled ||
      addresses.length === 0 ||
      !this.state.fcmToken
    ) {
      return false;
    }

    try {
      const bearerToken = await this.#getAndAssertBearerToken();
      return await deleteLinksAPI({
        bearerToken,
        addresses,
        platform: this.#config.platform,
        token: this.state.fcmToken,
        env: this.#config.env ?? 'prd',
      });
    } catch {
      return false;
    }
  }

  /**
   * Updates the triggers for push notifications.
   * This method is responsible for updating the server with the new set of addresses that should trigger push notifications.
   * It uses the current FCM token and a BearerToken for authentication.
   *
   * @param addresses - An array of addresses that should trigger push notifications.
   * @deprecated - this is not used anymore and will most likely be removed
   */
  public async updateTriggerPushNotifications(
    addresses: string[],
  ): Promise<void> {
    if (!this.#config.isPushFeatureEnabled) {
      return;
    }

    this.update((state) => {
      state.isUpdatingFCMToken = true;
    });

    try {
      const bearerToken = await this.#getAndAssertBearerToken();
      const fcmToken = await activatePushNotifications({
        bearerToken,
        addresses,
        env: this.#env,
        createRegToken: this.#config.pushService.createRegToken,
        regToken: {
          ...this.#getRegistrationTokenMetadata(),
          oldToken: this.state.fcmToken,
        },
        controllerEnv: this.#config.env ?? 'prd',
      });

      // update the state with the new FCM token
      if (fcmToken) {
        this.#updatePushState({ type: 'update', fcmToken });
      }
    } catch (error) {
      const errorMessage = `Failed to update triggers for push notifications: ${
        error as string
      }`;
      log.error(errorMessage);
      throw new Error(errorMessage);
    } finally {
      this.update((state) => {
        state.isUpdatingFCMToken = false;
      });
    }
  }
}
