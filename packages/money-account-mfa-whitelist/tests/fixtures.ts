import { bytesToHex, stringToBytes } from '@metamask/byte-utils';
import type { Hex } from '@metamask/byte-utils';
import { DelegationController } from '@metamask/delegation-controller';
import type { DelegationControllerMessenger } from '@metamask/delegation-controller';
import {
  ANY_BENEFICIARY,
  ROOT_AUTHORITY,
  createAllowedCalldataTerms,
  createERC20TokenPeriodTransferTerms,
  createERC20TransferAmountTerms,
  createExactExecutionBatchTerms,
  createExactExecutionTerms,
  createLimitedCallsTerms,
  createRedeemerTerms,
  createTimestampTerms,
  createValueLteTerms,
} from '@metamask/delegation-core';
import { DELEGATOR_CONTRACTS } from '@metamask/delegation-deployments';
import { Messenger, MOCK_ANY_NAMESPACE } from '@metamask/messenger';
import type {
  MessengerActions,
  MessengerEvents,
  MockAnyNamespace,
} from '@metamask/messenger';
import { TELLER_ABI } from '@metamask/money-account-utils';
import { generateEIP7702BatchTransaction } from '@metamask/transaction-controller';
import {
  Interface,
  TypedDataEncoder,
  getBytes,
  hashAuthorization,
  hashMessage,
} from 'ethers';
import type { TypedDataField } from 'ethers';
import { vi } from 'vitest';

import type {
  DelegationFrameworkContracts,
  MfaWhitelistConfig,
  MoneyAccountSignatureRequest,
} from '../src/types.js';

export const CHAIN_ID: Hex = '0x8f';

const MONAD_CONTRACTS = DELEGATOR_CONTRACTS['1.3.0'][143] as Record<
  keyof DelegationFrameworkContracts,
  Hex
>;

export const CONTRACTS: DelegationFrameworkContracts = {
  AllowedCalldataEnforcer: MONAD_CONTRACTS.AllowedCalldataEnforcer,
  DelegationManager: MONAD_CONTRACTS.DelegationManager,
  EIP7702StatelessDeleGatorImpl: MONAD_CONTRACTS.EIP7702StatelessDeleGatorImpl,
  ERC20PeriodTransferEnforcer: MONAD_CONTRACTS.ERC20PeriodTransferEnforcer,
  ERC20TransferAmountEnforcer: MONAD_CONTRACTS.ERC20TransferAmountEnforcer,
  ExactExecutionBatchEnforcer: MONAD_CONTRACTS.ExactExecutionBatchEnforcer,
  ExactExecutionEnforcer: MONAD_CONTRACTS.ExactExecutionEnforcer,
  LimitedCallsEnforcer: MONAD_CONTRACTS.LimitedCallsEnforcer,
  RedeemerEnforcer: MONAD_CONTRACTS.RedeemerEnforcer,
  TimestampEnforcer: MONAD_CONTRACTS.TimestampEnforcer,
  ValueLteEnforcer: MONAD_CONTRACTS.ValueLteEnforcer,
};

export const MONEY_ACCOUNT: Hex = '0x1111111111111111111111111111111111111111';
export const RECIPIENT: Hex = '0x2222222222222222222222222222222222222222';
export const MUSD: Hex = '0xacA92E438df0B2401fF60dA7E4337B687a2435DA';
export const CHOMP_DELEGATE: Hex = '0x3333333333333333333333333333333333333333';

export const VAULT = {
  boringVault: '0x4444444444444444444444444444444444444444',
  tellerAddress: '0x5555555555555555555555555555555555555555',
  vedaVaultAdapterAddress: '0x6666666666666666666666666666666666666666',
} as const;

export const PREMIUM_VAULT = {
  boringVault: '0x7777777777777777777777777777777777777777',
  tellerAddress: '0x8888888888888888888888888888888888888888',
  vedaVaultAdapterAddress: '0x9999999999999999999999999999999999999999',
} as const;

export const SUBSCRIPTION_TREASURY: Hex =
  '0xaAaAaAaaAaAaAaaAaAAAAAAAAaaaAaAaAaaAaaAa';

export const MONTHLY_PERIOD = 28 * 24 * 60 * 60;

export const YEARLY_PERIOD = 365 * 24 * 60 * 60;

export const SUBSCRIPTION = {
  tokenAddress: PREMIUM_VAULT.boringVault,
  treasuryAddress: SUBSCRIPTION_TREASURY,
  maxMonthlyAmount: '10000000',
  maxYearlyAmount: '100000000',
} as const;

export const CARD_SIGN_IN_DOMAIN = 'link.metamask.io';

export const CHOMP_SIGN_IN_DOMAIN = 'chomp.example.com';

export const NOW = Date.parse('2026-10-09T12:00:00.000Z');

