/**
 * Lighter API Adapter Utilities
 *
 * Adapters transforming zkLighter REST payloads into the MetaMask Perps API
 * canonical types. Portable: no mobile-specific imports; formatters are
 * injected via the MarketDataFormatters interface.
 *
 * Key differences from HyperLiquid:
 * - Prices/sizes are human-readable decimal strings in REST responses, but
 *   integers scaled by `supported_*_decimals` on the signing path.
 * - Position side is a `sign` field (1 = long, -1 = short).
 * - USDC collateral, single margin mode per account in the POC (cross).
 */

import { BigNumber } from 'bignumber.js';

import {
  LIGHTER_DATA_INTEGRITY_PREFIX,
  LIGHTER_FEE_TICK_SCALE,
  LIGHTER_MARGIN_MODE_ISOLATED,
  LIGHTER_MAX_LEVERAGE,
  isLighterVenueOrderId,
  parseLighterStrictDecimal,
} from '../constants/lighterConfig.js';
import { PERPS_CONSTANTS } from '../constants/perpsConfig.js';
import { accountReturnOnEquity } from '../internal/accountReturnOnEquity.js';
import { buildMarketNumericValues } from '../internal/marketNumericValues.js';
import type {
  AccountState,
  CrossMarginSummary,
  MarketDataFormatters,
  MarketInfo,
  Order,
  OrderFill,
  PerpsMarketData,
  Position,
  PositionTriggerOrder,
  PriceUpdate,
  PublicTrade,
  TriggerOrderType,
} from '../types/index.js';
import type {
  LighterApiOrder,
  LighterApiPosition,
  LighterOrderBookDetail,
  LighterOrderBookMeta,
  LighterRestTrade,
  LighterWsTrade,
  LighterSubAccount,
  LighterWsMarketStat,
  LighterWsUserStats,
} from '../types/lighter-types.js';
import { calculateOpenInterestUSD } from './marketDataTransform.js';
import {
  buildPositionTriggerOrderFromOrder,
  resolvePositionTriggerSummaryPrice,
} from './orderTypes.js';
import {
  buildPublicTrade,
  sortPublicTradesNewestFirst,
} from './publicTrades.js';

/**
 * Parse an account-state number at the untrusted venue boundary. Account
 * balances feed trading availability and must never accept prefix parses or
 * propagate NaN/Infinity into canonical state.
 *
 * @param value - Raw venue decimal string.
 * @param field - Field identity for the integrity error.
 * @returns A finite, fully parsed number.
 */
function parseStrictAccountDecimal(value: string, field: string): number {
  const parsed = parseLighterStrictDecimal(value);
  if (parsed === null || !Number.isFinite(parsed)) {
    throw new Error(
      `${LIGHTER_DATA_INTEGRITY_PREFIX} ${field} '${String(value)}'`,
    );
  }
  return parsed;
}

/**
 * Format a price change value with sign prefix.
 *
 * @param change - The price change value to format.
 * @param formatters - Injectable formatters for platform-agnostic formatting.
 * @returns The formatted change string with sign and dollar symbol.
 */
function formatChange(
  change: number,
  formatters: MarketDataFormatters,
): string {
  if (isNaN(change) || !isFinite(change) || change === 0) {
    return '$0.00';
  }

  const formatted = formatters.formatPerpsFiat(Math.abs(change), {
    ranges: formatters.priceRangesUniversal,
  });
  const valueWithoutDollar = formatted.replace('$', '');
  return change > 0 ? `+$${valueWithoutDollar}` : `-$${valueWithoutDollar}`;
}

// ============================================================================
// Market Transformation
// ============================================================================

/**
 * Transform a Lighter order book meta entry into canonical MarketInfo.
 *
 * @param market - Market metadata from `GET /api/v1/orderBooks`.
 * @param maxLeverage - Verified per-market leverage from margin metadata.
 * @returns MetaMask Perps API market info object.
 */
export function adaptMarketFromLighter(
  market: LighterOrderBookMeta,
  maxLeverage: number,
): MarketInfo {
  if (!Number.isSafeInteger(maxLeverage) || maxLeverage <= 0) {
    throw new Error(
      `${LIGHTER_DATA_INTEGRITY_PREFIX} missing authoritative leverage for ${market.symbol}`,
    );
  }
  return {
    name: market.symbol,
    szDecimals: market.supportedSizeDecimals,
    priceDecimals: market.supportedPriceDecimals,
    maxLeverage,
    marginTableId: 0, // Lighter does not use margin tables
    minimumOrderSize: parseFloat(market.minQuoteAmount),
    providerId: 'lighter',
    ...(market.status === 'active' ? {} : { isDelisted: true as const }),
  };
}

/**
 * Lighter reports open interest in base units; convert it to USD with
 * `calculateOpenInterestUSD`, as Hyperliquid does.
 *
 * @param baseAmount - Open interest in base units.
 * @param price - Price to convert at.
 * @returns Open interest in USD, or undefined without a positive price or a
 * finite amount.
 */
function toUsdOpenInterest(
  baseAmount: number | undefined,
  price: number,
): number | undefined {
  if (!(price > 0)) {
    return undefined;
  }
  const usd = calculateOpenInterestUSD(baseAmount, price);
  return Number.isFinite(usd) ? usd : undefined;
}

/**
 * Transform a Lighter order book detail into UI-ready PerpsMarketData.
 *
 * @param detail - Market stats from `GET /api/v1/orderBookDetails`.
 * @param formatters - Injectable formatters for platform-agnostic formatting.
 * @returns MetaMask Perps API market data object.
 */
