import { Messenger, MOCK_ANY_NAMESPACE } from '@metamask/messenger';
import type {
  MessengerActions,
  MessengerEvents,
  MockAnyNamespace,
} from '@metamask/messenger';
import { describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';

import { flushPromises } from '../../../../tests/vitest/helpers.js';
import {
  BackendWebSocketService,
  getCloseReason,
  SubscriptionRefusedError,
  WebSocketState,
  WebSocketSubscription,
} from './BackendWebSocketService.js';
import type {
  BackendWebSocketServiceOptions,
  BackendWebSocketServiceMessenger,
  ServerNotificationMessage,
} from './BackendWebSocketService.js';
// =====================================================
// TYPES
// =====================================================

// Type for global object with WebSocket mock
type GlobalWithWebSocket = typeof global & { lastWebSocket: MockWebSocket };

type AllBackendWebSocketServiceActions =
  MessengerActions<BackendWebSocketServiceMessenger>;

type AllBackendWebSocketServiceEvents =
  MessengerEvents<BackendWebSocketServiceMessenger>;

type RootMessenger = Messenger<
  MockAnyNamespace,
  AllBackendWebSocketServiceActions,
  AllBackendWebSocketServiceEvents
>;

// =====================================================
// MOCK WEBSOCKET CLASS
// =====================================================

/**
 * Mock WebSocket implementation for testing
 * Provides controlled WebSocket behavior with immediate connection control
 */
class MockWebSocket extends EventTarget {
  // WebSocket state constants
  public static readonly CONNECTING = 0;

  public static readonly OPEN = 1;

  public static readonly CLOSING = 2;

  public static readonly CLOSED = 3;

  // Track total instances created for testing
  static #instanceCount = 0;

  public static getInstanceCount(): number {
    return MockWebSocket.#instanceCount;
  }

  public static resetInstanceCount(): void {
    MockWebSocket.#instanceCount = 0;
  }

  // WebSocket properties
  public readyState: number = MockWebSocket.CONNECTING;

  public url: string;

  // Event handlers
  // eslint-disable-next-line n/no-unsupported-features/node-builtins
  public onclose: ((event: CloseEvent) => void) | null = null;

  public onmessage: ((event: MessageEvent) => void) | null = null;

  public onerror: ((event: Event) => void) | null = null;

  // Mock methods for testing
  public close: Mock<(...args: [number?, string?]) => void> = vi.fn();

  public send: Mock<(...args: [string]) => void> = vi.fn();

  // Test utilities
  #lastSentMessage: string | null = null;

  get lastSentMessage(): string | null {
    return this.#lastSentMessage;
  }

  #openTriggered = false;

  #onOpen: ((event: Event) => void) | null = null;

  public autoConnect: boolean = true;

  constructor(
    url: string,
    { autoConnect = true }: { autoConnect?: boolean } = {},
  ) {
    super();
    MockWebSocket.#instanceCount += 1;
    this.url = url;
    // TypeScript has issues with vi.spyOn on WebSocket methods, so using direct assignment
    const simulateCloseFn = this.simulateClose.bind(this);
    // eslint-disable-next-line vitest/prefer-spy-on
    this.close = vi.fn().mockImplementation((code = 1000, reason = '') => {
      simulateCloseFn(code, reason);
    });
    // eslint-disable-next-line vitest/prefer-spy-on
    this.send = vi.fn().mockImplementation((data: string) => {
      this.#lastSentMessage = data;
    });
    this.autoConnect = autoConnect;
    (global as GlobalWithWebSocket).lastWebSocket = this;
  }

  set onopen(handler: ((event: Event) => void) | null) {
    this.#onOpen = handler;
    if (
      handler &&
      !this.#openTriggered &&
      this.readyState === MockWebSocket.CONNECTING &&
      this.autoConnect
    ) {
      // Trigger immediately to ensure connection completes
      this.triggerOpen();
    }
  }

  get onopen(): ((event: Event) => void) | null {
    return this.#onOpen;
  }

  public triggerOpen(): void {
    if (
      !this.#openTriggered &&
      this.#onOpen &&
      this.readyState === MockWebSocket.CONNECTING
    ) {
      this.#openTriggered = true;
      this.readyState = MockWebSocket.OPEN;
      const event = new Event('open');
      this.#onOpen(event);
      this.dispatchEvent(event);
    }
  }

  public simulateClose(code = 1000, reason = ''): void {
    this.readyState = MockWebSocket.CLOSED;
    // eslint-disable-next-line n/no-unsupported-features/node-builtins
    const event = new CloseEvent('close', { code, reason });
    this.onclose?.(event);
    this.dispatchEvent(event);
  }

  public simulateMessage(data: string | object): void {
    const messageData = typeof data === 'string' ? data : JSON.stringify(data);
    const event = new MessageEvent('message', { data: messageData });

    if (this.onmessage) {
      this.onmessage(event);
    }

    this.dispatchEvent(event);
  }

  public simulateRawMessage(data: unknown): void {
    const event = new MessageEvent('message', { data: data as string });

    if (this.onmessage) {
      this.onmessage(event);
    }

    this.dispatchEvent(event);
  }

  public simulateError(): void {
    const event = new Event('error');
    this.onerror?.(event);
    this.dispatchEvent(event);
  }

  public getLastSentMessage(): string | null {
    return this.#lastSentMessage;
  }
}

// =====================================================
// TEST UTILITIES & MOCKS
// =====================================================

/**
 * Creates and returns a root messenger for testing
 *
 * @returns A messenger instance
 */
function getRootMessenger(): RootMessenger {
  return new Messenger({
    namespace: MOCK_ANY_NAMESPACE,
  });
}

/**
 * Creates a real messenger with registered mock actions for testing
 * Each call creates a completely independent messenger to ensure test isolation
 *
 * @returns Object containing the messenger and mock action functions
 */
const getMessenger = (): {
  rootMessenger: RootMessenger;
  messenger: BackendWebSocketServiceMessenger;
  mocks: { getBearerToken: Mock };
} => {
  // Create a unique root messenger for each test
  const rootMessenger = getRootMessenger();
  const messenger = new Messenger<
    'BackendWebSocketService',
    AllBackendWebSocketServiceActions,
    AllBackendWebSocketServiceEvents,
    RootMessenger
  >({
    namespace: 'BackendWebSocketService',
    parent: rootMessenger,
  });
  rootMessenger.delegate({
    actions: ['AuthenticationController:getBearerToken'],
    events: [
      'AuthenticationController:stateChange',
      'KeyringController:lock',
      'KeyringController:unlock',
    ],
    messenger,
  });

  // Create mock action handlers
  const mockGetBearerToken = vi.fn().mockResolvedValue('valid-default-token');

  // Register all action handlers
  rootMessenger.registerActionHandler(
    'AuthenticationController:getBearerToken',
    mockGetBearerToken,
  );

  return {
    rootMessenger,
    messenger,
    mocks: {
      getBearerToken: mockGetBearerToken,
    },
  };
};

// =====================================================
// TEST CONSTANTS & DATA
// =====================================================

const TEST_CONSTANTS = {
  WS_URL: 'ws://localhost:8080',
  TEST_CHANNEL: 'test-channel',
  SUBSCRIPTION_ID: 'sub-123',
  TIMEOUT_MS: 100,
  RECONNECT_DELAY: 50,
} as const;

/**
 * Helper to create a properly formatted WebSocket response message
 *
 * @param requestId - The request ID to match with the response
 * @param data - The response data payload
 * @returns Formatted WebSocket response message
 */
const createResponseMessage = (
  requestId: string,
  data: Record<string, unknown>,
): { id: string; data: Record<string, unknown> } => ({
  id: requestId,
  data: {
    requestId,
    ...data,
  },
});

// Setup function following TokenBalancesController pattern
// =====================================================
// TEST SETUP HELPER
// =====================================================

/**
 * Test configuration options
 */
type TestSetupOptions = {
  options?: Partial<BackendWebSocketServiceOptions>;
  mockWebSocketOptions?: { autoConnect?: boolean };
};

/**
 * Test setup return value with all necessary test utilities
 */
type TestSetup = {
  service: BackendWebSocketService;
  messenger: BackendWebSocketServiceMessenger;
  rootMessenger: RootMessenger;
  mocks: {
    getBearerToken: Mock;
  };
  completeAsyncOperations: (advanceMs?: number) => Promise<void>;
  getMockWebSocket: () => MockWebSocket;
  cleanup: () => void;
};

/**
 * The callback that `withService` calls.
 */
type WithServiceCallback<ReturnValue> = (payload: {
  service: BackendWebSocketService;
  messenger: BackendWebSocketServiceMessenger;
  rootMessenger: RootMessenger;
  mocks: {
    getBearerToken: Mock;
  };
  completeAsyncOperations: (advanceMs?: number) => Promise<void>;
  getMockWebSocket: () => MockWebSocket;
}) => Promise<ReturnValue> | ReturnValue;

/**
 * Create a fresh BackendWebSocketService instance with mocked dependencies for testing.
 * Follows the TokenBalancesController test pattern for complete test isolation.
 *
 * @param config - Test configuration options
 * @param config.options - WebSocket service configuration options
 * @param config.mockWebSocketOptions - Mock WebSocket configuration options
 * @returns Test utilities and cleanup function
 */
const setupBackendWebSocketService = ({
  options,
  mockWebSocketOptions,
}: TestSetupOptions = {}): TestSetup => {
  // Setup fake timers to control all async operations
  vi.useFakeTimers();

  // Create real messenger with registered actions
  const messengerSetup = getMessenger();
  const { rootMessenger, messenger, mocks } = messengerSetup;

  // Default test options (shorter timeouts for faster tests)
  const defaultOptions = {
    url: TEST_CONSTANTS.WS_URL,
    timeout: TEST_CONSTANTS.TIMEOUT_MS,
    reconnectDelay: TEST_CONSTANTS.RECONNECT_DELAY,
    maxReconnectDelay: TEST_CONSTANTS.TIMEOUT_MS,
    requestTimeout: TEST_CONSTANTS.TIMEOUT_MS,
  };

  // Create custom MockWebSocket class for this test
  class TestMockWebSocket extends MockWebSocket {
    constructor(url: string) {
      super(url, mockWebSocketOptions);
    }
  }

  // Replace global WebSocket for this test
  global.WebSocket = TestMockWebSocket as unknown as typeof WebSocket;

  const service = new BackendWebSocketService({
    messenger,
    ...defaultOptions,
    ...options,
  });

  const completeAsyncOperations = async (advanceMs = 10): Promise<void> => {
    await flushPromises();
    if (advanceMs > 0) {
      vi.advanceTimersByTime(advanceMs);
    }
    await flushPromises();
  };

  const getMockWebSocket = (): MockWebSocket => {
    return (global as GlobalWithWebSocket).lastWebSocket;
  };

  return {
    service,
    messenger,
    rootMessenger,
    mocks,
    completeAsyncOperations,
    getMockWebSocket,
    cleanup: (): void => {
      service?.destroy();
      vi.useRealTimers();
      vi.restoreAllMocks();
    },
  };
};

/**
 * Wrap tests for the BackendWebSocketService by ensuring that the service is
 * created ahead of time and then safely destroyed afterward as needed.
 *
 * @param args - Either a function, or an options bag + a function. The options
 * bag contains arguments for the service constructor. All constructor
 * arguments are optional and will be filled in with defaults as needed
 * (including `messenger`). The function is called with the new
 * service, root messenger, and service messenger.
 * @returns The same return value as the given function.
 */
async function withService<ReturnValue>(
  ...args:
    | [WithServiceCallback<ReturnValue>]
    | [TestSetupOptions, WithServiceCallback<ReturnValue>]
): Promise<ReturnValue> {
  const [{ options = {}, mockWebSocketOptions = {} }, testFunction] =
    args.length === 2 ? args : [{}, args[0]];

  MockWebSocket.resetInstanceCount();

  const setup = setupBackendWebSocketService({ options, mockWebSocketOptions });

  try {
    return await testFunction({
      service: setup.service,
      messenger: setup.messenger,
      rootMessenger: setup.rootMessenger,
      mocks: setup.mocks,
      completeAsyncOperations: setup.completeAsyncOperations,
      getMockWebSocket: setup.getMockWebSocket,
    });
  } finally {
    setup.cleanup();
  }
}

/**
 * Helper to create a subscription with predictable response
 *
 * @param service - The WebSocket service
 * @param mockWs - Mock WebSocket instance
 * @param options - Subscription options
 * @param options.channels - Channels to subscribe to
 * @param options.callback - Callback function
 * @param options.requestId - Request ID
 * @param options.subscriptionId - Subscription ID
 * @param options.channelType - Channel type identifier
 * @returns Promise with subscription
 */
const createSubscription = async (
  service: BackendWebSocketService,
  mockWs: MockWebSocket,
  options: {
    channels: string[];
    callback: Mock;
    requestId: string;
    subscriptionId?: string;
    channelType?: string;
  },
): Promise<WebSocketSubscription> => {
  const {
    channels,
    callback,
    requestId,
    subscriptionId = 'test-sub',
    channelType = 'test-channel.v1',
  } = options;

  const subscriptionPromise = service.subscribe({
    channels,
    channelType,
    callback,
    requestId,
  });

  const responseMessage = createResponseMessage(requestId, {
    subscriptionId,
    succeeded: channels,
    failed: [],
  });
  mockWs.simulateMessage(responseMessage);

  return subscriptionPromise;
};

// =====================================================
// WEBSOCKETSERVICE TESTS
// =====================================================

describe('BackendWebSocketService', () => {
  // =====================================================
  // CONSTRUCTOR TESTS
  // =====================================================
  describe('constructor', () => {
    it('should create a BackendWebSocketService instance with custom options', async () => {
      await withService(
        {
          options: {
            url: 'wss://custom.example.com',
            timeout: 5000,
          },
          mockWebSocketOptions: { autoConnect: false },
        },
        async ({ service }) => {
          expect(service).toBeInstanceOf(BackendWebSocketService);
          expect(service.getConnectionInfo().url).toBe(
            'wss://custom.example.com',
          );
        },
      );
    });

    it('should apply default values for options not provided', async () => {
      await withService(
        {
          options: {
            url: 'ws://test.example.com',
            timeout: undefined,
            reconnectDelay: undefined,
            maxReconnectDelay: undefined,
            requestTimeout: undefined,
          },
        },
        async ({ service }) => {
          expect(service.getConnectionInfo().url).toBe('ws://test.example.com');
          expect(service.getConnectionInfo().timeout).toBe(10000);
          expect(service.getConnectionInfo().reconnectDelay).toBe(10000);
          expect(service.getConnectionInfo().maxReconnectDelay).toBe(60000);
          expect(service.getConnectionInfo().requestTimeout).toBe(30000);
          expect(service).toBeInstanceOf(BackendWebSocketService);
        },
      );
    });
  });

  // =====================================================
  // CONNECTION LIFECYCLE TESTS
  // =====================================================
  describe('connection lifecycle - connect / disconnect', () => {
    it('should establish WebSocket connection and set state to CONNECTED, publishing state change event', async () => {
      await withService(async ({ service, messenger }) => {
        const connectionStateChangedListener = vi.fn();
        messenger.subscribe(
          'BackendWebSocketService:connectionStateChanged',
          connectionStateChangedListener,
        );

        await service.connect();

        const connectionInfo = service.getConnectionInfo();
        expect(connectionInfo.state).toBe(WebSocketState.CONNECTED);
        expect(connectionInfo.reconnectAttempts).toBe(0);
        expect(connectionInfo.url).toBe('ws://localhost:8080');

        expect(connectionStateChangedListener).toHaveBeenCalledWith(
          expect.objectContaining({
            state: WebSocketState.CONNECTED,
            reconnectAttempts: 0,
          }),
        );
      });
    });

    it('should prevent race condition when multiple concurrent connect() calls are made', async () => {
      await withService(async ({ service }) => {
        // Simulate multiple concurrent connect() calls (as would happen from
        // KeyringController:unlock, AuthenticationController:stateChange, and
        // MetaMaskController.isClientOpen all firing at once)
        const connectPromises = [
          service.connect(),
          service.connect(),
          service.connect(),
        ];

        // Wait for all promises to resolve
        await Promise.all(connectPromises);

        // Verify only ONE WebSocket connection was created
        expect(MockWebSocket.getInstanceCount()).toBe(1);

        // Verify service is in CONNECTED state
        const connectionInfo = service.getConnectionInfo();
        expect(connectionInfo.state).toBe(WebSocketState.CONNECTED);
      });
    });

    it('should handle rapid sequential connect() calls after promise clears without creating duplicates', async () => {
      await withService(async ({ service }) => {
        // First connection
        await service.connect();
        expect(MockWebSocket.getInstanceCount()).toBe(1);
        expect(service.getConnectionInfo().state).toBe(
          WebSocketState.CONNECTED,
        );

        // Multiple calls after connection is established should not create new connections
        await Promise.all([
          service.connect(),
          service.connect(),
          service.connect(),
        ]);

        // Should still be only 1 connection
        expect(MockWebSocket.getInstanceCount()).toBe(1);
        expect(service.getConnectionInfo().state).toBe(
          WebSocketState.CONNECTED,
        );
      });
    });

    it('should handle interleaved connect() calls during async getBearerToken without duplicates', async () => {
      await withService(
        { mockWebSocketOptions: { autoConnect: false } },
        async ({ service, getMockWebSocket, mocks }) => {
          // Make getBearerToken async to simulate the race window
          let getBearerTokenResolve: ((value: string) => void) | null = null;
          mocks.getBearerToken.mockImplementation(() => {
            return new Promise<string>((resolve) => {
              getBearerTokenResolve = resolve;
            });
          });

          // Start first connect (will wait on getBearerToken)
          const connect1 = service.connect();

          // Immediately start second connect (should wait for first)
          const connect2 = service.connect();

          // Immediately start third connect (should also wait)
          const connect3 = service.connect();

          // Now resolve the getBearerToken
          expect(getBearerTokenResolve).not.toBeNull();
          // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
          getBearerTokenResolve!('test-token');

          // Wait a tick for the token resolution to propagate
          await flushPromises();

          // Manually trigger WebSocket open
          getMockWebSocket().triggerOpen();

          // Wait for all connections to complete
          await Promise.all([connect1, connect2, connect3]);

          // Should only have created ONE WebSocket
          expect(MockWebSocket.getInstanceCount()).toBe(1);
          expect(service.getConnectionInfo().state).toBe(
            WebSocketState.CONNECTED,
          );
        },
      );
    });

    it('should reject sendMessage and sendRequest operations when WebSocket is disconnected', async () => {
      await withService(
        { mockWebSocketOptions: { autoConnect: false } },
        async ({ service }) => {
          expect(service.getConnectionInfo().state).toBe(
            WebSocketState.DISCONNECTED,
          );

          expect(() =>
            service.sendMessage({ event: 'test', data: { requestId: 'test' } }),
          ).toThrow('Cannot send message: WebSocket is disconnected');
          await expect(
            service.sendRequest({ event: 'test', data: {} }),
          ).rejects.toThrow('Cannot send request: WebSocket is disconnected');
          await expect(
            service.subscribe({
              channels: ['test'],
              channelType: 'test.v1',
              callback: vi.fn(),
            }),
          ).rejects.toThrow(
            'Cannot create subscription(s) test: WebSocket is disconnected',
          );
        },
      );
    });

    it('should handle request timeout by clearing pending requests and forcing WebSocket reconnection', async () => {
      await withService(
        { options: { requestTimeout: 200 } },
        async ({ service, getMockWebSocket }) => {
          await service.connect();
          const mockWs = getMockWebSocket();
          const closeSpy = vi.spyOn(mockWs, 'close');

          const requestPromise = service.sendRequest({
            event: 'timeout-test',
            data: { requestId: 'timeout-req-1', method: 'test', params: {} },
          });

          vi.advanceTimersByTime(201);

          await expect(requestPromise).rejects.toThrow(
            'Request timeout after 200ms',
          );
          expect(closeSpy).toHaveBeenCalledWith(
            3000,
            'Request timeout - forcing reconnect',
          );
        },
      );
    });

    it('should handle abnormal WebSocket close by triggering reconnection', async () => {
      await withService(
        async ({ service, getMockWebSocket, completeAsyncOperations }) => {
          // Mock Math.random to make Cockatiel's jitter deterministic
          vi.spyOn(Math, 'random').mockReturnValue(0);

          await service.connect();
          expect(service.getConnectionInfo().state).toBe(
            WebSocketState.CONNECTED,
          );
          expect(service.getConnectionInfo().reconnectAttempts).toBe(0);

          const mockWs = getMockWebSocket();

          // Simulate abnormal closure (should trigger reconnection)
          mockWs.simulateClose(1006, 'Abnormal closure');
          await completeAsyncOperations(0);

          // Service should transition to DISCONNECTED
          expect(service.getConnectionInfo().state).toBe(
            WebSocketState.DISCONNECTED,
          );

          // Advance time to trigger reconnection attempt
          await completeAsyncOperations(100);

          // Service should have successfully reconnected
          expect(service.getConnectionInfo().state).toBe(
            WebSocketState.CONNECTED,
          );
          // reconnectAttempts will be 1 until stable connection timer (10s) resets it
          expect(service.getConnectionInfo().reconnectAttempts).toBe(1);
        },
      );
    });

    it('should disconnect WebSocket connection and set state to DISCONNECTED when connected', async () => {
      await withService(async ({ service, getMockWebSocket }) => {
        await service.connect();
        expect(service.getConnectionInfo().state).toBe(
          WebSocketState.CONNECTED,
        );

        const mockWs = getMockWebSocket();

        // Mock the close method to simulate the close event
        mockWs.close.mockImplementation(
          (code = 1000, reason = 'Normal closure') => {
            mockWs.simulateClose(code, reason);
          },
        );

        service.disconnect();

        const connectionInfo = service.getConnectionInfo();
        expect(connectionInfo.state).toBe(WebSocketState.DISCONNECTED);
        expect(connectionInfo.url).toBe('ws://localhost:8080'); // URL persists after disconnect
        expect(connectionInfo.reconnectAttempts).toBe(0);
      });
    });

    it('should remain in CONNECTED state when trying to connect again', async () => {
      await withService(async ({ service }) => {
        await service.connect();
        expect(service.getConnectionInfo().state).toBe(
          WebSocketState.CONNECTED,
        );

        // Connect again
        await service.connect();
        expect(service.getConnectionInfo().state).toBe(
          WebSocketState.CONNECTED,
        );
      });
    });

    it('should wait for existing connection promise when already connecting', async () => {
      await withService(
        { mockWebSocketOptions: { autoConnect: false } },
        async ({ service, getMockWebSocket, completeAsyncOperations }) => {
          const firstConnect = service.connect();
          await completeAsyncOperations(10);

          // Start second connection while first is connecting
          const secondConnect = service.connect();

          // Complete the connection
          const mockWs = getMockWebSocket();
          mockWs.triggerOpen();

          await Promise.all([firstConnect, secondConnect]);
          expect(service.getConnectionInfo().state).toBe(
            WebSocketState.CONNECTED,
          );
        },
      );
    });

    it('should remain in DISCONNECTED state when trying to disconnect again', async () => {
      await withService(async ({ service }) => {
        expect(service.getConnectionInfo().state).toBe(
          WebSocketState.DISCONNECTED,
        );

        // Disconnect when already disconnected
        service.disconnect();
        expect(service.getConnectionInfo().state).toBe(
          WebSocketState.DISCONNECTED,
        );
      });
    });

    it('should handle unexpected disconnect with empty reason by using default close reason', async () => {
      await withService(
        async ({ service, getMockWebSocket, completeAsyncOperations }) => {
          await service.connect();

          const mockWs = getMockWebSocket();
          // Simulate unexpected disconnect with empty reason string
          // This triggers the getCloseReason fallback in the trace call
          mockWs.simulateClose(1006, '');

          await completeAsyncOperations(0);

          // Verify state changed to disconnected (trace was called)
          expect(service.getConnectionInfo().state).toBe(
            WebSocketState.DISCONNECTED,
          );
        },
      );
    });

    it('should handle unexpected disconnect with custom reason', async () => {
      await withService(
        async ({ service, getMockWebSocket, completeAsyncOperations }) => {
          await service.connect();

          const mockWs = getMockWebSocket();
          // Simulate unexpected disconnect with custom reason string
          // This uses event.reason directly in the trace call
          mockWs.simulateClose(1006, 'Custom unexpected disconnect reason');

          await completeAsyncOperations(0);

          // Verify state changed to disconnected (trace was called)
          expect(service.getConnectionInfo().state).toBe(
            WebSocketState.DISCONNECTED,
          );
        },
      );
    });

    it('should skip connect when reconnect timer is already scheduled', async () => {
      await withService(
        async ({ service, getMockWebSocket, completeAsyncOperations }) => {
          // Mock Math.random to make Cockatiel's jitter deterministic
          vi.spyOn(Math, 'random').mockReturnValue(0);

          // Connect successfully first
          await service.connect();

          const mockWs = getMockWebSocket();

          // Simulate unexpected close to trigger scheduleReconnect
          mockWs.simulateClose(1006, 'Abnormal closure');
          await completeAsyncOperations(0);

          // Verify reconnect timer is scheduled
          const attemptsBefore = service.getConnectionInfo().reconnectAttempts;
          expect(attemptsBefore).toBeGreaterThan(0);

          // Now try to connect again while reconnect timer is scheduled
          // This should return early without doing anything
          await service.connect();

          // Attempts should be unchanged since connect returned early
          expect(service.getConnectionInfo().reconnectAttempts).toBe(
            attemptsBefore,
          );
        },
      );
    });

    // Temporarily disabled due to intermittent failures
    it('should handle connection timeout', async () => {
      await withService(
        {
          options: { timeout: 100 },
          mockWebSocketOptions: { autoConnect: false },
        },
        async ({ service, completeAsyncOperations }) => {
          // Mock Math.random to make Cockatiel's jitter deterministic
          vi.spyOn(Math, 'random').mockReturnValue(0);

          // eslint-disable-next-line @typescript-eslint/no-floating-promises
          service.connect();

          // Advance time past the timeout
          await completeAsyncOperations(101);

          // Should have transitioned to DISCONNECTED state after timeout
          expect(service.getConnectionInfo().state).toBe(
            WebSocketState.DISCONNECTED,
          );
        },
      );
    });

    it('should reset reconnect attempts after stable connection', async () => {
      await withService(
        async ({ service, getMockWebSocket, completeAsyncOperations }) => {
          // Mock Math.random to make Cockatiel's jitter deterministic
          vi.spyOn(Math, 'random').mockReturnValue(0);

          // Connect successfully
          await service.connect();

          // Close connection to trigger reconnect
          const mockWs = getMockWebSocket();
          mockWs.simulateClose(1006, 'Test close');
          await completeAsyncOperations(10);

          // Reconnect (this increments attempts to 1)
          // With Math.random() = 0, Cockatiel's jitter will give consistent delays
          await completeAsyncOperations(700);

          expect(service.getConnectionInfo().reconnectAttempts).toBe(1);

          // Wait for stable connection timer (10 seconds + buffer)
          await completeAsyncOperations(10050);

          // Attempts should now be reset to 0
          expect(service.getConnectionInfo().reconnectAttempts).toBe(0);
        },
      );
    });

    it('should handle WebSocket onclose during connection phase', async () => {
      await withService(
        { mockWebSocketOptions: { autoConnect: false } },
        async ({ service, getMockWebSocket, completeAsyncOperations }) => {
          // Mock Math.random to make Cockatiel's jitter deterministic
          vi.spyOn(Math, 'random').mockReturnValue(0);

          // eslint-disable-next-line @typescript-eslint/no-floating-promises
          service.connect();
          await completeAsyncOperations(10);

          // Verify we're in CONNECTING state
          const mockWs = getMockWebSocket();
          expect(service.getConnectionInfo().state).toBe(
            WebSocketState.CONNECTING,
          );

          // Close during connection phase
          mockWs.simulateClose(1006, 'Connection failed');
          await completeAsyncOperations(0);

          // Should schedule reconnect and be in DISCONNECTED state
          expect(service.getConnectionInfo().state).toBe(
            WebSocketState.DISCONNECTED,
          );
        },
      );
    });

    it('does not open another socket when a waiting connect ends with basic functionality off', async () => {
      let isBasic = true;
      await withService(
        {
          options: { isBasicFunctionality: () => isBasic },
          mockWebSocketOptions: { autoConnect: false },
        },
        async ({ service, getMockWebSocket, completeAsyncOperations }) => {
          const firstConnect = service.connect();
          await completeAsyncOperations(0);
          const waitingConnect = service.connect();

          isBasic = false;
          // disconnect() during CONNECTING does not settle the handshake.
          service.disconnect();
          getMockWebSocket().triggerOpen();
          await firstConnect;
          await waitingConnect;
          await completeAsyncOperations(5000);

          expect(MockWebSocket.getInstanceCount()).toBe(1);
          expect(service.getConnectionInfo().state).toBe(
            WebSocketState.DISCONNECTED,
          );
          expect(service.getConnectionInfo().reconnectAttempts).toBe(0);
        },
      );
    });

    // Temporarily disabled due to intermittent failures
    it('should resolve connection promise when manual disconnect occurs during CONNECTING phase', async () => {
      await withService(
        { mockWebSocketOptions: { autoConnect: false } },
        async ({ service, getMockWebSocket, completeAsyncOperations }) => {
          // Start connection (don't await it)
          const connectPromise = service.connect();
          await completeAsyncOperations(0);

          // Get the WebSocket instance and verify CONNECTING state
          const mockWs = getMockWebSocket();
          expect(service.getConnectionInfo().state).toBe(
            WebSocketState.CONNECTING,
          );

          // Simulate a manual disconnect by closing with the manual disconnect code
          mockWs.simulateClose(4999, 'Internal: Manual disconnect');
          await completeAsyncOperations(0);

          // The connection promise should resolve (not reject) because it was a manual disconnect
          expect(await connectPromise).toBeUndefined();

          // Should be in DISCONNECTED state
          expect(service.getConnectionInfo().state).toBe(
            WebSocketState.DISCONNECTED,
          );

          // Verify no reconnection was scheduled (attempts should remain 0)
          expect(service.getConnectionInfo().reconnectAttempts).toBe(0);

          // Advance time to ensure no delayed reconnection attempt
          await completeAsyncOperations(5000);
          expect(service.getConnectionInfo().reconnectAttempts).toBe(0);
        },
      );
    });

    // Temporarily disabled due to intermittent failures
    // eslint-disable-next-line vitest/no-disabled-tests
    it.skip('should clear connection timeout when timeout occurs then close fires', async () => {
      await withService(
        {
          options: { timeout: 100 },
          mockWebSocketOptions: { autoConnect: false },
        },
        async ({ service, getMockWebSocket, completeAsyncOperations }) => {
          // Mock Math.random to make Cockatiel's jitter deterministic
          vi.spyOn(Math, 'random').mockReturnValue(0);

          // Start connection (this sets connectionTimeout)
          // eslint-disable-next-line @typescript-eslint/no-floating-promises
          service.connect();
          await completeAsyncOperations(10);

          const mockWs = getMockWebSocket();
          expect(service.getConnectionInfo().state).toBe(
            WebSocketState.CONNECTING,
          );

          // Let timeout fire (closes WebSocket and sets state to DISCONNECTED)
          // Advance time past timeout but before reconnect would fire
          await completeAsyncOperations(100);

          // State should be DISCONNECTED after timeout
          expect(service.getConnectionInfo().state).toBe(
            WebSocketState.DISCONNECTED,
          );

          // Now manually trigger close event
          // Since state is DISCONNECTED, onclose will return early due to idempotency guard
          mockWs.simulateClose(1006, 'Close after timeout');
          await completeAsyncOperations(0);

          // State should still be DISCONNECTED
          expect(service.getConnectionInfo().state).toBe(
            WebSocketState.DISCONNECTED,
          );
        },
      );
    });

    it('should not schedule multiple reconnects when scheduleReconnect called multiple times', async () => {
      await withService(
        async ({ service, getMockWebSocket, completeAsyncOperations }) => {
          // Mock Math.random to make Cockatiel's jitter deterministic
          vi.spyOn(Math, 'random').mockReturnValue(0);

          await service.connect();
          expect(service.getConnectionInfo().state).toBe(
            WebSocketState.CONNECTED,
          );

          const mockWs = getMockWebSocket();

          // First close to trigger scheduleReconnect
          mockWs.simulateClose(1006, 'Connection lost');
          await completeAsyncOperations(0);

          const attemptsBefore = service.getConnectionInfo().reconnectAttempts;
          expect(attemptsBefore).toBeGreaterThan(0);

          // Second close should trigger scheduleReconnect again,
          // but it should return early since timer already exists
          mockWs.simulateClose(1006, 'Connection lost again');
          await completeAsyncOperations(0);

          // Attempts should not have increased again due to idempotency
          expect(service.getConnectionInfo().reconnectAttempts).toBe(
            attemptsBefore,
          );
        },
      );
    });
  });

  // =====================================================
  // FORCE RECONNECTION TESTS
  // =====================================================
  describe('forceReconnection', () => {
    it('should force reconnection and schedule connect', async () => {
      await withService(
        async ({ service, getMockWebSocket, completeAsyncOperations }) => {
          // Mock Math.random to make Cockatiel's jitter deterministic
          vi.spyOn(Math, 'random').mockReturnValue(0);

          await service.connect();
          expect(service.getConnectionInfo().state).toBe(
            WebSocketState.CONNECTED,
          );

          const mockWs = getMockWebSocket();
          mockWs.close.mockImplementation(
            (code = 1000, reason = 'Normal closure') => {
              mockWs.simulateClose(code, reason);
            },
          );

          // Force reconnection
          await service.forceReconnection();
          await completeAsyncOperations(0);

          // Should be disconnected after forceReconnection
          expect(service.getConnectionInfo().state).toBe(
            WebSocketState.DISCONNECTED,
          );

          // Should have scheduled a reconnect (attempts incremented)
          expect(service.getConnectionInfo().reconnectAttempts).toBe(1);
        },
      );
    });

    it('should skip forceReconnection when reconnect timer is already scheduled', async () => {
      await withService(
        { mockWebSocketOptions: { autoConnect: false } },
        async ({ service, getMockWebSocket, completeAsyncOperations }) => {
          // Mock Math.random to make Cockatiel's jitter deterministic
          vi.spyOn(Math, 'random').mockReturnValue(0);

          // Trigger a connection failure to schedule a reconnect
          // eslint-disable-next-line @typescript-eslint/no-floating-promises
          service.connect();
          await completeAsyncOperations(10);

          const mockWs = getMockWebSocket();
          // Simulate connection failure (error is always followed by close in real WebSocket)
          mockWs.simulateClose(1006, 'Connection failed');
          await completeAsyncOperations(0);

          const attemptsBefore = service.getConnectionInfo().reconnectAttempts;
          // Should be 1 after the failure
          expect(attemptsBefore).toBe(1);

          // Try to force reconnection while timer is already scheduled
          await service.forceReconnection();

          // Should have returned early, attempts unchanged
          expect(service.getConnectionInfo().reconnectAttempts).toBe(
            attemptsBefore,
          );
        },
      );
    });

    // Temporarily disabled due to intermittent failures
    // eslint-disable-next-line vitest/no-disabled-tests
    it.skip('should clear reconnect timer when feature is disabled', async () => {
      let isEnabled = true;
      await withService(
        {
          options: {
            isEnabled: () => isEnabled,
          },
          mockWebSocketOptions: { autoConnect: false },
        },
        async ({ service, getMockWebSocket, completeAsyncOperations }) => {
          // Mock Math.random to make Cockatiel's jitter deterministic
          vi.spyOn(Math, 'random').mockReturnValue(0);

          // Trigger a connection failure to schedule a reconnect
          // eslint-disable-next-line @typescript-eslint/no-floating-promises
          service.connect();
          await completeAsyncOperations(10);

          const mockWs = getMockWebSocket();
          // Simulate connection failure to trigger reconnect timer
          mockWs.simulateClose(1006, 'Connection failed');
          await completeAsyncOperations(0);

          // Verify reconnect timer is scheduled
          expect(service.getConnectionInfo().reconnectAttempts).toBe(1);

          // Now disable the feature
          isEnabled = false;

          // Try to connect again with feature disabled
          await service.connect();

          // Reconnect attempts should be reset to 0 (timers cleared)
          expect(service.getConnectionInfo().reconnectAttempts).toBe(0);

          // Advance time to ensure the old reconnect timer doesn't fire
          await completeAsyncOperations(10000);

          // Should still be 0, confirming timer was cleared
          expect(service.getConnectionInfo().reconnectAttempts).toBe(0);
        },
      );
    });

    // Temporarily disabled due to intermittent failures
    // eslint-disable-next-line vitest/no-disabled-tests
    it.skip('should include connectionDuration_ms in trace when connection was established', async () => {
      const mockTraceFn = vi.fn((_request, fn) => fn?.());
      await withService(
        {
          options: { traceFn: mockTraceFn },
        },
        async ({ service, getMockWebSocket, completeAsyncOperations }) => {
          // Connect and let it establish
          await service.connect();
          await completeAsyncOperations(10);

          expect(service.getConnectionInfo().state).toBe(
            WebSocketState.CONNECTED,
          );

          // Clear previous trace calls to focus on disconnection trace
          mockTraceFn.mockClear();

          // Trigger unexpected close after connection was established
          const mockWs = getMockWebSocket();
          mockWs.simulateClose(1006, 'Abnormal closure');
          await completeAsyncOperations(10);

          // Find the Disconnection trace call
          const disconnectionTrace = mockTraceFn.mock.calls.find(
            (call) => call[0]?.name === 'BackendWebSocketService Disconnection',
          );

          expect(disconnectionTrace).toBeDefined();
          expect(disconnectionTrace?.[0]?.data).toHaveProperty(
            'connectionDuration_ms',
          );
          expect(
            disconnectionTrace?.[0]?.data?.connectionDuration_ms,
          ).toBeGreaterThan(0);
        },
      );
    });

    // Temporarily disabled due to intermittent failures
    // eslint-disable-next-line vitest/no-disabled-tests
    it.skip('should omit connectionDuration_ms in trace when connection never established', async () => {
      const mockTraceFn = vi.fn((_request, fn) => fn?.());
      await withService(
        {
          options: { traceFn: mockTraceFn },
          mockWebSocketOptions: { autoConnect: false },
        },
        async ({ service, getMockWebSocket, completeAsyncOperations }) => {
          // Start connecting
          // eslint-disable-next-line @typescript-eslint/no-floating-promises
          service.connect();
          await completeAsyncOperations(0);

          expect(service.getConnectionInfo().state).toBe(
            WebSocketState.CONNECTING,
          );

          // Manually disconnect before connection establishes
          // This will set state to DISCONNECTING and close the WebSocket
          service.disconnect();
          await completeAsyncOperations(0);

          // Clear trace calls from connection attempt
          mockTraceFn.mockClear();

          // Simulate the close event after disconnect (state is now DISCONNECTING, not CONNECTING)
          // This will trigger #handleClose with connectedAt = 0
          const mockWs = getMockWebSocket();
          mockWs.simulateClose(1000, 'Normal closure');
          await completeAsyncOperations(10);

          // Find the Disconnection trace call
          const disconnectionTrace = mockTraceFn.mock.calls.find(
            (call) => call[0]?.name === 'BackendWebSocketService Disconnection',
          );

          // Trace should exist but should NOT have connectionDuration_ms
          expect(disconnectionTrace).toBeDefined();
          expect(disconnectionTrace?.[0]?.data).not.toHaveProperty(
            'connectionDuration_ms',
          );
        },
      );
    });
  });

  // =====================================================
  // SUBSCRIPTION TESTS
  // =====================================================
  describe('subscribe', () => {
    it('should subscribe to WebSocket channels and return subscription with unsubscribe function', async () => {
      await withService(async ({ service, getMockWebSocket }) => {
        await service.connect();
        const mockCallback = vi.fn();
        const mockWs = getMockWebSocket();

        const subscription = await createSubscription(service, mockWs, {
          channels: [TEST_CONSTANTS.TEST_CHANNEL],
          callback: mockCallback,
          requestId: 'test-subscribe-success',
          subscriptionId: TEST_CONSTANTS.SUBSCRIPTION_ID,
        });

        expect(subscription.subscriptionId).toBe(
          TEST_CONSTANTS.SUBSCRIPTION_ID,
        );
        expect(typeof subscription.unsubscribe).toBe('function');
      });
    });

    it('should handle various error scenarios including connection failures and invalid responses', async () => {
      await withService(async ({ service, getMockWebSocket }) => {
        await service.connect();
        const mockWs = getMockWebSocket();

        // Test subscription failure scenario
        const callback = vi.fn();

        // Create subscription request - Use predictable request ID
        const testRequestId = 'test-error-branch-scenarios';
        const subscriptionPromise = service.subscribe({
          channels: ['test-channel-error'],
          channelType: 'test-channel-error.v1',
          callback,
          requestId: testRequestId,
        });

        // Simulate response with failure - no waiting needed!
        mockWs.simulateMessage({
          id: testRequestId,
          data: {
            requestId: testRequestId,
            subscriptionId: 'error-sub',
            succeeded: [],
            failed: ['test-channel-error'],
          },
        });

        // Should reject due to failed channels
        await expect(subscriptionPromise).rejects.toThrow(
          'Request failed: test-channel-error',
        );
      });
    });

    it('rejects with a SubscriptionRefusedError when the gateway answers without opening the channels', async () => {
      await withService(async ({ service, getMockWebSocket }) => {
        await service.connect();
        const mockWs = getMockWebSocket();

        const refused = service.subscribe({
          channels: ['channel-a'],
          channelType: 'test-channel.v1',
          callback: vi.fn(),
          requestId: 'refused',
        });
        mockWs.simulateMessage(
          createResponseMessage('refused', {
            subscriptionId: 'sub',
            succeeded: [],
            failed: ['channel-a'],
          }),
        );
        const malformed = service.subscribe({
          channels: ['channel-a'],
          channelType: 'test-channel.v1',
          callback: vi.fn(),
          requestId: 'malformed',
        });
        mockWs.simulateMessage(
          createResponseMessage('malformed', {
            succeeded: ['channel-a'],
            failed: [],
          }),
        );

        const refusal = await refused.catch((error: unknown) => error);
        expect(refusal).toBeInstanceOf(SubscriptionRefusedError);
        expect(refusal).toMatchObject({ failed: ['channel-a'] });
        expect(String(refusal)).toBe('Error: Request failed: channel-a');
        await expect(malformed).rejects.toBeInstanceOf(
          SubscriptionRefusedError,
        );
      });
    });

    it('does not reject with a SubscriptionRefusedError when the request does not complete', async () => {
      await withService(async ({ service, getMockWebSocket }) => {
        const notConnected = await service
          .subscribe({
            channels: ['channel-a'],
            channelType: 'test-channel.v1',
            callback: vi.fn(),
          })
          .catch((error: unknown) => error);

        await service.connect();
        const mockWs = getMockWebSocket();
        const interrupted = service.subscribe({
          channels: ['channel-a'],
          channelType: 'test-channel.v1',
          callback: vi.fn(),
        });
        mockWs.simulateClose(1006, 'Abnormal closure');

        expect(notConnected).toBeInstanceOf(Error);
        expect(notConnected).not.toBeInstanceOf(SubscriptionRefusedError);
        await expect(interrupted).rejects.not.toBeInstanceOf(
          SubscriptionRefusedError,
        );
      });
    });

    it('rejects a mixed subscribe response that has no subscription id', async () => {
      await withService(async ({ service, getMockWebSocket }) => {
        await service.connect();
        const mockWs = getMockWebSocket();
        const pending = service.subscribe({
          channels: ['channel-a'],
          channelType: 'test-channel.v1',
          callback: vi.fn(),
          requestId: 'no-sub-id',
        });

        mockWs.simulateMessage({
          id: 'no-sub-id',
          data: {
            requestId: 'no-sub-id',
            subscriptionId: '',
            succeeded: ['channel-a'],
            failed: ['channel-b'],
          },
        });

        await expect(pending).rejects.toThrow(
          'Invalid subscription response: missing subscription ID',
        );
      });
    });

    it('leaves refused channels out of the stored subscription', async () => {
      await withService(async ({ service, getMockWebSocket }) => {
        await service.connect();
        const mockWs = getMockWebSocket();
        const pending = service.subscribe({
          channels: ['channel-a', 'channel-b'],
          channelType: 'test-channel.v1',
          callback: vi.fn(),
          requestId: 'partial-fail',
        });

        mockWs.simulateMessage({
          id: 'partial-fail',
          data: {
            requestId: 'partial-fail',
            subscriptionId: 'partial-fail-id',
            succeeded: ['channel-a'],
            failed: ['channel-b'],
          },
        });

        const subscription = await pending;
        expect(subscription.channels).toStrictEqual(['channel-a']);
        expect(subscription.failed).toStrictEqual(['channel-b']);
        expect(service.channelHasSubscription('channel-a')).toBe(true);
        expect(service.channelHasSubscription('channel-b')).toBe(false);
      });
    });

    it('stores succeeded and failed as the response sent them', async () => {
      await withService(async ({ service, getMockWebSocket }) => {
        await service.connect();
        const mockWs = getMockWebSocket();
        const pending = service.subscribe({
          channels: ['channel-a', 'channel-b'],
          channelType: 'test-channel.v1',
          callback: vi.fn(),
          requestId: 'overlap',
        });

        mockWs.simulateMessage({
          id: 'overlap',
          data: {
            requestId: 'overlap',
            subscriptionId: 'overlap-id',
            succeeded: ['channel-a', 'channel-b'],
            failed: ['channel-b'],
          },
        });

        const subscription = await pending;
        expect(subscription.channels).toStrictEqual(['channel-a', 'channel-b']);
        expect(subscription.failed).toStrictEqual(['channel-b']);
        expect(service.channelHasSubscription('channel-a')).toBe(true);
        expect(service.channelHasSubscription('channel-b')).toBe(true);
      });
    });

    it('rejects when the response omits succeeded', async () => {
      await withService(async ({ service, getMockWebSocket }) => {
        await service.connect();
        const mockWs = getMockWebSocket();
        const pending = service.subscribe({
          channels: ['channel-a', 'channel-b'],
          channelType: 'test-channel.v1',
          callback: vi.fn(),
          requestId: 'failed-only',
        });

        mockWs.simulateMessage({
          id: 'failed-only',
          data: {
            requestId: 'failed-only',
            subscriptionId: 'failed-only-id',
            failed: ['channel-b'],
          },
        });

        await expect(pending).rejects.toThrow('Request failed: channel-b');
        expect(service.channelHasSubscription('channel-a')).toBe(false);
        expect(service.channelHasSubscription('channel-b')).toBe(false);
      });
    });

    it('rejects when every requested channel is listed in failed and succeeded is omitted', async () => {
      await withService(async ({ service, getMockWebSocket }) => {
        await service.connect();
        const mockWs = getMockWebSocket();
        const pending = service.subscribe({
          channels: ['channel-a'],
          channelType: 'test-channel.v1',
          callback: vi.fn(),
          requestId: 'all-failed',
        });

        mockWs.simulateMessage({
          id: 'all-failed',
          data: {
            requestId: 'all-failed',
            subscriptionId: 'all-failed-id',
            failed: ['channel-a'],
          },
        });

        await expect(pending).rejects.toThrow('Request failed: channel-a');
        expect(service.channelHasSubscription('channel-a')).toBe(false);
      });
    });

    it('keeps the channels a subscribe response accepted', async () => {
      await withService(async ({ service, getMockWebSocket }) => {
        await service.connect();
        const mockWs = getMockWebSocket();
        const pending = service.subscribe({
          channels: ['channel-a', 'channel-b'],
          channelType: 'test-channel.v1',
          callback: vi.fn(),
          requestId: 'partial',
        });

        mockWs.simulateMessage({
          id: 'partial',
          data: {
            requestId: 'partial',
            subscriptionId: 'partial-id',
            succeeded: ['channel-a', 'channel-b'],
            failed: [],
          },
        });

        const subscription = await pending;
        expect(subscription.channels).toStrictEqual(['channel-a', 'channel-b']);
        expect(service.channelHasSubscription('channel-b')).toBe(true);

        const unsubscribe = service.unsubscribeChannels(['channel-a']);
        const sent = JSON.parse(
          String((mockWs.send as Mock).mock.calls.at(-1)?.[0]),
        ) as { data: { requestId: string } };
        mockWs.simulateMessage({
          id: sent.data.requestId,
          data: {
            requestId: sent.data.requestId,
            failed: [],
          },
        });
        await unsubscribe;

        expect(service.channelHasSubscription('channel-a')).toBe(false);
        expect(service.channelHasSubscription('channel-b')).toBe(true);
        expect(subscription.failed).toStrictEqual([]);
      });
    });

    it('returns refused channels to the caller and keeps them stored', async () => {
      await withService(async ({ service, getMockWebSocket }) => {
        await service.connect();
        const mockWs = getMockWebSocket();
        await createSubscription(service, mockWs, {
          channels: ['channel-a', 'channel-b'],
          callback: vi.fn(),
          requestId: 'refused-sub',
          subscriptionId: 'refused-id',
        });
        (mockWs.send as Mock).mockClear();

        const pending = service.unsubscribeChannels(['channel-a', 'channel-b']);
        const sent = JSON.parse(
          String((mockWs.send as Mock).mock.calls[0]?.[0]),
        ) as { data: { requestId: string } };
        mockWs.simulateMessage({
          id: sent.data.requestId,
          data: { requestId: sent.data.requestId, failed: ['channel-b'] },
        });

        expect(await pending).toStrictEqual({ failed: ['channel-b'] });
        expect(service.channelHasSubscription('channel-a')).toBe(false);
        expect(service.channelHasSubscription('channel-b')).toBe(true);
      });
    });

    it('keeps channels tracked when the unsubscribe reply omits failed', async () => {
      await withService(async ({ service, getMockWebSocket }) => {
        await service.connect();
        const mockWs = getMockWebSocket();
        await createSubscription(service, mockWs, {
          channels: ['channel-a'],
          callback: vi.fn(),
          requestId: 'no-failed-sub',
          subscriptionId: 'no-failed-id',
        });
        (mockWs.send as Mock).mockClear();

        const pending = service.unsubscribeChannels(['channel-a']);
        const sent = JSON.parse(
          String((mockWs.send as Mock).mock.calls[0]?.[0]),
        ) as { data: { requestId: string } };
        mockWs.simulateMessage({
          id: sent.data.requestId,
          data: { requestId: sent.data.requestId },
        });

        await expect(pending).rejects.toThrow('Invalid unsubscribe response');
        expect(service.channelHasSubscription('channel-a')).toBe(true);
      });
    });

    it('unsubscribes every channel on one subscription in one frame', async () => {
      await withService(async ({ service, getMockWebSocket }) => {
        await service.connect();
        const mockWs = getMockWebSocket();
        await createSubscription(service, mockWs, {
          channels: ['channel-a', 'channel-b', 'channel-c'],
          callback: vi.fn(),
          requestId: 'batch-sub',
          subscriptionId: 'batch-id',
        });
        (mockWs.send as Mock).mockClear();

        const pending = service.unsubscribeChannels([
          'channel-a',
          'channel-c',
          'missing',
        ]);
        const sent = JSON.parse(
          String((mockWs.send as Mock).mock.calls[0]?.[0]),
        ) as {
          event: string;
          data: { subscription: string; channels: string[]; requestId: string };
        };

        expect((mockWs.send as Mock).mock.calls).toHaveLength(1);
        expect(sent.event).toBe('unsubscribe');
        expect(sent.data.subscription).toBe('batch-id');
        expect(sent.data.channels).toStrictEqual(['channel-a', 'channel-c']);

        mockWs.simulateMessage({
          id: sent.data.requestId,
          data: {
            requestId: sent.data.requestId,
            failed: [],
          },
        });
        await pending;

        expect(service.channelHasSubscription('channel-a')).toBe(false);
        expect(service.channelHasSubscription('channel-c')).toBe(false);
        expect(service.channelHasSubscription('channel-b')).toBe(true);
      });
    });

    it('sends one unsubscribe frame per subscription', async () => {
      await withService(
        async ({ service, getMockWebSocket, completeAsyncOperations }) => {
          await service.connect();
          const mockWs = getMockWebSocket();
          await createSubscription(service, mockWs, {
            channels: ['channel-a', 'channel-b'],
            callback: vi.fn(),
            requestId: 'sub-one',
            subscriptionId: 'sub-one-id',
          });
          await createSubscription(service, mockWs, {
            channels: ['channel-c'],
            callback: vi.fn(),
            requestId: 'sub-two',
            subscriptionId: 'sub-two-id',
          });
          (mockWs.send as Mock).mockClear();

          const pending = service.unsubscribeChannels([
            'channel-a',
            'channel-b',
            'channel-c',
          ]);
          const first = JSON.parse(
            String((mockWs.send as Mock).mock.calls[0]?.[0]),
          ) as {
            data: {
              subscription: string;
              channels: string[];
              requestId: string;
            };
          };
          expect((mockWs.send as Mock).mock.calls).toHaveLength(1);
          expect(first.data.subscription).toBe('sub-one-id');
          expect(first.data.channels).toStrictEqual(['channel-a', 'channel-b']);

          mockWs.simulateMessage({
            id: first.data.requestId,
            data: { requestId: first.data.requestId, failed: [] },
          });
          await completeAsyncOperations(0);

          const second = JSON.parse(
            String((mockWs.send as Mock).mock.calls[1]?.[0]),
          ) as {
            data: {
              subscription: string;
              channels: string[];
              requestId: string;
            };
          };
          expect(second.data.subscription).toBe('sub-two-id');
          expect(second.data.channels).toStrictEqual(['channel-c']);

          mockWs.simulateMessage({
            id: second.data.requestId,
            data: { requestId: second.data.requestId, failed: [] },
          });
          await pending;

          expect(service.channelHasSubscription('channel-a')).toBe(false);
          expect(service.channelHasSubscription('channel-c')).toBe(false);
        },
      );
    });

    it('should handle unsubscribe errors and connection errors gracefully without throwing', async () => {
      await withService(async ({ service, getMockWebSocket }) => {
        await service.connect();
        const mockWs = getMockWebSocket();

        const mockCallback = vi.fn();
        const subscription = await createSubscription(service, mockWs, {
          channels: ['test-channel'],
          callback: mockCallback,
          requestId: 'test-subscription-unsub-error',
          subscriptionId: 'unsub-error-test',
        });

        // Mock sendRequest to throw error during unsubscribe
        vi.spyOn(service, 'sendRequest').mockImplementation(() => {
          return Promise.reject(new Error('Unsubscribe failed'));
        });

        await expect(subscription.unsubscribe()).rejects.toThrow(
          'Unsubscribe failed',
        );
      });
    });

    it('should throw error when subscription response is missing required subscription ID field', async () => {
      await withService(async ({ service, getMockWebSocket }) => {
        await service.connect();
        const mockWs = getMockWebSocket();

        const subscriptionPromise = service.subscribe({
          channels: ['invalid-test'],
          channelType: 'invalid-test.v1',
          callback: vi.fn(),
          requestId: 'test-missing-subscription-id',
        });

        // Send response without subscriptionId
        mockWs.simulateMessage({
          id: 'test-missing-subscription-id',
          data: {
            requestId: 'test-missing-subscription-id',
            succeeded: ['invalid-test'],
            failed: [],
          },
        });

        await expect(subscriptionPromise).rejects.toThrow(
          'Invalid subscription response: missing subscription ID',
        );
      });
    });

    it('should return false when checking for non-existent channel subscription', async () => {
      await withService(async ({ service }) => {
        expect(service.channelHasSubscription('non-existent')).toBe(false);
      });
    });

    it('should return true when checking for existing channel subscription and return false when checking for non-existent channel subscription', async () => {
      await withService(async ({ service, getMockWebSocket }) => {
        await service.connect();
        const mockWs = getMockWebSocket();
        const mockCallback = vi.fn();

        const subscribePromise = service.subscribe({
          channels: ['test-channel'],
          channelType: 'test-channel.v1',
          callback: mockCallback,
          requestId: 'test-sub-id',
        });

        mockWs.simulateMessage({
          id: 'test-sub-id',
          data: {
            requestId: 'test-sub-id',
            subscriptionId: 'sub-123',
            succeeded: ['test-channel'],
            failed: [],
          },
        });

        const subscription = await subscribePromise;

        expect(service.channelHasSubscription('test-channel')).toBe(true);

        // Test unsubscribe cleanup
        const unsubscribePromise = subscription.unsubscribe('unsub-req-id');

        mockWs.simulateMessage({
          id: 'unsub-req-id',
          data: {
            requestId: 'unsub-req-id',
            succeeded: ['test-channel'],
            failed: [],
          },
        });

        await unsubscribePromise;

        // Subscription should be cleaned up
        expect(service.channelHasSubscription('test-channel')).toBe(false);
      });
    });

    it('should find all subscriptions matching a channel prefix pattern', async () => {
      await withService(async ({ service, getMockWebSocket }) => {
        await service.connect();
        const mockWs = getMockWebSocket();
        const callback = vi.fn();

        await createSubscription(service, mockWs, {
          channels: ['account-activity.v1.address1', 'other-prefix.v1.test'],
          callback,
          requestId: 'test-prefix-sub',
          subscriptionId: 'sub-1',
        });

        const matches =
          service.findSubscriptionsByChannelPrefix('account-activity');
        expect(matches).toHaveLength(1);
        expect(matches[0].subscriptionId).toBe('sub-1');
        expect(
          service.findSubscriptionsByChannelPrefix('non-existent'),
        ).toStrictEqual([]);
      });
    });
  });

  // =====================================================
  // MESSAGE HANDLING TESTS
  // =====================================================
  describe('message handling', () => {
    it('should silently ignore invalid JSON messages and trigger parseMessage error handling', async () => {
      await withService(async ({ service, getMockWebSocket }) => {
        await service.connect();
        const mockWs = getMockWebSocket();

        const channelCallback = vi.fn();
        service.addChannelCallback({
          channelName: 'test-channel',
          callback: channelCallback,
        });

        const subscriptionCallback = vi.fn();
        await createSubscription(service, mockWs, {
          channels: ['test-channel'],
          callback: subscriptionCallback,
          requestId: 'test-parse-message-invalid-json',
          subscriptionId: 'test-sub-123',
        });

        channelCallback.mockClear();
        subscriptionCallback.mockClear();

        const invalidJsonMessages = [
          'invalid json string',
          '{ incomplete json',
          '{ "malformed": json }',
          'not json at all',
          '{ "unclosed": "quote }',
          '{ "trailing": "comma", }',
          'random text with { brackets',
        ];

        for (const invalidJson of invalidJsonMessages) {
          const invalidEvent = new MessageEvent('message', {
            data: invalidJson,
          });
          mockWs.onmessage?.(invalidEvent);
        }

        expect(channelCallback).not.toHaveBeenCalled();
        expect(subscriptionCallback).not.toHaveBeenCalled();
        expect(service.getConnectionInfo().state).toBe(
          WebSocketState.CONNECTED,
        );

        const validNotification = {
          event: 'notification',
          subscriptionId: 'test-sub-123',
          channel: 'test-channel',
          data: { message: 'valid notification after invalid json' },
          timestamp: 1760344704595,
        };
        mockWs.simulateMessage(validNotification);

        expect(subscriptionCallback).toHaveBeenCalledTimes(1);
        expect(subscriptionCallback).toHaveBeenCalledWith(validNotification);
      });
    });

    it('should not process duplicate messages that have both subscriptionId and channel fields', async () => {
      await withService(async ({ service, getMockWebSocket }) => {
        await service.connect();

        const subscriptionCallback = vi.fn();
        const channelCallback = vi.fn();
        const mockWs = getMockWebSocket();

        // Set up subscription callback
        await createSubscription(service, mockWs, {
          channels: ['test-channel'],
          callback: subscriptionCallback,
          requestId: 'test-duplicate-handling-subscribe',
          subscriptionId: 'sub-123',
        });

        // Set up channel callback for the same channel
        service.addChannelCallback({
          channelName: 'test-channel',
          callback: channelCallback,
        });

        // Clear any previous calls
        subscriptionCallback.mockClear();
        channelCallback.mockClear();

        // Send a notification with BOTH subscriptionId and channel
        const notificationWithBoth = {
          event: 'notification',
          subscriptionId: 'sub-123',
          channel: 'test-channel',
          data: { message: 'test notification with both properties' },
          timestamp: 1760344704595,
        };
        mockWs.simulateMessage(notificationWithBoth);

        // The subscription callback should be called (has subscriptionId)
        expect(subscriptionCallback).toHaveBeenCalledTimes(1);
        expect(subscriptionCallback).toHaveBeenCalledWith(notificationWithBoth);

        // The channel callback should NOT be called (prevented by return statement)
        expect(channelCallback).not.toHaveBeenCalled();

        // Clear calls for next test
        subscriptionCallback.mockClear();
        channelCallback.mockClear();

        // Send a notification with ONLY channel (no subscriptionId)
        const notificationChannelOnly = {
          event: 'notification',
          channel: 'test-channel',
          data: { message: 'test notification with channel only' },
          timestamp: 1760344704696,
        };
        mockWs.simulateMessage(notificationChannelOnly);

        // The subscription callback should NOT be called (no subscriptionId)
        expect(subscriptionCallback).not.toHaveBeenCalled();

        // The channel callback should be called (has channel)
        expect(channelCallback).toHaveBeenCalledTimes(1);
        expect(channelCallback).toHaveBeenCalledWith(notificationChannelOnly);
      });
    });

    it('should properly clear all pending requests and their timeouts during WebSocket disconnect', async () => {
      await withService(async ({ service }) => {
        await service.connect();

        const requestPromise = service.sendRequest({
          event: 'test-request',
          data: { test: true },
        });

        service.disconnect();

        await expect(requestPromise).rejects.toThrow(
          'WebSocket connection closed: 4999 Internal: Manual disconnect',
        );
      });
    });

    it('should handle WebSocket send errors by calling error handler and logging the error', async () => {
      await withService(async ({ service, getMockWebSocket }) => {
        await service.connect();
        const mockWs = getMockWebSocket();

        // Mock send to throw error
        mockWs.send.mockImplementation(() => {
          throw new Error('Send failed');
        });

        const testMessage = {
          event: 'test-event',
          data: {
            requestId: 'test-req-1',
            type: 'test',
            payload: { key: 'value' },
          },
        };

        // Should handle error and call error handler
        expect(() => service.sendMessage(testMessage)).toThrow('Send failed');
      });
    });

    it('should handle channel callback management comprehensively including add, remove, and get operations', async () => {
      await withService(
        { mockWebSocketOptions: { autoConnect: false } },
        async ({ service }) => {
          const originalCallback = vi.fn();
          const duplicateCallback = vi.fn();

          // Add channel callback first time
          service.addChannelCallback({
            channelName: 'test-channel-duplicate',
            callback: originalCallback,
          });

          expect(service.getChannelCallbacks()).toHaveLength(1);

          // Add same channel callback again - should replace the existing one
          service.addChannelCallback({
            channelName: 'test-channel-duplicate',
            callback: duplicateCallback,
          });

          expect(service.getChannelCallbacks()).toHaveLength(1);

          // Add different channel callback
          service.addChannelCallback({
            channelName: 'different-channel',
            callback: vi.fn(),
          });

          expect(service.getChannelCallbacks()).toHaveLength(2);

          // Remove callback - should return true
          expect(service.removeChannelCallback('test-channel-duplicate')).toBe(
            true,
          );
          expect(service.getChannelCallbacks()).toHaveLength(1);

          // Try to remove non-existent callback - should return false
          expect(service.removeChannelCallback('non-existent-channel')).toBe(
            false,
          );
        },
      );
    });

    it('should handle server responses for non-existent requests gracefully', async () => {
      await withService(async ({ service, getMockWebSocket }) => {
        await service.connect();
        const mockWs = getMockWebSocket();

        // Send response for non-existent request
        mockWs.simulateMessage({
          event: 'response',
          data: {
            requestId: 'non-existent-request',
            result: 'test',
          },
        });

        // Should not crash
        expect(service.getConnectionInfo().state).toBe(
          WebSocketState.CONNECTED,
        );
      });
    });

    it('should handle channel messages when no callbacks are registered', async () => {
      await withService(async ({ service, getMockWebSocket }) => {
        await service.connect();
        const mockWs = getMockWebSocket();

        // Send channel message with no callbacks registered
        mockWs.simulateMessage({
          event: 'notification',
          channel: 'test-channel',
          data: { test: 'data' },
          timestamp: 1760344704595,
        });

        // Should not crash
        expect(service.getConnectionInfo().state).toBe(
          WebSocketState.CONNECTED,
        );
      });
    });

    it('should handle subscription notifications with null subscriptionId', async () => {
      await withService(async ({ service, getMockWebSocket }) => {
        await service.connect();
        const mockWs = getMockWebSocket();

        const channelCallback = vi.fn();
        service.addChannelCallback({
          channelName: 'test-channel',
          callback: channelCallback,
        });

        // Send notification with null subscriptionId
        const notification = {
          event: 'notification',
          channel: 'test-channel',
          subscriptionId: null,
          data: { test: 'data' },
          timestamp: 1760344704595,
        };

        mockWs.simulateMessage(notification);

        // Should fall through to channel callback
        expect(channelCallback).toHaveBeenCalledWith(notification);
      });
    });

    it('should handle notifications with unknown subscriptionId by falling through to channel callback', async () => {
      await withService(async ({ service, getMockWebSocket }) => {
        await service.connect();
        const mockWs = getMockWebSocket();

        const channelCallback = vi.fn();
        service.addChannelCallback({
          channelName: 'test-channel',
          callback: channelCallback,
        });

        // Send notification with subscriptionId that doesn't exist in subscriptions map
        const notification = {
          event: 'notification',
          channel: 'test-channel',
          subscriptionId: 'non-existent-sub-id',
          data: { test: 'data' },
          timestamp: 1760344704595,
        };

        mockWs.simulateMessage(notification);

        // Should fall through to channel callback since subscription doesn't exist
        expect(channelCallback).toHaveBeenCalledWith(notification);
      });
    });

    it('should stringify non-string WebSocket message payloads before parsing', async () => {
      await withService(async ({ service, getMockWebSocket }) => {
        await service.connect();
        const mockWs = getMockWebSocket();
        const channelCallback = vi.fn();

        service.addChannelCallback({
          channelName: 'test-channel',
          callback: channelCallback,
        });

        mockWs.simulateRawMessage({
          toString() {
            return JSON.stringify({
              channel: 'test-channel',
              event: 'notification',
              data: { value: 1 },
              timestamp: 1760344704595,
            });
          },
        });

        expect(channelCallback).toHaveBeenCalledWith(
          expect.objectContaining({
            channel: 'test-channel',
            data: { value: 1 },
          }),
        );
      });
    });

    it('should leave messages unchanged when nested data has no channel', async () => {
      await withService(async ({ service, getMockWebSocket }) => {
        await service.connect();
        const mockWs = getMockWebSocket();
        const channelCallback = vi.fn();

        service.addChannelCallback({
          channelName: 'test-channel',
          callback: channelCallback,
        });

        mockWs.simulateMessage({
          event: 'data',
          data: { foo: 'bar' },
        });

        expect(channelCallback).not.toHaveBeenCalled();
      });
    });

    it('should leave messages unchanged when nested data is not an object', async () => {
      await withService(async ({ service, getMockWebSocket }) => {
        await service.connect();
        const mockWs = getMockWebSocket();
        const channelCallback = vi.fn();

        service.addChannelCallback({
          channelName: 'test-channel',
          callback: channelCallback,
        });

        mockWs.simulateMessage({
          event: 'data',
          data: 'not-an-object',
        });

        expect(channelCallback).not.toHaveBeenCalled();
      });
    });

    it('should treat messages with requestId in data as server responses', async () => {
      await withService(async ({ service, getMockWebSocket }) => {
        await service.connect();
        const mockWs = getMockWebSocket();
        const channelCallback = vi.fn();

        service.addChannelCallback({
          channelName: 'market-data.v1.test',
          callback: channelCallback,
        });

        mockWs.simulateMessage({
          event: 'notification',
          channel: 'market-data.v1.test',
          subscriptionId: 'sub-market-data',
          data: { requestId: 'orphaned-request-id', price: '100' },
          timestamp: 1760344704595,
        });

        expect(channelCallback).not.toHaveBeenCalled();
      });
    });

    it('should skip subscription notifications when the matched subscription has no callback', async () => {
      await withService(async ({ service, getMockWebSocket }) => {
        await service.connect();
        const mockWs = getMockWebSocket();
        const channel =
          'account-activity.v1.eip155:0:0x1234567890123456789012345678901234567890';
        const subscriptionId = 'sub-no-callback';
        const requestId = 'test-no-callback-subscribe';

        const subscriptionPromise = service.subscribe({
          channels: [channel],
          channelType: 'account-activity.v1',
          callback: undefined as unknown as (
            notification: ServerNotificationMessage,
          ) => void,
          requestId,
        });

        mockWs.simulateMessage(
          createResponseMessage(requestId, {
            subscriptionId,
            succeeded: [channel],
            failed: [],
          }),
        );

        await subscriptionPromise;

        const channelCallback = vi.fn();
        service.addChannelCallback({
          channelName: channel,
          callback: channelCallback,
        });

        mockWs.simulateMessage({
          event: 'notification',
          channel,
          subscriptionId,
          data: { address: '0x1234567890123456789012345678901234567890' },
          timestamp: 1760344704595,
        });

        expect(channelCallback).toHaveBeenCalled();
      });
    });

    it('should handle sendRequest errors when sendMessage fails', async () => {
      await withService(async ({ service }) => {
        await service.connect();

        vi.spyOn(service, 'sendMessage').mockImplementation(() => {
          throw new Error('Send failed');
        });

        await expect(
          service.sendRequest({ event: 'test', data: {} }),
        ).rejects.toThrow('Send failed');
      });
    });

    it('should handle sendRequest errors with non-Error objects', async () => {
      await withService(async ({ service }) => {
        await service.connect();

        vi.spyOn(service, 'sendMessage').mockImplementation(() => {
          // eslint-disable-next-line @typescript-eslint/only-throw-error
          throw 'String error';
        });

        await expect(
          service.sendRequest({ event: 'test', data: {} }),
        ).rejects.toThrow('String error');
      });
    });
  });

  describe('authentication flows', () => {
    it('should handle authentication state changes by disconnecting WebSocket when user signs out', async () => {
      await withService({ options: {} }, async ({ service, rootMessenger }) => {
        // Start with signed in state by publishing event
        rootMessenger.publish(
          'AuthenticationController:stateChange',
          { isSignedIn: true },
          [],
        );

        // Trigger a failed connection to increment reconnection attempts
        try {
          await service.connect();
        } catch {
          // Expected to fail
        }

        // Simulate user signing out (wallet locked OR signed out) by publishing event
        rootMessenger.publish(
          'AuthenticationController:stateChange',
          { isSignedIn: false },
          [],
        );

        // Assert that reconnection attempts were reset to 0 when user signs out
        expect(service.getConnectionInfo().reconnectAttempts).toBe(0);
      });
    });

    it('should trigger connection when KeyringController:unlock event is published', async () => {
      await withService(async ({ service, rootMessenger }) => {
        const connectSpy = vi.spyOn(service, 'connect');

        rootMessenger.publish('KeyringController:unlock');

        expect(connectSpy).toHaveBeenCalled();
      });
    });

    it('should trigger disconnection when KeyringController:lock event is published', async () => {
      await withService(async ({ service, rootMessenger }) => {
        await service.connect();
        const disconnectSpy = vi.spyOn(service, 'disconnect');

        rootMessenger.publish('KeyringController:lock');

        expect(disconnectSpy).toHaveBeenCalled();
      });
    });

    it('should handle getBearerToken error during connection by scheduling reconnect', async () => {
      await withService(
        {
          options: {},
          mockWebSocketOptions: { autoConnect: false },
        },
        async ({ service, mocks }) => {
          const authError = new Error('Auth error');
          mocks.getBearerToken.mockRejectedValueOnce(authError);

          // connect() will catch the error and schedule reconnect (not throw)
          await service.connect();

          // Initial state should be DISCONNECTED since connection failed
          expect(service.getConnectionInfo().state).toBe(
            WebSocketState.DISCONNECTED,
          );
          expect(mocks.getBearerToken).toHaveBeenCalled();

          // Verify reconnect was scheduled (attempts should be incremented)
          expect(service.getConnectionInfo().reconnectAttempts).toBeGreaterThan(
            0,
          );
        },
      );
    });

    it('should handle null bearer token by scheduling reconnect', async () => {
      await withService(
        {
          options: {},
          mockWebSocketOptions: { autoConnect: false },
        },
        async ({ service, mocks }) => {
          // Return null to simulate user not signed in
          mocks.getBearerToken.mockResolvedValueOnce(null);

          // connect() will catch the authentication error and schedule reconnect
          await service.connect();

          // Should be in DISCONNECTED state
          expect(service.getConnectionInfo().state).toBe(
            WebSocketState.DISCONNECTED,
          );
          expect(mocks.getBearerToken).toHaveBeenCalled();

          // Verify reconnect was scheduled
          expect(service.getConnectionInfo().reconnectAttempts).toBeGreaterThan(
            0,
          );
        },
      );
    });
  });

  // =====================================================
  // ENABLED CALLBACK TESTS
  // =====================================================
  describe('enabledCallback functionality', () => {
    it('should respect enabledCallback returning false during connection by rejecting with disabled error', async () => {
      const mockEnabledCallback = vi.fn().mockReturnValue(false);
      await withService(
        {
          options: {
            isEnabled: mockEnabledCallback,
          },
          mockWebSocketOptions: { autoConnect: false },
        },
        async ({ service }) => {
          // Attempt to connect when disabled - should return early
          await service.connect();

          // Verify enabledCallback was consulted
          expect(mockEnabledCallback).toHaveBeenCalled();

          // Should remain disconnected when callback returns false
          expect(service.getConnectionInfo().state).toBe(
            WebSocketState.DISCONNECTED,
          );

          // Reconnection attempts should be cleared (reset to 0)
          expect(service.getConnectionInfo().reconnectAttempts).toBe(0);
        },
      );
    });

    it('should stop reconnection when isEnabled returns false during scheduled reconnect', async () => {
      const mockEnabledCallback = vi.fn().mockReturnValue(true);
      await withService(
        {
          options: {
            isEnabled: mockEnabledCallback,
            reconnectDelay: 50,
          },
        },
        async ({ service, getMockWebSocket, completeAsyncOperations }) => {
          // Mock Math.random to make Cockatiel's jitter deterministic
          vi.spyOn(Math, 'random').mockReturnValue(0);

          await service.connect();
          const mockWs = getMockWebSocket();

          mockEnabledCallback.mockClear();

          // Simulate connection loss
          mockWs.simulateClose(1006, 'Connection lost');
          await completeAsyncOperations(0);

          expect(service.getConnectionInfo().reconnectAttempts).toBe(1);

          // Disable the service
          mockEnabledCallback.mockReturnValue(false);

          // Advance time to trigger reconnection check
          await completeAsyncOperations(70);

          // The timer calls connect(), which returns without opening a socket.
          // The failed attempt stays counted.
          expect(mockEnabledCallback).toHaveBeenCalled();
          expect(service.getConnectionInfo().reconnectAttempts).toBe(1);
          expect(service.getConnectionInfo().state).toBe(
            WebSocketState.DISCONNECTED,
          );
        },
      );
    });
  });

  // =====================================================
  // BASIC FUNCTIONALITY TESTS
  // =====================================================
  describe('isBasicFunctionality', () => {
    it('does not connect when basic functionality is off', async () => {
      const isBasicFunctionality = vi.fn().mockReturnValue(false);
      await withService(
        {
          options: { isBasicFunctionality },
          mockWebSocketOptions: { autoConnect: false },
        },
        async ({ service }) => {
          await service.connect();

          expect(isBasicFunctionality).toHaveBeenCalled();
          expect(service.getConnectionInfo().state).toBe(
            WebSocketState.DISCONNECTED,
          );
          expect(service.getConnectionInfo().reconnectAttempts).toBe(0);
        },
      );
    });

    it('does not connect when the feature flag is on but basic functionality is off', async () => {
      await withService(
        {
          options: {
            isEnabled: () => true,
            isBasicFunctionality: () => false,
          },
          mockWebSocketOptions: { autoConnect: false },
        },
        async ({ service, mocks }) => {
          await service.connect();

          expect(service.getConnectionInfo().state).toBe(
            WebSocketState.DISCONNECTED,
          );
          expect(mocks.getBearerToken).not.toHaveBeenCalled();
        },
      );
    });

    it('stops a scheduled reconnect when basic functionality turns off', async () => {
      const isBasicFunctionality = vi.fn().mockReturnValue(true);
      await withService(
        {
          options: {
            isBasicFunctionality,
            reconnectDelay: 50,
          },
        },
        async ({ service, getMockWebSocket, completeAsyncOperations }) => {
          vi.spyOn(Math, 'random').mockReturnValue(0);

          await service.connect();
          const mockWs = getMockWebSocket();
          isBasicFunctionality.mockClear();

          mockWs.simulateClose(1006, 'Connection lost');
          await completeAsyncOperations(0);
          expect(service.getConnectionInfo().reconnectAttempts).toBe(1);

          isBasicFunctionality.mockReturnValue(false);
          await completeAsyncOperations(70);

          // The timer calls connect(), which returns without opening a socket.
          // The failed attempt stays counted.
          expect(isBasicFunctionality).toHaveBeenCalled();
          expect(service.getConnectionInfo().reconnectAttempts).toBe(1);
          expect(service.getConnectionInfo().state).toBe(
            WebSocketState.DISCONNECTED,
          );
        },
      );
    });

    it('disconnects an open socket when basic functionality turns off', async () => {
      let isBasic = true;
      let onChange: (() => void) | undefined;
      await withService(
        {
          options: {
            isBasicFunctionality: () => isBasic,
            subscribeToBasicFunctionalityChange: (callback) => {
              onChange = callback;
              return (): void => undefined;
            },
          },
        },
        async ({ service, getMockWebSocket }) => {
          await service.connect();
          expect(service.getConnectionInfo().state).toBe(
            WebSocketState.CONNECTED,
          );

          isBasic = false;
          onChange?.();

          expect(service.getConnectionInfo().state).toBe(
            WebSocketState.DISCONNECTED,
          );
          expect(getMockWebSocket().close).toHaveBeenCalled();
          expect(service.getConnectionInfo().reconnectAttempts).toBe(0);
        },
      );
    });

    it('connects when basic functionality turns back on', async () => {
      let isBasic = false;
      let onChange: (() => void) | undefined;
      await withService(
        {
          options: {
            isBasicFunctionality: () => isBasic,
            subscribeToBasicFunctionalityChange: (callback) => {
              onChange = callback;
              return (): void => undefined;
            },
          },
        },
        async ({ service, completeAsyncOperations }) => {
          await service.connect();
          expect(service.getConnectionInfo().state).toBe(
            WebSocketState.DISCONNECTED,
          );

          isBasic = true;
          onChange?.();
          await completeAsyncOperations();

          expect(service.getConnectionInfo().state).toBe(
            WebSocketState.CONNECTED,
          );
        },
      );
    });

    it('cancels a pending reconnect when basic functionality turns off', async () => {
      let isBasic = true;
      let onChange: (() => void) | undefined;
      await withService(
        {
          options: {
            isBasicFunctionality: () => isBasic,
            subscribeToBasicFunctionalityChange: (callback) => {
              onChange = callback;
              return (): void => undefined;
            },
            reconnectDelay: 50,
          },
        },
        async ({ service, getMockWebSocket, completeAsyncOperations }) => {
          vi.spyOn(Math, 'random').mockReturnValue(0);
          await service.connect();
          getMockWebSocket().simulateClose(1006, 'Connection lost');
          await completeAsyncOperations(0);
          expect(service.getConnectionInfo().reconnectAttempts).toBe(1);

          isBasic = false;
          onChange?.();

          // The socket is already gone, so disconnect() only cancels the timer.
          // The failed attempt stays counted, and the delay must not open another
          // socket or schedule a further retry.
          expect(service.getConnectionInfo().reconnectAttempts).toBe(1);
          await completeAsyncOperations(200);
          expect(service.getConnectionInfo().state).toBe(
            WebSocketState.DISCONNECTED,
          );
          expect(service.getConnectionInfo().reconnectAttempts).toBe(1);
        },
      );
    });

    it('keeps an open socket when only the feature flag turns off', async () => {
      let isEnabled = true;
      await withService(
        { options: { isEnabled: () => isEnabled } },
        async ({ service }) => {
          await service.connect();
          isEnabled = false;
          await service.connect();

          expect(service.getConnectionInfo().state).toBe(
            WebSocketState.CONNECTED,
          );
        },
      );
    });

    it('does not open a socket when basic functionality turns off while awaiting the bearer token', async () => {
      let isBasic = true;
      await withService(
        { options: { isBasicFunctionality: () => isBasic } },
        async ({ service, mocks, completeAsyncOperations }) => {
          mocks.getBearerToken.mockImplementation(async () => {
            isBasic = false;
            return 'token';
          });

          await service.connect();
          await completeAsyncOperations();

          expect(service.getConnectionInfo().state).toBe(
            WebSocketState.DISCONNECTED,
          );
          expect(service.getConnectionInfo().reconnectAttempts).toBe(0);
        },
      );
    });

    it('closes the socket when basic functionality turns off during the handshake', async () => {
      let isBasic = true;
      await withService(
        {
          options: { isBasicFunctionality: () => isBasic },
          mockWebSocketOptions: { autoConnect: false },
        },
        async ({ service, getMockWebSocket, completeAsyncOperations }) => {
          const connectPromise = service.connect();
          await completeAsyncOperations();

          isBasic = false;
          getMockWebSocket().triggerOpen();
          await connectPromise;
          await completeAsyncOperations();

          expect(getMockWebSocket().close).toHaveBeenCalled();
          expect(service.getConnectionInfo().state).toBe(
            WebSocketState.DISCONNECTED,
          );
        },
      );
    });

    it('unsubscribes from basic functionality changes on destroy', async () => {
      const unsubscribe = vi.fn();
      await withService(
        {
          options: {
            subscribeToBasicFunctionalityChange: () => unsubscribe,
          },
          mockWebSocketOptions: { autoConnect: false },
        },
        async ({ service }) => {
          service.destroy();
          expect(unsubscribe).toHaveBeenCalledTimes(1);
        },
      );
    });
  });

  // =====================================================
  // LIFECYCLE AND CLEANUP TESTS
  // =====================================================
  describe('destroy', () => {
    it('should clean up all resources including timers, subscriptions, and pending requests on destroy', async () => {
      await withService(async ({ service, getMockWebSocket }) => {
        await service.connect();
        const mockWs = getMockWebSocket();

        // Create a subscription
        const mockCallback = vi.fn();
        await createSubscription(service, mockWs, {
          channels: ['test-cleanup'],
          callback: mockCallback,
          requestId: 'cleanup-test',
          subscriptionId: 'cleanup-sub',
        });

        // Start a request (to create pending request)
        const requestPromise = service.sendRequest({
          event: 'test-event',
          data: {},
        });

        // Destroy the service
        service.destroy();

        // Pending request should be rejected
        await expect(requestPromise).rejects.toThrow(
          'WebSocket connection closed: 4999 Internal: Manual disconnect',
        );

        // Verify service is in disconnected state
        expect(service.getConnectionInfo().state).toBe(
          WebSocketState.DISCONNECTED,
        );
      });
    });
  });

  // =====================================================
  // SHARED SUBSCRIPTION REGISTRY TESTS
  // =====================================================
  describe('shared subscription registry', () => {
    const CHANNEL = 'shared.v1.channel-a';
    const OTHER_CHANNEL = 'shared.v1.channel-b';
    const CHANNEL_TYPE = 'shared.v1';
    const GRACE_PERIOD_MS = 3000;

    type SentFrame = {
      event: string;
      data: { requestId: string; channels?: string[]; subscription?: string };
    };

    const flush = async (): Promise<void> => {
      for (let i = 0; i < 3; i++) {
        await flushPromises();
      }
    };

    const advance = async (ms: number): Promise<void> => {
      vi.advanceTimersByTime(ms);
      await flush();
    };

    const getSentFrames = (mockWs: MockWebSocket, event: string): SentFrame[] =>
      mockWs.send.mock.calls
        .map(([raw]) => JSON.parse(raw) as SentFrame)
        .filter((frame) => frame.event === event);

    const getSentChannels = (mockWs: MockWebSocket, event: string): string[] =>
      getSentFrames(mockWs, event).flatMap(
        (frame) => frame.data.channels ?? [],
      );

    const answerLastFrame = async (
      mockWs: MockWebSocket,
      event: string,
      data: Record<string, unknown>,
    ): Promise<void> => {
      await flush();
      const frame = getSentFrames(mockWs, event).at(-1);
      if (!frame) {
        throw new Error(`No ${event} frame was sent`);
      }
      mockWs.simulateMessage(createResponseMessage(frame.data.requestId, data));
      await flush();
    };

    const acceptSubscribe = async (
      mockWs: MockWebSocket,
      channel: string,
    ): Promise<void> =>
      await answerLastFrame(mockWs, 'subscribe', {
        subscriptionId: `sub-${channel}`,
        succeeded: [channel],
        failed: [],
      });

    const refuseSubscribe = async (
      mockWs: MockWebSocket,
      channel: string,
    ): Promise<void> =>
      await answerLastFrame(mockWs, 'subscribe', {
        subscriptionId: `sub-${channel}`,
        succeeded: [],
        failed: [channel],
      });

    const buildNotification = (
      channel: string,
      subscriptionId?: string,
    ): ServerNotificationMessage => ({
      event: 'notification',
      channel,
      ...(subscriptionId === undefined ? {} : { subscriptionId }),
      data: { value: 1 },
      timestamp: Date.now(),
    });

    /**
     * Drop the socket unexpectedly and wait for the service to reconnect.
     *
     * @param mockWs - The socket to drop.
     * @param getMockWebSocket - Returns the most recent socket.
     * @returns The socket the service reconnected with.
     */
    const dropAndReconnect = async (
      mockWs: MockWebSocket,
      getMockWebSocket: () => MockWebSocket,
    ): Promise<MockWebSocket> => {
      mockWs.simulateClose(1006, 'Abnormal closure');
      await flush();
      await advance(200);
      const reconnected = getMockWebSocket();
      expect(reconnected).not.toBe(mockWs);
      return reconnected;
    };

    describe('subscribeShared', () => {
      it('opens one server subscription for two holders of the same channel', async () => {
        await withService(async ({ service, getMockWebSocket }) => {
          await service.connect();
          const mockWs = getMockWebSocket();
          const firstCallback = vi.fn();
          const secondCallback = vi.fn();

          const first = service.subscribeShared({
            channel: CHANNEL,
            channelType: CHANNEL_TYPE,
            callback: firstCallback,
          });
          const second = service.subscribeShared({
            channel: CHANNEL,
            channelType: CHANNEL_TYPE,
            callback: secondCallback,
          });
          await acceptSubscribe(mockWs, CHANNEL);
          await first.ready;
          await second.ready;

          expect(first.channel).toBe(CHANNEL);
          expect(getSentFrames(mockWs, 'subscribe')).toStrictEqual([
            {
              event: 'subscribe',
              data: { channels: [CHANNEL], requestId: expect.any(String) },
            },
          ]);
          expect(service.channelHasSubscription(CHANNEL)).toBe(true);

          const notification = buildNotification(CHANNEL, `sub-${CHANNEL}`);
          mockWs.simulateMessage(notification);

          expect(firstCallback).toHaveBeenCalledTimes(1);
          expect(firstCallback).toHaveBeenCalledWith(notification);
          expect(secondCallback).toHaveBeenCalledTimes(1);
          expect(secondCallback).toHaveBeenCalledWith(notification);
        });
      });

      it('unsubscribes on the server only after the last holder releases the channel and the grace period passes', async () => {
        await withService(async ({ service, getMockWebSocket }) => {
          await service.connect();
          const mockWs = getMockWebSocket();
          const firstCallback = vi.fn();
          const secondCallback = vi.fn();
          const first = service.subscribeShared({
            channel: CHANNEL,
            channelType: CHANNEL_TYPE,
            callback: firstCallback,
          });
          const second = service.subscribeShared({
            channel: CHANNEL,
            channelType: CHANNEL_TYPE,
            callback: secondCallback,
          });
          await acceptSubscribe(mockWs, CHANNEL);

          await first.unsubscribe();
          await advance(GRACE_PERIOD_MS);

          expect(getSentFrames(mockWs, 'unsubscribe')).toHaveLength(0);

          mockWs.simulateMessage(buildNotification(CHANNEL));

          expect(firstCallback).not.toHaveBeenCalled();
          expect(secondCallback).toHaveBeenCalledTimes(1);

          await second.unsubscribe();
          await advance(GRACE_PERIOD_MS - 1);

          expect(getSentFrames(mockWs, 'unsubscribe')).toHaveLength(0);

          await advance(1);

          expect(getSentFrames(mockWs, 'unsubscribe')).toStrictEqual([
            {
              event: 'unsubscribe',
              data: {
                subscription: `sub-${CHANNEL}`,
                channels: [CHANNEL],
                requestId: expect.any(String),
              },
            },
          ]);

          await answerLastFrame(mockWs, 'unsubscribe', { failed: [] });

          expect(service.channelHasSubscription(CHANNEL)).toBe(false);
        });
      });

      it('releases a holder only once when unsubscribe is called twice', async () => {
        await withService(async ({ service, getMockWebSocket }) => {
          await service.connect();
          const mockWs = getMockWebSocket();
          const first = service.subscribeShared({
            channel: CHANNEL,
            channelType: CHANNEL_TYPE,
            callback: vi.fn(),
          });
          const second = service.subscribeShared({
            channel: CHANNEL,
            channelType: CHANNEL_TYPE,
            callback: vi.fn(),
          });
          await acceptSubscribe(mockWs, CHANNEL);

          await first.unsubscribe();
          await first.unsubscribe();
          await advance(GRACE_PERIOD_MS);

          expect(getSentFrames(mockWs, 'unsubscribe')).toHaveLength(0);

          await second.unsubscribe();
          await advance(GRACE_PERIOD_MS);

          expect(getSentFrames(mockWs, 'unsubscribe')).toHaveLength(1);
        });
      });

      it('reuses the server subscription when a holder arrives during the grace period', async () => {
        await withService(async ({ service, getMockWebSocket }) => {
          await service.connect();
          const mockWs = getMockWebSocket();
          const first = service.subscribeShared({
            channel: CHANNEL,
            channelType: CHANNEL_TYPE,
            callback: vi.fn(),
          });
          await acceptSubscribe(mockWs, CHANNEL);
          await first.unsubscribe();
          await advance(GRACE_PERIOD_MS - 1);

          const secondCallback = vi.fn();
          const second = service.subscribeShared({
            channel: CHANNEL,
            channelType: CHANNEL_TYPE,
            callback: secondCallback,
          });
          await second.ready;
          await advance(GRACE_PERIOD_MS);

          expect(getSentFrames(mockWs, 'subscribe')).toHaveLength(1);
          expect(getSentFrames(mockWs, 'unsubscribe')).toHaveLength(0);

          mockWs.simulateMessage(buildNotification(CHANNEL));

          expect(secondCallback).toHaveBeenCalledTimes(1);
        });
      });

      it("keeps another channel's grace period when a new channel is opened", async () => {
        await withService(async ({ service, getMockWebSocket }) => {
          await service.connect();
          const mockWs = getMockWebSocket();
          const first = service.subscribeShared({
            channel: CHANNEL,
            channelType: CHANNEL_TYPE,
            callback: vi.fn(),
          });
          await acceptSubscribe(mockWs, CHANNEL);
          await first.unsubscribe();

          const other = service.subscribeShared({
            channel: OTHER_CHANNEL,
            channelType: CHANNEL_TYPE,
            callback: vi.fn(),
          });
          await acceptSubscribe(mockWs, OTHER_CHANNEL);
          await other.ready;

          expect(getSentFrames(mockWs, 'unsubscribe')).toHaveLength(0);
        });
      });

      it('rejects ready and drops the hold when the gateway refuses the channel', async () => {
        await withService(async ({ service, getMockWebSocket }) => {
          await service.connect();
          const mockWs = getMockWebSocket();
          const callback = vi.fn();

          const hold = service.subscribeShared({
            channel: CHANNEL,
            channelType: CHANNEL_TYPE,
            callback,
          });
          await refuseSubscribe(mockWs, CHANNEL);

          await expect(hold.ready).rejects.toThrow(
            `Request failed: ${CHANNEL}`,
          );
          await expect(hold.ready).rejects.toBeInstanceOf(
            SubscriptionRefusedError,
          );

          mockWs.simulateMessage(buildNotification(CHANNEL));
          await hold.unsubscribe();
          await advance(GRACE_PERIOD_MS);

          expect(callback).not.toHaveBeenCalled();
          expect(getSentFrames(mockWs, 'unsubscribe')).toHaveLength(0);
        });
      });

      it('does not retry a refused channel after a reconnect', async () => {
        await withService(async ({ service, getMockWebSocket }) => {
          vi.spyOn(Math, 'random').mockReturnValue(0);
          await service.connect();
          const mockWs = getMockWebSocket();
          const hold = service.subscribeShared({
            channel: CHANNEL,
            channelType: CHANNEL_TYPE,
            callback: vi.fn(),
          });
          await refuseSubscribe(mockWs, CHANNEL);
          await expect(hold.ready).rejects.toThrow('Request failed');

          const reconnected = await dropAndReconnect(mockWs, getMockWebSocket);

          expect(reconnected.send).not.toHaveBeenCalled();
        });
      });

      it('lets a second holder open the channel after the first attempt failed', async () => {
        await withService(async ({ service, getMockWebSocket }) => {
          await service.connect();
          const mockWs = getMockWebSocket();
          const failed = service.subscribeShared({
            channel: CHANNEL,
            channelType: CHANNEL_TYPE,
            callback: vi.fn(),
          });
          const callback = vi.fn();
          const succeeded = service.subscribeShared({
            channel: CHANNEL,
            channelType: CHANNEL_TYPE,
            callback,
          });

          await refuseSubscribe(mockWs, CHANNEL);
          await acceptSubscribe(mockWs, CHANNEL);

          await expect(failed.ready).rejects.toThrow('Request failed');
          await succeeded.ready;

          await failed.unsubscribe();
          await advance(GRACE_PERIOD_MS);
          mockWs.simulateMessage(buildNotification(CHANNEL));

          expect(getSentFrames(mockWs, 'unsubscribe')).toHaveLength(0);
          expect(callback).toHaveBeenCalledTimes(1);
        });
      });

      it('is available as a messenger action', async () => {
        await withService(
          async ({ service, rootMessenger, getMockWebSocket }) => {
            await service.connect();
            const mockWs = getMockWebSocket();
            const callback = vi.fn();

            const hold = rootMessenger.call(
              'BackendWebSocketService:subscribeShared',
              { channel: CHANNEL, channelType: CHANNEL_TYPE, callback },
            );
            await acceptSubscribe(mockWs, CHANNEL);
            await hold.ready;
            mockWs.simulateMessage(buildNotification(CHANNEL));

            expect(callback).toHaveBeenCalledTimes(1);
          },
        );
      });
    });

    describe('late subscribe guard', () => {
      it('unsubscribes a channel whose subscribe completes after its last holder released it', async () => {
        await withService(async ({ service, getMockWebSocket }) => {
          await service.connect();
          const mockWs = getMockWebSocket();
          const callback = vi.fn();

          const hold = service.subscribeShared({
            channel: CHANNEL,
            channelType: CHANNEL_TYPE,
            callback,
          });
          await flush();
          const released = hold.unsubscribe();
          await acceptSubscribe(mockWs, CHANNEL);
          await released;

          await expect(hold.ready).rejects.toThrow(
            `Hold on ${CHANNEL} was released before the channel opened`,
          );

          mockWs.simulateMessage(buildNotification(CHANNEL));

          expect(callback).not.toHaveBeenCalled();
          expect(service.channelHasSubscription(CHANNEL)).toBe(true);

          await advance(GRACE_PERIOD_MS);

          expect(getSentChannels(mockWs, 'unsubscribe')).toStrictEqual([
            CHANNEL,
          ]);

          await answerLastFrame(mockWs, 'unsubscribe', { failed: [] });

          expect(service.channelHasSubscription(CHANNEL)).toBe(false);
        });
      });

      it('keeps the channel when another holder still wants it after an early release', async () => {
        await withService(async ({ service, getMockWebSocket }) => {
          await service.connect();
          const mockWs = getMockWebSocket();
          const callback = vi.fn();

          const early = service.subscribeShared({
            channel: CHANNEL,
            channelType: CHANNEL_TYPE,
            callback: vi.fn(),
          });
          const kept = service.subscribeShared({
            channel: CHANNEL,
            channelType: CHANNEL_TYPE,
            callback,
          });
          await flush();
          const released = early.unsubscribe();
          await acceptSubscribe(mockWs, CHANNEL);
          await released;
          await kept.ready;
          await advance(GRACE_PERIOD_MS);

          expect(getSentFrames(mockWs, 'unsubscribe')).toHaveLength(0);

          mockWs.simulateMessage(buildNotification(CHANNEL));

          expect(callback).toHaveBeenCalledTimes(1);
        });
      });

      it('does not resubscribe a channel that was released while the socket was down', async () => {
        await withService(async ({ service, getMockWebSocket }) => {
          vi.spyOn(Math, 'random').mockReturnValue(0);
          await service.connect();
          const mockWs = getMockWebSocket();
          const hold = service.subscribeShared({
            channel: CHANNEL,
            channelType: CHANNEL_TYPE,
            callback: vi.fn(),
          });
          await acceptSubscribe(mockWs, CHANNEL);

          mockWs.simulateClose(1006, 'Abnormal closure');
          await flush();
          await hold.unsubscribe();
          await advance(200);
          const reconnected = getMockWebSocket();
          await advance(GRACE_PERIOD_MS);

          expect(reconnected).not.toBe(mockWs);
          expect(reconnected.send).not.toHaveBeenCalled();
        });
      });
    });

    describe('deferred holds', () => {
      /**
       * Track whether a promise has settled, without waiting for it.
       *
       * @param promise - The promise to watch.
       * @returns An object whose `state` follows the promise.
       */
      const watch = (
        promise: Promise<void>,
      ): { state: 'pending' | 'resolved' | 'rejected' } => {
        const watched: { state: 'pending' | 'resolved' | 'rejected' } = {
          state: 'pending',
        };
        const follow = async (): Promise<void> => {
          try {
            await promise;
            watched.state = 'resolved';
          } catch {
            watched.state = 'rejected';
          }
        };
        // eslint-disable-next-line @typescript-eslint/no-floating-promises
        follow();
        return watched;
      };

      it('keeps a hold taken while the socket cannot connect and opens it on the next connect', async () => {
        await withService(async ({ service, mocks, getMockWebSocket }) => {
          vi.spyOn(Math, 'random').mockReturnValue(0);
          mocks.getBearerToken.mockRejectedValueOnce(
            new Error('Wallet is locked'),
          );
          const callback = vi.fn();

          const hold = service.subscribeShared({
            channel: CHANNEL,
            channelType: CHANNEL_TYPE,
            callback,
          });
          const ready = watch(hold.ready);
          await flush();

          expect(service.getConnectionInfo().state).toBe(
            WebSocketState.DISCONNECTED,
          );
          expect(ready.state).toBe('pending');

          await advance(200);
          const mockWs = getMockWebSocket();

          expect(getSentFrames(mockWs, 'subscribe')).toStrictEqual([
            {
              event: 'subscribe',
              data: { channels: [CHANNEL], requestId: expect.any(String) },
            },
          ]);
          expect(ready.state).toBe('pending');

          await acceptSubscribe(mockWs, CHANNEL);

          expect(ready.state).toBe('resolved');

          mockWs.simulateMessage(buildNotification(CHANNEL));

          expect(callback).toHaveBeenCalledTimes(1);
        });
      });

      it('opens a deferred hold when the wallet is unlocked', async () => {
        await withService(
          async ({ service, mocks, rootMessenger, getMockWebSocket }) => {
            mocks.getBearerToken.mockRejectedValueOnce(
              new Error('Wallet is locked'),
            );
            const hold = service.subscribeShared({
              channel: CHANNEL,
              channelType: CHANNEL_TYPE,
              callback: vi.fn(),
            });
            await flush();
            // Cancel the reconnect the failed attempt scheduled, as a lock does.
            service.disconnect();

            rootMessenger.publish('KeyringController:unlock');
            await flush();
            const mockWs = getMockWebSocket();
            await acceptSubscribe(mockWs, CHANNEL);

            expect(getSentChannels(mockWs, 'subscribe')).toStrictEqual([
              CHANNEL,
            ]);
            expect(await hold.ready).toBeUndefined();
          },
        );
      });

      it('opens a hold after a reconnect when its subscribe was interrupted by a disconnect', async () => {
        await withService(async ({ service, getMockWebSocket }) => {
          vi.spyOn(Math, 'random').mockReturnValue(0);
          await service.connect();
          const mockWs = getMockWebSocket();
          const callback = vi.fn();

          const hold = service.subscribeShared({
            channel: CHANNEL,
            channelType: CHANNEL_TYPE,
            callback,
          });
          const ready = watch(hold.ready);
          await flush();

          expect(getSentChannels(mockWs, 'subscribe')).toStrictEqual([CHANNEL]);

          const reconnected = await dropAndReconnect(mockWs, getMockWebSocket);

          expect(ready.state).toBe('pending');
          expect(getSentChannels(reconnected, 'subscribe')).toStrictEqual([
            CHANNEL,
          ]);

          await acceptSubscribe(reconnected, CHANNEL);

          expect(ready.state).toBe('resolved');
          expect(service.channelHasSubscription(CHANNEL)).toBe(true);

          reconnected.simulateMessage(buildNotification(CHANNEL));

          expect(callback).toHaveBeenCalledTimes(1);
        });
      });

      it("opens a hold whose subscribe was in flight when another consumer's failure forced a reconnection", async () => {
        await withService(async ({ service, getMockWebSocket }) => {
          vi.spyOn(Math, 'random').mockReturnValue(0);
          await service.connect();
          const mockWs = getMockWebSocket();
          const hold = service.subscribeShared({
            channel: CHANNEL,
            channelType: CHANNEL_TYPE,
            callback: vi.fn(),
          });
          const ready = watch(hold.ready);
          await flush();

          await service.forceReconnection();
          await flush();

          expect(ready.state).toBe('pending');

          await advance(200);
          const reconnected = getMockWebSocket();
          await acceptSubscribe(reconnected, CHANNEL);

          expect(reconnected).not.toBe(mockWs);
          expect(getSentChannels(reconnected, 'subscribe')).toStrictEqual([
            CHANNEL,
          ]);
          expect(ready.state).toBe('resolved');
        });
      });

      it('resolves ready for every holder that joined a deferred channel once it opens', async () => {
        await withService(async ({ service, mocks, getMockWebSocket }) => {
          vi.spyOn(Math, 'random').mockReturnValue(0);
          mocks.getBearerToken.mockRejectedValueOnce(
            new Error('Wallet is locked'),
          );
          const first = service.subscribeShared({
            channel: CHANNEL,
            channelType: CHANNEL_TYPE,
            callback: vi.fn(),
          });
          const second = service.subscribeShared({
            channel: CHANNEL,
            channelType: CHANNEL_TYPE,
            callback: vi.fn(),
          });
          const firstReady = watch(first.ready);
          const secondReady = watch(second.ready);
          await flush();

          expect(firstReady.state).toBe('pending');
          expect(secondReady.state).toBe('pending');

          await advance(200);
          const mockWs = getMockWebSocket();
          await acceptSubscribe(mockWs, CHANNEL);

          expect(getSentFrames(mockWs, 'subscribe')).toHaveLength(1);
          expect(firstReady.state).toBe('resolved');
          expect(secondReady.state).toBe('resolved');
        });
      });

      it('does not open a deferred hold that was released before the reconnect', async () => {
        await withService(async ({ service, mocks, getMockWebSocket }) => {
          vi.spyOn(Math, 'random').mockReturnValue(0);
          mocks.getBearerToken.mockRejectedValueOnce(
            new Error('Wallet is locked'),
          );
          const callback = vi.fn();
          const hold = service.subscribeShared({
            channel: CHANNEL,
            channelType: CHANNEL_TYPE,
            callback,
          });
          await flush();

          await hold.unsubscribe();

          await expect(hold.ready).rejects.toThrow(
            `Hold on ${CHANNEL} was released before the channel opened`,
          );

          await advance(200);
          const mockWs = getMockWebSocket();

          expect(service.getConnectionInfo().state).toBe(
            WebSocketState.CONNECTED,
          );

          mockWs.simulateMessage(buildNotification(CHANNEL));
          await advance(GRACE_PERIOD_MS);

          expect(mockWs.send).not.toHaveBeenCalled();
          expect(callback).not.toHaveBeenCalled();
        });
      });

      it('does not open a hold released after its subscribe was interrupted by a disconnect', async () => {
        await withService(async ({ service, getMockWebSocket }) => {
          vi.spyOn(Math, 'random').mockReturnValue(0);
          await service.connect();
          const mockWs = getMockWebSocket();
          const hold = service.subscribeShared({
            channel: CHANNEL,
            channelType: CHANNEL_TYPE,
            callback: vi.fn(),
          });
          await flush();
          mockWs.simulateClose(1006, 'Abnormal closure');
          await flush();

          await hold.unsubscribe();
          await advance(200);
          const reconnected = getMockWebSocket();
          await advance(GRACE_PERIOD_MS);

          expect(reconnected).not.toBe(mockWs);
          expect(reconnected.send).not.toHaveBeenCalled();
        });
      });

      it('keeps the other holder when one of two deferred holders releases before the reconnect', async () => {
        await withService(async ({ service, mocks, getMockWebSocket }) => {
          vi.spyOn(Math, 'random').mockReturnValue(0);
          mocks.getBearerToken.mockRejectedValueOnce(
            new Error('Wallet is locked'),
          );
          const released = service.subscribeShared({
            channel: CHANNEL,
            channelType: CHANNEL_TYPE,
            callback: vi.fn(),
          });
          const kept = service.subscribeShared({
            channel: CHANNEL,
            channelType: CHANNEL_TYPE,
            callback: vi.fn(),
          });
          await flush();
          await released.unsubscribe();

          await advance(200);
          const mockWs = getMockWebSocket();
          await acceptSubscribe(mockWs, CHANNEL);
          await advance(GRACE_PERIOD_MS);

          expect(await kept.ready).toBeUndefined();
          expect(getSentFrames(mockWs, 'unsubscribe')).toHaveLength(0);
        });
      });

      it('drops a deferred hold the gateway refuses on the next connect, and does not try it again', async () => {
        await withService(async ({ service, mocks, getMockWebSocket }) => {
          vi.spyOn(Math, 'random').mockReturnValue(0);
          mocks.getBearerToken.mockRejectedValueOnce(
            new Error('Wallet is locked'),
          );
          const callback = vi.fn();
          const onError = vi.fn();
          const hold = service.subscribeShared({
            channel: CHANNEL,
            channelType: CHANNEL_TYPE,
            callback,
            onError,
          });
          await flush();
          await advance(200);
          const mockWs = getMockWebSocket();

          await refuseSubscribe(mockWs, CHANNEL);

          await expect(hold.ready).rejects.toThrow(
            `Request failed: ${CHANNEL}`,
          );
          await expect(hold.ready).rejects.toBeInstanceOf(
            SubscriptionRefusedError,
          );
          expect(onError).not.toHaveBeenCalled();

          mockWs.simulateMessage(buildNotification(CHANNEL));
          await hold.unsubscribe();
          await advance(GRACE_PERIOD_MS);
          const reconnected = await dropAndReconnect(mockWs, getMockWebSocket);

          expect(callback).not.toHaveBeenCalled();
          expect(getSentFrames(mockWs, 'subscribe')).toHaveLength(1);
          expect(getSentFrames(mockWs, 'unsubscribe')).toHaveLength(0);
          expect(reconnected.send).not.toHaveBeenCalled();
        });
      });

      it('on a refusal after a reconnect, keeps the holder that was open and drops the one that never was', async () => {
        await withService(async ({ service, getMockWebSocket }) => {
          vi.spyOn(Math, 'random').mockReturnValue(0);
          await service.connect();
          const mockWs = getMockWebSocket();
          const establishedOnError = vi.fn();
          const established = service.subscribeShared({
            channel: CHANNEL,
            channelType: CHANNEL_TYPE,
            callback: vi.fn(),
            onError: establishedOnError,
          });
          await acceptSubscribe(mockWs, CHANNEL);
          await established.ready;

          mockWs.simulateClose(1006, 'Abnormal closure');
          await flush();
          const lateOnError = vi.fn();
          const late = service.subscribeShared({
            channel: CHANNEL,
            channelType: CHANNEL_TYPE,
            callback: vi.fn(),
            onError: lateOnError,
          });
          await advance(200);
          const second = getMockWebSocket();
          await refuseSubscribe(second, CHANNEL);

          await expect(late.ready).rejects.toBeInstanceOf(
            SubscriptionRefusedError,
          );
          expect(lateOnError).not.toHaveBeenCalled();
          expect(establishedOnError).toHaveBeenCalledTimes(1);
          expect(establishedOnError).toHaveBeenCalledWith(
            `Error: Request failed: ${CHANNEL}`,
          );

          const third = await dropAndReconnect(second, getMockWebSocket);
          await acceptSubscribe(third, CHANNEL);
          await advance(GRACE_PERIOD_MS);

          expect(getSentChannels(third, 'subscribe')).toStrictEqual([CHANNEL]);
          expect(getSentFrames(third, 'unsubscribe')).toHaveLength(0);
          expect(service.channelHasSubscription(CHANNEL)).toBe(true);
        });
      });

      it('does not report a restore that was interrupted by another disconnect, and retries it', async () => {
        await withService(async ({ service, getMockWebSocket }) => {
          vi.spyOn(Math, 'random').mockReturnValue(0);
          await service.connect();
          const mockWs = getMockWebSocket();
          const onError = vi.fn();
          service.subscribeShared({
            channel: CHANNEL,
            channelType: CHANNEL_TYPE,
            callback: vi.fn(),
            onError,
          });
          await acceptSubscribe(mockWs, CHANNEL);

          const second = await dropAndReconnect(mockWs, getMockWebSocket);

          expect(getSentChannels(second, 'subscribe')).toStrictEqual([CHANNEL]);

          const third = await dropAndReconnect(second, getMockWebSocket);
          await acceptSubscribe(third, CHANNEL);

          expect(onError).not.toHaveBeenCalled();
          expect(service.channelHasSubscription(CHANNEL)).toBe(true);
        });
      });

      it('rejects a pending ready when the service is destroyed', async () => {
        await withService(async ({ service, mocks }) => {
          mocks.getBearerToken.mockRejectedValueOnce(
            new Error('Wallet is locked'),
          );
          const hold = service.subscribeShared({
            channel: CHANNEL,
            channelType: CHANNEL_TYPE,
            callback: vi.fn(),
          });
          await flush();

          service.destroy();

          await expect(hold.ready).rejects.toThrow(
            'BackendWebSocketService was destroyed',
          );
        });
      });
    });

    describe('reconnect', () => {
      it('resubscribes every channel that still has a holder after an unexpected disconnect', async () => {
        await withService(async ({ service, getMockWebSocket }) => {
          vi.spyOn(Math, 'random').mockReturnValue(0);
          await service.connect();
          const mockWs = getMockWebSocket();
          const firstCallback = vi.fn();
          const secondCallback = vi.fn();
          service.subscribeShared({
            channel: CHANNEL,
            channelType: CHANNEL_TYPE,
            callback: firstCallback,
          });
          await acceptSubscribe(mockWs, CHANNEL);
          service.subscribeShared({
            channel: OTHER_CHANNEL,
            channelType: 'other.v1',
            callback: secondCallback,
          });
          await acceptSubscribe(mockWs, OTHER_CHANNEL);

          const reconnected = await dropAndReconnect(mockWs, getMockWebSocket);
          await acceptSubscribe(reconnected, CHANNEL);
          await acceptSubscribe(reconnected, OTHER_CHANNEL);

          expect(getSentChannels(reconnected, 'subscribe')).toStrictEqual([
            CHANNEL,
            OTHER_CHANNEL,
          ]);
          expect(service.channelHasSubscription(CHANNEL)).toBe(true);
          expect(service.channelHasSubscription(OTHER_CHANNEL)).toBe(true);

          reconnected.simulateMessage(
            buildNotification(CHANNEL, `sub-${CHANNEL}`),
          );
          reconnected.simulateMessage(
            buildNotification(OTHER_CHANNEL, `sub-${OTHER_CHANNEL}`),
          );

          expect(firstCallback).toHaveBeenCalledTimes(1);
          expect(secondCallback).toHaveBeenCalledTimes(1);
        });
      });

      it('resubscribes after a deliberate disconnect once the service connects again', async () => {
        await withService(async ({ service, getMockWebSocket }) => {
          await service.connect();
          const mockWs = getMockWebSocket();
          service.subscribeShared({
            channel: CHANNEL,
            channelType: CHANNEL_TYPE,
            callback: vi.fn(),
          });
          await acceptSubscribe(mockWs, CHANNEL);

          service.disconnect();
          await flush();
          await service.connect();
          const reconnected = getMockWebSocket();
          await flush();

          expect(getSentChannels(reconnected, 'subscribe')).toStrictEqual([
            CHANNEL,
          ]);
        });
      });

      it('reports a channel that could not be restored and tries it again on the next reconnect', async () => {
        await withService(async ({ service, getMockWebSocket }) => {
          vi.spyOn(Math, 'random').mockReturnValue(0);
          await service.connect();
          const mockWs = getMockWebSocket();
          const onError = vi.fn();
          service.subscribeShared({
            channel: CHANNEL,
            channelType: CHANNEL_TYPE,
            callback: vi.fn(),
            onError,
          });
          service.subscribeShared({
            channel: CHANNEL,
            channelType: CHANNEL_TYPE,
            callback: vi.fn(),
          });
          await acceptSubscribe(mockWs, CHANNEL);

          const second = await dropAndReconnect(mockWs, getMockWebSocket);
          await refuseSubscribe(second, CHANNEL);

          expect(onError).toHaveBeenCalledTimes(1);
          expect(onError).toHaveBeenCalledWith(
            `Error: Request failed: ${CHANNEL}`,
          );

          const third = await dropAndReconnect(second, getMockWebSocket);
          await acceptSubscribe(third, CHANNEL);

          expect(getSentChannels(third, 'subscribe')).toStrictEqual([CHANNEL]);
          expect(service.channelHasSubscription(CHANNEL)).toBe(true);
          expect(onError).toHaveBeenCalledTimes(1);
        });
      });
    });

    describe('forceReconnection', () => {
      it("restores every consumer's held channels after forceReconnection", async () => {
        await withService(async ({ service, getMockWebSocket }) => {
          vi.spyOn(Math, 'random').mockReturnValue(0);
          await service.connect();
          const mockWs = getMockWebSocket();
          const firstCallback = vi.fn();
          const secondCallback = vi.fn();
          service.subscribeShared({
            channel: CHANNEL,
            channelType: CHANNEL_TYPE,
            callback: firstCallback,
          });
          await acceptSubscribe(mockWs, CHANNEL);
          service.subscribeShared({
            channel: OTHER_CHANNEL,
            channelType: CHANNEL_TYPE,
            callback: secondCallback,
          });
          await acceptSubscribe(mockWs, OTHER_CHANNEL);

          await service.forceReconnection();
          await flush();

          expect(service.channelHasSubscription(CHANNEL)).toBe(false);
          expect(service.channelHasSubscription(OTHER_CHANNEL)).toBe(false);

          await advance(200);
          const reconnected = getMockWebSocket();
          await acceptSubscribe(reconnected, CHANNEL);
          await acceptSubscribe(reconnected, OTHER_CHANNEL);

          expect(reconnected).not.toBe(mockWs);
          expect(service.channelHasSubscription(CHANNEL)).toBe(true);
          expect(service.channelHasSubscription(OTHER_CHANNEL)).toBe(true);

          reconnected.simulateMessage(buildNotification(CHANNEL));
          reconnected.simulateMessage(buildNotification(OTHER_CHANNEL));

          expect(firstCallback).toHaveBeenCalledTimes(1);
          expect(secondCallback).toHaveBeenCalledTimes(1);
        });
      });

      it("forces a reconnection when unsubscribe retries run out and restores the other holders' channels", async () => {
        await withService(async ({ service, getMockWebSocket }) => {
          vi.spyOn(Math, 'random').mockReturnValue(0);
          await service.connect();
          const mockWs = getMockWebSocket();
          const released = service.subscribeShared({
            channel: CHANNEL,
            channelType: CHANNEL_TYPE,
            callback: vi.fn(),
          });
          await acceptSubscribe(mockWs, CHANNEL);
          const keptCallback = vi.fn();
          service.subscribeShared({
            channel: OTHER_CHANNEL,
            channelType: CHANNEL_TYPE,
            callback: keptCallback,
          });
          await acceptSubscribe(mockWs, OTHER_CHANNEL);

          await released.unsubscribe();
          await advance(GRACE_PERIOD_MS);
          for (const retryDelay of [1000, 2000, 4000]) {
            await answerLastFrame(mockWs, 'unsubscribe', { failed: [CHANNEL] });
            await advance(retryDelay);
          }

          expect(getSentFrames(mockWs, 'unsubscribe')).toHaveLength(4);
          expect(mockWs.close).not.toHaveBeenCalled();

          await answerLastFrame(mockWs, 'unsubscribe', { failed: [CHANNEL] });

          expect(mockWs.close).toHaveBeenCalledWith(
            4998,
            'Internal: Force reconnect',
          );

          await advance(200);
          const reconnected = getMockWebSocket();
          await acceptSubscribe(reconnected, OTHER_CHANNEL);

          expect(reconnected).not.toBe(mockWs);
          expect(getSentChannels(reconnected, 'subscribe')).toStrictEqual([
            OTHER_CHANNEL,
          ]);

          reconnected.simulateMessage(buildNotification(OTHER_CHANNEL));

          expect(keptCallback).toHaveBeenCalledTimes(1);
        });
      });
    });

    describe('addChannelListener', () => {
      it('calls every listener of a channel that has no server subscription', async () => {
        await withService(async ({ service, getMockWebSocket }) => {
          await service.connect();
          const mockWs = getMockWebSocket();
          const firstListener = vi.fn();
          const secondListener = vi.fn();
          service.addChannelListener({
            channelName: 'batches.v1',
            callback: firstListener,
          });
          service.addChannelListener({
            channelName: 'batches.v1',
            callback: secondListener,
          });

          const notification = buildNotification('batches.v1');
          mockWs.simulateMessage(notification);
          mockWs.simulateMessage(buildNotification('other.v1'));

          expect(mockWs.send).not.toHaveBeenCalled();
          expect(firstListener).toHaveBeenCalledTimes(1);
          expect(firstListener).toHaveBeenCalledWith(notification);
          expect(secondListener).toHaveBeenCalledTimes(1);
          expect(secondListener).toHaveBeenCalledWith(notification);
        });
      });

      it('delivers a batch that arrives on a top level channel under a per-asset subscription', async () => {
        await withService(async ({ service, getMockWebSocket }) => {
          await service.connect();
          const mockWs = getMockWebSocket();
          const assetCallback = vi.fn();
          const batchListener = vi.fn();
          service.subscribeShared({
            channel: CHANNEL,
            channelType: CHANNEL_TYPE,
            callback: assetCallback,
          });
          await acceptSubscribe(mockWs, CHANNEL);
          service.addChannelListener({
            channelName: CHANNEL_TYPE,
            callback: batchListener,
          });

          const batch = buildNotification(CHANNEL_TYPE, `sub-${CHANNEL}`);
          mockWs.simulateMessage(batch);

          expect(batchListener).toHaveBeenCalledTimes(1);
          expect(batchListener).toHaveBeenCalledWith(batch);
          expect(assetCallback).not.toHaveBeenCalled();
        });
      });

      it('calls listeners alongside a subscribe callback and an addChannelCallback callback', async () => {
        await withService(async ({ service, getMockWebSocket }) => {
          await service.connect();
          const mockWs = getMockWebSocket();
          const subscribeCallback = vi.fn();
          const channelCallback = vi.fn();
          const listener = vi.fn();
          await createSubscription(service, mockWs, {
            channels: [CHANNEL],
            callback: subscribeCallback,
            requestId: 'legacy-subscribe',
            subscriptionId: 'legacy-sub',
          });
          service.addChannelCallback({
            channelName: CHANNEL,
            callback: channelCallback,
          });
          service.addChannelListener({
            channelName: CHANNEL,
            callback: listener,
          });

          mockWs.simulateMessage(buildNotification(CHANNEL, 'legacy-sub'));

          expect(subscribeCallback).toHaveBeenCalledTimes(1);
          expect(channelCallback).not.toHaveBeenCalled();
          expect(listener).toHaveBeenCalledTimes(1);

          mockWs.simulateMessage(buildNotification(CHANNEL));

          expect(subscribeCallback).toHaveBeenCalledTimes(1);
          expect(channelCallback).toHaveBeenCalledTimes(1);
          expect(listener).toHaveBeenCalledTimes(2);
        });
      });

      it('keeps calling the other listeners when one throws', async () => {
        await withService(async ({ service, getMockWebSocket }) => {
          await service.connect();
          const mockWs = getMockWebSocket();
          const listener = vi.fn();
          service.addChannelListener({
            channelName: CHANNEL,
            callback: () => {
              throw new Error('listener failed');
            },
          });
          service.addChannelListener({
            channelName: CHANNEL,
            callback: listener,
          });

          mockWs.simulateMessage(buildNotification(CHANNEL));

          expect(listener).toHaveBeenCalledTimes(1);
        });
      });

      it('stops calling a listener once it is removed, and removing it again is a no-op', async () => {
        await withService(async ({ service, getMockWebSocket }) => {
          await service.connect();
          const mockWs = getMockWebSocket();
          const removedListener = vi.fn();
          const keptListener = vi.fn();
          const removeFirst = service.addChannelListener({
            channelName: CHANNEL,
            callback: removedListener,
          });
          const removeSecond = service.addChannelListener({
            channelName: CHANNEL,
            callback: keptListener,
          });

          removeFirst();
          removeFirst();
          mockWs.simulateMessage(buildNotification(CHANNEL));

          expect(removedListener).not.toHaveBeenCalled();
          expect(keptListener).toHaveBeenCalledTimes(1);

          removeSecond();
          removeSecond();
          mockWs.simulateMessage(buildNotification(CHANNEL));

          expect(keptListener).toHaveBeenCalledTimes(1);
        });
      });

      it('is available as a messenger action', async () => {
        await withService(
          async ({ service, rootMessenger, getMockWebSocket }) => {
            await service.connect();
            const mockWs = getMockWebSocket();
            const listener = vi.fn();

            const remove = rootMessenger.call(
              'BackendWebSocketService:addChannelListener',
              { channelName: CHANNEL, callback: listener },
            );
            mockWs.simulateMessage(buildNotification(CHANNEL));
            remove();
            mockWs.simulateMessage(buildNotification(CHANNEL));

            expect(listener).toHaveBeenCalledTimes(1);
          },
        );
      });
    });

    describe('destroy', () => {
      it('drops listeners and pending grace-period unsubscribes', async () => {
        await withService(async ({ service, getMockWebSocket }) => {
          await service.connect();
          const mockWs = getMockWebSocket();
          const callback = vi.fn();
          const hold = service.subscribeShared({
            channel: CHANNEL,
            channelType: CHANNEL_TYPE,
            callback,
          });
          await acceptSubscribe(mockWs, CHANNEL);
          const kept = vi.fn();
          service.addChannelListener({ channelName: CHANNEL, callback: kept });
          await hold.unsubscribe();

          service.destroy();
          mockWs.simulateMessage(buildNotification(CHANNEL));
          await advance(GRACE_PERIOD_MS);

          expect(kept).not.toHaveBeenCalled();
          expect(getSentFrames(mockWs, 'unsubscribe')).toHaveLength(0);
        });
      });
    });
  });

  // =====================================================
  // UTILITY FUNCTIONS
  // =====================================================
  describe('getCloseReason utility', () => {
    it('should map WebSocket close codes to human-readable descriptions', () => {
      // Test all close codes to verify proper close reason descriptions
      const closeCodeTests = [
        { code: 1000, expected: 'Normal Closure' },
        { code: 1001, expected: 'Going Away' },
        { code: 1002, expected: 'Protocol Error' },
        { code: 1003, expected: 'Unsupported Data' },
        { code: 1004, expected: 'Reserved' },
        { code: 1005, expected: 'No Status Received' },
        { code: 1006, expected: 'Abnormal Closure' },
        { code: 1007, expected: 'Invalid frame payload data' },
        { code: 1008, expected: 'Policy Violation' },
        { code: 1009, expected: 'Message Too Big' },
        { code: 1010, expected: 'Mandatory Extension' },
        { code: 1011, expected: 'Internal Server Error' },
        { code: 1012, expected: 'Service Restart' },
        { code: 1013, expected: 'Try Again Later' },
        { code: 1014, expected: 'Bad Gateway' },
        { code: 1015, expected: 'TLS Handshake' },
        { code: 3500, expected: 'Library/Framework Error' }, // 3000-3999 range
        { code: 4500, expected: 'Application Error' }, // 4000-4999 range
        { code: 9999, expected: 'Unknown' }, // default case
      ];

      closeCodeTests.forEach(({ code, expected }) => {
        const result = getCloseReason(code);
        expect(result).toBe(expected);
      });
    });
  });
});
