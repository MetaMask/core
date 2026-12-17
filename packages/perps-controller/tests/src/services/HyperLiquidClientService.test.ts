/* eslint-disable */

/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * Unit tests for HyperLiquidClientService
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

import * as hyperliquidModule from '@nktkas/hyperliquid';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import type { Mock } from 'vitest';

import { CandlePeriod } from '../../../src/constants/chartConfig.js';
import { PERPS_CONSTANTS } from '../../../src/constants/perpsConfig.js';
import {
  HyperLiquidClientService,
  WebSocketConnectionState,
} from '../../../src/services/HyperLiquidClientService.js';
import type { ValidCandleInterval } from '../../../src/services/HyperLiquidClientService.js';
import { resetPerpsRestCacheForTests } from '../../../src/utils/coalescePerpsRestRequest.js';
import {
  createDeferred,
  createMockInfrastructure,
} from '../../helpers/serviceMocks.js';

// Mock WebSocket for Jest environment (React Native provides this globally)
(global as any).WebSocket = vi.fn();

// Mock HyperLiquid SDK - using 'mock' prefix for Jest compatibility
const mockExchangeClient = { initialized: true };
const mockInfoClientWs = {
  initialized: true,
  transport: 'websocket',
  candleSnapshot: vi.fn(),
  historicalOrders: vi.fn(),
};
const mockInfoClientHttp = {
  initialized: true,
  transport: 'http',
  candleSnapshot: vi.fn(),
};
const mockWsTransportReady = vi.fn().mockResolvedValue(undefined);
const mockSubscriptionClient = {
  initialized: true,
  config_: {
    transport: {
      ready: mockWsTransportReady,
    },
  },
};
const mockSocket = {
  send: vi.fn(),
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
  readyState: 1,
  terminationSignal: { aborted: false, reason: undefined as unknown },
};
const mockWsTransport = {
  url: 'ws://mock',
  close: vi.fn().mockResolvedValue(undefined),
  ready: mockWsTransportReady,
  socket: mockSocket,
};
const mockHttpTransport = {
  url: 'http://mock',
};

// Counter for InfoClient mock - using 'mock' prefix so Jest allows it
let mockInfoClientCallCount = 0;
vi.mock('@nktkas/hyperliquid', () => ({
  ExchangeClient: vi.fn(function () {
    return mockExchangeClient;
  }),
  InfoClient: vi.fn(function () {
    mockInfoClientCallCount++;
    // First call is WebSocket (default), second is HTTP (fallback)
    return mockInfoClientCallCount % 2 === 1
      ? mockInfoClientWs
      : mockInfoClientHttp;
  }),
  SubscriptionClient: vi.fn(function () {
    return mockSubscriptionClient;
  }),
  WebSocketTransport: vi.fn(function () {
    return mockWsTransport;
  }),
  HttpTransport: vi.fn(function () {
    return mockHttpTransport;
  }),
}));

// Mock configuration
vi.mock('../../../src/constants/hyperLiquidConfig', () => ({
  HYPERLIQUID_TRANSPORT_CONFIG: {
    timeout: 10_000,
    keepAlive: { interval: 30_000 },
    reconnect: {
      maxRetries: 5,
      connectionTimeout: 10_000,
    },
  },
}));

// Mock DevLogger
vi.mock('../../../../core/SDKConnect/utils/DevLogger', () => ({
  DevLogger: {
    log: vi.fn(),
  },
}));

