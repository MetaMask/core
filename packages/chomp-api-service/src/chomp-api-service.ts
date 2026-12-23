import { BaseDataService } from '@metamask/base-data-service';
import type {
  DataServiceCacheUpdatedEvent,
  DataServiceGranularCacheUpdatedEvent,
  DataServiceInvalidateQueriesAction,
} from '@metamask/base-data-service';
import type { Hex } from '@metamask/byte-utils';
import { bytesToHex, stringToBytes } from '@metamask/byte-utils';
import type { CreateServicePolicyOptions } from '@metamask/controller-utils';
import { handleWhen, HttpError } from '@metamask/controller-utils';
import type { Messenger } from '@metamask/messenger';
import {
  array,
  boolean,
  coerce,
  create,
  enums,
  literal,
  nullable,
  number,
  optional,
  record,
  string,
  type,
  unknown,
} from '@metamask/superstruct';
import { hasProperty, isObject } from '@metamask/type-utils';
import { sha256, StrictHexStruct } from '@metamask/utils';
import type { QueryClientConfig } from '@tanstack/query-core';

import type { ChompApiServiceMethodActions } from './chomp-api-service-method-action-types.js';
import type {
  AddressIdentityResponse,
  AddressMonitoringRetirementState,
  AssociateAddressResponse,
  AssociateAddressV2Params,
  CreateAddressChallengeParams,
  CreateAddressChallengeResponse,
  ProfileAddressEntry,
  ChompIntentType,
  ChompMigrationIntentType,
  CreateUpgradeParams,
  CreateUpgradeResponse,
  UpgradeEntry,
  CreateWithdrawalParams,
  FundsTransferStart,
  CreateWithdrawalResponse,
  DerivedIdentitiesResponse,
  IntentEntry,
  MigrationStep,
  SendIntentParams,
  SendIntentResponse,
  SendIntentV2Params,
  SendIntentV2Response,
  ServiceDetailsResponse,
  VerifyDelegationParams,
  VerifyDelegationResponse,
} from './types.js';

const CHOMP_INTENT_TYPES: ChompIntentType[] = [
  'cash-deposit',
  'cash-withdrawal',
  'cash-deposit-premium',
  'cash-withdrawal-premium',
  'cash-subscription',
];

const CHOMP_MIGRATION_INTENT_TYPES: ChompMigrationIntentType[] = [
  'cash-migration-root',
  'cash-migration-transfer',
  'cash-migration-premium-transfer',
];

const MIGRATION_STEPS: MigrationStep[] = [
  'SUCCESSOR_STANDARD_DEPOSIT_INTENT',
  'SUCCESSOR_STANDARD_WITHDRAWAL_INTENT',
  'SUCCESSOR_PREMIUM_DEPOSIT_INTENT',
  'SUCCESSOR_PREMIUM_WITHDRAWAL_INTENT',
  'SUCCESSOR_SUBSCRIPTION_INTENT',
  'SUCCESSOR_MONITORED',
  'ROOT_DELEGATION',
  'TRANSFER_INTENT_MUSD',
  'TRANSFER_INTENT_VMUSD',
  'TRANSFER_INTENT_PVMUSD',
  'FUNDS_TRANSFERRED',
];

function isChompIntentType(value: string): value is ChompIntentType {
  return (CHOMP_INTENT_TYPES as string[]).includes(value);
}

function isMigrationStep(value: string): value is MigrationStep {
  return (MIGRATION_STEPS as string[]).includes(value);
}

// === GENERAL ===

/**
 * The name of the {@link ChompApiService}, used to namespace the service's
 * actions and events.
 */
export const serviceName = 'ChompApiService';

// === ERRORS ===

/**
 * Thrown when the CHOMP API responds with a non-2xx status.
 */
export class ChompApiError extends HttpError {
  /**
   * The CHOMP error code from the response body (e.g.
   * `PREDECESSOR_HAS_OPEN_WITHDRAWALS`), if one was provided.
   */
  readonly code: string | undefined;

  /**
   * Construct a CHOMP API error.
   *
   * @param status - The HTTP response status.
   * @param message - The error message.
   * @param code - The CHOMP error code from the response body.
   */
  constructor(status: number, message: string, code?: string) {
    super(status, message);
    this.name = 'ChompApiError';
    this.code = code;
  }
}

