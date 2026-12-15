import { bytesToHex } from '@noble/hashes/utils';
import { createBase58check } from '@scure/base';
import { sha256 } from 'ethereum-cryptography/sha256';

import { deleteFromTrie, insertToTrie, deepCopyPathTrie } from './PathTrie.js';
import type { Hotlist, PhishingListState } from './PhishingController.js';
import { ListKeys, phishingListKeyNameMap } from './PhishingController.js';
import type {
  PhishingDetectorList,
  PhishingDetectorConfiguration,
} from './PhishingDetector.js';
import {
  ADDRESS_SCAN_SUPPORTED_CHAINS,
  APPROVAL_SUPPORTED_CHAINS,
  DEFAULT_CHAIN_ID_TO_NAME,
  TOKEN_SCAN_SUPPORTED_CHAINS,
} from './types.js';
import type {
  AddressScanSupportedChain,
  ApprovalSupportedChain,
  TokenScanCacheData,
  TokenScanResult,
  TokenScanSupportedChain,
} from './types.js';

const DEFAULT_TOLERANCE = 3;

const TRON_ADDRESS_PAYLOAD_LENGTH = 21;
const TRON_MAINNET_PREFIX = 0x41;
const base58Check = createBase58check(sha256);

/**
 * CAIP-19 asset namespaces for non-EVM fungible tokens that can be scanned via
 * `PhishingController:bulkScanTokens`.
 */
export const SCANNABLE_NON_EVM_ASSET_NAMESPACES = [
  'token',
  'trc20',
  'asset',
] as const;

export type ScannableNonEvmAssetNamespace =
  (typeof SCANNABLE_NON_EVM_ASSET_NAMESPACES)[number];

/**
 * Determines whether a CAIP-19 asset namespace represents a scannable non-EVM
 * fungible token (Solana `token`, Tron `trc20`, Stellar `asset`).
 *
 * @param assetNamespace - The CAIP-19 asset namespace.
 * @returns `true` if the namespace is supported for non-EVM token scanning.
 */
export const isScannableNonEvmAssetNamespace = (
  assetNamespace: string,
): assetNamespace is ScannableNonEvmAssetNamespace =>
  (SCANNABLE_NON_EVM_ASSET_NAMESPACES as readonly string[]).includes(
    assetNamespace,
  );

/**
 * Converts a Tron base58check address (e.g. `TR7NHqje...`) to its 20-byte
 * `0x`-prefixed lowercase hex form (e.g. `0xa614f803...`). The Security Alerts
 * bulk token scan returns results keyed by this hex form, so this is used to
 * find a base58 token's result in the response. The request itself still uses
 * base58.
 *
 * @param address - The Tron base58check address to decode.
 * @returns The `0x`-prefixed lowercase hex address, or `null` if invalid.
 */
export const tronBase58ToHex = (address: string): string | null => {
  if (!address.startsWith('T')) {
    return null;
  }

  try {
    const payload = base58Check.decode(address);
    if (
      payload.length !== TRON_ADDRESS_PAYLOAD_LENGTH ||
      payload[0] !== TRON_MAINNET_PREFIX
    ) {
      return null;
    }

    return `0x${bytesToHex(payload.slice(1))}`;
  } catch {
    return null;
  }
};

/**
 * Fetches current epoch time in seconds.
 *
 * @returns the Date.now() time in seconds instead of miliseconds. backend files rely on timestamps in seconds since epoch.
 */
export const fetchTimeNow = (): number => Math.round(Date.now() / 1000);

/**
 * Rounds a Unix timestamp down to the nearest minute.
 *
 * @param unixTimestamp - The Unix timestamp to be rounded.
 * @returns The rounded Unix timestamp.
 */
export function roundToNearestMinute(unixTimestamp: number): number {
  return Math.floor(unixTimestamp / 60) * 60;
}

