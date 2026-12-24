import { SignTypedDataVersion } from '@metamask/eth-sig-util';
import type { JsonRpcMiddleware } from '@metamask/json-rpc-engine/v2';
import type { Json } from '@metamask/type-utils';
import type { JsonRpcRequest } from '@metamask/utils';

import { normalizeTypedMessage } from './utils/normalize.js';
import { isValidVerifyingContract } from './utils/validation.js';

/**
 * The methods with typed data that is normalized, and the version of the
 * typed data for each method.
 */
const TYPED_DATA_VERSIONS = {
  eth_signTypedData_v3: SignTypedDataVersion.V3,
  eth_signTypedData_v4: SignTypedDataVersion.V4,
} as const;

/**
 * Creates a JSON-RPC middleware that normalizes the typed data of
 * `eth_signTypedData_v3` and `eth_signTypedData_v4` requests.
 *
 * Each value of the typed data is replaced with the value that is signed for
 * it, as returned by `TypedDataUtils.normalizeTypedData` from
 * `@metamask/eth-sig-util`. For example, an `address` value that is a decimal
 * string is replaced with the hex address that is signed. The signature of the
 * normalized request is the same as the signature of the original request.
 *
 * Add this middleware before any middleware that reads the typed data, so that
 * every middleware and controller displays and validates the values that are
 * signed. `createWalletMiddleware` also normalizes the typed data before it
 * calls its hooks, but it usually runs after the middleware that read the typed
 * data, such as security checks, so it cannot replace this middleware.
 *
 * Requests with typed data that is a JSON string and is already normalized, or
 * that cannot be parsed, are not changed. Typed data that is an object is
 * always replaced with a JSON string.
 *
 * Requests with an invalid `domain.verifyingContract` are not changed, so that
 * they are handled as they were before this middleware was added: they are
 * still rejected by `createWalletMiddleware`, which validates the
 * `verifyingContract` before it normalizes the typed data.
 *
 * `domain.chainId` is not changed, so that it is compared to the active chain
 * in the same way as before.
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

    if (!isValidVerifyingContract(typedData)) {
      return await next();
    }

    const normalizedTypedData = normalizeTypedMessage(typedData, version);

    if (normalizedTypedData === typedData) {
      return await next();
    }

    return await next({
      ...request,
      params: [address, normalizedTypedData, ...rest],
    });
  };
}
