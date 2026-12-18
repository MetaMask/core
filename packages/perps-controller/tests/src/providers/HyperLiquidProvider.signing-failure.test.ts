import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import { PERPS_ERROR_CODES } from '../../../src/perpsErrorCodes.js';
import type { PerpsErrorCode } from '../../../src/perpsErrorCodes.js';
import type { HyperLiquidProvider } from '../../../src/providers/HyperLiquidProvider.js';
import {
  getErrorLogData,
  getProviderErrorCause,
} from '../../../src/utils/errorContext.js';
import {
  L1_PAYLOAD,
  MAIN_ADDRESS,
  OTHER_MAIN_ADDRESS,
} from '../../helpers/agentFixtures.js';
import {
  BTC_MARKET_ORDER,
  createAccountSignerProvider,
  setUpAccountSignerSuite,
} from '../../helpers/hyperLiquidAccountSignerFixture.js';
import type { AccountSignerFixture } from '../../helpers/hyperLiquidAccountSignerFixture.js';
import { createFrontendOpenOrder } from '../../helpers/providerMocks.js';
import { createDeferred } from '../../helpers/serviceMocks.js';

// The SDK ships ES modules only; the provider reaches it through the mocked
// client service, so the module itself is never loaded.
vi.mock('@nktkas/hyperliquid', () => ({
  HyperliquidError: class MockHyperliquidError extends Error {},
}));

// The client and subscription services are mocked: they own the SDK's
// exchange/info clients and the WebSocket subscriptions. The wallet service,
// the signing caches and the error normalization run for real.
vi.mock('../../../src/services/HyperLiquidClientService');
vi.mock('../../../src/services/HyperLiquidSubscriptionService');

/**
 * The error the HyperLiquid SDK throws for any wallet signing failure.
 *
 * @param cause - The wallet's error.
 * @returns The SDK error, with the wallet's error as its cause.
 */
function abstractWalletError(cause: unknown): Error {
  const error = new Error('Failed to sign the typed data using the wallet', {
    cause,
  });
  error.name = 'AbstractWalletError';
  return error;
}

// Wallet failures seen in production, and the code each must be reported as.
const SIGNING_CAUSES: {
  cause: string;
  build: () => Error;
  code: PerpsErrorCode;
}[] = [
  {
    cause: 'a Ledger that is not connected',
    build: () => new Error('Instance transportMiddleware is not initialized'),
    code: PERPS_ERROR_CODES.SIGNING_HARDWARE_NOT_CONNECTED,
  },
  {
    cause: 'a wallet or snap rejection',
    build: () => Object.assign(new Error('Request rejected'), { code: 4001 }),
    code: PERPS_ERROR_CODES.SIGNING_REJECTED,
  },
  {
    cause: 'a rejection on the device',
    build: () =>
      new Error(
        'Ledger device: Condition of use not satisfied (denied by the user?) (0x6985)',
      ),
    code: PERPS_ERROR_CODES.SIGNING_REJECTED,
  },
  {
    cause: 'blind signing turned off',
    build: () =>
      new Error(
        'Ledger device: Please enable Blind signing or Contract data in the Ethereum app Settings',
      ),
    code: PERPS_ERROR_CODES.SIGNING_BLIND_SIGNING_DISABLED,
  },
  {
    cause: 'a keyring that locked while signing',
    build: () =>
      new Error(
        'KeyringController - The operation cannot be completed while the controller is locked.',
      ),
    code: PERPS_ERROR_CODES.KEYRING_LOCKED,
  },
  {
    cause: 'an account that cannot sign typed data',
    build: () =>
      new Error(
        'KeyringController - The keyring for the current address does not support the method signTypedMessage.',
      ),
    code: PERPS_ERROR_CODES.SIGNING_ACCOUNT_UNSUPPORTED,
  },
];

// What Mobile rejects a pending QR signature with when the user cancels the
// scanner or leaves the QR signing screen.
const QR_CANCELLATIONS = ['Request cancelled', 'Scan canceled'];

// The position's take profit, resting on the venue.
const TAKE_PROFIT_ORDER = createFrontendOpenOrder({
  side: 'A',
  limitPx: '58000',
  oid: 456,
  orderType: 'Take Profit Market',
  tif: null,
  isTrigger: true,
  triggerPx: '58000',
  triggerCondition: 'Price above 58000',
  reduceOnly: true,
  isPositionTpsl: true,
});

const UNCLASSIFIED_CAUSE = (): Error =>
  new Error('Unexpected signer response 0x00');

