import { bytesToHex, hexToBytes } from '@metamask/utils';
import type { Hex } from '@metamask/utils';
import { keccak_256 as keccak256 } from '@noble/hashes/sha3';
import { ml_dsa44 as mlDsa44 } from '@noble/post-quantum/ml-dsa.js';
import { readFile } from 'node:fs/promises';
import { describe, expect, it, vi } from 'vitest';

import { ML_DSA_44, createLeanSPHINCSAlgorithm } from './algorithm.js';
import type { PQSignatureAlgorithm } from './algorithm.js';
import {
  LEAN_SPHINCS_KEYRING_TYPE,
  LeanSPHINCSKeyring,
  MLDSA44Keyring,
  ML_DSA_44_KEYRING_TYPE,
  PQKeyring,
  getPQKeyringRoot,
} from './pq-keyring.js';

const ADDRESS_MOCK = '0x00000000000000000000000000000000000000aa';

const HASH_MOCK =
  '0x1111111111111111111111111111111111111111111111111111111111111111';

const ROOT_MOCK = getPQKeyringRoot(new Uint8Array(64).fill(7));

/**
 * Load the leanSPHINCS WebAssembly module fixture.
 *
 * @returns Module bytes.
 */
async function loadWasm(): Promise<Buffer> {
  return await readFile(
    new URL('../../tests/fixtures/lean-sphincs.wasm', import.meta.url),
  );
}

const LEAN_SPHINCS = createLeanSPHINCSAlgorithm(loadWasm);

/**
 * Derive a mock address from a public key.
 *
 * @param publicKey - Public key.
 * @returns Address.
 */
function getAddress(publicKey: Hex): Hex {
  const address = bytesToHex(keccak256(hexToBytes(publicKey)).slice(12));
  return `0x${address.slice(2).toUpperCase()}`;
}

/**
 * Create a keyring with the mock root.
 *
 * @param state - Additional serialized state.
 * @returns Keyring.
 */
async function createKeyring(
  state: Record<string, unknown> = {},
): Promise<PQKeyring> {
  const keyring = new MLDSA44Keyring({ getAddress });
  await keyring.deserialize({ accounts: [], root: ROOT_MOCK, ...state });
  return keyring;
}

