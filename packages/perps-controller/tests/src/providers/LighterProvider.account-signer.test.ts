import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock, MockInstance, MockedClass } from 'vitest';

import { LIGHTER_TX_TYPE_CHANGE_PUB_KEY } from '../../../src/constants/lighterConfig.js';
import { PERPS_CONSTANTS } from '../../../src/constants/perpsConfig.js';
import { PERPS_ERROR_CODES } from '../../../src/perpsErrorCodes.js';
import { LighterProvider } from '../../../src/providers/LighterProvider.js';
import {
  LighterApiError,
  LighterClientService,
} from '../../../src/services/LighterClientService.js';
import type {
  LighterSignerBridge,
  LighterSignerOperation,
  LighterSignerResult,
  LighterWasmCall,
} from '../../../src/types/lighter-types.js';
import {
  PERPS_ERROR_ACTION,
  PERPS_ERROR_COMPONENT,
  PERPS_ERROR_OPERATION,
} from '../../../src/utils/errorContext.js';
import {
  MAIN_SIGNATURE,
  OTHER_MAIN_ADDRESS,
} from '../../helpers/agentFixtures.js';
import {
  createKeyringlessMessenger,
  createKeyringMessenger,
  createMockEvmAccount,
  createMockInfrastructure,
  keyringCalls,
  NOW,
} from '../../helpers/serviceMocks.js';

// The wallet service stays real. The venue REST client and the WASM signer
// bridge are the mocked I/O boundaries.
vi.mock(
  import('../../../src/services/LighterClientService'),
  async (importOriginal) => ({
    ...(await importOriginal()),
    LighterClientService: vi.fn(),
  }),
);

const MockedClientService = LighterClientService as MockedClass<
  typeof LighterClientService
>;

const ACCOUNT_INDEX = 28;
const API_KEY_INDEX = 7;
const NEXT_NONCE = 42;
// Expiry of the mocked signed transaction; only needs to be in the future.
const TX_EXPIRY_MS = 9 * 60 * 1000;
const CHANGE_PUB_KEY_BODY =
  'Register Lighter Account\n\npubkey: 0x9c...\nOnly sign this message for a trusted client!';
// Lighter's API error code for an L1 address with no account.
const ACCOUNT_NOT_FOUND_CODE = 21100;
// EIP-1193 `userRejectedRequest`, pinned here independently of the provider.
const EIP1193_USER_REJECTED_CODE = 4001;
// The registration transaction the mocked signer submits.
const CHANGE_PUB_KEY_TX = [
  LIGHTER_TX_TYPE_CHANGE_PUB_KEY,
  JSON.stringify({
    changePubKey: true,
    Nonce: NEXT_NONCE,
    ExpiredAt: NOW + TX_EXPIRY_MS,
  }),
];

/**
 * Pin the clock the mocked signer stamps its transaction with.
 */
function pinClock(): void {
  vi.spyOn(Date, 'now').mockReturnValue(NOW);
}

function createBridge(): {
  bridge: LighterSignerBridge;
  calls: LighterWasmCall[];
} {
  const calls: LighterWasmCall[] = [];
  const bridge: LighterSignerBridge = {
    createClient: vi.fn<LighterSignerBridge['createClient']>(async (params) =>
      bridge.execute({
        function: '_createClient',
        params: [
          params.chainId,
          params.accountIndex,
          params.nonce,
          params.apiKeyIndex,
        ],
      }),
    ),
    execute: vi.fn(
      async <Operation extends LighterSignerOperation>(
        call: LighterWasmCall<Operation>,
      ): Promise<LighterSignerResult<Operation>> => {
        calls.push(call);
        if (call.function === '_createClient') {
          return {
            success: true,
            pk: '9c'.repeat(40),
            pubKeySuccess: true,
            body: CHANGE_PUB_KEY_BODY,
          } as LighterSignerResult<Operation>;
        }
        return {
          txInfo: JSON.stringify({
            changePubKey: true,
            Nonce: NEXT_NONCE,
            ExpiredAt: Date.now() + TX_EXPIRY_MS,
          }),
          txHash: 'dddd000000000001',
        } as LighterSignerResult<Operation>;
      },
    ),
  };
  return { bridge, calls };
}

type BuiltProvider = {
  provider: LighterProvider;
  bridge: LighterSignerBridge;
  address: string;
  client: {
    sendTx: Mock;
    getAccountsByL1Address: Mock;
    getApiKeys: Mock;
    getNextNonce: Mock;
    getTx: Mock;
    runTradingSection: Mock;
    cancelHeldRequests: Mock;
  };
  accountSigner: { signPersonalMessage: Mock };
  call: MockInstance;
  selectAccount: (address: `0x${string}`) => void;
  deselectAccount: () => void;
  calls: LighterWasmCall[];
  deps: ReturnType<typeof createMockInfrastructure>;
};

type BuildOptions = {
  isReady?: () => boolean;
  // Sign through a KeyringController instead of accountSigner.
  keyring?: boolean;
  // Whether that KeyringController is unlocked.
  keyringUnlocked?: boolean;
  // Find the account by L1 address instead of a configured index.
  findAccountByAddress?: boolean;
  withoutBridge?: boolean;
  storedKeyIndices?: number[];
  infrastructure?: ReturnType<typeof createMockInfrastructure>;
};

function buildProvider({
  isReady,
  keyring = false,
  keyringUnlocked = true,
  findAccountByAddress = false,
  withoutBridge = false,
  storedKeyIndices,
  infrastructure,
}: BuildOptions = {}): BuiltProvider {
  const { address } = createMockEvmAccount();
  const account = {
    code: 0,
    accountType: 0,
    index: ACCOUNT_INDEX,
    l1Address: address,
    status: 1,
    collateral: '0',
    availableBalance: '0',
    positions: [],
  };
  const client = {
    network: 'testnet',
    getAccountsByL1Address: vi.fn().mockResolvedValue({
      code: 200,
      l1Address: address,
      subAccounts: [account],
    }),
    getAccountByIndex: vi
      .fn()
      .mockResolvedValue({ code: 200, accounts: [account] }),
    getApiKeys: vi.fn().mockResolvedValue({ code: 200, apiKeys: [] }),
    getNextNonce: vi.fn().mockResolvedValue({ code: 200, nonce: NEXT_NONCE }),
    getTx: vi.fn().mockResolvedValue(null),
    sendTx: vi.fn().mockResolvedValue({ code: 200, txHash: '0xsent' }),
    runTradingSection: vi.fn(
      async (section: () => Promise<unknown>) => await section(),
    ),
    cancelHeldRequests: vi.fn(),
  };
  MockedClientService.mockImplementation(function () {
    return client as unknown as LighterClientService;
  });
  const accountSigner = {
    signTypedData: vi.fn(),
    signPersonalMessage: vi.fn().mockResolvedValue(MAIN_SIGNATURE),
    isReady,
  };
  const { messenger, call, selectAccount, deselectAccount } = keyring
    ? createKeyringMessenger(MAIN_SIGNATURE, keyringUnlocked)
    : createKeyringlessMessenger();
  const { bridge, calls } = createBridge();
  if (storedKeyIndices) {
    Object.assign(bridge, {
      getStoredKeyIndices: vi.fn().mockResolvedValue(storedKeyIndices),
    });
    client.sendTx.mockImplementation(async () => {
      const existing = (await client.getApiKeys()) as Awaited<
        ReturnType<LighterClientService['getApiKeys']>
      >;
      const created = calls
        .filter((signerCall) => signerCall.function === '_createClient')
        .at(-1);
      client.getApiKeys.mockResolvedValue({
        code: 200,
        apiKeys: [
          ...existing.apiKeys,
          { apiKeyIndex: created?.params[3], publicKey: '9c'.repeat(40) },
        ],
      });
      return { code: 200, txHash: '0xsent' };
    });
  }
  const baseInfrastructure = infrastructure ?? createMockInfrastructure();
  const deps = keyring
    ? baseInfrastructure
    : { ...baseInfrastructure, accountSigner };
  const provider = new LighterProvider({
    isTestnet: true,
    platformDependencies: deps,
    messenger,
    lighterAuthConfig: {
      accountIndex: findAccountByAddress ? undefined : ACCOUNT_INDEX,
      apiKeyIndex: API_KEY_INDEX,
    },
    signerBridge: withoutBridge ? undefined : bridge,
    webSocketCtor: null,
  });
  return {
    provider,
    bridge,
    address,
    client,
    accountSigner,
    call,
    selectAccount,
    deselectAccount,
    calls,
    deps,
  };
}

