import { defaultAbiCoder } from '@ethersproject/abi';
import { add0x, bytesToHex, hexToBytes, remove0x } from '@metamask/utils';
import type { Hex } from '@metamask/utils';
import { keccak256 } from 'ethereum-cryptography/keccak';

import { FrameFlags, FrameMode } from './frame.js';
import type { FrameAccount } from './frame.js';
import { getPQSignatures } from './pq-algorithm.js';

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
    'ML-DSA-44 Keyring': '0x644fAd4B11768342CDa03a9aE42CeF49e3a4bd5F',
    'leanSPHINCS Keyring': '0x918df38365496d7f930650869494eDC5594771b7',
    'SLH-DSA-SHA2-128s Keyring': '0x3e0829019E87dEE11C77d4622bCA9a9DccBaE49c',
  } as Record<string, Hex>,

  /**
   * PQEIP7702StatelessDeleGator deployments, the delegation framework's
   * EIP7702StatelessDeleGator extended with EIP-8130 Keystore validation of
   * frame transactions, keyed by chain ID. Used for upgrades, and adopted
   * with SETCODEFROM by accounts that disable ECDSA.
   */
  delegatorAddresses: {
    '0x539': '0xF270A40e88cc774D18eCFce416621E37c4cBfB1D',
  } as Record<Hex, Hex>,

  /** Canonical EIP-8130 Keystore deployments, keyed by chain ID. */
  keystoreAddresses: {
    '0x539': '0x813012Bd8D971928475235BBac6F0488c4A100AC',
  } as Record<Hex, Hex>,

  /**
   * PQECDSAMigrator deployments, keyed by chain ID. Delegated to by upgrades
   * that also disable ECDSA: it applies the Keystore changes and adopts the
   * DeleGator's code with EIP-8298 SETCODEFROM.
   */
  migratorAddresses: {
    '0x539': '0x86EB57b4AD5cD268A2ea9BBC98119c7c0f3e88Df',
  } as Record<Hex, Hex>,

  /** Gas limits of the VERIFY frame (mempool cap is 100k execution). */
  verifyFrameGas: { execution: 130_000, state: 0 },
};

/**
 * `applySignedAccountChanges(address,(uint8,uint64,(uint8,bytes)[],bytes))`
 * selector of the Keystore, also implemented by the PQECDSAMigrator.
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

/** Keystore `getActorConfig(address,bytes32)` selector. */
const GET_ACTOR_CONFIG_SELECTOR = '0xd1a62df4';

/** Keystore `getChangeSequences(address)` selector. */
const GET_CHANGE_SEQUENCES_SELECTOR = '0x82e5f7c6';

/** `validateFrame()` selector, the VERIFY frame entry point. */
const VALIDATE_FRAME_SELECTOR: Hex = '0x634b01e8';

/** Keystore account change. */
type AccountChange = {
  changeType: number;
  payload: Hex;
};

/** Read-only call of a contract, returning its result. */
export type PQ7702Call = (request: { data: Hex; to: Hex }) => Promise<Hex>;

/**
 * Get the experimental EOA upgraded with EIP-7702 to the PQ EIP-7702
 * DeleGator, or that adopted its code with SETCODEFROM to disable ECDSA.
 *
 * The EOA keeps its address, and its post-quantum key is an actor in the
 * EIP-8130 Keystore, with the algorithm's authenticator. Its VERIFY frame
 * calls `validateFrame()` on itself, which authenticates a single ARBITRARY
 * signature entry holding `authenticator || publicKey || signature` with the
 * Keystore.
 *
 * @param keyringType - Type of the keyring holding the key, which determines
 * the authenticator.
 * @returns Frame account.
 */