/**
 * Split a string into two pieces, using the first period as the delimiter.
 *
 * @param stringToSplit - The string to split.
 * @returns An array of length two containing the beginning and end of the string.
 */
const splitStringByPeriod = <Start extends string, End extends string>(
  stringToSplit: `${Start}.${End}`,
): [Start, End] => {
  const periodIndex = stringToSplit.indexOf('.');
  return [
    stringToSplit.slice(0, periodIndex) as Start,
    stringToSplit.slice(periodIndex + 1) as End,
  ];
};

export const getHostnameAndPathComponents = (
  url: string,
): { hostname: string; pathComponents: string[] } => {
  const urlWithProtocol = url.startsWith('http') ? url : `https://${url}`;
  try {
    const { hostname, pathname } = new URL(urlWithProtocol);
    return {
      hostname: hostname.toLowerCase(),
      pathComponents: pathname
        .split('/')
        .filter(Boolean)
        .map((component) => decodeURIComponent(component)),
    };
  } catch {
    return {
      hostname: '',
      pathComponents: [],
    };
  }
};

/**
 * Determines which diffs are applicable to the listState, then applies those diffs.
 *
 * @param listState - the stalelist or the existing liststate that diffs will be applied to.
 * @param hotlistDiffs - the diffs to apply to the listState if valid.
 * @param listKey - the key associated with the input/output phishing list state.
 * @param recentlyAddedC2Domains - list of hashed C2 domains to add to the local c2 domain blocklist
 * @param recentlyRemovedC2Domains - list of hashed C2 domains to remove from the local c2 domain blocklist
 * @returns the new list state
 */
export const applyDiffs = (
  listState: PhishingListState,
  hotlistDiffs: Hotlist,
  listKey: ListKeys,
  recentlyAddedC2Domains: string[] = [],
  recentlyRemovedC2Domains: string[] = [],
): PhishingListState => {
  // filter to remove diffs that were added before the lastUpdate time.
  // filter to remove diffs that aren't applicable to the specified list (by listKey).
  const diffsToApply = hotlistDiffs.filter(
    ({ timestamp, targetList }) =>
      timestamp > listState.lastUpdated &&
      splitStringByPeriod(targetList)[0] === listKey,
  );

  // the reason behind using latestDiffTimestamp as the lastUpdated time
  // is so that we can benefit server-side from memoization due to end client's
  // `GET /v1/diffSince/:timestamp` requests lining up with
  // our periodic updates (which create diffs at specific timestamps).
  let latestDiffTimestamp = listState.lastUpdated;

  const listSets = {
    allowlist: new Set(listState.allowlist),
    blocklist: new Set(listState.blocklist),
    fuzzylist: new Set(listState.fuzzylist),
    c2DomainBlocklist: new Set(listState.c2DomainBlocklist),
  };

  // deep copy of blocklistPaths to avoid mutating the original
  const newBlocklistPaths = deepCopyPathTrie(listState.blocklistPaths);

  for (const { isRemoval, targetList, url, timestamp } of diffsToApply) {
    const targetListType = splitStringByPeriod(targetList)[1];
    if (timestamp > latestDiffTimestamp) {
      latestDiffTimestamp = timestamp;
    }

    if (isRemoval) {
      if (targetListType === 'blocklistPaths') {
        deleteFromTrie(url, newBlocklistPaths);
      } else {
        listSets[targetListType].delete(url);
      }
      continue;
    }

    if (targetListType === 'blocklistPaths') {
      insertToTrie(url, newBlocklistPaths);
    } else {
      listSets[targetListType].add(url);
    }
  }

  if (listKey === ListKeys.EthPhishingDetectConfig) {
    for (const hash of recentlyAddedC2Domains) {
      listSets.c2DomainBlocklist.add(hash);
    }
    for (const hash of recentlyRemovedC2Domains) {
      listSets.c2DomainBlocklist.delete(hash);
    }
  }

  return {
    c2DomainBlocklist: Array.from(listSets.c2DomainBlocklist),
    allowlist: Array.from(listSets.allowlist),
    blocklist: Array.from(listSets.blocklist),
    fuzzylist: Array.from(listSets.fuzzylist),
    blocklistPaths: newBlocklistPaths,
    version: listState.version,
    name: phishingListKeyNameMap[listKey],
    tolerance: listState.tolerance,
    lastUpdated: latestDiffTimestamp,
  };
};

