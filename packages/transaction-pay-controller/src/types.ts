import type {
  AccountTreeControllerGetAccountContextAction,
  AccountTreeControllerGetAccountGroupObjectAction,
  AccountTreeControllerGetStateAction,
} from '@metamask/account-tree-controller';
import type { AccountsControllerGetStateAction } from '@metamask/accounts-controller';
import type {
  AssetsControllerGetStateAction,
  AssetsControllerStateChangeEvent,
} from '@metamask/assets-controller';
import type { ControllerStateChangeEvent } from '@metamask/base-controller';
import type { ControllerGetStateAction } from '@metamask/base-controller';
import type { Hex } from '@metamask/byte-utils';
import type { GetGasFeeState } from '@metamask/gas-fee-controller';
import type {
  KeyringControllerGetStateAction,
  KeyringControllerSignTypedMessageAction,
  KeyringControllerUnlockEvent,
} from '@metamask/keyring-controller';
import type { Messenger } from '@metamask/messenger';
import type {
  NetworkControllerFindNetworkClientIdByChainIdAction,
  NetworkControllerGetStateAction,
} from '@metamask/network-controller';
import type { NetworkControllerGetNetworkClientByIdAction } from '@metamask/network-controller';
import type { NetworkControllerGetNetworkConfigurationByChainIdAction } from '@metamask/network-controller';
import type { PerpsControllerSubmitLighterTransferAction } from '@metamask/perps-controller';
import type { Quote as RampsQuote } from '@metamask/ramps-controller';
import type {
  RampsControllerGetOrderAction,
  RampsControllerGetQuoteWithFeesAction,
  RampsControllerGetStateAction,
} from '@metamask/ramps-controller';
import type { RemoteFeatureFlagControllerGetStateAction } from '@metamask/remote-feature-flag-controller';
import type { SentinelApiServiceActions } from '@metamask/sentinel-api-service';
import type {
  AuthorizationList,
  TransactionControllerAddTransactionBatchAction,
  TransactionControllerEstimateGasAction,
  TransactionControllerEstimateGasBatchAction,
  TransactionControllerUnapprovedTransactionAddedEvent,
} from '@metamask/transaction-controller';
import type {
  BatchTransaction,
  BatchTransactionParams,
  TransactionControllerAddTransactionAction,
  TransactionControllerFailTransactionAction,
  TransactionControllerFinalizeResumedTransactionAction,
  TransactionControllerGetGasFeeTokensAction,
  TransactionControllerGetStateAction,
  TransactionControllerStateChangeEvent,
  TransactionControllerUpdateTransactionAction,
  TransactionMeta,
} from '@metamask/transaction-controller';
import type { Json } from '@metamask/type-utils';
import type {
  CaipAccountId,
  CaipAssetType,
  CaipChainId,
} from '@metamask/utils';
import type { Draft } from 'immer';

import type {
  CONTROLLER_NAME,
  PaymentOverride,
  TransactionPayClientId,
  TransactionPayStrategy,
} from './constants.js';
import type { TransactionPayControllerMethodActions } from './TransactionPayController-method-action-types.js';

export type AllowedActions =
  | AccountTreeControllerGetAccountContextAction
  | AccountTreeControllerGetAccountGroupObjectAction
  | AccountTreeControllerGetStateAction
  | AccountsControllerGetStateAction
  | AssetsControllerGetStateAction
  | GetGasFeeState
  | KeyringControllerGetStateAction
  | KeyringControllerSignTypedMessageAction
  | NetworkControllerFindNetworkClientIdByChainIdAction
  | NetworkControllerGetNetworkClientByIdAction
  | NetworkControllerGetNetworkConfigurationByChainIdAction
  | NetworkControllerGetStateAction
  | PerpsControllerSubmitLighterTransferAction
  | RampsControllerGetOrderAction
  | RampsControllerGetQuoteWithFeesAction
  | RampsControllerGetStateAction
  | RemoteFeatureFlagControllerGetStateAction
  | SentinelApiServiceActions
  | TransactionControllerAddTransactionAction
  | TransactionControllerAddTransactionBatchAction
  | TransactionControllerEstimateGasAction
  | TransactionControllerEstimateGasBatchAction
  | TransactionControllerFailTransactionAction
  | TransactionControllerFinalizeResumedTransactionAction
  | TransactionControllerGetGasFeeTokensAction
  | TransactionControllerGetStateAction
  | TransactionControllerUpdateTransactionAction;

export type AllowedEvents =
  | AssetsControllerStateChangeEvent
  | KeyringControllerUnlockEvent
  | TransactionControllerStateChangeEvent
  | TransactionControllerUnapprovedTransactionAddedEvent;

