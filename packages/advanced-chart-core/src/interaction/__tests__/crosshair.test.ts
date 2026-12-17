import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';

import { _resetStateForTests, setOhlcvData } from '../../core/state.js';
import type {
  TVActiveChart,
  TVChartingLibraryWidget,
  TVCrosshairParams,
  TVWidgetEvent,
} from '../../core/types.js';
import {
  onLegendCrosshairDismissed,
  renderLegendFromEntityValues,
} from '../../features/indicators/legend.js';
import {
  _resetCrosshairForTests,
  attachCrosshairListener,
  attachTapDismiss,
} from '../crosshair.js';

vi.mock('../../features/indicators/legend.js', () => ({
  onLegendCrosshairDismissed: vi.fn(),
  renderLegendFromEntityValues: vi.fn(),
}));

type MockBridge = {
  postMessage: Mock<(...args: [string]) => void>;
};

const installRNBridge = (): MockBridge => {
  const bridge: MockBridge = { postMessage: vi.fn() };
  window.ReactNativeWebView = bridge;
  return bridge;
};

const makeChart = (): {
  chart: TVActiveChart;
  emit: (params: TVCrosshairParams) => void;
} => {
  let subscriber: ((p: TVCrosshairParams) => void) | null = null;
  const chart = {
    crossHairMoved: () => ({
      subscribe: (
        _scope: unknown,
        callback: (p: TVCrosshairParams) => void,
      ): void => {
        subscriber = callback;
      },
      unsubscribe: (): undefined => undefined,
    }),
  } as unknown as TVActiveChart;
  return {
    chart,
    emit(params: TVCrosshairParams): void {
      subscriber?.(params);
    },
  };
};

const makeWidget = (): {
  widget: TVChartingLibraryWidget;
  fire: (event: TVWidgetEvent) => void;
} => {
  const subscribers: Record<string, () => void> = {};
  const widget = {
    subscribe: (event: TVWidgetEvent, handler: () => void) => {
      subscribers[event] = handler;
    },
  } as unknown as TVChartingLibraryWidget;
  return {
    widget,
    fire(event: TVWidgetEvent): void {
      subscribers[event]?.();
    },
  };
};

describe('attachCrosshairListener', () => {
  beforeEach(() => {
    _resetStateForTests();
    _resetCrosshairForTests();
    delete window.ReactNativeWebView;
  });

  it('posts CROSSHAIR_MOVE with the nearest bar as payload.data', () => {
    const bridge = installRNBridge();
    setOhlcvData([
      { time: 0, open: 1, high: 1, low: 1, close: 1 },
      { time: 60_000, open: 2, high: 2, low: 2, close: 2 },
      { time: 120_000, open: 3, high: 3, low: 3, close: 3 },
    ]);
    const { chart, emit } = makeChart();
    attachCrosshairListener(chart);
    emit({ time: 65, price: 1.5, offsetX: 10, offsetY: 20 });
    const { calls } = bridge.postMessage.mock;
    const crosshair = calls.find((call) => call[0].includes('CROSSHAIR_MOVE'));
    expect(crosshair).toBeDefined();
    expect(crosshair?.[0]).toContain('"time":60000');
  });

  it('posts CROSSHAIR_MOVE with data=null on dismiss params', () => {
    const bridge = installRNBridge();
    setOhlcvData([{ time: 0, open: 1, high: 1, low: 1, close: 1 }]);
    const { chart, emit } = makeChart();
    attachCrosshairListener(chart);
    emit({ time: undefined, price: undefined });
    const last = bridge.postMessage.mock.calls.at(-1)?.[0];
    expect(last).toContain('"data":null');
  });

  it('emits CHART_INTERACTED tooltip exactly once per crosshair session', () => {
    const bridge = installRNBridge();
    setOhlcvData([{ time: 0, open: 1, high: 1, low: 1, close: 1 }]);
    const { chart, emit } = makeChart();
    attachCrosshairListener(chart);
    emit({ time: 0, price: 1 });
    emit({ time: 0, price: 1 });
    emit({ time: 0, price: 1 });
    const tooltipCalls = bridge.postMessage.mock.calls.filter((call) =>
      call[0].includes('"interaction_type":"tooltip"'),
    );
    expect(tooltipCalls).toHaveLength(1);
  });
});

