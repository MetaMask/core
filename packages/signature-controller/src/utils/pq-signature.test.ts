import { SignTypedDataVersion, TypedDataUtils } from '@metamask/eth-sig-util';
import { bytesToHex } from '@metamask/utils';
import type { Hex } from '@metamask/utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { SignatureControllerMessenger } from '../SignatureController.js';
import { signPQTypedMessage } from './pq-signature.js';

const FROM_MOCK: Hex = '0x1234567890ABCDEF1234567890abcdef12345678';
const NETWORK_CLIENT_ID_MOCK = 'localhost';
const SIGNATURE_MOCK: Hex = `0x01${'ee'.repeat(60)}`;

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

describe('signPQTypedMessage', () => {
  const call = vi.fn();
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
    return signPQTypedMessage({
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
  });

  it('signs the EIP-712 hash with the transaction controller', async () => {
    expect(await sign()).toBe(SIGNATURE_MOCK);

    expect(call).toHaveBeenCalledWith(
      'TransactionController:signPQTypedMessage',
      {
        from: FROM_MOCK,
        hash: bytesToHex(
          TypedDataUtils.eip712Hash(TYPED_DATA_MOCK, SignTypedDataVersion.V4),
        ),
        networkClientId: NETWORK_CLIENT_ID_MOCK,
      },
    );
  });

  it('returns undefined if the transaction controller does not sign', async () => {
    call.mockResolvedValue(undefined);

    expect(await sign()).toBeUndefined();
  });

  it('returns undefined for invalid typed data', async () => {
    expect(
      await signPQTypedMessage({
        messageParams: { data: '{}', from: FROM_MOCK },
        messenger,
        networkClientId: NETWORK_CLIENT_ID_MOCK,
        version: SignTypedDataVersion.V4,
      }),
    ).toBeUndefined();
    expect(call).not.toHaveBeenCalled();
  });

  it.each([SignTypedDataVersion.V1, SignTypedDataVersion.V3])(
    'returns undefined for %s',
    async (version) => {
      expect(await sign(version)).toBeUndefined();
      expect(call).not.toHaveBeenCalled();
    },
  );
});
