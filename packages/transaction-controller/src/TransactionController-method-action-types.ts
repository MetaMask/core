/**
 * This file is auto generated.
 * Do not edit manually.
 */

import type { TransactionController } from './TransactionController.js';

/**
 * Handle new method data request.
 *
 * @param fourBytePrefix - The method prefix.
 * @param networkClientId - The ID of the network client used to fetch the method data.
 * @returns The method data object corresponding to the given signature prefix.
 */
export type TransactionControllerHandleMethodDataAction = {
  type: `TransactionController:handleMethodData`;
  handler: TransactionController['handleMethodData'];
};

/**
 * Add a batch of transactions to be submitted after approval.
 *
 * @param request - Request object containing the transactions to add.
 * @returns Result object containing the generated batch ID.
 */
export type TransactionControllerAddTransactionBatchAction = {
  type: `TransactionController:addTransactionBatch`;
  handler: TransactionController['addTransactionBatch'];
};

/**
 * Determine which chains support atomic batch transactions with the given account address.
 *
 * @param request - Request object containing the account address and other parameters.
 * @returns  Result object containing the supported chains and related information.
 */
export type TransactionControllerIsAtomicBatchSupportedAction = {
  type: `TransactionController:isAtomicBatchSupported`;
  handler: TransactionController['isAtomicBatchSupported'];
};

/**
 * Get the key signing for an account on a network, such as the
 * post-quantum key that is the EIP-8130 Keystore actor of an EOA.
 *
 * @param request - Request.
 * @returns Signer.
 */
export type TransactionControllerGetSignerAction = {
  type: `TransactionController:getSigner`;
  handler: TransactionController['getSigner'];
};

/**
 * EXPERIMENTAL. Get the address of the post-quantum account of a key, which
 * keyrings use as the address of their accounts.
 *
 * @param request - Request.
 * @param request.keyringType - Type of the keyring holding the key.
 * @param request.publicKey - Public key.
 * @returns Account address.
 */
export type TransactionControllerGetPQAccountAddressAction = {
  type: `TransactionController:getPQAccountAddress`;
  handler: TransactionController['getPQAccountAddress'];
};

/**
 * EXPERIMENTAL. Get the parameters of a transaction deploying the
 * post-quantum account of a key, sent by another account, such as one
 * funding the deployment on chains whose mempool validation gas caps are
 * too low for the account to deploy itself in its first transaction.
 *
 * @param request - Request.
 * @param request.keyringType - Type of the keyring holding the key.
 * @param request.publicKey - Public key.
 * @returns Recipient and data of the deploy transaction.
 */
export type TransactionControllerGetPQAccountDeployParamsAction = {
  type: `TransactionController:getPQAccountDeployParams`;
  handler: TransactionController['getPQAccountDeployParams'];
};

/**
 * EXPERIMENTAL. Get the types of the post-quantum keyrings whose keys a
 * chain supports.
 *
 * @param request - Request.
 * @param request.chainId - Chain ID.
 * @param request.isAccount - Whether to get the keyrings of post-quantum
 * accounts, rather than of keys registered by EIP-7702 upgrades.
 * @returns Supported keyring types.
 */
export type TransactionControllerGetPQKeyringTypesAction = {
  type: `TransactionController:getPQKeyringTypes`;
  handler: TransactionController['getPQKeyringTypes'];
};

/**
 * EXPERIMENTAL. Whether EIP-712 typed data requested by a dApp would manage
 * the keys of the signing account, such as replacing its signers, so must
 * be rejected.
 *
 * @param request - Request.
 * @param request.data - Typed data.
 * @param request.from - Signing account.
 * @returns True if the typed data manages the account's keys.
 */
export type TransactionControllerIsKeyManagementTypedMessageAction = {
  type: `TransactionController:isKeyManagementTypedMessage`;
  handler: TransactionController['isKeyManagementTypedMessage'];
};

/**
 * EXPERIMENTAL. Set whether an unapproved EIP-7702 upgrade transaction also
 * registers a post-quantum key of the account as its only signer, so that
 * later transactions are sent as post-quantum transactions.
 *
 * The keyring of the key must exist.
 *
 * @param request - Request.
 * @param request.disableECDSA - Whether to also permanently disable the
 * account's ECDSA authority. Ignored unless a key is registered.
 * @param request.keyringType - Type of the keyring holding the key, or
 * undefined to not register a key.
 * @param request.transactionId - ID of the upgrade transaction.
 */