export type TransactionPayControllerGetStateAction = ControllerGetStateAction<
  typeof CONTROLLER_NAME,
  TransactionPayControllerState
>;

/** Configurable properties of a transaction. */
export type TransactionConfig = {
  /**
   * Optional ID of an `InternalAccount` to override the default account used
   * by the transaction.
   * When `isPostQuote` is true, used as the recipient of the MM Pay transfer.
   * When `isPostQuote` is false, it provides the funds and pays for gas.
   *
   * An EVM account overrides the EVM account. The account holding a non-EVM
   * payment token is the override account when it supports the payment token
   * chain, otherwise the account in the same account group as the override
   * account, or as the transaction account, that supports that chain.
   */
  accountOverride?: string;

  /**
   * Whether the target transaction (or `paymentOverride` batch) is executed
   * atomically with the Relay quote. Defaults to `true` (embedded in the quote
   * and executed by the Relay solver). When `false`, Pay does not embed the
   * target/override calls in the quote; the quote only bridges the required
   * asset to `recipient`, and the calls are submitted separately after Relay
   * completion. Used by flows whose second-leg amount is only known after
   * Relay settles (EXACT_INPUT max flows) or that require the second leg to
   * originate from a different signer than the Relay solver.
   * For max deposits enabled by `payStrategies.relay.atomicMaxEnabled`, this
   * is a subsidy hint: atomic quotes are retried non-atomically if not
   * subsidized, and subsidized non-atomic quotes are upgraded to atomic.
   */
  atomic?: boolean;

  /**
   * Whether the source of funds is HyperLiquid (HyperCore).
   * When true, the Relay strategy uses the HyperLiquid 2-step withdrawal
   * flow: (1) authorize nonce-mapping, (2) sendAsset to Relay solver.
   */
  isHyperliquidSource?: boolean;

  /** Whether the source of funds is a Polymarket deposit wallet. */
  isPolymarketDepositWallet?: boolean;

  /**
   * Whether the recipient must receive exactly the required amount, with any
   * swap surplus kept by the provider rather than sent to the recipient.
   * Distinct from an `EXACT_OUTPUT` trade type, which only guarantees a
   * minimum. Quotes are priced as an exact output, and only the server and
   * relay strategies support it. Not supported with `isMaxAmount` or
   * `atomic: false`. Submission fails if the settlement hash is unknown.
   * Ignored for post-quote transactions.
   */
  isTrueExactOutput?: boolean;

  /** Whether the user has selected the maximum amount. */
  isMaxAmount?: boolean;

  /**
   * Whether this is a post-quote transaction.
   * When true, the paymentToken represents the destination token,
   * and the quote source is derived from the transaction's output token.
   */
  isPostQuote?: boolean;

  /** Overrides the payment source for the transaction. */
  paymentOverride?: PaymentOverride;

  /** When true, a quote is always fetched even when the source and target tokens are identical. */
  isQuoteRequired?: boolean;

  /**
   * Optional address to receive refunds if the quote provider transaction fails.
   * When set, overrides the default refund recipient (EOA) in the quote
   * request. Use this for post-quote flows where the user's funds originate
   * from a smart contract account (e.g. Predict Safe proxy) so that refunds
   * go back to that account rather than the EOA.
   */
  refundTo?: Hex;
};

/** Callback to update transaction config. */
export type TransactionConfigCallback = (config: TransactionConfig) => void;

/** Request passed to {@link GetPaymentOverrideDataCallback}. */
export type GetPaymentOverrideDataRequest = {
  /** Amount of the source token in human-readable format. */
  amount: string;

  /** Metadata of the original transaction. */
  transaction: TransactionMeta;

  /** Pay-controller state for the transaction. */
  transactionData: TransactionData;
};

/** Response returned by {@link GetPaymentOverrideDataCallback}. */
export type GetPaymentOverrideDataResponse = {
  /** Batch transaction params to prepend to the submit batch. */
  calls: BatchTransactionParams[];

  /** Optional recipient address for the funding token transfer. */
  recipient?: Hex;

  /** Optional EIP-7702 authorization list from delegation. */
  authorizationList?: AuthorizationList;
};

/**
 * Callback invoked during submit when `paymentOverride` is defined.
 * Returns batch transaction params to prepend to the submit batch.
 */
export type GetPaymentOverrideDataCallback = (
  request: GetPaymentOverrideDataRequest,
) => Promise<GetPaymentOverrideDataResponse>;

export type GetAmountDataRequest = {
  /** Raw token amount (atomic units) to encode into calldata. */
  amount: string;

  /**
   * True only when called from the non-atomic second leg with the settled
   * amount, after funds landed on the account that submits the calls.
   */
  secondLeg?: boolean;

  /** Metadata of the transaction whose nested calls need updating. */
  transaction: TransactionMeta;
};

