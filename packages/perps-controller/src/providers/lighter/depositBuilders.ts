/**
 * Pure Lighter L1 deposit and withdraw protocol builders.
 *
 * All Lighter L1 protocol data construction lives here, owned by the Lighter
 * provider. The functions are pure: no network, WebSocket, or WASM signer
 * dependency. `PerpsController` forwards the provider's descriptors to
 * clients, which compose them with MetaMask transaction lifecycle concerns
 * (`TransactionType`, EIP-7702 batching, `networkClientId`, `origin`,
 * `ApprovalController` replacement).
 *
 * ABI encoding uses `@metamask/abi-utils` (following the existing ERC-20
 * transfer encoding in `utils/transferData.ts`); `viem` is never imported in
 * runtime source code.
 */

import { encode } from '@metamask/abi-utils';
import { bytesToHex, type Hex } from '@metamask/utils';

import {
  ERC20_APPROVE_SELECTOR,
  LIGHTER_BRIDGE_CONFIG,
  LIGHTER_FIRST_DEPOSIT_CAP_PERCENT,
  LIGHTER_L1_DEPOSIT_SELECTOR,
  LIGHTER_L1_USDC_ASSET_INDEX,
  LIGHTER_PERPS_ROUTE_TYPE,
  LIGHTER_USDC_ASSET_ID,
  LIGHTER_USDC_DECIMALS,
} from '../../constants/lighterConfig.js';
import type {
  LighterCalldataUpdate,
  LighterDepositAmountUpdateResult,
  LighterDepositDescriptor,
  LighterEvmCall,
  LighterNestedCall,
  LighterRequiredAsset,
  LighterWithdrawRequiredAssetDescriptor,
} from '../../types/lighterDepositBuilders.js';

export { LIGHTER_FIRST_DEPOSIT_CAP_PERCENT };

/** ZkLighter L1 bridge contract the deposit calls target (Ethereum mainnet). */
const L1_BRIDGE_CONTRACT =
  LIGHTER_BRIDGE_CONFIG.mainnet.bridgeContract as Hex;

/** Canonical Ethereum mainnet USDC contract. */
const MAINNET_USDC_CONTRACT =
  LIGHTER_BRIDGE_CONFIG.mainnet.usdcContract as Hex;

/** Chain the L1 bridge settles on (Ethereum mainnet, CAIP-2). */
const L1_CHAIN_ID = LIGHTER_BRIDGE_CONFIG.mainnet.chainId;

const DEPOSIT_FUNCTION_SIGNATURE = 'deposit(address,uint16,uint8,uint256)';
const APPROVE_FUNCTION_SIGNATURE = 'approve(address,uint256)';

/**
 * Encode the ZkLighter L1 `deposit(address,uint16,uint8,uint256)` calldata.
 * The L1 asset index (`3`) and perps route type (`0`) are distinct from the
 * L2 collateral index; encoding the L2 index here reverts on L1.
 *
 * @param accountAddress - Deposit recipient (the selected wallet).
 * @param amountBaseUnits - USDC amount in base units.
 * @returns Full calldata including the `0x8a857083` selector.
 */
export function encodeLighterL1Deposit(
  accountAddress: string,
  amountBaseUnits: string,
): Hex {
  const encoded = encode(
    ['address', 'uint16', 'uint8', 'uint256'],
    [accountAddress, LIGHTER_L1_USDC_ASSET_INDEX, LIGHTER_PERPS_ROUTE_TYPE, amountBaseUnits],
  );
  return (LIGHTER_L1_DEPOSIT_SELECTOR +
    bytesToHex(encoded).slice(2)) as Hex;
}

/**
 * Encode an ERC-20 `approve(address,uint256)` calldata for the L1 bridge.
 *
 * @param amountBaseUnits - USDC allowance in base units.
 * @returns Full calldata including the `0x095ea7b3` selector.
 */
