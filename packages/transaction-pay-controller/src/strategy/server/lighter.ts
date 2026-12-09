import { successfulFetch } from '@metamask/controller-utils';
import type { CaipAssetType, Hex } from '@metamask/utils';
import { createModuleLogger } from '@metamask/utils';

import { PaymentOverride } from '../../constants.js';
import { projectLogger } from '../../logger.js';
import type { TransactionPayControllerMessenger } from '../../types.js';
import type {
  ServerLighterTransferStep,
  ServerQuote,
  ServerStep,
} from './types.js';

const log = createModuleLogger(projectLogger, 'lighter');

/**
 * Lighter API that lists the accounts owned by an L1 address.
 *
 * TEMPORARY: called directly until a perps-controller method resolves the
 * Lighter account index. Remove it with `getLighterAccountIndex`.
 */
const LIGHTER_ACCOUNTS_BY_L1_ADDRESS_URL =
  'https://mainnet.zklighter.elliot.ai/api/v1/accountsByL1Address';

/** `account_type` of the main Lighter account. Other types are sub-accounts. */
const LIGHTER_MAIN_ACCOUNT_TYPE = 0;

/** Namespace prefix of the CAIP-19 asset types of Lighter balances. */
const LIGHTER_ASSET_PREFIX = 'lighter:';

/** Decimals of USDC on Lighter. */
export const LIGHTER_USDC_DECIMALS = 6;

/**
 * CAIP-19 asset type of mainnet USDC, which stands in for the Lighter perps
 * balance where the quote request needs an EVM source: its chain and address
 * identify the source, and `AssetsController` prices it.
 */
export const LIGHTER_USDC_STAND_IN_ASSET_ID =
  'eip155:1/erc20:0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48' as CaipAssetType;
/**
 * Placeholder chain ID for the Lighter perps balance. Only used within the
 * quote request; the server strategy sends any Lighter asset as
 * `SERVER_LIGHTER_PERPS_USDC_ASSET`.
 */
export const SERVER_LIGHTER_CHAIN_ID = '0x53a' as Hex;

/**
 * Placeholder token address for the Lighter perps balance. Only used within the
 * quote request; the server strategy sends any Lighter asset as
 * `SERVER_LIGHTER_PERPS_USDC_ASSET`.
 */
export const SERVER_LIGHTER_PERPS_USDC_ADDRESS =
  '0x2200000000000000000000000000000000000000' as Hex;

type LighterAccountsByL1AddressResponse = {
  sub_accounts?: { account_type: number; index: number }[];
};

/** Values of a quote that identify a Lighter deposit or withdrawal. */
type LighterQuoteValues = {
  /** Payment override of the quote, if any. */
  paymentOverride?: PaymentOverride;

  /** CAIP-19 asset type of the source asset. */
  sourceAssetId?: string;

  /** CAIP-19 asset type declared for the target, if any. */
  targetAssetIdOverride?: string;
};

/**
 * Utilities for normalizing Lighter perps deposit requests.
 */
export class LighterNormalizer {
  /**
   * Checks if a quote targets Lighter perps, either through the
   * `perpsLighter` payment override or the Lighter asset the client declared
   * on the required asset. The latter leaves the payment override free, for
   * example for a Money Account.
   *
   * @param values - Values of the quote.
   * @param values.paymentOverride - Payment override of the quote, if any.
   * @param values.targetAssetIdOverride - CAIP-19 asset type declared for the
   * target, if any.
   * @returns Whether the quote is for Lighter perps.
   */
  static isLighterRequest({
    paymentOverride,
    targetAssetIdOverride,
  }: Pick<
    LighterQuoteValues,
    'paymentOverride' | 'targetAssetIdOverride'
  >): boolean {
    return (
      paymentOverride === PaymentOverride.PerpsLighter ||
      isLighterAsset(targetAssetIdOverride)
    );
  }

  /**
   * Gets the target of a Lighter perps deposit.
   *
   * Rewrites the target to use a placeholder asset that maps to the Lighter
   * perps USDC asset in the server strategy. The recipient is handled
   * separately in buildServerQuoteRequest.
   *
   * @param options - Options bag.
   * @param options.paymentOverride - Payment override of the quote, if any.
   * @param options.targetAssetIdOverride - CAIP-19 asset type declared for the
   * target, if any.
   * @param options.targetChainId - Chain ID of the target token.
   * @param options.targetTokenAddress - Address of the target token.
   * @returns The Lighter target, or the original target if not a Lighter
   * deposit.
   */
  static getLighterTarget({
    paymentOverride,
    targetAssetIdOverride,
    targetChainId,
    targetTokenAddress,
  }: Pick<LighterQuoteValues, 'paymentOverride' | 'targetAssetIdOverride'> & {
    targetChainId: Hex;
    targetTokenAddress: Hex;
  }): { targetChainId: Hex; targetTokenAddress: Hex } {
    if (
      !LighterNormalizer.isLighterRequest({
        paymentOverride,
        targetAssetIdOverride,
      })
    ) {
      return { targetChainId, targetTokenAddress };
    }

    return {
      targetChainId: SERVER_LIGHTER_CHAIN_ID,
      targetTokenAddress: SERVER_LIGHTER_PERPS_USDC_ADDRESS,
    };
  }
}

