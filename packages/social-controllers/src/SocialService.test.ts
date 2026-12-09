import { HttpError } from '@metamask/controller-utils';
import { Messenger, MOCK_ANY_NAMESPACE } from '@metamask/messenger';
import type {
  MockAnyNamespace,
  MessengerActions,
  MessengerEvents,
} from '@metamask/messenger';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { SocialServiceErrorMessage, serviceName } from './social-constants.js';
import type { SocialServiceMessenger } from './SocialService.js';
import { SocialService } from './SocialService.js';

const BASE_URL = 'http://test.com';
const V1_URL = `${BASE_URL}/api/v1`;
const V2_URL = `${BASE_URL}/api/v2`;

const mockProfileSummary = {
  profileId: '550e8400-e29b-41d4-a716-446655440000',
  address: '0x1234567890abcdef1234567890abcdef12345678',
  name: 'TraderAlice',
  imageUrl: 'https://example.com/avatar.png',
};

const mockProfileIdentity = {
  displayName: 'Alice',
  bio: 'gm',
  createdAt: '2025-11-02T10:00:00.000Z',
  updatedAt: '2026-10-30T08:30:00.000Z',
  connectedToX: true,
  verified: true,
  tradingPrivacy: 'public',
};

const mockSocialHandles = {
  twitter: '@traderalice',
  farcaster: 'traderalice.eth',
  ens: 'traderalice.eth',
  lens: 'traderalice',
};

const mockTrade = {
  direction: 'buy',
  intent: 'enter',
  tokenAmount: 1.5,
  usdCost: 3000,
  timestamp: 1700000000,
  transactionHash:
    '0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890',
};

const mockPosition = {
  positionId: 'position-1',
  tokenSymbol: 'ETH',
  tokenName: 'Ethereum',
  tokenAddress: '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
  chain: 'base',
  positionAmount: 1.5,
  boughtUsd: 3000,
  soldUsd: 0,
  realizedPnl: 0,
  costBasis: 3000,
  copyCount: 2,
  trades: [mockTrade],
  lastTradeAt: 1700000000,
  tokenImageUrl: 'https://assets.daylight.xyz/images/token-eth.png',
};

const mockPerpTrade = {
  direction: 'buy',
  intent: 'enter',
  classification: 'perp',
  perpPositionType: 'long',
  perpLeverage: 10,
  tokenAmount: 1.5,
  usdCost: 3000,
  timestamp: 1700000000,
  transactionHash:
    '0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890',
};

const mockPerpPosition = {
  positionId: 'position-perp-1',
  tokenSymbol: 'BTC',
  tokenName: 'Bitcoin',
  tokenAddress: 'BTC',
  chain: 'hyperliquid',
  positionAmount: 2.5,
  boughtUsd: 112500,
  soldUsd: 0,
  realizedPnl: 0,
  costBasis: 112500,
  trades: [mockPerpTrade],
  lastTradeAt: 1700000000,
  perpPositionType: 'long',
  perpLeverage: 10,
  positionAmountWithLeverage: 25,
  positionValueUSD: 1_125_000,
};

const MOCK_TOKEN = 'mock-bearer-token';

type RootMessenger = Messenger<
  MockAnyNamespace,
  MessengerActions<SocialServiceMessenger>,
  MessengerEvents<SocialServiceMessenger>
>;

function getRootMessenger(): RootMessenger {
  return new Messenger({ namespace: MOCK_ANY_NAMESPACE });
}

function createMessenger(
  rootMessenger?: RootMessenger,
): SocialServiceMessenger {
  const root = rootMessenger ?? getRootMessenger();

  root.registerActionHandler(
    'AuthenticationController:getBearerToken',
    async () => MOCK_TOKEN,
  );

  const serviceMessenger: SocialServiceMessenger = new Messenger({
    namespace: serviceName,
    parent: root,
  });

  root.delegate({
    messenger: serviceMessenger,
    actions: ['AuthenticationController:getBearerToken'],
  });

  return serviceMessenger;
}

function createService(
  options: { messenger?: SocialServiceMessenger } = {},
): SocialService {
  const messenger = options.messenger ?? createMessenger();
  return new SocialService({ messenger, baseUrl: BASE_URL });
}