type WritePath = {
  name: string;
  endpoint: 'order' | 'cancel' | 'updateIsolatedMargin';
  run: (provider: HyperLiquidProvider) => Promise<object>;
};

// Every order surface the ticket names: trade, position close, risk
// management (margin) and cancel.
const WRITE_PATHS: WritePath[] = [
  {
    name: 'placeOrder',
    endpoint: 'order',
    run: async (provider) => await provider.placeOrder(BTC_MARKET_ORDER),
  },
  {
    name: 'closePosition',
    endpoint: 'order',
    run: async (provider) =>
      await provider.closePosition({ symbol: 'BTC', currentPrice: 50000 }),
  },
  {
    name: 'cancelOrder',
    endpoint: 'cancel',
    run: async (provider) =>
      await provider.cancelOrder({ orderId: '123', symbol: 'BTC' }),
  },
  {
    name: 'updateMargin',
    endpoint: 'updateIsolatedMargin',
    run: async (provider) =>
      await provider.updateMargin({ symbol: 'BTC', amount: '10' }),
  },
];

/**
 * Build a provider whose `endpoint` signs through the SDK wallet and then
 * fails with whatever the signer throws.
 *
 * @param endpoint - The exchange endpoint the write uses.
 * @param shape - `wrapped`: the wallet fails and the SDK wraps its error, as
 * in production. `unwrapped`: the wallet's error reaches the provider as is.
 * @param buildCause - Builds the wallet's error.
 * @returns The fixture.
 */
async function createFailingSigner(
  endpoint: WritePath['endpoint'],
  shape: 'wrapped' | 'unwrapped',
  buildCause: () => Error,
): Promise<AccountSignerFixture> {
  const fixture = createAccountSignerProvider({
    abstraction: 'unifiedAccount',
  });
  if (endpoint === 'updateIsolatedMargin') {
    fixture.infoClient.clearinghouseState.mockResolvedValue({
      marginSummary: {
        totalMarginUsed: '500',
        accountValue: '10500',
      },
      withdrawable: '9500',
      assetPositions: [
        {
          position: {
            coin: 'BTC',
            szi: '0.1',
            entryPx: '50000',
            positionValue: '5000',
            unrealizedPnl: '100',
            marginUsed: '500',
            leverage: { type: 'isolated', value: 10, rawUsd: '500' },
            liquidationPx: '45000',
            maxLeverage: 50,
            returnOnEquity: '20',
            cumFunding: { allTime: '10', sinceOpen: '5', sinceChange: '2' },
          },
          type: 'oneWay',
        },
      ],
      crossMarginSummary: {
        accountValue: '10000',
        totalMarginUsed: '5000',
      },
    });
  }
  await fixture.accountSignerProvider.getMarketDataWithPrices();
  fixture.accountSigner.signTypedData.mockImplementation(async () => {
    throw buildCause();
  });
  fixture.exchangeClient[endpoint].mockImplementation(async () => {
    if (shape === 'unwrapped') {
      throw buildCause();
    }
    try {
      await fixture.sdkWallet().signTypedData(L1_PAYLOAD);
    } catch (error) {
      throw abstractWalletError(error);
    }
    return { status: 'ok' };
  });
  return fixture;
}