export const CONFIG: MfaWhitelistConfig = {
  chainId: CHAIN_ID,
  contracts: CONTRACTS,
  musdTokenAddress: MUSD,
  chompDelegateAddress: CHOMP_DELEGATE,
  vaults: [VAULT, PREMIUM_VAULT],
  cardSignInDomain: CARD_SIGN_IN_DOMAIN,
  chompSignInDomain: CHOMP_SIGN_IN_DOMAIN,
  subscription: SUBSCRIPTION,
};

export const MAX_UINT256 = 2n ** 256n - 1n;

export type Execution = { target: Hex; value: bigint; callData: Hex };

export type UnsignedDelegation = {
  delegate: Hex;
  delegator: Hex;
  authority: Hex;
  caveats: { enforcer: Hex; terms: Hex; args: Hex }[];
  salt: Hex;
};

/**
 * Encodes a string as hex-encoded UTF-8, as passed to `signPersonalMessage`.
 *
 * @param message - The message.
 * @returns The hex-encoded message.
 */
export function toHexMessage(message: string): Hex {
  return bytesToHex(stringToBytes(message));
}

/** A hash no test request hashes to. */
export const UNRELATED_HASH: Hex = `0x${'ab'.repeat(32)}`;

/**
 * Computes the hash a keyring signs for a request, using ethers as a
 * reference implementation independent of the package.
 *
 * @param request - The signature request.
 * @returns The hash, or {@link UNRELATED_HASH} if ethers can't hash the
 * request.
 */
export function hashRequest(request: MoneyAccountSignatureRequest): Hex {
  try {
    switch (request.method) {
      case 'signPersonalMessage':
        return hashMessage(getBytes(request.message)) as Hex;
      case 'signTypedData': {
        const { types, domain, message } = (
          typeof request.data === 'string'
            ? JSON.parse(request.data)
            : request.data
        ) as {
          types: Record<string, TypedDataField[]>;
          domain: Record<string, unknown>;
          message: Record<string, unknown>;
        };
        const { EIP712Domain: _, ...structTypes } = types;
        return TypedDataEncoder.hash(domain, structTypes, message) as Hex;
      }
      default: {
        const [chainId, address, nonce] = request.authorization;
        return hashAuthorization({ chainId, address, nonce }) as Hex;
      }
    }
  } catch {
    return UNRELATED_HASH;
  }
}

const ZERO: Hex = '0x0000000000000000000000000000000000000000';

const ERC20 = new Interface([
  'function approve(address spender, uint256 amount)',
  'function transfer(address to, uint256 amount)',
]);
const TELLER = new Interface(TELLER_ABI);

/**
 * Builds the vault deposit calls with the same ABI as
 * `buildMoneyAccountDepositBatch` in `@metamask/money-account-utils`.
 *
 * @param options - Options.
 * @param options.amount - The deposit amount.
 * @param options.vault - The vault.
 * @returns The approve and deposit calls.
 */
export function buildDepositCalls({
  amount = 1_000_000n,
  vault = VAULT,
}: {
  amount?: bigint;
  vault?: { boringVault: Hex; tellerAddress: Hex };
} = {}): Execution[] {
  return [
    {
      target: MUSD,
      value: 0n,
      callData: ERC20.encodeFunctionData('approve', [
        vault.boringVault,
        amount,
      ]) as Hex,
    },
    {
      target: vault.tellerAddress,
      value: 0n,
      callData: TELLER.encodeFunctionData('deposit', [
        MUSD,
        amount,
        (amount * 998n) / 1000n,
        ZERO,
      ]) as Hex,
    },
  ];
}

const EIP3009 = new Interface([
  'function receiveWithAuthorization(address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce, bytes signature)',
]);

/**
 * Builds the calls of a Rewards claim with the same ABI as Mobile's
 * `submitClaimVoucher`: the EIP-3009 voucher on mUSD, then the vault deposit.
 *
 * @param options - Options.
 * @param options.amount - The voucher and deposit amount.
 * @param options.to - The voucher recipient.
 * @returns The receive, approve and deposit calls.
 */
export function buildClaimCalls({
  amount = 1_000_000n,
  to = MONEY_ACCOUNT,
}: { amount?: bigint; to?: Hex } = {}): Execution[] {
  return [
    {
      target: MUSD,
      value: 0n,
      callData: EIP3009.encodeFunctionData('receiveWithAuthorization', [
        RECIPIENT,
        to,
        amount,
        0n,
        1_800_000_000n,
        `0x${'cd'.repeat(32)}`,
        `0x${'ef'.repeat(65)}`,
      ]) as Hex,
    },
    ...buildDepositCalls({ amount }),
  ];
}

/**
 * Builds the vault withdraw calls with the same ABI as
 * `buildMoneyAccountWithdrawBatch` in `@metamask/money-account-utils`.
 *
 * @param amount - The withdrawal amount.
 * @returns The withdraw and transfer calls.
 */
