import type { TraceContext } from '@metamask/controller-utils';
import { DEFAULT_MAX_RETRIES, HttpError } from '@metamask/controller-utils';
import { Messenger, MOCK_ANY_NAMESPACE } from '@metamask/messenger';
import type {
  MockAnyNamespace,
  MessengerActions,
  MessengerEvents,
} from '@metamask/messenger';
import type { QueryClientConfig } from '@tanstack/query-core';
import nock from 'nock';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { Mock } from 'vitest';

import { Env, MONEY_ACCOUNT_API_URL_MAP } from './constants.js';
import {
  MoneyAccountApiHttpError,
  MoneyAccountApiResponseValidationError,
  REDACTED_ADDRESS,
} from './errors.js';
import type {
  MoneyAccountApiDataServiceMessenger,
  MoneyAccountApiDataServiceTraceCallback,
  MoneyAccountApiDataServiceTraceRequest,
} from './money-account-api-data-service.js';
import {
  MoneyAccountApiDataService,
  serviceName,
  TRACES,
} from './money-account-api-data-service.js';

// ============================================================
// Fixtures
// ============================================================

const MOCK_ADDRESS = '0x1111111111111111111111111111111111111111';
const MOCK_VAULT_ADDRESS = '0x2222222222222222222222222222222222222222';

const MOCK_POSITION_BALANCE = {
  musd_balance: '2',
  vmusd_value_in_musd: '1513527',
  total_balance: '1513529',
  by_asset: [
    {
      asset_contract_address: '0xaca92e438df0b2401ff60da7e4337b687a2435da',
      asset_symbol: 'mUSD',
      asset_decimals: 6,
      wallet_balance: '2',
      vault_value: '1513527',
      total: '1513529',
      total_usd: '1.51',
    },
  ],
  total_balance_usd: '1.51',
};

const MOCK_POSITION_RESPONSE = {
  address: MOCK_ADDRESS,
  as_of_block: 12345,
  as_of_timestamp: '2026-06-01T12:00:00Z',
  data_freshness: 'live' as const,
  indexer_lag_seconds: 5,
  balance: MOCK_POSITION_BALANCE,
  positions: [
    {
      chain_id: 143,
      vault_key: 'standard',
      name: 'Money Account mUSD Vault',
      asset_symbol: 'mUSD',
      asset_decimals: 6,
      vault_address: MOCK_VAULT_ADDRESS,
      shares_held: '1000000000000000000',
      current_rate: '1052340000000000000',
      current_value_assets: '1052340000000000000',
      current_value_usd: '1052.34',
      cost_basis_assets: '1000000000000000000',
      cost_basis_usd: '1000.00',
      realized_interest_usd: '10.00',
      unrealised_interest_usd: '42.34',
      lifetime_interest_usd: '52.34',
      current_apy: '0.0412',
      effective_apy: '0.0395',
    },
  ],
};

const MOCK_INTEREST_RESPONSE = {
  address: MOCK_ADDRESS,
  vault_address: MOCK_VAULT_ADDRESS,
  window: '7d',
  window_start: '2026-05-25T00:00:00Z',
  window_end: '2026-06-01T00:00:00Z',
  interest_earned_assets: '5000000000000000',
  interest_earned_usd: '5.00',
  method: 'nav_difference',
  as_of_block: 12345,
  as_of_timestamp: '2026-06-01T12:00:00Z',
  data_freshness: 'live' as const,
  indexer_lag_seconds: 5,
};

const MOCK_HISTORY_RESPONSE = {
  address: MOCK_ADDRESS,
  cash_flows: [
    {
      type: 'deposit' as const,
      chain_id: 143,
      vault_address: MOCK_VAULT_ADDRESS,
      timestamp: '2026-05-01T10:00:00Z',
      block_number: 10000,
      log_index: 0,
      tx_hash: '0xabc123',
      assets_usd: '1000.00',
      assets_wei: '1000000000000000000',
      shares_wei: '950000000000000000',
      rate: '1.052340',
      source: 'teller' as const,
    },
  ],
  next_cursor: 'eyJiIjoxMDAwMH0=',
  has_more: true,
  as_of_block: 12345,
  as_of_timestamp: '2026-06-01T12:00:00Z',
  data_freshness: 'live' as const,
  indexer_lag_seconds: 5,
};

const MOCK_RATE_HISTORY_RESPONSE = {
  vault_address: MOCK_VAULT_ADDRESS,
  chain_id: 143,
  range_start: '2026-05-01T00:00:00Z',
  range_end: '2026-06-01T00:00:00Z',
  rates: [
    {
      timestamp: '2026-05-01T00:00:00Z',
      block_number: 10000,
      rate: '1.000000000000000000',
      tx_hash: '0xdef456',
    },
    {
      timestamp: '2026-06-01T00:00:00Z',
      block_number: 12345,
      rate: '1.052340000000000000',
      tx_hash: '0xghi789',
    },
  ],
  as_of_block: 12345,
  as_of_timestamp: '2026-06-01T12:00:00Z',
  data_freshness: 'live' as const,
  indexer_lag_seconds: 5,
};

const MOCK_INTEREST_HISTORY_RESPONSE = {
  address: MOCK_ADDRESS,
  chain_id: 143,
  bucket_timezone: 'UTC' as const,
  updated_through: '2026-12-03T16:11:20.000Z',
  source_watermark: {
    vault_accounting: {
      block_number: '127622411',
      block_timestamp: '2026-12-03T16:11:20.000Z',
    },
  },
  method: 'nav_difference' as const,
  denomination: { asset: 'mUSD' as const, decimals: 6 },
  ranges: [
    {
      range: '7d' as const,
      granularity: 'day' as const,
      range_start: '2026-11-26T00:00:00.000Z',
      range_end: '2026-12-03T00:00:00.000Z',
      period_status: 'complete' as const,
      availability: {
        earnings: 'available' as const,
        usd_pricing: 'available' as const,
      },
      unavailable_reasons: [],
      totals: {
        interest_earned_musd_assets: '69644',
        interest_earned_usd: '0.069636',
      },
      buckets: [
        {
          start: '2026-11-26T00:00:00.000Z',
          end: '2026-11-27T00:00:00.000Z',
          period_status: 'complete' as const,
          availability: {
            earnings: 'available' as const,
            usd_pricing: 'available' as const,
          },
          unavailable_reasons: [],
          interest_earned_musd_assets: '69644',
          interest_earned_usd: '0.069636',
          musd_price_usd: '0.999892854244000000',
          price_as_of: '2026-11-26T00:00:00.000Z',
          price_source: 'metamask_price_api' as const,
          by_vault: [
            {
              vault_key: 'standard',
              vault_address: MOCK_VAULT_ADDRESS,
              period_status: 'complete' as const,
              availability: {
                earnings: 'available' as const,
                usd_pricing: 'available' as const,
              },
              unavailable_reasons: [],
              interest_earned_musd_assets: '69644',
              interest_earned_usd: '0.069636',
            },
          ],
        },
        {
          start: '2026-11-27T00:00:00.000Z',
          end: '2026-11-28T00:00:00.000Z',
          period_status: 'not_applicable' as const,
          availability: {
            earnings: 'not_applicable' as const,
            usd_pricing: 'not_applicable' as const,
          },
          unavailable_reasons: ['before_user_earnings_inception'],
          interest_earned_musd_assets: null,
          interest_earned_usd: null,
          musd_price_usd: null,
          price_as_of: null,
          price_source: null,
          by_vault: [
            {
              vault_key: 'standard',
              vault_address: MOCK_VAULT_ADDRESS,
              period_status: 'not_applicable' as const,
              availability: {
                earnings: 'not_applicable' as const,
                usd_pricing: 'not_applicable' as const,
              },
              unavailable_reasons: ['before_user_earnings_inception'],
              interest_earned_musd_assets: null,
              interest_earned_usd: null,
            },
          ],
        },
      ],
    },
  ],
};

const MOCK_VAULT_RATE_RESPONSE = {
  vault_address: MOCK_VAULT_ADDRESS,
  chain_id: 143,
  rate: '1.052340000000000000',
  timestamp: '2026-05-10T12:34:56Z',
  as_of_block: 21455123,
  as_of_timestamp: '2026-05-10T12:34:56Z',
  data_freshness: 'live' as const,
  indexer_lag_seconds: 4,
};

const MOCK_VAULT_COMPOSITION_RESPONSE = {
  chain_id: 143,
  vault_address: MOCK_VAULT_ADDRESS,
  vault_key: 'standard' as const,
  boundary_at: '2026-12-03T00:00:00Z',
  as_of_block: 127429425,
  as_of_timestamp: '2026-12-02T23:59:57Z',
  snapshot_id: 'f9c9e576-12f9-44f3-83a1-79a0e7f71f53',
  snapshot_published_at: '2026-12-03T00:20:01Z',
  incentive_data_status: 'available' as const,
  incentives_fetched_at: '2026-12-03T00:20:00Z',
  incentive_unavailable_reason: null,
  data_freshness: 'live' as const,
  snapshot_lag_seconds: 0,
  stale_reason: null,
  nav_usd: '67642756.745158201599174602',
  fees: {
    platform_fee_bps: 50,
    performance_fee_bps: 1111,
  },
  prices: [
    {
      asset_symbol: 'mUSD',
      asset_id: 'eip155:143/erc20:0xaca92e438df0b2401ff60da7e4337b687a2435da',
      price_usd: '0.999839258089',
      price_as_of: '2026-12-02T00:00:00Z',
      source: 'metamask_price_api',
      read_at: '2026-12-03T00:05:00Z',
    },
  ],
  components: [
    {
      component_key: 'aave_v3_musd' as const,
      label: 'Aave V3 mUSD',
      protocol: 'aave_v3' as const,
      assets: [
        {
          asset_symbol: 'mUSD',
          asset_id:
            'eip155:143/erc20:0xaca92e438df0b2401ff60da7e4337b687a2435da',
          amount: '61565355.070716',
          value_usd: '61555458.937890539570021724',
        },
      ],
      position_asset: {
        asset_symbol: 'aMonmUSD',
        asset_id: 'eip155:143/erc20:0xdbb2e1b6bc94328df2662a1796ab6a23fcde3199',
      },
      allocation_value_usd: '61555458.937890539570021724',
      allocation_fraction: '0.910008135383935479',
      organic_supply_apy: '0.03387759543055165',
      incentive_apr: '0.015253660010027428',
      estimated_total_annual_rate: '0.049131255440579078',
      weighted_organic_apy_contribution: '0.030828887449047639',
      weighted_incentive_apr_contribution: '0.013880954703505562',
      campaign_ends_at: '2026-12-03T14:00:00Z',
      source_links: [
        {
          kind: 'market' as const,
          label: 'Aave Monad V3 market',
          url: 'https://app.aave.com/reserve-overview/',
        },
      ],
      additive_component_field: 'preserved',
    },
  ],
  protocols: [
    {
      protocol_key: 'aave_v3' as const,
      allocation_value_usd: '61555458.937890539570021724',
      allocation_fraction: '0.910008135383935479',
      organic_supply_apy: '0.033877595430551649',
      incentive_apr: '0.015253660010027427',
      estimated_total_annual_rate: '0.049131255440579076',
    },
  ],
  markets: [
    {
      row_kind: 'morpho_market' as const,
      market_key:
        '0x1ff3cfc2e85ef3defab68c3311c43b0380460361e4092f8ab8004ceffd8cb4b9',
      parent_component_key: 'morpho_v2_usdc' as const,
      label: 'Morpho market',
      collateral_symbol: 'wstETH',
      collateral_asset_id:
        'eip155:143/erc20:0x10aeaf63194db8d453d4d85a06e5efe1dd0b5417',
      loan_symbol: 'USDC',
      loan_asset_id:
        'eip155:143/erc20:0x754704bc059f8c67012fed69bc8a327a5aafb603',
      lltv: '0.86',
      maturity: null,
      allocation_assets: '53895.093665',
      allocation_value_usd: '53885.37686520699442165',
      allocation_fraction_of_parent: '0.159325132515737227',
      allocation_fraction_of_vault: '0.000796617102230447',
      organic_supply_apy: '0.01736464728304537',
      weighted_organic_apy_contribution: '0.000013832974999873',
      market_url: 'https://app.morpho.org/monad/variable/market',
      source_links: [],
    },
  ],
  reconciliation: {
    allocation_delta_usd: '0',
    accountant_implied_aum_usd: '67630195.389367215034064327',
    accountant_aum_delta_usd: '12561.355790986565110275',
    accountant_aum_delta_fraction: '0.000185735908622873',
    weighted_gross_organic_apy: '0.030843252588943112',
    weighted_incentive_apr: '0.013880954703505562',
    warning: null,
  },
  yield_breakdown: {
    status: 'available' as const,
    unavailable_reason: null,
    window_start: '2026-11-25T00:00:00Z',
    window_end: '2026-12-02T00:00:00Z',
    headline_net_rate: '0.041234567890123456',
    organic_net_rate: '0.041358024691357913',
    incentives_residual_rate: '-0.000123456789012345',
    organic_snapshots_in_window: 6,
  },
};

const MOCK_VAULTS_RESPONSE = {
  vaults: [
    {
      chain_id: 143,
      vault_address: MOCK_VAULT_ADDRESS,
      vault_key: 'standard',
      name: 'Money Account mUSD Vault',
      asset_symbol: 'mUSD',
      asset_decimals: 6,
      asset_contract_address: '0xaca92e438df0b2401ff60da7e4337b687a2435da',
      current_apy: '0.0412',
      as_of_block: 21455123,
      as_of_timestamp: '2026-05-10T12:34:56Z',
      data_freshness: 'live' as const,
      indexer_lag_seconds: 4,
    },
    {
      chain_id: 143,
      vault_address: '0x4444444444444444444444444444444444444444',
      vault_key: 'premium',
      name: 'Money Account mUSD Premium Vault',
      asset_symbol: 'mUSD',
      asset_decimals: 6,
      asset_contract_address: '0xaca92e438df0b2401ff60da7e4337b687a2435da',
      current_apy: '0.0518',
      as_of_block: 21455123,
      as_of_timestamp: '2026-05-10T12:34:56Z',
      data_freshness: 'live' as const,
      indexer_lag_seconds: 4,
    },
  ],
};

const MOCK_APY_HISTORY_PERIOD = {
  status: 'available' as const,
  start_timestamp: '2026-11-26T00:00:00.000Z',
  end_timestamp: '2026-12-03T00:00:00.000Z',
  previous_start_timestamp: '2026-11-19T00:00:00.000Z',
  previous_end_timestamp: '2026-11-26T00:00:00.000Z',
  average_apy: '0.049758415824024453',
  realized_period_apy: '0.049740173622990912',
  previous_average_apy: '0.057476937757745512',
  absolute_change: '-0.007718521933721059',
  relative_change: '-0.134289025039106606',
  direction: 'decrease' as const,
  unavailable_reason: null,
};

const MOCK_APY_HISTORY_RESPONSE = {
  chain_id: 143,
  vaults: [
    {
      vault_key: 'standard',
      vault_address: MOCK_VAULT_ADDRESS,
      daily_apy: [
        {
          boundary_at: '2026-05-28T00:00:00.000Z',
          status: 'unavailable' as const,
          apy: null,
          unavailable_reason: 'insufficient trailing window',
        },
        {
          boundary_at: '2026-06-04T00:00:00.000Z',
          status: 'available' as const,
          apy: '0',
          unavailable_reason: null,
        },
      ],
      periods: {
        '7d': MOCK_APY_HISTORY_PERIOD,
        '30d': MOCK_APY_HISTORY_PERIOD,
        '90d': {
          ...MOCK_APY_HISTORY_PERIOD,
          status: 'unavailable' as const,
          average_apy: null,
          realized_period_apy: null,
          previous_average_apy: null,
          absolute_change: null,
          relative_change: null,
          direction: null,
          unavailable_reason: 'current window is incomplete',
        },
        '180d': {
          ...MOCK_APY_HISTORY_PERIOD,
          previous_average_apy: null,
          absolute_change: null,
          relative_change: null,
          direction: null,
        },
      },
    },
  ],
};

