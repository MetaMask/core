import type { AnalyticsControllerTrackEventAction } from '@metamask/analytics-controller';
import { Messenger, MOCK_ANY_NAMESPACE } from '@metamask/messenger';
import { describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';

import {
  classifyDappTransactionError,
  isDappTransactionErrorEnvelope,
  isDappTransactionMethod,
  trackDappTransactionFailed,
} from './dapp-transaction-failed-metrics.js';

const SCOPE = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
const ORIGIN = 'https://dapp.example';

function createMockedMessenger(): {
  messenger: Messenger<string, AnalyticsControllerTrackEventAction>;
  trackEvent: Mock;
} {
  const trackEvent = vi.fn();
  const messenger = new Messenger<string, AnalyticsControllerTrackEventAction>({
    namespace: MOCK_ANY_NAMESPACE,
  });
  messenger.registerActionHandler('AnalyticsController:trackEvent', trackEvent);
  return { messenger, trackEvent };
}

describe('classifyDappTransactionError', () => {
  it('classifies a 4001 rejection as confirmation with user_rejected', () => {
    expect(
      classifyDappTransactionError({ code: 4001, message: 'Rejected' }),
    ).toStrictEqual({
      failurePhase: 'confirmation',
      errorCode: 'user_rejected',
    });
  });

  it('classifies a 4001 rejection as confirmation even when tagged with a different phase', () => {
    expect(
      classifyDappTransactionError({
        code: 4001,
        data: { failure_phase: 'broadcast', error_code: 'sequence_conflict' },
      }),
    ).toStrictEqual({
      failurePhase: 'confirmation',
      errorCode: 'user_rejected',
    });
  });

  it('uses a tagged failure phase and the stringified code', () => {
    expect(
      classifyDappTransactionError({
        code: -32000,
        data: { failure_phase: 'broadcast' },
      }),
    ).toStrictEqual({
      failurePhase: 'broadcast',
      errorCode: '-32000',
    });
  });

  it('uses the tagged error code when it is a string', () => {
    expect(
      classifyDappTransactionError({
        code: -32000,
        data: { failure_phase: 'snap_rpc', error_code: 'insufficient_funds' },
      }),
    ).toStrictEqual({
      failurePhase: 'snap_rpc',
      errorCode: 'insufficient_funds',
    });
  });

  it('falls back to snap_rpc for an untagged error', () => {
    expect(
      classifyDappTransactionError({ code: -32000, message: 'boom' }),
    ).toStrictEqual({
      failurePhase: 'snap_rpc',
      errorCode: '-32000',
    });
  });

  it('falls back to snap_rpc for an invalid tagged phase', () => {
    expect(
      classifyDappTransactionError({
        code: -32000,
        data: { failure_phase: 'not_a_phase' },
      }),
    ).toStrictEqual({
      failurePhase: 'snap_rpc',
      errorCode: '-32000',
    });
  });

  it('classifies untagged method not found errors as validation', () => {
    expect(classifyDappTransactionError({ code: -32601 })).toStrictEqual({
      failurePhase: 'validation',
      errorCode: '-32601',
    });
  });

  it('classifies untagged invalid params errors as validation', () => {
    expect(
      classifyDappTransactionError({
        code: -32602,
        message: 'No available account found for request.',
      }),
    ).toStrictEqual({
      failurePhase: 'validation',
      errorCode: '-32602',
    });
  });

  it('uses unknown when the error has no code', () => {
    expect(classifyDappTransactionError(new Error('boom'))).toStrictEqual({
      failurePhase: 'snap_rpc',
      errorCode: 'unknown',
    });
  });

  it('falls back to snap_rpc and unknown for a missing error', () => {
    expect(classifyDappTransactionError(undefined)).toStrictEqual({
      failurePhase: 'snap_rpc',
      errorCode: 'unknown',
    });
  });

  it('uses unknown when the code is an object', () => {
    expect(
      classifyDappTransactionError({ code: { reason: 'boom' } }),
    ).toStrictEqual({
      failurePhase: 'snap_rpc',
      errorCode: 'unknown',
    });
  });

  it('uses a string code as the error code', () => {
    expect(classifyDappTransactionError({ code: 'snap_error' })).toStrictEqual({
      failurePhase: 'snap_rpc',
      errorCode: 'snap_error',
    });
  });

  it('uses unknown when the code is an empty string', () => {
    expect(classifyDappTransactionError({ code: '' })).toStrictEqual({
      failurePhase: 'snap_rpc',
      errorCode: 'unknown',
    });
  });

  it('classifies an SEP-43 error envelope like a thrown error', () => {
    expect(
      classifyDappTransactionError({
        code: -32000,
        data: { failure_phase: 'broadcast', error_code: 'sequence_conflict' },
      }),
    ).toStrictEqual({
      failurePhase: 'broadcast',
      errorCode: 'sequence_conflict',
    });
  });
});

describe('isDappTransactionMethod', () => {
  it('returns true for the transaction methods', () => {
    expect(isDappTransactionMethod('signTransaction')).toBe(true);
    expect(isDappTransactionMethod('signAndSendTransaction')).toBe(true);
    expect(isDappTransactionMethod('signPsbt')).toBe(true);
    expect(isDappTransactionMethod('sendTransfer')).toBe(true);
    expect(isDappTransactionMethod('broadcastPsbt')).toBe(true);
  });

  it('returns false for other methods', () => {
    expect(isDappTransactionMethod('getAccount')).toBe(false);
    expect(isDappTransactionMethod('eth_call')).toBe(false);
  });
});

describe('isDappTransactionErrorEnvelope', () => {
  it('returns true for a result with an error object', () => {
    expect(isDappTransactionErrorEnvelope({ error: { code: -32000 } })).toBe(
      true,
    );
  });

  it('returns false for results without an error object', () => {
    expect(isDappTransactionErrorEnvelope(null)).toBe(false);
    expect(isDappTransactionErrorEnvelope('error')).toBe(false);
    expect(isDappTransactionErrorEnvelope(42)).toBe(false);
    expect(isDappTransactionErrorEnvelope([{ error: { code: -32000 } }])).toBe(
      false,
    );
    expect(isDappTransactionErrorEnvelope({ error: null })).toBe(false);
    expect(isDappTransactionErrorEnvelope({ error: 'oops' })).toBe(false);
    expect(isDappTransactionErrorEnvelope({ signature: '0x1' })).toBe(false);
  });
});

describe('trackDappTransactionFailed', () => {
  it('tracks the event with the classified failure axes', () => {
    const { messenger, trackEvent } = createMockedMessenger();

    trackDappTransactionFailed(messenger, {
      origin: ORIGIN,
      scope: SCOPE,
      method: 'signAndSendTransaction',
      error: { code: 4001, message: 'User rejected the request.' },
    });

    expect(trackEvent).toHaveBeenCalledExactlyOnceWith({
      name: 'Dapp Transaction Failed',
      properties: {
        anonymous: true,
        failure_phase: 'confirmation',
        error_code: 'user_rejected',
        origin: ORIGIN,
        chain_id_caip: SCOPE,
        method: 'signAndSendTransaction',
      },
      sensitiveProperties: {},
      saveDataRecording: false,
      hasProperties: true,
    });
  });

  it('does not throw when tracking the event fails', () => {
    const { messenger, trackEvent } = createMockedMessenger();
    const trackError = new Error('tracking failed');
    trackEvent.mockImplementation(() => {
      throw trackError;
    });
    const consoleErrorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);

    expect(() =>
      trackDappTransactionFailed(messenger, {
        origin: ORIGIN,
        scope: SCOPE,
        method: 'signTransaction',
        error: { code: -32000 },
      }),
    ).not.toThrow();
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      'Failed to track Dapp Transaction Failed event',
      trackError,
    );
    consoleErrorSpy.mockRestore();
  });

  it('maps the origin through getMetricsOrigin when the hook is provided', () => {
    const { messenger, trackEvent } = createMockedMessenger();

    trackDappTransactionFailed(messenger, {
      origin: ORIGIN,
      scope: SCOPE,
      method: 'signAndSendTransaction',
      error: { code: 4001, message: 'User rejected the request.' },
      getMetricsOrigin: (origin) => `mapped:${origin}`,
    });

    expect(trackEvent).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        properties: expect.objectContaining({
          origin: `mapped:${ORIGIN}`,
        }),
      }),
    );
  });

  it('does not throw and reports nothing when the getMetricsOrigin hook throws', () => {
    const { messenger, trackEvent } = createMockedMessenger();
    const hookError = new Error('getMetricsOrigin failed');
    const consoleErrorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);

    expect(() =>
      trackDappTransactionFailed(messenger, {
        origin: ORIGIN,
        scope: SCOPE,
        method: 'signTransaction',
        error: { code: -32000 },
        getMetricsOrigin: () => {
          throw hookError;
        },
      }),
    ).not.toThrow();
    expect(trackEvent).not.toHaveBeenCalled();
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      'Failed to track Dapp Transaction Failed event',
      hookError,
    );
    consoleErrorSpy.mockRestore();
  });
});
