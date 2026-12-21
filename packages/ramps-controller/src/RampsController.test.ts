import { deriveStateFromMetadata } from '@metamask/base-controller';
import { BrokenCircuitError, HttpError } from '@metamask/controller-utils';
import { Messenger, MOCK_ANY_NAMESPACE } from '@metamask/messenger';
import type {
  MockAnyNamespace,
  MessengerActions,
  MessengerEvents,
} from '@metamask/messenger';
import type { RemoteFeatureFlagControllerState } from '@metamask/remote-feature-flag-controller';
import type { Json } from '@metamask/type-utils';
import * as fs from 'fs';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';

import type { AutorampAccount } from './autorampAccount.js';
import {
  AutorampDestinationConflictError,
  AutorampStatus,
  buildAutorampRequest,
  buildBrazilMusdAutorampRequest,
} from './autorampAccount.js';
import { MONEY_HEADLESS_ALL_PROVIDERS_FLAG_KEY } from './featureFlags.js';
import type {
  NeoBankCustomerAbilities,
  NeoBankFiatAddress,
  NeoBankPixAddress,
  NeoBankWithdrawalAutorampResponse,
  NeoBankWithdrawalLimit,
} from './NeoBankService.js';
import type {
  AutorampTransactionStatusChangedPayload,
  RampsControllerMessenger,
  RampsControllerState,
  ResourceState,
  UserRegion,
} from './RampsController.js';
import type { VbaOnboardingSnapshot } from './RampsController.js';
import {
  RampsController,
  getDefaultRampsControllerState,
  getInternalOrderCode,
  RAMPS_CONTROLLER_REQUIRED_SERVICE_ACTIONS,
  RAMPS_CONTROLLER_REQUIRED_CONTROLLER_ACTIONS,
} from './RampsController.js';
import { RAMPS_ERROR_CODES } from './rampsErrorCodes.js';
import type {
  RampsServiceGetGeolocationAction,
  RampsServiceGetCountriesAction,
  RampsServiceGetTokensAction,
  RampsServiceGetProvidersAction,
  RampsServiceGetPaymentMethodsAction,
  RampsServiceGetQuotesAction,
  RampsServiceGetBuyWidgetUrlAction,
} from './RampsService-method-action-types.js';
import type {
  Country,
  TokensResponse,
  Provider,
  State,
  PaymentMethod,
  PaymentMethodsResponse,
  QuotesResponse,
  Quote,
  RampsToken,
  RampsOrder,
} from './RampsService.js';
import { RampsOrderStatus } from './RampsService.js';
import { RequestStatus } from './RequestCache.js';
import type {
  TransakAccessToken,
  TransakUserDetails,
  TransakBuyQuote,
  TransakKycRequirement,
  TransakAdditionalRequirementsResponse,
  TransakDepositOrder,
  TransakUserLimits,
  TransakOttResponse,
  TransakQuoteTranslation,
  TransakTranslationRequest,
  TransakIdProofStatus,
  TransakOrder,
  TransakOrderPaymentMethod,
  PatchUserRequestBody,
} from './TransakService.js';
import { WalletRegistrationError } from './wallet-registration-service.js';
import type {
  PixWithdrawalAccountDetails,
  UsBankWithdrawalAccountDetails,
} from './withdrawalAutoramp.js';
import { WithdrawalAccountError } from './withdrawalAutoramp.js';

/**
 * The default redirect ("fake callback") URL a staging `RampsService` returns.
 * Written out in full so the tests pin the exact host the widened quote path
 * forwards, rather than re-deriving it from the code under test.
 */
const STAGING_REDIRECT_CALLBACK_URL =
  'https://on-ramp-content.uat-api.cx.metamask.io/regions/fake-callback';

describe('RampsController', () => {
  const circuitBreakerOpenErrorMessage =
    'Execution prevented because the circuit breaker is open';

  describe('RAMPS_CONTROLLER_REQUIRED_SERVICE_ACTIONS', () => {
    it('includes every RampsService, TransakService, and NeoBankService action that RampsController calls', async () => {
      expect.hasAssertions();
      const controllerPath = path.join(__dirname, 'RampsController.ts');
      const source = await fs.promises.readFile(controllerPath, 'utf-8');
      const callPattern =
        /messenger\.call\s*\(\s*['"]((RampsService|TransakService|NeoBankService):[^'"]+)['"]/gu;
      const calledActions = new Set<string>();
      let match: RegExpExecArray | null;
      while ((match = callPattern.exec(source)) !== null) {
        calledActions.add(match[1]);
      }
      const requiredSet = new Set(
        RAMPS_CONTROLLER_REQUIRED_SERVICE_ACTIONS as readonly string[],
      );
      const missing = [...calledActions].filter((a) => !requiredSet.has(a));
      const extra = [...requiredSet].filter((a) => !calledActions.has(a));
      expect(missing).toHaveLength(0);
      expect(extra).toHaveLength(0);
    });
  });

  describe('RAMPS_CONTROLLER_REQUIRED_CONTROLLER_ACTIONS', () => {
    it('includes every external controller action that ramps order code calls', async () => {
      expect.hasAssertions();
      const sourcePaths = [
        path.join(__dirname, 'RampsController.ts'),
        path.join(__dirname, 'order-syncing/controller-integration.ts'),
        path.join(__dirname, 'order-syncing/sync-utils.ts'),
      ];
      const sources = await Promise.all(
        sourcePaths.map((sourcePath) =>
          fs.promises.readFile(sourcePath, 'utf-8'),
        ),
      );
      const callPattern =
        /(?:messenger|getMessenger\(\))\.call\s*\(\s*['"]([A-Za-z]+Controller:[^'"]+)['"]/gu;
      const calledActions = new Set<string>();
      for (const source of sources) {
        let match: RegExpExecArray | null;
        while ((match = callPattern.exec(source)) !== null) {
          if (!match[1].startsWith('RampsController:')) {
            calledActions.add(match[1]);
          }
        }
      }
      const requiredSet = new Set(
        RAMPS_CONTROLLER_REQUIRED_CONTROLLER_ACTIONS as readonly string[],
      );
      const missing = [...calledActions].filter((a) => !requiredSet.has(a));
      const extra = [...requiredSet].filter((a) => !calledActions.has(a));
      expect(missing).toHaveLength(0);
      expect(extra).toHaveLength(0);
    });
  });

  describe('constructor', () => {
    it('uses default state when no state is provided', async () => {
      await withController(({ controller }) => {
        expect(controller.state).toMatchInlineSnapshot(`
          {
            "autorampTransactionRecords": {},
            "autoramps": [],
            "countries": {
              "data": [],
              "error": null,
              "isLoading": false,
              "selected": null,
            },
            "moneyAccountWalletRegistrations": [],
            "nativeProviders": {
              "transak": {
                "buyQuote": {
                  "data": null,
                  "error": null,
                  "isLoading": false,
                  "selected": null,
                },
                "isAuthenticated": false,
                "kycRequirement": {
                  "data": null,
                  "error": null,
                  "isLoading": false,
                  "selected": null,
                },
                "userDetails": {
                  "data": null,
                  "error": null,
                  "isLoading": false,
                  "selected": null,
                },
              },
            },
            "orders": [],
            "paymentMethods": {
              "data": [],
              "error": null,
              "isLoading": false,
              "selected": null,
            },
            "providerAutoSelected": false,
            "providers": {
              "data": [],
              "error": null,
              "isLoading": false,
              "selected": null,
            },
            "requests": {},
            "tokens": {
              "data": null,
              "error": null,
              "isLoading": false,
              "selected": null,
            },
            "userRegion": null,
            "userSelectedProviderId": null,
            "vbaAutorampListFetchedAt": null,
            "vbaCustomerAbilities": null,
            "withdrawalAccounts": [],
            "withdrawalAutoramps": [],
            "withdrawalLimit": null,
            "withdrawalStateFetchedAt": null,
          }
        `);
      });
    });

    it('accepts initial state', async () => {
      const givenState = {
        userRegion: createMockUserRegion('us-ca'),
      };

      await withController(
        { options: { state: givenState } },
        ({ controller }) => {
          expect(controller.state.userRegion?.regionCode).toBe('us-ca');
          expect(controller.state.providers.selected).toBeNull();
          expect(controller.state.tokens.data).toBeNull();
          expect(controller.state.requests).toStrictEqual({});
        },
      );
    });

    it('fills in missing initial state with defaults', async () => {
      await withController({ options: { state: {} } }, ({ controller }) => {
        expect(controller.state).toMatchInlineSnapshot(`
          {
            "autorampTransactionRecords": {},
            "autoramps": [],
            "countries": {
              "data": [],
              "error": null,
              "isLoading": false,
              "selected": null,
            },
            "moneyAccountWalletRegistrations": [],
            "nativeProviders": {
              "transak": {
                "buyQuote": {
                  "data": null,
                  "error": null,
                  "isLoading": false,
                  "selected": null,
                },
                "isAuthenticated": false,
                "kycRequirement": {
                  "data": null,
                  "error": null,
                  "isLoading": false,
                  "selected": null,
                },
                "userDetails": {
                  "data": null,
                  "error": null,
                  "isLoading": false,
                  "selected": null,
                },
              },
            },
            "orders": [],
            "paymentMethods": {
              "data": [],
              "error": null,
              "isLoading": false,
              "selected": null,
            },
            "providerAutoSelected": false,
            "providers": {
              "data": [],
              "error": null,
              "isLoading": false,
              "selected": null,
            },
            "requests": {},
            "tokens": {
              "data": null,
              "error": null,
              "isLoading": false,
              "selected": null,
            },
            "userRegion": null,
            "userSelectedProviderId": null,
            "vbaAutorampListFetchedAt": null,
            "vbaCustomerAbilities": null,
            "withdrawalAccounts": [],
            "withdrawalAutoramps": [],
            "withdrawalLimit": null,
            "withdrawalStateFetchedAt": null,
          }
        `);
      });
    });

    it('always resets requests cache on initialization', async () => {
      const givenState = {
        userRegion: createMockUserRegion('us-ca'),
        requests: {
          someKey: {
            status: RequestStatus.SUCCESS,
            data: 'cached',
            error: null,
            timestamp: Date.now(),
            lastFetchedAt: Date.now(),
          },
        },
      };

      await withController(
        { options: { state: givenState } },
        ({ controller }) => {
          expect(controller.state.requests).toStrictEqual({});
        },
      );
    });
  });

  describe('messenger action handlers', () => {
    it('handles RampsController:setSelectedToken', async () => {
      const mockToken: RampsToken = {
        assetId: 'eip155:1/erc20:0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
        chainId: 'eip155:1',
        name: 'USD Coin',
        symbol: 'USDC',
        decimals: 6,
        iconUrl: 'https://example.com/usdc.png',
        tokenSupported: true,
      };

      const mockTokensResponse: TokensResponse = {
        topTokens: [mockToken],
        allTokens: [mockToken],
      };

      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              tokens: createResourceState(mockTokensResponse, null),
            },
          },
        },
        ({ controller, messenger, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'RampsService:getPaymentMethods',
            async () => ({ payments: [] }),
          );

          messenger.call('RampsController:setSelectedToken', mockToken.assetId);

          expect(controller.state.tokens.selected).toStrictEqual(mockToken);
        },
      );
    });

    it('handles RampsController:getQuotes', async () => {
      const mockQuotesResponse: QuotesResponse = {
        success: [
          {
            provider: '/providers/moonpay',
            quote: {
              amountIn: 100,
              amountOut: '0.05',
              paymentMethod: '/payments/debit-credit-card',
              amountOutInFiat: 98,
            },
            metadata: {
              reliability: 95,
              tags: {
                isBestRate: true,
                isMostReliable: false,
              },
            },
          },
        ],
        sorted: [
          {
            sortBy: 'price',
            ids: ['/providers/moonpay'],
          },
        ],
        error: [],
        customActions: [],
      };

      await withController(async ({ messenger, rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'RampsService:getQuotes',
          async () => mockQuotesResponse,
        );

        const quotes = await messenger.call('RampsController:getQuotes', {
          action: 'buy',
          amount: 100,
          assetId: 'eip155:1/slip44:60',
          fiat: 'USD',
          paymentMethods: ['/payments/debit-credit-card'],
          providers: ['/providers/moonpay'],
          region: 'US',
          walletAddress: '0x1234567890abcdef1234567890abcdef12345678',
        });

        expect(quotes).toStrictEqual(mockQuotesResponse);
      });
    });

    it('handles RampsController:getOrder', async () => {
      const mockOrder = {
        id: '/providers/transak-staging/orders/abc-123',
        isOnlyLink: false,
        provider: {
          id: '/providers/transak-staging',
          name: 'Transak (Staging)',
          environmentType: 'STAGING',
          description: 'Test provider description',
          hqAddress: '123 Test St',
          links: [],
          logos: { light: '', dark: '', height: 24, width: 77 },
        },
        success: true,
        cryptoAmount: 0.05,
        fiatAmount: 100,
        cryptoCurrency: { symbol: 'ETH', decimals: 18 },
        fiatCurrency: { symbol: 'USD', decimals: 2, denomSymbol: '$' },
        providerOrderId: 'abc-123',
        providerOrderLink: 'https://transak.com/order/abc-123',
        createdAt: 1700000000000,
        paymentMethod: { id: '/payments/debit-credit-card', name: 'Card' },
        totalFeesFiat: 5,
        txHash: '',
        walletAddress: '0xabc',
        status: RampsOrderStatus.Completed,
        network: { chainId: '1', name: 'Ethereum Mainnet' },
        canBeUpdated: false,
        idHasExpired: false,
        excludeFromPurchases: false,
        timeDescriptionPending: '',
        orderType: 'BUY',
        exchangeRate: 2000,
      };

      await withController(async ({ messenger, rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'RampsService:getOrder',
          async () => mockOrder,
        );

        const order = await messenger.call(
          'RampsController:getOrder',
          'transak-staging',
          'abc-123',
          '0xabc',
        );

        expect(order).toStrictEqual(mockOrder);
      });
    });
  });

  describe('getQuoteWithFees', () => {
    const GQF_ASSET_ID = 'eip155:143/erc20:0xaca92e438df0b2401ff60da7e4337b';
    const GQF_NETWORK = 'eip155:143';
    const GQF_PAYMENT_METHOD = '/payments/debit-credit-card';
    const GQF_WALLET = '0x1234567890abcdef1234567890abcdef12345678';

    /**
     * Builds a single-quote `QuotesResponse` for the given provider and fees.
     *
     * @param provider - Provider id for the quote.
     * @param fees - Optional provider/network fee overrides.
     * @param fees.providerFee - Provider fee on the quote.
     * @param fees.networkFee - Network fee on the quote.
     * @returns A quotes response with a single success quote.
     */
    function buildQuotesResponse(
      provider: string,
      fees: { providerFee?: number; networkFee?: number } = {},
    ): QuotesResponse {
      return {
        success: [
          {
            provider,
            quote: {
              amountIn: 15,
              amountOut: 14.25,
              amountOutInFiat: 14.3,
              networkFee: fees.networkFee ?? 0.2,
              paymentMethod: GQF_PAYMENT_METHOD,
              providerFee: fees.providerFee ?? 0.5,
            },
          },
        ],
        sorted: [],
        error: [],
        customActions: [],
      };
    }

    /**
     * Calls `RampsController:getQuoteWithFees` with default MM Pay-style options.
     *
     * @param messenger - The restricted controller messenger.
     * @param overrides - Option overrides.
     * @param overrides.isFeeExcludedFromFiat - Fee mode override.
     * @param overrides.providers - Explicit provider ids override.
     * @returns The reconciled quote, or undefined.
     */
    async function callGetQuoteWithFees(
      messenger: RampsControllerMessenger,
      overrides: { isFeeExcludedFromFiat?: boolean; providers?: string[] } = {},
    ): Promise<Quote | undefined> {
      return messenger.call('RampsController:getQuoteWithFees', {
        amount: 15,
        assetId: GQF_ASSET_ID,
        fiat: 'USD',
        paymentMethods: [GQF_PAYMENT_METHOD],
        providers: ['/providers/transak-native'],
        region: 'US',
        walletAddress: GQF_WALLET,
        ...overrides,
      });
    }

    it('reconciles a Transak Native quote to the native total fee and keeps the network split', async () => {
      await withController(async ({ messenger, rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'RampsService:getQuotes',
          async () => buildQuotesResponse('/providers/transak-native'),
        );
        rootMessenger.registerActionHandler(
          'TransakService:getBuyQuote',
          async () => ({ totalFee: 0.9 }) as never,
        );

        const quote = await callGetQuoteWithFees(messenger);

        // Native total 0.9: aggregator network fee (0.2) stays on the network
        // line, the remainder (0.7) goes to the provider fee, and the total is
        // the native total.
        expect(quote?.quote.providerFee).toBe('0.7');
        expect(quote?.quote.networkFee).toBe('0.2');
        expect(quote?.quote.totalFees).toBe('0.9');
      });
    });

    it('clamps the network split when the native total is below the aggregator network fee', async () => {
      await withController(async ({ messenger, rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'RampsService:getQuotes',
          async () =>
            buildQuotesResponse('/providers/transak-native', { networkFee: 1 }),
        );
        rootMessenger.registerActionHandler(
          'TransakService:getBuyQuote',
          async () => ({ totalFee: 0.3 }) as never,
        );

        const quote = await callGetQuoteWithFees(messenger);

        expect(quote?.quote.networkFee).toBe('0.3');
        expect(quote?.quote.providerFee).toBe('0');
        expect(quote?.quote.totalFees).toBe('0.3');
      });
    });

    it('requests the native quote in fee-on-top mode by default', async () => {
      const getBuyQuote = vi.fn().mockResolvedValue({ totalFee: 0.9 });

      await withController(async ({ messenger, rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'RampsService:getQuotes',
          async () => buildQuotesResponse('/providers/transak-native'),
        );
        rootMessenger.registerActionHandler(
          'TransakService:getBuyQuote',
          getBuyQuote,
        );

        await callGetQuoteWithFees(messenger);

        expect(getBuyQuote).toHaveBeenCalledWith(
          'USD',
          GQF_ASSET_ID,
          GQF_NETWORK,
          GQF_PAYMENT_METHOD,
          '15',
          true,
        );
      });
    });

    it('forwards a fee-inclusive request when isFeeExcludedFromFiat is false', async () => {
      const getBuyQuote = vi.fn().mockResolvedValue({ totalFee: 0.9 });

      await withController(async ({ messenger, rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'RampsService:getQuotes',
          async () => buildQuotesResponse('/providers/transak-native'),
        );
        rootMessenger.registerActionHandler(
          'TransakService:getBuyQuote',
          getBuyQuote,
        );

        await callGetQuoteWithFees(messenger, { isFeeExcludedFromFiat: false });

        expect(getBuyQuote).toHaveBeenCalledWith(
          'USD',
          GQF_ASSET_ID,
          GQF_NETWORK,
          GQF_PAYMENT_METHOD,
          '15',
          false,
        );
      });
    });

    it('uses the resolved quote payment method for the native lookup, not the request list', async () => {
      const getBuyQuote = vi.fn().mockResolvedValue({ totalFee: 0.9 });

      await withController(async ({ messenger, rootMessenger }) => {
        const quotesResponse = buildQuotesResponse('/providers/transak-native');
        // The aggregator priced a method other than the caller's list head.
        quotesResponse.success[0].quote.paymentMethod =
          '/payments/sepa-bank-transfer';
        rootMessenger.registerActionHandler(
          'RampsService:getQuotes',
          async () => quotesResponse,
        );
        rootMessenger.registerActionHandler(
          'TransakService:getBuyQuote',
          getBuyQuote,
        );

        await callGetQuoteWithFees(messenger);

        expect(getBuyQuote).toHaveBeenCalledWith(
          'USD',
          GQF_ASSET_ID,
          GQF_NETWORK,
          '/payments/sepa-bank-transfer',
          '15',
          true,
        );
      });
    });

    it('leaves a non-native quote unchanged and does not fetch a native quote', async () => {
      const getBuyQuote = vi.fn().mockResolvedValue({ totalFee: 0.9 });

      await withController(async ({ messenger, rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'RampsService:getQuotes',
          async () => buildQuotesResponse('/providers/moonpay'),
        );
        rootMessenger.registerActionHandler(
          'TransakService:getBuyQuote',
          getBuyQuote,
        );

        const quote = await callGetQuoteWithFees(messenger, {
          providers: ['/providers/moonpay'],
        });

        expect(getBuyQuote).not.toHaveBeenCalled();
        expect(quote?.quote.providerFee).toBe(0.5);
        expect(quote?.quote.networkFee).toBe(0.2);
      });
    });

    it('falls back to the aggregator quote when the native lookup fails', async () => {
      await withController(async ({ messenger, rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'RampsService:getQuotes',
          async () => buildQuotesResponse('/providers/transak-native'),
        );
        rootMessenger.registerActionHandler(
          'TransakService:getBuyQuote',
          async () => {
            throw new Error('native lookup failed');
          },
        );

        const quote = await callGetQuoteWithFees(messenger);

        expect(quote?.quote.providerFee).toBe(0.5);
        expect(quote?.quote.networkFee).toBe(0.2);
      });
    });

    it('falls back to the aggregator quote when the native fee is unusable', async () => {
      await withController(async ({ messenger, rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'RampsService:getQuotes',
          async () => buildQuotesResponse('/providers/transak-native'),
        );
        rootMessenger.registerActionHandler(
          'TransakService:getBuyQuote',
          async () => ({ totalFee: -1 }) as never,
        );

        const quote = await callGetQuoteWithFees(messenger);

        expect(quote?.quote.providerFee).toBe(0.5);
        expect(quote?.quote.networkFee).toBe(0.2);
      });
    });

    it('returns undefined when no quote is available', async () => {
      await withController(async ({ messenger, rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'RampsService:getQuotes',
          async () => ({
            success: [],
            sorted: [],
            error: [],
            customActions: [],
          }),
        );

        const quote = await callGetQuoteWithFees(messenger);

        expect(quote).toBeUndefined();
      });
    });

    it('does not write the shared Unified Buy native buy-quote state', async () => {
      await withController(async ({ controller, messenger, rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'RampsService:getQuotes',
          async () => buildQuotesResponse('/providers/transak-native'),
        );
        rootMessenger.registerActionHandler(
          'TransakService:getBuyQuote',
          async () => ({ totalFee: 0.9 }) as never,
        );

        const before = JSON.parse(
          JSON.stringify(controller.state.nativeProviders.transak.buyQuote),
        );

        await callGetQuoteWithFees(messenger);

        // The native lookup must use the stateless `TransakService:getBuyQuote`,
        // not the stateful `transakGetBuyQuote`, so Unified Buy's shared
        // buy-quote resource is left untouched.
        expect(controller.state.nativeProviders.transak.buyQuote).toStrictEqual(
          before,
        );
      });
    });

    it('does not treat the aggregator Transak provider as native', async () => {
      const getBuyQuote = vi.fn().mockResolvedValue({ totalFee: 0.9 });

      await withController(async ({ messenger, rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'RampsService:getQuotes',
          async () => buildQuotesResponse('/providers/transak'),
        );
        rootMessenger.registerActionHandler(
          'TransakService:getBuyQuote',
          getBuyQuote,
        );

        const quote = await callGetQuoteWithFees(messenger, {
          providers: ['/providers/transak'],
        });

        expect(getBuyQuote).not.toHaveBeenCalled();
        expect(quote?.quote.providerFee).toBe(0.5);
        expect(quote?.quote.networkFee).toBe(0.2);
      });
    });

    it('puts the whole native total on the network line when it equals the aggregator network fee', async () => {
      await withController(async ({ messenger, rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'RampsService:getQuotes',
          async () =>
            buildQuotesResponse('/providers/transak-native', {
              networkFee: 0.2,
            }),
        );
        rootMessenger.registerActionHandler(
          'TransakService:getBuyQuote',
          async () => ({ totalFee: 0.2 }) as never,
        );

        const quote = await callGetQuoteWithFees(messenger);

        expect(quote?.quote.networkFee).toBe('0.2');
        expect(quote?.quote.providerFee).toBe('0');
        expect(quote?.quote.totalFees).toBe('0.2');
      });
    });
  });

  describe('getQuotes all-providers widening', () => {
    const SCOPE_ASSET_ID = 'eip155:1/slip44:60';
    const SCOPE_PAYMENT_METHOD = '/payments/debit-credit-card';
    const SCOPE_WALLET = '0x1234567890abcdef1234567890abcdef12345678';
    const NATIVE = '/providers/transak-native';
    const MOONPAY = '/providers/moonpay';
    const REVOLUT = '/providers/revolut';
    const COINBASE = '/providers/coinbase';

    const buildScopeProvider = (
      id: string,
      type: 'native' | 'aggregator',
      limits?: Provider['limits'],
    ): Provider => ({
      id,
      name: id,
      type,
      environmentType: 'STAGING',
      description: '',
      hqAddress: '',
      links: [],
      logos: { light: '', dark: '', height: 24, width: 77 },
      supportedCryptoCurrencies: { [SCOPE_ASSET_ID]: true },
      ...(limits ? { limits } : {}),
    });

    const fiatLimit = (
      minAmount: number,
      maxAmount: number,
    ): Provider['limits'] => ({
      fiat: {
        usd: {
          [SCOPE_PAYMENT_METHOD]: {
            minAmount,
            maxAmount,
            feeFixedRate: 0,
            feeDynamicRate: 0,
          },
        },
      },
    });

    const appBrowserQuote = (provider: string, reliability: number): Quote => ({
      provider,
      quote: {
        amountIn: 100,
        amountOut: '0.05',
        paymentMethod: SCOPE_PAYMENT_METHOD,
        buyWidget: {
          url: 'https://widget.example/checkout',
          browser: 'APP_BROWSER',
        },
      },
      metadata: { reliability },
    });

    const externalBrowserQuote = (
      provider: string,
      reliability: number,
    ): Quote => ({
      provider,
      quote: {
        amountIn: 100,
        amountOut: '0.05',
        paymentMethod: SCOPE_PAYMENT_METHOD,
        buyWidget: {
          url: 'https://widget.example/checkout',
          browser: 'IN_APP_OS_BROWSER',
        },
      },
      metadata: { reliability },
    });

    const scopeState = (
      providers: Provider[],
    ): Partial<RampsControllerState> => ({
      userRegion: createMockUserRegion('us-ca'),
      providers: createResourceState(providers, null),
    });

    /**
     * Registers a `RemoteFeatureFlagController:getState` handler on the root
     * messenger. Defaults to serving the all-providers flag as `true`.
     *
     * @param rootMessenger - The root messenger to register the handler on.
     * @param flagState - `RemoteFeatureFlagController` state overrides.
     */
    const registerFeatureFlagState = (
      rootMessenger: RootMessenger,
      flagState: Partial<RemoteFeatureFlagControllerState> = {
        remoteFeatureFlags: { [MONEY_HEADLESS_ALL_PROVIDERS_FLAG_KEY]: true },
      },
    ): void => {
      rootMessenger.registerActionHandler(
        'RemoteFeatureFlagController:getState',
        () => ({
          remoteFeatureFlags: {},
          cacheTimestamp: 0,
          ...flagState,
        }),
      );
    };

    const callScopedGetQuotes = async (
      messenger: RampsControllerMessenger,
      overrides: Record<string, unknown> = {},
    ): Promise<QuotesResponse> =>
      messenger.call('RampsController:getQuotes', {
        action: 'buy',
        amount: 100,
        assetId: SCOPE_ASSET_ID,
        fiat: 'USD',
        paymentMethods: [SCOPE_PAYMENT_METHOD],
        region: 'us-ca',
        walletAddress: SCOPE_WALLET,
        autoSelectProvider: true,
        restrictToKnownOrNativeProviders: true,
        ...overrides,
      });

    it('widens to all supporting providers and returns the reliability winner at success[0]', async () => {
      const response: QuotesResponse = {
        success: [
          appBrowserQuote(MOONPAY, 90),
          appBrowserQuote(REVOLUT, 80),
          externalBrowserQuote(COINBASE, 99),
          appBrowserQuote(NATIVE, 70),
        ],
        // Coinbase is the most reliable; external-browser quotes are eligible
        // under the all-providers flag, so it wins.
        sorted: [
          { sortBy: 'reliability', ids: [COINBASE, MOONPAY, REVOLUT, NATIVE] },
        ],
        error: [],
        customActions: [],
      };

      await withController(
        {
          options: {
            state: scopeState([
              buildScopeProvider(NATIVE, 'native'),
              buildScopeProvider(MOONPAY, 'aggregator'),
              buildScopeProvider(REVOLUT, 'aggregator'),
              buildScopeProvider(COINBASE, 'aggregator'),
            ]),
          },
        },
        async ({ messenger, rootMessenger }) => {
          registerFeatureFlagState(rootMessenger);
          let quotedProviders: string[] | undefined;
          rootMessenger.registerActionHandler(
            'RampsService:getQuotes',
            async (params: { providers?: string[] }) => {
              quotedProviders = params.providers;
              return response;
            },
          );

          const quotes = await callScopedGetQuotes(messenger);

          // Widened beyond native-only: every supporting provider was quoted.
          expect(quotedProviders).toStrictEqual([
            NATIVE,
            MOONPAY,
            REVOLUT,
            COINBASE,
          ]);
          expect(quotes.success[0]?.provider).toBe(COINBASE);
        },
      );
    });

    it('selects the correct quote when provider IDs carry no /providers/ prefix', async () => {
      // Provider-code normalization was removed (#9448): the provider list,
      // quotes, and sort-order arrive with plain, unprefixed IDs and must
      // match each other directly.
      const PLAIN_MOONPAY = 'moonpay';
      const PLAIN_REVOLUT = 'revolut';

      const response: QuotesResponse = {
        success: [
          appBrowserQuote(PLAIN_MOONPAY, 90),
          appBrowserQuote(PLAIN_REVOLUT, 80),
        ],
        sorted: [
          { sortBy: 'reliability', ids: [PLAIN_MOONPAY, PLAIN_REVOLUT] },
        ],
        error: [],
        customActions: [],
      };

      await withController(
        {
          options: {
            state: scopeState([
              buildScopeProvider(PLAIN_MOONPAY, 'aggregator'),
              buildScopeProvider(PLAIN_REVOLUT, 'aggregator'),
            ]),
          },
        },
        async ({ messenger, rootMessenger }) => {
          registerFeatureFlagState(rootMessenger);
          let quotedProviders: string[] | undefined;
          rootMessenger.registerActionHandler(
            'RampsService:getQuotes',
            async (params: { providers?: string[] }) => {
              quotedProviders = params.providers;
              return response;
            },
          );

          const quotes = await callScopedGetQuotes(messenger);

          // The plain IDs matched across the provider list, quotes, and
          // sort-order without normalization.
          expect(quotedProviders).toStrictEqual([PLAIN_MOONPAY, PLAIN_REVOLUT]);
          expect(quotes.success[0]?.provider).toBe(PLAIN_MOONPAY);
        },
      );
    });

    it('keeps external-browser and custom-action quotes eligible', async () => {
      const response: QuotesResponse = {
        success: [
          externalBrowserQuote(COINBASE, 99),
          appBrowserQuote(MOONPAY, 80),
        ],
        sorted: [{ sortBy: 'reliability', ids: [COINBASE, MOONPAY] }],
        error: [],
        customActions: [
          {
            buy: { providerId: MOONPAY },
            paymentMethodId: SCOPE_PAYMENT_METHOD,
            supportedPaymentMethodIds: [SCOPE_PAYMENT_METHOD],
          },
        ],
      };

      await withController(
        {
          options: {
            state: scopeState([
              buildScopeProvider(COINBASE, 'aggregator'),
              buildScopeProvider(MOONPAY, 'aggregator'),
            ]),
          },
        },
        async ({ messenger, rootMessenger }) => {
          registerFeatureFlagState(rootMessenger);
          rootMessenger.registerActionHandler(
            'RampsService:getQuotes',
            async () => response,
          );

          const quotes = await callScopedGetQuotes(messenger);

          // The external Coinbase quote (top reliability) stays eligible.
          expect(quotes.success[0]?.provider).toBe(COINBASE);
        },
      );
    });

    it('keeps the native provider as a valid candidate and selects it when it ranks first', async () => {
      const response: QuotesResponse = {
        success: [appBrowserQuote(NATIVE, 90), appBrowserQuote(MOONPAY, 80)],
        // Transak Native is the most reliable quote, so it wins: widening
        // must not exclude native providers.
        sorted: [{ sortBy: 'reliability', ids: [NATIVE, MOONPAY] }],
        error: [],
        customActions: [],
      };

      await withController(
        {
          options: {
            state: scopeState([
              buildScopeProvider(NATIVE, 'native'),
              buildScopeProvider(MOONPAY, 'aggregator'),
            ]),
          },
        },
        async ({ messenger, rootMessenger }) => {
          registerFeatureFlagState(rootMessenger);
          rootMessenger.registerActionHandler(
            'RampsService:getQuotes',
            async () => response,
          );

          const quotes = await callScopedGetQuotes(messenger);

          expect(quotes.success[0]?.provider).toBe(NATIVE);
        },
      );
    });

    it('falls back to the price order when there is no reliability order', async () => {
      const response: QuotesResponse = {
        success: [appBrowserQuote(MOONPAY, 90), appBrowserQuote(REVOLUT, 80)],
        sorted: [{ sortBy: 'price', ids: [REVOLUT, MOONPAY] }],
        error: [],
        customActions: [],
      };

      await withController(
        {
          options: {
            state: scopeState([
              buildScopeProvider(MOONPAY, 'aggregator'),
              buildScopeProvider(REVOLUT, 'aggregator'),
            ]),
          },
        },
        async ({ messenger, rootMessenger }) => {
          registerFeatureFlagState(rootMessenger);
          rootMessenger.registerActionHandler(
            'RampsService:getQuotes',
            async () => response,
          );

          const quotes = await callScopedGetQuotes(messenger);

          expect(quotes.success[0]?.provider).toBe(REVOLUT);
        },
      );
    });

    it('skips a provider whose fiat limits do not fit the amount and picks the next', async () => {
      const response: QuotesResponse = {
        success: [appBrowserQuote(MOONPAY, 90), appBrowserQuote(REVOLUT, 80)],
        sorted: [{ sortBy: 'reliability', ids: [MOONPAY, REVOLUT] }],
        error: [],
        customActions: [],
      };

      await withController(
        {
          options: {
            state: scopeState([
              // MoonPay's minimum is above the $100 amount, so it is skipped.
              buildScopeProvider(MOONPAY, 'aggregator', fiatLimit(200, 1000)),
              // Revolut publishes no limits, so it stays eligible.
              buildScopeProvider(REVOLUT, 'aggregator'),
            ]),
          },
        },
        async ({ messenger, rootMessenger }) => {
          registerFeatureFlagState(rootMessenger);
          rootMessenger.registerActionHandler(
            'RampsService:getQuotes',
            async () => response,
          );

          const quotes = await callScopedGetQuotes(messenger);

          expect(quotes.success[0]?.provider).toBe(REVOLUT);
        },
      );
    });

    it('returns an empty success list when no quote fits the published provider limits', async () => {
      const response: QuotesResponse = {
        success: [appBrowserQuote(MOONPAY, 90)],
        sorted: [{ sortBy: 'reliability', ids: [MOONPAY] }],
        error: [{ provider: REVOLUT, error: 'unavailable' }],
        customActions: [],
      };

      await withController(
        {
          options: {
            state: scopeState([
              // MoonPay's minimum is above the $100 amount and no other quote
              // exists, so nothing is usable.
              buildScopeProvider(MOONPAY, 'aggregator', fiatLimit(200, 1000)),
            ]),
          },
        },
        async ({ messenger, rootMessenger }) => {
          registerFeatureFlagState(rootMessenger);
          rootMessenger.registerActionHandler(
            'RampsService:getQuotes',
            async () => response,
          );

          const quotes = await callScopedGetQuotes(messenger);

          expect(quotes.success).toStrictEqual([]);
          expect(quotes.error).toStrictEqual(response.error);
        },
      );
    });

    it('returns an empty response on the widened path when no provider supports the asset, even without restrictToKnownOrNativeProviders', async () => {
      // A provider is present (so `#getSupportingProvidersForRegion` reads state
      // instead of hydrating), but it supports a different asset than
      // `SCOPE_ASSET_ID`, leaving the supporting set empty.
      const nonSupportingProvider: Provider = {
        ...buildScopeProvider(MOONPAY, 'aggregator'),
        supportedCryptoCurrencies: { 'eip155:1/slip44:0': true },
      };

      await withController(
        {
          options: {
            state: scopeState([nonSupportingProvider]),
          },
        },
        async ({ messenger, rootMessenger }) => {
          registerFeatureFlagState(rootMessenger);
          const getQuotesMock = vi.fn();
          rootMessenger.registerActionHandler(
            'RampsService:getQuotes',
            getQuotesMock,
          );

          // `autoSelectProvider` alone triggers widening; without
          // `restrictToKnownOrNativeProviders` the empty guard is reached via the
          // `|| widenToAllProviders` branch.
          const quotes = await callScopedGetQuotes(messenger, {
            autoSelectProvider: true,
            restrictToKnownOrNativeProviders: false,
          });

          expect(quotes).toStrictEqual({
            success: [],
            sorted: [],
            error: [],
            customActions: [],
          });
          expect(getQuotesMock).not.toHaveBeenCalled();
        },
      );
    });

    it('does not widen and does not mutate providers.selected when the flag is false', async () => {
      const response: QuotesResponse = {
        success: [appBrowserQuote(NATIVE, 70)],
        sorted: [{ sortBy: 'reliability', ids: [NATIVE] }],
        error: [],
        customActions: [],
      };

      await withController(
        {
          options: {
            state: scopeState([
              buildScopeProvider(NATIVE, 'native'),
              buildScopeProvider(MOONPAY, 'aggregator'),
            ]),
          },
        },
        async ({ controller, messenger, rootMessenger }) => {
          registerFeatureFlagState(rootMessenger, {
            remoteFeatureFlags: {
              [MONEY_HEADLESS_ALL_PROVIDERS_FLAG_KEY]: false,
            },
          });
          let quotedProviders: string[] | undefined;
          rootMessenger.registerActionHandler(
            'RampsService:getQuotes',
            async (params: { providers?: string[] }) => {
              quotedProviders = params.providers;
              return response;
            },
          );

          const quotes = await callScopedGetQuotes(messenger);

          // Native-only auto-selection is preserved: only the native provider
          // is quoted and the response is returned untouched.
          expect(quotedProviders).toStrictEqual([NATIVE]);
          expect(quotes).toStrictEqual(response);
          expect(controller.state.providers.selected).toBeNull();
        },
      );
    });

    it('does not widen when the flag is missing from remote feature flags', async () => {
      const response: QuotesResponse = {
        success: [appBrowserQuote(NATIVE, 70)],
        sorted: [{ sortBy: 'reliability', ids: [NATIVE] }],
        error: [],
        customActions: [],
      };

      await withController(
        {
          options: {
            state: scopeState([
              buildScopeProvider(NATIVE, 'native'),
              buildScopeProvider(MOONPAY, 'aggregator'),
            ]),
          },
        },
        async ({ messenger, rootMessenger }) => {
          registerFeatureFlagState(rootMessenger, { remoteFeatureFlags: {} });
          let quotedProviders: string[] | undefined;
          rootMessenger.registerActionHandler(
            'RampsService:getQuotes',
            async (params: { providers?: string[] }) => {
              quotedProviders = params.providers;
              return response;
            },
          );

          await callScopedGetQuotes(messenger);

          expect(quotedProviders).toStrictEqual([NATIVE]);
        },
      );
    });

    it.each([
      ['the string "true"', 'true'],
      ['a number', 1],
      ['an object with enabled false', { enabled: false }],
      ['an object with a non-boolean enabled', { enabled: 'true' }],
      [
        'a disabled payload with provider ids',
        { enabled: false, providerIds: ['/providers/moonpay'] },
      ],
      ['a scope string', 'all'],
    ])(
      'does not widen when the flag value is %s',
      async (_description, flagValue) => {
        const response: QuotesResponse = {
          success: [appBrowserQuote(NATIVE, 70)],
          sorted: [{ sortBy: 'reliability', ids: [NATIVE] }],
          error: [],
          customActions: [],
        };

        await withController(
          {
            options: {
              state: scopeState([
                buildScopeProvider(NATIVE, 'native'),
                buildScopeProvider(MOONPAY, 'aggregator'),
              ]),
            },
          },
          async ({ messenger, rootMessenger }) => {
            registerFeatureFlagState(rootMessenger, {
              remoteFeatureFlags: {
                [MONEY_HEADLESS_ALL_PROVIDERS_FLAG_KEY]: flagValue,
              },
            });
            let quotedProviders: string[] | undefined;
            rootMessenger.registerActionHandler(
              'RampsService:getQuotes',
              async (params: { providers?: string[] }) => {
                quotedProviders = params.providers;
                return response;
              },
            );

            await callScopedGetQuotes(messenger);

            expect(quotedProviders).toStrictEqual([NATIVE]);
          },
        );
      },
    );

    it('widens when the flag value is an enabled object payload', async () => {
      const response: QuotesResponse = {
        success: [appBrowserQuote(MOONPAY, 90), appBrowserQuote(NATIVE, 70)],
        sorted: [{ sortBy: 'reliability', ids: [MOONPAY, NATIVE] }],
        error: [],
        customActions: [],
      };

      await withController(
        {
          options: {
            state: scopeState([
              buildScopeProvider(NATIVE, 'native'),
              buildScopeProvider(MOONPAY, 'aggregator'),
            ]),
          },
        },
        async ({ messenger, rootMessenger }) => {
          registerFeatureFlagState(rootMessenger, {
            remoteFeatureFlags: {
              [MONEY_HEADLESS_ALL_PROVIDERS_FLAG_KEY]: {
                enabled: true,
                featureVersion: '1',
              },
            },
          });
          let quotedProviders: string[] | undefined;
          rootMessenger.registerActionHandler(
            'RampsService:getQuotes',
            async (params: { providers?: string[] }) => {
              quotedProviders = params.providers;
              return response;
            },
          );

          const quotes = await callScopedGetQuotes(messenger);

          // The object payload widens exactly like the boolean `true`, and
          // with no provider ids listed it applies no restriction.
          expect(quotedProviders).toStrictEqual([NATIVE, MOONPAY]);
          expect(quotes.success[0]?.provider).toBe(MOONPAY);
        },
      );
    });

    it('does not widen when RemoteFeatureFlagController:getState is not wired up', async () => {
      const response: QuotesResponse = {
        success: [appBrowserQuote(NATIVE, 70)],
        sorted: [{ sortBy: 'reliability', ids: [NATIVE] }],
        error: [],
        customActions: [],
      };

      await withController(
        {
          options: {
            state: scopeState([
              buildScopeProvider(NATIVE, 'native'),
              buildScopeProvider(MOONPAY, 'aggregator'),
            ]),
          },
        },
        async ({ messenger, rootMessenger }) => {
          // No RemoteFeatureFlagController:getState handler is registered, so
          // the flag read throws internally and the controller fails closed.
          let quotedProviders: string[] | undefined;
          rootMessenger.registerActionHandler(
            'RampsService:getQuotes',
            async (params: { providers?: string[] }) => {
              quotedProviders = params.providers;
              return response;
            },
          );

          const quotes = await callScopedGetQuotes(messenger);

          expect(quotedProviders).toStrictEqual([NATIVE]);
          expect(quotes).toStrictEqual(response);
        },
      );
    });

    it('honors a localOverrides true value when the remote flag is off', async () => {
      const response: QuotesResponse = {
        success: [appBrowserQuote(MOONPAY, 90)],
        sorted: [{ sortBy: 'reliability', ids: [MOONPAY] }],
        error: [],
        customActions: [],
      };

      await withController(
        {
          options: {
            state: scopeState([
              buildScopeProvider(NATIVE, 'native'),
              buildScopeProvider(MOONPAY, 'aggregator'),
            ]),
          },
        },
        async ({ messenger, rootMessenger }) => {
          registerFeatureFlagState(rootMessenger, {
            remoteFeatureFlags: {
              [MONEY_HEADLESS_ALL_PROVIDERS_FLAG_KEY]: false,
            },
            localOverrides: { [MONEY_HEADLESS_ALL_PROVIDERS_FLAG_KEY]: true },
          });
          let quotedProviders: string[] | undefined;
          rootMessenger.registerActionHandler(
            'RampsService:getQuotes',
            async (params: { providers?: string[] }) => {
              quotedProviders = params.providers;
              return response;
            },
          );

          await callScopedGetQuotes(messenger);

          // The dev override widens the path even though the remote flag is
          // off.
          expect(quotedProviders).toStrictEqual([NATIVE, MOONPAY]);
        },
      );
    });

    it('honors a localOverrides false value over a remote true value', async () => {
      const response: QuotesResponse = {
        success: [appBrowserQuote(NATIVE, 70)],
        sorted: [{ sortBy: 'reliability', ids: [NATIVE] }],
        error: [],
        customActions: [],
      };

      await withController(
        {
          options: {
            state: scopeState([
              buildScopeProvider(NATIVE, 'native'),
              buildScopeProvider(MOONPAY, 'aggregator'),
            ]),
          },
        },
        async ({ messenger, rootMessenger }) => {
          registerFeatureFlagState(rootMessenger, {
            remoteFeatureFlags: {
              [MONEY_HEADLESS_ALL_PROVIDERS_FLAG_KEY]: true,
            },
            localOverrides: { [MONEY_HEADLESS_ALL_PROVIDERS_FLAG_KEY]: false },
          });
          let quotedProviders: string[] | undefined;
          rootMessenger.registerActionHandler(
            'RampsService:getQuotes',
            async (params: { providers?: string[] }) => {
              quotedProviders = params.providers;
              return response;
            },
          );

          await callScopedGetQuotes(messenger);

          expect(quotedProviders).toStrictEqual([NATIVE]);
        },
      );
    });

    it('reads the flag on every getQuotes call so a runtime change takes effect', async () => {
      const response: QuotesResponse = {
        success: [appBrowserQuote(MOONPAY, 90), appBrowserQuote(NATIVE, 70)],
        sorted: [{ sortBy: 'reliability', ids: [MOONPAY, NATIVE] }],
        error: [],
        customActions: [],
      };

      await withController(
        {
          options: {
            state: scopeState([
              buildScopeProvider(NATIVE, 'native'),
              buildScopeProvider(MOONPAY, 'aggregator'),
            ]),
          },
        },
        async ({ messenger, rootMessenger }) => {
          let flagValue = false;
          rootMessenger.registerActionHandler(
            'RemoteFeatureFlagController:getState',
            () => ({
              remoteFeatureFlags: {
                [MONEY_HEADLESS_ALL_PROVIDERS_FLAG_KEY]: flagValue,
              },
              cacheTimestamp: 0,
            }),
          );
          const quotedProviderLists: (string[] | undefined)[] = [];
          rootMessenger.registerActionHandler(
            'RampsService:getQuotes',
            async (params: { providers?: string[] }) => {
              quotedProviderLists.push(params.providers);
              return response;
            },
          );

          await callScopedGetQuotes(messenger);
          flagValue = true;
          await callScopedGetQuotes(messenger, { forceRefresh: true });

          expect(quotedProviderLists).toStrictEqual([
            [NATIVE],
            [NATIVE, MOONPAY],
          ]);
        },
      );
    });

    it('does not widen when the caller passes an explicit providers list', async () => {
      const response: QuotesResponse = {
        success: [appBrowserQuote(MOONPAY, 90)],
        sorted: [{ sortBy: 'reliability', ids: [MOONPAY] }],
        error: [],
        customActions: [],
      };

      await withController(
        {
          options: {
            state: scopeState([
              buildScopeProvider(MOONPAY, 'aggregator'),
              buildScopeProvider(REVOLUT, 'aggregator'),
            ]),
          },
        },
        async ({ messenger, rootMessenger }) => {
          registerFeatureFlagState(rootMessenger);
          let quotedProviders: string[] | undefined;
          rootMessenger.registerActionHandler(
            'RampsService:getQuotes',
            async (params: { providers?: string[] }) => {
              quotedProviders = params.providers;
              return response;
            },
          );

          const quotes = await callScopedGetQuotes(messenger, {
            providers: [MOONPAY],
          });

          expect(quotedProviders).toStrictEqual([MOONPAY]);
          expect(quotes).toStrictEqual(response);
        },
      );
    });

    it('hydrates the provider catalog via getProviders when state is empty', async () => {
      const response: QuotesResponse = {
        success: [appBrowserQuote(MOONPAY, 90)],
        sorted: [{ sortBy: 'reliability', ids: [MOONPAY] }],
        error: [],
        customActions: [],
      };

      await withController(
        {
          options: {
            state: { userRegion: createMockUserRegion('us-ca') },
          },
        },
        async ({ messenger, rootMessenger }) => {
          registerFeatureFlagState(rootMessenger);
          rootMessenger.registerActionHandler(
            'RampsService:getProviders',
            async () => ({
              providers: [buildScopeProvider(MOONPAY, 'aggregator')],
            }),
          );
          let quotedProviders: string[] | undefined;
          rootMessenger.registerActionHandler(
            'RampsService:getQuotes',
            async (params: { providers?: string[] }) => {
              quotedProviders = params.providers;
              return response;
            },
          );

          const quotes = await callScopedGetQuotes(messenger);

          expect(quotedProviders).toStrictEqual([MOONPAY]);
          expect(quotes.success[0]?.provider).toBe(MOONPAY);
        },
      );
    });

    it('falls through to the first candidate when the sort orders reference no surviving provider', async () => {
      const response: QuotesResponse = {
        success: [appBrowserQuote(MOONPAY, 90)],
        // Neither order lists MoonPay, so both walks fall through to
        // the first surviving candidate.
        sorted: [
          { sortBy: 'reliability', ids: [COINBASE] },
          { sortBy: 'price', ids: [REVOLUT] },
        ],
        error: [],
        customActions: [],
      };

      await withController(
        {
          options: {
            state: scopeState([buildScopeProvider(MOONPAY, 'aggregator')]),
          },
        },
        async ({ messenger, rootMessenger }) => {
          registerFeatureFlagState(rootMessenger);
          rootMessenger.registerActionHandler(
            'RampsService:getQuotes',
            async () => response,
          );

          const quotes = await callScopedGetQuotes(messenger);

          expect(quotes.success[0]?.provider).toBe(MOONPAY);
        },
      );
    });

    it('widens on restrictToKnownOrNativeProviders alone and selects a provider whose limits fit', async () => {
      const response: QuotesResponse = {
        success: [appBrowserQuote(MOONPAY, 90)],
        sorted: [{ sortBy: 'reliability', ids: [MOONPAY] }],
        error: [],
        customActions: [],
      };

      await withController(
        {
          options: {
            state: scopeState([
              buildScopeProvider(MOONPAY, 'aggregator', fiatLimit(10, 1000)),
            ]),
          },
        },
        async ({ messenger, rootMessenger }) => {
          registerFeatureFlagState(rootMessenger);
          rootMessenger.registerActionHandler(
            'RampsService:getQuotes',
            async () => response,
          );

          // No autoSelectProvider flag: widening relies on the restrict flag,
          // and MoonPay's limits (10-1000) accommodate the $100 amount.
          const quotes = await callScopedGetQuotes(messenger, {
            autoSelectProvider: undefined,
          });

          expect(quotes.success[0]?.provider).toBe(MOONPAY);
        },
      );
    });

    it('skips a provider whose maximum limit is below the amount', async () => {
      const response: QuotesResponse = {
        success: [appBrowserQuote(MOONPAY, 90), appBrowserQuote(REVOLUT, 80)],
        sorted: [{ sortBy: 'reliability', ids: [MOONPAY, REVOLUT] }],
        error: [],
        customActions: [],
      };

      await withController(
        {
          options: {
            state: scopeState([
              buildScopeProvider(MOONPAY, 'aggregator', fiatLimit(10, 50)),
              buildScopeProvider(REVOLUT, 'aggregator'),
            ]),
          },
        },
        async ({ messenger, rootMessenger }) => {
          registerFeatureFlagState(rootMessenger);
          rootMessenger.registerActionHandler(
            'RampsService:getQuotes',
            async () => response,
          );

          const quotes = await callScopedGetQuotes(messenger);

          // MoonPay's max (50) is below the $100 amount, so Revolut wins.
          expect(quotes.success[0]?.provider).toBe(REVOLUT);
        },
      );
    });

    it('does not widen when the flag is enabled but neither autoSelect nor restrict is set', async () => {
      const response: QuotesResponse = {
        success: [
          appBrowserQuote(MOONPAY, 90),
          externalBrowserQuote(COINBASE, 99),
        ],
        sorted: [{ sortBy: 'reliability', ids: [COINBASE, MOONPAY] }],
        error: [],
        customActions: [],
      };

      await withController(
        {
          options: {
            state: scopeState([
              buildScopeProvider(MOONPAY, 'aggregator'),
              buildScopeProvider(COINBASE, 'aggregator'),
            ]),
          },
        },
        async ({ messenger, rootMessenger }) => {
          registerFeatureFlagState(rootMessenger);
          rootMessenger.registerActionHandler(
            'RampsService:getQuotes',
            async () => response,
          );

          // Neither flag and no explicit providers: the plain all-provider path
          // runs and the response is returned unfiltered even when the feature
          // flag is enabled.
          const quotes = await callScopedGetQuotes(messenger, {
            autoSelectProvider: undefined,
            restrictToKnownOrNativeProviders: undefined,
          });

          expect(quotes).toStrictEqual(response);
        },
      );
    });

    it("forwards the service's default redirectUrl on the widened path when the caller omits one", async () => {
      const response: QuotesResponse = {
        success: [appBrowserQuote(MOONPAY, 90)],
        sorted: [{ sortBy: 'reliability', ids: [MOONPAY] }],
        error: [],
        customActions: [],
      };

      await withController(
        {
          options: {
            state: scopeState([buildScopeProvider(MOONPAY, 'aggregator')]),
          },
        },
        async ({ messenger, rootMessenger }) => {
          registerFeatureFlagState(rootMessenger);
          const getDefaultRedirectCallbackUrlSpy =
            spyOnDefaultRedirectCallbackUrl(rootMessenger);
          let forwardedRedirectUrl: string | undefined;
          rootMessenger.registerActionHandler(
            'RampsService:getQuotes',
            async (params: { redirectUrl?: string }) => {
              forwardedRedirectUrl = params.redirectUrl;
              return response;
            },
          );

          await callScopedGetQuotes(messenger);

          // The caller omitted redirectUrl, so the widened path asks the
          // service for the callback URL of its environment and forwards it.
          expect(getDefaultRedirectCallbackUrlSpy).toHaveBeenCalledTimes(1);
          expect(forwardedRedirectUrl).toBe(
            'https://on-ramp-content.uat-api.cx.metamask.io/regions/fake-callback',
          );
        },
      );
    });

    it('rejects the entire getQuotes call when the default-redirect service action is not delegated', async () => {
      const response: QuotesResponse = {
        success: [appBrowserQuote(MOONPAY, 90)],
        sorted: [{ sortBy: 'reliability', ids: [MOONPAY] }],
        error: [],
        customActions: [],
      };

      await withController(
        {
          options: {
            state: scopeState([buildScopeProvider(MOONPAY, 'aggregator')]),
          },
        },
        async ({ messenger, rootMessenger }) => {
          registerFeatureFlagState(rootMessenger);
          // Simulate a host that upgraded without adding the new action to
          // its hand-written messenger delegation list.
          rootMessenger.unregisterActionHandler(
            'RampsService:getDefaultRedirectCallbackUrl',
          );
          rootMessenger.registerActionHandler(
            'RampsService:getQuotes',
            async () => response,
          );

          await expect(callScopedGetQuotes(messenger)).rejects.toThrow(
            /A handler for RampsService:getDefaultRedirectCallbackUrl has not been (registered|delegated)/u,
          );
        },
      );
    });

    it('forwards whichever callback URL the service reports, without rederiving it', async () => {
      const response: QuotesResponse = {
        success: [appBrowserQuote(MOONPAY, 90)],
        sorted: [{ sortBy: 'reliability', ids: [MOONPAY] }],
        error: [],
        customActions: [],
      };

      await withController(
        {
          options: {
            state: scopeState([buildScopeProvider(MOONPAY, 'aggregator')]),
          },
        },
        async ({ messenger, rootMessenger }) => {
          registerFeatureFlagState(rootMessenger);
          spyOnDefaultRedirectCallbackUrl(
            rootMessenger,
            'https://on-ramp-content.api.cx.metamask.io/regions/fake-callback',
          );
          let forwardedRedirectUrl: string | undefined;
          rootMessenger.registerActionHandler(
            'RampsService:getQuotes',
            async (params: { redirectUrl?: string }) => {
              forwardedRedirectUrl = params.redirectUrl;
              return response;
            },
          );

          await callScopedGetQuotes(messenger);

          // A production service reports the production host, and the
          // controller passes it through untouched.
          expect(forwardedRedirectUrl).toBe(
            'https://on-ramp-content.api.cx.metamask.io/regions/fake-callback',
          );
        },
      );
    });

    it('prefers an explicit caller redirectUrl and never asks the service on the widened path', async () => {
      const response: QuotesResponse = {
        success: [appBrowserQuote(MOONPAY, 90)],
        sorted: [{ sortBy: 'reliability', ids: [MOONPAY] }],
        error: [],
        customActions: [],
      };
      const EXPLICIT_REDIRECT = 'https://explicit.example/callback';

      await withController(
        {
          options: {
            state: scopeState([buildScopeProvider(MOONPAY, 'aggregator')]),
          },
        },
        async ({ messenger, rootMessenger }) => {
          registerFeatureFlagState(rootMessenger);
          const getDefaultRedirectCallbackUrlSpy =
            spyOnDefaultRedirectCallbackUrl(rootMessenger);
          let forwardedRedirectUrl: string | undefined;
          rootMessenger.registerActionHandler(
            'RampsService:getQuotes',
            async (params: { redirectUrl?: string }) => {
              forwardedRedirectUrl = params.redirectUrl;
              return response;
            },
          );

          await callScopedGetQuotes(messenger, {
            redirectUrl: EXPLICIT_REDIRECT,
          });

          // An explicit caller redirectUrl always wins, and the controller
          // short-circuits before reaching the service.
          expect(forwardedRedirectUrl).toBe(EXPLICIT_REDIRECT);
          expect(getDefaultRedirectCallbackUrlSpy).not.toHaveBeenCalled();
        },
      );
    });

    it('does not inject the default redirectUrl or ask the service when the flag is disabled', async () => {
      const response: QuotesResponse = {
        success: [appBrowserQuote(NATIVE, 70)],
        sorted: [{ sortBy: 'reliability', ids: [NATIVE] }],
        error: [],
        customActions: [],
      };
      await withController(
        {
          options: {
            state: scopeState([buildScopeProvider(NATIVE, 'native')]),
          },
        },
        async ({ messenger, rootMessenger }) => {
          registerFeatureFlagState(rootMessenger, {
            remoteFeatureFlags: {
              [MONEY_HEADLESS_ALL_PROVIDERS_FLAG_KEY]: false,
            },
          });
          const getDefaultRedirectCallbackUrlSpy =
            spyOnDefaultRedirectCallbackUrl(rootMessenger);
          let forwardedRedirectUrl: string | undefined;
          rootMessenger.registerActionHandler(
            'RampsService:getQuotes',
            async (params: { redirectUrl?: string }) => {
              forwardedRedirectUrl = params.redirectUrl;
              return response;
            },
          );

          await callScopedGetQuotes(messenger);

          // The disabled flag never widens, so nothing is injected and the
          // service is not consulted.
          expect(forwardedRedirectUrl).toBeUndefined();
          expect(getDefaultRedirectCallbackUrlSpy).not.toHaveBeenCalled();
        },
      );
    });

    describe('provider allowlist', () => {
      const customActionQuote = (
        provider: string,
        reliability: number,
      ): Quote => {
        const quote = appBrowserQuote(provider, reliability);
        return {
          ...quote,
          quote: {
            ...quote.quote,
            isCustomAction: true,
          } as unknown as Quote['quote'],
        };
      };

      const fourProviderState = scopeState([
        buildScopeProvider(NATIVE, 'native'),
        buildScopeProvider(MOONPAY, 'aggregator'),
        buildScopeProvider(REVOLUT, 'aggregator'),
        buildScopeProvider(COINBASE, 'aggregator'),
      ]);

      const fourProviderResponse = (): QuotesResponse => ({
        success: [
          appBrowserQuote(MOONPAY, 90),
          appBrowserQuote(REVOLUT, 80),
          externalBrowserQuote(COINBASE, 99),
          appBrowserQuote(NATIVE, 70),
        ],
        sorted: [
          { sortBy: 'reliability', ids: [COINBASE, MOONPAY, REVOLUT, NATIVE] },
        ],
        error: [],
        customActions: [],
      });

      const enabledPayload = (
        payload: Record<string, unknown>,
      ): Partial<RemoteFeatureFlagControllerState> => ({
        remoteFeatureFlags: {
          [MONEY_HEADLESS_ALL_PROVIDERS_FLAG_KEY]: {
            enabled: true,
            featureVersion: '1',
            ...payload,
          } as unknown as Json,
        },
      });

      it('restricts the pick to the top-level providerIds list', async () => {
        await withController(
          { options: { state: fourProviderState } },
          async ({ messenger, rootMessenger }) => {
            registerFeatureFlagState(
              rootMessenger,
              enabledPayload({ providerIds: [MOONPAY, REVOLUT] }),
            );
            rootMessenger.registerActionHandler(
              'RampsService:getQuotes',
              async () => fourProviderResponse(),
            );

            const quotes = await callScopedGetQuotes(messenger);

            // Coinbase is the reliability winner but is not listed, so the
            // best listed candidate wins the pick.
            expect(quotes.success[0]?.provider).toBe(MOONPAY);
          },
        );
      });

      it('forces an external-browser-only pick over a more reliable in-app quote', async () => {
        const response = fourProviderResponse();
        response.sorted = [
          {
            sortBy: 'reliability',
            ids: [MOONPAY, REVOLUT, NATIVE, COINBASE],
          },
        ];

        await withController(
          { options: { state: fourProviderState } },
          async ({ messenger, rootMessenger }) => {
            registerFeatureFlagState(
              rootMessenger,
              enabledPayload({ providerIds: [COINBASE] }),
            );
            rootMessenger.registerActionHandler(
              'RampsService:getQuotes',
              async () => response,
            );

            const quotes = await callScopedGetQuotes(messenger);

            // The QA forcing scenario: only the external-browser provider is
            // listed, so its quote wins even though in-app quotes rank higher.
            expect(quotes.success[0]?.provider).toBe(COINBASE);
            expect(quotes.success[0]?.quote.buyWidget?.browser).toBe(
              'IN_APP_OS_BROWSER',
            );
          },
        );
      });

      it('matches allowlist entries in bare or mixed-case form against prefixed quote ids', async () => {
        await withController(
          { options: { state: fourProviderState } },
          async ({ messenger, rootMessenger }) => {
            registerFeatureFlagState(
              rootMessenger,
              // Quote ids are `/providers/revolut`; the payload lists the
              // bare, mixed-case form.
              enabledPayload({ providerIds: ['ReVoLuT'] }),
            );
            rootMessenger.registerActionHandler(
              'RampsService:getQuotes',
              async () => fourProviderResponse(),
            );

            const quotes = await callScopedGetQuotes(messenger);

            expect(quotes.success[0]?.provider).toBe(REVOLUT);
          },
        );
      });

      it('applies the allowlist to custom-action quotes in success[]', async () => {
        const response = fourProviderResponse();
        response.success = [
          customActionQuote(MOONPAY, 90),
          appBrowserQuote(REVOLUT, 80),
        ];
        response.sorted = [{ sortBy: 'reliability', ids: [MOONPAY, REVOLUT] }];

        await withController(
          { options: { state: fourProviderState } },
          async ({ messenger, rootMessenger }) => {
            registerFeatureFlagState(
              rootMessenger,
              enabledPayload({ providerIds: [REVOLUT] }),
            );
            rootMessenger.registerActionHandler(
              'RampsService:getQuotes',
              async () => response,
            );

            const quotes = await callScopedGetQuotes(messenger);

            // The unlisted custom-action quote is dropped like any other
            // candidate.
            expect(quotes.success[0]?.provider).toBe(REVOLUT);
          },
        );
      });

      it('returns an empty success[] preserving diagnostics when the allowlist eliminates every candidate', async () => {
        const response = fourProviderResponse();
        response.error = [{ provider: NATIVE, error: 'boom' }];

        await withController(
          { options: { state: fourProviderState } },
          async ({ messenger, rootMessenger }) => {
            registerFeatureFlagState(
              rootMessenger,
              enabledPayload({ providerIds: ['/providers/none'] }),
            );
            rootMessenger.registerActionHandler(
              'RampsService:getQuotes',
              async () => response,
            );

            const quotes = await callScopedGetQuotes(messenger);

            expect(quotes.success).toStrictEqual([]);
            expect(quotes.sorted).toStrictEqual(response.sorted);
            expect(quotes.error).toStrictEqual(response.error);
            expect(quotes.customActions).toStrictEqual(response.customActions);
          },
        );
      });

      it('applies no restriction for a malformed providerIds value', async () => {
        await withController(
          { options: { state: fourProviderState } },
          async ({ messenger, rootMessenger }) => {
            registerFeatureFlagState(
              rootMessenger,
              enabledPayload({ providerIds: 'moonpay' }),
            );
            rootMessenger.registerActionHandler(
              'RampsService:getQuotes',
              async () => fourProviderResponse(),
            );

            const quotes = await callScopedGetQuotes(messenger);

            // Malformed list: ignored, so the reliability winner stands.
            expect(quotes.success[0]?.provider).toBe(COINBASE);
          },
        );
      });
    });
  });

  describe('getProviders', () => {
    const mockProviders: Provider[] = [
      {
        id: '/providers/paypal-staging',
        name: 'PayPal (Staging)',
        environmentType: 'STAGING',
        description: 'Test provider description',
        hqAddress: '2211 N 1st St, San Jose, CA 95131',
        links: [
          {
            name: 'Homepage',
            url: 'https://www.paypal.com/us/home',
          },
        ],
        logos: {
          light: '/assets/providers/paypal_light.png',
          dark: '/assets/providers/paypal_dark.png',
          height: 24,
          width: 77,
        },
        limits: {
          fiat: {
            usd: {
              '/payments/debit-credit-card': {
                minAmount: 30,
                maxAmount: 1000,
                feeFixedRate: 1,
                feeDynamicRate: 0.02,
              },
            },
          },
        },
      },
      {
        id: '/providers/ramp-network-staging',
        name: 'Ramp Network (Staging)',
        environmentType: 'STAGING',
        description: 'Another test provider',
        hqAddress: '123 Test St',
        links: [],
        logos: {
          light: '/assets/providers/ramp_light.png',
          dark: '/assets/providers/ramp_dark.png',
          height: 24,
          width: 77,
        },
      },
    ];

    it('fetches providers from the service', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'RampsService:getProviders',
          async (_regionCode: string) => ({
            providers: mockProviders,
            sorted: [{ sortBy: '1', ids: mockProviders.map(({ id }) => id) }],
          }),
        );

        expect(controller.state.providers.data).toStrictEqual([]);

        const result = await rootMessenger.call(
          'RampsController:getProviders',
          'us-ca',
        );

        expect(result.providers).toStrictEqual(mockProviders);
        expect(result.sorted).toStrictEqual([
          { sortBy: '1', ids: mockProviders.map(({ id }) => id) },
        ]);
        expect(controller.state.providers.data).toStrictEqual(mockProviders);
        expect(controller.state.providers).not.toHaveProperty('sorted');
      });
    });

    it('preserves provider limits in controller state', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'RampsService:getProviders',
          async (_regionCode: string) => ({
            providers: mockProviders,
            sorted: [],
          }),
        );

        await rootMessenger.call('RampsController:getProviders', 'us-ca');

        expect(
          controller.state.providers.data[0]?.limits?.fiat?.usd?.[
            '/payments/debit-credit-card'
          ],
        ).toStrictEqual({
          minAmount: 30,
          maxAmount: 1000,
          feeFixedRate: 1,
          feeDynamicRate: 0.02,
        });
      });
    });

    it('stores providers without limits in state (backward compatibility)', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'RampsService:getProviders',
          async (_regionCode: string) => ({
            providers: mockProviders,
            sorted: [],
          }),
        );

        await rootMessenger.call('RampsController:getProviders', 'us-ca');

        expect(controller.state.providers.data[1]?.limits).toBeUndefined();
      });
    });

    it('caches responses for the same region', async () => {
      await withController(async ({ rootMessenger }) => {
        let callCount = 0;
        rootMessenger.registerActionHandler(
          'RampsService:getProviders',
          async (_regionCode: string) => {
            callCount += 1;
            return { providers: mockProviders, sorted: [] };
          },
        );

        await rootMessenger.call('RampsController:getProviders', 'us-ca');
        await rootMessenger.call('RampsController:getProviders', 'us-ca');

        expect(callCount).toBe(1);
      });
    });

    it('normalizes region case and caches with normalized key', async () => {
      await withController(async ({ rootMessenger }) => {
        let callCount = 0;
        rootMessenger.registerActionHandler(
          'RampsService:getProviders',
          async (regionCode: string) => {
            callCount += 1;
            expect(regionCode).toBe('us-ca');
            return { providers: mockProviders, sorted: [] };
          },
        );

        await rootMessenger.call('RampsController:getProviders', 'US-ca');
        await rootMessenger.call('RampsController:getProviders', 'us-ca');

        expect(callCount).toBe(1);
      });
    });

    it('creates separate cache entries for different regions', async () => {
      await withController(async ({ rootMessenger }) => {
        let callCount = 0;
        rootMessenger.registerActionHandler(
          'RampsService:getProviders',
          async (_regionCode: string) => {
            callCount += 1;
            return { providers: mockProviders, sorted: [] };
          },
        );

        await rootMessenger.call('RampsController:getProviders', 'us-ca');
        await rootMessenger.call('RampsController:getProviders', 'fr');

        expect(callCount).toBe(2);
      });
    });

    it('uses userRegion from state when region is not provided', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('fr'),
            },
          },
        },
        async ({ rootMessenger }) => {
          let receivedRegion: string | undefined;
          rootMessenger.registerActionHandler(
            'RampsService:getProviders',
            async (regionCode: string) => {
              receivedRegion = regionCode;
              return { providers: mockProviders, sorted: [] };
            },
          );

          await rootMessenger.call('RampsController:getProviders');

          expect(receivedRegion).toBe('fr');
        },
      );
    });

    it('prefers provided region over userRegion in state', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('fr'),
            },
          },
        },
        async ({ rootMessenger }) => {
          let receivedRegion: string | undefined;
          rootMessenger.registerActionHandler(
            'RampsService:getProviders',
            async (regionCode: string) => {
              receivedRegion = regionCode;
              return { providers: mockProviders, sorted: [] };
            },
          );

          await rootMessenger.call('RampsController:getProviders', 'us-ca');

          expect(receivedRegion).toBe('us-ca');
        },
      );
    });

    it('updates providers when userRegion matches the requested region', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'RampsService:getProviders',
            async (regionCode: string) => {
              expect(regionCode).toBe('us-ca');
              return { providers: mockProviders, sorted: [] };
            },
          );

          expect(controller.state.userRegion?.regionCode).toBe('us-ca');
          expect(controller.state.providers.data).toStrictEqual([]);

          await rootMessenger.call('RampsController:getProviders', 'US-ca');

          expect(controller.state.providers.data).toStrictEqual(mockProviders);
        },
      );
    });

    it('does not update providers when userRegion does not match the requested region', async () => {
      const existingProviders: Provider[] = [
        {
          id: '/providers/existing',
          name: 'Existing Provider',
          environmentType: 'STAGING',
          description: 'Existing',
          hqAddress: '123 Existing St',
          links: [],
          logos: {
            light: '/assets/existing_light.png',
            dark: '/assets/existing_dark.png',
            height: 24,
            width: 77,
          },
        },
      ];

      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              providers: createResourceState(existingProviders, null),
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'RampsService:getProviders',
            async (regionCode: string) => {
              expect(regionCode).toBe('fr');
              return { providers: mockProviders, sorted: [] };
            },
          );

          expect(controller.state.userRegion?.regionCode).toBe('us-ca');
          expect(controller.state.providers.data).toStrictEqual(
            existingProviders,
          );

          await rootMessenger.call('RampsController:getProviders', 'fr');

          expect(controller.state.providers.data).toStrictEqual(
            existingProviders,
          );
        },
      );
    });

    it('passes filter options to the service', async () => {
      await withController(async ({ rootMessenger }) => {
        let receivedOptions:
          | {
              provider?: string | string[];
              crypto?: string | string[];
              payments?: string | string[];
            }
          | undefined;
        rootMessenger.registerActionHandler(
          'RampsService:getProviders',
          async (
            _regionCode: string,
            options?: {
              provider?: string | string[];
              crypto?: string | string[];
              payments?: string | string[];
            },
          ) => {
            receivedOptions = options;
            return { providers: mockProviders, sorted: [] };
          },
        );

        await rootMessenger.call('RampsController:getProviders', 'us-ca', {
          provider: 'paypal',
          crypto: 'ETH',
          payments: 'card',
        });

        expect(receivedOptions).toStrictEqual({
          provider: 'paypal',
          crypto: 'ETH',
          payments: 'card',
        });
      });
    });

    it('throws error when region is not provided and userRegion is not set', async () => {
      await withController(async ({ rootMessenger }) => {
        await expect(
          rootMessenger.call('RampsController:getProviders'),
        ).rejects.toThrow(
          'Region is required. Cannot proceed without valid region information.',
        );
      });
    });

    it('returns providers for region when state has providers (fetches and returns result)', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              providers: createResourceState(mockProviders, null),
            },
          },
        },
        async ({ rootMessenger }) => {
          let serviceCalled = false;
          rootMessenger.registerActionHandler(
            'RampsService:getProviders',
            async () => {
              serviceCalled = true;
              return { providers: mockProviders, sorted: [] };
            },
          );

          const result = await rootMessenger.call(
            'RampsController:getProviders',
            'us-ca',
          );

          expect(serviceCalled).toBe(true);
          expect(result.providers).toStrictEqual(mockProviders);
        },
      );
    });

    it('calls service when getProviders is called with filter options even if state has providers', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              providers: createResourceState(mockProviders, null),
            },
          },
        },
        async ({ rootMessenger }) => {
          let serviceCalled = false;
          rootMessenger.registerActionHandler(
            'RampsService:getProviders',
            async () => {
              serviceCalled = true;
              return { providers: mockProviders, sorted: [] };
            },
          );

          await rootMessenger.call('RampsController:getProviders', 'us-ca', {
            provider: 'moonpay',
          });

          expect(serviceCalled).toBe(true);
        },
      );
    });
  });

  describe('metadata', () => {
    it('includes expected state in debug snapshots', async () => {
      await withController(({ controller }) => {
        expect(
          deriveStateFromMetadata(
            controller.state,
            controller.metadata,
            'includeInDebugSnapshot',
          ),
        ).toMatchInlineSnapshot(`
          {
            "autorampTransactionRecords": {},
            "autoramps": [],
            "countries": {
              "data": [],
              "error": null,
              "isLoading": false,
              "selected": null,
            },
            "moneyAccountWalletRegistrations": [],
            "nativeProviders": {
              "transak": {
                "buyQuote": {
                  "data": null,
                  "error": null,
                  "isLoading": false,
                  "selected": null,
                },
                "isAuthenticated": false,
                "kycRequirement": {
                  "data": null,
                  "error": null,
                  "isLoading": false,
                  "selected": null,
                },
                "userDetails": {
                  "data": null,
                  "error": null,
                  "isLoading": false,
                  "selected": null,
                },
              },
            },
            "orders": [],
            "paymentMethods": {
              "data": [],
              "error": null,
              "isLoading": false,
              "selected": null,
            },
            "providerAutoSelected": false,
            "providers": {
              "data": [],
              "error": null,
              "isLoading": false,
              "selected": null,
            },
            "requests": {},
            "tokens": {
              "data": null,
              "error": null,
              "isLoading": false,
              "selected": null,
            },
            "userRegion": null,
            "userSelectedProviderId": null,
            "vbaAutorampListFetchedAt": null,
            "vbaCustomerAbilities": null,
            "withdrawalAutoramps": [],
            "withdrawalStateFetchedAt": null,
          }
        `);
      });
    });

    it('includes expected state in state logs', async () => {
      await withController(({ controller }) => {
        expect(
          deriveStateFromMetadata(
            controller.state,
            controller.metadata,
            'includeInStateLogs',
          ),
        ).toMatchInlineSnapshot(`
          {
            "autorampTransactionRecords": {},
            "autoramps": [],
            "countries": {
              "data": [],
              "error": null,
              "isLoading": false,
              "selected": null,
            },
            "moneyAccountWalletRegistrations": [],
            "orders": [],
            "paymentMethods": {
              "data": [],
              "error": null,
              "isLoading": false,
              "selected": null,
            },
            "providerAutoSelected": false,
            "providers": {
              "data": [],
              "error": null,
              "isLoading": false,
              "selected": null,
            },
            "tokens": {
              "data": null,
              "error": null,
              "isLoading": false,
              "selected": null,
            },
            "userRegion": null,
            "userSelectedProviderId": null,
            "vbaCustomerAbilities": null,
            "withdrawalAutoramps": [],
          }
        `);
      });
    });

    it('persists expected state', async () => {
      await withController(({ controller }) => {
        expect(
          deriveStateFromMetadata(
            controller.state,
            controller.metadata,
            'persist',
          ),
        ).toMatchInlineSnapshot(`
          {
            "autorampTransactionRecords": {},
            "autoramps": [],
            "moneyAccountWalletRegistrations": [],
            "orders": [],
            "providerAutoSelected": false,
            "userRegion": null,
            "vbaAutorampListFetchedAt": null,
          }
        `);
      });
    });

    it('exposes expected state to UI', async () => {
      await withController(({ controller }) => {
        expect(
          deriveStateFromMetadata(
            controller.state,
            controller.metadata,
            'usedInUi',
          ),
        ).toMatchInlineSnapshot(`
          {
            "autoramps": [],
            "countries": {
              "data": [],
              "error": null,
              "isLoading": false,
              "selected": null,
            },
            "moneyAccountWalletRegistrations": [],
            "nativeProviders": {
              "transak": {
                "buyQuote": {
                  "data": null,
                  "error": null,
                  "isLoading": false,
                  "selected": null,
                },
                "isAuthenticated": false,
                "kycRequirement": {
                  "data": null,
                  "error": null,
                  "isLoading": false,
                  "selected": null,
                },
                "userDetails": {
                  "data": null,
                  "error": null,
                  "isLoading": false,
                  "selected": null,
                },
              },
            },
            "orders": [],
            "paymentMethods": {
              "data": [],
              "error": null,
              "isLoading": false,
              "selected": null,
            },
            "providerAutoSelected": false,
            "providers": {
              "data": [],
              "error": null,
              "isLoading": false,
              "selected": null,
            },
            "requests": {},
            "tokens": {
              "data": null,
              "error": null,
              "isLoading": false,
              "selected": null,
            },
            "userRegion": null,
            "userSelectedProviderId": null,
            "vbaAutorampListFetchedAt": null,
            "vbaCustomerAbilities": null,
            "withdrawalAccounts": [],
            "withdrawalAutoramps": [],
            "withdrawalLimit": null,
            "withdrawalStateFetchedAt": null,
          }
        `);
      });
    });
  });

  describe('executeRequest', () => {
    it('returns cached data when available and not expired', async () => {
      await withController(async ({ rootMessenger }) => {
        let callCount = 0;
        const fetcher = async (): Promise<string> => {
          callCount += 1;
          return 'cached-result';
        };

        await rootMessenger.call(
          'RampsController:executeRequest',
          'cache-test-key',
          fetcher,
        );
        expect(callCount).toBe(1);

        const result = await rootMessenger.call(
          'RampsController:executeRequest',
          'cache-test-key',
          fetcher,
        );
        expect(callCount).toBe(1);
        expect(result).toBe('cached-result');
      });
    });

    it('deduplicates concurrent requests with the same cache key', async () => {
      await withController(async ({ rootMessenger }) => {
        let callCount = 0;
        const fetcher = async (): Promise<string> => {
          callCount += 1;
          await new Promise((resolve) => setTimeout(resolve, 10));
          return 'result';
        };

        const [result1, result2] = await Promise.all([
          rootMessenger.call(
            'RampsController:executeRequest',
            'test-key',
            fetcher,
          ),
          rootMessenger.call(
            'RampsController:executeRequest',
            'test-key',
            fetcher,
          ),
        ]);

        expect(callCount).toBe(1);
        expect(result1).toBe('result');
        expect(result2).toBe('result');
      });
    });

    it('stores error state when request fails', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const fetcher = async (): Promise<string> => {
          throw new Error('Test error');
        };

        await expect(
          rootMessenger.call(
            'RampsController:executeRequest',
            'error-key',
            fetcher,
          ),
        ).rejects.toThrow('Test error');

        const requestState = controller.state.requests['error-key'];
        expect(requestState?.status).toBe(RequestStatus.ERROR);
        expect(requestState?.error).toBe('Test error');
      });
    });

    it('tags circuit breaker errors with a localized error key', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const error = new BrokenCircuitError();
        const fetcher = async (): Promise<string> => {
          throw error;
        };

        await expect(
          rootMessenger.call(
            'RampsController:executeRequest',
            'error-key-broken-circuit',
            fetcher,
          ),
        ).rejects.toMatchObject({
          errorKey: RAMPS_ERROR_CODES.CIRCUIT_BREAKER_OPEN,
          message: circuitBreakerOpenErrorMessage,
        });

        const requestState =
          controller.state.requests['error-key-broken-circuit'];
        expect(requestState?.status).toBe(RequestStatus.ERROR);
        expect(requestState?.error).toBe(circuitBreakerOpenErrorMessage);
        expect(requestState?.errorKey).toBe(
          RAMPS_ERROR_CODES.CIRCUIT_BREAKER_OPEN,
        );
        expect(error.message).toBe(circuitBreakerOpenErrorMessage);
        expect((error as Error & { errorKey?: string }).errorKey).toBe(
          RAMPS_ERROR_CODES.CIRCUIT_BREAKER_OPEN,
        );
      });
    });

    it('falls back to message matching for circuit breaker-shaped errors', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const error = new Error(circuitBreakerOpenErrorMessage);
        const fetcher = async (): Promise<string> => {
          throw error;
        };

        await expect(
          rootMessenger.call(
            'RampsController:executeRequest',
            'error-key-circuit-breaker',
            fetcher,
          ),
        ).rejects.toMatchObject({
          errorKey: RAMPS_ERROR_CODES.CIRCUIT_BREAKER_OPEN,
          message: circuitBreakerOpenErrorMessage,
        });

        const requestState =
          controller.state.requests['error-key-circuit-breaker'];
        expect(requestState?.status).toBe(RequestStatus.ERROR);
        expect(requestState?.error).toBe(circuitBreakerOpenErrorMessage);
        expect(requestState?.errorKey).toBe(
          RAMPS_ERROR_CODES.CIRCUIT_BREAKER_OPEN,
        );
        expect(error.message).toBe(circuitBreakerOpenErrorMessage);
        expect((error as Error & { errorKey?: string }).errorKey).toBe(
          RAMPS_ERROR_CODES.CIRCUIT_BREAKER_OPEN,
        );
      });
    });

    it('wraps string circuit breaker errors with a localized error key', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const fetcher = async (): Promise<string> => {
          // eslint-disable-next-line @typescript-eslint/only-throw-error
          throw circuitBreakerOpenErrorMessage;
        };

        await expect(
          rootMessenger.call(
            'RampsController:executeRequest',
            'error-key-circuit-breaker-string',
            fetcher,
          ),
        ).rejects.toMatchObject({
          errorKey: RAMPS_ERROR_CODES.CIRCUIT_BREAKER_OPEN,
          message: circuitBreakerOpenErrorMessage,
        });

        const requestState =
          controller.state.requests['error-key-circuit-breaker-string'];
        expect(requestState?.status).toBe(RequestStatus.ERROR);
        expect(requestState?.error).toBe(circuitBreakerOpenErrorMessage);
        expect(requestState?.errorKey).toBe(
          RAMPS_ERROR_CODES.CIRCUIT_BREAKER_OPEN,
        );
      });
    });

    it('wraps object circuit breaker errors with a localized error key', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const fetcher = async (): Promise<string> => {
          // eslint-disable-next-line @typescript-eslint/only-throw-error
          throw { message: circuitBreakerOpenErrorMessage };
        };

        await expect(
          rootMessenger.call(
            'RampsController:executeRequest',
            'error-key-circuit-breaker-object',
            fetcher,
          ),
        ).rejects.toMatchObject({
          errorKey: RAMPS_ERROR_CODES.CIRCUIT_BREAKER_OPEN,
          message: circuitBreakerOpenErrorMessage,
        });

        const requestState =
          controller.state.requests['error-key-circuit-breaker-object'];
        expect(requestState?.status).toBe(RequestStatus.ERROR);
        expect(requestState?.error).toBe(circuitBreakerOpenErrorMessage);
        expect(requestState?.errorKey).toBe(
          RAMPS_ERROR_CODES.CIRCUIT_BREAKER_OPEN,
        );
      });
    });

    it('stores fallback error message when error has no message', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const fetcher = async (): Promise<string> => {
          const error = new Error();
          Object.defineProperty(error, 'message', { value: undefined });
          throw error;
        };

        await expect(
          rootMessenger.call(
            'RampsController:executeRequest',
            'error-key-no-message',
            fetcher,
          ),
        ).rejects.toThrow(Error);

        const requestState = controller.state.requests['error-key-no-message'];
        expect(requestState?.status).toBe(RequestStatus.ERROR);
        expect(requestState?.error).toBe('Unknown error');
      });
    });

    it('evaluates isResultCurrent on resource request errors', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const isResultCurrent = vi.fn(() => true);
        const fetcher = async (): Promise<string> => {
          throw new Error('network failed');
        };

        await expect(
          rootMessenger.call(
            'RampsController:executeRequest',
            'error-key-resource',
            fetcher,
            { resourceType: 'providers', isResultCurrent },
          ),
        ).rejects.toThrow('network failed');

        expect(isResultCurrent).toHaveBeenCalledTimes(1);
        expect(controller.state.providers.error).toBe('network failed');
      });
    });

    it('stores resource error keys for localized request failures', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const fetcher = async (): Promise<string> => {
          throw new Error(circuitBreakerOpenErrorMessage);
        };

        await expect(
          rootMessenger.call(
            'RampsController:executeRequest',
            'providers-circuit-breaker-key',
            fetcher,
            { resourceType: 'providers' },
          ),
        ).rejects.toMatchObject({
          errorKey: RAMPS_ERROR_CODES.CIRCUIT_BREAKER_OPEN,
          message: circuitBreakerOpenErrorMessage,
        });

        expect(controller.state.providers.error).toBe(
          circuitBreakerOpenErrorMessage,
        );
        expect(controller.state.providers.errorKey).toBe(
          RAMPS_ERROR_CODES.CIRCUIT_BREAKER_OPEN,
        );
      });
    });

    it('clears resource error keys after a successful retry', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        await expect(
          rootMessenger.call(
            'RampsController:executeRequest',
            'providers-circuit-breaker-key',
            async () => {
              throw new Error(circuitBreakerOpenErrorMessage);
            },
            { resourceType: 'providers' },
          ),
        ).rejects.toMatchObject({
          errorKey: RAMPS_ERROR_CODES.CIRCUIT_BREAKER_OPEN,
        });

        expect(controller.state.providers.errorKey).toBe(
          RAMPS_ERROR_CODES.CIRCUIT_BREAKER_OPEN,
        );

        const result = await rootMessenger.call(
          'RampsController:executeRequest',
          'providers-circuit-breaker-key-success',
          async () => 'ok',
          { resourceType: 'providers' },
        );

        expect(result).toBe('ok');
        expect(controller.state.providers.error).toBeNull();
        expect(controller.state.providers.errorKey).toBeNull();
      });
    });

    it('sets loading state while request is in progress', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        let resolvePromise: (value: string) => void;
        const fetcher = async (): Promise<string> => {
          return new Promise<string>((resolve) => {
            resolvePromise = resolve;
          });
        };

        const requestPromise = rootMessenger.call(
          'RampsController:executeRequest',
          'loading-key',
          fetcher,
        );

        expect(controller.state.requests['loading-key']?.status).toBe(
          RequestStatus.LOADING,
        );

        // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
        resolvePromise!('done');
        await requestPromise;

        expect(controller.state.requests['loading-key']?.status).toBe(
          RequestStatus.SUCCESS,
        );
      });
    });

    it('keeps resource isLoading true until last concurrent request (different cache keys) finishes', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        let resolveFirst: (value: string) => void;
        let resolveSecond: (value: string) => void;
        const fetcherA = async (): Promise<string> => {
          return new Promise<string>((resolve) => {
            resolveFirst = resolve;
          });
        };
        const fetcherB = async (): Promise<string> => {
          return new Promise<string>((resolve) => {
            resolveSecond = resolve;
          });
        };

        const promiseA = rootMessenger.call(
          'RampsController:executeRequest',
          'providers-key-a',
          fetcherA,
          { resourceType: 'providers' },
        );
        const promiseB = rootMessenger.call(
          'RampsController:executeRequest',
          'providers-key-b',
          fetcherB,
          { resourceType: 'providers' },
        );

        expect(controller.state.providers.isLoading).toBe(true);

        // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
        resolveFirst!('result-a');
        await promiseA;

        expect(controller.state.providers.isLoading).toBe(true);

        // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
        resolveSecond!('result-b');
        await promiseB;

        expect(controller.state.providers.isLoading).toBe(false);
      });
    });

    it('keeps loading true when stale request finishes after region reset and a new request starts', async () => {
      await withController(
        {
          options: {
            state: {
              countries: createResourceState(createMockCountries()),
              userRegion: createMockUserRegion('us-ca'),
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          let resolveFirst: (value: string) => void = () => undefined;
          let resolveSecond: (value: string) => void = () => undefined;
          const firstFetcher = async (): Promise<string> =>
            new Promise<string>((resolve) => {
              resolveFirst = resolve;
            });
          const secondFetcher = async (): Promise<string> =>
            new Promise<string>((resolve) => {
              resolveSecond = resolve;
            });

          const firstRequest = rootMessenger.call(
            'RampsController:executeRequest',
            'providers-key-before-region-change',
            firstFetcher,
            { resourceType: 'providers' },
          );
          expect(controller.state.providers.isLoading).toBe(true);

          await rootMessenger.call('RampsController:setUserRegion', 'FR');

          const secondRequest = rootMessenger.call(
            'RampsController:executeRequest',
            'providers-key-after-region-change',
            secondFetcher,
            { resourceType: 'providers' },
          );
          expect(controller.state.providers.isLoading).toBe(true);

          resolveFirst('first-result');
          await firstRequest;
          expect(controller.state.providers.isLoading).toBe(true);

          resolveSecond('second-result');
          await secondRequest;
          expect(controller.state.providers.isLoading).toBe(false);
        },
      );
    });

    it('clears resource loading when ref-count hits zero even if map was cleared (defensive)', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        let resolveFetcher: (value: string) => void;
        const fetcher = async (): Promise<string> => {
          return new Promise<string>((resolve) => {
            resolveFetcher = resolve;
          });
        };

        const promise = rootMessenger.call(
          'RampsController:executeRequest',
          'providers-defensive-key',
          fetcher,
          { resourceType: 'providers' },
        );

        expect(controller.state.providers.isLoading).toBe(true);

        controller.clearPendingResourceCountForTest();

        // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
        resolveFetcher!('result');
        await promise;

        expect(controller.state.providers.isLoading).toBe(false);
      });
    });
  });

  describe('abortRequest', () => {
    it('aborts a pending request', async () => {
      await withController(async ({ rootMessenger }) => {
        let wasAborted = false;
        const fetcher = async (signal: AbortSignal): Promise<string> => {
          return new Promise<string>((_resolve, reject) => {
            signal.addEventListener('abort', () => {
              wasAborted = true;
              reject(new Error('Aborted'));
            });
          });
        };

        const requestPromise = rootMessenger.call(
          'RampsController:executeRequest',
          'abort-key',
          fetcher,
        );
        const didAbort = rootMessenger.call(
          'RampsController:abortRequest',
          'abort-key',
        );

        expect(didAbort).toBe(true);
        await expect(requestPromise).rejects.toThrow('Aborted');
        expect(wasAborted).toBe(true);
      });
    });

    it('returns false if no pending request exists', async () => {
      await withController(({ rootMessenger }) => {
        const didAbort = rootMessenger.call(
          'RampsController:abortRequest',
          'non-existent-key',
        );
        expect(didAbort).toBe(false);
      });
    });

    it('clears LOADING state from requests cache when aborted', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const fetcher = async (signal: AbortSignal): Promise<string> => {
          return new Promise<string>((_resolve, reject) => {
            signal.addEventListener('abort', () => {
              reject(new Error('Aborted'));
            });
          });
        };

        const requestPromise = rootMessenger.call(
          'RampsController:executeRequest',
          'abort-key',
          fetcher,
        );

        expect(controller.state.requests['abort-key']?.status).toBe(
          RequestStatus.LOADING,
        );

        rootMessenger.call('RampsController:abortRequest', 'abort-key');

        expect(controller.state.requests['abort-key']).toBeUndefined();

        await expect(requestPromise).rejects.toThrow('Aborted');
      });
    });

    it('throws if fetch completes after abort signal is triggered', async () => {
      await withController(async ({ rootMessenger }) => {
        const fetcher = async (signal: AbortSignal): Promise<string> => {
          // Simulate: abort is called, but fetcher still returns successfully
          signal.dispatchEvent(new Event('abort'));
          Object.defineProperty(signal, 'aborted', { value: true });
          return 'completed-after-abort';
        };

        const requestPromise = rootMessenger.call(
          'RampsController:executeRequest',
          'abort-after-success-key',
          fetcher,
        );

        await expect(requestPromise).rejects.toThrow('Request was aborted');
      });
    });

    it('does not delete newer pending request when aborted request settles', async () => {
      await withController(async ({ rootMessenger }) => {
        let requestASettled = false;
        let requestBCallCount = 0;

        // Request A: will be aborted but takes time to settle
        const fetcherA = async (signal: AbortSignal): Promise<string> => {
          return new Promise<string>((_resolve, reject) => {
            signal.addEventListener('abort', () => {
              // Simulate async cleanup delay before rejecting
              setTimeout(() => {
                requestASettled = true;
                reject(new Error('Request A aborted'));
              }, 50);
            });
          });
        };

        // Request B: normal request that should deduplicate correctly
        const fetcherB = async (): Promise<string> => {
          requestBCallCount += 1;
          await new Promise((resolve) => setTimeout(resolve, 10));
          return 'result-b';
        };

        // Start request A
        const promiseA = rootMessenger.call(
          'RampsController:executeRequest',
          'race-key',
          fetcherA,
        );

        // Abort request A (removes from pendingRequests, triggers abort)
        rootMessenger.call('RampsController:abortRequest', 'race-key');

        // Start request B with the same key before request A settles
        expect(requestASettled).toBe(false);
        const promiseB = rootMessenger.call(
          'RampsController:executeRequest',
          'race-key',
          fetcherB,
        );

        // Start request C with same key - should deduplicate with B
        const promiseC = rootMessenger.call(
          'RampsController:executeRequest',
          'race-key',
          fetcherB,
        );

        // Wait for request A to finish settling (its finally block runs)
        await expect(promiseA).rejects.toThrow('Request A aborted');
        expect(requestASettled).toBe(true);

        // Requests B and C should still work correctly (deduplication intact)
        const [resultB, resultC] = await Promise.all([promiseB, promiseC]);

        expect(resultB).toBe('result-b');
        expect(resultC).toBe('result-b');
        expect(requestBCallCount).toBe(1);
      });
    });
  });

  describe('cache eviction', () => {
    it('evicts oldest entries when cache exceeds max size', async () => {
      await withController(
        { options: { requestCacheMaxSize: 3 } },
        async ({ controller, rootMessenger }) => {
          await rootMessenger.call(
            'RampsController:executeRequest',
            'key1',
            async () => 'data1',
          );
          await new Promise((resolve) => setTimeout(resolve, 20));
          await rootMessenger.call(
            'RampsController:executeRequest',
            'key2',
            async () => 'data2',
          );
          await new Promise((resolve) => setTimeout(resolve, 20));
          await rootMessenger.call(
            'RampsController:executeRequest',
            'key3',
            async () => 'data3',
          );
          await new Promise((resolve) => setTimeout(resolve, 20));
          await rootMessenger.call(
            'RampsController:executeRequest',
            'key4',
            async () => 'data4',
          );

          const keys = Object.keys(controller.state.requests);
          expect(keys).toHaveLength(3);
          expect(keys).not.toContain('key1');
          expect(keys).toContain('key2');
          expect(keys).toContain('key3');
          expect(keys).toContain('key4');
        },
      );
    });

    it('handles entries with missing timestamps during eviction', async () => {
      await withController(
        { options: { requestCacheMaxSize: 2 } },
        async ({ controller, rootMessenger }) => {
          // Manually inject cache entries with missing timestamps
          // This shouldn't happen in normal usage but tests the defensive fallback
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (controller as any).update((state: any) => {
            state.requests['no-timestamp-1'] = {
              status: RequestStatus.SUCCESS,
              data: 'old-data-1',
              error: null,
            };
            state.requests['no-timestamp-2'] = {
              status: RequestStatus.SUCCESS,
              data: 'old-data-2',
              error: null,
            };
            state.requests['with-timestamp'] = {
              status: RequestStatus.SUCCESS,
              data: 'newer-data',
              error: null,
              timestamp: Date.now(),
              lastFetchedAt: Date.now(),
            };
          });

          // Adding a fourth entry should trigger eviction of 2 entries
          await rootMessenger.call(
            'RampsController:executeRequest',
            'key4',
            async () => 'data4',
          );

          const keys = Object.keys(controller.state.requests);
          expect(keys).toHaveLength(2);
          // Entries without timestamps should be evicted first (treated as timestamp 0)
          expect(keys).not.toContain('no-timestamp-1');
          expect(keys).not.toContain('no-timestamp-2');
          expect(keys).toContain('with-timestamp');
          expect(keys).toContain('key4');
        },
      );
    });

    it('evicts expired entries based on TTL regardless of cache size', async () => {
      const shortTTL = 100;
      await withController(
        { options: { requestCacheTTL: shortTTL, requestCacheMaxSize: 100 } },
        async ({ controller, rootMessenger }) => {
          await rootMessenger.call(
            'RampsController:executeRequest',
            'key1',
            async () => 'data1',
          );
          await rootMessenger.call(
            'RampsController:executeRequest',
            'key2',
            async () => 'data2',
          );

          const keysBeforeExpiry = Object.keys(controller.state.requests);
          expect(keysBeforeExpiry).toContain('key1');
          expect(keysBeforeExpiry).toContain('key2');

          await new Promise((resolve) => setTimeout(resolve, shortTTL + 50));

          await rootMessenger.call(
            'RampsController:executeRequest',
            'key3',
            async () => 'data3',
          );

          const keysAfterExpiry = Object.keys(controller.state.requests);
          expect(keysAfterExpiry).not.toContain('key1');
          expect(keysAfterExpiry).not.toContain('key2');
          expect(keysAfterExpiry).toContain('key3');
        },
      );
    });

    it('does not evict non-expired entries during TTL-based eviction', async () => {
      const longTTL = 1000;
      await withController(
        { options: { requestCacheTTL: longTTL, requestCacheMaxSize: 100 } },
        async ({ controller, rootMessenger }) => {
          await rootMessenger.call(
            'RampsController:executeRequest',
            'key1',
            async () => 'data1',
          );
          await rootMessenger.call(
            'RampsController:executeRequest',
            'key2',
            async () => 'data2',
          );

          await new Promise((resolve) => setTimeout(resolve, 50));

          await rootMessenger.call(
            'RampsController:executeRequest',
            'key3',
            async () => 'data3',
          );

          const keys = Object.keys(controller.state.requests);
          expect(keys).toContain('key1');
          expect(keys).toContain('key2');
          expect(keys).toContain('key3');
        },
      );
    });
  });

  describe('getRequestState', () => {
    it('returns the cached request state', async () => {
      await withController(async ({ rootMessenger }) => {
        await rootMessenger.call(
          'RampsController:executeRequest',
          'state-key',
          async () => 'data',
        );

        const state = rootMessenger.call(
          'RampsController:getRequestState',
          'state-key',
        );
        expect(state?.status).toBe(RequestStatus.SUCCESS);
        expect(state?.data).toBe('data');
      });
    });

    it('returns undefined for non-existent cache key', async () => {
      await withController(({ rootMessenger }) => {
        const state = rootMessenger.call(
          'RampsController:getRequestState',
          'non-existent',
        );
        expect(state).toBeUndefined();
      });
    });
  });

  describe('getCountries', () => {
    const mockCountries: Country[] = [
      {
        isoCode: 'US',
        flag: '🇺🇸',
        name: 'United States of America',
        phone: {
          prefix: '+1',
          placeholder: '(555) 123-4567',
          template: '(XXX) XXX-XXXX',
        },
        currency: 'USD',
        supported: { buy: true, sell: true },
        recommended: true,
      },
      {
        isoCode: 'AT',
        flag: '🇦🇹',
        name: 'Austria',
        phone: {
          prefix: '+43',
          placeholder: '660 1234567',
          template: 'XXX XXXXXXX',
        },
        currency: 'EUR',
        supported: { buy: true, sell: false },
      },
    ];

    it('fetches countries from the service and saves to state', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'RampsService:getCountries',
          async () => mockCountries,
        );

        expect(controller.state.countries.data).toStrictEqual([]);

        const countries = await rootMessenger.call(
          'RampsController:getCountries',
        );

        expect(countries).toMatchInlineSnapshot(`
          [
            {
              "currency": "USD",
              "flag": "🇺🇸",
              "isoCode": "US",
              "name": "United States of America",
              "phone": {
                "placeholder": "(555) 123-4567",
                "prefix": "+1",
                "template": "(XXX) XXX-XXXX",
              },
              "recommended": true,
              "supported": {
                "buy": true,
                "sell": true,
              },
            },
            {
              "currency": "EUR",
              "flag": "🇦🇹",
              "isoCode": "AT",
              "name": "Austria",
              "phone": {
                "placeholder": "660 1234567",
                "prefix": "+43",
                "template": "XXX XXXXXXX",
              },
              "supported": {
                "buy": true,
                "sell": false,
              },
            },
          ]
        `);
        expect(controller.state.countries.data).toStrictEqual(mockCountries);
      });
    });

    it('stores empty array when getCountries returns non-array (defensive)', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'RampsService:getCountries',
          async () => 'not an array' as unknown as Country[],
        );

        const countries = await rootMessenger.call(
          'RampsController:getCountries',
        );

        expect(countries).toBe('not an array');
        expect(controller.state.countries.data).toStrictEqual([]);
      });
    });

    it('re-syncs userRegion preset amounts after getCountries', async () => {
      const staleCountries: Country[] = [
        {
          isoCode: 'CR',
          id: '/regions/cr',
          flag: '🇨🇷',
          name: 'Costa Rica',
          phone: {
            prefix: '+506',
            placeholder: '8312 3456',
            template: 'XXXX XXXX',
          },
          currency: 'CRC',
          supported: { buy: true, sell: true },
          defaultAmount: 100,
          quickAmounts: [20, 50, 100],
        },
      ];
      const freshCountries: Country[] = [
        {
          ...staleCountries[0],
          defaultAmount: 25000,
          quickAmounts: [10000, 25000, 50000],
        },
      ];

      await withController(
        {
          options: {
            state: {
              userRegion: {
                country: staleCountries[0],
                state: null,
                regionCode: 'cr',
              },
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'RampsService:getCountries',
            async () => freshCountries,
          );

          await rootMessenger.call('RampsController:getCountries');

          expect(controller.state.userRegion?.country.defaultAmount).toBe(
            25000,
          );
          expect(
            controller.state.userRegion?.country.quickAmounts,
          ).toStrictEqual([10000, 25000, 50000]);
        },
      );
    });

    it('leaves userRegion unchanged when the refreshed catalog is empty', async () => {
      const userRegionCountry: Country = {
        isoCode: 'CR',
        id: '/regions/cr',
        flag: '🇨🇷',
        name: 'Costa Rica',
        phone: {
          prefix: '+506',
          placeholder: '8312 3456',
          template: 'XXXX XXXX',
        },
        currency: 'CRC',
        supported: { buy: true, sell: true },
        defaultAmount: 100,
        quickAmounts: [20, 50, 100],
      };

      await withController(
        {
          options: {
            state: {
              userRegion: {
                country: userRegionCountry,
                state: null,
                regionCode: 'cr',
              },
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'RampsService:getCountries',
            async () => [],
          );

          await rootMessenger.call('RampsController:getCountries');

          expect(controller.state.countries.data).toStrictEqual([]);
          expect(controller.state.userRegion?.country.defaultAmount).toBe(100);
        },
      );
    });

    it('leaves userRegion unchanged when its region is absent from the refreshed catalog', async () => {
      const userRegionCountry: Country = {
        isoCode: 'CR',
        id: '/regions/cr',
        flag: '🇨🇷',
        name: 'Costa Rica',
        phone: {
          prefix: '+506',
          placeholder: '8312 3456',
          template: 'XXXX XXXX',
        },
        currency: 'CRC',
        supported: { buy: true, sell: true },
        defaultAmount: 100,
        quickAmounts: [20, 50, 100],
      };
      const otherCountries: Country[] = [
        {
          isoCode: 'US',
          id: '/regions/us',
          flag: '🇺🇸',
          name: 'United States',
          phone: {
            prefix: '+1',
            placeholder: '201 555 0123',
            template: 'XXX XXX XXXX',
          },
          currency: 'USD',
          supported: { buy: true, sell: true },
          defaultAmount: 100,
          quickAmounts: [100, 300, 1000],
        },
      ];

      await withController(
        {
          options: {
            state: {
              userRegion: {
                country: userRegionCountry,
                state: null,
                regionCode: 'cr',
              },
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'RampsService:getCountries',
            async () => otherCountries,
          );

          await rootMessenger.call('RampsController:getCountries');

          expect(controller.state.countries.data).toStrictEqual(otherCountries);
          expect(controller.state.userRegion?.country.isoCode).toBe('CR');
          expect(controller.state.userRegion?.country.defaultAmount).toBe(100);
        },
      );
    });

    it('throws when updating resource field and resource is null', async () => {
      const stateWithNullCountries = {
        ...getDefaultRampsControllerState(),
        countries: null,
      } as unknown as RampsControllerState;

      await withController(
        {
          options: {
            state: stateWithNullCountries,
          },
        },
        async ({ rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'RampsService:getCountries',
            async () => mockCountries,
          );
          await expect(
            rootMessenger.call('RampsController:getCountries'),
          ).rejects.toThrow(/Cannot set propert(y|ies) of null/u);
        },
      );
    });
  });

  describe('init', () => {
    it('initializes controller by fetching countries and geolocation', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'RampsService:getGeolocation',
          async () => 'US-ca',
        );
        rootMessenger.registerActionHandler(
          'RampsService:getCountries',
          async () => createMockCountries(),
        );

        await rootMessenger.call('RampsController:init');

        expect(controller.state.countries.data).toStrictEqual(
          createMockCountries(),
        );
        expect(controller.state.userRegion?.regionCode).toBe('us-ca');
      });
    });

    it('uses existing userRegion if already set', async () => {
      const existingRegion = createMockUserRegion('us-ca');
      await withController(
        {
          options: {
            state: {
              userRegion: existingRegion,
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'RampsService:getCountries',
            async () => createMockCountries(),
          );

          await rootMessenger.call('RampsController:init');

          expect(controller.state.countries.data).toStrictEqual(
            createMockCountries(),
          );
          expect(controller.state.userRegion?.regionCode).toBe('us-ca');
        },
      );
    });

    it('does not fetch tokens or providers when init() is called (client owns fetching)', async () => {
      const getTokensSpy = vi.fn(async () => ({
        topTokens: [],
        allTokens: [],
      }));
      const getProvidersSpy = vi.fn(async () => ({ providers: [] }));

      await withController(
        {
          options: {
            state: {
              countries: createResourceState(createMockCountries()),
              userRegion: createMockUserRegion('us-ca'),
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'RampsService:getCountries',
            async () => createMockCountries(),
          );
          rootMessenger.registerActionHandler(
            'RampsService:getTokens',
            getTokensSpy,
          );
          rootMessenger.registerActionHandler(
            'RampsService:getProviders',
            getProvidersSpy,
          );

          await rootMessenger.call('RampsController:init');

          expect(controller.state.userRegion?.regionCode).toBe('us-ca');
          // Tokens and providers are fetched by the client (RampsBootstrap), not the controller
          expect(getTokensSpy).not.toHaveBeenCalled();
          expect(getProvidersSpy).not.toHaveBeenCalled();
        },
      );
    });

    it('throws error when geolocation fetch fails', async () => {
      await withController(async ({ rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'RampsService:getCountries',
          async () => createMockCountries(),
        );
        rootMessenger.registerActionHandler(
          'RampsService:getGeolocation',
          async () => null as unknown as string,
        );

        await expect(
          rootMessenger.call('RampsController:init'),
        ).rejects.toThrow(
          'Failed to fetch geolocation. Cannot initialize controller without valid region information.',
        );
      });
    });

    it('handles countries fetch failure', async () => {
      await withController(async ({ rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'RampsService:getCountries',
          async () => {
            throw new Error('Countries fetch error');
          },
        );

        await expect(
          rootMessenger.call('RampsController:init'),
        ).rejects.toThrow('Countries fetch error');
      });
    });

    it('rejects when init fails with error that has no message', async () => {
      await withController(async ({ rootMessenger }) => {
        const errorWithoutMessage = Object.assign(new Error(), {
          code: 'ERR_NO_MESSAGE',
          message: undefined,
        }) as Error & { code: string };

        rootMessenger.registerActionHandler(
          'RampsService:getCountries',
          async () => {
            throw errorWithoutMessage;
          },
        );

        await expect(
          rootMessenger.call('RampsController:init'),
        ).rejects.toMatchObject({
          code: 'ERR_NO_MESSAGE',
        });
      });
    });

    it('does not double-fetch when init() called twice concurrently', async () => {
      await withController(async ({ rootMessenger }) => {
        let getCountriesCallCount = 0;
        rootMessenger.registerActionHandler(
          'RampsService:getGeolocation',
          async () => 'us-ca',
        );
        rootMessenger.registerActionHandler(
          'RampsService:getCountries',
          async () => {
            getCountriesCallCount += 1;
            return createMockCountries();
          },
        );
        rootMessenger.registerActionHandler(
          'RampsService:getTokens',
          async () => ({ topTokens: [], allTokens: [] }),
        );
        rootMessenger.registerActionHandler(
          'RampsService:getProviders',
          async () => ({ providers: [] }),
        );

        await Promise.all([
          rootMessenger.call('RampsController:init'),
          rootMessenger.call('RampsController:init'),
        ]);
        expect(getCountriesCallCount).toBe(1);
      });
    });

    it('returns immediately on second init() after first completes', async () => {
      await withController(async ({ rootMessenger }) => {
        let getCountriesCallCount = 0;
        rootMessenger.registerActionHandler(
          'RampsService:getGeolocation',
          async () => 'us-ca',
        );
        rootMessenger.registerActionHandler(
          'RampsService:getCountries',
          async () => {
            getCountriesCallCount += 1;
            return createMockCountries();
          },
        );
        rootMessenger.registerActionHandler(
          'RampsService:getTokens',
          async () => ({ topTokens: [], allTokens: [] }),
        );
        rootMessenger.registerActionHandler(
          'RampsService:getProviders',
          async () => ({ providers: [] }),
        );

        await rootMessenger.call('RampsController:init');
        await rootMessenger.call('RampsController:init');
        expect(getCountriesCallCount).toBe(1);
      });
    });

    it('refetches countries on init but skips geolocation when userRegion exists', async () => {
      let getCountriesCalled = false;
      let getGeolocationCalled = false;
      await withController(
        {
          options: {
            state: {
              countries: createResourceState(createMockCountries()),
              userRegion: createMockUserRegion('us-ca'),
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'RampsService:getCountries',
            async () => {
              getCountriesCalled = true;
              return createMockCountries();
            },
          );
          rootMessenger.registerActionHandler(
            'RampsService:getGeolocation',
            async () => {
              getGeolocationCalled = true;
              return 'us-ca';
            },
          );
          rootMessenger.registerActionHandler(
            'RampsService:getTokens',
            async () => ({ topTokens: [], allTokens: [] }),
          );
          rootMessenger.registerActionHandler(
            'RampsService:getProviders',
            async () => ({ providers: [] }),
          );

          await rootMessenger.call('RampsController:init');

          expect(getCountriesCalled).toBe(true);
          expect(getGeolocationCalled).toBe(false);
          expect(controller.state.userRegion?.regionCode).toBe('us-ca');
        },
      );
    });

    it('forceRefresh bypasses idempotency and re-runs full flow', async () => {
      let getCountriesCallCount = 0;
      await withController(async ({ rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'RampsService:getGeolocation',
          async () => 'us-ca',
        );
        rootMessenger.registerActionHandler(
          'RampsService:getCountries',
          async () => {
            getCountriesCallCount += 1;
            return createMockCountries();
          },
        );
        rootMessenger.registerActionHandler(
          'RampsService:getTokens',
          async () => ({ topTokens: [], allTokens: [] }),
        );
        rootMessenger.registerActionHandler(
          'RampsService:getProviders',
          async () => ({ providers: [] }),
        );

        await rootMessenger.call('RampsController:init');
        expect(getCountriesCallCount).toBe(1);

        await rootMessenger.call('RampsController:init', {
          forceRefresh: true,
        });
        expect(getCountriesCallCount).toBe(2);
      });
    });

    it('forceRefresh does not override persisted userRegion with geolocation', async () => {
      let getGeolocationCalled = false;
      await withController(
        {
          options: {
            state: {
              countries: createResourceState(createMockCountries()),
              userRegion: createMockUserRegion('us-ca'),
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'RampsService:getCountries',
            async () => createMockCountries(),
          );
          rootMessenger.registerActionHandler(
            'RampsService:getGeolocation',
            async () => {
              getGeolocationCalled = true;
              return 'us-ny';
            },
          );
          rootMessenger.registerActionHandler(
            'RampsService:getTokens',
            async () => ({ topTokens: [], allTokens: [] }),
          );
          rootMessenger.registerActionHandler(
            'RampsService:getProviders',
            async () => ({ providers: [] }),
          );

          await rootMessenger.call('RampsController:init', {
            forceRefresh: true,
          });

          expect(getGeolocationCalled).toBe(false);
          expect(controller.state.userRegion?.regionCode).toBe('us-ca');
        },
      );
    });

    it('preserves a persisted userRegion when the startup catalog refresh is empty', async () => {
      let getGeolocationCalled = false;
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'RampsService:getCountries',
            async () => [],
          );
          rootMessenger.registerActionHandler(
            'RampsService:getGeolocation',
            async () => {
              getGeolocationCalled = true;
              return 'us-ca';
            },
          );

          expect(
            await rootMessenger.call('RampsController:init'),
          ).toBeUndefined();

          // A transient empty catalog must not fall back to geolocation nor
          // wipe the persisted region via setUserRegion's cleanup.
          expect(getGeolocationCalled).toBe(false);
          expect(controller.state.countries.data).toStrictEqual([]);
          expect(controller.state.userRegion?.regionCode).toBe('us-ca');
        },
      );
    });

    it('preserves a persisted userRegion when the startup catalog no longer lists the region', async () => {
      const catalogWithoutUs: Country[] = [
        {
          isoCode: 'FR',
          name: 'France',
          flag: '🇫🇷',
          currency: 'EUR',
          phone: { prefix: '+33', placeholder: '', template: '' },
          supported: { buy: true, sell: true },
        },
      ];
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'RampsService:getCountries',
            async () => catalogWithoutUs,
          );

          expect(
            await rootMessenger.call('RampsController:init'),
          ).toBeUndefined();

          // The region is absent from the refreshed catalog, but the previously
          // valid region must be preserved rather than wiped.
          expect(controller.state.countries.data).toStrictEqual(
            catalogWithoutUs,
          );
          expect(controller.state.userRegion?.regionCode).toBe('us-ca');
        },
      );
    });
  });

  describe('setUserRegion', () => {
    it('sets user region manually using countries from state', async () => {
      await withController(
        {
          options: {
            state: {
              countries: createResourceState(createMockCountries()),
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'RampsService:getTokens',
            async () => ({ topTokens: [], allTokens: [] }),
          );
          rootMessenger.registerActionHandler(
            'RampsService:getProviders',
            async () => ({ providers: [] }),
          );

          await rootMessenger.call('RampsController:setUserRegion', 'US-CA');

          expect(controller.state.userRegion?.regionCode).toBe('us-ca');
          expect(controller.state.userRegion?.country.isoCode).toBe('US');
          expect(controller.state.userRegion?.state?.stateId).toBe('CA');
        },
      );
    });

    it('clears tokens, providers, paymentMethods, and selectedPaymentMethod when user region changes', async () => {
      const mockPaymentMethod: PaymentMethod = {
        id: '/payments/test-card',
        paymentType: 'debit-credit-card',
        name: 'Test Card',
        score: 90,
        icon: 'card',
      };

      const mockSelectedProvider: Provider = {
        id: '/providers/test',
        name: 'Test Provider',
        environmentType: 'STAGING',
        description: 'Test',
        hqAddress: '123 Test St',
        links: [],
        logos: {
          light: '/assets/test_light.png',
          dark: '/assets/test_dark.png',
          height: 24,
          width: 77,
        },
      };

      await withController(
        {
          options: {
            state: {
              countries: createResourceState(createMockCountries()),
              providers: {
                ...createResourceState(
                  [mockSelectedProvider],
                  mockSelectedProvider,
                ),
                error: circuitBreakerOpenErrorMessage,
                errorKey: RAMPS_ERROR_CODES.CIRCUIT_BREAKER_OPEN,
              },
              tokens: {
                ...createResourceState({ topTokens: [], allTokens: [] }, null),
                error: circuitBreakerOpenErrorMessage,
                errorKey: RAMPS_ERROR_CODES.CIRCUIT_BREAKER_OPEN,
              },
              paymentMethods: {
                ...createResourceState([mockPaymentMethod], mockPaymentMethod),
                error: circuitBreakerOpenErrorMessage,
                errorKey: RAMPS_ERROR_CODES.CIRCUIT_BREAKER_OPEN,
              },
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          const mockTokens: TokensResponse = {
            topTokens: [],
            allTokens: [],
          };
          const mockProviders: Provider[] = [mockSelectedProvider];

          rootMessenger.registerActionHandler(
            'RampsService:getTokens',
            async (_region: string, _action?: 'buy' | 'sell') => mockTokens,
          );
          let providersToReturn = mockProviders;
          rootMessenger.registerActionHandler(
            'RampsService:getProviders',
            async (_regionCode: string) => ({ providers: providersToReturn }),
          );
          rootMessenger.registerActionHandler(
            'RampsService:getPaymentMethods',
            async () => ({ payments: [mockPaymentMethod] }),
          );

          await rootMessenger.call('RampsController:setUserRegion', 'US-ca');
          await new Promise((resolve) => setTimeout(resolve, 50));

          // Manually load tokens, providers, payment methods (simulating RampsBootstrap / React Query)
          await rootMessenger.call('RampsController:getTokens', 'us-ca', 'buy');
          await rootMessenger.call('RampsController:getProviders', 'us-ca');
          await rootMessenger.call(
            'RampsController:getPaymentMethods',
            'us-ca',
          );
          rootMessenger.call(
            'RampsController:setSelectedPaymentMethod',
            mockPaymentMethod.id,
          );

          expect(controller.state.tokens.data).toStrictEqual(mockTokens);
          expect(controller.state.providers.data).toStrictEqual(mockProviders);
          expect(controller.state.paymentMethods.data).toStrictEqual([
            mockPaymentMethod,
          ]);
          expect(controller.state.paymentMethods.selected).toStrictEqual(
            mockPaymentMethod,
          );

          providersToReturn = [];
          await rootMessenger.call('RampsController:setUserRegion', 'FR');
          await new Promise((resolve) => setTimeout(resolve, 50));
          // Region change resets dependent resources
          expect(controller.state.tokens.data).toBeNull();
          expect(controller.state.providers.data).toStrictEqual([]);
          expect(controller.state.providers.errorKey).toBeNull();
          expect(controller.state.paymentMethods.data).toStrictEqual([]);
          expect(controller.state.paymentMethods.selected).toBeNull();
          expect(controller.state.paymentMethods.errorKey).toBeNull();
          expect(controller.state.tokens.errorKey).toBeNull();
        },
      );
    });

    it('resets providerAutoSelected to false when user region changes', async () => {
      await withController(
        {
          options: {
            state: {
              countries: createResourceState(createMockCountries()),
              userRegion: createMockUserRegion('us-ca'),
              providerAutoSelected: true,
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          const mockTokens: TokensResponse = {
            topTokens: [],
            allTokens: [],
          };
          rootMessenger.registerActionHandler(
            'RampsService:getTokens',
            async () => mockTokens,
          );
          rootMessenger.registerActionHandler(
            'RampsService:getProviders',
            async () => ({ providers: [] }),
          );

          expect(controller.state.providerAutoSelected).toBe(true);

          await controller.setUserRegion('FR');
          expect(controller.state.providerAutoSelected).toBe(false);
        },
      );
    });

    it('resets providerAutoSelected to false on cleanup when setUserRegion fails', async () => {
      await withController(
        {
          options: {
            state: {
              providerAutoSelected: true,
            },
          },
        },
        async ({ controller }) => {
          expect(controller.state.providerAutoSelected).toBe(true);

          await expect(controller.setUserRegion('us-ca')).rejects.toThrow(
            'No countries found',
          );

          expect(controller.state.providerAutoSelected).toBe(false);
        },
      );
    });

    it('aborts in-flight dependent requests during cleanup when setUserRegion fails', async () => {
      await withController(
        {
          options: {
            state: {
              countries: createResourceState(createMockCountries()),
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          let wasAborted = false;
          const fetcher = async (signal: AbortSignal): Promise<string> =>
            new Promise<string>((_resolve, reject) => {
              signal.addEventListener('abort', () => {
                wasAborted = true;
                reject(new Error('Aborted'));
              });
            });

          const requestPromise = rootMessenger.call(
            'RampsController:executeRequest',
            'providers-cleanup-key',
            fetcher,
            { resourceType: 'providers' },
          );

          await expect(
            rootMessenger.call('RampsController:setUserRegion', 'ZZ'),
          ).rejects.toThrow('Region "zz" not found');

          expect(
            controller.getRequestState('providers-cleanup-key'),
          ).toBeUndefined();
          await expect(requestPromise).rejects.toThrow('Aborted');
          expect(wasAborted).toBe(true);
        },
      );
    });

    it('aborts in-flight dependent requests when user region changes', async () => {
      const mockTokens: TokensResponse = { topTokens: [], allTokens: [] };

      await withController(
        {
          options: {
            state: {
              countries: createResourceState(createMockCountries()),
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'RampsService:getTokens',
            async () => mockTokens,
          );
          const providersPromise = new Promise<{ providers: Provider[] }>(
            // eslint-disable-next-line no-empty-function -- intentionally never resolves to simulate hanging API
            () => {},
          );
          rootMessenger.registerActionHandler(
            'RampsService:getProviders',
            async () => providersPromise,
          );

          await rootMessenger.call('RampsController:setUserRegion', 'US-ca');
          await rootMessenger.call('RampsController:setUserRegion', 'FR');

          await new Promise((resolve) => setTimeout(resolve, 50));
          expect(controller.state.userRegion?.regionCode).toBe('fr');
          expect(controller.state.providers.data).toStrictEqual([]);
        },
      );
    });

    it('does not refetch providers or tokens when setting the same region with existing data', async () => {
      const mockTokens: TokensResponse = {
        topTokens: [],
        allTokens: [],
      };
      const mockProviders: Provider[] = [
        {
          id: '/providers/test',
          name: 'Test Provider',
          environmentType: 'STAGING',
          description: 'Test',
          hqAddress: '123 Test St',
          links: [],
          logos: {
            light: '/assets/test_light.png',
            dark: '/assets/test_dark.png',
            height: 24,
            width: 77,
          },
        },
      ];
      const mockSelectedProvider: Provider = {
        id: '/providers/preferred',
        name: 'Preferred Provider',
        environmentType: 'STAGING',
        description: 'Preferred',
        hqAddress: '456 Preferred St',
        links: [],
        logos: {
          light: '/assets/preferred_light.png',
          dark: '/assets/preferred_dark.png',
          height: 24,
          width: 77,
        },
      };

      await withController(
        {
          options: {
            state: {
              countries: createResourceState(createMockCountries()),
              userRegion: createMockUserRegion('us-ca'),
              tokens: createResourceState(mockTokens, null),
              providers: createResourceState(
                mockProviders,
                mockSelectedProvider,
              ),
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'RampsService:getTokens',
            async () => ({ topTokens: [], allTokens: [] }),
          );
          rootMessenger.registerActionHandler(
            'RampsService:getProviders',
            async () => ({ providers: [] }),
          );

          // Set the same region
          await rootMessenger.call('RampsController:setUserRegion', 'US-ca');

          expect(controller.state.userRegion?.regionCode).toBe('us-ca');
          expect(controller.state.tokens.data).toStrictEqual(mockTokens);
          expect(controller.state.providers.data).toStrictEqual(mockProviders);
          expect(controller.state.providers.selected).toStrictEqual(
            mockSelectedProvider,
          );
        },
      );
    });

    it('resets dependent resources when setting a different region', async () => {
      const mockTokens: TokensResponse = {
        topTokens: [],
        allTokens: [],
      };
      const mockProviders: Provider[] = [
        {
          id: '/providers/test',
          name: 'Test Provider',
          environmentType: 'STAGING',
          description: 'Test',
          hqAddress: '123 Test St',
          links: [],
          logos: {
            light: '/assets/test_light.png',
            dark: '/assets/test_dark.png',
            height: 24,
            width: 77,
          },
        },
      ];
      const mockSelectedProvider: Provider = {
        id: '/providers/preferred',
        name: 'Preferred Provider',
        environmentType: 'STAGING',
        description: 'Preferred',
        hqAddress: '456 Preferred St',
        links: [],
        logos: {
          light: '/assets/preferred_light.png',
          dark: '/assets/preferred_dark.png',
          height: 24,
          width: 77,
        },
      };
      const mockSelectedToken = {
        assetId: 'eip155:1/erc20:0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
        chainId: 'eip155:1',
        name: 'USD Coin',
        symbol: 'USDC',
        decimals: 6,
        iconUrl: 'https://example.com/usdc.png',
        tokenSupported: true,
      };

      await withController(
        {
          options: {
            state: {
              countries: createResourceState(createMockCountries()),
              userRegion: createMockUserRegion('us-ca'),
              tokens: createResourceState(mockTokens, mockSelectedToken),
              providers: createResourceState(
                mockProviders,
                mockSelectedProvider,
              ),
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'RampsService:getTokens',
            async () => ({ topTokens: [], allTokens: [] }),
          );
          rootMessenger.registerActionHandler(
            'RampsService:getProviders',
            async () => ({ providers: [] }),
          );

          // Set a different region
          await rootMessenger.call('RampsController:setUserRegion', 'FR');

          // Verify persisted state is cleared
          expect(controller.state.userRegion?.regionCode).toBe('fr');
          expect(controller.state.tokens.data).toBeNull();
          expect(controller.state.providers.data).toStrictEqual([]);
          expect(controller.state.providers.selected).toBeNull();
          expect(controller.state.tokens.selected).toBeNull();
        },
      );
    });

    it('finds country by id starting with /regions/', async () => {
      const countriesWithId: Country[] = [
        {
          id: '/regions/us',
          isoCode: 'XX',
          name: 'United States',
          flag: '🇺🇸',
          currency: 'USD',
          phone: { prefix: '+1', placeholder: '', template: '' },
          supported: { buy: true, sell: true },
          states: [
            {
              stateId: 'CA',
              name: 'California',
              supported: { buy: true, sell: true },
            },
          ],
        },
      ];

      await withController(
        {
          options: {
            state: {
              countries: createResourceState(countriesWithId),
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'RampsService:getTokens',
            async () => ({ topTokens: [], allTokens: [] }),
          );
          rootMessenger.registerActionHandler(
            'RampsService:getProviders',
            async () => ({ providers: [] }),
          );

          await rootMessenger.call('RampsController:setUserRegion', 'us-ca');

          expect(controller.state.userRegion?.regionCode).toBe('us-ca');
          expect(controller.state.userRegion?.country.name).toBe(
            'United States',
          );
        },
      );
    });

    it('finds country by id ending with /countryCode', async () => {
      const countriesWithId: Country[] = [
        {
          id: '/some/path/fr',
          isoCode: 'YY',
          name: 'France',
          flag: '🇫🇷',
          currency: 'EUR',
          phone: { prefix: '+33', placeholder: '', template: '' },
          supported: { buy: true, sell: true },
        },
      ];

      await withController(
        {
          options: {
            state: {
              countries: createResourceState(countriesWithId),
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'RampsService:getTokens',
            async () => ({ topTokens: [], allTokens: [] }),
          );
          rootMessenger.registerActionHandler(
            'RampsService:getProviders',
            async () => ({ providers: [] }),
          );

          await rootMessenger.call('RampsController:setUserRegion', 'fr');

          expect(controller.state.userRegion?.regionCode).toBe('fr');
          expect(controller.state.userRegion?.country.name).toBe('France');
        },
      );
    });

    it('finds country by id matching countryCode directly', async () => {
      const countriesWithId: Country[] = [
        {
          id: 'us',
          isoCode: 'ZZ',
          name: 'United States',
          flag: '🇺🇸',
          currency: 'USD',
          phone: { prefix: '+1', placeholder: '', template: '' },
          supported: { buy: true, sell: true },
          states: [
            {
              stateId: 'CA',
              name: 'California',
              supported: { buy: true, sell: true },
            },
          ],
        },
      ];

      await withController(
        {
          options: {
            state: {
              countries: createResourceState(countriesWithId),
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'RampsService:getTokens',
            async () => ({ topTokens: [], allTokens: [] }),
          );
          rootMessenger.registerActionHandler(
            'RampsService:getProviders',
            async () => ({ providers: [] }),
          );

          await rootMessenger.call('RampsController:setUserRegion', 'us-ca');

          expect(controller.state.userRegion?.regionCode).toBe('us-ca');
          expect(controller.state.userRegion?.country.name).toBe(
            'United States',
          );
        },
      );
    });

    it('throws error when country is not found', async () => {
      const countries: Country[] = [
        {
          isoCode: 'FR',
          name: 'France',
          flag: '🇫🇷',
          currency: 'EUR',
          phone: { prefix: '+33', placeholder: '', template: '' },
          supported: { buy: true, sell: true },
        },
      ];

      await withController(
        {
          options: {
            state: {
              countries: createResourceState(countries),
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          await expect(
            rootMessenger.call('RampsController:setUserRegion', 'xx'),
          ).rejects.toThrow('Region "xx" not found in countries data');

          expect(controller.state.userRegion).toBeNull();
        },
      );
    });

    it('throws error when countries are not in state', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        await expect(
          rootMessenger.call('RampsController:setUserRegion', 'us-ca'),
        ).rejects.toThrow(
          'No countries found. Cannot set user region without valid country information.',
        );

        expect(controller.state.userRegion).toBeNull();
        expect(controller.state.tokens.data).toBeNull();
      });
    });

    it('clears pre-existing userRegion when countries are not in state', async () => {
      await withController(
        {
          options: {
            state: {
              countries: createResourceState([]),
              userRegion: createMockUserRegion('us-ca'),
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          await expect(
            rootMessenger.call('RampsController:setUserRegion', 'FR'),
          ).rejects.toThrow(
            'No countries found. Cannot set user region without valid country information.',
          );

          expect(controller.state.userRegion).toBeNull();
          expect(controller.state.tokens.data).toBeNull();
        },
      );
    });

    it('finds state by id including -stateCode', async () => {
      const countriesWithStateId: Country[] = [
        {
          isoCode: 'US',
          name: 'United States',
          flag: '🇺🇸',
          currency: 'USD',
          phone: { prefix: '+1', placeholder: '', template: '' },
          supported: { buy: true, sell: true },
          states: [
            {
              id: '/regions/us-ny',
              name: 'New York',
              supported: { buy: true, sell: true },
            },
          ],
        },
      ];

      await withController(
        {
          options: {
            state: {
              countries: createResourceState(countriesWithStateId),
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'RampsService:getTokens',
            async () => ({ topTokens: [], allTokens: [] }),
          );
          rootMessenger.registerActionHandler(
            'RampsService:getProviders',
            async () => ({ providers: [] }),
          );

          await rootMessenger.call('RampsController:setUserRegion', 'us-ny');

          expect(controller.state.userRegion?.regionCode).toBe('us-ny');
          expect(controller.state.userRegion?.country.isoCode).toBe('US');
          expect(controller.state.userRegion?.state?.name).toBe('New York');
        },
      );
    });

    it('finds state by id ending with /stateCode', async () => {
      const countriesWithStateId: Country[] = [
        {
          isoCode: 'US',
          name: 'United States',
          flag: '🇺🇸',
          currency: 'USD',
          phone: { prefix: '+1', placeholder: '', template: '' },
          supported: { buy: true, sell: true },
          states: [
            {
              id: '/some/path/ca',
              name: 'California',
              supported: { buy: true, sell: true },
            },
          ],
        },
      ];

      await withController(
        {
          options: {
            state: {
              countries: createResourceState(countriesWithStateId),
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'RampsService:getTokens',
            async () => ({ topTokens: [], allTokens: [] }),
          );
          rootMessenger.registerActionHandler(
            'RampsService:getProviders',
            async () => ({ providers: [] }),
          );

          await rootMessenger.call('RampsController:setUserRegion', 'us-ca');

          expect(controller.state.userRegion?.regionCode).toBe('us-ca');
          expect(controller.state.userRegion?.country.isoCode).toBe('US');
          expect(controller.state.userRegion?.state?.name).toBe('California');
        },
      );
    });

    it('returns null state when state code does not match any state', async () => {
      const countriesWithStates: Country[] = [
        {
          isoCode: 'US',
          name: 'United States',
          flag: '🇺🇸',
          currency: 'USD',
          phone: { prefix: '+1', placeholder: '', template: '' },
          supported: { buy: true, sell: true },
          states: [
            {
              stateId: 'CA',
              name: 'California',
              supported: { buy: true, sell: true },
            },
            {
              stateId: 'NY',
              name: 'New York',
              supported: { buy: true, sell: true },
            },
          ],
        },
      ];

      await withController(
        {
          options: {
            state: {
              countries: createResourceState(countriesWithStates),
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'RampsService:getTokens',
            async () => ({ topTokens: [], allTokens: [] }),
          );
          rootMessenger.registerActionHandler(
            'RampsService:getProviders',
            async () => ({ providers: [] }),
          );

          await rootMessenger.call('RampsController:setUserRegion', 'us-xx');

          expect(controller.state.userRegion?.regionCode).toBe('us-xx');
          expect(controller.state.userRegion?.country.isoCode).toBe('US');
          expect(controller.state.userRegion?.state).toBeNull();
        },
      );
    });
  });

  describe('setSelectedProvider', () => {
    const mockProvider: Provider = {
      id: '/providers/paypal-staging',
      name: 'PayPal (Staging)',
      environmentType: 'STAGING',
      description: 'Test provider description',
      hqAddress: '2211 N 1st St, San Jose, CA 95131',
      links: [
        {
          name: 'Homepage',
          url: 'https://www.paypal.com/us/home',
        },
        {
          name: 'Terms of Service',
          url: 'https://www.paypal.com/us/legalhub/cryptocurrencies-tnc',
        },
        {
          name: 'Support',
          url: 'https://www.paypal.com/us/cshelp',
        },
      ],
      logos: {
        light: '/assets/providers/paypal_light.png',
        dark: '/assets/providers/paypal_dark.png',
        height: 24,
        width: 77,
      },
    };

    it('sets selected provider by ID', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              providers: createResourceState([mockProvider], null),
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'RampsService:getPaymentMethods',
            async () => ({ payments: [] }),
          );

          expect(controller.state.providers.selected).toBeNull();

          rootMessenger.call(
            'RampsController:setSelectedProvider',
            mockProvider.id,
          );

          expect(controller.state.providers.selected).toStrictEqual(
            mockProvider,
          );
        },
      );
    });

    it('sets selected provider from a full Provider object without state lookup', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              // providers.data is empty — full object bypasses lookup
              providers: createResourceState([], null),
            },
          },
        },
        ({ controller, rootMessenger }) => {
          rootMessenger.call(
            'RampsController:setSelectedProvider',
            mockProvider,
            { autoSelected: true },
          );
          expect(controller.state.providers.selected).toStrictEqual(
            mockProvider,
          );
          expect(controller.state.providerAutoSelected).toBe(true);
        },
      );
    });

    it('defaults providerAutoSelected to false when setting full Provider object without options', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              providers: createResourceState([], null),
            },
          },
        },
        ({ controller, rootMessenger }) => {
          rootMessenger.call(
            'RampsController:setSelectedProvider',
            mockProvider,
          );
          expect(controller.state.providers.selected).toStrictEqual(
            mockProvider,
          );
          expect(controller.state.providerAutoSelected).toBe(false);
        },
      );
    });

    it('clears selected provider but preserves paymentMethods when null is provided', async () => {
      const mockPaymentMethod: PaymentMethod = {
        id: '/payments/test-card',
        paymentType: 'debit-credit-card',
        name: 'Test Card',
        score: 90,
        icon: 'card',
      };

      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              providers: createResourceState([mockProvider], mockProvider),
              paymentMethods: createResourceState(
                [mockPaymentMethod],
                mockPaymentMethod,
              ),
            },
          },
        },
        ({ controller, rootMessenger }) => {
          expect(controller.state.providers.selected).toStrictEqual(
            mockProvider,
          );

          rootMessenger.call('RampsController:setSelectedProvider', null);

          expect(controller.state.providers.selected).toBeNull();
          // Payment methods are managed by React Query — not cleared on provider change
          expect(controller.state.paymentMethods.data).toStrictEqual([
            mockPaymentMethod,
          ]);
          expect(controller.state.paymentMethods.selected).toStrictEqual(
            mockPaymentMethod,
          );
        },
      );
    });

    it('throws error when region is not set', async () => {
      await withController(
        {
          options: {
            state: {
              providers: createResourceState([mockProvider], null),
            },
          },
        },
        ({ rootMessenger }) => {
          expect(() => {
            rootMessenger.call(
              'RampsController:setSelectedProvider',
              mockProvider.id,
            );
          }).toThrow(
            'Region is required. Cannot proceed without valid region information.',
          );
        },
      );
    });

    it('silently ignores when providers are not loaded', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
            },
          },
        },
        ({ controller, rootMessenger }) => {
          rootMessenger.call(
            'RampsController:setSelectedProvider',
            mockProvider.id,
          );
          expect(controller.state.providers.selected).toBeNull();
        },
      );
    });

    it('silently ignores when provider is not found', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              providers: createResourceState([mockProvider], null),
            },
          },
        },
        ({ controller, rootMessenger }) => {
          rootMessenger.call(
            'RampsController:setSelectedProvider',
            '/providers/nonexistent',
          );
          expect(controller.state.providers.selected).toBeNull();
        },
      );
    });

    it('updates selected provider and preserves payment methods when a new provider is set', async () => {
      const newProvider: Provider = {
        ...mockProvider,
        id: '/providers/ramp-network-staging',
        name: 'Ramp Network (Staging)',
      };

      const existingPaymentMethod: PaymentMethod = {
        id: '/payments/existing-card',
        paymentType: 'debit-credit-card',
        name: 'Existing Card',
        score: 90,
        icon: 'card',
      };

      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              providers: createResourceState(
                [mockProvider, newProvider],
                mockProvider,
              ),
              paymentMethods: createResourceState(
                [existingPaymentMethod],
                existingPaymentMethod,
              ),
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          expect(controller.state.paymentMethods.data).toStrictEqual([
            existingPaymentMethod,
          ]);
          expect(controller.state.paymentMethods.selected).toStrictEqual(
            existingPaymentMethod,
          );

          rootMessenger.call(
            'RampsController:setSelectedProvider',
            newProvider.id,
          );

          expect(controller.state.providers.selected).toStrictEqual(
            newProvider,
          );
          expect(controller.state.providers.selected?.id).toBe(
            '/providers/ramp-network-staging',
          );
          // Payment methods persist until React Query fetches for the new provider
          expect(controller.state.paymentMethods.data).toStrictEqual([
            existingPaymentMethod,
          ]);
          expect(controller.state.paymentMethods.selected).toStrictEqual(
            existingPaymentMethod,
          );
        },
      );
    });

    it('skips getPaymentMethods when selected token is explicitly not supported by the new provider', async () => {
      const unsupportedToken: RampsToken = {
        assetId: 'eip155:1/slip44:0',
        chainId: 'eip155:1',
        name: 'Bitcoin',
        symbol: 'BTC',
        decimals: 8,
        iconUrl: '',
        tokenSupported: true,
      };

      const providerWithExclusion: Provider = {
        ...mockProvider,
        supportedCryptoCurrencies: {
          'eip155:1/slip44:60': true,
          [unsupportedToken.assetId]: false,
        },
      };

      const getPaymentMethodsMock = vi.fn(async () => ({ payments: [] }));

      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              providers: createResourceState([providerWithExclusion], null),
              tokens: createResourceState(null, unsupportedToken),
            },
          },
        },
        async ({ rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'RampsService:getPaymentMethods',
            getPaymentMethodsMock,
          );

          rootMessenger.call(
            'RampsController:setSelectedProvider',
            providerWithExclusion.id,
          );

          expect(getPaymentMethodsMock).not.toHaveBeenCalled();
        },
      );
    });

    it('does not fetch getPaymentMethods on provider selection (React Query owns fetching)', async () => {
      const providerWithoutField: Provider = { ...mockProvider };
      delete (providerWithoutField as Partial<Provider>)
        .supportedCryptoCurrencies;

      const getPaymentMethodsMock = vi.fn(async () => ({ payments: [] }));

      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              providers: createResourceState([providerWithoutField], null),
            },
          },
        },
        async ({ rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'RampsService:getPaymentMethods',
            getPaymentMethodsMock,
          );

          rootMessenger.call(
            'RampsController:setSelectedProvider',
            providerWithoutField.id,
          );

          await new Promise((resolve) => setTimeout(resolve, 0));

          expect(getPaymentMethodsMock).not.toHaveBeenCalled();
        },
      );
    });

    it('sets providerAutoSelected to false by default', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              providers: createResourceState([mockProvider], null),
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'RampsService:getPaymentMethods',
            async () => ({ payments: [] }),
          );

          controller.setSelectedProvider(mockProvider.id);

          expect(controller.state.providerAutoSelected).toBe(false);
        },
      );
    });

    it('sets providerAutoSelected to true when autoSelected option is true', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              providers: createResourceState([mockProvider], null),
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'RampsService:getPaymentMethods',
            async () => ({ payments: [] }),
          );

          controller.setSelectedProvider(mockProvider.id, {
            autoSelected: true,
          });

          expect(controller.state.providerAutoSelected).toBe(true);
        },
      );
    });

    it('resets providerAutoSelected to false when provider is cleared', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              providers: createResourceState([mockProvider], mockProvider),
              providerAutoSelected: true,
            },
          },
        },
        ({ controller }) => {
          expect(controller.state.providerAutoSelected).toBe(true);

          controller.setSelectedProvider(null);

          expect(controller.state.providerAutoSelected).toBe(false);
        },
      );
    });

    it('overrides providerAutoSelected when selecting a new provider without autoSelected', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              providers: createResourceState([mockProvider], null),
              providerAutoSelected: true,
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'RampsService:getPaymentMethods',
            async () => ({ payments: [] }),
          );

          controller.setSelectedProvider(mockProvider.id);

          expect(controller.state.providerAutoSelected).toBe(false);
        },
      );
    });

    it('preserves limits when provider is selected by ID', async () => {
      const mockProviderWithLimits: Provider = {
        ...mockProvider,
        limits: {
          fiat: {
            usd: {
              '/payments/debit-credit-card': {
                minAmount: 30,
                maxAmount: 1000,
                feeFixedRate: 1,
                feeDynamicRate: 0.02,
              },
            },
          },
        },
      };

      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              providers: createResourceState([mockProviderWithLimits], null),
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'RampsService:getPaymentMethods',
            async () => ({ payments: [] }),
          );

          controller.setSelectedProvider(mockProviderWithLimits.id);

          expect(
            controller.state.providers.selected?.limits?.fiat?.usd?.[
              '/payments/debit-credit-card'
            ],
          ).toStrictEqual({
            minAmount: 30,
            maxAmount: 1000,
            feeFixedRate: 1,
            feeDynamicRate: 0.02,
          });
        },
      );
    });
  });

  describe('setSelectedProviderForAsset', () => {
    const ASSET_ID =
      'eip155:143/erc20:0xacA92E438df0B2401fF60dA7E4337B687a2435DA';

    const makeProvider = (id: string, assetIds: string[] = []): Provider => ({
      id,
      name: id,
      environmentType: 'PRODUCTION' as const,
      description: '',
      hqAddress: '',
      links: [],
      logos: { light: '', dark: '', height: 0, width: 0 },
      supportedCryptoCurrencies: Object.fromEntries(
        assetIds.map((a) => [a.toLowerCase(), true]),
      ),
    });

    it('switches to the first compatible provider when the selected one does not support the asset', async () => {
      const incompatible = makeProvider('/providers/coinbase');
      const compatible = makeProvider('/providers/transak-native', [ASSET_ID]);

      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              providers: createResourceState(
                [incompatible, compatible],
                incompatible,
              ),
            },
          },
        },
        ({ controller }) => {
          const switched = controller.setSelectedProviderForAsset(ASSET_ID);

          expect(switched).toBe(true);
          expect(controller.state.providers.selected).toStrictEqual(compatible);
          expect(controller.state.providerAutoSelected).toBe(true);
        },
      );
    });

    it('does not switch when the selected provider already supports the asset', async () => {
      const compatible = makeProvider('/providers/transak-native', [ASSET_ID]);

      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              providers: createResourceState([compatible], compatible),
            },
          },
        },
        ({ controller }) => {
          const switched = controller.setSelectedProviderForAsset(ASSET_ID);

          expect(switched).toBe(false);
          expect(controller.state.providers.selected).toStrictEqual(compatible);
        },
      );
    });

    it('does not switch when no provider supports the asset', async () => {
      const a = makeProvider('/providers/coinbase');
      const b = makeProvider('/providers/moonpay');

      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              providers: createResourceState([a, b], a),
            },
          },
        },
        ({ controller }) => {
          const switched = controller.setSelectedProviderForAsset(ASSET_ID);

          expect(switched).toBe(false);
          expect(controller.state.providers.selected).toStrictEqual(a);
        },
      );
    });

    it('returns false and does not switch when providers.data is empty', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              providers: createResourceState([], null),
            },
          },
        },
        ({ controller }) => {
          const switched = controller.setSelectedProviderForAsset(ASSET_ID);

          expect(switched).toBe(false);
          expect(controller.state.providers.selected).toBeNull();
        },
      );
    });

    it('switches to a compatible provider when nothing is selected yet', async () => {
      const incompatible = makeProvider('/providers/coinbase');
      const compatible = makeProvider('/providers/transak-native', [ASSET_ID]);

      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              providers: createResourceState([incompatible, compatible], null),
            },
          },
        },
        ({ controller }) => {
          const switched = controller.setSelectedProviderForAsset(ASSET_ID);

          expect(switched).toBe(true);
          expect(controller.state.providers.selected).toStrictEqual(compatible);
        },
      );
    });

    it('does not select the currently selected provider as its own replacement', async () => {
      const provider = makeProvider('/providers/transak-native');

      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              providers: createResourceState([provider], provider),
            },
          },
        },
        ({ controller }) => {
          const switched = controller.setSelectedProviderForAsset(ASSET_ID);

          expect(switched).toBe(false);
        },
      );
    });

    it('does not re-select the current provider when its data-list entry serves the asset but the selected copy does not', async () => {
      // Simulates a stale-selected-copy scenario: providers.selected has empty
      // assets while providers.data holds the fresh version of the same provider
      // with the asset now included. The fresh entry is what decides
      // compatibility, so there is no spurious self-switch.
      const selectedStale = makeProvider('/providers/transak-native');
      const selectedFresh = makeProvider('/providers/transak-native', [
        ASSET_ID,
      ]);

      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              providers: createResourceState([selectedFresh], selectedStale),
            },
          },
        },
        ({ controller }) => {
          const switched = controller.setSelectedProviderForAsset(ASSET_ID);

          expect(switched).toBe(false);
          expect(controller.state.providers.selected).toStrictEqual(
            selectedStale,
          );
        },
      );
    });

    it('does not switch away when the current provider data-list entry serves the asset and another provider serves it too', async () => {
      // Same stale-selected-copy scenario, but with a second compatible
      // provider available: the fresh entry for the current provider must win
      // over the stale selected copy, so no switch happens.
      const selectedStale = makeProvider('/providers/transak-native');
      const selectedFresh = makeProvider('/providers/transak-native', [
        ASSET_ID,
      ]);
      const other = makeProvider('/providers/moonpay', [ASSET_ID]);

      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              providers: createResourceState(
                [selectedFresh, other],
                selectedStale,
              ),
            },
          },
        },
        ({ controller }) => {
          const switched = controller.setSelectedProviderForAsset(ASSET_ID);

          expect(switched).toBe(false);
          expect(controller.state.providers.selected).toStrictEqual(
            selectedStale,
          );
        },
      );
    });

    it('matches the asset case-insensitively (API key lowercase, caller assetId checksummed)', async () => {
      const incompatible = makeProvider('/providers/coinbase');
      // The providers API returns lowercase keys; the caller passes checksummed assetId.
      const compatible: Provider = {
        ...makeProvider('/providers/transak-native'),
        supportedCryptoCurrencies: { [ASSET_ID.toLowerCase()]: true },
      };

      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              providers: createResourceState(
                [incompatible, compatible],
                incompatible,
              ),
            },
          },
        },
        ({ controller }) => {
          const switched = controller.setSelectedProviderForAsset(ASSET_ID);

          expect(switched).toBe(true);
          expect(controller.state.providers.selected).toStrictEqual(compatible);
        },
      );
    });

    it('forwards autoSelected option to setSelectedProvider', async () => {
      const incompatible = makeProvider('/providers/coinbase');
      const compatible = makeProvider('/providers/transak-native', [ASSET_ID]);

      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              providers: createResourceState(
                [incompatible, compatible],
                incompatible,
              ),
            },
          },
        },
        ({ controller }) => {
          controller.setSelectedProviderForAsset(ASSET_ID, {
            autoSelected: false,
          });

          expect(controller.state.providerAutoSelected).toBe(false);
        },
      );
    });

    it('prefers the provider of the most recent completed order over API order', async () => {
      const incompatible = makeProvider('/providers/moonpay');
      const coinbase = makeProvider('/providers/coinbase', [ASSET_ID]);
      const crossmint = makeProvider('/providers/crossmint', [ASSET_ID]);
      const transak = makeProvider('/providers/transak-native', [ASSET_ID]);

      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              providers: createResourceState(
                [incompatible, coinbase, crossmint, transak],
                incompatible,
              ),
              orders: [
                createMockOrder({
                  provider: crossmint,
                  createdAt: 1000,
                  status: RampsOrderStatus.Completed,
                }),
                createMockOrder({
                  provider: transak,
                  createdAt: 2000,
                  status: RampsOrderStatus.Completed,
                }),
                createMockOrder({
                  provider: coinbase,
                  createdAt: 3000,
                  status: RampsOrderStatus.Failed,
                }),
              ],
            },
          },
        },
        ({ controller }) => {
          const switched = controller.setSelectedProviderForAsset(ASSET_ID);

          expect(switched).toBe(true);
          expect(controller.state.providers.selected).toStrictEqual(transak);
          expect(controller.state.providerAutoSelected).toBe(true);
        },
      );
    });

    it('skips previously used providers that do not serve the asset', async () => {
      const coinbase = makeProvider('/providers/coinbase', [ASSET_ID]);
      const crossmint = makeProvider('/providers/crossmint', [ASSET_ID]);
      const moonpay = makeProvider('/providers/moonpay');

      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              providers: createResourceState(
                [coinbase, crossmint, moonpay],
                null,
              ),
              orders: [
                createMockOrder({
                  provider: crossmint,
                  createdAt: 1000,
                  status: RampsOrderStatus.Completed,
                }),
                createMockOrder({
                  provider: moonpay,
                  createdAt: 2000,
                  status: RampsOrderStatus.Completed,
                }),
              ],
            },
          },
        },
        ({ controller }) => {
          const switched = controller.setSelectedProviderForAsset(ASSET_ID);

          expect(switched).toBe(true);
          expect(controller.state.providers.selected).toStrictEqual(crossmint);
        },
      );
    });

    it('falls back to API order when no previously used provider serves the asset', async () => {
      const coinbase = makeProvider('/providers/coinbase', [ASSET_ID]);
      const crossmint = makeProvider('/providers/crossmint', [ASSET_ID]);
      const moonpay = makeProvider('/providers/moonpay');

      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              providers: createResourceState(
                [coinbase, crossmint, moonpay],
                null,
              ),
              orders: [
                createMockOrder({
                  provider: moonpay,
                  createdAt: 1000,
                  status: RampsOrderStatus.Completed,
                }),
              ],
            },
          },
        },
        ({ controller }) => {
          const switched = controller.setSelectedProviderForAsset(ASSET_ID);

          expect(switched).toBe(true);
          expect(controller.state.providers.selected).toStrictEqual(coinbase);
        },
      );
    });

    it('is callable via the RampsController:setSelectedProviderForAsset messenger action', async () => {
      const incompatible = makeProvider('/providers/coinbase');
      const compatible = makeProvider('/providers/transak-native', [ASSET_ID]);

      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              providers: createResourceState(
                [incompatible, compatible],
                incompatible,
              ),
            },
          },
        },
        ({ controller, rootMessenger }) => {
          const result = rootMessenger.call(
            'RampsController:setSelectedProviderForAsset',
            ASSET_ID,
          );

          expect(result).toBe(true);
          expect(controller.state.providers.selected).toStrictEqual(compatible);
        },
      );
    });
  });

  describe('selectProviderForAsset', () => {
    const ETH = 'eip155:1/slip44:60';
    const PEPE = 'eip155:1/erc20:0x6982508145454ce325ddbe47a25d4ec3d2311933';

    const makeProvider = (id: string, assetIds: string[]): Provider =>
      createMockProvider({
        id,
        name: id,
        supportedCryptoCurrencies: Object.fromEntries(
          assetIds.map((assetId) => [assetId, true]),
        ),
      });

    // API ranking order: transak-native first, as in US regions.
    const transakNative = makeProvider('transak-native', [ETH]);
    const crossmint = makeProvider('crossmint', [PEPE]);
    const paypal = makeProvider('paypal', [ETH, PEPE]);
    const robinhood = makeProvider('robinhood', [ETH]);
    const moonpay = makeProvider('moonpay', [ETH, PEPE]);
    const providers = [transakNative, crossmint, paypal, robinhood, moonpay];

    const completedBuy = (
      providerId: string,
      createdAt: number | string,
      overrides: Partial<RampsOrder> = {},
    ): RampsOrder =>
      createMockOrder({
        id: `/providers/${providerId}/orders/${String(createdAt)}`,
        provider: createMockProvider({ id: providerId }),
        createdAt: createdAt as number,
        status: RampsOrderStatus.Completed,
        orderType: 'BUY',
        ...overrides,
      });

    const withProviders = <ReturnValue>(
      state: Partial<RampsControllerState>,
      callback: WithControllerCallback<ReturnValue>,
    ): Promise<ReturnValue> =>
      withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-az'),
              providers: createResourceState(providers, null),
              ...state,
            },
          },
        },
        callback,
      );

    it('picks the API ranking when there is no history', async () => {
      await withProviders({}, ({ controller }) => {
        expect(controller.selectProviderForAsset(ETH)).toBe('transak-native');
        expect(controller.state.providers.selected).toStrictEqual(
          transakNative,
        );
        expect(controller.state.providerAutoSelected).toBe(true);
      });
    });

    it('picks the provider of the most recent completed buy', async () => {
      await withProviders(
        { orders: [completedBuy('moonpay', Date.parse('2026-10-10'))] },
        ({ controller }) => {
          expect(controller.selectProviderForAsset(ETH)).toBe('moonpay');
          expect(controller.state.providerAutoSelected).toBe(true);
        },
      );
    });

    it('counts completed buys from every account', async () => {
      await withProviders(
        {
          orders: [
            completedBuy('moonpay', Date.parse('2026-10-10'), {
              walletAddress: '0x2222222222222222222222222222222222222222',
            }),
          ],
        },
        ({ controller }) => {
          expect(controller.selectProviderForAsset(ETH)).toBe('moonpay');
        },
      );
    });

    it('matches prefixed provider ids and text dates from older orders', async () => {
      await withProviders(
        {
          orders: [
            completedBuy('/providers/paypal', '2026-06-15T10:00:00.000Z'),
            completedBuy('moonpay', Date.parse('2026-10-10')),
            completedBuy('/providers/robinhood', '2026-08-01T10:00:00.000Z'),
          ],
        },
        ({ controller }) => {
          expect(controller.selectProviderForAsset(ETH)).toBe('moonpay');
        },
      );
    });

    it('picks a prefixed provider id with a text date when it is the only history', async () => {
      await withProviders(
        {
          orders: [
            completedBuy('/providers/moonpay', '2026-08-01T10:00:00.000Z'),
          ],
        },
        ({ controller }) => {
          expect(controller.selectProviderForAsset(ETH)).toBe('moonpay');
        },
      );
    });

    it('walks history until a provider offers the asset', async () => {
      await withProviders(
        {
          orders: [
            completedBuy('moonpay', Date.parse('2026-09-01')),
            completedBuy('robinhood', Date.parse('2026-10-10')),
          ],
        },
        ({ controller }) => {
          expect(controller.selectProviderForAsset(PEPE)).toBe('moonpay');
          expect(controller.selectProviderForAsset(ETH)).toBe('robinhood');
        },
      );
    });

    it('ignores sell orders and orders that are not completed', async () => {
      await withProviders(
        {
          orders: [
            completedBuy('moonpay', Date.parse('2026-09-01'), {
              orderType: 'SELL',
            }),
            completedBuy('paypal', Date.parse('2026-10-01'), {
              status: RampsOrderStatus.Failed,
            }),
          ],
        },
        ({ controller }) => {
          expect(controller.selectProviderForAsset(ETH)).toBe('transak-native');
        },
      );
    });

    it('merges extraHistory with controller orders by date', async () => {
      await withProviders(
        { orders: [completedBuy('paypal', Date.parse('2026-10-10'))] },
        ({ controller }) => {
          expect(
            controller.selectProviderForAsset(ETH, {
              extraHistory: [
                {
                  providerId: '/providers/moonpay',
                  completedAt: Date.parse('2025-12-01'),
                },
              ],
            }),
          ).toBe('paypal');
          expect(
            controller.selectProviderForAsset(ETH, {
              extraHistory: [
                {
                  providerId: '/providers/moonpay',
                  completedAt: '2026-11-01T00:00:00.000Z',
                },
              ],
            }),
          ).toBe('moonpay');
        },
      );
    });

    it('puts aheadOfHistory ahead of history when the provider offers the asset', async () => {
      await withProviders(
        { orders: [completedBuy('moonpay', Date.parse('2026-10-10'))] },
        ({ controller }) => {
          expect(
            controller.selectProviderForAsset(PEPE, {
              aheadOfHistory: ['crossmint'],
            }),
          ).toBe('crossmint');
          expect(
            controller.selectProviderForAsset(ETH, {
              aheadOfHistory: ['crossmint'],
            }),
          ).toBe('moonpay');
          expect(
            controller.selectProviderForAsset(PEPE, { aheadOfHistory: [] }),
          ).toBe('moonpay');
        },
      );
    });

    it('leaves out excludeProviderIds', async () => {
      await withProviders(
        { orders: [completedBuy('moonpay', Date.parse('2026-10-10'))] },
        ({ controller }) => {
          expect(
            controller.selectProviderForAsset(ETH, {
              excludeProviderIds: ['/providers/moonpay'],
            }),
          ).toBe('transak-native');
        },
      );
    });

    it('returns null and keeps the selection when no provider offers the asset', async () => {
      await withProviders(
        { providers: createResourceState(providers, robinhood) },
        ({ controller }) => {
          expect(
            controller.selectProviderForAsset('eip155:1/erc20:0xdead'),
          ).toBeNull();
          expect(controller.state.providers.selected).toStrictEqual(robinhood);
        },
      );
    });

    it('picks from every provider for a null asset and ignores aheadOfHistory', async () => {
      await withProviders(
        { orders: [completedBuy('robinhood', Date.parse('2026-10-10'))] },
        ({ controller }) => {
          expect(
            controller.selectProviderForAsset(null, {
              aheadOfHistory: ['crossmint'],
            }),
          ).toBe('robinhood');
        },
      );
      await withProviders({}, ({ controller }) => {
        expect(
          controller.selectProviderForAsset(null, {
            aheadOfHistory: ['crossmint'],
          }),
        ).toBe('transak-native');
      });
    });

    it('replaces a stale copy of the selected provider with the listed one', async () => {
      const staleMoonpay = { ...moonpay, supportedCryptoCurrencies: {} };
      await withProviders(
        {
          providers: createResourceState(providers, staleMoonpay),
          orders: [completedBuy('moonpay', Date.parse('2026-10-10'))],
        },
        ({ controller }) => {
          expect(controller.selectProviderForAsset(ETH)).toBe('moonpay');
          expect(controller.state.providers.selected).toStrictEqual(moonpay);
        },
      );
    });

    it('returns null when providers are not loaded', async () => {
      await withProviders(
        { providers: createResourceState([], null) },
        ({ controller }) => {
          expect(controller.selectProviderForAsset(ETH)).toBeNull();
          expect(controller.state.providers.selected).toBeNull();
        },
      );
    });

    it('keeps the user pick ahead of aheadOfHistory and history', async () => {
      await withProviders(
        { orders: [completedBuy('moonpay', Date.parse('2026-10-10'))] },
        ({ controller }) => {
          controller.setSelectedProvider('paypal', { userSelected: true });

          expect(
            controller.selectProviderForAsset(PEPE, {
              aheadOfHistory: ['crossmint'],
            }),
          ).toBe('paypal');
          expect(controller.state.providerAutoSelected).toBe(false);
        },
      );
    });

    it('returns to the user pick after a token it does not offer', async () => {
      await withProviders(
        { orders: [completedBuy('moonpay', Date.parse('2026-10-10'))] },
        ({ controller }) => {
          controller.setSelectedProvider('robinhood', { userSelected: true });

          expect(controller.selectProviderForAsset(PEPE)).toBe('moonpay');
          expect(controller.state.providerAutoSelected).toBe(true);
          expect(controller.state.userSelectedProviderId).toBe('robinhood');

          expect(controller.selectProviderForAsset(ETH)).toBe('robinhood');
          expect(controller.state.providerAutoSelected).toBe(false);
        },
      );
    });

    it('skips the user pick when it is excluded', async () => {
      await withProviders({}, ({ controller }) => {
        controller.setSelectedProvider('robinhood', { userSelected: true });

        expect(
          controller.selectProviderForAsset(ETH, {
            excludeProviderIds: ['robinhood'],
          }),
        ).toBe('transak-native');
        expect(controller.state.userSelectedProviderId).toBe('robinhood');
      });
    });

    it('does not publish a state change when the pick is unchanged', async () => {
      await withProviders(
        { orders: [completedBuy('moonpay', Date.parse('2026-10-10'))] },
        ({ controller, rootMessenger }) => {
          controller.selectProviderForAsset(ETH);
          const listener = vi.fn();
          rootMessenger.subscribe('RampsController:stateChange', listener);

          controller.selectProviderForAsset(ETH);

          expect(listener).not.toHaveBeenCalled();
        },
      );
    });

    it('is exposed through the messenger', async () => {
      await withProviders(
        { orders: [completedBuy('moonpay', Date.parse('2026-10-10'))] },
        ({ rootMessenger }) => {
          expect(
            rootMessenger.call('RampsController:selectProviderForAsset', ETH),
          ).toBe('moonpay');
        },
      );
    });
  });

  describe('userSelectedProviderId', () => {
    const ETH = 'eip155:1/slip44:60';
    const moonpay = createMockProvider({
      id: 'moonpay',
      supportedCryptoCurrencies: { [ETH]: true },
    });
    const paypal = createMockProvider({
      id: 'paypal',
      supportedCryptoCurrencies: { [ETH]: true },
    });

    const withProviders = <ReturnValue>(
      callback: WithControllerCallback<ReturnValue>,
    ): Promise<ReturnValue> =>
      withController(
        {
          options: {
            state: {
              countries: createResourceState(createMockCountries()),
              userRegion: createMockUserRegion('us-ca'),
              providers: createResourceState([moonpay, paypal], null),
            },
          },
        },
        callback,
      );

    it('is set only when the selection is marked as the user pick', async () => {
      await withProviders(({ controller }) => {
        controller.setSelectedProvider('moonpay');
        controller.setSelectedProvider(paypal, { autoSelected: true });
        expect(controller.state.userSelectedProviderId).toBeNull();

        controller.setSelectedProvider(paypal, { userSelected: true });
        expect(controller.state.userSelectedProviderId).toBe('paypal');

        controller.setSelectedProvider('moonpay');
        expect(controller.state.userSelectedProviderId).toBe('paypal');
      });
    });

    it('ignores an unknown provider id', async () => {
      await withProviders(({ controller }) => {
        controller.setSelectedProvider('unknown', { userSelected: true });

        expect(controller.state.userSelectedProviderId).toBeNull();
        expect(controller.state.providers.selected).toBeNull();
      });
    });

    it('is cleared when the selection is cleared', async () => {
      await withProviders(({ controller }) => {
        controller.setSelectedProvider('paypal', { userSelected: true });

        controller.setSelectedProvider(null);

        expect(controller.state.userSelectedProviderId).toBeNull();
      });
    });

    it('is cleared when the region changes', async () => {
      await withProviders(async ({ controller }) => {
        controller.setSelectedProvider('paypal', { userSelected: true });

        await controller.setUserRegion('fr');

        expect(controller.state.userSelectedProviderId).toBeNull();
      });
    });

    it('is not persisted', async () => {
      await withProviders(({ controller }) => {
        controller.setSelectedProvider('paypal', { userSelected: true });

        expect(
          deriveStateFromMetadata(
            controller.state,
            controller.metadata,
            'persist',
          ),
        ).not.toHaveProperty('userSelectedProviderId');
      });
    });
  });

  describe('setSelectedToken', () => {
    const mockToken: RampsToken = {
      assetId: 'eip155:1/erc20:0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
      chainId: 'eip155:1',
      name: 'USD Coin',
      symbol: 'USDC',
      decimals: 6,
      iconUrl: 'https://example.com/usdc.png',
      tokenSupported: true,
    };

    const mockTokensResponse: TokensResponse = {
      topTokens: [mockToken],
      allTokens: [mockToken],
    };

    const mockPaymentMethod: PaymentMethod = {
      id: '/payments/debit-credit-card',
      paymentType: 'debit-credit-card',
      name: 'Debit or Credit',
      score: 90,
      icon: 'card',
    };

    it('sets selected token by asset ID', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              tokens: createResourceState(mockTokensResponse, null),
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'RampsService:getPaymentMethods',
            async () => ({ payments: [] }),
          );

          expect(controller.state.tokens.selected).toBeNull();

          rootMessenger.call(
            'RampsController:setSelectedToken',
            mockToken.assetId,
          );

          expect(controller.state.tokens.selected).toStrictEqual(mockToken);
        },
      );
    });

    it('clears selected token when called without asset ID', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              tokens: createResourceState(mockTokensResponse, mockToken),
              paymentMethods: createResourceState(
                [mockPaymentMethod],
                mockPaymentMethod,
              ),
            },
          },
        },
        ({ controller, rootMessenger }) => {
          expect(controller.state.tokens.selected).toStrictEqual(mockToken);
          expect(controller.state.paymentMethods.data).toHaveLength(1);
          expect(controller.state.paymentMethods.selected).not.toBeNull();

          rootMessenger.call('RampsController:setSelectedToken', undefined);

          expect(controller.state.tokens.selected).toBeNull();
          // Payment methods are provider-scoped — not cleared on token change
          expect(controller.state.paymentMethods.data).toStrictEqual([
            mockPaymentMethod,
          ]);
          expect(controller.state.paymentMethods.selected).toStrictEqual(
            mockPaymentMethod,
          );
        },
      );
    });

    it('throws error when region is not set', async () => {
      await withController(
        {
          options: {
            state: {
              tokens: createResourceState(mockTokensResponse, null),
            },
          },
        },
        async ({ rootMessenger }) => {
          expect(() =>
            rootMessenger.call(
              'RampsController:setSelectedToken',
              mockToken.assetId,
            ),
          ).toThrow(
            'Region is required. Cannot proceed without valid region information.',
          );
        },
      );
    });

    it('throws error when tokens are not loaded', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
            },
          },
        },
        async ({ rootMessenger }) => {
          expect(() =>
            rootMessenger.call(
              'RampsController:setSelectedToken',
              mockToken.assetId,
            ),
          ).toThrow(
            'Tokens not loaded. Cannot set selected token before tokens are fetched.',
          );
        },
      );
    });

    it('selects the catalog token when an EVM ERC-20 id differs only by hex case', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              tokens: createResourceState(mockTokensResponse, null),
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          rootMessenger.call(
            'RampsController:setSelectedToken',
            mockToken.assetId.toLowerCase(),
          );

          expect(controller.state.tokens.selected).toStrictEqual(mockToken);
        },
      );
    });

    it('does not match a non-EVM asset id that differs only by case', async () => {
      const solanaToken: RampsToken = {
        ...mockToken,
        assetId:
          'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/token:EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
        chainId: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
        symbol: 'USDC',
      };
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              tokens: createResourceState(
                { topTokens: [solanaToken], allTokens: [solanaToken] },
                null,
              ),
            },
          },
        },
        async ({ rootMessenger }) => {
          expect(() =>
            rootMessenger.call(
              'RampsController:setSelectedToken',
              solanaToken.assetId.toLowerCase(),
            ),
          ).toThrow(
            `Token with asset ID "${solanaToken.assetId.toLowerCase()}" not found in available tokens.`,
          );
        },
      );
    });

    it('throws error when token is not found', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              tokens: createResourceState(mockTokensResponse, null),
            },
          },
        },
        async ({ rootMessenger }) => {
          expect(() =>
            rootMessenger.call(
              'RampsController:setSelectedToken',
              'eip155:1/erc20:0xNONEXISTENT',
            ),
          ).toThrow(
            'Token with asset ID "eip155:1/erc20:0xNONEXISTENT" not found in available tokens.',
          );
        },
      );
    });

    it('does not trigger getPaymentMethods on token selection', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              tokens: createResourceState(mockTokensResponse, null),
            },
          },
        },
        async ({ rootMessenger }) => {
          let getPaymentMethodsCalled = false;
          rootMessenger.registerActionHandler(
            'RampsService:getPaymentMethods',
            async () => {
              getPaymentMethodsCalled = true;
              return { payments: [] };
            },
          );

          rootMessenger.call(
            'RampsController:setSelectedToken',
            mockToken.assetId,
          );
          await new Promise((resolve) => setTimeout(resolve, 10));

          expect(getPaymentMethodsCalled).toBe(false);
        },
      );
    });

    it('preserves payment methods when a new token is set', async () => {
      const newToken: RampsToken = {
        ...mockToken,
        assetId: 'eip155:1/erc20:0xdAC17F958D2ee523a2206206994597C13D831ec7',
        name: 'Tether USD',
        symbol: 'USDT',
      };

      const tokensWithBoth: TokensResponse = {
        topTokens: [mockToken],
        allTokens: [mockToken, newToken],
      };

      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              tokens: createResourceState(tokensWithBoth, mockToken),
              paymentMethods: createResourceState(
                [mockPaymentMethod],
                mockPaymentMethod,
              ),
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          expect(controller.state.paymentMethods.data).toStrictEqual([
            mockPaymentMethod,
          ]);
          expect(controller.state.paymentMethods.selected).toStrictEqual(
            mockPaymentMethod,
          );

          rootMessenger.call(
            'RampsController:setSelectedToken',
            newToken.assetId,
          );

          // Payment methods are provider-scoped, not token-scoped.
          // Token change should NOT reset them.
          expect(controller.state.tokens.selected).toStrictEqual(newToken);
          expect(controller.state.paymentMethods.data).toStrictEqual([
            mockPaymentMethod,
          ]);
          expect(controller.state.paymentMethods.selected).toStrictEqual(
            mockPaymentMethod,
          );
        },
      );
    });

    const ethNativeToken: RampsToken = {
      assetId: 'eip155:1/slip44:60',
      chainId: 'eip155:1',
      name: 'Ethereum',
      symbol: 'ETH',
      decimals: 18,
      iconUrl: 'https://example.com/eth.png',
      tokenSupported: true,
    };

    const polNativeToken: RampsToken = {
      assetId: 'eip155:137/slip44:966',
      chainId: 'eip155:137',
      name: 'Polygon',
      symbol: 'POL',
      decimals: 18,
      iconUrl: 'https://example.com/pol.png',
      tokenSupported: true,
    };

    const nativeTokensResponse: TokensResponse = {
      topTokens: [ethNativeToken],
      allTokens: [ethNativeToken, polNativeToken],
    };

    it('resolves a native slip44 placeholder to the catalog native token', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              tokens: createResourceState(nativeTokensResponse, null),
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          rootMessenger.call(
            'RampsController:setSelectedToken',
            'eip155:1/slip44:.',
          );

          expect(controller.state.tokens.selected).toStrictEqual(
            ethNativeToken,
          );
        },
      );
    });

    it('resolves the native placeholder per chain to the matching catalog token', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              tokens: createResourceState(nativeTokensResponse, null),
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          rootMessenger.call(
            'RampsController:setSelectedToken',
            'eip155:137/slip44:.',
          );

          expect(controller.state.tokens.selected).toStrictEqual(
            polNativeToken,
          );
        },
      );
    });

    it('throws a malformed-asset-id error for a structurally invalid id', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              tokens: createResourceState(mockTokensResponse, null),
            },
          },
        },
        async ({ rootMessenger }) => {
          expect(() =>
            rootMessenger.call(
              'RampsController:setSelectedToken',
              'not-a-caip-asset-id',
            ),
          ).toThrow(
            'Malformed asset ID "not-a-caip-asset-id". Expected a CAIP-19 asset type.',
          );
        },
      );
    });

    it('rejects a malformed id before the region and tokens checks', async () => {
      // No region set and no tokens loaded: the malformed-id check must still
      // win, proving it runs before those checks and never reaches the
      // native-branch parse with an invalid id.
      await withController(async ({ rootMessenger }) => {
        expect(() =>
          rootMessenger.call(
            'RampsController:setSelectedToken',
            'eip155:1/erc20',
          ),
        ).toThrow(
          'Malformed asset ID "eip155:1/erc20". Expected a CAIP-19 asset type.',
        );
      });
    });

    it('accepts the native slip44 placeholder as a valid CAIP-19 id', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              tokens: createResourceState(nativeTokensResponse, null),
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          // The `.` placeholder passes CAIP-19 validation, so it is resolved
          // rather than rejected as malformed.
          expect(() =>
            rootMessenger.call(
              'RampsController:setSelectedToken',
              'eip155:1/slip44:.',
            ),
          ).not.toThrow();
          expect(controller.state.tokens.selected).toStrictEqual(
            ethNativeToken,
          );
        },
      );
    });
  });

  describe('getCanonicalAssetId', () => {
    const usdcToken: RampsToken = {
      assetId: 'eip155:1/erc20:0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
      chainId: 'eip155:1',
      name: 'USD Coin',
      symbol: 'USDC',
      decimals: 6,
      iconUrl: 'https://example.com/usdc.png',
      tokenSupported: true,
    };

    const ethNativeToken: RampsToken = {
      assetId: 'eip155:1/slip44:60',
      chainId: 'eip155:1',
      name: 'Ethereum',
      symbol: 'ETH',
      decimals: 18,
      iconUrl: 'https://example.com/eth.png',
      tokenSupported: true,
    };

    const polNativeToken: RampsToken = {
      assetId: 'eip155:137/slip44:966',
      chainId: 'eip155:137',
      name: 'Polygon',
      symbol: 'POL',
      decimals: 18,
      iconUrl: 'https://example.com/pol.png',
      tokenSupported: true,
    };

    const solanaToken: RampsToken = {
      assetId:
        'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/token:EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
      chainId: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
      name: 'USD Coin',
      symbol: 'USDC',
      decimals: 6,
      iconUrl: 'https://example.com/usdc-sol.png',
      tokenSupported: true,
    };

    const catalog: TokensResponse = {
      topTokens: [usdcToken, ethNativeToken],
      allTokens: [usdcToken, ethNativeToken, polNativeToken, solanaToken],
    };

    /**
     * Runs a callback with a controller whose token catalog is loaded with
     * {@link catalog}.
     *
     * @param test - Receives the constructed controller.
     * @returns The callback's result.
     */
    async function withLoadedCatalog(
      test: (controller: RampsController) => void,
    ): Promise<void> {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              tokens: createResourceState(catalog, null),
            },
          },
        },
        async ({ controller }) => test(controller),
      );
    }

    it('returns the catalog spelling for an exact match', async () => {
      await withLoadedCatalog((controller) => {
        expect(controller.getCanonicalAssetId(usdcToken.assetId)).toBe(
          usdcToken.assetId,
        );
      });
    });

    it('resolves an EVM ERC-20 id case-insensitively to the checksummed catalog spelling', async () => {
      await withLoadedCatalog((controller) => {
        expect(
          controller.getCanonicalAssetId(usdcToken.assetId.toLowerCase()),
        ).toBe(usdcToken.assetId);
        expect(
          controller.getCanonicalAssetId(
            'eip155:1/erc20:0xA0B86991C6218B36C1D19D4A2E9EB0CE3606EB48',
          ),
        ).toBe(usdcToken.assetId);
      });
    });

    it('resolves the native slip44 placeholder per chain to the catalog spelling', async () => {
      await withLoadedCatalog((controller) => {
        expect(controller.getCanonicalAssetId('eip155:1/slip44:.')).toBe(
          ethNativeToken.assetId,
        );
        expect(controller.getCanonicalAssetId('eip155:137/slip44:.')).toBe(
          polNativeToken.assetId,
        );
      });
    });

    it('resolves a drifted native slip44 reference to the chain native token', async () => {
      await withLoadedCatalog((controller) => {
        // A numeric coin type that disagrees with the catalog still resolves
        // to the chain's native token, since the native branch keys off the
        // `slip44` namespace and chain, not the exact reference.
        expect(controller.getCanonicalAssetId('eip155:1/slip44:999')).toBe(
          ethNativeToken.assetId,
        );
      });
    });

    it('returns undefined for a native id on a chain not in the catalog', async () => {
      await withLoadedCatalog((controller) => {
        expect(
          controller.getCanonicalAssetId('eip155:999/slip44:.'),
        ).toBeUndefined();
      });
    });

    it('returns undefined for a non-matching ERC-20 id', async () => {
      await withLoadedCatalog((controller) => {
        expect(
          controller.getCanonicalAssetId(
            'eip155:1/erc20:0xdAC17F958D2ee523a2206206994597C13D831ec7',
          ),
        ).toBeUndefined();
      });
    });

    it('is case-sensitive for non-EVM assets', async () => {
      await withLoadedCatalog((controller) => {
        // Exact (checksum-equal) match resolves.
        expect(controller.getCanonicalAssetId(solanaToken.assetId)).toBe(
          solanaToken.assetId,
        );
        // A case-changed Solana reference is a different address and is not
        // resolved. The controller is deliberately stricter than the old
        // mobile util, which folded case for every asset.
        expect(
          controller.getCanonicalAssetId(solanaToken.assetId.toLowerCase()),
        ).toBeUndefined();
      });
    });

    it('returns undefined for a structurally malformed id', async () => {
      await withLoadedCatalog((controller) => {
        expect(
          controller.getCanonicalAssetId('not-a-caip-asset-id'),
        ).toBeUndefined();
        expect(
          controller.getCanonicalAssetId('eip155:1/slip44:'),
        ).toBeUndefined();
        expect(controller.getCanonicalAssetId('')).toBeUndefined();
      });
    });

    it('returns undefined when the token catalog is not loaded', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
            },
          },
        },
        async ({ controller }) => {
          expect(
            controller.getCanonicalAssetId(usdcToken.assetId),
          ).toBeUndefined();
          // Malformed ids are undefined regardless of load state.
          expect(
            controller.getCanonicalAssetId('not-a-caip-asset-id'),
          ).toBeUndefined();
        },
      );
    });

    it('is exposed as a messenger action', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              tokens: createResourceState(catalog, null),
            },
          },
        },
        async ({ rootMessenger }) => {
          expect(
            rootMessenger.call(
              'RampsController:getCanonicalAssetId',
              'eip155:1/slip44:.',
            ),
          ).toBe(ethNativeToken.assetId);
        },
      );
    });
  });

  describe('getTokens', () => {
    const mockTokens: TokensResponse = {
      topTokens: [
        {
          assetId: 'eip155:1/erc20:0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
          chainId: 'eip155:1',
          name: 'USD Coin',
          symbol: 'USDC',
          decimals: 6,
          iconUrl: 'https://example.com/usdc.png',
          tokenSupported: true,
        },
      ],
      allTokens: [
        {
          assetId: 'eip155:1/erc20:0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
          chainId: 'eip155:1',
          name: 'USD Coin',
          symbol: 'USDC',
          decimals: 6,
          iconUrl: 'https://example.com/usdc.png',
          tokenSupported: true,
        },
        {
          assetId: 'eip155:1/erc20:0xdAC17F958D2ee523a2206206994597C13D831ec7',
          chainId: 'eip155:1',
          name: 'Tether USD',
          symbol: 'USDT',
          decimals: 6,
          iconUrl: 'https://example.com/usdt.png',
          tokenSupported: true,
        },
      ],
    };

    it('fetches tokens from the service', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'RampsService:getTokens',
          async (
            _region: string,
            _action?: 'buy' | 'sell',
            _options?: { provider?: string | string[] },
          ) => mockTokens,
        );

        expect(controller.state.tokens.data).toBeNull();

        const tokens = await rootMessenger.call(
          'RampsController:getTokens',
          'us-ca',
          'buy',
        );

        expect(tokens).toMatchInlineSnapshot(`
          {
            "allTokens": [
              {
                "assetId": "eip155:1/erc20:0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
                "chainId": "eip155:1",
                "decimals": 6,
                "iconUrl": "https://example.com/usdc.png",
                "name": "USD Coin",
                "symbol": "USDC",
                "tokenSupported": true,
              },
              {
                "assetId": "eip155:1/erc20:0xdAC17F958D2ee523a2206206994597C13D831ec7",
                "chainId": "eip155:1",
                "decimals": 6,
                "iconUrl": "https://example.com/usdt.png",
                "name": "Tether USD",
                "symbol": "USDT",
                "tokenSupported": true,
              },
            ],
            "topTokens": [
              {
                "assetId": "eip155:1/erc20:0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
                "chainId": "eip155:1",
                "decimals": 6,
                "iconUrl": "https://example.com/usdc.png",
                "name": "USD Coin",
                "symbol": "USDC",
                "tokenSupported": true,
              },
            ],
          }
        `);
        expect(controller.state.tokens.data).toStrictEqual(mockTokens);
      });
    });

    it('fetches tokens with sell action', async () => {
      await withController(async ({ rootMessenger }) => {
        let receivedAction: string | undefined;
        rootMessenger.registerActionHandler(
          'RampsService:getTokens',
          async (
            _region: string,
            action?: 'buy' | 'sell',
            _options?: { provider?: string | string[] },
          ) => {
            receivedAction = action;
            return mockTokens;
          },
        );

        await rootMessenger.call('RampsController:getTokens', 'us-ca', 'sell');

        expect(receivedAction).toBe('sell');
      });
    });

    it('uses default buy action when no argument is provided', async () => {
      await withController(async ({ rootMessenger }) => {
        let receivedAction: string | undefined;
        rootMessenger.registerActionHandler(
          'RampsService:getTokens',
          async (
            _region: string,
            action?: 'buy' | 'sell',
            _options?: { provider?: string | string[] },
          ) => {
            receivedAction = action;
            return mockTokens;
          },
        );

        await rootMessenger.call('RampsController:getTokens', 'us-ca');

        expect(receivedAction).toBe('buy');
      });
    });

    it('normalizes region case when calling service', async () => {
      await withController(async ({ rootMessenger }) => {
        let receivedRegion: string | undefined;
        rootMessenger.registerActionHandler(
          'RampsService:getTokens',
          async (
            region: string,
            _action?: 'buy' | 'sell',
            _options?: { provider?: string | string[] },
          ) => {
            receivedRegion = region;
            return mockTokens;
          },
        );

        await rootMessenger.call('RampsController:getTokens', 'US-ca', 'buy');

        expect(receivedRegion).toBe('us-ca');
      });
    });

    it('creates separate cache entries for different actions', async () => {
      await withController(async ({ rootMessenger }) => {
        let callCount = 0;
        rootMessenger.registerActionHandler(
          'RampsService:getTokens',
          async (
            _region: string,
            _action?: 'buy' | 'sell',
            _options?: { provider?: string | string[] },
          ) => {
            callCount += 1;
            return mockTokens;
          },
        );

        await rootMessenger.call('RampsController:getTokens', 'us-ca', 'buy');
        await rootMessenger.call('RampsController:getTokens', 'us-ca', 'sell');

        expect(callCount).toBe(2);
      });
    });

    it('creates separate cache entries for different regions', async () => {
      await withController(async ({ rootMessenger }) => {
        let callCount = 0;
        rootMessenger.registerActionHandler(
          'RampsService:getTokens',
          async (
            _region: string,
            _action?: 'buy' | 'sell',
            _options?: { provider?: string | string[] },
          ) => {
            callCount += 1;
            return mockTokens;
          },
        );

        await rootMessenger.call('RampsController:getTokens', 'us-ca', 'buy');
        await rootMessenger.call('RampsController:getTokens', 'fr', 'buy');

        expect(callCount).toBe(2);
      });
    });

    it('uses userRegion from state when region is not provided', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('fr'),
            },
          },
        },
        async ({ rootMessenger }) => {
          let receivedRegion: string | undefined;
          rootMessenger.registerActionHandler(
            'RampsService:getTokens',
            async (
              region: string,
              _action?: 'buy' | 'sell',
              _options?: { provider?: string | string[] },
            ) => {
              receivedRegion = region;
              return mockTokens;
            },
          );

          await rootMessenger.call(
            'RampsController:getTokens',
            undefined,
            'buy',
          );

          expect(receivedRegion).toBe('fr');
        },
      );
    });

    it('throws error when region is not provided and userRegion is not set', async () => {
      await withController(async ({ rootMessenger }) => {
        await expect(
          rootMessenger.call('RampsController:getTokens', undefined, 'buy'),
        ).rejects.toThrow(
          'Region is required. Cannot proceed without valid region information.',
        );
      });
    });

    it('returns tokens for region when state has tokens (fetches and returns result)', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              tokens: createResourceState(mockTokens, null),
            },
          },
        },
        async ({ rootMessenger }) => {
          let serviceCalled = false;
          rootMessenger.registerActionHandler(
            'RampsService:getTokens',
            async () => {
              serviceCalled = true;
              return mockTokens;
            },
          );

          const result = await rootMessenger.call(
            'RampsController:getTokens',
            'us-ca',
            'buy',
          );

          expect(serviceCalled).toBe(true);
          expect(result).toStrictEqual(mockTokens);
        },
      );
    });

    it('calls service when getTokens is called with provider filter even if state has tokens', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              tokens: createResourceState(mockTokens, null),
            },
          },
        },
        async ({ rootMessenger }) => {
          let serviceCalled = false;
          rootMessenger.registerActionHandler(
            'RampsService:getTokens',
            async () => {
              serviceCalled = true;
              return mockTokens;
            },
          );

          await rootMessenger.call(
            'RampsController:getTokens',
            'us-ca',
            'buy',
            { provider: 'moonpay' },
          );

          expect(serviceCalled).toBe(true);
        },
      );
    });

    it('prefers provided region over userRegion in state', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('fr'),
            },
          },
        },
        async ({ rootMessenger }) => {
          let receivedRegion: string | undefined;
          rootMessenger.registerActionHandler(
            'RampsService:getTokens',
            async (
              region: string,
              _action?: 'buy' | 'sell',
              _options?: { provider?: string | string[] },
            ) => {
              receivedRegion = region;
              return mockTokens;
            },
          );

          await rootMessenger.call('RampsController:getTokens', 'us-ca', 'buy');

          expect(receivedRegion).toBe('us-ca');
        },
      );
    });

    it('updates tokens when userRegion matches the requested region', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'RampsService:getTokens',
            async (
              region: string,
              _action?: 'buy' | 'sell',
              _options?: { provider?: string | string[] },
            ) => {
              expect(region).toBe('us-ca');
              return mockTokens;
            },
          );

          expect(controller.state.userRegion?.regionCode).toBe('us-ca');
          expect(controller.state.tokens.data).toBeNull();

          await rootMessenger.call('RampsController:getTokens', 'US-ca');

          expect(controller.state.tokens.data).toStrictEqual(mockTokens);
        },
      );
    });

    it('does not update tokens when userRegion does not match the requested region', async () => {
      const existingTokens: TokensResponse = {
        topTokens: [
          {
            assetId: 'eip155:1/erc20:0xExisting',
            chainId: 'eip155:1',
            name: 'Existing Token',
            symbol: 'EXIST',
            decimals: 18,
            iconUrl: 'https://example.com/exist.png',
            tokenSupported: true,
          },
        ],
        allTokens: [
          {
            assetId: 'eip155:1/erc20:0xExisting',
            chainId: 'eip155:1',
            name: 'Existing Token',
            symbol: 'EXIST',
            decimals: 18,
            iconUrl: 'https://example.com/exist.png',
            tokenSupported: true,
          },
        ],
      };

      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              tokens: createResourceState(existingTokens, null),
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'RampsService:getTokens',
            async (
              region: string,
              _action?: 'buy' | 'sell',
              _options?: { provider?: string | string[] },
            ) => {
              expect(region).toBe('fr');
              return mockTokens;
            },
          );

          expect(controller.state.userRegion?.regionCode).toBe('us-ca');
          expect(controller.state.tokens.data).toStrictEqual(existingTokens);

          await rootMessenger.call('RampsController:getTokens', 'fr');

          expect(controller.state.tokens.data).toStrictEqual(existingTokens);
        },
      );
    });

    it('passes provider parameter to service', async () => {
      await withController(async ({ rootMessenger }) => {
        let receivedProvider: string | string[] | undefined;
        rootMessenger.registerActionHandler(
          'RampsService:getTokens',
          async (
            _region: string,
            _action?: 'buy' | 'sell',
            options?: { provider?: string | string[] },
          ) => {
            receivedProvider = options?.provider;
            return mockTokens;
          },
        );

        await rootMessenger.call('RampsController:getTokens', 'us-ca', 'buy', {
          provider: 'provider-id',
        });

        expect(receivedProvider).toBe('provider-id');
      });
    });

    it('creates separate cache entries for different providers', async () => {
      await withController(async ({ rootMessenger }) => {
        let callCount = 0;
        rootMessenger.registerActionHandler(
          'RampsService:getTokens',
          async (
            _region: string,
            _action?: 'buy' | 'sell',
            _options?: { provider?: string | string[] },
          ) => {
            callCount += 1;
            return mockTokens;
          },
        );

        await rootMessenger.call('RampsController:getTokens', 'us-ca', 'buy', {
          provider: 'provider-1',
        });
        await rootMessenger.call('RampsController:getTokens', 'us-ca', 'buy', {
          provider: 'provider-2',
        });

        expect(callCount).toBe(2);
      });
    });

    it('creates separate cache entries for requests with and without provider', async () => {
      await withController(async ({ rootMessenger }) => {
        let callCount = 0;
        rootMessenger.registerActionHandler(
          'RampsService:getTokens',
          async (
            _region: string,
            _action?: 'buy' | 'sell',
            _options?: { provider?: string | string[] },
          ) => {
            callCount += 1;
            return mockTokens;
          },
        );

        await rootMessenger.call('RampsController:getTokens', 'us-ca', 'buy');
        await rootMessenger.call('RampsController:getTokens', 'us-ca', 'buy', {
          provider: 'provider-1',
        });

        expect(callCount).toBe(2);
      });
    });
  });

  describe('getPaymentMethods', () => {
    const mockPaymentMethod1: PaymentMethod = {
      id: '/payments/debit-credit-card',
      paymentType: 'debit-credit-card',
      name: 'Debit or Credit',
      score: 90,
      icon: 'card',
    };

    const mockPaymentMethod2: PaymentMethod = {
      id: '/payments/venmo',
      paymentType: 'bank-transfer',
      name: 'Venmo',
      score: 95,
      icon: 'bank',
    };

    const mockPaymentMethodsResponse: PaymentMethodsResponse = {
      payments: [mockPaymentMethod1, mockPaymentMethod2],
    };

    const mockSelectedToken: RampsToken = {
      assetId: 'eip155:1/slip44:60',
      chainId: 'eip155:1',
      name: 'Ethereum',
      symbol: 'ETH',
      decimals: 18,
      iconUrl: 'https://example.com/eth.png',
      tokenSupported: true,
    };

    const mockSelectedProvider: Provider = {
      id: '/providers/stripe',
      name: 'Stripe',
      environmentType: 'PRODUCTION',
      description: 'Stripe payment provider',
      hqAddress: '123 Test St',
      links: [],
      logos: {
        light: '/assets/stripe_light.png',
        dark: '/assets/stripe_dark.png',
        height: 24,
        width: 77,
      },
    };

    it('preserves selectedPaymentMethod when it exists in the new payment methods list', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              paymentMethods: createResourceState(
                [mockPaymentMethod1, mockPaymentMethod2],
                mockPaymentMethod1,
              ),
              tokens: createResourceState(null, mockSelectedToken),
              providers: createResourceState([], mockSelectedProvider),
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'RampsService:getPaymentMethods',
            async () => mockPaymentMethodsResponse,
          );

          expect(controller.state.paymentMethods.selected).toStrictEqual(
            mockPaymentMethod1,
          );

          await rootMessenger.call(
            'RampsController:getPaymentMethods',
            'us-ca',
            {
              assetId: 'eip155:1/slip44:60',
              provider: '/providers/stripe',
            },
          );

          expect(controller.state.paymentMethods.selected).toStrictEqual(
            mockPaymentMethod1,
          );
          expect(controller.state.paymentMethods.data).toStrictEqual([
            mockPaymentMethod1,
            mockPaymentMethod2,
          ]);
        },
      );
    });

    it('resets selectedPaymentMethod to first item when it no longer exists in the new payment methods list', async () => {
      const removedPaymentMethod: PaymentMethod = {
        id: '/payments/removed-method',
        paymentType: 'removed',
        name: 'Removed Method',
        score: 50,
        icon: 'removed',
      };

      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              paymentMethods: createResourceState(
                [removedPaymentMethod],
                removedPaymentMethod,
              ),
              tokens: createResourceState(null, mockSelectedToken),
              providers: createResourceState([], mockSelectedProvider),
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'RampsService:getPaymentMethods',
            async () => mockPaymentMethodsResponse,
          );

          expect(controller.state.paymentMethods.selected).toStrictEqual(
            removedPaymentMethod,
          );

          await rootMessenger.call(
            'RampsController:getPaymentMethods',
            'us-ca',
            {
              assetId: 'eip155:1/slip44:60',
              provider: '/providers/stripe',
            },
          );

          expect(controller.state.paymentMethods.selected).toStrictEqual(
            mockPaymentMethod1,
          );
          expect(controller.state.paymentMethods.data).toStrictEqual([
            mockPaymentMethod1,
            mockPaymentMethod2,
          ]);
        },
      );
    });

    it('auto-selects first payment method when selectedPaymentMethod is null', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              paymentMethods: createResourceState([], null),
              tokens: createResourceState(null, mockSelectedToken),
              providers: createResourceState([], mockSelectedProvider),
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'RampsService:getPaymentMethods',
            async () => mockPaymentMethodsResponse,
          );

          expect(controller.state.paymentMethods.selected).toBeNull();

          await rootMessenger.call(
            'RampsController:getPaymentMethods',
            'us-ca',
            {
              assetId: 'eip155:1/slip44:60',
              provider: '/providers/stripe',
            },
          );

          expect(controller.state.paymentMethods.selected).toStrictEqual(
            mockPaymentMethod1,
          );
          expect(controller.state.paymentMethods.data).toStrictEqual([
            mockPaymentMethod1,
            mockPaymentMethod2,
          ]);
        },
      );
    });

    it('updates paymentMethods state with fetched payment methods', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              tokens: createResourceState(null, mockSelectedToken),
              providers: createResourceState([], mockSelectedProvider),
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'RampsService:getPaymentMethods',
            async () => mockPaymentMethodsResponse,
          );

          expect(controller.state.paymentMethods.data).toStrictEqual([]);

          await rootMessenger.call(
            'RampsController:getPaymentMethods',
            'us-ca',
            {
              assetId: 'eip155:1/slip44:60',
              provider: '/providers/stripe',
            },
          );

          expect(controller.state.paymentMethods.data).toStrictEqual([
            mockPaymentMethod1,
            mockPaymentMethod2,
          ]);
        },
      );
    });

    it('passes the region parameter to the service', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
            },
          },
        },
        async ({ rootMessenger }) => {
          let receivedRegion: string | undefined;
          rootMessenger.registerActionHandler(
            'RampsService:getPaymentMethods',
            async (options: {
              region: string;
              assetId: string;
              provider: string;
            }) => {
              receivedRegion = options.region;
              return mockPaymentMethodsResponse;
            },
          );

          await rootMessenger.call('RampsController:getPaymentMethods', 'fr', {
            assetId: 'eip155:1/slip44:60',
            provider: '/providers/stripe',
          });

          expect(receivedRegion).toBe('fr');
        },
      );
    });

    it('does not pass fiat to the service', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
            },
          },
        },
        async ({ rootMessenger }) => {
          let receivedOptions:
            | {
                region: string;
                assetId: string;
                provider: string;
              }
            | undefined;
          rootMessenger.registerActionHandler(
            'RampsService:getPaymentMethods',
            async (options: {
              region: string;
              assetId: string;
              provider: string;
            }) => {
              receivedOptions = options;
              return { payments: [] };
            },
          );

          await rootMessenger.call(
            'RampsController:getPaymentMethods',
            'us-ca',
            {
              assetId: 'eip155:1/slip44:60',
              provider: '/providers/stripe',
            },
          );

          expect(receivedOptions).toStrictEqual({
            region: 'us-ca',
            assetId: 'eip155:1/slip44:60',
            provider: '/providers/stripe',
          });
        },
      );
    });

    it('uses selectedToken assetId from state when assetId is not provided', async () => {
      const mockToken: RampsToken = {
        assetId: 'eip155:1/erc20:0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
        chainId: 'eip155:1',
        name: 'USD Coin',
        symbol: 'USDC',
        decimals: 6,
        iconUrl: 'https://example.com/usdc.png',
        tokenSupported: true,
      };

      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              tokens: createResourceState(null, mockToken),
            },
          },
        },
        async ({ rootMessenger }) => {
          let receivedAssetId: string | undefined;
          rootMessenger.registerActionHandler(
            'RampsService:getPaymentMethods',
            async (options: {
              region: string;
              assetId: string;
              provider: string;
            }) => {
              receivedAssetId = options.assetId;
              return { payments: [] };
            },
          );

          await rootMessenger.call(
            'RampsController:getPaymentMethods',
            'us-ca',
            {
              provider: '/providers/stripe',
            },
          );

          expect(receivedAssetId).toBe(mockToken.assetId);
        },
      );
    });

    it('uses selectedProvider id from state when provider is not provided', async () => {
      const testProvider: Provider = {
        id: '/providers/paypal-staging',
        name: 'PayPal (Staging)',
        environmentType: 'STAGING',
        description: 'Test provider',
        hqAddress: '123 Test St',
        links: [],
        logos: {
          light: '/assets/paypal_light.png',
          dark: '/assets/paypal_dark.png',
          height: 24,
          width: 77,
        },
      };

      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              providers: createResourceState([], testProvider),
            },
          },
        },
        async ({ rootMessenger }) => {
          let receivedProvider: string | undefined;
          rootMessenger.registerActionHandler(
            'RampsService:getPaymentMethods',
            async (options: {
              region: string;
              assetId: string;
              provider: string;
            }) => {
              receivedProvider = options.provider;
              return { payments: [] };
            },
          );

          await rootMessenger.call(
            'RampsController:getPaymentMethods',
            'us-ca',
            {
              assetId: 'eip155:1/slip44:60',
            },
          );

          expect(receivedProvider).toBe(testProvider.id);
        },
      );
    });

    it('uses userRegion from state when region is not provided', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('fr'),
            },
          },
        },
        async ({ rootMessenger }) => {
          let receivedRegion: string | undefined;
          rootMessenger.registerActionHandler(
            'RampsService:getPaymentMethods',
            async (options: {
              region: string;
              assetId: string;
              provider: string;
            }) => {
              receivedRegion = options.region;
              return { payments: [] };
            },
          );

          await rootMessenger.call(
            'RampsController:getPaymentMethods',
            undefined,
            {
              assetId: 'eip155:1/slip44:60',
              provider: '/providers/stripe',
            },
          );

          expect(receivedRegion).toBe('fr');
        },
      );
    });

    it('sets selectedPaymentMethod to null when empty payments list is returned and current selection is invalid', async () => {
      const removedPaymentMethod: PaymentMethod = {
        id: '/payments/removed-method',
        paymentType: 'removed',
        name: 'Removed Method',
        score: 50,
        icon: 'removed',
      };

      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              paymentMethods: createResourceState(
                [removedPaymentMethod],
                removedPaymentMethod,
              ),
              tokens: createResourceState(null, mockSelectedToken),
              providers: createResourceState([], mockSelectedProvider),
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'RampsService:getPaymentMethods',
            async () => ({ payments: [] }),
          );

          await rootMessenger.call(
            'RampsController:getPaymentMethods',
            'us-ca',
            {
              assetId: 'eip155:1/slip44:60',
              provider: '/providers/stripe',
            },
          );

          expect(controller.state.paymentMethods.selected).toBeNull();
          expect(controller.state.paymentMethods.data).toStrictEqual([]);
        },
      );
    });

    it('throws error when region is not provided and userRegion is not set', async () => {
      await withController(async ({ rootMessenger }) => {
        await expect(
          rootMessenger.call('RampsController:getPaymentMethods', undefined, {
            assetId: 'eip155:1/slip44:60',
            provider: '/providers/stripe',
          }),
        ).rejects.toThrow(
          'Region is required. Cannot proceed without valid region information.',
        );
      });
    });

    it('uses empty strings when neither options nor state has assetId or provider', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              tokens: createResourceState(null, null),
              providers: createResourceState([], null),
            },
          },
        },
        async ({ rootMessenger }) => {
          let receivedAssetId: string | undefined;
          let receivedProvider: string | undefined;
          rootMessenger.registerActionHandler(
            'RampsService:getPaymentMethods',
            async (options: {
              region: string;
              assetId: string;
              provider: string;
            }) => {
              receivedAssetId = options.assetId;
              receivedProvider = options.provider;
              return { payments: [] };
            },
          );

          await rootMessenger.call(
            'RampsController:getPaymentMethods',
            'us-ca',
          );

          expect(receivedAssetId).toBe('');
          expect(receivedProvider).toBe('');
        },
      );
    });

    it('does not update paymentMethods when selectedToken changes during request', async () => {
      const tokenA: RampsToken = {
        assetId: 'eip155:1/erc20:0xTokenA',
        chainId: 'eip155:1',
        name: 'Token A',
        symbol: 'TOKA',
        decimals: 18,
        iconUrl: 'https://example.com/toka.png',
        tokenSupported: true,
      };

      const tokenB: RampsToken = {
        assetId: 'eip155:1/erc20:0xTokenB',
        chainId: 'eip155:1',
        name: 'Token B',
        symbol: 'TOKB',
        decimals: 18,
        iconUrl: 'https://example.com/tokb.png',
        tokenSupported: true,
      };

      const paymentMethodsForTokenA: PaymentMethod[] = [
        {
          id: '/payments/token-a',
          paymentType: 'debit-credit-card',
          name: 'Payment Method for Token A',
          score: 90,
          icon: 'card',
        },
      ];

      const paymentMethodsForTokenB: PaymentMethod[] = [
        {
          id: '/payments/token-b',
          paymentType: 'bank-transfer',
          name: 'Payment Method for Token B',
          score: 95,
          icon: 'bank',
        },
      ];

      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              tokens: createResourceState(
                {
                  topTokens: [tokenA, tokenB],
                  allTokens: [tokenA, tokenB],
                },
                tokenA,
              ),
              providers: createResourceState([], null),
              paymentMethods: createResourceState([], null),
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          let resolveTokenARequest: (value: {
            payments: PaymentMethod[];
          }) => void = () => {
            // Will be replaced by Promise constructor
          };
          const tokenARequestPromise = new Promise<{
            payments: PaymentMethod[];
          }>((resolve) => {
            resolveTokenARequest = resolve;
          });

          let callCount = 0;
          rootMessenger.registerActionHandler(
            'RampsService:getPaymentMethods',
            async (options: { assetId: string }) => {
              callCount += 1;
              if (options.assetId === tokenA.assetId) {
                return tokenARequestPromise;
              }
              return { payments: paymentMethodsForTokenB };
            },
          );

          // Start a payment methods request for token A
          const tokenAPaymentMethodsPromise = rootMessenger.call(
            'RampsController:getPaymentMethods',
            'us-ca',
            {
              assetId: tokenA.assetId,
            },
          );

          // Change selected token to B (simulating user action)
          rootMessenger.call(
            'RampsController:setSelectedToken',
            tokenB.assetId,
          );

          // Start a second request for token B (simulating React Query)
          const tokenBPaymentMethodsPromise = rootMessenger.call(
            'RampsController:getPaymentMethods',
            'us-ca',
            {
              assetId: tokenB.assetId,
            },
          );

          // Token A's request resolves after token B is selected
          resolveTokenARequest({ payments: paymentMethodsForTokenA });
          await tokenAPaymentMethodsPromise;
          await tokenBPaymentMethodsPromise;
          await new Promise((resolve) => setTimeout(resolve, 10));

          // Token A's results should be discarded since token B is now selected
          expect(controller.state.tokens.selected).toStrictEqual(tokenB);
          expect(controller.state.paymentMethods.data).toStrictEqual(
            paymentMethodsForTokenB,
          );
          expect(callCount).toBe(2);
        },
      );
    });

    it('does not update paymentMethods when selectedProvider changes during request', async () => {
      const providerA: Provider = {
        id: '/providers/provider-a',
        name: 'Provider A',
        environmentType: 'STAGING',
        description: 'Provider A description',
        hqAddress: '123 Provider A St',
        links: [],
        logos: {
          light: '/assets/provider_a_light.png',
          dark: '/assets/provider_a_dark.png',
          height: 24,
          width: 77,
        },
      };

      const providerB: Provider = {
        id: '/providers/provider-b',
        name: 'Provider B',
        environmentType: 'STAGING',
        description: 'Provider B description',
        hqAddress: '456 Provider B St',
        links: [],
        logos: {
          light: '/assets/provider_b_light.png',
          dark: '/assets/provider_b_dark.png',
          height: 24,
          width: 77,
        },
      };

      const paymentMethodsForProviderA: PaymentMethod[] = [
        {
          id: '/payments/provider-a',
          paymentType: 'debit-credit-card',
          name: 'Payment Method for Provider A',
          score: 90,
          icon: 'card',
        },
      ];

      const paymentMethodsForProviderB: PaymentMethod[] = [
        {
          id: '/payments/provider-b',
          paymentType: 'bank-transfer',
          name: 'Payment Method for Provider B',
          score: 95,
          icon: 'bank',
        },
      ];

      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              tokens: createResourceState(null, null),
              providers: createResourceState([providerA, providerB], providerA),
              paymentMethods: createResourceState([], null),
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          let resolveProviderARequest: (value: {
            payments: PaymentMethod[];
          }) => void = () => {
            // Will be replaced by Promise constructor
          };
          const providerARequestPromise = new Promise<{
            payments: PaymentMethod[];
          }>((resolve) => {
            resolveProviderARequest = resolve;
          });

          let callCount = 0;
          rootMessenger.registerActionHandler(
            'RampsService:getPaymentMethods',
            async (options: { provider: string }) => {
              callCount += 1;
              if (options.provider === providerA.id) {
                return providerARequestPromise;
              }
              return { payments: paymentMethodsForProviderB };
            },
          );

          // Start a payment methods request for provider A
          const providerAPaymentMethodsPromise = rootMessenger.call(
            'RampsController:getPaymentMethods',
            'us-ca',
            {
              provider: providerA.id,
            },
          );

          // Change selected provider to B (simulating user action)
          rootMessenger.call(
            'RampsController:setSelectedProvider',
            providerB.id,
          );

          // Start a second request for provider B (simulating React Query)
          const providerBPaymentMethodsPromise = rootMessenger.call(
            'RampsController:getPaymentMethods',
            'us-ca',
            {
              provider: providerB.id,
            },
          );

          // Provider A's request resolves after provider B is selected
          resolveProviderARequest({ payments: paymentMethodsForProviderA });
          await providerAPaymentMethodsPromise;
          await providerBPaymentMethodsPromise;
          await new Promise((resolve) => setTimeout(resolve, 10));

          // Provider A's results should be discarded since provider B is now selected
          expect(controller.state.providers.selected).toStrictEqual(providerB);
          expect(controller.state.paymentMethods.data).toStrictEqual(
            paymentMethodsForProviderB,
          );
          expect(callCount).toBe(2);
        },
      );
    });

    it('updates paymentMethods when selectedToken and selectedProvider match the request', async () => {
      const token: RampsToken = {
        assetId: 'eip155:1/erc20:0xToken',
        chainId: 'eip155:1',
        name: 'Token',
        symbol: 'TOK',
        decimals: 18,
        iconUrl: 'https://example.com/tok.png',
        tokenSupported: true,
      };

      const provider: Provider = {
        id: '/providers/test-provider',
        name: 'Test Provider',
        environmentType: 'STAGING',
        description: 'Test provider',
        hqAddress: '123 Test St',
        links: [],
        logos: {
          light: '/assets/test_light.png',
          dark: '/assets/test_dark.png',
          height: 24,
          width: 77,
        },
      };

      const newPaymentMethods: PaymentMethod[] = [
        {
          id: '/payments/new',
          paymentType: 'debit-credit-card',
          name: 'New Payment Method',
          score: 95,
          icon: 'card',
        },
      ];

      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us-ca'),
              tokens: createResourceState(null, token),
              providers: createResourceState([], provider),
              paymentMethods: createResourceState([], null),
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'RampsService:getPaymentMethods',
            async () => ({ payments: newPaymentMethods }),
          );

          await rootMessenger.call(
            'RampsController:getPaymentMethods',
            'us-ca',
            {
              assetId: token.assetId,
              provider: provider.id,
            },
          );

          expect(controller.state.tokens.selected).toStrictEqual(token);
          expect(controller.state.providers.selected).toStrictEqual(provider);
          expect(controller.state.paymentMethods.data).toStrictEqual(
            newPaymentMethods,
          );
        },
      );
    });
  });

  describe('getPaymentMethodsForContext', () => {
    const DEPOSIT_ASSET = 'eip155:1/erc20:0xmusd';
    const BUY_ASSET = 'eip155:1/slip44:60';
    const NATIVE = '/providers/transak-native';
    const MOONPAY = '/providers/moonpay';
    const REVOLUT = '/providers/revolut';

    // A Buy-scoped method. TRAM-3838: it must never surface for a deposit
    // asset, on any provider-resolution path.
    const buyOnlyMethod: PaymentMethod = {
      id: '/payments/revolut-pay',
      paymentType: 'revolut-pay',
      name: 'Revolut Pay',
      score: 50,
      icon: 'revolut',
    };
    const cardMethod: PaymentMethod = {
      id: '/payments/debit-credit-card',
      paymentType: 'debit-credit-card',
      name: 'Card',
      score: 90,
      icon: 'card',
    };
    // Stands in for a pre-existing Buy catalog selection.
    const buySelectedMethod: PaymentMethod = {
      id: '/payments/buy-selected',
      paymentType: 'buy-selected',
      name: 'Buy Selected',
      score: 1,
      icon: 'buy',
    };

    const depositToken: RampsToken = {
      assetId: 'eip155:1/erc20:0xMUSD',
      chainId: 'eip155:1',
      name: 'Deposit Token',
      symbol: 'DEP',
      decimals: 18,
      iconUrl: 'https://example.com/deposit.png',
      tokenSupported: true,
    };
    const tokenCatalog: TokensResponse = {
      topTokens: [depositToken],
      allTokens: [depositToken, { ...depositToken, assetId: BUY_ASSET }],
    };

    const buildProvider = (
      id: string,
      type: 'native' | 'aggregator',
      assets: string[],
    ): Provider =>
      createMockProvider({
        id,
        name: id,
        type,
        supportedCryptoCurrencies: Object.fromEntries(
          assets.map((assetId) => [assetId, true]),
        ),
      });

    const native = buildProvider(NATIVE, 'native', [DEPOSIT_ASSET]);
    const moonpay = buildProvider(MOONPAY, 'aggregator', [DEPOSIT_ASSET]);
    const revolut = buildProvider(REVOLUT, 'aggregator', [DEPOSIT_ASSET]);
    const moonpayBuyOnly = buildProvider(MOONPAY, 'aggregator', [BUY_ASSET]);
    const revolutBuyOnly = buildProvider(REVOLUT, 'aggregator', [BUY_ASSET]);

    type ContextOverrides = {
      regionCode?: string | null;
      countries?: boolean;
      selectedToken?: RampsToken | null;
      providers?: Provider[];
      selectedProvider?: Provider | null;
    };

    // Region, selected token and selected provider all match the context the
    // tests request, so a test names only the field it varies.
    const withContext = async (
      {
        regionCode = 'us-ca',
        countries = false,
        selectedToken = depositToken,
        providers = [],
        selectedProvider = null,
      }: ContextOverrides,
      testFunction: WithControllerCallback<void>,
    ): Promise<void> =>
      withController(
        {
          options: {
            state: {
              ...(countries && {
                countries: createResourceState(createMockCountries()),
              }),
              ...(regionCode !== null && {
                userRegion: { ...createMockUserRegion('us-ca'), regionCode },
              }),
              tokens: createResourceState(tokenCatalog, selectedToken),
              providers: createResourceState(providers, selectedProvider),
              paymentMethods: createResourceState(
                [buySelectedMethod],
                buySelectedMethod,
              ),
            },
          },
        },
        testFunction,
      );

    // Answers immediately and records the provider id of every request.
    const stubPaymentMethods = (
      rootMessenger: RootMessenger,
      byProvider: (providerId: string) => PaymentMethod[] = () => [cardMethod],
    ): string[] => {
      const requested: string[] = [];
      rootMessenger.registerActionHandler(
        'RampsService:getPaymentMethods',
        async (params: { provider?: string }) => {
          requested.push(params.provider ?? '');
          return { payments: byProvider(params.provider ?? '') };
        },
      );
      return requested;
    };

    // Holds every request open until the test settles it by key, so controller
    // mutations can interleave with in-flight requests.
    const deferPaymentMethods = (
      rootMessenger: RootMessenger,
      keyOf: (params: { region: string; provider?: string }) => string = (
        params,
      ) => params.provider ?? '',
    ): ((key: string, payments: PaymentMethod[]) => void) => {
      const resolvers = new Map<
        string,
        (value: { payments: PaymentMethod[] }) => void
      >();
      rootMessenger.registerActionHandler(
        'RampsService:getPaymentMethods',
        async (params: { region: string; provider?: string }) =>
          new Promise<{ payments: PaymentMethod[] }>((resolve) => {
            resolvers.set(keyOf(params), resolve);
          }),
      );
      return (key, payments) => resolvers.get(key)?.({ payments });
    };

    const expectBuyCatalogIntact = (controller: RampsController): void => {
      expect(controller.state.paymentMethods.data).toStrictEqual([
        buySelectedMethod,
      ]);
      expect(controller.state.paymentMethods.selected).toStrictEqual(
        buySelectedMethod,
      );
    };

    const headlessOptions = {
      assetId: DEPOSIT_ASSET,
      region: 'us-ca',
      autoSelectProvider: true,
      restrictToKnownOrNativeProviders: true,
    } as const;

    const writeOptions = {
      assetId: DEPOSIT_ASSET,
      region: 'us-ca',
      providers: [MOONPAY],
      updateState: true,
    };

    it.each([
      {
        name: 'flag off resolves only the restricted/native provider',
        flags: { [MONEY_HEADLESS_ALL_PROVIDERS_FLAG_KEY]: false },
        // The selected Buy provider does not serve the deposit asset, so the
        // restricted resolver must fall through to native rather than use it.
        providers: [native, moonpayBuyOnly],
        selectedProvider: moonpayBuyOnly,
        expected: [NATIVE],
      },
      {
        name: 'flag on without an allowlist fans out to supporting providers',
        flags: { [MONEY_HEADLESS_ALL_PROVIDERS_FLAG_KEY]: true },
        providers: [native, moonpay, revolutBuyOnly],
        selectedProvider: revolutBuyOnly,
        expected: [NATIVE, MOONPAY],
      },
      {
        name: 'flag on with an allowlist keeps supporting intersect allowlist',
        flags: {
          [MONEY_HEADLESS_ALL_PROVIDERS_FLAG_KEY]: {
            enabled: true,
            featureVersion: '1',
            providerIds: ['moonpay'],
          },
        },
        providers: [native, moonpay, revolut],
        selectedProvider: null,
        expected: [MOONPAY],
      },
    ])(
      'auto-selection: $name, with no Buy-only method leaking in',
      async ({ flags, providers, selectedProvider, expected }) => {
        await withContext(
          { providers, selectedProvider },
          async ({ controller, rootMessenger }) => {
            rootMessenger.registerActionHandler(
              'RemoteFeatureFlagController:getState',
              () => ({ remoteFeatureFlags: flags, cacheTimestamp: 0 }),
            );
            // Only a Buy-scoped provider would serve buyOnlyMethod.
            const requested = stubPaymentMethods(rootMessenger, (providerId) =>
              [MOONPAY, NATIVE].includes(providerId)
                ? [cardMethod]
                : [buyOnlyMethod],
            );

            const result =
              await controller.getPaymentMethodsForContext(headlessOptions);

            expect(requested.sort()).toStrictEqual([...expected].sort());
            expect(result.providerIds.sort()).toStrictEqual(
              [...expected].sort(),
            );
            // TRAM-3838: no Buy-only method, and the fan-out is deduped by
            // canonical id rather than repeating the shared card per provider.
            expect(result.methods).toStrictEqual([cardMethod]);
            // Request-only by default: the Buy catalog is never touched.
            expectBuyCatalogIntact(controller);
          },
        );
      },
    );

    it.each([
      {
        name: 'the selected provider changes',
        providers: [moonpay, revolut],
        mutate: async (controller: RampsController): Promise<void> =>
          controller.setSelectedProvider(revolut),
      },
      {
        name: 'the selected token changes',
        providers: [moonpay],
        mutate: async (controller: RampsController): Promise<void> =>
          controller.setSelectedToken(BUY_ASSET),
      },
      {
        name: 'the region changes',
        providers: [moonpay],
        mutate: async (controller: RampsController): Promise<void> => {
          await controller.setUserRegion('fr');
          controller.setSelectedPaymentMethod(buySelectedMethod);
        },
      },
    ])(
      'an in-flight stateful request does not commit after $name',
      async ({ providers, mutate }) => {
        await withContext(
          { countries: true, providers, selectedProvider: providers[0] },
          async ({ controller, rootMessenger }) => {
            const resolvePaymentMethods = deferPaymentMethods(rootMessenger);

            const request =
              controller.getPaymentMethodsForContext(writeOptions);
            await Promise.resolve();
            await mutate(controller);
            resolvePaymentMethods(MOONPAY, [cardMethod]);
            await request;

            expect(controller.state.paymentMethods.data).not.toContainEqual(
              cardMethod,
            );
            expect(controller.state.paymentMethods.selected).toStrictEqual(
              buySelectedMethod,
            );
          },
        );
      },
    );

    it('does not let an older region overwrite repopulated matching state', async () => {
      const frenchMethod: PaymentMethod = {
        ...cardMethod,
        id: '/payments/french-card',
      };

      await withContext(
        { countries: true, providers: [moonpay], selectedProvider: moonpay },
        async ({ controller, rootMessenger }) => {
          const resolveForRegion = deferPaymentMethods(
            rootMessenger,
            ({ region }) => region,
          );
          rootMessenger.registerActionHandler(
            'RampsService:getTokens',
            async () => tokenCatalog,
          );
          rootMessenger.registerActionHandler(
            'RampsService:getProviders',
            async () => ({ providers: [moonpay] }),
          );

          const usRequest =
            controller.getPaymentMethodsForContext(writeOptions);
          await Promise.resolve();

          // Move the whole context to a new region and repopulate it.
          await controller.setUserRegion('fr');
          await controller.getTokens('fr', 'buy', { forceRefresh: true });
          controller.setSelectedToken(depositToken.assetId);
          await controller.getProviders('fr', { forceRefresh: true });
          controller.setSelectedProvider(moonpay);

          const frRequest = controller.getPaymentMethodsForContext({
            ...writeOptions,
            region: 'fr',
          });
          await Promise.resolve();
          resolveForRegion('fr', [frenchMethod]);
          await frRequest;
          // The matching request commits; this is the only write assertion.
          expect(controller.state.paymentMethods.data).toStrictEqual([
            frenchMethod,
          ]);

          // The stale US request returns last and must not clobber FR.
          resolveForRegion('us-ca', [cardMethod]);
          await usRequest;

          expect(controller.state.paymentMethods.data).toStrictEqual([
            frenchMethod,
          ]);
          expect(controller.state.paymentMethods.selected).toStrictEqual(
            frenchMethod,
          );
        },
      );
    });

    it('throws before fetching when updateState resolves more than one provider', async () => {
      await withContext(
        { providers: [moonpay, revolut], selectedProvider: moonpay },
        async ({ controller, rootMessenger }) => {
          const requested = stubPaymentMethods(rootMessenger);

          await expect(
            controller.getPaymentMethodsForContext({
              ...writeOptions,
              providers: [MOONPAY, REVOLUT],
            }),
          ).rejects.toThrow(
            'getPaymentMethodsForContext cannot write paymentMethods state for 2 resolved providers.',
          );
          expect(requested).toStrictEqual([]);
          expectBuyCatalogIntact(controller);
        },
      );
    });

    it('returns nothing when no provider resolves, and clears state on write', async () => {
      await withContext({}, async ({ controller }) => {
        const empty = { methods: [], selected: null, providerIds: [] };

        expect(
          await controller.getPaymentMethodsForContext({
            assetId: DEPOSIT_ASSET,
            region: 'us-ca',
          }),
        ).toStrictEqual(empty);
        expectBuyCatalogIntact(controller);

        expect(
          await controller.getPaymentMethodsForContext({
            assetId: DEPOSIT_ASSET,
            region: 'us-ca',
            updateState: true,
          }),
        ).toStrictEqual(empty);
        expect(controller.state.paymentMethods.data).toStrictEqual([]);
        expect(controller.state.paymentMethods.selected).toBeNull();
      });
    });

    // No current mobile caller reaches this path (Buy passes explicit
    // `providers`), so this is the only cover for the documented UB2 fallback.
    it('uses providers.selected when the resolution flags are omitted', async () => {
      await withContext(
        { providers: [moonpay, revolut], selectedProvider: moonpay },
        async ({ controller, rootMessenger }) => {
          const requested = stubPaymentMethods(rootMessenger);

          const result = await controller.getPaymentMethodsForContext({
            assetId: DEPOSIT_ASSET,
            region: 'us-ca',
          });

          expect(requested).toStrictEqual([MOONPAY]);
          expect(result.providerIds).toStrictEqual([MOONPAY]);
          expectBuyCatalogIntact(controller);
        },
      );
    });

    it('exposes the method on the messenger', async () => {
      await withContext(
        { providers: [moonpay], selectedProvider: moonpay },
        async ({ messenger, rootMessenger }) => {
          stubPaymentMethods(rootMessenger);

          const result = await messenger.call(
            'RampsController:getPaymentMethodsForContext',
            { assetId: DEPOSIT_ASSET, region: 'us-ca', providers: [MOONPAY] },
          );

          expect(result.methods).toStrictEqual([cardMethod]);
        },
      );
    });
  });

  describe('setSelectedPaymentMethod', () => {
    const mockPaymentMethod: PaymentMethod = {
      id: '/payments/debit-credit-card',
      paymentType: 'debit-credit-card',
      name: 'Debit or Credit',
      score: 90,
      icon: 'card',
    };

    it('sets the selected payment method by ID', async () => {
      await withController(
        {
          options: {
            state: {
              paymentMethods: createResourceState([mockPaymentMethod], null),
            },
          },
        },
        ({ controller, rootMessenger }) => {
          expect(controller.state.paymentMethods.selected).toBeNull();

          rootMessenger.call(
            'RampsController:setSelectedPaymentMethod',
            mockPaymentMethod.id,
          );

          expect(controller.state.paymentMethods.selected).toStrictEqual(
            mockPaymentMethod,
          );
        },
      );
    });

    it('clears the selected payment method when null is passed', async () => {
      await withController(
        {
          options: {
            state: {
              paymentMethods: createResourceState(
                [mockPaymentMethod],
                mockPaymentMethod,
              ),
            },
          },
        },
        ({ controller, rootMessenger }) => {
          expect(controller.state.paymentMethods.selected).toStrictEqual(
            mockPaymentMethod,
          );

          rootMessenger.call(
            'RampsController:setSelectedPaymentMethod',
            undefined,
          );

          expect(controller.state.paymentMethods.selected).toBeNull();
        },
      );
    });

    it('sets selected payment method from a full PaymentMethod object without state lookup', async () => {
      await withController(({ controller, rootMessenger }) => {
        // paymentMethods.data is empty — full object bypasses lookup
        rootMessenger.call(
          'RampsController:setSelectedPaymentMethod',
          mockPaymentMethod,
        );
        expect(controller.state.paymentMethods.selected).toStrictEqual(
          mockPaymentMethod,
        );
      });
    });

    it('sets selected to null when payment methods are not loaded and ID is passed', async () => {
      await withController(({ controller, rootMessenger }) => {
        rootMessenger.call(
          'RampsController:setSelectedPaymentMethod',
          mockPaymentMethod.id,
        );
        expect(controller.state.paymentMethods.selected).toBeNull();
      });
    });

    it('sets selected to null when payment method ID is not found', async () => {
      await withController(
        {
          options: {
            state: {
              paymentMethods: createResourceState([mockPaymentMethod], null),
            },
          },
        },
        ({ controller, rootMessenger }) => {
          rootMessenger.call(
            'RampsController:setSelectedPaymentMethod',
            '/payments/nonexistent',
          );
          expect(controller.state.paymentMethods.selected).toBeNull();
        },
      );
    });
  });

  describe('getQuotes', () => {
    const mockQuotesResponse: QuotesResponse = {
      success: [
        {
          provider: '/providers/moonpay',
          quote: {
            amountIn: 100,
            amountOut: '0.05',
            paymentMethod: '/payments/debit-credit-card',
            amountOutInFiat: 98,
          },
          metadata: {
            reliability: 95,
            tags: {
              isBestRate: true,
              isMostReliable: false,
            },
          },
        },
      ],
      sorted: [
        {
          sortBy: 'price',
          ids: ['/providers/moonpay'],
        },
      ],
      error: [],
      customActions: [],
    };

    it('fetches quotes from the service', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us'),
              paymentMethods: createResourceState(
                [
                  {
                    id: '/payments/debit-credit-card',
                    paymentType: 'debit-credit-card',
                    name: 'Debit or Credit',
                    score: 90,
                    icon: 'card',
                  },
                ],
                null,
              ),
            },
          },
        },
        async ({ rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'RampsService:getQuotes',
            async () => mockQuotesResponse,
          );

          const result = await rootMessenger.call('RampsController:getQuotes', {
            assetId: 'eip155:1/slip44:60',
            amount: 100,
            walletAddress: '0x1234567890abcdef1234567890abcdef12345678',
          });

          expect(result.success).toHaveLength(1);
          expect(result.success[0]?.provider).toBe('/providers/moonpay');
        },
      );
    });

    it('uses selected token assetId from state when assetId option is not provided', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us'),
              tokens: createResourceState(
                { topTokens: [], allTokens: [] },
                {
                  assetId: 'eip155:1/slip44:60',
                  chainId: 'eip155:1',
                  name: 'Ethereum',
                  symbol: 'ETH',
                  decimals: 18,
                  iconUrl: 'https://example.com/eth.png',
                  tokenSupported: true,
                },
              ),
              paymentMethods: createResourceState(
                [
                  {
                    id: '/payments/debit-credit-card',
                    paymentType: 'debit-credit-card',
                    name: 'Debit or Credit',
                    score: 90,
                    icon: 'card',
                  },
                ],
                null,
              ),
            },
          },
        },
        async ({ rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'RampsService:getQuotes',
            async (params) => {
              expect(params.assetId).toBe('eip155:1/slip44:60');
              return mockQuotesResponse;
            },
          );

          const result = await rootMessenger.call('RampsController:getQuotes', {
            amount: 100,
            walletAddress: '0x1234567890abcdef1234567890abcdef12345678',
          });

          expect(result.success).toHaveLength(1);
        },
      );
    });

    it('uses userRegion from state when not provided', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us'),
              paymentMethods: createResourceState(
                [
                  {
                    id: '/payments/debit-credit-card',
                    paymentType: 'debit-credit-card',
                    name: 'Debit or Credit',
                    score: 90,
                    icon: 'card',
                  },
                ],
                null,
              ),
            },
          },
        },
        async ({ rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'RampsService:getQuotes',
            async (params) => {
              expect(params.region).toBe('us');
              expect(params.fiat).toBe('usd');
              return mockQuotesResponse;
            },
          );

          await rootMessenger.call('RampsController:getQuotes', {
            assetId: 'eip155:1/slip44:60',
            amount: 100,
            walletAddress: '0x1234567890abcdef1234567890abcdef12345678',
          });
        },
      );
    });

    it('throws when region is not provided and not in state', async () => {
      await withController(async ({ rootMessenger }) => {
        await expect(
          rootMessenger.call('RampsController:getQuotes', {
            assetId: 'eip155:1/slip44:60',
            amount: 100,
            walletAddress: '0x1234567890abcdef1234567890abcdef12345678',
            paymentMethods: ['/payments/debit-credit-card'],
          }),
        ).rejects.toThrow('Region is required');
      });
    });

    it('throws when fiat is not provided and not in state', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: {
                country: {
                  isoCode: 'US',
                  name: 'United States',
                  flag: '🇺🇸',
                  currency: '',
                  phone: { prefix: '+1', placeholder: '', template: '' },
                  supported: { buy: true, sell: true },
                },
                state: null,
                regionCode: 'us',
              },
            },
          },
        },
        async ({ rootMessenger }) => {
          await expect(
            rootMessenger.call('RampsController:getQuotes', {
              assetId: 'eip155:1/slip44:60',
              amount: 100,
              walletAddress: '0x1234567890abcdef1234567890abcdef12345678',
              paymentMethods: ['/payments/debit-credit-card'],
            }),
          ).rejects.toThrow('Fiat currency is required');
        },
      );
    });

    it('throws when payment methods are not provided and not in state', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us'),
              paymentMethods: createResourceState([], null),
            },
          },
        },
        async ({ rootMessenger }) => {
          await expect(
            rootMessenger.call('RampsController:getQuotes', {
              assetId: 'eip155:1/slip44:60',
              amount: 100,
              walletAddress: '0x1234567890abcdef1234567890abcdef12345678',
            }),
          ).rejects.toThrow('Payment methods are required');
        },
      );
    });

    it('throws when amount is not a positive finite number', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us'),
              paymentMethods: createResourceState(
                [
                  {
                    id: '/payments/debit-credit-card',
                    paymentType: 'debit-credit-card',
                    name: 'Debit or Credit',
                    score: 90,
                    icon: 'card',
                  },
                ],
                null,
              ),
            },
          },
        },
        async ({ rootMessenger }) => {
          await expect(
            rootMessenger.call('RampsController:getQuotes', {
              assetId: 'eip155:1/slip44:60',
              amount: 0,
              walletAddress: '0x1234567890abcdef1234567890abcdef12345678',
            }),
          ).rejects.toThrow('Amount must be a positive finite number');

          await expect(
            rootMessenger.call('RampsController:getQuotes', {
              assetId: 'eip155:1/slip44:60',
              amount: -100,
              walletAddress: '0x1234567890abcdef1234567890abcdef12345678',
            }),
          ).rejects.toThrow('Amount must be a positive finite number');

          await expect(
            rootMessenger.call('RampsController:getQuotes', {
              assetId: 'eip155:1/slip44:60',
              amount: Infinity,
              walletAddress: '0x1234567890abcdef1234567890abcdef12345678',
            }),
          ).rejects.toThrow('Amount must be a positive finite number');
        },
      );
    });

    it('throws when assetId is empty', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us'),
              paymentMethods: createResourceState(
                [
                  {
                    id: '/payments/debit-credit-card',
                    paymentType: 'debit-credit-card',
                    name: 'Debit or Credit',
                    score: 90,
                    icon: 'card',
                  },
                ],
                null,
              ),
            },
          },
        },
        async ({ rootMessenger }) => {
          await expect(
            rootMessenger.call('RampsController:getQuotes', {
              assetId: '',
              amount: 100,
              walletAddress: '0x1234567890abcdef1234567890abcdef12345678',
            }),
          ).rejects.toThrow('assetId is required');

          await expect(
            rootMessenger.call('RampsController:getQuotes', {
              assetId: '   ',
              amount: 100,
              walletAddress: '0x1234567890abcdef1234567890abcdef12345678',
            }),
          ).rejects.toThrow('assetId is required');
        },
      );
    });

    it('throws when assetId is not provided and no token is selected', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us'),
              paymentMethods: createResourceState(
                [
                  {
                    id: '/payments/debit-credit-card',
                    paymentType: 'debit-credit-card',
                    name: 'Debit or Credit',
                    score: 90,
                    icon: 'card',
                  },
                ],
                null,
              ),
            },
          },
        },
        async ({ rootMessenger }) => {
          await expect(
            rootMessenger.call('RampsController:getQuotes', {
              amount: 100,
              walletAddress: '0x1234567890abcdef1234567890abcdef12345678',
            }),
          ).rejects.toThrow('assetId is required');
        },
      );
    });

    it('throws when walletAddress is empty', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us'),
              paymentMethods: createResourceState(
                [
                  {
                    id: '/payments/debit-credit-card',
                    paymentType: 'debit-credit-card',
                    name: 'Debit or Credit',
                    score: 90,
                    icon: 'card',
                  },
                ],
                null,
              ),
            },
          },
        },
        async ({ rootMessenger }) => {
          await expect(
            rootMessenger.call('RampsController:getQuotes', {
              assetId: 'eip155:1/slip44:60',
              amount: 100,
              walletAddress: '',
            }),
          ).rejects.toThrow('walletAddress is required');

          await expect(
            rootMessenger.call('RampsController:getQuotes', {
              assetId: 'eip155:1/slip44:60',
              amount: 100,
              walletAddress: '   ',
            }),
          ).rejects.toThrow('walletAddress is required');
        },
      );
    });

    it('caches quotes response', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us'),
              paymentMethods: createResourceState(
                [
                  {
                    id: '/payments/debit-credit-card',
                    paymentType: 'debit-credit-card',
                    name: 'Debit or Credit',
                    score: 90,
                    icon: 'card',
                  },
                ],
                null,
              ),
            },
          },
        },
        async ({ rootMessenger }) => {
          let callCount = 0;
          rootMessenger.registerActionHandler(
            'RampsService:getQuotes',
            async () => {
              callCount += 1;
              return mockQuotesResponse;
            },
          );

          await rootMessenger.call('RampsController:getQuotes', {
            assetId: 'eip155:1/slip44:60',
            amount: 100,
            walletAddress: '0x1234567890abcdef1234567890abcdef12345678',
          });
          await rootMessenger.call('RampsController:getQuotes', {
            assetId: 'eip155:1/slip44:60',
            amount: 100,
            walletAddress: '0x1234567890abcdef1234567890abcdef12345678',
          });

          expect(callCount).toBe(1);
        },
      );
    });

    it('accepts explicit region and fiat parameters', async () => {
      await withController(async ({ rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'RampsService:getQuotes',
          async (params) => {
            expect(params.region).toBe('fr');
            expect(params.fiat).toBe('eur');
            return mockQuotesResponse;
          },
        );

        await rootMessenger.call('RampsController:getQuotes', {
          region: 'fr',
          fiat: 'eur',
          assetId: 'eip155:1/slip44:60',
          amount: 100,
          walletAddress: '0x1234567890abcdef1234567890abcdef12345678',
          paymentMethods: ['/payments/debit-credit-card'],
        });
      });
    });

    it('trims assetId and walletAddress before sending to service', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us'),
              paymentMethods: createResourceState(
                [
                  {
                    id: '/payments/debit-credit-card',
                    paymentType: 'debit-credit-card',
                    name: 'Debit or Credit',
                    score: 90,
                    icon: 'card',
                  },
                ],
                null,
              ),
            },
          },
        },
        async ({ rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'RampsService:getQuotes',
            async (params) => {
              expect(params.assetId).toBe('eip155:1/slip44:60');
              expect(params.walletAddress).toBe(
                '0x1234567890abcdef1234567890abcdef12345678',
              );
              return mockQuotesResponse;
            },
          );

          await rootMessenger.call('RampsController:getQuotes', {
            assetId: '  eip155:1/slip44:60  ',
            amount: 100,
            walletAddress: '  0x1234567890abcdef1234567890abcdef12345678  ',
          });
        },
      );
    });

    it('passes providers parameter to getQuotes', async () => {
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us'),
              paymentMethods: createResourceState(
                [
                  {
                    id: '/payments/debit-credit-card',
                    paymentType: 'debit-credit-card',
                    name: 'Debit or Credit',
                    score: 90,
                    icon: 'card',
                  },
                ],
                null,
              ),
            },
          },
        },
        async ({ rootMessenger }) => {
          let capturedProviders: string[] | undefined;
          rootMessenger.registerActionHandler(
            'RampsService:getQuotes',
            async (params) => {
              capturedProviders = params.providers;
              return mockQuotesResponse;
            },
          );

          await rootMessenger.call('RampsController:getQuotes', {
            assetId: 'eip155:1/slip44:60',
            amount: 100,
            walletAddress: '0x1234567890abcdef1234567890abcdef12345678',
            paymentMethods: ['/payments/debit-credit-card'],
            providers: ['/providers/moonpay', '/providers/transak'],
          });

          expect(capturedProviders).toStrictEqual([
            '/providers/moonpay',
            '/providers/transak',
          ]);
        },
      );
    });

    it('uses state providers when providers option is not provided', async () => {
      const stateProviders = [
        {
          id: '/providers/moonpay',
          name: 'MoonPay',
          environmentType: 'PRODUCTION' as const,
          description: 'MoonPay',
          hqAddress: '',
          links: [],
          logos: {
            light: '',
            dark: '',
            height: 24,
            width: 77,
          },
        },
        {
          id: '/providers/transak',
          name: 'Transak',
          environmentType: 'PRODUCTION' as const,
          description: 'Transak',
          hqAddress: '',
          links: [],
          logos: {
            light: '',
            dark: '',
            height: 24,
            width: 77,
          },
        },
      ];
      await withController(
        {
          options: {
            state: {
              userRegion: createMockUserRegion('us'),
              paymentMethods: createResourceState(
                [
                  {
                    id: '/payments/debit-credit-card',
                    paymentType: 'debit-credit-card',
                    name: 'Debit or Credit',
                    score: 90,
                    icon: 'card',
                  },
                ],
                null,
              ),
              providers: createResourceState(stateProviders, null),
            },
          },
        },
        async ({ rootMessenger }) => {
          let capturedProviders: string[] | undefined;
          rootMessenger.registerActionHandler(
            'RampsService:getQuotes',
            async (params) => {
              capturedProviders = params.providers;
              return mockQuotesResponse;
            },
          );

          await rootMessenger.call('RampsController:getQuotes', {
            assetId: 'eip155:1/slip44:60',
            amount: 100,
            walletAddress: '0x1234567890abcdef1234567890abcdef12345678',
            paymentMethods: ['/payments/debit-credit-card'],
          });

          expect(capturedProviders).toStrictEqual([
            '/providers/moonpay',
            '/providers/transak',
          ]);
        },
      );
    });

    describe('when autoSelectProvider is true', () => {
      const ASSET_ETH = 'eip155:1/slip44:60';
      const ASSET_USDC =
        'eip155:42161/erc20:0xaf88d065e77c8cc2239327c5edb3a432268e5831';
      const WALLET_ADDRESS = '0x1234567890abcdef1234567890abcdef12345678';
      const PAYMENT_METHODS = ['/payments/debit-credit-card'];

      const ethOnly = createMockProvider({
        id: '/providers/eth-only',
        name: 'ETH Only',
        type: 'aggregator',
        supportedCryptoCurrencies: { [ASSET_ETH]: true },
      });
      const moonpay = createMockProvider({
        id: '/providers/moonpay',
        name: 'MoonPay',
        type: 'aggregator',
        supportedCryptoCurrencies: { [ASSET_USDC]: true },
      });
      const transak = createMockProvider({
        id: '/providers/transak-native',
        name: 'Transak Native',
        type: 'native',
        supportedCryptoCurrencies: { [ASSET_USDC]: true },
      });
      const noCryptoProvider = createMockProvider({
        id: '/providers/no-crypto',
        name: 'No Crypto',
        type: 'aggregator',
        supportedCryptoCurrencies: undefined,
      });

      it('resolves only providers that support the asset', async () => {
        await withController(
          {
            options: {
              state: {
                userRegion: createMockUserRegion('us'),
                providers: createResourceState(
                  [ethOnly, moonpay, noCryptoProvider],
                  null,
                ),
              },
            },
          },
          async ({ rootMessenger }) => {
            let capturedProviders: string[] | undefined;
            rootMessenger.registerActionHandler(
              'RampsService:getQuotes',
              async (params) => {
                capturedProviders = params.providers;
                return mockQuotesResponse;
              },
            );

            await rootMessenger.call('RampsController:getQuotes', {
              assetId: ASSET_USDC,
              amount: 100,
              walletAddress: WALLET_ADDRESS,
              paymentMethods: PAYMENT_METHODS,
              autoSelectProvider: true,
            });

            expect(capturedProviders).toStrictEqual(['/providers/moonpay']);
          },
        );
      });

      it('matches the asset case-insensitively when the API key is checksummed and the request is lowercased', async () => {
        const checksummedAssetId =
          'eip155:42161/erc20:0xaF88d065e77c8cC2239327C5EDb3A432268e5831';
        const checksumProvider = createMockProvider({
          id: '/providers/checksum-native',
          name: 'Checksum Native',
          type: 'native',
          supportedCryptoCurrencies: { [checksummedAssetId]: true },
        });

        await withController(
          {
            options: {
              state: {
                userRegion: createMockUserRegion('us'),
                providers: createResourceState([checksumProvider], null),
              },
            },
          },
          async ({ rootMessenger }) => {
            let capturedProviders: string[] | undefined;
            rootMessenger.registerActionHandler(
              'RampsService:getQuotes',
              async (params) => {
                capturedProviders = params.providers;
                return mockQuotesResponse;
              },
            );

            await rootMessenger.call('RampsController:getQuotes', {
              // Lowercased request against a checksummed provider key.
              assetId: checksummedAssetId.toLowerCase(),
              amount: 100,
              walletAddress: WALLET_ADDRESS,
              paymentMethods: PAYMENT_METHODS,
              autoSelectProvider: true,
            });

            expect(capturedProviders).toStrictEqual([
              '/providers/checksum-native',
            ]);
          },
        );
      });

      it('prefers the currently selected provider when it supports the asset', async () => {
        await withController(
          {
            options: {
              state: {
                userRegion: createMockUserRegion('us'),
                providers: createResourceState([moonpay, transak], moonpay),
              },
            },
          },
          async ({ rootMessenger }) => {
            let capturedProviders: string[] | undefined;
            rootMessenger.registerActionHandler(
              'RampsService:getQuotes',
              async (params) => {
                capturedProviders = params.providers;
                return mockQuotesResponse;
              },
            );

            await rootMessenger.call('RampsController:getQuotes', {
              assetId: ASSET_USDC,
              amount: 100,
              walletAddress: WALLET_ADDRESS,
              paymentMethods: PAYMENT_METHODS,
              autoSelectProvider: true,
            });

            expect(capturedProviders).toStrictEqual(['/providers/moonpay']);
          },
        );
      });

      it('prefers a preferredProviderIds entry over Transak', async () => {
        await withController(
          {
            options: {
              state: {
                userRegion: createMockUserRegion('us'),
                providers: createResourceState([moonpay, transak], null),
              },
            },
          },
          async ({ rootMessenger }) => {
            let capturedProviders: string[] | undefined;
            rootMessenger.registerActionHandler(
              'RampsService:getQuotes',
              async (params) => {
                capturedProviders = params.providers;
                return mockQuotesResponse;
              },
            );

            await rootMessenger.call('RampsController:getQuotes', {
              assetId: ASSET_USDC,
              amount: 100,
              walletAddress: WALLET_ADDRESS,
              paymentMethods: PAYMENT_METHODS,
              autoSelectProvider: true,
              preferredProviderIds: ['/providers/moonpay'],
            });

            expect(capturedProviders).toStrictEqual(['/providers/moonpay']);
          },
        );
      });

      it('prefers a Transak provider when nothing is selected or preferred', async () => {
        await withController(
          {
            options: {
              state: {
                userRegion: createMockUserRegion('us'),
                providers: createResourceState([moonpay, transak], null),
              },
            },
          },
          async ({ rootMessenger }) => {
            let capturedProviders: string[] | undefined;
            rootMessenger.registerActionHandler(
              'RampsService:getQuotes',
              async (params) => {
                capturedProviders = params.providers;
                return mockQuotesResponse;
              },
            );

            await rootMessenger.call('RampsController:getQuotes', {
              assetId: ASSET_USDC,
              amount: 100,
              walletAddress: WALLET_ADDRESS,
              paymentMethods: PAYMENT_METHODS,
              autoSelectProvider: true,
            });

            expect(capturedProviders).toStrictEqual([
              '/providers/transak-native',
            ]);
          },
        );
      });

      it('prefers a native provider over a non-native one via the type field', async () => {
        const transakAggregator = createMockProvider({
          id: '/providers/transak',
          name: 'Transak',
          type: 'aggregator',
          supportedCryptoCurrencies: { [ASSET_USDC]: true },
        });

        await withController(
          {
            options: {
              state: {
                userRegion: createMockUserRegion('us'),
                providers: createResourceState(
                  [moonpay, transakAggregator, transak],
                  null,
                ),
              },
            },
          },
          async ({ rootMessenger }) => {
            let capturedProviders: string[] | undefined;
            rootMessenger.registerActionHandler(
              'RampsService:getQuotes',
              async (params) => {
                capturedProviders = params.providers;
                return mockQuotesResponse;
              },
            );

            await rootMessenger.call('RampsController:getQuotes', {
              assetId: ASSET_USDC,
              amount: 100,
              walletAddress: WALLET_ADDRESS,
              paymentMethods: PAYMENT_METHODS,
              autoSelectProvider: true,
            });

            expect(capturedProviders).toStrictEqual([
              '/providers/transak-native',
            ]);
          },
        );
      });

      it('treats the Transak aggregator as an ordinary provider when no native supports the asset', async () => {
        const transakAggregator = createMockProvider({
          id: '/providers/transak',
          name: 'Transak',
          type: 'aggregator',
          supportedCryptoCurrencies: { [ASSET_USDC]: true },
        });

        await withController(
          {
            options: {
              state: {
                userRegion: createMockUserRegion('us'),
                providers: createResourceState(
                  [moonpay, transakAggregator],
                  null,
                ),
              },
            },
          },
          async ({ rootMessenger }) => {
            let capturedProviders: string[] | undefined;
            rootMessenger.registerActionHandler(
              'RampsService:getQuotes',
              async (params) => {
                capturedProviders = params.providers;
                return mockQuotesResponse;
              },
            );

            await rootMessenger.call('RampsController:getQuotes', {
              assetId: ASSET_USDC,
              amount: 100,
              walletAddress: WALLET_ADDRESS,
              paymentMethods: PAYMENT_METHODS,
              autoSelectProvider: true,
            });

            // No native present and no selection/preference, so the aggregator
            // gets no priority — the first supporting provider wins.
            expect(capturedProviders).toStrictEqual(['/providers/moonpay']);
          },
        );
      });

      it('falls back to the first supporting provider when no Transak provider supports the asset', async () => {
        const paypal = createMockProvider({
          id: '/providers/paypal',
          name: 'PayPal',
          supportedCryptoCurrencies: { [ASSET_USDC]: true },
        });

        await withController(
          {
            options: {
              state: {
                userRegion: createMockUserRegion('us'),
                providers: createResourceState([moonpay, paypal], null),
              },
            },
          },
          async ({ rootMessenger }) => {
            let capturedProviders: string[] | undefined;
            rootMessenger.registerActionHandler(
              'RampsService:getQuotes',
              async (params) => {
                capturedProviders = params.providers;
                return mockQuotesResponse;
              },
            );

            await rootMessenger.call('RampsController:getQuotes', {
              assetId: ASSET_USDC,
              amount: 100,
              walletAddress: WALLET_ADDRESS,
              paymentMethods: PAYMENT_METHODS,
              autoSelectProvider: true,
            });

            expect(capturedProviders).toStrictEqual(['/providers/moonpay']);
          },
        );
      });

      it('lazily loads providers when none are cached', async () => {
        await withController(
          {
            options: {
              state: {
                userRegion: createMockUserRegion('us'),
                providers: createResourceState([], null),
              },
            },
          },
          async ({ rootMessenger }) => {
            rootMessenger.registerActionHandler(
              'RampsService:getProviders',
              async () => ({ providers: [moonpay] }),
            );

            let capturedProviders: string[] | undefined;
            rootMessenger.registerActionHandler(
              'RampsService:getQuotes',
              async (params) => {
                capturedProviders = params.providers;
                return mockQuotesResponse;
              },
            );

            await rootMessenger.call('RampsController:getQuotes', {
              assetId: ASSET_USDC,
              amount: 100,
              walletAddress: WALLET_ADDRESS,
              paymentMethods: PAYMENT_METHODS,
              autoSelectProvider: true,
            });

            expect(capturedProviders).toStrictEqual(['/providers/moonpay']);
          },
        );
      });

      it('does not mutate the selected provider or auto-selected flag', async () => {
        await withController(
          {
            options: {
              state: {
                userRegion: createMockUserRegion('us'),
                providers: createResourceState([moonpay, transak], null),
              },
            },
          },
          async ({ controller, rootMessenger }) => {
            rootMessenger.registerActionHandler(
              'RampsService:getQuotes',
              async () => mockQuotesResponse,
            );

            await rootMessenger.call('RampsController:getQuotes', {
              assetId: ASSET_USDC,
              amount: 100,
              walletAddress: WALLET_ADDRESS,
              paymentMethods: PAYMENT_METHODS,
              autoSelectProvider: true,
            });

            expect(controller.state.providers.selected).toBeNull();
            expect(controller.state.providerAutoSelected).toBe(false);
          },
        );
      });

      it('falls back to all providers when none support the asset', async () => {
        await withController(
          {
            options: {
              state: {
                userRegion: createMockUserRegion('us'),
                providers: createResourceState([ethOnly], null),
              },
            },
          },
          async ({ rootMessenger }) => {
            let capturedProviders: string[] | undefined;
            rootMessenger.registerActionHandler(
              'RampsService:getQuotes',
              async (params) => {
                capturedProviders = params.providers;
                return mockQuotesResponse;
              },
            );

            await rootMessenger.call('RampsController:getQuotes', {
              assetId: ASSET_USDC,
              amount: 100,
              walletAddress: WALLET_ADDRESS,
              paymentMethods: PAYMENT_METHODS,
              autoSelectProvider: true,
            });

            expect(capturedProviders).toStrictEqual(['/providers/eth-only']);
          },
        );
      });

      it('ignores autoSelectProvider when explicit providers are passed', async () => {
        await withController(
          {
            options: {
              state: {
                userRegion: createMockUserRegion('us'),
                providers: createResourceState([moonpay, transak], null),
              },
            },
          },
          async ({ rootMessenger }) => {
            let capturedProviders: string[] | undefined;
            rootMessenger.registerActionHandler(
              'RampsService:getQuotes',
              async (params) => {
                capturedProviders = params.providers;
                return mockQuotesResponse;
              },
            );

            await rootMessenger.call('RampsController:getQuotes', {
              assetId: ASSET_USDC,
              amount: 100,
              walletAddress: WALLET_ADDRESS,
              paymentMethods: PAYMENT_METHODS,
              autoSelectProvider: true,
              providers: ['/providers/transak-native'],
            });

            expect(capturedProviders).toStrictEqual([
              '/providers/transak-native',
            ]);
          },
        );
      });

      it('fetches providers for an explicit non-current region when none are cached', async () => {
        await withController(
          {
            options: {
              state: {
                userRegion: createMockUserRegion('us'),
                providers: createResourceState([], null),
              },
            },
          },
          async ({ rootMessenger }) => {
            rootMessenger.registerActionHandler(
              'RampsService:getProviders',
              async (regionCode: string) => {
                expect(regionCode).toBe('fr');
                return { providers: [moonpay] };
              },
            );

            let capturedProviders: string[] | undefined;
            rootMessenger.registerActionHandler(
              'RampsService:getQuotes',
              async (params) => {
                capturedProviders = params.providers;
                return mockQuotesResponse;
              },
            );

            await rootMessenger.call('RampsController:getQuotes', {
              region: 'fr',
              assetId: ASSET_USDC,
              amount: 100,
              walletAddress: WALLET_ADDRESS,
              paymentMethods: PAYMENT_METHODS,
              autoSelectProvider: true,
            });

            expect(capturedProviders).toStrictEqual(['/providers/moonpay']);
          },
        );
      });

      it('does not resolve against stale cached providers for an explicit non-current region', async () => {
        await withController(
          {
            options: {
              state: {
                userRegion: createMockUserRegion('us'),
                providers: createResourceState([ethOnly], null),
              },
            },
          },
          async ({ rootMessenger }) => {
            rootMessenger.registerActionHandler(
              'RampsService:getProviders',
              async () => ({ providers: [moonpay] }),
            );

            let capturedProviders: string[] | undefined;
            rootMessenger.registerActionHandler(
              'RampsService:getQuotes',
              async (params) => {
                capturedProviders = params.providers;
                return mockQuotesResponse;
              },
            );

            await rootMessenger.call('RampsController:getQuotes', {
              region: 'fr',
              assetId: ASSET_USDC,
              amount: 100,
              walletAddress: WALLET_ADDRESS,
              paymentMethods: PAYMENT_METHODS,
              autoSelectProvider: true,
            });

            expect(capturedProviders).toStrictEqual(['/providers/moonpay']);
          },
        );
      });

      it('prefers the provider from the most recent completed order over Transak', async () => {
        await withController(
          {
            options: {
              state: {
                userRegion: createMockUserRegion('us'),
                providers: createResourceState([moonpay, transak], null),
                orders: [
                  createMockOrder({
                    provider: moonpay,
                    createdAt: 1000,
                    status: RampsOrderStatus.Completed,
                  }),
                ],
              },
            },
          },
          async ({ rootMessenger }) => {
            let capturedProviders: string[] | undefined;
            rootMessenger.registerActionHandler(
              'RampsService:getQuotes',
              async (params) => {
                capturedProviders = params.providers;
                return mockQuotesResponse;
              },
            );

            await rootMessenger.call('RampsController:getQuotes', {
              assetId: ASSET_USDC,
              amount: 100,
              walletAddress: WALLET_ADDRESS,
              paymentMethods: PAYMENT_METHODS,
              autoSelectProvider: true,
            });

            expect(capturedProviders).toStrictEqual(['/providers/moonpay']);
          },
        );
      });

      it('matches a prefixed order provider id with a text date to a canonical provider', async () => {
        const canonicalMoonpay = { ...moonpay, id: 'moonpay' };
        await withController(
          {
            options: {
              state: {
                userRegion: createMockUserRegion('us'),
                providers: createResourceState(
                  [transak, canonicalMoonpay],
                  null,
                ),
                orders: [
                  createMockOrder({
                    provider: moonpay,
                    createdAt: '2026-08-01T10:00:00.000Z' as unknown as number,
                    status: RampsOrderStatus.Completed,
                  }),
                ],
              },
            },
          },
          async ({ rootMessenger }) => {
            let capturedProviders: string[] | undefined;
            rootMessenger.registerActionHandler(
              'RampsService:getQuotes',
              async (params) => {
                capturedProviders = params.providers;
                return mockQuotesResponse;
              },
            );

            await rootMessenger.call('RampsController:getQuotes', {
              assetId: ASSET_USDC,
              amount: 100,
              walletAddress: WALLET_ADDRESS,
              paymentMethods: PAYMENT_METHODS,
              autoSelectProvider: true,
            });

            expect(capturedProviders).toStrictEqual(['moonpay']);
          },
        );
      });

      it('orders order-derived preferences by most recent completed order', async () => {
        const paypal = createMockProvider({
          id: '/providers/paypal',
          name: 'PayPal',
          supportedCryptoCurrencies: { [ASSET_USDC]: true },
        });

        await withController(
          {
            options: {
              state: {
                userRegion: createMockUserRegion('us'),
                providers: createResourceState(
                  [moonpay, paypal, transak],
                  null,
                ),
                orders: [
                  createMockOrder({
                    provider: moonpay,
                    createdAt: 1000,
                    status: RampsOrderStatus.Completed,
                  }),
                  createMockOrder({
                    provider: paypal,
                    createdAt: 2000,
                    status: RampsOrderStatus.Completed,
                  }),
                ],
              },
            },
          },
          async ({ rootMessenger }) => {
            let capturedProviders: string[] | undefined;
            rootMessenger.registerActionHandler(
              'RampsService:getQuotes',
              async (params) => {
                capturedProviders = params.providers;
                return mockQuotesResponse;
              },
            );

            await rootMessenger.call('RampsController:getQuotes', {
              assetId: ASSET_USDC,
              amount: 100,
              walletAddress: WALLET_ADDRESS,
              paymentMethods: PAYMENT_METHODS,
              autoSelectProvider: true,
            });

            expect(capturedProviders).toStrictEqual(['/providers/paypal']);
          },
        );
      });

      it('prefers explicit preferredProviderIds over the order-derived preference', async () => {
        const paypal = createMockProvider({
          id: '/providers/paypal',
          name: 'PayPal',
          supportedCryptoCurrencies: { [ASSET_USDC]: true },
        });

        await withController(
          {
            options: {
              state: {
                userRegion: createMockUserRegion('us'),
                providers: createResourceState(
                  [moonpay, paypal, transak],
                  null,
                ),
                orders: [
                  createMockOrder({
                    provider: moonpay,
                    createdAt: 1000,
                    status: RampsOrderStatus.Completed,
                  }),
                ],
              },
            },
          },
          async ({ rootMessenger }) => {
            let capturedProviders: string[] | undefined;
            rootMessenger.registerActionHandler(
              'RampsService:getQuotes',
              async (params) => {
                capturedProviders = params.providers;
                return mockQuotesResponse;
              },
            );

            await rootMessenger.call('RampsController:getQuotes', {
              assetId: ASSET_USDC,
              amount: 100,
              walletAddress: WALLET_ADDRESS,
              paymentMethods: PAYMENT_METHODS,
              autoSelectProvider: true,
              preferredProviderIds: ['/providers/paypal'],
            });

            expect(capturedProviders).toStrictEqual(['/providers/paypal']);
          },
        );
      });

      it('ignores non-completed orders when deriving the preference', async () => {
        await withController(
          {
            options: {
              state: {
                userRegion: createMockUserRegion('us'),
                providers: createResourceState([moonpay, transak], null),
                orders: [
                  createMockOrder({
                    provider: moonpay,
                    createdAt: 1000,
                    status: RampsOrderStatus.Pending,
                  }),
                ],
              },
            },
          },
          async ({ rootMessenger }) => {
            let capturedProviders: string[] | undefined;
            rootMessenger.registerActionHandler(
              'RampsService:getQuotes',
              async (params) => {
                capturedProviders = params.providers;
                return mockQuotesResponse;
              },
            );

            await rootMessenger.call('RampsController:getQuotes', {
              assetId: ASSET_USDC,
              amount: 100,
              walletAddress: WALLET_ADDRESS,
              paymentMethods: PAYMENT_METHODS,
              autoSelectProvider: true,
            });

            expect(capturedProviders).toStrictEqual([
              '/providers/transak-native',
            ]);
          },
        );
      });
    });

    describe('when restrictToKnownOrNativeProviders is true', () => {
      const ASSET_USDC =
        'eip155:42161/erc20:0xaf88d065e77c8cc2239327c5edb3a432268e5831';
      const WALLET_ADDRESS = '0x1234567890abcdef1234567890abcdef12345678';
      const PAYMENT_METHODS = ['/payments/debit-credit-card'];
      const EMPTY_QUOTES_RESPONSE: QuotesResponse = {
        success: [],
        sorted: [],
        error: [],
        customActions: [],
      };

      const moonpay = createMockProvider({
        id: '/providers/moonpay',
        name: 'MoonPay',
        type: 'aggregator',
        supportedCryptoCurrencies: { [ASSET_USDC]: true },
      });
      const transakNative = createMockProvider({
        id: '/providers/transak-native',
        name: 'Transak Native',
        type: 'native',
        supportedCryptoCurrencies: { [ASSET_USDC]: true },
      });

      it('auto-selects only the native provider', async () => {
        await withController(
          {
            options: {
              state: {
                userRegion: createMockUserRegion('us'),
                providers: createResourceState([moonpay, transakNative], null),
              },
            },
          },
          async ({ rootMessenger }) => {
            let capturedProviders: string[] | undefined;
            rootMessenger.registerActionHandler(
              'RampsService:getQuotes',
              async (params) => {
                capturedProviders = params.providers;
                return EMPTY_QUOTES_RESPONSE;
              },
            );

            await rootMessenger.call('RampsController:getQuotes', {
              assetId: ASSET_USDC,
              amount: 100,
              walletAddress: WALLET_ADDRESS,
              paymentMethods: PAYMENT_METHODS,
              autoSelectProvider: true,
              restrictToKnownOrNativeProviders: true,
            });

            expect(capturedProviders).toStrictEqual([
              '/providers/transak-native',
            ]);
          },
        );
      });

      it('restricts even without autoSelectProvider when the flag is set alone', async () => {
        await withController(
          {
            options: {
              state: {
                userRegion: createMockUserRegion('us'),
                providers: createResourceState([moonpay, transakNative], null),
              },
            },
          },
          async ({ rootMessenger }) => {
            let capturedProviders: string[] | undefined;
            rootMessenger.registerActionHandler(
              'RampsService:getQuotes',
              async (params) => {
                capturedProviders = params.providers;
                return EMPTY_QUOTES_RESPONSE;
              },
            );

            await rootMessenger.call('RampsController:getQuotes', {
              assetId: ASSET_USDC,
              amount: 100,
              walletAddress: WALLET_ADDRESS,
              paymentMethods: PAYMENT_METHODS,
              restrictToKnownOrNativeProviders: true,
            });

            // No autoSelectProvider and no explicit providers, but the flag
            // alone must still narrow to the native provider rather than
            // quoting every provider in state.
            expect(capturedProviders).toStrictEqual([
              '/providers/transak-native',
            ]);
          },
        );
      });

      it('still prefers a completed-order provider over the native provider', async () => {
        await withController(
          {
            options: {
              state: {
                userRegion: createMockUserRegion('us'),
                providers: createResourceState([moonpay, transakNative], null),
                orders: [
                  createMockOrder({
                    provider: moonpay,
                    createdAt: 1000,
                    status: RampsOrderStatus.Completed,
                  }),
                ],
              },
            },
          },
          async ({ rootMessenger }) => {
            let capturedProviders: string[] | undefined;
            rootMessenger.registerActionHandler(
              'RampsService:getQuotes',
              async (params) => {
                capturedProviders = params.providers;
                return EMPTY_QUOTES_RESPONSE;
              },
            );

            await rootMessenger.call('RampsController:getQuotes', {
              assetId: ASSET_USDC,
              amount: 100,
              walletAddress: WALLET_ADDRESS,
              paymentMethods: PAYMENT_METHODS,
              autoSelectProvider: true,
              restrictToKnownOrNativeProviders: true,
            });

            // Order history outranks Transak Native to preserve the existing
            // KYC relationship, even under headless gating.
            expect(capturedProviders).toStrictEqual(['/providers/moonpay']);
          },
        );
      });

      it('returns an empty response without calling the service when no native provider supports the asset', async () => {
        const getQuotesHandler = vi.fn(async () => EMPTY_QUOTES_RESPONSE);

        await withController(
          {
            options: {
              state: {
                userRegion: createMockUserRegion('us'),
                providers: createResourceState([moonpay], null),
              },
            },
          },
          async ({ rootMessenger }) => {
            rootMessenger.registerActionHandler(
              'RampsService:getQuotes',
              getQuotesHandler,
            );

            const result = await rootMessenger.call(
              'RampsController:getQuotes',
              {
                assetId: ASSET_USDC,
                amount: 100,
                walletAddress: WALLET_ADDRESS,
                paymentMethods: PAYMENT_METHODS,
                autoSelectProvider: true,
                restrictToKnownOrNativeProviders: true,
              },
            );

            expect(result).toStrictEqual(EMPTY_QUOTES_RESPONSE);
            expect(getQuotesHandler).not.toHaveBeenCalled();
          },
        );
      });

      it('passes through an explicitly requested provider that supports the asset', async () => {
        await withController(
          {
            options: {
              state: {
                userRegion: createMockUserRegion('us'),
                providers: createResourceState([moonpay, transakNative], null),
              },
            },
          },
          async ({ rootMessenger }) => {
            let capturedProviders: string[] | undefined;
            rootMessenger.registerActionHandler(
              'RampsService:getQuotes',
              async (params) => {
                capturedProviders = params.providers;
                return EMPTY_QUOTES_RESPONSE;
              },
            );

            await rootMessenger.call('RampsController:getQuotes', {
              assetId: ASSET_USDC,
              amount: 100,
              walletAddress: WALLET_ADDRESS,
              paymentMethods: PAYMENT_METHODS,
              providers: ['/providers/transak-native'],
              restrictToKnownOrNativeProviders: true,
            });

            expect(capturedProviders).toStrictEqual([
              '/providers/transak-native',
            ]);
          },
        );
      });

      it('returns an empty response when the explicitly requested provider does not support the asset', async () => {
        const getQuotesHandler = vi.fn(async () => EMPTY_QUOTES_RESPONSE);
        const unsupported = createMockProvider({
          id: '/providers/banxa',
          name: 'Banxa',
          type: 'aggregator',
          supportedCryptoCurrencies: {},
        });

        await withController(
          {
            options: {
              state: {
                userRegion: createMockUserRegion('us'),
                providers: createResourceState([moonpay, unsupported], null),
              },
            },
          },
          async ({ rootMessenger }) => {
            rootMessenger.registerActionHandler(
              'RampsService:getQuotes',
              getQuotesHandler,
            );

            const result = await rootMessenger.call(
              'RampsController:getQuotes',
              {
                assetId: ASSET_USDC,
                amount: 100,
                walletAddress: WALLET_ADDRESS,
                paymentMethods: PAYMENT_METHODS,
                providers: ['/providers/banxa'],
                restrictToKnownOrNativeProviders: true,
              },
            );

            expect(result).toStrictEqual(EMPTY_QUOTES_RESPONSE);
            expect(getQuotesHandler).not.toHaveBeenCalled();
          },
        );
      });
    });
  });

  describe('getBuyWidgetData', () => {
    it('fetches and returns widget URL via RampsService messenger', async () => {
      await withController(async ({ rootMessenger }) => {
        const quote: Quote = {
          provider: '/providers/transak-staging',
          quote: {
            amountIn: 100,
            amountOut: '0.05',
            paymentMethod: '/payments/debit-credit-card',
            buyURL:
              'https://on-ramp.uat-api.cx.metamask.io/providers/transak-staging/buy-widget',
          },
        };

        rootMessenger.registerActionHandler(
          'RampsService:getBuyWidgetUrl',
          async () => ({
            url: 'https://global.transak.com/?apiKey=test',
            browser: 'APP_BROWSER' as const,
            orderId: null,
          }),
        );

        const buyWidget = await rootMessenger.call(
          'RampsController:getBuyWidgetData',
          quote,
        );

        expect(buyWidget).toStrictEqual({
          url: 'https://global.transak.com/?apiKey=test',
          browser: 'APP_BROWSER',
          orderId: null,
        });
      });
    });

    it('returns null when buyURL is not present', async () => {
      await withController(async ({ rootMessenger }) => {
        const quote: Quote = {
          provider: '/providers/transak',
          quote: {
            amountIn: 100,
            amountOut: '0.05',
            paymentMethod: '/payments/debit-credit-card',
          },
        };

        const buyWidget = await rootMessenger.call(
          'RampsController:getBuyWidgetData',
          quote,
        );

        expect(buyWidget).toBeNull();
      });
    });

    it('returns null when quote object is malformed', async () => {
      await withController(async ({ rootMessenger }) => {
        const quote = {
          provider: '/providers/moonpay',
        } as unknown as Quote;

        const buyWidget = await rootMessenger.call(
          'RampsController:getBuyWidgetData',
          quote,
        );

        expect(buyWidget).toBeNull();
      });
    });

    it('propagates error when service call throws', async () => {
      await withController(async ({ rootMessenger }) => {
        const quote: Quote = {
          provider: '/providers/transak-staging',
          quote: {
            amountIn: 100,
            amountOut: '0.05',
            paymentMethod: '/payments/debit-credit-card',
            buyURL:
              'https://on-ramp.uat-api.cx.metamask.io/providers/transak-staging/buy-widget',
          },
        };

        rootMessenger.registerActionHandler(
          'RampsService:getBuyWidgetUrl',
          async () => {
            throw new Error('Network error');
          },
        );

        await expect(
          rootMessenger.call('RampsController:getBuyWidgetData', quote),
        ).rejects.toThrow('Network error');
      });
    });

    it('returns null when service returns BuyWidget with null url', async () => {
      await withController(async ({ rootMessenger }) => {
        const quote: Quote = {
          provider: '/providers/transak-staging',
          quote: {
            amountIn: 100,
            amountOut: '0.05',
            paymentMethod: '/payments/debit-credit-card',
            buyURL:
              'https://on-ramp.uat-api.cx.metamask.io/providers/transak-staging/buy-widget',
          },
        };

        rootMessenger.registerActionHandler(
          'RampsService:getBuyWidgetUrl',
          async () => ({
            url: '',
            browser: 'APP_BROWSER' as const,
            orderId: null,
          }),
        );

        const buyWidget = await rootMessenger.call(
          'RampsController:getBuyWidgetData',
          quote,
        );

        expect(buyWidget).toBeNull();
      });
    });
  });

  describe('getFallbackBuyWidgetData', () => {
    const fallback = {
      url: 'https://on-ramp.uat-api.cx.metamask.io/providers/coinbase/buy-widget?checkout=hosted',
      browser: 'IN_APP_OS_BROWSER' as const,
    };

    it('fetches the hosted widget for the fallback url', async () => {
      await withController(async ({ rootMessenger }) => {
        const getBuyWidgetUrl = vi.fn(async () => ({
          url: 'https://pay.coinbase.com/buy?sessionToken=abc',
          browser: 'IN_APP_OS_BROWSER' as const,
          orderId: '/providers/coinbase/orders/abc',
        }));
        rootMessenger.registerActionHandler(
          'RampsService:getBuyWidgetUrl',
          getBuyWidgetUrl,
        );

        const buyWidget = await rootMessenger.call(
          'RampsController:getFallbackBuyWidgetData',
          fallback,
        );

        expect(getBuyWidgetUrl).toHaveBeenCalledWith(fallback.url);
        expect(buyWidget).toStrictEqual({
          url: 'https://pay.coinbase.com/buy?sessionToken=abc',
          browser: 'IN_APP_OS_BROWSER',
          orderId: '/providers/coinbase/orders/abc',
        });
      });
    });

    it('sets redirectUrl on the fallback url, replacing an existing one', async () => {
      await withController(async ({ rootMessenger }) => {
        const getBuyWidgetUrl = vi.fn(async (_buyUrl: string) => ({
          url: 'https://pay.coinbase.com/buy?sessionToken=abc',
        }));
        rootMessenger.registerActionHandler(
          'RampsService:getBuyWidgetUrl',
          getBuyWidgetUrl,
        );

        await rootMessenger.call(
          'RampsController:getFallbackBuyWidgetData',
          { ...fallback, url: `${fallback.url}&redirectUrl=https%3A%2F%2Fold` },
          { redirectUrl: 'metamask://on-ramp/providers/coinbase' },
        );

        const requested = new URL(getBuyWidgetUrl.mock.calls[0][0]);
        expect(requested.searchParams.get('checkout')).toBe('hosted');
        expect(requested.searchParams.getAll('redirectUrl')).toStrictEqual([
          'metamask://on-ramp/providers/coinbase',
        ]);
      });
    });

    it('returns null without calling the service when the fallback has no url', async () => {
      await withController(async ({ rootMessenger }) => {
        const getBuyWidgetUrl = vi.fn();
        rootMessenger.registerActionHandler(
          'RampsService:getBuyWidgetUrl',
          getBuyWidgetUrl,
        );

        const buyWidget = await rootMessenger.call(
          'RampsController:getFallbackBuyWidgetData',
          { ...fallback, url: '' },
        );

        expect(buyWidget).toBeNull();
        expect(getBuyWidgetUrl).not.toHaveBeenCalled();
      });
    });

    it('throws without calling the service when the fallback url is malformed', async () => {
      await withController(async ({ rootMessenger }) => {
        const getBuyWidgetUrl = vi.fn();
        rootMessenger.registerActionHandler(
          'RampsService:getBuyWidgetUrl',
          getBuyWidgetUrl,
        );

        await expect(
          rootMessenger.call('RampsController:getFallbackBuyWidgetData', {
            ...fallback,
            url: 'not a url',
          }),
        ).rejects.toThrow('Invalid URL');
        expect(getBuyWidgetUrl).not.toHaveBeenCalled();
      });
    });

    it('returns null when the service returns an empty url', async () => {
      await withController(async ({ rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'RampsService:getBuyWidgetUrl',
          async () => ({ url: '', browser: 'IN_APP_OS_BROWSER' as const }),
        );

        const buyWidget = await rootMessenger.call(
          'RampsController:getFallbackBuyWidgetData',
          fallback,
        );

        expect(buyWidget).toBeNull();
      });
    });

    it('propagates errors from the service', async () => {
      await withController(async ({ rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'RampsService:getBuyWidgetUrl',
          async () => {
            throw new Error('Network error');
          },
        );

        await expect(
          rootMessenger.call(
            'RampsController:getFallbackBuyWidgetData',
            fallback,
          ),
        ).rejects.toThrow('Network error');
      });
    });
  });

  describe('addPrecreatedOrder', () => {
    it('adds a stub order with Precreated status for polling', async () => {
      await withController(({ controller, rootMessenger }) => {
        rootMessenger.call('RampsController:addPrecreatedOrder', {
          orderId: '/providers/paypal/orders/abc123',
          providerCode: 'paypal',
          walletAddress: '0xabc',
          chainId: '1',
        });

        expect(controller.state.orders).toHaveLength(1);
        const stub = controller.state.orders[0];
        expect(stub?.providerOrderId).toBe('abc123');
        expect(stub?.provider?.id).toBe('paypal');
        expect(stub?.walletAddress).toBe('0xabc');
        expect(stub?.status).toBe(RampsOrderStatus.Precreated);
        expect(stub?.network).toStrictEqual({ chainId: '1', name: '' });
      });
    });

    it('parses orderCode when orderId has no /orders/ segment', async () => {
      await withController(({ controller, rootMessenger }) => {
        rootMessenger.call('RampsController:addPrecreatedOrder', {
          orderId: 'plain-order-id',
          providerCode: 'transak',
          walletAddress: '0xdef',
          chainId: 'eip155:1',
        });

        expect(controller.state.orders[0]?.providerOrderId).toBe(
          'plain-order-id',
        );
        expect(controller.state.orders[0]?.network).toStrictEqual({
          chainId: 'eip155:1',
          name: '',
        });
      });
    });

    it('skips addOrder when orderId ends with /orders/ (empty orderCode)', async () => {
      await withController(({ controller, rootMessenger }) => {
        rootMessenger.call('RampsController:addPrecreatedOrder', {
          orderId: '/providers/paypal/orders/',
          providerCode: 'paypal',
          walletAddress: '0xabc',
          chainId: '1',
        });

        expect(controller.state.orders).toHaveLength(0);
      });
    });

    it('skips addOrder when chainId is empty or whitespace', async () => {
      await withController(({ controller, rootMessenger }) => {
        rootMessenger.call('RampsController:addPrecreatedOrder', {
          orderId: '/providers/paypal/orders/abc123',
          providerCode: 'paypal',
          walletAddress: '0xabc',
          chainId: '   ',
        });

        expect(controller.state.orders).toHaveLength(0);
      });
    });
  });

  describe('destroy', () => {
    it('clears stateChange subscriptions so listeners stop firing', async () => {
      await withController(({ controller, rootMessenger, messenger }) => {
        const listener = vi.fn();
        messenger.subscribe('RampsController:stateChange', listener);

        controller.destroy();

        rootMessenger.call('RampsController:setSelectedProvider', null);

        expect(listener).not.toHaveBeenCalled();
      });
    });
  });

  describe('autoramps', () => {
    it('adds and removes autoramp accounts', async () => {
      await withController(({ controller }) => {
        controller.addAutoramp({
          id: 'ar-1',
          customerId: 'cust-1',
          walletAddress: '0xabc',
          status: AutorampStatus.Authorized,
        });

        expect(controller.state.autoramps).toHaveLength(1);
        expect(controller.state.autoramps[0]?.id).toBe('ar-1');
        expect(controller.state.autoramps[0]?.status).toBe(
          AutorampStatus.Authorized,
        );

        controller.removeAutoramp('ar-1');
        expect(controller.state.autoramps).toHaveLength(0);
      });
    });

    it('applies push snapshots and publishes notable transitions', async () => {
      await withController(async ({ controller, messenger }) => {
        controller.addAutoramp({
          id: 'ar-1',
          customerId: 'cust-1',
          walletAddress: '0xabc',
          status: AutorampStatus.Authorized,
        });

        const events: unknown[] = [];
        messenger.subscribe(
          'RampsController:autorampStatusChanged',
          (payload) => {
            events.push(payload);
          },
        );

        const updated = controller.applyAutorampStatusFromPush({
          id: 'ar-1',
          customerId: 'cust-1',
          status: AutorampStatus.Approved,
          depositRailsSummary: { ready: true, currency: 'EUR' },
        });

        expect(updated.status).toBe(AutorampStatus.Approved);
        expect(updated.depositRailsSummary).toStrictEqual({
          ready: true,
          currency: 'EUR',
        });
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({
          previousStatus: AutorampStatus.Authorized,
          shouldNotify: true,
        });
      });
    });

    it('refreshes autoramps via NeoBankService', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const getAutoramp = vi.fn().mockResolvedValue({
          id: 'ar-1',
          customerId: 'cust-1',
          walletAddress: '0xabc',
          status: AutorampStatus.Approved,
          depositRailsSummary: { ready: true },
        });
        rootMessenger.registerActionHandler(
          'NeoBankService:getAutoramp',
          getAutoramp,
        );

        controller.addAutoramp({
          id: 'ar-1',
          customerId: 'cust-1',
          walletAddress: '0xabc',
          status: AutorampStatus.Authorized,
        });

        const updated = await controller.refreshAutoramp('ar-1');
        expect(getAutoramp).toHaveBeenCalledWith('ar-1');
        expect(updated.status).toBe(AutorampStatus.Approved);

        await controller.refreshAutoramps();
        expect(getAutoramp).toHaveBeenCalledTimes(2);
      });
    });

    describe('refreshCustomerAbilities', () => {
      const abilities: NeoBankCustomerAbilities = {
        fiat_deposit: {
          usd: { ach: 'Pending', ach_thirdparty: 'Pending' },
        },
        fiat_payout: {},
        currencies: [
          {
            currency: { type: 'Fiat', code: 'USD' },
            flows: ['Onramp', 'Offramp'],
            counterparts: [],
          },
        ],
        blocking_abilities: {},
      };

      it('stores and returns the abilities from NeoBankService', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          const getCustomerAbilities = vi.fn().mockResolvedValue(abilities);
          rootMessenger.registerActionHandler(
            'NeoBankService:getCustomerAbilities',
            getCustomerAbilities,
          );

          expect(await controller.refreshCustomerAbilities()).toStrictEqual(
            abilities,
          );
          expect(getCustomerAbilities).toHaveBeenCalledTimes(1);
          expect(controller.state.vbaCustomerAbilities).toStrictEqual(
            abilities,
          );
        });
      });

      it('keeps the stored abilities when the fetch fails', async () => {
        await withController(
          { options: { state: { vbaCustomerAbilities: abilities } } },
          async ({ controller, rootMessenger }) => {
            rootMessenger.registerActionHandler(
              'NeoBankService:getCustomerAbilities',
              vi.fn().mockRejectedValue(new Error('proxy down')),
            );

            await expect(controller.refreshCustomerAbilities()).rejects.toThrow(
              'proxy down',
            );
            expect(controller.state.vbaCustomerAbilities).toStrictEqual(
              abilities,
            );
          },
        );
      });
    });

    const fiatAddress: NeoBankFiatAddress = {
      id: 'fa-1',
      status: 'Registered',
      currency: 'USD',
      label: 'Checking',
      bank_name: 'Test Bank',
      is_third_party: false,
      bank_account_identifier: {
        type: 'ACH',
        routing_number: '111000025',
        account_number: '0001112223',
      },
    };
    const pixAddress: NeoBankPixAddress = {
      id: 'pix-1',
      status: 'Registered',
      recipient: { account: { type: 'EMAIL', key: 'someone@example.com' } },
    };
    const withdrawalAutoramp: NeoBankWithdrawalAutorampResponse = {
      id: 'ar-withdrawal',
      status: 'Approved',
      kind: 'Offramp',
      destination_currency: { type: 'Fiat', code: 'USD' },
      deposit_rails: [{ type: 'Crypto', chain: 'Monad', address: '0xdep' }],
      recipient: {
        account_identifier: {
          type: 'ACH',
          routing_number: '111000025',
          account_number: '0001112223',
        },
      },
    };
    const storedAccounts = [
      {
        id: 'fa-1',
        currency: 'USD' as const,
        status: 'Registered',
        label: 'Checking',
        bankName: 'Test Bank',
        isThirdParty: false,
        accountNumberLast4: '2223',
      },
      {
        id: 'pix-1',
        currency: 'BRL' as const,
        status: 'Registered',
        isThirdParty: false,
        pixKeyType: 'EMAIL',
      },
    ];
    const storedAutoramps = [
      {
        id: 'ar-withdrawal',
        status: 'Approved',
        currency: 'USD' as const,
        depositAddress: '0xdep',
        accountId: 'fa-1',
      },
    ];

    const registerWithdrawalHandlers = (
      rootMessenger: RootMessenger,
      {
        fiatAddresses = [fiatAddress],
        pixAddresses = [pixAddress],
        autoramps = [withdrawalAutoramp],
      }: {
        fiatAddresses?: NeoBankFiatAddress[];
        pixAddresses?: NeoBankPixAddress[];
        autoramps?: NeoBankWithdrawalAutorampResponse[];
      } = {},
    ): {
      getFiatAddresses: Mock;
      getPixAddresses: Mock;
      getWithdrawalAutoramps: Mock;
    } => {
      const handlers = {
        getFiatAddresses: vi.fn().mockResolvedValue(fiatAddresses),
        getPixAddresses: vi.fn().mockResolvedValue(pixAddresses),
        getWithdrawalAutoramps: vi.fn().mockResolvedValue(autoramps),
      };
      rootMessenger.registerActionHandler(
        'NeoBankService:getFiatAddresses',
        handlers.getFiatAddresses,
      );
      rootMessenger.registerActionHandler(
        'NeoBankService:getPixAddresses',
        handlers.getPixAddresses,
      );
      rootMessenger.registerActionHandler(
        'NeoBankService:getWithdrawalAutoramps',
        handlers.getWithdrawalAutoramps,
      );
      return handlers;
    };

    describe('refreshWithdrawalState', () => {
      it('stores the saved accounts and their withdrawal autoramps without account numbers', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          registerWithdrawalHandlers(rootMessenger);

          expect(await controller.refreshWithdrawalState()).toStrictEqual({
            accounts: storedAccounts,
            autoramps: storedAutoramps,
          });
          expect(controller.state.withdrawalAccounts).toStrictEqual(
            storedAccounts,
          );
          expect(controller.state.withdrawalAutoramps).toStrictEqual(
            storedAutoramps,
          );
          expect(JSON.stringify(controller.state)).not.toContain('0001112223');
          expect(JSON.stringify(controller.state)).not.toContain(
            'someone@example.com',
          );
        });
      });

      it('leaves the deposit autoramps alone and publishes no autoramp status change', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          registerWithdrawalHandlers(rootMessenger);
          const deposit = controller.addAutoramp({
            id: 'ar-deposit',
            customerId: 'cust-1',
            walletAddress: '0xabc',
            status: AutorampStatus.Approved,
          });
          const statusChanged = vi.fn();
          rootMessenger.subscribe(
            'RampsController:autorampStatusChanged',
            statusChanged,
          );

          await controller.refreshWithdrawalState();

          expect(controller.state.autoramps).toStrictEqual([deposit]);
          expect(statusChanged).not.toHaveBeenCalled();
        });
      });

      it('replaces the withdrawal state with each refresh', async () => {
        await withController(
          {
            options: {
              state: {
                withdrawalAccounts: [
                  { ...storedAccounts[0], id: 'fa-removed' },
                ],
                withdrawalAutoramps: [
                  { ...storedAutoramps[0], id: 'ar-removed' },
                ],
              },
            },
          },
          async ({ controller, rootMessenger }) => {
            registerWithdrawalHandlers(rootMessenger, {
              fiatAddresses: [],
              pixAddresses: [],
              autoramps: [],
            });

            await controller.refreshWithdrawalState();

            expect(controller.state.withdrawalAccounts).toStrictEqual([]);
            expect(controller.state.withdrawalAutoramps).toStrictEqual([]);
          },
        );
      });

      it('keeps the stored withdrawal state when one list fails', async () => {
        await withController(
          {
            options: {
              state: {
                withdrawalAccounts: storedAccounts,
                withdrawalAutoramps: storedAutoramps,
              },
            },
          },
          async ({ controller, rootMessenger }) => {
            const handlers = registerWithdrawalHandlers(rootMessenger, {
              fiatAddresses: [],
              autoramps: [],
            });
            handlers.getPixAddresses.mockRejectedValue(new Error('proxy down'));

            await expect(controller.refreshWithdrawalState()).rejects.toThrow(
              'proxy down',
            );
            expect(controller.state.withdrawalAccounts).toStrictEqual(
              storedAccounts,
            );
            expect(controller.state.withdrawalAutoramps).toStrictEqual(
              storedAutoramps,
            );
          },
        );
      });

      it('shares one fetch between overlapping calls', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          const handlers = registerWithdrawalHandlers(rootMessenger);

          const [first, second] = await Promise.all([
            controller.refreshWithdrawalState(),
            controller.refreshWithdrawalState(),
          ]);

          expect(second).toStrictEqual(first);
          expect(handlers.getFiatAddresses).toHaveBeenCalledTimes(1);
          expect(handlers.getPixAddresses).toHaveBeenCalledTimes(1);
          expect(handlers.getWithdrawalAutoramps).toHaveBeenCalledTimes(1);

          await controller.refreshWithdrawalState();

          expect(handlers.getWithdrawalAutoramps).toHaveBeenCalledTimes(2);
        });
      });

      it('updates the status of a known withdrawal autoramp from a push without adding a deposit autoramp', async () => {
        await withController(
          { options: { state: { withdrawalAutoramps: storedAutoramps } } },
          async ({ controller, rootMessenger }) => {
            const statusChanged = vi.fn();
            rootMessenger.subscribe(
              'RampsController:autorampStatusChanged',
              statusChanged,
            );

            const applied = controller.applyAutorampStatusFromPush({
              id: 'ar-withdrawal',
              customerId: 'cust-1',
              walletAddress: '',
              status: AutorampStatus.Cancelled,
            });

            expect(applied).toMatchObject({
              id: 'ar-withdrawal',
              status: AutorampStatus.Cancelled,
            });
            expect(controller.state.withdrawalAutoramps).toStrictEqual([
              { ...storedAutoramps[0], status: AutorampStatus.Cancelled },
            ]);
            expect(controller.state.autoramps).toStrictEqual([]);
            expect(statusChanged).not.toHaveBeenCalled();
          },
        );
      });

      it('starts with no withdrawal state when persisted state predates it', async () => {
        const persisted: Partial<RampsControllerState> = {
          ...getDefaultRampsControllerState(),
        };
        delete persisted.withdrawalAccounts;
        delete persisted.withdrawalAutoramps;

        await withController(
          { options: { state: persisted } },
          async ({ controller }) => {
            expect(controller.state.withdrawalAccounts).toStrictEqual([]);
            expect(controller.state.withdrawalAutoramps).toStrictEqual([]);
          },
        );
      });
    });

    /**
     * Builds the error the service throws for a refused proxy request.
     *
     * @param status - HTTP status.
     * @param code - The proxy's stable error code, if any.
     * @returns The error.
     */
    const proxyError = (status: number, code?: string): HttpError =>
      new HttpError(
        status,
        `Fetching 'https://proxy.test/neobank' failed with status '${status}'${
          code ? ` - {"statusCode":${status},"code":"${code}"}` : ''
        }`,
      );

    /**
     * Runs the polling timers until the promise settles.
     *
     * @param promise - A pending add.
     * @returns The same promise, settled.
     */
    const settleWithTimers = async <Value>(
      promise: Promise<Value>,
    ): Promise<Value> => {
      promise.catch(() => undefined);
      await vi.runAllTimersAsync();
      return await promise;
    };

    const usBankDetails: UsBankWithdrawalAccountDetails = {
      label: 'Checking',
      holder: { type: 'Individual', givenName: 'Ada', familyName: 'Lovelace' },
      bankName: 'Test Bank',
      routingNumber: '111000025',
      accountNumber: '0001112223',
      address: {
        street: '1 Main Street',
        city: 'New York',
        state: 'NY',
        postalCode: '10001',
      },
      isThirdParty: false,
    };
    const achCreateBody = {
      type: 'market',
      source_currencies: [
        { type: 'Crypto', token: 'mUSD', blockchain: 'Monad' },
      ],
      destination_currency: { type: 'Fiat', code: 'USD' },
      recipient_account: {
        type: 'Fiat',
        account_identifier: {
          type: 'ACH',
          routing_number: '111000025',
          account_number: '0001112223',
        },
      },
    };
    const pendingFiatAddress: NeoBankFiatAddress = {
      ...fiatAddress,
      status: 'RegistrationPending',
    };
    const authorizedAutoramp: NeoBankWithdrawalAutorampResponse = {
      ...withdrawalAutoramp,
      status: 'Authorized',
      deposit_rails: [],
    };

    type AddHandlers = {
      getFiatAddresses: Mock;
      getPixAddresses: Mock;
      getWithdrawalAutoramps: Mock;
      registerFiatAddress: Mock;
      registerPixAddress: Mock;
      createWithdrawalAutoramp: Mock;
      getWithdrawalAutoramp: Mock;
    };

    /**
     * Registers the service actions an add uses. By default a new US account
     * is registered, turns `Registered` on the next read, and gets an
     * autoramp whose deposit address arrives on the next read.
     *
     * @param rootMessenger - The root messenger.
     * @param overrides - Handlers to use instead of the defaults.
     * @returns Every handler.
     */
    const registerAddHandlers = (
      rootMessenger: RootMessenger,
      overrides: Partial<AddHandlers> = {},
    ): AddHandlers => {
      const handlers: AddHandlers = {
        getFiatAddresses: vi
          .fn()
          .mockResolvedValueOnce([])
          .mockResolvedValue([fiatAddress]),
        getPixAddresses: vi.fn().mockResolvedValue([]),
        getWithdrawalAutoramps: vi
          .fn()
          .mockResolvedValueOnce([])
          .mockResolvedValue([withdrawalAutoramp]),
        registerFiatAddress: vi.fn().mockResolvedValue(pendingFiatAddress),
        registerPixAddress: vi.fn(),
        createWithdrawalAutoramp: vi.fn().mockResolvedValue(authorizedAutoramp),
        getWithdrawalAutoramp: vi.fn().mockResolvedValue(withdrawalAutoramp),
        ...overrides,
      };
      rootMessenger.registerActionHandler(
        'NeoBankService:getFiatAddresses',
        handlers.getFiatAddresses,
      );
      rootMessenger.registerActionHandler(
        'NeoBankService:getPixAddresses',
        handlers.getPixAddresses,
      );
      rootMessenger.registerActionHandler(
        'NeoBankService:getWithdrawalAutoramps',
        handlers.getWithdrawalAutoramps,
      );
      rootMessenger.registerActionHandler(
        'NeoBankService:registerFiatAddress',
        handlers.registerFiatAddress,
      );
      rootMessenger.registerActionHandler(
        'NeoBankService:registerPixAddress',
        handlers.registerPixAddress,
      );
      rootMessenger.registerActionHandler(
        'NeoBankService:createWithdrawalAutoramp',
        handlers.createWithdrawalAutoramp,
      );
      rootMessenger.registerActionHandler(
        'NeoBankService:getWithdrawalAutoramp',
        handlers.getWithdrawalAutoramp,
      );
      return handlers;
    };

    describe('addUsBankWithdrawalAccount', () => {
      beforeEach(() => {
        vi.useFakeTimers();
      });

      afterEach(() => {
        vi.useRealTimers();
      });

      it('registers the account, creates its autoramp and stores both once it has a deposit address', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          const handlers = registerAddHandlers(rootMessenger);

          expect(
            await settleWithTimers(
              controller.addUsBankWithdrawalAccount(usBankDetails),
            ),
          ).toStrictEqual({
            ready: true,
            account: storedAccounts[0],
            autoramp: storedAutoramps[0],
          });
          expect(handlers.registerFiatAddress).toHaveBeenCalledWith({
            currency: { code: 'USD' },
            label: 'Checking',
            bank_details: expect.objectContaining({
              account_identifier: {
                type: 'ACH',
                routing_number: '111000025',
                account_number: '0001112223',
              },
              is_third_party: false,
            }),
          });
          expect(handlers.createWithdrawalAutoramp).toHaveBeenCalledTimes(1);
          expect(handlers.createWithdrawalAutoramp).toHaveBeenCalledWith(
            achCreateBody,
          );
          expect(handlers.getWithdrawalAutoramp).toHaveBeenCalledWith(
            'ar-withdrawal',
          );
          expect(controller.state.withdrawalAccounts).toStrictEqual([
            storedAccounts[0],
          ]);
          expect(controller.state.withdrawalAutoramps).toStrictEqual(
            storedAutoramps,
          );
        });
      });

      it('reuses a saved account and its open autoramp, so a second call creates nothing', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          const handlers = registerAddHandlers(rootMessenger, {
            getFiatAddresses: vi.fn().mockResolvedValue([fiatAddress]),
            getWithdrawalAutoramps: vi
              .fn()
              .mockResolvedValue([withdrawalAutoramp]),
          });

          const first = await settleWithTimers(
            controller.addUsBankWithdrawalAccount(usBankDetails),
          );
          const second = await settleWithTimers(
            controller.addUsBankWithdrawalAccount(usBankDetails),
          );

          expect(second).toStrictEqual(first);
          expect(second.ready).toBe(true);
          expect(handlers.registerFiatAddress).not.toHaveBeenCalled();
          expect(handlers.createWithdrawalAutoramp).not.toHaveBeenCalled();
        });
      });

      it('creates a new autoramp when the account only has a closed one', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          const handlers = registerAddHandlers(rootMessenger, {
            getFiatAddresses: vi.fn().mockResolvedValue([fiatAddress]),
            getWithdrawalAutoramps: vi
              .fn()
              .mockResolvedValue([
                { ...withdrawalAutoramp, id: 'ar-old', status: 'Cancelled' },
              ]),
            createWithdrawalAutoramp: vi
              .fn()
              .mockResolvedValue(withdrawalAutoramp),
          });

          const result = await settleWithTimers(
            controller.addUsBankWithdrawalAccount(usBankDetails),
          );

          expect(handlers.createWithdrawalAutoramp).toHaveBeenCalledTimes(1);
          expect(result.autoramp).toStrictEqual(storedAutoramps[0]);
        });
      });

      it('shares one add between overlapping calls for the same account', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          const handlers = registerAddHandlers(rootMessenger);

          const [first, second] = await settleWithTimers(
            Promise.all([
              controller.addUsBankWithdrawalAccount(usBankDetails),
              controller.addUsBankWithdrawalAccount(usBankDetails),
            ]),
          );

          expect(second).toStrictEqual(first);
          expect(handlers.registerFiatAddress).toHaveBeenCalledTimes(1);
          expect(handlers.createWithdrawalAutoramp).toHaveBeenCalledTimes(1);
        });
      });

      it('starts a new add once the previous one settled', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          const handlers = registerAddHandlers(rootMessenger, {
            getFiatAddresses: vi.fn().mockResolvedValue([]),
            registerFiatAddress: vi.fn().mockRejectedValue(proxyError(503)),
          });

          await expect(
            settleWithTimers(
              controller.addUsBankWithdrawalAccount(usBankDetails),
            ),
          ).rejects.toThrow(/503/u);
          await expect(
            settleWithTimers(
              controller.addUsBankWithdrawalAccount(usBankDetails),
            ),
          ).rejects.toThrow(/503/u);

          expect(handlers.registerFiatAddress).toHaveBeenCalledTimes(2);
        });
      });

      it('uses the saved account when MoonPay answers that it is already registered', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          const handlers = registerAddHandlers(rootMessenger, {
            registerFiatAddress: vi
              .fn()
              .mockRejectedValue(
                proxyError(409, 'BANK_ACCOUNT_ALREADY_REGISTERED'),
              ),
          });

          const result = await settleWithTimers(
            controller.addUsBankWithdrawalAccount(usBankDetails),
          );

          expect(result.ready).toBe(true);
          expect(result.account).toStrictEqual(storedAccounts[0]);
          expect(handlers.createWithdrawalAutoramp).toHaveBeenCalledTimes(1);
        });
      });

      it.each([
        [400, 'INVALID_ROUTING_NUMBER', 'invalid_details'],
        [400, 'MISSING_POSTAL_ADDRESS', 'invalid_details'],
        [422, 'THIRD_PARTY_NOT_AVAILABLE', 'third_party_not_allowed'],
      ])(
        'throws a typed error when the registration is refused with %i %s',
        async (status, reason, code) => {
          await withController(async ({ controller, rootMessenger }) => {
            const handlers = registerAddHandlers(rootMessenger, {
              registerFiatAddress: vi
                .fn()
                .mockRejectedValue(proxyError(status, reason)),
            });

            const result = settleWithTimers(
              controller.addUsBankWithdrawalAccount(usBankDetails),
            );

            await expect(result).rejects.toBeInstanceOf(WithdrawalAccountError);
            await expect(result).rejects.toMatchObject({ code, reason });
            expect(handlers.createWithdrawalAutoramp).not.toHaveBeenCalled();
            expect(controller.state.withdrawalAccounts).toStrictEqual([]);
          });
        },
      );

      it.each([
        ['an unavailable proxy', proxyError(503)],
        ['a conflict for an account that is not saved', proxyError(409)],
        ['an unprocessable request without a known code', proxyError(422)],
        ['a network failure', new Error('network down')],
        ['a rejection that is not an error', 'boom'],
      ])('rethrows a registration failure from %s', async (_case, error) => {
        await withController(async ({ controller, rootMessenger }) => {
          registerAddHandlers(rootMessenger, {
            getFiatAddresses: vi.fn().mockResolvedValue([]),
            registerFiatAddress: vi.fn().mockRejectedValue(error),
          });

          await expect(
            settleWithTimers(
              controller.addUsBankWithdrawalAccount(usBankDetails),
            ),
          ).rejects.toBe(error);
        });
      });

      it.each(['RegistrationFailed', 'AuthorizationFailed'])(
        'throws registration_failed when the account reads %s',
        async (status) => {
          await withController(async ({ controller, rootMessenger }) => {
            const handlers = registerAddHandlers(rootMessenger, {
              getFiatAddresses: vi
                .fn()
                .mockResolvedValueOnce([])
                .mockResolvedValue([{ ...fiatAddress, status }]),
            });

            await expect(
              settleWithTimers(
                controller.addUsBankWithdrawalAccount(usBankDetails),
              ),
            ).rejects.toMatchObject({
              code: 'registration_failed',
              reason: status,
            });
            expect(handlers.createWithdrawalAutoramp).not.toHaveBeenCalled();
          });
        },
      );

      it('returns not ready, without creating an autoramp, when the registration takes too long', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          const handlers = registerAddHandlers(rootMessenger, {
            getFiatAddresses: vi
              .fn()
              .mockResolvedValueOnce([])
              .mockResolvedValue([pendingFiatAddress]),
          });

          expect(
            await settleWithTimers(
              controller.addUsBankWithdrawalAccount(usBankDetails),
            ),
          ).toStrictEqual({
            ready: false,
            account: { ...storedAccounts[0], status: 'RegistrationPending' },
          });
          expect(handlers.createWithdrawalAutoramp).not.toHaveBeenCalled();
          expect(controller.state.withdrawalAccounts).toStrictEqual([
            { ...storedAccounts[0], status: 'RegistrationPending' },
          ]);
        });
      });

      it('keeps waiting on the registered account when a read leaves it out', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          registerAddHandlers(rootMessenger, {
            getFiatAddresses: vi
              .fn()
              .mockResolvedValueOnce([])
              .mockResolvedValueOnce([])
              .mockResolvedValue([fiatAddress]),
          });

          const result = await settleWithTimers(
            controller.addUsBankWithdrawalAccount(usBankDetails),
          );

          expect(result.ready).toBe(true);
        });
      });

      it('rethrows when a saved account read fails while waiting', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          registerAddHandlers(rootMessenger, {
            getFiatAddresses: vi
              .fn()
              .mockResolvedValueOnce([])
              .mockRejectedValue(new Error('proxy down')),
          });

          await expect(
            settleWithTimers(
              controller.addUsBankWithdrawalAccount(usBankDetails),
            ),
          ).rejects.toThrow('proxy down');
        });
      });

      it('rethrows when the withdrawal autoramps cannot be read before the create', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          const handlers = registerAddHandlers(rootMessenger, {
            getWithdrawalAutoramps: vi
              .fn()
              .mockRejectedValue(new Error('proxy down')),
          });

          await expect(
            settleWithTimers(
              controller.addUsBankWithdrawalAccount(usBankDetails),
            ),
          ).rejects.toThrow('proxy down');
          expect(handlers.createWithdrawalAutoramp).not.toHaveBeenCalled();
        });
      });

      it('throws limit_reached when the proxy refuses another autoramp', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          const handlers = registerAddHandlers(rootMessenger, {
            createWithdrawalAutoramp: vi
              .fn()
              .mockRejectedValue(proxyError(409, 'AUTORAMP_LIMIT_REACHED')),
          });

          await expect(
            settleWithTimers(
              controller.addUsBankWithdrawalAccount(usBankDetails),
            ),
          ).rejects.toMatchObject({
            name: 'WithdrawalAccountError',
            code: 'limit_reached',
            reason: 'AUTORAMP_LIMIT_REACHED',
          });
          expect(handlers.createWithdrawalAutoramp).toHaveBeenCalledTimes(1);
        });
      });

      it.each(['AUTORAMP_CREATE_IN_PROGRESS', 'RECIPIENT_NOT_READY'])(
        'retries a create refused with %s',
        async (reason) => {
          await withController(async ({ controller, rootMessenger }) => {
            const handlers = registerAddHandlers(rootMessenger, {
              createWithdrawalAutoramp: vi
                .fn()
                .mockRejectedValueOnce(proxyError(409, reason))
                .mockResolvedValue(withdrawalAutoramp),
            });

            const result = await settleWithTimers(
              controller.addUsBankWithdrawalAccount(usBankDetails),
            );

            expect(result.ready).toBe(true);
            expect(handlers.createWithdrawalAutoramp).toHaveBeenCalledTimes(2);
          });
        },
      );

      it('returns not ready, with the account saved, when the create is still refused for now after three attempts', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          const handlers = registerAddHandlers(rootMessenger, {
            createWithdrawalAutoramp: vi
              .fn()
              .mockRejectedValue(
                proxyError(409, 'AUTORAMP_CREATE_IN_PROGRESS'),
              ),
          });

          expect(
            await settleWithTimers(
              controller.addUsBankWithdrawalAccount(usBankDetails),
            ),
          ).toStrictEqual({ ready: false, account: storedAccounts[0] });
          expect(handlers.createWithdrawalAutoramp).toHaveBeenCalledTimes(3);
          expect(handlers.getWithdrawalAutoramp).not.toHaveBeenCalled();
        });
      });

      it('reuses a saved account typed with separators', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          const handlers = registerAddHandlers(rootMessenger, {
            getFiatAddresses: vi.fn().mockResolvedValue([fiatAddress]),
            getWithdrawalAutoramps: vi
              .fn()
              .mockResolvedValue([withdrawalAutoramp]),
          });

          const result = await settleWithTimers(
            controller.addUsBankWithdrawalAccount({
              ...usBankDetails,
              routingNumber: '111 000 025',
              accountNumber: '000-111-2223',
            }),
          );

          expect(result.account.id).toBe('fa-1');
          expect(handlers.registerFiatAddress).not.toHaveBeenCalled();
        });
      });

      it('creates the autoramp of a saved account with its saved numbers, not the typed ones', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          const handlers = registerAddHandlers(rootMessenger, {
            getFiatAddresses: vi.fn().mockResolvedValue([fiatAddress]),
            getWithdrawalAutoramps: vi
              .fn()
              .mockResolvedValue([
                { ...withdrawalAutoramp, id: 'ar-old', status: 'Cancelled' },
              ]),
            createWithdrawalAutoramp: vi
              .fn()
              .mockResolvedValue(withdrawalAutoramp),
          });

          await settleWithTimers(
            controller.addUsBankWithdrawalAccount({
              ...usBankDetails,
              routingNumber: '111-000-025',
              accountNumber: '000 111 2223',
            }),
          );

          expect(handlers.createWithdrawalAutoramp).toHaveBeenCalledWith(
            achCreateBody,
          );
        });
      });

      it('registers and creates with digits only when the numbers are typed with separators', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          const handlers = registerAddHandlers(rootMessenger);

          await settleWithTimers(
            controller.addUsBankWithdrawalAccount({
              ...usBankDetails,
              routingNumber: '111-000-025',
              accountNumber: '000 111 2223',
            }),
          );

          expect(handlers.registerFiatAddress).toHaveBeenCalledWith(
            expect.objectContaining({
              bank_details: expect.objectContaining({
                account_identifier: {
                  type: 'ACH',
                  routing_number: '111000025',
                  account_number: '0001112223',
                },
              }),
            }),
          );
          expect(handlers.createWithdrawalAutoramp).toHaveBeenCalledWith(
            achCreateBody,
          );
        });
      });

      it('rethrows a create failure without a retryable code', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          const error = proxyError(503);
          const handlers = registerAddHandlers(rootMessenger, {
            createWithdrawalAutoramp: vi.fn().mockRejectedValue(error),
          });

          await expect(
            settleWithTimers(
              controller.addUsBankWithdrawalAccount(usBankDetails),
            ),
          ).rejects.toBe(error);
          expect(handlers.createWithdrawalAutoramp).toHaveBeenCalledTimes(1);
        });
      });

      it.each(['Rejected', 'Cancelled'])(
        'throws autoramp_rejected when the autoramp reads %s',
        async (status) => {
          await withController(async ({ controller, rootMessenger }) => {
            registerAddHandlers(rootMessenger, {
              getWithdrawalAutoramp: vi
                .fn()
                .mockResolvedValue({ ...authorizedAutoramp, status }),
            });

            await expect(
              settleWithTimers(
                controller.addUsBankWithdrawalAccount(usBankDetails),
              ),
            ).rejects.toMatchObject({
              code: 'autoramp_rejected',
              reason: status,
            });
          });
        },
      );

      it('keeps waiting while the autoramp has an address but is not approved yet', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          const handlers = registerAddHandlers(rootMessenger, {
            getWithdrawalAutoramp: vi
              .fn()
              .mockResolvedValueOnce({
                ...withdrawalAutoramp,
                status: 'DepositAccountAdded',
              })
              .mockResolvedValue(withdrawalAutoramp),
          });

          const result = await settleWithTimers(
            controller.addUsBankWithdrawalAccount(usBankDetails),
          );

          expect(result.ready).toBe(true);
          expect(handlers.getWithdrawalAutoramp).toHaveBeenCalledTimes(2);
        });
      });

      it('prefers the registered one of two saved accounts with the same numbers', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          const handlers = registerAddHandlers(rootMessenger, {
            getFiatAddresses: vi.fn().mockResolvedValue([
              {
                ...fiatAddress,
                id: 'fa-failed',
                status: 'RegistrationFailed',
              },
              fiatAddress,
            ]),
          });

          const result = await settleWithTimers(
            controller.addUsBankWithdrawalAccount(usBankDetails),
          );

          expect(result.account.id).toBe('fa-1');
          expect(handlers.registerFiatAddress).not.toHaveBeenCalled();
        });
      });

      it('registers again when the only saved match failed its registration', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          const handlers = registerAddHandlers(rootMessenger, {
            getFiatAddresses: vi
              .fn()
              .mockResolvedValueOnce([
                {
                  ...fiatAddress,
                  id: 'fa-failed',
                  status: 'RegistrationFailed',
                },
              ])
              .mockResolvedValue([fiatAddress]),
          });

          const result = await settleWithTimers(
            controller.addUsBankWithdrawalAccount(usBankDetails),
          );

          expect(handlers.registerFiatAddress).toHaveBeenCalledTimes(1);
          expect(result.ready).toBe(true);
        });
      });

      it('returns not ready with the autoramp when its deposit address takes too long', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          const handlers = registerAddHandlers(rootMessenger, {
            getWithdrawalAutoramp: vi
              .fn()
              .mockResolvedValue(authorizedAutoramp),
          });

          expect(
            await settleWithTimers(
              controller.addUsBankWithdrawalAccount(usBankDetails),
            ),
          ).toStrictEqual({
            ready: false,
            account: storedAccounts[0],
            autoramp: {
              id: 'ar-withdrawal',
              status: 'Authorized',
              currency: 'USD',
              accountId: 'fa-1',
            },
          });
          expect(handlers.getWithdrawalAutoramp).toHaveBeenCalledTimes(29);
        });
      });

      it('rethrows when the autoramp cannot be read while waiting for its address', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          registerAddHandlers(rootMessenger, {
            getWithdrawalAutoramp: vi
              .fn()
              .mockRejectedValue(new Error('proxy down')),
          });

          await expect(
            settleWithTimers(
              controller.addUsBankWithdrawalAccount(usBankDetails),
            ),
          ).rejects.toThrow('proxy down');
        });
      });

      it('still returns the saved account when the refresh after it fails', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          registerAddHandlers(rootMessenger, {
            getPixAddresses: vi.fn().mockRejectedValue(new Error('proxy down')),
          });

          const result = await settleWithTimers(
            controller.addUsBankWithdrawalAccount(usBankDetails),
          );

          expect(result.ready).toBe(true);
          expect(controller.state.withdrawalAccounts).toStrictEqual([]);
        });
      });

      it('stores the new account even when a refresh started before the add', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          let resolveEarlierList: (value: NeoBankFiatAddress[]) => void = () =>
            undefined;
          const handlers = registerAddHandlers(rootMessenger, {
            getFiatAddresses: vi
              .fn()
              .mockImplementationOnce(
                async () =>
                  await new Promise<NeoBankFiatAddress[]>((resolve) => {
                    resolveEarlierList = resolve;
                  }),
              )
              .mockResolvedValueOnce([])
              .mockResolvedValue([fiatAddress]),
            registerFiatAddress: vi.fn().mockResolvedValue(fiatAddress),
            getWithdrawalAutoramps: vi
              .fn()
              .mockResolvedValueOnce([])
              .mockResolvedValueOnce([])
              .mockResolvedValue([withdrawalAutoramp]),
            createWithdrawalAutoramp: vi
              .fn()
              .mockResolvedValue(withdrawalAutoramp),
          });

          const earlierRefresh = controller.refreshWithdrawalState();
          const add = controller.addUsBankWithdrawalAccount(usBankDetails);
          await vi.waitFor(() =>
            expect(handlers.createWithdrawalAutoramp).toHaveBeenCalled(),
          );
          resolveEarlierList([]);
          await earlierRefresh;
          await add;

          expect(controller.state.withdrawalAccounts).toStrictEqual([
            storedAccounts[0],
          ]);
          expect(controller.state.withdrawalAutoramps).toStrictEqual(
            storedAutoramps,
          );
        });
      });
    });

    describe('addUsBankWithdrawalAccount after a failed refresh', () => {
      it('stores the new account when a refresh started before the add fails', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          let rejectEarlierList: (error: Error) => void = () => undefined;
          const handlers = registerAddHandlers(rootMessenger, {
            getFiatAddresses: vi
              .fn()
              .mockImplementationOnce(
                async () =>
                  await new Promise<NeoBankFiatAddress[]>(
                    (_resolve, reject) => {
                      rejectEarlierList = reject;
                    },
                  ),
              )
              .mockResolvedValueOnce([])
              .mockResolvedValue([fiatAddress]),
            registerFiatAddress: vi.fn().mockResolvedValue(fiatAddress),
            getWithdrawalAutoramps: vi
              .fn()
              .mockResolvedValueOnce([])
              .mockResolvedValueOnce([])
              .mockResolvedValue([withdrawalAutoramp]),
            createWithdrawalAutoramp: vi
              .fn()
              .mockResolvedValue(withdrawalAutoramp),
          });

          const earlierRefresh = controller.refreshWithdrawalState();
          earlierRefresh.catch(() => undefined);
          const add = controller.addUsBankWithdrawalAccount(usBankDetails);
          await vi.waitFor(() =>
            expect(handlers.createWithdrawalAutoramp).toHaveBeenCalled(),
          );
          rejectEarlierList(new Error('proxy down'));
          await expect(earlierRefresh).rejects.toThrow('proxy down');
          await add;

          expect(controller.state.withdrawalAccounts).toStrictEqual([
            storedAccounts[0],
          ]);
        });
      });
    });

    describe('addPixWithdrawalAccount', () => {
      const pixDetails: PixWithdrawalAccountDetails = {
        label: 'Mine',
        holder: {
          type: 'Individual',
          givenName: 'Ada',
          familyName: 'Lovelace',
        },
        pixKeyType: 'EMAIL',
        pixKey: 'someone@example.com',
      };
      const pixAutoramp: NeoBankWithdrawalAutorampResponse = {
        id: 'ar-pix',
        status: 'Approved',
        kind: 'Offramp',
        destination_currency: { type: 'Fiat', code: 'BRL' },
        deposit_rails: [{ type: 'Crypto', chain: 'Monad', address: '0xpix' }],
        recipient: { account: { type: 'EMAIL', key: 'someone@example.com' } },
      };
      const storedPixAutoramp = {
        id: 'ar-pix',
        status: 'Approved',
        currency: 'BRL' as const,
        depositAddress: '0xpix',
        accountId: 'pix-1',
      };

      /**
       * Registers the service actions a Pix add uses. By default a new key is
       * registered, turns `Registered` on the next read, and gets an
       * autoramp that already has its deposit address.
       *
       * @param rootMessenger - The root messenger.
       * @param overrides - Handlers to use instead of the defaults.
       * @returns Every handler.
       */
      const registerPixAddHandlers = (
        rootMessenger: RootMessenger,
        overrides: Partial<AddHandlers> = {},
      ): AddHandlers =>
        registerAddHandlers(rootMessenger, {
          getFiatAddresses: vi.fn().mockResolvedValue([]),
          getPixAddresses: vi
            .fn()
            .mockResolvedValueOnce([])
            .mockResolvedValue([pixAddress]),
          getWithdrawalAutoramps: vi
            .fn()
            .mockResolvedValueOnce([])
            .mockResolvedValue([pixAutoramp]),
          registerPixAddress: vi
            .fn()
            .mockResolvedValue({ id: 'pix-1', status: 'RegistrationPending' }),
          createWithdrawalAutoramp: vi.fn().mockResolvedValue(pixAutoramp),
          ...overrides,
        });

      beforeEach(() => {
        vi.useFakeTimers();
      });

      afterEach(() => {
        vi.useRealTimers();
      });

      it('registers the key, creates its autoramp and stores both', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          const handlers = registerPixAddHandlers(rootMessenger);

          expect(
            await settleWithTimers(
              controller.addPixWithdrawalAccount(pixDetails),
            ),
          ).toStrictEqual({
            ready: true,
            account: storedAccounts[1],
            autoramp: storedPixAutoramp,
          });
          expect(handlers.registerPixAddress).toHaveBeenCalledWith({
            label: 'Mine',
            recipient: {
              recipient: {
                type: 'Individual',
                given_name: 'Ada',
                family_name: 'Lovelace',
              },
              account: { type: 'EMAIL', key: 'someone@example.com' },
            },
          });
          expect(handlers.createWithdrawalAutoramp).toHaveBeenCalledWith({
            type: 'market',
            source_currencies: [
              { type: 'Crypto', token: 'mUSD', blockchain: 'Monad' },
            ],
            destination_currency: { type: 'Fiat', code: 'BRL' },
            recipient_account: { type: 'Pix', id: 'pix-1' },
          });
          expect(handlers.getWithdrawalAutoramp).not.toHaveBeenCalled();
          expect(controller.state.withdrawalAccounts).toStrictEqual([
            storedAccounts[1],
          ]);
          expect(controller.state.withdrawalAutoramps).toStrictEqual([
            storedPixAutoramp,
          ]);
        });
      });

      it('reuses a saved key and its open autoramp', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          const handlers = registerPixAddHandlers(rootMessenger, {
            getPixAddresses: vi.fn().mockResolvedValue([pixAddress]),
            getWithdrawalAutoramps: vi.fn().mockResolvedValue([pixAutoramp]),
          });

          const result = await settleWithTimers(
            controller.addPixWithdrawalAccount(pixDetails),
          );

          expect(result.ready).toBe(true);
          expect(handlers.registerPixAddress).not.toHaveBeenCalled();
          expect(handlers.createWithdrawalAutoramp).not.toHaveBeenCalled();
        });
      });

      it('reuses a saved key that MoonPay stored in another form', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          const handlers = registerPixAddHandlers(rootMessenger, {
            getPixAddresses: vi.fn().mockResolvedValue([pixAddress]),
            getWithdrawalAutoramps: vi.fn().mockResolvedValue([pixAutoramp]),
          });

          const result = await settleWithTimers(
            controller.addPixWithdrawalAccount({
              ...pixDetails,
              pixKey: ' Someone@Example.com ',
            }),
          );

          expect(result.account.id).toBe('pix-1');
          expect(handlers.registerPixAddress).not.toHaveBeenCalled();
        });
      });

      it('registers a key saved under another type as a new key', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          const handlers = registerPixAddHandlers(rootMessenger);

          await settleWithTimers(
            controller.addPixWithdrawalAccount({
              ...pixDetails,
              pixKeyType: 'EVP',
            }),
          );

          expect(handlers.registerPixAddress).toHaveBeenCalledTimes(1);
        });
      });

      it('uses the saved key when MoonPay answers with a conflict', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          registerPixAddHandlers(rootMessenger, {
            registerPixAddress: vi.fn().mockRejectedValue(proxyError(409)),
          });

          const result = await settleWithTimers(
            controller.addPixWithdrawalAccount(pixDetails),
          );

          expect(result.account).toStrictEqual(storedAccounts[1]);
        });
      });

      it.each([
        [400, undefined, 'HTTP 400'],
        [422, undefined, 'HTTP 422'],
        [422, 'PIX_KEY_INVALID', 'PIX_KEY_INVALID'],
      ])(
        'throws invalid_details when the key is refused with %i',
        async (status, code, reason) => {
          await withController(async ({ controller, rootMessenger }) => {
            registerPixAddHandlers(rootMessenger, {
              registerPixAddress: vi
                .fn()
                .mockRejectedValue(proxyError(status, code)),
            });

            await expect(
              settleWithTimers(controller.addPixWithdrawalAccount(pixDetails)),
            ).rejects.toMatchObject({ code: 'invalid_details', reason });
          });
        },
      );

      it('rethrows any other registration failure', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          const error = proxyError(503);
          registerPixAddHandlers(rootMessenger, {
            registerPixAddress: vi.fn().mockRejectedValue(error),
          });

          await expect(
            settleWithTimers(controller.addPixWithdrawalAccount(pixDetails)),
          ).rejects.toBe(error);
        });
      });

      it.each([null, { id: '', status: 'Registered' }, { id: 'pix-1' }])(
        'throws when the registration response is %o',
        async (response) => {
          await withController(async ({ controller, rootMessenger }) => {
            registerPixAddHandlers(rootMessenger, {
              registerPixAddress: vi.fn().mockResolvedValue(response),
            });

            await expect(
              settleWithTimers(controller.addPixWithdrawalAccount(pixDetails)),
            ).rejects.toThrow(
              'Saving the Pix key returned an unexpected response',
            );
          });
        },
      );
    });

    describe('loadWithdrawalState resuming an unfinished add', () => {
      /**
       * Registers the service actions a load uses.
       *
       * @param rootMessenger - The root messenger.
       * @param lists - The saved lists to return.
       * @param createWithdrawalAutoramp - The create handler.
       * @returns The list and create handlers.
       */
      const registerResumeHandlers = (
        rootMessenger: RootMessenger,
        lists: Parameters<typeof registerWithdrawalHandlers>[1],
        createWithdrawalAutoramp: Mock = vi
          .fn()
          .mockResolvedValue(withdrawalAutoramp),
      ): ReturnType<typeof registerWithdrawalHandlers> & {
        createWithdrawalAutoramp: Mock;
      } => {
        const handlers = registerWithdrawalHandlers(rootMessenger, lists);
        rootMessenger.registerActionHandler(
          'NeoBankService:getCustomerAbilities',
          vi.fn().mockResolvedValue({
            fiat_deposit: {},
            fiat_payout: {},
            currencies: [],
            blocking_abilities: {},
          }),
        );
        rootMessenger.registerActionHandler(
          'NeoBankService:getWithdrawalLimit',
          vi.fn().mockResolvedValue(null),
        );
        rootMessenger.registerActionHandler(
          'NeoBankService:createWithdrawalAutoramp',
          createWithdrawalAutoramp,
        );
        return { ...handlers, createWithdrawalAutoramp };
      };

      it('creates the missing autoramp of a registered Pix key and stores it', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          const handlers = registerResumeHandlers(rootMessenger, {});

          expect(
            await controller.loadWithdrawalState({
              payoutCurrencies: ['USD', 'BRL'],
            }),
          ).toStrictEqual({ skipped: false, failed: [] });
          expect(handlers.createWithdrawalAutoramp).toHaveBeenCalledTimes(1);
          expect(handlers.createWithdrawalAutoramp).toHaveBeenCalledWith(
            expect.objectContaining({
              recipient_account: { type: 'Pix', id: 'pix-1' },
            }),
          );
          expect(handlers.getPixAddresses).toHaveBeenCalledTimes(2);
        });
      });

      it('resumes a currency that a later call adds while a load runs', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          const handlers = registerResumeHandlers(rootMessenger, {});

          const [first, second] = await Promise.all([
            controller.loadWithdrawalState({ payoutCurrencies: ['USD'] }),
            controller.loadWithdrawalState({
              payoutCurrencies: ['USD', 'BRL'],
            }),
          ]);

          expect(first).toStrictEqual({ skipped: false, failed: [] });
          expect(second).toStrictEqual({ skipped: false, failed: [] });
          expect(handlers.createWithdrawalAutoramp).toHaveBeenCalledTimes(1);
          expect(handlers.createWithdrawalAutoramp).toHaveBeenCalledWith(
            expect.objectContaining({
              recipient_account: { type: 'Pix', id: 'pix-1' },
            }),
          );
        });
      });

      it('joins a running load that already covers every requested currency', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          const handlers = registerResumeHandlers(rootMessenger, {
            pixAddresses: [],
          });

          await Promise.all([
            controller.loadWithdrawalState({
              payoutCurrencies: ['USD', 'BRL'],
            }),
            controller.loadWithdrawalState({ payoutCurrencies: ['BRL'] }),
          ]);

          expect(handlers.getFiatAddresses).toHaveBeenCalledTimes(1);
        });
      });

      it('creates the missing autoramp of a US account from its saved numbers', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          const handlers = registerResumeHandlers(rootMessenger, {
            autoramps: [],
          });

          await controller.loadWithdrawalState({ payoutCurrencies: ['USD'] });

          expect(handlers.createWithdrawalAutoramp).toHaveBeenCalledTimes(1);
          expect(handlers.createWithdrawalAutoramp).toHaveBeenCalledWith(
            achCreateBody,
          );
        });
      });

      it('creates the autoramp of an account whose only autoramp is closed', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          const handlers = registerResumeHandlers(rootMessenger, {
            autoramps: [{ ...withdrawalAutoramp, status: 'Cancelled' }],
          });

          await controller.loadWithdrawalState({ payoutCurrencies: ['USD'] });

          expect(handlers.createWithdrawalAutoramp).toHaveBeenCalledWith(
            achCreateBody,
          );
        });
      });

      it('leaves alone accounts in a closed currency, still registering, or with an open autoramp', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          const handlers = registerResumeHandlers(rootMessenger, {
            pixAddresses: [{ ...pixAddress, status: 'RegistrationPending' }],
          });

          await controller.loadWithdrawalState({
            payoutCurrencies: ['USD', 'BRL'],
          });
          await controller.loadWithdrawalState({ payoutCurrencies: ['USD'] });

          expect(handlers.createWithdrawalAutoramp).not.toHaveBeenCalled();
          expect(handlers.getFiatAddresses).toHaveBeenCalledTimes(2);
        });
      });

      it('skips a US account missing from the second read', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          const handlers = registerResumeHandlers(rootMessenger, {
            autoramps: [],
          });
          handlers.getFiatAddresses
            .mockResolvedValueOnce([fiatAddress])
            .mockResolvedValueOnce([]);

          await controller.loadWithdrawalState({ payoutCurrencies: ['USD'] });

          expect(handlers.createWithdrawalAutoramp).not.toHaveBeenCalled();
        });
      });

      it('creates the missing autoramp only once, even when the next load still misses it', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          const handlers = registerResumeHandlers(rootMessenger, {});

          await controller.loadWithdrawalState({ payoutCurrencies: ['BRL'] });
          await controller.loadWithdrawalState({ payoutCurrencies: ['BRL'] });

          expect(handlers.createWithdrawalAutoramp).toHaveBeenCalledTimes(1);
        });
      });

      it('does not create a new autoramp for an account whose last one MoonPay rejected', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          const handlers = registerResumeHandlers(rootMessenger, {
            autoramps: [{ ...withdrawalAutoramp, status: 'Rejected' }],
          });

          await controller.loadWithdrawalState({ payoutCurrencies: ['USD'] });

          expect(handlers.createWithdrawalAutoramp).not.toHaveBeenCalled();
        });
      });

      it('does not ask again after the limit refused the autoramp', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          const handlers = registerResumeHandlers(
            rootMessenger,
            {},
            vi
              .fn()
              .mockRejectedValue(proxyError(409, 'AUTORAMP_LIMIT_REACHED')),
          );

          await controller.loadWithdrawalState({ payoutCurrencies: ['BRL'] });
          await controller.loadWithdrawalState({ payoutCurrencies: ['BRL'] });

          expect(handlers.createWithdrawalAutoramp).toHaveBeenCalledTimes(1);
        });
      });

      it('asks again on the next load after another create failure, without failing the load', async () => {
        vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
        await withController(async ({ controller, rootMessenger }) => {
          const handlers = registerResumeHandlers(
            rootMessenger,
            {},
            vi.fn().mockRejectedValue(proxyError(503)),
          );

          expect(
            await controller.loadWithdrawalState({ payoutCurrencies: ['BRL'] }),
          ).toStrictEqual({ skipped: false, failed: [] });
          await controller.loadWithdrawalState({ payoutCurrencies: ['BRL'] });

          expect(handlers.createWithdrawalAutoramp).toHaveBeenCalledTimes(2);
          expect(controller.state.withdrawalStateFetchedAt).toBe(
            1_700_000_000_000,
          );
        });
      });

      it('does not fail the load when the saved numbers cannot be read', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          const handlers = registerResumeHandlers(rootMessenger, {
            autoramps: [],
          });
          handlers.getFiatAddresses
            .mockResolvedValueOnce([fiatAddress])
            .mockRejectedValueOnce(new Error('proxy down'));

          expect(
            await controller.loadWithdrawalState({ payoutCurrencies: ['USD'] }),
          ).toStrictEqual({ skipped: false, failed: [] });
          expect(handlers.createWithdrawalAutoramp).not.toHaveBeenCalled();
        });
      });
    });

    describe('loadWithdrawalState', () => {
      const payoutAbilities: NeoBankCustomerAbilities = {
        fiat_deposit: {},
        fiat_payout: { usd: { ach: 'Active', ach_thirdparty: 'Pending' } },
        currencies: [],
        blocking_abilities: {},
      };
      const withdrawalLimit: NeoBankWithdrawalLimit = {
        currency: 'EUR',
        limit: '25000.00',
        used: '587.70',
        remaining: '24412.30',
      };

      const registerLoadHandlers = (
        rootMessenger: RootMessenger,
        {
          getCustomerAbilities = vi.fn().mockResolvedValue(payoutAbilities),
          getWithdrawalLimit = vi.fn().mockResolvedValue(withdrawalLimit),
        }: { getCustomerAbilities?: Mock; getWithdrawalLimit?: Mock } = {},
      ): ReturnType<typeof registerWithdrawalHandlers> & {
        getCustomerAbilities: Mock;
        getWithdrawalLimit: Mock;
      } => {
        const listHandlers = registerWithdrawalHandlers(rootMessenger);
        rootMessenger.registerActionHandler(
          'NeoBankService:getCustomerAbilities',
          getCustomerAbilities,
        );
        rootMessenger.registerActionHandler(
          'NeoBankService:getWithdrawalLimit',
          getWithdrawalLimit,
        );
        return { ...listHandlers, getCustomerAbilities, getWithdrawalLimit };
      };

      it('makes no network call when no payout currency is open', async () => {
        await withController(async ({ controller }) => {
          expect(
            await controller.loadWithdrawalState({ payoutCurrencies: [] }),
          ).toStrictEqual({ skipped: true, failed: [] });
          expect(controller.state.withdrawalStateFetchedAt).toBeNull();
        });
      });

      it('stores the saved accounts, payout abilities and limit', async () => {
        vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
        await withController(async ({ controller, rootMessenger }) => {
          registerLoadHandlers(rootMessenger);

          expect(
            await controller.loadWithdrawalState({
              payoutCurrencies: ['USD', 'BRL'],
            }),
          ).toStrictEqual({ skipped: false, failed: [] });
          expect(controller.state.withdrawalAccounts).toStrictEqual(
            storedAccounts,
          );
          expect(controller.state.withdrawalAutoramps).toStrictEqual(
            storedAutoramps,
          );
          expect(controller.state.vbaCustomerAbilities).toStrictEqual(
            payoutAbilities,
          );
          expect(controller.state.withdrawalLimit).toStrictEqual(
            withdrawalLimit,
          );
          expect(controller.state.withdrawalStateFetchedAt).toBe(
            1_700_000_000_000,
          );
        });
      });

      it('keeps the stored limit and still stores the accounts when the limit fails', async () => {
        await withController(
          {
            options: {
              state: { withdrawalLimit, withdrawalStateFetchedAt: 1 },
            },
          },
          async ({ controller, rootMessenger }) => {
            registerLoadHandlers(rootMessenger, {
              getWithdrawalLimit: vi
                .fn()
                .mockRejectedValue(new Error('proxy down')),
            });

            expect(
              await controller.loadWithdrawalState({
                payoutCurrencies: ['USD'],
              }),
            ).toStrictEqual({ skipped: false, failed: ['limit'] });
            expect(controller.state.withdrawalLimit).toStrictEqual(
              withdrawalLimit,
            );
            expect(controller.state.withdrawalAccounts).toStrictEqual(
              storedAccounts,
            );
            expect(controller.state.withdrawalStateFetchedAt).toBe(1);
          },
        );
      });

      it('leaves the deposit state alone when the withdraw fetches fail', async () => {
        const depositAbilities: NeoBankCustomerAbilities = {
          ...payoutAbilities,
          fiat_deposit: { usd: { ach: 'Active', ach_thirdparty: 'Active' } },
        };
        await withController(
          { options: { state: { vbaCustomerAbilities: depositAbilities } } },
          async ({ controller, rootMessenger }) => {
            controller.addAutoramp({
              id: 'autoramp-deposit',
              customerId: 'customer-1',
              walletAddress: '0xabc',
              status: AutorampStatus.Approved,
            });
            const handlers = registerLoadHandlers(rootMessenger, {
              getCustomerAbilities: vi
                .fn()
                .mockRejectedValue(new Error('proxy down')),
              getWithdrawalLimit: vi
                .fn()
                .mockRejectedValue(new Error('proxy down')),
            });
            handlers.getFiatAddresses.mockRejectedValue(
              new Error('proxy down'),
            );
            const autorampsBefore = controller.state.autoramps;

            expect(
              await controller.loadWithdrawalState({
                payoutCurrencies: ['USD'],
              }),
            ).toStrictEqual({
              skipped: false,
              failed: ['accounts', 'abilities', 'limit'],
            });
            expect(controller.state.autoramps).toStrictEqual(autorampsBefore);
            expect(controller.state.vbaCustomerAbilities).toStrictEqual(
              depositAbilities,
            );
            expect(controller.state.withdrawalStateFetchedAt).toBeNull();
          },
        );
      });

      it('treats a 404 from the abilities and limit reads as no customer yet', async () => {
        await withController(
          {
            options: {
              state: { vbaCustomerAbilities: payoutAbilities, withdrawalLimit },
            },
          },
          async ({ controller, rootMessenger }) => {
            registerLoadHandlers(rootMessenger, {
              getCustomerAbilities: vi
                .fn()
                .mockRejectedValue(new HttpError(404, 'not found')),
              // A non-class error carrying the status, as some layers rethrow.
              getWithdrawalLimit: vi
                .fn()
                .mockRejectedValue({ httpStatus: 404, message: 'not found' }),
            });

            expect(
              await controller.loadWithdrawalState({
                payoutCurrencies: ['BRL'],
              }),
            ).toStrictEqual({ skipped: false, failed: [] });
            expect(controller.state.vbaCustomerAbilities).toStrictEqual(
              payoutAbilities,
            );
            expect(controller.state.withdrawalLimit).toBeNull();
            expect(controller.state.withdrawalStateFetchedAt).not.toBeNull();
          },
        );
      });

      it('does not overwrite abilities refreshed while the load waits on another part', async () => {
        const newerAbilities: NeoBankCustomerAbilities = {
          ...payoutAbilities,
          fiat_payout: { usd: { ach: 'Active', ach_thirdparty: 'Active' } },
        };
        await withController(async ({ controller, rootMessenger }) => {
          let resolveLimit: (value: NeoBankWithdrawalLimit) => void = () =>
            undefined;
          registerLoadHandlers(rootMessenger, {
            getCustomerAbilities: vi
              .fn()
              .mockResolvedValueOnce(payoutAbilities)
              .mockResolvedValueOnce(newerAbilities),
            getWithdrawalLimit: vi.fn().mockImplementation(
              async () =>
                await new Promise<NeoBankWithdrawalLimit>((resolve) => {
                  resolveLimit = resolve;
                }),
            ),
          });

          const load = controller.loadWithdrawalState({
            payoutCurrencies: ['USD'],
          });
          await new Promise((resolve) => setTimeout(resolve, 0));
          await controller.refreshCustomerAbilities();
          resolveLimit(withdrawalLimit);
          await load;

          expect(controller.state.vbaCustomerAbilities).toStrictEqual(
            newerAbilities,
          );
        });
      });

      it('shares one load between overlapping calls', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          const handlers = registerLoadHandlers(rootMessenger);

          const [first, second] = await Promise.all([
            controller.loadWithdrawalState({ payoutCurrencies: ['USD'] }),
            controller.loadWithdrawalState({ payoutCurrencies: ['USD'] }),
          ]);

          expect(first).toStrictEqual(second);
          expect(handlers.getWithdrawalLimit).toHaveBeenCalledTimes(1);
          expect(handlers.getCustomerAbilities).toHaveBeenCalledTimes(1);
          expect(handlers.getFiatAddresses).toHaveBeenCalledTimes(1);
        });
      });
    });

    it('strips any caller-supplied customer_id and applies the created autoramp', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'NeoBankService:getCustomer',
          async () => ({ id: 'cust-99' }),
        );
        const createAutoramp = vi.fn().mockResolvedValue({
          id: 'ar-new',
          customerId: 'cust-99',
          walletAddress: '0xabc',
          status: AutorampStatus.Created,
        });
        rootMessenger.registerActionHandler(
          'NeoBankService:createAutoramp',
          createAutoramp,
        );

        const created = await controller.createAutoramp(
          { customer_id: 'attacker-supplied', foo: 'bar' },
          { idempotencyKey: 'idem-1' },
        );

        expect(createAutoramp).toHaveBeenCalledWith(
          { foo: 'bar' },
          { idempotencyKey: 'idem-1' },
        );
        expect(created.id).toBe('ar-new');
        expect(
          controller.state.autoramps.find((a) => a.id === 'ar-new')?.customerId,
        ).toBe('cust-99');
      });
    });

    it('uses a different idempotency key for USD and BRL creates', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'AuthenticationController:getSessionProfile',
          async () => ({
            identifierId: 'id-1',
            profileId: 'profile-1',
            canonicalProfileId: 'canonical-1',
            metaMetricsId: 'mm-1',
          }),
        );
        rootMessenger.registerActionHandler(
          'NeoBankService:getCustomer',
          async () => ({ id: 'cust-99' }),
        );
        const createAutoramp = vi.fn().mockResolvedValue({
          id: 'ar-new',
          customerId: 'cust-99',
          walletAddress: '0xabc',
          status: AutorampStatus.Created,
        });
        rootMessenger.registerActionHandler(
          'NeoBankService:createAutoramp',
          createAutoramp,
        );
        controller.addAutoramp({
          id: 'autoramp-cancelled',
          customerId: 'cust-99',
          walletAddress: '0xAbC',
          status: AutorampStatus.Cancelled,
        });

        const usdRequest = {
          ...buildBrazilMusdAutorampRequest('0xAbC'),
          source_currencies: [{ type: 'Fiat', code: ' USD ' }],
        };

        await controller.createAutoramp(
          buildBrazilMusdAutorampRequest('0xAbC'),
          {
            idempotencyKey: 'brl-musd-monad:cust-99:0xabc',
          },
        );
        await controller.createAutoramp(usdRequest, {
          idempotencyKey: 'brl-musd-monad:cust-99:0xabc',
        });

        expect(createAutoramp).toHaveBeenNthCalledWith(
          1,
          expect.objectContaining({
            source_currencies: [{ type: 'Fiat', code: 'BRL' }],
          }),
          {
            idempotencyKey: 'brl-musd-monad:cust-99:0xabc:autoramp-cancelled',
          },
        );
        expect(createAutoramp).toHaveBeenNthCalledWith(
          2,
          expect.objectContaining({
            source_currencies: [{ type: 'Fiat', code: ' USD ' }],
          }),
          {
            idempotencyKey: 'usd-musd-monad:cust-99:0xabc:autoramp-cancelled',
          },
        );
      });
    });

    it('uses a destination-specific idempotency key for EUR creates', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'NeoBankService:getCustomer',
          async () => ({ id: 'cust-99' }),
        );
        const createAutoramp = vi.fn().mockResolvedValue({
          id: 'ar-new',
          customerId: 'cust-99',
          walletAddress: '0xabc',
          status: AutorampStatus.Created,
        });
        rootMessenger.registerActionHandler(
          'NeoBankService:createAutoramp',
          createAutoramp,
        );

        await controller.createAutoramp(buildAutorampRequest('0xAbC', 'EUR'));

        expect(createAutoramp).toHaveBeenCalledWith(expect.anything(), {
          idempotencyKey: 'eur-usdc-monad:cust-99:0xabc',
        });
      });
    });

    it('keys EUR to USDC and EUR to mUSD separately for one wallet', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'NeoBankService:getCustomer',
          async () => ({ id: 'cust-99' }),
        );
        const createAutoramp = vi.fn().mockResolvedValue({
          id: 'ar-new',
          customerId: 'cust-99',
          walletAddress: '0xabc',
          status: AutorampStatus.Created,
        });
        rootMessenger.registerActionHandler(
          'NeoBankService:createAutoramp',
          createAutoramp,
        );

        await controller.createAutoramp(buildAutorampRequest('0xAbC', 'EUR'));
        await controller.createAutoramp(
          buildAutorampRequest('0xAbC', 'EUR', {
            token: 'mUSD',
            blockchain: 'Monad',
          }),
        );

        expect(createAutoramp).toHaveBeenNthCalledWith(1, expect.anything(), {
          idempotencyKey: 'eur-usdc-monad:cust-99:0xabc',
        });
        expect(createAutoramp).toHaveBeenNthCalledWith(2, expect.anything(), {
          idempotencyKey: 'eur-musd-monad:cust-99:0xabc',
        });
      });
    });

    it('falls back to the fiat default destination when the body has none', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'NeoBankService:getCustomer',
          async () => ({ id: 'cust-99' }),
        );
        const createAutoramp = vi.fn().mockResolvedValue({
          id: 'ar-new',
          customerId: 'cust-99',
          walletAddress: '0xabc',
          status: AutorampStatus.Created,
        });
        rootMessenger.registerActionHandler(
          'NeoBankService:createAutoramp',
          createAutoramp,
        );

        await controller.createAutoramp({
          source_currencies: [{ type: 'Fiat', code: 'EUR' }],
          recipient_account: { address: '0xAbC' },
        });

        // The defaulted destination only feeds the key: the body is forwarded
        // unchanged.
        expect(createAutoramp).toHaveBeenCalledWith(
          {
            source_currencies: [{ type: 'Fiat', code: 'EUR' }],
            recipient_account: { address: '0xAbC' },
          },
          { idempotencyKey: 'eur-usdc-monad:cust-99:0xabc' },
        );
      });
    });

    it('leaves terminal route ids out of the key when the stored route differs', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'NeoBankService:getCustomer',
          async () => ({ id: 'cust-99' }),
        );
        const createAutoramp = vi.fn().mockResolvedValue({
          id: 'ar-new',
          customerId: 'cust-99',
          walletAddress: '0xabc',
          status: AutorampStatus.Created,
        });
        rootMessenger.registerActionHandler(
          'NeoBankService:createAutoramp',
          createAutoramp,
        );
        const terminal = (
          id: string,
          route: Pick<AutorampAccount, 'sourceCurrency' | 'destination'>,
        ): AutorampAccount => ({
          id,
          customerId: 'cust-99',
          walletAddress: '0xAbC',
          status: AutorampStatus.Cancelled,
          lastSeenStatus: AutorampStatus.Cancelled,
          updatedAt: 1,
          ...route,
        });
        controller.addAutoramp(
          terminal('ar-eur-musd', {
            sourceCurrency: 'EUR',
            destination: { token: 'mUSD', blockchain: 'Monad' },
          }),
        );
        controller.addAutoramp(
          terminal('ar-eur-usdc', {
            sourceCurrency: 'EUR',
            destination: { token: 'USDC', blockchain: 'Monad' },
          }),
        );
        controller.addAutoramp(terminal('ar-legacy', {}));

        await controller.createAutoramp(buildAutorampRequest('0xAbC', 'EUR'));

        expect(createAutoramp).toHaveBeenCalledWith(expect.anything(), {
          idempotencyKey: 'eur-usdc-monad:cust-99:0xabc:ar-eur-usdc:ar-legacy',
        });
      });
    });

    it('resolves the caller customer via NeoBankService:getCustomer without reading session profile', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const getCustomer = vi.fn().mockResolvedValue({ id: 'cust-canonical' });
        rootMessenger.registerActionHandler(
          'NeoBankService:getCustomer',
          getCustomer,
        );
        const createAutoramp = vi.fn().mockResolvedValue({
          id: 'ar-new',
          customerId: 'cust-canonical',
          walletAddress: '0xabc',
          status: AutorampStatus.Created,
        });
        rootMessenger.registerActionHandler(
          'NeoBankService:createAutoramp',
          createAutoramp,
        );

        await controller.createAutoramp({});

        expect(getCustomer).toHaveBeenCalledWith();
      });
    });

    it('throws when no MoonPay customer exists for the caller', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'NeoBankService:getCustomer',
          async () => null,
        );
        const createAutoramp = vi.fn();
        rootMessenger.registerActionHandler(
          'NeoBankService:createAutoramp',
          createAutoramp,
        );

        await expect(controller.createAutoramp({})).rejects.toThrow(
          /no MoonPay customer exists for the signed-in caller/u,
        );
        expect(createAutoramp).not.toHaveBeenCalled();
      });
    });

    it('handles 409 conflict by refetching and returning the matching autoramp', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'NeoBankService:getCustomer',
          async () => ({ id: 'cust-99' }),
        );

        const createAutoramp = vi
          .fn()
          .mockRejectedValue(new HttpError(409, 'Autoramp already exists'));
        rootMessenger.registerActionHandler(
          'NeoBankService:createAutoramp',
          createAutoramp,
        );

        const getAutoramps = vi.fn().mockResolvedValue([
          {
            id: 'ar-existing',
            customerId: 'cust-99',
            walletAddress: '0xabc',
            status: AutorampStatus.Approved,
          },
        ]);
        rootMessenger.registerActionHandler(
          'NeoBankService:getAutoramps',
          getAutoramps,
        );

        const created = await controller.createAutoramp(
          buildBrazilMusdAutorampRequest('0xabc'),
        );

        expect(createAutoramp).toHaveBeenCalled();
        expect(getAutoramps).toHaveBeenCalledWith();
        expect(created.id).toBe('ar-existing');
        expect(created.status).toBe(AutorampStatus.Approved);
      });
    });

    it('handles 409 conflict and matches a stored route-unknown autoramp', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'NeoBankService:getCustomer',
          async () => ({ id: 'cust-99' }),
        );

        const createAutoramp = vi
          .fn()
          .mockRejectedValue(new HttpError(409, 'Autoramp already exists'));
        rootMessenger.registerActionHandler(
          'NeoBankService:createAutoramp',
          createAutoramp,
        );

        // Existing autoramp is BRL, but we're trying to create USD
        const getAutoramps = vi.fn().mockResolvedValue([
          {
            id: 'ar-brl',
            customerId: 'cust-99',
            walletAddress: '0xabc',
            status: AutorampStatus.Approved,
          },
        ]);
        rootMessenger.registerActionHandler(
          'NeoBankService:getAutoramps',
          getAutoramps,
        );

        const usdRequest = {
          ...buildBrazilMusdAutorampRequest('0xabc'),
          source_currencies: [{ type: 'Fiat', code: 'USD' }],
        };
        const created = await controller.createAutoramp(usdRequest);

        expect(created.id).toBe('ar-brl');
        expect(created.status).toBe(AutorampStatus.Approved);
      });
    });

    it('throws descriptive error when 409 occurs but no matching autoramp is found', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'NeoBankService:getCustomer',
          async () => ({ id: 'cust-99' }),
        );

        const createAutoramp = vi
          .fn()
          .mockRejectedValue(new HttpError(409, 'Autoramp already exists'));
        rootMessenger.registerActionHandler(
          'NeoBankService:createAutoramp',
          createAutoramp,
        );

        // List returns no autoramps
        const getAutoramps = vi.fn().mockResolvedValue([]);
        rootMessenger.registerActionHandler(
          'NeoBankService:getAutoramps',
          getAutoramps,
        );

        await expect(
          controller.createAutoramp(buildBrazilMusdAutorampRequest('0xabc')),
        ).rejects.toThrow(
          /Autoramp creation returned HTTP 409 \(already exists\), but no matching autoramp was found for wallet 0xabc/u,
        );
      });
    });

    it('returns a route with an unknown destination on 409 instead of throwing', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'NeoBankService:getCustomer',
          async () => ({ id: 'cust-99' }),
        );
        const createAutoramp = vi
          .fn()
          .mockRejectedValue(new HttpError(409, 'Autoramp already exists'));
        rootMessenger.registerActionHandler(
          'NeoBankService:createAutoramp',
          createAutoramp,
        );
        // A row persisted before the cursor carried the destination.
        const getAutoramps = vi.fn().mockResolvedValue([
          {
            id: 'ar-legacy',
            customerId: 'cust-99',
            walletAddress: '0xabc',
            status: AutorampStatus.Approved,
          },
        ]);
        rootMessenger.registerActionHandler(
          'NeoBankService:getAutoramps',
          getAutoramps,
        );

        const created = await controller.createAutoramp(
          buildAutorampRequest('0xabc', 'EUR'),
        );

        expect(created.id).toBe('ar-legacy');
      });
    });

    it('throws a destination conflict when the stored route funds another token', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'NeoBankService:getCustomer',
          async () => ({ id: 'cust-99' }),
        );
        const createAutoramp = vi
          .fn()
          .mockRejectedValue(new HttpError(409, 'Autoramp already exists'));
        rootMessenger.registerActionHandler(
          'NeoBankService:createAutoramp',
          createAutoramp,
        );
        const getAutoramps = vi.fn().mockResolvedValue([
          {
            id: 'ar-eur-musd',
            customerId: 'cust-99',
            walletAddress: '0xabc',
            status: AutorampStatus.Approved,
            sourceCurrency: 'EUR',
            destination: { token: 'mUSD', blockchain: 'Monad' },
          },
        ]);
        rootMessenger.registerActionHandler(
          'NeoBankService:getAutoramps',
          getAutoramps,
        );

        const error = await controller
          .createAutoramp(buildAutorampRequest('0xabc', 'EUR'))
          .catch((caught: unknown) => caught);

        expect(error).toBeInstanceOf(AutorampDestinationConflictError);
        expect(error).toMatchObject({
          existingAutorampId: 'ar-eur-musd',
          existing: {
            sourceCurrency: 'EUR',
            destination: { token: 'mUSD', blockchain: 'Monad' },
          },
          requested: {
            sourceCurrency: 'EUR',
            destination: { token: 'USDC', blockchain: 'Monad' },
          },
        });
        expect((error as Error).message).not.toContain('0xabc');
      });
    });

    it('throws a destination conflict when the stored route is for another fiat', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'NeoBankService:getCustomer',
          async () => ({ id: 'cust-99' }),
        );
        const createAutoramp = vi
          .fn()
          .mockRejectedValue(new HttpError(409, 'Autoramp already exists'));
        rootMessenger.registerActionHandler(
          'NeoBankService:createAutoramp',
          createAutoramp,
        );
        const getAutoramps = vi.fn().mockResolvedValue([
          {
            id: 'ar-brl',
            customerId: 'cust-99',
            walletAddress: '0xabc',
            status: AutorampStatus.Approved,
            sourceCurrency: 'BRL',
            destination: { token: 'mUSD', blockchain: 'Monad' },
          },
        ]);
        rootMessenger.registerActionHandler(
          'NeoBankService:getAutoramps',
          getAutoramps,
        );

        await expect(
          controller.createAutoramp(buildAutorampRequest('0xabc', 'EUR')),
        ).rejects.toMatchObject({
          name: 'AutorampDestinationConflictError',
          existingAutorampId: 'ar-brl',
          existing: { sourceCurrency: 'BRL' },
        });
      });
    });

    it('names the open route, not a cancelled one, on a destination conflict', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'NeoBankService:getCustomer',
          async () => ({ id: 'cust-99' }),
        );
        const createAutoramp = vi
          .fn()
          .mockRejectedValue(new HttpError(409, 'Autoramp already exists'));
        rootMessenger.registerActionHandler(
          'NeoBankService:createAutoramp',
          createAutoramp,
        );
        const getAutoramps = vi.fn().mockResolvedValue([
          {
            id: 'ar-brl-cancelled',
            customerId: 'cust-99',
            walletAddress: '0xabc',
            status: AutorampStatus.Cancelled,
            sourceCurrency: 'BRL',
            destination: { token: 'mUSD', blockchain: 'Monad' },
          },
          {
            // On the requested route, but closed: it cannot resolve the 409.
            id: 'ar-eur-usdc-cancelled',
            customerId: 'cust-99',
            walletAddress: '0xabc',
            status: AutorampStatus.Cancelled,
            sourceCurrency: 'EUR',
            destination: { token: 'USDC', blockchain: 'Monad' },
          },
          {
            id: 'ar-eur-musd-open',
            customerId: 'cust-99',
            walletAddress: '0xabc',
            status: AutorampStatus.Approved,
            sourceCurrency: 'EUR',
            destination: { token: 'mUSD', blockchain: 'Monad' },
          },
        ]);
        rootMessenger.registerActionHandler(
          'NeoBankService:getAutoramps',
          getAutoramps,
        );

        await expect(
          controller.createAutoramp(buildAutorampRequest('0xabc', 'EUR')),
        ).rejects.toMatchObject({
          name: 'AutorampDestinationConflictError',
          existingAutorampId: 'ar-eur-musd-open',
        });
      });
    });

    it('prefers the conflicting open route on the requested fiat', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'NeoBankService:getCustomer',
          async () => ({ id: 'cust-99' }),
        );
        const createAutoramp = vi
          .fn()
          .mockRejectedValue(new HttpError(409, 'Autoramp already exists'));
        rootMessenger.registerActionHandler(
          'NeoBankService:createAutoramp',
          createAutoramp,
        );
        const getAutoramps = vi.fn().mockResolvedValue([
          {
            id: 'ar-brl-musd',
            customerId: 'cust-99',
            walletAddress: '0xabc',
            status: AutorampStatus.Approved,
            sourceCurrency: 'BRL',
            destination: { token: 'mUSD', blockchain: 'Monad' },
          },
          {
            id: 'ar-eur-musd',
            customerId: 'cust-99',
            walletAddress: '0xabc',
            status: AutorampStatus.Approved,
            sourceCurrency: 'EUR',
            destination: { token: 'mUSD', blockchain: 'Monad' },
          },
        ]);
        rootMessenger.registerActionHandler(
          'NeoBankService:getAutoramps',
          getAutoramps,
        );

        await expect(
          controller.createAutoramp(buildAutorampRequest('0xabc', 'EUR')),
        ).rejects.toMatchObject({
          name: 'AutorampDestinationConflictError',
          existingAutorampId: 'ar-eur-musd',
        });
      });
    });

    it('names the fiat a conflict settled on from the deposit rails', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'NeoBankService:getCustomer',
          async () => ({ id: 'cust-99' }),
        );
        const createAutoramp = vi
          .fn()
          .mockRejectedValue(new HttpError(409, 'Autoramp already exists'));
        rootMessenger.registerActionHandler(
          'NeoBankService:createAutoramp',
          createAutoramp,
        );
        const getAutoramps = vi.fn().mockResolvedValue([
          {
            id: 'ar-brl-rails-only',
            customerId: 'cust-99',
            walletAddress: '0xabc',
            status: AutorampStatus.Approved,
            depositRailsSummary: { currency: 'brl', ready: true },
            destination: { token: 'mUSD', blockchain: 'Monad' },
          },
        ]);
        rootMessenger.registerActionHandler(
          'NeoBankService:getAutoramps',
          getAutoramps,
        );

        const error = await controller
          .createAutoramp(buildAutorampRequest('0xabc', 'EUR'))
          .catch((caught: unknown) => caught);

        expect(error).toBeInstanceOf(AutorampDestinationConflictError);
        expect(error).toMatchObject({
          existing: {
            sourceCurrency: 'brl',
            destination: { token: 'mUSD', blockchain: 'Monad' },
          },
        });
        expect((error as Error).message).toContain('BRL to mUSD on Monad');
      });
    });

    it('throws the generic 409 error when the create body names no wallet', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'NeoBankService:getCustomer',
          async () => ({ id: 'cust-99' }),
        );
        const createAutoramp = vi
          .fn()
          .mockRejectedValue(new HttpError(409, 'Autoramp already exists'));
        rootMessenger.registerActionHandler(
          'NeoBankService:createAutoramp',
          createAutoramp,
        );
        rootMessenger.registerActionHandler(
          'NeoBankService:getAutoramps',
          async () => [
            {
              id: 'ar-eur-musd',
              customerId: 'cust-99',
              walletAddress: '0xabc',
              status: AutorampStatus.Approved,
              sourceCurrency: 'EUR',
              destination: { token: 'mUSD', blockchain: 'Monad' },
            },
          ],
        );

        await expect(
          controller.createAutoramp({
            source_currencies: [{ type: 'Fiat', code: 'EUR' }],
          }),
        ).rejects.toThrow(
          'Autoramp creation returned HTTP 409 (already exists), but no matching autoramp was found.',
        );
      });
    });

    it('prefers usable autoramp over terminal one on 409', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'NeoBankService:getCustomer',
          async () => ({ id: 'cust-99' }),
        );

        const createAutoramp = vi
          .fn()
          .mockRejectedValue(new HttpError(409, 'Autoramp already exists'));
        rootMessenger.registerActionHandler(
          'NeoBankService:createAutoramp',
          createAutoramp,
        );

        const getAutoramps = vi.fn().mockResolvedValue([
          {
            id: 'ar-cancelled',
            customerId: 'cust-99',
            walletAddress: '0xabc',
            status: AutorampStatus.Cancelled,
          },
          {
            id: 'ar-approved',
            customerId: 'cust-99',
            walletAddress: '0xabc',
            status: AutorampStatus.Approved,
          },
        ]);
        rootMessenger.registerActionHandler(
          'NeoBankService:getAutoramps',
          getAutoramps,
        );

        const created = await controller.createAutoramp(
          buildBrazilMusdAutorampRequest('0xabc'),
        );

        expect(created.id).toBe('ar-approved');
      });
    });

    it('skips failed refreshes when refreshing all autoramps', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'NeoBankService:getAutoramp',
          async (id: string) => {
            if (id === 'ar-bad') {
              throw new Error('network');
            }
            return {
              id,
              customerId: 'cust-1',
              walletAddress: '0xabc',
              status: AutorampStatus.Approved,
            };
          },
        );

        controller.addAutoramp({
          id: 'ar-bad',
          customerId: 'cust-1',
          walletAddress: '0xabc',
          status: AutorampStatus.Authorized,
        });
        controller.addAutoramp({
          id: 'ar-good',
          customerId: 'cust-1',
          walletAddress: '0xdef',
          status: AutorampStatus.Authorized,
        });

        const updated = await controller.refreshAutoramps();
        expect(updated).toHaveLength(1);
        expect(updated[0]?.id).toBe('ar-good');
        expect(
          controller.state.autoramps.find((a) => a.id === 'ar-bad')?.status,
        ).toBe(AutorampStatus.Authorized);
      });
    });

    it('does not restore an autoramp removed while refresh is in flight', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        let releaseFetch: ((value: unknown) => void) | undefined;
        let markFetchStarted: (() => void) | undefined;
        const fetchStarted = new Promise<void>((resolve) => {
          markFetchStarted = resolve;
        });
        const remoteSnapshot = new Promise((resolve) => {
          releaseFetch = resolve;
        });
        rootMessenger.registerActionHandler(
          'NeoBankService:getAutoramp',
          async () => {
            markFetchStarted?.();
            return await remoteSnapshot;
          },
        );

        controller.addAutoramp({
          id: 'ar-1',
          customerId: 'cust-1',
          walletAddress: '0xabc',
          status: AutorampStatus.Authorized,
        });

        const refreshPromise = controller.refreshAutoramps();
        await fetchStarted;
        controller.removeAutoramp('ar-1');
        releaseFetch?.({
          id: 'ar-1',
          customerId: 'cust-1',
          walletAddress: '0xabc',
          status: AutorampStatus.Approved,
        });

        expect(await refreshPromise).toStrictEqual([]);
        expect(controller.state.autoramps).toStrictEqual([]);
      });
    });

    it('marks autoramp as notified', async () => {
      await withController(({ controller }) => {
        controller.addAutoramp({
          id: 'ar-1',
          customerId: 'cust-1',
          walletAddress: '0xabc',
          status: AutorampStatus.Approved,
        });
        controller.markAutorampAsNotified('ar-1');
        expect(controller.state.autoramps[0]?.notifiedForStatus).toBe(
          AutorampStatus.Approved,
        );
      });
    });
    it('updates an existing autoramp when the id is already known', async () => {
      await withController(({ controller }) => {
        controller.addAutoramp({
          id: 'ar-1',
          customerId: 'cust-1',
          walletAddress: '0xabc',
          status: AutorampStatus.Authorized,
        });

        const updated = controller.addAutoramp({
          id: 'ar-1',
          customerId: 'cust-1',
          walletAddress: '0xdef',
          status: AutorampStatus.Approved,
        });

        expect(controller.state.autoramps).toHaveLength(1);
        expect(updated.walletAddress).toBe('0xdef');
        expect(updated.status).toBe(AutorampStatus.Approved);
      });
    });

    it('ignores removal and notification for unknown autoramp ids', async () => {
      await withController(({ controller }) => {
        controller.removeAutoramp('missing');
        controller.markAutorampAsNotified('missing');

        expect(controller.state.autoramps).toStrictEqual([]);
      });
    });
    it('creates an autoramp from a push that carries no wallet address', async () => {
      await withController(({ controller }) => {
        const created = controller.applyAutorampStatusFromPush({
          id: 'ar-new',
          customerId: 'cust-1',
          status: AutorampStatus.Approved,
        });

        expect(created.walletAddress).toBe('');
        expect(controller.state.autoramps).toHaveLength(1);
      });
    });

    it('keeps local identity fields when a remote push omits or blanks them', async () => {
      await withController(({ controller }) => {
        controller.addAutoramp({
          id: 'ar-1',
          customerId: 'cust-1',
          walletAddress: '0xabc',
          status: AutorampStatus.Authorized,
        });

        const afterOmitted = controller.applyAutorampStatusFromPush({
          id: 'ar-1',
          customerId: '',
          status: AutorampStatus.Approved,
        });

        expect(afterOmitted.customerId).toBe('cust-1');
        expect(afterOmitted.walletAddress).toBe('0xabc');

        const afterBlank = controller.applyAutorampStatusFromPush({
          id: 'ar-1',
          customerId: '',
          walletAddress: '',
          status: AutorampStatus.Approved,
        });

        expect(afterBlank.customerId).toBe('cust-1');
        expect(afterBlank.walletAddress).toBe('0xabc');
      });
    });
  });

  describe('refreshAutorampTransactions', () => {
    const fetchedTransaction = (
      id: string,
      status: string,
    ): {
      id: string;
      autorampId: string;
      status: string;
      sourceAmount: string;
      destinationAmount: string;
      createdAt: string;
    } => ({
      id,
      autorampId: 'ar-1',
      status,
      sourceAmount: '100.00',
      destinationAmount: '18.00',
      createdAt: '2026-06-01T00:00:00.000Z',
    });

    it('writes the record before tracking a status change', async () => {
      const recordAtTrack: unknown[] = [];
      const tracked: AutorampTransactionStatusChangedPayload[] = [];
      let readRecord: () => unknown = () => undefined;
      await withController(
        {
          options: {
            trackAutorampTransactionStatusChanged: (payload) => {
              tracked.push(payload);
              recordAtTrack.push(readRecord());
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          readRecord = (): unknown =>
            controller.state.autorampTransactionRecords['ar-1'];
          const list = vi
            .fn()
            .mockResolvedValueOnce([
              fetchedTransaction('tx-1', 'FundsReviewInProgress'),
            ])
            .mockResolvedValueOnce([fetchedTransaction('tx-1', 'Completed')]);
          rootMessenger.registerActionHandler(
            'NeoBankService:listAutorampTransactions',
            list,
          );

          await controller.refreshAutorampTransactions('ar-1');
          expect(recordAtTrack).toHaveLength(0);
          expect(
            controller.state.autorampTransactionRecords['ar-1'],
          ).toMatchObject({
            statuses: { 'tx-1': 'FundsReviewInProgress' },
          });

          await controller.refreshAutorampTransactions('ar-1');

          expect(recordAtTrack).toStrictEqual([
            {
              syncedAt: expect.any(Number),
              statuses: { 'tx-1': 'Completed' },
            },
          ]);
          expect(tracked).toStrictEqual([
            {
              autorampId: 'ar-1',
              transaction: fetchedTransaction('tx-1', 'Completed'),
              previousStatus: 'FundsReviewInProgress',
            },
          ]);
          expect(list).toHaveBeenCalledWith('ar-1', { pageSize: 50 });
        },
      );
    });

    it('tracks a new transaction without a previous status', async () => {
      const tracked: AutorampTransactionStatusChangedPayload[] = [];
      await withController(
        {
          options: {
            trackAutorampTransactionStatusChanged: (payload) => {
              tracked.push(payload);
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          const list = vi
            .fn()
            .mockResolvedValueOnce([fetchedTransaction('tx-1', 'Completed')])
            .mockResolvedValueOnce([
              fetchedTransaction('tx-1', 'Completed'),
              fetchedTransaction('tx-2', 'FundsReviewInProgress'),
            ]);
          rootMessenger.registerActionHandler(
            'NeoBankService:listAutorampTransactions',
            list,
          );

          await controller.refreshAutorampTransactions('ar-1');
          await controller.refreshAutorampTransactions('ar-1');

          expect(tracked).toStrictEqual([
            {
              autorampId: 'ar-1',
              transaction: fetchedTransaction('tx-2', 'FundsReviewInProgress'),
            },
          ]);
        },
      );
    });

    it('leaves the record untouched when the fetch fails', async () => {
      const tracked: AutorampTransactionStatusChangedPayload[] = [];
      await withController(
        {
          options: {
            trackAutorampTransactionStatusChanged: (payload) => {
              tracked.push(payload);
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          const list = vi
            .fn()
            .mockResolvedValueOnce([fetchedTransaction('tx-1', 'Completed')])
            .mockRejectedValueOnce(new Error('transactions unavailable'));
          rootMessenger.registerActionHandler(
            'NeoBankService:listAutorampTransactions',
            list,
          );

          await controller.refreshAutorampTransactions('ar-1');
          const seeded = controller.state.autorampTransactionRecords['ar-1'];

          await expect(
            controller.refreshAutorampTransactions('ar-1'),
          ).rejects.toThrow('transactions unavailable');

          expect(controller.state.autorampTransactionRecords['ar-1']).toBe(
            seeded,
          );
          expect(tracked).toHaveLength(0);
        },
      );
    });

    it('keeps reporting the rest of the batch when the tracker throws', async () => {
      const tracked: string[] = [];
      const record = ({
        transaction,
      }: AutorampTransactionStatusChangedPayload): void => {
        tracked.push(transaction.id);
      };
      await withController(
        {
          options: {
            trackAutorampTransactionStatusChanged: vi
              .fn()
              .mockImplementationOnce(
                (payload: AutorampTransactionStatusChangedPayload) => {
                  record(payload);
                  throw new Error('analytics down');
                },
              )
              .mockImplementation(record),
          },
        },
        async ({ controller, rootMessenger }) => {
          const list = vi
            .fn()
            .mockResolvedValueOnce([fetchedTransaction('tx-1', 'Completed')])
            .mockResolvedValueOnce([
              fetchedTransaction('tx-1', 'Completed'),
              fetchedTransaction('tx-2', 'FundsReviewInProgress'),
              fetchedTransaction('tx-3', 'FundsReviewInProgress'),
            ]);
          rootMessenger.registerActionHandler(
            'NeoBankService:listAutorampTransactions',
            list,
          );

          await controller.refreshAutorampTransactions('ar-1');

          expect(
            await controller.refreshAutorampTransactions('ar-1'),
          ).toHaveLength(3);

          expect(tracked).toStrictEqual(['tx-2', 'tx-3']);
          expect(
            controller.state.autorampTransactionRecords['ar-1']?.statuses,
          ).toStrictEqual({
            'tx-1': 'Completed',
            'tx-2': 'FundsReviewInProgress',
            'tx-3': 'FundsReviewInProgress',
          });
        },
      );
    });

    it('shares one request across concurrent refreshes for the same autoramp', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        let resolveList: (
          transactions: ReturnType<typeof fetchedTransaction>[],
        ) => void = () => undefined;
        const pending = new Promise<ReturnType<typeof fetchedTransaction>[]>(
          (resolve) => {
            resolveList = resolve;
          },
        );
        const list = vi.fn(() => pending);
        rootMessenger.registerActionHandler(
          'NeoBankService:listAutorampTransactions',
          list,
        );

        const first = controller.refreshAutorampTransactions('ar-1');
        const second = controller.refreshAutorampTransactions('ar-1');
        const other = controller.refreshAutorampTransactions('ar-2');
        const page = [fetchedTransaction('tx-1', 'Completed')];

        expect(list).toHaveBeenCalledTimes(2);
        resolveList(page);
        expect(await Promise.all([first, second, other])).toStrictEqual([
          page,
          page,
          page,
        ]);
        expect(list).toHaveBeenCalledTimes(2);
        expect(list).toHaveBeenNthCalledWith(1, 'ar-1', { pageSize: 50 });
        expect(list).toHaveBeenNthCalledWith(2, 'ar-2', { pageSize: 50 });
      });
    });

    it('does not restore a record or track when the autoramp is removed during the fetch', async () => {
      const tracked: AutorampTransactionStatusChangedPayload[] = [];
      await withController(
        {
          options: {
            trackAutorampTransactionStatusChanged: (payload) => {
              tracked.push(payload);
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          controller.addAutoramp({
            id: 'ar-1',
            customerId: 'cust-1',
            walletAddress: '0xabc',
            status: AutorampStatus.Approved,
          });
          controller.addAutoramp({
            id: 'ar-2',
            customerId: 'cust-1',
            walletAddress: '0xdef',
            status: AutorampStatus.Approved,
          });
          let resolveList: (
            transactions: ReturnType<typeof fetchedTransaction>[],
          ) => void = () => undefined;
          const pending = new Promise<ReturnType<typeof fetchedTransaction>[]>(
            (resolve) => {
              resolveList = resolve;
            },
          );
          const list = vi
            .fn()
            .mockResolvedValueOnce([
              fetchedTransaction('tx-1', 'FundsReviewInProgress'),
            ])
            .mockImplementation(() => pending);
          rootMessenger.registerActionHandler(
            'NeoBankService:listAutorampTransactions',
            list,
          );

          await controller.refreshAutorampTransactions('ar-1');
          const removedRefresh = controller.refreshAutorampTransactions('ar-1');
          const keptRefresh = controller.refreshAutorampTransactions('ar-2');
          controller.removeAutoramp('ar-1');
          const page = [fetchedTransaction('tx-1', 'Completed')];
          resolveList(page);

          expect(await removedRefresh).toStrictEqual(page);
          expect(await keptRefresh).toStrictEqual(page);
          expect(
            controller.state.autorampTransactionRecords['ar-1'],
          ).toBeUndefined();
          expect(
            controller.state.autorampTransactionRecords['ar-2']?.statuses,
          ).toStrictEqual({ 'tx-1': 'Completed' });
          expect(tracked).toHaveLength(0);
        },
      );
    });

    it('clears the record when that autoramp is removed', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'NeoBankService:listAutorampTransactions',
          async () => [fetchedTransaction('tx-1', 'Completed')],
        );

        await controller.refreshAutorampTransactions('ar-1');
        await controller.refreshAutorampTransactions('ar-2');
        controller.removeAutoramp('ar-1');

        expect(
          controller.state.autorampTransactionRecords['ar-1'],
        ).toBeUndefined();
        expect(
          controller.state.autorampTransactionRecords['ar-2']?.statuses,
        ).toStrictEqual({ 'tx-1': 'Completed' });
      });
    });
  });

  describe('hydrateVbaOnboarding', () => {
    // A session's externalUserId is the canonical profile id that created it;
    // hydration only reuses a persisted session when it matches the signed-in
    // profile returned by AuthenticationController:getSessionProfile.
    const CANONICAL_PROFILE_ID = 'canonical-1';

    type KycSession = {
      id: string;
      finalStatus: string;
      kycStatus: string;
      vendorStatus: string;
      externalUserId: string;
    };

    type KycHandlers = {
      readSessionStatus: Mock;
      fetchSessionStatusOnce: Mock;
      getProviderFlowStatus: Mock;
      hasCompletedVendorDisclaimers: Mock;
      hasCompletedSessionDisclaimers: Mock;
      clearState: Mock;
      getSessionProfile: Mock;
      getCustomerByExternalId: Mock;
      getAutoramps: Mock;
      signPersonalMessage: Mock;
      registerSelfHostedWallet: Mock;
    };

    type KycValues = {
      /**
       * Persisted session status. `null` means no session is stored.
       */
      session: KycSession | null;
      /**
       * Session returned by the one-shot status GET. Defaults to `session`.
       */
      fetchedSession: KycSession | null;
      providerFlowStatus: 'not_started' | 'submitted' | 'abandoned' | 'failed';
      vendorDisclaimersCompleted: boolean;
      sessionDisclaimersCompleted: boolean;
      /** Canonical id of the currently signed-in profile. */
      profileCanonicalId: string | null;
    };

    const approvedSession: KycSession = {
      id: 'session-1',
      finalStatus: 'approved',
      kycStatus: 'approved',
      vendorStatus: 'approved',
      externalUserId: CANONICAL_PROFILE_ID,
    };

    const registerKycHandlers = (
      rootMessenger: RootMessenger,
      overrides: Partial<KycValues> = {},
    ): KycHandlers => {
      const values: KycValues = {
        session: approvedSession,
        fetchedSession: null,
        providerFlowStatus: 'not_started',
        vendorDisclaimersCompleted: true,
        sessionDisclaimersCompleted: true,
        profileCanonicalId: CANONICAL_PROFILE_ID,
        ...overrides,
      };
      if (overrides.fetchedSession === undefined) {
        values.fetchedSession = values.session;
      }

      const handlers: KycHandlers = {
        readSessionStatus: vi.fn(() => values.session),
        fetchSessionStatusOnce: vi.fn(async () => values.fetchedSession),
        getProviderFlowStatus: vi
          .fn()
          .mockReturnValue(values.providerFlowStatus),
        hasCompletedVendorDisclaimers: vi
          .fn()
          .mockResolvedValue(values.vendorDisclaimersCompleted),
        hasCompletedSessionDisclaimers: vi
          .fn()
          .mockResolvedValue(values.sessionDisclaimersCompleted),
        clearState: vi.fn(),
        getSessionProfile: vi
          .fn()
          .mockResolvedValue({ canonicalProfileId: values.profileCanonicalId }),
        getCustomerByExternalId: vi
          .fn()
          .mockResolvedValue({ id: 'customer-1', status: 'Active' }),
        getAutoramps: vi.fn().mockResolvedValue([]),
        signPersonalMessage: vi.fn().mockResolvedValue('0xsig'),
        registerSelfHostedWallet: vi.fn(),
      };

      rootMessenger.registerActionHandler(
        'AuthenticationController:getSessionProfile' as never,
        handlers.getSessionProfile as never,
      );
      rootMessenger.registerActionHandler(
        'KycController:readSessionStatus' as never,
        handlers.readSessionStatus as never,
      );
      rootMessenger.registerActionHandler(
        'KycController:fetchSessionStatusOnce' as never,
        handlers.fetchSessionStatusOnce as never,
      );
      rootMessenger.registerActionHandler(
        'KeyringController:signPersonalMessage' as never,
        handlers.signPersonalMessage as never,
      );
      rootMessenger.registerActionHandler(
        'NeoBankService:registerSelfHostedWallet' as never,
        handlers.registerSelfHostedWallet as never,
      );
      rootMessenger.registerActionHandler(
        'KycController:getProviderFlowStatus' as never,
        handlers.getProviderFlowStatus as never,
      );
      rootMessenger.registerActionHandler(
        'KycController:hasCompletedVendorDisclaimers' as never,
        handlers.hasCompletedVendorDisclaimers as never,
      );
      rootMessenger.registerActionHandler(
        'KycController:hasCompletedSessionDisclaimers' as never,
        handlers.hasCompletedSessionDisclaimers as never,
      );
      rootMessenger.registerActionHandler(
        'KycController:clearState' as never,
        handlers.clearState as never,
      );
      rootMessenger.registerActionHandler(
        'NeoBankService:getCustomer' as never,
        handlers.getCustomerByExternalId as never,
      );
      rootMessenger.registerActionHandler(
        'NeoBankService:getAutoramps' as never,
        handlers.getAutoramps as never,
      );

      return handlers;
    };

    const sessionWithStatus = (finalStatus: string): KycSession => ({
      id: 'session-1',
      finalStatus,
      // Relay and vendor decisions agree in these cases; status divergence is
      // covered by dedicated tests below.
      kycStatus: finalStatus,
      vendorStatus: finalStatus,
      externalUserId: CANONICAL_PROFILE_ID,
    });

    const emptySnapshot = (): VbaOnboardingSnapshot => ({
      sessionExists: false,
      vendorDisclaimersComplete: false,
      sessionDisclaimersComplete: false,
      providerFlowStatus: 'not_started',
      kycStatus: 'none',
      autorampStatus: 'not_ready',
    });

    const factsSnapshot = (
      overrides: Partial<VbaOnboardingSnapshot> = {},
    ): VbaOnboardingSnapshot => ({
      sessionExists: true,
      vendorDisclaimersComplete: true,
      sessionDisclaimersComplete: true,
      providerFlowStatus: 'not_started',
      kycStatus: 'pending',
      autorampStatus: 'not_ready',
      ...overrides,
    });

    it.each([
      {
        name: 'an empty snapshot when no session is persisted',
        overrides: { session: null },
        expected: emptySnapshot(),
      },
      {
        name: 'incomplete vendor disclaimers without collapsing other facts',
        overrides: {
          session: sessionWithStatus('pending'),
          vendorDisclaimersCompleted: false,
        },
        expected: factsSnapshot({ vendorDisclaimersComplete: false }),
      },
      {
        name: 'incomplete session disclaimers without collapsing other facts',
        overrides: {
          session: sessionWithStatus('pending'),
          sessionDisclaimersCompleted: false,
        },
        expected: factsSnapshot({ sessionDisclaimersComplete: false }),
      },
      {
        name: 'an abandoned provider flow without collapsing other facts',
        overrides: {
          session: sessionWithStatus('pending'),
          providerFlowStatus: 'abandoned',
        },
        expected: factsSnapshot({ providerFlowStatus: 'abandoned' }),
      },
      {
        name: 'kycStatus new when KYC has not started',
        overrides: { session: sessionWithStatus('new') },
        expected: factsSnapshot({ kycStatus: 'new' }),
      },
      {
        name: 'kycStatus retry when KYC needs a retry',
        overrides: { session: sessionWithStatus('retry') },
        expected: factsSnapshot({ kycStatus: 'retry' }),
      },
      {
        name: 'kycStatus pending while the vendor finalizes',
        overrides: { session: sessionWithStatus('pending') },
        expected: factsSnapshot({ kycStatus: 'pending' }),
      },
      {
        name: 'kycStatus rejected when KYC is rejected',
        overrides: { session: sessionWithStatus('rejected') },
        expected: factsSnapshot({ kycStatus: 'rejected' }),
      },
      {
        name: 'kycStatus pending when the provider flow was submitted and KYC is not approved',
        overrides: {
          session: sessionWithStatus('new'),
          providerFlowStatus: 'submitted' as const,
        },
        expected: factsSnapshot({
          kycStatus: 'pending',
          providerFlowStatus: 'submitted',
        }),
      },
    ])('returns $name', async ({ overrides, expected }) => {
      await withController(async ({ controller, rootMessenger }) => {
        registerKycHandlers(rootMessenger, overrides);
        const registerWallet = vi.spyOn(
          controller,
          'registerMoneyAccountWallet',
        );
        const createAutoramp = vi.spyOn(controller, 'createAutoramp');

        expect(
          await controller.hydrateVbaOnboarding({ walletAddress: '0xabc' }),
        ).toStrictEqual(expected);

        expect(registerWallet).not.toHaveBeenCalled();
        expect(createAutoramp).not.toHaveBeenCalled();
      });
    });

    it('reads the persisted session and does not fetch or sign when flags are omitted', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const handlers = registerKycHandlers(rootMessenger, {
          session: sessionWithStatus('new'),
        });
        const registerWallet = vi.spyOn(
          controller,
          'registerMoneyAccountWallet',
        );
        const createAutoramp = vi.spyOn(controller, 'createAutoramp');

        expect(
          await controller.hydrateVbaOnboarding({ walletAddress: '0xabc' }),
        ).toStrictEqual(factsSnapshot({ kycStatus: 'new' }));

        expect(handlers.readSessionStatus).toHaveBeenCalledTimes(1);
        expect(handlers.fetchSessionStatusOnce).not.toHaveBeenCalled();
        expect(handlers.getAutoramps).not.toHaveBeenCalled();
        expect(handlers.signPersonalMessage).not.toHaveBeenCalled();
        expect(handlers.registerSelfHostedWallet).not.toHaveBeenCalled();
        expect(registerWallet).not.toHaveBeenCalled();
        expect(createAutoramp).not.toHaveBeenCalled();
      });
    });

    it('refreshKyc performs one session-status GET and does not poll', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const handlers = registerKycHandlers(rootMessenger, {
          session: sessionWithStatus('pending'),
          fetchedSession: sessionWithStatus('approved'),
        });
        const registerWallet = vi.spyOn(
          controller,
          'registerMoneyAccountWallet',
        );
        const createAutoramp = vi.spyOn(controller, 'createAutoramp');

        expect(
          await controller.hydrateVbaOnboarding({
            walletAddress: '0xabc',
            refreshKyc: true,
          }),
        ).toStrictEqual(
          factsSnapshot({
            kycStatus: 'approved',
            autorampStatus: 'needs_wallet_registration',
          }),
        );

        expect(handlers.fetchSessionStatusOnce).toHaveBeenCalledTimes(1);
        expect(handlers.fetchSessionStatusOnce).toHaveBeenCalledWith(
          'session-1',
        );
        expect(handlers.signPersonalMessage).not.toHaveBeenCalled();
        expect(handlers.registerSelfHostedWallet).not.toHaveBeenCalled();
        expect(handlers.getAutoramps).not.toHaveBeenCalled();
        expect(registerWallet).not.toHaveBeenCalled();
        expect(createAutoramp).not.toHaveBeenCalled();
      });
    });

    it('keeps the persisted session when the one-shot KYC GET fails', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const handlers = registerKycHandlers(rootMessenger, {
          session: sessionWithStatus('pending'),
        });
        handlers.fetchSessionStatusOnce.mockRejectedValue(
          new Error('session status unavailable'),
        );

        expect(
          await controller.hydrateVbaOnboarding({
            walletAddress: '0xabc',
            refreshKyc: true,
          }),
        ).toStrictEqual(factsSnapshot({ kycStatus: 'pending' }));

        expect(handlers.fetchSessionStatusOnce).toHaveBeenCalledTimes(1);
        expect(handlers.signPersonalMessage).not.toHaveBeenCalled();
        expect(handlers.clearState).not.toHaveBeenCalled();
      });
    });

    it('clears the persisted session when the one-shot KYC GET is a 404', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const handlers = registerKycHandlers(rootMessenger, {
          session: sessionWithStatus('pending'),
        });
        handlers.fetchSessionStatusOnce.mockRejectedValue(
          new HttpError(404, 'KYC session not found'),
        );

        expect(
          await controller.hydrateVbaOnboarding({
            walletAddress: '0xabc',
            refreshKyc: true,
          }),
        ).toStrictEqual(emptySnapshot());

        expect(handlers.clearState).toHaveBeenCalledTimes(1);
        expect(handlers.signPersonalMessage).not.toHaveBeenCalled();
      });
    });

    it('does not fetch session status when refreshKyc is set on a terminal session', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const handlers = registerKycHandlers(rootMessenger, {
          session: sessionWithStatus('approved'),
        });

        expect(
          await controller.hydrateVbaOnboarding({
            walletAddress: '0xabc',
            refreshKyc: true,
          }),
        ).toStrictEqual(
          factsSnapshot({
            kycStatus: 'approved',
            autorampStatus: 'needs_wallet_registration',
          }),
        );

        expect(handlers.fetchSessionStatusOnce).not.toHaveBeenCalled();
        expect(handlers.signPersonalMessage).not.toHaveBeenCalled();
      });
    });

    it('discards a persisted session owned by a different profile and returns an empty snapshot', async () => {
      await withController(
        {
          options: {
            state: {
              moneyAccountWalletRegistrations: [
                { walletAddress: '0xabc', status: 'active', updatedAt: 1 },
              ],
              autorampTransactionRecords: {
                'autoramp-previous': {
                  syncedAt: 1,
                  statuses: { 'tx-1': 'Completed' },
                },
              },
              vbaAutorampListFetchedAt: 2,
              vbaCustomerAbilities: {
                fiat_deposit: {
                  brl: { pix: 'Active', pix_thirdparty: 'Active' },
                },
                fiat_payout: {},
                currencies: [],
                blocking_abilities: {},
              },
              withdrawalAccounts: [
                {
                  id: 'fa-previous',
                  currency: 'USD',
                  status: 'Registered',
                  isThirdParty: false,
                },
              ],
              withdrawalAutoramps: [
                { id: 'ar-previous', status: 'Approved', currency: 'USD' },
              ],
              withdrawalLimit: {
                currency: 'EUR',
                limit: '25000.00',
                used: '0.00',
                remaining: '25000.00',
              },
              withdrawalStateFetchedAt: 3,
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          // A persisted session created by a previous identity: its externalUserId
          // no longer matches the signed-in profile.
          const handlers = registerKycHandlers(rootMessenger, {
            session: {
              ...approvedSession,
              externalUserId: 'previous-identity',
            },
            profileCanonicalId: CANONICAL_PROFILE_ID,
          });
          controller.addAutoramp({
            id: 'autoramp-previous',
            customerId: 'customer-previous',
            walletAddress: '0xabc',
            status: AutorampStatus.Approved,
          });

          expect(
            await controller.hydrateVbaOnboarding({ walletAddress: '0xabc' }),
          ).toStrictEqual(emptySnapshot());

          expect(handlers.clearState).toHaveBeenCalledTimes(1);
          // The stale session is discarded before any session-scoped call runs.
          expect(handlers.hasCompletedVendorDisclaimers).not.toHaveBeenCalled();
          expect(
            controller.state.moneyAccountWalletRegistrations,
          ).toStrictEqual([]);
          expect(controller.state.autoramps).toStrictEqual([]);
          expect(controller.state.autorampTransactionRecords).toStrictEqual({});
          expect(controller.state.vbaAutorampListFetchedAt).toBeNull();
          expect(controller.state.vbaCustomerAbilities).toBeNull();
          expect(controller.state.withdrawalAccounts).toStrictEqual([]);
          expect(controller.state.withdrawalAutoramps).toStrictEqual([]);
          expect(controller.state.withdrawalLimit).toBeNull();
          expect(controller.state.withdrawalStateFetchedAt).toBeNull();
        },
      );
    });

    it('does not store abilities, a withdrawal limit or a load time for a profile discarded during the load', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        registerKycHandlers(rootMessenger, {
          session: { ...approvedSession, externalUserId: 'previous-identity' },
          profileCanonicalId: CANONICAL_PROFILE_ID,
        });
        rootMessenger.registerActionHandler(
          'NeoBankService:getFiatAddresses',
          async () => [],
        );
        rootMessenger.registerActionHandler(
          'NeoBankService:getPixAddresses',
          async () => [],
        );
        rootMessenger.registerActionHandler(
          'NeoBankService:getWithdrawalAutoramps',
          async () => [],
        );
        let resolveAbilities: (value: NeoBankCustomerAbilities) => void = () =>
          undefined;
        rootMessenger.registerActionHandler(
          'NeoBankService:getCustomerAbilities',
          async () =>
            await new Promise<NeoBankCustomerAbilities>((resolve) => {
              resolveAbilities = resolve;
            }),
        );
        let resolveLimit: (value: NeoBankWithdrawalLimit) => void = () =>
          undefined;
        rootMessenger.registerActionHandler(
          'NeoBankService:getWithdrawalLimit',
          async () =>
            await new Promise<NeoBankWithdrawalLimit>((resolve) => {
              resolveLimit = resolve;
            }),
        );

        const load = controller.loadWithdrawalState({
          payoutCurrencies: ['USD'],
        });
        await controller.hydrateVbaOnboarding({ walletAddress: '0xabc' });
        resolveAbilities({
          fiat_deposit: {},
          fiat_payout: { usd: { ach: 'Active', ach_thirdparty: 'Active' } },
          currencies: [],
          blocking_abilities: {},
        });
        resolveLimit({
          currency: 'EUR',
          limit: '25000.00',
          used: '0.00',
          remaining: '25000.00',
        });

        expect(await load).toStrictEqual({ skipped: false, failed: [] });
        expect(controller.state.vbaCustomerAbilities).toBeNull();
        expect(controller.state.withdrawalLimit).toBeNull();
        expect(controller.state.withdrawalStateFetchedAt).toBeNull();
      });
    });

    it('stops an add for a profile discarded during it and starts a new one after', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        registerKycHandlers(rootMessenger, {
          session: { ...approvedSession, externalUserId: 'previous-identity' },
          profileCanonicalId: CANONICAL_PROFILE_ID,
        });
        for (const action of [
          'NeoBankService:getFiatAddresses',
          'NeoBankService:getPixAddresses',
          'NeoBankService:getWithdrawalAutoramps',
        ] as const) {
          rootMessenger.registerActionHandler(action, async () => []);
        }
        let resolvePreviousRegistration: (value: {
          id: string;
          status: string;
        }) => void = () => undefined;
        const registerPixAddress = vi
          .fn()
          .mockImplementationOnce(
            async () =>
              await new Promise((resolve) => {
                resolvePreviousRegistration = resolve;
              }),
          )
          .mockRejectedValue(new HttpError(503, 'unavailable'));
        rootMessenger.registerActionHandler(
          'NeoBankService:registerPixAddress',
          registerPixAddress,
        );
        const details = {
          holder: { type: 'Business' as const, name: 'Acme Ltda' },
          pixKeyType: 'EMAIL' as const,
          pixKey: 'someone@example.com',
        };

        const previousAdd = controller.addPixWithdrawalAccount(details);
        await vi.waitFor(() => expect(registerPixAddress).toHaveBeenCalled());
        await controller.hydrateVbaOnboarding({ walletAddress: '0xabc' });
        const currentAdd = controller.addPixWithdrawalAccount(details);
        resolvePreviousRegistration({ id: 'pix-1', status: 'Registered' });

        await expect(previousAdd).rejects.toThrow(
          'Stopped saving the withdrawal account: the VBA state was cleared for another profile',
        );
        await expect(currentAdd).rejects.toThrow('unavailable');
        expect(registerPixAddress).toHaveBeenCalledTimes(2);
        expect(controller.state.withdrawalAccounts).toStrictEqual([]);
      });
    });

    it('does not register an account for a profile discarded while the saved accounts load', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        registerKycHandlers(rootMessenger, {
          session: { ...approvedSession, externalUserId: 'previous-identity' },
          profileCanonicalId: CANONICAL_PROFILE_ID,
        });
        let resolvePreviousList: (value: []) => void = () => undefined;
        const getPixAddresses = vi.fn().mockImplementationOnce(
          async () =>
            await new Promise((resolve) => {
              resolvePreviousList = resolve;
            }),
        );
        rootMessenger.registerActionHandler(
          'NeoBankService:getPixAddresses',
          getPixAddresses,
        );
        const registerPixAddress = vi.fn();
        rootMessenger.registerActionHandler(
          'NeoBankService:registerPixAddress',
          registerPixAddress,
        );

        const add = controller.addPixWithdrawalAccount({
          holder: { type: 'Business', name: 'Acme Ltda' },
          pixKeyType: 'EMAIL',
          pixKey: 'someone@example.com',
        });
        await controller.hydrateVbaOnboarding({ walletAddress: '0xabc' });
        resolvePreviousList([]);

        await expect(add).rejects.toThrow(
          'Stopped saving the withdrawal account',
        );
        expect(registerPixAddress).not.toHaveBeenCalled();
      });
    });

    it('starts a new withdrawal load after a profile discard instead of joining the old one', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        registerKycHandlers(rootMessenger, {
          session: { ...approvedSession, externalUserId: 'previous-identity' },
          profileCanonicalId: CANONICAL_PROFILE_ID,
        });
        for (const action of [
          'NeoBankService:getFiatAddresses',
          'NeoBankService:getPixAddresses',
          'NeoBankService:getWithdrawalAutoramps',
        ] as const) {
          rootMessenger.registerActionHandler(action, async () => []);
        }
        rootMessenger.registerActionHandler(
          'NeoBankService:getCustomerAbilities',
          async () => {
            throw new HttpError(404, 'not found');
          },
        );
        const currentLimit: NeoBankWithdrawalLimit = {
          currency: 'EUR',
          limit: '25000.00',
          used: '0.00',
          remaining: '25000.00',
        };
        let resolvePreviousLimit: (
          value: NeoBankWithdrawalLimit,
        ) => void = () => undefined;
        const getWithdrawalLimit = vi
          .fn<() => Promise<NeoBankWithdrawalLimit>>()
          .mockImplementationOnce(
            async () =>
              await new Promise<NeoBankWithdrawalLimit>((resolve) => {
                resolvePreviousLimit = resolve;
              }),
          )
          .mockResolvedValueOnce(currentLimit);
        rootMessenger.registerActionHandler(
          'NeoBankService:getWithdrawalLimit',
          getWithdrawalLimit,
        );

        const previousLoad = controller.loadWithdrawalState({
          payoutCurrencies: ['USD'],
        });
        await controller.hydrateVbaOnboarding({ walletAddress: '0xabc' });
        const currentLoad = controller.loadWithdrawalState({
          payoutCurrencies: ['USD'],
        });
        resolvePreviousLimit({ ...currentLimit, used: '100.00' });
        await Promise.all([previousLoad, currentLoad]);

        expect(getWithdrawalLimit).toHaveBeenCalledTimes(2);
        expect(controller.state.withdrawalLimit).toStrictEqual(currentLimit);
      });
    });

    it('does not store withdrawal state fetched for a profile discarded during the fetch', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        registerKycHandlers(rootMessenger, {
          session: { ...approvedSession, externalUserId: 'previous-identity' },
          profileCanonicalId: CANONICAL_PROFILE_ID,
        });
        let resolveFiatAddresses: (value: NeoBankFiatAddress[]) => void = () =>
          undefined;
        rootMessenger.registerActionHandler(
          'NeoBankService:getFiatAddresses',
          async () =>
            await new Promise<NeoBankFiatAddress[]>((resolve) => {
              resolveFiatAddresses = resolve;
            }),
        );
        rootMessenger.registerActionHandler(
          'NeoBankService:getPixAddresses',
          async () => [],
        );
        rootMessenger.registerActionHandler(
          'NeoBankService:getWithdrawalAutoramps',
          async () => [],
        );

        const refresh = controller.refreshWithdrawalState();
        await controller.hydrateVbaOnboarding({ walletAddress: '0xabc' });
        resolveFiatAddresses([
          {
            id: 'fa-previous',
            status: 'Registered',
            currency: 'USD',
          },
        ]);

        expect(await refresh).toStrictEqual({ accounts: [], autoramps: [] });
        expect(controller.state.withdrawalAccounts).toStrictEqual([]);
      });
    });

    it('starts a new withdrawal fetch after a profile discard instead of joining the old one', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        registerKycHandlers(rootMessenger, {
          session: { ...approvedSession, externalUserId: 'previous-identity' },
          profileCanonicalId: CANONICAL_PROFILE_ID,
        });
        let resolvePreviousFetch: (value: NeoBankFiatAddress[]) => void = () =>
          undefined;
        const getFiatAddresses = vi
          .fn<() => Promise<NeoBankFiatAddress[]>>()
          .mockImplementationOnce(
            async () =>
              await new Promise<NeoBankFiatAddress[]>((resolve) => {
                resolvePreviousFetch = resolve;
              }),
          )
          .mockResolvedValueOnce([
            { id: 'fa-current', status: 'Registered', currency: 'USD' },
          ]);
        rootMessenger.registerActionHandler(
          'NeoBankService:getFiatAddresses',
          getFiatAddresses,
        );
        rootMessenger.registerActionHandler(
          'NeoBankService:getPixAddresses',
          async () => [],
        );
        rootMessenger.registerActionHandler(
          'NeoBankService:getWithdrawalAutoramps',
          async () => [],
        );

        const previousRefresh = controller.refreshWithdrawalState();
        await controller.hydrateVbaOnboarding({ walletAddress: '0xabc' });
        const currentRefresh = controller.refreshWithdrawalState();
        resolvePreviousFetch([
          { id: 'fa-previous', status: 'Registered', currency: 'USD' },
        ]);

        const [, current] = await Promise.all([
          previousRefresh,
          currentRefresh,
        ]);

        expect(getFiatAddresses).toHaveBeenCalledTimes(2);
        expect(current.accounts.map(({ id }) => id)).toStrictEqual([
          'fa-current',
        ]);
        expect(
          controller.state.withdrawalAccounts.map(({ id }) => id),
        ).toStrictEqual(['fa-current']);
      });
    });

    it('does not count a withdrawal autoramp as a usable deposit route', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        registerKycHandlers(rootMessenger);
        rootMessenger.registerActionHandler(
          'NeoBankService:getFiatAddresses',
          async () => [],
        );
        rootMessenger.registerActionHandler(
          'NeoBankService:getPixAddresses',
          async () => [],
        );
        rootMessenger.registerActionHandler(
          'NeoBankService:getWithdrawalAutoramps',
          async () => [
            {
              id: 'ar-withdrawal',
              status: 'Approved',
              kind: 'Offramp',
              destination_currency: { type: 'Fiat', code: 'USD' },
              deposit_rails: [{ type: 'Crypto', address: '0xabc' }],
            },
          ],
        );

        await controller.refreshWithdrawalState();
        const snapshot = await controller.hydrateVbaOnboarding({
          walletAddress: '0xabc',
          refreshAutoramps: true,
        });

        expect(snapshot.autorampStatus).toBe('needs_wallet_registration');
        expect(controller.state.autoramps).toStrictEqual([]);
        expect(controller.state.withdrawalAutoramps).toMatchObject([
          { id: 'ar-withdrawal', depositAddress: '0xabc' },
        ]);
      });
    });

    it('refreshes the route again after a profile switch resets the session attempt', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const handlers = registerKycHandlers(rootMessenger);
        const unknownRouteRow = {
          id: 'autoramp-1',
          customerId: 'customer-1',
          walletAddress: '0xAbC',
          status: AutorampStatus.Approved,
        };
        const route = {
          walletAddress: '0xabc',
          sourceCurrency: 'EUR',
          destination: { token: 'USDC', blockchain: 'Monad' },
        };
        controller.addAutoramp(unknownRouteRow);
        handlers.getAutoramps.mockResolvedValue([]);

        await controller.hydrateVbaOnboarding(route);

        expect(handlers.getAutoramps).toHaveBeenCalledTimes(1);

        // The next session belongs to another profile, so it is discarded and
        // the once-per-session route refresh is armed again.
        handlers.readSessionStatus.mockReturnValue({
          ...approvedSession,
          externalUserId: 'previous-identity',
        });
        expect(
          await controller.hydrateVbaOnboarding({ walletAddress: '0xabc' }),
        ).toStrictEqual(emptySnapshot());

        // The next session belongs to the signed-in profile again.
        handlers.readSessionStatus.mockReturnValue(approvedSession);
        controller.addAutoramp(unknownRouteRow);
        handlers.getAutoramps.mockResolvedValue([unknownRouteRow]);

        expect(await controller.hydrateVbaOnboarding(route)).toStrictEqual(
          factsSnapshot({
            kycStatus: 'approved',
            autorampStatus: 'ready',
          }),
        );

        expect(handlers.getAutoramps).toHaveBeenCalledTimes(2);
      });
    });

    it('does not let a discarded profile leave the next approved session ready or signed', async () => {
      await withController(
        {
          options: {
            state: {
              moneyAccountWalletRegistrations: [
                { walletAddress: '0xabc', status: 'active', updatedAt: 1 },
              ],
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          const handlers = registerKycHandlers(rootMessenger, {
            session: {
              ...approvedSession,
              externalUserId: 'previous-identity',
            },
            profileCanonicalId: CANONICAL_PROFILE_ID,
          });
          controller.addAutoramp({
            id: 'autoramp-previous',
            customerId: 'customer-previous',
            walletAddress: '0xabc',
            status: AutorampStatus.Approved,
          });

          await controller.hydrateVbaOnboarding({ walletAddress: '0xabc' });
          handlers.readSessionStatus.mockReturnValue(approvedSession);

          expect(
            await controller.hydrateVbaOnboarding({ walletAddress: '0xabc' }),
          ).toStrictEqual(
            factsSnapshot({
              kycStatus: 'approved',
              autorampStatus: 'needs_wallet_registration',
            }),
          );
          expect(handlers.getAutoramps).not.toHaveBeenCalled();
          expect(handlers.signPersonalMessage).not.toHaveBeenCalled();
        },
      );
    });

    it('does not fetch a foreign persisted session', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const handlers = registerKycHandlers(rootMessenger, {
          session: {
            ...sessionWithStatus('pending'),
            externalUserId: 'previous-identity',
          },
          profileCanonicalId: CANONICAL_PROFILE_ID,
        });

        expect(
          await controller.hydrateVbaOnboarding({
            walletAddress: '0xabc',
            refreshKyc: true,
            refreshAutoramps: true,
          }),
        ).toStrictEqual(emptySnapshot());

        expect(handlers.clearState).toHaveBeenCalledTimes(1);
        expect(handlers.fetchSessionStatusOnce).not.toHaveBeenCalled();
        expect(handlers.getAutoramps).not.toHaveBeenCalled();
        expect(handlers.signPersonalMessage).not.toHaveBeenCalled();
      });
    });

    it('keeps a persisted session owned by the current profile', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const handlers = registerKycHandlers(rootMessenger, {
          session: sessionWithStatus('new'),
          profileCanonicalId: CANONICAL_PROFILE_ID,
        });

        expect(
          await controller.hydrateVbaOnboarding({ walletAddress: '0xabc' }),
        ).toStrictEqual(factsSnapshot({ kycStatus: 'new' }));

        expect(handlers.clearState).not.toHaveBeenCalled();
        expect(handlers.getSessionProfile).toHaveBeenCalledTimes(1);
      });
    });

    it('keeps a persisted session when the current profile id cannot be resolved', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        // A transient profile-read failure must not discard a valid session.
        const handlers = registerKycHandlers(rootMessenger, {
          session: sessionWithStatus('new'),
          profileCanonicalId: null,
        });

        expect(
          await controller.hydrateVbaOnboarding({ walletAddress: '0xabc' }),
        ).toStrictEqual(factsSnapshot({ kycStatus: 'new' }));

        expect(handlers.clearState).not.toHaveBeenCalled();
      });
    });

    it('returns needs_wallet_registration when KYC is approved and no registration row is stored', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const handlers = registerKycHandlers(rootMessenger);
        const registerWallet = vi.spyOn(
          controller,
          'registerMoneyAccountWallet',
        );
        const createAutoramp = vi.spyOn(controller, 'createAutoramp');

        expect(
          await controller.hydrateVbaOnboarding({
            walletAddress: '0xabc',
          }),
        ).toStrictEqual(
          factsSnapshot({
            kycStatus: 'approved',
            autorampStatus: 'needs_wallet_registration',
          }),
        );

        expect(handlers.getAutoramps).not.toHaveBeenCalled();
        expect(handlers.signPersonalMessage).not.toHaveBeenCalled();
        expect(handlers.registerSelfHostedWallet).not.toHaveBeenCalled();
        expect(registerWallet).not.toHaveBeenCalled();
        expect(createAutoramp).not.toHaveBeenCalled();
        expect(controller.state.vbaAutorampListFetchedAt).toBeNull();
        expect(handlers.getCustomerByExternalId).toHaveBeenCalledWith();
      });
    });

    it.each(['SigningsRequired', 'IdentificationRequired'] as const)(
      'stays not ready when the MoonPay customer is %s',
      async (status) => {
        await withController(async ({ controller, rootMessenger }) => {
          const handlers = registerKycHandlers(rootMessenger);
          handlers.getCustomerByExternalId.mockResolvedValue({
            id: 'customer-1',
            status,
          });

          expect(
            await controller.hydrateVbaOnboarding({
              walletAddress: '0xabc',
              refreshAutoramps: true,
            }),
          ).toStrictEqual(
            factsSnapshot({
              kycStatus: 'approved',
              autorampStatus: 'not_ready',
            }),
          );

          expect(handlers.signPersonalMessage).not.toHaveBeenCalled();
          expect(handlers.registerSelfHostedWallet).not.toHaveBeenCalled();
        });
      },
    );

    it('returns a retryable failure when the MoonPay customer lookup fails', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const handlers = registerKycHandlers(rootMessenger);
        handlers.getCustomerByExternalId.mockRejectedValue(
          new Error('customer lookup failed'),
        );

        expect(
          await controller.hydrateVbaOnboarding({ walletAddress: '0xabc' }),
        ).toStrictEqual(
          factsSnapshot({
            kycStatus: 'approved',
            autorampStatus: 'retryable_failure',
          }),
        );

        expect(handlers.signPersonalMessage).not.toHaveBeenCalled();
      });
    });

    it('keeps a relay-approved session pending until the vendor approves it', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const handlers = registerKycHandlers(rootMessenger, {
          session: {
            ...approvedSession,
            finalStatus: 'pending',
            vendorStatus: 'new',
          },
        });
        const createAutoramp = vi.spyOn(controller, 'createAutoramp');
        const registerWallet = vi.spyOn(
          controller,
          'registerMoneyAccountWallet',
        );

        expect(
          await controller.hydrateVbaOnboarding({ walletAddress: '0xabc' }),
        ).toStrictEqual(factsSnapshot({ kycStatus: 'pending' }));

        expect(handlers.getCustomerByExternalId).not.toHaveBeenCalled();
        expect(handlers.signPersonalMessage).not.toHaveBeenCalled();
        expect(createAutoramp).not.toHaveBeenCalled();
        expect(registerWallet).not.toHaveBeenCalled();
      });
    });

    it('uses final provider approval when the relay status lags', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        registerKycHandlers(rootMessenger, {
          session: {
            ...approvedSession,
            kycStatus: 'pending',
          },
        });

        expect(
          await controller.hydrateVbaOnboarding({ walletAddress: '0xabc' }),
        ).toStrictEqual(
          factsSnapshot({
            kycStatus: 'approved',
            autorampStatus: 'needs_wallet_registration',
          }),
        );
      });
    });

    it.each(['active', 'disabled'] as const)(
      'returns needs_source_currency when registration is %s and no usable autoramp exists',
      async (status) => {
        await withController(
          {
            options: {
              state: {
                moneyAccountWalletRegistrations: [
                  { walletAddress: '0xAbC', status, updatedAt: 1 },
                ],
              },
            },
          },
          async ({ controller, rootMessenger }) => {
            const handlers = registerKycHandlers(rootMessenger);
            const createAutoramp = vi.spyOn(controller, 'createAutoramp');

            expect(
              await controller.hydrateVbaOnboarding({
                walletAddress: '0xabc',
                refreshAutoramps: true,
              }),
            ).toStrictEqual(
              factsSnapshot({
                kycStatus: 'approved',
                autorampStatus: 'needs_source_currency',
              }),
            );

            expect(handlers.signPersonalMessage).not.toHaveBeenCalled();
            expect(createAutoramp).not.toHaveBeenCalled();
            expect(handlers.getAutoramps).toHaveBeenCalledWith();
          },
        );
      },
    );

    it('skips the autoramp GET when a usable autoramp is already stored', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-10-08T12:00:00.000Z'));
      try {
        await withController(async ({ controller, rootMessenger }) => {
          const handlers = registerKycHandlers(rootMessenger);
          controller.addAutoramp({
            id: 'autoramp-1',
            customerId: 'customer-1',
            walletAddress: '0xAbC',
            status: AutorampStatus.Approved,
          });
          const createAutoramp = vi.spyOn(controller, 'createAutoramp');
          const registerWallet = vi.spyOn(
            controller,
            'registerMoneyAccountWallet',
          );

          expect(
            await controller.hydrateVbaOnboarding({
              walletAddress: '0xabc',
              refreshAutoramps: true,
            }),
          ).toStrictEqual(
            factsSnapshot({
              kycStatus: 'approved',
              autorampStatus: 'ready',
            }),
          );

          expect(handlers.getAutoramps).not.toHaveBeenCalled();
          expect(handlers.signPersonalMessage).not.toHaveBeenCalled();
          expect(registerWallet).not.toHaveBeenCalled();
          expect(createAutoramp).not.toHaveBeenCalled();
          expect(controller.state.vbaAutorampListFetchedAt).toBeNull();
        });
      } finally {
        vi.useRealTimers();
      }
    });

    it('refreshes once for a stored route whose destination is unknown, then reports ready from the refreshed route', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const handlers = registerKycHandlers(rootMessenger);
        controller.addAutoramp({
          id: 'autoramp-1',
          customerId: 'customer-1',
          walletAddress: '0xAbC',
          status: AutorampStatus.Approved,
        });
        handlers.getAutoramps.mockResolvedValue([
          {
            id: 'autoramp-1',
            customerId: 'customer-1',
            walletAddress: '0xAbC',
            status: AutorampStatus.Approved,
            sourceCurrency: 'EUR',
            destination: { token: 'USDC', blockchain: 'Monad' },
          },
        ]);

        expect(
          await controller.hydrateVbaOnboarding({
            walletAddress: '0xabc',
            sourceCurrency: 'EUR',
            destination: { token: 'USDC', blockchain: 'Monad' },
          }),
        ).toStrictEqual(
          factsSnapshot({
            kycStatus: 'approved',
            autorampStatus: 'ready',
          }),
        );

        expect(handlers.getAutoramps).toHaveBeenCalledTimes(1);
      });
    });

    it('does not report ready when the refreshed route funds another token', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const handlers = registerKycHandlers(rootMessenger);
        controller.addAutoramp({
          id: 'autoramp-1',
          customerId: 'customer-1',
          walletAddress: '0xAbC',
          status: AutorampStatus.Approved,
        });
        handlers.getAutoramps.mockResolvedValue([
          {
            id: 'autoramp-1',
            customerId: 'customer-1',
            walletAddress: '0xAbC',
            status: AutorampStatus.Approved,
            sourceCurrency: 'EUR',
            destination: { token: 'mUSD', blockchain: 'Monad' },
          },
        ]);

        expect(
          await controller.hydrateVbaOnboarding({
            walletAddress: '0xabc',
            sourceCurrency: 'EUR',
            destination: { token: 'USDC', blockchain: 'Monad' },
          }),
        ).toStrictEqual(
          factsSnapshot({
            kycStatus: 'approved',
            autorampStatus: 'needs_wallet_registration',
          }),
        );

        expect(handlers.getAutoramps).toHaveBeenCalledTimes(1);
      });
    });

    it('does not report ready from an unknown route when refreshAutoramps is set', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const handlers = registerKycHandlers(rootMessenger);
        controller.addAutoramp({
          id: 'autoramp-1',
          customerId: 'customer-1',
          walletAddress: '0xAbC',
          status: AutorampStatus.Approved,
        });
        handlers.getAutoramps.mockResolvedValue([
          {
            id: 'autoramp-1',
            customerId: 'customer-1',
            walletAddress: '0xAbC',
            status: AutorampStatus.Approved,
            sourceCurrency: 'EUR',
            destination: { token: 'mUSD', blockchain: 'Monad' },
          },
        ]);

        expect(
          await controller.hydrateVbaOnboarding({
            walletAddress: '0xabc',
            refreshAutoramps: true,
            sourceCurrency: 'EUR',
            destination: { token: 'USDC', blockchain: 'Monad' },
          }),
        ).toStrictEqual(
          factsSnapshot({
            kycStatus: 'approved',
            autorampStatus: 'needs_wallet_registration',
          }),
        );

        expect(handlers.getAutoramps).toHaveBeenCalledTimes(1);
      });
    });

    it('keeps a stored route that confirms the request when refreshAutoramps is set', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const handlers = registerKycHandlers(rootMessenger);
        controller.addAutoramp({
          id: 'autoramp-1',
          customerId: 'customer-1',
          walletAddress: '0xAbC',
          status: AutorampStatus.Approved,
          sourceCurrency: 'EUR',
          destination: { token: 'USDC', blockchain: 'Monad' },
        });

        expect(
          await controller.hydrateVbaOnboarding({
            walletAddress: '0xabc',
            refreshAutoramps: true,
            sourceCurrency: 'EUR',
            destination: { token: 'USDC', blockchain: 'Monad' },
          }),
        ).toStrictEqual(
          factsSnapshot({
            kycStatus: 'approved',
            autorampStatus: 'ready',
          }),
        );

        expect(handlers.getAutoramps).not.toHaveBeenCalled();
      });
    });

    it('lists autoramps on every call when refreshAutoramps is set and the route stays unknown', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const handlers = registerKycHandlers(rootMessenger);
        controller.addAutoramp({
          id: 'autoramp-1',
          customerId: 'customer-1',
          walletAddress: '0xAbC',
          status: AutorampStatus.Approved,
        });
        handlers.getAutoramps.mockResolvedValue([
          {
            id: 'autoramp-1',
            customerId: 'customer-1',
            walletAddress: '0xAbC',
            status: AutorampStatus.Approved,
          },
        ]);
        const params = {
          walletAddress: '0xabc',
          refreshAutoramps: true,
          sourceCurrency: 'EUR',
          destination: { token: 'USDC', blockchain: 'Monad' },
        };
        const expected = factsSnapshot({
          kycStatus: 'approved',
          autorampStatus: 'ready',
        });

        expect(await controller.hydrateVbaOnboarding(params)).toStrictEqual(
          expected,
        );
        expect(await controller.hydrateVbaOnboarding(params)).toStrictEqual(
          expected,
        );

        expect(handlers.getAutoramps).toHaveBeenCalledTimes(2);
      });
    });

    it('answers from the stored route when a requested refresh for an unknown route fails', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const handlers = registerKycHandlers(rootMessenger);
        controller.addAutoramp({
          id: 'autoramp-1',
          customerId: 'customer-1',
          walletAddress: '0xAbC',
          status: AutorampStatus.Approved,
        });
        handlers.getAutoramps.mockRejectedValue(
          new Error('autoramp lookup failed'),
        );

        expect(
          await controller.hydrateVbaOnboarding({
            walletAddress: '0xabc',
            refreshAutoramps: true,
            sourceCurrency: 'EUR',
            destination: { token: 'USDC', blockchain: 'Monad' },
          }),
        ).toStrictEqual(
          factsSnapshot({
            kycStatus: 'approved',
            autorampStatus: 'ready',
          }),
        );

        expect(handlers.getAutoramps).toHaveBeenCalledTimes(1);
      });
    });

    it('accepts a route that stays unknown after the one refresh', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const handlers = registerKycHandlers(rootMessenger);
        controller.addAutoramp({
          id: 'autoramp-1',
          customerId: 'customer-1',
          walletAddress: '0xAbC',
          status: AutorampStatus.Approved,
        });
        handlers.getAutoramps.mockResolvedValue([
          {
            id: 'autoramp-1',
            customerId: 'customer-1',
            walletAddress: '0xAbC',
            status: AutorampStatus.Approved,
          },
        ]);
        const params = {
          walletAddress: '0xabc',
          sourceCurrency: 'EUR',
          destination: { token: 'USDC', blockchain: 'Monad' },
        };

        expect(await controller.hydrateVbaOnboarding(params)).toStrictEqual(
          factsSnapshot({
            kycStatus: 'approved',
            autorampStatus: 'ready',
          }),
        );
        expect(await controller.hydrateVbaOnboarding(params)).toStrictEqual(
          factsSnapshot({
            kycStatus: 'approved',
            autorampStatus: 'ready',
          }),
        );

        expect(handlers.getAutoramps).toHaveBeenCalledTimes(1);
      });
    });

    it('keeps a stored matching destination ready without a list GET', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const handlers = registerKycHandlers(rootMessenger);
        controller.addAutoramp({
          id: 'autoramp-1',
          customerId: 'customer-1',
          walletAddress: '0xAbC',
          status: AutorampStatus.Approved,
          lastSeenStatus: AutorampStatus.Approved,
          updatedAt: 1,
          sourceCurrency: 'EUR',
          destination: { token: 'USDC', blockchain: 'Monad' },
        });

        expect(
          await controller.hydrateVbaOnboarding({
            walletAddress: '0xabc',
            sourceCurrency: 'EUR',
            destination: { token: 'USDC', blockchain: 'Monad' },
          }),
        ).toStrictEqual(
          factsSnapshot({
            kycStatus: 'approved',
            autorampStatus: 'ready',
          }),
        );

        expect(handlers.getAutoramps).not.toHaveBeenCalled();
      });
    });

    it('does not report ready when the stored route is known to fund another token', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const handlers = registerKycHandlers(rootMessenger);
        controller.addAutoramp({
          id: 'autoramp-1',
          customerId: 'customer-1',
          walletAddress: '0xAbC',
          status: AutorampStatus.Approved,
          lastSeenStatus: AutorampStatus.Approved,
          updatedAt: 1,
          sourceCurrency: 'EUR',
          destination: { token: 'mUSD', blockchain: 'Monad' },
        });

        expect(
          await controller.hydrateVbaOnboarding({
            walletAddress: '0xabc',
            sourceCurrency: 'EUR',
            destination: { token: 'USDC', blockchain: 'Monad' },
          }),
        ).toStrictEqual(
          factsSnapshot({
            kycStatus: 'approved',
            autorampStatus: 'needs_wallet_registration',
          }),
        );

        expect(handlers.getAutoramps).not.toHaveBeenCalled();
      });
    });

    it('does not refresh for a caller that names no route', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const handlers = registerKycHandlers(rootMessenger);
        controller.addAutoramp({
          id: 'autoramp-1',
          customerId: 'customer-1',
          walletAddress: '0xAbC',
          status: AutorampStatus.Approved,
        });

        expect(
          await controller.hydrateVbaOnboarding({ walletAddress: '0xabc' }),
        ).toStrictEqual(
          factsSnapshot({
            kycStatus: 'approved',
            autorampStatus: 'ready',
          }),
        );

        expect(handlers.getAutoramps).not.toHaveBeenCalled();
      });
    });

    it('answers from the stored route when the one-shot route refresh fails once', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const handlers = registerKycHandlers(rootMessenger);
        controller.addAutoramp({
          id: 'autoramp-1',
          customerId: 'customer-1',
          walletAddress: '0xAbC',
          status: AutorampStatus.Approved,
        });
        handlers.getAutoramps.mockRejectedValue(
          new Error('autoramp lookup failed'),
        );
        const params = {
          walletAddress: '0xabc',
          sourceCurrency: 'EUR',
          destination: { token: 'USDC', blockchain: 'Monad' },
        };
        const expected = factsSnapshot({
          kycStatus: 'approved',
          autorampStatus: 'ready',
        });

        expect(await controller.hydrateVbaOnboarding(params)).toStrictEqual(
          expected,
        );
        expect(await controller.hydrateVbaOnboarding(params)).toStrictEqual(
          expected,
        );

        // The failed fetch is not retried in this session.
        expect(handlers.getAutoramps).toHaveBeenCalledTimes(1);
        expect(controller.state.vbaAutorampListFetchedAt).toBeNull();
      });
    });

    it('settles a request that names only its fiat', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const handlers = registerKycHandlers(rootMessenger);
        controller.addAutoramp({
          id: 'autoramp-1',
          customerId: 'customer-1',
          walletAddress: '0xAbC',
          status: AutorampStatus.Approved,
          sourceCurrency: 'EUR',
        });

        expect(
          await controller.hydrateVbaOnboarding({
            walletAddress: '0xabc',
            sourceCurrency: 'EUR',
          }),
        ).toStrictEqual(
          factsSnapshot({
            kycStatus: 'approved',
            autorampStatus: 'ready',
          }),
        );

        expect(handlers.getAutoramps).not.toHaveBeenCalled();
      });
    });

    it('settles a request that names only its destination', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const handlers = registerKycHandlers(rootMessenger);
        controller.addAutoramp({
          id: 'autoramp-1',
          customerId: 'customer-1',
          walletAddress: '0xAbC',
          status: AutorampStatus.Approved,
          destination: { token: 'USDC', blockchain: 'Monad' },
        });

        expect(
          await controller.hydrateVbaOnboarding({
            walletAddress: '0xabc',
            destination: { token: 'USDC', blockchain: 'Monad' },
          }),
        ).toStrictEqual(
          factsSnapshot({
            kycStatus: 'approved',
            autorampStatus: 'ready',
          }),
        );

        expect(handlers.getAutoramps).not.toHaveBeenCalled();
      });
    });

    it('does not fetch the list when a stored route already confirms the request', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const handlers = registerKycHandlers(rootMessenger);
        controller.addAutoramp({
          id: 'autoramp-matching',
          customerId: 'customer-1',
          walletAddress: '0xAbC',
          status: AutorampStatus.Approved,
          sourceCurrency: 'EUR',
          destination: { token: 'USDC', blockchain: 'Monad' },
        });
        // A row persisted before the cursor carried its route sits next to it.
        controller.addAutoramp({
          id: 'autoramp-legacy',
          customerId: 'customer-1',
          walletAddress: '0xAbC',
          status: AutorampStatus.Approved,
        });
        handlers.getAutoramps.mockRejectedValue(
          new Error('autoramp lookup failed'),
        );

        expect(
          await controller.hydrateVbaOnboarding({
            walletAddress: '0xabc',
            sourceCurrency: 'EUR',
            destination: { token: 'USDC', blockchain: 'Monad' },
          }),
        ).toStrictEqual(
          factsSnapshot({
            kycStatus: 'approved',
            autorampStatus: 'ready',
          }),
        );

        expect(handlers.getAutoramps).not.toHaveBeenCalled();
      });
    });

    it('fetches the route list once per wallet', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const handlers = registerKycHandlers(rootMessenger);
        const row = (
          id: string,
          walletAddress: string,
        ): {
          id: string;
          customerId: string;
          walletAddress: string;
          status: AutorampStatus;
        } => ({
          id,
          customerId: 'customer-1',
          walletAddress,
          status: AutorampStatus.Approved,
        });
        const firstRow = row('autoramp-1', '0xAbC');
        const secondRow = row('autoramp-2', '0xDeF');
        controller.addAutoramp(firstRow);
        controller.addAutoramp(secondRow);
        handlers.getAutoramps.mockResolvedValue([firstRow, secondRow]);
        const route = {
          sourceCurrency: 'EUR',
          destination: { token: 'USDC', blockchain: 'Monad' },
        };

        expect(
          await controller.hydrateVbaOnboarding({
            walletAddress: '0xabc',
            ...route,
          }),
        ).toStrictEqual(
          factsSnapshot({
            kycStatus: 'approved',
            autorampStatus: 'ready',
          }),
        );
        expect(handlers.getAutoramps).toHaveBeenCalledTimes(1);

        expect(
          await controller.hydrateVbaOnboarding({
            walletAddress: '0xdef',
            ...route,
          }),
        ).toStrictEqual(
          factsSnapshot({
            kycStatus: 'approved',
            autorampStatus: 'ready',
          }),
        );

        expect(handlers.getAutoramps).toHaveBeenCalledTimes(2);
      });
    });

    it('does not refresh for rows of another wallet or for terminal rows', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const handlers = registerKycHandlers(rootMessenger);
        controller.addAutoramp({
          id: 'autoramp-other-wallet',
          customerId: 'customer-1',
          walletAddress: '0xDeF',
          status: AutorampStatus.Approved,
        });
        controller.addAutoramp({
          id: 'autoramp-terminal',
          customerId: 'customer-1',
          walletAddress: '0xAbC',
          status: AutorampStatus.Cancelled,
        });

        expect(
          await controller.hydrateVbaOnboarding({
            walletAddress: '0xabc',
            sourceCurrency: 'EUR',
            destination: { token: 'USDC', blockchain: 'Monad' },
          }),
        ).toStrictEqual(
          factsSnapshot({
            kycStatus: 'approved',
            autorampStatus: 'needs_wallet_registration',
          }),
        );

        expect(handlers.getAutoramps).not.toHaveBeenCalled();
      });
    });

    it('shares one list fetch between overlapping hydrations for two wallets', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const handlers = registerKycHandlers(rootMessenger);
        const rows = [
          {
            id: 'autoramp-1',
            customerId: 'customer-1',
            walletAddress: '0xAbC',
            status: AutorampStatus.Approved,
          },
          {
            id: 'autoramp-2',
            customerId: 'customer-1',
            walletAddress: '0xDeF',
            status: AutorampStatus.Approved,
          },
        ];
        for (const row of rows) {
          controller.addAutoramp(row);
        }
        let releaseList: (value: unknown[]) => void = () => undefined;
        const list = new Promise<unknown[]>((resolve) => {
          releaseList = resolve;
        });
        handlers.getAutoramps.mockReturnValue(list);

        const first = controller.hydrateVbaOnboarding({
          walletAddress: '0xabc',
          sourceCurrency: 'EUR',
          destination: { token: 'USDC', blockchain: 'Monad' },
        });
        const second = controller.hydrateVbaOnboarding({
          walletAddress: '0xdef',
          sourceCurrency: 'EUR',
          destination: { token: 'USDC', blockchain: 'Monad' },
        });
        releaseList(rows);

        const expected = factsSnapshot({
          kycStatus: 'approved',
          autorampStatus: 'ready',
        });
        expect(await Promise.all([first, second])).toStrictEqual([
          expected,
          expected,
        ]);

        expect(handlers.getAutoramps).toHaveBeenCalledTimes(1);
      });
    });

    it('fetches a fresh list for a caller that asked to refresh', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const handlers = registerKycHandlers(rootMessenger);
        controller.addAutoramp({
          id: 'autoramp-1',
          customerId: 'customer-1',
          walletAddress: '0xAbC',
          status: AutorampStatus.Approved,
        });
        let releaseFirst: (rows: unknown[]) => void = () => undefined;
        const firstList = new Promise<unknown[]>((resolve) => {
          releaseFirst = resolve;
        });
        handlers.getAutoramps
          .mockReturnValueOnce(firstList)
          .mockResolvedValue([]);

        const opportunistic = controller.hydrateVbaOnboarding({
          walletAddress: '0xabc',
          sourceCurrency: 'EUR',
          destination: { token: 'USDC', blockchain: 'Monad' },
        });
        // The second caller asked for a refresh, so it must not read the list
        // fetch that was already running.
        const refreshed = controller.hydrateVbaOnboarding({
          walletAddress: '0xdef',
          refreshAutoramps: true,
        });
        releaseFirst([]);

        await Promise.all([opportunistic, refreshed]);

        expect(handlers.getAutoramps).toHaveBeenCalledTimes(2);
      });
    });

    it('waits for an in-flight list fetch before answering another route', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const handlers = registerKycHandlers(rootMessenger);
        const unknownRouteRow = {
          id: 'autoramp-1',
          customerId: 'customer-1',
          walletAddress: '0xAbC',
          status: AutorampStatus.Approved,
        };
        controller.addAutoramp(unknownRouteRow);
        let releaseList: (rows: unknown[]) => void = () => undefined;
        const list = new Promise<unknown[]>((resolve) => {
          releaseList = resolve;
        });
        handlers.getAutoramps.mockReturnValue(list);

        const eur = controller.hydrateVbaOnboarding({
          walletAddress: '0xabc',
          sourceCurrency: 'EUR',
          destination: { token: 'USDC', blockchain: 'Monad' },
        });
        const brl = controller.hydrateVbaOnboarding({
          walletAddress: '0xabc',
          sourceCurrency: 'BRL',
          destination: { token: 'mUSD', blockchain: 'Monad' },
        });
        // The list names the EUR route, so the BRL caller must not be told the
        // route-unknown row it started from is ready.
        releaseList([
          {
            ...unknownRouteRow,
            sourceCurrency: 'EUR',
            destination: { token: 'USDC', blockchain: 'Monad' },
          },
        ]);

        expect(await Promise.all([eur, brl])).toStrictEqual([
          factsSnapshot({
            kycStatus: 'approved',
            autorampStatus: 'ready',
          }),
          factsSnapshot({
            kycStatus: 'approved',
            autorampStatus: 'needs_wallet_registration',
          }),
        ]);

        expect(handlers.getAutoramps).toHaveBeenCalledTimes(1);
      });
    });

    it('fetches the route list once when two unknown-route hydrations overlap', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const handlers = registerKycHandlers(rootMessenger);
        const unknownRouteRow = {
          id: 'autoramp-1',
          customerId: 'customer-1',
          walletAddress: '0xAbC',
          status: AutorampStatus.Approved,
        };
        controller.addAutoramp(unknownRouteRow);
        let releaseList: (rows: unknown[]) => void = () => undefined;
        const list = new Promise<unknown[]>((resolve) => {
          releaseList = resolve;
        });
        handlers.getAutoramps.mockReturnValue(list);

        const eur = controller.hydrateVbaOnboarding({
          walletAddress: '0xabc',
          sourceCurrency: 'EUR',
          destination: { token: 'USDC', blockchain: 'Monad' },
        });
        const brl = controller.hydrateVbaOnboarding({
          walletAddress: '0xabc',
          sourceCurrency: 'BRL',
          destination: { token: 'mUSD', blockchain: 'Monad' },
        });
        releaseList([unknownRouteRow]);

        const expected = factsSnapshot({
          kycStatus: 'approved',
          autorampStatus: 'ready',
        });
        expect(await Promise.all([eur, brl])).toStrictEqual([
          expected,
          expected,
        ]);

        expect(handlers.getAutoramps).toHaveBeenCalledTimes(1);
      });
    });

    it('answers overlapping hydrations for different routes separately', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const handlers = registerKycHandlers(rootMessenger);
        controller.addAutoramp({
          id: 'autoramp-1',
          customerId: 'customer-1',
          walletAddress: '0xAbC',
          status: AutorampStatus.Approved,
          lastSeenStatus: AutorampStatus.Approved,
          updatedAt: 1,
          sourceCurrency: 'EUR',
          destination: { token: 'USDC', blockchain: 'Monad' },
        });
        let releaseDisclaimers: (value: boolean) => void = () => undefined;
        const disclaimers = new Promise<boolean>((resolve) => {
          releaseDisclaimers = resolve;
        });
        handlers.hasCompletedVendorDisclaimers.mockReturnValue(disclaimers);

        const eur = controller.hydrateVbaOnboarding({
          walletAddress: '0xabc',
          sourceCurrency: 'EUR',
          destination: { token: 'USDC', blockchain: 'Monad' },
        });
        const brl = controller.hydrateVbaOnboarding({
          walletAddress: '0xabc',
          sourceCurrency: 'BRL',
          destination: { token: 'mUSD', blockchain: 'Monad' },
        });
        releaseDisclaimers(true);

        expect(await Promise.all([eur, brl])).toStrictEqual([
          factsSnapshot({
            kycStatus: 'approved',
            autorampStatus: 'ready',
          }),
          factsSnapshot({
            kycStatus: 'approved',
            autorampStatus: 'needs_wallet_registration',
          }),
        ]);

        expect(handlers.hasCompletedVendorDisclaimers).toHaveBeenCalledTimes(2);
        expect(handlers.getAutoramps).not.toHaveBeenCalled();
      });
    });

    it('still coalesces overlapping hydrations for the same route', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const handlers = registerKycHandlers(rootMessenger);
        controller.addAutoramp({
          id: 'autoramp-1',
          customerId: 'customer-1',
          walletAddress: '0xAbC',
          status: AutorampStatus.Approved,
          lastSeenStatus: AutorampStatus.Approved,
          updatedAt: 1,
          sourceCurrency: 'EUR',
          destination: { token: 'USDC', blockchain: 'Monad' },
        });
        let releaseDisclaimers: (value: boolean) => void = () => undefined;
        const disclaimers = new Promise<boolean>((resolve) => {
          releaseDisclaimers = resolve;
        });
        handlers.hasCompletedVendorDisclaimers.mockReturnValue(disclaimers);

        const first = controller.hydrateVbaOnboarding({
          walletAddress: '0xabc',
          sourceCurrency: ' EUR ',
          destination: { token: 'usdc', blockchain: 'MONAD' },
        });
        const second = controller.hydrateVbaOnboarding({
          walletAddress: '0xABC',
          sourceCurrency: 'eur',
          destination: { token: 'USDC', blockchain: 'Monad' },
        });
        releaseDisclaimers(true);

        const expected = factsSnapshot({
          kycStatus: 'approved',
          autorampStatus: 'ready',
        });
        expect(await Promise.all([first, second])).toStrictEqual([
          expected,
          expected,
        ]);

        expect(handlers.hasCompletedVendorDisclaimers).toHaveBeenCalledTimes(1);
      });
    });

    it('refreshes the autoramp cursor when refreshAutoramps is set and no usable route is stored', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-10-08T12:00:00.000Z'));
      try {
        await withController(
          {
            options: {
              state: {
                autorampTransactionRecords: {
                  'stale-autoramp': {
                    syncedAt: 1,
                    statuses: { 'tx-stale': 'Failed' },
                  },
                  'autoramp-1': {
                    syncedAt: 5,
                    statuses: { 'tx-kept': 'Completed' },
                  },
                },
              },
            },
          },
          async ({ controller, rootMessenger }) => {
            const handlers = registerKycHandlers(rootMessenger);
            handlers.getAutoramps.mockResolvedValue([
              {
                id: 'autoramp-1',
                customerId: 'customer-1',
                walletAddress: '0xAbC',
                status: AutorampStatus.Approved,
              },
            ]);
            const createAutoramp = vi.spyOn(controller, 'createAutoramp');

            expect(
              await controller.hydrateVbaOnboarding({
                walletAddress: '0xabc',
                refreshAutoramps: true,
              }),
            ).toStrictEqual(
              factsSnapshot({
                kycStatus: 'approved',
                autorampStatus: 'ready',
              }),
            );

            expect(handlers.getAutoramps).toHaveBeenCalledTimes(1);
            expect(createAutoramp).not.toHaveBeenCalled();
            expect(handlers.signPersonalMessage).not.toHaveBeenCalled();
            expect(controller.state.vbaAutorampListFetchedAt).toBe(
              new Date('2026-10-08T12:00:00.000Z').getTime(),
            );
            expect(controller.state.autorampTransactionRecords).toStrictEqual({
              'autoramp-1': {
                syncedAt: 5,
                statuses: { 'tx-kept': 'Completed' },
              },
            });
            expect(
              controller.state.autoramps.map(
                ({ updatedAt: _updatedAt, ...account }) => account,
              ),
            ).toMatchInlineSnapshot(`
            [
              {
                "customerId": "customer-1",
                "depositRailsSummary": undefined,
                "id": "autoramp-1",
                "lastSeenStatus": "Approved",
                "status": "Approved",
                "walletAddress": "0xAbC",
              },
            ]
          `);
          },
        );
      } finally {
        vi.useRealTimers();
      }
    });

    it('does not create an autoramp when the stored route is terminal', async () => {
      await withController(
        {
          options: {
            state: {
              moneyAccountWalletRegistrations: [
                { walletAddress: '0xabc', status: 'active', updatedAt: 1 },
              ],
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          const handlers = registerKycHandlers(rootMessenger);
          handlers.getAutoramps.mockResolvedValue([
            {
              id: 'autoramp-rejected',
              customerId: 'customer-1',
              walletAddress: '0xabc',
              status: AutorampStatus.Rejected,
            },
          ]);
          const createAutoramp = vi.spyOn(controller, 'createAutoramp');

          expect(
            await controller.hydrateVbaOnboarding({
              walletAddress: '0xabc',
              refreshAutoramps: true,
            }),
          ).toStrictEqual(
            factsSnapshot({
              kycStatus: 'approved',
              autorampStatus: 'needs_source_currency',
            }),
          );

          expect(handlers.getAutoramps).toHaveBeenCalledTimes(1);
          expect(createAutoramp).not.toHaveBeenCalled();
          expect(handlers.signPersonalMessage).not.toHaveBeenCalled();
        },
      );
    });

    it('coalesces overlapping hydration calls', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const handlers = registerKycHandlers(rootMessenger, {
          session: sessionWithStatus('pending'),
        });
        let releaseDisclaimers: (value: boolean) => void = () => undefined;
        const disclaimers = new Promise<boolean>((resolve) => {
          releaseDisclaimers = resolve;
        });
        handlers.hasCompletedVendorDisclaimers.mockReturnValue(disclaimers);

        const first = controller.hydrateVbaOnboarding({
          walletAddress: '0xabc',
        });
        const second = controller.hydrateVbaOnboarding({
          walletAddress: '0xabc',
          refreshKyc: true,
          refreshAutoramps: true,
        });
        releaseDisclaimers(true);

        const expected = factsSnapshot({ kycStatus: 'pending' });
        expect(await Promise.all([first, second])).toStrictEqual([
          expected,
          expected,
        ]);
        expect(handlers.readSessionStatus).toHaveBeenCalledTimes(1);
        expect(handlers.fetchSessionStatusOnce).not.toHaveBeenCalled();
        expect(handlers.getAutoramps).not.toHaveBeenCalled();
        expect(handlers.signPersonalMessage).not.toHaveBeenCalled();
      });
    });

    it('returns retryable_failure when the requested autoramp list GET throws', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const handlers = registerKycHandlers(rootMessenger);
        handlers.getAutoramps.mockRejectedValue(
          new Error('autoramp lookup failed'),
        );
        const createAutoramp = vi.spyOn(controller, 'createAutoramp');

        expect(
          await controller.hydrateVbaOnboarding({
            walletAddress: '0xabc',
            refreshAutoramps: true,
          }),
        ).toStrictEqual(
          factsSnapshot({
            kycStatus: 'approved',
            autorampStatus: 'retryable_failure',
          }),
        );

        expect(createAutoramp).not.toHaveBeenCalled();
        expect(handlers.signPersonalMessage).not.toHaveBeenCalled();
        expect(controller.state.vbaAutorampListFetchedAt).toBeNull();
      });
    });

    it('requires a wallet address only after KYC is accepted', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        registerKycHandlers(rootMessenger);

        await expect(
          controller.hydrateVbaOnboarding({ walletAddress: ' ' }),
        ).rejects.toThrow('walletAddress is required after KYC acceptance.');
      });
    });
  });

  describe('registerMoneyAccountWallet', () => {
    const registration = {
      id: 'wallet-1',
      address: '0xabc',
      blockchain: 'Monad' as const,
      disabled: false,
      isSelf: true,
    };

    type WalletRegistrationHandlers = {
      getSessionProfile: Mock;
      getCustomerByExternalId: Mock;
      getWalletRegistrationStatus: Mock;
      registerSelfHostedWallet: Mock;
      signPersonalMessage: Mock;
    };

    /**
     * Registers default handlers for every messenger action the wallet
     * registration flow calls, returning the mocks for per-test overrides.
     *
     * @param rootMessenger - The root messenger of the controller under test.
     * @returns The registered handler mocks.
     */
    function registerWalletRegistrationHandlers(
      rootMessenger: RootMessenger,
    ): WalletRegistrationHandlers {
      const handlers: WalletRegistrationHandlers = {
        getSessionProfile: vi.fn().mockResolvedValue({
          identifierId: 'id-1',
          profileId: 'profile-1',
          metaMetricsId: 'mm-1',
        }),
        getCustomerByExternalId: vi
          .fn()
          .mockResolvedValue({ id: 'iron-customer-1', status: 'Active' }),
        getWalletRegistrationStatus: vi
          .fn()
          .mockResolvedValue({ type: 'absent' }),
        registerSelfHostedWallet: vi.fn().mockResolvedValue({
          type: 'registered',
          registration,
        }),
        signPersonalMessage: vi.fn().mockResolvedValue('0xsig'),
      };
      rootMessenger.registerActionHandler(
        'AuthenticationController:getSessionProfile',
        handlers.getSessionProfile,
      );
      rootMessenger.registerActionHandler(
        'NeoBankService:getCustomer',
        handlers.getCustomerByExternalId,
      );
      rootMessenger.registerActionHandler(
        'NeoBankService:getWalletRegistrationStatus',
        handlers.getWalletRegistrationStatus,
      );
      rootMessenger.registerActionHandler(
        'NeoBankService:registerSelfHostedWallet',
        handlers.registerSelfHostedWallet,
      );
      rootMessenger.registerActionHandler(
        'KeyringController:signPersonalMessage',
        handlers.signPersonalMessage,
      );
      return handlers;
    }

    it('returns an existing active registration without signing', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const handlers = registerWalletRegistrationHandlers(rootMessenger);
        handlers.getWalletRegistrationStatus.mockResolvedValue({
          type: 'active',
          registration,
        });

        expect(
          await controller.registerMoneyAccountWallet({ address: '0xabc' }),
        ).toStrictEqual({
          type: 'alreadyRegistered',
          registration,
        });
        expect(handlers.getWalletRegistrationStatus).toHaveBeenCalledWith({
          address: '0xabc',
        });
        expect(handlers.signPersonalMessage).not.toHaveBeenCalled();
      });
    });

    it('returns an existing disabled registration without signing', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const handlers = registerWalletRegistrationHandlers(rootMessenger);
        handlers.getWalletRegistrationStatus.mockResolvedValue({
          type: 'disabled',
          registration: { ...registration, disabled: true },
        });

        expect(
          await controller.registerMoneyAccountWallet({ address: '0xabc' }),
        ).toMatchObject({ type: 'registeredDisabled' });
        expect(handlers.signPersonalMessage).not.toHaveBeenCalled();
      });
    });

    it('signs and submits an ownership proof for an absent registration', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const handlers = registerWalletRegistrationHandlers(rootMessenger);

        expect(
          await controller.registerMoneyAccountWallet({ address: '0xabc' }),
        ).toMatchObject({ type: 'registered' });

        expect(handlers.signPersonalMessage).toHaveBeenCalledWith({
          data: expect.stringContaining('as customer iron-customer-1.'),
          from: '0xabc',
        });
        expect(handlers.registerSelfHostedWallet).toHaveBeenCalledWith(
          expect.objectContaining({
            address: '0xabc',
            signature: '0xsig',
            idempotencyKey: expect.any(String),
          }),
        );
      });
    });

    it.each(['SigningsRequired', 'IdentificationRequired'] as const)(
      'does not sign when the MoonPay customer is %s',
      async (status) => {
        await withController(async ({ controller, rootMessenger }) => {
          const handlers = registerWalletRegistrationHandlers(rootMessenger);
          handlers.getCustomerByExternalId.mockResolvedValue({
            id: 'iron-customer-1',
            status,
          });

          await expect(
            controller.registerMoneyAccountWallet({ address: '0xabc' }),
          ).rejects.toMatchObject({
            name: 'WalletRegistrationError',
            kind: 'forbidden',
          });

          expect(handlers.signPersonalMessage).not.toHaveBeenCalled();
          expect(handlers.registerSelfHostedWallet).not.toHaveBeenCalled();
          expect(
            controller.state.moneyAccountWalletRegistrations,
          ).toStrictEqual([]);
        });
      },
    );

    it('resolves the customer id via Profile Sync external-id lookup', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const handlers = registerWalletRegistrationHandlers(rootMessenger);
        handlers.getSessionProfile.mockResolvedValue({
          identifierId: 'id-1',
          profileId: 'profile-1',
          canonicalProfileId: 'canonical-1',
          metaMetricsId: 'mm-1',
        });
        handlers.getCustomerByExternalId.mockResolvedValue({
          id: 'iron-customer-fallback',
          status: 'Active',
        });

        await controller.registerMoneyAccountWallet({ address: '0xabc' });

        expect(handlers.getCustomerByExternalId).toHaveBeenCalledWith();
      });
    });

    it('reconciles an ambiguous conflict as already registered', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const handlers = registerWalletRegistrationHandlers(rootMessenger);
        handlers.getWalletRegistrationStatus
          .mockResolvedValueOnce({ type: 'absent' })
          .mockResolvedValueOnce({ type: 'active', registration });
        handlers.registerSelfHostedWallet.mockRejectedValue(
          new WalletRegistrationError('conflict', { httpStatus: 409 }),
        );

        expect(
          await controller.registerMoneyAccountWallet({ address: '0xabc' }),
        ).toStrictEqual({
          type: 'alreadyRegistered',
          registration,
        });
      });
    });

    it('rethrows a transient failure when reconciliation remains absent', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const handlers = registerWalletRegistrationHandlers(rootMessenger);
        const error = new WalletRegistrationError('transient', {
          httpStatus: 502,
        });
        handlers.registerSelfHostedWallet.mockRejectedValue(error);

        await expect(
          controller.registerMoneyAccountWallet({ address: '0xabc' }),
        ).rejects.toBe(error);
        expect(handlers.getWalletRegistrationStatus).toHaveBeenCalledTimes(4);
        expect(handlers.registerSelfHostedWallet).toHaveBeenCalledTimes(3);
      });
    });

    it('rebuilds and re-signs after a UTC date rollover', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-08-12T23:59:59.999Z'));
      try {
        await withController(async ({ controller, rootMessenger }) => {
          const handlers = registerWalletRegistrationHandlers(rootMessenger);
          handlers.registerSelfHostedWallet
            .mockImplementationOnce(async () => {
              vi.setSystemTime(new Date('2026-08-13T00:00:00.000Z'));
              throw new WalletRegistrationError('validation', {
                httpStatus: 400,
              });
            })
            .mockResolvedValueOnce({
              type: 'registered',
              registration,
            });

          await controller.registerMoneyAccountWallet({ address: '0xabc' });

          expect(handlers.signPersonalMessage).toHaveBeenCalledTimes(2);
          expect(handlers.signPersonalMessage.mock.calls[0][0].data).toContain(
            'signed on 12/08/2026',
          );
          expect(handlers.signPersonalMessage.mock.calls[1][0].data).toContain(
            'signed on 13/08/2026',
          );
        });
      } finally {
        vi.useRealTimers();
      }
    });

    it.each([
      new WalletRegistrationError('validation', { httpStatus: 400 }),
      new WalletRegistrationError('rateLimited', { httpStatus: 429 }),
      new WalletRegistrationError('unauthorized', { httpStatus: 401 }),
      new Error('unexpected'),
    ])('rethrows terminal registration failure %#', async (error) => {
      await withController(async ({ controller, rootMessenger }) => {
        const handlers = registerWalletRegistrationHandlers(rootMessenger);
        handlers.registerSelfHostedWallet.mockRejectedValue(error);

        await expect(
          controller.registerMoneyAccountWallet({ address: '0xabc' }),
        ).rejects.toBe(error);
        expect(handlers.getWalletRegistrationStatus).toHaveBeenCalledTimes(1);
      });
    });

    it('returns lookupUnavailable when the initial status lookup fails', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const handlers = registerWalletRegistrationHandlers(rootMessenger);
        const error = new WalletRegistrationError('lookupUnavailable', {
          httpStatus: 500,
          body: 'boom',
        });
        handlers.getWalletRegistrationStatus.mockRejectedValue(error);

        expect(
          await controller.registerMoneyAccountWallet({ address: '0xabc' }),
        ).toStrictEqual({
          type: 'lookupUnavailable',
          error,
        });
        expect(handlers.signPersonalMessage).not.toHaveBeenCalled();
        expect(handlers.registerSelfHostedWallet).not.toHaveBeenCalled();
      });
    });

    it('wraps a non-typed initial lookup failure as lookupUnavailable', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const handlers = registerWalletRegistrationHandlers(rootMessenger);
        handlers.getWalletRegistrationStatus.mockRejectedValue(
          new Error('lookup failed'),
        );

        const result = await controller.registerMoneyAccountWallet({
          address: '0xabc',
        });

        expect(result).toMatchObject({
          type: 'lookupUnavailable',
          error: expect.objectContaining({
            name: 'WalletRegistrationError',
            kind: 'lookupUnavailable',
            body: 'lookup failed',
          }),
        });
        expect(handlers.signPersonalMessage).not.toHaveBeenCalled();
      });
    });

    it('returns lookupUnavailable when conflict reconciliation cannot list addresses', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const handlers = registerWalletRegistrationHandlers(rootMessenger);
        const lookupError = new WalletRegistrationError('lookupUnavailable', {
          httpStatus: 503,
        });
        handlers.getWalletRegistrationStatus
          .mockResolvedValueOnce({ type: 'absent' })
          .mockRejectedValueOnce(lookupError);
        handlers.registerSelfHostedWallet.mockRejectedValue(
          new WalletRegistrationError('conflict', { httpStatus: 409 }),
        );

        expect(
          await controller.registerMoneyAccountWallet({ address: '0xabc' }),
        ).toStrictEqual({
          type: 'lookupUnavailable',
          error: lookupError,
        });
        expect(handlers.registerSelfHostedWallet).toHaveBeenCalledTimes(1);
      });
    });

    it('rethrows a signing failure without submitting', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const handlers = registerWalletRegistrationHandlers(rootMessenger);
        const error = new Error('signing failed');
        handlers.signPersonalMessage.mockRejectedValue(error);

        await expect(
          controller.registerMoneyAccountWallet({ address: '0xabc' }),
        ).rejects.toBe(error);
        expect(handlers.registerSelfHostedWallet).not.toHaveBeenCalled();
        expect(controller.state.moneyAccountWalletRegistrations).toStrictEqual(
          [],
        );
      });
    });

    it('writes a registration row only after a successful register', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-10-08T12:00:00.000Z'));
      try {
        await withController(async ({ controller, rootMessenger }) => {
          const handlers = registerWalletRegistrationHandlers(rootMessenger);
          handlers.getWalletRegistrationStatus.mockRejectedValue(
            new Error('lookup failed'),
          );

          await controller.registerMoneyAccountWallet({ address: '0xabc' });
          expect(
            controller.state.moneyAccountWalletRegistrations,
          ).toStrictEqual([]);

          handlers.getWalletRegistrationStatus.mockResolvedValue({
            type: 'absent',
          });
          handlers.signPersonalMessage.mockRejectedValueOnce(
            new Error('signing failed'),
          );
          await expect(
            controller.registerMoneyAccountWallet({ address: '0xabc' }),
          ).rejects.toThrow('signing failed');
          expect(
            controller.state.moneyAccountWalletRegistrations,
          ).toStrictEqual([]);

          handlers.signPersonalMessage.mockResolvedValue('0xsig');
          await controller.registerMoneyAccountWallet({ address: '0xabc' });
          expect(controller.state.moneyAccountWalletRegistrations)
            .toMatchInlineSnapshot(`
            [
              {
                "status": "active",
                "updatedAt": 1791460800000,
                "walletAddress": "0xabc",
              },
            ]
          `);

          handlers.getWalletRegistrationStatus.mockResolvedValue({
            type: 'disabled',
            registration: { ...registration, disabled: true },
          });
          await controller.registerMoneyAccountWallet({ address: '0xABC' });
          expect(controller.state.moneyAccountWalletRegistrations)
            .toMatchInlineSnapshot(`
            [
              {
                "status": "disabled",
                "updatedAt": 1791460800000,
                "walletAddress": "0xabc",
              },
            ]
          `);

          handlers.getWalletRegistrationStatus.mockResolvedValue({
            type: 'active',
            registration,
          });
          await controller.registerMoneyAccountWallet({ address: '0xabc' });
          expect(controller.state.moneyAccountWalletRegistrations)
            .toMatchInlineSnapshot(`
            [
              {
                "status": "active",
                "updatedAt": 1791460800000,
                "walletAddress": "0xabc",
              },
            ]
          `);
        });
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('addOrder', () => {
    const mockOrder = {
      id: '/providers/transak-staging/orders/abc-123',
      isOnlyLink: false,
      provider: {
        id: '/providers/transak-staging',
        name: 'Transak (Staging)',
        environmentType: 'STAGING',
        description: 'Test provider description',
        hqAddress: '123 Test St',
        links: [],
        logos: { light: '', dark: '', height: 24, width: 77 },
      },
      success: true,
      cryptoAmount: 0.05,
      fiatAmount: 100,
      cryptoCurrency: { symbol: 'ETH', decimals: 18 },
      fiatCurrency: { symbol: 'USD', decimals: 2, denomSymbol: '$' },
      providerOrderId: 'abc-123',
      providerOrderLink: 'https://transak.com/order/abc-123',
      createdAt: 1700000000000,
      paymentMethod: { id: '/payments/debit-credit-card', name: 'Card' },
      totalFeesFiat: 5,
      txHash: '',
      walletAddress: '0xabc',
      status: RampsOrderStatus.Completed,
      network: { chainId: '1', name: 'Ethereum Mainnet' },
      canBeUpdated: false,
      idHasExpired: false,
      excludeFromPurchases: false,
      timeDescriptionPending: '',
      orderType: 'BUY',
      exchangeRate: 2000,
    };

    it('adds a new order to state', async () => {
      await withController(({ controller, rootMessenger }) => {
        vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_100);
        rootMessenger.call('RampsController:addOrder', mockOrder);
        expect(controller.state.orders).toHaveLength(1);
        expect(controller.state.orders[0]).toStrictEqual({
          ...mockOrder,
          lastUpdatedAt: 1_700_000_000_100,
        });
      });
    });

    it('merges an existing order with the same providerOrderId', async () => {
      await withController(({ controller, rootMessenger }) => {
        rootMessenger.call('RampsController:addOrder', mockOrder);

        const updatedOrder = { ...mockOrder, fiatAmount: 200 };
        rootMessenger.call('RampsController:addOrder', updatedOrder);

        expect(controller.state.orders).toHaveLength(1);
        expect(controller.state.orders[0]?.fiatAmount).toBe(200);
      });
    });

    it('preserves existing fields not present in the update', async () => {
      await withController(({ controller, rootMessenger }) => {
        const orderWithPaymentDetails = createMockOrder({
          providerOrderId: 'abc-123',
          paymentDetails: [
            {
              fiatCurrency: 'USD',
              paymentMethod: 'bank_transfer',
              fields: [
                { name: 'Account Number', id: 'account', value: '12345' },
              ],
            },
          ],
        });
        rootMessenger.call('RampsController:addOrder', orderWithPaymentDetails);

        const apiUpdate = createMockOrder({
          providerOrderId: 'abc-123',
          status: RampsOrderStatus.Pending,
        });
        rootMessenger.call('RampsController:addOrder', apiUpdate);

        expect(controller.state.orders).toHaveLength(1);
        expect(controller.state.orders[0]?.status).toBe(
          RampsOrderStatus.Pending,
        );
        expect(controller.state.orders[0]?.paymentDetails).toStrictEqual([
          {
            fiatCurrency: 'USD',
            paymentMethod: 'bank_transfer',
            fields: [{ name: 'Account Number', id: 'account', value: '12345' }],
          },
        ]);
      });
    });

    it('adds orders with different providerOrderIds independently', async () => {
      await withController(({ controller, rootMessenger }) => {
        rootMessenger.call('RampsController:addOrder', mockOrder);
        rootMessenger.call('RampsController:addOrder', {
          ...mockOrder,
          id: '/providers/transak-staging/orders/def-456',
          providerOrderId: 'def-456',
        });

        expect(controller.state.orders).toHaveLength(2);
      });
    });

    it('merges orders using internal order id when providerOrderId differs', async () => {
      await withController(({ controller, rootMessenger }) => {
        const precreatedOrder = createMockOrder({
          id: '/providers/paypal/orders/internal-order-123',
          providerOrderId: 'internal-order-123',
          status: RampsOrderStatus.Precreated,
        });
        rootMessenger.call('RampsController:addOrder', precreatedOrder);

        const apiOrder = createMockOrder({
          id: '/providers/paypal/orders/internal-order-123',
          providerOrderId: 'provider-native-order-456',
          status: RampsOrderStatus.Pending,
        });
        rootMessenger.call('RampsController:addOrder', apiOrder);

        expect(controller.state.orders).toHaveLength(1);
        expect(controller.state.orders[0]?.status).toBe(
          RampsOrderStatus.Pending,
        );
        expect(controller.state.orders[0]?.providerOrderId).toBe(
          'internal-order-123',
        );
      });
    });
  });

  describe('removeOrder', () => {
    it('removes an order from state by providerOrderId', async () => {
      await withController(({ controller, rootMessenger }) => {
        const order = createMockOrder({ providerOrderId: 'abc-123' });
        rootMessenger.call('RampsController:addOrder', order);
        expect(controller.state.orders).toHaveLength(1);

        rootMessenger.call('RampsController:removeOrder', 'abc-123');
        expect(controller.state.orders).toHaveLength(0);
      });
    });

    it('does nothing when providerOrderId is not found', async () => {
      await withController(({ controller, rootMessenger }) => {
        const order = createMockOrder({ providerOrderId: 'abc-123' });
        rootMessenger.call('RampsController:addOrder', order);

        rootMessenger.call('RampsController:removeOrder', 'nonexistent');
        expect(controller.state.orders).toHaveLength(1);
      });
    });

    it('clears polling metadata when removing by internal order code', async () => {
      await withController(async ({ rootMessenger }) => {
        vi.useFakeTimers();

        const legacyOrder = createMockOrder({
          id: '/providers/transak/orders/internal-order-456',
          providerOrderId: 'legacy-provider-id',
          status: RampsOrderStatus.Pending,
          provider: createMockProvider({
            id: '/providers/transak',
            name: 'Transak',
          }),
          walletAddress: '0xabc',
        });
        rootMessenger.call('RampsController:addOrder', legacyOrder);

        let callCount = 0;
        rootMessenger.registerActionHandler(
          'RampsService:getOrder',
          async () => {
            callCount += 1;
            throw new Error('fail');
          },
        );

        rootMessenger.call('RampsController:startOrderPolling');
        await vi.advanceTimersByTimeAsync(0);
        expect(callCount).toBe(1);

        rootMessenger.call('RampsController:removeOrder', 'internal-order-456');
        rootMessenger.call('RampsController:stopOrderPolling');

        const replacementOrder = createMockOrder({
          id: '/providers/transak/orders/internal-order-456',
          providerOrderId: 'legacy-provider-id',
          status: RampsOrderStatus.Pending,
          provider: createMockProvider({
            id: '/providers/transak',
            name: 'Transak',
          }),
          walletAddress: '0xabc',
        });
        rootMessenger.call('RampsController:addOrder', replacementOrder);

        callCount = 0;
        rootMessenger.call('RampsController:startOrderPolling');
        await vi.advanceTimersByTimeAsync(0);
        expect(callCount).toBe(1);

        rootMessenger.call('RampsController:stopOrderPolling');
        vi.useRealTimers();
      });
    });
  });

  describe('getOrder', () => {
    const mockOrder = {
      id: '/providers/transak-staging/orders/abc-123',
      isOnlyLink: false,
      provider: {
        id: '/providers/transak-staging',
        name: 'Transak (Staging)',
        environmentType: 'STAGING',
        description: 'Test provider description',
        hqAddress: '123 Test St',
        links: [],
        logos: { light: '', dark: '', height: 24, width: 77 },
      },
      success: true,
      cryptoAmount: 0.05,
      fiatAmount: 100,
      cryptoCurrency: { symbol: 'ETH', decimals: 18 },
      fiatCurrency: { symbol: 'USD', decimals: 2, denomSymbol: '$' },
      providerOrderId: 'abc-123',
      providerOrderLink: 'https://transak.com/order/abc-123',
      createdAt: 1700000000000,
      paymentMethod: { id: '/payments/debit-credit-card', name: 'Card' },
      totalFeesFiat: 5,
      txHash: '',
      walletAddress: '0xabc',
      status: RampsOrderStatus.Completed,
      network: { chainId: '1', name: 'Ethereum Mainnet' },
      canBeUpdated: false,
      idHasExpired: false,
      excludeFromPurchases: false,
      timeDescriptionPending: '',
      orderType: 'BUY',
      exchangeRate: 2000,
    };

    it('fetches order via RampsService messenger', async () => {
      await withController(async ({ rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'RampsService:getOrder',
          async () => mockOrder,
        );

        const order = await rootMessenger.call(
          'RampsController:getOrder',
          'transak-staging',
          'abc-123',
          '0xabc',
        );

        expect(order).toStrictEqual(mockOrder);
      });
    });

    it('updates an existing order in state when providerOrderId matches', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const existingOrder = createMockOrder({
          providerOrderId: 'abc-123',
          status: RampsOrderStatus.Pending,
        });
        rootMessenger.call('RampsController:addOrder', existingOrder);

        const updatedOrder = {
          ...mockOrder,
          status: RampsOrderStatus.Completed,
        };
        rootMessenger.registerActionHandler(
          'RampsService:getOrder',
          async () => updatedOrder,
        );

        await rootMessenger.call(
          'RampsController:getOrder',
          'transak-staging',
          'abc-123',
          '0xabc',
        );

        expect(controller.state.orders).toHaveLength(1);
        expect(controller.state.orders[0]?.status).toBe(
          RampsOrderStatus.Completed,
        );
      });
    });

    it('adds order to state when not found (e.g. race after PayPal return)', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'RampsService:getOrder',
          async () => mockOrder,
        );

        expect(controller.state.orders).toHaveLength(0);

        await rootMessenger.call(
          'RampsController:getOrder',
          'transak-staging',
          'abc-123',
          '0xabc',
        );

        expect(controller.state.orders).toHaveLength(1);
        expect(controller.state.orders[0]?.providerOrderId).toBe('abc-123');
        expect(controller.state.orders[0]?.status).toBe(
          RampsOrderStatus.Completed,
        );
      });
    });

    it('preserves existing fields not present in the API response', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const existingOrder = createMockOrder({
          providerOrderId: 'abc-123',
          status: RampsOrderStatus.Created,
          paymentDetails: [
            {
              fiatCurrency: 'USD',
              paymentMethod: 'bank_transfer',
              fields: [
                { name: 'Account Number', id: 'account', value: '12345' },
              ],
            },
          ],
        });
        rootMessenger.call('RampsController:addOrder', existingOrder);

        const apiResponse = createMockOrder({
          providerOrderId: 'abc-123',
          status: RampsOrderStatus.Pending,
        });
        rootMessenger.registerActionHandler(
          'RampsService:getOrder',
          async () => apiResponse,
        );

        await rootMessenger.call(
          'RampsController:getOrder',
          'transak-staging',
          'abc-123',
          '0xabc',
        );

        expect(controller.state.orders).toHaveLength(1);
        expect(controller.state.orders[0]?.status).toBe(
          RampsOrderStatus.Pending,
        );
        expect(controller.state.orders[0]?.paymentDetails).toStrictEqual([
          {
            fiatCurrency: 'USD',
            paymentMethod: 'bank_transfer',
            fields: [{ name: 'Account Number', id: 'account', value: '12345' }],
          },
        ]);
      });
    });

    it('sets walletAddress from wallet param when API response omits it', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const orderWithoutWallet = {
          ...createMockOrder({ providerOrderId: 'abc-123' }),
          walletAddress: undefined,
        } as unknown as RampsOrder;
        rootMessenger.registerActionHandler(
          'RampsService:getOrder',
          async () => orderWithoutWallet,
        );

        await controller.getOrder(
          'transak-staging',
          'abc-123',
          '0xpassed-wallet-address',
        );

        expect(controller.state.orders).toHaveLength(1);
        expect(controller.state.orders[0]?.walletAddress).toBe(
          '0xpassed-wallet-address',
        );
      });
    });

    it('uses wallet param when API response has empty walletAddress', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const orderWithEmptyWallet = createMockOrder({
          providerOrderId: 'abc-123',
          walletAddress: '',
        });
        rootMessenger.registerActionHandler(
          'RampsService:getOrder',
          async () => orderWithEmptyWallet,
        );

        await controller.getOrder(
          'transak-staging',
          'abc-123',
          '0xfallback-wallet',
        );

        expect(controller.state.orders).toHaveLength(1);
        expect(controller.state.orders[0]?.walletAddress).toBe(
          '0xfallback-wallet',
        );
      });
    });

    it('merges precreated order when API returns a different providerOrderId', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const precreatedOrder = createMockOrder({
          id: '/providers/paypal/orders/internal-order-123',
          providerOrderId: 'internal-order-123',
          status: RampsOrderStatus.Precreated,
        });
        rootMessenger.call('RampsController:addOrder', precreatedOrder);

        const apiOrder = createMockOrder({
          id: '/providers/paypal/orders/internal-order-123',
          providerOrderId: 'provider-native-order-456',
          status: RampsOrderStatus.Pending,
        });
        rootMessenger.registerActionHandler(
          'RampsService:getOrder',
          async () => apiOrder,
        );

        await rootMessenger.call(
          'RampsController:getOrder',
          'paypal',
          'internal-order-123',
          '0xabc',
        );

        expect(controller.state.orders).toHaveLength(1);
        expect(controller.state.orders[0]?.status).toBe(
          RampsOrderStatus.Pending,
        );
        expect(controller.state.orders[0]?.providerOrderId).toBe(
          'internal-order-123',
        );
      });
    });

    it('uses wallet param when updating existing order and API omits walletAddress', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const existingOrder = createMockOrder({
          providerOrderId: 'abc-123',
          status: RampsOrderStatus.Pending,
          walletAddress: '0xexisting',
        });
        controller.addOrder(existingOrder);

        const apiOrderWithoutWallet = {
          ...createMockOrder({
            providerOrderId: 'abc-123',
            status: RampsOrderStatus.Completed,
          }),
          walletAddress: undefined,
        } as unknown as RampsOrder;
        rootMessenger.registerActionHandler(
          'RampsService:getOrder',
          async () => apiOrderWithoutWallet,
        );

        await controller.getOrder(
          'transak-staging',
          'abc-123',
          '0xwallet-from-param',
        );

        expect(controller.state.orders).toHaveLength(1);
        expect(controller.state.orders[0]?.walletAddress).toBe(
          '0xwallet-from-param',
        );
        expect(controller.state.orders[0]?.status).toBe(
          RampsOrderStatus.Completed,
        );
      });
    });
  });

  describe('getOrderFromCallback', () => {
    const mockOrder = {
      id: '/providers/transak-staging/orders/abc-123',
      isOnlyLink: false,
      provider: {
        id: '/providers/transak-staging',
        name: 'Transak (Staging)',
        environmentType: 'STAGING',
        description: 'Test provider description',
        hqAddress: '123 Test St',
        links: [],
        logos: { light: '', dark: '', height: 24, width: 77 },
      },
      success: true,
      cryptoAmount: 0.05,
      fiatAmount: 100,
      cryptoCurrency: { symbol: 'ETH', decimals: 18 },
      fiatCurrency: { symbol: 'USD', decimals: 2, denomSymbol: '$' },
      providerOrderId: 'abc-123',
      providerOrderLink: 'https://transak.com/order/abc-123',
      createdAt: 1700000000000,
      paymentMethod: { id: '/payments/debit-credit-card', name: 'Card' },
      totalFeesFiat: 5,
      txHash: '',
      walletAddress: '0xabc',
      status: RampsOrderStatus.Completed,
      network: { chainId: '1', name: 'Ethereum Mainnet' },
      canBeUpdated: false,
      idHasExpired: false,
      excludeFromPurchases: false,
      timeDescriptionPending: '',
      orderType: 'BUY',
      exchangeRate: 2000,
    };

    it('fetches order from callback URL via RampsService messenger', async () => {
      await withController(async ({ rootMessenger }) => {
        rootMessenger.registerActionHandler(
          'RampsService:getOrderFromCallback',
          async () => mockOrder,
        );

        const order = await rootMessenger.call(
          'RampsController:getOrderFromCallback',
          'transak-staging',
          'https://metamask.app.link/on-ramp?orderId=abc-123',
          '0xabc',
        );

        expect(order).toStrictEqual(mockOrder);
      });
    });
  });

  describe('order polling', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('startOrderPolling polls pending orders immediately and on interval', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const pendingOrder = createMockOrder({
          providerOrderId: 'poll-1',
          status: RampsOrderStatus.Pending,
          provider: createMockProvider({
            id: '/providers/transak',
            name: 'Transak',
          }),
          walletAddress: '0xabc',
        });
        rootMessenger.call('RampsController:addOrder', pendingOrder);

        const updatedOrder = {
          ...pendingOrder,
          status: RampsOrderStatus.Completed,
        };
        rootMessenger.registerActionHandler(
          'RampsService:getOrder',
          async () => updatedOrder,
        );

        rootMessenger.call('RampsController:startOrderPolling');
        await vi.advanceTimersByTimeAsync(0);

        expect(controller.state.orders[0]?.status).toBe(
          RampsOrderStatus.Completed,
        );

        rootMessenger.call('RampsController:stopOrderPolling');
      });
    });

    it('startOrderPolling is idempotent', async () => {
      await withController(async ({ rootMessenger }) => {
        const handler = vi.fn(async () =>
          createMockOrder({
            providerOrderId: 'p1',
            status: RampsOrderStatus.Completed,
          }),
        );
        rootMessenger.registerActionHandler('RampsService:getOrder', handler);

        rootMessenger.call('RampsController:startOrderPolling');
        rootMessenger.call('RampsController:startOrderPolling');

        expect(handler).not.toHaveBeenCalled();

        rootMessenger.call('RampsController:stopOrderPolling');
      });
    });

    it('stopOrderPolling clears the polling timer', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        rootMessenger.call('RampsController:startOrderPolling');
        rootMessenger.call('RampsController:stopOrderPolling');
        rootMessenger.call('RampsController:stopOrderPolling');

        expect(controller.state.orders).toStrictEqual([]);
      });
    });

    it('destroy stops order polling', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        rootMessenger.call('RampsController:startOrderPolling');
        controller.destroy();

        expect(controller.state.orders).toStrictEqual([]);
      });
    });

    it('publishes orderStatusChanged when order status transitions', async () => {
      await withController(async ({ rootMessenger, messenger }) => {
        const pendingOrder = createMockOrder({
          id: '/providers/transak/orders/status-change-1',
          providerOrderId: 'status-change-1',
          status: RampsOrderStatus.Pending,
          provider: createMockProvider({
            id: '/providers/transak',
            name: 'Transak',
          }),
          walletAddress: '0xabc',
        });
        rootMessenger.call('RampsController:addOrder', pendingOrder);

        const updatedOrder = {
          ...pendingOrder,
          status: RampsOrderStatus.Completed,
        };
        rootMessenger.registerActionHandler(
          'RampsService:getOrder',
          async () => updatedOrder,
        );

        const statusChangedListener = vi.fn();
        messenger.subscribe(
          'RampsController:orderStatusChanged',
          statusChangedListener,
        );

        rootMessenger.call('RampsController:startOrderPolling');
        await vi.advanceTimersByTimeAsync(0);

        expect(statusChangedListener).toHaveBeenCalledWith({
          order: {
            ...updatedOrder,
            providerOrderId: 'status-change-1',
          },
          previousStatus: RampsOrderStatus.Pending,
        });

        rootMessenger.call('RampsController:stopOrderPolling');
      });
    });

    it('does not publish orderStatusChanged when status stays the same', async () => {
      await withController(async ({ rootMessenger, messenger }) => {
        const pendingOrder = createMockOrder({
          providerOrderId: 'no-change-1',
          status: RampsOrderStatus.Pending,
          provider: createMockProvider({
            id: '/providers/transak',
            name: 'Transak',
          }),
          walletAddress: '0xabc',
        });
        rootMessenger.call('RampsController:addOrder', pendingOrder);

        rootMessenger.registerActionHandler(
          'RampsService:getOrder',
          async () => pendingOrder,
        );

        const statusChangedListener = vi.fn();
        messenger.subscribe(
          'RampsController:orderStatusChanged',
          statusChangedListener,
        );

        rootMessenger.call('RampsController:startOrderPolling');
        await vi.advanceTimersByTimeAsync(0);

        expect(statusChangedListener).not.toHaveBeenCalled();

        rootMessenger.call('RampsController:stopOrderPolling');
      });
    });

    it('persists a polled status when the fetched order id carries a different code than the stored order', async () => {
      await withController(async ({ controller, rootMessenger, messenger }) => {
        const storedOrder = createMockOrder({
          id: '/providers/transak/orders/stored-1',
          providerOrderId: 'stored-1',
          status: RampsOrderStatus.Pending,
          provider: createMockProvider({
            id: '/providers/transak',
            name: 'Transak',
          }),
          walletAddress: '0xabc',
        });
        rootMessenger.call('RampsController:addOrder', storedOrder);

        const fetchedOrder = {
          ...storedOrder,
          id: '/providers/transak/orders/alias-1',
          providerOrderId: 'native-1',
          status: RampsOrderStatus.Completed,
        };
        rootMessenger.registerActionHandler(
          'RampsService:getOrder',
          async () => fetchedOrder,
        );

        const statusChangedListener = vi.fn();
        messenger.subscribe(
          'RampsController:orderStatusChanged',
          statusChangedListener,
        );

        rootMessenger.call('RampsController:startOrderPolling');
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(60_000);

        expect(controller.state.orders).toHaveLength(1);
        expect(controller.state.orders[0]).toMatchObject({
          id: '/providers/transak/orders/stored-1',
          providerOrderId: 'stored-1',
          status: RampsOrderStatus.Completed,
        });
        expect(statusChangedListener).toHaveBeenCalledTimes(1);

        rootMessenger.call('RampsController:stopOrderPolling');
      });
    });

    it('does not publish orderStatusChanged when the polled order was removed mid-request', async () => {
      await withController(async ({ rootMessenger, messenger }) => {
        const storedOrder = createMockOrder({
          id: '/providers/transak/orders/removed-1',
          providerOrderId: 'removed-1',
          status: RampsOrderStatus.Pending,
          provider: createMockProvider({
            id: '/providers/transak',
            name: 'Transak',
          }),
          walletAddress: '0xabc',
        });
        rootMessenger.call('RampsController:addOrder', storedOrder);

        rootMessenger.registerActionHandler(
          'RampsService:getOrder',
          async () => {
            rootMessenger.call('RampsController:removeOrder', 'removed-1');
            return { ...storedOrder, status: RampsOrderStatus.Completed };
          },
        );

        const statusChangedListener = vi.fn();
        messenger.subscribe(
          'RampsController:orderStatusChanged',
          statusChangedListener,
        );

        rootMessenger.call('RampsController:startOrderPolling');
        await vi.advanceTimersByTimeAsync(0);

        expect(statusChangedListener).not.toHaveBeenCalled();

        rootMessenger.call('RampsController:stopOrderPolling');
      });
    });

    it('removes polling metadata when order reaches terminal status', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const pendingOrder = createMockOrder({
          providerOrderId: 'terminal-1',
          status: RampsOrderStatus.Pending,
          provider: createMockProvider({
            id: '/providers/transak',
            name: 'Transak',
          }),
          walletAddress: '0xabc',
        });
        rootMessenger.call('RampsController:addOrder', pendingOrder);

        const completedOrder = {
          ...pendingOrder,
          status: RampsOrderStatus.Completed,
        };
        rootMessenger.registerActionHandler(
          'RampsService:getOrder',
          async () => completedOrder,
        );

        rootMessenger.call('RampsController:startOrderPolling');
        await vi.advanceTimersByTimeAsync(0);

        expect(controller.state.orders[0]?.status).toBe(
          RampsOrderStatus.Completed,
        );

        rootMessenger.call('RampsController:stopOrderPolling');
      });
    });

    it('increments error count on Unknown status and respects backoff', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const pendingOrder = createMockOrder({
          providerOrderId: 'unknown-1',
          status: RampsOrderStatus.Pending,
          provider: createMockProvider({
            id: '/providers/transak',
            name: 'Transak',
          }),
          walletAddress: '0xabc',
        });
        rootMessenger.call('RampsController:addOrder', pendingOrder);

        const unknownOrder = {
          ...pendingOrder,
          status: RampsOrderStatus.Unknown,
        };
        rootMessenger.registerActionHandler(
          'RampsService:getOrder',
          async () => unknownOrder,
        );

        rootMessenger.call('RampsController:startOrderPolling');
        await vi.advanceTimersByTimeAsync(0);

        expect(controller.state.orders[0]?.status).toBe(
          RampsOrderStatus.Unknown,
        );

        rootMessenger.call('RampsController:stopOrderPolling');
      });
    });

    it('handles fetch errors gracefully and increments error count', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const pendingOrder = createMockOrder({
          providerOrderId: 'error-1',
          status: RampsOrderStatus.Pending,
          provider: createMockProvider({
            id: '/providers/transak',
            name: 'Transak',
          }),
          walletAddress: '0xabc',
        });
        rootMessenger.call('RampsController:addOrder', pendingOrder);

        rootMessenger.registerActionHandler(
          'RampsService:getOrder',
          async () => {
            throw new Error('Network error');
          },
        );

        rootMessenger.call('RampsController:startOrderPolling');
        await vi.advanceTimersByTimeAsync(0);

        expect(controller.state.orders[0]?.status).toBe(
          RampsOrderStatus.Pending,
        );

        rootMessenger.call('RampsController:stopOrderPolling');
      });
    });

    it('skips orders without provider code or wallet address', async () => {
      await withController(async ({ rootMessenger }) => {
        const orderWithoutProvider = createMockOrder({
          providerOrderId: 'no-provider-1',
          status: RampsOrderStatus.Pending,
          provider: undefined,
          walletAddress: '0xabc',
        });
        rootMessenger.call('RampsController:addOrder', orderWithoutProvider);

        const handler = vi.fn();
        rootMessenger.registerActionHandler('RampsService:getOrder', handler);

        rootMessenger.call('RampsController:startOrderPolling');
        await vi.advanceTimersByTimeAsync(0);

        expect(handler).not.toHaveBeenCalled();

        rootMessenger.call('RampsController:stopOrderPolling');
      });
    });

    it('skips orders without providerOrderId', async () => {
      await withController(async ({ rootMessenger }) => {
        const orderNoId = createMockOrder({
          id: undefined,
          providerOrderId: '',
          status: RampsOrderStatus.Pending,
          provider: createMockProvider({
            id: '/providers/transak',
            name: 'Transak',
          }),
          walletAddress: '0xabc',
        });
        rootMessenger.call('RampsController:addOrder', orderNoId);

        const handler = vi.fn();
        rootMessenger.registerActionHandler('RampsService:getOrder', handler);

        rootMessenger.call('RampsController:startOrderPolling');
        await vi.advanceTimersByTimeAsync(0);

        expect(handler).not.toHaveBeenCalled();

        rootMessenger.call('RampsController:stopOrderPolling');
      });
    });

    it('skips orders without wallet address', async () => {
      await withController(async ({ rootMessenger }) => {
        const orderNoWallet = createMockOrder({
          providerOrderId: 'no-wallet-1',
          status: RampsOrderStatus.Pending,
          provider: createMockProvider({
            id: '/providers/transak',
            name: 'Transak',
          }),
          walletAddress: '',
        });
        rootMessenger.call('RampsController:addOrder', orderNoWallet);

        const handler = vi.fn();
        rootMessenger.registerActionHandler('RampsService:getOrder', handler);

        rootMessenger.call('RampsController:startOrderPolling');
        await vi.advanceTimersByTimeAsync(0);

        expect(handler).not.toHaveBeenCalled();

        rootMessenger.call('RampsController:stopOrderPolling');
      });
    });

    it('passes provider id through to service without stripping prefix', async () => {
      await withController(async ({ rootMessenger }) => {
        const order = createMockOrder({
          id: '/providers/transak/orders/strip-prefix-1',
          providerOrderId: 'strip-prefix-1',
          status: RampsOrderStatus.Pending,
          provider: createMockProvider({
            id: '/providers/transak',
            name: 'Transak',
          }),
          walletAddress: '0xabc',
        });
        rootMessenger.call('RampsController:addOrder', order);

        const handler = vi.fn(async () => ({
          ...order,
          status: RampsOrderStatus.Completed,
        }));
        rootMessenger.registerActionHandler('RampsService:getOrder', handler);

        rootMessenger.call('RampsController:startOrderPolling');
        await vi.advanceTimersByTimeAsync(0);

        expect(handler).toHaveBeenCalledWith(
          '/providers/transak',
          'strip-prefix-1',
          '0xabc',
        );

        rootMessenger.call('RampsController:stopOrderPolling');
      });
    });

    it('skips polling orders that have not waited long enough (backoff)', async () => {
      await withController(async ({ rootMessenger }) => {
        const order = createMockOrder({
          providerOrderId: 'backoff-1',
          status: RampsOrderStatus.Pending,
          provider: createMockProvider({
            id: '/providers/transak',
            name: 'Transak',
          }),
          walletAddress: '0xabc',
        });
        rootMessenger.call('RampsController:addOrder', order);

        let callCount = 0;
        rootMessenger.registerActionHandler(
          'RampsService:getOrder',
          async () => {
            callCount += 1;
            throw new Error('fail');
          },
        );

        rootMessenger.call('RampsController:startOrderPolling');
        await vi.advanceTimersByTimeAsync(0);
        expect(callCount).toBe(1);

        await vi.advanceTimersByTimeAsync(30_000);
        expect(callCount).toBe(2);

        rootMessenger.call('RampsController:stopOrderPolling');
      });
    });

    it('does not extend polling backoff while network access is denied', async () => {
      let allowed = true;

      await withController(
        { options: { isNetworkAccessAllowed: () => allowed } },
        async ({ rootMessenger }) => {
          const order = createMockOrder({
            providerOrderId: 'denied-poll-1',
            status: RampsOrderStatus.Pending,
            provider: createMockProvider({
              id: '/providers/transak',
              name: 'Transak',
            }),
            walletAddress: '0xabc',
          });
          rootMessenger.call('RampsController:addOrder', order);

          const handler = vi.fn(async () => ({
            ...order,
            status: RampsOrderStatus.Completed,
          }));
          rootMessenger.registerActionHandler('RampsService:getOrder', handler);

          allowed = false;
          rootMessenger.call('RampsController:startOrderPolling');
          await vi.advanceTimersByTimeAsync(0);
          // Three denied polls then a skipped tick: the normal error path
          // would be at a 120 second backoff by now.
          await vi.advanceTimersByTimeAsync(90_000);

          expect(handler).not.toHaveBeenCalled();

          allowed = true;
          await vi.advanceTimersByTimeAsync(30_000);

          expect(handler).toHaveBeenCalledTimes(1);

          rootMessenger.call('RampsController:stopOrderPolling');
        },
      );
    });

    it('respects pollingSecondsMinimum on orders', async () => {
      await withController(async ({ rootMessenger }) => {
        const order = createMockOrder({
          providerOrderId: 'poll-min-1',
          status: RampsOrderStatus.Pending,
          provider: createMockProvider({
            id: '/providers/transak',
            name: 'Transak',
          }),
          walletAddress: '0xabc',
          pollingSecondsMinimum: 120,
        });
        rootMessenger.call('RampsController:addOrder', order);

        let callCount = 0;
        rootMessenger.registerActionHandler(
          'RampsService:getOrder',
          async () => {
            callCount += 1;
            return { ...order, status: RampsOrderStatus.Pending };
          },
        );

        rootMessenger.call('RampsController:startOrderPolling');
        await vi.advanceTimersByTimeAsync(0);
        expect(callCount).toBe(1);

        await vi.advanceTimersByTimeAsync(30_000);
        expect(callCount).toBe(1);

        await vi.advanceTimersByTimeAsync(90_000);
        expect(callCount).toBe(2);

        rootMessenger.call('RampsController:stopOrderPolling');
      });
    });

    it('catches errors if poll cycle throws synchronously on initial call', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const realState = controller.state;
        vi.spyOn(controller, 'state', 'get').mockReturnValue({
          ...realState,
          orders: null as unknown as RampsOrder[],
        });

        rootMessenger.call('RampsController:startOrderPolling');
        await vi.advanceTimersByTimeAsync(0);

        vi.restoreAllMocks();
        expect(controller.state.orders).toStrictEqual([]);
        rootMessenger.call('RampsController:stopOrderPolling');
      });
    });

    it('catches errors if poll cycle throws on interval tick', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        rootMessenger.call('RampsController:startOrderPolling');
        await vi.advanceTimersByTimeAsync(0);

        const realState = controller.state;
        vi.spyOn(controller, 'state', 'get').mockReturnValueOnce({
          ...realState,
          orders: null as unknown as RampsOrder[],
        });

        await vi.advanceTimersByTimeAsync(30_000);

        vi.restoreAllMocks();
        expect(controller.state.orders).toStrictEqual([]);
        rootMessenger.call('RampsController:stopOrderPolling');
      });
    });

    it('does not poll orders with terminal statuses', async () => {
      await withController(async ({ rootMessenger }) => {
        const completedOrder = createMockOrder({
          providerOrderId: 'completed-1',
          status: RampsOrderStatus.Completed,
          provider: createMockProvider({
            id: '/providers/transak',
            name: 'Transak',
          }),
          walletAddress: '0xabc',
        });
        rootMessenger.call('RampsController:addOrder', completedOrder);

        const handler = vi.fn();
        rootMessenger.registerActionHandler('RampsService:getOrder', handler);

        rootMessenger.call('RampsController:startOrderPolling');
        await vi.advanceTimersByTimeAsync(0);

        expect(handler).not.toHaveBeenCalled();

        rootMessenger.call('RampsController:stopOrderPolling');
      });
    });

    it('resets error count when order returns non-Unknown status', async () => {
      await withController(async ({ rootMessenger }) => {
        const order = createMockOrder({
          providerOrderId: 'reset-err-1',
          status: RampsOrderStatus.Pending,
          provider: createMockProvider({
            id: '/providers/transak',
            name: 'Transak',
          }),
          walletAddress: '0xabc',
        });
        rootMessenger.call('RampsController:addOrder', order);

        let callCount = 0;
        rootMessenger.registerActionHandler(
          'RampsService:getOrder',
          async () => {
            callCount += 1;
            if (callCount === 1) {
              return { ...order, status: RampsOrderStatus.Unknown };
            }
            return { ...order, status: RampsOrderStatus.Pending };
          },
        );

        rootMessenger.call('RampsController:startOrderPolling');
        await vi.advanceTimersByTimeAsync(0);
        expect(callCount).toBe(1);

        await vi.advanceTimersByTimeAsync(30_000);
        expect(callCount).toBe(2);

        await vi.advanceTimersByTimeAsync(30_000);
        expect(callCount).toBe(3);

        rootMessenger.call('RampsController:stopOrderPolling');
      });
    });

    it('does not run concurrent polls when stop+start is called while a poll is in-flight', async () => {
      await withController(async ({ rootMessenger, messenger }) => {
        const pendingOrder = createMockOrder({
          providerOrderId: 'race-1',
          status: RampsOrderStatus.Pending,
          provider: createMockProvider({
            id: '/providers/transak',
            name: 'Transak',
          }),
          walletAddress: '0xabc',
        });
        rootMessenger.call('RampsController:addOrder', pendingOrder);

        const updatedOrder = {
          ...pendingOrder,
          status: RampsOrderStatus.Completed,
        };

        let resolveFirst!: (value: RampsOrder) => void;
        let callCount = 0;

        rootMessenger.registerActionHandler(
          'RampsService:getOrder',
          () =>
            new Promise<RampsOrder>((resolve) => {
              callCount += 1;
              if (callCount === 1) {
                resolveFirst = resolve;
              } else {
                resolve(updatedOrder);
              }
            }),
        );

        const statusChangedListener = vi.fn();
        messenger.subscribe(
          'RampsController:orderStatusChanged',
          statusChangedListener,
        );

        rootMessenger.call('RampsController:startOrderPolling');
        await vi.advanceTimersByTimeAsync(0);

        rootMessenger.call('RampsController:stopOrderPolling');
        rootMessenger.call('RampsController:startOrderPolling');
        await vi.advanceTimersByTimeAsync(0);

        resolveFirst(updatedOrder);
        await vi.advanceTimersByTimeAsync(0);

        expect(statusChangedListener).toHaveBeenCalledTimes(1);

        rootMessenger.call('RampsController:stopOrderPolling');
      });
    });
  });

  describe('Transak methods', () => {
    describe('transakSetApiKey', () => {
      it('calls messenger with the api key', async () => {
        await withController(async ({ rootMessenger }) => {
          const handler = vi.fn();
          rootMessenger.registerActionHandler(
            'TransakService:setApiKey',
            handler,
          );
          rootMessenger.call(
            'RampsController:transakSetApiKey',
            'test-api-key',
          );
          expect(handler).toHaveBeenCalledWith('test-api-key');
        });
      });
    });

    describe('transakSetAccessToken', () => {
      it('calls messenger and sets authenticated to true', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          const handler = vi.fn();
          rootMessenger.registerActionHandler(
            'TransakService:setAccessToken',
            handler,
          );
          const token: TransakAccessToken = {
            accessToken: 'tok',
            ttl: 3600,
            created: new Date('2024-01-01'),
          };
          rootMessenger.call('RampsController:transakSetAccessToken', token);
          expect(handler).toHaveBeenCalledWith(token);
          expect(controller.state.nativeProviders.transak.isAuthenticated).toBe(
            true,
          );
        });
      });
    });

    describe('transakClearAccessToken', () => {
      it('calls messenger and sets authenticated to false', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'TransakService:setAccessToken',
            vi.fn(),
          );
          rootMessenger.registerActionHandler(
            'TransakService:clearAccessToken',
            vi.fn(),
          );
          rootMessenger.call('RampsController:transakSetAccessToken', {
            accessToken: 'tok',
            ttl: 3600,
            created: new Date('2024-01-01'),
          });
          expect(controller.state.nativeProviders.transak.isAuthenticated).toBe(
            true,
          );
          rootMessenger.call('RampsController:transakClearAccessToken');
          expect(controller.state.nativeProviders.transak.isAuthenticated).toBe(
            false,
          );
        });
      });
    });

    describe('transakSetAuthenticated', () => {
      it('sets isAuthenticated in transak state', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          expect(controller.state.nativeProviders.transak.isAuthenticated).toBe(
            false,
          );
          rootMessenger.call('RampsController:transakSetAuthenticated', true);
          expect(controller.state.nativeProviders.transak.isAuthenticated).toBe(
            true,
          );
          rootMessenger.call('RampsController:transakSetAuthenticated', false);
          expect(controller.state.nativeProviders.transak.isAuthenticated).toBe(
            false,
          );
        });
      });
    });

    describe('transakResetState', () => {
      it('resets all transak state to defaults and clears access token', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'TransakService:setAccessToken',
            vi.fn(),
          );
          const clearAccessTokenHandler = vi.fn();
          rootMessenger.registerActionHandler(
            'TransakService:clearAccessToken',
            clearAccessTokenHandler,
          );
          rootMessenger.call('RampsController:transakSetAccessToken', {
            accessToken: 'tok',
            ttl: 3600,
            created: new Date('2024-01-01'),
          });
          expect(controller.state.nativeProviders.transak.isAuthenticated).toBe(
            true,
          );

          rootMessenger.call('RampsController:transakResetState');

          expect(clearAccessTokenHandler).toHaveBeenCalled();
          expect(controller.state.nativeProviders.transak)
            .toMatchInlineSnapshot(`
            {
              "buyQuote": {
                "data": null,
                "error": null,
                "isLoading": false,
                "selected": null,
              },
              "isAuthenticated": false,
              "kycRequirement": {
                "data": null,
                "error": null,
                "isLoading": false,
                "selected": null,
              },
              "userDetails": {
                "data": null,
                "error": null,
                "isLoading": false,
                "selected": null,
              },
            }
          `);
        });
      });
    });

    describe('transakSendUserOtp', () => {
      it('calls messenger with email and returns result', async () => {
        await withController(async ({ rootMessenger }) => {
          const mockResult = {
            isTncAccepted: true,
            stateToken: 'state-token',
            email: 'test@example.com',
            expiresIn: 300,
          };
          rootMessenger.registerActionHandler(
            'TransakService:sendUserOtp',
            async () => mockResult,
          );
          const result = await rootMessenger.call(
            'RampsController:transakSendUserOtp',
            'test@example.com',
          );
          expect(result).toStrictEqual(mockResult);
        });
      });

      it('tags circuit breaker errors with a localized error key', async () => {
        await withController(async ({ rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'TransakService:sendUserOtp',
            async () => {
              throw new BrokenCircuitError();
            },
          );

          await expect(
            rootMessenger.call(
              'RampsController:transakSendUserOtp',
              'test@example.com',
            ),
          ).rejects.toMatchObject({
            errorKey: RAMPS_ERROR_CODES.CIRCUIT_BREAKER_OPEN,
            message: circuitBreakerOpenErrorMessage,
          });
        });
      });
    });

    describe('transakVerifyUserOtp', () => {
      it('calls messenger and sets authenticated', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          const mockToken: TransakAccessToken = {
            accessToken: 'verified-token',
            ttl: 3600,
            created: new Date('2024-01-01'),
          };
          rootMessenger.registerActionHandler(
            'TransakService:verifyUserOtp',
            async () => mockToken,
          );
          const result = await rootMessenger.call(
            'RampsController:transakVerifyUserOtp',
            'test@example.com',
            '123456',
            'state-token',
          );
          expect(result).toStrictEqual(mockToken);
          expect(controller.state.nativeProviders.transak.isAuthenticated).toBe(
            true,
          );
        });
      });

      it('tags circuit breaker errors with a localized error key', async () => {
        await withController(async ({ rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'TransakService:verifyUserOtp',
            async () => {
              throw new BrokenCircuitError();
            },
          );

          await expect(
            rootMessenger.call(
              'RampsController:transakVerifyUserOtp',
              'test@example.com',
              '123456',
              'state-token',
            ),
          ).rejects.toMatchObject({
            errorKey: RAMPS_ERROR_CODES.CIRCUIT_BREAKER_OPEN,
            message: circuitBreakerOpenErrorMessage,
          });
        });
      });
    });

    describe('transakLogout', () => {
      it('calls messenger and clears authentication and user details on success', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'TransakService:setAccessToken',
            vi.fn(),
          );
          const clearAccessTokenHandler = vi.fn();
          rootMessenger.registerActionHandler(
            'TransakService:clearAccessToken',
            clearAccessTokenHandler,
          );
          rootMessenger.registerActionHandler(
            'TransakService:logout',
            async () => 'logged out',
          );
          rootMessenger.call('RampsController:transakSetAccessToken', {
            accessToken: 'tok',
            ttl: 3600,
            created: new Date('2024-01-01'),
          });
          expect(controller.state.nativeProviders.transak.isAuthenticated).toBe(
            true,
          );

          const result = await rootMessenger.call(
            'RampsController:transakLogout',
          );

          expect(result).toBe('logged out');
          expect(clearAccessTokenHandler).toHaveBeenCalled();
          expect(controller.state.nativeProviders.transak.isAuthenticated).toBe(
            false,
          );
          expect(
            controller.state.nativeProviders.transak.userDetails.data,
          ).toBeNull();
        });
      });

      it('clears authentication, access token, and user details even when logout throws', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'TransakService:setAccessToken',
            vi.fn(),
          );
          const clearAccessTokenHandler = vi.fn();
          rootMessenger.registerActionHandler(
            'TransakService:clearAccessToken',
            clearAccessTokenHandler,
          );
          rootMessenger.registerActionHandler(
            'TransakService:logout',
            async () => {
              throw new Error('Network error');
            },
          );
          rootMessenger.call('RampsController:transakSetAccessToken', {
            accessToken: 'tok',
            ttl: 3600,
            created: new Date('2024-01-01'),
          });

          await expect(
            rootMessenger.call('RampsController:transakLogout'),
          ).rejects.toThrow('Network error');
          expect(clearAccessTokenHandler).toHaveBeenCalled();
          expect(controller.state.nativeProviders.transak.isAuthenticated).toBe(
            false,
          );
          expect(
            controller.state.nativeProviders.transak.userDetails.data,
          ).toBeNull();
        });
      });
    });

    describe('transakGetUserDetails', () => {
      const mockUserDetails: TransakUserDetails = {
        id: 'user-1',
        firstName: 'John',
        lastName: 'Doe',
        email: 'john@example.com',
        mobileNumber: '+1234567890',
        status: 'active',
        dob: '1990-01-01',
        kyc: {
          status: 'APPROVED',
          type: 'L1',
          attempts: [],
          highestApprovedKYCType: 'L1',
          kycMarkedBy: null,
          kycResult: null,
          rejectionDetails: null,
          userId: 'user-1',
          workFlowRunId: 'wf-1',
        },
        address: {
          addressLine1: '123 Main St',
          addressLine2: '',
          state: 'CA',
          city: 'San Francisco',
          postCode: '94105',
          country: 'United States',
          countryCode: 'US',
        },
        createdAt: '2024-01-01T00:00:00Z',
      };

      it('fetches user details and updates state on success', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'TransakService:getUserDetails',
            async () => mockUserDetails,
          );
          const result = await rootMessenger.call(
            'RampsController:transakGetUserDetails',
          );
          expect(result).toStrictEqual(mockUserDetails);
          expect(controller.state.nativeProviders.transak.userDetails)
            .toMatchInlineSnapshot(`
            {
              "data": {
                "address": {
                  "addressLine1": "123 Main St",
                  "addressLine2": "",
                  "city": "San Francisco",
                  "country": "United States",
                  "countryCode": "US",
                  "postCode": "94105",
                  "state": "CA",
                },
                "createdAt": "2024-01-01T00:00:00Z",
                "dob": "1990-01-01",
                "email": "john@example.com",
                "firstName": "John",
                "id": "user-1",
                "kyc": {
                  "attempts": [],
                  "highestApprovedKYCType": "L1",
                  "kycMarkedBy": null,
                  "kycResult": null,
                  "rejectionDetails": null,
                  "status": "APPROVED",
                  "type": "L1",
                  "userId": "user-1",
                  "workFlowRunId": "wf-1",
                },
                "lastName": "Doe",
                "mobileNumber": "+1234567890",
                "status": "active",
              },
              "error": null,
              "isLoading": false,
              "selected": null,
            }
          `);
        });
      });

      it('sets error state when fetch fails', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'TransakService:getUserDetails',
            async () => {
              throw new Error('Auth failed');
            },
          );
          await expect(
            rootMessenger.call('RampsController:transakGetUserDetails'),
          ).rejects.toThrow('Auth failed');
          expect(
            controller.state.nativeProviders.transak.userDetails.isLoading,
          ).toBe(false);
          expect(
            controller.state.nativeProviders.transak.userDetails.error,
          ).toBe('Auth failed');
        });
      });

      it('uses fallback error message when error has no message', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'TransakService:getUserDetails',
            async () => {
              // eslint-disable-next-line @typescript-eslint/only-throw-error
              throw null;
            },
          );
          await expect(
            rootMessenger.call('RampsController:transakGetUserDetails'),
          ).rejects.toBeNull();
          expect(
            controller.state.nativeProviders.transak.userDetails.error,
          ).toBe('Unknown error');
        });
      });

      it('sets isAuthenticated to false when a 401 HttpError is thrown', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          rootMessenger.call('RampsController:transakSetAuthenticated', true);
          rootMessenger.registerActionHandler(
            'TransakService:getUserDetails',
            async () => {
              throw Object.assign(new Error('Token expired'), {
                httpStatus: 401,
              });
            },
          );
          await expect(
            rootMessenger.call('RampsController:transakGetUserDetails'),
          ).rejects.toThrow('Token expired');
          expect(controller.state.nativeProviders.transak.isAuthenticated).toBe(
            false,
          );
        });
      });

      it('does not change isAuthenticated for non-401 errors', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          rootMessenger.call('RampsController:transakSetAuthenticated', true);
          rootMessenger.registerActionHandler(
            'TransakService:getUserDetails',
            async () => {
              throw Object.assign(new Error('Server error'), {
                httpStatus: 500,
              });
            },
          );
          await expect(
            rootMessenger.call('RampsController:transakGetUserDetails'),
          ).rejects.toThrow('Server error');
          expect(controller.state.nativeProviders.transak.isAuthenticated).toBe(
            true,
          );
        });
      });
    });

    describe('transakGetBuyQuote', () => {
      const mockBuyQuote: TransakBuyQuote = {
        quoteId: 'quote-1',
        conversionPrice: 50000,
        marketConversionPrice: 50100,
        slippage: 0.5,
        fiatCurrency: 'USD',
        cryptoCurrency: 'BTC',
        paymentMethod: 'credit_debit_card',
        fiatAmount: 100,
        cryptoAmount: 0.002,
        isBuyOrSell: 'BUY',
        network: 'bitcoin',
        feeDecimal: 0.01,
        totalFee: 1,
        feeBreakdown: [],
        nonce: 1,
        cryptoLiquidityProvider: 'provider-1',
        notes: [],
        requestedAssetId: 'BTC',
        requestedChainId: 'bitcoin',
      };

      it('fetches buy quote and updates state on success', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'TransakService:getBuyQuote',
            async () => mockBuyQuote,
          );
          const result = await rootMessenger.call(
            'RampsController:transakGetBuyQuote',
            'USD',
            'BTC',
            'bitcoin',
            'credit_debit_card',
            '100',
          );
          expect(result).toStrictEqual(mockBuyQuote);
          expect(controller.state.nativeProviders.transak.buyQuote)
            .toMatchInlineSnapshot(`
            {
              "data": {
                "conversionPrice": 50000,
                "cryptoAmount": 0.002,
                "cryptoCurrency": "BTC",
                "cryptoLiquidityProvider": "provider-1",
                "feeBreakdown": [],
                "feeDecimal": 0.01,
                "fiatAmount": 100,
                "fiatCurrency": "USD",
                "isBuyOrSell": "BUY",
                "marketConversionPrice": 50100,
                "network": "bitcoin",
                "nonce": 1,
                "notes": [],
                "paymentMethod": "credit_debit_card",
                "quoteId": "quote-1",
                "requestedAssetId": "BTC",
                "requestedChainId": "bitcoin",
                "slippage": 0.5,
                "totalFee": 1,
              },
              "error": null,
              "isLoading": false,
              "selected": null,
            }
          `);
        });
      });

      it('forwards fee-inclusive behavior when requested', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          const getBuyQuote = vi.fn().mockResolvedValue(mockBuyQuote);
          rootMessenger.registerActionHandler(
            'TransakService:getBuyQuote',
            getBuyQuote,
          );

          await controller.transakGetBuyQuote(
            'USD',
            'MUSD',
            'monad',
            'credit_debit_card',
            '15',
            false,
          );

          expect(getBuyQuote).toHaveBeenCalledWith(
            'USD',
            'MUSD',
            'monad',
            'credit_debit_card',
            '15',
            false,
          );
        });
      });

      it('defaults Unified Buy native quotes to fee exclusion', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          const getBuyQuote = vi.fn().mockResolvedValue(mockBuyQuote);
          rootMessenger.registerActionHandler(
            'TransakService:getBuyQuote',
            getBuyQuote,
          );

          await controller.transakGetBuyQuote(
            'USD',
            'BTC',
            'bitcoin',
            'credit_debit_card',
            '100',
          );

          expect(getBuyQuote).toHaveBeenCalledWith(
            'USD',
            'BTC',
            'bitcoin',
            'credit_debit_card',
            '100',
            true,
          );
        });
      });

      it('sets error state when fetch fails', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'TransakService:getBuyQuote',
            async () => {
              throw new Error('Quote failed');
            },
          );
          await expect(
            rootMessenger.call(
              'RampsController:transakGetBuyQuote',
              'USD',
              'BTC',
              'bitcoin',
              'credit_debit_card',
              '100',
            ),
          ).rejects.toThrow('Quote failed');
          expect(
            controller.state.nativeProviders.transak.buyQuote.isLoading,
          ).toBe(false);
          expect(controller.state.nativeProviders.transak.buyQuote.error).toBe(
            'Quote failed',
          );
        });
      });

      it('tags circuit breaker errors with a localized error key', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          const error = new Error(circuitBreakerOpenErrorMessage);
          rootMessenger.registerActionHandler(
            'TransakService:getBuyQuote',
            async () => {
              throw error;
            },
          );
          await expect(
            rootMessenger.call(
              'RampsController:transakGetBuyQuote',
              'USD',
              'BTC',
              'bitcoin',
              'credit_debit_card',
              '100',
            ),
          ).rejects.toMatchObject({
            errorKey: RAMPS_ERROR_CODES.CIRCUIT_BREAKER_OPEN,
            message: circuitBreakerOpenErrorMessage,
          });
          expect(controller.state.nativeProviders.transak.buyQuote.error).toBe(
            circuitBreakerOpenErrorMessage,
          );
          expect(
            controller.state.nativeProviders.transak.buyQuote.errorKey,
          ).toBe(RAMPS_ERROR_CODES.CIRCUIT_BREAKER_OPEN);
          expect(error.message).toBe(circuitBreakerOpenErrorMessage);
          expect((error as Error & { errorKey?: string }).errorKey).toBe(
            RAMPS_ERROR_CODES.CIRCUIT_BREAKER_OPEN,
          );
        });
      });

      it('uses fallback error message when error has no message', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'TransakService:getBuyQuote',
            async () => {
              // eslint-disable-next-line @typescript-eslint/only-throw-error
              throw null;
            },
          );
          await expect(
            rootMessenger.call(
              'RampsController:transakGetBuyQuote',
              'USD',
              'BTC',
              'bitcoin',
              'credit_debit_card',
              '100',
            ),
          ).rejects.toBeNull();
          expect(controller.state.nativeProviders.transak.buyQuote.error).toBe(
            'Unknown error',
          );
        });
      });
    });

    describe('transakGetKycRequirement', () => {
      const mockKycRequirement: TransakKycRequirement = {
        status: 'APPROVED',
        kycType: 'L1',
        isAllowedToPlaceOrder: true,
      };

      it('fetches KYC requirement and updates state on success', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'TransakService:getKycRequirement',
            async () => mockKycRequirement,
          );
          const result = await controller.transakGetKycRequirement('quote-1');
          expect(result).toStrictEqual(mockKycRequirement);
          expect(controller.state.nativeProviders.transak.kycRequirement)
            .toMatchInlineSnapshot(`
            {
              "data": {
                "isAllowedToPlaceOrder": true,
                "kycType": "L1",
                "status": "APPROVED",
              },
              "error": null,
              "isLoading": false,
              "selected": null,
            }
          `);
        });
      });

      it('sets error state when fetch fails', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'TransakService:getKycRequirement',
            async () => {
              throw new Error('KYC failed');
            },
          );
          await expect(
            controller.transakGetKycRequirement('quote-1'),
          ).rejects.toThrow('KYC failed');
          expect(
            controller.state.nativeProviders.transak.kycRequirement.isLoading,
          ).toBe(false);
          expect(
            controller.state.nativeProviders.transak.kycRequirement.error,
          ).toBe('KYC failed');
        });
      });

      it('uses fallback error message when error has no message', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'TransakService:getKycRequirement',
            async () => {
              // eslint-disable-next-line @typescript-eslint/only-throw-error
              throw null;
            },
          );
          await expect(
            controller.transakGetKycRequirement('quote-1'),
          ).rejects.toBeNull();
          expect(
            controller.state.nativeProviders.transak.kycRequirement.error,
          ).toBe('Unknown error');
        });
      });

      it('sets isAuthenticated to false when a 401 HttpError is thrown', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          rootMessenger.call('RampsController:transakSetAuthenticated', true);
          rootMessenger.registerActionHandler(
            'TransakService:getKycRequirement',
            async () => {
              throw Object.assign(new Error('Token expired'), {
                httpStatus: 401,
              });
            },
          );
          await expect(
            controller.transakGetKycRequirement('quote-1'),
          ).rejects.toThrow('Token expired');
          expect(controller.state.nativeProviders.transak.isAuthenticated).toBe(
            false,
          );
        });
      });
    });

    describe('transakGetAdditionalRequirements', () => {
      it('calls messenger with quoteId and returns result', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          const mockResult: TransakAdditionalRequirementsResponse = {
            formsRequired: [],
          };
          rootMessenger.registerActionHandler(
            'TransakService:getAdditionalRequirements',
            async () => mockResult,
          );
          const result =
            await controller.transakGetAdditionalRequirements('quote-1');
          expect(result).toStrictEqual(mockResult);
        });
      });

      it('tags circuit breaker errors with a localized error key', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'TransakService:getAdditionalRequirements',
            async () => {
              throw new BrokenCircuitError();
            },
          );

          await expect(
            controller.transakGetAdditionalRequirements('quote-1'),
          ).rejects.toMatchObject({
            errorKey: RAMPS_ERROR_CODES.CIRCUIT_BREAKER_OPEN,
            message: circuitBreakerOpenErrorMessage,
          });
        });
      });

      it('sets isAuthenticated to false when a 401 HttpError is thrown', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          rootMessenger.call('RampsController:transakSetAuthenticated', true);
          rootMessenger.registerActionHandler(
            'TransakService:getAdditionalRequirements',
            async () => {
              throw Object.assign(new Error('Token expired'), {
                httpStatus: 401,
              });
            },
          );
          await expect(
            controller.transakGetAdditionalRequirements('quote-1'),
          ).rejects.toThrow('Token expired');
          expect(controller.state.nativeProviders.transak.isAuthenticated).toBe(
            false,
          );
        });
      });
    });

    describe('transakCreateOrder', () => {
      it('calls messenger with correct arguments and returns result', async () => {
        await withController(async ({ rootMessenger }) => {
          const mockOrder = createMockDepositOrder();
          const handler = vi.fn().mockResolvedValue(mockOrder);
          rootMessenger.registerActionHandler(
            'TransakService:createOrder',
            handler,
          );
          const result = await rootMessenger.call(
            'RampsController:transakCreateOrder',
            'quote-1',
            '0x123',
            '/payments/debit-credit-card',
          );
          expect(handler).toHaveBeenCalledWith(
            'quote-1',
            '0x123',
            '/payments/debit-credit-card',
          );
          expect(result).toStrictEqual(mockOrder);
        });
      });

      it('tags circuit breaker errors with a localized error key', async () => {
        await withController(async ({ rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'TransakService:createOrder',
            async () => {
              throw new BrokenCircuitError();
            },
          );

          await expect(
            rootMessenger.call(
              'RampsController:transakCreateOrder',
              'quote-1',
              '0x123',
              'card',
            ),
          ).rejects.toMatchObject({
            errorKey: RAMPS_ERROR_CODES.CIRCUIT_BREAKER_OPEN,
            message: circuitBreakerOpenErrorMessage,
          });
        });
      });

      it('sets isAuthenticated to false when a 401 HttpError is thrown', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          rootMessenger.call('RampsController:transakSetAuthenticated', true);
          rootMessenger.registerActionHandler(
            'TransakService:createOrder',
            async () => {
              throw Object.assign(new Error('Token expired'), {
                httpStatus: 401,
              });
            },
          );
          await expect(
            rootMessenger.call(
              'RampsController:transakCreateOrder',
              'quote-1',
              '0x123',
              'card',
            ),
          ).rejects.toThrow('Token expired');
          expect(controller.state.nativeProviders.transak.isAuthenticated).toBe(
            false,
          );
        });
      });
    });

    describe('transakGetOrder', () => {
      it('calls messenger with orderId and wallet', async () => {
        await withController(async ({ rootMessenger }) => {
          const mockOrder = createMockDepositOrder();
          rootMessenger.registerActionHandler(
            'TransakService:getOrder',
            async () => mockOrder,
          );
          const result = await rootMessenger.call(
            'RampsController:transakGetOrder',
            'order-1',
            '0x123',
          );
          expect(result).toStrictEqual(mockOrder);
        });
      });

      it('passes optional paymentDetails to messenger', async () => {
        await withController(async ({ rootMessenger }) => {
          const mockOrder = createMockDepositOrder();
          const paymentDetails: TransakOrderPaymentMethod[] = [
            {
              fiatCurrency: 'USD',
              paymentMethod: 'credit_debit_card',
              fields: [],
            },
          ];
          const handler = vi.fn().mockResolvedValue(mockOrder);
          rootMessenger.registerActionHandler(
            'TransakService:getOrder',
            handler,
          );
          await rootMessenger.call(
            'RampsController:transakGetOrder',
            'order-1',
            '0x123',
            paymentDetails,
          );
          expect(handler).toHaveBeenCalledWith(
            'order-1',
            '0x123',
            paymentDetails,
          );
        });
      });

      it('tags circuit breaker errors with a localized error key', async () => {
        await withController(async ({ rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'TransakService:getOrder',
            async () => {
              throw new BrokenCircuitError();
            },
          );

          await expect(
            rootMessenger.call(
              'RampsController:transakGetOrder',
              'order-1',
              '0x123',
            ),
          ).rejects.toMatchObject({
            errorKey: RAMPS_ERROR_CODES.CIRCUIT_BREAKER_OPEN,
            message: circuitBreakerOpenErrorMessage,
          });
        });
      });
    });

    describe('transakGetUserLimits', () => {
      it('calls messenger with correct arguments and returns result', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          const mockLimits: TransakUserLimits = {
            limits: { '1': 500, '30': 5000, '365': 50000 },
            spent: { '1': 0, '30': 0, '365': 0 },
            remaining: { '1': 500, '30': 5000, '365': 50000 },
            exceeded: { '1': false, '30': false, '365': false },
            shortage: {},
          };
          rootMessenger.registerActionHandler(
            'TransakService:getUserLimits',
            async () => mockLimits,
          );
          const result = await controller.transakGetUserLimits(
            'USD',
            'credit_debit_card',
            'L1',
          );
          expect(result).toStrictEqual(mockLimits);
        });
      });

      it('sets isAuthenticated to false when a 401 HttpError is thrown', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          rootMessenger.call('RampsController:transakSetAuthenticated', true);
          rootMessenger.registerActionHandler(
            'TransakService:getUserLimits',
            async () => {
              throw Object.assign(new Error('Token expired'), {
                httpStatus: 401,
              });
            },
          );
          await expect(
            controller.transakGetUserLimits('USD', 'card', 'L1'),
          ).rejects.toThrow('Token expired');
          expect(controller.state.nativeProviders.transak.isAuthenticated).toBe(
            false,
          );
        });
      });
    });

    describe('transakRequestOtt', () => {
      it('calls messenger and returns result', async () => {
        await withController(async ({ rootMessenger }) => {
          const mockResult: TransakOttResponse = { ott: 'ott-token-123' };
          rootMessenger.registerActionHandler(
            'TransakService:requestOtt',
            async () => mockResult,
          );
          const result = await rootMessenger.call(
            'RampsController:transakRequestOtt',
          );
          expect(result).toStrictEqual(mockResult);
        });
      });

      it('tags circuit breaker errors with a localized error key', async () => {
        await withController(async ({ rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'TransakService:requestOtt',
            async () => {
              throw new BrokenCircuitError();
            },
          );

          await expect(
            rootMessenger.call('RampsController:transakRequestOtt'),
          ).rejects.toMatchObject({
            errorKey: RAMPS_ERROR_CODES.CIRCUIT_BREAKER_OPEN,
            message: circuitBreakerOpenErrorMessage,
          });
        });
      });

      it('sets isAuthenticated to false when a 401 HttpError is thrown', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          rootMessenger.call('RampsController:transakSetAuthenticated', true);
          rootMessenger.registerActionHandler(
            'TransakService:requestOtt',
            async () => {
              throw Object.assign(new Error('Token expired'), {
                httpStatus: 401,
              });
            },
          );
          await expect(
            rootMessenger.call('RampsController:transakRequestOtt'),
          ).rejects.toThrow('Token expired');
          expect(controller.state.nativeProviders.transak.isAuthenticated).toBe(
            false,
          );
        });
      });
    });

    describe('transakGeneratePaymentWidgetUrl', () => {
      const mockQuote: TransakBuyQuote = {
        quoteId: 'quote-1',
        conversionPrice: 50000,
        marketConversionPrice: 50100,
        slippage: 0.5,
        fiatCurrency: 'USD',
        cryptoCurrency: 'BTC',
        paymentMethod: 'credit_debit_card',
        fiatAmount: 100,
        cryptoAmount: 0.002,
        isBuyOrSell: 'BUY',
        network: 'bitcoin',
        feeDecimal: 0.01,
        totalFee: 1,
        feeBreakdown: [],
        nonce: 1,
        cryptoLiquidityProvider: 'provider-1',
        notes: [],
        requestedAssetId: 'BTC',
        requestedChainId: 'bitcoin',
      };

      it('calls messenger with correct arguments and returns URL', async () => {
        await withController(async ({ rootMessenger }) => {
          rootMessenger.registerActionHandler(
            'TransakService:generatePaymentWidgetUrl',
            () => 'https://widget.transak.com?param=value',
          );
          const result = rootMessenger.call(
            'RampsController:transakGeneratePaymentWidgetUrl',
            'ott-token',
            mockQuote,
            '0x123',
          );
          expect(result).toBe('https://widget.transak.com?param=value');
        });
      });

      it('passes optional extraParams to messenger', async () => {
        await withController(async ({ rootMessenger }) => {
          const handler = vi.fn().mockReturnValue('https://widget.transak.com');
          rootMessenger.registerActionHandler(
            'TransakService:generatePaymentWidgetUrl',
            handler,
          );
          const extraParams = { themeColor: 'blue' };
          rootMessenger.call(
            'RampsController:transakGeneratePaymentWidgetUrl',
            'ott-token',
            mockQuote,
            '0x123',
            extraParams,
          );
          expect(handler).toHaveBeenCalledWith(
            'ott-token',
            mockQuote,
            '0x123',
            extraParams,
          );
        });
      });
    });

    describe('transakCreateWidgetUrl', () => {
      const mockQuote: TransakBuyQuote = {
        quoteId: 'quote-1',
        conversionPrice: 50000,
        marketConversionPrice: 50100,
        slippage: 0.5,
        fiatCurrency: 'USD',
        cryptoCurrency: 'BTC',
        paymentMethod: 'credit_debit_card',
        fiatAmount: 100,
        cryptoAmount: 0.002,
        isBuyOrSell: 'BUY',
        network: 'bitcoin',
        feeDecimal: 0.01,
        totalFee: 1,
        feeBreakdown: [],
        nonce: 1,
        cryptoLiquidityProvider: 'provider-1',
        notes: [],
        requestedAssetId: 'BTC',
        requestedChainId: 'bitcoin',
      };

      it('calls messenger with correct arguments and returns the widget URL', async () => {
        await withController(async ({ rootMessenger }) => {
          const handler = vi
            .fn()
            .mockResolvedValue('https://global.transak.com?sessionId=sess-1');
          rootMessenger.registerActionHandler(
            'TransakService:createWidgetUrl',
            handler,
          );
          const extraParams = { themeColor: '037dd6' };
          const result = await rootMessenger.call(
            'RampsController:transakCreateWidgetUrl',
            mockQuote,
            '0x123',
            extraParams,
          );
          expect(result).toBe('https://global.transak.com?sessionId=sess-1');
          expect(handler).toHaveBeenCalledWith(mockQuote, '0x123', extraParams);
        });
      });

      it('sets isAuthenticated to false when a 401 HttpError is thrown', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          rootMessenger.call('RampsController:transakSetAuthenticated', true);
          rootMessenger.registerActionHandler(
            'TransakService:createWidgetUrl',
            async () => {
              throw Object.assign(new Error('Token expired'), {
                httpStatus: 401,
              });
            },
          );
          await expect(
            rootMessenger.call(
              'RampsController:transakCreateWidgetUrl',
              mockQuote,
              '0x123',
            ),
          ).rejects.toThrow('Token expired');
          expect(controller.state.nativeProviders.transak.isAuthenticated).toBe(
            false,
          );
        });
      });
    });

    describe('transakSubmitPurposeOfUsageForm', () => {
      it('calls messenger with purpose array', async () => {
        await withController(async ({ rootMessenger }) => {
          const handler = vi.fn().mockResolvedValue(undefined);
          rootMessenger.registerActionHandler(
            'TransakService:submitPurposeOfUsageForm',
            handler,
          );
          await rootMessenger.call(
            'RampsController:transakSubmitPurposeOfUsageForm',
            ['investment', 'trading'],
          );
          expect(handler).toHaveBeenCalledWith(['investment', 'trading']);
        });
      });

      it('sets isAuthenticated to false when a 401 HttpError is thrown', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          rootMessenger.call('RampsController:transakSetAuthenticated', true);
          rootMessenger.registerActionHandler(
            'TransakService:submitPurposeOfUsageForm',
            async () => {
              throw Object.assign(new Error('Token expired'), {
                httpStatus: 401,
              });
            },
          );
          await expect(
            rootMessenger.call(
              'RampsController:transakSubmitPurposeOfUsageForm',
              ['investment'],
            ),
          ).rejects.toThrow('Token expired');
          expect(controller.state.nativeProviders.transak.isAuthenticated).toBe(
            false,
          );
        });
      });
    });

    describe('transakPatchUser', () => {
      it('calls messenger with user data and returns result', async () => {
        await withController(async ({ rootMessenger }) => {
          const data: PatchUserRequestBody = {
            personalDetails: { firstName: 'Jane', lastName: 'Doe' },
          };
          const handler = vi.fn().mockResolvedValue({ success: true });
          rootMessenger.registerActionHandler(
            'TransakService:patchUser',
            handler,
          );
          const result = await rootMessenger.call(
            'RampsController:transakPatchUser',
            data,
          );
          expect(handler).toHaveBeenCalledWith(data);
          expect(result).toStrictEqual({ success: true });
        });
      });

      it('sets isAuthenticated to false when a 401 HttpError is thrown', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          rootMessenger.call('RampsController:transakSetAuthenticated', true);
          rootMessenger.registerActionHandler(
            'TransakService:patchUser',
            async () => {
              throw Object.assign(new Error('Token expired'), {
                httpStatus: 401,
              });
            },
          );
          await expect(
            rootMessenger.call('RampsController:transakPatchUser', {
              personalDetails: { firstName: 'Jane' },
            }),
          ).rejects.toThrow('Token expired');
          expect(controller.state.nativeProviders.transak.isAuthenticated).toBe(
            false,
          );
        });
      });
    });

    describe('transakSubmitSsnDetails', () => {
      it('calls messenger with ssn and quoteId', async () => {
        await withController(async ({ rootMessenger }) => {
          const handler = vi.fn().mockResolvedValue({ success: true });
          rootMessenger.registerActionHandler(
            'TransakService:submitSsnDetails',
            handler,
          );
          const result = await rootMessenger.call(
            'RampsController:transakSubmitSsnDetails',
            '123-45-6789',
            'quote-1',
          );
          expect(handler).toHaveBeenCalledWith('123-45-6789', 'quote-1');
          expect(result).toStrictEqual({ success: true });
        });
      });

      it('sets isAuthenticated to false when a 401 HttpError is thrown', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          rootMessenger.call('RampsController:transakSetAuthenticated', true);
          rootMessenger.registerActionHandler(
            'TransakService:submitSsnDetails',
            async () => {
              throw Object.assign(new Error('Token expired'), {
                httpStatus: 401,
              });
            },
          );
          await expect(
            rootMessenger.call(
              'RampsController:transakSubmitSsnDetails',
              '123-45-6789',
              'quote-1',
            ),
          ).rejects.toThrow('Token expired');
          expect(controller.state.nativeProviders.transak.isAuthenticated).toBe(
            false,
          );
        });
      });
    });

    describe('transakConfirmPayment', () => {
      it('calls messenger with orderId and paymentMethodId', async () => {
        await withController(async ({ rootMessenger }) => {
          const handler = vi.fn().mockResolvedValue({ success: true });
          rootMessenger.registerActionHandler(
            'TransakService:confirmPayment',
            handler,
          );
          const result = await rootMessenger.call(
            'RampsController:transakConfirmPayment',
            'order-1',
            '/payments/debit-credit-card',
          );
          expect(handler).toHaveBeenCalledWith(
            'order-1',
            '/payments/debit-credit-card',
          );
          expect(result).toStrictEqual({ success: true });
        });
      });

      it('sets isAuthenticated to false when a 401 HttpError is thrown', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          rootMessenger.call('RampsController:transakSetAuthenticated', true);
          rootMessenger.registerActionHandler(
            'TransakService:confirmPayment',
            async () => {
              throw Object.assign(new Error('Token expired'), {
                httpStatus: 401,
              });
            },
          );
          await expect(
            rootMessenger.call(
              'RampsController:transakConfirmPayment',
              'order-1',
              'card',
            ),
          ).rejects.toThrow('Token expired');
          expect(controller.state.nativeProviders.transak.isAuthenticated).toBe(
            false,
          );
        });
      });
    });

    describe('transakGetTranslation', () => {
      it('calls messenger with translation request and returns result', async () => {
        await withController(async ({ rootMessenger }) => {
          const mockTranslation: TransakQuoteTranslation = {
            region: 'US',
            paymentMethod: 'credit_debit_card',
            cryptoCurrency: 'BTC',
            network: 'bitcoin',
            fiatCurrency: 'USD',
          };
          const request: TransakTranslationRequest = {
            cryptoCurrencyId: 'BTC',
            chainId: 'bitcoin',
            fiatCurrencyId: 'USD',
            paymentMethod: 'credit_debit_card',
          };
          rootMessenger.registerActionHandler(
            'TransakService:getTranslation',
            async () => mockTranslation,
          );
          const result = await rootMessenger.call(
            'RampsController:transakGetTranslation',
            request,
          );
          expect(result).toStrictEqual(mockTranslation);
        });
      });

      it('tags circuit breaker errors with a localized error key', async () => {
        await withController(async ({ rootMessenger }) => {
          const request: TransakTranslationRequest = {
            cryptoCurrencyId: 'BTC',
            chainId: 'bitcoin',
            fiatCurrencyId: 'USD',
            paymentMethod: 'credit_debit_card',
          };
          rootMessenger.registerActionHandler(
            'TransakService:getTranslation',
            async () => {
              throw new BrokenCircuitError();
            },
          );

          await expect(
            rootMessenger.call(
              'RampsController:transakGetTranslation',
              request,
            ),
          ).rejects.toMatchObject({
            errorKey: RAMPS_ERROR_CODES.CIRCUIT_BREAKER_OPEN,
            message: circuitBreakerOpenErrorMessage,
          });
        });
      });
    });

    describe('transakGetIdProofStatus', () => {
      it('calls messenger with workFlowRunId and returns result', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          const mockStatus: TransakIdProofStatus = {
            status: 'SUBMITTED',
            kycType: 'L1',
            randomLogIdentifier: 'log-123',
          };
          rootMessenger.registerActionHandler(
            'TransakService:getIdProofStatus',
            async () => mockStatus,
          );
          const result = await controller.transakGetIdProofStatus('wf-run-1');
          expect(result).toStrictEqual(mockStatus);
        });
      });

      it('sets isAuthenticated to false when a 401 HttpError is thrown', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          rootMessenger.call('RampsController:transakSetAuthenticated', true);
          rootMessenger.registerActionHandler(
            'TransakService:getIdProofStatus',
            async () => {
              throw Object.assign(new Error('Token expired'), {
                httpStatus: 401,
              });
            },
          );
          await expect(
            controller.transakGetIdProofStatus('wf-run-1'),
          ).rejects.toThrow('Token expired');
          expect(controller.state.nativeProviders.transak.isAuthenticated).toBe(
            false,
          );
        });
      });
    });

    describe('transakCancelOrder', () => {
      it('calls messenger with depositOrderId', async () => {
        await withController(async ({ rootMessenger }) => {
          const handler = vi.fn().mockResolvedValue(undefined);
          rootMessenger.registerActionHandler(
            'TransakService:cancelOrder',
            handler,
          );
          await rootMessenger.call(
            'RampsController:transakCancelOrder',
            '/providers/transak-native/orders/order-1',
          );
          expect(handler).toHaveBeenCalledWith(
            '/providers/transak-native/orders/order-1',
          );
        });
      });

      it('sets isAuthenticated to false when a 401 HttpError is thrown', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          rootMessenger.call('RampsController:transakSetAuthenticated', true);
          rootMessenger.registerActionHandler(
            'TransakService:cancelOrder',
            async () => {
              throw Object.assign(new Error('Token expired'), {
                httpStatus: 401,
              });
            },
          );
          await expect(
            rootMessenger.call('RampsController:transakCancelOrder', 'order-1'),
          ).rejects.toThrow('Token expired');
          expect(controller.state.nativeProviders.transak.isAuthenticated).toBe(
            false,
          );
        });
      });
    });

    describe('transakCancelAllActiveOrders', () => {
      it('calls messenger and returns collected errors', async () => {
        await withController(async ({ rootMessenger }) => {
          const handler = vi.fn().mockResolvedValue([]);
          rootMessenger.registerActionHandler(
            'TransakService:cancelAllActiveOrders',
            handler,
          );
          const errors = await rootMessenger.call(
            'RampsController:transakCancelAllActiveOrders',
          );
          expect(handler).toHaveBeenCalled();
          expect(errors).toStrictEqual([]);
        });
      });

      it('sets isAuthenticated to false when a 401 HttpError is thrown', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          rootMessenger.call('RampsController:transakSetAuthenticated', true);
          rootMessenger.registerActionHandler(
            'TransakService:cancelAllActiveOrders',
            async () => {
              throw Object.assign(new Error('Token expired'), {
                httpStatus: 401,
              });
            },
          );
          await expect(
            rootMessenger.call('RampsController:transakCancelAllActiveOrders'),
          ).rejects.toThrow('Token expired');
          expect(controller.state.nativeProviders.transak.isAuthenticated).toBe(
            false,
          );
        });
      });
    });

    describe('transakGetActiveOrders', () => {
      it('calls messenger and returns orders', async () => {
        await withController(async ({ rootMessenger }) => {
          const mockOrders: TransakOrder[] = [
            {
              orderId: 'order-1',
              partnerUserId: 'user-1',
              status: 'PROCESSING',
              isBuyOrSell: 'BUY',
              fiatCurrency: 'USD',
              cryptoCurrency: 'BTC',
              network: 'bitcoin',
              walletAddress: '0x123',
              quoteId: 'quote-1',
              fiatAmount: 100,
              fiatAmountInUsd: 100,
              amountPaid: 100,
              cryptoAmount: 0.002,
              conversionPrice: 50000,
              totalFeeInFiat: 1,
              paymentDetails: [],
              txHash: '',
              transationLink: null,
              createdAt: '2024-01-01T00:00:00Z',
              updatedAt: '2024-01-01T00:01:00Z',
              completedAt: '',
            },
          ];
          rootMessenger.registerActionHandler(
            'TransakService:getActiveOrders',
            async () => mockOrders,
          );
          const result = await rootMessenger.call(
            'RampsController:transakGetActiveOrders',
          );
          expect(result).toStrictEqual(mockOrders);
        });
      });

      it('sets isAuthenticated to false when a 401 HttpError is thrown', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          rootMessenger.call('RampsController:transakSetAuthenticated', true);
          rootMessenger.registerActionHandler(
            'TransakService:getActiveOrders',
            async () => {
              throw Object.assign(new Error('Token expired'), {
                httpStatus: 401,
              });
            },
          );
          await expect(
            rootMessenger.call('RampsController:transakGetActiveOrders'),
          ).rejects.toThrow('Token expired');
          expect(controller.state.nativeProviders.transak.isAuthenticated).toBe(
            false,
          );
        });
      });
    });
  });

  describe('network access gate', () => {
    type GatedCase = {
      name: string;
      invoke: (payload: {
        controller: RampsController;
        rootMessenger: RootMessenger;
      }) => unknown;
    };

    const gatedCases: GatedCase[] = [
      {
        name: 'executeRequest',
        invoke: ({ controller }) =>
          controller.executeRequest('direct-key', async () => 'data'),
      },
      {
        name: 'init',
        invoke: ({ rootMessenger }) =>
          rootMessenger.call('RampsController:init'),
      },
      {
        name: 'getCountries',
        invoke: ({ rootMessenger }) =>
          rootMessenger.call('RampsController:getCountries'),
      },
      {
        name: 'getTokens',
        invoke: ({ rootMessenger }) =>
          rootMessenger.call('RampsController:getTokens'),
      },
      {
        name: 'getProviders',
        invoke: ({ rootMessenger }) =>
          rootMessenger.call('RampsController:getProviders'),
      },
      {
        name: 'getPaymentMethods',
        invoke: ({ rootMessenger }) =>
          rootMessenger.call('RampsController:getPaymentMethods'),
      },
      {
        name: 'getPaymentMethodsForContext',
        invoke: ({ rootMessenger }) =>
          rootMessenger.call('RampsController:getPaymentMethodsForContext', {
            assetId: 'eip155:1/slip44:60',
          }),
      },
      {
        name: 'getQuotes',
        invoke: ({ rootMessenger }) =>
          rootMessenger.call('RampsController:getQuotes', {
            amount: 1,
            walletAddress: '0xabc',
          }),
      },
      {
        name: 'getQuoteWithFees',
        invoke: ({ rootMessenger }) =>
          rootMessenger.call('RampsController:getQuoteWithFees', {
            amount: 1,
            assetId: 'eip155:1/slip44:60',
            walletAddress: '0xabc',
          }),
      },
      {
        name: 'syncOrdersWithUserStorage',
        invoke: ({ rootMessenger }) =>
          rootMessenger.call('RampsController:syncOrdersWithUserStorage'),
      },
      {
        name: 'createAutoramp',
        invoke: ({ rootMessenger }) =>
          rootMessenger.call(
            'RampsController:createAutoramp',
            buildBrazilMusdAutorampRequest('0xabc'),
          ),
      },
      {
        name: 'resolveAutorampCustomerId',
        invoke: ({ controller }) => controller.resolveAutorampCustomerId(),
      },
      {
        name: 'registerMoneyAccountWallet',
        invoke: ({ rootMessenger }) =>
          rootMessenger.call('RampsController:registerMoneyAccountWallet', {
            address: '0xabc',
          }),
      },
      {
        name: 'hydrateVbaOnboarding',
        invoke: ({ rootMessenger }) =>
          rootMessenger.call('RampsController:hydrateVbaOnboarding', {
            walletAddress: '0xabc',
          }),
      },
      {
        name: 'refreshAutoramp',
        invoke: ({ rootMessenger }) =>
          rootMessenger.call('RampsController:refreshAutoramp', 'autoramp-1'),
      },
      {
        name: 'refreshAutoramps',
        invoke: ({ rootMessenger }) =>
          rootMessenger.call('RampsController:refreshAutoramps'),
      },
      {
        name: 'refreshAutorampTransactions',
        invoke: ({ rootMessenger }) =>
          rootMessenger.call(
            'RampsController:refreshAutorampTransactions',
            'autoramp-1',
          ),
      },
      {
        name: 'refreshCustomerAbilities',
        invoke: ({ rootMessenger }) =>
          rootMessenger.call('RampsController:refreshCustomerAbilities'),
      },
      {
        name: 'refreshWithdrawalState',
        invoke: ({ rootMessenger }) =>
          rootMessenger.call('RampsController:refreshWithdrawalState'),
      },
      {
        name: 'loadWithdrawalState',
        invoke: ({ rootMessenger }) =>
          rootMessenger.call('RampsController:loadWithdrawalState', {
            payoutCurrencies: ['USD'],
          }),
      },
      {
        name: 'addUsBankWithdrawalAccount',
        invoke: ({ rootMessenger }) =>
          rootMessenger.call('RampsController:addUsBankWithdrawalAccount', {
            holder: { type: 'Business', name: 'Acme Inc' },
            bankName: 'Test Bank',
            routingNumber: '111000025',
            accountNumber: '0001112223',
            address: {
              street: '1 Main Street',
              city: 'New York',
              state: 'NY',
              postalCode: '10001',
            },
            isThirdParty: false,
          }),
      },
      {
        name: 'addPixWithdrawalAccount',
        invoke: ({ rootMessenger }) =>
          rootMessenger.call('RampsController:addPixWithdrawalAccount', {
            holder: { type: 'Business', name: 'Acme Ltda' },
            pixKeyType: 'EMAIL',
            pixKey: 'someone@example.com',
          }),
      },
      {
        name: 'getBuyWidgetData',
        invoke: ({ rootMessenger }) =>
          rootMessenger.call('RampsController:getBuyWidgetData', {
            quote: {},
          } as Quote),
      },
      {
        name: 'getFallbackBuyWidgetData',
        invoke: ({ rootMessenger }) =>
          rootMessenger.call('RampsController:getFallbackBuyWidgetData', {
            url: 'https://example.com/fallback',
            browser: 'IN_APP_OS_BROWSER' as const,
          }),
      },
      {
        name: 'getOrder',
        invoke: ({ rootMessenger }) =>
          rootMessenger.call(
            'RampsController:getOrder',
            'transak',
            'abc-123',
            '0xabc',
          ),
      },
      {
        name: 'getOrderFromCallback',
        invoke: ({ rootMessenger }) =>
          rootMessenger.call(
            'RampsController:getOrderFromCallback',
            'transak',
            'https://example.com/callback',
            '0xabc',
          ),
      },
      {
        name: 'transakSendUserOtp',
        invoke: ({ rootMessenger }) =>
          rootMessenger.call(
            'RampsController:transakSendUserOtp',
            'user@example.com',
          ),
      },
      {
        name: 'transakVerifyUserOtp',
        invoke: ({ rootMessenger }) =>
          rootMessenger.call(
            'RampsController:transakVerifyUserOtp',
            'user@example.com',
            '123456',
            'state-token',
          ),
      },
      {
        name: 'transakGetUserDetails',
        invoke: ({ rootMessenger }) =>
          rootMessenger.call('RampsController:transakGetUserDetails'),
      },
      {
        name: 'transakGetBuyQuote',
        invoke: ({ rootMessenger }) =>
          rootMessenger.call(
            'RampsController:transakGetBuyQuote',
            'USD',
            'BTC',
            'bitcoin',
            'credit_debit_card',
            '100',
          ),
      },
      {
        name: 'transakGetKycRequirement',
        invoke: ({ rootMessenger }) =>
          rootMessenger.call(
            'RampsController:transakGetKycRequirement',
            'quote-1',
          ),
      },
      {
        name: 'transakGetAdditionalRequirements',
        invoke: ({ rootMessenger }) =>
          rootMessenger.call(
            'RampsController:transakGetAdditionalRequirements',
            'quote-1',
          ),
      },
      {
        name: 'transakCreateOrder',
        invoke: ({ rootMessenger }) =>
          rootMessenger.call(
            'RampsController:transakCreateOrder',
            'quote-1',
            '0xabc',
            'credit_debit_card',
          ),
      },
      {
        name: 'transakGetOrder',
        invoke: ({ rootMessenger }) =>
          rootMessenger.call(
            'RampsController:transakGetOrder',
            'order-1',
            '0xabc',
          ),
      },
      {
        name: 'transakGetUserLimits',
        invoke: ({ rootMessenger }) =>
          rootMessenger.call(
            'RampsController:transakGetUserLimits',
            'USD',
            'credit_debit_card',
            'L1',
          ),
      },
      {
        name: 'transakRequestOtt',
        invoke: ({ rootMessenger }) =>
          rootMessenger.call('RampsController:transakRequestOtt'),
      },
      {
        name: 'transakCreateWidgetUrl',
        invoke: ({ rootMessenger }) =>
          rootMessenger.call(
            'RampsController:transakCreateWidgetUrl',
            {} as TransakBuyQuote,
            '0xabc',
          ),
      },
      {
        name: 'transakSubmitPurposeOfUsageForm',
        invoke: ({ rootMessenger }) =>
          rootMessenger.call(
            'RampsController:transakSubmitPurposeOfUsageForm',
            ['investment'],
          ),
      },
      {
        name: 'transakPatchUser',
        invoke: ({ rootMessenger }) =>
          rootMessenger.call('RampsController:transakPatchUser', {
            personalDetails: { firstName: 'Jane', lastName: 'Doe' },
          }),
      },
      {
        name: 'transakSubmitSsnDetails',
        invoke: ({ rootMessenger }) =>
          rootMessenger.call(
            'RampsController:transakSubmitSsnDetails',
            '123-45-6789',
            'quote-1',
          ),
      },
      {
        name: 'transakConfirmPayment',
        invoke: ({ rootMessenger }) =>
          rootMessenger.call(
            'RampsController:transakConfirmPayment',
            'order-1',
            'credit_debit_card',
          ),
      },
      {
        name: 'transakGetTranslation',
        invoke: ({ rootMessenger }) =>
          rootMessenger.call('RampsController:transakGetTranslation', {}),
      },
      {
        name: 'transakGetIdProofStatus',
        invoke: ({ rootMessenger }) =>
          rootMessenger.call(
            'RampsController:transakGetIdProofStatus',
            'workflow-run-1',
          ),
      },
      {
        name: 'transakCancelOrder',
        invoke: ({ rootMessenger }) =>
          rootMessenger.call('RampsController:transakCancelOrder', 'order-1'),
      },
      {
        name: 'transakCancelAllActiveOrders',
        invoke: ({ rootMessenger }) =>
          rootMessenger.call('RampsController:transakCancelAllActiveOrders'),
      },
      {
        name: 'transakGetActiveOrders',
        invoke: ({ rootMessenger }) =>
          rootMessenger.call('RampsController:transakGetActiveOrders'),
      },
      {
        name: 'transakSubmitMicaConsent',
        invoke: ({ rootMessenger }) =>
          rootMessenger.call(
            'RampsController:transakSubmitMicaConsent',
            '2025-01-15T10:30:00.000Z',
          ),
      },
      {
        name: 'transakSubmitSourceOfIncome',
        invoke: ({ rootMessenger }) =>
          rootMessenger.call(
            'RampsController:transakSubmitSourceOfIncome',
            '5000',
            'salary',
          ),
      },
      {
        name: 'transakSubmitAdditionalDetailsNationality',
        invoke: ({ rootMessenger }) =>
          rootMessenger.call(
            'RampsController:transakSubmitAdditionalDetailsNationality',
            'employed',
            'DE',
          ),
      },
    ];

    /**
     * Methods that keep their local behavior when the gate denies network
     * access: they apply the change and skip only the remote call.
     */
    const localCleanupMethodNames = [
      'addOrder',
      'addPrecreatedOrder',
      'removeOrder',
      'transakLogout',
    ];

    const gatedMethodNames = [
      ...gatedCases.map(({ name }) => name),
      ...localCleanupMethodNames,
    ];

    const ungatedMethodNames = [
      'abortRequest',
      'getRequestState',
      'setUserRegion',
      'setSelectedProvider',
      'setSelectedProviderForAsset',
      'selectProviderForAsset',
      'setSelectedToken',
      'getCanonicalAssetId',
      'setSelectedPaymentMethod',
      'addAutoramp',
      'removeAutoramp',
      'markAutorampAsNotified',
      'applyAutorampStatusFromPush',
      'startOrderPolling',
      'stopOrderPolling',
      'destroy',
      'transakSetApiKey',
      'transakSetAccessToken',
      'transakClearAccessToken',
      'transakSetAuthenticated',
      'transakResetState',
      'transakGeneratePaymentWidgetUrl',
      'setIsOrderSyncingInProgress',
      'setIsApplyingOrderSyncChanges',
      'getPendingRemoteDeletes',
      'acknowledgePendingRemoteDeletes',
      'clearPendingResourceCountForTest',
    ];

    for (const testCase of gatedCases) {
      it(`rejects ${testCase.name} without a request when the check returns false`, async () => {
        await withController(
          { options: { isNetworkAccessAllowed: () => false } },
          async ({ controller, messenger, rootMessenger }) => {
            const callSpy = vi.spyOn(messenger, 'call');
            const stateBefore = structuredClone(controller.state);

            let thrown: unknown;
            try {
              await testCase.invoke({ controller, rootMessenger });
            } catch (error) {
              thrown = error;
            }

            expect(thrown).toMatchObject({
              errorKey: RAMPS_ERROR_CODES.NETWORK_ACCESS_DENIED,
            });
            expect(callSpy).not.toHaveBeenCalled();
            expect(controller.state).toStrictEqual(stateBefore);
          },
        );
      });
    }

    it('re-reads the check on every call', async () => {
      let allowed = false;

      await withController(
        { options: { isNetworkAccessAllowed: () => allowed } },
        async ({ controller, rootMessenger }) => {
          const getCountriesHandler = vi.fn(async () => []);
          rootMessenger.registerActionHandler(
            'RampsService:getCountries',
            getCountriesHandler,
          );

          await expect(
            rootMessenger.call('RampsController:getCountries'),
          ).rejects.toMatchObject({
            errorKey: RAMPS_ERROR_CODES.NETWORK_ACCESS_DENIED,
          });
          expect(getCountriesHandler).not.toHaveBeenCalled();
          expect(controller.state.countries.data).toStrictEqual([]);

          allowed = true;

          const countries = await rootMessenger.call(
            'RampsController:getCountries',
          );
          expect(countries).toStrictEqual([]);
          expect(getCountriesHandler).toHaveBeenCalledTimes(1);
          expect(controller.state.countries.data).toStrictEqual([]);
        },
      );
    });

    it('does not invoke a direct executeRequest fetcher while denied', async () => {
      await withController(
        { options: { isNetworkAccessAllowed: () => false } },
        async ({ controller }) => {
          const fetcher = vi.fn(async () => 'data');

          await expect(
            controller.executeRequest('direct-key', fetcher),
          ).rejects.toMatchObject({
            errorKey: RAMPS_ERROR_CODES.NETWORK_ACCESS_DENIED,
          });
          expect(fetcher).not.toHaveBeenCalled();
        },
      );
    });

    it('addOrder keeps the local order and skips the remote write', async () => {
      await withController(
        { options: { isNetworkAccessAllowed: () => false } },
        async ({ controller, messenger, rootMessenger }) => {
          const callSpy = vi.spyOn(messenger, 'call');
          const order = createMockOrder();

          rootMessenger.call('RampsController:addOrder', order);

          expect(controller.state.orders).toHaveLength(1);
          expect(controller.state.orders[0]).toMatchObject({
            providerOrderId: getInternalOrderCode(order),
            status: order.status,
          });
          expect(callSpy).not.toHaveBeenCalled();
        },
      );
    });

    it('addPrecreatedOrder keeps the local stub and skips the remote write', async () => {
      await withController(
        { options: { isNetworkAccessAllowed: () => false } },
        async ({ controller, messenger, rootMessenger }) => {
          const callSpy = vi.spyOn(messenger, 'call');

          rootMessenger.call('RampsController:addPrecreatedOrder', {
            orderId: 'abc-123',
            providerCode: 'transak',
            walletAddress: '0xabc',
            chainId: 'eip155:1',
          });

          expect(controller.state.orders).toHaveLength(1);
          expect(controller.state.orders[0]).toMatchObject({
            providerOrderId: 'abc-123',
            provider: expect.objectContaining({ id: 'transak' }),
            walletAddress: '0xabc',
            status: RampsOrderStatus.Precreated,
          });
          expect(callSpy).not.toHaveBeenCalled();
        },
      );
    });

    it('removeOrder clears local state and skips the remote delete', async () => {
      await withController(
        {
          options: {
            state: { orders: [createMockOrder()] },
            isNetworkAccessAllowed: () => false,
          },
        },
        async ({ controller, messenger, rootMessenger }) => {
          const callSpy = vi.spyOn(messenger, 'call');

          rootMessenger.call('RampsController:removeOrder', 'abc-123');

          expect(controller.state.orders).toStrictEqual([]);
          expect(controller.getPendingRemoteDeletes()).toHaveLength(1);
          expect(callSpy).not.toHaveBeenCalled();
        },
      );
    });

    it('transakLogout clears the local session and skips the remote call', async () => {
      await withController(
        { options: { isNetworkAccessAllowed: () => false } },
        async ({ controller, rootMessenger }) => {
          const logoutHandler = vi.fn(async () => 'logged out');
          rootMessenger.registerActionHandler(
            'TransakService:logout',
            logoutHandler,
          );
          rootMessenger.registerActionHandler(
            'TransakService:setAccessToken',
            vi.fn(),
          );
          rootMessenger.registerActionHandler(
            'TransakService:clearAccessToken',
            vi.fn(),
          );
          rootMessenger.call('RampsController:transakSetAccessToken', {
            accessToken: 'tok',
            ttl: 3600,
            created: new Date('2024-01-01'),
          });

          const result = await rootMessenger.call(
            'RampsController:transakLogout',
          );

          expect(result).toBe('Transak session cleared without network access');
          expect(logoutHandler).not.toHaveBeenCalled();
          expect(controller.state.nativeProviders.transak.isAuthenticated).toBe(
            false,
          );
          expect(
            controller.state.nativeProviders.transak.userDetails.data,
          ).toBeNull();
        },
      );
    });

    it('classifies every public method as gated or ungated', () => {
      const prototype = RampsController.prototype as unknown as Record<
        string,
        unknown
      >;
      const methodNames = Object.getOwnPropertyNames(prototype)
        .filter(
          (name) =>
            typeof Object.getOwnPropertyDescriptor(prototype, name)?.value ===
            'function',
        )
        .filter((name) => name !== 'constructor');

      const classified = [...gatedMethodNames, ...ungatedMethodNames];
      expect(new Set(classified).size).toBe(classified.length);
      expect([...methodNames].sort()).toStrictEqual(classified.sort());
    });
  });
});

describe('getInternalOrderCode', () => {
  it('returns empty string when object has no /orders/ id and no providerOrderId', () => {
    expect(getInternalOrderCode({ id: 'plain-id' })).toBe('');
  });

  it('trims providerOrderId when id has no /orders/ path', () => {
    expect(
      getInternalOrderCode({ id: 'plain-id', providerOrderId: '  abc  ' }),
    ).toBe('abc');
  });

  it('falls back to providerOrderId when /orders/ segment is empty', () => {
    expect(
      getInternalOrderCode({
        id: '/providers/transak/orders/',
        providerOrderId: 'real-id',
      }),
    ).toBe('real-id');
  });

  it('returns empty string for a string id with an empty /orders/ segment', () => {
    expect(getInternalOrderCode('/providers/transak/orders/')).toBe('');
  });
});

/**
 * Creates a mock UserRegion object for testing.
 *
 * @param regionCode - The region code (e.g., "us-ca" or "us").
 * @param countryName - Optional country name. If not provided, a default name will be generated.
 * @param stateName - Optional state name. If not provided, a default name will be generated.
 * @returns A UserRegion object with country and state information.
 */
function createMockUserRegion(
  regionCode: string,
  countryName?: string,
  stateName?: string,
): UserRegion {
  const parts = regionCode.toLowerCase().split('-');
  const countryCode = parts[0];
  const stateCode = parts[1];

  const country: Country = {
    isoCode: countryCode.toUpperCase(),
    name: countryName ?? `Country ${countryCode.toUpperCase()}`,
    flag: '🏳️',
    currency: 'USD',
    phone: { prefix: '+1', placeholder: '', template: '' },
    supported: { buy: true, sell: true },
    ...(stateCode && {
      states: [
        {
          stateId: stateCode.toUpperCase(),
          name: stateName ?? `State ${stateCode.toUpperCase()}`,
          supported: { buy: true, sell: true },
        },
      ],
    }),
  };

  const state: State | null = stateCode
    ? {
        stateId: stateCode.toUpperCase(),
        name: stateName ?? `State ${stateCode.toUpperCase()}`,
        supported: { buy: true, sell: true },
      }
    : null;

  return {
    country,
    state,
    regionCode: regionCode.toLowerCase(),
  };
}

/**
 * Creates mock countries array for testing.
 *
 * @returns An array of mock Country objects.
 */
function createMockCountries(): Country[] {
  return [
    {
      isoCode: 'US',
      name: 'United States of America',
      flag: '🇺🇸',
      currency: 'USD',
      phone: { prefix: '+1', placeholder: '', template: '' },
      supported: { buy: true, sell: true },
      states: [
        {
          stateId: 'CA',
          name: 'California',
          supported: { buy: true, sell: true },
        },
        {
          stateId: 'NY',
          name: 'New York',
          supported: { buy: true, sell: true },
        },
        { stateId: 'UT', name: 'Utah', supported: { buy: true, sell: true } },
      ],
    },
    {
      isoCode: 'FR',
      name: 'France',
      flag: '🇫🇷',
      currency: 'EUR',
      phone: { prefix: '+33', placeholder: '', template: '' },
      supported: { buy: true, sell: true },
    },
  ];
}

/**
 * Creates a ResourceState object for testing.
 *
 * @param data - The resource data.
 * @param selected - The selected item (optional).
 * @returns A ResourceState object.
 */
function createResourceState<TData, TSelected = null>(
  data: TData,
  selected: TSelected = null as TSelected,
): ResourceState<TData, TSelected> {
  return {
    data,
    selected,
    isLoading: false,
    error: null,
  };
}

function createMockDepositOrder(): TransakDepositOrder {
  return {
    id: '/providers/transak-native/orders/order-1',
    provider: 'transak-native',
    cryptoAmount: 0.002,
    fiatAmount: 100,
    cryptoCurrency: {
      assetId: 'eip155:1/slip44:60',
      name: 'Bitcoin',
      chainId: '1',
      decimals: 8,
      iconUrl: 'https://example.com/btc.png',
      symbol: 'BTC',
    },
    fiatCurrency: 'USD',
    providerOrderId: 'transak-order-1',
    providerOrderLink: 'https://transak.com/order/1',
    createdAt: 1704067200000,
    paymentMethod: {
      id: 'credit_debit_card',
      name: 'Credit/Debit Card',
      duration: '5-10 min',
      icon: 'https://example.com/card.png',
    },
    totalFeesFiat: 1,
    txHash: '',
    walletAddress: '0x123',
    status: 'PROCESSING',
    network: { name: 'Bitcoin', chainId: '1' },
    timeDescriptionPending: '5-10 minutes',
    fiatAmountInUsd: 100,
    feesInUsd: 1,
    region: {
      isoCode: 'US',
      flag: '🇺🇸',
      name: 'United States',
      phone: { prefix: '+1', placeholder: '', template: '' },
      currency: 'USD',
      supported: true,
    },
    orderType: 'DEPOSIT',
    paymentDetails: [],
  };
}

function createMockProvider(overrides: Partial<Provider> = {}): Provider {
  return {
    id: '/providers/transak-staging',
    name: 'Transak (Staging)',
    environmentType: 'STAGING',
    description: 'Test provider description',
    hqAddress: '123 Test St',
    links: [],
    logos: { light: '', dark: '', height: 24, width: 77 },
    ...overrides,
  };
}

function createMockOrder(overrides: Partial<RampsOrder> = {}): RampsOrder {
  return {
    id: '/providers/transak-staging/orders/abc-123',
    isOnlyLink: false,
    provider: createMockProvider(),
    success: true,
    cryptoAmount: 0.05,
    fiatAmount: 100,
    cryptoCurrency: { symbol: 'ETH', decimals: 18 },
    fiatCurrency: { symbol: 'USD', decimals: 2, denomSymbol: '$' },
    providerOrderId: 'abc-123',
    providerOrderLink: 'https://transak.com/order/abc-123',
    createdAt: 1700000000000,
    paymentMethod: { id: '/payments/debit-credit-card', name: 'Card' },
    totalFeesFiat: 5,
    txHash: '',
    walletAddress: '0xabc',
    status: RampsOrderStatus.Completed,
    network: { chainId: '1', name: 'Ethereum Mainnet' },
    canBeUpdated: false,
    idHasExpired: false,
    excludeFromPurchases: false,
    timeDescriptionPending: '',
    orderType: 'BUY',
    exchangeRate: 2000,
    ...overrides,
  };
}

/**
 * The type of the messenger populated with all external actions and events
 * required by the controller under test.
 */
type RootMessenger = Messenger<
  MockAnyNamespace,
  | MessengerActions<RampsControllerMessenger>
  | RampsServiceGetGeolocationAction
  | RampsServiceGetCountriesAction
  | RampsServiceGetTokensAction
  | RampsServiceGetProvidersAction
  | RampsServiceGetPaymentMethodsAction
  | RampsServiceGetQuotesAction
  | RampsServiceGetBuyWidgetUrlAction,
  MessengerEvents<RampsControllerMessenger>
>;

/**
 * The callback that `withController` calls.
 */
type WithControllerCallback<ReturnValue> = (payload: {
  controller: RampsController;
  rootMessenger: RootMessenger;
  messenger: RampsControllerMessenger;
}) => Promise<ReturnValue> | ReturnValue;

/**
 * The options bag that `withController` takes.
 */
type WithControllerOptions = {
  options: Partial<ConstructorParameters<typeof RampsController>[0]>;
};

/**
 * Constructs the messenger populated with all external actions and events
 * required by the controller under test.
 *
 * @returns The root messenger.
 */
function getRootMessenger(): RootMessenger {
  const rootMessenger: RootMessenger = new Messenger({
    namespace: MOCK_ANY_NAMESPACE,
  });
  // Stands in for the real service, which derives this from its environment.
  rootMessenger.registerActionHandler(
    'RampsService:getDefaultRedirectCallbackUrl',
    () => STAGING_REDIRECT_CALLBACK_URL,
  );
  return rootMessenger;
}

/**
 * Replaces the default `RampsService:getDefaultRedirectCallbackUrl` handler
 * with a spy, so a test can assert whether the controller asked the service
 * for the default redirect URL at all.
 *
 * @param rootMessenger - The root messenger to re-register the handler on.
 * @param url - The URL the spy returns. Defaults to the staging callback URL.
 * @returns The spy standing in for the service method.
 */
function spyOnDefaultRedirectCallbackUrl(
  rootMessenger: RootMessenger,
  url: string = STAGING_REDIRECT_CALLBACK_URL,
): Mock<() => string> {
  const handler = vi.fn<() => string>(() => url);
  rootMessenger.unregisterActionHandler(
    'RampsService:getDefaultRedirectCallbackUrl',
  );
  rootMessenger.registerActionHandler(
    'RampsService:getDefaultRedirectCallbackUrl',
    handler,
  );
  return handler;
}

/**
 * Constructs the messenger for the controller under test.
 *
 * @param rootMessenger - The root messenger, with all external actions and
 * events required by the controller's messenger.
 * @returns The controller-specific messenger.
 */
function getMessenger(rootMessenger: RootMessenger): RampsControllerMessenger {
  const messenger: RampsControllerMessenger = new Messenger({
    namespace: 'RampsController',
    parent: rootMessenger,
  });
  rootMessenger.delegate({
    messenger,
    actions: [
      ...RAMPS_CONTROLLER_REQUIRED_SERVICE_ACTIONS,
      ...RAMPS_CONTROLLER_REQUIRED_CONTROLLER_ACTIONS,
    ],
  });
  return messenger;
}

/**
 * Wrap tests for the controller under test by ensuring that the controller is
 * created ahead of time and then safely destroyed afterward as needed.
 *
 * @param args - Either a function, or an options bag + a function. The options
 * bag contains arguments for the controller constructor. All constructor
 * arguments are optional and will be filled in with defaults in as needed
 * (including `messenger`). The function is called with the new
 * controller, root messenger, and controller messenger.
 * @returns The same return value as the given function.
 */
async function withController<ReturnValue>(
  ...args:
    | [WithControllerCallback<ReturnValue>]
    | [WithControllerOptions, WithControllerCallback<ReturnValue>]
): Promise<ReturnValue> {
  const [{ options = {} }, testFunction] =
    args.length === 2 ? args : [{}, args[0]];
  const rootMessenger = getRootMessenger();
  const messenger = getMessenger(rootMessenger);
  const controller = new RampsController({
    messenger,
    ...options,
  });
  return await testFunction({ controller, rootMessenger, messenger });
}
