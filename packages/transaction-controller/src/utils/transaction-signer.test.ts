import type { Hex } from '@metamask/utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { TransactionControllerMessenger } from '../TransactionController.js';
import type { TransactionMeta } from '../types.js';
import { PQ_DELEGATOR_ABI } from '../sca/abi.js';
import { PQ_DELEGATOR, PQ_SIGNER_VERIFIERS } from '../sca/config.js';
import { getPQClaimKey } from './pq-algorithm.js';
import { rpcRequest } from './provider.js';
import { getTransactionSigner } from './transaction-signer.js';

vi.mock('./provider.js');

const FROM_MOCK = '0x1234567890123456789012345678901234567890';
const FRAME_CHAIN_ID = '0x539';
const BASE_CHAIN_ID = '0x509d889';
const MONAD_CHAIN_ID = '0x4eaf';
const HD_KEYRING_TYPE = 'HD Key Tree';
const ML_DSA_65_KEYRING_TYPE = 'ML-DSA-65 Keyring';
const SLH_DSA_KEYRING_TYPE = 'SLH-DSA-SHA2-128s Keyring';
const ML_DSA_65_MONAD_KEYRING_TYPE = 'ML-DSA-65 Monad Keyring';
const FRAME_DELEGATOR = PQ_DELEGATOR;
const DELEGATION_CODE_MOCK = `0xef0100${FRAME_DELEGATOR?.slice(2)}` as Hex;
const ECDSA_DISABLED_CODE_MOCK = `0xef0101${FRAME_DELEGATOR?.slice(2)}` as Hex;

const PUBLIC_KEYS_MOCK: Record<string, Hex> = {
  [ML_DSA_65_KEYRING_TYPE]: '0x1111',
  [SLH_DSA_KEYRING_TYPE]: '0x2222',
};

type KeyringMock = {
  accounts: string[];
  type: string;
};

/**
 * Create a transaction.
 *
 * @param overrides - Transaction overrides.
 * @returns Transaction.
 */
function createTransaction(
  overrides: Partial<TransactionMeta> = {},
): TransactionMeta {
  return {
    chainId: FRAME_CHAIN_ID,
    networkClientId: 'localhost',
    ...overrides,
    txParams: { from: FROM_MOCK, ...overrides.txParams },
  } as TransactionMeta;
}

/**
 * Encode the result of `signers()` with a keyring's key as the only signer.
 *
 * @param keyringType - Keyring type, or undefined for no signers.
 * @returns Call result.
 */
function encodeSigners(keyringType?: string): Hex {
  const signers = keyringType
    ? [
        [
          PQ_SIGNER_VERIFIERS[keyringType],
          getPQClaimKey(keyringType, PUBLIC_KEYS_MOCK[keyringType]),
        ],
      ]
    : [];

  return PQ_DELEGATOR_ABI.encodeFunctionResult('signers', [signers]) as Hex;
}

