import type { Hex } from '@metamask/byte-utils';

// === COMMON TYPES ===

/**
 * The CHOMP intent metadata `type` discriminator, covering the base vault
 * (`cash-deposit`, `cash-withdrawal`), the premium vault
 * (`cash-deposit-premium`, `cash-withdrawal-premium`), and the recurring
 * subscription payment (`cash-subscription`).
 */
export type ChompIntentType =
  | 'cash-deposit'
  | 'cash-withdrawal'
  | 'cash-deposit-premium'
  | 'cash-withdrawal-premium'
  | 'cash-subscription';

/**
 * The CHOMP intent types that complete the Money Account migration steps
 * signed by the predecessor address. They can only be created through
 * `POST /v2/intent`.
 *
 * - `cash-migration-root`: root delegation from the predecessor to the
 * successor.
 * - `cash-migration-transfer`: open delegation that lets any redeemer
 * transfer one token (mUSD or vmUSD) from the predecessor only to the
 * successor.
 * - `cash-migration-premium-transfer`: delegation from the predecessor to
 * CHOMP that moves the pvmUSD balance to the successor. Premium only.
 */
export type ChompMigrationIntentType =
  | 'cash-migration-root'
  | 'cash-migration-transfer'
  | 'cash-migration-premium-transfer';

export type DelegationCaveat = {
  enforcer: Hex;
  terms: Hex;
  args: Hex;
};

export type SignedDelegation = {
  delegate: Hex;
  delegator: Hex;
  authority: Hex;
  caveats: DelegationCaveat[];
  salt: Hex;
  signature: Hex;
};

// === PARAMS TYPES ===

/**
 * Why an address is being associated through the v2 flow. `ASSOCIATE` creates
 * a normal association, while `ASSOCIATE_SUCCESSOR` also links the address to
 * its predecessor as the next address in the Money Account identity chain.
 */
export type AssociationPurpose = 'ASSOCIATE' | 'ASSOCIATE_SUCCESSOR';

export type CreateAddressChallengeParams =
  | {
      address: Hex;
      purpose: 'ASSOCIATE';
    }
  | {
      address: Hex;
      purpose: 'ASSOCIATE_SUCCESSOR';
      /**
       * The current address of the Money Account that `address` succeeds.
       * Must be set before any intents exist on `address`.
       */
      predecessorAddress: Hex;
    };

export type AssociateAddressV2Params = {
  challengeId: string;
  /**
   * The `personal_sign` signature of the challenge `message`, signed exactly
   * as returned by CHOMP with the address being associated.
   */
  signature: Hex;
};

export type CreateUpgradeParams = {
  r: Hex;
  s: Hex;
  v: number;
  yParity: number;
  address: Hex;
  chainId: string;
  nonce: string;
};

export type VerifyDelegationParams = {
  signedDelegation: SignedDelegation;
  chainId: Hex;
};

export type IntentMetadataParams = {
  allowance: Hex;
  tokenSymbol: string;
  tokenAddress: Hex;
  type: ChompIntentType;
};

export type SendIntentParams = {
  account: Hex;
  delegationHash: Hex;
  chainId: Hex;
  metadata: IntentMetadataParams;
};

export type IntentDataParams = {
  allowance: Hex;
  tokenSymbol: string;
  tokenAddress: Hex;
};

export type SendIntentV2Params = {
  account: Hex;
  delegationHash: Hex;
  chainId: Hex;
  intent:
    | {
        type:
          | ChompIntentType
          | Exclude<
              ChompMigrationIntentType,
              'cash-migration-premium-transfer'
            >;
        data: IntentDataParams;
      }
    | {
        type: 'cash-migration-premium-transfer';
        data: IntentDataParams & {
          /**
           * The predecessor's `personal_sign` signature of the raw digest
           * `keccak256(abi.encode(vaultMigrationHelper, chainId, predecessor,
           * successor, delegationHash))`, which binds the successor as the
           * destination of this delegation.
           */
          userSignature: Hex;
        };
      };
};

export type CreateWithdrawalParams = {
  chainId: Hex;
  /** Decimal integer or 0x-prefixed hex string representing the amount. */
  amount: string;
  account: Hex;
};

// === RESPONSE TYPES ===

/**
 * Returned by POST /v2/auth/address.
 *
 * `profileId` is only included when the address was newly associated
 * (`status: 'created'`). When the address was already associated with the
 * authenticated profile (`status: 'active'`), only `address` is returned.
 * An address associated with a different profile responds with 409, which is
 * surfaced as an error.
 */
