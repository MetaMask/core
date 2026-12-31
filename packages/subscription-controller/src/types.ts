import type { Hex } from '@metamask/byte-utils';
import type { TransactionMeta } from '@metamask/transaction-controller';
import type { CaipAccountId } from '@metamask/utils';

import type {
  CANCELLATION_REASONS,
  REFUND_INELIGIBLE_REASONS,
  REFUND_STATUSES,
} from './constants.js';

/**
 * Error response from the Subscription API.
 */
export type SubscriptionApiError = {
  errorCode?: string;
  message?: string;
  statusCode?: number;
};

/**
 * Supported subscription products.
 */
export const PRODUCT_TYPES = {
  /**
   * MetaMask Shield.
   */
  SHIELD: 'shield',
  /**
   * Money Account Plus (delegation-based crypto billing).
   */
  MONEY_ACCOUNT_PLUS: 'money_account_plus',
} as const;

export type ProductType = (typeof PRODUCT_TYPES)[keyof typeof PRODUCT_TYPES];

export const MoneyAccountFeature = {
  SwapFeeWaiver: 'swapFeeWaiver',
  PerpsFeeWaiver: 'perpsFeeWaiver',
  PredictFreeTx: 'predictFreeTx',
  PremiumApy: 'premiumApy',
} as const;

export type MoneyAccountFeature =
  (typeof MoneyAccountFeature)[keyof typeof MoneyAccountFeature];

export type MoneyAccountEntitlements = Record<MoneyAccountFeature, boolean>;

export const ShieldFeature = {
  ShieldClaim: 'shieldClaim',
  PrioritySupport: 'prioritySupport',
} as const;

export type ShieldFeature = (typeof ShieldFeature)[keyof typeof ShieldFeature];

export type ShieldEntitlements = Record<ShieldFeature, boolean>;

export type MoneyAccountPlusClaim = {
  plan: string;
  entitlements: MoneyAccountEntitlements;
};

export type ProductEntitlements = {
  [PRODUCT_TYPES.SHIELD]?: {
    entitlements: ShieldEntitlements;
  };
  [PRODUCT_TYPES.MONEY_ACCOUNT_PLUS]?: MoneyAccountPlusClaim;
};

export type ProductEntitlementFeatureMap = {
  [PRODUCT_TYPES.SHIELD]: ShieldFeature;
  [PRODUCT_TYPES.MONEY_ACCOUNT_PLUS]: MoneyAccountFeature;
};

/**
 * How a crypto subscription is authorized.
 *
 * Use `erc20_approval` with `rawTransaction` (e.g. Shield). Use `delegation`
 * with `delegationHash` (e.g. Money Account Plus).
 */
export const CRYPTO_AUTH_METHODS = {
  /**
   * User signs an ERC-20 approve transaction.
   */
  ERC20_APPROVAL: 'erc20_approval',
  /**
   * User authorizes via a stored delegation hash.
   */
  DELEGATION: 'delegation',
} as const;

export type CryptoAuthMethod =
  (typeof CRYPTO_AUTH_METHODS)[keyof typeof CRYPTO_AUTH_METHODS];

export const PAYMENT_TYPES = {
  byCard: 'card',
  byCrypto: 'crypto',
} as const;

export type PaymentType = (typeof PAYMENT_TYPES)[keyof typeof PAYMENT_TYPES];

export const RECURRING_INTERVALS = {
  month: 'month',
  year: 'year',
} as const;

export type RecurringInterval =
  (typeof RECURRING_INTERVALS)[keyof typeof RECURRING_INTERVALS];

export const SUBSCRIPTION_STATUSES = {
  // Initial states
  incomplete: 'incomplete',
  incompleteExpired: 'incomplete_expired',
  /** Crypto subscription created, waiting for the payer to fund the first invoice. */
  awaitingFunds: 'awaiting_funds',
  // Active states
  provisional: 'provisional',
  trialing: 'trialing',
  active: 'active',
  // Payment issues
  pastDue: 'past_due',
  unpaid: 'unpaid',
  // Cancelled states
  canceled: 'canceled',
  // Paused states
  paused: 'paused',
} as const;

export type SubscriptionStatus =
  (typeof SUBSCRIPTION_STATUSES)[keyof typeof SUBSCRIPTION_STATUSES];

export const INVOICE_PAYMENT_STATUSES = {
  PROCESSING: 'PROCESSING',
  SUCCEEDED: 'SUCCEEDED',
  FAILED: 'FAILED',
  UNKNOWN: 'UNKNOWN',
} as const;

