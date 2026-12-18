# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Uncategorized

- build(deps): bump the external-non-major group across 1 directory with 15 updates ([#12267](https://github.com/MetaMask/core/pull/12267))
- chore(deps-dev): bump jsdom from 27.4.0 to 31.0.1 ([#11658](https://github.com/MetaMask/core/pull/11658))
- test: switch coverage provider from V8 back to Istanbul ([#11979](https://github.com/MetaMask/core/pull/11979))
- chore(deps): bump the external-non-major group across 1 directory with 7 updates ([#11965](https://github.com/MetaMask/core/pull/11965))

## [3.0.0]

### Added

- Add `valueFormat`, `negativeColor` and `negativeColorPlot` options to legend overlay indicator config ([#11818](https://github.com/MetaMask/core/pull/11818))
  - `valueFormat: 'compact'` shows K/M/B abbreviated values (e.g. Volume); the default `'tv'` shows values exactly as TradingView formats them
  - `negativeColor` is applied to the plot whose `tvTitle` equals `negativeColorPlot` when its value is negative (e.g. MACD histogram)

### Changed

- Disable TradingView's `edit_buttons_in_legend` feature when the legend overlay is enabled ([#11818](https://github.com/MetaMask/core/pull/11818))

### Removed

- **BREAKING:** Remove `useIndex` from legend overlay indicator config ([#11818](https://github.com/MetaMask/core/pull/11818))
  - Plots are always matched to TradingView export and crosshair values by `tvTitle`; hosts that set `useIndex` must ensure `tvTitle` matches the TradingView v30.1.0 plot title (e.g. `Volume`, not `Vol`)

### Fixed

- Fix technical indicator legend showing values under the wrong label (e.g. MACD, Signal and Histogram, and Bollinger Bands Upper, Median and Lower, were swapped) ([#11818](https://github.com/MetaMask/core/pull/11818))
- Fix technical indicator legend not following the crosshair or live price updates ([#11818](https://github.com/MetaMask/core/pull/11818))
  - While scrubbing, the legend shows the hovered bar's values (at most once per animation frame) and reverts to the last bar when the crosshair is dismissed
  - Realtime ticks refresh the legend at most once per second without emitting `LEGEND_RENDERED`, keeping the last rendered values when an export fails or is empty
- Reduce legend refresh cost by exporting only the last bar, falling back to a full export when the slice is empty ([#11818](https://github.com/MetaMask/core/pull/11818))
- Fix legend refresh retrying indefinitely or blocking layout settle ([#11818](https://github.com/MetaMask/core/pull/11818))
  - Studies that fire `onStudyError`, and moving averages longer than the loaded history, no longer trigger retries for empty values
  - Layout settle ownership is only claimed when the legend overlay is enabled, since only the overlay releases it
- Fix legend crashing when a study is removed while it is rendering, as TradingView v30.1.0 `getStudyById` throws for unknown ids ([#11818](https://github.com/MetaMask/core/pull/11818))
- Fix sub-pane legend pills overlapping the price scale by deriving its width from the time scale width ([#11818](https://github.com/MetaMask/core/pull/11818))
- Fix indicator study presets that TradingView v30.1.0 silently ignored ([#11818](https://github.com/MetaMask/core/pull/11818))
  - MACD histogram colors all four palette slots, so bars above zero but falling are no longer painted with the negative color
  - RSI sets its length through the `length` input instead of `in_0`
  - Bollinger Bands middle line is themed through `Median.color` instead of `Basis.color`
  - MA200 uses the same themed preset as the other moving averages
- Reject `createIndicatorStudy` when TradingView's `createStudy` resolves `null`, instead of tracking a `null` study id ([#11818](https://github.com/MetaMask/core/pull/11818))

## [2.1.0]

### Fixed

- Fix out-of-order bars after rapid interval switches (e.g. 1m → 5m → 1h → 1m) ([#11790](https://github.com/MetaMask/core/pull/11790))
  - `REALTIME_UPDATE` bars older than the last stored bar are dropped instead of being appended after newer bars
  - Realtime ticks are only forwarded to TradingView listeners subscribed for the current resolution
  - The TradingView datafeed cache is reset before `setResolution`, so switching back to a previously loaded interval uses the bars from the latest `SET_OHLCV_DATA`
- Fix low-liquidity tokens rendering at the wrong interval (e.g. 5m candles shown as 30m) and the resulting backward pagination storm ([#11790](https://github.com/MetaMask/core/pull/11790))
  - `SET_OHLCV_DATA` accepts an optional `resolution` (TradingView format, e.g. `'5'`, `'60'`, `'1D'`), used instead of inferring the resolution from irregular bar spacing
  - Absent or unsupported values fall back to inference, so existing consumers are unaffected

## [2.0.0]

### Changed

- **BREAKING:** Rename the `SET_OHLCV_DATA` payload flag `atomicIntervalWindow` to `boundedIntervalWindow` ([#11762](https://github.com/MetaMask/core/pull/11762))
  - Hosts that set `atomicIntervalWindow` must send `boundedIntervalWindow` instead; the old name is no longer read

### Removed

- Remove the 5,000-bar cap on RN-backed backward pagination requests ([#11762](https://github.com/MetaMask/core/pull/11762))
  - It did not stop the coarse→fine interval-switch pagination storm, which is now prevented upstream (see Fixed)

### Fixed

- Fix a backward pagination storm when switching from a coarse to a fine interval (e.g. 1D → 1m) with `boundedIntervalWindow` enabled ([#11762](https://github.com/MetaMask/core/pull/11762))
  - The initial visible window is now applied once the chart is ready instead of being passed to the TradingView widget as its constructor `timeframe`, which TradingView kept and used to size later interval switches (e.g. ~46k one-minute bars for a one-month 1D window)
  - Consumers that do not set `boundedIntervalWindow`, and Social Leaderboard, keep the constructor `timeframe`
  - Interval switches no longer reset the time-scale right offset before `setResolution`, and the stale `setResolution` callback guard is restored

## [1.2.0]

### Added

- Add an opt-in `atomicIntervalWindow` flag to the `SET_OHLCV_DATA` payload that bounds the initial historical-data load when switching chart intervals ([#11625](https://github.com/MetaMask/core/pull/11625))
  - When enabled, the per-interval visible-range pin is clamped so it never frames an interval older than the bars already loaded, so the first data request is sized to the loaded window instead of inheriting the previous interval's wide range (which otherwise triggered a deep backward pagination request on coarse↔fine switches); scroll-back still loads older bars on demand
  - Off by default: consumers that do not set the flag keep today's unclamped framing
- Add a `hidePaneButtons` option to `ChartFeaturesConfig` that hides TradingView's per-pane toolbar (delete / maximize / move) via `widget.paneButtonsVisibility()` ([#11735](https://github.com/MetaMask/core/pull/11735))
  - On by default, so users can no longer remove indicator panes outside the host UI and leave host indicator state out of sync; set `hidePaneButtons: false` to restore TradingView's default pane buttons

## [1.1.2]

### Changed

- `createIframeHost` now accepts scheme-only entries in `allowedOrigins` (e.g. `moz-extension:`), matching any origin that uses that scheme ([#11572](https://github.com/MetaMask/core/pull/11572))
  - Firefox assigns each install a random `moz-extension://<uuid>` that cannot be pinned, so the scheme is allowlisted instead; exact origins (e.g. `chrome-extension://<id>`, `https://…`) continue to match exactly

## [1.1.1]

### Fixed

- Fix a second price scale appearing and a moving-average overlay rendering offset after switching chart type (e.g. line → candle) with a moving average enabled ([#11422](https://github.com/MetaMask/core/pull/11422))
  - The main series is no longer re-detached to a new right price scale when it is already on one

## [1.1.0]

### Added

- Add support for Node.js 26 ([#10981](https://github.com/MetaMask/core/pull/10981))

### Fixed

- Hide the price scale's auto-fit and logarithmic buttons, which were visible in desktop embedders ([#11368](https://github.com/MetaMask/core/pull/11368))

## [1.0.0]

### Added

- Initial release: platform-agnostic TradingView Advanced Charts WebView engine copied verbatim from `metamask-mobile`'s `AdvancedChart/webview/src` ([#9762](https://github.com/MetaMask/core/pull/9762), [#10521](https://github.com/MetaMask/core/pull/10521))

[Unreleased]: https://github.com/MetaMask/core/compare/@metamask/advanced-chart-core@3.0.0...HEAD
[3.0.0]: https://github.com/MetaMask/core/compare/@metamask/advanced-chart-core@2.1.0...@metamask/advanced-chart-core@3.0.0
[2.1.0]: https://github.com/MetaMask/core/compare/@metamask/advanced-chart-core@2.0.0...@metamask/advanced-chart-core@2.1.0
[2.0.0]: https://github.com/MetaMask/core/compare/@metamask/advanced-chart-core@1.2.0...@metamask/advanced-chart-core@2.0.0
[1.2.0]: https://github.com/MetaMask/core/compare/@metamask/advanced-chart-core@1.1.2...@metamask/advanced-chart-core@1.2.0
[1.1.2]: https://github.com/MetaMask/core/compare/@metamask/advanced-chart-core@1.1.1...@metamask/advanced-chart-core@1.1.2
[1.1.1]: https://github.com/MetaMask/core/compare/@metamask/advanced-chart-core@1.1.0...@metamask/advanced-chart-core@1.1.1
[1.1.0]: https://github.com/MetaMask/core/compare/@metamask/advanced-chart-core@1.0.0...@metamask/advanced-chart-core@1.1.0
[1.0.0]: https://github.com/MetaMask/core/releases/tag/@metamask/advanced-chart-core@1.0.0
