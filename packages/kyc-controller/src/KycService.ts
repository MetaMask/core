import { BaseDataService } from '@metamask/base-data-service';
import type {
  DataServiceCacheUpdatedEvent,
  DataServiceGranularCacheUpdatedEvent,
  DataServiceInvalidateQueriesAction,
} from '@metamask/base-data-service';
import type { CreateServicePolicyOptions } from '@metamask/controller-utils';
import { HttpError } from '@metamask/controller-utils';
import type { GeolocationControllerGetGeolocationAction } from '@metamask/geolocation-controller';
import type { Messenger } from '@metamask/messenger';
import type { AuthenticationControllerGetBearerTokenAction } from '@metamask/profile-sync-controller/auth';
import type { Infer, Struct } from '@metamask/superstruct';
import {
  array,
  assert,
  boolean,
  nullable,
  optional,
  string,
  StructError,
  type,
} from '@metamask/superstruct';
import type { Json } from '@metamask/utils';
import { Duration, inMilliseconds } from '@metamask/utils';
import type { QueryClientConfig } from '@tanstack/query-core';

import { alpha2ToAlpha3 } from './countryCodes.js';
import { KycApiError } from './KycApiError.js';
import type { KycServiceMethodActions } from './KycService-method-action-types.js';
import { patchKycSessionStatus } from './types.js';
import type {
  KycConsentRecord,
  KycDataShare,
  KycDisclaimer,
  KycDisclaimersCatalog,
  KycSessionDisclaimers,
  KycSessionStatus,
  KycVendor,
  KycVendorSigning,
} from './types.js';
import { UKYC_JWKS_PATH } from './ukyc/constants.js';
import { toKycStep, toKycStepStatus } from './VendorOnboardingTypes.js';
import type {
  KycClientContext,
  KycSignedRequest,
  KycStepInfo,
  KycVendorMfaChallenge,
  OnboardingVendor,
} from './VendorOnboardingTypes.js';

// === GENERAL ===

/**
 * The name of the {@link KycService}, used to namespace the service's actions.
 */
export const serviceName = 'KycService';

// === MESSENGER ===

const MESSENGER_EXPOSED_METHODS = [
  'getGeoCountry',
  'fetchVendorDisclaimers',
  'createMoonpaySession',
  'createVendorCustomer',
  'submitVendorDisclaimers',
  'fetchSessionDisclaimersByCountry',
  'fetchSessionDisclaimersBySessionId',
  'submitSessionDisclaimers',
  'fetchIdosEnclaveJwks',
  'fetchIdosRelayJwks',
  'createUkycSession',
  'resetWrappingKeys',
  'setAuthorizations',
  'createDeletion',
  'completeDeletion',
  'createJourney',
  'getSessionStatus',
  'getSessionStatusForVendor',
  'getDataShares',
  'getStep',
  'acceptVendorTerms',
  'sendEmailOtp',
  'verifyEmailOtp',
  'sendPhoneOtp',
  'verifyPhoneOtp',
  'sendVendorMfaOtp',
  'verifyVendorMfaOtp',
] as const;

/**
 * Invalidates cached queries serviced by {@link KycService}.
 */
export type KycServiceInvalidateQueriesAction =
  DataServiceInvalidateQueriesAction<typeof serviceName>;

/**
 * Actions that {@link KycService} exposes to other consumers.
 */
export type KycServiceActions =
  | KycServiceMethodActions
  | KycServiceInvalidateQueriesAction;

/**
 * Actions from other messengers that {@link KycService} calls.
 */
type AllowedActions =
  | AuthenticationControllerGetBearerTokenAction
  | GeolocationControllerGetGeolocationAction;

/**
 * Published when {@link KycService}'s cache is updated.
 */
export type KycServiceCacheUpdatedEvent = DataServiceCacheUpdatedEvent<
  typeof serviceName
>;

/**
 * Published when a single key within {@link KycService}'s cache is updated.
 */
export type KycServiceGranularCacheUpdatedEvent =
  DataServiceGranularCacheUpdatedEvent<typeof serviceName>;

/**
 * Events that {@link KycService} exposes to other consumers.
 */
export type KycServiceEvents =
  | KycServiceCacheUpdatedEvent
  | KycServiceGranularCacheUpdatedEvent;

/**
 * Events from other messengers that {@link KycService} subscribes to.
 */
type AllowedEvents = never;

/**
 * The messenger restricted to actions and events accessed by
 * {@link KycService}.
 */
export type KycServiceMessenger = Messenger<
  typeof serviceName,
  KycServiceActions | AllowedActions,
  KycServiceEvents | AllowedEvents
>;

/**
 * Options for constructing a {@link KycService}.
 */
export type KycServiceOptions = {
  messenger: KycServiceMessenger;
  /**
   * A function used to make HTTP requests. Defaults to the runtime's native
   * `fetch`, so consumers do not need to inject one on platforms where `fetch`
   * is available globally (browser, React Native, Node 18+).
   */
  fetch?: typeof fetch;
  /**
   * Mandatory value that sets the base url to KYC api
   */
  baseUrl: string;
  /**
   * Base URL of the idOS enclave, from which the JWKS used to
   * verify the `encryptionDataKey` schema's `jwtChain` is fetched.
   */
  idosEnclaveBaseUrl?: string;
  /**
   * Base URL of the idOS relay, from which the JWKS used to verify the
   * `ukycCapabilityToken` schema's `jwtChain` is fetched.
   */
  idosRelayBaseUrl?: string;
  /**
   * Shared configuration applied to all queries exposed by the service (e.g. a
   * default `staleTime`/`gcTime`). Each data service gets its own
   * `QueryClient`.
   */
  queryClientConfig?: QueryClientConfig;
  policyOptions?: CreateServicePolicyOptions;
};

// === API RESPONSE SCHEMAS ===

const DisclaimerStruct = type({
  id: string(),
  display_name: string(),
  url: string(),
});
const DisclaimersResponseStruct = array(DisclaimerStruct);

const VendorSigningStruct = type({
  id: string(),
  customer_id: string(),
  content_id: optional(string()),
});
const VendorSigningsResponseStruct = array(VendorSigningStruct);

/**
 * Where the vendor sent an existing account's MFA code. `method` is not
 * narrowed, so a method this version does not know still validates.
 */
const VendorMfaChallengeStruct = type({
  method: string(),
  hint: optional(string()),
});

/** `GET /vendors/{vendor}/step`, the only route that reports the step. */
const StepResponseStruct = type({
  vendor: string(),
  step: string(),
  status: string(),
  sessionId: optional(nullable(string())),
  reasons: optional(array(string())),
  vendorMfa: optional(VendorMfaChallengeStruct),
});

const CreateSessionResponseStruct = type({ sessionToken: string() });

// The session server's public key, in JWK-like form, returned inside an
// encryption schema from `POST /sessions`. `x` is the base64url public key
// used to wrap a secret for that schema.
const ServerPublicKeyStruct = type({
  kty: string(),
  crv: string(),
  x: string(),
  kid: optional(string()),
  alg: optional(string()),
  use: optional(string()),
});