export type GetAmountDataResponse = {
  /** Per-nested-call data updates; empty when no update is needed. */
  updates: {
    nestedTransactionIndex: number;
    data: Hex;
    /** New target for the call. Only applied by the non-atomic second leg. */
    to?: Hex;
  }[];
};

/**
 * Optional callback that re-encodes nested transaction calldata for a given
 * token amount. Used by transaction types with non-standard nested data
 * (e.g. vault approve + deposit) that cannot be derived from the amount alone
 * without client-side context (vault config, RPC providers, etc.).
 */
export type GetAmountDataCallback = (
  request: GetAmountDataRequest,
) => Promise<GetAmountDataResponse>;

/** Request passed to {@link GetBalanceCallback}. */
export type GetBalanceRequest = {
  /** Metadata of the transaction whose source balance is being resolved. */
  transaction: TransactionMeta;
  /** Pay-controller state for the transaction. */
  transactionData: TransactionData;
};

/** Balance override returned by {@link GetBalanceCallback}. */
export type GetBalanceResponse = {
  /** Balance in atomic format without factoring token decimals. */
  balanceRaw: string;
};

/**
 * Optional client-supplied callback that overrides the built-in
 * pay-token / required-token balance lookup used for `isMaxAmount`
 * source-amount calculation. Enables alternate balance sources
 * (perps, predict, money-account, post-quote, etc.) without adding
 * conditional branches inside the controller. MUST be synchronous:
 * it runs inside the controller state-update block.
 * Return `undefined` to fall back to the built-in token balance.
 */
export type GetBalanceCallback = (
  request: GetBalanceRequest,
) => GetBalanceResponse | undefined;

/** Callback to update fiat payment state. */
export type TransactionFiatPaymentCallback = (
  fiatPayment: TransactionFiatPayment,
) => void;

export type TransactionPayControllerStateChangeEvent =
  ControllerStateChangeEvent<
    typeof CONTROLLER_NAME,
    TransactionPayControllerState
  >;

export type TransactionPayControllerActions =
  | TransactionPayControllerGetStateAction
  | TransactionPayControllerMethodActions;

export type TransactionPayControllerEvents =
  TransactionPayControllerStateChangeEvent;

export type TransactionPayControllerMessenger = Messenger<
  typeof CONTROLLER_NAME,
  TransactionPayControllerActions | AllowedActions,
  TransactionPayControllerEvents | AllowedEvents
>;

/** Options for the TransactionPayController. */
export type TransactionPayControllerOptions = {
  /**
   * Identifies the MetaMask client, sent as the `X-Client-Id` header on
   * requests to the intents API so the server can distinguish Mobile from
   * Extension traffic.
   */
  clientId?: TransactionPayClientId;

  /** Optional callback to re-encode nested transaction calldata for a given amount. */
  getAmountData?: GetAmountDataCallback;

  /** Optional callback to override the source balance used for max-amount calculation. */
  getBalance?: GetBalanceCallback;

  /** Callback to convert a transaction into a redeem delegation. */
  getDelegationTransaction: GetDelegationTransactionCallback;

  /** Optional fiat execution configuration. */
  fiatOptions?: TransactionPayFiatOptions;

  /**
   * Optional callback invoked during quote execution when `paymentOverride` is defined.
   * Returns additional transactions to be submitted alongside the quote batch.
   */
  getPaymentOverrideData?: GetPaymentOverrideDataCallback;

  /** Callback to select the PayStrategy for a transaction. */
  getStrategy?: (transaction: TransactionMeta) => TransactionPayStrategy;

  /** Callback to select ordered PayStrategies for a transaction. */
  getStrategies?: (transaction: TransactionMeta) => TransactionPayStrategy[];

  /** Controller messenger. */
  messenger: TransactionPayControllerMessenger;

  /** Callbacks for the Polymarket relayer; required only for the Polymarket deposit-wallet flow. */
  polymarket?: PolymarketCallbacks;

  /** Initial state of the controller. */
  state?: Partial<TransactionPayControllerState>;
};

/** State of the TransactionPayController. */
export type TransactionPayControllerState = {
  /** Transient state relating to each transaction, keyed by transaction ID. */
  transactionData: Record<string, TransactionData>;
};

/** Optional fiat execution configuration. */
export type TransactionPayFiatOptions = {
  /** Test funding source used to bypass fiat on-ramp execution during local QA. */
  testFundingSource?: Hex;

  /** Optional human amount to transfer from the test funding source. */
  testAmountOverride?: string;
};

