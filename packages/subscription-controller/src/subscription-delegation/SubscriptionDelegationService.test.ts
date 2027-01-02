import type { AuthenticatedUserStorageService } from '@metamask/authenticated-user-storage';
import type { ControllerStateChangedEvent } from '@metamask/base-controller';
import type { Hex } from '@metamask/byte-utils';
import type {
  DataServiceCacheUpdatedEvent,
  DataServiceCacheUpdatedPayload,
} from '@metamask/base-data-service';
import type {
  ChompApiService,
  VerifyDelegationParams,
  VerifyDelegationResponse,
} from '@metamask/chomp-api-service';
import type { DelegationController } from '@metamask/delegation-controller';
import {
  createAllowedCalldataTerms,
  createERC20TokenPeriodTransferTerms,
  decodeAllowedCalldataTerms,
  decodeERC20TokenPeriodTransferTerms,
  hashDelegation,
  ROOT_AUTHORITY,
} from '@metamask/delegation-core';
import { DELEGATOR_CONTRACTS } from '@metamask/delegation-deployments';
import type { KeyringControllerUnlockEvent } from '@metamask/keyring-controller';
import { Messenger, MOCK_ANY_NAMESPACE } from '@metamask/messenger';
import type { MockAnyNamespace } from '@metamask/messenger';
import type { AuthenticationController } from '@metamask/profile-sync-controller';
import {
  TransactionStatus,
  TransactionType,
} from '@metamask/transaction-controller';
import type {
  TransactionControllerTransactionConfirmedEvent,
  TransactionMeta,
} from '@metamask/transaction-controller';
import type { Mock } from 'vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  SubscriptionControllerErrorMessage,
  SubscriptionDelegationServiceErrorMessage,
} from '../constants.js';
import { isSubscriptionChargeRetryable } from '../selectors.js';
import type {
  SubscriptionController,
  SubscriptionControllerState,
} from '../SubscriptionController.js';
import {
  CANCEL_TYPES,
  CRYPTO_AUTH_METHODS,
  CRYPTO_PAYMENT_ERRORS,
  CRYPTO_PAYMENT_METHOD_ERRORS,
  INVOICE_PAYMENT_STATUSES,
  PAYMENT_TYPES,
  PRODUCT_TYPES,
  RECURRING_INTERVALS,
  SUBSCRIPTION_STATUSES,
} from '../types.js';
import type {
  CryptoPaymentMethodError,
  PricingCryptoPaymentMethod,
  PricingResponse,
  ProductType,
  Subscription,
  SubscriptionInvoice,
  SubscriptionStatus,
} from '../types.js';
import { calculatePeriodAmount, getPeriodDuration } from './amount.js';
import {
  encodeTransferToCalldataPrefix,
  TRANSFER_CALLDATA_PREFIX_START_INDEX,
} from './caveats.js';
import {
  SubscriptionDelegationService,
  serviceName,
} from './SubscriptionDelegationService.js';
import type { SubscriptionDelegationServiceMessenger } from './SubscriptionDelegationService.js';
import type {
  PrepareSubscriptionDelegationRequest,
  StartSubscriptionWithDelegationRequest,
} from './types.js';
import { CASH_SUBSCRIPTION_DELEGATION_TYPE } from './types.js';

const TOKEN = '0x3333333333333333333333333333333333333333' as Hex;
const DELEGATE = '0x4444444444444444444444444444444444444444' as Hex;
const PAYER = '0x5555555555555555555555555555555555555555' as Hex;
const TREASURY = '0x8888888888888888888888888888888888888888' as Hex;
const CHAIN_ID = '0x1' as Hex;
const TOKEN_DECIMALS = 18;
const SIGNATURE: Hex = `0x${'ab'.repeat(65)}`;
const {
  ERC20PeriodTransferEnforcer: PERIOD,
  AllowedCalldataEnforcer: ALLOWED_CALLDATA,
} = DELEGATOR_CONTRACTS['1.3.0'][1];

const MONEY_ACCOUNT_VAULT_CONFIG = {
  chainId: CHAIN_ID,
  boringVault: '0x1111111111111111111111111111111111111111',
  tellerAddress: '0x2222222222222222222222222222222222222222',
  accountantAddress: '0x6666666666666666666666666666666666666666',
  lensAddress: '0x7777777777777777777777777777777777777777',
};

const REMOTE_FEATURE_FLAGS: Record<string, unknown> = {
  moneyAccountVaultConfig: MONEY_ACCOUNT_VAULT_CONFIG,
};

const PRICE = {
  interval: RECURRING_INTERVALS.month,
  unitAmount: 1000,
  unitDecimals: 2,
  currency: 'usd' as const,
  trialPeriodDays: 14,
  minBillingCycles: 12,
  minBillingCyclesForBalance: 3,
};

const PRICING_DELEGATION_PAYMENT_METHOD: PricingCryptoPaymentMethod = {
  type: PAYMENT_TYPES.byCrypto,
  cryptoAuthMethod: CRYPTO_AUTH_METHODS.DELEGATION,
  products: [PRODUCT_TYPES.MONEY_ACCOUNT_PLUS],
  chains: [
    {
      chainId: CHAIN_ID,
      paymentAddress: TREASURY,
      delegateAddress: DELEGATE,
      tokens: [
        {
          address: TOKEN,
          symbol: 'pvmUSD',
          decimals: TOKEN_DECIMALS,
        },
      ],
    },
  ],
};

const PRICING: PricingResponse = {
  products: [
    {
      name: PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
      prices: [PRICE],
    },
  ],
  paymentMethods: [PRICING_DELEGATION_PAYMENT_METHOD],
};

const REQUEST: PrepareSubscriptionDelegationRequest = {
  product: PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
  recurringInterval: RECURRING_INTERVALS.month,
  payerAddress: PAYER,
  isTrialRequested: false,
};

const START_REQUEST: StartSubscriptionWithDelegationRequest = {
  product: PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
  recurringInterval: RECURRING_INTERVALS.month,
  payerAddress: PAYER,
  chainId: CHAIN_ID,
};

function buildSubscription(
  status: SubscriptionStatus,
  product: ProductType = PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
): Subscription {
  return {
    id: 'sub_123',
    products: [
      {
        name: product,
        currency: 'usd',
        unitAmount: PRICE.unitAmount,
        unitDecimals: PRICE.unitDecimals,
      },
    ],
    currentPeriodStart: '2024-01-01T00:00:00Z',
    currentPeriodEnd: '2024-02-01T00:00:00Z',
    status,
    interval: RECURRING_INTERVALS.month,
    paymentMethod: {
      type: PAYMENT_TYPES.byCrypto,
      crypto: {
        payerAddress: PAYER,
        chainId: CHAIN_ID,
        tokenSymbol: 'pvmUSD',
      },
    },
    cancelType: CANCEL_TYPES.ALLOWED_IMMEDIATE,
    isEligibleForSupport: false,
  };
}

const BALANCE_FAILED_INVOICE: SubscriptionInvoice = {
  id: 'in_123',
  status: INVOICE_PAYMENT_STATUSES.FAILED,
  errorCode: CRYPTO_PAYMENT_ERRORS.INSUFFICIENT_BALANCE,
};

function buildStuckSubscription({
  status = SUBSCRIPTION_STATUSES.paused,
  lastInvoice,
  cryptoError,
  billingCycles = PRICE.minBillingCycles,
}: {
  status?: SubscriptionStatus;
  lastInvoice?: SubscriptionInvoice;
  cryptoError?: CryptoPaymentMethodError;
  billingCycles?: number;
} = {}): Subscription {
  const subscription = buildSubscription(status);
  return {
    ...subscription,
    billingCycles,
    lastInvoice,
    paymentMethod: {
      type: PAYMENT_TYPES.byCrypto,
      crypto: {
        payerAddress: PAYER,
        chainId: CHAIN_ID,
        tokenSymbol: 'pvmUSD',
        error: cryptoError,
      },
    },
  };
}

const STARTED_SUBSCRIPTION: Subscription = {
  ...buildSubscription(SUBSCRIPTION_STATUSES.provisional),
  id: 'subscription-id',
};

const PERIOD_AMOUNT = calculatePeriodAmount({
  unitAmount: PRICE.unitAmount,
  unitDecimals: PRICE.unitDecimals,
  tokenDecimals: TOKEN_DECIMALS,
});
const PERIOD_DURATION = getPeriodDuration(REQUEST.recurringInterval);

const SUFFICIENT_BALANCE = {
  musdBalance: '30000000',
  vmusdValueInMusd: '0',
  totalBalance: '30000000',
  source: 'rpc' as const,
  usedFallback: false,
};

const INSUFFICIENT_BALANCE = {
  musdBalance: '100',
  vmusdValueInMusd: '0',
  totalBalance: '100',
  source: 'rpc' as const,
  usedFallback: false,
};

type SignDelegationParams = Parameters<
  DelegationController['signDelegation']
>[0];

type CreateDelegationArgs = Parameters<
  AuthenticatedUserStorageService['createDelegation']
>;

type CreateIntentsArgs = Parameters<ChompApiService['createIntents']>;

type CreateIntentsResult = ReturnType<ChompApiService['createIntents']>;

type StartSubscriptionWithCryptoArgs = Parameters<
  SubscriptionController['startSubscriptionWithCrypto']
>;

type StartSubscriptionWithCryptoResult = ReturnType<
  SubscriptionController['startSubscriptionWithCrypto']
>;

