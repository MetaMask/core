import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  StreamChannelManager,
  WebSocketConnectionState,
} from '../src/index.js';
import type { StreamChannelSource } from '../src/index.js';

type Source = StreamChannelSource<[number]> & {
  emit: (value: number) => void;
  fail: (error: Error) => void;
  clearReplay: () => void;
  opens: number;
  stops: number;
};

function createSource(
  options: Partial<StreamChannelSource<[number]>> = {},
): Source {
  const source: Source = {
    ...options,
    emit: () => undefined,
    fail: () => undefined,
    clearReplay: () => undefined,
    opens: 0,
    stops: 0,
    open(emit, fail, _key, _report, clearReplay) {
      source.opens += 1;
      source.emit = (value): void => emit(value);
      source.fail = fail;
      source.clearReplay = clearReplay;
      return () => {
        source.stops += 1;
      };
    },
  };
  return source;
}

const flush = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
};

describe('StreamChannelManager', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('shares one venue subscription per key and stops it with the last subscriber', () => {
    const manager = new StreamChannelManager();
    const source = createSource();
    const first = vi.fn();
    const second = vi.fn();
    const key = { stream: 'prices', options: { symbols: ['BTC'] } };

    const leaveFirst = manager.subscribe(key, source, { callback: first });
    const leaveSecond = manager.subscribe(
      { options: { symbols: ['BTC'] }, stream: 'prices' },
      source,
      { callback: second },
    );
    source.emit(1);

    expect(source.opens).toBe(1);
    expect(first).toHaveBeenCalledWith(1);
    expect(second).toHaveBeenCalledWith(1);

    leaveFirst();
    expect(source.stops).toBe(0);
    leaveSecond();
    expect(source.stops).toBe(1);
    expect(manager.size).toBe(0);
  });

  it('opens a separate channel for each key', () => {
    const manager = new StreamChannelManager();
    const btc = createSource();
    const eth = createSource();

    manager.subscribe({ stream: 'book', symbol: 'BTC' }, btc, {
      callback: vi.fn(),
    });
    manager.subscribe({ stream: 'book', symbol: 'ETH' }, eth, {
      callback: vi.fn(),
    });

    expect(btc.opens).toBe(1);
    expect(eth.opens).toBe(1);
    expect(manager.size).toBe(2);
  });

  it('replays the last value to a late subscriber after subscribe returns', async () => {
    const manager = new StreamChannelManager();
    const source = createSource();
    manager.subscribe({ stream: 'positions' }, source, { callback: vi.fn() });
    source.emit(7);

    const late = vi.fn();
    manager.subscribe({ stream: 'positions' }, source, { callback: late });

    expect(late).not.toHaveBeenCalled();
    await flush();
    expect(late).toHaveBeenCalledWith(7);
    expect(manager.getLast({ stream: 'positions' })).toStrictEqual([7]);
  });

  it('does not replay event streams', async () => {
    const manager = new StreamChannelManager();
    const source = createSource({ replay: false });
    manager.subscribe({ stream: 'fills' }, source, { callback: vi.fn() });
    source.emit(1);

    const late = vi.fn();
    manager.subscribe({ stream: 'fills' }, source, { callback: late });
    await flush();

    expect(late).not.toHaveBeenCalled();
  });

  it('throttles each subscriber on its own and delivers the latest value', () => {
    vi.useFakeTimers();
    const manager = new StreamChannelManager();
    const source = createSource();
    const fast = vi.fn();
    const slow = vi.fn();
    manager.subscribe({ stream: 'book' }, source, { callback: fast });
    manager.subscribe({ stream: 'book' }, source, {
      callback: slow,
      throttleMs: 500,
    });

    source.emit(1);
    source.emit(2);
    source.emit(3);

    expect(fast).toHaveBeenCalledTimes(3);
    expect(slow.mock.calls).toStrictEqual([[1]]);
    vi.advanceTimersByTime(500);
    expect(slow.mock.calls).toStrictEqual([[1], [3]]);
  });

  it('cancels a pending throttled delivery when the subscriber leaves', () => {
    vi.useFakeTimers();
    const manager = new StreamChannelManager();
    const source = createSource();
    const slow = vi.fn();
    manager.subscribe({ stream: 'book' }, source, { callback: vi.fn() });
    const leave = manager.subscribe({ stream: 'book' }, source, {
      callback: slow,
      throttleMs: 500,
    });

    source.emit(1);
    source.emit(2);
    leave();
    vi.advanceTimersByTime(500);

    expect(slow.mock.calls).toStrictEqual([[1]]);
    expect(vi.getTimerCount()).toBe(0);
  });

  const disconnected = (): StreamChannelManager =>
    new StreamChannelManager({
      subscribeToConnectionState: (listener) => {
        listener(WebSocketConnectionState.Disconnected);
        return () => undefined;
      },
    });

  it('seeds a channel that opens while disconnected', async () => {
    const manager = disconnected();
    const source = createSource({ read: async () => [5] });
    const callback = vi.fn();

    manager.subscribe({ stream: 'account' }, source, { callback });
    await flush();

    expect(callback).toHaveBeenCalledWith(5);
  });

  it('does not read REST for a channel that opens while connected', async () => {
    const read = vi.fn(async (): Promise<[number]> => [5]);
    const manager = new StreamChannelManager({
      subscribeToConnectionState: (listener): (() => void) => {
        listener(WebSocketConnectionState.Connected);
        return () => undefined;
      },
    });

    manager.subscribe({ stream: 'account' }, createSource({ read }), {
      callback: vi.fn(),
    });
    await flush();

    expect(read).not.toHaveBeenCalled();
  });

  it('never lets a seed read overwrite a newer push', async () => {
    const manager = disconnected();
    let settle: (value: [number]) => void = () => undefined;
    const source = createSource({
      read: () =>
        new Promise<[number]>((resolve) => {
          settle = resolve;
        }),
    });
    const callback = vi.fn();

    manager.subscribe({ stream: 'account' }, source, { callback });
    source.emit(9);
    settle([1]);
    await flush();

    expect(callback.mock.calls).toStrictEqual([[9]]);
  });

  it('reads REST once per connection drop and never on a timer', async () => {
    vi.useFakeTimers();
    let setState: (state: WebSocketConnectionState) => void = () => undefined;
    const stopWatch = vi.fn();
    const manager = new StreamChannelManager({
      subscribeToConnectionState: (listener): (() => void) => {
        setState = listener;
        return stopWatch;
      },
    });
    const read = vi.fn(async (): Promise<[number]> => [2]);
    const source = createSource({ read });
    const callback = vi.fn();

    const leave = manager.subscribe({ stream: 'orders' }, source, { callback });
    setState(WebSocketConnectionState.Connected);
    await flush();
    expect(read).not.toHaveBeenCalled();

    setState(WebSocketConnectionState.Disconnected);
    await flush();
    expect(read).toHaveBeenCalledTimes(1);
    expect(callback).toHaveBeenCalledWith(2);
    expect(vi.getTimerCount()).toBe(0);

    setState(WebSocketConnectionState.Connecting);
    await flush();
    expect(read).toHaveBeenCalledTimes(1);

    leave();
    expect(stopWatch).toHaveBeenCalledTimes(1);
  });

  it('reopens a reopen-on-reconnect channel once when the connection returns', () => {
    let setState: (state: WebSocketConnectionState) => void = () => undefined;
    const manager = new StreamChannelManager({
      subscribeToConnectionState: (listener) => {
        setState = listener;
        return (): void => undefined;
      },
    });
    const book = createSource({ reopenOnReconnect: true });
    const account = createSource();
    manager.subscribe({ stream: 'book' }, book, { callback: vi.fn() });
    manager.subscribe({ stream: 'book' }, book, { callback: vi.fn() });
    manager.subscribe({ stream: 'account' }, account, { callback: vi.fn() });

    setState(WebSocketConnectionState.Connected);
    expect(book.opens).toBe(1);
    setState(WebSocketConnectionState.Disconnected);
    setState(WebSocketConnectionState.Connecting);
    setState(WebSocketConnectionState.Connected);
    setState(WebSocketConnectionState.Connected);

    expect(book.stops).toBe(1);
    expect(book.opens).toBe(2);
    expect(account.opens).toBe(1);
  });

  describe('a failed source', () => {
    const setup = (): {
      manager: StreamChannelManager;
      setState: (state: WebSocketConnectionState) => void;
    } => {
      let listener: (state: WebSocketConnectionState) => void = () => undefined;
      const manager = new StreamChannelManager({
        subscribeToConnectionState: (next): (() => void) => {
          listener = next;
          return () => undefined;
        },
      });
      return { manager, setState: (state): void => listener(state) };
    };

    it('is reopened by the channel with a bounded backoff, and its readers keep their subscription', () => {
      vi.useFakeTimers();
      const { manager } = setup();
      const source = createSource();
      const callback = vi.fn();
      const onError = vi.fn();
      manager.subscribe({ stream: 'book' }, source, { callback, onError });
      source.emit(1);

      source.fail(new Error('closed'));
      expect(manager.getLast({ stream: 'book' })).toStrictEqual([1]);
      vi.advanceTimersByTime(999);
      expect(source.opens).toBe(1);
      vi.advanceTimersByTime(1);
      expect(source.stops).toBe(1);
      expect(source.opens).toBe(2);
      source.emit(2);
      expect(callback.mock.calls).toStrictEqual([[1], [2]]);

      for (const delay of [2_000, 4_000, 8_000, 16_000]) {
        source.fail(new Error('closed'));
        vi.advanceTimersByTime(delay - 1);
        const { opens } = source;
        vi.advanceTimersByTime(1);
        expect(source.opens).toBe(opens + 1);
      }
      source.fail(new Error('closed'));
      vi.advanceTimersByTime(3_600_000);
      expect(source.opens).toBe(6);
      expect(vi.getTimerCount()).toBe(0);
      expect(onError).toHaveBeenCalledTimes(6);
    });

    it('skips retries when shouldRetry returns false and replays the error to late readers until a value arrives', async () => {
      vi.useFakeTimers();
      const { manager } = setup();
      const error = new Error('permanent');
      const source = createSource({
        shouldRetry: (reported) => reported !== error,
      });
      const first = vi.fn();
      manager.subscribe({ stream: 'book' }, source, {
        callback: vi.fn(),
        onError: first,
      });

      source.fail(error);
      await vi.advanceTimersByTimeAsync(3_600_000);
      expect(source.opens).toBe(1);
      expect(vi.getTimerCount()).toBe(0);
      expect(first).toHaveBeenCalledExactlyOnceWith(error);

      const late = vi.fn();
      manager.subscribe({ stream: 'book' }, source, {
        callback: vi.fn(),
        onError: late,
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(source.opens).toBe(1);
      expect(first).toHaveBeenCalledTimes(1);
      expect(late).toHaveBeenCalledExactlyOnceWith(error);

      // Once a value arrives, later readers get the value rather than the old error.
      source.emit(1);
      const recovered = vi.fn();
      const recoveredError = vi.fn();
      manager.subscribe({ stream: 'book' }, source, {
        callback: recovered,
        onError: recoveredError,
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(recovered).toHaveBeenCalledExactlyOnceWith(1);
      expect(recoveredError).not.toHaveBeenCalled();
    });

    it('reopens on reconnect, on reopenAll and for a new reader once its attempts are spent', () => {
      vi.useFakeTimers();
      const { manager, setState } = setup();
      const source = createSource();
      manager.subscribe({ stream: 'book' }, source, { callback: vi.fn() });
      const exhaust = (): void => {
        for (let attempt = 0; attempt < 6; attempt += 1) {
          source.fail(new Error('closed'));
          vi.advanceTimersByTime(30_000);
        }
      };

      exhaust();
      setState(WebSocketConnectionState.Connected);
      expect(source.opens).toBe(7);
      exhaust();
      manager.reopenAll();
      expect(source.opens).toBe(13);
      exhaust();
      const joined = vi.fn();
      manager.subscribe({ stream: 'book' }, source, { callback: joined });
      expect(source.opens).toBe(19);
      source.emit(8);
      expect(joined.mock.calls).toStrictEqual([[8]]);
    });

    it('keeps the pending retry and its backoff when a reader joins inside it', () => {
      vi.useFakeTimers();
      const { manager } = setup();
      const source = createSource();
      manager.subscribe({ stream: 'book' }, source, { callback: vi.fn() });
      source.fail(new Error('closed'));
      vi.advanceTimersByTime(1_000);
      source.fail(new Error('closed'));

      const leave = manager.subscribe({ stream: 'book' }, source, {
        callback: vi.fn(),
      });
      leave();
      manager.subscribe({ stream: 'book' }, source, { callback: vi.fn() });

      expect(source.opens).toBe(2);
      vi.advanceTimersByTime(1_999);
      expect(source.opens).toBe(2);
      vi.advanceTimersByTime(1);
      expect(source.opens).toBe(3);
      // The count went on: the next wait is the third.
      source.fail(new Error('closed'));
      vi.advanceTimersByTime(3_999);
      expect(source.opens).toBe(3);
      vi.advanceTimersByTime(1);
      expect(source.opens).toBe(4);
    });

    it('watches the connection again after a failed watch, and reopens a spent channel on reconnect', () => {
      vi.useFakeTimers();
      let listener: (state: WebSocketConnectionState) => void = () => undefined;
      const onError = vi.fn();
      const subscribeToConnectionState = vi
        .fn<(next: (state: WebSocketConnectionState) => void) => () => void>()
        .mockImplementationOnce(() => {
          throw new Error('no transport yet');
        })
        .mockImplementation((next): (() => void) => {
          listener = next;
          // A watcher may answer at once, while it is registered.
          next(WebSocketConnectionState.Connected);
          return () => undefined;
        });
      const manager = new StreamChannelManager({
        subscribeToConnectionState,
        onError,
      });
      const book = createSource();
      manager.subscribe({ stream: 'book' }, book, { callback: vi.fn() });
      expect(onError).toHaveBeenCalledWith(new Error('no transport yet'));

      manager.subscribe({ stream: 'trades' }, createSource(), {
        callback: vi.fn(),
      });
      expect(subscribeToConnectionState).toHaveBeenCalledTimes(2);

      for (let attempt = 0; attempt < 6; attempt += 1) {
        book.fail(new Error('closed'));
        vi.advanceTimersByTime(30_000);
      }
      expect(book.opens).toBe(6);
      listener(WebSocketConnectionState.Disconnected);
      listener(WebSocketConnectionState.Connected);
      expect(book.opens).toBe(7);
      // One watch: the answer during registration did not subscribe again.
      expect(subscribeToConnectionState).toHaveBeenCalledTimes(2);
    });

    /**
     * A manager whose first connection watch rebinds its channels to provider
     * `b` while it registers, then returns or throws; later watches register.
     *
     * @param first - What the first registration does after the rebind.
     * @returns The manager and its watch counts.
     */
    const rebindingWatch = (
      first: 'return' | 'throw',
    ): {
      manager: StreamChannelManager;
      counts: { registrations: number; stops: number };
    } => {
      const counts = { registrations: 0, stops: 0 };
      const holder: { manager?: StreamChannelManager } = {};
      const watch = (): (() => void) => {
        counts.registrations += 1;
        return (): void => {
          counts.stops += 1;
        };
      };
      const subscribeToConnectionState = vi
        .fn<
          (listener: (state: WebSocketConnectionState) => void) => () => void
        >()
        .mockImplementationOnce((listener) => {
          // Delivery during registration moves the channel to a new
          // provider, which watches the connection again.
          listener(WebSocketConnectionState.Connected);
          holder.manager?.rebind(
            (key) => key.providerId === 'b',
            (key) => ({ ...key, providerId: 'b' }),
          );
          const stop = watch();
          return first === 'return'
            ? stop
            : ((): never => {
                throw new Error('registration failed');
              })();
        })
        .mockImplementation(watch);
      holder.manager = new StreamChannelManager({
        subscribeToConnectionState,
        onError: vi.fn(),
      });
      return { manager: holder.manager, counts };
    };

    it('keeps the watch a rebind installs while the outer one registers, and stops the outer one', () => {
      const { manager, counts } = rebindingWatch('return');

      const leave = manager.subscribe(
        { stream: 'book', providerId: 'a' },
        createSource(),
        { callback: vi.fn() },
      );
      expect(counts).toStrictEqual({ registrations: 2, stops: 1 });

      leave();
      expect(counts).toStrictEqual({ registrations: 2, stops: 2 });
    });

    it('keeps the watch a rebind installs when the outer registration then throws', () => {
      const { manager, counts } = rebindingWatch('throw');

      const leave = manager.subscribe(
        { stream: 'book', providerId: 'a' },
        createSource(),
        { callback: vi.fn() },
      );
      leave();

      // The outer one threw after counting itself, with nothing to stop.
      expect(counts).toStrictEqual({ registrations: 2, stops: 1 });
    });

    it('moves with a rebind', () => {
      vi.useFakeTimers();
      const { manager } = setup();
      const source = createSource();
      const callback = vi.fn();
      const onReset = vi.fn();
      manager.subscribe({ stream: 'feeRates', accountId: 'a' }, source, {
        callback,
        onReset,
      });
      source.emit(1);
      source.fail(new Error('read failed'));

      manager.rebind(
        (key) => key.accountId === 'b',
        (key) => ({ ...key, accountId: 'b' }),
      );

      expect(onReset).toHaveBeenCalledTimes(1);
      expect(source.opens).toBe(2);
      source.emit(2);
      expect(callback.mock.calls).toStrictEqual([[1], [2]]);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('is heard until its retry, which a delivery does not cancel: another part of it may have failed', () => {
      vi.useFakeTimers();
      const { manager } = setup();
      const source = createSource();
      const callback = vi.fn();
      manager.subscribe({ stream: 'positions' }, source, { callback });

      source.fail(new Error('one part timed out'));
      source.emit(1);
      source.emit(2);
      expect(callback.mock.calls).toStrictEqual([[1], [2]]);
      vi.advanceTimersByTime(1_000);

      expect(source.opens).toBe(2);
      expect(manager.getLast({ stream: 'positions' })).toStrictEqual([2]);
      vi.advanceTimersByTime(60_000);
      expect(source.opens).toBe(2);
    });

    it('stays attached once its attempts are spent, and is heard if it recovers', () => {
      vi.useFakeTimers();
      const { manager } = setup();
      const source = createSource();
      const callback = vi.fn();
      manager.subscribe({ stream: 'feeRates' }, source, { callback });
      for (let attempt = 0; attempt < 6; attempt += 1) {
        source.fail(new Error('offline'));
        vi.advanceTimersByTime(30_000);
      }
      const { stops } = source;
      vi.advanceTimersByTime(3_600_000);
      expect(source.stops).toBe(stops);

      source.emit(1);
      expect(callback.mock.calls).toStrictEqual([[1]]);
    });

    it('is only told to the readers when it is a report', () => {
      vi.useFakeTimers();
      const { manager } = setup();
      const callback = vi.fn();
      const onError = vi.fn();
      const open = vi.fn<StreamChannelSource<[number]>['open']>(() => vi.fn());
      manager.subscribe<[number]>(
        { stream: 'chaseOrderLists' },
        { open },
        { callback, onError },
      );
      const [emit, , , report] = open.mock.calls[0];

      report(new Error('read failed'), 'lighter');
      emit(1);

      expect(onError.mock.calls).toStrictEqual([
        [new Error('read failed'), 'lighter'],
      ]);
      expect(callback.mock.calls).toStrictEqual([[1]]);
      expect(vi.getTimerCount()).toBe(0);
      manager.reopenAll();
      report(new Error('late'));
      expect(onError).toHaveBeenCalledTimes(1);
    });

    it('stops retrying when its last reader leaves', () => {
      vi.useFakeTimers();
      const { manager } = setup();
      const source = createSource();
      const leave = manager.subscribe({ stream: 'book' }, source, {
        callback: vi.fn(),
      });

      source.fail(new Error('closed'));
      leave();
      vi.advanceTimersByTime(60_000);

      expect(source.opens).toBe(1);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('is never heard again after it stopped', () => {
      const { manager } = setup();
      const emits: ((value: number) => void)[] = [];
      const fails: ((error: Error) => void)[] = [];
      const callback = vi.fn();
      const onError = vi.fn();
      manager.subscribe<[number]>(
        { stream: 'book' },
        {
          open: (emit, fail): (() => void) => {
            emits.push(emit);
            fails.push(fail);
            return () => undefined;
          },
        },
        { callback, onError },
      );

      manager.reopenAll();
      emits[0](1);
      fails[0](new Error('late'));
      emits[1](2);

      expect(callback.mock.calls).toStrictEqual([[2]]);
      expect(onError).not.toHaveBeenCalled();
      expect(emits).toHaveLength(2);
    });
  });

  describe('delta streams', () => {
    const mergeSource = (
      options: Partial<StreamChannelSource<[Record<string, number>]>> = {},
    ): StreamChannelSource<[Record<string, number>]> & {
      emit: (value: Record<string, number>) => void;
    } => {
      const source = {
        reduce: (
          held: [Record<string, number>] | undefined,
          [next]: [Record<string, number>],
        ): [Record<string, number>] => [{ ...held?.[0], ...next }],
        delivery: 'merge' as const,
        ...options,
        emit: (_value: Record<string, number>): void => undefined,
        open(emit: (value: Record<string, number>) => void): () => void {
          source.emit = emit;
          return () => undefined;
        },
      };
      return source;
    };

    it('keeps every symbol for a throttled reader, a late reader and getLast', async () => {
      vi.useFakeTimers();
      const manager = new StreamChannelManager();
      const source = mergeSource();
      const throttled = vi.fn();
      manager.subscribe({ stream: 'prices' }, source, {
        callback: throttled,
        throttleMs: 1_000,
      });

      source.emit({ BTC: 1 });
      source.emit({ ETH: 2 });
      source.emit({ SOL: 3 });
      vi.advanceTimersByTime(1_000);
      const late = vi.fn();
      manager.subscribe({ stream: 'prices' }, source, { callback: late });
      await flush();

      expect(throttled.mock.calls).toStrictEqual([
        [{ BTC: 1 }],
        [{ ETH: 2, SOL: 3 }],
      ]);
      expect(late.mock.calls).toStrictEqual([[{ BTC: 1, ETH: 2, SOL: 3 }]]);
      expect(manager.getLast({ stream: 'prices' })).toStrictEqual([
        { BTC: 1, ETH: 2, SOL: 3 },
      ]);
    });

    it('merges what arrived during a pause', () => {
      const manager = new StreamChannelManager();
      const source = mergeSource();
      const callback = vi.fn();
      manager.subscribe({ stream: 'prices' }, source, { callback });

      const release = manager.pause('prices');
      source.emit({ BTC: 1 });
      source.emit({ ETH: 2 });
      release();

      expect(callback.mock.calls).toStrictEqual([[{ BTC: 1, ETH: 2 }]]);
    });

    it('gives a reader that joins during a pause each event once', async () => {
      const manager = new StreamChannelManager();
      const sum = vi.fn<NonNullable<StreamChannelSource<[number]>['reduce']>>();
      sum
        .mockReturnValueOnce([1])
        .mockReturnValueOnce([11])
        .mockReturnValueOnce([111]);
      const source = createSource({ delivery: 'queue', reduce: sum });
      const early = vi.fn();
      const joined = vi.fn();
      manager.subscribe({ stream: 'orderFills' }, source, { callback: early });
      source.emit(1);

      const release = manager.pause('orderFills');
      source.emit(10);
      manager.subscribe({ stream: 'orderFills' }, source, { callback: joined });
      await flush();
      source.emit(100);
      expect(joined).not.toHaveBeenCalled();
      release();

      // The kept value already holds both events.
      expect(joined.mock.calls).toStrictEqual([[111]]);
      expect(early.mock.calls).toStrictEqual([[1], [10], [100]]);
    });

    it('queues events for a throttled or paused reader instead of dropping them', () => {
      vi.useFakeTimers();
      const manager = new StreamChannelManager();
      const source = createSource({ delivery: 'queue', replay: false });
      const callback = vi.fn();
      manager.subscribe({ stream: 'orderFills' }, source, {
        callback,
        throttleMs: 1_000,
      });

      source.emit(1);
      source.emit(2);
      source.emit(3);
      vi.advanceTimersByTime(1_000);
      expect(callback.mock.calls).toStrictEqual([[1], [2], [3]]);

      const release = manager.pause('orderFills');
      source.emit(4);
      source.emit(5);
      release();
      expect(callback.mock.calls).toStrictEqual([[1], [2], [3], [4], [5]]);
    });
  });

  it('isolates a throwing subscriber', () => {
    const onError = vi.fn();
    const manager = new StreamChannelManager({ onError });
    const source = createSource();
    const healthy = vi.fn();
    manager.subscribe({ stream: 'prices' }, source, {
      callback: (_value: number) => {
        throw new Error('render failed');
      },
    });
    manager.subscribe({ stream: 'prices' }, source, { callback: healthy });

    source.emit(1);

    expect(healthy).toHaveBeenCalledWith(1);
    expect(onError).toHaveBeenCalledWith(new Error('render failed'), {
      stream: 'prices',
    });
  });

  it('stops every channel on clear', () => {
    const manager = new StreamChannelManager();
    const source = createSource();
    const callback = vi.fn();
    const leave = manager.subscribe({ stream: 'prices' }, source, { callback });

    manager.clear();
    source.emit(1);
    leave();

    expect(source.stops).toBe(1);
    expect(callback).not.toHaveBeenCalled();
    expect(manager.size).toBe(0);
  });

  describe('rebind', () => {
    it('moves a stale channel to its next key, resets its readers and reopens it', () => {
      const manager = new StreamChannelManager();
      const source = createSource();
      const callback = vi.fn();
      const onReset = vi.fn();
      const leave = manager.subscribe(
        { stream: 'positions', accountId: 'a' },
        source,
        {
          callback,
          onReset,
        },
      );
      source.emit(1);

      manager.rebind(
        (key) => key.accountId === 'b',
        (key) => ({ ...key, accountId: 'b' }),
      );

      expect(source.stops).toBe(1);
      expect(source.opens).toBe(2);
      expect(onReset).toHaveBeenCalledTimes(1);
      expect(
        manager.getLast({ stream: 'positions', accountId: 'a' }),
      ).toBeUndefined();
      expect(
        manager.getLast({ stream: 'positions', accountId: 'b' }),
      ).toBeUndefined();
      source.emit(2);
      expect(callback.mock.calls).toStrictEqual([[1], [2]]);
      expect(
        manager.getLast({ stream: 'positions', accountId: 'b' }),
      ).toStrictEqual([2]);

      leave();
      expect(source.stops).toBe(2);
      expect(manager.size).toBe(0);
    });

    it('merges readers into a channel already open on the next key', async () => {
      const manager = new StreamChannelManager();
      const stale = createSource();
      const current = createSource();
      const moved = vi.fn();
      const leaveMoved = manager.subscribe(
        { stream: 'prices', providerId: '1' },
        stale,
        {
          callback: moved,
        },
      );
      const leaveCurrent = manager.subscribe(
        { stream: 'prices', providerId: '2' },
        current,
        { callback: vi.fn() },
      );
      current.emit(5);

      manager.rebind(
        (key) => key.providerId === '2',
        (key) => ({ ...key, providerId: '2' }),
      );
      await flush();

      expect(stale.stops).toBe(1);
      expect(current.opens).toBe(1);
      expect(manager.size).toBe(1);
      expect(moved).toHaveBeenLastCalledWith(5);
      leaveCurrent();
      expect(current.stops).toBe(0);
      leaveMoved();
      expect(current.stops).toBe(1);
    });

    it('stops every stale source before it starts any, and restarts the ones that share their state', () => {
      const manager = new StreamChannelManager();
      const log: string[] = [];
      const source = (name: string): StreamChannelSource<[number]> => ({
        open: () => {
          log.push(`open ${name}`);
          return () => {
            log.push(`stop ${name}`);
          };
        },
      });
      for (const stream of ['explicit', 'positions', 'orders', 'book']) {
        manager.subscribe({ stream, accountId: 'a' }, source(stream), {
          callback: vi.fn(),
        });
      }
      log.length = 0;

      manager.rebind(
        (key) => ['explicit', 'book'].includes(key.stream),
        (key) => ({ ...key, accountId: 'b' }),
        {
          restart: (key) => key.stream === 'explicit',
          onStopped: () => log.push('stopped'),
        },
      );

      expect(log).toStrictEqual([
        'stop positions',
        'stop orders',
        'stop explicit',
        'stopped',
        'open positions',
        'open orders',
        'open explicit',
      ]);
    });

    it('keeps watching the connection when a reader leaves during its reset', () => {
      let setState: (state: WebSocketConnectionState) => void = () => undefined;
      const stopWatch = vi.fn();
      const manager = new StreamChannelManager({
        subscribeToConnectionState: (listener): (() => void) => {
          setState = listener;
          return stopWatch;
        },
      });
      const leaving = createSource();
      const staying = createSource({ reopenOnReconnect: true });
      const leave: () => void = manager.subscribe(
        { stream: 'orders', accountId: 'a' },
        leaving,
        { callback: vi.fn(), onReset: () => leave() },
      );
      manager.subscribe({ stream: 'positions', accountId: 'a' }, staying, {
        callback: vi.fn(),
      });
      setState(WebSocketConnectionState.Connected);
      leaving.emit(1);

      manager.rebind(
        (key) => key.accountId === 'b',
        (key) => ({ ...key, accountId: 'b' }),
      );
      expect(manager.size).toBe(1);
      const { opens } = staying;
      setState(WebSocketConnectionState.Connected);
      setState(WebSocketConnectionState.Disconnected);
      setState(WebSocketConnectionState.Connected);

      expect(staying.opens).toBe(opens + 1);
    });

    it('keeps a connection drop across an account move, and seeds what moved', async () => {
      let setState: (state: WebSocketConnectionState) => void = () => undefined;
      const manager = new StreamChannelManager({
        subscribeToConnectionState: (listener): (() => void) => {
          setState = listener;
          return () => undefined;
        },
      });
      const book = createSource({ reopenOnReconnect: true });
      const read = vi.fn().mockResolvedValue([7]);
      const positions = createSource({ read });
      const callback = vi.fn();
      manager.subscribe({ stream: 'book', accountId: 'b' }, book, {
        callback: vi.fn(),
      });
      manager.subscribe({ stream: 'positions', accountId: 'a' }, positions, {
        callback,
      });
      setState(WebSocketConnectionState.Connected);
      setState(WebSocketConnectionState.Disconnected);
      await flush();
      read.mockClear();
      callback.mockClear();

      manager.rebind(
        (key) => key.accountId === 'b',
        (key) => ({ ...key, accountId: 'b' }),
      );
      await flush();

      expect(read).toHaveBeenCalledTimes(1);
      expect(callback.mock.calls).toStrictEqual([[7]]);
      setState(WebSocketConnectionState.Connected);
      expect(book.opens).toBe(2);
    });

    it('leaves current channels untouched and skips the reset when there was no value', () => {
      const manager = new StreamChannelManager();
      const current = createSource();
      const empty = createSource();
      const onReset = vi.fn();
      manager.subscribe({ stream: 'prices', providerId: '2' }, current, {
        callback: vi.fn(),
      });
      manager.subscribe({ stream: 'orders', providerId: '1' }, empty, {
        callback: vi.fn(),
        onReset,
      });

      manager.rebind(
        (key) => key.providerId === '2',
        (key) => ({ ...key, providerId: '2' }),
      );

      expect(current.opens).toBe(1);
      expect(current.stops).toBe(0);
      expect(empty.opens).toBe(2);
      expect(onReset).not.toHaveBeenCalled();
    });
  });

  describe('pause', () => {
    it('keeps the latest value while paused and delivers it once on release', () => {
      const manager = new StreamChannelManager();
      const source = createSource();
      const callback = vi.fn();
      manager.subscribe({ stream: 'orders' }, source, { callback });
      const prices = createSource();
      const priceCallback = vi.fn();
      manager.subscribe({ stream: 'prices' }, prices, {
        callback: priceCallback,
      });

      const release = manager.pause('orders');
      source.emit(1);
      source.emit(2);
      prices.emit(9);

      expect(callback).not.toHaveBeenCalled();
      expect(priceCallback).toHaveBeenCalledWith(9);
      expect(manager.getLast({ stream: 'orders' })).toStrictEqual([2]);

      release();
      release();
      expect(callback.mock.calls).toStrictEqual([[2]]);
      source.emit(3);
      expect(callback).toHaveBeenLastCalledWith(3);
    });

    it('flushes only when the last of nested pauses is released', () => {
      const manager = new StreamChannelManager();
      const source = createSource();
      const callback = vi.fn();
      manager.subscribe({ stream: 'orders' }, source, { callback });

      const outer = manager.pause('orders');
      const inner = manager.pause('orders');
      source.emit(1);
      inner();
      expect(callback).not.toHaveBeenCalled();
      outer();
      expect(callback.mock.calls).toStrictEqual([[1]]);
    });

    it('delivers nothing on release when no value arrived while paused', () => {
      const manager = new StreamChannelManager();
      const source = createSource();
      const callback = vi.fn();
      manager.subscribe({ stream: 'orders' }, source, { callback });
      source.emit(1);

      manager.pause('orders')();

      expect(callback.mock.calls).toStrictEqual([[1]]);
    });

    it('drops a pending throttled delivery and sends the latest value on release', () => {
      vi.useFakeTimers();
      const manager = new StreamChannelManager();
      const source = createSource();
      const callback = vi.fn();
      manager.subscribe({ stream: 'orders' }, source, {
        callback,
        throttleMs: 1_000,
      });
      source.emit(1);
      source.emit(2);

      const release = manager.pause('orders');
      source.emit(3);
      vi.advanceTimersByTime(1_000);
      expect(callback.mock.calls).toStrictEqual([[1]]);

      release();
      vi.advanceTimersByTime(1_000);
      expect(callback.mock.calls).toStrictEqual([[1], [3]]);
    });
  });

  it('sends a throttled value that came due during a pause on release', () => {
    vi.useFakeTimers();
    const manager = new StreamChannelManager();
    const source = createSource();
    const callback = vi.fn();
    manager.subscribe({ stream: 'orders' }, source, {
      callback,
      throttleMs: 1_000,
    });
    source.emit(1);
    source.emit(2);

    const release = manager.pause('orders');
    vi.advanceTimersByTime(1_000);
    release();

    expect(callback.mock.calls).toStrictEqual([[1], [2]]);
  });

  it('reopens every open source on reopenAll and keeps readers and the last value', () => {
    const manager = new StreamChannelManager();
    const source = createSource();
    const callback = vi.fn();
    manager.subscribe({ stream: 'prices' }, source, { callback });
    source.emit(1);

    manager.reopenAll();

    expect(source.stops).toBe(1);
    expect(source.opens).toBe(2);
    expect(manager.getLast({ stream: 'prices' })).toStrictEqual([1]);
    source.emit(2);
    expect(callback).toHaveBeenLastCalledWith(2);
  });

  it('drops cached replay on clearReplay without notifying existing readers and preserves onReset on rebind', async () => {
    const manager = new StreamChannelManager();
    const source = createSource();
    const first = vi.fn();
    const firstReset = vi.fn();
    manager.subscribe({ stream: 'orders', accountId: 'a' }, source, {
      callback: first,
      onReset: firstReset,
    });
    source.emit(1);
    expect(first).toHaveBeenCalledTimes(1);
    expect(manager.getLast({ stream: 'orders', accountId: 'a' })).toStrictEqual(
      [1],
    );

    const staleClearReplay = source.clearReplay;
    source.clearReplay();

    // Existing reader is NOT called, getLast is cleared, and a late joiner
    // receives nothing until the next live emission.
    expect(first).toHaveBeenCalledTimes(1);
    expect(
      manager.getLast({ stream: 'orders', accountId: 'a' }),
    ).toBeUndefined();

    const second = vi.fn();
    manager.subscribe({ stream: 'orders', accountId: 'a' }, source, {
      callback: second,
    });
    await flush();
    expect(second).not.toHaveBeenCalled();

    // Moving the channel still notifies readers that already held a prior value.
    manager.rebind(
      () => false,
      (key) => ({ ...key, accountId: 'b' }),
    );
    expect(firstReset).toHaveBeenCalledTimes(1);

    // A stale clearReplay captured before the rebind must not clear the new value.
    source.emit(2);
    staleClearReplay();
    expect(manager.getLast({ stream: 'orders', accountId: 'b' })).toStrictEqual(
      [2],
    );
    expect(first).toHaveBeenLastCalledWith(2);
    expect(second).toHaveBeenLastCalledWith(2);
  });
});
