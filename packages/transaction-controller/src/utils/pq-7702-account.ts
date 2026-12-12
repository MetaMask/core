import { defaultAbiCoder } from '@ethersproject/abi';
import { add0x, bytesToHex, hexToBytes, remove0x } from '@metamask/utils';
import type { Hex } from '@metamask/utils';
import { keccak256 } from 'ethereum-cryptography/keccak';

import { FrameFlags, FrameMode } from './frame.js';
import type { FrameAccount } from './frame.js';
import { getPQClaimKey, getPQProof } from './pq-algorithm.js';

/**
 * Deployment config of the PQ EIP-7702 account on the local devnet.
 *
 * Hardcoded for the PoC. In production these would be signed, per-chain
 * remote feature flags, like the EIP-7702 upgrade contracts.
 */
export const PQ_7702_ACCOUNT_CONFIG = {
  /**
   * EIP-8130 Keystore authenticators of the post-quantum algorithms, keyed by
   * the type of the keyring holding their keys. Deployed with CREATE2, so
   * equal on every chain.
   */
  authenticatorAddresses: {
    'ML-DSA-44 Keyring': '0xf891819cEdF11cdedDAACB18651289E9a2e28739',
    'leanSPHINCS Keyring': '0x5F18CFd4F8B334e606a4D537D91aA2631Aa7eC0f',
    'SLH-DSA-SHA2-128s Keyring': '0xc1B68904f30dfE493dc12BA660151eb08F7C833D',
  } as Record<string, Hex>,

  /**
   * PQEIP7702StatelessDeleGator deployments, the delegation framework's
   * EIP7702StatelessDeleGator extended with EIP-8130 Keystore validation of
   * frame transactions, keyed by chain ID. Used for upgrades, and as the
   * EIP-7851 self-delegate of accounts that disable ECDSA.
   */
  delegatorAddresses: {
    '0x539': '0xfC06B0682304F296Ae04C1c255C3a734d55c1a45',
  } as Record<Hex, Hex>,

  /**
   * Canonical EIP-8130 Keystore deployments, keyed by chain ID. Accounts
   * DELEGATECALL its code, so their Keystore records are in their own
   * storage.
   */
  keystoreAddresses: {
    '0x539': '0x813012Bd8D971928475235BBac6F0488c4A100AC',
  } as Record<Hex, Hex>,

  /**
   * Gas limits of the VERIFY frame, which DELEGATECALLs the Keystore code.
   * Part of the EIP-8141 mempool cap of the validation prefix.
   */
  verifyFrameGas: { execution: 20_000, state: 0 },
};

/**
 * `applySignedAccountChanges(address,(uint8,uint64,(uint8,bytes)[],bytes))`
 * selector of the Keystore.
 */
const APPLY_SIGNED_ACCOUNT_CHANGES_SELECTOR = '0x20c4a62c';

/** ABI types of the `applySignedAccountChanges` arguments. */
const APPLY_SIGNED_ACCOUNT_CHANGES_TYPES = [
  'address',
  'tuple(uint8 channel, uint64 sequence, tuple(uint8 changeType, bytes payload)[] changes, bytes signature)',
];

/** ABI types of an `AuthorizeActor` change payload. */
const AUTHORIZE_ACTOR_PAYLOAD_TYPES = [
  'bytes32',
  'tuple(address authenticator, uint48 expiry, uint16 scope)',
  'bytes',
];

/** Keystore `ChangeType.AuthorizeActor`. */
const AUTHORIZE_ACTOR = 0;

/** Keystore `ChangeType.RevokeActor`. */
const REVOKE_ACTOR = 1;

/** Keystore `AccountChangeChannel.Local`. */
const LOCAL_CHANNEL = 0;

/** Keystore authenticator sentinel of secp256k1 (ECDSA) actors. */
const K1_AUTHENTICATOR = '0x0000000000000000000000000000000000000001';

/**
 * Keystore `SIGNED_ACCOUNT_CHANGES_TYPEHASH`, `keccak256("SignedAccountChangeBatch(address account,uint256 chainId,uint64 sequence,AccountChange[] changes)AccountChange(uint8 changeType,bytes payload)")`.
 */
