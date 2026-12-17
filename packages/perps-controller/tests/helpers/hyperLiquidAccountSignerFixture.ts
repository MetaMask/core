/**
 * The shared fixture of the HyperLiquidProvider account-signer tests: a real
 * provider, wallet service and signing caches over mocked client and
 * subscription services.
 *
 * By default the messenger has no KeyringController (the `keyring` option
 * adds one), so every main-account signature must reach the injected
 * accountSigner. The SDK exchange client is the mocked boundary: like the
 * SDK, it signs through the wallet the provider initialized it with.
 *
 * Every test file that uses it must mock both services itself, since
 * vi.mock is hoisted per file:
 *
 * vi.mock('../../../src/services/HyperLiquidClientService');
 * vi.mock('../../../src/services/HyperLiquidSubscriptionService');
 */
import type { Hex } from '@metamask/byte-utils';
import { HyperliquidError } from '@nktkas/hyperliquid';
import { vi } from 'vitest';
import type { Mock, MockInstance, Mocked, MockedClass } from 'vitest';

import {
  BUILDER_FEE_CONFIG,
  REFERRAL_CONFIG,
} from '../../src/constants/hyperLiquidConfig.js';
import { HyperLiquidProvider } from '../../src/providers/HyperLiquidProvider.js';
import type { AgentBindings } from '../../src/services/agentSigner.js';
import { HyperLiquidClientService } from '../../src/services/HyperLiquidClientService.js';
import type { HyperLiquidWalletParams } from '../../src/services/HyperLiquidClientService.js';
import { HyperLiquidSubscriptionService } from '../../src/services/HyperLiquidSubscriptionService.js';
import {
  PerpsSigningCache,
  TradingReadinessCache,
} from '../../src/services/TradingReadinessCache.js';
import { HL_ABSTRACTION_WIRE } from '../../src/types/hyperliquid-types.js';
import type {
  HyperLiquidCredentials,
  PerpsAgentAccount,
  PerpsAgentSigner,
  PerpsPlatformDependencies,
  PerpsTypedDataPayload,
} from '../../src/types/index.js';
import {
  AGENT_ADDRESS,
  AGENT_SIGNATURE,
  APPROVE_BUILDER_FEE_PAYLOAD,
  L1_PAYLOAD,
  MAIN_ADDRESS,
  MAIN_SIGNATURE,
  signThroughWallet,
} from './agentFixtures.js';
import {
  createMockExchangeClient,
  createMockInfoClient,
} from './providerMocks.js';
import {
  createDeferred,
  createKeyringMessenger,
  createKeyringlessMessenger,
  createMockInfrastructure,
} from './serviceMocks.js';

const CACHED_PRICES: Record<string, string> = { BTC: '50000', ETH: '3000' };

const MockedHyperLiquidClientService = HyperLiquidClientService as MockedClass<
  typeof HyperLiquidClientService
>;
const MockedHyperLiquidSubscriptionService =
  HyperLiquidSubscriptionService as MockedClass<
    typeof HyperLiquidSubscriptionService
  >;

// A fixed clock for cache timestamps.
export { NOW } from './serviceMocks.js';

// The ID of every order the mocked exchange places.
export const RESTING_ORDER_ID = 123;

export const BTC_MARKET_ORDER = {
  symbol: 'BTC',
  isBuy: true,
  size: '0.1',
  orderType: 'market',
  currentPrice: 50000,
} as const;

// The SDK writes the provider makes for the selected account on mainnet.
export const SILENT_MIGRATION_WRITE = [
  { abstraction: HL_ABSTRACTION_WIRE.unifiedAccount },
];
export const REFERRAL_WRITE = [{ code: REFERRAL_CONFIG.MainnetCode }];
export const BUILDER_REFERRAL_LOOKUP = [
  { user: BUILDER_FEE_CONFIG.MainnetBuilder },
];
export const BUILDER_FEE_WRITE = [
  {
    builder: BUILDER_FEE_CONFIG.MainnetBuilder,
    maxFeeRate: BUILDER_FEE_CONFIG.MaxFeeRate,
  },
];

