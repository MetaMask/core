import { CHAIN_IDS_WITH_NO_NATIVE_TOKEN } from '@metamask/controller-utils';
import type { CaipAssetType, Hex } from '@metamask/utils';

export enum Source {
  Custom = 'custom',
  Dapp = 'dapp',
  Detected = 'detected',
}

// TODO: delete this once we have the v4 endpoint for supported networks
export const SUPPORTED_NETWORKS_ACCOUNTS_API_V4 = [
  '0x1', // 1
  '0x89', // 137
  '0x38', // 56
  '0xe708', // 59144
  '0x2105', // 8453
  '0xa', // 10
  '0xa4b1', // 42161
  '0x82750', // 534352
  '0x531', // 1329
  '0x8f', // 143
  '0x3e7', // 999 HyperEVM
  '0x13b2', // 5042 Arc
  '0x1237', // 4663 Robinhood
];

/** Lowercase ERC-20 address for MetaMask USD (mUSD), same contract on listed chains. */
export const MUSD_ERC20_ADDRESS_LOWER =
  '0xaca92e438df0b2401ff60da7e4337b687a2435da';

/**
 * EVM chains where mUSD is always merged into the token-detection candidate list.
 * Metadata matches `GET /v3/assets` on `tokens.api.cx.metamask.io` (assetIds CAIP-19).
 */
export const MUSD_TOKEN_DETECTION_CHAIN_IDS = [
  '0x1', // Ethereum mainnet (eip155:1)
  '0xe708', // Linea (eip155:59144)
  '0x8f', // Monad mainnet (eip155:143)
] as const satisfies readonly Hex[];

/** Raw `aggregators` keys from the Tokens API (same shape as token list cache). */
export type MusdTokenDetectionMetadata = {
  name: string;
  symbol: string;
  decimals: number;
  aggregators: string[];
};

export const MUSD_TOKEN_METADATA_BY_CHAIN: Record<
  (typeof MUSD_TOKEN_DETECTION_CHAIN_IDS)[number],
  MusdTokenDetectionMetadata
> = {
  '0x1': {
    name: 'MetaMask USD',
    symbol: 'MUSD',
    decimals: 6,
    aggregators: ['metamask', 'liFi', 'socket', 'rubic', 'rango'],
  },
  '0xe708': {
    name: 'MetaMask USD',
    symbol: 'MUSD',
    decimals: 6,
    aggregators: ['metamask', 'liFi', 'socket', 'rubic', 'squid', 'rango'],
  },
  '0x8f': {
    name: 'MetaMask USD',
    symbol: 'mUSD',
    decimals: 6,
    aggregators: ['dynamic'],
  },
};

/**
 * Determines if native token fetching should be included for the given chain.
 * Returns false for chains that return arbitrary large numbers (e.g., Tempo networks).
 *
 * @param chainId - Chain ID in hex format (e.g., "0xa5bf") or CAIP-2 format (e.g., "eip155:42431").
 * @returns True if native token should be included, false if it should be skipped.
 */
export function shouldIncludeNativeToken(chainId: string): boolean {
  // Convert hex format to CAIP-2 for comparison
  if (chainId.startsWith('0x')) {
    try {
      const decimal = parseInt(chainId, 16);
      const caipChainId = `eip155:${decimal}`;
      if (
        CHAIN_IDS_WITH_NO_NATIVE_TOKEN.includes(
          caipChainId as (typeof CHAIN_IDS_WITH_NO_NATIVE_TOKEN)[number],
        )
      ) {
        return false;
      }
    } catch {
      // If conversion fails, assume it should be included
      return true;
    }
    return true;
  }

  // Check CAIP-2 format directly
  if (
    CHAIN_IDS_WITH_NO_NATIVE_TOKEN.includes(
      chainId as (typeof CHAIN_IDS_WITH_NO_NATIVE_TOKEN)[number],
    )
  ) {
    return false;
  }

  return true;
}

/**
 * Maps each SUPPORTED_CURRENCIES entry to its CAIP-19 (or CAIP-like) identifier.
 * For fiat, we mimic the old “swift:0/iso4217:XYZ” style.
 */
