import { BigNumber } from 'bignumber.js';
import { describe, expect, it } from 'vitest';

import {
  getFiatValueFromUsd,
  getRelayerNetworkFee,
  sumAmounts,
} from './amounts.js';

describe('Amounts utils', () => {
  describe('sumAmounts', () => {
    it('returns zeroes when no amounts are provided', () => {
      expect(sumAmounts([])).toStrictEqual({
        fiat: '0',
        human: '0',
        raw: '0',
        usd: '0',
      });
    });

    it('sums all amount properties', () => {
      expect(
        sumAmounts([
          {
            fiat: '1.1',
            human: '2.2',
            raw: '3',
            usd: '4.4',
          },
          {
            fiat: '5.5',
            human: '6.6',
            raw: '7',
            usd: '8.8',
          },
        ]),
      ).toStrictEqual({
        fiat: '6.6',
        human: '8.8',
        raw: '10',
        usd: '13.2',
      });
    });
  });

  describe('getFiatValueFromUsd', () => {
    it('converts usd value to fiat using the provided rate', () => {
      expect(
        getFiatValueFromUsd(new BigNumber('2.5'), new BigNumber('1.2')),
      ).toStrictEqual({
        fiat: '3',
        usd: '2.5',
      });
    });
  });

  describe('getRelayerNetworkFee', () => {
    it('moves network fee out of provider fee', () => {
      const network = { fiat: '0.2', human: '0', raw: '0', usd: '0.1' };

      expect(
        getRelayerNetworkFee({
          networkFeeUsd: new BigNumber('0.1'),
          providerFeeUsd: new BigNumber('0.5'),
          usdToFiatRate: new BigNumber(2),
        }),
      ).toStrictEqual({
        provider: { fiat: '0.8', usd: '0.4' },
        sourceNetwork: { estimate: network, max: network },
      });
    });

    it('caps network fee at provider fee', () => {
      const result = getRelayerNetworkFee({
        networkFeeUsd: new BigNumber('1'),
        providerFeeUsd: new BigNumber('0.5'),
        usdToFiatRate: new BigNumber(1),
      });

      expect(result.provider).toStrictEqual({ fiat: '0', usd: '0' });
      expect(result.sourceNetwork.estimate.usd).toBe('0.5');
    });

    it('ignores negative network fee', () => {
      const result = getRelayerNetworkFee({
        networkFeeUsd: new BigNumber('-1'),
        providerFeeUsd: new BigNumber('0.5'),
        usdToFiatRate: new BigNumber(1),
      });

      expect(result.provider).toStrictEqual({ fiat: '0.5', usd: '0.5' });
      expect(result.sourceNetwork.estimate.usd).toBe('0');
    });
  });
});