describe('HyperLiquidClientService', () => {
  let service: HyperLiquidClientService;
  let mockWallet: any;
  let mockDeps: ReturnType<typeof createMockInfrastructure>;

  // Use fake timers globally to ensure all intervals/timeouts can be cleared
  beforeAll(() => {
    vi.useFakeTimers();
  });

  afterAll(() => {
    // Final cleanup - ensure all mocks and timers are reset
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.clearAllTimers();
    resetPerpsRestCacheForTests();
    mockInfoClientCallCount = 0; // Reset InfoClient call counter

    const hyperLiquid = hyperliquidModule as unknown as Record<string, Mock>;
    hyperLiquid.ExchangeClient.mockImplementation(function () {
      return mockExchangeClient;
    });
    hyperLiquid.InfoClient.mockImplementation(function () {
      mockInfoClientCallCount++;
      return mockInfoClientCallCount % 2 === 1
        ? mockInfoClientWs
        : mockInfoClientHttp;
    });
    hyperLiquid.SubscriptionClient.mockImplementation(function () {
      return mockSubscriptionClient;
    });
    hyperLiquid.WebSocketTransport.mockImplementation(function () {
      return mockWsTransport;
    });
    hyperLiquid.HttpTransport.mockImplementation(function () {
      return mockHttpTransport;
    });

    // Restore default mock for transport ready
    mockWsTransportReady.mockResolvedValue(undefined);
    // Restore default mock for transport close
    mockWsTransport.close.mockResolvedValue(undefined);
    // Reset socket event listener mock
    mockSocket.addEventListener.mockClear();

    mockWallet = {
      request: vi.fn().mockResolvedValue('0x123'),
    };

    mockDeps = createMockInfrastructure();
    service = new HyperLiquidClientService(mockDeps);
  });

  afterEach(async () => {
    // Clean up the service to stop health check monitoring and close connections
    try {
      await service.disconnect();
    } catch {
      // Ignore disconnect errors in cleanup
    }
    // Clear all pending timers to prevent open handles
    vi.clearAllTimers();
  });

  describe('Constructor and Configuration', () => {
    it('initializes with mainnet by default', () => {
      expect(service.isTestnetMode()).toBe(false);
      expect(service.getNetwork()).toBe('mainnet');
    });

    it('initializes with testnet when specified', () => {
      const testnetService = new HyperLiquidClientService(mockDeps, {
        isTestnet: true,
      });

      expect(testnetService.isTestnetMode()).toBe(true);
      expect(testnetService.getNetwork()).toBe('testnet');
    });

    it('updates testnet mode', () => {
      service.setTestnetMode(true);

      expect(service.isTestnetMode()).toBe(true);
      expect(service.getNetwork()).toBe('testnet');
    });
  });

  describe('Client Initialization', () => {
    it('keeps the subscription client when provider initialization reuses the stream transport', async () => {
      await service.ensureSubscriptionClient(mockWallet);
      const subscriptionClient = service.getSubscriptionClient();

      await service.initialize(mockWallet);

      expect(subscriptionClient).toBeDefined();
      expect(service.getSubscriptionClient()).toBe(subscriptionClient);
      expect(hyperliquidModule.SubscriptionClient).toHaveBeenCalledOnce();
    });

    it('initializes clients successfully with dual transports', async () => {
      await service.initialize(mockWallet);

      expect(service.isInitialized()).toBe(true);

      const {
        ExchangeClient,
        InfoClient,
        SubscriptionClient,
        WebSocketTransport,
        HttpTransport,
      } = hyperliquidModule as unknown as Record<string, Mock>;

      // Verify HTTP transport uses isTestnet flag (SDK handles endpoint selection)
      expect(HttpTransport).toHaveBeenCalledWith({
        isTestnet: false,
        timeout: 10_000,
      });

      // Verify WebSocket transport uses isTestnet flag (SDK handles endpoint selection)
      expect(WebSocketTransport).toHaveBeenCalledWith({
        isTestnet: false,
        timeout: 10_000,
        keepAlive: { interval: 30_000 },
        reconnect: expect.objectContaining({
          maxRetries: 5,
          connectionTimeout: 10_000,
        }),
      });

      // ExchangeClient uses HTTP transport
      expect(ExchangeClient).toHaveBeenCalledWith({
        wallet: mockWallet,
        transport: mockHttpTransport,
      });

      // InfoClient is created twice: once with WebSocket (default), once with HTTP (fallback)
      expect(InfoClient).toHaveBeenCalledTimes(2);
      expect(InfoClient).toHaveBeenNthCalledWith(1, {
        transport: mockWsTransport,
      });
      expect(InfoClient).toHaveBeenNthCalledWith(2, {
        transport: mockHttpTransport,
      });

      // SubscriptionClient uses WebSocket transport
      expect(SubscriptionClient).toHaveBeenCalledWith({
        transport: mockWsTransport,
      });
    });

    describe('with onExchangeRequest', () => {
      const answer = { status: 'ok', response: { type: 'default' } };
      let transport: { isTestnet: boolean; request: Mock };
      let onExchangeRequest: Mock;

      beforeEach(async () => {
        const { HttpTransport } = hyperliquidModule as unknown as Record<
          string,
          Mock
        >;
        transport = { isTestnet: true, request: vi.fn() };
        HttpTransport.mockImplementation(function () {
          return transport;
        });
        onExchangeRequest = vi.fn();
        await new HyperLiquidClientService(mockDeps, {
          isTestnet: true,
          onExchangeRequest,
        }).initialize(mockWallet);
      });

      /**
       * The transport the exchange client was built with.
       *
       * @returns The transport.
       */
      function exchangeTransport(): {
        isTestnet: boolean;
        request: (endpoint: string, payload: unknown) => Promise<unknown>;
      } {
        const { ExchangeClient } = hyperliquidModule as unknown as Record<
          string,
          Mock
        >;
        return ExchangeClient.mock.calls.at(-1)?.[0].transport;
      }

      it('reports each exchange request with the answer and the wallet before returning it', async () => {
        transport.request.mockResolvedValue(answer);
        const payload = { action: { type: 'order' } };

        const returned = await exchangeTransport().request('exchange', payload);

        expect(returned).toBe(answer);
        expect(exchangeTransport().isTestnet).toBe(true);
        expect(transport.request.mock.calls).toStrictEqual([
          ['exchange', payload, undefined],
        ]);
        expect(onExchangeRequest.mock.calls).toStrictEqual([
          [payload, answer, mockWallet],
        ]);
      });

      it('reports an exchange request that failed without an answer', async () => {
        const failure = new Error('fetch failed');
        transport.request.mockRejectedValue(failure);
        const payload = { action: { type: 'order' } };

        await expect(
          exchangeTransport().request('exchange', payload),
        ).rejects.toBe(failure);
        expect(onExchangeRequest.mock.calls).toStrictEqual([
          [payload, undefined, mockWallet],
        ]);
      });

      it('does not report info requests', async () => {
        transport.request.mockResolvedValue([]);

        await exchangeTransport().request('info', { type: 'meta' });

        expect(onExchangeRequest).not.toHaveBeenCalled();
      });
    });

    it('signs user-signed actions for the chain the wallet names', async () => {
      const signatureChainId = vi.fn().mockResolvedValue('0xaa36a7');
      const wallet = { ...mockWallet, signatureChainId };

      await service.initialize(wallet);

      const { ExchangeClient } = hyperliquidModule as unknown as Record<
        string,
        Mock
      >;
      expect(ExchangeClient.mock.calls).toStrictEqual([
        [{ wallet, transport: mockHttpTransport, signatureChainId }],
      ]);
    });

    it('handles initialization errors', async () => {
      const { ExchangeClient } = hyperliquidModule as unknown as Record<
        string,
        Mock
      >;
      ExchangeClient.mockImplementationOnce(function () {
        throw new Error('Client initialization failed');
      });

      await expect(service.initialize(mockWallet)).rejects.toThrow(
        'Client initialization failed',
      );
    });

    it('initializes with testnet configuration', async () => {
      const testnetService = new HyperLiquidClientService(mockDeps, {
        isTestnet: true,
      });
      await testnetService.initialize(mockWallet);

      const { ExchangeClient, WebSocketTransport, HttpTransport } =
        hyperliquidModule as unknown as Record<string, Mock>;

      // Verify testnet flag is passed (SDK auto-selects testnet endpoints)
      expect(HttpTransport).toHaveBeenCalledWith({
        isTestnet: true,
        timeout: 10_000,
      });

      expect(WebSocketTransport).toHaveBeenCalledWith({
        isTestnet: true,
        timeout: 10_000,
        keepAlive: { interval: 30_000 },
        reconnect: expect.objectContaining({
          maxRetries: 5,
          connectionTimeout: 10_000,
        }),
      });

      // ExchangeClient uses HTTP transport
      expect(ExchangeClient).toHaveBeenCalledWith({
        wallet: mockWallet,
        transport: mockHttpTransport,
      });
    });
  });

  describe('Client Access', () => {
    beforeEach(async () => {
      await service.initialize(mockWallet);
    });

    it('provides access to exchange client', () => {
      const exchangeClient = service.getExchangeClient();

      expect(exchangeClient).toBe(mockExchangeClient);
    });

    it('provides access to info client (WebSocket by default)', () => {
      const infoClient = service.getInfoClient();

      expect(infoClient).toBe(mockInfoClientWs);
      expect((infoClient as any).transport).toBe('websocket');
    });

    it('provides access to HTTP info client when useHttp option is true', () => {
      const infoClient = service.getInfoClient({ useHttp: true });

      expect(infoClient).toBe(mockInfoClientHttp);
      expect((infoClient as any).transport).toBe('http');
    });

    it('returns WebSocket info client when useHttp option is false', () => {
      const infoClient = service.getInfoClient({ useHttp: false });

      expect(infoClient).toBe(mockInfoClientWs);
      expect((infoClient as any).transport).toBe('websocket');
    });

    it('returns WebSocket info client when options is empty object', () => {
      const infoClient = service.getInfoClient({});

      expect(infoClient).toBe(mockInfoClientWs);
      expect((infoClient as any).transport).toBe('websocket');
    });

    it('provides access to subscription client', () => {
      const subscriptionClient = service.getSubscriptionClient();

      expect(subscriptionClient).toBe(mockSubscriptionClient);
    });

    it('throws when accessing uninitialized exchange client', () => {
      const uninitializedService = new HyperLiquidClientService(mockDeps);

      expect(() => uninitializedService.getExchangeClient()).toThrow(
        'CLIENT_NOT_INITIALIZED',
      );
    });

    it('throws when accessing uninitialized info client', () => {
      const uninitializedService = new HyperLiquidClientService(mockDeps);

      expect(() => uninitializedService.getInfoClient()).toThrow(
        'CLIENT_NOT_INITIALIZED',
      );
    });

    it('returns undefined for uninitialized subscription client', () => {
      const uninitializedService = new HyperLiquidClientService(mockDeps);

      expect(uninitializedService.getSubscriptionClient()).toBeUndefined();
    });
  });

  describe('Initialization State Management', () => {
    it('reports not initialized before setup', () => {
      expect(service.isInitialized()).toBe(false);
    });

    it('reports initialized after setup', async () => {
      await service.initialize(mockWallet);

      expect(service.isInitialized()).toBe(true);
    });

    it('ensures initialization succeeds when clients are ready', async () => {
      await service.initialize(mockWallet);

      expect(() => service.ensureInitialized()).not.toThrow();
    });

    it('throws when ensuring initialization on uninitialized service', () => {
      expect(() => service.ensureInitialized()).toThrow(
        'CLIENT_NOT_INITIALIZED',
      );
    });

    it('ensures subscription client is available', async () => {
      await service.initialize(mockWallet);

      await expect(
        service.ensureSubscriptionClient(mockWallet),
      ).resolves.not.toThrow();
    });

    it('reinitializes when subscription client is missing', async () => {
      // Start with partial initialization to simulate missing subscription client
      const uninitializedService = new HyperLiquidClientService(mockDeps);

      await uninitializedService.ensureSubscriptionClient(mockWallet);

      expect(uninitializedService.isInitialized()).toBe(true);
    });
  });

  describe('Network Management', () => {
    it('toggles between mainnet and testnet', async () => {
      expect(service.getNetwork()).toBe('mainnet');

      const newNetwork = await service.toggleTestnet(mockWallet);

      expect(newNetwork).toBe('testnet');
      expect(service.getNetwork()).toBe('testnet');
      expect(service.isTestnetMode()).toBe(true);
    });

    it('toggles back from testnet to mainnet', async () => {
      service.setTestnetMode(true);

      const newNetwork = await service.toggleTestnet(mockWallet);

      expect(newNetwork).toBe('mainnet');
      expect(service.getNetwork()).toBe('mainnet');
      expect(service.isTestnetMode()).toBe(false);
    });
  });

  describe('Disconnection', () => {
    beforeEach(async () => {
      await service.initialize(mockWallet);
    });

    it('disconnects successfully and close only WebSocket transport', async () => {
      await service.disconnect();

      // Only WebSocket transport should be closed (HTTP is stateless)
      expect(mockWsTransport.close).toHaveBeenCalled();
      expect(service.getSubscriptionClient()).toBeUndefined();
    });

    it('handles disconnect errors gracefully', async () => {
      mockWsTransport.close.mockImplementationOnce(() => {
        throw new Error('Disconnect failed');
      });

      // Should not throw, error is caught and logged
      await expect(service.disconnect()).resolves.not.toThrow();

      // Verify the error was attempted to be handled
      expect(mockWsTransport.close).toHaveBeenCalled();
    });

    it('clears all client references after disconnect', async () => {
      await service.disconnect();

      expect(service.isInitialized()).toBe(false);
      expect(service.getSubscriptionClient()).toBeUndefined();
      expect(() => service.getExchangeClient()).toThrow();
      expect(() => service.getInfoClient()).toThrow();
    });

    it('handles disconnect when subscription client is already undefined', async () => {
      // Manually clear subscription client to simulate partial state
      Object.defineProperty(service, 'subscriptionClient', {
        value: undefined,
        writable: true,
      });

      await expect(service.disconnect()).resolves.not.toThrow();
    });
  });

  describe('Error Handling', () => {
    it('handles transport creation errors', async () => {
      const { WebSocketTransport } = hyperliquidModule as unknown as Record<
        string,
        Mock
      >;
      WebSocketTransport.mockImplementationOnce(function () {
        throw new Error('Transport creation failed');
      });

      await expect(service.initialize(mockWallet)).rejects.toThrow(
        'Transport creation failed',
      );
    });

    it('maintains network state through errors', async () => {
      service.setTestnetMode(true);

      try {
        const { ExchangeClient } = hyperliquidModule as unknown as Record<
          string,
          Mock
        >;
        ExchangeClient.mockImplementationOnce(function () {
          throw new Error('Initialization failed');
        });
        await service.initialize(mockWallet);
      } catch {
        // Expected error
      }

      expect(service.isTestnetMode()).toBe(true);
      expect(service.getNetwork()).toBe('testnet');
    });

    it('handles transport ready timeout', async () => {
      // Make transport.ready() reject with abort error
      mockWsTransportReady.mockRejectedValueOnce(new Error('Aborted'));

      await expect(service.initialize(mockWallet)).rejects.toThrow('Aborted');
      expect(service.isInitialized()).toBe(false);
    });
  });

  describe('Logging and Debugging', () => {
    it('logs initialization events', async () => {
      await service.initialize(mockWallet);

      expect(mockDeps.debugLogger.log).toHaveBeenCalledWith(
        'HyperLiquid SDK clients initialized',
        expect.objectContaining({
          testnet: false,
          timestamp: expect.any(String),
          connectionState: 'connected',
        }),
      );
    });

    it('logs disconnect events', async () => {
      await service.initialize(mockWallet);

      await service.disconnect();

      expect(mockDeps.debugLogger.log).toHaveBeenCalledWith(
        'HyperLiquid: Disconnecting SDK clients',
        expect.objectContaining({
          isTestnet: false,
          timestamp: expect.any(String),
        }),
      );
    });

    it('logs transport creation events', async () => {
      await service.initialize(mockWallet);

      expect(mockDeps.debugLogger.log).toHaveBeenCalledWith(
        'HyperLiquid: Creating transports',
        expect.objectContaining({
          isTestnet: false,
          timestamp: expect.any(String),
        }),
      );
    });
  });

  describe('fetchHistoricalCandles', () => {
    beforeEach(async () => {
      await service.initialize(mockWallet);
    });

    it('fetches historical candles successfully', async () => {
      // Arrange
      const mockResponse = [
        { t: 1700000000000, o: 50000, h: 51000, l: 49000, c: 50500, v: 100 },
        { t: 1700003600000, o: 50500, h: 51500, l: 50000, c: 51000, v: 150 },
      ];

      mockInfoClientHttp.candleSnapshot = vi
        .fn()
        .mockResolvedValue(mockResponse);

      // Act
      const result = await service.fetchHistoricalCandles({
        symbol: 'BTC',
        interval: '1h' as ValidCandleInterval,
        limit: 100,
      });

      // Assert
      expect(result).toEqual({
        symbol: 'BTC',
        interval: '1h',
        candles: [
          {
            time: 1700000000000,
            open: '50000',
            high: '51000',
            low: '49000',
            close: '50500',
            volume: '100',
          },
          {
            time: 1700003600000,
            open: '50500',
            high: '51500',
            low: '50000',
            close: '51000',
            volume: '150',
          },
        ],
      });
      expect(mockInfoClientHttp.candleSnapshot).toHaveBeenCalledWith({
        coin: 'BTC', // SDK uses 'coin' terminology
        interval: '1h',
        startTime: expect.any(Number),
        endTime: expect.any(Number),
      });
    });

    it('uses the default limit and forwards an explicit abort signal', async () => {
      const abortController = new AbortController();
      mockInfoClientHttp.candleSnapshot = vi.fn().mockResolvedValue([]);

      await service.fetchHistoricalCandles({
        symbol: 'BTC',
        interval: '1h' as ValidCandleInterval,
        signal: abortController.signal,
      });

      // signal is not forwarded through the coalesce path (no endTime),
      // so candleSnapshot is called with only the request object
      expect(mockInfoClientHttp.candleSnapshot).toHaveBeenCalledWith({
        coin: 'BTC',
        interval: '1h',
        startTime: expect.any(Number),
        endTime: expect.any(Number),
      });

      const request = mockInfoClientHttp.candleSnapshot.mock.calls[0][0];
      expect(request.endTime - request.startTime).toBe(100 * 60 * 60 * 1000);
    });

    it('throws AbortError and skips the REST call when signal is already aborted', async () => {
      const abortController = new AbortController();
      abortController.abort();
      mockInfoClientHttp.candleSnapshot = vi.fn().mockResolvedValue([]);

      await expect(
        service.fetchHistoricalCandles({
          symbol: 'BTC',
          interval: '1h' as ValidCandleInterval,
          signal: abortController.signal,
        }),
      ).rejects.toMatchObject({ name: 'AbortError' });

      expect(mockInfoClientHttp.candleSnapshot).not.toHaveBeenCalled();
    });

    it('forwards AbortSignal for non-coalesced paginated fetches', async () => {
      const abortController = new AbortController();
      const endTime = 1700000000000;
      mockInfoClientHttp.candleSnapshot = vi.fn().mockResolvedValue([]);

      await service.fetchHistoricalCandles({
        symbol: 'BTC',
        interval: '1h' as ValidCandleInterval,
        limit: 10,
        endTime,
        signal: abortController.signal,
      });

      expect(mockInfoClientHttp.candleSnapshot).toHaveBeenCalledWith(
        {
          coin: 'BTC',
          interval: '1h',
          startTime: endTime - 10 * 60 * 60 * 1000,
          endTime,
        },
        abortController.signal,
      );
    });

    it('coalesces concurrent identical fetches into one REST call', async () => {
      mockInfoClientHttp.candleSnapshot = vi.fn().mockResolvedValue([]);

      await Promise.all([
        service.fetchHistoricalCandles({
          symbol: 'BTC',
          interval: '1h' as ValidCandleInterval,
          limit: 100,
        }),
        service.fetchHistoricalCandles({
          symbol: 'BTC',
          interval: '1h' as ValidCandleInterval,
          limit: 100,
        }),
      ]);

      expect(mockInfoClientHttp.candleSnapshot).toHaveBeenCalledTimes(1);
    });

    it('handles empty candles response', async () => {
      // Arrange
      const mockResponse: any[] = [];

      mockInfoClientHttp.candleSnapshot = vi
        .fn()
        .mockResolvedValue(mockResponse);

      // Act
      const result = await service.fetchHistoricalCandles({
        symbol: 'BTC',
        interval: '1h' as ValidCandleInterval,
        limit: 100,
      });

      // Assert
      expect(result).toEqual({
        symbol: 'BTC',
        interval: '1h',
        candles: [],
      });
    });

    it('handles API errors gracefully', async () => {
      // Arrange
      const errorMessage = 'API request failed';
      mockInfoClientHttp.candleSnapshot = vi
        .fn()
        .mockRejectedValue(new Error(errorMessage));

      // Act & Assert
      await expect(
        service.fetchHistoricalCandles({
          symbol: 'BTC',
          interval: '1h' as ValidCandleInterval,
          limit: 100,
        }),
      ).rejects.toThrow(errorMessage);
    });

    it('calculates correct time range for different intervals', async () => {
      // Arrange
      const mockResponse = {
        symbol: 'ETH',
        interval: '5m',
        candles: [],
      };

      mockInfoClientHttp.candleSnapshot = vi
        .fn()
        .mockResolvedValue(mockResponse);

      // Act
      await service.fetchHistoricalCandles({
        symbol: 'ETH',
        interval: '5m' as ValidCandleInterval,
        limit: 50,
      });

      // Assert
      expect(mockInfoClientHttp.candleSnapshot).toHaveBeenCalledWith({
        coin: 'ETH', // SDK uses 'coin' terminology
        interval: '5m',
        startTime: expect.any(Number),
        endTime: expect.any(Number),
      });

      // Verify time range calculation
      const callArgs = mockInfoClientHttp.candleSnapshot.mock.calls[0][0];
      const timeDiff = callArgs.endTime - callArgs.startTime;
      const expectedTimeDiff = 50 * 5 * 60 * 1000; // 50 intervals * 5 minutes * 60 seconds * 1000ms
      expect(timeDiff).toBe(expectedTimeDiff);
    });

    it('handles different interval formats', async () => {
      // Arrange
      const testCases = [
        { interval: CandlePeriod.ThreeMinutes, expected: 180000 }, // 3 minutes = 3 * 60 * 1000
        { interval: CandlePeriod.OneHour, expected: 3600000 },
        { interval: CandlePeriod.OneDay, expected: 86400000 },
      ];

      for (const { interval, expected } of testCases) {
        const mockResponse: any[] = [];

        // Reset mock before each iteration
        vi.clearAllMocks();
        mockInfoClientHttp.candleSnapshot = vi
          .fn()
          .mockResolvedValue(mockResponse);

        // Act
        await service.fetchHistoricalCandles({
          symbol: 'BTC',
          interval,
          limit: 10,
        });

        // Assert
        const callArgs = mockInfoClientHttp.candleSnapshot.mock.calls[0][0];
        const timeDiff = callArgs.endTime - callArgs.startTime;
        expect(timeDiff).toBe(10 * expected);
      }
    });

    it('uses testnet endpoint when in testnet mode', async () => {
      // Arrange
      const testnetService = new HyperLiquidClientService(mockDeps, {
        isTestnet: true,
      });
      await testnetService.initialize(mockWallet);

      const mockResponse: any[] = [];

      mockInfoClientHttp.candleSnapshot = vi
        .fn()
        .mockResolvedValue(mockResponse);

      // Act
      await testnetService.fetchHistoricalCandles({
        symbol: 'BTC',
        interval: '1h' as ValidCandleInterval,
        limit: 100,
      });

      // Assert
      expect(mockInfoClientHttp.candleSnapshot).toHaveBeenCalled();
      // The testnet configuration is handled in the service initialization
    });

    it('throws error when service not initialized', async () => {
      // Arrange
      const uninitializedService = new HyperLiquidClientService(mockDeps);

      // Act & Assert
      await expect(
        uninitializedService.fetchHistoricalCandles({
          symbol: 'BTC',
          interval: '1h' as ValidCandleInterval,
          limit: 100,
        }),
      ).rejects.toThrow('CLIENT_NOT_INITIALIZED');
    });

    it('uses HTTP transport instead of WebSocket for historical fetches (TAT-2954)', async () => {
      // Arrange
      const mockResponse = [
        { t: 1700000000000, o: 50000, h: 51000, l: 49000, c: 50500, v: 100 },
      ];
      mockInfoClientHttp.candleSnapshot = vi
        .fn()
        .mockResolvedValue(mockResponse);

      // Spy on getInfoClient to verify useHttp option
      const getInfoClientSpy = vi.spyOn(service, 'getInfoClient');

      // Act
      await service.fetchHistoricalCandles({
        symbol: 'BTC',
        interval: '1h' as ValidCandleInterval,
        limit: 100,
      });

      // Assert — HTTP transport used, not WebSocket
      expect(getInfoClientSpy).toHaveBeenCalledWith({ useHttp: true });
      expect(mockInfoClientHttp.candleSnapshot).toHaveBeenCalled();

      getInfoClientSpy.mockRestore();
    });
  });

  describe('fetchHistoricalOrders', () => {
    const userAddress = '0x1234567890123456789012345678901234567890' as const;

    beforeEach(async () => {
      await service.initialize(mockWallet);
      vi.clearAllMocks();
      resetPerpsRestCacheForTests();
    });

    it('fetches historical orders and coalesces concurrent calls', async () => {
      const mockOrders = [{ order: { oid: 1 } }];
      mockInfoClientWs.historicalOrders.mockResolvedValue(mockOrders);

      const [a, b] = await Promise.all([
        service.fetchHistoricalOrders(userAddress),
        service.fetchHistoricalOrders(userAddress),
      ]);

      expect(a).toEqual(mockOrders);
      expect(b).toEqual(mockOrders);
      // Coalesce ensures only one underlying REST call
      expect(mockInfoClientWs.historicalOrders).toHaveBeenCalledTimes(1);
    });

    it('bypasses coalesce cache when forceRefresh is true', async () => {
      const mockOrders = [{ order: { oid: 1 } }];
      mockInfoClientWs.historicalOrders.mockResolvedValue(mockOrders);

      // First call populates cache
      await service.fetchHistoricalOrders(userAddress);
      // Second call with forceRefresh should bypass cache
      await service.fetchHistoricalOrders(userAddress, { forceRefresh: true });

      expect(mockInfoClientWs.historicalOrders).toHaveBeenCalledTimes(2);
    });

    it('distinguishes missing history from an explicit empty list', async () => {
      mockInfoClientWs.historicalOrders
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce([]);

      await expect(service.fetchHistoricalOrders(userAddress)).rejects.toThrow(
        'Hyperliquid returned no historical order list',
      );
      expect(await service.fetchHistoricalOrders(userAddress)).toStrictEqual(
        [],
      );
    });
  });

  describe('public trades', () => {
    const sdkTrade = {
      coin: 'BTC',
      side: 'B',
      px: '50000',
      sz: '0.1',
      time: 1700000000000,
      hash: '0xabc',
      tid: 7,
      users: ['0x1', '0x2'],
    };

    beforeEach(async () => {
      await service.initialize(mockWallet);
      vi.clearAllMocks();
    });

    it('reads recent trades for the coin over HTTP', async () => {
      (mockInfoClientHttp as any).recentTrades = vi
        .fn()
        .mockResolvedValue([sdkTrade]);

      const trades = await service.fetchRecentTrades('BTC');

      expect((mockInfoClientHttp as any).recentTrades).toHaveBeenCalledWith({
        coin: 'BTC',
      });
      expect(trades).toStrictEqual([sdkTrade]);
    });

    it('throws when the service is not initialized', () => {
      const uninitializedService = new HyperLiquidClientService(mockDeps);

      expect(() =>
        uninitializedService.subscribeToTrades({
          symbol: 'BTC',
          callback: vi.fn(),
        }),
      ).toThrow('CLIENT_NOT_INITIALIZED');
    });

    it('throws when the subscription client is unavailable', async () => {
      const serviceWithNoSubClient = new HyperLiquidClientService(mockDeps);
      await serviceWithNoSubClient.initialize(mockWallet);
      vi.spyOn(serviceWithNoSubClient, 'getSubscriptionClient').mockReturnValue(
        undefined,
      );

      expect(() =>
        serviceWithNoSubClient.subscribeToTrades({
          symbol: 'BTC',
          callback: vi.fn(),
        }),
      ).toThrow('SUBSCRIPTION_CLIENT_NOT_AVAILABLE');
    });

    it('forwards each batch until cleanup, then closes the subscription once', async () => {
      const mockUnsubscribe = vi.fn().mockResolvedValue(undefined);
      let listener: ((trades: unknown[]) => void) | undefined;
      (mockSubscriptionClient as any).trades = vi.fn(
        (_params: unknown, onTrades: (trades: unknown[]) => void) => {
          listener = onTrades;
          return Promise.resolve({ unsubscribe: mockUnsubscribe });
        },
      );
      const callback = vi.fn();

      const unsubscribe = service.subscribeToTrades({
        symbol: 'BTC',
        callback,
      });
      listener?.([sdkTrade]);
      unsubscribe();
      unsubscribe();
      listener?.([sdkTrade]);
      await vi.advanceTimersByTimeAsync(0);

      expect((mockSubscriptionClient as any).trades).toHaveBeenCalledWith(
        { coin: 'BTC' },
        expect.any(Function),
        { onError: expect.any(Function) },
      );
      expect(callback.mock.calls).toStrictEqual([[[sdkTrade]]]);
      expect(mockUnsubscribe).toHaveBeenCalledTimes(1);
    });

    it('logs an unsubscribe failure other than Already unsubscribed', async () => {
      (mockSubscriptionClient as any).trades = vi.fn().mockResolvedValue({
        unsubscribe: vi.fn().mockRejectedValue(new Error('socket broken')),
      });
      vi.mocked(mockDeps.logger.error).mockClear();

      const unsubscribe = service.subscribeToTrades({
        symbol: 'BTC',
        callback: vi.fn(),
      });
      await vi.advanceTimersByTimeAsync(0);
      unsubscribe();
      await vi.advanceTimersByTimeAsync(0);

      expect(mockDeps.logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'socket broken' }),
        expect.objectContaining({
          context: expect.objectContaining({
            name: 'websocket_unsubscription',
          }),
        }),
      );
    });

    it('does not log an Already unsubscribed failure', async () => {
      (mockSubscriptionClient as any).trades = vi.fn().mockResolvedValue({
        unsubscribe: vi
          .fn()
          .mockRejectedValue(new Error('Already unsubscribed from trades')),
      });
      vi.mocked(mockDeps.logger.error).mockClear();

      const unsubscribe = service.subscribeToTrades({
        symbol: 'BTC',
        callback: vi.fn(),
      });
      await vi.advanceTimersByTimeAsync(0);
      unsubscribe();
      await vi.advanceTimersByTimeAsync(0);

      expect(mockDeps.logger.error).not.toHaveBeenCalled();
    });

    it('reports a failure to open the subscription to onError', async () => {
      (mockSubscriptionClient as any).trades = vi
        .fn()
        .mockRejectedValue(new Error('subscribe refused'));
      const onError = vi.fn();

      service.subscribeToTrades({ symbol: 'BTC', callback: vi.fn(), onError });
      await vi.advanceTimersByTimeAsync(0);

      expect(onError).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'subscribe refused' }),
      );
    });

    it('does not report an open failure after cleanup', async () => {
      (mockSubscriptionClient as any).trades = vi
        .fn()
        .mockRejectedValue(new Error('subscribe refused'));
      const onError = vi.fn();

      const unsubscribe = service.subscribeToTrades({
        symbol: 'BTC',
        callback: vi.fn(),
        onError,
      });
      unsubscribe();
      await vi.advanceTimersByTimeAsync(0);

      expect(onError).not.toHaveBeenCalled();
    });
  });

  describe('subscribeToCandles', () => {
    beforeEach(async () => {
      await service.initialize(mockWallet);
      vi.clearAllMocks();
    });

    it('throws error when service not initialized', () => {
      // Arrange
      const uninitializedService = new HyperLiquidClientService(mockDeps);

      // Act & Assert
      expect(() =>
        uninitializedService.subscribeToCandles({
          symbol: 'BTC',
          interval: '1h' as ValidCandleInterval,
          callback: vi.fn(),
        }),
      ).toThrow('CLIENT_NOT_INITIALIZED');
    });

    it('throws error when subscription client unavailable', async () => {
      // Arrange
      const serviceWithNoSubClient = new HyperLiquidClientService(mockDeps);
      await serviceWithNoSubClient.initialize(mockWallet);
      // Mock public getter to return undefined
      vi.spyOn(serviceWithNoSubClient, 'getSubscriptionClient').mockReturnValue(
        undefined,
      );

      // Act & Assert
      expect(() =>
        serviceWithNoSubClient.subscribeToCandles({
          symbol: 'BTC',
          interval: '1h' as ValidCandleInterval,
          callback: vi.fn(),
        }),
      ).toThrow('SUBSCRIPTION_CLIENT_NOT_AVAILABLE');
    });

    it('fetches historical data and setup WebSocket subscription', async () => {
      // Arrange
      const mockHistoricalData = [
        {
          t: 1700000000000,
          o: 50000,
          h: 51000,
          l: 49000,
          c: 50500,
          v: 100,
        },
        {
          t: 1700003600000,
          o: 50500,
          h: 52000,
          l: 50000,
          c: 51500,
          v: 120,
        },
      ];

      mockInfoClientHttp.candleSnapshot = vi
        .fn()
        .mockResolvedValue(mockHistoricalData);

      const mockUnsubscribe = vi.fn();
      const mockCandleSubscription = Promise.resolve({
        unsubscribe: mockUnsubscribe,
      });
      (mockSubscriptionClient as any).candle = vi
        .fn()
        .mockReturnValue(mockCandleSubscription);

      const callback = vi.fn();

      // Act
      const unsubscribe = service.subscribeToCandles({
        symbol: 'BTC',
        interval: '1h' as ValidCandleInterval,
        callback,
      });

      // Wait for async operations
      await vi.advanceTimersByTimeAsync(100);

      // Assert - should have fetched historical data (SDK uses 'coin' terminology)
      // Signal is intentionally dropped inside the coalesced fetch path.
      expect(mockInfoClientHttp.candleSnapshot).toHaveBeenCalledWith(
        expect.objectContaining({
          coin: 'BTC',
          interval: '1h',
        }),
      );

      // Assert - callback invoked with historical data
      expect(callback).toHaveBeenCalledWith(
        expect.objectContaining({
          symbol: 'BTC',
          interval: '1h',
          candles: expect.arrayContaining([
            expect.objectContaining({
              time: 1700000000000,
              open: '50000',
              high: '51000',
              low: '49000',
              close: '50500',
              volume: '100',
            }),
          ]),
        }),
      );

      // Assert - WebSocket subscription created
      expect((mockSubscriptionClient as any).candle).toHaveBeenCalled();

      // Assert - unsubscribe function returned
      expect(typeof unsubscribe).toBe('function');
    });

    it('transforms historical candle data correctly', async () => {
      // Arrange
      const mockHistoricalData = [
        {
          t: 1700000000000,
          o: 50000.5,
          h: 51000.75,
          l: 49000.25,
          c: 50500.5,
          v: 100.123,
        },
      ];

      mockInfoClientHttp.candleSnapshot = vi
        .fn()
        .mockResolvedValue(mockHistoricalData);

      (mockSubscriptionClient as any).candle = vi
        .fn()
        .mockResolvedValue({ unsubscribe: vi.fn() });

      const callback = vi.fn();

      // Act
      service.subscribeToCandles({
        symbol: 'BTC',
        interval: '1h' as ValidCandleInterval,
        callback,
      });

      await vi.advanceTimersByTimeAsync(100);

      // Assert - numbers converted to strings
      expect(callback).toHaveBeenCalledWith(
        expect.objectContaining({
          candles: [
            {
              time: 1700000000000,
              open: '50000.5',
              high: '51000.75',
              low: '49000.25',
              close: '50500.5',
              volume: '100.123',
            },
          ],
        }),
      );
    });

    it('handles WebSocket updates for existing candle', async () => {
      // Arrange
      const mockHistoricalData = [
        {
          t: 1700000000000,
          o: 50000,
          h: 51000,
          l: 49000,
          c: 50500,
          v: 100,
        },
      ];

      mockInfoClientHttp.candleSnapshot = vi
        .fn()
        .mockResolvedValue(mockHistoricalData);

      let wsCallback: any;
      (mockSubscriptionClient as any).candle = vi
        .fn()
        .mockImplementation((_params, callback) => {
          wsCallback = callback;
          return Promise.resolve({ unsubscribe: vi.fn() });
        });

      const callback = vi.fn();

      // Act
      service.subscribeToCandles({
        symbol: 'BTC',
        interval: '1h' as ValidCandleInterval,
        callback,
      });

      await vi.advanceTimersByTimeAsync(100);

      // Clear previous callback invocations
      callback.mockClear();

      // Simulate WebSocket update for existing candle (same timestamp)
      const updatedCandle = {
        t: 1700000000000, // Same timestamp
        o: 50000,
        h: 51500, // Updated high
        l: 49000,
        c: 51000, // Updated close
        v: 150, // Updated volume
      };

      wsCallback(updatedCandle);

      // Assert - callback invoked with updated candle
      expect(callback).toHaveBeenCalledWith(
        expect.objectContaining({
          candles: [
            {
              time: 1700000000000,
              open: '50000',
              high: '51500',
              low: '49000',
              close: '51000',
              volume: '150',
            },
          ],
        }),
      );
    });

    it('handles WebSocket updates for new candle', async () => {
      // Arrange
      const mockHistoricalData = [
        {
          t: 1700000000000,
          o: 50000,
          h: 51000,
          l: 49000,
          c: 50500,
          v: 100,
        },
      ];

      mockInfoClientHttp.candleSnapshot = vi
        .fn()
        .mockResolvedValue(mockHistoricalData);

      let wsCallback: any;
      (mockSubscriptionClient as any).candle = vi
        .fn()
        .mockImplementation((_params, callback) => {
          wsCallback = callback;
          return Promise.resolve({ unsubscribe: vi.fn() });
        });

      const callback = vi.fn();

      // Act
      service.subscribeToCandles({
        symbol: 'BTC',
        interval: '1h' as ValidCandleInterval,
        callback,
      });

      await vi.advanceTimersByTimeAsync(100);

      // Clear previous callback invocations
      callback.mockClear();

      // Simulate WebSocket update for new candle (different timestamp)
      const newCandle = {
        t: 1700003600000, // Different timestamp
        o: 50500,
        h: 52000,
        l: 50000,
        c: 51500,
        v: 120,
      };

      wsCallback(newCandle);

      // Assert - callback invoked with appended candle
      expect(callback).toHaveBeenCalledWith(
        expect.objectContaining({
          candles: [
            {
              time: 1700000000000,
              open: '50000',
              high: '51000',
              low: '49000',
              close: '50500',
              volume: '100',
            },
            {
              time: 1700003600000,
              open: '50500',
              high: '52000',
              low: '50000',
              close: '51500',
              volume: '120',
            },
          ],
        }),
      );
    });

    it('creates immutable candles array for React re-renders', async () => {
      // Arrange
      const mockHistoricalData = [
        {
          t: 1700000000000,
          o: 50000,
          h: 51000,
          l: 49000,
          c: 50500,
          v: 100,
        },
      ];

      mockInfoClientHttp.candleSnapshot = vi
        .fn()
        .mockResolvedValue(mockHistoricalData);

      let wsCallback: any;
      (mockSubscriptionClient as any).candle = vi
        .fn()
        .mockImplementation((_params, callback) => {
          wsCallback = callback;
          return Promise.resolve({ unsubscribe: vi.fn() });
        });

      const callback = vi.fn();

      // Act
      service.subscribeToCandles({
        symbol: 'BTC',
        interval: '1h' as ValidCandleInterval,
        callback,
      });

      await vi.advanceTimersByTimeAsync(100);

      const firstCallCandles = callback.mock.calls[0][0].candles;

      // Simulate WebSocket update
      wsCallback({
        t: 1700000000000,
        o: 50000,
        h: 51500,
        l: 49000,
        c: 51000,
        v: 150,
      });

      const secondCallCandles = callback.mock.calls[1][0].candles;

      // Assert - different array references (immutable)
      expect(firstCallCandles).not.toBe(secondCallCandles);
    });

    it('handles empty historical data', async () => {
      // Arrange
      mockInfoClientHttp.candleSnapshot = vi.fn().mockResolvedValue([]);

      (mockSubscriptionClient as any).candle = vi
        .fn()
        .mockResolvedValue({ unsubscribe: vi.fn() });

      const callback = vi.fn();

      // Act
      service.subscribeToCandles({
        symbol: 'BTC',
        interval: '1h' as ValidCandleInterval,
        callback,
      });

      await vi.advanceTimersByTimeAsync(100);

      // Assert - callback invoked with empty candles
      expect(callback).toHaveBeenCalledWith({
        symbol: 'BTC',
        interval: '1h',
        candles: [],
      });
    });

    it('invokes unsubscribe when cleanup function called', async () => {
      // Arrange
      mockInfoClientHttp.candleSnapshot = vi.fn().mockResolvedValue([]);

      const mockWsUnsubscribe = vi.fn();
      (mockSubscriptionClient as any).candle = vi
        .fn()
        .mockResolvedValue({ unsubscribe: mockWsUnsubscribe });

      const callback = vi.fn();

      // Act
      const unsubscribe = service.subscribeToCandles({
        symbol: 'BTC',
        interval: '1h' as ValidCandleInterval,
        callback,
      });

      // Wait for subscription to complete
      await vi.advanceTimersByTimeAsync(100);

      // Call unsubscribe
      unsubscribe();

      // Assert - WebSocket unsubscribe called
      expect(mockWsUnsubscribe).toHaveBeenCalled();
    });

    it('handles unsubscribe before WebSocket established', async () => {
      // Arrange - delay the promise resolution to simulate slow network
      let resolveSnapshot: (value: any) => void = () => {
        /* noop */
      };
      const delayedPromise = new Promise((resolve) => {
        resolveSnapshot = resolve;
      });

      mockInfoClientHttp.candleSnapshot = vi
        .fn()
        .mockReturnValue(delayedPromise);

      const mockCandleSubscription = vi.fn();
      (mockSubscriptionClient as any).candle = mockCandleSubscription;

      const callback = vi.fn();

      // Act - subscribe and immediately unsubscribe
      const unsubscribe = service.subscribeToCandles({
        symbol: 'BTC',
        interval: '1h' as ValidCandleInterval,
        callback,
      });

      // Call unsubscribe immediately before WebSocket establishes
      expect(() => unsubscribe()).not.toThrow();

      // Now resolve the snapshot to let the async chain continue
      resolveSnapshot([]);

      // Wait for async operations to complete
      await vi.advanceTimersByTimeAsync(100);

      // Assert - WebSocket subscription should not be created because
      // we already unsubscribed before the async chain completed
      expect(mockCandleSubscription).not.toHaveBeenCalled();
      expect(callback).not.toHaveBeenCalled(); // Callback should not be invoked after unsubscribe
    });

    it('suppresses error when cleanup aborts in-flight REST call', async () => {
      // Arrange - make snapshot reject with abort error
      const abortError = new Error('AbortError');
      abortError.name = 'AbortError';
      mockInfoClientHttp.candleSnapshot = vi.fn().mockRejectedValue(abortError);

      const onError = vi.fn();
      const callback = vi.fn();

      // Act - subscribe then immediately unsubscribe (triggers abort)
      const unsubscribe = service.subscribeToCandles({
        symbol: 'BTC',
        interval: '1h' as ValidCandleInterval,
        callback,
        onError,
      });

      unsubscribe();

      // Wait for async rejection to propagate
      await vi.advanceTimersByTimeAsync(100);

      // Assert - error suppressed (abort is intentional), callback not invoked
      expect(onError).not.toHaveBeenCalled();
      expect(callback).not.toHaveBeenCalled();
    });

    it('cleans up WebSocket when unsubscribed during subscription establishment', async () => {
      // Arrange - fast snapshot, slow WebSocket subscription
      mockInfoClientHttp.candleSnapshot = vi.fn().mockResolvedValue([]);

      let resolveWsSubscription: (value: any) => void = () => {
        /* noop */
      };
      const delayedWsPromise = new Promise((resolve) => {
        resolveWsSubscription = resolve;
      });

      const mockWsUnsubscribe = vi.fn();
      (mockSubscriptionClient as any).candle = vi
        .fn()
        .mockReturnValue(delayedWsPromise);

      const callback = vi.fn();

      // Act - subscribe
      const unsubscribe = service.subscribeToCandles({
        symbol: 'BTC',
        interval: '1h' as ValidCandleInterval,
        callback,
      });

      // Wait for snapshot to complete
      await vi.advanceTimersByTimeAsync(50);

      // Unsubscribe while WebSocket is still being established
      unsubscribe();

      // Now resolve the WebSocket subscription
      resolveWsSubscription({ unsubscribe: mockWsUnsubscribe });

      // Wait for async cleanup to complete
      await vi.advanceTimersByTimeAsync(100);

      // Assert - WebSocket should be cleaned up immediately after establishing
      expect(mockWsUnsubscribe).toHaveBeenCalled();
    });

    it('consumes a rejected unsubscribe after the subscription resolves', async () => {
      mockInfoClientHttp.candleSnapshot = vi.fn().mockResolvedValue([]);
      const unsubscribeError = new Error('Unsubscribe request failed');
      const mockWsUnsubscribe = vi.fn().mockRejectedValue(unsubscribeError);
      const unhandledRejectionListener = vi.fn();
      process.on('unhandledRejection', unhandledRejectionListener);
      (mockSubscriptionClient as any).candle = vi
        .fn()
        .mockResolvedValue({ unsubscribe: mockWsUnsubscribe });

      const unsubscribe = service.subscribeToCandles({
        symbol: 'BTC',
        interval: '1h' as ValidCandleInterval,
        callback: vi.fn(),
      });
      await vi.advanceTimersByTimeAsync(100);
      mockDeps.logger.error.mockClear();

      unsubscribe();
      await vi.advanceTimersByTimeAsync(100);
      process.off('unhandledRejection', unhandledRejectionListener);

      expect(unhandledRejectionListener).not.toHaveBeenCalled();
      expect(mockDeps.logger.error).toHaveBeenCalledWith(
        unsubscribeError,
        expect.objectContaining({
          context: expect.objectContaining({
            name: 'websocket_unsubscription',
          }),
        }),
      );
    });

    it('treats an Already unsubscribed rejection as idempotent during late cleanup', async () => {
      mockInfoClientHttp.candleSnapshot = vi.fn().mockResolvedValue([]);
      let resolveWsSubscription: (value: any) => void = () => {
        // Intentionally empty until the test captures the resolver.
      };
      const delayedWsPromise = new Promise((resolve) => {
        resolveWsSubscription = resolve;
      });
      const mockWsUnsubscribe = vi
        .fn()
        .mockRejectedValue(new Error('Already unsubscribed from candle feed'));
      const unhandledRejectionListener = vi.fn();
      process.on('unhandledRejection', unhandledRejectionListener);
      (mockSubscriptionClient as any).candle = vi
        .fn()
        .mockReturnValue(delayedWsPromise);

      const unsubscribe = service.subscribeToCandles({
        symbol: 'BTC',
        interval: '1h' as ValidCandleInterval,
        callback: vi.fn(),
      });
      await vi.advanceTimersByTimeAsync(50);
      unsubscribe();
      mockDeps.logger.error.mockClear();

      resolveWsSubscription({ unsubscribe: mockWsUnsubscribe });
      await vi.advanceTimersByTimeAsync(100);
      process.off('unhandledRejection', unhandledRejectionListener);

      expect(mockWsUnsubscribe).toHaveBeenCalledTimes(1);
      expect(unhandledRejectionListener).not.toHaveBeenCalled();
      expect(mockDeps.logger.error).not.toHaveBeenCalled();
    });
  });

  describe('Reconnection and Terminate Event', () => {
    afterEach(() => {
      // Restore default mock implementations that may have been changed by tests
      const { WebSocketTransport } = hyperliquidModule as unknown as Record<
        string,
        Mock
      >;
      (WebSocketTransport as Mock).mockImplementation(function () {
        return mockWsTransport;
      });
      mockWsTransportReady.mockResolvedValue(undefined);
    });

    it('sets reconnection callback', () => {
      const callback = vi.fn().mockResolvedValue(undefined);

      service.setOnReconnectCallback(callback);

      // Callback is stored internally, verify it can be set without error
      expect(() => service.setOnReconnectCallback(callback)).not.toThrow();
    });

    it('sets terminate callback', () => {
      const callback = vi.fn();

      service.setOnTerminateCallback(callback);

      // Callback is stored internally, verify it can be set without error
      expect(() => service.setOnTerminateCallback(callback)).not.toThrow();
    });

    it('clears terminate callback when set to null', () => {
      const callback = vi.fn();

      service.setOnTerminateCallback(callback);
      service.setOnTerminateCallback(null);

      // Callback should be cleared without error
      expect(() => service.setOnTerminateCallback(null)).not.toThrow();
    });

    it('registers terminate event listener on WebSocket transport', () => {
      service.initialize(mockWallet);

      // Verify that addEventListener was called with 'terminate'
      expect(mockSocket.addEventListener).toHaveBeenCalledWith(
        'terminate',
        expect.any(Function),
      );
    });

    describe('keepalive latency', () => {
      /**
       * Fire every socket listener the service registered for an event.
       *
       * @param type - Event type.
       * @returns A function that fires them with an event.
       */
      const socketListener =
        (type: string) =>
        (event: { data?: unknown }): void => {
          for (const [eventType, listener] of mockSocket.addEventListener.mock
            .calls) {
            if (eventType === type) {
              (listener as (fired: { data?: unknown }) => void)(event);
            }
          }
        };

      beforeEach(() => {
        vi.useFakeTimers({ now: 1_000 });
      });

      afterEach(() => {
        vi.useRealTimers();
      });

      it('measures the SDK ping to the pong, with no timer of its own', () => {
        service.initialize(mockWallet);
        const listener = vi.fn();
        service.subscribeToLatency(listener);
        const timersAfterInit = vi.getTimerCount();

        mockWsTransport.socket.send('{"method":"ping"}');
        vi.setSystemTime(1_042);
        socketListener('message')({ data: '{"channel":"pong"}' });

        expect(listener.mock.calls).toStrictEqual([[42]]);
        expect(vi.getTimerCount()).toBe(timersAfterInit);
      });

      it('is not moved by a wall clock step between ping and pong', () => {
        service.initialize(mockWallet);
        const listener = vi.fn();
        service.subscribeToLatency(listener);
        vi.mocked(mockDeps.performance.now)
          .mockReturnValueOnce(500)
          .mockReturnValueOnce(542);

        mockWsTransport.socket.send('{"method":"ping"}');
        vi.setSystemTime(0);
        socketListener('message')({ data: '{"channel":"pong"}' });

        expect(listener.mock.calls).toStrictEqual([[42]]);
      });

      it('replays no measurement of a connection that closed or was replaced', async () => {
        service.initialize(mockWallet);
        const measure = (): void => {
          mockWsTransport.socket.send('{"method":"ping"}');
          socketListener('message')({ data: '{"channel":"pong"}' });
        };
        measure();
        socketListener('close')({});
        const afterClose = vi.fn();
        service.subscribeToLatency(afterClose);

        measure();
        await service.disconnect();
        service.initialize(mockWallet);
        const afterReplace = vi.fn();
        service.subscribeToLatency(afterReplace);

        expect(afterClose.mock.calls).toStrictEqual([[0]]);
        expect(afterReplace).not.toHaveBeenCalled();
      });

      it('replays the last measurement to a new listener and stops after unsubscribe', () => {
        service.initialize(mockWallet);
        mockWsTransport.socket.send('{"method":"ping"}');
        vi.setSystemTime(1_030);
        socketListener('message')({ data: '{"channel":"pong"}' });

        const listener = vi.fn();
        const unsubscribe = service.subscribeToLatency(listener);
        unsubscribe();
        mockWsTransport.socket.send('{"method":"ping"}');
        socketListener('message')({ data: '{"channel":"pong"}' });

        expect(listener.mock.calls).toStrictEqual([[30]]);
      });

      it('ignores other frames, and a pong after the socket closed', () => {
        service.initialize(mockWallet);
        const listener = vi.fn();
        service.subscribeToLatency(listener);

        mockWsTransport.socket.send('{"method":"post"}');
        socketListener('message')({ data: '{"channel":"pong"}' });
        mockWsTransport.socket.send('{"method":"ping"}');
        socketListener('message')({ data: '{"channel":"allMids"}' });
        socketListener('close')({});
        socketListener('message')({ data: '{"channel":"pong"}' });

        expect(listener).not.toHaveBeenCalled();
      });

      it('waits for the pong channel while a keepalive is pending', () => {
        service.initialize(mockWallet);
        const listener = vi.fn();
        service.subscribeToLatency(listener);
        mockWsTransport.socket.send('{"method":"ping"}');

        vi.setSystemTime(1_010);
        socketListener('message')({
          data: '{"channel":"trades","data":{"coin":"pong"}}',
        });
        socketListener('message')({ data: '{"channel":"pong"' });
        socketListener('message')({ data: '"pong"' });
        expect(listener).not.toHaveBeenCalled();

        vi.setSystemTime(1_042);
        socketListener('message')({ data: '{"channel":"pong"}' });
        expect(listener.mock.calls).toStrictEqual([[42]]);
      });
    });

    describe('connection epoch', () => {
      /**
       * Fire the raw socket close handler the service registered.
       */
      const fireSocketClose = () => {
        const closeHandler = mockSocket.addEventListener.mock.calls.find(
          (call: unknown[]) => call[0] === 'close',
        )?.[1] as (event: Event) => void;

        expect(closeHandler).toBeDefined();
        closeHandler({} as Event);
      };

      it('registers a close listener on the WebSocket transport', () => {
        service.initialize(mockWallet);

        // Attached once at transport creation. rews listeners survive
        // reconnections, so this observes every later close — including the
        // SDK's own automatic reconnects, which fire no other callback.
        expect(mockSocket.addEventListener).toHaveBeenCalledWith(
          'close',
          expect.any(Function),
        );
      });

      it('starts at a non-zero epoch so an unstamped default never matches', () => {
        service.initialize(mockWallet);

        expect(service.getConnectionEpoch()).toBeGreaterThan(0);
      });

      it('advances the epoch on every raw socket close', () => {
        service.initialize(mockWallet);
        const initial = service.getConnectionEpoch();

        fireSocketClose();
        const afterFirst = service.getConnectionEpoch();
        expect(afterFirst).not.toBe(initial);

        // An SDK automatic reconnect can close more than once; each retires the
        // previous epoch rather than toggling between two values.
        fireSocketClose();
        expect(service.getConnectionEpoch()).not.toBe(afterFirst);
        expect(service.getConnectionEpoch()).not.toBe(initial);
      });

      it('does not advance the epoch while the socket stays open', () => {
        service.initialize(mockWallet);
        const initial = service.getConnectionEpoch();

        // No close event: a webData3 retry or any other same-connection work
        // must leave cached per-connection data valid.
        expect(service.getConnectionEpoch()).toBe(initial);
      });

      it('retires the epoch when the transport is discarded, without waiting for close', async () => {
        // Teardown is asynchronous: the socket's own close may arrive long
        // after the transport is gone, or never. Discarding the transport must
        // retire the epoch by itself, or data cached against the dead
        // connection would keep reading as live.
        service.initialize(mockWallet);
        const initial = service.getConnectionEpoch();

        await service.disconnect();

        expect(service.getConnectionEpoch()).not.toBe(initial);
      });

      it('ignores a delayed close from a transport that has been replaced', async () => {
        // The close listener is bound to the transport it was attached to. A
        // retired transport can still emit close after teardown; acting on it
        // would retire the CURRENT connection's epoch and discard live
        // positions for a connection that is perfectly healthy.
        await service.initialize(mockWallet);

        // Capture the first transport's close handler, then discard it.
        const staleCloseHandler = mockSocket.addEventListener.mock.calls.find(
          (call: unknown[]) => call[0] === 'close',
        )?.[1] as (event: Event) => void;
        expect(staleCloseHandler).toBeDefined();

        await service.disconnect();

        // Production creates a NEW transport on reconnect; the shared mock
        // returns a singleton, which would make the stale handler
        // indistinguishable from the live one.
        const replacementSocket = {
          send: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        };
        const { WebSocketTransport } = hyperliquidModule as unknown as Record<
          string,
          Mock
        >;
        (WebSocketTransport as Mock).mockImplementationOnce(function () {
          return {
            url: 'ws://mock-2',
            close: vi.fn().mockResolvedValue(undefined),
            ready: vi.fn().mockResolvedValue(undefined),
            socket: replacementSocket,
          };
        });

        await service.initialize(mockWallet);
        const currentEpoch = service.getConnectionEpoch();

        // The dead transport's socket finally reports its close
        staleCloseHandler({} as Event);

        expect(service.getConnectionEpoch()).toBe(currentEpoch);
      });

      it('notifies subscribeToConnectionEpoch listeners on socket close and transport retirement until unsubscribed', async () => {
        service.initialize(mockWallet);
        const epochs: number[] = [];
        const throwing = vi.fn(() => {
          throw new Error('listener boom');
        });
        const unsubThrowing = service.subscribeToConnectionEpoch(throwing);
        const unsub = service.subscribeToConnectionEpoch((nextEpoch) => {
          epochs.push(nextEpoch);
        });

        expect(epochs).toStrictEqual([]);

        vi.mocked(mockDeps.logger.error).mockClear();
        fireSocketClose();
        const afterClose = service.getConnectionEpoch();
        expect(epochs).toStrictEqual([afterClose]);
        expect(throwing).toHaveBeenCalledTimes(1);
        expect(mockDeps.logger.error).toHaveBeenCalledWith(
          expect.objectContaining({ message: 'listener boom' }),
          expect.objectContaining({
            context: expect.objectContaining({
              name: 'HyperLiquidClientService.notifyConnectionEpochListeners',
              data: { connectionEpoch: afterClose },
            }),
          }),
        );

        await service.disconnect();
        const afterDisconnect = service.getConnectionEpoch();
        expect(epochs).toStrictEqual([afterClose, afterDisconnect]);

        unsub();
        unsubThrowing();

        await service.initialize(mockWallet);
        fireSocketClose();
        expect(epochs).toStrictEqual([afterClose, afterDisconnect]);
      });
    });

    it('calls terminate callback when terminate event is fired', () => {
      const terminateCallback = vi.fn();
      service.initialize(mockWallet);
      service.setOnTerminateCallback(terminateCallback);

      // Get the terminate event handler that was registered
      const terminateHandler = mockSocket.addEventListener.mock.calls.find(
        (call: unknown[]) => call[0] === 'terminate',
      )?.[1] as (event: Event) => void;

      expect(terminateHandler).toBeDefined();

      // Simulate terminate event with error detail
      const mockEvent = {
        detail: { code: 1006 },
      } as unknown as Event;

      terminateHandler(mockEvent);

      // Verify callback was called with an error
      expect(terminateCallback).toHaveBeenCalledWith(expect.any(Error));
      expect(terminateCallback.mock.calls[0][0].message).toContain(
        'WebSocket terminated',
      );
    });

    it('calls terminate callback with Error instance when detail is Error', () => {
      const terminateCallback = vi.fn();
      service.initialize(mockWallet);
      service.setOnTerminateCallback(terminateCallback);

      // Get the terminate event handler
      const terminateHandler = mockSocket.addEventListener.mock.calls.find(
        (call: unknown[]) => call[0] === 'terminate',
      )?.[1] as (event: Event) => void;

      // Simulate terminate event with Error detail
      const originalError = new Error('Connection failed');
      const mockEvent = {
        detail: originalError,
      } as unknown as Event;

      terminateHandler(mockEvent);

      // Verify callback was called with the original error
      expect(terminateCallback).toHaveBeenCalledWith(originalError);
    });

    it('updates connection state to DISCONNECTED when terminate event fires', async () => {
      await service.initialize(mockWallet);

      // Verify initial state is CONNECTED
      expect(service.getConnectionState()).toBe(
        WebSocketConnectionState.Connected,
      );

      // Get the terminate event handler
      const terminateHandler = mockSocket.addEventListener.mock.calls.find(
        (call: unknown[]) => call[0] === 'terminate',
      )?.[1] as (event: Event) => void;

      // Fire terminate event
      terminateHandler({ detail: { code: 1006 } } as unknown as Event);

      // Verify state changed to DISCONNECTED
      expect(service.getConnectionState()).toBe(
        WebSocketConnectionState.Disconnected,
      );
    });

    it('does not throw when terminate callback is not set', () => {
      service.initialize(mockWallet);

      // Get the terminate event handler
      const terminateHandler = mockSocket.addEventListener.mock.calls.find(
        (call: unknown[]) => call[0] === 'terminate',
      )?.[1] as (event: Event) => void;

      // Fire terminate event without setting callback
      expect(() => {
        terminateHandler({ detail: { code: 1006 } } as unknown as Event);
      }).not.toThrow();
    });

    describe('SDK reconnect of a dropped socket', () => {
      const socketHandler = (type: string) =>
        mockSocket.addEventListener.mock.calls.find(
          (call: unknown[]) => call[0] === type,
        )?.[1] as (event: Event) => void;

      afterEach(() => {
        mockSocket.terminationSignal.aborted = false;
        mockSocket.terminationSignal.reason = undefined;
      });

      it('reports connecting when the socket drops and connected when the SDK reopens it', async () => {
        await service.initialize(mockWallet);
        const listener = vi.fn();
        service.subscribeToConnectionState(listener);
        listener.mockClear();

        socketHandler('close')({} as Event);
        expect(service.getConnectionState()).toBe(
          WebSocketConnectionState.Connecting,
        );

        socketHandler('open')({} as Event);
        expect(service.getConnectionState()).toBe(
          WebSocketConnectionState.Connected,
        );
        expect(listener.mock.calls.map((call) => call[0])).toStrictEqual([
          WebSocketConnectionState.Connecting,
          WebSocketConnectionState.Connected,
        ]);
      });

      it('leaves the first open to initialize', async () => {
        const ready = createDeferred<void>();
        mockWsTransportReady.mockReturnValueOnce(ready.promise);
        const initializing = service.initialize(mockWallet);

        socketHandler('open')({} as Event);
        expect(service.getConnectionState()).toBe(
          WebSocketConnectionState.Connecting,
        );

        ready.resolve();
        await initializing;
        expect(service.getConnectionState()).toBe(
          WebSocketConnectionState.Connected,
        );
      });

      it('reports disconnected when the SDK stops retrying after a drop', async () => {
        await service.initialize(mockWallet);
        const terminateCallback = vi.fn();
        service.setOnTerminateCallback(terminateCallback);
        const listener = vi.fn();
        service.subscribeToConnectionState(listener);
        listener.mockClear();

        // The socket drops; the SDK retries and the retries close too.
        socketHandler('close')({} as Event);
        socketHandler('close')({} as Event);
        // Out of retries, rews aborts terminationSignal and then dispatches
        // its final close. It dispatches no `terminate` event.
        const reason = Object.assign(new Error('RECONNECTION_LIMIT'), {
          code: 'RECONNECTION_LIMIT',
        });
        mockSocket.terminationSignal.aborted = true;
        mockSocket.terminationSignal.reason = reason;
        socketHandler('close')({} as Event);
        socketHandler('open')({} as Event);

        expect(listener.mock.calls.map((call) => call[0])).toStrictEqual([
          WebSocketConnectionState.Connecting,
          WebSocketConnectionState.Disconnected,
        ]);
        expect(service.getConnectionState()).toBe(
          WebSocketConnectionState.Disconnected,
        );
        expect(terminateCallback).toHaveBeenCalledExactlyOnceWith(reason);
      });

      it('tears down and opens a new socket on disconnect and initialize after the SDK stops retrying', async () => {
        const { WebSocketTransport } = hyperliquidModule as unknown as Record<
          string,
          Mock
        >;
        await service.initialize(mockWallet);
        socketHandler('close')({} as Event);
        mockSocket.terminationSignal.aborted = true;
        socketHandler('close')({} as Event);
        expect(service.getConnectionState()).toBe(
          WebSocketConnectionState.Disconnected,
        );
        const transportsBefore = WebSocketTransport.mock.calls.length;
        mockWsTransport.close.mockClear();

        await service.disconnect();
        expect(mockWsTransport.close).toHaveBeenCalledOnce();
        expect(service.getSubscriptionClient()).toBeUndefined();
        expect(service.isInitialized()).toBe(false);

        mockSocket.terminationSignal.aborted = false;
        await service.initialize(mockWallet);
        expect(WebSocketTransport.mock.calls).toHaveLength(
          transportsBefore + 1,
        );
        expect(service.getConnectionState()).toBe(
          WebSocketConnectionState.Connected,
        );
      });

      it('leaves the final close of a manual reconnect to the reconnect', async () => {
        await service.initialize(mockWallet);
        const ready = createDeferred<void>();
        mockWsTransportReady.mockReturnValueOnce(ready.promise);
        const reconnecting = service.reconnect();

        mockSocket.terminationSignal.aborted = true;
        socketHandler('close')({} as Event);
        expect(service.getConnectionState()).toBe(
          WebSocketConnectionState.Connecting,
        );

        ready.reject(new Error('terminated'));
        await reconnecting;
        expect(service.getConnectionState()).toBe(
          WebSocketConnectionState.Connecting,
        );
      });
    });

    it('clears terminate callback on disconnect', async () => {
      const terminateCallback = vi.fn();
      service.initialize(mockWallet);
      service.setOnTerminateCallback(terminateCallback);

      await service.disconnect();

      // After disconnect, the callback should be cleared
      // Initialize again to get a new terminate handler
      service.initialize(mockWallet);

      // Get the new terminate event handler
      const terminateHandler = mockSocket.addEventListener.mock.calls
        .filter((call: unknown[]) => call[0] === 'terminate')
        .pop()?.[1] as (event: Event) => void;

      // Fire terminate event
      terminateHandler({ detail: { code: 1006 } } as unknown as Event);

      // Callback should NOT be called since it was cleared on disconnect
      expect(terminateCallback).not.toHaveBeenCalled();
    });
  });

  describe('Reconnection Logic', () => {
    afterEach(() => {
      // Restore default mock implementations that may have been changed by tests
      const { WebSocketTransport } = hyperliquidModule as unknown as Record<
        string,
        Mock
      >;
      (WebSocketTransport as Mock).mockImplementation(function () {
        return mockWsTransport;
      });
      mockWsTransportReady.mockResolvedValue(undefined);
    });

    it('reconnect() triggers reconnection and maintains CONNECTED state on success', async () => {
      await service.initialize(mockWallet);

      // Verify initial state is CONNECTED
      expect(service.getConnectionState()).toBe(
        WebSocketConnectionState.Connected,
      );

      // Call reconnect
      await service.reconnect();

      // After successful reconnect, state should be CONNECTED again
      expect(service.getConnectionState()).toBe(
        WebSocketConnectionState.Connected,
      );
    });

    it('reconnect() calls wsTransport.close() to cleanup existing transport', async () => {
      await service.initialize(mockWallet);
      mockWsTransport.close.mockClear();

      // Call reconnect
      await service.reconnect();

      // Verify close was called during reconnection
      expect(mockWsTransport.close).toHaveBeenCalled();
    });

    it('reconnect() creates new clients after reconnection', async () => {
      const { InfoClient, SubscriptionClient } =
        hyperliquidModule as unknown as Record<string, Mock>;
      await service.initialize(mockWallet);

      const infoClientCallsBefore = (InfoClient as Mock).mock.calls.length;
      const subscriptionClientCallsBefore = (SubscriptionClient as Mock).mock
        .calls.length;

      await service.reconnect();

      // New clients should have been created
      expect((InfoClient as Mock).mock.calls.length).toBeGreaterThan(
        infoClientCallsBefore,
      );
      expect((SubscriptionClient as Mock).mock.calls.length).toBeGreaterThan(
        subscriptionClientCallsBefore,
      );
    });

    it('reconnect() recreates exchangeClient and isInitialized() returns true', async () => {
      const { ExchangeClient, InfoClient } =
        hyperliquidModule as unknown as Record<string, Mock>;
      await service.initialize(mockWallet);

      expect(service.isInitialized()).toBe(true);

      const exchangeCallsBefore = (ExchangeClient as Mock).mock.calls.length;
      const infoCallsBefore = (InfoClient as Mock).mock.calls.length;

      await service.reconnect();

      // ExchangeClient should have been recreated with HTTP transport
      expect((ExchangeClient as Mock).mock.calls.length).toBeGreaterThan(
        exchangeCallsBefore,
      );
      // InfoClient should have additional calls (WS + HTTP fallback)
      expect((InfoClient as Mock).mock.calls.length).toBeGreaterThan(
        infoCallsBefore,
      );
      // isInitialized() must return true after reconnection
      expect(service.isInitialized()).toBe(true);
    });

    it('reconnect() skips exchangeClient when wallet was never provided', async () => {
      const { ExchangeClient } = hyperliquidModule as unknown as Record<
        string,
        Mock
      >;

      // Create a fresh service without calling initialize() — no wallet stored
      const freshService = new HyperLiquidClientService(mockDeps);
      const exchangeCallsBefore = (ExchangeClient as Mock).mock.calls.length;

      await freshService.reconnect();

      // ExchangeClient should NOT be created since no wallet params exist
      expect((ExchangeClient as Mock).mock.calls.length).toBe(
        exchangeCallsBefore,
      );
      // isInitialized() must be false — exchangeClient was never created
      expect(freshService.isInitialized()).toBe(false);
    });

    it('reports uninitialized when reconnect readiness fails', async () => {
      await service.initialize(mockWallet);
      expect(service.isInitialized()).toBe(true);

      // Clients are constructed before the transport reports ready, so a
      // rejected ready() must not leave a session that looks usable.
      mockWsTransportReady.mockRejectedValueOnce(new Error('ws never opened'));
      await service.reconnect();

      expect(service.isInitialized()).toBe(false);
      expect(service.getSubscriptionClient()).toBeUndefined();
      expect(() => service.getInfoClient()).toThrow('CLIENT_NOT_INITIALIZED');
      expect(service.getInfoClient({ useHttp: true })).toBe(mockInfoClientHttp);
      expect(service.getExchangeClient()).toBe(mockExchangeClient);
    });

    it('reports uninitialized when reconnect readiness fails after a disconnect', async () => {
      await service.initialize(mockWallet);
      await service.disconnect();

      mockWsTransportReady.mockRejectedValueOnce(new Error('ws never opened'));
      await service.reconnect();

      expect(service.isInitialized()).toBe(false);
    });

    it('does not initialize a competing subscription client during retry backoff', async () => {
      const { WebSocketTransport } = hyperliquidModule as unknown as Record<
        string,
        Mock
      >;
      await service.initialize(mockWallet);

      mockWsTransportReady.mockRejectedValueOnce(new Error('ws never opened'));
      await service.reconnect();
      const transportCalls = (WebSocketTransport as Mock).mock.calls.length;

      await service.ensureSubscriptionClient(mockWallet);

      expect((WebSocketTransport as Mock).mock.calls).toHaveLength(
        transportCalls,
      );
      expect(service.getSubscriptionClient()).toBeUndefined();
    });

    it('performDisconnection resets isReconnecting flag', async () => {
      await service.initialize(mockWallet);

      // Disconnect (which calls performDisconnection internally)
      await service.disconnect();

      expect(service.getConnectionState()).toBe(
        WebSocketConnectionState.Disconnected,
      );

      // Verify we can reconnect after disconnect (isReconnecting was reset)
      // Reset ready mock to succeed
      mockWsTransportReady.mockResolvedValue(undefined);

      // Reset InfoClient counter since initialize creates new clients
      mockInfoClientCallCount = 0;

      await service.initialize(mockWallet);

      expect(service.getConnectionState()).toBe(
        WebSocketConnectionState.Connected,
      );
    });
  });

  describe('Connection State Listeners', () => {
    afterEach(() => {
      // Restore default mock implementations
      const { WebSocketTransport } = hyperliquidModule as unknown as Record<
        string,
        Mock
      >;
      (WebSocketTransport as Mock).mockImplementation(function () {
        return mockWsTransport;
      });
      mockWsTransportReady.mockResolvedValue(undefined);
    });

    it('subscribeToConnectionState immediately notifies with current state', async () => {
      await service.initialize(mockWallet);

      const listener = vi.fn();

      service.subscribeToConnectionState(listener);

      // Should be called immediately with current state
      expect(listener).toHaveBeenCalledWith(
        WebSocketConnectionState.Connected,
        0,
      );
    });

    it('listener receives state changes when connection state updates', async () => {
      await service.initialize(mockWallet);

      const listener = vi.fn();
      service.subscribeToConnectionState(listener);

      // Clear the initial call
      listener.mockClear();

      // Trigger a state change by firing terminate event
      const terminateHandler = mockSocket.addEventListener.mock.calls.find(
        (call: unknown[]) => call[0] === 'terminate',
      )?.[1] as (event: Event) => void;

      terminateHandler({ detail: { code: 1006 } } as unknown as Event);

      // Listener should be notified of DISCONNECTED state
      expect(listener).toHaveBeenCalledWith(
        WebSocketConnectionState.Disconnected,
        0,
      );
    });

    it('unsubscribe function removes listener', async () => {
      await service.initialize(mockWallet);

      const listener = vi.fn();
      const unsubscribe = service.subscribeToConnectionState(listener);

      // Clear the initial call
      listener.mockClear();

      // Unsubscribe
      unsubscribe();

      // Trigger a state change
      const terminateHandler = mockSocket.addEventListener.mock.calls.find(
        (call: unknown[]) => call[0] === 'terminate',
      )?.[1] as (event: Event) => void;

      terminateHandler({ detail: { code: 1006 } } as unknown as Event);

      // Listener should NOT be called after unsubscribe
      expect(listener).not.toHaveBeenCalled();
    });

    it('multiple listeners all receive notifications', async () => {
      await service.initialize(mockWallet);

      const listener1 = vi.fn();
      const listener2 = vi.fn();
      const listener3 = vi.fn();

      service.subscribeToConnectionState(listener1);
      service.subscribeToConnectionState(listener2);
      service.subscribeToConnectionState(listener3);

      // All should be called with initial state
      expect(listener1).toHaveBeenCalledWith(
        WebSocketConnectionState.Connected,
        0,
      );
      expect(listener2).toHaveBeenCalledWith(
        WebSocketConnectionState.Connected,
        0,
      );
      expect(listener3).toHaveBeenCalledWith(
        WebSocketConnectionState.Connected,
        0,
      );

      // Clear all
      listener1.mockClear();
      listener2.mockClear();
      listener3.mockClear();

      // Trigger state change
      const terminateHandler = mockSocket.addEventListener.mock.calls.find(
        (call: unknown[]) => call[0] === 'terminate',
      )?.[1] as (event: Event) => void;

      terminateHandler({ detail: { code: 1006 } } as unknown as Event);

      // All should be notified
      expect(listener1).toHaveBeenCalledWith(
        WebSocketConnectionState.Disconnected,
        0,
      );
      expect(listener2).toHaveBeenCalledWith(
        WebSocketConnectionState.Disconnected,
        0,
      );
      expect(listener3).toHaveBeenCalledWith(
        WebSocketConnectionState.Disconnected,
        0,
      );
    });

    it('reconnection triggers CONNECTING state notification', async () => {
      await service.initialize(mockWallet);

      const listener = vi.fn();
      service.subscribeToConnectionState(listener);

      // Clear initial call
      listener.mockClear();

      // Start a reconnection attempt
      await service.reconnect();

      // Listener should have been called with CONNECTING state
      const connectingCall = listener.mock.calls.find(
        (call: unknown[]) => call[0] === WebSocketConnectionState.Connecting,
      );
      expect(connectingCall).toBeDefined();
    });

    describe('a reconnect that finishes after a newer connection change', () => {
      const { SubscriptionClient, WebSocketTransport } =
        hyperliquidModule as unknown as Record<string, Mock>;

      /**
       * Make the next WebSocketTransport a distinct one whose readiness the
       * test settles.
       *
       * @returns The staged transport and its readiness.
       */
      const stageTransport = () => {
        const ready = createDeferred<void>();
        const transport = {
          ...mockWsTransport,
          close: vi.fn(),
          ready: vi.fn(() => ready.promise),
          socket: { ...mockSocket, addEventListener: vi.fn() },
        };
        WebSocketTransport.mockImplementationOnce(function () {
          return transport;
        });
        return { transport, ready };
      };

      afterEach(() => {
        SubscriptionClient.mockImplementation(function () {
          return mockSubscriptionClient;
        });
      });

      it('changes no state and publishes no clients when it finishes after a newer disconnect', async () => {
        await service.initialize(mockWallet);
        const stale = stageTransport();
        const transportsBefore = WebSocketTransport.mock.calls.length;

        const reconnecting = service.reconnect();
        await service.disconnect();
        const listener = vi.fn();
        service.subscribeToConnectionState(listener);
        listener.mockClear();

        stale.ready.resolve();
        await reconnecting;
        await vi.advanceTimersByTimeAsync(
          PERPS_CONSTANTS.ReconnectionRetryDelayMs,
        );

        expect(service.getConnectionState()).toBe(
          WebSocketConnectionState.Disconnected,
        );
        expect(service.getSubscriptionClient()).toBeUndefined();
        expect(service.isInitialized()).toBe(false);
        expect(listener).not.toHaveBeenCalled();
        expect(WebSocketTransport.mock.calls).toHaveLength(
          transportsBefore + 1,
        );
      });

      it('schedules no retry when its transport fails after a newer disconnect', async () => {
        await service.initialize(mockWallet);
        const stale = stageTransport();
        const transportsBefore = WebSocketTransport.mock.calls.length;

        const reconnecting = service.reconnect();
        await service.disconnect();
        stale.ready.reject(new Error('terminated by user'));
        await reconnecting;
        await vi.advanceTimersByTimeAsync(
          PERPS_CONSTANTS.ReconnectionRetryDelayMs * 2,
        );

        expect(service.getConnectionState()).toBe(
          WebSocketConnectionState.Disconnected,
        );
        expect(service.getSubscriptionClient()).toBeUndefined();
        expect(WebSocketTransport.mock.calls).toHaveLength(
          transportsBefore + 1,
        );
      });

      it('keeps the clients and transport of a newer connect', async () => {
        await service.initialize(mockWallet);
        const staleClient = { initialized: true, stale: true };
        const currentClient = { initialized: true, stale: false };
        const stale = stageTransport();
        SubscriptionClient.mockImplementationOnce(function () {
          return staleClient;
        }).mockImplementationOnce(function () {
          return currentClient;
        });

        const reconnecting = service.reconnect();
        await service.disconnect();
        const current = stageTransport();
        const connecting = service.initialize(mockWallet);
        current.ready.resolve();
        await connecting;

        stale.ready.resolve();
        await reconnecting;

        expect(service.getConnectionState()).toBe(
          WebSocketConnectionState.Connected,
        );
        expect(service.getSubscriptionClient()).toBe(currentClient);
        expect(current.transport.close).not.toHaveBeenCalled();
      });

      it('does not report connected when the new socket closes while subscriptions are restored', async () => {
        await service.initialize(mockWallet);
        const staged = stageTransport();
        const restore = createDeferred<void>();
        service.setOnReconnectCallback(() => restore.promise);
        const transportsBefore = WebSocketTransport.mock.calls.length;

        const reconnecting = service.reconnect();
        staged.ready.resolve();
        await vi.advanceTimersByTimeAsync(0);
        // The replacement drops while a subscription awaits its confirmation;
        // the restore handles that failure and returns.
        staged.transport.socket.readyState = 3;
        restore.resolve();
        await reconnecting;

        expect(service.getConnectionState()).toBe(
          WebSocketConnectionState.Connecting,
        );
        expect(service.getSubscriptionClient()).toBeUndefined();
        expect(staged.transport.close).toHaveBeenCalled();

        // The retry opens a fresh socket and restores again.
        await vi.advanceTimersByTimeAsync(
          PERPS_CONSTANTS.ReconnectionRetryDelayMs,
        );
        expect(WebSocketTransport.mock.calls).toHaveLength(
          transportsBefore + 2,
        );
        expect(service.getConnectionState()).toBe(
          WebSocketConnectionState.Connected,
        );
      });

      it('changes no state when its subscription restore finishes after a newer disconnect', async () => {
        await service.initialize(mockWallet);
        const restore = createDeferred<void>();
        service.setOnReconnectCallback(() => restore.promise);

        const reconnecting = service.reconnect();
        await vi.advanceTimersByTimeAsync(0);
        await service.disconnect();

        restore.resolve();
        await reconnecting;

        expect(service.getConnectionState()).toBe(
          WebSocketConnectionState.Disconnected,
        );
        expect(service.getSubscriptionClient()).toBeUndefined();
      });
    });

    it('successful reconnection notifies listeners with CONNECTED state', async () => {
      await service.initialize(mockWallet);

      const listener = vi.fn();
      service.subscribeToConnectionState(listener);

      // Clear initial call
      listener.mockClear();

      // Trigger reconnect
      await service.reconnect();

      // Find the CONNECTED call after reconnection
      const connectedCalls = listener.mock.calls.filter(
        (call: unknown[]) => call[0] === WebSocketConnectionState.Connected,
      );

      expect(connectedCalls.length).toBeGreaterThan(0);
    });
  });

  describe('ensureTransportReady', () => {
    it('resolves immediately when transport is ready', async () => {
      await service.initialize(mockWallet);

      // Should resolve without error
      await expect(service.ensureTransportReady()).resolves.toBeUndefined();
    });

    it('throws error when subscription client not initialized', async () => {
      // Service not initialized - subscription client is undefined
      await expect(service.ensureTransportReady()).rejects.toThrow(
        'Subscription client not initialized',
      );
    });

    it('throws timeout error when transport not ready', async () => {
      await service.initialize(mockWallet);

      // Reset mock to simulate a never-resolving ready() call
      // The AbortController in ensureTransportReady will abort after timeout
      mockWsTransportReady.mockImplementationOnce(
        (signal?: AbortSignal) =>
          new Promise<void>((_resolve, reject) => {
            // If there's an abort signal, listen to it and reject when aborted
            if (signal) {
              signal.addEventListener('abort', () => {
                reject(new Error('Aborted'));
              });
            }
            // Never resolves on its own - waits for abort
          }),
      );

      // Use expect().rejects pattern with async timer advancement
      // The promise and timer advancement need to happen concurrently
      const promiseResult = service
        .ensureTransportReady({ timeoutMs: 50 })
        .catch((e) => e);

      // Advance timers to trigger the timeout
      await vi.advanceTimersByTimeAsync(100);

      // Now check the result
      const error = await promiseResult;
      expect(error).toBeInstanceOf(Error);
      expect(error.message).toContain('WebSocket transport ready timeout');
    });

    it('throws a proper Error (not undefined) when transport.ready() rejects with undefined', async () => {
      await service.initialize(mockWallet);

      // Simulate the HyperLiquid SDK rejecting with undefined (the root cause of Sentry issues
      // 5E7M, 5EF8, 5GBE, 5G91: "Unknown error (no details provided)")
      mockWsTransportReady.mockImplementationOnce(() =>
        Promise.reject(undefined),
      );

      const error = await service.ensureTransportReady().catch((e) => e);

      // Must be a real Error instance, not undefined
      expect(error).toBeInstanceOf(Error);
      expect(error.message).toContain(
        'HyperLiquidClientService.ensureTransportReady',
      );
    });
  });
});