describe('LighterProvider with accountSigner', () => {
  beforeEach(pinClock);
  afterEach(() => vi.useRealTimers());

  it('registers the venue key with an L1 signature from accountSigner', async () => {
    const { provider, address, client, accountSigner, call, calls } =
      buildProvider();

    const result = await provider.isReadyToTrade();

    expect(result).toStrictEqual({
      ready: true,
      walletConnected: true,
      networkSupported: true,
      authenticatedAddress: address,
    });
    expect(accountSigner.signPersonalMessage.mock.calls).toStrictEqual([
      [address, CHANGE_PUB_KEY_BODY],
    ]);
    const changePubKey = calls.find(
      (wasmCall) => wasmCall.function === '_signChangePubKey',
    );
    expect(changePubKey?.params).toStrictEqual([
      ACCOUNT_INDEX,
      MAIN_SIGNATURE,
      NEXT_NONCE,
      API_KEY_INDEX,
    ]);
    expect(client.sendTx.mock.calls).toStrictEqual([CHANGE_PUB_KEY_TX]);
    expect(keyringCalls(call)).toStrictEqual([]);
  });

  it('reports KEYRING_LOCKED and registers nothing when accountSigner is not ready', async () => {
    const { provider, client, accountSigner, call, calls } = buildProvider({
      isReady: () => false,
    });

    const result = await provider.isReadyToTrade();

    expect(result).toStrictEqual({
      ready: false,
      error: PERPS_ERROR_CODES.KEYRING_LOCKED,
      walletConnected: false,
      networkSupported: true,
    });
    expect(accountSigner.signPersonalMessage).not.toHaveBeenCalled();
    expect(
      calls.some((wasmCall) => wasmCall.function === '_signChangePubKey'),
    ).toBe(false);
    expect(client.sendTx).not.toHaveBeenCalled();
    expect(keyringCalls(call)).toStrictEqual([]);
  });

  it('registers the venue key through prepareTradingWallet', async () => {
    const { provider, address, client, accountSigner } = buildProvider();

    const result = await provider.prepareTradingWallet();

    expect(result).toStrictEqual({ ready: true });
    expect(accountSigner.signPersonalMessage.mock.calls).toStrictEqual([
      [address, CHANGE_PUB_KEY_BODY],
    ]);
    expect(client.sendTx.mock.calls).toStrictEqual([CHANGE_PUB_KEY_TX]);
  });

  it('prepares nothing while the account signer is locked from the first call', async () => {
    const { provider, client, accountSigner, calls, deps } = buildProvider({
      isReady: () => false,
    });
    const loggerError = vi.spyOn(deps.logger, 'error');

    const result = await provider.prepareTradingWallet();

    expect(result).toStrictEqual({
      ready: false,
      error: PERPS_ERROR_CODES.KEYRING_LOCKED,
    });
    expect(calls).toStrictEqual([]);
    expect(client.getNextNonce).not.toHaveBeenCalled();
    expect(accountSigner.signPersonalMessage).not.toHaveBeenCalled();
    expect(client.sendTx).not.toHaveBeenCalled();
    expect(loggerError).not.toHaveBeenCalled();
  });

  it('reports KEYRING_LOCKED for a read-only provider while the account signer is locked: the lock check comes first', async () => {
    const { provider, deps } = buildProvider({
      isReady: () => false,
      withoutBridge: true,
    });
    const loggerError = vi.spyOn(deps.logger, 'error');

    const result = await provider.prepareTradingWallet();

    expect(result).toStrictEqual({
      ready: false,
      error: PERPS_ERROR_CODES.KEYRING_LOCKED,
    });
    expect(loggerError).not.toHaveBeenCalled();
  });

  it('reports KEYRING_LOCKED from prepareTradingWallet once the signer locks, even with a registered venue key', async () => {
    let signerReady = true;
    const { provider } = buildProvider({ isReady: () => signerReady });
    const firstResult = await provider.prepareTradingWallet();

    signerReady = false;
    const lockedResult = await provider.prepareTradingWallet();

    expect(firstResult).toStrictEqual({ ready: true });
    expect(lockedResult).toStrictEqual({
      ready: false,
      error: PERPS_ERROR_CODES.KEYRING_LOCKED,
    });
  });

  it('logs a failed prepareTradingWallet with the original error', async () => {
    const { provider, client, deps } = buildProvider();
    const failure = new Error('venue unavailable');
    client.sendTx.mockRejectedValue(failure);
    const loggerError = vi.spyOn(deps.logger, 'error');

    const result = await provider.prepareTradingWallet();

    expect(result).toStrictEqual({ ready: false, error: 'venue unavailable' });
    expect(loggerError.mock.calls).toStrictEqual([
      [
        failure,
        {
          tags: {
            feature: PERPS_CONSTANTS.FeatureName,
            provider: 'LighterProvider',
            network: 'testnet',
            operation: PERPS_ERROR_OPERATION.ConnectionManagement,
            action: PERPS_ERROR_ACTION.ConnectionConnection,
            component: PERPS_ERROR_COMPONENT.ConnectionManager,
          },
          context: {
            name: 'LighterProvider.prepareTradingWallet',
            data: {
              method: 'prepareTradingWallet',
              isTestnet: true,
            },
          },
        },
      ],
    ]);
  });

  it.each([
    [
      'an EIP-1193 rejection code',
      Object.assign(new Error('Rejected'), {
        code: EIP1193_USER_REJECTED_CODE,
      }),
    ],
    ['a "User rejected" message', new Error('User rejected the request.')],
    ['a "User denied" message', new Error('User denied message signature.')],
    ['a "User cancelled" message', new Error('User cancelled the request.')],
    ['a "User canceled" message', new Error('User canceled the request.')],
    [
      'a rejection message wrapped in the cause chain',
      new Error('Signing failed', {
        cause: new Error('User rejected the request.'),
      }),
    ],
    [
      'a rejection code wrapped in the cause chain',
      new Error('Signing failed', {
        cause: Object.assign(new Error('Rejected'), {
          code: EIP1193_USER_REJECTED_CODE,
        }),
      }),
    ],
  ])(
    'reports a decline signalled by %s as a retry without logging, and asks again',
    async (_signal, rejection) => {
      const { provider, address, accountSigner, client, deps } =
        buildProvider();
      accountSigner.signPersonalMessage.mockRejectedValueOnce(rejection);
      const loggerError = vi.spyOn(deps.logger, 'error');

      const declined = await provider.prepareTradingWallet();
      const retried = await provider.prepareTradingWallet();

      expect(declined).toStrictEqual({ ready: false });
      expect(retried).toStrictEqual({ ready: true });
      expect(accountSigner.signPersonalMessage.mock.calls).toStrictEqual([
        [address, CHANGE_PUB_KEY_BODY],
        [address, CHANGE_PUB_KEY_BODY],
      ]);
      expect(client.sendTx.mock.calls).toStrictEqual([CHANGE_PUB_KEY_TX]);
      expect(loggerError).not.toHaveBeenCalled();
    },
  );

  it('reports EXCHANGE_ACCOUNT_NOT_FOUND without logging for a wallet with no Lighter account yet, then registers once it exists', async () => {
    const { provider, client, deps } = buildProvider({
      findAccountByAddress: true,
    });
    client.getAccountsByL1Address.mockRejectedValueOnce(
      new LighterApiError('account not found', ACCOUNT_NOT_FOUND_CODE),
    );
    const loggerError = vi.spyOn(deps.logger, 'error');

    const missing = await provider.prepareTradingWallet();
    // The account now exists (funded through the bridge).
    const retried = await provider.prepareTradingWallet();

    expect(missing).toStrictEqual({
      ready: false,
      error: PERPS_ERROR_CODES.EXCHANGE_ACCOUNT_NOT_FOUND,
    });
    expect(retried).toStrictEqual({ ready: true });
    expect(client.sendTx.mock.calls).toStrictEqual([CHANGE_PUB_KEY_TX]);
    expect(loggerError).not.toHaveBeenCalled();
  });

  it('reports ready without signing when the venue key is already registered', async () => {
    const { provider, accountSigner, client } = buildProvider();
    client.getApiKeys.mockResolvedValue({
      code: 200,
      apiKeys: [{ apiKeyIndex: API_KEY_INDEX, publicKey: '9c'.repeat(40) }],
    });

    const result = await provider.prepareTradingWallet();

    expect(result).toStrictEqual({ ready: true });
    expect(accountSigner.signPersonalMessage).not.toHaveBeenCalled();
    expect(client.sendTx).not.toHaveBeenCalled();
  });

  it('recovers a restored wallet without overwriting its occupied slot', async () => {
    const { provider, client, calls, accountSigner, bridge } = buildProvider({
      storedKeyIndices: [],
    });
    Object.assign(bridge, {
      getRecoverableKeyIndices: vi.fn(
        async (params: { apiKeyIndices: number[] }) => params.apiKeyIndices,
      ),
    });
    client.getApiKeys.mockResolvedValue({
      code: 200,
      apiKeys: [{ apiKeyIndex: 7, publicKey: 'ab'.repeat(40) }],
    });

    const result = await provider.prepareTradingWallet();

    expect(result).toStrictEqual({ ready: true });
    const created = calls
      .filter((call) => call.function === '_createClient')
      .at(-1);
    expect(created?.params[3]).not.toBe(7);
    expect(created?.params[3]).toBeGreaterThanOrEqual(2);
    expect(created?.params[3]).toBeLessThanOrEqual(254);
    expect(accountSigner.signPersonalMessage).toHaveBeenCalledTimes(1);
    expect(client.sendTx).toHaveBeenCalledTimes(1);
  });

  it('reuses a matching device key in another slot without registering again', async () => {
    const { provider, client, calls, accountSigner } = buildProvider({
      storedKeyIndices: [19],
    });
    client.getApiKeys.mockResolvedValue({
      code: 200,
      apiKeys: [
        { apiKeyIndex: 7, publicKey: 'ab'.repeat(40) },
        { apiKeyIndex: 19, publicKey: '9c'.repeat(40) },
      ],
    });

    const result = await provider.prepareTradingWallet();

    expect(result).toStrictEqual({ ready: true });
    expect(
      calls.find((call) => call.function === '_createClient')?.params[3],
    ).toBe(19);
    expect(accountSigner.signPersonalMessage).not.toHaveBeenCalled();
    expect(client.sendTx).not.toHaveBeenCalled();
  });

  it('reuses a wallet-recoverable registration after all local keys are lost', async () => {
    const { provider, client, bridge, accountSigner, calls } = buildProvider({
      storedKeyIndices: [],
    });
    Object.assign(bridge, {
      getRecoverableKeyIndices: vi.fn().mockResolvedValue([7, 19]),
    });
    client.getApiKeys.mockResolvedValue({
      code: 200,
      apiKeys: [
        { apiKeyIndex: 7, publicKey: 'ab'.repeat(40) },
        { apiKeyIndex: 19, publicKey: '9c'.repeat(40) },
      ],
    });

    expect(await provider.prepareTradingWallet()).toStrictEqual({
      ready: true,
    });
    expect(
      calls
        .filter((call) => call.function === '_createClient')
        .map((call) => call.params[3]),
    ).toStrictEqual([7, 19]);
    expect(accountSigner.signPersonalMessage).not.toHaveBeenCalled();
    expect(client.sendTx).not.toHaveBeenCalled();
  });

  it.each(['unresolved', 'quarantined'] as const)(
    'skips a nonmatching candidate with a %s nonce ledger',
    async (ledgerState) => {
      const { provider, client, bridge, accountSigner, calls, deps } =
        buildProvider({ storedKeyIndices: [] });
      Object.assign(bridge, {
        getRecoverableKeyIndices: vi.fn().mockResolvedValue([7, 19]),
      });
      client.getApiKeys.mockResolvedValue({
        code: 200,
        apiKeys: [
          { apiKeyIndex: 7, publicKey: 'ab'.repeat(40) },
          { apiKeyIndex: 19, publicKey: '9c'.repeat(40) },
        ],
      });
      const ledgerKey = 'lighterNonceLedger:testnet:28:7';
      const ledger = JSON.stringify({
        version: 4,
        consumedFloor: 0,
        entries:
          ledgerState === 'unresolved'
            ? [
                {
                  nonce: NEXT_NONCE,
                  txHash: 'deadbeef',
                  expiresAt: NOW + TX_EXPIRY_MS,
                  kind: 14,
                  intent: 'order:ETH',
                  owner: null,
                },
              ]
            : [],
        recovered:
          ledgerState === 'quarantined'
            ? [
                {
                  recoveryId: '42:deadbeef',
                  kind: 14,
                  intent: 'order:ETH',
                  txHash: 'deadbeef',
                  outcome: 'unknown',
                  evidence: 'rest-advance',
                },
              ]
            : [],
      });
      await deps.diskCache.setItem(ledgerKey, ledger);

      expect(await provider.prepareTradingWallet()).toStrictEqual({
        ready: true,
      });

      expect(
        calls
          .filter((call) => call.function === '_createClient')
          .map((call) => call.params[3]),
      ).toStrictEqual([7, 19]);
      expect(await deps.diskCache.getItem(ledgerKey)).toBe(ledger);
      expect(accountSigner.signPersonalMessage).not.toHaveBeenCalled();
      expect(client.sendTx).not.toHaveBeenCalled();
    },
  );

  it.each(['unresolved', 'quarantined'] as const)(
    'retains the %s nonce guard on a matching candidate',
    async (ledgerState) => {
      const { provider, client, bridge, calls, deps } = buildProvider({
        storedKeyIndices: [],
      });
      Object.assign(bridge, {
        getRecoverableKeyIndices: vi.fn().mockResolvedValue([7, 19]),
      });
      client.getApiKeys.mockResolvedValue({
        code: 200,
        apiKeys: [
          { apiKeyIndex: 7, publicKey: '9c'.repeat(40) },
          { apiKeyIndex: 19, publicKey: '9c'.repeat(40) },
        ],
      });
      const ledgerKey = 'lighterNonceLedger:testnet:28:7';
      const ledger = JSON.stringify({
        version: 4,
        consumedFloor: 0,
        entries:
          ledgerState === 'unresolved'
            ? [
                {
                  nonce: NEXT_NONCE,
                  txHash: 'deadbeef',
                  expiresAt: NOW + TX_EXPIRY_MS,
                  kind: 14,
                  intent: 'order:ETH',
                  owner: null,
                },
              ]
            : [],
        recovered:
          ledgerState === 'quarantined'
            ? [
                {
                  recoveryId: '42:deadbeef',
                  kind: 14,
                  intent: 'order:ETH',
                  txHash: 'deadbeef',
                  outcome: 'unknown',
                  evidence: 'rest-advance',
                },
              ]
            : [],
      });
      await deps.diskCache.setItem(ledgerKey, ledger);

      const result = await provider.prepareTradingWallet();

      expect(result.ready).toBe(false);
      expect(result.error).toMatch(/unresolved|UNKNOWN/u);
      expect(
        calls
          .filter((call) => call.function === '_createClient')
          .map((call) => call.params[3]),
      ).not.toContain(19);
      expect(await deps.diskCache.getItem(ledgerKey)).toBe(ledger);
      expect(client.sendTx).not.toHaveBeenCalled();
    },
  );

  it('recreates registration plaintext when the durable nonce floor exceeds the probe seed', async () => {
    const { provider, client, bridge, calls, deps, accountSigner, address } =
      buildProvider({ storedKeyIndices: [] });
    vi.spyOn(bridge, 'createClient').mockImplementation(async (params) => ({
      ...(await bridge.execute({
        function: '_createClient',
        params: [
          params.chainId,
          params.accountIndex,
          params.nonce,
          params.apiKeyIndex,
        ],
      })),
      body: `registration nonce=${String(params.nonce)}`,
    }));
    await deps.diskCache.setItem(
      'lighterNonceLedger:testnet:28:7',
      JSON.stringify({
        version: 4,
        consumedFloor: NEXT_NONCE + 1,
        entries: [],
        recovered: [],
      }),
    );

    expect(await provider.prepareTradingWallet()).toStrictEqual({
      ready: true,
    });

    expect(
      calls
        .filter((call) => call.function === '_createClient')
        .map((call) => call.params[2]),
    ).toStrictEqual([NEXT_NONCE, NEXT_NONCE + 1]);
    expect(accountSigner.signPersonalMessage).toHaveBeenCalledWith(
      address,
      `registration nonce=${String(NEXT_NONCE + 1)}`,
    );
    expect(
      calls.find((call) => call.function === '_signChangePubKey')?.params[2],
    ).toBe(NEXT_NONCE + 1);
    expect(client.sendTx).toHaveBeenCalledTimes(1);
  });

  it('refuses a changed key during nonce-adjusted registration preparation', async () => {
    const { provider, client, bridge, deps, accountSigner } = buildProvider({
      storedKeyIndices: [],
    });
    vi.spyOn(bridge, 'createClient').mockImplementation(async (params) => ({
      ...(await bridge.execute({
        function: '_createClient',
        params: [
          params.chainId,
          params.accountIndex,
          params.nonce,
          params.apiKeyIndex,
        ],
      })),
      pk: params.nonce === NEXT_NONCE ? '9c'.repeat(40) : 'ab'.repeat(40),
    }));
    await deps.diskCache.setItem(
      'lighterNonceLedger:testnet:28:7',
      JSON.stringify({
        version: 4,
        consumedFloor: NEXT_NONCE + 1,
        entries: [],
        recovered: [],
      }),
    );

    expect(await provider.prepareTradingWallet()).toStrictEqual({
      ready: false,
      error: 'Lighter signer identity changed during registration preparation',
    });

    expect(accountSigner.signPersonalMessage).not.toHaveBeenCalled();
    expect(client.sendTx).not.toHaveBeenCalled();
  });

  it.each(['wallet-recovery', 'storage-only'] as const)(
    'refuses repeated slot allocation with %s discovery after key loss',
    async (discovery) => {
      const { provider, client, bridge, calls } = buildProvider({
        storedKeyIndices: [],
      });
      if (discovery === 'wallet-recovery') {
        Object.assign(bridge, {
          getRecoverableKeyIndices: vi.fn().mockResolvedValue([]),
        });
      }
      client.getApiKeys.mockResolvedValue({
        code: 200,
        apiKeys: [{ apiKeyIndex: 7, publicKey: 'ab'.repeat(40) }],
      });

      const result = await provider.prepareTradingWallet();

      expect(result.ready).toBe(false);
      expect(result.error).toContain('No recoverable Lighter trading key');
      expect(client.sendTx).not.toHaveBeenCalled();
      expect(calls).toStrictEqual([]);
    },
  );

  it('reuses an occupied recoverable slot before a free preferred slot', async () => {
    const { provider, client, bridge, calls } = buildProvider({
      storedKeyIndices: [],
    });
    Object.assign(bridge, {
      getRecoverableKeyIndices: vi.fn().mockResolvedValue([7, 19]),
    });
    client.getApiKeys.mockResolvedValue({
      code: 200,
      apiKeys: [{ apiKeyIndex: 19, publicKey: '9c'.repeat(40) }],
    });

    const result = await provider.prepareTradingWallet();

    expect(result).toStrictEqual({ ready: true });
    expect(
      calls
        .filter((call) => call.function === '_createClient')
        .map((call) => call.params[3]),
    ).toStrictEqual([19]);
    expect(client.sendTx).not.toHaveBeenCalled();
  });

  it('binds bridge discovery and client creation to the Core wallet address', async () => {
    const { provider, bridge, address } = buildProvider({
      storedKeyIndices: [],
    });
    const discover = vi.fn().mockResolvedValue([]);
    Object.assign(bridge, { getRecoverableKeyIndices: discover });
    const createClient = vi.spyOn(bridge, 'createClient');

    await provider.prepareTradingWallet();

    expect(discover).toHaveBeenCalledWith(
      expect.objectContaining({ walletAddress: address.toLowerCase() }),
    );
    expect(createClient).toHaveBeenCalledWith(
      expect.objectContaining({ walletAddress: address.toLowerCase() }),
    );
  });

  it('refuses unrequested recoverable slots before creating a client', async () => {
    const { provider, client, bridge, calls } = buildProvider({
      storedKeyIndices: [],
    });
    Object.assign(bridge, {
      getRecoverableKeyIndices: vi.fn().mockResolvedValue([255]),
    });

    const result = await provider.prepareTradingWallet();

    expect(result).toMatchObject({
      ready: false,
      error: 'Lighter signer returned an unrequested key slot',
    });
    expect(calls).toStrictEqual([]);
    expect(client.sendTx).not.toHaveBeenCalled();
  });

  it('waits for the registered public key before reporting trading ready', async () => {
    vi.useFakeTimers();
    const { provider, client } = buildProvider({ storedKeyIndices: [] });
    client.sendTx.mockImplementationOnce(async () => {
      client.getApiKeys
        .mockResolvedValueOnce({ code: 200, apiKeys: [] })
        .mockResolvedValue({
          code: 200,
          apiKeys: [{ apiKeyIndex: 7, publicKey: '9c'.repeat(40) }],
        });
      return { code: 200, txHash: '0xsent' };
    });
    let ready = false;
    const setup = provider.prepareTradingWallet().then((result) => {
      ready = result.ready;
      return result;
    });
    await vi.advanceTimersByTimeAsync(0);

    expect(ready).toBe(false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await setup).toStrictEqual({ ready: true });
    expect(client.sendTx).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('skips a replaced local key and registers only in an unused slot', async () => {
    const { provider, client, calls } = buildProvider({
      storedKeyIndices: [7],
    });
    client.getApiKeys.mockResolvedValue({
      code: 200,
      apiKeys: [{ apiKeyIndex: 7, publicKey: 'ab'.repeat(40) }],
    });

    const result = await provider.prepareTradingWallet();

    expect(result).toStrictEqual({ ready: true });
    const creates = calls.filter((call) => call.function === '_createClient');
    expect(creates[0].params[3]).toBe(7);
    expect(creates[1].params[3]).not.toBe(7);
    expect(client.sendTx).toHaveBeenCalledTimes(1);
  });

  it('keeps an invisible accepted registration on its original slot after provider restart', async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const first = buildProvider({ storedKeyIndices: [7] });
    const occupied = [{ apiKeyIndex: 7, publicKey: 'ab'.repeat(40) }];
    first.client.getApiKeys.mockResolvedValue({ code: 200, apiKeys: occupied });
    first.client.sendTx.mockResolvedValue({ code: 200, txHash: '0xsent' });
    const original = first.provider.prepareTradingWallet();
    await vi.advanceTimersByTimeAsync(11000);
    const pendingResult1 = await original;
    expect(pendingResult1.ready).toBe(false);
    expect(pendingResult1.error).toContain('registration is still pending');
    const registration = first.calls.find(
      (call) => call.function === '_signChangePubKey',
    );
    if (!registration) {
      throw new Error('Expected accepted registration');
    }
    const originalSlot = Number(registration.params[3]);
    expect(originalSlot).not.toBe(7);
    expect(first.client.sendTx).toHaveBeenCalledTimes(1);
    const pendingKey = `lighterKeyRegistration:testnet:${first.address.toLowerCase()}:28`;
    const pendingBytes = await first.deps.diskCache.getItem(pendingKey);
    expect(JSON.parse(pendingBytes ?? '')).toMatchObject({
      apiKeyIndex: originalSlot,
      accepted: true,
      txHash: 'dddd000000000001',
      nonce: 42,
    });
    await first.provider.disconnect();

    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const restarted = buildProvider({
      storedKeyIndices: [7],
      infrastructure: first.deps,
    });
    Object.assign(restarted.bridge, {
      getStoredKeyIndices: vi.fn(
        async ({ apiKeyIndices }: { apiKeyIndices: number[] }) =>
          [7, originalSlot].filter((slot) => apiKeyIndices.includes(slot)),
      ),
    });
    restarted.client.getApiKeys.mockResolvedValue({
      code: 200,
      apiKeys: occupied,
    });
    restarted.client.sendTx.mockResolvedValue({ code: 200, txHash: '0xsent' });
    const retry = restarted.provider.prepareTradingWallet();
    await vi.advanceTimersByTimeAsync(11000);
    const pendingResult2 = await retry;
    expect(pendingResult2.ready).toBe(false);
    expect(pendingResult2.error).toContain('registration is still pending');
    expect(restarted.client.sendTx).not.toHaveBeenCalled();
    expect(
      restarted.calls.filter((call) => call.function === '_signChangePubKey'),
    ).toStrictEqual([]);

    vi.spyOn(Date, 'now').mockReturnValue(NOW + TX_EXPIRY_MS + 30001);
    const pendingResult3 = await restarted.provider.prepareTradingWallet();
    expect(pendingResult3.ready).toBe(false);
    expect(pendingResult3.error).toContain('registration is still pending');
    expect(await first.deps.diskCache.getItem(pendingKey)).toBe(pendingBytes);
    expect(restarted.client.sendTx).not.toHaveBeenCalled();

    restarted.client.getApiKeys.mockResolvedValue({
      code: 200,
      apiKeys: [
        ...occupied,
        { apiKeyIndex: originalSlot, publicKey: '9c'.repeat(40) },
      ],
    });
    expect(await restarted.provider.prepareTradingWallet()).toStrictEqual({
      ready: true,
    });
    expect(
      vi.mocked(restarted.bridge).createClient.mock.lastCall,
    ).toStrictEqual([expect.objectContaining({ apiKeyIndex: originalSlot })]);
    expect(restarted.client.sendTx).not.toHaveBeenCalled();
    expect(restarted.accountSigner.signPersonalMessage).not.toHaveBeenCalled();
    expect(await first.deps.diskCache.getItem(pendingKey)).toBeNull();
    await restarted.provider.disconnect();
  });

  it.each(['pending-storage', 'ledger-storage'] as const)(
    'does not dispatch a registration when %s fails',
    async (failure) => {
      const built = buildProvider({ storedKeyIndices: [] });
      const setItem = vi
        .spyOn(built.deps.diskCache, 'setItem')
        .getMockImplementation();
      if (!setItem) {
        throw new Error('Missing storage writer');
      }
      vi.spyOn(built.deps.diskCache, 'setItem').mockImplementation(
        async (key, value) => {
          if (
            key.startsWith(
              failure === 'pending-storage'
                ? 'lighterKeyRegistration:'
                : 'lighterNonceLedger:',
            )
          ) {
            throw new Error('Storage unavailable');
          }
          return setItem(key, value);
        },
      );
      expect(await built.provider.prepareTradingWallet()).toMatchObject({
        ready: false,
      });
      expect(built.client.sendTx).not.toHaveBeenCalled();
      expect(
        await built.deps.diskCache.getItem(
          `lighterKeyRegistration:testnet:${built.address.toLowerCase()}:28`,
        ),
      ).toBeNull();
      await built.provider.disconnect();
    },
  );

  it.each([
    'failed',
    'expired-absent',
    'pending',
    'executed',
    'foreign',
  ] as const)(
    'reconciles an uncertain registration through exact %s evidence before retry',
    async (outcome) => {
      const first = buildProvider({ storedKeyIndices: [] });
      first.client.sendTx.mockRejectedValue(new Error('Response lost'));
      expect(await first.provider.prepareTradingWallet()).toMatchObject({
        ready: false,
      });
      const pendingKey = `lighterKeyRegistration:testnet:${first.address.toLowerCase()}:28`;
      const before = await first.deps.diskCache.getItem(pendingKey);
      expect(JSON.parse(before ?? '')).toMatchObject({
        accepted: false,
        apiKeyIndex: 7,
      });
      await first.provider.disconnect();
      const restarted = buildProvider({
        storedKeyIndices: [7],
        infrastructure: first.deps,
      });
      restarted.client.getTx.mockResolvedValue(
        outcome === 'expired-absent'
          ? null
          : {
              code: 200,
              hash: 'dddd000000000001',
              accountIndex: outcome === 'foreign' ? 29 : 28,
              apiKeyIndex: 7,
              nonce: 42,
              status: {
                failed: 0,
                executed: 2,
                pending: 1,
                foreign: 1,
                'expired-absent': 1,
              }[outcome],
            },
      );
      vi.spyOn(Date, 'now').mockReturnValue(NOW + TX_EXPIRY_MS + 30001);
      const retry = await restarted.provider.prepareTradingWallet();
      const canRetry = outcome === 'failed' || outcome === 'expired-absent';
      expect(retry.ready).toBe(canRetry);
      expect(restarted.client.sendTx).toHaveBeenCalledTimes(canRetry ? 1 : 0);
      const expectedBytes =
        outcome === 'executed'
          ? JSON.stringify({
              ...(JSON.parse(before ?? '') as Record<string, unknown>),
              accepted: true,
            })
          : before;
      expect(await first.deps.diskCache.getItem(pendingKey)).toBe(
        canRetry ? null : expectedBytes,
      );
      expect(
        restarted.calls.filter((call) => call.function === '_signChangePubKey'),
      ).toHaveLength(canRetry ? 1 : 0);
      await restarted.provider.disconnect();
    },
  );

  it('retains observed execution before an expired absent lookup across another restart', async () => {
    const first = buildProvider({ storedKeyIndices: [] });
    first.client.sendTx.mockRejectedValue(new Error('Response lost'));
    expect(await first.provider.prepareTradingWallet()).toMatchObject({
      ready: false,
    });
    const pendingKey = `lighterKeyRegistration:testnet:${first.address.toLowerCase()}:28`;
    await first.provider.disconnect();
    const observed = buildProvider({
      storedKeyIndices: [7],
      infrastructure: first.deps,
    });
    observed.client.getTx.mockResolvedValue({
      code: 200,
      hash: 'dddd000000000001',
      accountIndex: 28,
      apiKeyIndex: 7,
      nonce: 42,
      status: 2,
    });
    expect(await observed.provider.prepareTradingWallet()).toMatchObject({
      ready: false,
    });
    expect(observed.client.sendTx).not.toHaveBeenCalled();
    expect(
      JSON.parse((await first.deps.diskCache.getItem(pendingKey)) ?? ''),
    ).toMatchObject({ accepted: true });
    await observed.provider.disconnect();
    vi.spyOn(Date, 'now').mockReturnValue(NOW + TX_EXPIRY_MS + 30001);
    const absent = buildProvider({
      storedKeyIndices: [7],
      infrastructure: first.deps,
    });
    absent.client.getTx.mockResolvedValue(null);
    expect(await absent.provider.prepareTradingWallet()).toMatchObject({
      ready: false,
    });
    expect(absent.client.sendTx).not.toHaveBeenCalled();
    expect(
      absent.calls.filter((call) => call.function === '_signChangePubKey'),
    ).toStrictEqual([]);
    expect(
      JSON.parse((await first.deps.diskCache.getItem(pendingKey)) ?? ''),
    ).toMatchObject({
      accepted: true,
      apiKeyIndex: 7,
      txHash: 'dddd000000000001',
      nonce: 42,
    });
    await absent.provider.disconnect();
  });

  it.each(['hash', 'expiry'] as const)(
    'preserves the existing legacy dispatch refusal for omitted %s and the discovery identity guard',
    async (missing) => {
      const legacy = buildProvider();
      const discovery = buildProvider({ storedKeyIndices: [] });
      for (const built of [legacy, discovery]) {
        const execute = vi.spyOn(built.bridge, 'execute');
        const sign = execute.getMockImplementation();
        if (!sign) {
          throw new Error('Missing signer fixture');
        }
        execute.mockImplementation(
          async <Operation extends LighterSignerOperation>(
            call: LighterWasmCall<Operation>,
          ): Promise<LighterSignerResult<Operation>> => {
            if (call.function === '_signChangePubKey') {
              return {
                txInfo: JSON.stringify({
                  changePubKey: true,
                  Nonce: NEXT_NONCE,
                  ...(missing === 'expiry'
                    ? {}
                    : { ExpiredAt: NOW + TX_EXPIRY_MS }),
                }),
                ...(missing === 'hash' ? {} : { txHash: 'dddd000000000001' }),
              } as LighterSignerResult<Operation>;
            }
            return sign(call);
          },
        );
      }
      expect(await legacy.provider.prepareTradingWallet()).toStrictEqual({
        ready: false,
        error:
          'Lighter dispatch refused: the signing result did not provide a complete transaction identity (hash + expiry)',
      });
      expect(legacy.client.sendTx).not.toHaveBeenCalled();
      expect(await discovery.provider.prepareTradingWallet()).toMatchObject({
        ready: false,
      });
      expect(discovery.client.sendTx).not.toHaveBeenCalled();
      await legacy.provider.disconnect();
      await discovery.provider.disconnect();
    },
  );

  it('preserves pending registration bytes when its local signer key changes', async () => {
    vi.useFakeTimers();
    const first = buildProvider({ storedKeyIndices: [] });
    first.client.sendTx.mockResolvedValue({ code: 200, txHash: '0xsent' });
    const setup = first.provider.prepareTradingWallet();
    await vi.advanceTimersByTimeAsync(11000);
    expect(await setup).toMatchObject({ ready: false });
    const key = `lighterKeyRegistration:testnet:${first.address.toLowerCase()}:28`;
    const before = await first.deps.diskCache.getItem(key);
    await first.provider.disconnect();
    const restarted = buildProvider({
      storedKeyIndices: [7],
      infrastructure: first.deps,
    });
    vi.spyOn(restarted.bridge, 'createClient').mockResolvedValue({
      success: true,
      pk: 'ab'.repeat(40),
      pubKeySuccess: true,
      body: CHANGE_PUB_KEY_BODY,
    });
    const pendingResult4 = await restarted.provider.prepareTradingWallet();
    expect(pendingResult4.ready).toBe(false);
    expect(pendingResult4.error).toContain('different local key');
    expect(await first.deps.diskCache.getItem(key)).toBe(before);
    expect(restarted.client.sendTx).not.toHaveBeenCalled();
    await restarted.provider.disconnect();
  });

  it('serializes concurrent provider setup around an invisible accepted registration', async () => {
    vi.useFakeTimers();
    const first = buildProvider({ storedKeyIndices: [] });
    first.client.sendTx.mockResolvedValue({ code: 200, txHash: '0xsent' });
    const second = buildProvider({
      storedKeyIndices: [],
      infrastructure: first.deps,
    });
    second.client.sendTx.mockResolvedValue({ code: 200, txHash: '0xsent' });
    const a = first.provider.prepareTradingWallet();
    const b = second.provider.prepareTradingWallet();
    await vi.advanceTimersByTimeAsync(11000);
    const pendingResult5 = await a;
    expect(pendingResult5.ready).toBe(false);
    expect(pendingResult5.error).toContain('registration is still pending');
    const pendingResult6 = await b;
    expect(pendingResult6.ready).toBe(false);
    expect(pendingResult6.error).toContain('registration is still pending');
    expect(
      first.client.sendTx.mock.calls.length +
        second.client.sendTx.mock.calls.length,
    ).toBe(1);
    expect(
      [...first.calls, ...second.calls].filter(
        (call) => call.function === '_signChangePubKey',
      ),
    ).toHaveLength(1);
    await first.provider.disconnect();
    await second.provider.disconnect();
  });

  it('stops waiting when accepted key registration remains invisible', async () => {
    vi.useFakeTimers();
    const { provider, client } = buildProvider({ storedKeyIndices: [] });
    client.sendTx.mockResolvedValue({ code: 200, txHash: '0xsent' });
    const setup = provider.prepareTradingWallet();

    await vi.advanceTimersByTimeAsync(11000);

    const result = await setup;
    expect(result.ready).toBe(false);
    expect(result.error).toContain('registration is still pending');
    expect(client.sendTx).toHaveBeenCalledTimes(1);
  });

  it('refuses a different key becoming visible during registration', async () => {
    const { provider, client } = buildProvider({ storedKeyIndices: [] });
    client.sendTx.mockImplementation(async () => {
      client.getApiKeys.mockResolvedValue({
        code: 200,
        apiKeys: [{ apiKeyIndex: 7, publicKey: 'ab'.repeat(40) }],
      });
      return { code: 200, txHash: '0xsent' };
    });

    const result = await provider.prepareTradingWallet();

    expect(result).toMatchObject({
      ready: false,
      error: 'Lighter trading key changed during registration',
    });
    expect(client.sendTx).toHaveBeenCalledTimes(1);
  });

  it('bounds a stalled registration-visibility read by the wall deadline', async () => {
    vi.useFakeTimers();
    const { provider, client } = buildProvider({ storedKeyIndices: [] });
    client.sendTx.mockImplementation(async () => {
      client.getApiKeys.mockImplementation(() => new Promise(() => undefined));
      return { code: 200, txHash: '0xsent' };
    });
    const setup = provider.prepareTradingWallet();

    await vi.advanceTimersByTimeAsync(11000);
    const result = await setup;

    expect(result.ready).toBe(false);
    expect(result.error).toContain('registration is still pending');
    expect(client.sendTx).toHaveBeenCalledTimes(1);
    expect(client.getApiKeys).toHaveBeenCalledTimes(3);
  });

  it('abandons registration visibility when the selected wallet changes', async () => {
    const { provider, client, selectAccount } = buildProvider({
      storedKeyIndices: [],
    });
    client.sendTx.mockImplementation(async () => {
      client.getApiKeys.mockImplementation(async () => {
        selectAccount(OTHER_MAIN_ADDRESS);
        return { code: 200, apiKeys: [] };
      });
      return { code: 200, txHash: '0xsent' };
    });

    const result = await provider.prepareTradingWallet();

    expect(result.ready).toBe(false);
    expect(result.error).toBe(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE);
    expect(client.sendTx).toHaveBeenCalledTimes(1);
  });

  it('fails without signing or replacing any key when every slot is occupied', async () => {
    const { provider, client, accountSigner, calls } = buildProvider({
      storedKeyIndices: [],
    });
    client.getApiKeys.mockResolvedValue({
      code: 200,
      apiKeys: Array.from({ length: 253 }, (_, index) => ({
        apiKeyIndex: index + 2,
        publicKey: 'ab'.repeat(40),
      })),
    });

    const result = await provider.prepareTradingWallet();

    expect(result.ready).toBe(false);
    expect(result.error).toContain('No available Lighter trading key slot');
    expect(calls).toStrictEqual([]);
    expect(accountSigner.signPersonalMessage).not.toHaveBeenCalled();
    expect(client.sendTx).not.toHaveBeenCalled();
  });

  it('reports NO_ACCOUNT_SELECTED without registering or logging when no account is selected', async () => {
    const { provider, accountSigner, client, calls, deps, deselectAccount } =
      buildProvider();
    deselectAccount();
    const loggerError = vi.spyOn(deps.logger, 'error');

    const result = await provider.prepareTradingWallet();

    expect(result).toStrictEqual({
      ready: false,
      error: PERPS_ERROR_CODES.NO_ACCOUNT_SELECTED,
    });
    expect(calls).toStrictEqual([]);
    expect(accountSigner.signPersonalMessage).not.toHaveBeenCalled();
    expect(client.sendTx).not.toHaveBeenCalled();
    expect(loggerError).not.toHaveBeenCalled();
  });

  it.each([
    [
      'the provider disconnects',
      async ({ provider }: BuiltProvider): Promise<void> => {
        await provider.disconnect();
      },
    ],
    [
      'the wallet switches accounts',
      async ({ selectAccount }: BuiltProvider): Promise<void> => {
        selectAccount(OTHER_MAIN_ADDRESS);
      },
    ],
    [
      'the wallet deselects its account',
      async ({ deselectAccount }: BuiltProvider): Promise<void> => {
        deselectAccount();
      },
    ],
  ])(
    'reports a registration cancelled because %s as a stale provider without logging',
    async (_cause, cancelSession) => {
      const built = buildProvider();
      const { provider, accountSigner, client, deps } = built;
      accountSigner.signPersonalMessage.mockImplementation(async () => {
        await cancelSession(built);
        return MAIN_SIGNATURE;
      });
      const loggerError = vi.spyOn(deps.logger, 'error');

      const result = await provider.prepareTradingWallet();

      expect(result).toStrictEqual({
        ready: false,
        error: PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE,
      });
      expect(client.sendTx).not.toHaveBeenCalled();
      expect(loggerError).not.toHaveBeenCalled();
    },
  );

  it('reports a read-only provider (no signer bridge) as ready without logging', async () => {
    const { provider, accountSigner, client, deps } = buildProvider({
      withoutBridge: true,
    });
    const loggerError = vi.spyOn(deps.logger, 'error');

    const result = await provider.prepareTradingWallet();

    expect(result).toStrictEqual({ ready: true });
    expect(accountSigner.signPersonalMessage).not.toHaveBeenCalled();
    expect(client.sendTx).not.toHaveBeenCalled();
    expect(loggerError).not.toHaveBeenCalled();
  });

  it('reports NO_ACCOUNT_SELECTED for a read-only provider (no signer bridge) with no account selected', async () => {
    const { provider, deselectAccount, deps } = buildProvider({
      withoutBridge: true,
    });
    deselectAccount();
    const loggerError = vi.spyOn(deps.logger, 'error');

    const result = await provider.prepareTradingWallet();

    expect(result).toStrictEqual({
      ready: false,
      error: PERPS_ERROR_CODES.NO_ACCOUNT_SELECTED,
    });
    expect(loggerError).not.toHaveBeenCalled();
  });

  it('reports KEYRING_LOCKED when the signer locks once the venue key is registered', async () => {
    let signerReady = true;
    const { provider, accountSigner, client, deps } = buildProvider({
      isReady: () => signerReady,
    });
    accountSigner.signPersonalMessage.mockImplementation(async () => {
      signerReady = false;
      return MAIN_SIGNATURE;
    });
    const loggerError = vi.spyOn(deps.logger, 'error');

    const result = await provider.prepareTradingWallet();

    expect(client.sendTx.mock.calls).toStrictEqual([CHANGE_PUB_KEY_TX]);
    expect(result).toStrictEqual({
      ready: false,
      error: PERPS_ERROR_CODES.KEYRING_LOCKED,
    });
    expect(loggerError).not.toHaveBeenCalled();
  });

  it('reports KEYRING_LOCKED without logging when the host rejects as locked while still reporting ready', async () => {
    const { provider, accountSigner, client, deps } = buildProvider();
    accountSigner.signPersonalMessage.mockRejectedValue(
      new Error('Signing failed', {
        cause: new Error(PERPS_ERROR_CODES.KEYRING_LOCKED),
      }),
    );
    const loggerError = vi.spyOn(deps.logger, 'error');

    const result = await provider.prepareTradingWallet();

    expect(result).toStrictEqual({
      ready: false,
      error: PERPS_ERROR_CODES.KEYRING_LOCKED,
    });
    expect(client.sendTx).not.toHaveBeenCalled();
    expect(loggerError).not.toHaveBeenCalled();
  });

  it('reports KEYRING_LOCKED without logging when the signer locked after signing and the submission fails', async () => {
    let signerReady = true;
    const { provider, accountSigner, client, deps } = buildProvider({
      isReady: () => signerReady,
    });
    // The signature succeeds; the lock and the failure come after it.
    accountSigner.signPersonalMessage.mockImplementation(async () => {
      signerReady = false;
      return MAIN_SIGNATURE;
    });
    client.sendTx.mockRejectedValue(new Error('venue unavailable'));
    const loggerError = vi.spyOn(deps.logger, 'error');

    const result = await provider.prepareTradingWallet();

    expect(client.sendTx.mock.calls).toStrictEqual([CHANGE_PUB_KEY_TX]);
    expect(result).toStrictEqual({
      ready: false,
      error: PERPS_ERROR_CODES.KEYRING_LOCKED,
    });
    expect(loggerError).not.toHaveBeenCalled();
  });

  it('registers on the next preparation after the account signer locked during registration', async () => {
    let signerReady = true;
    const { provider, address, accountSigner, client, deps } = buildProvider({
      isReady: () => signerReady,
    });
    // The host's signer locks while signing and throws its own error.
    accountSigner.signPersonalMessage.mockImplementationOnce(async () => {
      signerReady = false;
      throw new Error('Wallet is locked');
    });
    const loggerError = vi.spyOn(deps.logger, 'error');

    const lockedResult = await provider.prepareTradingWallet();
    signerReady = true;
    const retriedResult = await provider.prepareTradingWallet();

    expect(lockedResult).toStrictEqual({
      ready: false,
      error: PERPS_ERROR_CODES.KEYRING_LOCKED,
    });
    expect(retriedResult).toStrictEqual({ ready: true });
    expect(accountSigner.signPersonalMessage.mock.calls).toStrictEqual([
      [address, CHANGE_PUB_KEY_BODY],
      [address, CHANGE_PUB_KEY_BODY],
    ]);
    expect(client.sendTx.mock.calls).toStrictEqual([CHANGE_PUB_KEY_TX]);
    expect(loggerError).not.toHaveBeenCalled();
  });
});

describe('LighterProvider replacing a slot with a locally generated key', () => {
  beforeEach(pinClock);
  afterEach(() => vi.useRealTimers());

  type ReplaceableKeyHook = NonNullable<
    LighterSignerBridge['getReplaceableKeyIndices']
  >;
  const OLD_KEY = 'ab'.repeat(40);
  const NEW_KEY = '9c'.repeat(40);
  const PENDING_KEY_PREFIX = 'lighterKeyRegistration:testnet:';

  /**
   * A provider whose bridge recovers nothing and lists the slots holding
   * `OLD_KEY` as replaceable, against a venue shared by every provider.
   *
   * @param venue - Slot to public key, shared across providers.
   * @param options - Overrides.
   * @param options.publicKey - The bridge's new local key.
   * @param options.infrastructure - Shared storage, for a second provider.
   * @returns The built provider.
   */
  function buildReplacingProvider(
    venue: Map<number, string>,
    options: {
      publicKey?: string;
      infrastructure?: ReturnType<typeof createMockInfrastructure>;
    } = {},
  ): BuiltProvider & { getReplaceableKeyIndices: Mock<ReplaceableKeyHook> } {
    const publicKey = options.publicKey ?? NEW_KEY;
    const built = buildProvider({
      storedKeyIndices: [],
      infrastructure: options.infrastructure,
    });
    const getReplaceableKeyIndices = vi.fn<ReplaceableKeyHook>(
      async ({ apiKeys }) =>
        apiKeys
          .filter((key) => key.publicKey === OLD_KEY)
          .map((key) => key.apiKeyIndex),
    );
    Object.assign(built.bridge, {
      getRecoverableKeyIndices: vi.fn().mockResolvedValue([]),
      getReplaceableKeyIndices,
    });
    vi.spyOn(built.bridge, 'createClient').mockImplementation(
      async (params) => ({
        ...(await built.bridge.execute({
          function: '_createClient',
          params: [
            params.chainId,
            params.accountIndex,
            params.nonce,
            params.apiKeyIndex,
          ],
        })),
        pk: publicKey,
      }),
    );
    built.client.getApiKeys.mockImplementation(async () => ({
      code: 200,
      apiKeys: [...venue].map(([apiKeyIndex, key]) => ({
        apiKeyIndex,
        publicKey: key,
      })),
    }));
    built.client.sendTx.mockImplementation(async () => {
      const registration = built.calls
        .filter((call) => call.function === '_signChangePubKey')
        .at(-1);
      venue.set(Number(registration?.params[3]), publicKey);
      return { code: 200, txHash: '0xsent' };
    });
    return { ...built, getReplaceableKeyIndices };
  }

  const registrations = (calls: LighterWasmCall[]): number[][] =>
    calls
      .filter((call) => call.function === '_signChangePubKey')
      .map((call) => [Number(call.params[3]), Number(call.params[2])]);

  it('registers the new key into a listed slot through the pending record', async () => {
    const venue = new Map([[API_KEY_INDEX, OLD_KEY]]);
    const built = buildReplacingProvider(venue);
    const setItem = vi.spyOn(built.deps.diskCache, 'setItem');

    expect(await built.provider.prepareTradingWallet()).toStrictEqual({
      ready: true,
    });

    expect(built.getReplaceableKeyIndices).toHaveBeenCalledWith({
      chainId: expect.any(Number),
      accountIndex: ACCOUNT_INDEX,
      apiKeys: [{ apiKeyIndex: API_KEY_INDEX, publicKey: OLD_KEY }],
      walletAddress: built.address.toLowerCase(),
    });
    expect(registrations(built.calls)).toStrictEqual([
      [API_KEY_INDEX, NEXT_NONCE],
    ]);
    expect(venue.get(API_KEY_INDEX)).toBe(NEW_KEY);
    const pendingWrites = setItem.mock.calls
      .filter(([key]) => key.startsWith(PENDING_KEY_PREFIX))
      .map(([, value]): unknown => JSON.parse(value));
    expect(pendingWrites[0]).toMatchObject({
      apiKeyIndex: API_KEY_INDEX,
      publicKey: NEW_KEY,
      nonce: NEXT_NONCE,
      replacedPublicKey: OLD_KEY,
    });
    expect(
      await built.deps.diskCache.getItem(
        `${PENDING_KEY_PREFIX}${built.address.toLowerCase()}:${ACCOUNT_INDEX}`,
      ),
    ).toBeNull();
  });

  it('takes a free slot when nothing is recoverable or replaceable', async () => {
    const venue = new Map([[API_KEY_INDEX, 'ef'.repeat(40)]]);
    const built = buildReplacingProvider(venue);

    expect(await built.provider.prepareTradingWallet()).toStrictEqual({
      ready: true,
    });

    const [[slot]] = registrations(built.calls);
    expect(slot).not.toBe(API_KEY_INDEX);
    expect(venue.get(API_KEY_INDEX)).toBe('ef'.repeat(40));
  });

  it('refuses a replaceable slot that holds no key', async () => {
    const built = buildReplacingProvider(new Map());
    built.getReplaceableKeyIndices.mockResolvedValue([19]);

    const result = await built.provider.prepareTradingWallet();

    expect(result.ready).toBe(false);
    expect(result.error).toContain('replaceable key slot that holds no key');
    expect(built.calls).toStrictEqual([]);
    expect(built.client.sendTx).not.toHaveBeenCalled();
  });

  it('waits while the venue still shows the replaced key', async () => {
    vi.useFakeTimers();
    const venue = new Map([[API_KEY_INDEX, OLD_KEY]]);
    const built = buildReplacingProvider(venue);
    built.client.sendTx.mockImplementation(async () => {
      setTimeout(() => venue.set(API_KEY_INDEX, NEW_KEY), 1000);
      return { code: 200, txHash: '0xsent' };
    });

    const setup = built.provider.prepareTradingWallet();
    await vi.advanceTimersByTimeAsync(3000);

    expect(await setup).toStrictEqual({ ready: true });
    expect(built.client.sendTx).toHaveBeenCalledTimes(1);
  });

  it('keeps an invisible replacement pending across a restart without sending again', async () => {
    vi.useFakeTimers();
    const venue = new Map([[API_KEY_INDEX, OLD_KEY]]);
    const first = buildReplacingProvider(venue);
    first.client.sendTx.mockResolvedValue({ code: 200, txHash: '0xsent' });
    const original = first.provider.prepareTradingWallet();
    await vi.advanceTimersByTimeAsync(11000);
    expect((await original).error).toContain('registration is still pending');
    await first.provider.disconnect();

    const restarted = buildReplacingProvider(venue, {
      infrastructure: first.deps,
    });
    const retry = restarted.provider.prepareTradingWallet();
    await vi.advanceTimersByTimeAsync(11000);
    const retryResult = await retry;

    expect(retryResult.ready).toBe(false);
    expect(retryResult.error).toContain('registration is still pending');
    expect(restarted.client.sendTx).not.toHaveBeenCalled();
    expect(restarted.getReplaceableKeyIndices).not.toHaveBeenCalled();

    venue.set(API_KEY_INDEX, NEW_KEY);
    expect(await restarted.provider.prepareTradingWallet()).toStrictEqual({
      ready: true,
    });
    expect(restarted.client.sendTx).not.toHaveBeenCalled();
    await restarted.provider.disconnect();
  });

  it('replaces the listed key again once the pending replacement failed', async () => {
    vi.useFakeTimers();
    const venue = new Map([[API_KEY_INDEX, OLD_KEY]]);
    const first = buildReplacingProvider(venue);
    first.client.sendTx.mockResolvedValue({ code: 200, txHash: '0xsent' });
    const original = first.provider.prepareTradingWallet();
    await vi.advanceTimersByTimeAsync(11000);
    expect((await original).error).toContain('registration is still pending');
    await first.provider.disconnect();

    const restarted = buildReplacingProvider(venue, {
      infrastructure: first.deps,
    });
    restarted.client.getTx.mockResolvedValue({
      code: 200,
      hash: 'dddd000000000001',
      accountIndex: ACCOUNT_INDEX,
      apiKeyIndex: API_KEY_INDEX,
      nonce: NEXT_NONCE,
      status: 0,
    });

    expect(await restarted.provider.prepareTradingWallet()).toStrictEqual({
      ready: true,
    });
    // The ledger keeps the first dispatch's nonce consumed.
    expect(registrations(restarted.calls)).toStrictEqual([
      [API_KEY_INDEX, NEXT_NONCE + 1],
    ]);
    expect(venue.get(API_KEY_INDEX)).toBe(NEW_KEY);
    await restarted.provider.disconnect();
  });

  it('refuses a pending record with a malformed replaced key', async () => {
    const built = buildReplacingProvider(new Map([[API_KEY_INDEX, OLD_KEY]]));
    await built.deps.diskCache.setItem(
      `${PENDING_KEY_PREFIX}${built.address.toLowerCase()}:${ACCOUNT_INDEX}`,
      JSON.stringify({
        version: 1,
        accountIndex: ACCOUNT_INDEX,
        apiKeyIndex: API_KEY_INDEX,
        publicKey: NEW_KEY,
        txHash: 'dddd000000000001',
        nonce: NEXT_NONCE,
        expiresAt: NOW + TX_EXPIRY_MS,
        accepted: false,
        replacedPublicKey: 'not-a-key',
      }),
    );

    const result = await built.provider.prepareTradingWallet();

    expect(result.ready).toBe(false);
    expect(result.error).toContain('pending key registration is corrupt');
    expect(built.client.sendTx).not.toHaveBeenCalled();
  });

  it('does not ask for replacements when discovery reports an occupied slot', async () => {
    const venue = new Map([[API_KEY_INDEX, NEW_KEY]]);
    const built = buildReplacingProvider(venue);
    Object.assign(built.bridge, {
      getRecoverableKeyIndices: vi.fn().mockResolvedValue([API_KEY_INDEX]),
    });

    expect(await built.provider.prepareTradingWallet()).toStrictEqual({
      ready: true,
    });

    expect(built.getReplaceableKeyIndices).not.toHaveBeenCalled();
    expect(built.client.sendTx).not.toHaveBeenCalled();
  });

  it('signs the replacement above a nonce an earlier write on the slot consumed', async () => {
    const venue = new Map([[API_KEY_INDEX, OLD_KEY]]);
    const built = buildReplacingProvider(venue);
    await built.deps.diskCache.setItem(
      `lighterNonceLedger:testnet:${ACCOUNT_INDEX}:${API_KEY_INDEX}`,
      JSON.stringify({
        version: 4,
        consumedFloor: NEXT_NONCE + 1,
        entries: [],
        recovered: [],
      }),
    );

    expect(await built.provider.prepareTradingWallet()).toStrictEqual({
      ready: true,
    });

    expect(registrations(built.calls)).toStrictEqual([
      [API_KEY_INDEX, NEXT_NONCE + 1],
    ]);
  });

  it('lets exactly one of two concurrent setups replace the same key', async () => {
    const venue = new Map([[API_KEY_INDEX, OLD_KEY]]);
    const first = buildReplacingProvider(venue);
    const second = buildReplacingProvider(venue, {
      publicKey: 'cd'.repeat(40),
      infrastructure: first.deps,
    });

    const results = await Promise.all([
      first.provider.prepareTradingWallet(),
      second.provider.prepareTradingWallet(),
    ]);

    expect(results).toStrictEqual([{ ready: true }, { ready: true }]);
    const all = [...registrations(first.calls), ...registrations(second.calls)];
    expect(all).toHaveLength(2);
    expect(all.filter(([slot]) => slot === API_KEY_INDEX)).toHaveLength(1);
    expect([...venue.values()].sort()).toStrictEqual(
      ['9c'.repeat(40), 'cd'.repeat(40)].sort(),
    );
    await first.provider.disconnect();
    await second.provider.disconnect();
  });

  it('skips a listed slot another device rotated before the nonce was read', async () => {
    const venue = new Map([[API_KEY_INDEX, OLD_KEY]]);
    const built = buildReplacingProvider(venue);
    built.client.getNextNonce
      .mockResolvedValueOnce({ code: 200, nonce: NEXT_NONCE })
      .mockImplementationOnce(async () => {
        venue.set(API_KEY_INDEX, 'ef'.repeat(40));
        return { code: 200, nonce: NEXT_NONCE + 1 };
      });

    expect(await built.provider.prepareTradingWallet()).toStrictEqual({
      ready: true,
    });

    const [[slot]] = registrations(built.calls);
    expect(slot).not.toBe(API_KEY_INDEX);
    expect(venue.get(API_KEY_INDEX)).toBe('ef'.repeat(40));
  });

  it('skips a listed slot another device changed before registration', async () => {
    const venue = new Map([[API_KEY_INDEX, OLD_KEY]]);
    const built = buildReplacingProvider(venue);
    built.getReplaceableKeyIndices.mockImplementation(async () => {
      venue.set(API_KEY_INDEX, 'ef'.repeat(40));
      return [API_KEY_INDEX];
    });

    expect(await built.provider.prepareTradingWallet()).toStrictEqual({
      ready: true,
    });

    const [[slot]] = registrations(built.calls);
    expect(slot).not.toBe(API_KEY_INDEX);
    expect(venue.get(API_KEY_INDEX)).toBe('ef'.repeat(40));
  });
});

describe('LighterProvider with a KeyringController', () => {
  beforeEach(pinClock);

  it('prepares nothing and reports KEYRING_LOCKED while the keyring is locked', async () => {
    const { provider, client, call, calls, deps } = buildProvider({
      keyring: true,
      keyringUnlocked: false,
    });
    const loggerError = vi.spyOn(deps.logger, 'error');

    const result = await provider.prepareTradingWallet();

    expect(result).toStrictEqual({
      ready: false,
      error: PERPS_ERROR_CODES.KEYRING_LOCKED,
    });
    expect(keyringCalls(call)).toStrictEqual(['KeyringController:getState']);
    expect(calls).toStrictEqual([]);
    expect(client.getNextNonce).not.toHaveBeenCalled();
    expect(client.sendTx).not.toHaveBeenCalled();
    expect(loggerError).not.toHaveBeenCalled();
  });

  it('registers the venue key through prepareTradingWallet with a keyring signature', async () => {
    const { provider, address, client, call, calls } = buildProvider({
      keyring: true,
    });

    const result = await provider.prepareTradingWallet();

    expect(result).toStrictEqual({ ready: true });
    // Readiness before and after registration, around the signature of the
    // registration body's UTF-8 bytes, hex-encoded.
    expect(
      call.mock.calls.filter(([action]: string[]) =>
        action.startsWith('KeyringController:'),
      ),
    ).toStrictEqual([
      ['KeyringController:getState'],
      ['KeyringController:getState'],
      [
        'KeyringController:signPersonalMessage',
        {
          from: address,
          data: `0x${Buffer.from(CHANGE_PUB_KEY_BODY, 'utf8').toString('hex')}`,
        },
      ],
      ['KeyringController:getState'],
    ]);
    const changePubKey = calls.find(
      (wasmCall) => wasmCall.function === '_signChangePubKey',
    );
    expect(changePubKey?.params).toStrictEqual([
      ACCOUNT_INDEX,
      MAIN_SIGNATURE,
      NEXT_NONCE,
      API_KEY_INDEX,
    ]);
    expect(client.sendTx.mock.calls).toStrictEqual([CHANGE_PUB_KEY_TX]);
  });
});