/**
 * Builds a {@link ChompApiError} from a non-2xx response, reading the CHOMP
 * error code from the response body when there is one.
 *
 * @param response - The non-2xx response.
 * @param message - The error message.
 * @returns The error to throw.
 */
async function createChompApiError(
  response: Response,
  message: string,
): Promise<ChompApiError> {
  const body: unknown = await response.json().catch(() => undefined);
  const code =
    isObject(body) && hasProperty(body, 'code') && typeof body.code === 'string'
      ? body.code
      : undefined;
  return new ChompApiError(response.status, message, code);
}

// === MESSENGER ===

/**
 * All of the methods within {@link ChompApiService} that are exposed via the
 * messenger.
 */
const MESSENGER_EXPOSED_METHODS = [
  'createAddressChallenge',
  'associateAddressV2',
  'disassociateAddress',
  'getAssociatedAddresses',
  'createUpgrade',
  'getUpgrades',
  'verifyDelegation',
  'createIntents',
  'createIntentsV2',
  'getIntentsByAddress',
  'createWithdrawal',
  'getServiceDetails',
  'getDerivedIdentities',
  'getDerivedIdentityByAddress',
  'startFundsTransfer',
] as const;

/**
 * Invalidates cached queries for {@link ChompApiService}.
 */
export type ChompApiServiceInvalidateQueriesAction =
  DataServiceInvalidateQueriesAction<typeof serviceName>;

/**
 * Actions that {@link ChompApiService} exposes to other consumers.
 */
export type ChompApiServiceActions =
  | ChompApiServiceMethodActions
  | ChompApiServiceInvalidateQueriesAction;

/**
 * Actions from other messengers that {@link ChompApiService} calls.
 */
type AllowedActions = {
  type: 'AuthenticationController:getBearerToken';
  handler: (entropySourceId?: string) => Promise<string>;
};

/**
 * Published when {@link ChompApiService}'s cache is updated.
 */
export type ChompApiServiceCacheUpdatedEvent = DataServiceCacheUpdatedEvent<
  typeof serviceName
>;

/**
 * Published when a key within {@link ChompApiService}'s cache is updated.
 */
export type ChompApiServiceGranularCacheUpdatedEvent =
  DataServiceGranularCacheUpdatedEvent<typeof serviceName>;

/**
 * Events that {@link ChompApiService} exposes to other consumers.
 */
export type ChompApiServiceEvents =
  | ChompApiServiceCacheUpdatedEvent
  | ChompApiServiceGranularCacheUpdatedEvent;

/**
 * Events from other messengers that {@link ChompApiService} subscribes to.
 */
type AllowedEvents = never;

/**
 * The messenger which is restricted to actions and events accessed by
 * {@link ChompApiService}.
 */
export type ChompApiServiceMessenger = Messenger<
  typeof serviceName,
  ChompApiServiceActions | AllowedActions,
  ChompApiServiceEvents | AllowedEvents
>;

// === RESPONSE VALIDATION ===

const AssociateAddressResponseStruct = type({
  profileId: optional(string()),
  address: StrictHexStruct,
  status: enums(['active', 'created']),
});

const CreateAddressChallengeResponseStruct = type({
  challengeId: string(),
  message: string(),
  expiresAt: string(),
});

/**
 * Parses addresses into canonical lowercase form. CHOMP stores and returns
 * addresses lowercased, but `StrictHexStruct` alone accepts any casing, so
 * this makes the canonical form a guarantee of the parsed data rather than a
 * convention consumers must each remember.
 */
const LowercaseHexAddressStruct = coerce(StrictHexStruct, string(), (value) =>
  value.toLowerCase(),
);

const ProfileAddressEntryArrayStruct = array(
  type({
    profileId: string(),
    address: LowercaseHexAddressStruct,
    status: enums(['active']),
  }),
);

const MigrationTransferStruct = nullable(
  type({
    requestId: string(),
    status: string(),
  }),
);

const DerivedIdentityStruct = type({
  currentAddress: LowercaseHexAddressStruct,
  previousAddresses: array(LowercaseHexAddressStruct),
  status: enums(['NONE', 'MIGRATING', 'DONE']),
  migration: nullable(
    type({
      from: LowercaseHexAddressStruct,
      to: LowercaseHexAddressStruct,
      steps: coerce(
        array(
          type({
            step: enums(MIGRATION_STEPS),
            completed: boolean(),
          }),
        ),
        array(type({ step: string(), completed: boolean() })),
        (steps) => steps.filter(({ step }) => isMigrationStep(step)),
      ),
      transfer: MigrationTransferStruct,
      premiumTransfer: MigrationTransferStruct,
    }),
  ),
});