export function buildWithdrawCalls(amount = 1_000_000n): Execution[] {
  return [
    {
      target: VAULT.tellerAddress,
      value: 0n,
      callData: TELLER.encodeFunctionData('withdraw', [
        MUSD,
        amount,
        amount - 1n,
        MONEY_ACCOUNT,
      ]) as Hex,
    },
    {
      target: MUSD,
      value: 0n,
      callData: ERC20.encodeFunctionData('transfer', [
        RECIPIENT,
        amount,
      ]) as Hex,
    },
  ];
}

/**
 * Builds a single ERC-20 `approve` call, as Mobile's Card link and unlink
 * approvals are.
 *
 * @param token - The token.
 * @param spender - The spender.
 * @param amount - The allowance.
 * @returns The approve call.
 */
export function buildApproveCall(
  token: Hex,
  spender: Hex,
  amount: bigint,
): Execution {
  return {
    target: token,
    value: 0n,
    callData: ERC20.encodeFunctionData('approve', [spender, amount]) as Hex,
  };
}

/**
 * Wraps calls in the account's own ERC-7821 `execute()`, as
 * `Delegation7702PublishHook` signs them.
 *
 * @param calls - The calls.
 * @returns The single execution of `execute()`.
 */
export function wrapInExecute(calls: Execution[]): Execution {
  const { data } = generateEIP7702BatchTransaction(
    MONEY_ACCOUNT,
    calls.map(({ target, value, callData }) => ({
      to: target,
      value: `0x${value.toString(16)}`,
      data: callData,
    })),
  );
  return { target: MONEY_ACCOUNT, value: 0n, callData: data as Hex };
}

/**
 * Builds a single-use delegation pinning the given executions, as the
 * clients do for every Money Account transaction.
 *
 * @param executions - The executions to pin. One execution uses
 * `ExactExecution`, more use `ExactExecutionBatch`.
 * @param options - Options.
 * @param options.mobileOrder - Put the exact-execution caveat first, as
 * Mobile does, instead of `LimitedCalls` first, as the extension does.
 * @param options.deadline - Adds a `Timestamp` caveat after `LimitedCalls`
 * that expires at this Unix time, as the transaction controller does.
 * @param options.redeemers - Adds a `Redeemer` caveat after the deadline that
 * limits redemption to these addresses, as Mobile's gasless relay does.
 * @returns The unsigned delegation.
 */
export function buildSingleUseDelegation(
  executions: Execution[],
  {
    mobileOrder = false,
    deadline,
    redeemers,
  }: { mobileOrder?: boolean; deadline?: number; redeemers?: Hex[] } = {},
): UnsignedDelegation {
  const limitedCalls = {
    enforcer: CONTRACTS.LimitedCallsEnforcer,
    terms: createLimitedCallsTerms({ limit: 1 }),
    args: '0x' as Hex,
  };
  const exactExecution =
    executions.length > 1
      ? {
          enforcer: CONTRACTS.ExactExecutionBatchEnforcer,
          terms: createExactExecutionBatchTerms({ executions }),
          args: '0x' as Hex,
        }
      : {
          enforcer: CONTRACTS.ExactExecutionEnforcer,
          terms: createExactExecutionTerms({ execution: executions[0] }),
          args: '0x' as Hex,
        };

  return {
    delegate: ANY_BENEFICIARY,
    delegator: MONEY_ACCOUNT,
    authority: ROOT_AUTHORITY,
    caveats: [
      ...(mobileOrder ? [exactExecution] : []),
      limitedCalls,
      ...(deadline === undefined
        ? []
        : [
            {
              enforcer: CONTRACTS.TimestampEnforcer,
              terms: createTimestampTerms({
                afterThreshold: 0,
                beforeThreshold: deadline,
              }),
              args: '0x' as Hex,
            },
          ]),
      ...(redeemers === undefined
        ? []
        : [
            {
              enforcer: CONTRACTS.RedeemerEnforcer,
              terms: createRedeemerTerms({ redeemers }),
              args: '0x' as Hex,
            },
          ]),
      ...(mobileOrder ? [] : [exactExecution]),
    ],
    salt: `0x${'ab'.repeat(32)}`,
  };
}

/**
 * Builds a standing vault delegation, as `MoneyAccountUpgradeController`
 * does in its `build-delegation` step.
 *
 * @param options - Options.
 * @param options.tokenAddress - The token: mUSD or the vault share token.
 * @param options.redeemer - The vault adapter.
 * @returns The unsigned delegation.
 */
