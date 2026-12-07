import { BaseDataService } from '@metamask/base-data-service';
import type {
  CreateServicePolicyOptions,
  DataServiceCacheUpdatedEvent,
  DataServiceGranularCacheUpdatedEvent,
  DataServiceInvalidateQueriesAction,
} from '@metamask/base-data-service';
import { HttpError } from '@metamask/controller-utils';
import type { Messenger } from '@metamask/messenger';
import type { AuthenticationController } from '@metamask/profile-sync-controller';
import type { Infer } from '@metamask/superstruct';
import {
  any,
  array,
  boolean,
  nonempty,
  nullable,
  optional,
  string,
  type as looseObject,
} from '@metamask/superstruct';

import packageJson from '../package.json';
import type {
  RampsClientBuild,
  RampsClientIdentity,
} from './client-identity.js';
import { addRampsClientIdentityParams } from './client-identity.js';
import type { RampsServiceMethodActions } from './RampsService-method-action-types.js';

/**
 * Represents phone number information for a country.
 */
export type CountryPhone = {
  prefix: string;
  placeholder: string;
  template: string;
};

/**
 * Indicates whether a region supports buy and/or sell actions.
 */
export type SupportedActions = {
  /**
   * Whether buy actions are supported.
   */
  buy: boolean;
  /**
   * Whether sell actions are supported.
   */
  sell: boolean;
};

/**
 * Represents a state/province within a country.
 */
export type State = {
  /**
   * State identifier. Can be in path format (e.g., "/regions/us-ut") or ISO code format (e.g., "us-ut").
   */
  id?: string;
  /**
   * State name.
   */
  name?: string;
  /**
   * ISO state code (e.g., "UT", "NY").
   */
  stateId?: string;
  /**
   * Whether this state is supported for buy and/or sell ramp actions.
   */
  supported?: SupportedActions;
  /**
   * Whether this state is recommended.
   */
  recommended?: boolean;
};

/**
 * Represents a provider link.
 */
export type ProviderLink = {
  name: string;
  url: string;
};

/**
 * Represents provider logos.
 */
export type ProviderLogos = {
  light: string;
  dark: string;
  height: number;
  width: number;
};

/**
 * Browser type for provider buy features.
 */
export type ProviderBrowserType = 'APP_BROWSER' | 'IN_APP_OS_BROWSER' | null;

/**
 * Fiat amount limits for a provider and payment method.
 */
export type ProviderLimit = {
  minAmount: number;
  maxAmount: number;
  feeFixedRate: number;
  feeDynamicRate: number;
};

/**
 * Fiat buy limits keyed by lowercased fiat short code, then payment method id.
 */
export type ProviderFiatLimits = Record<string, Record<string, ProviderLimit>>;

/**
 * Provider limits exposed by the regions providers endpoint.
 */
export type ProviderLimits = {
  fiat?: ProviderFiatLimits;
};

/**
 * Represents a ramp provider.
 */
export type Provider = {
  id: string;
  name: string;
  /**
   * Provider classification from the v2 API: 'native' (first-party
   * integration, e.g. Transak Native) or 'aggregator' (third-party redirect).
   * May be absent on responses that predate the v2 type field.
   */
  type?: 'aggregator' | 'native';
  environmentType: string;
  description: string;
  hqAddress: string;
  links: ProviderLink[];
  logos: ProviderLogos;
  supportedCryptoCurrencies?: Record<string, boolean>;
  supportedFiatCurrencies?: Record<string, boolean>;
  supportedPaymentMethods?: Record<string, boolean>;
  limits?: ProviderLimits;
};

/**
 * Backend-defined ordering for providers.
 */
export type ProviderSortOrder = {
  sortBy: string;
  ids: string[];
};

/**
 * Response from the region providers API.
 */
export type ProvidersResponse = {
  providers: Provider[];
  sorted?: ProviderSortOrder[];
};

/**
 * Represents a payment method for funding a purchase.
 */
export type PaymentMethod = {
  /**
   * Canonical payment method ID (e.g., "/payments/debit-credit-card").
   */
  id: string;
  /**
   * Payment type identifier (e.g., "debit-credit-card", "bank-transfer").
   */
  paymentType: string;
  /**
   * User-facing name for the payment method.
   */
  name: string;
  /**
   * Score for sorting payment methods (higher is better).
   */
  score: number;
  /**
   * Icon identifier for the payment method.
   */
  icon: string;
  /**
   * Localized disclaimer text (optional).
   */
  disclaimer?: string;
  /**
   * Delay in minutes (e.g., [5, 10]).
   */
  delay?: number[];
  /**
   * Localized pending order description (optional).
   */
  pendingOrderDescription?: string;
  /**
   * Whether this payment method is a manual bank transfer.
   */
  isManualBankTransfer?: boolean;
};

/**
 * Response from the paymentMethods API.
 */
export type PaymentMethodsResponse = {
  /**
   * List of available payment methods.
   */
  payments: PaymentMethod[];
  /**
   * Recommended sorting for payment methods.
   */
  sort?: {
    ids: string[];
    sortBy: string;
  };
};

// === QUOTES TYPES ===

/**
 * Sort criteria for quotes.
 */
export type QuoteSortBy = 'price' | 'reliability';

/**
 * Represents crypto translation info for a quote.
 */
export type QuoteCryptoTranslation = {
  /**
   * The crypto currency ID.
   */
  id?: string;
  /**
   * The crypto symbol.
   */
  symbol?: string;
  /**
   * The chain ID.
   */
  chainId?: string;
};

/**
 * Widget information for executing a buy order.
 */
export type BuyWidget = {
  /**
   * The widget URL to open for the user to complete the purchase.
   */
  url: string;
  /**
   * The browser type to use for opening the widget.
   */
  browser?: ProviderBrowserType;
  /**
   * Order ID if already created.
   */
  orderId?: string | null;
  /**
   * Hosted-flow entry to fall back to when the provider turns the user away
   * inside an embedded checkout (e.g. Coinbase guest limits).
   */
  fallback?: BuyWidgetFallback;
};

