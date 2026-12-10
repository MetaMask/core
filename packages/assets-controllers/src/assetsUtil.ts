import type { BigNumber } from '@ethersproject/bignumber';
import {
  convertHexToDecimal,
  timeoutFetch,
  toChecksumHexAddress,
} from '@metamask/controller-utils';
import type { Hex } from '@metamask/utils';
import {
  base64ToBytes,
  bytesToString,
  hexToNumber,
  isObject,
  KnownCaipNamespace,
  remove0x,
  toCaipChainId,
} from '@metamask/utils';
import BN from 'bn.js';
import { CID } from 'multiformats/cid';

import type { Nft, NftMetadata } from './NftController.js';
import type { EvmAssetWithMarketData } from './token-prices-service/abstract-token-prices-service.js';
import { getNativeTokenAddress } from './token-prices-service/index.js';
import type { AbstractTokenPricesService } from './token-prices-service/index.js';
import type {
  ContractExchangeRates,
  ContractMarketData,
} from './TokenRatesController.js';

/**
 * The maximum number of token addresses that should be sent to the Price API in
 * a single request.
 */
export const TOKEN_PRICES_BATCH_SIZE = 30;

/**
 * Compares nft metadata entries to any nft entry.
 * We need this method when comparing a new fetched nft metadata, in case a entry changed to a defined value,
 * there's a need to update the nft in state.
 *
 * @param newNftMetadata - Nft metadata object.
 * @param nft - Nft object to compare with.
 * @returns Whether there are differences.
 */
export function compareNftMetadata(newNftMetadata: NftMetadata, nft: Nft) {
  const keys: (keyof NftMetadata)[] = [
    'image',
    'backgroundColor',
    'imagePreview',
    'imageThumbnail',
    'imageOriginal',
    'animation',
    'animationOriginal',
    'externalLink',
    'tokenURI',
    'chainId',
  ];
  const differentValues = keys.reduce((value, key) => {
    if (newNftMetadata[key] && newNftMetadata[key] !== nft[key]) {
      return value + 1;
    }
    return value;
  }, 0);
  return differentValues > 0;
}

/**
 * Checks whether the existing nft object has all the keys of the new incoming nft metadata object
 *
 * @param newNftMetadata - New nft metadata object
 * @param nft - Existing nft object to compare with
 * @returns Whether the existing nft object has all the new keys from the new Nft metadata object
 */
export function hasNewCollectionFields(
  newNftMetadata: NftMetadata,
  nft: Nft,
): boolean {
  const keysNewNftMetadata = Object.keys(newNftMetadata.collection ?? {});
  const keysExistingNft = new Set(Object.keys(nft.collection ?? {}));

  return keysNewNftMetadata.some((key) => !keysExistingNft.has(key));
}

const aggregatorNameByKey: Record<string, string> = {
  aave: 'Aave',
  bancor: 'Bancor',
  cmc: 'CMC',
  cryptocom: 'Crypto.com',
  coinGecko: 'CoinGecko',
  oneInch: '1inch',
  paraswap: 'Paraswap',
  pmm: 'PMM',
  zapper: 'Zapper',
  zerion: 'Zerion',
  zeroEx: '0x',
  synthetix: 'Synthetix',
  yearn: 'Yearn',
  apeswap: 'ApeSwap',
  binanceDex: 'BinanceDex',
  pancakeTop100: 'PancakeTop100',
  pancakeExtended: 'PancakeExtended',
  balancer: 'Balancer',
  quickswap: 'QuickSwap',
  matcha: 'Matcha',
  pangolinDex: 'PangolinDex',
  pangolinDexStableCoin: 'PangolinDexStableCoin',
  pangolinDexAvaxBridge: 'PangolinDexAvaxBridge',
  traderJoe: 'TraderJoe',
  airswapLight: 'AirswapLight',
  kleros: 'Kleros',
};

/**
 * Formats aggregator names to presentable format.
 *
 * @param aggregators - List of token list names in camelcase.
 * @returns Formatted aggregator names.
 */
export const formatAggregatorNames = (aggregators: string[]) => {
  return aggregators.map(
    (key) =>
      aggregatorNameByKey[key] ||
      `${key[0].toUpperCase()}${key.substring(1, key.length)}`,
  );
};

