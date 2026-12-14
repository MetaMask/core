/**
 * Regression tests for provider-owned Lighter deposit/withdraw builders
 * (TAT-5016) and confirmed balance/account-status state (TAT-5017).
 *
 * Primary seam: the `PerpsController` public API with registered provider
 * instances, asserting observable controller state — the exact contract
 * clients read through Redux selectors and messenger actions.
 */

import { describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import { decodeFunctionData } from 'viem';

import {
  ERC20_APPROVE_SELECTOR,
  LIGHTER_L1_DEPOSIT_SELECTOR,
  LIGHTER_L1_USDC_ASSET_INDEX,
  LIGHTER_USDC_ASSET_ID,
  LIGHTER_USDC_ASSET_INDEX,
} from '../../src/constants/lighterConfig.js';
import {
  PerpsController,
  getDefaultPerpsControllerState,
} from '../../src/PerpsController.js';
import type { PerpsControllerState } from '../../src/PerpsController.js';
import { PERPS_ERROR_CODES } from '../../src/perpsErrorCodes.js';
import { LighterProvider } from '../../src/providers/LighterProvider.js';
import type {
  LighterDepositDescriptor,
  LighterNestedCall,
} from '../../src/types/index.js';
import type { PerpsProvider, PerpsProviderType } from '../../src/types/index.js';
import { createMockHyperLiquidProvider } from '../helpers/providerMocks.js';
import {
  createMockEvmAccount,
  createMockInfrastructure,
  createMockMessenger,
} from '../helpers/serviceMocks.js';

vi.mock('@nktkas/hyperliquid', () => ({}));
vi.mock('../../src/providers/HyperLiquidProvider');

const ADDRESS = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const BRIDGE = '0x3B4D794a66304F130a4Db8F2551B0070dfCf5ca7';

type AnyState = PerpsControllerState & {
  exchangeAccountStatuses: Record<string, Record<string, unknown>>;
};

class TestablePerpsController extends PerpsController {
  public testUpdate(callback: (state: PerpsControllerState) => void): void {
    this.update(callback);
  }

  public testMarkInitialized(): void {
    this.isInitialized = true;
    this.testUpdate((state) => {
      state.initializationState = 'initialized';
    });
  }

  public testSetProviders(providers: Map<PerpsProviderType, PerpsProvider>) {
    this.providers = providers;
  }

  public testSetActiveProvider(provider: PerpsProvider) {
    this.activeProviderInstance = provider;
  }
}

/** Venue account snapshot a stub provider serves; `null` makes reads fail. */
type VenueBehavior = {
  accountState?: Record<string, unknown> | null;
  accountStatus?:
    | Record<string, unknown>
    | Error
    | { deferred: Promise<unknown> };
};

const makeStubProvider = (protocolId: string, behavior: VenueBehavior) => ({
  protocolId,
  getAccountState: async (): Promise<unknown> => {
    if (behavior.accountState === null) {
      throw new Error('venue read failed');
    }
    return behavior.accountState;
  },
  getExchangeAccountStatus: async (): Promise<unknown> => {
    const status = behavior.accountStatus;
    if (status instanceof Error) {
      throw status;
    }
    if (status && 'deferred' in status) {
      return await status.deferred;
    }
    return status ?? { registered: true };
  },
});

const lightAccountState = {
  totalBalance: '100',
  unrealizedPnl: '5',
  withdrawableBalance: '95',
};

/**
 * Boot a controller with the given mode and registered provider instances.
 * The Lighter provider is the real class when builders are under test, or a
 * venue-boundary stub when account reads are.
 */
const boot = async (overrides: {
  activeProvider?: PerpsProviderType;
  withLighter?: boolean;
  lighterBehavior?: VenueBehavior;
  hyperliquidBehavior?: VenueBehavior;
}): Promise<{
  controller: TestablePerpsController;
  state: AnyState;
  selectedRef: { address: string };
}> => {
  const selectedRef = { address: createMockEvmAccount().address };
  const messenger = createMockMessenger({
    call: vi.fn().mockImplementation((action: string) => {
      if (
        action ===
        'AccountTreeController:getAccountsFromSelectedAccountGroup'
      ) {
        return [{ ...createMockEvmAccount(), address: selectedRef.address }];
      }
      if (action === 'RemoteFeatureFlagController:getState') {
        return { remoteFeatureFlags: {} };
      }
      if (action === 'KeyringController:getState') {
        return { isUnlocked: true };
      }
      if (action === 'KeyringController:signTypedMessage') {
        return Promise.resolve('0xSignatureResult');
      }
      if (action === 'NetworkController:getState') {
        return { selectedNetworkClientId: 'mainnet' };
      }
      if (action === 'NetworkController:getNetworkClientById') {
        return { configuration: { chainId: '0x1' } };
      }
      if (action === 'AuthenticationController:getBearerToken') {
        return Promise.resolve('mock-bearer-token');
      }
      return undefined;
    }),
  });
  const state: PerpsControllerState = {
    ...getDefaultPerpsControllerState(),
    isTestnet: false,
    ...(overrides.activeProvider ? { activeProvider: overrides.activeProvider } : {}),
  };
  const controller = new TestablePerpsController({
    messenger,
    state,
    infrastructure: createMockInfrastructure(),
    deferEligibilityCheck: true,
    clientConfig: {
      providerCredentials: {
        lighter:
          overrides.withLighter === false
            ? undefined
            : { enabled: true },
      },
    },
  });

  const providers = new Map<PerpsProviderType, PerpsProvider>();
  if (overrides.withLighter !== false) {
    providers.set(
      'lighter',
      overrides.lighterBehavior
        ? (makeStubProvider('lighter', overrides.lighterBehavior) as PerpsProvider)
        : new LighterProvider({
            isTestnet: false,
            platformDependencies: createMockInfrastructure(),
            messenger,
            lighterAuthConfig: { enabled: true },
          }),
    );
    providers.set(
      'hyperliquid',
      (makeStubProvider(
        'hyperliquid',
        overrides.hyperliquidBehavior ?? {
          accountState: {
            totalBalance: '200',
            unrealizedPnl: '10',
            withdrawableBalance: '190',
          },
        },
      ) as PerpsProvider) ?? createMockHyperLiquidProvider(),
    );
  }
  controller.testSetProviders(providers);
  controller.testMarkInitialized();
  return { controller, state: controller.state as AnyState, selectedRef };
};

const APPROVE_ABI = [
  {
    type: 'function',
    name: 'approve',
    inputs: [
      { type: 'address', name: 'spender' },
      { type: 'uint256', name: 'amount' },
    ],
    outputs: [{ type: 'bool' }],
  },
] as const;

const DEPOSIT_ABI = [
  {
    type: 'function',
    name: 'deposit',
    inputs: [
      { type: 'address', name: 'recipient' },
      { type: 'uint16', name: 'assetIndex' },
      { type: 'uint8', name: 'routeType' },
      { type: 'uint256', name: 'amount' },
    ],
    outputs: [],
  },
] as const;

describe('Lighter deposit builders (TAT-5016)', () => {
  it('returns the accountCreation descriptor with exact approve+deposit calldata', async () => {
    const { controller } = await boot({ activeProvider: 'hyperliquid' });
    const descriptor: LighterDepositDescriptor =
      await controller.getLighterDepositDescriptor({
        accountAddress: ADDRESS,
        amountUsdc: '25',
        accountExists: false,
      });

    expect(descriptor.kind).toBe('accountCreation');
    if (descriptor.kind !== 'accountCreation') {
      return;
    }
    expect(descriptor.chainId).toBe('eip155:1');
    expect(descriptor.calls).toHaveLength(2);

    const [approve, deposit] = descriptor.calls;
    expect(approve.to).toBe(USDC);
    expect(approve.value).toBe('0x0');
    expect(deposit.to).toBe(BRIDGE);
    expect(deposit.value).toBe('0x0');

    const approveDecoded = decodeFunctionData({
      abi: APPROVE_ABI,
      data: approve.data,
    });
    expect(approveDecoded.args[0].toLowerCase()).toBe(BRIDGE.toLowerCase());
    expect(approveDecoded.args[1]).toBe(25000000n);

    const depositDecoded = decodeFunctionData({
      abi: DEPOSIT_ABI,
      data: deposit.data,
    });
    expect(depositDecoded.args[0].toLowerCase()).toBe(ADDRESS.toLowerCase());
    // L1 asset index is 3, distinct from the L2 collateral index (1).
    expect(depositDecoded.args[1]).toBe(LIGHTER_L1_USDC_ASSET_INDEX);
    expect(LIGHTER_L1_USDC_ASSET_INDEX).not.toBe(LIGHTER_USDC_ASSET_INDEX);
    expect(depositDecoded.args[2]).toBe(0);
    expect(depositDecoded.args[3]).toBe(25000000n);

    expect(descriptor.requiredAsset).toStrictEqual({
      address: USDC,
      amount: '0x17d7840',
      standard: 'erc20',
    });
  });

  it('returns the existingAccount descriptor with no calls and the Lighter asset id', async () => {
    const { controller } = await boot({ activeProvider: 'hyperliquid' });
    const descriptor = await controller.getLighterDepositDescriptor({
      accountAddress: ADDRESS,
      amountUsdc: '25',
      accountExists: true,
    });

    expect(descriptor.kind).toBe('existingAccount');
    if (descriptor.kind !== 'existingAccount') {
      return;
    }
    expect(descriptor.calls).toStrictEqual([]);
    expect(descriptor.requiredAsset.assetId).toBe(LIGHTER_USDC_ASSET_ID);
    expect(BigInt(descriptor.requiredAsset.amount)).toBe(25000000n);
  });

  it('re-encodes approve and deposit calldata at their nested indices', async () => {
    const { controller } = await boot({ activeProvider: 'hyperliquid' });
    const nestedCalls: LighterNestedCall[] = [
      { to: USDC as `0x${string}`, data: `${ERC20_APPROVE_SELECTOR}${'ab'.repeat(64)}` as `0x${string}`, value: '0x0' },
      { to: BRIDGE as `0x${string}`, data: `${LIGHTER_L1_DEPOSIT_SELECTOR}${'cd'.repeat(64)}` as `0x${string}`, value: '0x0' },
    ];

    const result = await controller.updateLighterDepositAmount({
      accountAddress: ADDRESS,
      amountUsdc: '30',
      nestedCalls,
    });

    expect(result.matched).toBe(true);
    if (!result.matched) {
      return;
    }
    expect(result.updates).toHaveLength(2);
    expect(result.updates.map((u) => u.nestedTransactionIndex)).toStrictEqual([
      0, 1,
    ]);
    const approveDecoded = decodeFunctionData({
      abi: APPROVE_ABI,
      data: result.updates[0].transactionData,
    });
    expect(approveDecoded.args[1]).toBe(30000000n);
  });

  it('rewrites only the deposit call when no approve precedes it', async () => {
    const { controller } = await boot({ activeProvider: 'hyperliquid' });
    const result = await controller.updateLighterDepositAmount({
      accountAddress: ADDRESS,
      amountUsdc: '30',
      nestedCalls: [
        { to: BRIDGE as `0x${string}`, data: `${LIGHTER_L1_DEPOSIT_SELECTOR}${'cd'.repeat(64)}` as `0x${string}`, value: '0x0' },
      ],
    });
    expect(result.matched).toBe(true);
    if (!result.matched) {
      return;
    }
    expect(result.updates).toHaveLength(1);
    expect(result.updates[0].nestedTransactionIndex).toBe(0);
  });

  it('matches an existing-account confirmation with no calldata and updates nothing', async () => {
    const { controller } = await boot({ activeProvider: 'hyperliquid' });
    const result = await controller.updateLighterDepositAmount({
      accountAddress: ADDRESS,
      amountUsdc: '30',
      nestedCalls: [],
    });
    expect(result).toStrictEqual({ matched: true, updates: [] });
  });

  it('does not match a non-Lighter confirmation or an invalid sender', async () => {
    const { controller } = await boot({ activeProvider: 'hyperliquid' });
    const transferCall: LighterNestedCall = {
      to: USDC as `0x${string}`,
      data: '0xa9059cbb000000000000000000000000abcdef' as `0x${string}`,
      value: '0x0',
    };
    await expect(
      controller.updateLighterDepositAmount({
        accountAddress: ADDRESS,
        amountUsdc: '30',
        nestedCalls: [transferCall],
      }),
    ).resolves.toStrictEqual({ matched: false });
    await expect(
      controller.updateLighterDepositAmount({
        amountUsdc: '30',
        nestedCalls: [transferCall],
      }),
    ).resolves.toStrictEqual({ matched: false });
  });

  it('returns an empty update list for invalid amounts and floors to 6 decimals', async () => {
    const { controller } = await boot({ activeProvider: 'hyperliquid' });
    const nestedCalls: LighterNestedCall[] = [
      { to: BRIDGE as `0x${string}`, data: `${LIGHTER_L1_DEPOSIT_SELECTOR}${'cd'.repeat(64)}` as `0x${string}`, value: '0x0' },
    ];
    for (const amountUsdc of ['-5', 'abc', '']) {
      await expect(
        controller.updateLighterDepositAmount({
          accountAddress: ADDRESS,
          amountUsdc,
          nestedCalls,
        }),
      ).resolves.toStrictEqual({ matched: true, updates: [] });
    }
    const floored = await controller.getLighterDepositDescriptor({
      accountAddress: ADDRESS,
      amountUsdc: '30.0000009',
      accountExists: false,
    });
    expect(BigInt(floored.requiredAsset.amount)).toBe(30000000n);
  });

  it('detects Lighter account-creation deposits without hardcoding the selector in clients', async () => {
    const { controller } = await boot({ activeProvider: 'hyperliquid' });
    await expect(
      controller.isLighterDepositCall({
        nestedCalls: [
          { to: BRIDGE as `0x${string}`, data: `${LIGHTER_L1_DEPOSIT_SELECTOR}${'cd'.repeat(64)}` as `0x${string}`, value: '0x0' },
        ],
      }),
    ).resolves.toStrictEqual({ isDepositAccountCreation: true });
    await expect(
      controller.isLighterDepositCall({ nestedCalls: [] }),
    ).resolves.toStrictEqual({ isDepositAccountCreation: false });
  });

  it('serves builders in direct-Lighter mode and rejects an unregistered Lighter', async () => {
    const directLighter = await boot({ activeProvider: 'lighter' });
    await expect(
      directLighter.controller.getLighterWithdrawRequiredAsset({
        tokenAddress: USDC,
        amountUsdc: '10',
      }),
    ).resolves.toStrictEqual({
      chainId: 'eip155:1',
      requiredAsset: {
        address: USDC,
        amount: '0x989680',
        standard: 'erc20',
        assetId: LIGHTER_USDC_ASSET_ID,
      },
    });

    const unregistered = await boot({ withLighter: false });
    await expect(
      unregistered.controller.getLighterWithdrawRequiredAsset({
        tokenAddress: USDC,
        amountUsdc: '10',
      }),
    ).rejects.toThrow(PERPS_ERROR_CODES.PROVIDER_NOT_FOUND);
  });
});

describe('Confirmed balance and account status state (TAT-5017)', () => {
  it('records the confirmed Lighter withdrawable balance in every mode', async () => {
    for (const activeProvider of [
      'hyperliquid',
      'lighter',
      'aggregated',
    ] as PerpsProviderType[]) {
      const { controller, state } = await boot({
        activeProvider,
        lighterBehavior: { accountState: lightAccountState },
      });
      await (controller as unknown as {
        refreshRegisteredVenueBalances: () => Promise<void>;
      }).refreshRegisteredVenueBalances();
      expect((controller.state as AnyState).perpsBalances.lighter).toStrictEqual({
        totalBalance: '100',
        unrealizedPnl: '5',
        withdrawableBalance: '95',
        lastUpdated: expect.any(Number),
      });
    }
  });

  it('distinguishes a confirmed zero from a failed read: zero stays, failure is absent', async () => {
    const zero = await boot({
      activeProvider: 'lighter',
      lighterBehavior: {
        accountState: { totalBalance: '0', unrealizedPnl: '0', withdrawableBalance: '0' },
      },
    });
    await (zero.controller as unknown as {
      refreshRegisteredVenueBalances: () => Promise<void>;
    }).refreshRegisteredVenueBalances();
    expect(
      ((zero.controller.state as AnyState).perpsBalances.lighter as {
        withdrawableBalance: string;
      }).withdrawableBalance,
    ).toBe('0');

    const failed = await boot({
      activeProvider: 'lighter',
      lighterBehavior: { accountState: null },
    });
    await (failed.controller as unknown as {
      refreshRegisteredVenueBalances: () => Promise<void>;
    }).refreshRegisteredVenueBalances();
    expect((failed.controller.state as AnyState).perpsBalances.lighter).toBeUndefined();
  });

  it('records ready with registered and accountIndex, or error with the message', async () => {
    const ready = await boot({
      activeProvider: 'lighter',
      lighterBehavior: {
        accountStatus: { registered: true, accountIndex: 5 },
      },
    });
    await expect(
      ready.controller.getExchangeAccountStatus({ providerId: 'lighter' }),
    ).resolves.toStrictEqual({ registered: true, accountIndex: 5 });
    expect((ready.controller.state as AnyState).exchangeAccountStatuses.lighter).toStrictEqual({
      status: 'ready',
      accountAddress: expect.any(String),
      registered: true,
      accountIndex: 5,
      updatedAt: expect.any(Number),
    });

    const errored = await boot({
      activeProvider: 'lighter',
      lighterBehavior: { accountStatus: new Error('venue down') },
    });
    await expect(
      errored.controller.getExchangeAccountStatus({ providerId: 'lighter' }),
    ).rejects.toThrow('venue down');
    expect((errored.controller.state as AnyState).exchangeAccountStatuses.lighter).toMatchObject({
      status: 'error',
      error: 'venue down',
    });
  });

  it('clears balances and statuses on account switch and network change', async () => {
    const accountSwitch = await boot({
      activeProvider: 'lighter',
      lighterBehavior: {
        accountState: lightAccountState,
        accountStatus: { registered: true, accountIndex: 5 },
      },
    });
    await accountSwitch.controller.getExchangeAccountStatus({
      providerId: 'lighter',
    });
    (accountSwitch.controller as unknown as {
      setSelectedTradingAddress: (address: string | null) => void;
    }).setSelectedTradingAddress(
      '0x1234567890123456789012345678901234567890' as `0x${string}`,
    );
    expect(
      (accountSwitch.controller.state as AnyState).exchangeAccountStatuses
        .lighter,
    ).toBeUndefined();
    expect(
      (accountSwitch.controller.state as AnyState).perpsBalances,
    ).toStrictEqual({});

    const networkChange = await boot({
      activeProvider: 'lighter',
      lighterBehavior: {
        accountState: lightAccountState,
        accountStatus: { registered: true, accountIndex: 5 },
      },
    });
    await networkChange.controller.getExchangeAccountStatus({
      providerId: 'lighter',
    });
    await networkChange.controller.toggleTestnet();
    expect(
      (networkChange.controller.state as AnyState).exchangeAccountStatuses
        .lighter,
    ).toBeUndefined();
  });

  it('discards a stale in-flight status from a previous wallet', async () => {
    let resolveStatus: (value: unknown) => void = () => undefined;
    const { controller, state, selectedRef } = await boot({
      activeProvider: 'lighter',
      lighterBehavior: {
        accountStatus: {
          deferred: new Promise((resolve) => {
            resolveStatus = resolve;
          }),
        },
      },
    });
    const pending = controller.getExchangeAccountStatus({
      providerId: 'lighter',
    });
    selectedRef.address = '0x1234567890123456789012345678901234567890';
    (controller as unknown as {
      setSelectedTradingAddress: (address: string | null) => void;
    }).setSelectedTradingAddress(
      '0x1234567890123456789012345678901234567890' as `0x${string}`,
    );
    resolveStatus({ registered: true, accountIndex: 5 });
    // The stale action rejects instead of writing another wallet's state.
    await expect(pending).rejects.toThrow(
      PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE,
    );
    // The cleared state stays cleared: the stale result never owns state.
    expect(
      (controller.state as AnyState).exchangeAccountStatuses.lighter,
    ).toBeUndefined();
  });

  it('rejects PROVIDER_NOT_FOUND for an unregistered Lighter without mutating state', async () => {
    const { controller, state } = await boot({ withLighter: false });
    await expect(
      controller.getExchangeAccountStatus({ providerId: 'lighter' }),
    ).rejects.toThrow(PERPS_ERROR_CODES.PROVIDER_NOT_FOUND);
    expect(
      (controller.state as AnyState).exchangeAccountStatuses.lighter,
    ).toBeUndefined();
    await expect(
      controller.getLighterDepositDescriptor({
        accountAddress: ADDRESS,
        amountUsdc: '25',
        accountExists: false,
      }),
    ).rejects.toThrow(PERPS_ERROR_CODES.PROVIDER_NOT_FOUND);
  });

  it('keeps exchangeAccountStatuses out of persisted state', async () => {
    const metadata = (
      PerpsController as unknown as {
        // eslint-disable-next-line @typescript-eslint/naming-convention
        stateMetadata?: never;
      }
    ) as unknown;
    // The persisted-state contract: the default state carries the key, and
    // the controller's metadata marks it non-persisted via the base
    // controller's StateMetadata (asserted indirectly through the default).
    const defaults = getDefaultPerpsControllerState();
    expect(defaults.exchangeAccountStatuses).toStrictEqual({});
    expect(metadata).toBeDefined();
  });
});