export function encodeLighterL1Approve(amountBaseUnits: string): Hex {
  const encoded = encode(
    ['address', 'uint256'],
    [L1_BRIDGE_CONTRACT, amountBaseUnits],
  );
  return (ERC20_APPROVE_SELECTOR + bytesToHex(encoded).slice(2)) as Hex;
}

/**
 * Parse a human-readable USDC amount into base units, flooring extra
 * decimals. Invalid, negative, or non-numeric input returns `null` instead
 * of throwing, so transient user input never crashes an amount screen.
 *
 * @param amountUsdc - Human-readable USDC amount (for example `'12.5'`).
 * @returns Base-unit decimal string, or `null` when unparseable.
 */
export function parseLighterUsdcBaseUnits(amountUsdc: string): string | null {
  const trimmed = amountUsdc.trim();
  if (!/^\d+(\.\d+)?$/u.test(trimmed)) {
    return null;
  }
  const [whole, fraction = ''] = trimmed.split('.');
  const flooredFraction = fraction
    .slice(0, LIGHTER_USDC_DECIMALS)
    .padEnd(LIGHTER_USDC_DECIMALS, '0');
  const baseUnits = `${whole}${flooredFraction}`.replace(/^0+(?=\d)/u, '');
  return baseUnits === '' ? '0' : baseUnits;
}

/**
 * Convert a base-unit decimal string to `0x` hex.
 *
 * @param baseUnits - Decimal string of base units.
 * @returns Hex-quantity string.
 */
function amountToHex(baseUnits: string): Hex {
  return ('0x' + BigInt(baseUnits).toString(16)) as Hex;
}

/**
 * Whether the call targets the ZkLighter L1 deposit function.
 *
 * @param data - Calldata to inspect.
 * @returns True when the calldata begins with Lighter's L1 deposit selector.
 */
export function isLighterL1DepositData(data: string): boolean {
  return (
    typeof data === 'string' &&
    data.toLowerCase().startsWith(LIGHTER_L1_DEPOSIT_SELECTOR)
  );
}

/**
 * Build the deposit descriptor for a Lighter USDC deposit.
 *
 * @param params - The deposit request. `accountExists: false` returns the
 * `[approve, deposit]` account-creation pair; `true` returns an empty call
 * list and the required asset tagged with Lighter's CAIP-19 perps USDC
 * asset identifier.
 * @returns The pure descriptor the client submits.
 * @throws When the amount is not a valid non-negative human-readable USDC
 * value.
 */
export function buildLighterDepositDescriptor(params: {
  accountAddress: string;
  amountUsdc: string;
  accountExists: boolean;
}): LighterDepositDescriptor {
  const { accountAddress, accountExists } = params;
  const baseUnits = parseLighterUsdcBaseUnits(params.amountUsdc);
  if (baseUnits === null) {
    throw new Error(`Invalid Lighter deposit amount: ${params.amountUsdc}`);
  }
  const amountHex = amountToHex(baseUnits);
  if (accountExists) {
    return {
      kind: 'existingAccount',
      chainId: L1_CHAIN_ID,
      calls: [],
      requiredAsset: {
        address: MAINNET_USDC_CONTRACT,
        amount: amountHex,
        standard: 'erc20',
        assetId: LIGHTER_USDC_ASSET_ID,
      },
    };
  }
  const approve: LighterEvmCall = {
    to: MAINNET_USDC_CONTRACT,
    data: encodeLighterL1Approve(baseUnits),
    value: '0x0',
  };
  const deposit: LighterEvmCall = {
    to: L1_BRIDGE_CONTRACT,
    data: encodeLighterL1Deposit(accountAddress, baseUnits),
    value: '0x0',
  };
  return {
    kind: 'accountCreation',
    chainId: L1_CHAIN_ID,
    calls: [approve, deposit],
    requiredAsset: {
      address: MAINNET_USDC_CONTRACT,
      amount: amountHex,
      standard: 'erc20',
    },
  };
}

