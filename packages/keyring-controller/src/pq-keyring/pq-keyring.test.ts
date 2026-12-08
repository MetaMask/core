import { hexToBytes } from '@metamask/utils';
import type { Hex } from '@metamask/utils';
import { ml_dsa44 as mlDsa44 } from '@noble/post-quantum/ml-dsa.js';
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

import {
  LEAN_SPHINCS_KEYRING_TYPE,
  LeanSPHINCSKeyring,
} from '../lean-sphincs-keyring/index.js';
import {
  ML_DSA_44_KEYRING_TYPE,
  MLDSA44Keyring,
} from '../ml-dsa-44-keyring/index.js';
import { getPQAccountAddress } from './account-address.js';
import type { PQSignatureAlgorithm } from './algorithm.js';
import { derivePQRoot } from './derivation.js';
import { PQKeyring } from './pq-keyring.js';

const ADDRESS_MOCK = '0x00000000000000000000000000000000000000aa';

const HASH_MOCK =
  '0x1111111111111111111111111111111111111111111111111111111111111111';

const ENTROPY_SOURCE_MOCK = 'entropy-source-1';

const SEED_MOCK = new Uint8Array(64).fill(7);

/** ERC-8499 root of {@link SEED_MOCK}, computed independently. */
const ROOT_MOCK =
  '0x3281cc2fba6cef864fa847620019e7d55ee9dced6984806054ee34cdd03e4bd8a30d89956f43555fa16194eb98a87872f91a6b17515b0459cf2fc699c6006e2c';

const ROOTS_MOCK = [{ entropySource: ENTROPY_SOURCE_MOCK, root: ROOT_MOCK }];

/**
 * Build a linked key reference.
 *
 * @param index - BIP-44 address index.
 * @returns Linked key reference.
 */
function linkedKey(index: number): {
  entropySource: string;
  index: number;
} {
  return { entropySource: ENTROPY_SOURCE_MOCK, index };
}

/**
 * Build the serialized key of a PQ account.
 *
 * @param index - Account index.
 * @returns Serialized key.
 */
function accountKey(index: number): {
  entropySource: string;
  index: number;
  version: number;
} {
  return { entropySource: ENTROPY_SOURCE_MOCK, index, version: 0 };
}

/** Algorithm whose public key is its seed, to check derived seeds. */
const SEED_ALGORITHM_MOCK: PQSignatureAlgorithm = {
  keygen: (seed) => ({ publicKey: seed, secretKey: seed }),
  keyType: 'Test',
  name: 'Test',
  sign: (message, secretKey) => new Uint8Array([...secretKey, ...message]),
};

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

/**
 * Create a keyring with the mock root.
 *
 * @param state - Additional serialized state.
 * @returns Keyring.
 */
async function createKeyring(
  state: Record<string, unknown> = {},
): Promise<PQKeyring> {
  const keyring = new MLDSA44Keyring();
  await keyring.deserialize({ accounts: [], roots: ROOTS_MOCK, ...state });
  return keyring;
}

describe('getPQAccountAddress', () => {
  it('derives the PQ account factory CREATE2 address', () => {
    expect(getPQAccountAddress('0x12', 1)).toBe(
      '0x8fb59644f4e538b28766480e8b3823d4126018f5',
    );
    expect(getPQAccountAddress('0x12', 2)).toBe(
      '0x92bf9b649f881b15f08a794b7b2a2125dbde11e5',
    );
  });
});