/**
 * Alternate buy-widget entry for the same provider and quote, attached by the
 * quotes API when the primary flow is an embedded checkout that may reject the
 * user. Resolve it with `RampsController:getFallbackBuyWidgetData`.
 */
export type BuyWidgetFallback = {
  /**
   * Buy-widget request URL (same shape as `buyURL`) that yields the hosted flow.
   */
  url: string;
  /**
   * The browser type to use for opening the hosted flow.
   */
  browser: ProviderBrowserType;
};

/**
 * Represents an individual quote from a provider.
 */
export type Quote = {
  /**
   * The provider ID (e.g., "/providers/moonpay").
   */
  provider: string;
  /**
   * The quote details.
   */
  quote: {
    /**
     * The amount the user is paying (in fiat for buy, crypto for sell).
     */
    amountIn: number | string;
    /**
     * The amount the user will receive (in crypto for buy, fiat for sell).
     */
    amountOut: number | string;
    /**
     * The payment method used for this quote.
     */
    paymentMethod: string;
    /**
     * The fiat value of the output amount (for buy actions).
     */
    amountOutInFiat?: number;
    /**
     * Crypto translation info for display.
     */
    cryptoTranslation?: QuoteCryptoTranslation;
    /**
     * Total fees in the source currency.
     */
    totalFees?: number | string;
    /**
     * Network fees.
     */
    networkFee?: number | string;
    /**
     * Provider fees.
     */
    providerFee?: number | string;
    /**
     * Buy URL endpoint that returns the actual provider widget URL.
     *
     * This is a MetaMask-hosted endpoint that, when fetched, returns JSON with the provider's widget URL.
     *
     * @deprecated Use buyWidget instead - it's embedded in the quote response.
     */
    buyURL?: string;
    /**
     * Widget information embedded in the quote response.
     * Contains the widget URL, browser type, and optional pre-order tracking ID.
     */
    buyWidget?: BuyWidget;
  };
  /**
   * Metadata about the quote.
   */
  metadata?: {
    /**
     * Reliability score for the provider (0-100).
     */
    reliability?: number;
    /**
     * Tags for the quote.
     */
    tags?: {
      /**
       * Whether this is the best rate quote.
       */
      isBestRate?: boolean;
      /**
       * Whether this is the most reliable provider.
       */
      isMostReliable?: boolean;
    };
  };
};

/**
 * Represents an error from a provider when fetching quotes.
 */
export type QuoteError = {
  /**
   * The provider ID that failed.
   */
  provider: string;
  /**
   * Error message.
   */
  error?: string;
};

/**
 * Sort order information for quotes.
 */
export type QuoteSortOrder = {
  /**
   * The sort criteria.
   */
  sortBy: QuoteSortBy;
  /**
   * Provider IDs in sorted order.
   */
  ids: string[];
};

/**
 * Custom action for a provider (e.g., Apple Pay).
 */
export type QuoteCustomAction = {
  /**
   * Buy action details.
   */
  buy: {
    /**
     * Provider ID.
     */
    providerId: string;
  };
  /**
   * Payment method ID this action applies to.
   */
  paymentMethodId: string;
  /**
   * Supported payment method IDs.
   */
  supportedPaymentMethodIds: string[];
};

/**
 * Response from the quotes API.
 */
export type QuotesResponse = {
  /**
   * Successfully retrieved quotes.
   */
  success: Quote[];
  /**
   * Sort orders for the quotes.
   */
  sorted: QuoteSortOrder[];
  /**
   * Errors from providers that failed to return quotes.
   */
  error: QuoteError[];
  /**
   * Custom actions available from providers.
   */
  customActions: QuoteCustomAction[];
};

/**
 * Parameters for fetching quotes.
 */
export type GetQuotesParams = {
  /**
   * The region code (e.g., "us", "us-ca").
   */
  region: string;
  /**
   * Array of payment method IDs to get quotes for.
   */
  paymentMethods: string[];
  /**
   * The CAIP-19 asset ID (e.g., "eip155:1/erc20:0x...").
   */
  assetId: string;
  /**
   * The fiat currency code (e.g., "usd").
   */
  fiat: string;
  /**
   * The amount (in fiat for buy, crypto for sell).
   */
  amount: number;
  /**
   * The destination wallet address.
   */
  walletAddress: string;
  /**
   * Optional redirect URL after order completion.
   */
  redirectUrl?: string;
  /**
   * Optional provider IDs to filter quotes.
   */
  providers?: string[];
  /**
   * The ramp action type. Defaults to 'buy'.
   */
  action?: RampAction;
};

/**
 * Represents a country returned from the regions/countries API.
 */
export type Country = {
  /**
   * ISO-2 country code (e.g., "US", "GB").
   */
  isoCode: string;
  /**
   * Country identifier. Can be in path format (e.g., "/regions/us") or ISO code format.
   * If not provided, defaults to isoCode.
   */
  id?: string;
  /**
   * Country flag emoji or code.
   */
  flag: string;
  /**
   * Country name.
   */
  name: string;
  /**
   * Phone number information.
   */
  phone: CountryPhone;
  /**
   * Default currency code.
   */
  currency: string;
  /**
   * Whether this country is supported for buy and/or sell ramp actions.
   */
  supported: SupportedActions;
  /**
   * Whether this country is recommended.
   */
  recommended?: boolean;
  /**
   * Array of state objects.
   */
  states?: State[];
  /**
   * Default amount for ramps transactions.
   */
  defaultAmount?: number;
  /**
   * Quick amount options for ramps transactions.
   */
  quickAmounts?: number[];
};

/**
 * Represents a token returned from the regions/{region}/tokens API.
 */
