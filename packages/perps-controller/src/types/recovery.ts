import type { Order, OrderResult } from './orders.js';
import type { Position, UpdatePositionTPSLParams } from './positions.js';
import type { PerpsProviderType } from './provider.js';

/** Observed protection outcome; independent legs have no sibling cancellation guarantee. */
export type PositionProtectionReceipt = {
  linkage: 'single' | 'equal-quantity-oco' | 'independent';
  legs: {
    role: 'take-profit' | 'stop-loss';
    /** Absent when the caller requested the captured full-position quantity. */
    requestedSize?: string;
    normalizedSize: string;
    clientOrderId?: string;
    orderId?: string;
    status:
      | 'unknown'
      | 'resting'
      | 'partially-filled'
      | 'filled'
      | 'canceled'
      | 'rejected';
  }[];
};

/**
 * A TP/SL protection change that could not be safely completed
 * automatically and requires an explicit new protection intent from the
 * user. Surfaced by providers with durable settlement state (Lighter).
 */
export type PerpsPendingManualRecovery = {
  /** Owning provider route; mandatory on aggregated recovery rows. */
  providerId?: PerpsProviderType;
  /** Issuing wallet/network scope when supplied by the provider. */
  walletAddress?: string;
  network?: string;
  /** Opaque selected source-operation identity, when explicit resolution is supported. */
  recoveryId?: string;
  symbol: string;
  /** Durable identity (address:accountIndex:apiKey:symbol). */
  settlementKey: string;
  recordedAt: number;
  /** Human-readable cause of the parked state. */
  reason: string;
  /** Whether the interrupted operation replaced or removed protection. */
  priorIntent: 'replace' | 'remove';
  /** Venue order ids still on the books when the state was parked. */
  survivingOrderIds: string[];
  /**
   * Original fixed coverage, for review only; never permission to replay.
   * A current-key journal may still belong to a running operation. Await its
   * result before selecting explicit recovery; listing does not reconcile it.
   */
  partialIntent?: {
    version: 1 | 2;
    positionSide: 'long' | 'short';
    linkage: 'single' | 'oco' | 'independent';
    legs: {
      type: 'take-profit' | 'stop-loss';
      size: string;
      clientOrderId: string;
    }[];
  };
  /** What the user should do to resolve the state. */
  actionNeeded: string;
};

/** Fresh, authoritative venue state for one issuing provider context. */
export type PerpsRecoveryVenueReview =
  | { status: 'unsupported'; providerId: PerpsProviderType; reason: string }
  | {
      status: 'ready';
      providerId: PerpsProviderType;
      walletAddress: string;
      network: string;
      accountIndex: number;
      positions: Position[];
      orders: Order[];
      reviewedAt: number;
    };

/** Explicit successor protection for one opaque durable source obligation. */
export type ResolveRecoveryProtectionParams = UpdatePositionTPSLParams & {
  recoveryId: string;
};

/** Unsupported capability is distinct from a supported but unresolved intent. */
export type PerpsRecoveryProtectionResult =
  | (OrderResult & {
      status: 'settled' | 'unresolved';
      providerId: PerpsProviderType;
    })
  | {
      status: 'unsupported';
      providerId: PerpsProviderType;
      success: false;
      error: string;
    };

/**
 * A local dispatch requiring reconciliation or acknowledgment. Raw unresolved
 * dispatches include current-session in-flight submissions, have
 * acknowledgeable:false and cannot be acknowledged. Listing starts no
 * background reconciliation. Explicit reconcileRecoveredDispatches checks venue
 * evidence without signing or retrying; TP/SL-owned entries remain pending. A
 * later fenced financial action still blocks unresolved dispatches. For
 * resolved outcomes, writes stay blocked until explicitly acknowledged via
 * `acknowledgeRecoveredDispatch` (after the caller refreshes venue
 * state) — except `failed`, which is retry-safe and non-blocking.
 */
export type PerpsRecoveredDispatch = {
  /** Owning provider for strict review and explicit acknowledgment routing. */
  providerId?: PerpsProviderType;
  walletAddress?: string;
  network?: string;
  /** Opaque stable id for selective acknowledgment; preserve exactly, never parse. */
  recoveryId: string;
  /** Original trading-key slot when the provider has per-key recovery ledgers. */
  apiKeyIndex?: number;
  /** False for unresolved raw dispatches: acknowledgment is forbidden until reconciled. */
  acknowledgeable?: boolean;
  /** Venue transaction type of the dispatch. */
  kind: number;
  /** Human-readable operation intent. */
  intent: string;
  txHash: string | null;
  outcome: 'succeeded' | 'failed' | 'unknown';
  /** How the outcome was determined (e.g. `tx-status:2`, `rest-advance`). */
  evidence: string;
};