export function adaptMarketDataFromLighter(
  detail: LighterOrderBookDetail,
  formatters: MarketDataFormatters,
): PerpsMarketData {
  const { minInitialMarginFraction } = detail;
  if (
    !Number.isFinite(minInitialMarginFraction) ||
    minInitialMarginFraction === undefined ||
    minInitialMarginFraction <= 0
  ) {
    throw new Error(
      `${LIGHTER_DATA_INTEGRITY_PREFIX} missing authoritative leverage for ${detail.symbol}`,
    );
  }
  const price = detail.lastTradePrice ?? 0;
  const changePercent = detail.dailyPriceChange ?? 0;
  // dailyPriceChange is a percentage; recover the absolute change.
  const changeAbs =
    changePercent === 0 ? 0 : (price * changePercent) / (100 + changePercent);

  const maxLeverage = Math.floor(10_000 / minInitialMarginFraction);
  if (!Number.isSafeInteger(maxLeverage) || maxLeverage <= 0) {
    throw new Error(
      `${LIGHTER_DATA_INTEGRITY_PREFIX} invalid authoritative leverage for ${detail.symbol}`,
    );
  }
  // The detail has no mark price, so convert at the last trade price.
  const openInterestUsd = toUsdOpenInterest(detail.openInterest, price);
  return {
    symbol: detail.symbol,
    name: detail.symbol,
    maxLeverage: `${maxLeverage}x`,
    price: formatters.formatPerpsFiat(price, {
      ranges: formatters.priceRangesUniversal,
    }),
    change24h: formatChange(changeAbs, formatters),
    change24hPercent: `${changePercent >= 0 ? '+' : ''}${changePercent.toFixed(2)}%`,
    volume: formatters.formatVolume(detail.dailyQuoteTokenVolume ?? 0),
    openInterest:
      openInterestUsd === undefined
        ? PERPS_CONSTANTS.FallbackPriceDisplay
        : formatters.formatVolume(openInterestUsd),
    numericValues: buildMarketNumericValues({
      price: detail.lastTradePrice,
      change24hPercent: detail.dailyPriceChange,
      volume: detail.dailyQuoteTokenVolume,
      openInterest: openInterestUsd,
    }),
  };
}

/**
 * Transform a Lighter order book detail into a canonical PriceUpdate for
 * price-stream subscribers (REST polling stands in for a WS feed in the POC).
 *
 * @param detail - Market stats from `GET /api/v1/orderBookDetails`.
 * @param timestamp - Update timestamp (injected for determinism in tests).
 * @returns MetaMask Perps API price update object.
 */
export function adaptPriceUpdateFromLighter(
  detail: LighterOrderBookDetail,
  timestamp: number,
): PriceUpdate {
  // The detail has no mark price, so convert at the last trade price.
  const openInterest = toUsdOpenInterest(
    detail.openInterest,
    detail.lastTradePrice,
  );
  return {
    symbol: detail.symbol,
    price: String(detail.lastTradePrice ?? 0),
    timestamp,
    percentChange24h: String(detail.dailyPriceChange ?? 0),
    volume24h: detail.dailyQuoteTokenVolume ?? 0,
    ...(openInterest !== undefined && { openInterest }),
    isTradable: detail.status === 'active',
  };
}

/**
 * Transform a `market_stats` WebSocket entry into a canonical PriceUpdate.
 * Richer than the REST fallback: carries mid/bid/ask, mark price, and funding.
 *
 * @param stat - Market stats entry from the `market_stats/all` WS channel.
 * @param timestamp - Update timestamp (injected for determinism in tests).
 * @returns MetaMask Perps API price update object.
 */
export function adaptPriceUpdateFromLighterWsStat(
  stat: LighterWsMarketStat,
  timestamp: number,
): PriceUpdate {
  const bestBid = parseFloat(stat.bestBidPrice);
  const bestAsk = parseFloat(stat.bestAskPrice);
  const spread =
    Number.isFinite(bestBid) && Number.isFinite(bestAsk)
      ? String(bestAsk - bestBid)
      : undefined;
  // The WebSocket stream reports open interest in USD already, unlike REST
  // `orderBookDetails`, which reports base units. Converting it again would
  // inflate the figure by the price (BTC shows trillions).
  const openInterest = parseFloat(stat.openInterest);
  return {
    symbol: stat.symbol,
    price: stat.midPrice,
    timestamp,
    percentChange24h: String(stat.dailyPriceChange ?? 0),
    bestBid: stat.bestBidPrice,
    bestAsk: stat.bestAskPrice,
    spread,
    markPrice: stat.markPrice,
    oraclePrice: stat.indexPrice,
    funding: parseFloat(stat.currentFundingRate ?? stat.fundingRate ?? '0'),
    ...(Number.isFinite(openInterest) && { openInterest }),
    volume24h: stat.dailyQuoteTokenVolume ?? 0,
    isTradable: true,
  };
}

/**
 * Transform a `user_stats` WebSocket stats block into canonical AccountState.
 *
 * @param stats - Stats block from the `user_stats/{account_index}` channel.
 * @returns MetaMask Perps API account state object.
 */
