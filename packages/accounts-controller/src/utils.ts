import { KeyringType } from '@metamask/keyring-api/v2';
import type { KeyringObject } from '@metamask/keyring-controller';
import { KeyringTypes } from '@metamask/keyring-controller';
import type { InternalAccount } from '@metamask/keyring-internal-api';
import type { Infer } from '@metamask/superstruct';
import { is, number, string, type } from '@metamask/superstruct';
import { hexToBytes } from '@metamask/utils';
import { sha256 } from 'ethereum-cryptography/sha256';
import { v4 as uuid } from 'uuid';

import type { AccountId } from './AccountsController.js';

// This is exported by the `uuid` package, but not importable in ESM.
type V4Options = Exclude<Parameters<typeof uuid>[0], undefined>;

/**
 * Returns the name of the keyring type.
 *
 * @param keyringType - The type of the keyring.
 * @returns The name of the keyring type.
 */
export function keyringTypeToName(keyringType: string): string {
  switch (keyringType) {
    case KeyringTypes.simple: {
      return 'Account';
    }
    case KeyringTypes.hd: {
      return 'Account';
    }
    case KeyringTypes.trezor: {
      return 'Trezor';
    }
    case KeyringTypes.oneKey: {
      return 'OneKey';
    }
    case KeyringTypes.ledger: {
      return 'Ledger';
    }
    case KeyringTypes.lattice: {
      return 'Lattice';
    }
    case KeyringTypes.qr: {
      return 'QR';
    }
    case KeyringType.Snap:
    case KeyringTypes.snap: {
      return 'Snap Account';
    }
    case KeyringType.WatchOnly: {
      return 'Watch-only Account';
    }
    // NOTE: We don't use those keyrings/accounts within this controller. However, since this
    // function only use the keyring type to return a name, we still support it here in case
    // clients need it.
    // FIXME: This should probably live in the `KeyringController` package instead.
    case KeyringTypes.money: {
      return 'Money';
    }
    case KeyringTypes.mpcMoney: {
      return 'MPC Money';
    }
    case KeyringTypes.mpc: {
      return 'MPC';
    }
    case 'ML-DSA-65 Keyring': {
      return 'ML-DSA-65';
    }
    case 'leanSPHINCS Keyring': {
      return 'leanSPHINCS';
    }
    case 'SLH-DSA-SHA2-128s Keyring': {
      return 'SLH-DSA';
    }
    case 'ML-DSA-65 Monad Keyring': {
      return 'Monad ML-DSA-65';
    }
    case 'SLH-DSA-SHA2-128s Monad Keyring': {
      return 'Monad SLH-DSA';
    }
    default: {
      throw new Error(`Unknown keyring ${keyringType}`);
    }
  }
}

/**
 * Generates a UUID v4 options from a given Ethereum address.
 *
 * @param address - The Ethereum address to generate the UUID from.
 * @returns The UUID v4 options.
 */
export function getUUIDOptionsFromAddressOfNormalAccount(
  address: string,
): V4Options {
  const v4options = {
    random: sha256(hexToBytes(address)).slice(0, 16),
  };

  return v4options;
}

/**
 * Generates a UUID from a given Ethereum address.
 *
 * @param address - The Ethereum address to generate the UUID from.
 * @returns The generated UUID.
 */
export function getUUIDFromAddressOfNormalAccount(address: string): string {
  return uuid(getUUIDOptionsFromAddressOfNormalAccount(address));
}

/**
 * Check if a keyring type is considered a "normal" keyring.
 *
 * @param keyringType - The account's keyring type.
 * @returns True if the keyring type is considered a "normal" keyring, false otherwise.
 */
export function isNormalKeyringType(
  keyringType: KeyringTypes | string,
): boolean {
  return (
    !isSnapKeyringType(keyringType) &&
    !isSnapKeyringV2Type(keyringType) &&
    !isSkippedKeyringType(keyringType)
  );
}

/**
 * Check if a keyring type is a Snap keyring.
 *
 * @param keyringType - The account's keyring type.
 * @returns True if the keyring type is considered a Snap keyring, false otherwise.
 */
export function isSnapKeyringType(keyringType: KeyringTypes | string): boolean {
  return keyringType === (KeyringTypes.snap as string);
}

/**
 * Check if a keyring type is a Snap keyring.
 *
 * @param keyringType - The account's keyring type.
 * @returns True if the keyring type is considered a Snap keyring, false otherwise.
 */
export function isSnapKeyringV2Type(
  keyringType: KeyringTypes | KeyringType | string,
): boolean {
  return keyringType === (KeyringType.Snap as string);
}

/**
 * Check if a keyring type is a watch-only keyring.
 *
 * @param keyringType - The account's keyring type.
 * @returns True if the keyring type is considered a watch-only keyring, false otherwise.
 */
export function isWatchOnlyKeyringType(
  keyringType: KeyringTypes | KeyringType | string,
): boolean {
  return keyringType === (KeyringType.WatchOnly as string);
}

