import type { Hex } from '@metamask/byte-utils';
import type { CaipAssetType, CaipChainId } from '@metamask/utils';

import type { PERPS_ERROR_CODES, PerpsErrorCode } from '../perpsErrorCodes.js';
import type { PerpsProviderType } from './provider.js';

type ProviderRoute = { providerId: PerpsProviderType };

/** A call the client submits on the descriptor's EVM chain. */
export type PerpsEvmCall = {
  to: Hex;
  data: Hex;
  value: Hex;
};

/** ERC-20 collateral the confirmation must reserve. */
export type PerpsRequiredAsset = {
  address: Hex;
  /** Required amount as a hex quantity in the token's smallest unit. */
  amount: Hex;
  standard: 'erc20';
};

/** A non-submittable draft or instructions to create or fund a venue account. */
export type PerpsDepositDescriptor =
  | {
      /** Rebuild with a valid amount before submitting. */
      kind: 'draft';
      chainId: CaipChainId;
      calls: readonly [];
      requiredAsset?: never;
    }
  | {
      kind: 'accountCreation';
      chainId: CaipChainId;
      calls: readonly [approveCall: PerpsEvmCall, depositCall: PerpsEvmCall];
      requiredAsset: PerpsRequiredAsset;
    }
  | {
      kind: 'existingAccount';
      chainId: CaipChainId;
      calls: readonly [];
      requiredAsset: PerpsRequiredAsset & { assetId: CaipAssetType };
    };

/** Collateral source for a venue withdrawal. */
export type PerpsWithdrawRequiredAssetDescriptor = {
  chainId: CaipChainId;
  requiredAsset: PerpsRequiredAsset & { assetId: CaipAssetType };
};

/** An indexed replacement for calldata in the original confirmation. */
export type PerpsCalldataUpdate = {
  nestedTransactionIndex: number;
  transactionData: Hex;
};

/** A matched error must block confirmation; only an unmatched call may use another updater. */
export type PerpsDepositAmountUpdateResult =
  | { matched: false }
  | { matched: true; errorCode: PerpsErrorCode }
  | { matched: true; amount: Hex; updates: PerpsCalldataUpdate[] };

export type DepositDescriptorParams = ProviderRoute & {
  accountAddress: string;
  /** Decimal USDC. An empty or zero amount requests a draft. */
  amountUsdc: string;
  accountExists: boolean;
};

export type WithdrawRequiredAssetParams = ProviderRoute & {
  /** Token in the withdrawal confirmation, not the venue collateral address. */
  tokenAddress: string;
  amountUsdc: string;
};

export type UpdateDepositAmountParams = ProviderRoute & {
  accountAddress?: string;
  amountUsdc: string;
  nestedCalls: readonly PerpsEvmCall[];
  /**
   * The deposit descriptor's discriminant the confirmation was built from.
   * A `'draft'` descriptor (no valid amount yet) never matches: the
   * documented contract requires rebuilding the draft after the user enters
   * a valid amount, so the updater must not silently succeed on it.
   */
  descriptorKind?: PerpsDepositDescriptor['kind'];
};

export type IsDepositAccountCreationParams = ProviderRoute & {
  nestedCalls: readonly PerpsEvmCall[];
};

export type GetMaxDepositAmountParams = ProviderRoute & {
  /** Available collateral in the token's smallest unit, as a hex quantity. */
  availableBalance: Hex;
  accountExists: boolean;
};

export type IsDepositAccountCreationResult = {
  isDepositAccountCreation: boolean;
};

export type GetMaxDepositAmountResult =
  | {
      /** Executable maximum in the token's smallest unit, as a hex quantity. */
      amount: Hex;
    }
  | {
      errorCode: typeof PERPS_ERROR_CODES.DEPOSIT_MINIMUM_AMOUNT;
      /** Minimum deposit in human-readable USDC, for localized error copy. */
      minimumAmountUsdc: string;
    };
