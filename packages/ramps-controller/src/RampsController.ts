import type {
  ControllerGetStateAction,
  ControllerStateChangeEvent,
  StateMetadata,
} from '@metamask/base-controller';
import { BaseController } from '@metamask/base-controller';
import type { TraceCallback } from '@metamask/controller-utils';
import { BrokenCircuitError, HttpError } from '@metamask/controller-utils';
import type { Messenger } from '@metamask/messenger';
import type {
  AuthenticationController,
  UserStorageController,
} from '@metamask/profile-sync-controller';
import type { RemoteFeatureFlagControllerGetStateAction } from '@metamask/remote-feature-flag-controller';
import type { Json } from '@metamask/type-utils';
import { isCaipAssetType, parseCaipAssetType } from '@metamask/utils';
import { BigNumber } from 'bignumber.js';
import type { Draft } from 'immer';

import type { AutorampTransactionSummary } from './autoramp-types.js';
import type {
  AutorampAccount,
  AutorampDestination,
  AutorampRemoteSnapshot,
  CreateAutorampRequest,
} from './autorampAccount.js';
import {
  applyAutorampRemoteStatus,
  AutorampDestinationConflictError,
  autorampRouteMatches,
  createAutorampAccount,
  getDefaultAutorampDestination,
  isTerminalAutorampStatus,
  markAutorampNotified,
  readAutorampDestination,
} from './autorampAccount.js';
import type {
  AutorampTransactionChange,
  AutorampTransactionRecords,
} from './diffAutorampTransactions.js';
import { diffAutorampTransactions } from './diffAutorampTransactions.js';
import {
  getHeadlessProviderAllowlist,
  isHeadlessAllProvidersEnabled,
  normalizeHeadlessProviderId,
} from './featureFlags.js';
import type {
  NeoBankServiceCreateAutorampAction,
  NeoBankServiceCreateWithdrawalAutorampAction,
  NeoBankServiceGetAutorampAction,
  NeoBankServiceGetAutorampsAction,
  NeoBankServiceGetCustomerAbilitiesAction,
  NeoBankServiceGetCustomerAction,
  NeoBankServiceGetFiatAddressesAction,
  NeoBankServiceGetPixAddressesAction,
  NeoBankServiceGetWithdrawalAutorampAction,
  NeoBankServiceGetWithdrawalAutorampsAction,
  NeoBankServiceGetWithdrawalLimitAction,
  NeoBankServiceListAutorampTransactionsAction,
  NeoBankServiceGetWalletRegistrationStatusAction,
  NeoBankServiceRegisterFiatAddressAction,
  NeoBankServiceRegisterPixAddressAction,
  NeoBankServiceRegisterSelfHostedWalletAction,
} from './NeoBankService-method-action-types.js';
import type {
  NeoBankCustomerAbilities,
  NeoBankFiatAddress,
  NeoBankPayoutCurrency,
  NeoBankPixAddress,
  NeoBankServiceActions,
  NeoBankWithdrawalAutorampResponse,
  NeoBankWithdrawalLimit,
} from './NeoBankService.js';
import {
  areOrdersEqual,
  deleteOrderInUserStorage,
  syncOrdersWithUserStorage as syncOrdersWithUserStorageInternal,
  updateOrderInUserStorage,
} from './order-syncing/index.js';
import type { SyncRampsOrder } from './order-syncing/types.js';
import {
  PENDING_ORDER_STATUSES,
  TERMINAL_ORDER_STATUSES,
} from './orderStatus.js';
import { buildOwnershipMessage } from './ownership-message.js';
import {
  mergePaymentMethodsById,
  pickPaymentMethod,
} from './paymentMethodMerge.js';
import {
  getProvidersServingAsset,
  normalizeRampsAssetId,
  providerServesAsset,
} from './providerAvailability.js';
import {
  findFirstProviderById,
  getPreviouslyUsedProviders,
} from './providerHistory.js';
import type { RampsProviderHistoryEntry } from './providerHistory.js';
import type { RampsControllerMethodActions } from './RampsController-method-action-types.js';
import type { RampsErrorCode } from './rampsErrorCodes.js';
import { RAMPS_ERROR_CODES } from './rampsErrorCodes.js';
import type {
  RampsServiceGetDefaultRedirectCallbackUrlAction,
  RampsServiceGetGeolocationAction,
  RampsServiceGetCountriesAction,
  RampsServiceGetTokensAction,
  RampsServiceGetProvidersAction,
  RampsServiceGetPaymentMethodsAction,
  RampsServiceGetQuotesAction,
  RampsServiceGetBuyWidgetUrlAction,
  RampsServiceGetOrderAction,
  RampsServiceGetOrderFromCallbackAction,
} from './RampsService-method-action-types.js';
import type {
  BuyWidget,
  BuyWidgetFallback,
  Country,
  TokensResponse,
  Provider,
  State,
  RampAction,
  PaymentMethod,
  PaymentMethodsResponse,
  QuotesResponse,
  Quote,
  QuoteSortBy,
  RampsToken,
  RampsServiceActions,
  RampsOrder,
  ProvidersResponse,
} from './RampsService.js';
import { RampsOrderStatus } from './RampsService.js';
import type {
  RequestCache as RequestCacheType,
  RequestState,
  ExecuteRequestOptions,
  PendingRequest,
  ResourceType,
} from './RequestCache.js';
import {
  DEFAULT_REQUEST_CACHE_TTL,
  DEFAULT_REQUEST_CACHE_MAX_SIZE,
  createCacheKey,
  isCacheExpired,
  createLoadingState,
  createSuccessState,
  createErrorState,
  RequestStatus,
} from './RequestCache.js';
import type {
  TransakServiceSetApiKeyAction,
  TransakServiceSetAccessTokenAction,
  TransakServiceClearAccessTokenAction,
  TransakServiceSendUserOtpAction,
  TransakServiceVerifyUserOtpAction,
  TransakServiceLogoutAction,
  TransakServiceGetUserDetailsAction,
  TransakServiceGetBuyQuoteAction,
  TransakServiceGetKycRequirementAction,
  TransakServiceGetAdditionalRequirementsAction,
  TransakServiceCreateOrderAction,
  TransakServiceGetOrderAction,
  TransakServiceGetUserLimitsAction,
  TransakServiceRequestOttAction,
  TransakServiceGeneratePaymentWidgetUrlAction,
  TransakServiceCreateWidgetUrlAction,
  TransakServiceSubmitPurposeOfUsageFormAction,
  TransakServicePatchUserAction,
  TransakServiceSubmitSsnDetailsAction,
  TransakServiceConfirmPaymentAction,
  TransakServiceGetTranslationAction,
  TransakServiceGetIdProofStatusAction,
  TransakServiceCancelOrderAction,
  TransakServiceCancelAllActiveOrdersAction,
  TransakServiceGetActiveOrdersAction,
  TransakServiceSubmitMicaConsentAction,
  TransakServiceSubmitSourceOfIncomeAction,
  TransakServiceSubmitAdditionalDetailsNationalityAction,
} from './TransakService-method-action-types.js';
import type {
  TransakAccessToken,
  TransakUserDetails,
  TransakBuyQuote,
  TransakKycRequirement,
  TransakAdditionalRequirementsResponse,
  TransakDepositOrder,
  TransakUserLimits,
  TransakOttResponse,
  TransakQuoteTranslation,
  TransakTranslationRequest,
  TransakIdProofStatus,
  TransakOrderPaymentMethod,
  PatchUserRequestBody,
  TransakOrder,
  SubmitMicaConsentResponse,
  SubmitSourceOfIncomeResponse,
  SubmitAdditionalDetailsNationalityResponse,
} from './TransakService.js';
import type { TransakServiceActions } from './TransakService.js';
import {
  createInitialState as createInitialWalletRegistrationState,
  transition as transitionWalletRegistration,
} from './wallet-registration-machine.js';
import {
  createIdempotencyKey,
  WalletRegistrationError,
} from './wallet-registration-service.js';
import type {
  RegistrationStatus,
  SelfHostedRegistration,
} from './wallet-registration-service.js';
import type {
  PixWithdrawalAccountDetails,
  UsBankWithdrawalAccountDetails,
  WithdrawalAccount,
  WithdrawalAutoramp,
  WithdrawalRecipient,
} from './withdrawalAutoramp.js';
import {
  buildPixKeyRegistration,
  buildUsBankAccountRegistration,
  buildWithdrawalAutorampRequest,
  isOpenWithdrawalAutoramp,
  isWithdrawalAutorampReady,
  normalizePixKey,
  readPixWithdrawalRecipient,
  readUsBankWithdrawalRecipient,
  readWithdrawalAccounts,
  readWithdrawalAutoramps,
  readWithdrawalDepositAddress,
  WithdrawalAccountError,
} from './withdrawalAutoramp.js';

// === GENERAL ===

/**
 * The name of the {@link RampsController}, used to namespace the
 * controller's actions and events and to namespace the controller's state data
 * when composed with other controllers.
 */
export const controllerName = 'RampsController';

/**
 * RampsService action types that RampsController calls via the messenger.
 * Any host (e.g. mobile) that creates a RampsController messenger must delegate
 * these actions from the root messenger so the controller can function.
 */
export const RAMPS_CONTROLLER_REQUIRED_SERVICE_ACTIONS = [
  'RampsService:getDefaultRedirectCallbackUrl',
  'RampsService:getGeolocation',
  'RampsService:getCountries',
  'RampsService:getTokens',
  'RampsService:getProviders',
  'RampsService:getPaymentMethods',
  'RampsService:getQuotes',
  'RampsService:getBuyWidgetUrl',
  'RampsService:getOrder',
  'RampsService:getOrderFromCallback',
  'TransakService:setApiKey',
  'TransakService:setAccessToken',
  'TransakService:clearAccessToken',
  'TransakService:sendUserOtp',
  'TransakService:verifyUserOtp',
  'TransakService:logout',
  'TransakService:getUserDetails',
  'TransakService:getBuyQuote',
  'TransakService:getKycRequirement',
  'TransakService:getAdditionalRequirements',
  'TransakService:createOrder',
  'TransakService:getOrder',
  'TransakService:getUserLimits',
  'TransakService:requestOtt',
  'TransakService:generatePaymentWidgetUrl',
  'TransakService:createWidgetUrl',
  'TransakService:submitPurposeOfUsageForm',
  'TransakService:patchUser',
  'TransakService:submitSsnDetails',
  'TransakService:confirmPayment',
  'TransakService:getTranslation',
  'TransakService:getIdProofStatus',
  'TransakService:cancelOrder',
  'TransakService:cancelAllActiveOrders',
  'TransakService:getActiveOrders',
  'TransakService:submitMicaConsent',
  'TransakService:submitSourceOfIncome',
  'TransakService:submitAdditionalDetailsNationality',
  'NeoBankService:getAutoramp',
  'NeoBankService:getAutoramps',
  'NeoBankService:createAutoramp',
  'NeoBankService:listAutorampTransactions',
  'NeoBankService:getCustomer',
  'NeoBankService:getWalletRegistrationStatus',
  'NeoBankService:registerSelfHostedWallet',
  'NeoBankService:getCustomerAbilities',
  'NeoBankService:getFiatAddresses',
  'NeoBankService:getPixAddresses',
  'NeoBankService:getWithdrawalAutoramps',
  'NeoBankService:getWithdrawalLimit',
  'NeoBankService:registerFiatAddress',
  'NeoBankService:registerPixAddress',
  'NeoBankService:createWithdrawalAutoramp',
  'NeoBankService:getWithdrawalAutoramp',
] as const satisfies readonly (
  | RampsServiceActions['type']
  | TransakServiceActions['type']
  | NeoBankServiceActions['type']
)[];

/**
 * Every external controller action RampsController calls via the messenger,
 * which hosts must delegate from the root messenger.
 * `AuthenticationController:getSessionProfile` resolves the vendor customer
 * identity from Profile Sync, and `KeyringController:signPersonalMessage` signs
 * the EIP-191 ownership proof for Money Account self-hosted wallet
 * registration; both are only exercised by the autoramp paths. User Storage
 * and authentication actions support cross-client order syncing.
 */
export const RAMPS_CONTROLLER_REQUIRED_CONTROLLER_ACTIONS = [
  'AuthenticationController:getSessionProfile',
  'AuthenticationController:isSignedIn',
  'KeyringController:signPersonalMessage',
  'KycController:getProviderFlowStatus',
  'KycController:readSessionStatus',
  'KycController:fetchSessionStatusOnce',
  'KycController:hasCompletedVendorDisclaimers',
  'KycController:hasCompletedSessionDisclaimers',
  'KycController:clearState',
  'RemoteFeatureFlagController:getState',
  'UserStorageController:getState',
  'UserStorageController:performGetStorageAllFeatureEntries',
  'UserStorageController:performBatchSetStorage',
] as const;

/**
 * Structural type for the keyring controller's `signPersonalMessage` messenger
 * action (EIP-191). Declared locally to avoid a package dependency for a single
 * type-only messenger action.
 */
export type KeyringControllerSignPersonalMessageAction = {
  type: 'KeyringController:signPersonalMessage';
  handler: (messageParams: { data: string; from: string }) => Promise<string>;
};

/**
 * Minimal structural subset of the KYC controller's session status — only the
 * status fields the VBA read path uses.
 */
type KycControllerSessionStatus = {
  id: string;
  finalStatus: string;
  kycStatus: string;
  vendorStatus: string;
  /** Canonical id of the profile that owns the session (set at creation). */
  externalUserId: string;
};

/**
 * `finalStatus` values that end a KYC session. Mirrors
 * `TERMINAL_SESSION_STATUSES` in `@metamask/kyc-controller`.
 */
const TERMINAL_VBA_KYC_FINAL_STATUSES: ReadonlySet<string> = new Set([
  'approved',
  'rejected',
  'retry',
]);

/**
 * Structural types for the KYC controller's VBA onboarding messenger actions.
 * Declared locally so the ramps package does not depend on
 * `@metamask/kyc-controller`.
 */
export type KycControllerReadSessionStatusAction = {
  type: 'KycController:readSessionStatus';
  handler: () => KycControllerSessionStatus | null;
};

export type KycControllerFetchSessionStatusOnceAction = {
  type: 'KycController:fetchSessionStatusOnce';
  handler: (sessionId: string) => Promise<KycControllerSessionStatus>;
};

export type KycControllerGetProviderFlowStatusAction = {
  type: 'KycController:getProviderFlowStatus';
  handler: () => VbaProviderFlowStatus;
};

export type KycControllerHasCompletedVendorDisclaimersAction = {
  type: 'KycController:hasCompletedVendorDisclaimers';
  handler: () => Promise<boolean>;
};

export type KycControllerHasCompletedSessionDisclaimersAction = {
  type: 'KycController:hasCompletedSessionDisclaimers';
  handler: () => Promise<boolean>;
};

export type KycControllerClearStateAction = {
  type: 'KycController:clearState';
  handler: () => void;
};

/**
 * Outcome of {@link RampsController.registerMoneyAccountWallet}.
 *
 * `lookupUnavailable` means the address list could not be fetched or parsed.
 * It is not the same as unregistered — callers must not treat it as a cue to
 * submit a new ownership proof.
 */
/**
 * Persisted Money Account wallet registration.
 *
 * Written only after {@link RampsController.registerMoneyAccountWallet}
 * observes `alreadyRegistered`, `registered`, or `registeredDisabled`.
 * The EIP-191 signature and ownership message are not stored.
 */
export type MoneyAccountWalletRegistration = {
  walletAddress: string;
  status: 'active' | 'disabled';
  updatedAt: number;
};

export type MoneyAccountWalletRegistrationResult =
  | {
      type: 'registered' | 'alreadyRegistered';
      registration: SelfHostedRegistration;
    }
  | {
      type: 'registeredDisabled';
      registration: SelfHostedRegistration;
    }
  | {
      type: 'lookupUnavailable';
      error: WalletRegistrationError;
    };

type LookupUnavailableResult = Extract<
  MoneyAccountWalletRegistrationResult,
  { type: 'lookupUnavailable' }
>;

/**
 * KYC vocabulary used on the VBA onboarding snapshot. `'none'` means no
 * session exists yet (or the vendor returned an unrecognized status).
 */
export const VBA_KYC_STATUSES = [
  'none',
  'new',
  'retry',
  'pending',
  'approved',
  'rejected',
] as const;

export type VbaKycStatus = (typeof VBA_KYC_STATUSES)[number];

export const VBA_PROVIDER_FLOW_STATUSES = [
  'not_started',
  'submitted',
  'abandoned',
  'failed',
] as const;

export type VbaProviderFlowStatus = (typeof VBA_PROVIDER_FLOW_STATUSES)[number];

/**
 * Result of {@link RampsController.refreshWithdrawalState}.
 */
export type WithdrawalStateSnapshot = {
  accounts: WithdrawalAccount[];
  autoramps: WithdrawalAutoramp[];
};

/**
 * A part of the withdraw state that {@link RampsController.loadWithdrawalState}
 * loads: the saved accounts with their withdrawal autoramps, the payout
 * abilities, or the remaining limit.
 */
export type WithdrawalStatePart = 'accounts' | 'abilities' | 'limit';

/**
 * Result of {@link RampsController.loadWithdrawalState}.
 */
export type WithdrawalStateLoadResult = {
  /** True when no payout currency was open, so nothing was fetched. */
  skipped: boolean;
  /** The parts whose fetch failed and kept their stored value. */
  failed: WithdrawalStatePart[];
};

/**
 * Result of {@link RampsController.addUsBankWithdrawalAccount} and
 * {@link RampsController.addPixWithdrawalAccount}.
 */
export type AddWithdrawalAccountResult = {
  /**
   * True when the account is registered and its autoramp is `Approved` with
   * a deposit address. Otherwise MoonPay is still processing it, and a later
   * {@link RampsController.loadWithdrawalState} finishes the save.
   */
  ready: boolean;
  account: WithdrawalAccount;
  /**
   * Undefined while the account is not registered yet, or when the proxy
   * still refused the create for now.
   */
  autoramp?: WithdrawalAutoramp;
};

/** How long an add waits on MoonPay before leaving the rest to a later load. */
const WITHDRAWAL_ACCOUNT_POLLING = {
  intervalMs: 1_000,
  registrationAttempts: 15,
  depositAddressAttempts: 30,
  createAttempts: 3,
};

/** Saved account statuses MoonPay does not move on from. */
const FAILED_WITHDRAWAL_ACCOUNT_STATUSES: ReadonlySet<string> = new Set([
  'RegistrationFailed',
  'AuthorizationFailed',
]);

/** Create refusals that clear once MoonPay or another create catches up. */
const RETRYABLE_WITHDRAWAL_CREATE_CODES: ReadonlySet<string> = new Set([
  'RECIPIENT_NOT_READY',
  'AUTORAMP_CREATE_IN_PROGRESS',
]);

/**
 * Reads the HTTP status of a failed neo-bank request.
 *
 * @param error - Any thrown value.
 * @returns The status, when the error carries one.
 */
function readHttpStatus(error: unknown): number | undefined {
  const status = (error as { httpStatus?: unknown } | null)?.httpStatus;
  return typeof status === 'number' ? status : undefined;
}

/**
 * Reads neobank-proxy's stable error `code` from a failed request. The
 * service puts the start of the response body in the error message.
 *
 * @param error - Any thrown value.
 * @returns The code, e.g. `AUTORAMP_LIMIT_REACHED`, when one was sent.
 */
function readProxyErrorCode(error: unknown): string | undefined {
  const message = (error as { message?: unknown } | null)?.message;
  return typeof message === 'string'
    ? /"code"\s*:\s*"([A-Z0-9_]+)"/u.exec(message)?.[1]
    : undefined;
}

/**
 * Reads the saved Pix key from a `registerPixAddress` response.
 *
 * @param response - The proxy response.
 * @returns The saved Pix key.
 */
function readRegisteredPixAddress(response: Json): NeoBankPixAddress {
  const { id, status } = (response ?? {}) as { id?: unknown; status?: unknown };
  if (typeof id !== 'string' || id === '' || typeof status !== 'string') {
    throw new Error('Saving the Pix key returned an unexpected response');
  }
  return response as unknown as NeoBankPixAddress;
}

/**
 * Finds the saved account being added, preferring a registered one.
 *
 * @param saved - The saved accounts of one kind.
 * @param isSame - Whether a saved account is the one being added.
 * @param options - Options.
 * @param options.includeFailed - Whether one whose registration failed can
 * be returned, when no other matches.
 * @returns The saved account, or undefined.
 */
function findSavedWithdrawalAccount<Address extends { status: string }>(
  saved: readonly Address[],
  isSame: (address: Address) => boolean,
  { includeFailed = false }: { includeFailed?: boolean } = {},
): Address | undefined {
  const matches = saved.filter(isSame);
  return (
    matches.find(({ status }) => status === 'Registered') ??
    matches.find(
      ({ status }) =>
        includeFailed || !FAILED_WITHDRAWAL_ACCOUNT_STATUSES.has(status),
    )
  );
}

/**
 * The steps that save one kind of withdrawal account.
 */
type WithdrawalAccountSteps<Address extends { id: string; status: string }> = {
  currency: NeoBankPayoutCurrency;
  /** Lists the saved accounts of this kind. */
  listSaved: () => Promise<Address[]>;
  /** Whether a saved account is the one being added. */
  isSame: (address: Address) => boolean;
  register: () => Promise<Address>;
  /** The typed error for a refused registration, if it is one. */
  readRegisterError: (error: unknown) => WithdrawalAccountError | undefined;
  toAccount: (address: Address) => WithdrawalAccount;
  toRecipient: (address: Address) => WithdrawalRecipient;
  /** The saved lists that link a withdrawal autoramp to this account. */
  linkLists: (address: Address) => {
    fiatAddresses: NeoBankFiatAddress[];
    pixAddresses: NeoBankPixAddress[];
  };
};

/**
 * Autoramp setup progress after KYC has been approved.
 *
 * `'needs_wallet_registration'` means KYC is approved, this wallet has no
 * persisted registration row, and there is no usable autoramp.
 * `'needs_source_currency'` means KYC is approved, the registration row is
 * `active` or `disabled`, and there is no usable autoramp.
 * `'in_progress'` is reserved for hosts that observe an in-flight hydrate.
 * {@link RampsController.hydrateVbaOnboarding} returns `'ready'`,
 * `'needs_wallet_registration'`, `'needs_source_currency'`, or
 * `'retryable_failure'` once an approved read settles.
 */
/**
 * Newest-page size for `refreshAutorampTransactions`.
 * MoonPay accepts up to 100; 50 covers a details view without paging.
 */
const AUTORAMP_TRANSACTION_PAGE_SIZE = 50;

export const VBA_AUTORAMP_STATUSES = [
  'not_ready',
  'in_progress',
  'needs_wallet_registration',
  'needs_source_currency',
  'ready',
  'retryable_failure',
] as const;

export type VbaAutorampStatus = (typeof VBA_AUTORAMP_STATUSES)[number];

/**
 * Backend facts for VBA onboarding. Hosts own funnel order and map this
 * snapshot onto screens; this controller does not name routes.
 */
export type VbaOnboardingSnapshot = {
  sessionExists: boolean;
  vendorDisclaimersComplete: boolean;
  sessionDisclaimersComplete: boolean;
  providerFlowStatus: VbaProviderFlowStatus;
  /** Overall KYC session outcome used to decide whether autoramp setup can run. */
  kycStatus: VbaKycStatus;
  autorampStatus: VbaAutorampStatus;
};

const EMPTY_VBA_ONBOARDING_SNAPSHOT: VbaOnboardingSnapshot = {
  sessionExists: false,
  vendorDisclaimersComplete: false,
  sessionDisclaimersComplete: false,
  providerFlowStatus: 'not_started',
  kycStatus: 'none',
  autorampStatus: 'not_ready',
};

const VBA_KYC_STATUS_SET = new Set<string>(VBA_KYC_STATUSES);

type MoonpayCustomerRecord = {
  id: string;
  status: string | null;
};

/**
 * Reads the MoonPay customer id and lifecycle status from a customer payload.
 *
 * @param customer - `GET /neobank/customers/{external_id}/external` body.
 * @returns The id and status, or `null` when the id is missing.
 */
function readMoonpayCustomerRecord(
  customer: unknown,
): MoonpayCustomerRecord | null {
  if (!customer || typeof customer !== 'object') {
    return null;
  }
  const { id, status } = customer as { id?: unknown; status?: unknown };
  if (typeof id !== 'string' || id.length === 0) {
    return null;
  }
  return {
    id,
    status: typeof status === 'string' && status.length > 0 ? status : null,
  };
}

/**
 * Maps a vendor status string onto the snapshot vocabulary.
 *
 * @param value - Raw KYC status from the session.
 * @returns A known {@link VbaKycStatus}, or `'none'` when missing/unknown.
 */
function toVbaKycStatus(value: string | undefined): VbaKycStatus {
  if (value && VBA_KYC_STATUS_SET.has(value)) {
    return value as VbaKycStatus;
  }
  return 'none';
}

/**
 * Maps a KYC session onto the snapshot vocabulary.
 *
 * Only provider approval (`finalStatus: 'approved'`) is final. Relay approval
 * (`kycStatus: 'approved'`) can represent completed document review while the
 * provider is still deciding, so that state remains `pending`. A non-approved
 * session whose provider flow was submitted, or whose status is pending, is
 * also `pending`.
 *
 * @param session - Persisted or freshly fetched KYC session.
 * @param providerFlowStatus - Durable provider-flow outcome.
 * @returns The snapshot KYC status.
 */
function resolveVbaKycStatus(
  session: KycControllerSessionStatus,
  providerFlowStatus: VbaProviderFlowStatus,
): VbaKycStatus {
  if (session.finalStatus === 'approved') {
    return 'approved';
  }
  const mapped = toVbaKycStatus(session.finalStatus);
  if (mapped === 'rejected' || mapped === 'retry') {
    return mapped;
  }
  if (
    session.finalStatus === 'pending' ||
    session.kycStatus === 'pending' ||
    providerFlowStatus === 'submitted'
  ) {
    return 'pending';
  }
  return mapped;
}

/**
 * Whether a withdraw state read failed. A 404 means there is no customer yet,
 * which is an answer rather than a failure.
 *
 * @param result - The settled read.
 * @returns True when the read rejected with anything but a 404.
 */
function isWithdrawalLoadFailure(
  result: PromiseSettledResult<unknown>,
): boolean {
  return (
    result.status === 'rejected' &&
    (result.reason as { httpStatus?: unknown } | null)?.httpStatus !== 404
  );
}

/**
 * Idempotency key for a standing fiat to destination autoramp.
 *
 * The source fiat, destination token and chain, customer, and wallet keep
 * retries of one create on the same key (`brl-musd-monad` and
 * `usd-musd-monad` as before, `eur-usdc-monad` for EUR to USDC). Rejected or
 * cancelled route ids for the same route are appended, sorted, so a
 * replacement create is a new key and MoonPay does not replay the terminal
 * route.
 *
 * @param sourceCurrencyCode - Fiat code from the create body. Trimmed and lowercased here.
 * @param destination - Destination token and chain of the create.
 * @param customerId - MoonPay customer id.
 * @param walletAddress - Money Account address that receives the token.
 * @param terminalAutorampIds - Ids of rejected or cancelled routes for this route.
 * @returns Idempotency-Key value.
 */
function buildAutorampIdempotencyKey(
  sourceCurrencyCode: string,
  destination: AutorampDestination,
  customerId: string,
  walletAddress: string,
  terminalAutorampIds: readonly string[],
): string {
  const fiatPrefix = sourceCurrencyCode.trim().toLowerCase();
  const token = destination.token.trim().toLowerCase();
  const chain = destination.blockchain.trim().toLowerCase();
  const base = `${fiatPrefix}-${token}-${chain}:${customerId}:${walletAddress.trim().toLowerCase()}`;
  if (terminalAutorampIds.length === 0) {
    return base;
  }
  return `${base}:${[...terminalAutorampIds].sort().join(':')}`;
}

/**
 * Identity of a hydration request for coalescing: the wallet and the requested
 * route, normalized so the same request spelled differently shares one run.
 * `refreshKyc` and `refreshAutoramps` stay out of the key on purpose, so a
 * joined call still has them ignored.
 *
 * @param request - Wallet and route the hydration asked about.
 * @returns Key for {@link RampsController} in-flight hydrations.
 */
function buildVbaHydrationKey(request: {
  walletAddress: string;
  sourceCurrency: string | undefined;
  destination: AutorampDestination | undefined;
}): string {
  const { walletAddress, sourceCurrency, destination } = request;
  return JSON.stringify([
    walletAddress.trim().toLowerCase(),
    sourceCurrency?.trim().toLowerCase() ?? '',
    destination?.token.trim().toLowerCase() ?? '',
    destination?.blockchain.trim().toLowerCase() ?? '',
  ]);
}

/**
 * Reads the first fiat `source_currencies` code from an autoramp create body.
 *
 * @param request - Caller-supplied create payload.
 * @returns Lowercased fiat code, or `null` when the body has none.
 */
function readCreateAutorampFiatCode(
  request: CreateAutorampRequest,
): string | null {
  const sourceCurrencies = request.source_currencies;
  if (!Array.isArray(sourceCurrencies)) {
    return null;
  }
  for (const currency of sourceCurrencies) {
    if (!currency || typeof currency !== 'object') {
      continue;
    }
    const record = currency as { type?: unknown; code?: unknown };
    if (record.type !== 'Fiat' || typeof record.code !== 'string') {
      continue;
    }
    const code = record.code.trim().toLowerCase();
    if (code.length > 0) {
      return code;
    }
  }
  return null;
}

/**
 * Reads the destination wallet from an autoramp create body.
 *
 * @param request - Caller-supplied create payload.
 * @returns Trimmed recipient address, or `null` when it is missing.
 */
