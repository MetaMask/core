import type {
  MetaResponse,
  PerpsAssetCtx,
} from '../../types/hyperliquid-types.js';
import type {
  DirectProviderScalePriceLadderUnavailableReason,
  MarketInfo,
  PerpsMarketData,
  PerpsProviderType,
} from '../../types/index.js';

// Helper method parameter interfaces (module-level for class-dependent methods only)
export type GetAssetInfoParams = {
  symbol: string;
  dexName: string | null;
};

export type DexFetchFailureStep = 'metaAndAssetCtxs' | 'allMids';

export type DexFetchResult = {
  dex: string | null;
  meta: MetaResponse | null;
  assetCtxs: PerpsAssetCtx[];
  allMids: Record<string, string>;
  success: boolean;
  failedStep?: DexFetchFailureStep;
  errorMessage?: string;
};

export type DexQueryResult<TResult> = {
  dex: string | null;
  data: TResult;
};

export type DexQueryResponse<TResult> = {
  results: DexQueryResult<TResult>[];
  failedDexs: { dex: string | null; error: Error }[];
};

export type CachedMarketDataSnapshot = {
  data: PerpsMarketData[];
  timestamp: number;
  contributingDexs: string[];
  failedDexs: string[];
};

export type GetAssetInfoResult = {
  assetInfo: MetaResponse['universe'][number];
  currentPrice: number;
  meta: MetaResponse;
};

export type OrderCapabilitiesMarketCacheEntry = Readonly<{
  markets: MarketInfo[];
  freshAt: number;
}>;

export type GetOrFetchPriceParams = {
  symbol: string;
  dexName: string | null;
};

/** Capability lookup result that carries resolved market metadata when ready. */
export type HyperLiquidOrderCapabilityMarket =
  | Readonly<{ status: 'ready'; market: MarketInfo }>
  | Readonly<{
      status: 'unavailable';
      providerId?: PerpsProviderType;
      reason: DirectProviderScalePriceLadderUnavailableReason;
    }>;
