import type { JsonRpcMiddleware } from '@metamask/json-rpc-engine';
import { createAsyncMiddleware } from '@metamask/json-rpc-engine';
import type { JsonRpcError } from '@metamask/rpc-errors';
import { rpcErrors } from '@metamask/rpc-errors';
import type { Json } from '@metamask/type-utils';
import type { JsonRpcParams, PendingJsonRpcResponse } from '@metamask/utils';

import { fetchConfigFromReq } from './fetch-config-from-req.js';
import { projectLogger, createModuleLogger } from './logging-utils.js';
import type {
  AbstractRpcServiceLike,
  ExtendedJsonRpcRequest,
  InfuraJsonRpcSupportedNetwork,
} from './types.js';

/**
 * A simplified version of the `HeadersInit` type from the Fetch API.
 *
 * We purposefully do not use that type because we don't want to accidentally
 * rely on browser-only APIs in this package.
 */
type Headers = Record<string, string>;

export type CreateInfuraMiddlewareOptions = {
  network?: InfuraJsonRpcSupportedNetwork;
  maxAttempts?: number;
  source?: string;
  projectId: string;
  headers?: Headers;
};

const log = createModuleLogger(projectLogger, 'create-infura-middleware');
const MAX_RETRY_DELAY_MS = 30_000;
const RETRIABLE_ERRORS = [
  // ignore server overload errors
  'Gateway timeout',
  'ETIMEDOUT',
  'ECONNRESET',
  // ignore server sent html error pages
  // or truncated json responses
  'SyntaxError',
];

/**
 * Creates middleware for sending a JSON-RPC request through the given RPC
 * service.
 * @param args - The arguments to this function.
 * @param args.rpcService - The RPC service to use.
 * @param args.options - Options.
 * @param args.options.source - A descriptor for the entity making the request;
 * tracked by Infura for analytics purposes.
 * @param args.options.headers - Extra headers to include in the request.
 * @returns The fetch middleware.
 */
export function createInfuraMiddleware(args: {
  rpcService: AbstractRpcServiceLike;
  options?: {
    source?: string;
    headers?: Headers;
  };
}): JsonRpcMiddleware<JsonRpcParams, Json>;

/**
 * Builds [`@metamask/json-rpc-engine`](https://github.com/MetaMask/@metamask/json-rpc-engine)-compatible middleware designed
 * for interfacing with Infura's JSON-RPC endpoints.
 * @deprecated This overload is deprecated — please pass an `RpcService`
 * instance from `@metamask/network-controller` instead.
 * @param args - The arguments to this function.
 * @param args.network - A network that Infura supports; plugs into
 * `https://${network}.infura.io` (default: 'mainnet').
 * @param args.maxAttempts - The number of times a request to Infura should be
 * retried in the case of failure (default: 5).
 * @param args.source - A descriptor for the entity making the request; tracked
 * by Infura for analytics purposes.
 * @param args.projectId - The Infura project id.
 * @param args.headers - Extra headers that will be used to make the request.
 * @returns The `@metamask/json-rpc-engine`-compatible middleware.
 */
export function createInfuraMiddleware(
  // eslint-disable-next-line @typescript-eslint/unified-signatures
  args: CreateInfuraMiddlewareOptions,
): JsonRpcMiddleware<JsonRpcParams, Json>;

// The overloads are documented above.
export function createInfuraMiddleware(
  args:
    | {
        rpcService: AbstractRpcServiceLike;
        options?: {
          source?: string;
          headers?: Headers;
        };
      }
    | CreateInfuraMiddlewareOptions,
): JsonRpcMiddleware<JsonRpcParams, Json> {
  if ('rpcService' in args) {
    return createInfuraMiddlewareWithRpcService(args);
  }
  return createInfuraMiddlewareWithoutRpcService(args);
}

/**
 * Creates middleware for sending a JSON-RPC request through the given RPC
 * service.
 * @param args - The arguments to this function.
 * @param args.rpcService - The RPC service to use.
 * @param args.options - Options.
 * @param args.options.source - A descriptor for the entity making the request;
 * tracked by Infura for analytics purposes.
 * @param args.options.headers - Extra headers to include in the request.
 * @returns The fetch middleware.
 */
