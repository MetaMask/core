import type {
  AccountsControllerGetStateAction,
  AccountsControllerState,
} from '@metamask/accounts-controller';
import { KeyringTypes } from '@metamask/keyring-controller';
import { MOCK_ANY_NAMESPACE, Messenger } from '@metamask/messenger';
import type { MockAnyNamespace, MessengerActions } from '@metamask/messenger';
import type {
  PreferencesControllerGetStateAction,
  PreferencesState,
} from '@metamask/preferences-controller';
import type {
  SentinelApiServiceGetNetworksAction,
  SentinelNetwork,
} from '@metamask/sentinel-api-service';
import type { TransactionController } from '@metamask/transaction-controller';
import type { Hex } from '@metamask/utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock, MockedFunction } from 'vitest';

import type { EIP5792Messenger } from '../types.js';
import { getCapabilities } from './getCapabilities.js';

const CHAIN_ID_MOCK = '0x123';
const CHAIN_ID_DECIMAL_MOCK = '291';
const FROM_MOCK = '0xabc123';
const FROM_MOCK_HARDWARE = '0xdef456';
const FROM_MOCK_SIMPLE = '0x789abc';
const DELEGATION_ADDRESS_MOCK = '0x1234567890abcdef1234567890abcdef12345678';

const SENTINEL_NETWORK_BASE_MOCK: SentinelNetwork = {
  chainID: Number(CHAIN_ID_DECIMAL_MOCK),
  confirmations: true,
  network: 'test-chain',
  sendBundle: true,
  smartTransactions: true,
};

type AllActions = MessengerActions<EIP5792Messenger>;

type RootMessenger = Messenger<MockAnyNamespace, AllActions>;