export type AssociateAddressResponse = {
  profileId?: string;
  address: Hex;
  status: 'active' | 'created';
};

/**
 * Returned by POST /v2/auth/address/challenge.
 */
export type CreateAddressChallengeResponse = {
  challengeId: string;
  /**
   * The EIP-4361 (Sign-In with Ethereum) message to sign, bound to the
   * profile, chain, purpose, address and predecessor.
   */
  message: string;
  /**
   * When the challenge expires, as an ISO 8601 timestamp.
   */
  expiresAt: string;
};

/**
 * One entry returned by GET /v1/auth/address. The endpoint returns an array
 * of these — the active address associations of the authenticated profile
 * (the API filters out soft-deleted associations, so `status` is always
 * `'active'`). Addresses are lowercased.
 */
export type ProfileAddressEntry = {
  profileId: string;
  address: Hex;
  status: 'active';
};

export type AccountUpgradeStatus = 'pending' | 'upgraded';

export type AuthorizationData = {
  r: Hex;
  s: Hex;
  v: number;
  yParity: number;
  address: Hex;
  chainId: Hex;
  nonce: Hex;
};

/**
 * Returned by POST /v1/account-upgrade.
 */
export type CreateUpgradeResponse = {
  signerAddress: Hex;
  address: Hex;
  chainId: Hex;
  nonce: Hex;
  status: AccountUpgradeStatus;
  createdAt: string;
};

/**
 * One entry returned by GET /v1/account-upgrade/:address. The endpoint returns
 * an array of these (one per chain).
 */
export type UpgradeEntry = {
  signerAddress: Hex;
  chainId: Hex;
  nonce: Hex;
  authorization: AuthorizationData;
  status: AccountUpgradeStatus;
  createdAt: string;
};

export type VerifyDelegationResponse = {
  valid: boolean;
  delegationHash?: Hex;
  errors?: string[];
};

export type IntentMetadataResponse = {
  allowance: Hex;
  tokenSymbol: string;
  tokenAddress: Hex;
  type: ChompIntentType;
};

export type SendIntentResponse = {
  delegationHash: Hex;
  metadata: IntentMetadataResponse;
  createdAt: string;
};

export type SendIntentV2Response = {
  delegationHash: Hex;
  intent: {
    type: ChompIntentType | ChompMigrationIntentType;
    data: IntentDataParams & {
      /** Only returned for `cash-migration-premium-transfer` intents. */
      userSignature?: Hex;
    };
  };
  createdAt: string;
};

/**
 * The shape returned by GET /v1/intent/account/:address for each intent.
 */
export type IntentEntry = {
  account: Hex;
  delegationHash: Hex;
  chainId: Hex;
  status: 'active' | 'revoked';
  metadata: {
    allowance: Hex;
    tokenAddress: Hex;
    tokenSymbol: string;
    type: ChompIntentType;
  };
};

export type CreateWithdrawalResponse = {
  success: true;
};

// === DERIVED IDENTITY TYPES ===

/**
 * A step that must be completed before a migration link counts as complete.
 * `SUCCESSOR_PREMIUM_DEPOSIT_INTENT`, `SUCCESSOR_PREMIUM_WITHDRAWAL_INTENT`,
 * `SUCCESSOR_SUBSCRIPTION_INTENT` and `TRANSFER_INTENT_PVMUSD` are only
 * required for a premium link. The standard deposit and withdrawal intents
 * of the successor are required for every link.
 */
export type MigrationStep =
  | 'SUCCESSOR_STANDARD_DEPOSIT_INTENT'
  | 'SUCCESSOR_STANDARD_WITHDRAWAL_INTENT'
  | 'SUCCESSOR_PREMIUM_DEPOSIT_INTENT'
  | 'SUCCESSOR_PREMIUM_WITHDRAWAL_INTENT'
  | 'SUCCESSOR_SUBSCRIPTION_INTENT'
  | 'SUCCESSOR_MONITORED'
  | 'ROOT_DELEGATION'
  | 'TRANSFER_INTENT_MUSD'
  | 'TRANSFER_INTENT_VMUSD'
  | 'TRANSFER_INTENT_PVMUSD'
  | 'FUNDS_TRANSFERRED';

