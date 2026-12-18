import { hexToNumber } from '@metamask/byte-utils';
import type { Hex } from '@metamask/byte-utils';

import {
  CLAIM_PROOF_CLOCK_SKEW,
  MOONPAY_WALLET_OWNERSHIP_PATTERN,
} from './constants.js';
import type { MfaRequirement, MfaWhitelistConfig } from './types.js';
import {
  decodeUtf8,
  isFresh,
  isSameHex,
  requireMfa,
  whitelisted,
} from './utils.js';

/** Signed by `MoneyAccountUpgradeController` to associate the address with CHOMP. */
const CHOMP_AUTHENTICATION_PATTERN =
  /^CHOMP Authentication (?<timestamp>\d{13})$/u;

/** Signed by Mobile's `RewardsController.registerMoneyAccountBinding`. */
const REWARDS_BINDING_PATTERN =
  /^metamask-rewards:money-account-binding:[^:\s]+:(?<address>0x[0-9a-f]{40}):(?<timestamp>\d{13})$/u;

/** Signed by Mobile's `CardController.linkMoneyAccountCard`. */
const CARD_SIGN_IN_PATTERN = new RegExp(
  [
    '^(?<domain>\\S+) wants you to sign in with your Ethereum account:',
    '(?<address>0x[0-9a-fA-F]{40})',
    '',
    'Prove address ownership',
    '',
    'URI: (?<uri>\\S+)',
    'Version: 1',
    'Chain ID: (?<chainId>\\d+)',
    'Nonce: \\S+',
    'Issued At: (?<issuedAt>\\S+)',
    'Expiration Time: (?<expirationTime>\\S+)$',
  ].join('\n'),
  'u',
);

/** Signed by `MoneyAccountUpgradeController` to link the MPC Money Account to the account it replaces. */
const CHOMP_SUCCESSOR_PATTERN = new RegExp(
  [
    '^(?<domain>\\S+) wants you to sign in with your Ethereum account:',
    '(?<address>0x[0-9a-fA-F]{40})',
    '',
    'Associate (?<successor>0x[0-9a-fA-F]{40}) as the successor of (?<predecessor>0x[0-9a-fA-F]{40}) for CHOMP Money Account migration\\.',
    '',
    'URI: (?<uri>\\S+)',
    'Version: 1',
    'Chain ID: (?<chainId>\\d+)',
    'Nonce: \\S+',
    'Issued At: (?<issuedAt>\\S+)',
    'Expiration Time: (?<expirationTime>\\S+)',
    'Request ID: \\S+',
    'Resources:',
    '- urn:chomp:profile:\\S+',
    '- urn:chomp:purpose:ASSOCIATE_SUCCESSOR',
    '- urn:chomp:predecessor:(?<resourcePredecessor>0x[0-9a-fA-F]{40})$',
  ].join('\n'),
  'u',
);

/**
 * The Rewards backend's claim proof challenge, signed by the address that
 * earned the rewards. The earning address is its `namespace:address` key.
 */
const REWARDS_CLAIM_PROOF_PATTERN = new RegExp(
  [
    '^MetaMask Rewards - authorize a claim of mUSD earnings',
    'Earning address: eip155:(?<earningAddress>0x[0-9a-fA-F]{40})',
    'Amount: \\d+ mUSD base units',
    'Pay to: (?<payTo>0x[0-9a-fA-F]{40})',
    'Claim intent: \\S+',
    'Expires: (?<expires>\\S+)$',
  ].join('\n'),
  'u',
);

type PersonalMessageContext = {
  address: Hex;
  config: MfaWhitelistConfig;
  maxMessageAge: number;
  now: number;
};

/**
 * Parses an ISO 8601 timestamp in the exact form `Date.prototype.toISOString`
 * produces.
 *
 * @param value - The timestamp.
 * @returns The time in milliseconds, or `undefined` if the value isn't in
 * that form.
 */
function parseIsoTimestamp(value: string): number | undefined {
  const time = Date.parse(value);
  if (Number.isNaN(time) || new Date(time).toISOString() !== value) {
    return undefined;
  }
  return time;
}

/**
 * Whether a sign-in message was issued recently and has not expired.
 *
 * @param groups - The named groups, with `issuedAt` and `expirationTime`.
 * @param now - The current time in milliseconds.
 * @param maxMessageAge - The maximum message age in milliseconds.
 * @returns Whether the message is fresh.
 */
function isFreshSignIn(
  groups: Record<string, string>,
  now: number,
  maxMessageAge: number,
): boolean {
  const issuedAt = parseIsoTimestamp(groups.issuedAt);
  const expirationTime = parseIsoTimestamp(groups.expirationTime);
  return (
    issuedAt !== undefined &&
    expirationTime !== undefined &&
    isFresh(issuedAt, now, maxMessageAge) &&
    expirationTime > issuedAt &&
    expirationTime - issuedAt <= maxMessageAge &&
    now <= expirationTime
  );
}

