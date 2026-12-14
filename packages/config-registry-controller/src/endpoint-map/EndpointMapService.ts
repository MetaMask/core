import {
  DEFAULT_CHOICE_TTL_MS,
  DEFAULT_DEBOUNCE_MS,
  DEFAULT_DNS_LOOKUP_TIMEOUT_MS,
  DEFAULT_DNS_PROBE_HOSTNAMES,
  DEFAULT_ENDPOINT_MAP,
  DEFAULT_FAILURE_COOLDOWN_MS,
  DEFAULT_FAILURE_THRESHOLD,
  DEFAULT_FAILURE_WINDOW_MS,
  DEFAULT_GATE_TIMEOUT_MS,
  DEFAULT_PROBE_TIMEOUT_MS,
  DEFAULT_REMOTE_FETCH_TIMEOUT_MS,
  DEFAULT_REMOTE_REFRESH_MIN_INTERVAL_MS,
} from './constants.js';
import { classifyDnsAnswers, combineClassifications } from './ipClassifier.js';
import {
  extractRemoteEndpointMapData,
  parseRemoteEndpointMap,
} from './parseRemoteEndpointMap.js';
import { fetchRemoteEndpointMap } from './remoteEndpointMapLoader.js';
import type { RemoteFetchResponse } from './remoteEndpointMapLoader.js';
import { isRewritableUrl, rewriteUrl } from './rewriteUrl.js';
import type {
  CachedRemoteEndpointMap,
  DecisionReason,
  DnsAnswers,
  DnsClassification,
  EndpointMapConfig,
  EndpointMapDefinition,
  EndpointMapId,
  EndpointMapSource,
  EndpointMapStatus,
  HostRule,
  PersistedEndpointMapChoice,
  RemoteEndpointMapData,
  RemoteEndpointMapPayload,
} from './types.js';

/** Minimal response surface needed for reachability probes and remote config fetches. */
export type ProbeResponse = RemoteFetchResponse;

export type TriggerHandlers = {
  /** The network transport changed or connectivity came back. */
  onNetworkChange: () => void;
  /** The app returned to the foreground. */
  onForeground: () => void;
};

export type StorageAdapter = {
  read: () => string | null;
  write: (value: string) => void;
};

export type EndpointMapServiceDeps = {
  config: EndpointMapConfig;
  resolveHost: (hostname: string, timeoutMs: number) => Promise<DnsAnswers>;
  /** Raw fetch that bypasses the endpoint-map gate. Used for probes and remote config loading. */
  probeFetch: (
    url: string,
    init: { signal: AbortSignal; headers: Record<string, string> },
  ) => Promise<ProbeResponse>;
  /** Persists the last decided map choice (`MM_ENDPOINT_MAP_CHOICE`). */
  storage: StorageAdapter;
  /** Optional storage adapter for caching the validated remote endpoint-map payload + ETag. */
  remoteCacheStorage?: StorageAdapter;
  /** Optional bundled fallback payload matching `endpoint-map/china.json`. */
  bundledRemoteMap?: RemoteEndpointMapPayload;
  /** Optional local QA override rules prepended ahead of remote/bundled rules. */
  staticOverrideRules?: readonly HostRule[];
  /** Subscribes to network and foreground triggers. Returns an unsubscribe. */
  subscribe: (handlers: TriggerHandlers) => () => void;
  /** False when the device is known to be offline. */
  isOnline: () => boolean;
  now?: () => number;
  onError?: (error: Error, context: string) => void;
};

export type ApplyRemoteMapOptions = {
  etag?: string | null;
  persist?: boolean;
};

export type RefreshRemoteMapOptions = {
  force?: boolean;
  classification?: DnsClassification;
};

export type RemoteMapMetadata = {
  source: EndpointMapSource;
  etag: string | null;
  version?: string;
  timestamp?: number;
  fetchedAt?: number;
  remoteEnabled: boolean;
  ruleCount: number;
};

type MapChangeListener = (
  next: EndpointMapId,
  previous: EndpointMapId,
  reason: DecisionReason,
) => void;

