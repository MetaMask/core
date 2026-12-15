import { SignTypedDataVersion, TypedDataUtils } from '@metamask/eth-sig-util';
import {
  PQTransactionType,
  getPQ7702KeystoreAddress,
  getPQClaimKey,
  getPQProof,
  getPQTransactionType,
  isPQKeyringType,
} from '@metamask/transaction-controller';
import type * as TransactionControllerModule from '@metamask/transaction-controller';
import { bytesToHex } from '@metamask/utils';
import type { Hex } from '@metamask/utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { SignatureControllerMessenger } from '../SignatureController.js';
import { signPQTypedMessage } from './pq-signature.js';

vi.mock('@metamask/transaction-controller', async (importOriginal) => ({
  PQTransactionType: { EIP8141: 'eip8141', EIP8430: 'eip8430' },
  getEnvelopeDigestData: (
    await importOriginal<typeof TransactionControllerModule>()
  ).getEnvelopeDigestData,
  getPQ7702KeystoreAddress: vi.fn(),
  getPQClaimKey: vi.fn(),
  getPQProof: vi.fn(),
  getPQTransactionType: vi.fn(),
  isPQKeyringType: vi.fn(),
}));

const AUTHENTICATOR_MOCK: Hex = '0xAbCdEf0000000000000000000000000000000001';
const CHAIN_ID_MOCK: Hex = '0x539';
const CLAIM_KEY_MOCK: Hex = `0x${'cc'.repeat(32)}`;
const DIGEST_MOCK: Hex = `0x${'dd'.repeat(32)}`;
const FROM_MOCK: Hex = '0x1234567890ABCDEF1234567890abcdef12345678';
const KEYRING_TYPE_MOCK = 'ML-DSA-65 Keyring';
const KEYSTORE_MOCK: Hex = '0x0000000000000000000000000000000000008130';
const NETWORK_CLIENT_ID_MOCK = 'localhost';
const PROOF_MOCK: Hex = `0x${'ee'.repeat(8)}`;
const PUBLIC_KEY_MOCK: Hex = `0x${'11'.repeat(8)}`;
const SIGNATURE_MOCK: Hex = `0x${'22'.repeat(8)}`;

const TYPED_DATA_MOCK = {
  domain: { chainId: 1337, name: 'Test', version: '1' },
  message: { value: 1 },
  primaryType: 'Test',
  types: {
    EIP712Domain: [
      { name: 'name', type: 'string' },
      { name: 'version', type: 'string' },
      { name: 'chainId', type: 'uint256' },
    ],
    Test: [{ name: 'value', type: 'uint256' }],
  },
};

const SIGNER_MOCK = {
  authenticator: AUTHENTICATOR_MOCK,
  isECDSADisabled: true,
  isEOA: true,
  keyringType: KEYRING_TYPE_MOCK,
  publicKey: PUBLIC_KEY_MOCK,
};