const SIGNED_ACCOUNT_CHANGES_TYPEHASH: Hex =
  '0xbee0c72c3efba751405b4c241f52736439f7e1e2a804925d36ddc9a6e1aa3614';

/**
 * Keystore `ACCOUNT_CHANGE_TYPEHASH`, `keccak256("AccountChange(uint8 changeType,bytes payload)")`.
 */
const ACCOUNT_CHANGE_TYPEHASH: Hex =
  '0x681f8ef00ffa856a78cc6a384ed51300e5805fdf59f4567ee51634dc39e0cb43';

/**
 * DeleGator `applyKeystoreChanges(bytes)` selector, which applies the
 * Keystore changes to the account's own storage.
 */
const APPLY_KEYSTORE_CHANGES_SELECTOR = '0xa9309d3b';

/**
 * Storage slot of the Keystore's `_actors` mapping,
 * `actorId => account => ActorRecord`, whose first word is the actor config.
 */
const KEYSTORE_ACTORS_SLOT = 0;

/**
 * Storage slot of the Keystore's `_accountState` mapping,
 * `account => AccountState`.
 */
const KEYSTORE_ACCOUNT_STATE_SLOT = 1;

/**
 * DeleGator `registerAndDisableECDSA(bytes)` selector, which applies the
 * Keystore changes and disables ECDSA with EIP-7851 SETSELFDELEGATE.
 */
const REGISTER_AND_DISABLE_ECDSA_SELECTOR = '0x38e73522';

/** `validateFrame()` selector, the VERIFY frame entry point. */
const VALIDATE_FRAME_SELECTOR: Hex = '0x634b01e8';

/** Keystore account change. */
type AccountChange = {
  changeType: number;
  payload: Hex;
};

/** Get a contract's code. */
export type PQ7702GetCode = (address: Hex) => Promise<Hex | undefined>;

/** Get the value of a storage slot of an account. */
export type PQ7702GetStorageAt = (address: Hex, slot: Hex) => Promise<Hex>;

/**
 * Get the experimental EOA upgraded with EIP-7702 to the PQ EIP-7702
 * DeleGator, with or without ECDSA disabled.
 *
 * The EOA keeps its address, and its post-quantum key is an EIP-8130
 * Keystore actor, with the algorithm's authenticator, recorded in its own
 * storage. A PROOF frame proves
 * the key's claim over the signature hash with the algorithm's protocol
 * verifier. Its VERIFY frame calls `validateFrame()` on itself with
 * `authenticator || key`, which authenticates the claim by DELEGATECALLing
 * the Keystore code.
 *
 * @param keyringType - Type of the keyring holding the key, which determines
 * the authenticator.
 * @returns Frame account.
 */
export function getPQ7702Account(keyringType: string): FrameAccount {
  const authenticator = getPQ7702AuthenticatorAddress(keyringType);

  return {
    getProofs: ({ publicKey, signature }) => [
      getPQProof({ keyringType, publicKey, signature }),
    ],

    getValidationFrames: ({ publicKey }) => [
      {
        data: add0x(
          remove0x(VALIDATE_FRAME_SELECTOR) +
            remove0x(authenticator).toLowerCase() +
            remove0x(getPQClaimKey(keyringType, publicKey)),
        ),
        gasLimit: PQ_7702_ACCOUNT_CONFIG.verifyFrameGas.execution,
        flags: FrameFlags.ApproveExecutionAndPayment,
        mode: FrameMode.Verify,
        stateGasLimit: PQ_7702_ACCOUNT_CONFIG.verifyFrameGas.state,
        value: 0n,
      },
    ],
  };
}

/**
 * Get the EIP-8130 Keystore authenticator of a post-quantum keyring's keys.
 *
 * @param keyringType - Keyring type.
 * @returns Authenticator address.
 * @throws If the keyring type is unsupported.
 */
export function getPQ7702AuthenticatorAddress(keyringType: string): Hex {
  const address = PQ_7702_ACCOUNT_CONFIG.authenticatorAddresses[keyringType];

  if (!address) {
    throw new Error(`Unsupported post-quantum keyring type: ${keyringType}`);
  }

  return address;
}

