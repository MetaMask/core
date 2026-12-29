import { describe, expect, it, vi } from 'vitest';

import {
  getDefaultPerpsControllerState,
  InitializationState,
  PerpsController,
} from '../../src/PerpsController.js';
import { AggregatedPerpsProvider } from '../../src/providers/AggregatedPerpsProvider.js';
import type {
  PerpsActiveProviderMode,
  PerpsProvider,
} from '../../src/types/index.js';
import type { LighterTransferParams } from '../../src/types/lighter-types.js';
import {
  buildProvider,
  finishPendingTimersAfterEach,
} from '../helpers/lighterProvider.js';
import type { BuiltProvider } from '../helpers/lighterProvider.js';
import { createMockHyperLiquidProvider } from '../helpers/providerMocks.js';
import {
  createKeyringlessMessenger,
  createMockInfrastructure,
} from '../helpers/serviceMocks.js';

vi.mock('@nktkas/hyperliquid', () => ({}));
vi.mock(
  import('../../src/services/LighterClientService'),
  async (importOriginal) => ({
    ...(await importOriginal()),
    LighterClientService: vi.fn(),
  }),
);
vi.mock('../../src/services/LighterWalletService');

const TRANSFER: LighterTransferParams = {
  accountIndex: 28,
  eoa: '0x8D7f03FdE1A626223364E592740a233b72395235',
  toAccountIndex: 723071,
  assetIndex: 3,
  fromRouteType: 0,
  toRouteType: 0,
  amount: 1000000,
  usdcFee: 0,
  memo: `0x${'ab'.repeat(32)}`,
};

class LighterRecoveryController extends PerpsController {
  /**
   * Register HyperLiquid and Lighter and select the active provider.
   *
   * @param lighter - The Lighter provider.
   * @param mode - The active provider mode.
   */
  activate(lighter: PerpsProvider, mode: PerpsActiveProviderMode): void {
    const hyperliquid = createMockHyperLiquidProvider();
    this.providers.set('hyperliquid', hyperliquid);
    this.providers.set('lighter', lighter);
    const directProvider = mode === 'lighter' ? lighter : hyperliquid;
    this.activeProviderInstance =
      mode === 'aggregated'
        ? new AggregatedPerpsProvider({
            providers: this.providers,
            defaultProvider: 'hyperliquid',
            infrastructure: createMockInfrastructure(),
          })
        : directProvider;
    this.isInitialized = true;
    this.update((state) => {
      state.activeProvider = mode;
      state.initializationState = InitializationState.Initialized;
    });
  }
}

/**
 * Create a real controller over a real Lighter provider whose venue accepts the
 * first transfer, loses its response and never finds it by hash.
 *
 * @param mode - The active provider mode.
 * @returns The controller and the Lighter provider with its venue doubles.
 */
function createFixture(mode: PerpsActiveProviderMode): {
  controller: LighterRecoveryController;
  lighter: BuiltProvider;
} {
  const host = createKeyringlessMessenger();
  host.rootMessenger.registerActionHandler(
    'RemoteFeatureFlagController:getState',
    () => ({ remoteFeatureFlags: {}, cacheTimestamp: 0 }),
  );
  host.rootMessenger.delegate({
    actions: ['RemoteFeatureFlagController:getState'],
    events: [
      'RemoteFeatureFlagController:stateChange',
      'AccountsController:selectedAccountChange',
      'AccountTreeController:selectedAccountGroupChange',
    ],
    messenger: host.messenger,
  });
  const controller = new LighterRecoveryController({
    messenger: host.messenger,
    state: { ...getDefaultPerpsControllerState(), isTestnet: true },
    infrastructure: createMockInfrastructure(),
    deferEligibilityCheck: true,
  });
  const lighter = buildProvider({ registeredKey: '9c'.repeat(40) });
  let nextNonce = 42;
  lighter.clientInstance.getNextNonce.mockImplementation(async () => ({
    code: 200,
    nonce: nextNonce,
  }));
  lighter.clientInstance.getTx.mockResolvedValue(null);
  lighter.clientInstance.sendTx.mockReset();
  lighter.clientInstance.sendTx.mockImplementation(async () => {
    nextNonce += 1;
    if (nextNonce === 43) {
      throw new Error('network timeout');
    }
    return { code: 200, txHash: '0xsent' };
  });
  controller.activate(lighter.provider, mode);
  return { controller, lighter };
}

describe('PerpsController Lighter transfer recovery', () => {
  finishPendingTimersAfterEach();

  it.each(['hyperliquid', 'lighter', 'aggregated'] as const)(
    'lists and acknowledges an unknown transfer while %s is active',
    async (mode) => {
      const { controller, lighter } = createFixture(mode);
      await controller.submitLighterTransfer(TRANSFER);
      const retry = await controller.submitLighterTransfer(TRANSFER);
      expect(retry.error).toContain('UNKNOWN outcome');
      expect(lighter.clientInstance.sendTx).toHaveBeenCalledTimes(1);

      const rows = await controller.getRecoveredDispatches();
      expect(rows).toStrictEqual([
        expect.objectContaining({
          providerId: 'lighter',
          intent: `transfer:${TRANSFER.memo}`,
          outcome: 'unknown',
        }),
      ]);
      await controller.acknowledgeRecoveredDispatch(rows[0].recoveryId);

      expect(await controller.getRecoveredDispatches()).toStrictEqual([]);
      const next = await controller.submitLighterTransfer(TRANSFER);
      expect(next.success).toBe(true);
      expect(lighter.clientInstance.sendTx).toHaveBeenCalledTimes(2);
    },
  );

  it('reconciles a lost transfer into an acknowledgeable outcome while HyperLiquid is active', async () => {
    const { controller, lighter } = createFixture('hyperliquid');
    await controller.submitLighterTransfer(TRANSFER);
    expect(await controller.getRecoveredDispatches()).toStrictEqual([
      expect.objectContaining({ acknowledgeable: false }),
    ]);

    const rows = await controller.reconcileRecoveredDispatches();

    expect(rows).toStrictEqual([
      expect.objectContaining({ evidence: 'nonce-advance-tx-absent' }),
    ]);
    await controller.acknowledgeRecoveredDispatch(rows[0].recoveryId);
    expect(await controller.getRecoveredDispatches()).toStrictEqual([]);
    expect(lighter.clientInstance.sendTx).toHaveBeenCalledTimes(1);
  });

  it('rejects the list when the inactive Lighter provider cannot be read', async () => {
    const { controller, lighter } = createFixture('hyperliquid');
    vi.spyOn(lighter.provider, 'getRecoveredDispatches').mockRejectedValue(
      new Error('recovery storage unavailable'),
    );

    await expect(controller.getRecoveredDispatches()).rejects.toThrow(
      'recovery storage unavailable',
    );
  });
});