export type InvoicePaymentStatus =
  (typeof INVOICE_PAYMENT_STATUSES)[keyof typeof INVOICE_PAYMENT_STATUSES];

export const CANCEL_TYPES = {
  ALLOWED_IMMEDIATE: 'allowed_immediate',
  ALLOWED_AT_PERIOD_END: 'allowed_at_period_end',
  NOT_ALLOWED: 'not_allowed',
  NOT_ALLOWED_PENDING_VERIFICATION: 'not_allowed_pending_verification',
} as const;

export type CancelType = (typeof CANCEL_TYPES)[keyof typeof CANCEL_TYPES];

export type CancellationReasonCode =
  (typeof CANCELLATION_REASONS)[keyof typeof CANCELLATION_REASONS];

export type RefundStatus =
  (typeof REFUND_STATUSES)[keyof typeof REFUND_STATUSES];

export type RefundIneligibleReason =
  (typeof REFUND_INELIGIBLE_REASONS)[keyof typeof REFUND_INELIGIBLE_REASONS];

/**
 * The latest refund details of a withdrawn subscription. Fetched on demand and
 * never stored in state, because the status changes and the file URL expires.
 */
export type SubscriptionRefund = {
  /** Refund ID. Same value as the subscription ID. */
  id: string;
  status: RefundStatus;
  /** Refund amount in the smallest currency unit (cents for `usd`). */
  unitAmount: number;
  /** Decimals of `unitAmount`, as on the product price. */
  unitDecimals: number;
  currency: string;
  /** When the refund request was accepted. */
  requestedAt: string; // ISO 8601
  /** Last status update. The completion time when `status` is `succeeded`. */
  statusUpdatedAt: string; // ISO 8601
  /** The refund is paid on or before this date. */
  deadline: string; // ISO 8601
  /** Stripe Credit Note PDF URL. Null until the credit note exists. */
  confirmationFileUrl: string | null;
};

/**
 * Preview of whether a subscription can be withdrawn with a refund.
 */
export type RefundEligibilityResponse = {
  eligible: boolean;
  /** The first failed check. Null when eligible. */
  reason: RefundIneligibleReason | null;
  /** Refund amount in the smallest currency unit. Null when not known yet. */
  unitAmount: number | null;
  /** Decimals of `unitAmount`, as on the product price. */
  unitDecimals: number;
  currency: string | null;
  breakdown: {
    /** Amount paid on the first paid invoice, in the smallest currency unit. */
    paidUnitAmount: number;
    /** Fee kept from the refund, in the smallest currency unit. */
    deliveryFeeUnitAmount: number;
  };
  /** End of the refund window. Null when not known yet. */
  windowEndsAt: string | null; // ISO 8601
};

export type GetRefundEligibilityRequest = {
  subscriptionId: string;
};

export type GetSubscriptionRefundRequest = {
  subscriptionId: string;
};

export const CRYPTO_PAYMENT_METHOD_ERRORS = {
  APPROVAL_TRANSACTION_TOO_OLD: 'approval_transaction_too_old',
  APPROVAL_TRANSACTION_REVERTED: 'approval_transaction_reverted',
  APPROVAL_TRANSACTION_MAX_VERIFICATION_ATTEMPTS_REACHED:
    'approval_transaction_max_verification_attempts_reached',
  INSUFFICIENT_BALANCE: 'insufficient_balance',
  INSUFFICIENT_ALLOWANCE: 'insufficient_allowance',
  ACCOUNT_MIGRATING: 'account_migrating',
} as const;

export type CryptoPaymentMethodError =
  | (typeof CRYPTO_PAYMENT_METHOD_ERRORS)[keyof typeof CRYPTO_PAYMENT_METHOD_ERRORS]
  | (string & {});

/**
 * Errors returned by the Subscription API after crypto payment execution.
 *
 * These are distinct from {@link CRYPTO_PAYMENT_METHOD_ERRORS}, which describe
 * approval/payment-method failures.
 */
export const CRYPTO_PAYMENT_ERRORS = {
  INSUFFICIENT_BALANCE: 'insufficient_balance',
  INSUFFICIENT_ALLOWANCE: 'insufficient_allowance',
  EXCEEDS_DELEGATION_ALLOWANCE: 'exceeds_delegation_allowance',
  DELEGATION_NOT_FOUND: 'delegation_not_found',
  DELEGATION_REVOKED: 'delegation_revoked',
  RECIPIENT_NOT_ALLOWLISTED: 'recipient_not_allowlisted',
  INTERNAL_SERVER_ERROR: 'internal_server_error',
  ACCOUNT_MIGRATING: 'account_migrating',
} as const;