/** State relating to a single transaction. */
export type TransactionData = {
  /**
   * Optional ID of an `InternalAccount` to override the default account used
   * by the transaction.
   * When `isPostQuote` is true, used as the recipient of the MM Pay transfer.
   * When `isPostQuote` is false, it provides the funds and pays for gas.
   *
   * An EVM account overrides the EVM account. The account holding a non-EVM
   * payment token is the override account when it supports the payment token
   * chain, otherwise the account in the same account group as the override
   * account, or as the transaction account, that supports that chain.
   */
  accountOverride?: string;

  /**
   * Whether the target transaction is executed atomically with the Relay
   * quote. See {@link TransactionConfig.atomic}.
   */
  atomic?: boolean;

  /** Fiat payment method state. */
  fiatPayment?: TransactionFiatPayment;

  /**
   * Whether the recipient must receive exactly the required amount.
   * See {@link TransactionConfig.isTrueExactOutput}.
   */
  isTrueExactOutput?: boolean;

  /** Whether quotes are currently being retrieved. */
  isLoading: boolean;

  /** Whether the user has selected the maximum amount. */
  isMaxAmount?: boolean;

  /**
   * Whether this is a post-quote transaction.
   * When true, the paymentToken represents the destination token,
   * and the quote source is derived from the transaction's output token.
   * Used when funds need to be moved after a transaction completes
   * (e.g., bridging output to a different token/chain).
   */
  isPostQuote?: boolean;

  /** Whether the source of funds is HyperLiquid (HyperCore). */
  isHyperliquidSource?: boolean;

  /** Whether the source of funds is a Polymarket deposit wallet. */
  isPolymarketDepositWallet?: boolean;

  /** Overrides the payment source for the transaction. */
  paymentOverride?: PaymentOverride;

  /** When true, a quote is always fetched even when the source and target tokens are identical. */
  isQuoteRequired?: boolean;

  /**
   * Optional address to receive refunds if the quote provider transaction fails.
   * When set, overrides the default refund recipient (EOA) in the quote
   * request.
   */
  refundTo?: Hex;

  /**
   * Token selected for the transaction.
   * - For standard flows (isPostQuote=false): This is the SOURCE/payment token
   * - For post-quote flows (isPostQuote=true): This is the DESTINATION token
   */
  paymentToken?: TransactionPaymentToken;

  /** Quotes retrieved for the transaction. */
  quotes?: TransactionPayQuote<Json>[];

  /** Most relevant structured validation error from the latest quote attempt. */
  quoteError?: QuoteErrorInfo;

  /** Timestamp of when quotes were last updated. */
  quotesLastUpdated?: number;

  /** Amounts of payment token required for each required token. */
  sourceAmounts?: TransactionPaySourceAmount[];

  /** Tokens required by the transaction. */
  tokens: TransactionPayRequiredToken[];

  /** Calculated totals for the transaction. */
  totals?: TransactionPayTotals;
};

/** Fiat payment state stored per transaction. */
export type TransactionFiatPayment = {
  /** Entered fiat amount for the selected payment method. */
  amountFiat?: string;

  /** CAIP-19 asset id derived from the transaction type for the fiat on-ramp. */
  caipAssetId?: string;

  /** Order identifier in normalized format (/providers/{provider}/orders/{id}). */
  orderId?: string;

  /** The ramps quote received from the ramps provider. */
  rampsQuote?: RampsQuote;

  /** Selected fiat payment method ID. */
  selectedPaymentMethodId?: string;
};

/** A token required by a transaction. */
export type TransactionPayRequiredToken = {
  /** Address of the required token. */
  address: Hex;

  /** Whether to allow quotes that return less than the minimum amount requested. */
  allowUnderMinimum: boolean;

  /** Amount required in the selected currency. */
  amountFiat: string;

  /** Amount required in a human-readable format factoring token decimals. */
  amountHuman: string;

  /** Amount required in atomic format without factoring token decimals. */
  amountRaw: string;

  /** Amount required in USD. */
  amountUsd: string;

  /** Balance of the required token in the selected currency. */
  balanceFiat: string;

  /** Balance of the required token in a human-readable format factoring token decimals. */
  balanceHuman: string;

  /** Balance of the required token in atomic format without factoring token decimals. */
  balanceRaw: string;

  /** Balance of the required token in USD. */
  balanceUsd: string;

  /**
   * CAIP-19 asset type the client declared for the required token, when
   * `address` alone does not identify it, for example a Lighter perps balance
   * (`lighter:mainnet/perps:usdc`). `address` and `chainId` then stand in for
   * it in balance, price and amount lookups.
   *
   * The required token is the target of a deposit and the source of a
   * post-quote flow, so this declares the Lighter balance deposited into or
   * withdrawn from respectively.
   */
  assetId?: CaipAssetType;

  /** Chain ID of the required token. */
  chainId: Hex;

  /** Decimals of the required token. */
  decimals: number;

  /** Whether to skip transfer of this token if balance is already sufficient. */
  skipIfBalance: boolean;

  /** Symbol of the required token. */
  symbol: string;
};