describe('PQKeyring', () => {
  it('has the keyring types', () => {
    expect(MLDSA44Keyring.type).toBe(ML_DSA_44_KEYRING_TYPE);
    expect(new MLDSA44Keyring().type).toBe(ML_DSA_44_KEYRING_TYPE);
    expect(LeanSPHINCSKeyring.type).toBe(LEAN_SPHINCS_KEYRING_TYPE);
    expect(new LeanSPHINCSKeyring({ loadWasm }).type).toBe(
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
    const second = new MLDSA44Keyring();
    second.addRoot(ENTROPY_SOURCE_MOCK, new Uint8Array(64).fill(8));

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
    await keyring.linkAccount(ADDRESS_MOCK, linkedKey(3));

    const restored = await createKeyring();
    await restored.deserialize(await keyring.serialize());

    expect(await restored.getAccounts()).toStrictEqual(accounts);
    expect(await restored.getLinkedAccounts()).toStrictEqual([ADDRESS_MOCK]);
    expect(await restored.serialize()).toStrictEqual({
      accounts: [accountKey(0), accountKey(1)],
      linkedAccounts: [{ ...accountKey(3), address: ADDRESS_MOCK }],
      roots: ROOTS_MOCK,
    });
  });

  it('uses independent keys per algorithm', async () => {
    const mlDsa = await createKeyring();
    const leanSPHINCS = new LeanSPHINCSKeyring({ loadWasm });
    await leanSPHINCS.deserialize({ accounts: [], roots: ROOTS_MOCK });

    const [mlDsaAddress] = await mlDsa.addAccounts(1);
    const [leanSPHINCSAddress] = await leanSPHINCS.addAccounts(1);

    expect(mlDsaAddress).not.toBe(leanSPHINCSAddress);
  });

  it('signs with leanSPHINCS', async () => {
    const keyring = new LeanSPHINCSKeyring({ loadWasm });
    await keyring.deserialize({ accounts: [], roots: ROOTS_MOCK });
    const [address] = await keyring.addAccounts(1);
    const publicKey = await keyring.getFramePublicKey(address);

    const signature = await keyring.signFrameTransactionHash(
      address,
      HASH_MOCK,
    );

    expect(hexToBytes(publicKey)).toHaveLength(32);
    expect(hexToBytes(signature)).toHaveLength(7740);
    expect(getPQAccountAddress(publicKey, 2)).toBe(address);
  });

  it('signs for linked accounts with independent keys', async () => {
    const keyring = await createKeyring();
    const [address] = await keyring.addAccounts(1);
    const linkedPublicKey = await keyring.getLinkedPublicKey(linkedKey(0));

    await keyring.linkAccount(ADDRESS_MOCK.toUpperCase() as Hex, linkedKey(0));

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

  it('signs with the key of a linked account before it is linked', async () => {
    const keyring = await createKeyring();

    const signature = await keyring.signLinkedHash(linkedKey(1), HASH_MOCK);

    expect(
      mlDsa44.verify(
        hexToBytes(signature),
        hexToBytes(HASH_MOCK),
        hexToBytes(await keyring.getLinkedPublicKey(linkedKey(1))),
      ),
    ).toBe(true);
  });

  it('relinks and unlinks accounts', async () => {
    const keyring = await createKeyring();
    await keyring.linkAccount(ADDRESS_MOCK, linkedKey(0));
    await keyring.linkAccount(ADDRESS_MOCK, linkedKey(1));

    expect(await keyring.getFramePublicKey(ADDRESS_MOCK)).toBe(
      await keyring.getLinkedPublicKey(linkedKey(1)),
    );

    keyring.unlinkAccount(ADDRESS_MOCK);

    expect(await keyring.getLinkedAccounts()).toStrictEqual([]);
    await expect(keyring.getFramePublicKey(ADDRESS_MOCK)).rejects.toThrow(
      `PQ account not found: ${ADDRESS_MOCK}`,
    );
  });

  it('serializes to empty state without a root', async () => {
    const keyring = new MLDSA44Keyring();
    await keyring.deserialize();

    expect(await keyring.serialize()).toStrictEqual({});
    expect(await keyring.getAccounts()).toStrictEqual([]);
  });

  it('drops the keys of pre-ERC-8499 serialized state', async () => {
    const keyring = new MLDSA44Keyring();
    await keyring.deserialize({
      accounts: [0],
      linkedAccounts: [{ address: ADDRESS_MOCK, hdIndex: 0 }],
      root: HASH_MOCK,
    });

    expect(await keyring.getAccounts()).toStrictEqual([]);
    expect(await keyring.getLinkedAccounts()).toStrictEqual([]);
  });

  it('ignores invalid serialized state', async () => {
    const keyring = await createKeyring();
    await keyring.deserialize(null);

    expect(await keyring.serialize()).toStrictEqual({});
  });

  it('throws when adding accounts without a root', async () => {
    const keyring = new MLDSA44Keyring();

    await expect(keyring.addAccounts(1)).rejects.toThrow(
      'PQ keyring has no root; add one from an SRP',
    );
  });

  it('throws for a linked key of an SRP without a root', async () => {
    const keyring = await createKeyring();

    await expect(
      keyring.getLinkedPublicKey({ entropySource: 'other', index: 0 }),
    ).rejects.toThrow('PQ keyring has no root for SRP: other');
  });

  it('adds a root once per SRP', async () => {
    const keyring = new MLDSA44Keyring();

    keyring.addRoot(ENTROPY_SOURCE_MOCK, SEED_MOCK);
    keyring.addRoot(ENTROPY_SOURCE_MOCK, new Uint8Array(64).fill(8));

    expect(keyring.hasRoot(ENTROPY_SOURCE_MOCK)).toBe(true);
    expect(keyring.hasRoot('other')).toBe(false);
    expect(await keyring.serialize()).toStrictEqual({
      accounts: [],
      linkedAccounts: [],
      roots: ROOTS_MOCK,
    });
  });

  it('derives ERC-8499 stateless key seeds', async () => {
    const keyring = new PQKeyring({
      algorithm: SEED_ALGORITHM_MOCK,
      algorithmId: 1,
      type: 'Test Keyring',
    });
    keyring.addRoot(ENTROPY_SOURCE_MOCK, SEED_MOCK);
    const [address] = await keyring.addAccounts(1);

    expect(await keyring.getFramePublicKey(address)).toBe(
      '0xad713076be8e59a056be73b4a6354774024e4bc2ba678dda4f43bc3ab162fc55',
    );
    expect(await keyring.getLinkedPublicKey(linkedKey(3))).toBe(
      '0x78c0129b388522b95c303535660335e9ded53fbbe017824f4ceb6463454e7398',
    );
  });

  it('returns a public key matching the address', async () => {
    const keyring = await createKeyring();
    const [address] = await keyring.addAccounts(1);

    const publicKey = await keyring.getFramePublicKey(address);

    expect(hexToBytes(publicKey)).toHaveLength(1312);
    expect(getPQAccountAddress(publicKey, 1)).toBe(address);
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
      keyType: 'Test',
      name: 'Test',
      sign: (message, secretKey) => new Uint8Array([...secretKey, ...message]),
    };

    const keyring = new PQKeyring({
      algorithm,
      algorithmId: 1,
      type: 'Test Keyring',
    });
    await keyring.deserialize({ accounts: [accountKey(0)], roots: ROOTS_MOCK });

    const [address] = await keyring.getAccounts();

    expect(keyring.type).toBe('Test Keyring');
    expect(address).toBe(getPQAccountAddress('0x01', 1));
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

describe('derivePQRoot', () => {
  it('derives the ERC-8499 root secret', () => {
    expect(derivePQRoot(SEED_MOCK)).toStrictEqual(hexToBytes(ROOT_MOCK));
  });
});
