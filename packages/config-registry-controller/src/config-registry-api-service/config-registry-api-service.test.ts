import nock from 'nock';
import { describe, expect, it, vi } from 'vitest';

import { createMockNetworkConfig } from '../../tests/helpers.js';
import {
  ConfigRegistryApiEnv,
  ConfigRegistryApiService,
} from './config-registry-api-service.js';
import type {
  ConfigRegistryApiServiceMessenger,
  ConfigRegistryApiServiceOptions,
} from './config-registry-api-service.js';
import type {
  RegistryChinaEndpointMapApiResponse,
  RegistryConfigApiResponse,
  RegistryEventsConfigApiResponse,
} from './types.js';

function createMockServiceMessenger(): ConfigRegistryApiServiceMessenger {
  return {
    registerActionHandler: vi.fn(),
    registerMethodActionHandlers: vi.fn(),
    publish: vi.fn(),
  } as unknown as ConfigRegistryApiServiceMessenger;
}

function createService(
  overrides: Partial<Omit<ConfigRegistryApiServiceOptions, 'messenger'>> = {},
): ConfigRegistryApiService {
  return new ConfigRegistryApiService({
    ...overrides,
    messenger: createMockServiceMessenger(),
  });
}

const CONFIG_PATH = '/v1/config/networks';
const EVENTS_CONFIG_PATH = '/v1/config/events-config';
const CHINA_ENDPOINT_MAP_PATH = '/v1/config/endpoint-map/china';
const UAT_ORIGIN = 'https://client-config.uat-api.cx.metamask.io';
const DEV_ORIGIN = 'https://client-config.dev-api.cx.metamask.io';
const PRD_ORIGIN = 'https://client-config.api.cx.metamask.io';

const MOCK_API_RESPONSE: RegistryConfigApiResponse = {
  data: {
    version: '"24952800ba9dafbc5e2c91f57f386d28"',
    timestamp: 1761829548000,
    chains: [createMockNetworkConfig()],
  },
};

const MOCK_EVENTS_CONFIG_RESPONSE: RegistryEventsConfigApiResponse = {
  data: {
    schemaVersion: '1.0.0',
    version: '4a1153d78e32ac8f9975c5fe40e3526a19497525',
    timestamp: 1761829548000,
    events: {
      TestEvent: ['product'],
      MarketingEvent: ['marketing'],
    },
  },
};

const MOCK_CHINA_ENDPOINT_MAP_RESPONSE: RegistryChinaEndpointMapApiResponse = {
  data: {
    schemaVersion: '1.0.0',
    version: '4a1153d78e32ac8f9975c5fe40e3526a19497525',
    timestamp: 1761829548000,
    region: 'china',
    enabled: true,
    probeUrl: 'https://client-config.api.cx.metamask.io/v1/flags',
    hosts: {
      'portfolio.api.cx.metamask.io': {
        host: 'portfolio-api.din.dev',
        enabled: true,
      },
      'mainnet.infura.io': {
        host: 'mainnet-rpc.din.dev',
        enabled: true,
      },
    },
    suffixRules: [],
  },
};

