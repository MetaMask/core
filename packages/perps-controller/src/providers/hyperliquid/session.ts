import type { Hex } from '@metamask/byte-utils';

import type {
  HyperLiquidCredentials,
  PerpsAgentAccount,
  PerpsPlatformDependencies,
} from '../../types/index.js';
import type { PerpsControllerMessengerBase } from '../../types/messenger.js';
import type { BuilderFeeSetupContext } from './fees.js';
import type {
  ChaseOrderMaxDistanceReachedHandler,
  WaitingChaseSettledHandler,
} from './strategies/chase.js';

// The address in HyperLiquid's "User or API Wallet 0x... does not exist."
export const UNKNOWN_WALLET_ADDRESS_PATTERN =
  /user or api wallet (0x[0-9a-f]{40})/iu;

// The account in HyperLiquid's "Must deposit before performing actions.
// User: 0x...", which names the main account, not the signer.
export const MUST_DEPOSIT_USER_PATTERN =
  /must deposit before performing actions\. user: (0x[0-9a-f]{40})/iu;

// An agent's L1 signature: the account and network it signed for.
export type AgentSignature = {
  key: string;
  account: PerpsAgentAccount;
  agentAddress: Hex;
  // The provider lifecycle generation of the wallet that made it.
  generation?: number;
  // Whether the venue still lists the agent, asked at most once per
  // signature (see #findRevokedAgent).
  approvalCheck?: Promise<boolean>;
};

// What a wallet adapter, and so the exchange client signing through it, was
// created for: its network and provider lifecycle generation. It holds the
// agent signatures it made that the venue has not answered yet, keyed by
// getSignatureKey.
export type WalletBinding = {
  isTestnet: boolean;
  generation: number;
  unansweredSignatures: Map<string, AgentSignature>;
};

/**
 * The key a signature is recognized by in an exchange request: its r value,
 * which the SDK sends as is.
 *
 * @param signature - The signature, or its r value.
 * @returns The key.
 */
export function getSignatureKey(signature: string): string {
  return signature.slice(0, 66).toLowerCase();
}

export type AccountSupportContext = {
  lifecycleGeneration: number;
  network: 'testnet' | 'mainnet';
  userAddress: string;
};

export type TradingActionContext = {
  accountContext: AccountSupportContext;
  builderFeeSetupContext?: BuilderFeeSetupContext;
};

export type HyperLiquidProviderOptions = {
  isTestnet?: boolean;
  // The controller can replace this provider without mutating its client mode.
  getCurrentIsTestnet?: () => boolean;
  hip3Enabled?: boolean;
  allowlistMarkets?: string[];
  blocklistMarkets?: string[];
  priceDeviationLimit?: number;
  useUnifiedAccount?: boolean;
  platformDependencies: PerpsPlatformDependencies;
  messenger: PerpsControllerMessengerBase;
  initialAssetMapping?: [string, number][];
  builderAddressTestnet?: string;
  builderAddressMainnet?: string;
  subscriptionBuilderAddressTestnet?: string;
  subscriptionBuilderAddressMainnet?: string;
  onChaseOrderMaxDistanceReached?: ChaseOrderMaxDistanceReachedHandler;
  /**
   * Called once when a waiting Chase first rests, ends without resting, or
   * is discarded during teardown before its submission can be confirmed.
   */
  onWaitingChaseSettled?: WaitingChaseSettledHandler;
  getAgentSigner?: HyperLiquidCredentials['getAgentSigner'];
  // Whether an account can sign with an agent at all; without it, any
  // `getAgentSigner` counts as one.
  hasAgentSource?: (account: PerpsAgentAccount) => boolean;
  // Told when the venue rejects a resolved agent (revoked or expired).
  onAgentRejected?: HyperLiquidCredentials['onAgentRejected'];
};

/** One `subscribeToTradingAgentValidity` reader. */
export type AgentValiditySubscriber = {
  /** The account and agent of the last read, once known. */
  account?: PerpsAgentAccount;
  agentAddress?: Hex;
  /** Read the validity again. */
  refresh: () => void;
  /** Report a venue rejection of the agent. */
  reject: (agentAddress: Hex) => void;
};
