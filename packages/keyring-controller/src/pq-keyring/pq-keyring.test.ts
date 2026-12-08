import { bytesToHex, hexToBytes } from '@metamask/utils';
import type { Hex } from '@metamask/utils';
import { keccak_256 as keccak256 } from '@noble/hashes/sha3';
import { ml_dsa44 as mlDsa44 } from '@noble/post-quantum/ml-dsa.js';
import { readFile } from 'node:fs/promises';
import { describe, expect, it, vi } from 'vitest';

import {
  LEAN_SPHINCS_NAME,
  ML_DSA_44,
  createLeanSPHINCSAlgorithm,
} from './algorithm.js';
import type { PQSignatureAlgorithm } from './algorithm.js';
import { PQ_KEYRING_TYPE, PQKeyring, getPQKeyringRoot } from './pq-keyring.js';

const HASH_MOCK =
  '0x1111111111111111111111111111111111111111111111111111111111111111';

const ROOT_MOCK = getPQKeyringRoot(new Uint8Array(64).fill(7));

const LEAN_SPHINCS = createLeanSPHINCSAlgorithm(
  async () =>
    await readFile(
      new URL('../../tests/fixtures/lean-sphincs.wasm', import.meta.url),
    ),
);

/**
 * Derive a mock address from a public key.
 *
 * @param publicKey - Public key.
 * @param algorithm - Algorithm name.
 * @returns Address.
 */
function getAddress(publicKey: Hex, algorithm: string): Hex {
  const address = bytesToHex(
    keccak256(
      new Uint8Array([
        ...new TextEncoder().encode(algorithm),
        ...hexToBytes(publicKey),
      ]),
    ).slice(12),
  );
  return `0x${address.slice(2).toUpperCase()}`;
}

/**
 * Create a keyring with the mock root.
 *
 * @returns Keyring.
 */
async function createKeyring(): Promise<PQKeyring> {
  const keyring = new PQKeyring({
    algorithms: [ML_DSA_44, LEAN_SPHINCS],
    getAddress,
  });
  await keyring.deserialize({ accounts: [], root: ROOT_MOCK });
  return keyring;
}

describe('PQKeyring', () => {
  it('has the keyring type', () => {
    expect(PQKeyring.type).toBe(PQ_KEYRING_TYPE);
    expect(new PQKeyring({ getAddress }).type).toBe(PQ_KEYRING_TYPE);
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
    const second = new PQKeyring({ getAddress });
    await second.deserialize({
      accounts: [],
      root: getPQKeyringRoot(new Uint8Array(64).fill(8)),
    });

    expect(await second.addAccounts(1)).not.toStrictEqual(
      await first.addAccounts(1),
    );
  });

  it('reuses removed indices', async () => {
    const keyring = await createKeyring();
    const [first, second] = await keyring.addAccounts(2);

    keyring.removeAccount(`0x${first.slice(2).toUpperCase()}`);

    expect(await keyring.getAccounts()).toStrictEqual([second]);
    expect(await keyring.addAccounts(1)).toStrictEqual([first]);
  });

  it('restores accounts from serialized state', async () => {
    const keyring = await createKeyring();
    const accounts = await keyring.addAccounts(2);
    const state = await keyring.serialize();

    const restored = new PQKeyring({ getAddress });
    await restored.deserialize(state);

    expect(state).toStrictEqual({
      accounts: [
        { algorithm: 'ML-DSA-44', index: 0 },
        { algorithm: 'ML-DSA-44', index: 1 },
      ],
      root: ROOT_MOCK,
    });
    expect(await restored.getAccounts()).toStrictEqual(accounts);
  });

  it('restores ML-DSA-44 accounts from legacy indices', async () => {
    const keyring = await createKeyring();
    const accounts = await keyring.addAccounts(2);

    const restored = new PQKeyring({ getAddress });
    await restored.deserialize({ indices: [0, 1], root: ROOT_MOCK });

    expect(await restored.getAccounts()).toStrictEqual(accounts);
  });

  it('adds accounts per algorithm, each with its own indices', async () => {
    const keyring = await createKeyring();
    const [mlDsa] = await keyring.addAccounts(1);
    const [leanSphincs] = await keyring.addAccounts(1, LEAN_SPHINCS_NAME);

    expect(leanSphincs).not.toBe(mlDsa);
    expect(keyring.getAccountAlgorithm(mlDsa)).toBe('ML-DSA-44');
    expect(keyring.getAccountAlgorithm(leanSphincs)).toBe('leanSPHINCS');
    expect(await keyring.serialize()).toStrictEqual({
      accounts: [
        { algorithm: 'ML-DSA-44', index: 0 },
        { algorithm: 'leanSPHINCS', index: 0 },
      ],
      root: ROOT_MOCK,
    });
  });

  it('signs with leanSPHINCS', async () => {
    const keyring = await createKeyring();
    const [address] = await keyring.addAccounts(1, LEAN_SPHINCS_NAME);
    const publicKey = await keyring.getFramePublicKey(address, 'leanSPHINCS');

    const signature = await keyring.signFrameTransactionHash(
      address,
      HASH_MOCK,
      'leanSPHINCS',
    );

    expect(hexToBytes(publicKey)).toHaveLength(32);
    expect(hexToBytes(signature)).toHaveLength(7740);
    expect(getAddress(publicKey, 'leanSPHINCS').toLowerCase()).toBe(address);
  });

  it('throws if the algorithm does not match the account', async () => {
    const keyring = await createKeyring();
    const [address] = await keyring.addAccounts(1);

    await expect(
      keyring.signFrameTransactionHash(address, HASH_MOCK, 'leanSPHINCS'),
    ).rejects.toThrow(`PQ account ${address} uses ML-DSA-44, not leanSPHINCS`);
  });

  it('throws for an unsupported algorithm', async () => {
    const keyring = await createKeyring();

    await expect(keyring.addAccounts(1, 'Unknown')).rejects.toThrow(
      'Unsupported post-quantum signature algorithm: Unknown',
    );
  });

  it('serializes to empty state without a root', async () => {
    const keyring = new PQKeyring({ getAddress });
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
    const keyring = new PQKeyring({ getAddress });

    await expect(keyring.addAccounts(1)).rejects.toThrow(
      'PQ keyring has no root; create it from the SRP',
    );
  });

  it('returns a public key matching the address', async () => {
    const keyring = await createKeyring();
    const [address] = await keyring.addAccounts(1);

    const publicKey = await keyring.getFramePublicKey(address);

    expect(hexToBytes(publicKey)).toHaveLength(1312);
    expect(getAddress(publicKey, 'ML-DSA-44').toLowerCase()).toBe(address);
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
      algorithms: [algorithm],
      getAddress: (): Hex => '0x00000000000000000000000000000000000000AA',
    });
    await keyring.deserialize({
      accounts: [{ algorithm: 'Test', index: 0 }],
      root: ROOT_MOCK,
    });

    const [address] = await keyring.getAccounts();

    expect(address).toBe('0x00000000000000000000000000000000000000aa');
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
    const loadWasm = vi
      .fn()
      .mockRejectedValueOnce(new Error('load failed'))
      .mockImplementation(
        async () =>
          await readFile(
            new URL('../../tests/fixtures/lean-sphincs.wasm', import.meta.url),
          ),
      );
    const algorithm = createLeanSPHINCSAlgorithm(loadWasm);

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