type Mocks = {
  listDelegations: Mock;
  createDelegation: Mock<(...args: CreateDelegationArgs) => Promise<void>>;
  signDelegation: Mock<(arg: SignDelegationParams) => Promise<Hex>>;
  verifyDelegation: Mock<
    (arg: VerifyDelegationParams) => Promise<VerifyDelegationResponse>
  >;
  getIntentsByAddress: Mock;
  createIntents: Mock<(...args: CreateIntentsArgs) => CreateIntentsResult>;
  getRemoteFeatureFlagState: Mock;
  fetchBalanceWithFallback: Mock;
  getPricing: Mock;
  getSubscriptions: Mock;
  getSubscriptionState: Mock;
  isUserEligibleForTrial: Mock<(arg: ProductType) => Promise<boolean>>;
  forceUpgradeAccount: Mock;
  startSubscriptionWithCrypto: Mock<
    (
      ...args: StartSubscriptionWithCryptoArgs
    ) => StartSubscriptionWithCryptoResult
  >;
  getKeyringState: Mock;
  isSignedIn: Mock<() => boolean>;
  retryCryptoCharge: Mock;
  setChargeRetryInProgress: Mock<(isInProgress: boolean) => void>;
};

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
function setup(
  options: {
    listDelegations?: unknown[];
    intents?: unknown[];
    verify?: { valid: boolean; delegationHash?: Hex; errors?: string[] };
    remoteFeatureFlags?: Record<string, unknown>;
    balance?: typeof SUFFICIENT_BALANCE;
    pricing?: PricingResponse;
    trialedProducts?: ProductType[];
    subscriptions?: Subscription[];
    cachedSubscriptions?: Subscription[];
    cachedPricing?: PricingResponse;
    isUnlocked?: boolean;
    isSignedIn?: boolean;
    chargeRetryInterval?: number;
  } = {},
) {
  const mocks: Mocks = {
    listDelegations: vi.fn().mockResolvedValue(options.listDelegations ?? []),
    createDelegation: vi
      .fn<(...args: CreateDelegationArgs) => Promise<void>>()
      .mockResolvedValue(undefined),
    signDelegation: vi
      .fn<(arg: SignDelegationParams) => Promise<Hex>>()
      .mockResolvedValue(SIGNATURE),
    verifyDelegation: vi
      .fn<(arg: VerifyDelegationParams) => Promise<VerifyDelegationResponse>>()
      .mockImplementation(async ({ signedDelegation }) => {
        if (options.verify) {
          return options.verify;
        }
        const delegationHash = hashDelegation({
          ...signedDelegation,
          salt: BigInt(signedDelegation.salt),
        });
        return { valid: true, delegationHash };
      }),
    createIntents: vi
      .fn<(...args: CreateIntentsArgs) => CreateIntentsResult>()
      .mockResolvedValue([]),
    getRemoteFeatureFlagState: vi.fn().mockReturnValue({
      remoteFeatureFlags: options.remoteFeatureFlags ?? REMOTE_FEATURE_FLAGS,
      cacheTimestamp: 0,
    }),
    fetchBalanceWithFallback: vi
      .fn()
      .mockResolvedValue(options.balance ?? SUFFICIENT_BALANCE),
    getPricing: vi.fn().mockResolvedValue(options.pricing ?? PRICING),
    getSubscriptions: vi.fn().mockResolvedValue(options.subscriptions ?? []),
    getSubscriptionState: vi.fn().mockReturnValue({
      trialedProducts: options.trialedProducts ?? [
        PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
      ],
      subscriptions: options.cachedSubscriptions ?? [],
      pricing: options.cachedPricing,
    }),
    isUserEligibleForTrial: vi
      .fn<(arg: ProductType) => Promise<boolean>>()
      .mockImplementation(async (product) => {
        const trialedProducts = options.trialedProducts ?? [
          PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
        ];
        return !trialedProducts.includes(product);
      }),
    forceUpgradeAccount: vi.fn().mockResolvedValue(undefined),
    startSubscriptionWithCrypto: vi
      .fn<
        (
          ...args: StartSubscriptionWithCryptoArgs
        ) => StartSubscriptionWithCryptoResult
      >()
      .mockResolvedValue(STARTED_SUBSCRIPTION),
    getIntentsByAddress: vi.fn(),
    getKeyringState: vi
      .fn()
      .mockReturnValue({ isUnlocked: options.isUnlocked ?? true }),
    isSignedIn: vi
      .fn<() => boolean>()
      .mockReturnValue(options.isSignedIn ?? true),
    retryCryptoCharge: vi.fn().mockResolvedValue([]),
    setChargeRetryInProgress: vi.fn<(isInProgress: boolean) => void>(),
  };
  mocks.getIntentsByAddress.mockImplementation(async () => {
    if (options.intents !== undefined) {
      return options.intents;
    }
    const createdIntent = mocks.createIntents.mock.calls.at(-1)?.[0]?.[0];
    return createdIntent ? [{ ...createdIntent, status: 'active' }] : [];
  });

  type AllowedActions =
    | {
        type: 'AuthenticatedUserStorageService:listDelegations';
        handler: Mocks['listDelegations'];
      }
    | {
        type: 'AuthenticatedUserStorageService:createDelegation';
        handler: Mocks['createDelegation'];
      }
    | {
        type: 'DelegationController:signDelegation';
        handler: Mocks['signDelegation'];
      }
    | {
        type: 'ChompApiService:verifyDelegation';
        handler: Mocks['verifyDelegation'];
      }
    | {
        type: 'ChompApiService:getIntentsByAddress';
        handler: Mocks['getIntentsByAddress'];
      }
    | {
        type: 'ChompApiService:createIntents';
        handler: Mocks['createIntents'];
      }
    | {
        type: 'RemoteFeatureFlagController:getState';
        handler: Mocks['getRemoteFeatureFlagState'];
      }
    | {
        type: 'MoneyAccountBalanceService:fetchBalanceWithFallback';
        handler: Mocks['fetchBalanceWithFallback'];
      }
    | {
        type: 'SubscriptionController:getPricing';
        handler: Mocks['getPricing'];
      }
    | {
        type: 'SubscriptionController:getSubscriptions';
        handler: Mocks['getSubscriptions'];
      }
    | {
        type: 'SubscriptionController:getState';
        handler: Mocks['getSubscriptionState'];
      }
    | {
        type: 'SubscriptionController:isUserEligibleForTrial';
        handler: Mocks['isUserEligibleForTrial'];
      }
    | {
        type: 'MoneyAccountUpgradeController:forceUpgradeAccount';
        handler: Mocks['forceUpgradeAccount'];
      }
    | {
        type: 'SubscriptionController:startSubscriptionWithCrypto';
        handler: Mocks['startSubscriptionWithCrypto'];
      }
    | {
        type: 'KeyringController:getState';
        handler: Mocks['getKeyringState'];
      }
    | {
        type: 'AuthenticationController:isSignedIn';
        handler: Mocks['isSignedIn'];
      }
    | {
        type: 'SubscriptionController:retryCryptoCharge';
        handler: Mocks['retryCryptoCharge'];
      }
    | {
        type: 'SubscriptionController:setChargeRetryInProgress';
        handler: Mocks['setChargeRetryInProgress'];
      };

  const rootMessenger = new Messenger<
    MockAnyNamespace,
    | AllowedActions
    | {
        type: `${typeof serviceName}:prepareDelegation`;
        handler: SubscriptionDelegationService['prepareDelegation'];
      }
    | {
        type: `${typeof serviceName}:checkMoneyAccountBalance`;
        handler: SubscriptionDelegationService['checkMoneyAccountBalance'];
      }
    | {
        type: `${typeof serviceName}:startSubscriptionWithDelegation`;
        handler: SubscriptionDelegationService['startSubscriptionWithDelegation'];
      },
    | ControllerStateChangedEvent<
        'AuthenticationController',
        AuthenticationController.AuthenticationControllerState
      >
    | DataServiceCacheUpdatedEvent<'MoneyAccountApiDataService'>
    | DataServiceCacheUpdatedEvent<'MoneyAccountBalanceService'>
    | KeyringControllerUnlockEvent
    | ControllerStateChangedEvent<
        'SubscriptionController',
        SubscriptionControllerState
      >
    | TransactionControllerTransactionConfirmedEvent
  >({ namespace: MOCK_ANY_NAMESPACE });

  rootMessenger.registerActionHandler(
    'AuthenticatedUserStorageService:listDelegations',
    mocks.listDelegations,
  );
  rootMessenger.registerActionHandler(
    'AuthenticatedUserStorageService:createDelegation',
    mocks.createDelegation,
  );
  rootMessenger.registerActionHandler(
    'DelegationController:signDelegation',
    mocks.signDelegation,
  );
  rootMessenger.registerActionHandler(
    'ChompApiService:verifyDelegation',
    mocks.verifyDelegation,
  );
  rootMessenger.registerActionHandler(
    'ChompApiService:getIntentsByAddress',
    mocks.getIntentsByAddress,
  );
  rootMessenger.registerActionHandler(
    'ChompApiService:createIntents',
    mocks.createIntents,
  );
  rootMessenger.registerActionHandler(
    'RemoteFeatureFlagController:getState',
    mocks.getRemoteFeatureFlagState,
  );
  rootMessenger.registerActionHandler(
    'MoneyAccountBalanceService:fetchBalanceWithFallback',
    mocks.fetchBalanceWithFallback,
  );
  rootMessenger.registerActionHandler(
    'SubscriptionController:getPricing',
    mocks.getPricing,
  );
  rootMessenger.registerActionHandler(
    'SubscriptionController:getSubscriptions',
    mocks.getSubscriptions,
  );
  rootMessenger.registerActionHandler(
    'SubscriptionController:getState',
    mocks.getSubscriptionState,
  );
  rootMessenger.registerActionHandler(
    'SubscriptionController:isUserEligibleForTrial',
    mocks.isUserEligibleForTrial,
  );
  rootMessenger.registerActionHandler(
    'MoneyAccountUpgradeController:forceUpgradeAccount',
    mocks.forceUpgradeAccount,
  );
  rootMessenger.registerActionHandler(
    'SubscriptionController:startSubscriptionWithCrypto',
    mocks.startSubscriptionWithCrypto,
  );
  rootMessenger.registerActionHandler(
    'KeyringController:getState',
    mocks.getKeyringState,
  );
  rootMessenger.registerActionHandler(
    'AuthenticationController:isSignedIn',
    mocks.isSignedIn,
  );
  rootMessenger.registerActionHandler(
    'SubscriptionController:retryCryptoCharge',
    mocks.retryCryptoCharge,
  );
  rootMessenger.registerActionHandler(
    'SubscriptionController:setChargeRetryInProgress',
    mocks.setChargeRetryInProgress,
  );

  const messenger: SubscriptionDelegationServiceMessenger = new Messenger({
    namespace: serviceName,
    parent: rootMessenger,
  });

  rootMessenger.delegate({
    messenger,
    actions: [
      'AuthenticatedUserStorageService:listDelegations',
      'AuthenticatedUserStorageService:createDelegation',
      'DelegationController:signDelegation',
      'ChompApiService:verifyDelegation',
      'ChompApiService:getIntentsByAddress',
      'ChompApiService:createIntents',
      'RemoteFeatureFlagController:getState',
      'MoneyAccountBalanceService:fetchBalanceWithFallback',
      'SubscriptionController:getPricing',
      'SubscriptionController:getSubscriptions',
      'SubscriptionController:getState',
      'SubscriptionController:isUserEligibleForTrial',
      'MoneyAccountUpgradeController:forceUpgradeAccount',
      'SubscriptionController:startSubscriptionWithCrypto',
      'KeyringController:getState',
      'AuthenticationController:isSignedIn',
      'SubscriptionController:retryCryptoCharge',
      'SubscriptionController:setChargeRetryInProgress',
    ],
    events: [
      'AuthenticationController:stateChanged',
      'MoneyAccountApiDataService:cacheUpdated',
      'MoneyAccountBalanceService:cacheUpdated',
      'KeyringController:unlock',
      'SubscriptionController:stateChanged',
      'TransactionController:transactionConfirmed',
    ],
  });

  const service = new SubscriptionDelegationService({
    messenger,
    chargeRetryInterval: options.chargeRetryInterval,
  });

  return { service, rootMessenger, messenger, mocks };
}

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
function buildStoredDelegation({
  periodAmount = PERIOD_AMOUNT,
  periodDuration = PERIOD_DURATION,
  delegationHash,
  startDate = Math.floor(Date.now() / 1000),
}: {
  periodAmount?: bigint;
  periodDuration?: number;
  delegationHash?: Hex;
  startDate?: number;
} = {}) {
  const signedDelegation = {
    delegate: DELEGATE,
    delegator: PAYER,
    authority: ROOT_AUTHORITY,
    caveats: [
      {
        enforcer: PERIOD,
        terms: createERC20TokenPeriodTransferTerms({
          tokenAddress: TOKEN,
          periodAmount,
          periodDuration,
          startDate,
        }),
        args: '0x' as const,
      },
      {
        enforcer: ALLOWED_CALLDATA,
        terms: createAllowedCalldataTerms({
          startIndex: TRANSFER_CALLDATA_PREFIX_START_INDEX,
          value: encodeTransferToCalldataPrefix(TREASURY),
        }),
        args: '0x' as const,
      },
    ],
    salt: `0x${'aa'.repeat(32)}`,
    signature: SIGNATURE,
  };
  const resolvedDelegationHash =
    delegationHash ??
    hashDelegation({
      ...signedDelegation,
      salt: BigInt(signedDelegation.salt),
    });

  return {
    signedDelegation,
    metadata: {
      delegationHash: resolvedDelegationHash,
      chainIdHex: CHAIN_ID,
      allowance: `0x${periodAmount.toString(16)}`,
      tokenSymbol: 'pvmUSD',
      tokenAddress: TOKEN,
      type: CASH_SUBSCRIPTION_DELEGATION_TYPE,
    },
  };
}

function expectNoSideEffects(mocks: Mocks): void {
  expect(mocks.listDelegations).not.toHaveBeenCalled();
  expect(mocks.signDelegation).not.toHaveBeenCalled();
  expect(mocks.verifyDelegation).not.toHaveBeenCalled();
  expect(mocks.createDelegation).not.toHaveBeenCalled();
  expect(mocks.getIntentsByAddress).not.toHaveBeenCalled();
  expect(mocks.createIntents).not.toHaveBeenCalled();
}

function getSignedPeriodStartDate(mocks: Mocks): number {
  const [{ delegation }] = mocks.signDelegation.mock.calls[0];
  const periodCaveat = delegation.caveats.find(
    (caveat) => caveat.enforcer === PERIOD,
  );
  expect(periodCaveat).toBeDefined();

  return decodeERC20TokenPeriodTransferTerms(periodCaveat?.terms ?? '0x')
    .startDate;
}

