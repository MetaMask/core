import type { DelegationResponse } from '@metamask/authenticated-user-storage';
import { deriveStateFromMetadata } from '@metamask/base-controller';
import type {
  AddressIdentityResponse,
  ChompApiServiceVerifyDelegationAction,
  IntentEntry,
  MigrationStep,
} from '@metamask/chomp-api-service';
import { createRedeemerTerms } from '@metamask/delegation-core';
import { DELEGATOR_CONTRACTS } from '@metamask/delegation-deployments';
import type { KeyringControllerState } from '@metamask/keyring-controller';
import { Messenger, MOCK_ANY_NAMESPACE } from '@metamask/messenger';
import type {
  MockAnyNamespace,
  MessengerActions,
  MessengerEvents,
} from '@metamask/messenger';
import type { MoneyAccountVaultConfig } from '@metamask/money-account-utils';
import type { RemoteFeatureFlagControllerState } from '@metamask/remote-feature-flag-controller';
import { hexToNumber } from '@metamask/utils';
import type { Hex } from '@metamask/utils';
import { describe, it, expect, vi } from 'vitest';
import type { Mock } from 'vitest';

import type {
  MoneyAccountUpgradeControllerMessenger,
  MoneyAccountUpgradeControllerState,
  MoneyAccountUpgradeStepError,
} from './index.js';
import {
  MissingMoneyAccountVaultConfigError,
  MoneyAccountUpgradeController,
  getDefaultMoneyAccountUpgradeControllerState,
  isMoneyAccountUpgradeStepError,
  isTerminalMoneyAccountUpgradeError,
} from './index.js';

const MOCK_CHAIN_ID = '0x1' as Hex; // mainnet, supported in delegation-deployments@1.3.0
const UNSUPPORTED_CHAIN_ID = '0x539' as Hex; // 1337 — local dev, not in registry
const MOCK_ACCOUNT_ADDRESS =
  '0xabcdef1234567890abcdef1234567890abcdef12' as Hex;
const MOCK_PREDECESSOR_ADDRESS =
  '0xfedcba0987654321fedcba0987654321fedcba09' as Hex;
const MOCK_BORING_VAULT_ADDRESS =
  '0xA20f97813014129E7609171d2D3AA3da5206259e' as Hex;

const VAULT_CONFIG: MoneyAccountVaultConfig = {
  chainId: MOCK_CHAIN_ID,
  boringVault: MOCK_BORING_VAULT_ADDRESS,
  tellerAddress: '0x2D49EA58A4C70b62c8B56DE971310d9e999c8117',
  accountantAddress: '0x7382c5b8B51B8C4f127B3123C1039581BAA5A06B',
  lensAddress: '0xA816ECd922de94c6879AD23B9A884dB257F20947',
  underlyingToken: '0xacA92E438df0B2401fF60dA7E4337B687a2435DA',
};

// The same vault, but published under a fresher flag payload with a different
// vmUSD token address — must be treated as a config change.
const CHANGED_VAULT_CONFIG: MoneyAccountVaultConfig = {
  ...VAULT_CONFIG,
  underlyingToken: '0x1111111111111111111111111111111111111111',
};

const MOCK_PREMIUM_BORING_VAULT_ADDRESS =
  '0x6666666666666666666666666666666666666666' as Hex;

const PREMIUM_VAULT_CONFIG = {
  ...VAULT_CONFIG,
  boringVault: MOCK_PREMIUM_BORING_VAULT_ADDRESS,
};

// CHOMP-API-derived values.
const MOCK_DELEGATE_ADDRESS =
  '0x1111111111111111111111111111111111111111' as Hex;
const MOCK_MUSD_TOKEN_ADDRESS =
  '0x3333333333333333333333333333333333333333' as Hex;
const MOCK_VEDA_VAULT_ADAPTER_ADDRESS =
  '0x4444444444444444444444444444444444444444' as Hex;
const MOCK_PREMIUM_VEDA_VAULT_ADAPTER_ADDRESS =
  '0x5555555555555555555555555555555555555555' as Hex;

// Delegation Framework deployment for mainnet @ 1.3.0 — the controller resolves
// these from `@metamask/delegation-deployments` rather than accepting them via
// the vault config. We re-read from the same source here so the test does not
// drift if the deployment registry is bumped.
const MAINNET_CONTRACTS =
  DELEGATOR_CONTRACTS['1.3.0'][hexToNumber(MOCK_CHAIN_ID)];

const MOCK_MUSD_DELEGATION_HASH: Hex = `0x${'ee'.repeat(32)}`;
const MOCK_VMUSD_DELEGATION_HASH: Hex = `0x${'ff'.repeat(32)}`;

/**
 * Builds a stored vault delegation from the account to CHOMP's delegate,
 * redeemed by the base vault adapter.
 *
 * @param tokenAddress - The delegated token.
 * @param delegationHash - The delegation hash.
 * @returns A `DelegationResponse`.
 */
function storedDelegation(
  tokenAddress: Hex,
  delegationHash: Hex,
): DelegationResponse {
  return {
    signedDelegation: {
      delegate: MOCK_DELEGATE_ADDRESS,
      delegator: MOCK_ACCOUNT_ADDRESS,
      authority: `0x${'ff'.repeat(32)}`,
      caveats: [
        {
          enforcer: MAINNET_CONTRACTS.RedeemerEnforcer,
          terms: createRedeemerTerms({
            redeemers: [MOCK_VEDA_VAULT_ADAPTER_ADDRESS],
          }),
          args: '0x',
        },
      ],
      salt: `0x${'42'.repeat(32)}`,
      signature: `0x${'cd'.repeat(65)}`,
    },
    metadata: {
      delegationHash,
      chainIdHex: MOCK_CHAIN_ID,
      allowance: `0x${'f'.repeat(64)}`,
      tokenSymbol: 'mUSD',
      tokenAddress,
      type: 'cash-deposit',
    },
  };
}

/**
 * Builds a CHOMP intent for `delegationHash`.
 *
 * @param delegationHash - The delegation hash the intent references.
 * @param status - The intent status.
 * @returns An `IntentEntry`.
 */
function intent(
  delegationHash: Hex,
  status: IntentEntry['status'] = 'active',
): IntentEntry {
  return {
    account: MOCK_ACCOUNT_ADDRESS,
    delegationHash,
    chainId: MOCK_CHAIN_ID,
    status,
    metadata: {
      allowance: `0x${'f'.repeat(64)}`,
      tokenAddress: MOCK_MUSD_TOKEN_ADDRESS,
      tokenSymbol: 'mUSD',
      type: 'cash-deposit',
    },
  };
}

/**
 * Makes the storage and CHOMP mocks write through to in-memory lists, so
 * what the steps write is visible to later reads.
 *
 * @param mocks - The mocks from `setup()`.
 */
function makeAusAndChompWritable(mocks: Mocks): void {
  const delegations: DelegationResponse[] = [];
  const intents: IntentEntry[] = [];
  mocks.listDelegations.mockImplementation(async () => [...delegations]);
  mocks.createDelegation.mockImplementation(
    async (entry: DelegationResponse) => {
      delegations.push(entry);
    },
  );
  mocks.getIntentsByAddress.mockImplementation(async () => [...intents]);
  mocks.createIntents.mockImplementation(
    async (submitted: Omit<IntentEntry, 'status'>[]) => {
      intents.push(
        ...submitted.map((entry) => ({ ...entry, status: 'active' as const })),
      );
      return [];
    },
  );
}

/**
 * Sets up the mocks for an account that is already associated, delegated
 * on-chain, and has the base vault delegations with active intents.
 *
 * @param mocks - The mocks from `setup()`.
 */
function markBaseVaultReady(mocks: Mocks): void {
  mocks.getAssociatedAddresses.mockResolvedValue([
    { address: MOCK_ACCOUNT_ADDRESS },
  ]);
  mocks.providerRequest.mockImplementation(
    async ({ method }: { method: string }) => {
      if (method === 'eth_getCode') {
        return `0xef0100${MAINNET_CONTRACTS.EIP7702StatelessDeleGatorImpl.slice(2).toLowerCase()}`;
      }
      if (method === 'eth_getTransactionCount') {
        return '0x0';
      }
      throw new Error(`Unexpected RPC method: ${method}`);
    },
  );
  mocks.listDelegations.mockResolvedValue([
    storedDelegation(MOCK_MUSD_TOKEN_ADDRESS, MOCK_MUSD_DELEGATION_HASH),
    storedDelegation(MOCK_BORING_VAULT_ADDRESS, MOCK_VMUSD_DELEGATION_HASH),
  ]);
  mocks.getIntentsByAddress.mockResolvedValue([
    intent(MOCK_MUSD_DELEGATION_HASH),
    intent(MOCK_VMUSD_DELEGATION_HASH),
  ]);
}

const MOCK_SERVICE_DETAILS_RESPONSE = {
  auth: { message: 'CHOMP Authentication' },
  chains: {
    [MOCK_CHAIN_ID]: {
      autoDepositDelegate: MOCK_DELEGATE_ADDRESS,
      protocol: {
        vedaProtocol: {
          supportedTokens: [
            {
              tokenAddress: MOCK_MUSD_TOKEN_ADDRESS,
              tokenDecimals: 18,
            },
          ],
          adapterAddress: MOCK_VEDA_VAULT_ADAPTER_ADDRESS,
          intentTypes: ['cash-deposit', 'cash-withdrawal'] as const,
        },
        vedaPremiumProtocol: {
          supportedTokens: [
            {
              tokenAddress: MOCK_MUSD_TOKEN_ADDRESS,
              tokenDecimals: 18,
            },
            {
              tokenAddress: MOCK_PREMIUM_BORING_VAULT_ADDRESS,
              tokenDecimals: 18,
            },
          ],
          adapterAddress: MOCK_PREMIUM_VEDA_VAULT_ADAPTER_ADDRESS,
          intentTypes: [
            'cash-deposit-premium',
            'cash-withdrawal-premium',
          ] as const,
        },
      },
    },
  },
};

type AllActions = MessengerActions<MoneyAccountUpgradeControllerMessenger>;

type AllEvents = MessengerEvents<MoneyAccountUpgradeControllerMessenger>;

type RootMessenger = Messenger<MockAnyNamespace, AllActions, AllEvents>;

/**
 * Flush the microtask queue so scheduled bootstraps settle.
 */
const flushPromises = async (): Promise<void> => {
  await new Promise((resolve) => setImmediate(resolve));
};

type Mocks = {
  getServiceDetails: Mock;
  signPersonalMessage: Mock;
  createAddressChallenge: Mock;
  associateAddressV2: Mock;
  getAssociatedAddresses: Mock;
  getDerivedIdentityByAddress: Mock;
  createUpgrade: Mock;
  signEip7702Authorization: Mock;
  findNetworkClientIdByChainId: Mock;
  getNetworkClientById: Mock;
  providerRequest: Mock;
  listDelegations: Mock;
  createDelegation: Mock;
  signDelegation: Mock;
  verifyDelegation: Mock<ChompApiServiceVerifyDelegationAction['handler']>;
  getIntentsByAddress: Mock;
  createIntents: Mock;
  createIntentsV2: Mock;
  isEnabled: Mock;
  isEligible: Mock;
  ensureChainConfigured: Mock;
  onBootstrapError: Mock;
};

/**
 * The mutable gate state the messenger and hook mocks read on every call, so
 * tests can flip a gate and re-trigger a sync.
 */
type GateConfig = {
  isEnabled: boolean;
  isUnlocked: boolean;
  hasHdKeyring: boolean;
  isEligible: boolean;
  vaultConfig: unknown;
  premiumVaultConfig?: unknown;
};

