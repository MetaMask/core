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

  it('maps the MetaMask Base tier value the venue uses', () => {
    // The venue's tier value for MetaMask Base is exactly `metamask` — the
    // same value `changeAccountTier` accepts as `new_tier`.
    expect(getLighterAccountTier('metamask')).toBe('metamask_base');
  });

  it('classifies the private MetaMask tiers as unknown until their names are confirmed', () => {
    // TODO: pinned placeholder behavior — once the venue's tier
    // identifiers for the private tiers are captured, the mapping gains
    // the entries and these names classify as their tiers instead of
    // 'unknown'. The Base tier's value is confirmed (`metamask`); the VIP
    // identifier is still pending.
    expect(getLighterAccountTier('metamask_base')).toBe('unknown');
    expect(getLighterAccountTier('metamask_vip')).toBe('unknown');
  });

  it('matches the venue identifiers case-insensitively and trimmed', () => {
    expect(getLighterAccountTier('PREMIUM_2')).toBe('premium');
    expect(getLighterAccountTier(' Plus ')).toBe('plus');
  });

  it.each(['volume_tier_1', 'metamask_base', 'metamask_vip', ''])(
    'treats the unconfirmed or unrecognized name %p as an unknown tier',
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
    expect(getLighterChangeAccountTierValue('metamask_base')).toBe('metamask');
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
