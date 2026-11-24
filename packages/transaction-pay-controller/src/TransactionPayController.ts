import type { StateMetadata } from '@metamask/base-controller';
import { BaseController } from '@metamask/base-controller';
import type { TransactionMeta } from '@metamask/transaction-controller';
import type { Draft } from 'immer';
import { noop } from 'lodash-es';

import { updateFiatPayment } from './actions/update-fiat-payment.js';
import { updatePaymentToken } from './actions/update-payment-token.js';
import {
  CONTROLLER_NAME,
  isTransactionPayStrategy,
  TransactionPayStrategy,
} from './constants.js';
import type { TransactionPayClientId } from './constants.js';
import { QuoteRefresher } from './helpers/QuoteRefresher.js';
import { resumePayTransactions } from './helpers/resume-pay-transactions.js';
import { createModuleLogger, projectLogger } from './logger.js';
import type {
  GetAmountDataCallback,
  GetBalanceCallback,
  GetDelegationTransactionCallback,
  GetPaymentOverrideDataCallback,
  PolymarketCallbacks,
  TransactionConfig,
  TransactionConfigCallback,
  TransactionData,
  TransactionPayControllerMessenger,
  TransactionPayFiatOptions,
  TransactionPayControllerOptions,
  TransactionPayControllerState,
  UpdateFiatPaymentRequest,
  UpdatePaymentTokenRequest,
} from './types.js';
import { getStrategyOrder } from './utils/feature-flags.js';
import { updateQuotes } from './utils/quotes.js';
import { updateSourceAmounts } from './utils/source-amounts.js';
import {
  getEvmPaymentToken,
  isNonEvmAsset,
  isPerpsBalanceAsset,
} from './utils/token.js';
import { getPayTransactionType } from './utils/transaction-type.js';
import {
  subscribeAssetChanges,
  subscribeTransactionChanges,
} from './utils/transaction.js';

const MESSENGER_EXPOSED_METHODS = [
  'getAmountData',
  'getClientId',
  'getDelegationTransaction',
  'getFiatOptions',
  'getInfuraProjectId',
  'getPaymentOverrideData',
  'getStrategy',
  'polymarketGetDepositWalletAddress',
  'polymarketSubmitDepositWalletBatch',
  'setTransactionConfig',
  'updateFiatPayment',
  'updatePaymentToken',
] as const;

const log = createModuleLogger(projectLogger, 'TransactionPayController');

const stateMetadata: StateMetadata<TransactionPayControllerState> = {
  transactionData: {
    includeInDebugSnapshot: false,
    includeInStateLogs: true,
    persist: false,
    usedInUi: true,
  },
};

const getDefaultState = (): TransactionPayControllerState => ({
  transactionData: {},
});

export class TransactionPayController extends BaseController<
  typeof CONTROLLER_NAME,
  TransactionPayControllerState,
  TransactionPayControllerMessenger