export const MAP_CAIP_CURRENCIES: {
  [key: string]: CaipAssetType;
} = {
  // ========================
  // Native crypto assets
  // ========================
  btc: 'bip122:000000000019d6689c085ae165831e93/slip44:0',
  eth: 'eip155:1/slip44:60',
  ltc: 'bip122:12a765e31ffd4059bada1e25190f6e98/slip44:2',

  // Bitcoin Cash
  bch: 'bip122:000000000000000000651ef99cb9fcbe/slip44:145',

  // Binance Coin
  bnb: 'cosmos:Binance-Chain-Tigris/slip44:714',

  // EOS mainnet (chainId = aca376f2...)
  eos: 'eos:aca376f2/slip44:194',

  // XRP mainnet
  xrp: 'xrpl:mainnet/slip44:144',

  // Stellar Lumens mainnet
  xlm: 'stellar:pubnet/slip44:148',

  // Chainlink (ERC20 on Ethereum mainnet)
  link: 'eip155:1/erc20:0x514910771af9Ca656af840dff83E8264EcF986CA',

  // Polkadot (chainId = 91b171bb158e2d3848fa23a9f1c25182)
  dot: 'polkadot:91b171bb158e2d3848fa23a9f1c25182/slip44:354',

  // Yearn.finance (ERC20 on Ethereum mainnet)
  yfi: 'eip155:1/erc20:0x0bc529c00C6401aEF6D220BE8C6Ea1667F6Ad93e',

  // ========================
  // Fiat currencies
  // ========================
  usd: 'swift:0/iso4217:USD',
  aed: 'swift:0/iso4217:AED',
  ars: 'swift:0/iso4217:ARS',
  aud: 'swift:0/iso4217:AUD',
  bdt: 'swift:0/iso4217:BDT',
  bhd: 'swift:0/iso4217:BHD',
  bmd: 'swift:0/iso4217:BMD',
  brl: 'swift:0/iso4217:BRL',
  cad: 'swift:0/iso4217:CAD',
  chf: 'swift:0/iso4217:CHF',
  clp: 'swift:0/iso4217:CLP',
  cny: 'swift:0/iso4217:CNY',
  czk: 'swift:0/iso4217:CZK',
  dkk: 'swift:0/iso4217:DKK',
  eur: 'swift:0/iso4217:EUR',
  gbp: 'swift:0/iso4217:GBP',
  hkd: 'swift:0/iso4217:HKD',
  huf: 'swift:0/iso4217:HUF',
  idr: 'swift:0/iso4217:IDR',
  ils: 'swift:0/iso4217:ILS',
  inr: 'swift:0/iso4217:INR',
  jpy: 'swift:0/iso4217:JPY',
  krw: 'swift:0/iso4217:KRW',
  kwd: 'swift:0/iso4217:KWD',
  lkr: 'swift:0/iso4217:LKR',
  mmk: 'swift:0/iso4217:MMK',
  mxn: 'swift:0/iso4217:MXN',
  myr: 'swift:0/iso4217:MYR',
  ngn: 'swift:0/iso4217:NGN',
  nok: 'swift:0/iso4217:NOK',
  nzd: 'swift:0/iso4217:NZD',
  php: 'swift:0/iso4217:PHP',
  pkr: 'swift:0/iso4217:PKR',
  pln: 'swift:0/iso4217:PLN',
  rub: 'swift:0/iso4217:RUB',
  sar: 'swift:0/iso4217:SAR',
  sek: 'swift:0/iso4217:SEK',
  sgd: 'swift:0/iso4217:SGD',
  thb: 'swift:0/iso4217:THB',
  try: 'swift:0/iso4217:TRY',
  twd: 'swift:0/iso4217:TWD',
  uah: 'swift:0/iso4217:UAH',
  vef: 'swift:0/iso4217:VEF',
  vnd: 'swift:0/iso4217:VND',
  zar: 'swift:0/iso4217:ZAR',
  xdr: 'swift:0/iso4217:XDR',
  xag: 'swift:0/iso4217:XAG',
  xau: 'swift:0/iso4217:XAU',
};
