import { Mutex } from 'async-mutex';
import { describe, expect, it, vi } from 'vitest';

import { MockKeyring } from '../tests/mocks/mockKeyring.js';
import type { KeyringEntry } from './KeyringController.js';
import type { KeyringLogContext } from './logger.js';
import type * as Logger from './logger.js';
import { lockLogger } from './logger.js';
import { withLock } from './withLock.js';

vi.mock('./logger.js', async (importOriginal) => ({
  ...(await importOriginal<typeof Logger>()),
  lockLogger: vi.fn(),
}));

describe('withLock', () => {
  it('adds selected keyring metadata only to subsequent logs', async () => {
    const context = {
      keyring: {
        type: 'HD Key Tree',
        kind: 'v2' as const,
        id: 'keyring-id',
      },
    };
    const logContext: KeyringLogContext = { kind: 'v2' };
    const entry: KeyringEntry = {
      keyring: new MockKeyring(),
      metadata: { id: 'keyring-id', name: '' },
    };
    entry.keyring.type = 'HD Key Tree';
    await withLock(
      new Mutex(),
      { lock: 'controller', operation: 'withKeyringV2' },
      async () => {
        logContext.entry = entry;
      },
      logContext,
    );

    expect(lockLogger).toHaveBeenCalledWith('Lock requested', {
      lock: 'controller',
      operation: 'withKeyringV2',
      id: expect.any(Number),
    });
    expect(lockLogger).toHaveBeenCalledWith('Lock acquired', {
      lock: 'controller',
      operation: 'withKeyringV2',
      id: expect.any(Number),
      waitMs: expect.any(Number),
    });
    expect(lockLogger).toHaveBeenCalledWith(
      'Lock released',
      expect.objectContaining(context),
    );
    expect(lockLogger).toHaveBeenLastCalledWith(
      'Locked operation finished',
      expect.objectContaining(context),
    );
  });

  it('logs failure timings without keyring metadata when setup fails', async () => {
    const mutex = new Mutex();
    await expect(
      withLock(
        mutex,
        { lock: 'controller', operation: 'withKeyringV2' },
        async () => {
          throw new Error('setup failed');
        },
        { kind: 'v2' },
      ),
    ).rejects.toThrow('setup failed');

    expect(mutex.isLocked()).toBe(false);
    expect(lockLogger).toHaveBeenLastCalledWith('Locked operation finished', {
      lock: 'controller',
      operation: 'withKeyringV2',
      id: expect.any(Number),
      waitMs: expect.any(Number),
      holdMs: expect.any(Number),
      totalMs: expect.any(Number),
      success: false,
    });
  });

  it('logs requests, acquisition, release and completion with separate wait and hold times', async () => {
    const mutex = new Mutex();
    const release = await mutex.acquire();
    let now = 10;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const context = { lock: 'controller' as const, operation: 'withKeyring' };
    const result = withLock(mutex, context, async () => {
      now = 50;
      return 'result';
    });

    expect(lockLogger).toHaveBeenLastCalledWith('Lock requested', {
      ...context,
      id: expect.any(Number),
    });
    const { id } = vi.mocked(lockLogger).mock.calls[0][1] as {
      id: number;
    };
    now = 30;
    release();

    expect(await result).toBe('result');
    expect(lockLogger).toHaveBeenCalledWith('Lock acquired', {
      ...context,
      id,
      waitMs: 20,
    });
    expect(lockLogger).toHaveBeenCalledWith('Lock released', {
      ...context,
      id,
      waitMs: 20,
      holdMs: 20,
    });
    expect(lockLogger).toHaveBeenLastCalledWith('Locked operation finished', {
      ...context,
      id,
      waitMs: 20,
      holdMs: 20,
      totalMs: 40,
      success: true,
    });
    expect(mutex.isLocked()).toBe(false);
  });

  it('releases and logs failures without logging potentially sensitive errors', async () => {
    const mutex = new Mutex();
    const error = new Error('secret');
    await expect(
      withLock(mutex, { lock: 'vault', operation: 'updateVault' }, async () => {
        throw error;
      }),
    ).rejects.toBe(error);

    expect(mutex.isLocked()).toBe(false);
    expect(lockLogger).toHaveBeenLastCalledWith('Locked operation finished', {
      lock: 'vault',
      operation: 'updateVault',
      id: expect.any(Number),
      waitMs: expect.any(Number),
      holdMs: expect.any(Number),
      totalMs: expect.any(Number),
      success: false,
    });
    expect(JSON.stringify(vi.mocked(lockLogger).mock.calls)).not.toContain(
      'secret',
    );
  });

  it('measures early release independently of operation completion and releases only once', async () => {
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const mutex = new Mutex();
    await withLock(
      mutex,
      { lock: 'controller', operation: 'test' },
      async ({ releaseLock }) => {
        now = 10;
        releaseLock();
        releaseLock();
        expect(mutex.isLocked()).toBe(false);
        now = 40;
      },
    );

    expect(
      vi
        .mocked(lockLogger)
        .mock.calls.filter(([message]) => message === 'Lock released'),
    ).toHaveLength(1);
    expect(lockLogger).toHaveBeenLastCalledWith(
      'Locked operation finished',
      expect.objectContaining({
        holdMs: 10,
        totalMs: 40,
        success: true,
      }),
    );
  });
});
