import type { TransactionMeta } from '@metamask/transaction-controller';
import type { CaipAccountId, CaipAssetType, Hex } from '@metamask/utils';
import { BigNumber } from 'bignumber.js';

import {
  ARBITRUM_USDC_ADDRESS,
  CHAIN_ID_ARBITRUM,
  CHAIN_ID_HYPERCORE,
  HYPERCORE_USDC_DECIMALS,
  USDC_DECIMALS,
} from '../constants.js';
import { getCaipAccountId } from './account.js';
import { extractErc20TransferRecipient } from './polymarket/calldata.js';
import { buildCaipAssetType } from './token.js';

const HYPERLIQUID_BRIDGE_ADDRESS_LOWER =
  '0x2df1c51e09aecf9cacb7bc98cb1742757f163df7';

type PerpsTransaction = Pick<
  TransactionMeta,
  'txParams' | 'nestedTransactions'
>;

/**
 * Detect whether a transaction is a Hyperliquid perps deposit by inspecting
 * the parent transaction (and any nested transactions) for a call to the
 * Hyperliquid bridge or an ERC-20 transfer to it.
 *
 * Transaction type is intentionally NOT consulted so that any caller
 * funnelling a bridge deposit through Pay is supported.
 *
 * @param transaction - Parent transaction whose calls are inspected.
 * @returns Whether the transaction deposits into the Hyperliquid bridge.
 */
export function isPerpsDepositTransaction(
  transaction: PerpsTransaction | undefined,
): boolean {
  if (!transaction) {
    return false;
  }

  const calls = [
    transaction.txParams,
    ...(transaction.nestedTransactions ?? []),
  ];

  return calls.some(
    (call) =>
      isBridgeAddress(call?.to) ||
      isBridgeAddress(getTransferRecipient(call?.data)),
  );
}

/**
 * Detect whether a quote is a Hyperliquid perps deposit, meaning the parent
 * transaction deposits into the Hyperliquid bridge and the quote targets the
 * Arbitrum USDC it requires.
 *
 * @param request - Quote target.
 * @param request.isPostQuote - Whether this is a post-quote flow.
 * @param request.targetChainId - Chain ID of the target token.
 * @param request.targetTokenAddress - Address of the target token.
 * @param transaction - Parent transaction whose calls are inspected.
 * @returns Whether the quote matches a Hyperliquid perps deposit.
 */
export function isPerpsDepositRequest(
  {
    isPostQuote,
    targetChainId,
    targetTokenAddress,
  }: {
    isPostQuote?: boolean;
    targetChainId: Hex;
    targetTokenAddress: Hex;
  },
  transaction: PerpsTransaction | undefined,
): boolean {
  return (
    isPostQuote !== true &&
    targetChainId === CHAIN_ID_ARBITRUM &&
    targetTokenAddress.toLowerCase() === ARBITRUM_USDC_ADDRESS.toLowerCase() &&
    isPerpsDepositTransaction(transaction)
  );
}

/**
 * Get the target of a quote, rewritten as a HyperCore direct deposit for a
 * Hyperliquid perps deposit.
 *
 * Transaction pay starts from the parent on-chain asset (Arbitrum USDC,
 * 6 decimals), so the target amount is shifted to the decimals the strategy's
 * quote API uses for the HyperCore token. This defaults to the 8 decimals of
 * HyperCore USDC, but providers may represent it differently (e.g. Across
 * quotes USDC-PERPS in 6 decimals).
 *
 * @param options - Options bag.
 * @param options.hypercoreUsdcAddress - Strategy-specific HyperCore USDC
 * address to set as the target token.
 * @param options.isPostQuote - Whether this is a post-quote flow.
 * @param options.targetAmountMinimum - Minimum amount of the target token.
 * @param options.targetChainId - Chain ID of the target token.
 * @param options.targetDecimals - Decimals of the HyperCore token in the
 * strategy's quote API.
 * @param options.targetTokenAddress - Address of the target token.
 * @param options.transaction - Parent transaction whose calls are inspected.
 * @returns The HyperCore target, or the original target if not a perps
 * deposit.
 */
