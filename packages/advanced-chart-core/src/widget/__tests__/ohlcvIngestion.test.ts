import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';

import {
  _resetStateForTests,
  doesLegendOwnLayoutSettle,
  getCurrentResolution,
  getOhlcvData,
  getOhlcvGeneration,
  getOhlcvPagination,
  getRnBackedPagination,
  getVisibleFromMs,
  registerRealtimeCallback,
  registerStudy,
  setChartReady,
  setWidget,
} from '../../core/state.js';
import type {
  OHLCVBar,
  TVActiveChart,
  TVChartingLibraryWidget,
} from '../../core/types.js';
import {
  isLegendOverlayEnabled,
  requestLegendRealtimeRefresh,
} from '../../features/indicators/legend.js';
import {
  _resetOhlcvIngestionForTests,
  applyInitialVisibleRange,
  handleRealtimeUpdate,
  handleSetOHLCVData,
  isBoundedIntervalWindowActive,
  onFirstOhlcvData,
} from '../ohlcvIngestion.js';

vi.mock('../../features/indicators/legend.js', () => ({
  isLegendOverlayEnabled: vi.fn(() => false),
  requestLegendRealtimeRefresh: vi.fn(),
}));

const bar = (time: number, close = 1): OHLCVBar => ({
  time,
  open: 1,
  high: 1,
  low: 1,
  close,
  volume: 0,
});

const oneMinuteApart = (count: number, start = 0): OHLCVBar[] =>
  Array.from({ length: count }, (_, i) => bar(start + i * 60_000));

/** Shape of the bridge messages these tests inspect. */
type PostedMessage = { type: string; payload: { message: string } };