export type RampsToken = {
  /**
   * The asset identifier in CAIP-19 format (e.g., "eip155:1/erc20:0x...").
   */
  assetId: string;
  /**
   * The chain identifier in CAIP-2 format (e.g., "eip155:1").
   */
  chainId: string;
  /**
   * Token name (e.g., "USD Coin").
   */
  name: string;
  /**
   * Token symbol (e.g., "USDC").
   */
  symbol: string;
  /**
   * Number of decimals for the token.
   */
  decimals: number;
  /**
   * URL to the token icon.
   */
  iconUrl: string;
  /**
   * Whether this token is supported.
   */
  tokenSupported: boolean;
};

/**
 * Response from the regions/{region}/tokens API.
 */
export type TokensResponse = {
  /**
   * Top/popular tokens for the region.
   */
  topTokens: RampsToken[];
  /**
   * All available tokens for the region.
   */
  allTokens: RampsToken[];
};

// === ORDER TYPES ===

/**
 * Possible statuses for a ramps order.
 */
export enum RampsOrderStatus {
  Unknown = 'UNKNOWN',
  Precreated = 'PRECREATED',
  Created = 'CREATED',
  Pending = 'PENDING',
  Failed = 'FAILED',
  Completed = 'COMPLETED',
  Cancelled = 'CANCELLED',
  IdExpired = 'ID_EXPIRED',
}

/**
 * Network information associated with an order.
 */
export type RampsOrderNetwork = {
  name: string;
  chainId: string;
};

/**
 * Crypto currency information associated with an order.
 */
export type RampsOrderCryptoCurrency = {
  assetId?: string;
  name?: string;
  chainId?: string;
  decimals?: number;
  iconUrl?: string;
  symbol: string;
};

/**
 * Payment method information associated with an order.
 */
export type RampsOrderPaymentMethod = {
  id: string;
  name?: string;
  shortName?: string;
  duration?: string;
  icon?: string;
  isManualBankTransfer?: boolean;
};

/**
 * Bank transfer instruction fields attached to an order by providers
 * that require manual payment (e.g. SEPA, wire transfer).
 */
export type OrderPaymentDetail = {
  fiatCurrency: string;
  paymentMethod: string;
  fields: { name: string; id: string; value: string }[];
};

/**
 * Fiat currency information associated with an order.
 */
export type RampsOrderFiatCurrency = {
  id?: string;
  symbol: string;
  name?: string;
  decimals?: number;
  denomSymbol?: string;
};

/**
 * A unified order type returned from the V2 API.
 * The V2 endpoint normalizes all provider responses into this shape.
 */
export type RampsOrder = {
  id?: string;
  isOnlyLink: boolean;
  provider?: Provider;
  success: boolean;
  cryptoAmount: string | number;
  fiatAmount: number;
  cryptoCurrency?: RampsOrderCryptoCurrency;
  fiatCurrency?: RampsOrderFiatCurrency;
  providerOrderId: string;
  providerOrderLink: string;
  createdAt: number;
  paymentMethod?: RampsOrderPaymentMethod;
  totalFeesFiat: number;
  txHash: string;
  walletAddress: string;
  status: RampsOrderStatus;
  network: RampsOrderNetwork;
  canBeUpdated: boolean;
  idHasExpired: boolean;
  idExpirationDate?: number;
  excludeFromPurchases: boolean;
  timeDescriptionPending: string;
  fiatAmountInUsd?: number;
  feesInUsd?: number;
  region?: string;
  orderType: string;
  exchangeRate?: number;
  pollingSecondsMinimum?: number;
  statusDescription?: string;
  partnerFees?: number;
  networkFees?: number;
  paymentDetails?: OrderPaymentDetail[];
  /**
   * Last-updated timestamp used by User Storage order sync for LWW conflict
   * resolution. Set locally by {@link RampsController}; not returned by the V2
   * ramps API.
   */
  lastUpdatedAt?: number;
};

/**
 * The SDK version to send with API requests. (backwards-compatibility)
 */
export const RAMPS_SDK_VERSION = '2.1.6';

/**
 * The type of ramp action: 'buy' or 'sell'.
 */
export type RampAction = 'buy' | 'sell';

// === GENERAL ===

/**
 * The name of the {@link RampsService}, used to namespace the
 * service's actions and events.
 */
export const serviceName = 'RampsService';

/**
 * The environment to use for API requests.
 */
export enum RampsEnvironment {
  Production = 'production',
  Staging = 'staging',
  Development = 'development',
  Local = 'local',
}

/**
 * The type of ramps API service.
 * Determines which base URL to use (cache vs standard).
 */
export enum RampsApiService {
  Regions = 'regions',
  Orders = 'orders',
}

// === MESSENGER ===

const MESSENGER_EXPOSED_METHODS = [
  'getDefaultRedirectCallbackUrl',
  'getGeolocation',
  'getCountries',
  'getTokens',
  'getProviders',
  'getPaymentMethods',
  'getQuotes',
  'getBuyWidgetUrl',
  'getOrder',
  'getOrderFromCallback',
] as const;

/**
 * Invalidates cached queries in the service. See
 * {@link BaseDataService.invalidateQueries}.
 */
export type RampsServiceInvalidateQueriesAction =
  DataServiceInvalidateQueriesAction<typeof serviceName>;

/**
 * Actions that {@link RampsService} exposes to other consumers.
 */
export type RampsServiceActions =
  | RampsServiceMethodActions
  | RampsServiceInvalidateQueriesAction;

/**
 * Actions from other messengers that {@link RampsService} calls.
 */
type AllowedActions =
  AuthenticationController.AuthenticationControllerGetBearerTokenAction;

/**
 * Published when the service's cache is updated.
 */
export type RampsServiceCacheUpdatedEvent = DataServiceCacheUpdatedEvent<
  typeof serviceName
>;

/**
 * Published when a specific cache entry of the service is updated.
 */
