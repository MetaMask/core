import { is } from '@metamask/superstruct';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock, Mocked } from 'vitest';

import { TERMINAL_API_CONFIG } from '../../../src/constants/perpsConfig.js';
import { groupMarketsByMarketKey } from '../../../src/index.js';
import { MarketDataService } from '../../../src/services/MarketDataService.js';
import {
  GlobalSnapshotMarketStruct,
  TerminalMarketService,
} from '../../../src/services/TerminalMarketService.js';
import type { PerpsPlatformDependencies } from '../../../src/types/index.js';
import { getPerpsWatchlistReferences } from '../../../src/utils/marketUtils.js';
import { createMockHyperLiquidProvider } from '../../helpers/providerMocks.js';
import { createMockInfrastructure } from '../../helpers/serviceMocks.js';

const SNAPSHOT_NOW = 1_700_000_030_000;
const HUGE_FINITE_DECIMAL = `1${'0'.repeat(308)}`;

/**
 * Build an abort rejection shaped like the runtime's `AbortError`.
 *
 * @returns An error named AbortError with the standard abort message.
 */
const makeAbortError = (): Error => {
  const error = new Error('The operation was aborted.');
  error.name = 'AbortError';
  return error;
};

const createSnapshotMarket = (
  overrides: Record<string, unknown> = {},
): Record<string, unknown> => ({
  id: 'btc-hyperliquid-mainnet',
  symbol: 'BTC',
  network: 'mainnet',
  provider: 'hyperliquid',
  dex: 'main',
  name: 'Bitcoin',
  description: 'Original cryptocurrency',
  iconUrl: 'https://example.com/btc.png',
  szDecimals: 5,
  maxLeverage: 50,
  markPrice: '50000',
  price: '50000',
  midPrice: '50001',
  oraclePrice: '49999',
  change24h: '125',
  changePercent24h: 0.25,
  change5m: '10',
  changePercent5m: 1.5,
  change1h: '-4',
  changePercent1h: -0.5,
  funding: '0.0001',
  volume24h: '1000000',
  openInterest: '1000000',
  category: 'crypto',
  keywords: ['bitcoin'],
  tags: ['top-10'],
  listedAt: 1_600_000_000_000,
  trend: [
    [SNAPSHOT_NOW - 3_600_000, '49000'],
    [SNAPSHOT_NOW - 1_000, '50000'],
  ],
  ...overrides,
});

const createGlobalSnapshot = (
  overrides: Record<string, unknown> = {},
): Record<string, unknown> => ({
  schemaVersion: 4,
  provider: 'hyperliquid',
  network: 'mainnet',
  enabledDexes: ['main'],
  fingerprint:
    'sha256:21c2aec213ce0cf6c0d8624570abfe1a07dd68f7ee2f4e07e9fe2785d3d0212c',
  generatedAt: SNAPSHOT_NOW - 1_000,
  receivedAt: SNAPSHOT_NOW - 2_000,
  maxAgeMs: 60_000,
  complete: true,
  perDexErrors: [],
  markets: [createSnapshotMarket()],
  ...overrides,
});

const okJsonResponse = (body: unknown): Response =>
  ({
    ok: true,
    status: 200,
    statusText: 'OK',
    json: () => Promise.resolve(body),
    text: () => Promise.resolve(JSON.stringify(body)),
  }) as Response;