describe('handleSetOHLCVData', () => {
  beforeEach(() => {
    _resetStateForTests();
    _resetOhlcvIngestionForTests();
    delete window.ReactNativeWebView;
  });

  it('no-ops when payload is empty', () => {
    handleSetOHLCVData({ data: [] });
    expect(getOhlcvData()).toHaveLength(0);
    expect(getOhlcvGeneration()).toBe(0);
  });

  it('replaces ohlcvData, bumps generation, sets pagination', () => {
    const data = oneMinuteApart(3);
    handleSetOHLCVData({
      data,
      pagination: {
        nextCursor: 'c',
        hasMore: true,
        assetId: 'a',
        vsCurrency: 'usd',
      },
    });
    expect(getOhlcvData()).toBe(data);
    expect(getOhlcvGeneration()).toBe(1);
    expect(getOhlcvPagination().nextCursor).toBe('c');
  });

  it('clears pagination when payload has none', () => {
    handleSetOHLCVData({ data: oneMinuteApart(2) });
    expect(getOhlcvPagination().nextCursor).toBeNull();
  });

  it('stores visibleFromMs from the payload', () => {
    handleSetOHLCVData({
      data: oneMinuteApart(2),
      visibleFromMs: 1_700_000_000_000,
    });
    expect(getVisibleFromMs()).toBe(1_700_000_000_000);
  });

  it('detects resolution from the bar spacing', () => {
    handleSetOHLCVData({ data: oneMinuteApart(5) }); // 60s spacing → "1"
    expect(getCurrentResolution()).toBe('1');
  });

  it('fires the first-data callback exactly once when no widget exists', () => {
    const callback = vi.fn();
    onFirstOhlcvData(callback);
    handleSetOHLCVData({ data: oneMinuteApart(2) });
    handleSetOHLCVData({ data: oneMinuteApart(3) });
    expect(callback).toHaveBeenCalledTimes(1);
  });

  it('calls chart.resetData when widget is ready and resolution unchanged', () => {
    const resetData = vi.fn();
    const setResolution = vi.fn();
    const onDataLoaded = vi
      .fn()
      .mockReturnValue({ subscribe: vi.fn(), unsubscribe: vi.fn() });
    const getTimeScale = vi.fn().mockReturnValue({ setRightOffset: vi.fn() });
    const chart = {
      resetData,
      setResolution,
      onDataLoaded,
      getTimeScale,
    } as unknown as TVActiveChart;

    handleSetOHLCVData({ data: oneMinuteApart(2) });
    setWidget({
      activeChart: () => chart,
    } as unknown as TVChartingLibraryWidget);
    setChartReady(true);
    handleSetOHLCVData({ data: oneMinuteApart(2) });

    expect(resetData).toHaveBeenCalled();
    expect(setResolution).not.toHaveBeenCalled();
  });

  it('calls setResolution when the detected resolution changes', () => {
    const resetData = vi.fn();
    let setResCb: () => void = () => undefined;
    const setResolution = vi.fn<TVActiveChart['setResolution']>(
      (_res, callback) => {
        setResCb = callback;
      },
    );
    const onDataLoaded = vi
      .fn()
      .mockReturnValue({ subscribe: vi.fn(), unsubscribe: vi.fn() });
    const getTimeScale = vi.fn().mockReturnValue({ setRightOffset: vi.fn() });
    const chart = {
      resetData,
      setResolution,
      onDataLoaded,
      getTimeScale,
    } as unknown as TVActiveChart;

    // First batch primes resolution at "1" (60s spacing).
    handleSetOHLCVData({ data: oneMinuteApart(2) });
    setWidget({
      activeChart: () => chart,
    } as unknown as TVChartingLibraryWidget);
    setChartReady(true);
    // Second batch is 5-minute spacing.
    handleSetOHLCVData({
      data: Array.from({ length: 3 }, (_, i) => bar(i * 300_000)),
    });
    expect(setResolution).toHaveBeenCalledWith('5', expect.any(Function));
    // resetData is NOT called on the resolution-change path; TV handles it
    // naturally via setResolution + getBars.
    expect(resetData).not.toHaveBeenCalled();
    setResCb();
    expect(resetData).not.toHaveBeenCalled();
    // Callback runs applyVisibleRange → setRightOffset
    expect(getTimeScale).toHaveBeenCalled();
  });

  it('ignores stale setResolution callback when a newer interval arrives', () => {
    const resetData = vi.fn();
    const setResCbs: (() => void)[] = [];
    const setResolution = vi
      .fn()
      .mockImplementation((_res: string, callback: () => void) => {
        setResCbs.push(callback);
      });
    const onDataLoaded = vi
      .fn()
      .mockReturnValue({ subscribe: vi.fn(), unsubscribe: vi.fn() });
    const getTimeScale = vi.fn().mockReturnValue({ setRightOffset: vi.fn() });
    const chart = {
      resetData,
      setResolution,
      onDataLoaded,
      getTimeScale,
    } as unknown as TVActiveChart;

    handleSetOHLCVData({ data: oneMinuteApart(2) });
    setWidget({
      activeChart: () => chart,
    } as unknown as TVChartingLibraryWidget);
    setChartReady(true);

    // Switch to 5m
    handleSetOHLCVData({
      data: Array.from({ length: 3 }, (_, i) => bar(i * 300_000)),
    });
    // Switch again to 15m before first callback fires
    handleSetOHLCVData({
      data: Array.from({ length: 3 }, (_, i) => bar(i * 900_000)),
    });

    expect(setResCbs).toHaveLength(2);

    // Fire the stale 5m callback — should be ignored (no side-effects)
    setResCbs[0]();
    expect(getTimeScale).not.toHaveBeenCalled();

    // Fire the current 15m callback — should proceed
    setResCbs[1]();
    expect(getTimeScale).toHaveBeenCalled();
  });

  it('calls widget.resetCache before resetData on same-resolution reload', () => {
    const resetCache = vi.fn();
    const resetData = vi.fn();
    const chart = {
      resetData,
      setResolution: vi.fn(),
      onDataLoaded: vi
        .fn()
        .mockReturnValue({ subscribe: vi.fn(), unsubscribe: vi.fn() }),
      getTimeScale: vi.fn().mockReturnValue({ setRightOffset: vi.fn() }),
    } as unknown as TVActiveChart;

    handleSetOHLCVData({ data: oneMinuteApart(3) });
    const widget = {
      activeChart: () => chart,
      resetCache,
    } as unknown as TVChartingLibraryWidget;
    setWidget(widget);
    setChartReady(true);

    handleSetOHLCVData({ data: oneMinuteApart(3) });

    expect(resetCache).toHaveBeenCalled();
    expect(resetData).toHaveBeenCalled();
    const resetCacheOrder = resetCache.mock.invocationCallOrder[0];
    const resetDataOrder = resetData.mock.invocationCallOrder[0];
    expect(resetCacheOrder).toBeLessThan(resetDataOrder);
  });

  it('calls widget.resetCache before setResolution on a resolution change', () => {
    const resetCache = vi.fn();
    const setResolution = vi.fn();
    const chart = {
      resetData: vi.fn(),
      setResolution,
      onDataLoaded: vi
        .fn()
        .mockReturnValue({ subscribe: vi.fn(), unsubscribe: vi.fn() }),
      getTimeScale: vi.fn().mockReturnValue({ setRightOffset: vi.fn() }),
    } as unknown as TVActiveChart;

    handleSetOHLCVData({ data: oneMinuteApart(3) });
    setWidget({
      activeChart: () => chart,
      resetCache,
    } as unknown as TVChartingLibraryWidget);
    setChartReady(true);

    handleSetOHLCVData({
      data: Array.from({ length: 3 }, (_, i) => bar(i * 300_000)),
    });

    expect(resetCache).toHaveBeenCalledTimes(1);
    expect(setResolution).toHaveBeenCalledWith('5', expect.any(Function));
    expect(resetCache.mock.invocationCallOrder[0]).toBeLessThan(
      setResolution.mock.invocationCallOrder[0],
    );
  });

  describe('explicit resolution', () => {
    // Low-liquidity 5m series: missing candles make the median gap 3m.
    const irregularFiveMinute = [0, 180_000, 360_000, 540_000, 840_000].map(
      (time) => bar(time),
    );

    it('uses the explicit resolution over irregular bar spacing', () => {
      handleSetOHLCVData({ data: irregularFiveMinute, resolution: '5' });
      expect(getCurrentResolution()).toBe('5');
    });

    it('uses the explicit resolution for the first load (widget interval)', () => {
      const callback = vi.fn(() => {
        // initChart reads getCurrentResolution() as the widget `interval`.
        expect(getCurrentResolution()).toBe('5');
      });
      onFirstOhlcvData(callback);
      handleSetOHLCVData({ data: irregularFiveMinute, resolution: '5' });
      expect(callback).toHaveBeenCalledTimes(1);
    });

    it('switches resolution in place to the explicit resolution', () => {
      const resetData = vi.fn();
      const setResolution = vi.fn();
      const chart = {
        resetData,
        setResolution,
        onDataLoaded: vi
          .fn()
          .mockReturnValue({ subscribe: vi.fn(), unsubscribe: vi.fn() }),
        getTimeScale: vi.fn().mockReturnValue({ setRightOffset: vi.fn() }),
      } as unknown as TVActiveChart;

      handleSetOHLCVData({ data: oneMinuteApart(3), resolution: '1' });
      setWidget({
        activeChart: () => chart,
      } as unknown as TVChartingLibraryWidget);
      setChartReady(true);
      handleSetOHLCVData({ data: irregularFiveMinute, resolution: '5' });

      expect(setResolution).toHaveBeenCalledWith('5', expect.any(Function));
      expect(resetData).not.toHaveBeenCalled();
    });
  });
});