function setup({
  state,
  isEnabled = true,
  isUnlocked = true,
  hasHdKeyring = true,
  isEligible = true,
  vaultConfig = VAULT_CONFIG,
  premiumVaultConfig,
  withOptionalHooks = true,
}: {
  state?: Partial<MoneyAccountUpgradeControllerState>;
  isEnabled?: boolean;
  isUnlocked?: boolean;
  hasHdKeyring?: boolean;
  isEligible?: boolean;
  vaultConfig?: unknown;
  premiumVaultConfig?: unknown;
  withOptionalHooks?: boolean;
} = {}): {
  controller: MoneyAccountUpgradeController;
  rootMessenger: RootMessenger;
  messenger: MoneyAccountUpgradeControllerMessenger;
  mocks: Mocks;
  config: GateConfig;
  bootstrap: () => Promise<void>;
  triggerFlagChange: () => Promise<void>;
  triggerKeyringChange: () => Promise<void>;
} {
  const config: GateConfig = {
    isEnabled,
    isUnlocked,
    hasHdKeyring,
    isEligible,
    vaultConfig,
    premiumVaultConfig,
  };

  // 65-byte signature — r (32 bytes) + s (32 bytes) + v = 0x1c (28).
  const signature = `0x${'1'.repeat(64)}${'2'.repeat(64)}1c`;

  // Default provider responses: account is a plain EOA with nonce 0.
  const providerRequest = vi
    .fn()
    .mockImplementation(async ({ method }: { method: string }) => {
      if (method === 'eth_getCode') {
        return '0x';
      }
      if (method === 'eth_getTransactionCount') {
        return '0x0';
      }
      throw new Error(`Unexpected RPC method: ${method}`);
    });

  const mocks: Mocks = {
    getServiceDetails: vi.fn().mockResolvedValue(MOCK_SERVICE_DETAILS_RESPONSE),
    signPersonalMessage: vi.fn().mockResolvedValue('0xdeadbeef'),
    createAddressChallenge: vi.fn().mockResolvedValue({
      challengeId: '7b1e6f0c-1f3a-4d2b-9c8e-2a4b6c8d0e1f',
      message: 'chomp.example.com wants you to sign in',
      expiresAt: '2026-04-21T12:05:00.000Z',
    }),
    associateAddressV2: vi.fn().mockResolvedValue({
      profileId: 'profile-1',
      address: MOCK_ACCOUNT_ADDRESS,
      status: 'created',
    }),
    getAssociatedAddresses: vi.fn().mockResolvedValue([]),
    getDerivedIdentityByAddress: vi.fn().mockResolvedValue(null),
    createUpgrade: vi.fn().mockResolvedValue({
      signerAddress: MOCK_ACCOUNT_ADDRESS,
      address: MAINNET_CONTRACTS.EIP7702StatelessDeleGatorImpl,
      chainId: MOCK_CHAIN_ID,
      nonce: '0x0',
      status: 'pending',
      createdAt: '2026-04-21T12:00:00.000Z',
    }),
    signEip7702Authorization: vi.fn().mockResolvedValue(signature),
    findNetworkClientIdByChainId: vi.fn().mockReturnValue('network-client-id'),
    getNetworkClientById: vi.fn().mockReturnValue({
      provider: { request: providerRequest },
    }),
    providerRequest,
    listDelegations: vi.fn().mockResolvedValue([]),
    createDelegation: vi.fn().mockResolvedValue(undefined),
    signDelegation: vi.fn().mockResolvedValue(`0x${'cd'.repeat(65)}`),
    verifyDelegation: vi
      .fn<ChompApiServiceVerifyDelegationAction['handler']>()
      .mockResolvedValue({ valid: true }),
    getIntentsByAddress: vi.fn().mockResolvedValue([]),
    createIntents: vi.fn().mockResolvedValue([]),
    createIntentsV2: vi.fn().mockResolvedValue([]),
    isEnabled: vi.fn().mockImplementation(() => config.isEnabled),
    isEligible: vi.fn().mockImplementation(async () => config.isEligible),
    ensureChainConfigured: vi.fn().mockResolvedValue(undefined),
    onBootstrapError: vi.fn(),
  };

  const rootMessenger = new Messenger<MockAnyNamespace, AllActions, AllEvents>({
    namespace: MOCK_ANY_NAMESPACE,
  });

  rootMessenger.registerActionHandler(
    'RemoteFeatureFlagController:getState',
    (): RemoteFeatureFlagControllerState =>
      ({
        remoteFeatureFlags: {
          moneyAccountVaultConfig: config.vaultConfig,
          moneyAccountPremiumVaultConfig: config.premiumVaultConfig,
        },
        cacheTimestamp: 0,
      }) as RemoteFeatureFlagControllerState,
  );
  rootMessenger.registerActionHandler(
    'KeyringController:getState',
    (): KeyringControllerState =>
      ({
        isUnlocked: config.isUnlocked,
        keyrings:
          config.isUnlocked && config.hasHdKeyring
            ? [{ type: 'HD Key Tree', accounts: [], metadata: { id: 'hd' } }]
            : [],
      }) as unknown as KeyringControllerState,
  );
  rootMessenger.registerActionHandler(
    'ChompApiService:getServiceDetails',
    mocks.getServiceDetails,
  );
  rootMessenger.registerActionHandler(
    'KeyringController:signPersonalMessage',
    mocks.signPersonalMessage,
  );
  rootMessenger.registerActionHandler(
    'ChompApiService:createAddressChallenge',
    mocks.createAddressChallenge,
  );
  rootMessenger.registerActionHandler(
    'ChompApiService:associateAddressV2',
    mocks.associateAddressV2,
  );
  rootMessenger.registerActionHandler(
    'ChompApiService:getDerivedIdentityByAddress',
    mocks.getDerivedIdentityByAddress,
  );
  rootMessenger.registerActionHandler(
    'ChompApiService:getAssociatedAddresses',
    mocks.getAssociatedAddresses,
  );
  rootMessenger.registerActionHandler(
    'ChompApiService:createUpgrade',
    mocks.createUpgrade,
  );
  rootMessenger.registerActionHandler(
    'KeyringController:signEip7702Authorization',
    mocks.signEip7702Authorization,
  );
  rootMessenger.registerActionHandler(
    'NetworkController:findNetworkClientIdByChainId',
    mocks.findNetworkClientIdByChainId,
  );
  rootMessenger.registerActionHandler(
    'NetworkController:getNetworkClientById',
    mocks.getNetworkClientById,
  );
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
    'ChompApiService:createIntentsV2',
    mocks.createIntentsV2,
  );

  const messenger: MoneyAccountUpgradeControllerMessenger = new Messenger({
    namespace: 'MoneyAccountUpgradeController',
    parent: rootMessenger,
  });

  rootMessenger.delegate({
    actions: [
      'ChompApiService:getServiceDetails',
      'KeyringController:getState',
      'KeyringController:signPersonalMessage',
      'ChompApiService:createAddressChallenge',
      'ChompApiService:associateAddressV2',
      'ChompApiService:getDerivedIdentityByAddress',
      'ChompApiService:getAssociatedAddresses',
      'ChompApiService:createUpgrade',
      'KeyringController:signEip7702Authorization',
      'NetworkController:findNetworkClientIdByChainId',
      'NetworkController:getNetworkClientById',
      'AuthenticatedUserStorageService:listDelegations',
      'AuthenticatedUserStorageService:createDelegation',
      'DelegationController:signDelegation',
      'ChompApiService:verifyDelegation',
      'ChompApiService:getIntentsByAddress',
      'ChompApiService:createIntents',
      'ChompApiService:createIntentsV2',
      'RemoteFeatureFlagController:getState',
    ],
    events: [
      'KeyringController:stateChange',
      'RemoteFeatureFlagController:stateChange',
    ],
    messenger,
  });

  const controller = new MoneyAccountUpgradeController({
    messenger,
    state,
    hooks: withOptionalHooks
      ? {
          isEnabled: mocks.isEnabled,
          isEligible: mocks.isEligible,
          ensureChainConfigured: mocks.ensureChainConfigured,
          onBootstrapError: mocks.onBootstrapError,
        }
      : { isEnabled: mocks.isEnabled },
  });

  const bootstrap = async (): Promise<void> => {
    controller.init();
    await flushPromises();
  };

  const triggerFlagChange = async (): Promise<void> => {
    rootMessenger.publish(
      'RemoteFeatureFlagController:stateChange',
      {} as RemoteFeatureFlagControllerState,
      [],
    );
    await flushPromises();
  };

  const triggerKeyringChange = async (): Promise<void> => {
    rootMessenger.publish(
      'KeyringController:stateChange',
      {} as KeyringControllerState,
      [],
    );
    await flushPromises();
  };

  return {
    controller,
    rootMessenger,
    messenger,
    mocks,
    config,
    bootstrap,
    triggerFlagChange,
    triggerKeyringChange,
  };
}

/**
 * Resets the call history of every mock in the bag, preserving their
 * configured implementations. Useful for asserting that a later
 * `upgradeAccount` call performs no work.
 *
 * @param mocks - The mocks bag from `setup`.
 */
function clearMockCalls(mocks: Mocks): void {
  for (const mock of Object.values(mocks)) {
    mock.mockClear();
  }
}