export type TransactionControllerSetPQRegistrationAction = {
  type: `TransactionController:setPQRegistration`;
  handler: TransactionController['setPQRegistration'];
};

/**
 * EXPERIMENTAL. Get what the post-quantum key of an EOA signs for the
 * EIP-712 hash of typed data, if the account's signer is the key and it
 * disabled its ECDSA authority, on frame chains. The signature is the
 * prefix returned followed by the key's signature of the hash returned.
 *
 * @param request - Request.
 * @param request.from - Signing account.
 * @param request.hash - EIP-712 hash of the typed data.
 * @param request.networkClientId - ID of the network client of the chain.
 * @returns The hash for the key to sign, the type of the keyring holding
 * the key and the signature prefix, or undefined if the account does not
 * sign with a post-quantum key.
 */
export type TransactionControllerGetPQTypedMessageSigningRequestAction = {
  type: `TransactionController:getPQTypedMessageSigningRequest`;
  handler: TransactionController['getPQTypedMessageSigningRequest'];
};

/**
 * EXPERIMENTAL. Set whether an unapproved transaction is signed with the
 * account's ECDSA key as a standard transaction, even if the account would
 * otherwise send a post-quantum transaction.
 *
 * @param request - Request.
 * @param request.enabled - Whether to force ECDSA signing.
 * @param request.transactionId - ID of the transaction.
 */
export type TransactionControllerSetECDSAForcedAction = {
  type: `TransactionController:setECDSAForced`;
  handler: TransactionController['setECDSAForced'];
};

/**
 * Add a new unapproved transaction to state. Parameters will be validated, a
 * unique transaction ID will be generated, and `gas` and `gasPrice` will be calculated
 * if not provided. A `<tx.id>:unapproved` hub event will be emitted once added.
 *
 * @param txParams - Standard parameters for an Ethereum transaction.
 * @param options - Additional options to control how the transaction is added.
 * @returns Object containing a promise resolving to the transaction hash if approved.
 */
export type TransactionControllerAddTransactionAction = {
  type: `TransactionController:addTransaction`;
  handler: TransactionController['addTransaction'];
};

/**
 * Attempts to cancel a transaction based on its ID by setting its status to "rejected"
 * and emitting a `<tx.id>:finished` hub event.
 *
 * @param transactionId - The ID of the transaction to cancel.
 * @param gasValues - The gas values to use for the cancellation transaction.
 * @param options - The options for the cancellation transaction.
 * @param options.actionId - Unique ID persisted on transaction metadata.
 * @param options.estimatedBaseFee - The estimated base fee of the transaction.
 */
export type TransactionControllerStopTransactionAction = {
  type: `TransactionController:stopTransaction`;
  handler: TransactionController['stopTransaction'];
};

/**
 * Attempts to speed up a transaction increasing transaction gasPrice by ten percent.
 *
 * @param transactionId - The ID of the transaction to speed up.
 * @param gasValues - The gas values to use for the speed up transaction.
 * @param options - The options for the speed up transaction.
 * @param options.actionId - Unique ID persisted on transaction metadata.
 * @param options.estimatedBaseFee - The estimated base fee of the transaction.
 */
export type TransactionControllerSpeedUpTransactionAction = {
  type: `TransactionController:speedUpTransaction`;
  handler: TransactionController['speedUpTransaction'];
};

/**
 * Estimates required gas for a given transaction.
 *
 * @param transaction - The transaction to estimate gas for.
 * @param networkClientId - The network client id to use for the estimate.
 * @param options - Additional options for the estimate.
 * @param options.ignoreDelegationSignatures - Ignore signature errors if submitting delegations to the DelegationManager.
 * @returns The gas and gas price.
 */
export type TransactionControllerEstimateGasAction = {
  type: `TransactionController:estimateGas`;
  handler: TransactionController['estimateGas'];
};

/**
 * Estimates required gas for a batch of transactions.
 *
 * @param request - Request object.
 * @param request.chainId - Chain ID of the transactions.
 * @param request.from - Address of the sender.
 * @param request.transactions - Array of transactions within a batch request.
 * @returns Object containing the gas limit.
 */
