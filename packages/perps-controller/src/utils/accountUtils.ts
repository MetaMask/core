/**
 * Account utilities for Perps components
 * Handles account selection and EVM account filtering
 */
import type { InternalAccount } from '@metamask/keyring-internal-api';
import { isCaipAccountId, parseCaipAccountId } from '@metamask/utils';
import { BigNumber } from 'bignumber.js';

import { USDC_DECIMALS } from '../constants/hyperLiquidConfig.js';
import { CROSS_MARGIN_RATIO_THRESHOLDS } from '../constants/perpsConfig.js';
import { parseBigNumber } from '../internal/parseBigNumber.js';
import { PERPS_ERROR_CODES } from '../perpsErrorCodes.js';
import {
  hyperLiquidModeFoldsSpot,
  isHyperLiquidStandardMode,
} from '../types/hyperliquid-types.js';
import type {
  HyperLiquidAbstractionMode,
  SpotClearinghouseStateResponse,
} from '../types/hyperliquid-types.js';
import type {
  AccountState,
  CrossMarginSummary,
  PerpsInternalAccount,
  Position,
} from '../types/index.js';
import { aggregateAccountTotals } from './accountAggregation.js';
import { parseAssetName } from './hyperLiquidAdapter.js';
import { parseFiniteDecimal } from './stringParseUtils.js';

const EVM_ACCOUNT_TYPES = new Set(['eip155:eoa', 'eip155:erc4337']);

/**
 * Read the account address from a CAIP-10 account id.
 *
 * The value is validated, not split: a bare address or an id with extra
 * segments names no account, so it can never be mistaken for the selected
 * wallet because its last segment happens to match.
 *
 * @param accountId - Account id from a caller; may be malformed at runtime.
 * @returns The lowercased address, or undefined when the id is not CAIP-10.
 */
export function getCaipAccountAddress(accountId: string): string | undefined {
  if (!isCaipAccountId(accountId)) {
    return undefined;
  }
  return parseCaipAccountId(accountId).address.toLowerCase();
}

function isEvmAccountType(type: string): boolean {
  return EVM_ACCOUNT_TYPES.has(type);
}

export function findEvmAccount(
  accounts: (InternalAccount | PerpsInternalAccount)[],
): InternalAccount | PerpsInternalAccount | null {
  const evmAccount = accounts.find(
    (account) =>
      account && isEvmAccountType(account.type as InternalAccount['type']),
  );
  return evmAccount ?? null;
}

export function getEvmAccountFromAccountGroup(
  accounts: (InternalAccount | PerpsInternalAccount)[],
): { address: string } | undefined {
  const evmAccount = findEvmAccount(accounts);
  return evmAccount ? { address: evmAccount.address } : undefined;
}

export function getSelectedEvmAccount(
  accounts: (InternalAccount | PerpsInternalAccount)[],
): { address: string } | undefined {
  return getEvmAccountFromAccountGroup(accounts);
}

type SelectedEvmAccountMessenger = {
  call(
    actionType:
      | 'AccountsController:getSelectedAccount'
      | 'AccountTreeController:getAccountsFromSelectedAccountGroup',
  ): unknown;
};

function isAccountLike(
  value: unknown,
): value is InternalAccount | PerpsInternalAccount {
  const account = value as { address?: unknown; type?: unknown } | null;

  return (
    typeof value === 'object' &&
    value !== null &&
    typeof account?.address === 'string' &&
    account.address.length > 0 &&
    typeof account.type === 'string'
  );
}