export type RampsServiceGranularCacheUpdatedEvent =
  DataServiceGranularCacheUpdatedEvent<typeof serviceName>;

/**
 * Events that {@link RampsService} exposes to other consumers.
 */
export type RampsServiceEvents =
  | RampsServiceCacheUpdatedEvent
  | RampsServiceGranularCacheUpdatedEvent;

/**
 * Events from other messengers that {@link RampsService} subscribes to.
 */
type AllowedEvents = never;

/**
 * The messenger which is restricted to actions and events accessed by
 * {@link RampsService}.
 */
export type RampsServiceMessenger = Messenger<
  typeof serviceName,
  RampsServiceActions | AllowedActions,
  RampsServiceEvents | AllowedEvents
>;

// === API RESPONSE SCHEMAS ===

// The structs only check the parts of each response that the service relies on.
// Unknown properties are kept as is.

const GeolocationStruct = nonempty(string());

const CountriesResponseStruct = array(
  looseObject({
    supported: looseObject({
      buy: optional(boolean()),
      sell: optional(boolean()),
    }),
    states: optional(nullable(array(any()))),
  }),
);
type CountriesResponseBody = Infer<typeof CountriesResponseStruct>;

const TokensResponseStruct = looseObject({
  topTokens: array(any()),
  allTokens: array(any()),
});
type TokensResponseBody = Infer<typeof TokensResponseStruct>;

const ProvidersResponseStruct = looseObject({
  providers: array(any()),
  sorted: array(any()),
});
type ProvidersResponseBody = Infer<typeof ProvidersResponseStruct>;

const PaymentMethodsResponseStruct = looseObject({ payments: array(any()) });
type PaymentMethodsResponseBody = Infer<typeof PaymentMethodsResponseStruct>;

const QuotesResponseStruct = looseObject({
  success: array(any()),
  sorted: array(any()),
  error: array(any()),
  customActions: array(any()),
});
type QuotesResponseBody = Infer<typeof QuotesResponseStruct>;

const BuyWidgetResponseStruct = looseObject({ url: nonempty(string()) });
type BuyWidgetResponseBody = Infer<typeof BuyWidgetResponseStruct>;

const OrderResponseStruct = looseObject({});
type OrderResponseBody = Infer<typeof OrderResponseStruct>;

const OrderCallbackResponseStruct = looseObject({ id: optional(string()) });
type OrderCallbackResponseBody = Infer<typeof OrderCallbackResponseStruct>;

// === SERVICE DEFINITION ===

/**
 * Gets the base URL for API requests based on the environment and service type.
 * The Regions service uses a cache hostname in production and staging only;
 * development serves regions from the same `on-ramp.dev-api` host (no `-cache`).
 *
 * @param environment - The environment to use.
 * @param service - The API service type (determines if cache URL is used).
 * @returns The base URL for API requests.
 */
function getBaseUrl(
  environment: RampsEnvironment,
  service: RampsApiService,
): string {
  const cache =
    service === RampsApiService.Regions &&
    environment !== RampsEnvironment.Development
      ? '-cache'
      : '';

  switch (environment) {
    case RampsEnvironment.Production:
      return `https://on-ramp${cache}.api.cx.metamask.io`;
    case RampsEnvironment.Staging:
      return `https://on-ramp${cache}.uat-api.cx.metamask.io`;
    case RampsEnvironment.Development:
      return `https://on-ramp${cache}.dev-api.cx.metamask.io`;
    case RampsEnvironment.Local:
      return 'http://localhost:3000';
    default:
      throw new Error(`Invalid environment: ${String(environment)}`);
  }
}

/**
 * The path served by the ramps content host that redirects back into the
 * client once a non-native provider's widget flow completes.
 */
const FAKE_CALLBACK_PATH = '/regions/fake-callback';

/**
 * Derives the default redirect ("fake callback") URL for the widened Headless
 * Buy quote fetch from the ramps environment.
 *
 * The quotes API only embeds a `buyURL`/`buyWidget` (the WebView page a
 * non-native provider needs) when a `redirectUrl` is present, so the widened
 * aggregator path supplies this default when the caller omits one. Production
 * and staging serve the callback from the `on-ramp-content` CDN hosts;
 * development has no `on-ramp-content.dev-api` deployment, so it uses the
 * `on-ramp.dev-api` host (which serves `/regions/fake-callback` and returns
 * 200). This intentionally does not reuse {@link getBaseUrl}, whose Regions
 * host is `on-ramp{-cache}`, not `on-ramp-content`.
 *
 * This is the canonical environment-to-callback map for the whole package.
 * Prefer the `RampsService:getDefaultRedirectCallbackUrl` messenger action at
 * runtime so the value always follows the environment the service is actually
 * configured with. Call this function directly only where a synchronous,
 * messenger-free value is needed (for example client UI that matches the
 * callback URL in a WebView), and pass the same environment the service was
 * constructed with.
 *
 * @param environment - The environment to derive the callback URL for.
 * @returns The default redirect callback URL for that environment.
 */
export function getDefaultRedirectCallbackUrl(
  environment: RampsEnvironment,
): string {
  switch (environment) {
    case RampsEnvironment.Production:
      return `https://on-ramp-content.api.cx.metamask.io${FAKE_CALLBACK_PATH}`;
    case RampsEnvironment.Staging:
      return `https://on-ramp-content.uat-api.cx.metamask.io${FAKE_CALLBACK_PATH}`;
    case RampsEnvironment.Development:
      return `https://on-ramp.dev-api.cx.metamask.io${FAKE_CALLBACK_PATH}`;
    case RampsEnvironment.Local:
      return `http://localhost:3000${FAKE_CALLBACK_PATH}`;
    default:
      throw new Error(`Invalid environment: ${String(environment)}`);
  }
}

/**
 * Constructs an API path with a version prefix.
 *
 * @param path - The API endpoint path.
 * @param version - The API version prefix. Defaults to 'v2'.
 * @returns The versioned API path.
 */
