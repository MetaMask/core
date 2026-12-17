import { deriveStateFromMetadata } from '@metamask/base-controller';
import type {
  ConfigRegistryControllerGetStateAction,
  ConfigRegistryControllerStateChangedEvent,
} from '@metamask/config-registry-controller';
import type {
  GeolocationControllerGetGeolocationDataAction,
  GeolocationData,
} from '@metamask/geolocation-controller';
import { Messenger, MOCK_ANY_NAMESPACE } from '@metamask/messenger';
import type { MockAnyNamespace } from '@metamask/messenger';
import type { Json } from '@metamask/type-utils';
import { describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';

import { isValidUUIDv4 } from './analyticsControllerStateValidator.js';
import {
  AnalyticsController,
  AnalyticsPlatformAdapterSetupError,
  AnalyticsPurpose,
  DEFAULT_ERROR_TRACKING_OPTIONS,
  ERROR_OCCURRED_EVENT_NAME,
  EVENT_FRAGMENT_MAX_AGE,
  getDefaultAnalyticsControllerState,
  analyticsControllerSelectors,
} from './index.js';
import type {
  AnalyticsControllerMessenger,
  AnalyticsControllerActions,
  AnalyticsControllerEvents,
  AnalyticsPlatformAdapter,
  AnalyticsDeliveryOptions,
  AnalyticsTrackingEvent,
  AnalyticsControllerState,
  AnalyticsContext,
  AnalyticsEventFragment,
} from './index.js';

/**
 * The full set of actions the controller's messenger deals with, including the
 * geolocation action the controller calls on other messengers.
 */
type AnalyticsControllerTestActions =
  | AnalyticsControllerActions
  | GeolocationControllerGetGeolocationDataAction
  | ConfigRegistryControllerGetStateAction;

type SetupControllerOptions = {
  state: Partial<AnalyticsControllerState> &
    Pick<AnalyticsControllerState, 'analyticsId'>;
  platformAdapter?: AnalyticsPlatformAdapter;
  isAnonymousEventsFeatureEnabled?: boolean;
  isEventQueuePersistenceEnabled?: boolean;
  isPreConsentQueueEnabled?: boolean;
  isGeolocationEnabled?: boolean;
  isEventFragmentsEnabled?: boolean;
  /**
   * Geolocation returned by the mocked `GeolocationController` action.
   * Defaults to unknown geolocation so that events are not enriched.
   */
  geolocation?: Partial<GeolocationData>;
  /**
   * Handler for the mocked `GeolocationController` action. Takes precedence
   * over `geolocation`.
   */
  geolocationHandler?: () => Promise<GeolocationData>;
  /**
   * When true, the `GeolocationController` action is not registered, mimicking
   * a client that has not wired up geolocation.
   */
  omitGeolocationAction?: boolean;
  /**
   * When true, {@link AnalyticsController.init} is not called automatically.
   */
  skipInit?: boolean;
};

type SetupControllerReturn = {
  controller: AnalyticsController;
  messenger: AnalyticsControllerMessenger;
};

/**
 * Registers a no-op `ConfigRegistryController:getState` action handler on a
 * root messenger and delegates it to a child messenger.
 *
 * @param rootMessenger - The root messenger to register the handler on.
 * @param childMessenger - The child messenger to delegate the action to.
 */
function registerConfigRegistryMock(
  rootMessenger: Messenger<
    MockAnyNamespace,
    AnalyticsControllerTestActions,
    AnalyticsControllerEvents
  >,
  childMessenger: Messenger<
    'AnalyticsController',
    AnalyticsControllerTestActions,
    AnalyticsControllerEvents,
    typeof rootMessenger
  >,
): void {
  rootMessenger.registerActionHandler(
    'ConfigRegistryController:getState',
    () => ({
      configs: { networks: {}, eventsConfig: null },
      version: null,
      lastFetched: null,
      etag: null,
    }),
  );
  rootMessenger.delegate({
    actions: ['ConfigRegistryController:getState'],
    messenger: childMessenger,
  });
}

/**
 * Builds complete geolocation data from a partial fixture.
 *
 * @param data - The known geolocation fields.
 * @returns The geolocation data with unknown fields set to null.
 */
function buildGeolocationData(
  data: Partial<GeolocationData> = {},
): GeolocationData {
  return { country: null, region: null, timezone: null, ...data };
}

type MockAnalyticsPlatformAdapter = AnalyticsPlatformAdapter & {
  track: Mock;
  identify: Mock;
  view: Mock;
  onSetupCompleted: Mock;
};

/**
 * Sets up an AnalyticsController for testing.
 *
 * @param options - Controller options
 * @param options.state - Controller state (analyticsId required)
 * @param options.platformAdapter - Optional platform adapter
 * @param options.isAnonymousEventsFeatureEnabled - Optional anonymous events feature flag (default: false)
 * @param options.isEventQueuePersistenceEnabled - Optional event queue persistence flag (default: false)
 * @param options.isPreConsentQueueEnabled - Optional pre-consent queue flag (default: false)
 * @param options.isGeolocationEnabled - Optional geolocation enrichment flag (default: true)
 * @param options.isEventFragmentsEnabled - Optional event fragments flag (default: false)
 * @param options.geolocation - Optional geolocation returned by the mocked geolocation action
 * @param options.geolocationHandler - Optional handler for the mocked geolocation action
 * @param options.omitGeolocationAction - When true, the geolocation action is not registered
 * @param options.skipInit - When true, init is not called automatically
 * @returns The controller and messenger
 */
async function setupController(
  options: SetupControllerOptions,
): Promise<SetupControllerReturn> {
  const {
    state,
    platformAdapter,
    isAnonymousEventsFeatureEnabled = false,
    isEventQueuePersistenceEnabled = false,
    isPreConsentQueueEnabled = false,
    isGeolocationEnabled = true,
    isEventFragmentsEnabled = false,
    geolocation,
    geolocationHandler,
    omitGeolocationAction = false,
    skipInit = false,
  } = options;

  const adapter =
    platformAdapter ??
    ({
      track: vi.fn(),
      identify: vi.fn(),
      view: vi.fn(),
      onSetupCompleted: vi.fn(),
    } satisfies AnalyticsPlatformAdapter);

  const rootMessenger = new Messenger<
    MockAnyNamespace,
    AnalyticsControllerTestActions,
    AnalyticsControllerEvents
  >({ namespace: MOCK_ANY_NAMESPACE });

  const analyticsControllerMessenger = new Messenger<
    'AnalyticsController',
    AnalyticsControllerTestActions,
    AnalyticsControllerEvents,
    typeof rootMessenger
  >({
    namespace: 'AnalyticsController',
    parent: rootMessenger,
  });

  registerConfigRegistryMock(rootMessenger, analyticsControllerMessenger);

  if (!omitGeolocationAction) {
    rootMessenger.registerActionHandler(
      'GeolocationController:getGeolocationData',
      geolocationHandler ??
        ((): Promise<GeolocationData> =>
          Promise.resolve(buildGeolocationData(geolocation))),
    );
    rootMessenger.delegate({
      actions: ['GeolocationController:getGeolocationData'],
      messenger: analyticsControllerMessenger,
    });
  }

  const controller = new AnalyticsController({
    messenger: analyticsControllerMessenger,
    platformAdapter: adapter,
    state,
    isAnonymousEventsFeatureEnabled,
    isEventQueuePersistenceEnabled,
    isPreConsentQueueEnabled,
    isGeolocationEnabled,
    isEventFragmentsEnabled,
  });

  if (!skipInit) {
    await controller.init();
  }

  return {
    controller,
    messenger: analyticsControllerMessenger,
  };
}

/**
 * Creates a test analytics tracking event.
 *
 * @param name - Event name
 * @param properties - Event properties
 * @param sensitiveProperties - Sensitive properties
 * @param saveDataRecording - Whether to save data recording flag
 * @returns A test tracking event
 */
function createTestEvent(
  name: string,
  properties: Record<string, unknown> = {},
  sensitiveProperties: Record<string, unknown> = {},
  saveDataRecording = true,
): AnalyticsTrackingEvent {
  const hasProps =
    Object.keys(properties).length > 0 ||
    Object.keys(sensitiveProperties).length > 0;

  return {
    name,
    properties: properties as AnalyticsTrackingEvent['properties'],
    sensitiveProperties:
      sensitiveProperties as AnalyticsTrackingEvent['sensitiveProperties'],
    saveDataRecording,
    hasProperties: hasProps,
  };
}

/**
 * Creates a mock platform adapter for testing.
 *
 * @returns A mock AnalyticsPlatformAdapter
 */
function createMockAdapter(): MockAnalyticsPlatformAdapter {
  return {
    track: vi.fn(),
    identify: vi.fn(),
    view: vi.fn(),
    onSetupCompleted: vi.fn(),
  };
}

/**
 * Expected context with allowed analytics purposes and optional config version.
 *
 * @param preferences - Allowed purposes for the event.
 * @param preferences.product - Whether product analytics use is allowed.
 * @param preferences.marketing - Whether marketing use is allowed.
 * @param context - Optional caller context to merge.
 * @param version - Optional events config version.
 * @returns Context including Segment consent category preferences.
 */
function withPurposeConsent(
  preferences: { product: boolean; marketing: boolean },
  context: AnalyticsContext = {},
  version?: string,
): AnalyticsContext {
  return {
    ...context,
    consent: {
      categoryPreferences: preferences,
    },
    ...(version === undefined ? {} : { eventsConfigVersion: version }),
  };
}

/**
 * Gets delivery options from a mock adapter call.
 *
 * @param mock - The mock adapter method.
 * @param callIndex - The call index.
 * @returns Delivery options from the call.
 */
function getDeliveryOptions(
  mock: Mock,
  callIndex = 0,
): AnalyticsDeliveryOptions {
  return mock.mock.calls[callIndex][3] as AnalyticsDeliveryOptions;
}

describe('AnalyticsController', () => {
  describe('getDefaultAnalyticsControllerState', () => {
    it('returns default opt-in preferences without analyticsId', () => {
      const defaults = getDefaultAnalyticsControllerState();

      expect(defaults).toStrictEqual({
        optedIn: false,
        consentDecisionMade: false,
        optedInToMarketing: false,
        marketingConsentDecisionMade: false,
        marketingConsentSyncPending: false,
        marketingCampaignCookieId: null,
      });
      expect('analyticsId' in defaults).toBe(false);
    });

    it('returns the same values on each call (deterministic)', () => {
      const defaults1 = getDefaultAnalyticsControllerState();
      const defaults2 = getDefaultAnalyticsControllerState();

      expect(defaults1).toStrictEqual(defaults2);
    });
  });

  describe('metadata', () => {
    const metadataFixtureState: AnalyticsControllerState = {
      optedIn: true,
      consentDecisionMade: true,
      analyticsId: '6ba7b810-9dad-41d4-80b5-0c4f5a7c1e2d',
    };

    it('includes expected state in debug snapshots', async () => {
      const { controller } = await setupController({
        state: metadataFixtureState,
      });

      expect(
        deriveStateFromMetadata(
          controller.state,
          controller.metadata,
          'includeInDebugSnapshot',
        ),
      ).toMatchInlineSnapshot(`
        {
          "analyticsId": "6ba7b810-9dad-41d4-80b5-0c4f5a7c1e2d",
          "consentDecisionMade": true,
          "marketingCampaignCookieId": null,
          "marketingConsentDecisionMade": false,
          "marketingConsentSyncPending": false,
          "optedIn": true,
          "optedInToMarketing": false,
        }
      `);
    });

    it('includes expected state in state logs', async () => {
      const { controller } = await setupController({
        state: metadataFixtureState,
      });

      expect(
        deriveStateFromMetadata(
          controller.state,
          controller.metadata,
          'includeInStateLogs',
        ),
      ).toMatchInlineSnapshot(`
        {
          "analyticsId": "6ba7b810-9dad-41d4-80b5-0c4f5a7c1e2d",
          "consentDecisionMade": true,
          "marketingCampaignCookieId": null,
          "marketingConsentDecisionMade": false,
          "marketingConsentSyncPending": false,
          "optedIn": true,
          "optedInToMarketing": false,
        }
      `);
    });

    it('persists expected state', async () => {
      const { controller } = await setupController({
        state: metadataFixtureState,
      });

      expect(
        deriveStateFromMetadata(
          controller.state,
          controller.metadata,
          'persist',
        ),
      ).toMatchInlineSnapshot(`
        {
          "analyticsId": "6ba7b810-9dad-41d4-80b5-0c4f5a7c1e2d",
          "consentDecisionMade": true,
          "marketingCampaignCookieId": null,
          "marketingConsentDecisionMade": false,
          "marketingConsentSyncPending": false,
          "optedIn": true,
          "optedInToMarketing": false,
        }
      `);
    });

    it('persists eventQueue but excludes it from logs, snapshots, and UI', async () => {
      const state: AnalyticsControllerState = {
        ...metadataFixtureState,
        eventQueue: {
          'message-id-1': {
            type: 'track',
            eventName: 'test_event',
            messageId: 'message-id-1',
            timestamp: '2026-01-01T00:00:00.000Z',
            properties: {
              sensitive_prop: 'sensitive value',
            },
          },
        },
      };
      const { controller } = await setupController({ state });

      expect(
        deriveStateFromMetadata(
          controller.state,
          controller.metadata,
          'includeInDebugSnapshot',
        ),
      ).not.toHaveProperty('eventQueue');
      expect(
        deriveStateFromMetadata(
          controller.state,
          controller.metadata,
          'includeInStateLogs',
        ),
      ).not.toHaveProperty('eventQueue');
      expect(
        deriveStateFromMetadata(
          controller.state,
          controller.metadata,
          'usedInUi',
        ),
      ).not.toHaveProperty('eventQueue');
      expect(
        deriveStateFromMetadata(
          controller.state,
          controller.metadata,
          'persist',
        ),
      ).toHaveProperty('eventQueue', state.eventQueue);
    });

    it('persists preConsentEventQueue but excludes it from logs, snapshots, and UI', async () => {
      // Undecided + queue enabled, so init() leaves the queue untouched.
      const state: AnalyticsControllerState = {
        ...metadataFixtureState,
        optedIn: false,
        consentDecisionMade: false,
        preConsentEventQueue: {
          'message-id-1': {
            type: 'track',
            eventName: 'test_event',
            messageId: 'message-id-1',
            timestamp: '2026-01-01T00:00:00.000Z',
            properties: {
              sensitive_prop: 'sensitive value',
            },
          },
        },
      };
      const { controller } = await setupController({
        state,
        isPreConsentQueueEnabled: true,
      });

      expect(
        deriveStateFromMetadata(
          controller.state,
          controller.metadata,
          'includeInDebugSnapshot',
        ),
      ).not.toHaveProperty('preConsentEventQueue');
      expect(
        deriveStateFromMetadata(
          controller.state,
          controller.metadata,
          'includeInStateLogs',
        ),
      ).not.toHaveProperty('preConsentEventQueue');
      expect(
        deriveStateFromMetadata(
          controller.state,
          controller.metadata,
          'usedInUi',
        ),
      ).not.toHaveProperty('preConsentEventQueue');
      expect(
        deriveStateFromMetadata(
          controller.state,
          controller.metadata,
          'persist',
        ),
      ).toHaveProperty('preConsentEventQueue', state.preConsentEventQueue);
    });

    it('persists eventFragments but excludes them from logs, snapshots, and UI', async () => {
      const now = Date.now();
      const state: AnalyticsControllerState = {
        ...metadataFixtureState,
        eventFragments: {
          'signature-1': {
            id: 'signature-1',
            properties: { signature_type: 'personal_sign' },
            sensitiveProperties: { eip712_primary_type: 'Permit' },
            successEvent: 'Signature Approved',
            persist: true,
            createdAt: now,
            lastUpdated: now,
          },
        },
      };
      const { controller } = await setupController({
        state,
        isEventFragmentsEnabled: true,
      });

      expect(
        deriveStateFromMetadata(
          controller.state,
          controller.metadata,
          'includeInDebugSnapshot',
        ),
      ).not.toHaveProperty('eventFragments');
      expect(
        deriveStateFromMetadata(
          controller.state,
          controller.metadata,
          'includeInStateLogs',
        ),
      ).not.toHaveProperty('eventFragments');
      expect(
        deriveStateFromMetadata(
          controller.state,
          controller.metadata,
          'usedInUi',
        ),
      ).not.toHaveProperty('eventFragments');
      expect(
        deriveStateFromMetadata(
          controller.state,
          controller.metadata,
          'persist',
        ),
      ).toHaveProperty('eventFragments', state.eventFragments);
    });

    it('exposes expected state to UI', async () => {
      const { controller } = await setupController({
        state: metadataFixtureState,
      });

      expect(
        deriveStateFromMetadata(
          controller.state,
          controller.metadata,
          'usedInUi',
        ),
      ).toMatchInlineSnapshot(`
        {
          "consentDecisionMade": true,
          "marketingConsentDecisionMade": false,
          "optedIn": true,
          "optedInToMarketing": false,
        }
      `);
    });
  });

  describe('isValidUUIDv4', () => {
    it('returns true for valid UUIDv4', () => {
      expect(isValidUUIDv4('550e8400-e29b-41d4-a716-446655440000')).toBe(true);
      expect(isValidUUIDv4('123e4567-e89b-42d3-a456-426614174000')).toBe(true);
      expect(isValidUUIDv4('00000000-0000-4000-8000-000000000000')).toBe(true);
    });

    it('returns false for invalid UUIDs', () => {
      expect(isValidUUIDv4('')).toBe(false);
      // Wrong version (not 4)
      expect(isValidUUIDv4('550e8400-e29b-11d4-a716-446655440000')).toBe(false);
      // Wrong variant (not 8/9/a/b)
      expect(isValidUUIDv4('550e8400-e29b-41d4-0716-446655440000')).toBe(false);
      // Too short
      expect(isValidUUIDv4('550e8400-e29b-41d4-a716-44665544000')).toBe(false);
      // Invalid characters
      expect(isValidUUIDv4('550e8400-e29b-41d4-a716-44665544000g')).toBe(false);
      // Wrong format
      expect(isValidUUIDv4('not-a-uuid')).toBe(false);
    });

    it('is case insensitive', () => {
      expect(isValidUUIDv4('550E8400-E29B-41D4-A716-446655440000')).toBe(true);
      expect(isValidUUIDv4('550e8400-E29B-41d4-A716-446655440000')).toBe(true);
    });
  });

  describe('constructor', () => {
    it('initializes with provided state including analyticsId', async () => {
      const analyticsId = '550e8400-e29b-41d4-a716-446655440000';
      const { controller } = await setupController({
        state: {
          optedIn: true,
          analyticsId,
        },
      });

      expect(analyticsControllerSelectors.selectEnabled(controller.state)).toBe(
        true,
      );
      expect(controller.state.optedIn).toBe(true);
      expect(controller.state.analyticsId).toBe(analyticsId);
    });

    it('uses default opt-in values when merged with analyticsId', async () => {
      const analyticsId = '6ba7b810-9dad-41d4-80b5-0c4f5a7c1e2d';
      const { controller } = await setupController({
        state: {
          ...getDefaultAnalyticsControllerState(),
          analyticsId,
        },
      });

      expect(controller.state.optedIn).toBe(false);
      expect(controller.state.analyticsId).toBe(analyticsId);
    });

    it('applies default opt-in preferences when only analyticsId is provided', async () => {
      const analyticsId = '6ba7b810-9dad-41d4-80b5-0c4f5a7c1e2d';
      const { controller } = await setupController({
        state: { analyticsId },
      });

      expect(controller.state).toStrictEqual({
        ...getDefaultAnalyticsControllerState(),
        analyticsId,
      });
    });

    it('preserves provided analyticsId (does not generate new one)', async () => {
      const analyticsId = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';
      const { controller: controller1 } = await setupController({
        state: {
          ...getDefaultAnalyticsControllerState(),
          analyticsId,
        },
      });
      const { controller: controller2 } = await setupController({
        state: {
          ...getDefaultAnalyticsControllerState(),
          analyticsId,
        },
      });

      expect(controller1.state.analyticsId).toBe(analyticsId);
      expect(controller2.state.analyticsId).toBe(analyticsId);
      expect(controller1.state.analyticsId).toBe(controller2.state.analyticsId);
    });

    it('uses default isAnonymousEventsFeatureEnabled value when not provided', async () => {
      const mockAdapter = createMockAdapter();
      const analyticsId = '11111111-1111-4111-8111-111111111111';

      const rootMessenger = new Messenger<
        MockAnyNamespace,
        AnalyticsControllerTestActions,
        AnalyticsControllerEvents
      >({ namespace: MOCK_ANY_NAMESPACE });

      const messenger = new Messenger<
        'AnalyticsController',
        AnalyticsControllerTestActions,
        AnalyticsControllerEvents,
        typeof rootMessenger
      >({
        namespace: 'AnalyticsController',
        parent: rootMessenger,
      });

      registerConfigRegistryMock(rootMessenger, messenger);

      // Create controller without isAnonymousEventsFeatureEnabled to test default value
      const controller = new AnalyticsController({
        messenger,
        platformAdapter: mockAdapter,
        state: {
          ...getDefaultAnalyticsControllerState(),
          analyticsId,
          optedIn: true, // Enable tracking for this test
        },
        // isAnonymousEventsFeatureEnabled not provided - should default to false
      });

      await controller.init();

      // Verify default behavior: single event tracked (not split)
      const event = createTestEvent(
        'test_event',
        { prop: 'value' },
        { sensitive_prop: 'sensitive value' },
      );
      controller.trackEvent(event);

      // With default (false), should track single combined event
      expect(mockAdapter.track).toHaveBeenCalledTimes(1);
      expect(mockAdapter.track).toHaveBeenCalledWith(
        'test_event',
        expect.objectContaining({
          prop: 'value',
          sensitive_prop: 'sensitive value',
          anonymous: true,
        }),
        withPurposeConsent({ product: true, marketing: false }),
      );
    });

    it('throws error when analyticsId is missing', () => {
      const adapter = createMockAdapter();

      const rootMessenger = new Messenger<
        MockAnyNamespace,
        AnalyticsControllerTestActions,
        AnalyticsControllerEvents
      >({ namespace: MOCK_ANY_NAMESPACE });

      const messenger = new Messenger<
        'AnalyticsController',
        AnalyticsControllerTestActions,
        AnalyticsControllerEvents,
        typeof rootMessenger
      >({
        namespace: 'AnalyticsController',
        parent: rootMessenger,
      });

      registerConfigRegistryMock(rootMessenger, messenger);

      expect(() => {
        // eslint-disable-next-line no-new
        new AnalyticsController({
          messenger,
          platformAdapter: adapter,
          state: {
            optedIn: false,
          } as AnalyticsControllerState,
          isAnonymousEventsFeatureEnabled: false,
        });
      }).toThrow('Invalid analyticsId');
    });

    it('throws error when analyticsId is invalid format', () => {
      const adapter = createMockAdapter();

      const rootMessenger = new Messenger<
        MockAnyNamespace,
        AnalyticsControllerTestActions,
        AnalyticsControllerEvents
      >({ namespace: MOCK_ANY_NAMESPACE });

      const messenger = new Messenger<
        'AnalyticsController',
        AnalyticsControllerTestActions,
        AnalyticsControllerEvents,
        typeof rootMessenger
      >({
        namespace: 'AnalyticsController',
        parent: rootMessenger,
      });

      registerConfigRegistryMock(rootMessenger, messenger);

      expect(() => {
        // eslint-disable-next-line no-new
        new AnalyticsController({
          messenger,
          platformAdapter: adapter,
          state: {
            optedIn: false,
            analyticsId: 'not-a-valid-uuid',
          },
          isAnonymousEventsFeatureEnabled: false,
        });
      }).toThrow('Invalid analyticsId');
    });

    it('throws error when analyticsId is empty string', () => {
      const adapter = createMockAdapter();

      const rootMessenger = new Messenger<
        MockAnyNamespace,
        AnalyticsControllerTestActions,
        AnalyticsControllerEvents
      >({ namespace: MOCK_ANY_NAMESPACE });

      const messenger = new Messenger<
        'AnalyticsController',
        AnalyticsControllerTestActions,
        AnalyticsControllerEvents,
        typeof rootMessenger
      >({
        namespace: 'AnalyticsController',
        parent: rootMessenger,
      });

      registerConfigRegistryMock(rootMessenger, messenger);

      expect(() => {
        // eslint-disable-next-line no-new
        new AnalyticsController({
          messenger,
          platformAdapter: adapter,
          state: {
            optedIn: false,
            analyticsId: '',
          },
          isAnonymousEventsFeatureEnabled: false,
        });
      }).toThrow('Invalid analyticsId');
    });

    it('accepts non-UUID analyticsId when adapter skipUUIDv4Check is true', async () => {
      const analyticsId = 'not-a-uuid';
      const platformAdapter = {
        ...createMockAdapter(),
        skipUUIDv4Check: true,
      };
      const { controller } = await setupController({
        state: {
          optedIn: false,
          analyticsId,
        },
        platformAdapter,
      });

      expect(controller.state.analyticsId).toBe(analyticsId);
      expect(platformAdapter.onSetupCompleted).toHaveBeenCalledWith(
        analyticsId,
      );
    });

    it('accepts different valid UUIDv4 values', async () => {
      const analyticsId1 = '11111111-1111-4111-8111-111111111111';
      const analyticsId2 = '22222222-2222-4222-9222-222222222222';

      const { controller: controller1 } = await setupController({
        state: {
          ...getDefaultAnalyticsControllerState(),
          analyticsId: analyticsId1,
        },
      });
      const { controller: controller2 } = await setupController({
        state: {
          ...getDefaultAnalyticsControllerState(),
          analyticsId: analyticsId2,
        },
      });

      expect(controller1.state.analyticsId).toBe(analyticsId1);
      expect(controller2.state.analyticsId).toBe(analyticsId2);
    });
  });

  describe('init', () => {
    it('calls onSetupCompleted lifecycle hook', async () => {
      const mockAdapter = createMockAdapter();
      const analyticsId = '11111111-1111-4111-8111-111111111111';

      const rootMessenger = new Messenger<
        MockAnyNamespace,
        AnalyticsControllerTestActions,
        AnalyticsControllerEvents
      >({ namespace: MOCK_ANY_NAMESPACE });

      const messenger = new Messenger<
        'AnalyticsController',
        AnalyticsControllerTestActions,
        AnalyticsControllerEvents,
        typeof rootMessenger
      >({
        namespace: 'AnalyticsController',
        parent: rootMessenger,
      });

      registerConfigRegistryMock(rootMessenger, messenger);

      const controller = new AnalyticsController({
        messenger,
        platformAdapter: mockAdapter,
        state: {
          ...getDefaultAnalyticsControllerState(),
          analyticsId,
        },
        isAnonymousEventsFeatureEnabled: false,
      });

      const onSetupCompletedSpy = vi.spyOn(mockAdapter, 'onSetupCompleted');
      expect(onSetupCompletedSpy).not.toHaveBeenCalled();

      await controller.init();

      expect(onSetupCompletedSpy).toHaveBeenCalledTimes(1);
      expect(onSetupCompletedSpy).toHaveBeenCalledWith(analyticsId);
    });

    it('only calls onSetupCompleted one time even if called multiple times', async () => {
      const mockAdapter = createMockAdapter();
      const analyticsId = '22222222-2222-4222-9222-222222222222';

      const rootMessenger = new Messenger<
        MockAnyNamespace,
        AnalyticsControllerTestActions,
        AnalyticsControllerEvents
      >({ namespace: MOCK_ANY_NAMESPACE });

      const messenger = new Messenger<
        'AnalyticsController',
        AnalyticsControllerTestActions,
        AnalyticsControllerEvents,
        typeof rootMessenger
      >({
        namespace: 'AnalyticsController',
        parent: rootMessenger,
      });

      registerConfigRegistryMock(rootMessenger, messenger);

      const controller = new AnalyticsController({
        messenger,
        platformAdapter: mockAdapter,
        state: {
          ...getDefaultAnalyticsControllerState(),
          analyticsId,
        },
        isAnonymousEventsFeatureEnabled: false,
      });

      const onSetupCompletedSpy = vi.spyOn(mockAdapter, 'onSetupCompleted');

      await controller.init();
      expect(onSetupCompletedSpy).toHaveBeenCalledTimes(1);
      expect(onSetupCompletedSpy).toHaveBeenCalledWith(analyticsId);

      // Calling init() again should not throw and should not call onSetupCompleted again
      await expect(controller.init()).toBeFulfilled();
      expect(onSetupCompletedSpy).toHaveBeenCalledTimes(1);
    });

    it('shares a single in-flight initialization across overlapping init calls', async () => {
      const mockAdapter = createMockAdapter();
      const analyticsId = '33333333-3333-4333-8333-333333333333';

      const rootMessenger = new Messenger<
        MockAnyNamespace,
        AnalyticsControllerTestActions,
        AnalyticsControllerEvents
      >({ namespace: MOCK_ANY_NAMESPACE });

      const messenger = new Messenger<
        'AnalyticsController',
        AnalyticsControllerTestActions,
        AnalyticsControllerEvents,
        typeof rootMessenger
      >({
        namespace: 'AnalyticsController',
        parent: rootMessenger,
      });

      registerConfigRegistryMock(rootMessenger, messenger);

      const controller = new AnalyticsController({
        messenger,
        platformAdapter: mockAdapter,
        state: {
          ...getDefaultAnalyticsControllerState(),
          analyticsId,
        },
      });

      // Call init() twice before the first resolves.
      const first = controller.init();
      const second = controller.init();

      // Overlapping callers share the same in-flight promise, so the second
      // caller cannot observe a premature completion.
      expect(second).toBe(first);

      await Promise.all([first, second]);
      expect(mockAdapter.onSetupCompleted).toHaveBeenCalledTimes(1);
    });

    it('completes setup when the geolocation action is not registered', async () => {
      const mockAdapter = createMockAdapter();
      const analyticsId = '44444444-4444-4444-8444-444444444444';

      const { controller } = await setupController({
        state: {
          ...getDefaultAnalyticsControllerState(),
          analyticsId,
          optedIn: true,
        },
        platformAdapter: mockAdapter,
        omitGeolocationAction: true,
      });

      expect(mockAdapter.onSetupCompleted).toHaveBeenCalledTimes(1);

      controller.trackEvent(createTestEvent('test_event', { prop: 'value' }));

      expect(mockAdapter.track).toHaveBeenCalledWith(
        'test_event',
        expect.any(Object),
        withPurposeConsent({ product: true, marketing: false }),
      );
    });

    it('resolves geolocation before calling onSetupCompleted', async () => {
      const mockAdapter = createMockAdapter();
      const callOrder: string[] = [];

      mockAdapter.onSetupCompleted.mockImplementation(() => {
        callOrder.push('onSetupCompleted');
      });

      await setupController({
        state: {
          ...getDefaultAnalyticsControllerState(),
          analyticsId: '44444444-4444-4444-8444-444444444444',
          optedIn: true,
        },
        platformAdapter: mockAdapter,
        geolocationHandler: async () => {
          callOrder.push('getGeolocationData');
          return buildGeolocationData({ country: 'US' });
        },
      });

      expect(callOrder).toStrictEqual([
        'getGeolocationData',
        'onSetupCompleted',
      ]);
    });

    it('ignores errors thrown by onSetupCompleted', async () => {
      const mockAdapter = createMockAdapter();
      const cause = new Error(
        'MetaMetricsPrivacySegmentPlugin configure failed',
      );
      const error = new AnalyticsPlatformAdapterSetupError(
        'Failed to add privacy plugin to Segment client',
        cause,
      );
      vi.spyOn(mockAdapter, 'onSetupCompleted').mockImplementation(() => {
        throw error;
      });

      const analyticsId = '55555555-5555-4555-9555-555555555555';

      const rootMessenger = new Messenger<
        MockAnyNamespace,
        AnalyticsControllerTestActions,
        AnalyticsControllerEvents
      >({ namespace: MOCK_ANY_NAMESPACE });

      const messenger = new Messenger<
        'AnalyticsController',
        AnalyticsControllerTestActions,
        AnalyticsControllerEvents,
        typeof rootMessenger
      >({
        namespace: 'AnalyticsController',
        parent: rootMessenger,
      });

      registerConfigRegistryMock(rootMessenger, messenger);

      const controller = new AnalyticsController({
        messenger,
        platformAdapter: mockAdapter,
        state: {
          ...getDefaultAnalyticsControllerState(),
          analyticsId,
        },
        isAnonymousEventsFeatureEnabled: false,
      });

      await expect(controller.init()).toBeFulfilled();

      expect(controller).toBeDefined();
      expect(mockAdapter.onSetupCompleted).toHaveBeenCalledTimes(1);
      expect(controller.state.analyticsId).toBeDefined();
    });
  });

  describe('fetchEventsConfig (via init)', () => {
    const analyticsId = '77777777-7777-4777-a777-777777777777';

    function buildConfigRegistryState(
      eventsConfig: Record<string, unknown> | null = null,
    ): ReturnType<ConfigRegistryControllerGetStateAction['handler']> {
      return {
        configs: {
          networks: {},
          eventsConfig,
        },
        version: null,
        lastFetched: null,
        etag: null,
        eventsConfigEtag: null,
      } as unknown as ReturnType<
        ConfigRegistryControllerGetStateAction['handler']
      >;
    }

    it('loads events config from ConfigRegistryController state during init', async () => {
      const remoteEventsConfig = {
        schemaVersion: '1.0.0',
        version: '4a1153d78e32ac8f9975c5fe40e3526a19497525',
        timestamp: 1761829548000,
        events: {
          SomeEvent: [AnalyticsPurpose.Product],
          MarketingEvent: [AnalyticsPurpose.Marketing],
        },
      };

      const rootMessenger = new Messenger<
        MockAnyNamespace,
        AnalyticsControllerTestActions,
        AnalyticsControllerEvents
      >({ namespace: MOCK_ANY_NAMESPACE });

      const messenger = new Messenger<
        'AnalyticsController',
        AnalyticsControllerTestActions,
        AnalyticsControllerEvents,
        typeof rootMessenger
      >({ namespace: 'AnalyticsController', parent: rootMessenger });

      rootMessenger.registerActionHandler(
        'ConfigRegistryController:getState',
        () => buildConfigRegistryState(remoteEventsConfig),
      );
      rootMessenger.delegate({
        actions: ['ConfigRegistryController:getState'],
        messenger,
      });

      const controller = new AnalyticsController({
        messenger,
        platformAdapter: createMockAdapter(),
        state: { ...getDefaultAnalyticsControllerState(), analyticsId },
      });

      await controller.init();

      expect(controller.state.eventsConfig).toStrictEqual(remoteEventsConfig);
    });

    it('skips update when ConfigRegistryController has no eventsConfig', async () => {
      const rootMessenger = new Messenger<
        MockAnyNamespace,
        AnalyticsControllerTestActions,
        AnalyticsControllerEvents
      >({ namespace: MOCK_ANY_NAMESPACE });

      const messenger = new Messenger<
        'AnalyticsController',
        AnalyticsControllerTestActions,
        AnalyticsControllerEvents,
        typeof rootMessenger
      >({ namespace: 'AnalyticsController', parent: rootMessenger });

      rootMessenger.registerActionHandler(
        'ConfigRegistryController:getState',
        () => buildConfigRegistryState(null),
      );
      rootMessenger.delegate({
        actions: ['ConfigRegistryController:getState'],
        messenger,
      });

      const controller = new AnalyticsController({
        messenger,
        platformAdapter: createMockAdapter(),
        state: { ...getDefaultAnalyticsControllerState(), analyticsId },
      });

      await controller.init();

      expect(controller.state.eventsConfig).toBeUndefined();
    });

    it('skips update when remote version matches current version', async () => {
      const existingEventsConfig = {
        schemaVersion: '1.0.0',
        version: '4a1153d78e32ac8f9975c5fe40e3526a19497525',
        timestamp: 1761829548000,
        events: { OldEvent: [AnalyticsPurpose.Product] },
      };

      const remoteEventsConfig = {
        ...existingEventsConfig,
        events: { NewEvent: [AnalyticsPurpose.Product] },
      };

      const rootMessenger = new Messenger<
        MockAnyNamespace,
        AnalyticsControllerTestActions,
        AnalyticsControllerEvents
      >({ namespace: MOCK_ANY_NAMESPACE });

      const messenger = new Messenger<
        'AnalyticsController',
        AnalyticsControllerTestActions,
        AnalyticsControllerEvents,
        typeof rootMessenger
      >({ namespace: 'AnalyticsController', parent: rootMessenger });

      rootMessenger.registerActionHandler(
        'ConfigRegistryController:getState',
        () => buildConfigRegistryState(remoteEventsConfig),
      );
      rootMessenger.delegate({
        actions: ['ConfigRegistryController:getState'],
        messenger,
      });

      const controller = new AnalyticsController({
        messenger,
        platformAdapter: createMockAdapter(),
        state: {
          ...getDefaultAnalyticsControllerState(),
          analyticsId,
          eventsConfig: existingEventsConfig,
        },
      });

      await controller.init();

      // Events config was not updated because version matches
      expect(controller.state.eventsConfig?.events).toStrictEqual(
        existingEventsConfig.events,
      );
    });

    it('refreshes events config when ConfigRegistryController state changes', async () => {
      type TestEvents =
        | AnalyticsControllerEvents
        | ConfigRegistryControllerStateChangedEvent;

      const initialEventsConfig = {
        schemaVersion: '1.0.0',
        version: '4a1153d78e32ac8f9975c5fe40e3526a19497525',
        timestamp: 1761829548000,
        events: { OldEvent: [AnalyticsPurpose.Product] },
      };

      const updatedEventsConfig = {
        schemaVersion: '1.0.0',
        version: 'b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1',
        timestamp: 1761829549000,
        events: { NewEvent: [AnalyticsPurpose.Marketing] },
      };

      const rootMessenger = new Messenger<
        MockAnyNamespace,
        AnalyticsControllerTestActions,
        TestEvents
      >({ namespace: MOCK_ANY_NAMESPACE });

      const messenger = new Messenger<
        'AnalyticsController',
        AnalyticsControllerTestActions,
        TestEvents,
        typeof rootMessenger
      >({ namespace: 'AnalyticsController', parent: rootMessenger });

      let currentEventsConfig: Record<string, unknown> | null =
        initialEventsConfig;
      rootMessenger.registerActionHandler(
        'ConfigRegistryController:getState',
        () => buildConfigRegistryState(currentEventsConfig),
      );
      rootMessenger.delegate({
        actions: ['ConfigRegistryController:getState'],
        events: ['ConfigRegistryController:stateChanged'],
        messenger,
      });

      const controller = new AnalyticsController({
        messenger,
        platformAdapter: createMockAdapter(),
        state: { ...getDefaultAnalyticsControllerState(), analyticsId },
      });

      await controller.init();
      expect(controller.state.eventsConfig).toStrictEqual(initialEventsConfig);

      currentEventsConfig = updatedEventsConfig;
      rootMessenger.publish(
        'ConfigRegistryController:stateChanged',
        buildConfigRegistryState(updatedEventsConfig),
        [],
      );

      // Allow the async fetch callback to complete
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(controller.state.eventsConfig).toStrictEqual(updatedEventsConfig);
    });

    it('skips refresh when ConfigRegistryController state changes but eventsConfig version is unchanged', async () => {
      type TestEvents =
        | AnalyticsControllerEvents
        | ConfigRegistryControllerStateChangedEvent;

      const eventsConfig = {
        schemaVersion: '1.0.0',
        version: '4a1153d78e32ac8f9975c5fe40e3526a19497525',
        timestamp: 1761829548000,
        events: { SomeEvent: [AnalyticsPurpose.Product] },
      };

      const rootMessenger = new Messenger<
        MockAnyNamespace,
        AnalyticsControllerTestActions,
        TestEvents
      >({ namespace: MOCK_ANY_NAMESPACE });

      const messenger = new Messenger<
        'AnalyticsController',
        AnalyticsControllerTestActions,
        TestEvents,
        typeof rootMessenger
      >({ namespace: 'AnalyticsController', parent: rootMessenger });

      const getStateMock = vi.fn(() => buildConfigRegistryState(eventsConfig));
      rootMessenger.registerActionHandler(
        'ConfigRegistryController:getState',
        getStateMock,
      );
      rootMessenger.delegate({
        actions: ['ConfigRegistryController:getState'],
        events: ['ConfigRegistryController:stateChanged'],
        messenger,
      });

      const controller = new AnalyticsController({
        messenger,
        platformAdapter: createMockAdapter(),
        state: { ...getDefaultAnalyticsControllerState(), analyticsId },
      });

      await controller.init();
      const eventsConfigAfterInit = controller.state.eventsConfig;

      // Publish a state change with the same eventsConfig version
      rootMessenger.publish(
        'ConfigRegistryController:stateChanged',
        buildConfigRegistryState(eventsConfig),
        [],
      );

      await new Promise((resolve) => setTimeout(resolve, 0));

      // eventsConfig state should not have changed since version is unchanged
      expect(controller.state.eventsConfig).toStrictEqual(
        eventsConfigAfterInit,
      );
    });
  });

  describe('trackEvent', () => {
    it('calls platform adapter to track event when enabled', async () => {
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          optedIn: true,
          analyticsId: '66666666-6666-4666-a666-666666666666',
        },
        platformAdapter: mockAdapter,
      });

      const event = createTestEvent('test_event', { prop: 'value' });
      controller.trackEvent(event);

      expect(mockAdapter.track).toHaveBeenCalledWith(
        'test_event',
        { prop: 'value' },
        withPurposeConsent({ product: true, marketing: false }),
      );
    });

    it('forwards context to the platform adapter', async () => {
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          optedIn: true,
          analyticsId: '77777777-7777-4777-b777-777777777777',
        },
        platformAdapter: mockAdapter,
      });

      const event = createTestEvent('test_event', { prop: 'value' });
      const context: AnalyticsContext = {
        page: { title: 'Unit test' },
      };

      controller.trackEvent(event, context);

      expect(mockAdapter.track).toHaveBeenCalledWith(
        'test_event',
        { prop: 'value' },
        withPurposeConsent({ product: true, marketing: false }, context),
      );
    });

    it('forwards context when tracking an event without properties', async () => {
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          optedIn: true,
          analyticsId: '77777777-7777-4777-9777-777777777777',
        },
        platformAdapter: mockAdapter,
      });

      const event = createTestEvent('test_event', {}, {}, true);
      const context: AnalyticsContext = {
        page: { path: '/background-process' },
      };

      controller.trackEvent(event, context);

      expect(mockAdapter.track).toHaveBeenCalledWith(
        'test_event',
        undefined,
        withPurposeConsent({ product: true, marketing: false }, context),
      );
    });

    it('tracks event without properties when event has no properties', async () => {
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          optedIn: true,
          analyticsId: '88888888-8888-4888-8888-888888888888',
        },
        platformAdapter: mockAdapter,
      });

      const event = createTestEvent('test_event', {}, {}, true);
      controller.trackEvent(event);

      expect(mockAdapter.track).toHaveBeenCalledWith(
        'test_event',
        undefined,
        withPurposeConsent({ product: true, marketing: false }),
      );
    });

    it('tracks single combined event when isAnonymousEventsFeatureEnabled is disabled', async () => {
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          optedIn: true,
          analyticsId: '99999999-9999-4999-9999-999999999999',
        },
        platformAdapter: mockAdapter,
        isAnonymousEventsFeatureEnabled: false,
      });

      const event = createTestEvent(
        'test_event',
        { prop: 'value' },
        { sensitive_prop: 'sensitive value' },
      );
      controller.trackEvent(event);

      expect(mockAdapter.track).toHaveBeenCalledTimes(1);
      expect(mockAdapter.track).toHaveBeenCalledWith(
        'test_event',
        {
          prop: 'value',
          sensitive_prop: 'sensitive value',
          anonymous: true,
        },
        withPurposeConsent({ product: true, marketing: false }),
      );
    });

    it('tracks single combined event when isAnonymousEventsFeatureEnabled is disabled and only sensitiveProperties are present', async () => {
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          optedIn: true,
          analyticsId: 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',
        },
        platformAdapter: mockAdapter,
        isAnonymousEventsFeatureEnabled: false,
      });

      const event = createTestEvent(
        'test_event',
        {},
        { sensitive_prop: 'sensitive value' },
      );
      controller.trackEvent(event);

      expect(mockAdapter.track).toHaveBeenCalledTimes(1);
      expect(mockAdapter.track).toHaveBeenCalledWith(
        'test_event',
        {
          sensitive_prop: 'sensitive value',
          anonymous: true,
        },
        withPurposeConsent({ product: true, marketing: false }),
      );
    });

    it('does not call platform adapter when disabled', async () => {
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          optedIn: false,
          analyticsId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        },
        platformAdapter: mockAdapter,
      });

      const event = createTestEvent('test_event', { prop: 'value' });
      controller.trackEvent(event);

      expect(mockAdapter.track).not.toHaveBeenCalled();
    });

    describe('isAnonymousEventsFeatureEnabled enabled', () => {
      it('tracks regular properties first, then combined event when both regular and sensitive properties are present', async () => {
        const mockAdapter = createMockAdapter();
        const { controller } = await setupController({
          state: {
            optedIn: true,
            analyticsId: '11111111-1111-4111-8111-111111111111',
          },
          platformAdapter: mockAdapter,
          isAnonymousEventsFeatureEnabled: true,
        });

        const event = createTestEvent(
          'test_event',
          { prop: 'value' },
          { sensitive_prop: 'sensitive value' },
        );
        controller.trackEvent(event);

        expect(mockAdapter.track).toHaveBeenCalledTimes(2);
        expect(mockAdapter.track).toHaveBeenNthCalledWith(
          1,
          'test_event',
          { prop: 'value' },
          withPurposeConsent({ product: true, marketing: false }),
        );
        expect(mockAdapter.track).toHaveBeenNthCalledWith(
          2,
          'test_event',
          {
            prop: 'value',
            sensitive_prop: 'sensitive value',
            anonymous: true,
          },
          withPurposeConsent({ product: true, marketing: false }),
        );
      });

      it('forwards context to both events when splitting sensitive events', async () => {
        const mockAdapter = createMockAdapter();
        const { controller } = await setupController({
          state: {
            optedIn: true,
            analyticsId: '11111111-1111-4111-9111-111111111111',
          },
          platformAdapter: mockAdapter,
          isAnonymousEventsFeatureEnabled: true,
        });

        const event = createTestEvent(
          'test_event',
          { prop: 'value' },
          { sensitive_prop: 'sensitive value' },
        );
        const context: AnalyticsContext = {
          app: { name: 'MetaMask' },
        };

        controller.trackEvent(event, context);

        expect(mockAdapter.track).toHaveBeenCalledTimes(2);
        expect(mockAdapter.track).toHaveBeenNthCalledWith(
          1,
          'test_event',
          { prop: 'value' },
          withPurposeConsent({ product: true, marketing: false }, context),
        );
        expect(mockAdapter.track).toHaveBeenNthCalledWith(
          2,
          'test_event',
          {
            prop: 'value',
            sensitive_prop: 'sensitive value',
            anonymous: true,
          },
          withPurposeConsent({ product: true, marketing: false }, context),
        );
      });

      it('tracks regular properties first, then combined event when only sensitive properties are present', async () => {
        const mockAdapter = createMockAdapter();
        const { controller } = await setupController({
          state: {
            optedIn: true,
            analyticsId: '22222222-2222-4222-9222-222222222222',
          },
          platformAdapter: mockAdapter,
          isAnonymousEventsFeatureEnabled: true,
        });

        const event = createTestEvent(
          'test_event',
          {},
          { sensitive_prop: 'sensitive value' },
        );
        controller.trackEvent(event);

        expect(mockAdapter.track).toHaveBeenCalledTimes(2);
        expect(mockAdapter.track).toHaveBeenNthCalledWith(
          1,
          'test_event',
          {},
          withPurposeConsent({ product: true, marketing: false }),
        );
        expect(mockAdapter.track).toHaveBeenNthCalledWith(
          2,
          'test_event',
          {
            sensitive_prop: 'sensitive value',
            anonymous: true,
          },
          withPurposeConsent({ product: true, marketing: false }),
        );
      });

      it('tracks only regular properties when no sensitive properties are present', async () => {
        const mockAdapter = createMockAdapter();
        const { controller } = await setupController({
          state: {
            optedIn: true,
            analyticsId: '33333333-3333-4333-a333-333333333333',
          },
          platformAdapter: mockAdapter,
          isAnonymousEventsFeatureEnabled: true,
        });

        const event = createTestEvent('test_event', { prop: 'value' });
        controller.trackEvent(event);

        expect(mockAdapter.track).toHaveBeenCalledTimes(1);
        expect(mockAdapter.track).toHaveBeenCalledWith(
          'test_event',
          { prop: 'value' },
          withPurposeConsent({ product: true, marketing: false }),
        );
      });

      it('tracks only regular properties when empty sensitive properties are present', async () => {
        const mockAdapter = createMockAdapter();
        const { controller } = await setupController({
          state: {
            optedIn: true,
            analyticsId: '44444444-4444-4444-8444-444444444444',
          },
          platformAdapter: mockAdapter,
          isAnonymousEventsFeatureEnabled: true,
        });

        const event = createTestEvent('test_event', { prop: 'value' }, {});
        controller.trackEvent(event);

        expect(mockAdapter.track).toHaveBeenCalledTimes(1);
        expect(mockAdapter.track).toHaveBeenCalledWith(
          'test_event',
          { prop: 'value' },
          withPurposeConsent({ product: true, marketing: false }),
        );
      });
    });
  });

  describe('identify', () => {
    it('identifies user via platform adapter with traits using current analytics ID', async () => {
      const mockAdapter = createMockAdapter();
      const analyticsId = 'cccccccc-cccc-4ccc-9ccc-cccccccccccc';
      const { controller } = await setupController({
        state: {
          analyticsId,
          optedIn: true,
        },
        platformAdapter: mockAdapter,
      });

      const traits = {
        ENABLE_OPENSEA_API: 'ON',
        NFT_AUTODETECTION: 'ON',
      };

      controller.identify(traits);

      expect(controller.state.analyticsId).toBe(analyticsId);
      expect(mockAdapter.identify).toHaveBeenCalledWith(
        analyticsId,
        traits,
        withPurposeConsent({ product: true, marketing: false }),
      );
    });

    it('identifies user without traits', async () => {
      const mockAdapter = createMockAdapter();
      const analyticsId = 'dddddddd-dddd-4ddd-addd-dddddddddddd';
      const { controller } = await setupController({
        state: {
          analyticsId,
          optedIn: true,
        },
        platformAdapter: mockAdapter,
      });

      controller.identify();

      expect(mockAdapter.identify).toHaveBeenCalledWith(
        analyticsId,
        undefined,
        withPurposeConsent({ product: true, marketing: false }),
      );
    });

    it('forwards context to the platform adapter', async () => {
      const mockAdapter = createMockAdapter();
      const analyticsId = 'dddddddd-dddd-4ddd-9ddd-dddddddddddd';
      const { controller } = await setupController({
        state: {
          analyticsId,
          optedIn: true,
        },
        platformAdapter: mockAdapter,
      });

      const traits = { PLAN: 'pro' };
      const context: AnalyticsContext = {
        locale: 'en',
      };

      controller.identify(traits, context);

      expect(mockAdapter.identify).toHaveBeenCalledWith(
        analyticsId,
        traits,
        withPurposeConsent({ product: true, marketing: false }, context),
      );
    });

    it('does not identify when disabled', async () => {
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          optedIn: false,
          analyticsId: 'eeeeeeee-eeee-4eee-beee-eeeeeeeeeeee',
        },
        platformAdapter: mockAdapter,
      });

      const traits = {
        ENABLE_OPENSEA_API: 'ON',
        NFT_AUTODETECTION: 'ON',
      };

      controller.identify(traits);

      expect(mockAdapter.identify).not.toHaveBeenCalled();
    });
  });

  describe('trackView', () => {
    it('calls platform adapter to track view when enabled', async () => {
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          optedIn: true,
          analyticsId: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
        },
        platformAdapter: mockAdapter,
      });

      controller.trackView('home', { referrer: 'test' });

      expect(mockAdapter.view).toHaveBeenCalledWith(
        'home',
        { referrer: 'test' },
        withPurposeConsent({ product: true, marketing: false }),
      );
    });

    it('forwards context to the platform adapter', async () => {
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          optedIn: true,
          analyticsId: 'ffffffff-ffff-4fff-afff-ffffffffffff',
        },
        platformAdapter: mockAdapter,
      });

      const context: AnalyticsContext = {
        page: { title: 'Settings' },
      };

      controller.trackView('settings', { section: 'security' }, context);

      expect(mockAdapter.view).toHaveBeenCalledWith(
        'settings',
        { section: 'security' },
        withPurposeConsent({ product: true, marketing: false }, context),
      );
    });

    it('does not call platform adapter when disabled', async () => {
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          optedIn: false,
          analyticsId: 'abcdef01-2345-4678-9abc-def012345678',
        },
        platformAdapter: mockAdapter,
      });

      controller.trackView('home');

      expect(mockAdapter.view).not.toHaveBeenCalled();
    });
  });

  describe('geolocation enrichment', () => {
    const analyticsId = '99999999-9999-4999-8999-999999999999';
    const enabledState: AnalyticsControllerState = {
      optedIn: true,
      consentDecisionMade: true,
      analyticsId,
    };
    const fullGeolocation = {
      country: 'US',
      region: 'WA',
      timezone: 'America/Los_Angeles',
    };
    const fullLocationContext = {
      country_code: 'US',
      region: 'WA',
      timezone: 'America/Los_Angeles',
    };

    it('adds country, region, and timezone to the track event context', async () => {
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: enabledState,
        platformAdapter: mockAdapter,
        geolocation: fullGeolocation,
      });

      controller.trackEvent(createTestEvent('test_event', { prop: 'value' }));

      expect(mockAdapter.track).toHaveBeenCalledWith(
        'test_event',
        { prop: 'value' },
        withPurposeConsent(
          { product: true, marketing: false },
          { location: fullLocationContext },
        ),
      );
    });

    it('adds location to events without properties', async () => {
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: enabledState,
        platformAdapter: mockAdapter,
        geolocation: fullGeolocation,
      });

      controller.trackEvent(createTestEvent('test_event'));

      expect(mockAdapter.track).toHaveBeenCalledWith(
        'test_event',
        undefined,
        withPurposeConsent(
          { product: true, marketing: false },
          {
            location: fullLocationContext,
          },
        ),
      );
    });

    it('adds location to identify events', async () => {
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: enabledState,
        platformAdapter: mockAdapter,
        geolocation: fullGeolocation,
      });

      controller.identify({ trait: 'value' });

      expect(mockAdapter.identify).toHaveBeenCalledWith(
        analyticsId,
        { trait: 'value' },
        withPurposeConsent(
          { product: true, marketing: false },
          { location: fullLocationContext },
        ),
      );
    });

    it('adds location to view events', async () => {
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: enabledState,
        platformAdapter: mockAdapter,
        geolocation: fullGeolocation,
      });

      controller.trackView('home');

      expect(mockAdapter.view).toHaveBeenCalledWith(
        'home',
        undefined,
        withPurposeConsent(
          { product: true, marketing: false },
          {
            location: fullLocationContext,
          },
        ),
      );
    });

    it('preserves unrelated caller context', async () => {
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: enabledState,
        platformAdapter: mockAdapter,
        geolocation: fullGeolocation,
      });

      controller.trackEvent(createTestEvent('test_event'), {
        app: { name: 'MetaMask' },
      });

      expect(mockAdapter.track).toHaveBeenCalledWith(
        'test_event',
        undefined,
        withPurposeConsent(
          { product: true, marketing: false },
          {
            app: { name: 'MetaMask' },
            location: fullLocationContext,
          },
        ),
      );
    });

    it('preserves caller location fields the controller does not resolve', async () => {
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: enabledState,
        platformAdapter: mockAdapter,
        geolocation: fullGeolocation,
      });

      controller.trackEvent(createTestEvent('test_event'), {
        location: { city: 'Seattle' },
      });

      expect(mockAdapter.track).toHaveBeenCalledWith(
        'test_event',
        undefined,
        withPurposeConsent(
          { product: true, marketing: false },
          {
            location: { city: 'Seattle', ...fullLocationContext },
          },
        ),
      );
    });

    it('overrides caller location fields the controller resolves', async () => {
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: enabledState,
        platformAdapter: mockAdapter,
        geolocation: fullGeolocation,
      });

      controller.trackEvent(createTestEvent('test_event'), {
        location: { country_code: 'FR' },
      });

      expect(mockAdapter.track).toHaveBeenCalledWith(
        'test_event',
        undefined,
        withPurposeConsent(
          { product: true, marketing: false },
          {
            location: fullLocationContext,
          },
        ),
      );
    });

    it('replaces a non-record caller location', async () => {
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: enabledState,
        platformAdapter: mockAdapter,
        geolocation: fullGeolocation,
      });

      controller.trackEvent(createTestEvent('test_event'), {
        location: 'Seattle',
      });

      expect(mockAdapter.track).toHaveBeenCalledWith(
        'test_event',
        undefined,
        withPurposeConsent(
          { product: true, marketing: false },
          {
            location: fullLocationContext,
          },
        ),
      );
    });

    it('omits fields the geolocation API could not determine', async () => {
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: enabledState,
        platformAdapter: mockAdapter,
        geolocation: { country: 'FR' },
      });

      controller.trackEvent(createTestEvent('test_event'));

      expect(mockAdapter.track).toHaveBeenCalledWith(
        'test_event',
        undefined,
        withPurposeConsent(
          { product: true, marketing: false },
          {
            location: { country_code: 'FR' },
          },
        ),
      );
    });

    it('leaves the context untouched when the geolocation is unknown', async () => {
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: enabledState,
        platformAdapter: mockAdapter,
      });

      controller.trackEvent(createTestEvent('test_event'), {
        app: { name: 'MetaMask' },
      });

      expect(mockAdapter.track).toHaveBeenCalledWith(
        'test_event',
        undefined,
        withPurposeConsent(
          { product: true, marketing: false },
          { app: { name: 'MetaMask' } },
        ),
      );
    });

    it('leaves the context untouched when the geolocation lookup fails', async () => {
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: enabledState,
        platformAdapter: mockAdapter,
        geolocationHandler: () =>
          Promise.reject(new Error('Geolocation fetch failed: 500')),
      });

      controller.trackEvent(createTestEvent('test_event'));

      expect(mockAdapter.track).toHaveBeenCalledWith(
        'test_event',
        undefined,
        withPurposeConsent({ product: true, marketing: false }),
      );
    });

    it('does not resolve geolocation when geolocation enrichment is disabled', async () => {
      const geolocationHandler = vi.fn(() =>
        Promise.resolve(buildGeolocationData(fullGeolocation)),
      );
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: enabledState,
        platformAdapter: mockAdapter,
        isGeolocationEnabled: false,
        geolocationHandler,
      });

      controller.trackEvent(createTestEvent('test_event'));

      expect(geolocationHandler).not.toHaveBeenCalled();
      expect(mockAdapter.track).toHaveBeenCalledWith(
        'test_event',
        undefined,
        withPurposeConsent({ product: true, marketing: false }),
      );
    });

    it('preserves caller context when geolocation enrichment is disabled', async () => {
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: enabledState,
        platformAdapter: mockAdapter,
        isGeolocationEnabled: false,
        geolocation: fullGeolocation,
      });

      controller.trackEvent(createTestEvent('test_event'), {
        location: { city: 'Seattle' },
      });

      expect(mockAdapter.track).toHaveBeenCalledWith(
        'test_event',
        undefined,
        withPurposeConsent(
          { product: true, marketing: false },
          { location: { city: 'Seattle' } },
        ),
      );
    });

    it('omits location from the anonymous payload when the anonymous events feature is enabled', async () => {
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: enabledState,
        platformAdapter: mockAdapter,
        isAnonymousEventsFeatureEnabled: true,
        geolocation: fullGeolocation,
      });

      controller.trackEvent(
        createTestEvent(
          'test_event',
          { prop: 'value' },
          { sensitive_prop: 'sensitive value' },
        ),
      );

      expect(mockAdapter.track).toHaveBeenCalledTimes(2);
      expect(mockAdapter.track).toHaveBeenNthCalledWith(
        1,
        'test_event',
        { prop: 'value' },
        withPurposeConsent(
          { product: true, marketing: false },
          { location: fullLocationContext },
        ),
      );
      expect(mockAdapter.track).toHaveBeenNthCalledWith(
        2,
        'test_event',
        {
          prop: 'value',
          sensitive_prop: 'sensitive value',
          anonymous: true,
        },
        withPurposeConsent({ product: true, marketing: false }),
      );
    });

    it('adds location to the combined payload when the anonymous events feature is disabled', async () => {
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: enabledState,
        platformAdapter: mockAdapter,
        geolocation: fullGeolocation,
      });

      controller.trackEvent(
        createTestEvent(
          'test_event',
          { prop: 'value' },
          { sensitive_prop: 'sensitive value' },
        ),
      );

      expect(mockAdapter.track).toHaveBeenCalledWith(
        'test_event',
        {
          prop: 'value',
          sensitive_prop: 'sensitive value',
          anonymous: true,
        },
        withPurposeConsent(
          { product: true, marketing: false },
          { location: fullLocationContext },
        ),
      );
    });

    it('persists location context through the event queue', async () => {
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: enabledState,
        platformAdapter: mockAdapter,
        isEventQueuePersistenceEnabled: true,
        geolocation: fullGeolocation,
      });

      controller.trackEvent(createTestEvent('test_event'));

      const [queuedEvent] = Object.values(
        controller.state.eventQueue as Record<string, Json>,
      ) as { context?: AnalyticsContext }[];

      expect(queuedEvent.context).toStrictEqual({
        ...withPurposeConsent(
          { product: true, marketing: false },
          {
            location: fullLocationContext,
          },
        ),
      });
    });

    it('defers geolocation to opt-in, then enriches replayed pre-consent events and later events', async () => {
      const geolocationHandler = vi.fn(() =>
        Promise.resolve(buildGeolocationData(fullGeolocation)),
      );
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          optedIn: false,
          consentDecisionMade: false,
          analyticsId,
        },
        platformAdapter: mockAdapter,
        isPreConsentQueueEnabled: true,
        isGeolocationEnabled: true,
        geolocationHandler,
      });

      // While undecided, the event is queued and geolocation is not requested.
      controller.trackEvent(createTestEvent('preconsent_event'));
      expect(mockAdapter.track).not.toHaveBeenCalled();
      expect(geolocationHandler).not.toHaveBeenCalled();

      // optIn resolves geolocation (awaited) before replaying the queue.
      await controller.optIn();
      expect(geolocationHandler).toHaveBeenCalledTimes(1);

      // The replayed pre-consent event is enriched with the location resolved
      // on opt-in.
      expect(mockAdapter.track).toHaveBeenCalledWith(
        'preconsent_event',
        undefined,
        withPurposeConsent(
          { product: true, marketing: false },
          { location: fullLocationContext },
        ),
        expect.any(Object),
      );

      // Events tracked after opt-in are enriched too.
      controller.trackEvent(createTestEvent('postconsent_event'));
      expect(mockAdapter.track).toHaveBeenLastCalledWith(
        'postconsent_event',
        undefined,
        withPurposeConsent(
          { product: true, marketing: false },
          { location: fullLocationContext },
        ),
      );
    });

    it('does not enrich an anonymous pre-consent payload on replay', async () => {
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          optedIn: false,
          consentDecisionMade: false,
          analyticsId,
        },
        platformAdapter: mockAdapter,
        isPreConsentQueueEnabled: true,
        isAnonymousEventsFeatureEnabled: true,
        isGeolocationEnabled: true,
        geolocation: fullGeolocation,
      });

      controller.trackEvent(
        createTestEvent(
          'test_event',
          { prop: 'value' },
          { sensitive_prop: 'sensitive value' },
        ),
      );

      await controller.optIn();

      // The identified payload is enriched...
      expect(mockAdapter.track).toHaveBeenCalledWith(
        'test_event',
        { prop: 'value' },
        withPurposeConsent(
          { product: true, marketing: false },
          { location: fullLocationContext },
        ),
        expect.any(Object),
      );
      // ...but the anonymous payload carries no location.
      expect(mockAdapter.track).toHaveBeenCalledWith(
        'test_event',
        {
          prop: 'value',
          sensitive_prop: 'sensitive value',
          anonymous: true,
        },
        withPurposeConsent({ product: true, marketing: false }),
        expect.any(Object),
      );
    });

    it('does not resolve geolocation at init when the user is not opted in', async () => {
      const geolocationHandler = vi.fn(() =>
        Promise.resolve(buildGeolocationData(fullGeolocation)),
      );
      const mockAdapter = createMockAdapter();
      await setupController({
        state: {
          optedIn: false,
          consentDecisionMade: true,
          analyticsId,
        },
        platformAdapter: mockAdapter,
        isGeolocationEnabled: true,
        geolocationHandler,
      });

      // init awaits geolocation resolution, so if it were going to request
      // location it would have by now.
      expect(geolocationHandler).not.toHaveBeenCalled();
    });

    it('does not replay pre-consent events if consent is reset while geolocation resolves', async () => {
      let resolveGeolocation: (data: GeolocationData) => void = () => undefined;
      const geolocationHandler = vi.fn(
        () =>
          new Promise<GeolocationData>((resolve) => {
            resolveGeolocation = resolve;
          }),
      );
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          optedIn: false,
          consentDecisionMade: false,
          analyticsId,
        },
        platformAdapter: mockAdapter,
        isPreConsentQueueEnabled: true,
        isGeolocationEnabled: true,
        geolocationHandler,
      });

      controller.trackEvent(createTestEvent('preconsent_event'));
      expect(mockAdapter.track).not.toHaveBeenCalled();

      // Opt in, but leave geolocation resolving (do not await yet).
      const optInPromise = controller.optIn();
      expect(geolocationHandler).toHaveBeenCalledTimes(1);

      // The user resets their consent decision before geolocation resolves.
      controller.resetConsentDecision();

      // Geolocation resolves and optIn finishes reconciling.
      resolveGeolocation(buildGeolocationData(fullGeolocation));
      await optInPromise;

      // The pre-consent event is not delivered — the user is undecided again —
      // and it remains queued for a later decision.
      expect(mockAdapter.track).not.toHaveBeenCalled();
      expect(
        Object.values(controller.state.preConsentEventQueue ?? {}),
      ).toHaveLength(1);
    });

    it('still replays pre-consent events if another purpose is opted out while geolocation resolves', async () => {
      let resolveGeolocation: (data: GeolocationData) => void = () => undefined;
      const geolocationHandler = vi.fn(
        () =>
          new Promise<GeolocationData>((resolve) => {
            resolveGeolocation = resolve;
          }),
      );
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          optedIn: false,
          consentDecisionMade: false,
          analyticsId,
        },
        platformAdapter: mockAdapter,
        isPreConsentQueueEnabled: true,
        isGeolocationEnabled: true,
        geolocationHandler,
      });

      controller.trackEvent(createTestEvent('preconsent_event'));
      expect(mockAdapter.track).not.toHaveBeenCalled();

      const optInPromise = controller.optIn();
      expect(geolocationHandler).toHaveBeenCalledTimes(1);

      // Marketing opt-out prunes during the await. Product-eligible pre-consent
      // events must survive until optIn finishes replaying.
      controller.optOutOfMarketing();

      resolveGeolocation(buildGeolocationData(fullGeolocation));
      await optInPromise;

      expect(mockAdapter.track).toHaveBeenCalledTimes(1);
      expect(mockAdapter.track).toHaveBeenCalledWith(
        'preconsent_event',
        undefined,
        withPurposeConsent(
          { product: true, marketing: false },
          { location: fullLocationContext },
        ),
        expect.any(Object),
      );
      expect(controller.state.preConsentEventQueue).toStrictEqual({});
    });
  });

  describe('event queue persistence', () => {
    it('does not create eventQueue when disabled', async () => {
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          optedIn: true,
          analyticsId: '10000000-0000-4000-8000-000000000000',
        },
        platformAdapter: mockAdapter,
      });

      controller.trackEvent(createTestEvent('test_event', { prop: 'value' }));

      expect(controller.state.eventQueue).toBeUndefined();
      expect(mockAdapter.track).toHaveBeenCalledWith(
        'test_event',
        { prop: 'value' },
        withPurposeConsent({ product: true, marketing: false }),
      );
      expect(mockAdapter.track.mock.calls[0]).toHaveLength(3);
    });

    it('persists track payloads until the adapter callback succeeds', async () => {
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          optedIn: true,
          analyticsId: '10000000-0000-4000-8000-000000000001',
        },
        platformAdapter: mockAdapter,
        isEventQueuePersistenceEnabled: true,
      });

      controller.trackEvent(createTestEvent('test_event', { prop: 'value' }));

      const deliveryOptions = getDeliveryOptions(mockAdapter.track);
      expect(deliveryOptions).toStrictEqual({
        messageId: expect.any(String),
        timestamp: expect.any(Date),
        callback: expect.any(Function),
      });
      expect(controller.state.eventQueue).toStrictEqual({
        [deliveryOptions.messageId as string]: {
          type: 'track',
          eventName: 'test_event',
          messageId: deliveryOptions.messageId,
          timestamp: deliveryOptions.timestamp?.toISOString(),
          properties: { prop: 'value' },
          context: withPurposeConsent({ product: true, marketing: false }),
          eventPurposes: [AnalyticsPurpose.Product],
        },
      });

      deliveryOptions.callback?.();

      expect(controller.state.eventQueue).toStrictEqual({});
    });

    it('ignores duplicate successful delivery callbacks', async () => {
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          optedIn: true,
          analyticsId: '10000000-0000-4000-8000-000000000011',
        },
        platformAdapter: mockAdapter,
        isEventQueuePersistenceEnabled: true,
      });

      controller.trackEvent(createTestEvent('test_event', { prop: 'value' }));

      const deliveryOptions = getDeliveryOptions(mockAdapter.track);
      deliveryOptions.callback?.();

      expect(() => deliveryOptions.callback?.()).not.toThrow();
      expect(controller.state.eventQueue).toStrictEqual({});
    });

    it('clears queued payloads when the adapter callback receives an error', async () => {
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          optedIn: true,
          analyticsId: '10000000-0000-4000-8000-000000000002',
        },
        platformAdapter: mockAdapter,
        isEventQueuePersistenceEnabled: true,
      });

      controller.trackEvent(createTestEvent('test_event', { prop: 'value' }));

      const deliveryOptions = getDeliveryOptions(mockAdapter.track);
      deliveryOptions.callback?.(new Error('Segment failed'));

      expect(controller.state.eventQueue).toStrictEqual({});
    });

    it('keeps queued payloads when the platform adapter throws', async () => {
      const mockAdapter = createMockAdapter();
      vi.spyOn(mockAdapter, 'track').mockImplementation(() => {
        throw new Error('Segment failed');
      });
      const { controller } = await setupController({
        state: {
          optedIn: true,
          analyticsId: '10000000-0000-4000-8000-000000000003',
        },
        platformAdapter: mockAdapter,
        isEventQueuePersistenceEnabled: true,
      });

      expect(() =>
        controller.trackEvent(createTestEvent('test_event', { prop: 'value' })),
      ).not.toThrow();

      const [messageId] = Object.keys(controller.state.eventQueue ?? {});

      expect(controller.state.eventQueue).toHaveProperty(messageId);
      expect(controller.state.eventQueue?.[messageId]).toMatchObject({
        type: 'track',
        eventName: 'test_event',
        properties: { prop: 'value' },
      });
    });

    it('passes mutable clones of queued payload data to the platform adapter', async () => {
      const mockAdapter = createMockAdapter();
      let adapterMutationCompleted = false;
      vi.spyOn(mockAdapter, 'track').mockImplementation(
        (_eventName, properties, context) => {
          (
            properties as { nested: { adapterNormalized?: boolean } }
          ).nested.adapterNormalized = true;
          (
            context as { page: { adapterNormalized?: boolean } }
          ).page.adapterNormalized = true;
          adapterMutationCompleted = true;
        },
      );
      const { controller } = await setupController({
        state: {
          optedIn: true,
          analyticsId: '10000000-0000-4000-8000-000000000012',
        },
        platformAdapter: mockAdapter,
        isEventQueuePersistenceEnabled: true,
      });
      const context: AnalyticsContext = {
        page: { title: 'Unit test' },
      };

      controller.trackEvent(
        createTestEvent('test_event', { nested: { prop: 'value' } }),
        context,
      );

      const [messageId] = Object.keys(controller.state.eventQueue ?? {});

      expect(adapterMutationCompleted).toBe(true);
      expect(controller.state.eventQueue?.[messageId]).toMatchObject({
        type: 'track',
        eventName: 'test_event',
        properties: { nested: { prop: 'value' } },
        context: { page: { title: 'Unit test' } },
      });
      expect(controller.state.eventQueue?.[messageId]).not.toHaveProperty(
        'properties.nested.adapterNormalized',
      );
      expect(controller.state.eventQueue?.[messageId]).not.toHaveProperty(
        'context.page.adapterNormalized',
      );
    });

    it('queues both track payloads when anonymous events split sensitive properties', async () => {
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          optedIn: true,
          analyticsId: '10000000-0000-4000-8000-000000000004',
        },
        platformAdapter: mockAdapter,
        isAnonymousEventsFeatureEnabled: true,
        isEventQueuePersistenceEnabled: true,
      });

      controller.trackEvent(
        createTestEvent(
          'test_event',
          { prop: 'value' },
          { sensitive_prop: 'sensitive value' },
        ),
      );

      const identifiedOptions = getDeliveryOptions(mockAdapter.track, 0);
      const anonymousOptions = getDeliveryOptions(mockAdapter.track, 1);

      expect(anonymousOptions.messageId).not.toBe(identifiedOptions.messageId);
      expect(anonymousOptions.messageId).toStrictEqual(expect.any(String));
      expect(Object.keys(controller.state.eventQueue ?? {})).toHaveLength(2);

      identifiedOptions.callback?.();

      expect(controller.state.eventQueue).not.toHaveProperty(
        identifiedOptions.messageId as string,
      );
      expect(controller.state.eventQueue).toHaveProperty(
        anonymousOptions.messageId as string,
      );

      anonymousOptions.callback?.();

      expect(controller.state.eventQueue).toStrictEqual({});
    });

    it('persists identify and view payloads until their callbacks succeed', async () => {
      const mockAdapter = createMockAdapter();
      const analyticsId = '10000000-0000-4000-8000-000000000005';
      const { controller } = await setupController({
        state: {
          optedIn: true,
          analyticsId,
        },
        platformAdapter: mockAdapter,
        isEventQueuePersistenceEnabled: true,
      });

      const identifyContext: AnalyticsContext = {
        app: { name: 'MetaMask' },
      };
      const viewContext: AnalyticsContext = {
        page: { title: 'Home' },
      };

      controller.identify({ trait: 'value' }, identifyContext);
      controller.trackView('home', { referrer: 'test' }, viewContext);

      const identifyOptions = getDeliveryOptions(mockAdapter.identify);
      const viewOptions = getDeliveryOptions(mockAdapter.view);

      expect(mockAdapter.identify).toHaveBeenCalledWith(
        analyticsId,
        { trait: 'value' },
        withPurposeConsent(
          { product: true, marketing: false },
          identifyContext,
        ),
        expect.objectContaining({ messageId: identifyOptions.messageId }),
      );
      expect(mockAdapter.view).toHaveBeenCalledWith(
        'home',
        { referrer: 'test' },
        withPurposeConsent({ product: true, marketing: false }, viewContext),
        expect.objectContaining({ messageId: viewOptions.messageId }),
      );
      expect(controller.state.eventQueue).toMatchObject({
        [identifyOptions.messageId as string]: {
          context: withPurposeConsent(
            { product: true, marketing: false },
            identifyContext,
          ),
        },
        [viewOptions.messageId as string]: {
          context: withPurposeConsent(
            { product: true, marketing: false },
            viewContext,
          ),
        },
      });
      expect(Object.keys(controller.state.eventQueue ?? {})).toHaveLength(2);

      identifyOptions.callback?.();
      viewOptions.callback?.();

      expect(controller.state.eventQueue).toStrictEqual({});
    });

    it('queues track, identify, and view payloads without optional properties', async () => {
      const mockAdapter = createMockAdapter();
      const analyticsId = '10000000-0000-4000-8000-000000000010';
      const { controller } = await setupController({
        state: {
          optedIn: true,
          analyticsId,
        },
        platformAdapter: mockAdapter,
        isEventQueuePersistenceEnabled: true,
      });

      controller.trackEvent(createTestEvent('test_event'));
      controller.identify();
      controller.trackView('home');

      const trackOptions = getDeliveryOptions(mockAdapter.track);
      const identifyOptions = getDeliveryOptions(mockAdapter.identify);
      const viewOptions = getDeliveryOptions(mockAdapter.view);

      expect(controller.state.eventQueue).toStrictEqual({
        [trackOptions.messageId as string]: {
          type: 'track',
          eventName: 'test_event',
          messageId: trackOptions.messageId,
          timestamp: trackOptions.timestamp?.toISOString(),
          context: withPurposeConsent({ product: true, marketing: false }),
          eventPurposes: [AnalyticsPurpose.Product],
        },
        [identifyOptions.messageId as string]: {
          type: 'identify',
          userId: analyticsId,
          messageId: identifyOptions.messageId,
          timestamp: identifyOptions.timestamp?.toISOString(),
          context: withPurposeConsent({ product: true, marketing: false }),
          eventPurposes: [AnalyticsPurpose.Product],
        },
        [viewOptions.messageId as string]: {
          type: 'view',
          name: 'home',
          messageId: viewOptions.messageId,
          timestamp: viewOptions.timestamp?.toISOString(),
          context: withPurposeConsent({ product: true, marketing: false }),
          eventPurposes: [AnalyticsPurpose.Product],
        },
      });
    });

    it('replays queued track, identify, and view events during init when enabled and opted in', async () => {
      const mockAdapter = createMockAdapter();
      const analyticsId = '10000000-0000-4000-8000-000000000006';
      const trackEvent = {
        type: 'track' as const,
        eventName: 'test_event',
        messageId: 'track-message-id',
        timestamp: '2026-01-01T00:00:00.000Z',
        properties: { prop: 'value' },
      };
      const identifyEvent = {
        type: 'identify' as const,
        userId: analyticsId,
        messageId: 'identify-message-id',
        timestamp: '2026-01-01T00:00:01.000Z',
        traits: { trait: 'value' },
      };
      const viewEvent = {
        type: 'view' as const,
        name: 'home',
        messageId: 'view-message-id',
        timestamp: '2026-01-01T00:00:02.000Z',
        properties: { referrer: 'test' },
      };

      await setupController({
        state: {
          optedIn: true,
          analyticsId,
          eventQueue: {
            'track-message-id': trackEvent,
            'identify-message-id': identifyEvent,
            'view-message-id': viewEvent,
          },
        },
        platformAdapter: mockAdapter,
        isEventQueuePersistenceEnabled: true,
      });

      expect(mockAdapter.track).toHaveBeenCalledWith(
        'test_event',
        { prop: 'value' },
        withPurposeConsent({ product: true, marketing: false }),
        expect.objectContaining({
          messageId: 'track-message-id',
          timestamp: new Date(trackEvent.timestamp),
          callback: expect.any(Function),
        }),
      );
      expect(mockAdapter.identify).toHaveBeenCalledWith(
        analyticsId,
        { trait: 'value' },
        withPurposeConsent({ product: true, marketing: false }),
        expect.objectContaining({
          messageId: 'identify-message-id',
          timestamp: new Date(identifyEvent.timestamp),
          callback: expect.any(Function),
        }),
      );
      expect(mockAdapter.view).toHaveBeenCalledWith(
        'home',
        { referrer: 'test' },
        withPurposeConsent({ product: true, marketing: false }),
        expect.objectContaining({
          messageId: 'view-message-id',
          timestamp: new Date(viewEvent.timestamp),
          callback: expect.any(Function),
        }),
      );
    });

    it('does not replay queued events when queue persistence is disabled', async () => {
      const mockAdapter = createMockAdapter();

      await setupController({
        state: {
          optedIn: true,
          analyticsId: '10000000-0000-4000-8000-000000000007',
          eventQueue: {
            'message-id-1': {
              type: 'track',
              eventName: 'test_event',
              messageId: 'message-id-1',
              timestamp: '2026-01-01T00:00:00.000Z',
              properties: { prop: 'value' },
            },
          },
        },
        platformAdapter: mockAdapter,
      });

      expect(mockAdapter.track).not.toHaveBeenCalled();
    });

    it('clears queued events during init when opted out', async () => {
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          optedIn: false,
          analyticsId: '10000000-0000-4000-8000-000000000008',
          eventQueue: {
            'message-id-1': {
              type: 'track',
              eventName: 'test_event',
              messageId: 'message-id-1',
              timestamp: '2026-01-01T00:00:00.000Z',
              properties: { prop: 'value' },
            },
          },
        },
        platformAdapter: mockAdapter,
        isEventQueuePersistenceEnabled: true,
      });

      expect(mockAdapter.track).not.toHaveBeenCalled();
      expect(controller.state.eventQueue).toStrictEqual({});
    });

    it('clears queued events on opt out', async () => {
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          optedIn: true,
          analyticsId: '10000000-0000-4000-8000-000000000009',
          eventQueue: {
            'message-id-1': {
              type: 'track',
              eventName: 'test_event',
              messageId: 'message-id-1',
              timestamp: '2026-01-01T00:00:00.000Z',
              properties: { prop: 'value' },
            },
          },
        },
        platformAdapter: mockAdapter,
        isEventQueuePersistenceEnabled: true,
      });

      controller.optOut();

      expect(controller.state.optedIn).toBe(false);
      expect(controller.state.eventQueue).toStrictEqual({});
    });

    it('clears queued events on opt out when queue persistence is disabled', async () => {
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          optedIn: true,
          analyticsId: '10000000-0000-4000-8000-000000000013',
          eventQueue: {
            'message-id-1': {
              type: 'track',
              eventName: 'test_event',
              messageId: 'message-id-1',
              timestamp: '2026-01-01T00:00:00.000Z',
              properties: { prop: 'value' },
            },
          },
        },
        platformAdapter: mockAdapter,
        isEventQueuePersistenceEnabled: false,
      });

      controller.optOut();

      expect(controller.state.optedIn).toBe(false);
      expect(controller.state.eventQueue).toStrictEqual({});
    });

    it('does not fail when clearing an empty event queue on opt out', async () => {
      const { controller } = await setupController({
        state: {
          optedIn: true,
          analyticsId: '10000000-0000-4000-8000-00000000000c',
        },
        isEventQueuePersistenceEnabled: true,
      });

      expect(() => controller.optOut()).not.toThrow();

      expect(controller.state.optedIn).toBe(false);
      expect(controller.state.eventQueue).toBeUndefined();
    });

    it('drops invalid queued events during replay', async () => {
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          optedIn: true,
          analyticsId: '10000000-0000-4000-8000-00000000000d',
          eventQueue: {
            nullRecord: null,
            invalidRecord: 'not-an-event',
            invalidMetadata: {
              type: 'track',
              eventName: 'test_event',
              messageId: 123,
              timestamp: '2026-01-01T00:00:00.000Z',
            },
            unsupportedType: {
              type: 'unknown',
              messageId: 'unsupportedType',
              timestamp: '2026-01-01T00:00:00.000Z',
            },
            'message-id-1': {
              type: 'track',
              eventName: 'test_event',
              messageId: 'different-message-id',
              timestamp: '2026-01-01T00:00:00.000Z',
            },
          },
        },
        platformAdapter: mockAdapter,
        isEventQueuePersistenceEnabled: true,
      });

      expect(mockAdapter.track).not.toHaveBeenCalled();
      expect(controller.state.eventQueue).toStrictEqual({});
    });

    it('drops queued events with invalid payload fields during replay', async () => {
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          optedIn: true,
          analyticsId: '10000000-0000-4000-8000-000000000014',
          eventQueue: {
            invalidTrackName: {
              type: 'track',
              eventName: 123,
              messageId: 'invalidTrackName',
              timestamp: '2026-01-01T00:00:00.000Z',
            },
            invalidTrackProperties: {
              type: 'track',
              eventName: 'test_event',
              messageId: 'invalidTrackProperties',
              timestamp: '2026-01-01T00:00:00.000Z',
              properties: 'invalid',
            },
            invalidTrackContext: {
              type: 'track',
              eventName: 'test_event',
              messageId: 'invalidTrackContext',
              timestamp: '2026-01-01T00:00:00.000Z',
              context: 'invalid',
            },
            invalidIdentifyUserId: {
              type: 'identify',
              userId: 123,
              messageId: 'invalidIdentifyUserId',
              timestamp: '2026-01-01T00:00:00.000Z',
            },
            invalidIdentifyTraits: {
              type: 'identify',
              userId: '10000000-0000-4000-8000-000000000014',
              messageId: 'invalidIdentifyTraits',
              timestamp: '2026-01-01T00:00:00.000Z',
              traits: 'invalid',
            },
            invalidIdentifyContext: {
              type: 'identify',
              userId: '10000000-0000-4000-8000-000000000014',
              messageId: 'invalidIdentifyContext',
              timestamp: '2026-01-01T00:00:00.000Z',
              context: 'invalid',
            },
            invalidViewName: {
              type: 'view',
              name: 123,
              messageId: 'invalidViewName',
              timestamp: '2026-01-01T00:00:00.000Z',
            },
            invalidViewProperties: {
              type: 'view',
              name: 'home',
              messageId: 'invalidViewProperties',
              timestamp: '2026-01-01T00:00:00.000Z',
              properties: 'invalid',
            },
            invalidViewContext: {
              type: 'view',
              name: 'home',
              messageId: 'invalidViewContext',
              timestamp: '2026-01-01T00:00:00.000Z',
              context: 'invalid',
            },
          },
        },
        platformAdapter: mockAdapter,
        isEventQueuePersistenceEnabled: true,
      });

      expect(mockAdapter.track).not.toHaveBeenCalled();
      expect(mockAdapter.identify).not.toHaveBeenCalled();
      expect(mockAdapter.view).not.toHaveBeenCalled();
      expect(controller.state.eventQueue).toStrictEqual({});
    });

    it('drops queued events with invalid timestamps during replay', async () => {
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          optedIn: true,
          analyticsId: '10000000-0000-4000-8000-00000000000e',
          eventQueue: {
            'message-id-1': {
              type: 'track',
              eventName: 'test_event',
              messageId: 'message-id-1',
              timestamp: 'invalid-timestamp',
            },
          },
        },
        platformAdapter: mockAdapter,
        isEventQueuePersistenceEnabled: true,
      });

      expect(mockAdapter.track).not.toHaveBeenCalled();
      expect(controller.state.eventQueue).toStrictEqual({});
    });
  });

  describe('optIn', () => {
    it('sets optedIn to true and records the consent decision', async () => {
      const { controller } = await setupController({
        state: {
          ...getDefaultAnalyticsControllerState(),
          analyticsId: 'fedcba98-7654-4321-8fed-cba987654321',
        },
      });

      await controller.optIn();

      expect(controller.state.optedIn).toBe(true);
      expect(controller.state.consentDecisionMade).toBe(true);
    });
  });

  describe('optOut', () => {
    it('sets optedIn to false and records the consent decision', async () => {
      const { controller } = await setupController({
        state: {
          optedIn: true,
          consentDecisionMade: true,
          analyticsId: '01234567-89ab-4cde-8f01-23456789abcd',
        },
      });

      controller.optOut();

      expect(controller.state.optedIn).toBe(false);
      expect(controller.state.consentDecisionMade).toBe(true);
    });

    it('does not clear marketingCampaignCookieId', async () => {
      const cookieId = 'GA1.1.123456789.1234567890';
      const { controller } = await setupController({
        state: {
          optedIn: true,
          consentDecisionMade: true,
          marketingCampaignCookieId: cookieId,
          analyticsId: '01234567-89ab-4cde-8f01-23456789abcd',
        },
      });

      controller.optOut();

      expect(controller.state.marketingCampaignCookieId).toBe(cookieId);
    });
  });

  describe('resetConsentDecision', () => {
    it('does not clear marketingCampaignCookieId', async () => {
      const cookieId = 'GA1.1.123456789.1234567890';
      const { controller } = await setupController({
        state: {
          optedIn: true,
          consentDecisionMade: true,
          marketingCampaignCookieId: cookieId,
          analyticsId: '01234567-89ab-4cde-8f01-23456789abcd',
        },
      });

      controller.resetConsentDecision();

      expect(controller.state.marketingCampaignCookieId).toBe(cookieId);
    });
  });

  describe('optOutOfMarketing', () => {
    it('clears marketingCampaignCookieId', async () => {
      const { controller } = await setupController({
        state: {
          optedInToMarketing: true,
          marketingConsentDecisionMade: true,
          marketingCampaignCookieId: 'GA1.1.123456789.1234567890',
          analyticsId: '01234567-89ab-4cde-8f01-23456789abcd',
        },
      });

      controller.optOutOfMarketing();

      expect(controller.state.marketingCampaignCookieId).toBeNull();
    });
  });

  describe('resetMarketingConsentDecision', () => {
    it('clears marketingCampaignCookieId', async () => {
      const { controller } = await setupController({
        state: {
          optedInToMarketing: true,
          marketingConsentDecisionMade: true,
          marketingCampaignCookieId: 'GA1.1.123456789.1234567890',
          analyticsId: '01234567-89ab-4cde-8f01-23456789abcd',
        },
      });

      controller.resetMarketingConsentDecision();

      expect(controller.state.marketingCampaignCookieId).toBeNull();
    });
  });

  describe('marketing consent sync', () => {
    const analyticsId = '01234567-89ab-4cde-8f01-23456789abcd';

    it.each([
      { optedInToMarketing: false, marketingConsentDecisionMade: false },
      { optedInToMarketing: true, marketingConsentDecisionMade: true },
    ])(
      'marks an opt-in as waiting to be saved (from %o)',
      async (initialConsent) => {
        const { controller } = await setupController({
          state: { ...initialConsent, analyticsId },
          isGeolocationEnabled: false,
        });

        await controller.optInToMarketing();

        expect(controller.state).toMatchObject({
          optedInToMarketing: true,
          marketingConsentDecisionMade: true,
          marketingConsentSyncPending: true,
        });
      },
    );

    it.each([
      { optedInToMarketing: false, marketingConsentDecisionMade: false },
      { optedInToMarketing: false, marketingConsentDecisionMade: true },
    ])(
      'marks an opt-out as waiting to be saved (from %o)',
      async (initialConsent) => {
        const { controller } = await setupController({
          state: { ...initialConsent, analyticsId },
          isGeolocationEnabled: false,
        });

        controller.optOutOfMarketing();

        expect(controller.state).toMatchObject({
          optedInToMarketing: false,
          marketingConsentDecisionMade: true,
          marketingConsentSyncPending: true,
        });
      },
    );

    it('changes consent and marks it as waiting in a single state update', async () => {
      const { controller, messenger } = await setupController({
        state: { analyticsId },
        isGeolocationEnabled: false,
      });
      const listener = vi.fn();
      messenger.subscribe('AnalyticsController:stateChange', listener);

      controller.optOutOfMarketing();

      expect(listener).toHaveBeenCalledTimes(1);
      expect(listener).toHaveBeenCalledWith(
        expect.objectContaining({
          optedInToMarketing: false,
          marketingConsentDecisionMade: true,
          marketingConsentSyncPending: true,
        }),
        expect.any(Array),
      );
    });

    it('drops a choice waiting to be saved when the decision is reset', async () => {
      const { controller } = await setupController({
        state: {
          optedInToMarketing: true,
          marketingConsentDecisionMade: true,
          marketingConsentSyncPending: true,
          analyticsId,
        },
        isGeolocationEnabled: false,
      });

      controller.resetMarketingConsentDecision();

      expect(controller.state.marketingConsentSyncPending).toBe(false);
    });

    describe('applyRemoteMarketingConsent', () => {
      it('applies a remote opt-in without marking it as waiting to be saved', async () => {
        const { controller } = await setupController({
          state: { analyticsId },
          isGeolocationEnabled: false,
        });

        await controller.applyRemoteMarketingConsent(true);

        expect(controller.state).toMatchObject({
          optedInToMarketing: true,
          marketingConsentDecisionMade: true,
          marketingConsentSyncPending: false,
        });
      });

      it('applies a remote opt-out without marking it as waiting to be saved', async () => {
        const { controller } = await setupController({
          state: {
            optedInToMarketing: true,
            marketingConsentDecisionMade: true,
            marketingCampaignCookieId: 'GA1.1.123456789.1234567890',
            analyticsId,
          },
          isGeolocationEnabled: false,
        });

        await controller.applyRemoteMarketingConsent(false);

        expect(controller.state).toMatchObject({
          optedInToMarketing: false,
          marketingConsentDecisionMade: true,
          marketingConsentSyncPending: false,
          marketingCampaignCookieId: null,
        });
      });

      it('adopts a remote opt-out on an undecided client', async () => {
        const { controller } = await setupController({
          state: { analyticsId },
          isGeolocationEnabled: false,
        });

        await controller.applyRemoteMarketingConsent(false);

        expect(controller.state).toMatchObject({
          optedInToMarketing: false,
          marketingConsentDecisionMade: true,
          marketingConsentSyncPending: false,
        });
      });

      it('replays queued marketing events on a remote opt-in', async () => {
        const adapter = createMockAdapter();
        const { controller } = await setupController({
          state: {
            analyticsId,
            preConsentEventQueue: {
              queued: {
                type: 'track',
                eventName: 'queued_event',
                messageId: 'queued',
                timestamp: '2026-01-01T00:00:00.000Z',
                eventPurposes: [AnalyticsPurpose.Marketing],
              },
            },
          },
          platformAdapter: adapter,
          isGeolocationEnabled: false,
          isPreConsentQueueEnabled: true,
          skipInit: true,
        });

        await controller.applyRemoteMarketingConsent(true);

        expect(controller.state.preConsentEventQueue).toStrictEqual({});
        expect(adapter.track).toHaveBeenCalledWith(
          'queued_event',
          undefined,
          expect.anything(),
          expect.anything(),
        );
      });

      it('does not override a local choice waiting to be saved', async () => {
        const { controller } = await setupController({
          state: {
            optedInToMarketing: false,
            marketingConsentDecisionMade: true,
            marketingConsentSyncPending: true,
            analyticsId,
          },
          isGeolocationEnabled: false,
        });

        await controller.applyRemoteMarketingConsent(true);

        expect(controller.state).toMatchObject({
          optedInToMarketing: false,
          marketingConsentSyncPending: true,
        });
      });

      it.each([true, false])(
        'does not update state when the user already decided %s',
        async (optedIn) => {
          const { controller, messenger } = await setupController({
            state: {
              optedInToMarketing: optedIn,
              marketingConsentDecisionMade: true,
              analyticsId,
            },
            isGeolocationEnabled: false,
          });
          const listener = vi.fn();
          messenger.subscribe('AnalyticsController:stateChange', listener);

          await controller.applyRemoteMarketingConsent(optedIn);

          expect(listener).not.toHaveBeenCalled();
        },
      );

      it('is exposed as a messenger action', async () => {
        const { controller, messenger } = await setupController({
          state: { analyticsId },
          isGeolocationEnabled: false,
        });

        await messenger.call(
          'AnalyticsController:applyRemoteMarketingConsent',
          true,
        );

        expect(controller.state.optedInToMarketing).toBe(true);
      });
    });

    describe('clearMarketingConsentSyncPending', () => {
      it('clears the flag when local consent matches the saved value', async () => {
        const { controller } = await setupController({
          state: { analyticsId },
          isGeolocationEnabled: false,
        });
        controller.optOutOfMarketing();

        controller.clearMarketingConsentSyncPending(false);

        expect(controller.state.marketingConsentSyncPending).toBe(false);
      });

      it('keeps the flag when a newer choice was made since', async () => {
        const { controller } = await setupController({
          state: { analyticsId },
          isGeolocationEnabled: false,
        });
        await controller.optInToMarketing();
        controller.optOutOfMarketing();

        controller.clearMarketingConsentSyncPending(true);

        expect(controller.state).toMatchObject({
          optedInToMarketing: false,
          marketingConsentSyncPending: true,
        });
      });

      it('does not update state when nothing is waiting to be saved', async () => {
        const { controller, messenger } = await setupController({
          state: {
            optedInToMarketing: true,
            marketingConsentDecisionMade: true,
            analyticsId,
          },
          isGeolocationEnabled: false,
        });
        const listener = vi.fn();
        messenger.subscribe('AnalyticsController:stateChange', listener);

        controller.clearMarketingConsentSyncPending(true);

        expect(listener).not.toHaveBeenCalled();
      });

      it('is exposed as a messenger action', async () => {
        const { controller, messenger } = await setupController({
          state: { analyticsId },
          isGeolocationEnabled: false,
        });
        await controller.optInToMarketing();

        messenger.call(
          'AnalyticsController:clearMarketingConsentSyncPending',
          true,
        );

        expect(controller.state.marketingConsentSyncPending).toBe(false);
      });
    });
  });

  describe('setMarketingCampaignCookieId', () => {
    it('sets the marketing campaign cookie ID', async () => {
      const { controller } = await setupController({
        state: {
          analyticsId: '01234567-89ab-4cde-8f01-23456789abcd',
        },
      });

      controller.setMarketingCampaignCookieId('GA1.1.123456789.1234567890');

      expect(controller.state.marketingCampaignCookieId).toBe(
        'GA1.1.123456789.1234567890',
      );
    });

    it('clears the marketing campaign cookie ID when called with null', async () => {
      const { controller } = await setupController({
        state: {
          marketingCampaignCookieId: 'GA1.1.123456789.1234567890',
          analyticsId: '01234567-89ab-4cde-8f01-23456789abcd',
        },
      });

      controller.setMarketingCampaignCookieId(null);

      expect(controller.state.marketingCampaignCookieId).toBeNull();
    });

    it('sets the marketing campaign cookie ID when called via the messenger action', async () => {
      const { controller, messenger } = await setupController({
        state: {
          analyticsId: '01234567-89ab-4cde-8f01-23456789abcd',
        },
      });

      messenger.call(
        'AnalyticsController:setMarketingCampaignCookieId',
        'GA1.1.123456789.1234567890',
      );

      expect(controller.state.marketingCampaignCookieId).toBe(
        'GA1.1.123456789.1234567890',
      );
    });

    it('clears the marketing campaign cookie ID when the messenger action is called with null', async () => {
      const { controller, messenger } = await setupController({
        state: {
          marketingCampaignCookieId: 'GA1.1.123456789.1234567890',
          analyticsId: '01234567-89ab-4cde-8f01-23456789abcd',
        },
      });

      messenger.call('AnalyticsController:setMarketingCampaignCookieId', null);

      expect(controller.state.marketingCampaignCookieId).toBeNull();
    });
  });

  describe('pre-consent event queue', () => {
    const ANALYTICS_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

    /**
     * Sets up an undecided controller with the pre-consent queue enabled and
     * queues a single track event.
     *
     * @returns The controller, mock adapter, and the queued event name.
     */
    async function setupControllerWithQueuedEvent(): Promise<{
      controller: AnalyticsController;
      mockAdapter: MockAnalyticsPlatformAdapter;
    }> {
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          ...getDefaultAnalyticsControllerState(),
          analyticsId: ANALYTICS_ID,
        },
        platformAdapter: mockAdapter,
        isPreConsentQueueEnabled: true,
      });

      controller.trackEvent(createTestEvent('queued_event', { foo: 'bar' }));

      return { controller, mockAdapter };
    }

    it('queues track events while the user is undecided', async () => {
      const { controller, mockAdapter } =
        await setupControllerWithQueuedEvent();

      expect(mockAdapter.track).not.toHaveBeenCalled();

      const entries = Object.values(
        controller.state.preConsentEventQueue ?? {},
      );
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({
        type: 'track',
        eventName: 'queued_event',
        properties: { foo: 'bar' },
      });
    });

    it('does not queue events when the pre-consent queue is disabled', async () => {
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          ...getDefaultAnalyticsControllerState(),
          analyticsId: ANALYTICS_ID,
        },
        platformAdapter: mockAdapter,
      });

      controller.trackEvent(createTestEvent('event', { foo: 'bar' }));

      expect(mockAdapter.track).not.toHaveBeenCalled();
      expect(controller.state.preConsentEventQueue).toBeUndefined();
    });

    it('drops a stale persisted queue on init when the queue is disabled', async () => {
      // A queue persisted while the feature was enabled...
      const { controller: enabled } = await setupControllerWithQueuedEvent();
      const persistedQueue = enabled.state.preConsentEventQueue;

      // ...is dropped on init if the feature is later disabled, so it can never
      // be replayed by a future enabled instance.
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          optedIn: false,
          consentDecisionMade: false,
          analyticsId: ANALYTICS_ID,
          preConsentEventQueue: persistedQueue,
        },
        platformAdapter: mockAdapter,
        // isPreConsentQueueEnabled defaults to false
      });

      expect(controller.state.preConsentEventQueue).toStrictEqual({});

      await controller.optIn();

      expect(controller.state.optedIn).toBe(true);
      expect(mockAdapter.track).not.toHaveBeenCalled();
    });

    it('opting in is a no-op when the queue is enabled but empty', async () => {
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          ...getDefaultAnalyticsControllerState(),
          analyticsId: ANALYTICS_ID,
        },
        platformAdapter: mockAdapter,
        isPreConsentQueueEnabled: true,
      });

      await controller.optIn();

      expect(controller.state.optedIn).toBe(true);
      expect(controller.state.consentDecisionMade).toBe(true);
      expect(mockAdapter.track).not.toHaveBeenCalled();
    });

    it('drops events once a decision is made (opted out), without queuing', async () => {
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          optedIn: false,
          consentDecisionMade: true,
          analyticsId: ANALYTICS_ID,
        },
        platformAdapter: mockAdapter,
        isPreConsentQueueEnabled: true,
      });

      controller.trackEvent(createTestEvent('event', { foo: 'bar' }));

      expect(mockAdapter.track).not.toHaveBeenCalled();
      expect(controller.state.preConsentEventQueue ?? {}).toStrictEqual({});
    });

    it('replays queued events on opt-in and clears the queue', async () => {
      const { controller, mockAdapter } =
        await setupControllerWithQueuedEvent();

      await controller.optIn();

      expect(controller.state.optedIn).toBe(true);
      expect(controller.state.consentDecisionMade).toBe(true);
      expect(controller.state.preConsentEventQueue).toStrictEqual({});
      expect(mockAdapter.track).toHaveBeenCalledTimes(1);
      expect(mockAdapter.track).toHaveBeenCalledWith(
        'queued_event',
        { foo: 'bar' },
        withPurposeConsent({ product: true, marketing: false }),
        expect.objectContaining({ messageId: expect.any(String) }),
      );
    });

    it('moves replayed events into the delivery queue when persistence is enabled', async () => {
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          ...getDefaultAnalyticsControllerState(),
          analyticsId: ANALYTICS_ID,
        },
        platformAdapter: mockAdapter,
        isPreConsentQueueEnabled: true,
        isEventQueuePersistenceEnabled: true,
      });

      controller.trackEvent(createTestEvent('queued_event', { foo: 'bar' }));
      // Held in the pre-consent queue, not yet in the delivery queue.
      expect(controller.state.eventQueue ?? {}).toStrictEqual({});

      await controller.optIn();

      // The pre-consent queue is drained and the event is now tracked for
      // delivery (the mock adapter never acks, so it remains in eventQueue).
      expect(controller.state.preConsentEventQueue).toStrictEqual({});
      expect(Object.values(controller.state.eventQueue ?? {})).toHaveLength(1);
      expect(mockAdapter.track).toHaveBeenCalledTimes(1);
      expect(mockAdapter.track).toHaveBeenCalledWith(
        'queued_event',
        { foo: 'bar' },
        withPurposeConsent({ product: true, marketing: false }),
        expect.objectContaining({ messageId: expect.any(String) }),
      );
    });

    it('discards queued events on opt-out without delivering them', async () => {
      const { controller, mockAdapter } =
        await setupControllerWithQueuedEvent();

      controller.optOut();

      expect(controller.state.consentDecisionMade).toBe(true);
      expect(controller.state.preConsentEventQueue).toStrictEqual({});
      expect(controller.state.eventQueue ?? {}).toStrictEqual({});
      expect(mockAdapter.track).not.toHaveBeenCalled();
    });

    it('preserves the pre-consent queue and resets the decision on resetConsentDecision', async () => {
      const { controller, mockAdapter } =
        await setupControllerWithQueuedEvent();
      const queuedEvents = controller.state.preConsentEventQueue;

      controller.resetConsentDecision();

      expect(controller.state.optedIn).toBe(false);
      expect(controller.state.consentDecisionMade).toBe(false);
      expect(controller.state.preConsentEventQueue).toStrictEqual(queuedEvents);
      expect(mockAdapter.track).not.toHaveBeenCalled();
    });

    it('clears the delivery queue on resetConsentDecision', async () => {
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          optedIn: true,
          consentDecisionMade: true,
          analyticsId: ANALYTICS_ID,
        },
        platformAdapter: mockAdapter,
        isPreConsentQueueEnabled: true,
        isEventQueuePersistenceEnabled: true,
      });

      // Opted in: this event lands in the persisted delivery queue.
      controller.trackEvent(createTestEvent('delivery_event', { foo: 'bar' }));
      expect(Object.values(controller.state.eventQueue ?? {})).toHaveLength(1);

      controller.resetConsentDecision();

      expect(controller.state.optedIn).toBe(false);
      expect(controller.state.consentDecisionMade).toBe(false);
      expect(controller.state.eventQueue).toStrictEqual({});
    });

    it('replays a persisted queue on init when already opted in', async () => {
      // Build a persisted queue via a first, undecided controller.
      const { controller: undecided } = await setupControllerWithQueuedEvent();
      const persistedQueue = undecided.state.preConsentEventQueue;

      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          optedIn: true,
          consentDecisionMade: true,
          analyticsId: ANALYTICS_ID,
          preConsentEventQueue: persistedQueue,
        },
        platformAdapter: mockAdapter,
        isPreConsentQueueEnabled: true,
      });

      // init() runs in setupController and reconciles the leftover queue.
      expect(mockAdapter.track).toHaveBeenCalledTimes(1);
      expect(mockAdapter.track).toHaveBeenCalledWith(
        'queued_event',
        { foo: 'bar' },
        withPurposeConsent({ product: true, marketing: false }),
        expect.objectContaining({ messageId: expect.any(String) }),
      );
      expect(controller.state.preConsentEventQueue).toStrictEqual({});
    });

    it('clears a persisted queue on init when already opted out', async () => {
      const { controller: undecided } = await setupControllerWithQueuedEvent();
      const persistedQueue = undecided.state.preConsentEventQueue;

      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          optedIn: false,
          consentDecisionMade: true,
          analyticsId: ANALYTICS_ID,
          preConsentEventQueue: persistedQueue,
        },
        platformAdapter: mockAdapter,
        isPreConsentQueueEnabled: true,
      });

      expect(mockAdapter.track).not.toHaveBeenCalled();
      expect(controller.state.preConsentEventQueue).toStrictEqual({});
    });

    it('queues multiple events and replays them with their context preserved', async () => {
      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          ...getDefaultAnalyticsControllerState(),
          analyticsId: ANALYTICS_ID,
        },
        platformAdapter: mockAdapter,
        isPreConsentQueueEnabled: true,
      });

      controller.trackEvent(createTestEvent('first_event', { a: 1 }), {
        source: 'onboarding',
      });
      controller.trackEvent(createTestEvent('second_event', { b: 2 }));

      expect(
        Object.values(controller.state.preConsentEventQueue ?? {}),
      ).toHaveLength(2);

      await controller.optIn();

      expect(mockAdapter.track).toHaveBeenCalledTimes(2);
      expect(mockAdapter.track).toHaveBeenCalledWith(
        'first_event',
        { a: 1 },
        withPurposeConsent(
          { product: true, marketing: false },
          { source: 'onboarding' },
        ),
        expect.objectContaining({ messageId: expect.any(String) }),
      );
      expect(mockAdapter.track).toHaveBeenCalledWith(
        'second_event',
        { b: 2 },
        withPurposeConsent({ product: true, marketing: false }),
        expect.objectContaining({ messageId: expect.any(String) }),
      );
      expect(controller.state.preConsentEventQueue).toStrictEqual({});
    });

    it('skips invalid entries when replaying the queue', async () => {
      // Start from a valid persisted entry, then add malformed entries that are
      // not valid queued events.
      const { controller: undecided } = await setupControllerWithQueuedEvent();
      const queueWithInvalid: Record<string, Json> = {
        ...undecided.state.preConsentEventQueue,
        'not-a-record': 'just a string',
        'unknown-type': {
          type: 'mystery',
          messageId: 'unknown-type',
          timestamp: '2026-01-01T00:00:00.000Z',
        },
      };

      const mockAdapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          optedIn: false,
          consentDecisionMade: false,
          analyticsId: ANALYTICS_ID,
          preConsentEventQueue: queueWithInvalid,
        },
        platformAdapter: mockAdapter,
        isPreConsentQueueEnabled: true,
      });

      await controller.optIn();

      // Only the valid entry is replayed; every malformed entry is dropped.
      expect(mockAdapter.track).toHaveBeenCalledTimes(1);
      expect(mockAdapter.track).toHaveBeenCalledWith(
        'queued_event',
        { foo: 'bar' },
        withPurposeConsent({ product: true, marketing: false }),
        expect.objectContaining({ messageId: expect.any(String) }),
      );
      expect(controller.state.preConsentEventQueue).toStrictEqual({});
    });
  });

  describe('event fragments', () => {
    const ANALYTICS_ID = '11111111-2222-4333-8444-555555555555';

    /**
     * Sets up a controller with the event fragments feature enabled and the
     * user opted in.
     *
     * @param options - Overrides for the controller setup.
     * @param options.state - Extra state merged over the opted-in defaults.
     * @param options.isEventFragmentsEnabled - Whether the feature is enabled.
     * @param options.isAnonymousEventsFeatureEnabled - Whether anonymous events are enabled.
     * @param options.isPreConsentQueueEnabled - Whether the pre-consent queue is enabled.
     * @returns The controller and its mock adapter.
     */
    async function setupFragmentController({
      state,
      isEventFragmentsEnabled = true,
      isAnonymousEventsFeatureEnabled = false,
      isPreConsentQueueEnabled = false,
    }: {
      state?: Partial<AnalyticsControllerState>;
      isEventFragmentsEnabled?: boolean;
      isAnonymousEventsFeatureEnabled?: boolean;
      isPreConsentQueueEnabled?: boolean;
    } = {}): Promise<{
      controller: AnalyticsController;
      messenger: AnalyticsControllerMessenger;
      mockAdapter: MockAnalyticsPlatformAdapter;
    }> {
      const mockAdapter = createMockAdapter();
      const { controller, messenger } = await setupController({
        state: {
          optedIn: true,
          consentDecisionMade: true,
          analyticsId: ANALYTICS_ID,
          ...state,
        },
        platformAdapter: mockAdapter,
        isEventFragmentsEnabled,
        isAnonymousEventsFeatureEnabled,
        isPreConsentQueueEnabled,
      });

      return { controller, messenger, mockAdapter };
    }

    /**
     * Builds a stored event fragment fixture.
     *
     * @param overrides - Fields to override on the fixture.
     * @returns An event fragment.
     */
    function buildFragment(
      overrides: Partial<AnalyticsEventFragment> & { id: string },
    ): AnalyticsEventFragment {
      const now = Date.now();
      return {
        properties: {},
        sensitiveProperties: {},
        createdAt: now,
        lastUpdated: now,
        ...overrides,
      };
    }

    /**
     * Geolocation handler that hangs until {@link resolveGeolocation} is called,
     * and exposes {@link geolocationRequested} so tests can wait until init is
     * blocked on that call (after the fragment snapshot, before reconcile).
     *
     * @returns The handler and coordination promises.
     */
    function createBlockingGeolocationHandler(): {
      geolocationHandler: Mock<() => Promise<GeolocationData>>;
      geolocationRequested: Promise<void>;
      resolveGeolocation: (value: GeolocationData) => void;
    } {
      let resolveGeolocation!: (value: GeolocationData) => void;
      let notifyGeolocationRequested!: () => void;
      const geolocationRequested = new Promise<void>((resolve) => {
        notifyGeolocationRequested = resolve;
      });

      const geolocationHandler = vi.fn((): Promise<GeolocationData> => {
        notifyGeolocationRequested();
        return new Promise<GeolocationData>((resolve) => {
          resolveGeolocation = resolve;
        });
      });

      return {
        geolocationHandler,
        geolocationRequested,
        resolveGeolocation: (value: GeolocationData): void => {
          resolveGeolocation(value);
        },
      };
    }

    describe('when the feature is disabled', () => {
      it('ignores every fragment method and writes nothing to state', async () => {
        const { controller, mockAdapter } = await setupFragmentController({
          isEventFragmentsEnabled: false,
        });

        expect(
          controller.createEventFragment({
            id: 'signature-1',
            initialEvent: 'Signature Requested',
          }),
        ).toBeUndefined();
        controller.upsertEventFragment('signature-1', {
          properties: { foo: 'bar' },
        });
        controller.updateEventFragment('signature-1', {
          properties: { foo: 'bar' },
        });
        controller.deleteEventFragment('signature-1');
        controller.finalizeEventFragment('signature-1');

        expect(controller.getEventFragmentById('signature-1')).toBeUndefined();
        expect(controller.state.eventFragments).toBeUndefined();
        expect(mockAdapter.track).not.toHaveBeenCalled();
      });

      it('does not throw from updateEventFragment or finalizeEventFragment for a missing fragment', async () => {
        const { controller } = await setupFragmentController({
          isEventFragmentsEnabled: false,
        });

        expect(() => controller.updateEventFragment('missing')).not.toThrow();
        expect(() => controller.finalizeEventFragment('missing')).not.toThrow();
      });

      it('clears fragments persisted by a session that had the feature enabled', async () => {
        const { controller } = await setupFragmentController({
          isEventFragmentsEnabled: false,
          state: {
            eventFragments: {
              'signature-1': buildFragment({
                id: 'signature-1',
                persist: true,
              }),
            },
          },
        });

        expect(controller.state.eventFragments).toStrictEqual({});
      });
    });

    describe('createEventFragment', () => {
      it('stores a fragment under a generated ID', async () => {
        const { controller } = await setupFragmentController();

        const fragment = controller.createEventFragment();

        expect(fragment).toBeDefined();
        expect(isValidUUIDv4(fragment?.id as string)).toBe(true);
        expect(controller.state.eventFragments).toStrictEqual({
          [fragment?.id as string]: fragment,
        });
      });

      it('defaults the property bags and timestamps', async () => {
        const now = 1700000000000;
        vi.spyOn(Date, 'now').mockReturnValue(now);
        const { controller } = await setupFragmentController();

        const fragment = controller.createEventFragment({ id: 'bag-1' });

        expect(fragment).toStrictEqual({
          id: 'bag-1',
          properties: {},
          sensitiveProperties: {},
          createdAt: now,
          lastUpdated: now,
        });
      });

      it('returns a copy that cannot mutate controller state', async () => {
        const { controller } = await setupFragmentController();
        const fragment = controller.createEventFragment({
          id: 'signature-1',
          properties: { signature_type: 'personal_sign' },
          context: {
            referrer: { url: 'https://dapp.test' },
          },
        });
        expect(fragment).toBeDefined();

        (fragment as AnalyticsEventFragment).properties.signature_type =
          'eth_signTypedData_v4';
        const context = (fragment as AnalyticsEventFragment).context as {
          referrer: { url: string };
        };
        context.referrer.url = 'https://evil.test';

        expect(controller.state.eventFragments?.['signature-1']).toStrictEqual(
          expect.objectContaining({
            properties: { signature_type: 'personal_sign' },
            context: {
              referrer: { url: 'https://dapp.test' },
            },
          }),
        );
      });

      it('stores every supplied field under the supplied ID', async () => {
        const { controller } = await setupFragmentController();

        const fragment = controller.createEventFragment({
          id: 'signature-1',
          initialEvent: 'Signature Requested',
          successEvent: 'Signature Approved',
          failureEvent: 'Signature Rejected',
          properties: { signature_type: 'personal_sign' },
          sensitiveProperties: { eip712_primary_type: 'Permit' },
          context: {
            referrer: { url: 'https://dapp.test' },
          },
          persist: true,
        });

        expect(controller.state.eventFragments?.['signature-1']).toStrictEqual({
          id: 'signature-1',
          initialEvent: 'Signature Requested',
          successEvent: 'Signature Approved',
          failureEvent: 'Signature Rejected',
          eventPurposes: {
            'Signature Requested': [AnalyticsPurpose.Product],
            'Signature Approved': [AnalyticsPurpose.Product],
            'Signature Rejected': [AnalyticsPurpose.Product],
          },
          properties: { signature_type: 'personal_sign' },
          sensitiveProperties: { eip712_primary_type: 'Permit' },
          context: {
            referrer: { url: 'https://dapp.test' },
          },
          persist: true,
          createdAt: expect.any(Number),
          lastUpdated: expect.any(Number),
        });
        expect(fragment).toStrictEqual(
          controller.state.eventFragments?.['signature-1'],
        );
      });

      it('emits the initial event with the fragment properties and context', async () => {
        const { controller, mockAdapter } = await setupFragmentController();

        controller.createEventFragment({
          id: 'signature-1',
          initialEvent: 'Signature Requested',
          successEvent: 'Signature Approved',
          properties: { signature_type: 'personal_sign' },
          context: {
            referrer: { url: 'https://dapp.test' },
          },
        });

        expect(mockAdapter.track).toHaveBeenCalledTimes(1);
        expect(mockAdapter.track).toHaveBeenCalledWith(
          'Signature Requested',
          { signature_type: 'personal_sign' },
          withPurposeConsent(
            { product: true, marketing: false },
            {
              referrer: { url: 'https://dapp.test' },
            },
          ),
        );
      });

      it('emits nothing when no initial event is declared', async () => {
        const { controller, mockAdapter } = await setupFragmentController();

        controller.createEventFragment({
          id: 'transaction-ui-1',
          properties: { gas_edit_attempted: 'basic' },
        });

        expect(mockAdapter.track).not.toHaveBeenCalled();
      });

      it('replaces an existing fragment so a new journey inherits nothing', async () => {
        const { controller } = await setupFragmentController({
          state: {
            eventFragments: {
              'signature-1': buildFragment({
                id: 'signature-1',
                persist: true,
                properties: { stale: true },
              }),
            },
          },
        });

        controller.createEventFragment({
          id: 'signature-1',
          properties: { fresh: true },
        });

        expect(
          controller.state.eventFragments?.['signature-1']?.properties,
        ).toStrictEqual({ fresh: true });
      });
    });

    describe('upsertEventFragment', () => {
      it('creates a property bag when the fragment does not exist', async () => {
        const { controller, mockAdapter } = await setupFragmentController();

        controller.upsertEventFragment('transaction-ui-1', {
          properties: { simulation_response: 'no_changes' },
        });

        expect(
          controller.state.eventFragments?.['transaction-ui-1'],
        ).toStrictEqual({
          id: 'transaction-ui-1',
          properties: { simulation_response: 'no_changes' },
          sensitiveProperties: {},
          createdAt: expect.any(Number),
          lastUpdated: expect.any(Number),
        });
        expect(mockAdapter.track).not.toHaveBeenCalled();
      });

      it('creates an empty bag when no payload is supplied', async () => {
        const { controller } = await setupFragmentController();

        controller.upsertEventFragment('transaction-ui-1');

        expect(
          controller.state.eventFragments?.['transaction-ui-1']?.properties,
        ).toStrictEqual({});
      });

      it('merges into an existing fragment without disturbing its event names', async () => {
        const { controller } = await setupFragmentController();
        controller.createEventFragment({
          id: 'transaction-ui-1',
          successEvent: 'Transaction Finalized',
          properties: { simulation_response: 'no_changes' },
        });

        controller.upsertEventFragment('transaction-ui-1', {
          properties: { gas_edit_attempted: 'basic' },
          sensitiveProperties: { sending_value: '0x1' },
        });

        expect(
          controller.state.eventFragments?.['transaction-ui-1'],
        ).toStrictEqual({
          id: 'transaction-ui-1',
          successEvent: 'Transaction Finalized',
          eventPurposes: {
            'Transaction Finalized': [AnalyticsPurpose.Product],
          },
          properties: {
            simulation_response: 'no_changes',
            gas_edit_attempted: 'basic',
          },
          sensitiveProperties: { sending_value: '0x1' },
          createdAt: expect.any(Number),
          lastUpdated: expect.any(Number),
        });
      });
    });

    describe('updateEventFragment', () => {
      it('merges properties into an existing fragment', async () => {
        const { controller } = await setupFragmentController();
        controller.createEventFragment({
          id: 'signature-1',
          properties: { alert_triggered_count: 1 },
        });

        controller.updateEventFragment('signature-1', {
          properties: { alert_resolved_count: 1 },
        });

        expect(
          controller.state.eventFragments?.['signature-1']?.properties,
        ).toStrictEqual({ alert_triggered_count: 1, alert_resolved_count: 1 });
      });

      it('replaces an array property wholesale instead of merging it by index', async () => {
        const { controller } = await setupFragmentController();
        controller.createEventFragment({
          id: 'transaction-ui-1',
          properties: { simulation_receiving_assets_petname: ['a', 'b', 'c'] },
        });

        controller.updateEventFragment('transaction-ui-1', {
          properties: { simulation_receiving_assets_petname: ['x', 'y'] },
        });

        expect(
          controller.state.eventFragments?.['transaction-ui-1']?.properties,
        ).toStrictEqual({ simulation_receiving_assets_petname: ['x', 'y'] });
      });

      it('merges context over the fragment context', async () => {
        const { controller } = await setupFragmentController();
        controller.createEventFragment({
          id: 'signature-1',
          context: { referrer: { url: 'https://dapp.test' }, keep: 'me' },
        });

        controller.updateEventFragment('signature-1', {
          context: { referrer: { url: 'https://other.test' } },
        });

        expect(
          controller.state.eventFragments?.['signature-1']?.context,
        ).toStrictEqual({
          referrer: { url: 'https://other.test' },
          keep: 'me',
        });
      });

      it('preserves fragment context when an update omits context', async () => {
        const { controller } = await setupFragmentController();
        controller.createEventFragment({
          id: 'signature-1',
          context: {
            referrer: { url: 'https://dapp.test' },
          },
        });

        controller.updateEventFragment('signature-1', {
          properties: { signature_type: 'personal_sign' },
        });

        expect(
          controller.state.eventFragments?.['signature-1']?.context,
        ).toStrictEqual({
          referrer: { url: 'https://dapp.test' },
        });
      });

      it('omits context when create and update both leave it unset', async () => {
        const { controller } = await setupFragmentController();
        controller.createEventFragment({ id: 'signature-1' });

        controller.updateEventFragment('signature-1', {
          properties: { foo: 'bar' },
        });

        expect(
          controller.state.eventFragments?.['signature-1']?.context,
        ).toBeUndefined();
      });

      it('advances lastUpdated but preserves createdAt', async () => {
        const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(1000);
        const { controller } = await setupFragmentController();
        controller.createEventFragment({ id: 'signature-1' });
        nowSpy.mockReturnValue(2000);

        controller.updateEventFragment('signature-1', {
          properties: { foo: 'bar' },
        });

        expect(controller.state.eventFragments?.['signature-1']).toStrictEqual(
          expect.objectContaining({ createdAt: 1000, lastUpdated: 2000 }),
        );
      });

      it('throws when the fragment does not exist', async () => {
        const { controller } = await setupFragmentController();

        expect(() => controller.updateEventFragment('missing')).toThrow(
          'Event fragment with id missing does not exist.',
        );
      });
    });

    describe('getEventFragmentById', () => {
      it('returns the stored fragment', async () => {
        const { controller } = await setupFragmentController();
        const fragment = controller.createEventFragment({ id: 'signature-1' });

        expect(controller.getEventFragmentById('signature-1')).toStrictEqual(
          fragment,
        );
      });

      it('returns a copy that cannot mutate controller state', async () => {
        const { controller } = await setupFragmentController();
        controller.createEventFragment({
          id: 'signature-1',
          properties: { signature_type: 'personal_sign' },
          sensitiveProperties: { eip712_primary_type: 'Permit' },
          context: {
            referrer: { url: 'https://dapp.test' },
          },
        });

        const fragment = controller.getEventFragmentById('signature-1');
        expect(fragment).toBeDefined();

        // Readonly is a type-level contract. At runtime we still return a deep
        // copy so accidental writes cannot reach controller state.
        (fragment as AnalyticsEventFragment).properties.signature_type =
          'eth_signTypedData_v4';
        (
          fragment as AnalyticsEventFragment
        ).sensitiveProperties.eip712_primary_type = 'Order';
        const context = (fragment as AnalyticsEventFragment).context as {
          referrer: { url: string };
        };
        context.referrer.url = 'https://evil.test';

        expect(controller.state.eventFragments?.['signature-1']).toStrictEqual(
          expect.objectContaining({
            properties: { signature_type: 'personal_sign' },
            sensitiveProperties: { eip712_primary_type: 'Permit' },
            context: {
              referrer: { url: 'https://dapp.test' },
            },
          }),
        );
      });

      it('returns undefined for an unknown ID', async () => {
        const { controller } = await setupFragmentController();

        expect(controller.getEventFragmentById('missing')).toBeUndefined();
      });
    });

    describe('deleteEventFragment', () => {
      it('removes the fragment without emitting anything', async () => {
        const { controller, mockAdapter } = await setupFragmentController();
        controller.createEventFragment({
          id: 'signature-1',
          successEvent: 'Signature Approved',
        });
        mockAdapter.track.mockClear();

        controller.deleteEventFragment('signature-1');

        expect(controller.state.eventFragments).toStrictEqual({});
        expect(mockAdapter.track).not.toHaveBeenCalled();
      });

      it('leaves state untouched for an unknown ID', async () => {
        const { controller } = await setupFragmentController();
        const stateBefore = controller.state;

        controller.deleteEventFragment('missing');

        expect(controller.state).toBe(stateBefore);
      });
    });

    describe('finalizeEventFragment', () => {
      it('emits the success event with the accumulated properties and deletes the fragment', async () => {
        const { controller, mockAdapter } = await setupFragmentController();
        controller.createEventFragment({
          id: 'signature-1',
          successEvent: 'Signature Approved',
          failureEvent: 'Signature Rejected',
          properties: { signature_type: 'personal_sign' },
        });
        controller.updateEventFragment('signature-1', {
          properties: { alert_triggered_count: 1 },
        });

        controller.finalizeEventFragment('signature-1');

        expect(mockAdapter.track).toHaveBeenCalledTimes(1);
        expect(mockAdapter.track).toHaveBeenCalledWith(
          'Signature Approved',
          { signature_type: 'personal_sign', alert_triggered_count: 1 },
          withPurposeConsent({ product: true, marketing: false }),
        );
        expect(controller.state.eventFragments).toStrictEqual({});
      });

      it('emits the failure event when the journey was abandoned', async () => {
        const { controller, mockAdapter } = await setupFragmentController();
        controller.createEventFragment({
          id: 'signature-1',
          successEvent: 'Signature Approved',
          failureEvent: 'Signature Rejected',
        });

        controller.finalizeEventFragment('signature-1', { abandoned: true });

        expect(mockAdapter.track).toHaveBeenCalledWith(
          'Signature Rejected',
          undefined,
          withPurposeConsent({ product: true, marketing: false }),
        );
      });

      it('deletes without emitting when the relevant event name is not declared', async () => {
        const { controller, mockAdapter } = await setupFragmentController();
        controller.createEventFragment({
          id: 'transaction-ui-1',
          properties: { gas_edit_attempted: 'basic' },
        });

        controller.finalizeEventFragment('transaction-ui-1');
        controller.upsertEventFragment('transaction-ui-2', {
          properties: { gas_edit_attempted: 'basic' },
        });
        controller.finalizeEventFragment('transaction-ui-2', {
          abandoned: true,
        });

        expect(mockAdapter.track).not.toHaveBeenCalled();
        expect(controller.state.eventFragments).toStrictEqual({});
      });

      it('merges the finalize context over the fragment context', async () => {
        const { controller, mockAdapter } = await setupFragmentController();
        controller.createEventFragment({
          id: 'signature-1',
          successEvent: 'Signature Approved',
          context: { referrer: { url: 'https://dapp.test' }, keep: 'me' },
        });

        controller.finalizeEventFragment('signature-1', {
          context: { referrer: { url: 'https://other.test' } },
        });

        expect(mockAdapter.track).toHaveBeenCalledWith(
          'Signature Approved',
          undefined,
          withPurposeConsent(
            { product: true, marketing: false },
            {
              referrer: { url: 'https://other.test' },
              keep: 'me',
            },
          ),
        );
      });

      it('sends the sensitive properties on a separate anonymous payload', async () => {
        const { controller, mockAdapter } = await setupFragmentController({
          isAnonymousEventsFeatureEnabled: true,
        });
        controller.createEventFragment({
          id: 'signature-1',
          successEvent: 'Signature Approved',
          properties: { signature_type: 'personal_sign' },
          sensitiveProperties: { eip712_primary_type: 'Permit' },
        });

        controller.finalizeEventFragment('signature-1');

        expect(mockAdapter.track).toHaveBeenCalledTimes(2);
        expect(mockAdapter.track).toHaveBeenNthCalledWith(
          1,
          'Signature Approved',
          { signature_type: 'personal_sign' },
          withPurposeConsent({ product: true, marketing: false }),
        );
        expect(mockAdapter.track).toHaveBeenNthCalledWith(
          2,
          'Signature Approved',
          {
            signature_type: 'personal_sign',
            eip712_primary_type: 'Permit',
            anonymous: true,
          },
          withPurposeConsent({ product: true, marketing: false }),
        );
      });

      it('throws when the fragment does not exist', async () => {
        const { controller } = await setupFragmentController();

        expect(() => controller.finalizeEventFragment('missing')).toThrow(
          'Event fragment with id missing does not exist.',
        );
      });
    });

    describe('consent gating', () => {
      it('ignores every fragment method and writes nothing when the user has opted out', async () => {
        const { controller, mockAdapter } = await setupFragmentController({
          state: { optedIn: false, consentDecisionMade: true },
        });

        expect(
          controller.createEventFragment({
            id: 'signature-1',
            initialEvent: 'Signature Requested',
            successEvent: 'Signature Approved',
            sensitiveProperties: { eip712_primary_type: 'Permit' },
          }),
        ).toBeUndefined();
        controller.upsertEventFragment('signature-1', {
          properties: { foo: 'bar' },
        });
        controller.updateEventFragment('signature-1', {
          properties: { foo: 'bar' },
        });
        controller.deleteEventFragment('signature-1');
        controller.finalizeEventFragment('signature-1');

        expect(controller.getEventFragmentById('signature-1')).toBeUndefined();
        expect(controller.state.eventFragments).toBeUndefined();
        expect(mockAdapter.track).not.toHaveBeenCalled();
      });

      it('does not throw from updateEventFragment or finalizeEventFragment when the user has opted out', async () => {
        const { controller } = await setupFragmentController({
          state: { optedIn: false, consentDecisionMade: true },
        });

        expect(() => controller.updateEventFragment('missing')).not.toThrow();
        expect(() => controller.finalizeEventFragment('missing')).not.toThrow();
      });

      it('writes nothing while the user is undecided and the pre-consent queue is disabled', async () => {
        const { controller, mockAdapter } = await setupFragmentController({
          state: { optedIn: false, consentDecisionMade: false },
        });

        controller.createEventFragment({
          id: 'signature-1',
          initialEvent: 'Signature Requested',
          properties: { signature_type: 'personal_sign' },
        });

        expect(controller.state.eventFragments).toBeUndefined();
        expect(mockAdapter.track).not.toHaveBeenCalled();
      });

      it('accumulates while the user is undecided when the pre-consent queue holds their events, then replays them', async () => {
        const { controller, mockAdapter } = await setupFragmentController({
          state: { optedIn: false, consentDecisionMade: false },
          isPreConsentQueueEnabled: true,
        });
        controller.createEventFragment({
          id: 'signature-1',
          initialEvent: 'Signature Requested',
        });

        expect(controller.state.eventFragments).toHaveProperty('signature-1');
        expect(mockAdapter.track).not.toHaveBeenCalled();

        await controller.optIn();

        expect(mockAdapter.track).toHaveBeenCalledWith(
          'Signature Requested',
          undefined,
          withPurposeConsent({ product: true, marketing: false }),
          expect.objectContaining({ messageId: expect.any(String) }),
        );
      });

      it('accumulates again once the user opts in', async () => {
        const { controller } = await setupFragmentController({
          state: { optedIn: false, consentDecisionMade: true },
        });

        await controller.optIn();
        controller.createEventFragment({ id: 'signature-1' });

        expect(controller.state.eventFragments).toHaveProperty('signature-1');
      });

      it('drops fragments persisted before the user opted out during init', async () => {
        const { controller, mockAdapter } = await setupFragmentController({
          state: {
            optedIn: false,
            consentDecisionMade: true,
            eventFragments: {
              'signature-1': buildFragment({
                id: 'signature-1',
                persist: true,
                successEvent: 'Signature Approved',
                sensitiveProperties: { eip712_primary_type: 'Permit' },
              }),
            },
          },
        });

        expect(controller.state.eventFragments).toStrictEqual({});
        expect(mockAdapter.track).not.toHaveBeenCalled();
      });

      it('drops persisted fragments during init while the user is undecided and the pre-consent queue is disabled', async () => {
        const { controller } = await setupFragmentController({
          state: {
            optedIn: false,
            consentDecisionMade: false,
            eventFragments: {
              'signature-1': buildFragment({
                id: 'signature-1',
                persist: true,
              }),
            },
          },
        });

        expect(controller.state.eventFragments).toStrictEqual({});
      });

      it('keeps persisted fragments during init when the pre-consent queue holds events for an undecided user', async () => {
        const persisted = buildFragment({ id: 'signature-1', persist: true });
        const { controller } = await setupFragmentController({
          state: {
            optedIn: false,
            consentDecisionMade: false,
            eventFragments: { 'signature-1': persisted },
          },
          isPreConsentQueueEnabled: true,
        });

        expect(controller.state.eventFragments).toStrictEqual({
          'signature-1': persisted,
        });
      });

      it('discards fragments on resetConsentDecision when they can no longer accumulate', async () => {
        const { controller } = await setupFragmentController();
        controller.createEventFragment({ id: 'signature-1', persist: true });

        controller.resetConsentDecision();

        expect(controller.state.eventFragments).toStrictEqual({});
      });

      it('keeps fragments on resetConsentDecision when the pre-consent queue is enabled', async () => {
        const { controller } = await setupFragmentController({
          isPreConsentQueueEnabled: true,
        });
        const fragment = controller.createEventFragment({
          id: 'signature-1',
          persist: true,
        });

        controller.resetConsentDecision();

        expect(controller.state.eventFragments).toStrictEqual({
          'signature-1': fragment,
        });
      });
    });

    describe('init', () => {
      it('keeps fragments that opted into persistence and drops the rest', async () => {
        const persisted = buildFragment({ id: 'signature-1', persist: true });
        const { controller, mockAdapter } = await setupFragmentController({
          state: {
            eventFragments: {
              'signature-1': persisted,
              'transaction-ui-1': buildFragment({ id: 'transaction-ui-1' }),
              'transaction-ui-2': buildFragment({
                id: 'transaction-ui-2',
                persist: false,
                failureEvent: 'Transaction Rejected',
              }),
            },
          },
        });

        expect(controller.state.eventFragments).toStrictEqual({
          'signature-1': persisted,
        });
        expect(mockAdapter.track).not.toHaveBeenCalled();
      });

      it('drops persisted fragments whose lastUpdated is older than EVENT_FRAGMENT_MAX_AGE', async () => {
        const now = 1_800_000_000_000;
        vi.spyOn(Date, 'now').mockReturnValue(now);
        const fresh = buildFragment({
          id: 'signature-fresh',
          persist: true,
          createdAt: now - EVENT_FRAGMENT_MAX_AGE + 1,
          lastUpdated: now - EVENT_FRAGMENT_MAX_AGE + 1,
        });
        const expired = buildFragment({
          id: 'signature-expired',
          persist: true,
          createdAt: now - EVENT_FRAGMENT_MAX_AGE - 1,
          lastUpdated: now - EVENT_FRAGMENT_MAX_AGE - 1,
          sensitiveProperties: { eip712_primary_type: 'Permit' },
        });

        const { controller, mockAdapter } = await setupFragmentController({
          state: {
            eventFragments: {
              'signature-fresh': fresh,
              'signature-expired': expired,
            },
          },
        });

        expect(controller.state.eventFragments).toStrictEqual({
          'signature-fresh': fresh,
        });
        expect(mockAdapter.track).not.toHaveBeenCalled();
      });

      it('drops a fragment whose lastUpdated exceeds max age even when createdAt is recent', async () => {
        const now = 1_800_000_000_000;
        vi.spyOn(Date, 'now').mockReturnValue(now);
        const recentlyCreatedButStale = buildFragment({
          id: 'signature-1',
          persist: true,
          createdAt: now,
          lastUpdated: now - EVENT_FRAGMENT_MAX_AGE - 1,
        });

        const { controller } = await setupFragmentController({
          state: {
            eventFragments: {
              'signature-1': recentlyCreatedButStale,
            },
          },
        });

        expect(controller.state.eventFragments).toStrictEqual({});
      });

      it('keeps a fragment replaced during init even when the leftover ID was expired', async () => {
        const { geolocationHandler, geolocationRequested, resolveGeolocation } =
          createBlockingGeolocationHandler();
        const mockAdapter = createMockAdapter();
        const analyticsId = '11111111-2222-4333-8444-555555555555';
        const now = 1_800_000_000_000;
        vi.spyOn(Date, 'now').mockReturnValue(now);

        const { controller } = await setupController({
          state: {
            optedIn: true,
            consentDecisionMade: true,
            analyticsId,
            eventFragments: {
              'signature-123': buildFragment({
                id: 'signature-123',
                persist: true,
                createdAt: now - EVENT_FRAGMENT_MAX_AGE - 1,
                lastUpdated: now - EVENT_FRAGMENT_MAX_AGE - 1,
                properties: { stale: true },
              }),
            },
          },
          platformAdapter: mockAdapter,
          isEventFragmentsEnabled: true,
          isGeolocationEnabled: true,
          geolocationHandler,
          skipInit: true,
        });

        const initPromise = controller.init();
        await geolocationRequested;

        controller.createEventFragment({
          id: 'signature-123',
          successEvent: 'Signature Approved',
          properties: { signature_type: 'personal_sign' },
        });

        resolveGeolocation(buildGeolocationData());
        await initPromise;

        expect(controller.state.eventFragments).toStrictEqual({
          'signature-123': expect.objectContaining({
            id: 'signature-123',
            successEvent: 'Signature Approved',
            properties: { signature_type: 'personal_sign' },
            lastUpdated: now,
          }),
        });
      });

      it('keeps fragments created while init is in flight and still drops stale non-persistent ones', async () => {
        const { geolocationHandler, geolocationRequested, resolveGeolocation } =
          createBlockingGeolocationHandler();
        const mockAdapter = createMockAdapter();
        const analyticsId = '11111111-2222-4333-8444-555555555555';

        const { controller } = await setupController({
          state: {
            optedIn: true,
            consentDecisionMade: true,
            analyticsId,
            eventFragments: {
              'transaction-ui-1': buildFragment({ id: 'transaction-ui-1' }),
            },
          },
          platformAdapter: mockAdapter,
          isEventFragmentsEnabled: true,
          isGeolocationEnabled: true,
          geolocationHandler,
          skipInit: true,
        });

        const initPromise = controller.init();
        await geolocationRequested;

        controller.createEventFragment({
          id: 'signature-1',
          successEvent: 'Signature Approved',
          properties: { signature_type: 'personal_sign' },
        });

        resolveGeolocation(buildGeolocationData());
        await initPromise;

        expect(controller.state.eventFragments).toStrictEqual({
          'signature-1': expect.objectContaining({
            id: 'signature-1',
            successEvent: 'Signature Approved',
            properties: { signature_type: 'personal_sign' },
          }),
        });

        controller.finalizeEventFragment('signature-1');

        expect(mockAdapter.track).toHaveBeenCalledWith(
          'Signature Approved',
          { signature_type: 'personal_sign' },
          withPurposeConsent({ product: true, marketing: false }),
        );
        expect(controller.state.eventFragments).toStrictEqual({});
      });

      it('keeps a fragment that reuses an ID from a stale leftover during init', async () => {
        const { geolocationHandler, geolocationRequested, resolveGeolocation } =
          createBlockingGeolocationHandler();
        const mockAdapter = createMockAdapter();
        const analyticsId = '11111111-2222-4333-8444-555555555555';
        const staleCreatedAt = 1700000000000;

        const { controller } = await setupController({
          state: {
            optedIn: true,
            consentDecisionMade: true,
            analyticsId,
            eventFragments: {
              'signature-123': buildFragment({
                id: 'signature-123',
                createdAt: staleCreatedAt,
                lastUpdated: staleCreatedAt,
              }),
            },
          },
          platformAdapter: mockAdapter,
          isEventFragmentsEnabled: true,
          isGeolocationEnabled: true,
          geolocationHandler,
          skipInit: true,
        });

        const initPromise = controller.init();
        await geolocationRequested;

        controller.createEventFragment({
          id: 'signature-123',
          successEvent: 'Signature Approved',
          properties: { signature_type: 'personal_sign' },
        });

        resolveGeolocation(buildGeolocationData());
        await initPromise;

        expect(controller.state.eventFragments).toStrictEqual({
          'signature-123': expect.objectContaining({
            id: 'signature-123',
            successEvent: 'Signature Approved',
            properties: { signature_type: 'personal_sign' },
            createdAt: expect.any(Number),
          }),
        });
        expect(
          controller.state.eventFragments?.['signature-123']?.createdAt,
        ).not.toBe(staleCreatedAt);

        controller.finalizeEventFragment('signature-123');

        expect(mockAdapter.track).toHaveBeenCalledWith(
          'Signature Approved',
          { signature_type: 'personal_sign' },
          withPurposeConsent({ product: true, marketing: false }),
        );
        expect(controller.state.eventFragments).toStrictEqual({});
      });

      it('leaves state untouched when every fragment is persistent', async () => {
        const { controller } = await setupFragmentController({
          state: {
            eventFragments: {
              'signature-1': buildFragment({
                id: 'signature-1',
                persist: true,
              }),
            },
          },
        });
        const stateBefore = controller.state;

        await controller.init();

        expect(controller.state).toBe(stateBefore);
      });

      it('leaves state untouched when there are no fragments', async () => {
        const { controller } = await setupFragmentController();

        expect(controller.state.eventFragments).toBeUndefined();
      });

      it.each([
        ['a non-object', 'not-a-fragment'],
        ['a missing id', { ...buildFragment({ id: 'x' }), id: undefined }],
        ['an id that does not match its key', buildFragment({ id: 'other' })],
        [
          'a missing createdAt',
          { ...buildFragment({ id: 'x' }), createdAt: undefined },
        ],
        [
          'a missing lastUpdated',
          { ...buildFragment({ id: 'x' }), lastUpdated: undefined },
        ],
        [
          'non-object properties',
          { ...buildFragment({ id: 'x' }), properties: 'nope' },
        ],
        [
          'non-object sensitiveProperties',
          { ...buildFragment({ id: 'x' }), sensitiveProperties: 'nope' },
        ],
        [
          'a non-string initialEvent',
          { ...buildFragment({ id: 'x' }), initialEvent: 1 },
        ],
        [
          'a non-string successEvent',
          { ...buildFragment({ id: 'x' }), successEvent: 1 },
        ],
        [
          'a non-string failureEvent',
          { ...buildFragment({ id: 'x' }), failureEvent: 1 },
        ],
        ['a non-object context', { ...buildFragment({ id: 'x' }), context: 1 }],
        [
          'a non-boolean persist',
          { ...buildFragment({ id: 'x' }), persist: 'yes' },
        ],
      ])('drops a persisted fragment with %s', async (_description, value) => {
        const { controller } = await setupFragmentController({
          state: {
            eventFragments: {
              x: value as unknown as AnalyticsEventFragment,
            },
          },
        });

        expect(controller.state.eventFragments).toStrictEqual({});
      });
    });

    describe('optOut', () => {
      it('discards in-progress fragments', async () => {
        const { controller } = await setupFragmentController();
        controller.createEventFragment({
          id: 'signature-1',
          successEvent: 'Signature Approved',
          persist: true,
        });

        controller.optOut();

        expect(controller.state.eventFragments).toStrictEqual({});
      });

      it('leaves state untouched when there is nothing to discard', async () => {
        const { controller } = await setupFragmentController();
        controller.optOut();
        const stateBefore = controller.state;

        controller.optOut();

        expect(controller.state).toBe(stateBefore);
      });
    });

    describe('messenger actions', () => {
      it('exposes the fragment lifecycle', async () => {
        const { messenger, mockAdapter } = await setupFragmentController();

        messenger.call('AnalyticsController:createEventFragment', {
          id: 'signature-1',
          successEvent: 'Signature Approved',
        });
        messenger.call('AnalyticsController:upsertEventFragment', 'bag-1', {
          properties: { foo: 'bar' },
        });
        messenger.call(
          'AnalyticsController:updateEventFragment',
          'signature-1',
          { properties: { signature_type: 'personal_sign' } },
        );

        expect(
          messenger.call(
            'AnalyticsController:getEventFragmentById',
            'signature-1',
          ),
        ).toStrictEqual(
          expect.objectContaining({
            properties: { signature_type: 'personal_sign' },
          }),
        );

        messenger.call('AnalyticsController:deleteEventFragment', 'bag-1');
        messenger.call(
          'AnalyticsController:finalizeEventFragment',
          'signature-1',
        );

        expect(mockAdapter.track).toHaveBeenCalledWith(
          'Signature Approved',
          { signature_type: 'personal_sign' },
          withPurposeConsent({ product: true, marketing: false }),
        );
      });
    });
  });

  describe('marketing consent', () => {
    const marketingEvent = 'Deep Link Used';
    const productEvent = 'Button Clicked';
    const dualPurposeEvent = 'Perp Trade Completed';
    const eventsConfigVersion = 'a1b2c3d';
    const eventsConfig = {
      schemaVersion: '1.0.0',
      version: eventsConfigVersion,
      timestamp: 1_740_000_000_000,
      events: {
        [marketingEvent]: [AnalyticsPurpose.Marketing],
        [dualPurposeEvent]: [
          AnalyticsPurpose.Product,
          AnalyticsPurpose.Marketing,
        ],
      },
    };
    const withMarketingList = {
      eventsConfig,
    };
    const withConfiguredPurposeConsent = (
      preferences: { product: boolean; marketing: boolean },
      context: AnalyticsContext = {},
    ): AnalyticsContext =>
      withPurposeConsent(preferences, context, eventsConfigVersion);

    it('discards invalid persisted events config before classifying events', async () => {
      const adapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          analyticsId: '550e8400-e29b-41d4-a716-446655440000',
          optedIn: true,
          consentDecisionMade: true,
          optedInToMarketing: false,
          marketingConsentDecisionMade: true,
          eventsConfig: {
            ...eventsConfig,
            events: {
              [productEvent]: [],
            },
          },
        },
        platformAdapter: adapter,
        isGeolocationEnabled: false,
      });

      controller.trackEvent(createTestEvent(productEvent));

      expect(controller.state.eventsConfig).toBeUndefined();
      expect(adapter.track).toHaveBeenCalledWith(
        productEvent,
        undefined,
        withPurposeConsent({ product: true, marketing: false }),
      );
    });

    it('emits a dual-purpose event once with both allowed purposes', async () => {
      const adapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          analyticsId: '550e8400-e29b-41d4-a716-446655440000',
          optedIn: true,
          consentDecisionMade: true,
          optedInToMarketing: true,
          marketingConsentDecisionMade: true,
          eventsConfig,
        },
        platformAdapter: adapter,
        isGeolocationEnabled: false,
      });

      controller.trackEvent(
        createTestEvent(dualPurposeEvent, { value: 42, amount: '10.0' }),
      );

      expect(adapter.track).toHaveBeenCalledTimes(1);
      expect(adapter.track).toHaveBeenCalledWith(
        dualPurposeEvent,
        { value: 42, amount: '10.0' },
        withPurposeConsent(
          { product: true, marketing: true },
          {},
          eventsConfigVersion,
        ),
      );
    });

    it('emits a dual-purpose event once for the only opted-in purpose', async () => {
      const adapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          analyticsId: '550e8400-e29b-41d4-a716-446655440000',
          optedIn: false,
          consentDecisionMade: true,
          optedInToMarketing: true,
          marketingConsentDecisionMade: true,
          eventsConfig,
        },
        platformAdapter: adapter,
        isGeolocationEnabled: false,
      });

      controller.trackEvent(createTestEvent(dualPurposeEvent));

      expect(adapter.track).toHaveBeenCalledTimes(1);
      expect(adapter.track).toHaveBeenCalledWith(
        dualPurposeEvent,
        undefined,
        withPurposeConsent(
          { product: false, marketing: true },
          {},
          eventsConfigVersion,
        ),
      );
    });

    it('sends immediately when one purpose is opted in and the other is undecided', async () => {
      const adapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          analyticsId: '550e8400-e29b-41d4-a716-446655440000',
          optedIn: true,
          consentDecisionMade: true,
          optedInToMarketing: false,
          marketingConsentDecisionMade: false,
          eventsConfig,
        },
        platformAdapter: adapter,
        isGeolocationEnabled: false,
        isPreConsentQueueEnabled: true,
      });

      controller.trackEvent(createTestEvent(dualPurposeEvent));
      await controller.optInToMarketing();

      expect(adapter.track).toHaveBeenCalledTimes(1);
      expect(adapter.track).toHaveBeenCalledWith(
        dualPurposeEvent,
        undefined,
        withPurposeConsent(
          { product: true, marketing: false },
          {},
          eventsConfigVersion,
        ),
      );
    });

    it('updates a queued dual-purpose retry to the remaining allowed purpose', async () => {
      const adapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          analyticsId: '550e8400-e29b-41d4-a716-446655440000',
          optedIn: true,
          consentDecisionMade: true,
          optedInToMarketing: true,
          marketingConsentDecisionMade: true,
          eventsConfig,
        },
        platformAdapter: adapter,
        isGeolocationEnabled: false,
        isEventQueuePersistenceEnabled: true,
      });

      controller.trackEvent(createTestEvent(dualPurposeEvent));
      const { messageId } = getDeliveryOptions(adapter.track);

      controller.optOutOfMarketing();

      expect(controller.state.eventQueue?.[messageId as string]).toMatchObject({
        eventPurposes: [AnalyticsPurpose.Product, AnalyticsPurpose.Marketing],
        eventsConfigVersion,
        context: withPurposeConsent(
          { product: true, marketing: false },
          {},
          eventsConfigVersion,
        ),
      });
      expect(adapter.track).toHaveBeenCalledTimes(1);
    });

    it('keeps an already-correct consent stamp when pruning the delivery queue', async () => {
      const adapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          analyticsId: '550e8400-e29b-41d4-a716-446655440000',
          optedIn: true,
          consentDecisionMade: true,
          optedInToMarketing: false,
          marketingConsentDecisionMade: true,
          eventsConfig,
          eventQueue: {
            queued: {
              type: 'track',
              eventName: productEvent,
              messageId: 'queued',
              timestamp: '2026-01-01T00:00:00.000Z',
              eventPurposes: [AnalyticsPurpose.Product],
              eventsConfigVersion,
              context: withPurposeConsent(
                { product: true, marketing: false },
                {},
                eventsConfigVersion,
              ),
            },
          },
        },
        platformAdapter: adapter,
        isGeolocationEnabled: false,
        isEventQueuePersistenceEnabled: true,
        skipInit: true,
      });

      const queuedBefore = controller.state.eventQueue?.queued;
      controller.optOutOfMarketing();

      expect(controller.state.eventQueue?.queued).toBe(queuedBefore);
    });

    it('refreshes stale delivery-queue consent stamps on init replay', async () => {
      const adapter = createMockAdapter();
      await setupController({
        state: {
          analyticsId: '550e8400-e29b-41d4-a716-446655440000',
          optedIn: true,
          consentDecisionMade: true,
          optedInToMarketing: true,
          marketingConsentDecisionMade: true,
          eventsConfig,
          eventQueue: {
            stale: {
              type: 'track',
              eventName: dualPurposeEvent,
              messageId: 'stale',
              timestamp: '2026-01-01T00:00:00.000Z',
              eventPurposes: [
                AnalyticsPurpose.Product,
                AnalyticsPurpose.Marketing,
              ],
              eventsConfigVersion,
              // Stale stamp from before marketing opt-in.
              context: withPurposeConsent(
                { product: true, marketing: false },
                {},
                eventsConfigVersion,
              ),
            },
          },
        },
        platformAdapter: adapter,
        isGeolocationEnabled: false,
        isEventQueuePersistenceEnabled: true,
      });

      expect(adapter.track).toHaveBeenCalledWith(
        dualPurposeEvent,
        undefined,
        withPurposeConsent(
          { product: true, marketing: true },
          {},
          eventsConfigVersion,
        ),
        expect.objectContaining({ messageId: 'stale' }),
      );
    });

    it('replays a queued event using its capture-time purposes and version', async () => {
      const adapter = createMockAdapter();
      const capturedVersion = 'previous-config';
      const { controller } = await setupController({
        state: {
          analyticsId: '550e8400-e29b-41d4-a716-446655440000',
          optedIn: false,
          consentDecisionMade: true,
          optedInToMarketing: false,
          marketingConsentDecisionMade: false,
          eventsConfig: {
            ...eventsConfig,
            events: { [marketingEvent]: [AnalyticsPurpose.Product] },
          },
          preConsentEventQueue: {
            captured: {
              type: 'track',
              eventName: marketingEvent,
              messageId: 'captured',
              timestamp: '2026-01-01T00:00:00.000Z',
              eventPurposes: [AnalyticsPurpose.Marketing],
              eventsConfigVersion: capturedVersion,
            },
          },
        },
        platformAdapter: adapter,
        isGeolocationEnabled: false,
        isPreConsentQueueEnabled: true,
        skipInit: true,
      });

      await controller.optInToMarketing();

      expect(adapter.track).toHaveBeenCalledTimes(1);
      expect(adapter.track).toHaveBeenCalledWith(
        marketingEvent,
        undefined,
        withPurposeConsent(
          { product: false, marketing: true },
          {},
          capturedVersion,
        ),
        expect.anything(),
      );
    });

    it('stamps each mixed fragment lifecycle event with its own purposes', async () => {
      const adapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          analyticsId: '550e8400-e29b-41d4-a716-446655440000',
          optedIn: true,
          consentDecisionMade: true,
          optedInToMarketing: true,
          marketingConsentDecisionMade: true,
          eventsConfig,
        },
        platformAdapter: adapter,
        isGeolocationEnabled: false,
        isEventFragmentsEnabled: true,
      });

      controller.createEventFragment({
        id: 'mixed-lifecycle',
        initialEvent: productEvent,
        successEvent: marketingEvent,
      });
      controller.finalizeEventFragment('mixed-lifecycle');

      expect(adapter.track).toHaveBeenCalledTimes(2);
      expect(adapter.track).toHaveBeenNthCalledWith(
        1,
        productEvent,
        undefined,
        withConfiguredPurposeConsent({ product: true, marketing: false }),
      );
      expect(adapter.track).toHaveBeenNthCalledWith(
        2,
        marketingEvent,
        undefined,
        withConfiguredPurposeConsent({ product: false, marketing: true }),
      );
    });

    it('uses a persisted fragment purpose snapshot after config changes', async () => {
      const adapter = createMockAdapter();
      const capturedVersion = 'previous-config';
      const now = Date.now();
      const { controller } = await setupController({
        state: {
          analyticsId: '550e8400-e29b-41d4-a716-446655440000',
          optedIn: false,
          consentDecisionMade: true,
          optedInToMarketing: true,
          marketingConsentDecisionMade: true,
          eventsConfig: {
            ...eventsConfig,
            events: { [marketingEvent]: [AnalyticsPurpose.Product] },
          },
          eventFragments: {
            captured: {
              id: 'captured',
              successEvent: marketingEvent,
              properties: {},
              sensitiveProperties: {},
              createdAt: now,
              lastUpdated: now,
              eventPurposes: { [marketingEvent]: [AnalyticsPurpose.Marketing] },
              eventsConfigVersion: capturedVersion,
            },
          },
        },
        platformAdapter: adapter,
        isGeolocationEnabled: false,
        isEventFragmentsEnabled: true,
        skipInit: true,
      });

      controller.finalizeEventFragment('captured');

      expect(adapter.track).toHaveBeenCalledWith(
        marketingEvent,
        undefined,
        withPurposeConsent(
          { product: false, marketing: true },
          {},
          capturedVersion,
        ),
      );
    });

    it('classifies trackView names the same way as trackEvent', async () => {
      const adapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          analyticsId: '550e8400-e29b-41d4-a716-446655440000',
          optedIn: false,
          consentDecisionMade: true,
          optedInToMarketing: true,
          marketingConsentDecisionMade: true,
          ...withMarketingList,
        },
        platformAdapter: adapter,
        isGeolocationEnabled: false,
      });

      controller.trackView(marketingEvent);
      controller.trackView(productEvent);

      expect(adapter.view).toHaveBeenCalledTimes(1);
      expect(adapter.view).toHaveBeenCalledWith(
        marketingEvent,
        undefined,
        withConfiguredPurposeConsent({ product: false, marketing: true }),
      );
    });

    it('emits marketing events when only marketing consent is on', async () => {
      const adapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          analyticsId: '550e8400-e29b-41d4-a716-446655440000',
          optedIn: false,
          consentDecisionMade: true,
          optedInToMarketing: true,
          marketingConsentDecisionMade: true,
          ...withMarketingList,
        },
        platformAdapter: adapter,
        isGeolocationEnabled: false,
      });

      controller.trackEvent(createTestEvent(marketingEvent));
      controller.trackEvent(createTestEvent(productEvent));

      expect(adapter.track).toHaveBeenCalledTimes(1);
      expect(adapter.track).toHaveBeenCalledWith(
        marketingEvent,
        undefined,
        withConfiguredPurposeConsent({ product: false, marketing: true }),
      );
    });

    it('stamps marketing consent on marketing track and view payloads', async () => {
      const adapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          analyticsId: '550e8400-e29b-41d4-a716-446655440000',
          optedIn: false,
          consentDecisionMade: true,
          optedInToMarketing: true,
          marketingConsentDecisionMade: true,
          ...withMarketingList,
        },
        platformAdapter: adapter,
        isGeolocationEnabled: false,
      });

      controller.trackEvent(createTestEvent(marketingEvent), {
        page: { path: '/home' },
      });
      controller.trackView(marketingEvent, undefined, {
        page: { path: '/home' },
      });

      expect(adapter.track).toHaveBeenCalledWith(
        marketingEvent,
        undefined,
        withConfiguredPurposeConsent(
          { product: false, marketing: true },
          { page: { path: '/home' } },
        ),
      );
      expect(adapter.view).toHaveBeenCalledWith(
        marketingEvent,
        undefined,
        withConfiguredPurposeConsent(
          { product: false, marketing: true },
          { page: { path: '/home' } },
        ),
      );
    });

    it('stamps product consent on product payloads', async () => {
      const adapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          analyticsId: '550e8400-e29b-41d4-a716-446655440000',
          optedIn: true,
          consentDecisionMade: true,
          optedInToMarketing: true,
          marketingConsentDecisionMade: true,
          ...withMarketingList,
        },
        platformAdapter: adapter,
        isGeolocationEnabled: false,
      });

      controller.trackEvent(createTestEvent(productEvent));

      expect(adapter.track).toHaveBeenCalledWith(
        productEvent,
        undefined,
        withConfiguredPurposeConsent({ product: true, marketing: false }),
      );
    });

    it('stamps the same consent on identified and anonymous payloads', async () => {
      const adapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          analyticsId: '550e8400-e29b-41d4-a716-446655440000',
          optedIn: false,
          consentDecisionMade: true,
          optedInToMarketing: true,
          marketingConsentDecisionMade: true,
          ...withMarketingList,
        },
        platformAdapter: adapter,
        isAnonymousEventsFeatureEnabled: true,
        geolocation: {
          country: 'US',
          region: 'WA',
          timezone: 'America/Los_Angeles',
        },
      });

      controller.trackEvent(
        createTestEvent(
          marketingEvent,
          { prop: 'value' },
          { sensitive_prop: 'secret' },
        ),
        { page: { path: '/home' } },
      );

      expect(adapter.track).toHaveBeenNthCalledWith(
        1,
        marketingEvent,
        { prop: 'value' },
        withConfiguredPurposeConsent(
          { product: false, marketing: true },
          {
            page: { path: '/home' },
            location: {
              country_code: 'US',
              region: 'WA',
              timezone: 'America/Los_Angeles',
            },
          },
        ),
      );
      expect(adapter.track).toHaveBeenNthCalledWith(
        2,
        marketingEvent,
        {
          prop: 'value',
          sensitive_prop: 'secret',
          anonymous: true,
        },
        withConfiguredPurposeConsent(
          { product: false, marketing: true },
          { page: { path: '/home' } },
        ),
      );
    });

    it('emits product events when only product consent is on', async () => {
      const adapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          analyticsId: '550e8400-e29b-41d4-a716-446655440000',
          optedIn: true,
          consentDecisionMade: true,
          optedInToMarketing: false,
          marketingConsentDecisionMade: true,
          ...withMarketingList,
        },
        platformAdapter: adapter,
        isGeolocationEnabled: false,
      });

      controller.trackEvent(createTestEvent(marketingEvent));
      controller.trackEvent(createTestEvent(productEvent));

      expect(adapter.track).toHaveBeenCalledTimes(1);
      expect(adapter.track).toHaveBeenCalledWith(
        productEvent,
        undefined,
        withConfiguredPurposeConsent({ product: true, marketing: false }),
      );
    });

    it('does not emit any event when both consents are off', async () => {
      const adapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          analyticsId: '550e8400-e29b-41d4-a716-446655440000',
          optedIn: false,
          consentDecisionMade: true,
          optedInToMarketing: false,
          marketingConsentDecisionMade: true,
          ...withMarketingList,
        },
        platformAdapter: adapter,
        isGeolocationEnabled: false,
      });

      controller.trackEvent(createTestEvent(marketingEvent));
      controller.trackEvent(createTestEvent(productEvent));

      expect(adapter.track).not.toHaveBeenCalled();
    });

    it('uses the persisted events config for classification', async () => {
      const adapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          analyticsId: '550e8400-e29b-41d4-a716-446655440000',
          optedIn: false,
          consentDecisionMade: true,
          optedInToMarketing: true,
          marketingConsentDecisionMade: true,
          eventsConfig: {
            ...eventsConfig,
            events: { 'Campaign Opened': [AnalyticsPurpose.Marketing] },
          },
        },
        platformAdapter: adapter,
        isGeolocationEnabled: false,
      });

      controller.trackEvent(createTestEvent('Campaign Opened'));
      controller.trackEvent(createTestEvent(marketingEvent));

      expect(adapter.track).toHaveBeenCalledTimes(1);
      expect(adapter.track).toHaveBeenCalledWith(
        'Campaign Opened',
        undefined,
        withConfiguredPurposeConsent({ product: false, marketing: true }),
      );
    });

    it('replays only marketing pre-consent events on optInToMarketing', async () => {
      const adapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          analyticsId: '550e8400-e29b-41d4-a716-446655440000',
          optedIn: false,
          consentDecisionMade: false,
          optedInToMarketing: false,
          marketingConsentDecisionMade: false,
          ...withMarketingList,
        },
        platformAdapter: adapter,
        isGeolocationEnabled: false,
        isPreConsentQueueEnabled: true,
      });

      controller.trackEvent(createTestEvent(marketingEvent));
      controller.trackEvent(createTestEvent(productEvent));
      expect(adapter.track).not.toHaveBeenCalled();

      await controller.optInToMarketing();

      expect(adapter.track).toHaveBeenCalledTimes(1);
      expect(adapter.track).toHaveBeenCalledWith(
        marketingEvent,
        undefined,
        withConfiguredPurposeConsent({ product: false, marketing: true }),
        expect.anything(),
      );
    });

    it('drops marketing fragments on optOutOfMarketing and keeps product fragments', async () => {
      const { controller } = await setupController({
        state: {
          analyticsId: '550e8400-e29b-41d4-a716-446655440000',
          optedIn: true,
          consentDecisionMade: true,
          optedInToMarketing: true,
          marketingConsentDecisionMade: true,
          ...withMarketingList,
        },
        isGeolocationEnabled: false,
        isEventFragmentsEnabled: true,
      });

      controller.createEventFragment({
        id: 'marketing-1',
        successEvent: marketingEvent,
      });
      controller.createEventFragment({
        id: 'product-1',
        successEvent: productEvent,
      });

      controller.optOutOfMarketing();

      expect(controller.state.eventFragments).toStrictEqual({
        'product-1': expect.objectContaining({ id: 'product-1' }),
      });
    });

    it('retains a mixed-purpose fragment when one declared purpose is allowed', async () => {
      const { controller } = await setupController({
        state: {
          analyticsId: '550e8400-e29b-41d4-a716-446655440000',
          optedIn: false,
          consentDecisionMade: true,
          optedInToMarketing: true,
          marketingConsentDecisionMade: true,
          ...withMarketingList,
        },
        isGeolocationEnabled: false,
        isEventFragmentsEnabled: true,
      });

      const fragment = controller.createEventFragment({
        id: 'mixed-1',
        initialEvent: productEvent,
        successEvent: marketingEvent,
      });

      expect(fragment?.eventPurposes).toStrictEqual({
        [productEvent]: [AnalyticsPurpose.Product],
        [marketingEvent]: [AnalyticsPurpose.Marketing],
      });
      expect(fragment?.context).toBeUndefined();
      expect(controller.state.eventFragments).toHaveProperty('mixed-1');

      controller.optOutOfMarketing();

      expect(controller.state.eventFragments).toStrictEqual({});
    });

    it('creates a mixed-purpose fragment and emits only its allowed initial event', async () => {
      const adapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          analyticsId: '550e8400-e29b-41d4-a716-446655440000',
          optedIn: true,
          consentDecisionMade: true,
          optedInToMarketing: false,
          marketingConsentDecisionMade: true,
          ...withMarketingList,
        },
        isGeolocationEnabled: false,
        isEventFragmentsEnabled: true,
        platformAdapter: adapter,
      });

      const fragment = controller.createEventFragment({
        id: 'mixed-1',
        initialEvent: productEvent,
        successEvent: marketingEvent,
      });

      expect(fragment?.eventPurposes).toStrictEqual({
        [productEvent]: [AnalyticsPurpose.Product],
        [marketingEvent]: [AnalyticsPurpose.Marketing],
      });
      expect(controller.state.eventFragments).toHaveProperty('mixed-1');
      expect(adapter.track).toHaveBeenCalledTimes(1);
      expect(adapter.track).toHaveBeenCalledWith(
        productEvent,
        undefined,
        withConfiguredPurposeConsent({ product: true, marketing: false }),
      );
    });

    it('classifies fragments by event names, not caller consent context', async () => {
      const { controller } = await setupController({
        state: {
          analyticsId: '550e8400-e29b-41d4-a716-446655440000',
          optedIn: true,
          consentDecisionMade: true,
          optedInToMarketing: false,
          marketingConsentDecisionMade: true,
          ...withMarketingList,
        },
        isGeolocationEnabled: false,
        isEventFragmentsEnabled: true,
      });

      // Disagreeing caller consent must not affect classification, and must
      // remain as plain caller metadata on the fragment.
      const callerContext = {
        page: { path: '/settings' },
        consent: {
          categoryPreferences: { product: false, marketing: true },
        },
      };
      const fragment = controller.createEventFragment({
        id: 'product-1',
        successEvent: productEvent,
        context: callerContext,
      });

      expect(fragment).toStrictEqual(
        expect.objectContaining({
          id: 'product-1',
          successEvent: productEvent,
          eventPurposes: {
            [productEvent]: [AnalyticsPurpose.Product],
          },
          context: callerContext,
        }),
      );
      expect(
        controller.state.eventFragments?.['product-1']?.context,
      ).toStrictEqual(callerContext);
    });

    it('keeps a purpose-stamped fragment when config is absent', async () => {
      const now = Date.now();
      const { controller } = await setupController({
        state: {
          analyticsId: '550e8400-e29b-41d4-a716-446655440000',
          optedIn: false,
          consentDecisionMade: true,
          optedInToMarketing: true,
          marketingConsentDecisionMade: true,
          // Config missing: name lookup would otherwise treat this as product.
          eventFragments: {
            'marketing-1': {
              id: 'marketing-1',
              successEvent: marketingEvent,
              properties: {},
              sensitiveProperties: {},
              createdAt: now,
              lastUpdated: now,
              persist: true,
              eventPurposes: {
                [marketingEvent]: [AnalyticsPurpose.Marketing],
              },
              eventsConfigVersion,
            },
          },
        },
        isGeolocationEnabled: false,
        isEventFragmentsEnabled: true,
        skipInit: true,
      });

      controller.optOut();

      expect(controller.state.eventFragments).toStrictEqual({
        'marketing-1': expect.objectContaining({
          id: 'marketing-1',
          eventPurposes: {
            [marketingEvent]: [AnalyticsPurpose.Marketing],
          },
          eventsConfigVersion,
        }),
      });

      controller.optOutOfMarketing();

      expect(controller.state.eventFragments).toStrictEqual({});
    });

    it('classifies a marketing fragment from event names even if caller consent context disagrees', async () => {
      const { controller } = await setupController({
        state: {
          analyticsId: '550e8400-e29b-41d4-a716-446655440000',
          optedIn: false,
          consentDecisionMade: true,
          optedInToMarketing: true,
          marketingConsentDecisionMade: true,
          ...withMarketingList,
        },
        isGeolocationEnabled: false,
        isEventFragmentsEnabled: true,
      });

      const callerContext = {
        consent: {
          categoryPreferences: { product: true, marketing: false },
        },
      };
      const fragment = controller.createEventFragment({
        id: 'marketing-1',
        successEvent: marketingEvent,
        context: callerContext,
      });

      expect(fragment).toStrictEqual(
        expect.objectContaining({
          id: 'marketing-1',
          successEvent: marketingEvent,
          eventPurposes: {
            [marketingEvent]: [AnalyticsPurpose.Marketing],
          },
          context: callerContext,
        }),
      );
    });

    it('stops emitting marketing events after optOutOfMarketing', async () => {
      const adapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          analyticsId: '550e8400-e29b-41d4-a716-446655440000',
          optedIn: true,
          consentDecisionMade: true,
          optedInToMarketing: true,
          marketingConsentDecisionMade: true,
          ...withMarketingList,
        },
        platformAdapter: adapter,
        isGeolocationEnabled: false,
      });

      controller.optOutOfMarketing();
      controller.trackEvent(createTestEvent(marketingEvent));
      controller.trackEvent(createTestEvent(productEvent));

      expect(controller.state.optedInToMarketing).toBe(false);
      expect(controller.state.marketingConsentDecisionMade).toBe(true);
      expect(adapter.track).toHaveBeenCalledTimes(1);
      expect(adapter.track).toHaveBeenCalledWith(
        productEvent,
        undefined,
        withConfiguredPurposeConsent({ product: true, marketing: false }),
      );
    });

    it('resets marketing consent without changing product consent', async () => {
      const { controller } = await setupController({
        state: {
          analyticsId: '550e8400-e29b-41d4-a716-446655440000',
          optedIn: true,
          consentDecisionMade: true,
          optedInToMarketing: true,
          marketingConsentDecisionMade: true,
        },
        isGeolocationEnabled: false,
      });

      controller.resetMarketingConsentDecision();

      expect(controller.state.optedIn).toBe(true);
      expect(controller.state.optedInToMarketing).toBe(false);
      expect(controller.state.marketingConsentDecisionMade).toBe(false);
    });

    it('keeps marketing fragments when marketing consent is reset to undecided with pre-consent enabled', async () => {
      const { controller } = await setupController({
        state: {
          analyticsId: '550e8400-e29b-41d4-a716-446655440000',
          optedIn: true,
          consentDecisionMade: true,
          optedInToMarketing: true,
          marketingConsentDecisionMade: true,
        },
        isGeolocationEnabled: false,
        isEventFragmentsEnabled: true,
        isPreConsentQueueEnabled: true,
      });

      controller.createEventFragment({
        id: 'marketing-1',
        successEvent: marketingEvent,
      });

      controller.resetMarketingConsentDecision();

      expect(controller.state.eventFragments).toStrictEqual({
        'marketing-1': expect.objectContaining({ id: 'marketing-1' }),
      });
    });

    it('preserves fragment context when an update omits context', async () => {
      const { controller } = await setupController({
        state: {
          analyticsId: '550e8400-e29b-41d4-a716-446655440000',
          optedIn: true,
          consentDecisionMade: true,
        },
        isGeolocationEnabled: false,
        isEventFragmentsEnabled: true,
      });

      controller.createEventFragment({
        id: 'bag-1',
        successEvent: productEvent,
      });
      controller.updateEventFragment('bag-1', {
        context: { page: { path: '/settings' } },
      });
      controller.updateEventFragment('bag-1', {
        properties: { step: '1' },
      });

      expect(controller.getEventFragmentById('bag-1')).toStrictEqual(
        expect.objectContaining({
          properties: { step: '1' },
          context: {
            page: { path: '/settings' },
          },
        }),
      );
    });

    it('keeps the persisted events config across init', async () => {
      const { controller } = await setupController({
        state: {
          analyticsId: '550e8400-e29b-41d4-a716-446655440000',
          optedIn: false,
          consentDecisionMade: true,
          optedInToMarketing: true,
          marketingConsentDecisionMade: true,
          eventsConfig: {
            ...eventsConfig,
            events: { 'Campaign Opened': [AnalyticsPurpose.Marketing] },
          },
        },
        isGeolocationEnabled: false,
      });

      expect(controller.state.eventsConfig).toStrictEqual({
        ...eventsConfig,
        events: { 'Campaign Opened': [AnalyticsPurpose.Marketing] },
      });
    });

    it('treats every name as product when config is absent', async () => {
      const adapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          analyticsId: '550e8400-e29b-41d4-a716-446655440000',
          optedIn: false,
          consentDecisionMade: true,
          optedInToMarketing: true,
          marketingConsentDecisionMade: true,
        },
        platformAdapter: adapter,
        isGeolocationEnabled: false,
      });

      controller.trackEvent(createTestEvent(marketingEvent));

      expect(controller.state.eventsConfig).toBeUndefined();
      expect(adapter.track).not.toHaveBeenCalled();
    });

    it('queues marketing views while marketing consent is undecided', async () => {
      const adapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          analyticsId: '550e8400-e29b-41d4-a716-446655440000',
          optedIn: false,
          consentDecisionMade: true,
          optedInToMarketing: false,
          marketingConsentDecisionMade: false,
          ...withMarketingList,
        },
        platformAdapter: adapter,
        isGeolocationEnabled: false,
        isPreConsentQueueEnabled: true,
      });

      controller.trackView(marketingEvent);

      expect(adapter.view).not.toHaveBeenCalled();
      await controller.optInToMarketing();
      expect(adapter.view).toHaveBeenCalledWith(
        marketingEvent,
        undefined,
        withConfiguredPurposeConsent({ product: false, marketing: true }),
        expect.anything(),
      );
    });

    it('allows nameless fragment calls when only marketing consent is on', async () => {
      const { controller } = await setupController({
        state: {
          analyticsId: '550e8400-e29b-41d4-a716-446655440000',
          optedIn: false,
          consentDecisionMade: true,
          optedInToMarketing: true,
          marketingConsentDecisionMade: true,
        },
        isGeolocationEnabled: false,
        isEventFragmentsEnabled: true,
      });

      expect(controller.getEventFragmentById('missing')).toBeUndefined();
    });

    it('drops invalid delivery-queue items when reconciling consent', async () => {
      const { controller } = await setupController({
        state: {
          analyticsId: '550e8400-e29b-41d4-a716-446655440000',
          optedIn: true,
          consentDecisionMade: true,
          optedInToMarketing: true,
          marketingConsentDecisionMade: true,
          eventsConfig,
          eventQueue: {
            invalid: 'not-an-event',
            'keep-me': {
              type: 'track',
              eventName: marketingEvent,
              messageId: 'keep-me',
              timestamp: '2026-01-01T00:00:00.000Z',
            },
            identify: {
              type: 'identify',
              userId: '550e8400-e29b-41d4-a716-446655440000',
              messageId: 'identify',
              timestamp: '2026-01-01T00:00:01.000Z',
            },
          },
        },
        isGeolocationEnabled: false,
        isEventQueuePersistenceEnabled: true,
        skipInit: true,
      });

      controller.optOut();

      expect(controller.state.eventQueue).toStrictEqual({
        'keep-me': expect.objectContaining({
          eventName: marketingEvent,
        }),
      });
      expect(controller.state.eventQueue).not.toHaveProperty('identify');
    });

    it('drops queued identify on product opt-out while keeping marketing tracks', async () => {
      const { controller } = await setupController({
        state: {
          analyticsId: '550e8400-e29b-41d4-a716-446655440000',
          optedIn: true,
          consentDecisionMade: true,
          optedInToMarketing: true,
          marketingConsentDecisionMade: true,
          ...withMarketingList,
          eventQueue: {
            identify: {
              type: 'identify',
              userId: '550e8400-e29b-41d4-a716-446655440000',
              messageId: 'identify',
              timestamp: '2026-01-01T00:00:01.000Z',
            },
            marketing: {
              type: 'track',
              eventName: marketingEvent,
              messageId: 'marketing',
              timestamp: '2026-01-01T00:00:02.000Z',
            },
          },
        },
        isGeolocationEnabled: false,
        isEventQueuePersistenceEnabled: true,
        skipInit: true,
      });

      controller.optOut();

      expect(controller.state.eventQueue).toStrictEqual({
        marketing: expect.objectContaining({
          eventName: marketingEvent,
        }),
      });
      expect(controller.state.eventQueue).not.toHaveProperty('identify');
    });

    it('filters unstamped queued events by event name', async () => {
      const { controller } = await setupController({
        state: {
          analyticsId: '550e8400-e29b-41d4-a716-446655440000',
          optedIn: true,
          consentDecisionMade: true,
          optedInToMarketing: true,
          marketingConsentDecisionMade: true,
          eventsConfig,
          eventQueue: {
            'legacy-product': {
              type: 'track',
              eventName: productEvent,
              messageId: 'legacy-product',
              timestamp: '2026-01-01T00:00:00.000Z',
            },
            'legacy-marketing': {
              type: 'track',
              eventName: marketingEvent,
              messageId: 'legacy-marketing',
              timestamp: '2026-01-01T00:00:01.000Z',
            },
          },
        },
        isGeolocationEnabled: false,
        isEventQueuePersistenceEnabled: true,
        skipInit: true,
      });

      controller.optOut();

      expect(controller.state.eventQueue).toStrictEqual({
        'legacy-marketing': expect.objectContaining({
          eventName: marketingEvent,
        }),
      });
    });

    it('filters unstamped queued views by name', async () => {
      const { controller } = await setupController({
        state: {
          analyticsId: '550e8400-e29b-41d4-a716-446655440000',
          optedIn: true,
          consentDecisionMade: true,
          optedInToMarketing: true,
          marketingConsentDecisionMade: true,
          eventsConfig,
          eventQueue: {
            'legacy-view': {
              type: 'view',
              name: marketingEvent,
              messageId: 'legacy-view',
              timestamp: '2026-01-01T00:00:00.000Z',
            },
          },
        },
        isGeolocationEnabled: false,
        isEventQueuePersistenceEnabled: true,
        skipInit: true,
      });

      controller.optOut();

      expect(controller.state.eventQueue).toStrictEqual({
        'legacy-view': expect.objectContaining({
          name: marketingEvent,
        }),
      });
    });

    it('drops unstamped marketing fragments on optOutOfMarketing', async () => {
      const { controller } = await setupController({
        state: {
          analyticsId: '550e8400-e29b-41d4-a716-446655440000',
          optedIn: true,
          consentDecisionMade: true,
          optedInToMarketing: true,
          marketingConsentDecisionMade: true,
          eventsConfig,
          eventFragments: {
            legacy: {
              id: 'legacy',
              successEvent: marketingEvent,
              properties: {},
              sensitiveProperties: {},
              createdAt: 1,
              lastUpdated: Date.now(),
            },
          },
        },
        isGeolocationEnabled: false,
        isEventFragmentsEnabled: true,
        skipInit: true,
      });

      controller.optOutOfMarketing();

      expect(controller.state.eventFragments).toStrictEqual({});
    });

    it('merges caller context onto a persisted fragment that has none', async () => {
      const { controller } = await setupController({
        state: {
          analyticsId: '550e8400-e29b-41d4-a716-446655440000',
          optedIn: true,
          consentDecisionMade: true,
          eventFragments: {
            bag: {
              id: 'bag',
              properties: {},
              sensitiveProperties: {},
              createdAt: 1,
              lastUpdated: Date.now(),
            },
          },
        },
        isGeolocationEnabled: false,
        isEventFragmentsEnabled: true,
        skipInit: true,
      });

      controller.updateEventFragment('bag', {
        context: { page: { path: '/home' } },
      });

      expect(controller.state.eventFragments?.bag?.context).toStrictEqual({
        page: { path: '/home' },
      });
    });

    it('keeps context unset when updating a persisted fragment that has none', async () => {
      const { controller } = await setupController({
        state: {
          analyticsId: '550e8400-e29b-41d4-a716-446655440000',
          optedIn: true,
          consentDecisionMade: true,
          eventFragments: {
            bag: {
              id: 'bag',
              properties: {},
              sensitiveProperties: {},
              createdAt: 1,
              lastUpdated: Date.now(),
            },
          },
        },
        isGeolocationEnabled: false,
        isEventFragmentsEnabled: true,
        skipInit: true,
      });

      controller.updateEventFragment('bag', {
        properties: { step: '1' },
      });

      expect(controller.state.eventFragments?.bag).toStrictEqual(
        expect.objectContaining({
          properties: { step: '1' },
        }),
      );
      expect(controller.state.eventFragments?.bag).not.toHaveProperty(
        'context',
      );
    });

    it('drops invalid pre-consent items when replaying marketing events', async () => {
      const adapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          analyticsId: '550e8400-e29b-41d4-a716-446655440000',
          optedIn: false,
          consentDecisionMade: true,
          optedInToMarketing: false,
          marketingConsentDecisionMade: false,
          eventsConfig,
          preConsentEventQueue: {
            invalid: 'not-an-event',
            'keep-me': {
              type: 'track',
              eventName: marketingEvent,
              messageId: 'keep-me',
              timestamp: '2026-01-01T00:00:00.000Z',
              eventPurposes: [AnalyticsPurpose.Marketing],
              eventsConfigVersion,
            },
          },
        },
        platformAdapter: adapter,
        isGeolocationEnabled: false,
        isPreConsentQueueEnabled: true,
        skipInit: true,
      });

      await controller.optInToMarketing();

      expect(adapter.track).toHaveBeenCalledWith(
        marketingEvent,
        undefined,
        withConfiguredPurposeConsent({ product: false, marketing: true }),
        expect.anything(),
      );
    });

    it('drops invalid pre-consent items when consent is declined', async () => {
      const { controller } = await setupController({
        state: {
          analyticsId: '550e8400-e29b-41d4-a716-446655440000',
          optedIn: false,
          consentDecisionMade: true,
          optedInToMarketing: false,
          marketingConsentDecisionMade: false,
          eventsConfig,
          preConsentEventQueue: {
            invalid: 'not-an-event',
          },
        },
        isGeolocationEnabled: false,
        isPreConsentQueueEnabled: true,
        skipInit: true,
      });

      controller.optOutOfMarketing();

      expect(controller.state.preConsentEventQueue).toStrictEqual({});
    });

    it('clears an empty fragment map when the feature is disabled', async () => {
      const { controller } = await setupController({
        state: {
          analyticsId: '550e8400-e29b-41d4-a716-446655440000',
          optedIn: true,
          eventFragments: {},
        },
        isGeolocationEnabled: false,
        isEventFragmentsEnabled: false,
      });

      expect(controller.state.eventFragments).toStrictEqual({});
    });

    it('does not drop marketing queued events when opting out of product analytics', async () => {
      const adapter = createMockAdapter();
      const { controller } = await setupController({
        state: {
          analyticsId: '550e8400-e29b-41d4-a716-446655440000',
          optedIn: true,
          consentDecisionMade: true,
          optedInToMarketing: false,
          marketingConsentDecisionMade: false,
          ...withMarketingList,
        },
        platformAdapter: adapter,
        isGeolocationEnabled: false,
        isPreConsentQueueEnabled: true,
      });

      controller.trackEvent(createTestEvent(marketingEvent));
      controller.optOut();
      await controller.optInToMarketing();

      expect(adapter.track).toHaveBeenCalledWith(
        marketingEvent,
        undefined,
        withConfiguredPurposeConsent({ product: false, marketing: true }),
        expect.anything(),
      );
    });
  });

  describe('trackErrorAsAnalytics', () => {
    const analyticsId = '12121212-1212-4121-8121-121212121212';
    const source = 'test';

    async function setupTrackingController(
      state: Partial<AnalyticsControllerState> = {},
      {
        isPreConsentQueueEnabled = false,
      }: {
        isPreConsentQueueEnabled?: boolean;
      } = {},
    ): Promise<
      SetupControllerReturn & {
        platformAdapter: MockAnalyticsPlatformAdapter;
      }
    > {
      const platformAdapter = createMockAdapter();
      const setup = await setupController({
        state: {
          optedIn: true,
          consentDecisionMade: true,
          analyticsId,
          ...state,
        },
        platformAdapter,
        isGeolocationEnabled: false,
        isPreConsentQueueEnabled,
      });

      return { ...setup, platformAdapter };
    }

    function expectErrorOccurred(
      platformAdapter: MockAnalyticsPlatformAdapter,
      errorMessage: string,
      eventSource = source,
    ): void {
      expect(platformAdapter.track).toHaveBeenCalledWith(
        ERROR_OCCURRED_EVENT_NAME,
        {
          source: eventSource,
          error_message: errorMessage,
        },
        withPurposeConsent({ product: true, marketing: false }),
      );
    }

    describe('error normalization', () => {
      it('emits the sanitized message and no stack for an Error instance', async () => {
        const { controller, platformAdapter } = await setupTrackingController();

        controller.trackErrorAsAnalytics(new Error('boom'), { source });

        expect(platformAdapter.track).toHaveBeenCalledTimes(1);
        expectErrorOccurred(platformAdapter, 'boom');
      });

      it('normalizes error message whitespace', async () => {
        const { controller, platformAdapter } = await setupTrackingController();

        controller.trackErrorAsAnalytics(
          new Error('failed\nwith   whitespace\taround'),
          { source },
        );

        expect(platformAdapter.track).toHaveBeenCalledTimes(1);
        expectErrorOccurred(platformAdapter, 'failed with whitespace around');
      });

      it('truncates messages above the 500 character cap', async () => {
        const { controller, platformAdapter } = await setupTrackingController();

        controller.trackErrorAsAnalytics(new Error('x'.repeat(600)), {
          source,
        });

        expect(platformAdapter.track.mock.calls[0]?.[1]).toStrictEqual({
          source,
          error_message: `${'x'.repeat(499)}…`,
        });
      });

      it('sanitizes non-Error thrown values', async () => {
        const { controller, platformAdapter } = await setupTrackingController();

        controller.trackErrorAsAnalytics('unexpected\n  string   value', {
          source,
        });

        expect(platformAdapter.track).toHaveBeenCalledTimes(1);
        expectErrorOccurred(platformAdapter, 'unexpected string value');
      });

      it('uses a string message property on a non-Error object', async () => {
        const { controller, platformAdapter } = await setupTrackingController();

        controller.trackErrorAsAnalytics(
          { message: 'from object\nvalue' },
          { source },
        );

        expect(platformAdapter.track).toHaveBeenCalledTimes(1);
        expectErrorOccurred(platformAdapter, 'from object value');
      });

      it('stringifies other non-Error thrown values', async () => {
        const { controller, platformAdapter } = await setupTrackingController();

        controller.trackErrorAsAnalytics(42, { source });

        expect(platformAdapter.track).toHaveBeenCalledTimes(1);
        expectErrorOccurred(platformAdapter, '42');
      });

      it('reports values without a string message as Unknown error', async () => {
        const { controller, platformAdapter } = await setupTrackingController();

        controller.trackErrorAsAnalytics({ message: 1 }, { source });

        expect(platformAdapter.track).toHaveBeenCalledTimes(1);
        expectErrorOccurred(platformAdapter, 'Unknown error');
      });

      it('reports null as Unknown error without throwing', async () => {
        const { controller, platformAdapter } = await setupTrackingController();

        expect(() => {
          controller.trackErrorAsAnalytics(null, { source });
        }).not.toThrow();

        expectErrorOccurred(platformAdapter, 'Unknown error');
      });

      it('reports undefined as Unknown error without throwing', async () => {
        const { controller, platformAdapter } = await setupTrackingController();

        expect(() => {
          controller.trackErrorAsAnalytics(undefined, { source });
        }).not.toThrow();

        expectErrorOccurred(platformAdapter, 'Unknown error');
      });
    });

    describe('canonical schema', () => {
      it('emits Error Occurred with source and error_message only by default', async () => {
        const { controller, platformAdapter } = await setupTrackingController();

        controller.trackErrorAsAnalytics(new Error('boom'), {
          source,
          volumeControls: {
            samplingRate: 1,
            dedupWindowMs: 12_345,
            sessionCap: 7,
          },
        });

        expect(platformAdapter.track).toHaveBeenCalledTimes(1);
        expect(platformAdapter.track.mock.calls[0]?.[1]).toStrictEqual({
          source,
          error_message: 'boom',
        });
      });

      it('merges caller properties into the event payload', async () => {
        const { controller, platformAdapter } = await setupTrackingController();

        controller.trackErrorAsAnalytics(
          new Error('boom'),
          { source },
          {
            anonymous: true,
          },
        );

        expect(platformAdapter.track).toHaveBeenCalledTimes(1);
        expect(platformAdapter.track.mock.calls[0]?.[1]).toStrictEqual({
          anonymous: true,
          source,
          error_message: 'boom',
        });
      });

      it('keeps sanitized source and error_message over caller properties', async () => {
        const { controller, platformAdapter } = await setupTrackingController();

        controller.trackErrorAsAnalytics(
          new Error('real message'),
          { source },
          {
            source: 'spoofed-source',
            error_message: 'spoofed message',
            anonymous: true,
          },
        );

        expect(platformAdapter.track).toHaveBeenCalledTimes(1);
        expect(platformAdapter.track.mock.calls[0]?.[1]).toStrictEqual({
          anonymous: true,
          source,
          error_message: 'real message',
        });
      });
    });

    describe('fail-safe behavior', () => {
      it('does not throw or consume the session budget when tracking throws', async () => {
        const { controller, platformAdapter } = await setupTrackingController();
        platformAdapter.track.mockImplementationOnce(() => {
          throw new Error('dispatch failed');
        });
        const options = {
          source,
          volumeControls: { sessionCap: 1 },
        };

        expect(() => {
          controller.trackErrorAsAnalytics(new Error('boom'), options);
        }).not.toThrow();
        controller.trackErrorAsAnalytics(new Error('boom'), options);

        expect(platformAdapter.track).toHaveBeenCalledTimes(2);
      });

      it('keeps a newer dedup entry when an earlier delivery throws', async () => {
        const { controller, platformAdapter } = await setupTrackingController();
        vi.useFakeTimers();
        try {
          vi.setSystemTime(1000);
          platformAdapter.track.mockImplementationOnce(() => {
            vi.setSystemTime(2000);
            controller.trackErrorAsAnalytics(new Error('boom'), {
              source,
              volumeControls: { dedupWindowMs: 0 },
            });
            throw new Error('dispatch failed');
          });

          controller.trackErrorAsAnalytics(new Error('boom'), { source });
          vi.setSystemTime(2001);
          controller.trackErrorAsAnalytics(new Error('boom'), { source });

          expect(platformAdapter.track).toHaveBeenCalledTimes(2);
        } finally {
          vi.useRealTimers();
        }
      });
    });

    describe('volume controls', () => {
      it('suppresses events outside the sampling rate', async () => {
        const random = vi.spyOn(Math, 'random').mockReturnValue(0.75);
        try {
          const { controller, platformAdapter } =
            await setupTrackingController();

          controller.trackErrorAsAnalytics(new Error('boom'), {
            source,
            volumeControls: { samplingRate: 0.5 },
          });

          expect(platformAdapter.track).not.toHaveBeenCalled();
        } finally {
          random.mockRestore();
        }
      });

      it('emits events inside the sampling rate', async () => {
        const random = vi.spyOn(Math, 'random').mockReturnValue(0.25);
        try {
          const { controller, platformAdapter } =
            await setupTrackingController();

          controller.trackErrorAsAnalytics(new Error('boom'), {
            source,
            volumeControls: { samplingRate: 0.5 },
          });

          expect(platformAdapter.track).toHaveBeenCalledTimes(1);
        } finally {
          random.mockRestore();
        }
      });

      it('suppresses a sample equal to the sampling rate', async () => {
        const random = vi.spyOn(Math, 'random').mockReturnValue(0.5);
        try {
          const { controller, platformAdapter } =
            await setupTrackingController();

          controller.trackErrorAsAnalytics(new Error('boom'), {
            source,
            volumeControls: { samplingRate: 0.5 },
          });

          expect(platformAdapter.track).not.toHaveBeenCalled();
        } finally {
          random.mockRestore();
        }
      });

      it('never emits when the sampling rate is zero, even on a zero draw', async () => {
        const random = vi.spyOn(Math, 'random').mockReturnValue(0);
        try {
          const { controller, platformAdapter } =
            await setupTrackingController();

          controller.trackErrorAsAnalytics(new Error('boom'), {
            source,
            volumeControls: { samplingRate: 0 },
          });

          expect(platformAdapter.track).not.toHaveBeenCalled();
        } finally {
          random.mockRestore();
        }
      });

      it('emits only once for a duplicate signature within the dedup window', async () => {
        const { controller, platformAdapter } = await setupTrackingController();
        vi.useFakeTimers();
        try {
          vi.setSystemTime(1000);
          controller.trackErrorAsAnalytics(new Error('boom'), { source });
          vi.setSystemTime(2000);
          controller.trackErrorAsAnalytics(new Error('boom'), { source });

          expect(platformAdapter.track).toHaveBeenCalledTimes(1);
        } finally {
          vi.useRealTimers();
        }
      });

      it('emits again for the same signature after the dedup window', async () => {
        const { controller, platformAdapter } = await setupTrackingController();
        vi.useFakeTimers();
        try {
          vi.setSystemTime(1000);
          const options = {
            source,
            volumeControls: { dedupWindowMs: 5000 },
          };

          controller.trackErrorAsAnalytics(new Error('boom'), options);
          vi.setSystemTime(1000 + 5000 + 1);
          controller.trackErrorAsAnalytics(new Error('boom'), options);

          expect(platformAdapter.track).toHaveBeenCalledTimes(2);
        } finally {
          vi.useRealTimers();
        }
      });

      it('treats different error messages as distinct signatures', async () => {
        const { controller, platformAdapter } = await setupTrackingController();

        controller.trackErrorAsAnalytics(new Error('first'), { source });
        controller.trackErrorAsAnalytics(new Error('second'), { source });

        expect(platformAdapter.track).toHaveBeenCalledTimes(2);
      });

      it('emits again for the same message under a different source', async () => {
        const { controller, platformAdapter } = await setupTrackingController();

        controller.trackErrorAsAnalytics(new Error('boom'), {
          source: 'first-source',
        });
        controller.trackErrorAsAnalytics(new Error('boom'), {
          source: 'second-source',
        });

        expect(platformAdapter.track).toHaveBeenCalledTimes(2);
      });

      it('does not collide when source and message contain colon delimiters', async () => {
        const { controller, platformAdapter } = await setupTrackingController();

        controller.trackErrorAsAnalytics(new Error('failed'), {
          source: 'rpc:request',
        });
        controller.trackErrorAsAnalytics(new Error('request:failed'), {
          source: 'rpc',
        });

        expect(platformAdapter.track).toHaveBeenCalledTimes(2);
      });

      it('suppresses all events once the session cap is reached', async () => {
        const { controller, platformAdapter } = await setupTrackingController();
        const options = {
          source,
          volumeControls: { sessionCap: 1 },
        };

        controller.trackErrorAsAnalytics(new Error('first'), options);
        controller.trackErrorAsAnalytics(new Error('second'), options);

        expect(platformAdapter.track).toHaveBeenCalledTimes(1);
        expectErrorOccurred(platformAdapter, 'first');
      });

      it('clamps an out-of-range sampling rate instead of failing open', async () => {
        const random = vi.spyOn(Math, 'random').mockReturnValue(0);
        try {
          const { controller, platformAdapter } =
            await setupTrackingController();

          controller.trackErrorAsAnalytics(new Error('boom'), {
            source,
            volumeControls: { samplingRate: -1 },
          });

          expect(platformAdapter.track).not.toHaveBeenCalled();
        } finally {
          random.mockRestore();
        }
      });

      it('falls back to the default sampling rate for NaN', async () => {
        const random = vi.spyOn(Math, 'random').mockReturnValue(0.99);
        try {
          const { controller, platformAdapter } =
            await setupTrackingController();

          controller.trackErrorAsAnalytics(new Error('boom'), {
            source,
            volumeControls: { samplingRate: Number.NaN },
          });

          expect(platformAdapter.track).toHaveBeenCalledTimes(1);
        } finally {
          random.mockRestore();
        }
      });

      it('still dedupes when dedupWindowMs is NaN', async () => {
        const { controller, platformAdapter } = await setupTrackingController();
        vi.useFakeTimers();
        try {
          vi.setSystemTime(1000);
          const options = {
            source,
            volumeControls: { dedupWindowMs: Number.NaN },
          };

          controller.trackErrorAsAnalytics(new Error('boom'), options);
          vi.setSystemTime(2000);
          controller.trackErrorAsAnalytics(new Error('boom'), options);

          expect(platformAdapter.track).toHaveBeenCalledTimes(1);
        } finally {
          vi.useRealTimers();
        }
      });

      it('falls back to the default session cap for NaN', async () => {
        const { controller, platformAdapter } = await setupTrackingController();
        const options = {
          source,
          volumeControls: { sessionCap: Number.NaN },
        };

        controller.trackErrorAsAnalytics(new Error('first'), options);
        controller.trackErrorAsAnalytics(new Error('second'), options);

        expect(platformAdapter.track).toHaveBeenCalledTimes(2);
      });

      it('falls back to the default session cap for a negative value', async () => {
        const { controller, platformAdapter } = await setupTrackingController();

        controller.trackErrorAsAnalytics(new Error('boom'), {
          source,
          volumeControls: { sessionCap: -1 },
        });

        expect(platformAdapter.track).toHaveBeenCalledTimes(1);
      });

      it('clamps a caller-supplied sessionCap above the global default', async () => {
        const { controller, platformAdapter } = await setupTrackingController();
        const options = {
          source,
          volumeControls: { sessionCap: Number.MAX_SAFE_INTEGER },
        };
        const cap = DEFAULT_ERROR_TRACKING_OPTIONS.sessionCap;

        for (let index = 0; index < cap + 1; index += 1) {
          controller.trackErrorAsAnalytics(
            new Error(`error-${index}`),
            options,
          );
        }

        expect(platformAdapter.track).toHaveBeenCalledTimes(cap);
      });
    });

    describe('consent', () => {
      it('does not emit or consume the session budget when the user is opted out', async () => {
        const { controller, platformAdapter } = await setupTrackingController({
          optedIn: false,
          consentDecisionMade: true,
        });
        const options = {
          source,
          volumeControls: { sessionCap: 1 },
        };

        controller.trackErrorAsAnalytics(new Error('boom'), options);
        expect(platformAdapter.track).not.toHaveBeenCalled();

        await controller.optIn();
        controller.trackErrorAsAnalytics(new Error('boom'), options);

        expect(platformAdapter.track).toHaveBeenCalledTimes(1);
        expectErrorOccurred(platformAdapter, 'boom');
      });

      it('queues Error Occurred while consent is undecided and delivers it on opt-in', async () => {
        const { controller, platformAdapter } = await setupTrackingController(
          {
            optedIn: false,
            consentDecisionMade: false,
          },
          { isPreConsentQueueEnabled: true },
        );

        controller.trackErrorAsAnalytics(new Error('boom'), { source });

        expect(platformAdapter.track).not.toHaveBeenCalled();
        const { preConsentEventQueue } = controller.state;
        expect(preConsentEventQueue).toBeDefined();
        const queuedEvents = Object.values(
          preConsentEventQueue as NonNullable<typeof preConsentEventQueue>,
        );
        expect(queuedEvents).toHaveLength(1);
        expect(queuedEvents[0]).toMatchObject({
          type: 'track',
          eventName: ERROR_OCCURRED_EVENT_NAME,
          properties: {
            source,
            error_message: 'boom',
          },
        });

        await controller.optIn();

        expect(controller.state.preConsentEventQueue).toStrictEqual({});
        expect(platformAdapter.track).toHaveBeenCalledTimes(1);
        expect(platformAdapter.track).toHaveBeenCalledWith(
          ERROR_OCCURRED_EVENT_NAME,
          {
            source,
            error_message: 'boom',
          },
          withPurposeConsent({ product: true, marketing: false }),
          expect.objectContaining({ messageId: expect.any(String) }),
        );
      });
    });

    it('reaches the platform adapter when called via the messenger action', async () => {
      const { messenger, platformAdapter } = await setupTrackingController();

      messenger.call(
        'AnalyticsController:trackErrorAsAnalytics',
        new Error('boom'),
        { source },
      );

      expect(platformAdapter.track).toHaveBeenCalledTimes(1);
      expectErrorOccurred(platformAdapter, 'boom');
    });
  });
});

describe('AnalyticsPlatformAdapterSetupError', () => {
  it('can be constructed without a cause', () => {
    const error = new AnalyticsPlatformAdapterSetupError('setup failed');

    expect(error.message).toBe('setup failed');
    expect(error.name).toBe('AnalyticsPlatformAdapterSetupError');
    expect(error.cause).toBeUndefined();
  });
});