export function getSelectedEvmAccountDetailsFromMessenger(
  messenger: SelectedEvmAccountMessenger,
): InternalAccount | PerpsInternalAccount | undefined {
  let legacyEvmAccount: InternalAccount | PerpsInternalAccount | undefined;
  try {
    const selectedAccount = messenger.call(
      'AccountsController:getSelectedAccount',
    );
    if (isAccountLike(selectedAccount)) {
      legacyEvmAccount = findEvmAccount([selectedAccount]) ?? undefined;
    }
  } catch {
    // Some clients expose only the account tree action.
  }

  try {
    const selectedAccountGroup = messenger.call(
      'AccountTreeController:getAccountsFromSelectedAccountGroup',
    );
    if (Array.isArray(selectedAccountGroup)) {
      const groupAccounts = selectedAccountGroup.filter(isAccountLike);
      if (groupAccounts.length > 0) {
        // The legacy action can return the last EVM wallet when a different
        // account group is selected. Keep it only if it belongs to this group.
        const legacyAddress = legacyEvmAccount?.address.toLowerCase();
        if (
          legacyAddress &&
          groupAccounts.some(
            ({ address }) => address.toLowerCase() === legacyAddress,
          )
        ) {
          return legacyEvmAccount;
        }
        return findEvmAccount(groupAccounts) ?? undefined;
      }
    }
  } catch {
    // Older clients and startup can use the legacy selection.
  }
  return legacyEvmAccount;
}

export function getSelectedEvmAccountFromMessenger(
  messenger: SelectedEvmAccountMessenger,
): { address: string } | undefined {
  const evmAccount = getSelectedEvmAccountDetailsFromMessenger(messenger);

  return evmAccount ? { address: evmAccount.address } : undefined;
}

export type ReturnOnEquityInput = {
  unrealizedPnl: string | number;
  returnOnEquity: string | number;
  /**
   * Margin the account uses. When given, it is the account's weight, so an
   * account with an RoE of 0 still counts. Without it the weight is derived
   * from PnL / RoE, which an RoE of 0 cannot give.
   */
  marginUsed?: string | number;
};

export function calculateWeightedReturnOnEquity(
  accounts: ReturnOnEquityInput[],
): string {
  if (accounts.length === 0) {
    return '0';
  }

  let totalWeightedROE = new BigNumber(0);
  let totalMarginUsed = new BigNumber(0);

  for (const account of accounts) {
    const unrealizedPnl =
      typeof account.unrealizedPnl === 'string'
        ? Number.parseFloat(account.unrealizedPnl)
        : account.unrealizedPnl;
    const returnOnEquity =
      typeof account.returnOnEquity === 'string'
        ? Number.parseFloat(account.returnOnEquity)
        : account.returnOnEquity;

    if (!Number.isFinite(unrealizedPnl) || !Number.isFinite(returnOnEquity)) {
      continue;
    }

    let marginUsed: number | null;
    if (account.marginUsed === undefined) {
      if (returnOnEquity === 0) {
        continue;
      }
      marginUsed = (unrealizedPnl / returnOnEquity) * 100;
    } else {
      marginUsed =
        typeof account.marginUsed === 'string'
          ? parseFiniteDecimal(account.marginUsed)
          : account.marginUsed;
    }

    if (
      marginUsed === null ||
      !Number.isFinite(marginUsed) ||
      marginUsed <= 0
    ) {
      continue;
    }

    totalWeightedROE = totalWeightedROE.plus(
      new BigNumber(returnOnEquity).times(marginUsed),
    );
    totalMarginUsed = totalMarginUsed.plus(marginUsed);
  }

  if (totalMarginUsed.isZero()) {
    return '0';
  }

  return totalWeightedROE.dividedBy(totalMarginUsed).toString();
}

// The release-branch balance bridge is USDC-only. Non-USDC spot assets must
// not inflate the balances shown or validated by withdraw/payment flows.
const SPOT_COLLATERAL_COINS = new Set<string>(['USDC']);

/**
 * Sums one field of the USDC spot balances.
 *
 * The default fails soft: a missing response or a non-finite amount counts as
 * zero so displayed balances still render. `{ strict: true }` returns
 * `undefined` instead. Collateral is the denominator of the account ratio, so
 * a guess would show a ratio the venue never reported. A response that lists
 * no USDC balance is a genuine `0` in both modes.
 *
 * @param spotState - Spot clearinghouse state.
 * @param field - The USDC amount to sum.
 * @param options.strict - Fail the sum when `balances` is not a list or a
 * USDC amount is missing or not finite.
 * @returns The USDC sum, or `undefined` in strict mode when the response
 * cannot be trusted.
 */