/**
 * Format token list assets to use image proxy from Codefi.
 *
 * @param params - Object that contains chainID and tokenAddress.
 * @param params.chainId - ChainID of network in 0x-prefixed hexadecimal format.
 * @param params.tokenAddress - Address of token in mixed or lowercase.
 * @returns Formatted image url
 */
export const formatIconUrlWithProxy = ({
  chainId,
  tokenAddress,
}: {
  chainId: Hex;
  tokenAddress: string;
}) => {
  const chainIdDecimal = convertHexToDecimal(chainId).toString();
  return `https://static.cx.metamask.io/api/v1/tokenIcons/${chainIdDecimal}/${tokenAddress.toLowerCase()}.png`;
};

/**
 * Networks where token detection is supported - Values are in hex format
 */
export enum SupportedTokenDetectionNetworks {
  Mainnet = '0x1', // decimal: 1
  Bsc = '0x38', // decimal: 56
  Polygon = '0x89', // decimal: 137
  Avax = '0xa86a', // decimal: 43114
  Aurora = '0x4e454152', // decimal: 1313161554
  LineaGoerli = '0xe704', // decimal: 59140
  LineaMainnet = '0xe708', // decimal: 59144
  Arbitrum = '0xa4b1', // decimal: 42161
  Optimism = '0xa', // decimal: 10
  Base = '0x2105', // decimal: 8453
  Zksync = '0x144', // decimal: 324
  Cronos = '0x19', // decimal: 25
  Celo = '0xa4ec', // decimal: 42220
  Gnosis = '0x64', // decimal: 100
  Fantom = '0xfa', // decimal: 250
  PolygonZkevm = '0x44d', // decimal: 1101
  Moonbeam = '0x504', // decimal: 1284
  Moonriver = '0x505', // decimal: 1285
  Sei = '0x531', // decimal: 1329
  MonadMainnet = '0x8f', // decimal: 143
  Hyperevm = '0x3e7', // decimal: 999
  Arc = '0x13b2', // decimal: 5042
  Robinhood = '0x1237', // decimal: 4663
}

/**
 * Networks where staked balance is supported - Values are in hex format
 */
export enum SupportedStakedBalanceNetworks {
  Mainnet = '0x1', // decimal: 1
  Hoodi = '0x88bb0', // decimal: 560048
}

/**
 * Check if token detection is enabled for certain networks.
 *
 * @param chainId - ChainID of network
 * @returns Whether the current network supports token detection
 */
export function isTokenDetectionSupportedForNetwork(chainId: Hex): boolean {
  return Object.values<Hex>(SupportedTokenDetectionNetworks).includes(chainId);
}

/**
 * Check if token list polling is enabled for a given network.
 * Currently this method is used to support e2e testing for consumers of this package.
 *
 * @param chainId - ChainID of network
 * @returns Whether the current network supports tokenlists
 */
export function isTokenListSupportedForNetwork(chainId: Hex): boolean {
  return isTokenDetectionSupportedForNetwork(chainId);
}

/**
 * Removes IPFS protocol prefix from input string.
 *
 * @param ipfsUrl - An IPFS url (e.g. ipfs://{content id})
 * @returns IPFS content identifier and (possibly) path in a string
 * @throws Will throw if the url passed is not IPFS.
 */
export function removeIpfsProtocolPrefix(ipfsUrl: string) {
  if (ipfsUrl.startsWith('ipfs://ipfs/')) {
    return ipfsUrl.replace('ipfs://ipfs/', '');
  } else if (ipfsUrl.startsWith('ipfs://')) {
    return ipfsUrl.replace('ipfs://', '');
  }
  // this method should not be used with non-ipfs urls (i.e. startsWith('ipfs://') === true)
  throw new Error('this method should not be used with non ipfs urls');
}

/**
 * Extracts content identifier and path from an input string.
 *
 * @param ipfsUrl - An IPFS URL minus the IPFS protocol prefix
 * @returns IFPS content identifier (cid) and sub path as string.
 * @throws Will throw if the url passed is not ipfs.
 */
