/**
 * Operation that emitted a failed Perps order event. Used as the prefix of an
 * instrumented `error_message` code (`<site>:<class>`).
 */
export type FailureSite =
  | 'place_order'
  | 'edit_order'
  | 'flip_position'
  | 'cancel_order'
  | 'cancel_orders_batch'
  | 'close_position'
  | 'close_positions_batch'
  | 'update_tpsl'
  | 'update_margin';

/**
 * What a failed operation produced: the value it threw, or the result the
 * provider returned.
 */
export type FailureSource =
  | { thrown: unknown }
  | { result: { error?: string | null } | null | undefined };

/**
 * A failed batch: the value it threw, or the batch result.
 */
export type BatchFailureSource =
  | { thrown: unknown }
  | {
      result:
        | {
            error?: string | null;
            results: { success: boolean; error?: string | null }[];
          }
        | null
        | undefined;
    };

const nonEmpty = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() !== '';

/**
 * Resolve the `error_message` of a failed Perps order event. Returns the
 * failure's own message when it has one, otherwise an instrumented
 * `<site>:<class>` code, so a failed event never goes out without a reason.
 *
 * @param site - The operation that failed.
 * @param failure - The thrown value, or the provider result.
 * @returns A non-empty error message.
 */
export function resolveFailureErrorMessage(
  site: FailureSite,
  failure: FailureSource,
): string {
  if ('thrown' in failure) {
    const { thrown } = failure;
    if (thrown instanceof Error) {
      return nonEmpty(thrown.message)
        ? thrown.message
        : `${site}:empty_error_message`;
    }
    if (nonEmpty(thrown)) {
      return thrown;
    }
    return thrown === undefined || thrown === null
      ? `${site}:nullish_thrown`
      : `${site}:non_error_thrown`;
  }
  const { result } = failure;
  if (!result) {
    return `${site}:no_result`;
  }
  return nonEmpty(result.error) ? result.error : `${site}:empty_result_error`;
}

/**
 * Resolve the `error_message` of a failed batch event. Prefers the first
 * per-item error, then the batch error, otherwise an instrumented
 * `<site>:<class>` code.
 *
 * @param site - The batch operation that failed.
 * @param emptyBatchClass - The failure class of a batch with nothing to act on.
 * @param failure - The thrown value, or the batch result.
 * @returns A non-empty error message.
 */
export function resolveBatchFailureErrorMessage(
  site: FailureSite,
  emptyBatchClass: 'no_orders' | 'no_positions',
  failure: BatchFailureSource,
): string {
  if ('thrown' in failure) {
    return resolveFailureErrorMessage(site, failure);
  }
  const { result } = failure;
  if (!result) {
    return `${site}:no_result`;
  }
  const itemError = result.results.find(
    (item) => !item.success && nonEmpty(item.error),
  )?.error;
  if (nonEmpty(itemError)) {
    return itemError;
  }
  if (nonEmpty(result.error)) {
    return result.error;
  }
  if (result.results.length === 0) {
    return `${site}:${emptyBatchClass}`;
  }
  return result.results.every((item) => !item.success)
    ? `${site}:all_results_failed`
    : `${site}:no_successful_results`;
}

/**
 * Resolve the `error_message` of a batch run item by item (a provider without
 * a batch method). Reads the raw settled outcomes, so a rejection Core turns
 * into returned copy is still classified. Prefers the first failure with its
 * own message, otherwise the code of the first failure.
 *
 * @param site - The batch operation that failed.
 * @param settled - The settled per-item operations.
 * @returns A non-empty error message, or undefined when no item failed.
 */
export function resolveSettledBatchFailureErrorMessage(
  site: FailureSite,
  settled: PromiseSettledResult<{
    success?: boolean;
    error?: string | null;
  }>[],
): string | undefined {
  const failures = settled.flatMap((outcome): FailureSource[] => {
    if (outcome.status === 'rejected') {
      return [{ thrown: outcome.reason }];
    }
    return outcome.value.success ? [] : [{ result: outcome.value }];
  });
  if (failures.length === 0) {
    return undefined;
  }
  const withOwnMessage = failures.find((failure) =>
    'thrown' in failure
      ? nonEmpty(failure.thrown) ||
        (failure.thrown instanceof Error && nonEmpty(failure.thrown.message))
      : nonEmpty(failure.result?.error),
  );
  return resolveFailureErrorMessage(site, withOwnMessage ?? failures[0]);
}