function createInfuraMiddlewareWithRpcService({
  rpcService,
  options = {},
}: {
  rpcService: AbstractRpcServiceLike;
  options?: {
    source?: string;
    headers?: Headers;
  };
}): JsonRpcMiddleware<JsonRpcParams, Json> {
  const { source, headers: extraHeaders = {} } = options;

  return createAsyncMiddleware(
    async (req: ExtendedJsonRpcRequest<JsonRpcParams>, res) => {
      const headers: Headers =
        source !== undefined && req.origin !== undefined
          ? { ...extraHeaders, 'Infura-Source': `${source}/${req.origin}` }
          : extraHeaders;

      const jsonRpcResponse = await rpcService.request(
        {
          id: req.id,
          jsonrpc: req.jsonrpc,
          method: req.method,
          ...(req.params === undefined ? {} : { params: req.params }),
        },
        {
          headers,
        },
      );

      // Discard the `id` and `jsonrpc` fields in the response body
      // (the JSON-RPC engine will fill those in)

      if ('error' in jsonRpcResponse) {
        res.error = jsonRpcResponse.error;
      } else {
        res.result = jsonRpcResponse.result;
        res.error = undefined;
      }
    },
  );
}

/**
 * Builds [`@metamask/json-rpc-engine`](https://github.com/MetaMask/@metamask/json-rpc-engine)-compatible middleware designed
 * for interfacing with Infura's JSON-RPC endpoints.
 * @param opts - The options.
 * @param opts.network - A network that Infura supports; plugs into
 * `https://${network}.infura.io` (default: 'mainnet').
 * @param opts.maxAttempts - The number of times a request to Infura should be
 * retried in the case of failure (default: 5).
 * @param opts.source - A descriptor for the entity making the request; tracked
 * by Infura for analytics purposes.
 * @param opts.projectId - The Infura project id.
 * @param opts.headers - Extra headers that will be used to make the request.
 * @returns The `@metamask/json-rpc-engine`-compatible middleware.
 */
export function createInfuraMiddlewareWithoutRpcService({
  network = 'mainnet',
  maxAttempts = 5,
  source,
  projectId,
  headers = {},
}: CreateInfuraMiddlewareOptions): JsonRpcMiddleware<JsonRpcParams, Json> {
  // validate options
  if (!projectId || typeof projectId !== 'string') {
    throw new Error(`Invalid value for 'projectId': "${projectId}"`);
  }

  if (!headers || typeof headers !== 'object') {
    // eslint-disable-next-line @typescript-eslint/restrict-template-expressions
    throw new Error(`Invalid value for 'headers': "${headers}"`);
  }

  if (!maxAttempts) {
    throw new Error(
      `Invalid value for 'maxAttempts': "${maxAttempts}" (${typeof maxAttempts})`,
    );
  }

  return createAsyncMiddleware(async (req, res) => {
    const { fetchUrl, fetchParams } = fetchConfigFromReq({
      network,
      projectId,
      extraHeaders: headers,
      req,
      source,
    });
    // retry MAX_ATTEMPTS times, if error matches filter
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      let response: Response | undefined;
      try {
        // attempt request
        log(
          'Attempting request to Infura. network = %o, projectId = %s, headers = %o, req = %o',
          network,
          projectId,
          headers,
          req,
        );

        response = await fetch(fetchUrl, fetchParams);
        await processResponse(response, req, res);
        // request was successful
        break;
      } catch (error) {
        const retryAfter =
          response && !response.ok
            ? parseRetryAfter(response.headers.get('Retry-After'))
            : undefined;
        const rateLimited =
          response?.status === 429 && retryAfter !== undefined;
        if (!rateLimited && !isRetriableError(error)) {
          // abort with error
          log(
            'Non-retriable request error encountered. req = %o, res = %o, error = %o',
            req,
            res,
            error,
          );
          throw error;
        }
        // if no more attempts remaining, throw an error
        const remainingAttempts = maxAttempts - attempt;
        if (!remainingAttempts) {
          log(
            'Retriable request error encountered, but exceeded max attempts. req = %o, res = %o, error = %o',
            req,
            res,
            error,
          );
          const errorMessage = `InfuraProvider - cannot complete request. All retries exhausted.\nOriginal Error:\n${String(
            error,
          )}\n\n`;
          const retriesExhaustedError = new Error(errorMessage);
          throw retriesExhaustedError;
        }

        // Never retry earlier than requested or leave the caller waiting indefinitely.
        const delay = retryAfter ?? 1000;
        if (delay > MAX_RETRY_DELAY_MS) {
          throw createInternalError(
            `Infura requested a retry delay longer than ${MAX_RETRY_DELAY_MS / 1000} seconds. Please try again later.`,
          );
        }
        log(
          'Retriable request error encountered. req = %o, res = %o, error = %o',
          req,
          res,
          error,
        );
        log('Waiting %d ms to try again...', delay);
        await timeout(delay);
      }
    }
    // request was handled correctly, end
  });
}