export type TransactionControllerEstimateGasBatchAction = {
  type: `TransactionController:estimateGasBatch`;
  handler: TransactionController['estimateGasBatch'];
};

/**
 * Estimates gas for a transaction and applies a buffer.
 *
 * If `multiplier` is `undefined`, the buffer is resolved from the
 * `confirmations_gas_buffer` feature flags for the network and transaction
 * shape, as in the controller's own gas estimation.
 *
 * `simulationFails` does not disable the buffer, unlike the controller's own
 * gas estimation. When estimation fails, `estimatedGas` is the fallback (a
 * fixed value or a percentage of the block gas limit, capped by the chain's
 * `maxGasLimit`); buffering it keeps callers that size amounts from the
 * estimate conservative.
 *
 * @param transaction - The transaction parameters to estimate.
 * @param multiplier - The buffer multiplier, or `undefined` to resolve it
 * from feature flags.
 * @param networkClientId - The network client to estimate on.
 * @returns The gas estimate after buffering, and the simulation failure if
 * the estimate failed.
 */
export type TransactionControllerEstimateGasBufferedAction = {
  type: `TransactionController:estimateGasBuffered`;
  handler: TransactionController['estimateGasBuffered'];
};

/**
 * Updates an existing transaction in state.
 *
 * @param transactionMeta - The new transaction to store in state.
 * @param note - A note or update reason to be logged.
 */
export type TransactionControllerUpdateTransactionAction = {
  type: `TransactionController:updateTransaction`;
  handler: TransactionController['updateTransaction'];
};

/**
 * Updates transaction metadata.
 *
 * @param options - Update options.
 * @param options.transactionId - ID of the transaction to update.
 * @param options.callback - Function that mutates the transaction metadata.
 * @param options.skipResimulate - Whether to skip automatic re-simulation.
 * @returns The updated transaction metadata.
 */
export type TransactionControllerUpdateTransactionMetadataAction = {
  type: `TransactionController:updateTransactionMetadata`;
  handler: TransactionController['updateTransactionMetadata'];
};

/**
 * Mark a transaction as failed, transitioning it through the standard failure
 * path.
 *
 * Unlike `updateTransaction`, this emits the transaction lifecycle events
 * (`transactionFailed`, `transactionStatusUpdated`, `transactionFinished`), so
 * downstream subscribers such as the bridge status controller and metrics are
 * notified. Intended for callers that finalize a transaction out-of-band, for
 * example the smart transactions controller when the relay cancels a smart
 * transaction that never landed on chain.
 *
 * @param transactionId - The ID of the transaction to mark as failed.
 * @param error - The error describing why the transaction failed.
 */
export type TransactionControllerFailTransactionAction = {
  type: `TransactionController:failTransaction`;
  handler: TransactionController['failTransaction'];
};

/**
 * Marks a pending resumed transaction as submitted, using the same
 * event path as a normal publish. Only valid when the transaction is
 * in `approved` or `signed` status; throws otherwise.
 *
 * @param transactionId - ID of the transaction to finalise.
 * @param transactionHash - On-chain hash returned by the resuming controller.
 */
export type TransactionControllerFinalizeResumedTransactionAction = {
  type: `TransactionController:finalizeResumedTransaction`;
  handler: TransactionController['finalizeResumedTransaction'];
};

/**
 * Update the security alert response for a transaction.
 *
 * @param transactionId - ID of the transaction.
 * @param securityAlertResponse - The new security alert response for the transaction.
 */
export type TransactionControllerUpdateSecurityAlertResponseAction = {
  type: `TransactionController:updateSecurityAlertResponse`;
  handler: TransactionController['updateSecurityAlertResponse'];
};

/**
 * Remove transactions from state.
 *
 * @param options - The options bag.
 * @param options.address - Remove transactions from this account only. Defaults to all accounts.
 * @param options.chainId - Remove transactions for the specified chain only. Defaults to all chains.
 */
export type TransactionControllerWipeTransactionsAction = {
  type: `TransactionController:wipeTransactions`;
  handler: TransactionController['wipeTransactions'];
};

