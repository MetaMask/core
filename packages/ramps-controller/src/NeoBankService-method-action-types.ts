/**
 * This file is auto generated.
 * Do not edit manually.
 */

import type { NeoBankService } from './NeoBankService.js';

/**
 * Fetches an autoramp account via neobank-proxy
 * `GET /neobank/autoramps/{autoramp_id}` (MoonPay
 * `GET /api/autoramps/{autoramp_id}`).
 *
 * @param autorampId - MoonPay / Ramp API autoramp id.
 * @returns Remote snapshot for controller apply/refresh.
 */
export type NeoBankServiceGetAutorampAction = {
  type: `NeoBankService:getAutoramp`;
  handler: NeoBankService['getAutoramp'];
};

/**
 * Fetches autoramp accounts, following MoonPay `cursor` pages until the
 * list is complete.
 *
 * Pass `customerId` to scope the list to one MoonPay customer. Omitting it
 * asks the proxy for the partner-wide list. Each request uses MoonPay's
 * maximum `page_size`.
 *
 * @param params - Optional filters.
 * @param params.customerId - MoonPay customer id.
 * @returns Remote snapshots for every page.
 */
export type NeoBankServiceGetAutorampsAction = {
  type: `NeoBankService:getAutoramps`;
  handler: NeoBankService['getAutoramps'];
};

/**
 * Loads PIX deposit instructions for an autoramp.
 *
 * Calls `GET /neobank/autoramps/{id}` and reads the `type: Pix` rail
 * (`br_code`, `instruction`, optional `pix_key`). Returns null until MoonPay
 * has attached deposit rails (typically once the autoramp is Approved).
 *
 * @param autorampId - MoonPay autoramp id.
 * @returns PIX instructions, or null when the rail is not ready.
 */
export type NeoBankServiceGetPixDepositInstructionsAction = {
  type: `NeoBankService:getPixDepositInstructions`;
  handler: NeoBankService['getPixDepositInstructions'];
};

/**
 * Loads deposit details for an autoramp, whichever rail it has.
 *
 * Calls `GET /neobank/autoramps/{id}` and reads the PIX rail, or else a US
 * bank rail (`ACH`, `Wire`, `RTP`, or `FedNow`), or else the SEPA rail.
 * SEPA details also carry the autoramp's `inbound_payment_reference` as
 * `paymentReference` when MoonPay uses pay-by-reference, and `is_third_party`
 * as `isThirdParty` when the response has one.
 * Returns null until MoonPay has attached a supported rail. MoonPay only
 * verifies the rail at `Approved`, so callers should not show these details
 * before then.
 *
 * @param autorampId - MoonPay autoramp id.
 * @returns Deposit details discriminated by `type`, or null.
 */
export type NeoBankServiceGetDepositInstructionsAction = {
  type: `NeoBankService:getDepositInstructions`;
  handler: NeoBankService['getDepositInstructions'];
};

/**
 * Lists the newest page of transactions for one autoramp via
 * `GET /neobank/autoramp-transactions?autoramp_id=&sort_order=desc`.
 *
 * This is the first page only, not the full history. Poll `status`
 * (`Completed`, `Failed`, …). The deprecated `state` field is ignored.
 *
 * @param autorampId - MoonPay autoramp id.
 * @param options - Optional page size. Omitted requests use the API default.
 * @param options.pageSize - `page_size` query value. Callers that diff
 * status pass 50.
 * @returns Transaction summaries from the newest page.
 */
export type NeoBankServiceListAutorampTransactionsAction = {
  type: `NeoBankService:listAutorampTransactions`;
  handler: NeoBankService['listAutorampTransactions'];
};

/**
 * Registers a Pix address via neobank-proxy `POST /neobank/addresses/pix`.
 * Body is forwarded as opaque JSON (MoonPay address schema).
 *
 * @param body - Pix address registration payload.
 * @param options - Optional idempotency key.
 * @returns Parsed proxy JSON response.
 */
export type NeoBankServiceRegisterPixAddressAction = {
  type: `NeoBankService:registerPixAddress`;
  handler: NeoBankService['registerPixAddress'];
};

/**
 * Fetches an autoramp quote via neobank-proxy `GET /neobank/autoramps/quote`.
 *
 * @param query - Quote query params (forwarded as-is).
 * @returns Parsed proxy JSON response.
 */
