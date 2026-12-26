import { BigNumber } from 'bignumber.js';

import type { DeepPartial } from '../src/types.js';
import type { QuoteResponseV1 } from '../src/validators/quote-response-v1.js';
import { getMockBridgeQuotesErc20Erc20V1 } from './mock-quotes-erc20-erc20.js';

// `sourceOtherCase`: the source asset with its address in another letter case;
// `none` (tx fee only) leaves the fee off the quote.
export type FeeAssetPlacement =
  | 'source'
  | 'sourceOtherCase'
  | 'destination'
  | 'third'
  | 'none';

export type SentAmountFeeCase = {
  name: string;
  quoteResponse: QuoteResponseV1;
  isIntent: boolean;
  placements: { metabridge: FeeAssetPlacement; txFee: FeeAssetPlacement };
  /**
   * The expected sent amount, in the source asset's atomic units
   */
  expectedAtomicAmount: BigNumber;
  srcDecimals: number;
};

const SRC_ADDRESS = '0xAb12Cd34Ef56Ab78Cd90Ef12Ab34Cd56Ef78Ab90';
const DEST_ADDRESS = '0x3C499c542cEf5E3811e1192cE70d8cC03d5c3359';
const THIRD_ADDRESS = '0x7F5c764cBc14f9669B88837ca1490cCa17c31607';

const COMMITTED_AMOUNT = 1000000007n;
const METABRIDGE_FEE_AMOUNT = 3000011n;
const TX_FEE_AMOUNT = 50021n;

type FeeAsset = {
  chainId: number;
  address: string;
  assetId: `eip155:${number}/erc20:${string}`;
  symbol: string;
  name: string;
  decimals: number;
};

const getAsset = (
  chainId: number,
  address: string,
  decimals: number,
  symbol: string,
): FeeAsset => ({
  chainId,
  address,
  assetId: `eip155:${chainId}/erc20:${address}` as const,
  symbol,
  name: symbol,
  decimals,
});

const getFeeAsset = (
  placement: Exclude<FeeAssetPlacement, 'none'>,
  srcDecimals: number,
): FeeAsset => {
  switch (placement) {
    case 'source':
      return getAsset(10, SRC_ADDRESS, srcDecimals, 'SRC');
    case 'sourceOtherCase':
      return getAsset(10, SRC_ADDRESS.toLowerCase(), srcDecimals, 'SRC');
    case 'destination':
      return getAsset(137, DEST_ADDRESS, 6, 'DEST');
    case 'third':
    default:
      return getAsset(10, THIRD_ADDRESS, 18, 'THIRD');
  }
};

const isChargedInSourceAsset = (placement: FeeAssetPlacement): boolean =>
  placement === 'source' || placement === 'sourceOtherCase';

const METABRIDGE_PLACEMENTS: Exclude<FeeAssetPlacement, 'none'>[] = [
  'source',
  'sourceOtherCase',
  'destination',
  'third',
];
const TX_FEE_PLACEMENTS: FeeAssetPlacement[] = [
  'none',
  ...METABRIDGE_PLACEMENTS,
];

// Each fee has a distinct amount, so a fee added twice, or added when it should
// not be, changes the expected sum.
const getAllSentAmountFeeCases = (): SentAmountFeeCase[] => {
  const cases: SentAmountFeeCase[] = [];

  for (const srcDecimals of [6, 18]) {
    for (const isIntent of [false, true]) {
      for (const metabridge of METABRIDGE_PLACEMENTS) {
        for (const txFee of TX_FEE_PLACEMENTS) {
          const feeData: DeepPartial<QuoteResponseV1['quote']['feeData']> = {
            metabridge: {
              amount: METABRIDGE_FEE_AMOUNT.toString(),
              asset: getFeeAsset(metabridge, srcDecimals),
            },
            ...(txFee !== 'none' && {
              txFee: {
                amount: TX_FEE_AMOUNT.toString(),
                asset: getFeeAsset(txFee, srcDecimals),
                maxFeePerGas: '1',
                maxPriorityFeePerGas: '1',
              },
            }),
          };

          const [quoteResponse] = getMockBridgeQuotesErc20Erc20V1({
            quote: {
              srcAsset: getAsset(10, SRC_ADDRESS, srcDecimals, 'SRC'),
              srcTokenAmount: COMMITTED_AMOUNT.toString(),
              destAsset: getAsset(137, DEST_ADDRESS, 6, 'DEST'),
              feeData,
              ...(isIntent && {
                intent: {
                  protocol: 'cowswap',
                  order: {
                    sellToken: SRC_ADDRESS,
                    buyToken: DEST_ADDRESS,
                    validTo: 1717027200,
                    appData: '{}',
                    appDataHash: '0x1234',
                    feeAmount: '1',
                    kind: 'sell' as const,
                    partiallyFillable: false,
                  },
                  typedData: {
                    types: {},
                    domain: {},
                    primaryType: 'Order',
                    message: {},
                  },
                },
              }),
            },
          });

          let expectedAtomicAmount = new BigNumber(COMMITTED_AMOUNT.toString());
          if (!isIntent && isChargedInSourceAsset(metabridge)) {
            expectedAtomicAmount = expectedAtomicAmount.plus(
              METABRIDGE_FEE_AMOUNT.toString(),
            );
          }
          if (!isIntent && isChargedInSourceAsset(txFee)) {
            expectedAtomicAmount = expectedAtomicAmount.plus(
              TX_FEE_AMOUNT.toString(),
            );
          }

          cases.push({
            name: `${isIntent ? 'intent' : 'conventional'} quote, ${srcDecimals} decimals, metabridge fee in ${metabridge}, tx fee in ${txFee}`,
            quoteResponse,
            isIntent,
            placements: { metabridge, txFee },
            expectedAtomicAmount,
            srcDecimals,
          });
        }
      }
    }
  }

  return cases;
};

/**
 * Groups the enumerated cases by the property they exercise.
 *
 * @returns The cases for each property
 */
export const getSentAmountFeeCases = (): {
  conventional: SentAmountFeeCase[];
  chargedInOtherAssets: SentAmountFeeCase[];
  chargedInDifferentLetterCase: SentAmountFeeCase[];
  intent: SentAmountFeeCase[];
} => {
  const cases = getAllSentAmountFeeCases();
  const conventional = cases.filter(({ isIntent }) => !isIntent);
  return {
    conventional,
    chargedInOtherAssets: conventional.filter(
      ({ placements }) =>
        ['destination', 'third'].includes(placements.metabridge) &&
        ['none', 'destination', 'third'].includes(placements.txFee),
    ),
    chargedInDifferentLetterCase: conventional.filter(
      ({ placements }) =>
        placements.metabridge === 'sourceOtherCase' ||
        placements.txFee === 'sourceOtherCase',
    ),
    intent: cases.filter(({ isIntent }) => isIntent),
  };
};