/**
 * The settlement status of a Money Account identity chain. `NONE` is never
 * returned as an entry: a profile with no Money Account has no identities.
 */
export type DerivedIdentityStatus = 'NONE' | 'MIGRATING' | 'DONE';

export type MigrationStepState = {
  step: MigrationStep;
  completed: boolean;
};

/**
 * A funds-transfer execution request that CHOMP creates once every other
 * migration step is complete.
 */
export type MigrationTransfer = {
  requestId: string;
  status: string;
};

/**
 * The latest link of an identity chain while it is migrating.
 */
export type DerivedIdentityMigration = {
  from: Hex;
  to: Hex;
  /** The steps required for the link's tier, in canonical order. */
  steps: MigrationStepState[];
  transfer: MigrationTransfer | null;
  /** Stays `null` for a standard link, which never needs one. */
  premiumTransfer: MigrationTransfer | null;
};

/**
 * One Money Account over time: a chain of addresses joined by links.
 * Addresses are lowercased.
 */
export type DerivedIdentity = {
  /** The tip of the chain. Stays on the old address while migrating. */
  currentAddress: Hex;
  /** Earlier addresses, from the immediate predecessor backwards. */
  previousAddresses: Hex[];
  status: DerivedIdentityStatus;
  migration: DerivedIdentityMigration | null;
};

/**
 * Returned by GET /v1/money-account/identities.
 */
export type DerivedIdentitiesResponse = {
  identities: DerivedIdentity[];
};

export type DerivedIdentityAddressRole =
  | 'CURRENT'
  | 'PREVIOUS'
  | 'PENDING_SUCCESSOR';

/**
 * Where monitoring of a migrated predecessor stands:
 *
 * - `SCHEDULED`: the address is still monitored until `retiresAt`, so funds
 * that arrive before then are still moved to the current address.
 * - `RETIRED`: monitoring stopped at `retiredAt`, so funds that arrive later
 * are not moved.
 * - `RESTORED`: an admin restored monitoring, so `retiresAt` is no longer a
 * countdown.
 */
export type AddressMonitoringRetirementState =
  | 'SCHEDULED'
  | 'RETIRED'
  | 'RESTORED';

/**
 * The monitoring retention of a migrated predecessor. Each address in a chain
 * has its own. Timestamps are ISO-8601.
 */
export type AddressMonitoringRetirement = {
  state: AddressMonitoringRetirementState;
  /** When the migration away from this address completed. */
  migratedAt: string | null;
  /** When monitoring of this address is due to be retired. */
  retiresAt: string;
  retiredAt: string | null;
  restoredAt: string | null;
};

/**
 * Returned by GET /v1/money-account/identities/address/:address. Addresses
 * are lowercased.
 */
export type AddressIdentityResponse = {
  identity: DerivedIdentity;
  address: {
    address: Hex;
    role: DerivedIdentityAddressRole;
    predecessor: Hex | null;
    successor: Hex | null;
    /**
     * Set only for a predecessor (role `PREVIOUS`) once CHOMP has scheduled
     * the retirement of its monitoring; `null` otherwise.
     */
    retirement: AddressMonitoringRetirement | null;
  };
};

/**
 * Returned by POST /v1/money-account/identities/address/:address/funds-transfer.
 * Addresses are lowercased.
 */
export type FundsTransferStart = {
  from: Hex;
  to: Hex;
  transfer: MigrationTransfer | null;
  /** Stays `null` for a standard link, and until CHOMP creates it. */
  premiumTransfer: MigrationTransfer | null;
};

// === SERVICE DETAILS TYPES ===

export type ServiceDetailsSupportedToken = {
  tokenAddress: Hex;
  tokenDecimals: number;
};

export type ServiceDetailsProtocol = {
  supportedTokens: ServiceDetailsSupportedToken[];
  adapterAddress: Hex;
  intentTypes: ChompIntentType[];
};

export type ServiceDetailsChain = {
  autoDepositDelegate: Hex;
  /**
   * The VaultMigrationHelper contract, which redeems the premium migration
   * transfer delegation. Not yet served on every environment.
   */
  vaultMigrationHelperAddress?: Hex;
  protocol: {
    vedaProtocol: ServiceDetailsProtocol;
    vedaPremiumProtocol?: ServiceDetailsProtocol;
  };
};

export type ServiceDetailsResponse = {
  auth: {
    message: string;
  };
  chains: Record<Hex, ServiceDetailsChain>;
};