export function adaptAccountStateFromLighterUserStats(
  stats: LighterWsUserStats,
): AccountState {
  const collateral = parseStrictAccountDecimal(
    stats.collateral,
    'WebSocket collateral',
  );
  const available = parseStrictAccountDecimal(
    stats.availableBalance,
    'WebSocket available balance',
  );
  const portfolioValue = parseStrictAccountDecimal(
    stats.portfolioValue,
    'WebSocket portfolio value',
  );
  const marginUsed = Math.max(collateral - available, 0);
  const unrealizedPnl = portfolioValue - collateral;
  return {
    totalBalance: String(portfolioValue),
    spendableBalance: String(available),
    withdrawableBalance: String(available),
    // Lighter collateral is already the account value. There is no separate
    // spot USDC to add, and this read is a known account, so the amount is 0
    // rather than unknown.
    spotCollateral: '0',
    marginUsed: String(marginUsed),
    unrealizedPnl: String(unrealizedPnl),
    // Same rate as the REST account state: '0' only when no margin is used.
    returnOnEquity: String(
      accountReturnOnEquity(unrealizedPnl, marginUsed)?.toNumber() ?? 0,
    ),
  };
}

/**
 * Transform a Lighter trade (REST `/trades` or WS `account_all_trades`) into
 * a canonical OrderFill from the perspective of `accountIndex`.
 *
 * @param trade - Trade entry (post-camelization).
 * @param symbol - Market symbol resolved from the market id.
 * @param accountIndex - The account whose perspective determines the side.
 * @returns MetaMask Perps API order fill object.
 */
/**
 * Derive the lifecycle direction of a fill from the venue's
 * position-before context, in the vocabulary client transforms consume
 * (`Open Long`, `Close Short`, `Long > Short`, ...).
 *
 * The venue reports the side's SIGNED position size before the trade —
 * positive long, negative short — captured on live mainnet rows (a
 * 50-tick taker reducing a short reports `taker_position_size_before:
 * '-0.012425'`), and whether its sign changed. The signed size makes the
 * lifecycle definitive on its own: buying a long or selling a short adds
 * to it, the opposite side reduces, and a reduce larger than the
 * position's magnitude crossed zero. Realized pnl disambiguates nothing
 * here anymore; it stays a validated, independently surfaced field.
 *
 * @param context - Trade side, size, and position-before data.
 * @param context.isBuy - Whether our side bought.
 * @param context.size - Trade size (base units, absolute).
 * @param context.positionBefore - Our side's signed position size before.
 * @returns Client-facing direction string.
 */
export function deriveLighterFillDirection(context: {
  isBuy: boolean;
  size: number;
  positionBefore: number;
}): string {
  const { isBuy, size, positionBefore } = context;
  if (!Number.isFinite(positionBefore)) {
    return isBuy ? 'Buy' : 'Sell';
  }
  if (positionBefore === 0) {
    return isBuy ? 'Open Long' : 'Open Short';
  }
  // Adding to an existing position keeps the side-only vocabulary.
  const reduces = positionBefore > 0 ? !isBuy : isBuy;
  if (!reduces) {
    return isBuy ? 'Buy' : 'Sell';
  }
  // Reducing is definitive under the signed convention: a size larger
  // than the position's magnitude crossed zero (a flip); anything else
  // closed it, fully when the sizes match and partially when they do not.
  if (size > Math.abs(positionBefore) * 1.000001) {
    return isBuy ? 'Short > Long' : 'Long > Short';
  }
  return isBuy ? 'Close Short' : 'Close Long';
}

/**
 * Parse one venue fee rate (in fee ticks) without treating malformed
 * supplied values as an omitted zero.
 *
 * The venue omits the field when the rate is zero, so `undefined` maps to
 * zero; any present value must be a finite nonnegative fee-tick rate — the
 * unit is verified against the venue's own formula and live payloads
 * (`fee = trade_quote_value × fee_value / 1e6`, so 100 ticks are 1 bp).
 *
 * @param value - Raw maker or taker fee.
 * @param tradeId - Trade identity for error context.
 * @param role - Fee role for error context.
 * @returns The fee-tick rate, with undefined mapped to venue-zero.
 */
function parseLighterTradeFeeTicks(
  value: unknown,
  tradeId: number,
  role: 'maker' | 'taker' | 'integrator maker' | 'integrator taker',
): number {
  let parsed: number | null;
  if (value === undefined) {
    parsed = 0;
  } else if (typeof value === 'number') {
    parsed = value;
  } else if (typeof value === 'string') {
    parsed = parseLighterStrictDecimal(value);
  } else {
    parsed = null;
  }
  if (parsed === null || !Number.isFinite(parsed) || parsed < 0) {
    throw new Error(
      `${LIGHTER_DATA_INTEGRITY_PREFIX} trade ${tradeId} has invalid ${role} fee`,
    );
  }
  return parsed;
}

/**
 * The trade's quote value in USDC, the base the venue's fee formula applies
 * to. REST trade rows carry `usd_amount` (the venue's own quote value); a
 * row without one falls back to `size × price`, which is exactly what the
 * venue writes there for perpetual trades.
 *
 * @param trade - Trade row under adaptation.
 * @param size - Parsed trade size.
 * @param price - Parsed trade price.
 * @param tradeId - Trade identity for error context.
 * @returns The quote value in USDC.
 */
function parseLighterTradeQuoteValue(
  trade: LighterRestTrade | LighterWsTrade,
  size: number,
  price: number,
  tradeId: number,
): number {
  if (trade.usdAmount === undefined) {
    return size * price;
  }
  const parsed = parseLighterStrictDecimal(trade.usdAmount);
  if (parsed === null || !Number.isFinite(parsed) || parsed < 0) {
    throw new Error(
      `${LIGHTER_DATA_INTEGRITY_PREFIX} trade ${tradeId} has invalid usd amount`,
    );
  }
  return parsed;
}