/**
 * Get the type of the keyring holding keys of an EIP-8130 Keystore
 * authenticator.
 *
 * @param authenticator - Authenticator address.
 * @returns Keyring type, or undefined if unsupported.
 */
export function getPQ7702AuthenticatorKeyringType(
  authenticator: string,
): string | undefined {
  return Object.entries(PQ_7702_ACCOUNT_CONFIG.authenticatorAddresses).find(
    ([, address]) => address.toLowerCase() === authenticator.toLowerCase(),
  )?.[0];
}

/**
 * Get the EIP-8130 Keystore address on a chain.
 *
 * @param chainId - Chain ID.
 * @returns Keystore address, if supported on the chain.
 */
export function getPQ7702KeystoreAddress(chainId: Hex): Hex | undefined {
  return PQ_7702_ACCOUNT_CONFIG.keystoreAddresses[chainId.toLowerCase() as Hex];
}

/**
 * Get the PQ EIP-7702 DeleGator address used for upgrades on a chain.
 *
 * @param chainId - Chain ID.
 * @returns Delegator address, if supported on the chain.
 */
export function getPQ7702DelegatorAddress(chainId: Hex): Hex | undefined {
  return PQ_7702_ACCOUNT_CONFIG.delegatorAddresses[
    chainId.toLowerCase() as Hex
  ];
}

/**
 * Whether an address is the PQ EIP-7702 DeleGator on a chain.
 *
 * @param chainId - Chain ID.
 * @param address - Delegation address.
 * @returns True if the address is the delegator.
 */
export function isPQ7702Delegator(chainId: Hex, address: Hex): boolean {
  return (
    getPQ7702DelegatorAddress(chainId)?.toLowerCase() === address.toLowerCase()
  );
}

/**
 * Get the authenticator of an account's post-quantum key, from the EIP-8130
 * Keystore actor config in the account's own storage.
 *
 * @param request - Request.
 * @param request.account - Account.
 * @param request.chainId - Chain ID.
 * @param request.getStorageAt - Get the value of a storage slot.
 * @param request.publicKey - Public key, whose keccak256 hash is the actor ID.
 * @returns Authenticator address, or undefined if the key is not an actor of
 * the account.
 */
export async function getPQ7702KeyAuthenticator({
  account,
  chainId,
  getStorageAt,
  publicKey,
}: {
  account: Hex;
  chainId: Hex;
  getStorageAt: PQ7702GetStorageAt;
  publicKey: Hex;
}): Promise<Hex | undefined> {
  if (!getPQ7702KeystoreAddress(chainId)) {
    return undefined;
  }

  const configSlot = getKeystoreConfigSlot(
    account,
    bytesToHex(keccak256(hexToBytes(publicKey))),
  );

  const config = parseWord(await getStorageAt(account, configSlot));
  const authenticator = config % 2n ** 160n;

  return authenticator === 0n
    ? undefined
    : add0x(authenticator.toString(16).padStart(40, '0'));
}

/**
 * Get the next local-channel sequence of an account's EIP-8130 Keystore
 * changes, `localEpoch << 32 | localSequence`, from the Keystore account
 * state in the account's own storage.
 *
 * @param request - Request.
 * @param request.account - Account.
 * @param request.chainId - Chain ID.
 * @param request.getStorageAt - Get the value of a storage slot.
 * @returns Sequence.
 * @throws If the Keystore is not supported on the chain.
 */
export async function getPQ7702ChangeSequence({
  account,
  chainId,
  getStorageAt,
}: {
  account: Hex;
  chainId: Hex;
  getStorageAt: PQ7702GetStorageAt;
}): Promise<bigint> {
  if (!getPQ7702KeystoreAddress(chainId)) {
    throw new Error(`EIP-8130 Keystore is not supported on ${chainId}`);
  }

  const stateSlot = getKeystoreStateSlot(account);
  const state = parseWord(await getStorageAt(account, stateSlot));

  // `localSequence` is bits 64 to 95, and `localEpoch` bits 96 to 127.
  return (state / 2n ** 64n) % 2n ** 64n;
}