export type NeoBankServiceGetAutorampQuoteAction = {
  type: `NeoBankService:getAutorampQuote`;
  handler: NeoBankService['getAutorampQuote'];
};

/**
 * Creates an autoramp from a signed quote via neobank-proxy
 * `POST /neobank/autoramps` (MoonPay `POST /api/autoramps`).
 *
 * @param body - CreateAutoramp / signed-quote payload (forwarded as-is).
 * @param options - Optional idempotency key.
 * @returns Remote snapshot for controller apply/refresh.
 */
export type NeoBankServiceCreateAutorampAction = {
  type: `NeoBankService:createAutoramp`;
  handler: NeoBankService['createAutoramp'];
};

/**
 * Fetches a quote for an existing autoramp via neobank-proxy
 * `GET /neobank/autoramps/{autoramp_id}/quote`.
 *
 * @param autorampId - Autoramp id.
 * @param query - Quote query params (forwarded as-is).
 * @returns Parsed proxy JSON response.
 */
export type NeoBankServiceGetAutorampQuoteForAutorampAction = {
  type: `NeoBankService:getAutorampQuoteForAutoramp`;
  handler: NeoBankService['getAutorampQuoteForAutoramp'];
};

/**
 * Attaches a signed quote to an autoramp via neobank-proxy
 * `POST /neobank/autoramps/{autoramp_id}/quotes`.
 *
 * @param autorampId - Autoramp id.
 * @param body - Quote attachment payload (forwarded as-is).
 * @param options - Optional idempotency key.
 * @returns Parsed proxy JSON response.
 */
export type NeoBankServiceAttachAutorampQuoteAction = {
  type: `NeoBankService:attachAutorampQuote`;
  handler: NeoBankService['attachAutorampQuote'];
};

/**
 * Fetches a customer by partner external id via neobank-proxy
 * `GET /neobank/customers/{external_id}/external`.
 *
 * @param externalId - Partner-assigned external customer id.
 * @returns Parsed proxy JSON response.
 */
export type NeoBankServiceGetCustomerByExternalIdAction = {
  type: `NeoBankService:getCustomerByExternalId`;
  handler: NeoBankService['getCustomerByExternalId'];
};

/**
 * Resolves Iron's internal customer id via neobank-proxy customer lookup,
 * using the MetaMask canonical profile id as the partner `external_id`.
 *
 * @returns Iron's internal customer id.
 */
export type NeoBankServiceGetMoonpayCustomerIdAction = {
  type: `NeoBankService:getMoonpayCustomerId`;
  handler: NeoBankService['getMoonpayCustomerId'];
};

/**
 * Lists the customer's bank-link microdeposits via neobank-proxy
 * `GET /neobank/customers/{customer_id}/microdeposits` (MoonPay
 * `GET /api/customers/{id}/microdeposits`).
 *
 * The customer id is resolved through {@link getMoonpayCustomerId} at most
 * once per service instance; concurrent callers share the in-flight lookup
 * and a failed lookup is retried by the next call. A 404 (from the customer
 * lookup or the list) means there is no customer or no deposits yet and
 * resolves `[]`. Any other non-2xx response throws an {@link HttpError}. The
 * customer lookup is a single attempt: it does not go through the retry
 * policy.
 *
 * @returns MoonPay microdeposits, unmodified.
 */
export type NeoBankServiceGetMicrodepositsAction = {
  type: `NeoBankService:getMicrodeposits`;
  handler: NeoBankService['getMicrodeposits'];
};

/**
 * Reads the customer's rail abilities via neobank-proxy
 * `GET /neobank/customers/{customer_id}/abilities` (MoonPay
 * `GET /api/customers/{id}/abilities`).
 *
 * MoonPay rejects an autoramp create with a 422 when the rail it needs is not
 * `Active`, even for an `Active` customer. The customer id is resolved the
 * same way as in {@link getMicrodeposits}. Any non-2xx response, including a
 * 404 when there is no customer yet, throws an {@link HttpError}.
 *
 * @returns MoonPay customer abilities, unmodified.
 */