describe('SubscriptionDelegationService', () => {
  describe('prepareDelegation', () => {
    it('creates, verifies, persists, and registers using feature flag and pricing delegate', async () => {
      const { service, mocks } = setup();

      const result = await service.prepareDelegation(REQUEST);

      expect(result.disposition).toBe('created');
      expect(result.delegationHash).toMatch(/^0x[0-9a-fA-F]{64}$/u);
      expect(mocks.getRemoteFeatureFlagState).toHaveBeenCalledTimes(1);
      expect(mocks.getPricing).toHaveBeenCalledTimes(1);
      expect(mocks.fetchBalanceWithFallback).not.toHaveBeenCalled();
      expect(mocks.signDelegation).toHaveBeenCalledTimes(1);
      const [{ delegation, chainId }] = mocks.signDelegation.mock.calls[0];
      expect(chainId).toBe(CHAIN_ID);
      expect(delegation).toMatchObject({
        delegate: DELEGATE,
        delegator: PAYER,
      });
      expect(delegation.caveats[0].enforcer).toBe(PERIOD);
      expect(delegation.caveats[1].enforcer).toBe(ALLOWED_CALLDATA);
      expect(
        decodeAllowedCalldataTerms(delegation.caveats[1].terms),
      ).toStrictEqual({
        startIndex: 0,
        value: `0xa9059cbb${'0'.repeat(24)}${TREASURY.slice(2)}`,
      });
      expect(mocks.verifyDelegation).toHaveBeenCalledTimes(1);
      expect(mocks.createDelegation).toHaveBeenCalledTimes(1);
      const [submission] = mocks.createDelegation.mock.calls[0];
      expect(submission.signedDelegation).toMatchObject({
        delegate: DELEGATE,
        delegator: PAYER,
        signature: SIGNATURE,
      });
      expect(submission.metadata).toMatchObject({
        delegationHash: result.delegationHash,
        chainIdHex: CHAIN_ID,
        allowance: `0x${PERIOD_AMOUNT.toString(16)}`,
        tokenSymbol: 'pvmUSD',
        tokenAddress: TOKEN,
        type: CASH_SUBSCRIPTION_DELEGATION_TYPE,
      });
      expect(mocks.createIntents).toHaveBeenCalledWith([
        {
          account: PAYER,
          delegationHash: result.delegationHash,
          chainId: CHAIN_ID,
          metadata: {
            allowance: `0x${PERIOD_AMOUNT.toString(16)}`,
            tokenSymbol: 'pvmUSD',
            tokenAddress: TOKEN,
            type: CASH_SUBSCRIPTION_DELEGATION_TYPE,
          },
        },
      ]);
    });

    it('is callable through the messenger', async () => {
      const { rootMessenger } = setup();

      const result = await rootMessenger.call(
        'SubscriptionDelegationService:prepareDelegation',
        REQUEST,
      );

      expect(result.disposition).toBe('created');
    });

    it('offsets the period startDate by pricing trialPeriodDays when trial is requested', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2024-01-01T00:00:00.000Z'));

      try {
        const { service, mocks } = setup();

        await service.prepareDelegation({
          ...REQUEST,
          isTrialRequested: true,
        });

        expect(getSignedPeriodStartDate(mocks)).toBe(
          Math.floor(Date.now() / 1000) + PRICE.trialPeriodDays * 86_400,
        );
      } finally {
        vi.useRealTimers();
      }
    });

    it('does not apply pricing trialPeriodDays when trial is not requested', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2024-01-01T00:00:00.000Z'));

      try {
        const { service, mocks } = setup();

        await service.prepareDelegation(REQUEST);

        expect(getSignedPeriodStartDate(mocks)).toBe(
          Math.floor(Date.now() / 1000),
        );
      } finally {
        vi.useRealTimers();
      }
    });

    it('reuses a matching stored delegation and skips sign/verify when an intent is active', async () => {
      const stored = buildStoredDelegation();
      const { service, mocks } = setup({
        listDelegations: [stored],
        intents: [
          {
            account: PAYER,
            delegationHash: stored.metadata.delegationHash,
            chainId: CHAIN_ID,
            status: 'active',
            metadata: stored.metadata,
          },
        ],
      });

      const result = await service.prepareDelegation(REQUEST);

      expect(result).toStrictEqual({
        delegationHash: stored.metadata.delegationHash,
        disposition: 'reused',
      });
      expect(mocks.signDelegation).not.toHaveBeenCalled();
      expect(mocks.verifyDelegation).not.toHaveBeenCalled();
      expect(mocks.createDelegation).not.toHaveBeenCalled();
      expect(mocks.createIntents).not.toHaveBeenCalled();
    });

    it('creates a new delegation when the stored one pays a different treasury address', async () => {
      const stored = buildStoredDelegation();
      const { service, mocks } = setup({
        listDelegations: [stored],
        pricing: {
          ...PRICING,
          paymentMethods: [
            {
              ...PRICING_DELEGATION_PAYMENT_METHOD,
              chains: [
                {
                  ...PRICING_DELEGATION_PAYMENT_METHOD.chains?.[0],
                  paymentAddress: '0x9999999999999999999999999999999999999999',
                },
              ],
            },
          ],
        } as PricingResponse,
      });

      const result = await service.prepareDelegation(REQUEST);

      expect(result.disposition).toBe('created');
      expect(mocks.signDelegation).toHaveBeenCalledTimes(1);
    });

    it('rejects before signing when the pricing payment address is malformed', async () => {
      const { service, mocks } = setup({
        pricing: {
          ...PRICING,
          paymentMethods: [
            {
              ...PRICING_DELEGATION_PAYMENT_METHOD,
              chains: [
                {
                  ...PRICING_DELEGATION_PAYMENT_METHOD.chains?.[0],
                  paymentAddress: '0x1234',
                },
              ],
            },
          ],
        } as PricingResponse,
      });

      await expect(service.prepareDelegation(REQUEST)).rejects.toThrow(
        SubscriptionDelegationServiceErrorMessage.InvalidRecipientAddress,
      );
      expect(mocks.signDelegation).not.toHaveBeenCalled();
      expect(mocks.createDelegation).not.toHaveBeenCalled();
    });

    it('reuses the matching stored delegation with the latest period startDate', async () => {
      const nowSeconds = Math.floor(Date.now() / 1000);
      const older = buildStoredDelegation({
        delegationHash: `0x${'11'.repeat(32)}`,
        startDate: nowSeconds - 2 * 86_400,
      });
      const newer = buildStoredDelegation({
        delegationHash: `0x${'22'.repeat(32)}`,
        startDate: nowSeconds - 86_400,
      });
      const { service, mocks } = setup({
        listDelegations: [older, newer],
        intents: [
          {
            account: PAYER,
            delegationHash: newer.metadata.delegationHash,
            chainId: CHAIN_ID,
            status: 'active',
            metadata: newer.metadata,
          },
        ],
      });

      const result = await service.prepareDelegation(REQUEST);

      expect(result).toStrictEqual({
        delegationHash: newer.metadata.delegationHash,
        disposition: 'reused',
      });
      expect(mocks.signDelegation).not.toHaveBeenCalled();
      expect(mocks.createDelegation).not.toHaveBeenCalled();
    });

    it('signs a new delegation when the stored live startDate is older than 14 days', async () => {
      const stored = buildStoredDelegation({
        startDate: Math.floor(Date.now() / 1000) - 15 * 86_400,
      });
      const { service, mocks } = setup({
        listDelegations: [stored],
        intents: [
          {
            account: PAYER,
            delegationHash: stored.metadata.delegationHash,
            chainId: CHAIN_ID,
            status: 'active',
            metadata: stored.metadata,
          },
        ],
      });

      const result = await service.prepareDelegation(REQUEST);

      expect(result.disposition).toBe('created');
      expect(result.delegationHash).not.toBe(stored.metadata.delegationHash);
      expect(mocks.signDelegation).toHaveBeenCalledTimes(1);
      expect(mocks.createDelegation).toHaveBeenCalledTimes(1);
    });

    it('creates and registers a replacement when forceNew is requested', async () => {
      const stored = buildStoredDelegation();
      const { service, mocks } = setup({
        listDelegations: [stored],
        intents: [
          {
            account: PAYER,
            delegationHash: stored.metadata.delegationHash,
            chainId: CHAIN_ID,
            status: 'active',
            metadata: stored.metadata,
          },
        ],
      });

      const result = await service.prepareDelegation(
        {
          ...REQUEST,
        },
        true,
      );

      expect(result.disposition).toBe('created');
      expect(result.delegationHash).not.toBe(stored.metadata.delegationHash);
      expect(mocks.signDelegation).toHaveBeenCalledTimes(1);
      expect(mocks.verifyDelegation).toHaveBeenCalledTimes(1);
      expect(mocks.createDelegation).toHaveBeenCalledTimes(1);
      const [submission] = mocks.createDelegation.mock.calls[0];
      expect(submission.metadata.delegationHash).toBe(result.delegationHash);
      expect(mocks.createIntents).toHaveBeenCalledWith([
        expect.objectContaining({
          delegationHash: result.delegationHash,
        }),
      ]);
    });

    it('reuses a matching delegation and registers an intent when missing', async () => {
      const stored = buildStoredDelegation();
      const { service, mocks } = setup({
        listDelegations: [stored],
        intents: [],
      });

      const result = await service.prepareDelegation(REQUEST);

      expect(result.disposition).toBe('reused');
      expect(mocks.createIntents).toHaveBeenCalledWith([
        expect.objectContaining({
          account: PAYER,
          delegationHash: stored.metadata.delegationHash,
        }),
      ]);
      expect(mocks.signDelegation).not.toHaveBeenCalled();
    });

    it('skips CHOMP verify and intent registration when skipChompInteractions is true', async () => {
      const { service, mocks } = setup();

      const result = await service.prepareDelegation({
        ...REQUEST,
        skipChompInteractions: true,
      });

      expect(result.disposition).toBe('created');
      expect(result.delegationHash).toMatch(/^0x[0-9a-fA-F]{64}$/u);
      expect(mocks.signDelegation).toHaveBeenCalledTimes(1);
      expect(mocks.createDelegation).toHaveBeenCalledTimes(1);
      const [submission] = mocks.createDelegation.mock.calls[0];
      expect(submission.signedDelegation).toMatchObject({
        delegate: DELEGATE,
        delegator: PAYER,
        signature: SIGNATURE,
      });
      expect(submission.metadata).toMatchObject({
        delegationHash: result.delegationHash,
        chainIdHex: CHAIN_ID,
        allowance: `0x${PERIOD_AMOUNT.toString(16)}`,
        tokenSymbol: 'pvmUSD',
        tokenAddress: TOKEN,
        type: CASH_SUBSCRIPTION_DELEGATION_TYPE,
      });
      expect(mocks.verifyDelegation).not.toHaveBeenCalled();
      expect(mocks.getIntentsByAddress).not.toHaveBeenCalled();
      expect(mocks.createIntents).not.toHaveBeenCalled();
    });

    it('does not reuse an immediately redeemable delegation when trial is requested', async () => {
      const stored = buildStoredDelegation({
        startDate: Math.floor(Date.now() / 1000),
      });
      const { service, mocks } = setup({
        listDelegations: [stored],
        intents: [
          {
            account: PAYER,
            delegationHash: stored.metadata.delegationHash,
            chainId: CHAIN_ID,
            status: 'active',
            metadata: stored.metadata,
          },
        ],
      });

      const result = await service.prepareDelegation({
        ...REQUEST,
        isTrialRequested: true,
      });

      expect(result.disposition).toBe('created');
      expect(result.delegationHash).not.toBe(stored.metadata.delegationHash);
      expect(mocks.signDelegation).toHaveBeenCalledTimes(1);
    });

    it('does not reuse a trial-deferred delegation when trial is not requested', async () => {
      const stored = buildStoredDelegation({
        startDate:
          Math.floor(Date.now() / 1000) + PRICE.trialPeriodDays * 86_400,
      });
      const { service, mocks } = setup({
        listDelegations: [stored],
        intents: [
          {
            account: PAYER,
            delegationHash: stored.metadata.delegationHash,
            chainId: CHAIN_ID,
            status: 'active',
            metadata: stored.metadata,
          },
        ],
      });

      const result = await service.prepareDelegation(REQUEST);

      expect(result.disposition).toBe('created');
      expect(result.delegationHash).not.toBe(stored.metadata.delegationHash);
      expect(mocks.signDelegation).toHaveBeenCalledTimes(1);
    });

    it('reuses a trial-deferred delegation when trial is requested', async () => {
      const stored = buildStoredDelegation({
        startDate:
          Math.floor(Date.now() / 1000) + PRICE.trialPeriodDays * 86_400,
      });
      const { service, mocks } = setup({
        listDelegations: [stored],
        intents: [
          {
            account: PAYER,
            delegationHash: stored.metadata.delegationHash,
            chainId: CHAIN_ID,
            status: 'active',
            metadata: stored.metadata,
          },
        ],
      });

      const result = await service.prepareDelegation({
        ...REQUEST,
        isTrialRequested: true,
      });

      expect(result).toStrictEqual({
        delegationHash: stored.metadata.delegationHash,
        disposition: 'reused',
      });
      expect(mocks.signDelegation).not.toHaveBeenCalled();
    });

    it('reuses an immediately redeemable delegation when trialPeriodDays is 0', async () => {
      const stored = buildStoredDelegation({
        startDate: Math.floor(Date.now() / 1000),
      });
      const { service, mocks } = setup({
        listDelegations: [stored],
        intents: [
          {
            account: PAYER,
            delegationHash: stored.metadata.delegationHash,
            chainId: CHAIN_ID,
            status: 'active',
            metadata: stored.metadata,
          },
        ],
        pricing: {
          ...PRICING,
          products: [
            {
              name: PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
              prices: [{ ...PRICE, trialPeriodDays: 0 }],
            },
          ],
        },
      });

      const result = await service.prepareDelegation({
        ...REQUEST,
        isTrialRequested: true,
      });

      expect(result).toStrictEqual({
        delegationHash: stored.metadata.delegationHash,
        disposition: 'reused',
      });
      expect(mocks.signDelegation).not.toHaveBeenCalled();
    });

    it('reuses a matching delegation without CHOMP when skipChompInteractions is true', async () => {
      const stored = buildStoredDelegation();
      const { service, mocks } = setup({
        listDelegations: [stored],
        intents: [],
      });

      const result = await service.prepareDelegation({
        ...REQUEST,
        skipChompInteractions: true,
      });

      expect(result).toStrictEqual({
        delegationHash: stored.metadata.delegationHash,
        disposition: 'reused',
      });
      expect(mocks.signDelegation).not.toHaveBeenCalled();
      expect(mocks.verifyDelegation).not.toHaveBeenCalled();
      expect(mocks.createDelegation).not.toHaveBeenCalled();
      expect(mocks.getIntentsByAddress).not.toHaveBeenCalled();
      expect(mocks.createIntents).not.toHaveBeenCalled();
    });

    it('checks Money Account balance when checkBalance is true and proceeds when sufficient', async () => {
      const { service, mocks } = setup();

      const result = await service.prepareDelegation({
        ...REQUEST,
        checkBalance: true,
      });

      expect(result.disposition).toBe('created');
      expect(mocks.fetchBalanceWithFallback).toHaveBeenCalledWith(PAYER);
      expect(mocks.signDelegation).toHaveBeenCalledTimes(1);
    });

    it('throws InsufficientBalance before side effects when checkBalance is true and balance is low', async () => {
      const { service, mocks } = setup({ balance: INSUFFICIENT_BALANCE });

      await expect(
        service.prepareDelegation({ ...REQUEST, checkBalance: true }),
      ).rejects.toThrow(
        SubscriptionDelegationServiceErrorMessage.InsufficientBalance,
      );
      expect(mocks.fetchBalanceWithFallback).toHaveBeenCalledWith(PAYER);
      expectNoSideEffects(mocks);
    });

    it('throws when CHOMP rejects the delegation and does not persist', async () => {
      const { service, mocks } = setup({
        verify: { valid: false, errors: ['bad caveat'] },
      });

      await expect(service.prepareDelegation(REQUEST)).rejects.toThrow(
        SubscriptionDelegationServiceErrorMessage.ChompRejectedDelegation,
      );
      expect(mocks.createDelegation).not.toHaveBeenCalled();
      expect(mocks.createIntents).not.toHaveBeenCalled();
    });

    it('reports an unknown error when CHOMP provides no rejection details', async () => {
      const { service } = setup({
        verify: { valid: false },
      });

      await expect(service.prepareDelegation(REQUEST)).rejects.toThrow(
        `${SubscriptionDelegationServiceErrorMessage.ChompRejectedDelegation}: unknown error`,
      );
    });

    it('throws when CHOMP omits the delegation hash', async () => {
      const { service, mocks } = setup({
        verify: { valid: true },
      });

      await expect(service.prepareDelegation(REQUEST)).rejects.toThrow(
        SubscriptionDelegationServiceErrorMessage.ChompMissingDelegationHash,
      );
      expect(mocks.createDelegation).not.toHaveBeenCalled();
    });

    it('throws when CHOMP returns a mismatched delegation hash', async () => {
      const { service, mocks } = setup({
        verify: {
          valid: true,
          delegationHash: `0x${'ee'.repeat(32)}`,
        },
      });

      await expect(service.prepareDelegation(REQUEST)).rejects.toThrow(
        SubscriptionDelegationServiceErrorMessage.ChompDelegationHashMismatch,
      );
      expect(mocks.createDelegation).not.toHaveBeenCalled();
    });

    it('rejects Shield before any side effects', async () => {
      const { service, mocks } = setup();
      const shieldRequest = {
        ...REQUEST,
        product: PRODUCT_TYPES.SHIELD,
      } as unknown as PrepareSubscriptionDelegationRequest;

      await expect(service.prepareDelegation(shieldRequest)).rejects.toThrow(
        SubscriptionDelegationServiceErrorMessage.UnsupportedProduct,
      );
      expect(mocks.getRemoteFeatureFlagState).not.toHaveBeenCalled();
      expect(mocks.fetchBalanceWithFallback).not.toHaveBeenCalled();
      expectNoSideEffects(mocks);
    });

    it.each([
      ['missing', {}],
      ['malformed', { moneyAccountVaultConfig: { chainId: 'invalid' } }],
    ])(
      'rejects %s Money Account vault config before CHOMP or delegation calls',
      async (_condition, remoteFeatureFlags) => {
        const { service, mocks } = setup({ remoteFeatureFlags });

        await expect(service.prepareDelegation(REQUEST)).rejects.toThrow(
          SubscriptionDelegationServiceErrorMessage.MissingMoneyAccountVaultConfig,
        );
        expectNoSideEffects(mocks);
      },
    );

    it('rejects when Delegation Framework contracts are unavailable for the feature-flag chain', async () => {
      const { service, mocks } = setup({
        remoteFeatureFlags: {
          moneyAccountVaultConfig: {
            ...MONEY_ACCOUNT_VAULT_CONFIG,
            chainId: '0xffffffff',
          },
        },
      });

      await expect(service.prepareDelegation(REQUEST)).rejects.toThrow(
        `${SubscriptionDelegationServiceErrorMessage.DelegationContractsNotFound}: 0xffffffff`,
      );
      expectNoSideEffects(mocks);
    });

    it.each([
      [
        'product price',
        {
          ...PRICING,
          products: [],
        },
      ],
      [
        'delegation payment method',
        {
          ...PRICING,
          paymentMethods: [],
        },
      ],
      [
        'pricing chain',
        {
          ...PRICING,
          paymentMethods: [
            {
              ...PRICING_DELEGATION_PAYMENT_METHOD,
              chains: [],
            },
          ],
        },
      ],
      [
        'delegate address',
        {
          ...PRICING,
          paymentMethods: [
            {
              ...PRICING_DELEGATION_PAYMENT_METHOD,
              chains: [
                {
                  ...PRICING_DELEGATION_PAYMENT_METHOD.chains?.[0],
                  delegateAddress: undefined,
                },
              ],
            },
          ],
        } as PricingResponse,
      ],
      [
        'payment token',
        {
          ...PRICING,
          paymentMethods: [
            {
              ...PRICING_DELEGATION_PAYMENT_METHOD,
              chains: [
                {
                  ...PRICING_DELEGATION_PAYMENT_METHOD.chains?.[0],
                  tokens: [],
                },
              ],
            },
          ],
        } as PricingResponse,
      ],
    ])('rejects when %s is missing from pricing', async (_name, pricing) => {
      const { service, mocks } = setup({ pricing });

      await expect(service.prepareDelegation(REQUEST)).rejects.toThrow(
        SubscriptionDelegationServiceErrorMessage.PricingConfigurationNotFound,
      );
      expectNoSideEffects(mocks);
    });
  });

  describe('startSubscriptionWithDelegation', () => {
    it('ensures readiness, commits payment permission, and starts the subscription without requesting approval', async () => {
      const { service, mocks, messenger } = setup();
      const callSpy = vi.spyOn(messenger, 'call');

      const result =
        await service.startSubscriptionWithDelegation(START_REQUEST);

      const calledActions = callSpy.mock.calls.map(([action]) => action);
      expect(calledActions).toContain(
        'SubscriptionController:getSubscriptions',
      );
      expect(calledActions).not.toContain('ApprovalController:addRequest');
      expect(mocks.getSubscriptions).toHaveBeenCalledTimes(1);
      expect(mocks.forceUpgradeAccount).toHaveBeenCalledTimes(1);
      expect(mocks.forceUpgradeAccount).toHaveBeenCalledWith(PAYER);
      expect(mocks.getSubscriptions.mock.invocationCallOrder[0]).toBeLessThan(
        mocks.forceUpgradeAccount.mock.invocationCallOrder[0],
      );
      expect(mocks.signDelegation).toHaveBeenCalledTimes(1);
      expect(
        mocks.forceUpgradeAccount.mock.invocationCallOrder[0],
      ).toBeLessThan(mocks.signDelegation.mock.invocationCallOrder[0]);
      const [persisted] = mocks.createDelegation.mock.calls[0];
      expect(persisted.metadata.delegationHash).toMatch(/^0x[0-9a-f]{64}$/u);
      expect(mocks.signDelegation.mock.invocationCallOrder[0]).toBeLessThan(
        mocks.createDelegation.mock.invocationCallOrder[0],
      );
      expect(mocks.startSubscriptionWithCrypto).toHaveBeenCalledWith({
        products: [PRODUCT_TYPES.MONEY_ACCOUNT_PLUS],
        isTrialRequested: false,
        recurringInterval: RECURRING_INTERVALS.month,
        billingCycles: PRICE.minBillingCycles,
        chainId: CHAIN_ID,
        payerAddress: PAYER,
        tokenSymbol: 'pvmUSD',
        cryptoAuthMethod: CRYPTO_AUTH_METHODS.DELEGATION,
        delegationHash: persisted.metadata.delegationHash,
        assertTrialEligibility: true,
      });
      expect(mocks.createDelegation.mock.invocationCallOrder[0]).toBeLessThan(
        mocks.startSubscriptionWithCrypto.mock.invocationCallOrder[0],
      );
      expect(mocks.fetchBalanceWithFallback).not.toHaveBeenCalled();
      expect(result).toStrictEqual(STARTED_SUBSCRIPTION);
    });

    it('forwards useTestClock when the caller requests a Stripe test clock', async () => {
      const { service, mocks } = setup();

      await service.startSubscriptionWithDelegation({
        ...START_REQUEST,
        useTestClock: true,
      });

      expect(mocks.startSubscriptionWithCrypto).toHaveBeenCalledWith(
        expect.objectContaining({
          useTestClock: true,
        }),
      );
    });

    it('reuses an active payment permission without signing or persisting it again', async () => {
      const stored = buildStoredDelegation();
      const { service, mocks } = setup({
        listDelegations: [stored],
        intents: [
          {
            delegationHash: stored.metadata.delegationHash,
            status: 'active',
          },
        ],
      });

      await service.startSubscriptionWithDelegation(START_REQUEST);

      expect(mocks.signDelegation).not.toHaveBeenCalled();
      expect(mocks.createDelegation).not.toHaveBeenCalled();
      expect(mocks.startSubscriptionWithCrypto).toHaveBeenCalledWith(
        expect.objectContaining({
          delegationHash: stored.metadata.delegationHash,
        }),
      );
    });

    it('reuses the matching payment permission with the latest period startDate', async () => {
      const nowSeconds = Math.floor(Date.now() / 1000);
      const older = buildStoredDelegation({
        startDate: nowSeconds - 2 * 86_400,
      });
      const newer = buildStoredDelegation({
        startDate: nowSeconds - 86_400,
      });
      const { service, mocks } = setup({
        listDelegations: [older, newer],
        intents: [
          {
            delegationHash: older.metadata.delegationHash,
            status: 'active',
          },
          {
            delegationHash: newer.metadata.delegationHash,
            status: 'active',
          },
        ],
      });

      await service.startSubscriptionWithDelegation(START_REQUEST);

      expect(mocks.signDelegation).not.toHaveBeenCalled();
      expect(mocks.createDelegation).not.toHaveBeenCalled();
      expect(mocks.startSubscriptionWithCrypto).toHaveBeenCalledWith(
        expect.objectContaining({
          delegationHash: newer.metadata.delegationHash,
        }),
      );
    });

    it('signs a new payment permission when the stored live startDate is older than 14 days', async () => {
      const stored = buildStoredDelegation({
        startDate: Math.floor(Date.now() / 1000) - 15 * 86_400,
      });
      const { service, mocks } = setup({
        listDelegations: [stored],
      });

      await service.startSubscriptionWithDelegation(START_REQUEST);

      expect(mocks.signDelegation).toHaveBeenCalledTimes(1);
      expect(mocks.createDelegation).toHaveBeenCalledTimes(1);
      expect(mocks.startSubscriptionWithCrypto).toHaveBeenCalledTimes(1);
      const [cryptoRequest] = mocks.startSubscriptionWithCrypto.mock.calls[0];
      expect(cryptoRequest.delegationHash).not.toBe(
        stored.metadata.delegationHash,
      );
    });

    it('rejects when a reusable payment permission disappears before commit', async () => {
      const stored = buildStoredDelegation();
      const { service, mocks } = setup({ listDelegations: [stored] });
      mocks.listDelegations
        .mockResolvedValueOnce([stored])
        .mockResolvedValueOnce([]);

      await expect(
        service.startSubscriptionWithDelegation(START_REQUEST),
      ).rejects.toThrow(
        SubscriptionDelegationServiceErrorMessage.ReusableDelegationInvalid,
      );
    });

    it('rejects a reusable payment permission with mismatched hash metadata', async () => {
      const stored = buildStoredDelegation({
        delegationHash: `0x${'dd'.repeat(32)}`,
      });
      const { service } = setup({ listDelegations: [stored] });

      await expect(
        service.startSubscriptionWithDelegation(START_REQUEST),
      ).rejects.toThrow(
        SubscriptionDelegationServiceErrorMessage.ReusableDelegationInvalid,
      );
    });

    it.each([
      SUBSCRIPTION_STATUSES.active,
      SUBSCRIPTION_STATUSES.trialing,
      SUBSCRIPTION_STATUSES.provisional,
      SUBSCRIPTION_STATUSES.awaitingFunds,
      SUBSCRIPTION_STATUSES.paused,
      SUBSCRIPTION_STATUSES.pastDue,
      SUBSCRIPTION_STATUSES.unpaid,
    ])(
      'rejects an already %s subscription before upgrade or delegation side effects',
      async (status) => {
        const { service, mocks } = setup({
          subscriptions: [buildSubscription(status)],
        });

        await expect(
          service.startSubscriptionWithDelegation(START_REQUEST),
        ).rejects.toThrow(
          SubscriptionControllerErrorMessage.UserAlreadySubscribed,
        );
        expect(mocks.getSubscriptions).toHaveBeenCalledTimes(1);
        expect(mocks.forceUpgradeAccount).not.toHaveBeenCalled();
        expect(mocks.listDelegations).not.toHaveBeenCalled();
        expect(mocks.signDelegation).not.toHaveBeenCalled();
        expect(mocks.createDelegation).not.toHaveBeenCalled();
        expect(mocks.verifyDelegation).not.toHaveBeenCalled();
        expect(mocks.createIntents).not.toHaveBeenCalled();
        expect(mocks.startSubscriptionWithCrypto).not.toHaveBeenCalled();
      },
    );

    it.each([
      SUBSCRIPTION_STATUSES.canceled,
      SUBSCRIPTION_STATUSES.incomplete,
      SUBSCRIPTION_STATUSES.incompleteExpired,
    ])(
      'continues when the existing subscription for the product is %s',
      async (status) => {
        const { service, mocks } = setup({
          subscriptions: [buildSubscription(status)],
        });

        await service.startSubscriptionWithDelegation(START_REQUEST);

        expect(mocks.startSubscriptionWithCrypto).toHaveBeenCalledTimes(1);
      },
    );

    it('continues when another product has an active subscription', async () => {
      const { service, mocks } = setup({
        subscriptions: [
          buildSubscription(SUBSCRIPTION_STATUSES.active, PRODUCT_TYPES.SHIELD),
        ],
      });

      await service.startSubscriptionWithDelegation(START_REQUEST);

      expect(mocks.startSubscriptionWithCrypto).toHaveBeenCalledTimes(1);
    });

    it('stops before signing when Money Account delegations cannot be made ready', async () => {
      const { service, mocks } = setup();
      mocks.forceUpgradeAccount.mockRejectedValue(
        new Error('MoneyAccountUpgradeController is not bootstrapped'),
      );

      await expect(
        service.startSubscriptionWithDelegation(START_REQUEST),
      ).rejects.toThrow('MoneyAccountUpgradeController is not bootstrapped');
      expect(mocks.signDelegation).not.toHaveBeenCalled();
      expect(mocks.startSubscriptionWithCrypto).not.toHaveBeenCalled();
    });

    it('propagates downstream errors', async () => {
      const { service, mocks } = setup();
      mocks.startSubscriptionWithCrypto.mockRejectedValue(
        new Error('backend unavailable'),
      );

      await expect(
        service.startSubscriptionWithDelegation(START_REQUEST),
      ).rejects.toThrow('backend unavailable');
    });

    it('does not sign when the requested chain differs from Money Account', async () => {
      const { service, mocks } = setup();

      await expect(
        service.startSubscriptionWithDelegation({
          ...START_REQUEST,
          chainId: '0x2',
        }),
      ).rejects.toThrow(
        SubscriptionDelegationServiceErrorMessage.ChainMismatch,
      );
      expect(mocks.signDelegation).not.toHaveBeenCalled();
    });

    it('is callable through the messenger', async () => {
      const { rootMessenger } = setup();

      expect(
        await rootMessenger.call(
          'SubscriptionDelegationService:startSubscriptionWithDelegation',
          START_REQUEST,
        ),
      ).toStrictEqual(STARTED_SUBSCRIPTION);
    });

    it('rejects unsupported products before resolving configuration', async () => {
      const { service, mocks } = setup();

      await expect(
        service.startSubscriptionWithDelegation({
          ...START_REQUEST,
          product: PRODUCT_TYPES.SHIELD,
        }),
      ).rejects.toThrow(
        SubscriptionDelegationServiceErrorMessage.UnsupportedProduct,
      );
      expect(mocks.getPricing).not.toHaveBeenCalled();
    });

    it.each([
      [
        'a rejection',
        { valid: false, errors: ['invalid policy'] },
        `${SubscriptionDelegationServiceErrorMessage.ChompRejectedDelegation}: invalid policy`,
      ],
      [
        'a rejection without details',
        { valid: false },
        `${SubscriptionDelegationServiceErrorMessage.ChompRejectedDelegation}: unknown error`,
      ],
      [
        'a missing hash',
        { valid: true },
        SubscriptionDelegationServiceErrorMessage.ChompMissingDelegationHash,
      ],
      [
        'a mismatched hash',
        { valid: true, delegationHash: `0x${'99'.repeat(32)}` },
        SubscriptionDelegationServiceErrorMessage.ChompDelegationHashMismatch,
      ],
    ])('rejects CHOMP %s during commit', async (_name, verify, message) => {
      const { service } = setup({ verify: verify as never });

      await expect(
        service.startSubscriptionWithDelegation(START_REQUEST),
      ).rejects.toThrow(message);
    });

    it('does not start the subscription until the CHOMP intent is active', async () => {
      const { service, mocks } = setup({ intents: [] });

      await expect(
        service.startSubscriptionWithDelegation(START_REQUEST),
      ).rejects.toThrow(
        SubscriptionDelegationServiceErrorMessage.ChompIntentNotActive,
      );
      expect(mocks.startSubscriptionWithCrypto).not.toHaveBeenCalled();
    });

    it('starts a paid subscription when Money Account Plus is not eligible for a trial', async () => {
      const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
      const { service, mocks } = setup({ trialedProducts: [] });
      mocks.isUserEligibleForTrial.mockResolvedValue(false);

      const result =
        await service.startSubscriptionWithDelegation(START_REQUEST);
      nowSpy.mockRestore();

      expect(result).toStrictEqual(STARTED_SUBSCRIPTION);

      expect(mocks.isUserEligibleForTrial).toHaveBeenCalledWith(
        PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
      );
      expect(mocks.startSubscriptionWithCrypto).toHaveBeenCalledWith(
        expect.objectContaining({
          isTrialRequested: false,
          assertTrialEligibility: true,
        }),
      );
      expect(getSignedPeriodStartDate(mocks)).toBe(1_700_000_000);
    });

    it('requests a trial and defers the delegation start when the user is eligible', async () => {
      const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
      const { service, mocks } = setup({ trialedProducts: [] });
      mocks.isUserEligibleForTrial.mockResolvedValue(true);

      await service.startSubscriptionWithDelegation(START_REQUEST);
      nowSpy.mockRestore();

      expect(mocks.isUserEligibleForTrial).toHaveBeenCalledWith(
        PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
      );
      expect(mocks.startSubscriptionWithCrypto).toHaveBeenCalledWith(
        expect.objectContaining({
          isTrialRequested: true,
        }),
      );
      expect(getSignedPeriodStartDate(mocks)).toBe(
        1_700_000_000 + PRICE.trialPeriodDays * 86_400,
      );
    });

    it('does not request a trial when the price has no trial period even if the user is eligible', async () => {
      const { service, mocks } = setup({
        trialedProducts: [],
        pricing: {
          ...PRICING,
          products: [
            {
              name: PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
              prices: [{ ...PRICE, trialPeriodDays: 0 }],
            },
          ],
        },
      });
      mocks.isUserEligibleForTrial.mockResolvedValue(true);

      await service.startSubscriptionWithDelegation(START_REQUEST);

      expect(mocks.isUserEligibleForTrial).toHaveBeenCalledWith(
        PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
      );
      expect(mocks.startSubscriptionWithCrypto).toHaveBeenCalledWith(
        expect.objectContaining({
          isTrialRequested: false,
        }),
      );
    });

    it('defers the payment permission when a trial is requested', async () => {
      const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
      const { service, mocks } = setup({ trialedProducts: [] });

      await service.startSubscriptionWithDelegation(START_REQUEST);
      nowSpy.mockRestore();

      expect(getSignedPeriodStartDate(mocks)).toBe(
        1_700_000_000 + PRICE.trialPeriodDays * 86_400,
      );
    });
  });

  describe('checkMoneyAccountBalance', () => {
    it('reports sufficient balance when totalBalance covers unitAmount × cycles', async () => {
      const { service, mocks } = setup();

      const result = await service.checkMoneyAccountBalance({
        product: PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
        recurringInterval: RECURRING_INTERVALS.month,
        payerAddress: PAYER,
      });

      expect(mocks.fetchBalanceWithFallback).toHaveBeenCalledWith(PAYER);
      expect(result).toStrictEqual({
        hasSufficientBalance: true,
        balance: SUFFICIENT_BALANCE.totalBalance,
        requiredBalance: '30000000',
      });
    });

    it('reports insufficient balance when totalBalance is below the required amount', async () => {
      const { service } = setup({ balance: INSUFFICIENT_BALANCE });

      const result = await service.checkMoneyAccountBalance({
        product: PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
        recurringInterval: RECURRING_INTERVALS.month,
        payerAddress: PAYER,
      });

      expect(result).toStrictEqual({
        hasSufficientBalance: false,
        balance: INSUFFICIENT_BALANCE.totalBalance,
        requiredBalance: '30000000',
      });
    });

    it('is callable through the messenger', async () => {
      const { rootMessenger } = setup();

      const result = await rootMessenger.call(
        'SubscriptionDelegationService:checkMoneyAccountBalance',
        {
          product: PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
          recurringInterval: RECURRING_INTERVALS.month,
          payerAddress: PAYER,
        },
      );

      expect(result.hasSufficientBalance).toBe(true);
    });

    it('throws on invalid minimumFundingCycles', async () => {
      const pricing = {
        ...PRICING,
        products: [
          {
            ...PRICING.products[0],
            prices: [{ ...PRICE, minBillingCyclesForBalance: 0 }],
          },
        ],
      };
      const { service, mocks } = setup({ pricing });

      await expect(
        service.checkMoneyAccountBalance({
          product: PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
          recurringInterval: RECURRING_INTERVALS.month,
          payerAddress: PAYER,
        }),
      ).rejects.toThrow(
        SubscriptionDelegationServiceErrorMessage.InvalidMinimumFundingCycles,
      );
      expect(mocks.fetchBalanceWithFallback).not.toHaveBeenCalled();
    });
  });
});

