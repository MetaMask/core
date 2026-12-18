import type { AccountsControllerListAccountsAction } from '@metamask/accounts-controller';
import type { Hex } from '@metamask/byte-utils';
import {
  Caip25CaveatType,
  Caip25EndowmentPermissionName,
  caip25CaveatBuilder,
  caip25EndowmentBuilder,
} from '@metamask/chain-agnostic-permission';
import { Messenger } from '@metamask/messenger';
import type { NetworkControllerFindNetworkClientIdByChainIdAction } from '@metamask/network-controller';
import {
  PermissionController,
  PermissionControllerMessenger,
} from '@metamask/permission-controller';

import type { InitializationConfiguration } from '../../types.js';

export type { PermissionControllerInstanceOptions } from './types.js';

/**
 * The actions the CAIP-25 caveat hooks call. These are delegated to the
 * `PermissionController` messenger below, but are not part of the
 * `PermissionControllerMessenger` type.
 */
type Caip25HookMessenger = Messenger<
  'PermissionController',
  | NetworkControllerFindNetworkClientIdByChainIdAction
  | AccountsControllerListAccountsAction
>;

export const permissionController: InitializationConfiguration<
  PermissionController,
  PermissionControllerMessenger
> = {
  name: 'PermissionController',
  reference: PermissionController,
  init: ({ state, messenger, options }) => {
    const hookMessenger = messenger as unknown as Caip25HookMessenger;

    return new PermissionController({
      state,
      messenger,
      caveatSpecifications: {
        [Caip25CaveatType]: caip25CaveatBuilder({
          findNetworkClientIdByChainId: (chainId) =>
            hookMessenger.call(
              'NetworkController:findNetworkClientIdByChainId',
              chainId,
            ),
          listAccounts: () =>
            hookMessenger.call('AccountsController:listAccounts') as {
              type: string;
              address: Hex;
            }[],
          isNonEvmScopeSupported:
            options.isNonEvmScopeSupported ?? ((): boolean => false),
          getNonEvmAccountAddresses:
            options.getNonEvmAccountAddresses ?? ((): string[] => []),
        }),
        ...options.caveatSpecifications,
      },
      permissionSpecifications: {
        [Caip25EndowmentPermissionName]:
          caip25EndowmentBuilder.specificationBuilder({}),
        ...options.permissionSpecifications,
      },
      unrestrictedMethods: options.unrestrictedMethods ?? [],
    });
  },
  getMessenger: (parent) => {
    const messenger: PermissionControllerMessenger = new Messenger({
      namespace: 'PermissionController',
      parent,
    });

    parent.delegate({
      messenger,
      actions: [
        'ApprovalController:addRequest',
        'ApprovalController:hasRequest',
        'ApprovalController:acceptRequest',
        'ApprovalController:rejectRequest',
        'SubjectMetadataController:getSubjectMetadata',
        // Used by the CAIP-25 caveat specification.
        // @ts-expect-error Not part of the `PermissionControllerMessenger` type.
        'NetworkController:findNetworkClientIdByChainId',
        // @ts-expect-error Not part of the `PermissionControllerMessenger` type.
        'AccountsController:listAccounts',
        // These are used by permission side-effects. The Wallet does not
        // construct `SnapController` yet, so clients must register them if they use
        // Snap-related permissions.
        // @ts-expect-error Not part of the `PermissionControllerMessenger` type.
        'SnapController:getPermittedSnaps',
        // @ts-expect-error Not part of the `PermissionControllerMessenger` type.
        'SnapController:installSnaps',
      ],
    });

    return messenger;
  },
};
