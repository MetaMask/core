export type { AccountWalletObject } from './wallet.js';
export { isMultichainAccountWallet } from './wallet.js';
export type { AccountGroupObject } from './group.js';
export { isAccountGroupNameUnique, isMultichainAccountGroup } from './group.js';

export {
  USER_STORAGE_GROUPS_FEATURE_KEY,
  USER_STORAGE_WALLETS_FEATURE_KEY,
} from './backup-and-sync/user-storage/constants.js';

export type {
  AccountTreeControllerState,
  AccountTreeControllerGetStateAction,
  AccountTreeControllerActions,
  AccountTreeControllerStateChangeEvent,
  AccountTreeControllerAccountTreeChangeEvent,
  AccountTreeControllerSelectedAccountGroupChangeEvent,
  AccountTreeControllerAccountGroupCreatedEvent,
  AccountTreeControllerAccountGroupUpdatedEvent,
  AccountTreeControllerAccountGroupRemovedEvent,
  AccountTreeControllerInitializedEvent,
  AccountTreeControllerUninitializedEvent,
  AccountTreeControllerEvents,
  AccountTreeControllerMessenger,
} from './types.js';

export type {
  AccountTreeControllerGetAccountWalletObjectAction,
  AccountTreeControllerGetAccountWalletObjectsAction,
  AccountTreeControllerGetAccountsFromSelectedAccountGroupAction,
  AccountTreeControllerGetAccountFromSelectedAccountGroupAction,
  AccountTreeControllerGetAccountGroupObjectAction,
  AccountTreeControllerGetAccountContextAction,
  AccountTreeControllerGetAccountContextByAddressAction,
  AccountTreeControllerGetSelectedAccountGroupAction,
  AccountTreeControllerSetSelectedAccountGroupAction,
  AccountTreeControllerSetSelectedAccountGroupByAccountIdAction,
  AccountTreeControllerSetAccountGroupNameAction,
  AccountTreeControllerSetAccountWalletNameAction,
  AccountTreeControllerSetAccountGroupPinnedAction,
  AccountTreeControllerSetAccountGroupHiddenAction,
  AccountTreeControllerClearStateAction,
  AccountTreeControllerSyncWithUserStorageAction,
  AccountTreeControllerSyncWithUserStorageAtLeastOnceAction,
  AccountTreeControllerEnsureReadyAction,
  AccountTreeControllerIsInitializedAction,
  AccountTreeControllerRefreshAction,
  AccountTreeControllerExportStateAction,
  AccountTreeControllerImportStateAction,
} from './AccountTreeController-method-action-types.js';

export type { AccountContext } from './AccountTreeController.js';
export type {
  RemoveAccountWalletFailure,
  RemoveAccountWalletFailureContext,
} from './errors.js';

export {
  AccountTreeController,
  getDefaultAccountTreeControllerState,
} from './AccountTreeController.js';

export type {
  AccountTreePayload,
  AccountTreePayloadStructType,
  AccountWalletMnemonicPayload,
  AccountWalletPrivateKeyPayload,
  AccountWalletMnemonicGroupEntry,
  AccountWalletPrivateKeyGroupEntry,
  AccountWalletPayloadId,
  AccountGroupPayloadId,
  AccountTreeSnapshotWallet,
  AccountTreeSnapshotGroup,
  ExportStateOptions,
} from './state/payload.js';

export {
  AccountWalletPayloadType,
  AccountWalletPrivateKeyEncoding,
  AccountTreePayloadStruct,
  assertAccountTreePayload,
} from './state/payload.js';

export { AccountTreeSnapshot } from './state/snapshot.js';
export { IdMap } from './state/id-map.js';
