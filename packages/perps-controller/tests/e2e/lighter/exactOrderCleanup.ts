/**
 * Cleanup for an E2E order whose identity is already known.
 *
 * The exact-order read can fail or omit the row, and neither proves the
 * order is gone. Cancel is skipped only when the read reports a terminal
 * status.
 */

const LIGHTER_ACTIVE_ORDER_STATUSES = ['pending', 'in-progress', 'open'];

/**
 * Whether a venue order status means the order may still rest.
 *
 * @param status - Venue order status from an exact-order read.
 * @returns True for active statuses.
 */
export function isActiveLighterOrderStatus(status: string): boolean {
  return LIGHTER_ACTIVE_ORDER_STATUSES.includes(status);
}

export type ExactOrderCleanupResult = {
  /** Status read before cancelling, when the read succeeded. */
  status?: string;
  /** Message of the failed read, when it failed. */
  readError?: string;
  /** Cancel outcome, when a cancel was sent. */
  canceled?: { success: boolean; error?: string };
};

/**
 * Cancel a known order unless an exact read shows it already ended.
 *
 * @param readStatus - Exact-order status read; resolves `undefined` when the
 * venue returns no row for the order.
 * @param cancel - Cancels the order by its exact venue identity.
 * @returns What was read and whether a cancel was sent.
 */
export async function cancelExactOrder(
  readStatus: () => Promise<string | undefined>,
  cancel: () => Promise<{ success: boolean; error?: string }>,
): Promise<ExactOrderCleanupResult> {
  let status: string | undefined;
  let readError: string | undefined;
  try {
    status = await readStatus();
  } catch (error) {
    readError = error instanceof Error ? error.message : String(error);
  }
  if (status !== undefined && !isActiveLighterOrderStatus(status)) {
    return { status };
  }
  return {
    ...(status === undefined ? {} : { status }),
    ...(readError === undefined ? {} : { readError }),
    canceled: await cancel(),
  };
}