/**
 * Reads the delay-seconds and HTTP-date forms of Retry-After (RFC 9110, section 10.2.3).
 * @param value - The response header, if present.
 * @returns The delay in milliseconds, or undefined for a missing or invalid header.
 */
function parseRetryAfter(value: string | null): number | undefined {
  if (!value) {
    return undefined;
  }
  if (/^\d+$/u.test(value)) {
    return Number(value) * 1000;
  }
  // Date.parse alone accepts partial dates and even numbers such as "-1".
  // The obsolete asctime form omits GMT but still represents UTC.
  const asctime = /^[a-z]{3} [a-z]{3} [ \d]\d \d{2}:\d{2}:\d{2} \d{4}$/iu;
  const httpDate =
    /^[a-z]{3,9}, (?:\d{2} [a-z]{3} \d{4}|\d{2}-[a-z]{3}-\d{2}) \d{2}:\d{2}:\d{2} GMT$/iu;
  const isAsctime = asctime.test(value);
  if (!isAsctime && !httpDate.test(value)) {
    return undefined;
  }
  const date = Date.parse(isAsctime ? `${value} GMT` : value);
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
}

/**
 * Processes Infura's HTTP response and updates the pending JSON-RPC response.
 * @param response - The HTTP response from Infura.
 * @param req - The original request object obtained via the middleware stack.
 * @param res - The original response object obtained via the middleware stack.
 * @throws an error with a detailed message if the HTTP status code is anywhere
 * outside 2xx, and especially if it is 405, 429, 503, or 504.
 */
async function processResponse(
  response: Response,
  req: ExtendedJsonRpcRequest<JsonRpcParams>,
  res: PendingJsonRpcResponse,
): Promise<void> {
  const rawData = await response.text();
  // handle errors
  if (!response.ok) {
    switch (response.status) {
      case 405:
        throw rpcErrors.methodNotFound();

      case 429:
        throw createRatelimitError();

      case 503:
      case 504:
        throw createTimeoutError();

      default:
        throw createInternalError(rawData);
    }
  }

  // special case for now
  if (req.method === 'eth_getBlockByNumber' && rawData === 'Not Found') {
    // TODO Would this be more correct?
    // delete res.result;
    res.result = null;
    return;
  }

  // parse JSON (the shape is not validated: Infura responds with either a
  // `result` or an `error`)
  const data = JSON.parse(rawData) as {
    result: Json;
    error: NonNullable<PendingJsonRpcResponse['error']>;
  };

  // finally return result
  res.result = data.result;
  res.error = data.error;
}

/**
 * Builds a JSON-RPC 2.0 internal error object describing a rate-limiting
 * error.
 * @returns The error object.
 */
function createRatelimitError(): JsonRpcError<undefined> {
  const message = `Request is being rate limited.`;
  return createInternalError(message);
}

/**
 * Builds a JSON-RPC 2.0 internal error object describing a timeout error.
 * @returns The error object.
 */
function createTimeoutError(): JsonRpcError<undefined> {
  let message = `Gateway timeout. The request took too long to process. `;
  message += `This can happen when querying logs over too wide a block range.`;
  return createInternalError(message);
}

/**
 * Builds a JSON-RPC 2.0 internal error object.
 * @param message - The message.
 * @returns The error object.
 */
function createInternalError(message: string): JsonRpcError<undefined> {
  return rpcErrors.internal(message);
}

/**
 * Upon making a request, we may get an error that is temporary and
 * intermittent. In these cases we can attempt the request again with the
 * assumption that the error is unlikely to occur again. Here we determine if we
 * have received such an error.
 * @param error - The error object.
 * @returns Whether the request that produced the error can be retried.
 */
function isRetriableError(error: unknown): boolean {
  const errorMessage = String(error);
  return RETRIABLE_ERRORS.some((phrase) => errorMessage.includes(phrase));
}

/**
 * A utility function that promisifies `setTimeout`.
 * @param length - The number of milliseconds to wait.
 * @returns A promise that resolves after the given time has elapsed.
 */
async function timeout(length: number): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, length);
  });
}
