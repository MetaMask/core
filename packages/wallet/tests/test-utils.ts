import { ConfigRegistryApiEnv } from '@metamask/config-registry-controller';
import { InMemoryStorageAdapter } from '@metamask/storage-service';
import { Duplex } from 'readable-stream';
import { vi } from 'vitest';

import { AlwaysOnlineAdapter } from '../src/initialization/instances/connectivity-controller/always-online-adapter.js';
import type { WalletOptions } from '../src/types.js';
import { importSecretRecoveryPhrase } from '../src/utilities.js';
import { Wallet } from '../src/Wallet.js';

export const TEST_SRP =
  'test test test test test test test test test test test ball';
export const TEST_PASSWORD = 'testpass';

const REMOTE_FEATURE_FLAG_OPTIONS = {
  clientConfigApiService: {
    fetchRemoteFeatureFlags: async (): Promise<{
      remoteFeatureFlags: Record<string, boolean>;
      cacheTimestamp: number;
    }> => ({ remoteFeatureFlags: {}, cacheTimestamp: Date.now() }),
  },
};

const TEST_ANALYTICS_ID = '11111111-1111-4111-8111-111111111111';

/**
 * Get default instance options for creating a wallet in tests.
 *
 * @returns The instance options.
 */
export function getInstanceOptions(): WalletOptions['instanceOptions'] {
  return {
    analyticsController: {
      platformAdapter: {
        track: vi.fn(),
        identify: vi.fn(),
        view: vi.fn(),
        onSetupCompleted: vi.fn(),
      },
      analyticsId: TEST_ANALYTICS_ID,
    },
    configRegistryApiService: {
      env: ConfigRegistryApiEnv.PRD,
    },
    connectivityController: {
      connectivityAdapter: new AlwaysOnlineAdapter(),
    },
    gasFeeController: {
      clientId: 'test',
    },
    networkController: {
      infuraProjectId: 'fake-infura-project-id',
    },
    selectedNetworkController: {
      domainProxyMap: new Map(),
    },
    storageService: {
      storage: new InMemoryStorageAdapter(),
    },
    remoteFeatureFlagController: REMOTE_FEATURE_FLAG_OPTIONS,
    claimsService: { baseUrl: 'https://claims.test' },
    shieldApiService: { baseUrl: 'https://shield.test' },
    subscriptionService: { baseUrl: 'https://subscription.test' },
    permissionController: {
      unrestrictedMethods: ['eth_chainId', 'eth_subscribe'],
    },
  };
}

/**
 * Create a wallet with the test SRP imported.
 *
 * @param instanceOptions - Instance options overriding the defaults.
 * @param rpcOptions - Options for the wallet's JSON-RPC APIs.
 * @returns The wallet.
 */
export async function setupWallet(
  instanceOptions: Partial<WalletOptions['instanceOptions']> = {},
  rpcOptions?: WalletOptions['rpcOptions'],
): Promise<Wallet> {
  const wallet = new Wallet({
    instanceOptions: { ...getInstanceOptions(), ...instanceOptions },
    rpcOptions,
  });

  await importSecretRecoveryPhrase(wallet, TEST_PASSWORD, TEST_SRP);

  return wallet;
}

/**
 * Create a pair of connected object-mode duplex streams.
 *
 * @returns The two ends of the connection.
 */
export function createStreamPair(): [Duplex, Duplex] {
  const createEnd = (getReceiver: () => Duplex): Duplex =>
    new Duplex({
      objectMode: true,
      read: (): void => undefined,
      write(chunk, _encoding, callback): void {
        getReceiver().push(chunk);
        callback();
      },
    });

  // eslint-disable-next-line no-use-before-define
  const streamA = createEnd(() => streamB);
  const streamB = createEnd(() => streamA);

  return [streamA, streamB];
}
