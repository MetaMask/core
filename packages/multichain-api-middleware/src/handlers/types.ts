import {
  Caip25CaveatType,
  Caip25CaveatValue,
} from '@metamask/chain-agnostic-permission';
import type { Caveat } from '@metamask/permission-controller';
import type { Hex, Json } from '@metamask/utils';

/**
 * Multichain API notifications currently supported by/known to the wallet.
 */
export enum MultichainApiNotifications {
  sessionChanged = 'wallet_sessionChanged',
  walletNotify = 'wallet_notify',
}

export type Caip25Caveat = Caveat<typeof Caip25CaveatType, Caip25CaveatValue>;

export type GetCapabilitiesHook = {
  getCapabilities: (params: {
    address: string;
    /** The EVM chain IDs permitted by the session. Empty when none. */
    chainIds: Hex[];
  }) => Promise<Record<Hex, Record<string, Json>>>;
};

/**
 * Maps a request origin to the origin reported on analytics events.
 */
export type GetMetricsOriginHook = {
  getMetricsOrigin?: (origin: string) => string;
};
