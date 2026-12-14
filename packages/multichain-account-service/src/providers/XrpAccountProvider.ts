import type { Bip44Account } from '@metamask/account-api';
import type { TraceCallback } from '@metamask/controller-utils';
import { XrpAccountType, XrpScope } from '@metamask/keyring-api';
import { KeyringTypes } from '@metamask/keyring-controller';
import type { InternalAccount } from '@metamask/keyring-internal-api';
import type { SnapId } from '@metamask/snaps-sdk';
import type { CaipChainId } from '@metamask/utils';

import { traceFallback } from '../analytics/index.js';
import type { MultichainAccountServiceMessenger } from '../types.js';
import { SnapAccountProvider } from './SnapAccountProvider.js';
import type { SnapAccountProviderConfig } from './SnapAccountProvider.js';

export type XrpAccountProviderConfig = SnapAccountProviderConfig;

export const XRP_ACCOUNT_PROVIDER_NAME = 'Ripple';

export const XRP_ACCOUNT_PROVIDER_DEFAULT_CONFIG: XrpAccountProviderConfig = {
  maxConcurrency: 3,
  discovery: {
    enabled: true,
    timeoutMs: 2000,
    maxAttempts: 3,
    backOffMs: 1000,
  },
  createAccounts: {
    timeoutMs: 10000,
  },
  resyncAccounts: {
    autoRemoveExtraSnapAccounts: true,
  },
};

export class XrpAccountProvider extends SnapAccountProvider {
  static NAME = XRP_ACCOUNT_PROVIDER_NAME;

  static XRP_SNAP_ID = 'npm:@metamask/xrpl-wallet-snap' as SnapId;

  // TODO: Remove once the Snap is fully v2 — discovery is then driven by the
  // Snap's own supported scopes via `createAccounts({ bip44:discover })`.
  protected readonly v1DiscoveryScopes: CaipChainId[] = [XrpScope.Mainnet];

  constructor(
    messenger: MultichainAccountServiceMessenger,
    config: XrpAccountProviderConfig = XRP_ACCOUNT_PROVIDER_DEFAULT_CONFIG,
    trace: TraceCallback = traceFallback,
  ) {
    super(XrpAccountProvider.XRP_SNAP_ID, messenger, config, trace);
  }

  getName(): string {
    return XrpAccountProvider.NAME;
  }

  isAccountCompatible(account: Bip44Account<InternalAccount>): boolean {
    return (
      account.type === XrpAccountType.Account &&
      account.metadata.keyring.type === (KeyringTypes.snap as string)
    );
  }
}
