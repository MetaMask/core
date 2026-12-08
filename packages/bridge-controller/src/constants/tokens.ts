import {
  BtcScope,
  SolScope,
  TrxScope,
  XlmScope,
  XrpScope,
} from '@metamask/keyring-api';

import type { AllowedBridgeChainIds } from './bridge.js';
import { CHAIN_IDS } from './chains.js';

export type SwapsTokenObject = {
  /**
   * The symbol of token object
   */
  symbol: string;
  /**
   * The name for the network
   */
  name: string;
  /**
   * An address that the metaswap-api recognizes as the default token
   */
  address: string;
  /**
   * Number of digits after decimal point
   */
  decimals: number;
  /**
   * URL for token icon
   */
  iconUrl: string;
};

export const DEFAULT_TOKEN_ADDRESS =
  '0x0000000000000000000000000000000000000000';

const CURRENCY_SYMBOLS = {
  ARBITRUM: 'ETH',
  AVALANCHE: 'AVAX',
  BNB: 'BNB',
  BUSD: 'BUSD',
  CELO: 'CELO',
  DAI: 'DAI',
  GNOSIS: 'XDAI',
  ETH: 'ETH',
  FANTOM: 'FTM',
  HARMONY: 'ONE',
  PALM: 'PALM',
  MATIC: 'MATIC',
  POL: 'POL',
  TEST_ETH: 'TESTETH',
  USDC: 'USDC',
  USDT: 'USDT',
  WETH: 'WETH',
  OPTIMISM: 'ETH',
  CRONOS: 'CRO',
  GLIMMER: 'GLMR',
  MOONRIVER: 'MOVR',
  ONE: 'ONE',
  SOL: 'SOL',
  SEI: 'SEI',
  BTC: 'BTC',
  TRX: 'TRX',
  MON: 'MON',
  HYPE: 'HYPE',
  MEGAETH: 'ETH',
  XLM: 'XLM',
  XRP: 'XRP',
  ARC: 'USDC',
  ROBINHOOD: 'ETH',
} as const;

const ETH_SWAPS_TOKEN_OBJECT = {
  symbol: CURRENCY_SYMBOLS.ETH,
  name: 'Ether',
  address: DEFAULT_TOKEN_ADDRESS,
  decimals: 18,
  iconUrl: '',
};

const BNB_SWAPS_TOKEN_OBJECT = {
  symbol: CURRENCY_SYMBOLS.BNB,
  name: 'Binance Coin',
  address: DEFAULT_TOKEN_ADDRESS,
  decimals: 18,
  iconUrl: '',
} as const;

const MATIC_SWAPS_TOKEN_OBJECT = {
  symbol: CURRENCY_SYMBOLS.POL,
  name: 'Polygon',
  address: DEFAULT_TOKEN_ADDRESS,
  decimals: 18,
  iconUrl: '',
} as const;

const AVAX_SWAPS_TOKEN_OBJECT = {
  symbol: CURRENCY_SYMBOLS.AVALANCHE,
  name: 'Avalanche',
  address: DEFAULT_TOKEN_ADDRESS,
  decimals: 18,
  iconUrl: '',
} as const;

const TEST_ETH_SWAPS_TOKEN_OBJECT = {
  symbol: CURRENCY_SYMBOLS.TEST_ETH,
  name: 'Test Ether',
  address: DEFAULT_TOKEN_ADDRESS,
  decimals: 18,
  iconUrl: '',
} as const;

const GOERLI_SWAPS_TOKEN_OBJECT = {
  symbol: CURRENCY_SYMBOLS.ETH,
  name: 'Ether',
  address: DEFAULT_TOKEN_ADDRESS,
  decimals: 18,
  iconUrl: '',
} as const;

const SEPOLIA_SWAPS_TOKEN_OBJECT = {
  symbol: CURRENCY_SYMBOLS.ETH,
  name: 'Ether',
  address: DEFAULT_TOKEN_ADDRESS,
  decimals: 18,
  iconUrl: '',
} as const;

const ARBITRUM_SWAPS_TOKEN_OBJECT = {
  ...ETH_SWAPS_TOKEN_OBJECT,
} as const;

const OPTIMISM_SWAPS_TOKEN_OBJECT = {
  ...ETH_SWAPS_TOKEN_OBJECT,
} as const;

const ZKSYNC_ERA_SWAPS_TOKEN_OBJECT = {
  ...ETH_SWAPS_TOKEN_OBJECT,
} as const;

const LINEA_SWAPS_TOKEN_OBJECT = {
  ...ETH_SWAPS_TOKEN_OBJECT,
} as const;

const BASE_SWAPS_TOKEN_OBJECT = {
  ...ETH_SWAPS_TOKEN_OBJECT,
} as const;

const SOLANA_SWAPS_TOKEN_OBJECT = {
  symbol: CURRENCY_SYMBOLS.SOL,
  name: 'Solana',
  address: DEFAULT_TOKEN_ADDRESS,
  decimals: 9,
  iconUrl: '',
} as const;

const BTC_SWAPS_TOKEN_OBJECT = {
  symbol: CURRENCY_SYMBOLS.BTC,
  name: 'Bitcoin',
  address: DEFAULT_TOKEN_ADDRESS,
  decimals: 8,
  iconUrl: '',
} as const;

const SEI_SWAPS_TOKEN_OBJECT = {
  symbol: CURRENCY_SYMBOLS.SEI,
  name: 'Sei',
  address: DEFAULT_TOKEN_ADDRESS,
  decimals: 18,
  iconUrl: '',
} as const;