/**
 * Validates the configuration object for the phishing detector.
 *
 * @param config - the configuration object to validate.
 * @throws an error if the configuration is invalid.
 */
export function validateConfig(
  config: unknown,
): asserts config is PhishingListState {
  if (config === null || typeof config !== 'object') {
    throw new Error('Invalid config');
  }

  if ('tolerance' in config && !('fuzzylist' in config)) {
    throw new Error('Fuzzylist tolerance provided without fuzzylist');
  }

  if (
    'name' in config &&
    (typeof config.name !== 'string' || config.name === '')
  ) {
    throw new Error("Invalid config parameter: 'name'");
  }

  if (
    'version' in config &&
    (!['number', 'string'].includes(typeof config.version) ||
      config.version === '')
  ) {
    throw new Error("Invalid config parameter: 'version'");
  }
}

/**
 * Converts a domain string to a list of domain parts.
 *
 * @param domain - the domain string to convert.
 * @returns the list of domain parts.
 */
export const domainToParts = (domain: string) => {
  return domain.split('.').reverse();
};

/**
 * Converts a list of domain strings to a list of domain parts.
 *
 * @param list - the list of domain strings to convert.
 * @returns the list of domain parts.
 */
export const processDomainList = (list: string[]): string[][] => {
  return list.reduce<string[][]>((acc, domain) => {
    if (typeof domain !== 'string') {
      console.warn(`Invalid domain value in list: ${JSON.stringify(domain)}`);
      return acc;
    }
    acc.push(domainToParts(domain));
    return acc;
  }, []);
};

/**
 * Gets the default phishing detector configuration.
 *
 * @param override - the optional override for the configuration.
 * @param override.allowlist - the optional allowlist to override.
 * @param override.blocklist - the optional blocklist to override.
 * @param override.fuzzylist - the optional fuzzylist to override.
 * @param override.tolerance - the optional tolerance to override.
 * @param override.c2DomainBlocklist - the optional c2DomainBlocklist to override.
 * @returns the default phishing detector configuration.
 */
export const getDefaultPhishingDetectorConfig = ({
  allowlist = [],
  blocklist = [],
  c2DomainBlocklist = [],
  fuzzylist = [],
  tolerance = DEFAULT_TOLERANCE,
}: {
  allowlist?: string[];
  blocklist?: string[];
  c2DomainBlocklist?: string[];
  fuzzylist?: string[];
  tolerance?: number;
}): PhishingDetectorConfiguration => ({
  allowlist: processDomainList(allowlist),
  // We can assume that blocklist is already separated into hostname-only entries
  // and hostname+path entries so we do not need to separate it again.
  blocklist: processDomainList(blocklist),
  c2DomainBlocklist,
  fuzzylist: processDomainList(fuzzylist),
  tolerance,
});

/**
 * Processes the configurations for the phishing detector, filtering out any invalid configs.
 *
 * @param configs - The configurations to process.
 * @returns An array of processed and valid configurations.
 */
export const processConfigs = (
  configs: PhishingDetectorList[] = [],
): PhishingDetectorConfiguration[] => {
  return configs
    .filter((config) => {
      try {
        validateConfig(config);
        return true;
      } catch (error) {
        console.error(error);
        return false;
      }
    })
    .map((config) => ({
      ...config,
      ...getDefaultPhishingDetectorConfig(config),
    }));
};

/**
 * Converts a list of domain parts to a domain string.
 *
 * @param domainParts - the list of domain parts.
 * @returns the domain string.
 */
