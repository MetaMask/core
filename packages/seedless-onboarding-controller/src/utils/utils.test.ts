import { SomeError } from '@metamask/auth-network-utils';
import { bytesToBase64 } from '@metamask/byte-utils';
import {
  EncAccountDataType,
  TOPRFError,
  TOPRFErrorCode,
} from '@metamask/toprf-secure-backup';
import { utf8ToBytes } from '@noble/ciphers/utils.js';
import { describe, expect, it } from 'vitest';

import { createMockJWTToken } from '../../tests/mocks/utils.js';
import {
  SeedlessOnboardingControllerErrorMessage,
  SecretType,
} from '../constants.js';
import { SecretMetadata } from '../SecretMetadata.js';
import type { DecodedNodeAuthToken } from '../types.js';
import {
  compareAndGetLatestToken,
  decodeJWTToken,
  decodeNodeAuthToken,
  getInvalidPrimarySecretDataTypeErrorData,
  getLatestAccessToken,
  getSecretTypeFromDataType,
  isAuthTokenError,
  isCouldNotDeriveEncryptionKeyError,
  isCouldNotDeriveThresholdAuthPubKeyError,
  isMaxKeyChainLengthError,
  isTokenNearExpiry,
  parseVaultData,
} from './utils.js';

describe('utils', () => {
  describe('decodeNodeAuthToken', () => {
    /**
     * Creates a mock node auth token for testing
     *
     * @param params - The parameters for the token
     * @returns The base64 encoded token
     */
    const createMockNodeAuthToken = (
      params: Partial<DecodedNodeAuthToken> = {},
    ): string => {
      const defaultToken: DecodedNodeAuthToken = {
        exp: Math.floor(Date.now() / 1000) + 3600, // 1 hour from now
        temp_key_x: 'mock_temp_key_x',
        temp_key_y: 'mock_temp_key_y',
        aud: 'mock_audience',
        verifier_name: 'mock_verifier',
        verifier_id: 'mock_verifier_id',
        scope: 'mock_scope',
        signature: 'mock_signature',
        ...params,
      };
      const tokenJson = JSON.stringify(defaultToken);
      const tokenBytes = utf8ToBytes(tokenJson);
      return bytesToBase64(tokenBytes);
    };

    it('should successfully decode a valid node auth token', () => {
      const mockToken = createMockNodeAuthToken({
        exp: 1234567890,
        temp_key_x: 'test_key_x',
        temp_key_y: 'test_key_y',
        aud: 'test_audience',
        verifier_name: 'test_verifier',
        verifier_id: 'test_verifier_id',
        scope: 'test_scope',
        signature: 'test_signature',
      });

      const result = decodeNodeAuthToken(mockToken);

      expect(result).toStrictEqual({
        exp: 1234567890,
        temp_key_x: 'test_key_x',
        temp_key_y: 'test_key_y',
        aud: 'test_audience',
        verifier_name: 'test_verifier',
        verifier_id: 'test_verifier_id',
        scope: 'test_scope',
        signature: 'test_signature',
      });
    });

    it('should handle token with special characters in string fields', () => {
      const mockToken = createMockNodeAuthToken({
        verifier_name: 'test-verifier_name.with+special&chars',
        aud: 'https://example.com/audience',
        scope: 'read:profile write:data',
      });

      const result = decodeNodeAuthToken(mockToken);

      expect(result.verifier_name).toBe(
        'test-verifier_name.with+special&chars',
      );
      expect(result.aud).toBe('https://example.com/audience');
      expect(result.scope).toBe('read:profile write:data');
    });
  });

  describe('decodeJWTToken', () => {
    it('should successfully decode a valid JWT token', () => {
      const mockPayload = {
        exp: 1234567890,
        iat: 1234567800,
        aud: 'test_audience',
        iss: 'test_issuer',
        sub: 'test_subject',
      };
      const mockToken = createMockJWTToken(mockPayload);

      const result = decodeJWTToken(mockToken);

      expect(result).toStrictEqual(mockPayload);
    });

    it('should handle JWT token with padding issues', () => {
      // Create a token where the payload needs padding
      const payload = {
        exp: 123,
        iat: 100,
        aud: 'test',
        iss: 'test',
        sub: 'test',
      };
      const header = { alg: 'HS256', typ: 'JWT' };
      const encodedHeader = Buffer.from(JSON.stringify(header)).toString(
        'base64',
      );
      // Create a payload that when base64 encoded doesn't have proper padding
      const encodedPayload = Buffer.from(JSON.stringify(payload))
        .toString('base64')
        .replace(/[=]/gu, '');
      const signature = 'signature';
      const token = `${encodedHeader}.${encodedPayload}.${signature}`;

      const result = decodeJWTToken(token);

      expect(result.exp).toBe(123);
      expect(result.iat).toBe(100);
      expect(result.aud).toBe('test');
    });

    it('should throw an error for token with incorrect number of parts', () => {
      const invalidToken = 'header.payload'; // Missing signature

      expect(() => {
        decodeJWTToken(invalidToken);
      }).toThrow('Invalid JWT token format');
    });

    it('should throw an error for token with too many parts', () => {
      const invalidToken = 'header.payload.signature.extra'; // Too many parts

      expect(() => {
        decodeJWTToken(invalidToken);
      }).toThrow('Invalid JWT token format');
    });

    it('should handle JWT token with special characters in string fields', () => {
      const mockToken = createMockJWTToken({
        aud: 'https://example.com/audience',
        iss: 'https://issuer.example.com',
        sub: 'user-123@example.com',
      });

      const result = decodeJWTToken(mockToken);

      expect(result.aud).toBe('https://example.com/audience');
      expect(result.iss).toBe('https://issuer.example.com');
      expect(result.sub).toBe('user-123@example.com');
    });

    it('should decode a base64url JWT payload', () => {
      // `~~~?` lands on both base64 alphabets (`+`/`/` and `-`/`_`).
      const payload = {
        exp: 1234567890,
        iat: 1234567800,
        aud: 'test_audience',
        iss: 'test_issuer',
        sub: 'user-1',
        nonce: '~~~?',
      };
      const encode = (value: Record<string, unknown>): string =>
        bytesToBase64(utf8ToBytes(JSON.stringify(value)))
          .replace(/\+/gu, '-')
          .replace(/\//gu, '_')
          .replace(/=+$/u, '');
      const encodedPayload = encode(payload);
      expect(encodedPayload).toMatch(/-/u);
      expect(encodedPayload).toMatch(/_/u);
      const token = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encodedPayload}.signature`;

      expect(decodeJWTToken(token)).toStrictEqual(payload);
    });

    it('should decode a standard base64 JWT payload that contains + and /', () => {
      const payload = {
        exp: 1234567890,
        iat: 1234567800,
        aud: 'test_audience',
        iss: 'test_issuer',
        sub: 'user-1',
        nonce: '~~~?',
      };
      const encode = (value: Record<string, unknown>): string =>
        bytesToBase64(utf8ToBytes(JSON.stringify(value))).replace(/=+$/u, '');
      const encodedPayload = encode(payload);
      expect(encodedPayload).toMatch(/\+/u);
      expect(encodedPayload).toMatch(/\//u);
      const token = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encodedPayload}.signature`;

      expect(decodeJWTToken(token)).toStrictEqual(payload);
    });
  });

  describe('compareAndGetLatestToken', () => {
    it('should return the first token when it has a later expiration', () => {
      const laterToken = createMockJWTToken({ exp: 2000000000 }); // Later expiration
      const earlierToken = createMockJWTToken({ exp: 1000000000 }); // Earlier expiration

      const result = compareAndGetLatestToken(laterToken, earlierToken);

      expect(result).toBe(laterToken);
    });

    it('should return the second token when it has a later expiration', () => {
      const earlierToken = createMockJWTToken({ exp: 1000000000 }); // Earlier expiration
      const laterToken = createMockJWTToken({ exp: 2000000000 }); // Later expiration

      const result = compareAndGetLatestToken(earlierToken, laterToken);

      expect(result).toBe(laterToken);
    });

    it('should return the second token when both have the same expiration', () => {
      const token1 = createMockJWTToken({ exp: 1500000000 });
      const token2 = createMockJWTToken({ exp: 1500000000 });

      const result = compareAndGetLatestToken(token1, token2);

      expect(result).toBe(token2);
    });

    it('should return the second token when the first token is invalid', () => {
      const invalidToken = 'invalid.token'; // Missing signature part
      const validToken = createMockJWTToken({ exp: 1500000000 });

      const result = compareAndGetLatestToken(invalidToken, validToken);

      expect(result).toBe(validToken);
    });

    it('should return the first token when the second token is invalid', () => {
      const validToken = createMockJWTToken({ exp: 1500000000 });
      const invalidToken = 'not-a-valid-jwt-token';

      const result = compareAndGetLatestToken(validToken, invalidToken);

      expect(result).toBe(validToken);
    });

    it('should return the second token when both tokens are invalid', () => {
      const invalidToken1 = 'invalid.token';
      const invalidToken2 = 'also.invalid';

      const result = compareAndGetLatestToken(invalidToken1, invalidToken2);

      // First token is invalid, so it returns the second token
      expect(result).toBe(invalidToken2);
    });

    it('should handle tokens with expiration times close together', () => {
      const token1 = createMockJWTToken({ exp: 1500000001 });
      const token2 = createMockJWTToken({ exp: 1500000000 });

      const result = compareAndGetLatestToken(token1, token2);

      expect(result).toBe(token1);
    });
  });

  describe('getLatestAccessToken', () => {
    it('returns the vault token when there is no token from before unlock', () => {
      const vaultToken = createMockJWTToken({ exp: 1500000000 });

      expect(getLatestAccessToken(undefined, vaultToken)).toBe(vaultToken);
    });

    it('returns the token from before unlock when it expires later', () => {
      const refreshedToken = createMockJWTToken({ exp: 2000000000 });
      const vaultToken = createMockJWTToken({ exp: 1000000000 });

      expect(getLatestAccessToken(refreshedToken, vaultToken)).toBe(
        refreshedToken,
      );
    });

    it('returns the vault token when it expires later', () => {
      const refreshedToken = createMockJWTToken({ exp: 1000000000 });
      const vaultToken = createMockJWTToken({ exp: 2000000000 });

      expect(getLatestAccessToken(refreshedToken, vaultToken)).toBe(vaultToken);
    });
  });

  describe('getSecretTypeFromDataType', () => {
    it('should throw an error for unknown EncAccountDataType', () => {
      const unknownDataType = 'UnknownType' as unknown as EncAccountDataType;
      expect(() => getSecretTypeFromDataType(unknownDataType)).toThrow(
        'Unknown EncAccountDataType: UnknownType',
      );
    });
  });

  describe('getInvalidPrimarySecretDataTypeErrorData', () => {
    it('should return dataType values in secret order', () => {
      const secrets = [
        new SecretMetadata('seed phrase', {
          type: SecretType.Mnemonic,
          dataType: EncAccountDataType.ImportedSrp,
        }),
        new SecretMetadata('private key', {
          type: SecretType.PrivateKey,
          dataType: EncAccountDataType.ImportedPrivateKey,
        }),
        new SecretMetadata('another private key', {
          type: SecretType.PrivateKey,
          dataType: EncAccountDataType.ImportedPrivateKey,
        }),
      ];

      expect(getInvalidPrimarySecretDataTypeErrorData(secrets)).toStrictEqual([
        EncAccountDataType.ImportedSrp,
        EncAccountDataType.ImportedPrivateKey,
        EncAccountDataType.ImportedPrivateKey,
      ]);
    });

    it('should fall back to SecretType when dataType is missing', () => {
      const secrets = [
        new SecretMetadata('seed phrase', {
          type: SecretType.Mnemonic,
        }),
      ];

      expect(getInvalidPrimarySecretDataTypeErrorData(secrets)).toStrictEqual([
        SecretType.Mnemonic,
      ]);
    });
  });

  describe('isTokenNearExpiry', () => {
    it('uses exact expiry when no issued-at timestamp is provided', () => {
      expect(isTokenNearExpiry(100, undefined, 99)).toBe(false);
      expect(isTokenNearExpiry(100, undefined, 100)).toBe(true);
    });

    it('returns true during the final ten percent of the token lifetime', () => {
      expect(isTokenNearExpiry(100, 0, 89)).toBe(false);
      expect(isTokenNearExpiry(100, 0, 90)).toBe(true);
    });

    it('falls back to exact expiry for malformed lifetimes', () => {
      expect(isTokenNearExpiry(100, 100, 99)).toBe(false);
      expect(isTokenNearExpiry(100, 100, 100)).toBe(true);
    });
  });

  describe('parseVaultData', () => {
    const validVaultData = {
      toprfEncryptionKey: 'toprf-encryption-key',
      toprfPwEncryptionKey: 'toprf-password-encryption-key',
      toprfAuthKeyPair: 'toprf-auth-key-pair',
      revokeToken: 'revoke-token',
      accessToken: 'access-token',
    };

    it('parses valid serialized vault data', () => {
      expect(parseVaultData(JSON.stringify(validVaultData))).toStrictEqual(
        validVaultData,
      );
    });

    it('throws VaultDataError for non-string or malformed data', () => {
      expect(() => parseVaultData(undefined)).toThrow(
        SeedlessOnboardingControllerErrorMessage.VaultDataError,
      );
      expect(() => parseVaultData('not-json')).toThrow(
        SeedlessOnboardingControllerErrorMessage.VaultDataError,
      );
    });

    it('throws InvalidVaultData for a parsed value with an invalid shape', () => {
      expect(() =>
        parseVaultData(JSON.stringify({ ...validVaultData, accessToken: 1 })),
      ).toThrow(SeedlessOnboardingControllerErrorMessage.InvalidAccessToken);
    });
  });

  describe('TOPRF error predicates', () => {
    it('identifies authentication token errors', () => {
      expect(
        isAuthTokenError(
          new TOPRFError(TOPRFErrorCode.AuthTokenExpired, 'expired'),
        ),
      ).toBe(true);
      expect(
        isAuthTokenError(
          new TOPRFError(TOPRFErrorCode.InvalidAuthToken, 'invalid'),
        ),
      ).toBe(true);
      expect(
        isAuthTokenError(
          new SomeError({
            errors: [],
            responses: [],
            predicate: TOPRFError.authTokenExpired(),
          }),
        ),
      ).toBe(true);
      expect(
        isAuthTokenError(
          new SomeError({
            errors: [],
            responses: [],
            predicate: TOPRFError.invalidAuthToken(),
          }),
        ),
      ).toBe(true);
      expect(
        isAuthTokenError(
          new SomeError({
            errors: [],
            responses: [],
            predicate: TOPRFError.insufficientValidResponses('insufficient'),
          }),
        ),
      ).toBe(false);
      expect(
        isAuthTokenError(
          new SomeError({
            errors: [new Error('network')],
            responses: [],
            predicate: undefined,
          }),
        ),
      ).toBe(false);
      expect(
        isAuthTokenError(
          new TOPRFError(
            TOPRFErrorCode.MaxKeyChainLengthExceeded,
            'max key chain length',
          ),
        ),
      ).toBe(false);
      expect(isAuthTokenError(new Error('not a TOPRF error'))).toBe(false);
    });

    it('identifies max key chain length errors', () => {
      expect(
        isMaxKeyChainLengthError(
          new TOPRFError(
            TOPRFErrorCode.MaxKeyChainLengthExceeded,
            'max key chain length',
          ),
        ),
      ).toBe(true);
      expect(
        isMaxKeyChainLengthError(
          new TOPRFError(TOPRFErrorCode.AuthTokenExpired, 'expired'),
        ),
      ).toBe(false);
      expect(isMaxKeyChainLengthError(new Error('not a TOPRF error'))).toBe(
        false,
      );
    });

    it('identifies could not derive encryption key errors', () => {
      expect(
        isCouldNotDeriveEncryptionKeyError(
          new TOPRFError(
            TOPRFErrorCode.CouldNotDeriveEncryptionKey,
            'could not derive',
          ),
        ),
      ).toBe(true);
      expect(
        isCouldNotDeriveEncryptionKeyError(
          new TOPRFError(TOPRFErrorCode.AuthTokenExpired, 'expired'),
        ),
      ).toBe(false);
      expect(
        isCouldNotDeriveEncryptionKeyError(new Error('not a TOPRF error')),
      ).toBe(false);
    });

    it('identifies could not derive threshold auth public key errors', () => {
      expect(
        isCouldNotDeriveThresholdAuthPubKeyError(
          TOPRFError.couldNotDeriveThresholdAuthPubKey(),
        ),
      ).toBe(true);
      expect(
        isCouldNotDeriveThresholdAuthPubKeyError(
          new TOPRFError(
            TOPRFErrorCode.CouldNotDeriveEncryptionKey,
            'could not derive',
          ),
        ),
      ).toBe(false);
      expect(
        isCouldNotDeriveThresholdAuthPubKeyError(
          new Error('not a TOPRF error'),
        ),
      ).toBe(false);
    });

    it('returns true for a SomeError wrapping the nodes "Error getting pub key" response', () => {
      // Nodes without a key for the verifier ID answer with this JSON-RPC
      // error data, which `Some` surfaces as a `SomeError` rather than a
      // `TOPRFError`.
      const error = new SomeError({
        errors: [new Error('Error getting pub key')],
        responses: [],
        predicate: undefined,
      });

      expect(isCouldNotDeriveThresholdAuthPubKeyError(error)).toBe(true);
    });

    it('returns true for the SomeError shape logged when every node lacks the key', () => {
      const error = new SomeError({
        errors: [
          new Error('Error getting pub key'),
          new Error('Error getting pub key'),
          new Error('Error getting pub key'),
          new Error('Error getting pub key'),
          new Error('Error getting pub key'),
        ],
        responses: [],
        predicate: TOPRFError.insufficientValidResponses(
          'Insufficient get pub key request results, expected 3 but got 0',
        ),
      });

      expect(isCouldNotDeriveThresholdAuthPubKeyError(error)).toBe(true);
    });

    it('returns false for a SomeError with other errors', () => {
      const error = new SomeError({
        errors: [new Error('Some other failure')],
        responses: [],
        predicate: undefined,
      });

      expect(isCouldNotDeriveThresholdAuthPubKeyError(error)).toBe(false);
    });

    it('returns true for a SomeError whose predicate is CouldNotDeriveThresholdAuthPubKey', () => {
      const error = new SomeError({
        errors: [],
        responses: [],
        predicate: TOPRFError.couldNotDeriveThresholdAuthPubKey(),
      });

      expect(isCouldNotDeriveThresholdAuthPubKeyError(error)).toBe(true);
    });

    it('returns false when only some nodes report "Error getting pub key" alongside transient failures', () => {
      const mixedError = new SomeError({
        errors: [
          new Error('Error getting pub key'),
          new Error('Promise timed out'),
        ],
        responses: [],
        predicate: undefined,
      });
      const partialUndefinedError = new SomeError({
        errors: [new Error('Error getting pub key'), undefined],
        responses: [],
        predicate: undefined,
      });
      const emptyErrors = new SomeError({
        errors: [],
        responses: [],
        predicate: undefined,
      });

      expect(isCouldNotDeriveThresholdAuthPubKeyError(mixedError)).toBe(false);
      expect(
        isCouldNotDeriveThresholdAuthPubKeyError(partialUndefinedError),
      ).toBe(false);
      expect(isCouldNotDeriveThresholdAuthPubKeyError(emptyErrors)).toBe(false);
    });

    it('returns false when a SomeError has an auth token predicate error', () => {
      const error = new SomeError({
        errors: [new Error('Error getting pub key')],
        responses: [],
        predicate: TOPRFError.authTokenExpired(),
      });

      expect(isCouldNotDeriveThresholdAuthPubKeyError(error)).toBe(false);
    });
  });
});
