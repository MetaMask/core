import {
  isCaipChainId,
  isStrictHexString,
  numberToHex,
  parseCaipChainId,
} from '@metamask/utils';
import type { CaipChainId, Hex } from '@metamask/utils';

import {
  formatDecimal,
  parseDecimal,
  setDecimalPlaces,
  shiftDecimal,
} from '../../../utils/decimal.js';
import type { ChainId } from '../types/index.js';

/**
 * Convert wei to a human-readable amount with decimals, trimming trailing
 * zeros: 1.5 ETH → "1.5", 1 ETH → "1", 100 wei at 0 decimals → "100".
 *
 * The result is exact up to `decimals` fraction digits, rounding half-up past
 * that. Invalid input returns "0".
 *
 * @param wei - Balance in wei as bigint or decimal string.
 * @param decimals - Token decimals (e.g. 18).
 * @returns Human-readable amount string (e.g. "1.5").
 */
export function weiToHumanReadable(
  wei: string | bigint,
  decimals: number,
): string {
  const weiStr = typeof wei === 'bigint' ? wei.toString() : wei;
  const parsed = parseDecimal(weiStr);
  const shifted = parsed && shiftDecimal(parsed, -decimals);
  if (!shifted) {
    return '0';
  }
  return formatDecimal(setDecimalPlaces(shifted, decimals, 'half-up'));
}

/**
 * Normalize chain ID to hex for contract lookup (e.g. eip155:1 -> 0x1).
 * Uses @metamask/utils for CAIP parsing.
 *
 * @param chainId - CAIP-2 or hex chain ID.
 * @returns Hex chain ID for contract map lookup.
 */
export function chainIdToHex(chainId: ChainId | CaipChainId): Hex {
  if (isStrictHexString(chainId)) {
    return chainId;
  }
  if (isCaipChainId(chainId)) {
    const { reference } = parseCaipChainId(chainId);
    return numberToHex(parseInt(reference, 10));
  }
  return chainId;
}
