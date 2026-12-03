import { PERPS_ERROR_CODES } from '../perpsErrorCodes.js';
import type {
  CancelOrdersParams,
  ClosePositionsParams,
  PerpsProvider,
  PerpsProviderType,
} from '../types/index.js';
import type { CancelSelection } from './cancelOrders.js';
import type { CloseSelection } from './closePositions.js';

/** @returns A batch result for selectors that do not identify an execution venue. */
export function batchRouteRefusal(): {
  success: false;
  successCount: 0;
  failureCount: 0;
  results: [];
  error: typeof PERPS_ERROR_CODES.PROVIDER_ROUTE_REQUIRED;
} {
  return {
    success: false,
    successCount: 0,
    failureCount: 0,
    results: [],
    error: PERPS_ERROR_CODES.PROVIDER_ROUTE_REQUIRED,
  };
}

type BatchScope = Pick<CancelOrdersParams, 'providerId' | 'orders'> &
  Pick<ClosePositionsParams, 'targets'>;

/**
 * @param scope - Original request, including item routes ignored by selector precedence.
 * @returns Whether a supplied item contradicts the explicit batch venue.
 */
export function hasConflictingBatchRoute(scope: BatchScope): boolean {
  const { providerId, orders, targets } = scope;
  return (
    providerId !== undefined &&
    (orders?.some((item) => item.providerId !== providerId) === true ||
      targets?.some((item) => item.providerId !== providerId) === true)
  );
}

export type ResolvedBatchRoute =
  | { kind: 'routed'; providerId: PerpsProviderType }
  | { kind: 'unrouted' };

type BatchRoute = ResolvedBatchRoute | { kind: 'refused' };

/**
 * Pin a single-venue batch before discovery/fee reads. Explicit per-item
 * selections keep their own routes and need no top-level venue.
 * @param provider - Initialized execution provider.
 * @param scope - Requested venue and original item routes, before selector precedence.
 * @throws If the requested venue is not registered (`PROVIDER_NOT_FOUND`).
 * @param selection - Normalized batch selector.
 * @returns The pinned route or a refusal before any writes.
 */
export function resolveBatchRoute(
  provider: PerpsProvider,
  scope: BatchScope,
  selection: CancelSelection | CloseSelection,
): BatchRoute {
  const requested = scope.providerId;
  if (hasConflictingBatchRoute(scope)) {
    return { kind: 'refused' };
  }
  const venues = provider.getProviderIds?.();
  if (requested !== undefined) {
    if (
      !(venues ? venues.includes(requested) : provider.protocolId === requested)
    ) {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_NOT_FOUND);
    }
    return { kind: 'routed', providerId: requested };
  }
  if (
    selection.kind === 'orders' ||
    selection.kind === 'targets' ||
    selection.kind === 'none' ||
    (venues === undefined && provider.protocolId !== 'aggregated')
  ) {
    return { kind: 'unrouted' };
  }
  if (venues?.length === 1) {
    return { kind: 'routed', providerId: venues[0] };
  }
  return { kind: 'refused' };
}