describe('MoneyAccountUpgradeController', () => {
  describe('constructor', () => {
    it('makes no messenger calls before init()', () => {
      const { mocks } = setup();

      expect(mocks.getServiceDetails).not.toHaveBeenCalled();
      expect(mocks.isEnabled).not.toHaveBeenCalled();
    });

    it('starts with the default empty state', () => {
      const { controller } = setup();

      expect(controller.state).toStrictEqual(
        getDefaultMoneyAccountUpgradeControllerState(),
      );
      expect(controller.state.upgradedAccounts).toStrictEqual({});
    });

    it('merges provided partial state with the defaults', () => {
      const status = { configFingerprint: 'fingerprint', completedAt: 123 };

      const { controller } = setup({
        state: { upgradedAccounts: { [MOCK_ACCOUNT_ADDRESS]: status } },
      });

      expect(
        controller.state.upgradedAccounts[MOCK_ACCOUNT_ADDRESS],
      ).toStrictEqual(status);
    });
  });

  describe('metadata', () => {
    it('includes the upgraded accounts in state logs', () => {
      const status = { configFingerprint: 'fingerprint', completedAt: 123 };
      const { controller } = setup({
        state: { upgradedAccounts: { [MOCK_ACCOUNT_ADDRESS]: status } },
      });

      expect(
        deriveStateFromMetadata(
          controller.state,
          controller.metadata,
          'includeInStateLogs',
        ),
      ).toStrictEqual({
        upgradedAccounts: { [MOCK_ACCOUNT_ADDRESS]: status },
      });
    });
  });

  describe('bootstrap gating', () => {
    it('bootstraps at init when the gates are open', async () => {
      const { mocks, bootstrap } = setup();

      await bootstrap();

      expect(mocks.getServiceDetails).toHaveBeenCalledWith([MOCK_CHAIN_ID]);
    });

    it('configures the chain before fetching service details', async () => {
      const order: string[] = [];
      const { mocks, bootstrap } = setup();
      mocks.ensureChainConfigured.mockImplementation(async () => {
        order.push('ensureChainConfigured');
      });
      mocks.getServiceDetails.mockImplementation(async () => {
        order.push('getServiceDetails');
        return MOCK_SERVICE_DETAILS_RESPONSE;
      });

      await bootstrap();

      expect(order).toStrictEqual([
        'ensureChainConfigured',
        'getServiceDetails',
      ]);
      expect(mocks.ensureChainConfigured).toHaveBeenCalledWith(VAULT_CONFIG);
    });

    it('is idempotent: a second init() does not re-subscribe or re-bootstrap', async () => {
      const { controller, mocks, bootstrap, triggerFlagChange } = setup();
      await bootstrap();
      const syncsAfterFirstInit = mocks.isEnabled.mock.calls.length;

      controller.init();
      await flushPromises();
      expect(mocks.isEnabled).toHaveBeenCalledTimes(syncsAfterFirstInit);

      await triggerFlagChange();
      expect(mocks.isEnabled).toHaveBeenCalledTimes(syncsAfterFirstInit + 1);
      expect(mocks.getServiceDetails).toHaveBeenCalledTimes(1);
    });

    it('does not bootstrap when the isEnabled hook returns false', async () => {
      const { mocks, bootstrap } = setup({ isEnabled: false });

      await bootstrap();

      expect(mocks.getServiceDetails).not.toHaveBeenCalled();
    });

    it('passes the current remote feature flags to the isEnabled hook', async () => {
      const { mocks, bootstrap } = setup();

      await bootstrap();

      expect(mocks.isEnabled).toHaveBeenCalledWith(
        expect.objectContaining({
          moneyAccountVaultConfig: VAULT_CONFIG,
        }),
      );
    });

    it('does not bootstrap while the wallet is locked', async () => {
      const { mocks, bootstrap } = setup({ isUnlocked: false });

      await bootstrap();

      expect(mocks.getServiceDetails).not.toHaveBeenCalled();
    });

    it('does not bootstrap while the keyring list has no HD keyring', async () => {
      const { mocks, bootstrap } = setup({ hasHdKeyring: false });

      await bootstrap();

      expect(mocks.getServiceDetails).not.toHaveBeenCalled();
    });

    it('bootstraps on unlock via the keyring state change', async () => {
      const { config, mocks, bootstrap, triggerKeyringChange } = setup({
        isUnlocked: false,
      });
      await bootstrap();
      expect(mocks.getServiceDetails).not.toHaveBeenCalled();

      config.isUnlocked = true;
      await triggerKeyringChange();

      expect(mocks.getServiceDetails).toHaveBeenCalledTimes(1);
    });

    it('bootstraps when the isEnabled hook flips to true on a flag change', async () => {
      const { config, mocks, bootstrap, triggerFlagChange } = setup({
        isEnabled: false,
      });
      await bootstrap();
      expect(mocks.getServiceDetails).not.toHaveBeenCalled();

      config.isEnabled = true;
      await triggerFlagChange();

      expect(mocks.getServiceDetails).toHaveBeenCalledTimes(1);
    });

    it('bootstraps when an external sync() reports a client gate reopened', async () => {
      const { config, controller, mocks, bootstrap } = setup({
        isEnabled: false,
      });
      await bootstrap();
      expect(mocks.getServiceDetails).not.toHaveBeenCalled();

      config.isEnabled = true;
      controller.sync();
      await flushPromises();

      expect(mocks.getServiceDetails).toHaveBeenCalledTimes(1);
    });

    it('does not bootstrap while ineligible, then bootstraps once eligible', async () => {
      const { config, mocks, bootstrap, triggerFlagChange } = setup({
        isEligible: false,
      });
      await bootstrap();

      expect(mocks.ensureChainConfigured).not.toHaveBeenCalled();
      expect(mocks.getServiceDetails).not.toHaveBeenCalled();

      config.isEligible = true;
      await triggerFlagChange();

      expect(mocks.ensureChainConfigured).toHaveBeenCalledTimes(1);
      expect(mocks.getServiceDetails).toHaveBeenCalledTimes(1);
    });

    it('skips the CHOMP call when the wallet locks while the chain is being configured', async () => {
      let resolveEnsure: (value?: unknown) => void = () => undefined;
      const { config, mocks, bootstrap, triggerKeyringChange } = setup();
      mocks.ensureChainConfigured
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              resolveEnsure = resolve;
            }),
        )
        .mockResolvedValue(undefined);

      await bootstrap();
      expect(mocks.ensureChainConfigured).toHaveBeenCalledTimes(1);

      config.isUnlocked = false;
      resolveEnsure();
      await flushPromises();

      expect(mocks.getServiceDetails).not.toHaveBeenCalled();

      config.isUnlocked = true;
      await triggerKeyringChange();

      expect(mocks.getServiceDetails).toHaveBeenCalledTimes(1);
    });

    it('skips the CHOMP call when isEnabled flips off while the chain is being configured', async () => {
      let resolveEnsure: (value?: unknown) => void = () => undefined;
      const { config, mocks, bootstrap, triggerFlagChange } = setup();
      mocks.ensureChainConfigured
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              resolveEnsure = resolve;
            }),
        )
        .mockResolvedValue(undefined);

      await bootstrap();

      config.isEnabled = false;
      resolveEnsure();
      await flushPromises();

      expect(mocks.getServiceDetails).not.toHaveBeenCalled();

      config.isEnabled = true;
      await triggerFlagChange();

      expect(mocks.getServiceDetails).toHaveBeenCalledTimes(1);
    });

    it('skips a chained run entirely when the wallet locks before it starts', async () => {
      let resolveServiceDetails: (value?: unknown) => void = () => undefined;
      const {
        config,
        mocks,
        bootstrap,
        triggerFlagChange,
        triggerKeyringChange,
      } = setup();
      mocks.getServiceDetails
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              resolveServiceDetails = resolve;
            }),
        )
        .mockResolvedValue(MOCK_SERVICE_DETAILS_RESPONSE);
      await bootstrap();

      config.vaultConfig = CHANGED_VAULT_CONFIG;
      await triggerFlagChange();
      config.isUnlocked = false;
      await triggerKeyringChange();
      resolveServiceDetails(MOCK_SERVICE_DETAILS_RESPONSE);
      await flushPromises();

      expect(mocks.isEligible).toHaveBeenCalledTimes(1);
      expect(mocks.ensureChainConfigured).toHaveBeenCalledTimes(1);
      expect(mocks.getServiceDetails).toHaveBeenCalledTimes(1);

      config.isUnlocked = true;
      await triggerKeyringChange();

      expect(mocks.ensureChainConfigured).toHaveBeenLastCalledWith(
        CHANGED_VAULT_CONFIG,
      );
      expect(mocks.getServiceDetails).toHaveBeenCalledTimes(2);
    });

    it('reports a missing vault config through onBootstrapError only once', async () => {
      const { mocks, bootstrap, triggerFlagChange } = setup({
        vaultConfig: null,
      });
      await bootstrap();
      await triggerFlagChange();
      await triggerFlagChange();

      expect(mocks.getServiceDetails).not.toHaveBeenCalled();
      expect(mocks.onBootstrapError).toHaveBeenCalledTimes(1);
      expect(mocks.onBootstrapError).toHaveBeenCalledWith(
        expect.any(MissingMoneyAccountVaultConfigError),
      );
    });

    it('reports a malformed vault config the same as a missing one', async () => {
      const { mocks, bootstrap } = setup({
        vaultConfig: { ...VAULT_CONFIG, chainId: 'not-hex' },
      });
      await bootstrap();

      expect(mocks.onBootstrapError).toHaveBeenCalledWith(
        expect.any(MissingMoneyAccountVaultConfigError),
      );
    });

    it('does not re-bootstrap when triggers repeat with the same config', async () => {
      const { mocks, bootstrap, triggerFlagChange, triggerKeyringChange } =
        setup();
      await bootstrap();
      await triggerFlagChange();
      await triggerKeyringChange();

      expect(mocks.getServiceDetails).toHaveBeenCalledTimes(1);
    });

    it('re-bootstraps when the vault config changes', async () => {
      const { config, mocks, bootstrap, triggerFlagChange } = setup();
      await bootstrap();

      config.vaultConfig = CHANGED_VAULT_CONFIG;
      await triggerFlagChange();

      expect(mocks.getServiceDetails).toHaveBeenCalledTimes(2);
    });

    it('serializes a config-change bootstrap after the in-flight one', async () => {
      let resolveFirst: (value?: unknown) => void = () => undefined;
      const { config, mocks, bootstrap, triggerFlagChange } = setup();
      mocks.getServiceDetails
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              resolveFirst = resolve;
            }),
        )
        .mockResolvedValue(MOCK_SERVICE_DETAILS_RESPONSE);

      await bootstrap();
      config.vaultConfig = CHANGED_VAULT_CONFIG;
      await triggerFlagChange();
      expect(mocks.getServiceDetails).toHaveBeenCalledTimes(1);

      resolveFirst(MOCK_SERVICE_DETAILS_RESPONSE);
      await flushPromises();

      expect(mocks.getServiceDetails).toHaveBeenCalledTimes(2);
    });

    it('keeps a newer scheduled config when the superseded bootstrap fails', async () => {
      let rejectFirst: (error: Error) => void = () => undefined;
      const { config, mocks, bootstrap, triggerFlagChange } = setup();
      mocks.getServiceDetails
        .mockImplementationOnce(
          () =>
            new Promise((_resolve, reject) => {
              rejectFirst = reject;
            }),
        )
        .mockResolvedValue(MOCK_SERVICE_DETAILS_RESPONSE);

      await bootstrap();
      config.vaultConfig = CHANGED_VAULT_CONFIG;
      await triggerFlagChange();

      rejectFirst(new Error('CHOMP outage'));
      await flushPromises();
      expect(mocks.getServiceDetails).toHaveBeenCalledTimes(2);

      // The failure of the superseded run must not forget the newer config:
      // a repeat trigger with the same config schedules nothing new.
      await triggerFlagChange();
      expect(mocks.getServiceDetails).toHaveBeenCalledTimes(2);
    });

    it('retries a failed bootstrap on the next trigger and reports the failure', async () => {
      const { mocks, bootstrap, triggerKeyringChange } = setup();
      const failure = new Error('CHOMP outage');
      mocks.getServiceDetails
        .mockRejectedValueOnce(failure)
        .mockResolvedValue(MOCK_SERVICE_DETAILS_RESPONSE);

      await bootstrap();
      await triggerKeyringChange();

      expect(mocks.getServiceDetails).toHaveBeenCalledTimes(2);
      expect(mocks.onBootstrapError).toHaveBeenCalledWith(failure);
    });

    it('reports a bootstrap failure from the chain configuration hook', async () => {
      const { mocks, bootstrap } = setup();
      const failure = new Error('addNetwork failed');
      mocks.ensureChainConfigured.mockRejectedValueOnce(failure);

      await bootstrap();

      expect(mocks.onBootstrapError).toHaveBeenCalledWith(failure);
      expect(mocks.getServiceDetails).not.toHaveBeenCalled();
    });

    it('bootstraps with only the required isEnabled hook, defaulting the others', async () => {
      const { controller, mocks, bootstrap } = setup({
        withOptionalHooks: false,
      });

      await bootstrap();

      expect(mocks.getServiceDetails).toHaveBeenCalledTimes(1);
      expect(
        await controller.upgradeAccount(MOCK_ACCOUNT_ADDRESS),
      ).toBeUndefined();
    });

    it('swallows a bootstrap failure when no onBootstrapError hook is given', async () => {
      const { controller, mocks, bootstrap } = setup({
        withOptionalHooks: false,
      });
      mocks.getServiceDetails.mockRejectedValueOnce(new Error('CHOMP outage'));

      await bootstrap();

      await expect(
        controller.upgradeAccount(MOCK_ACCOUNT_ADDRESS),
      ).rejects.toThrow('MoneyAccountUpgradeController is not bootstrapped');
    });

    it('swallows a missing vault config when no onBootstrapError hook is given', async () => {
      const { mocks, bootstrap } = setup({
        withOptionalHooks: false,
        vaultConfig: null,
      });

      await bootstrap();

      expect(mocks.getServiceDetails).not.toHaveBeenCalled();
    });

    it('survives a throwing messenger call during sync', async () => {
      const { controller, mocks, bootstrap } = setup();
      await bootstrap();
      const failure = new Error('handler not registered');
      mocks.isEnabled.mockImplementationOnce(() => {
        throw failure;
      });

      expect(() => controller.sync()).not.toThrow();
      expect(mocks.onBootstrapError).toHaveBeenCalledWith(failure);
    });

    it('still retries a failed bootstrap when the onBootstrapError hook throws', async () => {
      const { mocks, bootstrap, triggerKeyringChange } = setup();
      mocks.getServiceDetails
        .mockRejectedValueOnce(new Error('CHOMP outage'))
        .mockResolvedValue(MOCK_SERVICE_DETAILS_RESPONSE);
      mocks.onBootstrapError.mockImplementationOnce(() => {
        throw new Error('reporter is broken');
      });

      await bootstrap();
      await triggerKeyringChange();

      expect(mocks.getServiceDetails).toHaveBeenCalledTimes(2);
    });

    it('does not let a throwing onBootstrapError hook escape sync', async () => {
      const { controller, mocks, bootstrap } = setup();
      await bootstrap();
      mocks.isEnabled.mockImplementationOnce(() => {
        throw new Error('handler not registered');
      });
      mocks.onBootstrapError.mockImplementationOnce(() => {
        throw new Error('reporter is broken');
      });

      expect(() => controller.sync()).not.toThrow();
    });
  });

  describe('bootstrap failures', () => {
    it('reports when the chain has no Delegation Framework deployment', async () => {
      const { mocks, bootstrap } = setup({
        vaultConfig: { ...VAULT_CONFIG, chainId: UNSUPPORTED_CHAIN_ID },
      });

      await bootstrap();

      expect(mocks.onBootstrapError).toHaveBeenCalledWith(
        new Error(
          `Delegation Framework 1.3.0 is not deployed on chain ${UNSUPPORTED_CHAIN_ID}`,
        ),
      );
      expect(mocks.getServiceDetails).not.toHaveBeenCalled();
    });

    it('reports when the chain is not found in service details', async () => {
      const { mocks, bootstrap } = setup();
      mocks.getServiceDetails.mockResolvedValue({
        auth: { message: 'CHOMP Authentication' },
        chains: {},
      });

      await bootstrap();

      expect(mocks.onBootstrapError).toHaveBeenCalledWith(
        new Error(
          `Chain ${MOCK_CHAIN_ID} not found in service details response`,
        ),
      );
    });

    it('reports when vedaProtocol is not found', async () => {
      const { mocks, bootstrap } = setup();
      mocks.getServiceDetails.mockResolvedValue({
        auth: { message: 'CHOMP Authentication' },
        chains: {
          [MOCK_CHAIN_ID]: {
            autoDepositDelegate: MOCK_DELEGATE_ADDRESS,
            protocol: {},
          },
        },
      });

      await bootstrap();

      expect(mocks.onBootstrapError).toHaveBeenCalledWith(
        new Error(
          `vedaProtocol not found for chain ${MOCK_CHAIN_ID} in service details response`,
        ),
      );
    });

    it('reports when supportedTokens is empty', async () => {
      const { mocks, bootstrap } = setup();
      mocks.getServiceDetails.mockResolvedValue({
        auth: { message: 'CHOMP Authentication' },
        chains: {
          [MOCK_CHAIN_ID]: {
            autoDepositDelegate: MOCK_DELEGATE_ADDRESS,
            protocol: {
              vedaProtocol: {
                supportedTokens: [],
                adapterAddress: MOCK_VEDA_VAULT_ADAPTER_ADDRESS,
                intentTypes: ['cash-deposit', 'cash-withdrawal'],
              },
            },
          },
        },
      });

      await bootstrap();

      expect(mocks.onBootstrapError).toHaveBeenCalledWith(
        new Error(
          `No supported tokens found for vedaProtocol on chain ${MOCK_CHAIN_ID}`,
        ),
      );
    });

    it('arms the base vault only when a premium vault is configured but vedaPremiumProtocol is not found, without reporting an error', async () => {
      const { controller, mocks, bootstrap } = setup({
        premiumVaultConfig: PREMIUM_VAULT_CONFIG,
      });
      mocks.getServiceDetails.mockResolvedValue({
        ...MOCK_SERVICE_DETAILS_RESPONSE,
        chains: {
          [MOCK_CHAIN_ID]: {
            ...MOCK_SERVICE_DETAILS_RESPONSE.chains[MOCK_CHAIN_ID],
            protocol: {
              vedaProtocol:
                MOCK_SERVICE_DETAILS_RESPONSE.chains[MOCK_CHAIN_ID].protocol
                  .vedaProtocol,
            },
          },
        },
      });

      await bootstrap();

      expect(mocks.onBootstrapError).not.toHaveBeenCalled();

      // Base vault delegations only — no premium pair.
      await controller.upgradeAccount(MOCK_ACCOUNT_ADDRESS);
      expect(mocks.signDelegation).toHaveBeenCalledTimes(2);
    });

    describe('when the premium vault was dropped', () => {
      const SERVICE_DETAILS_WITHOUT_PREMIUM = {
        ...MOCK_SERVICE_DETAILS_RESPONSE,
        chains: {
          [MOCK_CHAIN_ID]: {
            ...MOCK_SERVICE_DETAILS_RESPONSE.chains[MOCK_CHAIN_ID],
            protocol: {
              vedaProtocol:
                MOCK_SERVICE_DETAILS_RESPONSE.chains[MOCK_CHAIN_ID].protocol
                  .vedaProtocol,
            },
          },
        },
      };

      it('arms the premium vault on a later trigger once CHOMP serves vedaPremiumProtocol, even though the flags did not change', async () => {
        const { controller, mocks, bootstrap, triggerKeyringChange } = setup({
          premiumVaultConfig: PREMIUM_VAULT_CONFIG,
        });
        makeAusAndChompWritable(mocks);
        mocks.getServiceDetails.mockResolvedValueOnce(
          SERVICE_DETAILS_WITHOUT_PREMIUM,
        );
        await bootstrap();
        await controller.upgradeAccount(MOCK_ACCOUNT_ADDRESS);
        expect(mocks.signDelegation).toHaveBeenCalledTimes(2);

        clearMockCalls(mocks);
        await triggerKeyringChange();
        expect(mocks.getServiceDetails).toHaveBeenCalledTimes(1);

        await controller.upgradeAccount(MOCK_ACCOUNT_ADDRESS);
        // Only the premium pair was missing.
        expect(mocks.signDelegation).toHaveBeenCalledTimes(2);
      });

      it('keeps the base vault armed when the re-fetch fails, and re-fetches again on the next trigger', async () => {
        const { controller, mocks, bootstrap, triggerKeyringChange } = setup({
          premiumVaultConfig: PREMIUM_VAULT_CONFIG,
        });
        mocks.getServiceDetails.mockResolvedValueOnce(
          SERVICE_DETAILS_WITHOUT_PREMIUM,
        );
        await bootstrap();

        mocks.getServiceDetails.mockRejectedValueOnce(new Error('CHOMP down'));
        await triggerKeyringChange();
        expect(mocks.onBootstrapError).toHaveBeenCalledWith(
          new Error('CHOMP down'),
        );

        await controller.upgradeAccount(MOCK_ACCOUNT_ADDRESS);
        expect(mocks.signDelegation).toHaveBeenCalledTimes(2);

        clearMockCalls(mocks);
        await triggerKeyringChange();
        expect(mocks.getServiceDetails).toHaveBeenCalledTimes(1);
      });

      it('keeps the base vault armed when the re-fetch is skipped', async () => {
        const { controller, mocks, config, bootstrap, triggerKeyringChange } =
          setup({ premiumVaultConfig: PREMIUM_VAULT_CONFIG });
        mocks.getServiceDetails.mockResolvedValueOnce(
          SERVICE_DETAILS_WITHOUT_PREMIUM,
        );
        await bootstrap();

        config.isEligible = false;
        clearMockCalls(mocks);
        await triggerKeyringChange();
        expect(mocks.getServiceDetails).not.toHaveBeenCalled();

        await controller.upgradeAccount(MOCK_ACCOUNT_ADDRESS);
        expect(mocks.signDelegation).toHaveBeenCalledTimes(2);

        config.isEligible = true;
        await triggerKeyringChange();
        expect(mocks.getServiceDetails).toHaveBeenCalledTimes(1);
      });

      it('does not stack re-fetches while one is in flight', async () => {
        const { rootMessenger, mocks, bootstrap } = setup({
          premiumVaultConfig: PREMIUM_VAULT_CONFIG,
        });
        mocks.getServiceDetails.mockResolvedValue(
          SERVICE_DETAILS_WITHOUT_PREMIUM,
        );
        await bootstrap();

        clearMockCalls(mocks);
        for (let i = 0; i < 3; i++) {
          rootMessenger.publish(
            'KeyringController:stateChange',
            {} as KeyringControllerState,
            [],
          );
        }
        await flushPromises();

        expect(mocks.getServiceDetails).toHaveBeenCalledTimes(1);
      });

      it('does not abort an in-flight upgrade when a re-fetch still finds no premium protocol', async () => {
        const { controller, mocks, bootstrap, triggerKeyringChange } = setup({
          premiumVaultConfig: PREMIUM_VAULT_CONFIG,
        });
        mocks.getServiceDetails.mockResolvedValue(
          SERVICE_DETAILS_WITHOUT_PREMIUM,
        );
        await bootstrap();

        let releaseAssociate: () => void = () => undefined;
        mocks.associateAddressV2.mockImplementationOnce(
          async () =>
            new Promise((resolve) => {
              releaseAssociate = (): void =>
                resolve({
                  profileId: 'profile-1',
                  address: MOCK_ACCOUNT_ADDRESS,
                  status: 'created',
                });
            }),
        );
        const upgrade = controller.upgradeAccount(MOCK_ACCOUNT_ADDRESS);
        await flushPromises();
        expect(mocks.associateAddressV2).toHaveBeenCalled();

        await triggerKeyringChange();
        expect(mocks.getServiceDetails).toHaveBeenCalledTimes(2);
        releaseAssociate();

        expect(await upgrade).toBeUndefined();
        expect(mocks.signDelegation).toHaveBeenCalledTimes(2);
      });

      it('stops re-fetching once the premium vault config is no longer served', async () => {
        const { mocks, config, bootstrap, triggerFlagChange } = setup({
          premiumVaultConfig: PREMIUM_VAULT_CONFIG,
        });
        mocks.getServiceDetails.mockResolvedValue(
          SERVICE_DETAILS_WITHOUT_PREMIUM,
        );
        await bootstrap();

        config.premiumVaultConfig = undefined;
        clearMockCalls(mocks);
        await triggerFlagChange();
        await triggerFlagChange();

        expect(mocks.getServiceDetails).not.toHaveBeenCalled();
      });

      it('does not arm a re-fetch that is superseded by a base vault change while in flight', async () => {
        const {
          controller,
          mocks,
          config,
          bootstrap,
          triggerFlagChange,
          triggerKeyringChange,
        } = setup({ premiumVaultConfig: PREMIUM_VAULT_CONFIG });
        mocks.getServiceDetails.mockResolvedValueOnce(
          SERVICE_DETAILS_WITHOUT_PREMIUM,
        );
        await bootstrap();

        let resolveRefetch: (value: unknown) => void = () => undefined;
        mocks.getServiceDetails.mockImplementationOnce(
          async () =>
            new Promise((resolve) => {
              resolveRefetch = resolve;
            }),
        );
        await triggerKeyringChange();

        config.vaultConfig = {
          ...VAULT_CONFIG,
          boringVault: MOCK_PREMIUM_BORING_VAULT_ADDRESS,
        };
        mocks.getServiceDetails.mockRejectedValueOnce(new Error('CHOMP down'));
        await triggerFlagChange();
        resolveRefetch(MOCK_SERVICE_DETAILS_RESPONSE);
        await flushPromises();

        await expect(
          controller.upgradeAccount(MOCK_ACCOUNT_ADDRESS),
        ).rejects.toThrow('is not bootstrapped');
      });

      it('still disarms when the base vault changes', async () => {
        const { controller, mocks, config, bootstrap, triggerFlagChange } =
          setup({ premiumVaultConfig: PREMIUM_VAULT_CONFIG });
        mocks.getServiceDetails.mockResolvedValueOnce(
          SERVICE_DETAILS_WITHOUT_PREMIUM,
        );
        await bootstrap();

        config.vaultConfig = {
          ...VAULT_CONFIG,
          boringVault: MOCK_PREMIUM_BORING_VAULT_ADDRESS,
        };
        mocks.getServiceDetails.mockRejectedValueOnce(new Error('CHOMP down'));
        await triggerFlagChange();

        await expect(
          controller.upgradeAccount(MOCK_ACCOUNT_ADDRESS),
        ).rejects.toThrow('is not bootstrapped');
      });
    });

    it('disarms an armed premium vault while re-fetching for a changed premium vault config', async () => {
      const { controller, mocks, config, bootstrap, triggerFlagChange } = setup(
        { premiumVaultConfig: PREMIUM_VAULT_CONFIG },
      );
      await bootstrap();

      config.premiumVaultConfig = {
        ...PREMIUM_VAULT_CONFIG,
        boringVault: MOCK_BORING_VAULT_ADDRESS,
      };
      mocks.getServiceDetails.mockRejectedValueOnce(new Error('CHOMP down'));
      await triggerFlagChange();

      await expect(
        controller.upgradeAccount(MOCK_ACCOUNT_ADDRESS),
      ).rejects.toThrow('is not bootstrapped');
    });
  });

  describe('upgradeAccount', () => {
    it('throws when no bootstrap has been scheduled', async () => {
      const { controller } = setup({ isEnabled: false });
      controller.init();

      await expect(
        controller.upgradeAccount(MOCK_ACCOUNT_ADDRESS),
      ).rejects.toThrow('MoneyAccountUpgradeController is not bootstrapped');
    });

    it('throws when the bootstrap failed', async () => {
      const { controller, mocks, bootstrap } = setup();
      mocks.getServiceDetails.mockResolvedValue({
        auth: { message: 'CHOMP Authentication' },
        chains: {},
      });
      await bootstrap();

      await expect(
        controller.upgradeAccount(MOCK_ACCOUNT_ADDRESS),
      ).rejects.toThrow('MoneyAccountUpgradeController is not bootstrapped');
    });

    it('waits for an in-flight bootstrap instead of throwing', async () => {
      let resolveServiceDetails: (value?: unknown) => void = () => undefined;
      const { controller, mocks } = setup();
      mocks.getServiceDetails.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveServiceDetails = resolve;
          }),
      );
      controller.init();
      await flushPromises();

      const upgrade = controller.upgradeAccount(MOCK_ACCOUNT_ADDRESS);
      resolveServiceDetails(MOCK_SERVICE_DETAILS_RESPONSE);

      expect(await upgrade).toBeUndefined();
      expect(mocks.signPersonalMessage).toHaveBeenCalled();
    });

    it('waits for an in-flight re-bootstrap instead of using the superseded config', async () => {
      let resolveSecond: (value?: unknown) => void = () => undefined;
      const { controller, config, mocks, bootstrap, triggerFlagChange } =
        setup();
      await bootstrap();
      mocks.getServiceDetails.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSecond = resolve;
          }),
      );
      config.vaultConfig = CHANGED_VAULT_CONFIG;
      await triggerFlagChange();

      const upgrade = controller.upgradeAccount(MOCK_ACCOUNT_ADDRESS);
      await flushPromises();
      expect(mocks.signPersonalMessage).not.toHaveBeenCalled();

      resolveSecond(MOCK_SERVICE_DETAILS_RESPONSE);

      expect(await upgrade).toBeUndefined();
      expect(mocks.signPersonalMessage).toHaveBeenCalled();
    });

    it('waits for a run chained on while it was already waiting', async () => {
      let resolveFirst: (value?: unknown) => void = () => undefined;
      const { controller, config, mocks, triggerFlagChange } = setup();
      mocks.getServiceDetails.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          }),
      );
      controller.init();
      await flushPromises();

      // The upgrade captures the first run's promise; a config change then
      // chains a second run, which supersedes the first.
      const upgrade = controller.upgradeAccount(MOCK_ACCOUNT_ADDRESS);
      config.vaultConfig = CHANGED_VAULT_CONFIG;
      await triggerFlagChange();
      resolveFirst(MOCK_SERVICE_DETAILS_RESPONSE);

      expect(await upgrade).toBeUndefined();
      expect(mocks.getServiceDetails).toHaveBeenCalledTimes(2);
    });

    it('throws instead of using the superseded config when a re-bootstrap fails', async () => {
      const {
        controller,
        config,
        mocks,
        bootstrap,
        triggerFlagChange,
        triggerKeyringChange,
      } = setup();
      await bootstrap();
      mocks.getServiceDetails.mockRejectedValueOnce(new Error('CHOMP outage'));
      config.vaultConfig = CHANGED_VAULT_CONFIG;
      await triggerFlagChange();

      await expect(
        controller.upgradeAccount(MOCK_ACCOUNT_ADDRESS),
      ).rejects.toThrow('MoneyAccountUpgradeController is not bootstrapped');

      // The next trigger retries the bootstrap; once it succeeds the
      // upgrade runs against the new config.
      await triggerKeyringChange();

      expect(
        await controller.upgradeAccount(MOCK_ACCOUNT_ADDRESS),
      ).toBeUndefined();
    });

    it('throws after the isEnabled hook flips off and a sync disarms the controller', async () => {
      const { controller, config, mocks, bootstrap, triggerFlagChange } =
        setup();
      await bootstrap();
      expect(mocks.getServiceDetails).toHaveBeenCalledTimes(1);

      config.isEnabled = false;
      await triggerFlagChange();

      await expect(
        controller.upgradeAccount(MOCK_ACCOUNT_ADDRESS),
      ).rejects.toThrow('MoneyAccountUpgradeController is not bootstrapped');
    });

    it('does not re-arm when disarmed while the CHOMP call is in flight', async () => {
      let resolveServiceDetails: (value?: unknown) => void = () => undefined;
      const { controller, config, mocks, bootstrap, triggerFlagChange } =
        setup();
      mocks.getServiceDetails.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveServiceDetails = resolve;
          }),
      );
      await bootstrap();

      config.isEnabled = false;
      await triggerFlagChange();
      resolveServiceDetails(MOCK_SERVICE_DETAILS_RESPONSE);
      await flushPromises();

      await expect(
        controller.upgradeAccount(MOCK_ACCOUNT_ADDRESS),
      ).rejects.toThrow('MoneyAccountUpgradeController is not bootstrapped');
    });

    it('re-bootstraps from scratch after being disarmed', async () => {
      const { config, mocks, bootstrap, triggerFlagChange } = setup();
      await bootstrap();

      config.isEnabled = false;
      await triggerFlagChange();
      config.isEnabled = true;
      await triggerFlagChange();

      expect(mocks.getServiceDetails).toHaveBeenCalledTimes(2);
    });

    it('throws without running any step while the wallet is locked, and resumes on unlock without re-bootstrapping', async () => {
      const { controller, config, mocks, bootstrap, triggerKeyringChange } =
        setup();
      await bootstrap();

      config.isUnlocked = false;
      await triggerKeyringChange();

      await expect(
        controller.upgradeAccount(MOCK_ACCOUNT_ADDRESS),
      ).rejects.toThrow(
        'MoneyAccountUpgradeController is not bootstrapped: this action requires the feature flag on, the wallet unlocked, and a successful bootstrap',
      );
      expect(mocks.signPersonalMessage).not.toHaveBeenCalled();

      config.isUnlocked = true;
      await triggerKeyringChange();
      await controller.upgradeAccount(MOCK_ACCOUNT_ADDRESS);

      expect(mocks.getServiceDetails).toHaveBeenCalledTimes(1);
      expect(
        controller.state.upgradedAccounts[MOCK_ACCOUNT_ADDRESS],
      ).toBeDefined();
    });

    it('aborts the sequence without signing further when disarmed mid-run', async () => {
      const { controller, config, mocks, bootstrap, triggerFlagChange } =
        setup();
      await bootstrap();
      mocks.signPersonalMessage.mockImplementationOnce(async () => {
        config.isEnabled = false;
        await triggerFlagChange();
        return '0xdeadbeef';
      });

      await expect(
        controller.upgradeAccount(MOCK_ACCOUNT_ADDRESS),
      ).rejects.toThrow(
        'MoneyAccountUpgradeController upgrade aborted: the upgrade config was disarmed or superseded while the sequence was running',
      );

      expect(mocks.signEip7702Authorization).not.toHaveBeenCalled();
      expect(mocks.signDelegation).not.toHaveBeenCalled();
      expect(controller.state.upgradedAccounts).toStrictEqual({});
    });

    it('aborts the sequence when the vault config changes mid-run, then upgrades against the new config', async () => {
      const { controller, config, mocks, bootstrap, triggerFlagChange } =
        setup();
      await bootstrap();
      mocks.signEip7702Authorization.mockImplementationOnce(async () => {
        config.vaultConfig = CHANGED_VAULT_CONFIG;
        await triggerFlagChange();
        return `0x${'1'.repeat(64)}${'2'.repeat(64)}1c`;
      });

      await expect(
        controller.upgradeAccount(MOCK_ACCOUNT_ADDRESS),
      ).rejects.toThrow('MoneyAccountUpgradeController upgrade aborted');

      expect(mocks.signDelegation).not.toHaveBeenCalled();
      expect(controller.state.upgradedAccounts).toStrictEqual({});
      expect(mocks.getServiceDetails).toHaveBeenCalledTimes(2);

      clearMockCalls(mocks);
      await controller.upgradeAccount(MOCK_ACCOUNT_ADDRESS);

      expect(mocks.signDelegation).toHaveBeenCalled();
      expect(
        controller.state.upgradedAccounts[MOCK_ACCOUNT_ADDRESS],
      ).toBeDefined();
    });

    it('runs each step against the deployment-derived contract addresses', async () => {
      const { controller, mocks, bootstrap } = setup();
      await bootstrap();

      await controller.upgradeAccount(MOCK_ACCOUNT_ADDRESS);

      expect(mocks.signPersonalMessage).toHaveBeenCalledWith(
        expect.objectContaining({ from: MOCK_ACCOUNT_ADDRESS }),
      );
      expect(mocks.createAddressChallenge).toHaveBeenCalledWith(
        expect.objectContaining({ address: MOCK_ACCOUNT_ADDRESS }),
      );
      expect(mocks.signEip7702Authorization).toHaveBeenCalledWith(
        expect.objectContaining({
          from: MOCK_ACCOUNT_ADDRESS,
          contractAddress: MAINNET_CONTRACTS.EIP7702StatelessDeleGatorImpl,
        }),
      );
      expect(mocks.createUpgrade).toHaveBeenCalledWith(
        expect.objectContaining({
          address: MAINNET_CONTRACTS.EIP7702StatelessDeleGatorImpl,
          chainId: MOCK_CHAIN_ID,
          nonce: '0x0',
        }),
      );
    });

    it('uses the vault config boring vault as the withdrawal-side delegation token', async () => {
      const { controller, mocks, bootstrap } = setup();
      await bootstrap();

      await controller.upgradeAccount(MOCK_ACCOUNT_ADDRESS);

      // Both delegations were signed; the boring-vault address shows up in the
      // ABI-encoded ERC20TransferAmount caveat terms of one of them.
      expect(mocks.signDelegation).toHaveBeenCalledTimes(2);
      const allCaveatTerms = mocks.verifyDelegation.mock.calls
        .flatMap(([{ signedDelegation }]) => signedDelegation.caveats)
        .map((caveat) => caveat.terms.toLowerCase());
      expect(
        allCaveatTerms.some((terms) =>
          terms.includes(MOCK_BORING_VAULT_ADDRESS.toLowerCase().slice(2)),
        ),
      ).toBe(true);
    });

    it('ignores a premium vault config served for another chain', async () => {
      const { controller, mocks, bootstrap } = setup({
        premiumVaultConfig: { ...PREMIUM_VAULT_CONFIG, chainId: '0x8f' },
      });
      await bootstrap();

      await controller.upgradeAccount(MOCK_ACCOUNT_ADDRESS);

      expect(mocks.signDelegation).toHaveBeenCalledTimes(2);
    });

    it('re-bootstraps and re-runs the upgrade when the premium vault config is first served', async () => {
      const { controller, config, mocks, bootstrap, triggerFlagChange } =
        setup();
      await bootstrap();
      await controller.upgradeAccount(MOCK_ACCOUNT_ADDRESS);

      config.premiumVaultConfig = PREMIUM_VAULT_CONFIG;
      clearMockCalls(mocks);
      await triggerFlagChange();
      await controller.upgradeAccount(MOCK_ACCOUNT_ADDRESS);

      expect(mocks.getServiceDetails).toHaveBeenCalledTimes(1);
      expect(mocks.signDelegation).toHaveBeenCalled();
    });

    it('does not re-bootstrap when the same premium vault config is served again', async () => {
      const { mocks, bootstrap, triggerFlagChange } = setup({
        premiumVaultConfig: PREMIUM_VAULT_CONFIG,
      });
      await bootstrap();
      clearMockCalls(mocks);

      await triggerFlagChange();

      expect(mocks.getServiceDetails).not.toHaveBeenCalled();
    });

    it('also arms the premium vault when the premium vault config is served, signing delegations for both vaults', async () => {
      const { controller, mocks, bootstrap } = setup({
        premiumVaultConfig: PREMIUM_VAULT_CONFIG,
      });
      await bootstrap();

      await controller.upgradeAccount(MOCK_ACCOUNT_ADDRESS);

      // Two delegations for the base vault, two for the premium vault.
      expect(mocks.signDelegation).toHaveBeenCalledTimes(4);
      const allCaveatTerms = mocks.verifyDelegation.mock.calls
        .flatMap(([{ signedDelegation }]) => signedDelegation.caveats)
        .map((caveat) => caveat.terms.toLowerCase());
      expect(
        allCaveatTerms.some((terms) =>
          terms.includes(
            MOCK_PREMIUM_BORING_VAULT_ADDRESS.toLowerCase().slice(2),
          ),
        ),
      ).toBe(true);
      expect(
        allCaveatTerms.some((terms) =>
          terms.includes(
            MOCK_PREMIUM_VEDA_VAULT_ADAPTER_ADDRESS.toLowerCase().slice(2),
          ),
        ),
      ).toBe(true);
    });

    it('is callable via the messenger', async () => {
      const { rootMessenger, bootstrap } = setup();
      await bootstrap();

      expect(
        await rootMessenger.call(
          'MoneyAccountUpgradeController:upgradeAccount',
          MOCK_ACCOUNT_ADDRESS,
        ),
      ).toBeUndefined();
    });

    it('propagates errors thrown by a step', async () => {
      const { controller, mocks, bootstrap } = setup();
      await bootstrap();
      mocks.signPersonalMessage.mockRejectedValue(new Error('signing failed'));

      await expect(
        controller.upgradeAccount(MOCK_ACCOUNT_ADDRESS),
      ).rejects.toThrow('signing failed');
    });

    it('wraps a step failure in a MoneyAccountUpgradeStepError that records the step and cause', async () => {
      const { controller, mocks, bootstrap } = setup();
      await bootstrap();
      const cause = new Error('signing failed');
      // The associate-address step (first in the sequence) signs a personal
      // message before calling CHOMP, so failing this surfaces that step.
      mocks.signPersonalMessage.mockRejectedValue(cause);

      const error = await controller
        .upgradeAccount(MOCK_ACCOUNT_ADDRESS)
        .catch((thrown: unknown) => thrown);

      expect(isMoneyAccountUpgradeStepError(error)).toBe(true);
      expect(error).toMatchObject({
        step: 'associate-address',
        cause,
      });
      expect((error as MoneyAccountUpgradeStepError).message).toBe(
        'Money Account upgrade failed at step "associate-address": signing failed',
      );
    });

    it('records the name of the specific step that failed', async () => {
      const { controller, mocks, bootstrap } = setup();
      await bootstrap();
      // The first step (associate-address) passes; fail at the second step
      // (eip-7702-authorization), which signs the authorization.
      mocks.signEip7702Authorization.mockRejectedValue(
        new Error('authorization rejected'),
      );

      const error = await controller
        .upgradeAccount(MOCK_ACCOUNT_ADDRESS)
        .catch((thrown: unknown) => thrown);

      expect(error).toMatchObject({ step: 'eip-7702-authorization' });
    });

    it('wraps a non-Error thrown by a step, stringifying it as the cause message', async () => {
      const { controller, mocks, bootstrap } = setup();
      await bootstrap();
      mocks.signPersonalMessage.mockRejectedValue('plain string failure');

      const error = await controller
        .upgradeAccount(MOCK_ACCOUNT_ADDRESS)
        .catch((thrown: unknown) => thrown);

      expect(error).toMatchObject({
        step: 'associate-address',
        cause: 'plain string failure',
      });
      expect((error as MoneyAccountUpgradeStepError).message).toBe(
        'Money Account upgrade failed at step "associate-address": plain string failure',
      );
    });

    it('marks the failure terminal when the account is delegated to another implementation', async () => {
      const { controller, mocks, bootstrap } = setup();
      await bootstrap();
      // EIP-7702 delegation code pointing at a third-party impl.
      mocks.providerRequest.mockImplementation(
        async ({ method }: { method: string }) => {
          if (method === 'eth_getCode') {
            return `0xef0100${'9'.repeat(40)}`;
          }
          return '0x0';
        },
      );

      const error = await controller
        .upgradeAccount(MOCK_ACCOUNT_ADDRESS)
        .catch((thrown: unknown) => thrown);

      expect(isTerminalMoneyAccountUpgradeError(error)).toBe(true);
    });

    it('marks ordinary step failures as non-terminal', async () => {
      const { controller, mocks, bootstrap } = setup();
      await bootstrap();
      mocks.signPersonalMessage.mockRejectedValue(new Error('network down'));

      const error = await controller
        .upgradeAccount(MOCK_ACCOUNT_ADDRESS)
        .catch((thrown: unknown) => thrown);

      expect(isMoneyAccountUpgradeStepError(error)).toBe(true);
      expect(isTerminalMoneyAccountUpgradeError(error)).toBe(false);
    });
  });

  describe('upgrade status tracking', () => {
    it('records a successful upgrade against the lowercased address', async () => {
      const { controller, mocks, bootstrap } = setup();
      await bootstrap();
      const mixedCaseAddress = MOCK_ACCOUNT_ADDRESS.replace(
        '0xabc',
        '0xABC',
      ) as Hex;

      await controller.upgradeAccount(mixedCaseAddress);

      expect(mocks.signPersonalMessage).toHaveBeenCalled();
      expect(
        controller.state.upgradedAccounts[MOCK_ACCOUNT_ADDRESS],
      ).toStrictEqual({
        configFingerprint: expect.any(String),
        completedAt: expect.any(Number),
      });
    });

    it('skips the steps on a subsequent call for an already-upgraded account', async () => {
      const { controller, mocks, bootstrap } = setup();
      await bootstrap();
      await controller.upgradeAccount(MOCK_ACCOUNT_ADDRESS);
      clearMockCalls(mocks);

      await controller.upgradeAccount(MOCK_ACCOUNT_ADDRESS);

      expect(mocks.signPersonalMessage).not.toHaveBeenCalled();
      expect(mocks.providerRequest).not.toHaveBeenCalled();
      expect(mocks.listDelegations).not.toHaveBeenCalled();
      expect(mocks.getIntentsByAddress).not.toHaveBeenCalled();
    });

    it('treats recorded upgrades case-insensitively', async () => {
      const { controller, mocks, bootstrap } = setup();
      await bootstrap();
      await controller.upgradeAccount(MOCK_ACCOUNT_ADDRESS);
      clearMockCalls(mocks);

      await controller.upgradeAccount(
        MOCK_ACCOUNT_ADDRESS.replace('0xabc', '0xABC') as Hex,
      );

      expect(mocks.signPersonalMessage).not.toHaveBeenCalled();
    });

    it('skips the steps when constructed with state from a previous successful upgrade', async () => {
      const first = setup();
      await first.bootstrap();
      await first.controller.upgradeAccount(MOCK_ACCOUNT_ADDRESS);

      const second = setup({ state: first.controller.state });
      await second.bootstrap();
      await second.controller.upgradeAccount(MOCK_ACCOUNT_ADDRESS);

      expect(second.mocks.signPersonalMessage).not.toHaveBeenCalled();
      expect(second.mocks.providerRequest).not.toHaveBeenCalled();
    });

    it('does not record the account when a step fails, and re-runs on the next call', async () => {
      const { controller, mocks, bootstrap } = setup();
      await bootstrap();
      mocks.signPersonalMessage.mockRejectedValueOnce(
        new Error('signing failed'),
      );

      await expect(
        controller.upgradeAccount(MOCK_ACCOUNT_ADDRESS),
      ).rejects.toThrow('signing failed');

      expect(controller.state.upgradedAccounts).toStrictEqual({});

      await controller.upgradeAccount(MOCK_ACCOUNT_ADDRESS);

      expect(
        controller.state.upgradedAccounts[MOCK_ACCOUNT_ADDRESS],
      ).toBeDefined();
    });

    it('re-runs the sequence when the active config no longer matches the recorded fingerprint', async () => {
      const { controller, config, mocks, bootstrap, triggerFlagChange } =
        setup();
      await bootstrap();
      await controller.upgradeAccount(MOCK_ACCOUNT_ADDRESS);
      const { configFingerprint: originalFingerprint } =
        controller.state.upgradedAccounts[MOCK_ACCOUNT_ADDRESS];

      // CHOMP rotates its delegate address, published alongside a vault
      // config refresh — the recorded upgrade no longer reflects the active
      // config.
      mocks.getServiceDetails.mockResolvedValue({
        ...MOCK_SERVICE_DETAILS_RESPONSE,
        chains: {
          [MOCK_CHAIN_ID]: {
            ...MOCK_SERVICE_DETAILS_RESPONSE.chains[MOCK_CHAIN_ID],
            autoDepositDelegate:
              '0x2222222222222222222222222222222222222222' as Hex,
          },
        },
      });
      config.vaultConfig = CHANGED_VAULT_CONFIG;
      await triggerFlagChange();
      clearMockCalls(mocks);

      await controller.upgradeAccount(MOCK_ACCOUNT_ADDRESS);

      expect(mocks.signPersonalMessage).toHaveBeenCalled();
      expect(
        controller.state.upgradedAccounts[MOCK_ACCOUNT_ADDRESS]
          .configFingerprint,
      ).not.toBe(originalFingerprint);
    });
  });

  describe('forceUpgradeAccount', () => {
    it('throws when no bootstrap has been scheduled', async () => {
      const { controller } = setup({ isEnabled: false });
      controller.init();

      await expect(
        controller.forceUpgradeAccount(MOCK_ACCOUNT_ADDRESS),
      ).rejects.toThrow('MoneyAccountUpgradeController is not bootstrapped');
    });

    it('throws while the wallet is locked', async () => {
      const { controller, bootstrap } = setup({ isUnlocked: false });
      await bootstrap();

      await expect(
        controller.forceUpgradeAccount(MOCK_ACCOUNT_ADDRESS),
      ).rejects.toThrow('MoneyAccountUpgradeController is not bootstrapped');
    });

    it('signs and registers nothing for a fully ready account', async () => {
      const { controller, mocks, bootstrap } = setup();
      await bootstrap();
      markBaseVaultReady(mocks);

      await controller.forceUpgradeAccount(MOCK_ACCOUNT_ADDRESS);

      expect(mocks.signPersonalMessage).not.toHaveBeenCalled();
      expect(mocks.signDelegation).not.toHaveBeenCalled();
      expect(mocks.createIntents).not.toHaveBeenCalled();
    });

    it('signs the missing delegations and registers their intents for an account with none', async () => {
      const { controller, mocks, bootstrap } = setup();
      await bootstrap();
      makeAusAndChompWritable(mocks);

      await controller.forceUpgradeAccount(MOCK_ACCOUNT_ADDRESS);

      expect(mocks.signDelegation).toHaveBeenCalledTimes(2);
      expect(mocks.createIntents).toHaveBeenCalledTimes(1);
      const [submitted] = mocks.createIntents.mock.calls[0] as [
        { metadata: { type: string } }[],
      ];
      expect(submitted.map((entry) => entry.metadata.type)).toStrictEqual([
        'cash-deposit',
        'cash-withdrawal',
      ]);
    });

    it('does not trust a recorded fingerprint: a revoked intent is re-registered', async () => {
      const { controller, mocks, bootstrap } = setup();
      await bootstrap();
      markBaseVaultReady(mocks);
      // Record an upgrade first, as `upgradeAccount` would.
      await controller.upgradeAccount(MOCK_ACCOUNT_ADDRESS);
      expect(
        controller.state.upgradedAccounts[MOCK_ACCOUNT_ADDRESS],
      ).toBeDefined();
      // The withdrawal intent was revoked after that; the fingerprint alone
      // would not catch it.
      mocks.getIntentsByAddress.mockResolvedValue([
        intent(MOCK_MUSD_DELEGATION_HASH),
        intent(MOCK_VMUSD_DELEGATION_HASH, 'revoked'),
      ]);

      await controller.forceUpgradeAccount(MOCK_ACCOUNT_ADDRESS);

      // Only the revoked withdrawal intent needed re-registering.
      expect(mocks.createIntents).toHaveBeenCalledTimes(1);
      const [submitted] = mocks.createIntents.mock.calls[0] as [
        { delegationHash: Hex }[],
      ];
      expect(submitted).toHaveLength(1);
      expect(submitted[0].delegationHash).toBe(MOCK_VMUSD_DELEGATION_HASH);
    });

    it('signs and registers the premium pair alongside an already-ready base pair', async () => {
      const { controller, mocks, bootstrap } = setup({
        premiumVaultConfig: PREMIUM_VAULT_CONFIG,
      });
      await bootstrap();
      markBaseVaultReady(mocks);
      makeAusAndChompWritable(mocks);
      // Seed AUS/CHOMP with the already-ready base delegations and intents so
      // only the premium pair is missing.
      mocks.listDelegations.mockResolvedValueOnce([
        storedDelegation(MOCK_MUSD_TOKEN_ADDRESS, MOCK_MUSD_DELEGATION_HASH),
        storedDelegation(MOCK_BORING_VAULT_ADDRESS, MOCK_VMUSD_DELEGATION_HASH),
      ]);

      await controller.forceUpgradeAccount(MOCK_ACCOUNT_ADDRESS);

      // Only the two premium delegations needed signing.
      expect(mocks.signDelegation).toHaveBeenCalledTimes(2);
    });

    it('wraps a step failure in a MoneyAccountUpgradeStepError', async () => {
      const { controller, mocks, bootstrap } = setup();
      await bootstrap();
      mocks.signPersonalMessage.mockRejectedValue(new Error('signing failed'));

      await expect(
        controller.forceUpgradeAccount(MOCK_ACCOUNT_ADDRESS),
      ).rejects.toThrow('Money Account upgrade failed at step');
    });

    it('is callable via the messenger', async () => {
      const { rootMessenger, mocks, bootstrap } = setup();
      await bootstrap();
      markBaseVaultReady(mocks);

      const result = await rootMessenger.call(
        'MoneyAccountUpgradeController:forceUpgradeAccount',
        MOCK_ACCOUNT_ADDRESS,
      );

      expect(result).toBeUndefined();
    });
  });

  describe('upgradeSuccessorAccount', () => {
    it('throws when no bootstrap has been scheduled', async () => {
      const { controller } = setup({ isEnabled: false });
      controller.init();

      await expect(
        controller.upgradeSuccessorAccount(
          MOCK_ACCOUNT_ADDRESS,
          MOCK_PREDECESSOR_ADDRESS,
        ),
      ).rejects.toThrow('MoneyAccountUpgradeController is not bootstrapped');
    });

    it('links the address to its predecessor when associating it', async () => {
      const { controller, mocks, bootstrap } = setup();
      await bootstrap();

      await controller.upgradeSuccessorAccount(
        MOCK_ACCOUNT_ADDRESS,
        MOCK_PREDECESSOR_ADDRESS,
      );

      expect(mocks.createAddressChallenge).toHaveBeenCalledWith({
        address: MOCK_ACCOUNT_ADDRESS,
        purpose: 'ASSOCIATE_SUCCESSOR',
        predecessorAddress: MOCK_PREDECESSOR_ADDRESS,
      });
      expect(mocks.associateAddressV2).toHaveBeenCalled();
    });

    it('runs the remaining upgrade steps and records the upgrade', async () => {
      const { controller, mocks, bootstrap } = setup();
      await bootstrap();
      makeAusAndChompWritable(mocks);

      await controller.upgradeSuccessorAccount(
        MOCK_ACCOUNT_ADDRESS,
        MOCK_PREDECESSOR_ADDRESS,
      );

      expect(mocks.createUpgrade).toHaveBeenCalled();
      expect(mocks.signDelegation).toHaveBeenCalledTimes(2);
      expect(mocks.createIntents).toHaveBeenCalledTimes(1);
      expect(
        controller.state.upgradedAccounts[MOCK_ACCOUNT_ADDRESS],
      ).toBeDefined();
    });

    it('does not trust a recorded upgrade: the link is still made', async () => {
      const { controller, mocks, bootstrap } = setup();
      await bootstrap();
      await controller.upgradeAccount(MOCK_ACCOUNT_ADDRESS);
      clearMockCalls(mocks);

      await controller.upgradeSuccessorAccount(
        MOCK_ACCOUNT_ADDRESS,
        MOCK_PREDECESSOR_ADDRESS,
      );

      expect(mocks.createAddressChallenge).toHaveBeenCalledWith(
        expect.objectContaining({ purpose: 'ASSOCIATE_SUCCESSOR' }),
      );
    });

    it('does not pass the predecessor to a later plain upgrade', async () => {
      const { controller, mocks, bootstrap } = setup();
      await bootstrap();
      await controller.upgradeSuccessorAccount(
        MOCK_ACCOUNT_ADDRESS,
        MOCK_PREDECESSOR_ADDRESS,
      );
      clearMockCalls(mocks);

      await controller.forceUpgradeAccount(MOCK_ACCOUNT_ADDRESS);

      expect(mocks.createAddressChallenge).toHaveBeenCalledWith({
        address: MOCK_ACCOUNT_ADDRESS,
        purpose: 'ASSOCIATE',
      });
    });

    it('wraps a terminal link rejection in a terminal MoneyAccountUpgradeStepError', async () => {
      const { controller, mocks, bootstrap } = setup();
      await bootstrap();
      mocks.associateAddressV2.mockRejectedValue(
        Object.assign(new Error('conflict'), {
          httpStatus: 409,
          code: 'SUCCESSOR_ALREADY_MONEY_ACCOUNT',
        }),
      );

      const error = await controller
        .upgradeSuccessorAccount(MOCK_ACCOUNT_ADDRESS, MOCK_PREDECESSOR_ADDRESS)
        .catch((thrown: unknown) => thrown);

      expect(isMoneyAccountUpgradeStepError(error)).toBe(true);
      expect(isTerminalMoneyAccountUpgradeError(error)).toBe(true);
      expect(mocks.signEip7702Authorization).not.toHaveBeenCalled();
    });

    it('surfaces open predecessor withdrawals as a non-terminal step error carrying the CHOMP code', async () => {
      const { controller, mocks, bootstrap } = setup();
      await bootstrap();
      mocks.associateAddressV2.mockRejectedValue(
        Object.assign(new Error('conflict'), {
          httpStatus: 409,
          code: 'PREDECESSOR_HAS_OPEN_WITHDRAWALS',
        }),
      );

      const error = await controller
        .upgradeSuccessorAccount(MOCK_ACCOUNT_ADDRESS, MOCK_PREDECESSOR_ADDRESS)
        .catch((thrown: unknown) => thrown);

      expect(isMoneyAccountUpgradeStepError(error)).toBe(true);
      expect(isTerminalMoneyAccountUpgradeError(error)).toBe(false);
      expect(error).toMatchObject({
        step: 'associate-address',
        cause: { code: 'PREDECESSOR_HAS_OPEN_WITHDRAWALS' },
      });
    });

    it('is callable via the messenger', async () => {
      const { rootMessenger, mocks, bootstrap } = setup();
      await bootstrap();

      const result = await rootMessenger.call(
        'MoneyAccountUpgradeController:upgradeSuccessorAccount',
        MOCK_ACCOUNT_ADDRESS,
        MOCK_PREDECESSOR_ADDRESS,
      );

      expect(result).toBeUndefined();
      expect(mocks.createAddressChallenge).toHaveBeenCalledWith(
        expect.objectContaining({ purpose: 'ASSOCIATE_SUCCESSOR' }),
      );
    });
  });

  describe('registerMigrationIntents', () => {
    const MOCK_VAULT_MIGRATION_HELPER_ADDRESS =
      '0x7777777777777777777777777777777777777777' as Hex;

    const migratingIdentity = (
      steps: MigrationStep[] = [
        'ROOT_DELEGATION',
        'TRANSFER_INTENT_MUSD',
        'TRANSFER_INTENT_VMUSD',
        'FUNDS_TRANSFERRED',
      ],
    ): AddressIdentityResponse => ({
      identity: {
        currentAddress: MOCK_PREDECESSOR_ADDRESS,
        previousAddresses: [],
        status: 'MIGRATING',
        migration: {
          from: MOCK_PREDECESSOR_ADDRESS,
          to: MOCK_ACCOUNT_ADDRESS,
          steps: steps.map((step) => ({ step, completed: false })),
          transfer: null,
          premiumTransfer: null,
        },
      },
      address: {
        address: MOCK_PREDECESSOR_ADDRESS,
        role: 'CURRENT',
        predecessor: null,
        successor: MOCK_ACCOUNT_ADDRESS,
        retirement: null,
      },
    });

    const premiumIdentity = (): AddressIdentityResponse =>
      migratingIdentity(['TRANSFER_INTENT_PVMUSD', 'FUNDS_TRANSFERRED']);

    const withVaultMigrationHelper = {
      ...MOCK_SERVICE_DETAILS_RESPONSE,
      chains: {
        [MOCK_CHAIN_ID]: {
          ...MOCK_SERVICE_DETAILS_RESPONSE.chains[MOCK_CHAIN_ID],
          vaultMigrationHelperAddress: MOCK_VAULT_MIGRATION_HELPER_ADDRESS,
        },
      },
    };

    it('throws when no bootstrap has been scheduled', async () => {
      const { controller } = setup({ isEnabled: false });
      controller.init();

      await expect(
        controller.registerMigrationIntents(
          MOCK_PREDECESSOR_ADDRESS,
          MOCK_ACCOUNT_ADDRESS,
        ),
      ).rejects.toThrow('MoneyAccountUpgradeController is not bootstrapped');
    });

    it('registers the missing intents of the predecessor, signed against the armed config', async () => {
      const { controller, mocks, bootstrap } = setup();
      mocks.getDerivedIdentityByAddress.mockResolvedValue(migratingIdentity());
      await bootstrap();

      await controller.registerMigrationIntents(
        MOCK_PREDECESSOR_ADDRESS,
        MOCK_ACCOUNT_ADDRESS,
      );

      expect(mocks.getDerivedIdentityByAddress).toHaveBeenCalledWith(
        MOCK_PREDECESSOR_ADDRESS,
      );
      expect(mocks.signDelegation).toHaveBeenCalledTimes(3);
      expect(mocks.signDelegation).toHaveBeenCalledWith({
        delegation: expect.objectContaining({
          delegator: MOCK_PREDECESSOR_ADDRESS,
          caveats: expect.arrayContaining([
            expect.objectContaining({
              enforcer: MAINNET_CONTRACTS.AllowedTargetsEnforcer,
            }),
            expect.objectContaining({
              enforcer: MAINNET_CONTRACTS.AllowedCalldataEnforcer,
            }),
          ]),
        }),
        chainId: MOCK_CHAIN_ID,
      });
      expect(mocks.verifyDelegation).not.toHaveBeenCalled();
      expect(mocks.createIntentsV2).toHaveBeenCalledTimes(1);
      expect(mocks.createIntentsV2.mock.calls[0][0]).toHaveLength(3);
    });

    it('signs nothing when CHOMP reports another successor than the expected one', async () => {
      const OTHER_SUCCESSOR_ADDRESS =
        '0x6666666666666666666666666666666666666666' as Hex;
      const { controller, mocks, bootstrap } = setup();
      mocks.getDerivedIdentityByAddress.mockResolvedValue(migratingIdentity());
      await bootstrap();

      const error = await controller
        .registerMigrationIntents(
          MOCK_PREDECESSOR_ADDRESS,
          OTHER_SUCCESSOR_ADDRESS,
        )
        .catch((caught: unknown) => caught);

      expect(error).toMatchObject({
        step: 'register-migration-intents',
        cause: new Error(
          `${MOCK_PREDECESSOR_ADDRESS} is migrating to ${MOCK_ACCOUNT_ADDRESS}, not to ${OTHER_SUCCESSOR_ADDRESS}`,
        ),
      });
      expect(mocks.signDelegation).not.toHaveBeenCalled();
      expect(mocks.createIntentsV2).not.toHaveBeenCalled();
    });

    it('does not record an upgrade', async () => {
      const { controller, mocks, bootstrap } = setup();
      mocks.getDerivedIdentityByAddress.mockResolvedValue(migratingIdentity());
      await bootstrap();

      await controller.registerMigrationIntents(
        MOCK_PREDECESSOR_ADDRESS,
        MOCK_ACCOUNT_ADDRESS,
      );

      expect(controller.state.upgradedAccounts).toStrictEqual({});
    });

    it('signs the premium transfer through the vault migration helper from the service details', async () => {
      const { controller, mocks, bootstrap } = setup({
        premiumVaultConfig: PREMIUM_VAULT_CONFIG,
      });
      mocks.getServiceDetails.mockResolvedValue(withVaultMigrationHelper);
      mocks.getDerivedIdentityByAddress.mockResolvedValue(premiumIdentity());
      await bootstrap();

      await controller.registerMigrationIntents(
        MOCK_PREDECESSOR_ADDRESS,
        MOCK_ACCOUNT_ADDRESS,
      );

      expect(mocks.signDelegation).toHaveBeenCalledWith({
        delegation: expect.objectContaining({
          delegate: MOCK_DELEGATE_ADDRESS,
          caveats: expect.arrayContaining([
            {
              enforcer: MAINNET_CONTRACTS.RedeemerEnforcer,
              terms: createRedeemerTerms({
                redeemers: [MOCK_VAULT_MIGRATION_HELPER_ADDRESS],
              }),
              args: '0x',
            },
          ]),
        }),
        chainId: MOCK_CHAIN_ID,
      });
      expect(mocks.signPersonalMessage).toHaveBeenCalledWith(
        expect.objectContaining({ from: MOCK_PREDECESSOR_ADDRESS }),
      );
    });

    it('uses a vault migration helper that CHOMP starts serving after the bootstrap', async () => {
      const { controller, mocks, bootstrap } = setup({
        premiumVaultConfig: PREMIUM_VAULT_CONFIG,
      });
      mocks.getDerivedIdentityByAddress.mockResolvedValue(premiumIdentity());
      await bootstrap();
      await expect(
        controller.registerMigrationIntents(
          MOCK_PREDECESSOR_ADDRESS,
          MOCK_ACCOUNT_ADDRESS,
        ),
      ).rejects.toThrow('register-migration-intents');

      mocks.getServiceDetails.mockResolvedValue(withVaultMigrationHelper);
      await controller.registerMigrationIntents(
        MOCK_PREDECESSOR_ADDRESS,
        MOCK_ACCOUNT_ADDRESS,
      );

      expect(mocks.createIntentsV2).toHaveBeenCalledTimes(1);
    });

    it('signs for the vault migration helper CHOMP serves when called, not the one served at bootstrap', async () => {
      const MOVED_HELPER_ADDRESS =
        '0x8888888888888888888888888888888888888888' as Hex;
      const { controller, mocks, bootstrap } = setup({
        premiumVaultConfig: PREMIUM_VAULT_CONFIG,
      });
      mocks.getServiceDetails.mockResolvedValue(withVaultMigrationHelper);
      mocks.getDerivedIdentityByAddress.mockResolvedValue(premiumIdentity());
      await bootstrap();

      mocks.getServiceDetails.mockResolvedValue({
        ...withVaultMigrationHelper,
        chains: {
          [MOCK_CHAIN_ID]: {
            ...withVaultMigrationHelper.chains[MOCK_CHAIN_ID],
            vaultMigrationHelperAddress: MOVED_HELPER_ADDRESS,
          },
        },
      });
      await controller.registerMigrationIntents(
        MOCK_PREDECESSOR_ADDRESS,
        MOCK_ACCOUNT_ADDRESS,
      );

      expect(mocks.signDelegation).toHaveBeenCalledWith({
        delegation: expect.objectContaining({
          caveats: expect.arrayContaining([
            {
              enforcer: MAINNET_CONTRACTS.RedeemerEnforcer,
              terms: createRedeemerTerms({
                redeemers: [MOVED_HELPER_ADDRESS],
              }),
              args: '0x',
            },
          ]),
        }),
        chainId: MOCK_CHAIN_ID,
      });
    });

    it('wraps a failure in a step error', async () => {
      const { controller, mocks, bootstrap } = setup();
      mocks.getDerivedIdentityByAddress.mockResolvedValue(null);
      await bootstrap();

      const error = await controller
        .registerMigrationIntents(
          MOCK_PREDECESSOR_ADDRESS,
          MOCK_ACCOUNT_ADDRESS,
        )
        .catch((caught: unknown) => caught);

      expect(isMoneyAccountUpgradeStepError(error)).toBe(true);
      expect(error).toMatchObject({
        step: 'register-migration-intents',
        cause: new Error(
          `${MOCK_PREDECESSOR_ADDRESS} is not the predecessor of a Money Account migration`,
        ),
      });
    });

    it('is exposed through the messenger', async () => {
      const { rootMessenger, mocks, bootstrap } = setup();
      mocks.getDerivedIdentityByAddress.mockResolvedValue(migratingIdentity());
      await bootstrap();

      await rootMessenger.call(
        'MoneyAccountUpgradeController:registerMigrationIntents',
        MOCK_PREDECESSOR_ADDRESS,
        MOCK_ACCOUNT_ADDRESS,
      );

      expect(mocks.createIntentsV2).toHaveBeenCalledTimes(1);
    });
  });

  describe('getRegistrationStatus', () => {
    const identityResponse: AddressIdentityResponse = {
      identity: {
        currentAddress: MOCK_ACCOUNT_ADDRESS,
        previousAddresses: [],
        status: 'DONE',
        migration: null,
      },
      address: {
        address: MOCK_ACCOUNT_ADDRESS,
        role: 'CURRENT',
        predecessor: null,
        successor: null,
        retirement: null,
      },
    };

    it('reports the address as registered when CHOMP has an identity for it', async () => {
      const { controller, mocks } = setup();
      mocks.getDerivedIdentityByAddress.mockResolvedValue(identityResponse);

      const status =
        await controller.getRegistrationStatus(MOCK_ACCOUNT_ADDRESS);

      expect(status).toStrictEqual({ isRegistered: true });
      expect(mocks.getDerivedIdentityByAddress).toHaveBeenCalledWith(
        MOCK_ACCOUNT_ADDRESS,
      );
    });

    it('reports the address as not registered when CHOMP has no identity for it', async () => {
      const { controller, mocks } = setup();
      mocks.getDerivedIdentityByAddress.mockResolvedValue(null);

      const status =
        await controller.getRegistrationStatus(MOCK_ACCOUNT_ADDRESS);

      expect(status).toStrictEqual({ isRegistered: false });
    });

    it('does not require a bootstrap', async () => {
      const { controller, mocks } = setup({ isEnabled: false });
      mocks.getDerivedIdentityByAddress.mockResolvedValue(identityResponse);

      const status =
        await controller.getRegistrationStatus(MOCK_ACCOUNT_ADDRESS);

      expect(status).toStrictEqual({ isRegistered: true });
    });

    it('propagates a failed CHOMP lookup', async () => {
      const { controller, mocks } = setup();
      mocks.getDerivedIdentityByAddress.mockRejectedValue(
        new Error('CHOMP unavailable'),
      );

      await expect(
        controller.getRegistrationStatus(MOCK_ACCOUNT_ADDRESS),
      ).rejects.toThrow('CHOMP unavailable');
    });

    it('is exposed through the messenger', async () => {
      const { rootMessenger, mocks } = setup();
      mocks.getDerivedIdentityByAddress.mockResolvedValue(identityResponse);

      const status = await rootMessenger.call(
        'MoneyAccountUpgradeController:getRegistrationStatus',
        MOCK_ACCOUNT_ADDRESS,
      );

      expect(status).toStrictEqual({ isRegistered: true });
    });
  });

  describe('clearState', () => {
    it('removes the recorded upgrades, so the next upgrade runs the steps', async () => {
      const { controller, mocks, bootstrap } = setup();
      await bootstrap();
      await controller.upgradeAccount(MOCK_ACCOUNT_ADDRESS);
      clearMockCalls(mocks);

      controller.clearState();

      expect(controller.state.upgradedAccounts).toStrictEqual({});
      await controller.upgradeAccount(MOCK_ACCOUNT_ADDRESS);
      expect(mocks.signPersonalMessage).toHaveBeenCalled();
    });

    it('does not record an upgrade that was in flight', async () => {
      const { controller, mocks, bootstrap } = setup();
      await bootstrap();
      let resolveSignature: (signature: string) => void = () => undefined;
      mocks.signPersonalMessage.mockReturnValueOnce(
        new Promise<string>((resolve) => {
          resolveSignature = resolve;
        }),
      );

      const upgrade = controller.upgradeAccount(MOCK_ACCOUNT_ADDRESS);
      await new Promise((resolve) => setImmediate(resolve));
      controller.clearState();
      resolveSignature('0xsignature');
      await upgrade;

      expect(mocks.signPersonalMessage).toHaveBeenCalled();
      expect(controller.state.upgradedAccounts).toStrictEqual({});
    });

    it('is exposed through the messenger', async () => {
      const { controller, rootMessenger, bootstrap } = setup();
      await bootstrap();
      await controller.upgradeAccount(MOCK_ACCOUNT_ADDRESS);

      rootMessenger.call('MoneyAccountUpgradeController:clearState');

      expect(controller.state.upgradedAccounts).toStrictEqual({});
    });
  });
});
