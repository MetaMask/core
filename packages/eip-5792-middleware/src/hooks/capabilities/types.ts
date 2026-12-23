import type { Hex } from '@metamask/byte-utils';
import type { SentinelNetworkRegistry } from '@metamask/sentinel-api-service';
import type { IsAtomicBatchSupportedResult } from '@metamask/transaction-controller';

import type { GetCapabilitiesResult } from '../../types.js';
import type { GetCapabilitiesHooks } from '../getCapabilities.js';

export type CapabilityRequest = {
  accountSupported: boolean;
  batchSupport: IsAtomicBatchSupportedResult;
  capabilities: GetCapabilitiesResult;
  chainIds: Hex[];
  hooks: GetCapabilitiesHooks;
  sentinelNetworks?: SentinelNetworkRegistry;
  simulationEnabled: boolean;
};
