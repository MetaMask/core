import { bytesToHex, stringToBytes } from '@metamask/byte-utils';
import { describe, expect, it } from 'vitest';

import { SignTypedDataVersion, TypedDataUtils } from './sign-typed-data.js';
import type { MessageTypes, TypedMessage } from './sign-typed-data.js';

const VERSIONS = [SignTypedDataVersion.V3, SignTypedDataVersion.V4] as const;

const MAX_SAFE_INTEGER_AS_HEX = `0x${Number.MAX_SAFE_INTEGER.toString(16)}`;

const FIRST_ADDRESS = '0xcccccccccccccccccccccccccccccccccccccccc';

const SECOND_ADDRESS = '0xdddddddddddddddddddddddddddddddddddddddd';

const DOMAIN_TYPE = [
  { name: 'name', type: 'string' },
  { name: 'version', type: 'string' },
  { name: 'chainId', type: 'uint256' },
  { name: 'verifyingContract', type: 'address' },
];

const DOMAIN = {
  name: 'USD Coin',
  version: '2',
  chainId: 1,
  verifyingContract: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
};

/**
 * Build a typed message with a single `data` field of the given type.
 *
 * @param type - The type of the field.
 * @param data - The value of the field.
 * @returns The typed message.
 */
function buildSingleFieldMessage(
  type: string,
  data: unknown,
): TypedMessage<MessageTypes> {
  return {
    types: {
      EIP712Domain: DOMAIN_TYPE,
      Message: [{ name: 'data', type }],
    },
    primaryType: 'Message',
    domain: DOMAIN,
    message: { data },
  };
}

/**
 * Build an ERC-20 `Permit` typed message.
 *
 * @param message - The fields of the message to override.
 * @returns The typed message.
 */
function buildPermit(
  message: Record<string, unknown> = {},
): TypedMessage<MessageTypes> {
  return {
    types: {
      EIP712Domain: DOMAIN_TYPE,
      Permit: [
        { name: 'owner', type: 'address' },
        { name: 'spender', type: 'address' },
        { name: 'value', type: 'uint256' },
        { name: 'nonce', type: 'uint256' },
        { name: 'deadline', type: 'uint256' },
      ],
    },
    primaryType: 'Permit',
    domain: DOMAIN,
    message: {
      owner: '0x6d404afe1a6a07aa3cbcbf9fd027671df628ebfc',
      spender: '0x63605E53D422C4F1ac0e01390AC59aAf84C44A51',
      value:
        '115792089237316195423570985008687907853269984665640564039457584007913129639935',
      nonce: '0',
      deadline: '4482689033',
      ...message,
    },
  };
}

/**
 * Hash a typed message, returning the hash as hex.
 *
 * @param typedData - The typed message to hash.
 * @param version - The EIP-712 version.
 * @returns The hash, as hex.
 */
function hash(
  typedData: TypedMessage<MessageTypes>,
  version: SignTypedDataVersion.V3 | SignTypedDataVersion.V4,
): string {
  return bytesToHex(TypedDataUtils.eip712Hash(typedData, version));
}

/**
 * Assert that normalizing a typed message does not change its hash, and that
 * normalizing it again does not change it.
 *
 * @param typedData - The typed message to normalize.
 * @param version - The EIP-712 version.
 * @returns The normalized typed message.
 */
function expectSameHash(
  typedData: TypedMessage<MessageTypes>,
  version: SignTypedDataVersion.V3 | SignTypedDataVersion.V4,
): TypedMessage<MessageTypes> {
  const normalized = TypedDataUtils.normalizeTypedData(typedData, version);

  expect(hash(normalized, version)).toBe(hash(typedData, version));
  expect(TypedDataUtils.normalizeTypedData(normalized, version)).toBe(
    normalized,
  );

  // The normalized message is JSON, so that it can be sent in a request.
  const roundTripped: TypedMessage<MessageTypes> = JSON.parse(
    JSON.stringify(normalized),
  );
  expect(hash(roundTripped, version)).toBe(hash(typedData, version));
  expect(TypedDataUtils.normalizeTypedData(roundTripped, version)).toBe(
    roundTripped,
  );

  return normalized;
}