describe('getTransactionSigner', () => {
  const rpcRequestMock = vi.mocked(rpcRequest);
  let keyrings: KeyringMock[];

  const messengerCall = vi.fn(
    async (action: string, request?: { keyringType: string }) => {
      if (action === 'KeyringController:getState') {
        return { keyrings };
      }

      const publicKey = PUBLIC_KEYS_MOCK[request?.keyringType ?? ''];

      if (!publicKey) {
        throw new Error('No key');
      }

      return publicKey;
    },
  );

  const messenger = {
    call: (action: string, request?: { keyringType: string }) =>
      action === 'KeyringController:getState'
        ? { keyrings }
        : messengerCall(action, request),
  } as unknown as TransactionControllerMessenger;

  /**
   * Mock the sender's code, signer and ECDSA disabled flag.
   *
   * @param options - Options.
   * @param options.code - Code.
   * @param options.isECDSADisabled - Whether the flag is set.
   * @param options.registered - Keyring type whose key is the signer.
   */
  function mockAccount({
    code = DELEGATION_CODE_MOCK,
    isECDSADisabled = false,
    registered = ML_DSA_65_KEYRING_TYPE,
  }: {
    code?: Hex;
    isECDSADisabled?: boolean;
    registered?: string;
  } = {}): void {
    rpcRequestMock.mockImplementation(async ({ method, params }) => {
      if (method === 'eth_getCode') {
        return code;
      }

      const { data } = (params as [{ data: Hex }])[0];

      if (data === PQ_DELEGATOR_ABI.getSighash('signers')) {
        return encodeSigners(registered);
      }

      return `0x${(isECDSADisabled ? 1 : 0).toString(16).padStart(64, '0')}`;
    });
  }

  beforeEach(() => {
    keyrings = [
      { accounts: [FROM_MOCK], type: HD_KEYRING_TYPE },
      { accounts: [], type: ML_DSA_65_KEYRING_TYPE },
      { accounts: [], type: SLH_DSA_KEYRING_TYPE },
    ];
    rpcRequestMock.mockReset();
    messengerCall.mockClear();
  });

  it.each([ML_DSA_65_KEYRING_TYPE, SLH_DSA_KEYRING_TYPE])(
    'returns the keyring of %s accounts on frame chains',
    async (type) => {
      keyrings = [{ accounts: [FROM_MOCK], type }];

      expect(
        await getTransactionSigner({
          messenger,
          transactionMeta: createTransaction(),
        }),
      ).toStrictEqual({ isEOA: false, keyringType: type });
      expect(rpcRequestMock).not.toHaveBeenCalled();
    },
  );

  it('returns the keyring of Monad accounts on Monad chains', async () => {
    keyrings = [{ accounts: [FROM_MOCK], type: ML_DSA_65_MONAD_KEYRING_TYPE }];

    expect(
      await getTransactionSigner({
        messenger,
        transactionMeta: createTransaction({ chainId: MONAD_CHAIN_ID }),
      }),
    ).toStrictEqual({
      isEOA: false,
      keyringType: ML_DSA_65_MONAD_KEYRING_TYPE,
    });
  });

  it.each([
    [ML_DSA_65_MONAD_KEYRING_TYPE, FRAME_CHAIN_ID],
    [ML_DSA_65_MONAD_KEYRING_TYPE, BASE_CHAIN_ID],
    [ML_DSA_65_KEYRING_TYPE, MONAD_CHAIN_ID],
    [ML_DSA_65_KEYRING_TYPE, BASE_CHAIN_ID],
    [ML_DSA_65_KEYRING_TYPE, '0x1'],
  ])('throws for %s accounts on %s', async (type, chainId) => {
    keyrings = [{ accounts: [FROM_MOCK], type }];

    await expect(
      getTransactionSigner({
        messenger,
        transactionMeta: createTransaction({ chainId: chainId as Hex }),
      }),
    ).rejects.toThrow(`${type} accounts are not supported on ${chainId}`);
  });

  it.each([
    ['delegated', DELEGATION_CODE_MOCK, false, false],
    ['delegated with the ECDSA disabled flag', DELEGATION_CODE_MOCK, true, true],
    ['delegated with ECDSA disabled', ECDSA_DISABLED_CODE_MOCK, false, true],
  ])(
    'returns the keyring whose key is the signer of EOAs %s',
    async (_title, code, isFlagSet, isECDSADisabled) => {
      mockAccount({ code, isECDSADisabled: isFlagSet });

      expect(
        await getTransactionSigner({
          messenger,
          transactionMeta: createTransaction(),
        }),
      ).toStrictEqual({
        isECDSADisabled,
        isEOA: true,
        keyringType: ML_DSA_65_KEYRING_TYPE,
        publicKey: PUBLIC_KEYS_MOCK[ML_DSA_65_KEYRING_TYPE],
        verifier: PQ_SIGNER_VERIFIERS[ML_DSA_65_KEYRING_TYPE],
      });
      expect(messengerCall).toHaveBeenCalledWith(
        'KeyringController:getSigningPublicKey',
        { from: FROM_MOCK, keyringType: ML_DSA_65_KEYRING_TYPE },
      );
    },
  );

  it('returns the keyring of the signer with SLH-DSA keys', async () => {
    mockAccount({ registered: SLH_DSA_KEYRING_TYPE });

    expect(
      await getTransactionSigner({
        messenger,
        transactionMeta: createTransaction(),
      }),
    ).toStrictEqual({
      isECDSADisabled: false,
      isEOA: true,
      keyringType: SLH_DSA_KEYRING_TYPE,
      publicKey: PUBLIC_KEYS_MOCK[SLH_DSA_KEYRING_TYPE],
      verifier: PQ_SIGNER_VERIFIERS[SLH_DSA_KEYRING_TYPE],
    });
  });

  it('returns the keyring whose key is the signer of EOAs on Base chains', async () => {
    mockAccount();

    expect(
      await getTransactionSigner({
        messenger,
        transactionMeta: createTransaction({ chainId: BASE_CHAIN_ID }),
      }),
    ).toStrictEqual({
      isECDSADisabled: false,
      isEOA: true,
      keyringType: ML_DSA_65_KEYRING_TYPE,
      publicKey: PUBLIC_KEYS_MOCK[ML_DSA_65_KEYRING_TYPE],
      verifier: PQ_SIGNER_VERIFIERS[ML_DSA_65_KEYRING_TYPE],
    });
  });

  it('returns the EOA keyring if the signer is not a key of the wallet', async () => {
    rpcRequestMock.mockImplementation(async ({ method }) =>
      method === 'eth_getCode'
        ? DELEGATION_CODE_MOCK
        : PQ_DELEGATOR_ABI.encodeFunctionResult('signers', [
            [
              [
                PQ_SIGNER_VERIFIERS[ML_DSA_65_KEYRING_TYPE],
                `0x${'ab'.repeat(32)}`,
              ],
            ],
          ]),
    );

    expect(
      await getTransactionSigner({
        messenger,
        transactionMeta: createTransaction(),
      }),
    ).toStrictEqual({ isEOA: true, keyringType: HD_KEYRING_TYPE });
  });

  it('returns the EOA keyring if the account has no signers', async () => {
    mockAccount({ registered: '' });

    expect(
      await getTransactionSigner({
        messenger,
        transactionMeta: createTransaction(),
      }),
    ).toStrictEqual({ isEOA: true, keyringType: HD_KEYRING_TYPE });
  });

  it('skips keyrings without a key for the EOA', async () => {
    keyrings = [
      { accounts: [FROM_MOCK], type: 'Simple Key Pair' },
      { accounts: [], type: 'leanSPHINCS Keyring' },
    ];
    mockAccount();

    expect(
      await getTransactionSigner({
        messenger,
        transactionMeta: createTransaction(),
      }),
    ).toStrictEqual({ isEOA: true, keyringType: 'Simple Key Pair' });
  });

  it.each([
    ['delegated to another contract', `0xef0100${'22'.repeat(20)}`],
    ['with other code', `0x${'60'.repeat(100)}`],
  ])('returns the EOA keyring on frame chains if %s', async (_title, code) => {
    mockAccount({ code: code as Hex });

    expect(
      await getTransactionSigner({
        messenger,
        transactionMeta: createTransaction(),
      }),
    ).toStrictEqual({ isEOA: true, keyringType: HD_KEYRING_TYPE });
  });

  it.each([
    [
      'with an authorization list',
      {
        txParams: {
          authorizationList: [{ address: FRAME_DELEGATOR as Hex }],
          from: FROM_MOCK,
        },
      },
    ],
    ['forcing ECDSA signing', { isECDSAForced: true }],
  ])(
    'returns the EOA keyring for transactions %s despite a signer',
    async (_title, overrides) => {
      mockAccount();

      expect(
        await getTransactionSigner({
          messenger,
          transactionMeta: createTransaction(overrides),
        }),
      ).toStrictEqual({ isEOA: true, keyringType: HD_KEYRING_TYPE });
      expect(rpcRequestMock).toHaveBeenCalled();
    },
  );

  it.each([
    ['on chains without post-quantum keys', { chainId: '0x1' }],
    ['on Monad chains', { chainId: MONAD_CHAIN_ID }],
  ])(
    'returns the EOA keyring for transactions %s',
    async (_title, overrides) => {
      mockAccount();

      expect(
        await getTransactionSigner({
          messenger,
          transactionMeta: createTransaction(overrides),
        }),
      ).toStrictEqual({ isEOA: true, keyringType: HD_KEYRING_TYPE });
      expect(rpcRequestMock).not.toHaveBeenCalled();
    },
  );
});