function getSpotCollateralAmount(
  spotState: SpotClearinghouseStateResponse | null | undefined,
  field: 'hold' | 'total',
  options: { strict: true },
): BigNumber | undefined;
function getSpotCollateralAmount(
  spotState: SpotClearinghouseStateResponse | null | undefined,
  field: 'hold' | 'total',
  options?: { strict?: false },
): BigNumber;
function getSpotCollateralAmount(
  spotState: SpotClearinghouseStateResponse | null | undefined,
  field: 'hold' | 'total',
  options?: { strict?: boolean },
): BigNumber | undefined {
  const strict = options?.strict === true;
  if (!spotState?.balances || !Array.isArray(spotState.balances)) {
    return strict ? undefined : new BigNumber(0);
  }

  let sum = new BigNumber(0);
  for (const balance of spotState.balances) {
    if (!balance?.coin || !SPOT_COLLATERAL_COINS.has(balance.coin)) {
      continue;
    }
    const raw: unknown = balance[field];
    if (strict) {
      if (raw === undefined || raw === null || raw === '') {
        return undefined;
      }
      const value = parseBigNumber(raw);
      if (!value.isFinite()) {
        return undefined;
      }
      sum = sum.plus(value);
      continue;
    }
    const value = parseBigNumber(raw ?? '0');
    if (value.isFinite()) {
      sum = sum.plus(value);
    }
  }
  return sum;
}

/**
 * Free spot USDC, `max(0, total − hold)`, counting USDC only.
 *
 * @param spotState - Spot clearinghouse state.
 * @param options.strict - See {@link getSpotCollateralAmount}.
 * @returns Free spot USDC, or `undefined` in strict mode when either amount
 * cannot be trusted.
 */
function getFreeSpotUsdc(
  spotState: SpotClearinghouseStateResponse | null | undefined,
  options: { strict: true },
): BigNumber | undefined;
function getFreeSpotUsdc(
  spotState: SpotClearinghouseStateResponse | null | undefined,
  options?: { strict?: false },
): BigNumber;
function getFreeSpotUsdc(
  spotState: SpotClearinghouseStateResponse | null | undefined,
  options?: { strict?: boolean },
): BigNumber | undefined {
  const total =
    options?.strict === true
      ? getSpotCollateralAmount(spotState, 'total', { strict: true })
      : getSpotCollateralAmount(spotState, 'total');
  const hold =
    options?.strict === true
      ? getSpotCollateralAmount(spotState, 'hold', { strict: true })
      : getSpotCollateralAmount(spotState, 'hold');
  if (total === undefined || hold === undefined) {
    return undefined;
  }
  return BigNumber.max(0, total.minus(hold));
}

export function getSpotBalance(
  spotState?: SpotClearinghouseStateResponse | null,
): number {
  return getSpotCollateralAmount(spotState, 'total').toNumber();
}

export function getSpotHold(
  spotState?: SpotClearinghouseStateResponse | null,
): number {
  return getSpotCollateralAmount(spotState, 'hold').toNumber();
}

/**
 * Spot USDC the venue counts as cross collateral.
 *
 * Unknown spot state or an unresolved abstraction mode stays `undefined`,
 * not `0`. A ratio computed from `0` treats a Unified account as Standard
 * and overstates how close it is to liquidation. This is deliberately
 * different from {@link hyperLiquidModeFoldsSpot}, which fail-closes an
 * unknown mode to "do not fold" so withdrawable funds are not over-reported.
 *
 * @param spotState - Spot clearinghouse state. `null` or omitted means it
 * has not been read yet.
 * @param abstractionMode - Resolved abstraction mode. `null` or omitted
 * means it has not been read yet.
 * @returns Canonical USDC decimal string: `'0'` when spot is not collateral
 * (Standard / `default`), or free spot USDC (`max(0, total − hold)`, USDC
 * only) for Unified and portfolio margin. `undefined` until both inputs
 * are known, and for Unified or portfolio margin when a USDC `total` or
 * `hold` is missing or not a finite number. A response that lists no USDC
 * balance is a genuine `'0'`.
 */
