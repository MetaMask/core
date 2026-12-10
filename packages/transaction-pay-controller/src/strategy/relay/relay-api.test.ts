import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import { TransactionPayClientId } from '../../constants.js';
import type { FeatureFlags } from '../../utils/feature-flags.js';
import { getFeatureFlags } from '../../utils/feature-flags.js';
import { TradeType } from '../../utils/trade-type.js';
import { QuoteError } from '../../utils/validation.js';
import { RELAY_STATUS_URL } from './constants.js';
import {
  fetchRelayQuote,
  getRelayStatus,
  submitRelayExecute,
} from './relay-api.js';
import type { RelayExecuteRequest, RelayQuoteRequest } from './types.js';

vi.mock(import('../../utils/feature-flags.js'));

const getFeatureFlagsMock = vi.mocked(getFeatureFlags);

let fetchMock: MockInstance;

const mockOkResponse = (body: unknown): MockInstance =>
  fetchMock.mockResolvedValueOnce({
    ok: true,
    json: async () => body,
  });

const mockErrorResponse = (status: number, body: unknown): MockInstance =>
  fetchMock.mockResolvedValueOnce({
    ok: false,
    status,
    json: async () => body,
  });

const QUOTE_URL_MOCK = 'https://proxy.test/relay/quote';
const EXECUTE_URL_MOCK = 'https://proxy.test/relay/execute';

let callMock: MockInstance;
let MESSENGER_MOCK: Parameters<typeof fetchRelayQuote>[0];