export async function getIpfsCIDv1AndPath(ipfsUrl: string): Promise<{
  cid: string;
  path?: string;
}> {
  const url = removeIpfsProtocolPrefix(ipfsUrl);

  // check if there is a path
  // (CID is everything preceding first forward slash, path is everything after)
  const index = url.indexOf('/');
  const cid = index === -1 ? url : url.substring(0, index);
  const path = index === -1 ? undefined : url.substring(index);

  // We want to ensure that the CID is v1 (https://docs.ipfs.io/concepts/content-addressing/#identifier-formats)
  // because most cid v0s appear to be incompatible with IPFS subdomains
  return {
    cid: CID.parse(cid).toV1().toString(),
    path,
  };
}

/**
 * Formats URL correctly for use retrieving assets hosted on IPFS.
 *
 * @param ipfsGateway - The users preferred IPFS gateway (full URL or just host).
 * @param ipfsUrl - The IFPS URL pointed at the asset.
 * @param subdomainSupported - Boolean indicating whether the URL should be formatted with subdomains or not.
 * @returns A formatted URL, with the user's preferred IPFS gateway and format (subdomain or not), pointing to an asset hosted on IPFS.
 */
export async function getFormattedIpfsUrl(
  ipfsGateway: string,
  ipfsUrl: string,
  subdomainSupported: boolean,
): Promise<string> {
  const { host, protocol, origin } = new URL(addUrlProtocolPrefix(ipfsGateway));
  if (subdomainSupported) {
    const { cid, path } = await getIpfsCIDv1AndPath(ipfsUrl);
    return `${protocol}//${cid}.ipfs.${host}${path ?? ''}`;
  }
  const cidAndPath = removeIpfsProtocolPrefix(ipfsUrl);
  return `${origin}/ipfs/${cidAndPath}`;
}

/**
 * Adds URL protocol prefix to input URL string if missing.
 *
 * @param urlString - An IPFS URL.
 * @returns A URL with a https:// prepended.
 */
export function addUrlProtocolPrefix(urlString: string): string {
  if (!urlString.match(/(^http:\/\/)|(^https:\/\/)/u)) {
    return `https://${urlString}`;
  }
  return urlString;
}

/**
 * Checks whether a URI is a `data:` URL.
 *
 * @param uri - The URI to check.
 * @returns True if the URI uses the `data:` scheme.
 */
export function isDataUri(uri: string): boolean {
  return uri.trimStart().toLowerCase().startsWith('data:');
}

/**
 * Percent-decodes the payload of a non-base64 `data:` URL. Like the `data:`
 * URL processor that `fetch` uses, a `%` that is not followed by two hex
 * digits is kept as a literal `%` rather than treated as an error, so
 * unencoded JSON such as `{"description":"100% on-chain"}` still decodes.
 *
 * @param payload - The part of the `data:` URL after the first comma.
 * @returns The decoded payload.
 * @throws If the decoded bytes are not valid UTF-8.
 */
function decodePercentEncodedDataUriPayload(payload: string): string {
  return decodeURIComponent(payload.replace(/%(?![0-9a-f]{2})/giu, '%25'));
}

/**
 * Decodes JSON NFT metadata embedded in a `data:` URL, such as
 * `data:application/json;base64,eyJuYW1lIjoiLi4uIn0=` or
 * `data:application/json;charset=utf-8,%7B%22name%22%3A%22...%22%7D`.
 *
 * @param uri - The `data:` URL to decode.
 * @returns The decoded JSON object, or `null` if the URL does not contain a
 * JSON object.
 */
export function parseJsonDataUri(uri: string): Record<string, unknown> | null {
  // `data:application/json[;charset=utf-8][;base64],<payload>`. The payload
  // itself may contain commas, so everything after the first one is rejoined.
  const [header, ...payloadParts] = uri.split(',');
  const [mediaType, ...params] = header.trim().toLowerCase().split(';');
  if (mediaType !== 'data:application/json' || payloadParts.length === 0) {
    return null;
  }
  const payload = payloadParts.join(',');

  try {
    const json = params.includes('base64')
      ? bytesToString(base64ToBytes(payload))
      : decodePercentEncodedDataUriPayload(payload);
    const metadata: unknown = JSON.parse(json);
    return isObject(metadata) ? metadata : null;
  } catch {
    return null;
  }
}