describe('TerminalMarketService', () => {
  let mockDeps: Mocked<PerpsPlatformDependencies>;
  let service: TerminalMarketService;

  const mockApiResponse = [
    {
      symbol: 'BTC',
      name: 'Bitcoin',
      description: 'The original cryptocurrency and largest by market cap.',
      szDecimals: 5,
      maxLeverage: 50,
      marginTableId: 0,
      keywords: ['crypto', 'layer-1'],
      tags: ['top-10'],
      categories: ['crypto'],
      marketType: 'crypto',
    },
    {
      symbol: 'ETH',
      name: 'Ethereum',
      szDecimals: 4,
      maxLeverage: 25,
      marginTableId: 1,
      keywords: ['defi', 'layer-1'],
    },
    {
      symbol: 'xyz:TSLA',
      name: 'Tesla',
      szDecimals: 2,
      maxLeverage: 5,
      marginTableId: 2,
      onlyIsolated: true,
      marketType: 'stock',
      tags: ['us-equities'],
      categories: ['stock'],
    },
  ];

  beforeEach(() => {
    mockDeps = createMockInfrastructure();
    service = new TerminalMarketService(mockDeps);
    vi.clearAllMocks();
  });

  describe('fetchMarkets', () => {
    it('fetches and maps markets successfully', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        status: 200,
        statusText: 'OK',
        json: () => Promise.resolve(mockApiResponse),
      } as Response);

      const { markets, metadata } = await service.fetchMarkets();

      expect(globalThis.fetch).toHaveBeenCalledWith(
        'https://terminal.test-api.cx.metamask.io/v1/perpetuals',
        expect.objectContaining({
          method: 'GET',
          signal: expect.any(AbortSignal),
        }),
      );

      expect(markets).toHaveLength(3);
      expect(markets[0]).toStrictEqual({
        name: 'BTC',
        szDecimals: 5,
        maxLeverage: 50,
        marginTableId: 0,
      });
      expect(markets[2]).toStrictEqual({
        name: 'xyz:TSLA',
        szDecimals: 2,
        maxLeverage: 5,
        marginTableId: 2,
        onlyIsolated: true,
      });

      expect(metadata.size).toBe(3);
      expect(metadata.get('BTC')).toStrictEqual({
        name: 'Bitcoin',
        description: 'The original cryptocurrency and largest by market cap.',
        keywords: ['crypto', 'layer-1'],
        tags: ['top-10'],
        categories: ['crypto'],
        marketType: 'crypto',
      });
      expect(metadata.get('ETH')).toStrictEqual({
        name: 'Ethereum',
        keywords: ['defi', 'layer-1'],
      });
      expect(metadata.get('xyz:TSLA')).toStrictEqual({
        name: 'Tesla',
        marketType: 'stock',
        tags: ['us-equities'],
        categories: ['stock'],
      });
    });

    it('uses the full marketDataUrl without path concatenation', async () => {
      mockDeps.terminalApi = {
        marketDataUrl: 'https://terminal.api.cx.metamask.io/v1/perpetuals',
      };

      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        status: 200,
        statusText: 'OK',
        json: () => Promise.resolve([]),
      } as Response);

      await service.fetchMarkets();

      expect(globalThis.fetch).toHaveBeenCalledWith(
        'https://terminal.api.cx.metamask.io/v1/perpetuals',
        expect.any(Object),
      );
    });

    it('throws on non-2xx response', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: false,
        status: 500,
        statusText: 'Internal Server Error',
        json: () => Promise.resolve({}),
      } as Response);

      await expect(service.fetchMarkets()).rejects.toThrow(
        'Terminal API returned 500: Internal Server Error',
      );
    });

    it('throws on non-array response body', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        status: 200,
        statusText: 'OK',
        json: () => Promise.resolve({ data: [] }),
      } as Response);

      await expect(service.fetchMarkets()).rejects.toThrow(
        'Terminal API returned non-array body: object',
      );
    });

    it('throws on network error', async () => {
      vi.spyOn(globalThis, 'fetch').mockRejectedValue(
        new Error('Network request failed'),
      );

      await expect(service.fetchMarkets()).rejects.toThrow(
        'Network request failed',
      );
    });

    it('aborts fetch when timeout elapses', async () => {
      vi.useFakeTimers();

      vi.spyOn(globalThis, 'fetch').mockImplementation(
        (_url, init) =>
          new Promise((_resolve, reject) => {
            (init?.signal as AbortSignal)?.addEventListener('abort', () => {
              const { reason } = init?.signal as AbortSignal;
              reject(
                reason instanceof Error ? reason : new Error(String(reason)),
              );
            });
          }),
      );

      const promise = service.fetchMarkets();

      vi.advanceTimersByTime(TERMINAL_API_CONFIG.FetchTimeoutMs);

      await expect(promise).rejects.toThrow('Terminal API fetch timed out');

      vi.useRealTimers();
    });

    it('returns empty arrays for empty API response', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        status: 200,
        statusText: 'OK',
        json: () => Promise.resolve([]),
      } as Response);

      const { markets, metadata } = await service.fetchMarkets();

      expect(markets).toHaveLength(0);
      expect(metadata.size).toBe(0);
    });

    it('filters out items with missing or empty symbol', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        status: 200,
        statusText: 'OK',
        json: () =>
          Promise.resolve([
            { symbol: '', name: 'Empty' },
            { symbol: 'VALID', name: 'Valid' },
          ]),
      } as Response);

      const { markets, metadata } = await service.fetchMarkets();

      expect(markets).toHaveLength(1);
      expect(markets[0]?.name).toBe('VALID');
      expect(metadata.size).toBe(1);
      expect(metadata.has('VALID')).toBe(true);
    });

    it('filters out items that fail schema validation and logs errors', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        status: 200,
        statusText: 'OK',
        json: () =>
          Promise.resolve([
            { symbol: 123 },
            { name: 'NoSymbol' },
            'not-an-object',
            { symbol: 'VALID', name: 'Valid' },
          ]),
      } as Response);

      const { markets, metadata } = await service.fetchMarkets();

      expect(markets).toHaveLength(1);
      expect(markets[0]?.name).toBe('VALID');
      expect(metadata.size).toBe(1);
      expect(mockDeps.logger.error).toHaveBeenCalledTimes(3);
      expect(mockDeps.logger.error).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'Terminal API item failed schema validation',
        }),
        expect.objectContaining({
          tags: { feature: 'perps', source: 'terminal-api' },
          context: expect.objectContaining({
            name: 'TerminalMarketService.validateItems',
          }),
        }),
      );
    });

    it('accepts items with extra properties returned by the backend', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        status: 200,
        statusText: 'OK',
        json: () =>
          Promise.resolve([
            {
              symbol: 'BTC',
              name: 'Bitcoin',
              szDecimals: 5,
              maxLeverage: 50,
              marginTableId: 0,
              // Extra properties not in the schema
              price: 67000.5,
              iconUrl: 'https://example.com/btc.png',
              trend: 'bullish',
              volume24h: 1234567890,
              sparklineData: [65000, 66000, 67000],
            },
          ]),
      } as Response);

      const { markets, metadata } = await service.fetchMarkets();

      expect(markets).toHaveLength(1);
      expect(markets[0]).toStrictEqual({
        name: 'BTC',
        szDecimals: 5,
        maxLeverage: 50,
        marginTableId: 0,
      });
      expect(metadata.get('BTC')?.name).toBe('Bitcoin');
      expect(mockDeps.logger.error).not.toHaveBeenCalled();
    });

    it('accepts only known MarketCategory values as marketType', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        status: 200,
        statusText: 'OK',
        json: () =>
          Promise.resolve([
            { symbol: 'BTC', name: 'Bitcoin', marketType: 'crypto' },
            { symbol: 'TSLA', name: 'Tesla', marketType: 'stock' },
            { symbol: 'MEME', name: 'MemeCoin', marketType: 'meme' },
            { symbol: 'FOO', name: 'Foo', marketType: '' },
          ]),
      } as Response);

      const { metadata } = await service.fetchMarkets();

      expect(metadata.get('BTC')?.marketType).toBe('crypto');
      expect(metadata.get('TSLA')?.marketType).toBe('stock');
      expect(metadata.get('MEME')?.marketType).toBeUndefined();
      expect(metadata.get('FOO')?.marketType).toBeUndefined();
    });

    it('uses defaults for missing numeric fields', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        status: 200,
        statusText: 'OK',
        json: () => Promise.resolve([{ symbol: 'FOO' }]),
      } as Response);

      const { markets } = await service.fetchMarkets();

      expect(markets[0]).toStrictEqual({
        name: 'FOO',
        szDecimals: 0,
        maxLeverage: 1,
        marginTableId: 0,
      });
    });

    it('omits name from metadata when Terminal does not supply one', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        status: 200,
        statusText: 'OK',
        json: () => Promise.resolve([{ symbol: 'UNKNOWN' }]),
      } as Response);

      const { metadata } = await service.fetchMarkets();

      expect(metadata.get('UNKNOWN')?.name).toBeUndefined();
    });

    it('captures description when Terminal supplies one', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        status: 200,
        statusText: 'OK',
        json: () =>
          Promise.resolve([
            {
              symbol: 'ETH',
              name: 'Ethereum',
              description: 'The leading smart contract platform.',
            },
          ]),
      } as Response);

      const { metadata } = await service.fetchMarkets();

      expect(metadata.get('ETH')?.description).toBe(
        'The leading smart contract platform.',
      );
    });

    it('omits description when Terminal supplies null or empty', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        status: 200,
        statusText: 'OK',
        json: () =>
          Promise.resolve([
            { symbol: 'ORBS', name: 'Orbs', description: null },
            { symbol: 'FOO', name: 'Foo', description: '' },
            { symbol: 'BAR', name: 'Bar' },
          ]),
      } as Response);

      const { metadata } = await service.fetchMarkets();

      expect(metadata.get('ORBS')?.description).toBeUndefined();
      expect(metadata.get('FOO')?.description).toBeUndefined();
      expect(metadata.get('BAR')?.description).toBeUndefined();
    });

    describe('listedAt handling', () => {
      it('passes through a numeric listedAt as-is', async () => {
        const epochMs = 1_700_000_000_000;
        vi.spyOn(globalThis, 'fetch').mockResolvedValue({
          ok: true,
          status: 200,
          statusText: 'OK',
          json: () =>
            Promise.resolve([
              { symbol: 'BTC', name: 'Bitcoin', listedAt: epochMs },
            ]),
        } as Response);

        const { metadata } = await service.fetchMarkets();

        expect(metadata.get('BTC')?.listedAt).toBe(epochMs);
      });

      it('parses an ISO string listedAt to epoch ms', async () => {
        const isoString = '2023-11-14T22:13:20.000Z';
        const expectedMs = Date.parse(isoString);
        vi.spyOn(globalThis, 'fetch').mockResolvedValue({
          ok: true,
          status: 200,
          statusText: 'OK',
          json: () =>
            Promise.resolve([
              { symbol: 'ETH', name: 'Ethereum', listedAt: isoString },
            ]),
        } as Response);

        const { metadata } = await service.fetchMarkets();

        expect(metadata.get('ETH')?.listedAt).toBe(expectedMs);
      });

      it('omits listedAt when the string is not a valid date', async () => {
        vi.spyOn(globalThis, 'fetch').mockResolvedValue({
          ok: true,
          status: 200,
          statusText: 'OK',
          json: () =>
            Promise.resolve([
              { symbol: 'DOGE', name: 'Dogecoin', listedAt: 'not-a-date' },
            ]),
        } as Response);

        const { metadata } = await service.fetchMarkets();

        expect(metadata.get('DOGE')?.listedAt).toBeUndefined();
      });

      it('omits listedAt when the value is null', async () => {
        vi.spyOn(globalThis, 'fetch').mockResolvedValue({
          ok: true,
          status: 200,
          statusText: 'OK',
          json: () => Promise.resolve([{ symbol: 'SOL', listedAt: null }]),
        } as Response);

        const { metadata } = await service.fetchMarkets();

        expect(metadata.get('SOL')?.listedAt).toBeUndefined();
      });

      it('omits listedAt when the field is absent', async () => {
        vi.spyOn(globalThis, 'fetch').mockResolvedValue({
          ok: true,
          status: 200,
          statusText: 'OK',
          json: () => Promise.resolve([{ symbol: 'AVAX' }]),
        } as Response);

        const { metadata } = await service.fetchMarkets();

        expect(metadata.get('AVAX')?.listedAt).toBeUndefined();
      });
    });
  });

  describe('fetchGlobalSnapshot', () => {
    beforeEach(() => {
      vi.spyOn(Date, 'now').mockReturnValue(SNAPSHOT_NOW);
      mockDeps.terminalApi = {
        ...mockDeps.terminalApi,
        globalSnapshotUrl:
          'https://terminal.test-api.cx.metamask.io/v4/perpetuals',
      };
    });

    it('validates and maps a fresh v4 snapshot', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        okJsonResponse(createGlobalSnapshot()),
      );

      const result = await service.fetchGlobalSnapshot({
        provider: 'hyperliquid',
        network: 'mainnet',
        enabledDexes: ['main'],
      });

      expect(result).toStrictEqual({
        markets: [
          {
            id: 'btc-hyperliquid-mainnet',
            providerId: 'hyperliquid',
            symbol: 'BTC',
            name: 'Bitcoin',
            description: 'Original cryptocurrency',
            maxLeverage: '50x',
            price: '$50000.00',
            change24h: '+$125.00',
            change24hPercent: '0.25%',
            change5m: '+$10.00',
            changePercent5m: '1.50%',
            change1h: '-$4.00',
            changePercent1h: '-0.50%',
            volume: '$1000000',
            openInterest: '$1000000',
            fundingRate: 0.0001,
            marketSource: undefined,
            marketType: 'crypto',
            isHip3: false,
            isNewMarket: false,
            keywords: ['bitcoin'],
            tags: ['top-10'],
            categories: ['crypto'],
            listedAt: 1_600_000_000_000,
            iconUrl: 'https://example.com/btc.png',
            trend: [
              [SNAPSHOT_NOW - 3_600_000, '49000'],
              [SNAPSHOT_NOW - 1_000, '50000'],
            ],
            dataSource: 'terminal-global-snapshot-mark',
            sourceExpiresAt: SNAPSHOT_NOW + 28_000,
            numericValues: {
              price: 50000,
              change24hPercent: 0.25,
              volume: 1000000,
              openInterest: 1000000,
            },
          },
        ],
        marketInfos: [
          {
            name: 'BTC',
            szDecimals: 5,
            maxLeverage: 50,
            marginTableId: 0,
          },
        ],
        expiresAt: SNAPSHOT_NOW + 28_000,
      });
      expect(globalThis.fetch).toHaveBeenCalledWith(
        'https://terminal.test-api.cx.metamask.io/v4/perpetuals?provider=hyperliquid&network=mainnet&dexes=main',
        expect.objectContaining({ method: 'GET' }),
      );
    });

    it('sorts requested DEXes as the backend canonicalizes them', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: false,
        status: 503,
        statusText: 'Service Unavailable',
      } as Response);

      await expect(
        service.fetchGlobalSnapshot({
          provider: 'hyperliquid',
          network: 'mainnet',
          enabledDexes: ['flx', 'main'],
        }),
      ).rejects.toThrow('Terminal global snapshot returned 503');

      expect(globalThis.fetch).toHaveBeenCalledWith(
        'https://terminal.test-api.cx.metamask.io/v4/perpetuals?provider=hyperliquid&network=mainnet&dexes=flx%2Cmain',
        expect.objectContaining({ method: 'GET' }),
      );
    });

    it('accepts a DEX set without main', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        okJsonResponse(
          createGlobalSnapshot({
            network: 'testnet',
            enabledDexes: ['ignp'],
            fingerprint:
              'sha256:1fea1ee60ef653237f7484bbeabf2e03fba90ad7f4acb7e62c34d804d25a4e5b',
            markets: [
              createSnapshotMarket({
                id: 'ignp:aapl-hyperliquid-testnet',
                symbol: 'ignp:AAPL',
                network: 'testnet',
                dex: 'ignp',
              }),
            ],
          }),
        ),
      );

      const result = await service.fetchGlobalSnapshot({
        provider: 'hyperliquid',
        network: 'testnet',
        enabledDexes: ['ignp'],
      });

      expect(globalThis.fetch).toHaveBeenCalledWith(
        expect.stringContaining('network=testnet&dexes=ignp'),
        expect.anything(),
      );
      expect(result.markets.map((market) => market.symbol)).toStrictEqual([
        'ignp:AAPL',
      ]);
    });

    it.each([[['ignp', 'main']], [['main', 'ignp']]])(
      'accepts the %j DEX set in the backend order',
      async (enabledDexes) => {
        vi.spyOn(globalThis, 'fetch').mockResolvedValue(
          okJsonResponse(
            createGlobalSnapshot({
              network: 'testnet',
              enabledDexes: ['ignp', 'main'],
              fingerprint:
                'sha256:3ef43ef0f131b9371dd7573a789a59d693e75a2e7e8a249709727ba8d3672b2f',
              markets: [
                createSnapshotMarket({
                  id: 'ignp:aapl-hyperliquid-testnet',
                  symbol: 'ignp:AAPL',
                  network: 'testnet',
                  dex: 'ignp',
                }),
                createSnapshotMarket({
                  id: 'btc-hyperliquid-testnet',
                  network: 'testnet',
                }),
              ],
            }),
          ),
        );

        const result = await service.fetchGlobalSnapshot({
          provider: 'hyperliquid',
          network: 'testnet',
          enabledDexes,
        });

        expect(globalThis.fetch).toHaveBeenCalledWith(
          expect.stringContaining('dexes=ignp%2Cmain'),
          expect.anything(),
        );
        expect(result.markets.map((market) => market.symbol)).toStrictEqual([
          'ignp:AAPL',
          'BTC',
        ]);
      },
    );

    it('maps a snapshot with unknown envelope and market fields', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        okJsonResponse(
          createGlobalSnapshot({
            futureEnvelope: true,
            markets: [createSnapshotMarket({ futureMarket: true })],
          }),
        ),
      );

      const result = await service.fetchGlobalSnapshot({
        provider: 'hyperliquid',
        network: 'mainnet',
        enabledDexes: ['main'],
      });

      expect(result.markets[0]).toMatchObject({
        id: 'btc-hyperliquid-mainnet',
        symbol: 'BTC',
        change5m: '+$10.00',
        changePercent5m: '1.50%',
      });
      expect(result.markets[0]).not.toHaveProperty('futureMarket');
      expect(result).not.toHaveProperty('futureEnvelope');
    });

    it('maps isolated-only margin metadata into market info', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        okJsonResponse(
          createGlobalSnapshot({
            markets: [
              createSnapshotMarket({ onlyIsolated: null, marginMode: null }),
              createSnapshotMarket({
                id: 'hype-hyperliquid-mainnet',
                symbol: 'HYPE',
                onlyIsolated: true,
                marginMode: 'strictIsolated',
              }),
              createSnapshotMarket({
                id: 'purr-hyperliquid-mainnet',
                symbol: 'PURR',
                onlyIsolated: false,
                marginMode: 'noCross',
              }),
            ],
          }),
        ),
      );

      const result = await service.fetchGlobalSnapshot({
        provider: 'hyperliquid',
        network: 'mainnet',
        enabledDexes: ['main'],
      });

      expect(result.marketInfos).toStrictEqual([
        { name: 'BTC', szDecimals: 5, maxLeverage: 50, marginTableId: 0 },
        {
          name: 'HYPE',
          szDecimals: 5,
          maxLeverage: 50,
          marginTableId: 0,
          onlyIsolated: true,
          marginMode: 'strictIsolated',
        },
        {
          name: 'PURR',
          szDecimals: 5,
          maxLeverage: 50,
          marginTableId: 0,
          marginMode: 'noCross',
        },
      ]);
    });

    it('accepts the venue normal margin mode as no restriction', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        okJsonResponse(
          createGlobalSnapshot({
            markets: [
              createSnapshotMarket({
                onlyIsolated: false,
                marginMode: 'normal',
              }),
            ],
          }),
        ),
      );

      const result = await service.fetchGlobalSnapshot({
        provider: 'hyperliquid',
        network: 'mainnet',
        enabledDexes: ['main'],
      });

      expect(result.marketInfos).toStrictEqual([
        { name: 'BTC', szDecimals: 5, maxLeverage: 50, marginTableId: 0 },
      ]);
    });

    it('rejects an unknown margin mode', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        okJsonResponse(
          createGlobalSnapshot({
            markets: [createSnapshotMarket({ marginMode: 'crossOnly' })],
          }),
        ),
      );

      await expect(
        service.fetchGlobalSnapshot({
          provider: 'hyperliquid',
          network: 'mainnet',
          enabledDexes: ['main'],
        }),
      ).rejects.toThrow('failed schema validation');
    });

    it('maps a null rolling pair as unavailable', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        okJsonResponse(
          createGlobalSnapshot({
            markets: [
              createSnapshotMarket({
                change1h: null,
                changePercent1h: null,
              }),
            ],
          }),
        ),
      );

      const result = await service.fetchGlobalSnapshot({
        provider: 'hyperliquid',
        network: 'mainnet',
        enabledDexes: ['main'],
      });

      expect(result.markets[0]).toMatchObject({
        change5m: '+$10.00',
        changePercent5m: '1.50%',
        change1h: '--',
        changePercent1h: '--%',
      });
    });

    it('maps a null 5m rolling pair as unavailable', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        okJsonResponse(
          createGlobalSnapshot({
            markets: [
              createSnapshotMarket({
                change5m: null,
                changePercent5m: null,
              }),
            ],
          }),
        ),
      );

      const result = await service.fetchGlobalSnapshot({
        provider: 'hyperliquid',
        network: 'mainnet',
        enabledDexes: ['main'],
      });

      expect(result.markets[0]).toMatchObject({
        change5m: '--',
        changePercent5m: '--%',
        change1h: '-$4.00',
        changePercent1h: '-0.50%',
      });
    });

    it.each([
      [
        'incoherent mark-based percent',
        createGlobalSnapshot({
          markets: [createSnapshotMarket({ changePercent24h: 9 })],
        }),
      ],
      [
        'incoherent deprecated price alias',
        createGlobalSnapshot({
          markets: [createSnapshotMarket({ price: '50001' })],
        }),
      ],
      [
        'overflowing mark/change subtraction',
        createGlobalSnapshot({
          markets: [
            createSnapshotMarket({
              markPrice: HUGE_FINITE_DECIMAL,
              change24h: `-${HUGE_FINITE_DECIMAL}`,
              changePercent24h: 0,
            }),
          ],
        }),
      ],
      [
        'unordered trend timestamps',
        createGlobalSnapshot({
          markets: [
            createSnapshotMarket({
              trend: [
                [SNAPSHOT_NOW - 1_000, '50000'],
                [SNAPSHOT_NOW - 2_000, '49999'],
              ],
            }),
          ],
        }),
      ],
      [
        'future trend timestamp',
        createGlobalSnapshot({
          markets: [
            createSnapshotMarket({
              trend: [[SNAPSHOT_NOW + 1, '50000']],
            }),
          ],
        }),
      ],
      [
        'seconds-based listedAt timestamp',
        createGlobalSnapshot({
          markets: [createSnapshotMarket({ listedAt: 1_700_000_000 })],
        }),
      ],
    ])('rejects %s', async (_name, snapshot) => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(okJsonResponse(snapshot));

      await expect(
        service.fetchGlobalSnapshot({
          provider: 'hyperliquid',
          network: 'mainnet',
          enabledDexes: ['main'],
        }),
      ).rejects.toThrow('Terminal global snapshot');
    });

    it.each([
      ['empty', []],
      ['single-point', [[SNAPSHOT_NOW - 1_000, '50000']]],
      [
        'irregular or stale',
        [
          [SNAPSHOT_NOW - 10_800_000, '49000'],
          [SNAPSHOT_NOW - 1_000, '50000'],
        ],
      ],
    ])('accepts %s optional trend data', async (_name, trend) => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        okJsonResponse(
          createGlobalSnapshot({
            markets: [createSnapshotMarket({ trend })],
          }),
        ),
      );

      const result = await service.fetchGlobalSnapshot({
        provider: 'hyperliquid',
        network: 'mainnet',
        enabledDexes: ['main'],
      });

      expect(result).toMatchObject({ markets: [{ trend }] });
    });

    it('rejects a response larger than the snapshot payload limit', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        status: 200,
        statusText: 'OK',
        text: () => Promise.resolve('x'.repeat(1_048_577)),
      } as Response);

      await expect(
        service.fetchGlobalSnapshot({
          provider: 'hyperliquid',
          network: 'mainnet',
          enabledDexes: ['main'],
        }),
      ).rejects.toThrow('payload exceeds');
    });

    it('rejects an oversized Content-Length before allocating response text', async () => {
      const text = vi.fn().mockRejectedValue(new Error('must not read'));
      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        status: 200,
        statusText: 'OK',
        headers: {
          get: vi.fn().mockReturnValue('1048577'),
        } as unknown as Headers,
        text,
      } as Response);

      await expect(
        service.fetchGlobalSnapshot({
          provider: 'hyperliquid',
          network: 'mainnet',
          enabledDexes: ['main'],
        }),
      ).rejects.toThrow('payload exceeds');
      expect(text).not.toHaveBeenCalled();
    });

    it('aborts when the response body stalls', async () => {
      vi.useFakeTimers();
      vi.spyOn(globalThis, 'fetch').mockImplementation((_url, init) => {
        const signal = init?.signal as AbortSignal;
        return Promise.resolve({
          ok: true,
          status: 200,
          statusText: 'OK',
          headers: { get: () => null } as unknown as Headers,
          text: () =>
            new Promise((_resolve, reject) => {
              signal.addEventListener('abort', () => {
                reject(
                  signal.reason instanceof Error
                    ? signal.reason
                    : new Error(String(signal.reason)),
                );
              });
            }),
        } as Response);
      });

      const pending = service.fetchGlobalSnapshot({
        provider: 'hyperliquid',
        network: 'mainnet',
        enabledDexes: ['main'],
      });
      await Promise.resolve();

      vi.advanceTimersByTime(TERMINAL_API_CONFIG.FetchTimeoutMs);

      await expect(pending).rejects.toThrow(
        'Terminal global snapshot timed out',
      );
      vi.useRealTimers();
    });

    it.each([
      ['version 1', { schemaVersion: 1 }],
      ['version 2', { schemaVersion: 2 }],
      ['version 3', { schemaVersion: 3 }],
      ['provider', { provider: 'other' }],
      ['network', { network: 'testnet' }],
      ['DEX set', { enabledDexes: ['main', 'xyz'] }],
      ['fingerprint', { fingerprint: 'sha256:wrong' }],
      ['empty markets', { markets: [] }],
      ['incomplete', { complete: false }],
      ['per-DEX error', { perDexErrors: [{ dex: 'main', error: 'TIMEOUT' }] }],
      ['future generatedAt', { generatedAt: SNAPSHOT_NOW + 5_001 }],
      ['future receivedAt', { receivedAt: SNAPSHOT_NOW + 5_001 }],
      [
        'stale source age',
        {
          generatedAt: SNAPSHOT_NOW - 31_000,
          receivedAt: SNAPSHOT_NOW - 31_000,
          maxAgeMs: 60_000,
        },
      ],
    ])('rejects a snapshot with invalid %s', async (_name, overrides) => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        okJsonResponse(createGlobalSnapshot(overrides)),
      );

      await expect(
        service.fetchGlobalSnapshot({
          provider: 'hyperliquid',
          network: 'mainnet',
          enabledDexes: ['main'],
        }),
      ).rejects.toThrow('Terminal global snapshot');
    });

    it('rejects a market missing a required rolling field', async () => {
      const snapshotMarket = createSnapshotMarket();
      delete snapshotMarket.change5m;
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        okJsonResponse(createGlobalSnapshot({ markets: [snapshotMarket] })),
      );

      await expect(
        service.fetchGlobalSnapshot({
          provider: 'hyperliquid',
          network: 'mainnet',
          enabledDexes: ['main'],
        }),
      ).rejects.toThrow('failed schema validation');
    });

    // `GlobalSnapshotMarketStruct` is the row schema. Whatever it rejects, the
    // service must reject with the schema error, whichever way rows are checked.
    const MISSING = Symbol('missing');
    const BAD_VALUES: unknown[] = [
      MISSING,
      null,
      0,
      '',
      'x',
      '1',
      [],
      {},
      true,
    ];
    const BAD_TRENDS: unknown[] = [
      [[1, '1', 1]],
      [[1]],
      [['1', 1]],
      [1],
      [null],
      'x',
    ];
    const schemaKeys = Object.keys(GlobalSnapshotMarketStruct.schema);
    const mutatedMarkets: [string, unknown][] = [
      ...schemaKeys.flatMap((key) =>
        BAD_VALUES.map((value): [string, unknown] => {
          const { [key]: _removed, ...rest } = createSnapshotMarket();
          const market = value === MISSING ? rest : { ...rest, [key]: value };
          return [
            `${key}=${value === MISSING ? 'missing' : JSON.stringify(value)}`,
            market,
          ];
        }),
      ),
      ...BAD_TRENDS.map((trend): [string, unknown] => [
        `trend=${JSON.stringify(trend)}`,
        createSnapshotMarket({ trend }),
      ]),
      [
        'marginMode=crossOnly',
        createSnapshotMarket({ marginMode: 'crossOnly' }),
      ],
      ['row=null', null],
      ['row="BTC"', 'BTC'],
      ['row=[]', []],
    ];

    it('covers every field of the market schema', () => {
      expect(schemaKeys).toHaveLength(33);
    });

    const schemaRejected = mutatedMarkets.filter(
      ([, market]) => !is(market, GlobalSnapshotMarketStruct),
    );
    const schemaAccepted = mutatedMarkets.filter(([, market]) =>
      is(market, GlobalSnapshotMarketStruct),
    );

    it.each(schemaRejected)(
      'rejects what the market schema rejects: %s',
      async (_name, market) => {
        const fetchSpy = vi
          .spyOn(globalThis, 'fetch')
          .mockResolvedValue(
            okJsonResponse(createGlobalSnapshot({ markets: [market] })),
          );
        const request = {
          provider: 'hyperliquid' as const,
          network: 'mainnet' as const,
          enabledDexes: ['main'],
        };

        await expect(service.fetchGlobalSnapshot(request)).rejects.toThrow(
          'failed schema validation',
        );
        await expect(service.fetchGlobalSnapshot(request)).rejects.toThrow(
          'failed schema validation',
        );
        expect(fetchSpy).toHaveBeenCalledTimes(2);
      },
    );

    it.each(schemaAccepted)(
      'does not reject on schema grounds what the market schema accepts: %s',
      async (_name, market) => {
        vi.spyOn(globalThis, 'fetch').mockResolvedValue(
          okJsonResponse(createGlobalSnapshot({ markets: [market] })),
        );

        const outcome = await service
          .fetchGlobalSnapshot({
            provider: 'hyperliquid',
            network: 'mainnet',
            enabledDexes: ['main'],
          })
          .then(
            () => 'accepted',
            (error: Error) => error.message,
          );

        expect(outcome).not.toContain('failed schema validation');
      },
    );

    it('accepts null optional fields, an empty trend and unknown keys', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        okJsonResponse(
          createGlobalSnapshot({
            markets: [
              createSnapshotMarket({
                onlyIsolated: null,
                marginMode: null,
                marketKey: null,
                priceScale: null,
                venueMarketId: null,
                trend: [],
                extraUnknownField: 'ignored',
              }),
            ],
          }),
        ),
      );

      const result = await service.fetchGlobalSnapshot({
        provider: 'hyperliquid',
        network: 'mainnet',
        enabledDexes: ['main'],
      });

      expect(result.markets).toHaveLength(1);
    });

    it('rejects a rolling field with the wrong type', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        okJsonResponse(
          createGlobalSnapshot({
            markets: [createSnapshotMarket({ changePercent5m: '1.5' })],
          }),
        ),
      );

      await expect(
        service.fetchGlobalSnapshot({
          provider: 'hyperliquid',
          network: 'mainnet',
          enabledDexes: ['main'],
        }),
      ).rejects.toThrow('failed schema validation');
    });

    it('rejects a rolling pair that is only half null', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        okJsonResponse(
          createGlobalSnapshot({
            markets: [
              createSnapshotMarket({
                change1h: null,
                changePercent1h: -0.5,
              }),
            ],
          }),
        ),
      );

      await expect(
        service.fetchGlobalSnapshot({
          provider: 'hyperliquid',
          network: 'mainnet',
          enabledDexes: ['main'],
        }),
      ).rejects.toThrow('change1h pair');
    });

    it('rejects a malformed present change5m absolute', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        okJsonResponse(
          createGlobalSnapshot({
            markets: [createSnapshotMarket({ change5m: 'abc' })],
          }),
        ),
      );

      await expect(
        service.fetchGlobalSnapshot({
          provider: 'hyperliquid',
          network: 'mainnet',
          enabledDexes: ['main'],
        }),
      ).rejects.toThrow('invalid change5m');
    });

    it('rejects a non-finite rolling percent', async () => {
      // JSON.stringify turns Infinity into null, so the body has to stay raw text.
      const raw = JSON.stringify(
        createGlobalSnapshot({
          markets: [createSnapshotMarket({ changePercent1h: 0 })],
        }),
      ).replace('"changePercent1h":0', '"changePercent1h":1e999');
      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        status: 200,
        statusText: 'OK',
        text: () => Promise.resolve(raw),
      } as Response);

      await expect(
        service.fetchGlobalSnapshot({
          provider: 'hyperliquid',
          network: 'mainnet',
          enabledDexes: ['main'],
        }),
      ).rejects.toThrow('change1h pair');
    });

    it('accepts timestamps within the producer clock-skew allowance', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        okJsonResponse(
          createGlobalSnapshot({
            generatedAt: SNAPSHOT_NOW + 5_000,
            receivedAt: SNAPSHOT_NOW + 5_000,
          }),
        ),
      );

      const result = await service.fetchGlobalSnapshot({
        provider: 'hyperliquid',
        network: 'mainnet',
        enabledDexes: ['main'],
      });

      expect(result.markets).toStrictEqual(expect.any(Array));
    });

    it.each([
      ['oracle price', { oraclePrice: '0' }],
      ['mid price', { midPrice: '0' }],
    ])('rejects a non-positive %s', async (_name, marketOverrides) => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        okJsonResponse(
          createGlobalSnapshot({
            markets: [createSnapshotMarket(marketOverrides)],
          }),
        ),
      );

      await expect(
        service.fetchGlobalSnapshot({
          provider: 'hyperliquid',
          network: 'mainnet',
          enabledDexes: ['main'],
        }),
      ).rejects.toThrow('reference price');
    });

    it.each([
      ['duplicate market', [createSnapshotMarket(), createSnapshotMarket()]],
      [
        'missing requested DEX',
        [
          createSnapshotMarket(),
          createSnapshotMarket({
            symbol: 'BTC2',
          }),
        ],
      ],
      ['invalid open interest', [createSnapshotMarket({ openInterest: '-1' })]],
      ['empty non-null name', [createSnapshotMarket({ name: '' })]],
      ['empty id', [createSnapshotMarket({ id: '' })]],
      ['wrong network', [createSnapshotMarket({ network: 'testnet' })]],
    ])('rejects %s', async (_name, markets) => {
      const needsXyz = _name === 'missing requested DEX';
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        okJsonResponse(
          createGlobalSnapshot({
            ...(needsXyz && {
              enabledDexes: ['main', 'xyz'],
              fingerprint:
                'sha256:2680c000d74e6b46aaddfc5f944442d235961fcdf1d9063af15989285be39bb7',
            }),
            markets,
          }),
        ),
      );

      await expect(
        service.fetchGlobalSnapshot({
          provider: 'hyperliquid',
          network: 'mainnet',
          enabledDexes: needsXyz ? ['main', 'xyz'] : ['main'],
        }),
      ).rejects.toThrow('Terminal global snapshot');
    });

    it('accepts HIP-3 markets whose provider is the Hyperliquid venue', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        okJsonResponse(
          createGlobalSnapshot({
            enabledDexes: ['main', 'xyz'],
            fingerprint:
              'sha256:2680c000d74e6b46aaddfc5f944442d235961fcdf1d9063af15989285be39bb7',
            markets: [
              createSnapshotMarket(),
              createSnapshotMarket({
                id: 'xyz:aaoi-hyperliquid-mainnet',
                symbol: 'xyz:AAOI',
                provider: 'hyperliquid',
                dex: 'xyz',
                name: 'Applied Optoelectronics',
                category: 'stocks',
                maxLeverage: 10,
                markPrice: '110',
                price: '110',
                midPrice: '110.1',
                oraclePrice: '109.9',
                change24h: '10',
                changePercent24h: 10,
                tags: ['memecoin'],
              }),
            ],
          }),
        ),
      );

      const result = await service.fetchGlobalSnapshot({
        provider: 'hyperliquid',
        network: 'mainnet',
        enabledDexes: ['main', 'xyz'],
      });

      expect(result.markets).toHaveLength(2);
      expect(result.markets[1]).toMatchObject({
        id: 'xyz:aaoi-hyperliquid-mainnet',
        symbol: 'xyz:AAOI',
        isHip3: true,
        marketSource: 'xyz',
        marketType: 'stock',
        tags: ['memecoin'],
      });
      expect(result.marketInfos[1]).toStrictEqual({
        name: 'xyz:AAOI',
        szDecimals: 5,
        maxLeverage: 10,
        marginTableId: 0,
      });
    });

    it('rejects HIP-3 markets whose provider does not match the snapshot venue', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        okJsonResponse(
          createGlobalSnapshot({
            enabledDexes: ['main', 'xyz'],
            fingerprint:
              'sha256:2680c000d74e6b46aaddfc5f944442d235961fcdf1d9063af15989285be39bb7',
            markets: [
              createSnapshotMarket(),
              createSnapshotMarket({
                id: 'xyz:aaoi-hyperliquid-mainnet',
                symbol: 'xyz:AAOI',
                provider: 'xyz',
                dex: 'xyz',
                name: 'Applied Optoelectronics',
                category: 'stocks',
                maxLeverage: 10,
                markPrice: '110',
                price: '110',
                midPrice: '110.1',
                oraclePrice: '109.9',
                change24h: '10',
                changePercent24h: 10,
              }),
            ],
          }),
        ),
      );

      await expect(
        service.fetchGlobalSnapshot({
          provider: 'hyperliquid',
          network: 'mainnet',
          enabledDexes: ['main', 'xyz'],
        }),
      ).rejects.toThrow('invalid provider');
    });

    it('maps id from the v3 snapshot market to PerpsMarketData', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        okJsonResponse(
          createGlobalSnapshot({
            markets: [createSnapshotMarket({ id: 'btc-hyperliquid-mainnet' })],
          }),
        ),
      );

      const result = await service.fetchGlobalSnapshot({
        provider: 'hyperliquid',
        network: 'mainnet',
        enabledDexes: ['main'],
      });

      expect(result.markets[0]?.id).toBe('btc-hyperliquid-mainnet');
    });

    it('coalesces same-key requests and isolates different identities', async () => {
      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(okJsonResponse(createGlobalSnapshot()))
        .mockResolvedValueOnce(
          okJsonResponse(
            createGlobalSnapshot({
              network: 'testnet',
              fingerprint:
                'sha256:0077720707e8b99ea78df074cdaa58522d331b47f7dcd9bd7cff6f706ffd44db',
              markets: [createSnapshotMarket({ network: 'testnet' })],
            }),
          ),
        );
      const request = {
        provider: 'hyperliquid' as const,
        network: 'mainnet' as const,
        enabledDexes: ['main'],
      };

      await Promise.all([
        service.fetchGlobalSnapshot(request),
        service.fetchGlobalSnapshot(request),
      ]);
      await service.fetchGlobalSnapshot({
        ...request,
        network: 'testnet',
      });

      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });

    it('bounds cache TTL by source age and the 30-second consumer cap', async () => {
      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValue(okJsonResponse(createGlobalSnapshot()));
      const request = {
        provider: 'hyperliquid' as const,
        network: 'mainnet' as const,
        enabledDexes: ['main'],
      };

      await service.fetchGlobalSnapshot(request);
      vi.spyOn(Date, 'now').mockReturnValue(SNAPSHOT_NOW + 27_999);
      await service.fetchGlobalSnapshot(request);
      expect(fetchSpy).toHaveBeenCalledTimes(1);

      vi.spyOn(Date, 'now').mockReturnValue(SNAPSHOT_NOW + 28_000);
      await expect(service.fetchGlobalSnapshot(request)).rejects.toThrow(
        'stale',
      );
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });

    it('does not cache rejected data', async () => {
      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValue(
          okJsonResponse(createGlobalSnapshot({ fingerprint: 'invalid' })),
        );
      const request = {
        provider: 'hyperliquid' as const,
        network: 'mainnet' as const,
        enabledDexes: ['main'],
      };

      await expect(service.fetchGlobalSnapshot(request)).rejects.toThrow(
        'Terminal global snapshot',
      );
      await expect(service.fetchGlobalSnapshot(request)).rejects.toThrow(
        'Terminal global snapshot',
      );

      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });

    it('keeps the legacy cache separate and clears both accepted caches', async () => {
      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(okJsonResponse(createGlobalSnapshot()))
        .mockResolvedValueOnce(okJsonResponse(mockApiResponse))
        .mockResolvedValueOnce(okJsonResponse(createGlobalSnapshot()));
      const request = {
        provider: 'hyperliquid' as const,
        network: 'mainnet' as const,
        enabledDexes: ['main'],
      };

      await service.fetchGlobalSnapshot(request);
      await service.fetchMarkets();
      service.clearCache();
      await service.fetchGlobalSnapshot(request);

      expect(fetchSpy).toHaveBeenCalledTimes(3);
    });

    it('does not reuse or recache an in-flight response after clearCache', async () => {
      let resolveFirst: ((response: Response) => void) | undefined;
      let resolveSecond: ((response: Response) => void) | undefined;
      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockImplementationOnce(
          () =>
            new Promise<Response>((resolve) => {
              resolveFirst = resolve;
            }),
        )
        .mockImplementationOnce(
          () =>
            new Promise<Response>((resolve) => {
              resolveSecond = resolve;
            }),
        );
      const request = {
        provider: 'hyperliquid' as const,
        network: 'mainnet' as const,
        enabledDexes: ['main'],
      };

      const oldRequest = service.fetchGlobalSnapshot(request);
      service.clearCache();
      const newRequest = service.fetchGlobalSnapshot(request);
      resolveFirst?.(okJsonResponse(createGlobalSnapshot()));
      await oldRequest;
      resolveSecond?.(okJsonResponse(createGlobalSnapshot()));
      const fresh = await newRequest;
      const cached = await service.fetchGlobalSnapshot(request);

      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(cached).toStrictEqual(fresh);
      expect(cached).not.toBe(fresh);
    });

    it('does not expose mutable references from the validated cache', async () => {
      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValue(okJsonResponse(createGlobalSnapshot()));
      const request = {
        provider: 'hyperliquid' as const,
        network: 'mainnet' as const,
        enabledDexes: ['main'],
      };

      const first = await service.fetchGlobalSnapshot(request);
      first.markets[0].trend?.push([SNAPSHOT_NOW, '1']);
      first.markets.splice(0);
      first.marketInfos.splice(0);
      const second = await service.fetchGlobalSnapshot(request);

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(second.markets).toHaveLength(1);
      expect(second.markets[0].trend).toHaveLength(2);
      expect(second.marketInfos).toHaveLength(1);
    });

    it('serves getMarkets and market data from one snapshot request', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        okJsonResponse(
          createGlobalSnapshot({
            markets: [
              createSnapshotMarket({ marketKey: 'BTC-USD', priceScale: 1 }),
            ],
          }),
        ),
      );
      const marketData = new MarketDataService({
        ...mockDeps,
        terminalMarketService: service,
      });
      const context = {
        tracingContext: { provider: 'hyperliquid', isTestnet: false },
        errorContext: { controller: 'PerpsController', method: 'getMarkets' },
        globalSnapshots: {
          hyperliquid: {
            request: {
              provider: 'hyperliquid' as const,
              network: 'mainnet' as const,
              enabledDexes: ['main'],
            },
            isCurrent: (): boolean => true,
            isMarketAllowed: (): boolean => true,
          },
        },
      };
      const provider = createMockHyperLiquidProvider();
      const getMarkets = vi.spyOn(provider, 'getMarkets');
      const getMarketDataWithPrices = vi.spyOn(
        provider,
        'getMarketDataWithPrices',
      );

      const markets = await marketData.getMarkets({
        provider,
        params: { useTerminalApi: true },
        context,
      });
      const prices = await marketData.getMarketDataWithPrices({
        provider,
        params: { useTerminalApi: true },
        context,
      });

      expect(markets).toStrictEqual([
        {
          name: 'BTC',
          szDecimals: 5,
          maxLeverage: 50,
          marginTableId: 0,
          marketKey: 'BTC-USD',
          priceScale: 1,
        },
      ]);
      expect(prices.map((market) => market.symbol)).toStrictEqual(['BTC']);
      const [group] = groupMarketsByMarketKey(prices, 'hyperliquid');
      expect(group.providerId).toBe('hyperliquid');
      expect(
        getPerpsWatchlistReferences(
          group.symbol,
          group.marketKey,
          group.venues,
        ),
      ).toStrictEqual(['market-key:BTC-USD', 'BTC']);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      const urls = fetchSpy.mock.calls.map((call): string => {
        const input = call[0];
        if (typeof input === 'string') {
          return input;
        }
        if (input instanceof URL) {
          return input.href;
        }
        return '';
      });
      expect(urls.some((url) => url.includes('/v1/perpetuals'))).toBe(false);
      expect(urls[0]).toContain('/v4/perpetuals');
      expect(getMarkets).not.toHaveBeenCalled();
      expect(getMarketDataWithPrices).not.toHaveBeenCalled();
    });

    describe('Lighter snapshot', () => {
      const LIGHTER_TESTNET_FINGERPRINT =
        'sha256:cfb3ac760540ae944b003fe0af04552e617ef32d1700e16746e27cd1db7a757f';
      const lighterRequest = {
        provider: 'lighter' as const,
        network: 'testnet' as const,
        enabledDexes: ['main'],
      };
      const createLighterMarket = (
        overrides: Record<string, unknown> = {},
      ): Record<string, unknown> =>
        createSnapshotMarket({
          id: 'btc-lighter-testnet',
          network: 'testnet',
          provider: 'lighter',
          marketKey: 'BTC-USD',
          priceScale: 1,
          venueMarketId: '1',
          ...overrides,
        });
      const createLighterSnapshot = (
        markets: Record<string, unknown>[],
      ): Record<string, unknown> =>
        createGlobalSnapshot({
          provider: 'lighter',
          network: 'testnet',
          fingerprint: LIGHTER_TESTNET_FINGERPRINT,
          markets,
        });

      it('accepts the main DEX and maps marketKey, iconUrl and the category market type', async () => {
        vi.spyOn(globalThis, 'fetch').mockResolvedValue(
          okJsonResponse(
            createLighterSnapshot([
              createLighterMarket(),
              createLighterMarket({
                id: 'nvda-lighter-testnet',
                symbol: 'NVDA',
                name: 'NVIDIA',
                category: 'stocks',
                marketKey: 'NVDA-USD',
                venueMarketId: '42',
                priceScale: 0.5,
              }),
            ]),
          ),
        );

        const result = await service.fetchGlobalSnapshot(lighterRequest);

        expect(globalThis.fetch).toHaveBeenCalledWith(
          'https://terminal.test-api.cx.metamask.io/v4/perpetuals?provider=lighter&network=testnet&dexes=main',
          expect.objectContaining({ method: 'GET' }),
        );
        expect(result.markets[0]).toMatchObject({
          symbol: 'BTC',
          providerId: 'lighter',
          name: 'Bitcoin',
          iconUrl: 'https://example.com/btc.png',
          marketKey: 'BTC-USD',
          marketType: 'crypto',
          isHip3: false,
        });
        expect(result.markets[1]).toMatchObject({
          symbol: 'NVDA',
          marketKey: 'NVDA-USD',
          priceScale: 0.5,
          marketType: 'stock',
          isHip3: false,
          isNewMarket: false,
        });
        expect(result.marketInfos[1]).toMatchObject({
          name: 'NVDA',
          marketKey: 'NVDA-USD',
          priceScale: 0.5,
        });
      });

      it('accepts live Lighter daily changes based on the last trade price', async () => {
        vi.spyOn(globalThis, 'fetch').mockResolvedValue(
          okJsonResponse(
            createLighterSnapshot([
              createLighterMarket({
                id: 'eth-lighter-testnet',
                symbol: 'ETH',
                name: 'Ethereum',
                markPrice: '1693.52',
                price: '1693.52',
                midPrice: null,
                oraclePrice: '1693.52',
                change24h: '45.13',
                changePercent24h: 2.7217571707717174,
              }),
            ]),
          ),
        );

        const result = await service.fetchGlobalSnapshot(lighterRequest);

        expect(result.markets[0]).toMatchObject({
          symbol: 'ETH',
          providerId: 'lighter',
          price: '$1693.52',
          change24h: '+$45.13',
          change24hPercent: '2.72%',
        });
      });

      it.each([
        { change24h: '1', changePercent24h: -0.25 },
        { change24h: '-1', changePercent24h: -100 },
        { change24h: '1', changePercent24h: 0 },
      ])('rejects impossible Lighter daily changes %j', async (overrides) => {
        vi.spyOn(globalThis, 'fetch').mockResolvedValue(
          okJsonResponse(
            createLighterSnapshot([createLighterMarket(overrides)]),
          ),
        );

        await expect(
          service.fetchGlobalSnapshot(lighterRequest),
        ).rejects.toThrow('changePercent24h coherence');
      });

      it('leaves a Lighter market without a known category untyped', async () => {
        vi.spyOn(globalThis, 'fetch').mockResolvedValue(
          okJsonResponse(
            createLighterSnapshot([createLighterMarket({ category: null })]),
          ),
        );

        const result = await service.fetchGlobalSnapshot(lighterRequest);

        expect(result.markets[0]?.marketType).toBeUndefined();
      });

      it('keeps HyperLiquid main markets typed as crypto whatever their category', async () => {
        vi.spyOn(globalThis, 'fetch').mockResolvedValue(
          okJsonResponse(
            createGlobalSnapshot({
              markets: [createSnapshotMarket({ category: 'stocks' })],
            }),
          ),
        );

        const result = await service.fetchGlobalSnapshot({
          provider: 'hyperliquid',
          network: 'mainnet',
          enabledDexes: ['main'],
        });

        expect(result.markets[0]?.marketType).toBe('crypto');
      });

      it('accepts rows without the optional cross-venue fields', async () => {
        vi.spyOn(globalThis, 'fetch').mockResolvedValue(
          okJsonResponse(
            createLighterSnapshot([
              createLighterMarket({
                marketKey: null,
                priceScale: null,
                venueMarketId: null,
              }),
            ]),
          ),
        );

        const result = await service.fetchGlobalSnapshot(lighterRequest);

        expect(result.markets[0]).not.toHaveProperty('marketKey');
      });

      it.each([[['main', 'xyz']], [['xyz']]])(
        'rejects the Lighter DEX set %j',
        async (enabledDexes) => {
          const fetchSpy = vi.spyOn(globalThis, 'fetch');

          await expect(
            service.fetchGlobalSnapshot({
              ...lighterRequest,
              enabledDexes,
            }),
          ).rejects.toThrow(
            'Terminal global snapshot Lighter DEX must be main',
          );
          expect(fetchSpy).not.toHaveBeenCalled();
        },
      );

      it('rejects a Lighter snapshot served for the HyperLiquid identity', async () => {
        vi.spyOn(globalThis, 'fetch').mockResolvedValue(
          okJsonResponse(createLighterSnapshot([createLighterMarket()])),
        );

        await expect(
          service.fetchGlobalSnapshot({
            provider: 'hyperliquid',
            network: 'testnet',
            enabledDexes: ['main'],
          }),
        ).rejects.toThrow('Terminal global snapshot identity mismatch');
      });

      it.each([
        ['empty marketKey', { marketKey: '' }],
        ['negative priceScale', { priceScale: -1 }],
        ['zero priceScale', { priceScale: 0 }],
        ['empty venueMarketId', { venueMarketId: '' }],
        ['negative venueMarketId', { venueMarketId: -1 }],
        ['non-string marketKey', { marketKey: 7 }],
      ])('rejects a row with %s', async (_name, overrides) => {
        vi.spyOn(globalThis, 'fetch').mockResolvedValue(
          okJsonResponse(
            createLighterSnapshot([createLighterMarket(overrides)]),
          ),
        );

        await expect(
          service.fetchGlobalSnapshot(lighterRequest),
        ).rejects.toThrow('Terminal global snapshot');
      });
    });
  });

  describe('cache behavior', () => {
    it('returns cached data on second call within TTL', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        status: 200,
        statusText: 'OK',
        json: () => Promise.resolve(mockApiResponse),
      } as Response);

      const first = await service.fetchMarkets();
      const second = await service.fetchMarkets();

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(second.markets).toBe(first.markets);
      expect(second.metadata).toBe(first.metadata);
    });

    it('fetches again after cache is cleared', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        status: 200,
        statusText: 'OK',
        json: () => Promise.resolve(mockApiResponse),
      } as Response);

      await service.fetchMarkets();
      service.clearCache();
      await service.fetchMarkets();

      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });

    it('fetches again after TTL expires', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        status: 200,
        statusText: 'OK',
        json: () => Promise.resolve(mockApiResponse),
      } as Response);

      await service.fetchMarkets();

      // Advance time past TTL (5 minutes)
      vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 6 * 60 * 1000);

      await service.fetchMarkets();

      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });
  });

  describe('logError', () => {
    it('logs error to Sentry via deps.logger', () => {
      const error = new Error('fetch failed');
      service.logError(error, 'getMarkets');

      expect(mockDeps.logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'fetch failed' }),
        expect.objectContaining({
          tags: { feature: 'perps', source: 'terminal-api' },
          context: {
            name: 'TerminalMarketService.getMarkets',
            data: {
              url: 'https://terminal.test-api.cx.metamask.io/v1/perpetuals',
            },
          },
        }),
      );
    });

    it.each([
      [
        'the Chromium wording',
        new TypeError('Failed to fetch'),
        'network_unreachable',
      ],
      [
        'the Firefox wording',
        new TypeError('NetworkError when attempting to fetch resource'),
        'network_unreachable',
      ],
      [
        'the Safari wording',
        new TypeError('Load failed'),
        'network_unreachable',
      ],
      [
        'the market fetch timeout',
        new Error('Terminal API fetch timed out'),
        'timeout',
      ],
      [
        'the global snapshot timeout',
        new Error('Terminal global snapshot timed out'),
        'timeout',
      ],
      ['an abort', makeAbortError(), 'abort'],
    ])(
      'reports %s at warning level in its own fingerprint group',
      (_label, error, errorClass) => {
        service.logError(error, 'getMarkets');

        expect(mockDeps.logger.error).toHaveBeenCalledTimes(1);
        expect(mockDeps.logger.error).toHaveBeenCalledWith(
          error,
          expect.objectContaining({
            level: 'warning',
            fingerprint: ['perps', 'terminal-api', 'getMarkets', errorClass],
            tags: {
              feature: 'perps',
              source: 'terminal-api',
              terminal_error_class: errorClass,
            },
            context: expect.objectContaining({
              name: 'TerminalMarketService.getMarkets',
              data: expect.objectContaining({
                url: 'https://terminal.test-api.cx.metamask.io/v1/perpetuals',
              }),
            }),
          }),
        );
        expect(mockDeps.debugLogger.log).toHaveBeenCalledWith(
          expect.stringContaining('[Perps terminal network error]'),
        );
      },
    );

    it('reports each method and error class once per service instance', () => {
      const error = new TypeError('Failed to fetch');

      service.logError(error, 'getMarkets');
      service.logError(error, 'getMarkets');
      service.logError(error, 'getMarketDataWithPrices.globalSnapshot');

      expect(mockDeps.logger.error).toHaveBeenCalledTimes(2);
      expect(mockDeps.logger.error).toHaveBeenLastCalledWith(
        error,
        expect.objectContaining({
          fingerprint: [
            'perps',
            'terminal-api',
            'getMarketDataWithPrices.globalSnapshot',
            'network_unreachable',
          ],
        }),
      );
      // Every occurrence keeps its debug line; only the second getMarkets
      // report is rate-limited out of Sentry.
      expect(mockDeps.debugLogger.log).toHaveBeenCalledTimes(3);
    });

    it('reports connectivity context after a successful Terminal fetch', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        status: 200,
        statusText: 'OK',
        json: () => Promise.resolve([]),
      } as Response);
      await service.fetchMarkets();

      service.logError(new TypeError('Failed to fetch'), 'getMarkets');

      expect(mockDeps.logger.error).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          context: expect.objectContaining({
            data: expect.objectContaining({
              msSinceLastSuccessfulFetch: expect.any(Number),
            }),
          }),
        }),
      );
    });

    it('omits the last-success context before any Terminal fetch succeeded', () => {
      service.logError(new TypeError('Failed to fetch'), 'getMarkets');

      const [, options] = (mockDeps.logger.error as Mock).mock
        .calls[0] as Parameters<
        Mocked<PerpsPlatformDependencies>['logger']['error']
      >;
      expect(options?.context?.data).not.toHaveProperty(
        'msSinceLastSuccessfulFetch',
      );
    });

    it.each([
      [
        'a non-2xx response',
        new Error('Terminal API returned 503: Service Unavailable'),
      ],
      [
        'a non-array body',
        new Error('Terminal API returned non-array body: object'),
      ],
      [
        'a failed schema validation',
        new Error('Terminal global snapshot failed schema validation'),
      ],
      [
        'an incomplete snapshot',
        new Error('Terminal global snapshot is incomplete'),
      ],
    ])('still reports %s to Sentry', (_label, error) => {
      service.logError(error, 'getMarketDataWithPrices.globalSnapshot');

      expect(mockDeps.logger.error).toHaveBeenCalledWith(
        error,
        expect.anything(),
      );
      const [, options] = (mockDeps.logger.error as Mock).mock
        .calls[0] as Parameters<
        Mocked<PerpsPlatformDependencies>['logger']['error']
      >;
      expect(options?.level).toBeUndefined();
      expect(options).not.toHaveProperty('fingerprint');
      expect(mockDeps.debugLogger.log).not.toHaveBeenCalled();
    });
  });
});
