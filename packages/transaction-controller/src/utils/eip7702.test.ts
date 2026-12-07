import { Messenger, MOCK_ANY_NAMESPACE } from '@metamask/messenger';
import type {
  MockAnyNamespace,
  MessengerActions,
  MessengerEvents,
} from '@metamask/messenger';
import type { NetworkClientId } from '@metamask/network-controller';
import type { Hex } from '@metamask/utils';
import { remove0x } from '@metamask/utils';
import type { MockedFunction } from 'vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type {
  KeyringControllerGetStateAction,
  KeyringControllerSignEip7702AuthorizationAction,
} from '../../../keyring-controller/src/index.js';
import type { TransactionControllerMessenger } from '../TransactionController.js';
import { TransactionStatus } from '../types.js';
import type { AuthorizationList } from '../types.js';
import type { TransactionMeta } from '../types.js';
import {
  DELEGATION_PREFIX,
  DELEGATION_PREFIX_ECDSA_DISABLED,
  decodeAuthorizationSignature,
  doesAccountSupportEIP7702,
  doesChainSupportEIP7702,
  generateEIP7702BatchTransaction,
  getAuthorizationAuthority,
  getDelegationAddress,
  isECDSADisabledDelegation,
  isAccountUpgradedToEIP7702,
  recoverAuthorizationAuthority,
  signAuthorizationList,
  updateEIP7702BatchData,
} from './eip7702.js';
import {
  getEIP7702ContractAddresses,
  getEIP7702SupportedChains,
} from './feature-flags.js';
import { rpcRequest } from './provider.js';

vi.mock('../utils/feature-flags');

vi.mock('./provider', () => ({
  rpcRequest: vi.fn(),
}));

const CHAIN_ID_MOCK = '0xab12';
const CHAIN_ID_2_MOCK = '0x456';
const ADDRESS_MOCK = '0x1234567890123456789012345678901234567890';
const ADDRESS_2_MOCK = '0x0987654321098765432109876543210987654321';
const ADDRESS_3_MOCK = '0xabcdefabcdefabcdefabcdefabcdefabcdefabcd';
const PUBLIC_KEY_MOCK = '0x112233';
const NETWORK_CLIENT_ID_MOCK = 'testNetworkClientId' as NetworkClientId;

const DATA_MOCK =
  '0xe9ae5c530100000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000004000000000000000000000000000000000000000000000000000000000000001c000000000000000000000000000000000000000000000000000000000000000200000000000000000000000000000000000000000000000000000000000000002000000000000000000000000000000000000000000000000000000000000004000000000000000000000000000000000000000000000000000000000000000e000000000000000000000000009876543210987654321098765432109876543210000000000000000000000000000000000000000000000000000000000005678000000000000000000000000000000000000000000000000000000000000006000000000000000000000000000000000000000000000000000000000000000021234000000000000000000000000000000000000000000000000000000000000000000000000000000000000abcdefabcdefabcdefabcdefabcdefabcdefabcd000000000000000000000000000000000000000000000000000000000000def0000000000000000000000000000000000000000000000000000000000000006000000000000000000000000000000000000000000000000000000000000000029abc000000000000000000000000000000000000000000000000000000000000';

const DATA_NON_ATOMIC_MOCK =
  '0xe9ae5c530101000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000004000000000000000000000000000000000000000000000000000000000000001c000000000000000000000000000000000000000000000000000000000000000200000000000000000000000000000000000000000000000000000000000000002000000000000000000000000000000000000000000000000000000000000004000000000000000000000000000000000000000000000000000000000000000e000000000000000000000000009876543210987654321098765432109876543210000000000000000000000000000000000000000000000000000000000005678000000000000000000000000000000000000000000000000000000000000006000000000000000000000000000000000000000000000000000000000000000021234000000000000000000000000000000000000000000000000000000000000000000000000000000000000abcdefabcdefabcdefabcdefabcdefabcdefabcd000000000000000000000000000000000000000000000000000000000000def0000000000000000000000000000000000000000000000000000000000000006000000000000000000000000000000000000000000000000000000000000000029abc000000000000000000000000000000000000000000000000000000000000';

const DATA_EMPTY_MOCK =
  '0xe9ae5c5301000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000040000000000000000000000000000000000000000000000000000000000000004000000000000000000000000000000000000000000000000000000000000000200000000000000000000000000000000000000000000000000000000000000000';

