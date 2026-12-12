import { bytesToHex, hexToBytes } from '@metamask/utils';
import type { Hex } from '@metamask/utils';
import { keccak_256 as keccak256 } from '@noble/hashes/sha3';
import { ml_dsa44 as mlDsa44 } from '@noble/post-quantum/ml-dsa.js';
import { slh_dsa_sha2_128s as slhDsaSha2128s } from '@noble/post-quantum/slh-dsa.js';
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
import {
  SLH_DSA_KEYRING_TYPE,
  SLHDSAKeyring,
} from '../slh-dsa-keyring/index.js';
import {
  getPQAccountAddress,
  getPQAccountInitCode,
} from './account-address.js';
import type { PQSignatureAlgorithm } from './algorithm.js';
import { PQKeyring } from './pq-keyring.js';

const LEAN_SPHINCS_AUTHENTICATOR = '0x5F18CFd4F8B334e606a4D537D91aA2631Aa7eC0f';
const ML_DSA_44_AUTHENTICATOR = '0xf891819cEdF11cdedDAACB18651289E9a2e28739';
const SLH_DSA_AUTHENTICATOR = '0xc1B68904f30dfE493dc12BA660151eb08F7C833D';

const ADDRESS_MOCK = '0x00000000000000000000000000000000000000aa';

const HASH_MOCK =
  '0x1111111111111111111111111111111111111111111111111111111111111111';

const ENTROPY_SOURCE_MOCK = 'entropy-source-1';

const SEED_MOCK = new Uint8Array(64).fill(7);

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
 * Add the mock root to a keyring, then deserialize it.
 *
 * @param keyring - Keyring.
 * @param state - Serialized state.
 * @returns Keyring.
 */
async function withRoot<Keyring extends PQKeyring>(
  keyring: Keyring,
  state: Record<string, unknown> = {},
): Promise<Keyring> {
  keyring.addRoot(ENTROPY_SOURCE_MOCK, SEED_MOCK);
  await keyring.deserialize(state);
  return keyring;
}

/**
 * Create an ML-DSA-44 keyring with the mock root.
 *
 * @returns Keyring.
 */
async function createKeyring(): Promise<PQKeyring> {
  return await withRoot(new MLDSA44Keyring());
}

describe('getPQAccountAddress', () => {
  it('matches the delegation framework golden vector', () => {
    const publicKey: Hex = `0x${'01'.repeat(32)}`;

    expect(
      bytesToHex(
        keccak256(
          hexToBytes(
            getPQAccountInitCode({
              authenticator: LEAN_SPHINCS_AUTHENTICATOR,
              publicKey,
            }),
          ),
        ),
      ),
    ).toBe(
      '0xb3eefb95479222caa3991a740bb321a1f3a858bdbc243deba8035ae54f592db1',
    );
    expect(
      getPQAccountAddress({
        authenticator: LEAN_SPHINCS_AUTHENTICATOR,
        publicKey,
      }),
    ).toBe('0xc7343fce833a77bada1a56c9a9f90374464e681b');
  });

  it('depends on the authenticator', () => {
    expect(
      getPQAccountAddress({
        authenticator: ML_DSA_44_AUTHENTICATOR,
        publicKey: '0x123456',
      }),
    ).not.toBe(
      getPQAccountAddress({
        authenticator: LEAN_SPHINCS_AUTHENTICATOR,
        publicKey: '0x123456',
      }),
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
    expect(SLHDSAKeyring.type).toBe(SLH_DSA_KEYRING_TYPE);
    expect(new SLHDSAKeyring().type).toBe(SLH_DSA_KEYRING_TYPE);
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
    });
  });

  it('uses independent keys per algorithm', async () => {
    const mlDsa = await createKeyring();
    const leanSPHINCS = await withRoot(new LeanSPHINCSKeyring({ loadWasm }));

    const [mlDsaAddress] = await mlDsa.addAccounts(1);
    const [leanSPHINCSAddress] = await leanSPHINCS.addAccounts(1);

    expect(mlDsaAddress).not.toBe(leanSPHINCSAddress);
  });

  it('signs with leanSPHINCS', async () => {
    const keyring = await withRoot(new LeanSPHINCSKeyring({ loadWasm }));
    const [address] = await keyring.addAccounts(1);
    const publicKey = await keyring.getFramePublicKey(address);

    const signature = await keyring.signFrameTransactionHash(
      address,
      HASH_MOCK,
    );

    expect(hexToBytes(publicKey)).toHaveLength(32);
    expect(hexToBytes(signature)).toHaveLength(7740);
    expect(
      getPQAccountAddress({
        authenticator: LEAN_SPHINCS_AUTHENTICATOR,
        publicKey,
      }),
    ).toBe(address);
  });

  it('signs with SLH-DSA-SHA2-128s', async () => {
    const keyring = await withRoot(new SLHDSAKeyring());
    const [address] = await keyring.addAccounts(1);
    const publicKey = await keyring.getFramePublicKey(address);

    const signature = await keyring.signFrameTransactionHash(
      address,
      HASH_MOCK,
    );

    expect(
      slhDsaSha2128s.verify(
        hexToBytes(signature),
        hexToBytes(HASH_MOCK),
        hexToBytes(publicKey),
      ),
    ).toBe(true);
    expect(
      getPQAccountAddress({
        authenticator: SLH_DSA_AUTHENTICATOR,
        publicKey,
      }),
    ).toBe(address);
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

    expect(await keyring.serialize()).toStrictEqual({
      accounts: [],
      linkedAccounts: [],
    });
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

    expect(await keyring.serialize()).toStrictEqual({
      accounts: [],
      linkedAccounts: [],
    });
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
    const [address] = await keyring.addAccounts(1);

    expect(address).toBe((await (await createKeyring()).addAccounts(1))[0]);
  });

  it('keeps roots when deserializing', async () => {
    const keyring = await createKeyring();
    await keyring.deserialize({ accounts: [accountKey(0)] });

    expect(keyring.hasRoot(ENTROPY_SOURCE_MOCK)).toBe(true);
    expect(await keyring.getAccounts()).toHaveLength(1);
  });

  it('derives ERC-8499 stateless key seeds', async () => {
    const keyring = new PQKeyring({
      algorithm: SEED_ALGORITHM_MOCK,
      authenticator: ML_DSA_44_AUTHENTICATOR,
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
    expect(
      getPQAccountAddress({
        authenticator: ML_DSA_44_AUTHENTICATOR,
        publicKey,
      }),
    ).toBe(address);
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
      authenticator: ML_DSA_44_AUTHENTICATOR,
      type: 'Test Keyring',
    });
    await withRoot(keyring, { accounts: [accountKey(0)] });

    const [address] = await keyring.getAccounts();

    expect(keyring.type).toBe('Test Keyring');
    expect(address).toBe(
      getPQAccountAddress({
        authenticator: ML_DSA_44_AUTHENTICATOR,
        publicKey: '0x01',
      }),
    );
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
