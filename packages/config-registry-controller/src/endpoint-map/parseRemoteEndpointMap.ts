import type {
  HostRule,
  ParsedRemoteEndpointMap,
  RemoteEndpointMapData,
  RemoteHostMapping,
  RemoteSuffixRule,
} from './types.js';

const HOSTNAME_PATTERN =
  /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/u;

const SUFFIX_PATTERN =
  /^\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/u;

const PATH_PREFIX_PATTERN = /^\/[a-zA-Z0-9._~/-]*$/u;

/**
 * Checks whether a value is a plain non-null, non-array object.
 *
 * @param value - Candidate value.
 * @returns True when `value` is a plain object record.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Validates that a string is a lowercase RFC 1123 hostname (at least two labels,
 * no scheme, port, path, or userinfo).
 *
 * @param value - Candidate hostname.
 * @returns True when `value` is a valid lowercase hostname.
 */
export function isValidHostname(value: unknown): value is string {
  return typeof value === 'string' && HOSTNAME_PATTERN.test(value);
}

/**
 * Validates a leading-dot hostname suffix (e.g. `.api.cx.metamask.io`).
 *
 * @param value - Candidate suffix.
 * @returns True when `value` is a valid leading-dot hostname suffix.
 */
function isValidSuffix(value: unknown): value is string {
  return typeof value === 'string' && SUFFIX_PATTERN.test(value);
}

/**
 * Validates an optional `pathPrefix` (starts with `/`, no trailing `/` unless `/`).
 *
 * @param value - Candidate path prefix.
 * @returns True when `value` is a valid path prefix.
 */
function isValidPathPrefix(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    PATH_PREFIX_PATTERN.test(value) &&
    (value.length === 1 || !value.endsWith('/'))
  );
}

/**
 * Checks whether `hostname` (or a leading-dot suffix) is owned by one of the
 * allowed base domains (exact domain match or subdomain match).
 *
 * Fails closed when `allowedTargetDomains` is empty.
 *
 * @param hostnameOrSuffix - Target hostname (e.g. `portfolio-api.din.dev`) or
 *   leading-dot suffix (e.g. `.cx.din.dev`).
 * @param allowedTargetDomains - List of trusted base domains (e.g. `['din.dev']`).
 * @returns True if `hostnameOrSuffix` falls within `allowedTargetDomains`.
 */
