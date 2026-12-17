import type { Infer } from '@metamask/superstruct';
import {
  array,
  boolean,
  literal,
  nullable,
  number,
  optional,
  record,
  string,
  type,
  union,
} from '@metamask/superstruct';
import { CaipChainIdStruct, StrictHexStruct } from '@metamask/utils';

const AssetSchema = type({
  assetId: string(),
  imageUrl: string(),
  name: string(),
  symbol: string(),
  decimals: number(),
  coingeckoCoinId: optional(string()),
});

const AssetsSchema = type({
  listUrl: optional(string()),
  native: AssetSchema,
  governance: optional(AssetSchema),
});

const RpcProviderSchema = type({
  url: string(),
  type: string(),
  networkClientId: string(),
});

const RpcProvidersSchema = type({
  default: RpcProviderSchema,
  // The registry API historically served plain RPC URL strings here and now
  // also serves full provider objects; both shapes are accepted so a single
  // new-style chain does not fail validation for the entire response.
  fallbacks: array(union([string(), RpcProviderSchema])),
});

const BlockExplorerUrlsSchema = type({
  default: string(),
  fallbacks: array(string()),
});

const ChainConfigSchema = type({
  isActive: boolean(),
  isTestnet: boolean(),
  isDefault: boolean(),
  isFeatured: boolean(),
  isDeprecated: boolean(),
  isDeletable: boolean(),
  isAutoEnabled: optional(boolean()),
  priority: number(),
});

const NetworkContractsSchema = type({
  multicall3: optional(StrictHexStruct),
});

/**
 * Schema for a single chain in the CAIP-2 config registry API response.
 * chainId is in CAIP-2 format (e.g. "eip155:1", "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp").
 */
export const RegistryNetworkConfigSchema = type({
  chainId: CaipChainIdStruct,
  name: string(),
  imageUrl: string(),
  coingeckoPlatformId: string(),
  geckoTerminalPlatformId: optional(string()),
  assets: AssetsSchema,
  rpcProviders: RpcProvidersSchema,
  blockExplorerUrls: BlockExplorerUrlsSchema,
  config: ChainConfigSchema,
  contracts: optional(NetworkContractsSchema),
});

/**
 * Top-level API response shape. Uses `data.chains` (CAIP-2) and `data.version`.
 */
export const RegistryConfigApiResponseSchema = type({
  data: type({
    version: string(),
    timestamp: number(),
    chains: array(RegistryNetworkConfigSchema),
  }),
});

export type RegistryNetworkConfig = Infer<typeof RegistryNetworkConfigSchema>;

export type RegistryConfigApiResponse = Infer<
  typeof RegistryConfigApiResponseSchema
>;

/**
 * Schema for the events-config API response.
 * Maps event names to their allowed analytics purposes.
 */
export const RegistryEventsConfigApiResponseSchema = type({
  data: type({
    schemaVersion: string(),
    version: string(),
    timestamp: number(),
    events: record(string(), array(string())),
  }),
});

export type RegistryEventsConfigApiResponse = Infer<
  typeof RegistryEventsConfigApiResponseSchema
>;

export type RegistryEventsConfig = RegistryEventsConfigApiResponse['data'];

const EndpointMapHostRuleSchema = type({
  host: string(),
  pathPrefix: optional(string()),
  enabled: optional(boolean()),
});

const EndpointMapSuffixRuleSchema = type({
  matchSuffix: string(),
  targetSuffix: string(),
  pathPrefix: optional(string()),
  enabled: optional(boolean()),
});

/**
 * Schema for the regional China endpoint-map API response.
 * Maps canonical MetaMask hosts to China-reachable target hosts.
 */
export const RegistryChinaEndpointMapApiResponseSchema = type({
  data: type({
    schemaVersion: string(),
    version: optional(string()),
    timestamp: optional(number()),
    region: string(),
    enabled: boolean(),
    probeUrl: optional(string()),
    hosts: record(string(), EndpointMapHostRuleSchema),
    suffixRules: optional(array(EndpointMapSuffixRuleSchema)),
  }),
});

export type RegistryChinaEndpointMapApiResponse = Infer<
  typeof RegistryChinaEndpointMapApiResponseSchema
>;

export type RegistryChinaEndpointMap =
  RegistryChinaEndpointMapApiResponse['data'];

export const FetchConfigResultStruct = union([
  type({
    modified: literal(false),
    etag: nullable(string()),
    data: nullable(RegistryConfigApiResponseSchema),
  }),
  type({
    modified: literal(true),
    etag: nullable(string()),
    data: RegistryConfigApiResponseSchema,
  }),
]);

export const FetchEventsConfigResultStruct = union([
  type({
    modified: literal(false),
    etag: nullable(string()),
    data: nullable(RegistryEventsConfigApiResponseSchema),
  }),
  type({
    modified: literal(true),
    etag: nullable(string()),
    data: RegistryEventsConfigApiResponseSchema,
  }),
]);

export const FetchChinaEndpointMapResultStruct = union([
  type({
    modified: literal(false),
    etag: nullable(string()),
    data: nullable(RegistryChinaEndpointMapApiResponseSchema),
  }),
  type({
    modified: literal(true),
    etag: nullable(string()),
    data: RegistryChinaEndpointMapApiResponseSchema,
  }),
]);

export type FetchConfigOptions = {
  etag?: string;
};

type FetchResult<Data> =
  | {
      modified: false;
      etag: string | null;
      /**
       * Cached data from the service when available (e.g. after a previous
       * successful fetch). `null` when the service has no cache yet.
       */
      data: Data | null;
    }
  | {
      modified: true;
      etag: string | null;
      data: Data;
    };

export type FetchConfigResult = FetchResult<RegistryConfigApiResponse>;

export type FetchEventsConfigResult =
  FetchResult<RegistryEventsConfigApiResponse>;

export type FetchChinaEndpointMapResult =
  FetchResult<RegistryChinaEndpointMapApiResponse>;