/**
 * The USDC fee one side paid on a trade, from the venue's own rate: the
 * documented formula `trade_quote_value × fee_value / 1e6`, floored to the
 * USDC ledger's six decimals the way a balance deduction is. Flooring never
 * overstates what the side paid.
 *
 * @param quoteValue - The trade's quote value in USDC.
 * @param feeTicks - The side's effective fee rate in fee ticks.
 * @returns The fee as a USDC decimal string; `'0'` when nothing was charged.
 */
function formatLighterFillFee(quoteValue: number, feeTicks: number): string {
  const fee = new BigNumber(quoteValue)
    .times(feeTicks)
    .dividedBy(LIGHTER_FEE_TICK_SCALE)
    .decimalPlaces(6, BigNumber.ROUND_DOWN);
  return fee.isZero() ? '0' : fee.toFixed();
}

/**
 * Adapt Lighter public trades (REST `recentTrades` or the `trade/{market_id}`
 * channel, camelized) to {@link PublicTrade}, newest first. Trades for
 * another market and malformed trades are dropped. A maker ask means the
 * taker (aggressor) bought.
 *
 * @param trades - Camelized venue trades.
 * @param marketId - Requested market; other markets are dropped.
 * @param symbol - Symbol to stamp on each trade.
 * @returns The trades for the market, newest first.
 */
export function adaptPublicTradesFromLighter(
  trades: readonly unknown[],
  marketId: number,
  symbol: string,
): PublicTrade[] {
  const adapted: PublicTrade[] = [];
  for (const raw of trades) {
    if (raw === null || typeof raw !== 'object') {
      continue;
    }
    const trade = raw as Partial<Record<string, unknown>>;
    if (trade.marketId !== marketId || typeof trade.isMakerAsk !== 'boolean') {
      continue;
    }
    let id: string | undefined;
    if (typeof trade.tradeIdStr === 'string') {
      id = trade.tradeIdStr;
    } else if (
      typeof trade.tradeId === 'number' &&
      Number.isSafeInteger(trade.tradeId) &&
      trade.tradeId >= 0
    ) {
      id = String(trade.tradeId);
    }
    const publicTrade = buildPublicTrade({
      id,
      symbol,
      price: trade.price,
      size: trade.size,
      side: trade.isMakerAsk ? 'buy' : 'sell',
      timestamp: trade.timestamp,
      txHash: typeof trade.txHash === 'string' ? trade.txHash : undefined,
      providerId: 'lighter',
    });
    if (publicTrade) {
      adapted.push(publicTrade);
    }
  }
  return sortPublicTradesNewestFirst(adapted);
}