const EncryptionSchemaStruct = type({
  serverPublicKey: ServerPublicKeyStruct,
  jwtChain: string(),
});
export type EncryptionSchema = Infer<typeof EncryptionSchemaStruct>;

// A single Ed25519 (OKP) JWK. `type` (not `object`) keeps optional/extra JWK
// fields (`use`, `alg`) from failing validation.
const JwkStruct = type({
  kty: string(),
  crv: string(),
  x: string(),
  kid: string(),
});
const JwksResponseStruct = type({ keys: array(JwkStruct) });
export type JwksResponse = Infer<typeof JwksResponseStruct>;

const UkycSessionResponseStruct = type({
  sessionId: string(),
  // Per-secret wrapping material so the client can seal the
  // `data_encryption_key` and the `ukyc_capability_token` independently.
  encryptionDataKey: EncryptionSchemaStruct,
  ukycCapabilityToken: EncryptionSchemaStruct,
});
export type UkycSessionResponse = Infer<typeof UkycSessionResponseStruct>;

const CreateDeletionResponseStruct = type({
  deletionId: string(),
  ukycCapabilityToken: EncryptionSchemaStruct,
});
export type CreateDeletionResponse = Infer<typeof CreateDeletionResponseStruct>;

const ApplicantAccessTokenResponseStruct = type({
  status: string(),
  applicantAccessToken: string(),
});
export type ApplicantAccessTokenResponse = Infer<
  typeof ApplicantAccessTokenResponseStruct
>;

const SessionStatusResponseStruct = type({
  id: string(),
  finalStatus: string(),
  statusMessage: optional(string()),
  externalUserId: string(),
  kycStatus: string(),
  vendor: string(),
  vendorStatus: string(),
  consentStatus: optional(string()),
  idOSStatus: optional(string()),
  capabilityAuthorizationStatus: optional(string()),
  currentStep: optional(string()),
  vendorMfa: optional(VendorMfaChallengeStruct),
});

// A single data-sharing record from the idOS relay. `vendor` is validated as a
// plain string — like `SessionStatusResponseStruct.vendor` — because the relay
// serves vendors this package does not model (e.g. `kalshi`, `kraken`), and one
// of those must not invalidate the whole list.
const DataShareStruct = type({
  kycSessionId: string(),
  vendor: string(),
  sharedAt: string(),
});
const DataSharesResponseStruct = type({ shares: array(DataShareStruct) });

// Vendor customer subset — `type` (not `object`) keeps extra vendor fields from
// failing validation while still requiring the fields the controller needs.
const VendorCustomerResponseStruct = type({
  id: string(),
  email: string(),
  status: string(),
});
export type VendorCustomerResponse = Infer<typeof VendorCustomerResponseStruct>;

const CatalogDocumentFields = {
  key: string(),
  version: string(),
  title: string(),
  url: string(),
} as const;

const CatalogDocumentStruct = type(CatalogDocumentFields);

// The consuming vendor's documents. Only `key` and `version` are required,
// because kyc-api passes through what the relay sends.
const ConsumerDocumentStruct = type({
  key: string(),
  version: string(),
  title: optional(string()),
  url: optional(string()),
  consented: optional(boolean()),
});

// Session documents also report whether that version was already consented to.
const ConsentDocumentStruct = type({
  ...CatalogDocumentFields,
  consented: boolean(),
});

/**
 * Global catalog from `GET /disclaimers` (no per-document `consented` flag and
 * no credential-reuse flag).
 */
const GlobalDisclaimersResponseStruct = type({
  idOS: array(CatalogDocumentStruct),
  kycProvider: array(CatalogDocumentStruct),
  kycConsumer: array(ConsumerDocumentStruct),
});

/** Session catalog from `GET`/`POST /sessions/{id}/disclaimers`. */
const SessionDisclaimersResponseStruct = type({
  idOS: array(ConsentDocumentStruct),
  kycProvider: array(ConsentDocumentStruct),
  kycConsumer: array(ConsumerDocumentStruct),
  credentialReusabilityConsentGiven: boolean(),
});

// === PARAM TYPES ===

export type CreateMoonpaySessionParams = {
  partnerIdentityToken: string;
  termsAcceptedAt: string;
  disclaimerIds: string[];
};

export type CreateVendorCustomerParams = {
  vendor: KycVendor;
  partnerIdentityToken: string;
};

export type SubmitVendorDisclaimersParams = {
  /** Identity vendor whose T&Cs were accepted (currently `iron`). */
  vendor: KycVendor;
  /** Disclaimer ids from {@link KycService.fetchVendorDisclaimers}. */
  disclaimerIds: string[];
};

export type FetchSessionDisclaimersByCountryParams = {
  /** ISO 3166-1 alpha-3 country code for `GET /disclaimers?country=`. */
  country: string;
};

export type FetchSessionDisclaimersBySessionIdParams = {
  /** UKYC session id from {@link KycService.createUkycSession}. */
  sessionId: string;
};

export type SubmitSessionDisclaimersParams = {
  /** UKYC session id from {@link KycService.createUkycSession}. */
  sessionId: string;
  /** Consents to the idOS legal documents (`key`/`version` from the catalog). */
  idOS: KycConsentRecord[];
  /**
   * Consents to the KYC provider (SumSub) legal documents (`key`/`version`
   * from the catalog).
   */
  kycProvider: KycConsentRecord[];
  /**
   * Consents to the consuming vendor's legal documents. Sent as `[]`
   * when empty. Omit for vendors that have none.
   */
  kycConsumer?: KycConsentRecord[];
  /** Consent to reuse the user's existing idOS credentials. */
  credentialReusabilityConsentGiven: boolean;
};

export type CreateUkycSessionParams = {
  /**
   * The client's per-session X25519 public key (unpadded base64url). Generated
   * with the matching private key used later to wrap authorizations, so the
   * session server can open those boxes.
   */
  sessionClientPublicKey: string;
  /**
   * Country of residence in ISO 3166-1 alpha-3 format (e.g. `USA`, `GBR`).
   */
  residenceCountry: string;
  /**
   * Identity vendor for the UKYC session. Defaults to `moonpay` for the
   * existing Check/Auth flow. Pass a non-MoonPay vendor (e.g. `iron`) for
   * the consents path (no MoonPay metadata required).
   */
  vendor?: KycVendor | OnboardingVendor;
  /**
   * Vendor-specific metadata. Required for MoonPay (`moonPayAccessToken` /
   * `moonPayUserId`); optional / omitted for other vendors.
   */
  vendorMetadata?: Record<string, unknown>;
  /**
   * AAL2 authentication token sent as the `Authorization` bearer value for
   * `POST /sessions`. Other KYC requests continue to use the wallet bearer
   * token.
   */
  aal2Token: string;
  /**
   * Partner identity token minted by
   * `AuthenticationController:getPartnerIdentityToken`. kyc-api verifies it
   * and takes the MetaMask user's email from its `ext.email` claim.
   * Omitted from the request body when not provided.
   */
  partnerIdentityToken?: string;
  /**
   * Kalshi calls the phone signed: `[enrollment/intents, users/link]`, or
   * `[users/link]` when an intent is already open. kyc-api forwards them to
   * the relay, which checks the signatures and sends them to Kalshi. A
   * signature lasts 60 seconds, so sign right before this call. Omitted for
   * vendors that do not link an account this way.
   */
  signedRequests?: readonly KycSignedRequest[];
  /**
   * KYC level for the session, sent as `kycLevel` on `POST /sessions`.
   * Omitted from the body when not provided. `0` is sent.
   */
  kycLevel?: number;
};