const MOCK_TX_HASH =
  '0x8b6975a5d81b44bbe4487b5e5237e25be7ffc71e38d48146e8a501299fddc9f1';
const MOCK_OTHER_TX_HASH =
  '0x6c6975a5d81b44bbe4487b5e5237e25be7ffc71e38d48146e8a501299fddc9f2';

const MOCK_VAULT_SHARE_VALUATIONS_RESPONSE = {
  address: MOCK_ADDRESS,
  chain_id: 143,
  results: [
    {
      tx_hash: MOCK_TX_HASH,
      found: true,
      valuations: [
        {
          vault_address: MOCK_VAULT_ADDRESS,
          vault_key: 'standard',
          asset_symbol: 'mUSD',
          asset_decimals: 6,
          type: 'transfer_out' as const,
          log_index: 156,
          block_number: 108974623,
          timestamp: '2026-09-29T07:17:22Z',
          shares_wei: '951755696',
          assets_wei: '968399999',
          rate: '1.017488',
          source: 'erc20_transfer' as const,
        },
      ],
    },
  ],
  as_of_block: 121037906,
  as_of_timestamp: '2026-11-10T12:34:56Z',
  data_freshness: 'live' as const,
  indexer_lag_seconds: 4,
};

const MOCK_SIWE_NONCE = 'a'.repeat(64);
const MOCK_SIWE_OTHER_ADDRESS = '0x3333333333333333333333333333333333333333';
const MOCK_SIWE_ISSUED_AT = Date.parse('2026-10-22T12:00:00.000Z');
const MOCK_SIWE_DOMAIN = new URL(MONEY_ACCOUNT_API_URL_MAP[Env.DEV]).host;
const MOCK_SIWE_CHALLENGE_TTL_MS = 300_000;

// Hand-written copy of the Money Account API's SIWE template.
//
// Deliberately independent of the production builder so these tests catch a
// divergence in the service's validation.
function createMockSiweMessage({
  address = MOCK_ADDRESS,
  nonce = MOCK_SIWE_NONCE,
  domain = MOCK_SIWE_DOMAIN,
  uri = `https://${MOCK_SIWE_DOMAIN}`,
  statement = 'Sign in to view your VBA transfers.',
  version = '1',
  chainId = '143',
  issuedAt = Date.now(),
  expirationTime = issuedAt + MOCK_SIWE_CHALLENGE_TTL_MS,
  extraLines = [],
}: {
  address?: string;
  nonce?: string;
  domain?: string;
  uri?: string;
  statement?: string;
  version?: string;
  chainId?: string;
  issuedAt?: number;
  expirationTime?: number;
  extraLines?: string[];
} = {}): string {
  return [
    `${domain} wants you to sign in with your Ethereum account:`,
    address,
    '',
    statement,
    '',
    `URI: ${uri}`,
    `Version: ${version}`,
    `Chain ID: ${chainId}`,
    `Nonce: ${nonce}`,
    `Issued At: ${new Date(issuedAt).toISOString()}`,
    `Expiration Time: ${new Date(expirationTime).toISOString()}`,
    ...extraLines,
  ].join('\n');
}

function createMockSiweChallenge(
  overrides: Parameters<typeof createMockSiweMessage>[0] = {},
): { nonce: string; message: string } {
  return {
    nonce: overrides.nonce ?? MOCK_SIWE_NONCE,
    message: createMockSiweMessage(overrides),
  };
}

const MOCK_SIWE_SESSION = {
  token_type: 'bearer' as const,
  access_token: 'siwe-session-token',
  expires_in: 900,
};
const MOCK_VBA_TRANSFERS_RESPONSE = {
  transfers: [
    {
      event_id: 'f22ba628-4ab6-4a01-8d08-ff5de0ca2334',
      transfer_id: 'e4f31eb4-da3a-4776-b70e-856a88492a17',
      status: 'processing' as const,
      event_timestamp: '2026-10-21T14:59:26.769Z',
      updated_at: '2026-10-22T12:00:00.000Z',
      transfer: {
        sender_address: null,
        recipient_address: MOCK_ADDRESS,
        network: 'Ethereum',
        amount: '1000.000000',
        asset: 'USDC',
        transaction_hash: null,
      },
    },
  ],
};

// ============================================================
// Messenger helpers
// ============================================================

type RootMessenger = Messenger<
  MockAnyNamespace,
  MessengerActions<MoneyAccountApiDataServiceMessenger>,
  MessengerEvents<MoneyAccountApiDataServiceMessenger>
>;

function createRootMessenger(): RootMessenger {
  return new Messenger({ namespace: MOCK_ANY_NAMESPACE });
}

function createServiceMessenger(
  rootMessenger: RootMessenger,
): MoneyAccountApiDataServiceMessenger {
  return new Messenger({
    namespace: serviceName,
    parent: rootMessenger,
  });
}

// ============================================================
// Factory
// ============================================================

function createService(
  env: Env = Env.DEV,
  {
    trace,
    getBearerToken,
    signPersonalMessage,
    queryClientConfig,
  }: {
    trace?: MoneyAccountApiDataServiceTraceCallback;
    getBearerToken?: () => Promise<string>;
    signPersonalMessage?: (messageParams: {
      data: string;
      from: string;
    }) => Promise<string>;
    queryClientConfig?: QueryClientConfig;
  } = {},
): {
  service: MoneyAccountApiDataService;
  rootMessenger: RootMessenger;
  messenger: MoneyAccountApiDataServiceMessenger;
} {
  const rootMessenger = createRootMessenger();
  const messenger = createServiceMessenger(rootMessenger);
  if (getBearerToken) {
    rootMessenger.registerActionHandler(
      'AuthenticationController:getBearerToken',
      getBearerToken,
    );
  }
  if (signPersonalMessage) {
    rootMessenger.registerActionHandler(
      'KeyringController:signPersonalMessage',
      signPersonalMessage,
    );
  }
  rootMessenger.delegate({
    messenger,
    actions: [
      'AuthenticationController:getBearerToken',
      'KeyringController:signPersonalMessage',
    ],
    events: [],
  });
  const service = new MoneyAccountApiDataService({
    messenger,
    env,
    trace,
    queryClientConfig,
  });
  return { service, rootMessenger, messenger };
}

// ============================================================
// Tests
// ============================================================