export function adaptFillFromLighterTrade(
  trade: LighterRestTrade | LighterWsTrade,
  symbol: string,
  accountIndex: number,
): OrderFill {
  // The trade id and the account indexes are safe integers today. The ask
  // and bid ORDER ids are not: captured mainnet rows carry them beyond the
  // safe-integer range, where the JSON number is rounded, so their paired
  // decimal-string form is the exact identity (see isLighterVenueOrderId).
  const identifiers = [
    ['trade id', trade.tradeId],
    ['market id', trade.marketId],
    ['ask account id', trade.askAccountId],
    ['bid account id', trade.bidAccountId],
  ] as const;
  for (const [field, value] of identifiers) {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new Error(
        `${LIGHTER_DATA_INTEGRITY_PREFIX} trade ${String(trade.tradeId)} has invalid ${field}`,
      );
    }
  }
  for (const [field, value, idStr] of [
    ['ask id', trade.askId, trade.askIdStr],
    ['bid id', trade.bidId, trade.bidIdStr],
  ] as const) {
    if (!isLighterVenueOrderId(value, idStr)) {
      throw new Error(
        `${LIGHTER_DATA_INTEGRITY_PREFIX} trade ${String(trade.tradeId)} has invalid ${field}`,
      );
    }
  }
  // The string form is byte-exact; the numeric form rounds above the
  // safe-integer range, so it is only a fallback for rows without one.
  const exactIdentity = (value: number, idStr: string | undefined): string =>
    idStr ?? String(value);
  const accountIsAsk = trade.askAccountId === accountIndex;
  const accountIsBid = trade.bidAccountId === accountIndex;
  if (accountIsAsk === accountIsBid) {
    throw new Error(
      `${LIGHTER_DATA_INTEGRITY_PREFIX} account ${accountIndex} is not an unambiguous participant in trade ${trade.tradeId}`,
    );
  }
  const size = parseLighterStrictDecimal(trade.size);
  const price = parseLighterStrictDecimal(trade.price);
  if (size === null || !Number.isFinite(size) || size <= 0) {
    throw new Error(
      `${LIGHTER_DATA_INTEGRITY_PREFIX} trade ${trade.tradeId} has invalid size`,
    );
  }
  if (price === null || !Number.isFinite(price) || price <= 0) {
    throw new Error(
      `${LIGHTER_DATA_INTEGRITY_PREFIX} trade ${trade.tradeId} has invalid price`,
    );
  }
  if (!Number.isSafeInteger(trade.timestamp) || trade.timestamp < 0) {
    throw new Error(
      `${LIGHTER_DATA_INTEGRITY_PREFIX} trade ${trade.tradeId} has invalid timestamp`,
    );
  }
  if (typeof trade.isMakerAsk !== 'boolean') {
    throw new Error(
      `${LIGHTER_DATA_INTEGRITY_PREFIX} trade ${trade.tradeId} is missing maker-role context`,
    );
  }
  // Our side's role decides which fee applies. The venue includes the fee
  // fields only when nonzero, and their wire unit is verified: an effective
  // rate in fee ticks (1e6 = 100%), with the USDC fee paid computed as
  // `trade_quote_value × fee_value / 1e6`. A valid nonzero counterparty
  // fee is allowed, but malformed supplied counterparty data still
  // invalidates the venue row.
  const accountIsMaker = accountIsAsk === trade.isMakerAsk;
  const makerFeeTicks = parseLighterTradeFeeTicks(
    trade.makerFee,
    trade.tradeId,
    'maker',
  );
  const takerFeeTicks = parseLighterTradeFeeTicks(
    trade.takerFee,
    trade.tradeId,
    'taker',
  );
  // The integrator fee is a separate charge on top of the venue's own
  // rate, credited to the partner account the order attributed to. The
  // side's role selects which pair applies; the same fail-closed parse
  // applies to it, because a malformed row is malformed either way.
  const integratorMakerFeeTicks = parseLighterTradeFeeTicks(
    trade.integratorMakerFee,
    trade.tradeId,
    'integrator maker',
  );
  const integratorTakerFeeTicks = parseLighterTradeFeeTicks(
    trade.integratorTakerFee,
    trade.tradeId,
    'integrator taker',
  );
  const ourFeeTicks = accountIsMaker ? makerFeeTicks : takerFeeTicks;
  const ourIntegratorFeeTicks = accountIsMaker
    ? integratorMakerFeeTicks
    : integratorTakerFeeTicks;
  const hasFee = ourFeeTicks > 0 || ourIntegratorFeeTicks > 0;
  // A zero-fee row never reads the quote value: the venue's omitted amount
  // cannot break an otherwise valid fill.
  const quoteValue = hasFee
    ? parseLighterTradeQuoteValue(trade, size, price, trade.tradeId)
    : 0;
  const fee = hasFee
    ? formatLighterFillFee(quoteValue, ourFeeTicks + ourIntegratorFeeTicks)
    : '0';
  const metamaskFee =
    ourIntegratorFeeTicks === 0
      ? undefined
      : formatLighterFillFee(quoteValue, ourIntegratorFeeTicks);
  const isBuy = !accountIsAsk;
  // The account's maker/taker role selects the matching pre-trade position
  // context: a SIGNED size (positive long, negative short — captured on
  // live mainnet rows). Omitted sign-change flags carry no direction
  // information anymore; malformed supplied context still fails closed.
  const positionBeforeRaw = accountIsMaker
    ? trade.makerPositionSizeBefore
    : trade.takerPositionSizeBefore;
  const positionBefore = parseLighterStrictDecimal(positionBeforeRaw);
  const signChanged = accountIsMaker
    ? trade.makerPositionSignChanged
    : trade.takerPositionSignChanged;
  if (
    positionBefore === null ||
    !Number.isFinite(positionBefore) ||
    (signChanged !== undefined && typeof signChanged !== 'boolean')
  ) {
    throw new Error(
      `${LIGHTER_DATA_INTEGRITY_PREFIX} trade ${trade.tradeId} is missing valid position context`,
    );
  }
  const pnl = accountIsAsk ? trade.askAccountPnl : trade.bidAccountPnl;
  // Omitted amounts remain unknown, including closes and flips. Position
  // context can establish direction without establishing the realized amount.
  const parsedPnl =
    pnl === undefined ? undefined : parseLighterStrictDecimal(pnl);
  if (
    parsedPnl === null ||
    (pnl !== undefined &&
      (typeof pnl !== 'string' || !Number.isFinite(parsedPnl)))
  ) {
    throw new Error(
      `${LIGHTER_DATA_INTEGRITY_PREFIX} trade ${trade.tradeId} is missing valid account pnl`,
    );
  }
  const direction = deriveLighterFillDirection({
    isBuy,
    size,
    positionBefore,
  });
  // The signed pre-trade position IS the start position: opens act from
  // zero, reductions from the signed size the fill acted on. Clients size
  // flip displays from this.
  const startPosition = String(positionBefore);
  return {
    // The venue's exact decimal-string identity when it supplies one; the
    // numeric form rounds above the safe-integer range.
    orderId: exactIdentity(
      accountIsAsk ? trade.askId : trade.bidId,
      accountIsAsk ? trade.askIdStr : trade.bidIdStr,
    ),
    // Lighter's unique execution id. Order id alone cannot separate two
    // fills of one order.
    fillId: trade.tradeIdStr ?? String(trade.tradeId),
    symbol,
    side: accountIsAsk ? 'sell' : 'buy',
    size: trade.size,
    price: trade.price,
    // The venue reports realized pnl per side of the trade.
    ...(pnl === undefined ? {} : { pnl }),
    direction,
    startPosition,
    fee,
    feeToken: 'USDC',
    timestamp: trade.timestamp,
    // Lets clients apply venue-specific presentation rules (e.g. the
    // ambiguous side-only vocabulary) without guessing the source.
    providerId: 'lighter',
    ...(metamaskFee === undefined ? {} : { metamaskFee }),
  };
}

// ============================================================================
// Position Transformation
// ============================================================================

/**
 * Margin a Lighter position uses: its value times the initial margin
 * fraction, a percentage (e.g. "20" => 5x leverage).
 *
 * @param positionValue - Position value in USDC.
 * @param initialMarginFraction - Initial margin fraction, in percent.
 * @returns Margin used in USDC, or undefined without a positive fraction.
 */
