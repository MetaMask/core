import { SignTypedDataVersion } from '@metamask/eth-sig-util';
import type { JsonRpcMiddleware } from '@metamask/json-rpc-engine/v2';
import type { Json, JsonRpcRequest } from '@metamask/utils';

import { normalizeTypedMessage } from './utils/normalize.js';

/**
 * The methods with typed data that is normalized, and the version of the
 * typed data for each method.
 */
const TYPED_DATA_VERSIONS = {
  // eslint-disable-next-line @typescript-eslint/naming-convention
  eth_signTypedData_v3: SignTypedDataVersion.V3,
  // eslint-disable-next-line @typescript-eslint/naming-convention
  eth_signTypedData_v4: SignTypedDataVersion.V4,
} as const;

/**
 * Creates a JSON-RPC middleware that normalizes the typed data of
 * `eth_signTypedData_v3` and `eth_signTypedData_v4` requests.
 *
 * The typed data is replaced with the values that are signed for it, as
 * returned by `TypedDataUtils.normalizeTypedData` from
 * `@metamask/eth-sig-util`. For example, an `address` value that is a decimal
 * string is replaced with the hex address that is signed. The signature of the
 * normalized request is the same as the signature of the original request.
 *
 * Add this middleware before any middleware that reads the typed data, so that
 * every middleware and controller displays and validates the values that are
 * signed.
 *
 * Requests with typed data that is already normalized, or that cannot be
 * parsed, are not changed. Requests with an invalid `domain.verifyingContract`
 * are rejected with an invalid input error, as they are by
 * `createWalletMiddleware`.
 *
 * @returns The middleware.
 */
export function createTypedDataNormalizationMiddleware(): JsonRpcMiddleware<
  JsonRpcRequest,
  Json
> {
  return async ({ request, next }) => {
    if (
      !Object.hasOwn(TYPED_DATA_VERSIONS, request.method) ||
      !Array.isArray(request.params) ||
      request.params.length < 2
    ) {
      return await next();
    }

    const version =
      TYPED_DATA_VERSIONS[request.method as keyof typeof TYPED_DATA_VERSIONS];
    const [address, typedData, ...rest] = request.params;
    const normalizedTypedData = normalizeTypedMessage(
      typedData as string,
      version,
    );

    if (normalizedTypedData === typedData) {
      return await next();
    }

    return await next({
      ...request,
      params: [address, normalizedTypedData, ...rest],
    });
  };
}