describe('handleRealtimeUpdate', () => {
  beforeEach(() => {
    _resetStateForTests();
  });

  it('appends a new bar when its time is newer than the last bar', () => {
    handleSetOHLCVData({ data: oneMinuteApart(1) });
    handleRealtimeUpdate({ bar: bar(60_000) });
    expect(getOhlcvData()).toHaveLength(2);
  });

  it('replaces the last bar when times match (in-progress tick)', () => {
    handleSetOHLCVData({ data: oneMinuteApart(1) });
    handleRealtimeUpdate({ bar: bar(0, 99) });
    expect(getOhlcvData()).toHaveLength(1);
    expect(getOhlcvData()[0].close).toBe(99);
  });

  it('drops a bar older than the last stored bar', () => {
    const tick = vi.fn();
    registerRealtimeCallback('guid-1', tick, '1');
    // Last stored bar is 13:52-style; a late 13:00-style bar arrives.
    handleSetOHLCVData({ data: oneMinuteApart(53) });
    const lastTime = getOhlcvData().at(-1)?.time;

    handleRealtimeUpdate({ bar: bar(0, 42) });

    expect(getOhlcvData()).toHaveLength(53);
    expect(getOhlcvData().at(-1)?.time).toBe(lastTime);
    expect(getOhlcvData()[0].close).toBe(1);
    expect(tick).not.toHaveBeenCalled();
  });

  it('accepts bars into an empty series', () => {
    handleRealtimeUpdate({ bar: bar(0) });
    expect(getOhlcvData()).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// applyVisibleRange
// ---------------------------------------------------------------------------
describe('applyVisibleRange', () => {
  beforeEach(() => {
    _resetStateForTests();
    _resetOhlcvIngestionForTests();
    delete window.ReactNativeWebView;
  });

  it('calls setVisibleRange after onDataLoaded fires when visibleFromMs is set', () => {
    let subscribedCb: (() => void) | undefined;
    const unsubscribe = vi.fn();
    const onDataLoaded = vi.fn().mockReturnValue({
      subscribe: vi.fn((_scope: unknown, callback: () => void) => {
        subscribedCb = callback;
      }),
      unsubscribe,
    });
    const setVisibleRange = vi.fn<TVActiveChart['setVisibleRange']>();
    const setRightOffset = vi.fn();
    const getTimeScale = vi.fn().mockReturnValue({ setRightOffset });
    const chart = {
      resetData: vi.fn(),
      setResolution: vi.fn(),
      onDataLoaded,
      getTimeScale,
      setVisibleRange,
      getPanes: vi.fn().mockReturnValue([]),
    } as unknown as TVActiveChart;

    // Prime resolution with first batch.
    handleSetOHLCVData({ data: oneMinuteApart(3) });

    setWidget({
      activeChart: () => chart,
    } as unknown as TVChartingLibraryWidget);
    setChartReady(true);

    // Second batch with visibleFromMs triggers the onDataLoaded path.
    handleSetOHLCVData({
      data: oneMinuteApart(3),
      visibleFromMs: 1_700_000_000_000,
    });

    expect(onDataLoaded).toHaveBeenCalled();
    expect(subscribedCb).toBeDefined();
    expect(setVisibleRange).not.toHaveBeenCalled();

    // Simulate TV firing onDataLoaded.
    expect(subscribedCb).toBeDefined();
    if (subscribedCb) {
      subscribedCb();
    }

    expect(setVisibleRange).toHaveBeenCalledTimes(1);
    const [range, options] = setVisibleRange.mock.calls[0];
    expect(range.from).toBe(Math.floor(1_700_000_000_000 / 1000));
    expect(range.to).toBeGreaterThan(0);
    expect(options).toStrictEqual({ percentRightMargin: 0 });
  });

  it('unsubscribes from onDataLoaded once loaded', () => {
    const unsubscribeFn = vi.fn();
    let subscribedCb: (() => void) | undefined;
    const onDataLoaded = vi.fn().mockReturnValue({
      subscribe: vi.fn((_scope: unknown, callback: () => void) => {
        subscribedCb = callback;
      }),
      unsubscribe: unsubscribeFn,
    });
    const chart = {
      resetData: vi.fn(),
      setResolution: vi.fn(),
      onDataLoaded,
      getTimeScale: vi.fn().mockReturnValue({ setRightOffset: vi.fn() }),
      setVisibleRange: vi.fn(),
      getPanes: vi.fn().mockReturnValue([]),
    } as unknown as TVActiveChart;

    handleSetOHLCVData({ data: oneMinuteApart(3) });
    setWidget({
      activeChart: () => chart,
    } as unknown as TVChartingLibraryWidget);
    setChartReady(true);
    handleSetOHLCVData({ data: oneMinuteApart(3), visibleFromMs: 100_000 });

    expect(subscribedCb).toBeDefined();
    if (subscribedCb) {
      subscribedCb();
    }
    expect(unsubscribeFn).toHaveBeenCalledWith(null, subscribedCb);
  });

  it('skips setVisibleRange when generation changed between subscribe and load', () => {
    let subscribedCb: (() => void) | undefined;
    const onDataLoaded = vi.fn().mockReturnValue({
      subscribe: vi.fn((_scope: unknown, callback: () => void) => {
        subscribedCb = callback;
      }),
      unsubscribe: vi.fn(),
    });
    const setVisibleRange = vi.fn();
    const chart = {
      resetData: vi.fn(),
      setResolution: vi.fn(),
      onDataLoaded,
      getTimeScale: vi.fn().mockReturnValue({ setRightOffset: vi.fn() }),
      setVisibleRange,
      getPanes: vi.fn().mockReturnValue([]),
    } as unknown as TVActiveChart;

    handleSetOHLCVData({ data: oneMinuteApart(3) });
    setWidget({
      activeChart: () => chart,
    } as unknown as TVChartingLibraryWidget);
    setChartReady(true);
    handleSetOHLCVData({ data: oneMinuteApart(3), visibleFromMs: 100_000 });

    // Bump generation before the callback fires (simulates new data arriving).
    handleSetOHLCVData({ data: oneMinuteApart(4) });

    expect(subscribedCb).toBeDefined();
    if (subscribedCb) {
      subscribedCb();
    }
    // setVisibleRange is NOT called because generation is stale.
    // It may have been called during the second handleSetOHLCVData (without visibleFromMs),
    // but the stale callback from the first should not call it again.
    const callsFromStaleCallback = setVisibleRange.mock.calls.filter(
      (call: unknown[]) => {
        const range = call[0] as { from: number };
        return range.from === Math.floor(100_000 / 1000);
      },
    );
    expect(callsFromStaleCallback).toHaveLength(0);
  });

  it('falls back to setRightOffset(2) when visibleFromMs is null', () => {
    const setRightOffset = vi.fn();
    const getTimeScale = vi.fn().mockReturnValue({ setRightOffset });
    const chart = {
      resetData: vi.fn(),
      setResolution: vi.fn(),
      onDataLoaded: vi
        .fn()
        .mockReturnValue({ subscribe: vi.fn(), unsubscribe: vi.fn() }),
      getTimeScale,
      getPanes: vi.fn().mockReturnValue([]),
    } as unknown as TVActiveChart;

    handleSetOHLCVData({ data: oneMinuteApart(3) });
    setWidget({
      activeChart: () => chart,
    } as unknown as TVChartingLibraryWidget);
    setChartReady(true);
    handleSetOHLCVData({ data: oneMinuteApart(3) }); // no visibleFromMs

    expect(setRightOffset).toHaveBeenCalledWith(2);
  });

  it('reports error when setRightOffset throws', () => {
    window.ReactNativeWebView = { postMessage: vi.fn() };

    const setRightOffset = vi.fn().mockImplementation(() => {
      throw new Error('setRightOffset boom');
    });
    const getTimeScale = vi.fn().mockReturnValue({ setRightOffset });
    const chart = {
      resetData: vi.fn(),
      setResolution: vi.fn(),
      onDataLoaded: vi
        .fn()
        .mockReturnValue({ subscribe: vi.fn(), unsubscribe: vi.fn() }),
      getTimeScale,
      getPanes: vi.fn().mockReturnValue([]),
    } as unknown as TVActiveChart;

    handleSetOHLCVData({ data: oneMinuteApart(3) });
    setWidget({
      activeChart: () => chart,
    } as unknown as TVChartingLibraryWidget);
    setChartReady(true);

    // Should not throw — the error is caught and forwarded.
    expect(() => handleSetOHLCVData({ data: oneMinuteApart(3) })).not.toThrow();

    const errorCalls = (
      window.ReactNativeWebView?.postMessage as Mock
    ).mock.calls.filter((call: string[]) => {
      const parsed = JSON.parse(call[0]) as PostedMessage;
      return (
        parsed.type === 'ERROR' &&
        parsed.payload.message.includes('setRightOffset boom')
      );
    });
    expect(errorCalls.length).toBeGreaterThanOrEqual(1);
  });

  it('reports error when setVisibleRange throws inside onDataLoaded callback', () => {
    window.ReactNativeWebView = { postMessage: vi.fn() };

    let subscribedCb: (() => void) | undefined;
    const onDataLoaded = vi.fn().mockReturnValue({
      subscribe: vi.fn((_scope: unknown, callback: () => void) => {
        subscribedCb = callback;
      }),
      unsubscribe: vi.fn(),
    });
    const setVisibleRange = vi.fn().mockImplementation(() => {
      throw new Error('setVisibleRange boom');
    });
    const chart = {
      resetData: vi.fn(),
      setResolution: vi.fn(),
      onDataLoaded,
      getTimeScale: vi.fn().mockReturnValue({ setRightOffset: vi.fn() }),
      setVisibleRange,
      getPanes: vi.fn().mockReturnValue([]),
    } as unknown as TVActiveChart;

    handleSetOHLCVData({ data: oneMinuteApart(3) });
    setWidget({
      activeChart: () => chart,
    } as unknown as TVChartingLibraryWidget);
    setChartReady(true);
    handleSetOHLCVData({ data: oneMinuteApart(3), visibleFromMs: 100_000 });

    expect(subscribedCb).toBeDefined();
    expect(() => {
      if (subscribedCb) {
        subscribedCb();
      }
    }).not.toThrow();

    const errorCalls = (
      window.ReactNativeWebView?.postMessage as Mock
    ).mock.calls.filter((call: string[]) => {
      const parsed = JSON.parse(call[0]) as {
        type: string;
        payload?: { message?: string };
      };
      return (
        parsed.type === 'ERROR' &&
        parsed.payload?.message?.includes('setVisibleRange boom')
      );
    });
    expect(errorCalls.length).toBeGreaterThanOrEqual(1);
  });
});

// ---------------------------------------------------------------------------
// resetMainPriceScaleAutoScale
// ---------------------------------------------------------------------------
describe('resetMainPriceScaleAutoScale (via handleSetOHLCVData)', () => {
  beforeEach(() => {
    _resetStateForTests();
    _resetOhlcvIngestionForTests();
    delete window.ReactNativeWebView;
  });

  it('calls priceScale.setAutoScale(true) via the pane API', () => {
    const setAutoScale = vi.fn();
    const chart = {
      resetData: vi.fn(),
      setResolution: vi.fn(),
      onDataLoaded: vi
        .fn()
        .mockReturnValue({ subscribe: vi.fn(), unsubscribe: vi.fn() }),
      getTimeScale: vi.fn().mockReturnValue({ setRightOffset: vi.fn() }),
      getPanes: vi.fn().mockReturnValue([
        {
          getMainSourcePriceScale: vi.fn().mockReturnValue({ setAutoScale }),
        },
      ]),
    } as unknown as TVActiveChart;

    handleSetOHLCVData({ data: oneMinuteApart(3) });
    setWidget({
      activeChart: () => chart,
    } as unknown as TVChartingLibraryWidget);
    setChartReady(true);
    handleSetOHLCVData({ data: oneMinuteApart(3) });

    expect(setAutoScale).toHaveBeenCalledWith(true);
  });

  it('is a no-op when getPanes is not a function', () => {
    const chart = {
      resetData: vi.fn(),
      setResolution: vi.fn(),
      onDataLoaded: vi
        .fn()
        .mockReturnValue({ subscribe: vi.fn(), unsubscribe: vi.fn() }),
      getTimeScale: vi.fn().mockReturnValue({ setRightOffset: vi.fn() }),
      // getPanes is missing
    } as unknown as TVActiveChart;

    handleSetOHLCVData({ data: oneMinuteApart(3) });
    setWidget({
      activeChart: () => chart,
    } as unknown as TVChartingLibraryWidget);
    setChartReady(true);

    expect(() => handleSetOHLCVData({ data: oneMinuteApart(3) })).not.toThrow();
  });

  it('is a no-op when the main pane has no price scale', () => {
    const chart = {
      resetData: vi.fn(),
      setResolution: vi.fn(),
      onDataLoaded: vi
        .fn()
        .mockReturnValue({ subscribe: vi.fn(), unsubscribe: vi.fn() }),
      getTimeScale: vi.fn().mockReturnValue({ setRightOffset: vi.fn() }),
      getPanes: vi
        .fn()
        .mockReturnValue([
          { getMainSourcePriceScale: vi.fn().mockReturnValue(null) },
        ]),
    } as unknown as TVActiveChart;

    handleSetOHLCVData({ data: oneMinuteApart(3) });
    setWidget({
      activeChart: () => chart,
    } as unknown as TVChartingLibraryWidget);
    setChartReady(true);

    expect(() => handleSetOHLCVData({ data: oneMinuteApart(3) })).not.toThrow();
  });

  it('is a no-op when panes array is empty', () => {
    const chart = {
      resetData: vi.fn(),
      setResolution: vi.fn(),
      onDataLoaded: vi
        .fn()
        .mockReturnValue({ subscribe: vi.fn(), unsubscribe: vi.fn() }),
      getTimeScale: vi.fn().mockReturnValue({ setRightOffset: vi.fn() }),
      getPanes: vi.fn().mockReturnValue([]),
    } as unknown as TVActiveChart;

    handleSetOHLCVData({ data: oneMinuteApart(3) });
    setWidget({
      activeChart: () => chart,
    } as unknown as TVChartingLibraryWidget);
    setChartReady(true);

    expect(() => handleSetOHLCVData({ data: oneMinuteApart(3) })).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// emitLayoutSettled
// ---------------------------------------------------------------------------
describe('emitLayoutSettled (via handleSetOHLCVData)', () => {
  beforeEach(() => {
    _resetStateForTests();
    _resetOhlcvIngestionForTests();
    delete window.ReactNativeWebView;
  });

  it('posts CHART_LAYOUT_SETTLED via requestAnimationFrame', () => {
    const postMessage = vi.fn();
    window.ReactNativeWebView = { postMessage };

    const rafCallbacks: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(
      (frameCallback: FrameRequestCallback) => {
        rafCallbacks.push(frameCallback);
        return rafCallbacks.length;
      },
    );

    const chart = {
      resetData: vi.fn(),
      setResolution: vi.fn(),
      onDataLoaded: vi
        .fn()
        .mockReturnValue({ subscribe: vi.fn(), unsubscribe: vi.fn() }),
      getTimeScale: vi.fn().mockReturnValue({ setRightOffset: vi.fn() }),
      getPanes: vi.fn().mockReturnValue([]),
    } as unknown as TVActiveChart;

    handleSetOHLCVData({ data: oneMinuteApart(3) });
    setWidget({
      activeChart: () => chart,
    } as unknown as TVChartingLibraryWidget);
    setChartReady(true);
    handleSetOHLCVData({ data: oneMinuteApart(3) });

    // First rAF queues a second one.
    expect(rafCallbacks).toHaveLength(1);
    rafCallbacks[0](0);
    expect(rafCallbacks).toHaveLength(2);

    // Second rAF posts the message.
    rafCallbacks[1](0);

    const settledCalls = postMessage.mock.calls.filter((call: string[]) => {
      const parsed = JSON.parse(call[0]) as PostedMessage;
      return parsed.type === 'CHART_LAYOUT_SETTLED';
    });
    expect(settledCalls.length).toBeGreaterThanOrEqual(1);

    (window.requestAnimationFrame as Mock).mockRestore();
  });

  it('falls back to setTimeout when requestAnimationFrame throws', () => {
    const postMessage = vi.fn();
    window.ReactNativeWebView = { postMessage };

    vi.useFakeTimers();

    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => {
      throw new Error('rAF not available');
    });

    const chart = {
      resetData: vi.fn(),
      setResolution: vi.fn(),
      onDataLoaded: vi
        .fn()
        .mockReturnValue({ subscribe: vi.fn(), unsubscribe: vi.fn() }),
      getTimeScale: vi.fn().mockReturnValue({ setRightOffset: vi.fn() }),
      getPanes: vi.fn().mockReturnValue([]),
    } as unknown as TVActiveChart;

    handleSetOHLCVData({ data: oneMinuteApart(3) });
    setWidget({
      activeChart: () => chart,
    } as unknown as TVChartingLibraryWidget);
    setChartReady(true);
    handleSetOHLCVData({ data: oneMinuteApart(3) });

    vi.advanceTimersByTime(100);

    const settledCalls = postMessage.mock.calls.filter((call: string[]) => {
      const parsed = JSON.parse(call[0]) as PostedMessage;
      return parsed.type === 'CHART_LAYOUT_SETTLED';
    });
    expect(settledCalls.length).toBeGreaterThanOrEqual(1);

    (window.requestAnimationFrame as Mock).mockRestore();
    vi.useRealTimers();
  });

  it('does not post CHART_LAYOUT_SETTLED when widget is not ready', () => {
    const postMessage = vi.fn();
    window.ReactNativeWebView = { postMessage };

    const rafCallbacks: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(
      (frameCallback: FrameRequestCallback) => {
        rafCallbacks.push(frameCallback);
        return rafCallbacks.length;
      },
    );

    const chart = {
      resetData: vi.fn(),
      setResolution: vi.fn(),
      onDataLoaded: vi
        .fn()
        .mockReturnValue({ subscribe: vi.fn(), unsubscribe: vi.fn() }),
      getTimeScale: vi.fn().mockReturnValue({ setRightOffset: vi.fn() }),
      getPanes: vi.fn().mockReturnValue([]),
    } as unknown as TVActiveChart;

    handleSetOHLCVData({ data: oneMinuteApart(3) });
    setWidget({
      activeChart: () => chart,
    } as unknown as TVChartingLibraryWidget);
    setChartReady(true);
    handleSetOHLCVData({ data: oneMinuteApart(3) });

    // Clear chart readiness between rAF frames.
    rafCallbacks[0](0);
    setChartReady(false);
    rafCallbacks[1](0);

    const settledCalls = postMessage.mock.calls.filter((call: string[]) => {
      const parsed = JSON.parse(call[0]) as PostedMessage;
      return parsed.type === 'CHART_LAYOUT_SETTLED';
    });
    expect(settledCalls).toHaveLength(0);

    (window.requestAnimationFrame as Mock).mockRestore();
  });
});

// ---------------------------------------------------------------------------
// rnBackedPagination
// ---------------------------------------------------------------------------
describe('rnBackedPagination', () => {
  beforeEach(() => {
    _resetStateForTests();
    _resetOhlcvIngestionForTests();
  });

  it('stores rnBackedPagination when provided in the payload', () => {
    expect(getRnBackedPagination().enabled).toBe(false);

    handleSetOHLCVData({
      data: oneMinuteApart(3),
      rnBackedPagination: { enabled: true },
    });

    expect(getRnBackedPagination().enabled).toBe(true);
  });

  it('leaves rnBackedPagination unchanged when not in payload', () => {
    handleSetOHLCVData({
      data: oneMinuteApart(3),
      rnBackedPagination: { enabled: true },
    });
    expect(getRnBackedPagination().enabled).toBe(true);

    handleSetOHLCVData({ data: oneMinuteApart(3) });

    // Should remain true — only overwritten when the key is present.
    expect(getRnBackedPagination().enabled).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Error paths
// ---------------------------------------------------------------------------
describe('error paths', () => {
  beforeEach(() => {
    _resetStateForTests();
    _resetOhlcvIngestionForTests();
    delete window.ReactNativeWebView;
  });

  it('reports error and does not throw when chart.resetData() throws', () => {
    window.ReactNativeWebView = { postMessage: vi.fn() };

    const chart = {
      resetData: vi.fn().mockImplementation(() => {
        throw new Error('resetData kaboom');
      }),
      setResolution: vi.fn(),
      onDataLoaded: vi
        .fn()
        .mockReturnValue({ subscribe: vi.fn(), unsubscribe: vi.fn() }),
      getTimeScale: vi.fn().mockReturnValue({ setRightOffset: vi.fn() }),
      getPanes: vi.fn().mockReturnValue([]),
    } as unknown as TVActiveChart;

    handleSetOHLCVData({ data: oneMinuteApart(3) });
    setWidget({
      activeChart: () => chart,
    } as unknown as TVChartingLibraryWidget);
    setChartReady(true);

    expect(() => handleSetOHLCVData({ data: oneMinuteApart(3) })).not.toThrow();

    const errorCalls = (
      window.ReactNativeWebView?.postMessage as Mock
    ).mock.calls.filter((call: string[]) => {
      const parsed = JSON.parse(call[0]) as PostedMessage;
      return (
        parsed.type === 'ERROR' &&
        parsed.payload.message.includes('resetData kaboom')
      );
    });
    expect(errorCalls.length).toBeGreaterThanOrEqual(1);
  });

  it('resets firstDataDelivered when firstDataCallback throws', () => {
    window.ReactNativeWebView = { postMessage: vi.fn() };

    const failingCb = vi.fn().mockImplementation(() => {
      throw new Error('firstDataCallback boom');
    });
    onFirstOhlcvData(failingCb);

    // First call — callback throws, firstDataDelivered is reset.
    expect(() => handleSetOHLCVData({ data: oneMinuteApart(2) })).not.toThrow();
    expect(failingCb).toHaveBeenCalledTimes(1);

    const errorCalls = (
      window.ReactNativeWebView?.postMessage as Mock
    ).mock.calls.filter((call: string[]) => {
      const parsed = JSON.parse(call[0]) as PostedMessage;
      return (
        parsed.type === 'ERROR' &&
        parsed.payload.message.includes('firstDataCallback boom')
      );
    });
    expect(errorCalls.length).toBeGreaterThanOrEqual(1);

    // Because firstDataDelivered was reset, the callback fires again on next data.
    failingCb.mockImplementation(() => {
      // succeed this time
    });
    handleSetOHLCVData({ data: oneMinuteApart(2) });
    expect(failingCb).toHaveBeenCalledTimes(2);
  });

  it('reports error when setRightOffset throws inside setResolution callback', () => {
    window.ReactNativeWebView = { postMessage: vi.fn() };

    let setResCb: () => void = () => undefined;
    const chart = {
      setResolution: vi
        .fn()
        .mockImplementation((_res: string, callback: () => void) => {
          setResCb = callback;
        }),
      onDataLoaded: vi
        .fn()
        .mockReturnValue({ subscribe: vi.fn(), unsubscribe: vi.fn() }),
      getTimeScale: vi.fn().mockReturnValue({
        setRightOffset: vi.fn().mockImplementation(() => {
          throw new Error('setRightOffset inside setResolution');
        }),
      }),
      getPanes: vi.fn().mockReturnValue([]),
    } as unknown as TVActiveChart;

    // First batch primes resolution at "1" (60s spacing).
    handleSetOHLCVData({ data: oneMinuteApart(2) });
    setWidget({
      activeChart: () => chart,
    } as unknown as TVChartingLibraryWidget);
    setChartReady(true);

    // Second batch is 5-minute spacing — triggers setResolution branch.
    handleSetOHLCVData({
      data: Array.from({ length: 3 }, (_, i) => bar(i * 300_000)),
    });

    // Fire the setResolution callback — setRightOffset throws inside applyVisibleRange.
    expect(() => setResCb()).not.toThrow();

    const errorCalls = (
      window.ReactNativeWebView?.postMessage as Mock
    ).mock.calls.filter((call: string[]) => {
      const parsed = JSON.parse(call[0]) as PostedMessage;
      return (
        parsed.type === 'ERROR' &&
        parsed.payload.message.includes('setRightOffset inside setResolution')
      );
    });
    expect(errorCalls.length).toBeGreaterThanOrEqual(1);
  });
});

// ---------------------------------------------------------------------------
// boundedIntervalWindow (opt-in)
// ---------------------------------------------------------------------------
describe('boundedIntervalWindow (opt-in)', () => {
  beforeEach(() => {
    _resetStateForTests();
    _resetOhlcvIngestionForTests();
    delete window.ReactNativeWebView;
  });

  it('clamps the visible-range pin to the oldest bar when opted in', () => {
    let subscribedCb: (() => void) | undefined;
    const setVisibleRange = vi.fn();
    const chart = {
      resetData: vi.fn(),
      setResolution: vi.fn(),
      onDataLoaded: vi.fn().mockReturnValue({
        subscribe: vi.fn((_scope: unknown, callback: () => void) => {
          subscribedCb = callback;
        }),
        unsubscribe: vi.fn(),
      }),
      getTimeScale: vi.fn().mockReturnValue({ setRightOffset: vi.fn() }),
      setVisibleRange,
      getPanes: vi.fn().mockReturnValue([]),
    } as unknown as TVActiveChart;

    handleSetOHLCVData({ data: oneMinuteApart(3) }); // oldest bar at t=0
    setWidget({
      activeChart: () => chart,
    } as unknown as TVChartingLibraryWidget);
    setChartReady(true);

    // Same-resolution reload with opt-in + a window older than the oldest bar.
    handleSetOHLCVData({
      data: oneMinuteApart(3),
      boundedIntervalWindow: true,
      visibleFromMs: -600_000,
    });

    expect(subscribedCb).toBeDefined();
    (subscribedCb as () => void)();
    expect(setVisibleRange).toHaveBeenCalledTimes(1);
    const [clampedRange] = setVisibleRange.mock.calls[0] as [{ from: number }];
    // Clamped up to the oldest loaded bar (t=0).
    expect(clampedRange.from).toBe(0);
  });

  it('does not clamp the visible-range pin when not opted in (today\u2019s behavior)', () => {
    let subscribedCb: (() => void) | undefined;
    const setVisibleRange = vi.fn();
    const chart = {
      resetData: vi.fn(),
      setResolution: vi.fn(),
      onDataLoaded: vi.fn().mockReturnValue({
        subscribe: vi.fn((_scope: unknown, callback: () => void) => {
          subscribedCb = callback;
        }),
        unsubscribe: vi.fn(),
      }),
      getTimeScale: vi.fn().mockReturnValue({ setRightOffset: vi.fn() }),
      setVisibleRange,
      getPanes: vi.fn().mockReturnValue([]),
    } as unknown as TVActiveChart;

    handleSetOHLCVData({ data: oneMinuteApart(3) }); // oldest bar at t=0
    setWidget({
      activeChart: () => chart,
    } as unknown as TVChartingLibraryWidget);
    setChartReady(true);

    // Same-resolution reload, no opt-in, window older than the oldest bar.
    handleSetOHLCVData({
      data: oneMinuteApart(3),
      visibleFromMs: -600_000,
    });

    expect(subscribedCb).toBeDefined();
    (subscribedCb as () => void)();
    expect(setVisibleRange).toHaveBeenCalledTimes(1);
    const [rawRange] = setVisibleRange.mock.calls[0] as [{ from: number }];
    // Unclamped: the raw visibleFromMs is used (-600_000 ms -> -600 s).
    expect(rawRange.from).toBe(Math.floor(-600_000 / 1000));
  });

  it('applies the clamped window synchronously after a resolution switch when opted in', () => {
    let setResCb: () => void = () => undefined;
    const setVisibleRange = vi.fn();
    const onDataLoaded = vi
      .fn()
      .mockReturnValue({ subscribe: vi.fn(), unsubscribe: vi.fn() });
    const chart = {
      setResolution: vi
        .fn()
        .mockImplementation((_res: string, callback: () => void) => {
          setResCb = callback;
        }),
      onDataLoaded,
      getTimeScale: vi.fn().mockReturnValue({ setRightOffset: vi.fn() }),
      setVisibleRange,
      getPanes: vi.fn().mockReturnValue([]),
    } as unknown as TVActiveChart;

    handleSetOHLCVData({ data: oneMinuteApart(2) });
    setWidget({
      activeChart: () => chart,
    } as unknown as TVChartingLibraryWidget);
    setChartReady(true);

    // Switch to 5m with a window older than the oldest loaded bar (t=0).
    handleSetOHLCVData({
      data: Array.from({ length: 3 }, (_, i) => bar(i * 300_000)),
      boundedIntervalWindow: true,
      visibleFromMs: -600_000,
    });
    setResCb();

    expect(setVisibleRange).toHaveBeenCalledTimes(1);
    const [range] = setVisibleRange.mock.calls[0] as [{ from: number }];
    expect(range.from).toBe(0);
    expect(onDataLoaded).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// isBoundedIntervalWindowActive / applyInitialVisibleRange
// ---------------------------------------------------------------------------
describe('isBoundedIntervalWindowActive', () => {
  beforeEach(() => {
    _resetStateForTests();
    _resetOhlcvIngestionForTests();
    delete window.ReactNativeWebView;
  });

  it('is true when opted in, not SLB, and visibleFromMs is set', () => {
    handleSetOHLCVData({
      data: oneMinuteApart(3),
      boundedIntervalWindow: true,
      visibleFromMs: 0,
    });
    expect(isBoundedIntervalWindowActive()).toBe(true);
  });

  it('is false when not opted in', () => {
    handleSetOHLCVData({ data: oneMinuteApart(3), visibleFromMs: 0 });
    expect(isBoundedIntervalWindowActive()).toBe(false);
  });

  it('is false in SLB mode', () => {
    handleSetOHLCVData({
      data: oneMinuteApart(3),
      boundedIntervalWindow: true,
      slbMode: true,
      visibleFromMs: 0,
    });
    expect(isBoundedIntervalWindowActive()).toBe(false);
  });

  it('is false without visibleFromMs', () => {
    handleSetOHLCVData({
      data: oneMinuteApart(3),
      boundedIntervalWindow: true,
    });
    expect(isBoundedIntervalWindowActive()).toBe(false);
  });
});

describe('applyInitialVisibleRange', () => {
  beforeEach(() => {
    _resetStateForTests();
    _resetOhlcvIngestionForTests();
    delete window.ReactNativeWebView;
  });

  const buildChart = (
    options: { withDataReady?: boolean } = {},
  ): {
    chart: TVActiveChart;
    setVisibleRange: Mock;
    onDataLoaded: Mock;
    dataReady: Mock;
    fireDataReady: () => void;
  } => {
    let dataReadyCb: (() => void) | undefined;
    const setVisibleRange = vi.fn();
    const onDataLoaded = vi.fn().mockReturnValue({
      subscribe: vi.fn(),
      unsubscribe: vi.fn(),
    });
    const dataReady = vi.fn((callback: () => void) => {
      dataReadyCb = callback;
    });
    const chart = {
      onDataLoaded,
      setVisibleRange,
      getTimeScale: vi.fn().mockReturnValue({ setRightOffset: vi.fn() }),
      ...(options.withDataReady === false ? {} : { dataReady }),
    } as unknown as TVActiveChart;
    return {
      chart,
      setVisibleRange,
      onDataLoaded,
      dataReady,
      fireDataReady: () => dataReadyCb?.(),
    };
  };

  it('applies the clamped window immediately and again once data is ready when opted in', () => {
    handleSetOHLCVData({
      data: oneMinuteApart(3),
      boundedIntervalWindow: true,
      visibleFromMs: -600_000,
    });
    const { chart, setVisibleRange, fireDataReady } = buildChart();

    applyInitialVisibleRange(chart);
    expect(setVisibleRange).toHaveBeenCalledTimes(1);

    fireDataReady();
    expect(setVisibleRange).toHaveBeenCalledTimes(2);
    for (const [range] of setVisibleRange.mock.calls as [{ from: number }][]) {
      // Clamped up to the oldest loaded bar (t=0).
      expect(range.from).toBe(0);
    }
  });

  it('does not leave an onDataLoaded listener that would re-apply the window on a later history load', () => {
    handleSetOHLCVData({
      data: oneMinuteApart(3),
      boundedIntervalWindow: true,
      visibleFromMs: 0,
    });
    const { chart, onDataLoaded } = buildChart();

    applyInitialVisibleRange(chart);

    expect(onDataLoaded).not.toHaveBeenCalled();
  });

  it('skips the dataReady re-apply when newer data arrived before it fired', () => {
    handleSetOHLCVData({
      data: oneMinuteApart(3),
      boundedIntervalWindow: true,
      visibleFromMs: 0,
    });
    const { chart, setVisibleRange, fireDataReady } = buildChart();

    applyInitialVisibleRange(chart);
    expect(setVisibleRange).toHaveBeenCalledTimes(1);

    // Chart is not ready in this test, so this only bumps the generation.
    handleSetOHLCVData({
      data: oneMinuteApart(3),
      boundedIntervalWindow: true,
      visibleFromMs: 0,
    });
    fireDataReady();

    expect(setVisibleRange).toHaveBeenCalledTimes(1);
  });

  it('applies only the immediate window when dataReady is unavailable', () => {
    handleSetOHLCVData({
      data: oneMinuteApart(3),
      boundedIntervalWindow: true,
      visibleFromMs: 0,
    });
    const { chart, setVisibleRange, onDataLoaded } = buildChart({
      withDataReady: false,
    });

    applyInitialVisibleRange(chart);

    expect(setVisibleRange).toHaveBeenCalledTimes(1);
    expect(onDataLoaded).not.toHaveBeenCalled();
  });

  it('no-ops when not opted in', () => {
    handleSetOHLCVData({ data: oneMinuteApart(3), visibleFromMs: 0 });
    const { chart, setVisibleRange, onDataLoaded, dataReady } = buildChart();

    applyInitialVisibleRange(chart);

    expect(setVisibleRange).not.toHaveBeenCalled();
    expect(onDataLoaded).not.toHaveBeenCalled();
    expect(dataReady).not.toHaveBeenCalled();
  });

  it('no-ops in SLB mode', () => {
    handleSetOHLCVData({
      data: oneMinuteApart(3),
      boundedIntervalWindow: true,
      slbMode: true,
      visibleFromMs: 0,
    });
    const { chart, setVisibleRange, onDataLoaded } = buildChart();

    applyInitialVisibleRange(chart);

    expect(setVisibleRange).not.toHaveBeenCalled();
    expect(onDataLoaded).not.toHaveBeenCalled();
  });
});

describe('legend integration', () => {
  const makeReadyChart = (): TVActiveChart =>
    ({
      resetData: vi.fn(),
      setResolution: vi.fn(),
      onDataLoaded: vi
        .fn()
        .mockReturnValue({ subscribe: vi.fn(), unsubscribe: vi.fn() }),
      getTimeScale: vi.fn().mockReturnValue({ setRightOffset: vi.fn() }),
      getPanes: vi.fn().mockReturnValue([]),
    }) as unknown as TVActiveChart;

  const switchResolutionWithActiveStudy = (): void => {
    handleSetOHLCVData({ data: oneMinuteApart(3) });
    setWidget({
      activeChart: () => makeReadyChart(),
    } as unknown as TVChartingLibraryWidget);
    setChartReady(true);
    registerStudy('active', 'RSI', 'sid-rsi');
    // Resolution change (1m -> 5m) is the path that claims ownership.
    handleSetOHLCVData({
      data: Array.from({ length: 3 }, (_, index) => bar(index * 300_000)),
    });
  };

  beforeEach(() => {
    _resetStateForTests();
    _resetOhlcvIngestionForTests();
    vi.mocked(isLegendOverlayEnabled).mockReset();
    vi.mocked(requestLegendRealtimeRefresh).mockClear();
  });

  it('requests a (throttled) legend refresh on every realtime tick', () => {
    handleRealtimeUpdate({ bar: bar(60_000, 2) });
    expect(requestLegendRealtimeRefresh).toHaveBeenCalledTimes(1);
  });

  it('does not claim layout-settle ownership when the overlay is disabled', () => {
    vi.mocked(isLegendOverlayEnabled).mockReturnValue(false);
    switchResolutionWithActiveStudy();
    expect(doesLegendOwnLayoutSettle()).toBe(false);
  });

  it('claims layout-settle ownership when the overlay is enabled', () => {
    vi.mocked(isLegendOverlayEnabled).mockReturnValue(true);
    switchResolutionWithActiveStudy();
    expect(doesLegendOwnLayoutSettle()).toBe(true);
  });
});
