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
 * Fetches the caller's autoramp accounts, following MoonPay `cursor` pages
 * until the list is complete. neobank-proxy scopes the list to the caller's
 * customer from the verified JWT. Each request uses MoonPay's maximum
 * `page_size`. Withdrawal autoramps (a fiat destination or a crypto source)
 * are left out: they are not deposit routes.
 *
 * @returns Remote snapshots of the deposit autoramps on every page.
 */
export type NeoBankServiceGetAutorampsAction = {
  type: `NeoBankService:getAutoramps`;
  handler: NeoBankService['getAutoramps'];
};

/**
 * Fetches the caller's withdrawal autoramps (a fiat destination or a crypto
 * source) from the same list as {@link NeoBankService.getAutoramps}. A 404
 * means there is no customer yet and resolves `[]`.
 *
 * @returns The withdrawal autoramps on every page, unmodified.
 */
export type NeoBankServiceGetWithdrawalAutorampsAction = {
  type: `NeoBankService:getWithdrawalAutoramps`;
  handler: NeoBankService['getWithdrawalAutoramps'];
};

/**
 * Fetches one withdrawal autoramp via neobank-proxy
 * `GET /neobank/autoramps/{autoramp_id}`, never from the cache.
 *
 * @param autorampId - MoonPay autoramp id.
 * @returns The autoramp, unmodified.
 */
export type NeoBankServiceGetWithdrawalAutorampAction = {
  type: `NeoBankService:getWithdrawalAutoramp`;
  handler: NeoBankService['getWithdrawalAutoramp'];
};

/**
 * Creates a withdrawal autoramp via neobank-proxy `POST /neobank/autoramps`.
 * For a recipient that already has an open withdrawal autoramp, the proxy
 * returns that one. A refusal throws an {@link HttpError} whose message
 * carries the proxy's `code` (e.g. `AUTORAMP_LIMIT_REACHED`).
 *
 * @param body - Market create body, e.g. from `buildWithdrawalAutorampRequest`.
 * @param options - Optional idempotency key.
 * @returns The autoramp, unmodified.
 */