/** Amount of payment token required by a required token. */
export type TransactionPaySourceAmount = {
  /** Amount of payment token required in the selected currency. */
  sourceAmountHuman: string;

  /** Amount of payment token required in atomic format without factoring token decimals. */
  sourceAmountRaw: string;

  /**
   * CAIP-19 asset type the client declared for the source token, when it is
   * not the EVM token below (for post-quote flows).
   */
  sourceAssetId?: CaipAssetType;

  /** Balance of the source token in atomic format (for post-quote flows). */
  sourceBalanceRaw?: string;

  /** Chain ID of the source token (for post-quote flows). */
  sourceChainId?: Hex;

  /** Address of the source token (for post-quote flows). */
  sourceTokenAddress?: Hex;

  /** Address of the target token. */
  targetTokenAddress: Hex;
};

/**
 * Machine-readable discriminator for a quote validation failure.
 *
 * Used for analytics and tests. Human-readable copy is carried by `message`
 * and `detail` on {@link QuoteErrorInfo}.
 */
export type QuoteErrorReason =
  | 'amount-too-high'
  /**
   * @deprecated No longer emitted. An unreadable live balance is treated as
   * unknown rather than insufficient, so it no longer blocks the quote. Kept
   * so existing consumers and historical analytics still type-check.
   */
  | 'amount-too-low'
  | 'balance-unavailable'
  | 'insufficient-source-balance'
  | 'insufficient-transfer-balance'
  | 'no-quotes'
  | 'simulation-failed';

/**
 * Structured description of why a quote failed validation.
 *
 * `message` and `detail` are formatted (English) copy ready to display; `reason`
 * is a machine-readable discriminator for analytics and tests.
 */
export type QuoteErrorInfo = {
  /**
   * CAIP-19 source assets that support a higher amount into the same target,
   * for clients to suggest. Only set for `amount-too-high`.
   */
  alternativeSourceAssets?: CaipAssetType[];

  /** Maximum USD value of a single quote. Only set for `amount-too-high`. */
  maxAmountUsd?: number;

  /** Short, display-ready summary of the failure. */
  message: string;

  /** Machine-readable discriminator for the failure. */
  reason: QuoteErrorReason;

  /** Optional display-ready detail rows (e.g. Required / Current / Missing). */
  detail?: string[];
};

/** Source token used to pay for required tokens. */
export type TransactionPaymentToken = {
  /**
   * CAIP-19 asset type of the payment token, as keyed in `AssetsController`
   * state. The chain and, for EVM tokens, the token address are derived from it.
   *
   * A Lighter perps balance (`lighter:mainnet/perps:usdc`) is not in
   * `AssetsController`. Selecting it as the payment token of a flow that is not
   * post-quote pays from that balance. Pay does not know the balance, so it is
   * zero here and clients supply it through `getBalance`.
   *
   * In a post-quote flow the payment token is the destination, so selecting a
   * Lighter perps balance or the Hyperliquid perps balance
   * (`hyperliq:mainnet/perps:usdc`) transfers the withdrawn funds into it.
   */
  assetId: CaipAssetType;

  /** Balance of the payment token in the selected currency. */
  balanceFiat: string;

  /** Balance of the payment token in a human-readable format factoring token decimals. */
  balanceHuman: string;

  /** Balance of the payment token in atomic format without factoring token decimals. */
  balanceRaw: string;

  /** Balance of the payment token in USD. */
  balanceUsd: string;

  /** Decimals of the payment token. */
  decimals: number;

  /** Symbol of the payment token. */
  symbol: string;
};

/**
 * Payment token on an EVM chain, with its chain ID and token address derived
 * from its asset ID. Used internally by the EVM quote and balance paths.
 */
export type EvmPaymentToken = TransactionPaymentToken & {
  /** Address of the payment token, derived from its asset ID. */
  address: Hex;

  /** Chain ID of the payment token, derived from its asset ID. */
  chainId: Hex;
};

/** Callback to update state for a single transaction. */
export type UpdateTransactionDataCallback = (
  /** ID of the transaction to update. */
  transactionId: string,
  /** Function that receives a draft of the transaction data to update. */
  fn: (data: Draft<TransactionData>) => void,
) => void;

/** Conversion rates from the native currency to other currencies. */
export type FiatRates = {
  /** Conversion rate for the native currency to the selected fiat currency. */
  fiatRate: string;

  /** Conversion rate for the native currency to USD. */
  usdRate: string;
};