export type CryptoPaymentError =
  | (typeof CRYPTO_PAYMENT_ERRORS)[keyof typeof CRYPTO_PAYMENT_ERRORS]
  | (string & {});

export const MODAL_TYPE = {
  A: 'A',
  B: 'B',
} as const;

export type ModalType = (typeof MODAL_TYPE)[keyof typeof MODAL_TYPE];

/** only usd for now */
export type Currency = 'usd';

export type Product = {
  name: ProductType;
  currency: string;
  unitAmount: number;
  unitDecimals: number;
};

// state
export type Subscription = {
  id: string;
  products: Product[];
  currentPeriodStart: string; // ISO 8601
  currentPeriodEnd: string; // ISO 8601
  /** is subscription scheduled for cancellation */
  cancelAtPeriodEnd?: boolean;
  status: SubscriptionStatus;
  interval: RecurringInterval;
  paymentMethod: SubscriptionPaymentMethod;
  trialPeriodDays?: number;
  trialStart?: string; // ISO 8601
  trialEnd?: string; // ISO 8601
  /** Crypto payment only: next billing cycle date (e.g after 12 months) */
  endDate?: string; // ISO 8601
  /** When the subscription was created (the contract date). */
  createdAt?: string; // ISO 8601
  /** The date the subscription was canceled. */
  canceledAt?: string; // ISO 8601
  /** The cancellation type indicating what cancellation options are available for this subscription. */
  cancelType: CancelType;
  /** The date the subscription was marked as inactive (paused/past_due/canceled). */
  inactiveAt?: string; // ISO 8601
  /** Whether the user is eligible for support features (priority support and filing claims). True for active subscriptions and inactive subscriptions within grace period. */
  isEligibleForSupport: boolean;
  billingCycles?: number;
  /** The most recent invoice associated with the subscription. */
  lastInvoice?: SubscriptionInvoice;
  /** When a refund was requested. Omitted when there is no refund. */
  refundRequestedAt?: string; // ISO 8601
};

export type SubscriptionInvoice = {
  id: string;
  status: InvoicePaymentStatus;
  errorCode?: CryptoPaymentError;
  updatedAt?: string; // ISO 8601
};

export type SubscriptionCardPaymentMethod = {
  type: Extract<PaymentType, 'card'>;
  /** Omitted when the API returns missing or invalid card details. */
  card?: {
    brand: string;
    /** display brand account for dual brand card */
    displayBrand?: string;
    last4: string;
  };
};

export type SubscriptionCryptoPaymentMethod = {
  type: Extract<PaymentType, 'crypto'>;
  /** Omitted when the API returns missing or invalid crypto details. */
  crypto?: {
    payerAddress: Hex;
    chainId: Hex;
    tokenSymbol: string;
    error?: CryptoPaymentMethodError;
  };
};

export type SubscriptionPaymentMethod =
  | SubscriptionCardPaymentMethod
  | SubscriptionCryptoPaymentMethod;

export type GetSubscriptionsResponse = {
  customerId?: string;
  subscriptions: Subscription[];
  trialedProducts: ProductType[];
  productEntitlements?: ProductEntitlements;
  /** The last subscription that user has subscribed to if any. */
  lastSubscription?: Subscription;
  /** The reward account ID if user has linked rewards to the subscription. */
  rewardAccountId?: string;
};

/**
 * Lifetime fee sums a metered benefit feature reports (Subscription API doc
 * 19). Sent on every benefits response path; read as zero when the feature
 * has earned nothing yet.
 *
 * Optional for API version skew: the API marks both fields optional, and
 * older API versions omit them.
 */
export type LifetimeFeeFields = {
  /** Sum of all waived fees for the feature, in micro-USD. */
  lifetimeWaivedFeeMicroUsd?: number;
  /** Sum of all original fees for the feature, in micro-USD. */
  lifetimeOriginalFeeMicroUsd?: number;
};

/**
 * Benefits available to a subscription user.
 */
export type SwapsBenefitUsage = LifetimeFeeFields & {
  feeBips: string | null;
  capMicroUsd?: number;
  consumedMicroUsd?: number;
  remainingMicroUsd: number | null;
  exhausted: boolean;
};

export type PerpsBenefitUsage = LifetimeFeeFields & {
  builderFeeBips: string | null;
  capMicroUsd?: number;
  consumedMicroUsd?: number;
  remainingMicroUsd: number | null;
  exhausted: boolean;
};