function deriveLighterPositionMarginUsed(
  positionValue: number,
  initialMarginFraction: number,
): number | undefined {
  return Number.isFinite(initialMarginFraction) && initialMarginFraction > 0
    ? (positionValue * initialMarginFraction) / 100
    : undefined;
}

/**
 * Transform a Lighter account position into canonical Position.
 *
 * @param position - Position entry from an account payload.
 * @param maxLeverage - Per-market max leverage (venue margin fractions).
 * @returns MetaMask Perps API position object.
 */
export function adaptPositionFromLighter(
  position: LighterApiPosition,
  maxLeverage: number = LIGHTER_MAX_LEVERAGE,
): Position {
  // Venue-input integrity boundary: the REST layer type-casts JSON without
  // runtime validation, and a prefix-parsed '0.1oops' would become a
  // canonical '0.1' that TP/SL cover-sizing and close paths then SIGN.
  // The documented representation is a NONNEGATIVE magnitude with sign
  // exactly 1 or -1: a negative magnitude with sign 1 would flip the
  // canonical direction and make close/TPSL act opposite the real
  // position; sign 0/2/'1' would be silently coerced by a > 0 ternary.
  const magnitude = parseLighterStrictDecimal(position.position);
  if (magnitude === null || !Number.isFinite(magnitude) || magnitude < 0) {
    throw new Error(
      `${LIGHTER_DATA_INTEGRITY_PREFIX} position size '${position.position}' for ${position.symbol}`,
    );
  }
  // The documented contract is sign EXACTLY 1 or -1, including for flat
  // positions (zero magnitudes are filtered downstream); anything else is
  // malformed venue data, never something to coerce.
  if (position.sign !== 1 && position.sign !== -1) {
    throw new Error(
      `${LIGHTER_DATA_INTEGRITY_PREFIX} position sign '${String(position.sign)}' for ${position.symbol}`,
    );
  }
  const size = magnitude * position.sign;
  // Malformed values must not turn into NaN margin or RoE.
  const positionValue = parseStrictAccountDecimal(
    position.positionValue,
    `REST position value for ${position.symbol}`,
  );
  const unrealizedPnl = parseStrictAccountDecimal(
    position.unrealizedPnl,
    `REST unrealized PnL for ${position.symbol}`,
  );
  const marginFraction =
    parseLighterStrictDecimal(position.initialMarginFraction) ?? Number.NaN;
  // initialMarginFraction is a percentage (e.g. "20" => 5x leverage).
  // Without a usable fraction leverage, margin and RoE are unknown, not 1x.
  const derivedMargin = deriveLighterPositionMarginUsed(
    positionValue,
    marginFraction,
  );
  if (derivedMargin === undefined && size !== 0) {
    throw new Error(
      `${LIGHTER_DATA_INTEGRITY_PREFIX} initial margin fraction '${String(position.initialMarginFraction)}' for open position ${position.symbol}`,
    );
  }
  const leverageValue =
    derivedMargin === undefined ? undefined : Math.round(100 / marginFraction);
  // A flat row (filtered downstream) uses no margin.
  const marginUsed = derivedMargin ?? 0;
  // Optional on the wire: without it the collateral stays unknown.
  const allocatedMargin =
    position.marginMode === 1
      ? parseLighterStrictDecimal(position.allocatedMargin ?? '')
      : null;
  const liquidationPrice = parseFloat(position.liquidationPrice);

  return {
    symbol: position.symbol,
    size: String(size),
    entryPrice: position.avgEntryPrice,
    positionValue: position.positionValue,
    unrealizedPnl: position.unrealizedPnl,
    marginUsed: String(marginUsed),
    ...(allocatedMargin !== null &&
    Number.isFinite(allocatedMargin) &&
    allocatedMargin >= 0
      ? { allocatedMargin: position.allocatedMargin }
      : {}),
    leverage: {
      // Older venue captures omit marginMode and therefore retain the
      // historical cross default. Current payloads use 1 for isolated.
      type: position.marginMode === 1 ? 'isolated' : 'cross',
      value: leverageValue,
    },
    liquidationPrice:
      isNaN(liquidationPrice) || liquidationPrice === 0
        ? null
        : position.liquidationPrice,
    maxLeverage,
    // A fraction (0.1 = 10%), the unit Hyperliquid positions use.
    returnOnEquity: marginUsed > 0 ? String(unrealizedPnl / marginUsed) : '0',
    // The account payload carries no funding, so cumulativeFunding is
    // omitted (unknown) rather than reported as zero.
    takeProfitCount: 0,
    stopLossCount: 0,
    providerId: 'lighter',
  };
}

/**
 * Keep `parentOrderId` only while the parent order is still open. Once an
 * entry fills, its TP/SL are ordinary position protection and must no longer
 * read as children of a resting order (matches Hyperliquid).
 *
 * @param orders - Open orders adapted from Lighter.
 * @returns The orders, without links to parents that are no longer open.
 */
export function dropFilledParentLinks(orders: Order[]): Order[] {
  const openIds = new Set(orders.map((order) => order.orderId));
  return orders.map((order) => {
    if (!order.parentOrderId || openIds.has(order.parentOrderId)) {
      return order;
    }
    const { parentOrderId: _filledParent, ...rest } = order;
    return rest;
  });
}