export function getCrossMarginSpotCollateral(
  spotState: SpotClearinghouseStateResponse | null | undefined,
  abstractionMode: HyperLiquidAbstractionMode | null | undefined,
): string | undefined {
  if (
    spotState === null ||
    spotState === undefined ||
    abstractionMode === null ||
    abstractionMode === undefined
  ) {
    return undefined;
  }
  if (!hyperLiquidModeFoldsSpot(abstractionMode)) {
    return '0';
  }
  const freeSpot = getFreeSpotUsdc(spotState, { strict: true });
  if (freeSpot === undefined) {
    return undefined;
  }
  return canonicalizeUsdc(freeSpot);
}

/**
 * Options controlling how `addSpotBalanceToAccountState` folds spot balance
 * into the three-field AccountState contract.
 */
export type AddSpotBalanceOptions = {
  /**
   * When `true`, spot is the account's single USDC ledger (HyperLiquid
   * Unified/Portfolio mode, where `withdraw3` draws from it): its USDC
   * `total` already includes every perps DEX's account value, so it becomes
   * `totalBalance`, and free spot USDC (`total − hold`) becomes
   * `spendableBalance` and `withdrawableBalance`. A spot read with no USDC
   * entry keeps the perps figures.
   *
   * When `false`, free spot contributes to `totalBalance` only; spendable
   * and withdrawable stay perps-only — appropriate for venues where spot
   * is a separate ledger the backend cannot auto-draw from (e.g. HL
   * Standard mode). The caller is responsible for translating
   * provider-specific state into this flag.
   *
   * Defaults to `false`. Omitting the flag does not mean the mode is
   * Standard: pass `abstractionMode` to publish `spotCollateral`.
   */
  foldIntoCollateral?: boolean;
  /**
   * Resolved abstraction mode used to publish `AccountState.spotCollateral`.
   * Pass `null` while the mode is unknown. Omit the property to leave any
   * existing `spotCollateral` untouched.
   *
   * Derive `foldIntoCollateral` from the same mode via
   * `hyperLiquidModeFoldsSpot`. The two answers differ when the mode is
   * unknown: folding stays off, and `spotCollateral` stays unset.
   */
  abstractionMode?: HyperLiquidAbstractionMode | null;
  /**
   * When folding, throw `ACCOUNT_STATE_FAILED` for a USDC entry whose
   * `total` or `hold` is missing or invalid, instead of keeping the perps
   * figures. On a Unified account the perps figures are not the balance, so
   * a strict read reports the account as unavailable.
   */
  rejectMalformedLedger?: boolean;
};

/**
 * Add spot USDC to the AccountState contract. Caller decides whether the
 * spot balance counts as perps collateral via `options.foldIntoCollateral`
 * — the util stays provider-agnostic.
 *
 * @param accountState - Base AccountState produced by a provider adapter.
 * @param spotState - Raw spot clearinghouse response (HL-shaped); null or missing means no spot balance and the balances are returned unchanged.
 * @param options - See {@link AddSpotBalanceOptions}.
 * @returns AccountState with spot added to `totalBalance` (Standard), or with all three balances taken from the spot ledger when `foldIntoCollateral` is true. When `abstractionMode` is passed, `spotCollateral` is the spot USDC that counts as cross collateral.
 */