describe('relay-api', () => {
  beforeEach(() => {
    fetchMock = vi.spyOn(global, 'fetch');

    callMock = vi.fn().mockReturnValue(undefined);

    MESSENGER_MOCK = {
      call: callMock,
    } as unknown as Parameters<typeof fetchRelayQuote>[0];

    getFeatureFlagsMock.mockReturnValue({
      relayQuoteUrl: QUOTE_URL_MOCK,
      relayExecuteUrl: EXECUTE_URL_MOCK,
    } as FeatureFlags);
  });

  afterEach(() => {
    fetchMock.mockRestore();
  });

  describe('fetchRelayQuote', () => {
    const QUOTE_REQUEST_MOCK: RelayQuoteRequest = {
      amount: '1000000',
      destinationChainId: 1,
      destinationCurrency: '0xaaa',
      originChainId: 137,
      originCurrency: '0xbbb',
      recipient: '0xccc',
      tradeType: 'EXPECTED_OUTPUT',
      user: '0xccc',
    };

    const QUOTE_RESPONSE_MOCK = {
      details: { currencyIn: {}, currencyOut: {} },
      steps: [],
    };

    it('posts to the quote URL from feature flags', async () => {
      mockOkResponse(QUOTE_RESPONSE_MOCK);

      await fetchRelayQuote(MESSENGER_MOCK, QUOTE_REQUEST_MOCK);

      expect(fetchMock).toHaveBeenCalledWith(QUOTE_URL_MOCK, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(QUOTE_REQUEST_MOCK),
      });
    });

    it('includes the client ID header when the controller provides one', async () => {
      callMock.mockReturnValue(TransactionPayClientId.Extension);
      mockOkResponse(QUOTE_RESPONSE_MOCK);

      await fetchRelayQuote(MESSENGER_MOCK, QUOTE_REQUEST_MOCK);

      expect(callMock).toHaveBeenCalledWith(
        'TransactionPayController:getClientId',
      );

      expect(fetchMock).toHaveBeenCalledWith(
        QUOTE_URL_MOCK,
        expect.objectContaining({
          headers: {
            'Content-Type': 'application/json',
            'X-Client-Id': 'extension',
          },
        }),
      );
    });

    it('attaches the request body to the returned quote', async () => {
      mockOkResponse({ ...QUOTE_RESPONSE_MOCK });

      const quote = await fetchRelayQuote(MESSENGER_MOCK, QUOTE_REQUEST_MOCK);

      expect(quote.request).toStrictEqual(QUOTE_REQUEST_MOCK);
    });

    it('returns the parsed quote', async () => {
      mockOkResponse(QUOTE_RESPONSE_MOCK);

      const quote = await fetchRelayQuote(MESSENGER_MOCK, QUOTE_REQUEST_MOCK);

      expect(quote.details).toStrictEqual(QUOTE_RESPONSE_MOCK.details);
    });

    it('forwards the abort signal to the underlying fetch', async () => {
      mockOkResponse(QUOTE_RESPONSE_MOCK);

      const controller = new AbortController();
      await fetchRelayQuote(
        MESSENGER_MOCK,
        QUOTE_REQUEST_MOCK,
        controller.signal,
      );

      expect(fetchMock).toHaveBeenCalledWith(
        QUOTE_URL_MOCK,
        expect.objectContaining({ signal: controller.signal }),
      );
    });

    it('throws an error containing status code and the response body message field on non-OK', async () => {
      mockErrorResponse(422, { message: 'Insufficient liquidity' });

      await expect(
        fetchRelayQuote(MESSENGER_MOCK, QUOTE_REQUEST_MOCK),
      ).rejects.toThrow('422 - Insufficient liquidity');
    });

    it('falls back to the response body error field when message is absent', async () => {
      mockErrorResponse(429, { error: 'rate limit exceeded' });

      await expect(
        fetchRelayQuote(MESSENGER_MOCK, QUOTE_REQUEST_MOCK),
      ).rejects.toThrow('429 - rate limit exceeded');
    });

    it('falls back to the status code only when the body has neither message nor error', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: false,
        status: 500,
        json: async () => {
          throw new Error('not json');
        },
      });

      await expect(
        fetchRelayQuote(MESSENGER_MOCK, QUOTE_REQUEST_MOCK),
      ).rejects.toThrow('500');
    });

    it('throws an amount too high quote error when the body has the amount too high error code', async () => {
      mockErrorResponse(400, {
        errorCode: 'AMOUNT_TOO_HIGH',
        maxAmountUsd: 500000,
        message: 'relay amount 600000 USD exceeds the maximum of 500000 USD',
        statusCode: 400,
      });

      await expect(
        fetchRelayQuote(MESSENGER_MOCK, QUOTE_REQUEST_MOCK),
      ).rejects.toStrictEqual(
        new QuoteError({
          maxAmountUsd: 500000,
          message: 'relay amount 600000 USD exceeds the maximum of 500000 USD',
          reason: 'amount-too-high',
        }),
      );
    });

    it.each([
      ['missing', undefined],
      ['not a number', '500000'],
      ['not finite', Infinity],
    ])(
      'omits max amount from the amount too high quote error when %s',
      async (_title, maxAmountUsd) => {
        mockErrorResponse(400, {
          errorCode: 'AMOUNT_TOO_HIGH',
          maxAmountUsd,
          message: 'too large',
        });

        await expect(
          fetchRelayQuote(MESSENGER_MOCK, QUOTE_REQUEST_MOCK),
        ).rejects.toHaveProperty('info', {
          message: 'too large',
          reason: 'amount-too-high',
        });
      },
    );

    it('uses a default message in the amount too high quote error when the body has none', async () => {
      mockErrorResponse(400, { errorCode: 'AMOUNT_TOO_HIGH' });

      await expect(
        fetchRelayQuote(MESSENGER_MOCK, QUOTE_REQUEST_MOCK),
      ).rejects.toHaveProperty('info', {
        message: 'Amount too high',
        reason: 'amount-too-high',
      });
    });

    it('throws a generic error when the body has another error code', async () => {
      mockErrorResponse(400, {
        errorCode: 'NO_QUOTES',
        maxAmountUsd: 500000,
        message: 'no routes',
      });

      await expect(
        fetchRelayQuote(MESSENGER_MOCK, QUOTE_REQUEST_MOCK),
      ).rejects.toStrictEqual(new Error('400 - no routes'));
    });
  });

  describe('submitRelayExecute', () => {
    const EXECUTE_REQUEST_MOCK: RelayExecuteRequest = {
      executionKind: 'rawCalls',
      data: {
        chainId: 1,
        to: '0xaaa',
        data: '0xbbb',
        value: '0',
      },
      executionOptions: { subsidizeFees: false },
      requestId: '0xreq',
      metamask: {
        isSubsidized: false,
        quoteRequest: {
          amount: '1000000',
          destinationChainId: 1,
          destinationCurrency: '0xaaa',
          originChainId: 137,
          originCurrency: '0xbbb',
          recipient: '0xccc',
          tradeType: TradeType.ExactOutput,
          user: '0xccc',
        },
        signature: '0xsignature',
      },
    };

    const EXECUTE_RESPONSE_MOCK = {
      message: 'Transaction submitted',
      requestId: '0xreq',
    };

    it('posts to the execute URL from feature flags', async () => {
      mockOkResponse(EXECUTE_RESPONSE_MOCK);

      await submitRelayExecute(MESSENGER_MOCK, EXECUTE_REQUEST_MOCK);

      expect(fetchMock).toHaveBeenCalledWith(EXECUTE_URL_MOCK, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(EXECUTE_REQUEST_MOCK),
      });
    });

    it('returns the parsed response', async () => {
      mockOkResponse(EXECUTE_RESPONSE_MOCK);

      const result = await submitRelayExecute(
        MESSENGER_MOCK,
        EXECUTE_REQUEST_MOCK,
      );

      expect(result).toStrictEqual(EXECUTE_RESPONSE_MOCK);
    });

    it('includes the client ID header when the controller provides one', async () => {
      callMock.mockReturnValue(TransactionPayClientId.Extension);
      mockOkResponse(EXECUTE_RESPONSE_MOCK);

      await submitRelayExecute(MESSENGER_MOCK, EXECUTE_REQUEST_MOCK);

      expect(fetchMock).toHaveBeenCalledWith(
        EXECUTE_URL_MOCK,
        expect.objectContaining({
          headers: {
            'Content-Type': 'application/json',
            'X-Client-Id': 'extension',
          },
        }),
      );
    });

    it('omits the client ID header when none is configured', async () => {
      mockOkResponse(EXECUTE_RESPONSE_MOCK);

      await submitRelayExecute(MESSENGER_MOCK, EXECUTE_REQUEST_MOCK);

      expect(fetchMock).toHaveBeenCalledWith(EXECUTE_URL_MOCK, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(EXECUTE_REQUEST_MOCK),
      });
    });

    it('still sends the request when the client ID lookup throws', async () => {
      callMock.mockImplementation(() => {
        throw new Error('no handler registered');
      });
      mockOkResponse(EXECUTE_RESPONSE_MOCK);

      await submitRelayExecute(MESSENGER_MOCK, EXECUTE_REQUEST_MOCK);

      expect(fetchMock).toHaveBeenCalledWith(EXECUTE_URL_MOCK, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(EXECUTE_REQUEST_MOCK),
      });
    });

    it('throws a generic error when the body has the amount too high error code', async () => {
      mockErrorResponse(400, {
        errorCode: 'AMOUNT_TOO_HIGH',
        maxAmountUsd: 500000,
        message: 'too large',
      });

      await expect(
        submitRelayExecute(MESSENGER_MOCK, EXECUTE_REQUEST_MOCK),
      ).rejects.toStrictEqual(new Error('400 - too large'));
    });
  });

  describe('getRelayStatus', () => {
    const REQUEST_ID_MOCK = '0xabc123';

    const STATUS_RESPONSE_MOCK = {
      status: 'success',
      txHashes: [{ txHash: '0xhash', chainId: 1 }],
    };

    it('fetches the status URL with the request ID', async () => {
      mockOkResponse(STATUS_RESPONSE_MOCK);

      await getRelayStatus(MESSENGER_MOCK, REQUEST_ID_MOCK);

      expect(fetchMock).toHaveBeenCalledWith(
        `${RELAY_STATUS_URL}?requestId=${REQUEST_ID_MOCK}`,
        { method: 'GET' },
      );
    });

    it('returns the parsed status', async () => {
      mockOkResponse(STATUS_RESPONSE_MOCK);

      const result = await getRelayStatus(MESSENGER_MOCK, REQUEST_ID_MOCK);

      expect(result).toStrictEqual(STATUS_RESPONSE_MOCK);
    });

    it('includes the client ID header when the controller provides one', async () => {
      callMock.mockReturnValue(TransactionPayClientId.Mobile);
      mockOkResponse(STATUS_RESPONSE_MOCK);

      await getRelayStatus(MESSENGER_MOCK, REQUEST_ID_MOCK);

      expect(fetchMock).toHaveBeenCalledWith(
        `${RELAY_STATUS_URL}?requestId=${REQUEST_ID_MOCK}`,
        expect.objectContaining({
          headers: { 'X-Client-Id': 'mobile' },
        }),
      );
    });
  });
});