/**
 * Encrypted capability authorization payload (base64url nonce + ciphertext)
 * accepted by `POST /sessions/:sessionId/authorizations`. Produced by
 * `wrapEncryptionKey` for both the `data_encryption_key` and the
 * `ukyc_capability_token`.
 */
export type CapabilityAuthorization = {
  nonce: string;
  data: string;
};

export type SetAuthorizationsParams = {
  sessionId: string;
  wrappedEncryptionDataKey: CapabilityAuthorization;
  wrappedUkycCapabilityToken: CapabilityAuthorization;
};

export type CreateDeletionParams = {
  /**
   * The client's per-request X25519 public key (unpadded base64url). Generated
   * with the matching private key used to wrap the `delete`-scoped
   * `ukyc_capability_token`, so the deletion server can open that box.
   */
  sessionClientPublicKey: string;
  /**
   * AAL2 authentication token sent as the `Authorization` bearer value.
   * `POST /deletions` rejects a canonical JWT whose `ext.aal` is below 2.
   */
  aal2Token: string;
};

export type CompleteDeletionParams = {
  /**
   * Deletion id returned by {@link KycService.createDeletion}. Relay uses it
   * to find the server-side private key for this request.
   */
  deletionId: string;
  /** `delete`-scoped uKYC capability token, sealed with `wrapEncryptionKey`. */
  wrappedUkycCapabilityToken: CapabilityAuthorization;
  /**
   * AAL2 authentication token sent as the `Authorization` bearer value.
   * `DELETE /deletions/{deletionId}` rejects a canonical JWT whose `ext.aal`
   * is below 2.
   */
  aal2Token: string;
};

export type GetSessionStatusParams = {
  sessionId: string;
};

export type GetDataSharesParams = {
  /**
   * The vendor-agnostic external user id, from
   * {@link KycSessionStatus.externalUserId}.
   */
  externalUserId: string;
};

export type ResetWrappingKeysParams = {
  /** UKYC session id whose wrapping keys should be reissued. */
  sessionId: string;
  /**
   * The client's per-session X25519 public key (unpadded base64url). Generated
   * with the matching private key used to wrap the refreshed authorizations,
   * so the session server can open those boxes.
   */
  sessionClientPublicKey: string;
};

// Successful well-known JWKS responses stay fresh for one day. Issuer keys
// rotate infrequently, and session creation verifies against them more than once.
const JWKS_CACHE_TTL_MS = inMilliseconds(1, Duration.Day);

/**
 * Reads a `Retry-After` header given in seconds. The HTTP-date form is not
 * read, because kyc-api forwards the relay's seconds.
 *
 * @param value - The header value, or `null` when the response had none.
 * @returns The seconds, or `undefined` when the header is missing or not a
 * whole number of seconds.
 */
function parseRetryAfterSeconds(value: string | null): number | undefined {
  const trimmed = value?.trim();
  if (!trimmed || !/^\d+$/u.test(trimmed)) {
    return undefined;
  }
  return Number(trimmed);
}

/**
 * Keeps only the fields of a vendor MFA challenge this version models.
 *
 * @param challenge - The validated challenge from kyc-api.
 * @returns The method, and the hint when there is one.
 */
function toVendorMfaChallenge(
  challenge: Infer<typeof VendorMfaChallengeStruct>,
): KycVendorMfaChallenge {
  return {
    method: challenge.method,
    ...(challenge.hint !== undefined && { hint: challenge.hint }),
  };
}

// === SERVICE DEFINITION ===

/**
 * `KycService` communicates with the Universal KYC (UKYC) backend to drive the
 * identity + document-verification flow. It does not persist session state and
 * is platform-agnostic: HTTP is performed through the runtime's native `fetch`
 * (or an injected `fetch` when provided), and the auth bearer token and
 * geolocation come from other controllers via the messenger. Successful
 * well-known JWKS responses are kept in the service query cache for 24 hours.
 *
 * HTTP endpoints call `#requestJson` (via the injected or native `fetch`).
 */
export class KycService extends BaseDataService<
  typeof serviceName,
  KycServiceMessenger
