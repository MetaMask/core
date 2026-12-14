import type { EndpointMapDefinition, HostRule } from './types.js';

// Dependency-free URL split. It runs on every request, so it avoids the URL
// polyfill and its import order. Userinfo (user:pass@host) is rejected so
// credentials can never be mistaken for the hostname.
const URL_PATTERN = /^([a-z][a-z0-9+.-]*:\/\/)([^/?#@]*)([/?#].*)?$/iu;

type ParsedUrl = {
  scheme: string;
  hostname: string;
  port: string;
  rest: string;
};

/**
 * Parses a URL string into scheme, lowercase hostname, optional `:port`, and rest.
 *
 * @param url - Raw URL string.
 * @returns Parsed URL parts, or `undefined` when unparseable or IPv6 literal.
 */
function parseUrl(url: string): ParsedUrl | undefined {
  const match = URL_PATTERN.exec(url);
  if (!match) {
    return undefined;
  }
  const scheme = match[1];
  const authority = match[2];
  const rest = match[3] ?? '';
  // IPv6 literals are never rewrite candidates.
  if (authority.startsWith('[')) {
    return undefined;
  }
  const portIndex = authority.lastIndexOf(':');
  const hostname = (
    portIndex === -1 ? authority : authority.slice(0, portIndex)
  ).toLowerCase();
  const port = portIndex === -1 ? '' : authority.slice(portIndex);
  if (!hostname) {
    return undefined;
  }
  return { scheme, hostname, port, rest };
}

/**
 * Finds the first matching rule for `hostname`, preferring exact rules over
 * suffix rules regardless of array order.
 *
 * @param hostname - Lowercase hostname.
 * @param rules - Candidate rewrite rules.
 * @returns Matching rule, or `undefined`.
 */
function findRule(
  hostname: string,
  rules: readonly HostRule[],
): HostRule | undefined {
  let suffixMatch: HostRule | undefined;
  for (const rule of rules) {
    if (rule.match.exact !== undefined) {
      if (hostname === rule.match.exact.toLowerCase()) {
        return rule;
      }
    } else if (suffixMatch === undefined) {
      const suffix = rule.match.suffix.toLowerCase();
      if (hostname.length > suffix.length && hostname.endsWith(suffix)) {
        suffixMatch = rule;
      }
    }
  }
  return suffixMatch;
}

/**
 * Applies a matched rule to a hostname and URL tail.
 *
 * @param hostname - Original lowercase hostname.
 * @param rule - Matched rewrite rule.
 * @param rest - Path/query/hash tail.
 * @returns Rewritten hostname and tail.
 */
function applyRule(
  hostname: string,
  rule: HostRule,
  rest: string,
): { hostname: string; rest: string } {
  let nextHostname: string;
  if (rule.to.host === undefined) {
    const matchedSuffix = rule.match.suffix as string;
    nextHostname =
      hostname.slice(0, hostname.length - matchedSuffix.length) +
      rule.to.suffix;
  } else {
    nextHostname = rule.to.host;
  }

  if (!rule.pathPrefix) {
    return { hostname: nextHostname, rest };
  }
  // `rest` starts with `/`, `?`, or `#` (or is empty).
  let prefix = rule.pathPrefix;
  while (prefix.endsWith('/')) {
    prefix = prefix.slice(0, -1);
  }
  if (rest === '' || rest.startsWith('?') || rest.startsWith('#')) {
    return { hostname: nextHostname, rest: `${prefix}/${rest}` };
  }
  return { hostname: nextHostname, rest: `${prefix}${rest}` };
}

/**
 * Returns true when `url` has a host that `map` would rewrite.
 *
 * @param url - Candidate URL.
 * @param map - Endpoint map definition.
 * @returns True when `url` matches a rule in `map`.
 */
export function isRewritableUrl(
  url: string,
  map: EndpointMapDefinition,
): boolean {
  const parsed = parseUrl(url);
  return (
    parsed !== undefined && findRule(parsed.hostname, map.rules) !== undefined
  );
}

/**
 * Rewrites the host (and optionally the path prefix) of `url` according to
 * `map`. URLs without a matching rule are returned unchanged.
 *
 * @param url - Input URL string.
 * @param map - Endpoint map definition.
 * @returns Rewritten URL string or original `url` if unmatched.
 */
export function rewriteUrl(url: string, map: EndpointMapDefinition): string {
  const parsed = parseUrl(url);
  if (!parsed) {
    return url;
  }
  const rule = findRule(parsed.hostname, map.rules);
  if (!rule) {
    return url;
  }
  const next = applyRule(parsed.hostname, rule, parsed.rest);
  return `${parsed.scheme}${next.hostname}${parsed.port}${next.rest}`;
}
