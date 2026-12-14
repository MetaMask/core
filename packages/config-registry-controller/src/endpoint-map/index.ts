export type {
  EndpointMapId,
  HostTarget,
  HostMatcher,
  HostRule,
  EndpointMapDefinition,
  RemoteHostMapping,
  RemoteSuffixRule,
  RemoteEndpointMapData,
  RemoteEndpointMapEnvelope,
  RemoteEndpointMapPayload,
  CachedRemoteEndpointMap,
  ParsedRemoteEndpointMap,
  DnsAnswers,
  DnsClassification,
  EndpointMapStatus,
  DecisionReason,
  PersistedEndpointMapChoice,
  EndpointMapSource,
  EndpointMapConfig,
} from './types.js';
export {
  DEFAULT_DNS_PROBE_HOSTNAMES,
  DEFAULT_DNS_LOOKUP_TIMEOUT_MS,
  DEFAULT_PROBE_TIMEOUT_MS,
  DEFAULT_GATE_TIMEOUT_MS,
  DEFAULT_DEBOUNCE_MS,
  DEFAULT_CHOICE_TTL_MS,
  DEFAULT_FAILURE_THRESHOLD,
  DEFAULT_FAILURE_WINDOW_MS,
  DEFAULT_FAILURE_COOLDOWN_MS,
  DEFAULT_REMOTE_REFRESH_MIN_INTERVAL_MS,
  DEFAULT_REMOTE_FETCH_TIMEOUT_MS,
  DEFAULT_PROBE_URL,
  DEFAULT_CHINA_ENDPOINT_MAP_URL,
  DEFAULT_ENDPOINT_MAP,
} from './constants.js';
export {
  CLOUDFLARE_RANGES,
  isCloudflareAddress,
  isTeredoAddress,
  classifyDnsAnswers,
  combineClassifications,
} from './ipClassifier.js';
export { isRewritableUrl, rewriteUrl } from './rewriteUrl.js';
export type { ParseRemoteEndpointMapOptions } from './parseRemoteEndpointMap.js';
export {
  isValidHostname,
  isHostInAllowedDomains,
  extractRemoteEndpointMapData,
  parseRemoteEndpointMap,
} from './parseRemoteEndpointMap.js';
export type {
  RemoteFetchResponse,
  FetchRemoteEndpointMapOptions,
  FetchRemoteEndpointMapResult,
} from './remoteEndpointMapLoader.js';
export { fetchRemoteEndpointMap } from './remoteEndpointMapLoader.js';
export type {
  ProbeResponse,
  TriggerHandlers,
  StorageAdapter,
  EndpointMapServiceDeps,
  ApplyRemoteMapOptions,
  RefreshRemoteMapOptions,
  RemoteMapMetadata,
} from './EndpointMapService.js';
export { EndpointMapService } from './EndpointMapService.js';
export type { EndpointMapFetchInput } from './endpointMapFetch.js';
export {
  getInputUrl,
  shouldUseEndpointMap,
  fetchWithEndpointMap,
} from './endpointMapFetch.js';