describe('EIP-5792', () => {
  const isAtomicBatchSupportedMock: MockedFunction<
    TransactionController['isAtomicBatchSupported']
  > = vi.fn();

  const getIsSmartTransactionMock: MockedFunction<(chainId: Hex) => boolean> =
    vi.fn();

  const isRelaySupportedMock: Mock = vi.fn();

  const getSendBundleSupportedChainsMock: Mock = vi.fn();

  const getDismissSmartAccountSuggestionEnabledMock: MockedFunction<
    () => boolean
  > = vi.fn();

  const getAccountsStateMock: MockedFunction<
    AccountsControllerGetStateAction['handler']
  > = vi.fn();

  const getPreferencesStateMock: MockedFunction<
    PreferencesControllerGetStateAction['handler']
  > = vi.fn();

  const isAuxiliaryFundsSupportedMock: Mock = vi.fn();

  const getSentinelNetworksMock: MockedFunction<
    SentinelApiServiceGetNetworksAction['handler']
  > = vi.fn();

  let rootMessenger: RootMessenger;

  let messenger: Messenger<'EIP5792', AllActions, never, RootMessenger>;

  const getCapabilitiesHooks = {
    getDismissSmartAccountSuggestionEnabled:
      getDismissSmartAccountSuggestionEnabledMock,
    isAtomicBatchSupported: isAtomicBatchSupportedMock,
    getIsSmartTransaction: getIsSmartTransactionMock,
    isRelaySupported: isRelaySupportedMock,
    getSendBundleSupportedChains: getSendBundleSupportedChainsMock,
    isAuxiliaryFundsSupported: isAuxiliaryFundsSupportedMock,
  };

  beforeEach(() => {
    vi.resetAllMocks();

    rootMessenger = new Messenger<MockAnyNamespace, AllActions>({
      namespace: MOCK_ANY_NAMESPACE,
    });

    rootMessenger.registerActionHandler(
      'AccountsController:getState',
      getAccountsStateMock,
    );

    rootMessenger.registerActionHandler(
      'PreferencesController:getState',
      getPreferencesStateMock,
    );

    rootMessenger.registerActionHandler(
      'SentinelApiService:getNetworks',
      getSentinelNetworksMock,
    );

    messenger = new Messenger({
      namespace: 'EIP5792',
      parent: rootMessenger,
    });

    rootMessenger.delegate({
      messenger,
      actions: [
        'AccountsController:getState',
        'PreferencesController:getState',
        'NetworkController:getState',
        'SentinelApiService:getNetworks',
      ],
    });

    isAtomicBatchSupportedMock.mockResolvedValue([
      {
        chainId: CHAIN_ID_MOCK,
        delegationAddress: undefined,
        isSupported: false,
        upgradeContractAddress: DELEGATION_ADDRESS_MOCK,
      },
    ]);

    getAccountsStateMock.mockReturnValue({
      internalAccounts: {
        accounts: {
          [FROM_MOCK]: {
            address: FROM_MOCK,
            metadata: {
              keyring: {
                type: KeyringTypes.hd,
              },
            },
          },
          [FROM_MOCK_HARDWARE]: {
            address: FROM_MOCK_HARDWARE,
            metadata: {
              keyring: {
                type: KeyringTypes.ledger,
              },
            },
          },
          [FROM_MOCK_SIMPLE]: {
            address: FROM_MOCK_SIMPLE,
            metadata: {
              keyring: {
                type: KeyringTypes.simple,
              },
            },
          },
        },
      },
    } as unknown as AccountsControllerState);
  });

  describe('getCapabilities', () => {
    beforeEach(() => {
      getPreferencesStateMock.mockReturnValue({
        useTransactionSimulations: true,
      } as unknown as PreferencesState);

      isRelaySupportedMock.mockResolvedValue(true);
      getSendBundleSupportedChainsMock.mockResolvedValue({
        [CHAIN_ID_MOCK]: true,
      });
      getSentinelNetworksMock.mockResolvedValue({});
    });

    it('includes atomic capability if already upgraded', async () => {
      isAtomicBatchSupportedMock.mockResolvedValueOnce([
        {
          chainId: CHAIN_ID_MOCK,
          delegationAddress: DELEGATION_ADDRESS_MOCK,
          isSupported: true,
        },
      ]);

      const capabilities = await getCapabilities(
        getCapabilitiesHooks,
        messenger,
        FROM_MOCK,
        [CHAIN_ID_MOCK],
      );

      expect(capabilities).toStrictEqual({
        [CHAIN_ID_MOCK]: {
          atomic: {
            status: 'supported',
          },
          alternateGasFees: {
            supported: true,
          },
        },
      });
    });

    it('includes atomic capability if not yet upgraded', async () => {
      isAtomicBatchSupportedMock.mockResolvedValueOnce([
        {
          chainId: CHAIN_ID_MOCK,
          delegationAddress: undefined,
          isSupported: false,
          upgradeContractAddress: DELEGATION_ADDRESS_MOCK,
        },
      ]);

      const capabilities = await getCapabilities(
        getCapabilitiesHooks,
        messenger,
        FROM_MOCK,
        [CHAIN_ID_MOCK],
      );

      expect(capabilities).toStrictEqual({
        [CHAIN_ID_MOCK]: {
          atomic: {
            status: 'ready',
          },
        },
      });
    });

    it('includes atomic capability if not yet upgraded and simple keyring', async () => {
      isAtomicBatchSupportedMock.mockResolvedValueOnce([
        {
          chainId: CHAIN_ID_MOCK,
          delegationAddress: undefined,
          isSupported: false,
          upgradeContractAddress: DELEGATION_ADDRESS_MOCK,
        },
      ]);

      const capabilities = await getCapabilities(
        getCapabilitiesHooks,
        messenger,
        FROM_MOCK_SIMPLE,
        [CHAIN_ID_MOCK],
      );

      expect(capabilities).toStrictEqual({
        [CHAIN_ID_MOCK]: {
          atomic: {
            status: 'ready',
          },
        },
      });
    });

    it('does not include atomic capability if chain not supported', async () => {
      isAtomicBatchSupportedMock.mockResolvedValueOnce([]);

      const capabilities = await getCapabilities(
        getCapabilitiesHooks,
        messenger,
        FROM_MOCK,
        [CHAIN_ID_MOCK],
      );

      expect(capabilities).toStrictEqual({});
    });

    it('does not include atomic capability if all upgrades disabled', async () => {
      isAtomicBatchSupportedMock.mockResolvedValueOnce([
        {
          chainId: CHAIN_ID_MOCK,
          delegationAddress: undefined,
          isSupported: false,
          upgradeContractAddress: DELEGATION_ADDRESS_MOCK,
        },
      ]);

      getDismissSmartAccountSuggestionEnabledMock.mockReturnValue(true);

      const capabilities = await getCapabilities(
        getCapabilitiesHooks,
        messenger,
        FROM_MOCK,
        [CHAIN_ID_MOCK],
      );

      expect(capabilities).toStrictEqual({});
    });

    it('does not include atomic capability if no upgrade contract address', async () => {
      isAtomicBatchSupportedMock.mockResolvedValueOnce([
        {
          chainId: CHAIN_ID_MOCK,
          delegationAddress: undefined,
          isSupported: false,
          upgradeContractAddress: undefined,
        },
      ]);

      const capabilities = await getCapabilities(
        getCapabilitiesHooks,
        messenger,
        FROM_MOCK,
        [CHAIN_ID_MOCK],
      );

      expect(capabilities).toStrictEqual({});
    });

    it('does not include atomic capability if keyring type not supported', async () => {
      isAtomicBatchSupportedMock.mockResolvedValueOnce([
        {
          chainId: CHAIN_ID_MOCK,
          delegationAddress: undefined,
          isSupported: false,
          upgradeContractAddress: DELEGATION_ADDRESS_MOCK,
        },
      ]);

      const capabilities = await getCapabilities(
        getCapabilitiesHooks,
        messenger,
        FROM_MOCK_HARDWARE,
        [CHAIN_ID_MOCK],
      );

      expect(capabilities).toStrictEqual({});
    });

    it('does not include atomic capability if keyring type not found', async () => {
      isAtomicBatchSupportedMock.mockResolvedValueOnce([
        {
          chainId: CHAIN_ID_MOCK,
          delegationAddress: undefined,
          isSupported: false,
          upgradeContractAddress: DELEGATION_ADDRESS_MOCK,
        },
      ]);

      const capabilities = await getCapabilities(
        getCapabilitiesHooks,
        messenger,
        '0x456',
        [CHAIN_ID_MOCK],
      );

      expect(capabilities).toStrictEqual({});
    });

    it('does not return alternateGasFees if transaction simulations are not enabled', async () => {
      getPreferencesStateMock.mockReturnValue({
        useTransactionSimulations: false,
      } as unknown as PreferencesState);
      isAtomicBatchSupportedMock.mockResolvedValueOnce([
        {
          chainId: CHAIN_ID_MOCK,
          delegationAddress: DELEGATION_ADDRESS_MOCK,
          isSupported: true,
        },
      ]);

      const capabilities = await getCapabilities(
        getCapabilitiesHooks,
        messenger,
        FROM_MOCK,
        [CHAIN_ID_MOCK],
      );

      expect(capabilities).toStrictEqual({
        [CHAIN_ID_MOCK]: {
          atomic: {
            status: 'supported',
          },
        },
      });
    });

    it('does not return alternateGasFees if smart transaction are not supported and also not 7702', async () => {
      getIsSmartTransactionMock.mockReturnValue(false);
      isAtomicBatchSupportedMock.mockResolvedValueOnce([
        {
          chainId: CHAIN_ID_MOCK,
          delegationAddress: DELEGATION_ADDRESS_MOCK,
          isSupported: false,
        },
      ]);

      const capabilities = await getCapabilities(
        getCapabilitiesHooks,
        messenger,
        FROM_MOCK,
        [CHAIN_ID_MOCK],
      );

      expect(capabilities).toStrictEqual({});
    });

    it('does not return alternateGasFees if smart transaction are not supported and also 7702 but not relay of transaction', async () => {
      getIsSmartTransactionMock.mockReturnValue(false);
      isRelaySupportedMock.mockResolvedValue(false);
      isAtomicBatchSupportedMock.mockResolvedValueOnce([
        {
          chainId: CHAIN_ID_MOCK,
          delegationAddress: DELEGATION_ADDRESS_MOCK,
          isSupported: true,
        },
      ]);

      const capabilities = await getCapabilities(
        getCapabilitiesHooks,
        messenger,
        FROM_MOCK,
        [CHAIN_ID_MOCK],
      );

      expect(capabilities).toStrictEqual({
        [CHAIN_ID_MOCK]: {
          atomic: {
            status: 'supported',
          },
        },
      });
    });

    it('returns alternateGasFees true if send bundle is supported', async () => {
      isAtomicBatchSupportedMock.mockResolvedValueOnce([
        {
          chainId: CHAIN_ID_MOCK,
          delegationAddress: DELEGATION_ADDRESS_MOCK,
          isSupported: true,
        },
      ]);
      getSendBundleSupportedChainsMock.mockResolvedValue({
        [CHAIN_ID_MOCK]: true,
      });

      const capabilities = await getCapabilities(
        getCapabilitiesHooks,
        messenger,
        FROM_MOCK,
        [CHAIN_ID_MOCK],
      );

      expect(capabilities).toStrictEqual({
        [CHAIN_ID_MOCK]: {
          atomic: {
            status: 'supported',
          },
          alternateGasFees: {
            supported: true,
          },
        },
      });
    });

    it('does not add alternateGasFees property if send bundle is not supported', async () => {
      isRelaySupportedMock.mockResolvedValue(false);
      getSendBundleSupportedChainsMock.mockResolvedValue({
        [CHAIN_ID_MOCK]: false,
      });

      const capabilities = await getCapabilities(
        getCapabilitiesHooks,
        messenger,
        FROM_MOCK,
        [CHAIN_ID_MOCK],
      );

      expect(capabilities).toStrictEqual({
        [CHAIN_ID_MOCK]: {
          atomic: {
            status: 'ready',
          },
        },
      });
    });

    it('fetches all network configurations when chainIds is undefined', async () => {
      const networkConfigurationsMock = {
        '0x1': { chainId: '0x1' },
        '0x89': { chainId: '0x89' },
      };

      rootMessenger.registerActionHandler(
        'NetworkController:getState',
        vi.fn().mockReturnValue({
          networkConfigurationsByChainId: networkConfigurationsMock,
        }),
      );

      isAtomicBatchSupportedMock.mockResolvedValueOnce([
        {
          chainId: '0x1',
          delegationAddress: DELEGATION_ADDRESS_MOCK,
          isSupported: true,
        },
        {
          chainId: '0x89',
          delegationAddress: undefined,
          isSupported: false,
          upgradeContractAddress: DELEGATION_ADDRESS_MOCK,
        },
      ]);

      const capabilities = await getCapabilities(
        getCapabilitiesHooks,
        messenger,
        FROM_MOCK,
        undefined,
      );

      expect(capabilities).toStrictEqual({
        '0x1': {
          atomic: {
            status: 'supported',
          },
          alternateGasFees: {
            supported: true,
          },
        },
        '0x89': {
          atomic: {
            status: 'ready',
          },
        },
      });
    });

    it('includes auxiliary funds capability when supported', async () => {
      isAtomicBatchSupportedMock.mockResolvedValueOnce([
        {
          chainId: CHAIN_ID_MOCK,
          delegationAddress: DELEGATION_ADDRESS_MOCK,
          isSupported: true,
        },
      ]);

      isAuxiliaryFundsSupportedMock.mockReturnValue(true);

      const capabilities = await getCapabilities(
        getCapabilitiesHooks,
        messenger,
        FROM_MOCK,
        [CHAIN_ID_MOCK],
      );

      expect(capabilities).toStrictEqual({
        [CHAIN_ID_MOCK]: {
          atomic: {
            status: 'supported',
          },
          alternateGasFees: {
            supported: true,
          },
          auxiliaryFunds: {
            supported: true,
          },
        },
      });
    });

    it('does not include auxiliary funds capability when not supported', async () => {
      isAtomicBatchSupportedMock.mockResolvedValueOnce([
        {
          chainId: CHAIN_ID_MOCK,
          delegationAddress: DELEGATION_ADDRESS_MOCK,
          isSupported: true,
        },
      ]);

      isAuxiliaryFundsSupportedMock.mockReturnValue(false);

      const capabilities = await getCapabilities(
        getCapabilitiesHooks,
        messenger,
        FROM_MOCK,
        [CHAIN_ID_MOCK],
      );

      expect(capabilities).toStrictEqual({
        [CHAIN_ID_MOCK]: {
          atomic: {
            status: 'supported',
          },
          alternateGasFees: {
            supported: true,
          },
        },
      });
    });

    it('includes gasSponsorship capability when enabled for supported 7702 and relay chain', async () => {
      isAtomicBatchSupportedMock.mockResolvedValueOnce([
        {
          chainId: CHAIN_ID_MOCK,
          delegationAddress: DELEGATION_ADDRESS_MOCK,
          isSupported: true,
        },
      ]);
      getSentinelNetworksMock.mockResolvedValueOnce({
        [CHAIN_ID_DECIMAL_MOCK]: {
          ...SENTINEL_NETWORK_BASE_MOCK,
          sponsorship: { enabled: true },
        },
      });

      const capabilities = await getCapabilities(
        getCapabilitiesHooks,
        messenger,
        FROM_MOCK,
        [CHAIN_ID_MOCK],
      );

      expect(capabilities).toStrictEqual({
        [CHAIN_ID_MOCK]: {
          alternateGasFees: {
            supported: true,
          },
          atomic: {
            status: 'supported',
          },
          gasSponsorship: {
            supported: true,
          },
        },
      });
    });

    it('includes gasSponsorship capability when enabled for smart transaction sendBundle chain', async () => {
      isAtomicBatchSupportedMock.mockResolvedValueOnce([]);
      getIsSmartTransactionMock.mockReturnValue(true);
      getSendBundleSupportedChainsMock.mockResolvedValue({
        [CHAIN_ID_MOCK]: true,
      });
      getSentinelNetworksMock.mockResolvedValueOnce({
        [CHAIN_ID_DECIMAL_MOCK]: {
          ...SENTINEL_NETWORK_BASE_MOCK,
          sponsorship: { enabled: true },
        },
      });

      const capabilities = await getCapabilities(
        getCapabilitiesHooks,
        messenger,
        FROM_MOCK,
        [CHAIN_ID_MOCK],
      );

      expect(capabilities).toStrictEqual({
        [CHAIN_ID_MOCK]: {
          alternateGasFees: {
            supported: true,
          },
          gasSponsorship: {
            supported: true,
          },
        },
      });
    });

    it('omits gasSponsorship capability when disabled for chain', async () => {
      isAtomicBatchSupportedMock.mockResolvedValueOnce([
        {
          chainId: CHAIN_ID_MOCK,
          delegationAddress: DELEGATION_ADDRESS_MOCK,
          isSupported: true,
        },
      ]);
      getSentinelNetworksMock.mockResolvedValueOnce({
        [CHAIN_ID_DECIMAL_MOCK]: {
          ...SENTINEL_NETWORK_BASE_MOCK,
          sponsorship: { enabled: false },
        },
      });

      const capabilities = await getCapabilities(
        getCapabilitiesHooks,
        messenger,
        FROM_MOCK,
        [CHAIN_ID_MOCK],
      );

      expect(capabilities).toStrictEqual({
        [CHAIN_ID_MOCK]: {
          alternateGasFees: {
            supported: true,
          },
          atomic: {
            status: 'supported',
          },
        },
      });
    });

    it('omits gasSponsorship capability when sponsorship field is missing for chain', async () => {
      isAtomicBatchSupportedMock.mockResolvedValueOnce([
        {
          chainId: CHAIN_ID_MOCK,
          delegationAddress: DELEGATION_ADDRESS_MOCK,
          isSupported: true,
        },
      ]);
      getSentinelNetworksMock.mockResolvedValueOnce({
        [CHAIN_ID_DECIMAL_MOCK]: SENTINEL_NETWORK_BASE_MOCK,
      });

      const capabilities = await getCapabilities(
        getCapabilitiesHooks,
        messenger,
        FROM_MOCK,
        [CHAIN_ID_MOCK],
      );

      expect(capabilities).toStrictEqual({
        [CHAIN_ID_MOCK]: {
          alternateGasFees: {
            supported: true,
          },
          atomic: {
            status: 'supported',
          },
        },
      });
    });

    it('omits gasSponsorship capability for unsupported hardware account', async () => {
      isAtomicBatchSupportedMock.mockResolvedValueOnce([
        {
          chainId: CHAIN_ID_MOCK,
          delegationAddress: DELEGATION_ADDRESS_MOCK,
          isSupported: true,
        },
      ]);
      getIsSmartTransactionMock.mockReturnValue(true);
      getSentinelNetworksMock.mockResolvedValue({
        [CHAIN_ID_DECIMAL_MOCK]: {
          ...SENTINEL_NETWORK_BASE_MOCK,
          sponsorship: { enabled: true },
        },
      });

      const capabilities = await getCapabilities(
        getCapabilitiesHooks,
        messenger,
        FROM_MOCK_HARDWARE,
        [CHAIN_ID_MOCK],
      );

      expect(capabilities[CHAIN_ID_MOCK]?.gasSponsorship).toBeUndefined();
      expect(getSentinelNetworksMock).not.toHaveBeenCalled();
    });

    it('omits gasSponsorship capability when transaction simulations are disabled', async () => {
      getPreferencesStateMock.mockReturnValue({
        useTransactionSimulations: false,
      } as unknown as PreferencesState);
      isAtomicBatchSupportedMock.mockResolvedValueOnce([
        {
          chainId: CHAIN_ID_MOCK,
          delegationAddress: DELEGATION_ADDRESS_MOCK,
          isSupported: true,
        },
      ]);
      getSentinelNetworksMock.mockResolvedValue({
        [CHAIN_ID_DECIMAL_MOCK]: {
          ...SENTINEL_NETWORK_BASE_MOCK,
          sponsorship: { enabled: true },
        },
      });

      const capabilities = await getCapabilities(
        getCapabilitiesHooks,
        messenger,
        FROM_MOCK,
        [CHAIN_ID_MOCK],
      );

      expect(capabilities).toStrictEqual({
        [CHAIN_ID_MOCK]: {
          atomic: {
            status: 'supported',
          },
        },
      });
      expect(getSentinelNetworksMock).not.toHaveBeenCalled();
    });

    it('omits gasSponsorship capability when neither smart transaction sendBundle nor 7702 relay is supported', async () => {
      getIsSmartTransactionMock.mockReturnValue(false);
      isRelaySupportedMock.mockResolvedValue(false);
      isAtomicBatchSupportedMock.mockResolvedValueOnce([
        {
          chainId: CHAIN_ID_MOCK,
          delegationAddress: DELEGATION_ADDRESS_MOCK,
          isSupported: true,
        },
      ]);
      getSentinelNetworksMock.mockResolvedValue({
        [CHAIN_ID_DECIMAL_MOCK]: {
          ...SENTINEL_NETWORK_BASE_MOCK,
          sponsorship: { enabled: true },
        },
      });

      const capabilities = await getCapabilities(
        getCapabilitiesHooks,
        messenger,
        FROM_MOCK,
        [CHAIN_ID_MOCK],
      );

      expect(capabilities).toStrictEqual({
        [CHAIN_ID_MOCK]: {
          atomic: {
            status: 'supported',
          },
        },
      });
      expect(getSentinelNetworksMock).not.toHaveBeenCalled();
    });

    it('calls SentinelApiService:getNetworks once across multiple chains', async () => {
      const chainIdOne = '0x1';
      const chainIdTwo = '0x89';

      isAtomicBatchSupportedMock.mockResolvedValueOnce([
        {
          chainId: chainIdOne,
          delegationAddress: DELEGATION_ADDRESS_MOCK,
          isSupported: true,
        },
        {
          chainId: chainIdTwo,
          delegationAddress: DELEGATION_ADDRESS_MOCK,
          isSupported: true,
        },
      ]);
      getSentinelNetworksMock.mockResolvedValueOnce({
        '1': {
          ...SENTINEL_NETWORK_BASE_MOCK,
          chainID: 1,
          sponsorship: { enabled: true },
        },
        '137': {
          ...SENTINEL_NETWORK_BASE_MOCK,
          chainID: 137,
          sponsorship: { enabled: false },
        },
      });

      const capabilities = await getCapabilities(
        getCapabilitiesHooks,
        messenger,
        FROM_MOCK,
        [chainIdOne, chainIdTwo],
      );

      expect(getSentinelNetworksMock).toHaveBeenCalledTimes(1);
      expect(capabilities).toStrictEqual({
        [chainIdOne]: {
          alternateGasFees: {
            supported: true,
          },
          atomic: {
            status: 'supported',
          },
          gasSponsorship: {
            supported: true,
          },
        },
        [chainIdTwo]: {
          alternateGasFees: {
            supported: true,
          },
          atomic: {
            status: 'supported',
          },
        },
      });
    });

    it('propagates errors thrown by SentinelApiService:getNetworks', async () => {
      isAtomicBatchSupportedMock.mockResolvedValueOnce([
        {
          chainId: CHAIN_ID_MOCK,
          delegationAddress: DELEGATION_ADDRESS_MOCK,
          isSupported: true,
        },
      ]);
      getSentinelNetworksMock.mockRejectedValueOnce(
        new Error('Sentinel lookup failed'),
      );

      await expect(
        getCapabilities(getCapabilitiesHooks, messenger, FROM_MOCK, [
          CHAIN_ID_MOCK,
        ]),
      ).rejects.toThrow('Sentinel lookup failed');
    });
  });
});