export function getPQ7702Account(keyringType: string): FrameAccount {
  const authenticator = getPQ7702AuthenticatorAddress(keyringType);

  return {
    getSignatures: ({ publicKey, signature }) =>
      getPQSignatures({
        publicKey: add0x(remove0x(authenticator) + remove0x(publicKey)),
        signature,
      }),

    getValidationFrames: () => [
      {
        data: VALIDATE_FRAME_SELECTOR,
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
 * Get the PQ ECDSA migrator address on a chain, the authorization address of
 * upgrades that also disable ECDSA.
 *
 * @param chainId - Chain ID.
 * @returns Migrator address, if supported on the chain.
 */
export function getPQ7702MigratorAddress(chainId: Hex): Hex | undefined {
  return PQ_7702_ACCOUNT_CONFIG.migratorAddresses[chainId.toLowerCase() as Hex];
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
 * Whether account code is the PQ EIP-7702 DeleGator's code, adopted with
 * SETCODEFROM by an account that disabled ECDSA.
 *
 * @param request - Request.
 * @param request.chainId - Chain ID.
 * @param request.code - Account code.
 * @param request.getCode - Get the code of an address.
 * @returns True if the account adopted the DeleGator's code.
 */
export async function isPQ7702AdoptedCode({
  chainId,
  code,
  getCode,
}: {
  chainId: Hex;
  code: Hex | undefined;
  getCode: (address: Hex) => Promise<Hex>;
}): Promise<boolean> {
  const delegatorAddress = getPQ7702DelegatorAddress(chainId);

  // Longer than an EIP-7702 delegation indicator.
  if (!delegatorAddress || !code || code.length <= 48) {
    return false;
  }

  return (await getCode(delegatorAddress)).toLowerCase() === code.toLowerCase();
}

/**
 * Get the authenticator of an account's post-quantum key in the EIP-8130
 * Keystore.
 *
 * @param request - Request.
 * @param request.account - Account.
 * @param request.call - Call a contract view.
 * @param request.chainId - Chain ID.
 * @param request.publicKey - Public key, whose keccak256 hash is the actor ID.
 * @returns Authenticator address, or undefined if the key is not an actor of
 * the account.
 */
export async function getPQ7702KeyAuthenticator({
  account,
  call,
  chainId,
  publicKey,
}: {
  account: Hex;
  call: PQ7702Call;
  chainId: Hex;
  publicKey: Hex;
}): Promise<Hex | undefined> {
  const keystore = getPQ7702KeystoreAddress(chainId);

  if (!keystore) {
    return undefined;
  }

  const args = defaultAbiCoder.encode(
    ['address', 'bytes32'],
    [account, keccak256(hexToBytes(publicKey))],
  );

  const result = remove0x(
    (await call({
      data: add0x(remove0x(GET_ACTOR_CONFIG_SELECTOR) + remove0x(args)),
      to: keystore,
    })) ?? '0x',
  );

  if (result.length < 64) {
    return undefined;
  }

  const authenticator = add0x(result.slice(24, 64));

  return BigInt(authenticator) === 0n ? undefined : authenticator;
}

/**
 * Get the next local-channel sequence of an account's EIP-8130 Keystore
 * changes, `localEpoch << 32 | localSequence`.
 *
 * @param request - Request.
 * @param request.account - Account.
 * @param request.call - Call a contract view.
 * @param request.chainId - Chain ID.
 * @returns Sequence.
 * @throws If the Keystore is not supported on the chain.
 */
export async function getPQ7702ChangeSequence({
  account,
  call,
  chainId,
}: {
  account: Hex;
  call: PQ7702Call;
  chainId: Hex;
}): Promise<bigint> {
  const keystore = getPQ7702KeystoreAddress(chainId);

  if (!keystore) {
    throw new Error(`EIP-8130 Keystore is not supported on ${chainId}`);
  }

  const args = defaultAbiCoder.encode(['address'], [account]);

  const result = await call({
    data: add0x(remove0x(GET_CHANGE_SEQUENCES_SELECTOR) + remove0x(args)),
    to: keystore,
  });

  const [, localEpoch, localSequence] = defaultAbiCoder.decode(
    ['uint64', 'uint32', 'uint32'],
    result,
  ) as [unknown, number, number];

  return BigInt(localEpoch) * 2n ** 32n + BigInt(localSequence);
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
 * Get the EIP-8130 Keystore `applySignedAccountChanges` call data
 * registering a post-quantum key on an EOA, sent in the EIP-7702 upgrade
 * transaction to the address from {@link getPQ7702RegisterKeyRecipient}.
 *
 * @param request - Request.
 * @param request.account - Account registering the key.
 * @param request.disableECDSA - Whether to also revoke the EOA's ECDSA actor,
 * in which case the upgrade must delegate to the migrator from
 * {@link getPQ7702MigratorAddress} to also disable its ECDSA authority.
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

  return add0x(
    remove0x(APPLY_SIGNED_ACCOUNT_CHANGES_SELECTOR) + remove0x(args),
  );
}

/**
 * Get the recipient of the EIP-7702 upgrade transaction registering a
 * post-quantum key: the Keystore, or the EOA itself when also disabling
 * ECDSA, so the migrator it delegates to runs SETCODEFROM.
 *
 * @param request - Request.
 * @param request.chainId - Chain ID.
 * @param request.disableECDSA - Whether the upgrade also disables ECDSA.
 * @param request.from - The EOA.
 * @returns Recipient, if supported on the chain.
 */
export function getPQ7702RegisterKeyRecipient({
  chainId,
  disableECDSA,
  from,
}: {
  chainId: Hex;
  disableECDSA: boolean;
  from: Hex;
}): Hex | undefined {
  return disableECDSA ? from : getPQ7702KeystoreAddress(chainId);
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
 * Keystore.
 *
 * @param data - Call data.
 * @returns True if the data applies Keystore changes authorizing a
 * post-quantum actor.
 */
export function isPQ7702RegisterKeyData(data?: string): boolean {
  return Boolean(getPQ7702RegisterKeyKeyringType(data));
}

/**
 * Whether call data also revokes the EOA's ECDSA actor in the Keystore.
 *
 * @param data - Call data.
 * @returns True if the data registers a post-quantum key and revokes the
 * account's own ECDSA actor.
 */
export function isPQ7702DisableECDSAData(data?: string): boolean {
  if (!isPQ7702RegisterKeyData(data)) {
    return false;
  }

  const account = remove0x(data as string)
    .slice(8 + 24, 8 + 64)
    .toLowerCase();

  return (decodeChanges(data) ?? []).some(
    ({ changeType, payload }) =>
      changeType === REVOKE_ACTOR &&
      remove0x(payload).toLowerCase() === account.padStart(64, '0'),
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
 * Decode the changes of `applySignedAccountChanges` call data.
 *
 * @param data - Call data.
 * @returns Changes, or undefined if the data is not such a call.
 */
function decodeChanges(data?: string): AccountChange[] | undefined {
  if (!data?.toLowerCase().startsWith(APPLY_SIGNED_ACCOUNT_CHANGES_SELECTOR)) {
    return undefined;
  }

  try {
    const [, batch] = defaultAbiCoder.decode(
      APPLY_SIGNED_ACCOUNT_CHANGES_TYPES,
      add0x(remove0x(data).slice(8)),
    ) as [unknown, { changes: { changeType: number; payload: Hex }[] }];

    return batch.changes.map(({ changeType, payload }) => ({
      changeType: Number(changeType),
      payload,
    }));
  } catch {
    return undefined;
  }
}