// The two ways a cancel response reaches the provider, for it.each.
export const CANCEL_DELIVERIES = [
  { delivery: 'thrown', label: 'thrown by the SDK' },
  { delivery: 'returned', label: 'returned, which the SDK does not do' },
] as const;

/**
 * A cancel the venue answered with one status per entry. The SDK (0.33.1)
 * throws it as an `ApiRequestError` whenever an entry has an error, with a
 * `cancel N: <error>` message per failed entry; `returned` hands the same
 * response back instead, which the provider still accepts defensively.
 *
 * @param statuses - The entries' statuses.
 * @param delivery - Whether the SDK throws the response or returns it.
 * @returns The response, when it is returned.
 */
export function cancelStatusesResponse(
  statuses: unknown[],
  delivery: 'returned' | 'thrown',
): Record<string, unknown> {
  const response = {
    status: 'ok',
    response: { type: 'cancel', data: { statuses } },
  };
  if (delivery === 'returned') {
    return response;
  }
  const failures = statuses.flatMap((status, index) =>
    typeof status === 'object' && status !== null && 'error' in status
      ? [`cancel ${index}: ${String(status.error)}`]
      : [],
  );
  const error = new HyperliquidError(failures.join(', '));
  error.name = 'ApiRequestError';
  throw Object.assign(error, { response });
}

/**
 * The message of the ApiRequestError the SDK (0.33.1) throws for a venue
 * answer, or undefined when the answer is not an error.
 *
 * @param answer - The venue's answer.
 * @returns The message, or undefined.
 */
function getVenueErrorMessage(
  answer: Record<string, unknown>,
): string | undefined {
  if (answer.status === 'err') {
    return String(answer.response);
  }
  const response = answer.response as
    | { type?: string; data?: { statuses?: unknown[] } }
    | undefined;
  const failures = (response?.data?.statuses ?? []).flatMap((status, index) =>
    typeof status === 'object' && status !== null && 'error' in status
      ? [`${response?.type} ${index}: ${String(status.error)}`]
      : [],
  );
  return failures.length > 0 ? failures.join(', ') : undefined;
}

/**
 * The ApiRequestError the SDK (0.33.1) throws for a venue answer that is an
 * error, carrying the answer.
 *
 * @param answer - The venue's answer.
 * @returns The SDK error.
 */
export function apiRequestError(answer: Record<string, unknown>): Error {
  const error = new HyperliquidError(
    getVenueErrorMessage(answer) ?? 'Unknown error',
  );
  error.name = 'ApiRequestError';
  return Object.assign(error, { response: answer });
}

/**
 * The order ID a placement returned.
 *
 * @param result - The placement result.
 * @param result.orderId - Its order ID, if any.
 * @returns The order ID.
 */
export function orderIdOf(result: { orderId?: string }): string {
  if (result.orderId === undefined) {
    throw new Error('The placement returned no order ID');
  }
  return result.orderId;
}

/**
 * Whether the unified-account migration is recorded as attempted for the
 * selected account on mainnet.
 *
 * @returns True once the migration result is cached.
 */
export function migrationAttempted(): boolean {
  return TradingReadinessCache.get('mainnet', MAIN_ADDRESS)?.attempted ?? false;
}

/**
 * Whether the referral write is recorded as attempted for the selected
 * account on mainnet.
 *
 * @returns True once the referral result is cached.
 */
export function referralAttempted(): boolean {
  return (
    PerpsSigningCache.getReferral('mainnet', MAIN_ADDRESS)?.attempted ?? false
  );
}

/**
 * A getAgentSigner that stays pending until the test settles it, and
 * signals when it is asked.
 *
 * @returns The resolver mock, its answer and the "asked" signal.
 */
export function createPendingResolver(): {
  getAgentSigner: Mock;
  answer: ReturnType<typeof createDeferred<PerpsAgentSigner | null>>;
  asked: Promise<void>;
} {
  const answer = createDeferred<PerpsAgentSigner | null>();
  const asked = createDeferred<void>();
  const getAgentSigner = vi.fn(async () => {
    asked.resolve();
    return await answer.promise;
  });
  return { getAgentSigner, answer, asked: asked.promise };
}

