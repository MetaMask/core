import type { EndpointMapService } from './EndpointMapService.js';

export type EndpointMapFetchInput = string | URL | { url: string };

/**
 * Extracts a URL string from a fetch input (`string`, `URL`, or `Request`-like object).
 *
 * @param input - Fetch input argument.
 * @returns Extracted URL string.
 */
export function getInputUrl(input: EndpointMapFetchInput): string {
  if (typeof input === 'string') {
    return input;
  }
  if (input instanceof URL) {
    return input.href;
  }
  return input.url ?? '';
}

/**
 * Rebuilds a fetch input with the rewritten target URL, preserving the caller's
 * input type when possible.
 *
 * @param input - Original fetch input.
 * @param target - Rewritten target URL string.
 * @returns Updated input pointing at `target`.
 */
function rebuildInput<Input extends EndpointMapFetchInput>(
  input: Input,
  target: string,
): Input | string | URL {
  if (typeof input === 'string') {
    return target;
  }
  if (input instanceof URL) {
    return new URL(target);
  }
  if (typeof Request !== 'undefined' && input instanceof Request) {
    try {
      // `Input` is the caller's input type and already admits a Request here.
      return new Request(target, input) as unknown as Input;
    } catch {
      // A Request that cannot be cloned keeps its original host.
      return input;
    }
  }
  return target;
}

/**
 * True when the request must go through the endpoint-map gate.
 *
 * @param service - Active endpoint-map service.
 * @param input - Fetch input argument.
 * @returns True when `input` targets a mapped host.
 */
export function shouldUseEndpointMap(
  service: EndpointMapService,
  input: EndpointMapFetchInput,
): boolean {
  return service.isMappedUrl(getInputUrl(input));
}

/**
 * Sends one request through the endpoint map: waits (bounded) for an
 * in-flight decision, rewrites the host for the active map, and reports
 * network-level failures so the service can try the China map.
 *
 * `send` is the underlying transport (nitro fetch, expo fetch, native fetch, ...).
 *
 * @param service - Active endpoint-map service.
 * @param input - Fetch input argument.
 * @param init - Fetch init options.
 * @param send - Underlying transport function.
 * @returns Promise resolving to the transport result.
 */
export async function fetchWithEndpointMap<
  Input extends EndpointMapFetchInput,
  Init,
  Result,
>(
  service: EndpointMapService,
  input: Input,
  init: Init,
  send: (input: Input | string | URL, init: Init) => Promise<Result>,
): Promise<Result> {
  const url = getInputUrl(input);
  await service.waitUntilReady();
  const target = service.rewrite(url);
  const nextInput = target === url ? input : rebuildInput(input, target);
  try {
    return await send(nextInput, init);
  } catch (error) {
    service.reportFailure(url, error);
    throw error;
  }
}