describe('attachTapDismiss', () => {
  beforeEach(() => {
    _resetStateForTests();
    _resetCrosshairForTests();
    delete window.ReactNativeWebView;
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('does nothing when no crosshair has been shown', () => {
    const bridge = installRNBridge();
    const { widget, fire } = makeWidget();
    attachTapDismiss(widget);
    fire('mouse_down');
    fire('mouse_up');
    vi.runAllTimers();
    expect(bridge.postMessage).not.toHaveBeenCalled();
  });

  it('dismisses with data=null on a short tap after the synthetic-click guard', () => {
    const bridge = installRNBridge();
    setOhlcvData([{ time: 0, open: 1, high: 1, low: 1, close: 1 }]);
    const { chart, emit } = makeChart();
    const { widget, fire } = makeWidget();
    attachCrosshairListener(chart);
    attachTapDismiss(widget);

    // Long-press shows the crosshair.
    emit({ time: 0, price: 1 });
    bridge.postMessage.mockClear();

    // Wait past the synthetic-click guard.
    vi.advanceTimersByTime(600);

    // Short tap.
    fire('mouse_down');
    vi.advanceTimersByTime(50);
    fire('mouse_up');
    vi.advanceTimersByTime(60);

    expect(bridge.postMessage).toHaveBeenCalledWith(
      expect.stringContaining('"data":null'),
    );
  });

  it('ignores long presses (release after >= 400ms)', () => {
    const bridge = installRNBridge();
    setOhlcvData([{ time: 0, open: 1, high: 1, low: 1, close: 1 }]);
    const { chart, emit } = makeChart();
    const { widget, fire } = makeWidget();
    attachCrosshairListener(chart);
    attachTapDismiss(widget);

    emit({ time: 0, price: 1 });
    bridge.postMessage.mockClear();
    vi.advanceTimersByTime(600);

    fire('mouse_down');
    vi.advanceTimersByTime(500); // long press
    fire('mouse_up');
    vi.advanceTimersByTime(100);

    expect(bridge.postMessage).not.toHaveBeenCalledWith(
      expect.stringContaining('"data":null'),
    );
  });

  it('suppresses subsequent crosshair moves during the 800ms dismiss window', () => {
    const bridge = installRNBridge();
    setOhlcvData([{ time: 0, open: 1, high: 1, low: 1, close: 1 }]);
    const { chart, emit } = makeChart();
    const { widget, fire } = makeWidget();
    attachCrosshairListener(chart);
    attachTapDismiss(widget);

    // Show + tap-dismiss.
    emit({ time: 0, price: 1 });
    vi.advanceTimersByTime(600);
    fire('mouse_down');
    fire('mouse_up');
    vi.advanceTimersByTime(60);
    bridge.postMessage.mockClear();

    // Any crosshair-move during the dismiss window emits data:null.
    emit({ time: 0, price: 1 });
    const last = bridge.postMessage.mock.calls.at(-1)?.[0];
    expect(last).toContain('"data":null');
  });
});

describe('crosshair → legend overlay', () => {
  beforeEach(() => {
    _resetStateForTests();
    _resetCrosshairForTests();
    vi.mocked(renderLegendFromEntityValues).mockClear();
    vi.mocked(onLegendCrosshairDismissed).mockClear();
    installRNBridge();
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(
      (frameCallback: FrameRequestCallback) => {
        frameCallback(0);
        return 1;
      },
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  const entityValues = {
    'sid-rsi': {
      isHovered: false,
      title: 'RSI',
      values: [{ title: 'Plot', value: '42.00' }],
    },
  };

  it('feeds entityValues to the legend overlay on crosshair move', () => {
    setOhlcvData([{ time: 0, open: 1, high: 1, low: 1, close: 1 }]);
    const { chart, emit } = makeChart();
    attachCrosshairListener(chart);
    emit({ time: 1_700_000_000, price: 1, entityValues });
    expect(renderLegendFromEntityValues).toHaveBeenCalledWith(entityValues);
  });

  it('coalesces multiple moves into one legend render per frame', () => {
    const queuedFrames: FrameRequestCallback[] = [];
    vi.mocked(window.requestAnimationFrame).mockImplementation(
      (frameCallback: FrameRequestCallback) => {
        queuedFrames.push(frameCallback);
        return queuedFrames.length;
      },
    );
    setOhlcvData([{ time: 0, open: 1, high: 1, low: 1, close: 1 }]);
    const { chart, emit } = makeChart();
    attachCrosshairListener(chart);
    emit({ time: 1, price: 1, entityValues });
    emit({ time: 2, price: 1, entityValues });
    emit({ time: 3, price: 1, entityValues });
    expect(queuedFrames).toHaveLength(1);
    queuedFrames[0](0);
    expect(renderLegendFromEntityValues).toHaveBeenCalledTimes(1);
    expect(renderLegendFromEntityValues).toHaveBeenCalledWith(entityValues);
  });

  it('reverts the legend when the crosshair leaves the chart', () => {
    const { chart, emit } = makeChart();
    attachCrosshairListener(chart);
    emit({ time: undefined, price: undefined });
    expect(onLegendCrosshairDismissed).toHaveBeenCalled();
  });

  it('reverts the legend on tap-dismiss', () => {
    vi.useFakeTimers();
    setOhlcvData([{ time: 0, open: 1, high: 1, low: 1, close: 1 }]);
    const { chart, emit } = makeChart();
    const { widget, fire } = makeWidget();
    attachCrosshairListener(chart);
    attachTapDismiss(widget);
    emit({ time: 0, price: 1, entityValues });
    vi.advanceTimersByTime(600);
    fire('mouse_down');
    fire('mouse_up');
    vi.advanceTimersByTime(60);
    expect(onLegendCrosshairDismissed).toHaveBeenCalled();
  });
});