describe('ConfigRegistryApiService', () => {
  describe('fetchConfig', () => {
    describe('URL by env', () => {
      it('uses UAT URL when env is UAT', async () => {
        const scope = nock(UAT_ORIGIN)
          .get(CONFIG_PATH)
          .reply(200, MOCK_API_RESPONSE);

        const service = createService({ env: ConfigRegistryApiEnv.UAT });
        await service.fetchConfig();
        expect(scope.isDone()).toBe(true);
      });

      it('uses DEV URL when env is DEV', async () => {
        const scope = nock(DEV_ORIGIN)
          .get(CONFIG_PATH)
          .reply(200, MOCK_API_RESPONSE);

        const service = createService({ env: ConfigRegistryApiEnv.DEV });
        await service.fetchConfig();
        expect(scope.isDone()).toBe(true);
      });

      it('uses PRD URL when env is PRD', async () => {
        const scope = nock(PRD_ORIGIN)
          .get(CONFIG_PATH)
          .reply(200, MOCK_API_RESPONSE);

        const service = createService({ env: ConfigRegistryApiEnv.PRD });
        await service.fetchConfig();
        expect(scope.isDone()).toBe(true);
      });

      it('defaults to UAT environment', async () => {
        const scope = nock(UAT_ORIGIN)
          .get(CONFIG_PATH)
          .reply(200, MOCK_API_RESPONSE);

        const service = createService();

        await service.fetchConfig();

        expect(scope.isDone()).toBe(true);
      });
    });

    it('fetches config from API successfully', async () => {
      const scope = nock(UAT_ORIGIN)
        .get(CONFIG_PATH)
        .reply(200, MOCK_API_RESPONSE, {
          ETag: '"test-etag-123"',
        });

      const service = createService();
      const result = await service.fetchConfig();

      expect(result).toMatchObject({
        modified: true,
        etag: '"test-etag-123"',
        data: MOCK_API_RESPONSE,
      });
      expect(scope.isDone()).toBe(true);
    });

    it('fetches config from API without ETag header', async () => {
      const scope = nock(UAT_ORIGIN)
        .get(CONFIG_PATH)
        .reply(200, MOCK_API_RESPONSE);

      const service = createService();
      const result = await service.fetchConfig();

      expect(result).toMatchObject({ modified: true, data: MOCK_API_RESPONSE });
      expect(result.etag).toBeNull();
      expect(scope.isDone()).toBe(true);
    });

    it('handles 304 Not Modified response', async () => {
      const etag = '"test-etag-123"';
      const scope = nock(UAT_ORIGIN)
        .get(CONFIG_PATH)
        .matchHeader('If-None-Match', etag)
        .reply(304);

      const service = createService();
      const result = await service.fetchConfig({ etag });

      expect(result.modified).toBe(false);
      expect(result.data).toBeNull();
      expect(scope.isDone()).toBe(true);
    });

    it('returns cached data when 304 is received and service has prior successful response', async () => {
      const etag = '"test-etag-123"';
      const firstScope = nock(UAT_ORIGIN)
        .get(CONFIG_PATH)
        .reply(200, MOCK_API_RESPONSE, { ETag: etag });

      const service = createService();
      await service.fetchConfig();
      expect(firstScope.isDone()).toBe(true);

      const secondScope = nock(UAT_ORIGIN)
        .get(CONFIG_PATH)
        .matchHeader('If-None-Match', etag)
        .reply(304);

      const result = await service.fetchConfig({ etag });

      expect(result.modified).toBe(false);
      expect(result.data).toStrictEqual(MOCK_API_RESPONSE);
      expect(secondScope.isDone()).toBe(true);
    });

    it('handles 304 Not Modified response without ETag header', async () => {
      const scope = nock(UAT_ORIGIN).get(CONFIG_PATH).reply(304);

      const service = createService();
      const result = await service.fetchConfig();

      expect(result.modified).toBe(false);
      expect(result.etag).toBeNull();
      expect(scope.isDone()).toBe(true);
    });

    it('includes If-None-Match header when etag is provided', async () => {
      const etag = '"test-etag-123"';
      const scope = nock(UAT_ORIGIN)
        .get(CONFIG_PATH)
        .matchHeader('If-None-Match', etag)
        .reply(200, MOCK_API_RESPONSE);

      const service = createService();
      await service.fetchConfig({ etag });

      expect(scope.isDone()).toBe(true);
    });

    it('does not include If-None-Match header when etag is undefined', async () => {
      const scope = nock(UAT_ORIGIN, { badheaders: ['If-None-Match'] })
        .get(CONFIG_PATH)
        .reply(200, MOCK_API_RESPONSE);

      const service = createService();
      await service.fetchConfig({ etag: undefined });

      expect(scope.isDone()).toBe(true);
    });

    it('handles fetchConfig called with undefined options', async () => {
      const scope = nock(UAT_ORIGIN)
        .get(CONFIG_PATH)
        .reply(200, MOCK_API_RESPONSE);

      const service = createService();
      await service.fetchConfig(undefined);

      expect(scope.isDone()).toBe(true);
    });

    it('throws error on invalid response structure', async () => {
      const invalidResponse = { invalid: 'data' };
      const scope = nock(UAT_ORIGIN)
        .get(CONFIG_PATH)
        .reply(200, invalidResponse);

      const service = createService();

      await expect(service.fetchConfig()).rejects.toThrow(Error);
      expect(scope.isDone()).toBe(true);
    });

    it('throws error when response body is null', async () => {
      const scope = nock(UAT_ORIGIN).get(CONFIG_PATH).reply(200, 'null');

      const service = createService();

      await expect(service.fetchConfig()).rejects.toThrow(Error);
      expect(scope.isDone()).toBe(true);
    });

    it('throws error when data is null', async () => {
      const scope = nock(UAT_ORIGIN)
        .get(CONFIG_PATH)
        .reply(200, { data: null });

      const service = createService();

      await expect(service.fetchConfig()).rejects.toThrow(Error);
      expect(scope.isDone()).toBe(true);
    });

    it('throws error when data.chains is not an array', async () => {
      const scope = nock(UAT_ORIGIN)
        .get(CONFIG_PATH)
        .reply(200, {
          data: { version: '1', timestamp: 0, chains: 'not-an-array' },
        });

      const service = createService();

      await expect(service.fetchConfig()).rejects.toThrow(Error);
      expect(scope.isDone()).toBe(true);
    });

    it('throws error on HTTP error status', async () => {
      const scope = nock(UAT_ORIGIN)
        .get(CONFIG_PATH)
        .reply(500, 'Internal Server Error');

      const service = createService({
        policyOptions: { maxRetries: 0 },
      });

      await expect(service.fetchConfig()).rejects.toMatchObject(
        expect.objectContaining({
          message: 'Failed to fetch config: 500 Internal Server Error',
        }),
      );
      expect(scope.isDone()).toBe(true);
    });

    it('handles network errors', async () => {
      const customFetch = vi
        .fn()
        .mockRejectedValue(new Error('Network connection failed'));

      const service = createService({
        fetch: customFetch,
      });

      await expect(service.fetchConfig()).rejects.toMatchObject(
        expect.objectContaining({ message: 'Network connection failed' }),
      );
    });

    it('retries on failure', async () => {
      nock(UAT_ORIGIN).get(CONFIG_PATH).replyWithError('Network error');
      nock(UAT_ORIGIN).get(CONFIG_PATH).replyWithError('Network error');
      const successScope = nock(UAT_ORIGIN)
        .get(CONFIG_PATH)
        .reply(200, MOCK_API_RESPONSE);

      const service = createService({
        policyOptions: { maxRetries: 2 },
      });

      const result = await service.fetchConfig();

      expect(result).toMatchObject({ modified: true, data: MOCK_API_RESPONSE });
      expect(successScope.isDone()).toBe(true);
    });
  });

  describe('custom fetch function', () => {
    it('uses custom fetch function when provided', async () => {
      const customFetch = vi.fn().mockResolvedValue(
        // eslint-disable-next-line no-restricted-globals
        new Response(JSON.stringify(MOCK_API_RESPONSE), {
          status: 200,
          headers: { ETag: '"custom-etag"' },
        }),
      );

      const service = createService({
        fetch: customFetch,
      });

      const result = await service.fetchConfig();

      expect(customFetch).toHaveBeenCalled();
      expect(result).toMatchObject({ modified: true, data: MOCK_API_RESPONSE });
    });
  });
});

