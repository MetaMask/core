import type EthQuery from '@metamask/eth-query';
import type { Json } from '@metamask/utils';

/**
 * The provider that this package uses to fetch data.
 *
 * Because the provider is accessed directly and is wrapped with EthQuery from
 * `@metamask/eth-query`, it needs to support both `sendAsync` and `request`.
 * Although in practice `InternalProvider` from
 * `@metamask/eth-json-rpc-provider` satisfies this interface, its type is
 * generic over the middleware context, which is unknown to this package, so we
 * cannot use it as a basis.
 */
export type FilterProvider = ConstructorParameters<typeof EthQuery>[0] & {
  /**
   * Send a JSON-RPC request, which is used to query blocks.
   *
   * @param args - The JSON-RPC request.
   * @returns The result of the request.
   */
  request(args: {
    id: number;
    jsonrpc: '2.0';
    method: string;
    params: Json[];
  }): Promise<Json>;
};