describe('SocialService', () => {
  const mockFetch = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('fetch', mockFetch);
    mockFetch.mockReset();
  });

  describe('fetchLeaderboard', () => {
    const mockLeaderboardResponse = {
      traders: [
        {
          rank: 1,
          addresses: ['0x1234567890abcdef1234567890abcdef12345678'],
          profileId: '550e8400-e29b-41d4-a716-446655440000',
          name: 'TraderAlice',
          imageUrl: 'https://example.com/avatar.png',
          pnl30d: 50000,
          winRate30d: 0.75,
          roiPercent30d: 2.5,
          tradeCount30d: 42,
          pnl7d: 10000,
          winRate7d: 0.7,
          roiPercent7d: 1.2,
          tradeCount7d: 15,
          volumeUsd30d: 250000,
          volumeUsd7d: 40000,
          pnlPerChain: { base: 30000, solana: 20000 },
          followerCount: 100,
          socialHandles: mockSocialHandles,
        },
      ],
    };

    it('fetches leaderboard from correct endpoint', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockLeaderboardResponse),
      });

      const service = createService();
      const result = await service.fetchLeaderboard();

      expect(result).toStrictEqual(mockLeaderboardResponse);
      expect(mockFetch).toHaveBeenCalledWith(`${V1_URL}/leaderboard`, {
        headers: { Authorization: `Bearer ${MOCK_TOKEN}` },
      });
    });

    it('accepts and returns the Profile API identity on each trader', async () => {
      const withIdentity = {
        traders: [
          { ...mockLeaderboardResponse.traders[0], ...mockProfileIdentity },
        ],
      };
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(withIdentity),
      });
      const service = createService();

      const result = await service.fetchLeaderboard();

      expect(result).toStrictEqual(withIdentity);
    });

    it('appends sort, chains, and limit query params', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockLeaderboardResponse),
      });

      const service = createService();
      await service.fetchLeaderboard({
        sort: 'roi',
        chains: ['base', 'solana'],
        limit: 10,
      });

      const calledUrl = mockFetch.mock.calls[0][0] as string;
      expect(calledUrl).toContain('sort=roi');
      expect(calledUrl).toContain('chains=base');
      expect(calledUrl).toContain('chains=solana');
      expect(calledUrl).toContain('limit=10');
    });

    it('throws HttpError on non-ok response', async () => {
      mockFetch.mockResolvedValue({ ok: false, status: 500 });

      const service = createService();

      await expect(service.fetchLeaderboard()).rejects.toThrow(
        `${SocialServiceErrorMessage.FETCH_LEADERBOARD_FAILED}: 500`,
      );
    });

    it('throws when response schema is invalid', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ traders: 'not-an-array' }),
      });

      const service = createService();

      await expect(service.fetchLeaderboard()).rejects.toThrow(
        SocialServiceErrorMessage.FETCH_LEADERBOARD_INVALID_RESPONSE,
      );
    });

    it('throws when a trader entry has invalid socialHandles', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            traders: [
              {
                ...mockLeaderboardResponse.traders[0],
                socialHandles: { twitter: 123 },
              },
            ],
          }),
      });

      const service = createService();

      await expect(service.fetchLeaderboard()).rejects.toThrow(
        SocialServiceErrorMessage.FETCH_LEADERBOARD_INVALID_RESPONSE,
      );
    });

    it('accepts entries with optional fields omitted', async () => {
      const minimalTrader = {
        rank: 1,
        addresses: ['0x1234567890abcdef1234567890abcdef12345678'],
        profileId: '550e8400-e29b-41d4-a716-446655440000',
        name: 'TraderAlice',
        pnl30d: 50000,
        pnlPerChain: {},
        followerCount: 100,
        socialHandles: {},
      };

      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ traders: [minimalTrader] }),
      });

      const service = createService();
      const result = await service.fetchLeaderboard();

      expect(result.traders[0].name).toBe('TraderAlice');
      expect(result.traders[0].volumeUsd30d).toBeUndefined();
      expect(result.traders[0].volumeUsd7d).toBeUndefined();
    });

    it('accepts chain-scoped volume totals, including null', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            traders: [
              {
                ...mockLeaderboardResponse.traders[0],
                volumeUsd30d: null,
                volumeUsd7d: 1250.5,
              },
            ],
          }),
      });

      const service = createService();
      const result = await service.fetchLeaderboard();

      expect(result.traders[0].volumeUsd30d).toBeNull();
      expect(result.traders[0].volumeUsd7d).toBe(1250.5);
    });

    it('is callable via messenger action', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockLeaderboardResponse),
      });

      const messenger = createMessenger();
      // eslint-disable-next-line no-new
      new SocialService({ messenger, baseUrl: BASE_URL });

      const result = await messenger.call(
        'SocialService:fetchLeaderboard',
        undefined,
      );

      expect(result).toStrictEqual(mockLeaderboardResponse);
    });
  });

  describe('fetchTraderProfile', () => {
    const mockProfileResponse = {
      profile: {
        profileId: '550e8400-e29b-41d4-a716-446655440000',
        address: '0x1234567890abcdef1234567890abcdef12345678',
        allAddresses: ['0x1234567890abcdef1234567890abcdef12345678'],
        name: 'TraderAlice',
        imageUrl: 'https://example.com/avatar.png',
      },
      stats: {
        pnl30d: 50000,
        winRate30d: 0.75,
        roiPercent30d: 2.5,
        tradeCount30d: 42,
        volumeUsd30d: 150000,
        pnl7d: 10000,
        winRate7d: 0.7,
        roiPercent7d: 1.2,
        tradeCount7d: 15,
        medianHoldMinutes: 120,
      },
      perChainBreakdown: {
        perChainPnl: { base: 30000 },
        perChainRoi: { base: 2.5 },
        perChainVolume: { base: 100000 },
      },
      socialHandles: mockSocialHandles,
      followerCount: 100,
      followingCount: 50,
      copytradedAllTime: {
        count: 12,
        volumeUSD: 9800,
        distinctActors: 4,
      },
    };

    it('fetches trader profile from correct endpoint', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockProfileResponse),
      });

      const service = createService();
      const result = await service.fetchTraderProfile({
        addressOrId: '0x1234',
      });

      expect(result).toStrictEqual(mockProfileResponse);
      expect(mockFetch).toHaveBeenCalledWith(
        `${V1_URL}/traders/0x1234/profile`,
        { headers: { Authorization: `Bearer ${MOCK_TOKEN}` } },
      );
    });

    it('encodes the address in the URL', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockProfileResponse),
      });

      const service = createService();
      await service.fetchTraderProfile({
        addressOrId: 'addr/with/slashes',
      });

      expect(mockFetch).toHaveBeenCalledWith(
        `${V1_URL}/traders/addr%2Fwith%2Fslashes/profile`,
        { headers: { Authorization: `Bearer ${MOCK_TOKEN}` } },
      );
    });

    it('throws HttpError on non-ok response', async () => {
      mockFetch.mockResolvedValue({ ok: false, status: 404 });

      const service = createService();

      await expect(
        service.fetchTraderProfile({ addressOrId: '0x1234' }),
      ).rejects.toThrow(
        `${SocialServiceErrorMessage.FETCH_TRADER_PROFILE_FAILED}: 404`,
      );
    });

    it('throws when response schema is invalid', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ profile: 'not-an-object' }),
      });

      const service = createService();

      await expect(
        service.fetchTraderProfile({ addressOrId: '0x1234' }),
      ).rejects.toThrow(
        SocialServiceErrorMessage.FETCH_TRADER_PROFILE_INVALID_RESPONSE,
      );
    });

    it('accepts profile with optional stats omitted', async () => {
      const withMinimalStats = {
        ...mockProfileResponse,
        stats: {},
      };

      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(withMinimalStats),
      });

      const service = createService();
      const result = await service.fetchTraderProfile({
        addressOrId: '0x1234',
      });

      expect(result.stats).toStrictEqual({});
    });

    it('accepts and returns optional rankingTag from social-api', async () => {
      const withRankingTag = {
        ...mockProfileResponse,
        rankingTag: 'dolphin' as const,
      };

      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(withRankingTag),
      });

      const service = createService();
      const result = await service.fetchTraderProfile({
        addressOrId: '0x1234',
      });

      expect(result.rankingTag).toBe('dolphin');
    });

    it('accepts explicit null rankingTag', async () => {
      const withNullRankingTag = {
        ...mockProfileResponse,
        rankingTag: null,
      };

      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(withNullRankingTag),
      });

      const service = createService();
      const result = await service.fetchTraderProfile({
        addressOrId: '0x1234',
      });

      expect(result.rankingTag).toBeNull();
    });

    it('accepts and returns the optional 7-day per-chain breakdown', async () => {
      const withPerChain7d = {
        ...mockProfileResponse,
        perChainBreakdown: {
          perChainPnl: { base: 30000, hyperliquid: 900000 },
          perChainRoi: { base: 2.5, hyperliquid: null },
          perChainVolume: { base: 100000, hyperliquid: 0 },
          perChainPnl7d: { base: 5000, hyperliquid: 120000 },
          perChainRoi7d: { base: 1.1, hyperliquid: null },
          perChainVolume7d: { base: 20000, hyperliquid: 0 },
        },
      };

      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(withPerChain7d),
      });

      const service = createService();
      const result = await service.fetchTraderProfile({
        addressOrId: '0x1234',
      });

      expect(result.perChainBreakdown).toStrictEqual(
        withPerChain7d.perChainBreakdown,
      );
    });

    it('accepts and returns volumeUsd30d and copytradedAllTime', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockProfileResponse),
      });

      const service = createService();
      const result = await service.fetchTraderProfile({
        addressOrId: '0x1234',
      });

      expect(result.stats.volumeUsd30d).toBe(150000);
      expect(result.copytradedAllTime).toStrictEqual({
        count: 12,
        volumeUSD: 9800,
        distinctActors: 4,
      });
    });

    it('accepts and returns optional createdAt from social-api', async () => {
      const withCreatedAt = {
        ...mockProfileResponse,
        profile: {
          ...mockProfileResponse.profile,
          createdAt: '2024-06-01T00:00:00.000Z',
        },
      };

      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(withCreatedAt),
      });

      const service = createService();
      const result = await service.fetchTraderProfile({
        addressOrId: '0x1234',
      });

      expect(result.profile.createdAt).toBe('2024-06-01T00:00:00.000Z');
    });

    it('accepts a profile without createdAt', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockProfileResponse),
      });

      const service = createService();
      const result = await service.fetchTraderProfile({
        addressOrId: '0x1234',
      });

      expect(result.profile.createdAt).toBeUndefined();
    });

    it('accepts explicit null createdAt', async () => {
      const withNullCreatedAt = {
        ...mockProfileResponse,
        profile: {
          ...mockProfileResponse.profile,
          createdAt: null,
        },
      };

      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(withNullCreatedAt),
      });

      const service = createService();
      const result = await service.fetchTraderProfile({
        addressOrId: '0x1234',
      });

      expect(result.profile.createdAt).toBeNull();
    });

    it('throws when createdAt is not a string', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            ...mockProfileResponse,
            profile: {
              ...mockProfileResponse.profile,
              createdAt: 1700000000,
            },
          }),
      });

      const service = createService();

      await expect(
        service.fetchTraderProfile({ addressOrId: '0x1234' }),
      ).rejects.toThrow(
        SocialServiceErrorMessage.FETCH_TRADER_PROFILE_INVALID_RESPONSE,
      );
    });

    it('accepts and returns the Profile API identity', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            ...mockProfileResponse,
            profile: { ...mockProfileResponse.profile, ...mockProfileIdentity },
          }),
      });
      const service = createService();

      const result = await service.fetchTraderProfile({
        addressOrId: '0x1234',
      });

      expect(result.profile).toMatchObject(mockProfileIdentity);
    });

    it('throws when the trading privacy is unknown', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            ...mockProfileResponse,
            profile: {
              ...mockProfileResponse.profile,
              tradingPrivacy: 'friends',
            },
          }),
      });
      const service = createService();

      await expect(
        service.fetchTraderProfile({ addressOrId: '0x1234' }),
      ).rejects.toThrow(
        SocialServiceErrorMessage.FETCH_TRADER_PROFILE_INVALID_RESPONSE,
      );
    });

    it('accepts a profile without the optional 7-day per-chain breakdown', async () => {
      // The 30-day-only shape older social-api versions return.
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockProfileResponse),
      });

      const service = createService();
      const result = await service.fetchTraderProfile({
        addressOrId: '0x1234',
      });

      expect(result.perChainBreakdown.perChainPnl7d).toBeUndefined();
    });
  });

  describe('fetchOpenPositions', () => {
    const mockPositionsResponse = {
      positions: [mockPosition],
      pagination: { hasMore: true, nextPage: 2 },
    };

    it('fetches open positions from correct endpoint', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockPositionsResponse),
      });

      const service = createService();
      const result = await service.fetchOpenPositions({
        addressOrId: '0x1234',
      });

      expect(result).toStrictEqual(mockPositionsResponse);
      expect(mockFetch).toHaveBeenCalledWith(
        `${V2_URL}/traders/0x1234/positions/open`,
        { headers: { Authorization: `Bearer ${MOCK_TOKEN}` } },
      );
    });

    it('appends chain, limit, and page query params (sort is ignored for v2 open positions)', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockPositionsResponse),
      });

      const service = createService();
      await service.fetchOpenPositions({
        addressOrId: '0x1234',
        chain: 'base',
        sort: 'value',
        limit: 10,
        page: 2,
      });

      const calledUrl = mockFetch.mock.calls[0][0] as string;
      expect(calledUrl).toContain('chain=base');
      expect(calledUrl).not.toContain('sort=');
      expect(calledUrl).toContain('limit=10');
      expect(calledUrl).toContain('page=2');
    });

    it('uses the same cache entry for different sort values on open positions', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockPositionsResponse),
      });

      const service = createService();
      await service.fetchOpenPositions({
        addressOrId: '0x1234',
        sort: 'value',
      });
      await service.fetchOpenPositions({
        addressOrId: '0x1234',
        sort: 'latest',
      });

      // Both calls resolve to the same cache key, so the network is hit only once
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it('throws HttpError on non-ok response', async () => {
      mockFetch.mockResolvedValue({ ok: false, status: 500 });

      const service = createService();

      await expect(
        service.fetchOpenPositions({ addressOrId: '0x1234' }),
      ).rejects.toThrow(
        `${SocialServiceErrorMessage.FETCH_OPEN_POSITIONS_FAILED}: 500`,
      );
    });

    it('throws when response schema is invalid', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({ positions: 'not-an-array', pagination: {} }),
      });

      const service = createService();

      await expect(
        service.fetchOpenPositions({ addressOrId: '0x1234' }),
      ).rejects.toThrow(
        SocialServiceErrorMessage.FETCH_OPEN_POSITIONS_INVALID_RESPONSE,
      );
    });

    it('throws when a trade has invalid fields', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            positions: [
              {
                ...mockPosition,
                trades: [{ ...mockTrade, tokenAmount: 'not-a-number' }],
              },
            ],
            pagination: { hasMore: false },
          }),
      });

      const service = createService();

      await expect(
        service.fetchOpenPositions({ addressOrId: '0x1234' }),
      ).rejects.toThrow(
        SocialServiceErrorMessage.FETCH_OPEN_POSITIONS_INVALID_RESPONSE,
      );
    });

    it('accepts null buy-side money fields on an otherwise valid position', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            positions: [
              {
                ...mockPosition,
                boughtUsd: null,
                costBasis: null,
              },
            ],
            pagination: { hasMore: false },
          }),
      });

      const service = createService();
      const result = await service.fetchOpenPositions({
        addressOrId: '0x1234',
      });

      expect(result.positions[0]?.boughtUsd).toBeNull();
      expect(result.positions[0]?.costBasis).toBeNull();
    });

    it('passes through perp metadata on positions and trades', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            positions: [mockPerpPosition],
            pagination: { hasMore: false },
          }),
      });

      const service = createService();
      const result = await service.fetchOpenPositions({
        addressOrId: '0x1234',
      });

      expect(result.positions[0]).toStrictEqual(mockPerpPosition);
      expect(result.positions[0].perpPositionType).toBe('long');
      expect(result.positions[0].perpLeverage).toBe(10);
      expect(result.positions[0].positionAmountWithLeverage).toBe(25);
      expect(result.positions[0].positionValueUSD).toBe(1_125_000);
      expect(result.positions[0].trades[0].classification).toBe('perp');
      expect(result.positions[0].trades[0].perpPositionType).toBe('long');
      expect(result.positions[0].trades[0].perpLeverage).toBe(10);
    });

    it('accepts null perp fields for spot positions', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            positions: [
              {
                ...mockPosition,
                perpPositionType: null,
                perpLeverage: null,
                positionAmountWithLeverage: null,
                trades: [
                  {
                    ...mockTrade,
                    classification: null,
                    perpPositionType: null,
                    perpLeverage: null,
                  },
                ],
              },
            ],
            pagination: { hasMore: false },
          }),
      });

      const service = createService();
      const result = await service.fetchOpenPositions({
        addressOrId: '0x1234',
      });

      expect(result.positions[0].perpPositionType).toBeNull();
      expect(result.positions[0].trades[0].classification).toBeNull();
    });

    it('passes the position lifecycle fields through', async () => {
      const position = {
        ...mockPosition,
        isOpen: true,
        trades: [{ ...mockTrade, action: 'added' }],
      };
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            positions: [position],
            pagination: { hasMore: false },
          }),
      });

      const service = createService();
      const result = await service.fetchOpenPositions({
        addressOrId: '0x1234',
      });

      expect(result.positions[0].isOpen).toBe(true);
      expect(result.positions[0].trades[0].action).toBe('added');
    });

    // The social-api ships independently of this package, so a response from a
    // deployment that predates `action`/`isOpen` must still validate — clients
    // fall back to deriving the stage from the trade history.
    it('accepts a position without the lifecycle fields', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            positions: [mockPosition],
            pagination: { hasMore: false },
          }),
      });

      const service = createService();
      const result = await service.fetchOpenPositions({
        addressOrId: '0x1234',
      });

      expect(result.positions[0].isOpen).toBeUndefined();
      expect(result.positions[0].trades[0].action).toBeUndefined();
    });

    it('passes position flags through, including flags it does not recognize', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            positions: [
              {
                ...mockPosition,
                flags: [
                  'insider',
                  'developer',
                  'unsupported-token',
                  'future-flag',
                ],
              },
            ],
            pagination: { hasMore: false },
          }),
      });

      const service = createService();
      const result = await service.fetchOpenPositions({
        addressOrId: '0x1234',
      });

      expect(result.positions[0].flags).toStrictEqual([
        'insider',
        'developer',
        'unsupported-token',
        'future-flag',
      ]);
    });

    it('accepts a position without flags and a position with null flags', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            positions: [mockPosition, { ...mockPosition, flags: null }],
            pagination: { hasMore: false },
          }),
      });

      const service = createService();
      const result = await service.fetchOpenPositions({
        addressOrId: '0x1234',
      });

      expect(result.positions[0].flags).toBeUndefined();
      expect(result.positions[1].flags).toBeNull();
    });

    it('passes the owner profileId through and accepts positions without one', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            positions: [
              { ...mockPosition, profileId: 'profile-1' },
              mockPosition,
            ],
            pagination: { hasMore: false },
          }),
      });

      const service = createService();
      const result = await service.fetchOpenPositions({
        addressOrId: '0x1234',
      });

      expect(result.positions[0].profileId).toBe('profile-1');
      expect(result.positions[1].profileId).toBeUndefined();
    });

    it('rejects a position whose owner profileId is not a string', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            positions: [{ ...mockPosition, profileId: 1 }],
            pagination: { hasMore: false },
          }),
      });

      const service = createService();

      await expect(
        service.fetchOpenPositions({ addressOrId: '0x1234' }),
      ).rejects.toThrow(
        SocialServiceErrorMessage.FETCH_OPEN_POSITIONS_INVALID_RESPONSE,
      );
    });

    it('rejects a position whose flags are not an array of strings', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            positions: [{ ...mockPosition, flags: 'insider' }],
            pagination: { hasMore: false },
          }),
      });

      const service = createService();

      await expect(
        service.fetchOpenPositions({ addressOrId: '0x1234' }),
      ).rejects.toThrow(
        SocialServiceErrorMessage.FETCH_OPEN_POSITIONS_INVALID_RESPONSE,
      );
    });

    it('rejects an unknown trade action', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            positions: [
              {
                ...mockPosition,
                trades: [{ ...mockTrade, action: 'flipped' }],
              },
            ],
            pagination: { hasMore: false },
          }),
      });

      const service = createService();

      await expect(
        service.fetchOpenPositions({ addressOrId: '0x1234' }),
      ).rejects.toThrow(
        SocialServiceErrorMessage.FETCH_OPEN_POSITIONS_INVALID_RESPONSE,
      );
    });

    it('rejects an invalid perpPositionType', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            positions: [{ ...mockPerpPosition, perpPositionType: 'sideways' }],
            pagination: { hasMore: false },
          }),
      });

      const service = createService();

      await expect(
        service.fetchOpenPositions({ addressOrId: '0x1234' }),
      ).rejects.toThrow(
        SocialServiceErrorMessage.FETCH_OPEN_POSITIONS_INVALID_RESPONSE,
      );
    });
  });

  describe('fetchClosedPositions', () => {
    const mockPositionsResponse = {
      positions: [mockPosition],
      pagination: { hasMore: false },
    };

    it('fetches closed positions from correct endpoint', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockPositionsResponse),
      });

      const service = createService();
      const result = await service.fetchClosedPositions({
        addressOrId: '0x1234',
      });

      expect(result).toStrictEqual(mockPositionsResponse);
      expect(mockFetch).toHaveBeenCalledWith(
        `${V1_URL}/traders/0x1234/positions/closed`,
        { headers: { Authorization: `Bearer ${MOCK_TOKEN}` } },
      );
    });

    it('appends sort query param for closed positions', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockPositionsResponse),
      });

      const service = createService();
      await service.fetchClosedPositions({
        addressOrId: '0x1234',
        sort: 'value',
      });

      const calledUrl = mockFetch.mock.calls[0][0] as string;
      expect(calledUrl).toContain('sort=value');
    });

    it('throws HttpError on non-ok response', async () => {
      mockFetch.mockResolvedValue({ ok: false, status: 503 });

      const service = createService();

      await expect(
        service.fetchClosedPositions({ addressOrId: '0x1234' }),
      ).rejects.toThrow(
        `${SocialServiceErrorMessage.FETCH_CLOSED_POSITIONS_FAILED}: 503`,
      );
    });
  });

  describe('fetchFollowers', () => {
    const mockFollowersResponse = {
      followers: [mockProfileSummary],
      count: 1,
    };

    it('fetches followers from correct endpoint', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockFollowersResponse),
      });

      const service = createService();
      const result = await service.fetchFollowers({
        addressOrId: '0x1234',
      });

      expect(result).toStrictEqual(mockFollowersResponse);
      expect(mockFetch).toHaveBeenCalledWith(
        `${V1_URL}/traders/0x1234/followers`,
        { headers: { Authorization: `Bearer ${MOCK_TOKEN}` } },
      );
    });

    it('accepts and returns the Profile API identity on each follower', async () => {
      const withIdentity = {
        followers: [{ ...mockProfileSummary, ...mockProfileIdentity }],
        count: 1,
      };
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(withIdentity),
      });
      const service = createService();

      const result = await service.fetchFollowers({ addressOrId: '0x1234' });

      expect(result).toStrictEqual(withIdentity);
    });

    it('appends mutuals=true when mutuals option is set', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockFollowersResponse),
      });

      const service = createService();
      await service.fetchFollowers({
        addressOrId: '0x1234',
        mutuals: true,
      });

      expect(mockFetch).toHaveBeenCalledWith(
        `${V1_URL}/traders/0x1234/followers?mutuals=true`,
        { headers: { Authorization: `Bearer ${MOCK_TOKEN}` } },
      );
    });

    it('does not append mutuals when mutuals is false', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockFollowersResponse),
      });

      const service = createService();
      await service.fetchFollowers({
        addressOrId: '0x1234',
        mutuals: false,
      });

      expect(mockFetch).toHaveBeenCalledWith(
        `${V1_URL}/traders/0x1234/followers`,
        { headers: { Authorization: `Bearer ${MOCK_TOKEN}` } },
      );
    });

    it('throws HttpError on non-ok response', async () => {
      mockFetch.mockResolvedValue({ ok: false, status: 500 });

      const service = createService();

      await expect(
        service.fetchFollowers({ addressOrId: '0x1234' }),
      ).rejects.toThrow(
        `${SocialServiceErrorMessage.FETCH_FOLLOWERS_FAILED}: 500`,
      );
    });

    it('throws HttpError on non-ok response when mutuals is true', async () => {
      mockFetch.mockResolvedValue({ ok: false, status: 404 });

      const service = createService();

      await expect(
        service.fetchFollowers({ addressOrId: '0x1234', mutuals: true }),
      ).rejects.toThrow(
        `${SocialServiceErrorMessage.FETCH_FOLLOWERS_FAILED}: 404`,
      );
    });

    it('throws when response schema is invalid', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ followers: 'not-an-array', count: 1 }),
      });

      const service = createService();

      await expect(
        service.fetchFollowers({ addressOrId: '0x1234' }),
      ).rejects.toThrow(
        SocialServiceErrorMessage.FETCH_FOLLOWERS_INVALID_RESPONSE,
      );
    });

    it('throws when response schema is invalid with mutuals true', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ followers: 'not-an-array', count: 1 }),
      });

      const service = createService();

      await expect(
        service.fetchFollowers({ addressOrId: '0x1234', mutuals: true }),
      ).rejects.toThrow(
        SocialServiceErrorMessage.FETCH_FOLLOWERS_INVALID_RESPONSE,
      );
    });

    it('throws when a profile summary has invalid fields', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            followers: [{ profileId: 123, address: '0x', name: 'test' }],
            count: 1,
          }),
      });

      const service = createService();

      await expect(
        service.fetchFollowers({ addressOrId: '0x1234' }),
      ).rejects.toThrow(
        SocialServiceErrorMessage.FETCH_FOLLOWERS_INVALID_RESPONSE,
      );
    });

    it('always fetches fresh data on repeated calls (staleTime: 0)', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockFollowersResponse),
      });

      const service = createService();
      await service.fetchFollowers({ addressOrId: '0x1234' });
      await service.fetchFollowers({ addressOrId: '0x1234' });

      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    it('always fetches fresh data on repeated mutuals calls (staleTime: 0)', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockFollowersResponse),
      });

      const service = createService();
      await service.fetchFollowers({ addressOrId: '0x1234', mutuals: true });
      await service.fetchFollowers({ addressOrId: '0x1234', mutuals: true });

      expect(mockFetch).toHaveBeenCalledTimes(2);
    });
  });

  describe('fetchTraderFollowing', () => {
    const mockFollowingResponse = {
      following: [mockProfileSummary],
      count: 1,
    };

    it('fetches following from correct endpoint', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockFollowingResponse),
      });

      const service = createService();
      const result = await service.fetchTraderFollowing({
        addressOrId: '0x1234',
      });

      expect(result).toStrictEqual(mockFollowingResponse);
      expect(mockFetch).toHaveBeenCalledWith(
        `${V1_URL}/traders/0x1234/following`,
        { headers: { Authorization: `Bearer ${MOCK_TOKEN}` } },
      );
    });

    it('throws HttpError on non-ok response', async () => {
      mockFetch.mockResolvedValue({ ok: false, status: 500 });

      const service = createService();

      await expect(
        service.fetchTraderFollowing({ addressOrId: '0x1234' }),
      ).rejects.toThrow(
        `${SocialServiceErrorMessage.FETCH_TRADER_FOLLOWING_FAILED}: 500`,
      );
    });

    it('throws when response schema is invalid', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ following: 'not-an-array', count: 1 }),
      });

      const service = createService();

      await expect(
        service.fetchTraderFollowing({ addressOrId: '0x1234' }),
      ).rejects.toThrow(
        SocialServiceErrorMessage.FETCH_TRADER_FOLLOWING_INVALID_RESPONSE,
      );
    });

    it('always fetches fresh data on repeated calls (staleTime: 0)', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockFollowingResponse),
      });

      const service = createService();
      await service.fetchTraderFollowing({ addressOrId: '0x1234' });
      await service.fetchTraderFollowing({ addressOrId: '0x1234' });

      expect(mockFetch).toHaveBeenCalledTimes(2);
    });
  });

  describe('fetchPositionById', () => {
    it('fetches position from correct endpoint', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockPosition),
      });

      const service = createService();
      const result = await service.fetchPositionById({
        positionId: 'position-1',
      });

      expect(result).toStrictEqual(mockPosition);
      expect(mockFetch).toHaveBeenCalledWith(
        `${V1_URL}/traders/position/position-1`,
        { headers: { Authorization: `Bearer ${MOCK_TOKEN}` } },
      );
    });

    it('returns the owner profileId unchanged', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({ ...mockPosition, profileId: 'profile-1' }),
      });

      const service = createService();
      const result = await service.fetchPositionById({
        positionId: 'position-1',
      });

      expect(result).toStrictEqual({ ...mockPosition, profileId: 'profile-1' });
    });

    it('accepts a position without an owner profileId', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockPosition),
      });

      const service = createService();
      const result = await service.fetchPositionById({
        positionId: 'position-1',
      });

      expect(result.profileId).toBeUndefined();
    });

    it.each([
      ['null', null],
      ['a number', 1],
      ['an object', { profileId: 'profile-1' }],
    ])('throws when the owner profileId is %s', async (_label, profileId) => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ ...mockPosition, profileId }),
      });

      const service = createService();

      await expect(
        service.fetchPositionById({ positionId: 'position-1' }),
      ).rejects.toThrow(
        SocialServiceErrorMessage.FETCH_POSITION_BY_ID_INVALID_RESPONSE,
      );
    });

    it('keeps every author comment on each trade', async () => {
      const tradeComment = {
        uid: 'comment-1',
        text: 'My trade thesis',
        timestamp: 1700000000,
        sourceLanguage: null,
        translations: {},
        engagement: { reactions: [], userReaction: null, replyCount: 2 },
      };
      const positionWithComments = {
        ...mockPosition,
        trades: mockPosition.trades.map((trade) => ({
          ...trade,
          comments: [tradeComment, { ...tradeComment, uid: 'comment-0' }],
        })),
      };
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(positionWithComments),
      });

      const service = createService();
      const result = await service.fetchPositionById({
        positionId: 'position-1',
      });

      expect(result.trades[0].comments).toStrictEqual([
        tradeComment,
        { ...tradeComment, uid: 'comment-0' },
      ]);
    });

    it('throws when a trade comment is malformed', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            ...mockPosition,
            trades: mockPosition.trades.map((trade) => ({
              ...trade,
              comments: [{ uid: 'comment-1', text: 1 }],
            })),
          }),
      });

      const service = createService();

      await expect(
        service.fetchPositionById({ positionId: 'position-1' }),
      ).rejects.toThrow(
        SocialServiceErrorMessage.FETCH_POSITION_BY_ID_INVALID_RESPONSE,
      );
    });

    it('encodes the positionId in the URL', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockPosition),
      });

      const service = createService();
      await service.fetchPositionById({ positionId: 'pos/with/slashes' });

      expect(mockFetch).toHaveBeenCalledWith(
        `${V1_URL}/traders/position/pos%2Fwith%2Fslashes`,
        { headers: { Authorization: `Bearer ${MOCK_TOKEN}` } },
      );
    });

    it('throws HttpError on non-ok response', async () => {
      mockFetch.mockResolvedValue({ ok: false, status: 404 });

      const service = createService();

      await expect(
        service.fetchPositionById({ positionId: 'position-1' }),
      ).rejects.toThrow(
        `${SocialServiceErrorMessage.FETCH_POSITION_BY_ID_FAILED}: 404`,
      );
    });

    it('throws when response schema is invalid', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ positionId: 123 }),
      });

      const service = createService();

      await expect(
        service.fetchPositionById({ positionId: 'position-1' }),
      ).rejects.toThrow(
        SocialServiceErrorMessage.FETCH_POSITION_BY_ID_INVALID_RESPONSE,
      );
    });

    it('returns cached result on repeated calls with same positionId', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockPosition),
      });

      const service = createService();
      await service.fetchPositionById({ positionId: 'position-1' });
      await service.fetchPositionById({ positionId: 'position-1' });

      expect(mockFetch).toHaveBeenCalledTimes(1);
    });
  });

  describe('fetchFeedItemByCommentId', () => {
    const commentId = '550e8400-e29b-41d4-a716-446655440001';

    it('fetches a single feed item with bearer auth through the messenger', async () => {
      const feedItem = {
        ...mockPosition,
        actor: mockProfileSummary,
        timestamp: 1700000000,
        authorComment: {
          uid: commentId,
          text: 'My thesis',
          timestamp: 1700000000,
          engagement: { reactions: [], userReaction: '🔥' },
        },
      };
      mockFetch.mockResolvedValue(Response.json(feedItem));
      const messenger = createMessenger();
      createService({ messenger });

      const result = await messenger.call(
        'SocialService:fetchFeedItemByCommentId',
        {
          commentId,
        },
      );

      expect(mockFetch).toHaveBeenCalledWith(
        `${V1_URL}/feed/items/by-comment/${commentId}`,
        { headers: { Authorization: `Bearer ${MOCK_TOKEN}` } },
      );
      expect(result).toStrictEqual(feedItem);
    });

    it('preserves the 404 status for an unavailable post', async () => {
      mockFetch.mockResolvedValue(new Response(null, { status: 404 }));
      const service = createService();

      const result = service.fetchFeedItemByCommentId({ commentId });

      await expect(result).rejects.toBeInstanceOf(HttpError);
      await expect(result).rejects.toHaveProperty('httpStatus', 404);
    });

    it('rejects a response that is not a feed item', async () => {
      mockFetch.mockImplementation(async () => Response.json({ items: [] }));
      const service = createService();

      await expect(
        service.fetchFeedItemByCommentId({ commentId }),
      ).rejects.toThrow(
        SocialServiceErrorMessage.FETCH_FEED_ITEM_BY_COMMENT_ID_INVALID_RESPONSE,
      );
    });
  });

  describe('fetchFeed', () => {
    const mockFeedItem = {
      ...mockPosition,
      actor: mockProfileSummary,
      timestamp: 1700000000,
    };

    const mockFeedResponse = {
      items: [mockFeedItem],
      pagination: { olderCursor: 'older-cursor', newerCursor: 'newer-cursor' },
    };

    it('fetches the feed from the correct endpoint', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockFeedResponse),
      });

      const service = createService();
      const result = await service.fetchFeed();

      expect(result).toStrictEqual(mockFeedResponse);
      expect(mockFetch).toHaveBeenCalledWith(`${V1_URL}/feed`, {
        headers: { Authorization: `Bearer ${MOCK_TOKEN}` },
      });
    });

    it('passes the owner profileId through on feed items', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            ...mockFeedResponse,
            items: [{ ...mockFeedItem, profileId: 'profile-1' }, mockFeedItem],
          }),
      });

      const service = createService();
      const result = await service.fetchFeed({ scope: 'leaderboard' });

      expect(result.items[0].profileId).toBe('profile-1');
      expect(result.items[1].profileId).toBeUndefined();
    });

    it('appends scope, chains, limit, and pagination cursors', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockFeedResponse),
      });

      const service = createService();
      await service.fetchFeed({
        scope: 'leaderboard',
        chains: ['base', 'solana'],
        limit: 25,
        olderThan: 'older-cursor',
        newerThan: 'newer-cursor',
      });

      const calledUrl = mockFetch.mock.calls[0][0] as string;
      expect(calledUrl).toContain('scope=leaderboard');
      expect(calledUrl).toContain('chains=base');
      expect(calledUrl).toContain('chains=solana');
      expect(calledUrl).toContain('limit=25');
      expect(calledUrl).toContain('olderThan=older-cursor');
      expect(calledUrl).toContain('newerThan=newer-cursor');
    });

    it('appends repeated assetIds, profileId, and commentedOnly', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockFeedResponse),
      });

      const service = createService();
      await service.fetchFeed({
        assetIds: [
          'eip155:8453/erc20:0x532f27101965dd16442e59d40670faf5ebb142e4',
          'eip155:999/perp:BTC',
        ],
        profileId: 'b9636944-7454-4339-8e54-647f5e6650fb',
        commentedOnly: true,
      });

      const calledUrl = new URL(mockFetch.mock.calls[0][0] as string);
      expect(calledUrl.searchParams.getAll('assetIds')).toStrictEqual([
        'eip155:8453/erc20:0x532f27101965dd16442e59d40670faf5ebb142e4',
        'eip155:999/perp:BTC',
      ]);
      expect(calledUrl.searchParams.get('profileId')).toBe(
        'b9636944-7454-4339-8e54-647f5e6650fb',
      );
      expect(calledUrl.searchParams.get('commentedOnly')).toBe('true');
    });

    it('omits commentedOnly when it is false or unset', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockFeedResponse),
      });

      const service = createService();
      await service.fetchFeed({ commentedOnly: false });

      const calledUrl = new URL(mockFetch.mock.calls[0][0] as string);
      expect(calledUrl.searchParams.has('commentedOnly')).toBe(false);
      expect(calledUrl.searchParams.has('assetIds')).toBe(false);
      expect(calledUrl.searchParams.has('profileId')).toBe(false);
    });

    it('fetches the shared all scope with projection metadata', async () => {
      const allScopeResponse = {
        items: [
          {
            ...mockFeedItem,
            feedItemId: '0b6c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d',
            eventId: 'social.v1.feed.all.position-1.2',
            revision: 2,
            occurredAt: '2026-01-02T03:04:05.000Z',
          },
        ],
        pagination: { olderCursor: null, newerCursor: null },
      };
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(allScopeResponse),
      });

      const service = createService();
      const result = await service.fetchFeed({ scope: 'all' });

      expect(result).toStrictEqual(allScopeResponse);
      expect(mockFetch).toHaveBeenCalledWith(`${V1_URL}/feed?scope=all`, {
        headers: { Authorization: `Bearer ${MOCK_TOKEN}` },
      });
    });

    it('fetches the shared trending scope', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockFeedResponse),
      });

      const service = createService();
      const result = await service.fetchFeed({ scope: 'trending' });

      expect(result).toStrictEqual(mockFeedResponse);
      expect(mockFetch).toHaveBeenCalledWith(`${V1_URL}/feed?scope=trending`, {
        headers: { Authorization: `Bearer ${MOCK_TOKEN}` },
      });
    });

    it('fetches the following_v1 scope with projection metadata and cursors', async () => {
      const followingResponse = {
        items: [
          {
            ...mockFeedItem,
            feedItemId: '0b6c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d',
            eventId: 'social.v1.feed.all.position-1.1',
            revision: 1,
            occurredAt: '2026-01-02T03:04:05.000Z',
          },
        ],
        pagination: {
          olderCursor:
            'eyJvY2N1cnJlZEF0IjoiMjAyNi0wMS0wMlQwMzowNDowNS4wMDBaIn0=',
          newerCursor: null,
        },
      };
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(followingResponse),
      });
      const service = createService();

      const result = await service.fetchFeed({
        scope: 'following_v1',
        olderThan: 'older-cursor',
      });

      expect(result).toStrictEqual(followingResponse);
      expect(mockFetch).toHaveBeenCalledWith(
        `${V1_URL}/feed?scope=following_v1&olderThan=older-cursor`,
        { headers: { Authorization: `Bearer ${MOCK_TOKEN}` } },
      );
    });

    it('validates a perp feed item', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            items: [
              { ...mockPerpPosition, actor: mockProfileSummary, timestamp: 1 },
            ],
            pagination: { olderCursor: null, newerCursor: null },
          }),
      });

      const service = createService();
      const result = await service.fetchFeed();

      expect(result.items).toHaveLength(1);
      expect(result.pagination).toStrictEqual({
        olderCursor: null,
        newerCursor: null,
      });
    });

    it('throws HttpError on non-ok response', async () => {
      mockFetch.mockResolvedValue({ ok: false, status: 500 });

      const service = createService();

      await expect(service.fetchFeed()).rejects.toThrow(
        `${SocialServiceErrorMessage.FETCH_FEED_FAILED}: 500`,
      );
    });

    it('drops feed items that fail validation instead of rejecting the page', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            items: [{ ...mockPosition, timestamp: 1700000000 }, mockFeedItem],
            pagination: { olderCursor: null, newerCursor: null },
          }),
      });

      const service = createService();
      const result = await service.fetchFeed();

      expect(result.items).toStrictEqual([mockFeedItem]);
    });

    it('drops a feed item whose feedItemId is not a string', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            items: [{ ...mockFeedItem, feedItemId: 1 }, mockFeedItem],
            pagination: { olderCursor: null, newerCursor: null },
          }),
      });

      const service = createService();
      const result = await service.fetchFeed({ scope: 'all' });

      expect(result.items).toStrictEqual([mockFeedItem]);
    });

    it('throws when the feed envelope is missing pagination', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ items: [mockFeedItem] }),
      });

      const service = createService();

      await expect(service.fetchFeed()).rejects.toThrow(
        SocialServiceErrorMessage.FETCH_FEED_INVALID_RESPONSE,
      );
    });

    it('throws when items is not an array', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            items: 'not-an-array',
            pagination: { olderCursor: null, newerCursor: null },
          }),
      });

      const service = createService();

      await expect(service.fetchFeed()).rejects.toThrow(
        SocialServiceErrorMessage.FETCH_FEED_INVALID_RESPONSE,
      );
    });

    it('accepts null buy-side money fields on an otherwise valid item', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            items: [
              {
                ...mockFeedItem,
                boughtUsd: null,
                costBasis: null,
                soldUsd: 0,
                realizedPnl: 0,
              },
            ],
            pagination: { olderCursor: null, newerCursor: null },
          }),
      });

      const service = createService();
      const result = await service.fetchFeed();

      expect(result.items).toHaveLength(1);
      expect(result.items[0]?.boughtUsd).toBeNull();
      expect(result.items[0]?.costBasis).toBeNull();
    });

    it('throws when the pagination shape is invalid', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            items: [mockFeedItem],
            pagination: { olderCursor: 123, newerCursor: null },
          }),
      });

      const service = createService();

      await expect(service.fetchFeed()).rejects.toThrow(
        SocialServiceErrorMessage.FETCH_FEED_INVALID_RESPONSE,
      );
    });

    it('accepts a feed item with authorComment engagement', async () => {
      const withComment = {
        ...mockFeedItem,
        authorComment: {
          uid: 'comment-1',
          text: 'this is alpha',
          timestamp: 1700000000,
          engagement: {
            likeCount: 0,
            isLikedByUser: false,
            reactions: [{ emotion: '🔥', count: 3, profiles: [] }],
            userReaction: null,
            replyCount: 0,
          },
        },
      };
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            items: [withComment],
            pagination: { olderCursor: null, newerCursor: null },
          }),
      });

      const service = createService();
      const result = await service.fetchFeed();

      expect(result.items[0]?.authorComment?.uid).toBe('comment-1');
      expect(
        result.items[0]?.authorComment?.engagement.reactions,
      ).toStrictEqual([{ emotion: '🔥', count: 3, profiles: [] }]);
    });

    it('keeps sourceLanguage and translations on authorComment', async () => {
      const withTranslation = {
        ...mockFeedItem,
        authorComment: {
          uid: 'comment-1',
          text: '이 콘텐츠는 한국어로 되어 있습니다.',
          timestamp: 1700000000,
          sourceLanguage: 'ko',
          translations: { en: 'This content is in Korean.' },
          engagement: {
            reactions: [],
            userReaction: null,
          },
        },
      };
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            items: [withTranslation],
            pagination: { olderCursor: null, newerCursor: null },
          }),
      });

      const service = createService();
      const result = await service.fetchFeed();

      expect(result.items[0]?.authorComment?.sourceLanguage).toBe('ko');
      expect(result.items[0]?.authorComment?.translations).toStrictEqual({
        en: 'This content is in Korean.',
      });
    });

    it('accepts feed-card stats and still accepts items that omit them', async () => {
      const withStats = {
        ...mockFeedItem,
        actor: {
          ...mockProfileSummary,
          winRate30d: 0.61,
          pnl30d: 1200,
          volumeUsd30d: 88000,
          volumeUsd7d: null,
          tradeCount30d: 40,
          followerCount: 12,
        },
        commentCount: 1,
        replyCount: 3,
        firstTradeAt: 1_699_999_000,
        holdTimeMs: 28_800_000,
        entryPriceUsd: 2500,
      };
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            items: [withStats],
            pagination: { olderCursor: null, newerCursor: null },
          }),
      });

      const service = createService();
      const result = await service.fetchFeed();

      expect(result.items[0]?.actor.winRate30d).toBe(0.61);
      expect(result.items[0]?.actor.volumeUsd30d).toBe(88000);
      expect(result.items[0]?.actor.volumeUsd7d).toBeNull();
      expect(result.items[0]?.actor.followerCount).toBe(12);
      expect(result.items[0]?.commentCount).toBe(1);
      expect(result.items[0]?.replyCount).toBe(3);
      expect(result.items[0]?.copyCount).toBe(2);
      expect(result.items[0]?.firstTradeAt).toBe(1_699_999_000);
      expect(result.items[0]?.holdTimeMs).toBe(28_800_000);
      expect(result.items[0]?.entryPriceUsd).toBe(2500);
    });

    it('passes feed item flags through and drops an item with invalid flags', async () => {
      const flagged = { ...mockFeedItem, flags: ['insider'] };
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            items: [flagged, { ...mockFeedItem, flags: [1] }],
            pagination: { olderCursor: null, newerCursor: null },
          }),
      });

      const service = createService();
      const result = await service.fetchFeed();

      expect(result.items).toStrictEqual([flagged]);
    });

    it('passes positionValueUSD through and drops an item with a non-numeric value', async () => {
      const valued = { ...mockFeedItem, positionValueUSD: 1500 };
      const closed = { ...mockFeedItem, positionValueUSD: 0 };
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            items: [
              valued,
              closed,
              mockFeedItem,
              { ...mockFeedItem, positionValueUSD: '1500' },
            ],
            pagination: { olderCursor: null, newerCursor: null },
          }),
      });

      const service = createService();
      const result = await service.fetchFeed();

      expect(result.items).toStrictEqual([valued, closed, mockFeedItem]);
    });

    // An open position has no final hold; the anchor is what the client
    // counts from, so it has to survive validation on its own.
    it('accepts an open position that sends only the hold anchor', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            items: [
              {
                ...mockFeedItem,
                firstTradeAt: 1_699_999_000,
                holdTimeMs: null,
              },
            ],
            pagination: { olderCursor: null, newerCursor: null },
          }),
      });

      const service = createService();
      const result = await service.fetchFeed();

      expect(result.items[0]?.firstTradeAt).toBe(1_699_999_000);
      expect(result.items[0]?.holdTimeMs).toBeNull();
    });
  });

  describe('fetchTraderFeed', () => {
    const mockFeedItem = {
      ...mockPosition,
      actor: mockProfileSummary,
      timestamp: 1700000000,
    };

    const mockFeedResponse = {
      items: [mockFeedItem],
      pagination: { olderCursor: 'older-cursor', newerCursor: 'newer-cursor' },
    };

    it('fetches the trader feed from the correct endpoint', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockFeedResponse),
      });

      const service = createService();
      const result = await service.fetchTraderFeed({ addressOrId: '0x1234' });

      expect(result).toStrictEqual(mockFeedResponse);
      expect(mockFetch).toHaveBeenCalledWith(`${V1_URL}/traders/0x1234/feed`, {
        headers: { Authorization: `Bearer ${MOCK_TOKEN}` },
      });
    });

    it('encodes the address in the URL', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockFeedResponse),
      });

      const service = createService();
      await service.fetchTraderFeed({ addressOrId: 'addr/with/slashes' });

      expect(mockFetch).toHaveBeenCalledWith(
        `${V1_URL}/traders/addr%2Fwith%2Fslashes/feed`,
        { headers: { Authorization: `Bearer ${MOCK_TOKEN}` } },
      );
    });

    it('appends commentedOnly, limit, and pagination cursors', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockFeedResponse),
      });

      const service = createService();
      await service.fetchTraderFeed({
        addressOrId: '0x1234',
        commentedOnly: true,
        limit: 25,
        olderThan: 'older-cursor',
        newerThan: 'newer-cursor',
      });

      const calledUrl = mockFetch.mock.calls[0][0] as string;
      expect(calledUrl).toContain('/traders/0x1234/feed');
      expect(calledUrl).toContain('commentedOnly=true');
      expect(calledUrl).toContain('limit=25');
      expect(calledUrl).toContain('olderThan=older-cursor');
      expect(calledUrl).toContain('newerThan=newer-cursor');
    });

    it('omits commentedOnly when it is false or unset', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockFeedResponse),
      });

      const service = createService();
      await service.fetchTraderFeed({
        addressOrId: '0x1234',
        commentedOnly: false,
      });

      const calledUrl = mockFetch.mock.calls[0][0] as string;
      expect(calledUrl).not.toContain('commentedOnly');
    });

    it('throws HttpError on non-ok response', async () => {
      mockFetch.mockResolvedValue({ ok: false, status: 404 });

      const service = createService();

      await expect(
        service.fetchTraderFeed({ addressOrId: '0x1234' }),
      ).rejects.toThrow(
        `${SocialServiceErrorMessage.FETCH_TRADER_FEED_FAILED}: 404`,
      );
    });

    it('throws when the pagination shape is invalid', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            items: [mockFeedItem],
            pagination: { olderCursor: 123, newerCursor: null },
          }),
      });

      const service = createService();

      await expect(
        service.fetchTraderFeed({ addressOrId: '0x1234' }),
      ).rejects.toThrow(
        SocialServiceErrorMessage.FETCH_TRADER_FEED_INVALID_RESPONSE,
      );
    });
  });

  describe('fetchTokenFeed', () => {
    const mockFeedItem = {
      ...mockPosition,
      actor: mockProfileSummary,
      timestamp: 1700000000,
    };

    const mockFeedResponse = {
      items: [mockFeedItem],
      pagination: { olderCursor: 'older-cursor', newerCursor: 'newer-cursor' },
    };

    it('fetches the token feed from the correct endpoint', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockFeedResponse),
      });

      const service = createService();
      const result = await service.fetchTokenFeed({
        chain: 'base',
        contractAddress: '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
      });

      expect(result).toStrictEqual(mockFeedResponse);
      expect(mockFetch).toHaveBeenCalledWith(
        `${V1_URL}/tokens/base/0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee/feed`,
        { headers: { Authorization: `Bearer ${MOCK_TOKEN}` } },
      );
    });

    it('encodes the chain and contract address in the URL', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockFeedResponse),
      });

      const service = createService();
      await service.fetchTokenFeed({
        chain: 'base',
        contractAddress: 'addr/with/slashes',
      });

      expect(mockFetch).toHaveBeenCalledWith(
        `${V1_URL}/tokens/base/addr%2Fwith%2Fslashes/feed`,
        { headers: { Authorization: `Bearer ${MOCK_TOKEN}` } },
      );
    });

    it('appends status, limit, and pagination cursors', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockFeedResponse),
      });

      const service = createService();
      await service.fetchTokenFeed({
        chain: 'solana',
        contractAddress: 'pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn',
        status: 'open',
        limit: 25,
        olderThan: 'older-cursor',
        newerThan: 'newer-cursor',
      });

      const expectedUrl = new URL(
        `${V1_URL}/tokens/solana/pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn/feed`,
      );
      expectedUrl.searchParams.append('status', 'open');
      expectedUrl.searchParams.append('limit', '25');
      expectedUrl.searchParams.append('olderThan', 'older-cursor');
      expectedUrl.searchParams.append('newerThan', 'newer-cursor');
      expect(mockFetch).toHaveBeenCalledWith(expectedUrl.toString(), {
        headers: { Authorization: `Bearer ${MOCK_TOKEN}` },
      });
    });

    it('omits status when it is unset', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockFeedResponse),
      });

      const service = createService();
      await service.fetchTokenFeed({
        chain: 'ethereum',
        contractAddress: '0x0000000000000000000000000000000000000001',
      });

      expect(mockFetch).toHaveBeenCalledWith(
        `${V1_URL}/tokens/ethereum/0x0000000000000000000000000000000000000001/feed`,
        { headers: { Authorization: `Bearer ${MOCK_TOKEN}` } },
      );
    });

    it('throws HttpError on non-ok response', async () => {
      mockFetch.mockResolvedValue({ ok: false, status: 400 });

      const service = createService();

      await expect(
        service.fetchTokenFeed({
          chain: 'base',
          contractAddress: '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
        }),
      ).rejects.toThrow(
        `${SocialServiceErrorMessage.FETCH_TOKEN_FEED_FAILED}: 400`,
      );
    });

    it('throws when the pagination shape is invalid', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            items: [mockFeedItem],
            pagination: { olderCursor: 123, newerCursor: null },
          }),
      });

      const service = createService();

      await expect(
        service.fetchTokenFeed({
          chain: 'base',
          contractAddress: '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
        }),
      ).rejects.toThrow(
        SocialServiceErrorMessage.FETCH_TOKEN_FEED_INVALID_RESPONSE,
      );
    });
  });

  describe('fetchFollowing', () => {
    const mockFollowingResponse = {
      following: [mockProfileSummary],
      count: 1,
    };

    it('fetches following from the /users/me/following endpoint', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockFollowingResponse),
      });

      const service = createService();
      const result = await service.fetchFollowing();

      expect(result).toStrictEqual(mockFollowingResponse);
      expect(mockFetch).toHaveBeenCalledWith(`${V1_URL}/users/me/following`, {
        headers: { Authorization: `Bearer ${MOCK_TOKEN}` },
      });
    });

    it('throws HttpError on non-ok response', async () => {
      mockFetch.mockResolvedValue({ ok: false, status: 500 });

      const service = createService();

      await expect(service.fetchFollowing()).rejects.toThrow(
        `${SocialServiceErrorMessage.FETCH_FOLLOWING_FAILED}: 500`,
      );
    });

    it('throws when response schema is invalid', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ following: 'not-an-array', count: 1 }),
      });

      const service = createService();

      await expect(service.fetchFollowing()).rejects.toThrow(
        SocialServiceErrorMessage.FETCH_FOLLOWING_INVALID_RESPONSE,
      );
    });

    it('always fetches fresh data on repeated calls (staleTime: 0)', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockFollowingResponse),
      });

      const service = createService();
      await service.fetchFollowing();
      await service.fetchFollowing();

      expect(mockFetch).toHaveBeenCalledTimes(2);
    });
  });

  describe('fetchMyFollowing', () => {
    const mockFollowingResponse = {
      following: [mockProfileSummary],
      count: 1,
    };

    it('aliases fetchFollowing on the /users/me/following endpoint', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockFollowingResponse),
      });

      const service = createService();
      const result = await service.fetchMyFollowing();

      expect(result).toStrictEqual(mockFollowingResponse);
      expect(mockFetch).toHaveBeenCalledWith(`${V1_URL}/users/me/following`, {
        headers: { Authorization: `Bearer ${MOCK_TOKEN}` },
      });
    });
  });

  describe('fetchMyFollowers', () => {
    const mockFollowersResponse = {
      followers: [mockProfileSummary],
      count: 1,
    };

    it('fetches followers from the /users/me/followers endpoint', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockFollowersResponse),
      });

      const service = createService();
      const result = await service.fetchMyFollowers();

      expect(result).toStrictEqual(mockFollowersResponse);
      expect(mockFetch).toHaveBeenCalledWith(`${V1_URL}/users/me/followers`, {
        headers: { Authorization: `Bearer ${MOCK_TOKEN}` },
      });
    });

    it('throws HttpError on non-ok response', async () => {
      mockFetch.mockResolvedValue({ ok: false, status: 500 });

      const service = createService();

      await expect(service.fetchMyFollowers()).rejects.toThrow(
        `${SocialServiceErrorMessage.FETCH_MY_FOLLOWERS_FAILED}: 500`,
      );
    });

    it('throws when response schema is invalid', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ followers: 'not-an-array', count: 1 }),
      });

      const service = createService();

      await expect(service.fetchMyFollowers()).rejects.toThrow(
        SocialServiceErrorMessage.FETCH_MY_FOLLOWERS_INVALID_RESPONSE,
      );
    });

    it('always fetches fresh data on repeated calls (staleTime: 0)', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockFollowersResponse),
      });

      const service = createService();
      await service.fetchMyFollowers();
      await service.fetchMyFollowers();

      expect(mockFetch).toHaveBeenCalledTimes(2);
    });
  });

  describe('follow', () => {
    const mockFollowResponse = {
      followed: [mockProfileSummary],
    };

    it('sends PUT request with targets in body to /users/me/follows', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockFollowResponse),
      });

      const service = createService();
      const result = await service.follow({
        targets: ['0xaaaa', '0xbbbb'],
      });

      expect(result).toStrictEqual(mockFollowResponse);
      expect(mockFetch).toHaveBeenCalledWith(`${V1_URL}/users/me/follows`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${MOCK_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ targets: ['0xaaaa', '0xbbbb'] }),
      });
    });

    it('throws HttpError on non-ok response', async () => {
      mockFetch.mockResolvedValue({ ok: false, status: 400 });

      const service = createService();

      await expect(service.follow({ targets: ['0xaaaa'] })).rejects.toThrow(
        `${SocialServiceErrorMessage.FOLLOW_FAILED}: 400`,
      );
    });

    it('throws when response schema is invalid', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ followed: 'not-an-array' }),
      });

      const service = createService();

      await expect(service.follow({ targets: ['0xaaaa'] })).rejects.toThrow(
        SocialServiceErrorMessage.FOLLOW_INVALID_RESPONSE,
      );
    });
  });

  describe('unfollow', () => {
    const mockUnfollowResponse = {
      unfollowed: [mockProfileSummary],
    };

    it('sends DELETE request with targets as query params to /users/me/follows', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockUnfollowResponse),
      });

      const service = createService();
      const result = await service.unfollow({
        targets: ['0xaaaa', '0xbbbb'],
      });

      expect(result).toStrictEqual(mockUnfollowResponse);
      const calledUrl = mockFetch.mock.calls[0][0] as string;
      expect(calledUrl).toContain(`${V1_URL}/users/me/follows`);
      expect(calledUrl).toContain('targets=0xaaaa');
      expect(calledUrl).toContain('targets=0xbbbb');
      expect(mockFetch.mock.calls[0][1]).toStrictEqual({
        method: 'DELETE',
        headers: { Authorization: `Bearer ${MOCK_TOKEN}` },
      });
    });

    it('throws HttpError on non-ok response', async () => {
      mockFetch.mockResolvedValue({ ok: false, status: 400 });

      const service = createService();

      await expect(service.unfollow({ targets: ['0xaaaa'] })).rejects.toThrow(
        `${SocialServiceErrorMessage.UNFOLLOW_FAILED}: 400`,
      );
    });

    it('throws when response schema is invalid', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ unfollowed: 'not-an-array' }),
      });

      const service = createService();

      await expect(service.unfollow({ targets: ['0xaaaa'] })).rejects.toThrow(
        SocialServiceErrorMessage.UNFOLLOW_INVALID_RESPONSE,
      );
    });
  });

  describe('reactToComment', () => {
    const mockMetrics = {
      likeCount: 0,
      isLikedByUser: false,
      reactions: [{ emotion: '🔥', count: 1, profiles: [] }],
      userReaction: '🔥',
    };

    it('sends PUT with emotion to /swap-comment/:id/reaction', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockMetrics),
      });

      const service = createService();
      const result = await service.reactToComment({
        commentId: 'comment-1',
        emotion: '🔥',
      });

      expect(result).toStrictEqual(mockMetrics);
      expect(mockFetch).toHaveBeenCalledWith(
        `${V1_URL}/swap-comment/comment-1/reaction`,
        {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${MOCK_TOKEN}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ emotion: '🔥' }),
        },
      );
    });

    it('throws HttpError on non-ok response', async () => {
      mockFetch.mockResolvedValue({ ok: false, status: 404 });

      const service = createService();

      await expect(
        service.reactToComment({ commentId: 'missing', emotion: '👍' }),
      ).rejects.toThrow(
        `${SocialServiceErrorMessage.REACT_TO_COMMENT_FAILED}: 404`,
      );
    });

    it('throws when response schema is invalid', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ reactions: 'nope' }),
      });

      const service = createService();

      await expect(
        service.reactToComment({ commentId: 'comment-1', emotion: '👍' }),
      ).rejects.toThrow(
        SocialServiceErrorMessage.REACT_TO_COMMENT_INVALID_RESPONSE,
      );
    });
  });

  describe('removeCommentReaction', () => {
    const mockMetrics = {
      reactions: [],
      userReaction: null,
    };

    it('sends DELETE to /swap-comment/:id/reaction', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockMetrics),
      });

      const service = createService();
      const result = await service.removeCommentReaction({
        commentId: 'comment-1',
      });

      expect(result).toStrictEqual(mockMetrics);
      expect(mockFetch).toHaveBeenCalledWith(
        `${V1_URL}/swap-comment/comment-1/reaction`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${MOCK_TOKEN}` },
        },
      );
    });

    it('throws HttpError on non-ok response', async () => {
      mockFetch.mockResolvedValue({ ok: false, status: 500 });

      const service = createService();

      await expect(
        service.removeCommentReaction({ commentId: 'comment-1' }),
      ).rejects.toThrow(
        `${SocialServiceErrorMessage.REMOVE_COMMENT_REACTION_FAILED}: 500`,
      );
    });

    it('throws when response schema is invalid', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ userReaction: 1 }),
      });

      const service = createService();

      await expect(
        service.removeCommentReaction({ commentId: 'comment-1' }),
      ).rejects.toThrow(
        SocialServiceErrorMessage.REMOVE_COMMENT_REACTION_INVALID_RESPONSE,
      );
    });
  });

  describe('createSwapComment', () => {
    const mockSwapCommentResponse = {
      uid: 'comment-1',
      transactionHash: '0xabc',
      chain: 'base',
      tokenAddress: '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
      commentText: 'this is alpha',
      author: {
        id: 'profile-1',
        name: 'TraderAlice',
        images: { raw: null, xs: null, sm: null },
        addresses: ['0x1234567890abcdef1234567890abcdef12345678'],
      },
      timestamp: 1700000000,
      isAppUserComment: true,
      metrics: {
        reactions: [],
        userReaction: null,
      },
    };

    it('sends POST with positionUid to /swap-comments', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 201,
        json: () => Promise.resolve(mockSwapCommentResponse),
      });

      const service = createService();
      const result = await service.createSwapComment({
        commentText: 'this is alpha',
        positionUid: 'position-1',
      });

      expect(result).toStrictEqual(mockSwapCommentResponse);
      expect(mockFetch).toHaveBeenCalledWith(`${V1_URL}/swap-comments`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${MOCK_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          commentText: 'this is alpha',
          positionUid: 'position-1',
        }),
      });
    });

    it('sends a static.klipy.com gif file url inside commentText', async () => {
      const gifUrl =
        'https://static.klipy.com/ii/935d7ab9d8c6202580a668421940ec81/14/af/um0L4dFH.gif';
      const commentText = `Loading up here\n${gifUrl}`;
      mockFetch.mockResolvedValue({
        ok: true,
        status: 201,
        json: () =>
          Promise.resolve({
            ...mockSwapCommentResponse,
            commentText,
          }),
      });

      const service = createService();

      await service.createSwapComment({
        commentText,
        positionUid: 'position-1',
      });

      expect(mockFetch).toHaveBeenCalledWith(`${V1_URL}/swap-comments`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${MOCK_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          commentText,
          positionUid: 'position-1',
        }),
      });
    });

    it('sends tradeInFlight when the swap is not indexed yet', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 201,
        json: () => Promise.resolve(mockSwapCommentResponse),
      });

      const service = createService();
      const tradeInFlight = {
        transactionHash: '0xdead',
        chain: 'base',
        tokenAddress: '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
      };

      await service.createSwapComment({
        commentText: 'this is alpha',
        tradeInFlight,
        source: 'metamask-mobile',
      });

      expect(mockFetch).toHaveBeenCalledWith(`${V1_URL}/swap-comments`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${MOCK_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          commentText: 'this is alpha',
          source: 'metamask-mobile',
          tradeInFlight,
        }),
      });
    });

    it('throws HttpError on non-ok response', async () => {
      mockFetch.mockResolvedValue({ ok: false, status: 409 });

      const service = createService();

      await expect(
        service.createSwapComment({
          commentText: 'this is alpha',
          positionUid: 'position-1',
        }),
      ).rejects.toThrow(
        `${SocialServiceErrorMessage.CREATE_SWAP_COMMENT_FAILED}: 409`,
      );
    });

    it('throws when response schema is invalid', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 201,
        json: () => Promise.resolve({ uid: 1 }),
      });

      const service = createService();

      await expect(
        service.createSwapComment({
          commentText: 'this is alpha',
          positionUid: 'position-1',
        }),
      ).rejects.toThrow(
        SocialServiceErrorMessage.CREATE_SWAP_COMMENT_INVALID_RESPONSE,
      );
    });
  });

  describe('createCopyTradeIntent', () => {
    const origin = {
      kind: 'comment' as const,
      id: '7f1a9c2e-5b8d-4e3f-9a6c-1d2e3f4a5b6c',
    };
    const copierAccount = {
      caip10: 'eip155:8453:0x1234567890abcdef1234567890abcdef12345678',
    };
    const swapsExecution = {
      product: 'swaps' as const,
      quoteId: 'quote-request-1',
    };
    const perpsExecution = { product: 'perps' as const, oid: '123456789' };

    const buildIntentResponse = (
      execution: typeof swapsExecution | typeof perpsExecution,
    ): Record<string, unknown> => ({
      id: '3c2b1a09-8f7e-4d6c-b5a4-938271605f4e',
      origin,
      copierAccount: {
        profileId: 'profile-copier',
        caip10: copierAccount.caip10,
      },
      sourceAccount: {
        profileId: 'profile-source',
        caip10: 'eip155:8453:0xabcdefabcdefabcdefabcdefabcdefabcdefabcd',
      },
      execution,
      payoutEligibility: { status: 'payable', reason: 'comment_source' },
      createdAt: '2026-10-14T10:00:00.000Z',
    });

    it('sends POST with a swaps execution to /copy-trade-intents', async () => {
      const intent = buildIntentResponse(swapsExecution);
      mockFetch.mockResolvedValue({
        ok: true,
        status: 201,
        json: () => Promise.resolve(intent),
      });

      const service = createService();
      const result = await service.createCopyTradeIntent({
        origin,
        copierAccount,
        execution: swapsExecution,
      });

      expect(result).toStrictEqual(intent);
      expect(mockFetch).toHaveBeenCalledWith(`${V1_URL}/copy-trade-intents`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${MOCK_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          origin,
          copierAccount,
          execution: swapsExecution,
        }),
      });
    });

    it('sends POST with a perps execution to /copy-trade-intents', async () => {
      const intent = buildIntentResponse(perpsExecution);
      mockFetch.mockResolvedValue({
        ok: true,
        status: 201,
        json: () => Promise.resolve(intent),
      });

      const service = createService();
      const result = await service.createCopyTradeIntent({
        origin,
        copierAccount,
        execution: perpsExecution,
      });

      expect(result).toStrictEqual(intent);
      expect(mockFetch).toHaveBeenCalledWith(`${V1_URL}/copy-trade-intents`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${MOCK_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          origin,
          copierAccount,
          execution: perpsExecution,
        }),
      });
    });

    it('resolves with the existing intent when the API answers 200', async () => {
      const intent = {
        ...buildIntentResponse(swapsExecution),
        sourceAccount: null,
        payoutEligibility: {
          status: 'non_payable',
          reason: 'source_account_unavailable',
        },
      };
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(intent),
      });

      const service = createService();
      const result = await service.createCopyTradeIntent({
        origin,
        copierAccount,
        execution: swapsExecution,
      });

      expect(result).toStrictEqual(intent);
    });

    it('throws HttpError on non-ok response', async () => {
      mockFetch.mockResolvedValue({ ok: false, status: 404 });

      const service = createService();

      await expect(
        service.createCopyTradeIntent({
          origin,
          copierAccount,
          execution: swapsExecution,
        }),
      ).rejects.toThrow(
        `${SocialServiceErrorMessage.CREATE_COPY_TRADE_INTENT_FAILED}: 404`,
      );
    });

    it('throws when the execution does not match a known product', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 201,
        json: () =>
          Promise.resolve({
            ...buildIntentResponse(swapsExecution),
            execution: { product: 'swaps', oid: '123' },
          }),
      });

      const service = createService();

      await expect(
        service.createCopyTradeIntent({
          origin,
          copierAccount,
          execution: swapsExecution,
        }),
      ).rejects.toThrow(
        SocialServiceErrorMessage.CREATE_COPY_TRADE_INTENT_INVALID_RESPONSE,
      );
    });

    it('throws when response schema is invalid', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 201,
        json: () => Promise.resolve({ id: 1 }),
      });

      const service = createService();

      await expect(
        service.createCopyTradeIntent({
          origin,
          copierAccount,
          execution: perpsExecution,
        }),
      ).rejects.toThrow(
        SocialServiceErrorMessage.CREATE_COPY_TRADE_INTENT_INVALID_RESPONSE,
      );
    });
  });

  describe('refreshNotificationPreferencesCache', () => {
    it('sends POST to /notifications/preferences/cache-refresh with the bearer token and resolves to void', async () => {
      mockFetch.mockResolvedValue({ ok: true, status: 204 });

      const service = createService();
      const result = await service.refreshNotificationPreferencesCache();

      expect(result).toBeUndefined();
      expect(mockFetch).toHaveBeenCalledWith(
        `${V1_URL}/notifications/preferences/cache-refresh`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${MOCK_TOKEN}` },
        },
      );
    });

    it('throws HttpError on non-ok response', async () => {
      mockFetch.mockResolvedValue({ ok: false, status: 503 });

      const service = createService();

      await expect(
        service.refreshNotificationPreferencesCache(),
      ).rejects.toThrow(
        `${SocialServiceErrorMessage.NOTIFICATION_PREFERENCES_CACHE_REFRESH_FAILED}: 503`,
      );
    });

    it('is callable via messenger action', async () => {
      mockFetch.mockResolvedValue({ ok: true, status: 204 });

      const messenger = createMessenger();
      // eslint-disable-next-line no-new
      new SocialService({ messenger, baseUrl: BASE_URL });

      const result = await messenger.call(
        'SocialService:refreshNotificationPreferencesCache',
      );

      expect(result).toBeUndefined();
    });
  });

  describe('block', () => {
    it('sends PUT with a profile target and reason to /moderation/block', async () => {
      mockFetch.mockResolvedValue({ ok: true, status: 204 });

      const service = createService();
      const result = await service.block({
        profileId: mockProfileSummary.profileId,
        reason: 'spam',
      });

      expect(result).toBeUndefined();
      expect(mockFetch).toHaveBeenCalledWith(`${V1_URL}/moderation/block`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${MOCK_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          profileId: mockProfileSummary.profileId,
          reason: 'spam',
        }),
      });
    });

    it('sends a comment target without a reason', async () => {
      mockFetch.mockResolvedValue({ ok: true, status: 204 });

      const service = createService();
      await service.block({ commentId: 'comment-1' });

      expect(mockFetch).toHaveBeenCalledWith(`${V1_URL}/moderation/block`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${MOCK_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ commentId: 'comment-1' }),
      });
    });

    it('sends a reply target', async () => {
      mockFetch.mockResolvedValue({ ok: true, status: 204 });

      const service = createService();
      await service.block({ replyId: 'reply-1', reason: 'harassment' });

      expect(mockFetch).toHaveBeenCalledWith(`${V1_URL}/moderation/block`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${MOCK_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ replyId: 'reply-1', reason: 'harassment' }),
      });
    });

    it('throws HttpError on non-ok response', async () => {
      mockFetch.mockResolvedValue({ ok: false, status: 400 });

      const service = createService();

      await expect(
        service.block({ profileId: mockProfileSummary.profileId }),
      ).rejects.toThrow(`${SocialServiceErrorMessage.BLOCK_FAILED}: 400`);
    });

    it('always sends the request on repeated calls (staleTime: 0)', async () => {
      mockFetch.mockResolvedValue({ ok: true, status: 204 });

      const service = createService();
      await service.block({ commentId: 'comment-1' });
      await service.block({ commentId: 'comment-1' });

      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    it('is callable via messenger action', async () => {
      mockFetch.mockResolvedValue({ ok: true, status: 204 });

      const messenger = createMessenger();
      // eslint-disable-next-line no-new
      new SocialService({ messenger, baseUrl: BASE_URL });

      const result = await messenger.call('SocialService:block', {
        replyId: 'reply-1',
      });

      expect(result).toBeUndefined();
    });
  });

  describe('unblockProfile', () => {
    it('sends DELETE to /moderation/blocks/profiles/:profileId', async () => {
      mockFetch.mockResolvedValue({ ok: true, status: 204 });

      const service = createService();
      const result = await service.unblockProfile({
        profileId: mockProfileSummary.profileId,
      });

      expect(result).toBeUndefined();
      expect(mockFetch).toHaveBeenCalledWith(
        `${V1_URL}/moderation/blocks/profiles/${mockProfileSummary.profileId}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${MOCK_TOKEN}` },
        },
      );
    });

    it('encodes the profile id in the URL path', async () => {
      mockFetch.mockResolvedValue({ ok: true, status: 204 });

      const service = createService();
      await service.unblockProfile({ profileId: 'a/b c' });

      expect(mockFetch).toHaveBeenCalledWith(
        `${V1_URL}/moderation/blocks/profiles/a%2Fb%20c`,
        expect.anything(),
      );
    });

    it('throws HttpError on non-ok response', async () => {
      mockFetch.mockResolvedValue({ ok: false, status: 400 });

      const service = createService();

      await expect(
        service.unblockProfile({ profileId: mockProfileSummary.profileId }),
      ).rejects.toThrow(
        `${SocialServiceErrorMessage.UNBLOCK_PROFILE_FAILED}: 400`,
      );
    });

    it('always sends the request on repeated calls (staleTime: 0)', async () => {
      mockFetch.mockResolvedValue({ ok: true, status: 204 });

      const service = createService();
      await service.unblockProfile({ profileId: mockProfileSummary.profileId });
      await service.unblockProfile({ profileId: mockProfileSummary.profileId });

      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    it('is callable via messenger action', async () => {
      mockFetch.mockResolvedValue({ ok: true, status: 204 });

      const messenger = createMessenger();
      // eslint-disable-next-line no-new
      new SocialService({ messenger, baseUrl: BASE_URL });

      const result = await messenger.call('SocialService:unblockProfile', {
        profileId: mockProfileSummary.profileId,
      });

      expect(result).toBeUndefined();
    });
  });

  describe('fetchBlockedProfiles', () => {
    const mockBlockedProfilesResponse = {
      items: [
        {
          blockedAt: 1700000000,
          reason: 'spam',
          profile: mockProfileSummary,
        },
      ],
      cursor: '1710000000000',
    };

    it('fetches the first page from /moderation/blocks/profiles', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockBlockedProfilesResponse),
      });

      const service = createService();
      const result = await service.fetchBlockedProfiles();

      expect(result).toStrictEqual(mockBlockedProfilesResponse);
      expect(mockFetch).toHaveBeenCalledWith(
        `${V1_URL}/moderation/blocks/profiles`,
        { headers: { Authorization: `Bearer ${MOCK_TOKEN}` } },
      );
    });

    it('sends the cursor query param for the next page', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({ ...mockBlockedProfilesResponse, cursor: null }),
      });

      const service = createService();
      const result = await service.fetchBlockedProfiles({
        cursor: '1710000000000',
      });

      expect(result.cursor).toBeNull();
      expect(mockFetch).toHaveBeenCalledWith(
        `${V1_URL}/moderation/blocks/profiles?cursor=1710000000000`,
        { headers: { Authorization: `Bearer ${MOCK_TOKEN}` } },
      );
    });

    it('accepts a profile that omits imageUrl', async () => {
      const { imageUrl: _imageUrl, ...profileWithoutImage } =
        mockProfileSummary;
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            items: [
              {
                blockedAt: 1700000000,
                reason: null,
                profile: profileWithoutImage,
              },
            ],
            cursor: null,
          }),
      });

      const service = createService();
      const result = await service.fetchBlockedProfiles();

      expect(result.items[0]?.profile).toStrictEqual(profileWithoutImage);
    });

    it('throws HttpError on non-ok response', async () => {
      mockFetch.mockResolvedValue({ ok: false, status: 401 });

      const service = createService();

      await expect(service.fetchBlockedProfiles()).rejects.toThrow(
        `${SocialServiceErrorMessage.FETCH_BLOCKED_PROFILES_FAILED}: 401`,
      );
    });

    it('throws when response schema is invalid', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ items: 'not-an-array', cursor: null }),
      });

      const service = createService();

      await expect(service.fetchBlockedProfiles()).rejects.toThrow(
        SocialServiceErrorMessage.FETCH_BLOCKED_PROFILES_INVALID_RESPONSE,
      );
    });

    it('is callable via messenger action', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockBlockedProfilesResponse),
      });

      const messenger = createMessenger();
      // eslint-disable-next-line no-new
      new SocialService({ messenger, baseUrl: BASE_URL });

      const result = await messenger.call(
        'SocialService:fetchBlockedProfiles',
        { cursor: '1710000000000' },
      );

      expect(result).toStrictEqual(mockBlockedProfilesResponse);
    });
  });

  describe('fetchBlockedContent', () => {
    const mockBlockedContentResponse = {
      items: [
        {
          blockedAt: 1700000000,
          reason: 'misleading',
          type: 'comment',
          id: 'comment-1',
          text: 'this is a post',
          createdAt: 1690000000,
          author: mockProfileSummary,
        },
        {
          blockedAt: 1690000000,
          reason: null,
          type: 'reply',
          id: 'reply-1',
          text: 'this is a reply',
          createdAt: 1680000000,
          author: null,
        },
      ],
      cursor: null,
    };

    it('fetches the first page from /moderation/blocks/content', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockBlockedContentResponse),
      });

      const service = createService();
      const result = await service.fetchBlockedContent();

      expect(result).toStrictEqual(mockBlockedContentResponse);
      expect(mockFetch).toHaveBeenCalledWith(
        `${V1_URL}/moderation/blocks/content`,
        { headers: { Authorization: `Bearer ${MOCK_TOKEN}` } },
      );
    });

    it('sends the cursor query param for the next page', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockBlockedContentResponse),
      });

      const service = createService();
      await service.fetchBlockedContent({ cursor: '1710000000000' });

      expect(mockFetch).toHaveBeenCalledWith(
        `${V1_URL}/moderation/blocks/content?cursor=1710000000000`,
        { headers: { Authorization: `Bearer ${MOCK_TOKEN}` } },
      );
    });

    it('throws HttpError on non-ok response', async () => {
      mockFetch.mockResolvedValue({ ok: false, status: 500 });

      const service = createService();

      await expect(service.fetchBlockedContent()).rejects.toThrow(
        `${SocialServiceErrorMessage.FETCH_BLOCKED_CONTENT_FAILED}: 500`,
      );
    });

    it('throws when response schema is invalid', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            items: [{ ...mockBlockedContentResponse.items[0], type: 'post' }],
            cursor: null,
          }),
      });

      const service = createService();

      await expect(service.fetchBlockedContent()).rejects.toThrow(
        SocialServiceErrorMessage.FETCH_BLOCKED_CONTENT_INVALID_RESPONSE,
      );
    });

    it('is callable via messenger action', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockBlockedContentResponse),
      });

      const messenger = createMessenger();
      // eslint-disable-next-line no-new
      new SocialService({ messenger, baseUrl: BASE_URL });

      const result = await messenger.call('SocialService:fetchBlockedContent');

      expect(result).toStrictEqual(mockBlockedContentResponse);
    });
  });

  describe('fetchModerationStatus', () => {
    const mockBannedStatus = {
      banned: true,
      bannedAt: 1700000000,
      reason: 'Spam or scams',
    };

    it('fetches the current user’s status from /moderation/status', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockBannedStatus),
      });

      const service = createService();
      const result = await service.fetchModerationStatus();

      expect(result).toStrictEqual(mockBannedStatus);
      expect(mockFetch).toHaveBeenCalledWith(`${V1_URL}/moderation/status`, {
        headers: { Authorization: `Bearer ${MOCK_TOKEN}` },
      });
    });

    it('accepts a status without a ban', async () => {
      const notBanned = { banned: false, bannedAt: null, reason: null };
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(notBanned),
      });

      const service = createService();

      expect(await service.fetchModerationStatus()).toStrictEqual(notBanned);
    });

    it('throws HttpError on non-ok response', async () => {
      mockFetch.mockResolvedValue({ ok: false, status: 401 });

      const service = createService();

      await expect(service.fetchModerationStatus()).rejects.toThrow(
        `${SocialServiceErrorMessage.FETCH_MODERATION_STATUS_FAILED}: 401`,
      );
    });

    it('throws when response schema is invalid', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ ...mockBannedStatus, banned: 'yes' }),
      });

      const service = createService();

      await expect(service.fetchModerationStatus()).rejects.toThrow(
        SocialServiceErrorMessage.FETCH_MODERATION_STATUS_INVALID_RESPONSE,
      );
    });

    it('is callable via messenger action', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockBannedStatus),
      });

      const messenger = createMessenger();
      // eslint-disable-next-line no-new
      new SocialService({ messenger, baseUrl: BASE_URL });

      const result = await messenger.call(
        'SocialService:fetchModerationStatus',
      );

      expect(result).toStrictEqual(mockBannedStatus);
    });
  });

  describe('fetchQuoteTokens', () => {
    const mockQuoteTokens = {
      natives: [
        'eip155:8453/erc20:0x4200000000000000000000000000000000000006',
        'eip155:8453/slip44:60',
      ],
      stablecoins: [
        'eip155:8453/erc20:0x833589fcd6ed6b6e08f4c7c32d4f71b54bda02913',
      ],
    };

    it('fetches quote tokens from /tokens/quote-tokens', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockQuoteTokens),
      });

      const service = createService();
      const result = await service.fetchQuoteTokens();

      expect(result).toStrictEqual(mockQuoteTokens);
      expect(mockFetch).toHaveBeenCalledWith(`${V1_URL}/tokens/quote-tokens`, {
        headers: { Authorization: `Bearer ${MOCK_TOKEN}` },
      });
    });

    it('throws HttpError on non-ok response', async () => {
      mockFetch.mockResolvedValue({ ok: false, status: 500 });

      const service = createService();

      await expect(service.fetchQuoteTokens()).rejects.toThrow(
        `${SocialServiceErrorMessage.FETCH_QUOTE_TOKENS_FAILED}: 500`,
      );
    });

    it('throws when response schema is invalid', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ ...mockQuoteTokens, natives: [1] }),
      });

      const service = createService();

      await expect(service.fetchQuoteTokens()).rejects.toThrow(
        SocialServiceErrorMessage.FETCH_QUOTE_TOKENS_INVALID_RESPONSE,
      );
    });

    it('is callable via messenger action', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockQuoteTokens),
      });

      const messenger = createMessenger();
      // eslint-disable-next-line no-new
      new SocialService({ messenger, baseUrl: BASE_URL });

      const result = await messenger.call('SocialService:fetchQuoteTokens');

      expect(result).toStrictEqual(mockQuoteTokens);
    });
  });

  describe('fetchSupportedNetworks', () => {
    const mockSupportedNetworks = {
      fullSupport: [
        'eip155:8453',
        'eip155:1',
        'eip155:56',
        'eip155:4663',
        'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
        'eip155:999',
      ],
      partialSupport: [],
    };

    it('fetches supported networks from /supportedNetworks', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockSupportedNetworks),
      });

      const service = createService();
      const result = await service.fetchSupportedNetworks();

      expect(result).toStrictEqual(mockSupportedNetworks);
      expect(mockFetch).toHaveBeenCalledWith(`${V1_URL}/supportedNetworks`, {
        headers: { Authorization: `Bearer ${MOCK_TOKEN}` },
      });
    });

    it('throws HttpError on non-ok response', async () => {
      mockFetch.mockResolvedValue({ ok: false, status: 401 });

      const service = createService();

      await expect(service.fetchSupportedNetworks()).rejects.toThrow(
        `${SocialServiceErrorMessage.FETCH_SUPPORTED_NETWORKS_FAILED}: 401`,
      );
    });

    it('throws when response schema is invalid', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({ ...mockSupportedNetworks, fullSupport: [1] }),
      });

      const service = createService();

      await expect(service.fetchSupportedNetworks()).rejects.toThrow(
        SocialServiceErrorMessage.FETCH_SUPPORTED_NETWORKS_INVALID_RESPONSE,
      );
    });

    it('throws when a network is not a CAIP-2 chain id', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            ...mockSupportedNetworks,
            partialSupport: ['not-a-chain-id'],
          }),
      });

      const service = createService();

      await expect(service.fetchSupportedNetworks()).rejects.toThrow(
        SocialServiceErrorMessage.FETCH_SUPPORTED_NETWORKS_INVALID_RESPONSE,
      );
    });

    it('is callable via messenger action', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockSupportedNetworks),
      });

      const messenger = createMessenger();
      // eslint-disable-next-line no-new
      new SocialService({ messenger, baseUrl: BASE_URL });

      const result = await messenger.call(
        'SocialService:fetchSupportedNetworks',
      );

      expect(result).toStrictEqual(mockSupportedNetworks);
    });
  });

  describe('translateComment', () => {
    const mockTranslation = {
      sourceLanguage: 'ko',
      translations: { en: 'This content is in Korean.' },
    };

    it('sends POST with targetLanguage to /swap-comment/:id/translate', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockTranslation),
      });

      const service = createService();
      const result = await service.translateComment({
        commentId: 'comment-1',
        targetLanguage: 'en',
      });

      expect(result).toStrictEqual(mockTranslation);
      expect(mockFetch).toHaveBeenCalledWith(
        `${V1_URL}/swap-comment/comment-1/translate`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${MOCK_TOKEN}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ targetLanguage: 'en' }),
        },
      );
    });

    it('throws HttpError when the translation endpoint does not exist', async () => {
      mockFetch.mockResolvedValue({ ok: false, status: 404 });

      const service = createService();

      await expect(
        service.translateComment({
          commentId: 'comment-1',
          targetLanguage: 'en',
        }),
      ).rejects.toThrow(
        `${SocialServiceErrorMessage.TRANSLATE_COMMENT_FAILED}: 404`,
      );
    });

    it('throws when the translation response schema is invalid', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ translations: [] }),
      });

      const service = createService();

      await expect(
        service.translateComment({
          commentId: 'comment-1',
          targetLanguage: 'en',
        }),
      ).rejects.toThrow(
        SocialServiceErrorMessage.TRANSLATE_COMMENT_INVALID_RESPONSE,
      );
    });
  });

  describe('GIF proxy', () => {
    const gifPage = {
      result: true,
      data: {
        data: [
          {
            id: 'gif-1',
            slug: 'cat-wave',
            title: 'Cat wave',
            file: {
              sm: {
                gif: {
                  url: 'https://static.klipy.com/cat-sm.gif',
                  width: 220,
                  height: 124,
                },
              },
              md: { gif: { url: 'https://static.klipy.com/cat-md.gif' } },
            },
            blur_preview: 'data:image/jpeg;base64,abc',
          },
        ],
        current_page: 1,
        per_page: 16,
        has_next: true,
        extra_page_field: 'kept',
      },
      extra_root: 'kept',
    };

    const providerParams = {
      page: 1,
      per_page: 16,
      locale: 'us',
      content_filter: 'medium',
      format_filter: 'gif',
      customer_id: 'mm',
      unused: undefined,
    };

    function mockGifPage(): void {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(gifPage),
      });
    }

    it('fetches trending GIFs and returns the provider body unchanged', async () => {
      mockGifPage();

      const service = createService();
      const result = await service.fetchTrendingGifs(providerParams);

      expect(result).toStrictEqual(gifPage);
      const calledUrl = mockFetch.mock.calls[0][0] as string;
      const url = new URL(calledUrl);
      expect(url.origin + url.pathname).toBe(`${V1_URL}/gifs/trending`);
      expect(url.searchParams.get('page')).toBe('1');
      expect(url.searchParams.get('per_page')).toBe('16');
      expect(url.searchParams.get('locale')).toBe('us');
      expect(url.searchParams.get('content_filter')).toBe('medium');
      expect(url.searchParams.get('format_filter')).toBe('gif');
      expect(url.searchParams.get('customer_id')).toBe('mm');
      expect(url.searchParams.has('unused')).toBe(false);
      expect(url.searchParams.has('q')).toBe(false);
      expect(calledUrl).not.toContain('api_key');
      expect(mockFetch).toHaveBeenCalledWith(calledUrl, {
        headers: { Authorization: `Bearer ${MOCK_TOKEN}` },
      });
    });

    it('searches GIFs and forwards q with the other params', async () => {
      mockGifPage();

      const service = createService();
      await service.searchGifs({ ...providerParams, q: 'cat wave' });

      const calledUrl = new URL(mockFetch.mock.calls[0][0] as string);
      expect(calledUrl.origin + calledUrl.pathname).toBe(
        `${V1_URL}/gifs/search`,
      );
      expect(calledUrl.searchParams.get('q')).toBe('cat wave');
      expect(calledUrl.searchParams.get('per_page')).toBe('16');
    });

    it('omits the query string when no params are passed', async () => {
      mockGifPage();

      const service = createService();
      await service.fetchTrendingGifs();

      expect(mockFetch).toHaveBeenCalledWith(`${V1_URL}/gifs/trending`, {
        headers: { Authorization: `Bearer ${MOCK_TOKEN}` },
      });
    });

    it('reuses the cached page for the same path and params', async () => {
      mockGifPage();

      const service = createService();
      await service.fetchTrendingGifs(providerParams);
      await service.fetchTrendingGifs(providerParams);

      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it('fetches again when the params change', async () => {
      mockGifPage();

      const service = createService();
      await service.searchGifs({ q: 'cat' });
      await service.searchGifs({ q: 'dog' });

      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    it('throws HttpError on a non-ok trending response', async () => {
      mockFetch.mockResolvedValue({ ok: false, status: 429 });

      const service = createService();

      await expect(service.fetchTrendingGifs({ page: 1 })).rejects.toThrow(
        `${SocialServiceErrorMessage.FETCH_TRENDING_GIFS_FAILED}: 429`,
      );
    });

    it('throws HttpError on a non-ok search response', async () => {
      mockFetch.mockResolvedValue({ ok: false, status: 502 });

      const service = createService();

      await expect(service.searchGifs({ q: 'cat' })).rejects.toThrow(
        `${SocialServiceErrorMessage.FETCH_SEARCH_GIFS_FAILED}: 502`,
      );
    });

    it('throws when the trending page is missing data', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ result: true }),
      });

      const service = createService();

      await expect(service.fetchTrendingGifs()).rejects.toThrow(
        SocialServiceErrorMessage.FETCH_TRENDING_GIFS_INVALID_RESPONSE,
      );
    });

    it('throws when the search page result is not a boolean', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ result: 'yes', data: {} }),
      });

      const service = createService();

      await expect(service.searchGifs({ q: 'cat' })).rejects.toThrow(
        SocialServiceErrorMessage.FETCH_SEARCH_GIFS_INVALID_RESPONSE,
      );
    });

    it('is callable via messenger actions', async () => {
      mockGifPage();

      const messenger = createMessenger();
      // eslint-disable-next-line no-new
      new SocialService({ messenger, baseUrl: BASE_URL });

      await messenger.call('SocialService:fetchTrendingGifs', { page: 1 });
      await messenger.call('SocialService:searchGifs', { q: 'cat', page: 1 });

      expect(mockFetch.mock.calls[0][0]).toContain('/gifs/trending');
      expect(mockFetch.mock.calls[1][0]).toContain('/gifs/search');
    });
  });
});