export function addSpotBalanceToAccountState(
  accountState: AccountState,
  spotState?: SpotClearinghouseStateResponse | null,
  options?: AddSpotBalanceOptions,
): AccountState {
  // Fail-closed default: align with `hyperLiquidModeFoldsSpot(null) → false`.
  // A caller that omits `options` should NOT silently fold spot — that would
  // over-report withdrawable funds for Standard / default users.
  const foldIntoCollateral = options?.foldIntoCollateral ?? false;
  const publishesSpotCollateral =
    options !== undefined &&
    Object.prototype.hasOwnProperty.call(options, 'abstractionMode');
  const spotCollateral = publishesSpotCollateral
    ? getCrossMarginSpotCollateral(spotState, options?.abstractionMode)
    : undefined;
  const withSpotCollateral = (state: AccountState): AccountState => {
    if (!publishesSpotCollateral) {
      return state;
    }
    if (state.spotCollateral === spotCollateral) {
      return state;
    }
    if (spotCollateral === undefined) {
      const { spotCollateral: _removed, ...rest } = state;
      return rest;
    }
    return { ...state, spotCollateral };
  };

  const currentTotal = parseBigNumber(accountState.totalBalance);

  // Preserve sentinel totals (e.g. PERPS_CONSTANTS.FallbackDataDisplay '--')
  // rather than coercing them to NaN.
  if (!currentTotal.isFinite()) {
    return withSpotCollateral(accountState);
  }

  // Unified / portfolio margin keep one USDC ledger. Its spot `total` already
  // contains the account value of every perps DEX, cross and isolated, and
  // `hold` is every DEX's margin: on testnet the spot total equals both
  // `raw spot + Σ accountValue` and the account value hyperliquid.xyz shows.
  // So the ledger replaces the perps figures; adding them would count
  // unrealized PnL twice. Folding is gated strictly on the resolved
  // abstraction mode (callers' `foldIntoCollateral`). A read that lists no
  // USDC, or a missing or invalid USDC `total` or `hold`, keeps the perps
  // figures rather than reporting 0 or an unheld total; those figures are
  // perps-only, so a strict caller (`rejectMalformedLedger`) gets a throw
  // for a malformed entry instead.
  //
  // Standard / DEX-abstraction keep perps and spot apart: withdraw3 draws
  // only from the perps ledger, so spot adds to the total alone, net of the
  // USDC its open spot orders hold.
  let nextTotalValue = currentTotal;
  let freeSpot: BigNumber | undefined;
  if (foldIntoCollateral) {
    const ledgerTotal = getSpotCollateralAmount(spotState, 'total', {
      strict: true,
    });
    freeSpot = getFreeSpotUsdc(spotState, { strict: true });
    if (
      hasSpotCollateralBalance(spotState) &&
      ledgerTotal !== undefined &&
      freeSpot !== undefined
    ) {
      nextTotalValue = ledgerTotal;
    } else if (
      options?.rejectMalformedLedger === true &&
      hasSpotCollateralBalance(spotState)
    ) {
      throw new Error(PERPS_ERROR_CODES.ACCOUNT_STATE_FAILED);
    } else {
      freeSpot = undefined;
    }
  } else {
    nextTotalValue = currentTotal
      .plus(getSpotCollateralAmount(spotState, 'total'))
      .minus(getSpotCollateralAmount(spotState, 'hold'));
  }
  const nextSpendable = resolveFoldedBalance(
    accountState.spendableBalance,
    freeSpot,
  );
  const nextWithdrawable = resolveFoldedBalance(
    accountState.withdrawableBalance,
    freeSpot,
  );
  const nextTotal = canonicalizeUsdc(nextTotalValue);

  if (
    nextTotal === accountState.totalBalance &&
    nextSpendable === accountState.spendableBalance &&
    nextWithdrawable === accountState.withdrawableBalance
  ) {
    return withSpotCollateral(accountState);
  }

  return withSpotCollateral({
    ...accountState,
    totalBalance: nextTotal,
    spendableBalance: nextSpendable,
    withdrawableBalance: nextWithdrawable,
  });
}

/**
 * Whether a spot read lists a USDC balance.
 *
 * @param spotState - Spot clearinghouse state.
 * @returns True when `balances` holds a collateral coin entry.
 */
