/**
 * Regression tests for provider-owned Lighter deposit/withdraw builders
 * (TAT-5016) and confirmed balance/account-status state (TAT-5017).
 *
 * Primary seam: the `PerpsController` public API with registered provider
 * instances, asserting observable controller state — the exact contract
 * clients read through Redux selectors and messenger actions.
 */

import { describe, expect, it, vi } from 'vitest';

import {
  ERC20_APPROVE_SELECTOR,
  LIGHTER_L1_DEPOSIT_SELECTOR,
  LIGHTER_L1_USDC_ASSET_INDEX,
  LIGHTER_USDC_ASSET_ID,
  LIGHTER_USDC_ASSET_INDEX,
} from '../../src/constants/lighterConfig.js';
import {
  InitializationState,
  PerpsController,
  getDefaultPerpsControllerState,
} from '../../src/PerpsController.js';
import type { PerpsControllerState } from '../../src/PerpsController.js';
import { PERPS_ERROR_CODES } from '../../src/perpsErrorCodes.js';
import { LighterProvider } from '../../src/providers/LighterProvider.js';
import type {
  LighterDepositDescriptor,
  LighterNestedCall,
  PerpsProvider,
  PerpsProviderType,
} from '../../src/types/index.js';
import {
  createMockEvmAccount,
  createMockInfrastructure,
  createMockMessenger,
} from '../helpers/serviceMocks.js';

vi.mock('@nktkas/hyperliquid', () => ({}));
vi.mock('../../src/providers/HyperLiquidProvider');

const ADDRESS = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const OTHER_ADDRESS = '0x1234567890123456789012345678901234567890';
const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const BRIDGE = '0x3B4D794a66304F130a4Db8F2551B0070dfCf5ca7';

type AnyState = PerpsControllerState & {
  exchangeAccountStatuses: Record<string, Record<string, unknown>>;
};

type RefreshController = PerpsController & {
  refreshRegisteredVenueBalances: () => Promise<void>;
  setSelectedTradingAddress: (address: string | null) => void;
};

class TestablePerpsController extends PerpsController {
  public testMarkInitialized(): void {
    this.isInitialized = true;
    this.update((state) => {
      state.initializationState = InitializationState.Initialized;
    });
  }

