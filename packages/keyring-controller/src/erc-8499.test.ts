import { bytesToHex } from '@metamask/utils';
import { describe, expect, it } from 'vitest';

import { deriveErc8499KeySeed, deriveErc8499Root } from './erc-8499.js';

const SEED_MOCK = new Uint8Array(64).fill(7);

const KEY_TYPE_MOCK = 'example.com/test/v0';

/** Vectors computed independently with Python's `hmac` and `hashlib`. */
const ROOT_MOCK =
  '0x3281cc2fba6cef864fa847620019e7d55ee9dced6984806054ee34cdd03e4bd8a30d89956f43555fa16194eb98a87872f91a6b17515b0459cf2fc699c6006e2c';

const KEY_SEED_MOCK =
  '0x7a2b7233c75212ba8d1ae8609450b521424b6b178ac0259460117f892eb1e2fb';

const LONG_KEY_SEED_MOCK =
  '0xfcb9178b38b4257839f28f1b871a4fd7b6730034d90e4321852784dc779a497dab3d9596de1283bd32a1019b0286db31c0446c331cdc09d36c56a85846c333e3323c2e3aa5dcebc03427358e40b110bb24c5c0dbe6fc0f8f3041271fa0f3fd54196d3027';

/**
 * Derive a key seed of the mock root.
 *
 * @param options - Options overriding the defaults.
 * @returns Key seed as hex.
 */
function deriveKeySeed(
  options: Partial<Parameters<typeof deriveErc8499KeySeed>[0]> = {},
): string {
  return bytesToHex(
    deriveErc8499KeySeed({
      account: 5,
      keyType: KEY_TYPE_MOCK,
      length: 32,
      root: deriveErc8499Root(SEED_MOCK),
      ...options,
    }),
  );
}

describe('deriveErc8499Root', () => {
  it('derives the root secret', () => {
    expect(bytesToHex(deriveErc8499Root(SEED_MOCK))).toBe(ROOT_MOCK);
  });
});

describe('deriveErc8499KeySeed', () => {
  it('derives a stateless key seed', () => {
    expect(deriveKeySeed()).toBe(KEY_SEED_MOCK);
  });

  it('derives a key seed of any length', () => {
    expect(deriveKeySeed({ length: 100 })).toBe(LONG_KEY_SEED_MOCK);
  });

  it('derives independent seeds per account and key type', () => {
    expect(deriveKeySeed({ account: 6 })).not.toBe(KEY_SEED_MOCK);
    expect(deriveKeySeed({ keyType: 'example.com/test/v1' })).not.toBe(
      KEY_SEED_MOCK,
    );
  });

  it.each([-1, 1.5, 2 ** 32])('throws for account %s', (account) => {
    expect(() => deriveKeySeed({ account })).toThrow(
      `Invalid ERC-8499 account: ${account}`,
    );
  });

  it.each(['', 'a'.repeat(256)])('throws for key type %#', (keyType) => {
    expect(() => deriveKeySeed({ keyType })).toThrow(
      `Invalid ERC-8499 key type: ${keyType}`,
    );
  });

  it.each([0, 1.5, 255 * 64 + 1])('throws for length %s', (length) => {
    expect(() => deriveKeySeed({ length })).toThrow(
      `Invalid ERC-8499 seed length: ${length}`,
    );
  });
});