function hasSpotCollateralBalance(
  spotState: SpotClearinghouseStateResponse | null | undefined,
): boolean {
  return (
    Array.isArray(spotState?.balances) &&
    spotState.balances.some((balance) =>
      SPOT_COLLATERAL_COINS.has(balance?.coin),
    )
  );
}

function resolveFoldedBalance(
  currentRaw: string,
  freeSpot: BigNumber | undefined,
): string {
  const currentNumeric = parseBigNumber(currentRaw);
  if (!currentNumeric.isFinite()) {
    // Non-finite currentNumeric means the adapter passed a sentinel like
    // `PERPS_CONSTANTS.FallbackDataDisplay` ("--") during loading. Preserve
    // the sentinel rather than synthesising a numeric fold; the caller's
    // UI treats "--" as "loading" and would otherwise show a misleading
    // spot-only figure while the per-DEX perps fetch is still in flight.
    return currentRaw;
  }

  return canonicalizeUsdc(freeSpot ?? currentNumeric);
}

function canonicalizeUsdc(value: BigNumber): string {
  return value.decimalPlaces(USDC_DECIMALS, BigNumber.ROUND_DOWN).toFixed();
}

/**
 * Sum per-DEX cross-margin summaries. Undefined unless every state carries
 * one, so a partial sum never reads as the whole account.
 *
 * @param states - The per-DEX account states.
 * @returns The summed summary, or undefined.
 */
export function sumCrossMarginSummaries(
  states: AccountState[],
): CrossMarginSummary | undefined {
  const summaries = states
    .map((state) => state.crossMarginSummary)
    .filter((summary): summary is CrossMarginSummary => summary !== undefined);
  if (summaries.length === 0 || summaries.length !== states.length) {
    return undefined;
  }
  const sum = (field: keyof CrossMarginSummary): string =>
    summaries
      .reduce(
        (total, summary) => total.plus(parseBigNumber(summary[field])),
        new BigNumber(0),
      )
      .toFixed();
  return {
    accountValue: sum('accountValue'),
    maintenanceMargin: sum('maintenanceMargin'),
    marginUsed: sum('marginUsed'),
    notional: sum('notional'),
  };
}

/**
 * A {@link CrossMarginSummary} whose figures may already be numbers.
 */
export type CrossMarginSummaryInput = Record<
  keyof CrossMarginSummary,
  number | string
>;

/**
 * Account figures derived from the venue's cross margin. Each is undefined
 * while its inputs are unknown.
 */
export type PerpsAccountSummary = {
  /** Maintenance margin the cross positions require, in USD. */
  maintenanceMargin: number | undefined;
  /**
   * Cross maintenance margin over cross collateral (0.5 = 50%). Cross
   * positions are liquidated when it reaches 1.
   */
  accountRatio: number | undefined;
  /**
   * Cross notional as a multiple of total account equity, or of the cross
   * account value on a Standard account.
   */
  accountLeverage: number | undefined;
  /** Cross margin used over cross collateral (0.25 = 25%). */
  crossMarginUsage: number | undefined;
};

/**
 * Inputs to {@link calculateAccountSummary}.
 */
export type CalculateAccountSummaryParams = {
  /**
   * Total account equity in USD, isolated margin included
   * (`AccountState.totalBalance`).
   */
  totalEquity: number | string;
  /** The venue's cross margin figures; undefined until read. */
  crossMarginSummary: CrossMarginSummaryInput | undefined;
  /**
   * Spot USDC the venue counts as cross collateral (0 when it counts none);
   * undefined until read.
   */
  spotCollateral: number | string | undefined;
  /**
   * The venue account mode (`AccountState.accountMode`). Standard
   * (`disabled`, `default`) divides account leverage by the cross account
   * value, as Hyperliquid's Cross Account Leverage does; any other or an
   * unknown mode divides by total equity.
   */
  accountMode?: AccountState['accountMode'];
};