const TRX_SWAPS_TOKEN_OBJECT = {
  symbol: CURRENCY_SYMBOLS.TRX,
  name: 'Tron',
  address: DEFAULT_TOKEN_ADDRESS,
  decimals: 6,
  iconUrl: '',
} as const;

const XLM_SWAPS_TOKEN_OBJECT = {
  symbol: CURRENCY_SYMBOLS.XLM,
  name: 'Stellar Lumens',
  address: DEFAULT_TOKEN_ADDRESS,
  decimals: 7,
  iconUrl: '',
} as const;

const XRP_SWAPS_TOKEN_OBJECT = {
  symbol: CURRENCY_SYMBOLS.XRP,
  name: 'XRP',
  address: DEFAULT_TOKEN_ADDRESS,
  decimals: 6,
  iconUrl: '',
} as const;

const MONAD_SWAPS_TOKEN_OBJECT = {
  symbol: CURRENCY_SYMBOLS.MON,
  name: 'Mon',
  address: DEFAULT_TOKEN_ADDRESS,
  decimals: 18,
  iconUrl: '',
} as const;

const HYPEREVM_SWAPS_TOKEN_OBJECT = {
  symbol: CURRENCY_SYMBOLS.HYPE,
  name: 'Hyperliquid',
  address: DEFAULT_TOKEN_ADDRESS,
  decimals: 18,
  iconUrl: '',
} as const;

const MEGAETH_SWAPS_TOKEN_OBJECT = {
  ...ETH_SWAPS_TOKEN_OBJECT,
} as const;

const ROBINHOOD_SWAPS_TOKEN_OBJECT = {
  ...ETH_SWAPS_TOKEN_OBJECT,
} as const;

// Leaving for code consistency but we won't display it in the asset picker
const ARC_SWAPS_TOKEN_OBJECT = {
  symbol: 'USDC',
  name: 'USDC',
  address: DEFAULT_TOKEN_ADDRESS,
  decimals: 18,
  iconUrl: '',
} as const;

export const SWAPS_CHAINID_DEFAULT_TOKEN_MAP = {
  [CHAIN_IDS.MAINNET]: ETH_SWAPS_TOKEN_OBJECT,
  [CHAIN_IDS.LOCALHOST]: TEST_ETH_SWAPS_TOKEN_OBJECT,
  [CHAIN_IDS.BSC]: BNB_SWAPS_TOKEN_OBJECT,
  [CHAIN_IDS.POLYGON]: MATIC_SWAPS_TOKEN_OBJECT,
  [CHAIN_IDS.GOERLI]: GOERLI_SWAPS_TOKEN_OBJECT,
  [CHAIN_IDS.SEPOLIA]: SEPOLIA_SWAPS_TOKEN_OBJECT,
  [CHAIN_IDS.AVALANCHE]: AVAX_SWAPS_TOKEN_OBJECT,
  [CHAIN_IDS.OPTIMISM]: OPTIMISM_SWAPS_TOKEN_OBJECT,
  [CHAIN_IDS.ARBITRUM]: ARBITRUM_SWAPS_TOKEN_OBJECT,
  [CHAIN_IDS.ZKSYNC_ERA]: ZKSYNC_ERA_SWAPS_TOKEN_OBJECT,
  [CHAIN_IDS.LINEA_MAINNET]: LINEA_SWAPS_TOKEN_OBJECT,
  [CHAIN_IDS.BASE]: BASE_SWAPS_TOKEN_OBJECT,
  [CHAIN_IDS.SEI]: SEI_SWAPS_TOKEN_OBJECT,
  [CHAIN_IDS.MONAD]: MONAD_SWAPS_TOKEN_OBJECT,
  [CHAIN_IDS.HYPEREVM]: HYPEREVM_SWAPS_TOKEN_OBJECT,
  [CHAIN_IDS.MEGAETH]: MEGAETH_SWAPS_TOKEN_OBJECT,
  [CHAIN_IDS.ARC]: ARC_SWAPS_TOKEN_OBJECT,
  [CHAIN_IDS.ROBINHOOD]: ROBINHOOD_SWAPS_TOKEN_OBJECT,
  [SolScope.Mainnet]: SOLANA_SWAPS_TOKEN_OBJECT,
  [SolScope.Devnet]: SOLANA_SWAPS_TOKEN_OBJECT,
  [BtcScope.Mainnet]: BTC_SWAPS_TOKEN_OBJECT,
  [TrxScope.Mainnet]: TRX_SWAPS_TOKEN_OBJECT,
  [XlmScope.Pubnet]: XLM_SWAPS_TOKEN_OBJECT,
  [XrpScope.Mainnet]: XRP_SWAPS_TOKEN_OBJECT,
} as const;

export type SupportedSwapsNativeCurrencySymbols =
  (typeof SWAPS_CHAINID_DEFAULT_TOKEN_MAP)[
    | AllowedBridgeChainIds
    | typeof CHAIN_IDS.LOCALHOST]['symbol'];

/**
 * A map of native currency symbols to their SLIP-44 representation
 * From {@link https://github.com/satoshilabs/slips/blob/master/slip-0044.md}
 */
export const SYMBOL_TO_SLIP44_MAP: Record<
  SupportedSwapsNativeCurrencySymbols,
  `${string}:${string}`
> = {
  SOL: 'slip44:501',
  BTC: 'slip44:0',
  ETH: 'slip44:60',
  POL: 'slip44:966',
  BNB: 'slip44:714',
  AVAX: 'slip44:9005',
  TESTETH: 'slip44:60',
  SEI: 'slip44:19000118',
  TRX: 'slip44:195',
  XLM: 'slip44:148',
  XRP: 'slip44:144',
  MON: 'slip44:268435779',
  HYPE: 'slip44:2457',
  USDC: 'slip44:5042',
};
