import type { CaipAccountId } from '@metamask/utils';

import type { PerpsProviderType } from './provider.js';

/** Provider-agnostic raw ledger update. Fields match the common shape across providers. */
export type RawLedgerUpdate = {
  providerId?: PerpsProviderType; // Venue that served this row (injected by aggregator)
  hash: string;
  time: number;
  delta: {
    type: string;
    usdc?: string;
    coin?: string;
  };
};

// User history item for deposits and withdrawals
export type UserHistoryItem = {
  providerId?: PerpsProviderType; // Venue that served this row (injected by aggregator)
  id: string;
  timestamp: number;
  type: 'deposit' | 'withdrawal';
  amount: string;
  asset: string;
  txHash: string;
  status: 'completed' | 'failed' | 'pending';
  details: {
    source: string;
    bridgeContract?: string;
    recipient?: string;
    blockNumber?: string;
    chainId?: string;
    synthetic?: boolean;
  };
};

// Parameters for getting user history
export type GetUserHistoryParams = {
  startTime?: number;
  endTime?: number;
  accountId?: CaipAccountId;
};