export const domainPartsToDomain = (domainParts: string[]) => {
  return domainParts.slice().reverse().join('.');
};

/**
 * Converts a list of domain parts to a fuzzy form.
 *
 * @param domainParts - the list of domain parts.
 * @returns the fuzzy form of the domain.
 */
export const domainPartsToFuzzyForm = (domainParts: string[]) => {
  return domainParts.slice(1).reverse().join('.');
};

/**
 * Matches the target parts, ignoring extra subdomains on source.
 *
 * @param source - the source domain parts.
 * @param list - the list of domain parts to match against.
 * @returns the parts for the first found matching entry.
 */
export const matchPartsAgainstList = (source: string[], list: string[][]) => {
  return list.find((target) => {
    // target domain has more parts than source, fail
    if (target.length > source.length) {
      return false;
    }
    // source matches target or (is deeper subdomain)
    return target.every((part, index) => source[index] === part);
  });
};

/**
 * Generate the SHA-256 hash of a hostname.
 *
 * @param hostname - The hostname to hash.
 * @returns The SHA-256 hash of the hostname.
 */
export const sha256Hash = (hostname: string): string => {
  const hashBuffer = sha256(new TextEncoder().encode(hostname.toLowerCase()));
  return bytesToHex(hashBuffer);
};

/**
 * Extracts the hostname from a URL.
 *
 * @param url - The URL to extract the hostname from.
 * @returns The hostname extracted from the URL, or null if the URL is invalid.
 */
export const getHostnameFromUrl = (url: string): string | null => {
  let hostname;
  try {
    hostname = new URL(url).hostname;
    // above will not throw if 'http://.' is passed. in fact, any string with a dot will pass.
    if (!hostname || hostname.split('.').join('') === '') {
      return null;
    }
  } catch {
    return null;
  }
  return hostname;
};

/**
 * getHostnameFromWebUrl returns the hostname from a web URL.
 * It returns the hostname and a boolean indicating if the hostname is valid.
 *
 * @param url - The web URL to extract the hostname from.
 * @returns A tuple containing the extracted hostname and a boolean indicating if the hostname is valid.
 * @example
 * getHostnameFromWebUrl('https://example.com') // Returns: ['example.com', true]
 * getHostnameFromWebUrl('example.com') // Returns: ['', false]
 * getHostnameFromWebUrl('https://') // Returns: ['', false]
 * getHostnameFromWebUrl('') // Returns: ['', false]
 */
export const getHostnameFromWebUrl = (url: string): [string, boolean] => {
  if (
    !url.toLowerCase().startsWith('http://') &&
    !url.toLowerCase().startsWith('https://')
  ) {
    return ['', false];
  }

  const hostname = getHostnameFromUrl(url);
  return [hostname || '', Boolean(hostname)];
};

/**
 * Hosts where PDS single-URL scans include the URL path (shared gateways / hosts where many sites
 * share one origin). For all other hosts, only the hostname is sent.
 */
export const PHISHING_DETECTION_PATH_BASED_ROOT_DOMAINS = [
  'ipfs.io',
  'dweb.link',
  'cf-ipfs.com',
  'cloudflare-ipfs.com',
  'irys.xyz',
  'sites.google.com',
] as const;

/**
 * @param hostname - Lowercase normalization is applied for matching registered roots and subdomains.
 * @returns Whether {@link getPhishingDetectionScanUrlParam} appends pathname for this hostname.
 */
export function isPhishingDetectionPathBasedHostname(
  hostname: string,
): boolean {
  const normalizedHost = hostname.toLowerCase();
  return PHISHING_DETECTION_PATH_BASED_ROOT_DOMAINS.some(
    (root) => normalizedHost === root || normalizedHost.endsWith(`.${root}`),
  );
}