export type PredictBenefitUsage = LifetimeFeeFields & {
  builderCode: string | null;
  capTxCount?: number;
  consumedTxCount?: number;
  remainingTxCount: number | null;
  exhausted: boolean;
};

type SubscriptionBenefitsProducts = {
  swaps: SwapsBenefitUsage;
  perps: PerpsBenefitUsage;
  predict: PredictBenefitUsage;
};

export type SubscriptionBenefitsResponse = {
  eligible: boolean;
  benefitPeriodId?: string | null;
  benefitPeriodStart?: string | null;
  /** Exclusive end of the monthly benefit window (ISO 8601). */
  benefitPeriodEnd?: string | null;
  /** @deprecated Use `benefitPeriodId`. */
  billingPeriodId: string | null;
  products: SubscriptionBenefitsProducts;
};

/**
 * Benefits state exposed to the UI.
 */
export type SubscriptionBenefitsState = SubscriptionBenefitsProducts & {
  billingPeriodId: string | null;
  benefitPeriodId?: string | null;
  benefitPeriodStart?: string | null;
  /** Exclusive end of the monthly benefit window (ISO 8601). */
  benefitPeriodEnd?: string | null;
};

export type StartSubscriptionRequest = {
  products: ProductType[];
  isTrialRequested: boolean;
  recurringInterval: RecurringInterval;
  successUrl?: string;
  cancelUrl?: string;
  useTestClock?: boolean;

  /**
   * Whether the user is eligible for a refund (e.g. EU/EEA withdrawal rights).
   *
   * When provided, this value is sent as-is and the geolocation check is
   * skipped. When omitted, the controller resolves it from geolocation.
   */
  isEligibleForRefund?: boolean;

  /**
   * Optional CAIP account ID of the rewards account to opt in alongside this
   * subscription. Required when the user wants to link rewards during
   * subscription creation.
   *
   * @example {
   *   rewardAccountId: 'eip155:1:0x1234567890123456789012345678901234567890',
   * }
   */
  rewardAccountId?: CaipAccountId;
};

export type StartSubscriptionResponse = {
  checkoutSessionUrl: string;
};

type StartCryptoSubscriptionRequestBase = {
  products: ProductType[];
  isTrialRequested: boolean;
  recurringInterval: RecurringInterval;
  billingCycles: number;
  chainId: Hex;
  payerAddress: Hex;
  /**
   * e.g. "USDC"
   */
  tokenSymbol: string;
  /**
   * Reject if authoritative trial eligibility changed since authorization.
   */
  assertTrialEligibility?: boolean;
  isSponsored?: boolean;
  useTestClock?: boolean;

  /**
   * Whether the user is eligible for a refund (e.g. EU/EEA withdrawal rights).
   *
   * When provided, this value is sent as-is and the geolocation check is
   * skipped. When omitted, the controller resolves it from geolocation.
   */
  isEligibleForRefund?: boolean;

  /**
   * Optional CAIP account ID of the rewards account to opt in alongside this
   * subscription. Required when the user wants to link rewards during
   * subscription creation.
   *
   * @example {
   *   rewardAccountId: 'eip155:1:0x1234567890123456789012345678901234567890',
   * }
   */
  rewardAccountId?: CaipAccountId;
};

/**
 * ERC-20 approval crypto subscription request (e.g. Shield).
 *
 * `cryptoAuthMethod` defaults to `CRYPTO_AUTH_METHODS.ERC20_APPROVAL` when
 * omitted.
 */
export type StartErc20CryptoSubscriptionRequest =
  StartCryptoSubscriptionRequestBase & {
    cryptoAuthMethod?: typeof CRYPTO_AUTH_METHODS.ERC20_APPROVAL;
    rawTransaction: Hex;
    delegationHash?: never;
  };

/**
 * Delegation-based crypto subscription request (e.g. Money Account Plus).
 */
export type StartDelegationCryptoSubscriptionRequest =
  StartCryptoSubscriptionRequestBase & {
    cryptoAuthMethod: typeof CRYPTO_AUTH_METHODS.DELEGATION;
    delegationHash: Hex;
    rawTransaction?: never;
  };

/**
 * Request to start a crypto subscription.
 *
 * Discriminated union of ERC-20 approval vs delegation. Provide
 * `rawTransaction` for ERC-20 approval (the default when `cryptoAuthMethod` is
 * omitted), or `delegationHash` with `cryptoAuthMethod: 'delegation'`.
 * Combining or omitting both is a type error, and is also rejected at runtime
 * by `startSubscriptionWithCrypto`.
 */