export function isHostInAllowedDomains(
  hostnameOrSuffix: string,
  allowedTargetDomains: readonly string[],
): boolean {
  const normalizedTarget = hostnameOrSuffix
    .trim()
    .toLowerCase()
    .replace(/^\.+/u, '');
  if (!HOSTNAME_PATTERN.test(normalizedTarget)) {
    return false;
  }

  for (const rawDomain of allowedTargetDomains) {
    const domain = rawDomain.trim().toLowerCase().replace(/^\.+/u, '');
    if (!HOSTNAME_PATTERN.test(domain)) {
      continue;
    }
    if (
      normalizedTarget === domain ||
      normalizedTarget.endsWith(`.${domain}`)
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Extracts and validates the basic shape of a remote endpoint-map config payload.
 * Accepts either the Client Config API `{ data: ... }` envelope or an unwrapped
 * `RemoteEndpointMapData` object (such as a bundled JSON asset).
 *
 * @param payload - Raw JSON payload.
 * @returns Validated `RemoteEndpointMapData`, or `undefined` if malformed.
 */
export function extractRemoteEndpointMapData(
  payload: unknown,
): RemoteEndpointMapData | undefined {
  if (!isRecord(payload)) {
    return undefined;
  }

  const candidate = isRecord(payload.data) ? payload.data : payload;

  if (
    typeof candidate.schemaVersion !== 'string' ||
    typeof candidate.region !== 'string' ||
    candidate.region.length === 0 ||
    typeof candidate.enabled !== 'boolean' ||
    !isRecord(candidate.hosts)
  ) {
    return undefined;
  }

  if (
    candidate.version !== undefined &&
    typeof candidate.version !== 'string'
  ) {
    return undefined;
  }

  if (
    candidate.timestamp !== undefined &&
    typeof candidate.timestamp !== 'number'
  ) {
    return undefined;
  }

  if (candidate.probeUrl !== undefined) {
    if (
      typeof candidate.probeUrl !== 'string' ||
      !candidate.probeUrl.startsWith('https://')
    ) {
      return undefined;
    }
  }

  if (
    candidate.suffixRules !== undefined &&
    !Array.isArray(candidate.suffixRules)
  ) {
    return undefined;
  }

  const hosts: Record<string, RemoteHostMapping> = {};
  for (const [sourceHost, rawRule] of Object.entries(candidate.hosts)) {
    if (!isRecord(rawRule) || typeof rawRule.host !== 'string') {
      continue;
    }
    if (rawRule.enabled !== undefined && typeof rawRule.enabled !== 'boolean') {
      continue;
    }
    if (
      rawRule.pathPrefix !== undefined &&
      typeof rawRule.pathPrefix !== 'string'
    ) {
      continue;
    }
    hosts[sourceHost] = {
      host: rawRule.host,
      ...(rawRule.pathPrefix === undefined
        ? {}
        : { pathPrefix: rawRule.pathPrefix }),
      ...(rawRule.enabled === undefined ? {} : { enabled: rawRule.enabled }),
    };
  }

  const suffixRules: RemoteSuffixRule[] = [];
  if (Array.isArray(candidate.suffixRules)) {
    for (const rawSuffix of candidate.suffixRules) {
      if (
        !isRecord(rawSuffix) ||
        typeof rawSuffix.matchSuffix !== 'string' ||
        typeof rawSuffix.targetSuffix !== 'string'
      ) {
        continue;
      }
      if (
        rawSuffix.enabled !== undefined &&
        typeof rawSuffix.enabled !== 'boolean'
      ) {
        continue;
      }
      if (
        rawSuffix.pathPrefix !== undefined &&
        typeof rawSuffix.pathPrefix !== 'string'
      ) {
        continue;
      }
      suffixRules.push({
        matchSuffix: rawSuffix.matchSuffix,
        targetSuffix: rawSuffix.targetSuffix,
        ...(rawSuffix.pathPrefix === undefined
          ? {}
          : { pathPrefix: rawSuffix.pathPrefix }),
        ...(rawSuffix.enabled === undefined
          ? {}
          : { enabled: rawSuffix.enabled }),
      });
    }
  }

  return {
    schemaVersion: candidate.schemaVersion,
    ...(candidate.version === undefined ? {} : { version: candidate.version }),
    ...(candidate.timestamp === undefined
      ? {}
      : { timestamp: candidate.timestamp }),
    region: candidate.region,
    enabled: candidate.enabled,
    ...(candidate.probeUrl === undefined
      ? {}
      : { probeUrl: candidate.probeUrl }),
    hosts,
    ...(candidate.suffixRules === undefined ? {} : { suffixRules }),
  };
}

export type ParseRemoteEndpointMapOptions = {
  /**
   * Optional allowlist of trusted target domains (e.g. `['din.dev']`).
   * When specified, every target host / suffix MUST fall within this list.
   * When omitted, no domain allowlist filtering is applied.
   */
  allowedTargetDomains?: readonly string[];
  /** Optional expected region string (e.g. `'china'`). */
  expectedRegion?: string;
};

/**
 * Validates and compiles a remote or bundled endpoint-map payload into an
 * {@link EndpointMapDefinition}.
 *
 * - Exact host entries are placed before `suffixRules`.
 * - Entries with `enabled === false` are skipped.
 * - Invalid hostnames, self-mapping cycles, invalid path prefixes, and targets
 *   outside `allowedTargetDomains` are rejected and reported in `rejectedHosts`
 *   / `rejectedSuffixRules`.
 *
 * @param payload - Raw remote API response or bundled JSON payload.
 * @param options - Allowlist and region validation options.
 * @returns Compiled endpoint map and metadata, or `undefined` if payload is invalid.
 */
export function parseRemoteEndpointMap(
  payload: unknown,
  options: ParseRemoteEndpointMapOptions = {},
): ParsedRemoteEndpointMap | undefined {
  const data = extractRemoteEndpointMapData(payload);
  if (!data) {
    return undefined;
  }

  if (
    options.expectedRegion !== undefined &&
    data.region !== options.expectedRegion
  ) {
    return undefined;
  }

  const enforceAllowlist = options.allowedTargetDomains !== undefined;
  const allowedDomains = options.allowedTargetDomains ?? [];

  const exactRules: HostRule[] = [];
  const suffixRules: HostRule[] = [];
  const rejectedHosts: string[] = [];
  const rejectedSuffixRules: string[] = [];

  for (const [rawSource, rule] of Object.entries(data.hosts)) {
    if (rule.enabled === false) {
      continue;
    }

    const source = rawSource.toLowerCase();
    const target = rule.host.toLowerCase();

    if (
      !isValidHostname(source) ||
      !isValidHostname(target) ||
      source === target
    ) {
      rejectedHosts.push(rawSource);
      continue;
    }

    if (rule.pathPrefix !== undefined && !isValidPathPrefix(rule.pathPrefix)) {
      rejectedHosts.push(rawSource);
      continue;
    }

    if (enforceAllowlist && !isHostInAllowedDomains(target, allowedDomains)) {
      rejectedHosts.push(rawSource);
      continue;
    }

    exactRules.push({
      match: { exact: source },
      to: { host: target },
      ...(rule.pathPrefix === undefined ? {} : { pathPrefix: rule.pathPrefix }),
    });
  }

  for (const suffixRule of data.suffixRules ?? []) {
    if (suffixRule.enabled === false) {
      continue;
    }

    const matchSuffix = suffixRule.matchSuffix.toLowerCase();
    const targetSuffix = suffixRule.targetSuffix.toLowerCase();

    if (
      !isValidSuffix(matchSuffix) ||
      !isValidSuffix(targetSuffix) ||
      matchSuffix === targetSuffix
    ) {
      rejectedSuffixRules.push(suffixRule.matchSuffix);
      continue;
    }

    if (
      suffixRule.pathPrefix !== undefined &&
      !isValidPathPrefix(suffixRule.pathPrefix)
    ) {
      rejectedSuffixRules.push(suffixRule.matchSuffix);
      continue;
    }

    if (
      enforceAllowlist &&
      !isHostInAllowedDomains(targetSuffix, allowedDomains)
    ) {
      rejectedSuffixRules.push(suffixRule.matchSuffix);
      continue;
    }

    suffixRules.push({
      match: { suffix: matchSuffix },
      to: { suffix: targetSuffix },
      ...(suffixRule.pathPrefix === undefined
        ? {}
        : { pathPrefix: suffixRule.pathPrefix }),
    });
  }

  return {
    region: data.region,
    enabled: data.enabled,
    ...(data.probeUrl === undefined ? {} : { probeUrl: data.probeUrl }),
    ...(data.version === undefined ? {} : { version: data.version }),
    ...(data.timestamp === undefined ? {} : { timestamp: data.timestamp }),
    map: {
      id: 'china',
      rules: [...exactRules, ...suffixRules],
    },
    rejectedHosts,
    rejectedSuffixRules,
  };
}