function readCreateAutorampWalletAddress(
  request: CreateAutorampRequest,
): string | null {
  const recipient = request.recipient_account;
  if (!recipient || typeof recipient !== 'object') {
    return null;
  }
  const { address } = recipient as { address?: unknown };
  if (typeof address !== 'string') {
    return null;
  }
  const trimmed = address.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Distinguishes an already-materialized {@link AutorampAccount} from the
 * create-fields shape accepted by {@link RampsController.addAutoramp}.
 *
 * @param value - Full account or create fields.
 * @returns Whether the value already carries the derived account fields.
 */
function isFullAutorampAccount(
  value: AutorampAccount | { id: string; customerId: string },
): value is AutorampAccount {
  return (
    typeof (value as AutorampAccount).updatedAt === 'number' &&
    (value as AutorampAccount).lastSeenStatus !== undefined
  );
}

/**
 * Default TTL for quotes requests (15 seconds).
 * Quotes are time-sensitive and should have a shorter cache duration.
 */
const DEFAULT_QUOTES_TTL = 15000;

const allowNetworkAccess = (): boolean => true;

const CIRCUIT_BREAKER_OPEN_ERROR =
  'Execution prevented because the circuit breaker is open';

type ErrorWithMessage = {
  message: string;
};

type ErrorWithRampsErrorKey = Error & {
  errorKey?: RampsErrorCode;
};

type ErrorWithHttpStatus = Error & {
  httpStatus: number;
};

type RampsErrorInfo = {
  errorKey: RampsErrorCode | null;
  message: string;
};

type NormalizedRampsError = {
  errorInfo: RampsErrorInfo;
  normalizedError: unknown;
};

function hasStringMessage(error: unknown): error is ErrorWithMessage {
  return (
    typeof error === 'object' &&
    error !== null &&
    typeof (error as { message?: unknown }).message === 'string'
  );
}

function hasHttpStatus(error: unknown): error is ErrorWithHttpStatus {
  return (
    error instanceof Error &&
    typeof (error as { httpStatus?: unknown }).httpStatus === 'number'
  );
}

function getRampsErrorInfo(error: unknown): RampsErrorInfo {
  if (error instanceof BrokenCircuitError && hasStringMessage(error)) {
    return {
      errorKey: RAMPS_ERROR_CODES.CIRCUIT_BREAKER_OPEN,
      message: error.message,
    };
  }

  let rawMessage: string | undefined;

  if (hasStringMessage(error)) {
    rawMessage = error.message;
  } else if (typeof error === 'string') {
    rawMessage = error;
  }

  if (rawMessage?.includes(CIRCUIT_BREAKER_OPEN_ERROR)) {
    return {
      errorKey: RAMPS_ERROR_CODES.CIRCUIT_BREAKER_OPEN,
      message: rawMessage,
    };
  }

  return {
    errorKey: null,
    message: rawMessage ?? 'Unknown error',
  };
}

function getNormalizedRampsError(error: unknown): NormalizedRampsError {
  const errorInfo = getRampsErrorInfo(error);

  return {
    errorInfo,
    normalizedError: normalizeRampsErrorForRethrow(error, errorInfo),
  };
}

function normalizeRampsErrorForRethrow(
  error: unknown,
  errorInfo: RampsErrorInfo,
): unknown {
  if (!errorInfo.errorKey) {
    return error;
  }

  if (error instanceof Error) {
    (error as ErrorWithRampsErrorKey).errorKey = errorInfo.errorKey;
    return error;
  }

  return Object.assign(new Error(errorInfo.message), {
    errorKey: errorInfo.errorKey,
  });
}

// === STATE ===

/**
 * Represents the user's selected region with full country and state objects.
 */
export type UserRegion = {
  /**
   * The country object for the selected region.
   */
  country: Country;
  /**
   * The state object if a state was selected, null if only country was selected.
   */
  state: State | null;
  /**
   * The region code string (e.g., "us-ut" or "fr") used for API calls.
   */
  regionCode: string;
};

/**
 * Generic type for resource state that bundles data with loading/error states.
 *
 * @template TData - The type of the resource data
 * @template TSelected - The type of the selected item (defaults to null for resources without selection)
 */
export type ResourceState<TData, TSelected = null> = {
  /**
   * The resource data.
   */
  data: TData;
  /**
   * The currently selected item, or null if none selected.
   */
  selected: TSelected;
  /**
   * Whether the resource is currently being fetched.
   */
  isLoading: boolean;
  /**
   * Error message if the fetch failed, or null.
   */
  error: string | null;
  /**
   * Stable error key for client-side localization, if available.
   */
  errorKey?: RampsErrorCode | null;
};

/**
 * Describes the transak-specific state managed by the RampsController.
 * This state is used by the unified V2 native flow.
 */
export type TransakState = {
  isAuthenticated: boolean;
  userDetails: ResourceState<TransakUserDetails | null>;
  buyQuote: ResourceState<TransakBuyQuote | null>;
  kycRequirement: ResourceState<TransakKycRequirement | null>;
};

/**
 * Describes the state for all native providers managed by the RampsController.
 * Each native provider has its own nested state object.
 */
export type NativeProvidersState = {
  transak: TransakState;
};

/**
 * Response from {@link RampsController.getPaymentMethodsForContext}.
 *
 * Methods are request-eligible for the resolved provider set; they are not a
 * guarantee that every amount will produce a quote (provider fiat limits still
 * apply at quote time).
 */
export type PaymentMethodsForContextResponse = {
  /**
   * Deduped payment methods contributed by the resolved provider set.
   */
  methods: PaymentMethod[];
  /**
   * Suggested selection for this request only. Written to controller state only
   * when `updateState` was true on the call.
   */
  selected: PaymentMethod | null;
  /**
   * Provider IDs whose methods were requested (after resolution / allowlist
   * filtering).
   */
  providerIds: string[];
};

/**
 * Describes the shape of the state object for {@link RampsController}.
 */
export type RampsControllerState = {
  /**
   * The user's region (full country and state objects).
   * Initially set via geolocation fetch, but can be manually changed by the user.
   */
  userRegion: UserRegion | null;
  /**
   * Countries resource state with data, loading, and error.
   * Data contains the list of countries available for ramp actions.
   */
  countries: ResourceState<Country[]>;
  /**
   * Providers resource state with data, selected, loading, and error.
   * Data contains the list of providers available for the current region.
   */
  providers: ResourceState<Provider[], Provider | null>;
  /**
   * Tokens resource state with data, selected, loading, and error.
   * Data contains topTokens and allTokens arrays.
   */
  tokens: ResourceState<TokensResponse | null, RampsToken | null>;
  /**
   * Payment methods resource state with data, selected, loading, and error.
   * Data contains payment methods filtered by region, fiat, asset, and provider.
   */
  paymentMethods: ResourceState<PaymentMethod[], PaymentMethod | null>;
  /**
   * Cache of request states, keyed by cache key.
   * This stores loading, success, and error states for API requests.
   */
  requests: RequestCacheType;
  /**
   * State for native providers in the unified V2 flow.
   * Each provider has its own nested state containing authentication,
   * user details, quote, and KYC data.
   */
  nativeProviders: NativeProvidersState;
  /**
   * The controller is the authority for V2 orders — it polls, updates,
   * and persists them.
   */
  orders: SyncRampsOrder[];
  /**
   * Last-seen MoonPay autoramp accounts (standing routes). MoonPay is the
   * source of truth; this cache is used to detect status transitions for
   * notifications after refresh or push.
   */
  autoramps: AutorampAccount[];
  /**
   * Last seen autoramp transaction status per autoramp id.
   * The first successful fetch seeds the record and emits nothing.
   * Only the status string is stored.
   */
  autorampTransactionRecords: AutorampTransactionRecords;
  /**
   * Money Account self-hosted wallet registrations observed by
   * {@link RampsController.registerMoneyAccountWallet}.
   * Each row is the address plus `active` or `disabled`. It does not store
   * the EIP-191 signature or the ownership message.
   */
  moneyAccountWalletRegistrations: MoneyAccountWalletRegistration[];
  /**
   * Epoch ms of the last successful VBA autoramp list `GET`.
   * The usable-autoramp short-circuit does not update it.
   */
  vbaAutorampListFetchedAt: number | null;
  /**
   * Rail abilities of the signed-in profile's MoonPay customer from the last
   * {@link RampsController.refreshCustomerAbilities}. MoonPay rejects an
   * autoramp create when the rail it needs is not `Active`. Not persisted,
   * since a rail can change at any time.
   */
  vbaCustomerAbilities: NeoBankCustomerAbilities | null;
  /**
   * Saved bank accounts and Pix keys a withdrawal can pay out to, from the
   * last {@link RampsController.refreshWithdrawalState}. Holds no account
   * numbers or Pix keys. Not persisted.
   */
  withdrawalAccounts: WithdrawalAccount[];
  /**
   * Withdrawal autoramps from the last
   * {@link RampsController.refreshWithdrawalState}, each linked to its saved
   * account. Kept apart from `autoramps`, which holds deposit routes only.
   * Not persisted.
   */
  withdrawalAutoramps: WithdrawalAutoramp[];
  /**
   * How much the customer may still withdraw, from the last
   * {@link RampsController.loadWithdrawalState}, in the currency MoonPay
   * enforces it in. Null before a load or when there is no customer yet.
   * Not persisted.
   */
  withdrawalLimit: NeoBankWithdrawalLimit | null;
  /**
   * Epoch ms of the last {@link RampsController.loadWithdrawalState} in which
   * every part loaded. Not persisted.
   */
  withdrawalStateFetchedAt: number | null;
  /**
   * Whether the app chose the currently selected provider (from order
   * history or API ranking) rather than the user. When true, the UI should
   * silently switch providers on token conflict instead of showing the
   * "Token Not Available" modal.
   */
  providerAutoSelected: boolean;
  /**
   * The provider the user chose themselves in this session, set only through
   * `setSelectedProvider(provider, { userSelected: true })`. A system switch
   * to another provider keeps it, so {@link RampsController.selectProviderForAsset}
   * returns to it on the next token it offers. Not persisted.
   */
  userSelectedProviderId: string | null;
};

/**
 * The metadata for each property in {@link RampsControllerState}.
 */
const rampsControllerMetadata = {
  userRegion: {
    persist: true,
    includeInDebugSnapshot: true,
    includeInStateLogs: true,
    usedInUi: true,
  },
  countries: {
    persist: false,
    includeInDebugSnapshot: true,
    includeInStateLogs: true,
    usedInUi: true,
  },
  providers: {
    persist: false,
    includeInDebugSnapshot: true,
    includeInStateLogs: true,
    usedInUi: true,
  },
  tokens: {
    persist: false,
    includeInDebugSnapshot: true,
    includeInStateLogs: true,
    usedInUi: true,
  },
  paymentMethods: {
    persist: false,
    includeInDebugSnapshot: true,
    includeInStateLogs: true,
    usedInUi: true,
  },
  requests: {
    persist: false,
    includeInDebugSnapshot: true,
    includeInStateLogs: false,
    usedInUi: true,
  },
  nativeProviders: {
    persist: false,
    includeInDebugSnapshot: true,
    includeInStateLogs: false,
    usedInUi: true,
  },
  orders: {
    persist: true,
    includeInDebugSnapshot: true,
    includeInStateLogs: true,
    usedInUi: true,
  },
  autoramps: {
    persist: true,
    includeInDebugSnapshot: true,
    includeInStateLogs: true,
    usedInUi: true,
  },
  autorampTransactionRecords: {
    persist: true,
    includeInDebugSnapshot: true,
    includeInStateLogs: true,
    usedInUi: false,
  },
  moneyAccountWalletRegistrations: {
    persist: true,
    includeInDebugSnapshot: true,
    includeInStateLogs: true,
    usedInUi: true,
  },
  vbaAutorampListFetchedAt: {
    persist: true,
    includeInDebugSnapshot: true,
    includeInStateLogs: false,
    usedInUi: true,
  },
  vbaCustomerAbilities: {
    persist: false,
    includeInDebugSnapshot: true,
    includeInStateLogs: true,
    usedInUi: true,
  },
  withdrawalAccounts: {
    persist: false,
    includeInDebugSnapshot: false,
    includeInStateLogs: false,
    usedInUi: true,
  },
  withdrawalAutoramps: {
    persist: false,
    includeInDebugSnapshot: true,
    includeInStateLogs: true,
    usedInUi: true,
  },
  withdrawalLimit: {
    persist: false,
    includeInDebugSnapshot: false,
    includeInStateLogs: false,
    usedInUi: true,
  },
  withdrawalStateFetchedAt: {
    persist: false,
    includeInDebugSnapshot: true,
    includeInStateLogs: false,
    usedInUi: true,
  },
  providerAutoSelected: {
    persist: true,
    includeInDebugSnapshot: true,
    includeInStateLogs: true,
    usedInUi: true,
  },
  userSelectedProviderId: {
    persist: false,
    includeInDebugSnapshot: true,
    includeInStateLogs: true,
    usedInUi: true,
  },
} satisfies StateMetadata<RampsControllerState>;

/**
 * Creates a default resource state object.
 *
 * @template TData - The type of the resource data.
 * @template TSelected - The type of the selected item.
 * @param data - The initial data value.
 * @param selected - The initial selected value.
 * @returns A ResourceState object with default loading and error values.
 */
function createDefaultResourceState<TData, TSelected = null>(
  data: TData,
  selected: TSelected = null as TSelected,
): ResourceState<TData, TSelected> {
  return {
    data,
    selected,
    isLoading: false,
    error: null,
  };
}

/**
 * Constructs the default {@link RampsController} state. This allows
 * consumers to provide a partial state object when initializing the controller
 * and also helps in constructing complete state objects for this controller in
 * tests.
 *
 * @returns The default {@link RampsController} state.
 */
export function getDefaultRampsControllerState(): RampsControllerState {
  return {
    userRegion: null,
    countries: createDefaultResourceState<Country[]>([]),
    providers: createDefaultResourceState<Provider[], Provider | null>(
      [],
      null,
    ),
    tokens: createDefaultResourceState<
      TokensResponse | null,
      RampsToken | null
    >(null, null),
    paymentMethods: createDefaultResourceState<
      PaymentMethod[],
      PaymentMethod | null
    >([], null),
    requests: {},
    nativeProviders: {
      transak: {
        isAuthenticated: false,
        userDetails: createDefaultResourceState<TransakUserDetails | null>(
          null,
        ),
        buyQuote: createDefaultResourceState<TransakBuyQuote | null>(null),
        kycRequirement:
          createDefaultResourceState<TransakKycRequirement | null>(null),
      },
    },
    orders: [],
    autoramps: [],
    autorampTransactionRecords: {},
    moneyAccountWalletRegistrations: [],
    vbaAutorampListFetchedAt: null,
    vbaCustomerAbilities: null,
    withdrawalAccounts: [],
    withdrawalAutoramps: [],
    withdrawalLimit: null,
    withdrawalStateFetchedAt: null,
    providerAutoSelected: false,
    userSelectedProviderId: null,
  };
}

const DEPENDENT_RESOURCE_KEYS = [
  'providers',
  'tokens',
  'paymentMethods',
] as const;

type DependentResourceKey = (typeof DEPENDENT_RESOURCE_KEYS)[number];

const DEPENDENT_RESOURCE_KEYS_SET = new Set<string>(DEPENDENT_RESOURCE_KEYS);

function getResourceState<TResourceType extends ResourceType>(
  state: Draft<RampsControllerState>,
  resourceType: TResourceType,
): Draft<RampsControllerState[TResourceType]> {
  switch (resourceType) {
    case 'countries':
      return state.countries as Draft<RampsControllerState[TResourceType]>;
    case 'providers':
      return state.providers as Draft<RampsControllerState[TResourceType]>;
    case 'tokens':
      return state.tokens as Draft<RampsControllerState[TResourceType]>;
    case 'paymentMethods':
      return state.paymentMethods as Draft<RampsControllerState[TResourceType]>;
    /* istanbul ignore next -- ResourceType is a closed internal union. */
    default:
      throw new Error(`Unsupported resource type: ${resourceType as string}`);
  }
}

function resetResource(
  state: Draft<RampsControllerState>,
  resourceType: DependentResourceKey,
  defaultResource: RampsControllerState[DependentResourceKey],
): void {
  const resource = getResourceState(state, resourceType);
  resource.data = defaultResource.data;
  resource.selected = defaultResource.selected;
  resource.isLoading = defaultResource.isLoading;
  resource.error = defaultResource.error;
  resource.errorKey = defaultResource.errorKey ?? null;
}

/**
 * Resets region-dependent resources (userRegion, providers, tokens, paymentMethods).
 * Mutates state in place; use from within controller update() for atomic updates.
 *
 * @param state - The state object to mutate.
 * @param options - Options for the reset.
 * @param options.clearUserRegionData - When true, sets userRegion to null (e.g. for full cleanup).
 */
function resetDependentResources(
  state: Draft<RampsControllerState>,
  options?: { clearUserRegionData?: boolean },
): void {
  if (options?.clearUserRegionData) {
    state.userRegion = null;
  }
  const defaultState = getDefaultRampsControllerState();
  for (const key of DEPENDENT_RESOURCE_KEYS) {
    resetResource(state, key, defaultState[key]);
  }
  state.providerAutoSelected = false;
  state.userSelectedProviderId = null;
}

// === MESSENGER ===

/**
 * Retrieves the state of the {@link RampsController}.
 */
export type RampsControllerGetStateAction = ControllerGetStateAction<
  typeof controllerName,
  RampsControllerState
>;

/**
 * Actions that {@link RampsControllerMessenger} exposes to other consumers.
 */
export type RampsControllerActions =
  | RampsControllerGetStateAction
  | RampsControllerMethodActions;

/**
 * Actions from other messengers that {@link RampsController} calls.
 */
type AllowedActions =
  | RemoteFeatureFlagControllerGetStateAction
  | RampsServiceGetDefaultRedirectCallbackUrlAction
  | RampsServiceGetGeolocationAction
  | RampsServiceGetCountriesAction
  | RampsServiceGetTokensAction
  | RampsServiceGetProvidersAction
  | RampsServiceGetPaymentMethodsAction
  | RampsServiceGetQuotesAction
  | RampsServiceGetBuyWidgetUrlAction
  | RampsServiceGetOrderAction
  | RampsServiceGetOrderFromCallbackAction
  | TransakServiceSetApiKeyAction
  | TransakServiceSetAccessTokenAction
  | TransakServiceClearAccessTokenAction
  | TransakServiceSendUserOtpAction
  | TransakServiceVerifyUserOtpAction
  | TransakServiceLogoutAction
  | TransakServiceGetUserDetailsAction
  | TransakServiceGetBuyQuoteAction
  | TransakServiceGetKycRequirementAction
  | TransakServiceGetAdditionalRequirementsAction
  | TransakServiceCreateOrderAction
  | TransakServiceGetOrderAction
  | TransakServiceGetUserLimitsAction
  | TransakServiceRequestOttAction
  | TransakServiceGeneratePaymentWidgetUrlAction
  | TransakServiceCreateWidgetUrlAction
  | TransakServiceSubmitPurposeOfUsageFormAction
  | TransakServicePatchUserAction
  | TransakServiceSubmitSsnDetailsAction
  | TransakServiceConfirmPaymentAction
  | TransakServiceGetTranslationAction
  | TransakServiceGetIdProofStatusAction
  | TransakServiceCancelOrderAction
  | TransakServiceCancelAllActiveOrdersAction
  | TransakServiceGetActiveOrdersAction
  | TransakServiceSubmitMicaConsentAction
  | TransakServiceSubmitSourceOfIncomeAction
  | TransakServiceSubmitAdditionalDetailsNationalityAction
  | NeoBankServiceGetAutorampAction
  | NeoBankServiceGetAutorampsAction
  | NeoBankServiceCreateAutorampAction
  | NeoBankServiceListAutorampTransactionsAction
  | NeoBankServiceGetCustomerAction
  | NeoBankServiceGetWalletRegistrationStatusAction
  | NeoBankServiceRegisterSelfHostedWalletAction
  | NeoBankServiceGetCustomerAbilitiesAction
  | NeoBankServiceGetFiatAddressesAction
  | NeoBankServiceGetPixAddressesAction
  | NeoBankServiceGetWithdrawalAutorampsAction
  | NeoBankServiceGetWithdrawalLimitAction
  | NeoBankServiceRegisterFiatAddressAction
  | NeoBankServiceRegisterPixAddressAction
  | NeoBankServiceCreateWithdrawalAutorampAction
  | NeoBankServiceGetWithdrawalAutorampAction
  | AuthenticationController.AuthenticationControllerGetSessionProfileAction
  | KeyringControllerSignPersonalMessageAction
  | KycControllerReadSessionStatusAction
  | KycControllerFetchSessionStatusOnceAction
  | KycControllerGetProviderFlowStatusAction
  | KycControllerHasCompletedVendorDisclaimersAction
  | KycControllerHasCompletedSessionDisclaimersAction
  | KycControllerClearStateAction
  | UserStorageController.UserStorageControllerGetStateAction
  | UserStorageController.UserStorageControllerPerformGetStorageAllFeatureEntriesAction
  | UserStorageController.UserStorageControllerPerformBatchSetStorageAction
  | AuthenticationController.AuthenticationControllerIsSignedInAction;

/**
 * Published when the state of {@link RampsController} changes.
 */
export type RampsControllerStateChangeEvent = ControllerStateChangeEvent<
  typeof controllerName,
  RampsControllerState
>;

/**
 * Published when a V2 order's status transitions.
 * Consumed by mobile's init layer for notifications and analytics.
 */
export type RampsControllerOrderStatusChangedEvent = {
  type: `${typeof controllerName}:orderStatusChanged`;
  payload: [{ order: RampsOrder; previousStatus: RampsOrderStatus }];
};

/**
 * Published when an autoramp's last-seen status changes after refresh or push.
 * Every transition is published so analytics can observe the full lifecycle;
 * `shouldNotify` distinguishes the subset the UI should surface to the user.
 */
export type RampsControllerAutorampStatusChangedEvent = {
  type: `${typeof controllerName}:autorampStatusChanged`;
  payload: [
    {
      autoramp: AutorampAccount;
      previousStatus: AutorampAccount['status'];
      shouldNotify: boolean;
    },
  ];
};

/**
 * One autoramp transaction that is new or whose status changed.
 * Passed to {@link RampsControllerOptions.trackAutorampTransactionStatusChanged}
 * after the record is written. `previousStatus` is omitted for a new id.
 */
export type AutorampTransactionStatusChangedPayload = {
  autorampId: string;
  transaction: AutorampTransactionSummary;
  previousStatus?: string;
};

/**
 * Events that {@link RampsControllerMessenger} exposes to other consumers.
 */
export type RampsControllerEvents =
  | RampsControllerStateChangeEvent
  | RampsControllerOrderStatusChangedEvent
  | RampsControllerAutorampStatusChangedEvent;

/**
 * Events from other messengers that {@link RampsController} subscribes to.
 */
type AllowedEvents = never;

/**
 * The messenger restricted to actions and events accessed by
 * {@link RampsController}.
 */
export type RampsControllerMessenger = Messenger<
  typeof controllerName,
  RampsControllerActions | AllowedActions,
  RampsControllerEvents | AllowedEvents
>;

/**
 * Configuration options for the RampsController.
 */
export type RampsControllerOptions = {
  /** The messenger suited for this controller. */
  messenger: RampsControllerMessenger;
  /** The desired state with which to initialize this controller. */
  state?: Partial<RampsControllerState>;
  /** Time to live for cached requests in milliseconds. Defaults to 15 minutes. */
  requestCacheTTL?: number;
  /** Maximum number of entries in the request cache. Defaults to 250. */
  requestCacheMaxSize?: number;
  /**
   * Host check for whether this controller may be used to reach the network.
   * Evaluated at the start of every gated method, so a denied call throws
   * `NETWORK_ACCESS_DENIED` before any state write or request, even when a
   * non-expired request-cache entry exists. Read already-fetched data from
   * controller state to render while access is denied.
   * Defaults to allowing network access.
   */
  isNetworkAccessAllowed?: () => boolean;
  /**
   * Optional callback for order-sync failures (full sync parse/fetch/merge and
   * incremental remote push/delete). Context never includes full order JSON.
   */
  onOrderSyncErroneousSituation?: (
    errorMessage: string,
    sentryContext?: Record<string, unknown>,
  ) => void;
  /**
   * Optional performance tracing callback used by order sync operations.
   */
  trace?: TraceCallback;
  /**
   * Optional callback for a new autoramp transaction or a status change.
   * Called after the transaction record is written. Omitted clients record
   * nothing.
   */
  trackAutorampTransactionStatusChanged?: (
    payload: AutorampTransactionStatusChangedPayload,
  ) => void;
};

// === HELPER FUNCTIONS ===

/**
 * Finds a country and state from a region code string.
 *
 * @param regionCode - The region code (e.g., "us-ca" or "us").
 * @param countries - Array of countries to search.
 * @returns UserRegion object with country and state, or null if not found.
 */
function findRegionFromCode(
  regionCode: string,
  countries: Country[],
): UserRegion | null {
  const normalizedCode = regionCode.toLowerCase().trim();
  const parts = normalizedCode.split('-');
  const countryCode = parts[0];
  const stateCode = parts[1];

  const country = countries.find((countryItem) => {
    if (countryItem.isoCode?.toLowerCase() === countryCode) {
      return true;
    }
    if (countryItem.id) {
      const id = countryItem.id.toLowerCase();
      if (id.startsWith('/regions/')) {
        const extractedCode = id.replace('/regions/', '').split('/')[0];
        return extractedCode === countryCode;
      }
      return id === countryCode || id.endsWith(`/${countryCode}`);
    }
    return false;
  });

  if (!country) {
    return null;
  }

  let state: State | null = null;
  if (stateCode && country.states) {
    state =
      country.states.find((stateItem) => {
        if (stateItem.stateId?.toLowerCase() === stateCode) {
          return true;
        }
        if (stateItem.id) {
          const stateId = stateItem.id.toLowerCase();
          if (
            stateId.includes(`-${stateCode}`) ||
            stateId.endsWith(`/${stateCode}`)
          ) {
            return true;
          }
        }
        return false;
      }) ?? null;
  }

  return {
    country,
    state,
    regionCode: normalizedCode,
  };
}

/**
 * Returns the internal MetaMask order code used for state lookups and polling.
 * Prefers the code embedded in the canonical order `id` path over `providerOrderId`,
 * which may contain the provider's native order identifier.
 *
 * @param orderOrId - Order fields or a full order id / order code string.
 * @returns The internal order code.
 */
export function getInternalOrderCode(
  orderOrId: Pick<RampsOrder, 'id' | 'providerOrderId'> | string,
): string {
  if (typeof orderOrId === 'string') {
    if (orderOrId.includes('/orders/')) {
      return orderOrId.split('/orders/')[1]?.trim() || '';
    }
    return orderOrId.trim();
  }

  const { id, providerOrderId } = orderOrId;
  if (id?.includes('/orders/')) {
    const code = id.split('/orders/')[1]?.trim();
    if (code) {
      return code;
    }
  }

  return providerOrderId?.trim() ?? '';
}

// === ORDER POLLING CONSTANTS ===

const DEFAULT_POLLING_INTERVAL_MS = 30_000;
const MAX_ERROR_COUNT = 5;

type OrderPollingMetadata = {
  lastTimeFetched: number;
  errorCount: number;
};

/**
 * Options for {@link RampsController.selectProviderForAsset}.
 */
export type SelectProviderForAssetOptions = {
  /**
   * Provider ids that win over order history (but not over the user's own
   * pick) when they offer the asset. The first one that offers it is chosen.
   * Ignored for a `null` asset.
   */
  aheadOfHistory?: string[];
  /** Completed buys from outside controller state, merged into history. */
  extraHistory?: RampsProviderHistoryEntry[];
  /** Provider ids to leave out, e.g. one that returned no payment methods. */
  excludeProviderIds?: string[];
};

// === CONTROLLER DEFINITION ===

const MESSENGER_EXPOSED_METHODS = [
  'executeRequest',
  'abortRequest',
  'getRequestState',
  'setUserRegion',
  'setSelectedProvider',
  'setSelectedProviderForAsset',
  'selectProviderForAsset',
  'init',
  'getCountries',
  'getTokens',
  'setSelectedToken',
  'getCanonicalAssetId',
  'getProviders',
  'getPaymentMethods',
  'getPaymentMethodsForContext',
  'setSelectedPaymentMethod',
  'getQuotes',
  'getQuoteWithFees',
  'addOrder',
  'removeOrder',
  'addAutoramp',
  'createAutoramp',
  'hydrateVbaOnboarding',
  'removeAutoramp',
  'registerMoneyAccountWallet',
  'markAutorampAsNotified',
  'applyAutorampStatusFromPush',
  'refreshAutoramp',
  'refreshAutoramps',
  'refreshAutorampTransactions',
  'refreshCustomerAbilities',
  'refreshWithdrawalState',
  'loadWithdrawalState',
  'addUsBankWithdrawalAccount',
  'addPixWithdrawalAccount',
  'startOrderPolling',
  'stopOrderPolling',
  'getBuyWidgetData',
  'getFallbackBuyWidgetData',
  'addPrecreatedOrder',
  'getOrder',
  'getOrderFromCallback',
  'transakSetApiKey',
  'transakSetAccessToken',
  'transakClearAccessToken',
  'transakSetAuthenticated',
  'transakResetState',
  'transakSendUserOtp',
  'transakVerifyUserOtp',
  'transakLogout',
  'transakGetUserDetails',
  'transakGetBuyQuote',
  'transakGetKycRequirement',
  'transakGetAdditionalRequirements',
  'transakCreateOrder',
  'transakGetOrder',
  'transakGetUserLimits',
  'transakRequestOtt',
  'transakGeneratePaymentWidgetUrl',
  'transakCreateWidgetUrl',
  'transakSubmitPurposeOfUsageForm',
  'transakPatchUser',
  'transakSubmitSsnDetails',
  'transakConfirmPayment',
  'transakGetTranslation',
  'transakGetIdProofStatus',
  'transakCancelOrder',
  'transakCancelAllActiveOrders',
  'transakGetActiveOrders',
  'transakSubmitMicaConsent',
  'transakSubmitSourceOfIncome',
  'transakSubmitAdditionalDetailsNationality',
  'syncOrdersWithUserStorage',
] as const;

/**
 * Manages cryptocurrency on/off ramps functionality.
 */
/**
 * The state fields {@link contextStillMatches} reads, narrowed rather than
 * taking `RampsControllerState`. Callers pass Immer's deep `WritableDraft`, and
 * checking that against the full state type exceeds the type instantiation
 * depth limit on declaration emit (TS2589), even though `tsc --noEmit` accepts
 * it.
 */
type ContextGuardState = {
  userRegion: { regionCode?: string } | null;
  tokens: { selected: { assetId: string } | null };
  providers: { selected: { id: string } | null };
};

/**
 * Whether controller state still describes the context a payment-method
 * request was issued for, so a completed request may write the Buy catalog.
 *
 * Compared at commit time rather than against a snapshot, so an older request
 * that returns after the context moved on is dropped.
 *
 * @param state - Controller state at commit time.
 * @param context - The context the request was issued for.
 * @param context.region - Normalized region code.
 * @param context.assetId - Canonicalized CAIP-19 asset id.
 * @param context.providerId - Trimmed provider id, or an empty string.
 * @returns Whether the write may proceed.
 */
function contextStillMatches(
  state: ContextGuardState,
  context: { region: string; assetId: string; providerId: string },
): boolean {
  return (
    state.userRegion?.regionCode?.trim().toLowerCase() === context.region &&
    normalizeRampsAssetId(state.tokens.selected?.assetId ?? '') ===
      context.assetId &&
    (state.providers.selected?.id.trim() ?? '') === context.providerId
  );
}

/**
 * Provider codes that identify Transak's native (non-aggregator) integration,
 * in the bare form produced by {@link normalizeHeadlessProviderId}.
 */
const NATIVE_TRANSAK_PROVIDER_CODES = [
  'transak-native',
  'transak-native-staging',
];

/**
 * Coerces a quote fee value to a non-negative BigNumber, treating a missing or
 * invalid value as zero.
 *
 * @param value - Raw fee value from a quote.
 * @returns The fee as a non-negative BigNumber.
 */
function getSafeRampsFee(value: number | string | undefined): BigNumber {
  const fee = new BigNumber(value ?? 0);
  return fee.isFinite() && fee.isGreaterThanOrEqualTo(0)
    ? fee
    : new BigNumber(0);
}

/** EVM ERC-20 CAIP-19. Hex case is not part of the address. */
const EIP155_ERC20_ASSET_ID = /^eip155:\d+\/erc20:0x[0-9a-fA-F]{40}$/u;

function isEip155Erc20AssetId(assetId: string | undefined): assetId is string {
  return typeof assetId === 'string' && EIP155_ERC20_ASSET_ID.test(assetId);
}

export class RampsController extends BaseController<
  typeof controllerName,
  RampsControllerState,
  RampsControllerMessenger
> {
  /**
   * Default TTL for cached requests.
   */
  readonly #requestCacheTTL: number;

  /**
   * Maximum number of entries in the request cache.
   */
  readonly #requestCacheMaxSize: number;

  readonly #isNetworkAccessAllowed: () => boolean;

  readonly #onOrderSyncErroneousSituation?: (
    errorMessage: string,
    sentryContext?: Record<string, unknown>,
  ) => void;

  readonly #trace?: TraceCallback;

  readonly #trackAutorampTransactionStatusChanged?: (
    payload: AutorampTransactionStatusChangedPayload,
  ) => void;

  /**
   * Map of pending requests for deduplication.
   * Key is the cache key, value is the pending request with abort controller.
   */
  readonly #pendingRequests: Map<string, PendingRequest> = new Map();

  /**
   * Count of in-flight requests per resource type.
   * Used so isLoading is only cleared when the last request for that resource finishes.
   */
  readonly #pendingResourceCount: Map<ResourceType, number> = new Map();

  /**
   * Monotonic generation per resource type used to invalidate stale in-flight
   * requests after region/token/provider dependent-resource resets.
   */
  readonly #pendingResourceGeneration: Map<ResourceType, number> = new Map();

  readonly #orderPollingMeta: Map<string, OrderPollingMetadata> = new Map();

  #orderPollingTimer: ReturnType<typeof setInterval> | null = null;

  #isPolling = false;

  #initPromise: Promise<void> | null = null;

  /**
   * In-flight `hydrateVbaOnboarding` runs, keyed by wallet and requested route.
   * Only calls that ask about the same route share a run: the run's
   * `autorampStatus` depends on that route, so a joined call must not be
   * answered with another route's result. The key leaves out `refreshKyc` and
   * `refreshAutoramps`, which a joined call has always had ignored.
   */
  readonly #vbaOnboardingHydrations = new Map<
    string,
    Promise<VbaOnboardingSnapshot>
  >();

  /**
   * Wallets this session already listed autoramps for, to learn the fiat and
   * destination of their stored routes, so an unknown route does not cost a
   * GET on every hydration. Keyed by wallet because hydration is per wallet,
   * and cleared when the VBA state is cleared for another profile.
   */
  readonly #autorampRouteRefreshAttempted = new Set<string>();

  /**
   * In-flight autoramp list fetch and apply. Callers share it so two
   * hydrations starting at once replace the cursor once, instead of each
   * applying a list that can be missing a row the other just learned.
   */
  #autorampListReplace: Promise<void> | null = null;

  /**
   * In-flight `refreshWithdrawalState` fetch, shared by overlapping calls.
   */
  #withdrawalStateRefresh: Promise<WithdrawalStateSnapshot> | null = null;

  /**
   * In-flight `loadWithdrawalState` run and the payout currencies it covers,
   * shared by overlapping calls for those currencies.
   */
  #withdrawalStateLoad: {
    promise: Promise<WithdrawalStateLoadResult>;
    currencies: ReadonlySet<NeoBankPayoutCurrency>;
  } | null = null;

  /**
   * Bumped when the VBA state is cleared for another profile, so a withdrawal
   * fetch started before that is not stored.
   */
  #withdrawalStateGeneration = 0;

  /**
   * In-flight withdrawal account adds, keyed by the account they save, shared
   * by overlapping calls. Each entry is removed when its add settles.
   */
  readonly #withdrawalAccountAdds = new Map<
    string,
    Promise<AddWithdrawalAccountResult>
  >();

  /**
   * Saved accounts a load created an autoramp for, or whose autoramp
   * MoonPay's limit refused, so a load does not ask again until the profile
   * changes.
   */
  readonly #withdrawalResumeDone = new Set<string>();

  /**
   * In-flight `refreshAutorampTransactions` calls, keyed by autoramp id.
   * Concurrent refreshes for one autoramp share one request.
   */
  readonly #autorampTransactionRefreshes = new Map<
    string,
    Promise<AutorampTransactionSummary[]>
  >();

  /**
   * Semaphore that prevents sync feedback loops while applying remote order changes.
   */
  #isOrderSyncingInProgress = false;

  /**
   * Whether the full sync is applying its own local state changes.
   */
  #isApplyingOrderSyncChanges = false;

  /**
   * Orders deleted locally while a full sync held the semaphore.
   */
  readonly #pendingRemoteDeletes: Map<string, RampsOrder> = new Map();

  /**
   * Coalesces overlapping `syncOrdersWithUserStorage` calls into a follow-up run.
   */
  #orderSyncQueued = false;

  #orderSyncPromise: Promise<void> | null = null;

  /**
   * Whether a full order sync is currently applying remote changes.
   *
   * @returns Whether order sync is in progress.
   */
  get isOrderSyncingInProgress(): boolean {
    return this.#isOrderSyncingInProgress;
  }

  /**
   * Sets the order-syncing-in-progress semaphore.
   * Used by the order-syncing module; hosts should not call this.
   *
   * @param value - Whether sync is in progress.
   * @internal
   */
  setIsOrderSyncingInProgress(value: boolean): void {
    this.#isOrderSyncingInProgress = value;
  }

  /**
   * Distinguishes full sync's own state changes from external mutations.
   *
   * @param value - Whether sync changes are being applied.
   * @internal
   */
  setIsApplyingOrderSyncChanges(value: boolean): void {
    this.#isApplyingOrderSyncChanges = value;
  }

  /**
   * Returns orders deleted while a full sync was in progress.
   * Used by the order-syncing module.
   *
   * @returns Pending deletes for remote tombstone upload.
   * @internal
   */
  getPendingRemoteDeletes(): RampsOrder[] {
    return [...this.#pendingRemoteDeletes.values()];
  }

  /**
   * Clears deletes whose tombstones were successfully persisted. A delete
   * replaced while a write was in flight remains pending.
   *
   * @param orders - Deletes included in a successful remote write.
   * @internal
   */
  acknowledgePendingRemoteDeletes(orders: RampsOrder[]): void {
    for (const order of orders) {
      const key = getInternalOrderCode(order);
      if (key && this.#pendingRemoteDeletes.get(key) === order) {
        this.#pendingRemoteDeletes.delete(key);
      }
    }
  }

  /**
   * Clears the pending resource count map. Used only in tests to exercise the
   * defensive path when get() returns undefined in the finally block.
   *
   * @internal
   */
  clearPendingResourceCountForTest(): void {
    this.#pendingResourceCount.clear();
  }

  #clearPendingResourceCountForDependentResources(): void {
    for (const resourceType of DEPENDENT_RESOURCE_KEYS) {
      this.#pendingResourceCount.delete(resourceType);
      const generation = this.#pendingResourceGeneration.get(resourceType) ?? 0;
      this.#pendingResourceGeneration.set(resourceType, generation + 1);
    }
  }

  #abortDependentRequests(): void {
    for (const [cacheKey, pending] of this.#pendingRequests.entries()) {
      if (
        pending.resourceType &&
        DEPENDENT_RESOURCE_KEYS_SET.has(pending.resourceType)
      ) {
        pending.abortController.abort();
        this.#pendingRequests.delete(cacheKey);
        this.#removeRequestState(cacheKey);
      }
    }
  }

  /**
   * Throws before any request bookkeeping or state write when the host has
   * revoked network access. Cache entries are not served while denied.
   * Callers match on `errorKey`, never the message.
   */
  #assertNetworkAccessAllowed(): void {
    if (!this.#isNetworkAccessAllowed()) {
      throw Object.assign(
        new Error('Ramps network access is not allowed by the host.'),
        { errorKey: RAMPS_ERROR_CODES.NETWORK_ACCESS_DENIED },
      );
    }
  }

  /**
   * Constructs a new {@link RampsController}.
   *
   * @param args - The constructor arguments.
   * @param args.messenger - The messenger suited for this controller.
   * @param args.state - The desired state with which to initialize this
   * controller. Missing properties will be filled in with defaults.
   * @param args.requestCacheTTL - Time to live for cached requests in milliseconds.
   * @param args.requestCacheMaxSize - Maximum number of entries in the request cache.
   * @param args.isNetworkAccessAllowed - Host check for network access. Defaults to allowing access.
   * @param args.onOrderSyncErroneousSituation - Optional order-sync error reporter.
   * @param args.trace - Optional performance tracing callback for order sync.
   * @param args.trackAutorampTransactionStatusChanged - Optional callback for a new autoramp transaction or a status change.
   */
  constructor({
    messenger,
    state = {},
    requestCacheTTL = DEFAULT_REQUEST_CACHE_TTL,
    requestCacheMaxSize = DEFAULT_REQUEST_CACHE_MAX_SIZE,
    isNetworkAccessAllowed = allowNetworkAccess,
    onOrderSyncErroneousSituation,
    trace,
    trackAutorampTransactionStatusChanged,
  }: RampsControllerOptions) {
    super({
      messenger,
      metadata: rampsControllerMetadata,
      name: controllerName,
      state: {
        ...getDefaultRampsControllerState(),
        ...state,
        // Always reset requests cache on initialization (non-persisted)
        requests: {},
      },
    });

    this.#requestCacheTTL = requestCacheTTL;
    this.#requestCacheMaxSize = requestCacheMaxSize;
    this.#isNetworkAccessAllowed = isNetworkAccessAllowed;
    this.#onOrderSyncErroneousSituation = onOrderSyncErroneousSituation;
    this.#trace = trace;
    this.#trackAutorampTransactionStatusChanged =
      trackAutorampTransactionStatusChanged;

    this.messenger.registerMethodActionHandlers(
      this,
      MESSENGER_EXPOSED_METHODS,
    );
  }

  /**
   * Resolves the Headless Buy all-providers feature flag: whether widening is
   * enabled, and the provider-id allowlist the widened pick is restricted to
   * (if the flag's object payload carries one).
   *
   * Reads `RemoteFeatureFlagController` state through the messenger on every
   * call, so a remote flag fetch or a local dev override takes effect at
   * runtime without reconstructing the controller. The single read keeps the
   * enabled bit and the allowlist consistent even if the flag changes while a
   * quote request is in flight. Key lookup, local-override merging, and value
   * coercion live in the shared `isHeadlessAllProvidersEnabled` /
   * `getHeadlessProviderAllowlist` helpers so UI consumers resolve the flag
   * identically. Fails closed: when `RemoteFeatureFlagController:getState` is
   * not wired up, quoting stays native-only.
   *
   * @returns The enabled bit and the optional provider-id allowlist.
   */
  #resolveAllProvidersFlag(): {
    enabled: boolean;
    allowlist?: string[];
  } {
    try {
      const remoteFeatureFlagState = this.messenger.call(
        'RemoteFeatureFlagController:getState',
      );
      return {
        enabled: isHeadlessAllProvidersEnabled(remoteFeatureFlagState),
        allowlist: getHeadlessProviderAllowlist(remoteFeatureFlagState),
      };
    } catch {
      return { enabled: false };
    }
  }

  /**
   * Executes a request with caching, deduplication, and at most one in-flight
   * request per resource type.
   *
   * 1. **Same cache key in flight** – If a request with this cache key is
   *    already pending, returns that promise (deduplication; no second request).
   *
   * 2. **Cache hit** – If valid, non-expired data exists in state.requests for
   *    this key and forceRefresh is not set, returns that data without fetching.
   *
   * 3. **New request** – Creates an AbortController and fires the fetcher.
   *    If options.resourceType is set, tags the pending request with that
   *    resource type (so #abortDependentRequests can cancel it on region
   *    change or cleanup) and ref-counts resource-level loading state.
   *    On success or error, updates request state and resource error;
   *    in finally, clears resource loading only if this request was not
   *    aborted.
   *
   * @param cacheKey - Unique identifier for this request (e.g. from createCacheKey).
   * @param fetcher - Async function that performs the fetch. Receives an AbortSignal
   *   that is aborted when this request is superseded by another for the same resource.
   * @param options - Optional forceRefresh, ttl, and resourceType for loading/error state.
   * @returns The result of the request (from cache, joined promise, or fetcher).
   */
  async executeRequest<TResult>(
    cacheKey: string,
    fetcher: (signal: AbortSignal) => Promise<TResult>,
    options?: ExecuteRequestOptions,
  ): Promise<TResult> {
    // Also guarded here so callers of the exposed
    // `RampsController:executeRequest` action cannot bypass the host gate.
    this.#assertNetworkAccessAllowed();

    // Get TTL for verifying cache expiration
    const ttl = options?.ttl ?? this.#requestCacheTTL;

    // DEDUPLICATION:
    // Check if a request is already in flight for this cache key
    // If so, return the original promise for that request
    const pending = this.#pendingRequests.get(cacheKey);
    if (pending) {
      return pending.promise as Promise<TResult>;
    }

    // CACHE HIT:
    // If cache is not expired, return the cached data
    if (!options?.forceRefresh) {
      const cached = this.state.requests[cacheKey];
      if (cached && !isCacheExpired(cached, ttl)) {
        return cached.data as TResult;
      }
    }

    // Create a new abort controller for this request
    // Record the time the request was started
    const abortController = new AbortController();
    const lastFetchedAt = Date.now();
    const { resourceType } = options ?? {};
    const resourceGeneration = resourceType
      ? (this.#pendingResourceGeneration.get(resourceType) ?? 0)
      : undefined;

    // Update state to loading
    this.#updateRequestState(cacheKey, createLoadingState());

    // Set resource-level loading state (only on cache miss). Ref-count so concurrent
    // requests for the same resource type (different cache keys) keep isLoading true.
    if (resourceType) {
      const count = this.#pendingResourceCount.get(resourceType) ?? 0;
      this.#pendingResourceCount.set(resourceType, count + 1);
      if (count === 0) {
        this.#setResourceLoading(resourceType, true);
      }
    }

    // Create the fetch promise
    const promise = (async (): Promise<TResult> => {
      try {
        const data = await fetcher(abortController.signal);

        if (abortController.signal.aborted) {
          throw new Error('Request was aborted');
        }

        this.#updateRequestState(
          cacheKey,
          createSuccessState(data as Json, lastFetchedAt),
        );

        if (resourceType) {
          const isCurrent =
            !options?.isResultCurrent || options.isResultCurrent();
          if (isCurrent) {
            this.#setResourceError(resourceType, null);
          }
        }
        return data;
      } catch (error) {
        if (abortController.signal.aborted) {
          throw error;
        }

        const { errorInfo, normalizedError } = getNormalizedRampsError(error);
        this.#updateRequestState(
          cacheKey,
          createErrorState(
            errorInfo.message,
            lastFetchedAt,
            errorInfo.errorKey,
          ),
        );
        if (resourceType) {
          const isCurrent =
            !options?.isResultCurrent || options.isResultCurrent();
          if (isCurrent) {
            this.#setResourceError(resourceType, errorInfo);
          }
        }
        throw normalizedError;
      } finally {
        if (
          this.#pendingRequests.get(cacheKey)?.abortController ===
          abortController
        ) {
          this.#pendingRequests.delete(cacheKey);
        }

        // Clear resource-level loading state only when no requests for this resource remain
        if (resourceType && !abortController.signal.aborted) {
          const currentGeneration =
            this.#pendingResourceGeneration.get(resourceType) ?? 0;
          if (currentGeneration === resourceGeneration) {
            const count = this.#pendingResourceCount.get(resourceType) ?? 0;
            const next = Math.max(0, count - 1);
            if (next === 0) {
              this.#pendingResourceCount.delete(resourceType);
              this.#setResourceLoading(resourceType, false);
            } else {
              this.#pendingResourceCount.set(resourceType, next);
            }
          }
        }
      }
    })();

    this.#pendingRequests.set(cacheKey, {
      promise,
      abortController,
      resourceType,
    });

    return promise;
  }

  /**
   * Aborts a pending request if one exists.
   *
   * @param cacheKey - The cache key of the request to abort.
   * @returns True if a request was aborted.
   */
  abortRequest(cacheKey: string): boolean {
    const pending = this.#pendingRequests.get(cacheKey);
    if (pending) {
      pending.abortController.abort();
      this.#pendingRequests.delete(cacheKey);
      this.#removeRequestState(cacheKey);
      return true;
    }
    return false;
  }

  /**
   * Mutates state.requests inside update(); cast is centralized here.
   *
   * @param fn - Callback that mutates the requests record.
   */
  #mutateRequests(
    fn: (requests: Record<string, RequestState | undefined>) => void,
  ): void {
    this.update((state) => {
      const requests = state.requests as unknown as Record<
        string,
        RequestState | undefined
      >;
      fn(requests);
    });
  }

  #removeRequestState(cacheKey: string): void {
    this.#mutateRequests((requests) => {
      delete requests[cacheKey];
    });
  }

  #cleanupState(): void {
    this.#abortDependentRequests();
    this.#clearPendingResourceCountForDependentResources();
    this.update((state) =>
      resetDependentResources(state, { clearUserRegionData: true }),
    );
  }

  #requireRegion(): string {
    const regionCode = this.state.userRegion?.regionCode;
    if (!regionCode) {
      throw new Error(
        'Region is required. Cannot proceed without valid region information.',
      );
    }
    return regionCode;
  }

  #isRegionCurrent(normalizedRegion: string): boolean {
    const current = this.state.userRegion?.regionCode;
    return current === undefined || current === normalizedRegion;
  }

  #isTokenCurrent(normalizedAssetId: string): boolean {
    const current = this.state.tokens.selected?.assetId ?? '';
    return current === normalizedAssetId;
  }

  #isProviderCurrent(normalizedProviderId: string): boolean {
    const current = this.state.providers.selected?.id ?? '';
    return current === normalizedProviderId;
  }

  /**
   * Updates a single field (isLoading or error) on a resource state.
   * All resources share the same ResourceState structure, so we use
   * dynamic property access to avoid duplicating switch statements.
   *
   * @param resourceType - The type of resource.
   * @param field - The field to update ('isLoading' or 'error').
   * @param value - The value to set.
   */
  #updateResourceField(
    resourceType: ResourceType,
    field: 'isLoading' | 'error' | 'errorKey',
    value: boolean | string | RampsErrorCode | null,
  ): void {
    this.update((state) => {
      const resource = getResourceState(state, resourceType);
      (resource as Record<string, unknown>)[field] = value;
    });
  }

  /**
   * Sets the loading state for a resource type.
   *
   * @param resourceType - The type of resource.
   * @param loading - Whether the resource is loading.
   */
  #setResourceLoading(resourceType: ResourceType, loading: boolean): void {
    this.#updateResourceField(resourceType, 'isLoading', loading);
  }

  /**
   * Sets the error state for a resource type.
   *
   * @param resourceType - The type of resource.
   * @param errorInfo - The error info, or null to clear.
   */
  #setResourceError(
    resourceType: ResourceType,
    errorInfo: RampsErrorInfo | null,
  ): void {
    this.update((state) => {
      const resource = getResourceState(state, resourceType);
      resource.error = errorInfo?.message ?? null;
      resource.errorKey = errorInfo?.errorKey ?? null;
    });
  }

  /**
   * Gets the state of a specific cached request.
   *
   * @param cacheKey - The cache key to look up.
   * @returns The request state, or undefined if not cached.
   */
  getRequestState(cacheKey: string): RequestState | undefined {
    return this.state.requests[cacheKey];
  }

  /**
   * Updates the state for a specific request.
   *
   * @param cacheKey - The cache key.
   * @param requestState - The new state for the request.
   */
  #updateRequestState(cacheKey: string, requestState: RequestState): void {
    const maxSize = this.#requestCacheMaxSize;
    const ttl = this.#requestCacheTTL;
    this.#mutateRequests((requests) => {
      requests[cacheKey] = requestState;
      const keys = Object.keys(requests);
      for (const key of keys) {
        const entry = requests[key];
        if (
          entry?.status === RequestStatus.SUCCESS &&
          isCacheExpired(entry, ttl)
        ) {
          delete requests[key];
        }
      }
      const remainingKeys = Object.keys(requests);
      if (remainingKeys.length > maxSize) {
        const sortedKeys = remainingKeys.sort((a, b) => {
          const aTime = requests[a]?.timestamp ?? 0;
          const bTime = requests[b]?.timestamp ?? 0;
          return aTime - bTime;
        });
        const entriesToRemove = remainingKeys.length - maxSize;
        for (let i = 0; i < entriesToRemove; i++) {
          const keyToRemove = sortedKeys[i];
          if (keyToRemove) {
            delete requests[keyToRemove];
          }
        }
      }
    });
  }

  /**
   * Sets the user's region manually (without fetching geolocation).
   * This allows users to override the detected region.
   *
   * @param region - The region code to set (e.g., "US-CA").
   * @param options - Options for cache behavior.
   * @returns The user region object.
   */
  async setUserRegion(
    region: string,
    options?: ExecuteRequestOptions,
  ): Promise<UserRegion> {
    const normalizedRegion = region.toLowerCase().trim();

    try {
      const countriesData = this.state.countries.data;
      if (!countriesData || countriesData.length === 0) {
        this.#cleanupState();
        throw new Error(
          'No countries found. Cannot set user region without valid country information.',
        );
      }

      const userRegion = findRegionFromCode(normalizedRegion, countriesData);

      if (!userRegion) {
        this.#cleanupState();
        throw new Error(
          `Region "${normalizedRegion}" not found in countries data. Cannot set user region without valid country information.`,
        );
      }

      const regionChanged =
        Boolean(options?.forceRefresh) ||
        normalizedRegion !== this.state.userRegion?.regionCode;

      if (regionChanged) {
        // Note: we intentionally do NOT abort in-flight requests here.
        // Aborting causes data loss during rapid region switching (e.g.
        // user taps France → Finland → France quickly). Instead we let
        // old requests complete naturally; isResultCurrent guards in
        // getProviders/getPaymentMethods discard stale results.
        this.#clearPendingResourceCountForDependentResources();
      }
      this.update((state) => {
        if (regionChanged) {
          resetDependentResources(state);
        }
        state.userRegion = userRegion;
      });

      return userRegion;
    } catch (error) {
      this.#cleanupState();
      throw error;
    }
  }

  /**
   * Sets the user's selected provider.
   *
   * Accepts either a Provider object (stored directly) or a provider ID
   * string (looked up from state). The object form is preferred when the
   * caller already has the full data (e.g. from React Query cache).
   *
   * @param providerOrId - A Provider object, a provider ID string (e.g., "/providers/moonpay"), or null to clear.
   * @param options - Optional settings for the selection.
   * @param options.autoSelected - When true, marks the provider as system-guessed
   *   (soft selection). The UI will silently auto-switch on token conflict instead
   *   of showing the "Token Not Available" modal. Defaults to false.
   * @param options.userSelected - When true, also records the provider as the
   *   user's own pick ({@link RampsControllerState.userSelectedProviderId}).
   *   Defaults to false. Passing `null` as the provider always clears the pick.
   */
  setSelectedProvider(
    providerOrId: string | Provider | null,
    options?: { autoSelected?: boolean; userSelected?: boolean },
  ): void {
    if (providerOrId === null) {
      this.update((state) => {
        state.providers.selected = null;
        state.providerAutoSelected = false;
        state.userSelectedProviderId = null;
      });
      return;
    }

    this.#requireRegion();

    // If a full Provider object is passed, store it directly (avoids
    // depending on state.providers.data being populated).
    const provider =
      typeof providerOrId === 'string'
        ? this.state.providers.data?.find((prov) => prov.id === providerOrId)
        : providerOrId;

    if (provider) {
      this.update((state) => {
        state.providers.selected = provider;
        state.providerAutoSelected = options?.autoSelected ?? false;
        if (options?.userSelected) {
          state.userSelectedProviderId = provider.id;
        }
      });
    }
  }

  /**
   * Switches to the preferred provider in state that serves the given asset,
   * when the currently selected provider does not.
   *
   * This is the controller-level equivalent of UB2's BuildQuote tier-1
   * silent-switch effect and MMPay's `useEnsureCompatibleProvider` hook: it
   * keeps provider-asset compatibility logic in one place rather than
   * duplicating `providerServesAsset` + find-and-switch across multiple UI
   * layers.
   *
   * The compatibility check prefers the current provider's entry in
   * `providers.data` over the `providers.selected` copy, which can be stale
   * once a fresh providers list arrives.
   *
   * Among the providers that serve the asset, the new selection is:
   * 1. The first provider the user has completed an order with before (most
   *    recent first). This keeps an existing KYC relationship instead of
   *    moving the user to a new provider.
   * 2. Otherwise the first provider in `providers.data` (API ranking order).
   *
   * No-op when:
   * - `providers.data` is empty (providers not yet loaded)
   * - the currently selected provider already serves the asset
   * - no provider in the list serves the asset (no safe fallback)
   *
   * @param assetId - CAIP-19 asset id of the deposit asset.
   * @param options - Optional settings forwarded to `setSelectedProvider`.
   * @param options.autoSelected - When true, marks the new selection as
   *   system-guessed (soft selection). Defaults to true.
   * @returns `true` if the selected provider was changed, `false` otherwise.
   */
  setSelectedProviderForAsset(
    assetId: string,
    options?: { autoSelected?: boolean },
  ): boolean {
    const providers = this.state.providers.data;
    if (!providers?.length) {
      return false;
    }

    const selectedId = this.state.providers.selected?.id;
    const currentProvider =
      providers.find((provider) => provider.id === selectedId) ??
      this.state.providers.selected;
    if (currentProvider && providerServesAsset(currentProvider, assetId)) {
      return false;
    }

    const compatible = providers.filter(
      (provider) =>
        provider.id !== selectedId && providerServesAsset(provider, assetId),
    );
    if (compatible.length === 0) {
      return false;
    }

    const [preferred] = getPreviouslyUsedProviders({
      providers: compatible,
      orders: this.state.orders,
    });

    this.setSelectedProvider(preferred ?? compatible[0], {
      autoSelected: true,
      ...options,
    });
    return true;
  }

  /**
   * Selects the provider for the given asset and returns its id.
   *
   * Among the providers in `providers.data` that offer the asset (minus
   * `excludeProviderIds`), the first match wins:
   * 1. The user's own pick ({@link RampsControllerState.userSelectedProviderId}).
   * 2. The first provider in `aheadOfHistory`.
   * 3. The provider of the most recent completed buy, across all accounts,
   *    from controller orders plus `extraHistory`.
   * 4. The first provider in API ranking order.
   *
   * With a `null` asset (no token chosen yet) every provider is a candidate
   * and step 2 is skipped, since that list only applies to assets its
   * providers offer.
   *
   * The selection is marked auto-selected unless it is the user's own pick.
   * The user's pick is kept when another provider is chosen, so it comes back
   * on the next asset it offers.
   *
   * @param assetId - CAIP-19 asset id the user is buying, or `null`.
   * @param options - Optional inputs.
   * @param options.aheadOfHistory - Provider ids that win over history.
   * @param options.extraHistory - Completed buys from outside controller state.
   * @param options.excludeProviderIds - Provider ids to leave out.
   * @returns The selected provider id, or `null` when providers are not loaded
   *   or none offers the asset (the selection is left unchanged).
   */
  selectProviderForAsset(
    assetId: string | null,
    options?: SelectProviderForAssetOptions,
  ): string | null {
    const providers = this.state.providers.data;
    if (!providers?.length) {
      return null;
    }

    const excluded = new Set(
      (options?.excludeProviderIds ?? []).map(normalizeHeadlessProviderId),
    );
    const candidates = providers.filter(
      (provider) =>
        !excluded.has(normalizeHeadlessProviderId(provider.id)) &&
        (assetId === null || providerServesAsset(provider, assetId)),
    );
    if (candidates.length === 0) {
      return null;
    }

    const { userSelectedProviderId } = this.state;
    const userPick = userSelectedProviderId
      ? findFirstProviderById(candidates, [userSelectedProviderId])
      : undefined;
    const aheadOfHistory =
      assetId === null ? [] : (options?.aheadOfHistory ?? []);
    const [previouslyUsed] = getPreviouslyUsedProviders({
      providers: candidates,
      orders: this.state.orders,
      extraHistory: options?.extraHistory,
    });
    const chosen =
      userPick ??
      findFirstProviderById(candidates, aheadOfHistory) ??
      previouslyUsed ??
      candidates[0];
    const autoSelected = chosen !== userPick;

    // Compared by reference so a stale copy of the same provider is replaced
    // once a fresh provider list has arrived.
    if (
      this.state.providers.selected !== chosen ||
      this.state.providerAutoSelected !== autoSelected
    ) {
      this.update((state) => {
        state.providers.selected = chosen;
        state.providerAutoSelected = autoSelected;
      });
    }
    return chosen.id;
  }

  /**
   * Initializes the controller by fetching the user's region from geolocation.
   * This should be called once at app startup to set up the initial region.
   *
   * Idempotent: subsequent calls return the same promise unless forceRefresh is set.
   * Force-refetches the countries catalog on startup (bypassing the in-session
   * request cache) so region preset amounts stay current. The catalog is not
   * persisted, so a cold start always re-fetches it regardless. Skips
   * geolocation when userRegion already exists.
   *
   * @param options - Options for cache behavior. forceRefresh bypasses idempotency and re-runs the full flow.
   * @returns Promise that resolves when initialization is complete.
   */
  async init(options?: ExecuteRequestOptions): Promise<void> {
    this.#assertNetworkAccessAllowed();
    if (!options?.forceRefresh && this.#initPromise !== null) {
      return this.#initPromise;
    }

    if (options?.forceRefresh) {
      this.#initPromise = null;
    }

    const initPromise = this.#runInit(options).then(
      () => undefined,
      (error) => {
        if (this.#initPromise === initPromise) {
          this.#initPromise = null;
        }
        throw error;
      },
    );
    this.#initPromise = initPromise;
    return initPromise;
  }

  async #runInit(options?: ExecuteRequestOptions): Promise<void> {
    // Force-refetch the catalog on startup so region preset amounts stay
    // current, bypassing the in-session request cache. The catalog is not
    // persisted, so a cold start always re-fetches it regardless.
    await this.getCountries({ ...options, forceRefresh: true });

    // Always prefer the user's persisted region. Geolocation is only used to
    // seed the initial value; once the user (or a prior init) has set a region
    // we must respect that choice — even on forceRefresh.
    const persistedRegionCode = this.state.userRegion?.regionCode;
    const regionCode =
      persistedRegionCode ??
      (await this.messenger.call('RampsService:getGeolocation'));

    if (!regionCode) {
      throw new Error(
        'Failed to fetch geolocation. Cannot initialize controller without valid region information.',
      );
    }

    // For an already-persisted region, getCountries() has already re-synced it
    // from the fresh catalog (see #syncUserRegionFromCountriesCatalog). Calling
    // setUserRegion here would re-validate against that catalog and, if it is
    // momentarily empty or no longer lists the region (e.g. a transient/partial
    // catalog response or a region with no current provider coverage), throw and
    // wipe the persisted region via #cleanupState. Preserve the existing region
    // instead; only resolve a brand-new region (from geolocation) strictly.
    if (persistedRegionCode) {
      return;
    }

    await this.setUserRegion(regionCode, options);
  }

  /**
   * Re-applies `userRegion` from the current countries catalog so preset
   * amounts and support flags stay in sync after a catalog refresh.
   */
  #syncUserRegionFromCountriesCatalog(): void {
    const regionCode = this.state.userRegion?.regionCode;
    if (!regionCode) {
      return;
    }

    const countriesData = this.state.countries.data;
    if (!countriesData.length) {
      return;
    }

    const userRegion = findRegionFromCode(regionCode, countriesData);
    if (!userRegion) {
      return;
    }

    this.update((state) => {
      state.userRegion = userRegion;
    });
  }

  /**
   * Fetches the list of supported countries.
   * The API returns countries with support information for both buy and sell actions.
   * The countries are saved in the controller state once fetched.
   *
   * @param options - Options for cache behavior.
   * @returns An array of countries.
   */
  async getCountries(options?: ExecuteRequestOptions): Promise<Country[]> {
    this.#assertNetworkAccessAllowed();
    const cacheKey = createCacheKey('getCountries', []);

    const countries = await this.executeRequest(
      cacheKey,
      async () => {
        return this.messenger.call('RampsService:getCountries');
      },
      { ...options, resourceType: 'countries' },
    );

    this.update((state) => {
      state.countries.data = Array.isArray(countries) ? [...countries] : [];
    });

    this.#syncUserRegionFromCountriesCatalog();

    return countries;
  }

  /**
   * Fetches the list of available tokens for a given region and action.
   * The tokens are saved in the controller state once fetched.
   *
   * @param region - The region code (e.g., "us", "fr", "us-ny"). If not provided, uses the user's region from controller state.
   * @param action - The ramp action type ('buy' or 'sell').
   * @param options - Options for cache behavior and query filters.
   * @param options.provider - Provider ID(s) to filter by.
   * @returns The tokens response containing topTokens and allTokens.
   */
  async getTokens(
    region?: string,
    action: RampAction = 'buy',
    options?: ExecuteRequestOptions & {
      provider?: string | string[];
    },
  ): Promise<TokensResponse> {
    this.#assertNetworkAccessAllowed();
    const regionToUse = region ?? this.#requireRegion();

    const normalizedRegion = regionToUse.toLowerCase().trim();
    const cacheKey = createCacheKey('getTokens', [
      normalizedRegion,
      action,
      options?.provider,
    ]);

    const tokens = await this.executeRequest(
      cacheKey,
      async () => {
        return this.messenger.call(
          'RampsService:getTokens',
          normalizedRegion,
          action,
          {
            provider: options?.provider,
          },
        );
      },
      {
        ...options,
        resourceType: 'tokens',
        isResultCurrent: () => this.#isRegionCurrent(normalizedRegion),
      },
    );

    this.update((state) => {
      const userRegionCode = state.userRegion?.regionCode;

      if (userRegionCode === undefined || userRegionCode === normalizedRegion) {
        state.tokens.data = tokens;
      }
    });

    return tokens;
  }

  /**
   * Exact CAIP-19 match, then a case-insensitive match for `eip155` ERC-20
   * only, then a native `slip44` match by chain. Solana, Tron, and Bitcoin
   * references stay exact: their case is part of the id. The returned token
   * keeps the catalog's own `assetId`, which is the canonical spelling.
   *
   * The native branch resolves a `slip44:.` placeholder (and any `slip44`
   * reference drift, e.g. a numeric coin type that disagrees with the
   * catalog) to the chain's native token. It works purely off the `assetId`
   * string and never trusts a token's separate `chainId` field, so the two
   * can never disagree on format.
   *
   * @param tokens - Region catalog from the top-tokens response.
   * @param assetId - Caller CAIP-19 id.
   * @returns The catalog token, or `undefined` when nothing matches.
   */
  #findTokenForAssetId(
    tokens: TokensResponse,
    assetId: string,
  ): RampsToken | undefined {
    const exact =
      tokens.allTokens.find((tok) => tok.assetId === assetId) ??
      tokens.topTokens.find((tok) => tok.assetId === assetId);
    if (exact) {
      return exact;
    }

    if (isEip155Erc20AssetId(assetId)) {
      const target = assetId.toLowerCase();
      const matchesEvm = (tok: RampsToken): boolean =>
        isEip155Erc20AssetId(tok.assetId) &&
        tok.assetId.toLowerCase() === target;
      return (
        tokens.allTokens.find(matchesEvm) ?? tokens.topTokens.find(matchesEvm)
      );
    }

    // Native resolution. Guard the parse with `isCaipAssetType` so a
    // structurally invalid id can never make `parseCaipAssetType` throw; this
    // keeps `getCanonicalAssetId` a pure, non-throwing read regardless of how
    // it is called.
    if (!isCaipAssetType(assetId)) {
      return undefined;
    }
    const { assetNamespace, chainId } = parseCaipAssetType(assetId);
    if (assetNamespace !== 'slip44') {
      return undefined;
    }
    // Match the chain's native token by its `${chain}/slip44:` prefix. The
    // trailing `/` pins the chain, so `eip155:1/slip44:` never matches
    // `eip155:11/...`. Assumes one native token per chain and takes the first.
    const nativePrefix = `${chainId}/slip44:`;
    const matchesNative = (tok: RampsToken): boolean =>
      tok.assetId.startsWith(nativePrefix);
    return (
      tokens.allTokens.find(matchesNative) ??
      tokens.topTokens.find(matchesNative)
    );
  }

  /**
   * Resolves an incoming CAIP-19 asset id to the canonical catalog spelling.
   *
   * Pure read: it never throws and never mutates state. Returns `undefined`
   * when the id is structurally malformed (catalog-independent), when the
   * token catalog is not yet loaded, or when the id does not resolve to a
   * catalog token. Resolution covers exact matches, case-insensitive `eip155`
   * ERC-20, and the native `slip44:.` placeholder (and `slip44` drift) per
   * chain; the returned string is the catalog token's own `assetId`.
   *
   * @param assetId - The incoming CAIP-19 asset id, in any valid case form.
   * @returns The canonical catalog asset id, or `undefined`.
   */
  getCanonicalAssetId(assetId: string): string | undefined {
    if (!isCaipAssetType(assetId)) {
      return undefined;
    }
    const tokens = this.state.tokens.data;
    if (!tokens) {
      return undefined;
    }
    return this.#findTokenForAssetId(tokens, assetId)?.assetId;
  }

  /**
   * Sets the user's selected token by asset ID.
   * Looks up the token from the current tokens in state and automatically
   * fetches payment methods for that token.
   *
   * @param assetId - The asset identifier in CAIP-19 format (e.g., "eip155:1/erc20:0x..."), or undefined to clear.
   * @throws If the asset id is structurally malformed, region is not set, tokens are not loaded, or token is not found.
   */
  setSelectedToken(assetId?: string): void {
    if (!assetId) {
      this.update((state) => {
        state.tokens.selected = null;
      });
      return;
    }

    // Fail closed on a structurally malformed id before any region/tokens
    // check or lookup, so a bad id never reaches state and the native-branch
    // parse in `#findTokenForAssetId` is always operating on a valid id. This
    // check is catalog-independent, so it rejects even while tokens load.
    if (!isCaipAssetType(assetId)) {
      throw new Error(
        `Malformed asset ID "${assetId}". Expected a CAIP-19 asset type.`,
      );
    }

    this.#requireRegion();
    const tokens = this.state.tokens.data;
    if (!tokens) {
      throw new Error(
        'Tokens not loaded. Cannot set selected token before tokens are fetched.',
      );
    }

    const token = this.#findTokenForAssetId(tokens, assetId);

    if (!token) {
      throw new Error(
        `Token with asset ID "${assetId}" not found in available tokens.`,
      );
    }

    this.update((state) => {
      state.tokens.selected = token;
    });
  }

  /**
   * Fetches the list of providers for a given region.
   * The providers are saved in the controller state once fetched.
   *
   * @param region - The region code (e.g., "us", "fr", "us-ny"). If not provided, uses the user's region from controller state.
   * @param options - Options for cache behavior and query filters.
   * @param options.provider - Provider ID(s) to filter by.
   * @param options.crypto - Crypto currency ID(s) to filter by.
   * @param options.payments - Payment method ID(s) to filter by.
   * @returns The providers response containing providers array.
   */
  async getProviders(
    region?: string,
    options?: ExecuteRequestOptions & {
      provider?: string | string[];
      crypto?: string | string[];
      payments?: string | string[];
    },
  ): Promise<ProvidersResponse> {
    this.#assertNetworkAccessAllowed();
    const regionToUse = region ?? this.#requireRegion();

    const normalizedRegion = regionToUse.toLowerCase().trim();
    const cacheKey = createCacheKey('getProviders', [
      normalizedRegion,
      options?.provider,
      options?.crypto,
      options?.payments,
    ]);

    const response = await this.executeRequest(
      cacheKey,
      async () => {
        return this.messenger.call(
          'RampsService:getProviders',
          normalizedRegion,
          {
            provider: options?.provider,
            crypto: options?.crypto,
            payments: options?.payments,
          },
        );
      },
      {
        ...options,
        resourceType: 'providers',
        isResultCurrent: () => this.#isRegionCurrent(normalizedRegion),
      },
    );
    const { providers } = response;

    this.update((state) => {
      const userRegionCode = state.userRegion?.regionCode;

      if (userRegionCode === undefined || userRegionCode === normalizedRegion) {
        state.providers.data = providers;
      }
    });

    return response;
  }

  /**
   * Fetches the list of payment methods for a given context.
   * The payment methods are saved in the controller state once fetched.
   *
   * @param region - User's region code (e.g. "fr", "us-ny").
   * @param options - Query parameters for filtering payment methods.
   * @param options.assetId - CAIP-19 cryptocurrency identifier.
   * @param options.provider - Provider ID path.
   * @returns The payment methods response containing payments array.
   */
  async getPaymentMethods(
    region?: string,
    options?: ExecuteRequestOptions & {
      assetId?: string;
      provider?: string;
    },
  ): Promise<PaymentMethodsResponse> {
    this.#assertNetworkAccessAllowed();
    const regionCode = region ?? this.#requireRegion();
    const assetIdToUse =
      options?.assetId ?? this.state.tokens.selected?.assetId ?? '';
    const providerToUse =
      options?.provider ?? this.state.providers.selected?.id ?? '';

    const normalizedRegion = regionCode.toLowerCase().trim();
    const cacheKey = createCacheKey('getPaymentMethods', [
      normalizedRegion,
      assetIdToUse,
      providerToUse,
    ]);

    const response = await this.executeRequest(
      cacheKey,
      async () => {
        return this.messenger.call('RampsService:getPaymentMethods', {
          region: normalizedRegion,
          assetId: assetIdToUse,
          provider: providerToUse,
        });
      },
      {
        ...options,
        resourceType: 'paymentMethods',
        isResultCurrent: () => {
          const regionMatch = this.#isRegionCurrent(normalizedRegion);
          const tokenMatch = this.#isTokenCurrent(assetIdToUse);
          const providerMatch = this.#isProviderCurrent(providerToUse);
          return regionMatch && tokenMatch && providerMatch;
        },
      },
    );

    this.update((state) => {
      const currentAssetId = state.tokens.selected?.assetId ?? '';
      const currentProviderId = state.providers.selected?.id ?? '';

      const tokenSelectionUnchanged = assetIdToUse === currentAssetId;
      const providerSelectionUnchanged = providerToUse === currentProviderId;

      // this is a race condition check to ensure that the selected token and provider in state are the same as the tokens we're requesting for
      // ex: if the user rapidly changes the token or provider, the in-flight payment methods might not be valid
      // so this check will ensure that the payment methods are still valid for the token and provider that were requested
      if (tokenSelectionUnchanged && providerSelectionUnchanged) {
        state.paymentMethods.data = response.payments;

        // this will auto-select the first payment method if the selected payment method is not in the new payment methods
        const currentSelectionStillValid = response.payments.some(
          (pm: PaymentMethod) => pm.id === state.paymentMethods.selected?.id,
        );
        if (!currentSelectionStillValid) {
          state.paymentMethods.selected = response.payments[0] ?? null;
        }
      }
    });

    return response;
  }

  /**
   * Fetches payment methods for a quoting context without coupling callers to
   * the Buy flow's globally selected provider/token catalog.
   *
   * Provider contribution mirrors {@link getQuotes}:
   * - explicit `providers` (optionally filtered when
   *   `restrictToKnownOrNativeProviders` is set)
   * - auto-select / restrict path, including `moneyHeadlessAllProviders`
   *   widening: flag off uses the restricted/native resolver; flag on uses
   *   supporting providers, intersected with the flag allowlist when that
   *   allowlist is non-empty (pick-survivor set for picker methods)
   * - when those resolution flags and `providers` are omitted, uses only
   *   `providers.selected` (UB2 selected-provider context)
   *
   * By default this is request-only: it does **not** mutate
   * `paymentMethods.data` or `paymentMethods.selected`. Pass `updateState:
   * true` only when the caller explicitly wants Buy-catalog write semantics
   * (UB2). Headless / MM Pay selection stays TPC-owned. `updateState: true`
   * throws when the resolved provider set holds more than one provider, because
   * the write guards cannot tell two such requests apart.
   *
   * Methods are request-eligible for the resolved provider set; they are not
   * guaranteed to produce a quote for every amount (provider fiat limits still
   * apply at quote time).
   *
   * @param options - Context for the payment-method fetch.
   * @param options.region - Region code. Defaults to `userRegion`.
   * @param options.assetId - Required CAIP-19 quoting asset.
   * @param options.providers - Explicit provider ids.
   * @param options.autoSelectProvider - Resolve providers like `getQuotes`.
   * @param options.preferredProviderIds - Preferred ids for auto-selection.
   * @param options.restrictToKnownOrNativeProviders - Headless gating.
   * @param options.updateState - When true, write `paymentMethods` state.
   * @param options.preferPaymentMethodId - Preserve this id when still present.
   * @param options.forceRefresh - Bypass request cache for provider fetches.
   * @param options.ttl - Custom TTL for provider payment-method fetches.
   * @returns Deduped methods, a request-only suggested selection, and the
   *   provider ids that contributed.
   */
  async getPaymentMethodsForContext(options: {
    region?: string;
    assetId: string;
    providers?: string[];
    autoSelectProvider?: boolean;
    preferredProviderIds?: string[];
    restrictToKnownOrNativeProviders?: boolean;
    updateState?: boolean;
    preferPaymentMethodId?: string;
    forceRefresh?: boolean;
    ttl?: number;
  }): Promise<PaymentMethodsForContextResponse> {
    this.#assertNetworkAccessAllowed();
    const regionToUse = options.region ?? this.#requireRegion();
    const normalizedRegion = regionToUse.toLowerCase().trim();
    const assetId = options.assetId.trim();
    if (assetId === '') {
      throw new Error('assetId is required.');
    }
    const normalizedAssetContext = normalizeRampsAssetId(assetId);
    const updateState = options.updateState === true;
    const providerIdForState =
      options.providers?.length === 1
        ? options.providers[0].trim()
        : (this.state.providers.selected?.id.trim() ?? '');

    const providerIds = await this.#resolveProviderIdsForPaymentMethods({
      assetId,
      region: normalizedRegion,
      providers: options.providers,
      autoSelectProvider: options.autoSelectProvider,
      preferredProviderIds: options.preferredProviderIds,
      restrictToKnownOrNativeProviders:
        options.restrictToKnownOrNativeProviders,
    });

    // A fan-out across several providers produces a merged catalog whose value
    // depends on the provider set, but the write guards below only compare
    // region, selected token, and selected provider. Two concurrent
    // multi-provider requests share all three, so nothing distinguishes them
    // and the slower one would silently overwrite the faster one.
    if (updateState && providerIds.length > 1) {
      throw new Error(
        `getPaymentMethodsForContext cannot write paymentMethods state for ${providerIds.length} resolved providers. Use updateState: false, or request exactly one provider.`,
      );
    }

    const writeContext = {
      region: normalizedRegion,
      assetId: normalizedAssetContext,
      providerId: providerIdForState,
    };

    if (providerIds.length === 0) {
      if (updateState) {
        this.update((state) => {
          if (contextStillMatches(state, writeContext)) {
            state.paymentMethods.data = [];
            state.paymentMethods.selected = null;
          }
        });
      }
      return { methods: [], selected: null, providerIds };
    }

    const settled = await Promise.allSettled(
      providerIds.map(async (providerId) => {
        const cacheKey = createCacheKey('getPaymentMethodsForContext', [
          normalizedRegion,
          assetId,
          providerId,
        ]);
        return this.executeRequest(
          cacheKey,
          async () => {
            return this.messenger.call('RampsService:getPaymentMethods', {
              region: normalizedRegion,
              assetId,
              provider: providerId,
            });
          },
          {
            forceRefresh: options.forceRefresh,
            ttl: options.ttl,
            // Intentionally omit resourceType / isResultCurrent so this
            // request-only path never drives Buy paymentMethods loading or
            // selection state unless `updateState` is explicitly set below.
          },
        );
      }),
    );

    const successfulLists: PaymentMethod[][] = [];
    const failures: unknown[] = [];
    for (const result of settled) {
      if (result.status === 'fulfilled') {
        successfulLists.push(result.value.payments);
      } else {
        failures.push(result.reason);
      }
    }

    if (successfulLists.length === 0) {
      const firstFailure = failures[0];
      throw firstFailure instanceof Error
        ? firstFailure
        : new Error('Failed to fetch payment methods for context.');
    }

    const methods = mergePaymentMethodsById(successfulLists);
    let selected = pickPaymentMethod(methods, [
      options.preferPaymentMethodId,
      this.state.paymentMethods.selected?.id,
    ]);

    if (updateState) {
      this.update((state) => {
        if (contextStillMatches(state, writeContext)) {
          // The stored selection outranks the caller's preference: the user may
          // have picked a method while this request was in flight.
          selected = pickPaymentMethod(methods, [
            state.paymentMethods.selected?.id,
            options.preferPaymentMethodId,
          ]);
          state.paymentMethods.data = methods;
          state.paymentMethods.selected = selected;
        }
      });
    }

    return { methods, selected, providerIds };
  }

  /**
   * Sets the user's selected payment method.
   *
   * Accepts either a payment method ID (looked up from state) or a full
   * PaymentMethod object (stored directly). The object form is preferred
   * when the caller already has the full data (e.g. from React Query cache),
   * as it avoids depending on controller state being populated.
   *
   * @param paymentMethodOrId - A PaymentMethod object, a payment method ID string, or undefined/null to clear.
   */
  setSelectedPaymentMethod(
    paymentMethodOrId?: string | PaymentMethod | null,
  ): void {
    if (!paymentMethodOrId) {
      this.update((state) => {
        state.paymentMethods.selected = null;
      });
      return;
    }

    // If a full object is passed, store it directly
    if (typeof paymentMethodOrId !== 'string') {
      this.update((state) => {
        state.paymentMethods.selected = paymentMethodOrId;
      });
      return;
    }

    // ID string: look up from state
    const paymentMethodId = paymentMethodOrId;
    const paymentMethods = this.state.paymentMethods.data;
    const paymentMethod = paymentMethods?.find(
      (pm) => pm.id === paymentMethodId,
    );

    this.update((state) => {
      state.paymentMethods.selected = paymentMethod ?? null;
    });
  }

  /**
   * Fetches quotes from all providers for a given set of parameters.
   * Uses the controller's request cache; callers manage the response in local state.
   *
   * @param options - The parameters for fetching quotes.
   * @param options.region - User's region code. If not provided, uses userRegion from state.
   * @param options.fiat - Fiat currency code. If not provided, uses userRegion currency.
   * @param options.assetId - CAIP-19 cryptocurrency identifier.
   * @param options.amount - The amount (in fiat for buy, crypto for sell).
   * @param options.walletAddress - The destination wallet address.
   * @param options.paymentMethods - Array of payment method IDs. If not provided, uses paymentMethods from state.
   * @param options.providers - Optional provider IDs to filter quotes.
   * @param options.autoSelectProvider - When true and `providers` is omitted,
   *   resolves a provider that supports `assetId` for this request only (no
   *   state mutation). Ignored when `providers` is passed.
   * @param options.preferredProviderIds - Optional provider IDs to prefer
   *   during auto-selection, in priority order (e.g. derived by the caller
   *   from completed-order history). Only used when `autoSelectProvider` is
   *   true and `providers` is omitted.
   * @param options.restrictToKnownOrNativeProviders - Headless-buy v0 gating. When
   *   true, auto-selection resolves only a native provider, and an explicitly
   *   passed `providers` list is filtered to those supporting the region and
   *   asset. If nothing qualifies, `getQuotes` returns an empty response
   *   instead of quoting other providers.
   * @param options.redirectUrl - Optional redirect URL after order completion.
   * @param options.action - The ramp action type. Defaults to 'buy'.
   * @param options.forceRefresh - Whether to bypass cache.
   * @param options.ttl - Custom TTL for this request.
   * @returns The quotes response containing success, sorted, error, and customActions.
   */
  async getQuotes(options: {
    region?: string;
    fiat?: string;
    assetId?: string;
    amount: number;
    walletAddress: string;
    paymentMethods?: string[];
    providers?: string[];
    autoSelectProvider?: boolean;
    preferredProviderIds?: string[];
    restrictToKnownOrNativeProviders?: boolean;
    redirectUrl?: string;
    action?: RampAction;
    forceRefresh?: boolean;
    ttl?: number;
  }): Promise<QuotesResponse> {
    this.#assertNetworkAccessAllowed();
    const regionToUse = options.region ?? this.#requireRegion();
    const fiatToUse = options.fiat ?? this.state.userRegion?.country?.currency;
    const paymentMethodsToUse =
      options.paymentMethods ??
      this.state.paymentMethods.data.map((pm: PaymentMethod) => pm.id);
    const action = options.action ?? 'buy';
    const assetIdToUse = options.assetId ?? this.state.tokens.selected?.assetId;

    if (!fiatToUse) {
      throw new Error(
        'Fiat currency is required. Either provide a fiat parameter or ensure userRegion is set in controller state.',
      );
    }

    const normalizedAssetIdForValidation = (assetIdToUse ?? '').trim();
    if (normalizedAssetIdForValidation === '') {
      throw new Error('assetId is required.');
    }

    // When the all-providers feature flag is enabled, widen the native-only
    // auto-selection path to every supporting provider and pick the best
    // quote from the results. Only the auto-select/restrict path that MM Pay's
    // `getRampsQuote` uses is affected; explicit-`providers` callers and the
    // plain all-provider path are untouched (and never read the flag).
    const wantsAutoSelection =
      !options.providers &&
      (options.autoSelectProvider === true ||
        options.restrictToKnownOrNativeProviders === true);
    // Single flag read per call: the enabled bit and the allowlist come from
    // the same `RemoteFeatureFlagController` state snapshot, so a flag edit
    // during the awaited quote fetch cannot produce a mixed read.
    const { enabled: allProvidersEnabled, allowlist: providerAllowlist } =
      wantsAutoSelection
        ? this.#resolveAllProvidersFlag()
        : { enabled: false, allowlist: undefined };
    const widenToAllProviders = wantsAutoSelection && allProvidersEnabled;

    let providersToUse: string[];
    let widenedProviderCatalog: Provider[] = this.state.providers.data;
    if (options.providers) {
      providersToUse = options.restrictToKnownOrNativeProviders
        ? await this.#filterProviderIdsBySupport({
            providerIds: options.providers,
            assetId: normalizedAssetIdForValidation,
            region: regionToUse,
          })
        : options.providers;
    } else if (widenToAllProviders) {
      // `#getSupportingProvidersForRegion` also hydrates the provider catalog
      // when controller state is empty, so all-provider quoting cannot silently
      // return zero providers here.
      const { supporting } = await this.#getSupportingProvidersForRegion({
        assetId: normalizedAssetIdForValidation,
        region: regionToUse,
      });
      widenedProviderCatalog = supporting;
      providersToUse = supporting.map((provider) => provider.id);
    } else if (
      options.autoSelectProvider ||
      options.restrictToKnownOrNativeProviders
    ) {
      // The restriction flag implies resolution: it must narrow the provider
      // set even when `autoSelectProvider` was not explicitly passed, otherwise
      // it would be silently ignored and every provider quoted.
      providersToUse = await this.#resolveProviderIdsForQuote({
        assetId: normalizedAssetIdForValidation,
        region: regionToUse,
        preferredProviderIds: options.preferredProviderIds,
        restrictToKnownOrNative: options.restrictToKnownOrNativeProviders,
      });
    } else {
      providersToUse = this.state.providers.data.map(
        (provider: Provider) => provider.id,
      );
    }

    if (
      !paymentMethodsToUse ||
      paymentMethodsToUse.length === 0 ||
      paymentMethodsToUse.some((pm) => pm.trim() === '')
    ) {
      throw new Error(
        'Payment methods are required. Either provide paymentMethods parameter or ensure paymentMethods are set in controller state.',
      );
    }

    if (options.amount <= 0 || !Number.isFinite(options.amount)) {
      throw new Error('Amount must be a positive finite number.');
    }

    if (!options.walletAddress || options.walletAddress.trim() === '') {
      throw new Error('walletAddress is required.');
    }

    // Under headless-buy gating, an empty resolved provider list means no
    // eligible (native/supporting) provider exists. Return an empty response
    // rather than passing `[]` to the service, which omits the provider filter
    // and would quote every provider. This also guards the widened path:
    // a caller may trigger widening with `autoSelectProvider` alone (no
    // `restrictToKnownOrNativeProviders`), and an empty supporting set must not
    // fall through to unfiltered quotes from providers that do not support the
    // asset.
    if (
      (options.restrictToKnownOrNativeProviders || widenToAllProviders) &&
      providersToUse.length === 0
    ) {
      return { success: [], sorted: [], error: [], customActions: [] };
    }

    const normalizedRegion = regionToUse.toLowerCase().trim();
    const normalizedFiat = fiatToUse.toLowerCase().trim();
    const normalizedAssetId = normalizedAssetIdForValidation;
    const normalizedWalletAddress = options.walletAddress.trim();

    // The quotes API only embeds a `buyURL`/`buyWidget` when a `redirectUrl` is
    // present, so on the widened path (where MM Pay omits one) ask the service
    // for the callback URL of the environment it is configured with, so
    // aggregator quotes carry a usable widget URL that always matches the
    // environment the quotes came from. An explicit caller `redirectUrl`
    // always wins, and the native-only path (flag off) never injects, so
    // neither reaches the service.
    const effectiveRedirectUrl =
      options.redirectUrl ??
      (widenToAllProviders
        ? this.messenger.call('RampsService:getDefaultRedirectCallbackUrl')
        : undefined);

    const cacheKey = createCacheKey('getQuotes', [
      normalizedRegion,
      normalizedFiat,
      normalizedAssetId,
      options.amount,
      normalizedWalletAddress,
      [...paymentMethodsToUse].sort().join(','),
      [...providersToUse].sort().join(','),
      effectiveRedirectUrl,
      action,
    ]);

    const params = {
      region: normalizedRegion,
      fiat: normalizedFiat,
      assetId: normalizedAssetId,
      amount: options.amount,
      walletAddress: normalizedWalletAddress,
      paymentMethods: paymentMethodsToUse,
      providers: providersToUse,
      redirectUrl: effectiveRedirectUrl,
      action,
    };

    const response = await this.executeRequest(
      cacheKey,
      async () => {
        return this.messenger.call('RampsService:getQuotes', params);
      },
      {
        forceRefresh: options.forceRefresh,
        ttl: options.ttl ?? DEFAULT_QUOTES_TTL,
      },
    );

    if (!widenToAllProviders) {
      return response;
    }

    // Reduce the widened multi-provider result to the single best quote
    // and place it at `success[0]`, since single-pick consumers
    // (`getRampsQuote` -> `success?.[0]`) rely on index 0 while `success[]`
    // order is server-defined rather than ranked.
    const selectedQuote = this.#pickWidenedQuote(response, {
      amount: options.amount,
      fiat: normalizedFiat,
      providers: widenedProviderCatalog,
      allowlist: providerAllowlist,
    });

    if (!selectedQuote) {
      // No quote fits the published provider limits: surface "no quote"
      // rather than handing the single-pick consumer an out-of-limits quote.
      return {
        success: [],
        sorted: response.sorted,
        error: response.error,
        customActions: response.customActions,
      };
    }

    return {
      ...response,
      success: [
        selectedQuote,
        ...response.success.filter((quote) => quote !== selectedQuote),
      ],
    };
  }

  /**
   * Fetches the best on-ramp quote for a request and, when the resolved
   * provider is Transak Native, reconciles its fees to match what Transak
   * Native actually charges.
   *
   * The aggregator `/quotes` estimate of Transak's fee does not match the
   * native integration. When the resolved provider is Transak Native this
   * fetches the native buy quote (an unauthenticated, API-key-only lookup, so
   * it is safe at estimate time) and rewrites the returned quote's fee fields
   * to its `totalFee`, keeping the aggregator's `networkFee` on the network
   * line and placing the remainder in the provider fee so the breakdown
   * survives and `providerFee + networkFee` still equals the native total. A
   * non-native provider, a failed lookup, or an unusable native fee returns the
   * aggregator quote unchanged.
   *
   * Consumers (e.g. `TransactionPayController`) call this instead of owning the
   * provider check, asset-id parsing, and second native quote themselves.
   *
   * @param options - Quote options; see {@link getQuotes}, plus the fee mode.
   * @param options.amount - Fiat amount for the quote.
   * @param options.assetId - CAIP-19 asset id being bought.
   * @param options.fiat - Optional fiat currency; defaults like {@link getQuotes}.
   * @param options.paymentMethods - Optional payment method ids.
   * @param options.walletAddress - Wallet address receiving the on-ramped asset.
   * @param options.isFeeExcludedFromFiat - Whether Transak adds its fee on top
   * of the fiat amount (`true`, fee-on-top) or carves it out (`false`). Must
   * mirror the eventual checkout mode so the estimate equals the charge.
   * Defaults to `true`.
   * @param options.providers - See {@link getQuotes}.
   * @param options.autoSelectProvider - See {@link getQuotes}.
   * @param options.restrictToKnownOrNativeProviders - See {@link getQuotes}.
   * @param options.preferredProviderIds - See {@link getQuotes}.
   * @param options.region - See {@link getQuotes}.
   * @param options.redirectUrl - See {@link getQuotes}.
   * @param options.action - See {@link getQuotes}.
   * @param options.forceRefresh - See {@link getQuotes}.
   * @param options.ttl - See {@link getQuotes}.
   * @returns The best quote with native-reconciled fees, or `undefined` when
   * no quote is available.
   */
  async getQuoteWithFees(options: {
    amount: number;
    assetId: string;
    fiat?: string;
    paymentMethods?: string[];
    walletAddress: string;
    isFeeExcludedFromFiat?: boolean;
    providers?: string[];
    autoSelectProvider?: boolean;
    restrictToKnownOrNativeProviders?: boolean;
    preferredProviderIds?: string[];
    region?: string;
    redirectUrl?: string;
    action?: RampAction;
    forceRefresh?: boolean;
    ttl?: number;
  }): Promise<Quote | undefined> {
    this.#assertNetworkAccessAllowed();
    const { isFeeExcludedFromFiat = true, ...quoteOptions } = options;

    const response = await this.getQuotes(quoteOptions);
    const quote = response.success?.[0];

    if (!quote) {
      return undefined;
    }

    return this.#reconcileNativeTransakFee(quote, {
      amount: options.amount,
      assetId: options.assetId,
      fiat: options.fiat,
      // Use the resolved quote's own payment method, not the request list: the
      // aggregator may price a method other than `paymentMethods[0]` (or the
      // caller may omit the list), and the native lookup must match the quote
      // being reconciled.
      paymentMethod: quote.quote.paymentMethod,
      isFeeExcludedFromFiat,
    });
  }

  /**
   * Rewrites a quote's fees to Transak Native's own total when the resolved
   * provider is Transak Native, so an estimate matches the native charge.
   * Returns the quote unchanged for a non-native provider, a failed native
   * lookup, or an unusable native fee.
   *
   * @param quote - The resolved aggregator quote.
   * @param context - Native lookup inputs.
   * @param context.amount - Fiat amount for the native quote.
   * @param context.assetId - CAIP-19 asset id being bought.
   * @param context.fiat - Fiat currency for the native quote.
   * @param context.paymentMethod - Payment method id for the native quote.
   * @param context.isFeeExcludedFromFiat - Fee mode for the native quote.
   * @returns The quote with reconciled fees, or the original quote.
   */
  async #reconcileNativeTransakFee(
    quote: Quote,
    {
      amount,
      assetId,
      fiat,
      paymentMethod,
      isFeeExcludedFromFiat,
    }: {
      amount: number;
      assetId: string;
      fiat?: string;
      paymentMethod?: string;
      isFeeExcludedFromFiat: boolean;
    },
  ): Promise<Quote> {
    // `normalizeHeadlessProviderId` strips the `/providers/` prefix and
    // lowercases, so `/providers/transak-native` and `transak-native` both match
    // the native codes below (and the aggregator `transak` does not).
    const providerCode = normalizeHeadlessProviderId(quote.provider);

    if (!NATIVE_TRANSAK_PROVIDER_CODES.includes(providerCode)) {
      return quote;
    }

    const fiatCurrency = fiat ?? this.state.userRegion?.country?.currency;

    if (!fiatCurrency || !paymentMethod) {
      return quote;
    }

    try {
      const network = assetId.split('/')[0];

      const nativeQuote = await this.messenger.call(
        'TransakService:getBuyQuote',
        fiatCurrency,
        assetId,
        network,
        paymentMethod,
        String(amount),
        isFeeExcludedFromFiat,
      );

      const nativeTotalFee = new BigNumber(nativeQuote.totalFee ?? NaN);

      if (!nativeTotalFee.isFinite() || nativeTotalFee.isLessThan(0)) {
        return quote;
      }

      // Transak Native returns a single total fee, so keep the aggregator's
      // network fee on the network line (clamped to the native total) and put
      // the remainder in the provider fee. The breakdown survives and
      // `providerFee + networkFee` still equals the native total.
      const aggregatorNetworkFee = getSafeRampsFee(quote.quote.networkFee);
      const networkFee = BigNumber.min(aggregatorNetworkFee, nativeTotalFee);
      const providerFee = nativeTotalFee.minus(networkFee);

      return {
        ...quote,
        quote: {
          ...quote.quote,
          providerFee: providerFee.toString(10),
          networkFee: networkFee.toString(10),
          totalFees: nativeTotalFee.toString(10),
        },
      };
    } catch {
      return quote;
    }
  }

  /**
   * Selects the best quote from a widened multi-provider response.
   *
   * Every provider class is eligible (native, in-app WebView aggregator, and
   * external-browser / custom-action). When the feature flag payload carries a
   * provider allowlist, candidates from unlisted providers are dropped first.
   * Enforces per-provider fiat limits up front, then orders by reliability and
   * falls back to price using the server-provided `sorted` order. Returns
   * `undefined` when no quote survives.
   *
   * @param response - The multi-provider quotes response.
   * @param options - Selection inputs.
   * @param options.amount - Fiat amount, for the limit-fit check.
   * @param options.fiat - Lowercased fiat short code, for the limit lookup.
   * @param options.providers - Provider catalog for the limit lookup.
   * @param options.allowlist - Optional provider ids (either `/providers/x`
   * or bare form) the pick is restricted to.
   * @returns The selected quote, or `undefined` when none is usable.
   */
  #pickWidenedQuote(
    response: QuotesResponse,
    {
      amount,
      fiat,
      providers,
      allowlist,
    }: {
      amount: number;
      fiat: string;
      providers: Provider[];
      allowlist?: string[];
    },
  ): Quote | undefined {
    const providerByCode = new Map(
      providers.map((provider) => [provider.id, provider]),
    );

    const allowedProviderIds =
      allowlist && allowlist.length > 0
        ? new Set(allowlist.map(normalizeHeadlessProviderId))
        : undefined;
    const isAllowedProvider = (quote: Quote): boolean =>
      !allowedProviderIds ||
      allowedProviderIds.has(normalizeHeadlessProviderId(quote.provider));

    const fitsProviderLimits = (quote: Quote): boolean => {
      const provider = providerByCode.get(quote.provider);
      const limit = provider?.limits?.fiat?.[fiat]?.[quote.quote.paymentMethod];
      if (!limit) {
        // No published limits for this provider/payment method: treat as
        // eligible and let the provider enforce limits at checkout.
        return true;
      }
      return amount >= limit.minAmount && amount <= limit.maxAmount;
    };

    const candidates = response.success.filter(
      (quote) => isAllowedProvider(quote) && fitsProviderLimits(quote),
    );
    if (candidates.length === 0) {
      return undefined;
    }

    const candidateByCode = new Map(
      candidates.map((quote) => [quote.provider, quote]),
    );

    const pickBySortOrder = (sortBy: QuoteSortBy): Quote | undefined => {
      const order = response.sorted.find(
        (entry) => entry.sortBy === sortBy,
      )?.ids;
      if (!order) {
        return undefined;
      }
      for (const providerId of order) {
        const match = candidateByCode.get(providerId);
        if (match) {
          return match;
        }
      }
      return undefined;
    };

    // Reliability first, then price, then the first surviving candidate.
    return (
      pickBySortOrder('reliability') ??
      pickBySortOrder('price') ??
      candidates[0]
    );
  }

  /**
   * Returns the region's providers that support the given asset, plus the full
   * region provider list. Uses cached providers only when the request targets
   * the current region; otherwise fetches for the requested region, since
   * `getProviders` does not persist results for a non-current region. Does not
   * mutate state.
   *
   * @param options - The options.
   * @param options.assetId - CAIP-19 asset type identifier to resolve for.
   * @param options.region - Region to resolve providers for.
   * @returns The supporting providers and the full region provider list.
   */
  async #getSupportingProvidersForRegion({
    assetId,
    region,
  }: {
    assetId: string;
    region: string;
  }): Promise<{ supporting: Provider[]; all: Provider[] }> {
    const normalizedRegion = region.toLowerCase().trim();

    let providers: Provider[];
    if (
      this.#isRegionCurrent(normalizedRegion) &&
      this.state.providers.data.length > 0
    ) {
      providers = this.state.providers.data;
    } else {
      ({ providers } = await this.getProviders(normalizedRegion));
    }

    // Case-insensitive CAIP-19 matching is shared with headless-buy consumers
    // via `getProvidersServingAsset`, so the controller and the UI region gate
    // cannot disagree about which providers serve the asset.
    const supporting = getProvidersServingAsset(providers, assetId);

    return { supporting, all: providers };
  }

  /**
   * Filters an explicitly-requested provider ID list down to those that support
   * the asset in the region. Used for headless-buy gating so an explicitly
   * passed provider that cannot serve the region/asset yields no providers
   * rather than being trusted blindly.
   *
   * @param options - The options.
   * @param options.providerIds - Explicitly requested provider IDs.
   * @param options.assetId - CAIP-19 asset type identifier to resolve for.
   * @param options.region - Region to resolve providers for.
   * @returns The subset of `providerIds` supporting the asset in the region.
   */
  async #filterProviderIdsBySupport({
    providerIds,
    assetId,
    region,
  }: {
    providerIds: string[];
    assetId: string;
    region: string;
  }): Promise<string[]> {
    const { supporting } = await this.#getSupportingProvidersForRegion({
      assetId,
      region,
    });
    const supportingIds = new Set(supporting.map((provider) => provider.id));
    return providerIds.filter((id) => supportingIds.has(id));
  }

  /**
   * Resolves the provider IDs to use for a single quote request, scoped to the
   * given asset and region. Does not mutate `providers.selected` or any other
   * state.
   *
   * Resolves against the region's supporting providers using this precedence:
   * 1. The currently selected provider, if it is in the supporting set.
   * 2. The first preferred provider that supports the asset, where the
   *    preference is taken from `preferredProviderIds` when supplied, otherwise
   *    derived from the user's completed-order history (most recent first).
   *    This takes priority over Transak Native to preserve an existing KYC
   *    relationship.
   * 3. A native provider (e.g. Transak Native).
   * 4. The first supporting provider — unless `restrictToKnownOrNative` is set, in
   *    which case no further provider is introduced and nothing is returned.
   *
   * When `restrictToKnownOrNative` is unset and no provider supports the asset, falls
   * back to all known provider IDs so the request behaves as if no
   * auto-selection occurred.
   *
   * @param options - The options.
   * @param options.assetId - CAIP-19 asset type identifier to resolve for.
   * @param options.region - Region to resolve providers for.
   * @param options.preferredProviderIds - Provider IDs to prefer, in order.
   * @param options.restrictToKnownOrNative - When true, resolve only a native provider
   *   (or no providers when none supports the asset).
   * @returns Provider IDs for this request only.
   */
  async #resolveProviderIdsForQuote({
    assetId,
    region,
    preferredProviderIds,
    restrictToKnownOrNative,
  }: {
    assetId: string;
    region: string;
    preferredProviderIds?: string[];
    restrictToKnownOrNative?: boolean;
  }): Promise<string[]> {
    const { supporting, all } = await this.#getSupportingProvidersForRegion({
      assetId,
      region,
    });

    // When not restricted and nothing supports the asset, behave as if no
    // auto-selection occurred (quote against all known providers).
    if (!restrictToKnownOrNative && supporting.length === 0) {
      return all.map((provider) => provider.id);
    }

    // 1. The currently selected provider, if it supports the asset.
    const { selected } = this.state.providers;
    if (
      selected &&
      supporting.some((provider) => provider.id === selected.id)
    ) {
      return [selected.id];
    }

    // 2. A provider the user has transacted with before — from
    //    `preferredProviderIds` when supplied, otherwise completed-order
    //    history. Takes priority over Transak Native to preserve an existing
    //    KYC relationship and avoid churn.
    const preferred = preferredProviderIds
      ? findFirstProviderById(supporting, preferredProviderIds)
      : getPreviouslyUsedProviders({
          providers: supporting,
          orders: this.state.orders,
        })[0];
    if (preferred) {
      return [preferred.id];
    }

    // 3. A native provider (e.g. Transak Native).
    const nativeProvider = supporting.find(
      (provider) => provider.type === 'native',
    );
    if (nativeProvider) {
      return [nativeProvider.id];
    }

    // 4. Fallback. Under headless gating, introduce no other provider — return
    //    nothing so the caller surfaces an "unavailable" state. Otherwise the
    //    aggregator and all other providers are treated equally: first wins.
    if (restrictToKnownOrNative) {
      return [];
    }
    return [supporting[0].id];
  }

  /**
   * Resolves provider IDs that should contribute payment methods for a
   * quoting context. Mirrors {@link getQuotes} provider-set selection, with
   * one intentional difference on the widened path: when the all-providers
   * flag allowlist is non-empty, returns supporting providers intersected
   * with that allowlist (pick survivors for the picker). Does not mutate
   * state.
   *
   * @param options - Resolution inputs aligned with `getQuotes`.
   * @param options.assetId - CAIP-19 asset type identifier to resolve for.
   * @param options.region - Region to resolve providers for.
   * @param options.providers - Explicit provider IDs, when provided.
   * @param options.autoSelectProvider - Resolve providers like `getQuotes`.
   * @param options.preferredProviderIds - Preferred provider IDs in order.
   * @param options.restrictToKnownOrNativeProviders - Headless gating.
   * @returns Provider IDs for this request only.
   */
  async #resolveProviderIdsForPaymentMethods({
    assetId,
    region,
    providers,
    autoSelectProvider,
    preferredProviderIds,
    restrictToKnownOrNativeProviders,
  }: {
    assetId: string;
    region: string;
    providers?: string[];
    autoSelectProvider?: boolean;
    preferredProviderIds?: string[];
    restrictToKnownOrNativeProviders?: boolean;
  }): Promise<string[]> {
    const wantsAutoSelection =
      !providers &&
      (autoSelectProvider === true ||
        restrictToKnownOrNativeProviders === true);
    const { enabled: allProvidersEnabled, allowlist: providerAllowlist } =
      wantsAutoSelection
        ? this.#resolveAllProvidersFlag()
        : { enabled: false, allowlist: undefined };
    const widenToAllProviders = wantsAutoSelection && allProvidersEnabled;

    if (providers) {
      return restrictToKnownOrNativeProviders
        ? this.#filterProviderIdsBySupport({
            providerIds: providers,
            assetId,
            region,
          })
        : providers;
    }

    if (widenToAllProviders) {
      const { supporting } = await this.#getSupportingProvidersForRegion({
        assetId,
        region,
      });
      if (providerAllowlist && providerAllowlist.length > 0) {
        const allowedProviderIds = new Set(
          providerAllowlist.map(normalizeHeadlessProviderId),
        );
        return supporting
          .filter((provider) =>
            allowedProviderIds.has(normalizeHeadlessProviderId(provider.id)),
          )
          .map((provider) => provider.id);
      }
      return supporting.map((provider) => provider.id);
    }

    if (autoSelectProvider || restrictToKnownOrNativeProviders) {
      return this.#resolveProviderIdsForQuote({
        assetId,
        region,
        preferredProviderIds,
        restrictToKnownOrNative: restrictToKnownOrNativeProviders,
      });
    }

    const selectedId = this.state.providers.selected?.id;
    return selectedId ? [selectedId] : [];
  }

  // === ORDER MANAGEMENT ===

  /**
   * Adds or updates a V2 order in controller state.
   * If an order with the same internal order code already exists, the incoming
   * fields are merged on top of the existing order so that fields not present
   * in the update (e.g. paymentDetails from the Transak API) are preserved.
   * Unchanged syncable payloads (including unchanged poll results) are ignored
   * so `lastUpdatedAt` is not bumped and User Storage is not rewritten.
   *
   * When network access is denied, the order is still written locally and the
   * remote push is deferred to the next full sync.
   *
   * @param order - The RampsOrder to add or update.
   */
  addOrder(order: RampsOrder): void {
    const internalOrderCode = getInternalOrderCode(order);
    if (!internalOrderCode) {
      this.#onOrderSyncErroneousSituation?.(
        'Unable to derive internal order code for addOrder',
        {},
      );
      return;
    }

    const existing = this.state.orders.find(
      (existingOrder) =>
        getInternalOrderCode(existingOrder) === internalOrderCode,
    );
    if (
      existing &&
      !this.#isApplyingOrderSyncChanges &&
      areOrdersEqual(existing, order)
    ) {
      // Syncable payload unchanged; check if paymentDetails differ.
      // paymentDetails is local-only (never synced remotely), so if it's the
      // only change we merge it without bumping lastUpdatedAt or writing remotely.
      if (
        order.paymentDetails &&
        JSON.stringify(existing.paymentDetails) !==
          JSON.stringify(order.paymentDetails)
      ) {
        this.update((state) => {
          const idx = state.orders.findIndex(
            (stateOrder) =>
              getInternalOrderCode(stateOrder) === internalOrderCode,
          );
          if (idx !== -1) {
            state.orders[idx] = {
              ...state.orders[idx],
              paymentDetails: order.paymentDetails,
            };
          }
        });
      }
      return;
    }

    const incomingLastUpdatedAt = order.lastUpdatedAt;
    // Local edits always bump lastUpdatedAt so full-sync LWW can prefer them
    // over stale remote copies when an incremental push was skipped/failed.
    // This includes external edits mid-sync (e.g. polling via `getOrder`),
    // which the queued follow-up sync must not lose under LWW.
    // Only when sync applies its own imported orders do we preserve the remote
    // `lu` / `createdAt` (never invent "now" for missing `lu`, or stale remotes
    // win later LWW comparisons).
    const healedOrder: SyncRampsOrder = {
      ...order,
      providerOrderId: internalOrderCode,
      lastUpdatedAt: this.#isApplyingOrderSyncChanges
        ? (incomingLastUpdatedAt ?? order.createdAt ?? 0)
        : Date.now(),
    };

    if (!this.#isApplyingOrderSyncChanges) {
      this.#pendingRemoteDeletes.delete(internalOrderCode);
    }

    this.update((state) => {
      const idx = state.orders.findIndex(
        (stateOrder) => getInternalOrderCode(stateOrder) === internalOrderCode,
      );
      if (idx === -1) {
        state.orders.push(healedOrder);
      } else {
        state.orders[idx] = {
          ...state.orders[idx],
          ...healedOrder,
        };
      }
    });

    if (this.#isOrderSyncingInProgress && !this.#isApplyingOrderSyncChanges) {
      // Incremental push is suppressed during full sync; queue another full
      // sync pass so mutations during the upload await are not dropped.
      this.#orderSyncQueued = true;
    } else if (
      !this.#isOrderSyncingInProgress &&
      this.#isNetworkAccessAllowed()
    ) {
      updateOrderInUserStorage(
        healedOrder,
        {
          getRampsControllerInstance: () => this,
          getMessenger: () => this.messenger,
        },
        {
          onOrderSyncErroneousSituation: this.#onOrderSyncErroneousSituation,
        },
      ).catch((error) => {
        console.error('Error updating ramps order in remote storage:', error);
        this.#onOrderSyncErroneousSituation?.(
          'Error updating ramps order in remote storage',
          { error },
        );
      });
    }
  }

  /**
   * Removes a V2 order from controller state by providerOrderId.
   *
   * When network access is denied, the order is still removed locally and the
   * remote tombstone is deferred to the next full sync.
   *
   * @param providerOrderId - The provider order ID to remove.
   */
  removeOrder(providerOrderId: string): void {
    const orderToRemove = this.state.orders.find(
      (order) =>
        order.providerOrderId === providerOrderId ||
        getInternalOrderCode(order) === providerOrderId,
    );

    this.update((state) => {
      state.orders = state.orders.filter(
        (order) =>
          order.providerOrderId !== providerOrderId &&
          getInternalOrderCode(order) !== providerOrderId,
      );
    });

    this.#orderPollingMeta.delete(providerOrderId);

    if (orderToRemove) {
      if (orderToRemove.providerOrderId) {
        this.#orderPollingMeta.delete(orderToRemove.providerOrderId);
      }

      const internalOrderCode = getInternalOrderCode(orderToRemove);
      this.#orderPollingMeta.delete(internalOrderCode);
    }

    if (orderToRemove) {
      const deleteKey = getInternalOrderCode(orderToRemove);
      const isLocalDeletion = !this.#isApplyingOrderSyncChanges;

      if (isLocalDeletion && deleteKey) {
        // Retain the delete until a full sync confirms its tombstone was
        // persisted. This prevents a failed incremental write from allowing
        // the still-active remote copy to be imported again.
        this.#pendingRemoteDeletes.set(deleteKey, orderToRemove);
      }

      if (this.#isOrderSyncingInProgress) {
        if (isLocalDeletion) {
          // Incremental remote deletes are gated off during full sync; queue a
          // tombstone write and another full sync pass so deletes during the
          // upload await are not dropped.
          this.#orderSyncQueued = true;
        }
      } else if (isLocalDeletion && this.#isNetworkAccessAllowed()) {
        deleteOrderInUserStorage(
          orderToRemove,
          {
            getRampsControllerInstance: () => this,
            getMessenger: () => this.messenger,
          },
          {
            onOrderSyncErroneousSituation: this.#onOrderSyncErroneousSituation,
          },
        ).catch((error) => {
          console.error(
            'Error deleting ramps order from remote storage:',
            error,
          );
          this.#onOrderSyncErroneousSituation?.(
            'Error deleting ramps order from remote storage',
            { error },
          );
        });
      }
    }
  }

  /**
   * Bidirectionally syncs V2 ramps orders with User Storage.
   * Hosts should call this on unlock / when ramps syncing is enabled.
   *
   * Overlapping calls are coalesced into the in-flight worker. After the worker
   * settles, this method loops when `#orderSyncQueued` is still set so a
   * request that arrived between the worker's last loop check and promise
   * resolution is not dropped.
   */
  async syncOrdersWithUserStorage(): Promise<void> {
    this.#assertNetworkAccessAllowed();
    this.#orderSyncQueued = true;
    let syncError: Error | undefined;

    while (this.#orderSyncQueued || this.#orderSyncPromise) {
      if (this.#orderSyncPromise) {
        try {
          await this.#orderSyncPromise;
        } catch (error) {
          syncError ??=
            error instanceof Error ? error : new Error(String(error));
        }
        continue;
      }

      this.#orderSyncPromise = (async (): Promise<void> => {
        while (this.#orderSyncQueued) {
          this.#orderSyncQueued = false;
          if (!this.#isNetworkAccessAllowed()) {
            // Do not start another User Storage pass after the host revoked
            // access. Local changes stay pending until the next allowed
            // `syncOrdersWithUserStorage` call.
            break;
          }
          await syncOrdersWithUserStorageInternal(
            {
              onOrderSyncErroneousSituation:
                this.#onOrderSyncErroneousSituation,
            },
            {
              getRampsControllerInstance: () => this,
              getMessenger: () => this.messenger,
              trace: this.#trace,
            },
          );
        }
        // Yield so a caller can set `#orderSyncQueued` after the inner while
        // check and still be observed by the outer loop.
        await Promise.resolve();
      })();

      try {
        await this.#orderSyncPromise;
      } catch (error) {
        syncError ??= error instanceof Error ? error : new Error(String(error));
      } finally {
        this.#orderSyncPromise = null;
      }
    }

    if (syncError) {
      throw syncError;
    }
  }

  /**
   * Adds or updates a local autoramp last-seen cursor (e.g. after create).
   *
   * @param accountOrInput - Full account or create fields.
   * @returns The upserted {@link AutorampAccount}.
   */
  addAutoramp(
    accountOrInput:
      | AutorampAccount
      | {
          id: string;
          customerId: string;
          walletAddress: string;
          status?: AutorampAccount['status'] | string;
        },
  ): AutorampAccount {
    const account: AutorampAccount = isFullAutorampAccount(accountOrInput)
      ? accountOrInput
      : createAutorampAccount(accountOrInput);

    this.update((state) => {
      const idx = state.autoramps.findIndex(
        (existing) => existing.id === account.id,
      );
      if (idx === -1) {
        state.autoramps.push(account);
      } else {
        state.autoramps[idx] = {
          ...state.autoramps[idx],
          ...account,
        };
      }
    });

    return (
      this.state.autoramps.find((existing) => existing.id === account.id) ??
      account
    );
  }

  /**
   * Creates an autoramp via the neo-bank proxy and applies the returned
   * snapshot as the local last-seen cursor.
   *
   * The vendor `customer_id` is resolved via
   * {@link RampsController.resolveAutorampCustomerId} and injected into the
   * request (any caller-supplied `customer_id` is overwritten). The caller
   * supplies the fiat body. When that body names a source fiat and a
   * recipient wallet, the idempotency key is derived from the `(fiat,
   * destination)` route (`eur-usdc-monad`, `brl-musd-monad`, …), the customer,
   * the wallet, and rejected or cancelled autoramp ids for that same route. A
   * caller-supplied key is used only when the body has no source fiat or
   * recipient address. The key's destination comes from the body's
   * `destination_currency`, or from {@link getDefaultAutorampDestination} when
   * the body names none; the body itself is forwarded unchanged.
   *
   * When the create returns HTTP 409 (conflict), the method refetches the
   * autoramp list and returns the open route stored for the same customer,
   * wallet and `(fiat, destination)` route, or an open route whose stored fiat
   * or destination is unknown. A rejected or cancelled row never resolves a
   * 409. An open candidate whose stored fiat or destination is known and
   * differs throws {@link AutorampDestinationConflictError}, preferring one on
   * the requested fiat. When no candidate is found for the wallet after a 409,
   * an error is thrown with a descriptive message.
   *
   * @param request - CreateAutoramp payload, including the source fiat.
   * @param options - Optional idempotency key forwarded when the body does
   * not identify a fiat route.
   * @param options.idempotencyKey - Value sent as `Idempotency-Key`.
   * @returns The created/updated local {@link AutorampAccount}.
   */
  async createAutoramp(
    request: CreateAutorampRequest,
    options: { idempotencyKey?: string } = {},
  ): Promise<AutorampAccount> {
    this.#assertNetworkAccessAllowed();
    const customerId = await this.resolveAutorampCustomerId();
    const fiatCode = readCreateAutorampFiatCode(request);
    const walletAddress = readCreateAutorampWalletAddress(request);
    // Uppercase like `readAutorampSourceCurrency`, so the conflict error's
    // `requested` fiat compares directly with the stored `existing` fiat.
    const destination =
      readAutorampDestination(request.destination_currency) ??
      (fiatCode ? getDefaultAutorampDestination(fiatCode) : undefined);
    const requestedRoute = {
      sourceCurrency: fiatCode?.toUpperCase(),
      destination,
    };
    const requestOptions =
      fiatCode && walletAddress && destination
        ? {
            ...options,
            idempotencyKey: buildAutorampIdempotencyKey(
              fiatCode,
              destination,
              customerId,
              walletAddress,
              this.#terminalAutorampIdsForRoute(
                walletAddress,
                requestedRoute.sourceCurrency,
                requestedRoute.destination,
              ),
            ),
          }
        : options;

    const { customer_id: _omittedCustomerId, ...body } = request;

    try {
      const remote = await this.messenger.call(
        'NeoBankService:createAutoramp',
        body,
        requestOptions,
      );
      return this.#applyAutorampRemoteSnapshot(remote);
    } catch (error) {
      if (error instanceof HttpError && error.httpStatus === 409) {
        // Conflict: an autoramp already exists. Refetch the list and return
        // the open route that serves the requested (fiat, destination).
        await this.#replaceAutorampCursorFromList();

        // Only an open route can resolve a 409: a rejected or cancelled row
        // never caused it, and returning one would report a closed route as
        // the create's outcome.
        const match = walletAddress
          ? this.#findUsableAutorampForRoute(
              walletAddress,
              requestedRoute.sourceCurrency,
              requestedRoute.destination,
            )
          : null;

        if (match) {
          return match;
        }

        // An open route for this wallet is stored but its known fiat or
        // destination differs from the request, so returning it would report a
        // route that funds another token as ready. The proxy refuses a second
        // open route per wallet, so one of these blocked the create; prefer the
        // one on the requested fiat, which is the route the user was shown.
        const conflictingCandidates = walletAddress
          ? this.state.autoramps.filter(
              (autoramp) =>
                autoramp.walletAddress.trim().toLowerCase() ===
                  walletAddress.trim().toLowerCase() &&
                !isTerminalAutorampStatus(autoramp.status) &&
                !autorampRouteMatches(autoramp, requestedRoute),
            )
          : [];
        const conflicting =
          conflictingCandidates.find((autoramp) => {
            const storedFiat =
              autoramp.sourceCurrency ?? autoramp.depositRailsSummary?.currency;
            return (
              requestedRoute.sourceCurrency !== undefined &&
              storedFiat !== undefined &&
              storedFiat.trim().toLowerCase() ===
                requestedRoute.sourceCurrency.trim().toLowerCase()
            );
          }) ?? conflictingCandidates[0];
        if (conflicting) {
          throw new AutorampDestinationConflictError({
            existingAutorampId: conflicting.id,
            existing: {
              // The rails fallback settled the decision, so report it too
              // rather than calling a known fiat unknown.
              sourceCurrency:
                conflicting.sourceCurrency ??
                conflicting.depositRailsSummary?.currency,
              destination: conflicting.destination,
            },
            requested: requestedRoute,
          });
        }

        // No matching autoramp found after 409. This can happen if the
        // conflicting autoramp belongs to a different wallet, or was
        // deleted between the POST and the refetch.
        throw new Error(
          `Autoramp creation returned HTTP 409 (already exists), but no matching autoramp was found${walletAddress ? ` for wallet ${walletAddress}` : ''}. The existing autoramp may belong to a different wallet or have been deleted.`,
        );
      }
      throw error;
    }
  }

  /**
   * Resolves the vendor `customer_id` for autoramp / Money Account operations
   * via `GET /neobank/customers/me` (the proxy derives the caller from the
   * verified JWT `sub`).
   *
   * @returns The vendor customer id.
   */
  async resolveAutorampCustomerId(): Promise<string> {
    this.#assertNetworkAccessAllowed();
    return (await this.#resolveMoonpayCustomer()).id;
  }

  /**
   * Loads the MoonPay customer for the signed-in caller, including lifecycle
   * `status`. Wallet registration is allowed only when that status is `Active`.
   *
   * @returns The customer id and status.
   */
  async #resolveMoonpayCustomer(): Promise<MoonpayCustomerRecord> {
    const customer = readMoonpayCustomerRecord(
      await this.messenger.call('NeoBankService:getCustomer'),
    );
    if (!customer) {
      throw new Error(
        'Cannot resolve MoonPay customer id: no MoonPay customer exists for the signed-in caller.',
      );
    }
    return customer;
  }

  /**
   * Registers a Money Account wallet with MoonPay Iron via neobank-proxy.
   *
   * @param params - Money Account wallet registration parameters.
   * @param params.address - Monad Money Account address.
   * @returns The registration state, or `{ type: 'lookupUnavailable' }` when
   * the address-list lookup fails (never treated as unregistered).
   */
  async registerMoneyAccountWallet({
    address,
  }: {
    address: string;
  }): Promise<MoneyAccountWalletRegistrationResult> {
    this.#assertNetworkAccessAllowed();
    let machine = transitionWalletRegistration(
      createInitialWalletRegistrationState(),
      { type: 'START' },
    );

    const toExistingResult = (
      status: RegistrationStatus,
    ): MoneyAccountWalletRegistrationResult | undefined => {
      if (status.type === 'active') {
        return { type: 'alreadyRegistered', registration: status.registration };
      }
      if (status.type === 'disabled') {
        return {
          type: 'registeredDisabled',
          registration: status.registration,
        };
      }
      return undefined;
    };

    const customer = await this.#resolveMoonpayCustomer();
    const { id: customerId } = customer;

    const toLookupUnavailableResult = (
      error: unknown,
    ): LookupUnavailableResult => {
      machine = transitionWalletRegistration(machine, {
        type: 'LOOKUP_FAILED',
      });
      return {
        type: 'lookupUnavailable',
        error:
          error instanceof WalletRegistrationError
            ? error
            : new WalletRegistrationError('lookupUnavailable', {
                message: 'self-hosted address lookup failed',
                body: error instanceof Error ? error.message : undefined,
              }),
      };
    };

    const lookup = async (): Promise<
      RegistrationStatus | LookupUnavailableResult
    > => {
      try {
        return await this.messenger.call(
          'NeoBankService:getWalletRegistrationStatus',
          { address },
        );
      } catch (error) {
        return toLookupUnavailableResult(error);
      }
    };

    const applyLookup = (
      status: RegistrationStatus,
    ): MoneyAccountWalletRegistrationResult | undefined => {
      let eventType: 'LOOKUP_ACTIVE' | 'LOOKUP_DISABLED' | 'LOOKUP_ABSENT' =
        'LOOKUP_ABSENT';
      if (status.type === 'active') {
        eventType = 'LOOKUP_ACTIVE';
      } else if (status.type === 'disabled') {
        eventType = 'LOOKUP_DISABLED';
      }
      machine = transitionWalletRegistration(machine, {
        type: eventType,
      });
      return toExistingResult(status);
    };

    const resolveLookup = async (): Promise<
      MoneyAccountWalletRegistrationResult | undefined
    > => {
      const status = await lookup();
      if (status.type === 'lookupUnavailable') {
        return status;
      }
      return applyLookup(status);
    };

    const existingResult = await resolveLookup();
    if (existingResult) {
      return this.#finishMoneyAccountWalletRegistration(
        address,
        existingResult,
      );
    }

    if (customer.status !== 'Active') {
      throw new WalletRegistrationError('forbidden', {
        message:
          'MoonPay customer must be Active before a self-hosted wallet can be registered',
      });
    }

    let idempotencyKey = createIdempotencyKey();
    let lastMessage: string | undefined;

    while (true) {
      const message = buildOwnershipMessage({
        address,
        customerId,
        now: new Date(),
      });
      if (lastMessage !== undefined && message !== lastMessage) {
        idempotencyKey = createIdempotencyKey();
      }
      lastMessage = message;

      let signature: string;
      try {
        signature = await this.messenger.call(
          'KeyringController:signPersonalMessage',
          { data: message, from: address },
        );
        machine = transitionWalletRegistration(machine, { type: 'SIGN_OK' });
      } catch (error) {
        machine = transitionWalletRegistration(machine, {
          type: 'SIGN_FAILED',
          retryable: false,
        });
        throw error;
      }

      try {
        const result = await this.messenger.call(
          'NeoBankService:registerSelfHostedWallet',
          {
            address,
            message,
            signature,
            idempotencyKey,
          },
        );
        machine = transitionWalletRegistration(machine, { type: 'SUBMIT_OK' });
        return this.#finishMoneyAccountWalletRegistration(address, result);
      } catch (error) {
        if (!(error instanceof WalletRegistrationError)) {
          machine = transitionWalletRegistration(machine, {
            type: 'SUBMIT_TERMINAL',
          });
          throw error;
        }

        if (error.kind === 'conflict') {
          machine = transitionWalletRegistration(machine, {
            type: 'SUBMIT_CONFLICT',
          });
        } else if (error.kind === 'transient') {
          machine = transitionWalletRegistration(machine, {
            type: 'SUBMIT_TRANSIENT',
          });
        } else if (error.kind === 'validation') {
          machine = transitionWalletRegistration(machine, {
            type: 'SUBMIT_VALIDATION',
            utcRollover:
              buildOwnershipMessage({
                address,
                customerId,
                now: new Date(),
              }) !== message,
          });
        } else if (error.kind === 'rateLimited') {
          machine = transitionWalletRegistration(machine, {
            type: 'SUBMIT_RATE_LIMITED',
          });
        } else {
          machine = transitionWalletRegistration(machine, {
            type: 'SUBMIT_TERMINAL',
          });
        }

        if (
          machine.status === 'disambiguate409' ||
          machine.status === 'checkThenRetry'
        ) {
          const reconciledResult = await resolveLookup();
          if (reconciledResult) {
            return this.#finishMoneyAccountWalletRegistration(
              address,
              reconciledResult,
            );
          }
        }

        if (machine.status !== 'signing') {
          throw error;
        }
      }
    }
  }

  /**
   * Reads VBA onboarding facts. Hosts map the returned
   * {@link VbaOnboardingSnapshot} onto their own funnel; this method does not
   * name screens.
   *
   * The read uses the persisted KYC session. `refreshKyc` performs one
   * session-status GET when a session id is already stored and `finalStatus`
   * is not terminal. `refreshAutoramps` lists autoramps when KYC is approved,
   * unless a stored route already confirms the requested route. A route whose
   * fiat or destination is unknown does not confirm a requested fiat or
   * destination, so it never skips a refresh. An approved session with no
   * usable autoramp returns `needs_wallet_registration` or
   * `needs_source_currency` only when
   * `GET /neobank/customers/{external_id}/external` reports
   * `status: 'Active'`. Any other customer status returns `not_ready`.
   *
   * A route the caller names with `sourceCurrency` and `destination` makes
   * "usable" mean a route for that `(fiat, destination)`: a stored route for
   * another fiat or token is not usable, while a stored route whose fiat or
   * destination is unknown is. When an open route leaves a requested fiat or
   * destination unknown, this lists autoramps so rows persisted before the
   * cursor carried the route can learn it: once per wallet per session without
   * `refreshAutoramps`, and on every call with it, since the refresh was asked
   * for. A failed or still-unsettled fetch falls back to the stored answer, and
   * an unrequested list is not fetched again for that wallet in this session.
   *
   * It does not sign, post a self-hosted address, create an autoramp, or start
   * KYC polling.
   *
   * Overlapping calls for the same wallet and route share one run; a call that
   * names another route runs on its own, since the answer is route-specific.
   *
   * @param params - VBA onboarding parameters.
   * @param params.walletAddress - Monad Money Account wallet address.
   * @param params.refreshKyc - When true, fetch session status once for a
   * non-terminal persisted session. A failed GET keeps that session. Defaults
   * to false.
   * @param params.refreshAutoramps - When true, replace the autoramp cursor
   * from `GET /neobank/autoramps` unless a stored route already confirms the
   * requested route. Defaults to false.
   * @param params.sourceCurrency - Fiat code the usable route must serve. When
   * absent, any stored fiat matches.
   * @param params.destination - Token and chain the usable route must fund.
   * When absent, any stored destination matches.
   * @returns Independent KYC and autoramp facts for the current customer.
   */
  async hydrateVbaOnboarding({
    walletAddress,
    refreshKyc = false,
    refreshAutoramps = false,
    sourceCurrency,
    destination,
  }: {
    walletAddress: string;
    refreshKyc?: boolean;
    refreshAutoramps?: boolean;
    sourceCurrency?: string;
    destination?: AutorampDestination;
  }): Promise<VbaOnboardingSnapshot> {
    this.#assertNetworkAccessAllowed();
    const hydrationKey = buildVbaHydrationKey({
      walletAddress,
      sourceCurrency,
      destination,
    });
    const inFlight = this.#vbaOnboardingHydrations.get(hydrationKey);
    if (inFlight) {
      return await inFlight;
    }

    const hydrationPromise = this.#hydrateVbaOnboarding({
      walletAddress,
      refreshKyc,
      refreshAutoramps,
      sourceCurrency,
      destination,
    });
    this.#vbaOnboardingHydrations.set(hydrationKey, hydrationPromise);

    try {
      return await hydrationPromise;
    } finally {
      // A re-entrant call with this key returned above without setting, so the
      // entry is this run's promise.
      this.#vbaOnboardingHydrations.delete(hydrationKey);
    }
  }

  async #hydrateVbaOnboarding({
    walletAddress,
    refreshKyc,
    refreshAutoramps,
    sourceCurrency,
    destination,
  }: {
    walletAddress: string;
    refreshKyc: boolean;
    refreshAutoramps: boolean;
    sourceCurrency: string | undefined;
    destination: AutorampDestination | undefined;
  }): Promise<VbaOnboardingSnapshot> {
    let session = this.messenger.call('KycController:readSessionStatus');

    // A persisted session can outlive the identity that created it. Reusing it
    // makes session-scoped calls fail closed. Discard it before any fetch, with
    // the registration rows and autoramp cursor it left behind, since neither
    // is keyed by profile.
    if (session && !(await this.#isVbaSessionOwnedByCurrentProfile(session))) {
      this.messenger.call('KycController:clearState');
      this.#autorampRouteRefreshAttempted.clear();
      this.#withdrawalStateGeneration += 1;
      this.#withdrawalStateRefresh = null;
      this.#withdrawalStateLoad = null;
      this.#withdrawalAccountAdds.clear();
      this.#withdrawalResumeDone.clear();
      this.update((state) => {
        state.moneyAccountWalletRegistrations = [];
        state.autoramps = [];
        state.autorampTransactionRecords = {};
        state.vbaAutorampListFetchedAt = null;
        state.vbaCustomerAbilities = null;
        state.withdrawalAccounts = [];
        state.withdrawalAutoramps = [];
        state.withdrawalLimit = null;
        state.withdrawalStateFetchedAt = null;
      });
      return { ...EMPTY_VBA_ONBOARDING_SNAPSHOT };
    }

    if (
      refreshKyc &&
      session?.id &&
      !TERMINAL_VBA_KYC_FINAL_STATUSES.has(session.finalStatus)
    ) {
      try {
        session = await this.messenger.call(
          'KycController:fetchSessionStatusOnce',
          session.id,
        );
      } catch (error) {
        if (error instanceof HttpError && error.httpStatus === 404) {
          this.messenger.call('KycController:clearState');
          return { ...EMPTY_VBA_ONBOARDING_SNAPSHOT };
        }
        // The persisted session is already in hand. A transient status GET
        // must not reject the read.
      }
    }

    if (!session) {
      return { ...EMPTY_VBA_ONBOARDING_SNAPSHOT };
    }

    const vendorDisclaimersComplete = await this.messenger.call(
      'KycController:hasCompletedVendorDisclaimers',
    );
    const sessionDisclaimersComplete = await this.messenger.call(
      'KycController:hasCompletedSessionDisclaimers',
    );
    const providerFlowStatus = this.messenger.call(
      'KycController:getProviderFlowStatus',
    );

    const snapshot: VbaOnboardingSnapshot = {
      sessionExists: true,
      vendorDisclaimersComplete,
      sessionDisclaimersComplete,
      providerFlowStatus,
      kycStatus: resolveVbaKycStatus(session, providerFlowStatus),
      autorampStatus: 'not_ready',
    };

    if (snapshot.kycStatus !== 'approved') {
      return snapshot;
    }
    if (!walletAddress.trim()) {
      throw new Error('walletAddress is required after KYC acceptance.');
    }

    // A row persisted before the cursor carried its fiat and destination cannot
    // confirm a route the caller named. When a requested field is left
    // unsettled, list autoramps before answering from the stored row, and
    // accept a route the remote still omits. A caller that did not ask for a
    // refresh lists once per session, which keeps a remote that never names the
    // route from costing a GET on every hydration; a caller that asked for one
    // lists on every call, since an unknown stored route matches anything and
    // would otherwise answer it from the pre-refresh cursor. The fetch is
    // opportunistic, so a failure falls through to the stored answer rather
    // than downgrading a usable route.
    const attemptedWallet = walletAddress.trim().toLowerCase();
    const routeUnsettled = this.#isStoredRouteUnsettled(
      walletAddress,
      sourceCurrency,
      destination,
    );
    let listedAutoramps = false;
    if (routeUnsettled && refreshAutoramps) {
      listedAutoramps = true;
      try {
        // Not `reuseInFlight`: the caller asked for a list fetched after they
        // asked, so joining an older one would answer with stale data.
        await this.#replaceAutorampCursorFromList();
      } catch {
        // Keep the cursor: an unknown route still matches the request.
      }
    } else if (routeUnsettled) {
      if (this.#autorampRouteRefreshAttempted.has(attemptedWallet)) {
        // Another hydration for this wallet is listing autoramps right now.
        // Wait for it, so this route is not answered from the pre-refresh
        // cursor, where an unknown stored route matches anything.
        const inFlightList = this.#autorampListReplace;
        if (inFlightList) {
          try {
            await inFlightList;
          } catch {
            // The other hydration reports the failed fetch.
          }
        }
      } else {
        // Record the attempt before the fetch, so a failing endpoint or a
        // second caller cannot start another one.
        this.#autorampRouteRefreshAttempted.add(attemptedWallet);
        try {
          await this.#replaceAutorampCursorFromList({ reuseInFlight: true });
        } catch {
          // Keep the cursor: an unknown route still matches the request.
        }
      }
    }

    if (
      this.#findUsableAutorampForRoute(
        walletAddress,
        sourceCurrency,
        destination,
      )
    ) {
      return { ...snapshot, autorampStatus: 'ready' };
    }

    if (refreshAutoramps && !listedAutoramps) {
      try {
        await this.#replaceAutorampCursorFromList();
      } catch {
        return { ...snapshot, autorampStatus: 'retryable_failure' };
      }
      if (
        this.#findUsableAutorampForRoute(
          walletAddress,
          sourceCurrency,
          destination,
        )
      ) {
        return { ...snapshot, autorampStatus: 'ready' };
      }
    }

    let customer: MoonpayCustomerRecord;
    try {
      customer = await this.#resolveMoonpayCustomer();
    } catch {
      return { ...snapshot, autorampStatus: 'retryable_failure' };
    }
    if (customer.status !== 'Active') {
      return { ...snapshot, autorampStatus: 'not_ready' };
    }

    const registration = this.state.moneyAccountWalletRegistrations.find(
      (row) =>
        row.walletAddress.trim().toLowerCase() ===
        walletAddress.trim().toLowerCase(),
    );
    if (!registration) {
      return { ...snapshot, autorampStatus: 'needs_wallet_registration' };
    }
    return { ...snapshot, autorampStatus: 'needs_source_currency' };
  }

  /**
   * Writes the registration row after a successful register outcome.
   * `lookupUnavailable` writes nothing.
   *
   * @param address - Money Account wallet address.
   * @param result - Registration outcome.
   * @returns The same outcome.
   */
  #finishMoneyAccountWalletRegistration(
    address: string,
    result: MoneyAccountWalletRegistrationResult,
  ): MoneyAccountWalletRegistrationResult {
    if (result.type === 'lookupUnavailable') {
      return result;
    }
    const normalized = address.trim().toLowerCase();
    const status = result.type === 'registeredDisabled' ? 'disabled' : 'active';
    const row: MoneyAccountWalletRegistration = {
      walletAddress: normalized,
      status,
      updatedAt: Date.now(),
    };
    this.update((state) => {
      const index = state.moneyAccountWalletRegistrations.findIndex(
        (existing) =>
          existing.walletAddress.trim().toLowerCase() === normalized,
      );
      if (index === -1) {
        state.moneyAccountWalletRegistrations.push(row);
      } else {
        state.moneyAccountWalletRegistrations[index] = row;
      }
    });
    return result;
  }

  /**
   * Ids of rejected or cancelled autoramps for a route, used in create keys.
   * An id stays in the key while its stored route is unknown or matches the
   * request; a refresh that teaches a row a different fiat or destination
   * drops it out again, so the key can lose an id it once carried.
   *
   * @param walletAddress - Destination wallet address.
   * @param sourceCurrency - Requested source fiat.
   * @param destination - Requested destination token and chain.
   * @returns Terminal autoramp ids for that wallet and route.
   */
  #terminalAutorampIdsForRoute(
    walletAddress: string,
    sourceCurrency: string | undefined,
    destination: AutorampDestination | undefined,
  ): string[] {
    const normalized = walletAddress.trim().toLowerCase();
    return this.state.autoramps
      .filter(
        (autoramp) =>
          autoramp.walletAddress.toLowerCase() === normalized &&
          isTerminalAutorampStatus(autoramp.status) &&
          autorampRouteMatches(autoramp, { sourceCurrency, destination }),
      )
      .map((autoramp) => autoramp.id);
  }

  /**
   * Whether a list fetch could tell the caller something its cursor cannot: no
   * open route confirms the requested route, and one leaves a requested field
   * unknown. A route that already confirms the request settles it, so a fetch
   * would only cost a request.
   *
   * @param walletAddress - Destination wallet address.
   * @param sourceCurrency - Requested source fiat, when the caller named one.
   * @param destination - Requested destination token and chain, when named.
   * @returns Whether a fetch could settle a requested field.
   */
  #isStoredRouteUnsettled(
    walletAddress: string,
    sourceCurrency: string | undefined,
    destination: AutorampDestination | undefined,
  ): boolean {
    if (!sourceCurrency && !destination) {
      return false;
    }
    const normalized = walletAddress.trim().toLowerCase();
    let unsettled = false;
    for (const autoramp of this.state.autoramps) {
      if (
        autoramp.walletAddress.toLowerCase() !== normalized ||
        isTerminalAutorampStatus(autoramp.status)
      ) {
        continue;
      }
      const storedFiat =
        autoramp.sourceCurrency ?? autoramp.depositRailsSummary?.currency;
      const storedDestination = autoramp.destination;
      if (
        (!sourceCurrency || storedFiat) &&
        (!destination || storedDestination) &&
        autorampRouteMatches(autoramp, { sourceCurrency, destination })
      ) {
        return false;
      }
      if (
        (sourceCurrency && !storedFiat) ||
        (destination && !storedDestination)
      ) {
        unsettled = true;
      }
    }
    return unsettled;
  }

  /**
   * Finds a usable (non-terminal) autoramp that serves a route: the same
   * wallet, and a stored fiat and destination that are unknown or match the
   * request.
   *
   * @param walletAddress - Destination wallet address.
   * @param sourceCurrency - Requested source fiat, when the caller named one.
   * @param destination - Requested destination token and chain, when named.
   * @returns The usable match, or null when there is none.
   */
  #findUsableAutorampForRoute(
    walletAddress: string,
    sourceCurrency?: string,
    destination?: AutorampDestination,
  ): AutorampAccount | null {
    const normalized = walletAddress.trim().toLowerCase();
    return (
      this.state.autoramps.find(
        (autoramp) =>
          autoramp.walletAddress.toLowerCase() === normalized &&
          !isTerminalAutorampStatus(autoramp.status) &&
          autorampRouteMatches(autoramp, { sourceCurrency, destination }),
      ) ?? null
    );
  }

  /**
   * Replaces the autoramp cursor from `GET /neobank/autoramps` and records
   * `vbaAutorampListFetchedAt` only after that GET succeeds.
   *
   * @param options - Replace options.
   * @param options.reuseInFlight - When true, a caller joins a fetch already in
   * flight instead of issuing its own. Used by the opportunistic hydration
   * lookup; a 409 refetch and `refreshAutoramps` need a list fetched after they
   * asked, so they always fetch.
   * @returns Resolves once the cursor holds the fetched list.
   */
  async #replaceAutorampCursorFromList({
    reuseInFlight = false,
  }: { reuseInFlight?: boolean } = {}): Promise<void> {
    if (!reuseInFlight) {
      return await this.#fetchAndReplaceAutorampCursor();
    }
    this.#autorampListReplace ??= this.#fetchAndReplaceAutorampCursor().finally(
      () => {
        this.#autorampListReplace = null;
      },
    );
    return await this.#autorampListReplace;
  }

  /**
   * Fetches the autoramp list and replaces the cursor with it.
   *
   * @returns Resolves once the cursor holds the fetched list.
   */
  async #fetchAndReplaceAutorampCursor(): Promise<void> {
    const remoteAutoramps = await this.messenger.call(
      'NeoBankService:getAutoramps',
    );
    const remoteAutorampIds = new Set(
      remoteAutoramps.map((autoramp) => autoramp.id),
    );
    for (const autoramp of remoteAutoramps) {
      this.#applyAutorampRemoteSnapshot(autoramp);
    }
    this.update((state) => {
      state.autoramps = state.autoramps.filter((autoramp) =>
        remoteAutorampIds.has(autoramp.id),
      );
      for (const autorampId of Object.keys(state.autorampTransactionRecords)) {
        if (!remoteAutorampIds.has(autorampId)) {
          delete state.autorampTransactionRecords[autorampId];
        }
      }
      state.vbaAutorampListFetchedAt = Date.now();
    });
  }

  /**
   * Whether a persisted KYC session belongs to the currently signed-in profile.
   * A session's `externalUserId` is the canonical profile id captured when the
   * session was created, so it must match the current profile for the session
   * to be reused. When the current identity cannot be resolved, err on the side
   * of keeping the session (return `true`) so a transient profile-read failure
   * never discards a valid session.
   *
   * @param session - The persisted KYC session status to check.
   * @returns Whether the session is owned by the current profile.
   */
  async #isVbaSessionOwnedByCurrentProfile(
    session: KycControllerSessionStatus,
  ): Promise<boolean> {
    const profile = await this.messenger.call(
      'AuthenticationController:getSessionProfile',
    );
    const canonicalId =
      typeof profile?.canonicalProfileId === 'string' &&
      profile.canonicalProfileId.length > 0
        ? profile.canonicalProfileId
        : profile?.profileId;
    if (typeof canonicalId !== 'string' || canonicalId.length === 0) {
      return true;
    }
    return session.externalUserId === canonicalId;
  }

  /**
   * Removes a local autoramp last-seen cursor by id.
   *
   * @param autorampId - MoonPay autoramp id.
   */
  removeAutoramp(autorampId: string): void {
    this.update((state) => {
      state.autoramps = state.autoramps.filter(
        (autoramp) => autoramp.id !== autorampId,
      );
      delete state.autorampTransactionRecords[autorampId];
    });
  }

  /**
   * Marks that the UI has already notified for the autoramp's current status.
   *
   * @param autorampId - MoonPay autoramp id.
   */
  markAutorampAsNotified(autorampId: string): void {
    const existing = this.state.autoramps.find(
      (autoramp) => autoramp.id === autorampId,
    );
    if (!existing) {
      return;
    }
    const notified = markAutorampNotified(existing);
    this.update((state) => {
      const idx = state.autoramps.findIndex(
        (autoramp) => autoramp.id === autorampId,
      );
      if (idx !== -1) {
        state.autoramps[idx] = notified;
      }
    });
  }

  /**
   * Applies a remote autoramp snapshot from a websocket / webhook push. A push
   * for a known withdrawal autoramp only updates its status in
   * `withdrawalAutoramps`, and the deposit autoramps stay as they are.
   *
   * @param remote - Remote autoramp snapshot.
   * @returns The updated local account. For a withdrawal autoramp, the
   * snapshot as an account that is not stored in `autoramps`.
   */
  applyAutorampStatusFromPush(remote: AutorampRemoteSnapshot): AutorampAccount {
    const withdrawalIndex = this.state.withdrawalAutoramps.findIndex(
      (autoramp) => autoramp.id === remote.id,
    );
    if (withdrawalIndex !== -1) {
      this.update((state) => {
        state.withdrawalAutoramps[withdrawalIndex].status = remote.status;
      });
      return applyAutorampRemoteStatus(null, remote).account;
    }
    return this.#applyAutorampRemoteSnapshot(remote);
  }

  /**
   * Fetches one autoramp from the neo-bank proxy and applies it to the
   * last-seen cursor. Does not recreate a cursor that was removed while the
   * request was in flight.
   *
   * @param autorampId - MoonPay autoramp id.
   * @returns The updated local account, or an unpersisted snapshot if the
   * cursor was removed during the fetch.
   */
  async refreshAutoramp(autorampId: string): Promise<AutorampAccount> {
    this.#assertNetworkAccessAllowed();
    const remote = await this.messenger.call(
      'NeoBankService:getAutoramp',
      autorampId,
    );
    return this.#applyAutorampRemoteSnapshot(remote, { allowInsert: false });
  }

  /**
   * Fetches the MoonPay customer's rail abilities from the neo-bank proxy and
   * stores them in `vbaCustomerAbilities`. A failed fetch throws and leaves the
   * stored value unchanged.
   *
   * @returns The fetched abilities.
   */
  async refreshCustomerAbilities(): Promise<NeoBankCustomerAbilities> {
    this.#assertNetworkAccessAllowed();
    const abilities = await this.messenger.call(
      'NeoBankService:getCustomerAbilities',
    );
    this.update((state) => {
      state.vbaCustomerAbilities = abilities;
    });
    return abilities;
  }

  /**
   * Fetches the saved bank accounts, Pix keys and withdrawal autoramps, and
   * replaces `withdrawalAccounts` and `withdrawalAutoramps` with them. Each
   * withdrawal autoramp is linked to its saved account while the account
   * numbers are in memory; only the account id is stored. Overlapping calls
   * share one fetch. When any list fails, the call throws and the stored
   * state stays as it was.
   *
   * @returns The stored withdrawal accounts and autoramps, empty when the
   * state was cleared for another profile during the fetch.
   */
  async refreshWithdrawalState(): Promise<WithdrawalStateSnapshot> {
    this.#assertNetworkAccessAllowed();
    if (!this.#withdrawalStateRefresh) {
      const refresh = this.#fetchWithdrawalState().finally(() => {
        if (this.#withdrawalStateRefresh === refresh) {
          this.#withdrawalStateRefresh = null;
        }
      });
      this.#withdrawalStateRefresh = refresh;
    }
    return await this.#withdrawalStateRefresh;
  }

  /**
   * Loads what the withdraw entry point needs when Money opens: the saved
   * accounts and withdrawal autoramps (see
   * {@link RampsController.refreshWithdrawalState}), the payout abilities in
   * `vbaCustomerAbilities` and the remaining limit in `withdrawalLimit`. The
   * parts load in parallel, and a part whose fetch fails keeps its stored
   * value, so the call does not reject for a failed part. A 404 from the
   * abilities or limit read means there is no customer yet and is not a
   * failure: the limit becomes null and the abilities stay as they are.
   * `withdrawalStateFetchedAt` is set only when every part loads. A call
   * joins a running load that covers all its currencies; otherwise a new load
   * for both sets of currencies starts once the running one ends.
   *
   * A registered account in an open currency with no open withdrawal
   * autoramp, left by an add that stopped early, gets its autoramp here,
   * unless MoonPay rejected the account's last one. A failed create does not
   * fail the load. An account is asked for at most once until the profile
   * changes, once created or refused by the limit.
   *
   * @param params - Load parameters.
   * @param params.payoutCurrencies - The payout currencies open for
   * withdrawals. When empty, nothing is fetched. Otherwise every part loads
   * for every currency.
   * @returns Whether the load was skipped, and the parts that failed.
   */
  async loadWithdrawalState({
    payoutCurrencies,
  }: {
    payoutCurrencies: readonly NeoBankPayoutCurrency[];
  }): Promise<WithdrawalStateLoadResult> {
    if (payoutCurrencies.length === 0) {
      return { skipped: true, failed: [] };
    }
    this.#assertNetworkAccessAllowed();
    const running = this.#withdrawalStateLoad;
    if (
      running &&
      payoutCurrencies.every((currency) => running.currencies.has(currency))
    ) {
      return await running.promise;
    }
    const currencies = new Set([
      ...(running?.currencies ?? []),
      ...payoutCurrencies,
    ]);
    // The resume only covers the currencies a load started with.
    const promise = (async (): Promise<WithdrawalStateLoadResult> => {
      await running?.promise;
      return await this.#loadWithdrawalState([...currencies]);
    })().finally(() => {
      if (this.#withdrawalStateLoad?.promise === promise) {
        this.#withdrawalStateLoad = null;
      }
    });
    this.#withdrawalStateLoad = { promise, currencies };
    return await promise;
  }

  async #loadWithdrawalState(
    payoutCurrencies: readonly NeoBankPayoutCurrency[],
  ): Promise<WithdrawalStateLoadResult> {
    const generation = this.#withdrawalStateGeneration;
    // State cleared for another profile during the load wins.
    const isCurrent = (): boolean =>
      generation === this.#withdrawalStateGeneration;
    const [accounts, abilities, limit] = await Promise.allSettled([
      this.refreshWithdrawalState().then(
        async () =>
          await this.#resumeWithdrawalAccounts(payoutCurrencies, isCurrent),
      ),
      this.#loadWithdrawalAbilities(isCurrent),
      this.#loadWithdrawalLimit(isCurrent),
    ]);
    const failed: WithdrawalStatePart[] = [];
    if (accounts.status === 'rejected') {
      failed.push('accounts');
    }
    if (isWithdrawalLoadFailure(abilities)) {
      failed.push('abilities');
    }
    if (limit.status === 'rejected') {
      failed.push('limit');
    }
    if (failed.length === 0 && isCurrent()) {
      this.update((state) => {
        state.withdrawalStateFetchedAt = Date.now();
      });
    }
    return { skipped: false, failed };
  }

  /**
   * Fetches and stores the payout abilities as soon as they arrive, so a
   * slower part of the load cannot hold them back over a newer refresh.
   * Deposit code reads them too, so a 404 rejects and leaves them as they are.
   *
   * @param isCurrent - Whether the load still belongs to the current profile.
   */
  async #loadWithdrawalAbilities(isCurrent: () => boolean): Promise<void> {
    const abilities = await this.messenger.call(
      'NeoBankService:getCustomerAbilities',
    );
    if (isCurrent()) {
      this.update((state) => {
        state.vbaCustomerAbilities = abilities;
      });
    }
  }

  /**
   * Fetches and stores the withdrawal limit as soon as it arrives. A 404
   * means there is no customer yet and stores null.
   *
   * @param isCurrent - Whether the load still belongs to the current profile.
   */
  async #loadWithdrawalLimit(isCurrent: () => boolean): Promise<void> {
    let limit: NeoBankWithdrawalLimit | null;
    try {
      limit = await this.messenger.call('NeoBankService:getWithdrawalLimit');
    } catch (error) {
      if ((error as { httpStatus?: unknown } | null)?.httpStatus !== 404) {
        throw error;
      }
      limit = null;
    }
    if (isCurrent()) {
      this.update((state) => {
        state.withdrawalLimit = limit;
      });
    }
  }

  async #fetchWithdrawalState(): Promise<WithdrawalStateSnapshot> {
    const generation = this.#withdrawalStateGeneration;
    const [fiatAddresses, pixAddresses, autoramps] = await Promise.all([
      this.messenger.call('NeoBankService:getFiatAddresses'),
      this.messenger.call('NeoBankService:getPixAddresses'),
      this.messenger.call('NeoBankService:getWithdrawalAutoramps'),
    ]);
    // State cleared for another profile during the fetch wins.
    if (generation === this.#withdrawalStateGeneration) {
      const accounts = readWithdrawalAccounts(fiatAddresses, pixAddresses);
      const withdrawalAutoramps = readWithdrawalAutoramps(autoramps, {
        fiatAddresses,
        pixAddresses,
      });
      this.update((state) => {
        state.withdrawalAccounts = accounts;
        state.withdrawalAutoramps = withdrawalAutoramps;
      });
    }
    return {
      accounts: this.state.withdrawalAccounts,
      autoramps: this.state.withdrawalAutoramps,
    };
  }

  /**
   * Refreshes the withdrawal state with a fetch that starts after a write,
   * since one already in flight may have started before it.
   *
   * @returns The stored withdrawal accounts and autoramps.
   */
  async #refreshWithdrawalStateAfterWrite(): Promise<WithdrawalStateSnapshot> {
    await this.#withdrawalStateRefresh?.catch(() => undefined);
    return await this.refreshWithdrawalState();
  }

  /**
   * Creates the missing autoramp of each registered account in an open
   * currency, one at a time since the proxy allows one create per customer at
   * once. Never rejects: what fails is tried again on a later load.
   *
   * @param payoutCurrencies - The payout currencies open for withdrawals.
   * @param isCurrent - Whether the load still belongs to the current profile.
   */
  async #resumeWithdrawalAccounts(
    payoutCurrencies: readonly NeoBankPayoutCurrency[],
    isCurrent: () => boolean,
  ): Promise<void> {
    const pending = this.state.withdrawalAccounts.filter(
      (account) =>
        payoutCurrencies.includes(account.currency) &&
        account.status === 'Registered' &&
        !this.#withdrawalResumeDone.has(account.id) &&
        // Only a cancelled autoramp leaves the account without one: an open
        // one needs no other, and MoonPay rejecting one is final.
        !this.state.withdrawalAutoramps.some(
          (autoramp) =>
            autoramp.accountId === account.id &&
            autoramp.status !== 'Cancelled',
        ),
    );
    if (pending.length === 0) {
      return;
    }
    try {
      // US recipients need the account numbers, which state does not keep.
      const fiatAddresses = pending.some(({ currency }) => currency === 'USD')
        ? await this.messenger.call('NeoBankService:getFiatAddresses')
        : [];
      let created = false;
      for (const account of pending) {
        const fiatAddress = fiatAddresses.find(({ id }) => id === account.id);
        const recipient =
          account.currency === 'BRL'
            ? readPixWithdrawalRecipient({ id: account.id, status: '' })
            : fiatAddress && readUsBankWithdrawalRecipient(fiatAddress);
        if (!recipient || !isCurrent()) {
          continue;
        }
        try {
          await this.messenger.call(
            'NeoBankService:createWithdrawalAutoramp',
            buildWithdrawalAutorampRequest(recipient),
          );
          created = true;
          // Ids are per customer, so one added after a profile change
          // matches nothing.
          this.#withdrawalResumeDone.add(account.id);
        } catch (error) {
          if (readProxyErrorCode(error) === 'AUTORAMP_LIMIT_REACHED') {
            this.#withdrawalResumeDone.add(account.id);
          }
        }
      }
      if (created && isCurrent()) {
        await this.#refreshWithdrawalStateAfterWrite();
      }
    } catch {
      // A later load tries again.
    }
  }

  /**
   * Saves a US bank account for withdrawals: registers it with MoonPay, waits
   * until it is `Registered`, creates its withdrawal autoramp (mUSD on Monad
   * to USD by ACH) and waits until MoonPay approves it with a deposit
   * address, then
   * refreshes `withdrawalAccounts` and `withdrawalAutoramps`.
   *
   * An account already saved with the same numbers is reused, and an open
   * withdrawal autoramp already linked to it is returned instead of a new one,
   * so calling again for the same account creates nothing more. Overlapping
   * calls for one account share one add. When MoonPay takes longer than the
   * add waits, it returns with `ready: false` and a later
   * {@link RampsController.loadWithdrawalState} finishes the save.
   *
   * @param details - The account to save.
   * @returns The saved account and its autoramp.
   * @throws {@link WithdrawalAccountError} when the details are refused
   * (`invalid_details`), the account belongs to someone else and the
   * customer may not withdraw to it (`third_party_not_allowed`), MoonPay
   * fails the registration (`registration_failed`) or refuses the autoramp
   * (`limit_reached`, `autoramp_rejected`). Other failed requests are
   * rethrown.
   */
  async addUsBankWithdrawalAccount(
    details: UsBankWithdrawalAccountDetails,
  ): Promise<AddWithdrawalAccountResult> {
    this.#assertNetworkAccessAllowed();
    // ACH numbers are digits only: separators the user typed are dropped.
    const routingDigits = details.routingNumber.replace(/\D/gu, '');
    const accountDigits = details.accountNumber.replace(/\D/gu, '');
    const recipient: WithdrawalRecipient = {
      currency: 'USD',
      routingNumber: routingDigits,
      accountNumber: accountDigits,
    };
    return await this.#shareWithdrawalAccountAdd(
      `USD:${routingDigits}:${accountDigits}`,
      async () =>
        await this.#addWithdrawalAccount<NeoBankFiatAddress>({
          currency: 'USD',
          listSaved: async () =>
            await this.messenger.call('NeoBankService:getFiatAddresses'),
          isSame: (address) => {
            const saved = readUsBankWithdrawalRecipient(address);
            return (
              saved?.currency === 'USD' &&
              saved.routingNumber.replace(/\D/gu, '') === routingDigits &&
              saved.accountNumber.replace(/\D/gu, '') === accountDigits
            );
          },
          register: async () =>
            await this.messenger.call(
              'NeoBankService:registerFiatAddress',
              buildUsBankAccountRegistration({
                ...details,
                routingNumber: routingDigits,
                accountNumber: accountDigits,
              }),
            ),
          readRegisterError: (error) => {
            const reason = readProxyErrorCode(error);
            if (reason === 'THIRD_PARTY_NOT_AVAILABLE') {
              return new WithdrawalAccountError('third_party_not_allowed', {
                reason,
              });
            }
            return readHttpStatus(error) === 400
              ? new WithdrawalAccountError('invalid_details', { reason })
              : undefined;
          },
          toAccount: (address) =>
            readWithdrawalAccounts([{ ...address, currency: 'USD' }], [])[0],
          // The create must match the saved account as MoonPay stored it.
          toRecipient: (address) =>
            readUsBankWithdrawalRecipient(address) ?? recipient,
          linkLists: (address) => ({
            fiatAddresses: [address],
            pixAddresses: [],
          }),
        }),
    );
  }

  /**
   * Saves a Pix key for withdrawals, like
   * {@link RampsController.addUsBankWithdrawalAccount}: registers it, waits
   * until it is `Registered`, creates its withdrawal autoramp (mUSD on Monad
   * to BRL by Pix) and waits until MoonPay approves it with a deposit
   * address. A key already saved with the same type is reused.
   *
   * @param details - The key to save.
   * @returns The saved key and its autoramp.
   * @throws {@link WithdrawalAccountError} when the key is refused
   * (`invalid_details`), MoonPay fails the registration
   * (`registration_failed`) or refuses the autoramp (`limit_reached`,
   * `autoramp_rejected`). Other failed requests are rethrown.
   */
  async addPixWithdrawalAccount(
    details: PixWithdrawalAccountDetails,
  ): Promise<AddWithdrawalAccountResult> {
    this.#assertNetworkAccessAllowed();
    const { pixKeyType, pixKey } = details;
    const comparableKey = normalizePixKey(pixKeyType, pixKey);
    return await this.#shareWithdrawalAccountAdd(
      `BRL:${pixKeyType}:${comparableKey}`,
      async () =>
        await this.#addWithdrawalAccount<NeoBankPixAddress>({
          currency: 'BRL',
          listSaved: async () =>
            await this.messenger.call('NeoBankService:getPixAddresses'),
          isSame: (address) => {
            const account = address.recipient?.account;
            return (
              account?.type?.toUpperCase() === pixKeyType &&
              account.key !== undefined &&
              normalizePixKey(pixKeyType, account.key) === comparableKey
            );
          },
          register: async () =>
            readRegisteredPixAddress(
              await this.messenger.call(
                'NeoBankService:registerPixAddress',
                buildPixKeyRegistration(details),
              ),
            ),
          // MoonPay's Pix refusals carry no stable code.
          readRegisterError: (error) => {
            const status = readHttpStatus(error);
            return status === 400 || status === 422
              ? new WithdrawalAccountError('invalid_details', {
                  reason: readProxyErrorCode(error) ?? `HTTP ${status}`,
                })
              : undefined;
          },
          toAccount: (address) => readWithdrawalAccounts([], [address])[0],
          toRecipient: readPixWithdrawalRecipient,
          linkLists: (address) => ({
            fiatAddresses: [],
            pixAddresses: [address],
          }),
        }),
    );
  }

  /**
   * Shares one in-flight add per account.
   *
   * @param key - Identifies the account being added.
   * @param add - Starts the add.
   * @returns The shared add.
   */
  async #shareWithdrawalAccountAdd(
    key: string,
    add: () => Promise<AddWithdrawalAccountResult>,
  ): Promise<AddWithdrawalAccountResult> {
    let inFlight = this.#withdrawalAccountAdds.get(key);
    if (!inFlight) {
      const started = add().finally(() => {
        if (this.#withdrawalAccountAdds.get(key) === started) {
          this.#withdrawalAccountAdds.delete(key);
        }
      });
      this.#withdrawalAccountAdds.set(key, started);
      inFlight = started;
    }
    return await inFlight;
  }

  async #addWithdrawalAccount<Address extends { id: string; status: string }>(
    steps: WithdrawalAccountSteps<Address>,
  ): Promise<AddWithdrawalAccountResult> {
    const generation = this.#withdrawalStateGeneration;
    // State cleared for another profile during the add wins.
    const assertCurrent = (): void => {
      if (generation !== this.#withdrawalStateGeneration) {
        throw new Error(
          'Stopped saving the withdrawal account: the VBA state was cleared for another profile',
        );
      }
    };

    const saved = findSavedWithdrawalAccount(
      await steps.listSaved(),
      steps.isSame,
    );
    assertCurrent();
    let address = saved ?? (await this.#registerWithdrawalAccount(steps));
    assertCurrent();
    address = await this.#waitForWithdrawalAccountRegistration(
      steps,
      address,
      assertCurrent,
    );

    let autoramp: WithdrawalAutoramp | undefined;
    const found =
      address.status === 'Registered'
        ? await this.#findOrCreateWithdrawalAutoramp(
            steps,
            address,
            assertCurrent,
          )
        : undefined;
    if (found) {
      const remote = await this.#waitForWithdrawalDepositAddress(
        found,
        assertCurrent,
      );
      const depositAddress = readWithdrawalDepositAddress(remote);
      autoramp = {
        id: remote.id,
        status: remote.status,
        currency: steps.currency,
        ...(depositAddress ? { depositAddress } : {}),
        accountId: address.id,
      };
    }

    assertCurrent();
    try {
      await this.#refreshWithdrawalStateAfterWrite();
    } catch {
      // The account is saved; the next load stores it.
    }
    return {
      ready: autoramp !== undefined && isWithdrawalAutorampReady(autoramp),
      account: steps.toAccount(address),
      ...(autoramp ? { autoramp } : {}),
    };
  }

  /**
   * Registers the account. When MoonPay answers that it is already saved, the
   * saved one is used.
   *
   * @param steps - The steps for this kind of account.
   * @returns The saved account.
   */
  async #registerWithdrawalAccount<
    Address extends { id: string; status: string },
  >(steps: WithdrawalAccountSteps<Address>): Promise<Address> {
    try {
      return await steps.register();
    } catch (error) {
      if (readHttpStatus(error) === 409) {
        const saved = findSavedWithdrawalAccount(
          await steps.listSaved(),
          steps.isSame,
          { includeFailed: true },
        );
        if (saved) {
          return saved;
        }
      }
      throw steps.readRegisterError(error) ?? error;
    }
  }

  /**
   * Waits until the account is `Registered`, for a bounded time.
   *
   * @param steps - The steps for this kind of account.
   * @param saved - The account as last read.
   * @param assertCurrent - Throws once the profile changed.
   * @returns The account as last read, `Registered` unless the wait ran out.
   */
  async #waitForWithdrawalAccountRegistration<
    Address extends { id: string; status: string },
  >(
    steps: WithdrawalAccountSteps<Address>,
    saved: Address,
    assertCurrent: () => void,
  ): Promise<Address> {
    let address = saved;
    for (let attempt = 1; ; attempt += 1) {
      if (FAILED_WITHDRAWAL_ACCOUNT_STATUSES.has(address.status)) {
        throw new WithdrawalAccountError('registration_failed', {
          reason: address.status,
        });
      }
      if (
        address.status === 'Registered' ||
        attempt >= WITHDRAWAL_ACCOUNT_POLLING.registrationAttempts
      ) {
        return address;
      }
      await this.#waitForWithdrawalPoll();
      assertCurrent();
      const { id } = address;
      address =
        (await steps.listSaved()).find((candidate) => candidate.id === id) ??
        address;
    }
  }

  /**
   * Returns the open withdrawal autoramp already linked to the account, or
   * creates one. Creates the proxy refuses only for now are retried a few
   * times, then left to a later load.
   *
   * @param steps - The steps for this kind of account.
   * @param address - The registered account.
   * @param assertCurrent - Throws once the profile changed.
   * @returns The autoramp, or undefined when the proxy still refused the
   * create for now.
   */
  async #findOrCreateWithdrawalAutoramp<
    Address extends { id: string; status: string },
  >(
    steps: WithdrawalAccountSteps<Address>,
    address: Address,
    assertCurrent: () => void,
  ): Promise<NeoBankWithdrawalAutorampResponse | undefined> {
    const autoramps = await this.messenger.call(
      'NeoBankService:getWithdrawalAutoramps',
    );
    const linked = readWithdrawalAutoramps(
      autoramps,
      steps.linkLists(address),
    ).find(
      (autoramp) =>
        autoramp.accountId === address.id && isOpenWithdrawalAutoramp(autoramp),
    );
    const existing = autoramps.find(({ id }) => id === linked?.id);
    if (existing) {
      return existing;
    }
    assertCurrent();
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.messenger.call(
          'NeoBankService:createWithdrawalAutoramp',
          buildWithdrawalAutorampRequest(steps.toRecipient(address)),
        );
      } catch (error) {
        const reason = readProxyErrorCode(error);
        if (reason === 'AUTORAMP_LIMIT_REACHED') {
          throw new WithdrawalAccountError('limit_reached', { reason });
        }
        if (
          reason === undefined ||
          !RETRYABLE_WITHDRAWAL_CREATE_CODES.has(reason)
        ) {
          throw error;
        }
        if (attempt >= WITHDRAWAL_ACCOUNT_POLLING.createAttempts) {
          // The account is saved; a later load creates the autoramp.
          return undefined;
        }
      }
      await this.#waitForWithdrawalPoll();
      assertCurrent();
    }
  }

  /**
   * Waits until the autoramp is `Approved` with its deposit address, for a
   * bounded time.
   *
   * @param created - The autoramp as created or found.
   * @param assertCurrent - Throws once the profile changed.
   * @returns The autoramp as last read.
   */
  async #waitForWithdrawalDepositAddress(
    created: NeoBankWithdrawalAutorampResponse,
    assertCurrent: () => void,
  ): Promise<NeoBankWithdrawalAutorampResponse> {
    let autoramp = created;
    for (let attempt = 1; ; attempt += 1) {
      if (!isOpenWithdrawalAutoramp(autoramp)) {
        throw new WithdrawalAccountError('autoramp_rejected', {
          reason: autoramp.status,
        });
      }
      if (
        isWithdrawalAutorampReady({
          status: autoramp.status,
          depositAddress: readWithdrawalDepositAddress(autoramp),
        }) ||
        attempt >= WITHDRAWAL_ACCOUNT_POLLING.depositAddressAttempts
      ) {
        return autoramp;
      }
      await this.#waitForWithdrawalPoll();
      assertCurrent();
      autoramp = await this.messenger.call(
        'NeoBankService:getWithdrawalAutoramp',
        autoramp.id,
      );
    }
  }

  async #waitForWithdrawalPoll(): Promise<void> {
    await new Promise((resolve) =>
      setTimeout(resolve, WITHDRAWAL_ACCOUNT_POLLING.intervalMs),
    );
  }

  /**
   * Refreshes all known local autoramps from MoonPay.
   * Intended for app resume / unlock catch-up when webhooks were missed.
   *
   * @returns Updated autoramp accounts (failed fetches are skipped).
   */
  async refreshAutoramps(): Promise<AutorampAccount[]> {
    this.#assertNetworkAccessAllowed();
    const ids = this.state.autoramps.map((autoramp) => autoramp.id);
    const updated: AutorampAccount[] = [];

    for (const id of ids) {
      try {
        const account = await this.refreshAutoramp(id);
        if (
          this.state.autoramps.some((autoramp) => autoramp.id === account.id)
        ) {
          updated.push(account);
        }
      } catch {
        // Keep local cursor for this id; continue remaining refreshes.
      }
    }

    return updated;
  }

  /**
   * Fetches the newest page of transactions for one autoramp and calls
   * `trackAutorampTransactionStatusChanged` for each new id or status change.
   *
   * The updated record is written before the callback runs. A failed fetch
   * leaves the record untouched. Concurrent calls for the same autoramp share
   * one request. The first successful fetch seeds the record and calls
   * nothing. When this autoramp was on the cursor at the start of the fetch
   * and was removed before the response is applied (`removeAutoramp`, a cursor
   * replace that drops the id, or a foreign VBA session discard), the record
   * is not restored and the callback is not called. A callback that throws
   * is ignored, so one failing change does not drop the rest of the batch.
   *
   * @param autorampId - MoonPay autoramp id.
   * @returns Transaction summaries from the newest page.
   */
  async refreshAutorampTransactions(
    autorampId: string,
  ): Promise<AutorampTransactionSummary[]> {
    this.#assertNetworkAccessAllowed();
    const inFlight = this.#autorampTransactionRefreshes.get(autorampId);
    if (inFlight) {
      return await inFlight;
    }

    const refreshPromise = this.#refreshAutorampTransactions(autorampId);
    this.#autorampTransactionRefreshes.set(autorampId, refreshPromise);

    try {
      return await refreshPromise;
    } finally {
      if (
        this.#autorampTransactionRefreshes.get(autorampId) === refreshPromise
      ) {
        this.#autorampTransactionRefreshes.delete(autorampId);
      }
    }
  }

  #tracksAutoramp(autorampId: string): boolean {
    return this.state.autoramps.some((autoramp) => autoramp.id === autorampId);
  }

  async #refreshAutorampTransactions(
    autorampId: string,
  ): Promise<AutorampTransactionSummary[]> {
    const trackedAtStart = this.#tracksAutoramp(autorampId);
    const fetched = await this.messenger.call(
      'NeoBankService:listAutorampTransactions',
      autorampId,
      { pageSize: AUTORAMP_TRANSACTION_PAGE_SIZE },
    );
    // A removal that landed during the fetch wins. Writing now would put the
    // cleared record back and later refreshes could emit for an autoramp that
    // is gone, including one discarded with the previous profile.
    if (trackedAtStart && !this.#tracksAutoramp(autorampId)) {
      return fetched;
    }
    const { changes, nextRecord } = diffAutorampTransactions(
      this.state.autorampTransactionRecords[autorampId],
      fetched,
      Date.now(),
    );

    this.update((state) => {
      state.autorampTransactionRecords[autorampId] = nextRecord;
    });

    for (const change of changes) {
      this.#trackAutorampTransactionChange(autorampId, change);
    }

    return fetched;
  }

  /**
   * Reports one transaction change through
   * `trackAutorampTransactionStatusChanged`.
   *
   * A callback exception is ignored. The record already says this status was
   * seen, so rethrowing would drop every later change in the same batch and
   * none of them would ever be reported again.
   *
   * @param autorampId - MoonPay autoramp id.
   * @param change - The new transaction or status change to report.
   */
  #trackAutorampTransactionChange(
    autorampId: string,
    change: AutorampTransactionChange,
  ): void {
    try {
      this.#trackAutorampTransactionStatusChanged?.({
        autorampId,
        transaction: change.transaction,
        ...(change.previousStatus === undefined
          ? {}
          : { previousStatus: change.previousStatus }),
      });
    } catch {
      // The host's tracker failed. The written record stays as it is.
    }
  }

  /**
   * Applies a remote snapshot to the last-seen cursor.
   *
   * @param remote - MoonPay snapshot.
   * @param options - Apply options.
   * @param options.allowInsert - When false, a missing local cursor is not
   * recreated (used by refresh so a concurrent `removeAutoramp` wins).
   * @returns The applied account. When `allowInsert` is false and no local
   * cursor exists, the snapshot is returned without writing state.
   */
  #applyAutorampRemoteSnapshot(
    remote: AutorampRemoteSnapshot,
    { allowInsert = true }: { allowInsert?: boolean } = {},
  ): AutorampAccount {
    const local =
      this.state.autoramps.find((autoramp) => autoramp.id === remote.id) ??
      null;
    if (local === null && !allowInsert) {
      return applyAutorampRemoteStatus(null, remote).account;
    }
    const result = applyAutorampRemoteStatus(local, remote);

    this.update((state) => {
      const idx = state.autoramps.findIndex(
        (autoramp) => autoramp.id === result.account.id,
      );
      if (idx === -1) {
        state.autoramps.push(result.account);
      } else {
        state.autoramps[idx] = result.account;
      }
    });

    if (result.statusChanged) {
      this.messenger.publish('RampsController:autorampStatusChanged', {
        autoramp: result.account,
        previousStatus: result.previousStatus,
        shouldNotify: result.shouldNotify,
      });
    }

    return (
      this.state.autoramps.find(
        (autoramp) => autoramp.id === result.account.id,
      ) ?? result.account
    );
  }

  /**
   * Refreshes a single order via the V2 API and updates it in state.
   * Publishes orderStatusChanged if the status transitioned.
   *
   * @param order - The order to refresh (needs provider and providerOrderId).
   */
  async #refreshOrder(order: RampsOrder): Promise<void> {
    if (!this.#isNetworkAccessAllowed()) {
      // A denied call is host policy, not a provider failure. Skip without
      // counting an error so a later allowed poll is not delayed by backoff.
      return;
    }

    const providerCode = order.provider?.id ?? '';
    if (!providerCode || !order.providerOrderId || !order.walletAddress) {
      return;
    }

    const previousStatus = order.status;

    try {
      const updatedOrder = await this.getOrder(
        providerCode,
        order.providerOrderId,
        order.walletAddress,
      );

      const meta = this.#orderPollingMeta.get(order.providerOrderId) ?? {
        lastTimeFetched: 0,
        errorCount: 0,
      };

      if (updatedOrder.status === RampsOrderStatus.Unknown) {
        meta.errorCount = Math.min(meta.errorCount + 1, MAX_ERROR_COUNT);
      } else {
        meta.errorCount = 0;
      }

      meta.lastTimeFetched = Date.now();
      this.#orderPollingMeta.set(order.providerOrderId, meta);

      // Publish only a transition that is now stored. A transition the
      // controller could not write (for example the order was removed while the
      // request was in flight) would otherwise be republished on every poll.
      const storedStatus = this.state.orders.find(
        (existingOrder) =>
          getInternalOrderCode(existingOrder) ===
          getInternalOrderCode(updatedOrder),
      )?.status;

      if (
        previousStatus !== updatedOrder.status &&
        previousStatus !== undefined &&
        storedStatus === updatedOrder.status
      ) {
        this.messenger.publish('RampsController:orderStatusChanged', {
          order: updatedOrder,
          previousStatus,
        });
      }

      if (TERMINAL_ORDER_STATUSES.has(updatedOrder.status)) {
        this.#orderPollingMeta.delete(order.providerOrderId);
      }
    } catch {
      const meta = this.#orderPollingMeta.get(order.providerOrderId) ?? {
        lastTimeFetched: 0,
        errorCount: 0,
      };
      meta.errorCount = Math.min(meta.errorCount + 1, MAX_ERROR_COUNT);
      meta.lastTimeFetched = Date.now();
      this.#orderPollingMeta.set(order.providerOrderId, meta);
    }
  }

  /**
   * Starts polling all pending V2 orders at a fixed interval.
   * Each poll cycle iterates orders with non-terminal statuses,
   * respects pollingSecondsMinimum and backoff from error count.
   */
  startOrderPolling(): void {
    if (this.#orderPollingTimer) {
      return;
    }

    this.#orderPollingTimer = setInterval(() => {
      this.#pollPendingOrders().catch(() => undefined);
    }, DEFAULT_POLLING_INTERVAL_MS);

    this.#pollPendingOrders().catch(() => undefined);
  }

  /**
   * Stops order polling and clears the interval.
   */
  stopOrderPolling(): void {
    if (this.#orderPollingTimer) {
      clearInterval(this.#orderPollingTimer);
      this.#orderPollingTimer = null;
    }
  }

  async #pollPendingOrders(): Promise<void> {
    if (this.#isPolling) {
      return;
    }
    this.#isPolling = true;
    try {
      const pendingOrders = this.state.orders.filter((order) =>
        PENDING_ORDER_STATUSES.has(order.status),
      );

      const now = Date.now();

      await Promise.allSettled(
        pendingOrders.map(async (order) => {
          const meta = this.#orderPollingMeta.get(order.providerOrderId);

          if (meta) {
            const backoffMs =
              meta.errorCount > 0
                ? Math.min(
                    DEFAULT_POLLING_INTERVAL_MS *
                      Math.pow(2, meta.errorCount - 1),
                    5 * 60 * 1000,
                  )
                : 0;

            const pollingMinMs = (order.pollingSecondsMinimum ?? 0) * 1000;
            const minWait = Math.max(backoffMs, pollingMinMs);

            if (now - meta.lastTimeFetched < minWait) {
              return;
            }
          }

          await this.#refreshOrder(order);
        }),
      );
    } finally {
      this.#isPolling = false;
    }
  }

  /**
   * Cleans up controller resources.
   * Should be called when the controller is no longer needed.
   */
  override destroy(): void {
    this.stopOrderPolling();
    super.destroy();
  }

  /**
   * Fetches the widget data from a quote for redirect providers.
   * Makes a request to the buyURL endpoint via the RampsService to get the
   * actual provider widget URL and optional order ID for polling.
   *
   * @param quote - The quote to fetch the widget URL from.
   * @returns Promise resolving to the full BuyWidget (url, browser, orderId), or null if not available (missing buyURL or empty url in response).
   * @throws Rethrows errors from the RampsService (e.g. HttpError, network failures) so clients can react to fetch failures.
   */
  async getBuyWidgetData(quote: Quote): Promise<BuyWidget | null> {
    this.#assertNetworkAccessAllowed();
    const buyUrl = quote.quote?.buyURL;
    if (!buyUrl) {
      return null;
    }

    return this.#fetchBuyWidget(buyUrl);
  }

  /**
   * Fetches the widget data for a quote's hosted-flow fallback (see
   * `getBuyWidgetFallback`), used when an embedded checkout turns the user away.
   *
   * @param fallback - The buy-widget fallback attached to the quote.
   * @param options - Optional request options.
   * @param options.redirectUrl - Where the hosted flow returns to; set as the
   * `redirectUrl` query parameter, replacing any existing value.
   * @returns Promise resolving to the hosted BuyWidget, or null if the fallback has no URL or the response has an empty url.
   * @throws TypeError if the fallback URL is not a valid URL.
   * @throws Rethrows errors from the RampsService (e.g. HttpError, network failures) so clients can react to fetch failures.
   */
  async getFallbackBuyWidgetData(
    fallback: BuyWidgetFallback,
    options?: { redirectUrl?: string },
  ): Promise<BuyWidget | null> {
    this.#assertNetworkAccessAllowed();
    if (!fallback?.url) {
      return null;
    }

    const buyUrl = new URL(fallback.url);
    if (options?.redirectUrl) {
      buyUrl.searchParams.set('redirectUrl', options.redirectUrl);
    }

    return this.#fetchBuyWidget(buyUrl.toString());
  }

  /**
   * Resolves a buy-widget request URL into the provider widget via the RampsService.
   *
   * @param buyUrl - The buy-widget request URL.
   * @returns Promise resolving to the BuyWidget, or null if the response has an empty url.
   */
  async #fetchBuyWidget(buyUrl: string): Promise<BuyWidget | null> {
    const buyWidget = await this.messenger.call(
      'RampsService:getBuyWidgetUrl',
      buyUrl,
    );
    if (!buyWidget?.url) {
      return null;
    }
    return buyWidget;
  }

  /**
   * Registers an order ID for polling until the order is created or resolved.
   * Adds a minimal stub order to controller state; the existing order polling
   * will fetch the full order when the provider has created it.
   *
   * When network access is denied, the stub is still written locally and its
   * remote push is deferred to the next full sync.
   *
   * @param params - Object containing order identifiers and wallet info.
   * @param params.orderId - Full order ID (e.g. "/providers/paypal/orders/abc123") or order code.
   * @param params.providerCode - Canonical provider code (e.g. "paypal", "transak").
   * @param params.walletAddress - Wallet address for the order.
   * @param params.chainId - Chain ID for the order (decimal, hex, or CAIP-2). Must be non-empty.
   */
  addPrecreatedOrder(params: {
    orderId: string;
    providerCode: string;
    walletAddress: string;
    chainId: string;
  }): void {
    const { orderId, providerCode, walletAddress, chainId } = params;

    const orderCode = getInternalOrderCode(orderId);
    if (!orderCode?.trim()) {
      return;
    }
    if (!chainId.trim()) {
      return;
    }
    const stubOrder: RampsOrder = {
      providerOrderId: orderCode,
      provider: {
        id: providerCode,
        name: '',
        environmentType: '',
        description: '',
        hqAddress: '',
        links: [],
        logos: { light: '', dark: '', height: 0, width: 0 },
      },
      walletAddress,
      status: RampsOrderStatus.Precreated,
      orderType: 'buy',
      createdAt: Date.now(),
      isOnlyLink: false,
      success: false,
      cryptoAmount: 0,
      fiatAmount: 0,
      providerOrderLink: '',
      totalFeesFiat: 0,
      txHash: '',
      network: { chainId, name: '' },
      canBeUpdated: true,
      idHasExpired: false,
      excludeFromPurchases: false,
      timeDescriptionPending: '',
    };

    this.addOrder(stubOrder);
  }

  /**
   * Fetches an order from the unified V2 API endpoint.
   * Returns a normalized RampsOrder for all provider types (aggregator and native).
   *
   * @param providerCode - The provider code (e.g., "transak", "transak-native", "moonpay").
   * @param orderCode - The order identifier.
   * @param wallet - The wallet address associated with the order.
   * @returns The unified order data.
   */
  async getOrder(
    providerCode: string,
    orderCode: string,
    wallet: string,
  ): Promise<RampsOrder> {
    this.#assertNetworkAccessAllowed();
    const hadOrderAtRequestStart = this.state.orders.some(
      (existingOrder) => getInternalOrderCode(existingOrder) === orderCode,
    );
    const order = await this.messenger.call(
      'RampsService:getOrder',
      providerCode,
      orderCode,
      wallet,
    );

    const healedWalletAddress = order.walletAddress || wallet;
    const requestedOrderCode = getInternalOrderCode(orderCode);
    const storedOrder = this.state.orders.find(
      (existingOrder) =>
        getInternalOrderCode(existingOrder) === requestedOrderCode,
    );
    const fetchedOrderCode = getInternalOrderCode({
      id: order.id,
      providerOrderId: orderCode,
    });

    // The order was requested by the code it is stored under, so the response
    // is that order even when its canonical `id` carries a different code.
    // Keep the stored identity so the write below updates the stored row.
    // Re-keying it would leave the stored row at its old status, and polling
    // would republish the same transition on every cycle.
    const keepsStoredIdentity =
      storedOrder !== undefined && fetchedOrderCode !== requestedOrderCode;
    const healedOrder = {
      ...order,
      walletAddress: healedWalletAddress,
      ...(keepsStoredIdentity ? { id: storedOrder.id } : {}),
      providerOrderId: keepsStoredIdentity
        ? requestedOrderCode
        : fetchedOrderCode,
    };
    const internalOrderCode = getInternalOrderCode(healedOrder);

    const orderStillExists = this.state.orders.some(
      (existingOrder) =>
        getInternalOrderCode(existingOrder) === internalOrderCode,
    );

    // A polling request can finish after removeOrder. Do not let that stale
    // response recreate the local order and overwrite its remote tombstone.
    if (!hadOrderAtRequestStart || orderStillExists) {
      this.addOrder(healedOrder);
    }

    return healedOrder;
  }

  /**
   * Extracts an order from a provider callback URL.
   * Sends the callback URL to the V2 backend for provider-specific parsing,
   * then fetches the full order. This is the V2 equivalent of the aggregator
   * SDK's `getOrderFromCallback`.
   *
   * @param providerCode - The provider code (e.g., "transak", "moonpay").
   * @param callbackUrl - The full callback URL the provider redirected to.
   * @param wallet - The wallet address associated with the order.
   * @returns The unified order data.
   */
  async getOrderFromCallback(
    providerCode: string,
    callbackUrl: string,
    wallet: string,
  ): Promise<RampsOrder> {
    this.#assertNetworkAccessAllowed();
    const order = await this.messenger.call(
      'RampsService:getOrderFromCallback',
      providerCode,
      callbackUrl,
      wallet,
    );

    return order;
  }

  // === TRANSAK METHODS ===
  //
  // Auth state is managed at two levels:
  // - TransakService stores the access token (needed for API calls)
  // - RampsController stores isAuthenticated (needed for UI state)
  // Both are kept in sync by the controller methods below.

  /**
   * Checks whether an error is a 401 HTTP error (expired/missing token) and,
   * if so, marks the Transak session as unauthenticated so the UI stays in
   * sync with the cleared token inside TransakService.
   *
   * @param error - The caught error to inspect.
   */
  #syncTransakAuthOnError(error: unknown): void {
    if (hasHttpStatus(error) && error.httpStatus === 401) {
      this.transakSetAuthenticated(false);
    }
  }

  #getNormalizedTransakError(
    error: unknown,
    options: { syncAuth?: boolean } = {},
  ): NormalizedRampsError {
    if (options.syncAuth) {
      this.#syncTransakAuthOnError(error);
    }

    return getNormalizedRampsError(error);
  }

  /**
   * Sets the Transak API key used for all Transak API requests.
   *
   * @param apiKey - The Transak API key.
   */
  transakSetApiKey(apiKey: string): void {
    this.messenger.call('TransakService:setApiKey', apiKey);
  }

  /**
   * Sets the Transak access token and marks the user as authenticated.
   *
   * @param token - The access token received from Transak auth.
   */
  transakSetAccessToken(token: TransakAccessToken): void {
    this.messenger.call('TransakService:setAccessToken', token);
    this.transakSetAuthenticated(true);
  }

  /**
   * Clears the Transak access token and marks the user as unauthenticated.
   */
  transakClearAccessToken(): void {
    this.messenger.call('TransakService:clearAccessToken');
    this.transakSetAuthenticated(false);
  }

  /**
   * Updates the Transak authentication flag in controller state.
   *
   * @param isAuthenticated - Whether the user is authenticated with Transak.
   */
  transakSetAuthenticated(isAuthenticated: boolean): void {
    this.update((state) => {
      state.nativeProviders.transak.isAuthenticated = isAuthenticated;
    });
  }

  /**
   * Resets all Transak state back to defaults (unauthenticated, no data).
   */
  transakResetState(): void {
    this.messenger.call('TransakService:clearAccessToken');
    this.update((state) => {
      state.nativeProviders.transak =
        getDefaultRampsControllerState().nativeProviders.transak;
    });
  }

  /**
   * Sends a one-time password to the user's email for Transak authentication.
   *
   * @param email - The user's email address.
   * @returns The OTP response containing a state token for verification.
   */
  async transakSendUserOtp(email: string): Promise<{
    isTncAccepted: boolean;
    stateToken: string;
    email: string;
    expiresIn: number;
  }> {
    this.#assertNetworkAccessAllowed();
    try {
      return await this.messenger.call('TransakService:sendUserOtp', email);
    } catch (error) {
      throw this.#getNormalizedTransakError(error).normalizedError;
    }
  }

  /**
   * Verifies a one-time password and authenticates the user with Transak.
   * Updates the controller's authentication state on success.
   *
   * @param email - The user's email address.
   * @param verificationCode - The OTP code entered by the user.
   * @param stateToken - The state token from the sendUserOtp response.
   * @returns The access token for subsequent authenticated requests.
   */
  async transakVerifyUserOtp(
    email: string,
    verificationCode: string,
    stateToken: string,
  ): Promise<TransakAccessToken> {
    this.#assertNetworkAccessAllowed();
    try {
      const token = await this.messenger.call(
        'TransakService:verifyUserOtp',
        email,
        verificationCode,
        stateToken,
      );
      this.transakSetAuthenticated(true);
      return token;
    } catch (error) {
      throw this.#getNormalizedTransakError(error).normalizedError;
    }
  }

  /**
   * Logs the user out of Transak. Clears authentication state and user details
   * regardless of whether the API call succeeds or fails.
   *
   * When network access is denied, the local session is cleared and a message
   * is returned without calling the Transak service.
   *
   * @returns A message indicating the logout result.
   */
  async transakLogout(): Promise<string> {
    if (!this.#isNetworkAccessAllowed()) {
      this.#clearTransakLocalSession();
      return 'Transak session cleared without network access';
    }

    try {
      return await this.messenger.call('TransakService:logout');
    } catch (error) {
      throw this.#getNormalizedTransakError(error).normalizedError;
    } finally {
      this.#clearTransakLocalSession();
    }
  }

  /**
   * Clears the local Transak session without making a request. Used on logout
   * when network access is revoked, so users can still clear their data.
   */
  #clearTransakLocalSession(): void {
    this.transakClearAccessToken();
    this.update((state) => {
      state.nativeProviders.transak.userDetails.data = null;
    });
  }

  /**
   * Fetches the authenticated user's details from Transak.
   * Updates the userDetails resource state with loading/success/error states.
   *
   * @returns The user's profile and KYC details.
   */
  async transakGetUserDetails(): Promise<TransakUserDetails> {
    this.#assertNetworkAccessAllowed();
    this.update((state) => {
      state.nativeProviders.transak.userDetails.isLoading = true;
      state.nativeProviders.transak.userDetails.error = null;
      delete state.nativeProviders.transak.userDetails.errorKey;
    });
    try {
      const details = await this.messenger.call(
        'TransakService:getUserDetails',
      );
      this.update((state) => {
        state.nativeProviders.transak.userDetails.data = details;
        state.nativeProviders.transak.userDetails.isLoading = false;
      });
      return details;
    } catch (error) {
      const { errorInfo, normalizedError } = this.#getNormalizedTransakError(
        error,
        {
          syncAuth: true,
        },
      );
      this.update((state) => {
        state.nativeProviders.transak.userDetails.isLoading = false;
        state.nativeProviders.transak.userDetails.error = errorInfo.message;
        state.nativeProviders.transak.userDetails.errorKey = errorInfo.errorKey;
      });
      throw normalizedError;
    }
  }

  /**
   * Fetches a buy quote from Transak for the given parameters.
   * Updates the buyQuote resource state with loading/success/error states.
   *
   * @param fiatCurrency - The fiat currency code (e.g., "USD").
   * @param cryptoCurrency - The cryptocurrency identifier.
   * @param network - The blockchain network identifier.
   * @param paymentMethod - The payment method identifier.
   * @param fiatAmount - The fiat amount as a string.
   * @param isFeeExcludedFromFiat - Whether fees are added to the fiat amount.
   * Defaults to true to preserve Unified Buy's native Transak behavior.
   * @returns The buy quote with pricing and fee details.
   */
  async transakGetBuyQuote(
    fiatCurrency: string,
    cryptoCurrency: string,
    network: string,
    paymentMethod: string,
    fiatAmount: string,
    isFeeExcludedFromFiat = true,
  ): Promise<TransakBuyQuote> {
    this.#assertNetworkAccessAllowed();
    this.update((state) => {
      state.nativeProviders.transak.buyQuote.isLoading = true;
      state.nativeProviders.transak.buyQuote.error = null;
      delete state.nativeProviders.transak.buyQuote.errorKey;
    });
    try {
      const quote = await this.messenger.call(
        'TransakService:getBuyQuote',
        fiatCurrency,
        cryptoCurrency,
        network,
        paymentMethod,
        fiatAmount,
        isFeeExcludedFromFiat,
      );
      this.update((state) => {
        state.nativeProviders.transak.buyQuote.data = quote;
        state.nativeProviders.transak.buyQuote.isLoading = false;
      });
      return quote;
    } catch (error) {
      const { errorInfo, normalizedError } =
        this.#getNormalizedTransakError(error);
      this.update((state) => {
        state.nativeProviders.transak.buyQuote.isLoading = false;
        state.nativeProviders.transak.buyQuote.error = errorInfo.message;
        state.nativeProviders.transak.buyQuote.errorKey = errorInfo.errorKey;
      });
      throw normalizedError;
    }
  }

  /**
   * Fetches the KYC requirement for a given quote.
   * Updates the kycRequirement resource state with loading/success/error states.
   *
   * @param quoteId - The quote ID to check KYC requirements for.
   * @returns The KYC requirement status and whether the user can place an order.
   */
  async transakGetKycRequirement(
    quoteId: string,
  ): Promise<TransakKycRequirement> {
    this.#assertNetworkAccessAllowed();
    this.update((state) => {
      state.nativeProviders.transak.kycRequirement.isLoading = true;
      state.nativeProviders.transak.kycRequirement.error = null;
      delete state.nativeProviders.transak.kycRequirement.errorKey;
    });
    try {
      const requirement = await this.messenger.call(
        'TransakService:getKycRequirement',
        quoteId,
      );
      this.update((state) => {
        state.nativeProviders.transak.kycRequirement.data = requirement;
        state.nativeProviders.transak.kycRequirement.isLoading = false;
      });
      return requirement;
    } catch (error) {
      const { errorInfo, normalizedError } = this.#getNormalizedTransakError(
        error,
        {
          syncAuth: true,
        },
      );
      this.update((state) => {
        state.nativeProviders.transak.kycRequirement.isLoading = false;
        state.nativeProviders.transak.kycRequirement.error = errorInfo.message;
        state.nativeProviders.transak.kycRequirement.errorKey =
          errorInfo.errorKey;
      });
      throw normalizedError;
    }
  }

  /**
   * Fetches additional KYC requirements (e.g., ID proof, address proof) for a quote.
   *
   * @param quoteId - The quote ID to check additional requirements for.
   * @returns The list of additional forms required.
   */
  async transakGetAdditionalRequirements(
    quoteId: string,
  ): Promise<TransakAdditionalRequirementsResponse> {
    this.#assertNetworkAccessAllowed();
    try {
      return await this.messenger.call(
        'TransakService:getAdditionalRequirements',
        quoteId,
      );
    } catch (error) {
      throw this.#getNormalizedTransakError(error, { syncAuth: true })
        .normalizedError;
    }
  }

  /**
   * Creates a new order on Transak. If an existing order conflicts (HTTP 409),
   * active orders are cancelled and the creation is retried.
   *
   * @param quoteId - The quote ID to create an order from.
   * @param walletAddress - The destination wallet address.
   * @param paymentMethodId - The payment method to use.
   * @returns The created deposit order.
   */
  async transakCreateOrder(
    quoteId: string,
    walletAddress: string,
    paymentMethodId: string,
  ): Promise<TransakDepositOrder> {
    this.#assertNetworkAccessAllowed();
    try {
      return await this.messenger.call(
        'TransakService:createOrder',
        quoteId,
        walletAddress,
        paymentMethodId,
      );
    } catch (error) {
      throw this.#getNormalizedTransakError(error, { syncAuth: true })
        .normalizedError;
    }
  }

  /**
   * Fetches an existing order from Transak by order ID.
   *
   * @param orderId - The order ID (deposit format or raw Transak format).
   * @param wallet - The wallet address associated with the order.
   * @param paymentDetails - Optional payment details to attach to the order.
   * @returns The deposit order details.
   */
  async transakGetOrder(
    orderId: string,
    wallet: string,
    paymentDetails?: TransakOrderPaymentMethod[],
  ): Promise<TransakDepositOrder> {
    this.#assertNetworkAccessAllowed();
    try {
      return await this.messenger.call(
        'TransakService:getOrder',
        orderId,
        wallet,
        paymentDetails,
      );
    } catch (error) {
      throw this.#getNormalizedTransakError(error).normalizedError;
    }
  }

  /**
   * Fetches the user's spending limits for a given currency and payment method.
   *
   * @param fiatCurrency - The fiat currency code.
   * @param paymentMethod - The payment method identifier.
   * @param kycType - The KYC level type.
   * @returns The user's limits, spending, and remaining amounts.
   */
  async transakGetUserLimits(
    fiatCurrency: string,
    paymentMethod: string,
    kycType: string,
  ): Promise<TransakUserLimits> {
    this.#assertNetworkAccessAllowed();
    try {
      return await this.messenger.call(
        'TransakService:getUserLimits',
        fiatCurrency,
        paymentMethod,
        kycType,
      );
    } catch (error) {
      throw this.#getNormalizedTransakError(error, { syncAuth: true })
        .normalizedError;
    }
  }

  /**
   * Requests a one-time token (OTT) for the Transak payment widget.
   *
   * @returns The OTT response containing the token.
   */
  async transakRequestOtt(): Promise<TransakOttResponse> {
    this.#assertNetworkAccessAllowed();
    try {
      return await this.messenger.call('TransakService:requestOtt');
    } catch (error) {
      throw this.#getNormalizedTransakError(error, { syncAuth: true })
        .normalizedError;
    }
  }

  /**
   * Generates a URL for the Transak payment widget with pre-filled parameters.
   *
   * @param ottToken - The one-time token for widget authentication.
   * @param quote - The buy quote to pre-fill in the widget.
   * @param walletAddress - The destination wallet address.
   * @param extraParams - Optional additional URL parameters.
   * @returns The fully constructed widget URL string.
   */
  transakGeneratePaymentWidgetUrl(
    ottToken: string,
    quote: TransakBuyQuote,
    walletAddress: string,
    extraParams?: Record<string, string>,
  ): string {
    return this.messenger.call(
      'TransakService:generatePaymentWidgetUrl',
      ottToken,
      quote,
      walletAddress,
      extraParams,
    );
  }

  /**
   * Creates a Transak payment widget URL via the ramps API proxy, which
   * injects the partner API key server-side. Replaces the OTT flow
   * ({@link transakRequestOtt} + {@link transakGeneratePaymentWidgetUrl}).
   *
   * @param quote - The buy quote to pre-fill in the widget.
   * @param walletAddress - The destination wallet address.
   * @param extraParams - Optional additional widget parameters (e.g. theming).
   * @returns The single-use widget URL.
   */
  async transakCreateWidgetUrl(
    quote: TransakBuyQuote,
    walletAddress: string,
    extraParams?: Record<string, string>,
  ): Promise<string> {
    this.#assertNetworkAccessAllowed();
    try {
      return await this.messenger.call(
        'TransakService:createWidgetUrl',
        quote,
        walletAddress,
        extraParams,
      );
    } catch (error) {
      throw this.#getNormalizedTransakError(error, { syncAuth: true })
        .normalizedError;
    }
  }

  /**
   * Submits the user's purpose of usage form for KYC compliance.
   *
   * @param purpose - Array of purpose strings selected by the user.
   * @returns A promise that resolves when the form is submitted.
   */
  async transakSubmitPurposeOfUsageForm(purpose: string[]): Promise<void> {
    this.#assertNetworkAccessAllowed();
    try {
      return await this.messenger.call(
        'TransakService:submitPurposeOfUsageForm',
        purpose,
      );
    } catch (error) {
      throw this.#getNormalizedTransakError(error, { syncAuth: true })
        .normalizedError;
    }
  }

  /**
   * Updates the user's personal or address details on Transak.
   *
   * @param data - The user data fields to update.
   * @returns The API response data.
   */
  async transakPatchUser(data: PatchUserRequestBody): Promise<unknown> {
    this.#assertNetworkAccessAllowed();
    try {
      return await this.messenger.call('TransakService:patchUser', data);
    } catch (error) {
      throw this.#getNormalizedTransakError(error, { syncAuth: true })
        .normalizedError;
    }
  }

  /**
   * Submits the user's SSN for identity verification.
   *
   * @param ssn - The Social Security Number.
   * @param quoteId - The quote ID associated with the order requiring SSN.
   * @returns The API response data.
   */
  async transakSubmitSsnDetails(
    ssn: string,
    quoteId: string,
  ): Promise<unknown> {
    this.#assertNetworkAccessAllowed();
    try {
      return await this.messenger.call(
        'TransakService:submitSsnDetails',
        ssn,
        quoteId,
      );
    } catch (error) {
      throw this.#getNormalizedTransakError(error, { syncAuth: true })
        .normalizedError;
    }
  }

  /**
   * Confirms payment for an order after the user has completed payment.
   *
   * @param orderId - The order ID to confirm payment for.
   * @param paymentMethodId - The payment method used.
   * @returns Whether the payment confirmation was successful.
   */
  async transakConfirmPayment(
    orderId: string,
    paymentMethodId: string,
  ): Promise<{ success: boolean }> {
    this.#assertNetworkAccessAllowed();
    try {
      return await this.messenger.call(
        'TransakService:confirmPayment',
        orderId,
        paymentMethodId,
      );
    } catch (error) {
      throw this.#getNormalizedTransakError(error, { syncAuth: true })
        .normalizedError;
    }
  }

  /**
   * Translates generic ramps identifiers to Transak-specific identifiers.
   *
   * @param request - The translation request with optional identifiers to translate.
   * @returns The translated Transak-specific identifiers.
   */
  async transakGetTranslation(
    request: TransakTranslationRequest,
  ): Promise<TransakQuoteTranslation> {
    this.#assertNetworkAccessAllowed();
    try {
      return await this.messenger.call(
        'TransakService:getTranslation',
        request,
      );
    } catch (error) {
      throw this.#getNormalizedTransakError(error).normalizedError;
    }
  }

  /**
   * Checks the status of an ID proof submission for KYC.
   *
   * @param workFlowRunId - The workflow run ID to check status for.
   * @returns The current ID proof status.
   */
  async transakGetIdProofStatus(
    workFlowRunId: string,
  ): Promise<TransakIdProofStatus> {
    this.#assertNetworkAccessAllowed();
    try {
      return await this.messenger.call(
        'TransakService:getIdProofStatus',
        workFlowRunId,
      );
    } catch (error) {
      throw this.#getNormalizedTransakError(error, { syncAuth: true })
        .normalizedError;
    }
  }

  /**
   * Cancels a specific Transak order.
   *
   * @param depositOrderId - The deposit order ID to cancel.
   * @returns A promise that resolves when the order is cancelled.
   */
  async transakCancelOrder(depositOrderId: string): Promise<void> {
    this.#assertNetworkAccessAllowed();
    try {
      return await this.messenger.call(
        'TransakService:cancelOrder',
        depositOrderId,
      );
    } catch (error) {
      throw this.#getNormalizedTransakError(error, { syncAuth: true })
        .normalizedError;
    }
  }

  /**
   * Cancels all active Transak orders. Individual cancellation failures
   * are collected and returned rather than thrown.
   *
   * @returns An array of errors from any failed cancellations (empty if all succeeded).
   */
  async transakCancelAllActiveOrders(): Promise<Error[]> {
    this.#assertNetworkAccessAllowed();
    try {
      return await this.messenger.call('TransakService:cancelAllActiveOrders');
    } catch (error) {
      throw this.#getNormalizedTransakError(error, { syncAuth: true })
        .normalizedError;
    }
  }

  /**
   * Fetches all active Transak orders for the authenticated user.
   *
   * @returns The list of active orders.
   */
  async transakGetActiveOrders(): Promise<TransakOrder[]> {
    this.#assertNetworkAccessAllowed();
    try {
      return await this.messenger.call('TransakService:getActiveOrders');
    } catch (error) {
      throw this.#getNormalizedTransakError(error, { syncAuth: true })
        .normalizedError;
    }
  }

  /**
   * Submits MiCA consent for the authenticated user.
   *
   * @param consentedAt - ISO 8601 timestamp of consent.
   * @returns The submission response containing the status.
   */
  async transakSubmitMicaConsent(
    consentedAt: string,
  ): Promise<SubmitMicaConsentResponse> {
    this.#assertNetworkAccessAllowed();
    try {
      return await this.messenger.call(
        'TransakService:submitMicaConsent',
        consentedAt,
      );
    } catch (error) {
      throw this.#getNormalizedTransakError(error, { syncAuth: true })
        .normalizedError;
    }
  }

  /**
   * Submits source of income details for the authenticated user.
   *
   * @param monthlyVolume - Expected monthly transaction volume.
   * @param sourceOfFundsType - Source of funds (e.g., "salary", "business_income").
   * @returns The submission response containing the status.
   */
  async transakSubmitSourceOfIncome(
    monthlyVolume: string,
    sourceOfFundsType: string,
  ): Promise<SubmitSourceOfIncomeResponse> {
    this.#assertNetworkAccessAllowed();
    try {
      return await this.messenger.call(
        'TransakService:submitSourceOfIncome',
        monthlyVolume,
        sourceOfFundsType,
      );
    } catch (error) {
      throw this.#getNormalizedTransakError(error, { syncAuth: true })
        .normalizedError;
    }
  }

  /**
   * Submits additional nationality details for the authenticated user.
   *
   * @param employmentStatus - Employment status (e.g., "employed", "self_employed").
   * @param countryOfCitizenship - ISO 3166-1 alpha-2 country code.
   * @returns The submission response containing the status.
   */
  async transakSubmitAdditionalDetailsNationality(
    employmentStatus: string,
    countryOfCitizenship: string,
  ): Promise<SubmitAdditionalDetailsNationalityResponse> {
    this.#assertNetworkAccessAllowed();
    try {
      return await this.messenger.call(
        'TransakService:submitAdditionalDetailsNationality',
        employmentStatus,
        countryOfCitizenship,
      );
    } catch (error) {
      throw this.#getNormalizedTransakError(error, { syncAuth: true })
        .normalizedError;
    }
  }
}