/**
 * Adds external provided transaction to state as confirmed transaction.
 *
 * @param transactionMeta - TransactionMeta to add transactions.
 * @param transactionReceipt - TransactionReceipt of the external transaction.
 * @param baseFeePerGas - Base fee per gas of the external transaction.
 */
export type TransactionControllerConfirmExternalTransactionAction = {
  type: `TransactionController:confirmExternalTransaction`;
  handler: TransactionController['confirmExternalTransaction'];
};

/**
 * Update the gas values of a transaction.
 *
 * @param transactionId - The ID of the transaction to update.
 * @param gasValues - Gas values to update.
 * @param gasValues.gas - Same as transaction.gasLimit.
 * @param gasValues.gasLimit - Maxmimum number of units of gas to use for this transaction.
 * @param gasValues.gasPrice - Price per gas for legacy transactions.
 * @param gasValues.maxPriorityFeePerGas - Maximum amount per gas to give to validator as incentive.
 * @param gasValues.maxFeePerGas - Maximum amount per gas to pay for the transaction, including the priority fee.
 * @param gasValues.estimateUsed - Which estimate level was used.
 * @param gasValues.estimateSuggested - Which estimate level that the API suggested.
 * @param gasValues.defaultGasEstimates - The default estimate for gas.
 * @param gasValues.originalGasEstimate - Original estimate for gas.
 * @param gasValues.userEditedGasLimit - The gas limit supplied by user.
 * @param gasValues.userFeeLevel - Estimate level user selected.
 * @returns The updated transactionMeta.
 */
export type TransactionControllerUpdateTransactionGasFeesAction = {
  type: `TransactionController:updateTransactionGasFees`;
  handler: TransactionController['updateTransactionGasFees'];
};

/**
 * Update the previous gas values of a transaction.
 *
 * @param transactionId - The ID of the transaction to update.
 * @param previousGas - Previous gas values to update.
 * @param previousGas.gasLimit - Maximum number of units of gas to use for this transaction.
 * @param previousGas.maxFeePerGas - Maximum amount per gas to pay for the transaction, including the priority fee.
 * @param previousGas.maxPriorityFeePerGas - Maximum amount per gas to give to validator as incentive.
 * @returns The updated transactionMeta.
 */
export type TransactionControllerUpdatePreviousGasParamsAction = {
  type: `TransactionController:updatePreviousGasParams`;
  handler: TransactionController['updatePreviousGasParams'];
};

/**
 * Acquires a nonce lock for the given address on the specified network,
 * ensuring that nonces are assigned sequentially without conflicts.
 *
 * @param address - The account address for which to acquire the nonce lock.
 * @param networkClientId - The ID of the network client to use.
 * @returns A promise that resolves to a nonce lock containing the next nonce and a release function.
 */
export type TransactionControllerGetNonceLockAction = {
  type: `TransactionController:getNonceLock`;
  handler: TransactionController['getNonceLock'];
};

/**
 * Updates the editable parameters of a transaction.
 *
 * @param txId - The ID of the transaction to update.
 * @param params - The editable parameters to update.
 * @param params.containerTypes - Container types applied to the parameters.
 * @param params.data - Data to pass with the transaction.
 * @param params.from - Address to send the transaction from.
 * @param params.gas - Maximum number of units of gas to use for the transaction.
 * @param params.gasPrice - Price per gas for legacy transactions.
 * @param params.maxFeePerGas - Maximum amount per gas to pay for the transaction, including the priority fee.
 * @param params.maxPriorityFeePerGas - Maximum amount per gas to give to validator as incentive.
 * @param params.updateType - Whether to update the transaction type. Defaults to `true`.
 * @param params.to - Address to send the transaction to.
 * @param params.value - Value associated with the transaction.
 * @returns The updated transaction metadata.
 */
export type TransactionControllerUpdateEditableParamsAction = {
  type: `TransactionController:updateEditableParams`;
  handler: TransactionController['updateEditableParams'];
};

/**
 * Update the isActive state of a transaction.
 *
 * @param transactionId - The ID of the transaction to update.
 * @param isActive - The active state.
 */
export type TransactionControllerSetTransactionActiveAction = {
  type: `TransactionController:setTransactionActive`;
  handler: TransactionController['setTransactionActive'];
};

