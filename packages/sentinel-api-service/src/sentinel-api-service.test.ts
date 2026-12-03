import { HttpError } from '@metamask/controller-utils';
import { Messenger, MOCK_ANY_NAMESPACE } from '@metamask/messenger';
import type {
  MockAnyNamespace,
  MessengerActions,
  MessengerEvents,
} from '@metamask/messenger';
import { validate } from '@metamask/superstruct';
import type { Hex } from '@metamask/utils';
import nock from 'nock';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  BASE_URL_TEMPLATE,
  ENVIRONMENT_DOMAIN,
  NETWORKS_STALE_TIME_MS,
  NETWORKS_SUBDOMAIN,
  RPC_METHOD_SEND_RELAY,
  RPC_METHOD_SIMULATE,
  SentinelEnvironment,
  serviceName,
} from './constants.js';
import {
  SentinelApiResponseValidationError,
  SentinelChainNotSupportedError,
  SentinelJsonRpcError,
} from './errors.js';
import { SentinelApiService } from './sentinel-api-service.js';
import { SentinelBatchStatusResponseStruct } from './structs.js';
import {
  SentinelFeature,
  SentinelKind,
  SentinelProductFeature,
  SentinelSmartTransactionStatus,
} from './types.js';
import type {
  SentinelApiServiceMessenger,
  SentinelApiServiceOptions,
  SentinelApiServiceTraceCallback,
  SentinelApiServiceTraceRequest,
  SentinelBatchStatusRequest,
  SentinelCancelRequest,
  SentinelGetFeesRequest,
  SentinelRelaySubmitRequest,
  SentinelSimulationRequest,
  SentinelSubmitTransactionsRequest,
} from './types.js';
import { TRACES } from './types.js';

// ============================================================
// Fixtures
// ============================================================

const CHAIN_ID_MAINNET = '0x1' as Hex;
const CHAIN_ID_OPTIMISM = '0xa' as Hex;
const CHAIN_ID_UNKNOWN = '0x539' as Hex; // 1337
const MAINNET_SUBDOMAIN = 'ethereum-mainnet';
const UUID = '11111111-1111-1111-1111-111111111111';

/**
 * Builds the base URL for a subdomain in a given environment, mirroring the
 * service's internal `#buildUrl`.
 *
 * @param subdomain - The network subdomain.
 * @param environment - The Sentinel environment. Defaults to `Prod`.
 * @returns The full base URL.
 */
function buildUrl(
  subdomain: string,
  environment: SentinelEnvironment = SentinelEnvironment.Prod,
): string {
  return BASE_URL_TEMPLATE.replace('{0}', subdomain).replace(
    '{1}',
    ENVIRONMENT_DOMAIN[environment],
  );
}

const NETWORKS_URL = buildUrl(NETWORKS_SUBDOMAIN);
const MAINNET_URL = buildUrl(MAINNET_SUBDOMAIN);
const OPTIMISM_URL = buildUrl('optimism-mainnet');
const BASE_MAINNET_URL = buildUrl('base-mainnet');

const MOCK_NETWORKS = {
  '1': {
    network: MAINNET_SUBDOMAIN,
    confirmations: true,
    relayTransactions: true,
    smartTransactions: true,
    sendBundle: true,
    sponsorship: {
      enabled: true,
      rules: [{ name: 'UniswapSponsorshipRule' }],
    },
    chainID: 1,
  },
  '10': {
    network: 'optimism-mainnet',
    confirmations: true,
    relayTransactions: false,
  },
  '137': {
    network: 'polygon-mainnet',
  },
  // `confirmations` disabled: smart-transaction endpoints must be rejected.
  '56': {
    network: 'bsc-mainnet',
    confirmations: false,
    smartTransactions: true,
  },
  // `smartTransactions` is a liveness signal that can flip, so the
  // smart-transaction endpoints must not depend on it.
  '8453': {
    network: 'base-mainnet',
    confirmations: true,
    smartTransactions: false,
  },
};

const MOCK_NETWORK = {
  chainID: 10,
  confirmations: true,
  cubistSigners: [
    '0xB01caEa8c6C47bbf4F4b4c5080Ca642043359C2E',
    '0xB42F812A44c22cc6b861478900401ee759EbEAD6',
  ],
  name: 'Optimism Mainnet',
  network: 'optimism-mainnet',
  relayTransactions: true,
  sendBundle: false,
  simulationIncludeFees: true,
  smartTransactions: true,
};

const MOCK_SIMULATION_RESPONSE = {
  transactions: [{}],
  sponsorship: { isSponsored: true },
};

const MOCK_SIMULATION_REQUEST: SentinelSimulationRequest = {
  transactions: [
    {
      from: '0x1111111111111111111111111111111111111111',
      to: '0x2222222222222222222222222222222222222222',
      value: '0x0',
    },
  ],
};

const CHAIN_ID_NO_CONFIRMATIONS = '0x38' as Hex; // 56
const CHAIN_ID_SMART_TRANSACTIONS_DISABLED = '0x2105' as Hex; // 8453

const MOCK_FEES_REQUEST: SentinelGetFeesRequest = {
  chainId: CHAIN_ID_MAINNET,
  transactions: [
    {
      from: '0x1111111111111111111111111111111111111111',
      to: '0x2222222222222222222222222222222222222222',
      data: '0x',
      value: '0x0',
    },
  ],
};

const MOCK_SUBMIT_TX =
  '0xf86c098504a817c800825208943535353535353535353535353535353535353535880de0b6b3a76400008025a02b79f322a625d623a2bb2911e0c6b3e7eaf741a7c7c5d2e8c67ef3ff4acf146ca01ae168fea63dc3391b75b586c8a7c0cb55cdf3b8e2e4d8e097957a3a56c6f2c5' as Hex;

const MOCK_SUBMIT_REQUEST: SentinelSubmitTransactionsRequest = {
  chainId: CHAIN_ID_MAINNET,
  rawTxs: [MOCK_SUBMIT_TX],
};

const MOCK_SUBMIT_RESPONSE = {
  uuid: 'dP23W7c2kt4FK9TmXOkz1UM2F20',
};

const MOCK_CANCEL_REQUEST: SentinelCancelRequest = {
  chainId: CHAIN_ID_MAINNET,
  uuid: UUID,
};

const MOCK_CANCEL_RESPONSE = {
  uuid: UUID,
  affected: 1,
  cancelled: true,
};

const UUID_2 = '22222222-2222-2222-2222-222222222222';

const MOCK_BATCH_STATUS_REQUEST: SentinelBatchStatusRequest = {
  chainId: CHAIN_ID_MAINNET,
  uuids: [UUID, UUID_2],
};

/**
 * Body produced by the Sentinel `GET /batchStatus` handler for two pending
 * transactions. Raw JSON, so a dropped or renamed field is not rewritten to
 * match `SentinelBatchedTransactionStatus`.
 */
const BATCH_STATUS_RESPONSE_FIXTURE: unknown = JSON.parse(
  readFileSync(
    new URL('./fixtures/batch-status.response.json', import.meta.url),
    'utf8',
  ),
);

const MOCK_FEES_RESPONSE = {
  txs: [
    {
      fees: [{ maxFeePerGas: 2, maxPriorityFeePerGas: 1 }],
      cancelFees: [{ maxFeePerGas: 3, maxPriorityFeePerGas: 1 }],
      feeEstimate: 42000,
      gasLimit: 21000,
      gasUsed: 21000,
    },
  ],
};

const MOCK_RELAY_REQUEST: SentinelRelaySubmitRequest = {
  chainId: CHAIN_ID_MAINNET,
  data: '0xdeadbeef',
  to: '0x2222222222222222222222222222222222222222',
};

// ============================================================
// Messenger helpers
// ============================================================

type RootMessenger = Messenger<
  MockAnyNamespace,
  MessengerActions<SentinelApiServiceMessenger>,
  MessengerEvents<SentinelApiServiceMessenger>
>;

/**
 * Creates a root messenger for tests.
 *
 * @returns A new root messenger.
 */
function createRootMessenger(): RootMessenger {
  return new Messenger({ namespace: MOCK_ANY_NAMESPACE });
}

/**
 * Creates a service-scoped messenger parented to the root.
 *
 * @param rootMessenger - The root messenger.
 * @returns A new service messenger.
 */
function createServiceMessenger(
  rootMessenger: RootMessenger,
): SentinelApiServiceMessenger {
  return new Messenger({
    namespace: serviceName,
    parent: rootMessenger,
  });
}