/**
 * Checks the card provider sign-in message. It only proves ownership of the
 * address; funding the card needs a separate approval, which requires MFA.
 *
 * @param groups - The named groups of {@link CARD_SIGN_IN_PATTERN}.
 * @param context - The request context.
 * @param context.address - The Money Account address.
 * @param context.config - The whitelist config.
 * @param context.maxMessageAge - The maximum message age in milliseconds.
 * @param context.now - The current time in milliseconds.
 * @returns Whether MFA is required.
 */
function getCardSignInRequirement(
  groups: Record<string, string>,
  { address, config, maxMessageAge, now }: PersonalMessageContext,
): MfaRequirement {
  const { cardSignInDomain } = config;
  if (!cardSignInDomain || groups.domain !== cardSignInDomain) {
    return requireMfa('Sign-in message is not for the card sign-in domain');
  }
  if (groups.uri !== `https://${cardSignInDomain}`) {
    return requireMfa('Sign-in message URI does not match its domain');
  }
  if (!isSameHex(groups.address, address)) {
    return requireMfa('Sign-in message is not for the Money Account');
  }
  if (groups.chainId !== String(hexToNumber(config.chainId))) {
    return requireMfa('Sign-in message is not for the Money Account chain');
  }

  if (!isFreshSignIn(groups, now, maxMessageAge)) {
    return requireMfa('Sign-in message is expired or not fresh');
  }

  return whitelisted('card-sign-in');
}

/**
 * Checks the CHOMP message that links the MPC Money Account, as successor, to
 * the Money Account it replaces. Moving the funds needs the predecessor's own
 * signature, so this only links the two addresses.
 *
 * @param groups - The named groups of {@link CHOMP_SUCCESSOR_PATTERN}.
 * @param context - The request context.
 * @param context.address - The Money Account address.
 * @param context.config - The whitelist config.
 * @param context.maxMessageAge - The maximum message age in milliseconds.
 * @param context.now - The current time in milliseconds.
 * @returns Whether MFA is required.
 */
function getChompSuccessorRequirement(
  groups: Record<string, string>,
  { address, config, maxMessageAge, now }: PersonalMessageContext,
): MfaRequirement {
  const { chompSignInDomain } = config;
  if (!chompSignInDomain || groups.domain !== chompSignInDomain) {
    return requireMfa('Sign-in message is not for the CHOMP domain');
  }
  if (groups.uri !== `https://${chompSignInDomain}/`) {
    return requireMfa('Sign-in message URI does not match its domain');
  }
  if (
    !isSameHex(groups.address, address) ||
    !isSameHex(groups.successor, address)
  ) {
    return requireMfa('Sign-in message is not for the Money Account');
  }
  if (!isSameHex(groups.predecessor, groups.resourcePredecessor)) {
    return requireMfa('Sign-in message names two predecessors');
  }
  if (groups.chainId !== String(hexToNumber(config.chainId))) {
    return requireMfa('Sign-in message is not for the Money Account chain');
  }
  if (!isFreshSignIn(groups, now, maxMessageAge)) {
    return requireMfa('Sign-in message is expired or not fresh');
  }

  return whitelisted('chomp-successor-association');
}

/**
 * Checks the Rewards claim proof. It only proves the Money Account earned the
 * rewards and asks for them to be paid to itself. The payout stays in the
 * Money Account as long as the Rewards backend pays to the signed `Pay to`.
 *
 * @param groups - The named groups of {@link REWARDS_CLAIM_PROOF_PATTERN}.
 * @param context - The request context.
 * @param context.address - The Money Account address.
 * @param context.maxMessageAge - The maximum message age in milliseconds.
 * @param context.now - The current time in milliseconds.
 * @returns Whether MFA is required.
 */
function getRewardsClaimProofRequirement(
  groups: Record<string, string>,
  { address, maxMessageAge, now }: PersonalMessageContext,
): MfaRequirement {
  if (
    !isSameHex(groups.earningAddress, address) ||
    !isSameHex(groups.payTo, address)
  ) {
    return requireMfa('Rewards claim proof is not for the Money Account');
  }

  const expires = parseIsoTimestamp(groups.expires);
  if (
    expires === undefined ||
    now > expires ||
    expires - now > maxMessageAge + CLAIM_PROOF_CLOCK_SKEW
  ) {
    return requireMfa('Rewards claim proof is expired or expires too late');
  }

  return whitelisted('rewards-claim-proof');
}

/**
 * Checks whether a date in DD/MM/YYYY format is a valid calendar date and
 * is within one day of the current time (yesterday, today, or tomorrow UTC).
 *
 * @param day - The day string (01-31).
 * @param month - The month string (01-12).
 * @param year - The year string.
 * @param now - The current time in milliseconds.
 * @returns Whether the date is valid and fresh.
 */