/**
 * Check if a keyring type is a simple keyring.
 *
 * @param keyringType - The account's keyring type.
 * @returns True if the keyring type is considered a simple keyring, false otherwise.
 */
export function isSimpleKeyringType(
  keyringType: KeyringTypes | string,
): boolean {
  return keyringType === (KeyringTypes.simple as string);
}

/**
 * Check if a keyring is a HD keyring.
 *
 * @param keyringType - The account's keyring type.
 * @returns True if the keyring is a HD keyring, false otherwise.
 */
export function isHdKeyringType(keyringType: KeyringTypes | string): boolean {
  return keyringType === (KeyringTypes.hd as string);
}

/**
 * Check if a keyring type is a Money keyring.
 *
 * @param keyringType - The account's keyring type.
 * @returns True if the keyring type is a Money keyring, false otherwise.
 */
export function isMoneyKeyringType(
  keyringType: KeyringTypes | string,
): boolean {
  return keyringType === (KeyringTypes.money as string);
}

/**
 * Check if a keyring type is a MPC Money keyring.
 *
 * @param keyringType - The account's keyring type.
 * @returns True if the keyring type is a MPC Money keyring, false otherwise.
 */
export function isMpcMoneyKeyringType(
  keyringType: KeyringTypes | string,
): boolean {
  return keyringType === (KeyringTypes.mpcMoney as string);
}

/**
 * Check if a keyring type is a skipped keyring (Money or MPC Money keyring).
 *
 * A skipped keyring is one that should be ignored during account
 * re-synchronization with the `KeyringController` (through `:stateChange` events
 * or `updateAccounts` calls).
 *
 * @param keyringType - The account's keyring type.
 * @returns True if the keyring type is considered a skipped keyring, false otherwise.
 */
export function isSkippedKeyringType(
  keyringType: KeyringTypes | string,
): boolean {
  return isMoneyKeyringType(keyringType) || isMpcMoneyKeyringType(keyringType);
}

/**
 * Get the derivation path for the index of an account within a EVM HD keyring.
 *
 * @param index - The account index.
 * @returns The derivation path.
 */
export function getEvmDerivationPathForIndex(index: number): string {
  const purpose = '44';
  const coinType = '60'; // Ethereum.
  return `m/${purpose}'/${coinType}'/0'/0/${index}`;
}

/**
 * Get the group index from a keyring object (EVM HD keyring only) and an address.
 *
 * @param keyring - The keyring object.
 * @param address - The address to match.
 * @returns The group index for that address, undefined if not able to match the address.
 */
export function getEvmGroupIndexFromAddressIndex(
  keyring: KeyringObject,
  address: string,
): number | undefined {
  // TODO: Remove this function once EVM HD keyrings start using the new unified
  // keyring API.

  // NOTE: We mostly put that logic in a separate function so we can easily add coverage
  // for (supposedly) unreachable code path.

  if (!isHdKeyringType(keyring.type)) {
    // We cannot extract the group index from non-HD keyrings.
    return undefined;
  }

  // We need to find the account index from its HD keyring. We assume those
  // accounts are ordered, thus we can use their index to compute their
  // derivation path and group index.
  const groupIndex = keyring.accounts.findIndex(
    // NOTE: This is ok to use `toLowerCase` here, since we're only dealing
    // with EVM addresses.
    (accountAddress) => accountAddress.toLowerCase() === address.toLowerCase(),
  );

  // If for some reason, we cannot find this address, then the caller made a mistake
  // and it did not use the proper keyring object. For now, we do not fail and just
  // consider this account as "simple account".
  if (groupIndex === -1) {
    console.warn(`! Unable to get group index for HD account: "${address}"`);
    return undefined;
  }

  return groupIndex;
}

/**
 * HD keyring account for Snap accounts that handles non-EVM HD accounts. (e.g the
 * Solana Snap).
 *
 * NOTE: We use `superstruct.type` here `superstruct.object` since it allows
 * extra-properties than a Snap might add in its `options`.
 */
export const HdSnapKeyringAccountOptionsStruct = type({
  entropySource: string(),
  index: number(),
  derivationPath: string(),
});
export type HdSnapKeyringAccountOptions = Infer<
  typeof HdSnapKeyringAccountOptionsStruct
>;

/**
 * HD keyring account for Snap accounts that handles non-EVM HD accounts.
 */
export type HdSnapKeyringAccount = InternalAccount & {
  options: InternalAccount['options'] & HdSnapKeyringAccountOptions;
};

/**
 * Check if an account is an HD Snap keyring account.
 *
 * @param account - Snap keyring account.
 * @returns True if valid, false otherwise.
 */
export function isHdSnapKeyringAccount(
  account: InternalAccount,
): account is HdSnapKeyringAccount {
  return is(account.options, HdSnapKeyringAccountOptionsStruct);
}

export function constructAccountIdByAddress(
  accountsMap: Record<AccountId, InternalAccount>,
): Record<string, AccountId> {
  const accounts = Object.values(accountsMap);
  return accounts.reduce<Record<string, AccountId>>((acc, account) => {
    acc[account.address] = account.id;
    return acc;
  }, {});
}
