import { SignTypedDataVersion } from '@metamask/eth-sig-util';
import type { MessageTypes, TypedMessage } from '@metamask/eth-sig-util';
import deepFreeze from 'deep-freeze-strict';
import { klona } from 'klona';
import { describe, expect, it } from 'vitest';

import { normalizeTypedMessage } from './normalize.js';

const MESSAGE_DATA_MOCK = {
  types: {
    Permit: [
      {
        name: 'owner',
        type: 'address',
      },
      {
        name: 'spender',
        type: 'address',
      },
      {
        name: 'value',
        type: 'uint256',
      },
      {
        name: 'nonce',
        type: 'uint256',
      },
      {
        name: 'deadline',
        type: 'uint256',
      },
    ],
    EIP712Domain: [
      {
        name: 'name',
        type: 'string',
      },
      {
        name: 'version',
        type: 'string',
      },
      {
        name: 'chainId',
        type: 'uint256',
      },
      {
        name: 'verifyingContract',
        type: 'address',
      },
    ],
  },
  domain: {
    name: 'Liquid staked Ether 2.0',
    version: '2',
    chainId: '0x1',
    verifyingContract: '0xae7ab96520de3a18e5e111b5eaab095312d7fe84',
  },
  primaryType: 'Permit',
  message: {
    owner: '0x6d404afe1a6a07aa3cbcbf9fd027671df628ebfc',
    spender: '0x63605E53D422C4F1ac0e01390AC59aAf84C44A51',
    value:
      '115792089237316195423570985008687907853269984665640564039457584007913129639935',
    nonce: '0',
    deadline: '4482689033',
  },
};