/**
 * Get the types of the post-quantum keyrings whose keys are supported on a
 * chain: the Keystore, DeleGator and the algorithm's authenticator are
 * deployed.
 *
 * @param request - Request.
 * @param request.chainId - Chain ID.
 * @param request.getCode - Get a contract's code.
 * @returns Supported keyring types.
 */
export async function getPQ7702SupportedKeyringTypes({
  chainId,
  getCode,
}: {
  chainId: Hex;
  getCode: PQ7702GetCode;
}): Promise<string[]> {
  const keystore = getPQ7702KeystoreAddress(chainId);
  const delegator = getPQ7702DelegatorAddress(chainId);

  if (!keystore || !delegator) {
    return [];
  }

  const hasCode = async (address: Hex): Promise<boolean> =>
    parseWord(await getCode(address)) !== 0n;

  const [hasKeystore, hasDelegator] = await Promise.all([
    hasCode(keystore),
    hasCode(delegator),
  ]);

  if (!hasKeystore || !hasDelegator) {
    return [];
  }

  const authenticators = Object.entries(
    PQ_7702_ACCOUNT_CONFIG.authenticatorAddresses,
  );

  const supported = await Promise.all(
    authenticators.map(([, address]) => hasCode(address)),
  );

  return authenticators
    .filter((_entry, index) => supported[index])
    .map(([keyringType]) => keyringType);
}

/**
 * Get the digest the EOA signs with ECDSA to apply the EIP-8130 Keystore
 * changes registering its post-quantum key, as the Keystore's
 * `_changesDigest`.
 *
 * @param request - Request.
 * @param request.account - Account registering the key.
 * @param request.chainId - Chain ID.
 * @param request.disableECDSA - Whether to also revoke the EOA's ECDSA actor.
 * @param request.keyringType - Type of the keyring holding the key, which
 * determines the authenticator.
 * @param request.publicKey - Public key.
 * @param request.sequence - Local-channel sequence from
 * {@link getPQ7702ChangeSequence}.
 * @returns Digest.
 */
export function getPQ7702KeyRegistrationHash({
  account,
  chainId,
  disableECDSA = false,
  keyringType,
  publicKey,
  sequence,
}: {
  account: Hex;
  chainId: Hex;
  disableECDSA?: boolean;
  keyringType: string;
  publicKey: Hex;
  sequence: bigint;
}): Hex {
  const changes = getRegisterKeyChanges({
    account,
    disableECDSA,
    keyringType,
    publicKey,
  });

  const changeHashes = changes.map(({ changeType, payload }) =>
    remove0x(
      bytesToHex(
        keccak256(
          hexToBytes(
            defaultAbiCoder.encode(
              ['bytes32', 'uint8', 'bytes32'],
              [
                ACCOUNT_CHANGE_TYPEHASH,
                changeType,
                keccak256(hexToBytes(payload)),
              ],
            ),
          ),
        ),
      ),
    ),
  );

  const encoded = defaultAbiCoder.encode(
    ['bytes32', 'address', 'uint256', 'uint64', 'bytes32'],
    [
      SIGNED_ACCOUNT_CHANGES_TYPEHASH,
      account,
      chainId,
      sequence,
      keccak256(hexToBytes(add0x(changeHashes.join('')))),
    ],
  );

  return bytesToHex(keccak256(hexToBytes(encoded)));
}

/**
 * Get the call data registering a post-quantum key on an EOA, sent in the
 * EIP-7702 upgrade transaction to the EOA itself, from
 * {@link getPQ7702RegisterKeyRecipient}. The EIP-8130 Keystore
 * `applySignedAccountChanges` call data is wrapped in a call of the
 * DeleGator's `applyKeystoreChanges`, or `registerAndDisableECDSA` when also
 * disabling ECDSA, which then runs EIP-7851 SETSELFDELEGATE. The DeleGator
 * DELEGATECALLs the Keystore code, so the changes apply to its own storage.
 *
 * @param request - Request.
 * @param request.account - Account registering the key.
 * @param request.disableECDSA - Whether to also revoke the EOA's ECDSA actor,
 * and disable its ECDSA authority.
 * @param request.keyringType - Type of the keyring holding the key, which
 * determines the authenticator.
 * @param request.publicKey - Public key.
 * @param request.sequence - Local-channel sequence the digest was signed for.
 * @param request.signature - 65-byte ECDSA signature by the EOA of the digest
 * from {@link getPQ7702KeyRegistrationHash}.
 * @returns Call data.
 */
