import type { DnsAnswers, DnsClassification } from './types.js';

/**
 * Cloudflare's published edge ranges (https://www.cloudflare.com/ips/).
 *
 * The list is a first-pass hint only: the classifier picks which map is tried
 * first, and the confirmation probe is the safety net. A stale list therefore
 * costs speed, never correctness. Re-check it against the published list when
 * the CX backend's CDN setup changes.
 */
export const CLOUDFLARE_RANGES: readonly string[] = [
  '173.245.48.0/20',
  '103.21.244.0/22',
  '103.22.200.0/22',
  '103.31.4.0/22',
  '141.101.64.0/18',
  '108.162.192.0/18',
  '190.93.240.0/20',
  '188.114.96.0/20',
  '197.234.240.0/22',
  '198.41.128.0/17',
  '162.158.0.0/15',
  '104.16.0.0/13',
  '104.24.0.0/14',
  '172.64.0.0/13',
  '131.0.72.0/22',
  '2400:cb00::/32',
  '2606:4700::/32',
  '2803:f800::/32',
  '2405:b500::/32',
  '2405:8100::/32',
  '2a06:98c0::/29',
  '2c0f:f248::/32',
];

/** Teredo prefix. Forged AAAA answers for blocked names come from this range. */
const TEREDO_RANGE = '2001::/32';

type ParsedIp = {
  version: 4 | 6;
  bytes: number[];
};

/**
 * Parses a dotted-quad IPv4 string into 4 octets.
 *
 * @param input - Raw IPv4 string.
 * @returns Array of 4 byte values, or `undefined` if invalid.
 */
function parseIpv4(input: string): number[] | undefined {
  const parts = input.split('.');
  if (parts.length !== 4) {
    return undefined;
  }
  const bytes: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/u.test(part)) {
      return undefined;
    }
    const value = Number(part);
    if (value > 255) {
      return undefined;
    }
    bytes.push(value);
  }
  return bytes;
}

/**
 * Parses an IPv6 string (including compressed `::`, zone ids, and embedded IPv4)
 * into 16 bytes.
 *
 * @param input - Raw IPv6 string.
 * @returns Array of 16 byte values, or `undefined` if invalid.
 */
function parseIpv6(input: string): number[] | undefined {
  // Strip a zone id such as `fe80::1%en0`.
  let address = input.split('%')[0];
  if (address.length === 0) {
    return undefined;
  }

  // Embedded IPv4 tail (`::ffff:1.2.3.4`) becomes two hextets.
  const lastColon = address.lastIndexOf(':');
  if (address.includes('.')) {
    const ipv4 = parseIpv4(address.slice(lastColon + 1));
    if (!ipv4) {
      return undefined;
    }
    // eslint-disable-next-line no-bitwise
    const high = ((ipv4[0] << 8) | ipv4[1]).toString(16);
    // eslint-disable-next-line no-bitwise
    const low = ((ipv4[2] << 8) | ipv4[3]).toString(16);
    address = `${address.slice(0, lastColon + 1)}${high}:${low}`;
  }

  const halves = address.split('::');
  if (halves.length > 2) {
    return undefined;
  }

  const parseGroups = (value: string): number[] | undefined => {
    if (value === '') {
      return [];
    }
    const groups: number[] = [];
    for (const group of value.split(':')) {
      if (!/^[0-9a-f]{1,4}$/iu.test(group)) {
        return undefined;
      }
      groups.push(parseInt(group, 16));
    }
    return groups;
  };

  const head = parseGroups(halves[0]);
  const tail = halves.length === 2 ? parseGroups(halves[1]) : [];
  if (!head || !tail) {
    return undefined;
  }

  let groups: number[];
  if (halves.length === 2) {
    const missing = 8 - head.length - tail.length;
    if (missing < 1) {
      return undefined;
    }
    groups = [...head, ...new Array<number>(missing).fill(0), ...tail];
  } else {
    groups = head;
  }
  if (groups.length !== 8) {
    return undefined;
  }

  // eslint-disable-next-line no-bitwise
  return groups.flatMap((group) => [group >> 8, group & 0xff]);
}

/**
 * Parses an IPv4 or IPv6 address string.
 *
 * @param input - Raw IP string.
 * @returns Parsed IP bytes and version, or `undefined`.
 */