export function buildStandingDelegation({
  tokenAddress = MUSD,
  redeemer = VAULT.vedaVaultAdapterAddress,
}: { tokenAddress?: Hex; redeemer?: Hex } = {}): UnsignedDelegation {
  return {
    delegate: CHOMP_DELEGATE,
    delegator: MONEY_ACCOUNT,
    authority: ROOT_AUTHORITY,
    caveats: [
      {
        enforcer: CONTRACTS.ValueLteEnforcer,
        terms: createValueLteTerms({ maxValue: 0n }),
        args: '0x',
      },
      {
        enforcer: CONTRACTS.ERC20TransferAmountEnforcer,
        terms: createERC20TransferAmountTerms({
          tokenAddress,
          maxAmount: MAX_UINT256,
        }),
        args: '0x',
      },
      {
        enforcer: CONTRACTS.RedeemerEnforcer,
        terms: createRedeemerTerms({ redeemers: [redeemer] }),
        args: '0x',
      },
    ],
    salt: `0x${'cd'.repeat(32)}`,
  };
}

/**
 * Encodes the calldata prefix a subscription delegation allows: the ERC-20
 * `transfer` selector followed by the recipient, so only the amount is free.
 *
 * @param recipient - The transfer recipient.
 * @returns The calldata prefix.
 */
export function encodeTransferToPrefix(recipient: Hex): Hex {
  return `0xa9059cbb${recipient.slice(2).toLowerCase().padStart(64, '0')}`;
}

/**
 * Builds a Money Account Plus subscription delegation, as
 * `SubscriptionDelegationService` does, and as CHOMP requires for a
 * cash-subscription intent.
 *
 * @param options - Options.
 * @param options.tokenAddress - The token the subscription is paid in.
 * @param options.periodAmount - The most each period may transfer.
 * @param options.periodDuration - The period length in seconds.
 * @param options.recipient - The only recipient a transfer may go to.
 * @returns The unsigned delegation.
 */
export function buildSubscriptionDelegation({
  tokenAddress = SUBSCRIPTION.tokenAddress,
  periodAmount = BigInt(SUBSCRIPTION.maxMonthlyAmount),
  periodDuration = MONTHLY_PERIOD,
  recipient = SUBSCRIPTION_TREASURY,
}: {
  tokenAddress?: Hex;
  periodAmount?: bigint;
  periodDuration?: number;
  recipient?: Hex;
} = {}): UnsignedDelegation {
  return {
    delegate: CHOMP_DELEGATE,
    delegator: MONEY_ACCOUNT,
    authority: ROOT_AUTHORITY,
    caveats: [
      {
        enforcer: CONTRACTS.ERC20PeriodTransferEnforcer,
        terms: createERC20TokenPeriodTransferTerms({
          tokenAddress,
          periodAmount,
          periodDuration,
          startDate: Math.floor(NOW / 1000),
        }),
        args: '0x',
      },
      {
        enforcer: CONTRACTS.AllowedCalldataEnforcer,
        terms: createAllowedCalldataTerms({
          startIndex: 0,
          value: encodeTransferToPrefix(recipient),
        }),
        args: '0x',
      },
    ],
    salt: `0x${'ef'.repeat(32)}`,
  };
}

type RootMessenger = Messenger<
  MockAnyNamespace,
  MessengerActions<DelegationControllerMessenger>,
  MessengerEvents<DelegationControllerMessenger>
>;

/**
 * Runs a delegation through the real `DelegationController` and returns the
 * typed data it passes to `KeyringController:signTypedMessage`, i.e. what
 * the Money keyring is asked to sign.
 *
 * @param delegation - The unsigned delegation.
 * @returns The typed data.
 */
export async function getDelegationTypedData(
  delegation: UnsignedDelegation,
): Promise<Record<string, unknown>> {
  const rootMessenger: RootMessenger = new Messenger({
    namespace: MOCK_ANY_NAMESPACE,
  });
  const signTypedMessage = vi.fn().mockResolvedValue('0x');
  rootMessenger.registerActionHandler(
    'KeyringController:signTypedMessage',
    signTypedMessage,
  );

  const messenger: DelegationControllerMessenger = new Messenger({
    namespace: 'DelegationController',
    parent: rootMessenger,
  });
  rootMessenger.delegate({
    messenger,
    actions: ['KeyringController:signTypedMessage'],
  });

  const controller = new DelegationController({
    messenger,
    getDelegationEnvironment: (): DeleGatorEnvironment => ({
      DelegationManager: CONTRACTS.DelegationManager,
      EntryPoint: ZERO,
      SimpleFactory: ZERO,
      implementations: {},
      caveatEnforcers: {},
    }),
  });

  await controller.signDelegation({ delegation, chainId: CHAIN_ID });

  const [[messageParams]] = signTypedMessage.mock.calls as [
    [{ data: Record<string, unknown> }],
  ];
  return messageParams.data;
}

type DeleGatorEnvironment = ReturnType<
  ConstructorParameters<
    typeof DelegationController
  >[0]['getDelegationEnvironment']
>;
