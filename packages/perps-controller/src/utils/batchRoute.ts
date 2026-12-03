import { PERPS_ERROR_CODES } from '../perpsErrorCodes.js';
import type { PerpsProvider, PerpsProviderType } from '../types/index.js';

/**
 * Pin a single-venue batch before discovery/fee reads. Explicit per-item
 * selections keep their own routes and need no top-level venue.
 * @param provider - Initialized execution provider.
 * @param requested - Venue selected by the caller.
 * @param requiresVenue - Whether the selector lacks per-item routes.
 * @returns The pinned route or a refusal before any writes.
 */
export function resolveBatchRoute(
  provider: PerpsProvider,
  requested: PerpsProviderType | undefined,
  requiresVenue: boolean,
): {
  providerId?: PerpsProviderType;
  refusal?: {
    success: false;
    successCount: 0;
    failureCount: 0;
    results: [];
    error: typeof PERPS_ERROR_CODES.PROVIDER_ROUTE_REQUIRED;
  };
} {
  const venues = provider.getProviderIds?.();
  if (requested !== undefined) {
    if (
      !(venues ? venues.includes(requested) : provider.protocolId === requested)
    ) {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_NOT_FOUND);
    }
    return { providerId: requested };
  }
  if (
    !requiresVenue ||
    (venues === undefined && provider.protocolId !== 'aggregated')
  ) {
    return {};
  }
  if (venues?.length === 1) {
    return { providerId: venues[0] };
  }
  return {
    refusal: {
      success: false,
      successCount: 0,
      failureCount: 0,
      results: [],
      error: PERPS_ERROR_CODES.PROVIDER_ROUTE_REQUIRED,
    },
  };
}