describe('isSubscriptionChargeRetryable', () => {
  it('returns true for a paused crypto subscription', () => {
    expect(isSubscriptionChargeRetryable(buildStuckSubscription())).toBe(true);
  });

  it('returns true for past_due with a balance-failed invoice', () => {
    expect(
      isSubscriptionChargeRetryable(
        buildStuckSubscription({
          status: SUBSCRIPTION_STATUSES.pastDue,
          lastInvoice: BALANCE_FAILED_INVOICE,
        }),
      ),
    ).toBe(true);
  });

  it('returns true for active with a crypto error and a balance-failed invoice', () => {
    expect(
      isSubscriptionChargeRetryable(
        buildStuckSubscription({
          status: SUBSCRIPTION_STATUSES.active,
          lastInvoice: BALANCE_FAILED_INVOICE,
          cryptoError: CRYPTO_PAYMENT_METHOD_ERRORS.INSUFFICIENT_BALANCE,
        }),
      ),
    ).toBe(true);
  });

  it('returns false for active without a crypto error', () => {
    expect(
      isSubscriptionChargeRetryable(
        buildStuckSubscription({
          status: SUBSCRIPTION_STATUSES.active,
          lastInvoice: BALANCE_FAILED_INVOICE,
        }),
      ),
    ).toBe(false);
  });

  it.each([
    ['without a last invoice', undefined],
    [
      'with a non-failed invoice',
      {
        ...BALANCE_FAILED_INVOICE,
        status: INVOICE_PAYMENT_STATUSES.PROCESSING,
      },
    ],
    [
      'with a non-balance error code',
      {
        ...BALANCE_FAILED_INVOICE,
        errorCode: CRYPTO_PAYMENT_ERRORS.RECIPIENT_NOT_ALLOWLISTED,
      },
    ],
  ])('returns false for past_due %s', (_, lastInvoice) => {
    expect(
      isSubscriptionChargeRetryable(
        buildStuckSubscription({
          status: SUBSCRIPTION_STATUSES.pastDue,
          lastInvoice,
        }),
      ),
    ).toBe(false);
  });

  it('returns true for paused with a balance-failed invoice', () => {
    expect(
      isSubscriptionChargeRetryable(
        buildStuckSubscription({
          lastInvoice: BALANCE_FAILED_INVOICE,
        }),
      ),
    ).toBe(true);
  });

  it.each([
    [
      'with a processing invoice',
      {
        ...BALANCE_FAILED_INVOICE,
        status: INVOICE_PAYMENT_STATUSES.PROCESSING,
      },
    ],
    [
      'with a non-balance failure',
      {
        ...BALANCE_FAILED_INVOICE,
        errorCode: CRYPTO_PAYMENT_ERRORS.EXCEEDS_DELEGATION_ALLOWANCE,
      },
    ],
  ])('returns false for paused %s', (_, lastInvoice) => {
    expect(
      isSubscriptionChargeRetryable(
        buildStuckSubscription({
          lastInvoice,
        }),
      ),
    ).toBe(false);
  });

  it('returns true for past_due with a balance-failed invoice when cancelAtPeriodEnd is set', () => {
    expect(
      isSubscriptionChargeRetryable({
        ...buildStuckSubscription({
          status: SUBSCRIPTION_STATUSES.pastDue,
          lastInvoice: BALANCE_FAILED_INVOICE,
        }),
        cancelAtPeriodEnd: true,
      }),
    ).toBe(true);
  });

  it('returns false for a card payment method', () => {
    expect(
      isSubscriptionChargeRetryable({
        ...buildStuckSubscription(),
        paymentMethod: {
          type: PAYMENT_TYPES.byCard,
          card: { brand: 'visa', last4: '4242' },
        },
      }),
    ).toBe(false);
  });

  it.each([SUBSCRIPTION_STATUSES.canceled, SUBSCRIPTION_STATUSES.trialing])(
    'returns false for status %s',
    (status) => {
      expect(
        isSubscriptionChargeRetryable(
          buildStuckSubscription({
            status,
            lastInvoice: BALANCE_FAILED_INVOICE,
          }),
        ),
      ).toBe(false);
    },
  );
});

