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
 * Raw outcomes of a batch run item by item (a provider without a batch
 * method), before Core turns rejections into returned copy.
 */
export type SettledBatchItems = PromiseSettledResult<{
  success?: boolean;
  error?: string | null;
}>[];

/**
 * Resolve the `error_message` of a failed batch event. Prefers the first
 * per-item message, then the batch error, otherwise an instrumented
 * `<site>:<class>` code.
 *
 * @param site - The batch operation that failed.
 * @param emptyBatchClass - The failure class of a batch with nothing to act on.
 * @param failure - The thrown value, or the batch result.
 * @param settledItems - The raw per-item outcomes of an item-by-item batch.
 * When given, they replace the returned item errors, which Core may have
 * filled with generic copy.
 * @returns A non-empty error message.
 */
export function resolveBatchFailureErrorMessage(
  site: FailureSite,
  emptyBatchClass: 'no_orders' | 'no_positions',
  failure: BatchFailureSource,
  settledItems?: SettledBatchItems,
): string {
  if ('thrown' in failure) {
    return resolveFailureErrorMessage(site, failure);
  }
  const { result } = failure;
  if (!result) {
    return `${site}:no_result`;
  }
  const itemFailures: FailureSource[] = settledItems
    ? settledItems.flatMap((outcome): FailureSource[] => {
        if (outcome.status === 'rejected') {
          return [{ thrown: outcome.reason }];
        }
        return outcome.value.success ? [] : [{ result: outcome.value }];
      })
    : result.results
        .filter((item) => !item.success)
        .map((item) => ({ result: item }));
  const withOwnMessage = itemFailures.find(hasOwnMessage);
  if (withOwnMessage) {
    return resolveFailureErrorMessage(site, withOwnMessage);
  }
  if (nonEmpty(result.error)) {
    return result.error;
  }
  if (settledItems && itemFailures.length > 0) {
    return resolveFailureErrorMessage(site, itemFailures[0]);
  }
  if (result.results.length === 0) {
    return `${site}:${emptyBatchClass}`;
  }
  return result.results.every((item) => !item.success)
    ? `${site}:all_results_failed`
    : `${site}:no_successful_results`;
}

/**
 * Whether a failure carries its own message rather than needing a code.
 *
 * @param failure - The thrown value, or the result.
 * @returns True when the failure has a usable message.
 */
function hasOwnMessage(failure: FailureSource): boolean {
  if ('thrown' in failure) {
    return (
      nonEmpty(failure.thrown) ||
      (failure.thrown instanceof Error && nonEmpty(failure.thrown.message))
    );
  }
  return nonEmpty(failure.result?.error);
}