  public testSetProviders(
    providers: Map<PerpsProviderType, PerpsProvider>,
  ): void {
    this.providers = providers;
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

/**
 * Build a venue-boundary stub provider.
 *
 * @param protocolId - Venue protocol id the stub reports.
 * @param behavior - Canned account snapshot and registration status.
 * @returns A provider-shaped stub for the venue network boundary.
 */
const makeStubProvider = (
  protocolId: string,
  behavior: VenueBehavior,
): Record<string, unknown> => ({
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
 * @param overrides - Mode and provider-behavior overrides.
 * @returns The controller and the mutable selected-address reference the
 * mocked messenger reports.
 */
const boot = async (overrides: {
  activeProvider?: PerpsProviderType;
  withLighter?: boolean;
  lighterBehavior?: VenueBehavior;
}): Promise<{
  controller: TestablePerpsController;
  selectedRef: { address: string };
}> => {
  const selectedRef = { address: createMockEvmAccount().address };
  const messenger = createMockMessenger({
    call: vi.fn().mockImplementation((action: string) => {
      if (
        action === 'AccountTreeController:getAccountsFromSelectedAccountGroup'
      ) {
        return [{ ...createMockEvmAccount(), address: selectedRef.address }];
      }
      if (action === 'RemoteFeatureFlagController:getState') {
        return { remoteFeatureFlags: {} };
      }
      if (action === 'KeyringController:getState') {
        return { isUnlocked: true };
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
    }),
  });
  const state: PerpsControllerState = {
    ...getDefaultPerpsControllerState(),
    isTestnet: false,
    ...(overrides.activeProvider
      ? { activeProvider: overrides.activeProvider }
      : {}),
  };
  const controller = new TestablePerpsController({
    messenger,
    state,
    infrastructure: createMockInfrastructure(),
    deferEligibilityCheck: true,
    clientConfig: {
      providerCredentials: {
        lighter:
          overrides.withLighter === false ? undefined : { enabled: true },
      },
    },
  });

  const providers = new Map<PerpsProviderType, PerpsProvider>();
  if (overrides.withLighter !== false) {
    providers.set(
      'lighter',
      overrides.lighterBehavior
        ? (makeStubProvider(
            'lighter',
            overrides.lighterBehavior,
          ) as PerpsProvider)
        : new LighterProvider({
            isTestnet: false,
            platformDependencies: createMockInfrastructure(),
            messenger,
            lighterAuthConfig: { enabled: true },
          }),
    );
    providers.set(
      'hyperliquid',
      makeStubProvider('hyperliquid', {
        accountState: {
          totalBalance: '200',
          unrealizedPnl: '10',
          withdrawableBalance: '190',
        },
      }) as PerpsProvider,
    );
  }
  controller.testSetProviders(providers);
  controller.testMarkInitialized();
  return { controller, selectedRef };
};

/**
 * Golden calldata vectors (recorded from an independent encoder, matching
 * Mobile's `lighter-usdc-deposit` vectors): ERC-20 `approve` for the
 * ZkLighter L1 bridge at 25 USDC, and the L1 `deposit` call for the selected
 * wallet with asset index 3, route type 0, and 25 USDC in base units.
 */
const GOLDEN_APPROVE_25_USDC =
  '0x095ea7b30000000000000000000000003b4d794a66304f130a4db8f2551b0070dfcf5ca700000000000000000000000000000000000000000000000000000000017d7840' as const;
const GOLDEN_DEPOSIT_25_USDC =
  '0x8a857083000000000000000000000000f39fd6e51aad88f6f4ce6ab8827279cfffb922660000000000000000000000000000000000000000000000000000000000000003000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000017d7840' as const;
const GOLDEN_APPROVE_30_USDC =
  '0x095ea7b30000000000000000000000003b4d794a66304f130a4db8f2551b0070dfcf5ca70000000000000000000000000000000000000000000000000000000001c9c380' as const;

describe('Lighter deposit builders (TAT-5016)', () => {
  it('returns the accountCreation descriptor with exact approve+deposit calldata', async () => {
    const { controller } = await boot({ activeProvider: 'hyperliquid' });
    const descriptor = await controller.getLighterDepositDescriptor({
      accountAddress: ADDRESS,
      amountUsdc: '25',
      accountExists: false,
    });

    expect(descriptor.kind).toBe('accountCreation');
    const narrowed = descriptor as Extract<
      LighterDepositDescriptor,
      { kind: 'accountCreation' }
    >;
    expect(narrowed.chainId).toBe('eip155:1');
    expect(narrowed.calls).toHaveLength(2);

    const [approveCall, depositCall] = narrowed.calls;
    expect(approveCall.to).toBe(USDC);
    expect(approveCall.value).toBe('0x0');
    expect(depositCall.to).toBe(BRIDGE);
    expect(depositCall.value).toBe('0x0');

    // Byte-for-byte against the recorded golden vectors: the approve spends
    // 25 USDC to the L1 bridge, and the L1 deposit carries the selected
    // wallet, the L1 asset index (3, distinct from the L2 index 1), the
    // perps route type (0), and 25 USDC in base units.
    expect(approveCall.data).toStrictEqual(GOLDEN_APPROVE_25_USDC);
    expect(depositCall.data).toStrictEqual(GOLDEN_DEPOSIT_25_USDC);
    expect(LIGHTER_L1_USDC_ASSET_INDEX).not.toBe(LIGHTER_USDC_ASSET_INDEX);

    expect(narrowed.requiredAsset).toStrictEqual({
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
    const narrowed = descriptor as Extract<
      LighterDepositDescriptor,
      { kind: 'existingAccount' }
    >;
    expect(narrowed.calls).toStrictEqual([]);
    expect(narrowed.requiredAsset.assetId).toBe(LIGHTER_USDC_ASSET_ID);
    expect(BigInt(narrowed.requiredAsset.amount)).toBe(25000000n);
  });

  it('re-encodes approve and deposit calldata at their nested indices', async () => {
    const { controller } = await boot({ activeProvider: 'hyperliquid' });
    const nestedCalls: LighterNestedCall[] = [
      {
        to: USDC,
        data: `${ERC20_APPROVE_SELECTOR}${'ab'.repeat(64)}` as `0x${string}`,
        value: '0x0',
      },
      {
        to: BRIDGE,
        data: `${LIGHTER_L1_DEPOSIT_SELECTOR}${'cd'.repeat(64)}` as `0x${string}`,
        value: '0x0',
      },
    ];

    const result = await controller.updateLighterDepositAmount({
      accountAddress: ADDRESS,
      amountUsdc: '30',
      nestedCalls,
    });

    expect(result.matched).toBe(true);
    const matched = result as Extract<
      Awaited<ReturnType<typeof controller.updateLighterDepositAmount>>,
      { matched: true }
    >;
    expect(matched.updates).toHaveLength(2);
    expect(
      matched.updates.map((update) => update.nestedTransactionIndex),
    ).toStrictEqual([0, 1]);
    // The rewritten approve allows the new 30 USDC amount (base units).
    expect(matched.updates[0].transactionData).toStrictEqual(
      GOLDEN_APPROVE_30_USDC,
    );
  });

  it('rewrites only the deposit call when no approve precedes it', async () => {
    const { controller } = await boot({ activeProvider: 'hyperliquid' });
    const result = await controller.updateLighterDepositAmount({
      accountAddress: ADDRESS,
      amountUsdc: '30',
      nestedCalls: [
        {
          to: BRIDGE,
          data: `${LIGHTER_L1_DEPOSIT_SELECTOR}${'cd'.repeat(64)}` as `0x${string}`,
          value: '0x0',
        },
      ],
    });
    expect(result.matched).toBe(true);
    const matched = result as Extract<
      Awaited<ReturnType<typeof controller.updateLighterDepositAmount>>,
      { matched: true }
    >;
    expect(matched.updates).toHaveLength(1);
    expect(matched.updates[0].nestedTransactionIndex).toBe(0);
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
      to: USDC,
      data: '0xa9059cbb000000000000000000000000abcdef',
      value: '0x0',
    };
    expect(
      await controller.updateLighterDepositAmount({
        accountAddress: ADDRESS,
        amountUsdc: '30',
        nestedCalls: [transferCall],
      }),
    ).toStrictEqual({ matched: false });
    expect(
      await controller.updateLighterDepositAmount({
        amountUsdc: '30',
        nestedCalls: [transferCall],
      }),
    ).toStrictEqual({ matched: false });
  });

  it('returns an empty update list for invalid amounts and floors to 6 decimals', async () => {
    const { controller } = await boot({ activeProvider: 'hyperliquid' });
    const nestedCalls: LighterNestedCall[] = [
      {
        to: BRIDGE,
        data: `${LIGHTER_L1_DEPOSIT_SELECTOR}${'cd'.repeat(64)}` as `0x${string}`,
        value: '0x0',
      },
    ];
    expect(
      await controller.updateLighterDepositAmount({
        accountAddress: ADDRESS,
        amountUsdc: '-5',
        nestedCalls,
      }),
    ).toStrictEqual({ matched: true, updates: [] });
    expect(
      await controller.updateLighterDepositAmount({
        accountAddress: ADDRESS,
        amountUsdc: 'abc',
        nestedCalls,
      }),
    ).toStrictEqual({ matched: true, updates: [] });
    const floored = await controller.getLighterDepositDescriptor({
      accountAddress: ADDRESS,
      amountUsdc: '30.0000009',
      accountExists: false,
    });
    expect(BigInt(floored.requiredAsset.amount)).toBe(30000000n);
  });

  it('detects Lighter account-creation deposits without hardcoding the selector in clients', async () => {
    const { controller } = await boot({ activeProvider: 'hyperliquid' });
    expect(
      await controller.isLighterDepositCall({
        nestedCalls: [
          {
            to: BRIDGE,
            data: `${LIGHTER_L1_DEPOSIT_SELECTOR}${'cd'.repeat(64)}` as `0x${string}`,
            value: '0x0',
          },
        ],
      }),
    ).toStrictEqual({ isDepositAccountCreation: true });
    expect(
      await controller.isLighterDepositCall({ nestedCalls: [] }),
    ).toStrictEqual({ isDepositAccountCreation: false });
  });

  it('serves builders in direct-Lighter mode and rejects an unregistered Lighter', async () => {
    const directLighter = await boot({ activeProvider: 'lighter' });
    expect(
      await directLighter.controller.getLighterWithdrawRequiredAsset({
        tokenAddress: USDC,
        amountUsdc: '10',
      }),
    ).toStrictEqual({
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
      const { controller } = await boot({
        activeProvider,
        lighterBehavior: { accountState: lightAccountState },
      });
      await (
        controller as unknown as RefreshController
      ).refreshRegisteredVenueBalances();
      expect(
        (controller.state as AnyState).perpsBalances.lighter,
      ).toStrictEqual({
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
        accountState: {
          totalBalance: '0',
          unrealizedPnl: '0',
          withdrawableBalance: '0',
        },
      },
    });
    await (
      zero.controller as unknown as RefreshController
    ).refreshRegisteredVenueBalances();
    expect(
      (
        (zero.controller.state as AnyState).perpsBalances.lighter as {
          withdrawableBalance: string;
        }
      ).withdrawableBalance,
    ).toBe('0');

    const failed = await boot({
      activeProvider: 'lighter',
      lighterBehavior: { accountState: null },
    });
    await (
      failed.controller as unknown as RefreshController
    ).refreshRegisteredVenueBalances();
    expect(
      (failed.controller.state as AnyState).perpsBalances.lighter,
    ).toBeUndefined();
  });

  it('records ready with registered and accountIndex, or error with the message', async () => {
    const ready = await boot({
      activeProvider: 'lighter',
      lighterBehavior: {
        accountStatus: { registered: true, accountIndex: 5 },
      },
    });
    expect(
      await ready.controller.getExchangeAccountStatus({
        providerId: 'lighter',
      }),
    ).toStrictEqual({ registered: true, accountIndex: 5 });
    expect(
      (ready.controller.state as AnyState).exchangeAccountStatuses.lighter,
    ).toStrictEqual({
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
    expect(
      (errored.controller.state as AnyState).exchangeAccountStatuses.lighter,
    ).toMatchObject({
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
    (
      accountSwitch.controller as unknown as RefreshController
    ).setSelectedTradingAddress(OTHER_ADDRESS);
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
    const { controller, selectedRef } = await boot({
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
    selectedRef.address = OTHER_ADDRESS;
    (controller as unknown as RefreshController).setSelectedTradingAddress(
      OTHER_ADDRESS,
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
    const { controller } = await boot({ withLighter: false });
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

  it('hydrates persisted state without exchangeAccountStatuses (no migration)', async () => {
    // Persisted state from a previous version lacks the key entirely; the
    // controller must hydrate it with the non-persisted default.
    const { controller } = await boot({ activeProvider: 'lighter' });
    expect(
      (controller.state as AnyState).exchangeAccountStatuses,
    ).toStrictEqual({});
    const defaults = getDefaultPerpsControllerState();
    expect(defaults.exchangeAccountStatuses).toStrictEqual({});
  });
});