/**
 * Normalize a single field value.
 *
 * @param type - The type of the field.
 * @param data - The value of the field.
 * @param version - The EIP-712 version.
 * @returns The normalized value.
 */
function normalizeField(
  type: string,
  data: unknown,
  version: SignTypedDataVersion.V3 | SignTypedDataVersion.V4,
): unknown {
  return expectSameHash(buildSingleFieldMessage(type, data), version).message
    .data;
}

// Values accepted by the encoder, from the `encodeData` examples, and values
// that are known to be encoded differently from how they are displayed.
const ACCEPTED_VALUES: Record<string, unknown[]> = {
  address: [
    '0xbBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB',
    '0x0',
    '0x10',
    10,
    'bBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB',
    Number.MAX_SAFE_INTEGER,
    MAX_SAFE_INTEGER_AS_HEX,
    '0X5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
    '0x5aaeb6053f3e94c9b9a09f33669435e7ef1beae',
    '1234567890',
    '',
    'cosmos',
    `00${BigInt(FIRST_ADDRESS).toString(10)}`,
  ],
  bytes: [
    10,
    '10',
    '0x10',
    '0x101',
    '0x',
    '0x0',
    '0XABCD',
    'Hello',
    MAX_SAFE_INTEGER_AS_HEX,
  ],
  bytes1: ['0x10', '0x101', 10, 0, 1, -1, Number.MAX_SAFE_INTEGER, '0x1'],
  bytes32: [
    '0x10',
    '0x101',
    10,
    0,
    1,
    -1,
    Number.MAX_SAFE_INTEGER,
    MAX_SAFE_INTEGER_AS_HEX,
    `0X${'ab'.repeat(32)}`,
  ],
  int8: [0, '0', '0x0', 255, -255, '', ' 7 ', '0b11', '0o7', '-1', '007'],
  int256: [
    0,
    '0',
    '0x0',
    Number.MAX_SAFE_INTEGER,
    Number.MIN_SAFE_INTEGER,
    '+5',
    `0x${'f'.repeat(64)}`,
    1e21,
    '-0',
  ],
  uint8: [0, '0', '0x0', 255, '', ' 1 ', '0X10'],
  uint256: [
    0,
    '0',
    '0x0',
    Number.MAX_SAFE_INTEGER,
    1e21,
    '\n42\t',
    `0x${'0'.repeat(64)}`,
    `0x0${'f'.repeat(64)}`,
  ],
  string: ['Hello!', '0xabcd', '😁', '', null, 10],
  bool: [true, false, 'true', 'false'],
};

/**
 * Non-hex address strings that the encoder parses with each of its character
 * offsets: characters below `'0'`, digits, uppercase and lowercase letters, and
 * characters above `'z'`. Their lengths are around the 20-byte limit of an
 * address, at which normalization stops parsing.
 */
const NON_HEX_ADDRESSES = ((): { changed: string[]; unchanged: string[] } => {
  const characters = [
    '/',
    ' ',
    '0',
    '7',
    '9',
    'A',
    'F',
    'Z',
    'a',
    'z',
    '~',
    'é',
    '\uffff',
  ];
  const strings = [1, 2, 39, 40, 41, 48, 49, 50, 60].flatMap((length) =>
    characters.map((_, seed) =>
      Array.from(
        { length },
        (_unused, index) =>
          characters[(seed * 7 + index * index + index) % characters.length],
      ).join(''),
    ),
  );

  return {
    changed: strings.filter((value) => isSignable(value)),
    unchanged: strings.filter((value) => !isSignable(value)),
  };
})();

/**
 * Check whether a value of an `address` field can be signed.
 *
 * @param value - The value of the field.
 * @returns Whether the value can be signed.
 */
