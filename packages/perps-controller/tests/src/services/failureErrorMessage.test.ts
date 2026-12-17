import { describe, expect, it } from 'vitest';

import {
  resolveBatchFailureErrorMessage,
  resolveFailureErrorMessage,
} from '../../../src/services/failureErrorMessage.js';

describe('resolveFailureErrorMessage', () => {
  it.each([
    ['an Error with a message', new Error('Order rejected'), 'Order rejected'],
    ['a non-empty string', 'Rate limited', 'Rate limited'],
    [
      'an empty-message Error',
      new Error(''),
      'cancel_order:empty_error_message',
    ],
    [
      'a whitespace-message Error',
      new Error('  '),
      'cancel_order:empty_error_message',
    ],
    ['undefined', undefined, 'cancel_order:nullish_thrown'],
    ['null', null, 'cancel_order:nullish_thrown'],
    ['an empty string', '', 'cancel_order:non_error_thrown'],
    ['an object', { code: 42 }, 'cancel_order:non_error_thrown'],
    ['a number', 42, 'cancel_order:non_error_thrown'],
  ])('classifies a thrown %s', (_label, thrown, expected) => {
    expect(resolveFailureErrorMessage('cancel_order', { thrown })).toBe(
      expected,
    );
  });

  it.each([
    [
      'an error message',
      { error: 'Insufficient margin' },
      'Insufficient margin',
    ],
    ['no error', {}, 'place_order:empty_result_error'],
    ['an empty error', { error: '' }, 'place_order:empty_result_error'],
    ['a null error', { error: null }, 'place_order:empty_result_error'],
    ['no result', null, 'place_order:no_result'],
    ['an undefined result', undefined, 'place_order:no_result'],
  ])('classifies a returned result with %s', (_label, result, expected) => {
    expect(resolveFailureErrorMessage('place_order', { result })).toBe(
      expected,
    );
  });
});

describe('resolveBatchFailureErrorMessage', () => {
  it('prefers the first failed item error', () => {
    expect(
      resolveBatchFailureErrorMessage('cancel_orders_batch', 'no_orders', {
        result: {
          error: 'BATCH_INCOMPLETE',
          results: [
            { success: true },
            { success: false, error: '' },
            { success: false, error: 'Order not found' },
          ],
        },
      }),
    ).toBe('Order not found');
  });

  it('falls back to the batch error', () => {
    expect(
      resolveBatchFailureErrorMessage('close_positions_batch', 'no_positions', {
        result: { error: 'BATCH_INCOMPLETE', results: [] },
      }),
    ).toBe('BATCH_INCOMPLETE');
  });

  it.each([
    ['no orders', 'no_orders' as const, [], 'cancel_orders_batch:no_orders'],
    [
      'no positions',
      'no_positions' as const,
      [],
      'cancel_orders_batch:no_positions',
    ],
    [
      'all items failed without errors',
      'no_orders' as const,
      [{ success: false }, { success: false, error: '' }],
      'cancel_orders_batch:all_results_failed',
    ],
    [
      'a success but a failed batch',
      'no_orders' as const,
      [{ success: true }, { success: false }],
      'cancel_orders_batch:no_successful_results',
    ],
  ])('returns a code for %s', (_label, emptyBatchClass, results, expected) => {
    expect(
      resolveBatchFailureErrorMessage('cancel_orders_batch', emptyBatchClass, {
        result: { results },
      }),
    ).toBe(expected);
  });

  it('returns a code when there is no batch result', () => {
    expect(
      resolveBatchFailureErrorMessage('cancel_orders_batch', 'no_orders', {
        result: null,
      }),
    ).toBe('cancel_orders_batch:no_result');
  });

  it('classifies a thrown value like a single failure', () => {
    expect(
      resolveBatchFailureErrorMessage('close_positions_batch', 'no_positions', {
        thrown: undefined,
      }),
    ).toBe('close_positions_batch:nullish_thrown');
    expect(
      resolveBatchFailureErrorMessage('close_positions_batch', 'no_positions', {
        thrown: new Error('Network error'),
      }),
    ).toBe('Network error');
  });
});

describe('resolveBatchFailureErrorMessage with item-by-item outcomes', () => {
  const failedBatch = (
    error?: string,
  ): {
    result: {
      error?: string;
      results: { success: boolean; error?: string }[];
    };
  } => ({
    result: {
      ...(error !== undefined && { error }),
      // Returned items carry Core's generic copy, which must not win.
      results: [{ success: false, error: 'Unknown error' }],
    },
  });

  it('prefers the first item failure with its own message', () => {
    expect(
      resolveBatchFailureErrorMessage(
        'cancel_orders_batch',
        'no_orders',
        failedBatch('BATCH_INCOMPLETE'),
        [
          { status: 'rejected', reason: undefined },
          { status: 'fulfilled', value: { success: false, error: '' } },
          { status: 'rejected', reason: new Error('Order not found') },
          { status: 'fulfilled', value: { success: false, error: 'Later' } },
        ],
      ),
    ).toBe('Order not found');
  });

  it('keeps a returned item error from the provider', () => {
    expect(
      resolveBatchFailureErrorMessage(
        'close_positions_batch',
        'no_positions',
        failedBatch(),
        [
          {
            status: 'fulfilled',
            value: { success: false, error: 'Reduce only' },
          },
        ],
      ),
    ).toBe('Reduce only');
  });

  it('prefers the batch error over a generated item code', () => {
    expect(
      resolveBatchFailureErrorMessage(
        'cancel_orders_batch',
        'no_orders',
        failedBatch('BATCH_INCOMPLETE'),
        [{ status: 'fulfilled', value: { success: false } }],
      ),
    ).toBe('BATCH_INCOMPLETE');
  });

  it.each([
    [
      'undefined rejection',
      { status: 'rejected' as const, reason: undefined },
      'close_positions_batch:nullish_thrown',
    ],
    [
      'non-Error rejection',
      { status: 'rejected' as const, reason: { code: 42 } },
      'close_positions_batch:non_error_thrown',
    ],
    [
      'failure without error',
      { status: 'fulfilled' as const, value: { success: false } },
      'close_positions_batch:empty_result_error',
    ],
  ])(
    'codes the first item failure when nothing has a message: %s',
    (_label, outcome, expected) => {
      expect(
        resolveBatchFailureErrorMessage(
          'close_positions_batch',
          'no_positions',
          failedBatch(),
          [{ status: 'fulfilled', value: { success: true } }, outcome],
        ),
      ).toBe(expected);
    },
  );
});