const DerivedIdentitiesResponseStruct = type({
  identities: array(DerivedIdentityStruct),
});

const ADDRESS_MONITORING_RETIREMENT_STATES: readonly AddressMonitoringRetirementState[] =
  ['SCHEDULED', 'RETIRED', 'RESTORED'];

/**
 * Parses the monitoring retirement of an address. CHOMP deployments that
 * predate the field omit it, and a state this client does not know cannot be
 * interpreted, so both parse as `null` rather than failing the whole identity.
 */
const AddressMonitoringRetirementStruct = coerce(
  nullable(
    type({
      state: enums(ADDRESS_MONITORING_RETIREMENT_STATES),
      migratedAt: nullable(string()),
      retiresAt: string(),
      retiredAt: nullable(string()),
      restoredAt: nullable(string()),
    }),
  ),
  unknown(),
  (value) =>
    value === undefined ||
    (isObject(value) &&
      !ADDRESS_MONITORING_RETIREMENT_STATES.includes(
        value.state as AddressMonitoringRetirementState,
      ))
      ? null
      : value,
);

const AddressIdentityResponseStruct = type({
  identity: DerivedIdentityStruct,
  address: type({
    address: LowercaseHexAddressStruct,
    role: enums(['CURRENT', 'PREVIOUS', 'PENDING_SUCCESSOR']),
    predecessor: nullable(LowercaseHexAddressStruct),
    successor: nullable(LowercaseHexAddressStruct),
    retirement: AddressMonitoringRetirementStruct,
  }),
});

const FundsTransferStartStruct = type({
  from: LowercaseHexAddressStruct,
  to: LowercaseHexAddressStruct,
  transfer: MigrationTransferStruct,
  premiumTransfer: MigrationTransferStruct,
});

const AccountUpgradeStatusStruct = enums(['pending', 'upgraded']);

const AuthorizationDataStruct = type({
  r: StrictHexStruct,
  s: StrictHexStruct,
  v: number(),
  yParity: number(),
  address: StrictHexStruct,
  chainId: StrictHexStruct,
  nonce: StrictHexStruct,
});

const CreateUpgradeResponseStruct = type({
  signerAddress: StrictHexStruct,
  address: StrictHexStruct,
  chainId: StrictHexStruct,
  nonce: StrictHexStruct,
  status: AccountUpgradeStatusStruct,
  createdAt: string(),
});

const UpgradeEntryArrayStruct = array(
  type({
    signerAddress: StrictHexStruct,
    chainId: StrictHexStruct,
    nonce: StrictHexStruct,
    authorization: AuthorizationDataStruct,
    status: AccountUpgradeStatusStruct,
    createdAt: string(),
  }),
);

const VerifyDelegationResponseStruct = type({
  valid: boolean(),
  delegationHash: optional(StrictHexStruct),
  errors: optional(array(string())),
});

const SendIntentResponseArrayStruct = array(
  type({
    delegationHash: StrictHexStruct,
    metadata: type({
      allowance: StrictHexStruct,
      tokenSymbol: string(),
      tokenAddress: StrictHexStruct,
      type: enums(CHOMP_INTENT_TYPES),
    }),
    createdAt: string(),
  }),
);

const SendIntentV2ResponseArrayStruct = array(
  type({
    delegationHash: StrictHexStruct,
    intent: type({
      type: enums([...CHOMP_INTENT_TYPES, ...CHOMP_MIGRATION_INTENT_TYPES]),
      data: type({
        allowance: StrictHexStruct,
        tokenSymbol: string(),
        tokenAddress: StrictHexStruct,
        userSignature: optional(StrictHexStruct),
      }),
    }),
    createdAt: string(),
  }),
);

const IntentEntryArrayStruct = array(
  type({
    account: StrictHexStruct,
    delegationHash: StrictHexStruct,
    chainId: StrictHexStruct,
    status: enums(['active', 'revoked']),
    metadata: type({
      allowance: StrictHexStruct,
      tokenAddress: StrictHexStruct,
      tokenSymbol: string(),
      type: string(),
    }),
  }),
);

const CreateWithdrawalResponseStruct = type({
  success: literal(true),
});

