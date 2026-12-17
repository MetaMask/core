/** Identifier of an endpoint map. `default` is the identity map. */
export type EndpointMapId = 'default' | 'china';

/** What a matching host is rewritten to. */
export type HostTarget =
  | { host: string; suffix?: undefined }
  | { suffix: string; host?: undefined };

/** What a request host must look like to be rewritten. */
export type HostMatcher =
  | { exact: string; suffix?: undefined }
  | { suffix: string; exact?: undefined };

/**
 * One rewrite rule. `suffix` rules replace the matched suffix and keep the
 * labels in front of it, e.g. `*.cx.metamask.io` -> `*.cx.example.com`.
 */
export type HostRule = {
  match: HostMatcher;
  to: HostTarget;
  /** Optional path prefix prepended to the original path (single-front layouts). */
  pathPrefix?: string;
};

/** Named set of rewrite rules for one endpoint map. */
export type EndpointMapDefinition = {
  id: EndpointMapId;
  rules: readonly HostRule[];
};

/** Single host mapping entry inside a remote endpoint-map config artifact. */
export type RemoteHostMapping = {
  host: string;
  pathPrefix?: string;
  enabled?: boolean;
};

/** Optional suffix fallback rule inside a remote endpoint-map config artifact. */
export type RemoteSuffixRule = {
  matchSuffix: string;
  targetSuffix: string;
  pathPrefix?: string;
  enabled?: boolean;
};

/** Schema of `endpoint-map/<region>.json` served by Client Config API. */
export type RemoteEndpointMapData = {
  schemaVersion: string;
  version?: string;
  timestamp?: number;
  region: string;
  enabled: boolean;
  probeUrl?: string;
  hosts: Record<string, RemoteHostMapping>;
  suffixRules?: RemoteSuffixRule[];
};

/** Worker response envelope `{ data: ... }` returned by Client Config API. */
export type RemoteEndpointMapEnvelope = {
  data: RemoteEndpointMapData;
};

/** Accepted input shape for remote or bundled endpoint-map payloads. */
export type RemoteEndpointMapPayload =
  | RemoteEndpointMapData
  | RemoteEndpointMapEnvelope;

/** Cached remote endpoint map persisted alongside its HTTP ETag. */
export type CachedRemoteEndpointMap = {
  etag: string | null;
  fetchedAt: number;
  data: RemoteEndpointMapData;
};

/** Result of validating and compiling a remote endpoint-map payload. */
export type ParsedRemoteEndpointMap = {
  region: string;
  enabled: boolean;
  probeUrl?: string;
  version?: string;
  timestamp?: number;
  map: EndpointMapDefinition;
  rejectedHosts: string[];
  rejectedSuffixRules: string[];
};

/** Raw DNS answers for one hostname. */
export type DnsAnswers = {
  a: string[];
  aaaa: string[];
};

/**
 * Outcome of looking at DNS answers.
 * - `clean`: every answer is a real Cloudflare address
 * - `forged`: at least one answer is a Teredo AAAA (`2001::/32`) or is outside Cloudflare
 * - `inconclusive`: no usable answers (lookup failed or came back empty)
 */
export type DnsClassification = 'clean' | 'forged' | 'inconclusive';

export type EndpointMapStatus = 'unknown' | 'probing' | 'decided' | 'failed';

export type DecisionReason =
  | 'launch'
  | 'network-change'
  | 'foreground'
  | 'request-failure'
  | 'remote-config';

export type PersistedEndpointMapChoice = {
  mapId: EndpointMapId;
  decidedAt: number;
  classification: DnsClassification;
};

/** Source of the currently active China endpoint map rules. */
export type EndpointMapSource =
  | 'static'
  | 'bundled'
  | 'remote-cache'
  | 'remote-live';

/** Configuration for {@link EndpointMapService}. */
export type EndpointMapConfig = {
  /** Local kill switch. When false, the service stays disabled regardless of remote config. */
  enabled: boolean;
  /** Optional QA override that pins the active map and skips detection. */
  forcedMapId?: EndpointMapId;
  /** Initial static maps (`default` is identity; `china` may be supplemented by bundled/remote maps). */
  maps: Record<EndpointMapId, EndpointMapDefinition>;
  /** Canonical default-map HTTPS URL used to confirm reachability on both maps. */
  probeUrl: string;
  /**
   * Allowlist of MetaMask-owned base domains permitted as target hosts in remote
   * or bundled endpoint-map configs (e.g. `['din.dev']`). When provided, any
   * target host outside these domains is rejected.
   */
  allowedTargetDomains?: readonly string[];
  /** Canonical Client Config API URL for fetching the China endpoint map. */
  defaultConfigUrl?: string;
  /** China-reachable bootstrap URL for fetching the China endpoint map when canonical DNS is forged. */
  bootstrapConfigUrl?: string;
  /** Hostnames whose DNS answers are inspected to detect forged responses. */
  dnsProbeHostnames?: readonly string[];
  /** Timeout for one DNS lookup in ms. */
  dnsLookupTimeoutMs?: number;
  /** Timeout for one HTTP reachability probe in ms. */
  probeTimeoutMs?: number;
  /** Maximum time a mapped request waits for an in-flight decision in ms. */
  gateTimeoutMs?: number;
  /** Debounce window for coalescing network/foreground triggers in ms. */
  debounceMs?: number;
  /** TTL for skipping the HTTP probe when persisted choice & DNS match in ms. */
  choiceTtlMs?: number;
  /** Number of mapped network failures inside `failureWindowMs` to trigger a fallback probe. */
  failureThreshold?: number;
  /** Sliding window for counting mapped network failures in ms. */
  failureWindowMs?: number;
  /** Minimum cooldown between failure-triggered probes in ms. */
  failureCooldownMs?: number;
  /** Minimum interval between background remote endpoint-map refreshes in ms. */
  remoteRefreshMinIntervalMs?: number;
  /** Timeout for fetching the remote endpoint-map config in ms. */
  remoteFetchTimeoutMs?: number;
};
