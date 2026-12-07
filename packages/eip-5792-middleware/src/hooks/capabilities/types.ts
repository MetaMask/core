import type { SentinelNetworkRegistry } from '@metamask/sentinel-api-service';
import type { TransactionController } from '@metamask/transaction-controller';
import type { Hex } from '@metamask/utils';

import type { GetCapabilitiesHooks } from '../getCapabilities.js';

export type CapabilityRequest = {
  accountSupported: boolean;
  batchSupport: Awaited<
    ReturnType<TransactionController['isAtomicBatchSupported']>
  >;
  chainIds: Hex[];
  hooks: GetCapabilitiesHooks;
  sentinelNetworks?: SentinelNetworkRegistry;
  simulationEnabled: boolean;
};
