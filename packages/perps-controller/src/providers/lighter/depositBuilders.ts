import { decode, encode } from '@metamask/abi-utils';
import { bytesToHex } from '@metamask/byte-utils';
import type { Hex } from '@metamask/byte-utils';
import { isHexAddress } from '@metamask/utils';

import {
  ARBITRUM_MAINNET_CAIP_CHAIN_ID,
  USDC_ARBITRUM_MAINNET_ADDRESS,
} from '../../constants/evmAssets.js';
import {
  ERC20_APPROVE_SELECTOR,
  LIGHTER_BRIDGE_CONFIG,
  LIGHTER_FIRST_DEPOSIT_CAP_PERCENT,
  LIGHTER_L1_DEPOSIT_SELECTOR,
  LIGHTER_L1_USDC_ASSET_INDEX,
  LIGHTER_PERPS_ROUTE_TYPE,
  LIGHTER_USDC_DECIMALS,
} from '../../constants/lighterConfig.js';
import { PERPS_ERROR_CODES } from '../../perpsErrorCodes.js';
import type {
  DepositDescriptorParams,
  GetMaxDepositAmountParams,
  GetMaxDepositAmountResult,
  IsDepositAccountCreationParams,
  IsDepositAccountCreationResult,
  PerpsDepositAmountUpdateResult,
  PerpsDepositDescriptor,
  PerpsEvmCall,
  PerpsWithdrawRequiredAssetDescriptor,
  UpdateDepositAmountParams,
  WithdrawRequiredAssetParams,
} from '../../types/depositBuilders.js';

type BridgeConfig =
  (typeof LIGHTER_BRIDGE_CONFIG)[keyof typeof LIGHTER_BRIDGE_CONFIG];

const APPROVE_TYPES = ['address', 'uint256'] as const;
const DEPOSIT_TYPES = ['address', 'uint16', 'uint8', 'uint256'] as const;
const UINT256_LIMIT = 2n ** 256n;
const PERCENT_DENOMINATOR = 100n;

/**
 * Parse and floor a USDC amount to the precision of the L1 collateral token.
 *
 * @param amount - The decimal amount in USDC.
 * @returns Base units, or null if the amount cannot be encoded.
 */
function parseUsdc(amount: string): bigint | null {
  const trimmed = amount.trim();
  if (!/^\d+(\.\d+)?$/u.test(trimmed)) {
    return null;
  }
  const [whole, fraction = ''] = trimmed.split('.');
  const baseUnits = BigInt(
    `${whole}${fraction.slice(0, LIGHTER_USDC_DECIMALS).padEnd(LIGHTER_USDC_DECIMALS, '0')}`,
  );
  return baseUnits < UINT256_LIMIT ? baseUnits : null;
}

/**
 * @param amount - Decimal USDC amount supplied by the confirmation.
 * @param config - Selected bridge's deposit policy.
 * @returns Executable deposit amount in base units, or null below the minimum or on invalid input.
 */
function parseDepositAmount(
  amount: string,
  config: BridgeConfig,
): bigint | null {
  const units = parseUsdc(amount);
  const minimum = parseUsdc(config.minDepositUsdc);
  return units !== null && minimum !== null && units >= minimum ? units : null;
}

/**
 * @param units - Integer amount in the token's smallest unit.
 * @returns An EVM quantity.
 */
function toQuantity(units: bigint): Hex {
  return `0x${units.toString(16)}`;
}

/**
 * @param bridge - Bridge allowed to spend this USDC.
 * @param amount - USDC allowance in base units.
 * @returns Encoded ERC-20 approval.
 */
function encodeApprove(bridge: Hex, amount: bigint): Hex {
  return `${ERC20_APPROVE_SELECTOR}${bytesToHex(encode(APPROVE_TYPES, [bridge, amount])).slice(2)}`;
}

/**
 * @param recipient - Wallet to credit.
 * @param amount - Deposit amount in base units.
 * @returns Encoded L1 Perps USDC deposit.
 */
function encodeDeposit(recipient: Hex, amount: bigint): Hex {
  return `${LIGHTER_L1_DEPOSIT_SELECTOR}${bytesToHex(encode(DEPOSIT_TYPES, [recipient, LIGHTER_L1_USDC_ASSET_INDEX, LIGHTER_PERPS_ROUTE_TYPE, amount])).slice(2)}`;
}

/**
 * @param call - Call from the confirmation.
 * @param config - Bridge for the routed network.
 * @returns Whether this is a call to that bridge's deposit function.
 */
function isBridgeDeposit(call: PerpsEvmCall, config: BridgeConfig): boolean {
  return (
    call.to.toLowerCase() === config.bridgeContract.toLowerCase() &&
    call.data.toLowerCase().startsWith(LIGHTER_L1_DEPOSIT_SELECTOR)
  );
}

