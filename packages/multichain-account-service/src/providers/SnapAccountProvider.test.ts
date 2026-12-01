import { isBip44Account } from '@metamask/account-api';
import type { Bip44Account } from '@metamask/account-api';
import type { TraceCallback, TraceRequest } from '@metamask/controller-utils';
import {
  AccountCreationType,
  assertCreateAccountOptionIsSupported,
  BtcScope,
  KeyringRpcMethod,
  SolScope,
  TrxScope,
} from '@metamask/keyring-api';
import type {
  CreateAccountBip44DeriveIndexOptions,
  CreateAccountBip44DeriveIndexRangeOptions,
  CreateAccountOptions,
  DeleteAccountRequest,
  GetAccountRequest,
} from '@metamask/keyring-api';
import type { EntropySourceId, KeyringAccount } from '@metamask/keyring-api';
import type { KeyringCapabilities } from '@metamask/keyring-api/v2';
import type { KeyringMetadata } from '@metamask/keyring-controller';
import type { InternalAccount } from '@metamask/keyring-internal-api';
import type { JsonRpcRequest, SnapId } from '@metamask/snaps-sdk';
import deepmerge from 'deepmerge';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockedFunction } from 'vitest';

import type { DeepPartial, RootMessenger } from '../../tests/index.js';
import {
  asKeyringAccount,
  getMultichainAccountServiceMessenger,
  getRootMessenger,
  MOCK_HD_ACCOUNT_1,
  MOCK_HD_ACCOUNT_2,
  MockAccountBuilder,
} from '../../tests/index.js';
import { traceFallback } from '../analytics/index.js';
import type { MultichainAccountServiceMessenger } from '../types.js';
import { createSentryError } from '../utils.js';
import { BtcAccountProvider } from './BtcAccountProvider.js';
import type { SnapAccountProviderConfig } from './SnapAccountProvider.js';
import {
  isSnapAccountProvider,
  SnapAccountProvider,
} from './SnapAccountProvider.js';
import { SolAccountProvider } from './SolAccountProvider.js';
import { TrxAccountProvider } from './TrxAccountProvider.js';
import { TimeoutError } from './utils.js';
import { XlmAccountProvider } from './XlmAccountProvider.js';

vi.mock(import('../analytics/index.js'), async (importOriginal) => ({
  ...(await importOriginal()),
  traceFallback: vi.fn(),
}));

const THROTTLED_OPERATION_DELAY_MS = 10;
const TEST_SNAP_ID = 'npm:@metamask/test-snap' as SnapId;
const TEST_ENTROPY_SOURCE = 'test-entropy-source' as EntropySourceId;

class MockSnapAccountProvider extends SnapAccountProvider {
  readonly tracker: {
    startLog: number[];
    endLog: number[];
    activeCount: number;
    maxActiveCount: number;
  };

  capabilities: KeyringCapabilities = {
    scopes: [
      SolScope.Devnet,
      SolScope.Testnet,
      BtcScope.Testnet,
      TrxScope.Shasta,
    ],
    bip44: {
      deriveIndex: true,
    },
  };

  protected readonly v1DiscoveryScopes = [];

  constructor(
    snapId: SnapId,
    messenger: MultichainAccountServiceMessenger,
    config: SnapAccountProviderConfig,
    /* istanbul ignore next */
    trace: TraceCallback = traceFallback,
  ) {
    super(snapId, messenger, config, trace);

    // Tracker to monitor concurrent executions.
    this.tracker = {
      startLog: [],
      endLog: [],
      activeCount: 0,
      maxActiveCount: 0,
    };
  }

  getName(): string {
    return 'Test Provider';
  }

  isAccountCompatible(): boolean {
    return true;
  }

  async discoverAccounts(): Promise<Bip44Account<KeyringAccount>[]> {
    return [];
  }

  async createAccounts(
    options: CreateAccountOptions,
  ): Promise<Bip44Account<KeyringAccount>[]> {
    assertCreateAccountOptionIsSupported(options, [
      `${AccountCreationType.Bip44DeriveIndex}`,
    ]);

    const { tracker } = this;

    return this.withMaxConcurrency(async () => {
      tracker.startLog.push(options.groupIndex);
      tracker.activeCount += 1;
      tracker.maxActiveCount = Math.max(
        tracker.maxActiveCount,
        tracker.activeCount,
      );
      await new Promise((resolve) =>
        setTimeout(resolve, THROTTLED_OPERATION_DELAY_MS),
      );
      tracker.activeCount -= 1;
      tracker.endLog.push(options.groupIndex);
      return [];
    });
  }

  // Expose protected trace method as public for testing
  async trace<ReturnType>(
    request: TraceRequest,
    fn: () => Promise<ReturnType>,
  ): Promise<ReturnType> {
    return super.trace(request, fn);
  }
}

const DEFAULT_TEST_CONFIG: SnapAccountProviderConfig = {
  createAccounts: {
    timeoutMs: 5000,
  },
  discovery: {
    timeoutMs: 2000,
    maxAttempts: 3,
    backOffMs: 1000,
  },
};