export type StartCryptoSubscriptionRequest =
  | StartErc20CryptoSubscriptionRequest
  | StartDelegationCryptoSubscriptionRequest;

/**
 * Response of `POST /subscriptions/crypto`.
 *
 * Unlike card checkout, a crypto start creates the subscription immediately,
 * so the Subscription API returns the created {@link Subscription} itself.
 */
export type StartCryptoSubscriptionResponse = Subscription;

/**
 * General response type for the subscription API requests
 * which doesn't require any specific response data.
 */
export type SubscriptionApiGeneralResponse = {
  /**
   * Whether the request was successful.
   */
  success: boolean;
  /**
   * The message of the response.
   */
  message?: string;
};

type CancelSubscriptionRequestBase = {
  subscriptionId: string;
  /** Stable reason code for the cancellation. */
  cancellationReason?: CancellationReasonCode;
  /** Optional free-text feedback for the cancellation. */
  cancellationFeedback?: string;
};

/**
 * Cancels a subscription, now or at the end of the current period.
 */
export type StandardCancelSubscriptionRequest =
  CancelSubscriptionRequestBase & {
    /** Whether to cancel at the end of the current period. */
    cancelAtPeriodEnd?: boolean;
    requestRefund?: false;
    expectedRefundAmount?: never;
  };

/**
 * Withdraws from a subscription: cancels now and requests a refund of the
 * first paid invoice. A withdrawal always cancels immediately, so
 * `cancelAtPeriodEnd` cannot be `true`.
 */
export type WithdrawSubscriptionRequest = CancelSubscriptionRequestBase & {
  cancelAtPeriodEnd?: false;
  requestRefund: true;
  /**
   * Refund amount the user saw in the eligibility preview, in the smallest
   * currency unit. The API rejects the request when the amount changed.
   */
  expectedRefundAmount?: number;
};

export type CancelSubscriptionRequest =
  | StandardCancelSubscriptionRequest
  | WithdrawSubscriptionRequest;

export type AuthUtils = {
  getAccessToken: () => Promise<string>;
};

export type ProductPrice = {
  interval: RecurringInterval;
  unitAmount: number; // amount in the smallest unit of the currency, e.g., cents
  unitDecimals: number; // number of decimals for the smallest unit of the currency
  /** only usd for now */
  currency: Currency;
  trialPeriodDays: number;
  /** min billing cycles for approval */
  minBillingCycles: number;
  /** min billing cycles for account balance check */
  minBillingCyclesForBalance: number;
};

export type ProductPricing = {
  name: ProductType;
  prices: ProductPrice[];
};

type TokenPaymentInfoBase = {
  symbol: string;
  address: Hex;
  decimals: number;
  /**
   * example: {
      usd: '1.0',
    },
   */
  conversionRate?: {
    usd: string;
  };
  /**
   * Source tokens that can be converted into this settlement token.
   */
  sources?: TokenPaymentInfo[];
};

/**
 * Named vault a vault-share settlement token belongs to, e.g. `base` or
 * `premium`. Distinguishes which vault to withdraw from.
 *
 * Deliberately a plain `string` rather than a union: the set of vaults is
 * server-driven and grows without a client release, so narrowing it here would
 * make the pricing response fail validation the first time the API adds a
 * vault. Compare against `VAULT_NAMES` instead of raw literals, and always
 * handle the unknown case.
 */
export type VaultName = string;

/**
 * The vault names known at the time of writing. Not exhaustive — see
 * {@link VaultName}.
 */
export const VAULT_NAMES = {
  base: 'base',
  premium: 'premium',
} as const;

/**
 * Spot (non-vault) settlement token. Priced via `conversionRate` when provided.
 * Neither `accountantAddress` nor `vault` is present on this variant.
 */
export type SpotTokenPaymentInfo = TokenPaymentInfoBase;

/**
 * Yield-bearing vault share priced via an accountant rate.
 */
export type VaultTokenPaymentInfo = TokenPaymentInfoBase & {
  /**
   * Veda accountant address used to value this vault share. Every vault has
   * its own accountant, so this is present on every vault-share token — which
   * is what makes it the discriminant for this variant.
   */
  accountantAddress: Hex;
  /**
   * Named vault this token is a share of. Sent only for vault-share tokens.
   */
  vault?: VaultName;
};

