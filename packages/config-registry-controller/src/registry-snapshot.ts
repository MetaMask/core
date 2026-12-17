import {
  assert,
  array,
  literal,
  number,
  pattern,
  string,
  type,
} from '@metamask/superstruct';
import type { Infer } from '@metamask/superstruct';
import type { CaipChainId } from '@metamask/utils';

import type { RegistryNetworkConfig } from './config-registry-api-service/types.js';
import { RegistryNetworkConfigSchema } from './config-registry-api-service/types.js';

/**
 * Shape of the registry snapshot published under
 * `chains/snapshots/<git-sha>.json`. Mirrors
 * `mm-config-registry/schemas/chains-snapshot.schema.json`.
 */
export const ChainsSnapshotSchema = type({
  data: type({
    snapshotSchemaVersion: literal(1),
    version: pattern(string(), /^.+$/u),
    timestamp: number(),
    chains: type({
      all: array(RegistryNetworkConfigSchema),
      featured: array(RegistryNetworkConfigSchema),
      active: array(RegistryNetworkConfigSchema),
      default: array(RegistryNetworkConfigSchema),
    }),
  }),
});

export type ChainsSnapshot = Infer<typeof ChainsSnapshotSchema>;

/**
 * Converts a pinned registry snapshot into the keyed map expected by
 * `ConfigRegistryController`'s `fallbackConfig` option.
 *
 * @param snapshot - The parsed snapshot artifact.
 * @returns Network configurations keyed by CAIP-2 chain ID.
 */
export function chainsSnapshotToFallbackConfig(
  snapshot: unknown,
): Record<CaipChainId, RegistryNetworkConfig> {
  assert(snapshot, ChainsSnapshotSchema);

  return Object.fromEntries(
    snapshot.data.chains.all.map((chain) => [chain.chainId, chain]),
  );
}