/**
 * Request for a quote to retrieve a required token.
 *
 * The source is identified by its CAIP-19 asset type and CAIP-10 account for
 * every protocol. Strategies support or reject a request based on the
 * protocol of `sourceAssetId`, and EVM strategies derive the Hex chain ID and
 * token address from it.
 */
export type QuoteRequest = {
  /**
   * Selected account receiving post-quote output.
   * See {@link TransactionConfig.accountOverride}.
   */
  accountOverride?: Hex;

  /**
   * Whether the target transaction is executed atomically with the Relay
   * quote. See {@link TransactionConfig.atomic}.
   */
  atomic?: boolean;

  /** Address of the user's account. */
  from: Hex;

  /**
   * Whether the recipient must receive exactly the target amount.
   * See {@link TransactionConfig.isTrueExactOutput}.
   */
  isTrueExactOutput?: boolean;

  /** Whether the transaction is a maximum amount transaction. */
  isMaxAmount?: boolean;

  /** Whether this is a post-quote flow. */
  isPostQuote?: boolean;

  /** Whether the source of funds is HyperLiquid (HyperCore). */
  isHyperliquidSource?: boolean;

  /** Whether the source of funds is a Polymarket deposit wallet. */
  isPolymarketDepositWallet?: boolean;

  /** Whether this quote is the direct mUSD-to-Money-Account fiat flow. */
  isDirectMusdMoneyAccount?: boolean;

  /** Overrides the payment source for the transaction. */
  paymentOverride?: PaymentOverride;

  /** Optional recipient address for Relay requests. When set, overrides the default `from` address. */
  recipient?: Hex;

  /**
   * Optional address to receive refunds if the quote provider transaction fails.
   * When set, overrides the default refund recipient (EOA) in the quote
   * request.
   */
  refundTo?: Hex;

  /** Whether to skip processTransactions in relay-quotes. Defaults to `isPostQuote`. */
  skipProcessTransactions?: boolean;

  /** CAIP-10 account ID of the account holding the source token. */
  sourceAccountId: CaipAccountId;

  /**
   * CAIP-19 asset type of the source token. The protocol of its chain selects
   * the strategy execution path. A source the client declared by asset ID, such
   * as a Lighter perps balance, is not an EVM asset.
   */
  sourceAssetId: CaipAssetType;

  /** Balance of the source token in atomic format without factoring token decimals. */
  sourceBalanceRaw: string;

  /** Amount of the required token in atomic format without factoring token decimals. */
  sourceTokenAmount: string;

  /** Minimum amount required of the target token in atomic format without factoring token decimals. */
  targetAmountMinimum: string;

  /**
   * CAIP-19 asset type the client declared for the target, when it is not the
   * EVM token below, for example a Lighter perps balance. `targetChainId` and
   * `targetTokenAddress` then hold the EVM token that stands in for it.
   * In a post-quote flow it is the perps balance selected as the destination.
   */
  targetAssetIdOverride?: CaipAssetType;

  /** Chain ID of the target token. */
  targetChainId: Hex;

  /** Address of the target token. */
  targetTokenAddress: Hex;

  /**
   * One-time HyperLiquid activation fee (USD) reserved from the source amount
   * for an unactivated HyperCore account. The source amount sent to the
   * provider is reduced by this amount so HyperLiquid retains enough balance
   * for the fee, and the amount is surfaced as part of the provider fee.
   */
  hyperliquidActivationFeeUsd?: string;
};

/** Fees associated with a transaction pay quote. */
export type TransactionPayFees = {
  /** Whether a gas fee token is used to pay source network fees. */
  isSourceGasFeeToken?: boolean;

  /** Whether a gas fee token is used to pay target network fees. */
  isTargetGasFeeToken?: boolean;

  /** Fee charged by MetaMask. */
  metaMask: FiatValue;

  /** Fee charged by the quote provider. */
  provider: FiatValue;

  /** Fee charged by fiat on-ramp provider (breakdown of the provider total). */
  providerFiat?: FiatValue;

  /** Network fee for transactions on the source network. */
  sourceNetwork: {
    estimate: Amount;
    max: Amount;
  };

  /** Network fee for transactions on the target network. */
  targetNetwork: FiatValue;
};