export type NeoBankServiceGetCustomerAbilitiesAction = {
  type: `NeoBankService:getCustomerAbilities`;
  handler: NeoBankService['getCustomerAbilities'];
};

/**
 * Checks whether a Monad Money Account address is already registered for the
 * given Iron customer.
 *
 * @param params - Customer id and address to check.
 * @param params.customerId - Iron / MoonPay customer UUID.
 * @param params.address - Money Account address.
 * @returns Active, disabled, or absent registration status.
 */
export type NeoBankServiceGetWalletRegistrationStatusAction = {
  type: `NeoBankService:getWalletRegistrationStatus`;
  handler: NeoBankService['getWalletRegistrationStatus'];
};

/**
 * Submits a signed Monad Money Account ownership proof via neobank-proxy
 * `POST /neobank/addresses/crypto/selfhosted`.
 *
 * @param params - Signed ownership proof.
 * @returns Registered wallet record.
 */
export type NeoBankServiceRegisterSelfHostedWalletAction = {
  type: `NeoBankService:registerSelfHostedWallet`;
  handler: NeoBankService['registerSelfHostedWallet'];
};

/**
 * Gets the status of a VBA migration via neobank-proxy
 * `GET /neobank/v1/vba-migrations/{migrationId}`.
 *
 * @param params - Migration parameters.
 * @param params.migrationId - Deterministic migration id.
 * @param params.previousAddress - Legacy Money Account address.
 * @param params.currentAddress - MPC Money Account address.
 * @returns Migration status and autoramps.
 */
export type NeoBankServiceGetVbaMigrationStatusAction = {
  type: `NeoBankService:getVbaMigrationStatus`;
  handler: NeoBankService['getVbaMigrationStatus'];
};

/**
 * Gets the ownership message for VBA migration via neobank-proxy
 * `GET /neobank/v1/vba-migrations/{migrationId}/ownership-message`.
 *
 * @param params - Migration parameters.
 * @param params.migrationId - Deterministic migration id.
 * @param params.previousAddress - Legacy Money Account address.
 * @param params.currentAddress - MPC Money Account address.
 * @returns The ownership message to sign.
 */
export type NeoBankServiceGetVbaMigrationOwnershipMessageAction = {
  type: `NeoBankService:getVbaMigrationOwnershipMessage`;
  handler: NeoBankService['getVbaMigrationOwnershipMessage'];
};

/**
 * Submits a VBA migration with ownership proof via neobank-proxy
 * `POST /neobank/v1/vba-migrations/{migrationId}`.
 *
 * @param params - Migration submission parameters.
 * @param params.migrationId - Deterministic migration id.
 * @param params.previousAddress - Legacy Money Account address.
 * @param params.currentAddress - MPC Money Account address.
 * @param params.ownershipProof - Signed ownership proof (optional if already registered).
 * @returns Migration status after submission.
 */
export type NeoBankServiceSubmitVbaMigrationAction = {
  type: `NeoBankService:submitVbaMigration`;
  handler: NeoBankService['submitVbaMigration'];
};

/**
 * Union of all NeoBankService action types.
 */
export type NeoBankServiceMethodActions =
  | NeoBankServiceGetAutorampAction
  | NeoBankServiceGetAutorampsAction
  | NeoBankServiceGetPixDepositInstructionsAction
  | NeoBankServiceGetDepositInstructionsAction
  | NeoBankServiceListAutorampTransactionsAction
  | NeoBankServiceRegisterPixAddressAction
  | NeoBankServiceGetAutorampQuoteAction
  | NeoBankServiceCreateAutorampAction
  | NeoBankServiceGetAutorampQuoteForAutorampAction
  | NeoBankServiceAttachAutorampQuoteAction
  | NeoBankServiceGetCustomerByExternalIdAction
  | NeoBankServiceGetMoonpayCustomerIdAction
  | NeoBankServiceGetMicrodepositsAction
  | NeoBankServiceGetCustomerAbilitiesAction
  | NeoBankServiceGetWalletRegistrationStatusAction
  | NeoBankServiceRegisterSelfHostedWalletAction
  | NeoBankServiceGetVbaMigrationStatusAction
  | NeoBankServiceGetVbaMigrationOwnershipMessageAction
  | NeoBankServiceSubmitVbaMigrationAction;
