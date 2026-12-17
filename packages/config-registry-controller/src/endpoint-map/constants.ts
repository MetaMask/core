import type { EndpointMapDefinition } from './types.js';

/** Hosts whose DNS answers are inspected to detect forged results. */
export const DEFAULT_DNS_PROBE_HOSTNAMES: readonly string[] = [
  'client-config.api.cx.metamask.io',
  'accounts.api.cx.metamask.io',
];

/** Timeout for one DNS lookup. Must stay well below `DEFAULT_GATE_TIMEOUT_MS`. */
export const DEFAULT_DNS_LOOKUP_TIMEOUT_MS = 800;

/** Timeout for the confirmation request against one map. */
export const DEFAULT_PROBE_TIMEOUT_MS = 2500;

/** Longest a mapped request waits for a decision before using the current map. */
export const DEFAULT_GATE_TIMEOUT_MS = 1500;

/** Network changes closer together than this are coalesced into one decision. */
export const DEFAULT_DEBOUNCE_MS = 400;

/** A confirmed choice younger than this skips the HTTP probe when DNS is unchanged. */
export const DEFAULT_CHOICE_TTL_MS = 10 * 60 * 1000;

/** Request-failure trigger: failures needed inside the window to try the China map. */
export const DEFAULT_FAILURE_THRESHOLD = 2;

/** Sliding window in which failures are counted toward `DEFAULT_FAILURE_THRESHOLD`. */
export const DEFAULT_FAILURE_WINDOW_MS = 10 * 1000;

/** Minimum time between failure-triggered probes of the China map. */
export const DEFAULT_FAILURE_COOLDOWN_MS = 30 * 1000;

/** Minimum interval between background remote endpoint-map config refreshes. */
export const DEFAULT_REMOTE_REFRESH_MIN_INTERVAL_MS = 15 * 60 * 1000;

/** Timeout for a single remote endpoint-map config fetch. */
export const DEFAULT_REMOTE_FETCH_TIMEOUT_MS = 4000;

/** Default canonical probe URL used when none is configured. */
export const DEFAULT_PROBE_URL =
  'https://client-config.api.cx.metamask.io/v1/flags?client=mobile&distribution=main&environment=prod';

/** Default canonical Client Config API URL for the China endpoint map. */
export const DEFAULT_CHINA_ENDPOINT_MAP_URL =
  'https://client-config.api.cx.metamask.io/v1/config/endpoint-map/china';

/**
 * The default map is the identity: canonical hosts are used as they are.
 */
export const DEFAULT_ENDPOINT_MAP: EndpointMapDefinition = {
  id: 'default',
  rules: [],
};
