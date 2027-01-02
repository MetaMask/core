import {
  array,
  boolean,
  coerce,
  enums,
  is,
  lazy,
  never,
  nullable,
  number,
  object,
  optional,
  string,
  type,
  union,
} from '@metamask/superstruct';
import type { Struct } from '@metamask/superstruct';
import { StrictHexStruct } from '@metamask/utils';

import { REFUND_INELIGIBLE_REASONS, REFUND_STATUSES } from './constants.js';
import {
  CANCEL_TYPES,
  CRYPTO_AUTH_METHODS,
  INVOICE_PAYMENT_STATUSES,
  PAYMENT_TYPES,
  PRODUCT_TYPES,
  RECURRING_INTERVALS,
  MoneyAccountFeature,
  ShieldFeature,
  SUBSCRIPTION_STATUSES,
} from './types.js';
import type { TokenPaymentInfo } from './types.js';

const ProductTypeStruct = enums(Object.values(PRODUCT_TYPES));
const CryptoAuthMethodStruct = enums(Object.values(CRYPTO_AUTH_METHODS));
const ShieldEntitlementsStruct = type({
  [ShieldFeature.ShieldClaim]: boolean(),
  [ShieldFeature.PrioritySupport]: boolean(),
});
const MoneyAccountEntitlementsStruct = type({
  [MoneyAccountFeature.SwapFeeWaiver]: boolean(),
  [MoneyAccountFeature.PerpsFeeWaiver]: boolean(),
  [MoneyAccountFeature.PredictFreeTx]: boolean(),
  [MoneyAccountFeature.PremiumApy]: boolean(),
});
const ProductEntitlementsStruct = type({
  [PRODUCT_TYPES.SHIELD]: optional(
    type({
      entitlements: ShieldEntitlementsStruct,
    }),
  ),
  [PRODUCT_TYPES.MONEY_ACCOUNT_PLUS]: optional(
    type({
      plan: string(),
      entitlements: MoneyAccountEntitlementsStruct,
    }),
  ),
});
const RecurringIntervalStruct = enums(Object.values(RECURRING_INTERVALS));
const SubscriptionStatusStruct = enums(Object.values(SUBSCRIPTION_STATUSES));
const InvoicePaymentStatusStruct = enums(
  Object.values(INVOICE_PAYMENT_STATUSES),
);
const CancelTypeStruct = enums(Object.values(CANCEL_TYPES));
const CryptoPaymentMethodErrorStruct = string();
const CryptoPaymentErrorStruct = string();

const ProductStruct = type({
  name: ProductTypeStruct,
  currency: string(),
  unitAmount: number(),
  unitDecimals: number(),
});

const SubscriptionCardPaymentMethodStruct = type({
  type: enums([PAYMENT_TYPES.byCard]),
  card: type({
    brand: string(),
    displayBrand: optional(string()),
    last4: string(),
  }),
});

const SubscriptionCryptoPaymentMethodStruct = type({
  type: enums([PAYMENT_TYPES.byCrypto]),
  crypto: type({
    payerAddress: StrictHexStruct,
    chainId: StrictHexStruct,
    tokenSymbol: string(),
    error: optional(CryptoPaymentMethodErrorStruct),
  }),
});

const CompletePaymentMethodStruct = union([
  SubscriptionCardPaymentMethodStruct,
  SubscriptionCryptoPaymentMethodStruct,
]);
const paymentMethodType = { type: enums(Object.values(PAYMENT_TYPES)) };
const SubscriptionPaymentMethodStruct = coerce(
  union([CompletePaymentMethodStruct, object(paymentMethodType)]),
  type(paymentMethodType),
  (method) =>
    is(method, CompletePaymentMethodStruct) ? method : { type: method.type },
);

export const SubscriptionRefundStruct = type({
  id: string(),
  status: enums(Object.values(REFUND_STATUSES)),
  unitAmount: number(),
  unitDecimals: number(),
  currency: string(),
  requestedAt: string(),
  statusUpdatedAt: string(),
  deadline: string(),
  confirmationFileUrl: nullable(string()),
});

