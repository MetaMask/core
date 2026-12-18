import { describe, expect, it } from 'vitest';

import {
  LIGHTER_ACCOUNT_KIND,
  getLighterAccountTier,
  getLighterChangeAccountTierValue,
  isLighterTradingAccountKind,
} from '../../../src/utils/lighterAccountTier.js';

describe('getLighterAccountTier', () => {
  it('maps the venue tier names feeTiers publishes', () => {
    expect(getLighterAccountTier('standard')).toBe('standard');
    expect(getLighterAccountTier('plus')).toBe('plus');
    expect(getLighterAccountTier('premium')).toBe('premium');
  });

  it('maps the staked-LIT premium levels to the premium tier', () => {
    for (const level of [1, 2, 3, 4, 5, 6, 7]) {
      expect(getLighterAccountTier(`premium_${level}`)).toBe('premium');
    }
  });

  it('maps the compact user_tier code to the same tier as its name', () => {
    // accountLimits writes the tier two ways ("std" / "standard"); the
    // compact code is the fallback when the name is missing.
    expect(getLighterAccountTier('std')).toBe('standard');
  });

  it('maps the MetaMask tier name Lighter reports', () => {
    // Lighter names the private tier MetaMask moves its Standard users to
    // `mm-base`.
    expect(getLighterAccountTier('mm-base')).toBe('metamask_base');
  });

  it('classifies internal tier names that are not venue identifiers as unknown', () => {
    // The internal tier names are not what the venue reports; a raw
    // internal name in a venue payload must not classify as a tier.
    expect(getLighterAccountTier('metamask_base')).toBe('unknown');
  });

  it('matches the venue identifiers case-insensitively and trimmed', () => {
    expect(getLighterAccountTier('PREMIUM_2')).toBe('premium');
    expect(getLighterAccountTier(' Plus ')).toBe('plus');
  });

  it.each(['volume_tier_1', 'metamask_base', 'metamask_vip', 'metamask', ''])(
    'treats the unrecognized name %p as an unknown tier',
    (name) => {
      expect(getLighterAccountTier(name)).toBe('unknown');
    },
  );

  it.each([undefined, 42, null])(
    'treats a missing or malformed tier field %p as an unknown tier without throwing',
    (name) => {
      expect(getLighterAccountTier(name as string | undefined)).toBe('unknown');
    },
  );
});

describe('getLighterChangeAccountTierValue', () => {
  it('maps the MetaMask Base tier to the venue new_tier value', () => {
    // Lighter's tier value for the MetaMask Base tier is `mm-base`.
    expect(getLighterChangeAccountTierValue('metamask_base')).toBe('mm-base');
  });

  it.each(['standard', 'plus', 'premium', 'metamask_vip', 'unknown'] as const)(
    'refuses to request the %p tier without a confirmed new_tier value',
    (tier) => {
      // The endpoint also moves accounts down, so only tiers with a
      // venue-confirmed value may ever be sent.
      expect(getLighterChangeAccountTierValue(tier)).toBeUndefined();
    },
  );
});

describe('isLighterTradingAccountKind', () => {
  it('accepts only the regular account kind', () => {
    expect(isLighterTradingAccountKind(LIGHTER_ACCOUNT_KIND.regular)).toBe(
      true,
    );
  });

  it.each([
    ['public pool', LIGHTER_ACCOUNT_KIND.publicPool],
    ['staking pool', LIGHTER_ACCOUNT_KIND.stakingPool],
    ['LLP pool', LIGHTER_ACCOUNT_KIND.llpPool],
  ])('refuses the %s kind', (_label, kind) => {
    expect(isLighterTradingAccountKind(kind)).toBe(false);
  });

  it.each([undefined, -1, 4, 99])('refuses the unverified kind %p', (kind) => {
    expect(isLighterTradingAccountKind(kind)).toBe(false);
  });
});