describe('ConfigRegistryApiService - fetchEventsConfig', () => {
  describe('URL by env', () => {
    it('uses UAT URL when env is UAT', async () => {
      const scope = nock(UAT_ORIGIN)
        .get(EVENTS_CONFIG_PATH)
        .reply(200, MOCK_EVENTS_CONFIG_RESPONSE);

      const service = createService({ env: ConfigRegistryApiEnv.UAT });
      await service.fetchEventsConfig();
      expect(scope.isDone()).toBe(true);
    });

    it('uses DEV URL when env is DEV', async () => {
      const scope = nock(DEV_ORIGIN)
        .get(EVENTS_CONFIG_PATH)
        .reply(200, MOCK_EVENTS_CONFIG_RESPONSE);

      const service = createService({ env: ConfigRegistryApiEnv.DEV });
      await service.fetchEventsConfig();
      expect(scope.isDone()).toBe(true);
    });

    it('uses PRD URL when env is PRD', async () => {
      const scope = nock(PRD_ORIGIN)
        .get(EVENTS_CONFIG_PATH)
        .reply(200, MOCK_EVENTS_CONFIG_RESPONSE);

      const service = createService({ env: ConfigRegistryApiEnv.PRD });
      await service.fetchEventsConfig();
      expect(scope.isDone()).toBe(true);
    });
  });

  it('fetches events config from API successfully', async () => {
    const scope = nock(UAT_ORIGIN)
      .get(EVENTS_CONFIG_PATH)
      .reply(200, MOCK_EVENTS_CONFIG_RESPONSE, {
        ETag: '"events-etag-123"',
      });

    const service = createService();
    const result = await service.fetchEventsConfig();

    expect(result).toMatchObject({
      modified: true,
      etag: '"events-etag-123"',
      data: MOCK_EVENTS_CONFIG_RESPONSE,
    });
    expect(scope.isDone()).toBe(true);
  });

  it('handles 304 Not Modified response', async () => {
    const etag = '"events-etag-123"';
    nock(UAT_ORIGIN)
      .get(EVENTS_CONFIG_PATH)
      .matchHeader('If-None-Match', etag)
      .reply(304);

    const service = createService();
    const result = await service.fetchEventsConfig({ etag });

    expect(result.modified).toBe(false);
    expect(result.data).toBeNull();
  });

  it('returns cached data when 304 is received and service has prior successful response', async () => {
    const etag = '"events-etag-123"';
    nock(UAT_ORIGIN)
      .get(EVENTS_CONFIG_PATH)
      .reply(200, MOCK_EVENTS_CONFIG_RESPONSE, { ETag: etag });

    const service = createService();
    await service.fetchEventsConfig();

    nock(UAT_ORIGIN)
      .get(EVENTS_CONFIG_PATH)
      .matchHeader('If-None-Match', etag)
      .reply(304);

    const result = await service.fetchEventsConfig({ etag });

    expect(result.modified).toBe(false);
    expect(result.data).toStrictEqual(MOCK_EVENTS_CONFIG_RESPONSE);
  });

  it('throws error on invalid response structure', async () => {
    nock(UAT_ORIGIN).get(EVENTS_CONFIG_PATH).reply(200, { invalid: 'data' });

    const service = createService();

    await expect(service.fetchEventsConfig()).rejects.toThrow(Error);
  });

  it('throws error on HTTP error status', async () => {
    nock(UAT_ORIGIN)
      .get(EVENTS_CONFIG_PATH)
      .reply(500, 'Internal Server Error');

    const service = createService({
      policyOptions: { maxRetries: 0 },
    });

    await expect(service.fetchEventsConfig()).rejects.toMatchObject(
      expect.objectContaining({
        message: 'Failed to fetch events config: 500 Internal Server Error',
      }),
    );
  });
});