describe('normalizeTypedMessage', () => {
  const parseNormalizerResult = (
    data: Record<string, unknown>,
  ): TypedMessage<MessageTypes> => {
    return JSON.parse(
      normalizeTypedMessage(JSON.stringify(data), SignTypedDataVersion.V4),
    );
  };

  it('should normalize verifyingContract address in domain', () => {
    const msgMock = {
      ...MESSAGE_DATA_MOCK,
      domain: {
        ...MESSAGE_DATA_MOCK.domain,
        verifyingContract: '0Xae7ab96520de3a18e5e111b5eaab095312d7fe84',
      },
    };
    const normalizedData = parseNormalizerResult(msgMock);
    expect(normalizedData.domain.verifyingContract).toBe(
      '0xae7ab96520de3a18e5e111b5eaab095312d7fe84',
    );
  });

  it('should normalize verifyingContract address in readonly data', () => {
    const data = klona(MESSAGE_DATA_MOCK);
    data.domain.verifyingContract =
      '0Xae7ab96520de3a18e5e111b5eaab095312d7fe84';
    deepFreeze(data);

    const normalizedData = parseNormalizerResult(data);

    expect(normalizedData.domain.verifyingContract).toBe(
      '0xae7ab96520de3a18e5e111b5eaab095312d7fe84',
    );
  });

  it('should not modify if verifyingContract is already hexadecimal', () => {
    const expectedVerifyingContract =
      '0xae7ab96520de3a18e5e111b5eaab095312d7fe84';
    const messageDataWithHexAddress = {
      ...MESSAGE_DATA_MOCK,
      domain: {
        ...MESSAGE_DATA_MOCK.domain,
        verifyingContract: expectedVerifyingContract,
      },
    };

    const normalizedData = parseNormalizerResult(messageDataWithHexAddress);

    expect(normalizedData.domain.verifyingContract).toBe(
      expectedVerifyingContract,
    );
  });

  it.each([
    ['cosmos', '0x0000000000000000000000000000000000167004'],
    ['', '0x0000000000000000000000000000000000000000'],
  ])(
    'should accept the verifyingContract %j and normalize it to the address that is signed',
    (verifyingContract, expected) => {
      const normalizedData = parseNormalizerResult({
        ...MESSAGE_DATA_MOCK,
        domain: { ...MESSAGE_DATA_MOCK.domain, verifyingContract },
      });

      expect(normalizedData.domain.verifyingContract).toBe(expected);
    },
  );

  it('should return the same string if nothing is normalized', () => {
    const messageData = JSON.stringify(MESSAGE_DATA_MOCK);

    expect(normalizeTypedMessage(messageData, SignTypedDataVersion.V4)).toBe(
      messageData,
    );
  });

  it('should not serialize again a string that is not compact if nothing is normalized', () => {
    const messageData = JSON.stringify(MESSAGE_DATA_MOCK, null, 2);

    expect(normalizeTypedMessage(messageData, SignTypedDataVersion.V4)).toBe(
      messageData,
    );
  });

  it('should normalize values to the values that are signed', () => {
    const normalizedData = parseNormalizerResult({
      ...MESSAGE_DATA_MOCK,
      message: {
        ...MESSAGE_DATA_MOCK.message,
        spender: BigInt(MESSAGE_DATA_MOCK.message.spender).toString(10),
        nonce: ' 0',
      },
    });

    expect(normalizedData.message).toStrictEqual({
      ...MESSAGE_DATA_MOCK.message,
      spender: MESSAGE_DATA_MOCK.message.spender.toLowerCase(),
      nonce: '0',
    });
  });

  it('should return an object as a JSON string if nothing is normalized', () => {
    expect(
      normalizeTypedMessage(MESSAGE_DATA_MOCK, SignTypedDataVersion.V4),
    ).toBe(JSON.stringify(MESSAGE_DATA_MOCK));
  });

  it('should normalize values of an object to a JSON string', () => {
    const normalizedMessageData = normalizeTypedMessage(
      {
        ...MESSAGE_DATA_MOCK,
        message: { ...MESSAGE_DATA_MOCK.message, nonce: ' 0' },
      },
      SignTypedDataVersion.V4,
    );

    expect(typeof normalizedMessageData).toBe('string');
    const normalizedData: TypedMessage<MessageTypes> = JSON.parse(
      normalizedMessageData as string,
    );

    expect(normalizedData.message.nonce).toBe('0');
  });

  it('should not modify a number in a string field', () => {
    const messageData = {
      ...MESSAGE_DATA_MOCK,
      types: {
        ...MESSAGE_DATA_MOCK.types,
        Permit: [{ name: 'owner', type: 'string' }],
      },
      message: { owner: 1 },
    };

    expect(parseNormalizerResult(messageData)).toStrictEqual(messageData);
  });

  it('should not modify other parts of the message data', () => {
    const normalizedData = parseNormalizerResult(MESSAGE_DATA_MOCK);
    expect(normalizedData.message).toStrictEqual(MESSAGE_DATA_MOCK.message);
    expect(normalizedData.types).toStrictEqual(MESSAGE_DATA_MOCK.types);
    expect(normalizedData.primaryType).toStrictEqual(
      MESSAGE_DATA_MOCK.primaryType,
    );
  });

  describe('with a number that is not finite', () => {
    const buildMessageData = (domain: Record<string, unknown>): string =>
      JSON.stringify({
        types: {
          EIP712Domain: [],
          Message: [
            { name: 's', type: 'string' },
            { name: 'u', type: 'uint256' },
          ],
        },
        primaryType: 'Message',
        domain,
        message: { s: 'NON_FINITE', u: ' 1 ' },
      }).replace('"NON_FINITE"', '1e400');

    it('should normalize a string without a verifyingContract and keep the number', () => {
      const normalizedMessageData = normalizeTypedMessage(
        buildMessageData({}),
        SignTypedDataVersion.V4,
      );
      const normalizedData: TypedMessage<MessageTypes> = JSON.parse(
        normalizedMessageData,
      );

      expect(normalizedMessageData).toContain('"s":1e999');
      expect(normalizedData.message).toStrictEqual({ s: Infinity, u: '1' });
    });

    it('should keep negative numbers and numbers in nested values', () => {
      const messageData = buildMessageData({}).replace(
        '"message":{',
        '"extra":[-1e400,{"a":1e400}],"message":{',
      );
      const normalizedData: { extra: unknown } = JSON.parse(
        normalizeTypedMessage(messageData, SignTypedDataVersion.V4),
      );

      expect(normalizedData.extra).toStrictEqual([-Infinity, { a: Infinity }]);
    });

    it('should return a string without a verifyingContract as is if nothing is normalized', () => {
      const messageData = buildMessageData({}).replace('" 1 "', '"1"');

      expect(normalizeTypedMessage(messageData, SignTypedDataVersion.V4)).toBe(
        messageData,
      );
    });

    it('should normalize a string with a verifyingContract, as it was serialized before', () => {
      const normalizedData: TypedMessage<MessageTypes> = JSON.parse(
        normalizeTypedMessage(
          buildMessageData({
            verifyingContract: MESSAGE_DATA_MOCK.domain.verifyingContract,
          }),
          SignTypedDataVersion.V4,
        ),
      );

      expect(normalizedData.message).toStrictEqual({ s: null, u: '1' });
    });
  });

  it('should keep the chain ID as it was sent', () => {
    const normalizedData = parseNormalizerResult({
      ...MESSAGE_DATA_MOCK,
      domain: { ...MESSAGE_DATA_MOCK.domain, chainId: ' 0x1' },
      message: { ...MESSAGE_DATA_MOCK.message, nonce: ' 0' },
    });

    expect(normalizedData.domain.chainId).toBe(' 0x1');
    expect(normalizedData.message.nonce).toBe('0');
  });

  it('should return the same string if only the chain ID would be normalized', () => {
    const messageData = JSON.stringify({
      ...MESSAGE_DATA_MOCK,
      domain: { ...MESSAGE_DATA_MOCK.domain, chainId: '0X1' },
    });

    expect(normalizeTypedMessage(messageData, SignTypedDataVersion.V4)).toBe(
      messageData,
    );
  });

  it('should return an object with only a chain ID to normalize as a JSON string', () => {
    const messageData = {
      ...MESSAGE_DATA_MOCK,
      domain: { ...MESSAGE_DATA_MOCK.domain, chainId: '0X1' },
    };

    expect(normalizeTypedMessage(messageData, SignTypedDataVersion.V4)).toBe(
      JSON.stringify(messageData),
    );
  });

  it('should return data as is if not parsable', () => {
    expect(
      normalizeTypedMessage('Not parsable data', SignTypedDataVersion.V4),
    ).toBe('Not parsable data');
  });
});
