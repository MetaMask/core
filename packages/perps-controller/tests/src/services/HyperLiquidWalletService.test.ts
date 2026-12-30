/* eslint-disable */
/**
 * Unit tests for HyperLiquidWalletService
 */

// Mock keyring-api to avoid import issues with definePattern
vi.mock('@metamask/keyring-api', () => ({
  isEvmAccountType: vi.fn((accountType: string) =>
    accountType?.startsWith('eip155:'),
  ),
}));

// Mock MetaMask utils
vi.mock('@metamask/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@metamask/utils')>()),
  hasProperty: vi.fn((object: object, property: string) =>
    Object.prototype.hasOwnProperty.call(object, property),
  ),
  parseCaipAccountId: vi.fn((accountId: string) => {
    const parts = accountId.split(':');
    return {
      chainNamespace: parts[0],
      chainReference: parts[1],
      address: parts[2],
    };
  }),
  isValidHexAddress: vi.fn((address: string) =>
    /^0x[0-9a-fA-F]{40}$/.test(address),
  ),
}));

// Mock config
vi.mock('../../../src/constants/hyperLiquidConfig', () => ({
  getChainId: vi.fn((isTestnet: boolean) => (isTestnet ? '421614' : '42161')),
  HYPERLIQUID_L1_ACTION_PRIMARY_TYPE: 'Agent',
  HYPERLIQUID_L1_ACTION_DOMAIN_NAME: 'Exchange',
}));

// Mock DevLogger
vi.mock('../../../../core/SDKConnect/utils/DevLogger', () => ({
  DevLogger: {
    log: vi.fn(),
  },
}));

import * as keyringApiModule from '@metamask/keyring-api';
import type { CaipAccountId } from '@metamask/utils';
import * as utilsModule from '@metamask/utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';

import * as hyperLiquidConfigModule from '../../../src/constants/hyperLiquidConfig.js';
import { HyperLiquidWalletService } from '../../../src/services/HyperLiquidWalletService.js';
import { getErrorLogData } from '../../../src/utils/errorContext.js';
import {
  createDeferred,
  createMockInfrastructure,
  createMockEvmAccount,
  createMockMessenger,
} from '../../helpers/serviceMocks.js';

