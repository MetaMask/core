import type {
  StateMetadata,
  ControllerStateChangeEvent,
  ControllerGetStateAction,
} from '@metamask/base-controller';
import type { Hex } from '@metamask/byte-utils';
import type { GeolocationControllerGetGeolocationDataAction } from '@metamask/geolocation-controller';
import type { Messenger } from '@metamask/messenger';
import { StaticIntervalPollingController } from '@metamask/polling-controller';
import type { AuthenticationController } from '@metamask/profile-sync-controller';
import type { SeedlessOnboardingControllerGetIsUserAuthenticatedAction } from '@metamask/seedless-onboarding-controller';
import { TransactionType } from '@metamask/transaction-controller';
import { isValidHexAddress, parseCaipAccountId } from '@metamask/utils';
import { BigNumber } from 'bignumber.js';
import deepEqual from 'fast-deep-equal';

import {
  controllerName,
  DEFAULT_POLLING_INTERVAL,
  EXISTING_SUBSCRIPTION_STATUSES,
  REGISTER_ADDRESS_FAILURE_WAIT_MS,
  REFUND_ELIGIBLE_COUNTRIES,
  SubscriptionControllerErrorMessage,
  SubscriptionDelegationServiceErrorMessage,
} from './constants.js';
import { createModuleLogger, projectLogger } from './logger.js';
import {
  getSubscriptionByProduct,
  selectIsActiveSubscriber,
} from './selectors.js';
import type { SubscriptionControllerMethodActions } from './SubscriptionController-method-action-types.js';
import type {
  SubscriptionServiceAssignUserToCohortAction,
  SubscriptionServiceCancelSubscriptionAction,
  SubscriptionServiceGetBillingPortalUrlAction,
  SubscriptionServiceGetBenefitsAction,
  SubscriptionServiceGetPricingAction,
  SubscriptionServiceRegisterAddressAction,
  SubscriptionServiceGetSubscriptionsAction,
  SubscriptionServiceGetSubscriptionsEligibilitiesAction,
  SubscriptionServiceLinkRewardsAction,
  SubscriptionServiceStartSubscriptionWithCardAction,
  SubscriptionServiceStartSubscriptionWithCryptoAction,
  SubscriptionServiceSubmitSponsorshipIntentsAction,
  SubscriptionServiceSubmitUserEventAction,
  SubscriptionServiceUnCancelSubscriptionAction,
  SubscriptionServiceReplacePaymentMethodAction,
  SubscriptionServiceUpdatePaymentMethodCardAction,
  SubscriptionServiceUpdatePaymentMethodCryptoAction,
  SubscriptionServicePayLastInvoiceAction,
  SubscriptionServiceVerifyPaymentMethodAction,
} from './SubscriptionService-method-action-types.js';
import {
  CRYPTO_AUTH_METHODS,
  INVOICE_PAYMENT_STATUSES,
  PAYMENT_TYPES,
  PRODUCT_TYPES,
  SUBSCRIPTION_STATUSES,
} from './types.js';
import type {
  AssignCohortRequest,
  BillingPortalResponse,
  CryptoAuthMethod,
  GetCryptoApproveTransactionRequest,
  GetCryptoApproveTransactionResponse,
  GetSubscriptionsEligibilitiesRequest,
  GetSubscriptionsResponse,
  ProductPrice,
  SubscriptionEligibility,
  StartCryptoSubscriptionRequest,
  SubmitSubscriptionCryptoApprovalRequest,
  SubmitUserEventRequest,
  TokenPaymentInfo,
  UpdatePaymentMethodCardResponse,
  ReplacePaymentMethodRequest,
  ReplacePaymentMethodResponse,
  UpdatePaymentMethodOpts,
  CachedLastSelectedPaymentMethod,
  CacheLastSelectedPaymentMethodRequest,
  SubmitSponsorshipIntentsMethodParams,
  RecurringInterval,
  LinkRewardsRequest,
  StartCryptoSubscriptionResponse,
  StartSubscriptionResponse,
  CancelSubscriptionRequest,
  PricingCryptoPaymentMethod,
  SubscriptionBenefitsResult,
  SubscriptionBenefitsState,
} from './types.js';
import type {
  PricingResponse,
  ProductType,
  ProductEntitlements,
  StartSubscriptionRequest,
  Subscription,
} from './types.js';

const log = createModuleLogger(projectLogger, controllerName);

/**
 * Gets a comparable key of the crypto payment details of a subscription.
 *
 * @param subscription - The subscription.
 * @returns The key, or undefined if no crypto payment details are available.
 */
function getCryptoPaymentKey(subscription: Subscription): string | undefined {
  const { paymentMethod } = subscription;
  if (paymentMethod.type !== PAYMENT_TYPES.byCrypto || !paymentMethod.crypto) {
    return undefined;
  }
  const { payerAddress, chainId, tokenSymbol } = paymentMethod.crypto;
  return [payerAddress.toLowerCase(), chainId, tokenSymbol].join(':');
}

/**
 * Selects the subscription to keep after a payment method replacement.
 * Pure: no API calls and no state writes.
 *
 * 1. Use the POST result by default (GET failed, omitted it, or is stale).
 * 2. Use the GET result when it confirms a payer change.
 * 3. If the payment details match and the same invoice moved from PROCESSING
 * (POST) to SUCCEEDED (GET), keep the GET status, payment method (with its
 * error), and invoice. Other POST fields stay.
 *
 * @param previous - The subscription before the replacement.
 * @param posted - The subscription from the POST response.
 * @param fetched - The subscription from the GET refresh, if any.
 * @returns The selected subscription.
 */
function selectReplacementResult(
  previous: Subscription | undefined,
  posted: Subscription,
  fetched: Subscription | undefined,
): Subscription {
  if (!fetched) {
    return posted;
  }

  const postedKey = getCryptoPaymentKey(posted);
  if (
    previous &&
    postedKey !== undefined &&
    getCryptoPaymentKey(fetched) === postedKey &&
    getCryptoPaymentKey(previous) !== postedKey
  ) {
    return fetched;
  }

  if (
    postedKey !== undefined &&
    getCryptoPaymentKey(fetched) === postedKey &&
    posted.lastInvoice?.status === INVOICE_PAYMENT_STATUSES.PROCESSING &&
    fetched.lastInvoice?.id === posted.lastInvoice.id &&
    fetched.lastInvoice.status === INVOICE_PAYMENT_STATUSES.SUCCEEDED
  ) {
    return {
      ...posted,
      status: fetched.status,
      paymentMethod: fetched.paymentMethod,
      lastInvoice: fetched.lastInvoice,
    };
  }

  return posted;
}

export type SubscriptionControllerState = {
  customerId?: string;
  trialedProducts: ProductType[];
  subscriptions: Subscription[];
  productEntitlements?: ProductEntitlements;
  pricing?: PricingResponse;
  benefits?: SubscriptionBenefitsState;
  /** The last subscription that user has subscribed to if any. */
  lastSubscription?: Subscription;
  /** The reward account ID if user has linked rewards to the subscription. */
  rewardAccountId?: string;
  /**
   * The last selected payment method for the user.
   * This is used to display the last selected payment method in the UI.
   * This state is also meant to be used internally to track the last selected payment method for the user. (e.g. for crypto subscriptions)
   */
  lastSelectedPaymentMethod?: Partial<
    Record<ProductType, CachedLastSelectedPaymentMethod>
  >;
  /**
   * Whether `SubscriptionDelegationService` is sending a stuck Money Account
   * Plus charge and refreshing subscriptions afterwards.
   */
  isChargeRetryInProgress?: boolean;
};

export type SubscriptionControllerGetStateAction = ControllerGetStateAction<
  typeof controllerName,
  SubscriptionControllerState
>;
export type SubscriptionControllerActions =
  | SubscriptionControllerGetStateAction
  | SubscriptionControllerMethodActions;