/**
 * @param call - Call from the confirmation.
 * @param config - Bridge for the routed network.
 * @returns Whether this approves the bridge to spend the routed USDC.
 */
function isBridgeApproval(call: PerpsEvmCall, config: BridgeConfig): boolean {
  if (
    call.to.toLowerCase() !== config.usdcContract.toLowerCase() ||
    !call.data.toLowerCase().startsWith(ERC20_APPROVE_SELECTOR)
  ) {
    return false;
  }
  try {
    const [spender, allowance] = decode(
      APPROVE_TYPES,
      `0x${call.data.slice(ERC20_APPROVE_SELECTOR.length)}`,
    );
    // Compare the full encoding so malformed or noncanonical calls are not rewritten.
    return (
      spender.toLowerCase() === config.bridgeContract.toLowerCase() &&
      encodeApprove(config.bridgeContract, allowance).toLowerCase() ===
        call.data.toLowerCase()
    );
  } catch {
    return false;
  }
}

/**
 * @param params - Deposit request.
 * @param config - Bridge for the routed network.
 * @returns Calls and collateral needed for the deposit confirmation.
 */
export function buildLighterDepositDescriptor(
  params: DepositDescriptorParams,
  config: BridgeConfig,
): PerpsDepositDescriptor {
  const recipient = params.accountAddress.toLowerCase();
  if (!isHexAddress(recipient)) {
    throw new Error(PERPS_ERROR_CODES.INVALID_ADDRESS_FORMAT);
  }
  const { chainId, usdcContract, bridgeContract, assetId } = config;
  const input = params.amountUsdc.trim();
  if (input === '' || /^0+(\.0+)?$/u.test(input)) {
    return { kind: 'draft', chainId, calls: [] };
  }
  const amount = parseDepositAmount(input, config);
  if (amount === null) {
    throw new Error(PERPS_ERROR_CODES.DEPOSIT_AMOUNT_INVALID);
  }
  const requiredAsset = {
    address: usdcContract,
    amount: toQuantity(amount),
    standard: 'erc20',
  } as const;
  if (params.accountExists) {
    return {
      kind: 'existingAccount',
      chainId,
      calls: [],
      requiredAsset: { ...requiredAsset, assetId },
    };
  }
  return {
    kind: 'accountCreation',
    chainId,
    calls: [
      {
        to: usdcContract,
        data: encodeApprove(bridgeContract, amount),
        value: '0x0',
      },
      {
        to: bridgeContract,
        data: encodeDeposit(recipient, amount),
        value: '0x0',
      },
    ],
    requiredAsset,
  };
}

/**
 * @param params - Withdrawal request.
 * @param config - Bridge for the routed network.
 * @returns The venue collateral the client reserves for the withdrawal.
 */
export function buildLighterWithdrawRequiredAsset(
  params: WithdrawRequiredAssetParams,
  config: BridgeConfig,
): PerpsWithdrawRequiredAssetDescriptor {
  const tokenAddress = params.tokenAddress.toLowerCase();
  const confirmationToken = (
    [
      { address: config.usdcContract, chainId: config.chainId },
      {
        address: USDC_ARBITRUM_MAINNET_ADDRESS,
        chainId: ARBITRUM_MAINNET_CAIP_CHAIN_ID,
      },
    ] as const
  ).find(
    ({ address, chainId }) =>
      address.toLowerCase() === tokenAddress &&
      (chainId === config.chainId ||
        config.chainId === LIGHTER_BRIDGE_CONFIG.mainnet.chainId),
  );
  if (!confirmationToken) {
    throw new Error(PERPS_ERROR_CODES.WITHDRAW_ASSET_NOT_SUPPORTED);
  }
  const amount = parseUsdc(params.amountUsdc);
  if (amount === null) {
    throw new Error(PERPS_ERROR_CODES.WITHDRAW_AMOUNT_POSITIVE);
  }
  return {
    chainId: confirmationToken.chainId,
    requiredAsset: {
      address: confirmationToken.address,
      amount: toQuantity(amount),
      standard: 'erc20',
      assetId: config.assetId,
    },
  };
}

/**
 * @param params - Available collateral and registration status.
 * @param config - Selected bridge's deposit policy.
 * @returns Maximum deposit in base units, or the venue minimum if MAX cannot meet it.
 */