describe('HyperLiquidProvider: wallet signing failures', () => {
  let loggerError: MockInstance;

  beforeEach(() => {
    ({ loggerError } = setUpAccountSignerSuite());
  });

  describe.each(WRITE_PATHS)('$name', ({ endpoint, run }) => {
    describe.each(['wrapped', 'unwrapped'] as const)(
      'with the cause %s',
      (shape) => {
        it.each(SIGNING_CAUSES)(
          'reports $cause as $code',
          async ({ build, code }) => {
            const { accountSignerProvider, exchangeClient } =
              await createFailingSigner(endpoint, shape, build);

            const result = await run(accountSignerProvider);

            expect(exchangeClient[endpoint]).toHaveBeenCalled();
            expect(result).toMatchObject({
              success: false,
              error: code,
              errorCode: code,
              errorDetails: { code, provider: 'hyperliquid' },
            });
          },
        );
      },
    );

    it.each(QR_CANCELLATIONS)(
      'reports a QR signature cancelled with "%s" as SIGNING_REJECTED',
      async (message) => {
        const { accountSignerProvider } = await createFailingSigner(
          endpoint,
          'wrapped',
          () => new Error(message),
        );

        const result = await run(accountSignerProvider);

        expect(result).toMatchObject({
          success: false,
          error: PERPS_ERROR_CODES.SIGNING_REJECTED,
          errorCode: PERPS_ERROR_CODES.SIGNING_REJECTED,
        });
      },
    );

    it('reports an unrecognised cause the SDK wrapped as SIGNING_FAILED', async () => {
      const { accountSignerProvider } = await createFailingSigner(
        endpoint,
        'wrapped',
        UNCLASSIFIED_CAUSE,
      );

      const result = await run(accountSignerProvider);

      expect(result).toMatchObject({
        success: false,
        error: PERPS_ERROR_CODES.SIGNING_FAILED,
        errorCode: PERPS_ERROR_CODES.SIGNING_FAILED,
      });
    });

    it('keeps an unrecognised error that is not a signing failure as UNKNOWN_ERROR', async () => {
      const { accountSignerProvider } = await createFailingSigner(
        endpoint,
        'unwrapped',
        UNCLASSIFIED_CAUSE,
      );

      const result = await run(accountSignerProvider);

      expect(result).toMatchObject({
        success: false,
        error: PERPS_ERROR_CODES.UNKNOWN_ERROR,
        errorCode: PERPS_ERROR_CODES.UNKNOWN_ERROR,
      });
    });

    it('keeps the wallet error as cause and the keyring type for the log', async () => {
      const cause = new Error(
        'Instance transportMiddleware is not initialized',
      );
      const { accountSignerProvider } = await createFailingSigner(
        endpoint,
        'wrapped',
        () => cause,
      );

      const result = await run(accountSignerProvider);

      const providerError = getProviderErrorCause(result);
      expect(providerError?.message).toBe(
        PERPS_ERROR_CODES.SIGNING_HARDWARE_NOT_CONNECTED,
      );
      const sdkError = providerError?.cause as Error | undefined;
      expect(sdkError?.cause).toBe(cause);
      expect(getErrorLogData(providerError)).toStrictEqual({
        keyringType: 'HD Key Tree',
      });
    });
  });

  describe('updatePositionTPSL', () => {
    it.each(SIGNING_CAUSES)(
      'keeps the protection and reports $cause as $code when clearing it',
      async ({ build, code }) => {
        const { accountSignerProvider, exchangeClient, infoClient } =
          await createFailingSigner('cancel', 'wrapped', build);
        infoClient.frontendOpenOrders.mockResolvedValue([TAKE_PROFIT_ORDER]);

        const result = await accountSignerProvider.updatePositionTPSL({
          symbol: 'BTC',
        });

        expect(result).toStrictEqual({
          success: false,
          error: code,
          errorCode: code,
          errorDetails: { code, provider: 'hyperliquid' },
        });
        expect(exchangeClient.cancel).toHaveBeenCalledTimes(1);
        expect(exchangeClient.order).not.toHaveBeenCalled();
      },
    );

    it.each(SIGNING_CAUSES)(
      'keeps the old protection and reports $cause as $code when replacing it',
      async ({ build, code }) => {
        const { accountSignerProvider, exchangeClient, infoClient } =
          await createFailingSigner('cancel', 'wrapped', build);
        infoClient.frontendOpenOrders.mockResolvedValue([TAKE_PROFIT_ORDER]);

        const result = await accountSignerProvider.updatePositionTPSL({
          symbol: 'BTC',
          takeProfitPrice: '60000',
        });

        expect(result).toStrictEqual({
          success: false,
          error: code,
          errorCode: code,
          errorDetails: { code, provider: 'hyperliquid' },
        });
        expect(exchangeClient.order).not.toHaveBeenCalled();
      },
    );

    it('still reports lost protection when the cancel answer is incomplete', async () => {
      const { accountSignerProvider, exchangeClient, infoClient } =
        createAccountSignerProvider({ abstraction: 'unifiedAccount' });
      await accountSignerProvider.getMarketDataWithPrices();
      infoClient.frontendOpenOrders.mockResolvedValue([TAKE_PROFIT_ORDER]);
      exchangeClient.cancel.mockRejectedValue(new Error('socket hang up'));

      const result = await accountSignerProvider.updatePositionTPSL({
        symbol: 'BTC',
        takeProfitPrice: '60000',
      });

      expect(result).toMatchObject({
        success: false,
        errorCode: PERPS_ERROR_CODES.TPSL_PROTECTION_LOST,
      });
      expect(exchangeClient.order).not.toHaveBeenCalled();
    });
  });

  /**
   * Fail a cancel on a Ledger signature that the device rejects only after
   * `whilePending` ran.
   *
   * @param whilePending - Runs while the signature is pending.
   * @returns The cancel result.
   */
  async function rejectLedgerSignatureAfter(
    whilePending: (fixture: AccountSignerFixture) => void,
  ): Promise<Awaited<ReturnType<HyperLiquidProvider['cancelOrder']>>> {
    const fixture = createAccountSignerProvider({
      abstraction: 'unifiedAccount',
    });
    const { accountSignerProvider, accountSigner, exchangeClient } = fixture;
    fixture.selectAccount(MAIN_ADDRESS, 'Ledger Hardware');
    await accountSignerProvider.getMarketDataWithPrices();
    const signing = createDeferred<void>();
    const deviceAnswer = createDeferred<void>();
    exchangeClient.cancel.mockImplementation(async () => {
      // Only the cancel's own signature waits for the device.
      accountSigner.signTypedData.mockImplementationOnce(async () => {
        signing.resolve();
        await deviceAnswer.promise;
        throw new Error(
          'Ledger device: Condition of use not satisfied (denied by the user?) (0x6985)',
        );
      });
      try {
        await fixture.sdkWallet().signTypedData(L1_PAYLOAD);
      } catch (error) {
        throw abstractWalletError(error);
      }
      return { status: 'ok' };
    });

    const cancelling = accountSignerProvider.cancelOrder({
      orderId: '123',
      symbol: 'BTC',
    });
    await signing.promise;
    whilePending(fixture);
    deviceAnswer.resolve();
    return await cancelling;
  }

  it.each([
    { switchTo: 'another software account', address: OTHER_MAIN_ADDRESS },
    {
      switchTo: 'a software keyring on the same address',
      address: MAIN_ADDRESS,
    },
  ])(
    'names the Ledger that was asked to sign after a switch to $switchTo',
    async ({ address }) => {
      const result = await rejectLedgerSignatureAfter(({ selectAccount }) =>
        selectAccount(address, 'HD Key Tree'),
      );

      expect(result.errorCode).toBe(PERPS_ERROR_CODES.SIGNING_REJECTED);
      expect(getErrorLogData(getProviderErrorCause(result))).toStrictEqual({
        keyringType: 'Ledger Hardware',
      });
    },
  );

  it('omits the keyring type when the failing signature has none recorded', async () => {
    const { accountSignerProvider } = await createFailingSigner(
      'cancel',
      'unwrapped',
      () => new Error('Instance transportMiddleware is not initialized'),
    );

    const result = await accountSignerProvider.cancelOrder({
      orderId: '123',
      symbol: 'BTC',
    });

    expect(result.errorCode).toBe(
      PERPS_ERROR_CODES.SIGNING_HARDWARE_NOT_CONNECTED,
    );
    expect(getErrorLogData(getProviderErrorCause(result))).toStrictEqual({});
  });

  it('logs a cancel signing failure with the keyring type', async () => {
    const { accountSignerProvider } = await createFailingSigner(
      'cancel',
      'wrapped',
      () => new Error('Instance transportMiddleware is not initialized'),
    );

    await accountSignerProvider.cancelOrder({ orderId: '123', symbol: 'BTC' });

    const [loggedError, options] = loggerError.mock.calls.at(-1) as [
      Error,
      { context: { data: Record<string, unknown> } },
    ];
    expect(loggedError.message).toBe(
      PERPS_ERROR_CODES.SIGNING_HARDWARE_NOT_CONNECTED,
    );
    expect(options.context.data).toMatchObject({
      method: 'cancelOrder',
      keyringType: 'HD Key Tree',
    });
  });

  it('does not log a keyring type for an exchange rejection', async () => {
    const { accountSignerProvider, exchangeClient } =
      createAccountSignerProvider({ abstraction: 'unifiedAccount' });
    await accountSignerProvider.getMarketDataWithPrices();
    exchangeClient.cancel.mockRejectedValue(new Error('Order rejected'));

    const result = await accountSignerProvider.cancelOrder({
      orderId: '123',
      symbol: 'BTC',
    });

    expect(result.errorCode).toBe(PERPS_ERROR_CODES.ORDER_REJECTED);
    const [, options] = loggerError.mock.calls.at(-1) as [
      Error,
      { context: { data: Record<string, unknown> } },
    ];
    expect(options.context.data).not.toHaveProperty('keyringType');
  });
});
