import type { Hex } from '@metamask/byte-utils';
import { TransactionType } from '@metamask/transaction-controller';

import { PERPS_DEPOSIT_TYPES } from '../../constants.js';
import type { RelayStatus } from './types.js';

export const FALLBACK_HASH = '0x0' as Hex;

export const RELAY_URL_BASE = 'https://api.relay.link';
export const RELAY_AUTHORIZE_URL = `${RELAY_URL_BASE}/authorize`;
export const RELAY_EXECUTE_URL = `${RELAY_URL_BASE}/execute`;
export const RELAY_QUOTE_URL = `${RELAY_URL_BASE}/quote`;
export const RELAY_STATUS_URL = `${RELAY_URL_BASE}/intents/status/v3`;
export const RELAY_POLLING_INTERVAL = 1000; // 1 Second
export const TOKEN_TRANSFER_FOUR_BYTE = '0xa9059cbb';

export const RELAY_FAILURE_STATUSES: RelayStatus[] = [
  'failure',
  'refund',
  'refunded',
];

export const RELAY_PENDING_STATUSES: RelayStatus[] = [
  'delayed',
  'depositing',
  'pending',
  'submitted',
  'waiting',
];

export const RELAY_DEPOSIT_TYPES: Record<string, TransactionType> = {
  [TransactionType.musdConversion]: TransactionType.musdRelayDeposit,
  [TransactionType.predictDeposit]: TransactionType.predictRelayDeposit,
  ...Object.fromEntries(
    PERPS_DEPOSIT_TYPES.map((type) => [
      type,
      TransactionType.perpsRelayDeposit,
    ]),
  ),
};