/**
 * Build the required-asset descriptor for a Lighter USDC withdrawal: Pay
 * treats the Lighter perps USDC balance as the source asset.
 *
 * @param params - The withdrawal request.
 * @returns The pure descriptor the client uses to reserve the asset.
 * @throws When the amount is not a valid non-negative human-readable USDC
 * value.
 */
export function buildLighterWithdrawRequiredAsset(params: {
  amountUsdc: string;
}): LighterWithdrawRequiredAssetDescriptor {
  const baseUnits = parseLighterUsdcBaseUnits(params.amountUsdc);
  if (baseUnits === null) {
    throw new Error(`Invalid Lighter withdraw amount: ${params.amountUsdc}`);
  }
  return {
    chainId: L1_CHAIN_ID,
    requiredAsset: {
      address: MAINNET_USDC_CONTRACT,
      amount: amountToHex(baseUnits),
      standard: 'erc20',
      assetId: LIGHTER_USDC_ASSET_ID,
    },
  };
}

/**
 * Re-encode a Lighter deposit confirmation's calldata for a new amount.
 *
 * Recognizes the confirmation by its nested calls carrying Lighter's L1
 * `deposit` selector. Both the `approve` (when present) and the `deposit`
 * call are rewritten at their original indices. A confirmation with no calls
 * (existing-account deposit) matches with an empty update list — only the
 * required asset changes. A non-Lighter confirmation, or one missing a valid
 * sender address, does not match so the generic token-transfer updater can
 * run instead. An invalid amount matches with an empty update list and never
 * throws.
 *
 * @param params - The confirmation state: sender address, the nested calls,
 * and the new human-readable USDC amount.
 * @returns Whether Lighter handling applied and the indexed calldata updates.
 */
export function updateLighterDepositAmount(params: {
  accountAddress?: string;
  amountUsdc: string;
  nestedCalls: readonly LighterNestedCall[];
}): LighterDepositAmountUpdateResult {
  const sender = params.accountAddress?.toLowerCase();
  if (!sender || !/^0x[0-9a-f]{40}$/u.test(sender)) {
    return { matched: false };
  }
  const depositIndex = params.nestedCalls.findIndex((call) =>
    isLighterL1DepositData(call.data),
  );
  if (depositIndex === -1) {
    // An existing-account deposit confirmation carries no calldata at all:
    // there is nothing to rewrite, only the required asset amount changes.
    // A non-Lighter confirmation has calls but no Lighter deposit call.
    if (params.nestedCalls.length === 0) {
      return { matched: true, updates: [] };
    }
    return { matched: false };
  }
  const baseUnits = parseLighterUsdcBaseUnits(params.amountUsdc);
  if (baseUnits === null) {
    return { matched: true, updates: [] };
  }
  const updates: LighterCalldataUpdate[] = [];
  const approveIndex = params.nestedCalls.findIndex((call) =>
    call.data.toLowerCase().startsWith(ERC20_APPROVE_SELECTOR),
  );
  if (approveIndex !== -1) {
    updates.push({
      nestedTransactionIndex: approveIndex,
      transactionData: encodeLighterL1Approve(baseUnits),
    });
  }
  updates.push({
    nestedTransactionIndex: depositIndex,
    transactionData: encodeLighterL1Deposit(sender, baseUnits),
  });
  return { matched: true, updates };
}

/**
 * Whether a confirmation's nested calls create a new Lighter account (an L1
 * deposit call), so clients can apply first-deposit rules without hardcoding
 * the selector.
 *
 * @param params - The confirmation's nested calls.
 * @returns Whether the calls carry a Lighter L1 deposit.
 */
export function isLighterDepositAccountCreation(params: {
  nestedCalls: readonly LighterNestedCall[];
}): { isDepositAccountCreation: boolean } {
  return {
    isDepositAccountCreation: params.nestedCalls.some((call) =>
      isLighterL1DepositData(call.data),
    ),
  };
}