describe('signPQTypedMessage', () => {
  const request = vi.fn();
  const call = vi.fn();
  const messenger = { call } as unknown as SignatureControllerMessenger;
  let signer: Record<string, unknown>;

  /**
   * Sign the typed data mock.
   *
   * @param version - Typed data version.
   * @returns Signature, or undefined.
   */
  function sign(
    version: string = SignTypedDataVersion.V4,
  ): Promise<Hex | undefined> {
    return signPQTypedMessage({
      chainId: CHAIN_ID_MOCK,
      messageParams: {
        data: JSON.stringify(TYPED_DATA_MOCK),
        from: FROM_MOCK,
      },
      messenger,
      networkClientId: NETWORK_CLIENT_ID_MOCK,
      version,
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();

    signer = { ...SIGNER_MOCK };

    vi.mocked(getPQ7702KeystoreAddress).mockReturnValue(KEYSTORE_MOCK);
    vi.mocked(getPQTransactionType).mockReturnValue(PQTransactionType.EIP8141);
    vi.mocked(isPQKeyringType).mockReturnValue(true);
    vi.mocked(getPQClaimKey).mockReturnValue(CLAIM_KEY_MOCK);
    vi.mocked(getPQProof).mockReturnValue({
      proof: PROOF_MOCK,
    } as ReturnType<typeof getPQProof>);

    request.mockResolvedValue(DIGEST_MOCK);

    call.mockImplementation((action: string) => {
      switch (action) {
        case 'TransactionController:getSigner':
          return Promise.resolve(signer);
        case 'NetworkController:getNetworkClientById':
          return { provider: { request } };
        case 'KeyringController:signTransactionHash':
          return Promise.resolve(SIGNATURE_MOCK);
        default:
          throw new Error(`Unexpected action ${action}`);
      }
    });
  });

  it('returns the Keystore envelope followed by the proof', async () => {
    const result = await sign();

    expect(result).toBe(
      `0x01${AUTHENTICATOR_MOCK.slice(2).toLowerCase()}${CLAIM_KEY_MOCK.slice(
        2,
      )}${PROOF_MOCK.slice(2)}`,
    );
  });

  it('signs the Keystore envelope digest of the typed data hash', async () => {
    await sign();

    const hash = bytesToHex(
      TypedDataUtils.eip712Hash(TYPED_DATA_MOCK, SignTypedDataVersion.V4),
    );

    expect(call).toHaveBeenCalledWith(
      'NetworkController:getNetworkClientById',
      NETWORK_CLIENT_ID_MOCK,
    );
    expect(request).toHaveBeenCalledWith({
      method: 'eth_call',
      params: [
        {
          data: `0x823268e3${'1'.padStart(64, '0')}${FROM_MOCK.slice(2)
            .toLowerCase()
            .padStart(64, '0')}${hash.slice(2)}`,
          to: KEYSTORE_MOCK,
        },
        'latest',
      ],
    });
    expect(call).toHaveBeenCalledWith('KeyringController:signTransactionHash', {
      from: FROM_MOCK,
      hash: DIGEST_MOCK,
      keyringType: KEYRING_TYPE_MOCK,
    });
    expect(getPQProof).toHaveBeenCalledWith({
      keyringType: KEYRING_TYPE_MOCK,
      publicKey: PUBLIC_KEY_MOCK,
      signature: SIGNATURE_MOCK,
    });
  });

  it.each([SignTypedDataVersion.V1, SignTypedDataVersion.V3])(
    'returns undefined for %s typed data',
    async (version) => {
      expect(await sign(version)).toBeUndefined();
      expect(call).not.toHaveBeenCalled();
    },
  );

  it('returns undefined on chains without a Keystore', async () => {
    vi.mocked(getPQ7702KeystoreAddress).mockReturnValue(undefined);

    expect(await sign()).toBeUndefined();
    expect(call).not.toHaveBeenCalled();
  });

  it('returns undefined on chains without frame transactions', async () => {
    vi.mocked(getPQTransactionType).mockReturnValue(PQTransactionType.EIP8430);

    expect(await sign()).toBeUndefined();
    expect(call).not.toHaveBeenCalled();
  });

  it.each([
    ['is not an EOA', { isEOA: false }],
    ['has ECDSA enabled', { isECDSADisabled: false }],
    ['has no authenticator', { authenticator: undefined }],
    ['has no public key', { publicKey: undefined }],
    ['has no keyring type', { keyringType: undefined }],
  ])('returns undefined if the signer %s', async (_title, overrides) => {
    signer = { ...SIGNER_MOCK, ...overrides };

    expect(await sign()).toBeUndefined();
    expect(request).not.toHaveBeenCalled();
  });

  it('returns undefined if the signer keyring is not post-quantum', async () => {
    vi.mocked(isPQKeyringType).mockReturnValue(false);

    expect(await sign()).toBeUndefined();
    expect(request).not.toHaveBeenCalled();
  });
});