export const RefundEligibilityResponseStruct = type({
  eligible: boolean(),
  reason: nullable(enums(Object.values(REFUND_INELIGIBLE_REASONS))),
  unitAmount: nullable(number()),
  unitDecimals: number(),
  currency: nullable(string()),
  breakdown: type({
    paidUnitAmount: number(),
    deliveryFeeUnitAmount: number(),
  }),
  windowEndsAt: nullable(string()),
});

export const SubscriptionStruct = type({
  id: string(),
  products: array(ProductStruct),
  currentPeriodStart: string(),
  currentPeriodEnd: string(),
  cancelAtPeriodEnd: optional(boolean()),
  status: SubscriptionStatusStruct,
  interval: RecurringIntervalStruct,
  paymentMethod: SubscriptionPaymentMethodStruct,
  trialPeriodDays: optional(number()),
  trialStart: optional(string()),
  trialEnd: optional(string()),
  endDate: optional(string()),
  createdAt: optional(string()),
  canceledAt: optional(string()),
  cancelType: CancelTypeStruct,
  inactiveAt: optional(string()),
  isEligibleForSupport: boolean(),
  billingCycles: optional(number()),
  lastInvoice: optional(
    type({
      id: string(),
      status: InvoicePaymentStatusStruct,
      errorCode: optional(CryptoPaymentErrorStruct),
      updatedAt: optional(string()),
    }),
  ),
  refundRequestedAt: optional(string()),
});

export const GetSubscriptionsResponseStruct = type({
  customerId: optional(string()),
  subscriptions: array(SubscriptionStruct),
  trialedProducts: array(ProductTypeStruct),
  productEntitlements: optional(ProductEntitlementsStruct),
  lastSubscription: optional(SubscriptionStruct),
  rewardAccountId: optional(string()),
});

/**
 * Lifetime fee sums a metered benefit feature reports (Subscription API doc
 * 19). Optional for API version skew — the API marks both fields optional,
 * and older API versions omit them. See `LifetimeFeeFields` in types.ts.
 */
const LifetimeFeeFieldsStructProps = {
  lifetimeWaivedFeeMicroUsd: optional(number()),
  lifetimeOriginalFeeMicroUsd: optional(number()),
};

const SwapsBenefitUsageStruct = type({
  ...LifetimeFeeFieldsStructProps,
  feeBips: nullable(string()),
  capMicroUsd: optional(number()),
  consumedMicroUsd: optional(number()),
  remainingMicroUsd: nullable(number()),
  exhausted: boolean(),
});

const PerpsBenefitUsageStruct = type({
  ...LifetimeFeeFieldsStructProps,
  builderFeeBips: nullable(string()),
  capMicroUsd: optional(number()),
  consumedMicroUsd: optional(number()),
  remainingMicroUsd: nullable(number()),
  exhausted: boolean(),
});

const PredictBenefitUsageStruct = type({
  ...LifetimeFeeFieldsStructProps,
  builderCode: nullable(string()),
  capTxCount: optional(number()),
  consumedTxCount: optional(number()),
  remainingTxCount: nullable(number()),
  exhausted: boolean(),
});

export const SubscriptionBenefitsResponseStruct = type({
  eligible: boolean(),
  benefitPeriodId: optional(nullable(string())),
  benefitPeriodStart: optional(nullable(string())),
  benefitPeriodEnd: optional(nullable(string())),
  billingPeriodId: nullable(string()),
  products: type({
    swaps: SwapsBenefitUsageStruct,
    perps: PerpsBenefitUsageStruct,
    predict: PredictBenefitUsageStruct,
  }),
});

export const StartSubscriptionResponseStruct = type({
  checkoutSessionUrl: string(),
});

export const UpdatePaymentMethodCardResponseStruct = type({
  redirectUrl: string(),
});

export const BillingPortalResponseStruct = type({
  url: string(),
});

