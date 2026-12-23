import type { Hex } from '@metamask/byte-utils';

import type { MoneyAccountUpgradeControllerMessenger } from '../MoneyAccountUpgradeController.js';
import type { UpgradeConfig } from '../types.js';

/**
 * Context supplied to each step when it is run.
 */
export type StepContext = {
  messenger: MoneyAccountUpgradeControllerMessenger;
  address: Hex;
  /**
   * The current address of the Money Account that `address` succeeds. Only
   * set when upgrading a successor, in which case the address is linked to
   * it as part of the upgrade.
   */
  predecessorAddress?: Hex;
  /**
   * The address the Money Account at `address` is expected to migrate to.
   * Only set when registering migration intents, which are only signed when
   * CHOMP reports this same successor.
   */
  successorAddress?: Hex;
  chainId: Hex;
  allowedCalldataEnforcer: Hex;
  allowedTargetsEnforcer: Hex;
  boringVaultAddress: Hex;
  delegateAddress: Hex;
  delegatorImplAddress: Hex;
  erc20TransferAmountEnforcer: Hex;
  musdTokenAddress: Hex;
  premiumVault?: UpgradeConfig['premiumVault'];
  redeemerEnforcer: Hex;
  valueLteEnforcer: Hex;
  vedaVaultAdapterAddress: Hex;
};

/**
 * The outcome of running a single step in the Money Account upgrade sequence.
 *
 * - `'already-done'` — the step's remote check determined that no work was
 *   required; no action was taken.
 * - `'completed'` — the step performed its action and is now done.
 */
export type StepResult = 'already-done' | 'completed';

/**
 * A single step in the Money Account upgrade sequence.
 *
 * Each step is responsible for checking whether its action has already been
 * applied (returning `'already-done'` if so) and otherwise performing the
 * action and returning `'completed'`.
 */
export type Step = {
  name: string;
  run: (context: StepContext) => Promise<StepResult>;
};