describe('MoneyAccountApiDataService', () => {
  afterEach(() => {
    nock.cleanAll();
  });

  describe('constructor', () => {
    it('initializes with default PRD environment', () => {
      const rootMessenger = createRootMessenger();
      const messenger = createServiceMessenger(rootMessenger);
      const service = new MoneyAccountApiDataService({ messenger });
      expect(service.name).toBe(serviceName);
      service.destroy();
    });

    it('initializes with specified environment', () => {
      const { service } = createService(Env.UAT);
      expect(service.name).toBe(serviceName);
      service.destroy();
    });
  });

  describe('authentication headers', () => {
    it('attaches the profile bearer token to every API request', async () => {
      const getBearerToken = vi.fn().mockResolvedValue('jwt-token');
      const { service } = createService(Env.DEV, { getBearerToken });
      const requestHeaders = {
        reqheaders: { authorization: 'Bearer jwt-token' },
      };

      const positionsScope = nock(
        MONEY_ACCOUNT_API_URL_MAP[Env.DEV],
        requestHeaders,
      )
        .get(`/v1/positions/${MOCK_ADDRESS}`)
        .reply(200, MOCK_POSITION_RESPONSE);
      const interestScope = nock(
        MONEY_ACCOUNT_API_URL_MAP[Env.DEV],
        requestHeaders,
      )
        .get(`/v1/positions/${MOCK_ADDRESS}/interest`)
        .query({
          vault_address: MOCK_VAULT_ADDRESS,
          window: '7d',
        })
        .reply(200, MOCK_INTEREST_RESPONSE);
      const historyScope = nock(
        MONEY_ACCOUNT_API_URL_MAP[Env.DEV],
        requestHeaders,
      )
        .get(`/v1/positions/${MOCK_ADDRESS}/history`)
        .reply(200, MOCK_HISTORY_RESPONSE);
      const rateHistoryScope = nock(
        MONEY_ACCOUNT_API_URL_MAP[Env.DEV],
        requestHeaders,
      )
        .get(`/v1/vaults/${MOCK_VAULT_ADDRESS}/rate-history`)
        .reply(200, MOCK_RATE_HISTORY_RESPONSE);
      const vaultRateScope = nock(
        MONEY_ACCOUNT_API_URL_MAP[Env.DEV],
        requestHeaders,
      )
        .get(`/v1/vaults/${MOCK_VAULT_ADDRESS}/rate`)
        .reply(200, MOCK_VAULT_RATE_RESPONSE);
      const vaultCompositionScope = nock(
        MONEY_ACCOUNT_API_URL_MAP[Env.DEV],
        requestHeaders,
      )
        .get(`/v1/vaults/${MOCK_VAULT_ADDRESS}/composition`)
        .reply(200, MOCK_VAULT_COMPOSITION_RESPONSE);
      const vaultsScope = nock(
        MONEY_ACCOUNT_API_URL_MAP[Env.DEV],
        requestHeaders,
      )
        .get('/v1/vaults')
        .reply(200, MOCK_VAULTS_RESPONSE);
      const apyHistoryScope = nock(
        MONEY_ACCOUNT_API_URL_MAP[Env.DEV],
        requestHeaders,
      )
        .get('/v1/vaults/apy-history')
        .reply(200, MOCK_APY_HISTORY_RESPONSE);
      const vaultShareValuationsScope = nock(
        MONEY_ACCOUNT_API_URL_MAP[Env.DEV],
        requestHeaders,
      )
        .get(`/v1/positions/${MOCK_ADDRESS}/vault-share-valuations`)
        .query({ tx_hashes: MOCK_TX_HASH })
        .reply(200, MOCK_VAULT_SHARE_VALUATIONS_RESPONSE);

      await service.fetchPositions(MOCK_ADDRESS);
      await service.fetchInterest(MOCK_ADDRESS, {
        vaultAddress: MOCK_VAULT_ADDRESS,
        window: '7d',
      });
      await service.fetchHistory(MOCK_ADDRESS);
      await service.fetchRateHistory(MOCK_VAULT_ADDRESS);
      await service.fetchVaultRate(MOCK_VAULT_ADDRESS);
      await service.fetchVaultComposition(MOCK_VAULT_ADDRESS);
      await service.fetchVaults();
      await service.fetchApyHistory();
      await service.fetchVaultShareValuations(MOCK_ADDRESS, {
        txHashes: [MOCK_TX_HASH],
      });

      expect(getBearerToken).toHaveBeenCalledTimes(9);
      positionsScope.done();
      interestScope.done();
      historyScope.done();
      rateHistoryScope.done();
      vaultRateScope.done();
      vaultCompositionScope.done();
      vaultsScope.done();
      apyHistoryScope.done();
      vaultShareValuationsScope.done();
      service.destroy();
    });

    it('proceeds unauthenticated when token retrieval fails', async () => {
      const { service } = createService(Env.DEV, {
        getBearerToken: async () => {
          throw new Error('wallet is locked');
        },
      });
      const scope = nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV], {
        badheaders: ['authorization'],
      })
        .get(`/v1/positions/${MOCK_ADDRESS}`)
        .reply(200, MOCK_POSITION_RESPONSE);

      const result = await service.fetchPositions(MOCK_ADDRESS);

      expect(result).toStrictEqual(MOCK_POSITION_RESPONSE);
      scope.done();
      service.destroy();
    });

    it('omits the authorization header when the token is empty', async () => {
      const { service } = createService(Env.DEV, {
        getBearerToken: async () => '',
      });
      const scope = nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV], {
        badheaders: ['authorization'],
      })
        .get(`/v1/positions/${MOCK_ADDRESS}`)
        .reply(200, MOCK_POSITION_RESPONSE);

      const result = await service.fetchPositions(MOCK_ADDRESS);

      expect(result).toStrictEqual(MOCK_POSITION_RESPONSE);
      scope.done();
      service.destroy();
    });
  });

  describe('fetchPositions', () => {
    it('returns position data for a valid address', async () => {
      const { service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}`)
        .reply(200, MOCK_POSITION_RESPONSE);

      const result = await service.fetchPositions(MOCK_ADDRESS);
      expect(result).toStrictEqual(MOCK_POSITION_RESPONSE);
      service.destroy();
    });

    it('lowercases the address in the request', async () => {
      const { service } = createService(Env.DEV);
      const upperAddress = MOCK_ADDRESS.toUpperCase().replace('0X', '0x');

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}`)
        .reply(200, MOCK_POSITION_RESPONSE);

      const result = await service.fetchPositions(upperAddress);
      expect(result).toStrictEqual(MOCK_POSITION_RESPONSE);
      service.destroy();
    });

    it('sends Cache-Control: no-cache and invalidates the cached result when fresh', async () => {
      const { service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}`)
        .reply(200, MOCK_POSITION_RESPONSE);

      await service.fetchPositions(MOCK_ADDRESS);

      const refreshed = {
        ...MOCK_POSITION_RESPONSE,
        as_of_block: 99999,
        balance: {
          ...MOCK_POSITION_BALANCE,
          musd_balance: '99',
          total_balance: '1513626',
        },
      };

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}`)
        .matchHeader('cache-control', 'no-cache')
        .reply(200, refreshed);

      const freshResult = await service.fetchPositions(MOCK_ADDRESS, {
        fresh: true,
      });
      expect(freshResult.as_of_block).toBe(99999);
      expect(freshResult.balance?.musd_balance).toBe('99');

      // The fresh result is invalidated after it is returned, so the next
      // steady-state read must hit the network again rather than serve a
      // pre-transaction body.
      const afterFresh = {
        ...MOCK_POSITION_RESPONSE,
        as_of_block: 100000,
      };
      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}`)
        .reply(200, afterFresh);

      const steadyState = await service.fetchPositions(MOCK_ADDRESS);
      expect(steadyState.as_of_block).toBe(100000);
      service.destroy();
    });

    it('retries a fresh fetchPositions request using the service policy', async () => {
      const { service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}`)
        .matchHeader('cache-control', 'no-cache')
        .reply(500);
      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}`)
        .matchHeader('cache-control', 'no-cache')
        .reply(200, MOCK_POSITION_RESPONSE);

      const result = await service.fetchPositions(MOCK_ADDRESS, {
        fresh: true,
      });

      expect(result).toStrictEqual(MOCK_POSITION_RESPONSE);
      service.destroy();
    });

    it('throws HttpError after exhausting retries on a fresh fetchPositions request', async () => {
      const { service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}`)
        .matchHeader('cache-control', 'no-cache')
        .times(DEFAULT_MAX_RETRIES + 1)
        .reply(500);

      await expect(
        service.fetchPositions(MOCK_ADDRESS, { fresh: true }),
      ).rejects.toThrow(HttpError);
      service.destroy();
    });

    it('throws HttpError on non-2xx response', async () => {
      const { service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}`)
        .times(DEFAULT_MAX_RETRIES + 1)
        .reply(500);

      await expect(service.fetchPositions(MOCK_ADDRESS)).rejects.toThrow(
        HttpError,
      );
      service.destroy();
    });

    it('does not retry an authorization failure', async () => {
      const { service } = createService(Env.DEV);
      const scope = nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}`)
        .once()
        .reply(403);

      await expect(service.fetchPositions(MOCK_ADDRESS)).rejects.toThrow(
        HttpError,
      );

      scope.done();
      service.destroy();
    });

    it('retries a rate-limit response', async () => {
      const { service } = createService(Env.DEV);
      const scope = nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}`)
        .times(DEFAULT_MAX_RETRIES + 1)
        .reply(429);

      await expect(service.fetchPositions(MOCK_ADDRESS)).rejects.toThrow(
        HttpError,
      );

      scope.done();
      service.destroy();
    });

    it('throws MoneyAccountApiResponseValidationError on malformed response', async () => {
      const { service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}`)
        .once()
        .reply(200, { invalid: true });

      await expect(service.fetchPositions(MOCK_ADDRESS)).rejects.toThrow(
        MoneyAccountApiResponseValidationError,
      );
      service.destroy();
    });

    it('accepts a null balance when the API balance path is unavailable', async () => {
      const { service } = createService(Env.DEV);
      const responseWithNullBalance = {
        ...MOCK_POSITION_RESPONSE,
        balance: null,
      };

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}`)
        .reply(200, responseWithNullBalance);

      const result = await service.fetchPositions(MOCK_ADDRESS);
      expect(result).toStrictEqual(responseWithNullBalance);
      service.destroy();
    });

    it('accepts a response that omits the balance field', async () => {
      const { service } = createService(Env.DEV);
      const { balance: _balance, ...responseWithoutBalance } =
        MOCK_POSITION_RESPONSE;

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}`)
        .reply(200, responseWithoutBalance);

      const result = await service.fetchPositions(MOCK_ADDRESS);
      expect(result).toStrictEqual(responseWithoutBalance);
      service.destroy();
    });

    it('accepts a null effective_apy when invested history is too short', async () => {
      const { service } = createService(Env.DEV);
      const response = {
        ...MOCK_POSITION_RESPONSE,
        positions: [
          {
            ...MOCK_POSITION_RESPONSE.positions[0],
            effective_apy: null,
          },
        ],
      };

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}`)
        .reply(200, response);

      const result = await service.fetchPositions(MOCK_ADDRESS);
      expect(result.positions[0]?.effective_apy).toBeNull();
      service.destroy();
    });

    it('throws MoneyAccountApiResponseValidationError on malformed balance', async () => {
      const { service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}`)
        .reply(200, {
          ...MOCK_POSITION_RESPONSE,
          balance: { musd_balance: '1' },
        });

      await expect(service.fetchPositions(MOCK_ADDRESS)).rejects.toThrow(
        MoneyAccountApiResponseValidationError,
      );
      service.destroy();
    });

    it('caches responses via TanStack Query', async () => {
      const { service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}`)
        .once()
        .reply(200, MOCK_POSITION_RESPONSE);

      const result1 = await service.fetchPositions(MOCK_ADDRESS);
      const result2 = await service.fetchPositions(MOCK_ADDRESS);
      expect(result1).toStrictEqual(result2);
      service.destroy();
    });

    it('is callable via messenger action', async () => {
      const { rootMessenger, service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}`)
        .reply(200, MOCK_POSITION_RESPONSE);

      const result = await rootMessenger.call(
        'MoneyAccountApiDataService:fetchPositions',
        MOCK_ADDRESS,
      );
      expect(result).toStrictEqual(MOCK_POSITION_RESPONSE);
      service.destroy();
    });
  });

  describe('fetchInterest', () => {
    it('returns interest data for valid params', async () => {
      const { service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}/interest`)
        .query({
          vault_address: MOCK_VAULT_ADDRESS,
          window: '7d',
        })
        .reply(200, MOCK_INTEREST_RESPONSE);

      const result = await service.fetchInterest(MOCK_ADDRESS, {
        vaultAddress: MOCK_VAULT_ADDRESS,
        window: '7d',
      });
      expect(result).toStrictEqual(MOCK_INTEREST_RESPONSE);
      service.destroy();
    });

    it('includes chain_id query param when specified', async () => {
      const { service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}/interest`)
        .query({
          vault_address: MOCK_VAULT_ADDRESS,
          window: '30d',
          chain_id: '143',
        })
        .reply(200, MOCK_INTEREST_RESPONSE);

      const result = await service.fetchInterest(MOCK_ADDRESS, {
        vaultAddress: MOCK_VAULT_ADDRESS,
        window: '30d',
        chainId: 143,
      });
      expect(result).toStrictEqual(MOCK_INTEREST_RESPONSE);
      service.destroy();
    });

    it('throws HttpError on non-2xx response', async () => {
      const { service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}/interest`)
        .query({
          vault_address: MOCK_VAULT_ADDRESS,
          window: '7d',
        })
        .times(DEFAULT_MAX_RETRIES + 1)
        .reply(400);

      await expect(
        service.fetchInterest(MOCK_ADDRESS, {
          vaultAddress: MOCK_VAULT_ADDRESS,
          window: '7d',
        }),
      ).rejects.toThrow(HttpError);
      service.destroy();
    });

    it('includes the redacted response body and diagnostic headers on non-2xx responses', async () => {
      const { service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}/interest`)
        .query({
          vault_address: MOCK_VAULT_ADDRESS,
          window: 'since_inception',
        })
        .times(DEFAULT_MAX_RETRIES + 1)
        .reply(
          400,
          {
            message: `'${MOCK_ADDRESS}' is an invalid address`,
            error: 'Bad Request',
            statusCode: 400,
          },
          { 'X-Amzn-Trace-Id': 'Root=1-abc' },
        );

      const error = await service
        .fetchInterest(MOCK_ADDRESS, {
          vaultAddress: MOCK_VAULT_ADDRESS,
          window: 'since_inception',
        })
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(MoneyAccountApiHttpError);
      expect(error).toMatchObject({
        httpStatus: 400,
        responseBody: JSON.stringify({
          message: `'${REDACTED_ADDRESS}' is an invalid address`,
          error: 'Bad Request',
          statusCode: 400,
        }),
        responseHeaders: {
          'content-type': 'application/json',
          'x-amzn-trace-id': 'Root=1-abc',
        },
      });
      service.destroy();
    });

    it('throws MoneyAccountApiResponseValidationError on malformed response', async () => {
      const { service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}/interest`)
        .query({
          vault_address: MOCK_VAULT_ADDRESS,
          window: '7d',
        })
        .once()
        .reply(200, { bad: 'data' });

      await expect(
        service.fetchInterest(MOCK_ADDRESS, {
          vaultAddress: MOCK_VAULT_ADDRESS,
          window: '7d',
        }),
      ).rejects.toThrow(MoneyAccountApiResponseValidationError);
      service.destroy();
    });

    it('is callable via messenger action', async () => {
      const { rootMessenger, service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}/interest`)
        .query({
          vault_address: MOCK_VAULT_ADDRESS,
          window: '7d',
        })
        .reply(200, MOCK_INTEREST_RESPONSE);

      const result = await rootMessenger.call(
        'MoneyAccountApiDataService:fetchInterest',
        MOCK_ADDRESS,
        { vaultAddress: MOCK_VAULT_ADDRESS, window: '7d' },
      );
      expect(result).toStrictEqual(MOCK_INTEREST_RESPONSE);
      service.destroy();
    });
  });

  describe('fetchInterestHistory', () => {
    const mixedCaseAddress = '0xAbCd111111111111111111111111111111111111';

    it('returns the interest history, lowercases the address, and sends chain_id', async () => {
      const { service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${mixedCaseAddress.toLowerCase()}/interest-history`)
        .query({ chain_id: '143' })
        .reply(200, {
          ...MOCK_INTEREST_HISTORY_RESPONSE,
          address: mixedCaseAddress.toLowerCase(),
        });

      const result = await service.fetchInterestHistory(mixedCaseAddress, {
        chainId: 143,
      });
      expect(result).toStrictEqual({
        ...MOCK_INTEREST_HISTORY_RESPONSE,
        address: mixedCaseAddress.toLowerCase(),
      });
      service.destroy();
    });

    it('attaches the profile bearer token', async () => {
      const getBearerToken = vi.fn().mockResolvedValue('jwt-token');
      const { service } = createService(Env.DEV, { getBearerToken });
      const scope = nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV], {
        reqheaders: { authorization: 'Bearer jwt-token' },
      })
        .get(`/v1/positions/${MOCK_ADDRESS}/interest-history`)
        .query({ chain_id: '143' })
        .reply(200, MOCK_INTEREST_HISTORY_RESPONSE);

      const result = await service.fetchInterestHistory(MOCK_ADDRESS, {
        chainId: 143,
      });

      expect(result).toStrictEqual(MOCK_INTEREST_HISTORY_RESPONSE);
      expect(getBearerToken).toHaveBeenCalledTimes(1);
      scope.done();
      service.destroy();
    });

    it('caches and deduplicates requests within the stale time, keyed by address and chain id', async () => {
      const { service } = createService(Env.DEV);
      const otherChainResponse = {
        ...MOCK_INTEREST_HISTORY_RESPONSE,
        chain_id: 1,
      };

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}/interest-history`)
        .query({ chain_id: '143' })
        .once()
        .reply(200, MOCK_INTEREST_HISTORY_RESPONSE);
      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}/interest-history`)
        .query({ chain_id: '1' })
        .once()
        .reply(200, otherChainResponse);

      const [first, second] = await Promise.all([
        service.fetchInterestHistory(MOCK_ADDRESS, { chainId: 143 }),
        service.fetchInterestHistory(MOCK_ADDRESS, { chainId: 143 }),
      ]);
      const cached = await service.fetchInterestHistory(MOCK_ADDRESS, {
        chainId: 143,
      });
      const otherChain = await service.fetchInterestHistory(MOCK_ADDRESS, {
        chainId: 1,
      });
      const cachedOtherChain = await service.fetchInterestHistory(
        MOCK_ADDRESS,
        { chainId: 1 },
      );

      expect(first).toStrictEqual(MOCK_INTEREST_HISTORY_RESPONSE);
      expect(second).toStrictEqual(MOCK_INTEREST_HISTORY_RESPONSE);
      expect(cached).toStrictEqual(MOCK_INTEREST_HISTORY_RESPONSE);
      expect(otherChain).toStrictEqual(otherChainResponse);
      expect(cachedOtherChain).toStrictEqual(otherChainResponse);
      expect(nock.isDone()).toBe(true);
      service.destroy();
    });

    it('refetches after the 15-minute stale time', async () => {
      const { service } = createService(Env.DEV);
      const now = Date.parse('2026-12-03T12:00:00Z');
      const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(now);

      const scope = nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}/interest-history`)
        .query({ chain_id: '143' })
        .twice()
        .reply(200, MOCK_INTEREST_HISTORY_RESPONSE);

      await service.fetchInterestHistory(MOCK_ADDRESS, { chainId: 143 });
      nowSpy.mockReturnValue(now + 15 * 60 * 1000 + 1);
      await service.fetchInterestHistory(MOCK_ADDRESS, { chainId: 143 });

      expect(scope.isDone()).toBe(true);
      nowSpy.mockRestore();
      service.destroy();
    });

    it('throws HttpError on a 400 response', async () => {
      const { service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}/interest-history`)
        .query({ chain_id: '143' })
        .times(DEFAULT_MAX_RETRIES + 1)
        .reply(400);

      const error: unknown = await service
        .fetchInterestHistory(MOCK_ADDRESS, { chainId: 143 })
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(HttpError);
      expect(error).toMatchObject({ httpStatus: 400 });
      service.destroy();
    });

    it('throws MoneyAccountApiResponseValidationError on a malformed response without retrying', async () => {
      const { service } = createService(Env.DEV);
      const scope = nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}/interest-history`)
        .query({ chain_id: '143' })
        .once()
        .reply(200, { not: 'valid' });

      await expect(
        service.fetchInterestHistory(MOCK_ADDRESS, { chainId: 143 }),
      ).rejects.toThrow(MoneyAccountApiResponseValidationError);
      scope.done();
      service.destroy();
    });

    it('accepts unknown unavailable_reasons values so new API reasons do not require a client release', async () => {
      const { service } = createService(Env.DEV);
      const futureReasonResponse = {
        ...MOCK_INTEREST_HISTORY_RESPONSE,
        ranges: [
          {
            ...MOCK_INTEREST_HISTORY_RESPONSE.ranges[0],
            unavailable_reasons: ['future_reason_from_server'],
          },
        ],
      };

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}/interest-history`)
        .query({ chain_id: '143' })
        .reply(200, futureReasonResponse);

      const result = await service.fetchInterestHistory(MOCK_ADDRESS, {
        chainId: 143,
      });
      expect(result).toStrictEqual(futureReasonResponse);
      service.destroy();
    });

    it('is callable via messenger action', async () => {
      const { rootMessenger, service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}/interest-history`)
        .query({ chain_id: '143' })
        .reply(200, MOCK_INTEREST_HISTORY_RESPONSE);

      const result = await rootMessenger.call(
        'MoneyAccountApiDataService:fetchInterestHistory',
        MOCK_ADDRESS,
        { chainId: 143 },
      );
      expect(result).toStrictEqual(MOCK_INTEREST_HISTORY_RESPONSE);
      service.destroy();
    });
  });

  describe('fetchHistory', () => {
    it('returns history data with no options', async () => {
      const { service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}/history`)
        .reply(200, MOCK_HISTORY_RESPONSE);

      const result = await service.fetchHistory(MOCK_ADDRESS);
      expect(result).toStrictEqual(MOCK_HISTORY_RESPONSE);
      service.destroy();
    });

    it('includes vault_address query param when specified', async () => {
      const { service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}/history`)
        .query({ vault_address: MOCK_VAULT_ADDRESS })
        .reply(200, MOCK_HISTORY_RESPONSE);

      const result = await service.fetchHistory(MOCK_ADDRESS, {
        vaultAddress: MOCK_VAULT_ADDRESS,
      });
      expect(result).toStrictEqual(MOCK_HISTORY_RESPONSE);
      service.destroy();
    });

    it('includes all optional query params', async () => {
      const { service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}/history`)
        .query({
          vault_address: MOCK_VAULT_ADDRESS,
          chain_id: '143',
          cursor: 'abc123',
          limit: '10',
        })
        .reply(200, MOCK_HISTORY_RESPONSE);

      const result = await service.fetchHistory(MOCK_ADDRESS, {
        vaultAddress: MOCK_VAULT_ADDRESS,
        chainId: 143,
        cursor: 'abc123',
        limit: 10,
      });
      expect(result).toStrictEqual(MOCK_HISTORY_RESPONSE);
      service.destroy();
    });

    it('supports paginated fetching via cursor', async () => {
      const { service } = createService(Env.DEV);

      const page2Response = {
        ...MOCK_HISTORY_RESPONSE,
        next_cursor: null,
        has_more: false,
      };

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}/history`)
        .reply(200, MOCK_HISTORY_RESPONSE);

      const firstPage = await service.fetchHistory(MOCK_ADDRESS);
      expect(firstPage.next_cursor).toBe('eyJiIjoxMDAwMH0=');

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}/history`)
        .query({ cursor: 'eyJiIjoxMDAwMH0=' })
        .reply(200, page2Response);

      const secondPage = await service.fetchHistory(MOCK_ADDRESS, {
        cursor: 'eyJiIjoxMDAwMH0=',
      });
      expect(secondPage.next_cursor).toBeNull();
      expect(secondPage.has_more).toBe(false);
      service.destroy();
    });

    it('throws HttpError on non-2xx response', async () => {
      const { service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}/history`)
        .times(DEFAULT_MAX_RETRIES + 1)
        .reply(500);

      await expect(service.fetchHistory(MOCK_ADDRESS)).rejects.toThrow(
        HttpError,
      );
      service.destroy();
    });

    it('throws MoneyAccountApiResponseValidationError on malformed response', async () => {
      const { service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}/history`)
        .once()
        .reply(200, { wrong: 'shape' });

      await expect(service.fetchHistory(MOCK_ADDRESS)).rejects.toThrow(
        MoneyAccountApiResponseValidationError,
      );
      service.destroy();
    });

    it('is callable via messenger action', async () => {
      const { rootMessenger, service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}/history`)
        .reply(200, MOCK_HISTORY_RESPONSE);

      const result = await rootMessenger.call(
        'MoneyAccountApiDataService:fetchHistory',
        MOCK_ADDRESS,
      );
      expect(result).toStrictEqual(MOCK_HISTORY_RESPONSE);
      service.destroy();
    });
  });

  describe('fetchRateHistory', () => {
    it('returns rate history data with no options', async () => {
      const { service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/vaults/${MOCK_VAULT_ADDRESS}/rate-history`)
        .reply(200, MOCK_RATE_HISTORY_RESPONSE);

      const result = await service.fetchRateHistory(MOCK_VAULT_ADDRESS);
      expect(result).toStrictEqual(MOCK_RATE_HISTORY_RESPONSE);
      service.destroy();
    });

    it('includes optional query params', async () => {
      const { service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/vaults/${MOCK_VAULT_ADDRESS}/rate-history`)
        .query({
          chain_id: '143',
          from: '2026-05-01T00:00:00Z',
          to: '2026-06-01T00:00:00Z',
        })
        .reply(200, MOCK_RATE_HISTORY_RESPONSE);

      const result = await service.fetchRateHistory(MOCK_VAULT_ADDRESS, {
        chainId: 143,
        from: '2026-05-01T00:00:00Z',
        to: '2026-06-01T00:00:00Z',
      });
      expect(result).toStrictEqual(MOCK_RATE_HISTORY_RESPONSE);
      service.destroy();
    });

    it('throws HttpError on non-2xx response', async () => {
      const { service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/vaults/${MOCK_VAULT_ADDRESS}/rate-history`)
        .times(DEFAULT_MAX_RETRIES + 1)
        .reply(404);

      await expect(
        service.fetchRateHistory(MOCK_VAULT_ADDRESS),
      ).rejects.toThrow(HttpError);
      service.destroy();
    });

    it('throws MoneyAccountApiResponseValidationError on malformed response', async () => {
      const { service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/vaults/${MOCK_VAULT_ADDRESS}/rate-history`)
        .once()
        .reply(200, { not: 'valid' });

      await expect(
        service.fetchRateHistory(MOCK_VAULT_ADDRESS),
      ).rejects.toThrow(MoneyAccountApiResponseValidationError);
      service.destroy();
    });

    it('is callable via messenger action', async () => {
      const { rootMessenger, service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/vaults/${MOCK_VAULT_ADDRESS}/rate-history`)
        .reply(200, MOCK_RATE_HISTORY_RESPONSE);

      const result = await rootMessenger.call(
        'MoneyAccountApiDataService:fetchRateHistory',
        MOCK_VAULT_ADDRESS,
      );
      expect(result).toStrictEqual(MOCK_RATE_HISTORY_RESPONSE);
      service.destroy();
    });
  });

  describe('fetchVaultRate', () => {
    const mixedCaseVaultAddress = '0xAbCd222222222222222222222222222222222222';

    it('returns the current rate and lowercases the vault address', async () => {
      const { service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/vaults/${mixedCaseVaultAddress.toLowerCase()}/rate`)
        .query({})
        .reply(200, {
          ...MOCK_VAULT_RATE_RESPONSE,
          vault_address: mixedCaseVaultAddress.toLowerCase(),
        });

      const result = await service.fetchVaultRate(mixedCaseVaultAddress);
      expect(result).toStrictEqual({
        ...MOCK_VAULT_RATE_RESPONSE,
        vault_address: mixedCaseVaultAddress.toLowerCase(),
      });
      service.destroy();
    });

    it('sends chain_id only when provided', async () => {
      const { service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/vaults/${MOCK_VAULT_ADDRESS}/rate`)
        .query({ chain_id: '143' })
        .reply(200, MOCK_VAULT_RATE_RESPONSE);

      const result = await service.fetchVaultRate(MOCK_VAULT_ADDRESS, {
        chainId: 143,
      });
      expect(result).toStrictEqual(MOCK_VAULT_RATE_RESPONSE);
      service.destroy();
    });

    it('attaches the profile bearer token', async () => {
      const getBearerToken = vi.fn().mockResolvedValue('jwt-token');
      const { service } = createService(Env.DEV, { getBearerToken });
      const scope = nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV], {
        reqheaders: { authorization: 'Bearer jwt-token' },
      })
        .get(`/v1/vaults/${MOCK_VAULT_ADDRESS}/rate`)
        .reply(200, MOCK_VAULT_RATE_RESPONSE);

      const result = await service.fetchVaultRate(MOCK_VAULT_ADDRESS);

      expect(result).toStrictEqual(MOCK_VAULT_RATE_RESPONSE);
      expect(getBearerToken).toHaveBeenCalledTimes(1);
      scope.done();
      service.destroy();
    });

    it('omits the authorization header when token retrieval fails', async () => {
      const { service } = createService(Env.DEV, {
        getBearerToken: async () => {
          throw new Error('wallet is locked');
        },
      });
      const scope = nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV], {
        badheaders: ['authorization'],
      })
        .get(`/v1/vaults/${MOCK_VAULT_ADDRESS}/rate`)
        .reply(200, MOCK_VAULT_RATE_RESPONSE);

      const result = await service.fetchVaultRate(MOCK_VAULT_ADDRESS);

      expect(result).toStrictEqual(MOCK_VAULT_RATE_RESPONSE);
      scope.done();
      service.destroy();
    });

    it('caches and deduplicates requests within the stale time, keyed by chain id', async () => {
      const { service } = createService(Env.DEV);
      const otherChainResponse = {
        ...MOCK_VAULT_RATE_RESPONSE,
        chain_id: 1,
      };

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/vaults/${MOCK_VAULT_ADDRESS}/rate`)
        .query({})
        .once()
        .reply(200, MOCK_VAULT_RATE_RESPONSE);
      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/vaults/${MOCK_VAULT_ADDRESS}/rate`)
        .query({ chain_id: '1' })
        .once()
        .reply(200, otherChainResponse);

      const [first, second] = await Promise.all([
        service.fetchVaultRate(MOCK_VAULT_ADDRESS),
        service.fetchVaultRate(MOCK_VAULT_ADDRESS),
      ]);
      const cached = await service.fetchVaultRate(MOCK_VAULT_ADDRESS);
      const otherChain = await service.fetchVaultRate(MOCK_VAULT_ADDRESS, {
        chainId: 1,
      });
      const cachedOtherChain = await service.fetchVaultRate(
        MOCK_VAULT_ADDRESS,
        { chainId: 1 },
      );

      expect(first).toStrictEqual(MOCK_VAULT_RATE_RESPONSE);
      expect(second).toStrictEqual(MOCK_VAULT_RATE_RESPONSE);
      expect(cached).toStrictEqual(MOCK_VAULT_RATE_RESPONSE);
      expect(otherChain).toStrictEqual(otherChainResponse);
      expect(cachedOtherChain).toStrictEqual(otherChainResponse);
      expect(nock.isDone()).toBe(true);
      service.destroy();
    });

    it('throws HttpError on a 404 response', async () => {
      const { service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/vaults/${MOCK_VAULT_ADDRESS}/rate`)
        .times(DEFAULT_MAX_RETRIES + 1)
        .reply(404);

      const error: unknown = await service
        .fetchVaultRate(MOCK_VAULT_ADDRESS)
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(HttpError);
      expect(error).toMatchObject({ httpStatus: 404 });
      service.destroy();
    });

    it('throws MoneyAccountApiResponseValidationError on a malformed response without retrying', async () => {
      const { service } = createService(Env.DEV);
      const scope = nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/vaults/${MOCK_VAULT_ADDRESS}/rate`)
        .once()
        .reply(200, { not: 'valid' });

      await expect(service.fetchVaultRate(MOCK_VAULT_ADDRESS)).rejects.toThrow(
        MoneyAccountApiResponseValidationError,
      );
      scope.done();
      service.destroy();
    });

    it('is callable via messenger action', async () => {
      const { rootMessenger, service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/vaults/${MOCK_VAULT_ADDRESS}/rate`)
        .query({ chain_id: '143' })
        .reply(200, MOCK_VAULT_RATE_RESPONSE);

      const result = await rootMessenger.call(
        'MoneyAccountApiDataService:fetchVaultRate',
        MOCK_VAULT_ADDRESS,
        { chainId: 143 },
      );
      expect(result).toStrictEqual(MOCK_VAULT_RATE_RESPONSE);
      service.destroy();
    });
  });

  describe('fetchVaultComposition', () => {
    const mixedCaseVaultAddress = '0xAbCd222222222222222222222222222222222222';

    it('returns the composition and lowercases the vault address', async () => {
      const { service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/vaults/${mixedCaseVaultAddress.toLowerCase()}/composition`)
        .reply(200, {
          ...MOCK_VAULT_COMPOSITION_RESPONSE,
          vault_address: mixedCaseVaultAddress.toLowerCase(),
        });

      const result = await service.fetchVaultComposition(mixedCaseVaultAddress);

      expect(result).toStrictEqual({
        ...MOCK_VAULT_COMPOSITION_RESPONSE,
        vault_address: mixedCaseVaultAddress.toLowerCase(),
      });
      service.destroy();
    });

    it('sends chain_id only when provided', async () => {
      const { service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/vaults/${MOCK_VAULT_ADDRESS}/composition`)
        .query({ chain_id: '1' })
        .reply(200, {
          ...MOCK_VAULT_COMPOSITION_RESPONSE,
          chain_id: 1,
        });

      const result = await service.fetchVaultComposition(MOCK_VAULT_ADDRESS, {
        chainId: 1,
      });

      expect(result.chain_id).toBe(1);
      service.destroy();
    });

    it('attaches the optional profile bearer token', async () => {
      const getBearerToken = vi.fn().mockResolvedValue('jwt-token');
      const { service } = createService(Env.DEV, { getBearerToken });

      const scope = nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV], {
        reqheaders: { authorization: 'Bearer jwt-token' },
      })
        .get(`/v1/vaults/${MOCK_VAULT_ADDRESS}/composition`)
        .reply(200, MOCK_VAULT_COMPOSITION_RESPONSE);

      const result = await service.fetchVaultComposition(MOCK_VAULT_ADDRESS);

      expect(result).toStrictEqual(MOCK_VAULT_COMPOSITION_RESPONSE);
      expect(getBearerToken).toHaveBeenCalledTimes(1);
      scope.done();
      service.destroy();
    });

    it('proceeds without authorization when token retrieval fails', async () => {
      const { service } = createService(Env.DEV, {
        getBearerToken: async () => {
          throw new Error('wallet is locked');
        },
      });

      const scope = nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV], {
        badheaders: ['authorization'],
      })
        .get(`/v1/vaults/${MOCK_VAULT_ADDRESS}/composition`)
        .reply(200, MOCK_VAULT_COMPOSITION_RESPONSE);

      const result = await service.fetchVaultComposition(MOCK_VAULT_ADDRESS);

      expect(result).toStrictEqual(MOCK_VAULT_COMPOSITION_RESPONSE);
      scope.done();
      service.destroy();
    });

    it('keeps separate cache entries for differently cased addresses', async () => {
      const { service } = createService(Env.DEV);
      const otherChainResponse = {
        ...MOCK_VAULT_COMPOSITION_RESPONSE,
        chain_id: 1,
      };

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/vaults/${MOCK_VAULT_ADDRESS}/composition`)
        .query({})
        .twice()
        .reply(200, MOCK_VAULT_COMPOSITION_RESPONSE);
      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/vaults/${MOCK_VAULT_ADDRESS}/composition`)
        .query({ chain_id: '1' })
        .once()
        .reply(200, otherChainResponse);

      const [first, second] = await Promise.all([
        service.fetchVaultComposition(MOCK_VAULT_ADDRESS.toUpperCase()),
        service.fetchVaultComposition(MOCK_VAULT_ADDRESS),
      ]);
      const cached = await service.fetchVaultComposition(MOCK_VAULT_ADDRESS);
      const otherChain = await service.fetchVaultComposition(
        MOCK_VAULT_ADDRESS,
        {
          chainId: 1,
        },
      );
      const cachedOtherChain = await service.fetchVaultComposition(
        MOCK_VAULT_ADDRESS,
        { chainId: 1 },
      );

      expect(first).toStrictEqual(MOCK_VAULT_COMPOSITION_RESPONSE);
      expect(second).toStrictEqual(MOCK_VAULT_COMPOSITION_RESPONSE);
      expect(cached).toStrictEqual(MOCK_VAULT_COMPOSITION_RESPONSE);
      expect(otherChain).toStrictEqual(otherChainResponse);
      expect(cachedOtherChain).toStrictEqual(otherChainResponse);
      expect(nock.isDone()).toBe(true);
      service.destroy();
    });

    it('refetches after the 15-minute stale time', async () => {
      const { service } = createService(Env.DEV);
      const now = Date.parse('2026-12-03T12:00:00Z');
      const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(now);

      const scope = nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/vaults/${MOCK_VAULT_ADDRESS}/composition`)
        .twice()
        .reply(200, MOCK_VAULT_COMPOSITION_RESPONSE);

      await service.fetchVaultComposition(MOCK_VAULT_ADDRESS);
      nowSpy.mockReturnValue(now + 15 * 60 * 1000 + 1);
      await service.fetchVaultComposition(MOCK_VAULT_ADDRESS);

      expect(scope.isDone()).toBe(true);
      nowSpy.mockRestore();
      service.destroy();
    });

    it('preserves degraded snapshots, null incentives, and additive fields', async () => {
      const { service } = createService(Env.DEV);
      const response = {
        ...MOCK_VAULT_COMPOSITION_RESPONSE,
        data_freshness: 'degraded' as const,
        stale_reason: 'required_boundary_not_published',
        incentive_data_status: 'unavailable' as const,
        incentives_fetched_at: null,
        incentive_unavailable_reason: 'merkl_unavailable',
        components: [
          {
            ...MOCK_VAULT_COMPOSITION_RESPONSE.components[0],
            incentive_apr: null,
            estimated_total_annual_rate: null,
            weighted_incentive_apr_contribution: null,
            additive_component_field: 'preserved',
          },
        ],
        additive_response_field: { source: 'api' },
      };

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/vaults/${MOCK_VAULT_ADDRESS}/composition`)
        .reply(200, response);

      expect(
        await service.fetchVaultComposition(MOCK_VAULT_ADDRESS),
      ).toStrictEqual(response);
      service.destroy();
    });

    it('preserves an available negative incentives residual independently of incentive data status', async () => {
      const { service } = createService(Env.DEV);
      const response = {
        ...MOCK_VAULT_COMPOSITION_RESPONSE,
        incentive_data_status: 'unavailable' as const,
        incentives_fetched_at: null,
        incentive_unavailable_reason: 'merkl_unavailable',
      };

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/vaults/${MOCK_VAULT_ADDRESS}/composition`)
        .reply(200, response);

      const result = await service.fetchVaultComposition(MOCK_VAULT_ADDRESS);

      expect(result.yield_breakdown.status).toBe('available');
      expect(result.yield_breakdown.incentives_residual_rate).toBe(
        '-0.000123456789012345',
      );
      expect(result.yield_breakdown.unavailable_reason).toBeNull();
      expect(result.incentive_data_status).toBe('unavailable');
      service.destroy();
    });

    it('preserves unavailable yield breakdown values as null', async () => {
      const { service } = createService(Env.DEV);
      const response = {
        ...MOCK_VAULT_COMPOSITION_RESPONSE,
        yield_breakdown: {
          status: 'unavailable' as const,
          unavailable_reason: 'insufficient_snapshots' as const,
          window_start: null,
          window_end: null,
          headline_net_rate: null,
          organic_net_rate: null,
          incentives_residual_rate: null,
          organic_snapshots_in_window: 3,
        },
      };

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/vaults/${MOCK_VAULT_ADDRESS}/composition`)
        .reply(200, response);

      const result = await service.fetchVaultComposition(MOCK_VAULT_ADDRESS);

      expect(result.yield_breakdown.status).toBe('unavailable');
      expect(result.yield_breakdown.unavailable_reason).toBe(
        'insufficient_snapshots',
      );
      expect(result.yield_breakdown.window_start).toBeNull();
      expect(result.yield_breakdown.window_end).toBeNull();
      expect(result.yield_breakdown.headline_net_rate).toBeNull();
      expect(result.yield_breakdown.organic_net_rate).toBeNull();
      expect(result.yield_breakdown.incentives_residual_rate).toBeNull();
      service.destroy();
    });

    it('accepts unknown yield breakdown unavailable reasons', async () => {
      const { service } = createService(Env.DEV);
      const response = {
        ...MOCK_VAULT_COMPOSITION_RESPONSE,
        yield_breakdown: {
          status: 'unavailable' as const,
          unavailable_reason: 'future_reason_from_server',
          window_start: null,
          window_end: null,
          headline_net_rate: null,
          organic_net_rate: null,
          incentives_residual_rate: null,
          organic_snapshots_in_window: 3,
        },
      };

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/vaults/${MOCK_VAULT_ADDRESS}/composition`)
        .reply(200, response);

      const result = await service.fetchVaultComposition(MOCK_VAULT_ADDRESS);

      expect(result).toStrictEqual(response);
      service.destroy();
    });

    it('rejects a composition response without yield breakdown', async () => {
      const { service } = createService(Env.DEV);
      const response = Object.fromEntries(
        Object.entries(MOCK_VAULT_COMPOSITION_RESPONSE).filter(
          ([key]) => key !== 'yield_breakdown',
        ),
      );

      const scope = nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/vaults/${MOCK_VAULT_ADDRESS}/composition`)
        .once()
        .reply(200, response);

      await expect(
        service.fetchVaultComposition(MOCK_VAULT_ADDRESS),
      ).rejects.toThrow(MoneyAccountApiResponseValidationError);
      scope.done();
      service.destroy();
    });

    it('rejects available yield breakdowns with unavailable fields', async () => {
      const { service } = createService(Env.DEV);
      const response = {
        ...MOCK_VAULT_COMPOSITION_RESPONSE,
        yield_breakdown: {
          ...MOCK_VAULT_COMPOSITION_RESPONSE.yield_breakdown,
          window_start: null,
        },
      };

      const scope = nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/vaults/${MOCK_VAULT_ADDRESS}/composition`)
        .once()
        .reply(200, response);

      await expect(
        service.fetchVaultComposition(MOCK_VAULT_ADDRESS),
      ).rejects.toThrow(MoneyAccountApiResponseValidationError);
      scope.done();
      service.destroy();
    });

    it('preserves new vault composition keys', async () => {
      const { service } = createService(Env.DEV);
      const response = {
        ...MOCK_VAULT_COMPOSITION_RESPONSE,
        vault_key: 'future_vault',
        components: [
          {
            ...MOCK_VAULT_COMPOSITION_RESPONSE.components[0],
            component_key: 'future_component',
            protocol: 'future_protocol',
          },
        ],
        protocols: [
          {
            ...MOCK_VAULT_COMPOSITION_RESPONSE.protocols[0],
            protocol_key: 'future_protocol',
          },
        ],
        markets: [
          {
            ...MOCK_VAULT_COMPOSITION_RESPONSE.markets[0],
            parent_component_key: 'future_component',
          },
        ],
      };
      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/vaults/${MOCK_VAULT_ADDRESS}/composition`)
        .reply(200, response);

      expect(
        await service.fetchVaultComposition(MOCK_VAULT_ADDRESS),
      ).toStrictEqual(response);
      service.destroy();
    });

    it('rejects a non-string composition key without retrying', async () => {
      const { service } = createService(Env.DEV);
      const scope = nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/vaults/${MOCK_VAULT_ADDRESS}/composition`)
        .once()
        .reply(200, {
          ...MOCK_VAULT_COMPOSITION_RESPONSE,
          components: [
            {
              ...MOCK_VAULT_COMPOSITION_RESPONSE.components[0],
              component_key: 123,
            },
          ],
        });

      await expect(
        service.fetchVaultComposition(MOCK_VAULT_ADDRESS),
      ).rejects.toThrow(MoneyAccountApiResponseValidationError);
      scope.done();
      service.destroy();
    });

    it('retries a temporary 503 response and returns the recovered snapshot', async () => {
      const { service } = createService(Env.DEV);
      const scope = nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/vaults/${MOCK_VAULT_ADDRESS}/composition`)
        .reply(503, { message: 'temporarily unavailable' })
        .get(`/v1/vaults/${MOCK_VAULT_ADDRESS}/composition`)
        .reply(200, MOCK_VAULT_COMPOSITION_RESPONSE);

      expect(
        await service.fetchVaultComposition(MOCK_VAULT_ADDRESS),
      ).toStrictEqual(MOCK_VAULT_COMPOSITION_RESPONSE);
      scope.done();
      service.destroy();
    });

    it('preserves a terminal 404 under the existing retry policy', async () => {
      const { service } = createService(Env.DEV);
      const scope = nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/vaults/${MOCK_VAULT_ADDRESS}/composition`)
        .times(DEFAULT_MAX_RETRIES + 1)
        .reply(404, { message: 'vault not tracked' });

      await expect(
        service.fetchVaultComposition(MOCK_VAULT_ADDRESS),
      ).rejects.toMatchObject({ httpStatus: 404 });
      scope.done();
      service.destroy();
    });

    it('is callable via messenger action and emits the composition trace', async () => {
      const trace = vi.fn(
        async <Result>(
          _request: MoneyAccountApiDataServiceTraceRequest,
          fn?: (context?: TraceContext) => Result,
        ): Promise<Result> => await Promise.resolve(fn?.() as Result),
      );
      const { rootMessenger, service } = createService(Env.DEV, { trace });

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/vaults/${MOCK_VAULT_ADDRESS}/composition`)
        .reply(200, MOCK_VAULT_COMPOSITION_RESPONSE);

      const result = await rootMessenger.call(
        'MoneyAccountApiDataService:fetchVaultComposition',
        MOCK_VAULT_ADDRESS,
      );

      expect(result).toStrictEqual(MOCK_VAULT_COMPOSITION_RESPONSE);
      expect(trace).toHaveBeenCalledWith(
        expect.objectContaining({
          name: TRACES.VAULT_COMPOSITION_API,
          data: expect.objectContaining({
            operation: 'fetchVaultComposition',
          }),
        }),
        expect.any(Function),
      );
      service.destroy();
    });
  });

  describe('fetchVaults', () => {
    it('returns the vault catalog', async () => {
      const { service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get('/v1/vaults')
        .reply(200, MOCK_VAULTS_RESPONSE);

      const result = await service.fetchVaults();
      expect(result).toStrictEqual(MOCK_VAULTS_RESPONSE);
      service.destroy();
    });

    it('is callable via messenger action', async () => {
      const { rootMessenger, service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get('/v1/vaults')
        .reply(200, MOCK_VAULTS_RESPONSE);

      const result = await rootMessenger.call(
        'MoneyAccountApiDataService:fetchVaults',
      );
      expect(result).toStrictEqual(MOCK_VAULTS_RESPONSE);
      service.destroy();
    });

    it('throws MoneyAccountApiResponseValidationError on a malformed response without retrying', async () => {
      const { service } = createService(Env.DEV);
      const scope = nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get('/v1/vaults')
        .once()
        .reply(200, { vaults: [{ not: 'valid' }] });

      await expect(service.fetchVaults()).rejects.toThrow(
        MoneyAccountApiResponseValidationError,
      );
      scope.done();
      service.destroy();
    });

    it('throws MoneyAccountApiHttpError on a 5xx response', async () => {
      const { service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get('/v1/vaults')
        .times(DEFAULT_MAX_RETRIES + 1)
        .reply(503);

      const error: unknown = await service
        .fetchVaults()
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(MoneyAccountApiHttpError);
      service.destroy();
    });
  });

  describe('fetchApyHistory', () => {
    const mixedCaseVaultAddress = '0xAbCd222222222222222222222222222222222222';
    const [vault] = MOCK_APY_HISTORY_RESPONSE.vaults;

    beforeEach(() => {
      nock.disableNetConnect();
    });

    afterEach(() => {
      nock.enableNetConnect();
    });

    it('returns APY history without query params by default', async () => {
      const { service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get('/v1/vaults/apy-history')
        .query({})
        .reply(200, MOCK_APY_HISTORY_RESPONSE);

      const result = await service.fetchApyHistory();

      expect(result).toStrictEqual(MOCK_APY_HISTORY_RESPONSE);
      service.destroy();
    });

    it('sends chain_id when provided', async () => {
      const { service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get('/v1/vaults/apy-history')
        .query({ chain_id: '143' })
        .reply(200, MOCK_APY_HISTORY_RESPONSE);

      const result = await service.fetchApyHistory({ chainId: 143 });

      expect(result).toStrictEqual(MOCK_APY_HISTORY_RESPONSE);
      service.destroy();
    });

    it('returns an empty vault list unchanged', async () => {
      const { service } = createService(Env.DEV);
      const response = { chain_id: 143, vaults: [] };
      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get('/v1/vaults/apy-history')
        .reply(200, response);

      expect(await service.fetchApyHistory()).toStrictEqual(response);
      service.destroy();
    });

    it('lowercases and sends vault_address when provided', async () => {
      const { service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get('/v1/vaults/apy-history')
        .query({ vault_address: mixedCaseVaultAddress.toLowerCase() })
        .reply(200, MOCK_APY_HISTORY_RESPONSE);

      const result = await service.fetchApyHistory({
        vaultAddress: mixedCaseVaultAddress,
      });

      expect(result).toStrictEqual(MOCK_APY_HISTORY_RESPONSE);
      service.destroy();
    });

    it('sends both optional query params when provided', async () => {
      const { service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get('/v1/vaults/apy-history')
        .query({
          chain_id: '143',
          vault_address: mixedCaseVaultAddress.toLowerCase(),
        })
        .reply(200, MOCK_APY_HISTORY_RESPONSE);

      const result = await service.fetchApyHistory({
        chainId: 143,
        vaultAddress: mixedCaseVaultAddress,
      });

      expect(result).toStrictEqual(MOCK_APY_HISTORY_RESPONSE);
      service.destroy();
    });

    it('attaches the profile bearer token', async () => {
      const getBearerToken = vi.fn().mockResolvedValue('jwt-token');
      const { service } = createService(Env.DEV, { getBearerToken });
      const scope = nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV], {
        reqheaders: { authorization: 'Bearer jwt-token' },
      })
        .get('/v1/vaults/apy-history')
        .query({})
        .reply(200, MOCK_APY_HISTORY_RESPONSE);

      const result = await service.fetchApyHistory();

      expect(result).toStrictEqual(MOCK_APY_HISTORY_RESPONSE);
      expect(getBearerToken).toHaveBeenCalledTimes(1);
      scope.done();
      service.destroy();
    });

    it('caches requests within the stale time, keyed by filters', async () => {
      const { service } = createService(Env.DEV);
      const otherChainResponse = {
        ...MOCK_APY_HISTORY_RESPONSE,
        chain_id: 1,
      };

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get('/v1/vaults/apy-history')
        .query({})
        .once()
        .reply(200, MOCK_APY_HISTORY_RESPONSE);
      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get('/v1/vaults/apy-history')
        .query({ chain_id: '1' })
        .once()
        .reply(200, otherChainResponse);

      const [first, second] = await Promise.all([
        service.fetchApyHistory(),
        service.fetchApyHistory(),
      ]);
      const cached = await service.fetchApyHistory();
      const otherChain = await service.fetchApyHistory({ chainId: 1 });
      const cachedOtherChain = await service.fetchApyHistory({ chainId: 1 });

      expect(first).toStrictEqual(MOCK_APY_HISTORY_RESPONSE);
      expect(second).toStrictEqual(MOCK_APY_HISTORY_RESPONSE);
      expect(cached).toStrictEqual(MOCK_APY_HISTORY_RESPONSE);
      expect(otherChain).toStrictEqual(otherChainResponse);
      expect(cachedOtherChain).toStrictEqual(otherChainResponse);
      expect(nock.isDone()).toBe(true);
      service.destroy();
    });

    it('separates vault cache entries and address casing', async () => {
      const { service } = createService(Env.DEV);
      const normalizedAddress = mixedCaseVaultAddress.toLowerCase();
      const otherResponse = {
        chain_id: 143,
        vaults: [{ ...vault, vault_address: normalizedAddress }],
      };

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get('/v1/vaults/apy-history')
        .query({ vault_address: MOCK_VAULT_ADDRESS })
        .reply(200, MOCK_APY_HISTORY_RESPONSE);
      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get('/v1/vaults/apy-history')
        .query({ vault_address: normalizedAddress })
        .twice()
        .reply(200, otherResponse);

      expect(
        await service.fetchApyHistory({ vaultAddress: MOCK_VAULT_ADDRESS }),
      ).toStrictEqual(MOCK_APY_HISTORY_RESPONSE);
      expect(
        await service.fetchApyHistory({ vaultAddress: mixedCaseVaultAddress }),
      ).toStrictEqual(otherResponse);
      expect(
        await service.fetchApyHistory({ vaultAddress: normalizedAddress }),
      ).toStrictEqual(otherResponse);
      expect(nock.isDone()).toBe(true);
      service.destroy();
    });

    it.each([
      { status: 400, chainId: 143.5 },
      { status: 404, chainId: 1 },
    ])(
      'throws MoneyAccountApiHttpError after retrying status $status',
      async ({ status, chainId }) => {
        const getBearerToken = vi.fn().mockResolvedValue('jwt-token');
        const { service } = createService(Env.DEV, { getBearerToken });
        const scope = nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
          .get('/v1/vaults/apy-history')
          .query({
            chain_id: String(chainId),
            vault_address: MOCK_VAULT_ADDRESS,
          })
          .times(DEFAULT_MAX_RETRIES + 1)
          .reply(status, { message: 'request rejected' });

        const request = service.fetchApyHistory({
          chainId,
          vaultAddress: MOCK_VAULT_ADDRESS,
        });

        await expect(request).rejects.toBeInstanceOf(MoneyAccountApiHttpError);
        await expect(request).rejects.toMatchObject({
          httpStatus: status,
          responseBody: '{"message":"request rejected"}',
        });
        expect(getBearerToken).toHaveBeenCalledTimes(DEFAULT_MAX_RETRIES + 1);
        scope.done();
        service.destroy();
      },
    );

    it('retries a transient 503 response', async () => {
      const { service } = createService(Env.DEV);
      const scope = nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get('/v1/vaults/apy-history')
        .reply(503)
        .get('/v1/vaults/apy-history')
        .reply(200, MOCK_APY_HISTORY_RESPONSE);

      expect(await service.fetchApyHistory()).toStrictEqual(
        MOCK_APY_HISTORY_RESPONSE,
      );
      scope.done();
      service.destroy();
    });

    it.each([
      {
        ...vault,
        daily_apy: [{ ...vault.daily_apy[1], apy: null }],
      },
      {
        ...vault,
        daily_apy: [{ ...vault.daily_apy[0], apy: '0' }],
      },
      {
        ...vault,
        periods: {
          ...vault.periods,
          '7d': { ...vault.periods['7d'], average_apy: null },
        },
      },
      {
        ...vault,
        periods: {
          ...vault.periods,
          '90d': { ...vault.periods['90d'], direction: 'unchanged' },
        },
      },
    ])(
      'rejects inconsistent APY status and value fields (%#)',
      async (body) => {
        const { service } = createService(Env.DEV);
        const scope = nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
          .get('/v1/vaults/apy-history')
          .reply(200, { chain_id: 143, vaults: [body] });

        await expect(service.fetchApyHistory()).rejects.toThrow(
          MoneyAccountApiResponseValidationError,
        );
        scope.done();
        service.destroy();
      },
    );

    it('throws MoneyAccountApiResponseValidationError on a malformed response', async () => {
      const { service } = createService(Env.DEV);
      const scope = nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get('/v1/vaults/apy-history')
        .query({})
        .once()
        .reply(200, { not: 'valid' });

      await expect(service.fetchApyHistory()).rejects.toThrow(
        MoneyAccountApiResponseValidationError,
      );
      scope.done();
      service.destroy();
    });

    it('is callable via messenger action', async () => {
      const { rootMessenger, service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get('/v1/vaults/apy-history')
        .query({ chain_id: '143' })
        .reply(200, MOCK_APY_HISTORY_RESPONSE);

      const result = await rootMessenger.call(
        'MoneyAccountApiDataService:fetchApyHistory',
        { chainId: 143 },
      );

      expect(result).toStrictEqual(MOCK_APY_HISTORY_RESPONSE);
      service.destroy();
    });
  });

  describe('fetchVaultShareValuations', () => {
    it('returns valuations, lowercases the address, and omits chain_id', async () => {
      const { service } = createService(Env.DEV);
      const mixedCaseAddress = '0xAbCd111111111111111111111111111111111111';

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(
          `/v1/positions/${mixedCaseAddress.toLowerCase()}/vault-share-valuations`,
        )
        .query({ tx_hashes: MOCK_TX_HASH })
        .reply(200, MOCK_VAULT_SHARE_VALUATIONS_RESPONSE);

      const result = await service.fetchVaultShareValuations(mixedCaseAddress, {
        txHashes: [MOCK_TX_HASH],
      });

      expect(result).toStrictEqual(MOCK_VAULT_SHARE_VALUATIONS_RESPONSE);
      service.destroy();
    });

    it('sends chain_id when provided', async () => {
      const { service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}/vault-share-valuations`)
        .query({ tx_hashes: MOCK_TX_HASH, chain_id: '143' })
        .reply(200, MOCK_VAULT_SHARE_VALUATIONS_RESPONSE);

      const result = await service.fetchVaultShareValuations(MOCK_ADDRESS, {
        txHashes: [MOCK_TX_HASH],
        chainId: 143,
      });

      expect(result).toStrictEqual(MOCK_VAULT_SHARE_VALUATIONS_RESPONSE);
      service.destroy();
    });

    it('lowercases and de-duplicates tx hashes in first-seen order', async () => {
      const { service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}/vault-share-valuations`)
        .query({ tx_hashes: `${MOCK_TX_HASH},${MOCK_OTHER_TX_HASH}` })
        .reply(200, MOCK_VAULT_SHARE_VALUATIONS_RESPONSE);

      await service.fetchVaultShareValuations(MOCK_ADDRESS, {
        txHashes: [
          MOCK_TX_HASH,
          MOCK_OTHER_TX_HASH.toUpperCase(),
          MOCK_TX_HASH.toUpperCase(),
        ],
      });

      expect(nock.isDone()).toBe(true);
      service.destroy();
    });

    it('rejects an empty batch before making a request', async () => {
      const { service } = createService(Env.DEV);

      await expect(
        service.fetchVaultShareValuations(MOCK_ADDRESS, { txHashes: [] }),
      ).rejects.toThrow('At least one transaction hash is required');
      service.destroy();
    });

    it('rejects more than 50 distinct tx hashes before making a request', async () => {
      const { service } = createService(Env.DEV);
      const txHashes = Array.from(
        { length: 51 },
        (_, index) => `0x${index.toString(16).padStart(64, '0')}`,
      );

      await expect(
        service.fetchVaultShareValuations(MOCK_ADDRESS, { txHashes }),
      ).rejects.toThrow('At most 50 distinct transaction hashes are supported');
      service.destroy();
    });

    it('caches a fully found batch for 24 hours', async () => {
      const { service } = createService(Env.DEV);
      const now = Date.parse('2026-11-11T12:00:00Z');
      const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(now);
      const scope = nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}/vault-share-valuations`)
        .query({ tx_hashes: MOCK_TX_HASH })
        .twice()
        .reply(200, MOCK_VAULT_SHARE_VALUATIONS_RESPONSE);
      const options = { txHashes: [MOCK_TX_HASH] };

      await service.fetchVaultShareValuations(MOCK_ADDRESS, options);
      nowSpy.mockReturnValue(now + 23 * 60 * 60 * 1000);
      await service.fetchVaultShareValuations(MOCK_ADDRESS, options);
      expect(scope.isDone()).toBe(false);

      nowSpy.mockReturnValue(now + 24 * 60 * 60 * 1000 + 1);
      await service.fetchVaultShareValuations(MOCK_ADDRESS, options);
      expect(scope.isDone()).toBe(true);
      service.destroy();
    });

    it('keeps a complete batch cached past the default gc time', async () => {
      vi.useFakeTimers({ toNotFake: ['nextTick', 'setImmediate'] });

      try {
        const { service } = createService(Env.DEV, {
          queryClientConfig: {
            defaultOptions: { queries: { gcTime: 300_000 } },
          },
        });
        const scope = nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
          .get(`/v1/positions/${MOCK_ADDRESS}/vault-share-valuations`)
          .query({ tx_hashes: MOCK_TX_HASH })
          .twice()
          .reply(200, MOCK_VAULT_SHARE_VALUATIONS_RESPONSE);
        const options = { txHashes: [MOCK_TX_HASH] };

        await service.fetchVaultShareValuations(MOCK_ADDRESS, options);
        await vi.advanceTimersByTimeAsync(6 * 60 * 1000);
        const cached = await service.fetchVaultShareValuations(
          MOCK_ADDRESS,
          options,
        );

        expect(cached).toStrictEqual(MOCK_VAULT_SHARE_VALUATIONS_RESPONSE);
        expect(scope.isDone()).toBe(false);
        service.destroy();
      } finally {
        vi.useRealTimers();
      }
    });

    it('refetches a partial batch after 30 seconds', async () => {
      const { service } = createService(Env.DEV);
      const now = Date.parse('2026-11-11T12:00:00Z');
      const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(now);
      const partialResponse = {
        ...MOCK_VAULT_SHARE_VALUATIONS_RESPONSE,
        results: [
          MOCK_VAULT_SHARE_VALUATIONS_RESPONSE.results[0],
          { tx_hash: MOCK_OTHER_TX_HASH, found: false, valuations: [] },
        ],
      };
      const scope = nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}/vault-share-valuations`)
        .query({ tx_hashes: `${MOCK_TX_HASH},${MOCK_OTHER_TX_HASH}` })
        .twice()
        .reply(200, partialResponse);
      const options = { txHashes: [MOCK_TX_HASH, MOCK_OTHER_TX_HASH] };

      await service.fetchVaultShareValuations(MOCK_ADDRESS, options);
      nowSpy.mockReturnValue(now + 29_000);
      await service.fetchVaultShareValuations(MOCK_ADDRESS, options);
      expect(scope.isDone()).toBe(false);

      nowSpy.mockReturnValue(now + 31_000);
      await service.fetchVaultShareValuations(MOCK_ADDRESS, options);
      expect(scope.isDone()).toBe(true);
      service.destroy();
    });

    it('throws HttpError on a 404 response', async () => {
      const { service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}/vault-share-valuations`)
        .query({ tx_hashes: MOCK_TX_HASH })
        .times(DEFAULT_MAX_RETRIES + 1)
        .reply(404);

      await expect(
        service.fetchVaultShareValuations(MOCK_ADDRESS, {
          txHashes: [MOCK_TX_HASH],
        }),
      ).rejects.toThrow(HttpError);
      service.destroy();
    });

    it('throws MoneyAccountApiResponseValidationError on a malformed response', async () => {
      const { service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}/vault-share-valuations`)
        .query({ tx_hashes: MOCK_TX_HASH })
        .once()
        .reply(200, { not: 'valid' });

      await expect(
        service.fetchVaultShareValuations(MOCK_ADDRESS, {
          txHashes: [MOCK_TX_HASH],
        }),
      ).rejects.toThrow(MoneyAccountApiResponseValidationError);
      service.destroy();
    });

    it('accepts null unused fields and new type and source values', async () => {
      const { service } = createService(Env.DEV);
      const responseWithNulls = {
        ...MOCK_VAULT_SHARE_VALUATIONS_RESPONSE,
        results: [
          {
            ...MOCK_VAULT_SHARE_VALUATIONS_RESPONSE.results[0],
            valuations: [
              {
                ...MOCK_VAULT_SHARE_VALUATIONS_RESPONSE.results[0]
                  .valuations[0],
                asset_symbol: null,
                type: 'future_type',
                log_index: null,
                block_number: null,
                timestamp: null,
                shares_wei: null,
                rate: null,
                source: 'future_source',
              },
            ],
          },
        ],
      };

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}/vault-share-valuations`)
        .query({ tx_hashes: MOCK_TX_HASH })
        .reply(200, responseWithNulls);

      const result = await service.fetchVaultShareValuations(MOCK_ADDRESS, {
        txHashes: [MOCK_TX_HASH],
      });
      expect(result).toStrictEqual(responseWithNulls);
      service.destroy();
    });

    it('rejects a null required valuation field', async () => {
      const { service } = createService(Env.DEV);
      const responseWithNullRequiredField = {
        ...MOCK_VAULT_SHARE_VALUATIONS_RESPONSE,
        results: [
          {
            ...MOCK_VAULT_SHARE_VALUATIONS_RESPONSE.results[0],
            valuations: [
              {
                ...MOCK_VAULT_SHARE_VALUATIONS_RESPONSE.results[0]
                  .valuations[0],
                assets_wei: null,
              },
            ],
          },
        ],
      };

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}/vault-share-valuations`)
        .query({ tx_hashes: MOCK_TX_HASH })
        .once()
        .reply(200, responseWithNullRequiredField);

      await expect(
        service.fetchVaultShareValuations(MOCK_ADDRESS, {
          txHashes: [MOCK_TX_HASH],
        }),
      ).rejects.toThrow(MoneyAccountApiResponseValidationError);
      service.destroy();
    });

    it('is callable via messenger action', async () => {
      const { rootMessenger, service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}/vault-share-valuations`)
        .query({ tx_hashes: MOCK_TX_HASH, chain_id: '143' })
        .reply(200, MOCK_VAULT_SHARE_VALUATIONS_RESPONSE);

      const result = await rootMessenger.call(
        'MoneyAccountApiDataService:fetchVaultShareValuations',
        MOCK_ADDRESS,
        { txHashes: [MOCK_TX_HASH], chainId: 143 },
      );
      expect(result).toStrictEqual(MOCK_VAULT_SHARE_VALUATIONS_RESPONSE);
      service.destroy();
    });
  });

  describe('tracing', () => {
    let mockTrace: Mock<MoneyAccountApiDataServiceTraceCallback>;

    beforeEach(() => {
      mockTrace = vi.fn().mockResolvedValue(undefined);
    });

    it('emits a trace for fetchPositions on cache miss', async () => {
      const { service } = createService(Env.DEV, { trace: mockTrace });

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}`)
        .reply(200, MOCK_POSITION_RESPONSE);

      await service.fetchPositions(MOCK_ADDRESS);

      expect(mockTrace).toHaveBeenCalledTimes(1);
      const [request] = mockTrace.mock.calls[0] as [
        MoneyAccountApiDataServiceTraceRequest,
        unknown,
      ];
      expect(request.name).toBe(TRACES.POSITIONS_API);
      expect(request.data).toStrictEqual(
        expect.objectContaining({
          operation: 'fetchPositions',
          success: true,
        }),
      );
      expect(request.startTime).toStrictEqual(expect.any(Number));
      service.destroy();
    });

    it('emits a trace for fetchInterest on cache miss', async () => {
      const { service } = createService(Env.DEV, { trace: mockTrace });

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}/interest`)
        .query({ vault_address: MOCK_VAULT_ADDRESS, window: '7d' })
        .reply(200, MOCK_INTEREST_RESPONSE);

      await service.fetchInterest(MOCK_ADDRESS, {
        vaultAddress: MOCK_VAULT_ADDRESS,
        window: '7d',
      });

      expect(mockTrace).toHaveBeenCalledTimes(1);
      const [request] = mockTrace.mock.calls[0] as [
        MoneyAccountApiDataServiceTraceRequest,
        unknown,
      ];
      expect(request.name).toBe(TRACES.INTEREST_API);
      expect(request.data).toStrictEqual(
        expect.objectContaining({
          operation: 'fetchInterest',
          success: true,
        }),
      );
      service.destroy();
    });

    it('emits a trace for fetchInterestHistory on cache miss', async () => {
      const { service } = createService(Env.DEV, { trace: mockTrace });

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}/interest-history`)
        .query({ chain_id: '143' })
        .reply(200, MOCK_INTEREST_HISTORY_RESPONSE);

      await service.fetchInterestHistory(MOCK_ADDRESS, { chainId: 143 });

      expect(mockTrace).toHaveBeenCalledTimes(1);
      const [request] = mockTrace.mock.calls[0] as [
        MoneyAccountApiDataServiceTraceRequest,
        unknown,
      ];
      expect(request.name).toBe(TRACES.INTEREST_HISTORY_API);
      expect(request.data).toStrictEqual(
        expect.objectContaining({
          operation: 'fetchInterestHistory',
          success: true,
        }),
      );
      service.destroy();
    });

    it('emits a trace for fetchHistory on cache miss', async () => {
      const { service } = createService(Env.DEV, { trace: mockTrace });

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}/history`)
        .reply(200, MOCK_HISTORY_RESPONSE);

      await service.fetchHistory(MOCK_ADDRESS);

      expect(mockTrace).toHaveBeenCalledTimes(1);
      const [request] = mockTrace.mock.calls[0] as [
        MoneyAccountApiDataServiceTraceRequest,
        unknown,
      ];
      expect(request.name).toBe(TRACES.HISTORY_API);
      expect(request.data).toStrictEqual(
        expect.objectContaining({
          operation: 'fetchHistory',
          success: true,
        }),
      );
      service.destroy();
    });

    it('emits a trace for fetchRateHistory on cache miss', async () => {
      const { service } = createService(Env.DEV, { trace: mockTrace });

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/vaults/${MOCK_VAULT_ADDRESS}/rate-history`)
        .reply(200, MOCK_RATE_HISTORY_RESPONSE);

      await service.fetchRateHistory(MOCK_VAULT_ADDRESS);

      expect(mockTrace).toHaveBeenCalledTimes(1);
      const [request] = mockTrace.mock.calls[0] as [
        MoneyAccountApiDataServiceTraceRequest,
        unknown,
      ];
      expect(request.name).toBe(TRACES.RATE_HISTORY_API);
      expect(request.data).toStrictEqual(
        expect.objectContaining({
          operation: 'fetchRateHistory',
          success: true,
        }),
      );
      service.destroy();
    });

    it('emits a trace for fetchVaultRate on cache miss', async () => {
      const { service } = createService(Env.DEV, { trace: mockTrace });

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/vaults/${MOCK_VAULT_ADDRESS}/rate`)
        .reply(200, MOCK_VAULT_RATE_RESPONSE);

      await service.fetchVaultRate(MOCK_VAULT_ADDRESS);

      expect(mockTrace).toHaveBeenCalledTimes(1);
      const [request] = mockTrace.mock.calls[0] as [
        MoneyAccountApiDataServiceTraceRequest,
        unknown,
      ];
      expect(request.name).toBe(TRACES.VAULT_RATE_API);
      expect(request.name).toBe('Money Account API Fetch Vault Rate');
      expect(request.data).toStrictEqual(
        expect.objectContaining({
          operation: 'fetchVaultRate',
          success: true,
        }),
      );
      service.destroy();
    });

    it('emits a trace for fetchVaults on cache miss', async () => {
      const traceRequests: MoneyAccountApiDataServiceTraceRequest[] = [];
      const trace: MoneyAccountApiDataServiceTraceCallback = async <Result>(
        request: MoneyAccountApiDataServiceTraceRequest,
        fn?: (context?: TraceContext) => Result,
      ): Promise<Result> => {
        traceRequests.push(request);
        return await Promise.resolve(fn?.() as Result);
      };
      const { service } = createService(Env.DEV, { trace });

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get('/v1/vaults')
        .reply(200, MOCK_VAULTS_RESPONSE);

      await service.fetchVaults();

      expect(traceRequests).toHaveLength(1);
      const [request] = traceRequests;
      expect(request.name).toBe(TRACES.VAULTS_API);
      expect(request.data).toStrictEqual(
        expect.objectContaining({
          operation: 'fetchVaults',
          success: true,
        }),
      );
      service.destroy();
    });

    it('emits a trace for fetchVaultShareValuations on cache miss', async () => {
      const traceRequests: MoneyAccountApiDataServiceTraceRequest[] = [];
      const trace: MoneyAccountApiDataServiceTraceCallback = async <Result>(
        request: MoneyAccountApiDataServiceTraceRequest,
        fn?: (context?: TraceContext) => Result,
      ): Promise<Result> => {
        traceRequests.push(request);
        return await Promise.resolve(fn?.() as Result);
      };
      const { service } = createService(Env.DEV, { trace });

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}/vault-share-valuations`)
        .query({ tx_hashes: MOCK_TX_HASH })
        .reply(200, MOCK_VAULT_SHARE_VALUATIONS_RESPONSE);

      await service.fetchVaultShareValuations(MOCK_ADDRESS, {
        txHashes: [MOCK_TX_HASH],
      });

      expect(traceRequests).toHaveLength(1);
      const [request] = traceRequests;
      expect(request?.name).toBe(TRACES.VAULT_SHARE_VALUATIONS_API);
      expect(request?.data).toStrictEqual(
        expect.objectContaining({
          operation: 'fetchVaultShareValuations',
          success: true,
        }),
      );
      service.destroy();
    });

    it('does not emit a trace on cache hit', async () => {
      const { service } = createService(Env.DEV, { trace: mockTrace });

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}`)
        .once()
        .reply(200, MOCK_POSITION_RESPONSE);

      await service.fetchPositions(MOCK_ADDRESS);
      mockTrace.mockClear();

      await service.fetchPositions(MOCK_ADDRESS);
      expect(mockTrace).not.toHaveBeenCalled();
      service.destroy();
    });

    it('records success: false and errorName on failed request', async () => {
      const { service } = createService(Env.DEV, { trace: mockTrace });

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}`)
        .times(DEFAULT_MAX_RETRIES + 1)
        .reply(500);

      await expect(service.fetchPositions(MOCK_ADDRESS)).rejects.toThrow(
        HttpError,
      );

      expect(mockTrace).toHaveBeenCalled();
      const lastCall = mockTrace.mock.calls[
        mockTrace.mock.calls.length - 1
      ] as [MoneyAccountApiDataServiceTraceRequest, unknown];
      expect(lastCall[0].data).toStrictEqual(
        expect.objectContaining({
          success: false,
          errorName: expect.any(String),
        }),
      );
      service.destroy();
    });

    it('traces non-Error rejections with the thrown value type', async () => {
      const { service } = createService(Env.DEV, { trace: mockTrace });
      vi.spyOn(globalThis, 'fetch').mockRejectedValue('network down');

      await expect(service.fetchPositions(MOCK_ADDRESS)).rejects.toBe(
        'network down',
      );

      expect(mockTrace).toHaveBeenCalled();
      const lastCall = mockTrace.mock.calls[
        mockTrace.mock.calls.length - 1
      ] as [MoneyAccountApiDataServiceTraceRequest, unknown];
      expect(lastCall[0].data).toStrictEqual(
        expect.objectContaining({
          success: false,
          errorName: 'string',
        }),
      );
      vi.restoreAllMocks();
      service.destroy();
    });

    it('does not break the request when trace callback throws synchronously', async () => {
      const throwingTrace = vi.fn().mockImplementation(() => {
        throw new Error('trace sync failure');
      }) as unknown as MoneyAccountApiDataServiceTraceCallback;

      const { service } = createService(Env.DEV, { trace: throwingTrace });

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}`)
        .reply(200, MOCK_POSITION_RESPONSE);

      const result = await service.fetchPositions(MOCK_ADDRESS);
      expect(result).toStrictEqual(MOCK_POSITION_RESPONSE);
      service.destroy();
    });

    it('does not break the request when trace callback rejects', async () => {
      const rejectingTrace = vi
        .fn()
        .mockRejectedValue(
          new Error('trace async failure'),
        ) as unknown as MoneyAccountApiDataServiceTraceCallback;

      const { service } = createService(Env.DEV, { trace: rejectingTrace });

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}`)
        .reply(200, MOCK_POSITION_RESPONSE);

      const result = await service.fetchPositions(MOCK_ADDRESS);
      expect(result).toStrictEqual(MOCK_POSITION_RESPONSE);
      service.destroy();
    });
  });

  describe('additive API fields', () => {
    it('accepts unknown fields on positions responses without stripping them', async () => {
      const { service } = createService(Env.DEV);
      const responseWithExtras = {
        ...MOCK_POSITION_RESPONSE,
        future_top_level: 'ok',
        balance: {
          ...MOCK_POSITION_RESPONSE.balance,
          future_balance_field: 1,
          by_asset: [
            {
              ...MOCK_POSITION_RESPONSE.balance.by_asset[0],
              future_asset_field: true,
            },
          ],
        },
        positions: [
          {
            ...MOCK_POSITION_RESPONSE.positions[0],
            future_position_field: 'premium',
          },
        ],
      };

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}`)
        .reply(200, responseWithExtras);

      const result = await service.fetchPositions(MOCK_ADDRESS);
      expect(result).toStrictEqual(responseWithExtras);
      service.destroy();
    });

    it('accepts unknown fields on interest responses without stripping them', async () => {
      const { service } = createService(Env.DEV);
      const responseWithExtras = {
        ...MOCK_INTEREST_RESPONSE,
        future_interest_field: 'ok',
      };

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}/interest`)
        .query({
          vault_address: MOCK_VAULT_ADDRESS,
          window: '7d',
        })
        .reply(200, responseWithExtras);

      const result = await service.fetchInterest(MOCK_ADDRESS, {
        vaultAddress: MOCK_VAULT_ADDRESS,
        window: '7d',
      });
      expect(result).toStrictEqual(responseWithExtras);
      service.destroy();
    });

    it('accepts unknown fields on interest-history responses without stripping them', async () => {
      const { service } = createService(Env.DEV);
      const baseRange = MOCK_INTEREST_HISTORY_RESPONSE.ranges[0];
      const baseBucket = baseRange.buckets[0];
      const basePerVault = baseBucket.by_vault[0];
      const responseWithExtras = {
        ...MOCK_INTEREST_HISTORY_RESPONSE,
        future_top_level_field: 'ok',
        ranges: [
          {
            ...baseRange,
            future_range_field: 'ok',
            buckets: [
              {
                ...baseBucket,
                future_bucket_field: 42,
                by_vault: [
                  {
                    ...basePerVault,
                    future_by_vault_field: true,
                  },
                ],
              },
            ],
          },
        ],
      };

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}/interest-history`)
        .query({ chain_id: '143' })
        .reply(200, responseWithExtras);

      const result = await service.fetchInterestHistory(MOCK_ADDRESS, {
        chainId: 143,
      });
      expect(result).toStrictEqual(responseWithExtras);
      service.destroy();
    });

    it('accepts unknown fields on history responses without stripping them', async () => {
      const { service } = createService(Env.DEV);
      const responseWithExtras = {
        ...MOCK_HISTORY_RESPONSE,
        future_history_field: 'ok',
        cash_flows: [
          {
            ...MOCK_HISTORY_RESPONSE.cash_flows[0],
            future_cash_flow_field: 42,
          },
        ],
      };

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}/history`)
        .reply(200, responseWithExtras);

      const result = await service.fetchHistory(MOCK_ADDRESS);
      expect(result).toStrictEqual(responseWithExtras);
      service.destroy();
    });

    it('accepts unknown fields on rate-history responses without stripping them', async () => {
      const { service } = createService(Env.DEV);
      const responseWithExtras = {
        ...MOCK_RATE_HISTORY_RESPONSE,
        future_rate_history_field: 'ok',
        rates: [
          {
            ...MOCK_RATE_HISTORY_RESPONSE.rates[0],
            future_rate_entry_field: true,
          },
          MOCK_RATE_HISTORY_RESPONSE.rates[1],
        ],
      };

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/vaults/${MOCK_VAULT_ADDRESS}/rate-history`)
        .reply(200, responseWithExtras);

      const result = await service.fetchRateHistory(MOCK_VAULT_ADDRESS);
      expect(result).toStrictEqual(responseWithExtras);
      service.destroy();
    });

    it('accepts unknown fields on vault-rate responses without stripping them', async () => {
      const { service } = createService(Env.DEV);
      const responseWithExtras = {
        ...MOCK_VAULT_RATE_RESPONSE,
        future_vault_rate_field: 'ok',
      };

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/vaults/${MOCK_VAULT_ADDRESS}/rate`)
        .reply(200, responseWithExtras);

      const result = await service.fetchVaultRate(MOCK_VAULT_ADDRESS);
      expect(result).toStrictEqual(responseWithExtras);
      service.destroy();
    });

    it('accepts unknown fields on vaults responses without stripping them', async () => {
      const { service } = createService(Env.DEV);
      const responseWithExtras = {
        ...MOCK_VAULTS_RESPONSE,
        future_vaults_field: 'ok',
        vaults: MOCK_VAULTS_RESPONSE.vaults.map((vault) => ({
          ...vault,
          future_vault_field: true,
        })),
      };

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get('/v1/vaults')
        .reply(200, responseWithExtras);

      const result = await service.fetchVaults();
      expect(result).toStrictEqual(responseWithExtras);
      service.destroy();
    });

    it('accepts unknown fields on vault share valuations responses without stripping them', async () => {
      const { service } = createService(Env.DEV);
      const responseWithExtras = {
        ...MOCK_VAULT_SHARE_VALUATIONS_RESPONSE,
        future_valuations_field: 'ok',
        results: [
          {
            ...MOCK_VAULT_SHARE_VALUATIONS_RESPONSE.results[0],
            future_result_field: 42,
            valuations: [
              {
                ...MOCK_VAULT_SHARE_VALUATIONS_RESPONSE.results[0]
                  .valuations[0],
                future_valuation_field: true,
              },
            ],
          },
        ],
      };

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}/vault-share-valuations`)
        .query({ tx_hashes: MOCK_TX_HASH })
        .reply(200, responseWithExtras);

      const result = await service.fetchVaultShareValuations(MOCK_ADDRESS, {
        txHashes: [MOCK_TX_HASH],
      });
      expect(result).toStrictEqual(responseWithExtras);
      service.destroy();
    });
  });

  describe('invalidateQueries', () => {
    it('invalidates cached queries', async () => {
      const { service } = createService(Env.DEV);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get(`/v1/positions/${MOCK_ADDRESS}`)
        .twice()
        .reply(200, MOCK_POSITION_RESPONSE);

      await service.fetchPositions(MOCK_ADDRESS);
      await service.invalidateQueries();
      const result = await service.fetchPositions(MOCK_ADDRESS);
      expect(result).toStrictEqual(MOCK_POSITION_RESPONSE);
      service.destroy();
    });

    it('is callable via messenger action', async () => {
      const { rootMessenger, service } = createService(Env.DEV);

      const result = await rootMessenger.call(
        'MoneyAccountApiDataService:invalidateQueries',
      );
      expect(result).toBeUndefined();
      service.destroy();
    });
  });

  describe('fetchVbaTransfers', () => {
    beforeEach(() => {
      vi.spyOn(Date, 'now').mockReturnValue(MOCK_SIWE_ISSUED_AT);
    });

    function mockSiweAuthentication(
      address: string,
      token: string,
      signPersonalMessage: ReturnType<typeof vi.fn>,
      issuedAt: number = Date.now(),
    ): string {
      const challenge = createMockSiweChallenge({ address, issuedAt });
      const { message } = challenge;
      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .post('/v1/vba/auth/challenge', { address })
        .reply(200, challenge);
      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .post('/v1/vba/auth/verify', {
          message,
          signature: '0xsignature',
        })
        .reply(200, { ...MOCK_SIWE_SESSION, access_token: token });
      signPersonalMessage.mockResolvedValue('0xsignature');
      return message;
    }

    // Registers a challenge that fails the client-side SIWE validation.
    function mockInvalidSiweChallenge(
      overrides: Parameters<typeof createMockSiweMessage>[0],
    ): ReturnType<typeof nock> {
      return nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .post('/v1/vba/auth/challenge', { address: MOCK_ADDRESS })
        .reply(200, createMockSiweChallenge(overrides));
    }

    it('authenticates with the exact SIWE challenge and returns current transfers', async () => {
      const signPersonalMessage = vi.fn();
      const { service } = createService(Env.DEV, { signPersonalMessage });
      const message = mockSiweAuthentication(
        MOCK_ADDRESS,
        'token-1',
        signPersonalMessage,
      );
      const transfersScope = nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV], {
        reqheaders: { authorization: 'Bearer token-1' },
      })
        .get('/v1/vba/transfers')
        .reply(200, MOCK_VBA_TRANSFERS_RESPONSE);

      expect(
        await service.fetchVbaTransfers({ address: MOCK_ADDRESS }),
      ).toStrictEqual(MOCK_VBA_TRANSFERS_RESPONSE);
      expect(signPersonalMessage).toHaveBeenCalledWith({
        data: message,
        from: MOCK_ADDRESS,
      });
      transfersScope.done();
      service.destroy();
    });

    const templateMismatchCases: [
      string,
      Parameters<typeof createMockSiweMessage>[0],
    ][] = [
      ['a wrong address', { address: MOCK_SIWE_OTHER_ADDRESS }],
      ['a wrong domain', { domain: 'evil.example' }],
      ['a wrong URI', { uri: 'https://evil.example' }],
      ['a wrong statement', { statement: 'Sign in to move your money.' }],
      ['a wrong chain ID', { chainId: '1' }],
      ['a wrong version', { version: '2' }],
    ];

    it.each(templateMismatchCases)(
      'rejects a challenge with %s before signing',
      async (_label, overrides) => {
        const signPersonalMessage = vi.fn();
        const { service } = createService(Env.DEV, { signPersonalMessage });
        const challengeScope = mockInvalidSiweChallenge(overrides);

        await expect(
          service.fetchVbaTransfers({ address: MOCK_ADDRESS }),
        ).rejects.toBeInstanceOf(MoneyAccountApiResponseValidationError);
        expect(signPersonalMessage).not.toHaveBeenCalled();
        challengeScope.done();
        expect(nock.pendingMocks()).toHaveLength(0);
        service.destroy();
      },
    );

    const malformedFieldCases: [
      string,
      Parameters<typeof createMockSiweMessage>[0],
    ][] = [
      ['an extra field', { extraLines: ['Resources: https://evil.example'] }],
      [
        'a shifted expiration time',
        {
          expirationTime:
            MOCK_SIWE_ISSUED_AT + MOCK_SIWE_CHALLENGE_TTL_MS + 1000,
        },
      ],
    ];

    it.each(malformedFieldCases)(
      'rejects a challenge with %s before signing',
      async (_label, overrides) => {
        const signPersonalMessage = vi.fn();
        const { service } = createService(Env.DEV, { signPersonalMessage });
        const challengeScope = mockInvalidSiweChallenge(overrides);

        await expect(
          service.fetchVbaTransfers({ address: MOCK_ADDRESS }),
        ).rejects.toBeInstanceOf(MoneyAccountApiResponseValidationError);
        expect(signPersonalMessage).not.toHaveBeenCalled();
        challengeScope.done();
        service.destroy();
      },
    );

    it('rejects a challenge whose message nonce differs from the challenge nonce', async () => {
      const signPersonalMessage = vi.fn();
      const { service } = createService(Env.DEV, { signPersonalMessage });
      const challengeScope = nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .post('/v1/vba/auth/challenge', { address: MOCK_ADDRESS })
        .reply(200, {
          nonce: 'b'.repeat(64),
          message: createMockSiweMessage(),
        });

      await expect(
        service.fetchVbaTransfers({ address: MOCK_ADDRESS }),
      ).rejects.toBeInstanceOf(MoneyAccountApiResponseValidationError);
      expect(signPersonalMessage).not.toHaveBeenCalled();
      challengeScope.done();
      service.destroy();
    });

    it('rejects a challenge with a nonce that is not 64 lowercase hex characters', async () => {
      const signPersonalMessage = vi.fn();
      const { service } = createService(Env.DEV, { signPersonalMessage });
      const challengeScope = mockInvalidSiweChallenge({
        nonce: 'a'.repeat(63),
      });

      await expect(
        service.fetchVbaTransfers({ address: MOCK_ADDRESS }),
      ).rejects.toBeInstanceOf(MoneyAccountApiResponseValidationError);
      expect(signPersonalMessage).not.toHaveBeenCalled();
      challengeScope.done();
      service.destroy();
    });

    it('rejects an expired challenge before signing', async () => {
      const signPersonalMessage = vi.fn();
      const { service } = createService(Env.DEV, { signPersonalMessage });
      const challengeScope = mockInvalidSiweChallenge({
        issuedAt: MOCK_SIWE_ISSUED_AT - MOCK_SIWE_CHALLENGE_TTL_MS,
      });

      await expect(
        service.fetchVbaTransfers({ address: MOCK_ADDRESS }),
      ).rejects.toBeInstanceOf(MoneyAccountApiResponseValidationError);
      expect(signPersonalMessage).not.toHaveBeenCalled();
      challengeScope.done();
      service.destroy();
    });

    it('rejects a challenge issued beyond the clock-skew allowance', async () => {
      const signPersonalMessage = vi.fn();
      const { service } = createService(Env.DEV, { signPersonalMessage });
      const challengeScope = mockInvalidSiweChallenge({
        issuedAt: MOCK_SIWE_ISSUED_AT + 60_001,
      });

      await expect(
        service.fetchVbaTransfers({ address: MOCK_ADDRESS }),
      ).rejects.toBeInstanceOf(MoneyAccountApiResponseValidationError);
      expect(signPersonalMessage).not.toHaveBeenCalled();
      challengeScope.done();
      service.destroy();
    });

    it('accepts a challenge issued within the clock-skew allowance', async () => {
      const signPersonalMessage = vi.fn();
      const { service } = createService(Env.DEV, { signPersonalMessage });
      mockSiweAuthentication(
        MOCK_ADDRESS,
        'skew-token',
        signPersonalMessage,
        MOCK_SIWE_ISSUED_AT + 60_000,
      );
      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV], {
        reqheaders: { authorization: 'Bearer skew-token' },
      })
        .get('/v1/vba/transfers')
        .reply(200, { transfers: [] });

      expect(
        await service.fetchVbaTransfers({ address: MOCK_ADDRESS }),
      ).toStrictEqual({ transfers: [] });
      expect(signPersonalMessage).toHaveBeenCalledTimes(1);
      service.destroy();
    });

    it('does not retry an invalid challenge through the service policy', async () => {
      const signPersonalMessage = vi.fn();
      const { service } = createService(Env.DEV, { signPersonalMessage });
      const challengeScope = mockInvalidSiweChallenge({
        statement: 'Sign in to move your money.',
      });

      await expect(
        service.fetchVbaTransfers({ address: MOCK_ADDRESS }),
      ).rejects.toBeInstanceOf(MoneyAccountApiResponseValidationError);
      expect(signPersonalMessage).not.toHaveBeenCalled();
      challengeScope.done();
      expect(nock.pendingMocks()).toHaveLength(0);
      service.destroy();
    });

    it('does not retry a rejected SIWE signature through the service policy', async () => {
      const signPersonalMessage = vi
        .fn()
        .mockRejectedValue(new Error('user rejected signature'));
      const { service } = createService(Env.DEV, { signPersonalMessage });
      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .post('/v1/vba/auth/challenge')
        .reply(200, createMockSiweChallenge());

      await expect(
        service.fetchVbaTransfers({ address: MOCK_ADDRESS }),
      ).rejects.toMatchObject({
        name: 'SiweSigningError',
        cause: new Error('user rejected signature'),
      });
      expect(signPersonalMessage).toHaveBeenCalledTimes(1);
      service.destroy();
    });

    it('throws an HTTP error when the SIWE challenge request fails', async () => {
      const signPersonalMessage = vi.fn();
      const { service } = createService(Env.DEV, { signPersonalMessage });
      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .post('/v1/vba/auth/challenge')
        .reply(401, 'challenge unavailable');

      await expect(
        service.fetchVbaTransfers({ address: MOCK_ADDRESS }),
      ).rejects.toMatchObject({ httpStatus: 401 });
      expect(signPersonalMessage).not.toHaveBeenCalled();
      service.destroy();
    });

    it('throws an HTTP error when SIWE verification fails', async () => {
      const signPersonalMessage = vi.fn().mockResolvedValue('0xsignature');
      const { service } = createService(Env.DEV, { signPersonalMessage });
      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .post('/v1/vba/auth/challenge')
        .reply(200, createMockSiweChallenge());
      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .post('/v1/vba/auth/verify')
        .reply(401, 'invalid signature');

      await expect(
        service.fetchVbaTransfers({ address: MOCK_ADDRESS }),
      ).rejects.toMatchObject({ httpStatus: 401 });
      service.destroy();
    });

    it('returns an empty list when the wallet has no transfers', async () => {
      const signPersonalMessage = vi.fn();
      const { service } = createService(Env.DEV, { signPersonalMessage });
      mockSiweAuthentication(MOCK_ADDRESS, 'token-empty', signPersonalMessage);
      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV], {
        reqheaders: { authorization: 'Bearer token-empty' },
      })
        .get('/v1/vba/transfers')
        .reply(200, { transfers: [] });

      expect(
        await service.fetchVbaTransfers({ address: MOCK_ADDRESS }),
      ).toStrictEqual({ transfers: [] });
      service.destroy();
    });

    it('reuses an unexpired session for the same wallet and lowercases its address', async () => {
      const signPersonalMessage = vi.fn();
      const { service } = createService(Env.DEV, { signPersonalMessage });
      const mixedCaseAddress = MOCK_ADDRESS.toUpperCase().replace('0X', '0x');
      mockSiweAuthentication(MOCK_ADDRESS, 'token-1', signPersonalMessage);
      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV], {
        reqheaders: { authorization: 'Bearer token-1' },
      })
        .get('/v1/vba/transfers')
        .twice()
        .reply(200, { transfers: [] });

      await service.fetchVbaTransfers({ address: mixedCaseAddress });
      await service.fetchVbaTransfers({ address: MOCK_ADDRESS });
      expect(signPersonalMessage).toHaveBeenCalledTimes(1);
      service.destroy();
    });

    it('renews an expired SIWE session', async () => {
      let now = MOCK_SIWE_ISSUED_AT;
      const dateNowSpy = vi.spyOn(Date, 'now').mockImplementation(() => now);
      const signPersonalMessage = vi.fn();
      const { service } = createService(Env.DEV, { signPersonalMessage });
      mockSiweAuthentication(MOCK_ADDRESS, 'first-token', signPersonalMessage);
      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV], {
        reqheaders: { authorization: 'Bearer first-token' },
      })
        .get('/v1/vba/transfers')
        .reply(200, { transfers: [] });

      await service.fetchVbaTransfers({ address: MOCK_ADDRESS });
      now += MOCK_SIWE_SESSION.expires_in * 1000 + 1;

      // The renewed challenge must be issued at the advanced clock, otherwise
      // the service rejects it as expired before signing.
      mockSiweAuthentication(MOCK_ADDRESS, 'second-token', signPersonalMessage);
      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV], {
        reqheaders: { authorization: 'Bearer second-token' },
      })
        .get('/v1/vba/transfers')
        .reply(200, { transfers: [] });

      await service.fetchVbaTransfers({ address: MOCK_ADDRESS });

      expect(signPersonalMessage).toHaveBeenCalledTimes(2);
      expect(nock.pendingMocks()).toHaveLength(0);
      dateNowSpy.mockRestore();
      service.destroy();
    });

    it('keeps sessions scoped to each wallet', async () => {
      const otherAddress = '0x2222222222222222222222222222222222222222';
      const signPersonalMessage = vi.fn();
      const { service } = createService(Env.DEV, { signPersonalMessage });
      mockSiweAuthentication(MOCK_ADDRESS, 'token-a', signPersonalMessage);
      mockSiweAuthentication(otherAddress, 'token-b', signPersonalMessage);
      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV], {
        reqheaders: { authorization: 'Bearer token-a' },
      })
        .get('/v1/vba/transfers')
        .reply(200, { transfers: [] });
      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV], {
        reqheaders: { authorization: 'Bearer token-b' },
      })
        .get('/v1/vba/transfers')
        .reply(200, { transfers: [] });

      await service.fetchVbaTransfers({ address: MOCK_ADDRESS });
      await service.fetchVbaTransfers({ address: otherAddress });
      expect(signPersonalMessage).toHaveBeenCalledTimes(2);
      service.destroy();
    });

    it('shares an in-flight SIWE challenge and signature for the same wallet', async () => {
      const signPersonalMessage = vi.fn();
      const { service } = createService(Env.DEV, { signPersonalMessage });
      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .post('/v1/vba/auth/challenge')
        .delay(10)
        .reply(200, createMockSiweChallenge());
      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .post('/v1/vba/auth/verify')
        .reply(200, MOCK_SIWE_SESSION);
      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV], {
        reqheaders: { authorization: 'Bearer siwe-session-token' },
      })
        .get('/v1/vba/transfers')
        .twice()
        .reply(200, { transfers: [] });
      signPersonalMessage.mockImplementation(async () => {
        await Promise.resolve();
        return '0xsignature';
      });

      const first = service.fetchVbaTransfers({ address: MOCK_ADDRESS });
      const second = service.fetchVbaTransfers({ address: MOCK_ADDRESS });
      await vi.waitFor(() => {
        expect(signPersonalMessage).toHaveBeenCalledTimes(1);
      });
      const results = await Promise.all([first, second]);
      expect(results).toHaveLength(2);
      expect(signPersonalMessage).toHaveBeenCalledTimes(1);
      service.destroy();
    });

    it('settles the in-flight SIWE request before reusing the session', async () => {
      const signPersonalMessage = vi.fn().mockResolvedValue('0xsignature');
      const { service } = createService(Env.DEV, { signPersonalMessage });
      const message = mockSiweAuthentication(
        MOCK_ADDRESS,
        'first-token',
        signPersonalMessage,
      );
      const transfersScope = nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV], {
        reqheaders: { authorization: 'Bearer first-token' },
      })
        .get('/v1/vba/transfers')
        .reply(200, { transfers: [] });

      const result = await service.fetchVbaTransfers({ address: MOCK_ADDRESS });

      expect(result).toStrictEqual({ transfers: [] });
      expect(signPersonalMessage).toHaveBeenCalledWith({
        data: message,
        from: MOCK_ADDRESS,
      });
      transfersScope.done();
      expect(nock.pendingMocks()).toHaveLength(0);
      service.destroy();
    });

    it('uses the cached session when another call starts after authentication completes', async () => {
      const signPersonalMessage = vi.fn().mockResolvedValue('0xsignature');
      const { service } = createService(Env.DEV, { signPersonalMessage });
      mockSiweAuthentication(MOCK_ADDRESS, 'cached-token', signPersonalMessage);
      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV], {
        reqheaders: { authorization: 'Bearer cached-token' },
      })
        .get('/v1/vba/transfers')
        .thrice()
        .reply(200, { transfers: [] });

      await service.fetchVbaTransfers({ address: MOCK_ADDRESS });
      await service.fetchVbaTransfers({ address: MOCK_ADDRESS });
      expect(signPersonalMessage).toHaveBeenCalledTimes(1);
      await service.fetchVbaTransfers({ address: MOCK_ADDRESS });
      expect(nock.pendingMocks()).toHaveLength(0);
      service.destroy();
    });

    it('re-authenticates once and retries the read after a 401', async () => {
      const signPersonalMessage = vi.fn();
      const { service } = createService(Env.DEV, { signPersonalMessage });
      mockSiweAuthentication(
        MOCK_ADDRESS,
        'expired-token',
        signPersonalMessage,
      );
      mockSiweAuthentication(
        MOCK_ADDRESS,
        'renewed-token',
        signPersonalMessage,
      );
      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV], {
        reqheaders: { authorization: 'Bearer expired-token' },
      })
        .get('/v1/vba/transfers')
        .reply(401);
      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV], {
        reqheaders: { authorization: 'Bearer renewed-token' },
      })
        .get('/v1/vba/transfers')
        .reply(200, { transfers: [] });

      expect(
        await service.fetchVbaTransfers({ address: MOCK_ADDRESS }),
      ).toStrictEqual({ transfers: [] });
      expect(signPersonalMessage).toHaveBeenCalledTimes(2);
      service.destroy();
    });

    it('does not retry when the renewed session is rejected', async () => {
      const signPersonalMessage = vi.fn();
      const { service } = createService(Env.DEV, { signPersonalMessage });
      mockSiweAuthentication(
        MOCK_ADDRESS,
        'expired-token',
        signPersonalMessage,
      );
      mockSiweAuthentication(
        MOCK_ADDRESS,
        'renewed-token',
        signPersonalMessage,
      );
      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get('/v1/vba/transfers')
        .reply(401);
      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .get('/v1/vba/transfers')
        .reply(401);

      await expect(
        service.fetchVbaTransfers({ address: MOCK_ADDRESS }),
      ).rejects.toMatchObject({ httpStatus: 401 });
      expect(signPersonalMessage).toHaveBeenCalledTimes(2);
      service.destroy();
    });

    it('rejects malformed challenge, session, and transfer responses', async () => {
      const signPersonalMessage = vi.fn().mockResolvedValue('0xsignature');
      const { service } = createService(Env.DEV, { signPersonalMessage });
      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .post('/v1/vba/auth/challenge')
        .reply(200, { nonce: 'bad' });
      await expect(
        service.fetchVbaTransfers({ address: MOCK_ADDRESS }),
      ).rejects.toBeInstanceOf(MoneyAccountApiResponseValidationError);

      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .post('/v1/vba/auth/challenge')
        .reply(200, createMockSiweChallenge());
      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV])
        .post('/v1/vba/auth/verify')
        .reply(200, { token_type: 'basic' });
      await expect(
        service.fetchVbaTransfers({ address: MOCK_ADDRESS }),
      ).rejects.toBeInstanceOf(MoneyAccountApiResponseValidationError);

      mockSiweAuthentication(
        MOCK_ADDRESS,
        'bad-response-token',
        signPersonalMessage,
      );
      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV], {
        reqheaders: { authorization: 'Bearer bad-response-token' },
      })
        .get('/v1/vba/transfers')
        .reply(200, { transfers: [{ status: 'invalid' }] });
      await expect(
        service.fetchVbaTransfers({ address: MOCK_ADDRESS }),
      ).rejects.toBeInstanceOf(MoneyAccountApiResponseValidationError);
      service.destroy();
    });

    it('reuses an unexpired in-flight SIWE session for concurrent reads', async () => {
      const signPersonalMessage = vi.fn().mockResolvedValue('0xsignature');
      const { service } = createService(Env.DEV, { signPersonalMessage });
      mockSiweAuthentication(
        MOCK_ADDRESS,
        'concurrent-token',
        signPersonalMessage,
      );
      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV], {
        reqheaders: { authorization: 'Bearer concurrent-token' },
      })
        .get('/v1/vba/transfers')
        .twice()
        .reply(200, { transfers: [] });

      await Promise.all([
        service.fetchVbaTransfers({ address: MOCK_ADDRESS }),
        service.fetchVbaTransfers({ address: MOCK_ADDRESS }),
      ]);
      expect(signPersonalMessage).toHaveBeenCalledTimes(1);
      service.destroy();
    });

    it('does not reuse cached transfer data across wallets', async () => {
      const otherAddress = '0x2222222222222222222222222222222222222222';
      const signPersonalMessage = vi.fn();
      const { service } = createService(Env.DEV, { signPersonalMessage });
      mockSiweAuthentication(MOCK_ADDRESS, 'token-a', signPersonalMessage);
      mockSiweAuthentication(otherAddress, 'token-b', signPersonalMessage);
      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV], {
        reqheaders: { authorization: 'Bearer token-a' },
      })
        .get('/v1/vba/transfers')
        .reply(200, {
          transfers: [
            {
              ...MOCK_VBA_TRANSFERS_RESPONSE.transfers[0],
              transfer: {
                ...MOCK_VBA_TRANSFERS_RESPONSE.transfers[0].transfer,
                recipient_address: MOCK_ADDRESS,
              },
            },
          ],
        });
      nock(MONEY_ACCOUNT_API_URL_MAP[Env.DEV], {
        reqheaders: { authorization: 'Bearer token-b' },
      })
        .get('/v1/vba/transfers')
        .reply(200, { transfers: [] });

      const first = await service.fetchVbaTransfers({ address: MOCK_ADDRESS });
      const second = await service.fetchVbaTransfers({ address: otherAddress });
      expect(first.transfers).toHaveLength(1);
      expect(second.transfers).toHaveLength(0);
      service.destroy();
    });
  });

  describe('destroy', () => {
    it('cleans up messenger subscriptions', () => {
      const { service } = createService(Env.DEV);
      expect(() => service.destroy()).not.toThrow();
    });
  });
});

describe('MoneyAccountApiResponseValidationError', () => {
  it('uses default message when none provided', () => {
    const error = new MoneyAccountApiResponseValidationError();
    expect(error.message).toBe(
      'MoneyAccountApiDataService: malformed response received from Money Account API',
    );
    expect(error.name).toBe('MoneyAccountApiResponseValidationError');
  });

  it('uses custom message when provided', () => {
    const error = new MoneyAccountApiResponseValidationError('custom message');
    expect(error.message).toBe('custom message');
    expect(error.name).toBe('MoneyAccountApiResponseValidationError');
  });
});