/**
 * Bind an agent the way PerpsController.setAgentSigner does: record the
 * binding, then drop the agents the provider already resolved.
 *
 * @param provider - The provider signing L1 actions.
 * @param bindings - The bindings its resolver reads.
 * @param account - The main account and network.
 * @param agentSigner - The agent, or null to pin the main account.
 */
export function bind(
  provider: HyperLiquidProvider,
  bindings: AgentBindings,
  account: PerpsAgentAccount,
  agentSigner: PerpsAgentSigner | null,
): void {
  bindings.set(account, agentSigner);
  provider.clearAgentSigners();
}

type AccountSignerSuite = {
  mockClientService: Mocked<HyperLiquidClientService>;
  loggerError: MockInstance;
  trackPerpsEvent: MockInstance;
};

let suite:
  | {
      mockClientService: Mocked<HyperLiquidClientService>;
      mockPlatformDependencies: PerpsPlatformDependencies;
    }
  | undefined;

/**
 * Reset the signing caches and the mocked client and subscription services
 * for one test. Call it from each test file's beforeEach.
 *
 * @returns The mocks the tests assert on.
 */
export function setUpAccountSignerSuite(): AccountSignerSuite {
  TradingReadinessCache.clearAll();
  const mockPlatformDependencies = createMockInfrastructure();
  const loggerError = vi.spyOn(mockPlatformDependencies.logger, 'error');
  const trackPerpsEvent = vi.spyOn(
    mockPlatformDependencies.metrics,
    'trackPerpsEvent',
  );
  const mockClientService = {
    initialize: vi.fn(),
    isInitialized: vi.fn().mockReturnValue(true),
    isTestnetMode: vi.fn().mockReturnValue(false),
    ensureInitialized: vi.fn(),
    getExchangeClient: vi.fn().mockReturnValue(createMockExchangeClient()),
    getInfoClient: vi.fn().mockReturnValue(createMockInfoClient()),
    fetchHistoricalOrders: vi.fn().mockResolvedValue([]),
    disconnect: vi.fn().mockResolvedValue(undefined),
    toggleTestnet: vi.fn(),
    setTestnetMode: vi.fn(),
    getNetwork: vi.fn().mockReturnValue('mainnet'),
    ensureSubscriptionClient: vi.fn().mockResolvedValue(undefined),
    getSubscriptionClient: vi.fn(),
    setOnReconnectCallback: vi.fn(),
    setOnTerminateCallback: vi.fn(),
    getConnectionState: vi.fn().mockReturnValue('connected'),
  } as Partial<HyperLiquidClientService> as Mocked<HyperLiquidClientService>;
  const mockSubscriptionService = {
    subscribeToPrices: vi.fn().mockResolvedValue(vi.fn()),
    subscribeToPositions: vi.fn().mockReturnValue(vi.fn()),
    subscribeToOrderFills: vi.fn().mockReturnValue(vi.fn()),
    clearAll: vi.fn(),
    isPositionsCacheInitialized: vi.fn().mockReturnValue(false),
    getCachedPositionsForDex: vi.fn().mockReturnValue(null),
    getCachedOpenOrdersForDex: vi.fn().mockReturnValue(null),
    getCachedActiveTwapOrders: vi.fn().mockReturnValue(null),
    getCachedActiveAssetLeverage: vi.fn().mockReturnValue(null),
    getLiveActiveAssetLeverage: vi.fn().mockReturnValue(null),
    hasPostSettlementActiveAssetLeverageConflict: vi
      .fn()
      .mockReturnValue(false),
    beginActiveAssetLeverageWrite: vi.fn().mockReturnValue(vi.fn()),
    getFreshPositionsForAllDexs: vi.fn().mockReturnValue(null),
    getCachedPositions: vi.fn().mockReturnValue([]),
    updateFeatureFlags: vi.fn().mockResolvedValue(undefined),
    setDexMetaCache: vi.fn(),
    setDexAssetCtxsCache: vi.fn(),
    getDexAssetCtxsCache: vi.fn().mockReturnValue(undefined),
    getCachedPrice: vi.fn((symbol: string) => CACHED_PRICES[symbol]),
    getLastAllMidsSnapshot: vi.fn().mockReturnValue(null),
    isOrdersCacheInitialized: vi.fn().mockReturnValue(false),
    getCachedOrders: vi.fn().mockReturnValue([]),
    getOrdersCacheIfInitialized: vi.fn().mockReturnValue(null),
    setUserAbstractionMode: vi.fn(),
    captureOrderAckContext: vi
      .fn()
      .mockReturnValue({ binding: {}, dexBinding: {}, epoch: 1 }),
    reconcileRestingOrderAck: vi.fn(),
  } as Partial<HyperLiquidSubscriptionService> as Mocked<HyperLiquidSubscriptionService>;
  MockedHyperLiquidClientService.mockImplementation(function () {
    return mockClientService;
  });
  MockedHyperLiquidSubscriptionService.mockImplementation(function () {
    return mockSubscriptionService;
  });
  suite = { mockClientService, mockPlatformDependencies };
  return { mockClientService, loggerError, trackPerpsEvent };
}

