import { DETAILED_ORDER_TYPES } from '../../constants/orderTypes.js';
import type {
  OrderProcessingStatus,
  OrderType as HyperLiquidOrderType,
} from '../../types/hyperliquid-types.js';
import type { Order } from '../../types/index.js';

export const HISTORICAL_ORDER_TYPE_BY_DETAILED_TYPE = {
  [DETAILED_ORDER_TYPES.LIMIT]: 'limit',
  [DETAILED_ORDER_TYPES.MARKET]: 'market',
  [DETAILED_ORDER_TYPES.STOP_LIMIT]: 'limit',
  [DETAILED_ORDER_TYPES.STOP_MARKET]: 'market',
  [DETAILED_ORDER_TYPES.TAKE_PROFIT_LIMIT]: 'limit',
  [DETAILED_ORDER_TYPES.TAKE_PROFIT_MARKET]: 'market',
  [DETAILED_ORDER_TYPES.TWAP_SLICE]: 'market',
  [DETAILED_ORDER_TYPES.VAULT_CLOSE]: 'market',
  [DETAILED_ORDER_TYPES.SPOT_DUST_CONVERSION]: 'market',
} as const satisfies Record<HyperLiquidOrderType, Order['orderType']>;

export const HISTORICAL_ORDER_STATUS_BY_SDK_STATUS = {
  open: 'open',
  filled: 'filled',
  triggered: 'triggered',
  canceled: 'canceled',
  marginCanceled: 'canceled',
  vaultWithdrawalCanceled: 'canceled',
  openInterestCapCanceled: 'canceled',
  selfTradeCanceled: 'canceled',
  reduceOnlyCanceled: 'canceled',
  siblingFilledCanceled: 'canceled',
  delistedCanceled: 'canceled',
  liquidatedCanceled: 'canceled',
  outcomeSettledCanceled: 'canceled',
  scheduledCancel: 'canceled',
  internalCancel: 'canceled',
  reduceOnlyRejected: 'canceled',
  rejected: 'rejected',
  tickRejected: 'rejected',
  minTradeNtlRejected: 'rejected',
  perpMarginRejected: 'rejected',
  badAloPxRejected: 'rejected',
  iocCancelRejected: 'rejected',
  badTriggerPxRejected: 'rejected',
  marketOrderNoLiquidityRejected: 'rejected',
  positionIncreaseAtOpenInterestCapRejected: 'rejected',
  positionFlipAtOpenInterestCapRejected: 'rejected',
  tooAggressiveAtOpenInterestCapRejected: 'rejected',
  openInterestIncreaseRejected: 'rejected',
  insufficientSpotBalanceRejected: 'rejected',
  oracleRejected: 'rejected',
  perpMaxPositionRejected: 'rejected',
  tooManyOpenOrdersRejected: 'rejected',
} as const satisfies Record<OrderProcessingStatus, Order['status']>;
