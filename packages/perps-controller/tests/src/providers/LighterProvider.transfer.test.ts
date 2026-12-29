import { describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';

import {
  LIGHTER_TX_TYPE_TRANSFER,
  LIGHTER_TX_TYPE_WITHDRAW,
} from '../../../src/constants/lighterConfig.js';
import type { WithdrawResult } from '../../../src/types/index.js';
import type {
  LighterTransferParams,
  LighterTransferResult,
} from '../../../src/types/lighter-types.js';
import {
  buildProvider,
  finishPendingTimersAfterEach,
} from '../../helpers/lighterProvider.js';
import type { BuiltProvider } from '../../helpers/lighterProvider.js';
import {
  createDeferred,
  createMockInfrastructure,
} from '../../helpers/serviceMocks.js';

vi.mock(
  import('../../../src/services/LighterClientService'),
  async (importOriginal) => ({
    ...(await importOriginal()),
    LighterClientService: vi.fn(),
  }),
);
vi.mock('../../../src/services/LighterWalletService');

const MEMO = `0x${'ab'.repeat(32)}`;

const SELECTED_ADDRESS = '0x8D7f03FdE1A626223364E592740a233b72395235';

const TRANSFER: LighterTransferParams = {
  accountIndex: 28,
  eoa: SELECTED_ADDRESS,
  toAccountIndex: 723071,
  assetIndex: 3,
  fromRouteType: 0,
  toRouteType: 0,
  amount: 1000000,
  usdcFee: 3000000,
  memo: MEMO,
};

const failTransferPreparation = (execute: Mock) => {
  const original = execute.getMockImplementation();
  return async (call: { function: string }): Promise<unknown> => {
    if (call.function === '_getTransferTransaction') {
      return { body: '', error: 'bad transfer' };
    }
    return await original?.(call);
  };
};

describe('LighterProvider.submitTransfer', () => {
  finishPendingTimersAfterEach();

  it('has the user sign the transfer plaintext and sends the signed transfer to Lighter', async () => {
    const built = buildProvider({ registeredKey: '9c'.repeat(40) });
    built.signPersonalMessageMock.mockClear();
    built.clientInstance.sendTx.mockClear();

    const result = await built.provider.submitTransfer(TRANSFER);

    const prepare = built.calls.find(
      (call) => call.function === '_getTransferTransaction',
    );
    const sign = built.calls.find((call) => call.function === '_signTransfer');
    const memoBytes = Array.from({ length: 32 }, () => 0xab);
    const nonce = prepare?.params[1];
    expect(result.success).toBe(true);
    expect(prepare?.params.slice(3)).toStrictEqual([
      TRANSFER.toAccountIndex,
      TRANSFER.assetIndex,
      TRANSFER.fromRouteType,
      TRANSFER.toRouteType,
      TRANSFER.amount,
      TRANSFER.usdcFee,
      memoBytes,
    ]);
    expect(built.signPersonalMessageMock).toHaveBeenCalledWith(
      `Transfer Lighter funds\n\nnonce: ${nonce}`,
    );
    expect(sign?.params).toStrictEqual([
      prepare?.params[0],
      `0x${'cd'.repeat(65)}`,
      nonce,
      prepare?.params[2],
      TRANSFER.toAccountIndex,
      TRANSFER.assetIndex,
      TRANSFER.fromRouteType,
      TRANSFER.toRouteType,
      TRANSFER.amount,
      TRANSFER.usdcFee,
      memoBytes,
    ]);
    expect(built.clientInstance.sendTx).toHaveBeenCalledTimes(1);
    expect(built.clientInstance.sendTx.mock.calls[0][0]).toBe(
      LIGHTER_TX_TYPE_TRANSFER,
    );
  });

  it('returns the failure when the signer cannot build the transfer plaintext', async () => {
    const built = buildProvider({ registeredKey: '9c'.repeat(40) });
    const execute = vi.mocked(built.bridge.execute);
    execute.mockImplementation(failTransferPreparation(execute) as never);
    built.clientInstance.sendTx.mockClear();

    const result = await built.provider.submitTransfer(TRANSFER);

    expect(result).toStrictEqual({ success: false, error: 'bad transfer' });
    expect(built.signPersonalMessageMock).not.toHaveBeenCalled();
    expect(built.clientInstance.sendTx).not.toHaveBeenCalled();
  });

  it('refuses a transfer quoted for another account without signing', async () => {
    const built = buildProvider({ registeredKey: '9c'.repeat(40) });
    built.clientInstance.sendTx.mockClear();

    const result = await built.provider.submitTransfer({
      ...TRANSFER,
      eoa: '0x1111111111111111111111111111111111111111',
    });

    expect(result).toStrictEqual({
      success: false,
      error: 'transfer account does not match the selected wallet',
    });
    expect(built.signPersonalMessageMock).not.toHaveBeenCalled();
    expect(built.clientInstance.sendTx).not.toHaveBeenCalled();
    expect(
      built.calls.some((call) => call.function === '_getTransferTransaction'),
    ).toBe(false);
  });

  it('refuses a transfer quoted for another Lighter account without signing', async () => {
    const built = buildProvider({ registeredKey: '9c'.repeat(40) });
    built.clientInstance.sendTx.mockClear();

    const result = await built.provider.submitTransfer({
      ...TRANSFER,
      accountIndex: 29,
    });

    expect(result).toStrictEqual({
      success: false,
      error: 'transfer account does not match the Lighter account',
    });
    expect(built.signPersonalMessageMock).not.toHaveBeenCalled();
    expect(built.clientInstance.sendTx).not.toHaveBeenCalled();
    expect(
      built.calls.some((call) => call.function === '_getTransferTransaction'),
    ).toBe(false);
  });

  it('refuses a transfer quoted for another Lighter account before registering a venue key', async () => {
    const built = buildProvider();
    built.signPersonalMessageMock.mockClear();

    const result = await built.provider.submitTransfer({
      ...TRANSFER,
      accountIndex: 29,
    });

    expect(result).toStrictEqual({
      success: false,
      error: 'transfer account does not match the Lighter account',
    });
    expect(built.signPersonalMessageMock).not.toHaveBeenCalled();
    expect(
      built.calls.some((call) => call.function === '_signChangePubKey'),
    ).toBe(false);
  });

  it('accepts the selected wallet address in any letter case', async () => {
    const built = buildProvider({ registeredKey: '9c'.repeat(40) });

    const result = await built.provider.submitTransfer({
      ...TRANSFER,
      eoa: SELECTED_ADDRESS.toLowerCase(),
    });

    expect(result.success).toBe(true);
  });

  it.each([
    ['an amount of zero', { amount: 0 }, 'transfer parameters are invalid'],
    ['a fractional amount', { amount: 1.5 }, 'transfer parameters are invalid'],
    ['a negative fee', { usdcFee: -1 }, 'transfer parameters are invalid'],
    ['a short memo', { memo: '0xabcd' }, 'transfer memo must be 32 bytes'],
    [
      'a memo without 0x',
      { memo: 'ab'.repeat(32) },
      'transfer memo must be 32 bytes',
    ],
  ])('rejects %s without signing', async (_label, override, error) => {
    const built = buildProvider({ registeredKey: '9c'.repeat(40) });
    built.clientInstance.sendTx.mockClear();

    const result = await built.provider.submitTransfer({
      ...TRANSFER,
      ...override,
    });

    expect(result).toStrictEqual({ success: false, error });
    expect(built.clientInstance.sendTx).not.toHaveBeenCalled();
    expect(
      built.calls.some((call) => call.function === '_getTransferTransaction'),
    ).toBe(false);
  });
});

/**
 * Hold the signer while it builds the transfer plaintext.
 *
 * @param built - Provider under test.
 * @returns A promise for the signer reaching that step, and its release.
 */
const holdTransferPreparation = (
  built: BuiltProvider,
): { reached: Promise<void>; release: () => void } => {
  const execute = vi.mocked(built.bridge.execute);
  const original = execute.getMockImplementation() as (
    call: unknown,
  ) => Promise<unknown>;
  const reached = createDeferred<void>();
  const release = createDeferred<void>();
  execute.mockImplementation((async (call: { function: string }) => {
    if (call.function === '_getTransferTransaction') {
      reached.resolve();
      await release.promise;
    }
    return await original(call);
  }) as never);
  return {
    reached: reached.promise,
    release: (): void => release.resolve(),
  };
};

/**
 * Model a venue that accepts every transaction and consumes its nonce, loses
 * the first response, and never finds a transaction by hash.
 *
 * @param built - Provider under test.
 * @returns The transactions the venue accepted, in order.
 */
const loseFirstResponse = (
  built: BuiltProvider,
): { type: number; nonce: number }[] => {
  const accepted: { type: number; nonce: number }[] = [];
  let nextNonce = 42;
  built.clientInstance.getNextNonce.mockImplementation(async () => ({
    code: 200,
    nonce: nextNonce,
  }));
  built.clientInstance.getTx.mockResolvedValue(null);
  built.clientInstance.sendTx.mockImplementation(
    async (type: number, txInfo: string) => {
      const { Nonce: nonce } = JSON.parse(txInfo) as { Nonce: number };
      if (nonce !== nextNonce) {
        throw new Error('invalid nonce');
      }
      accepted.push({ type, nonce });
      nextNonce += 1;
      if (accepted.length === 1) {
        throw new Error('network timeout');
      }
      return { code: 200, txHash: '0xsent' };
    },
  );
  return accepted;
};

describe('LighterProvider fund movements with a lost response', () => {
  finishPendingTimersAfterEach();

  it.each([
    {
      name: 'transfer',
      type: LIGHTER_TX_TYPE_TRANSFER,
      intent: `transfer:${MEMO}`,
      send: async ({
        provider,
      }: BuiltProvider): Promise<LighterTransferResult> =>
        await provider.submitTransfer(TRANSFER),
    },
    {
      name: 'withdrawal',
      type: LIGHTER_TX_TYPE_WITHDRAW,
      intent: expect.stringMatching(/^withdraw:/u),
      send: async ({ provider }: BuiltProvider): Promise<WithdrawResult> =>
        await provider.withdraw({ amount: '25' }),
    },
  ])(
    'refuses to repeat a $name until its unknown outcome is acknowledged',
    async ({ type, intent, send }) => {
      const built = buildProvider({ registeredKey: '9c'.repeat(40) });
      const accepted = loseFirstResponse(built);

      expect((await send(built)).success).toBe(false);
      const retry = await send(built);
      const repeatedRetry = await send(built);

      expect(retry.success).toBe(false);
      expect(retry.error).toContain('UNKNOWN outcome');
      expect(repeatedRetry.error).toContain('UNKNOWN outcome');
      expect(accepted).toStrictEqual([{ type, nonce: 42 }]);
      const rows = await built.provider.getRecoveredDispatches();
      expect(rows).toStrictEqual([
        expect.objectContaining({
          kind: type,
          intent,
          outcome: 'unknown',
          evidence: 'nonce-advance-tx-absent',
        }),
      ]);
      expect(rows[0].acknowledgeable).toBeUndefined();

      await built.provider.acknowledgeRecoveredDispatch(rows[0].recoveryId);

      expect((await send(built)).success).toBe(true);
      expect(accepted).toStrictEqual([
        { type, nonce: 42 },
        { type, nonce: 43 },
      ]);
    },
  );

  it('keeps a withdrawal with a long amount string recoverable', async () => {
    const built = buildProvider({ registeredKey: '9c'.repeat(40) });
    loseFirstResponse(built);
    const amount = `25.${'0'.repeat(200)}`;
    await built.provider.withdraw({ amount });
    await built.provider.withdraw({ amount });

    const rows = await built.provider.getRecoveredDispatches();

    expect(rows).toStrictEqual([
      expect.objectContaining({ intent: 'withdraw:25', outcome: 'unknown' }),
    ]);
    await built.provider.acknowledgeRecoveredDispatch(rows[0].recoveryId);
    expect(await built.provider.getRecoveredDispatches()).toStrictEqual([]);
  });

  it('refuses a transfer with a new memo after a restart', async () => {
    const platformDependencies = createMockInfrastructure();
    const first = buildProvider({
      registeredKey: '9c'.repeat(40),
      platformDependencies,
    });
    loseFirstResponse(first);
    await first.provider.submitTransfer(TRANSFER);

    const restarted = buildProvider({
      registeredKey: '9c'.repeat(40),
      platformDependencies,
    });
    restarted.clientInstance.getNextNonce.mockResolvedValue({
      code: 200,
      nonce: 43,
    });
    restarted.clientInstance.getTx.mockResolvedValue(null);
    restarted.clientInstance.sendTx.mockClear();

    const retry = await restarted.provider.submitTransfer({
      ...TRANSFER,
      memo: `0x${'cd'.repeat(32)}`,
    });

    expect(retry.success).toBe(false);
    expect(retry.error).toContain('UNKNOWN outcome');
    expect(restarted.clientInstance.sendTx).not.toHaveBeenCalled();
  });
});

describe('LighterProvider transfer wallet switch', () => {
  finishPendingTimersAfterEach();

  it('does not ask the new wallet to sign when the wallet switches while the plaintext is built', async () => {
    const built = buildProvider({ registeredKey: '9c'.repeat(40) });
    const preparation = holdTransferPreparation(built);
    built.signPersonalMessageMock.mockClear();
    built.clientInstance.sendTx.mockClear();

    const pending = built.provider.submitTransfer(TRANSFER);
    await preparation.reached;
    built.getUserAddressMock.mockReturnValue(
      '0x1111111111111111111111111111111111111111',
    );
    preparation.release();
    const result = await pending;

    expect(result.success).toBe(false);
    expect(result.error).toContain('switched accounts');
    expect(built.signPersonalMessageMock).not.toHaveBeenCalled();
    expect(built.clientInstance.sendTx).not.toHaveBeenCalled();
  });
});