/**
 * Resolves the JSON metadata a token URI points to. `data:` URLs are decoded
 * inline and never passed to `fetch`, since not every client's `fetch` can
 * decode them (e.g. it crashes MetaMask Mobile).
 *
 * @param tokenURI - The token URI (an HTTP(S) URL or a `data:` URL).
 * @returns The JSON metadata, or `null` for a `data:` URL that is not JSON.
 * @throws If fetching or parsing a non-`data:` token URI fails.
 */
export async function getTokenUriJson(
  tokenURI: string,
): Promise<Record<string, unknown> | null> {
  if (isDataUri(tokenURI)) {
    return parseJsonDataUri(tokenURI);
  }
  const response = await timeoutFetch(tokenURI);
  const json: unknown = await response.json();
  return isObject(json) ? json : null;
}

/**
 * Resolves the image of the NFT metadata a token URI points to, converting
 * `ipfs://` images to gateway URLs. Never throws.
 *
 * @param tokenURI - The token URI (an HTTP(S) URL or a `data:` URL).
 * @param ipfsGateway - The IPFS gateway to use for `ipfs://` images.
 * @returns The image URL, or `undefined` if it cannot be resolved.
 */
export async function getTokenUriImage(
  tokenURI: string,
  ipfsGateway: string,
): Promise<string | undefined> {
  try {
    const metadata = await getTokenUriJson(tokenURI);
    const image = metadata?.image;
    if (typeof image !== 'string') {
      return undefined;
    }
    return image.startsWith('ipfs://')
      ? await getFormattedIpfsUrl(ipfsGateway, image, true)
      : image;
  } catch {
    return undefined;
  }
}

/**
 * Converts an Ethers BigNumber to a BN.
 *
 * @param bigNumber - An Ethers BigNumber instance.
 * @returns A BN object.
 */
export function ethersBigNumberToBN(bigNumber: BigNumber): BN {
  return new BN(remove0x(bigNumber.toHexString()), 'hex');
}

/**
 * Partitions a list of values into groups that are at most `batchSize` in
 * length.
 *
 * @param values - The list of values.
 * @param args - The remaining arguments.
 * @param args.batchSize - The desired maximum number of values per batch.
 * @returns The list of batches.
 */
export function divideIntoBatches<Value>(
  values: Value[],
  { batchSize }: { batchSize: number },
): Value[][] {
  const batches = [];
  for (let i = 0; i < values.length; i += batchSize) {
    batches.push(values.slice(i, i + batchSize));
  }
  return batches;
}

/**
 * Constructs a result from processing batches of the given values
 * sequentially.
 *
 * @param args - The arguments to this function.
 * @param args.values - A list of values to iterate over.
 * @param args.batchSize - The maximum number of values in each batch.
 * @param args.eachBatch - A function to call for each batch. This function is
 * similar to the function that `Array.prototype.reduce` takes, in that it
 * receives the object that is being built, each batch in the list of batches
 * and the index, and should return an updated version of the object.
 * @param args.initialResult - The initial value of the final data structure,
 * i.e., the value that will be fed into the first call of `eachBatch`.
 * @returns The built result.
 */
export async function reduceInBatchesSerially<Value, Result>({
  values,
  batchSize,
  eachBatch,
  initialResult,
}: {
  values: Value[];
  batchSize: number;
  eachBatch: (
    workingResult: Partial<Result>,
    batch: Value[],
    index: number,
  ) => Partial<Result> | Promise<Partial<Result>>;
  initialResult: Partial<Result>;
}): Promise<Result> {
  const batches = divideIntoBatches(values, { batchSize });
  let workingResult = initialResult;
  for (const [index, batch] of batches.entries()) {
    workingResult = await eachBatch(workingResult, batch, index);
  }
  // There's no way around this — we have to assume that in the end, the result
  // matches the intended type.
  const finalResult = workingResult as Result;
  return finalResult;
}

type FetchTokenContractExchangeRatesArgs = {
  tokenPricesService: AbstractTokenPricesService;
  nativeCurrency: string;
  tokenAddresses: Hex[];
  chainId: Hex;
};

