import { safelyExecuteWithTimeout } from '@metamask/controller-utils';
import { Messenger, MOCK_ANY_NAMESPACE } from '@metamask/messenger';
import type {
  MessengerActions,
  MessengerEvents,
  MockAnyNamespace,
} from '@metamask/messenger';
import nock from 'nock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance, MockedFunction } from 'vitest';

import {
  PhishingController,
  SECURITY_ALERTS_BASE_URL,
  TOKEN_BULK_SCANNING_ENDPOINT,
} from './PhishingController.js';
import type {
  PhishingControllerMessenger,
  PhishingControllerOptions,
} from './PhishingController.js';
import { TokenScanResultType } from './types.js';
import type { BulkTokenScanRequest, TokenScanApiResponse } from './types.js';

vi.mock(import('@metamask/controller-utils'), async (importOriginal) => ({
  ...(await importOriginal()),
  safelyExecuteWithTimeout: vi.fn(),
}));

const mockSafelyExecuteWithTimeout = safelyExecuteWithTimeout as MockedFunction<
  typeof safelyExecuteWithTimeout
>;

const controllerName = 'PhishingController';

type AllPhishingControllerActions =
  MessengerActions<PhishingControllerMessenger>;

type AllPhishingControllerEvents = MessengerEvents<PhishingControllerMessenger>;

type RootMessenger = Messenger<
  MockAnyNamespace,
  AllPhishingControllerActions,
  AllPhishingControllerEvents,
  RootMessenger
>;

/**
 * Creates and returns a root messenger for testing
 *
 * @returns A messenger instance
 */
function getRootMessenger(): RootMessenger {
  return new Messenger({
    namespace: MOCK_ANY_NAMESPACE,
  });
}

/**
 * Constructs a messenger with transaction events enabled.
 *
 * @returns A restricted messenger that can listen to TransactionController events.
 */
function getMessengerWithTransactionEvents() {
  const rootMessenger = getRootMessenger();

  const messenger = new Messenger<
    typeof controllerName,
    AllPhishingControllerActions,
    AllPhishingControllerEvents,
    RootMessenger
  >({
    namespace: controllerName,
    parent: rootMessenger,
  });

  rootMessenger.delegate({
    actions: [],
    events: ['TransactionController:stateChange'],
    messenger,
  });

  return {
    messenger,
  };
}

/**
 * Construct a Phishing Controller with the given options if any.
 *
 * @param options - The Phishing Controller options.
 * @returns The constructed Phishing Controller.
 */
function getPhishingController(options?: Partial<PhishingControllerOptions>) {
  return new PhishingController({
    messenger: getMessengerWithTransactionEvents().messenger,
    ...options,
  });
}