/**
 * Checks whether an unknown error represents an `AbortError`.
 *
 * @param error - Caught error value.
 * @returns True when `error` has `name === 'AbortError'`.
 */
function isAbortError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { name?: unknown }).name === 'AbortError'
  );
}

/**
 * Parses a persisted endpoint-map decision from storage.
 *
 * @param raw - Raw JSON string from storage.
 * @returns Validated choice or `undefined`.
 */
function parsePersistedChoice(
  raw: string | null,
): PersistedEndpointMapChoice | undefined {
  if (!raw) {
    return undefined;
  }
  try {
    const value = JSON.parse(raw) as Partial<PersistedEndpointMapChoice>;
    if (
      (value.mapId === 'default' || value.mapId === 'china') &&
      typeof value.decidedAt === 'number' &&
      (value.classification === 'clean' ||
        value.classification === 'forged' ||
        value.classification === 'inconclusive')
    ) {
      return value as PersistedEndpointMapChoice;
    }
  } catch {
    // Corrupt value: ignore and decide again.
  }
  return undefined;
}

/**
 * Parses a cached remote endpoint-map record from storage.
 *
 * @param raw - Raw JSON string from `remoteCacheStorage`.
 * @returns Validated cached record or `undefined`.
 */
function parseCachedRemoteMap(
  raw: string | null,
): CachedRemoteEndpointMap | undefined {
  if (!raw) {
    return undefined;
  }
  try {
    const value = JSON.parse(raw) as Partial<CachedRemoteEndpointMap>;
    const data = extractRemoteEndpointMapData(value.data);
    if (
      data &&
      typeof value.fetchedAt === 'number' &&
      (value.etag === null || typeof value.etag === 'string')
    ) {
      return {
        etag: value.etag,
        fetchedAt: value.fetchedAt,
        data,
      };
    }
  } catch {
    // Corrupt cache entry: fall back to bundled map.
  }
  return undefined;
}

/**
 * Picks the endpoint map (`default` or `china`) for the whole app and keeps the
 * China host rules synchronized with Client Config API.
 *
 * - On initialization, loads rules synchronously in priority order:
 *   (1) cached validated remote map, (2) bundled fallback map, (3) static config,
 *   plus any local static overrides prepended on top.
 * - DNS is looked up for one or two CX names. Forged answers select the China
 *   map without ever connecting to the forged addresses. Clean answers select
 *   the default map.
 * - The choice is confirmed with a real 200 from a known-good URL. If the
 *   default map fails the probe, the China map is tried. Forged DNS never
 *   falls back to the default map, because that would connect to forged IPs.
 * - After a decision completes, refreshes the remote map in the background
 *   using ETag conditional GET and target-domain allowlist verification.
 * - Requests to mapped hosts wait (bounded) for an in-flight decision through
 *   `waitUntilReady`, then use `rewrite`.
 */
export class EndpointMapService {
  readonly #deps: EndpointMapServiceDeps;

  #activeMapId: EndpointMapId = 'default';

  #status: EndpointMapStatus = 'unknown';

  #epoch = 0;

  #classification: DnsClassification | undefined;

  #persisted: PersistedEndpointMapChoice | undefined;

  #started = false;

  #startRequested = false;

  #unsubscribe: (() => void) | undefined;

  #debounceTimer: ReturnType<typeof setTimeout> | undefined;

  readonly #listeners = new Set<MapChangeListener>();

  // Gate: closed while a non-optimistic decision runs.
  #gateOpen = true;

  #gatePromise: Promise<void> = Promise.resolve();

  #resolveGate: () => void = () => undefined;

  #failureTimes: number[] = [];

  #lastFailureProbeAt = Number.NEGATIVE_INFINITY;

  #failureProbeInFlight = false;

  // Dynamic China map state loaded from cache / bundled / remote API.
  #chinaMap: EndpointMapDefinition;

  #remoteEnabled = true;

  #probeUrl: string;

  #mapSource: EndpointMapSource = 'static';