/**
 * Builds the `url` query parameter for {@link PhishingController.scanUrl}. For hosts in
 * {@link PHISHING_DETECTION_PATH_BASED_ROOT_DOMAINS} (and their subdomains), the value is hostname
 * plus pathname, without protocol, query, or fragment. For all other hosts, only hostname is used.
 *
 * @param url - A web URL string (must use `http:` or `https:` — same rules as {@link getHostnameFromWebUrl}).
 * @returns A tuple of `[scanUrlParam, ok]` where `ok` is false when the URL is not a valid web URL.
 */
export const getPhishingDetectionScanUrlParam = (
  url: string,
): [scanUrlParam: string, ok: boolean] => {
  const [hostname, ok] = getHostnameFromWebUrl(url);
  if (!ok) {
    return ['', false];
  }

  if (!isPhishingDetectionPathBasedHostname(hostname)) {
    return [hostname, true];
  }

  // `getHostnameFromWebUrl` already required a successful `new URL(url)` parse.
  const { pathname } = new URL(url);
  const pathSuffix = pathname === '/' ? '' : pathname;
  const scanUrlParam = pathSuffix ? `${hostname}${pathSuffix}` : hostname;

  return [scanUrlParam, true];
};

export const getPathnameFromUrl = (url: string): string => {
  try {
    const { pathname } = new URL(url);
    return pathname;
  } catch {
    return '';
  }
};

/**
 * Generates all possible parent domains up to a specified limit.
 *
 * @param sourceParts - The list of domain parts in normal order (e.g., ['evil', 'domain', 'co', 'uk']).
 * @param limit - The maximum number of parent domains to generate (default is 5).
 * @returns An array of parent domains starting from the base TLD to the most specific subdomain.
 * @example
 * generateParentDomains(['evil', 'domain', 'co', 'uk'], 5)
 * // Returns: ['co.uk', 'domain.co.uk', 'evil.domain.co.uk']
 *
 * generateParentDomains(['uk'], 5)
 * // Returns: ['uk']
 *
 * generateParentDomains(['sub', 'example', 'com'], 5)
 * // Returns: ['example.com', 'sub.example.com']
 */
export const generateParentDomains = (
  sourceParts: string[],
  limit = 5,
): string[] => {
  const domains: string[] = [];

  if (sourceParts.length === 0) {
    return domains;
  }

  if (sourceParts.length === 1) {
    // Single-segment hostname (e.g., 'uk')
    domains.push(sourceParts[0].toLowerCase());
  } else {
    // Start with the base domain or TLD (last two labels, e.g., 'co.uk' or 'example.com')
    const baseDomain = sourceParts.slice(-2).join('.');
    domains.push(baseDomain.toLowerCase());

    // Iteratively add one subdomain level at a time, up to the specified limit
    for (
      let i = sourceParts.length - 3;
      i >= 0 && domains.length < limit;
      i--
    ) {
      const domain = sourceParts.slice(i).join('.');
      domains.push(domain.toLowerCase());
    }
  }

  return domains;
};

/**
 * Builds a cache key for a token scan result.
 *
 * @param chainId - The chain ID.
 * @param address - The token address.
 * @param caseSensitive - When `true`, the address is kept as-is (for chains
 * like Solana where addresses are case-sensitive). When `false` (default),
 * the address is lowercased (appropriate for EVM).
 * @returns The cache key.
 */
export const buildCacheKey = (
  chainId: string,
  address: string,
  caseSensitive = false,
) => {
  const normalizedAddress = caseSensitive ? address : address.toLowerCase();
  return `${chainId.toLowerCase()}:${normalizedAddress}`;
};

/**
 * Determines whether a chain name is supported for token approval scanning.
 *
 * @param chain - The chain name to check.
 * @returns `true` if the chain is supported, `false` otherwise.
 */
export const isApprovalSupportedChain = (
  chain: string,
): chain is ApprovalSupportedChain =>
  (APPROVAL_SUPPORTED_CHAINS as readonly string[]).includes(chain);

