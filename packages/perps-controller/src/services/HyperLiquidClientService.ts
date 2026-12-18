import { Hex } from '@metamask/byte-utils';
import {
  ExchangeClient,
  HttpTransport,
  InfoClient,
  SubscriptionClient,
  WebSocketTransport,
} from '@nktkas/hyperliquid';
import type {
  HistoricalOrdersResponse,
  IRequestTransport,
} from '@nktkas/hyperliquid';

import {
  CandlePeriod,
  calculateCandleCount,
} from '../constants/chartConfig.js';
import { HYPERLIQUID_TRANSPORT_CONFIG } from '../constants/hyperLiquidConfig.js';
import {
  PERFORMANCE_CONFIG,
  PERPS_CONSTANTS,
} from '../constants/perpsConfig.js';
import { createInternalGuardedHyperLiquidClient } from '../internal/guardedHyperLiquidClient.js';
import type { InternalGuardedExchangeHooks } from '../internal/guardedHyperLiquidClient.js';
import { PERPS_ERROR_CODES } from '../perpsErrorCodes.js';
import type { HyperLiquidNetwork } from '../types/config.js';
import type { HyperLiquidPublicTrade } from '../types/hyperliquid-types.js';
import { WebSocketConnectionState } from '../types/index.js';
import type {
  SubscribeCandlesParams,
  PerpsPlatformDependencies,
  PerpsTypedDataPayload,
} from '../types/index.js';
import type { CandleData } from '../types/perps-types.js';
import { coalescePerpsRestRequest } from '../utils/coalescePerpsRestRequest.js';
import { ensureError, isAbortError } from '../utils/errorUtils.js';
import { getPerpsConnectionAttemptContext } from '../utils/perpsConnectionAttemptContext.js';

/**
 * Maximum number of reconnection attempts before giving up.
 */
const maxReconnectionAttempts = 10;

// The frame the SDK's keepalive sends; the venue answers it with a `pong`.
const KEEPALIVE_PING_FRAME = '{"method":"ping"}';

// `WebSocket.OPEN`: the socket's readyState once it can send and receive.
const WEBSOCKET_OPEN_STATE = 1;

/**
 * Valid time intervals for historical candle data
 * Uses CandlePeriod enum for type safety
 */
export type ValidCandleInterval = CandlePeriod;

/**
 * Wallet interface for HyperLiquid SDK operations.
 * Extracted for reuse across initialize(), toggleTestnet(), and ensureSubscriptionClient() methods.
 */
export type HyperLiquidWalletParams = {
  /** The main account; the SDK recognizes the wallet and keys nonces by it. */
  address: Hex;
  signTypedData: (params: PerpsTypedDataPayload) => Promise<Hex>;
  getChainId?: () => Promise<number>;
  /** The chain user-signed actions are signed for. When omitted, the SDK uses 1. */
  signatureChainId?: () => Promise<Hex>;
};

/**
 * Told of an exchange request, the venue's answer (undefined when the request
 * failed before one) and the wallet the request was signed with.
 */
type ExchangeRequestListener = (
  payload: unknown,
  answer: unknown,
  wallet: HyperLiquidWalletParams,
) => void;

// WebSocketConnectionState is now imported from controllers/types
// Re-export for backward compatibility with existing consumers
export { WebSocketConnectionState } from '../types/index.js';

/**
 * Service for managing HyperLiquid SDK clients
 * Handles initialization, transport creation, and client lifecycle
 */
export class HyperLiquidClientService {
  #exchangeClient?: ExchangeClient;

  #infoClient?: InfoClient; // WebSocket transport (default)

  #infoClientHttp?: InfoClient; // HTTP transport (fallback)