  #remoteEtag: string | null = null;

  #remoteVersion: string | undefined;

  #remoteTimestamp: number | undefined;

  #remoteFetchedAt: number | undefined;

  #lastRemoteData: RemoteEndpointMapData | undefined;

  #lastRemoteRefreshAttemptAt = Number.NEGATIVE_INFINITY;

  #remoteRefreshInFlight = false;

  constructor(deps: EndpointMapServiceDeps) {
    this.#deps = deps;
    this.#probeUrl = deps.config.probeUrl;
    this.#chinaMap = this.#mergeWithOverrides(deps.config.maps.china.rules);

    this.#hydrateInitialRemoteMap();
  }

  /**
   * False when the feature is switched off (local kill switch, remote kill
   * switch, or no China rules loaded).
   *
   * @returns True when endpoint map routing is active.
   */
  isEnabled(): boolean {
    return (
      this.#deps.config.enabled &&
      this.#remoteEnabled &&
      this.#chinaMap.rules.length > 0
    );
  }

  /**
   * Returns the currently active map identifier.
   *
   * @returns `'default'` or `'china'`.
   */
  getActiveMapId(): EndpointMapId {
    return this.#activeMapId;
  }

  /**
   * Returns the current decision lifecycle status.
   *
   * @returns Current status.
   */
  getStatus(): EndpointMapStatus {
    return this.#status;
  }