/** Quote returned to retrieve a required token using the payment token. */
export type TransactionPayQuote<OriginalQuote> = {
  /** Additional amount provided by the quote beyond the minimum requested. */
  dust: FiatValue;

  /** Duration estimated for the transaction to complete in seconds. */
  estimatedDuration: number;

  /** Fees associated with the transaction pay quote. */
  fees: TransactionPayFees;

  /** Whether fees are subtracted from the destination amount, meaning the input amount is static. */
  isInputBased?: boolean;

  /** Whether the reported fees are already included in the source amount. */
  areFeesIncludedInSourceAmount?: boolean;

  /** Raw quote data returned by the provider. */
  original: OriginalQuote;

  /** Associated quote request. */
  request: QuoteRequest;

  /**
   * Whether the target calls could not be embedded in the quote and must be
   * submitted separately, on the target chain, once the quote settles.
   *
   * Set by the strategy at quote time, since only it knows whether the provider
   * accepted the calls. {@link TransactionConfig.atomic} is a hint rather than
   * a guarantee: a quote requested atomically still falls back to a second leg
   * when the provider cannot execute the calls itself.
   */
  requiresSecondLeg?: boolean;

  /** Amount of source token required. */
  sourceAmount: Amount;

  /** Name of the strategy used to retrieve the quote. */
  strategy: TransactionPayStrategy;

  /** Amount of target token provided. */
  targetAmount: FiatValue;
};

/** Request to get quotes for a transaction. */
export type PayStrategyGetQuotesRequest = {
  /** Controller messenger. */
  messenger: TransactionPayControllerMessenger;

  /**
   * Signal that aborts when a newer quote request supersedes this one.
   * Strategies that perform their own network IO should forward this to
   * their fetch calls so cancelled requests release network resources.
   */
  signal?: AbortSignal;

  /** Metadata of the original target transaction. */
  transaction: TransactionMeta;

  /**
   * Pay data for the transaction, with the refreshed payment token and latest
   * source amounts.
   */
  transactionData: TransactionData;
};

/**
 * Legacy request used by strategies to retrieve per-token quotes.
 *
 * @deprecated Temporary adapter; removed as each strategy reads
 * PayStrategyGetQuotesRequest directly.
 */
export type LegacyPayStrategyQuotesRequest = {
  /** Whether the account supports EIP-7702 authorization signing. */
  accountSupports7702: boolean;

  /** Selected fiat payment method ID, if applicable. */
  fiatPaymentMethod?: string;

  /**
   * Account sending the quotes: `txParams.from` for post-quote flows,
   * otherwise `accountOverride ?? txParams.from`. Pre-computed by the quote
   * orchestrator so that individual strategies do not need to re-derive it.
   */
  from: Hex;

  /** Controller messenger. */
  messenger: TransactionPayControllerMessenger;

  /**
   * Quote requests for required tokens. Strategies support or reject the
   * requests based on the protocol of their `sourceAssetId`.
   */
  requests: QuoteRequest[];

  /**
   * Signal that aborts when a newer quote request supersedes this one.
   * Strategies that perform their own network IO should forward this to
   * their fetch calls so cancelled requests release network resources.
   */
  signal?: AbortSignal;

  /** Metadata of the original target transaction. */
  transaction: TransactionMeta;
};

/** Request to submit quotes for a transaction. */
export type PayStrategyExecuteRequest<OriginalQuote> = {
  /** Whether the account supports EIP-7702 authorization signing. */
  accountSupports7702: boolean;

  /** Callback to determine if the transaction is a smart transaction. */
  isSmartTransaction: (chainId: Hex) => boolean;

  /** Controller messenger. */
  messenger: TransactionPayControllerMessenger;

  /** Quotes to be submitted. */
  quotes: TransactionPayQuote<OriginalQuote>[];

  /** Metadata of the original target transaction. */
  transaction: TransactionMeta;
};

/** Request object passed to {@link PayStrategy.resume}. */
export type PayStrategyResumeRequest = {
  /** Controller messenger for making actions. */
  messenger: TransactionPayControllerMessenger;

  /** The transaction to resume. */
  transaction: TransactionMeta;
};

/** Request to get batch transactions for quotes. */
export type PayStrategyGetBatchRequest<OriginalQuote> = {
  /** Controller messenger. */
  messenger: TransactionPayControllerMessenger;

  /** Quotes for required tokens. */
  quotes: TransactionPayQuote<OriginalQuote>[];

  /** Signal that aborts when a newer quote request supersedes this one. */
  signal?: AbortSignal;
};

/** Request to check whether retrieved quotes can be executed by a strategy. */
export type PayStrategyCheckQuoteSupportRequest<OriginalQuote> = {
  /** Controller messenger. */
  messenger: TransactionPayControllerMessenger;

  /** Quotes returned by the strategy. */
  quotes: TransactionPayQuote<OriginalQuote>[];

  /** Signal that aborts when a newer quote request supersedes this one. */
  signal?: AbortSignal;

  /** Metadata of the original target transaction. */
  transaction: TransactionMeta;
};

/** Request to get refresh interval for a specific strategy. */
export type PayStrategyGetRefreshIntervalRequest = {
  /** CAIP-2 chain ID of the source asset. */
  chainId: CaipChainId;

  /** Controller messenger. */
  messenger: TransactionPayControllerMessenger;

  /** ID of the transaction whose refresh interval is being resolved. */
  transactionId: string;
};