/**
 * Determines whether a chain name is supported for bulk token scanning.
 *
 * @param chain - The chain name to check.
 * @returns `true` if the chain is supported, `false` otherwise.
 */
export const isTokenScanSupportedChain = (
  chain: string,
): chain is TokenScanSupportedChain =>
  (TOKEN_SCAN_SUPPORTED_CHAINS as readonly string[]).includes(chain);

/**
 * Determines whether a chain name is supported for address scanning.
 *
 * @param chain - The chain name to check.
 * @returns `true` if the chain is supported, `false` otherwise.
 */
export const isAddressScanSupportedChain = (
  chain: string,
): chain is AddressScanSupportedChain =>
  (ADDRESS_SCAN_SUPPORTED_CHAINS as readonly string[]).includes(chain);

/**
 * Resolves the chain name from a chain ID.
 *
 * @param chainId - The chain ID.
 * @param mapping - The mapping of chain IDs to chain names.
 * @returns The chain name.
 */
export const resolveChainName = (
  chainId: string,
  mapping = DEFAULT_CHAIN_ID_TO_NAME,
): string | null => {
  return mapping[chainId.toLowerCase() as keyof typeof mapping] ?? null;
};

/**
 * Resolves a chain ID to a Blockaid address-scan chain name, or `null` if
 * `scanAddress` would not call the Security Alerts API for this chain.
 *
 * @param chainId - Hex chain ID for EVM chains (e.g. `'0x1'`) or a chain
 * name for non-EVM chains (e.g. `'solana'`).
 * @returns The address-scan chain name, or `null` if unsupported.
 */
export const getAddressScanSupportedChain = (
  chainId: string,
): AddressScanSupportedChain | null => {
  const chain = resolveChainName(chainId);
  if (!chain || !isAddressScanSupportedChain(chain)) {
    return null;
  }
  return chain;
};

/**
 * Determines whether `scanAddress` will call the Security Alerts API for
 * this chain, rather than immediately returning `ErrorResult`.
 *
 * Matches the gate inside `scanAddress`: the chain ID must resolve via
 * {@link resolveChainName}, and that name must be in
 * `ADDRESS_SCAN_SUPPORTED_CHAINS`.
 *
 * @param chainId - Hex chain ID for EVM chains (e.g. `'0x1'`) or a chain
 * name for non-EVM chains (e.g. `'solana'`).
 * @returns `true` if an address scan would hit the API.
 */
export const isAddressScanSupportedChainId = (chainId: string): boolean =>
  getAddressScanSupportedChain(chainId) !== null;

/**
 * Split tokens into cached results and tokens that need to be fetched.
 *
 * @param cache - Cache-like object with get method.
 * @param cache.get - Method to retrieve cached data by key.
 * @param chainId - The chain ID.
 * @param tokens - Array of token addresses.
 * @param caseSensitive - When `true`, token addresses are kept as-is (for
 * chains like Solana where addresses are case-sensitive). When `false`
 * (default), addresses are lowercased (appropriate for EVM).
 * @returns Object containing cached results and tokens to fetch.
 */
export const splitCacheHits = (
  cache: { get: (key: string) => TokenScanCacheData | undefined },
  chainId: string,
  tokens: string[],
  caseSensitive = false,
): {
  cachedResults: Record<string, TokenScanResult>;
  tokensToFetch: string[];
} => {
  const cachedResults: Record<string, TokenScanResult> = {};
  const tokensToFetch: string[] = [];

  for (const address of tokens) {
    const normalizedAddress = caseSensitive ? address : address.toLowerCase();
    const key = buildCacheKey(chainId, normalizedAddress, caseSensitive);
    const hit = cache.get(key);
    if (hit) {
      cachedResults[normalizedAddress] = {
        result_type: hit.result_type,
        chain: chainId,
        address: normalizedAddress,
      };
    } else {
      tokensToFetch.push(normalizedAddress);
    }
  }

  return { cachedResults, tokensToFetch };
};
