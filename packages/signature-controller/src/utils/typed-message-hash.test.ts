import { SignTypedDataVersion, TypedDataUtils } from '@metamask/eth-sig-util';
import { bytesToHex } from '@metamask/utils';
import type { Hex } from '@metamask/utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { SignatureControllerMessenger } from '../SignatureController.js';
import { signTypedMessageHash } from './typed-message-hash.js';

const FROM_MOCK: Hex = '0x1234567890ABCDEF1234567890abcdef12345678';
const KEYRING_TYPE_MOCK = 'Test Keyring';
const NETWORK_CLIENT_ID_MOCK = 'localhost';
const SIGNATURE_MOCK: Hex = `0x${'ee'.repeat(60)}`;
const SIGNATURE_PREFIX_MOCK: Hex = `0x01${'aa'.repeat(52)}`;
const SIGNING_HASH_MOCK: Hex = `0x${'bb'.repeat(32)}`;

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

describe('signTypedMessageHash', () => {
  const call = vi.fn();
  const getSigningRequest = vi.fn();
  const messenger = { call } as unknown as SignatureControllerMessenger;

  /**
   * Sign the typed data mock.
   *
   * @param version - Typed data version.
   * @returns Signature, or undefined.
   */
  function sign(
    version: string = SignTypedDataVersion.V4,
  ): Promise<Hex | undefined> {
    return signTypedMessageHash({
      getSigningRequest,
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
    call.mockResolvedValue(SIGNATURE_MOCK);
    getSigningRequest.mockResolvedValue({
      hash: SIGNING_HASH_MOCK,
      keyringType: KEYRING_TYPE_MOCK,
      signaturePrefix: SIGNATURE_PREFIX_MOCK,
    });
  });

  it('gets the signing request for the EIP-712 hash', async () => {
    await sign();

    expect(getSigningRequest).toHaveBeenCalledWith({
      from: FROM_MOCK,
      hash: bytesToHex(
        TypedDataUtils.eip712Hash(TYPED_DATA_MOCK, SignTypedDataVersion.V4),
      ),
      networkClientId: NETWORK_CLIENT_ID_MOCK,
    });
  });

  it('signs the hash of the signing request with the keyring', async () => {
    await sign();

    expect(call).toHaveBeenCalledWith('KeyringController:signHash', {
      from: FROM_MOCK,
      hash: SIGNING_HASH_MOCK,
      keyringType: KEYRING_TYPE_MOCK,
    });
  });

  it('returns the signature prefix followed by the signature', async () => {
    expect(await sign()).toBe(
      `${SIGNATURE_PREFIX_MOCK}${SIGNATURE_MOCK.slice(2)}`,
    );
  });

  it('returns undefined if there is no signing request', async () => {
    getSigningRequest.mockResolvedValue(undefined);

    expect(await sign()).toBeUndefined();
    expect(call).not.toHaveBeenCalled();
  });

  it('returns undefined without the signing request hook', async () => {
    expect(
      await signTypedMessageHash({
        messageParams: {
          data: JSON.stringify(TYPED_DATA_MOCK),
          from: FROM_MOCK,
        },
        messenger,
        networkClientId: NETWORK_CLIENT_ID_MOCK,
        version: SignTypedDataVersion.V4,
      }),
    ).toBeUndefined();
    expect(call).not.toHaveBeenCalled();
  });

  it('returns undefined for invalid typed data', async () => {
    expect(
      await signTypedMessageHash({
        getSigningRequest,
        messageParams: { data: '{}', from: FROM_MOCK },
        messenger,
        networkClientId: NETWORK_CLIENT_ID_MOCK,
        version: SignTypedDataVersion.V4,
      }),
    ).toBeUndefined();
    expect(getSigningRequest).not.toHaveBeenCalled();
  });

  it.each([SignTypedDataVersion.V1, SignTypedDataVersion.V3])(
    'returns undefined for %s',
    async (version) => {
      expect(await sign(version)).toBeUndefined();
      expect(getSigningRequest).not.toHaveBeenCalled();
    },
  );
});