/**
 * Attach open reduce-only trigger orders to the positions they close.
 *
 * Lighter account payloads carry no TP/SL, so the protection is read from the
 * open orders. Orders that still carry a `parentOrderId` (the TP/SL of a
 * resting entry) are excluded, so callers pass orders already normalized by
 * `dropFilledParentLinks`.
 *
 * @param positions - Adapted positions without TP/SL.
 * @param orders - Open orders, or undefined while they are unknown.
 * @returns Positions with TP/SL fields, unchanged when orders are unknown.
 */
export function attachLighterPositionTriggers(
  positions: Position[],
  orders: Order[] | undefined,
): Position[] {
  if (!orders) {
    return positions;
  }
  return positions.map((position) => {
    const closeSide = parseFloat(position.size) > 0 ? 'sell' : 'buy';
    const triggers = orders
      .filter(
        (order) =>
          order.symbol === position.symbol &&
          order.reduceOnly &&
          order.side === closeSide &&
          !order.parentOrderId,
      )
      .map((order) =>
        buildPositionTriggerOrderFromOrder({
          order,
          positionSize: position.size,
          entryPrice: position.entryPrice,
        }),
      )
      .filter((trigger): trigger is PositionTriggerOrder => Boolean(trigger));
    const takeProfitOrders = triggers.filter(
      (trigger) => trigger.direction === 'take_profit',
    );
    const stopLossOrders = triggers.filter(
      (trigger) => trigger.direction === 'stop',
    );
    return {
      ...position,
      takeProfitOrders,
      stopLossOrders,
      takeProfitCount: takeProfitOrders.length,
      stopLossCount: stopLossOrders.length,
      takeProfitPrice: resolvePositionTriggerSummaryPrice({
        triggerOrders: takeProfitOrders,
      }),
      stopLossPrice: resolvePositionTriggerSummaryPrice({
        triggerOrders: stopLossOrders,
      }),
    };
  });
}

// ============================================================================
// Account Transformation
// ============================================================================

/**
 * Transform a Lighter sub-account into canonical AccountState.
 *
 * @param account - Sub-account payload from `account`/`accountsByL1Address`.
 * @returns MetaMask Perps API account state object.
 */
export function adaptAccountStateFromLighter(
  account: LighterSubAccount,
): AccountState {
  const collateral = parseStrictAccountDecimal(
    account.collateral,
    'REST collateral',
  );
  const available = parseStrictAccountDecimal(
    account.availableBalance,
    'REST available balance',
  );
  const { positions } = account;
  if (!positions) {
    // Without positions, unrealized PnL and the total balance are unknown.
    throw new Error(`${LIGHTER_DATA_INTEGRITY_PREFIX} REST positions missing`);
  }
  const unrealizedPnl = positions.reduce(
    (sum, position) =>
      sum +
      parseStrictAccountDecimal(
        position.unrealizedPnl,
        `REST unrealized PnL for ${position.symbol}`,
      ),
    0,
  );
  const marginUsed = Math.max(collateral - available, 0);
  const totalBalance = collateral + unrealizedPnl;

  return {
    totalBalance: String(totalBalance),
    spendableBalance: String(available),
    withdrawableBalance: String(available),
    // Lighter collateral is already the account value. There is no separate
    // spot USDC to add, and this read is a known account, so the amount is 0
    // rather than unknown.
    spotCollateral: '0',
    marginUsed: String(marginUsed),
    unrealizedPnl: String(unrealizedPnl),
    // '0' only when no margin is used, as before.
    returnOnEquity: String(
      accountReturnOnEquity(unrealizedPnl, marginUsed)?.toNumber() ?? 0,
    ),
    providerId: 'lighter',
  };
}

/**
 * Build the cross-margin summary from a Lighter sub-account's positions.
 *
 * Open cross positions contribute their value to notional, their margin to
 * margin used and value times the market's maintenance fraction to
 * maintenance margin. Account value is the total balance less isolated
 * positions' unrealized PnL.
 *
 * @param account - Sub-account payload from `account`.
 * @param totalBalance - The account's adapted total balance.
 * @param getMaintenanceFraction - Maintenance margin fraction (0.024 = 2.4%)
 * for a market symbol, or undefined when the market has none.
 * @returns The cross-margin summary, or undefined when the payload omits
 * positions or an open cross position has no maintenance or initial margin
 * fraction.
 */
export function adaptCrossMarginSummaryFromLighter(
  account: LighterSubAccount,
  totalBalance: string,
  getMaintenanceFraction: (symbol: string) => number | undefined,
): CrossMarginSummary | undefined {
  // Omitted positions are not evidence of zero exposure.
  if (!account.positions) {
    return undefined;
  }
  let isolatedUnrealizedPnl = 0;
  let notional = 0;
  let marginUsed = 0;
  let maintenanceMargin = 0;
  for (const position of account.positions) {
    const unrealizedPnl = parseStrictAccountDecimal(
      position.unrealizedPnl,
      `REST unrealized PnL for ${position.symbol}`,
    );
    if (position.marginMode === LIGHTER_MARGIN_MODE_ISOLATED) {
      isolatedUnrealizedPnl += unrealizedPnl;
      continue;
    }
    const size = parseStrictAccountDecimal(
      position.position,
      `REST position size for ${position.symbol}`,
    );
    if (size === 0) {
      continue;
    }
    const positionValue = parseStrictAccountDecimal(
      position.positionValue,
      `REST position value for ${position.symbol}`,
    );
    if (position.initialMarginFraction === undefined) {
      return undefined;
    }
    const initialMarginFraction = parseStrictAccountDecimal(
      position.initialMarginFraction,
      `REST initial margin fraction for ${position.symbol}`,
    );
    const maintenanceFraction = getMaintenanceFraction(position.symbol);
    if (maintenanceFraction === undefined) {
      return undefined;
    }
    const positionMargin = deriveLighterPositionMarginUsed(
      positionValue,
      initialMarginFraction,
    );
    if (positionMargin === undefined) {
      return undefined;
    }
    notional += positionValue;
    marginUsed += positionMargin;
    maintenanceMargin += positionValue * maintenanceFraction;
  }
  return {
    accountValue: String(
      parseStrictAccountDecimal(totalBalance, 'total balance') -
        isolatedUnrealizedPnl,
    ),
    maintenanceMargin: String(maintenanceMargin),
    marginUsed: String(marginUsed),
    notional: String(notional),
  };
}