const ServiceDetailsProtocolStruct = type({
  supportedTokens: array(
    type({
      tokenAddress: StrictHexStruct,
      tokenDecimals: number(),
    }),
  ),
  adapterAddress: StrictHexStruct,
  intentTypes: coerce(
    array(enums(CHOMP_INTENT_TYPES)),
    array(string()),
    (intentTypes) => intentTypes.filter(isChompIntentType),
  ),
});

const ServiceDetailsResponseStruct = type({
  auth: type({
    message: string(),
  }),
  chains: record(
    StrictHexStruct,
    type({
      autoDepositDelegate: StrictHexStruct,
      vaultMigrationHelperAddress: optional(StrictHexStruct),
      protocol: type({
        vedaProtocol: ServiceDetailsProtocolStruct,
        vedaPremiumProtocol: optional(ServiceDetailsProtocolStruct),
      }),
    }),
  ),
});

// === RETRY POLICY ===

/**
 * Determines whether an error from a CHOMP API call is worth retrying.
 *
 * 4xx responses (e.g. 409 "already exists", 400 validation, 401/403 auth) are
 * caused by the request itself and will not be resolved by re-issuing the same
 * request, so they bypass the retry loop. 429 is treated as transient and
 * retried alongside 5xx server errors. Non-HTTP errors (network/timeout) fall
 * through to the default "retry" behaviour.
 *
 * @param error - The error thrown by the query function.
 * @returns `true` when the error is worth retrying.
 */
function isRetryableError(error: unknown): boolean {
  if (error instanceof HttpError) {
    if (error.httpStatus === 429) {
      return true;
    }
    return error.httpStatus < 400 || error.httpStatus >= 500;
  }
  return true;
}

const DEFAULT_POLICY_OPTIONS: CreateServicePolicyOptions = {
  retryFilterPolicy: handleWhen(isRetryableError),
};

// === SERVICE DEFINITION ===

/**
 * This service is responsible for communicating with the CHOMP API.
 *
 * All requests are authenticated via JWT Bearer tokens obtained from the
 * `AuthenticationController:getBearerToken` messenger action.
 */
export class ChompApiService extends BaseDataService<
  typeof serviceName,
  ChompApiServiceMessenger
