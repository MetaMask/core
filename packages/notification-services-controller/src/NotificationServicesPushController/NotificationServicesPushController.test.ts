import { deriveStateFromMetadata } from '@metamask/base-controller';
import type { AuthenticationController } from '@metamask/profile-sync-controller';
import log from 'loglevel';
import { describe, expect, it, vi } from 'vitest';
import type { Mock, MockInstance } from 'vitest';

import { deferred } from '../shared/__fixtures__/deferred.js';
import { buildPushPlatformNotificationsControllerMessenger } from './__fixtures__/mockMessenger.js';
import { mockEndpointUpdatePushNotificationLinks } from './__fixtures__/mockServices.js';
import {
  defaultState as pushDefaultState,
  NotificationServicesPushController,
} from './NotificationServicesPushController.js';
import type {
  ControllerConfig,
  NotificationServicesPushControllerMessenger,
} from './NotificationServicesPushController.js';
import * as services from './services/services.js';
import type { PushNotificationEnv } from './types/index.js';

const MOCK_JWT = 'mockJwt';
const MOCK_FCM_TOKEN = 'mockFcmToken';
const MOCK_ADDRESSES = ['0x123', '0x456', '0x789'];

// Testing util to clean up verbose logs when testing errors
const mockErrorLog = (): MockInstance =>
  vi.spyOn(log, 'error').mockImplementation(vi.fn());

