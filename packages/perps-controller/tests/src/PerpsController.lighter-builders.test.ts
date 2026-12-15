/**
 * Regression tests for provider-owned Lighter deposit/withdraw builders
 * and confirmed balance/account-status state.
 *
 * Primary seam: the `PerpsController` public API with registered provider
 * instances, asserting observable controller state — the exact contract
 * clients read through Redux selectors and messenger actions.
 */

import { describe, expect, it, vi } from 'vitest';

import {
  LIGHTER_L1_USDC_ASSET_INDEX,
  LIGHTER_USDC_ASSET_ID,
  LIGHTER_USDC_ASSET_INDEX,
} from '../../src/constants/lighterConfig.js';
import { PerpsControllerError } from '../../src/errors.js';
import {
  InitializationState,
  PerpsController,
  getDefaultPerpsControllerState,
  PERPS_ERROR_CODES,
} from '../../src/index.js';
import type {
  AccountState,
  PerpsEvmCall,
  PerpsActiveProviderMode,
  PerpsProvider,
  PerpsProviderType,
  PerpsControllerState,
} from '../../src/index.js';
import { AggregatedPerpsProvider } from '../../src/providers/AggregatedPerpsProvider.js';
import { LighterProvider } from '../../src/providers/LighterProvider.js';
import {
  createDeferred,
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
const ARBITRUM_USDC = '0xaf88d065e77c8cC2239327C5EDb3A432268e5831';

class TestablePerpsController extends PerpsController {
  public testMarkInitialized(): void {
    this.isInitialized = true;
    this.update((state) => {
      state.initializationState = InitializationState.Initialized;
    });
  }

  public testSetProviders(
    providers: Map<PerpsProviderType, PerpsProvider>,
    active?: PerpsProvider,
  ): void {
    this.providers = providers;
    this.activeProviderInstance = active ?? null;
  }
}

const lightAccountState: AccountState = {
  totalBalance: '100',
  spendableBalance: '95',
  unrealizedPnl: '5',
  withdrawableBalance: '95',
  marginUsed: '0',
  returnOnEquity: '0',
  exchangeAccountStatus: { registered: true, accountIndex: 5 },
};

type VenueBehavior = {
  getAccountState?: PerpsProvider['getAccountState'];
  getExchangeAccountStatus?: PerpsProvider['getExchangeAccountStatus'];
  subscribeToAccount?: PerpsProvider['subscribeToAccount'];
};

/**
 * @param protocolId - Stub venue ID.
 * @param behavior - Venue boundary reads and subscription overrides.
 * @returns A stub with the provider methods exercised in this suite.
 */
function makeStubProvider(
  protocolId: string,
  behavior: VenueBehavior,
): PerpsProvider {
  const provider: Partial<PerpsProvider> = {
    protocolId,
    getAccountState: async () => lightAccountState,
    ...behavior,
  };
  return provider as PerpsProvider;
}

/**
 * Boot a controller with the given mode and registered provider instances.
 * The Lighter provider is the real class when builders are under test, or a
 * venue-boundary stub when account reads are.
 * @param overrides - Mode and provider-behavior overrides.
 * @returns The controller and the mutable selected-address reference the
 * mocked messenger reports.
 */
const boot = async (overrides: {
  activeProvider?: PerpsActiveProviderMode;
  isTestnet?: boolean;
  withLighter?: boolean;
  lighterBehavior?: VenueBehavior;
  hyperliquidBehavior?: VenueBehavior;
  state?: Partial<PerpsControllerState>;
}): Promise<{
  controller: TestablePerpsController;
  selectWallet: (address: string | null) => void;
}> => {
  let selectedAddress: string | null = createMockEvmAccount().address;
  const messenger = createMockMessenger({
    call: vi.fn().mockImplementation((action: string) => {
      if (
        action === 'AccountTreeController:getAccountsFromSelectedAccountGroup'
      ) {
        return selectedAddress === null
          ? []
          : [{ ...createMockEvmAccount(), address: selectedAddress }];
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
  const state: Partial<PerpsControllerState> = {
    ...overrides.state,
    isTestnet: overrides.isTestnet ?? false,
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
        ? makeStubProvider('lighter', overrides.lighterBehavior)
        : new LighterProvider({
            isTestnet: overrides.isTestnet ?? false,
            platformDependencies: createMockInfrastructure(),
            messenger,
            lighterAuthConfig: { enabled: true },
          }),
    );
    providers.set(
      'hyperliquid',
      makeStubProvider('hyperliquid', {
        getAccountState: async () => ({
          ...lightAccountState,
          totalBalance: '200',
          exchangeAccountStatus: undefined,
        }),
        ...overrides.hyperliquidBehavior,
      }),
    );
  }
  const { activeProvider = 'hyperliquid' } = overrides;
  controller.testSetProviders(
    providers,
    activeProvider === 'aggregated'
      ? new AggregatedPerpsProvider({
          providers,
          defaultProvider: 'hyperliquid',
          infrastructure: createMockInfrastructure(),
        })
      : providers.get(activeProvider),
  );
  controller.testMarkInitialized();
  return {
    controller,
    selectWallet: (address) => {
      selectedAddress = address;
      for (const [event, handler] of messenger.subscribe.mock.calls) {
        if (event === 'AccountTreeController:selectedAccountGroupChange') {
          (handler as (groupId: string) => void)(
            address === null ? '' : 'next-group',
          );
        }
      }
    },
  };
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
const GOLDEN_DEPOSIT_30_USDC = GOLDEN_DEPOSIT_25_USDC.replace(
  /17d7840$/u,
  '1c9c380',
);

describe('Lighter deposit builders', () => {
  it('returns the accountCreation descriptor with exact approve+deposit calldata', async () => {
    const { controller } = await boot({ activeProvider: 'hyperliquid' });
    const descriptor = controller.getDepositDescriptor({
      providerId: 'lighter',
      accountAddress: ADDRESS,
      amountUsdc: '25',
      accountExists: false,
    });

    expect(descriptor.kind).toBe('accountCreation');
    expect.assert(descriptor.kind === 'accountCreation');
    expect(descriptor.chainId).toBe('eip155:1');
    expect(descriptor.calls).toHaveLength(2);

    const [approveCall, depositCall] = descriptor.calls;
    expect(approveCall.to).toBe(USDC);
    expect(approveCall.value).toBe('0x0');
    expect(depositCall.to).toBe(BRIDGE);
    expect(depositCall.value).toBe('0x0');

    // Byte-for-byte against the recorded golden vectors: the approve spends
    // 25 USDC to the L1 bridge, and the L1 deposit carries the selected
    // wallet, the USDC asset index (3 on both L1 and L2), the
    // perps route type (0), and 25 USDC in base units.
    expect(approveCall.data).toStrictEqual(GOLDEN_APPROVE_25_USDC);
    expect(depositCall.data).toStrictEqual(GOLDEN_DEPOSIT_25_USDC);
    expect(LIGHTER_L1_USDC_ASSET_INDEX).toBe(3);
    expect(LIGHTER_USDC_ASSET_INDEX).toBe(3);

    expect(descriptor.requiredAsset).toStrictEqual({
      address: USDC,
      amount: '0x17d7840',
      standard: 'erc20',
    });
  });

  it.each([
    { accountExists: false, amountUsdc: '0', expectedKind: 'accountCreation' },
    { accountExists: true, amountUsdc: '', expectedKind: 'existingAccount' },
  ])(
    'builds a non-submittable draft before the first amount ($expectedKind)',
    async ({ accountExists, amountUsdc, expectedKind }) => {
      const { controller } = await boot({});
      const params = {
        providerId: 'lighter',
        accountAddress: ADDRESS,
        accountExists,
      } as const;
      expect(
        controller.getDepositDescriptor({ ...params, amountUsdc }),
      ).toStrictEqual({
        kind: 'draft',
        chainId: 'eip155:1',
        calls: [],
      });
      expect(
        controller.getDepositDescriptor({ ...params, amountUsdc: '25' }),
      ).toMatchObject({
        kind: expectedKind,
        requiredAsset: { amount: '0x17d7840' },
      });
    },
  );

  it.each([
    { tokenAddress: ARBITRUM_USDC, chainId: 'eip155:42161' },
    { tokenAddress: USDC, chainId: 'eip155:1' },
  ])(
    'preserves the $chainId confirmation token while reserving Lighter funds',
    async ({ tokenAddress, chainId }) => {
      const { controller } = await boot({});
      expect(
        controller.getWithdrawRequiredAsset({
          providerId: 'lighter',
          tokenAddress,
          amountUsdc: '25',
        }),
      ).toStrictEqual({
        chainId,
        requiredAsset: {
          address: tokenAddress,
          amount: '0x17d7840',
          standard: 'erc20',
          assetId: LIGHTER_USDC_ASSET_ID,
        },
      });
    },
  );

  it('rejects an unrelated withdrawal confirmation token', async () => {
    const { controller } = await boot({});
    expect(() =>
      controller.getWithdrawRequiredAsset({
        providerId: 'lighter',
        tokenAddress: OTHER_ADDRESS,
        amountUsdc: '25',
      }),
    ).toThrow(PERPS_ERROR_CODES.WITHDRAW_ASSET_NOT_SUPPORTED);
  });

  it('builds Sepolia confirmations and routes withdrawals to the same bridge', async () => {
    const { controller } = await boot({
      isTestnet: true,
      activeProvider: 'lighter',
    });
    const tokenAddress = '0x3A89B754Db3a1DD32c84E79823B2A75b5e4c5D6f';
    const bridge = '0x8097184DC3855088d3FC70D1573aaB68b8B0bec5';
    const request = {
      providerId: 'lighter',
      accountAddress: ADDRESS,
      amountUsdc: '25',
    } as const;
    const { calls, chainId } = controller.getDepositDescriptor({
      ...request,
      accountExists: false,
    });
    expect(chainId).toBe('eip155:11155111');
    expect(calls).toMatchObject([
      {
        to: tokenAddress,
        data: GOLDEN_APPROVE_25_USDC.replace(
          BRIDGE.slice(2).toLowerCase(),
          bridge.slice(2).toLowerCase(),
        ),
      },
      { to: bridge, data: GOLDEN_DEPOSIT_25_USDC },
    ]);
    const existing = controller.getDepositDescriptor({
      ...request,
      accountExists: true,
    });
    expect(existing.requiredAsset).toMatchObject({
      address: tokenAddress,
      assetId: 'lighter:testnet/perps:usdc',
    });
    expect(
      controller.getWithdrawRequiredAsset({ ...request, tokenAddress }),
    ).toStrictEqual({ chainId, requiredAsset: existing.requiredAsset });
    for (const mainnetToken of [USDC, ARBITRUM_USDC]) {
      expect(() =>
        controller.getWithdrawRequiredAsset({
          ...request,
          tokenAddress: mainnetToken,
        }),
      ).toThrow(PERPS_ERROR_CODES.WITHDRAW_ASSET_NOT_SUPPORTED);
    }
    expect(controller.getWithdrawalRoutes()).toMatchObject([
      { chainId, contractAddress: bridge },
    ]);
    expect(
      controller.isDepositAccountCreation({
        providerId: 'lighter',
        nestedCalls: calls,
      }).isDepositAccountCreation,
    ).toBe(true);
    expect(
      controller.updateDepositAmount({ ...request, nestedCalls: calls }),
    ).toMatchObject({
      matched: true,
      updates: [
        { transactionData: calls[0]?.data },
        { transactionData: calls[1]?.data },
      ],
    });
  });

  it.each([false, true])(
    'enforces the 1 USDC minimum for deposit builds and edits (account exists: %s)',
    async (accountExists) => {
      const { controller } = await boot({});
      const request = {
        providerId: 'lighter',
        accountAddress: ADDRESS,
        accountExists,
      } as const;
      const descriptor = controller.getDepositDescriptor({
        ...request,
        amountUsdc: '1',
      });
      expect(descriptor.requiredAsset?.amount).toBe('0xf4240');
      for (const amountUsdc of ['0.0000001', '0.999999', '-1']) {
        expect(() =>
          controller.getDepositDescriptor({ ...request, amountUsdc }),
        ).toThrow(PERPS_ERROR_CODES.DEPOSIT_AMOUNT_INVALID);
      }
      for (const amountUsdc of ['0', '0.999999']) {
        expect(
          controller.updateDepositAmount({
            providerId: 'lighter',
            accountAddress: ADDRESS,
            amountUsdc,
            nestedCalls: descriptor.calls,
          }),
        ).toStrictEqual({
          matched: true,
          errorCode: PERPS_ERROR_CODES.DEPOSIT_AMOUNT_INVALID,
        });
      }
      expect(
        controller.updateDepositAmount({
          providerId: 'lighter',
          accountAddress: ADDRESS,
          amountUsdc: '1',
          nestedCalls: descriptor.calls,
        }),
      ).toMatchObject({ matched: true, amount: '0xf4240' });
    },
  );

  it.each(['0x', '0xzz', `0x1${'0'.repeat(64)}`] as const)(
    'rejects invalid max-deposit balance %s with a stable error code',
    async (availableBalance) => {
      const { controller } = await boot({});
      expect(() =>
        controller.getMaxDepositAmount({
          providerId: 'lighter',
          availableBalance,
          accountExists: false,
        }),
      ).toThrow(PERPS_ERROR_CODES.DEPOSIT_AMOUNT_INVALID);
    },
  );

  it('floors the first-deposit cap in base units and leaves existing accounts uncapped', async () => {
    const { controller } = await boot({});
    const request = {
      providerId: 'lighter',
      availableBalance: '0x1e8481',
    } as const;
    expect(
      controller.getMaxDepositAmount({ ...request, accountExists: false }),
    ).toStrictEqual({ amount: '0x1b7740' });
    expect(
      controller.getMaxDepositAmount({ ...request, accountExists: true }),
    ).toStrictEqual({ amount: '0x1e8481' });
  });

  it('reports when the first-deposit cap leaves MAX below the venue minimum', async () => {
    const { controller } = await boot({});
    const request = {
      providerId: 'lighter',
      availableBalance: '0x100590',
    } as const; // 1.05 USDC
    expect(
      controller.getMaxDepositAmount({ ...request, accountExists: false }),
    ).toStrictEqual({
      errorCode: PERPS_ERROR_CODES.DEPOSIT_MINIMUM_AMOUNT,
      minimumAmountUsdc: '1',
    });
    expect(
      controller.getMaxDepositAmount({ ...request, accountExists: true }),
    ).toStrictEqual({ amount: '0x100590' });
    expect(
      controller.getMaxDepositAmount({
        ...request,
        availableBalance: '0x10f448',
        accountExists: false,
      }),
    ).toStrictEqual({ amount: '0xf4240' });
  });

  it('fails closed for a registered venue without the requested builder', async () => {
    const { controller } = await boot({});
    expect(() =>
      controller.isDepositAccountCreation({
        providerId: 'hyperliquid',
        nestedCalls: [],
      }),
    ).toThrow(PERPS_ERROR_CODES.PROVIDER_NOT_FOUND);
  });

  it('returns the existingAccount descriptor with no calls and the Lighter asset id', async () => {
    const { controller } = await boot({ activeProvider: 'hyperliquid' });
    const descriptor = controller.getDepositDescriptor({
      providerId: 'lighter',
      accountAddress: ADDRESS,
      amountUsdc: '25',
      accountExists: true,
    });

    expect(descriptor.kind).toBe('existingAccount');
    expect.assert(descriptor.kind === 'existingAccount');
    expect(descriptor.calls).toStrictEqual([]);
    expect(descriptor.requiredAsset.assetId).toBe(LIGHTER_USDC_ASSET_ID);
    expect(BigInt(descriptor.requiredAsset.amount)).toBe(25000000n);
  });

  it('re-encodes approve and deposit calldata at their nested indices', async () => {
    const { controller } = await boot({ activeProvider: 'hyperliquid' });
    const nestedCalls: PerpsEvmCall[] = [
      {
        to: USDC,
        data: GOLDEN_APPROVE_25_USDC,
        value: '0x0',
      },
      {
        to: BRIDGE,
        data: GOLDEN_DEPOSIT_25_USDC,
        value: '0x0',
      },
    ];

    const result = controller.updateDepositAmount({
      providerId: 'lighter',
      accountAddress: ADDRESS,
      amountUsdc: '30',
      nestedCalls,
    });

    expect(result).toStrictEqual({
      matched: true,
      amount: '0x1c9c380',
      updates: [
        { nestedTransactionIndex: 0, transactionData: GOLDEN_APPROVE_30_USDC },
        { nestedTransactionIndex: 1, transactionData: GOLDEN_DEPOSIT_30_USDC },
      ],
    });
  });

  it('never rewrites an approval for another token or spender', async () => {
    const { controller } = await boot({});
    const result = controller.updateDepositAmount({
      providerId: 'lighter',
      accountAddress: ADDRESS,
      amountUsdc: '30',
      nestedCalls: [
        { to: OTHER_ADDRESS, data: GOLDEN_APPROVE_25_USDC, value: '0x0' },
        {
          to: USDC,
          data: GOLDEN_APPROVE_25_USDC.replace(
            BRIDGE.toLowerCase().slice(2),
            OTHER_ADDRESS.slice(2),
          ) as `0x${string}`,
          value: '0x0',
        },
        { to: USDC, data: GOLDEN_APPROVE_25_USDC, value: '0x0' },
        { to: BRIDGE, data: GOLDEN_DEPOSIT_25_USDC, value: '0x0' },
      ],
    });
    expect(result).toMatchObject({
      matched: true,
      updates: [{ nestedTransactionIndex: 2 }, { nestedTransactionIndex: 3 }],
    });
  });

  it('does not match a deposit selector at another contract', async () => {
    const { controller } = await boot({});
    const nestedCalls = [
      { to: OTHER_ADDRESS, data: GOLDEN_DEPOSIT_25_USDC, value: '0x0' },
    ] as const;
    expect(
      controller.isDepositAccountCreation({
        providerId: 'lighter',
        nestedCalls,
      }),
    ).toStrictEqual({ isDepositAccountCreation: false });
    expect(
      controller.updateDepositAmount({
        providerId: 'lighter',
        nestedCalls,
        accountAddress: ADDRESS,
        amountUsdc: '30',
      }),
    ).toStrictEqual({ matched: false });
  });

  it('does not change the recipient when an edited amount belongs to an old wallet', async () => {
    const { controller } = await boot({});
    expect(
      controller.updateDepositAmount({
        providerId: 'lighter',
        accountAddress: OTHER_ADDRESS,
        amountUsdc: '30',
        nestedCalls: [
          { to: BRIDGE, data: GOLDEN_DEPOSIT_25_USDC, value: '0x0' },
        ],
      }),
    ).toStrictEqual({
      matched: true,
      errorCode: PERPS_ERROR_CODES.DEPOSIT_INVALID_CALLDATA,
    });
  });

  it('rewrites only the deposit call when no approve precedes it', async () => {
    const { controller } = await boot({ activeProvider: 'hyperliquid' });
    const result = controller.updateDepositAmount({
      providerId: 'lighter',
      accountAddress: ADDRESS,
      amountUsdc: '30',
      nestedCalls: [
        {
          to: BRIDGE,
          data: GOLDEN_DEPOSIT_25_USDC,
          value: '0x0',
        },
      ],
    });
    expect(result).toStrictEqual({
      matched: true,
      amount: '0x1c9c380',
      updates: [
        { nestedTransactionIndex: 0, transactionData: GOLDEN_DEPOSIT_30_USDC },
      ],
    });
  });

  it('matches an existing-account confirmation with no calldata and updates nothing', async () => {
    const { controller } = await boot({ activeProvider: 'hyperliquid' });
    const result = controller.updateDepositAmount({
      providerId: 'lighter',
      accountAddress: ADDRESS,
      amountUsdc: '30',
      nestedCalls: [],
    });
    expect(result).toStrictEqual({
      matched: true,
      amount: '0x1c9c380',
      updates: [],
    });
  });

  it('does not match a non-Lighter confirmation or an invalid sender', async () => {
    const { controller } = await boot({ activeProvider: 'hyperliquid' });
    const transferCall: PerpsEvmCall = {
      to: USDC,
      data: '0xa9059cbb000000000000000000000000abcdef',
      value: '0x0',
    };
    expect(
      controller.updateDepositAmount({
        providerId: 'lighter',
        accountAddress: ADDRESS,
        amountUsdc: '30',
        nestedCalls: [transferCall],
      }),
    ).toStrictEqual({ matched: false });
    expect(
      controller.updateDepositAmount({
        providerId: 'lighter',
        amountUsdc: '30',
        nestedCalls: [transferCall],
      }),
    ).toStrictEqual({ matched: false });
  });

  it('blocks a matched existing-account edit when no wallet is selected', async () => {
    const { controller } = await boot({});
    expect(
      controller.updateDepositAmount({
        providerId: 'lighter',
        amountUsdc: '30',
        nestedCalls: [],
      }),
    ).toStrictEqual({
      matched: true,
      errorCode: PERPS_ERROR_CODES.INVALID_ADDRESS_FORMAT,
    });
  });

  it('blocks confirmation for invalid amounts and floors to 6 decimals', async () => {
    const { controller } = await boot({ activeProvider: 'hyperliquid' });
    const nestedCalls: PerpsEvmCall[] = [
      {
        to: BRIDGE,
        data: GOLDEN_DEPOSIT_25_USDC,
        value: '0x0',
      },
    ];
    expect(
      controller.updateDepositAmount({
        providerId: 'lighter',
        accountAddress: ADDRESS,
        amountUsdc: '-5',
        nestedCalls,
      }),
    ).toStrictEqual({
      matched: true,
      errorCode: PERPS_ERROR_CODES.DEPOSIT_AMOUNT_INVALID,
    });
    expect(
      controller.updateDepositAmount({
        providerId: 'lighter',
        accountAddress: ADDRESS,
        amountUsdc: '12.',
        nestedCalls: [],
      }),
    ).toStrictEqual({
      matched: true,
      errorCode: PERPS_ERROR_CODES.DEPOSIT_AMOUNT_INVALID,
    });
    const floored = controller.getDepositDescriptor({
      providerId: 'lighter',
      accountAddress: ADDRESS,
      amountUsdc: '30.0000009',
      accountExists: false,
    });
    expect(floored.requiredAsset?.amount).toBe('0x1c9c380');
  });

  it('detects Lighter account-creation deposits without hardcoding the selector in clients', async () => {
    const { controller } = await boot({ activeProvider: 'hyperliquid' });
    expect(
      controller.isDepositAccountCreation({
        providerId: 'lighter',
        nestedCalls: [
          {
            to: BRIDGE,
            data: GOLDEN_DEPOSIT_25_USDC,
            value: '0x0',
          },
        ],
      }),
    ).toStrictEqual({ isDepositAccountCreation: true });
    expect(
      controller.isDepositAccountCreation({
        providerId: 'lighter',
        nestedCalls: [],
      }),
    ).toStrictEqual({ isDepositAccountCreation: false });
  });

  it('serves builders in direct-Lighter mode and rejects an unregistered Lighter', async () => {
    const directLighter = await boot({ activeProvider: 'lighter' });
    expect(
      directLighter.controller.getWithdrawRequiredAsset({
        providerId: 'lighter',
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
    expect(() =>
      unregistered.controller.getWithdrawRequiredAsset({
        providerId: 'lighter',
        tokenAddress: USDC,
        amountUsdc: '10',
      }),
    ).toThrow(PERPS_ERROR_CODES.PROVIDER_NOT_FOUND);
  });
});

describe('Confirmed venue balances and registration', () => {
  it.each(['hyperliquid', 'lighter', 'aggregated'] as const)(
    'records the confirmed withdrawable balance in %s mode',
    async (activeProvider) => {
      const { controller } = await boot({
        activeProvider,
        lighterBehavior: {},
      });
      await controller.refreshRegisteredVenueBalances();
      expect(controller.state.perpsBalances.lighter).toStrictEqual({
        totalBalance: '100',
        unrealizedPnl: '5',
        withdrawableBalance: '95',
        lastUpdated: expect.any(Number),
      });
      expect(controller.state.exchangeAccountStatuses.lighter).toMatchObject({
        status: 'ready',
        registered: true,
        accountIndex: 5,
      });
    },
  );

  it('distinguishes a confirmed unregistered zero balance from a failed read', async () => {
    const { controller } = await boot({
      activeProvider: 'lighter',
      lighterBehavior: {
        getAccountState: async () => ({
          ...lightAccountState,
          totalBalance: '0',
          spendableBalance: '0',
          withdrawableBalance: '0',
          exchangeAccountStatus: { registered: false },
        }),
      },
    });
    await controller.refreshRegisteredVenueBalances();
    expect(controller.state.perpsBalances.lighter.withdrawableBalance).toBe(
      '0',
    );
    expect(controller.state.exchangeAccountStatuses.lighter).toMatchObject({
      status: 'ready',
      registered: false,
    });

    const failed = await boot({
      lighterBehavior: {
        getAccountState: async () => {
          throw new Error('venue down');
        },
      },
    });
    await failed.controller.refreshRegisteredVenueBalances();
    expect(failed.controller.state.perpsBalances.lighter).toBeUndefined();
    expect(
      failed.controller.state.exchangeAccountStatuses.lighter,
    ).toStrictEqual({
      status: 'error',
      accountAddress: createMockEvmAccount().address,
      error: PERPS_ERROR_CODES.UNKNOWN_ERROR,
    });
  });

  it.each([
    {
      outcome: 'failed',
      settle: (
        pending: ReturnType<typeof createDeferred<AccountState>>,
      ): void => pending.reject(new Error('venue rate limited')),
    },
    {
      outcome: 'older',
      settle: (
        pending: ReturnType<typeof createDeferred<AccountState>>,
      ): void => pending.resolve(lightAccountState),
    },
  ])(
    'keeps a newer stream tick after a $outcome REST read',
    async ({ settle }) => {
      const balance = createDeferred<AccountState>();
      const subscribeToAccount = vi.fn<PerpsProvider['subscribeToAccount']>(
        () => (): void => undefined,
      );
      const { controller } = await boot({
        activeProvider: 'aggregated',
        hyperliquidBehavior: {
          subscribeToAccount: () => (): void => undefined,
        },
        lighterBehavior: {
          getAccountState: () => balance.promise,
          subscribeToAccount,
        },
      });
      const refresh = controller.refreshRegisteredVenueBalances();
      const unsubscribe = controller.subscribeToAccount({ callback: vi.fn() });
      const live = { ...lightAccountState, withdrawableBalance: '195' };
      const [{ callback: emitAccount }] = subscribeToAccount.mock.calls[0];
      emitAccount(live);
      expect(controller.state.perpsBalances.lighter.withdrawableBalance).toBe(
        '195',
      );
      settle(balance);
      await refresh;
      expect(controller.state.perpsBalances.lighter.withdrawableBalance).toBe(
        '195',
      );
      expect(controller.state.exchangeAccountStatuses.lighter).toMatchObject({
        status: 'ready',
        registered: true,
        accountIndex: 5,
      });
      unsubscribe();
    },
  );

  it('keeps confirmed inactive-venue balances when the direct stream emits or resets', async () => {
    const subscribeToAccount = vi.fn<PerpsProvider['subscribeToAccount']>(
      () => (): void => undefined,
    );
    const { controller } = await boot({
      hyperliquidBehavior: { subscribeToAccount },
      lighterBehavior: {},
    });
    await controller.refreshRegisteredVenueBalances();
    const unsubscribe = controller.subscribeToAccount({ callback: vi.fn() });
    const [{ callback: emitAccount }] = subscribeToAccount.mock.calls[0];
    emitAccount({ ...lightAccountState, providerId: 'hyperliquid' });
    expect(controller.state.perpsBalances.lighter.withdrawableBalance).toBe(
      '95',
    );
    emitAccount(null);
    expect(controller.state.perpsBalances.hyperliquid).toBeUndefined();
    expect(controller.state.perpsBalances.lighter.withdrawableBalance).toBe(
      '95',
    );
    unsubscribe();
  });

  it('refreshes the inactive Lighter balance after deposits and withdrawals settle in direct HyperLiquid mode', async () => {
    const subscribeToAccount = vi.fn<PerpsProvider['subscribeToAccount']>(
      () => (): void => undefined,
    );
    const getAccountState = vi
      .fn<PerpsProvider['getAccountState']>()
      .mockResolvedValueOnce({
        ...lightAccountState,
        totalBalance: '0',
        withdrawableBalance: '0',
        exchangeAccountStatus: { registered: false },
      })
      .mockResolvedValueOnce(lightAccountState)
      .mockResolvedValueOnce({
        ...lightAccountState,
        totalBalance: '40',
        withdrawableBalance: '35',
      });
    const { controller } = await boot({
      hyperliquidBehavior: { subscribeToAccount },
      lighterBehavior: { getAccountState },
    });
    await controller.refreshRegisteredVenueBalances();
    const unsubscribe = controller.subscribeToAccount({ callback: vi.fn() });
    const [{ callback: emitAccount }] = subscribeToAccount.mock.calls[0];
    emitAccount({
      ...lightAccountState,
      providerId: 'hyperliquid',
      withdrawableBalance: '20',
    });
    expect(controller.state.perpsBalances.lighter.withdrawableBalance).toBe(
      '0',
    );

    await controller.refreshVenueAccount({ providerId: 'lighter' });
    expect(controller.state.exchangeAccountStatuses.lighter).toMatchObject({
      status: 'ready',
      registered: true,
      accountIndex: 5,
    });
    expect(controller.state.perpsBalances.lighter.withdrawableBalance).toBe(
      '95',
    );

    await controller.refreshVenueAccount({ providerId: 'lighter' });
    expect(controller.state.perpsBalances.lighter.withdrawableBalance).toBe(
      '35',
    );
    expect(controller.state.perpsBalances.hyperliquid.withdrawableBalance).toBe(
      '20',
    );
    expect(getAccountState).toHaveBeenCalledTimes(3);
    unsubscribe();
  });

  it('hides the prior balance while an inactive venue refresh is loading or failed', async () => {
    const pending = createDeferred<AccountState>();
    const getAccountState = vi
      .fn<PerpsProvider['getAccountState']>()
      .mockResolvedValueOnce(lightAccountState)
      .mockReturnValueOnce(pending.promise);
    const { controller } = await boot({ lighterBehavior: { getAccountState } });
    const params = { providerId: 'lighter' } as const;
    expect(await controller.refreshVenueAccount(params)).toMatchObject({
      status: 'ready',
      registered: true,
    });
    expect(controller.state.perpsBalances.lighter.withdrawableBalance).toBe(
      '95',
    );

    const refresh = controller.refreshVenueAccount(params);
    expect(controller.state.exchangeAccountStatuses.lighter?.status).toBe(
      'loading',
    );
    expect(controller.state.perpsBalances.lighter).toBeUndefined();
    await vi.waitFor(() => expect(getAccountState).toHaveBeenCalledTimes(2));
    pending.reject(new Error(PERPS_ERROR_CODES.CONNECTION_TIMEOUT));
    expect(await refresh).toStrictEqual({
      status: 'error',
      accountAddress: createMockEvmAccount().address,
      error: PERPS_ERROR_CODES.CONNECTION_TIMEOUT,
    });
    expect(controller.state.exchangeAccountStatuses.lighter).toStrictEqual(
      await refresh,
    );
    expect(controller.state.perpsBalances.lighter).toBeUndefined();
  });

  it.each([
    { cached: 'available', observations: [lightAccountState] },
    { cached: 'unavailable', observations: [lightAccountState, null] },
  ])(
    'publishes a Lighter refresh despite HyperLiquid ticks (cached Lighter: $cached)',
    async ({ observations }) => {
      const snapshot = createDeferred<AccountState>();
      const subscribeHyperLiquid = vi.fn<PerpsProvider['subscribeToAccount']>(
        () => (): void => undefined,
      );
      const subscribeLighter = vi.fn<PerpsProvider['subscribeToAccount']>(
        () => (): void => undefined,
      );
      const getAccountState = vi.fn(() => snapshot.promise);
      const { controller } = await boot({
        activeProvider: 'aggregated',
        hyperliquidBehavior: { subscribeToAccount: subscribeHyperLiquid },
        lighterBehavior: {
          getAccountState,
          subscribeToAccount: subscribeLighter,
        },
      });
      const unsubscribe = controller.subscribeToAccount({ callback: vi.fn() });
      const [{ callback: emitHyperLiquid }] =
        subscribeHyperLiquid.mock.calls[0];
      const [{ callback: emitLighter }] = subscribeLighter.mock.calls[0];
      const hlAccount = {
        ...lightAccountState,
        exchangeAccountStatus: undefined,
      };
      emitHyperLiquid({ ...hlAccount, totalBalance: '200' });
      for (const observation of observations) {
        emitLighter(observation);
      }

      const refresh = controller.refreshVenueAccount({ providerId: 'lighter' });
      await vi.waitFor(() => expect(getAccountState).toHaveBeenCalledTimes(1));
      emitHyperLiquid({ ...hlAccount, totalBalance: '210' });
      snapshot.resolve({
        ...lightAccountState,
        totalBalance: '125',
        withdrawableBalance: '120',
      });
      expect(await refresh).toMatchObject({ status: 'ready', accountIndex: 5 });

      // Another HyperLiquid observation must neither overwrite the fresh
      // balance with cached data nor clear it based on cached unavailability.
      emitHyperLiquid({ ...hlAccount, totalBalance: '220' });
      expect(controller.state.perpsBalances.lighter).toMatchObject({
        totalBalance: '125',
        withdrawableBalance: '120',
      });
      expect(controller.state.perpsBalances.hyperliquid?.totalBalance).toBe(
        '220',
      );
      unsubscribe();
    },
  );

  it('publishes the ready registration and preserves the streamed balance when a HyperLiquid update lands during its own pending REST read', async () => {
    const snapshot = createDeferred<AccountState>();
    const subscribeHyperLiquid = vi.fn<PerpsProvider['subscribeToAccount']>(
      () => (): void => undefined,
    );
    const getAccountState = vi.fn(() => snapshot.promise);
    const { controller } = await boot({
      activeProvider: 'hyperliquid',
      hyperliquidBehavior: {
        getAccountState,
        subscribeToAccount: subscribeHyperLiquid,
      },
      lighterBehavior: {},
    });
    const unsubscribe = controller.subscribeToAccount({ callback: vi.fn() });
    const [{ callback: emitHyperLiquid }] = subscribeHyperLiquid.mock.calls[0];

    const refresh = controller.refreshVenueAccount({
      providerId: 'hyperliquid',
    });
    await vi.waitFor(() => expect(getAccountState).toHaveBeenCalledTimes(1));
    expect(controller.state.exchangeAccountStatuses.hyperliquid).toMatchObject({
      status: 'loading',
    });

    // A HyperLiquid stream update carries no exchangeAccountStatus.
    emitHyperLiquid({
      ...lightAccountState,
      totalBalance: '200',
      withdrawableBalance: '190',
      exchangeAccountStatus: undefined,
    });

    // The REST read completes with an older balance than the stream.
    snapshot.resolve({
      ...lightAccountState,
      totalBalance: '100',
      withdrawableBalance: '95',
      exchangeAccountStatus: undefined,
    });
    expect(await refresh).toMatchObject({ status: 'ready', registered: true });

    // The registration publishes (the marker survived) while the streamed
    // balance keeps ownership: the older REST snapshot never overwrites it.
    expect(controller.state.exchangeAccountStatuses.hyperliquid).toMatchObject({
      status: 'ready',
      registered: true,
    });
    expect(controller.state.perpsBalances.hyperliquid).toMatchObject({
      totalBalance: '200',
      withdrawableBalance: '190',
    });
    unsubscribe();
  });

  it.each([
    { hyperliquid: 'pending', hyperliquidAccount: null },
    { hyperliquid: 'available', hyperliquidAccount: lightAccountState },
  ])(
    'publishes the registration but keeps the balance suppressed when the Lighter stream fails during its read (HyperLiquid: $hyperliquid)',
    async ({ hyperliquidAccount }) => {
      const snapshot = createDeferred<AccountState>();
      const subscribeLighter = vi.fn<PerpsProvider['subscribeToAccount']>(
        () => (): void => undefined,
      );
      const getAccountState = vi.fn(() => snapshot.promise);
      const { controller } = await boot({
        activeProvider: 'aggregated',
        hyperliquidBehavior: {
          subscribeToAccount: ({ callback }) => {
            callback(hyperliquidAccount);
            return (): void => undefined;
          },
        },
        lighterBehavior: {
          getAccountState,
          subscribeToAccount: subscribeLighter,
        },
      });
      const unsubscribe = controller.subscribeToAccount({ callback: vi.fn() });
      expect(controller.state.perpsBalances.lighter).toBeUndefined();
      const refresh = controller.refreshVenueAccount({ providerId: 'lighter' });
      await vi.waitFor(() => expect(getAccountState).toHaveBeenCalledTimes(1));
      const [{ onError }] = subscribeLighter.mock.calls[0];
      expect.assert(onError);
      onError(new Error('Lighter user_stats snapshot has no stats'));
      snapshot.resolve(lightAccountState);
      // The stream failure supersedes the read's balance claim, but the
      // successful REST read still publishes the registration.
      expect(await refresh).toMatchObject({
        status: 'ready',
        registered: true,
      });
      expect(controller.state.perpsBalances.lighter).toBeUndefined();
      expect(controller.state.exchangeAccountStatuses.lighter).toMatchObject({
        status: 'ready',
        registered: true,
      });
      unsubscribe();
    },
  );

  it('publishes the registration while keeping the balance suppressed when the stream setup fails before the initial read', async () => {
    const snapshot = createDeferred<AccountState>();
    const subscribeToAccount = vi.fn<PerpsProvider['subscribeToAccount']>(
      () => (): void => undefined,
    );
    const { controller } = await boot({
      activeProvider: 'lighter',
      lighterBehavior: {
        getAccountState: () => snapshot.promise,
        subscribeToAccount,
      },
    });
    const unsubscribe = controller.subscribeToAccount({ callback: vi.fn() });
    const refresh = controller.refreshVenueAccount({ providerId: 'lighter' });
    const [{ onError }] = subscribeToAccount.mock.calls[0];
    expect.assert(onError);
    onError(new Error('Lighter user_stats snapshot has no stats'));
    snapshot.resolve(lightAccountState);
    // The stream failure supersedes the read's balance claim; the REST
    // read's registration still publishes.
    expect(await refresh).toMatchObject({ status: 'ready', registered: true });
    expect(controller.state.perpsBalances.lighter).toBeUndefined();
    expect(controller.state.exchangeAccountStatuses.lighter).toMatchObject({
      status: 'ready',
      registered: true,
    });
    unsubscribe();
  });

  it('publishes the registration while keeping the balance cleared when the direct stream clears it during the read', async () => {
    const snapshot = createDeferred<AccountState>();
    const subscribeToAccount = vi.fn<PerpsProvider['subscribeToAccount']>(
      () => (): void => undefined,
    );
    const getAccountState = vi
      .fn<PerpsProvider['getAccountState']>()
      .mockResolvedValueOnce(lightAccountState)
      .mockReturnValueOnce(snapshot.promise);
    const { controller } = await boot({
      activeProvider: 'lighter',
      lighterBehavior: { getAccountState, subscribeToAccount },
    });
    await controller.refreshRegisteredVenueBalances();
    const unsubscribe = controller.subscribeToAccount({ callback: vi.fn() });
    const refresh = controller.refreshVenueAccount({ providerId: 'lighter' });
    const [{ callback: emitAccount }] = subscribeToAccount.mock.calls[0];
    emitAccount(null);
    snapshot.resolve(lightAccountState);
    expect(await refresh).toMatchObject({ status: 'ready', registered: true });
    expect(controller.state.perpsBalances.lighter).toBeUndefined();
    unsubscribe();
  });

  it('rejects an explicit refresh with no wallet selected without reading the venue', async () => {
    const getAccountState = vi.fn<PerpsProvider['getAccountState']>();
    const { controller, selectWallet } = await boot({
      lighterBehavior: { getAccountState },
    });
    selectWallet(null);
    await expect(
      controller.refreshVenueAccount({ providerId: 'lighter' }),
    ).rejects.toThrow(PERPS_ERROR_CODES.NO_ACCOUNT_SELECTED);
    expect(controller.state.exchangeAccountStatuses).toStrictEqual({});
    expect(getAccountState).not.toHaveBeenCalled();
  });

  it('replaces the previous wallet state from the new wallet read without an explicit query', async () => {
    const wallet = createDeferred<AccountState>();
    const getAccountState = vi
      .fn<PerpsProvider['getAccountState']>()
      .mockResolvedValueOnce(lightAccountState)
      .mockReturnValueOnce(wallet.promise);
    const { controller, selectWallet } = await boot({
      lighterBehavior: { getAccountState },
    });
    await controller.refreshRegisteredVenueBalances();
    expect(controller.state.exchangeAccountStatuses.lighter).toMatchObject({
      status: 'ready',
      accountIndex: 5,
    });
    selectWallet(OTHER_ADDRESS);
    expect(controller.state.perpsBalances.lighter).toBeUndefined();
    expect(controller.state.exchangeAccountStatuses.lighter).toStrictEqual({
      status: 'loading',
      accountAddress: OTHER_ADDRESS,
    });
    wallet.resolve({
      ...lightAccountState,
      exchangeAccountStatus: { registered: true, accountIndex: 8 },
    });
    await vi.waitFor(() =>
      expect(controller.state.exchangeAccountStatuses.lighter).toMatchObject({
        status: 'ready',
        accountAddress: OTHER_ADDRESS,
        accountIndex: 8,
      }),
    );
    selectWallet(null);
    expect(controller.state.exchangeAccountStatuses).toStrictEqual({});
    expect(controller.state.perpsBalances).toStrictEqual({});
    await controller.refreshRegisteredVenueBalances();
    expect(getAccountState).toHaveBeenCalledTimes(2);
  });

  it('does not let an interrupted venue snapshot overwrite the new wallet', async () => {
    const snapshot = createDeferred<AccountState>();
    const getAccountState = vi
      .fn<PerpsProvider['getAccountState']>()
      .mockReturnValueOnce(snapshot.promise)
      .mockResolvedValueOnce(lightAccountState);
    const { controller, selectWallet } = await boot({
      lighterBehavior: { getAccountState },
    });
    const pending = controller.refreshVenueAccount({
      providerId: 'lighter',
    });
    await vi.waitFor(() => expect(getAccountState).toHaveBeenCalledTimes(1));
    selectWallet(OTHER_ADDRESS);
    await vi.waitFor(() =>
      expect(controller.state.exchangeAccountStatuses.lighter).toMatchObject({
        status: 'ready',
        accountAddress: OTHER_ADDRESS,
      }),
    );
    snapshot.resolve({
      ...lightAccountState,
      withdrawableBalance: '0',
      exchangeAccountStatus: { registered: false },
    });
    expect(await pending).toStrictEqual({ status: 'skipped' });
    expect(controller.state.exchangeAccountStatuses.lighter).toMatchObject({
      status: 'ready',
      registered: true,
      accountAddress: OTHER_ADDRESS,
    });
    expect(controller.state.perpsBalances.lighter.withdrawableBalance).toBe(
      '95',
    );
  });

  it('commits only the latest issued venue snapshot even if the older read finishes first', async () => {
    const first = createDeferred<AccountState>();
    const latest = createDeferred<AccountState>();
    const getAccountState = vi
      .fn<PerpsProvider['getAccountState']>()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(latest.promise);
    const { controller } = await boot({ lighterBehavior: { getAccountState } });
    const pending = controller.refreshVenueAccount({
      providerId: 'lighter',
    });
    await vi.waitFor(() => expect(getAccountState).toHaveBeenCalledTimes(1));
    const current = controller.refreshVenueAccount({
      providerId: 'lighter',
    });
    first.resolve({
      ...lightAccountState,
      withdrawableBalance: '0',
      exchangeAccountStatus: { registered: false },
    });
    expect(await pending).toStrictEqual({ status: 'skipped' });
    expect(controller.state.perpsBalances.lighter).toBeUndefined();
    expect(controller.state.exchangeAccountStatuses.lighter?.status).toBe(
      'loading',
    );

    latest.resolve({
      ...lightAccountState,
      exchangeAccountStatus: { registered: true, accountIndex: 6 },
    });
    await current;
    expect(controller.state.exchangeAccountStatuses.lighter).toMatchObject({
      status: 'ready',
      accountIndex: 6,
    });
    expect(controller.state.perpsBalances.lighter.withdrawableBalance).toBe(
      '95',
    );
  });

  it('uses the provider error code without storing its diagnostic message', async () => {
    const { controller } = await boot({
      lighterBehavior: {
        getAccountState: async () => ({
          ...lightAccountState,
          exchangeAccountStatus: undefined,
        }),
        getExchangeAccountStatus: async () => {
          throw new PerpsControllerError(
            PERPS_ERROR_CODES.CONNECTION_TIMEOUT,
            'venue diagnostic',
          );
        },
      },
    });
    await controller.refreshVenueAccount({ providerId: 'lighter' });
    expect(controller.state.exchangeAccountStatuses.lighter).toStrictEqual({
      status: 'error',
      accountAddress: createMockEvmAccount().address,
      error: PERPS_ERROR_CODES.CONNECTION_TIMEOUT,
    });
    expect(controller.state.perpsBalances.lighter).toBeUndefined();
  });

  it('keeps the registration query read-only and preserves provider errors', async () => {
    const getExchangeAccountStatus = vi
      .fn<NonNullable<PerpsProvider['getExchangeAccountStatus']>>()
      .mockResolvedValueOnce({ registered: true, accountIndex: 5 })
      .mockRejectedValueOnce(new Error('venue down'));
    const { controller } = await boot({
      lighterBehavior: { getExchangeAccountStatus },
    });
    expect(
      await controller.getExchangeAccountStatus({ providerId: 'lighter' }),
    ).toStrictEqual({ registered: true, accountIndex: 5 });
    await expect(
      controller.getExchangeAccountStatus({ providerId: 'lighter' }),
    ).rejects.toThrow('venue down');
    expect(controller.state.exchangeAccountStatuses).toStrictEqual({});
  });

  it('rejects an unregistered venue without mutating state', async () => {
    const { controller } = await boot({ withLighter: false });
    await expect(
      controller.getExchangeAccountStatus({ providerId: 'lighter' }),
    ).rejects.toThrow(PERPS_ERROR_CODES.PROVIDER_NOT_FOUND);
    expect(controller.state.exchangeAccountStatuses).toStrictEqual({});
  });

  it('hydrates persisted state without requiring the transient status key', async () => {
    const { controller } = await boot({ state: { perpsBalances: {} } });
    expect(controller.state.exchangeAccountStatuses).toStrictEqual({});
    expect(
      getDefaultPerpsControllerState().exchangeAccountStatuses,
    ).toStrictEqual({});
  });
});