function toFiniteNumber(
  value: number | string | undefined,
): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  const parsed = typeof value === 'number' ? value : Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function share(
  part: number | undefined,
  whole: number | undefined,
): number | undefined {
  return part === undefined || whole === undefined || whole <= 0
    ? undefined
    : part / whole;
}

/**
 * The collateral the cross positions draw on: the cross account value plus
 * the spot USDC the venue counts as collateral.
 *
 * @param crossMarginSummary - The venue's cross margin figures.
 * @param spotCollateral - Spot USDC counted as cross collateral.
 * @returns The cross collateral in USD, or undefined until both are known.
 */
export function getCrossCollateral(
  crossMarginSummary: CrossMarginSummaryInput | undefined,
  spotCollateral: number | string | undefined,
): number | undefined {
  const accountValue = toFiniteNumber(crossMarginSummary?.accountValue);
  const spot = toFiniteNumber(spotCollateral);
  return accountValue === undefined || spot === undefined
    ? undefined
    : accountValue + spot;
}

/**
 * Derive the account summary from the venue's cross margin figures, matching
 * Hyperliquid: account leverage divides cross notional by total account
 * equity, isolated margin included (Unified, Portfolio Margin), or by the
 * cross account value on a Standard account; account ratio and cross margin
 * usage divide the cross maintenance margin and margin used by cross
 * collateral.
 *
 * @param params - The account inputs.
 * @param params.totalEquity - Total account equity in USD.
 * @param params.crossMarginSummary - The venue's cross margin figures.
 * @param params.spotCollateral - Spot USDC counted as cross collateral.
 * @param params.accountMode - The venue account mode, when known.
 * @returns The summary; a ratio is undefined while its inputs are unknown or
 * its denominator is not positive.
 */
export function calculateAccountSummary({
  totalEquity,
  crossMarginSummary,
  spotCollateral,
  accountMode,
}: CalculateAccountSummaryParams): PerpsAccountSummary {
  const isStandard = isHyperLiquidStandardMode(accountMode);
  const collateral = getCrossCollateral(crossMarginSummary, spotCollateral);
  const maintenanceMargin = toFiniteNumber(
    crossMarginSummary?.maintenanceMargin,
  );
  return {
    maintenanceMargin,
    accountRatio: share(maintenanceMargin, collateral),
    accountLeverage: share(
      toFiniteNumber(crossMarginSummary?.notional),
      isStandard
        ? toFiniteNumber(crossMarginSummary?.accountValue)
        : toFiniteNumber(totalEquity),
    ),
    crossMarginUsage: share(
      toFiniteNumber(crossMarginSummary?.marginUsed),
      collateral,
    ),
  };
}

/**
 * Aggregate multiple per-DEX AccountState objects into one by summing numeric
 * fields exactly. Collateral subtotals retain their full precision so spot
 * collateral can be added before the final USDC canonicalization.
 * ROE is recalculated as (totalUnrealizedPnl / totalMarginUsed) * 100.
 *
 * @param states - The array of per-DEX account states to aggregate.
 * @returns The combined account state with summed balances and recalculated ROE.
 * @throws `ACCOUNT_STATE_FAILED` when `states` is empty.
 */
export function aggregateAccountStates(states: AccountState[]): AccountState {
  if (states.length === 0) {
    // No account answered: the state is unknown. A '--' placeholder in
    // numeric fields parses as NaN downstream.
    throw new Error(PERPS_ERROR_CODES.ACCOUNT_STATE_FAILED);
  }

  const aggregated: AccountState = {
    ...(states.length === 1 ? states[0] : {}),
    ...aggregateAccountTotals(states),
  };

  const crossMarginSummary = sumCrossMarginSummaries(states);
  if (crossMarginSummary) {
    aggregated.crossMarginSummary = crossMarginSummary;
  }

  return aggregated;
}

/** Severity of a cross-margin ratio. */
export type CrossMarginRatioTone = 'safe' | 'warning' | 'danger';