describe('HyperLiquidWalletService', () => {
  let service: HyperLiquidWalletService;
  let mockDeps: ReturnType<typeof createMockInfrastructure>;
  let mockMessenger: ReturnType<typeof createMockMessenger>;
  const mockEvmAccount = createMockEvmAccount();

  beforeEach(() => {
    vi.clearAllMocks();
    const keyringApi = keyringApiModule as unknown as Record<string, Mock>;
    keyringApi.isEvmAccountType.mockImplementation((accountType: string) =>
      accountType?.startsWith('eip155:'),
    );
    const utils = utilsModule as unknown as Record<string, Mock>;
    utils.hasProperty.mockImplementation((object: object, property: string) =>
      Object.prototype.hasOwnProperty.call(object, property),
    );
    utils.parseCaipAccountId.mockImplementation((accountId: string) => {
      const parts = accountId.split(':');
      return {
        chainNamespace: parts[0],
        chainReference: parts[1],
        address: parts[2],
      };
    });
    utils.isValidHexAddress.mockImplementation((address: string) =>
      /^0x[0-9a-fA-F]{40}$/.test(address),
    );
    const hyperLiquidConfig = hyperLiquidConfigModule as unknown as Record<
      string,
      Mock
    >;
    hyperLiquidConfig.getChainId.mockImplementation((isTestnet: boolean) =>
      isTestnet ? '421614' : '42161',
    );
    mockDeps = createMockInfrastructure();
    mockMessenger = createMockMessenger();
    service = new HyperLiquidWalletService(mockDeps, mockMessenger);
  });

  describe('Constructor and Configuration', () => {
    it('should initialize with mainnet by default', () => {
      expect(service.isTestnetMode()).toBe(false);
    });

    it('should initialize with testnet when specified', () => {
      const testnetService = new HyperLiquidWalletService(
        mockDeps,
        mockMessenger,
        { isTestnet: true },
      );

      expect(testnetService.isTestnetMode()).toBe(true);
    });

    it('should update testnet mode', () => {
      service.setTestnetMode(true);

      expect(service.isTestnetMode()).toBe(true);
    });
  });

  describe('Wallet Adapter Creation', () => {
    let walletAdapter: {
      signTypedData: (params: {
        domain: {
          name: string;
          version: string;
          chainId: number;
          verifyingContract: `0x${string}`;
        };
        types: {
          [key: string]: { name: string; type: string }[];
        };
        primaryType: string;
        message: Record<string, unknown>;
      }) => Promise<`0x${string}`>;
      getChainId?: () => Promise<number>;
    };

    beforeEach(() => {
      walletAdapter = service.createWalletAdapter();
    });

    it('should create wallet adapter with signTypedData method', () => {
      expect(walletAdapter).toHaveProperty('signTypedData');
      expect(typeof walletAdapter.signTypedData).toBe('function');
    });

    it('should have getChainId method', () => {
      expect(walletAdapter).toHaveProperty('getChainId');
      expect(typeof walletAdapter.getChainId).toBe('function');
    });

    describe('getChainId method', () => {
      it('should return mainnet chain ID', async () => {
        expect(walletAdapter.getChainId).toBeDefined();
        const chainId = await walletAdapter.getChainId?.();

        expect(chainId).toBe(42161);
      });

      it('should return testnet chain ID when in testnet mode', async () => {
        const testnetService = new HyperLiquidWalletService(
          mockDeps,
          mockMessenger,
          { isTestnet: true },
        );
        const testnetAdapter = testnetService.createWalletAdapter();

        expect(testnetAdapter.getChainId).toBeDefined();
        const chainId = await testnetAdapter.getChainId?.();

        expect(chainId).toBe(421614);
      });
    });

    describe('signTypedData method', () => {
      const mockTypedDataParams = {
        domain: {
          name: 'HyperLiquid',
          version: '1',
          chainId: 42161,
          verifyingContract:
            '0x0000000000000000000000000000000000000000' as `0x${string}`,
        },
        types: {
          Order: [
            { name: 'asset', type: 'uint32' },
            { name: 'isBuy', type: 'bool' },
            { name: 'limitPx', type: 'uint64' },
            { name: 'sz', type: 'uint64' },
            { name: 'reduceOnly', type: 'bool' },
            { name: 'timestamp', type: 'uint64' },
          ],
        },
        primaryType: 'Order',
        message: {
          asset: 0,
          isBuy: true,
          limitPx: '30000',
          sz: '1',
          reduceOnly: false,
          timestamp: Date.now(),
        },
      };

      it('should sign typed data successfully', async () => {
        const result = await walletAdapter.signTypedData(mockTypedDataParams);

        expect(result).toBe('0xSignatureResult');
        expect(mockDeps.debugLogger.log).toHaveBeenCalledWith(
          'HyperLiquidWalletService: Signing typed data',
          {
            address: mockEvmAccount.address,
            primaryType: 'Order',
            domain: mockTypedDataParams.domain,
          },
        );
        expect(mockMessenger.call).toHaveBeenCalledWith(
          'KeyringController:signTypedMessage',
          {
            from: mockEvmAccount.address,
            data: {
              domain: mockTypedDataParams.domain,
              types: mockTypedDataParams.types,
              primaryType: mockTypedDataParams.primaryType,
              message: mockTypedDataParams.message,
            },
          },
          'V4',
        );
      });

      it('should throw error when no account selected', async () => {
        // Mock accountTree to return empty array (no account selected)
        (mockMessenger.call as Mock).mockImplementation((action: string) => {
          if (
            action ===
            'AccountTreeController:getAccountsFromSelectedAccountGroup'
          ) {
            return [];
          }
          if (action === 'KeyringController:getState') {
            return { isUnlocked: true };
          }
          if (action === 'KeyringController:signTypedMessage') {
            return Promise.resolve('0xSignatureResult');
          }
          return undefined;
        });

        // Creating wallet adapter should throw when no account
        expect(() => service.createWalletAdapter()).toThrow(
          'NO_ACCOUNT_SELECTED',
        );
      });

      it('should handle keyring controller errors', async () => {
        (mockMessenger.call as Mock).mockImplementation((action: string) => {
          if (
            action ===
            'AccountTreeController:getAccountsFromSelectedAccountGroup'
          ) {
            return [mockEvmAccount];
          }
          if (action === 'KeyringController:getState') {
            return { isUnlocked: true };
          }
          if (action === 'KeyringController:signTypedMessage') {
            return Promise.reject(new Error('Signing failed'));
          }
          return undefined;
        });

        // Need to recreate the adapter after changing the mock
        const freshAdapter = service.createWalletAdapter();

        await expect(
          freshAdapter.signTypedData(mockTypedDataParams),
        ).rejects.toThrow('Signing failed');
      });
    });
  });

  describe('Account Management', () => {
    it('should get current account ID for mainnet', async () => {
      const accountId = await service.getCurrentAccountId();

      expect(accountId).toBe(`eip155:42161:${mockEvmAccount.address}`);
    });

    it('should get current account ID for testnet', async () => {
      service.setTestnetMode(true);

      const accountId = await service.getCurrentAccountId();

      expect(accountId).toBe(`eip155:421614:${mockEvmAccount.address}`);
    });

    it('should throw error when getting account ID with no selected account', async () => {
      (mockMessenger.call as Mock).mockImplementation((action: string) => {
        if (
          action === 'AccountTreeController:getAccountsFromSelectedAccountGroup'
        ) {
          return [];
        }
        return undefined;
      });

      await expect(service.getCurrentAccountId()).rejects.toThrow(
        'NO_ACCOUNT_SELECTED',
      );
    });

    it('should parse user address from account ID', () => {
      const accountId =
        'eip155:42161:0x1234567890123456789012345678901234567890' as CaipAccountId;

      const address = service.getUserAddress(accountId);

      expect(address).toBe('0x1234567890123456789012345678901234567890');
    });

    it('should throw error for invalid address format', () => {
      const { isValidHexAddress } = utilsModule as unknown as Record<
        string,
        Mock
      >;
      isValidHexAddress.mockReturnValueOnce(false);

      const accountId = 'eip155:42161:invalid-address' as CaipAccountId;

      expect(() => service.getUserAddress(accountId)).toThrow(
        'INVALID_ADDRESS_FORMAT',
      );
    });

    it('should get user address with provided account ID', async () => {
      const accountId =
        'eip155:42161:0x9999999999999999999999999999999999999999' as CaipAccountId;

      const address = await service.getUserAddressWithDefault(accountId);

      expect(address).toBe('0x9999999999999999999999999999999999999999');
    });

    it('should get user address with default fallback', async () => {
      const address = await service.getUserAddressWithDefault();

      expect(address).toBe(mockEvmAccount.address);
    });

    it('reads the selected account keyring type', () => {
      expect(service.getSelectedKeyringType()).toBe('HD Key Tree');
    });

    it('reads no keyring type when no account is selected', () => {
      (mockMessenger.call as Mock).mockReturnValue(undefined);

      expect(service.getSelectedKeyringType()).toBeUndefined();
    });

    it('requires no signature confirmation for an HD keyring account', () => {
      expect(service.requiresSignatureConfirmation()).toBe(false);
    });

    it.each([
      'Ledger Hardware',
      'Trezor Hardware',
      'OneKey Hardware',
      'Lattice Hardware',
      'QR Hardware Wallet Device',
    ])('requires signature confirmation for %s', (keyringType) => {
      (mockMessenger.call as Mock).mockImplementation((action: string) => {
        if (
          action === 'AccountTreeController:getAccountsFromSelectedAccountGroup'
        ) {
          return [
            {
              ...mockEvmAccount,
              metadata: {
                ...mockEvmAccount.metadata,
                keyring: { type: keyringType },
              },
            },
          ];
        }
        return undefined;
      });

      expect(service.requiresSignatureConfirmation()).toBe(true);
    });
  });

  describe('Network Management', () => {
    it('should update testnet mode correctly', () => {
      expect(service.isTestnetMode()).toBe(false);

      service.setTestnetMode(true);
      expect(service.isTestnetMode()).toBe(true);

      service.setTestnetMode(false);
      expect(service.isTestnetMode()).toBe(false);
    });

    it('should affect chain ID in account ID generation', async () => {
      // Test mainnet
      service.setTestnetMode(false);
      const mainnetAccountId = await service.getCurrentAccountId();
      expect(mainnetAccountId).toContain('eip155:42161:');

      // Test testnet
      service.setTestnetMode(true);
      const testnetAccountId = await service.getCurrentAccountId();
      expect(testnetAccountId).toContain('eip155:421614:');
    });
  });

  describe('Error Handling', () => {
    it('should handle accountTree errors gracefully', async () => {
      (mockMessenger.call as Mock).mockImplementation((action: string) => {
        if (
          action === 'AccountTreeController:getAccountsFromSelectedAccountGroup'
        ) {
          throw new Error('Store error');
        }
        return undefined;
      });

      await expect(service.getCurrentAccountId()).rejects.toThrow(
        'NO_ACCOUNT_SELECTED',
      );
    });

    it('should handle malformed CAIP account IDs', () => {
      const { parseCaipAccountId } = utilsModule as unknown as Record<
        string,
        Mock
      >;
      parseCaipAccountId.mockImplementationOnce(() => {
        throw new Error('Invalid CAIP account ID');
      });

      const accountId = 'invalid-caip-id' as CaipAccountId;

      expect(() => service.getUserAddress(accountId)).toThrow(
        'Invalid CAIP account ID',
      );
    });

    it('should throw KEYRING_LOCKED when keyring is locked', async () => {
      const walletAdapter = service.createWalletAdapter();
      (mockMessenger.call as Mock).mockImplementation((action: string) => {
        if (
          action === 'AccountTreeController:getAccountsFromSelectedAccountGroup'
        ) {
          return [mockEvmAccount];
        }
        if (action === 'KeyringController:getState') {
          return { isUnlocked: false };
        }
        return undefined;
      });

      const mockTypedData = {
        domain: {
          name: 'Test',
          version: '1',
          chainId: 42161,
          verifyingContract:
            '0x0000000000000000000000000000000000000000' as `0x${string}`,
        },
        types: {
          Test: [{ name: 'value', type: 'string' }],
        },
        primaryType: 'Test',
        message: { value: 'test' },
      };

      await expect(walletAdapter.signTypedData(mockTypedData)).rejects.toThrow(
        'KEYRING_LOCKED',
      );
      expect(mockMessenger.call).not.toHaveBeenCalledWith(
        'KeyringController:signTypedMessage',
        expect.anything(),
        expect.anything(),
      );
    });

    it('reports whether the main-account signer is ready from the keyring lock state', () => {
      expect(service.isMainAccountSignerReady()).toBe(true);

      (mockMessenger.call as Mock).mockImplementation((action: string) => {
        if (action === 'KeyringController:getState') {
          return { isUnlocked: false };
        }
        return undefined;
      });

      expect(service.isMainAccountSignerReady()).toBe(false);
    });

    it('should handle keyring controller initialization errors', async () => {
      const walletAdapter = service.createWalletAdapter();
      (mockMessenger.call as Mock).mockImplementation((action: string) => {
        if (
          action === 'AccountTreeController:getAccountsFromSelectedAccountGroup'
        ) {
          return [mockEvmAccount];
        }
        if (action === 'KeyringController:getState') {
          return { isUnlocked: true };
        }
        if (action === 'KeyringController:signTypedMessage') {
          return Promise.reject(new Error('Keyring not initialized'));
        }
        return undefined;
      });

      const mockTypedData = {
        domain: {
          name: 'Test',
          version: '1',
          chainId: 42161,
          verifyingContract:
            '0x0000000000000000000000000000000000000000' as `0x${string}`,
        },
        types: {
          Test: [{ name: 'value', type: 'string' }],
        },
        primaryType: 'Test',
        message: { value: 'test' },
      };

      await expect(walletAdapter.signTypedData(mockTypedData)).rejects.toThrow(
        'Keyring not initialized',
      );
    });

    // An L1 action (orders, cancels, ...), which an agent may sign.
    const L1_PAYLOAD = {
      domain: {
        name: 'Exchange',
        version: '1',
        chainId: 1337,
        verifyingContract:
          '0x0000000000000000000000000000000000000000' as `0x${string}`,
      },
      types: {
        Agent: [
          { name: 'source', type: 'string' },
          { name: 'connectionId', type: 'bytes32' },
        ],
      },
      primaryType: 'Agent',
      message: { source: 'a', connectionId: `0x${'22'.repeat(32)}` },
    };

    /**
     * Answer the messenger with `account()` as the selected account and a
     * keyring that rejects typed data with `rejection`.
     *
     * @param account - Returns the currently selected account.
     * @param rejection - The keyring's error.
     */
    const answerWithSelection = (
      account: () => ReturnType<typeof createMockEvmAccount>,
      rejection: Error,
    ): void => {
      (mockMessenger.call as Mock).mockImplementation((action: string) => {
        if (
          action === 'AccountTreeController:getAccountsFromSelectedAccountGroup'
        ) {
          return [account()];
        }
        if (action === 'KeyringController:getState') {
          return { isUnlocked: true };
        }
        if (action === 'KeyringController:signTypedMessage') {
          return Promise.reject(rejection);
        }
        return undefined;
      });
    };

    it('names the keyring of the address it signs for when the selection changes during the agent lookup', async () => {
      const ledgerAccount = {
        ...mockEvmAccount,
        metadata: {
          ...mockEvmAccount.metadata,
          keyring: { type: 'Ledger Hardware' },
        },
      };
      const softwareAccount = {
        ...mockEvmAccount,
        address: '0x9999999999999999999999999999999999999999' as `0x${string}`,
      };
      let selected = ledgerAccount;
      const walletError = new Error('Request rejected');
      answerWithSelection(() => selected, walletError);
      const lookup = createDeferred<null>();
      const resolveAgent = vi.fn(async () => await lookup.promise);
      const walletAdapter = service.createWalletAdapter(resolveAgent);

      const signing = walletAdapter.signTypedData(L1_PAYLOAD);
      await Promise.resolve();
      selected = softwareAccount;
      lookup.resolve(null);

      await expect(signing).rejects.toBe(walletError);
      expect(resolveAgent).toHaveBeenCalledWith(ledgerAccount.address);
      expect(getErrorLogData(walletError)).toStrictEqual({
        keyringType: 'Ledger Hardware',
      });
    });

    it('rethrows a frozen wallet error unchanged, without the keyring type', async () => {
      const walletError = Object.freeze(
        Object.assign(new Error('Request rejected'), { code: 4001 }),
      );
      answerWithSelection(() => mockEvmAccount, walletError);
      const walletAdapter = service.createWalletAdapter();

      await expect(walletAdapter.signTypedData(L1_PAYLOAD)).rejects.toBe(
        walletError,
      );
      expect(getErrorLogData(walletError)).toStrictEqual({});
    });

    it('records on a failed signature the keyring that was asked to sign', async () => {
      const walletAdapter = service.createWalletAdapter();
      const walletError = new Error('Request cancelled');
      (mockMessenger.call as Mock).mockImplementation((action: string) => {
        if (
          action === 'AccountTreeController:getAccountsFromSelectedAccountGroup'
        ) {
          return [mockEvmAccount];
        }
        if (action === 'KeyringController:getState') {
          return { isUnlocked: true };
        }
        if (action === 'KeyringController:signTypedMessage') {
          return Promise.reject(walletError);
        }
        return undefined;
      });

      await expect(
        walletAdapter.signTypedData({
          domain: {
            name: 'Test',
            version: '1',
            chainId: 42161,
            verifyingContract:
              '0x0000000000000000000000000000000000000000' as `0x${string}`,
          },
          types: { Test: [{ name: 'value', type: 'string' }] },
          primaryType: 'Test',
          message: { value: 'test' },
        }),
      ).rejects.toBe(walletError);
      expect(getErrorLogData(walletError)).toStrictEqual({
        keyringType: 'HD Key Tree',
      });
    });
  });

  describe('Integration Scenarios', () => {
    it('should handle full wallet adapter workflow', async () => {
      const walletAdapter = service.createWalletAdapter();

      // Get chain ID
      expect(walletAdapter.getChainId).toBeDefined();
      const chainId = await (
        walletAdapter.getChainId as () => Promise<number>
      )();
      expect(chainId).toBe(42161);

      // Sign typed data
      const mockTypedData = {
        domain: {
          name: 'Test',
          version: '1',
          chainId,
          verifyingContract:
            '0x0000000000000000000000000000000000000000' as `0x${string}`,
        },
        types: {
          Test: [{ name: 'value', type: 'string' }],
        },
        primaryType: 'Test',
        message: { value: 'test' },
      };

      const signature = await walletAdapter.signTypedData(mockTypedData);
      expect(signature).toBe('0xSignatureResult');
    });

    it('should maintain consistency between wallet adapter and service methods', async () => {
      const walletAdapter = service.createWalletAdapter();

      // Get chain ID through wallet adapter
      expect(walletAdapter.getChainId).toBeDefined();
      const chainId = await walletAdapter.getChainId?.();

      // Get account through service method
      const accountId = await service.getCurrentAccountId();
      const serviceAddress = service.getUserAddress(accountId);

      // Chain ID should match
      expect(accountId).toContain(`eip155:${chainId}:`);
      expect(accountId).toContain(serviceAddress);
    });
  });
});