export function getPQ7702RegisterKeyData({
  account,
  disableECDSA = false,
  keyringType,
  publicKey,
  sequence,
  signature,
}: {
  account: Hex;
  disableECDSA?: boolean;
  keyringType: string;
  publicKey: Hex;
  sequence: bigint;
  signature: Hex;
}): Hex {
  const changes = getRegisterKeyChanges({
    account,
    disableECDSA,
    keyringType,
    publicKey,
  });

  const args = defaultAbiCoder.encode(APPLY_SIGNED_ACCOUNT_CHANGES_TYPES, [
    account,
    [
      LOCAL_CHANNEL,
      sequence,
      changes.map(({ changeType, payload }) => [changeType, payload]),
      add0x(remove0x(K1_AUTHENTICATOR) + remove0x(signature)),
    ],
  ]);

  const data = add0x(
    remove0x(APPLY_SIGNED_ACCOUNT_CHANGES_SELECTOR) + remove0x(args),
  );

  const selector = disableECDSA
    ? REGISTER_AND_DISABLE_ECDSA_SELECTOR
    : APPLY_KEYSTORE_CHANGES_SELECTOR;

  return add0x(
    remove0x(selector) + remove0x(defaultAbiCoder.encode(['bytes'], [data])),
  );
}

/**
 * Get the recipient of the EIP-7702 upgrade transaction registering a
 * post-quantum key: the EOA itself, so the DeleGator applies the Keystore
 * changes to its own storage.
 *
 * @param request - Request.
 * @param request.chainId - Chain ID.
 * @param request.from - The EOA.
 * @returns Recipient, if supported on the chain.
 */
export function getPQ7702RegisterKeyRecipient({
  chainId,
  from,
}: {
  chainId: Hex;
  from: Hex;
}): Hex | undefined {
  return getPQ7702KeystoreAddress(chainId) ? from : undefined;
}

/**
 * Get the type of the keyring holding the key registered by call data.
 *
 * @param data - Call data.
 * @returns Keyring type, or undefined if the data does not register a key of
 * a supported algorithm.
 */
export function getPQ7702RegisterKeyKeyringType(
  data?: string,
): string | undefined {
  const changes = decodeChanges(data);

  for (const { changeType, payload } of changes ?? []) {
    if (changeType !== AUTHORIZE_ACTOR) {
      continue;
    }

    const [, config] = defaultAbiCoder.decode(
      AUTHORIZE_ACTOR_PAYLOAD_TYPES,
      payload,
    ) as [unknown, { authenticator: string }];

    const keyringType = getPQ7702AuthenticatorKeyringType(config.authenticator);

    if (keyringType) {
      return keyringType;
    }
  }

  return undefined;
}

/**
 * Whether call data registers a post-quantum key on an EOA with the EIP-8130
 * Keystore, with the DeleGator's `applyKeystoreChanges` or
 * `registerAndDisableECDSA`.
 *
 * @param data - Call data.
 * @returns True if the data applies Keystore changes authorizing a
 * post-quantum actor.
 */
export function isPQ7702RegisterKeyData(data?: string): boolean {
  return Boolean(getPQ7702RegisterKeyKeyringType(data));
}

/**
 * Whether call data registers a post-quantum key and disables ECDSA, with
 * the DeleGator's `registerAndDisableECDSA`.
 *
 * @param data - Call data.
 * @returns True if the data registers a post-quantum key and disables ECDSA.
 */
export function isPQ7702DisableECDSAData(data?: string): boolean {
  return (
    Boolean(
      data?.toLowerCase().startsWith(REGISTER_AND_DISABLE_ECDSA_SELECTOR),
    ) && isPQ7702RegisterKeyData(data)
  );
}

