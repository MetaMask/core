import type { ControllerGetStateAction } from '@metamask/base-controller';
import type { Hex } from '@metamask/byte-utils';
import type {
  AssetConversion,
  FungibleAssetMarketData,
  HistoricalPriceIntervals,
} from '@metamask/snaps-sdk';
import type { CaipAssetType } from '@metamask/utils';

import type { TokenRwaData } from './token-service.js';

/**
 * State shapes of the asset controllers that used to live in this package
 * (`AccountTrackerController`, `CurrencyRateController`,
 * `MultichainAssetsRatesController`, `MultichainBalancesController`,
 * `TokenBalancesController`, `TokenListController`, `TokenRatesController`
 * and `TokensController`).
 *
 * Those controllers have been replaced by `AssetsController` from
 * `@metamask/assets-controller`, but clients still derive these shapes from
 * `AssetsController` state and feed them into the selectors and balance
 * utilities exported by this package.
 */

// === AccountTrackerController ===

/**
 * Account information object
 *
 * balance - Hex string of an account balance in wei
 *
 * stakedBalance - Hex string of an account staked balance in wei
 */
export type AccountInformation = {
  balance: string;
  stakedBalance?: string;
};

/**
 * accountsByChainId - Map of addresses to account information by chain
 */
export type AccountTrackerControllerState = {
  accountsByChainId: Record<string, { [address: string]: AccountInformation }>;
};

export type AccountTrackerControllerGetStateAction = ControllerGetStateAction<
  'AccountTrackerController',
  AccountTrackerControllerState
>;

// === CurrencyRateController ===

/**
 * currencyRates - Object keyed by native currency
 *
 * currencyRates.conversionDate - Timestamp of conversion rate expressed in ms since UNIX epoch
 *
 * currencyRates.conversionRate - Conversion rate from current base asset to the current currency
 *
 * currentCurrency - Currently-active ISO 4217 currency code
 *
 * usdConversionRate - Conversion rate from usd to the current currency
 */
export type CurrencyRateState = {
  currentCurrency: string;
  currencyRates: Record<
    string,
    {
      conversionDate: number | null;
      conversionRate: number | null;
      usdConversionRate: number | null;
    }
  >;
};

export type CurrencyRateControllerGetStateAction = ControllerGetStateAction<
  'CurrencyRateController',
  CurrencyRateState
>;

export type CurrencyRateControllerActions =
  CurrencyRateControllerGetStateAction;

// === MultichainAssetsRatesController ===

type HistoricalPrice = {
  intervals: HistoricalPriceIntervals;
  // The UNIX timestamp of when the historical price was last updated.
  updateTime: number;
  // The UNIX timestamp of when the historical price will expire.
  expirationTime?: number;
};

type UnifiedAssetConversion = AssetConversion & {
  marketData?: FungibleAssetMarketData;
};

export type MultichainAssetsRatesControllerState = {
  conversionRates: Record<CaipAssetType, UnifiedAssetConversion>;
  // Keyed by the currency the historical prices were fetched for.
  historicalPrices: Record<CaipAssetType, Record<string, HistoricalPrice>>;
};

// === MultichainBalancesController ===

export type MultichainBalancesControllerState = {
  balances: {
    [account: string]: {
      [asset: string]: {
        amount: string;
        unit: string;
      };
    };
  };
};

// === TokenBalancesController ===

// account → chain → token → balance
export type TokenBalances = Record<Hex, Record<Hex, Record<Hex, Hex>>>;

export type TokenBalancesControllerState = {
  tokenBalances: TokenBalances;
};

// === TokenListController ===

export type TokenListToken = {
  name: string;
  symbol: string;
  decimals: number;
  address: string;
  occurrences: number;
  aggregators: string[];
  iconUrl: string;
  rwaData?: TokenRwaData;
};

export type TokenListMap = Record<string, TokenListToken>;

export type DataCache = {
  timestamp: number;
  data: TokenListMap;
};

export type TokensChainsCache = {
  [chainId: Hex]: DataCache;
};

export type TokenListState = {
  tokensChainsCache: TokensChainsCache;
};

// === TokenRatesController ===

/**
 * Token representation
 *
 * @property address - Hex address of the token contract
 * @property decimals - Number of decimals the token uses
 * @property symbol - Symbol of the token
 * @property aggregators - An array containing the token's aggregators
 * @property image - Image of the token, url or bit32 image
 * @property hasBalanceError - 'true' if there is an error while updating the token balance
 * @property isERC721 - 'true' if the token is a ERC721 token
 * @property name - Name of the token
 */
export type Token = {
  address: string;
  decimals: number;
  symbol: string;
  aggregators?: string[];
  image?: string;
  hasBalanceError?: boolean;
  isERC721?: boolean;
  name?: string;
  rwaData?: TokenRwaData;
};

export type ContractExchangeRates = {
  [address: string]: number | undefined;
};

export type MarketDataDetails = {
  tokenAddress: `0x${string}`;
  currency: string;
  allTimeHigh: number;
  allTimeLow: number;
  circulatingSupply: number;
  dilutedMarketCap: number;
  high1d: number;
  low1d: number;
  marketCap: number;
  marketCapPercentChange1d: number;
  price: number;
  priceChange1d: number;
  pricePercentChange1d: number;
  pricePercentChange1h: number;
  pricePercentChange1y: number;
  pricePercentChange7d: number;
  pricePercentChange14d: number;
  pricePercentChange30d: number;
  pricePercentChange200d: number;
  totalVolume: number;
};

/**
 * Represents a mapping of token contract addresses to their market data.
 */
export type ContractMarketData = Record<Hex, MarketDataDetails>;

/**
 * marketData - Market data for tokens, keyed by chain ID and then token contract address.
 */
export type TokenRatesControllerState = {
  marketData: Record<Hex, Record<Hex, MarketDataDetails>>;
};

// === TokensController ===

/**
 * allTokens - Object containing tokens by network and account
 *
 * allIgnoredTokens - Object containing hidden/ignored tokens by network and account
 *
 * allDetectedTokens - Object containing tokens detected with non-zero balances
 */
export type TokensControllerState = {
  allTokens: { [chainId: Hex]: { [key: string]: Token[] } };
  allIgnoredTokens: { [chainId: Hex]: { [key: string]: string[] } };
  allDetectedTokens: { [chainId: Hex]: { [key: string]: Token[] } };
};
