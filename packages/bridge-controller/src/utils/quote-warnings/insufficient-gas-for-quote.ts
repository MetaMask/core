import type { CaipAssetType } from '@metamask/utils';

import type { DeepPartial } from '../../types.js';
import type { AmountsAndAsset } from '../../validators/amount-and-asset.js';
import type { QuoteResponse } from '../../validators/quote-response.js';
import { isNativeAddress } from '../bridge.js';
import { sumAmountsByAssetId } from '../number-formatters.js';
import { balanceGte } from './utils.js';

/**
 * Checks if the balance of the wallet is greater than or equal to the total fees
 *
 * @param options - The options for the function
 * @param options.balances - The normalized balances of the wallet, indexed by assetId
 * @param options.quote - The quote to validate
 * @param options.additionalFeeData - Additional fee data to include in the balance check. For example, delegation fees, client-calculated reserve amounts, etc
 * @param options.ignoreGasLessFlags - If true, perform balance check regardless of the gasless flags (i.e for metrics)
 * @returns true if the balance is greater than or equal to the total fees, false otherwise. Gasless quotes skip network/relayer/src/reserve but still include `additionalFeeData`
 */
export const hasSufficientGasForQuote = ({
  balances,
  quote,
  additionalFeeData,
  ignoreGasLessFlags = false,
}: {
  balances: Record<
    CaipAssetType,
    AmountsAndAsset['normalizedAmount'] | undefined
  >;
  quote: DeepPartial<QuoteResponse['quote']>;
  additionalFeeData?: AmountsAndAsset[];
  ignoreGasLessFlags?: boolean;
}): boolean => {
  const { feeData, src, gasIncluded, gasIncluded7702, gasSponsored } = quote;

  // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
  const isGasless = Boolean(gasIncluded || gasSponsored || gasIncluded7702);
  const skipQuoteFees = isGasless && !ignoreGasLessFlags;

  // If a minimum post-swap balance is required, include it in the validation
  const reserve = isNativeAddress(src?.asset?.assetId)
    ? undefined
    : feeData?.reserve;
  // Include src amount in balance check if src asset is native
  const srcAmount = isNativeAddress(src?.asset?.assetId) ? [src] : undefined;

  const totalFees = sumAmountsByAssetId(
    skipQuoteFees ? undefined : feeData?.network,
    skipQuoteFees ? undefined : feeData?.relayer,
    skipQuoteFees ? undefined : srcAmount,
    skipQuoteFees ? undefined : reserve,
    additionalFeeData,
  );

  // Compare total fees to the balance of the wallet
  return balanceGte(balances, totalFees);
};