describe('PQKeyring', () => {
  it('has the keyring types', () => {
    expect(MLDSA44Keyring.type).toBe(ML_DSA_44_KEYRING_TYPE);
    expect(new MLDSA44Keyring({ getAddress }).type).toBe(
      ML_DSA_44_KEYRING_TYPE,
    );
    expect(LeanSPHINCSKeyring.type).toBe(LEAN_SPHINCS_KEYRING_TYPE);
    expect(new LeanSPHINCSKeyring({ getAddress, loadWasm }).type).toBe(
      LEAN_SPHINCS_KEYRING_TYPE,
    );
  });

  it('derives the same accounts from the same root', async () => {
    const first = await createKeyring();
    const second = await createKeyring();

    const firstAccounts = await first.addAccounts(2);

    expect(await second.addAccounts(2)).toStrictEqual(firstAccounts);
    expect(firstAccounts[0]).not.toBe(firstAccounts[1]);
    expect(firstAccounts[0]).toBe(firstAccounts[0].toLowerCase());
  });

  it('derives different accounts from different roots', async () => {
    const first = await createKeyring();
    const second = new MLDSA44Keyring({ getAddress });
    await second.deserialize({
      accounts: [],
      root: getPQKeyringRoot(new Uint8Array(64).fill(8)),
    });

    expect(await first.addAccounts(1)).not.toStrictEqual(
      await second.addAccounts(1),
    );
  });

  it('reuses removed indices', async () => {
    const keyring = await createKeyring();
    const [first, second] = await keyring.addAccounts(2);

    keyring.removeAccount(first);

    expect(await keyring.addAccounts(1)).toStrictEqual([first]);
    expect(await keyring.getAccounts()).toStrictEqual([second, first]);
  });

  it('restores accounts and linked accounts from serialized state', async () => {
    const keyring = await createKeyring();
    const accounts = await keyring.addAccounts(2);
    await keyring.linkAccount(ADDRESS_MOCK, 3);

    const restored = await createKeyring();
    await restored.deserialize(await keyring.serialize());

    expect(await restored.getAccounts()).toStrictEqual(accounts);
    expect(await restored.getLinkedAccounts()).toStrictEqual([ADDRESS_MOCK]);
    expect(await restored.serialize()).toStrictEqual({
      accounts: [0, 1],
      linkedAccounts: [{ address: ADDRESS_MOCK, hdIndex: 3 }],
      root: ROOT_MOCK,
    });
  });

  it('uses independent keys per algorithm', async () => {
    const mlDsa = await createKeyring();
    const leanSPHINCS = new LeanSPHINCSKeyring({ getAddress, loadWasm });
    await leanSPHINCS.deserialize({ accounts: [], root: ROOT_MOCK });

    const [mlDsaAddress] = await mlDsa.addAccounts(1);
    const [leanSPHINCSAddress] = await leanSPHINCS.addAccounts(1);

    expect(mlDsaAddress).not.toBe(leanSPHINCSAddress);
  });

  it('signs with leanSPHINCS', async () => {
    const keyring = new LeanSPHINCSKeyring({ getAddress, loadWasm });
    await keyring.deserialize({ accounts: [], root: ROOT_MOCK });
    const [address] = await keyring.addAccounts(1);
    const publicKey = await keyring.getFramePublicKey(address);

    const signature = await keyring.signFrameTransactionHash(
      address,
      HASH_MOCK,
    );

    expect(hexToBytes(publicKey)).toHaveLength(32);
    expect(hexToBytes(signature)).toHaveLength(7740);
    expect(getAddress(publicKey).toLowerCase()).toBe(address);
  });

  it('signs for linked accounts with independent keys', async () => {
    const keyring = await createKeyring();
    const [address] = await keyring.addAccounts(1);
    const linkedPublicKey = await keyring.getLinkedPublicKey(0);

    await keyring.linkAccount(ADDRESS_MOCK.toUpperCase() as Hex, 0);

    const signature = await keyring.signFrameTransactionHash(
      ADDRESS_MOCK,
      HASH_MOCK,
    );

    expect(await keyring.getAccounts()).toStrictEqual([address]);
    expect(await keyring.getFramePublicKey(ADDRESS_MOCK)).toBe(linkedPublicKey);
    expect(linkedPublicKey).not.toBe(await keyring.getFramePublicKey(address));
    expect(
      mlDsa44.verify(
        hexToBytes(signature),
        hexToBytes(HASH_MOCK),
        hexToBytes(linkedPublicKey),
      ),
    ).toBe(true);
  });

  it('relinks and unlinks accounts', async () => {
    const keyring = await createKeyring();
    await keyring.linkAccount(ADDRESS_MOCK, 0);
    await keyring.linkAccount(ADDRESS_MOCK, 1);

    expect(await keyring.getFramePublicKey(ADDRESS_MOCK)).toBe(
      await keyring.getLinkedPublicKey(1),
    );

    keyring.unlinkAccount(ADDRESS_MOCK);

    expect(await keyring.getLinkedAccounts()).toStrictEqual([]);
    await expect(keyring.getFramePublicKey(ADDRESS_MOCK)).rejects.toThrow(
      `PQ account not found: ${ADDRESS_MOCK}`,
    );
  });

  it('serializes to empty state without a root', async () => {
    const keyring = new MLDSA44Keyring({ getAddress });
    await keyring.deserialize();

    expect(await keyring.serialize()).toStrictEqual({});
    expect(await keyring.getAccounts()).toStrictEqual([]);
  });

  it('ignores invalid serialized state', async () => {
    const keyring = await createKeyring();
    await keyring.deserialize(null);

    expect(await keyring.serialize()).toStrictEqual({});
  });

  it('throws when adding accounts without a root', async () => {
    const keyring = new MLDSA44Keyring({ getAddress });

    await expect(keyring.addAccounts(1)).rejects.toThrow(
      'PQ keyring has no root; create it from the SRP',
    );
  });

  it('returns a public key matching the address', async () => {
    const keyring = await createKeyring();
    const [address] = await keyring.addAccounts(1);

    const publicKey = await keyring.getFramePublicKey(address);

    expect(hexToBytes(publicKey)).toHaveLength(1312);
    expect(getAddress(publicKey).toLowerCase()).toBe(address);
  });

  it('signs a hash that verifies with the public key', async () => {
    const keyring = await createKeyring();
    const [address] = await keyring.addAccounts(1);
    const publicKey = await keyring.getFramePublicKey(address);

    const signature = await keyring.signFrameTransactionHash(
      address,
      HASH_MOCK,
    );

    expect(
      mlDsa44.verify(
        hexToBytes(signature),
        hexToBytes(HASH_MOCK),
        hexToBytes(publicKey),
      ),
    ).toBe(true);
  });

  it('uses a custom algorithm', async () => {
    const algorithm: PQSignatureAlgorithm = {
      keygen: () => ({
        publicKey: new Uint8Array([1]),
        secretKey: new Uint8Array([2]),
      }),
      name: 'Test',
      sign: (message, secretKey) => new Uint8Array([...secretKey, ...message]),
    };

    const keyring = new PQKeyring({
      algorithm,
      getAddress: (): Hex => '0x00000000000000000000000000000000000000AA',
      type: 'Test Keyring',
    });
    await keyring.deserialize({ accounts: [0], root: ROOT_MOCK });

    const [address] = await keyring.getAccounts();

    expect(keyring.type).toBe('Test Keyring');
    expect(address).toBe(ADDRESS_MOCK);
    expect(await keyring.getFramePublicKey(address)).toBe('0x01');
    expect(await keyring.signFrameTransactionHash(address, '0x03')).toBe(
      '0x0203',
    );
  });

  it('throws for an unknown account', async () => {
    const keyring = await createKeyring();

    await expect(
      keyring.signFrameTransactionHash(
        '0x0000000000000000000000000000000000000001',
        HASH_MOCK,
      ),
    ).rejects.toThrow(
      'PQ account not found: 0x0000000000000000000000000000000000000001',
    );
  });
});