> {
  readonly #fetch: typeof fetch;

  readonly #baseUrl: string;

  readonly #idosEnclaveBaseUrl: string;

  readonly #idosRelayBaseUrl: string;

  /**
   * Constructs a new KycService.
   *
   * @param options - The constructor options.
   * @param options.messenger - The messenger suited for this service.
   * @param options.fetch - A function used to make HTTP requests. Defaults to
   * the runtime's native `fetch`.
   * @param options.baseUrl - Base URL of the KYC API
   * @param options.idosEnclaveBaseUrl - Base URL of the idOS enclave, from
   * which the JWKS used to verify the `encryptionDataKey` schema's `jwtChain`
   * is fetched.
   * @param options.idosRelayBaseUrl - Base URL of the idOS relay, from which
   * the JWKS used to verify the `ukycCapabilityToken` schema's `jwtChain` is
   * fetched.
   * @param options.queryClientConfig - Shared configuration for all queries
   * exposed by the service.
   * @param options.policyOptions - Options for the request service policy.
   */
  constructor({
    messenger,
    fetch: fetchFunction,
    baseUrl,
    idosEnclaveBaseUrl,
    idosRelayBaseUrl,
    queryClientConfig = {},
    policyOptions = {},
  }: KycServiceOptions) {
    super({
      name: serviceName,
      messenger,
      queryClientConfig,
      policyOptions,
    });
    // Fall back to the runtime's native `fetch`, bound to `globalThis` so it
    // can be invoked as a method of this instance without an illegal-invocation
    // error on platforms that check the receiver.
    if (fetchFunction) {
      this.#fetch = fetchFunction;
    } else if (typeof globalThis.fetch === 'function') {
      this.#fetch = globalThis.fetch.bind(globalThis);
    } else {
      throw new Error(
        'KycService: fetch is not available globally and was not provided in options. Please inject a fetch implementation.',
      );
    }
    if (!baseUrl) {
      throw new Error('KycService: baseUrl is required');
    }
    this.#baseUrl = baseUrl;
    this.#idosEnclaveBaseUrl = idosEnclaveBaseUrl ?? '';
    this.#idosRelayBaseUrl = idosRelayBaseUrl ?? '';
    this.messenger.registerMethodActionHandlers(
      this,
      MESSENGER_EXPOSED_METHODS,
    );
  }

  /**
   * Resolves the customer's country from the geolocation source and converts it
   * to an ISO 3166-1 alpha-3 code.
   *
   * @returns The alpha-3 country code.
   * @throws If the country cannot be determined or mapped.
   */
  async getGeoCountry(): Promise<string> {
    const location = await this.messenger.call(
      'GeolocationController:getGeolocation',
    );
    // Guard nullish/empty geolocation with the documented domain error rather
    // than letting `assert(location, string())` surface a superstruct
    // assertion error (which would change how the failure reads in
    // `vendorError`).
    const alpha2 =
      typeof location === 'string' ? location.split('-')[0].toUpperCase() : '';
    if (!alpha2 || alpha2 === 'UNKNOWN') {
      throw new Error(
        `Unable to determine country from geolocation (got "${String(
          location,
        )}").`,
      );
    }
    const alpha3 = alpha2ToAlpha3(alpha2);
    if (!alpha3) {
      throw new Error(
        `Unable to map country code "${alpha2}" to an ISO 3166-1 alpha-3 code.`,
      );
    }
    return alpha3;
  }

  /**
   * Fetches the disclaimers the customer must accept before a session is
   * created.
   *
   * @param params - The parameters.
   * @param params.vendor - Identity vendor. Defaults to `moonpay`.
   * @param params.country - ISO 3166-1 alpha-3 country code.
   * @returns The disclaimers.
   */
  async fetchVendorDisclaimers({
    vendor = 'moonpay',
    country,
  }: {
    vendor?: KycVendor | OnboardingVendor;
    country: string;
  }): Promise<KycDisclaimer[]> {
    const url = new URL(`/vendors/${vendor}/disclaimers`, this.#baseUrl);
    url.searchParams.set('country', country);
    const data = await this.#requestJson(url, { method: 'GET' });
    return this.#validateResponse(
      data,
      DisclaimersResponseStruct,
      'disclaimers',
    );
  }

  /**
   * Creates a MoonPay vendor session via the UKYC backend.
   *
   * @param params - The session parameters.
   * @returns The created session token.
   */
  async createMoonpaySession(
    params: CreateMoonpaySessionParams,
  ): Promise<Infer<typeof CreateSessionResponseStruct>> {
    const url = new URL('/vendors/moonpay/sessions', this.#baseUrl);
    const data = await this.#requestJson(url, {
      method: 'POST',
      body: JSON.stringify(params),
    });
    return this.#validateResponse(
      data,
      CreateSessionResponseStruct,
      'sessions',
    );
  }

  /**
   * Creates (or resumes) an empty-shell customer for the authenticated
   * canonical user on the given identity vendor. Must run before showing
   * vendor T&C so the customer exists and resume logic can key off vendor
   * status.
   *
   * @param params - The parameters.
   * @param params.vendor - Identity vendor (e.g. `iron` for Money/VBA).
   * @param params.partnerIdentityToken - Partner identity token minted by
   * `AuthenticationController:getPartnerIdentityToken`.
   * @returns The vendor customer record (subset validated for controller use).
   */
  async createVendorCustomer(
    params: CreateVendorCustomerParams,
  ): Promise<VendorCustomerResponse> {
    const url = new URL(`/vendors/${params.vendor}/customers`, this.#baseUrl);
    const data = await this.#requestJson(url, {
      method: 'POST',
      body: JSON.stringify({
        partnerIdentityToken: params.partnerIdentityToken,
      }),
    });
    return this.#validateResponse(
      data,
      VendorCustomerResponseStruct,
      'vendor customers',
    );
  }

  /**
   * Records vendor T&C acceptance (`POST /vendors/{vendor}/disclaimers`).
   * For Iron this creates content signings from the disclaimer ids the
   * customer accepted. Session-scoped idOS / KYC-provider consents are
   * recorded separately via {@link submitSessionDisclaimers}. Retries re-POST
   * the same ids, matching the legacy `POST /consents` signing step.
   *
   * @param params - The parameters.
   * @param params.vendor - Identity vendor (e.g. `iron`).
   * @param params.disclaimerIds - Accepted vendor T&C ids.
   * @returns The vendor signing records.
   */
  async submitVendorDisclaimers(
    params: SubmitVendorDisclaimersParams,
  ): Promise<KycVendorSigning[]> {
    const url = new URL(
      `/vendors/${encodeURIComponent(params.vendor)}/disclaimers`,
      this.#baseUrl,
    );
    const data = await this.#requestJson(url, {
      method: 'POST',
      body: JSON.stringify({ disclaimerIds: params.disclaimerIds }),
    });
    return this.#validateResponse(
      data,
      VendorSigningsResponseStruct,
      'vendor disclaimers',
    );
  }

  /**
   * Fetches the global idOS + KYC-provider disclaimer catalog
   * (`GET /disclaimers?country=`). Carries no consent state — per-document
   * `consented` flags and `credentialReusabilityConsentGiven` are
   * session-scoped via {@link fetchSessionDisclaimersBySessionId}. Vendor T&Cs continue to
   * come from {@link fetchVendorDisclaimers}.
   *
   * @param params - The parameters.
   * @param params.country - ISO 3166-1 alpha-3 country code.
   * @returns The catalog documents.
   */
  async fetchSessionDisclaimersByCountry({
    country,
  }: FetchSessionDisclaimersByCountryParams): Promise<KycDisclaimersCatalog> {
    if (country.length !== 3) {
      throw new Error(
        `KycService.fetchSessionDisclaimersByCountry: country must be an ISO 3166-1 alpha-3 code (received "${country}").`,
      );
    }

    const url = new URL('/disclaimers', this.#baseUrl);
    url.searchParams.set('country', country);
    const data = await this.#requestJson(url, { method: 'GET' });
    return this.#validateResponse(
      data,
      GlobalDisclaimersResponseStruct,
      'disclaimers',
    );
  }

  /**
   * Fetches the session-scoped idOS + KYC-provider disclaimer catalog
   * (`GET /sessions/{sessionId}/disclaimers`), including per-session
   * `consented` flags and `credentialReusabilityConsentGiven`. For the
   * pre-session global catalog use {@link fetchSessionDisclaimersByCountry}.
   * Vendor T&Cs continue to come from {@link fetchVendorDisclaimers}.
   *
   * @param params - The parameters.
   * @param params.sessionId - The UKYC session id.
   * @returns The catalog, including which documents are already consented.
   */
  async fetchSessionDisclaimersBySessionId({
    sessionId,
  }: FetchSessionDisclaimersBySessionIdParams): Promise<KycSessionDisclaimers> {
    const url = new URL(
      `/sessions/${encodeURIComponent(sessionId)}/disclaimers`,
      this.#baseUrl,
    );
    const data = await this.#requestJson(url, { method: 'GET' });
    return this.#validateResponse(
      data,
      SessionDisclaimersResponseStruct,
      'session disclaimers',
    );
  }

  /**
   * Records idOS + KYC-provider consents for a UKYC session
   * (`POST /sessions/{sessionId}/disclaimers`). `key`/`version` pairs must
   * match the current catalog from {@link fetchSessionDisclaimersBySessionId}. A 409
   * means those document versions were already recorded for the session.
   *
   * @param params - The consent parameters.
   * @returns The updated catalog after recording.
   */
  async submitSessionDisclaimers(
    params: SubmitSessionDisclaimersParams,
  ): Promise<KycSessionDisclaimers> {
    const url = new URL(
      `/sessions/${encodeURIComponent(params.sessionId)}/disclaimers`,
      this.#baseUrl,
    );
    const data = await this.#requestJson(url, {
      method: 'POST',
      body: JSON.stringify({
        idOS: params.idOS,
        kycProvider: params.kycProvider,
        ...(params.kycConsumer && { kycConsumer: params.kycConsumer }),
        credentialReusabilityConsentGiven:
          params.credentialReusabilityConsentGiven,
      }),
    });
    return this.#validateResponse(
      data,
      SessionDisclaimersResponseStruct,
      'session disclaimers',
    );
  }

  /**
   * Fetches a well-known JWKS from `baseUrl`.
   *
   * A successful response stays fresh in the service query cache for 24 hours.
   * A later call for the same URL within that window returns the cached keys.
   * Failed and malformed responses are not cached. Concurrent callers for the
   * same URL share one in-flight request. `KycService:invalidateQueries` drops
   * the cached keys.
   *
   * @param baseUrl - Host base URL that serves `/.well-known/jwks.json`.
   * @param responseLabel - Label used in malformed-response errors.
   * @param missingConfigMessage - Error thrown when `baseUrl` is empty.
   * @returns The JWKS keys.
   */
  async #fetchWellKnownJwks(
    baseUrl: string,
    responseLabel: string,
    missingConfigMessage: string,
  ): Promise<JwksResponse> {
    if (!baseUrl) {
      throw new Error(missingConfigMessage);
    }
    const url = new URL(UKYC_JWKS_PATH, baseUrl);
    return await this.fetchQuery({
      queryKey: [`${serviceName}:fetchWellKnownJwks`, url.toString()],
      queryFn: async () => {
        const data = await this.#requestJson(
          url,
          { method: 'GET' },
          { authenticated: false },
        );
        return this.#validateResponse(data, JwksResponseStruct, responseLabel);
      },
      staleTime: JWKS_CACHE_TTL_MS,
      // fetchQuery does not subscribe an observer, so the entry is inactive
      // immediately. Without gcTime the default 5-minute GC would drop it
      // while it is still fresh.
      gcTime: JWKS_CACHE_TTL_MS,
    });
  }

  /**
   * Fetches the idOS enclave JWKS used to verify the
   * `encryptionDataKey` schema's `jwtChain` from
   * {@link KycService.createUkycSession}.
   *
   * This is an unauthenticated request to a well-known path on the idOS enclave
   * host, distinct from the UKYC base URL. A successful response is cached in
   * the service query cache for 24 hours.
   *
   * @returns The JWKS keys.
   */
  async fetchIdosEnclaveJwks(): Promise<JwksResponse> {
    return await this.#fetchWellKnownJwks(
      this.#idosEnclaveBaseUrl,
      'idOS enclave JWKS',
      'KycService: idosEnclaveBaseUrl is not configured; cannot fetch JWKS to verify the encryptionDataKey schema.',
    );
  }

  /**
   * Fetches the idOS relay JWKS used to verify the `ukycCapabilityToken`
   * schema's `jwtChain` from {@link KycService.createUkycSession}.
   *
   * This is an unauthenticated request to a well-known path on the idOS relay
   * host, distinct from both the UKYC base URL and the idOS enclave. A
   * successful response is cached in the service query cache for 24 hours.
   *
   * @returns The JWKS keys.
   */
  async fetchIdosRelayJwks(): Promise<JwksResponse> {
    return await this.#fetchWellKnownJwks(
      this.#idosRelayBaseUrl,
      'idOS relay JWKS',
      'KycService: idosRelayBaseUrl is not configured; cannot fetch JWKS to verify the ukycCapabilityToken schema.',
    );
  }

  /**
   * Creates a UKYC session for the SumSub document-verification sub-flow.
   *
   * The client registers its per-session X25519 public key so the server can
   * later open boxes sealed with the matching private key, and supplies the
   * customer's ISO 3166-1 alpha-3 country of residence. The response
   * carries per-secret encryption schemas (`encryptionDataKey` and
   * `ukycCapabilityToken`) so the client can wrap the `data_encryption_key` and
   * the read-only `ukyc_capability_token` and submit them via
   * {@link KycService.setAuthorizations}.
   *
   * Session creation is authenticated with `params.aal2Token` as the
   * `Authorization` bearer value, instead of the wallet bearer token.
   *
   * @param params - The session parameters.
   * @param params.aal2Token - AAL2 authentication token used as the
   * Authorization bearer value.
   * @param params.partnerIdentityToken - Optional partner identity token for
   * the session's vendor audience, sent as `partnerIdentityToken`.
   * @param params.kycLevel - Optional KYC level, sent as `kycLevel`. Omitted
   * from the request body when not provided. `0` is sent.
   * @returns The UKYC session id and encryption schemas.
   */
  async createUkycSession(
    params: CreateUkycSessionParams,
  ): Promise<UkycSessionResponse> {
    if (!params.aal2Token) {
      throw new Error(
        'KycService.createUkycSession: aal2Token is required to authenticate session creation.',
      );
    }

    const url = new URL('/sessions', this.#baseUrl);
    const data = await this.#requestJson(
      url,
      {
        method: 'POST',
        body: JSON.stringify({
          vendorId: params.vendor ?? 'moonpay',
          vendorUserId: 'mockedId',
          sessionClientPublicKey: params.sessionClientPublicKey,
          residenceCountry: params.residenceCountry,
          vendorMetadata: params.vendorMetadata ?? {},
          ...(params.partnerIdentityToken && {
            partnerIdentityToken: params.partnerIdentityToken,
          }),
          ...(params.signedRequests && {
            signedRequests: params.signedRequests,
          }),
          // `0` is a real level, so this cannot use a truthiness check.
          ...(params.kycLevel !== undefined && {
            kycLevel: params.kycLevel,
          }),
        }),
      },
      { bearerToken: params.aal2Token },
    );
    return this.#validateResponse(
      data,
      UkycSessionResponseStruct,
      'UKYC sessions',
    );
  }

  /**
   * Reissues wrapping keys for an existing UKYC session
   * (`POST /sessions/{sessionId}/wrapping-keys`).
   *
   * The client registers a new per-session X25519 public key so the server can
   * open boxes sealed with the matching private key. The response matches
   * {@link KycService.createUkycSession}: a session id plus per-secret
   * encryption schemas (`encryptionDataKey` and `ukycCapabilityToken`) used to
   * wrap and submit authorizations.
   *
   * @param params - The session whose wrapping keys should be reset.
   * @param params.sessionId - UKYC session id.
   * @param params.sessionClientPublicKey - Per-session X25519 public key
   * (unpadded base64url) registered on the session.
   * @returns The session id and fresh encryption schemas.
   */
  async resetWrappingKeys(
    params: ResetWrappingKeysParams,
  ): Promise<UkycSessionResponse> {
    const url = new URL(
      `/sessions/${encodeURIComponent(params.sessionId)}/wrapping-keys`,
      this.#baseUrl,
    );
    const data = await this.#requestJson(url, {
      method: 'POST',
      body: JSON.stringify({
        sessionClientPublicKey: params.sessionClientPublicKey,
      }),
    });
    return this.#validateResponse(
      data,
      UkycSessionResponseStruct,
      'wrapping keys',
    );
  }

  /**
   * Submits the wrapped `data_encryption_key` and wrapped
   * `ukyc_capability_token` for a UKYC session. Both secrets are sealed with
   * `wrapEncryptionKey` against the encryption schemas returned by
   * {@link KycService.createUkycSession}.
   *
   * @param params - The wrapped authorizations.
   * @returns The session status after the authorizations are applied.
   */
  async setAuthorizations(
    params: SetAuthorizationsParams,
  ): Promise<KycSessionStatus> {
    const url = new URL(
      `/sessions/${encodeURIComponent(params.sessionId)}/authorizations`,
      this.#baseUrl,
    );
    const data = await this.#requestJson(url, {
      method: 'POST',
      body: JSON.stringify({
        wrappedEncryptionDataKey: params.wrappedEncryptionDataKey,
        wrappedUkycCapabilityToken: params.wrappedUkycCapabilityToken,
      }),
    });
    return this.#validateAndPatchSessionStatus(data, 'authorizations');
  }

  /**
   * Prepares deletion of the caller's encrypted KYC blobs
   * (`POST /deletions`).
   *
   * The client registers a fresh X25519 public key. The response carries the
   * deletion id and the `ukycCapabilityToken` encryption schema used to wrap
   * a `delete`-scoped capability token and submit it via
   * {@link KycService.completeDeletion}.
   *
   * Authenticated with `params.aal2Token` as the `Authorization` bearer
   * value. The KYC API requires `ext.aal` of at least 2.
   *
   * @param params - The deletion parameters.
   * @param params.sessionClientPublicKey - Per-request X25519 public key
   * (unpadded base64url).
   * @param params.aal2Token - AAL2 authentication token used as the
   * Authorization bearer value.
   * @returns The deletion id and the capability-token encryption schema.
   */
  async createDeletion(
    params: CreateDeletionParams,
  ): Promise<CreateDeletionResponse> {
    if (!params.aal2Token) {
      throw new Error(
        'KycService.createDeletion: aal2Token is required to authenticate deletion preparation.',
      );
    }

    const url = new URL('/deletions', this.#baseUrl);
    const data = await this.#requestJson(
      url,
      {
        method: 'POST',
        body: JSON.stringify({
          sessionClientPublicKey: params.sessionClientPublicKey,
        }),
      },
      { bearerToken: params.aal2Token },
    );
    return this.#validateResponse(
      data,
      CreateDeletionResponseStruct,
      'deletions',
    );
  }

  /**
   * Completes a prepared deletion (`DELETE /deletions/{deletionId}`) by
   * forwarding the wrapped `delete`-scoped uKYC capability token. Relay
   * redacts the encrypted blobs for the user named by that token.
   *
   * Authenticated with `params.aal2Token` as the `Authorization` bearer
   * value. The KYC API requires `ext.aal` of at least 2.
   *
   * @param params - The wrapped deletion.
   * @param params.deletionId - Deletion id from {@link KycService.createDeletion}.
   * @param params.wrappedUkycCapabilityToken - Sealed `delete`-scoped token.
   * @param params.aal2Token - AAL2 authentication token used as the
   * Authorization bearer value.
   */
  async completeDeletion(params: CompleteDeletionParams): Promise<void> {
    if (!params.aal2Token) {
      throw new Error(
        'KycService.completeDeletion: aal2Token is required to authenticate deletion.',
      );
    }

    const url = new URL(
      `/deletions/${encodeURIComponent(params.deletionId)}`,
      this.#baseUrl,
    );
    await this.#requestJson(
      url,
      {
        method: 'DELETE',
        body: JSON.stringify({
          wrappedUkycCapabilityToken: params.wrappedUkycCapabilityToken,
        }),
      },
      { bearerToken: params.aal2Token },
    );
  }

  /**
   * Creates (or refreshes) the SumSub verification journey for a UKYC session,
   * returning the applicant access token used to launch the SDK.
   *
   * @param sessionId - The UKYC session id from `createUkycSession`.
   * @returns The applicant access token and status.
   */
  async createJourney(
    sessionId: string,
  ): Promise<ApplicantAccessTokenResponse> {
    const url = new URL(
      `/sessions/${encodeURIComponent(sessionId)}/journey`,
      this.#baseUrl,
    );
    const data = await this.#requestJson(url, { method: 'POST' });
    return this.#validateResponse(
      data,
      ApplicantAccessTokenResponseStruct,
      'journey',
    );
  }

  /**
   * Fetches the current status of a UKYC session. Polled after the SumSub SDK
   * completes to determine the final verification decision.
   *
   * @param params - The parameters.
   * @param params.sessionId - The UKYC session id.
   * @returns The session status.
   */
  async getSessionStatus(
    params: GetSessionStatusParams,
  ): Promise<KycSessionStatus> {
    const url = new URL(
      `/sessions/${encodeURIComponent(params.sessionId)}/status`,
      this.#baseUrl,
    );
    const data = await this.#requestJson(url, { method: 'GET' });
    return this.#validateAndPatchSessionStatus(data, 'session status');
  }

  /**
   * Fetches the latest UKYC session status for an identity vendor
   * (`GET /sessions/latest/status/{vendor}`).
   *
   * @param vendor - Identity vendor whose latest session should be queried.
   * @returns The session status, or `null` when no latest session exists.
   */
  async getSessionStatusForVendor(
    vendor: KycVendor | OnboardingVendor,
  ): Promise<KycSessionStatus | null> {
    const url = new URL(
      `/sessions/latest/status/${encodeURIComponent(vendor)}`,
      this.#baseUrl,
    );
    try {
      const data = await this.#requestJson(url, { method: 'GET' });
      if (data === null) {
        return null;
      }
      return this.#validateAndPatchSessionStatus(data, 'latest session status');
    } catch (error) {
      if (error instanceof HttpError && error.httpStatus === 404) {
        return null;
      }
      throw error;
    }
  }

  /**
   * Fetches the vendor's current onboarding step
   * (`GET /vendors/{vendor}/step`). kyc-api works it out from what it knows
   * about the user, so the answer is the same on every device.
   *
   * @param vendor - The vendor to get the step for.
   * @param clientContext - What only this device knows, sent so kyc-api can
   * use it for this answer. kyc-api stores none of it.
   * @returns The step, how verification is going, and the vendor's relay
   * session id (`null` when there is none).
   */
  async getStep(
    vendor: OnboardingVendor,
    clientContext: KycClientContext = {},
  ): Promise<KycStepInfo> {
    const url = new URL(
      `/vendors/${encodeURIComponent(vendor)}/step`,
      this.#baseUrl,
    );
    // What only this device knows. kyc-api reads it for one answer and
    // stores none of it.
    if (clientContext.vendorTermsAcceptedLocally) {
      url.searchParams.set('vendorTermsAcceptedLocally', 'true');
    }
    if (clientContext.acceptedDisclaimerIds) {
      url.searchParams.set(
        'acceptedDisclaimerIds',
        clientContext.acceptedDisclaimerIds.join(','),
      );
    }
    if (clientContext.country) {
      url.searchParams.set('country', clientContext.country);
    }
    if (clientContext.mfaCompleted) {
      url.searchParams.set('mfaCompleted', 'true');
    }
    const data = await this.#requestJson(url, { method: 'GET' });
    const { step, status, sessionId, reasons, vendorMfa } =
      this.#validateResponse(data, StepResponseStruct, 'vendor step');
    return {
      step: toKycStep(step),
      status: toKycStepStatus(status),
      sessionId: sessionId ?? null,
      reasons: reasons ?? [],
      ...(vendorMfa && { vendorMfa: toVendorMfaChallenge(vendorMfa) }),
    };
  }

  /**
   * Records the user's acceptance of a vendor's terms
   * (`POST /vendors/{vendor}/disclaimers`). Needs no session. kyc-api stores
   * the acceptance, so the next step moves on.
   *
   * @param params - The parameters.
   * @param params.vendor - The vendor whose terms were accepted.
   * @param params.disclaimerIds - Accepted terms ids from the vendor catalog.
   * @param params.country - ISO 3166-1 alpha-3 country the terms were fetched
   * for.
   */
  async acceptVendorTerms(params: {
    vendor: OnboardingVendor;
    disclaimerIds: string[];
    country?: string;
  }): Promise<void> {
    const url = new URL(
      `/vendors/${encodeURIComponent(params.vendor)}/disclaimers`,
      this.#baseUrl,
    );
    await this.#requestJson(url, {
      method: 'POST',
      body: JSON.stringify({
        disclaimerIds: params.disclaimerIds,
        ...(params.country ? { country: params.country } : {}),
      }),
    });
  }

  /**
   * Sends the vendor's email code again
   * (`POST /sessions/{id}/onboarding/email/resend-otp`).
   *
   * Kalshi sends the phone-signed `users/link` as `signedRequest`. Other
   * vendors send an empty body.
   *
   * @param params - The parameters.
   * @param params.sessionId - UKYC session id.
   * @param params.signedRequest - Phone-signed `users/link` for Kalshi.
   * @returns The session status after the code is sent.
   */
  async sendEmailOtp(params: {
    sessionId: string;
    signedRequest?: KycSignedRequest;
  }): Promise<KycSessionStatus> {
    return await this.#postOnboarding(
      params.sessionId,
      'email/resend-otp',
      params.signedRequest ? { signedRequest: params.signedRequest } : {},
    );
  }

  /**
   * Verifies the vendor's email code
   * (`POST /sessions/{id}/onboarding/email/verify-otp`).
   *
   * Kalshi sends the phone-signed `users/link/verify` as `signedRequest` and
   * no `otp`: the code is inside the signed body. Other vendors send `otp`.
   *
   * @param params - The parameters.
   * @param params.sessionId - UKYC session id.
   * @param params.otp - The code from the user. Omitted for Kalshi.
   * @param params.signedRequest - Phone-signed `users/link/verify` for Kalshi.
   * @returns The session status after the code is verified.
   */
  async verifyEmailOtp(params: {
    sessionId: string;
    otp?: string;
    signedRequest?: KycSignedRequest;
  }): Promise<KycSessionStatus> {
    return await this.#postOnboarding(params.sessionId, 'email/verify-otp', {
      ...(params.otp === undefined ? {} : { otp: params.otp }),
      ...(params.signedRequest === undefined
        ? {}
        : { signedRequest: params.signedRequest }),
    });
  }

  /**
   * Sends the vendor's SMS code
   * (`POST /sessions/{id}/onboarding/phone/send-otp`).
   *
   * @param params - The parameters.
   * @param params.sessionId - UKYC session id.
   * @param params.phoneNumber - The phone number in E.164 format.
   * @returns The session status after the code is sent.
   */
  async sendPhoneOtp(params: {
    sessionId: string;
    phoneNumber: string;
  }): Promise<KycSessionStatus> {
    return await this.#postOnboarding(params.sessionId, 'phone/send-otp', {
      phoneNumber: params.phoneNumber,
    });
  }

  /**
   * Verifies the vendor's SMS code
   * (`POST /sessions/{id}/onboarding/phone/verify-otp`).
   *
   * @param params - The parameters.
   * @param params.sessionId - UKYC session id.
   * @param params.otp - The code from the user.
   * @returns The session status after the code is verified.
   */
  async verifyPhoneOtp(params: {
    sessionId: string;
    otp: string;
  }): Promise<KycSessionStatus> {
    return await this.#postOnboarding(params.sessionId, 'phone/verify-otp', {
      otp: params.otp,
    });
  }

  /**
   * Asks the vendor to send an existing account's MFA code
   * (`POST /sessions/{id}/onboarding/vendor-mfa/send-otp`). Calling it again
   * sends a new code. An authenticator app is sent nothing.
   *
   * @param params - The parameters.
   * @param params.sessionId - UKYC session id.
   * @param params.signedRequest - Phone-signed `users/link/challenge`, with an
   * empty body.
   * @returns The session status, whose `vendorMfa` says where the code went.
   */
  async sendVendorMfaOtp(params: {
    sessionId: string;
    signedRequest: KycSignedRequest;
  }): Promise<KycSessionStatus> {
    return await this.#postOnboarding(params.sessionId, 'vendor-mfa/send-otp', {
      signedRequest: params.signedRequest,
    });
  }

  /**
   * Verifies an existing account's MFA code
   * (`POST /sessions/{id}/onboarding/vendor-mfa/verify-otp`). The code is
   * inside the signed body.
   *
   * @param params - The parameters.
   * @param params.sessionId - UKYC session id.
   * @param params.signedRequest - Phone-signed `users/link/verify` with the
   * code.
   * @returns The session status after the code is verified.
   */
  async verifyVendorMfaOtp(params: {
    sessionId: string;
    signedRequest: KycSignedRequest;
  }): Promise<KycSessionStatus> {
    return await this.#postOnboarding(
      params.sessionId,
      'vendor-mfa/verify-otp',
      { signedRequest: params.signedRequest },
    );
  }

  /**
   * Fetches the vendors the customer's verified identity data has been shared
   * with (`GET /api/kyc/external-user-id/{externalUserId}/shares` on the idOS
   * relay), newest first.
   *
   * Reads metadata only, so shares remain listed after the relay redacts the
   * underlying session (14 days).
   *
   * @param params - The parameters.
   * @param params.externalUserId - The vendor-agnostic external user id.
   * @returns The data shares, newest first.
   */
  async getDataShares({
    externalUserId,
  }: GetDataSharesParams): Promise<KycDataShare[]> {
    if (!this.#idosRelayBaseUrl) {
      throw new Error(
        'KycService: idosRelayBaseUrl is not configured; cannot fetch data shares.',
      );
    }
    const url = new URL(
      `/api/kyc/external-user-id/${encodeURIComponent(externalUserId)}/shares`,
      this.#idosRelayBaseUrl,
    );
    const data = await this.#requestJson(url, { method: 'GET' });
    const { shares } = this.#validateResponse(
      data,
      DataSharesResponseStruct,
      'data shares',
    );
    return shares;
  }

  /**
   * Validates a kyc-api session-status body and applies
   * {@link patchKycSessionStatus} so `finalStatus` stays as reported unless
   * the session is `pending` at the `kyc` step.
   *
   * @param data - The parsed response body.
   * @param apiName - A human-readable name of the API, used in the error message.
   * @returns The session status consumers should store and act on.
   */
  /**
   * Posts one onboarding call and returns the session status kyc-api answers
   * with. The step itself is read separately.
   *
   * @param sessionId - UKYC session id.
   * @param path - Path under `/sessions/{id}/onboarding/`.
   * @param body - The request body.
   * @returns The session status.
   */
  async #postOnboarding(
    sessionId: string,
    path: string,
    body: Record<string, unknown>,
  ): Promise<KycSessionStatus> {
    const url = new URL(
      `/sessions/${encodeURIComponent(sessionId)}/onboarding/${path}`,
      this.#baseUrl,
    );
    const data = await this.#requestJson(url, {
      method: 'POST',
      body: JSON.stringify(body),
    });
    return this.#validateAndPatchSessionStatus(data, 'onboarding step');
  }

  #validateAndPatchSessionStatus(
    data: unknown,
    apiName: string,
  ): KycSessionStatus {
    return patchKycSessionStatus(
      this.#validateResponse(data, SessionStatusResponseStruct, apiName),
    );
  }

  /**
   * Validates a parsed API response against a superstruct schema, throwing a
   * descriptive error when the response does not match.
   *
   * Unlike a bare `Struct.is` check, this surfaces exactly which field was
   * missing or had the wrong type, which is essential for diagnosing shape
   * mismatches between the client and the live API.
   *
   * @param data - The parsed response body.
   * @param struct - The superstruct schema the body is expected to satisfy.
   * @param apiName - A human-readable name of the API, used in the error message.
   * @returns The validated, typed response.
   * @throws If `data` does not match `struct`.
   */
  #validateResponse<Type, Schema>(
    data: unknown,
    struct: Struct<Type, Schema>,
    apiName: string,
  ): Type {
    try {
      assert(data, struct);
      return data;
    } catch (error) {
      const detail =
        error instanceof StructError
          ? `${error.message} (received: ${JSON.stringify(data)})`
          : // `assert` only ever throws `StructError` for the plain structs used
            // here, so this is a defensive fallback that is not exercised.
            /* istanbul ignore next */
            String(error);
      throw new Error(
        `Malformed response received from ${apiName} API: ${detail}`,
      );
    }
  }

  /**
   * Performs a single JSON request via `fetch`.
   *
   * Requests are authenticated with the wallet bearer token by default; pass
   * `{ authenticated: false }` for calls to services that do not expect it
   * (e.g. the idOS enclave or idOS relay JWKS endpoints). Pass `bearerToken`
   * to send that value instead of the wallet bearer token.
   *
   * @param url - The request URL.
   * @param init - The request init (method, body).
   * @param options - Request options.
   * @param options.authenticated - Whether to attach the bearer token. Defaults
   * to `true`.
   * @param options.bearerToken - Authorization bearer value. When omitted, the
   * wallet bearer token from `AuthenticationController:getBearerToken` is used.
   * @returns The parsed JSON response.
   */
  async #requestJson(
    url: URL,
    init: RequestInit,
    options: { authenticated?: boolean; bearerToken?: string } = {},
  ): Promise<Json> {
    const { authenticated = true, bearerToken } = options;

    const headers: Record<string, string> = {};

    // Only advertise a JSON body when one is actually sent; bodyless requests
    // (e.g. `createJourney`) must not carry a `Content-Type`.
    if (init.body !== undefined && init.body !== null) {
      headers['Content-Type'] = 'application/json';
    }

    if (authenticated) {
      const resolvedBearerToken =
        bearerToken ??
        (await this.messenger.call('AuthenticationController:getBearerToken'));
      if (!resolvedBearerToken) {
        throw new Error(
          'Unable to obtain an authentication bearer token — is the wallet signed in?',
        );
      }
      assert(resolvedBearerToken, string());
      headers.Authorization = `Bearer ${resolvedBearerToken}`;
    }

    const response = await this.#fetch(url.toString(), {
      ...init,
      headers,
    });
    if (!response.ok) {
      let detail = '';
      let code: string | undefined;
      try {
        const errorBody: unknown = await response.json();
        if (errorBody && typeof errorBody === 'object') {
          const record = errorBody as Record<string, unknown>;
          if (typeof record.message === 'string') {
            detail = record.message;
          } else if (typeof record.error === 'string') {
            detail = record.error;
          }
          if (typeof record.code === 'string') {
            code = record.code;
          } else if (typeof record.error === 'string') {
            code = record.error;
          }
        }
      } catch {
        // Ignore body parse failures; status alone is still useful.
      }
      // The code rides in the message too. A wrapped failure keeps only the
      // message, and the body's message can be human text that does not name
      // the code.
      let text = `Fetching '${url.toString()}' failed with status '${response.status}'`;
      if (detail) {
        text += `: ${detail}`;
      }
      if (code !== undefined && !detail.includes(code)) {
        text += `: ${code}`;
      }
      throw new KycApiError(
        response.status,
        text,
        code,
        parseRetryAfterSeconds(response.headers.get('Retry-After')),
      );
    }

    // DELETE (and similar) endpoints return 204 No Content.
    if (response.status === 204) {
      return null;
    }

    return (await response.json()) as Json;
  }
}