  /**
   * Returns the active {@link EndpointMapDefinition}.
   *
   * @returns Default identity map or active China map.
   */
  getActiveMap(): EndpointMapDefinition {
    return this.#activeMapId === 'china'
      ? this.#chinaMap
      : (this.#deps.config.maps.default ?? DEFAULT_ENDPOINT_MAP);
  }

  /**
   * Returns the currently loaded China map definition (even when `default` is active).
   *
   * @returns China {@link EndpointMapDefinition}.
   */
  getChinaMap(): EndpointMapDefinition {
    return this.#chinaMap;
  }

  /**
   * Returns metadata about the currently loaded China map source and cache state.
   *
   * @returns Diagnostic metadata for the active China map.
   */
  getRemoteMapMetadata(): RemoteMapMetadata {
    return {
      source: this.#mapSource,
      etag: this.#remoteEtag,
      ...(this.#remoteVersion === undefined
        ? {}
        : { version: this.#remoteVersion }),
      ...(this.#remoteTimestamp === undefined
        ? {}
        : { timestamp: this.#remoteTimestamp }),
      ...(this.#remoteFetchedAt === undefined
        ? {}
        : { fetchedAt: this.#remoteFetchedAt }),
      remoteEnabled: this.#remoteEnabled,
      ruleCount: this.#chinaMap.rules.length,
    };
  }

  /**
   * Rewrites `url` for the active map. Pass-through when disabled.
   *
   * @param url - Input request URL.
   * @returns Rewritten URL or original `url`.
   */
  rewrite(url: string): string {
    if (!this.isEnabled()) {
      return url;
    }
    return rewriteUrl(url, this.getActiveMap());
  }

  /**
   * True when `url` points to a host the China map replaces. Only these
   * requests are gated, rewritten, and counted for failure detection.
   *
   * @param url - Candidate request URL.
   * @returns True when `url` is covered by the China map.
   */
  isMappedUrl(url: string): boolean {
    return this.isEnabled() && isRewritableUrl(url, this.#chinaMap);
  }

  /**
   * Subscribe to map changes. Returns an unsubscribe callback.
   *
   * @param listener - Listener invoked whenever the active map changes.
   * @returns Unsubscribe function.
   */
  onMapChange(listener: MapChangeListener): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /**
   * Resolves when no non-optimistic decision is running, or after `capMs`.
   * The cap guarantees a request is never held back indefinitely.
   *
   * @param capMs - Maximum wait time in ms.
   * @returns Promise that resolves when ready or when `capMs` elapses.
   */
  async waitUntilReady(
    capMs: number = this.#deps.config.gateTimeoutMs ?? DEFAULT_GATE_TIMEOUT_MS,
  ): Promise<void> {
    if (this.#gateOpen) {
      return;
    }
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, capMs);
      this.#gatePromise
        .then(() => {
          clearTimeout(timer);
          resolve();
        })
        .catch(() => {
          clearTimeout(timer);
          resolve();
        });
    });
  }

  /**
   * Loads the persisted choice, subscribes to triggers, and decides once.
   */
  start(): void {
    this.#startRequested = true;
    if (this.#started || !this.isEnabled()) {
      return;
    }
    this.#started = true;

    const { forcedMapId } = this.#deps.config;
    if (forcedMapId) {
      this.#activeMapId = forcedMapId;
      this.#status = 'decided';
      return;
    }

    this.#persisted = parsePersistedChoice(this.#readStorage());
    const optimistic = this.#persisted !== undefined;
    if (this.#persisted) {
      this.#activeMapId = this.#persisted.mapId;
      this.#status = 'decided';
    }

    this.#unsubscribe = this.#deps.subscribe({
      onNetworkChange: () => this.#schedule('network-change'),
      onForeground: () => this.#schedule('foreground'),
    });

    // Decide right away: the debounce only coalesces later bursts.
    this.#decide('launch', optimistic).catch(this.#handleUnexpected('decide'));
  }

  /**
   * Stops trigger subscriptions, clears pending timers, and releases the gate.
   */
  stop(): void {
    this.#unsubscribe?.();
    this.#unsubscribe = undefined;
    if (this.#debounceTimer) {
      clearTimeout(this.#debounceTimer);
      this.#debounceTimer = undefined;
    }
    this.#epoch += 1;
    this.#started = false;
    this.#startRequested = false;
    this.#releaseGate();
  }

  /**
   * Reports a network-level failure (not an HTTP status) for a request that
   * was sent to `url`. After repeated failures on the default map the China
   * map is tried, but only if the default health probe also fails, so a
   * single failing service cannot move the whole app.
   *
   * @param url - Original (canonical) request URL.
   * @param error - Thrown network error.
   */
  reportFailure(url: string, error: unknown): void {
    const { forcedMapId } = this.#deps.config;
    if (
      !this.isEnabled() ||
      forcedMapId ||
      this.#activeMapId !== 'default' ||
      this.#status === 'probing' ||
      this.#failureProbeInFlight ||
      isAbortError(error) ||
      !this.isMappedUrl(url) ||
      !this.#deps.isOnline()
    ) {
      return;
    }

    const now = this.#now();
    const failureWindowMs =
      this.#deps.config.failureWindowMs ?? DEFAULT_FAILURE_WINDOW_MS;
    const failureThreshold =
      this.#deps.config.failureThreshold ?? DEFAULT_FAILURE_THRESHOLD;
    const failureCooldownMs =
      this.#deps.config.failureCooldownMs ?? DEFAULT_FAILURE_COOLDOWN_MS;

    this.#failureTimes = this.#failureTimes.filter(
      (time) => now - time <= failureWindowMs,
    );
    this.#failureTimes.push(now);

    if (
      this.#failureTimes.length < failureThreshold ||
      now - this.#lastFailureProbeAt < failureCooldownMs
    ) {
      return;
    }

    this.#failureTimes = [];
    this.#lastFailureProbeAt = now;
    this.#failureProbeInFlight = true;
    this.#switchAfterFailures()
      .catch(this.#handleUnexpected('failure-switch'))
      .finally(() => {
        this.#failureProbeInFlight = false;
      });
  }

  /**
   * Validates and atomically applies a remote endpoint-map payload (from
   * startup refresh or `ConfigRegistryController`).
   *
   * Enforces `allowedTargetDomains` when configured and honors the remote
   * `enabled: false` kill switch. Rejects invalid payloads or enabled payloads
   * with zero accepted rules so a broken/untrusted update never wipes out a
   * working map.
   *
   * @param payload - Raw remote API response or unwrapped `RemoteEndpointMapData`.
   * @param options - Optional ETag and persistence flag.
   * @returns True when the payload was validated and applied.
   */
  applyRemoteMap(
    payload: RemoteEndpointMapPayload,
    options: ApplyRemoteMapOptions = {},
  ): boolean {
    const rawData = extractRemoteEndpointMapData(payload);
    if (!rawData) {
      return false;
    }

    const parsed = parseRemoteEndpointMap(rawData, {
      allowedTargetDomains: this.#deps.config.allowedTargetDomains,
      expectedRegion: 'china',
    });
    if (!parsed) {
      return false;
    }

    const mergedMap = this.#mergeWithOverrides(parsed.map.rules);
    if (parsed.enabled && mergedMap.rules.length === 0) {
      return false;
    }

    const wasEnabled = this.isEnabled();
    this.#chinaMap = mergedMap;
    this.#remoteEnabled = parsed.enabled;
    if (parsed.probeUrl && !this.#deps.config.probeUrl) {
      this.#probeUrl = parsed.probeUrl;
    } else if (parsed.probeUrl) {
      this.#probeUrl = parsed.probeUrl;
    }
    this.#mapSource = 'remote-live';
    this.#remoteVersion = parsed.version;
    this.#remoteTimestamp = parsed.timestamp;
    this.#remoteFetchedAt = this.#now();
    this.#lastRemoteData = rawData;
    if (options.etag !== undefined) {
      this.#remoteEtag = options.etag;
    }

    if (options.persist !== false) {
      this.#writeRemoteCache({
        etag: this.#remoteEtag,
        fetchedAt: this.#remoteFetchedAt,
        data: rawData,
      });
    }

    if (!parsed.enabled && this.#activeMapId === 'china') {
      this.#setActive('default', 'remote-config');
    } else if (!wasEnabled && this.isEnabled() && this.#startRequested) {
      this.start();
    }

    return true;
  }

  /**
   * Refreshes the China endpoint map from Client Config API (or bootstrap URL
   * when canonical DNS is forged) using ETag conditional GET.
   *
   * Throttled by `remoteRefreshMinIntervalMs` unless `options.force` is true.
   *
   * @param options - Optional force flag and DNS classification hint.
   * @returns True if a new map was fetched and applied.
   */
  async refreshRemoteMap(
    options: RefreshRemoteMapOptions = {},
  ): Promise<boolean> {
    if (!this.#deps.config.enabled || !this.#deps.isOnline()) {
      return false;
    }

    const urls = this.#getRemoteConfigUrls(options.classification);
    if (urls.length === 0) {
      return false;
    }

    const now = this.#now();
    const minIntervalMs =
      this.#deps.config.remoteRefreshMinIntervalMs ??
      DEFAULT_REMOTE_REFRESH_MIN_INTERVAL_MS;
    if (
      !options.force &&
      (this.#remoteRefreshInFlight ||
        now - this.#lastRemoteRefreshAttemptAt < minIntervalMs)
    ) {
      return false;
    }

    this.#remoteRefreshInFlight = true;
    this.#lastRemoteRefreshAttemptAt = now;
    const timeoutMs =
      this.#deps.config.remoteFetchTimeoutMs ?? DEFAULT_REMOTE_FETCH_TIMEOUT_MS;

    try {
      for (const url of urls) {
        // eslint-disable-next-line no-await-in-loop
        const result = await fetchRemoteEndpointMap({
          url,
          etag: this.#remoteEtag,
          timeoutMs,
          fetchFn: this.#deps.probeFetch,
        });

        if (result.status === 'not-modified') {
          this.#remoteEtag = result.etag;
          this.#remoteFetchedAt = this.#now();
          if (this.#lastRemoteData) {
            this.#writeRemoteCache({
              etag: this.#remoteEtag,
              fetchedAt: this.#remoteFetchedAt,
              data: this.#lastRemoteData,
            });
          }
          return false;
        }

        if (result.status === 'updated') {
          return this.applyRemoteMap(result.data, {
            etag: result.etag,
            persist: true,
          });
        }
      }
      return false;
    } finally {
      this.#remoteRefreshInFlight = false;
    }
  }

  #hydrateInitialRemoteMap(): void {
    // 1. Try cached remote map first (most up-to-date validated config).
    const cached = parseCachedRemoteMap(this.#readRemoteCache());
    if (cached) {
      const parsedCache = parseRemoteEndpointMap(cached.data, {
        allowedTargetDomains: this.#deps.config.allowedTargetDomains,
        expectedRegion: 'china',
      });
      if (parsedCache) {
        const merged = this.#mergeWithOverrides(parsedCache.map.rules);
        if (!parsedCache.enabled || merged.rules.length > 0) {
          this.#chinaMap = merged;
          this.#remoteEnabled = parsedCache.enabled;
          if (parsedCache.probeUrl) {
            this.#probeUrl = parsedCache.probeUrl;
          }
          this.#mapSource = 'remote-cache';
          this.#remoteEtag = cached.etag;
          this.#remoteVersion = parsedCache.version;
          this.#remoteTimestamp = parsedCache.timestamp;
          this.#remoteFetchedAt = cached.fetchedAt;
          this.#lastRemoteData = cached.data;
          return;
        }
      }
    }

    // 2. Fall back to bundled snapshot shipped with the client.
    if (this.#deps.bundledRemoteMap) {
      const parsedBundled = parseRemoteEndpointMap(
        this.#deps.bundledRemoteMap,
        {
          allowedTargetDomains: this.#deps.config.allowedTargetDomains,
          expectedRegion: 'china',
        },
      );
      if (parsedBundled) {
        const merged = this.#mergeWithOverrides(parsedBundled.map.rules);
        if (!parsedBundled.enabled || merged.rules.length > 0) {
          this.#chinaMap = merged;
          this.#remoteEnabled = parsedBundled.enabled;
          if (parsedBundled.probeUrl) {
            this.#probeUrl = parsedBundled.probeUrl;
          }
          this.#mapSource = 'bundled';
          this.#remoteVersion = parsedBundled.version;
          this.#remoteTimestamp = parsedBundled.timestamp;
          const rawBundled = extractRemoteEndpointMapData(
            this.#deps.bundledRemoteMap,
          );
          if (rawBundled) {
            this.#lastRemoteData = rawBundled;
          }
        }
      }
    }
  }

  #mergeWithOverrides(baseRules: readonly HostRule[]): EndpointMapDefinition {
    const overrides = this.#deps.staticOverrideRules;
    if (!overrides || overrides.length === 0) {
      return { id: 'china', rules: baseRules };
    }
    const filteredBase = baseRules.filter((baseRule) => {
      return !overrides.some((override) => {
        if (
          override.match.exact !== undefined &&
          baseRule.match.exact !== undefined
        ) {
          return (
            override.match.exact.toLowerCase() ===
            baseRule.match.exact.toLowerCase()
          );
        }
        if (override.match.suffix !== undefined) {
          const overrideSuffix = override.match.suffix.toLowerCase();
          if (baseRule.match.exact !== undefined) {
            return baseRule.match.exact.toLowerCase().endsWith(overrideSuffix);
          }
          if (baseRule.match.suffix !== undefined) {
            return baseRule.match.suffix.toLowerCase() === overrideSuffix;
          }
        }
        return false;
      });
    });
    return {
      id: 'china',
      rules: [...overrides, ...filteredBase],
    };
  }

