import { defaultAbiCoder } from '@ethersproject/abi';
import { add0x, bytesToHex, hexToBytes, remove0x } from '@metamask/utils';
import type { Hex } from '@metamask/utils';
import { keccak256 } from 'ethereum-cryptography/keccak';

import type { TransactionControllerMessenger } from '../TransactionController.js';
import type { TransactionProof } from '../types.js';
import { getPQVerifierAddress } from './pq-algorithm.js';
import { getPQChain } from './pq-chain.js';
import { rpcRequest } from './provider.js';

/** Selector of the EIP-8130 Keystore `envelopeDigest(uint8,address,bytes32)`. */
export const ENVELOPE_DIGEST_SELECTOR = '0x823268e3';

/** Keystore signature type of a signature by an actor. */
const ENVELOPE_SIGNATURE_TYPE_ACTOR = 1;

/** Length of the Keystore envelope `0x01 || authenticator || claimKey`. */
const ENVELOPE_LENGTH = 53;

/** Selector of `redeemDelegations(bytes[],bytes32[],bytes[])`. */
const REDEEM_DELEGATIONS_SELECTOR = '0xcef6d209';

const REDEEM_DELEGATIONS_TYPES = ['bytes[]', 'bytes32[]', 'bytes[]'];

const DELEGATIONS_TYPE =
  'tuple(address delegate, address delegator, bytes32 authority, tuple(address enforcer, bytes terms, bytes args)[] caveats, uint256 salt, bytes signature)[]';

const CAVEAT_TYPEHASH = keccakText('Caveat(address enforcer,bytes terms)');

const DELEGATION_TYPEHASH = keccakText(
  'Delegation(address delegate,address delegator,bytes32 authority,Caveat[] caveats,uint256 salt)Caveat(address enforcer,bytes terms)',
);

const DOMAIN_TYPEHASH = keccakText(
  'EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)',
);

/** A post-quantum delegation signature found in a transaction's data. */
export type DelegationProof = {
  /** Claim key of the signing key. */
  claimKey: Hex;

  /** Delegator that signed the delegation. */
  delegator: Hex;

  /** Proof of the key over the delegator's envelope digest. */
  proof: Hex;

  /** EIP-712 hash of the delegation. */
  typedHash: Hex;

  /** Protocol verifier of the key's algorithm. */
  verifier: Hex;
};

type Caveat = { args: string; enforcer: string; terms: string };

type Delegation = {
  authority: string;
  caveats: Caveat[];
  delegate: string;
  delegator: string;
  salt: { toHexString: () => string };
  signature: string;
};

/**
 * Find the post-quantum delegation signatures in the data of a
 * `redeemDelegations` call, on chains with EIP-8130 Keystore authenticators.
 *
 * Experimental. A post-quantum delegation signature is the Keystore envelope
 * `0x01 || authenticator || claimKey` followed by the proof of the key, as
 * returned by `eth_signTypedData_v4`. The authenticator only accepts the
 * envelope in a frame transaction with a PROOF frame of the key over the
 * delegator's envelope digest. So each signature is cropped to the envelope,
 * and its proof returned for a PROOF frame, keeping the key out of the
 * execution layer.
 *
 * @param request - Request.
 * @param request.chainId - Chain ID.
 * @param request.data - Transaction data.
 * @param request.to - Recipient, the DelegationManager.
 * @returns Data with the signatures cropped to their envelope, and their
 * proofs, or undefined if the data has no post-quantum delegation signature.
 */
export function cropDelegationProofs({
  chainId,
  data,
  to,
}: {
  chainId: Hex;
  data?: string;
  to?: string;
}): { data: Hex; proofs: DelegationProof[] } | undefined {
  const authenticators = Object.entries(
    getPQChain(chainId)?.authenticators ?? {},
  );

  if (
    !to ||
    !authenticators.length ||
    !data?.toLowerCase().startsWith(REDEEM_DELEGATIONS_SELECTOR)
  ) {
    return undefined;
  }

  let decoded;

  try {
    decoded = defaultAbiCoder.decode(
      REDEEM_DELEGATIONS_TYPES,
      add0x(data.slice(REDEEM_DELEGATIONS_SELECTOR.length)),
    );
  } catch {
    return undefined;
  }

  const [contexts, modes, executions] = decoded as [
    string[],
    string[],
    string[],
  ];
  const domainHash = getDomainHash(chainId, to as Hex);
  const proofs: DelegationProof[] = [];

  const croppedContexts = contexts.map((context) => {
    const [delegations] = defaultAbiCoder.decode(
      [DELEGATIONS_TYPE],
      context,
    ) as [Delegation[]];

    const cropped = delegations.map((delegation) => {
      const signature = remove0x(delegation.signature).toLowerCase();
      const authenticator = add0x(signature.slice(2, 42));

      const keyringType = authenticators.find(
        ([, address]) => address.toLowerCase() === authenticator,
      )?.[0];

      if (
        !keyringType ||
        !signature.startsWith('01') ||
        signature.length <= ENVELOPE_LENGTH * 2
      ) {
        return delegation;
      }

      proofs.push({
        claimKey: add0x(signature.slice(42, ENVELOPE_LENGTH * 2)),
        delegator: delegation.delegator.toLowerCase() as Hex,
        proof: add0x(signature.slice(ENVELOPE_LENGTH * 2)),
        typedHash: keccak(
          `0x1901${remove0x(domainHash)}${remove0x(getDelegationHash(delegation))}`,
        ),
        verifier: getPQVerifierAddress(keyringType),
      });

      return {
        ...delegation,
        signature: add0x(signature.slice(0, ENVELOPE_LENGTH * 2)),
      };
    });

    return defaultAbiCoder.encode(
      [DELEGATIONS_TYPE],
      [
        cropped.map((delegation) => [
          delegation.delegate,
          delegation.delegator,
          delegation.authority,
          delegation.caveats.map(({ args, enforcer, terms }) => [
            enforcer,
            terms,
            args,
          ]),
          delegation.salt,
          delegation.signature,
        ]),
      ],
    );
  });

  if (!proofs.length) {
    return undefined;
  }

  return {
    data: add0x(
      remove0x(REDEEM_DELEGATIONS_SELECTOR) +
        remove0x(
          defaultAbiCoder.encode(REDEEM_DELEGATIONS_TYPES, [
            croppedContexts,
            modes,
            executions,
          ]),
        ),
    ),
    proofs,
  };
}

