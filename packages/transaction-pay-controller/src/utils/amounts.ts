import { BigNumber } from 'bignumber.js';

import type { Amount, FiatValue } from '../types.js';

/**
 * Sum a list of amounts.
 *
 * @param amounts - List of amounts.
 * @returns Total amount.
 */
export function sumAmounts(amounts: Amount[]): Amount {
  return amounts.reduce(
    (total, amount) => ({
      fiat: new BigNumber(total.fiat).plus(amount.fiat).toString(10),
      human: new BigNumber(total.human).plus(amount.human).toString(10),
      raw: new BigNumber(total.raw).plus(amount.raw).toString(10),
      usd: new BigNumber(total.usd).plus(amount.usd).toString(10),
    }),
    {
      fiat: '0',
      human: '0',
      raw: '0',
      usd: '0',
    },
  );
}

/**
 * Converts USD value to fiat value.
 *
 * @param usdValue - USD value.
 * @param usdToFiatRate - USD to fiat rate.
 * @returns Fiat value.
 */
export function getFiatValueFromUsd(
  usdValue: BigNumber,
  usdToFiatRate: BigNumber,
): FiatValue {
  const fiatValue = usdValue.multipliedBy(usdToFiatRate);

  return {
    usd: usdValue.toString(10),
    fiat: fiatValue.toString(10),
  };
}

/**
 * Splits the origin network fee covered by a relayer out of a provider fee.
 *
 * Gasless flows have a relayer pay the origin gas and recover it through the
 * provider fee, so the covered gas is reported as the source network fee and
 * the provider fee is reduced by the same amount. The raw and human values are
 * zero as the gas is not paid separately from the source amount.
 *
 * @param request - Request parameters.
 * @param request.networkFeeUsd - Origin network fee covered by the relayer in USD.
 * @param request.providerFeeUsd - Provider fee in USD, including the network fee.
 * @param request.usdToFiatRate - USD to fiat rate.
 * @returns Provider fee and source network fee.
 */
export function getRelayerNetworkFee({
  networkFeeUsd,
  providerFeeUsd,
  usdToFiatRate,
}: {
  networkFeeUsd: BigNumber;
  providerFeeUsd: BigNumber;
  usdToFiatRate: BigNumber;
}): { provider: FiatValue; sourceNetwork: { estimate: Amount; max: Amount } } {
  const networkUsd = BigNumber.minimum(
    BigNumber.maximum(networkFeeUsd, 0),
    BigNumber.maximum(providerFeeUsd, 0),
  );

  const network: Amount = {
    ...getFiatValueFromUsd(networkUsd, usdToFiatRate),
    human: '0',
    raw: '0',
  };

  return {
    provider: getFiatValueFromUsd(
      providerFeeUsd.minus(networkUsd),
      usdToFiatRate,
    ),
    sourceNetwork: { estimate: network, max: network },
  };
}
