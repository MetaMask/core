import type { Hex } from '@metamask/byte-utils';
import type { TransactionMeta } from '@metamask/transaction-controller';
import { createModuleLogger } from '@metamask/utils';

import { projectLogger } from '../../logger.js';
import type {
  TransactionPayControllerMessenger,
  TransactionPayQuote,
} from '../../types.js';
import { isMpcMoneyAccountPayer } from '../../utils/account.js';
import {
  getEIP7702UpgradeContractAddress,
  isServerValidationEnabled,
} from '../../utils/feature-flags.js';
import { GasPaymentMode } from '../../utils/gas-payment.js';
import {
  buildPolymarketDepositWalletSimulation,
  isPredictWithdraw,
} from '../../utils/polymarket/withdraw.js';
import {
  addSignerAuthorization,
  build7702BatchSimulation,
  buildCallsSimulation,
  buildDelegationSimulation,
} from '../../utils/simulation.js';
import type { QuoteSimulation } from '../../utils/simulation.js';
import { getEvmQuoteSource } from '../../utils/token.js';
import { validateQuotes } from '../../utils/validation.js';
import { getServerDepositData } from './deposit-step.js';
import { validateServerSnapBalance } from './server-snap.js';
import {
  getServerExecuteDelegation,
  getServerGasPayment,
  getServerSubmitParams,
} from './server-submit.js';
import type { ServerQuote } from './types.js';

const log = createModuleLogger(projectLogger, 'server-validation');

export type ValidateServerQuotesRequest = {
  messenger: TransactionPayControllerMessenger;
  quotes: TransactionPayQuote<ServerQuote>[];
  signal?: AbortSignal;
  transaction: TransactionMeta;
};

/**
 * Validate server quotes by checking the live source balance and simulating
 * the transactions each quote would submit on the source chain.
 *
 * Simulation is gated by the `confirmations_pay_server.validationEnabled`
 * feature flag. A quote paid from a Snap account is always checked against the
 * balance of that account instead, as it is the only affordability check for
 * a non-EVM source.
 *
 * @param request - Validation request.
 */
export async function validateServerQuotes(
  request: ValidateServerQuotesRequest,
): Promise<void> {
  const { messenger, quotes, signal, transaction } = request;

  validateServerSnapBalance(messenger, quotes);

  if (!isServerValidationEnabled(messenger, transaction)) {
    return;
  }

  await validateQuotes({
    buildSimulation: async (quote) =>
      shouldSkipValidation(quote, transaction, messenger)
        ? undefined
        : await buildServerSimulation(quote, messenger, transaction),
    messenger,
    quotes,
    signal,
  });
}

function shouldSkipValidation(
  quote: TransactionPayQuote<ServerQuote>,
  transaction: TransactionMeta,
  messenger: TransactionPayControllerMessenger,
): boolean {
  const { request } = quote;

  if (request.isHyperliquidSource) {
    log('Skipping quote validation: Hyperliquid source', {
      from: request.from,
    });
    return true;
  }

  // Legacy Safe Predict withdraws convert USDC.e to pUSD outside the calls the
  // controller can see, so they cannot be faithfully simulated and are skipped.
  if (
    isPredictWithdraw(request, transaction) &&
    !request.isPolymarketDepositWallet
  ) {
    log('Skipping quote validation: legacy Safe Predict withdraw', {
      from: request.from,
    });
    return true;
  }

  if (!quote.original.steps.some((step) => step.type === 'transaction')) {
    log('Skipping quote validation: no transaction steps', {
      from: request.from,
    });
    return true;
  }

  // Simulation rebuilds the submit calls, which signs a delegation through the
  // client payment-override callback. Skip that for an MPC Money payer so
  // quote refresh does not prompt for MFA ahead of the real submit.
  if (isMpcMoneyAccountPayer(messenger, request, transaction.txParams.from)) {
    log('Skipping quote validation: MPC Money account payer', {
      from: transaction.txParams.from,
    });
    return true;
  }

  return false;
}

async function buildServerSimulation(
  quote: TransactionPayQuote<ServerQuote>,
  messenger: TransactionPayControllerMessenger,
  transaction: TransactionMeta,
): Promise<QuoteSimulation> {
  const { from, targetChainId } = quote.request;
  const { chainId: sourceChainId } = getEvmQuoteSource(quote.request);
  const context = { from, sourceChainId, targetChainId };

  if (quote.request.isPolymarketDepositWallet) {
    log('Building deposit wallet simulation', context);

    return await buildPolymarketDepositWalletSimulation({
      depositData: getServerDepositData(quote.original),
      from,
      messenger,
      sourceAmountRaw: quote.sourceAmount.raw,
    });
  }

  const params = await getServerSubmitParams(quote, messenger, transaction);
  const gasPayment = getServerGasPayment(quote, messenger, transaction);

  if (gasPayment.mode === GasPaymentMode.Delegation) {
    log('Building execute simulation', context);

    const delegation = await getServerExecuteDelegation(
      quote,
      params,
      messenger,
      transaction,
    );

    return buildDelegationSimulation({ ...delegation, from });
  }

  if (params.length > 1 && quote.original.client.is7702) {
    log('Building 7702 batch simulation', context);

    // The batch is an ERC-7821 `execute` on the sender's own account, so an
    // authorization is always included as the live upgrade state is unknown.
    // The gas limit is omitted since it was estimated without an
    // authorization for accounts that are already upgraded.
    const simulation = build7702BatchSimulation({
      authorizationAddress: getEIP7702UpgradeContractAddress(
        messenger,
        sourceChainId,
      ),
      calls: params,
      from,
    });

    return addSignerAuthorization(simulation, {
      authorizationList: quote.original.authorizationList,
      chainId: sourceChainId,
      from,
      signer: transaction.txParams.from as Hex,
    });
  }

  log('Building normal simulation', context);

  return buildCallsSimulation(params);
}
