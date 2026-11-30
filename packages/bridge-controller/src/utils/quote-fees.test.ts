import type { InternalAccount } from '@metamask/keyring-internal-api';
import { bytesToBase64, hexToBytes } from '@metamask/utils';
import type { CaipChainId } from '@metamask/utils';
import { describe, expect, it, vi } from 'vitest';

import type { BridgeControllerMessenger } from '../types.js';
import type { QuoteResponseV1 } from '../validators/quote-response-v1.js';
import { appendFeesToQuotes } from './quote-fees.js';

const TRON_CHAIN_ID = 'tron:728126428' as CaipChainId;

const selectedAccount = {
  id: 'account-1',
  metadata: { snap: { id: 'npm:@metamask/tron-wallet-snap' } },
} as unknown as InternalAccount;

const buildQuote = (
  feeEstimateRawDataHex?: string,
): Omit<QuoteResponseV1, 'quote'> => ({
  estimatedProcessingTimeInSeconds: 30,
  trade: {
    raw_data_hex: 'ccdd',
    ...(feeEstimateRawDataHex && { feeEstimateRawDataHex }),
    visible: true,
    raw_data: {
      contract: [{ type: 'TriggerSmartContract' }],
      fee_limit: 10_000_000,
    },
  },
});

const buildMessenger = (): {
  call: ReturnType<typeof vi.fn>;
  messenger: BridgeControllerMessenger;
} => {
  const call = vi.fn().mockResolvedValue([
    {
      type: 'base',
      asset: {
        unit: 'TRX',
        type: 'tron:728126428/slip44:195',
        amount: '1.5',
        fungible: true,
      },
    },
  ]);
  return { call, messenger: { call } as unknown as BridgeControllerMessenger };
};

const getRequestParams = (
  call: ReturnType<typeof vi.fn>,
): { transaction: string; options: Record<string, unknown> } => {
  const request = call.mock.calls[0]?.[1] as {
    request: {
      params: { transaction: string; options: Record<string, unknown> };
    };
  };
  return request.request.params;
};

describe('appendFeesToQuotes', () => {
  it('passes the Tron fee estimate copy to the snap instead of the live trade', async () => {
    const { call, messenger } = buildMessenger();

    const [quote] = await appendFeesToQuotes(
      TRON_CHAIN_ID,
      [buildQuote('aabb')],
      messenger,
      vi.fn(),
      selectedAccount,
    );

    expect(getRequestParams(call).transaction).toBe(
      bytesToBase64(hexToBytes('aabb')),
    );
    expect(getRequestParams(call).options).toStrictEqual({
      visible: true,
      type: 'TriggerSmartContract',
      feeLimit: 10_000_000,
    });
    expect(quote.nonEvmFeesInNative).toBe('1.5');
  });

  it('falls back to the trade raw data when no fee estimate copy is provided', async () => {
    const { call, messenger } = buildMessenger();

    await appendFeesToQuotes(
      TRON_CHAIN_ID,
      [buildQuote()],
      messenger,
      vi.fn(),
      selectedAccount,
    );

    expect(getRequestParams(call).transaction).toBe(
      bytesToBase64(hexToBytes('ccdd')),
    );
  });
});
