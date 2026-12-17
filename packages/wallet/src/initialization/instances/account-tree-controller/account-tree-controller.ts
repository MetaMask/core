import { AccountTreeController } from '@metamask/account-tree-controller';
import type { AccountTreeControllerMessenger } from '@metamask/account-tree-controller';
import { Messenger } from '@metamask/messenger';

import type {
  DefaultActions,
  DefaultEvents,
  RootMessenger,
} from '../../defaults.js';
import type { InitializationConfiguration } from '../../types.js';

export const accountTreeController: InitializationConfiguration<
  AccountTreeController,
  AccountTreeControllerMessenger
> = {
  name: 'AccountTreeController',
  reference: AccountTreeController,
  init: ({ state, messenger, options }) =>
    new AccountTreeController({ state, messenger, config: options }),
  getMessenger: (parent: RootMessenger<DefaultActions, DefaultEvents>) => {
    const messenger: AccountTreeControllerMessenger = new Messenger({
      namespace: 'AccountTreeController',
      parent,
    });
    parent.delegate({
      messenger,
      actions: [
        'AccountsController:listMultichainAccounts',
        'AccountsController:getAccount',
        'AccountsController:getAccounts',
        'AccountsController:getSelectedMultichainAccount',
        'AccountsController:setSelectedAccount',
        'UserStorageController:getState',
        'UserStorageController:performGetStorage',
        'UserStorageController:performGetStorageAllFeatureEntries',
        'UserStorageController:performSetStorage',
        'UserStorageController:performBatchSetStorage',
        'AuthenticationController:getSessionProfile',
        'MultichainAccountService:createMultichainAccountGroup',
        'MultichainAccountService:createMultichainAccountGroups',
        'MultichainAccountService:createMultichainAccountWallet',
        'MultichainAccountService:getMultichainAccountWallets',
        'MultichainAccountService:removeMultichainAccountWallet',
        'KeyringController:verifyPassword',
        'KeyringController:removeAccount',
        'KeyringController:withController',
        'KeyringController:withKeyringV2',
        'KeyringController:withKeyringV2Unsafe',
        'SnapController:getSnap',
        'KeyringController:getState',
      ],
      events: [
        'AccountsController:accountsAdded',
        'AccountsController:accountsRemoved',
        'AccountsController:selectedAccountChange',
        'UserStorageController:stateChange',
        'MultichainAccountService:walletStatusChange',
        'MultichainAccountService:groupStatusChange',
      ],
    });
    return messenger;
  },
};