function isSignable(value: string): boolean {
  try {
    TypedDataUtils.eip712Hash(
      buildSingleFieldMessage('address', value),
      SignTypedDataVersion.V4,
    );
    return true;
  } catch {
    return false;
  }
}

describe('TypedDataUtils.normalizeTypedData', () => {
  for (const version of VERSIONS) {
    describe(`${version}`, () => {
      describe('preserves the hash of every accepted value', () => {
        for (const [type, values] of Object.entries(ACCEPTED_VALUES)) {
          for (const value of values) {
            it(`${type}: ${String(JSON.stringify(value)).slice(0, 80)}`, () => {
              expect(() => normalizeField(type, value, version)).not.toThrow();
            });
          }
        }
      });

      it('returns the same object when no value changes', () => {
        const typedData = buildPermit();

        expect(TypedDataUtils.normalizeTypedData(typedData, version)).toBe(
          typedData,
        );
      });

      it('does not modify the typed message', () => {
        const typedData = buildPermit({ spender: '0x0' });
        const copy = JSON.parse(JSON.stringify(typedData));

        TypedDataUtils.normalizeTypedData(typedData, version);

        expect(typedData).toStrictEqual(copy);
      });

      it('normalizes a long decimal address to the address that is signed', () => {
        const spender = `${'0'.repeat(10_000)}${BigInt(FIRST_ADDRESS).toString(
          10,
        )}`;

        const normalized = expectSameHash(buildPermit({ spender }), version);

        expect(normalized.message.spender).toBe(FIRST_ADDRESS);
        expect(JSON.stringify(normalized).length).toBeLessThan(2_000);
      });

      it('does not change a decimal address that is longer than 20 bytes', () => {
        const typedData = buildPermit({
          spender: BigInt(
            `${FIRST_ADDRESS}${SECOND_ADDRESS.slice(2)}`,
          ).toString(10),
        });

        expect(TypedDataUtils.normalizeTypedData(typedData, version)).toBe(
          typedData,
        );
        expect(() => TypedDataUtils.eip712Hash(typedData, version)).toThrow(
          'Expected address to be 20 bytes long',
        );
      });

      it('normalizes a long non-hex address in linear time', () => {
        const spender = '9'.repeat(300_000);

        const start = Date.now();
        const normalized = TypedDataUtils.normalizeTypedData(
          buildPermit({ spender }),
          version,
        );

        expect(Date.now() - start).toBeLessThan(2_000);
        expect(normalized.message.spender).toBe(spender);
      });

      it.each(NON_HEX_ADDRESSES.changed)(
        'normalizes the non-hex address %j to the address that is signed',
        (spender) => {
          const normalized = expectSameHash(buildPermit({ spender }), version);

          expect(normalized.message.spender).toMatch(/^0x[0-9a-f]{40}$/u);
        },
      );

      it.each(NON_HEX_ADDRESSES.unchanged)(
        'does not change the non-hex address %j that cannot be signed',
        (spender) => {
          const typedData = buildPermit({ spender });

          expect(TypedDataUtils.normalizeTypedData(typedData, version)).toBe(
            typedData,
          );
          expect(() => TypedDataUtils.eip712Hash(typedData, version)).toThrow(
            /20 bytes|negative/u,
          );
        },
      );

      it('normalizes a decimal spender to the owner address it encodes', () => {
        const owner = '0x6d404afe1a6a07aa3cbcbf9fd027671df628ebfc';
        const normalized = expectSameHash(
          buildPermit({ spender: BigInt(owner).toString(10) }),
          version,
        );

        expect(normalized.message.spender).toBe(owner);
      });

      it.each([
        ['0x0', '0x0000000000000000000000000000000000000000'],
        ['0x10', '0x0000000000000000000000000000000000000010'],
        [
          '0x5aaeb6053f3e94c9b9a09f33669435e7ef1beae',
          '0x05aaeb6053f3e94c9b9a09f33669435e7ef1beae',
        ],
        [
          '0X5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
          '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
        ],
        [10, '0x000000000000000000000000000000000000000a'],
        ['', '0x0000000000000000000000000000000000000000'],
      ])('normalizes the address %j to %s', (value, expected) => {
        expect(normalizeField('address', value, version)).toBe(expected);
      });

      it('does not change a checksummed hex address', () => {
        const address = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';

        expect(normalizeField('address', address, version)).toBe(address);
      });

      it.each([
        ['uint256', '', '0'],
        ['uint256', ' 12 ', '12'],
        ['uint256', '007', '7'],
        ['uint256', '0b11', '3'],
        ['uint256', '0o17', '15'],
        ['uint256', '0X10', '16'],
        ['uint256', 1e21, '1000000000000000000000'],
        ['int256', '+5', '5'],
        ['int8', '-0', '0'],
        ['int8', true, '1'],
        ['int256', [5], '5'],
        ['int256', [], '0'],
      ])('normalizes the %s value %j to %j', (type, value, expected) => {
        expect(normalizeField(type, value, version)).toBe(expected);
      });

      it.each([
        ['uint256', 0],
        ['uint256', '0'],
        ['uint256', '4482689033'],
        ['uint256', '0x1'],
        ['int256', -1],
        ['int256', '-1'],
        ['int256', Number.MIN_SAFE_INTEGER],
      ])('does not change the %s value %j', (type, value) => {
        expect(normalizeField(type, value, version)).toBe(value);
      });

      it.each([
        ['bytes', 10, '0x0a'],
        ['bytes', '0x101', '0x0101'],
        ['bytes', '0x0', '0x00'],
        ['bytes', '0XABCD', '0xabcd'],
        ['bytes1', 1, '0x01'],
        ['bytes1', -1, '0x00'],
        ['bytes32', '0x101', '0x0101'],
      ])('normalizes the %s value %j to %j', (type, value, expected) => {
        expect(normalizeField(type, value, version)).toBe(expected);
      });

      it.each([
        ['bytes', '0x'],
        ['bytes', '0x0101'],
        ['bytes', 'Hello'],
        ['bytes', '10'],
        ['bytes32', '0x10'],
      ])('does not change the %s value %j', (type, value) => {
        expect(normalizeField(type, value, version)).toBe(value);
      });

      it('normalizes a null string to an empty string', () => {
        expect(normalizeField('string', null, version)).toBe('');
      });

      it('does not change a number in a string field', () => {
        // The number is encoded as raw bytes rather than as decimal text, and
        // not every number has a UTF-8 string with the same encoding.
        expect(normalizeField('string', 10, version)).toBe(10);
      });

      it.each([
        ['address', null],
        ['address', -1],
        ['address', ' 1'],
        ['address', `0x${'a'.repeat(42)}`],
        ['uint8', -1],
        ['uint8', 256],
        ['uint8', 1.5],
        ['uint8', 'abc'],
        ['uint8', ' 256'],
        ['uint8', true],
        ['uint256', '-1'],
        ['int8', ' 256'],
        ['int8', '1,2'],
        ['int7', ' 1'],
        ['bytes1', 'test'],
        ['bytes1', 1.5],
        ['bytes', null],
        ['bytes', -1],
        ['bytes32', `0x1${'f'.repeat(64)}`],
        ['bytes32', 1e100],
        ['string', true],
        ['string', -1],
        ['bool', 1],
      ])(
        'does not change the %s value %j that cannot be encoded',
        (type, value) => {
          const typedData = buildSingleFieldMessage(type, value);

          expect(TypedDataUtils.normalizeTypedData(typedData, version)).toBe(
            typedData,
          );
          expect(() => TypedDataUtils.eip712Hash(typedData, version)).toThrow(
            expect.any(Error),
          );
        },
      );

      it('normalizes nested structs', () => {
        const typedData: TypedMessage<MessageTypes> = {
          types: {
            EIP712Domain: DOMAIN_TYPE,
            Mail: [
              { name: 'from', type: 'Person' },
              { name: 'to', type: 'Person' },
              { name: 'contents', type: 'string' },
            ],
            Person: [
              { name: 'name', type: 'string' },
              { name: 'wallet', type: 'address' },
            ],
          },
          primaryType: 'Mail',
          domain: DOMAIN,
          message: {
            from: {
              name: 'Cow',
              wallet: '0xCD2a3d9F938E13CD947Ec05AbC7FE734Df8DD826',
            },
            to: { name: 'Bob', wallet: '0x0' },
            contents: 'Hello, Bob!',
          },
        };

        const normalized = expectSameHash(typedData, version);

        expect(normalized.message).toStrictEqual({
          from: typedData.message.from,
          to: {
            name: 'Bob',
            wallet: '0x0000000000000000000000000000000000000000',
          },
          contents: 'Hello, Bob!',
        });
        expect(normalized.message.from).toBe(typedData.message.from);
      });

      it('normalizes the domain', () => {
        const typedData = {
          ...buildPermit(),
          domain: {
            ...DOMAIN,
            chainId: ' 1',
            verifyingContract: '0X5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
          },
        } as unknown as TypedMessage<MessageTypes>;

        const normalized = expectSameHash(typedData, version);

        expect(normalized.domain).toStrictEqual({
          ...DOMAIN,
          chainId: '1',
          verifyingContract: '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
        });
        expect(normalized.message).toBe(typedData.message);
      });

      it('does not change missing fields', () => {
        const typedData = buildPermit({ spender: '0x0' });
        delete typedData.message.deadline;

        const normalized = TypedDataUtils.normalizeTypedData(
          typedData,
          version,
        );

        expect(normalized.message).toStrictEqual({
          ...typedData.message,
          spender: '0x0000000000000000000000000000000000000000',
        });
      });

      it('does not change a field whose name is declared more than once', () => {
        const typedData = {
          types: {
            EIP712Domain: DOMAIN_TYPE,
            Message: [
              { name: 'data', type: 'bytes' },
              { name: 'data', type: 'address' },
              { name: 'other', type: 'address' },
            ],
          },
          primaryType: 'Message',
          domain: DOMAIN,
          message: { data: 10, other: '0x0' },
        } as unknown as TypedMessage<MessageTypes>;

        const normalized = expectSameHash(typedData, version);

        expect(normalized.message).toStrictEqual({
          data: 10,
          other: '0x0000000000000000000000000000000000000000',
        });
      });

      it('does not change a field whose name is declared more than once as a number and a string', () => {
        const typedData = {
          types: {
            EIP712Domain: DOMAIN_TYPE,
            Message: [
              { name: 1, type: 'bytes' },
              { name: '1', type: 'address' },
            ],
          },
          primaryType: 'Message',
          domain: DOMAIN,
          message: { '1': 10 },
        } as unknown as TypedMessage<MessageTypes>;

        const normalized = expectSameHash(typedData, version);

        expect(normalized).toBe(typedData);
      });

      it('normalizes a struct with many fields in linear time', () => {
        const fields = Array.from({ length: 20_000 }, (_, index) => ({
          name: `field${index}`,
          type: 'address',
        }));
        const typedData = {
          types: { EIP712Domain: DOMAIN_TYPE, Message: fields },
          primaryType: 'Message',
          domain: DOMAIN,
          message: Object.fromEntries(fields.map(({ name }) => [name, '0x0'])),
        } as unknown as TypedMessage<MessageTypes>;

        const start = Date.now();
        const normalized = TypedDataUtils.normalizeTypedData(
          typedData,
          version,
        );

        expect(Date.now() - start).toBeLessThan(2_000);
        expect(normalized.message.field19999).toBe(
          '0x0000000000000000000000000000000000000000',
        );
      });

      it('does not change keys that are not declared in the types', () => {
        const typedData = buildPermit({
          spender: '0x0',
          extra: '1234',
        });

        const normalized = expectSameHash(typedData, version);

        expect(normalized.message.extra).toBe('1234');
      });

      it('normalizes a governance delegation by signature', () => {
        const typedData: TypedMessage<MessageTypes> = {
          types: {
            EIP712Domain: [
              { name: 'name', type: 'string' },
              { name: 'chainId', type: 'uint256' },
              { name: 'verifyingContract', type: 'address' },
            ],
            Delegation: [
              { name: 'delegatee', type: 'address' },
              { name: 'nonce', type: 'uint256' },
              { name: 'expiry', type: 'uint256' },
            ],
          },
          primaryType: 'Delegation',
          domain: {
            name: 'Uniswap',
            chainId: 1,
            verifyingContract: '0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984',
          },
          message: {
            delegatee: '0x0',
            nonce: 0,
            expiry: 1735689600,
          },
        };

        const normalized = expectSameHash(typedData, version);

        expect(normalized.message).toStrictEqual({
          delegatee: '0x0000000000000000000000000000000000000000',
          nonce: 0,
          expiry: 1735689600,
        });
      });

      it('normalizes a short hex delegator to the address that is signed', () => {
        const delegator = '0x0dd9b8a3c1b4e6e3c5f0b0d3d0a7b1c2d3e4f5a6';
        const typedData: TypedMessage<MessageTypes> = {
          types: {
            EIP712Domain: DOMAIN_TYPE,
            Delegation: [
              { name: 'delegate', type: 'address' },
              { name: 'delegator', type: 'address' },
              { name: 'authority', type: 'bytes32' },
              { name: 'caveats', type: 'Caveat[]' },
              { name: 'salt', type: 'uint256' },
            ],
            Caveat: [
              { name: 'enforcer', type: 'address' },
              { name: 'terms', type: 'bytes' },
            ],
          },
          primaryType: 'Delegation',
          domain: DOMAIN,
          message: {
            delegate: FIRST_ADDRESS,
            delegator: `0x${delegator.slice(3)}`,
            authority: `0x${'f'.repeat(64)}`,
            caveats: [],
            salt: '1',
          },
        };

        const normalized = TypedDataUtils.normalizeTypedData(
          typedData,
          version,
        );

        expect(normalized.message.delegator).toBe(delegator);
      });

      it('normalizes a message without types for the domain', () => {
        const typedData = {
          types: { Message: [{ name: 'data', type: 'address' }] },
          primaryType: 'Message',
          domain: {},
          message: { data: '0x0' },
        } as unknown as TypedMessage<MessageTypes>;

        const normalized = expectSameHash(typedData, version);

        expect(normalized.message.data).toBe(
          '0x0000000000000000000000000000000000000000',
        );
      });

      it('normalizes only the domain when the primary type is the domain', () => {
        const typedData = {
          types: { EIP712Domain: DOMAIN_TYPE },
          primaryType: 'EIP712Domain',
          domain: { ...DOMAIN, verifyingContract: '0x0' },
          message: { verifyingContract: '0x0' },
        } as unknown as TypedMessage<MessageTypes>;

        const normalized = expectSameHash(typedData, version);

        expect(normalized.domain.verifyingContract).toBe(
          '0x0000000000000000000000000000000000000000',
        );
        expect(normalized.message).toBe(typedData.message);
      });

      it.each([
        ['types', { ...buildPermit(), types: null }],
        ['domain', { ...buildPermit(), domain: 'invalid' }],
        ['message', { ...buildPermit(), message: ['invalid'] }],
        [
          'type definition',
          {
            ...buildPermit(),
            types: { EIP712Domain: DOMAIN_TYPE, Permit: 'invalid' },
          },
        ],
        [
          'field definition',
          {
            ...buildPermit({ spender: '0x0' }),
            types: { EIP712Domain: DOMAIN_TYPE, Permit: [null] },
          },
        ],
      ])('does not change a message with an invalid %s', (_, typedData) => {
        expect(
          TypedDataUtils.normalizeTypedData(
            typedData as unknown as TypedMessage<MessageTypes>,
            version,
          ),
        ).toBe(typedData);
      });
    });
  }

  describe('V4', () => {
    const version = SignTypedDataVersion.V4;

    it('normalizes arrays', () => {
      const normalized = expectSameHash(
        buildSingleFieldMessage('address[]', [
          '0xbBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB',
          '0x0',
        ]),
        version,
      );

      expect(normalized.message.data).toStrictEqual([
        '0xbBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB',
        '0x0000000000000000000000000000000000000000',
      ]);
    });

    it('normalizes arrays of structs', () => {
      const typedData: TypedMessage<MessageTypes> = {
        types: {
          EIP712Domain: DOMAIN_TYPE,
          Order: [{ name: 'consideration', type: 'Item[]' }],
          Item: [
            { name: 'recipient', type: 'address' },
            { name: 'amount', type: 'uint256' },
          ],
        },
        primaryType: 'Order',
        domain: DOMAIN,
        message: {
          consideration: [
            {
              recipient: '0xbBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB',
              amount: 1,
            },
            { recipient: BigInt(FIRST_ADDRESS).toString(10), amount: '' },
          ],
        },
      };

      const normalized = expectSameHash(typedData, version);

      expect(normalized.message.consideration).toStrictEqual([
        { recipient: '0xbBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB', amount: 1 },
        { recipient: FIRST_ADDRESS, amount: '0' },
      ]);
    });

    it('does not change arrays without normalized values', () => {
      const typedData = buildSingleFieldMessage('uint256[]', [1, '2']);

      expect(TypedDataUtils.normalizeTypedData(typedData, version)).toBe(
        typedData,
      );
    });

    it('does not change array fields with a value that is not an array', () => {
      const typedData = buildSingleFieldMessage('address[]', '0x0');

      expect(TypedDataUtils.normalizeTypedData(typedData, version)).toBe(
        typedData,
      );
    });

    it('does not change null structs', () => {
      const typedData: TypedMessage<MessageTypes> = {
        types: {
          EIP712Domain: DOMAIN_TYPE,
          Message: [{ name: 'data', type: 'Inner' }],
          Inner: [{ name: 'value', type: 'address' }],
        },
        primaryType: 'Message',
        domain: DOMAIN,
        message: { data: null },
      };

      expect(expectSameHash(typedData, version)).toBe(typedData);
    });
  });

  describe('V3', () => {
    it('does not change arrays, which cannot be encoded', () => {
      const typedData = buildSingleFieldMessage('address[]', ['0x0']);

      expect(
        TypedDataUtils.normalizeTypedData(typedData, SignTypedDataVersion.V3),
      ).toBe(typedData);
    });
  });

  it('throws for an invalid version', () => {
    expect(() =>
      TypedDataUtils.normalizeTypedData(
        buildPermit(),
        SignTypedDataVersion.V1 as SignTypedDataVersion.V4,
      ),
    ).toThrow('SignTypedDataVersion not allowed');
  });

  it.each(['bytes0', 'bytes33'])(
    'encodes negative numbers in %s fields as zero bytes',
    (type) => {
      expect(
        bytesToHex(
          TypedDataUtils.encodeData(
            'Message',
            { data: -1 },
            { Message: [{ name: 'data', type }] },
            SignTypedDataVersion.V4,
          ),
        ),
      ).toBe(
        bytesToHex(
          TypedDataUtils.encodeData(
            'Message',
            { data: new Uint8Array(32) },
            { Message: [{ name: 'data', type }] },
            SignTypedDataVersion.V4,
          ),
        ),
      );
    },
  );

  it('encodes UTF-8 strings in bytes fields as they were encoded before normalization was added', () => {
    const typedData = buildSingleFieldMessage('bytes', 'Hello');

    expect(
      bytesToHex(
        TypedDataUtils.encodeData(
          'Message',
          typedData.message,
          typedData.types,
          SignTypedDataVersion.V4,
        ),
      ),
    ).toBe(
      bytesToHex(
        TypedDataUtils.encodeData(
          'Message',
          { data: bytesToHex(stringToBytes('Hello')) },
          typedData.types,
          SignTypedDataVersion.V4,
        ),
      ),
    );
  });
});