export const SubscriptionApiGeneralResponseStruct = type({
  success: boolean(),
  message: optional(string()),
});

const ProductPriceStruct = type({
  interval: RecurringIntervalStruct,
  unitAmount: number(),
  unitDecimals: number(),
  currency: enums(['usd']),
  trialPeriodDays: number(),
  minBillingCycles: number(),
  minBillingCyclesForBalance: number(),
});

const ProductPricingStruct = type({
  name: ProductTypeStruct,
  prices: array(ProductPriceStruct),
});

const TokenPaymentInfoConversionRateStruct = type({
  usd: string(),
});

/**
 * A settlement token, discriminated by the presence of `accountantAddress`.
 *
 * Both variants use `type` rather than `object` so that fields the API adds
 * later pass through instead of failing the whole union — an exact struct here
 * turns any additive pricing change into a hard `getPricing` failure. The
 * mutually exclusive fields are still pinned with `optional(never())` on the
 * spot variant, so a vault share cannot silently validate as a spot token and
 * get valued at face value.
 *
 * `type` infers an index signature rather than a concrete shape, so the
 * inferred struct type has to be widened through `unknown` before it can be
 * pinned to `TokenPaymentInfo`. The declared type is the contract; the runtime
 * checks above are what enforce it.
 */
const TokenPaymentInfoStruct: Struct<TokenPaymentInfo> = lazy(() =>
  union([
    type({
      symbol: string(),
      address: StrictHexStruct,
      decimals: number(),
      conversionRate: optional(TokenPaymentInfoConversionRateStruct),
      accountantAddress: StrictHexStruct,
      vault: optional(string()),
      sources: optional(array(TokenPaymentInfoStruct)),
    }),
    type({
      symbol: string(),
      address: StrictHexStruct,
      decimals: number(),
      conversionRate: optional(TokenPaymentInfoConversionRateStruct),
      accountantAddress: optional(never()),
      vault: optional(never()),
      sources: optional(array(TokenPaymentInfoStruct)),
    }),
  ]),
);

const ChainPaymentInfoStruct = type({
  chainId: StrictHexStruct,
  paymentAddress: StrictHexStruct,
  delegateAddress: optional(StrictHexStruct),
  tokens: array(TokenPaymentInfoStruct),
  isSponsorshipSupported: optional(boolean()),
});

/**
 * A pricing payment-method row, discriminated by `type`.
 *
 * `type` rather than `object` for the same reason as
 * {@link TokenPaymentInfoStruct}: new fields on a row must not fail the union.
 * The crypto-only fields stay pinned with `optional(never())` on the card
 * variant so a card row carrying `chains` is still rejected.
 */
const PricingPaymentMethodStruct = union([
  type({
    type: enums([PAYMENT_TYPES.byCard]),
    products: optional(array(ProductTypeStruct)),
    cryptoAuthMethod: optional(never()),
    chains: optional(never()),
  }),
  type({
    type: enums([PAYMENT_TYPES.byCrypto]),
    cryptoAuthMethod: optional(CryptoAuthMethodStruct),
    products: optional(array(ProductTypeStruct)),
    chains: optional(array(ChainPaymentInfoStruct)),
  }),
]);

export const PricingResponseStruct = type({
  products: array(ProductPricingStruct),
  paymentMethods: array(PricingPaymentMethodStruct),
});

const CohortStruct = type({
  cohort: string(),
  eligibilityRate: number(),
  priority: number(),
  eligible: boolean(),
});

export const SubscriptionEligibilityStruct = type({
  product: ProductTypeStruct,
  canSubscribe: optional(boolean()),
  canViewEntryModal: optional(boolean()),
  modalType: optional(enums(['A', 'B'])),
  cohorts: optional(array(CohortStruct)),
  assignedCohort: optional(nullable(string())),
  assignedAt: optional(string()),
  hasAssignedCohortExpired: optional(boolean()),
});

export const SubscriptionEligibilityArrayStruct = array(
  SubscriptionEligibilityStruct,
);
