import type {
  ControllerGetStateAction,
  ControllerStateChangeEvent,
  ControllerStateChangedEvent,
} from '@metamask/base-controller';
import type { Messenger } from '@metamask/messenger';

import type { PerpsControllerMethodActions } from '../PerpsController-method-action-types.js';
import type {
  ChaseOrderMaxDistanceReached,
  PerpsControllerConfig,
  PerpsPlatformDependencies,
} from '../types/index.js';
import type {
  PerpsControllerAllowedActions,
  PerpsControllerAllowedEvents,
} from '../types/messenger.js';
import type { PerpsControllerState } from './state.js';

export type PerpsControllerChaseOrderMaxDistanceReachedEvent = {
  type: 'PerpsController:chaseOrderMaxDistanceReached';
  payload: [ChaseOrderMaxDistanceReached];
};

/** PerpsController events. */
export type PerpsControllerEvents =
  | ControllerStateChangeEvent<'PerpsController', PerpsControllerState>
  | ControllerStateChangedEvent<'PerpsController', PerpsControllerState>
  | PerpsControllerChaseOrderMaxDistanceReachedEvent;

/**
 * The action which can be used to retrieve the state of the
 * {@link PerpsController}.
 */
export type PerpsControllerGetStateAction = ControllerGetStateAction<
  'PerpsController',
  PerpsControllerState
>;

/**
 * PerpsController actions
 */
export type PerpsControllerActions =
  | PerpsControllerGetStateAction
  | PerpsControllerMethodActions;

/**
 * PerpsController messenger constraints.
 * Includes both PerpsController's own actions/events and
 * allowed actions/events from external controllers.
 */
export type PerpsControllerMessenger = Messenger<
  'PerpsController',
  PerpsControllerActions | PerpsControllerAllowedActions,
  PerpsControllerEvents | PerpsControllerAllowedEvents
>;

/**
 * PerpsController options
 */
export type PerpsControllerOptions = {
  messenger: PerpsControllerMessenger;
  state?: Partial<PerpsControllerState>;
  clientConfig?: PerpsControllerConfig;
  /**
   * Platform-specific dependencies (required)
   * Provides logging, metrics, tracing, stream management, and rewards.
   * Cross-controller communication uses the messenger pattern.
   * Must be provided by the platform (mobile/extension) at instantiation time.
   */
  infrastructure: PerpsPlatformDependencies;
  /**
   * When true, defers the initial eligibility (geolocation) check until
   * `startEligibilityMonitoring()` is called. This prevents the eager
   * geolocation fetch from firing during wallet onboarding (privacy compliance).
   */
  deferEligibilityCheck?: boolean;
};