/**
 * Severity of a cross-margin ratio against `CROSS_MARGIN_RATIO_THRESHOLDS`.
 *
 * @param ratio - `PerpsAccountSummary.accountRatio` (0.5 = 50%).
 * @returns `safe` below the warning level, `warning` up to and including the
 * danger level, `danger` above it, or undefined for a missing ratio.
 */
export function getCrossMarginRatioTone(
  ratio: number | undefined,
): CrossMarginRatioTone | undefined {
  if (ratio === undefined || !Number.isFinite(ratio)) {
    return undefined;
  }
  if (ratio < CROSS_MARGIN_RATIO_THRESHOLDS.Warning) {
    return 'safe';
  }
  return ratio <= CROSS_MARGIN_RATIO_THRESHOLDS.Danger ? 'warning' : 'danger';
}

/**
 * Balance one order in `symbol` can draw on, for sizing its Max.
 *
 * `spendableBalance` sums every HyperLiquid DEX. A Standard account keeps a
 * separate ledger per DEX, and an order only reaches part of that sum: a
 * main-DEX order uses main-DEX collateral, and a HIP-3 order uses its own DEX
 * plus what the provider auto-transfers in from one other DEX. Unified and
 * portfolio-margin accounts share collateral across DEXs, so the sum stands.
 *
 * On a Standard account, adding to a HIP-3 position makes the provider budget
 * margin for the whole position before transferring, which a balance cannot
 * size, so the balance is unknown while `symbol` has an open position.
 *
 * @param params - Account state, market and open positions.
 * @param params.accountState - Account state from `getAccountState` or the
 * account stream.
 * @param params.symbol - Market symbol, e.g. `BTC` or `xyz:TSLA`.
 * @param params.positions - The account's open positions on the same venue.
 * @returns `spendableBalance` in USD, undefined when it is unknown: a Standard
 * account state has no per-DEX breakdown (such as the standalone
 * `getAccountState` read), the market's DEX balance is missing, or a Standard
 * account holds a position in the HIP-3 market.
 */
export function getSpendableBalanceForMarket(params: {
  accountState: Pick<
    AccountState,
    | 'spendableBalance'
    | 'accountMode'
    | 'subAccountBreakdown'
    | 'unavailableSubAccounts'
  >;
  symbol: string;
  positions: readonly Pick<Position, 'symbol'>[];
}): { spendableBalance: number | undefined } {
  const { accountState, symbol, positions } = params;
  const breakdown = accountState.subAccountBreakdown;
  if (!isHyperLiquidStandardMode(accountState.accountMode)) {
    return {
      spendableBalance:
        parseFiniteDecimal(accountState.spendableBalance) ?? undefined,
    };
  }
  // A Standard account read without a per-DEX breakdown (the standalone
  // aggregate) cannot say what one DEX holds.
  if (!breakdown) {
    return { spendableBalance: undefined };
  }

  const dex = parseAssetName(symbol).dex ?? '';
  // `getAccountState` keys the main DEX `''`; the account stream keys it `main`.
  const targetKeys = dex === '' ? ['', 'main'] : [dex];
  const targetKey = targetKeys.find((key) => breakdown[key] !== undefined);
  const target =
    targetKey === undefined
      ? null
      : parseFiniteDecimal(breakdown[targetKey]?.spendableBalance);
  if (
    target === null ||
    accountState.unavailableSubAccounts?.some((key) => targetKeys.includes(key))
  ) {
    return { spendableBalance: undefined };
  }
  if (dex === '') {
    return { spendableBalance: target };
  }
  if (positions.some((position) => position.symbol === symbol)) {
    return { spendableBalance: undefined };
  }

  // Auto-transfer funds a HIP-3 order from a single source DEX. A DEX whose
  // balance is unknown cannot be a source, so it is left out.
  const otherDexBalances = Object.entries(breakdown)
    .filter(([key]) => !targetKeys.includes(key))
    .map(([, entry]) => parseFiniteDecimal(entry.spendableBalance))
    .filter((balance): balance is number => balance !== null);
  return { spendableBalance: target + Math.max(0, ...otherDexBalances) };
}