// ============================================================================
// Order Transformation
// ============================================================================

/**
 * Map a Lighter order status string onto the canonical status union.
 *
 * @param status - Raw status from the Lighter API.
 * @returns Canonical order status.
 */
export function adaptOrderStatus(status: string): Order['status'] {
  switch (status) {
    case 'open':
    case 'pending':
    case 'in-progress':
      return 'open';
    case 'filled':
      return 'filled';
    case 'canceled':
    case 'cancelled':
    case 'canceled-post-only':
    case 'canceled-reduce-only':
    case 'canceled-position-not-allowed':
    case 'canceled-margin-not-allowed':
    case 'canceled-too-much-slippage':
    case 'canceled-not-enough-liquidity':
    case 'canceled-self-trade':
    case 'canceled-expired':
    case 'canceled-oco':
    case 'canceled-child':
    case 'canceled-liquidation':
    case 'canceled-invalid-balance':
      return 'canceled';
    default:
      throw new Error(
        `${LIGHTER_DATA_INTEGRITY_PREFIX} unknown order status '${status}'`,
      );
  }
}

/**
 * Transform a Lighter active order into canonical Order.
 *
 * @param order - Order entry from `GET /api/v1/accountActiveOrders`.
 * @param symbol - Market symbol for the order's `marketIndex`.
 * @returns MetaMask Perps API order object.
 */
export function adaptOrderFromLighter(
  order: LighterApiOrder,
  symbol: string,
): Order {
  const original = parseFloat(order.initialBaseAmount);
  const remaining = parseFloat(order.remainingBaseAmount);
  // Canceled orders have zero remaining size even when nothing filled.
  const filled =
    order.filledBaseAmount === undefined
      ? Math.max(original - remaining, 0)
      : parseFloat(order.filledBaseAmount);

  const isTrigger = !['market', 'limit', 'twap'].includes(order.type);
  const triggerPrice =
    order.triggerPrice !== undefined && parseFloat(order.triggerPrice) > 0
      ? order.triggerPrice
      : undefined;
  // Semantic trigger typing: without it, a TP/SL renders as a generic
  // Limit order in clients. Venue trigger orders execute market-on-trigger
  // (IOC with a protection price), the -limit variants rest at a price.
  const triggerTypeMeta: Record<
    string,
    {
      orderType: 'market' | 'limit';
      triggerOrderType: TriggerOrderType;
      detailed: string;
    }
  > = {
    'take-profit': {
      orderType: 'market',
      triggerOrderType: 'take_profit_market',
      detailed: 'Take Profit Market',
    },
    'stop-loss': {
      orderType: 'market',
      triggerOrderType: 'stop_market',
      detailed: 'Stop Market',
    },
    'take-profit-limit': {
      orderType: 'limit',
      triggerOrderType: 'take_profit_limit',
      detailed: 'Take Profit Limit',
    },
    'stop-loss-limit': {
      orderType: 'limit',
      triggerOrderType: 'stop_limit',
      detailed: 'Stop Limit',
    },
  };
  const triggerMeta = triggerTypeMeta[order.type];
  const placementType =
    order.type === 'market' || order.type === 'twap' ? order.type : 'limit';
  // The venue links by number or exact decimal string; absent is 0 or '0'.
  // Number() rounds the string like `orderIndex`, so the result compares to
  // the `orderId` of the parent.
  const parentIndex = Math.max(
    order.parentOrderIndex ?? 0,
    Number(order.parentOrderId) || 0,
  );

  return {
    orderId: String(order.orderIndex),
    symbol,
    side: order.isAsk ? 'sell' : 'buy',
    orderType: triggerMeta?.orderType ?? placementType,
    ...(triggerMeta
      ? {
          triggerOrderType: triggerMeta.triggerOrderType,
          detailedOrderType: triggerMeta.detailed,
        }
      : {}),
    isTrigger,
    size: order.remainingBaseAmount,
    originalSize: order.initialBaseAmount,
    // On trigger orders `price` is the ±5% protection EXECUTION price;
    // the user-facing TP/SL level is `triggerPrice`.
    price: order.price,
    ...(triggerPrice === undefined ? {} : { triggerPrice }),
    filledSize: String(filled),
    remainingSize: order.remainingBaseAmount,
    status: adaptOrderStatus(order.status),
    // Order endpoints report seconds; preserve already-normalized millisecond
    // inputs. Trade timestamps are a separate millisecond wire contract.
    timestamp:
      order.timestamp < 1e12 ? order.timestamp * 1000 : order.timestamp,
    reduceOnly: Boolean(order.reduceOnly),
    ...(parentIndex > 0 ? { parentOrderId: String(parentIndex) } : {}),
    providerId: 'lighter',
  };
}