function getApiPath(path: string, version: string = 'v2'): string {
  return `${version}/${path}`;
}

/**
 * This service object is responsible for interacting with the Ramps API.
 *
 * @example
 *
 * ``` ts
 * import { Messenger } from '@metamask/messenger';
 * import type {
 *   RampsServiceActions,
 *   RampsServiceEvents,
 * } from '@metamask/ramps-controller';
 *
 * const rootMessenger = new Messenger<
 *   'Root',
 *   RampsServiceActions
 *   RampsServiceEvents
 * >({ namespace: 'Root' });
 * const rampsServiceMessenger = new Messenger<
 *   'RampsService',
 *   RampsServiceActions,
 *   RampsServiceEvents,
 *   typeof rootMessenger,
 * >({
 *   namespace: 'RampsService',
 *   parent: rootMessenger,
 * });
 * // Instantiate the service to register its actions on the messenger
 * new RampsService({
 *   messenger: rampsServiceMessenger,
 *   environment: RampsEnvironment.Production,
 *   context: 'mobile-ios',
 *   fetch,
 * });
 *
 * // Later...
 * // Get the user's geolocation
 * const geolocation = await rootMessenger.call(
 *   'RampsService:getGeolocation',
 * );
 * // ... Do something with the geolocation ...
 * ```
 */
export class RampsService extends BaseDataService<
  typeof serviceName,
  RampsServiceMessenger