/**
 * Retrieves token prices for a set of contract addresses in a specific currency and chainId.
 *
 * @param args - The arguments to function.
 * @param args.tokenPricesService - An object in charge of retrieving token prices.
 * @param args.nativeCurrency - The native currency to request price in.
 * @param args.tokenAddresses - The list of contract addresses.
 * @param args.chainId - The chainId of the tokens.
 * @param args.includeMarketData - When true, returns full market data (price,
 * percentage changes, market cap, etc.) per token instead of just the price.
 * @returns The prices (or full market data) for the requested tokens.
 */
export async function fetchTokenContractExchangeRates(
  args: FetchTokenContractExchangeRatesArgs & { includeMarketData: true },
): Promise<ContractMarketData>;

export async function fetchTokenContractExchangeRates(
  args: FetchTokenContractExchangeRatesArgs & { includeMarketData?: false },
): Promise<ContractExchangeRates>;

export async function fetchTokenContractExchangeRates({
  tokenPricesService,
  nativeCurrency,
  tokenAddresses,
  chainId,
  includeMarketData = false,
}: FetchTokenContractExchangeRatesArgs & {
  includeMarketData?: boolean;
}): Promise<ContractExchangeRates | ContractMarketData> {
  const isChainIdSupported =
    tokenPricesService.validateChainIdSupported(chainId);
  const isCurrencySupported =
    tokenPricesService.validateCurrencySupported(nativeCurrency);

  if (!isChainIdSupported || !isCurrencySupported) {
    return {};
  }

  const tokenPricesByTokenAddress = await reduceInBatchesSerially<
    Hex,
    Record<Hex, EvmAssetWithMarketData>
  >({
    values: [...tokenAddresses, getNativeTokenAddress(chainId)].sort(),
    batchSize: TOKEN_PRICES_BATCH_SIZE,
    eachBatch: async (allTokenPricesByTokenAddress, batch) => {
      const tokenPricesByTokenAddressForBatch = (
        await tokenPricesService.fetchTokenPrices({
          assets: batch.map((tokenAddress) => ({
            chainId,
            tokenAddress,
          })),
          currency: nativeCurrency,
        })
      ).reduce<Record<Hex, EvmAssetWithMarketData>>((acc, tokenPrice) => {
        acc[tokenPrice.tokenAddress] = tokenPrice;
        return acc;
      }, {});

      return {
        ...allTokenPricesByTokenAddress,
        ...tokenPricesByTokenAddressForBatch,
      };
    },
    initialResult: {},
  });

  if (includeMarketData) {
    return Object.entries(tokenPricesByTokenAddress).reduce<ContractMarketData>(
      (obj, [tokenAddress, tokenPrice]) => {
        if (tokenPrice) {
          const checksummedAddress = toChecksumHexAddress(tokenAddress);
          return {
            ...obj,
            [checksummedAddress]: {
              ...tokenPrice,
              tokenAddress: checksummedAddress,
            },
          };
        }
        return obj;
      },
      {},
    );
  }

  return Object.entries(tokenPricesByTokenAddress).reduce(
    (obj, [tokenAddress, tokenPrice]) => {
      return {
        ...obj,
        [toChecksumHexAddress(tokenAddress)]: tokenPrice?.price,
      };
    },
    {},
  );
}

/**
 * Function to search for a specific value in a given map and return the key
 *
 * @param map - map input to search value
 * @param value - the value to search for
 * @returns returns key that corresponds to the value
 */
export function getKeyByValue(map: Map<string, string>, value: string) {
  for (const [key, val] of map.entries()) {
    if (val === value) {
      return key;
    }
  }
  return null; // Return null if no match is found
}

/**
 * Converts a hex chainId and account address to a CAIP account reference.
 *
 * @param chainId - The hex chain ID
 * @param accountAddress - The account address
 * @returns The CAIP account reference in format "namespace:reference:address"
 */
export function accountAddressToCaipReference(
  chainId: Hex,
  accountAddress: string,
) {
  const caipChainId = toCaipChainId(
    KnownCaipNamespace.Eip155,
    hexToNumber(chainId).toString(),
  );
  return `${caipChainId}:${accountAddress}`;
}
