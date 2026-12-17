import type { Hex } from '@metamask/byte-utils';
import { v4 as uuidv4 } from 'uuid';

import {
  SUBSCRIPTION_CLOID_CONFIG,
  TP_SL_CONFIG,
} from '../../constants/perpsConfig.js';
import type {
  FrontendOrder,
  SDKOrderParams,
} from '../../types/hyperliquid-types.js';
import type {
  Position,
  PositionTPSLLeg,
  PositionTriggerOrder,
} from '../../types/index.js';
import { adaptPositionTriggerOrderFromSDK } from '../../utils/hyperLiquidAdapter.js';
import { resolvePositionTriggerSummaryPrice } from '../../utils/orderTypes.js';

/**
 * Allocate an unmarked order identity, optionally checking for reuse within a batch.
 *
 * @param allocated - IDs already allocated for protection replacement or restoration.
 * @returns A unique client ID with the subscription layout and no fee flag.
 */
export const createUnmarkedCloid = (allocated?: Set<string>): Hex => {
  const unmarkedFlags = 0;
  const flags = unmarkedFlags.toString(16).padStart(2, '0');
  const entropy = uuidv4()
    .replace(/-/gu, '')
    .slice(0, SUBSCRIPTION_CLOID_CONFIG.EntropyHexLength);
  const cloid: Hex = `0x${SUBSCRIPTION_CLOID_CONFIG.ProgramId}${flags}${entropy}`;
  if (allocated?.has(cloid)) {
    throw new Error('Duplicate TP/SL client order identity');
  }
  allocated?.add(cloid);
  return cloid;
};

export type TpslOrderPlacementOutcome = {
  orderId?: string;
  state: 'resting' | 'filled' | 'waitingForTrigger' | 'rejected' | 'unknown';
};

export type RestorableTpslOrder = {
  orderId: number;
  order: SDKOrderParams;
  chargesMetamaskBuilderFee: boolean;
};

export type TpslProtectionRestorationOutcome = {
  restoredOrderIds: string[];
  success: boolean;
};

/** Restricts a TP/SL write to one leg and chooses how that leg fills. */
export type PositionTpslLegScope = {
  leg: PositionTPSLLeg;
  limitPrice?: string;
  maxSlippageBps?: number;
};

/**
 * Collect the order IDs of every TP/SL child carried by a parent order.
 *
 * HyperLiquid lists `normalTpsl` children both nested under their parent and as
 * top-level entries in `frontendOpenOrders`. Those children protect the pending
 * parent order rather than the position, so callers use this set to exclude them.
 *
 * @param orders - Raw frontend open orders for the account.
 * @returns The set of child order IDs.
 */
export function collectChildOrderIds(orders: FrontendOrder[]): Set<number> {
  const childOrderIds = new Set<number>();

  orders.forEach((order) => {
    order.children?.forEach((child) => {
      childOrderIds.add(child.oid);
    });
  });

  return childOrderIds;
}

/**
 * Group orders by market, so a per-position pass does not rescan every order.
 *
 * @param orders - Raw frontend open orders across all DEXs.
 * @returns Orders keyed by market symbol.
 */
export function groupOrdersBySymbol(
  orders: FrontendOrder[],
): Map<string, FrontendOrder[]> {
  const bySymbol = new Map<string, FrontendOrder[]>();

  orders.forEach((order) => {
    const existing = bySymbol.get(order.coin);
    if (existing) {
      existing.push(order);
    } else {
      bySymbol.set(order.coin, [order]);
    }
  });

  return bySymbol;
}

/**
 * Build the trigger-order view of a position: position-bound TP/SL plus
 * standalone (partial) reduce-only triggers on the same market, de-duplicated by
 * order ID and excluding children of pending parent orders.
 *
 * @param params - Collection parameters.
 * @param params.orders - Raw frontend open orders across all DEXs.
 * @param params.position - Position the triggers are attached to.
 * @param params.childOrderIds - Order IDs that belong to a pending parent order.
 * @returns The take profit and stop loss trigger orders for the position.
 */
export function collectPositionTriggerOrders(params: {
  orders: FrontendOrder[];
  position: Position;
  childOrderIds: Set<number>;
}): {
  takeProfitOrders: PositionTriggerOrder[];
  stopLossOrders: PositionTriggerOrder[];
  takeProfitPrice?: string;
  stopLossPrice?: string;
} {
  const { orders, position, childOrderIds } = params;

  const byOrderId = new Map<string, PositionTriggerOrder>();
  let takeProfitPrice: string | undefined;
  let stopLossPrice: string | undefined;

  orders.forEach((rawOrder) => {
    if (
      rawOrder.isTrigger &&
      rawOrder.reduceOnly &&
      rawOrder.isPositionTpsl === Boolean(TP_SL_CONFIG.UsePositionBoundTpsl)
    ) {
      if (rawOrder.orderType.includes('Take Profit')) {
        takeProfitPrice = rawOrder.triggerPx;
      } else if (rawOrder.orderType.includes('Stop')) {
        stopLossPrice = rawOrder.triggerPx;
      }
    }

    rawOrder.children?.forEach((childOrder) => {
      if (
        !childOrder.isTrigger ||
        !childOrder.reduceOnly ||
        childOrder.isPositionTpsl !== Boolean(TP_SL_CONFIG.UsePositionBoundTpsl)
      ) {
        return;
      }
      if (childOrder.orderType.includes('Take Profit')) {
        takeProfitPrice = childOrder.triggerPx;
      } else if (childOrder.orderType.includes('Stop')) {
        stopLossPrice = childOrder.triggerPx;
      }
    });

    if (
      rawOrder.coin !== position.symbol ||
      !rawOrder.isTrigger ||
      !rawOrder.reduceOnly ||
      childOrderIds.has(rawOrder.oid)
    ) {
      return;
    }

    const triggerOrder = adaptPositionTriggerOrderFromSDK({
      rawOrder,
      positionSize: position.size,
      entryPrice: position.entryPrice,
    });

    if (triggerOrder && !byOrderId.has(triggerOrder.orderId)) {
      byOrderId.set(triggerOrder.orderId, triggerOrder);
    }
  });

  const triggerOrders = Array.from(byOrderId.values());
  const takeProfitOrders = triggerOrders.filter(
    (order) => order.direction === 'take_profit',
  );
  const stopLossOrders = triggerOrders.filter(
    (order) => order.direction !== 'take_profit',
  );

  const takeProfitSummaryPrice = resolvePositionTriggerSummaryPrice({
    triggerOrders: takeProfitOrders,
    scannedPrice: takeProfitPrice,
  });
  const stopLossSummaryPrice = resolvePositionTriggerSummaryPrice({
    triggerOrders: stopLossOrders,
    scannedPrice: stopLossPrice,
  });

  return {
    takeProfitOrders,
    stopLossOrders,
    ...(takeProfitSummaryPrice && { takeProfitPrice: takeProfitSummaryPrice }),
    ...(stopLossSummaryPrice && { stopLossPrice: stopLossSummaryPrice }),
  };
}
