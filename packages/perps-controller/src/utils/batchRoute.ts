import { PERPS_ERROR_CODES } from '../perpsErrorCodes.js';
import type {
  CancelOrdersResult,
  PerpsProvider,
  PerpsProviderType,
} from '../types/index.js';
import type { CancelSelection } from './cancelOrders.js';
import type { CloseSelection } from './closePositions.js';

/** @returns A batch result for selectors that do not identify an execution venue. */
export function batchRouteRefusal(): CancelOrdersResult & { results: [] } {
  return {
    success: false,
    successCount: 0,
    failureCount: 0,
    results: [],
    error: PERPS_ERROR_CODES.PROVIDER_ROUTE_REQUIRED,
  };
}

export type ResolvedBatchRoute =
  | { kind: 'routed'; providerId: PerpsProviderType }
  | { kind: 'unrouted' };

type BatchRoute = ResolvedBatchRoute | { kind: 'refused' };

/**
 * Pin a single-venue batch before discovery/fee reads. Explicit per-item
 * selections keep their own routes and need no top-level venue.
 * @param provider - Initialized execution provider.
 * @param requested - Venue selected by the caller.
 * @param selection - Normalized batch selector.
 * @returns The pinned route or a refusal before any writes.
 */
export function resolveBatchRoute(
  provider: PerpsProvider,
  requested: PerpsProviderType | undefined,
  selection: CancelSelection | CloseSelection,
): BatchRoute {
  if (selection.kind === 'refused') {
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