  #subscriptionClient?: SubscriptionClient<{
    transport: WebSocketTransport;
  }>;

  #wsTransport?: WebSocketTransport;

  #httpTransport?: HttpTransport;

  readonly #onExchangeRequest?: ExchangeRequestListener;

  #walletParams?: HyperLiquidWalletParams;

  #isTestnet: boolean;

  #connectionState: WebSocketConnectionState =
    WebSocketConnectionState.Disconnected;

  // Monotonic identifier for the current WebSocket connection.
  //
  // Incremented on every raw socket `close`, which covers SDK-internal
  // automatic reconnects as well as manual teardown — the SDK reconnects
  // underneath us without notifying callers, and `terminate` only fires once
  // retries are exhausted. Consumers stamp cached per-connection data with the
  // epoch that produced it and compare on read, so anything carried over from a
  // previous socket is rejected without any explicit invalidation step.
  //
  // Starts at 1 so a stamp of 0 (or an unstamped default) never matches.
  #connectionEpoch = 1;

  #disconnectionPromise: Promise<void> | null = null;

  // Owner of the connection: advanced by every reconnect attempt and every
  // disconnect. A reconnect that resumes under a newer value was superseded
  // and must change nothing.
  #connectionGeneration = 0;

  // Callback for SDK terminate event (fired when all reconnection attempts exhausted)
  #onTerminateCallback: ((error: Error) => void) | null = null;

  #onReconnectCallback?: () => Promise<void>;

  // Reconnection attempt counter
  #reconnectionAttempt = 0;

  // Connection state change listeners for event-based notifications
  readonly #connectionStateListeners: Set<
    (state: WebSocketConnectionState, reconnectionAttempt: number) => void
  > = new Set();

  // Listeners notified whenever #connectionEpoch advances (raw socket close or
  // transport retirement), including SDK-internal automatic reconnects.
  readonly #connectionEpochListeners = new Set<(epoch: number) => void>();

  // Timeout reference for reconnection retry, tracked to enable cancellation on disconnect
  #reconnectionRetryTimeout: ReturnType<typeof setTimeout> | null = null;

  // Platform dependencies for logging
  readonly #deps: PerpsPlatformDependencies;

  // Round trip of the last answered keepalive ping, in whole milliseconds.
  #lastLatencyMs?: number;

  readonly #latencyListeners = new Set<(latencyMs: number) => void>();

  /**
   * @param deps - Platform dependencies.
   * @param options - Options.
   * @param options.isTestnet - Start on testnet.
   * @param options.onExchangeRequest - Called with every exchange request's
   * payload, the venue's answer (undefined when the request failed before
   * one) and the wallet the exchange client signs with, before the SDK
   * checks the answer.
   */
  constructor(
    deps: PerpsPlatformDependencies,
    options: {
      isTestnet?: boolean;
      onExchangeRequest?: ExchangeRequestListener;
    } = {},
  ) {
    this.#deps = deps;
    this.#isTestnet = options.isTestnet ?? false;
    this.#onExchangeRequest = options.onExchangeRequest;
  }

  /**
   * Initialize all HyperLiquid SDK clients
   *
   * IMPORTANT: This method awaits transport.ready() to ensure the WebSocket is
   * in OPEN state before marking initialization complete. This prevents race
   * conditions where subscriptions are attempted before the WebSocket handshake
   * completes (which would cause "subscribe error: undefined" errors).
   *
   * @param wallet - The wallet parameters for signing typed data.
   */
  public async initialize(wallet: HyperLiquidWalletParams): Promise<void> {
    const network = this.#isTestnet ? 'testnet' : 'mainnet';
    const attemptContext = getPerpsConnectionAttemptContext();

    try {
      this.#updateConnectionState(WebSocketConnectionState.Connecting);
      this.#walletParams = wallet;
      this.#createTransports();

      // Ensure transports are created
      if (!this.#httpTransport || !this.#wsTransport) {
        throw new Error('Failed to create transports');
      }

      this.#createAllClients(wallet);

      // Wait for WebSocket to actually be ready before setting CONNECTED
      // This ensures we have a real connection, not just client objects
      await this.#wsTransport.ready();

      this.#updateConnectionState(WebSocketConnectionState.Connected);

      this.#deps.debugLogger.log('HyperLiquid SDK clients initialized', {
        testnet: this.#isTestnet,
        timestamp: new Date().toISOString(),
        connectionState: this.#connectionState,
        note: 'Using WebSocket for InfoClient (default), HTTP fallback available',
      });
    } catch (error) {
      // Cleanup on failure to prevent leaks and ensure isInitialized() returns false
      // Clear clients first, then transports
      this.#subscriptionClient = undefined;
      this.#infoClient = undefined;
      this.#infoClientHttp = undefined;
      this.#exchangeClient = undefined;

      // Close WebSocket transport to release resources and event listeners
      if (this.#wsTransport) {
        try {
          this.#wsTransport.close();
        } catch {
          // Ignore cleanup errors
        }
        this.#wsTransport = undefined;
        // The transport is gone: retire its epoch so a replacement starts fresh
        // and anything cached against the old connection stops matching.
        this.#retireConnectionEpoch();
      }
      this.#httpTransport = undefined;

      const errorInstance = ensureError(
        error,
        'HyperLiquidClientService.initialize',
      );
      this.#updateConnectionState(WebSocketConnectionState.Disconnected);

      if (attemptContext?.suppressError) {
        this.#deps.debugLogger.log(
          'HyperLiquid initialize failed during suppressed startup attempt',
          {
            error: errorInstance.message,
            network,
            source: attemptContext.source,
          },
        );
      } else {
        this.#deps.logger.error(errorInstance, {
          tags: {
            feature: PERPS_CONSTANTS.FeatureName,
            service: 'HyperLiquidClientService',
            network,
          },
          context: {
            name: 'sdk_initialization',
            data: {
              operation: 'initialize',
              isTestnet: this.#isTestnet,
              source: attemptContext?.source ?? 'unspecified',
            },
          },
        });
      }

      throw error;
    }
  }

  /**
   * Create HTTP and WebSocket transports
   * - HTTP for InfoClient and ExchangeClient (request/response operations)
   * - WebSocket for SubscriptionClient (real-time pub/sub)
   *
   * Both transports use SDK's built-in endpoint resolution via isTestnet flag
   *
   * @returns The created WebSocket transport instance.
   */
  #createTransports(): WebSocketTransport {
    // Prevent duplicate transport creation and listener accumulation
    // This guards against re-entry if initialize() is called multiple times
    // (e.g., after a failed initialization attempt that didn't properly clean up)
    if (this.#wsTransport && this.#httpTransport) {
      this.#deps.debugLogger.log(
        'HyperLiquid: Transports already exist, skipping creation',
      );
      return this.#wsTransport;
    }

    this.#deps.debugLogger.log('HyperLiquid: Creating transports', {
      isTestnet: this.#isTestnet,
      timestamp: new Date().toISOString(),
      note: 'SDK will auto-select endpoints based on isTestnet flag',
    });

    // HTTP transport for request/response operations (InfoClient, ExchangeClient)
    // SDK automatically selects: mainnet (https://api.hyperliquid.xyz) or testnet (https://api.hyperliquid-testnet.xyz)
    this.#httpTransport = new HttpTransport({
      isTestnet: this.#isTestnet,
      timeout: HYPERLIQUID_TRANSPORT_CONFIG.timeout,
    });

    // WebSocket transport for real-time subscriptions (SubscriptionClient)
    // SDK automatically selects: mainnet (wss://api.hyperliquid.xyz/ws) or testnet (wss://api.hyperliquid-testnet.xyz/ws)
    this.#wsTransport = new WebSocketTransport({
      isTestnet: this.#isTestnet,
      ...HYPERLIQUID_TRANSPORT_CONFIG,
      reconnect: HYPERLIQUID_TRANSPORT_CONFIG.reconnect,
    });

    // Retire the connection epoch whenever the raw socket closes.
    //
    // This is the only signal that covers an SDK-internal automatic reconnect:
    // the SDK reopens the socket underneath us without notifying callers, and
    // `terminate` fires only once reconnection attempts are exhausted. rews
    // listeners survive reconnections, so attaching once here observes every
    // subsequent close. Data cached against the old epoch stops matching from
    // this moment, with no invalidation call to place correctly.
    //
    // The listener is bound to the transport it was attached to. A retired
    // transport can still emit `close` after it has been replaced — teardown is
    // asynchronous — and acting on that would retire the CURRENT connection's
    // epoch, discarding live positions for no reason. Replacing a transport
    // retires the outgoing epoch explicitly (see #retireConnectionEpoch), so
    // ignoring these late events loses nothing.
    const owningTransport = this.#wsTransport;
    // Set when a connected socket closes and the SDK reconnects it.
    let droppedWhileConnected = false;
    let terminationReported = false;
    // The SDK stopped reconnecting this transport for good.
    const reportTermination = (error: Error, reason: unknown): void => {
      if (terminationReported) {
        return;
      }
      terminationReported = true;
      droppedWhileConnected = false;
      this.#deps.debugLogger.log('HyperLiquid: WebSocket terminated', {
        reason,
        timestamp: new Date().toISOString(),
      });

      this.#updateConnectionState(WebSocketConnectionState.Disconnected);
      this.#onTerminateCallback?.(error);
    };
    this.#wsTransport.socket.addEventListener('close', () => {
      if (this.#wsTransport !== owningTransport) {
        this.#deps.debugLogger.log(
          'HyperLiquid: ignoring close from a retired WebSocket transport',
          { connectionEpoch: this.#connectionEpoch },
        );
        return;
      }

      this.#connectionEpoch += 1;
      this.#deps.debugLogger.log(
        'HyperLiquid: WebSocket closed, epoch retired',
        {
          connectionEpoch: this.#connectionEpoch,
        },
      );
      this.#notifyConnectionEpochListeners();

      // When the SDK runs out of retries it aborts `terminationSignal` and
      // then dispatches this final close; it dispatches no `terminate` event.
      // A manual reconnect handles the failure of its own transport.
      const { terminationSignal } = owningTransport.socket;
      if (terminationSignal.aborted) {
        if (!this.#isReconnecting) {
          const reason: unknown = terminationSignal.reason;
          reportTermination(
            ensureError(reason, 'HyperLiquidClientService.socketTerminated'),
            (reason as { code?: unknown } | undefined)?.code,
          );
        }
        return;
      }

      // The SDK reopens a dropped socket by itself (a lost network, or a
      // keepalive ping left unanswered). Report the gap as reconnecting.
      if (this.#connectionState === WebSocketConnectionState.Connected) {
        droppedWhileConnected = true;
        this.#updateConnectionState(WebSocketConnectionState.Connecting);
      }
    });

    // Only a reopen after such a drop reports connected here: the first open
    // belongs to initialize() or a manual reconnect, which report it once
    // their clients are ready.
    this.#wsTransport.socket.addEventListener('open', () => {
      if (
        !droppedWhileConnected ||
        this.#wsTransport !== owningTransport ||
        this.#connectionState !== WebSocketConnectionState.Connecting
      ) {
        return;
      }
      droppedWhileConnected = false;
      this.#updateConnectionState(WebSocketConnectionState.Connected);
    });

    this.#lastLatencyMs = undefined;
    this.#measureKeepalive(owningTransport);

    // Legacy: rews 4.1.0 dispatches no `terminate` event (the close handler
    // above detects its termination). Kept for SDK versions that dispatch it.
    this.#wsTransport.socket.addEventListener('terminate', (event: Event) => {
      const customEvent = event as CustomEvent;
      reportTermination(
        customEvent.detail instanceof Error
          ? customEvent.detail
          : new Error(
              `WebSocket terminated: ${customEvent.detail?.code ?? 'unknown'}`,
            ),
        customEvent.detail?.code,
      );
    });

    return this.#wsTransport;
  }

  /**
   * Time the SDK's keepalive: its `{"method":"ping"}` frame to the venue's
   * `pong`. It adds no timer and sends nothing; it only notes when the
   * transport sends the ping it already sends.
   *
   * @param transport - The transport whose keepalive is timed.
   */
  #measureKeepalive(transport: WebSocketTransport): void {
    const { socket } = transport;
    let pingSentAt: number | undefined;
    const send = socket.send.bind(socket);
    socket.send = (data): void => {
      if (data === KEEPALIVE_PING_FRAME) {
        pingSentAt = this.#deps.performance.now();
      }
      send(data);
    };
    socket.addEventListener('close', () => {
      pingSentAt = undefined;
      // A closed connection's round trip says nothing of the next one.
      if (this.#wsTransport === transport) {
        this.#lastLatencyMs = undefined;
      }
    });
    socket.addEventListener('message', (event: MessageEvent) => {
      if (
        pingSentAt === undefined ||
        typeof event.data !== 'string' ||
        this.#wsTransport !== transport
      ) {
        return;
      }
      let frame: unknown;
      try {
        frame = JSON.parse(event.data);
      } catch {
        return;
      }
      if (
        frame === null ||
        typeof frame !== 'object' ||
        !('channel' in frame) ||
        frame.channel !== 'pong'
      ) {
        return;
      }
      const latencyMs = Math.round(this.#deps.performance.now() - pingSentAt);
      pingSentAt = undefined;
      this.#lastLatencyMs = latencyMs;
      for (const listener of this.#latencyListeners) {
        try {
          listener(latencyMs);
        } catch (error) {
          this.#deps.debugLogger.log('HyperLiquid: latency listener threw', {
            error: ensureError(error, 'HyperLiquidClientService.latency')
              .message,
          });
        }
      }
    });
  }

  /**
   * Receive each keepalive round trip, in whole milliseconds, starting with
   * the last one when there is one.
   *
   * @param listener - Receives each round trip.
   * @returns A function that stops the calls.
   */
  subscribeToLatency(listener: (latencyMs: number) => void): () => void {
    this.#latencyListeners.add(listener);
    if (this.#lastLatencyMs !== undefined) {
      listener(this.#lastLatencyMs);
    }
    return () => {
      this.#latencyListeners.delete(listener);
    };
  }

  /**
   * Ensure SDK clients use the current transports and signing wallet.
   *
   * @param wallet - Optional wallet params. Uses stored #walletParams when omitted (reconnection path).
   */
  #createAllClients(wallet?: HyperLiquidWalletParams): void {
    if (!this.#wsTransport || !this.#httpTransport) {
      throw new Error('Transports must be created before clients');
    }

    this.#infoClient ??= new InfoClient({ transport: this.#wsTransport });
    // A stream can initialize before the first provider read. Keep its
    // client on the same transport so its listeners remain current.
    this.#subscriptionClient ??= new SubscriptionClient({
      transport: this.#wsTransport,
    });
    this.#createHttpClients(wallet);
  }

  /**
   * Create the HTTP-backed SDK clients.
   *
   * @param wallet - Optional wallet params. Uses stored #walletParams when omitted.
   */
  #createHttpClients(wallet?: HyperLiquidWalletParams): void {
    const effectiveWallet = wallet ?? this.#walletParams;

    if (!this.#httpTransport) {
      throw new Error('HTTP transport must be created before clients');
    }

    this.#infoClientHttp = new InfoClient({ transport: this.#httpTransport });

    if (effectiveWallet) {
      this.#exchangeClient = new ExchangeClient({
        wallet: effectiveWallet as any, // eslint-disable-line @typescript-eslint/no-explicit-any -- Type widening for SDK compatibility
        transport: this.#reportingExchangeRequests(
          this.#httpTransport,
          effectiveWallet,
        ),
        ...(effectiveWallet.signatureChainId && {
          signatureChainId: effectiveWallet.signatureChainId,
        }),
      });
    } else {
      this.#exchangeClient = undefined;
    }
  }

  /**
   * The transport the exchange client sends through, reporting each exchange
   * request and its answer to `onExchangeRequest` when it is set.
   *
   * @param transport - The HTTP transport.
   * @param wallet - The wallet the exchange client signs with.
   * @returns The transport to send exchange requests through.
   */
  #reportingExchangeRequests(
    transport: HttpTransport,
    wallet: HyperLiquidWalletParams,
  ): IRequestTransport {
    const onExchangeRequest = this.#onExchangeRequest;
    if (!onExchangeRequest) {
      return transport;
    }
    return {
      isTestnet: transport.isTestnet,
      request: async <Response>(
        endpoint: 'info' | 'exchange',
        payload: unknown,
        signal?: AbortSignal,
      ): Promise<Response> => {
        let response: Response | undefined;
        try {
          response = await transport.request<Response>(
            endpoint,
            payload,
            signal,
          );
          return response;
        } finally {
          if (endpoint === 'exchange') {
            onExchangeRequest(payload, response, wallet);
          }
        }
      },
    };
  }

  /**
   * Toggle testnet mode and reinitialize clients
   *
   * @param wallet - The wallet parameters for signing typed data.
   * @returns The new network name after toggling.
   */
  public async toggleTestnet(
    wallet: HyperLiquidWalletParams,
  ): Promise<HyperLiquidNetwork> {
    this.#isTestnet = !this.#isTestnet;
    await this.initialize(wallet);
    return this.#isTestnet ? 'testnet' : 'mainnet';
  }

  /**
   * Check if clients are properly initialized
   *
   * @returns True if all SDK clients are initialized.
   */
  public isInitialized(): boolean {
    return Boolean(
      this.#exchangeClient &&
      this.#infoClient &&
      this.#infoClientHttp &&
      this.#subscriptionClient,
    );
  }

  /**
   * Ensure clients are initialized, throw if not
   */
  public ensureInitialized(): void {
    if (!this.isInitialized()) {
      throw new Error(PERPS_ERROR_CODES.CLIENT_NOT_INITIALIZED);
    }
  }

  /**
   * Recreate subscription client if needed (for reconnection scenarios)
   *
   * @param wallet - The wallet parameters for signing typed data.
   */
  public async ensureSubscriptionClient(
    wallet: HyperLiquidWalletParams,
  ): Promise<void> {
    if (!this.#subscriptionClient) {
      // A reconnect publishes its WebSocket clients only after transport.ready().
      // Do not start a competing initialize() while that attempt or its retry
      // backoff is active; callers will observe an unavailable subscription
      // client until the reconnect completes and restores tracked subscriptions.
      if (this.#isReconnecting || this.#reconnectionRetryTimeout) {
        return;
      }

      this.#deps.debugLogger.log(
        'HyperLiquid: Recreating subscription client after disconnect',
      );

      if (
        this.#walletParams &&
        this.#connectionState === WebSocketConnectionState.Disconnected
      ) {
        await this.reconnect();
      } else {
        await this.initialize(wallet);
      }
    }
  }

  /**
   * Get the exchange client
   *
   * @param beforeDispatch - Optional operation-local fence after SDK signing.
   * @param hooks - Optional signer fence and venue result observer.
   * @returns The initialized client, or an isolated guarded client.
   */
  public getExchangeClient(
    beforeDispatch?: () => Promise<void>,
    hooks?: InternalGuardedExchangeHooks,
  ): ExchangeClient {
    if (!this.#exchangeClient) {
      this.ensureInitialized();
      throw new Error(PERPS_ERROR_CODES.EXCHANGE_CLIENT_NOT_AVAILABLE);
    }
    if (!beforeDispatch) {
      return this.#exchangeClient;
    }
    const wallet = this.#walletParams;
    const onExchangeRequest = this.#onExchangeRequest;
    return createInternalGuardedHyperLiquidClient(
      this.#exchangeClient,
      beforeDispatch,
      (payload) => {
        if (wallet) {
          onExchangeRequest?.(payload, undefined, wallet);
        }
      },
      hooks,
    );
  }

  /**
   * Get the info client
   *
   * @param options - The options for selecting the transport.
   * @param options.useHttp - Force HTTP transport instead of WebSocket (default: false).
   * @returns InfoClient instance with the selected transport.
   */
  public getInfoClient(options?: { useHttp?: boolean }): InfoClient {
    if (options?.useHttp) {
      if (!this.#infoClientHttp) {
        this.ensureInitialized();
        throw new Error(PERPS_ERROR_CODES.INFO_CLIENT_NOT_AVAILABLE);
      }
      return this.#infoClientHttp;
    }

    this.ensureInitialized();
    if (!this.#infoClient) {
      throw new Error(PERPS_ERROR_CODES.INFO_CLIENT_NOT_AVAILABLE);
    }
    return this.#infoClient;
  }

  /**
   * Get the subscription client
   *
   * @returns The SubscriptionClient instance, or undefined if not initialized.
   */
  public getSubscriptionClient():
    | SubscriptionClient<{ transport: WebSocketTransport }>
    | undefined {
    if (!this.#subscriptionClient) {
      this.#deps.debugLogger.log('SubscriptionClient not initialized');
      return undefined;
    }
    return this.#subscriptionClient;
  }

  /**
   * Ensures the WebSocket transport is in OPEN state and ready for subscriptions.
   * This MUST be called before any subscription operations to prevent race conditions.
   *
   * The SDK's `transport.ready()` method:
   * - Returns immediately if WebSocket is already in OPEN state
   * - Waits for the "open" event if WebSocket is in CONNECTING state
   * - Supports AbortSignal for timeout/cancellation
   *
   * @param options - The options for transport readiness check.
   * @param options.timeoutMs - Maximum time to wait for transport ready (default 5000ms).
   * @throws Error if transport not ready within timeout or subscription client unavailable.
   */
  public async ensureTransportReady(
    options: { timeoutMs?: number } = {},
  ): Promise<void> {
    const { timeoutMs = 5000 } = options;
    const subscriptionClient = this.getSubscriptionClient();
    if (!subscriptionClient) {
      throw new Error('Subscription client not initialized');
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(
      () =>
        controller.abort(
          new Error(`WebSocket transport ready timeout after ${timeoutMs}ms`),
        ),
      timeoutMs,
    );

    try {
      await subscriptionClient.config_.transport.ready(controller.signal);
    } catch (error) {
      if (controller.signal.aborted) {
        throw new Error(
          `WebSocket transport ready timeout after ${timeoutMs}ms`,
        );
      }
      throw ensureError(error, 'HyperLiquidClientService.ensureTransportReady');
    } finally {
      clearTimeout(timeoutId);
    }
  }

  /**
   * Get current network state
   *
   * @returns The current HyperLiquid network (mainnet or testnet).
   */
  public getNetwork(): HyperLiquidNetwork {
    return this.#isTestnet ? 'testnet' : 'mainnet';
  }

  /**
   * Check if running on testnet
   *
   * @returns True if the service is in testnet mode.
   */
  public isTestnetMode(): boolean {
    return this.#isTestnet;
  }

  /**
   * Update testnet mode
   *
   * @param isTestnet - Whether to enable testnet mode.
   */
  public setTestnetMode(isTestnet: boolean): void {
    this.#isTestnet = isTestnet;
  }

  /**
   * Fetch historical candle data using the HyperLiquid SDK
   *
   * @param options - The candle fetch configuration.
   * @param options.symbol - The asset symbol (e.g., "BTC", "ETH").
   * @param options.interval - The candle interval (e.g., "1m", "5m", "15m", "1h", "1d").
   * @param options.limit - Number of candles to fetch (default: 100).
   * @param options.endTime - End timestamp in milliseconds (default: now).
   * @param options.signal - Optional AbortSignal to cancel the fetch.
   * @returns The historical candle data, or null if no data is available.
   */
  public async fetchHistoricalCandles(options: {
    symbol: string;
    interval: ValidCandleInterval;
    limit?: number;
    endTime?: number;
    signal?: AbortSignal;
  }): Promise<CandleData | null> {
    const { symbol, interval, limit = 100, endTime, signal } = options;

    if (signal?.aborted) {
      const abortError = new Error('Aborted');
      abortError.name = 'AbortError';
      throw abortError;
    }

    // Explicit endTime is a paging call — the caller owns that exact window
    // and expects a fresh page. Coalescing per-millisecond endTimes produces
    // keys that never dedupe and never evict (TTL-miss sweep only fires on
    // re-access with the same key), so route paging straight to the SDK and
    // only coalesce the live-snapshot path where all callers share 'now'.
    if (endTime !== undefined) {
      return this.#runCandleSnapshotFetch({
        symbol,
        interval,
        limit,
        endTime,
        signal,
      });
    }

    // Live snapshot: coalesce across rapid market switches (pass 1 → pass 2
    // of the 10-market stress loop) so callers share one snapshot per
    // (symbol, interval).
    // Signal is intentionally dropped inside the coalesced fetch — the HL
    // SDK charges weight for any request already sent, and dropping a
    // per-caller abort lets the next caller reuse the in-flight/cached
    // result instead of re-firing the REST. The WS stream keeps live
    // candles fresh, so reusing the first-caller snapshot for up to the
    // TTL is acceptable.
    const cacheKey = [
      'candleSnapshot',
      this.#isTestnet ? 'testnet' : 'mainnet',
      symbol,
      interval,
      limit,
    ].join('|');

    return coalescePerpsRestRequest<CandleData | null>(
      cacheKey,
      () => this.#runCandleSnapshotFetch({ symbol, interval, limit }),
      { ttlMs: PERFORMANCE_CONFIG.PerpsCandleCoalesceTtlMs },
    );
  }

  async #runCandleSnapshotFetch(options: {
    symbol: string;
    interval: ValidCandleInterval;
    limit: number;
    endTime?: number;
    signal?: AbortSignal;
  }): Promise<CandleData | null> {
    const { symbol, interval, limit, endTime, signal } = options;
    try {
      const now = endTime ?? Date.now();
      const intervalMs = this.#getIntervalMilliseconds(interval);
      const startTime = now - limit * intervalMs;

      // Use HTTP transport for historical candle snapshots (request/response).
      // This avoids the WebSocket abort race condition that causes 429s
      // during rapid market switching on extension (#TAT-2954).
      const infoClient = this.getInfoClient({ useHttp: true });
      const request = {
        coin: symbol, // Map to HyperLiquid SDK's 'coin' parameter
        interval,
        startTime,
        endTime: now,
      };
      const data = signal
        ? await infoClient.candleSnapshot(request, signal)
        : await infoClient.candleSnapshot(request);

      if (Array.isArray(data) && data.length > 0) {
        const candles = data.map((candle) => ({
          time: candle.t, // open time
          open: candle.o.toString(),
          high: candle.h.toString(),
          low: candle.l.toString(),
          close: candle.c.toString(),
          volume: candle.v.toString(),
        }));

        return {
          symbol,
          interval,
          candles,
        };
      }

      return {
        symbol,
        interval,
        candles: [],
      };
    } catch (error) {
      const errorInstance = ensureError(
        error,
        'HyperLiquidClientService.fetchHistoricalCandles',
      );

      if (isAbortError(error)) {
        throw error;
      }

      // Log to Sentry: prevents initial chart data load
      this.#deps.logger.error(errorInstance, {
        tags: {
          feature: PERPS_CONSTANTS.FeatureName,
          service: 'HyperLiquidClientService',
          network: this.#isTestnet ? 'testnet' : 'mainnet',
        },
        context: {
          name: 'historical_candles_api',
          data: {
            operation: 'fetchHistoricalCandles',
            symbol,
            interval,
            limit,
            hasEndTime: endTime !== undefined,
          },
        },
      });

      throw error;
    }
  }

  /**
   * Fetch the user's historical orders via the HyperLiquid SDK, coalesced
   * across concurrent callers and cached for {@link PERFORMANCE_CONFIG.PerpsRestCoalesceTtlMs}.
   *
   * Both getOrders (service layer) and the getUserFills enrichment sidecar
   * (fills→order-type resolution for TP/SL pills in activity) hit the same
   * `historicalOrders` info-post. Routing both through this wrapper means the
   * enrichment path rides the same cache as an explicit activity-page fetch,
   * so rapid market switching never fires redundant HL traffic.
   *
   * Pass `forceRefresh: true` to bypass the coalesce cache end-to-end
   * (hooks → controller → MarketDataService → provider → this method), which
   * is required for pull-to-refresh to fetch fresh data from the network.
   *
   * @param userAddress - The user's 0x address to query.
   * @param options - Optional cache-control options.
   * @param options.forceRefresh - When true, bypasses the coalesce cache.
   * @returns The historical orders, including an explicit empty list.
   */
  public async fetchHistoricalOrders(
    userAddress: Hex,
    options?: { forceRefresh?: boolean },
  ): Promise<HistoricalOrdersResponse> {
    this.ensureInitialized();

    const cacheKey = [
      'historicalOrders',
      this.#isTestnet ? 'testnet' : 'mainnet',
      userAddress.toLowerCase(),
    ].join('|');

    return coalescePerpsRestRequest<HistoricalOrdersResponse>(
      cacheKey,
      () => this.#runHistoricalOrdersFetch(userAddress),
      { forceRefresh: options?.forceRefresh },
    );
  }

  async #runHistoricalOrdersFetch(
    userAddress: Hex,
  ): Promise<HistoricalOrdersResponse> {
    const infoClient = this.getInfoClient();
    const result = await infoClient.historicalOrders({ user: userAddress });
    if (!Array.isArray(result)) {
      throw new Error('Hyperliquid returned no historical order list');
    }
    return result;
  }

  /**
   * Fetch a coin's most recent public trades over HTTP. The venue returns
   * its last 10 trades.
   *
   * @param symbol - The coin (e.g. "BTC", or "dex:COIN" for HIP-3).
   * @returns The venue's trades, as the SDK types them.
   */
  public async fetchRecentTrades(
    symbol: string,
  ): Promise<HyperLiquidPublicTrade[]> {
    const infoClient = this.getInfoClient({ useHttp: true });
    return await infoClient.recentTrades({ coin: symbol });
  }

  /**
   * Subscribe to a coin's public trades over WebSocket. A new venue
   * subscription first sends its recent trades, then each new batch; the SDK
   * shares one subscription per coin, so a later listener gets only new
   * batches.
   *
   * @param params - The subscription parameters.
   * @param params.symbol - The coin (e.g. "BTC").
   * @param params.callback - Receives each batch, as the SDK types it.
   * @param params.onError - Receives a failure to open the subscription.
   * @returns Cleanup function; safe to call before the subscription opens.
   */
  public subscribeToTrades({
    symbol,
    callback,
    onError,
  }: {
    symbol: string;
    callback: (trades: HyperLiquidPublicTrade[]) => void;
    onError?: (error: Error) => void;
  }): () => void {
    this.ensureInitialized();
    const subscriptionClient = this.getSubscriptionClient();
    if (!subscriptionClient) {
      throw new Error(PERPS_ERROR_CODES.SUBSCRIPTION_CLIENT_NOT_AVAILABLE);
    }

    let isUnsubscribed = false;
    const unsubscribe = (subscription: {
      unsubscribe: () => Promise<void>;
    }): void => {
      subscription.unsubscribe().catch((error: unknown) => {
        const errorInstance = ensureError(
          error,
          'HyperLiquidClientService.subscribeToTrades',
        );
        if (errorInstance.message.startsWith('Already unsubscribed')) {
          return;
        }
        this.#deps.logger.error(errorInstance, {
          tags: {
            feature: PERPS_CONSTANTS.FeatureName,
            service: 'HyperLiquidClientService',
            network: this.#isTestnet ? 'testnet' : 'mainnet',
          },
          context: {
            name: 'websocket_unsubscription',
            data: {
              operation: 'subscribeToTrades',
              symbol,
              phase: 'ws_unsubscription',
            },
          },
        });
      });
    };
    const subscriptionPromise = subscriptionClient.trades(
      { coin: symbol },
      (trades) => {
        if (!isUnsubscribed) {
          callback(trades);
        }
      },
      {
        // A confirmed subscription the venue did not take back.
        onError: (error) => {
          if (!isUnsubscribed && !this.isConnectionTerminated()) {
            onError?.(
              ensureError(error, 'HyperLiquidClientService.subscribeToTrades'),
            );
          }
        },
      },
    );
    subscriptionPromise.catch((error: unknown) => {
      if (!isUnsubscribed) {
        onError?.(
          ensureError(error, 'HyperLiquidClientService.subscribeToTrades'),
        );
      }
    });

    return () => {
      if (isUnsubscribed) {
        return;
      }
      isUnsubscribed = true;
      subscriptionPromise.then(unsubscribe).catch(() => {
        // Subscription never opened; nothing to close.
      });
    };
  }

  /**
   * Subscribe to candle updates via WebSocket
   *
   * @param root0 - The subscription parameters.
   * @param root0.symbol - The asset symbol (e.g., "BTC", "ETH").
   * @param root0.interval - The candle interval (e.g., "1m", "5m", "15m").
   * @param root0.duration - Optional time duration for calculating initial fetch size.
   * @param root0.callback - Function called with updated candle data.
   * @param root0.onError - Optional function called if subscription initialization fails.
   * @returns Cleanup function to unsubscribe.
   */
  public subscribeToCandles({
    symbol,
    interval,
    duration,
    callback,
    onError,
  }: SubscribeCandlesParams): () => void {
    this.ensureInitialized();

    const subscriptionClient = this.getSubscriptionClient();
    if (!subscriptionClient) {
      throw new Error(PERPS_ERROR_CODES.SUBSCRIPTION_CLIENT_NOT_AVAILABLE);
    }

    let currentCandleData: CandleData | null = null;
    let wsUnsubscribe: (() => void) | null = null;
    let isUnsubscribed = false;
    let hasUnsubscribeStarted = false;
    // Store the subscription promise to enable cleanup even when pending
    // This fixes a race condition where component unmounts before subscription resolves
    type CandleSubscription = Awaited<
      ReturnType<typeof subscriptionClient.candle>
    >;
    let subscriptionPromise: Promise<CandleSubscription> | null = null;

    const unsubscribeFromCandles = (subscription: CandleSubscription): void => {
      if (hasUnsubscribeStarted) {
        return;
      }
      hasUnsubscribeStarted = true;

      const logUnsubscribeError = (error: unknown): void => {
        const errorInstance = ensureError(
          error,
          'HyperLiquidClientService.subscribeToCandles',
        );

        if (errorInstance.message.startsWith('Already unsubscribed')) {
          return;
        }

        this.#deps.logger.error(errorInstance, {
          tags: {
            feature: PERPS_CONSTANTS.FeatureName,
            service: 'HyperLiquidClientService',
            network: this.#isTestnet ? 'testnet' : 'mainnet',
          },
          context: {
            name: 'websocket_unsubscription',
            data: {
              operation: 'subscribeToCandles',
              symbol,
              interval,
              phase: 'ws_unsubscription',
            },
          },
        });
      };

      try {
        Promise.resolve(subscription.unsubscribe()).catch(logUnsubscribeError);
      } catch (error) {
        logUnsubscribeError(error);
      }
    };

    // AbortController to cancel in-flight REST calls (candleSnapshot) on cleanup.
    // Prevents rate limit exhaustion when rapidly switching markets (#28141).
    const abortController = new AbortController();

    // Calculate initial fetch size dynamically based on duration and interval
    // Match main branch behavior: up to 500 candles initially
    const initialLimit = duration
      ? Math.min(calculateCandleCount(duration, interval), 500)
      : 100; // Default to 100 if no duration provided

    // 1. Fetch initial historical data, then subscribe to WebSocket updates
    // Using an async IIFE to avoid nested promises and callback-in-promise issues
    const initAndSubscribe = async (): Promise<void> => {
      try {
        const initialData = await this.fetchHistoricalCandles({
          symbol,
          interval,
          limit: initialLimit,
          signal: abortController.signal,
        });

        // Don't proceed if already unsubscribed
        if (isUnsubscribed) {
          return;
        }

        currentCandleData = initialData;
        if (currentCandleData) {
          callback(currentCandleData);
        }

        // 2. Subscribe to WebSocket for new candles
        // HyperLiquid SDK uses 'coin' terminology
        // Store the promise so cleanup can wait for it if needed
        subscriptionPromise = subscriptionClient.candle(
          { coin: symbol, interval }, // Map to HyperLiquid SDK's 'coin' parameter
          (candleEvent) => {
            // Don't process events if already unsubscribed
            if (isUnsubscribed) {
              return;
            }

            // Transform SDK CandleEvent to our Candle format
            const newCandle = {
              time: candleEvent.t,
              open: candleEvent.o.toString(),
              high: candleEvent.h.toString(),
              low: candleEvent.l.toString(),
              close: candleEvent.c.toString(),
              volume: candleEvent.v.toString(),
            };

            if (currentCandleData) {
              // Check if this is an update to the last candle or a new candle
              const { candles } = currentCandleData;
              const lastCandle = candles[candles.length - 1];

              if (lastCandle?.time === newCandle.time) {
                // Update existing candle (live candle update)
                // Create new array with updated last element to trigger React re-render
                currentCandleData = {
                  ...currentCandleData,
                  candles: [...candles.slice(0, -1), newCandle],
                };
              } else {
                // New candle (completed candle)
                // Create new array with added element to trigger React re-render
                currentCandleData = {
                  ...currentCandleData,
                  candles: [...candles, newCandle],
                };
              }
            } else {
              currentCandleData = {
                symbol,
                interval,
                candles: [newCandle],
              };
            }

            callback(currentCandleData);
          },
          {
            // A confirmed subscription the venue did not take back.
            onError: (error) => {
              if (!isUnsubscribed && !this.isConnectionTerminated()) {
                onError?.(
                  ensureError(
                    error,
                    'HyperLiquidClientService.subscribeToCandles',
                  ),
                );
              }
            },
          },
        );

        // Store cleanup function when subscription resolves
        try {
          const sub = await subscriptionPromise;
          wsUnsubscribe = (): void => unsubscribeFromCandles(sub);
          // If already unsubscribed while waiting, clean up immediately
          if (isUnsubscribed) {
            wsUnsubscribe();
            wsUnsubscribe = null;
          }
        } catch (error) {
          const errorInstance = ensureError(
            error,
            'HyperLiquidClientService.subscribeToCandles',
          );

          // Log to Sentry: WebSocket subscription failure prevents live updates
          this.#deps.logger.error(errorInstance, {
            tags: {
              feature: PERPS_CONSTANTS.FeatureName,
              service: 'HyperLiquidClientService',
              network: this.#isTestnet ? 'testnet' : 'mainnet',
            },
            context: {
              name: 'websocket_subscription',
              data: {
                operation: 'subscribeToCandles',
                symbol,
                interval,
                phase: 'ws_subscription',
              },
            },
          });

          // Notify caller of error
          onError?.(errorInstance);
        }
      } catch (error) {
        // Skip logging and notification for intentional abort (user navigated away)
        if (abortController.signal.aborted) {
          return;
        }

        const errorInstance = ensureError(
          error,
          'HyperLiquidClientService.subscribeToCandles',
        );

        // Log to Sentry: initial fetch failure blocks chart completely
        this.#deps.logger.error(errorInstance, {
          tags: {
            feature: PERPS_CONSTANTS.FeatureName,
            service: 'HyperLiquidClientService',
            network: this.#isTestnet ? 'testnet' : 'mainnet',
          },
          context: {
            name: 'initial_candles_fetch',
            data: {
              operation: 'subscribeToCandles',
              symbol,
              interval,
              phase: 'initial_fetch',
              initialLimit,
            },
          },
        });

        // Notify caller of error
        onError?.(errorInstance);
      }
    };

    // Fire-and-forget the async initialization
    initAndSubscribe().catch(() => {
      // Error already handled inside initAndSubscribe
    });

    // Return cleanup function
    return () => {
      isUnsubscribed = true;
      // Cancel any in-flight REST calls (candleSnapshot) to conserve rate limit budget (#28141)
      abortController.abort();
      if (wsUnsubscribe) {
        // Subscription already resolved - unsubscribe directly
        wsUnsubscribe();
        wsUnsubscribe = null;
      } else if (subscriptionPromise) {
        // Subscription promise still pending - wait for it and clean up
        // This prevents WebSocket subscription leaks when component unmounts
        // before the subscription promise resolves
        subscriptionPromise
          .then((sub) => unsubscribeFromCandles(sub))
          .catch(() => {
            // Ignore errors during cleanup - subscription may have failed
          });
        subscriptionPromise = null;
      }
    };
  }

  /**
   * Convert interval string to milliseconds
   *
   * @param interval - The candle period interval to convert.
   * @returns The interval duration in milliseconds.
   */
  #getIntervalMilliseconds(interval: CandlePeriod): number {
    const intervalMap: Record<CandlePeriod, number> = {
      [CandlePeriod.OneMinute]: 1 * 60 * 1000,
      [CandlePeriod.ThreeMinutes]: 3 * 60 * 1000,
      [CandlePeriod.FiveMinutes]: 5 * 60 * 1000,
      [CandlePeriod.FifteenMinutes]: 15 * 60 * 1000,
      [CandlePeriod.ThirtyMinutes]: 30 * 60 * 1000,
      [CandlePeriod.OneHour]: 60 * 60 * 1000,
      [CandlePeriod.TwoHours]: 2 * 60 * 60 * 1000,
      [CandlePeriod.FourHours]: 4 * 60 * 60 * 1000,
      [CandlePeriod.EightHours]: 8 * 60 * 60 * 1000,
      [CandlePeriod.TwelveHours]: 12 * 60 * 60 * 1000,
      [CandlePeriod.OneDay]: 24 * 60 * 60 * 1000,
      [CandlePeriod.ThreeDays]: 3 * 24 * 60 * 60 * 1000,
      [CandlePeriod.OneWeek]: 7 * 24 * 60 * 60 * 1000,
      [CandlePeriod.OneMonth]: 30 * 24 * 60 * 60 * 1000, // Approximate
    };

    return intervalMap[interval];
  }

  /**
   * Disconnect and cleanup all clients
   *
   * @returns A promise that resolves when disconnection is complete.
   */
  public async disconnect(): Promise<void> {
    // Await existing promise if already disconnecting
    if (this.#disconnectionPromise) {
      await this.#disconnectionPromise;
      return;
    }

    // Return only once torn down: after the SDK stops retrying the state is
    // already Disconnected while its dead transport and clients remain.
    if (
      this.#connectionState === WebSocketConnectionState.Disconnected &&
      !this.#wsTransport
    ) {
      return;
    }

    // Create and store the disconnection promise
    this.#disconnectionPromise = this.#performDisconnection();

    try {
      await this.#disconnectionPromise;
    } finally {
      this.#disconnectionPromise = null;
    }
  }

  async #performDisconnection(): Promise<void> {
    // A reconnect still in flight no longer owns the connection.
    this.#connectionGeneration += 1;
    try {
      this.#updateConnectionState(WebSocketConnectionState.Disconnecting);

      this.#deps.debugLogger.log('HyperLiquid: Disconnecting SDK clients', {
        isTestnet: this.#isTestnet,
        timestamp: new Date().toISOString(),
        connectionState: this.#connectionState,
      });

      // Clear callbacks
      this.#onReconnectCallback = undefined;
      this.#onTerminateCallback = null;

      // Cancel any pending reconnection retry timeout
      if (this.#reconnectionRetryTimeout) {
        clearTimeout(this.#reconnectionRetryTimeout);
        this.#reconnectionRetryTimeout = null;
      }

      // Clear connection state listeners to prevent stale callbacks
      this.#connectionStateListeners.clear();

      // Reset reconnection flag to allow future manual retries
      // This prevents a race condition where disconnecting during an active
      // reconnection attempt could leave the flag stuck, blocking subsequent retries
      this.#isReconnecting = false;

      // Close WebSocket transport only (HTTP is stateless)
      if (this.#wsTransport) {
        try {
          this.#wsTransport.close();
          this.#deps.debugLogger.log(
            'HyperLiquid: Closed WebSocket transport',
            {
              timestamp: new Date().toISOString(),
            },
          );
        } catch (error) {
          this.#deps.logger.error(
            ensureError(error, 'HyperLiquidClientService.performDisconnection'),
            {
              tags: { feature: PERPS_CONSTANTS.FeatureName },
              context: {
                name: 'HyperLiquidClientService.performDisconnection',
                data: { action: 'close_transport' },
              },
            },
          );
        }
      }

      // Clear client references
      this.#subscriptionClient = undefined;
      this.#exchangeClient = undefined;
      this.#infoClient = undefined;
      this.#infoClientHttp = undefined;
      this.#wsTransport = undefined;
      // The transport is gone: retire its epoch so a replacement starts fresh
      // and anything cached against the old connection stops matching.
      this.#retireConnectionEpoch();
      this.#httpTransport = undefined;

      this.#updateConnectionState(WebSocketConnectionState.Disconnected);

      this.#deps.debugLogger.log(
        'HyperLiquid: SDK clients fully disconnected',
        {
          timestamp: new Date().toISOString(),
          connectionState: this.#connectionState,
        },
      );
    } catch (error) {
      this.#updateConnectionState(WebSocketConnectionState.Disconnected);
      this.#deps.logger.error(
        ensureError(error, 'HyperLiquidClientService.performDisconnection'),
        {
          tags: { feature: PERPS_CONSTANTS.FeatureName },
          context: {
            name: 'HyperLiquidClientService.performDisconnection',
            data: { action: 'outer_catch' },
          },
        },
      );
      throw error;
    }
  }

  /**
   * Get current WebSocket connection state
   *
   * @returns The current WebSocket connection state.
   */
  public getConnectionState(): WebSocketConnectionState {
    return this.#connectionState;
  }

  /**
   * Whether the WebSocket connection ended for good, so that a reconnect opens
   * a new one. Every subscription on it fails with it.
   *
   * @returns True once the connection is terminated.
   */
  public isConnectionTerminated(): boolean {
    return this.#wsTransport?.socket.terminationSignal.aborted === true;
  }

  /**
   * Get the identifier of the current WebSocket connection.
   *
   * The value changes whenever the raw socket closes — including an SDK-internal
   * automatic reconnect, which is otherwise invisible to callers. Stamp cached
   * per-connection data with the epoch that produced it and compare on read:
   * anything carried across a reconnect stops matching on its own, so there is
   * no invalidation hook that can be attached at the wrong lifecycle point.
   *
   * @returns The current connection epoch. Never 0, so an unstamped default
   * cannot be mistaken for a live connection.
   */
  public getConnectionEpoch(): number {
    return this.#connectionEpoch;
  }

  /**
   * Subscribe to connection epoch changes.
   *
   * Invoked whenever the connection epoch advances — including on raw socket
   * `close` during an SDK-internal automatic reconnect and when the transport
   * is explicitly retired — so subscribers can invalidate per-connection
   * provisional state immediately without waiting for the next frame.
   *
   * @param listener - Callback invoked with the new connection epoch.
   * @returns Unsubscribe function to remove the listener.
   */
  public subscribeToConnectionEpoch(
    listener: (epoch: number) => void,
  ): () => void {
    this.#connectionEpochListeners.add(listener);
    return () => {
      this.#connectionEpochListeners.delete(listener);
    };
  }

  /**
   * Retire the current connection epoch.
   *
   * Called when the WebSocket transport is discarded, so a replacement starts on
   * a fresh epoch and everything cached against the old connection stops
   * matching. The socket's own `close` listener cannot be relied on here: it may
   * fire after the transport has already been replaced, at which point it is
   * ignored precisely so it cannot retire the new connection's epoch.
   *
   * Retiring twice for one connection is harmless — the epoch is an identity,
   * not a count — so callers do not need to know whether `close` already fired.
   */
  #retireConnectionEpoch(): void {
    this.#connectionEpoch += 1;
    this.#deps.debugLogger.log('HyperLiquid: connection epoch retired', {
      connectionEpoch: this.#connectionEpoch,
    });
    this.#notifyConnectionEpochListeners();
  }

  /**
   * Notify all connection epoch listeners of the new connection epoch.
   */
  #notifyConnectionEpochListeners(): void {
    for (const listener of [...this.#connectionEpochListeners]) {
      try {
        listener(this.#connectionEpoch);
      } catch (error) {
        this.#deps.logger.error(
          ensureError(
            error,
            'HyperLiquidClientService.notifyConnectionEpochListeners',
          ),
          {
            tags: { feature: PERPS_CONSTANTS.FeatureName },
            context: {
              name: 'HyperLiquidClientService.notifyConnectionEpochListeners',
              data: { connectionEpoch: this.#connectionEpoch },
            },
          },
        );
      }
    }
  }

  /**
   * Check if WebSocket is fully disconnected
   *
   * @returns True if the WebSocket is in disconnected state.
   */
  public isDisconnected(): boolean {
    return this.#connectionState === WebSocketConnectionState.Disconnected;
  }

  /**
   * Set callback to be invoked when reconnection is needed
   * This allows the service to notify external components (like PerpsConnectionManager)
   * when a connection drop is detected
   *
   * @param callback - The async callback to invoke when reconnection is needed.
   */
  public setOnReconnectCallback(callback: () => Promise<void>): void {
    this.#onReconnectCallback = callback;
  }

  /**
   * Set callback for WebSocket termination events
   * Called when the SDK exhausts all reconnection attempts
   *
   * @param callback - The callback to invoke on termination, or null to clear.
   */
  public setOnTerminateCallback(
    callback: ((error: Error) => void) | null,
  ): void {
    this.#onTerminateCallback = callback;
  }

  /**
   * Subscribe to connection state changes.
   * The listener will be called immediately with the current state and whenever the state changes.
   *
   * @param listener - Callback function that receives the new connection state and reconnection attempt
   * @returns Unsubscribe function to remove the listener
   */
  public subscribeToConnectionState(
    listener: (
      state: WebSocketConnectionState,
      reconnectionAttempt: number,
    ) => void,
  ): () => void {
    this.#connectionStateListeners.add(listener);

    // Immediately notify with current state
    // Wrap in try-catch to match notifyConnectionStateListeners behavior
    // This ensures the unsubscribe function is always returned even if listener throws
    try {
      listener(this.#connectionState, this.#reconnectionAttempt);
    } catch {
      // Ignore errors in listeners to prevent breaking subscription mechanism
      // If listener throws, it will be removed when unsubscribe is called
    }

    // Return unsubscribe function
    return () => {
      this.#connectionStateListeners.delete(listener);
    };
  }

  /**
   * Update connection state and notify all listeners
   * Always notifies if state changes OR if we're in CONNECTING state (to update attempt count)
   *
   * @param newState - The new WebSocket connection state.
   */
  #updateConnectionState(newState: WebSocketConnectionState): void {
    const previousState = this.#connectionState;
    const stateChanged = previousState !== newState;
    const isReconnectionAttempt =
      newState === WebSocketConnectionState.Connecting &&
      this.#reconnectionAttempt > 0;

    this.#connectionState = newState;

    // Reset reconnection attempt counter when successfully connected
    if (newState === WebSocketConnectionState.Connected) {
      this.#reconnectionAttempt = 0;
    }

    // Notify if state changed OR if this is a reconnection attempt (to update attempt count)
    if (stateChanged || isReconnectionAttempt) {
      this.#notifyConnectionStateListeners();
    }
  }

  /**
   * Notify all connection state listeners of the current state
   */
  #notifyConnectionStateListeners(): void {
    this.#connectionStateListeners.forEach((listener) => {
      try {
        listener(this.#connectionState, this.#reconnectionAttempt);
      } catch {
        // Ignore errors in listeners to prevent breaking other listeners
      }
    });
  }

  // Flag to prevent concurrent reconnection attempts
  #isReconnecting = false;

  /**
   * Manually trigger a reconnection attempt.
   * This is exposed for UI retry buttons when user wants to force reconnection.
   * Resets the reconnection attempt counter to allow retrying after max attempts.
   */
  public async reconnect(): Promise<void> {
    this.#deps.debugLogger.log(
      '[HyperLiquidClientService] reconnect() called',
      {
        previousAttempt: this.#reconnectionAttempt,
        currentState: this.#connectionState,
      },
    );
    // Reset attempt counter when user manually triggers retry
    this.#reconnectionAttempt = 0;
    await this.#handleConnectionDrop();
    this.#deps.debugLogger.log(
      '[HyperLiquidClientService] reconnect() completed',
      {
        newState: this.#connectionState,
      },
    );
  }

  /**
   * Handle detected connection drop
   * Recreates WebSocket transport and notifies callback to restore subscriptions
   * Will give up after maxReconnectionAttempts and mark status as disconnected
   */
  async #handleConnectionDrop(): Promise<void> {
    // Prevent multiple simultaneous reconnection attempts
    if (this.#isReconnecting) {
      return;
    }

    this.#isReconnecting = true;

    // Increment reconnection attempt counter
    this.#reconnectionAttempt += 1;

    // Check if we've exceeded max retry attempts
    if (this.#reconnectionAttempt > maxReconnectionAttempts) {
      this.#isReconnecting = false;
      this.#updateConnectionState(WebSocketConnectionState.Disconnected);
      return;
    }

    this.#connectionGeneration += 1;
    const generation = this.#connectionGeneration;
    const isSuperseded = (): boolean =>
      generation !== this.#connectionGeneration;
    let newWsTransport: WebSocketTransport | undefined;
    // A superseded attempt leaves state, clients and #isReconnecting to the
    // newer owner, and closes only a transport that owner does not use.
    const abandon = (): void => {
      if (newWsTransport && newWsTransport !== this.#wsTransport) {
        try {
          newWsTransport.close();
        } catch {
          // Already closed by the disconnect that superseded this attempt
        }
      }
      this.#deps.debugLogger.log(
        'HyperLiquid: dropping a reconnect superseded by a newer connection change',
      );
    };

    try {
      this.#updateConnectionState(WebSocketConnectionState.Connecting);

      // Close existing WebSocket transport and clear references
      // so createTransports() will create fresh ones
      if (this.#wsTransport) {
        try {
          this.#wsTransport.close();
        } catch {
          // Ignore errors during close - transport may already be dead
        }
      }
      this.#wsTransport = undefined;
      // The transport is gone: retire its epoch so a replacement starts fresh
      // and anything cached against the old connection stops matching.
      this.#retireConnectionEpoch();
      this.#httpTransport = undefined;

      // WebSocket clients are unavailable throughout the reconnect. HTTP
      // clients remain usable while the new socket is staged and verified.
      this.#subscriptionClient = undefined;
      this.#infoClient = undefined;

      // Recreate transports (both WS and HTTP)
      newWsTransport = this.#createTransports();

      const newInfoClient = new InfoClient({ transport: newWsTransport });
      const newSubscriptionClient = new SubscriptionClient({
        transport: newWsTransport,
      });
      this.#createHttpClients();

      await newWsTransport.ready();
      if (isSuperseded()) {
        abandon();
        return;
      }

      // Publish WebSocket clients only after the transport is usable. This
      // keeps isInitialized() false and blocks WS-backed access during a
      // failed or in-flight reconnect without disabling HTTP-backed trading.
      this.#infoClient = newInfoClient;
      this.#subscriptionClient = newSubscriptionClient;

      this.#deps.debugLogger.log(
        'HyperLiquid: Transport ready, restoring subscriptions',
        { timestamp: new Date().toISOString() },
      );

      // NOW safe to restore subscriptions
      if (this.#onReconnectCallback) {
        await this.#onReconnectCallback();
      }
      if (isSuperseded()) {
        abandon();
        return;
      }
      // The new socket can drop while subscriptions are restored, and a
      // restore that failed on that close still returns. Retry rather than
      // report a connection that is down.
      if (newWsTransport.socket.readyState !== WEBSOCKET_OPEN_STATE) {
        throw new Error('WebSocket closed while restoring subscriptions');
      }

      // Cancel any pending retry timeout from previous failed attempts
      if (this.#reconnectionRetryTimeout) {
        clearTimeout(this.#reconnectionRetryTimeout);
        this.#reconnectionRetryTimeout = null;
      }

      this.#updateConnectionState(WebSocketConnectionState.Connected);
      this.#isReconnecting = false;
    } catch {
      if (isSuperseded()) {
        abandon();
        return;
      }

      // The staged WebSocket clients were never published. Keep the HTTP
      // clients alive so exchange writes and explicit HTTP info reads remain
      // available while the WebSocket retry loop continues.
      this.#subscriptionClient = undefined;
      this.#infoClient = undefined;

      if (this.#wsTransport) {
        try {
          this.#wsTransport.close();
        } catch {
          // Ignore cleanup errors - transport may already be dead
        }
      }
      this.#wsTransport = undefined;
      // The transport is gone: retire its epoch so a replacement starts fresh
      // and anything cached against the old connection stops matching.
      this.#retireConnectionEpoch();

      // Reset flag before scheduling retry so the next attempt can proceed
      this.#isReconnecting = false;

      // Check if we've exceeded max retry attempts
      if (this.#reconnectionAttempt >= maxReconnectionAttempts) {
        this.#updateConnectionState(WebSocketConnectionState.Disconnected);
        return;
      }

      // Reconnection failed - schedule a retry after a delay
      // Store timeout reference so it can be cancelled on intentional disconnect
      this.#reconnectionRetryTimeout = setTimeout(() => {
        this.#reconnectionRetryTimeout = null; // Clear reference after execution
        // Only retry if we haven't been intentionally disconnected
        // and no manual reconnect() is already in progress
        // Note: State may be CONNECTING or DISCONNECTED (if terminate event fired during reconnect)
        if (
          (this.#connectionState === WebSocketConnectionState.Connecting ||
            this.#connectionState === WebSocketConnectionState.Disconnected) &&
          !this.#disconnectionPromise &&
          !this.#isReconnecting
        ) {
          this.#handleConnectionDrop().catch(() => {
            // Error already handled inside #handleConnectionDrop
          });
        }
      }, PERPS_CONSTANTS.ReconnectionRetryDelayMs);
    }
  }
}