/**
 * Signs and returns the raw transaction data for provided transaction params list.
 *
 * @param listOfTxParams - The list of transaction params to approve.
 * @param opts - Options bag.
 * @param opts.hasNonce - Whether the transactions already have a nonce.
 * @returns The raw transactions.
 */
export type TransactionControllerApproveTransactionsWithSameNonceAction = {
  type: `TransactionController:approveTransactionsWithSameNonce`;
  handler: TransactionController['approveTransactionsWithSameNonce'];
};

/**
 * Update a custodial transaction.
 *
 * @param request - The custodial transaction update request.
 *
 * @returns The updated transaction metadata.
 */
export type TransactionControllerUpdateCustodialTransactionAction = {
  type: `TransactionController:updateCustodialTransaction`;
  handler: TransactionController['updateCustodialTransaction'];
};

/**
 * Search transaction metadata for matching entries.
 *
 * @param opts - Options bag.
 * @param opts.initialList - The transactions to search. Defaults to the current state.
 * @param opts.limit - The maximum number of transactions to return. No limit by default.
 * @param opts.searchCriteria - An object containing values or functions for transaction properties to filter transactions with.
 * @returns An array of transactions matching the provided options.
 */
export type TransactionControllerGetTransactionsAction = {
  type: `TransactionController:getTransactions`;
  handler: TransactionController['getTransactions'];
};

/**
 * Estimates the gas fees for a transaction.
 *
 * @param args - The arguments for estimating gas fees.
 * @param args.transactionParams - The transaction parameters to estimate fees for.
 * @param args.chainId - The chain ID to use. If not provided, the network client ID is used to determine the chain.
 * @param args.networkClientId - The network client ID to use for the estimation.
 * @returns A promise that resolves to the estimated gas fee response.
 */
export type TransactionControllerEstimateGasFeeAction = {
  type: `TransactionController:estimateGasFee`;
  handler: TransactionController['estimateGasFee'];
};

/**
 * Determine the layer 1 gas fee for the given transaction parameters.
 *
 * @param request - The request object.
 * @param request.transactionParams - The transaction parameters to estimate the layer 1 gas fee for.
 * @param request.chainId - The ID of the chain where the transaction will be executed.
 * @param request.networkClientId - The ID of a specific network client to process the transaction.
 * @returns The layer 1 gas fee.
 */
export type TransactionControllerGetLayer1GasFeeAction = {
  type: `TransactionController:getLayer1GasFee`;
  handler: TransactionController['getLayer1GasFee'];
};

/**
 * Removes unapproved transactions from state.
 */
export type TransactionControllerClearUnapprovedTransactionsAction = {
  type: `TransactionController:clearUnapprovedTransactions`;
  handler: TransactionController['clearUnapprovedTransactions'];
};

/**
 * Stop the signing process for a specific transaction.
 * Throws an error causing the transaction status to be set to failed.
 *
 * @param transactionId - The ID of the transaction to stop signing.
 */
export type TransactionControllerAbortTransactionSigningAction = {
  type: `TransactionController:abortTransactionSigning`;
  handler: TransactionController['abortTransactionSigning'];
};

/**
 * Update the transaction data of a single nested transaction within an atomic batch transaction.
 *
 * @param options - The options bag.
 * @param options.transactionId - ID of the atomic batch transaction.
 * @param options.transactionIndex - Index of the nested transaction within the atomic batch transaction.
 * @param options.transactionData - New data to set for the nested transaction.
 * @returns The updated data for the atomic batch transaction.
 */
export type TransactionControllerUpdateAtomicBatchDataAction = {
  type: `TransactionController:updateAtomicBatchData`;
  handler: TransactionController['updateAtomicBatchData'];
};

/**
 * Update the batch transactions associated with a transaction.
 * These transactions will be submitted with the main transaction as a batch.
 *
 * @param request - The request object.
 * @param request.transactionId - The ID of the transaction to update.
 * @param request.batchTransactions - The new batch transactions.
 */
export type TransactionControllerUpdateBatchTransactionsAction = {
  type: `TransactionController:updateBatchTransactions`;
  handler: TransactionController['updateBatchTransactions'];
};

/**
 * Update the selected gas fee token for a transaction.
 *
 * @param transactionId - The ID of the transaction to update.
 * @param contractAddress - The contract address of the selected gas fee token.
 */