type AllowedActions =
  | SubscriptionServiceGetPricingAction
  | SubscriptionServiceGetSubscriptionsAction
  | SubscriptionServiceGetBenefitsAction
  | SubscriptionServiceRegisterAddressAction
  | SubscriptionServiceGetSubscriptionsEligibilitiesAction
  | SubscriptionServiceCancelSubscriptionAction
  | SubscriptionServiceUnCancelSubscriptionAction
  | SubscriptionServiceStartSubscriptionWithCardAction
  | SubscriptionServiceStartSubscriptionWithCryptoAction
  | SubscriptionServiceReplacePaymentMethodAction
  | SubscriptionServiceUpdatePaymentMethodCardAction
  | SubscriptionServiceUpdatePaymentMethodCryptoAction
  | SubscriptionServicePayLastInvoiceAction
  | SubscriptionServiceVerifyPaymentMethodAction
  | SubscriptionServiceGetBillingPortalUrlAction
  | SubscriptionServiceSubmitSponsorshipIntentsAction
  | SubscriptionServiceSubmitUserEventAction
  | SubscriptionServiceAssignUserToCohortAction
  | SubscriptionServiceLinkRewardsAction
  | AuthenticationController.AuthenticationControllerPerformSignOutAction
  | SeedlessOnboardingControllerGetIsUserAuthenticatedAction
  | GeolocationControllerGetGeolocationDataAction;

// Events
export type SubscriptionControllerStateChangeEvent = ControllerStateChangeEvent<
  typeof controllerName,
  SubscriptionControllerState
>;
export type SubscriptionControllerEvents =
  SubscriptionControllerStateChangeEvent;

type AllowedEvents = never;

// Messenger
export type SubscriptionControllerMessenger = Messenger<
  typeof controllerName,
  SubscriptionControllerActions | AllowedActions,
  SubscriptionControllerEvents | AllowedEvents
>;

/**
 * Subscription Controller Options.
 */
export type SubscriptionControllerOptions = {
  messenger: SubscriptionControllerMessenger;

  /**
   * Initial state to set on this controller.
   */
  state?: Partial<SubscriptionControllerState>;

  /**
   * Polling interval to use for the subscription controller.
   *
   * @default 5 minutes.
   */
  pollingInterval?: number;
};

/**
 * Get the default state for the Subscription Controller.
 *
 * @returns The default state for the Subscription Controller.
 */
export function getDefaultSubscriptionControllerState(): SubscriptionControllerState {
  return {
    subscriptions: [],
    trialedProducts: [],
  };
}

/**
 * Seedless Onboarding Controller State Metadata.
 *
 * This allows us to choose if fields of the state should be persisted or not
 * using the `persist` flag; and if they can be sent to Sentry or not, using
 * the `anonymous` flag.
 */
const subscriptionControllerMetadata: StateMetadata<SubscriptionControllerState> =
  {
    subscriptions: {
      includeInStateLogs: false,
      persist: true,
      includeInDebugSnapshot: false,
      usedInUi: true,
    },
    productEntitlements: {
      includeInStateLogs: false,
      persist: true,
      includeInDebugSnapshot: false,
      usedInUi: true,
    },
    lastSubscription: {
      includeInStateLogs: false,
      persist: true,
      includeInDebugSnapshot: false,
      usedInUi: true,
    },
    customerId: {
      includeInStateLogs: true,
      persist: true,
      includeInDebugSnapshot: false,
      usedInUi: true,
    },
    rewardAccountId: {
      includeInStateLogs: true,
      persist: true,
      includeInDebugSnapshot: false,
      usedInUi: true,
    },
    trialedProducts: {
      includeInStateLogs: true,
      persist: true,
      includeInDebugSnapshot: true,
      usedInUi: true,
    },
    pricing: {
      includeInStateLogs: true,
      persist: true,
      includeInDebugSnapshot: true,
      usedInUi: true,
    },
    benefits: {
      includeInStateLogs: false,
      persist: true,
      includeInDebugSnapshot: false,
      usedInUi: true,
    },
    lastSelectedPaymentMethod: {
      includeInStateLogs: false,
      persist: true,
      includeInDebugSnapshot: false,
      usedInUi: true,
    },
    isChargeRetryInProgress: {
      includeInStateLogs: true,
      persist: false,
      includeInDebugSnapshot: true,
      usedInUi: true,
    },
  };

const MESSENGER_EXPOSED_METHODS = [
  'startPolling',
  'stopPollingByPollingToken',
  'getPricing',
  'getSubscriptions',
  'getBenefits',
  'registerAddress',
  'getSubscriptionByProduct',
  'isUserEligibleForTrial',
  'getSubscriptionsEligibilities',
  'cancelSubscription',
  'unCancelSubscription',
  'startSubscriptionWithCard',
  'startSubscriptionWithCrypto',
  'stopAllPolling',
  'submitSubscriptionCryptoApproval',
  'getCryptoApproveTransactionParams',
  'updatePaymentMethod',
  'replacePaymentMethod',
  'retryCryptoCharge',
  'getBillingPortalUrl',
  'cacheLastSelectedPaymentMethod',
  'clearLastSelectedPaymentMethod',
  'setChargeRetryInProgress',
  'submitSponsorshipIntents',
  'submitUserEvent',
  'assignUserToCohort',
  'linkRewards',
  'getTokenApproveAmount',
  'getTokenMinimumBalanceAmount',
  'clearState',
  'triggerAccessTokenRefresh',
] as const;

export class SubscriptionController extends StaticIntervalPollingController()<
  typeof controllerName,
  SubscriptionControllerState,
  SubscriptionControllerMessenger