describe('ConfigRegistryApiService - fetchChinaEndpointMap', () => {
  describe('URL by env', () => {
    it('uses UAT URL when env is UAT', async () => {
      const scope = nock(UAT_ORIGIN)
        .get(CHINA_ENDPOINT_MAP_PATH)
        .reply(200, MOCK_CHINA_ENDPOINT_MAP_RESPONSE);

      const service = createService({ env: ConfigRegistryApiEnv.UAT });
      await service.fetchChinaEndpointMap();
      expect(scope.isDone()).toBe(true);
    });

    it('uses DEV URL when env is DEV', async () => {
      const scope = nock(DEV_ORIGIN)
        .get(CHINA_ENDPOINT_MAP_PATH)
        .reply(200, MOCK_CHINA_ENDPOINT_MAP_RESPONSE);

      const service = createService({ env: ConfigRegistryApiEnv.DEV });
      await service.fetchChinaEndpointMap();
      expect(scope.isDone()).toBe(true);
    });

    it('uses PRD URL when env is PRD', async () => {
      const scope = nock(PRD_ORIGIN)
        .get(CHINA_ENDPOINT_MAP_PATH)
        .reply(200, MOCK_CHINA_ENDPOINT_MAP_RESPONSE);

      const service = createService({ env: ConfigRegistryApiEnv.PRD });
      await service.fetchChinaEndpointMap();
      expect(scope.isDone()).toBe(true);
    });
  });

  it('fetches China endpoint map from API successfully', async () => {
    const scope = nock(UAT_ORIGIN)
      .get(CHINA_ENDPOINT_MAP_PATH)
      .reply(200, MOCK_CHINA_ENDPOINT_MAP_RESPONSE, {
        ETag: '"china-map-etag-1"',
      });

    const service = createService();
    const result = await service.fetchChinaEndpointMap();

    expect(result).toMatchObject({
      modified: true,
      etag: '"china-map-etag-1"',
      data: MOCK_CHINA_ENDPOINT_MAP_RESPONSE,
    });
    expect(scope.isDone()).toBe(true);
  });

  it('handles 304 Not Modified response and returns cached data when available', async () => {
    const etag = '"china-map-etag-1"';
    nock(UAT_ORIGIN)
      .get(CHINA_ENDPOINT_MAP_PATH)
      .reply(200, MOCK_CHINA_ENDPOINT_MAP_RESPONSE, { ETag: etag });

    const service = createService();
    await service.fetchChinaEndpointMap();

    nock(UAT_ORIGIN)
      .get(CHINA_ENDPOINT_MAP_PATH)
      .matchHeader('If-None-Match', etag)
      .reply(304);

    const result = await service.fetchChinaEndpointMap({ etag });

    expect(result.modified).toBe(false);
    expect(result.data).toStrictEqual(MOCK_CHINA_ENDPOINT_MAP_RESPONSE);
  });

  it('handles 304 Not Modified response with null data when cache is empty', async () => {
    const etag = '"china-map-etag-cold"';
    nock(UAT_ORIGIN)
      .get(CHINA_ENDPOINT_MAP_PATH)
      .matchHeader('If-None-Match', etag)
      .reply(304, '', { ETag: etag });

    const service = createService();
    const result = await service.fetchChinaEndpointMap({ etag });

    expect(result).toStrictEqual({
      modified: false,
      etag,
      data: null,
    });
  });

  it('throws error on invalid response structure', async () => {
    nock(UAT_ORIGIN)
      .get(CHINA_ENDPOINT_MAP_PATH)
      .reply(200, { invalid: 'data' });

    const service = createService();

    await expect(service.fetchChinaEndpointMap()).rejects.toThrow(Error);
  });

  it('throws error on HTTP error status', async () => {
    nock(UAT_ORIGIN)
      .get(CHINA_ENDPOINT_MAP_PATH)
      .reply(500, 'Internal Server Error');

    const service = createService({
      policyOptions: { maxRetries: 0 },
    });

    await expect(service.fetchChinaEndpointMap()).rejects.toMatchObject(
      expect.objectContaining({
        message:
          'Failed to fetch China endpoint map: 500 Internal Server Error',
      }),
    );
  });
});