describe('SubscriptionDelegationService charge retry', () => {
  const CHARGE_RETRY_INTERVAL = 5 * 60 * 1000;

  const DEPOSIT_RECHECK_DELAY = 90 * 1000;

  const EXPECTED_RETRY_REQUEST = { subscriptionId: 'sub_123' };

  type RootMessenger = ReturnType<typeof setup>['rootMessenger'];

  function publishConfirmed(
    rootMessenger: RootMessenger,
    {
      type = TransactionType.moneyAccountDeposit,
      status = TransactionStatus.confirmed,
      nestedTransactions,
    }: {
      type?: TransactionType;
      status?: TransactionStatus;
      nestedTransactions?: { type: TransactionType }[];
    } = {},
  ): void {
    rootMessenger.publish('TransactionController:transactionConfirmed', {
      id: 'tx-1',
      type,
      status,
      nestedTransactions,
    } as TransactionMeta);
  }

  function publishSubscriptionState(
    rootMessenger: RootMessenger,
    subscriptions: Subscription[],
  ): void {
    rootMessenger.publish(
      'SubscriptionController:stateChanged',
      { subscriptions } as unknown as SubscriptionControllerState,
      [],
    );
  }

  function publishSignedIn(
    rootMessenger: RootMessenger,
    isSignedIn: boolean,
  ): void {
    rootMessenger.publish(
      'AuthenticationController:stateChanged',
      { isSignedIn },
      [],
    );
  }

  function publishBalanceCacheUpdated(
    rootMessenger: RootMessenger,
    {
      event = 'MoneyAccountBalanceService:cacheUpdated',
      objectType = 'query',
      type = 'updated',
      hash = `["MoneyAccountBalanceService:getMoneyAccountBalance","${PAYER}"]`,
    }: {
      event?:
        | 'MoneyAccountBalanceService:cacheUpdated'
        | 'MoneyAccountApiDataService:cacheUpdated';
      objectType?: 'query' | 'mutation';
      type?: 'added' | 'updated' | 'removed';
      hash?: string;
    } = {},
  ): void {
    const payload = (
      type === 'removed'
        ? { objectType, type, hash, state: null }
        : { objectType, type, hash, state: { mutations: [], queries: [] } }
    ) as DataServiceCacheUpdatedPayload;
    rootMessenger.publish(event, payload);
  }

  function setCachedSubscriptions(
    mocks: Mocks,
    subscriptions: Subscription[],
  ): void {
    mocks.getSubscriptionState.mockReturnValue({
      trialedProducts: [],
      subscriptions,
    });
  }

  async function flush(): Promise<void> {
    await vi.advanceTimersByTimeAsync(0);
  }

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('triggers', () => {
    it.each([
      TransactionType.moneyAccountDeposit,
      TransactionType.membershipSubscription,
    ])('retries the charge after a confirmed %s', async (type) => {
      const { rootMessenger, mocks } = setup({
        cachedSubscriptions: [buildStuckSubscription()],
      });

      publishConfirmed(rootMessenger, { type });
      await flush();

      expect(mocks.retryCryptoCharge).toHaveBeenCalledTimes(1);
      expect(mocks.retryCryptoCharge.mock.calls[0][0]).toStrictEqual(
        EXPECTED_RETRY_REQUEST,
      );
    });

    it('sends retryCryptoCharge when the deposit is nested in a batch', async () => {
      const { rootMessenger, mocks } = setup({
        cachedSubscriptions: [buildStuckSubscription()],
      });

      publishConfirmed(rootMessenger, {
        type: TransactionType.batch,
        nestedTransactions: [
          { type: TransactionType.tokenMethodApprove },
          { type: TransactionType.moneyAccountDeposit },
        ],
      });
      await flush();

      expect(mocks.retryCryptoCharge).toHaveBeenCalledTimes(1);
    });

    it('ignores other transaction types', async () => {
      const { rootMessenger, mocks } = setup({
        cachedSubscriptions: [buildStuckSubscription()],
      });

      publishConfirmed(rootMessenger, { type: TransactionType.simpleSend });
      await flush();

      expect(mocks.fetchBalanceWithFallback).not.toHaveBeenCalled();
      expect(mocks.retryCryptoCharge).not.toHaveBeenCalled();
    });

    it('ignores transactions that are not confirmed', async () => {
      const { rootMessenger, mocks } = setup({
        cachedSubscriptions: [buildStuckSubscription()],
      });

      publishConfirmed(rootMessenger, { status: TransactionStatus.failed });
      await flush();

      expect(mocks.retryCryptoCharge).not.toHaveBeenCalled();
    });

    it('requests a fresh balance on deposit and a normal read on the 90s re-check', async () => {
      const { rootMessenger, mocks } = setup({
        cachedSubscriptions: [buildStuckSubscription()],
      });
      mocks.fetchBalanceWithFallback
        .mockResolvedValueOnce(INSUFFICIENT_BALANCE)
        .mockResolvedValueOnce(SUFFICIENT_BALANCE);

      publishConfirmed(rootMessenger);
      await flush();

      expect(mocks.fetchBalanceWithFallback).toHaveBeenNthCalledWith(1, PAYER, {
        fresh: true,
      });

      await vi.advanceTimersByTimeAsync(DEPOSIT_RECHECK_DELAY);

      expect(mocks.fetchBalanceWithFallback).toHaveBeenNthCalledWith(2, PAYER);
      expect(mocks.retryCryptoCharge).toHaveBeenCalledTimes(1);
    });

    it.each([
      [
        'MoneyAccountBalanceService:cacheUpdated',
        `["MoneyAccountBalanceService:getMoneyAccountBalance","${PAYER}"]`,
      ],
      [
        'MoneyAccountApiDataService:cacheUpdated',
        `["MoneyAccountApiDataService:fetchPositions","${PAYER.toLowerCase()}"]`,
      ],
    ] as const)(
      'retries the charge when %s fires for the payer after a short check',
      async (event, hash) => {
        const { service, rootMessenger, mocks } = setup({
          cachedSubscriptions: [buildStuckSubscription()],
        });
        mocks.fetchBalanceWithFallback
          .mockResolvedValueOnce(INSUFFICIENT_BALANCE)
          .mockResolvedValueOnce(SUFFICIENT_BALANCE);

        service.init();
        await flush();
        expect(mocks.retryCryptoCharge).not.toHaveBeenCalled();

        publishBalanceCacheUpdated(rootMessenger, { event, hash });
        await flush();

        expect(mocks.retryCryptoCharge).toHaveBeenCalledTimes(1);
        expect(mocks.retryCryptoCharge.mock.calls[0][0]).toStrictEqual(
          EXPECTED_RETRY_REQUEST,
        );
      },
    );

    it('ignores cache updates before any short check', async () => {
      const { rootMessenger, mocks } = setup({
        cachedSubscriptions: [buildStuckSubscription()],
      });

      publishBalanceCacheUpdated(rootMessenger);
      await flush();

      expect(mocks.fetchBalanceWithFallback).not.toHaveBeenCalled();
      expect(mocks.retryCryptoCharge).not.toHaveBeenCalled();
    });

    it('ignores cache updates for other addresses, removals, and mutations', async () => {
      const { service, rootMessenger, mocks } = setup({
        cachedSubscriptions: [buildStuckSubscription()],
      });
      mocks.fetchBalanceWithFallback.mockResolvedValue(INSUFFICIENT_BALANCE);

      service.init();
      await flush();
      mocks.fetchBalanceWithFallback.mockClear();

      publishBalanceCacheUpdated(rootMessenger, {
        hash: '["MoneyAccountBalanceService:getMoneyAccountBalance","0x9999999999999999999999999999999999999999"]',
      });
      publishBalanceCacheUpdated(rootMessenger, { type: 'removed' });
      publishBalanceCacheUpdated(rootMessenger, { objectType: 'mutation' });
      await flush();

      expect(mocks.fetchBalanceWithFallback).not.toHaveBeenCalled();
    });

    it('ignores cache updates after a failed charge', async () => {
      const { service, rootMessenger, mocks } = setup({
        cachedSubscriptions: [buildStuckSubscription()],
      });
      mocks.retryCryptoCharge.mockRejectedValueOnce(new Error('charge failed'));

      service.init();
      await flush();
      expect(mocks.retryCryptoCharge).toHaveBeenCalledTimes(1);
      mocks.fetchBalanceWithFallback.mockClear();

      publishBalanceCacheUpdated(rootMessenger);
      await flush();

      expect(mocks.fetchBalanceWithFallback).not.toHaveBeenCalled();
      expect(mocks.retryCryptoCharge).toHaveBeenCalledTimes(1);
    });

    it('does not self-trigger when fetchBalanceWithFallback publishes cacheUpdated', async () => {
      const { service, rootMessenger, mocks } = setup({
        cachedSubscriptions: [buildStuckSubscription()],
      });
      mocks.fetchBalanceWithFallback.mockImplementation(async () => {
        publishBalanceCacheUpdated(rootMessenger);
        return INSUFFICIENT_BALANCE;
      });

      service.init();
      await flush();

      expect(mocks.fetchBalanceWithFallback).toHaveBeenCalledTimes(1);
    });

    it('reconciles on init when the wallet is already unlocked', async () => {
      const { service, mocks } = setup({
        cachedSubscriptions: [buildStuckSubscription()],
      });

      service.init();
      await flush();

      expect(mocks.retryCryptoCharge).toHaveBeenCalledTimes(1);
      expect(mocks.retryCryptoCharge.mock.calls[0][0]).toStrictEqual(
        EXPECTED_RETRY_REQUEST,
      );
    });

    it('does nothing on init while the wallet is locked', async () => {
      const { service, mocks } = setup({
        cachedSubscriptions: [buildStuckSubscription()],
        isUnlocked: false,
      });

      service.init();
      await flush();

      expect(mocks.fetchBalanceWithFallback).not.toHaveBeenCalled();
      expect(mocks.retryCryptoCharge).not.toHaveBeenCalled();
    });

    it('reconciles on unlock without a prior deposit', async () => {
      const { rootMessenger, mocks } = setup({
        cachedSubscriptions: [buildStuckSubscription()],
      });

      rootMessenger.publish('KeyringController:unlock');
      await flush();

      expect(mocks.retryCryptoCharge).toHaveBeenCalledTimes(1);
    });

    it('reconciles on sign-in after unlocking while signed out', async () => {
      const { rootMessenger, mocks } = setup({
        cachedSubscriptions: [buildStuckSubscription()],
        isSignedIn: false,
      });
      rootMessenger.publish('KeyringController:unlock');
      await flush();
      expect(mocks.retryCryptoCharge).not.toHaveBeenCalled();

      mocks.isSignedIn.mockReturnValue(true);
      publishSignedIn(rootMessenger, true);
      await flush();

      expect(mocks.retryCryptoCharge).toHaveBeenCalledTimes(1);
      expect(mocks.retryCryptoCharge.mock.calls[0][0]).toStrictEqual(
        EXPECTED_RETRY_REQUEST,
      );
    });

    it('does not reconcile on sign-out', async () => {
      const { rootMessenger, mocks } = setup({
        cachedSubscriptions: [buildStuckSubscription()],
        isSignedIn: false,
      });

      publishSignedIn(rootMessenger, false);
      await flush();

      expect(mocks.fetchBalanceWithFallback).not.toHaveBeenCalled();
      expect(mocks.retryCryptoCharge).not.toHaveBeenCalled();
    });

    it('reconciles when the cached Plus subscription changes', async () => {
      const subscription = buildStuckSubscription();
      const { rootMessenger, mocks } = setup({
        cachedSubscriptions: [subscription],
      });

      publishSubscriptionState(rootMessenger, [subscription]);
      await flush();

      expect(mocks.retryCryptoCharge).toHaveBeenCalledTimes(1);
    });

    it('does not reconcile when a state change leaves the Plus subscription unchanged', async () => {
      const subscription = buildStuckSubscription();
      const { rootMessenger, mocks } = setup({
        cachedSubscriptions: [subscription],
      });
      publishSubscriptionState(rootMessenger, [subscription]);
      await flush();

      publishSubscriptionState(rootMessenger, [subscription]);
      await flush();

      expect(mocks.retryCryptoCharge).toHaveBeenCalledTimes(1);
    });
  });

  describe('guards', () => {
    it('does nothing while locked', async () => {
      const { rootMessenger, mocks } = setup({
        cachedSubscriptions: [buildStuckSubscription()],
        isUnlocked: false,
      });

      publishConfirmed(rootMessenger);
      await flush();

      expect(mocks.fetchBalanceWithFallback).not.toHaveBeenCalled();
      expect(mocks.retryCryptoCharge).not.toHaveBeenCalled();
    });

    it('does nothing while signed out', async () => {
      const { rootMessenger, mocks } = setup({
        cachedSubscriptions: [buildStuckSubscription()],
        isSignedIn: false,
      });

      publishConfirmed(rootMessenger);
      await flush();

      expect(mocks.fetchBalanceWithFallback).not.toHaveBeenCalled();
      expect(mocks.retryCryptoCharge).not.toHaveBeenCalled();
    });

    it('does nothing without a Plus subscription', async () => {
      const { rootMessenger, mocks } = setup({
        cachedSubscriptions: [
          buildSubscription(SUBSCRIPTION_STATUSES.paused, PRODUCT_TYPES.SHIELD),
        ],
      });

      publishConfirmed(rootMessenger);
      await flush();

      expect(mocks.fetchBalanceWithFallback).not.toHaveBeenCalled();
    });

    it('does nothing when the subscription is not retryable', async () => {
      const { rootMessenger, mocks } = setup({
        cachedSubscriptions: [
          buildStuckSubscription({ status: SUBSCRIPTION_STATUSES.active }),
        ],
      });

      publishConfirmed(rootMessenger);
      await flush();

      expect(mocks.fetchBalanceWithFallback).not.toHaveBeenCalled();
      expect(mocks.retryCryptoCharge).not.toHaveBeenCalled();
    });

    it('retries when billingCycles is missing', async () => {
      const { rootMessenger, mocks } = setup({
        cachedSubscriptions: [
          { ...buildStuckSubscription(), billingCycles: undefined },
        ],
      });

      publishConfirmed(rootMessenger);
      await flush();

      expect(mocks.retryCryptoCharge).toHaveBeenCalledTimes(1);
    });

    it('does not refresh subscriptions after a skipped run', async () => {
      const { rootMessenger, mocks } = setup({
        cachedSubscriptions: [buildStuckSubscription()],
        balance: INSUFFICIENT_BALANCE,
      });

      publishConfirmed(rootMessenger);
      await flush();

      expect(mocks.getSubscriptions).not.toHaveBeenCalled();
    });
  });

  describe('balance timer', () => {
    it('skips the charge while the balance is short and charges on a later tick', async () => {
      const { rootMessenger, mocks } = setup({
        cachedSubscriptions: [buildStuckSubscription()],
        balance: INSUFFICIENT_BALANCE,
      });

      publishConfirmed(rootMessenger);
      await flush();
      expect(mocks.retryCryptoCharge).not.toHaveBeenCalled();

      mocks.fetchBalanceWithFallback.mockResolvedValue(SUFFICIENT_BALANCE);
      await vi.advanceTimersByTimeAsync(CHARGE_RETRY_INTERVAL);

      expect(mocks.fetchBalanceWithFallback).toHaveBeenCalledTimes(2);
      expect(mocks.retryCryptoCharge).toHaveBeenCalledTimes(1);
    });

    it('re-checks when the balance read fails', async () => {
      const { rootMessenger, mocks } = setup({
        cachedSubscriptions: [buildStuckSubscription()],
      });
      mocks.fetchBalanceWithFallback.mockRejectedValueOnce(new Error('rpc'));

      publishConfirmed(rootMessenger);
      await flush();
      expect(mocks.retryCryptoCharge).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(CHARGE_RETRY_INTERVAL);

      expect(mocks.retryCryptoCharge).toHaveBeenCalledTimes(1);
    });

    it('does not re-check after a charge was sent', async () => {
      const { rootMessenger, mocks } = setup({
        cachedSubscriptions: [buildStuckSubscription()],
      });

      publishConfirmed(rootMessenger);
      await flush();
      await vi.advanceTimersByTimeAsync(CHARGE_RETRY_INTERVAL * 3);

      expect(mocks.fetchBalanceWithFallback).toHaveBeenCalledTimes(1);
      expect(mocks.retryCryptoCharge).toHaveBeenCalledTimes(1);
    });

    it('stops re-checking once locked', async () => {
      const { rootMessenger, mocks } = setup({
        cachedSubscriptions: [buildStuckSubscription()],
        balance: INSUFFICIENT_BALANCE,
      });
      publishConfirmed(rootMessenger);
      await flush();

      mocks.getKeyringState.mockReturnValue({ isUnlocked: false });
      await vi.advanceTimersByTimeAsync(CHARGE_RETRY_INTERVAL * 3);

      expect(mocks.fetchBalanceWithFallback).toHaveBeenCalledTimes(1);
    });

    it('stops re-checking once the subscription is no longer stuck', async () => {
      const { rootMessenger, mocks } = setup({
        cachedSubscriptions: [buildStuckSubscription()],
        balance: INSUFFICIENT_BALANCE,
      });
      publishConfirmed(rootMessenger);
      await flush();

      setCachedSubscriptions(mocks, [
        buildStuckSubscription({ status: SUBSCRIPTION_STATUSES.active }),
      ]);
      await vi.advanceTimersByTimeAsync(CHARGE_RETRY_INTERVAL * 3);

      expect(mocks.fetchBalanceWithFallback).toHaveBeenCalledTimes(1);
    });

    it('keeps a single timer across triggers', async () => {
      const { rootMessenger, mocks } = setup({
        cachedSubscriptions: [buildStuckSubscription()],
        balance: INSUFFICIENT_BALANCE,
      });
      publishConfirmed(rootMessenger);
      await flush();
      rootMessenger.publish('KeyringController:unlock');
      await flush();

      await vi.advanceTimersByTimeAsync(CHARGE_RETRY_INTERVAL);

      expect(mocks.fetchBalanceWithFallback).toHaveBeenCalledTimes(3);
    });

    it('re-checks shortly after a deposit when the first balance read is stale', async () => {
      const { rootMessenger, mocks } = setup({
        cachedSubscriptions: [buildStuckSubscription()],
        balance: INSUFFICIENT_BALANCE,
      });
      publishConfirmed(rootMessenger);
      await flush();

      mocks.fetchBalanceWithFallback.mockResolvedValue(SUFFICIENT_BALANCE);
      await vi.advanceTimersByTimeAsync(DEPOSIT_RECHECK_DELAY);

      expect(mocks.retryCryptoCharge).toHaveBeenCalledTimes(1);
    });

    it('keeps the post-deposit re-check when another trigger runs first', async () => {
      const { rootMessenger, mocks } = setup({
        cachedSubscriptions: [buildStuckSubscription()],
        balance: INSUFFICIENT_BALANCE,
      });
      publishConfirmed(rootMessenger);
      await flush();
      rootMessenger.publish('KeyringController:unlock');
      await flush();

      mocks.fetchBalanceWithFallback.mockResolvedValue(SUFFICIENT_BALANCE);
      await vi.advanceTimersByTimeAsync(DEPOSIT_RECHECK_DELAY);

      expect(mocks.retryCryptoCharge).toHaveBeenCalledTimes(1);
    });

    it('drops the post-deposit re-check when the subscription is not stuck', async () => {
      const { rootMessenger } = setup({
        cachedSubscriptions: [
          buildStuckSubscription({ status: SUBSCRIPTION_STATUSES.active }),
        ],
      });

      publishConfirmed(rootMessenger);
      await flush();

      expect(vi.getTimerCount()).toBe(0);
    });

    it('re-checks on the configured chargeRetryInterval', async () => {
      const chargeRetryInterval = CHARGE_RETRY_INTERVAL * 2;
      const { rootMessenger, mocks } = setup({
        cachedSubscriptions: [buildStuckSubscription()],
        balance: INSUFFICIENT_BALANCE,
        chargeRetryInterval,
      });
      rootMessenger.publish('KeyringController:unlock');
      await flush();

      await vi.advanceTimersByTimeAsync(chargeRetryInterval - 1);
      expect(mocks.fetchBalanceWithFallback).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(1);
      expect(mocks.fetchBalanceWithFallback).toHaveBeenCalledTimes(2);
    });
  });

  describe('pricing', () => {
    it('uses cached pricing without fetching it', async () => {
      const { rootMessenger, mocks } = setup({
        cachedSubscriptions: [buildStuckSubscription()],
        cachedPricing: PRICING,
      });

      rootMessenger.publish('KeyringController:unlock');
      await flush();

      expect(mocks.getPricing).not.toHaveBeenCalled();
      expect(mocks.retryCryptoCharge).toHaveBeenCalledTimes(1);
    });

    it('fetches pricing when none is cached', async () => {
      const { rootMessenger, mocks } = setup({
        cachedSubscriptions: [buildStuckSubscription()],
      });

      rootMessenger.publish('KeyringController:unlock');
      await flush();

      expect(mocks.getPricing).toHaveBeenCalledTimes(1);
      expect(mocks.retryCryptoCharge).toHaveBeenCalledTimes(1);
    });
  });

  describe('charge', () => {
    it('flags the charge retry as in progress only while the charge is sent', async () => {
      const { rootMessenger, mocks } = setup({
        cachedSubscriptions: [buildStuckSubscription()],
      });
      mocks.retryCryptoCharge.mockImplementationOnce(async () => {
        expect(mocks.setChargeRetryInProgress.mock.calls).toStrictEqual([
          [true],
        ]);
        return [];
      });

      publishConfirmed(rootMessenger);
      await flush();

      expect(mocks.setChargeRetryInProgress.mock.calls).toStrictEqual([
        [true],
        [false],
      ]);
    });

    it('clears the in-progress flag after a failed charge and its refresh', async () => {
      const { rootMessenger, mocks } = setup({
        cachedSubscriptions: [buildStuckSubscription()],
      });
      mocks.retryCryptoCharge.mockRejectedValueOnce(new Error('400'));
      mocks.getSubscriptions.mockImplementationOnce(async () => {
        expect(mocks.setChargeRetryInProgress).toHaveBeenLastCalledWith(true);
        return [];
      });

      publishConfirmed(rootMessenger);
      await flush();

      expect(mocks.getSubscriptions).toHaveBeenCalledTimes(1);
      expect(mocks.setChargeRetryInProgress).toHaveBeenLastCalledWith(false);
    });

    it('does not flag a retry while the balance is short', async () => {
      const { rootMessenger, mocks } = setup({
        cachedSubscriptions: [buildStuckSubscription()],
        balance: INSUFFICIENT_BALANCE,
      });

      publishConfirmed(rootMessenger);
      await flush();

      expect(mocks.setChargeRetryInProgress).not.toHaveBeenCalled();
    });

    it('logs a failed charge, refreshes subscriptions, and does not throw', async () => {
      const { rootMessenger, mocks } = setup({
        cachedSubscriptions: [buildStuckSubscription()],
      });
      mocks.retryCryptoCharge.mockRejectedValueOnce(new Error('400'));

      publishConfirmed(rootMessenger);
      await flush();

      expect(mocks.retryCryptoCharge).toHaveBeenCalledTimes(1);
      expect(mocks.getSubscriptions).toHaveBeenCalledTimes(1);
    });

    it('swallows a failed refresh after a failed charge', async () => {
      const { rootMessenger, mocks } = setup({
        cachedSubscriptions: [buildStuckSubscription()],
      });
      mocks.retryCryptoCharge.mockRejectedValueOnce(new Error('400'));
      mocks.getSubscriptions.mockRejectedValueOnce(new Error('network'));

      publishConfirmed(rootMessenger);
      await flush();

      expect(mocks.getSubscriptions).toHaveBeenCalledTimes(1);
    });

    it('does not refresh subscriptions after a successful charge', async () => {
      const { rootMessenger, mocks } = setup({
        cachedSubscriptions: [buildStuckSubscription()],
      });

      publishConfirmed(rootMessenger);
      await flush();

      expect(mocks.getSubscriptions).not.toHaveBeenCalled();
    });

    it('still retries on a later deposit after a failed charge', async () => {
      const { rootMessenger, mocks } = setup({
        cachedSubscriptions: [buildStuckSubscription()],
      });
      mocks.retryCryptoCharge.mockRejectedValueOnce(new Error('400'));
      publishConfirmed(rootMessenger);
      await flush();

      publishConfirmed(rootMessenger);
      await flush();

      expect(mocks.retryCryptoCharge).toHaveBeenCalledTimes(2);
    });

    it('re-checks on the interval after a failed charge', async () => {
      const { rootMessenger, mocks } = setup({
        cachedSubscriptions: [buildStuckSubscription()],
      });
      mocks.retryCryptoCharge.mockRejectedValueOnce(new Error('network'));
      publishConfirmed(rootMessenger);
      await flush();
      expect(mocks.retryCryptoCharge).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(CHARGE_RETRY_INTERVAL);

      expect(mocks.retryCryptoCharge).toHaveBeenCalledTimes(2);
    });

    it('keeps the post-deposit re-check when the charge in flight fails', async () => {
      const { rootMessenger, mocks } = setup({
        cachedSubscriptions: [buildStuckSubscription()],
      });
      mocks.retryCryptoCharge.mockImplementationOnce(async () => {
        publishConfirmed(rootMessenger);
        throw new Error('400');
      });
      rootMessenger.publish('KeyringController:unlock');
      await flush();
      expect(mocks.retryCryptoCharge).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(DEPOSIT_RECHECK_DELAY);

      expect(mocks.retryCryptoCharge).toHaveBeenCalledTimes(2);
    });

    it.each([SUBSCRIPTION_STATUSES.pastDue, SUBSCRIPTION_STATUSES.paused])(
      'does not charge again when a state change follows the charge (%s)',
      async (status) => {
        const { rootMessenger, mocks } = setup({
          cachedSubscriptions: [
            buildStuckSubscription({
              status,
              lastInvoice: BALANCE_FAILED_INVOICE,
            }),
          ],
        });
        publishConfirmed(rootMessenger);
        await flush();

        const collecting = buildStuckSubscription({
          status,
          lastInvoice: {
            ...BALANCE_FAILED_INVOICE,
            status: INVOICE_PAYMENT_STATUSES.PROCESSING,
          },
        });
        setCachedSubscriptions(mocks, [collecting]);
        publishSubscriptionState(rootMessenger, [collecting]);
        await flush();

        expect(mocks.retryCryptoCharge).toHaveBeenCalledTimes(1);
      },
    );

    it.each([SUBSCRIPTION_STATUSES.pastDue, SUBSCRIPTION_STATUSES.paused])(
      'does not charge again when collection fails for a non-balance reason (%s)',
      async (status) => {
        const { rootMessenger, mocks } = setup({
          cachedSubscriptions: [
            buildStuckSubscription({
              status,
              lastInvoice: BALANCE_FAILED_INVOICE,
            }),
          ],
        });
        publishConfirmed(rootMessenger);
        await flush();

        const failed = buildStuckSubscription({
          status,
          lastInvoice: {
            ...BALANCE_FAILED_INVOICE,
            errorCode: CRYPTO_PAYMENT_ERRORS.EXCEEDS_DELEGATION_ALLOWANCE,
          },
        });
        setCachedSubscriptions(mocks, [failed]);
        publishSubscriptionState(rootMessenger, [failed]);
        await flush();

        expect(mocks.retryCryptoCharge).toHaveBeenCalledTimes(1);
      },
    );
  });

  describe('errors', () => {
    it('swallows unexpected errors and keeps handling later triggers', async () => {
      const { rootMessenger, mocks } = setup({
        cachedSubscriptions: [buildStuckSubscription()],
      });
      mocks.getKeyringState.mockImplementationOnce(() => {
        throw new Error('keyring unavailable');
      });

      publishConfirmed(rootMessenger);
      await flush();
      expect(mocks.retryCryptoCharge).not.toHaveBeenCalled();

      publishConfirmed(rootMessenger);
      await flush();

      expect(mocks.retryCryptoCharge).toHaveBeenCalledTimes(1);
    });
  });

  describe('concurrency', () => {
    it('runs once more after an in-flight retry when triggers arrive during it', async () => {
      const { rootMessenger, mocks } = setup({
        cachedSubscriptions: [buildStuckSubscription()],
        balance: INSUFFICIENT_BALANCE,
      });
      let resolveBalance: (value: typeof INSUFFICIENT_BALANCE) => void = () =>
        undefined;
      mocks.fetchBalanceWithFallback.mockReturnValueOnce(
        new Promise((resolve) => {
          resolveBalance = resolve;
        }),
      );

      publishConfirmed(rootMessenger);
      await flush();
      publishConfirmed(rootMessenger);
      rootMessenger.publish('KeyringController:unlock');
      resolveBalance(INSUFFICIENT_BALANCE);
      await flush();

      expect(mocks.fetchBalanceWithFallback).toHaveBeenCalledTimes(2);
    });

    it('does not charge again for triggers that arrive while a charge is sent', async () => {
      const stuck = buildStuckSubscription();
      const { rootMessenger, mocks } = setup({ cachedSubscriptions: [stuck] });
      mocks.retryCryptoCharge.mockImplementationOnce(async () => {
        // The controller refreshes subscriptions before the backend shows the
        // charge, so the cached subscription still looks retryable.
        publishSubscriptionState(rootMessenger, [{ ...stuck }]);
        return [];
      });

      publishConfirmed(rootMessenger);
      await flush();

      expect(mocks.retryCryptoCharge).toHaveBeenCalledTimes(1);
    });
  });

  describe('destroy', () => {
    it('clears the pending re-check', async () => {
      const { service, rootMessenger, mocks } = setup({
        cachedSubscriptions: [buildStuckSubscription()],
        balance: INSUFFICIENT_BALANCE,
      });
      publishConfirmed(rootMessenger);
      await flush();

      service.destroy();
      expect(vi.getTimerCount()).toBe(0);
      await vi.advanceTimersByTimeAsync(CHARGE_RETRY_INTERVAL * 3);

      expect(mocks.fetchBalanceWithFallback).toHaveBeenCalledTimes(1);
    });

    it('does not schedule a re-check from a run in flight at destroy', async () => {
      const { service, rootMessenger, mocks } = setup({
        cachedSubscriptions: [buildStuckSubscription()],
      });
      let resolveBalance: (value: typeof INSUFFICIENT_BALANCE) => void = () =>
        undefined;
      mocks.fetchBalanceWithFallback.mockReturnValueOnce(
        new Promise((resolve) => {
          resolveBalance = resolve;
        }),
      );
      publishConfirmed(rootMessenger);
      await flush();

      service.destroy();
      resolveBalance(INSUFFICIENT_BALANCE);
      await flush();
      expect(vi.getTimerCount()).toBe(0);
      await vi.advanceTimersByTimeAsync(CHARGE_RETRY_INTERVAL * 3);

      expect(mocks.fetchBalanceWithFallback).toHaveBeenCalledTimes(1);
      expect(mocks.retryCryptoCharge).not.toHaveBeenCalled();
    });

    it('ignores triggers after destroy', async () => {
      const { service, rootMessenger, mocks } = setup({
        cachedSubscriptions: [buildStuckSubscription()],
      });

      service.destroy();
      publishConfirmed(rootMessenger);
      await flush();

      expect(vi.getTimerCount()).toBe(0);
      expect(mocks.fetchBalanceWithFallback).not.toHaveBeenCalled();
    });
  });
});