describe('NotificationServicesPushController', () => {
  const arrangeServicesMocks = (
    token?: string,
  ): {
    activatePushNotificationsMock: MockInstance;
    deactivatePushNotificationsMock: MockInstance;
    updateLinksAPIMock: MockInstance;
    deleteLinksAPIMock: MockInstance;
  } => {
    const activatePushNotificationsMock = vi
      .spyOn(services, 'activatePushNotifications')
      .mockResolvedValue({
        fcmToken: token ?? MOCK_FCM_TOKEN,
        isPushEnabled: true,
      });

    const deactivatePushNotificationsMock = vi
      .spyOn(services, 'deactivatePushNotifications')
      .mockResolvedValue(true);

    const updateLinksAPIMock = vi
      .spyOn(services, 'updateLinksAPI')
      .mockResolvedValue(true);

    const deleteLinksAPIMock = vi
      .spyOn(services, 'deleteLinksAPI')
      .mockResolvedValue(true);

    return {
      activatePushNotificationsMock,
      deactivatePushNotificationsMock,
      updateLinksAPIMock,
      deleteLinksAPIMock,
    };
  };

  describe('subscribeToPushNotifications', () => {
    it('unsubscribes a listener that finishes installing after reset', async () => {
      const listener = deferred<() => void>();
      const unsubscribe = vi.fn();
      const { controller } = arrangeMockMessenger({
        pushService: {
          createRegToken: vi.fn(),
          deleteRegToken: vi.fn(),
          subscribeToPushNotifications: () => listener.promise,
        },
      });

      const pending = controller.subscribeToPushNotifications();
      controller.resetState();
      listener.resolve(unsubscribe);
      await pending;

      expect(unsubscribe).toHaveBeenCalledTimes(1);
    });

    it('should unsubscribe to old listeners and subscribe to new listeners if called multiple times', async () => {
      const mockUnsubscribe = vi.fn();
      const mockSubscribe = vi.fn().mockReturnValue(mockUnsubscribe);
      const { controller } = arrangeMockMessenger({
        pushService: {
          createRegToken: vi.fn(),
          deleteRegToken: vi.fn(),
          subscribeToPushNotifications: mockSubscribe,
        },
      });

      await controller.subscribeToPushNotifications();
      expect(mockSubscribe).toHaveBeenCalledTimes(1);
      expect(mockUnsubscribe).not.toHaveBeenCalled();

      await controller.subscribeToPushNotifications();
      expect(mockSubscribe).toHaveBeenCalledTimes(2);
      expect(mockUnsubscribe).toHaveBeenCalledTimes(1);
    });
  });

  describe('enablePushNotifications', () => {
    it('shares an in-flight registration and retries a failed link with the retained token', async () => {
      const createRegToken = vi.fn().mockResolvedValue(MOCK_FCM_TOKEN);
      const { controller, messenger } = arrangeMockMessenger({
        pushService: {
          createRegToken,
          deleteRegToken: vi.fn(),
          subscribeToPushNotifications: vi.fn(),
        },
      });
      mockAuthBearerTokenCall(messenger);
      const failedLink = mockEndpointUpdatePushNotificationLinks({
        status: 503,
      });

      await Promise.all([
        controller.enablePushNotifications(MOCK_ADDRESSES),
        controller.enablePushNotifications([...MOCK_ADDRESSES]),
      ]);

      expect(failedLink.isDone()).toBe(true);
      expect(createRegToken).toHaveBeenCalledTimes(1);
      expect(controller.state).toStrictEqual({
        isPushEnabled: false,
        fcmToken: MOCK_FCM_TOKEN,
        isUpdatingFCMToken: false,
      });

      const retry = mockEndpointUpdatePushNotificationLinks();
      await controller.enablePushNotifications(MOCK_ADDRESSES);

      expect(retry.isDone()).toBe(true);
      expect(controller.state.isPushEnabled).toBe(true);
    });

    it('preserves changed registration requests while a token is being created', async () => {
      const { activatePushNotificationsMock } = arrangeServicesMocks();
      const { controller, messenger } = arrangeMockMessenger();
      mockAuthBearerTokenCall(messenger);

      await Promise.all([
        controller.enablePushNotifications([MOCK_ADDRESSES[0]]),
        controller.enablePushNotifications(MOCK_ADDRESSES),
      ]);

      expect(activatePushNotificationsMock).toHaveBeenCalledTimes(2);
      expect(activatePushNotificationsMock).toHaveBeenLastCalledWith(
        expect.objectContaining({
          addresses: MOCK_ADDRESSES,
          regToken: expect.objectContaining({ oldToken: MOCK_FCM_TOKEN }),
        }),
      );
    });

    it('does not post a token or install a listener after disable', async () => {
      const token = deferred<string>();
      const createRegToken = vi.fn().mockReturnValue(token.promise);
      const deleteRegToken = vi.fn().mockResolvedValue(true);
      const subscribeToPushNotifications = vi.fn();
      const { controller, messenger } = arrangeMockMessenger({
        pushService: {
          createRegToken,
          deleteRegToken,
          subscribeToPushNotifications,
        },
      });
      mockAuthBearerTokenCall(messenger);
      const link = mockEndpointUpdatePushNotificationLinks();

      const pending = controller.enablePushNotifications(MOCK_ADDRESSES);
      await vi.waitFor(() => expect(createRegToken).toHaveBeenCalled());
      await controller.disablePushNotifications();
      token.resolve(MOCK_FCM_TOKEN);
      await pending;

      expect(link.isDone()).toBe(false);
      expect(deleteRegToken).toHaveBeenCalledTimes(1);
      expect(subscribeToPushNotifications).not.toHaveBeenCalled();
      expect(controller.state).toStrictEqual(pushDefaultState);
    });

    it('does not let a stale link response overwrite a new wallet registration', async () => {
      const { activatePushNotificationsMock } = arrangeServicesMocks();
      const stale =
        deferred<
          Awaited<ReturnType<typeof services.activatePushNotifications>>
        >();
      activatePushNotificationsMock.mockReturnValueOnce(stale.promise);
      const { controller, messenger } = arrangeMockMessenger();
      mockAuthBearerTokenCall(messenger);

      const pending = controller.enablePushNotifications(MOCK_ADDRESSES);
      await vi.waitFor(() =>
        expect(activatePushNotificationsMock).toHaveBeenCalled(),
      );
      controller.resetState();
      await controller.enablePushNotifications(MOCK_ADDRESSES);
      stale.resolve({ fcmToken: 'stale-token', isPushEnabled: true });
      await pending;

      expect(controller.state.fcmToken).toBe(MOCK_FCM_TOKEN);
      expect(controller.state.isPushEnabled).toBe(true);
    });

    it('clears an unconfirmed registration on refresh but keeps the old token for cleanup', async () => {
      const { activatePushNotificationsMock } = arrangeServicesMocks();
      activatePushNotificationsMock.mockResolvedValueOnce(null);
      const { controller, messenger } = arrangeMockMessenger({
        state: { isPushEnabled: true, fcmToken: MOCK_FCM_TOKEN },
      });
      mockAuthBearerTokenCall(messenger);

      await controller.enablePushNotifications(MOCK_ADDRESSES);

      expect(controller.state).toStrictEqual({
        isPushEnabled: false,
        fcmToken: MOCK_FCM_TOKEN,
        isUpdatingFCMToken: false,
      });
    });

    it('normalizes persisted enabled state without an FCM token', () => {
      const { controller } = arrangeMockMessenger({
        state: { isPushEnabled: true, fcmToken: '' },
      });

      expect(controller.state.isPushEnabled).toBe(false);
    });

    it('should update the state with the fcmToken', async () => {
      arrangeServicesMocks();
      const { controller, messenger } = arrangeMockMessenger();
      mockAuthBearerTokenCall(messenger);

      const promise = controller.enablePushNotifications(MOCK_ADDRESSES);
      expect(controller.state.isUpdatingFCMToken).toBe(true);

      await promise;
      expect(controller.state.fcmToken).toBe(MOCK_FCM_TOKEN);
      expect(controller.state.isPushEnabled).toBe(true);
      expect(controller.state.isUpdatingFCMToken).toBe(false);
    });

    it('creates and retains an FCM token when no addresses are linked', async () => {
      const mocks = arrangeServicesMocks();
      const { controller, messenger } = arrangeMockMessenger();
      mockAuthBearerTokenCall(messenger);

      await controller.enablePushNotifications([]);

      expect(mocks.activatePushNotificationsMock).toHaveBeenCalledWith(
        expect.objectContaining({ addresses: [] }),
      );
      expect(controller.state.fcmToken).toBe(MOCK_FCM_TOKEN);
      expect(controller.state.isPushEnabled).toBe(true);
    });

    it('should call activatePushNotifications with correct parameters including oldToken', async () => {
      const mocks = arrangeServicesMocks();
      const { controller, messenger } = arrangeMockMessenger({
        state: {
          fcmToken: 'existing-token',
          isPushEnabled: true,
          isUpdatingFCMToken: false,
        },
      });
      mockAuthBearerTokenCall(messenger);

      await controller.enablePushNotifications(MOCK_ADDRESSES);

      expect(mocks.activatePushNotificationsMock).toHaveBeenCalledWith({
        signal: expect.any(AbortSignal),
        bearerToken: MOCK_JWT,
        addresses: MOCK_ADDRESSES,
        env: expect.any(Object),
        createRegToken: expect.any(Function),
        regToken: {
          platform: 'extension',
          locale: 'en',
          oldToken: 'existing-token',
        },
        controllerEnv: 'prd',
      });
    });

    it('should call activatePushNotifications with mobile OS and app version metadata', async () => {
      const mocks = arrangeServicesMocks();
      const { controller, messenger } = arrangeMockMessenger({
        platform: 'mobile',
        os: 'android',
        appVersion: '7.42.0',
      });
      mockAuthBearerTokenCall(messenger);

      await controller.enablePushNotifications(MOCK_ADDRESSES);

      expect(mocks.activatePushNotificationsMock).toHaveBeenCalledWith({
        signal: expect.any(AbortSignal),
        bearerToken: MOCK_JWT,
        addresses: MOCK_ADDRESSES,
        env: expect.any(Object),
        createRegToken: expect.any(Function),
        regToken: {
          platform: 'mobile',
          locale: 'en',
          oldToken: '',
          os: 'android',
          appVersion: '7.42.0',
        },
        controllerEnv: 'prd',
      });
    });

    it('should not activate push notifications triggers if there is no auth bearer token', async () => {
      const mocks = arrangeServicesMocks();
      const { controller, messenger } = arrangeMockMessenger();
      const mockBearerTokenCall = mockAuthBearerTokenCall(messenger);
      mockBearerTokenCall.mockRejectedValue(new Error('TEST ERROR'));

      await controller.enablePushNotifications(MOCK_ADDRESSES);
      expect(mocks.activatePushNotificationsMock).not.toHaveBeenCalled();
      expect(controller.state.isUpdatingFCMToken).toBe(false);
    });

    it('should not update reg token if push service returns null', async () => {
      const mocks = arrangeServicesMocks('');
      mocks.activatePushNotificationsMock.mockResolvedValue(null);
      const { controller, messenger } = arrangeMockMessenger();
      mockAuthBearerTokenCall(messenger);

      await controller.enablePushNotifications(MOCK_ADDRESSES);
      expect(controller.state.fcmToken).toBe('');
      expect(controller.state.isPushEnabled).toBe(false);
      expect(controller.state.isUpdatingFCMToken).toBe(false);
    });

    it('should not update reg token if push service fails', async () => {
      const mocks = arrangeServicesMocks();
      const { controller, messenger, initialState } = arrangeMockMessenger();
      mockAuthBearerTokenCall(messenger);
      mocks.activatePushNotificationsMock.mockRejectedValue(
        new Error('TEST ERROR'),
      );

      await controller.enablePushNotifications(MOCK_ADDRESSES);
      expect(controller.state.fcmToken).toBe(initialState.fcmToken);
      expect(controller.state.isPushEnabled).toBe(false);
      expect(controller.state.isUpdatingFCMToken).toBe(false);
    });
  });

  describe('disablePushNotifications', () => {
    it('shares repeated disables and lets a subsequent enable run after token deletion', async () => {
      const { deactivatePushNotificationsMock, activatePushNotificationsMock } =
        arrangeServicesMocks();
      const deletion = deferred<boolean>();
      deactivatePushNotificationsMock.mockReturnValueOnce(deletion.promise);
      const { controller, messenger } = arrangeMockMessenger({
        state: { isPushEnabled: true, fcmToken: MOCK_FCM_TOKEN },
      });
      mockAuthBearerTokenCall(messenger);

      const first = controller.disablePushNotifications();
      const second = controller.disablePushNotifications();
      const enable = controller.enablePushNotifications(MOCK_ADDRESSES);
      await vi.waitFor(() =>
        expect(deactivatePushNotificationsMock).toHaveBeenCalledTimes(1),
      );
      expect(activatePushNotificationsMock).not.toHaveBeenCalled();
      deletion.resolve(true);
      await Promise.all([first, second, enable]);

      expect(controller.state.isPushEnabled).toBe(true);
      expect(controller.state.isUpdatingFCMToken).toBe(false);
    });

    it('should update the state removing the fcmToken', async () => {
      arrangeServicesMocks();
      const { controller } = arrangeMockMessenger();
      const promise = controller.disablePushNotifications();
      expect(controller.state.isUpdatingFCMToken).toBe(true);

      await promise;
      expect(controller.state.fcmToken).toBe('');
      expect(controller.state.isPushEnabled).toBe(false);
      expect(controller.state.isUpdatingFCMToken).toBe(false);
    });

    it('should bail early if push is not enabled', async () => {
      const mocks = arrangeServicesMocks();
      const { controller, messenger } = arrangeMockMessenger({
        isPushFeatureEnabled: false,
      });
      mockAuthBearerTokenCall(messenger);

      await controller.disablePushNotifications();
      expect(mocks.deactivatePushNotificationsMock).not.toHaveBeenCalled();
      expect(controller.state.isUpdatingFCMToken).toBe(false);
    });

    it('should fail if fails to delete FCM token', async () => {
      const mocks = arrangeServicesMocks();
      mocks.deactivatePushNotificationsMock.mockRejectedValue(
        new Error('TEST ERROR'),
      );
      mockErrorLog();
      const { controller, messenger } = arrangeMockMessenger();
      mockAuthBearerTokenCall(messenger).mockResolvedValue(
        null as unknown as string,
      );
      await expect(controller.disablePushNotifications()).rejects.toThrow(
        expect.any(Error),
      );
      expect(controller.state.isUpdatingFCMToken).toBe(false);
    });
  });

  describe('updateTriggerPushNotifications', () => {
    it('should call activatePushNotifications with the correct parameters and update state', async () => {
      const mocks = arrangeServicesMocks();
      const { controller, messenger } = arrangeMockMessenger();
      mockAuthBearerTokenCall(messenger);

      const promise = controller.updateTriggerPushNotifications(MOCK_ADDRESSES);
      // Assert - loading
      expect(controller.state.isUpdatingFCMToken).toBe(true);

      await promise;

      // Assert - update called with correct params
      expect(mocks.activatePushNotificationsMock).toHaveBeenCalledWith({
        signal: expect.any(AbortSignal),
        bearerToken: MOCK_JWT,
        addresses: MOCK_ADDRESSES,
        env: expect.any(Object),
        createRegToken: expect.any(Function),
        regToken: {
          platform: 'extension',
          locale: 'en',
          oldToken: '',
        },
        controllerEnv: 'prd',
      });

      // Assert - state
      expect(controller.state.isPushEnabled).toBe(true);
      expect(controller.state.fcmToken).toBe(MOCK_FCM_TOKEN);
      expect(controller.state.isUpdatingFCMToken).toBe(false);
    });

    it('should bail early if push is not enabled', async () => {
      const mocks = arrangeServicesMocks();
      const { controller, messenger } = arrangeMockMessenger({
        isPushFeatureEnabled: false,
      });
      mockAuthBearerTokenCall(messenger);

      await controller.updateTriggerPushNotifications(MOCK_ADDRESSES);
      expect(mocks.activatePushNotificationsMock).not.toHaveBeenCalled();
      expect(controller.state.isUpdatingFCMToken).toBe(false);
    });

    it('should throw error if fails to update trigger push notifications', async () => {
      mockErrorLog();
      const mocks = arrangeServicesMocks();
      const { controller, messenger, initialState } = arrangeMockMessenger();
      mockAuthBearerTokenCall(messenger);

      // Arrange - service throws
      mocks.activatePushNotificationsMock.mockRejectedValue(
        new Error('TEST FAILURE'),
      );

      // Act / Assert Rejection
      await expect(() =>
        controller.updateTriggerPushNotifications(MOCK_ADDRESSES),
      ).rejects.toThrow(expect.any(Error));

      // Assert state did not change
      expect(controller.state).toStrictEqual(initialState);
      expect(controller.state.isUpdatingFCMToken).toBe(false);
    });

    it('should pass existing fcmToken as oldToken when updating triggers', async () => {
      const mocks = arrangeServicesMocks();
      const { controller, messenger } = arrangeMockMessenger({
        state: {
          fcmToken: 'existing-fcm-token',
          isPushEnabled: true,
          isUpdatingFCMToken: false,
        },
      });
      mockAuthBearerTokenCall(messenger);

      await controller.updateTriggerPushNotifications(MOCK_ADDRESSES);

      expect(mocks.activatePushNotificationsMock).toHaveBeenCalledWith({
        signal: expect.any(AbortSignal),
        bearerToken: MOCK_JWT,
        addresses: MOCK_ADDRESSES,
        env: expect.any(Object),
        createRegToken: expect.any(Function),
        regToken: {
          platform: 'extension',
          locale: 'en',
          oldToken: 'existing-fcm-token',
        },
        controllerEnv: 'prd',
      });
    });
  });

  describe('deletePushNotificationLinks', () => {
    it('should call deleteLinksAPI with addresses and platform', async () => {
      const mocks = arrangeServicesMocks();
      const { controller, messenger } = arrangeMockMessenger({
        state: {
          fcmToken: MOCK_FCM_TOKEN,
          isPushEnabled: true,
          isUpdatingFCMToken: false,
        },
      });
      mockAuthBearerTokenCall(messenger);

      const result =
        await controller.deletePushNotificationLinks(MOCK_ADDRESSES);

      expect(mocks.deleteLinksAPIMock).toHaveBeenCalledWith({
        bearerToken: MOCK_JWT,
        addresses: MOCK_ADDRESSES,
        platform: 'extension',
        token: MOCK_FCM_TOKEN,
        env: 'prd',
      });
      expect(result).toBe(true);
    });

    it('should return false when push feature is disabled', async () => {
      const mocks = arrangeServicesMocks();
      const { controller } = arrangeMockMessenger({
        isPushFeatureEnabled: false,
      });

      const result =
        await controller.deletePushNotificationLinks(MOCK_ADDRESSES);

      expect(mocks.deleteLinksAPIMock).not.toHaveBeenCalled();
      expect(result).toBe(false);
    });

    it('should return false when there is no token to delete', async () => {
      const mocks = arrangeServicesMocks();
      const { controller, messenger } = arrangeMockMessenger({
        state: {
          fcmToken: '',
          isPushEnabled: true,
          isUpdatingFCMToken: false,
        },
      });
      mockAuthBearerTokenCall(messenger);

      const result =
        await controller.deletePushNotificationLinks(MOCK_ADDRESSES);

      expect(mocks.deleteLinksAPIMock).not.toHaveBeenCalled();
      expect(result).toBe(false);
    });
  });

  describe('addPushNotificationLinks', () => {
    it('should call updateLinksAPI with addresses and the existing token', async () => {
      const mocks = arrangeServicesMocks();
      const { controller, messenger } = arrangeMockMessenger({
        state: {
          fcmToken: MOCK_FCM_TOKEN,
          isPushEnabled: true,
          isUpdatingFCMToken: false,
        },
      });
      mockAuthBearerTokenCall(messenger);

      const result = await controller.addPushNotificationLinks(MOCK_ADDRESSES);

      expect(mocks.updateLinksAPIMock).toHaveBeenCalledWith({
        bearerToken: MOCK_JWT,
        addresses: MOCK_ADDRESSES,
        regToken: {
          token: MOCK_FCM_TOKEN,
          platform: 'extension',
          locale: 'en',
        },
        env: 'prd',
      });
      expect(result).toBe(true);
    });

    it('should call updateLinksAPI with mobile OS and app version metadata', async () => {
      const mocks = arrangeServicesMocks();
      const { controller, messenger } = arrangeMockMessenger({
        platform: 'mobile',
        os: 'ios',
        appVersion: '7.42.0',
        state: {
          fcmToken: MOCK_FCM_TOKEN,
          isPushEnabled: true,
          isUpdatingFCMToken: false,
        },
      });
      mockAuthBearerTokenCall(messenger);

      const result = await controller.addPushNotificationLinks(MOCK_ADDRESSES);

      expect(mocks.updateLinksAPIMock).toHaveBeenCalledWith({
        bearerToken: MOCK_JWT,
        addresses: MOCK_ADDRESSES,
        regToken: {
          token: MOCK_FCM_TOKEN,
          platform: 'mobile',
          locale: 'en',
          os: 'ios',
          appVersion: '7.42.0',
        },
        env: 'prd',
      });
      expect(result).toBe(true);
    });

    it('should return false when push feature is disabled', async () => {
      const mocks = arrangeServicesMocks();
      const { controller } = arrangeMockMessenger({
        isPushFeatureEnabled: false,
      });

      const result = await controller.addPushNotificationLinks(MOCK_ADDRESSES);

      expect(mocks.updateLinksAPIMock).not.toHaveBeenCalled();
      expect(result).toBe(false);
    });

    it('should return false when there is no token to add', async () => {
      const mocks = arrangeServicesMocks();
      const { controller, messenger } = arrangeMockMessenger({
        state: {
          fcmToken: '',
          isPushEnabled: true,
          isUpdatingFCMToken: false,
        },
      });
      mockAuthBearerTokenCall(messenger);

      const result = await controller.addPushNotificationLinks(MOCK_ADDRESSES);

      expect(mocks.updateLinksAPIMock).not.toHaveBeenCalled();
      expect(result).toBe(false);
    });
  });

  describe('resetState', () => {
    it('resets controller state to defaults without calling deactivation endpoints', () => {
      const mocks = arrangeServicesMocks();
      const { controller } = arrangeMockMessenger({
        state: {
          fcmToken: MOCK_FCM_TOKEN,
          isPushEnabled: true,
          isUpdatingFCMToken: true,
        },
      });

      controller.resetState();

      expect(controller.state).toStrictEqual({
        fcmToken: '',
        isPushEnabled: false,
        isUpdatingFCMToken: false,
      });
      expect(mocks.deactivatePushNotificationsMock).not.toHaveBeenCalled();
      expect(mocks.deleteLinksAPIMock).not.toHaveBeenCalled();
    });

    it('unsubscribes an active push listener once', async () => {
      const mockUnsubscribe = vi.fn();
      const mockSubscribe = vi.fn().mockReturnValue(mockUnsubscribe);
      const { controller } = arrangeMockMessenger({
        pushService: {
          createRegToken: vi.fn(),
          deleteRegToken: vi.fn(),
          subscribeToPushNotifications: mockSubscribe,
        },
        state: {
          fcmToken: MOCK_FCM_TOKEN,
          isPushEnabled: true,
          isUpdatingFCMToken: false,
        },
      });

      await controller.subscribeToPushNotifications();

      controller.resetState();
      controller.resetState();

      expect(mockUnsubscribe).toHaveBeenCalledTimes(1);
    });
  });

  describe('metadata', () => {
    it('includes expected state in debug snapshots', () => {
      const { controller } = arrangeMockMessenger();

      expect(
        deriveStateFromMetadata(
          controller.state,
          controller.metadata,
          'includeInDebugSnapshot',
        ),
      ).toMatchInlineSnapshot(`
        {
          "fcmToken": "",
          "isPushEnabled": false,
          "isUpdatingFCMToken": false,
        }
      `);
    });

    it('includes expected state in state logs', () => {
      const { controller } = arrangeMockMessenger();

      expect(
        deriveStateFromMetadata(
          controller.state,
          controller.metadata,
          'includeInStateLogs',
        ),
      ).toMatchInlineSnapshot(`
        {
          "isPushEnabled": false,
        }
      `);
    });

    it('persists expected state', () => {
      const { controller } = arrangeMockMessenger();

      expect(
        deriveStateFromMetadata(
          controller.state,
          controller.metadata,
          'persist',
        ),
      ).toMatchInlineSnapshot(`
        {
          "fcmToken": "",
          "isPushEnabled": false,
        }
      `);
    });

    it('includes expected state in UI', () => {
      const { controller } = arrangeMockMessenger();

      expect(
        deriveStateFromMetadata(
          controller.state,
          controller.metadata,
          'usedInUi',
        ),
      ).toMatchInlineSnapshot(`
        {
          "fcmToken": "",
          "isPushEnabled": false,
          "isUpdatingFCMToken": false,
        }
      `);
    });
  });
});