/** Strategy used to obtain required tokens for a transaction. */
export type PayStrategy<OriginalQuote> = {
  /**
   * Check if the strategy supports the given request.
   * Defaults to true if not implemented.
   */
  supports?: (
    request: PayStrategyGetQuotesRequest,
  ) => boolean | Promise<boolean>;

  /** Retrieve quotes for required tokens. */
  getQuotes: (
    request: PayStrategyGetQuotesRequest,
  ) => Promise<TransactionPayQuote<OriginalQuote>[]>;

  /**
   * Check if the returned quotes are supported after provider quote
   * construction and gas planning.
   *
   * Use this for limitations that are only knowable once quote metadata is
   * available, such as whether execution will require an EIP-7702
   * authorization list.
   */
  checkQuoteSupport?: (
    request: PayStrategyCheckQuoteSupportRequest<OriginalQuote>,
  ) => boolean | Promise<boolean>;

  /** Retrieve batch transactions for quotes, if supported by the strategy. */
  getBatchTransactions?: (
    request: PayStrategyGetBatchRequest<OriginalQuote>,
  ) => Promise<BatchTransaction[]>;

  /**
   * Retrieve refresh interval for the strategy, if applicable.
   * Defaults to 30 seconds.
   */
  getRefreshInterval?: (
    request: PayStrategyGetRefreshIntervalRequest,
  ) => Promise<number | undefined>;

  /** Execute or submit the quotes to obtain required tokens. */
  execute: (request: PayStrategyExecuteRequest<OriginalQuote>) => Promise<{
    transactionHash?: Hex;
  }>;

  /**
   * Returns true if the strategy can resume the given transaction after
   * an app restart. Sync, tx-only check — no network calls.
   */
  canResume?: (transaction: TransactionMeta) => boolean;

  /**
   * Resume a previously interrupted transaction.
   * Called only after the wallet is unlocked and resume dependencies are
   * registered.
   * Returns the final on-chain hash on success; throws on failure.
   */
  resume?: (request: PayStrategyResumeRequest) => Promise<{
    transactionHash?: Hex;
  }>;
};

/** Single fiat value in alternate currencies. */
export type FiatValue = {
  /** Value in the selected fiat currency. */
  fiat: string;

  /** Value in USD. */
  usd: string;
};

/** Calculated totals for a target transaction and all quotes. */
export type TransactionPayTotals = {
  /** Total estimated duration for the target transaction and all quotes. */
  estimatedDuration: number;

  /** Total fees for the target transaction and all quotes. */
  fees: TransactionPayFees;

  /** Whether the selected quotes subtract fees from the destination amount, meaning the input amount is static. */
  isInputBased?: boolean;

  /** Total amount of source token required. */
  sourceAmount: Amount;

  /** Total amount of target token provided. */
  targetAmount: FiatValue;

  /** Overall total cost for the target transaction and all quotes. */
  total: FiatValue;
};

/** Request to update the payment token for a transaction. */
export type UpdatePaymentTokenRequest = {
  /** ID of the transaction to update. */
  transactionId: string;

  /** CAIP-19 asset type of the new payment token. */
  assetId: CaipAssetType;
};

/** Request to update fiat payment state for a transaction. */
export type UpdateFiatPaymentRequest = {
  /** ID of the transaction to update. */
  transactionId: string;

  /** Callback to mutate fiat payment state. */
  callback: TransactionFiatPaymentCallback;
};

/** Callback to convert a transaction to a redeem delegation. */
export type GetDelegationTransactionCallback = ({
  transaction,
  isSubsidized,
}: {
  transaction: TransactionMeta;
  isSubsidized?: boolean;
}) => Promise<{
  authorizationList?: AuthorizationList;
  data: Hex;
  to: Hex;
  value: Hex;
}>;

/** Client-supplied callbacks for the Polymarket relayer protocol. */
export type PolymarketCallbacks = {
  /** Derive the deposit-wallet address (CREATE2) for the given EOA. */
  getDepositWalletAddress: (params: { eoa: Hex }) => Promise<Hex>;

  /** Sign and broadcast a deposit-wallet batch, returning the source hash. */
  submitDepositWalletBatch: (params: {
    eoa: Hex;
    depositWallet: Hex;
    calls: { target: Hex; data: Hex; value: string }[];
  }) => Promise<{ sourceHash: Hex }>;
};

/** Single amount in alternate formats. */
export type Amount = FiatValue & {
  /** Amount in human-readable format factoring token decimals. */
  human: string;

  /** Amount in atomic format without factoring token decimals. */
  raw: string;
};