> {
  /**
   * A function that can be used to make an HTTP request.
   */
  readonly #fetch: typeof fetch;

  /**
   * The environment used for API requests.
   */
  readonly #environment: RampsEnvironment;

  /**
   * The context for API requests (e.g., 'mobile-ios', 'mobile-android').
   */
  readonly #context: string;

  /**
   * Optional base URL override for local development.
   */
  readonly #baseUrlOverride?: string;

  readonly #clientIdentity: RampsClientIdentity;

  /**
   * Constructs a new RampsService object.
   *
   * @param args - The constructor arguments.
   * @param args.messenger - The messenger suited for this service.
   * @param args.environment - The environment to use for API requests.
   * @param args.context - The context for API requests (e.g., 'mobile-ios', 'mobile-android').
   * @param args.fetch - A function that can be used to make an HTTP request. If
   * your JavaScript environment supports `fetch` natively, you'll probably want
   * to pass that; otherwise you can pass an equivalent (such as `fetch` via
   * `node-fetch`).
   * @param args.policyOptions - Options to pass to `createServicePolicy`, which
   * is used to wrap each request. See {@link CreateServicePolicyOptions}.
   * @param args.baseUrlOverride - Optional base URL override for local development.
   * @param args.clientProduct - Optional MetaMask product id (`metamask-mobile`).
   * @param args.clientVersion - Optional app SemVer (not the ramps-controller package version).
   * @param args.clientBuild - Optional build channel. Pass `rc` for release-candidate builds only.
   */
  constructor({
    messenger,
    environment = RampsEnvironment.Staging,
    context,
    fetch: fetchFunction,
    policyOptions = {},
    baseUrlOverride,
    clientProduct,
    clientVersion,
    clientBuild,
  }: {
    messenger: RampsServiceMessenger;
    environment?: RampsEnvironment;
    context: string;
    fetch: typeof fetch;
    policyOptions?: CreateServicePolicyOptions;
    baseUrlOverride?: string;
    clientProduct?: string;
    clientVersion?: string;
    clientBuild?: RampsClientBuild;
  }) {
    super({ name: serviceName, messenger, policyOptions });
    this.#fetch = fetchFunction;
    this.#environment = environment;
    this.#context = context;
    this.#baseUrlOverride = baseUrlOverride;
    this.#clientIdentity = {
      clientProduct,
      clientVersion,
      clientBuild,
    };

    this.messenger.registerMethodActionHandlers(
      this,
      MESSENGER_EXPOSED_METHODS,
    );
  }

  /**
   * Gets the base URL for API requests, respecting the baseUrlOverride if set.
   *
   * @param service - The API service type.
   * @returns The base URL to use.
   */
  #getBaseUrl(service: RampsApiService): string {
    if (this.#baseUrlOverride) {
      return this.#baseUrlOverride;
    }
    return getBaseUrl(this.#environment, service);
  }

  /**
   * Returns the default redirect ("fake callback") URL for this service's
   * environment.
   *
   * The quotes API only embeds a `buyURL`/`buyWidget` (the WebView page a
   * non-native provider needs) when a `redirectUrl` is present, so callers
   * that omit one (MM Pay's widened Headless Buy fetch) use this value.
   * Exposing it here makes the service's environment the single runtime source
   * of truth, so the callback can never point at a different environment than
   * the one the quotes themselves came from.
   *
   * `baseUrlOverride` deliberately does not apply. That option overrides the
   * ramps API base URL for local development. In production and staging the
   * callback lives on a different host (`on-ramp-content` versus
   * `on-ramp{-cache}`), so an API override says nothing about where
   * `/regions/fake-callback` lives. In development the callback already shares
   * the API host family (`on-ramp.dev-api`). The redirect URL is also handed
   * to the provider and matched by client UI to detect flow completion, so
   * returning an unrelated local API origin here would break completion
   * detection rather than help it. Point `environment` at
   * {@link RampsEnvironment.Local} for a localhost callback, noting that URL
   * is pinned to `http://localhost:3000` and does not follow a non-3000
   * `baseUrlOverride`.
   *
   * @returns The default redirect callback URL for the configured environment.
   */
  getDefaultRedirectCallbackUrl(): string {
    return getDefaultRedirectCallbackUrl(this.#environment);
  }

  /**
   * Builds the request headers for authenticated ramps API calls.
   *
   * Fetches a bearer token from `AuthenticationController` and returns it as
   * an `Authorization` header. Throws if the token is unavailable (e.g. the
   * wallet is locked or the user is signed out).
   *
   * @returns Headers containing the `Authorization: Bearer <token>` entry.
   */
  async #getRequestHeaders(): Promise<Record<string, string>> {
    const bearerToken = await this.messenger.call(
      'AuthenticationController:getBearerToken',
    );
    return {
      Authorization: `Bearer ${bearerToken}`,
    };
  }

  /**
   * Adds common request parameters to a URL.
   *
   * @param url - The URL to add parameters to.
   * @param action - The ramp action type (optional, not all endpoints require it).
   */
  #addCommonParams(url: URL, action?: RampAction): void {
    if (action) {
      url.searchParams.set('action', action);
    }
    url.searchParams.set('sdk', RAMPS_SDK_VERSION);
    url.searchParams.set('controller', packageJson.version);
    url.searchParams.set('context', this.#context);
    // In the query string (not headers) so CDN-cached responses vary per
    // client product / version.
    addRampsClientIdentityParams(url, this.#clientIdentity);
  }

  /**
   * Builds the URL for an API request, including the common parameters.
   *
   * @param service - The API service type (determines base URL).
   * @param path - The endpoint path.
   * @param action - The ramp action type (optional).
   * @returns The request URL.
   */
  #buildUrl(service: RampsApiService, path: string, action?: RampAction): URL {
    const url = new URL(path, this.#getBaseUrl(service));
    this.#addCommonParams(url, action);
    return url;
  }

  /**
   * Makes a request and throws an `HttpError` for a non-2xx response. Only
   * call this from inside a query function, so that the request goes through
   * the service policy.
   *
   * @param url - The URL to request.
   * @param init - Optional request options.
   * @returns The response.
   */
  async #fetchOk(url: URL, init?: RequestInit): Promise<Response> {
    const response = init
      ? await this.#fetch(url, init)
      : await this.#fetch(url);
    if (!response.ok) {
      throw new HttpError(
        response.status,
        `Fetching '${url.toString()}' failed with status '${response.status}'`,
      );
    }
    return response;
  }

  /**
   * Makes a request to the API in order to retrieve the user's geolocation
   * based on their IP address.
   *
   * @returns The user's country/region code (e.g., "US-UT" for Utah, USA).
   */
  async getGeolocation(): Promise<string> {
    const url = this.#buildUrl(RampsApiService.Orders, 'geolocation');

    return this.fetchQuery({
      queryKey: [`${this.name}:getGeolocation`, url.toString()],
      staleTime: 0,
      gcTime: 0,
      responseStruct: GeolocationStruct,
      queryFn: async () => {
        const response = await this.#fetchOk(url);
        return (await response.text()).trim();
      },
    });
  }

  /**
   * Makes a request to the cached API to retrieve the list of supported countries.
   * The API returns countries with support information for both buy and sell actions.
   * Filters countries based on aggregator support (preserves OnRampSDK logic).
   *
   * @returns An array of countries filtered by aggregator support.
   */
  async getCountries(): Promise<Country[]> {
    const url = this.#buildUrl(
      RampsApiService.Regions,
      getApiPath('regions/countries'),
    );

    const countries = (await this.fetchQuery({
      queryKey: [`${this.name}:getCountries`, url.toString()],
      staleTime: 0,
      gcTime: 0,
      responseStruct: CountriesResponseStruct,
      queryFn: async () => {
        const response = await this.#fetchOk(url);
        return (await response.json()) as CountriesResponseBody;
      },
    })) as unknown as Country[];

    return countries.filter((country) => {
      const isCountrySupported =
        country.supported.buy || country.supported.sell;

      if (country.states && country.states.length > 0) {
        const hasSupportedState = country.states.some(
          // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- intentionally using || to treat false as unsupported
          (state) => state.supported?.buy || state.supported?.sell,
        );
        return isCountrySupported || hasSupportedState;
      }

      return isCountrySupported;
    });
  }

  /**
   * Fetches the list of available tokens for a given region and action.
   * Supports optional provider filter.
   *
   * @param region - The region code (e.g., "us", "fr", "us-ny").
   * @param action - The ramp action type ('buy' or 'sell').
   * @param options - Optional query parameters for filtering tokens.
   * @param options.provider - Provider ID(s) to filter by.
   * @returns The tokens response containing topTokens and allTokens.
   */
  async getTokens(
    region: string,
    action: RampAction = 'buy',
    options?: {
      provider?: string | string[];
    },
  ): Promise<TokensResponse> {
    const normalizedRegion = region.toLowerCase().trim();
    const url = this.#buildUrl(
      RampsApiService.Regions,
      getApiPath(`regions/${normalizedRegion}/topTokens`),
      action,
    );

    if (options?.provider) {
      const providerIds = Array.isArray(options.provider)
        ? options.provider
        : [options.provider];
      providerIds.forEach((id) => url.searchParams.append('provider', id));
    }

    return this.fetchQuery({
      queryKey: [`${this.name}:getTokens`, url.toString()],
      staleTime: 0,
      gcTime: 0,
      responseStruct: TokensResponseStruct,
      queryFn: async () => {
        const response = await this.#fetchOk(url);
        return (await response.json()) as TokensResponseBody;
      },
    });
  }

  /**
   * Fetches the list of providers for a given region.
   * Supports optional query filters: provider, crypto, payments.
   * Region local fiat filtering is applied server-side when `fiat` is omitted.
   *
   * @param regionCode - The region code (e.g., "us", "fr", "us-ny").
   * @param options - Optional query parameters for filtering providers.
   * @param options.provider - Provider ID(s) to filter by.
   * @param options.crypto - Crypto currency ID(s) to filter by.
   * @param options.payments - Payment method ID(s) to filter by.
   * @returns The providers response containing providers array.
   */
  async getProviders(
    regionCode: string,
    options?: {
      provider?: string | string[];
      crypto?: string | string[];
      payments?: string | string[];
    },
  ): Promise<ProvidersResponse> {
    const normalizedRegion = regionCode.toLowerCase().trim();
    const url = this.#buildUrl(
      RampsApiService.Regions,
      getApiPath(`regions/${normalizedRegion}/providers`),
    );

    if (options?.provider) {
      const providerIds = Array.isArray(options.provider)
        ? options.provider
        : [options.provider];
      providerIds.forEach((id) => url.searchParams.append('provider', id));
    }

    if (options?.crypto) {
      const cryptoIds = Array.isArray(options.crypto)
        ? options.crypto
        : [options.crypto];
      cryptoIds.forEach((id) => url.searchParams.append('crypto', id));
    }

    if (options?.payments) {
      const paymentIds = Array.isArray(options.payments)
        ? options.payments
        : [options.payments];
      paymentIds.forEach((id) => url.searchParams.append('payments', id));
    }

    return this.fetchQuery({
      queryKey: [`${this.name}:getProviders`, url.toString()],
      staleTime: 0,
      gcTime: 0,
      responseStruct: ProvidersResponseStruct,
      queryFn: async () => {
        const response = await this.#fetchOk(url);
        const body = (await response.json()) as ProvidersResponseBody;
        // Keep the lenient handling of a missing `sorted` list.
        if (body && typeof body === 'object' && !Array.isArray(body.sorted)) {
          return { ...body, sorted: [] };
        }
        return body;
      },
    });
  }

  /**
   * Fetches the list of payment methods for a given region, asset, and provider.
   *
   * Region local fiat filtering is applied server-side when `fiat` is omitted.
   *
   * @param options - Query parameters for filtering payment methods.
   * @param options.region - User's region code (e.g., "us-al").
   * @param options.assetId - CAIP-19 cryptocurrency identifier. Kept on the
   * caller contract for local cache/staleness; not sent — `/payments` is scoped
   * to provider + region (the API ignores `crypto`).
   * @param options.provider - Provider ID path.
   * @returns The payment methods response containing payments array.
   */
  async getPaymentMethods(options: {
    region: string;
    assetId: string;
    provider: string;
  }): Promise<PaymentMethodsResponse> {
    const normalizedRegion = options.region.toLowerCase().trim();
    const url = this.#buildUrl(
      RampsApiService.Regions,
      getApiPath(`regions/${normalizedRegion}/payments`),
    );

    url.searchParams.set('region', options.region.toLowerCase().trim());
    url.searchParams.set('provider', options.provider);

    return this.fetchQuery({
      queryKey: [`${this.name}:getPaymentMethods`, url.toString()],
      staleTime: 0,
      gcTime: 0,
      responseStruct: PaymentMethodsResponseStruct,
      queryFn: async () => {
        const response = await this.#fetchOk(url);
        return (await response.json()) as PaymentMethodsResponseBody;
      },
    });
  }

  /**
   * Fetches quotes from all providers for a given set of parameters.
   * Uses the V2 orders API to get quotes for multiple payment methods at once.
   *
   * @param params - The parameters for fetching quotes.
   * @param params.region - User's region code (e.g., "us", "us-ca").
   * @param params.paymentMethods - Array of payment method IDs.
   * @param params.assetId - CAIP-19 cryptocurrency identifier.
   * @param params.fiat - Fiat currency code (e.g., "usd").
   * @param params.amount - The amount (in fiat for buy, crypto for sell).
   * @param params.walletAddress - The destination wallet address.
   * @param params.redirectUrl - Optional redirect URL after order completion.
   * @param params.providers - Optional provider IDs to filter quotes.
   * @param params.action - The ramp action type. Defaults to 'buy'.
   * @returns The quotes response containing success, sorted, error, and customActions.
   */
  async getQuotes(params: GetQuotesParams): Promise<QuotesResponse> {
    const normalizedRegion = params.region.toLowerCase().trim();
    const normalizedFiat = params.fiat.toLowerCase().trim();
    const action = params.action ?? 'buy';

    // The API builds the response's `buyURL` from the host that served this
    // request, and `getBuyWidgetUrl` only accepts that origin (see
    // `#assertBuyWidgetUrlOrigin`). So this must keep using the environment
    // URL rather than `#getBaseUrl`: honoring `baseUrlOverride` here would
    // return buy URLs that the widget fetch then rejects.
    const url = new URL(
      getApiPath('quotes'),
      getBaseUrl(this.#environment, RampsApiService.Orders),
    );
    this.#addCommonParams(url, action);

    // Build region ID in the format expected by the API
    url.searchParams.set('region', normalizedRegion);
    url.searchParams.set('fiat', normalizedFiat);
    url.searchParams.set('crypto', params.assetId);
    url.searchParams.set('amount', String(params.amount));
    url.searchParams.set('walletAddress', params.walletAddress);

    const headers = await this.#getRequestHeaders();

    // Add payment methods as array parameters
    params.paymentMethods.forEach((paymentMethod) => {
      url.searchParams.append('payments', paymentMethod);
    });

    // Add provider filter if specified
    params.providers?.forEach((provider) => {
      url.searchParams.append('providers', provider);
    });

    // Add redirect URL if specified
    if (params.redirectUrl) {
      url.searchParams.set('redirectUrl', params.redirectUrl);
    }

    return this.fetchQuery({
      queryKey: [`${this.name}:getQuotes`, url.toString()],
      staleTime: 0,
      gcTime: 0,
      responseStruct: QuotesResponseStruct,
      queryFn: async () => {
        const response = await this.#fetchOk(url, { headers });
        return (await response.json()) as QuotesResponseBody;
      },
    });
  }

  /**
   * Ensures that a buy widget URL points at the ramps API origin for this
   * service's environment.
   *
   * `buyUrl` comes from the ramps quotes API response, so a malicious or
   * compromised response could otherwise redirect the bearer token in the
   * request headers to an arbitrary host. The check runs before common
   * parameters are added and before the bearer token is requested, so a
   * rejected URL never sees the token and never makes a request.
   *
   * `baseUrlOverride` deliberately does not apply, consistent with
   * {@link RampsService.getDefaultRedirectCallbackUrl}. `getQuotes` uses
   * `getBaseUrl(environment, RampsApiService.Orders)` rather than the override,
   * so the buy URLs in its response are expected to share that origin.
   *
   * @param url - The parsed buy widget URL.
   */
  #assertBuyWidgetUrlOrigin(url: URL): void {
    const expectedOrigin = new URL(
      getBaseUrl(this.#environment, RampsApiService.Orders),
    ).origin;

    if (url.origin !== expectedOrigin) {
      throw new Error(
        `Refusing to request buy widget URL with origin '${url.origin}': expected the ramps API origin '${expectedOrigin}'`,
      );
    }
  }

  /**
   * Fetches the buy widget data from a buy URL endpoint.
   * Makes a request to the buyURL (as provided in a quote) to get the actual
   * provider widget URL, browser type, and order ID.
   *
   * The URL must be on the ramps API origin for this service's environment
   * (for example `https://on-ramp.api.cx.metamask.io` in production). A URL
   * from any other origin is rejected before the request is made, because the
   * request carries the bearer token. `baseUrlOverride` does not change the
   * origin a buy URL may use.
   *
   * @param buyUrl - The full buy URL endpoint to fetch from.
   * @returns The buy widget data containing the provider widget URL.
   */
  async getBuyWidgetUrl(buyUrl: string): Promise<BuyWidget> {
    const url = new URL(buyUrl);
    this.#assertBuyWidgetUrlOrigin(url);
    this.#addCommonParams(url);

    const headers = await this.#getRequestHeaders();

    return this.fetchQuery({
      queryKey: [`${this.name}:getBuyWidgetUrl`, url.toString()],
      staleTime: 0,
      gcTime: 0,
      responseStruct: BuyWidgetResponseStruct,
      queryFn: async () => {
        const response = await this.#fetchOk(url, { headers });
        return (await response.json()) as BuyWidgetResponseBody;
      },
    });
  }

  /**
   * Strips the `/providers/` prefix so the URL path uses the short form.
   * Accepts both `/providers/transak` and `transak`.
   *
   * @param providerId - Provider ID in either path or short format.
   * @returns The short provider code.
   */
  #toProviderSegment(providerId: string): string {
    return providerId.replace(/^\/providers\//u, '');
  }

  /**
   * Fetches an order from the unified V2 API endpoint.
   * This endpoint returns a normalized `RampsOrder` (DepositOrder shape)
   * for all provider types, including both aggregator and native providers.
   *
   * @param providerCode - The provider code (e.g., "transak", "transak-native", "moonpay"),
   *   with or without the `/providers/` prefix.
   * @param orderCode - The order identifier.
   * @param wallet - The wallet address associated with the order.
   * @returns The unified order data.
   */
  async getOrder(
    providerCode: string,
    orderCode: string,
    wallet: string,
  ): Promise<RampsOrder> {
    const segment = this.#toProviderSegment(providerCode);
    const url = this.#buildUrl(
      RampsApiService.Orders,
      getApiPath(`providers/${segment}/orders/${orderCode}`),
    );
    if (wallet) {
      url.searchParams.set('wallet', wallet);
    }

    return this.fetchQuery({
      queryKey: [`${this.name}:getOrder`, url.toString()],
      staleTime: 0,
      gcTime: 0,
      responseStruct: OrderResponseStruct,
      queryFn: async () => {
        const response = await this.#fetchOk(url);
        return (await response.json()) as OrderResponseBody;
      },
    });
  }

  /**
   * Extracts an order from a provider callback URL.
   * Sends the callback URL to the V2 API backend, which knows how to parse
   * each provider's callback format and extract the order ID. Then fetches
   * the full order using that ID.
   *
   * This is the V2 equivalent of the aggregator SDK's `getOrderFromCallback`.
   *
   * @param providerCode - The provider code (e.g., "transak", "moonpay"),
   *   with or without the `/providers/` prefix.
   * @param callbackUrl - The full callback URL the provider redirected to.
   * @param wallet - The wallet address associated with the order.
   * @returns The unified order data.
   */
  async getOrderFromCallback(
    providerCode: string,
    callbackUrl: string,
    wallet: string,
  ): Promise<RampsOrder> {
    const segment = this.#toProviderSegment(providerCode);
    // Step 1: Send the callback URL to the backend to extract the order ID.
    // The backend parses it using provider-specific logic.
    const callbackApiUrl = this.#buildUrl(
      RampsApiService.Orders,
      getApiPath(`providers/${segment}/callback`),
    );
    callbackApiUrl.searchParams.set('url', callbackUrl);

    const callbackResponse = await this.fetchQuery({
      queryKey: [
        `${this.name}:getOrderFromCallback`,
        callbackApiUrl.toString(),
      ],
      staleTime: 0,
      gcTime: 0,
      responseStruct: OrderCallbackResponseStruct,
      queryFn: async () => {
        const response = await this.#fetchOk(callbackApiUrl);
        return (await response.json()) as OrderCallbackResponseBody;
      },
    });

    const rawOrderId = callbackResponse.id;
    if (!rawOrderId) {
      throw new Error(
        'Could not extract order ID from callback URL via provider',
      );
    }

    // The callback response id may be a full resource path like
    // "/providers/transak-staging/orders/3ec2e8ac-...".
    // Extract just the order code (last segment) so getOrder doesn't
    // build a doubled path.
    const lastSlash = rawOrderId.lastIndexOf('/');
    const orderCode =
      lastSlash >= 0 ? rawOrderId.slice(lastSlash + 1) : rawOrderId;

    // Step 2: Fetch the full order using the extracted order code.
    return this.getOrder(providerCode, orderCode, wallet);
  }
}