> {
  readonly #clientId?: TransactionPayClientId;

  readonly #fiatOptions?: TransactionPayFiatOptions;

  readonly #getAmountData?: GetAmountDataCallback;

  readonly #getBalance?: GetBalanceCallback;

  readonly #getDelegationTransaction: GetDelegationTransactionCallback;

  readonly #getPaymentOverrideData?: GetPaymentOverrideDataCallback;

  readonly #getStrategy?: (
    transaction: TransactionMeta,
  ) => TransactionPayStrategy;

  readonly #getStrategies?: (
    transaction: TransactionMeta,
  ) => TransactionPayStrategy[];

  readonly #infuraProjectId?: string;

  readonly #polymarket?: PolymarketCallbacks;

  constructor({
    clientId,
    fiatOptions,
    getAmountData,
    getBalance,
    getDelegationTransaction,
    getPaymentOverrideData,
    getStrategy,
    getStrategies,
    infuraProjectId,
    messenger,
    polymarket,
    state,
  }: TransactionPayControllerOptions) {
    super({
      name: CONTROLLER_NAME,
      metadata: stateMetadata,
      messenger,
      state: { ...getDefaultState(), ...state },
    });

    this.#clientId = clientId;
    this.#fiatOptions = fiatOptions;
    this.#getAmountData = getAmountData;
    this.#getBalance = getBalance;
    this.#getDelegationTransaction = getDelegationTransaction;
    this.#getPaymentOverrideData = getPaymentOverrideData;
    this.#getStrategy = getStrategy;
    this.#getStrategies = getStrategies;
    this.#infuraProjectId = infuraProjectId;
    this.#polymarket = polymarket;

    this.messenger.registerMethodActionHandlers(
      this,
      MESSENGER_EXPOSED_METHODS,
    );

    subscribeTransactionChanges(
      messenger,
      this.#updateTransactionData.bind(this),
      this.#removeTransactionData.bind(this),
    );

    subscribeAssetChanges(
      messenger,
      () => this.state,
      this.#updateTransactionData.bind(this),
    );

    // eslint-disable-next-line no-new
    new QuoteRefresher({
      getBalance: this.#getBalance,
      getStrategies: this.#getStrategiesWithFallback.bind(this),
      messenger,
      updateTransactionData: this.#updateTransactionData.bind(this),
    });

    // Fire-and-forget: errors are caught and logged inside.
    this.#scheduleResume();
  }

  #scheduleResume(): void {
    resumePayTransactions(this.messenger).catch((error) => {
      log('Resume error', error);
    });
  }

  /**
   * Sets the transaction configuration.
   *
   * The callback receives the current configuration properties and can mutate
   * them in place. Updated values are written back to the transaction data.
   *
   * @param transactionId - The ID of the transaction to configure.
   * @param callback - A callback that receives a mutable {@link TransactionConfig} object.
   */
  setTransactionConfig(
    transactionId: string,
    callback: TransactionConfigCallback,
  ): void {
    this.#updateTransactionData(transactionId, (transactionData) => {
      const config: TransactionConfig = {
        accountOverride: transactionData.accountOverride,
        atomic: transactionData.atomic,
        isHyperliquidSource: transactionData.isHyperliquidSource,
        isMaxAmount: transactionData.isMaxAmount,
        isPolymarketDepositWallet: transactionData.isPolymarketDepositWallet,
        isPostQuote: transactionData.isPostQuote,
        isQuoteRequired: transactionData.isQuoteRequired,
        isTrueExactOutput: transactionData.isTrueExactOutput,
        paymentOverride: transactionData.paymentOverride,
        refundTo: transactionData.refundTo,
      };

      const previousAccountOverride = config.accountOverride;

      callback(config);

      Object.assign(transactionData, config);

      if (
        !config.isPostQuote &&
        config.accountOverride !== previousAccountOverride
      ) {
        transactionData.paymentToken = undefined;
      }
    });
  }

  /**
   * Updates the payment token for a transaction.
   *
   * Resolves token metadata and balances, then stores the new payment token
   * in the transaction data. This triggers recalculation of source amounts
   * and quote retrieval.
   *
   * @param request - The payment token update request containing the
   * transaction ID, token address, and chain ID.
   */
  updatePaymentToken(request: UpdatePaymentTokenRequest): void {
    updatePaymentToken(request, {
      messenger: this.messenger,
      updateTransactionData: this.#updateTransactionData.bind(this),
    });
  }

  /**
   * Updates the fiat payment state for a transaction.
   *
   * The request callback receives the current fiat payment state and can
   * mutate it to update properties such as the selected payment method or
   * fiat amount.
   *
   * @param request - The fiat payment update request containing the
   * transaction ID and a callback to mutate fiat payment state.
   */
  updateFiatPayment(request: UpdateFiatPaymentRequest): void {
    updateFiatPayment(request, {
      messenger: this.messenger,
      updateTransactionData: this.#updateTransactionData.bind(this),
    });
  }

  /**
   * Returns the configured client identifier.
   *
   * Used to set the `X-Client-Id` header on intents API requests so the
   * server can distinguish Mobile from Extension traffic. This is
   * intentionally not stored in controller state.
   *
   * @returns The client identifier, if configured.
   */
  getClientId(): TransactionPayClientId | undefined {
    return this.#clientId;
  }

  /**
   * Gets the delegation transaction for a given transaction.
   *
   * Converts the provided transaction into a redeem delegation by delegating
   * to the configured callback. Returns the delegation transaction data
   * including the encoded call data, target address, value, and an optional
   * authorization list.
   *
   * @param args - The arguments forwarded to the {@link GetDelegationTransactionCallback},
   * containing the transaction metadata.
   * @returns A promise resolving to the delegation transaction data.
   */
  getDelegationTransaction(
    ...args: Parameters<GetDelegationTransactionCallback>
  ): ReturnType<GetDelegationTransactionCallback> {
    return this.#getDelegationTransaction(...args);
  }

  /**
   * Returns additional transactions for the paymentOverride flow.
   *
   * Delegates to the client-supplied {@link GetPaymentOverrideDataCallback}.
   * Called during quote execution when `paymentOverride` is defined on the transaction.
   * Returns an empty array when no callback is configured.
   *
   * @param args - The arguments forwarded to the {@link GetPaymentOverrideDataCallback}.
   * @returns A promise resolving to the additional transactions array.
   */
  getAmountData(
    ...args: Parameters<GetAmountDataCallback>
  ): ReturnType<GetAmountDataCallback> {
    return this.#getAmountData?.(...args) ?? Promise.resolve({ updates: [] });
  }

  /**
   * Returns optional fiat execution configuration.
   *
   * This is intentionally not stored in controller state.
   *
   * @returns Fiat execution options, if configured.
   */
  getFiatOptions(): TransactionPayFiatOptions | undefined {
    return this.#fiatOptions;
  }

  /**
   * Returns the Infura project ID used to resolve `{infuraProjectId}`
   * placeholders in RPC URLs.
   *
   * @returns The Infura project ID, if configured.
   */
  getInfuraProjectId(): string | undefined {
    return this.#infuraProjectId;
  }

  getPaymentOverrideData(
    ...args: Parameters<GetPaymentOverrideDataCallback>
  ): ReturnType<GetPaymentOverrideDataCallback> {
    return (
      this.#getPaymentOverrideData?.(...args) ?? Promise.resolve({ calls: [] })
    );
  }

  /**
   * Gets the preferred strategy for a transaction.
   *
   * Returns the first strategy from the ordered list of strategies applicable
   * to the given transaction. Falls back to the default strategy order derived
   * from feature flags when no custom strategy callback is configured.
   *
   * @param transaction - The transaction metadata to determine the strategy for.
   * @returns The preferred {@link TransactionPayStrategy} for the transaction.
   */
  getStrategy(transaction: TransactionMeta): TransactionPayStrategy {
    return this.#getStrategiesWithFallback(transaction)[0];
  }

  /**
   * Derives the Polymarket deposit-wallet address for an EOA via the
   * client-supplied callback.
   *
   * @param args - The arguments forwarded to {@link PolymarketCallbacks.getDepositWalletAddress}.
   * @returns A promise resolving to the deposit-wallet address.
   */
  polymarketGetDepositWalletAddress(
    ...args: Parameters<PolymarketCallbacks['getDepositWalletAddress']>
  ): ReturnType<PolymarketCallbacks['getDepositWalletAddress']> {
    return this.#requirePolymarket().getDepositWalletAddress(...args);
  }

  /**
   * Signs and broadcasts a Polymarket deposit-wallet batch via the
   * client-supplied callback.
   *
   * @param args - The arguments forwarded to {@link PolymarketCallbacks.submitDepositWalletBatch}.
   * @returns A promise resolving to the relayer-issued source hash.
   */
  polymarketSubmitDepositWalletBatch(
    ...args: Parameters<PolymarketCallbacks['submitDepositWalletBatch']>
  ): ReturnType<PolymarketCallbacks['submitDepositWalletBatch']> {
    return this.#requirePolymarket().submitDepositWalletBatch(...args);
  }

  #requirePolymarket(): PolymarketCallbacks {
    if (!this.#polymarket) {
      throw new Error('TransactionPayController: Polymarket callbacks missing');
    }
    return this.#polymarket;
  }

  #removeTransactionData(transactionId: string): void {
    this.update((state) => {
      delete state.transactionData[transactionId];
    });
  }

  #updateTransactionData(
    transactionId: string,
    fn: (transactionData: Draft<TransactionData>) => void,
  ): void {
    let shouldUpdateQuotes = false;

    this.update((state) => {
      const { transactionData } = state;
      let current = transactionData[transactionId];
      const originalPaymentToken = current?.paymentToken;
      const originalTokens = current?.tokens;
      const originalIsMaxAmount = current?.isMaxAmount;
      const originalIsPostQuote = current?.isPostQuote;
      const originalIsTrueExactOutput = current?.isTrueExactOutput;
      const originalAccountOverride = current?.accountOverride;
      const originalFiatPaymentAmount = current?.fiatPayment?.amountFiat;
      const originalFiatPaymentMethodId =
        current?.fiatPayment?.selectedPaymentMethodId;

      if (!current) {
        transactionData[transactionId] = {
          fiatPayment: {},
          isLoading: false,
          tokens: [],
        };

        current = transactionData[transactionId];
      }

      fn(current);

      const isPaymentTokenUpdated =
        current.paymentToken?.assetId !== originalPaymentToken?.assetId;

      const isPaymentTokenBalanceUpdated =
        current.paymentToken?.balanceRaw !== originalPaymentToken?.balanceRaw;

      const isTokensUpdated = current.tokens !== originalTokens;
      const isIsMaxUpdated = current.isMaxAmount !== originalIsMaxAmount;
      const isPostQuoteUpdated = current.isPostQuote !== originalIsPostQuote;
      const isAccountOverrideUpdated =
        current.accountOverride !== originalAccountOverride;
      const isFiatAmountUpdated =
        current.fiatPayment?.amountFiat !== originalFiatPaymentAmount;
      const isFiatPaymentMethodUpdated =
        current.fiatPayment?.selectedPaymentMethodId !==
        originalFiatPaymentMethodId;

      if (
        isPaymentTokenUpdated ||
        isIsMaxUpdated ||
        isTokensUpdated ||
        isPostQuoteUpdated ||
        isAccountOverrideUpdated
      ) {
        updateSourceAmounts(
          transactionId,
          /* oxlint-disable typescript/no-unnecessary-type-assertion */
          current as never,
          /* oxlint-enable typescript/no-unnecessary-type-assertion */
          this.messenger,
          this.#getBalance,
        );

        shouldUpdateQuotes = true;
      } else if (
        isPaymentTokenBalanceUpdated &&
        current.isMaxAmount &&
        !current.isPostQuote
      ) {
        // On max the source amount is the payment token balance, so a
        // refreshed balance must re-derive it, otherwise the amount stays at
        // whatever the balance was when the token was selected. Quotes are not
        // requested again here: the balance is refreshed by `updateQuotes`
        // itself, which reads the re-derived amounts before building requests.
        updateSourceAmounts(
          transactionId,
          /* oxlint-disable typescript/no-unnecessary-type-assertion */
          current as never,
          /* oxlint-enable typescript/no-unnecessary-type-assertion */
          this.messenger,
          this.#getBalance,
        );
      }

      // The source amounts do not depend on the pricing basis, but the quotes do.
      const isTrueExactOutputUpdated =
        current.isTrueExactOutput !== originalIsTrueExactOutput;

      if (
        isFiatAmountUpdated ||
        isFiatPaymentMethodUpdated ||
        isTrueExactOutputUpdated
      ) {
        shouldUpdateQuotes = true;
      }
    });

    if (shouldUpdateQuotes) {
      updateQuotes({
        getStrategies: this.#getStrategiesWithFallback.bind(this),
        messenger: this.messenger,
        transactionData: this.state.transactionData[transactionId],
        transactionId,
        updateTransactionData: this.#updateTransactionData.bind(this),
      }).catch(noop);
    }
  }

  #getStrategiesWithFallback(
    transaction: TransactionMeta,
  ): TransactionPayStrategy[] {
    const transactionData = this.state.transactionData[transaction.id];

    const strategyCandidates: unknown[] =
      this.#getStrategies?.(transaction) ??
      (this.#getStrategy ? [this.#getStrategy(transaction)] : []);

    const validStrategies = strategyCandidates.filter(
      (strategy): strategy is TransactionPayStrategy =>
        isTransactionPayStrategy(strategy),
    );

    if (validStrategies.length) {
      return validStrategies;
    }

    // Only the server strategy can quote a non-EVM required token, such as a
    // Solana token.
    if (transactionData?.tokens.some((token) => isNonEvmAsset(token.assetId))) {
      return [TransactionPayStrategy.Server];
    }

    // A Perps balance, as the source or the destination, has no EVM chain to
    // match route overrides, and only the server strategy can quote it.
    if (isPerpsBalanceAsset(transactionData?.paymentToken?.assetId)) {
      return [TransactionPayStrategy.Server];
    }

    const evmPaymentToken = getEvmPaymentToken(transactionData?.paymentToken);

    return getStrategyOrder(
      this.messenger,
      evmPaymentToken?.chainId,
      evmPaymentToken?.address,
      // A Lighter withdraw is created as a batch, so its type is nested.
      getPayTransactionType(transaction) ?? transaction.type,
      transactionData?.fiatPayment?.selectedPaymentMethodId,
    );
  }
}