> {
  readonly #baseUrl: string;

  /**
   * Constructs a new ChompApiService.
   *
   * @param args - The constructor arguments.
   * @param args.messenger - The messenger suited for this service.
   * @param args.baseUrl - The base URL of the CHOMP API.
   * @param args.queryClientConfig - Configuration for the underlying TanStack
   * Query client.
   * @param args.policyOptions - Options to pass to `createServicePolicy`.
   */
  constructor({
    messenger,
    baseUrl,
    queryClientConfig = {},
    policyOptions = {},
  }: {
    messenger: ChompApiServiceMessenger;
    baseUrl: string;
    queryClientConfig?: QueryClientConfig;
    policyOptions?: CreateServicePolicyOptions;
  }) {
    super({
      name: serviceName,
      messenger,
      queryClientConfig,
      policyOptions: { ...DEFAULT_POLICY_OPTIONS, ...policyOptions },
    });

    this.#baseUrl = baseUrl;

    this.messenger.registerMethodActionHandlers(
      this,
      MESSENGER_EXPOSED_METHODS,
    );
  }

  /**
   * Builds the standard headers for a CHOMP API request authenticated with
   * the given bearer token.
   *
   * @param token - The bearer token to authenticate with.
   * @returns Headers including Authorization and Content-Type.
   */
  #headersForToken(token: string): Record<string, string> {
    return {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };
  }

  /**
   * Fetches the bearer token along with a SHA-256 digest of it, for query
   * keys of profile-scoped requests. The digest, not the token, goes in the
   * key because query keys leave the service via the `cacheUpdated`
   * messenger events.
   *
   * @returns The bearer token and its digest.
   */
  async #getProfileScopedToken(): Promise<{
    token: string;
    profileKey: Hex;
  }> {
    const token = await this.messenger.call(
      'AuthenticationController:getBearerToken',
    );
    return {
      token,
      profileKey: bytesToHex(await sha256(stringToBytes(token))),
    };
  }

  /**
   * Builds the standard headers for an authenticated CHOMP API request.
   *
   * @returns Headers including Authorization and Content-Type.
   */
  async #authHeaders(): Promise<Record<string, string>> {
    const token = await this.messenger.call(
      'AuthenticationController:getBearerToken',
    );
    return this.#headersForToken(token);
  }

  /**
   * Requests a single-use challenge for associating an address through the v2
   * flow. Sign the returned `message` exactly as received, using
   * `personal_sign` with the address being associated, then submit it with
   * {@link ChompApiService.associateAddressV2} before `expiresAt`. Requesting
   * a new challenge for the same address replaces the previous one.
   *
   * POST /v2/auth/address/challenge
   *
   * Each call issues a new challenge, so the result is never cached.
   *
   * @param params - The address to associate and the association purpose.
   * `ASSOCIATE_SUCCESSOR` also requires the predecessor address.
   * @returns The challenge ID, the message to sign, and when it expires.
   */
  async createAddressChallenge(
    params: CreateAddressChallengeParams,
  ): Promise<CreateAddressChallengeResponse> {
    const jsonResponse = await this.fetchQuery({
      queryKey: [`${this.name}:createAddressChallenge`, params],
      staleTime: 0,
      gcTime: 0,
      queryFn: async () => {
        const headers = await this.#authHeaders();
        const response = await fetch(
          new URL('/v2/auth/address/challenge', this.#baseUrl),
          {
            method: 'POST',
            headers,
            body: JSON.stringify(params),
          },
        );

        if (!response.ok) {
          throw await createChompApiError(
            response,
            `POST /v2/auth/address/challenge failed with status '${response.status}'`,
          );
        }

        return response.json();
      },
    });

    return create(jsonResponse, CreateAddressChallengeResponseStruct);
  }

  /**
   * Associates an address with a CHOMP profile by submitting the signature of
   * a challenge from {@link ChompApiService.createAddressChallenge}. The
   * address, purpose and predecessor come from the challenge. For
   * `ASSOCIATE_SUCCESSOR`, the association and the link to the predecessor
   * are written atomically.
   *
   * POST /v2/auth/address
   *
   * @param params - The challenge ID and its signature.
   * @returns The profile association result: `status: 'created'` when the
   * association or link was written, `status: 'active'` when the address was
   * already associated with the authenticated profile. Throws on 400
   * `CHALLENGE_INVALID_OR_EXPIRED` (request a new challenge), on 409 when the
   * address is associated with a different profile, and on link validation
   * errors.
   */
  async associateAddressV2(
    params: AssociateAddressV2Params,
  ): Promise<AssociateAddressResponse> {
    const jsonResponse = await this.fetchQuery({
      queryKey: [`${this.name}:associateAddressV2`, params],
      staleTime: 0,
      gcTime: 0,
      queryFn: async () => {
        const headers = await this.#authHeaders();
        const response = await fetch(
          new URL('/v2/auth/address', this.#baseUrl),
          {
            method: 'POST',
            headers,
            body: JSON.stringify(params),
          },
        );

        if (!response.ok) {
          throw await createChompApiError(
            response,
            `POST /v2/auth/address failed with status '${response.status}'`,
          );
        }

        return response.json();
      },
    });

    return create(jsonResponse, AssociateAddressResponseStruct);
  }

  /**
   * Removes an address association from the authenticated profile.
   * When called with an addresses that is linked as successors it will only succeed
   * if the chomp migration has not yet created a funds-transfer request. Otherwise
   * CHOMP will reject the request with `LINK_COMPLETE`
   *
   * DELETE /v1/auth/address
   *
   * Executed as a mutation so it is never retried: a retry after a lost
   * response would hit an already-removed address and fail with a 404.
   *
   * @param address - The address to disassociate.
   */
  async disassociateAddress(address: Hex): Promise<void> {
    await this.executeMutation({
      mutationKey: [`${this.name}:disassociateAddress`],
      mutationFn: async () => {
        const headers = await this.#authHeaders();
        const response = await fetch(
          new URL('/v1/auth/address', this.#baseUrl),
          {
            method: 'DELETE',
            headers,
            body: JSON.stringify({ address }),
          },
        );

        if (!response.ok) {
          throw await createChompApiError(
            response,
            `DELETE /v1/auth/address failed with status '${response.status}'`,
          );
        }

        return null;
      },
    });
  }

  /**
   * Fetches the addresses associated with the authenticated profile.
   *
   * GET /v1/auth/address
   *
   * The result is scoped to the authenticated profile and consumers use it
   * to decide whether an association already exists, so it is always fetched
   * fresh (`staleTime: 0`) and evicted as soon as the call settles
   * (`gcTime: 0`). The query key carries a SHA-256 digest of the bearer
   * token — the same token the request is made with — so concurrent calls
   * only share an in-flight request when they are for the same profile. The
   * digest, not the token, is used because query keys leave the service via
   * the `cacheUpdated` messenger events.
   *
   * @returns The active address associations; empty array if none exist.
   * Addresses are lowercased.
   */
  async getAssociatedAddresses(): Promise<ProfileAddressEntry[]> {
    const { token, profileKey } = await this.#getProfileScopedToken();

    const jsonResponse = await this.fetchQuery({
      queryKey: [`${this.name}:getAssociatedAddresses`, profileKey],
      staleTime: 0,
      gcTime: 0,
      queryFn: async () => {
        const response = await fetch(
          new URL('/v1/auth/address', this.#baseUrl),
          { headers: this.#headersForToken(token) },
        );

        if (!response.ok) {
          throw await createChompApiError(
            response,
            `GET /v1/auth/address failed with status '${response.status}'`,
          );
        }

        return response.json();
      },
    });

    return create(jsonResponse, ProfileAddressEntryArrayStruct);
  }

  /**
   * Creates an account upgrade request.
   *
   * POST /v1/account-upgrade
   *
   * @param params - The upgrade params containing signature components and
   * chain details.
   * @returns The upgrade result.
   */
  async createUpgrade(
    params: CreateUpgradeParams,
  ): Promise<CreateUpgradeResponse> {
    const jsonResponse = await this.fetchQuery({
      queryKey: [`${this.name}:createUpgrade`, params],
      staleTime: 0,
      queryFn: async () => {
        const headers = await this.#authHeaders();
        const response = await fetch(
          new URL('/v1/account-upgrade', this.#baseUrl),
          {
            method: 'POST',
            headers,
            body: JSON.stringify(params),
          },
        );

        if (!response.ok) {
          throw await createChompApiError(
            response,
            `POST /v1/account-upgrade failed with status '${response.status}'`,
          );
        }

        return response.json();
      },
    });

    return create(jsonResponse, CreateUpgradeResponseStruct);
  }

  /**
   * Fetches all EIP-7702 upgrade authorizations for a given address (one per
   * chain).
   *
   * GET /v1/account-upgrade/:address
   *
   * @param address - The address to look up.
   * @returns The upgrade entries; empty array if none exist.
   */
  async getUpgrades(address: Hex): Promise<UpgradeEntry[]> {
    const jsonResponse = await this.fetchQuery({
      queryKey: [`${this.name}:getUpgrades`, address],
      queryFn: async () => {
        const headers = await this.#authHeaders();
        const response = await fetch(
          new URL(`/v1/account-upgrade/${address}`, this.#baseUrl),
          { headers },
        );

        if (!response.ok) {
          throw await createChompApiError(
            response,
            `Get upgrades request failed with status '${response.status}'`,
          );
        }

        return response.json();
      },
    });

    return create(jsonResponse, UpgradeEntryArrayStruct);
  }

  /**
   * Verifies a delegation signature.
   *
   * POST /v1/intent/verify-delegation
   *
   * @param params - The delegation verification params.
   * @returns The verification result including validity and optional errors.
   */
  async verifyDelegation(
    params: VerifyDelegationParams,
  ): Promise<VerifyDelegationResponse> {
    const jsonResponse = await this.fetchQuery({
      queryKey: [`${this.name}:verifyDelegation`, params],
      staleTime: 0,
      queryFn: async () => {
        const headers = await this.#authHeaders();
        const response = await fetch(
          new URL('/v1/intent/verify-delegation', this.#baseUrl),
          {
            method: 'POST',
            headers,
            body: JSON.stringify(params),
          },
        );

        if (!response.ok) {
          throw await createChompApiError(
            response,
            `POST /v1/intent/verify-delegation failed with status '${response.status}'`,
          );
        }

        return response.json();
      },
    });

    return create(jsonResponse, VerifyDelegationResponseStruct);
  }

  /**
   * Submits one or more intents to the CHOMP API.
   *
   * POST /v1/intent
   *
   * @param intents - The array of intents to submit.
   * @returns The array of intent responses.
   */
  async createIntents(
    intents: SendIntentParams[],
  ): Promise<SendIntentResponse[]> {
    const jsonResponse = await this.fetchQuery({
      queryKey: [`${this.name}:createIntents`, intents],
      staleTime: 0,
      queryFn: async () => {
        const headers = await this.#authHeaders();
        const response = await fetch(new URL('/v1/intent', this.#baseUrl), {
          method: 'POST',
          headers,
          body: JSON.stringify(intents),
        });

        if (!response.ok) {
          throw await createChompApiError(
            response,
            `POST /v1/intent failed with status '${response.status}'`,
          );
        }

        return response.json();
      },
    });

    return create(jsonResponse, SendIntentResponseArrayStruct);
  }

  /**
   * Submits one or more intents to the CHOMP API, including the Money Account
   * migration intents that `POST /v1/intent` rejects.
   *
   * POST /v2/intent
   *
   * CHOMP accepts at most 10 intents per request. Their delegations must
   * already be saved to the authenticated user storage.
   *
   * @param intents - The array of intents to submit.
   * @returns The array of intent responses.
   */
  async createIntentsV2(
    intents: SendIntentV2Params[],
  ): Promise<SendIntentV2Response[]> {
    const jsonResponse = await this.fetchQuery({
      queryKey: [`${this.name}:createIntentsV2`, intents],
      staleTime: 0,
      queryFn: async () => {
        const headers = await this.#authHeaders();
        const response = await fetch(new URL('/v2/intent', this.#baseUrl), {
          method: 'POST',
          headers,
          body: JSON.stringify(intents),
        });

        if (!response.ok) {
          throw await createChompApiError(
            response,
            `POST /v2/intent failed with status '${response.status}'`,
          );
        }

        return response.json();
      },
    });

    return create(jsonResponse, SendIntentV2ResponseArrayStruct);
  }

  /**
   * Fetches intents associated with a given address.
   *
   * GET /v1/intent/account/:address
   *
   * Callers use the result to decide whether an intent already exists, so it
   * is always fetched fresh (`staleTime: 0`).
   *
   * @param address - The address to look up intents for.
   * @returns The array of intents for the address, omitting any with an
   * intent type this service does not recognise.
   */
  async getIntentsByAddress(address: Hex): Promise<IntentEntry[]> {
    const jsonResponse = await this.fetchQuery({
      queryKey: [`${this.name}:getIntentsByAddress`, address],
      staleTime: 0,
      queryFn: async () => {
        const headers = await this.#authHeaders();
        const response = await fetch(
          new URL(`/v1/intent/account/${address}`, this.#baseUrl),
          { headers },
        );

        if (!response.ok) {
          throw await createChompApiError(
            response,
            `Get intents request failed with status '${response.status}'`,
          );
        }

        return response.json();
      },
    });

    return create(jsonResponse, IntentEntryArrayStruct).filter(
      (intent): intent is IntentEntry =>
        isChompIntentType(intent.metadata.type),
    );
  }

  /**
   * Creates a withdrawal for card spend flows.
   *
   * POST /v1/withdrawal
   *
   * @param params - The withdrawal params containing chainId, amount
   * (decimal or hex string), and account address.
   * @returns The withdrawal result.
   */
  async createWithdrawal(
    params: CreateWithdrawalParams,
  ): Promise<CreateWithdrawalResponse> {
    const jsonResponse = await this.fetchQuery({
      queryKey: [`${this.name}:createWithdrawal`, params],
      staleTime: 0,
      queryFn: async () => {
        const headers = await this.#authHeaders();
        const response = await fetch(new URL('/v1/withdrawal', this.#baseUrl), {
          method: 'POST',
          headers,
          body: JSON.stringify(params),
        });

        if (!response.ok) {
          throw await createChompApiError(
            response,
            `POST /v1/withdrawal failed with status '${response.status}'`,
          );
        }

        return response.json();
      },
    });

    return create(jsonResponse, CreateWithdrawalResponseStruct);
  }

  /**
   * Retrieves service details including delegation redeemer addresses and DeFi
   * contract details for signing delegations for auto-deposit functionality.
   *
   * GET /v1/chomp
   *
   * @param chainIds - Array of chain IDs (0x-prefixed hex strings) to retrieve
   * details for.
   * @returns The service details for the requested chains.
   */
  async getServiceDetails(chainIds: Hex[]): Promise<ServiceDetailsResponse> {
    const jsonResponse = await this.fetchQuery({
      queryKey: [`${this.name}:getServiceDetails`, chainIds],
      queryFn: async () => {
        const headers = await this.#authHeaders();
        const url = new URL('/v1/chomp', this.#baseUrl);
        url.searchParams.set('chainId', chainIds.join(','));
        const response = await fetch(url, { headers });

        if (!response.ok) {
          throw await createChompApiError(
            response,
            `GET /v1/chomp failed with status '${response.status}'`,
          );
        }

        return response.json();
      },
    });

    return create(jsonResponse, ServiceDetailsResponseStruct);
  }

  /**
   * Fetches the Money Account identities of the authenticated profile, including
   * status and migration steps information. Calling this will start migrations.
   *
   * GET /v1/money-account/identities
   *
   * Profile-scoped and used to drive migrations, so it is always fetched
   * fresh and keyed by a digest of the bearer token, like
   * {@link ChompApiService.getAssociatedAddresses}.
   *
   * @returns The identities; empty when the profile has no Money Account.
   * Addresses are lowercased.
   */
  async getDerivedIdentities(): Promise<DerivedIdentitiesResponse> {
    const { token, profileKey } = await this.#getProfileScopedToken();

    const jsonResponse = await this.fetchQuery({
      queryKey: [`${this.name}:getDerivedIdentities`, profileKey],
      staleTime: 0,
      gcTime: 0,
      queryFn: async () => {
        const response = await fetch(
          new URL('/v1/money-account/identities', this.#baseUrl),
          { headers: this.#headersForToken(token) },
        );

        if (!response.ok) {
          throw await createChompApiError(
            response,
            `GET /v1/money-account/identities failed with status '${response.status}'`,
          );
        }

        return response.json();
      },
    });

    return create(jsonResponse, DerivedIdentitiesResponseStruct);
  }

  /**
   * Fetches the identity containing an address, along with where the address
   * sits in it.
   *
   * GET /v1/money-account/identities/address/:address
   *
   * Always fetched fresh and keyed by a digest of the bearer token.
   *
   * @param address - The address to look up.
   * @returns The identity and address details, or `null` when CHOMP responds
   * with `ADDRESS_NOT_ASSOCIATED`
   *
   * Addresses are lowercased.
   */
  async getDerivedIdentityByAddress(
    address: Hex,
  ): Promise<AddressIdentityResponse | null> {
    const { token, profileKey } = await this.#getProfileScopedToken();

    const jsonResponse = await this.fetchQuery({
      queryKey: [
        `${this.name}:getDerivedIdentityByAddress`,
        profileKey,
        address,
      ],
      staleTime: 0,
      gcTime: 0,
      queryFn: async () => {
        const response = await fetch(
          new URL(
            `/v1/money-account/identities/address/${address}`,
            this.#baseUrl,
          ),
          { headers: this.#headersForToken(token) },
        );

        if (!response.ok) {
          const error = await createChompApiError(
            response,
            `GET /v1/money-account/identities/address/${address} failed with status '${response.status}'`,
          );
          if (error.code === 'ADDRESS_NOT_ASSOCIATED') {
            return null;
          }
          throw error;
        }

        return response.json();
      },
    });

    return jsonResponse === null
      ? null
      : create(jsonResponse, AddressIdentityResponseStruct);
  }

  /**
   * Starts moving the funds of a migrating Money Account to its successor.
   *
   * POST /v1/money-account/identities/address/:address/funds-transfer
   *
   * CHOMP starts the transfer for the predecessor of the migrating identity
   * that contains `address`, once every other migration step is complete,
   * and rejects the request with `MIGRATION_STEPS_INCOMPLETE` otherwise. Once
   * the transfer exists, the migration can no longer be cancelled. Repeating
   * the request returns the existing transfer requests, so it is retried like
   * a read.
   *
   * @param address - Any address of the migrating identity.
   * @returns The funds-transfer requests. Addresses are lowercased.
   */
  async startFundsTransfer(address: Hex): Promise<FundsTransferStart> {
    const { token, profileKey } = await this.#getProfileScopedToken();
    const path = `/v1/money-account/identities/address/${address}/funds-transfer`;

    const jsonResponse = await this.fetchQuery({
      queryKey: [`${this.name}:startFundsTransfer`, profileKey, address],
      staleTime: 0,
      gcTime: 0,
      queryFn: async () => {
        const response = await fetch(new URL(path, this.#baseUrl), {
          method: 'POST',
          headers: this.#headersForToken(token),
          body: JSON.stringify({}),
        });

        if (!response.ok) {
          throw await createChompApiError(
            response,
            `POST ${path} failed with status '${response.status}'`,
          );
        }

        return response.json();
      },
    });

    return create(jsonResponse, FundsTransferStartStruct);
  }
}