/**
 * Get the extra PROOF frames of the post-quantum delegation signatures in a
 * transaction's data, each proving its delegator's envelope digest.
 *
 * @param request - Request.
 * @param request.keystore - Keystore address.
 * @param request.messenger - Controller messenger.
 * @param request.networkClientId - ID of the network client of the chain.
 * @param request.proofs - Delegation proofs.
 * @returns Proofs of the PROOF frames.
 */
export async function getDelegationProofFrames({
  keystore,
  messenger,
  networkClientId,
  proofs,
}: {
  keystore: Hex;
  messenger: TransactionControllerMessenger;
  networkClientId: string;
  proofs: DelegationProof[];
}): Promise<TransactionProof[]> {
  return await Promise.all(
    proofs.map(async ({ claimKey, delegator, proof, typedHash, verifier }) => ({
      key: claimKey,
      message: (await rpcRequest({
        messenger,
        networkClientId,
        method: 'eth_call',
        params: [
          { data: getEnvelopeDigestData(delegator, typedHash), to: keystore },
          'latest',
        ],
      })) as Hex,
      proof,
      verifier,
    })),
  );
}

/**
 * Get the data of a call to the Keystore's `envelopeDigest`, the digest a
 * post-quantum actor key of an account signs for a hash.
 *
 * @param account - Account.
 * @param hash - Hash.
 * @returns Call data.
 */
export function getEnvelopeDigestData(account: Hex, hash: Hex): Hex {
  return add0x(
    remove0x(ENVELOPE_DIGEST_SELECTOR) +
      ENVELOPE_SIGNATURE_TYPE_ACTOR.toString(16).padStart(64, '0') +
      remove0x(account).toLowerCase().padStart(64, '0') +
      remove0x(hash),
  );
}

/**
 * Get the EIP-712 struct hash of a delegation.
 *
 * @param delegation - Delegation.
 * @returns Hash.
 */
function getDelegationHash(delegation: Delegation): Hex {
  const caveatHashes = delegation.caveats.map(({ enforcer, terms }) =>
    remove0x(
      keccak(
        defaultAbiCoder.encode(
          ['bytes32', 'address', 'bytes32'],
          [CAVEAT_TYPEHASH, enforcer, keccak(terms)],
        ),
      ),
    ),
  );

  return keccak(
    defaultAbiCoder.encode(
      ['bytes32', 'address', 'address', 'bytes32', 'bytes32', 'uint256'],
      [
        DELEGATION_TYPEHASH,
        delegation.delegate,
        delegation.delegator,
        delegation.authority,
        keccak(add0x(caveatHashes.join(''))),
        delegation.salt,
      ],
    ),
  );
}

/**
 * Get the EIP-712 domain hash of a DelegationManager.
 *
 * @param chainId - Chain ID.
 * @param delegationManager - DelegationManager address.
 * @returns Hash.
 */
function getDomainHash(chainId: Hex, delegationManager: Hex): Hex {
  return keccak(
    defaultAbiCoder.encode(
      ['bytes32', 'bytes32', 'bytes32', 'uint256', 'address'],
      [
        DOMAIN_TYPEHASH,
        keccakText('DelegationManager'),
        keccakText('1'),
        chainId,
        delegationManager,
      ],
    ),
  );
}

/**
 * Hash hex data with keccak256.
 *
 * @param data - Data.
 * @returns Hash.
 */
function keccak(data: string): Hex {
  return bytesToHex(keccak256(hexToBytes(data)));
}

/**
 * Hash text with keccak256.
 *
 * @param text - Text.
 * @returns Hash.
 */
function keccakText(text: string): Hex {
  return bytesToHex(keccak256(new TextEncoder().encode(text)));
}