> {
  readonly #registeredAddresses = new Set<string>();

  readonly #pendingRegistrations = new Map<string, Promise<void>>();

  readonly #failedRegistrations = new Map<string, number>();

  /**
   * Incremented each time the registration cache is cleared. A request that
   * started before a clear does not write to the new cache.
   */
  #registrationCacheVersion = 0;

  /**
   * Creates a new SubscriptionController instance.
   *
   * @param options - The options for the SubscriptionController.
   * @param options.messenger - A restricted messenger.
   * @param options.state - Initial state to set on this controller.
   * @param options.pollingInterval - The polling interval to use for the subscription controller.
   */
  constructor(options: SubscriptionControllerOptions) {
    const {
      messenger,
      state,
      pollingInterval = DEFAULT_POLLING_INTERVAL,
    } = options;
    super({
      name: controllerName,
      metadata: subscriptionControllerMetadata,
      state: {
        ...getDefaultSubscriptionControllerState(),
        ...state,
      },
      messenger,
    });

    this.setIntervalLength(pollingInterval);
    this.messenger.registerMethodActionHandlers(
      this,
      MESSENGER_EXPOSED_METHODS,
    );
  }

  /**
   * Gets the pricing information from the subscription service.
   *
   * @returns The pricing information.
   */
  async getPricing(): Promise<PricingResponse> {
    const pricing = await this.messenger.call('SubscriptionService:getPricing');
    this.update((state) => {
      state.pricing = pricing;
    });
    return pricing;
  }

  async getSubscriptions(): Promise<Subscription[]> {
    return await this.#getSubscriptions();
  }

  async #getSubscriptions({
    refreshBenefits = true,
    refreshToken = true,
  }: { refreshBenefits?: boolean; refreshToken?: boolean } = {}): Promise<
    Subscription[]
  > {
    const currentSubscriptions = this.state.subscriptions;
    const currentTrialedProducts = this.state.trialedProducts;
    const currentCustomerId = this.state.customerId;
    const currentLastSubscription = this.state.lastSubscription;
    const currentRewardAccountId = this.state.rewardAccountId;
    const currentProductEntitlements = this.state.productEntitlements;
    const currentSubscriptionState: GetSubscriptionsResponse = {
      customerId: currentCustomerId,
      subscriptions: currentSubscriptions,
      trialedProducts: currentTrialedProducts,
      lastSubscription: currentLastSubscription,
      rewardAccountId: currentRewardAccountId,
      productEntitlements: currentProductEntitlements,
    };

    const newSubscriptionState = await this.messenger.call(
      'SubscriptionService:getSubscriptions',
    );

    this.#updateSubscriptionStateIfChanged(
      currentSubscriptionState,
      newSubscriptionState,
      refreshToken,
    );

    await this.#refreshBenefitsIfActive(refreshBenefits);

    return newSubscriptionState.subscriptions;
  }

  /**
   * Updates the subscription state and refreshes the access token when the
   * fetched subscription state differs from the current state.
   *
   * @param currentState - The subscription state captured before the request.
   * @param newState - The subscription state returned by the service.
   * @param refreshToken - Whether to refresh the access token on state change.
   */
  #updateSubscriptionStateIfChanged(
    currentState: GetSubscriptionsResponse,
    newState: GetSubscriptionsResponse,
    refreshToken = true,
  ): void {
    const {
      subscriptions: currentSubscriptions,
      trialedProducts: currentTrialedProducts,
      customerId: currentCustomerId,
      lastSubscription: currentLastSubscription,
      rewardAccountId: currentRewardAccountId,
      productEntitlements: currentProductEntitlements,
    } = currentState;
    const {
      customerId: newCustomerId,
      subscriptions: newSubscriptions,
      trialedProducts: newTrialedProducts,
      lastSubscription: newLastSubscription,
      rewardAccountId: newRewardAccountId,
      productEntitlements: newProductEntitlements,
    } = newState;

    const areSubscriptionsEqual = this.#areSubscriptionsEqual(
      currentSubscriptions,
      newSubscriptions,
    );
    const areTrialedProductsEqual = this.#areTrialedProductsEqual(
      currentTrialedProducts,
      newTrialedProducts,
    );
    const isLastSubscriptionEqual = this.#isSubscriptionEqual(
      currentLastSubscription,
      newLastSubscription,
    );
    const areCustomerIdsEqual = currentCustomerId === newCustomerId;
    const areRewardAccountIdsEqual =
      currentRewardAccountId === newRewardAccountId;
    const areProductEntitlementsEqual = this.#areProductEntitlementsEqual(
      currentProductEntitlements,
      newProductEntitlements,
    );
    // only update the state if the subscriptions or trialed products are different
    // this prevents unnecessary state updates events, easier for the clients to handle

    // Only update the state if any subscription-related field changed. This
    // prevents unnecessary state change events for clients to handle.
    if (
      !areSubscriptionsEqual ||
      !isLastSubscriptionEqual ||
      !areTrialedProductsEqual ||
      !areCustomerIdsEqual ||
      !areRewardAccountIdsEqual ||
      !areProductEntitlementsEqual
    ) {
      // A different customer means a different profile.
      if (!areCustomerIdsEqual) {
        this.#clearRegistrationCache();
      }
      this.update((state) => {
        state.subscriptions = newSubscriptions;
        state.customerId = newCustomerId;
        state.trialedProducts = newTrialedProducts;
        state.lastSubscription = newLastSubscription;
        state.rewardAccountId = newRewardAccountId;
        // Omitted entitlements are an empty map so selectors fail closed
        // instead of keeping last-known paid-feature flags.
        state.productEntitlements = newProductEntitlements ?? {};
      });
      // Trigger an access token refresh to ensure the user has the latest
      // access token after a subscription state change.
      if (refreshToken) {
        this.triggerAccessTokenRefresh();
      }
    }
  }

  /**
   * Gets and stores the user's subscription benefits.
   *
   * An ineligible response is a normal result. Persisted benefits are cleared
   * and the response is returned so callers can branch on `eligible`. That
   * includes a provisional subscription whose benefits are not ready yet,
   * which is distinct from having no active Money Account Plus subscription.
   *
   * @param options - The options.
   * @param options.address - An address to register with the benefits request.
   * The result then has `addressRegistered`. A registration failure does not
   * fail this method. `addressRegistered` is not stored in state.
   * @returns The benefits response, including when `eligible` is false.
   * @throws If the user is not an active Money Account Plus subscriber.
   */
  async getBenefits(
    options: { address?: string } = {},
  ): Promise<SubscriptionBenefitsResult> {
    this.#assertIsActiveMoneyAccountPlusSubscriber();

    const { address } = options;
    const registration =
      address === undefined
        ? undefined
        : this.registerAddress(address).then(
            () => true,
            (error: unknown) => {
              log('Failed to register address', error);
              return false;
            },
          );

    const [benefits, addressRegistered] = await Promise.all([
      this.messenger.call('SubscriptionService:getBenefits'),
      registration,
    ]);

    // The subscription may have become inactive while the benefits request
    // was in flight. Re-check before persisting the response so stale
    // benefits cannot be restored after entitlement ends.
    this.#assertIsActiveMoneyAccountPlusSubscriber();

    this.update((state) => {
      state.benefits = benefits.eligible
        ? {
            billingPeriodId: benefits.billingPeriodId,
            benefitPeriodId: benefits.benefitPeriodId,
            benefitPeriodStart: benefits.benefitPeriodStart,
            benefitPeriodEnd: benefits.benefitPeriodEnd,
            ...benefits.products,
          }
        : undefined;
    });

    return addressRegistered === undefined
      ? benefits
      : { ...benefits, addressRegistered };
  }

  /**
   * Links an address to the user's Money Account Plus benefits.
   *
   * The result is cached in memory for the current profile. A registered
   * address sends no new request. Calls for one address share one request.
   * After a failure, the address is not sent again for 30 seconds.
   *
   * @param accountIdOrAddress - A CAIP-10 EVM account ID
   * (`eip155:<chainId>:0x...`) or a `0x` address.
   * @throws If the user is not an active Money Account Plus subscriber, the
   * address is not valid, the request fails, or a recent request failed.
   * @returns A promise that resolves when the address is registered.
   */
  async registerAddress(accountIdOrAddress: string): Promise<void> {
    this.#assertIsActiveMoneyAccountPlusSubscriber();

    const address = this.#parseEvmAddress(accountIdOrAddress);

    if (this.#registeredAddresses.has(address)) {
      return;
    }

    const pending = this.#pendingRegistrations.get(address);
    if (pending) {
      return await pending;
    }

    const failedAt = this.#failedRegistrations.get(address);
    if (
      failedAt !== undefined &&
      Date.now() - failedAt < REGISTER_ADDRESS_FAILURE_WAIT_MS
    ) {
      throw new Error(
        SubscriptionControllerErrorMessage.RegisterAddressRetryLater,
      );
    }

    const cacheVersion = this.#registrationCacheVersion;
    const request = (async (): Promise<void> => {
      try {
        await this.messenger.call(
          'SubscriptionService:registerAddress',
          address,
        );
        if (cacheVersion === this.#registrationCacheVersion) {
          this.#registeredAddresses.add(address);
          this.#failedRegistrations.delete(address);
        }
      } catch (error) {
        if (cacheVersion === this.#registrationCacheVersion) {
          this.#failedRegistrations.set(address, Date.now());
        }
        throw error;
      } finally {
        if (cacheVersion === this.#registrationCacheVersion) {
          this.#pendingRegistrations.delete(address);
        }
      }
    })();
    this.#pendingRegistrations.set(address, request);

    return await request;
  }

  /**
   * Converts a CAIP-10 EVM account ID or a `0x` address to a lowercase
   * address.
   *
   * @param accountIdOrAddress - The account ID or address.
   * @returns The lowercase `0x` address.
   * @throws If the input is not a valid EVM address.
   */
  #parseEvmAddress(accountIdOrAddress: string): Hex {
    let rawAddress = accountIdOrAddress;
    if (accountIdOrAddress.includes(':')) {
      try {
        const { chain, address } = parseCaipAccountId(
          accountIdOrAddress as `${string}:${string}:${string}`,
        );
        if (chain.namespace !== 'eip155') {
          throw new Error(SubscriptionControllerErrorMessage.InvalidAddress);
        }
        rawAddress = address;
      } catch {
        throw new Error(SubscriptionControllerErrorMessage.InvalidAddress);
      }
    }

    const address = rawAddress.toLowerCase() as Hex;
    if (!isValidHexAddress(address)) {
      throw new Error(SubscriptionControllerErrorMessage.InvalidAddress);
    }
    return address;
  }

  #clearRegistrationCache(): void {
    this.#registrationCacheVersion += 1;
    this.#registeredAddresses.clear();
    this.#pendingRegistrations.clear();
    this.#failedRegistrations.clear();
  }

  /**
   * Get the subscription by product.
   *
   * @param productType - The product type.
   * @returns The subscription.
   */
  getSubscriptionByProduct(productType: ProductType): Subscription | undefined {
    return getSubscriptionByProduct(this.state, productType);
  }

  /**
   * Whether the user is eligible to start a trial for the given product.
   *
   * Shield is eligible when the user has not trialed Shield before.
   * Money Account Plus is eligible when the user has not trialed it before
   * and is authenticated with social login. Only an unlocked wallet can
   * subscribe, so `SeedlessOnboardingController:getIsUserAuthenticated` is a
   * sufficient social-login check.
   *
   * @param productType - The product to check.
   * @returns Whether the user is eligible for a trial.
   */
  async isUserEligibleForTrial(productType: ProductType): Promise<boolean> {
    if (this.state.trialedProducts.includes(productType)) {
      return false;
    }

    switch (productType) {
      case PRODUCT_TYPES.SHIELD:
        return true;
      case PRODUCT_TYPES.MONEY_ACCOUNT_PLUS:
        return await this.messenger.call(
          'SeedlessOnboardingController:getIsUserAuthenticated',
        );
      default: {
        // `productType` is `never` here. A new `PRODUCT_TYPES` member fails
        // compilation until this switch handles it.
        const unexpectedProduct: never = productType;
        throw new Error(
          `Unexpected product type: ${String(unexpectedProduct)}`,
        );
      }
    }
  }

  /**
   * Get the subscriptions eligibilities.
   *
   * @param request - Optional request object containing user balance to check cohort eligibility.
   * @returns The subscriptions eligibilities.
   */
  async getSubscriptionsEligibilities(
    request?: GetSubscriptionsEligibilitiesRequest,
  ): Promise<SubscriptionEligibility[]> {
    return await this.messenger.call(
      'SubscriptionService:getSubscriptionsEligibilities',
      request,
    );
  }

  async cancelSubscription(request: CancelSubscriptionRequest): Promise<void> {
    this.#assertIsUserSubscribed({ subscriptionId: request.subscriptionId });

    const cancelledSubscription = await this.messenger.call(
      'SubscriptionService:cancelSubscription',
      request,
    );

    this.update((state) => {
      state.subscriptions = state.subscriptions.map((subscription) =>
        subscription.id === request.subscriptionId
          ? { ...subscription, ...cancelledSubscription }
          : subscription,
      );
    });

    try {
      await this.#getSubscriptions();
    } catch (error) {
      log('Failed to refresh subscriptions after cancellation', error);

      // Preserve the existing best-effort benefits refresh behavior if the
      // canonical subscription refresh is unavailable.
      await this.#refreshBenefitsIfActive();
    }

    this.triggerAccessTokenRefresh();
  }

  async unCancelSubscription(request: {
    subscriptionId: string;
  }): Promise<void> {
    this.#assertIsUserSubscribed({ subscriptionId: request.subscriptionId });

    const uncancelledSubscription = await this.messenger.call(
      'SubscriptionService:unCancelSubscription',
      {
        subscriptionId: request.subscriptionId,
      },
    );

    // Replace rather than merge: optional fields the response omits (e.g.
    // `cancelAtPeriodEnd`, `canceledAt`) must not survive from the
    // pending-cancellation state.
    this.update((state) => {
      state.subscriptions = state.subscriptions.map((subscription) =>
        subscription.id === request.subscriptionId
          ? uncancelledSubscription
          : subscription,
      );
    });

    try {
      await this.#getSubscriptions();
    } catch (error) {
      log('Failed to refresh subscriptions after uncancellation', error);

      // Preserve the existing best-effort benefits refresh behavior if the
      // canonical subscription refresh is unavailable.
      await this.#refreshBenefitsIfActive();
    }

    this.triggerAccessTokenRefresh();
  }

  /**
   * Starts a card-paid subscription checkout session for the requested products
   * (e.g. Shield or Money Account Plus).
   *
   * `isTrialRequested` on the request is ignored and overwritten from
   * `isUserEligibleForTrial` and `trialPeriodDays > 0`. Shield is eligible
   * when it has not been trialed. Money Account Plus is eligible when it has
   * not been trialed and the user is authenticated with social login.
   *
   * `isEligibleForRefund` is sent as provided. When omitted, it is resolved
   * from geolocation (EU/EEA), or `false` if the lookup fails.
   *
   * @param request - The start subscription request.
   * @returns The checkout session response.
   */
  async startSubscriptionWithCard(
    request: StartSubscriptionRequest,
  ): Promise<StartSubscriptionResponse> {
    // get the latest subscriptions state before computing trial eligibility
    await this.getSubscriptions();
    this.#assertIsUserNotSubscribed({ products: request.products });
    const isTrialRequested = await this.#getIsTrialRequested(
      request.products,
      request.recurringInterval,
    );

    const response = await this.messenger.call(
      'SubscriptionService:startSubscriptionWithCard',
      {
        ...request,
        isTrialRequested,
        isEligibleForRefund: await this.#getIsEligibleForRefund(
          request.isEligibleForRefund,
        ),
      },
    );
    // note: no need to trigger access token refresh after startSubscriptionWithCard request because this only return stripe checkout session url, subscription not created yet

    return response;
  }

  /**
   * Starts a crypto-paid subscription for the requested products
   * (e.g. Shield or Money Account Plus). Unlike card checkout, this
   * creates the subscription immediately, so local state is refreshed
   * afterwards.
   *
   * `isTrialRequested` on the request is ignored and overwritten from
   * `isUserEligibleForTrial` and `trialPeriodDays > 0`. Shield is eligible
   * when it has not been trialed. Money Account Plus is eligible when it has
   * not been trialed and the user is authenticated with social login.
   *
   * `isEligibleForRefund` is sent as provided. When omitted, it is resolved
   * from geolocation (EU/EEA), or `false` if the lookup fails.
   *
   * @param request - The start crypto subscription request.
   * @returns The start crypto subscription response.
   * @throws If `products` is empty.
   */
  async startSubscriptionWithCrypto(
    request: StartCryptoSubscriptionRequest,
  ): Promise<StartCryptoSubscriptionResponse> {
    if (request.products.length === 0) {
      throw new Error(
        SubscriptionControllerErrorMessage.SubscriptionProductsEmpty,
      );
    }

    // get the latest subscriptions state before computing trial eligibility
    await this.#getSubscriptions({ refreshBenefits: false });
    this.#assertIsUserNotSubscribed({ products: request.products });
    const isTrialRequested = await this.#getIsTrialRequested(
      request.products,
      request.recurringInterval,
    );
    if (
      request.assertTrialEligibility &&
      request.isTrialRequested !== isTrialRequested
    ) {
      throw new Error(
        SubscriptionDelegationServiceErrorMessage.TrialEligibilityChanged,
      );
    }
    const {
      assertTrialEligibility: _assertTrialEligibility,
      ...subscriptionRequest
    } = request;
    const response = await this.messenger.call(
      'SubscriptionService:startSubscriptionWithCrypto',
      {
        ...subscriptionRequest,
        isTrialRequested,
        isEligibleForRefund: await this.#getIsEligibleForRefund(
          request.isEligibleForRefund,
        ),
      },
    );

    // Crypto start creates the subscription immediately (unlike card checkout).
    await this.getSubscriptions();

    return response;
  }

  /**
   * Submits a Shield ERC-20 crypto approval transaction to start or update a
   * crypto subscription.
   *
   * This handler is Shield / `TransactionType.shieldSubscriptionApprove` only.
   * Delegation-based products (e.g. Money Account) must call
   * `startSubscriptionWithCrypto` instead.
   *
   * @param request - The crypto approval request.
   * @param request.productType - The subscription product. Typed as
   * `typeof PRODUCT_TYPES.SHIELD` only at the moment (future might support more
   * product).
   * @param request.txMeta - The transaction metadata. Must have type
   * `TransactionType.shieldSubscriptionApprove`.
   * @param request.isSponsored - Whether the transaction is sponsored.
   * @param request.rewardAccountId - The account ID of the reward subscription
   * to link.
   * @throws If `productType` is not Shield or `txMeta.type` is not
   * `shieldSubscriptionApprove`.
   * @returns void
   */
  async submitSubscriptionCryptoApproval(
    request: SubmitSubscriptionCryptoApprovalRequest,
  ): Promise<void> {
    const { productType, txMeta, isSponsored, rewardAccountId } = request;
    if (
      // Widen for the runtime guard: JS / unsound callers may still pass a
      // non-Shield product.
      (productType as ProductType) !== PRODUCT_TYPES.SHIELD ||
      txMeta.type !== TransactionType.shieldSubscriptionApprove
    ) {
      throw new Error(
        SubscriptionControllerErrorMessage.CryptoApprovalRequiresShieldApprove,
      );
    }

    const { chainId, rawTx } = txMeta;
    if (!chainId || !rawTx) {
      throw new Error('Chain ID or raw transaction not found');
    }

    const { pricing, lastSelectedPaymentMethod } = this.state;
    if (!pricing) {
      throw new Error('Subscription pricing not found');
    }
    if (!lastSelectedPaymentMethod) {
      throw new Error('Last selected payment method not found');
    }
    const lastSelectedPaymentMethodForProduct =
      lastSelectedPaymentMethod[productType];
    this.#assertIsPaymentMethodCrypto(lastSelectedPaymentMethodForProduct);

    const productPrice = this.#getProductPriceByProductAndPlan(
      productType,
      lastSelectedPaymentMethodForProduct.plan,
    );
    // get the latest subscriptions state before computing trial eligibility
    await this.#getSubscriptions({ refreshBenefits: false });
    const isTrialRequested = await this.#getIsTrialRequested(
      [productType],
      lastSelectedPaymentMethodForProduct.plan,
    );
    const currentSubscription = this.getSubscriptionByProduct(productType);

    this.#assertValidSubscriptionStateForCryptoApproval({
      productType,
    });
    // if subscription exists, this transaction is for changing payment method
    const isChangePaymentMethod = Boolean(currentSubscription);

    if (isChangePaymentMethod) {
      await this.updatePaymentMethod({
        paymentType: PAYMENT_TYPES.byCrypto,
        subscriptionId: (currentSubscription as Subscription).id,
        chainId,
        payerAddress: txMeta.txParams.from as Hex,
        tokenSymbol: lastSelectedPaymentMethodForProduct.paymentTokenSymbol,
        rawTransaction: rawTx as Hex,
        recurringInterval: productPrice.interval,
        billingCycles: productPrice.minBillingCycles,
      });
    } else {
      const params: StartCryptoSubscriptionRequest = {
        products: [productType],
        isTrialRequested,
        recurringInterval: productPrice.interval,
        billingCycles: productPrice.minBillingCycles,
        chainId,
        payerAddress: txMeta.txParams.from as Hex,
        tokenSymbol: lastSelectedPaymentMethodForProduct.paymentTokenSymbol,
        rawTransaction: rawTx as Hex,
        cryptoAuthMethod: CRYPTO_AUTH_METHODS.ERC20_APPROVAL,
        isSponsored,
        useTestClock: lastSelectedPaymentMethodForProduct.useTestClock,
        rewardAccountId,
      };
      await this.startSubscriptionWithCrypto(params);
    }

    // update the subscriptions state after subscription created in server
    await this.#getSubscriptions({ refreshBenefits: false });
  }

  /**
   * Get transaction params to create crypto approve transaction for subscription payment
   *
   * @param request - The request object
   * @param request.chainId - The chain ID
   * @param request.tokenAddress - The address of the token
   * @param request.productType - The product type
   * @param request.interval - The interval
   * @returns The crypto approve transaction params
   */
  getCryptoApproveTransactionParams(
    request: GetCryptoApproveTransactionRequest,
  ): GetCryptoApproveTransactionResponse {
    const { pricing } = this.state;
    if (!pricing) {
      throw new Error('Subscription pricing not found');
    }
    const product = pricing.products.find(
      (productInfo) => productInfo.name === request.productType,
    );
    if (!product) {
      throw new Error('Product price not found');
    }

    const price = product.prices.find(
      (productPrice) => productPrice.interval === request.interval,
    );
    if (!price) {
      throw new Error('Price not found');
    }

    const chainsPaymentInfo = this.#findCryptoPaymentMethod(
      request.productType,
      CRYPTO_AUTH_METHODS.ERC20_APPROVAL,
    );
    if (!chainsPaymentInfo) {
      throw new Error('Chains payment info not found');
    }
    const chainPaymentInfo = chainsPaymentInfo.chains?.find(
      (chain) => chain.chainId === request.chainId,
    );
    if (!chainPaymentInfo) {
      throw new Error('Invalid chain id');
    }
    const tokenPaymentInfo = chainPaymentInfo.tokens.find(
      (token) =>
        token.address.toLowerCase() ===
        request.paymentTokenAddress.toLowerCase(),
    );
    if (!tokenPaymentInfo) {
      throw new Error('Invalid token address');
    }

    const tokenApproveAmount = this.getTokenApproveAmount(
      price,
      tokenPaymentInfo,
    );

    return {
      approveAmount: tokenApproveAmount,
      paymentAddress: chainPaymentInfo.paymentAddress,
      paymentTokenAddress: request.paymentTokenAddress,
      chainId: request.chainId,
    };
  }

  async updatePaymentMethod(
    opts: UpdatePaymentMethodOpts,
  ): Promise<UpdatePaymentMethodCardResponse | Subscription[]> {
    if (opts.paymentType === PAYMENT_TYPES.byCard) {
      const { paymentType, ...cardRequest } = opts;
      return await this.messenger.call(
        'SubscriptionService:updatePaymentMethodCard',
        cardRequest,
      );
    } else if (opts.paymentType === PAYMENT_TYPES.byCrypto) {
      const { paymentType, ...cryptoRequest } = opts;
      await this.messenger.call(
        'SubscriptionService:updatePaymentMethodCrypto',
        cryptoRequest,
      );
      return await this.getSubscriptions();
    }
    throw new Error('Invalid payment type');
  }

  /**
   * Replaces a subscription's crypto payment method, then refreshes the
   * subscriptions and the access token.
   *
   * @param request - The replace payment method request.
   * @returns The updated subscription.
   */
  async replacePaymentMethod(
    request: ReplacePaymentMethodRequest,
  ): Promise<ReplacePaymentMethodResponse> {
    const { subscriptionId } = request;
    const previousSubscription = this.state.subscriptions.find(
      (subscription) => subscription.id === subscriptionId,
    );

    const response = await this.messenger.call(
      'SubscriptionService:replacePaymentMethod',
      request,
    );
    let refreshedSubscription: Subscription | undefined;
    try {
      const subscriptions = await this.#getSubscriptions({
        refreshBenefits: false,
        refreshToken: false,
      });
      refreshedSubscription = subscriptions.find(
        (subscription) => subscription.id === subscriptionId,
      );
    } catch (error) {
      log(
        'Failed to refresh subscriptions after replacing payment method',
        error,
      );
    }

    const result = selectReplacementResult(
      previousSubscription,
      response,
      refreshedSubscription,
    );
    // Applied after the refresh: the GET can return cached payment-method data.
    this.update((state) => {
      state.subscriptions = state.subscriptions.map((subscription) =>
        subscription.id === subscriptionId ? result : subscription,
      );
      if (state.lastSubscription?.id === subscriptionId) {
        state.lastSubscription = result;
      }
    });
    this.triggerAccessTokenRefresh();
    await this.#refreshBenefitsIfActive();
    return result;
  }

  /**
   * Retries a failed crypto charge with the stored payment method: verifies
   * the payment method of a paused subscription, otherwise pays the last
   * invoice. The charged subscription from the response replaces the one in
   * the refreshed subscriptions.
   *
   * @param request - The retry request.
   * @param request.subscriptionId - The subscription to retry.
   * @returns The refreshed subscriptions.
   */
  async retryCryptoCharge(request: {
    subscriptionId: string;
  }): Promise<Subscription[]> {
    const subscription = this.state.subscriptions.find(
      ({ id }) => id === request.subscriptionId,
    );
    if (!subscription) {
      throw new Error(SubscriptionControllerErrorMessage.UserNotSubscribed);
    }
    const chargedSubscription =
      subscription.status === SUBSCRIPTION_STATUSES.paused
        ? await this.messenger.call('SubscriptionService:verifyPaymentMethod', {
            subscriptionId: request.subscriptionId,
          })
        : await this.messenger.call('SubscriptionService:payLastInvoice', {
            subscriptionId: request.subscriptionId,
          });
    await this.#getSubscriptions();
    // Applied after the refresh: the GET can be served from cache before the
    // charge lands.
    this.update((state) => {
      state.subscriptions = state.subscriptions.map((sub) =>
        sub.id === request.subscriptionId ? chargedSubscription : sub,
      );
    });
    this.triggerAccessTokenRefresh();
    return this.state.subscriptions;
  }

  /**
   * Gets the billing portal URL.
   *
   * @returns The billing portal URL
   */
  async getBillingPortalUrl(): Promise<BillingPortalResponse> {
    return await this.messenger.call('SubscriptionService:getBillingPortalUrl');
  }

  /**
   * Cache the last selected payment method for a specific product.
   *
   * @param request - The request object.
   * @param request.product - The product to cache the payment method for.
   * @param request.paymentMethod - The payment method to cache.
   * @param request.paymentMethod.type - The type of the payment method.
   * @param request.paymentMethod.paymentTokenAddress - The payment token address.
   * @param request.paymentMethod.plan - The plan of the payment method.
   */
  cacheLastSelectedPaymentMethod(
    request: CacheLastSelectedPaymentMethodRequest,
  ): void {
    const { product, paymentMethod } = request;
    if (
      paymentMethod.type === PAYMENT_TYPES.byCrypto &&
      (!paymentMethod.paymentTokenAddress || !paymentMethod.paymentTokenSymbol)
    ) {
      throw new Error(
        SubscriptionControllerErrorMessage.PaymentTokenAddressAndSymbolRequiredForCrypto,
      );
    }

    this.update((state) => {
      state.lastSelectedPaymentMethod = {
        ...state.lastSelectedPaymentMethod,
        [product]: paymentMethod,
      };
    });
  }

  /**
   * Clear the last selected payment method for a specific product.
   *
   * @param product - The product to clear the payment method for.
   */
  clearLastSelectedPaymentMethod(product: ProductType): void {
    this.update((state) => {
      if (state.lastSelectedPaymentMethod) {
        const { [product]: _, ...rest } = state.lastSelectedPaymentMethod;
        state.lastSelectedPaymentMethod = rest;
      }
    });
  }

  /**
   * Sets whether `SubscriptionDelegationService` is retrying a stuck Money
   * Account Plus charge.
   *
   * @param isChargeRetryInProgress - Whether the charge retry is in progress.
   */
  setChargeRetryInProgress(isChargeRetryInProgress: boolean): void {
    this.update((state) => {
      state.isChargeRetryInProgress = isChargeRetryInProgress;
    });
  }

  /**
   * Submit sponsorship intents to the Subscription Service backend.
   *
   * This is intended to be used together with the crypto subscription flow.
   * When the user has enabled the smart transaction feature, we will sponsor the gas fees for the subscription approval transaction.
   *
   * @param request - Request object containing the address and products.
   * @example {
   *   address: '0x1234567890123456789012345678901234567890',
   *   products: [ProductType.Shield],
   *   recurringInterval: RecurringInterval.Month,
   *   billingCycles: 1,
   * }
   * @returns resolves to true if the sponsorship is supported and intents were submitted successfully, false if the chain does not support sponsorship or the user has already trialed
   * @throws If the crypto payment method or chain is missing from pricing
   */
  async submitSponsorshipIntents(
    request: SubmitSponsorshipIntentsMethodParams,
  ): Promise<boolean> {
    if (request.products.length === 0) {
      throw new Error(
        SubscriptionControllerErrorMessage.SubscriptionProductsEmpty,
      );
    }

    this.#assertIsUserNotSubscribed({ products: request.products });

    const selectedPaymentMethod =
      this.state.lastSelectedPaymentMethod?.[request.products[0]];
    this.#assertIsPaymentMethodCrypto(selectedPaymentMethod);

    const cryptoAuthMethod =
      selectedPaymentMethod.cryptoAuthMethod ??
      CRYPTO_AUTH_METHODS.ERC20_APPROVAL;
    const isEligibleForTrialedSponsorship =
      this.#getIsEligibleForTrialedSponsorship(
        request.chainId,
        request.products,
        cryptoAuthMethod,
      );
    if (!isEligibleForTrialedSponsorship) {
      return false;
    }

    const { paymentTokenSymbol, plan } = selectedPaymentMethod;
    const productPrice = this.#getProductPriceByProductAndPlan(
      // we only support one product at a time for now
      request.products[0],
      plan,
    );
    const billingCycles = productPrice.minBillingCycles;

    await this.messenger.call('SubscriptionService:submitSponsorshipIntents', {
      ...request,
      paymentTokenSymbol,
      billingCycles,
      recurringInterval: plan,
    });
    return true;
  }

  /**
   * Submit a user event from the UI. (e.g. shield modal viewed)
   *
   * @param request - Request object containing the event to submit.
   * @example { event: SubscriptionUserEvent.ShieldEntryModalViewed, cohort: 'post_tx' }
   */
  async submitUserEvent(request: SubmitUserEventRequest): Promise<void> {
    await this.messenger.call('SubscriptionService:submitUserEvent', request);
  }

  /**
   * Assign user to a cohort.
   *
   * @param request - Request object containing the cohort to assign the user to.
   * @example { cohort: 'post_tx' }
   */
  async assignUserToCohort(request: AssignCohortRequest): Promise<void> {
    await this.messenger.call(
      'SubscriptionService:assignUserToCohort',
      request,
    );
  }

  /**
   * Link rewards to a subscription.
   *
   * @param request - Request object containing the reward subscription ID.
   * @param request.subscriptionId - The ID of the subscription to link rewards to.
   * @param request.rewardAccountId - The account ID of the reward subscription to link to the subscription.
   * @example { subscriptionId: '1234567890', rewardAccountId: 'eip155:1:0x1234567890123456789012345678901234567890' }
   * @returns Resolves when the rewards are linked successfully.
   */
  async linkRewards(
    request: LinkRewardsRequest & { subscriptionId: string },
  ): Promise<void> {
    // assert that the user is subscribed to the subscription
    this.#assertIsUserSubscribed({ subscriptionId: request.subscriptionId });

    // link rewards to the subscription
    const response = await this.messenger.call(
      'SubscriptionService:linkRewards',
      {
        rewardAccountId: request.rewardAccountId,
      },
    );
    if (!response.success) {
      throw new Error(SubscriptionControllerErrorMessage.LinkRewardsFailed);
    }
  }

  async _executePoll(): Promise<void> {
    await this.getSubscriptions();
  }

  async #refreshBenefitsIfActive(refreshBenefits = true): Promise<void> {
    if (!this.#hasActiveMoneyAccountPlusSubscription()) {
      this.#clearRegistrationCache();
      if (this.state.benefits) {
        this.update((state) => {
          state.benefits = undefined;
        });
      }
      return;
    }

    if (!refreshBenefits) {
      return;
    }

    try {
      await this.getBenefits();
    } catch (error) {
      log('Failed to refresh subscription benefits', error);
    }
  }

  /**
   * Calculate total subscription price amount (approval amount) from price info
   * e.g: $8 per month * 12 months min billing cycles = $96
   *
   * @param price - The price info
   * @returns The price amount
   */
  #getSubscriptionPriceAmount(price: ProductPrice): string {
    // no need to use BigInt since max unitDecimals are always 2 for price
    const amount = new BigNumber(price.unitAmount)
      .div(10 ** price.unitDecimals)
      .multipliedBy(price.minBillingCycles)
      .toString();
    return amount;
  }

  /**
   * Calculate minimum subscription balance amount from price info
   *
   * @param price - The price info
   * @returns The balance amount
   */
  #getSubscriptionBalanceAmount(price: ProductPrice): string {
    // no need to use BigInt since max unitDecimals are always 2 for price
    const amount = new BigNumber(price.unitAmount)
      .div(10 ** price.unitDecimals)
      .multipliedBy(price.minBillingCyclesForBalance)
      .toString();
    return amount;
  }

  /**
   * Calculate token approve amount from price info
   *
   * @param price - The price info
   * @param tokenPaymentInfo - The token price info
   * @returns The token approve amount
   */
  getTokenApproveAmount(
    price: ProductPrice,
    tokenPaymentInfo: TokenPaymentInfo,
  ): string {
    const conversionRate =
      tokenPaymentInfo.conversionRate?.[
        price.currency as keyof NonNullable<TokenPaymentInfo['conversionRate']>
      ];
    if (!conversionRate) {
      throw new Error('Conversion rate not found');
    }
    // price of the product
    const priceAmount = new BigNumber(this.#getSubscriptionPriceAmount(price));

    const tokenDecimal = new BigNumber(10).pow(tokenPaymentInfo.decimals);
    const tokenAmount = priceAmount
      .multipliedBy(tokenDecimal)
      .div(conversionRate);
    return tokenAmount.toFixed(0);
  }

  /**
   * Calculate token minimum balance amount from price info
   *
   * @param price - The price info
   * @param tokenPaymentInfo - The token price info
   * @returns The token balance amount
   */
  getTokenMinimumBalanceAmount(
    price: ProductPrice,
    tokenPaymentInfo: TokenPaymentInfo,
  ): string {
    const conversionRate =
      tokenPaymentInfo.conversionRate?.[
        price.currency as keyof NonNullable<TokenPaymentInfo['conversionRate']>
      ];
    if (!conversionRate) {
      throw new Error('Conversion rate not found');
    }
    const balanceAmount = new BigNumber(
      this.#getSubscriptionBalanceAmount(price),
    );

    const tokenDecimal = new BigNumber(10).pow(tokenPaymentInfo.decimals);
    const tokenAmount = balanceAmount
      .multipliedBy(tokenDecimal)
      .div(conversionRate);
    return tokenAmount.toFixed(0);
  }

  /**
   * Clears the subscription state and resets to default values.
   */
  clearState(): void {
    this.#clearRegistrationCache();
    const defaultState = getDefaultSubscriptionControllerState();
    this.update(() => {
      return defaultState;
    });
  }

  /**
   * Triggers an access token refresh.
   */
  triggerAccessTokenRefresh(): void {
    // We perform a sign out to clear the access token from the authentication
    // controller. Next time the access token is requested, a new access token
    // will be fetched.
    this.messenger.call('AuthenticationController:performSignOut');
  }

  #getProductPriceByProductAndPlan(
    productType: ProductType,
    plan: RecurringInterval,
  ): ProductPrice {
    const { pricing } = this.state;
    const productPricing = pricing?.products.find(
      (product) => product.name === productType,
    );
    const productPrice = productPricing?.prices.find(
      (price) => price.interval === plan,
    );
    if (!productPrice) {
      throw new Error(SubscriptionControllerErrorMessage.ProductPriceNotFound);
    }
    return productPrice;
  }

  #assertValidSubscriptionStateForCryptoApproval({
    productType,
  }: {
    productType: ProductType;
  }): void {
    const subscription = this.state.subscriptions.find((sub) =>
      sub.products.some((product) => product.name === productType),
    );

    const isValid =
      !subscription ||
      EXISTING_SUBSCRIPTION_STATUSES.includes(subscription.status);
    if (!isValid) {
      throw new Error(
        SubscriptionControllerErrorMessage.SubscriptionNotValidForCryptoApproval,
      );
    }
  }

  #assertIsUserNotSubscribed({ products }: { products: ProductType[] }): void {
    const alreadySubscribed = this.state.subscriptions.some(
      (sub) =>
        EXISTING_SUBSCRIPTION_STATUSES.includes(sub.status) &&
        sub.products.some((product) => products.includes(product.name)),
    );

    if (alreadySubscribed) {
      throw new Error(SubscriptionControllerErrorMessage.UserAlreadySubscribed);
    }
  }

  #assertIsActiveMoneyAccountPlusSubscriber(): void {
    if (!this.#hasActiveMoneyAccountPlusSubscription()) {
      this.#clearRegistrationCache();
      if (this.state.benefits) {
        this.update((state) => {
          state.benefits = undefined;
        });
      }
      throw new Error(SubscriptionControllerErrorMessage.UserNotSubscribed);
    }
  }

  #assertIsUserSubscribed(request: { subscriptionId: string }): void {
    if (
      !this.state.subscriptions.find(
        (subscription) => subscription.id === request.subscriptionId,
      )
    ) {
      throw new Error(SubscriptionControllerErrorMessage.UserNotSubscribed);
    }
  }

  /**
   * Asserts that the value is a valid crypto payment method.
   *
   * After this assert, `cryptoAuthMethod` and `useTestClock` remain optional
   * because persisted cache entries may omit them.
   *
   * @param value - The value to assert.
   * @throws an error if the value is not a valid crypto payment method.
   */
  #assertIsPaymentMethodCrypto(
    value: CachedLastSelectedPaymentMethod | undefined,
  ): asserts value is CachedLastSelectedPaymentMethod & {
    type: typeof PAYMENT_TYPES.byCrypto;
    paymentTokenAddress: Hex;
    paymentTokenSymbol: string;
  } {
    if (
      value?.type !== PAYMENT_TYPES.byCrypto ||
      !value.paymentTokenAddress ||
      !value.paymentTokenSymbol
    ) {
      throw new Error(
        SubscriptionControllerErrorMessage.PaymentMethodNotCrypto,
      );
    }
  }

  #hasActiveMoneyAccountPlusSubscription(): boolean {
    return selectIsActiveSubscriber(
      this.state,
      PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
    );
  }

  /**
   * Determines if the user is eligible for trialed sponsorship for the given chain and products.
   * The user is eligible if the chain supports sponsorship and the user has not trialed the provided products before.
   *
   * @param chainId - The chain ID
   * @param products - The products to check eligibility for
   * @param cryptoAuthMethod - The crypto authorization method of the selected payment method
   * @returns True if the user is eligible for trialed sponsorship, false otherwise
   */
  #getIsEligibleForTrialedSponsorship(
    chainId: Hex,
    products: ProductType[],
    cryptoAuthMethod: CryptoAuthMethod,
  ): boolean {
    const isSponsorshipSupported = this.#getChainSupportsSponsorship(
      chainId,
      products[0],
      cryptoAuthMethod,
    );

    // verify if the user has trialed the provided products before
    const hasTrialedBefore = this.state.trialedProducts.some((product) =>
      products.includes(product),
    );

    return isSponsorshipSupported && !hasTrialedBefore;
  }

  /**
   * Whether a trial should be requested for the given products and plan.
   * True only when every product is eligible via `isUserEligibleForTrial`
   * and its price has `trialPeriodDays > 0`.
   *
   * @param products - The products to check.
   * @param plan - The recurring interval to look up pricing for.
   * @returns Whether a trial should be requested.
   */
  async #getIsTrialRequested(
    products: ProductType[],
    plan: RecurringInterval,
  ): Promise<boolean> {
    const results = await Promise.all(
      products.map(async (productType) => {
        if (!(await this.isUserEligibleForTrial(productType))) {
          return false;
        }

        const productPrice = this.#getProductPriceByProductAndPlan(
          productType,
          plan,
        );
        return productPrice.trialPeriodDays > 0;
      }),
    );

    return results.every(Boolean);
  }

  /**
   * Returns the caller-provided refund eligibility when set. Otherwise
   * resolves it from geolocation (EU/EEA), or `false` if the lookup fails.
   *
   * @param isEligibleForRefund - Caller-provided eligibility, if any.
   * @returns Whether the user is eligible for a refund.
   */
  async #getIsEligibleForRefund(
    isEligibleForRefund?: boolean,
  ): Promise<boolean> {
    if (isEligibleForRefund !== undefined) {
      return isEligibleForRefund;
    }

    try {
      const { country } = await this.messenger.call(
        'GeolocationController:getGeolocationData',
      );
      return (
        country !== null && REFUND_ELIGIBLE_COUNTRIES.has(country.toUpperCase())
      );
    } catch (error) {
      log('Failed to resolve geolocation for refund eligibility', error);
      return false;
    }
  }

  #findCryptoPaymentMethod(
    productType: ProductType,
    cryptoAuthMethod: CryptoAuthMethod,
  ): PricingCryptoPaymentMethod | undefined {
    const matches: {
      method: PricingCryptoPaymentMethod;
      explicit: boolean;
    }[] = [];

    for (const paymentMethod of this.state.pricing?.paymentMethods ?? []) {
      if (paymentMethod.type !== PAYMENT_TYPES.byCrypto) {
        continue;
      }

      const resolved = this.#resolveCryptoPaymentMethodDefaults(paymentMethod);
      if (!resolved) {
        continue;
      }

      if (
        resolved.cryptoAuthMethod === cryptoAuthMethod &&
        resolved.products.includes(productType)
      ) {
        matches.push({
          method: paymentMethod,
          explicit: resolved.explicit,
        });
      }
    }

    if (matches.length === 0) {
      return undefined;
    }

    const explicitMatches = matches.filter((match) => match.explicit);
    const candidates = explicitMatches.length > 0 ? explicitMatches : matches;

    if (candidates.length > 1) {
      throw new Error('Multiple matching crypto payment methods found');
    }

    return candidates[0].method;
  }

  /**
   * Resolves omitted `products` / `cryptoAuthMethod` on a crypto pricing row.
   * Legacy Shield + `erc20_approval` defaults apply only when both fields are
   * absent. If `products` is present, the list must be non-empty and
   * `cryptoAuthMethod` must be explicit; otherwise the row is ignored.
   *
   * @param paymentMethod - The crypto pricing row.
   * @returns Resolved products and auth method, or `undefined` if the row is
   * incomplete.
   */
  #resolveCryptoPaymentMethodDefaults(
    paymentMethod: PricingCryptoPaymentMethod,
  ):
    | {
        products: ProductType[];
        cryptoAuthMethod: CryptoAuthMethod;
        explicit: boolean;
      }
    | undefined {
    const productsPresent = paymentMethod.products !== undefined;
    const authPresent = paymentMethod.cryptoAuthMethod !== undefined;

    if (!productsPresent && !authPresent) {
      return {
        products: [PRODUCT_TYPES.SHIELD],
        cryptoAuthMethod: CRYPTO_AUTH_METHODS.ERC20_APPROVAL,
        explicit: false,
      };
    }

    if (!paymentMethod.products?.length || !paymentMethod.cryptoAuthMethod) {
      return undefined;
    }

    return {
      products: paymentMethod.products,
      cryptoAuthMethod: paymentMethod.cryptoAuthMethod,
      explicit: true,
    };
  }

  /**
   * Whether the given chain supports sponsorship for the product and auth method.
   *
   * @param chainId - The chain ID
   * @param productType - The product type
   * @param cryptoAuthMethod - The crypto authorization method to look up
   * @returns True if the chain row has sponsorship enabled, false if it is explicitly not sponsored
   * @throws If the crypto payment method or chain row is missing from pricing
   */
  #getChainSupportsSponsorship(
    chainId: Hex,
    productType: ProductType,
    cryptoAuthMethod: CryptoAuthMethod,
  ): boolean {
    const cryptoPaymentInfo = this.#findCryptoPaymentMethod(
      productType,
      cryptoAuthMethod,
    );
    if (!cryptoPaymentInfo) {
      throw new Error('Chains payment info not found');
    }

    const chainPaymentInfo = cryptoPaymentInfo.chains?.find(
      (chain) => chain.chainId === chainId,
    );
    if (!chainPaymentInfo) {
      throw new Error('Invalid chain id');
    }
    return Boolean(chainPaymentInfo.isSponsorshipSupported);
  }

  /**
   * Determines whether two trialed products arrays are equal by comparing all products in the arrays.
   *
   * @param oldTrialedProducts - The first trialed products array to compare.
   * @param newTrialedProducts - The second trialed products array to compare.
   * @returns True if the trialed products arrays are equal, false otherwise.
   */
  #areTrialedProductsEqual(
    oldTrialedProducts: ProductType[],
    newTrialedProducts: ProductType[],
  ): boolean {
    return (
      oldTrialedProducts.length === newTrialedProducts?.length &&
      oldTrialedProducts.every((product) =>
        newTrialedProducts?.includes(product),
      )
    );
  }

  /**
   * Compares product entitlement maps without treating object key order as a
   * change. Insertion-order-sensitive `JSON.stringify` can otherwise treat an
   * equivalent API payload as different and trigger `performSignOut`.
   *
   * @param oldProductEntitlements - Stored product entitlements.
   * @param newProductEntitlements - Freshly fetched product entitlements.
   * @returns True if the maps are equal regardless of key order.
   */
  #areProductEntitlementsEqual(
    oldProductEntitlements?: ProductEntitlements,
    newProductEntitlements?: ProductEntitlements,
  ): boolean {
    return deepEqual(
      oldProductEntitlements ?? {},
      newProductEntitlements ?? {},
    );
  }

  /**
   * Determines whether two subscription arrays are equal by comparing all properties
   * of each subscription in the arrays.
   *
   * @param oldSubs - The first subscription array to compare.
   * @param newSubs - The second subscription array to compare.
   * @returns True if the subscription arrays are equal, false otherwise.
   */
  #areSubscriptionsEqual(
    oldSubs: Subscription[],
    newSubs: Subscription[],
  ): boolean {
    // Check if arrays have different lengths
    if (oldSubs.length !== newSubs.length) {
      return false;
    }

    // Sort both arrays by id to ensure consistent comparison
    const sortedOldSubs = [...oldSubs].sort((a, b) => a.id.localeCompare(b.id));
    const sortedNewSubs = [...newSubs].sort((a, b) => a.id.localeCompare(b.id));

    // Check if all subscriptions are equal
    return sortedOldSubs.every((oldSub, index) => {
      const newSub = sortedNewSubs[index];
      return this.#isSubscriptionEqual(oldSub, newSub);
    });
  }

  #isSubscriptionEqual(oldSub?: Subscription, newSub?: Subscription): boolean {
    // not equal if one is undefined and the other is defined
    if (!oldSub || !newSub) {
      if (!oldSub && !newSub) {
        return true;
      }
      return false;
    }

    return (
      this.#stringifySubscription(oldSub) ===
      this.#stringifySubscription(newSub)
    );
  }

  #stringifySubscription(subscription: Subscription): string {
    const subsWithSortedProducts = {
      ...subscription,
      // order the products by name
      products: [...subscription.products].sort((a, b) =>
        a.name.localeCompare(b.name),
      ),
    };

    return JSON.stringify(subsWithSortedProducts);
  }
}