export type TransactionControllerUpdateSelectedGasFeeTokenAction = {
  type: `TransactionController:updateSelectedGasFeeToken`;
  handler: TransactionController['updateSelectedGasFeeToken'];
};

/**
 * Update the required transaction IDs for a transaction.
 *
 * @param request - The request object.
 * @param request.transactionId - The ID of the transaction to update.
 * @param request.requiredTransactionIds - The additional required transaction IDs.
 * @param request.append - Whether to append the IDs to any existing values. Defaults to true.
 */
export type TransactionControllerUpdateRequiredTransactionIdsAction = {
  type: `TransactionController:updateRequiredTransactionIds`;
  handler: TransactionController['updateRequiredTransactionIds'];
};

/**
 * Emulate a new transaction.
 *
 * @param transactionId - The transaction ID.
 */
export type TransactionControllerEmulateNewTransactionAction = {
  type: `TransactionController:emulateNewTransaction`;
  handler: TransactionController['emulateNewTransaction'];
};

/**
 * Emulate a transaction update.
 *
 * @param transactionMeta - Transaction metadata.
 */
export type TransactionControllerEmulateTransactionUpdateAction = {
  type: `TransactionController:emulateTransactionUpdate`;
  handler: TransactionController['emulateTransactionUpdate'];
};

/**
 * Retrieve available gas fee tokens for a transaction.
 *
 * @param request - The request object containing transaction details.
 * @returns The list of available gas fee tokens.
 */
export type TransactionControllerGetGasFeeTokensAction = {
  type: `TransactionController:getGasFeeTokens`;
  handler: TransactionController['getGasFeeTokens'];
};

/**
 * Union of all TransactionController action types.
 */
export type TransactionControllerMethodActions =
  | TransactionControllerHandleMethodDataAction
  | TransactionControllerAddTransactionBatchAction
  | TransactionControllerIsAtomicBatchSupportedAction
  | TransactionControllerGetSignerAction
  | TransactionControllerGetPQAccountAddressAction
  | TransactionControllerGetPQAccountDeployParamsAction
  | TransactionControllerGetPQKeyringTypesAction
  | TransactionControllerIsKeyManagementTypedMessageAction
  | TransactionControllerSetPQRegistrationAction
  | TransactionControllerGetPQTypedMessageSigningRequestAction
  | TransactionControllerSetECDSAForcedAction
  | TransactionControllerAddTransactionAction
  | TransactionControllerStopTransactionAction
  | TransactionControllerSpeedUpTransactionAction
  | TransactionControllerEstimateGasAction
  | TransactionControllerEstimateGasBatchAction
  | TransactionControllerEstimateGasBufferedAction
  | TransactionControllerUpdateTransactionAction
  | TransactionControllerUpdateTransactionMetadataAction
  | TransactionControllerFailTransactionAction
  | TransactionControllerFinalizeResumedTransactionAction
  | TransactionControllerUpdateSecurityAlertResponseAction
  | TransactionControllerWipeTransactionsAction
  | TransactionControllerConfirmExternalTransactionAction
  | TransactionControllerUpdateTransactionGasFeesAction
  | TransactionControllerUpdatePreviousGasParamsAction
  | TransactionControllerGetNonceLockAction
  | TransactionControllerUpdateEditableParamsAction
  | TransactionControllerSetTransactionActiveAction
  | TransactionControllerApproveTransactionsWithSameNonceAction
  | TransactionControllerUpdateCustodialTransactionAction
  | TransactionControllerGetTransactionsAction
  | TransactionControllerEstimateGasFeeAction
  | TransactionControllerGetLayer1GasFeeAction
  | TransactionControllerClearUnapprovedTransactionsAction
  | TransactionControllerAbortTransactionSigningAction
  | TransactionControllerUpdateAtomicBatchDataAction
  | TransactionControllerUpdateBatchTransactionsAction
  | TransactionControllerUpdateSelectedGasFeeTokenAction
  | TransactionControllerUpdateRequiredTransactionIdsAction
  | TransactionControllerEmulateNewTransactionAction
  | TransactionControllerEmulateTransactionUpdateAction
  | TransactionControllerGetGasFeeTokensAction;