/**
 * Jest Mock Utility - mock messenger
 *
 * @param controllerConfig - provide a partial override controller config for testing
 * @returns a mock messenger and other helpful mocks
 */
function arrangeMockMessenger(
  controllerConfig?: Partial<
    ControllerConfig & {
      state?: Partial<NotificationServicesPushController['state']>;
    }
  >,
): {
  controller: NotificationServicesPushController;
  initialState: NotificationServicesPushController['state'];
  messenger: NotificationServicesPushControllerMessenger;
} {
  const { state: stateOverride, ...configOverride } = controllerConfig ?? {};

  const config: ControllerConfig = {
    isPushFeatureEnabled: true,
    pushService: {
      createRegToken: vi.fn(),
      deleteRegToken: vi.fn(),
      subscribeToPushNotifications: vi.fn(),
    },
    platform: 'extension',
    ...configOverride,
  };

  const state = { ...pushDefaultState, ...stateOverride };

  const messenger = buildPushPlatformNotificationsControllerMessenger();
  const controller = new NotificationServicesPushController({
    messenger,
    state,
    env: {} as PushNotificationEnv,
    config,
  });

  return {
    controller,
    initialState: controller.state,
    messenger,
  };
}

/**
 * Jest Mock Utility - mock auth get bearer token
 *
 * @param messenger - mock messenger
 * @returns mock getBearerAuth function
 */
function mockAuthBearerTokenCall(
  messenger: NotificationServicesPushControllerMessenger,
): Mock<
  AuthenticationController.AuthenticationControllerGetBearerTokenAction['handler']
> {
  type Fn =
    AuthenticationController.AuthenticationControllerGetBearerTokenAction['handler'];
  const mockAuthGetBearerToken = vi.fn<Fn>().mockResolvedValue(MOCK_JWT);

  vi.spyOn(messenger, 'call').mockImplementation((...args) => {
    const [actionType] = args;
    if (actionType === 'AuthenticationController:getBearerToken') {
      return mockAuthGetBearerToken();
    }

    throw new Error('MOCK - unsupported messenger call mock');
  });

  return mockAuthGetBearerToken;
}
