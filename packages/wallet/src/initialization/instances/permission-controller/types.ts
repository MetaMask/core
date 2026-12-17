import type {
  CaveatSpecificationConstraint,
  PermissionControllerOptions,
  PermissionSpecificationConstraint,
} from '@metamask/permission-controller';
import type { CaipChainId } from '@metamask/utils';

type Options = PermissionControllerOptions<
  PermissionSpecificationConstraint,
  CaveatSpecificationConstraint
>;

/**
 * Per-instance options for the wallet's `PermissionController`.
 */
export type PermissionControllerInstanceOptions = {
  /**
   * Caveat specifications available to the controller, merged over the
   * default CAIP-25 caveat specification.
   */
  caveatSpecifications?: Options['caveatSpecifications'];
  /**
   * Permission specifications available to the controller, merged over the
   * default `endowment:caip25` permission specification.
   */
  permissionSpecifications?: Options['permissionSpecifications'];
  /** JSON-RPC methods ignored by the controller. Defaults to none. */
  unrestrictedMethods?: Options['unrestrictedMethods'];
  /**
   * Determines whether a non-EVM scope is supported by the CAIP-25 caveat.
   * Defaults to treating all non-EVM scopes as unsupported.
   */
  isNonEvmScopeSupported?: (scope: CaipChainId) => boolean;
  /**
   * Returns the supported CAIP-10 account addresses for a non-EVM scope, used
   * by the CAIP-25 caveat. Defaults to none.
   */
  getNonEvmAccountAddresses?: (scope: CaipChainId) => string[];
};
