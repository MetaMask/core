/**
 * Tokens API Client Tests - tokens.api.cx.metamask.io
 */

import { beforeEach, describe, expect, it } from 'vitest';

import {
  mockFetch,
  createMockResponse,
  setupTestEnvironment,
} from '../../../tests/test-utils.js';
import type { ApiPlatformClient } from '../ApiPlatformClient.js';
import { API_URLS } from '../shared-types.js';

describe('TokensApiClient', () => {
  let client: ApiPlatformClient;

  beforeEach(() => {
    ({ client } = setupTestEnvironment());
  });

  describe('Cache Management', () => {
    it('invalidates tokens API cache', async () => {
      const queryKey = ['tokens', 'v1SupportedNetworks'];
      client.setCachedData(queryKey, {});

      await client.tokens.invalidateTokens();

      const queryState = client.queryClient.getQueryState(queryKey);
      expect(queryState?.isInvalidated).toBe(true);
    });

    it('does not invalidate token API cache', async () => {
      const tokensKey = ['tokens', 'v1SupportedNetworks'];
      const tokenKey = ['token', 'networks'];
      client.setCachedData(tokensKey, {});
      client.setCachedData(tokenKey, []);

      await client.tokens.invalidateTokens();

      // Tokens API cache should be invalidated
      expect(client.queryClient.getQueryState(tokensKey)?.isInvalidated).toBe(
        true,
      );
      // Token API cache should NOT be invalidated
      expect(client.queryClient.getQueryState(tokenKey)?.isInvalidated).toBe(
        false,
      );
    });
  });

  describe('Supported Networks', () => {
    it('fetches token v1 supported networks', async () => {
      const mockResponse = { fullSupport: ['0x1', '0x89'] };
      mockFetch.mockResolvedValueOnce(createMockResponse(mockResponse));

      const result = await client.tokens.fetchTokenV1SupportedNetworks();

      expect(result).toStrictEqual(mockResponse);
      expect(mockFetch).toHaveBeenCalledWith(
        `${API_URLS.TOKENS}/v1/supportedNetworks`,
        expect.any(Object),
      );
    });

    it('fetches token v2 supported networks', async () => {
      const mockResponse = {
        fullSupport: ['eip155:1'],
        partialSupport: ['eip155:56'],
      };
      mockFetch.mockResolvedValueOnce(createMockResponse(mockResponse));

      const result = await client.tokens.fetchTokenV2SupportedNetworks();

      expect(result).toStrictEqual(mockResponse);
    });
  });

  describe('V3 Assets', () => {
    it('fetches v3 assets by IDs', async () => {
      const mockResponse = [
        {
          assetId: 'eip155:1/erc20:0xtoken',
          name: 'Test Token',
          symbol: 'TKN',
          decimals: 18,
          iconUrl: 'https://example.com/icon.png',
          coingeckoId: 'test-token',
          occurrences: 5,
          aggregators: ['metamask'],
          labels: ['defi'],
          erc20Permit: true,
          fees: { avgFee: 0, maxFee: 0, minFee: 0 },
          honeypotStatus: { honeypotIs: false },
          storage: { balance: 1, approval: 2 },
          isContractVerified: true,
        },
      ];
      mockFetch.mockResolvedValueOnce(createMockResponse(mockResponse));

      const result = await client.tokens.fetchV3Assets([
        'eip155:1/erc20:0xtoken',
      ]);

      expect(result).toStrictEqual(mockResponse);
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining('/v3/assets'),
        expect.any(Object),
      );
    });

    it('sends the x-mm-service-profile header when serviceProfile is given', async () => {
      mockFetch.mockResolvedValueOnce(createMockResponse([]));

      await client.tokens.fetchV3Assets(
        ['eip155:1/erc20:0xtoken'],
        { includeMetadata: true },
        { serviceProfile: 'assets--assets-controller' },
      );

      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining('/v3/assets'),
        expect.objectContaining({
          headers: expect.objectContaining({
            'x-mm-service-profile': 'assets--assets-controller',
          }),
        }),
      );
    });

    it('does not send the x-mm-service-profile header by default', async () => {
      mockFetch.mockResolvedValueOnce(createMockResponse([]));

      await client.tokens.fetchV3Assets(['eip155:1/erc20:0xtoken']);

      expect(mockFetch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          headers: expect.not.objectContaining({
            'x-mm-service-profile': expect.anything(),
          }),
        }),
      );
    });

    it('keys v3 assets by serviceProfile only when one is given', () => {
      const withProfile = client.tokens.getV3AssetsQueryOptions(
        ['eip155:1/erc20:0xtoken'],
        undefined,
        { serviceProfile: 'assets--assets-controller' },
      );
      const withoutProfile = client.tokens.getV3AssetsQueryOptions([
        'eip155:1/erc20:0xtoken',
      ]);

      expect(withProfile.queryKey[2]).toStrictEqual(
        expect.objectContaining({
          serviceProfile: 'assets--assets-controller',
        }),
      );
      expect(withoutProfile.queryKey[2]).not.toHaveProperty('serviceProfile');
      expect(withProfile).not.toHaveProperty('serviceProfile');
    });

    it('returns empty array for empty assetIds', async () => {
      const result = await client.tokens.fetchV3Assets([]);

      expect(result).toStrictEqual([]);
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('getV3AssetsQueryOptions queryFn returns [] for empty assetIds without calling fetch', async () => {
      const options = client.tokens.getV3AssetsQueryOptions([]);
      if (!options.queryFn) {
        throw new Error('queryFn is required');
      }
      const result = await options.queryFn({
        queryKey: options.queryKey,
        signal: new AbortController().signal,
        meta: undefined,
      });

      expect(result).toStrictEqual([]);
      expect(mockFetch).not.toHaveBeenCalled();
    });
  });
});