describe('ML_DSA_44', () => {
  it('is ML-DSA-44', async () => {
    const { publicKey, secretKey } = await ML_DSA_44.keygen(new Uint8Array(32));
    const message = new Uint8Array([1, 2, 3]);

    expect(ML_DSA_44.name).toBe('ML-DSA-44');
    expect(
      mlDsa44.verify(
        await ML_DSA_44.sign(message, secretKey),
        message,
        publicKey,
      ),
    ).toBe(true);
  });
});

describe('createLeanSPHINCSAlgorithm', () => {
  it('derives deterministic keys and 32-byte-message signatures', async () => {
    const seed = new Uint8Array(32).fill(5);
    const first = await LEAN_SPHINCS.keygen(seed);
    const second = await LEAN_SPHINCS.keygen(seed);

    expect(first.publicKey).toStrictEqual(second.publicKey);
    expect(first.secretKey).toStrictEqual(seed);
    expect(
      await LEAN_SPHINCS.sign(new Uint8Array(32).fill(6), first.secretKey),
    ).toHaveLength(7740);
  });

  it('rejects messages that are not 32 bytes', async () => {
    await expect(
      LEAN_SPHINCS.sign(new Uint8Array(31), new Uint8Array(32)),
    ).rejects.toThrow('leanSPHINCS signs 32-byte messages with a 32-byte key');
  });

  it('retries loading after a failure', async () => {
    const loadWasmMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('load failed'))
      .mockImplementation(loadWasm);
    const algorithm = createLeanSPHINCSAlgorithm(loadWasmMock);

    await expect(algorithm.keygen(new Uint8Array(32))).rejects.toThrow(
      'load failed',
    );
    expect((await algorithm.keygen(new Uint8Array(32))).publicKey).toHaveLength(
      32,
    );
  });
});

describe('getPQKeyringRoot', () => {
  it('derives a 32-byte root', () => {
    expect(hexToBytes(ROOT_MOCK)).toHaveLength(32);
    expect(getPQKeyringRoot(new Uint8Array(64).fill(7))).toBe(ROOT_MOCK);
  });
});
