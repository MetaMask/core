import type { Hex } from '@metamask/byte-utils';
import type { PublishHook } from '@metamask/transaction-controller';
import type { TransactionMeta } from '@metamask/transaction-controller';
import type { PublishHookResult } from '@metamask/transaction-controller';
import { createModuleLogger } from '@metamask/utils';

import { TransactionPayStrategy } from '../constants.js';
import { projectLogger } from '../logger.js';
import type {
  TransactionData,
  TransactionPayControllerMessenger,
  TransactionPayQuote,
} from '../types.js';
import { accountSupports7702 } from '../utils/account.js';
import { prefixError } from '../utils/error-prefix.js';
import { getStrategyByName } from '../utils/strategy.js';
import { updateTransaction } from '../utils/transaction.js';

const log = createModuleLogger(projectLogger, 'pay-publish-hook');
const ERROR_PREFIX = 'MetaMask Pay: ';

const EMPTY_RESULT = {
  transactionHash: undefined,
};

export class TransactionPayPublishHook {
  readonly #isSmartTransaction: (chainId: Hex) => boolean;

  readonly #messenger: TransactionPayControllerMessenger;

  constructor({
    isSmartTransaction,
    messenger,
  }: {
    isSmartTransaction: (chainId: Hex) => boolean;
    messenger: TransactionPayControllerMessenger;
  }) {
    this.#isSmartTransaction = isSmartTransaction;
    this.#messenger = messenger;
  }

  getHook(): PublishHook {
    return this.#hookWrapper.bind(this);
  }

  async #hookWrapper(
    transactionMeta: TransactionMeta,
    _signedTx: string,
  ): Promise<PublishHookResult> {
    try {
      return await this.#publishHook(transactionMeta, _signedTx);
    } catch (error) {
      log('Error', error);
      throw prefixError(error, ERROR_PREFIX);
    }
  }

  async #publishHook(
    transactionMeta: TransactionMeta,
    _signedTx: string,
  ): Promise<PublishHookResult> {
    const { id: transactionId } = transactionMeta;

    const controllerState = this.#messenger.call(
      'TransactionPayController:getState',
    );

    const transactionData = controllerState.transactionData?.[transactionId];

    const rawQuotes =
      (transactionData?.quotes as TransactionPayQuote<unknown>[]) ?? [];

    // No-op quotes mark direct routes and cannot be executed by any strategy.
    const quotes = rawQuotes.filter(
      (quote) => quote.strategy !== TransactionPayStrategy.None,
    );

    if (!quotes.length) {
      const missingQuoteError = this.#getMissingQuoteError(
        transactionData,
        rawQuotes,
      );

      if (missingQuoteError) {
        throw new Error(missingQuoteError);
      }

      log('Skipping as no executable quotes found', { transactionId });

      return EMPTY_RESULT;
    }

    updateTransaction(
      {
        transactionId,
        messenger: this.#messenger,
        note: 'Set submittedTime at pay publish hook start',
      },
      (tx) => {
        tx.submittedTime = new Date().getTime();
      },
    );

    const strategy = getStrategyByName(quotes[0].strategy);
    const from = transactionMeta.txParams.from as Hex;

    return await strategy.execute({
      accountSupports7702: accountSupports7702(this.#messenger, from),
      isSmartTransaction: this.#isSmartTransaction,
      quotes,
      messenger: this.#messenger,
      transaction: transactionMeta,
    });
  }

  #getMissingQuoteError(
    transactionData: TransactionData | undefined,
    rawQuotes: TransactionPayQuote<unknown>[],
  ): string | undefined {
    if (!transactionData) {
      return undefined;
    }

    const {
      fiatPayment,
      isHyperliquidSource,
      isPolymarketDepositWallet,
      isQuoteRequired,
      paymentOverride,
      paymentToken,
      sourceAmounts,
    } = transactionData;

    if (fiatPayment?.selectedPaymentMethodId) {
      return 'Fiat: Missing quote';
    }

    if (
      isHyperliquidSource ||
      isPolymarketDepositWallet ||
      isQuoteRequired ||
      Boolean(paymentOverride) ||
      Boolean(sourceAmounts?.length)
    ) {
      return 'Missing quote';
    }

    if (!paymentToken) {
      return undefined;
    }

    const noOpQuote = rawQuotes.find(
      (quote) => quote.strategy === TransactionPayStrategy.None,
    );

    const noOpAssetId = noOpQuote?.request?.sourceAssetId?.toLowerCase();

    if (!noOpAssetId || noOpAssetId !== paymentToken.assetId.toLowerCase()) {
      return 'Missing quote';
    }

    return undefined;
  }
}