function isFreshDate(
  day: string,
  month: string,
  year: string,
  now: number,
): boolean {
  const dayNum = Number(day);
  const monthNum = Number(month);
  const yearNum = Number(year);

  const messageDate = new Date(Date.UTC(yearNum, monthNum - 1, dayNum));
  if (
    messageDate.getUTCDate() !== dayNum ||
    messageDate.getUTCMonth() !== monthNum - 1 ||
    messageDate.getUTCFullYear() !== yearNum
  ) {
    return false;
  }

  const nowDate = new Date(now);
  const yesterdayDate = new Date(now - 24 * 60 * 60 * 1000);
  const tomorrowDate = new Date(now + 24 * 60 * 60 * 1000);

  const messageDateStr = `${messageDate.getUTCFullYear()}-${String(messageDate.getUTCMonth() + 1).padStart(2, '0')}-${String(messageDate.getUTCDate()).padStart(2, '0')}`;
  const yesterdayStr = `${yesterdayDate.getUTCFullYear()}-${String(yesterdayDate.getUTCMonth() + 1).padStart(2, '0')}-${String(yesterdayDate.getUTCDate()).padStart(2, '0')}`;
  const todayStr = `${nowDate.getUTCFullYear()}-${String(nowDate.getUTCMonth() + 1).padStart(2, '0')}-${String(nowDate.getUTCDate()).padStart(2, '0')}`;
  const tomorrowStr = `${tomorrowDate.getUTCFullYear()}-${String(tomorrowDate.getUTCMonth() + 1).padStart(2, '0')}-${String(tomorrowDate.getUTCDate()).padStart(2, '0')}`;

  return (
    messageDateStr === yesterdayStr ||
    messageDateStr === todayStr ||
    messageDateStr === tomorrowStr
  );
}

/**
 * Checks the MoonPay wallet ownership message. It proves the Money Account
 * signed a message for its own address to register it with MoonPay.
 *
 * @param groups - The named groups of {@link MOONPAY_WALLET_OWNERSHIP_PATTERN}.
 * @param context - The request context.
 * @param context.address - The Money Account address.
 * @param context.now - The current time in milliseconds.
 * @returns Whether MFA is required.
 */
function getMoonPayOwnershipRequirement(
  groups: Record<string, string>,
  { address, now }: PersonalMessageContext,
): MfaRequirement {
  if (!isSameHex(groups.address, address)) {
    return requireMfa('MoonPay ownership message is not for the Money Account');
  }

  if (!isFreshDate(groups.day, groups.month, groups.year, now)) {
    return requireMfa('MoonPay ownership date is not fresh');
  }

  return whitelisted('moonpay-wallet-ownership');
}

/**
 * Determines whether a personal message requires MFA.
 *
 * Whitelisted are the CHOMP authentication message, the CHOMP successor
 * association message, the card provider sign-in message and the Rewards
 * binding message, each with a fresh timestamp. At worst, signing them
 * without MFA lets someone tie the Money Account to another CHOMP profile or
 * Rewards subscription, which can deny service but not move funds.
 *
 * Also whitelisted is the Rewards claim proof, which has an expiry instead of
 * an issue time: it must not have expired and must expire within
 * `maxMessageAge` plus one minute. Signing it leads to a payout, so the proof
 * must name the Money Account as both the earning address and `Pay to`. That
 * keeps the payout in the Money Account as long as the Rewards backend pays
 * to the signed `Pay to`, which it does but this check can't enforce.
 *
 * @param message - The message as hex-encoded UTF-8.
 * @param context - The request context.
 * @returns Whether MFA is required.
 */
export function getPersonalMessageMfaRequirement(
  message: unknown,
  context: PersonalMessageContext,
): MfaRequirement {
  const text = decodeUtf8(message);
  if (text === undefined) {
    return requireMfa('Message is not hex-encoded UTF-8');
  }

  const { address, maxMessageAge, now } = context;

  const chomp = CHOMP_AUTHENTICATION_PATTERN.exec(text)?.groups;
  if (chomp) {
    return isFresh(Number(chomp.timestamp), now, maxMessageAge)
      ? whitelisted('chomp-authentication')
      : requireMfa('CHOMP authentication timestamp is not fresh');
  }

  const rewards = REWARDS_BINDING_PATTERN.exec(text)?.groups;
  if (rewards) {
    if (!isSameHex(rewards.address, address)) {
      return requireMfa('Rewards binding is not for the Money Account');
    }
    return isFresh(Number(rewards.timestamp), now, maxMessageAge)
      ? whitelisted('rewards-binding')
      : requireMfa('Rewards binding timestamp is not fresh');
  }

  const claimProof = REWARDS_CLAIM_PROOF_PATTERN.exec(text)?.groups;
  if (claimProof) {
    return getRewardsClaimProofRequirement(claimProof, context);
  }

  const chompSuccessor = CHOMP_SUCCESSOR_PATTERN.exec(text)?.groups;
  if (chompSuccessor) {
    return getChompSuccessorRequirement(chompSuccessor, context);
  }

  const cardSignIn = CARD_SIGN_IN_PATTERN.exec(text)?.groups;
  if (cardSignIn) {
    return getCardSignInRequirement(cardSignIn, context);
  }

  const moonPayOwnership = MOONPAY_WALLET_OWNERSHIP_PATTERN.exec(text)?.groups;
  if (moonPayOwnership) {
    return getMoonPayOwnershipRequirement(moonPayOwnership, context);
  }

  return requireMfa('Message does not match a whitelisted format');
}