/**
 * A settlement token in a pricing chain. Discriminated by the presence of
 * `accountantAddress`: vault shares carry it (and may carry `vault`), spot
 * tokens carry neither.
 *
 * The API previously sent an explicit `isVaultShare` boolean. It no longer
 * does, so do not reintroduce a dependency on it — use
 * {@link isVaultShareToken}.
 */
export type TokenPaymentInfo = SpotTokenPaymentInfo | VaultTokenPaymentInfo;

/**
 * Whether a settlement token is a yield-bearing vault share, which must be
 * valued through its accountant rate rather than at face value.
 *
 * @param token - The settlement token to check.
 * @returns True if the token is a vault share.
 */
export function isVaultShareToken(
  token: TokenPaymentInfo,
): token is VaultTokenPaymentInfo {
  return (token as VaultTokenPaymentInfo).accountantAddress !== undefined;
}

export type ChainPaymentInfo = {
  chainId: Hex;
  paymentAddress: Hex;
  /**
   * Delegate address clients authorize when using the delegation auth method.
   */
  delegateAddress?: Hex;
  tokens: TokenPaymentInfo[];
  /**
   * Whether the chain supports sponsorship for the trialed subscription approval transaction.
   * This is used to determine if the user can be sponsored for the gas fees for the trialed subscription approval transaction.
   */
  isSponsorshipSupported?: boolean;
};

export type PricingCardPaymentMethod = {
  type: Extract<PaymentType, 'card'>;
  /**
   * Products that support this payment method.
   */
  products?: ProductType[];
};

export type PricingCryptoPaymentMethod = {
  type: Extract<PaymentType, 'crypto'>;
  /**
   * Crypto authorization method. Omitted together with `products` on persisted
   * pre-multi-product pricing rows; those rows are treated as Shield + `erc20_approval`.
   * If `products` is set, this field must be explicit.
   */
  cryptoAuthMethod?: CryptoAuthMethod;
  /**
   * Products that support this payment method. Omitted together with
   * `cryptoAuthMethod` on persisted pre-multi-product pricing rows (treated as Shield).
   * If present, must be non-empty and paired with an explicit `cryptoAuthMethod`.
   */
  products?: ProductType[];
  chains?: ChainPaymentInfo[];
};

/**
 * A pricing payment-method row. Discriminated by `type`: card rows have no
 * crypto fields; crypto rows may include `cryptoAuthMethod` and `chains`.
 */
export type PricingPaymentMethod =
  | PricingCardPaymentMethod
  | PricingCryptoPaymentMethod;

export type PricingResponse = {
  products: ProductPricing[];
  paymentMethods: PricingPaymentMethod[];
};

export type GetCryptoApproveTransactionRequest = {
  /**
   * payment chain ID
   */
  chainId: Hex;
  /**
   * Payment token address
   */
  paymentTokenAddress: Hex;
  productType: ProductType;
  interval: RecurringInterval;
};

export type GetCryptoApproveTransactionResponse = {
  /**
   * The amount to approve
   * e.g: "100000000"
   */
  approveAmount: string;
  /**
   * The contract address (spender)
   */
  paymentAddress: Hex;
  /**
   * The payment token address
   */
  paymentTokenAddress: Hex;
  chainId: Hex;
};

/**
 * Request to submit a Shield ERC-20 crypto approval transaction.
 */
export type SubmitSubscriptionCryptoApprovalRequest = {
  /**
   * The subscription product. Typed as `typeof PRODUCT_TYPES.SHIELD` only at
   * the moment (future might support more product).
   */
  productType: typeof PRODUCT_TYPES.SHIELD;
  /**
   * The transaction metadata. Must have type
   * `TransactionType.shieldSubscriptionApprove`.
   */
  txMeta: TransactionMeta;
  /**
   * Whether the transaction is sponsored.
   */
  isSponsored?: boolean;
  /**
   * The account ID of the reward subscription to link.
   */
  rewardAccountId?: CaipAccountId;
};

export const COHORT_NAMES = {
  POST_TX: 'post_tx',
  WALLET_HOME: 'wallet_home',
} as const;

export type CohortName = (typeof COHORT_NAMES)[keyof typeof COHORT_NAMES];

export const BALANCE_CATEGORIES = {
  RANGE_0_99: '0-99',
  RANGE_100_999: '100-999',
  RANGE_1K_9_9K: '1k-9.9k',
  RANGE_10K_99_9K: '10k-99.9k',
  RANGE_100K_999_9K: '100k-999.9k',
  RANGE_1M_PLUS: '1M+',
} as const;

export type BalanceCategory =
  (typeof BALANCE_CATEGORIES)[keyof typeof BALANCE_CATEGORIES];