/**
 * Constructs a service under test with its messengers.
 *
 * @param options - Constructor options forwarded to the service (minus the
 * messenger, which is created here).
 * @param options.clientId - The client identifier sent as `X-Client-Id`.
 * @param options.clientVersion - The client version sent as `X-Client-Version`.
 * @param options.fetch - A custom `fetch` implementation.
 * @param options.environment - The Sentinel environment to target.
 * @param options.policyOptions - Options forwarded to `createServicePolicy`.
 * @param options.trace - Optional callback that records request traces.
 * @returns The service and its messengers.
 */
function createService(
  options: {
    clientId?: string;
    clientVersion?: string;
    fetch?: typeof fetch;
    environment?: SentinelEnvironment;
    policyOptions?: SentinelApiServiceOptions['policyOptions'];
    trace?: SentinelApiServiceOptions['trace'];
  } = {},
): {
  service: SentinelApiService;
  rootMessenger: RootMessenger;
  messenger: SentinelApiServiceMessenger;
} {
  const rootMessenger = createRootMessenger();
  const messenger = createServiceMessenger(rootMessenger);
  rootMessenger.delegate({
    messenger,
    actions: ['AuthenticationController:getBearerToken'],
    events: [],
  });
  const service = new SentinelApiService({ messenger, ...options });
  return { service, rootMessenger, messenger };
}

/**
 * Registers a `AuthenticationController:getBearerToken` handler on the root
 * messenger.
 *
 * @param rootMessenger - The root messenger.
 * @param handler - The handler to register.
 */
function registerBearerToken(
  rootMessenger: RootMessenger,
  handler: () => Promise<string>,
): void {
  rootMessenger.registerActionHandler(
    'AuthenticationController:getBearerToken',
    handler,
  );
}

/**
 * Mocks the `/networks` registry response.
 *
 * @param times - How many times to allow the request. Defaults to 1.
 * @returns The nock scope.
 */
function mockNetworks(times = 1): nock.Scope {
  return nock(NETWORKS_URL)
    .get('/networks')
    .times(times)
    .reply(200, MOCK_NETWORKS);
}

/**
 * Makes `AbortSignal.timeout` use `setTimeout`, since Node's native timer is
 * not controlled by fake timers.
 */
function mockAbortSignalTimeout(): void {
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((delay) => {
    const controller = new AbortController();
    setTimeout(
      () =>
        controller.abort(new DOMException('Signal timed out', 'TimeoutError')),
      delay,
    );
    return controller.signal;
  });
}

// ============================================================
// Tests
// ============================================================