export type NeoBankServiceCreateWithdrawalAutorampAction = {
  type: `NeoBankService:createWithdrawalAutoramp`;
  handler: NeoBankService['createWithdrawalAutoramp'];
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
 * Fetches the caller's customer via neobank-proxy `GET /neobank/customers/me`,
 * where the proxy resolves the caller from the verified JWT `sub`.
 *
 * @returns Parsed proxy JSON response.
 */
export type NeoBankServiceGetCustomerAction = {
  type: `NeoBankService:getCustomer`;
  handler: NeoBankService['getCustomer'];
};

/**
 * Resolves Iron's internal customer id via neobank-proxy `GET /neobank/customers/me`.
 *
 * @returns Iron's internal customer id.
 */
export type NeoBankServiceGetMoonpayCustomerIdAction = {
  type: `NeoBankService:getMoonpayCustomerId`;
  handler: NeoBankService['getMoonpayCustomerId'];
};

/**
 * Lists the caller's bank-link microdeposits via neobank-proxy
 * `GET /neobank/customers/me/microdeposits` (MoonPay
 * `GET /api/customers/{id}/microdeposits`).
 *
 * A 404 means there is no customer or no deposits yet and resolves `[]`.
 * Any other non-2xx response throws an {@link HttpError}.
 *
 * @returns MoonPay microdeposits, unmodified.
 */
export type NeoBankServiceGetMicrodepositsAction = {
  type: `NeoBankService:getMicrodeposits`;
  handler: NeoBankService['getMicrodeposits'];
};

/**
 * Reads the caller's rail abilities via neobank-proxy
 * `GET /neobank/customers/me/abilities` (MoonPay
 * `GET /api/customers/{id}/abilities`).
 *
 * MoonPay rejects an autoramp create with a 422 when the rail it needs is not
 * `Active`, even for an `Active` customer. Any non-2xx response, including a
 * 404 when there is no customer yet, throws an {@link HttpError}.
 *
 * @returns MoonPay customer abilities, unmodified.
 */
export type NeoBankServiceGetCustomerAbilitiesAction = {
  type: `NeoBankService:getCustomerAbilities`;
  handler: NeoBankService['getCustomerAbilities'];
};

/**
 * Saves a US bank account for withdrawals via neobank-proxy
 * `POST /neobank/addresses/fiat` (MoonPay `POST /api/addresses/fiat`). The
 * proxy sets the caller's customer id and only accepts USD by ACH. A refusal
 * throws an {@link HttpError} whose message carries the proxy's `code`.
 *
 * @param body - MoonPay `RegisterFiatAddressRequest` payload.
 * @param options - Optional idempotency key.
 * @returns The saved bank account, `RegistrationPending` until accepted.
 */
export type NeoBankServiceRegisterFiatAddressAction = {
  type: `NeoBankService:registerFiatAddress`;
  handler: NeoBankService['registerFiatAddress'];
};

/**
 * Lists the caller's saved US bank accounts via neobank-proxy
 * `GET /neobank/addresses/fiat`. A 404 means there is no customer yet and
 * resolves `[]`.
 *
 * @returns Every saved bank account, unmodified.
 */
export type NeoBankServiceGetFiatAddressesAction = {
  type: `NeoBankService:getFiatAddresses`;
  handler: NeoBankService['getFiatAddresses'];
};

/**
 * Lists the caller's saved Pix keys via neobank-proxy
 * `GET /neobank/addresses/pix`. A 404 means there is no customer yet and
 * resolves `[]`.
 *
 * @returns Every saved Pix key, unmodified.
 */
export type NeoBankServiceGetPixAddressesAction = {
  type: `NeoBankService:getPixAddresses`;
  handler: NeoBankService['getPixAddresses'];
};

/**
 * Looks up the holder and bank of a Pix key via neobank-proxy
 * `POST /neobank/pix-key-info`, without saving it. Lookups are limited per
 * customer, so this is never retried, and the key stays out of URLs and the
 * query cache. A refusal throws an {@link HttpError} whose message carries
 * the proxy's `code` (e.g. `PIX_KEY_NOT_FOUND`).
 *
 * @param params - The key to look up.
 * @param params.pixKeyType - Pix key type.
 * @param params.pixKey - The key as the user entered it.
 * @returns The key's holder name and bank.
 */
export type NeoBankServiceLookUpPixKeyAction = {
  type: `NeoBankService:lookUpPixKey`;
  handler: NeoBankService['lookUpPixKey'];
};

/**
 * Reads how much the caller may still withdraw via neobank-proxy
 * `GET /neobank/spending-limit`.
 *
 * @returns The withdrawal limit, in the currency MoonPay enforces it in.
 */
export type NeoBankServiceGetWithdrawalLimitAction = {
  type: `NeoBankService:getWithdrawalLimit`;
  handler: NeoBankService['getWithdrawalLimit'];
};

/**
 * Estimates a withdrawal from mUSD on Monad via neobank-proxy
 * `GET /neobank/autoramps/quotes-preview`. A refusal throws an
 * {@link HttpError} whose message carries the proxy's `code` (e.g.
 * `AMOUNT_TOO_LOW`).
 *
 * @param params - Payout currency and exactly one amount.
 * @returns The estimate: amounts, rate and fees.
 */
export type NeoBankServiceGetWithdrawalQuotePreviewAction = {
  type: `NeoBankService:getWithdrawalQuotePreview`;
  handler: NeoBankService['getWithdrawalQuotePreview'];
};

/**
 * Checks whether a Monad Money Account address is already registered for the
 * caller's Iron customer.
 *
 * @param params - Address to check.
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
 * Union of all NeoBankService action types.
 */
export type NeoBankServiceMethodActions =
  | NeoBankServiceGetAutorampAction
  | NeoBankServiceGetAutorampsAction
  | NeoBankServiceGetWithdrawalAutorampsAction
  | NeoBankServiceGetWithdrawalAutorampAction
  | NeoBankServiceCreateWithdrawalAutorampAction
  | NeoBankServiceGetPixDepositInstructionsAction
  | NeoBankServiceGetDepositInstructionsAction
  | NeoBankServiceListAutorampTransactionsAction
  | NeoBankServiceRegisterPixAddressAction
  | NeoBankServiceGetAutorampQuoteAction
  | NeoBankServiceCreateAutorampAction
  | NeoBankServiceGetAutorampQuoteForAutorampAction
  | NeoBankServiceAttachAutorampQuoteAction
  | NeoBankServiceGetCustomerAction
  | NeoBankServiceGetMoonpayCustomerIdAction
  | NeoBankServiceGetMicrodepositsAction
  | NeoBankServiceGetCustomerAbilitiesAction
  | NeoBankServiceRegisterFiatAddressAction
  | NeoBankServiceGetFiatAddressesAction
  | NeoBankServiceGetPixAddressesAction
  | NeoBankServiceLookUpPixKeyAction
  | NeoBankServiceGetWithdrawalLimitAction
  | NeoBankServiceGetWithdrawalQuotePreviewAction
  | NeoBankServiceGetWalletRegistrationStatusAction
  | NeoBankServiceRegisterSelfHostedWalletAction;