export type Cohort = {
  cohort: string;
  eligibilityRate: number; // 0-1 probability of being assigned to this cohort
  priority: number; // lower number = higher priority
  eligible: boolean;
};

export type SubscriptionEligibility = {
  product: ProductType;
  canSubscribe: boolean;
  canViewEntryModal: boolean;
  modalType?: ModalType;
  cohorts: Cohort[];
  assignedCohort: string | null;
  hasAssignedCohortExpired: boolean;
};

export const SubscriptionUserEvent = {
  ShieldEntryModalViewed: 'shield_entry_modal_viewed',
  ShieldCohortAssigned: 'shield_cohort_assigned',
} as const;

export type SubscriptionUserEventType =
  (typeof SubscriptionUserEvent)[keyof typeof SubscriptionUserEvent];

export type SubmitUserEventRequest = {
  event: SubscriptionUserEventType;
  cohort?: string;
};

export type AssignCohortRequest = {
  cohort: string;
};

export type GetSubscriptionsEligibilitiesRequest = {
  balanceCategory?: BalanceCategory;
};

/**
 * Request object for submitting sponsorship intents.
 */
export type SubmitSponsorshipIntentsRequest = {
  chainId: Hex;
  address: Hex;
  products: ProductType[];
  paymentTokenSymbol: string;
  recurringInterval: RecurringInterval;
  billingCycles: number;
};

export type SubmitSponsorshipIntentsMethodParams = Pick<
  SubmitSponsorshipIntentsRequest,
  'chainId' | 'address' | 'products'
>;

export type ISubscriptionService = {
  getSubscriptions(): Promise<GetSubscriptionsResponse>;
  getBenefits(): Promise<SubscriptionBenefitsResponse>;
  getRefundEligibility(
    request: GetRefundEligibilityRequest,
  ): Promise<RefundEligibilityResponse>;
  getSubscriptionRefund(
    request: GetSubscriptionRefundRequest,
  ): Promise<SubscriptionRefund>;
  cancelSubscription(request: CancelSubscriptionRequest): Promise<Subscription>;
  unCancelSubscription(request: {
    subscriptionId: string;
  }): Promise<Subscription>;
  /**
   * Starts a card-paid subscription checkout session for the requested products
   * (e.g. Shield or Money Account Plus).
   *
   * @param request - The start subscription request.
   * @returns The checkout session response.
   */
  startSubscriptionWithCard(
    request: StartSubscriptionRequest,
  ): Promise<StartSubscriptionResponse>;
  getBillingPortalUrl(): Promise<BillingPortalResponse>;
  getPricing(): Promise<PricingResponse>;
  startSubscriptionWithCrypto(
    request: StartCryptoSubscriptionRequest,
  ): Promise<StartCryptoSubscriptionResponse>;
  updatePaymentMethodCard(
    request: UpdatePaymentMethodCardRequest,
  ): Promise<UpdatePaymentMethodCardResponse>;
  updatePaymentMethodCrypto(
    request: UpdatePaymentMethodCryptoRequest,
  ): Promise<void>;
  replacePaymentMethod(
    request: ReplacePaymentMethodRequest,
  ): Promise<ReplacePaymentMethodResponse>;
  payLastInvoice(request: { subscriptionId: string }): Promise<Subscription>;
  verifyPaymentMethod(request: {
    subscriptionId: string;
  }): Promise<Subscription>;
  getSubscriptionsEligibilities(
    request?: GetSubscriptionsEligibilitiesRequest,
  ): Promise<SubscriptionEligibility[]>;
  submitUserEvent(request: SubmitUserEventRequest): Promise<void>;
  assignUserToCohort(request: AssignCohortRequest): Promise<void>;

  /**
   * Link rewards to a subscription.
   */
  linkRewards(
    request: LinkRewardsRequest,
  ): Promise<SubscriptionApiGeneralResponse>;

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
   */
  submitSponsorshipIntents(
    request: SubmitSponsorshipIntentsRequest,
  ): Promise<void>;
};

export type UpdatePaymentMethodOpts =
  | ({
      paymentType: Extract<PaymentType, 'card'>;
    } & UpdatePaymentMethodCardRequest)
  | ({
      paymentType: Extract<PaymentType, 'crypto'>;
    } & UpdatePaymentMethodCryptoRequest);

export type UpdatePaymentMethodCardRequest = {
  /**
   * Subscription ID
   */
  subscriptionId: string;

  /**
   * Recurring interval
   */
  recurringInterval: RecurringInterval;
  successUrl?: string;
  cancelUrl?: string;
};