// Helper to create a tracked provider that monitors concurrent execution
const setup = ({
  config: configOverride = {},
  messenger = getRootMessenger(),
  accounts = [],
  keyring: keyringOverrides = {},
  capabilities = { scopes: [] },
}: {
  config?: DeepPartial<SnapAccountProviderConfig>;
  messenger?: RootMessenger;
  accounts?: InternalAccount[];
  keyring?: { type?: string; snapId?: SnapId };
  capabilities?: KeyringCapabilities;
} = {}) => {
  const mocks = {
    AccountsController: {
      listMultichainAccounts: vi.fn(),
    },
    ErrorReportingService: {
      captureException: vi.fn(),
    },
    KeyringController: {
      withKeyringV2: vi.fn(),
    },
    SnapController: {
      handleKeyringRequest: {
        getAccount: vi.fn(),
        listAccounts: vi.fn(),
        deleteAccount: vi.fn(),
      },
      handleRequest: vi.fn(),
    },
    SnapAccountService: {
      ensureReady: vi.fn(),
      getCapabilities: vi.fn(),
    },
  };

  messenger.registerActionHandler(
    'AccountsController:listMultichainAccounts',
    mocks.AccountsController.listMultichainAccounts,
  );
  mocks.AccountsController.listMultichainAccounts.mockReturnValue(accounts);

  messenger.registerActionHandler(
    'SnapAccountService:ensureReady',
    mocks.SnapAccountService.ensureReady,
  );
  // Make the platform ready right away (having a resolved promise is enough).
  mocks.SnapAccountService.ensureReady.mockResolvedValue(undefined);

  messenger.registerActionHandler(
    'SnapAccountService:getCapabilities',
    mocks.SnapAccountService.getCapabilities,
  );
  mocks.SnapAccountService.getCapabilities.mockResolvedValue(capabilities);

  messenger.registerActionHandler(
    'SnapController:handleRequest',
    mocks.SnapController.handleRequest,
  );
  mocks.SnapController.handleRequest.mockImplementation(
    async ({ request }: { request: JsonRpcRequest }) => {
      if (request.method === String(KeyringRpcMethod.GetAccount)) {
        return await mocks.SnapController.handleKeyringRequest.getAccount(
          (request as GetAccountRequest).params.id,
        );
      } else if (request.method === String(KeyringRpcMethod.ListAccounts)) {
        return await mocks.SnapController.handleKeyringRequest.listAccounts();
      } else if (request.method === String(KeyringRpcMethod.DeleteAccount)) {
        return await mocks.SnapController.handleKeyringRequest.deleteAccount(
          (request as DeleteAccountRequest).params.id,
        );
      }
      throw new Error(`Unhandled method: ${request.method}`);
    },
  );
  mocks.SnapController.handleKeyringRequest.getAccount.mockImplementation(
    async (id) =>
      accounts.map(asKeyringAccount).find((account) => account.id === id),
  );
  mocks.SnapController.handleKeyringRequest.listAccounts.mockImplementation(
    async () => accounts.map(asKeyringAccount),
  );
  mocks.SnapController.handleKeyringRequest.deleteAccount.mockResolvedValue(
    null,
  );

  const keyring = {
    type: keyringOverrides.type ?? 'snap',
    snapId: keyringOverrides.snapId ?? TEST_SNAP_ID,
    createAccounts: vi.fn(),
    deleteAccount: vi.fn().mockResolvedValue(undefined),
    lookupByAddress: vi
      .fn()
      .mockImplementation((address: string) =>
        accounts.map(asKeyringAccount).find((a) => a.address === address),
      ),
  };
  const metadata = { id: 'mock-keyring-id', name: '' };

  mocks.KeyringController.withKeyringV2.mockImplementation(
    async (selector, operation) => {
      if (selector.filter && !selector.filter(keyring, metadata)) {
        throw new Error('No keyring matches the selector');
      }
      return await operation({ keyring, metadata });
    },
  );
  messenger.registerActionHandler(
    'KeyringController:withKeyringV2',
    mocks.KeyringController.withKeyringV2,
  );

  const serviceMessenger = getMultichainAccountServiceMessenger(messenger);
  const config = deepmerge(
    DEFAULT_TEST_CONFIG,
    configOverride as SnapAccountProviderConfig,
  );
  const provider = new MockSnapAccountProvider(
    TEST_SNAP_ID,
    serviceMessenger,
    config,
  );

  return {
    messenger,
    provider,
    tracker: provider.tracker,
    keyring,
    mocks,
  };
};

