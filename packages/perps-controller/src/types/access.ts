import type { Hex } from '@metamask/byte-utils';

import type { PerpsProviderType } from './provider.js';

/**
 * Active provider mode for PerpsController state.
 * - Direct providers: 'hyperliquid', 'lighter'
 * - 'aggregated': Multi-provider aggregation mode
 */
export type PerpsActiveProviderMode = PerpsProviderType | 'aggregated';

/**
 * What a wallet may do on a venue. More levels may be added later.
 */
export type PerpsVenueAccessLevel = 'trade' | 'view';

/**
 * Access to one venue: a provider and one of its market sources.
 */
export type PerpsVenueAccess = Readonly<{
  providerId: PerpsProviderType;
  /** As in `PerpsMarketData.marketSource`; null is the provider's main venue. */
  marketSource: string | null;
  /** Whether the venue's markets are shown. */
  listed: boolean;
  access: PerpsVenueAccessLevel;
}>;

/**
 * A regulated program, such as a permissioned venue behind a KYC partner.
 */
export type PerpsProgram = Readonly<{
  id: string;
  /** Whether onboarding is offered in the caller's region. */
  enrollable: boolean;
  /** Venues for wallets enrolled in this program. */
  venues: readonly PerpsVenueAccess[];
}>;

/**
 * Access policy served by the backend for the caller's region.
 */
export type PerpsAccessPolicy = Readonly<{
  venues: readonly PerpsVenueAccess[];
  programs: readonly PerpsProgram[];
  ttlSeconds: number;
}>;

/**
 * Venue access resolved for the selected wallet. A venue missing from
 * `venues` is hidden and blocked.
 */
export type PerpsAccess = Readonly<{
  address: Hex;
  // Mutable array type so the value fits controller state (`Json`).
  venues: PerpsVenueAccess[];
}>;

/**
 * A wallet's state in a program venue.
 */
export type PerpsEnrollment = 'approved' | 'reduceOnly' | 'none';