export function getLighterMaxDepositAmount(
  params: GetMaxDepositAmountParams,
  config: BridgeConfig,
): GetMaxDepositAmountResult {
  if (!/^0x[\da-f]+$/iu.test(params.availableBalance)) {
    throw new Error(PERPS_ERROR_CODES.DEPOSIT_AMOUNT_INVALID);
  }
  const available = BigInt(params.availableBalance);
  const minimum = parseUsdc(config.minDepositUsdc);
  if (available >= UINT256_LIMIT || minimum === null) {
    throw new Error(PERPS_ERROR_CODES.DEPOSIT_AMOUNT_INVALID);
  }
  const max = params.accountExists
    ? available
    : (available * LIGHTER_FIRST_DEPOSIT_CAP_PERCENT) / PERCENT_DENOMINATOR;
  if (max < minimum) {
    return {
      errorCode: PERPS_ERROR_CODES.DEPOSIT_MINIMUM_AMOUNT,
      minimumAmountUsdc: config.minDepositUsdc,
    };
  }
  return { amount: toQuantity(max) };
}

/**
 * Re-encode only the routed deposit and its preceding USDC approval. Do not
 * silently reuse old calldata when the input or matched confirmation is invalid.
 *
 * @param params - Confirmation calls, wallet, and the new USDC amount.
 * @param config - Bridge for the routed network.
 * @returns Indexed calldata changes or a result that explains why none apply.
 */
export function updateLighterDepositAmount(
  params: UpdateDepositAmountParams,
  config: BridgeConfig,
): PerpsDepositAmountUpdateResult {
  const { nestedCalls, accountAddress, descriptorKind } = params;
  if (descriptorKind === 'draft') {
    // A draft descriptor has no valid amount: rebuild it instead of
    // re-encoding (the empty call list would otherwise match as an
    // existing-account deposit).
    return { matched: false };
  }
  const depositIndex = nestedCalls.findIndex((call) =>
    isBridgeDeposit(call, config),
  );
  if (depositIndex === -1 && nestedCalls.length !== 0) {
    return { matched: false };
  }
  const sender = accountAddress?.toLowerCase();
  if (!isHexAddress(sender)) {
    return {
      matched: true,
      errorCode: PERPS_ERROR_CODES.INVALID_ADDRESS_FORMAT,
    };
  }
  const amount = parseDepositAmount(params.amountUsdc, config);
  if (amount === null) {
    return {
      matched: true,
      errorCode: PERPS_ERROR_CODES.DEPOSIT_AMOUNT_INVALID,
    };
  }
  if (depositIndex === -1) {
    return { matched: true, amount: toQuantity(amount), updates: [] }; // Existing-account deposit has no calls.
  }

  const invalid = {
    matched: true,
    errorCode: PERPS_ERROR_CODES.DEPOSIT_INVALID_CALLDATA,
  } as const;
  if (
    nestedCalls.some(
      (call, index) => index > depositIndex && isBridgeDeposit(call, config),
    )
  ) {
    return invalid;
  }
  const deposit = nestedCalls[depositIndex];
  try {
    const [decodedRecipient, asset, route, oldAmount] = decode(
      DEPOSIT_TYPES,
      `0x${deposit.data.slice(LIGHTER_L1_DEPOSIT_SELECTOR.length)}`,
    );
    const recipient = decodedRecipient.toLowerCase();
    if (
      !isHexAddress(recipient) ||
      recipient !== sender ||
      asset !== BigInt(LIGHTER_L1_USDC_ASSET_INDEX) ||
      route !== BigInt(LIGHTER_PERPS_ROUTE_TYPE) ||
      encodeDeposit(recipient, oldAmount).toLowerCase() !==
        deposit.data.toLowerCase()
    ) {
      return invalid;
    }
    const approvals = nestedCalls
      .map((call, index) => (isBridgeApproval(call, config) ? index : -1))
      .filter((index) => index !== -1);
    if (approvals.length > 1 || (approvals[0] ?? -1) > depositIndex) {
      return invalid;
    }
    return {
      matched: true,
      amount: toQuantity(amount),
      updates: [
        ...approvals.map((index) => ({
          nestedTransactionIndex: index,
          transactionData: encodeApprove(config.bridgeContract, amount),
        })),
        {
          nestedTransactionIndex: depositIndex,
          transactionData: encodeDeposit(recipient, amount),
        },
      ],
    };
  } catch {
    return invalid;
  }
}

/**
 * @param params - Confirmation calls.
 * @param config - Bridge for the routed network.
 * @returns Whether the confirmation calls the routed L1 deposit function.
 */
export function isLighterDepositAccountCreation(
  params: IsDepositAccountCreationParams,
  config: BridgeConfig,
): IsDepositAccountCreationResult {
  return {
    isDepositAccountCreation: params.nestedCalls.some((call) =>
      isBridgeDeposit(call, config),
    ),
  };
}