type AccountSignerOptions = {
  signer?: {
    isReady?: () => boolean;
    requiresSignatureConfirmation?: () => boolean;
  };
  abstraction?: 'default' | 'unifiedAccount';
  getAgentSigner?: HyperLiquidCredentials['getAgentSigner'];
  onAgentRejected?: Mock;
  // Sign through a KeyringController instead of accountSigner.
  keyring?: boolean;
  // Build the provider for testnet.
  isTestnet?: boolean;
  // Extra SDK client methods, for the strategy order endpoints.
  exchange?: Record<string, Mock>;
  info?: Record<string, Mock>;
};

export type AccountSignerFixture = {
  accountSignerProvider: HyperLiquidProvider;
  accountSigner: {
    signTypedData: Mock;
    signPersonalMessage: Mock;
  };
  agentSigner: { address: Hex; signTypedData: Mock };
  call: MockInstance;
  exchangeClient: ReturnType<typeof createMockExchangeClient>;
  infoClient: ReturnType<typeof createMockInfoClient>;
  initialize: Mock<(...args: [HyperLiquidWalletParams]) => Promise<void>>;
  // The wallet the provider last initialized the SDK clients with.
  sdkWallet: () => HyperLiquidWalletParams;
  // Report an exchange request and the venue's answer (undefined when the
  // request failed without one) to the provider, as the client service does
  // before the SDK reads the answer. `wallet` is the wallet the request was
  // signed with, by default the current one.
  reportExchangeRequest: (
    payload: unknown,
    answer: unknown,
    wallet?: HyperLiquidWalletParams,
  ) => void;
  // reportExchangeRequest for a request carrying `signature`.
  reportAnswer: (
    signature: Hex,
    answer: Record<string, unknown> | undefined,
    wallet?: HyperLiquidWalletParams,
  ) => void;
  // Sign an exchange request through the SDK wallet and send it the way the
  // SDK does: the venue's answer is reported to the provider with the
  // request's signature, then thrown as the SDK's ApiRequestError when it is
  // an error, unless it is `returned`.
  signAndSend: (
    payload: PerpsTypedDataPayload,
    answer: Record<string, unknown>,
    delivery?: 'thrown' | 'returned',
    wallet?: HyperLiquidWalletParams,
  ) => Promise<Record<string, unknown>>;
  selectAccount: (address: Hex, keyringType?: string) => void;
  deselectAccount: () => void;
};

/**
 * Build a provider on the suite's mocks, whose SDK exchange client signs its
 * writes through the wallet the provider initializes it with.
 *
 * @param options - How the host and the venue are set up.
 * @returns The provider and its mocks.
 */