describe('SnapAccountProvider', () => {
  describe('constructor default parameters', () => {
    it('creates SolAccountProvider with default trace using 1 parameter', () => {
      const { messenger } = setup();

      const provider = new SolAccountProvider(
        getMultichainAccountServiceMessenger(messenger),
      );
      expect(provider).toBeDefined();
      expect(provider.snapId).toBe(SolAccountProvider.SOLANA_SNAP_ID);
    });

    it('creates SolAccountProvider with default trace using 2 parameters', () => {
      const { messenger } = setup();

      const provider = new SolAccountProvider(
        getMultichainAccountServiceMessenger(messenger),
        undefined,
      );
      expect(provider).toBeDefined();
      expect(provider.snapId).toBe(SolAccountProvider.SOLANA_SNAP_ID);
    });

    it('creates SolAccountProvider with custom trace using 3 parameters', () => {
      const { messenger } = setup();

      const customTrace = vi.fn();
      const provider = new SolAccountProvider(
        getMultichainAccountServiceMessenger(messenger),
        undefined,
        customTrace,
      );
      expect(provider).toBeDefined();
      expect(provider.snapId).toBe(SolAccountProvider.SOLANA_SNAP_ID);
    });

    it('creates SolAccountProvider with custom config and default trace', () => {
      const { messenger } = setup();

      const customConfig = {
        discovery: {
          timeoutMs: 3000,
          maxAttempts: 5,
          backOffMs: 2000,
        },
        createAccounts: {
          timeoutMs: 5000,
        },
      };
      const provider = new SolAccountProvider(
        getMultichainAccountServiceMessenger(messenger),
        customConfig,
      );
      expect(provider).toBeDefined();
      expect(provider.snapId).toBe(SolAccountProvider.SOLANA_SNAP_ID);
    });

    it('creates BtcAccountProvider with default trace', () => {
      const { messenger } = setup();

      // Test other subclasses to ensure branch coverage
      const btcProvider = new BtcAccountProvider(
        getMultichainAccountServiceMessenger(messenger),
      );

      expect(btcProvider).toBeDefined();
      expect(isSnapAccountProvider(btcProvider)).toBe(true);
    });

    it('creates TrxAccountProvider with custom trace', () => {
      const { messenger } = setup();

      const customTrace = vi.fn();

      // Explicitly test with all three parameters
      const trxProvider = new TrxAccountProvider(
        getMultichainAccountServiceMessenger(messenger),
        undefined,
        customTrace,
      );

      expect(trxProvider).toBeDefined();
      expect(isSnapAccountProvider(trxProvider)).toBe(true);
    });

    it('creates XlmAccountProvider with default trace', () => {
      const { messenger } = setup();

      const xlmProvider = new XlmAccountProvider(
        getMultichainAccountServiceMessenger(messenger),
      );

      expect(xlmProvider).toBeDefined();
      expect(isSnapAccountProvider(xlmProvider)).toBe(true);
      expect(xlmProvider.snapId).toBe(XlmAccountProvider.XLM_SNAP_ID);
    });

    it('creates provider without trace parameter', () => {
      const { messenger } = setup();

      // Test creating provider without passing trace parameter
      const provider = new SolAccountProvider(
        getMultichainAccountServiceMessenger(messenger),
        undefined,
      );

      expect(provider).toBeDefined();
    });

    it('tests parameter spreading to trigger branch coverage', () => {
      const { messenger } = setup();

      type SolConfig = ConstructorParameters<typeof SolAccountProvider>[1];
      type ProviderArgs = [
        MultichainAccountServiceMessenger,
        SolConfig?,
        TraceCallback?,
      ];
      const args: ProviderArgs = [
        getMultichainAccountServiceMessenger(messenger),
      ];
      const provider1 = new SolAccountProvider(...args);

      args.push(undefined);
      args.push(vi.fn<TraceCallback>() as MockedFunction<TraceCallback>);
      const provider2 = new SolAccountProvider(...args);

      expect(provider1).toBeDefined();
      expect(provider2).toBeDefined();
    });
  });

  describe('isSnapAccountProvider', () => {
    it('returns false for plain object with snapId property', () => {
      const mockProvider = { snapId: 'test-snap-id' };

      expect(isSnapAccountProvider(mockProvider)).toBe(false);
    });

    it('returns false for null', () => {
      expect(isSnapAccountProvider(null)).toBe(false);
    });

    it('returns false for undefined', () => {
      expect(isSnapAccountProvider(undefined)).toBe(false);
    });

    it('returns false for object without snapId property', () => {
      const mockProvider = { otherProperty: 'value' };

      expect(isSnapAccountProvider(mockProvider)).toBe(false);
    });

    it('returns false for primitive values', () => {
      expect(isSnapAccountProvider('string')).toBe(false);
      expect(isSnapAccountProvider(123)).toBe(false);
      expect(isSnapAccountProvider(true)).toBe(false);
    });

    it('returns true for actual SnapAccountProvider instance', () => {
      const { messenger } = setup();

      const solProvider = new SolAccountProvider(
        getMultichainAccountServiceMessenger(messenger),
      );
      expect(isSnapAccountProvider(solProvider)).toBe(true);
    });
  });

  describe('trace functionality', () => {
    const traceFallbackMock = traceFallback as MockedFunction<
      typeof traceFallback
    >;

    beforeEach(() => {
      vi.clearAllMocks();
      traceFallbackMock.mockClear();
    });

    it('uses default trace parameter when only messenger is provided', async () => {
      const { messenger } = setup();

      traceFallbackMock.mockImplementation(async (_request, fn) => fn?.());

      // Test with default config and trace
      const defaultConfig = {
        discovery: {
          timeoutMs: 2000,
          maxAttempts: 3,
          backOffMs: 1000,
        },
        createAccounts: {
          timeoutMs: 3000,
        },
      };
      const testProvider = new MockSnapAccountProvider(
        TEST_SNAP_ID,
        getMultichainAccountServiceMessenger(messenger),
        defaultConfig,
      );
      const request = { name: 'Test Request', data: {} };
      const fn = vi.fn().mockResolvedValue('defaultResult');

      await testProvider.trace(request, fn);

      expect(traceFallbackMock).toHaveBeenCalledTimes(1);
      expect(traceFallbackMock).toHaveBeenCalledWith(
        request,
        expect.any(Function),
      );
      expect(fn).toHaveBeenCalledTimes(1);
    });

    it('uses custom trace when explicitly provided with all parameters', async () => {
      const { messenger } = setup();

      const customTrace = vi.fn().mockImplementation(async (_request, fn) => {
        return await fn();
      });

      // Test with all parameters including custom trace
      const testProvider = new MockSnapAccountProvider(
        TEST_SNAP_ID,
        getMultichainAccountServiceMessenger(messenger),
        {
          discovery: {
            timeoutMs: 2000,
            maxAttempts: 3,
            backOffMs: 1000,
          },
          createAccounts: {
            timeoutMs: 3000,
          },
        },
        customTrace,
      );
      const request = { name: 'Test Request', data: {} };
      const fn = vi.fn().mockResolvedValue('customResult');

      const result = await testProvider.trace(request, fn);

      expect(result).toBe('customResult');
      expect(customTrace).toHaveBeenCalledTimes(1);
      expect(customTrace).toHaveBeenCalledWith(request, expect.any(Function));
      expect(traceFallbackMock).not.toHaveBeenCalled();
    });

    it('calls trace callback with the correct arguments', async () => {
      const { messenger } = setup();

      const mockTrace = vi.fn().mockImplementation(async (request, fn) => {
        expect(request).toStrictEqual({
          name: 'Test Request',
          data: { test: 'data' },
        });
        return await fn();
      });

      const defaultConfig = {
        discovery: {
          timeoutMs: 2000,
          maxAttempts: 3,
          backOffMs: 1000,
        },
        createAccounts: {
          timeoutMs: 3000,
        },
      };
      const testProvider = new MockSnapAccountProvider(
        TEST_SNAP_ID,
        getMultichainAccountServiceMessenger(messenger),
        defaultConfig,
        mockTrace,
      );
      const request = { name: 'Test Request', data: { test: 'data' } };
      const fn = vi.fn().mockResolvedValue('testResult');

      const result = await testProvider.trace(request, fn);

      expect(result).toBe('testResult');
      expect(mockTrace).toHaveBeenCalledTimes(1);
      expect(fn).toHaveBeenCalledTimes(1);
    });

    it('propagates errors through trace callback', async () => {
      const { messenger } = setup();

      const mockError = new Error('Test error');
      const mockTrace = vi.fn().mockImplementation(async (_request, fn) => {
        return await fn();
      });

      const defaultConfig = {
        discovery: {
          timeoutMs: 2000,
          maxAttempts: 3,
          backOffMs: 1000,
        },
        createAccounts: {
          timeoutMs: 3000,
        },
      };
      const testProvider = new MockSnapAccountProvider(
        TEST_SNAP_ID,
        getMultichainAccountServiceMessenger(messenger),
        defaultConfig,
        mockTrace,
      );
      const request = { name: 'Test Request', data: {} };
      const fn = vi.fn().mockRejectedValue(mockError);

      await expect(testProvider.trace(request, fn)).rejects.toThrow(mockError);

      expect(mockTrace).toHaveBeenCalledTimes(1);
      expect(fn).toHaveBeenCalledTimes(1);
    });

    it('handles trace callback returning undefined', async () => {
      const { messenger } = setup();

      const mockTrace = vi.fn().mockImplementation(async (_request, fn) => {
        return await fn();
      });

      const defaultConfig = {
        discovery: {
          timeoutMs: 2000,
          maxAttempts: 3,
          backOffMs: 1000,
        },
        createAccounts: {
          timeoutMs: 3000,
        },
      };
      const testProvider = new MockSnapAccountProvider(
        TEST_SNAP_ID,
        getMultichainAccountServiceMessenger(messenger),
        defaultConfig,
        mockTrace,
      );
      const request = { name: 'Test Request', data: {} };
      const fn = vi.fn().mockResolvedValue(undefined);

      const result = await testProvider.trace(request, fn);

      expect(result).toBeUndefined();
      expect(mockTrace).toHaveBeenCalledTimes(1);
      expect(fn).toHaveBeenCalledTimes(1);
    });
  });

  describe('withMaxConcurrency', () => {
    afterEach(() => {
      vi.clearAllTimers();
      vi.useRealTimers();
    });

    it('throttles createAccounts when maxConcurrency is finite', async () => {
      const { provider, tracker } = setup({ config: { maxConcurrency: 2 } }); // Allow only 2 concurrent operations

      // Start 4 concurrent calls
      const promises = [0, 1, 2, 3].map((index) =>
        provider.createAccounts({
          type: AccountCreationType.Bip44DeriveIndex,
          entropySource: TEST_ENTROPY_SOURCE,
          groupIndex: index,
        }),
      );

      await Promise.all(promises);

      // All operations should complete
      expect(tracker.startLog).toHaveLength(4);
      expect(tracker.endLog).toHaveLength(4);

      // With maxConcurrency=2, never more than 2 should run concurrently
      expect(tracker.maxActiveCount).toBe(2);

      // First 2 should start immediately, next 2 should wait
      expect(tracker.startLog.slice(0, 2).sort()).toStrictEqual([0, 1]);
    });

    it('does not throttle when maxConcurrency is Infinity', async () => {
      const { provider, tracker } = setup({
        config: { maxConcurrency: Infinity },
      }); // No throttling

      // Start 4 concurrent calls
      const promises = [0, 1, 2, 3].map((index) =>
        provider.createAccounts({
          type: AccountCreationType.Bip44DeriveIndex,
          entropySource: TEST_ENTROPY_SOURCE,
          groupIndex: index,
        }),
      );

      await Promise.all(promises);

      // All 4 operations should complete
      expect(tracker.startLog).toHaveLength(4);

      // With no throttling, all 4 should have been able to run concurrently
      expect(tracker.maxActiveCount).toBe(4);
    });

    it('respects concurrency limit across multiple calls', async () => {
      const { provider, tracker } = setup({ config: { maxConcurrency: 1 } }); // Only 1 concurrent operation

      // Start 3 concurrent calls
      const promises = [0, 1, 2].map((index) =>
        provider.createAccounts({
          type: AccountCreationType.Bip44DeriveIndex,
          entropySource: TEST_ENTROPY_SOURCE,
          groupIndex: index,
        }),
      );

      await Promise.all(promises);

      // Verify all completed
      expect(tracker.endLog).toHaveLength(3);

      // With maxConcurrency=1, never more than 1 should run at a time
      expect(tracker.maxActiveCount).toBe(1);
    });

    it('defaults to Infinity when maxConcurrency is not provided', async () => {
      const { provider, tracker } = setup();

      // Start 4 concurrent calls
      const promises = [0, 1, 2, 3].map((index) =>
        provider.createAccounts({
          type: AccountCreationType.Bip44DeriveIndex,
          entropySource: TEST_ENTROPY_SOURCE,
          groupIndex: index,
        }),
      );

      await Promise.all(promises);

      // All 4 operations should complete
      expect(tracker.startLog).toHaveLength(4);

      // Without maxConcurrency specified, should default to Infinity (no throttling)
      // So all 4 should have been able to run concurrently
      expect(tracker.maxActiveCount).toBe(4);
    });

    it('throws an error when type is not "bip44:derive-index"', async () => {
      const { provider } = setup();

      await expect(
        provider.createAccounts({
          // @ts-expect-error Testing invalid type handling.
          type: 'unsupported-type',
          entropySource: TEST_ENTROPY_SOURCE,
          groupIndex: 0,
        }),
      ).rejects.toThrow(
        'Unsupported create account option type: unsupported-type',
      );
    });
  });

  describe('createAccounts (batched range chunking)', () => {
    const buildBatchAccount = (groupIndex: number): InternalAccount =>
      MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withUuid()
        .withGroupIndex(groupIndex)
        .get();

    /**
     * Builds a Bitcoin provider wired to the mocked keyring, whose
     * `createAccounts` resolves one Bip44 account per requested group index.
     *
     * @param config - The provider config to test with.
     * @returns The provider and the mocked keyring `createAccounts` function.
     */
    const setupBatchedProvider = (
      config: SnapAccountProviderConfig = DEFAULT_TEST_CONFIG,
    ): {
      provider: BtcAccountProvider;
      keyring: ReturnType<typeof setup>['keyring'];
    } => {
      const { messenger, keyring } = setup({
        keyring: { snapId: BtcAccountProvider.BTC_SNAP_ID },
      });

      keyring.createAccounts.mockImplementation(
        async (
          options:
            | CreateAccountBip44DeriveIndexOptions
            | CreateAccountBip44DeriveIndexRangeOptions,
        ) => {
          const groupIndices =
            options.type === `${AccountCreationType.Bip44DeriveIndexRange}`
              ? Array.from(
                  { length: options.range.to - options.range.from + 1 },
                  (_, index) => options.range.from + index,
                )
              : [options.groupIndex];

          return groupIndices.map((groupIndex) =>
            buildBatchAccount(groupIndex),
          );
        },
      );

      const provider = new BtcAccountProvider(
        getMultichainAccountServiceMessenger(messenger),
        config,
        vi.fn(async (_request: TraceRequest, fn: () => Promise<unknown>) =>
          fn(),
        ) as unknown as TraceCallback,
      );

      return { provider, keyring };
    };

    it('splits a range larger than maxBatchSize into chunked requests', async () => {
      const { provider, keyring } = setupBatchedProvider({
        ...DEFAULT_TEST_CONFIG,
        createAccounts: {
          ...DEFAULT_TEST_CONFIG.createAccounts,
          maxBatchSize: 100,
        },
      });

      const accounts = await provider.createAccounts({
        type: AccountCreationType.Bip44DeriveIndexRange,
        entropySource: TEST_ENTROPY_SOURCE,
        range: { from: 0, to: 250 },
      });

      expect(keyring.createAccounts).toHaveBeenCalledTimes(3);
      expect(keyring.createAccounts).toHaveBeenNthCalledWith(1, {
        type: AccountCreationType.Bip44DeriveIndexRange,
        entropySource: TEST_ENTROPY_SOURCE,
        range: { from: 0, to: 99 },
      });
      expect(keyring.createAccounts).toHaveBeenNthCalledWith(2, {
        type: AccountCreationType.Bip44DeriveIndexRange,
        entropySource: TEST_ENTROPY_SOURCE,
        range: { from: 100, to: 199 },
      });
      expect(keyring.createAccounts).toHaveBeenNthCalledWith(3, {
        type: AccountCreationType.Bip44DeriveIndexRange,
        entropySource: TEST_ENTROPY_SOURCE,
        range: { from: 200, to: 250 },
      });

      expect(accounts).toHaveLength(251);
      for (const [index, account] of accounts.entries()) {
        expect(account.options.entropy.groupIndex).toBe(index);
      }
    });

    it('does not split a range that fits within maxBatchSize', async () => {
      const { provider, keyring } = setupBatchedProvider({
        ...DEFAULT_TEST_CONFIG,
        createAccounts: {
          ...DEFAULT_TEST_CONFIG.createAccounts,
          maxBatchSize: 100,
        },
      });

      const accounts = await provider.createAccounts({
        type: AccountCreationType.Bip44DeriveIndexRange,
        entropySource: TEST_ENTROPY_SOURCE,
        range: { from: 1, to: 3 },
      });

      expect(keyring.createAccounts).toHaveBeenCalledTimes(1);
      expect(keyring.createAccounts).toHaveBeenCalledWith({
        type: AccountCreationType.Bip44DeriveIndexRange,
        entropySource: TEST_ENTROPY_SOURCE,
        range: { from: 1, to: 3 },
      });
      expect(accounts).toHaveLength(3);
    });

    it('defaults maxBatchSize to 100', async () => {
      const { provider, keyring } = setupBatchedProvider();

      const accounts = await provider.createAccounts({
        type: AccountCreationType.Bip44DeriveIndexRange,
        entropySource: TEST_ENTROPY_SOURCE,
        range: { from: 0, to: 100 },
      });

      expect(keyring.createAccounts).toHaveBeenCalledTimes(2);
      expect(keyring.createAccounts).toHaveBeenNthCalledWith(1, {
        type: AccountCreationType.Bip44DeriveIndexRange,
        entropySource: TEST_ENTROPY_SOURCE,
        range: { from: 0, to: 99 },
      });
      expect(keyring.createAccounts).toHaveBeenNthCalledWith(2, {
        type: AccountCreationType.Bip44DeriveIndexRange,
        entropySource: TEST_ENTROPY_SOURCE,
        range: { from: 100, to: 100 },
      });
      expect(accounts).toHaveLength(101);
    });

    it('clamps a maxBatchSize below one to single-account batches', async () => {
      const { provider, keyring } = setupBatchedProvider({
        ...DEFAULT_TEST_CONFIG,
        createAccounts: {
          ...DEFAULT_TEST_CONFIG.createAccounts,
          maxBatchSize: 0,
        },
      });

      await provider.createAccounts({
        type: AccountCreationType.Bip44DeriveIndexRange,
        entropySource: TEST_ENTROPY_SOURCE,
        range: { from: 5, to: 6 },
      });

      expect(keyring.createAccounts).toHaveBeenCalledTimes(2);
      expect(keyring.createAccounts).toHaveBeenNthCalledWith(1, {
        type: AccountCreationType.Bip44DeriveIndexRange,
        entropySource: TEST_ENTROPY_SOURCE,
        range: { from: 5, to: 5 },
      });
      expect(keyring.createAccounts).toHaveBeenNthCalledWith(2, {
        type: AccountCreationType.Bip44DeriveIndexRange,
        entropySource: TEST_ENTROPY_SOURCE,
        range: { from: 6, to: 6 },
      });
    });

    it('fails fast when a chunk fails, without requesting the next chunk', async () => {
      const { provider, keyring } = setupBatchedProvider({
        ...DEFAULT_TEST_CONFIG,
        createAccounts: {
          ...DEFAULT_TEST_CONFIG.createAccounts,
          maxBatchSize: 100,
        },
      });

      keyring.createAccounts
        .mockImplementationOnce(async () => [buildBatchAccount(0)])
        .mockImplementationOnce(async () => {
          throw new TimeoutError('Timed out after: 5000ms');
        });

      await expect(
        provider.createAccounts({
          type: AccountCreationType.Bip44DeriveIndexRange,
          entropySource: TEST_ENTROPY_SOURCE,
          range: { from: 0, to: 250 },
        }),
      ).rejects.toThrow(TimeoutError);

      expect(keyring.createAccounts).toHaveBeenCalledTimes(2);
    });
  });

  describe('resyncAccounts', () => {
    const mockAccounts = [
      MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withUuid()
        .withSnapId(TEST_SNAP_ID)
        .get(),
      MockAccountBuilder.from(MOCK_HD_ACCOUNT_2)
        .withUuid()
        .withSnapId(TEST_SNAP_ID)
        .get(),
    ].filter(isBip44Account);

    it('does not create any accounts if already in-sync', async () => {
      const { provider } = setup({ accounts: mockAccounts });

      const createAccountsSpy = vi.spyOn(provider, 'createAccounts');

      await provider.resyncAccounts(mockAccounts);

      expect(createAccountsSpy).not.toHaveBeenCalled();
    });

    it('creates new accounts if de-synced', async () => {
      const { provider } = setup({
        accounts: [mockAccounts[0]],
      });

      const createAccountsSpy = vi.spyOn(provider, 'createAccounts');

      await provider.resyncAccounts(mockAccounts);

      const desyncedAccount = mockAccounts[1];
      expect(createAccountsSpy).toHaveBeenCalledWith({
        entropySource: desyncedAccount.options.entropy.id,
        groupIndex: desyncedAccount.options.entropy.groupIndex,
        type: AccountCreationType.Bip44DeriveIndex,
      });
    });

    it('deletes extra Snap accounts when Snap has more accounts than MetaMask', async () => {
      const { provider, mocks } = setup({
        accounts: mockAccounts,
        config: { resyncAccounts: { autoRemoveExtraSnapAccounts: true } },
      });

      // Snap has both accounts, but MetaMask only has the first one
      await provider.resyncAccounts([mockAccounts[0]]);

      // deleteAccount should be called for the extra account in the Snap
      expect(
        mocks.SnapController.handleKeyringRequest.deleteAccount,
      ).toHaveBeenCalledTimes(1);
      expect(
        mocks.SnapController.handleKeyringRequest.deleteAccount,
      ).toHaveBeenCalledWith(mockAccounts[1].id);
    });

    it('handles deleteAccount errors gracefully when recovering de-synced accounts', async () => {
      const { provider, messenger, mocks } = setup({
        accounts: mockAccounts,
        config: { resyncAccounts: { autoRemoveExtraSnapAccounts: true } },
      });

      const captureExceptionSpy = vi.spyOn(messenger, 'captureException');
      const deleteError = new Error('Failed to delete account');
      mocks.SnapController.handleKeyringRequest.deleteAccount.mockRejectedValue(
        deleteError,
      );

      // Snap has both accounts, but MetaMask only has the first one
      await provider.resyncAccounts([mockAccounts[0]]);

      // Should have attempted to delete the extra account
      expect(
        mocks.SnapController.handleKeyringRequest.deleteAccount,
      ).toHaveBeenCalledWith(mockAccounts[1].id);

      // Should capture the deletion error but not throw
      expect(captureExceptionSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          message: `Unable to delete de-synced Snap account: ${TEST_SNAP_ID}`,
          cause: deleteError,
        }),
      );
    });

    it('does not capture exception when deleteAccount times out', async () => {
      const { provider, messenger, mocks } = setup({
        accounts: mockAccounts,
        config: { resyncAccounts: { autoRemoveExtraSnapAccounts: true } },
      });

      const captureExceptionSpy = vi.spyOn(messenger, 'captureException');
      const consoleWarnSpy = vi
        .spyOn(console, 'warn')
        .mockImplementation(() => undefined);
      const consoleErrorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => undefined);
      mocks.SnapController.handleKeyringRequest.deleteAccount.mockRejectedValue(
        new TimeoutError('Timed out after: 500ms'),
      );

      await provider.resyncAccounts([mockAccounts[0]]);

      expect(captureExceptionSpy).not.toHaveBeenCalled();
      expect(consoleWarnSpy).toHaveBeenCalled();
      expect(consoleErrorSpy).not.toHaveBeenCalled();
      consoleWarnSpy.mockRestore();
      consoleErrorSpy.mockRestore();
    });

    it('does not delete accounts that exist in both Snap and MetaMask', async () => {
      const { provider, mocks } = setup({ accounts: mockAccounts });

      // Both accounts exist in both Snap and MetaMask
      await provider.resyncAccounts(mockAccounts);

      // deleteAccount should not be called since accounts are in sync
      expect(
        mocks.SnapController.handleKeyringRequest.deleteAccount,
      ).not.toHaveBeenCalled();
    });

    it('handles bidirectional de-sync by deleting extra Snap accounts and recreating missing ones', async () => {
      // Create extra accounts that only exist in the Snap
      const extraSnapAccount1 = MockAccountBuilder.from(MOCK_HD_ACCOUNT_1)
        .withUuid()
        .withSnapId(TEST_SNAP_ID)
        .get();
      const extraSnapAccount2 = MockAccountBuilder.from(MOCK_HD_ACCOUNT_2)
        .withUuid()
        .withSnapId(TEST_SNAP_ID)
        .get();

      // Snap has: [mockAccounts[0], extraSnapAccount1, extraSnapAccount2] (3 accounts)
      // MetaMask has: [mockAccounts[0], mockAccounts[1]] (2 accounts)
      // First condition (2 < 3): delete extraSnapAccount1 and extraSnapAccount2 from Snap
      // After deletion: snapAccounts.size = 1, so second condition (2 > 1) triggers
      // Second condition: recreate mockAccounts[1] in Snap
      const { provider, mocks, keyring } = setup({
        accounts: [mockAccounts[0], extraSnapAccount1, extraSnapAccount2],
        config: { resyncAccounts: { autoRemoveExtraSnapAccounts: true } },
      });

      const createAccountsSpy = vi.spyOn(provider, 'createAccounts');

      await provider.resyncAccounts(mockAccounts);

      // Should delete the extra Snap accounts
      expect(
        mocks.SnapController.handleKeyringRequest.deleteAccount,
      ).toHaveBeenCalledTimes(2);
      expect(
        mocks.SnapController.handleKeyringRequest.deleteAccount,
      ).toHaveBeenCalledWith(extraSnapAccount1.id);
      expect(
        mocks.SnapController.handleKeyringRequest.deleteAccount,
      ).toHaveBeenCalledWith(extraSnapAccount2.id);

      // Should delete the missing account from the keyring (by id) before recreating it.
      expect(keyring.deleteAccount).toHaveBeenCalledWith(mockAccounts[1].id);
      expect(createAccountsSpy).toHaveBeenCalledWith({
        entropySource: mockAccounts[1].options.entropy.id,
        groupIndex: mockAccounts[1].options.entropy.groupIndex,
        type: AccountCreationType.Bip44DeriveIndex,
      });
    });

    it('removes extra Snap accounts when resyncAccounts config is absent (defaults to true)', async () => {
      const { provider, mocks } = setup({ accounts: mockAccounts });

      // Snap has both accounts, but MetaMask only has the first one
      await provider.resyncAccounts([mockAccounts[0]]);

      // deleteAccount should be called — the ?? true default kicks in
      expect(
        mocks.SnapController.handleKeyringRequest.deleteAccount,
      ).toHaveBeenCalledTimes(1);
      expect(
        mocks.SnapController.handleKeyringRequest.deleteAccount,
      ).toHaveBeenCalledWith(mockAccounts[1].id);
    });

    it('logs a warning and skips removal when autoRemoveExtraSnapAccounts is false', async () => {
      const { provider, mocks } = setup({
        accounts: mockAccounts,
        config: { resyncAccounts: { autoRemoveExtraSnapAccounts: false } },
      });

      // Snap has both accounts, but MetaMask only has the first one
      await provider.resyncAccounts([mockAccounts[0]]);

      // deleteAccount should NOT be called
      expect(
        mocks.SnapController.handleKeyringRequest.deleteAccount,
      ).not.toHaveBeenCalled();
    });

    it('does not throw errors if any provider is not able to re-sync', async () => {
      const { provider, messenger } = setup({ accounts: [mockAccounts[0]] });

      const captureExceptionSpy = vi.spyOn(messenger, 'captureException');
      const createAccountsSpy = vi.spyOn(provider, 'createAccounts');

      const providerError = new Error('Unable to create accounts');
      createAccountsSpy.mockRejectedValue(providerError);

      await provider.resyncAccounts(mockAccounts);

      expect(createAccountsSpy).toHaveBeenCalled();

      expect(captureExceptionSpy).toHaveBeenCalledWith(
        createSentryError('Unable to re-sync accounts', providerError, {
          groupIndex: 0,
          provider: 'Test Provider',
        }),
      );
      expect(captureExceptionSpy.mock.lastCall[0]).toHaveProperty(
        'cause',
        providerError,
      );
    });

    it('does not capture exception when re-sync times out', async () => {
      const { provider, messenger } = setup({ accounts: [mockAccounts[0]] });

      const captureExceptionSpy = vi.spyOn(messenger, 'captureException');
      const consoleWarnSpy = vi
        .spyOn(console, 'warn')
        .mockImplementation(() => undefined);
      const consoleErrorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => undefined);
      const createAccountsSpy = vi.spyOn(provider, 'createAccounts');
      createAccountsSpy.mockRejectedValue(
        new TimeoutError('Timed out after: 500ms'),
      );

      await provider.resyncAccounts(mockAccounts);

      expect(captureExceptionSpy).not.toHaveBeenCalled();
      expect(consoleWarnSpy).toHaveBeenCalled();
      expect(consoleErrorSpy).not.toHaveBeenCalled();
      consoleWarnSpy.mockRestore();
      consoleErrorSpy.mockRestore();
    });
  });

  describe('ensureReady', () => {
    it('delegates Snap platform readiness check to SnapAccountService:ensureReady', async () => {
      const { provider, mocks } = setup();

      await provider.ensureReady();

      expect(mocks.SnapAccountService.ensureReady).toHaveBeenCalledTimes(1);
    });
  });

  describe('deleteAccount', () => {
    it('forwards to SnapKeyring.deleteAccount(id) using the tracked account id', async () => {
      const account = MOCK_HD_ACCOUNT_1;
      const { provider, keyring, messenger } = setup({ accounts: [account] });
      messenger.registerActionHandler('AccountsController:getAccount', (id) =>
        id === account.id ? (account as InternalAccount) : undefined,
      );
      provider.init([account.id]);

      await provider.deleteAccount(account.id);

      expect(keyring.deleteAccount).toHaveBeenCalledWith(account.id);
      // The provider should no longer track the deleted account.
      expect(() => provider.getAccount(account.id)).toThrow(
        `Unable to find account: ${account.id}`,
      );
    });

    it('throws if the account is not tracked by the provider', async () => {
      const { provider } = setup();

      await expect(provider.deleteAccount('unknown-id')).rejects.toThrow(
        'Unable to find account: unknown-id',
      );
    });
  });

  describe('deleteAccounts', () => {
    it('deletes in the given order via deleteAccount', async () => {
      const accounts = [MOCK_HD_ACCOUNT_1, MOCK_HD_ACCOUNT_2];
      const { provider, keyring, messenger } = setup({ accounts });
      messenger.registerActionHandler('AccountsController:getAccount', (id) =>
        accounts.find((account) => account.id === id),
      );
      provider.init(accounts.map((account) => account.id));

      expect(
        await provider.deleteAccounts(accounts.map((account) => account.id)),
      ).toStrictEqual({ ok: true });

      expect(keyring.deleteAccount.mock.calls.flat()).toStrictEqual([
        MOCK_HD_ACCOUNT_1.id,
        MOCK_HD_ACCOUNT_2.id,
      ]);
    });

    it('continues after a per-account failure and returns ok: false', async () => {
      const accounts = [MOCK_HD_ACCOUNT_1, MOCK_HD_ACCOUNT_2];
      const { provider, keyring, messenger } = setup({ accounts });
      messenger.registerActionHandler('AccountsController:getAccount', (id) =>
        accounts.find((account) => account.id === id),
      );
      provider.init(accounts.map((account) => account.id));
      keyring.deleteAccount
        .mockRejectedValueOnce(new Error('snap is unavailable'))
        .mockResolvedValueOnce(undefined);

      expect(
        await provider.deleteAccounts(accounts.map((account) => account.id)),
      ).toStrictEqual({
        ok: false,
        failures: [
          {
            id: MOCK_HD_ACCOUNT_1.id,
            error: expect.objectContaining({ message: 'snap is unavailable' }),
          },
        ],
      });

      expect(keyring.deleteAccount).toHaveBeenCalledTimes(2);
      expect(keyring.deleteAccount).toHaveBeenNthCalledWith(
        1,
        MOCK_HD_ACCOUNT_1.id,
      );
      expect(keyring.deleteAccount).toHaveBeenNthCalledWith(
        2,
        MOCK_HD_ACCOUNT_2.id,
      );
    });
  });
});