describe('PhishingController - Bulk Token Scanning', () => {
  let controller: PhishingController;
  let consoleErrorSpy: MockInstance;
  let consoleWarnSpy: MockInstance;

  beforeEach(() => {
    controller = getPhishingController();
    consoleErrorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    consoleWarnSpy = vi
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);

    // Reset the mock to its default behavior (pass through to real implementation)
    mockSafelyExecuteWithTimeout.mockImplementation(
      async (fn, throwOnTimeout, timeout) => {
        return (
          await vi.importActual<typeof import('@metamask/controller-utils')>(
            '@metamask/controller-utils',
          )
        ).safelyExecuteWithTimeout(fn, throwOnTimeout, timeout);
      },
    );
  });

  afterEach(() => {
    nock.cleanAll();
    consoleErrorSpy.mockRestore();
    consoleWarnSpy.mockRestore();
  });

  describe('bulkScanTokens', () => {
    describe('input validation', () => {
      it('should return empty object when tokens array is empty', async () => {
        const request: BulkTokenScanRequest = {
          chainId: '0x1',
          tokens: [],
        };

        const result = await controller.bulkScanTokens(request);

        expect(result).toStrictEqual({});
      });

      it('should return empty object when tokens is null/undefined', async () => {
        const request: BulkTokenScanRequest = {
          chainId: '0x1',
          // @ts-expect-error Testing invalid input
          tokens: null,
        };

        const result = await controller.bulkScanTokens(request);

        expect(result).toStrictEqual({});
      });

      it('should return empty object and log warning when too many tokens provided', async () => {
        const tokens = Array.from(
          { length: 101 },
          (_, i) => `0x${i.toString().padStart(40, '0')}`,
        );
        const request: BulkTokenScanRequest = {
          chainId: '0x1',
          tokens,
        };

        const result = await controller.bulkScanTokens(request);

        expect(result).toStrictEqual({});
        expect(consoleWarnSpy).toHaveBeenCalledWith(
          'Maximum of 100 tokens allowed per request',
        );
      });

      it('should return empty object and log warning for unknown chain ID', async () => {
        const request: BulkTokenScanRequest = {
          chainId: '0x999',
          tokens: ['0x1234567890123456789012345678901234567890'],
        };

        const result = await controller.bulkScanTokens(request);

        expect(result).toStrictEqual({});
        expect(consoleWarnSpy).toHaveBeenCalledWith(
          'Unsupported chain ID: 0x999',
        );
      });

      it('should return empty object and log warning for a known chain that is not supported by token scanning', async () => {
        const scope = nock(SECURITY_ALERTS_BASE_URL)
          .post(TOKEN_BULK_SCANNING_ENDPOINT)
          .reply(200, { results: {} });

        const request: BulkTokenScanRequest = {
          chainId: '0x64',
          tokens: ['0x1234567890123456789012345678901234567890'],
        };

        const result = await controller.bulkScanTokens(request);

        expect(result).toStrictEqual({});
        expect(scope.isDone()).toBe(false);
        expect(consoleWarnSpy).toHaveBeenCalledWith(
          'Unsupported chain ID: 0x64',
        );
        nock.cleanAll();
      });

      it('should handle case insensitive chainId', async () => {
        const mockApiResponse: TokenScanApiResponse = {
          results: {
            '0x1234567890123456789012345678901234567890': {
              result_type: TokenScanResultType.Benign,
            },
          },
        };

        const scope = nock(SECURITY_ALERTS_BASE_URL)
          .post(TOKEN_BULK_SCANNING_ENDPOINT)
          .reply(200, mockApiResponse);

        const request: BulkTokenScanRequest = {
          chainId: '0X1', // Mixed case
          tokens: ['0x1234567890123456789012345678901234567890'],
        };

        const result = await controller.bulkScanTokens(request);

        expect(scope.isDone()).toBe(true);
        expect(result).toStrictEqual({
          '0x1234567890123456789012345678901234567890': {
            result_type: TokenScanResultType.Benign,
            chain: '0x1', // Should be normalized to lowercase
            address: '0x1234567890123456789012345678901234567890',
          },
        });
      });
    });

    describe('successful API responses', () => {
      it('scans tokens on Arc', async () => {
        const token = '0x1234567890123456789012345678901234567890';
        const mockApiResponse: TokenScanApiResponse = {
          results: {
            [token]: {
              result_type: TokenScanResultType.Benign,
            },
          },
        };

        const scope = nock(SECURITY_ALERTS_BASE_URL)
          .post(TOKEN_BULK_SCANNING_ENDPOINT, {
            chain: 'arc',
            tokens: [token],
          })
          .reply(200, mockApiResponse);

        const result = await controller.bulkScanTokens({
          chainId: '0x13b2',
          tokens: [token],
        });

        expect(scope.isDone()).toBe(true);
        expect(result).toStrictEqual({
          [token]: {
            result_type: TokenScanResultType.Benign,
            chain: '0x13b2',
            address: token,
          },
        });
      });

      it('should return scan results for valid tokens', async () => {
        const tokens = [
          '0x1234567890123456789012345678901234567890',
          '0xABCDEF1234567890123456789012345678901234',
        ];
        const mockApiResponse: TokenScanApiResponse = {
          results: {
            '0x1234567890123456789012345678901234567890': {
              result_type: TokenScanResultType.Benign,
            },
            '0xabcdef1234567890123456789012345678901234': {
              result_type: TokenScanResultType.Malicious,
              chain: 'ethereum',
              address: '0xabcdef1234567890123456789012345678901234',
            },
          },
        };

        const scope = nock(SECURITY_ALERTS_BASE_URL)
          .post(TOKEN_BULK_SCANNING_ENDPOINT, {
            chain: 'ethereum',
            tokens: [
              '0x1234567890123456789012345678901234567890',
              '0xabcdef1234567890123456789012345678901234',
            ],
          })
          .reply(200, mockApiResponse);

        const request: BulkTokenScanRequest = {
          chainId: '0x1',
          tokens,
        };

        const result = await controller.bulkScanTokens(request);

        expect(scope.isDone()).toBe(true);
        expect(result).toStrictEqual({
          '0x1234567890123456789012345678901234567890': {
            result_type: TokenScanResultType.Benign,
            chain: '0x1',
            address: '0x1234567890123456789012345678901234567890',
          },
          '0xabcdef1234567890123456789012345678901234': {
            result_type: TokenScanResultType.Malicious,
            chain: 'ethereum',
            address: '0xabcdef1234567890123456789012345678901234',
          },
        });
      });

      it('should handle partial API responses (some tokens missing)', async () => {
        const tokens = [
          '0x1234567890123456789012345678901234567890',
          '0xABCDEF1234567890123456789012345678901234',
        ];
        const mockApiResponse: TokenScanApiResponse = {
          results: {
            '0x1234567890123456789012345678901234567890': {
              result_type: TokenScanResultType.Benign,
            },
            // Missing second token in response
          },
        };

        const scope = nock(SECURITY_ALERTS_BASE_URL)
          .post(TOKEN_BULK_SCANNING_ENDPOINT)
          .reply(200, mockApiResponse);

        const request: BulkTokenScanRequest = {
          chainId: '0x1',
          tokens,
        };

        const result = await controller.bulkScanTokens(request);

        expect(scope.isDone()).toBe(true);
        expect(result).toStrictEqual({
          '0x1234567890123456789012345678901234567890': {
            result_type: TokenScanResultType.Benign,
            chain: '0x1',
            address: '0x1234567890123456789012345678901234567890',
          },
          // Second token should be omitted
        });
      });

      it('should handle API response with no results field', async () => {
        const tokens = ['0x1234567890123456789012345678901234567890'];
        const mockApiResponse = {}; // No results field

        const scope = nock(SECURITY_ALERTS_BASE_URL)
          .post(TOKEN_BULK_SCANNING_ENDPOINT)
          .reply(200, mockApiResponse);

        const request: BulkTokenScanRequest = {
          chainId: '0x1',
          tokens,
        };

        const result = await controller.bulkScanTokens(request);

        expect(scope.isDone()).toBe(true);
        expect(result).toStrictEqual({});
      });

      it('should handle API response with results containing tokens without result_type', async () => {
        const tokens = ['0x1234567890123456789012345678901234567890'];
        const mockApiResponse: TokenScanApiResponse = {
          results: {
            '0x1234567890123456789012345678901234567890': {
              // @ts-expect-error Testing invalid response
              result_type: undefined,
            },
          },
        };

        const scope = nock(SECURITY_ALERTS_BASE_URL)
          .post(TOKEN_BULK_SCANNING_ENDPOINT)
          .reply(200, mockApiResponse);

        const request: BulkTokenScanRequest = {
          chainId: '0x1',
          tokens,
        };

        const result = await controller.bulkScanTokens(request);

        expect(scope.isDone()).toBe(true);
        expect(result).toStrictEqual({});
      });
    });

    describe('API error responses', () => {
      it.each([
        [400, 'Bad Request'],
        [401, 'Unauthorized'],
        [403, 'Forbidden'],
        [404, 'Not Found'],
        [500, 'Internal Server Error'],
        [502, 'Bad Gateway'],
        [503, 'Service Unavailable'],
        [504, 'Gateway Timeout'],
      ])(
        'should handle %i HTTP error and return empty results',
        async (statusCode, statusText) => {
          const tokens = ['0x1234567890123456789012345678901234567890'];

          const scope = nock(SECURITY_ALERTS_BASE_URL)
            .post(TOKEN_BULK_SCANNING_ENDPOINT)
            .reply(statusCode, statusText);

          const request: BulkTokenScanRequest = {
            chainId: '0x1',
            tokens,
          };

          const result = await controller.bulkScanTokens(request);

          expect(scope.isDone()).toBe(true);
          expect(result).toStrictEqual({});
          expect(consoleWarnSpy).toHaveBeenCalledWith(
            `Token bulk screening API error: ${statusCode} ${statusText}`,
          );
        },
      );

      it('should handle network errors and return empty results', async () => {
        const tokens = ['0x1234567890123456789012345678901234567890'];

        const scope = nock(SECURITY_ALERTS_BASE_URL)
          .post(TOKEN_BULK_SCANNING_ENDPOINT)
          .replyWithError('Network error');

        const request: BulkTokenScanRequest = {
          chainId: '0x1',
          tokens,
        };

        const result = await controller.bulkScanTokens(request);

        expect(scope.isDone()).toBe(true);
        expect(result).toStrictEqual({});

        // Check that console.error was called (may be called multiple times due to timeout)
        expect(consoleErrorSpy).toHaveBeenCalled();
        expect(consoleErrorSpy.mock.calls.length).toBeGreaterThanOrEqual(1);
      });

      it('should handle API timeout and return empty results', async () => {
        const tokens = ['0x1234567890123456789012345678901234567890'];

        // Mock safelyExecuteWithTimeout to return null (simulating a timeout)
        mockSafelyExecuteWithTimeout.mockResolvedValueOnce(null);

        const request: BulkTokenScanRequest = {
          chainId: '0x1',
          tokens,
        };

        const result = await controller.bulkScanTokens(request);

        expect(result).toStrictEqual({});
        expect(consoleErrorSpy).toHaveBeenCalledWith(
          'Error scanning tokens: timeout of 8000ms exceeded',
        );
      });
    });

    describe('caching behavior', () => {
      it('should return cached results without making API calls', async () => {
        const tokens = ['0x1234567890123456789012345678901234567890'];
        const mockApiResponse: TokenScanApiResponse = {
          results: {
            '0x1234567890123456789012345678901234567890': {
              result_type: TokenScanResultType.Benign,
            },
          },
        };

        // First call should hit the API
        const scope1 = nock(SECURITY_ALERTS_BASE_URL)
          .post(TOKEN_BULK_SCANNING_ENDPOINT)
          .reply(200, mockApiResponse);

        const request: BulkTokenScanRequest = {
          chainId: '0x1',
          tokens,
        };

        // First call
        const result1 = await controller.bulkScanTokens(request);
        expect(scope1.isDone()).toBe(true);

        // Second call should use cache (no additional API call)
        const result2 = await controller.bulkScanTokens(request);

        expect(result1).toStrictEqual(result2);
        expect(result2).toStrictEqual({
          '0x1234567890123456789012345678901234567890': {
            result_type: TokenScanResultType.Benign,
            chain: '0x1',
            address: '0x1234567890123456789012345678901234567890',
          },
        });
      });

      it('should handle mixed cached and non-cached tokens', async () => {
        const cachedToken = '0x1234567890123456789012345678901234567890';
        const newToken = '0xABCDEF1234567890123456789012345678901234';

        // First, cache one token
        const scope1 = nock(SECURITY_ALERTS_BASE_URL)
          .post(TOKEN_BULK_SCANNING_ENDPOINT)
          .reply(200, {
            results: {
              [cachedToken]: {
                result_type: TokenScanResultType.Benign,
              },
            },
          });

        await controller.bulkScanTokens({
          chainId: '0x1',
          tokens: [cachedToken],
        });

        expect(scope1.isDone()).toBe(true);

        // Now request both cached and new token
        const scope2 = nock(SECURITY_ALERTS_BASE_URL)
          .post(TOKEN_BULK_SCANNING_ENDPOINT, {
            chain: 'ethereum',
            tokens: [newToken.toLowerCase()], // Should only request the new token
          })
          .reply(200, {
            results: {
              [newToken.toLowerCase()]: {
                result_type: TokenScanResultType.Malicious,
              },
            },
          });

        const result = await controller.bulkScanTokens({
          chainId: '0x1',
          tokens: [cachedToken, newToken],
        });

        expect(scope2.isDone()).toBe(true);
        expect(result).toStrictEqual({
          [cachedToken]: {
            result_type: TokenScanResultType.Benign,
            chain: '0x1',
            address: cachedToken,
          },
          [newToken.toLowerCase()]: {
            result_type: TokenScanResultType.Malicious,
            chain: '0x1',
            address: newToken.toLowerCase(),
          },
        });
      });

      it('should handle case insensitive token addresses for caching', async () => {
        const tokenMixedCase = '0x1234567890123456789012345678901234567890';
        const tokenLowerCase = tokenMixedCase.toLowerCase();
        const tokenUpperCase = tokenMixedCase.toUpperCase();

        // First call with mixed case
        const scope1 = nock(SECURITY_ALERTS_BASE_URL)
          .post(TOKEN_BULK_SCANNING_ENDPOINT)
          .reply(200, {
            results: {
              [tokenLowerCase]: {
                result_type: TokenScanResultType.Benign,
              },
            },
          });

        const result1 = await controller.bulkScanTokens({
          chainId: '0x1',
          tokens: [tokenMixedCase],
        });

        expect(scope1.isDone()).toBe(true);

        // Second call with uppercase should use cache
        const result2 = await controller.bulkScanTokens({
          chainId: '0x1',
          tokens: [tokenUpperCase],
        });

        expect(result1).toStrictEqual(result2);
        expect(result2[tokenLowerCase]).toBeDefined();
      });
    });

    describe('different chains', () => {
      it('should work with Polygon chain', async () => {
        const tokens = ['0x1234567890123456789012345678901234567890'];
        const mockApiResponse: TokenScanApiResponse = {
          results: {
            '0x1234567890123456789012345678901234567890': {
              result_type: TokenScanResultType.Warning,
            },
          },
        };

        const scope = nock(SECURITY_ALERTS_BASE_URL)
          .post(TOKEN_BULK_SCANNING_ENDPOINT, {
            chain: 'polygon',
            tokens,
          })
          .reply(200, mockApiResponse);

        const request: BulkTokenScanRequest = {
          chainId: '0x89', // Polygon
          tokens,
        };

        const result = await controller.bulkScanTokens(request);

        expect(scope.isDone()).toBe(true);
        expect(result).toStrictEqual({
          '0x1234567890123456789012345678901234567890': {
            result_type: TokenScanResultType.Warning,
            chain: '0x89',
            address: '0x1234567890123456789012345678901234567890',
          },
        });
      });

      it('should work with BSC chain', async () => {
        const tokens = ['0x1234567890123456789012345678901234567890'];
        const mockApiResponse: TokenScanApiResponse = {
          results: {
            '0x1234567890123456789012345678901234567890': {
              result_type: TokenScanResultType.Spam,
            },
          },
        };

        const scope = nock(SECURITY_ALERTS_BASE_URL)
          .post(TOKEN_BULK_SCANNING_ENDPOINT, {
            chain: 'bsc',
            tokens,
          })
          .reply(200, mockApiResponse);

        const request: BulkTokenScanRequest = {
          chainId: '0x38', // BSC
          tokens,
        };

        const result = await controller.bulkScanTokens(request);

        expect(scope.isDone()).toBe(true);
        expect(result).toStrictEqual({
          '0x1234567890123456789012345678901234567890': {
            result_type: TokenScanResultType.Spam,
            chain: '0x38',
            address: '0x1234567890123456789012345678901234567890',
          },
        });
      });
    });

    describe('non-EVM chains', () => {
      it('should work with Solana chain name', async () => {
        const tokens = [
          'Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr',
          'SpamTokenAddress',
        ];
        const mockApiResponse: TokenScanApiResponse = {
          results: {
            Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr: {
              result_type: TokenScanResultType.Benign,
            },
            SpamTokenAddress: {
              result_type: TokenScanResultType.Spam,
            },
          },
        };

        const scope = nock(SECURITY_ALERTS_BASE_URL)
          .post(TOKEN_BULK_SCANNING_ENDPOINT, {
            chain: 'solana',
            tokens,
          })
          .reply(200, mockApiResponse);

        const request: BulkTokenScanRequest = {
          chainId: 'solana',
          tokens,
        };

        const result = await controller.bulkScanTokens(request);

        expect(scope.isDone()).toBe(true);
        expect(result).toStrictEqual({
          Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr: {
            result_type: TokenScanResultType.Benign,
            chain: 'solana',
            address: 'Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr',
          },
          SpamTokenAddress: {
            result_type: TokenScanResultType.Spam,
            chain: 'solana',
            address: 'SpamTokenAddress',
          },
        });
      });

      it('should preserve address casing for Solana tokens', async () => {
        const originalCaseToken =
          'Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr';
        const mockApiResponse: TokenScanApiResponse = {
          results: {
            [originalCaseToken]: {
              result_type: TokenScanResultType.Benign,
            },
          },
        };

        const scope = nock(SECURITY_ALERTS_BASE_URL)
          .post(TOKEN_BULK_SCANNING_ENDPOINT, {
            chain: 'solana',
            tokens: [originalCaseToken],
          })
          .reply(200, mockApiResponse);

        const result = await controller.bulkScanTokens({
          chainId: 'solana',
          tokens: [originalCaseToken],
        });

        expect(scope.isDone()).toBe(true);
        // Result key should preserve original casing
        expect(result[originalCaseToken]).toBeDefined();
        expect(result[originalCaseToken.toLowerCase()]).toBeUndefined();
      });

      it('should cache Solana token results', async () => {
        const token = 'Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr';
        const mockApiResponse: TokenScanApiResponse = {
          results: {
            [token]: {
              result_type: TokenScanResultType.Benign,
            },
          },
        };

        // First call should hit the API
        const scope1 = nock(SECURITY_ALERTS_BASE_URL)
          .post(TOKEN_BULK_SCANNING_ENDPOINT)
          .reply(200, mockApiResponse);

        const result1 = await controller.bulkScanTokens({
          chainId: 'solana',
          tokens: [token],
        });
        expect(scope1.isDone()).toBe(true);

        // Second call should use cache (no additional API call)
        const result2 = await controller.bulkScanTokens({
          chainId: 'solana',
          tokens: [token],
        });

        expect(result1).toStrictEqual(result2);
        expect(result2[token]).toBeDefined();
      });

      it('should match hex-keyed Tron results back to base58 input and cache under tron:<base58>', async () => {
        const qsdtBase58 = 'TTWTMq3jRedLJ8paJLCKvFTgkteSNdSiEy';
        const qsdtHex = '0xc06304c878cedf476af0b52fd921defc7aa3d7cd';
        const usdtBase58 = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';
        const usdtHex = '0xa614f803b6fd780986a42c78ec9c7f77e6ded13c';

        const mockApiResponse: TokenScanApiResponse = {
          results: {
            [qsdtHex]: {
              result_type: TokenScanResultType.Malicious,
            },
            [usdtHex]: {
              result_type: TokenScanResultType.Benign,
              chain: 'tron',
              address: usdtHex,
            },
          },
        };

        const scope = nock(SECURITY_ALERTS_BASE_URL)
          .post(TOKEN_BULK_SCANNING_ENDPOINT, {
            chain: 'tron',
            tokens: [qsdtBase58, usdtBase58],
          })
          .reply(201, mockApiResponse);

        const result1 = await controller.bulkScanTokens({
          chainId: 'tron',
          tokens: [qsdtBase58, usdtBase58],
        });

        expect(scope.isDone()).toBe(true);
        expect(result1[qsdtBase58]).toStrictEqual({
          result_type: TokenScanResultType.Malicious,
          chain: 'tron',
          address: qsdtBase58,
        });
        expect(result1[usdtBase58]).toStrictEqual({
          result_type: TokenScanResultType.Benign,
          chain: 'tron',
          address: usdtBase58,
        });
        expect(
          controller.state.tokenScanCache[`tron:${qsdtBase58}`]?.data,
        ).toStrictEqual({
          result_type: TokenScanResultType.Malicious,
        });
        expect(
          controller.state.tokenScanCache[`tron:${usdtBase58}`]?.data,
        ).toStrictEqual({
          result_type: TokenScanResultType.Benign,
        });

        // Second call should hit cache without another network request
        const result2 = await controller.bulkScanTokens({
          chainId: 'tron',
          tokens: [qsdtBase58, usdtBase58],
        });
        expect(result2).toStrictEqual(result1);
      });

      it('should scan and cache Stellar classic assets preserving CODE-ISSUER casing', async () => {
        const stellarUsdc =
          'USDC-GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN';
        const mockApiResponse: TokenScanApiResponse = {
          results: {
            [stellarUsdc]: {
              result_type: TokenScanResultType.Benign,
            },
          },
        };

        const scope = nock(SECURITY_ALERTS_BASE_URL)
          .post(TOKEN_BULK_SCANNING_ENDPOINT, {
            chain: 'stellar',
            tokens: [stellarUsdc],
          })
          .reply(201, mockApiResponse);

        const result1 = await controller.bulkScanTokens({
          chainId: 'stellar',
          tokens: [stellarUsdc],
        });

        expect(scope.isDone()).toBe(true);
        expect(result1[stellarUsdc]).toStrictEqual({
          result_type: TokenScanResultType.Benign,
          chain: 'stellar',
          address: stellarUsdc,
        });
        expect(
          controller.state.tokenScanCache[`stellar:${stellarUsdc}`]?.data,
        ).toStrictEqual({
          result_type: TokenScanResultType.Benign,
        });

        // Second call should hit cache without another network request
        const result2 = await controller.bulkScanTokens({
          chainId: 'stellar',
          tokens: [stellarUsdc],
        });
        expect(result2).toStrictEqual(result1);
      });
    });

    describe('maximum tokens boundary', () => {
      it('should successfully process exactly 100 tokens', async () => {
        const tokens = Array.from(
          { length: 100 },
          (_, i) => `0x${i.toString().padStart(40, '0')}`,
        );

        const mockResults: Record<
          string,
          { result_type: TokenScanResultType }
        > = {};
        tokens.forEach((token) => {
          mockResults[token] = { result_type: TokenScanResultType.Benign };
        });

        const mockApiResponse: TokenScanApiResponse = {
          results: mockResults,
        };

        const scope = nock(SECURITY_ALERTS_BASE_URL)
          .post(TOKEN_BULK_SCANNING_ENDPOINT, {
            chain: 'ethereum',
            tokens,
          })
          .reply(200, mockApiResponse);

        const request: BulkTokenScanRequest = {
          chainId: '0x1',
          tokens,
        };

        const result = await controller.bulkScanTokens(request);

        expect(scope.isDone()).toBe(true);
        expect(Object.keys(result)).toHaveLength(100);
        expect(consoleWarnSpy).not.toHaveBeenCalled();
      });
    });
  });
});