describe('SentinelApiService', () => {
  afterEach(() => {
    nock.cleanAll();
  });

  describe('errors', () => {
    it('builds a chain-not-supported message with a capability', () => {
      const error = new SentinelChainNotSupportedError('0x1', 'confirmations');
      expect(error.message).toBe(
        "Sentinel API: Does not support 'confirmations' for chain 0x1",
      );
    });

    it('builds a chain-not-supported message without a capability', () => {
      const error = new SentinelChainNotSupportedError('0x1');
      expect(error.message).toBe('Sentinel API: Does not support chain 0x1');
    });

    it('uses a default validation-error message', () => {
      const error = new SentinelApiResponseValidationError();
      expect(error.message).toBe('Sentinel API: Malformed response received');
    });

    it('captures a JSON-RPC error code', () => {
      const error = new SentinelJsonRpcError('boom', -32000);
      expect(error.code).toBe(-32000);
    });
  });

  describe('enums', () => {
    it('exposes smart-transaction status values', () => {
      expect(SentinelSmartTransactionStatus.Pending).toBe('PENDING');
      expect(SentinelSmartTransactionStatus.Validated).toBe('VALIDATED');
      expect(SentinelSmartTransactionStatus.Failed).toBe('FAILED');
    });

    it('exposes feature and kind values', () => {
      expect(SentinelFeature.Sponsored).toBe('sponsored');
      expect(SentinelKind.GaslessEIP7702).toBe('gaslessEIP7702');
      expect(SentinelProductFeature.Swap).toBe('Swap');
    });
  });

  describe('constructor', () => {
    it('initializes with the expected service name', () => {
      const { service } = createService();
      expect(service.name).toBe(serviceName);
      service.destroy();
    });

    it('accepts a custom fetch implementation', async () => {
      const customFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => MOCK_NETWORKS,
      });
      const { service } = createService({
        fetch: customFetch as unknown as typeof fetch,
      });

      const result = await service.getNetworks();
      expect(result).toStrictEqual(MOCK_NETWORKS);
      expect(customFetch).toHaveBeenCalledWith(`${NETWORKS_URL}networks`, {
        headers: {},
      });
      service.destroy();
    });
  });

  describe('authentication headers', () => {
    it('sends client identity headers when configured', async () => {
      const { service } = createService({
        clientId: 'extension',
        clientVersion: '12.5.0',
      });
      const scope = nock(NETWORKS_URL, {
        reqheaders: {
          'x-client-id': 'extension',
          'x-client-version': '12.5.0',
        },
      })
        .get('/networks')
        .reply(200, MOCK_NETWORKS);

      const result = await service.getNetworks();
      expect(result).toStrictEqual(MOCK_NETWORKS);
      scope.done();
      service.destroy();
    });

    it('attaches a bearer token from the AuthenticationController', async () => {
      const { service, rootMessenger } = createService({ clientId: 'mobile' });
      registerBearerToken(rootMessenger, async () => 'jwt-token');
      const scope = nock(NETWORKS_URL, {
        reqheaders: {
          'x-client-id': 'mobile',
          authorization: 'Bearer jwt-token',
        },
      })
        .get('/networks')
        .reply(200, MOCK_NETWORKS);

      const result = await service.getNetworks();
      expect(result).toStrictEqual(MOCK_NETWORKS);
      scope.done();
      service.destroy();
    });

    it('proceeds unauthenticated when token retrieval fails', async () => {
      const { service, rootMessenger } = createService();
      registerBearerToken(rootMessenger, async () => {
        throw new Error('locked');
      });
      const scope = nock(NETWORKS_URL, {
        badheaders: ['authorization'],
      })
        .get('/networks')
        .reply(200, MOCK_NETWORKS);

      const result = await service.getNetworks();
      expect(result).toStrictEqual(MOCK_NETWORKS);
      scope.done();
      service.destroy();
    });

    it('omits the bearer header when the token is empty', async () => {
      const { service, rootMessenger } = createService();
      registerBearerToken(rootMessenger, async () => '');
      const scope = nock(NETWORKS_URL, {
        badheaders: ['authorization'],
      })
        .get('/networks')
        .reply(200, MOCK_NETWORKS);

      const result = await service.getNetworks();
      expect(result).toStrictEqual(MOCK_NETWORKS);
      scope.done();
      service.destroy();
    });

    it('sends auth headers on JSON-RPC (relay) requests', async () => {
      const { service, rootMessenger } = createService({
        clientId: 'extension',
      });
      registerBearerToken(rootMessenger, async () => 'jwt-token');
      mockNetworks();
      const scope = nock(MAINNET_URL, {
        reqheaders: {
          'x-client-id': 'extension',
          authorization: 'Bearer jwt-token',
          'content-type': 'application/json',
        },
      })
        .post('/')
        .reply(200, { jsonrpc: '2.0', id: '1', result: { uuid: UUID } });

      const result = await service.submitRelayTransaction(MOCK_RELAY_REQUEST);
      expect(result).toStrictEqual({ uuid: UUID });
      scope.done();
      service.destroy();
    });
  });

  describe('getNetworks', () => {
    it('returns the network registry', async () => {
      const { service } = createService();
      mockNetworks();

      const result = await service.getNetworks();
      expect(result).toStrictEqual(MOCK_NETWORKS);
      service.destroy();
    });

    it('caches the registry across calls', async () => {
      const { service } = createService();
      mockNetworks(1);

      const first = await service.getNetworks();
      const second = await service.getNetworks();
      expect(first).toStrictEqual(second);
      service.destroy();
    });

    it('throws HttpError on non-2xx response', async () => {
      const { service } = createService();
      nock(NETWORKS_URL).get('/networks').once().reply(500);

      await expect(service.getNetworks()).rejects.toThrow(HttpError);
      service.destroy();
    });

    it('throws a validation error on a malformed response', async () => {
      const { service } = createService();
      nock(NETWORKS_URL)
        .get('/networks')
        .once()
        .reply(200, { '1': { confirmations: true } });

      await expect(service.getNetworks()).rejects.toThrow(
        SentinelApiResponseValidationError,
      );
      service.destroy();
    });

    it('throws a validation error when sponsorship is malformed', async () => {
      const { service } = createService();
      nock(NETWORKS_URL)
        .get('/networks')
        .once()
        .reply(200, {
          '1': {
            network: MAINNET_SUBDOMAIN,
            sponsorship: { enabled: 'yes' },
          },
        });

      await expect(service.getNetworks()).rejects.toThrow(
        SentinelApiResponseValidationError,
      );
      service.destroy();
    });

    it('is callable via messenger action', async () => {
      const { service, rootMessenger } = createService();
      mockNetworks();

      const result = await rootMessenger.call('SentinelApiService:getNetworks');
      expect(result).toStrictEqual(MOCK_NETWORKS);
      service.destroy();
    });

    it('refetches the registry once the cache is stale', async () => {
      const { service } = createService();
      const now = Date.now();
      const dateNowSpy = vi.spyOn(Date, 'now').mockReturnValue(now);
      const scope = mockNetworks(2);

      await service.getNetworks();
      dateNowSpy.mockReturnValue(now + NETWORKS_STALE_TIME_MS - 1);
      await service.getNetworks();
      expect(scope.pendingMocks()).toHaveLength(1);

      dateNowSpy.mockReturnValue(now + NETWORKS_STALE_TIME_MS + 1);
      await service.getNetworks();
      scope.done();

      dateNowSpy.mockRestore();
      service.destroy();
    });
  });

  describe('getNetwork', () => {
    it('returns the network configuration from the network subdomain', async () => {
      const { service } = createService();
      mockNetworks();
      const networkWithSponsorship = {
        ...MOCK_NETWORK,
        sponsorship: {
          enabled: true,
          rules: [{ name: 'UniswapSponsorshipRule' }],
        },
      };
      nock(OPTIMISM_URL).get('/network').reply(200, networkWithSponsorship);

      const result = await service.getNetwork(CHAIN_ID_OPTIMISM);
      expect(result).toStrictEqual(networkWithSponsorship);
      service.destroy();
    });

    it('requests a fresh network configuration on every call', async () => {
      const { service } = createService();
      mockNetworks();
      const scope = nock(OPTIMISM_URL)
        .get('/network')
        .twice()
        .reply(200, MOCK_NETWORK);

      await service.getNetwork(CHAIN_ID_OPTIMISM);
      await service.getNetwork(CHAIN_ID_OPTIMISM);

      expect(scope.isDone()).toBe(true);
      service.destroy();
    });

    it('caches the network configuration per chain', async () => {
      const { service } = createService();
      mockNetworks();
      const mainnetNetwork = { ...MOCK_NETWORKS['1'], cubistSigners: [] };
      nock(MAINNET_URL).get('/network').once().reply(200, mainnetNetwork);
      nock(OPTIMISM_URL).get('/network').once().reply(200, MOCK_NETWORK);

      expect(await service.getNetwork(CHAIN_ID_MAINNET)).toStrictEqual(
        mainnetNetwork,
      );
      expect(await service.getNetwork(CHAIN_ID_OPTIMISM)).toStrictEqual(
        MOCK_NETWORK,
      );
      service.destroy();
    });

    it('throws when the chain is not in the registry', async () => {
      const { service } = createService();
      mockNetworks();

      await expect(service.getNetwork(CHAIN_ID_UNKNOWN)).rejects.toThrow(
        new SentinelChainNotSupportedError(CHAIN_ID_UNKNOWN),
      );
      service.destroy();
    });

    it('throws HttpError on non-2xx response', async () => {
      const { service } = createService();
      mockNetworks();
      nock(OPTIMISM_URL).get('/network').once().reply(500);

      await expect(service.getNetwork(CHAIN_ID_OPTIMISM)).rejects.toThrow(
        HttpError,
      );
      service.destroy();
    });

    it('throws a validation error on a malformed response', async () => {
      const { service } = createService();
      mockNetworks();
      nock(OPTIMISM_URL)
        .get('/network')
        .once()
        .reply(200, { ...MOCK_NETWORK, cubistSigners: ['not-an-address'] });

      await expect(service.getNetwork(CHAIN_ID_OPTIMISM)).rejects.toThrow(
        SentinelApiResponseValidationError,
      );
      service.destroy();
    });

    it('sends auth headers', async () => {
      const { service, rootMessenger } = createService({
        clientId: 'extension',
      });
      registerBearerToken(rootMessenger, async () => 'jwt-token');
      mockNetworks();
      const scope = nock(OPTIMISM_URL, {
        reqheaders: {
          'x-client-id': 'extension',
          authorization: 'Bearer jwt-token',
        },
      })
        .get('/network')
        .reply(200, MOCK_NETWORK);

      const result = await service.getNetwork(CHAIN_ID_OPTIMISM);
      expect(result).toStrictEqual(MOCK_NETWORK);
      scope.done();
      service.destroy();
    });

    it('is callable via messenger action', async () => {
      const { service, rootMessenger } = createService();
      mockNetworks();
      nock(OPTIMISM_URL).get('/network').reply(200, MOCK_NETWORK);

      const result = await rootMessenger.call(
        'SentinelApiService:getNetwork',
        CHAIN_ID_OPTIMISM,
      );
      expect(result).toStrictEqual(MOCK_NETWORK);
      service.destroy();
    });
  });

  describe('simulateTransactions', () => {
    it('returns the simulation response', async () => {
      const { service } = createService();
      mockNetworks();
      nock(MAINNET_URL)
        .post('/', (body) => body.method === RPC_METHOD_SIMULATE)
        .reply(200, {
          jsonrpc: '2.0',
          id: '1',
          result: MOCK_SIMULATION_RESPONSE,
        });

      const result = await service.simulateTransactions(
        CHAIN_ID_MAINNET,
        MOCK_SIMULATION_REQUEST,
      );
      expect(result).toStrictEqual(MOCK_SIMULATION_RESPONSE);
      service.destroy();
    });

    it('routes the request through the URL returned by the getUrl callback', async () => {
      const { service } = createService();
      mockNetworks();
      const proxyUrl = 'https://proxy.example.com/proxy';
      nock('https://proxy.example.com')
        .post('/proxy', (body) => body.method === RPC_METHOD_SIMULATE)
        .reply(200, {
          jsonrpc: '2.0',
          id: '1',
          result: MOCK_SIMULATION_RESPONSE,
        });

      const getUrl = vi.fn().mockReturnValue(proxyUrl);
      const result = await service.simulateTransactions(
        CHAIN_ID_MAINNET,
        MOCK_SIMULATION_REQUEST,
        { getUrl },
      );

      expect(getUrl).toHaveBeenCalledWith(MAINNET_URL);
      expect(result).toStrictEqual(MOCK_SIMULATION_RESPONSE);
      service.destroy();
    });

    it('throws when simulation is not supported for the chain', async () => {
      const { service } = createService();
      mockNetworks();

      await expect(
        service.simulateTransactions(CHAIN_ID_UNKNOWN, MOCK_SIMULATION_REQUEST),
      ).rejects.toThrow(SentinelChainNotSupportedError);
      service.destroy();
    });

    it('throws SentinelJsonRpcError on a JSON-RPC error', async () => {
      const { service } = createService();
      mockNetworks();
      nock(MAINNET_URL)
        .post('/')
        .reply(200, {
          jsonrpc: '2.0',
          id: '1',
          error: { code: -32000, message: 'boom' },
        });

      await expect(
        service.simulateTransactions(CHAIN_ID_MAINNET, MOCK_SIMULATION_REQUEST),
      ).rejects.toThrow(SentinelJsonRpcError);
      service.destroy();
    });

    it('throws HttpError on a non-2xx response', async () => {
      const { service } = createService();
      mockNetworks();
      nock(MAINNET_URL).post('/').once().reply(500);

      await expect(
        service.simulateTransactions(CHAIN_ID_MAINNET, MOCK_SIMULATION_REQUEST),
      ).rejects.toThrow(HttpError);
      service.destroy();
    });

    it('throws a validation error on a malformed result', async () => {
      const { service } = createService();
      mockNetworks();
      nock(MAINNET_URL)
        .post('/')
        .once()
        .reply(200, { jsonrpc: '2.0', id: '1', result: { unexpected: true } });

      await expect(
        service.simulateTransactions(CHAIN_ID_MAINNET, MOCK_SIMULATION_REQUEST),
      ).rejects.toThrow(SentinelApiResponseValidationError);
      service.destroy();
    });

    it('throws when JSON-RPC response is missing result', async () => {
      const { service } = createService();
      mockNetworks();
      nock(MAINNET_URL)
        .post('/')
        .once()
        .reply(200, { jsonrpc: '2.0', id: '1' });

      await expect(
        service.simulateTransactions(CHAIN_ID_MAINNET, MOCK_SIMULATION_REQUEST),
      ).rejects.toThrow(SentinelJsonRpcError);
      service.destroy();
    });

    it('is callable via messenger action', async () => {
      const { service, rootMessenger } = createService();
      mockNetworks();
      nock(MAINNET_URL).post('/').reply(200, {
        jsonrpc: '2.0',
        id: '1',
        result: MOCK_SIMULATION_RESPONSE,
      });

      const result = await rootMessenger.call(
        'SentinelApiService:simulateTransactions',
        CHAIN_ID_MAINNET,
        MOCK_SIMULATION_REQUEST,
      );
      expect(result).toStrictEqual(MOCK_SIMULATION_RESPONSE);
      service.destroy();
    });

    it('does not dedupe concurrent simulations for different requests on the same chain', async () => {
      const { service } = createService();
      mockNetworks();

      const requestA: SentinelSimulationRequest = {
        transactions: [
          {
            from: '0x1111111111111111111111111111111111111111',
            to: '0x2222222222222222222222222222222222222222',
            value: '0x0',
          },
        ],
      };
      const requestB: SentinelSimulationRequest = {
        transactions: [
          {
            from: '0x3333333333333333333333333333333333333333',
            to: '0x4444444444444444444444444444444444444444',
            value: '0x1',
          },
        ],
      };
      const responseA = { transactions: [{ return: '0xa' }] };
      const responseB = { transactions: [{ return: '0xb' }] };

      nock(MAINNET_URL)
        .post(
          '/',
          (body) =>
            body.method === RPC_METHOD_SIMULATE &&
            body.params[0].transactions[0].from ===
              '0x1111111111111111111111111111111111111111',
        )
        .reply(200, { jsonrpc: '2.0', id: '1', result: responseA });
      nock(MAINNET_URL)
        .post(
          '/',
          (body) =>
            body.method === RPC_METHOD_SIMULATE &&
            body.params[0].transactions[0].from ===
              '0x3333333333333333333333333333333333333333',
        )
        .reply(200, { jsonrpc: '2.0', id: '1', result: responseB });

      const [resultA, resultB] = await Promise.all([
        service.simulateTransactions(CHAIN_ID_MAINNET, requestA),
        service.simulateTransactions(CHAIN_ID_MAINNET, requestB),
      ]);
      expect(resultA).toStrictEqual(responseA);
      expect(resultB).toStrictEqual(responseB);
      service.destroy();
    });

    describe('tracing', () => {
      /**
       * Builds a trace callback that runs the provided function.
       *
       * @returns The trace callback spy.
       */
      function createTraceCallback(): SentinelApiServiceTraceCallback {
        return vi.fn(
          async (
            _request: SentinelApiServiceTraceRequest,
            fn?: () => unknown,
          ) => {
            return await Promise.resolve(fn?.());
          },
        ) as SentinelApiServiceTraceCallback;
      }

      it('traces a successful simulation', async () => {
        const trace = createTraceCallback();
        const { service } = createService({ trace });
        mockNetworks();
        nock(MAINNET_URL).post('/').reply(200, {
          jsonrpc: '2.0',
          id: '1',
          result: MOCK_SIMULATION_RESPONSE,
        });

        const result = await service.simulateTransactions(
          CHAIN_ID_MAINNET,
          MOCK_SIMULATION_REQUEST,
        );

        expect(result).toStrictEqual(MOCK_SIMULATION_RESPONSE);
        expect(trace).toHaveBeenCalledTimes(1);
        expect(vi.mocked(trace).mock.calls[0]?.[0]).toStrictEqual({
          name: TRACES.SIMULATE_TRANSACTIONS,
          parentContext: undefined,
          startTime: expect.any(Number) as unknown,
          data: {
            chainId: CHAIN_ID_MAINNET,
            transactionCount: MOCK_SIMULATION_REQUEST.transactions.length,
            success: true,
          },
        });
        service.destroy();
      });

      it('nests the trace under the trace context given by the caller', async () => {
        const trace = createTraceCallback();
        const { service } = createService({ trace });
        const traceContext = { id: 'parent-span' };
        mockNetworks();
        nock(MAINNET_URL).post('/').reply(200, {
          jsonrpc: '2.0',
          id: '1',
          result: MOCK_SIMULATION_RESPONSE,
        });

        await service.simulateTransactions(
          CHAIN_ID_MAINNET,
          MOCK_SIMULATION_REQUEST,
          { traceContext },
        );

        expect(vi.mocked(trace).mock.calls[0]?.[0].parentContext).toBe(
          traceContext,
        );
        service.destroy();
      });

      it('records a failed simulation and still throws the request error', async () => {
        const trace = createTraceCallback();
        const { service } = createService({ trace });
        mockNetworks();
        nock(MAINNET_URL)
          .post('/')
          .reply(200, {
            jsonrpc: '2.0',
            id: '1',
            error: { code: -32000, message: 'boom' },
          });

        await expect(
          service.simulateTransactions(
            CHAIN_ID_MAINNET,
            MOCK_SIMULATION_REQUEST,
          ),
        ).rejects.toThrow(SentinelJsonRpcError);

        expect(trace).toHaveBeenCalledTimes(1);
        expect(vi.mocked(trace).mock.calls[0]?.[0]).toStrictEqual({
          name: TRACES.SIMULATE_TRANSACTIONS,
          parentContext: undefined,
          startTime: expect.any(Number) as unknown,
          data: {
            chainId: CHAIN_ID_MAINNET,
            transactionCount: MOCK_SIMULATION_REQUEST.transactions.length,
            success: false,
            errorName: 'SentinelJsonRpcError',
          },
        });
        service.destroy();
      });

      it('records the error type when the request rejects with a non-error', async () => {
        const trace = createTraceCallback();
        const fetchMock = vi
          .fn()
          .mockResolvedValueOnce({
            ok: true,
            status: 200,
            json: async () => MOCK_NETWORKS,
          })
          .mockRejectedValueOnce('boom');
        const { service } = createService({
          trace,
          fetch: fetchMock as unknown as typeof fetch,
        });

        await expect(
          service.simulateTransactions(
            CHAIN_ID_MAINNET,
            MOCK_SIMULATION_REQUEST,
          ),
        ).rejects.toBe('boom');

        expect(vi.mocked(trace).mock.calls[0]?.[0].data).toStrictEqual({
          chainId: CHAIN_ID_MAINNET,
          transactionCount: MOCK_SIMULATION_REQUEST.transactions.length,
          success: false,
          errorName: 'string',
        });
        service.destroy();
      });

      it('returns the simulation when the trace callback throws', async () => {
        const trace = vi.fn(() => {
          throw new Error('trace boom');
        }) as SentinelApiServiceTraceCallback;
        const { service } = createService({ trace });
        mockNetworks();
        nock(MAINNET_URL).post('/').reply(200, {
          jsonrpc: '2.0',
          id: '1',
          result: MOCK_SIMULATION_RESPONSE,
        });

        const result = await service.simulateTransactions(
          CHAIN_ID_MAINNET,
          MOCK_SIMULATION_REQUEST,
        );

        expect(result).toStrictEqual(MOCK_SIMULATION_RESPONSE);
        expect(trace).toHaveBeenCalledTimes(1);
        service.destroy();
      });
    });
  });

  describe('submitRelayTransaction', () => {
    it('returns the relay submit response', async () => {
      const { service } = createService();
      mockNetworks();
      nock(MAINNET_URL)
        .post('/', (body) => body.method === RPC_METHOD_SEND_RELAY)
        .reply(200, { jsonrpc: '2.0', id: '1', result: { uuid: UUID } });

      const result = await service.submitRelayTransaction(MOCK_RELAY_REQUEST);
      expect(result).toStrictEqual({ uuid: UUID });
      service.destroy();
    });

    it('throws when relay is not supported for the chain', async () => {
      const { service } = createService();
      mockNetworks();

      await expect(
        service.submitRelayTransaction({
          ...MOCK_RELAY_REQUEST,
          chainId: '0xa',
        }),
      ).rejects.toThrow(SentinelChainNotSupportedError);
      service.destroy();
    });

    it('throws a validation error on a malformed result', async () => {
      const { service } = createService();
      mockNetworks();
      nock(MAINNET_URL)
        .post('/')
        .once()
        .reply(200, { jsonrpc: '2.0', id: '1', result: {} });

      await expect(
        service.submitRelayTransaction(MOCK_RELAY_REQUEST),
      ).rejects.toThrow(SentinelApiResponseValidationError);
      service.destroy();
    });

    it('is callable via messenger action', async () => {
      const { service, rootMessenger } = createService();
      mockNetworks();
      nock(MAINNET_URL)
        .post('/')
        .reply(200, { jsonrpc: '2.0', id: '1', result: { uuid: UUID } });

      const result = await rootMessenger.call(
        'SentinelApiService:submitRelayTransaction',
        MOCK_RELAY_REQUEST,
      );
      expect(result).toStrictEqual({ uuid: UUID });
      service.destroy();
    });

    it('does not dedupe concurrent relay submissions for different requests on the same chain', async () => {
      const { service } = createService();
      mockNetworks();

      const requestA: SentinelRelaySubmitRequest = {
        chainId: CHAIN_ID_MAINNET,
        data: '0xaaaaaaaa',
        to: '0x2222222222222222222222222222222222222222',
      };
      const requestB: SentinelRelaySubmitRequest = {
        chainId: CHAIN_ID_MAINNET,
        data: '0xbbbbbbbb',
        to: '0x2222222222222222222222222222222222222222',
      };
      const uuidA = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
      const uuidB = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

      nock(MAINNET_URL)
        .post(
          '/',
          (body) =>
            body.method === RPC_METHOD_SEND_RELAY &&
            body.params[0].data === '0xaaaaaaaa',
        )
        .reply(200, { jsonrpc: '2.0', id: '1', result: { uuid: uuidA } });
      nock(MAINNET_URL)
        .post(
          '/',
          (body) =>
            body.method === RPC_METHOD_SEND_RELAY &&
            body.params[0].data === '0xbbbbbbbb',
        )
        .reply(200, { jsonrpc: '2.0', id: '1', result: { uuid: uuidB } });

      const [resultA, resultB] = await Promise.all([
        service.submitRelayTransaction(requestA),
        service.submitRelayTransaction(requestB),
      ]);
      expect(resultA).toStrictEqual({ uuid: uuidA });
      expect(resultB).toStrictEqual({ uuid: uuidB });
      service.destroy();
    });
  });

  describe('getSmartTransaction', () => {
    it('returns a successful status with a hash', async () => {
      const { service } = createService();
      mockNetworks();
      nock(MAINNET_URL)
        .get(`/smart-transactions/${UUID}`)
        .reply(200, {
          transactions: [{ status: 'VALIDATED', hash: '0xhash' }],
        });

      const result = await service.getSmartTransaction({
        chainId: CHAIN_ID_MAINNET,
        uuid: UUID,
      });
      expect(result).toStrictEqual({
        transactions: [{ status: 'VALIDATED', hash: '0xhash' }],
      });
      service.destroy();
    });

    it('includes an errorReason when present', async () => {
      const { service } = createService();
      mockNetworks();
      nock(MAINNET_URL)
        .get(`/smart-transactions/${UUID}`)
        .reply(200, {
          transactions: [{ status: 'FAILED', errorReason: 'reverted' }],
        });

      const result = await service.getSmartTransaction({
        chainId: CHAIN_ID_MAINNET,
        uuid: UUID,
      });
      expect(result).toStrictEqual({
        transactions: [{ status: 'FAILED', errorReason: 'reverted' }],
      });
      service.destroy();
    });

    it('surfaces a null errorReason when the API reports one explicitly', async () => {
      const { service } = createService();
      mockNetworks();
      nock(MAINNET_URL)
        .get(`/smart-transactions/${UUID}`)
        .reply(200, {
          transactions: [{ status: 'PENDING', errorReason: null }],
        });

      const result = await service.getSmartTransaction({
        chainId: CHAIN_ID_MAINNET,
        uuid: UUID,
      });
      expect(result).toStrictEqual({
        transactions: [{ status: 'PENDING', errorReason: null }],
      });
      service.destroy();
    });

    it('returns an empty transactions array when the API reports none', async () => {
      const { service } = createService();
      mockNetworks();
      nock(MAINNET_URL)
        .get(`/smart-transactions/${UUID}`)
        .reply(200, { transactions: [] });

      const result = await service.getSmartTransaction({
        chainId: CHAIN_ID_MAINNET,
        uuid: UUID,
      });
      expect(result).toStrictEqual({ transactions: [] });
      service.destroy();
    });

    it('throws when relay is not supported for the chain', async () => {
      const { service } = createService();
      mockNetworks();

      await expect(
        service.getSmartTransaction({ chainId: '0xa', uuid: UUID }),
      ).rejects.toThrow(SentinelChainNotSupportedError);
      service.destroy();
    });

    it('throws HttpError on a non-2xx response', async () => {
      const { service } = createService();
      mockNetworks();
      nock(MAINNET_URL).get(`/smart-transactions/${UUID}`).once().reply(500);

      await expect(
        service.getSmartTransaction({ chainId: CHAIN_ID_MAINNET, uuid: UUID }),
      ).rejects.toThrow(HttpError);
      service.destroy();
    });

    it('throws a validation error on a malformed response', async () => {
      const { service } = createService();
      mockNetworks();
      nock(MAINNET_URL)
        .get(`/smart-transactions/${UUID}`)
        .once()
        .reply(200, { unexpected: true });

      await expect(
        service.getSmartTransaction({ chainId: CHAIN_ID_MAINNET, uuid: UUID }),
      ).rejects.toThrow(SentinelApiResponseValidationError);
      service.destroy();
    });

    it('is callable via messenger action', async () => {
      const { service, rootMessenger } = createService();
      mockNetworks();
      nock(MAINNET_URL)
        .get(`/smart-transactions/${UUID}`)
        .reply(200, {
          transactions: [{ status: 'VALIDATED', hash: '0xhash' }],
        });

      const result = await rootMessenger.call(
        'SentinelApiService:getSmartTransaction',
        { chainId: CHAIN_ID_MAINNET, uuid: UUID },
      );
      expect(result).toStrictEqual({
        transactions: [{ status: 'VALIDATED', hash: '0xhash' }],
      });
      service.destroy();
    });
  });

  describe('getFees', () => {
    it('returns fee quotes for the chain', async () => {
      const { service } = createService();
      mockNetworks();
      const scope = nock(MAINNET_URL)
        .post('/v1/networks/1/getFees', {
          txs: MOCK_FEES_REQUEST.transactions,
        })
        .reply(200, MOCK_FEES_RESPONSE);

      const result = await service.getFees(MOCK_FEES_REQUEST);

      expect(result).toStrictEqual(MOCK_FEES_RESPONSE);
      expect(scope.isDone()).toBe(true);
      service.destroy();
    });

    it('requests a fresh quote on every call', async () => {
      const { service } = createService();
      mockNetworks();
      const scope = nock(MAINNET_URL)
        .post('/v1/networks/1/getFees')
        .twice()
        .reply(200, MOCK_FEES_RESPONSE);

      await service.getFees(MOCK_FEES_REQUEST);
      await service.getFees(MOCK_FEES_REQUEST);

      expect(scope.isDone()).toBe(true);
      service.destroy();
    });

    it('throws a validation error on a malformed response', async () => {
      const { service } = createService();
      mockNetworks();
      nock(MAINNET_URL)
        .post('/v1/networks/1/getFees')
        .reply(200, { unexpected: true });

      await expect(service.getFees(MOCK_FEES_REQUEST)).rejects.toThrow(
        SentinelApiResponseValidationError,
      );
      service.destroy();
    });

    it('throws when the chain is not in the registry', async () => {
      const { service } = createService();
      mockNetworks();

      await expect(
        service.getFees({
          ...MOCK_FEES_REQUEST,
          chainId: CHAIN_ID_UNKNOWN,
        }),
      ).rejects.toThrow(SentinelChainNotSupportedError);
      service.destroy();
    });

    it('throws when confirmations are not enabled for the chain', async () => {
      const { service } = createService();
      mockNetworks();

      await expect(
        service.getFees({
          ...MOCK_FEES_REQUEST,
          chainId: CHAIN_ID_NO_CONFIRMATIONS,
        }),
      ).rejects.toThrow(
        new SentinelChainNotSupportedError(
          CHAIN_ID_NO_CONFIRMATIONS,
          'confirmations',
        ),
      );
      service.destroy();
    });

    it('does not require smartTransactions to be enabled for the chain', async () => {
      const { service } = createService();
      mockNetworks();
      const scope = nock(BASE_MAINNET_URL)
        .post('/v1/networks/8453/getFees')
        .reply(200, MOCK_FEES_RESPONSE);

      const result = await service.getFees({
        ...MOCK_FEES_REQUEST,
        chainId: CHAIN_ID_SMART_TRANSACTIONS_DISABLED,
      });

      expect(result).toStrictEqual(MOCK_FEES_RESPONSE);
      expect(scope.isDone()).toBe(true);
      service.destroy();
    });

    it('throws HttpError with the response body on a non-2xx response', async () => {
      const { service } = createService();
      mockNetworks();
      nock(MAINNET_URL)
        .post('/v1/networks/1/getFees')
        .reply(400, { error: 'insufficient funds' });

      const error = await service
        .getFees(MOCK_FEES_REQUEST)
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(HttpError);
      expect(error).toMatchObject({
        httpStatus: 400,
        data: { error: 'insufficient funds' },
      });
      service.destroy();
    });

    it('is callable via messenger action', async () => {
      const { service, rootMessenger } = createService();
      mockNetworks();
      nock(MAINNET_URL)
        .post('/v1/networks/1/getFees')
        .reply(200, MOCK_FEES_RESPONSE);

      const result = await rootMessenger.call(
        'SentinelApiService:getFees',
        MOCK_FEES_REQUEST,
      );

      expect(result).toStrictEqual(MOCK_FEES_RESPONSE);
      service.destroy();
    });
  });

  describe('getVaultWhitelistSignature', () => {
    const path = '/api/vault-whitelist-sign';
    const url = buildUrl('bsc-mainnet');
    const body = {
      sender: '0x1111111111111111111111111111111111111111',
      recipient: '0x1111111111111111111111111111111111111111',
      amount: '1000000',
    } as const;
    const request = { chainId: CHAIN_ID_NO_CONFIRMATIONS, ...body };
    const response = {
      deadline: 1795700000,
      signature: `0x${'ab'.repeat(65)}`,
    };

    it('posts the raw deposit amount and returns the signature via the messenger', async () => {
      const { service, rootMessenger } = createService();
      registerBearerToken(rootMessenger, async () => 'jwt-token');
      mockNetworks();
      const scope = nock(url, {
        reqheaders: {
          'content-type': 'application/json',
          authorization: 'Bearer jwt-token',
        },
      })
        .post(path, body)
        .reply(200, response);

      expect(service.getVaultWhitelistSignature).toBeTypeOf('function');
      const result = await rootMessenger.call(
        'SentinelApiService:getVaultWhitelistSignature',
        request,
      );
      expect(result).toStrictEqual({ eligible: true, ...response });
      expect(scope.isDone()).toBe(true);
      service.destroy();
    });

    it('returns an ineligible result only for the subscriber error', async () => {
      const { service } = createService();
      mockNetworks();
      nock(url).post(path).reply(403, {
        error: 'neither sender nor recipient is a subscriber',
      });

      expect(await service.getVaultWhitelistSignature(request)).toStrictEqual({
        eligible: false,
      });
      service.destroy();
    });

    it.each([
      [401, 'authentication required'],
      [403, 'sender is not permitted'],
      [403, 'requesting user does not match sender or recipient address'],
      [502, 'signer unavailable'],
      [503, 'not configured'],
    ])(
      'throws HttpError with the response body on %i: %s',
      async (httpStatus, message) => {
        const { service } = createService();
        mockNetworks();
        const data = { error: message };
        nock(url).post(path).reply(httpStatus, data);

        const error = await service
          .getVaultWhitelistSignature(request)
          .catch((caught: unknown) => caught);
        expect(error).toBeInstanceOf(HttpError);
        expect(error).toMatchObject({ httpStatus, data });
        service.destroy();
      },
    );

    it('throws a validation error on a malformed response', async () => {
      const { service } = createService();
      mockNetworks();
      nock(url)
        .post(path)
        .reply(200, { ...response, signature: 'invalid' });

      await expect(service.getVaultWhitelistSignature(request)).rejects.toThrow(
        SentinelApiResponseValidationError,
      );
      service.destroy();
    });

    it('throws when the chain is not in the registry', async () => {
      const { service } = createService();
      mockNetworks();

      await expect(
        service.getVaultWhitelistSignature({
          ...request,
          chainId: CHAIN_ID_UNKNOWN,
        }),
      ).rejects.toThrow(SentinelChainNotSupportedError);
      service.destroy();
    });

    it('does not dedupe concurrent requests for different amounts', async () => {
      const { service } = createService();
      mockNetworks();
      const secondBody = { ...body, amount: '2000000' };
      const secondResponse = { ...response, signature: `0x${'cd'.repeat(65)}` };
      const scope = nock(url)
        .post(path, body)
        .reply(200, response)
        .post(path, secondBody)
        .reply(200, secondResponse);

      const results = await Promise.all([
        service.getVaultWhitelistSignature(request),
        service.getVaultWhitelistSignature({
          ...request,
          amount: secondBody.amount,
        }),
      ]);
      expect(results).toStrictEqual([
        { eligible: true, ...response },
        { eligible: true, ...secondResponse },
      ]);
      expect(scope.isDone()).toBe(true);
      service.destroy();
    });

    it('requests a fresh signature for each concurrent identical request', async () => {
      const { service } = createService();
      mockNetworks();
      const secondResponse = { ...response, signature: `0x${'cd'.repeat(65)}` };
      const scope = nock(url)
        .post(path, body)
        .reply(200, response)
        .post(path, body)
        .reply(200, secondResponse);

      const results = await Promise.all([
        service.getVaultWhitelistSignature(request),
        service.getVaultWhitelistSignature(request),
      ]);
      expect(results).toStrictEqual([
        { eligible: true, ...response },
        { eligible: true, ...secondResponse },
      ]);
      expect(scope.isDone()).toBe(true);
      service.destroy();
    });

    it.each([
      {
        stage: 'fetch',
        respond: (stall: () => Promise<never>): Promise<Response> => stall(),
      },
      {
        stage: 'body',
        respond: async (stall: () => Promise<never>): Promise<Response> => {
          const stalledResponse = new Response();
          vi.spyOn(stalledResponse, 'json').mockImplementation(stall);
          return stalledResponse;
        },
      },
    ])('aborts a stalled $stage after 10 seconds', async ({ respond }) => {
      vi.useFakeTimers();
      mockAbortSignalTimeout();
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(Response.json(MOCK_NETWORKS))
        .mockImplementationOnce(async (_url, options) => {
          const signal = options?.signal;
          const stall = async (): Promise<never> =>
            await new Promise((_resolve, reject) => {
              signal?.addEventListener(
                'abort',
                () => reject(new DOMException('Aborted', 'AbortError')),
                {
                  once: true,
                },
              );
            });
          return await respond(stall);
        });
      const { service } = createService({ fetch: fetchMock });

      try {
        const result = service
          .getVaultWhitelistSignature(request)
          .catch((error: unknown) => error);
        await vi.advanceTimersByTimeAsync(0);
        const signal = fetchMock.mock.calls[1]?.[1]?.signal;
        await vi.advanceTimersByTimeAsync(9_999);
        expect(signal?.aborted).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        expect(await result).toMatchObject({ name: 'TimeoutError' });
        expect(signal?.aborted).toBe(true);
      } finally {
        service.destroy();
        vi.useRealTimers();
      }
    });

    it('aborts a stalled registry lookup after 10 seconds', async () => {
      vi.useFakeTimers();
      mockAbortSignalTimeout();
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockImplementationOnce(async () => await new Promise(() => undefined));
      const { service } = createService({ fetch: fetchMock });

      try {
        const result = service
          .getVaultWhitelistSignature(request)
          .catch((error: unknown) => error);
        await vi.advanceTimersByTimeAsync(10_000);
        expect(await result).toMatchObject({ name: 'TimeoutError' });
        expect(fetchMock).toHaveBeenCalledTimes(1);
      } finally {
        service.destroy();
        vi.useRealTimers();
      }
    });
  });

  describe('submitTransactions', () => {
    it('returns the uuid for the submitted transactions', async () => {
      const { service } = createService();
      mockNetworks();
      const scope = nock(MAINNET_URL)
        .post('/v1/networks/1/submitTransactions', {
          rawTxs: MOCK_SUBMIT_REQUEST.rawTxs,
        })
        .reply(200, MOCK_SUBMIT_RESPONSE);

      const result = await service.submitTransactions(MOCK_SUBMIT_REQUEST);

      expect(result).toStrictEqual(MOCK_SUBMIT_RESPONSE);
      expect(scope.isDone()).toBe(true);
      service.destroy();
    });

    it('forwards rawCancelTxs when it is set', async () => {
      const { service } = createService();
      mockNetworks();
      const request: SentinelSubmitTransactionsRequest = {
        ...MOCK_SUBMIT_REQUEST,
        rawCancelTxs: [MOCK_SUBMIT_TX],
      };
      const scope = nock(MAINNET_URL)
        .post('/v1/networks/1/submitTransactions', {
          rawTxs: request.rawTxs,
          rawCancelTxs: request.rawCancelTxs,
        })
        .reply(200, MOCK_SUBMIT_RESPONSE);

      await service.submitTransactions(request);

      expect(scope.isDone()).toBe(true);
      service.destroy();
    });

    it('forwards rawTxsWithMetadata when it is set', async () => {
      const { service } = createService();
      mockNetworks();
      const request: SentinelSubmitTransactionsRequest = {
        ...MOCK_SUBMIT_REQUEST,
        rawTxsWithMetadata: [
          {
            tx: MOCK_SUBMIT_TX,
            metadata: { txType: 'swap', feature: SentinelProductFeature.Swap },
          },
        ],
      };
      const scope = nock(MAINNET_URL)
        .post('/v1/networks/1/submitTransactions', {
          rawTxs: request.rawTxs,
          rawTxsWithMetadata: request.rawTxsWithMetadata,
        })
        .reply(200, MOCK_SUBMIT_RESPONSE);

      await service.submitTransactions(request);

      expect(scope.isDone()).toBe(true);
      service.destroy();
    });

    it('throws a validation error on a malformed response', async () => {
      const { service } = createService();
      mockNetworks();
      nock(MAINNET_URL)
        .post('/v1/networks/1/submitTransactions')
        .reply(200, { unexpected: true });

      await expect(
        service.submitTransactions(MOCK_SUBMIT_REQUEST),
      ).rejects.toThrow(SentinelApiResponseValidationError);
      service.destroy();
    });

    it('throws when the chain is not in the registry', async () => {
      const { service } = createService();
      mockNetworks();

      await expect(
        service.submitTransactions({
          ...MOCK_SUBMIT_REQUEST,
          chainId: CHAIN_ID_UNKNOWN,
        }),
      ).rejects.toThrow(SentinelChainNotSupportedError);
      service.destroy();
    });

    it('throws when confirmations are not enabled for the chain', async () => {
      const { service } = createService();
      mockNetworks();

      await expect(
        service.submitTransactions({
          ...MOCK_SUBMIT_REQUEST,
          chainId: CHAIN_ID_NO_CONFIRMATIONS,
        }),
      ).rejects.toThrow(
        new SentinelChainNotSupportedError(
          CHAIN_ID_NO_CONFIRMATIONS,
          'confirmations',
        ),
      );
      service.destroy();
    });

    it('does not require smartTransactions to be enabled for the chain', async () => {
      const { service } = createService();
      mockNetworks();
      const scope = nock(BASE_MAINNET_URL)
        .post('/v1/networks/8453/submitTransactions')
        .reply(200, MOCK_SUBMIT_RESPONSE);

      const result = await service.submitTransactions({
        ...MOCK_SUBMIT_REQUEST,
        chainId: CHAIN_ID_SMART_TRANSACTIONS_DISABLED,
      });

      expect(result).toStrictEqual(MOCK_SUBMIT_RESPONSE);
      expect(scope.isDone()).toBe(true);
      service.destroy();
    });

    it('throws HttpError with the response body on a non-2xx response', async () => {
      const { service } = createService();
      mockNetworks();
      nock(MAINNET_URL)
        .post('/v1/networks/1/submitTransactions')
        .reply(400, { error: 'invalid raw tx' });

      const error = await service
        .submitTransactions(MOCK_SUBMIT_REQUEST)
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(HttpError);
      expect(error).toMatchObject({
        httpStatus: 400,
        data: { error: 'invalid raw tx' },
      });
      service.destroy();
    });

    it('is callable via messenger action', async () => {
      const { service, rootMessenger } = createService();
      mockNetworks();
      nock(MAINNET_URL)
        .post('/v1/networks/1/submitTransactions')
        .reply(200, MOCK_SUBMIT_RESPONSE);

      const result = await rootMessenger.call(
        'SentinelApiService:submitTransactions',
        MOCK_SUBMIT_REQUEST,
      );

      expect(result).toStrictEqual(MOCK_SUBMIT_RESPONSE);
      service.destroy();
    });
  });

  describe('cancel', () => {
    it('returns the cancel result for the chain', async () => {
      const { service } = createService();
      mockNetworks();
      const scope = nock(MAINNET_URL)
        .post('/v1/networks/1/cancel', { uuid: UUID })
        .reply(200, MOCK_CANCEL_RESPONSE);

      const result = await service.cancel(MOCK_CANCEL_REQUEST);

      expect(result).toStrictEqual(MOCK_CANCEL_RESPONSE);
      expect(scope.isDone()).toBe(true);
      service.destroy();
    });

    it('requests a cancel on every call', async () => {
      const { service } = createService();
      mockNetworks();
      const scope = nock(MAINNET_URL)
        .post('/v1/networks/1/cancel')
        .twice()
        .reply(200, MOCK_CANCEL_RESPONSE);

      await service.cancel(MOCK_CANCEL_REQUEST);
      await service.cancel(MOCK_CANCEL_REQUEST);

      expect(scope.isDone()).toBe(true);
      service.destroy();
    });

    it('throws a validation error on a malformed response', async () => {
      const { service } = createService();
      mockNetworks();
      nock(MAINNET_URL)
        .post('/v1/networks/1/cancel')
        .reply(200, { unexpected: true });

      await expect(service.cancel(MOCK_CANCEL_REQUEST)).rejects.toThrow(
        SentinelApiResponseValidationError,
      );
      service.destroy();
    });

    it('throws when the chain is not in the registry', async () => {
      const { service } = createService();
      mockNetworks();

      await expect(
        service.cancel({
          ...MOCK_CANCEL_REQUEST,
          chainId: CHAIN_ID_UNKNOWN,
        }),
      ).rejects.toThrow(SentinelChainNotSupportedError);
      service.destroy();
    });

    it('throws when confirmations are not enabled for the chain', async () => {
      const { service } = createService();
      mockNetworks();

      await expect(
        service.cancel({
          ...MOCK_CANCEL_REQUEST,
          chainId: CHAIN_ID_NO_CONFIRMATIONS,
        }),
      ).rejects.toThrow(
        new SentinelChainNotSupportedError(
          CHAIN_ID_NO_CONFIRMATIONS,
          'confirmations',
        ),
      );
      service.destroy();
    });

    it('does not require smartTransactions to be enabled for the chain', async () => {
      const { service } = createService();
      mockNetworks();
      const scope = nock(BASE_MAINNET_URL)
        .post('/v1/networks/8453/cancel')
        .reply(200, MOCK_CANCEL_RESPONSE);

      const result = await service.cancel({
        ...MOCK_CANCEL_REQUEST,
        chainId: CHAIN_ID_SMART_TRANSACTIONS_DISABLED,
      });

      expect(result).toStrictEqual(MOCK_CANCEL_RESPONSE);
      expect(scope.isDone()).toBe(true);
      service.destroy();
    });

    it('throws HttpError with the response body on a non-2xx response', async () => {
      const { service } = createService();
      mockNetworks();
      nock(MAINNET_URL)
        .post('/v1/networks/1/cancel')
        .reply(500, { statusCode: 500, error: 'Internal Server Error' });

      const error = await service
        .cancel(MOCK_CANCEL_REQUEST)
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(HttpError);
      expect(error).toMatchObject({
        httpStatus: 500,
        data: { statusCode: 500, error: 'Internal Server Error' },
      });
      service.destroy();
    });

    it('is callable via messenger action', async () => {
      const { service, rootMessenger } = createService();
      mockNetworks();
      nock(MAINNET_URL)
        .post('/v1/networks/1/cancel')
        .reply(200, MOCK_CANCEL_RESPONSE);

      const result = await rootMessenger.call(
        'SentinelApiService:cancel',
        MOCK_CANCEL_REQUEST,
      );

      expect(result).toStrictEqual(MOCK_CANCEL_RESPONSE);
      service.destroy();
    });
  });

  describe('error responses without a JSON body', () => {
    it('getFees throws HttpError without data', async () => {
      const { service } = createService();
      mockNetworks();
      nock(MAINNET_URL)
        .post('/v1/networks/1/getFees')
        .reply(500, 'Internal Server Error');

      const error = await service
        .getFees(MOCK_FEES_REQUEST)
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(HttpError);
      expect(error).toMatchObject({ httpStatus: 500 });
      expect(error).not.toHaveProperty('data');
      service.destroy();
    });

    it('submitTransactions throws HttpError without data', async () => {
      const { service } = createService();
      mockNetworks();
      nock(MAINNET_URL)
        .post('/v1/networks/1/submitTransactions')
        .reply(500, 'Internal Server Error');

      const error = await service
        .submitTransactions(MOCK_SUBMIT_REQUEST)
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(HttpError);
      expect(error).toMatchObject({ httpStatus: 500 });
      expect(error).not.toHaveProperty('data');
      service.destroy();
    });

    it('getVaultWhitelistSignature throws HttpError without data', async () => {
      const { service } = createService();
      mockNetworks();
      nock(buildUrl('bsc-mainnet'))
        .post('/api/vault-whitelist-sign')
        .reply(500, 'Internal Server Error');

      const error = await service
        .getVaultWhitelistSignature({
          chainId: CHAIN_ID_NO_CONFIRMATIONS,
          sender: '0x1111111111111111111111111111111111111111',
          recipient: '0x1111111111111111111111111111111111111111',
          amount: '1000000',
        })
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(HttpError);
      expect(error).toMatchObject({ httpStatus: 500 });
      expect(error).not.toHaveProperty('data');
      service.destroy();
    });

    it('cancel throws HttpError without data', async () => {
      const { service } = createService();
      mockNetworks();
      nock(MAINNET_URL)
        .post('/v1/networks/1/cancel')
        .reply(500, 'Internal Server Error');

      const error = await service
        .cancel(MOCK_CANCEL_REQUEST)
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(HttpError);
      expect(error).toMatchObject({ httpStatus: 500 });
      expect(error).not.toHaveProperty('data');
      service.destroy();
    });
  });

  describe('getBatchStatus', () => {
    it('returns the status for each requested uuid', async () => {
      const { service } = createService();
      mockNetworks();
      const scope = nock(MAINNET_URL)
        .get('/v1/networks/1/batchStatus')
        .query({ uuids: `${UUID},${UUID_2}` })
        .reply(200, BATCH_STATUS_RESPONSE_FIXTURE);

      const [validationError] = validate(
        BATCH_STATUS_RESPONSE_FIXTURE,
        SentinelBatchStatusResponseStruct,
      );
      expect(validationError).toBeUndefined();

      const result = await service.getBatchStatus(MOCK_BATCH_STATUS_REQUEST);

      expect(result).toStrictEqual(BATCH_STATUS_RESPONSE_FIXTURE);
      expect(scope.isDone()).toBe(true);
      service.destroy();
    });

    it('throws a validation error on a malformed response', async () => {
      const { service } = createService();
      mockNetworks();
      nock(MAINNET_URL)
        .get('/v1/networks/1/batchStatus')
        .query(true)
        .reply(200, { [UUID]: { unexpected: true } });

      await expect(
        service.getBatchStatus(MOCK_BATCH_STATUS_REQUEST),
      ).rejects.toThrow(SentinelApiResponseValidationError);
      service.destroy();
    });

    it('throws when the chain is not in the registry', async () => {
      const { service } = createService();
      mockNetworks();

      await expect(
        service.getBatchStatus({
          ...MOCK_BATCH_STATUS_REQUEST,
          chainId: CHAIN_ID_UNKNOWN,
        }),
      ).rejects.toThrow(SentinelChainNotSupportedError);
      service.destroy();
    });

    it('throws when confirmations are not enabled for the chain', async () => {
      const { service } = createService();
      mockNetworks();

      await expect(
        service.getBatchStatus({
          ...MOCK_BATCH_STATUS_REQUEST,
          chainId: CHAIN_ID_NO_CONFIRMATIONS,
        }),
      ).rejects.toThrow(
        new SentinelChainNotSupportedError(
          CHAIN_ID_NO_CONFIRMATIONS,
          'confirmations',
        ),
      );
      service.destroy();
    });

    it('does not require smartTransactions to be enabled for the chain', async () => {
      const { service } = createService();
      mockNetworks();
      const scope = nock(BASE_MAINNET_URL)
        .get('/v1/networks/8453/batchStatus')
        .query(true)
        .reply(200, BATCH_STATUS_RESPONSE_FIXTURE);

      const result = await service.getBatchStatus({
        ...MOCK_BATCH_STATUS_REQUEST,
        chainId: CHAIN_ID_SMART_TRANSACTIONS_DISABLED,
      });

      expect(result).toStrictEqual(BATCH_STATUS_RESPONSE_FIXTURE);
      expect(scope.isDone()).toBe(true);
      service.destroy();
    });

    it('throws HttpError with the response body on a non-2xx response', async () => {
      const { service } = createService();
      mockNetworks();
      nock(MAINNET_URL)
        .get('/v1/networks/1/batchStatus')
        .query(true)
        .reply(404, { statusCode: 404, error: 'Not Found' });

      const error = await service
        .getBatchStatus(MOCK_BATCH_STATUS_REQUEST)
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(HttpError);
      expect(error).toMatchObject({
        httpStatus: 404,
        data: { statusCode: 404, error: 'Not Found' },
      });
      service.destroy();
    });

    it('throws HttpError without data when a non-2xx response body is not JSON', async () => {
      const { service } = createService();
      mockNetworks();
      nock(MAINNET_URL)
        .get('/v1/networks/1/batchStatus')
        .query(true)
        .reply(502, 'Bad Gateway');

      const error = await service
        .getBatchStatus(MOCK_BATCH_STATUS_REQUEST)
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(HttpError);
      expect(error).toMatchObject({ httpStatus: 502 });
      expect(error).not.toHaveProperty('data');
      service.destroy();
    });

    it('is callable via messenger action', async () => {
      const { service, rootMessenger } = createService();
      mockNetworks();
      nock(MAINNET_URL)
        .get('/v1/networks/1/batchStatus')
        .query(true)
        .reply(200, BATCH_STATUS_RESPONSE_FIXTURE);

      const result = await rootMessenger.call(
        'SentinelApiService:getBatchStatus',
        MOCK_BATCH_STATUS_REQUEST,
      );

      expect(result).toStrictEqual(BATCH_STATUS_RESPONSE_FIXTURE);
      service.destroy();
    });
  });

  describe('retry policy', () => {
    it('does not retry by default (single request on failure)', async () => {
      const { service } = createService();
      // Only a single attempt is mocked; a retry would trigger a nock
      // "no match" error, proving retries are disabled by default.
      const scope = nock(NETWORKS_URL).get('/networks').once().reply(500);

      await expect(service.getNetworks()).rejects.toThrow(HttpError);
      expect(scope.isDone()).toBe(true);
      service.destroy();
    });

    it('retries when maxRetries is opted into via policyOptions', async () => {
      const { service } = createService({ policyOptions: { maxRetries: 3 } });
      const scope = nock(NETWORKS_URL).get('/networks').times(4).reply(500);

      await expect(service.getNetworks()).rejects.toThrow(HttpError);
      expect(scope.isDone()).toBe(true);
      service.destroy();
    });
  });

  describe('environment', () => {
    it('targets the prod API domain by default', async () => {
      const { service } = createService();
      const scope = nock(buildUrl(NETWORKS_SUBDOMAIN, SentinelEnvironment.Prod))
        .get('/networks')
        .reply(200, MOCK_NETWORKS);

      const result = await service.getNetworks();
      expect(result).toStrictEqual(MOCK_NETWORKS);
      expect(scope.isDone()).toBe(true);
      service.destroy();
    });

    it('targets the dev API domain', async () => {
      const { service } = createService({
        environment: SentinelEnvironment.Dev,
      });
      const scope = nock(buildUrl(NETWORKS_SUBDOMAIN, SentinelEnvironment.Dev))
        .get('/networks')
        .reply(200, MOCK_NETWORKS);

      const result = await service.getNetworks();
      expect(result).toStrictEqual(MOCK_NETWORKS);
      expect(scope.isDone()).toBe(true);
      service.destroy();
    });

    it('targets the uat API domain, including per-chain subdomains', async () => {
      const { service } = createService({
        environment: SentinelEnvironment.Uat,
      });
      nock(buildUrl(NETWORKS_SUBDOMAIN, SentinelEnvironment.Uat))
        .get('/networks')
        .reply(200, MOCK_NETWORKS);
      const scope = nock(buildUrl(MAINNET_SUBDOMAIN, SentinelEnvironment.Uat))
        .post('/', (body) => body.method === RPC_METHOD_SIMULATE)
        .reply(200, {
          jsonrpc: '2.0',
          id: '1',
          result: MOCK_SIMULATION_RESPONSE,
        });

      const result = await service.simulateTransactions(
        CHAIN_ID_MAINNET,
        MOCK_SIMULATION_REQUEST,
      );
      expect(result).toStrictEqual(MOCK_SIMULATION_RESPONSE);
      expect(scope.isDone()).toBe(true);
      service.destroy();
    });
  });
});