/**
 * Get the index of the main Lighter account owned by an L1 address.
 *
 * The intents API needs it as the recipient of a Lighter deposit.
 *
 * TEMPORARY: this calls the Lighter API directly. Replace it with a
 * perps-controller method that returns the Lighter account index, and remove
 * this function and `LIGHTER_ACCOUNTS_BY_L1_ADDRESS_URL`. Note that this picks
 * the account with `account_type` 0, while the Perps provider picks the lowest
 * index and checks it is a standard account owned by the wallet. The quote
 * sender must match the account `submitTransfer` signs for.
 *
 * @param l1Address - EVM address that owns the Lighter account.
 * @returns The account index, as a string.
 */
export async function getLighterAccountIndex(l1Address: Hex): Promise<string> {
  const response = await successfulFetch(
    `${LIGHTER_ACCOUNTS_BY_L1_ADDRESS_URL}?l1_address=${l1Address}`,
  );

  const { sub_accounts: subAccounts = [] } =
    (await response.json()) as LighterAccountsByL1AddressResponse;

  const mainAccount = subAccounts.find(
    ({ account_type: accountType }) =>
      accountType === LIGHTER_MAIN_ACCOUNT_TYPE,
  );

  if (!mainAccount) {
    throw new Error(`No Lighter account found for ${l1Address}`);
  }

  return String(mainAccount.index);
}

/**
 * Check if an asset is held on Lighter, such as the Lighter perps balance.
 *
 * @param assetId - CAIP-19 asset type.
 * @returns Whether the asset is on Lighter.
 */
export function isLighterAsset(assetId: string | undefined): boolean {
  return assetId?.startsWith(LIGHTER_ASSET_PREFIX) ?? false;
}

/**
 * Check if the source of a quote is a Lighter balance, as declared by the
 * client on the required asset.
 *
 * @param values - Values of the quote.
 * @param values.sourceAssetId - CAIP-19 asset type of the source asset.
 * @returns Whether the quote withdraws from Lighter.
 */
export function isLighterSourceRequest({
  sourceAssetId,
}: Pick<LighterQuoteValues, 'sourceAssetId'>): boolean {
  return isLighterAsset(sourceAssetId);
}

/** Changes a Lighter request makes to the server quote request. */
type LighterRequestOverrides = {
  /** Index of the Lighter account receiving a deposit. */
  recipient?: string;

  /** Index of the Lighter account a withdrawal debits. */
  sender?: string;
};

/**
 * Get the changes a Lighter deposit or withdrawal makes to the server quote
 * request, since Lighter identifies accounts by index rather than address.
 *
 * @param request - Values of the quote.
 * @param executionAccount - EVM address that owns the Lighter account.
 * @returns The overrides, or undefined if the request does not involve Lighter.
 */
export async function processLighterRequest(
  request: LighterQuoteValues,
  executionAccount: Hex,
): Promise<LighterRequestOverrides | undefined> {
  const isDeposit = LighterNormalizer.isLighterRequest(request);
  const isWithdraw = isLighterSourceRequest(request);

  if (!isDeposit && !isWithdraw) {
    return undefined;
  }

  const accountIndex = await getLighterAccountIndex(executionAccount);

  return {
    ...(isDeposit ? { recipient: accountIndex } : {}),
    ...(isWithdraw ? { sender: accountIndex } : {}),
  };
}

/**
 * Check if a server quote step is a Lighter transfer.
 *
 * @param step - Step of a server quote.
 * @returns Whether the step is a Lighter transfer.
 */
export function isLighterTransferStep(
  step: ServerStep,
): step is ServerLighterTransferStep {
  return step.type === 'lighterTransfer';
}

/**
 * Send the Lighter transfer steps of a quote, via the Perps controller.
 *
 * The transfers debit the Lighter account the quote was requested for, which
 * is the quote's sender.
 *
 * @param request - Request object.
 * @param request.eoa - Address that owns the Lighter account to debit.
 * @param request.messenger - Controller messenger.
 * @param request.quote - Server quote with the transfer steps.
 * @throws If a transfer fails, so the withdrawal stops before it is polled.
 */
export async function submitLighterSteps({
  eoa,
  messenger,
  quote,
}: {
  eoa: Hex;
  messenger: TransactionPayControllerMessenger;
  quote: ServerQuote;
}): Promise<void> {
  for (const { type: _type, ...transfer } of quote.steps.filter(
    isLighterTransferStep,
  )) {
    const result = await messenger.call(
      'PerpsController:submitLighterTransfer',
      {
        ...transfer,
        accountIndex: Number(quote.sender),
        eoa,
      },
    );

    if (!result.success) {
      throw new Error(result.error ?? 'Lighter transfer failed');
    }

    log('Lighter transfer submitted', { txHash: result.txHash });
  }
}