export function createAccountSignerProvider(
  options: AccountSignerOptions = {},
): AccountSignerFixture {
  if (!suite) {
    throw new Error('Call setUpAccountSignerSuite in beforeEach first');
  }
  const { mockClientService, mockPlatformDependencies } = suite;
  const accountSigner = {
    signTypedData: vi.fn().mockResolvedValue(MAIN_SIGNATURE),
    signPersonalMessage: vi.fn(),
    ...options.signer,
  };
  const agentSigner = {
    address: AGENT_ADDRESS,
    signTypedData: vi.fn().mockResolvedValue(AGENT_SIGNATURE),
  };
  const { messenger, call, selectAccount, deselectAccount } = options.keyring
    ? createKeyringMessenger(MAIN_SIGNATURE)
    : createKeyringlessMessenger();
  let wallet: HyperLiquidWalletParams | undefined;
  const initialize = vi.fn(async (initialized: HyperLiquidWalletParams) => {
    wallet = initialized;
  });
  const sdkWallet = (): HyperLiquidWalletParams => {
    if (!wallet) {
      throw new Error('SDK used before initialize');
    }
    return wallet;
  };
  // The provider's listener for exchange requests, which the client service
  // calls with each request, the venue's answer and the wallet it signed with.
  let onExchangeRequest:
    | ((
        payload: unknown,
        answer: unknown,
        wallet: HyperLiquidWalletParams,
      ) => void)
    | undefined;
  const reportExchangeRequest = (
    payload: unknown,
    answer: unknown,
    signingWallet: HyperLiquidWalletParams = sdkWallet(),
  ): void => onExchangeRequest?.(payload, answer, signingWallet);
  const reportAnswer = (
    signature: Hex,
    answer: Record<string, unknown> | undefined,
    signingWallet: HyperLiquidWalletParams = sdkWallet(),
  ): void =>
    reportExchangeRequest(
      { signature: { r: signature.slice(0, 66) } },
      answer,
      signingWallet,
    );
  const signAndSend = async (
    payload: PerpsTypedDataPayload,
    answer: Record<string, unknown>,
    delivery: 'thrown' | 'returned' = 'thrown',
    signingWallet: HyperLiquidWalletParams = sdkWallet(),
  ): Promise<Record<string, unknown>> => {
    reportAnswer(
      await signThroughWallet(signingWallet, payload),
      answer,
      signingWallet,
    );
    if (delivery === 'returned' || getVenueErrorMessage(answer) === undefined) {
      return answer;
    }
    throw apiRequestError(answer);
  };
  const signThroughSdkWallet =
    (
      payload: PerpsTypedDataPayload,
      response: Record<string, unknown> = { status: 'ok' },
    ): (() => Promise<Record<string, unknown>>) =>
    async () =>
      await signAndSend(payload, response);
  const exchangeClient = createMockExchangeClient({
    agentSetAbstraction: vi.fn(signThroughSdkWallet(L1_PAYLOAD)),
    setReferrer: vi.fn(signThroughSdkWallet(L1_PAYLOAD)),
    approveBuilderFee: vi.fn(signThroughSdkWallet(APPROVE_BUILDER_FEE_PAYLOAD)),
    order: vi.fn(
      signThroughSdkWallet(L1_PAYLOAD, {
        status: 'ok',
        response: {
          data: { statuses: [{ resting: { oid: RESTING_ORDER_ID } }] },
        },
      }),
    ),
    ...options.exchange,
  });
  const infoClient = createMockInfoClient({
    userAbstraction: vi
      .fn()
      .mockResolvedValue(options.abstraction ?? 'default'),
    ...options.info,
  });
  // Each provider gets its own client service (and so its own SDK clients
  // and wallet); the rest is shared with the suite's mock.
  const clientService = {
    ...mockClientService,
    initialize,
    getExchangeClient: vi.fn().mockReturnValue(exchangeClient),
    getInfoClient: vi.fn().mockReturnValue(infoClient),
  } as Partial<HyperLiquidClientService> as Mocked<HyperLiquidClientService>;
  MockedHyperLiquidClientService.mockImplementationOnce(
    function (_deps, serviceOptions) {
      onExchangeRequest = serviceOptions?.onExchangeRequest;
      return clientService;
    },
  );
  const accountSignerProvider = new HyperLiquidProvider({
    platformDependencies: options.keyring
      ? mockPlatformDependencies
      : { ...mockPlatformDependencies, accountSigner },
    messenger,
    isTestnet: options.isTestnet,
    initialAssetMapping: [
      ['BTC', 0],
      ['ETH', 1],
    ],
    getAgentSigner: options.getAgentSigner,
    onAgentRejected: options.onAgentRejected,
  });
  return {
    accountSignerProvider,
    accountSigner,
    agentSigner,
    call,
    exchangeClient,
    infoClient,
    initialize,
    sdkWallet,
    reportExchangeRequest,
    reportAnswer,
    signAndSend,
    selectAccount,
    deselectAccount,
  };
}