export type UpdatePaymentMethodCardResponse = {
  redirectUrl: string;
};

type UpdatePaymentMethodCryptoRequestBase = {
  subscriptionId: string;
  chainId: Hex;
  payerAddress: Hex;
  tokenSymbol: string;
  recurringInterval: RecurringInterval;
  billingCycles: number;
};

/**
 * ERC-20 approval crypto payment-method update request.
 *
 * Omitting `rawTransaction` retries the charge after a balance top-up through
 * a route the Subscription API has deprecated. Use
 * `SubscriptionController:retryCryptoCharge` to retry instead.
 */
export type UpdateErc20PaymentMethodCryptoRequest =
  UpdatePaymentMethodCryptoRequestBase & {
    cryptoAuthMethod?: typeof CRYPTO_AUTH_METHODS.ERC20_APPROVAL;
    /**
     * The raw transaction to pay for the subscription.
     */
    rawTransaction?: Hex;
    delegationHash?: never;
  };

/**
 * Delegation crypto payment-method update request used to rotate an active
 * subscription to a replacement delegation.
 */
export type UpdateDelegationPaymentMethodCryptoRequest =
  UpdatePaymentMethodCryptoRequestBase & {
    cryptoAuthMethod: typeof CRYPTO_AUTH_METHODS.DELEGATION;
    delegationHash: Hex;
    rawTransaction?: never;
  };

/**
 * Request to update a subscription's crypto payment method.
 *
 * Provide `rawTransaction` for the existing ERC-20 approval path, or provide
 * `cryptoAuthMethod: 'delegation'` and `delegationHash` to rotate a delegation.
 */
export type UpdatePaymentMethodCryptoRequest =
  | UpdateErc20PaymentMethodCryptoRequest
  | UpdateDelegationPaymentMethodCryptoRequest;

type ReplaceCryptoPaymentMethodBase = {
  chainId: Hex;
  payerAddress: Hex;
  tokenSymbol: string;
  recurringInterval?: RecurringInterval;
};

/**
 * ERC-20 approval payload of `POST /subscriptions/:id/payment-method`.
 */
export type ReplaceErc20PaymentMethod = ReplaceCryptoPaymentMethodBase & {
  authMethod: typeof CRYPTO_AUTH_METHODS.ERC20_APPROVAL;
  rawTransaction: Hex;
  billingCycles: number;
  delegationHash?: never;
};

/**
 * Delegation payload of `POST /subscriptions/:id/payment-method`.
 */
export type ReplaceDelegationPaymentMethod = ReplaceCryptoPaymentMethodBase & {
  authMethod: typeof CRYPTO_AUTH_METHODS.DELEGATION;
  delegationHash: Hex;
  rawTransaction?: never;
};

/**
 * Request of `POST /subscriptions/:id/payment-method`. Crypto only. Use
 * `updatePaymentMethod` for card.
 */
export type ReplacePaymentMethodRequest = {
  subscriptionId: string;
  type: Extract<PaymentType, 'crypto'>;
  crypto: ReplaceErc20PaymentMethod | ReplaceDelegationPaymentMethod;
};

export type ReplacePaymentMethodResponse = Subscription;

export type BillingPortalResponse = {
  url: string;
};

/**
 * The cached result of last selected payment methods for the user.
 * These details are being cached to be used internally to track the last selected payment method for the user. (e.g. for crypto subscriptions)
 */
export type CachedLastSelectedPaymentMethod = {
  type: PaymentType;
  paymentTokenAddress?: Hex;
  paymentTokenSymbol?: string;
  plan: RecurringInterval;
  useTestClock?: boolean;
  /**
   * Crypto authorization method. Omitted on persisted cache entries written
   * before this field existed; treat as `erc20_approval` when missing.
   */
  cryptoAuthMethod?: CryptoAuthMethod;
};

/**
 * Request to cache the last selected payment method for a product.
 */
export type CacheLastSelectedPaymentMethodRequest = {
  /**
   * The product to cache the payment method for.
   */
  product: ProductType;
  /**
   * The payment method to cache.
   */
  paymentMethod: CachedLastSelectedPaymentMethod;
};

/**
 * Request object for linking rewards to a subscription.
 */
export type LinkRewardsRequest = {
  /**
   * The ID of the reward subscription to be linked to the subscription.
   *
   * @example {
   *   rewardAccountId: 'eip155:1:0x1234567890123456789012345678901234567890',
   * }
   */
  rewardAccountId: CaipAccountId;
};
