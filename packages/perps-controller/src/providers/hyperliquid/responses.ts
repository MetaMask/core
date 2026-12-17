import { hasProperty } from '@metamask/type-utils';

/**
 * Type guard to check if a status is an object (not a string literal like "waitingForFill")
 * The SDK returns status as a union of object types and string literals.
 *
 * @param status - The current status.
 * @returns The result of the operation.
 */
export const isStatusObject = (
  status: unknown,
): status is Record<string, unknown> =>
  typeof status === 'object' && status !== null;

/**
 * The venue answer an SDK error carries.
 *
 * @param error - The caught error.
 * @returns The answer, or undefined.
 */
export function getVenueAnswer(error: unknown): unknown {
  return isStatusObject(error) && hasProperty(error, 'response')
    ? error.response
    : undefined;
}

/**
 * A rejection the venue reported in a status entry, carrying the answer it
 * came in, like the error the SDK throws.
 *
 * @param message - The status entry's error.
 * @param answer - The venue answer with the entry.
 * @returns The error.
 */
export function createStatusError(message: string, answer: unknown): Error {
  return Object.assign(new Error(message), { response: answer });
}