  #getRemoteConfigUrls(classification?: DnsClassification): string[] {
    const { defaultConfigUrl, bootstrapConfigUrl } = this.#deps.config;
    const effectiveClassification = classification ?? this.#classification;
    const preferBootstrap =
      effectiveClassification === 'forged' || this.#activeMapId === 'china';

    const rewrittenDefault =
      defaultConfigUrl && isRewritableUrl(defaultConfigUrl, this.#chinaMap)
        ? rewriteUrl(defaultConfigUrl, this.#chinaMap)
        : undefined;

    const chinaReachableUrls = [bootstrapConfigUrl, rewrittenDefault].filter(
      (url): url is string => Boolean(url),
    );

    if (preferBootstrap) {
      return [...new Set(chinaReachableUrls)];
    }

    const urls = [defaultConfigUrl, ...chinaReachableUrls].filter(
      (url): url is string => Boolean(url),
    );
    return [...new Set(urls)];
  }

  #now(): number {
    return (this.#deps.now ?? Date.now)();
  }

  #readStorage(): string | null {
    try {
      return this.#deps.storage.read();
    } catch {
      return null;
    }
  }

  #readRemoteCache(): string | null {
    try {
      return this.#deps.remoteCacheStorage?.read() ?? null;
    } catch {
      return null;
    }
  }

  #writeRemoteCache(record: CachedRemoteEndpointMap): void {
    if (!this.#deps.remoteCacheStorage) {
      return;
    }
    try {
      this.#deps.remoteCacheStorage.write(JSON.stringify(record));
    } catch (error) {
      this.#deps.onError?.(
        error instanceof Error ? error : new Error(String(error)),
        'persist-remote-cache',
      );
    }
  }

  #handleUnexpected(context: string): (error: unknown) => void {
    return (error: unknown) => {
      this.#releaseGate();
      this.#deps.onError?.(
        error instanceof Error ? error : new Error(String(error)),
        context,
      );
    };
  }

  #closeGate(): void {
    if (!this.#gateOpen) {
      return;
    }
    this.#gateOpen = false;
    this.#gatePromise = new Promise<void>((resolve) => {
      this.#resolveGate = resolve;
    });
  }

  #releaseGate(): void {
    if (this.#gateOpen) {
      return;
    }
    this.#gateOpen = true;
    this.#resolveGate();
  }

  /**
   * Coalesces bursts of triggers. A network change closes the gate at once,
   * so no request reaches a default host while DNS may now be forged.
   *
   * @param reason - Trigger reason (`network-change` or `foreground`).
   */
  #schedule(
    reason: Extract<DecisionReason, 'network-change' | 'foreground'>,
  ): void {
    const optimistic = reason === 'foreground';
    if (!optimistic) {
      this.#closeGate();
    }
    if (this.#debounceTimer) {
      clearTimeout(this.#debounceTimer);
    }
    const debounceMs = this.#deps.config.debounceMs ?? DEFAULT_DEBOUNCE_MS;
    this.#debounceTimer = setTimeout(() => {
      this.#debounceTimer = undefined;
      this.#decide(reason, optimistic).catch(this.#handleUnexpected('decide'));
    }, debounceMs);
  }

  async #lookupClassification(): Promise<DnsClassification> {
    const probeHostnames =
      this.#deps.config.dnsProbeHostnames ?? DEFAULT_DNS_PROBE_HOSTNAMES;
    const dnsLookupTimeoutMs =
      this.#deps.config.dnsLookupTimeoutMs ?? DEFAULT_DNS_LOOKUP_TIMEOUT_MS;

    const results = await Promise.all(
      probeHostnames.map(async (hostname) => {
        try {
          return classifyDnsAnswers(
            await this.#deps.resolveHost(hostname, dnsLookupTimeoutMs),
          );
        } catch {
          return 'inconclusive' as const;
        }
      }),
    );
    return combineClassifications(results);
  }

  async #probe(mapId: EndpointMapId): Promise<boolean> {
    const targetMap =
      mapId === 'china'
        ? this.#chinaMap
        : (this.#deps.config.maps.default ?? DEFAULT_ENDPOINT_MAP);
    const url = rewriteUrl(this.#probeUrl, targetMap);
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const probeTimeoutMs =
      this.#deps.config.probeTimeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS;

    const timeout = new Promise<false>((resolve) => {
      timer = setTimeout(() => {
        controller.abort();
        resolve(false);
      }, probeTimeoutMs);
    });

    const request = (async (): Promise<boolean> => {
      try {
        const response = await this.#deps.probeFetch(url, {
          signal: controller.signal,
          headers: { accept: 'application/json', 'cache-control': 'no-cache' },
        });
        // Only a real 200 with a JSON body counts: a captive portal or an
        // error page that answers 200 with HTML must not pass.
        if (response.status !== 200) {
          return false;
        }
        await response.json();
        return true;
      } catch {
        return false;
      }
    })();

    try {
      return await Promise.race([request, timeout]);
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
    }
  }

  #canSkipProbe(
    mapId: EndpointMapId,
    classification: DnsClassification,
  ): boolean {
    const persisted = this.#persisted;
    const choiceTtlMs = this.#deps.config.choiceTtlMs ?? DEFAULT_CHOICE_TTL_MS;
    return (
      persisted !== undefined &&
      classification !== 'inconclusive' &&
      persisted.mapId === mapId &&
      persisted.classification === classification &&
      this.#now() - persisted.decidedAt < choiceTtlMs
    );
  }

  async #decide(reason: DecisionReason, optimistic: boolean): Promise<void> {
    this.#epoch += 1;
    const epoch = this.#epoch;

    if (!optimistic) {
      this.#status = 'probing';
      this.#closeGate();
    }

    const classification = await this.#lookupClassification();
    if (epoch !== this.#epoch) {
      return;
    }
    this.#classification = classification;

    // Forged DNS only ever tries the China map: probing the default map would
    // connect to the forged addresses.
    const candidates: EndpointMapId[] =
      classification === 'forged' ? ['china'] : ['default', 'china'];

    if (this.#canSkipProbe(candidates[0], classification)) {
      this.#commit(candidates[0], reason, classification);
      this.refreshRemoteMap({ classification }).catch(
        this.#handleUnexpected('remote-refresh'),
      );
      return;
    }

    for (const mapId of candidates) {
      // eslint-disable-next-line no-await-in-loop
      const confirmed = await this.#probe(mapId);
      if (epoch !== this.#epoch) {
        return;
      }
      if (confirmed) {
        this.#commit(mapId, reason, classification);
        this.refreshRemoteMap({ classification }).catch(
          this.#handleUnexpected('remote-refresh'),
        );
        return;
      }
    }

    // Nothing answered. Forged DNS still belongs on the China map. Otherwise
    // keep the current map and let requests fail with the normal network error.
    const fallback = classification === 'forged' ? 'china' : this.#activeMapId;
    this.#setActive(fallback, reason);
    this.#status = 'failed';
    this.#releaseGate();
  }

  async #switchAfterFailures(): Promise<void> {
    const epoch = this.#epoch;
    // A passing default probe means only one service failed: stay put.
    if (await this.#probe('default')) {
      return;
    }
    if (epoch !== this.#epoch || this.#activeMapId !== 'default') {
      return;
    }
    if (await this.#probe('china')) {
      if (epoch !== this.#epoch || this.#activeMapId !== 'default') {
        return;
      }
      this.#commit(
        'china',
        'request-failure',
        this.#classification ?? 'inconclusive',
      );
      this.refreshRemoteMap({ classification: this.#classification }).catch(
        this.#handleUnexpected('remote-refresh'),
      );
    }
  }

  #commit(
    mapId: EndpointMapId,
    reason: DecisionReason,
    classification: DnsClassification,
  ): void {
    this.#setActive(mapId, reason);
    this.#status = 'decided';
    this.#persisted = { mapId, decidedAt: this.#now(), classification };
    try {
      this.#deps.storage.write(JSON.stringify(this.#persisted));
    } catch (error) {
      this.#deps.onError?.(
        error instanceof Error ? error : new Error(String(error)),
        'persist',
      );
    }
    this.#releaseGate();
  }

  #setActive(mapId: EndpointMapId, reason: DecisionReason): void {
    const previous = this.#activeMapId;
    this.#activeMapId = mapId;
    if (previous === mapId) {
      return;
    }
    for (const listener of [...this.#listeners]) {
      try {
        listener(mapId, previous, reason);
      } catch (error) {
        this.#deps.onError?.(
          error instanceof Error ? error : new Error(String(error)),
          'map-change-listener',
        );
      }
    }
  }
}