/**
 * Get the Keystore changes registering a post-quantum key.
 *
 * @param request - Request.
 * @param request.account - Account.
 * @param request.disableECDSA - Whether to also revoke the account's ECDSA
 * actor.
 * @param request.keyringType - Keyring type, determining the authenticator.
 * @param request.publicKey - Public key.
 * @returns Changes.
 */
function getRegisterKeyChanges({
  account,
  disableECDSA,
  keyringType,
  publicKey,
}: {
  account: Hex;
  disableECDSA: boolean;
  keyringType: string;
  publicKey: Hex;
}): AccountChange[] {
  const authorize = {
    changeType: AUTHORIZE_ACTOR,
    payload: defaultAbiCoder.encode(AUTHORIZE_ACTOR_PAYLOAD_TYPES, [
      keccak256(hexToBytes(publicKey)),
      [getPQ7702AuthenticatorAddress(keyringType), 0, 0],
      '0x',
    ]) as Hex,
  };

  if (!disableECDSA) {
    return [authorize];
  }

  return [
    authorize,
    {
      changeType: REVOKE_ACTOR,
      payload: defaultAbiCoder.encode(
        ['bytes32'],
        [add0x(remove0x(account).toLowerCase().padStart(64, '0'))],
      ) as Hex,
    },
  ];
}

/**
 * Get the slot of an actor's EIP-8130 Keystore config in an account's own
 * storage, the first word of `_actors[actorId][account]`.
 *
 * @param account - Account.
 * @param actorId - Actor ID.
 * @returns Slot.
 */
function getKeystoreConfigSlot(account: Hex, actorId: Hex): Hex {
  return hashAbi(
    ['address', 'bytes32'],
    [account, hashAbi(['bytes32', 'uint256'], [actorId, KEYSTORE_ACTORS_SLOT])],
  );
}

/**
 * Get the slot of an account's EIP-8130 Keystore state in its own storage,
 * `_accountState[account]`.
 *
 * @param account - Account.
 * @returns Slot.
 */
function getKeystoreStateSlot(account: Hex): Hex {
  return hashAbi(
    ['address', 'uint256'],
    [account, KEYSTORE_ACCOUNT_STATE_SLOT],
  );
}

/**
 * Get the keccak256 hash of ABI-encoded values.
 *
 * @param types - ABI types.
 * @param values - Values.
 * @returns Hash.
 */
function hashAbi(types: string[], values: unknown[]): Hex {
  return bytesToHex(
    keccak256(hexToBytes(defaultAbiCoder.encode(types, values))),
  );
}

/**
 * Parse a hex value, such as a storage word or code, empty values being
 * zero.
 *
 * @param value - Hex value.
 * @returns Value.
 */
function parseWord(value: Hex | undefined): bigint {
  return BigInt(add0x(remove0x(value ?? '0x') || '0'));
}

/**
 * Decode the Keystore changes of `applyKeystoreChanges` or
 * `registerAndDisableECDSA` call data.
 *
 * @param data - Call data.
 * @returns Changes, or undefined if the data is not such a call.
 */
function decodeChanges(data?: string): AccountChange[] | undefined {
  try {
    const selector = data?.toLowerCase().slice(0, 10);

    if (
      !data ||
      (selector !== APPLY_KEYSTORE_CHANGES_SELECTOR &&
        selector !== REGISTER_AND_DISABLE_ECDSA_SELECTOR)
    ) {
      return undefined;
    }

    const [keystoreData] = defaultAbiCoder.decode(
      ['bytes'],
      add0x(remove0x(data).slice(8)),
    ) as [string];

    if (
      !keystoreData
        .toLowerCase()
        .startsWith(APPLY_SIGNED_ACCOUNT_CHANGES_SELECTOR)
    ) {
      return undefined;
    }

    const [, batch] = defaultAbiCoder.decode(
      APPLY_SIGNED_ACCOUNT_CHANGES_TYPES,
      add0x(remove0x(keystoreData).slice(8)),
    ) as [unknown, { changes: { changeType: number; payload: Hex }[] }];

    return batch.changes.map(({ changeType, payload }) => ({
      changeType: Number(changeType),
      payload,
    }));
  } catch {
    return undefined;
  }
}