export function getPerpsDepositTarget({
  hypercoreUsdcAddress,
  isPostQuote,
  targetAmountMinimum,
  targetChainId,
  targetDecimals = HYPERCORE_USDC_DECIMALS,
  targetTokenAddress,
  transaction,
}: {
  hypercoreUsdcAddress: Hex;
  isPostQuote?: boolean;
  targetAmountMinimum: string;
  targetChainId: Hex;
  targetDecimals?: number;
  targetTokenAddress: Hex;
  transaction: PerpsTransaction | undefined;
}): {
  targetAmountMinimum: string;
  targetChainId: Hex;
  targetTokenAddress: Hex;
} {
  if (
    !isPerpsDepositRequest(
      { isPostQuote, targetChainId, targetTokenAddress },
      transaction,
    )
  ) {
    return { targetAmountMinimum, targetChainId, targetTokenAddress };
  }

  return {
    targetAmountMinimum: new BigNumber(targetAmountMinimum)
      .shiftedBy(targetDecimals - USDC_DECIMALS)
      .toFixed(0),
    targetChainId: CHAIN_ID_HYPERCORE,
    targetTokenAddress: hypercoreUsdcAddress,
  };
}

/**
 * Get the source of a quote, rewritten as HyperCore USDC rather than Arbitrum
 * USDC for a Hyperliquid perps withdraw.
 *
 * The source amount is provided in 6 decimals and shifted to the 8 decimals
 * HyperCore expects.
 *
 * @param options - Options bag.
 * @param options.from - Account sending the quote.
 * @param options.hypercoreUsdcAddress - Strategy-specific HyperCore USDC
 * address to set as the source token.
 * @param options.isHyperliquidSource - Whether the source is HyperCore.
 * @param options.sourceAccountId - CAIP-10 account holding the source asset.
 * @param options.sourceAmountRaw - Raw amount of the source token.
 * @param options.sourceAssetId - CAIP-19 asset type of the source asset.
 * @returns The HyperCore source, or the original source if not a perps
 * withdraw.
 */
export function getPerpsWithdrawSource({
  from,
  hypercoreUsdcAddress,
  isHyperliquidSource,
  sourceAccountId,
  sourceAmountRaw,
  sourceAssetId,
}: {
  from: Hex;
  hypercoreUsdcAddress: Hex;
  isHyperliquidSource?: boolean;
  sourceAccountId: CaipAccountId;
  sourceAmountRaw: string;
  sourceAssetId: CaipAssetType;
}): {
  sourceAccountId: CaipAccountId;
  sourceAmountRaw: string;
  sourceAssetId: CaipAssetType;
} {
  if (!isHyperliquidSource) {
    return { sourceAccountId, sourceAmountRaw, sourceAssetId };
  }

  const hypercoreAssetId = buildCaipAssetType(
    CHAIN_ID_HYPERCORE,
    hypercoreUsdcAddress,
  );

  return {
    sourceAccountId: getCaipAccountId(hypercoreAssetId, from),
    sourceAmountRaw: sourceAmountRaw
      ? toHypercoreAmount(sourceAmountRaw)
      : sourceAmountRaw,
    sourceAssetId: hypercoreAssetId,
  };
}

function getTransferRecipient(data: string | undefined): Hex | undefined {
  if (!data) {
    return undefined;
  }

  try {
    return extractErc20TransferRecipient(data as Hex);
  } catch {
    return undefined;
  }
}

function isBridgeAddress(address: string | undefined): boolean {
  return address?.toLowerCase() === HYPERLIQUID_BRIDGE_ADDRESS_LOWER;
}

function toHypercoreAmount(amount: string): string {
  return new BigNumber(amount)
    .shiftedBy(HYPERCORE_USDC_DECIMALS - USDC_DECIMALS)
    .toFixed(0);
}