const DATA_MISSING_PROPS_MOCK =
  '0xe9ae5c5301000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000040000000000000000000000000000000000000000000000000000000000000018000000000000000000000000000000000000000000000000000000000000000200000000000000000000000000000000000000000000000000000000000000002000000000000000000000000000000000000000000000000000000000000004000000000000000000000000000000000000000000000000000000000000000c000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000006000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000600000000000000000000000000000000000000000000000000000000000000000';

const AUTHORIZATION_SIGNATURE_MOCK =
  '0xf85c827a6994663f3ad617193148711d28f5334ee4ed070166028080a040e292da533253143f134643a03405f1af1de1d305526f44ed27e62061368d4ea051cfb0af34e491aa4d6796dececf95569088322e116c4b2f312bb23f20699269';

const AUTHORIZATION_SIGNATURE_2_MOCK =
  '0x82d5b4845dfc808802480749c30b0e02d6d7817061ba141d2d1dcd520f9b65c59d0b985134dc2958a9981ce3b5d1061176313536e6da35852cfae41404f53ef31b624206f3bc543ca6710e02d58b909538d6e2445cea94dfd39737fbc0b3';

const TRANSACTION_META_MOCK: TransactionMeta = {
  chainId: CHAIN_ID_MOCK,
  id: '123-456',
  networkClientId: 'network-client-id',
  status: TransactionStatus.unapproved,
  time: 1234567890,
  txParams: {
    from: '0x',
    nonce: '0x123',
  },
};

const AUTHORIZATION_LIST_MOCK: AuthorizationList = [
  {
    address: '0x1234567890123456789012345678901234567890',
    chainId: CHAIN_ID_2_MOCK,
    nonce: '0x456',
  },
];