function parseIp(input: string): ParsedIp | undefined {
  const trimmed = input.trim();
  if (trimmed.includes(':')) {
    const bytes = parseIpv6(trimmed);
    return bytes ? { version: 6, bytes } : undefined;
  }
  const bytes = parseIpv4(trimmed);
  return bytes ? { version: 4, bytes } : undefined;
}

/**
 * Unwraps IPv4-mapped IPv6 (`::ffff:a.b.c.d`) to its embedded IPv4 address.
 *
 * @param ip - Parsed IP address.
 * @returns Unwrapped IPv4 address if mapped, otherwise the original IP.
 */
function unmapIpv4(ip: ParsedIp): ParsedIp {
  if (
    ip.version === 6 &&
    ip.bytes.slice(0, 10).every((byte) => byte === 0) &&
    ip.bytes[10] === 0xff &&
    ip.bytes[11] === 0xff
  ) {
    return { version: 4, bytes: ip.bytes.slice(12) };
  }
  return ip;
}

/**
 * Checks whether `ip` belongs to the given CIDR block.
 *
 * @param ip - Parsed IP address.
 * @param cidr - CIDR block string (e.g. `104.16.0.0/13`).
 * @returns True when `ip` matches `cidr`.
 */
function matchesCidr(ip: ParsedIp, cidr: string): boolean {
  const slashIndex = cidr.indexOf('/');
  const network = cidr.slice(0, slashIndex);
  const parsedNetwork = parseIp(network);
  if (!parsedNetwork || parsedNetwork.version !== ip.version) {
    return false;
  }
  const prefix = Number(cidr.slice(slashIndex + 1));
  const fullBytes = Math.floor(prefix / 8);
  for (let index = 0; index < fullBytes; index += 1) {
    if (ip.bytes[index] !== parsedNetwork.bytes[index]) {
      return false;
    }
  }
  const remainingBits = prefix % 8;
  if (remainingBits === 0) {
    return true;
  }
  // eslint-disable-next-line no-bitwise
  const mask = (0xff << (8 - remainingBits)) & 0xff;
  // eslint-disable-next-line no-bitwise
  const maskedIp = ip.bytes[fullBytes] & mask;
  // eslint-disable-next-line no-bitwise
  const maskedNetwork = parsedNetwork.bytes[fullBytes] & mask;
  return maskedIp === maskedNetwork;
}

/**
 * Returns true when `address` falls inside Cloudflare's published edge ranges.
 *
 * @param address - IPv4 or IPv6 string.
 * @returns True if `address` is a Cloudflare edge IP.
 */
export function isCloudflareAddress(address: string): boolean {
  const parsed = parseIp(address);
  if (!parsed) {
    return false;
  }
  const ip = unmapIpv4(parsed);
  return CLOUDFLARE_RANGES.some((range) => matchesCidr(ip, range));
}

/**
 * Returns true when `address` is a Teredo IPv6 address (`2001::/32`).
 *
 * @param address - IP address string.
 * @returns True if `address` is inside `2001::/32`.
 */
export function isTeredoAddress(address: string): boolean {
  const parsed = parseIp(address);
  return parsed !== undefined && matchesCidr(parsed, TEREDO_RANGE);
}

/**
 * Classifies the DNS answers for one hostname.
 *
 * Anything that is not a parseable Cloudflare address counts as forged,
 * including unparseable strings, bogons, loopback, and unspecified addresses.
 *
 * @param answers - Raw A and AAAA records for one hostname.
 * @returns `'clean'`, `'forged'`, or `'inconclusive'`.
 */
export function classifyDnsAnswers(answers: DnsAnswers): DnsClassification {
  if (answers.a.length === 0 && answers.aaaa.length === 0) {
    return 'inconclusive';
  }
  if (answers.aaaa.some(isTeredoAddress)) {
    return 'forged';
  }
  const all = [...answers.a, ...answers.aaaa];
  return all.every(isCloudflareAddress) ? 'clean' : 'forged';
}

/**
 * Combines per-hostname classifications. Any forged answer wins. Otherwise
 * one clean name is enough (the other lookup may just have failed). With no
 * usable answers at all the result is inconclusive.
 *
 * @param classifications - Per-hostname DNS classifications.
 * @returns Combined classification.
 */
export function combineClassifications(
  classifications: readonly DnsClassification[],
): DnsClassification {
  if (classifications.includes('forged')) {
    return 'forged';
  }
  if (classifications.includes('clean')) {
    return 'clean';
  }
  return 'inconclusive';
}