describe('EIP-7702 Utils', () => {
  let rootMessenger: Messenger<
    MockAnyNamespace,
    MessengerActions<TransactionControllerMessenger>,
    MessengerEvents<TransactionControllerMessenger>
  >;

  const rpcRequestMock = vi.mocked(rpcRequest);
  let controllerMessenger: TransactionControllerMessenger;

  const getEIP7702SupportedChainsMock = vi.mocked(getEIP7702SupportedChains);

  const getEIP7702ContractAddressesMock = vi.mocked(
    getEIP7702ContractAddresses,
  );

  let getKeyringStateMock: MockedFunction<
    KeyringControllerGetStateAction['handler']
  >;

  let signAuthorizationMock: MockedFunction<
    KeyringControllerSignEip7702AuthorizationAction['handler']
  >;

  beforeEach(() => {
    vi.resetAllMocks();

    rootMessenger = new Messenger({ namespace: MOCK_ANY_NAMESPACE });

    getKeyringStateMock = vi.fn().mockReturnValue({
      isUnlocked: true,
      keyrings: [],
    });

    signAuthorizationMock = vi
      .fn()
      .mockResolvedValue(AUTHORIZATION_SIGNATURE_MOCK);

    const keyringControllerMessenger = new Messenger<
      'KeyringController',
      | KeyringControllerGetStateAction
      | KeyringControllerSignEip7702AuthorizationAction,
      never,
      typeof rootMessenger
    >({
      namespace: 'KeyringController',
      parent: rootMessenger,
    });
    keyringControllerMessenger.registerActionHandler(
      'KeyringController:getState',
      getKeyringStateMock,
    );
    keyringControllerMessenger.registerActionHandler(
      'KeyringController:signEip7702Authorization',
      signAuthorizationMock,
    );

    controllerMessenger = new Messenger({
      namespace: 'TransactionController',
      parent: rootMessenger,
    });
    rootMessenger.delegate({
      messenger: controllerMessenger,
      actions: [
        'KeyringController:getState',
        'KeyringController:signEip7702Authorization',
      ],
    });
  });

  describe('signAuthorizationList', () => {
    it('returns undefined if no authorization list is provided', async () => {
      expect(
        await signAuthorizationList({
          authorizationList: undefined,
          messenger: controllerMessenger,
          transactionMeta: TRANSACTION_META_MOCK,
        }),
      ).toBeUndefined();
    });

    it('populates signature properties', async () => {
      const result = await signAuthorizationList({
        authorizationList: AUTHORIZATION_LIST_MOCK,
        messenger: controllerMessenger,
        transactionMeta: TRANSACTION_META_MOCK,
      });

      expect(result).toStrictEqual([
        {
          address: AUTHORIZATION_LIST_MOCK[0].address,
          chainId: AUTHORIZATION_LIST_MOCK[0].chainId,
          nonce: AUTHORIZATION_LIST_MOCK[0].nonce,
          r: '0xf85c827a6994663f3ad617193148711d28f5334ee4ed070166028080a040e292',
          s: '0xda533253143f134643a03405f1af1de1d305526f44ed27e62061368d4ea051cf',
          yParity: '0x1',
        },
      ]);
    });

    it('populates signature properties for multiple authorizations', async () => {
      signAuthorizationMock
        .mockReset()
        .mockResolvedValueOnce(AUTHORIZATION_SIGNATURE_MOCK)
        .mockResolvedValueOnce(AUTHORIZATION_SIGNATURE_2_MOCK);

      const result = await signAuthorizationList({
        authorizationList: [
          AUTHORIZATION_LIST_MOCK[0],
          AUTHORIZATION_LIST_MOCK[0],
        ],
        messenger: controllerMessenger,
        transactionMeta: TRANSACTION_META_MOCK,
      });

      expect(result).toStrictEqual([
        {
          address: AUTHORIZATION_LIST_MOCK[0].address,
          chainId: AUTHORIZATION_LIST_MOCK[0].chainId,
          nonce: AUTHORIZATION_LIST_MOCK[0].nonce,
          r: '0xf85c827a6994663f3ad617193148711d28f5334ee4ed070166028080a040e292',
          s: '0xda533253143f134643a03405f1af1de1d305526f44ed27e62061368d4ea051cf',
          yParity: '0x1',
        },
        {
          address: AUTHORIZATION_LIST_MOCK[0].address,
          chainId: AUTHORIZATION_LIST_MOCK[0].chainId,
          nonce: AUTHORIZATION_LIST_MOCK[0].nonce,
          r: '0x82d5b4845dfc808802480749c30b0e02d6d7817061ba141d2d1dcd520f9b65c5',
          s: '0x9d0b985134dc2958a9981ce3b5d1061176313536e6da35852cfae41404f53ef3',
          yParity: '0x0',
        },
      ]);
    });

    it('uses transaction chain ID if not specified', async () => {
      const result = await signAuthorizationList({
        authorizationList: [
          { ...AUTHORIZATION_LIST_MOCK[0], chainId: undefined },
        ],
        messenger: controllerMessenger,
        transactionMeta: TRANSACTION_META_MOCK,
      });

      expect(result?.[0]?.chainId).toStrictEqual(TRANSACTION_META_MOCK.chainId);
    });

    it('uses transaction nonce + 1 if not specified', async () => {
      const result = await signAuthorizationList({
        authorizationList: [
          { ...AUTHORIZATION_LIST_MOCK[0], nonce: undefined },
        ],
        messenger: controllerMessenger,
        transactionMeta: TRANSACTION_META_MOCK,
      });

      expect(result?.[0]?.nonce).toBe('0x124');
    });

    it('uses incrementing transaction nonce for multiple authorizations if not specified', async () => {
      const result = await signAuthorizationList({
        authorizationList: [
          { ...AUTHORIZATION_LIST_MOCK[0], nonce: undefined },
          { ...AUTHORIZATION_LIST_MOCK[0], nonce: undefined },
          { ...AUTHORIZATION_LIST_MOCK[0], nonce: undefined },
        ],
        messenger: controllerMessenger,
        transactionMeta: TRANSACTION_META_MOCK,
      });

      expect(result?.[0]?.nonce).toBe('0x124');
      expect(result?.[1]?.nonce).toBe('0x125');
      expect(result?.[2]?.nonce).toBe('0x126');
    });

    it('strips leading zeroes from signature r and s to produce RLP-canonical hex', async () => {
      const signatureWithLeadingZeros =
        `0x0abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456781122334455667788990011223344556677889900112233445566778899001122${'1c'}` as Hex;

      signAuthorizationMock
        .mockReset()
        .mockResolvedValueOnce(signatureWithLeadingZeros);

      const result = await signAuthorizationList({
        authorizationList: AUTHORIZATION_LIST_MOCK,
        messenger: controllerMessenger,
        transactionMeta: TRANSACTION_META_MOCK,
      });

      expect(result?.[0]?.r).toBe(
        '0xabcdef0123456789abcdef0123456789abcdef0123456789abcdef012345678',
      );
      expect(result?.[0]?.s).toBe(
        '0x1122334455667788990011223344556677889900112233445566778899001122',
      );
      expect(result?.[0]?.yParity).toBe('0x1');
    });

    it('retains pre-signed authorizations without re-signing', async () => {
      const preSignedAuthorization = {
        address: AUTHORIZATION_LIST_MOCK[0].address,
        chainId: AUTHORIZATION_LIST_MOCK[0].chainId,
        nonce: AUTHORIZATION_LIST_MOCK[0].nonce,
        r: '0xpreSignedR' as Hex,
        s: '0xpreSignedS' as Hex,
        yParity: '0x0' as Hex,
      };

      const result = await signAuthorizationList({
        authorizationList: [
          preSignedAuthorization,
          { address: AUTHORIZATION_LIST_MOCK[0].address },
        ],
        messenger: controllerMessenger,
        transactionMeta: TRANSACTION_META_MOCK,
      });

      expect(signAuthorizationMock).toHaveBeenCalledTimes(1);
      expect(result).toStrictEqual([
        preSignedAuthorization,
        {
          address: AUTHORIZATION_LIST_MOCK[0].address,
          chainId: TRANSACTION_META_MOCK.chainId,
          nonce: '0x125',
          r: '0xf85c827a6994663f3ad617193148711d28f5334ee4ed070166028080a040e292',
          s: '0xda533253143f134643a03405f1af1de1d305526f44ed27e62061368d4ea051cf',
          yParity: '0x1',
        },
      ]);
    });
  });

  describe('recoverAuthorizationAuthority', () => {
    it('recovers the signer of a valid EIP-7702 authorization', () => {
      const authorization = {
        address: '0xcccccccccccccccccccccccccccccccccccccccc' as Hex,
        chainId: '0x1' as Hex,
        nonce: '0x6' as Hex,
        r: '0xe2582357434f268c18dd7e2920dd3a911bfc6fc5e498bf7eb33fa0f484bd1488' as Hex,
        s: '0x6300c28d38a634904af92933b5b31433536a7cee8a505945c13ade9f3a1a5427' as Hex,
        yParity: '0x0' as Hex,
      };

      expect(recoverAuthorizationAuthority(authorization)).toBe(
        '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266',
      );
    });

    it('returns undefined for an invalid signature', () => {
      const authorization = {
        address: '0xcccccccccccccccccccccccccccccccccccccccc' as Hex,
        chainId: '0x1' as Hex,
        nonce: '0x6' as Hex,
        r: '0x0' as Hex,
        s: '0x0' as Hex,
        yParity: '0x0' as Hex,
      };

      expect(recoverAuthorizationAuthority(authorization)).toBeUndefined();
    });
  });

  describe('getAuthorizationAuthority', () => {
    it('returns the transaction sender for unsigned authorizations', () => {
      expect(
        getAuthorizationAuthority(
          { address: '0xcccccccccccccccccccccccccccccccccccccccc' },
          '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266',
        ),
      ).toBe('0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266');
    });

    it('recovers the signer for signed authorizations', () => {
      expect(
        getAuthorizationAuthority(
          {
            address: '0xcccccccccccccccccccccccccccccccccccccccc',
            chainId: '0x1',
            nonce: '0x6',
            r: '0xe2582357434f268c18dd7e2920dd3a911bfc6fc5e498bf7eb33fa0f484bd1488',
            s: '0x6300c28d38a634904af92933b5b31433536a7cee8a505945c13ade9f3a1a5427',
            yParity: '0x0',
          },
          '0xother',
        ),
      ).toBe('0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266');
    });
  });

  describe('decodeAuthorizationSignature', () => {
    it('decodes a signature with no leading zeros into r, s, and yParity', () => {
      const result = decodeAuthorizationSignature(AUTHORIZATION_SIGNATURE_MOCK);

      expect(result).toStrictEqual({
        r: '0xf85c827a6994663f3ad617193148711d28f5334ee4ed070166028080a040e292',
        s: '0xda533253143f134643a03405f1af1de1d305526f44ed27e62061368d4ea051cf',
        yParity: '0x1',
      });
    });

    it('strips a single leading zero nibble from r', () => {
      const signature =
        `0x0abcdef0123456789abcdef0123456789abcdef0123456789abcdef012345678${'1122334455667788990011223344556677889900112233445566778899001122'}1b` as Hex;

      const result = decodeAuthorizationSignature(signature);

      expect(result.r).toBe(
        '0xabcdef0123456789abcdef0123456789abcdef0123456789abcdef012345678',
      );
      expect(result.s).toBe(
        '0x1122334455667788990011223344556677889900112233445566778899001122',
      );
    });

    it('strips multiple leading zero bytes from r', () => {
      const signature =
        `0x000000abcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd${'1122334455667788990011223344556677889900112233445566778899001122'}1b` as Hex;

      const result = decodeAuthorizationSignature(signature);

      expect(result.r).toBe(
        '0xabcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd',
      );
    });

    it('returns 0x0 when r is all zeroes (canonical zero)', () => {
      const signature =
        `0x0000000000000000000000000000000000000000000000000000000000000000${'1122334455667788990011223344556677889900112233445566778899001122'}1b` as Hex;

      const result = decodeAuthorizationSignature(signature);

      expect(result.r).toBe('0x0');
    });

    it('returns yParity 0x0 when v is 27', () => {
      const signature =
        `0xf85c827a6994663f3ad617193148711d28f5334ee4ed070166028080a040e292da533253143f134643a03405f1af1de1d305526f44ed27e62061368d4ea051cf1b` as Hex;

      const result = decodeAuthorizationSignature(signature);

      expect(result.yParity).toBe('0x0');
    });

    it('returns yParity 0x1 when v is 28', () => {
      const signature =
        `0xf85c827a6994663f3ad617193148711d28f5334ee4ed070166028080a040e292da533253143f134643a03405f1af1de1d305526f44ed27e62061368d4ea051cf1c` as Hex;

      const result = decodeAuthorizationSignature(signature);

      expect(result.yParity).toBe('0x1');
    });
  });

  describe('doesChainSupportEIP7702', () => {
    it('returns true if chain ID in feature flag list', () => {
      getEIP7702SupportedChainsMock.mockReturnValue([
        CHAIN_ID_2_MOCK,
        CHAIN_ID_MOCK,
      ]);

      expect(doesChainSupportEIP7702(CHAIN_ID_MOCK, controllerMessenger)).toBe(
        true,
      );
    });

    it('returns false if chain ID not in feature flag list', () => {
      getEIP7702SupportedChainsMock.mockReturnValue([CHAIN_ID_2_MOCK]);

      expect(doesChainSupportEIP7702(CHAIN_ID_MOCK, controllerMessenger)).toBe(
        false,
      );
    });

    it('returns true if chain ID in feature flag list with alternate case', () => {
      getEIP7702SupportedChainsMock.mockReturnValue([
        CHAIN_ID_2_MOCK,
        CHAIN_ID_MOCK.toUpperCase() as Hex,
      ]);

      expect(doesChainSupportEIP7702(CHAIN_ID_MOCK, controllerMessenger)).toBe(
        true,
      );
    });
  });

  describe('doesAccountSupportEIP7702', () => {
    it('returns true for HD Key Tree keyring', () => {
      getKeyringStateMock.mockReturnValue({
        isUnlocked: true,
        keyrings: [
          {
            type: 'HD Key Tree',
            accounts: [ADDRESS_MOCK],
            metadata: { id: 'hd', name: 'HD Key Tree' },
          },
        ],
      });

      expect(doesAccountSupportEIP7702(controllerMessenger, ADDRESS_MOCK)).toBe(
        true,
      );
    });

    it('returns true for Simple Key Pair keyring', () => {
      getKeyringStateMock.mockReturnValue({
        isUnlocked: true,
        keyrings: [
          {
            type: 'Simple Key Pair',
            accounts: [ADDRESS_MOCK],
            metadata: { id: 'simple', name: 'Simple Key Pair' },
          },
        ],
      });

      expect(doesAccountSupportEIP7702(controllerMessenger, ADDRESS_MOCK)).toBe(
        true,
      );
    });

    it('returns true for Money Keyring', () => {
      getKeyringStateMock.mockReturnValue({
        isUnlocked: true,
        keyrings: [
          {
            type: 'Money Keyring',
            accounts: [ADDRESS_MOCK],
            metadata: { id: 'money', name: 'Money Keyring' },
          },
        ],
      });

      expect(doesAccountSupportEIP7702(controllerMessenger, ADDRESS_MOCK)).toBe(
        true,
      );
    });

    it('returns true for MPC Money Keyring', () => {
      getKeyringStateMock.mockReturnValue({
        isUnlocked: true,
        keyrings: [
          {
            type: 'MPC Money Keyring',
            accounts: [ADDRESS_MOCK],
            metadata: { id: 'mpc-money', name: 'MPC Money Keyring' },
          },
        ],
      });

      expect(doesAccountSupportEIP7702(controllerMessenger, ADDRESS_MOCK)).toBe(
        true,
      );
    });

    it('returns false for unsupported keyring type', () => {
      getKeyringStateMock.mockReturnValue({
        isUnlocked: true,
        keyrings: [
          {
            type: 'Ledger Hardware',
            accounts: [ADDRESS_MOCK],
            metadata: { id: 'ledger', name: 'Ledger Hardware' },
          },
        ],
      });

      expect(doesAccountSupportEIP7702(controllerMessenger, ADDRESS_MOCK)).toBe(
        false,
      );
    });

    it('returns false when account is not found in any keyring', () => {
      getKeyringStateMock.mockReturnValue({
        isUnlocked: true,
        keyrings: [
          {
            type: 'Ledger Hardware',
            accounts: [ADDRESS_2_MOCK],
            metadata: { id: 'ledger', name: 'Ledger Hardware' },
          },
        ],
      });

      expect(doesAccountSupportEIP7702(controllerMessenger, ADDRESS_MOCK)).toBe(
        false,
      );
    });

    it('matches account addresses case-insensitively', () => {
      getKeyringStateMock.mockReturnValue({
        isUnlocked: true,
        keyrings: [
          {
            type: 'HD Key Tree',
            accounts: [ADDRESS_MOCK.toUpperCase()],
            metadata: { id: 'hd', name: 'HD Key Tree' },
          },
        ],
      });

      expect(doesAccountSupportEIP7702(controllerMessenger, ADDRESS_MOCK)).toBe(
        true,
      );
    });
  });

  describe('isAccountUpgradedToEIP7702', () => {
    it('returns true if delegation matches feature flag', async () => {
      getEIP7702ContractAddressesMock.mockReturnValue([ADDRESS_2_MOCK]);

      rpcRequestMock.mockResolvedValueOnce(
        `${DELEGATION_PREFIX}${remove0x(ADDRESS_2_MOCK)}`,
      );

      expect(
        await isAccountUpgradedToEIP7702(
          ADDRESS_MOCK,
          CHAIN_ID_MOCK,
          PUBLIC_KEY_MOCK,
          controllerMessenger,
          NETWORK_CLIENT_ID_MOCK,
        ),
      ).toStrictEqual({
        delegationAddress: ADDRESS_2_MOCK,
        isSupported: true,
      });
    });

    it('returns true if delegation matches feature flag with alternate case', async () => {
      getEIP7702ContractAddressesMock.mockReturnValue([
        ADDRESS_3_MOCK.toUpperCase() as Hex,
      ]);

      rpcRequestMock.mockResolvedValueOnce(
        `${DELEGATION_PREFIX}${remove0x(ADDRESS_3_MOCK)}`,
      );

      expect(
        await isAccountUpgradedToEIP7702(
          ADDRESS_MOCK,
          CHAIN_ID_MOCK.toUpperCase() as Hex,
          PUBLIC_KEY_MOCK,
          controllerMessenger,
          NETWORK_CLIENT_ID_MOCK,
        ),
      ).toStrictEqual({
        delegationAddress: ADDRESS_3_MOCK,
        isSupported: true,
      });
    });

    it('returns false if delegation does not match feature flag', async () => {
      getEIP7702ContractAddressesMock.mockReturnValue([ADDRESS_3_MOCK]);

      rpcRequestMock.mockResolvedValueOnce(
        `${DELEGATION_PREFIX}${remove0x(ADDRESS_2_MOCK)}`,
      );

      expect(
        await isAccountUpgradedToEIP7702(
          ADDRESS_MOCK,
          CHAIN_ID_MOCK,
          PUBLIC_KEY_MOCK,
          controllerMessenger,
          NETWORK_CLIENT_ID_MOCK,
        ),
      ).toStrictEqual({
        delegationAddress: ADDRESS_2_MOCK,
        isSupported: false,
      });
    });

    it('returns false if empty code', async () => {
      getEIP7702ContractAddressesMock.mockReturnValue([ADDRESS_3_MOCK]);

      rpcRequestMock.mockResolvedValueOnce('0x');

      expect(
        await isAccountUpgradedToEIP7702(
          ADDRESS_MOCK,
          CHAIN_ID_MOCK,
          PUBLIC_KEY_MOCK,
          controllerMessenger,
          NETWORK_CLIENT_ID_MOCK,
        ),
      ).toStrictEqual({
        delegationAddress: undefined,
        isSupported: false,
      });
    });

    it('returns false if no code', async () => {
      getEIP7702ContractAddressesMock.mockReturnValue([ADDRESS_3_MOCK]);

      rpcRequestMock.mockResolvedValueOnce(undefined);

      expect(
        await isAccountUpgradedToEIP7702(
          ADDRESS_MOCK,
          CHAIN_ID_MOCK,
          PUBLIC_KEY_MOCK,
          controllerMessenger,
          NETWORK_CLIENT_ID_MOCK,
        ),
      ).toStrictEqual({
        delegationAddress: undefined,
        isSupported: false,
      });
    });

    it('returns false if not delegation code', async () => {
      getEIP7702ContractAddressesMock.mockReturnValue([ADDRESS_3_MOCK]);

      rpcRequestMock.mockResolvedValueOnce(
        '0x1234567890123456789012345678901234567890123456789012345678901234567890',
      );

      expect(
        await isAccountUpgradedToEIP7702(
          ADDRESS_MOCK,
          CHAIN_ID_MOCK,
          PUBLIC_KEY_MOCK,
          controllerMessenger,
          NETWORK_CLIENT_ID_MOCK,
        ),
      ).toStrictEqual({
        delegationAddress: undefined,
        isSupported: false,
      });
    });
  });

  describe('updateEIP7702BatchData', () => {
    it('returns updated nested transactions and regenerated batch data without mutating the input', () => {
      const nestedTransactions = [
        {
          data: '0xaaaa' as Hex,
          to: ADDRESS_2_MOCK as Hex,
          value: '0x5678' as Hex,
        },
        {
          data: '0xbbbb' as Hex,
          to: ADDRESS_3_MOCK as Hex,
          value: '0xdef0' as Hex,
        },
      ];

      const result = updateEIP7702BatchData({
        from: ADDRESS_MOCK,
        transactions: nestedTransactions,
        updates: [
          { transactionIndex: 0, transactionData: '0x1234' },
          { transactionIndex: 1, transactionData: '0x9abc' },
        ],
      });

      expect(result).toStrictEqual({
        nestedTransactions: [
          {
            data: '0x1234',
            to: ADDRESS_2_MOCK,
            value: '0x5678',
          },
          {
            data: '0x9abc',
            to: ADDRESS_3_MOCK,
            value: '0xdef0',
          },
        ],
        transactionData: DATA_MOCK,
      });
      expect(nestedTransactions.map(({ data }) => data)).toStrictEqual([
        '0xaaaa',
        '0xbbbb',
      ]);
    });

    it('throws if an update index is duplicated', () => {
      expect(() =>
        updateEIP7702BatchData({
          from: ADDRESS_MOCK,
          transactions: [{ data: '0xaaaa' }],
          updates: [
            { transactionIndex: 0, transactionData: '0x1234' },
            { transactionIndex: 0, transactionData: '0x5678' },
          ],
        }),
      ).toThrow('Duplicate nested transaction index - 0');
    });

    it('throws if an update index does not exist', () => {
      expect(() =>
        updateEIP7702BatchData({
          from: ADDRESS_MOCK,
          transactions: [{ data: '0xaaaa' }],
          updates: [{ transactionIndex: 1, transactionData: '0x1234' }],
        }),
      ).toThrow('Nested transaction not found with index - 1');
    });
  });

  describe('generateEIP7702BatchTransaction', () => {
    it('generates a batch transaction', () => {
      const result = generateEIP7702BatchTransaction(ADDRESS_MOCK, [
        {
          data: '0x1234',
          to: ADDRESS_2_MOCK,
          value: '0x5678',
        },
        {
          data: '0x9abc',
          to: ADDRESS_3_MOCK,
          value: '0xdef0',
        },
      ]);

      expect(result).toStrictEqual({
        data: DATA_MOCK,
        to: ADDRESS_MOCK,
      });
    });

    it('includes empty data if no transaction', () => {
      const result = generateEIP7702BatchTransaction(ADDRESS_MOCK, []);

      expect(result).toStrictEqual({
        data: DATA_EMPTY_MOCK,
        to: ADDRESS_MOCK,
      });
    });

    it('supports missing properties', () => {
      const result = generateEIP7702BatchTransaction(ADDRESS_MOCK, [{}, {}]);

      expect(result).toStrictEqual({
        data: DATA_MISSING_PROPS_MOCK,
        to: ADDRESS_MOCK,
      });
    });

    it('uses atomic mode by default', () => {
      const result = generateEIP7702BatchTransaction(ADDRESS_MOCK, [
        {
          data: '0x1234',
          to: ADDRESS_2_MOCK,
          value: '0x5678',
        },
        {
          data: '0x9abc',
          to: ADDRESS_3_MOCK,
          value: '0xdef0',
        },
      ]);

      expect(result).toStrictEqual({
        data: DATA_MOCK,
        to: ADDRESS_MOCK,
      });
    });

    it('uses atomic mode when atomic is true', () => {
      const result = generateEIP7702BatchTransaction(
        ADDRESS_MOCK,
        [
          {
            data: '0x1234',
            to: ADDRESS_2_MOCK,
            value: '0x5678',
          },
          {
            data: '0x9abc',
            to: ADDRESS_3_MOCK,
            value: '0xdef0',
          },
        ],
        { atomic: true },
      );

      expect(result).toStrictEqual({
        data: DATA_MOCK,
        to: ADDRESS_MOCK,
      });
    });

    it('uses non-atomic mode when atomic is false', () => {
      const result = generateEIP7702BatchTransaction(
        ADDRESS_MOCK,
        [
          {
            data: '0x1234',
            to: ADDRESS_2_MOCK,
            value: '0x5678',
          },
          {
            data: '0x9abc',
            to: ADDRESS_3_MOCK,
            value: '0xdef0',
          },
        ],
        { atomic: false },
      );

      expect(result).toStrictEqual({
        data: DATA_NON_ATOMIC_MOCK,
        to: ADDRESS_MOCK,
      });
    });
  });

  describe('getDelegationAddress', () => {
    it('returns the delegation address', async () => {
      rpcRequestMock.mockResolvedValueOnce(
        `${DELEGATION_PREFIX}${remove0x(ADDRESS_2_MOCK)}`,
      );

      expect(
        await getDelegationAddress(
          ADDRESS_MOCK,
          controllerMessenger,
          NETWORK_CLIENT_ID_MOCK,
        ),
      ).toStrictEqual(ADDRESS_2_MOCK);
    });

    it('returns the delegation address if ECDSA authority is disabled', async () => {
      rpcRequestMock.mockResolvedValueOnce(
        `${DELEGATION_PREFIX_ECDSA_DISABLED}${remove0x(ADDRESS_2_MOCK)}`,
      );

      expect(
        await getDelegationAddress(
          ADDRESS_MOCK,
          controllerMessenger,
          NETWORK_CLIENT_ID_MOCK,
        ),
      ).toStrictEqual(ADDRESS_2_MOCK);
    });

    it('returns undefined if no code', async () => {
      rpcRequestMock.mockResolvedValueOnce(undefined);

      expect(
        await getDelegationAddress(
          ADDRESS_MOCK,
          controllerMessenger,
          NETWORK_CLIENT_ID_MOCK,
        ),
      ).toBeUndefined();
    });

    it('returns undefined if empty code', async () => {
      rpcRequestMock.mockResolvedValueOnce('0x');

      expect(
        await getDelegationAddress(
          ADDRESS_MOCK,
          controllerMessenger,
          NETWORK_CLIENT_ID_MOCK,
        ),
      ).toBeUndefined();
    });

    it('returns undefined if not delegation code', async () => {
      rpcRequestMock.mockResolvedValueOnce(
        '0x1234567890123456789012345678901234567890123456789012345678901234567890',
      );

      expect(
        await getDelegationAddress(
          ADDRESS_MOCK,
          controllerMessenger,
          NETWORK_CLIENT_ID_MOCK,
        ),
      ).toBeUndefined();
    });
  });

  describe('isECDSADisabledDelegation', () => {
    it('returns true for ECDSA-disabled delegation code', () => {
      expect(
        isECDSADisabledDelegation(
          `${DELEGATION_PREFIX_ECDSA_DISABLED}${remove0x(ADDRESS_2_MOCK)}`,
        ),
      ).toBe(true);
    });

    it('returns false for standard delegation code', () => {
      expect(
        isECDSADisabledDelegation(
          `${DELEGATION_PREFIX}${remove0x(ADDRESS_2_MOCK)}`,
        ),
      ).toBe(false);
    });
  });
});
