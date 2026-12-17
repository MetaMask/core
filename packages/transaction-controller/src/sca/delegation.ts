import { defaultAbiCoder } from '@ethersproject/abi';
import { add0x, bytesToHex, hexToBytes, remove0x } from '@metamask/utils';
import type { Hex } from '@metamask/utils';
import { keccak256 } from 'ethereum-cryptography/keccak';

import type { TransactionProof } from '../types.js';
import {
  getPQClaimKey,
  getPQProof,
  getPQVerifierAddress,
} from '../utils/pq-algorithm.js';
import { getMessageHash } from './abi.js';
import {
  getPQScaChain,
  getPQSignerVerifier,
  getPQSignerVerifierKeyringType,
} from './config.js';

/**
 * lean-account's ERC-1271 claim signature, accepted when every signer of the
 * account has a claim over the message hash in the transaction.
 */
const CLAIM_SIGNATURE = '01';

/**
 * Length of the prefix of a signature from {@link getPQDelegationSignature},
 * `0x01 || verifier || claimKey`, before the proof.
 */
const SIGNATURE_PREFIX_LENGTH = 53;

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

  /** Proof of the key over the delegation's EIP-712 hash. */
  proof: Hex;

  /** lean-account message hash of the delegation's EIP-712 hash. */
  messageHash: Hex;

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
 * Get the signature of a delegation, or other EIP-712 typed data, by the
 * post-quantum key of an account, for its ERC-1271 validation in a frame
 * transaction.
 *
 * Experimental. The PQ Lean DeleGator accepts lean-account's claim signature
 * `0x01` when every signer of the account has a claim over the account's
 * message hash of the hash, from {@link getMessageHash}, in the transaction.
 * So the signature returned carries the key's proof of the message hash,
 * `0x01 || verifier || claimKey || proof`, which the wallet crops to `0x01`
 * and moves into a PROOF frame when redeeming, keeping the key out of the
 * execution layer.
 *
 * @param request - Request.
 * @param request.chainId - Chain ID.
 * @param request.keyringType - Type of the keyring holding the key.
 * @param request.publicKey - Public key.
 * @param request.signature - Signature of the message hash.
 * @returns Signature.
 */
export function getPQDelegationSignature({
  chainId,
  keyringType,
  publicKey,
  signature,
}: {
  chainId: Hex;
  keyringType: string;
  publicKey: Hex;
  signature: Hex;
}): Hex {
  return add0x(
    remove0x(
      getPQDelegationSignaturePrefix({ chainId, keyringType, publicKey }),
    ) + remove0x(signature),
  );
}

/**
 * Get the part of a signature from {@link getPQDelegationSignature} before the
 * key's signature of the message hash: `0x01 || verifier || claimKey`, then
 * the start of the proof, such as the public key.
 *
 * @param request - Request.
 * @param request.chainId - Chain ID.
 * @param request.keyringType - Type of the keyring holding the key.
 * @param request.publicKey - Public key.
 * @returns Signature prefix.
 */
export function getPQDelegationSignaturePrefix({
  chainId,
  keyringType,
  publicKey,
}: {
  chainId: Hex;
  keyringType: string;
  publicKey: Hex;
}): Hex {
  const { proof } = getPQProof({ keyringType, publicKey, signature: '0x' });

  return add0x(
    CLAIM_SIGNATURE +
      remove0x(getPQSignerVerifier(keyringType, chainId)).toLowerCase() +
      remove0x(getPQClaimKey(keyringType, publicKey)) +
      remove0x(proof as Hex),
  );
}

/**
 * Find the post-quantum delegation signatures in the data of a
 * `redeemDelegations` call to the DelegationManager.
 *
 * Experimental. Each signature from {@link getPQDelegationSignature} is
 * cropped to the claim signature `0x01`, and its proof returned for a PROOF
 * frame over the delegator's message hash of the delegation's EIP-712 hash.
 *
 * @param request - Request.
 * @param request.chainId - Chain ID.
 * @param request.data - Transaction data.
 * @param request.to - Recipient, the DelegationManager.
 * @returns Data with the signatures cropped, and their proofs, or undefined
 * if the data has no post-quantum delegation signature.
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
  const chain = getPQScaChain(chainId);

  if (
    !to ||
    !chain ||
    to.toLowerCase() !== chain.delegationManager.toLowerCase() ||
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
      const keyringType = getPQSignerVerifierKeyringType(
        add0x(signature.slice(2, 42)),
      );

      if (
        !keyringType ||
        !chain.keyringTypes.includes(keyringType) ||
        !signature.startsWith(CLAIM_SIGNATURE) ||
        signature.length <= SIGNATURE_PREFIX_LENGTH * 2
      ) {
        return delegation;
      }

      const delegator = delegation.delegator.toLowerCase() as Hex;

      proofs.push({
        claimKey: add0x(signature.slice(42, SIGNATURE_PREFIX_LENGTH * 2)),
        delegator,
        messageHash: getMessageHash({
          account: delegator,
          chainId,
          hash: keccak(
            `0x1901${remove0x(domainHash)}${remove0x(getDelegationHash(delegation))}`,
          ),
        }),
        proof: add0x(signature.slice(SIGNATURE_PREFIX_LENGTH * 2)),
        verifier: getPQVerifierAddress(keyringType),
      });

      return { ...delegation, signature: add0x(CLAIM_SIGNATURE) };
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
 * Get the extra PROOF frames of post-quantum delegation signatures, each
 * proving its key's claim over the delegator's message hash of the
 * delegation's EIP-712 hash.
 *
 * @param proofs - Delegation proofs.
 * @returns Proofs of the PROOF frames.
 */
export function getDelegationProofFrames(
  proofs: DelegationProof[],
): TransactionProof[] {
  return proofs.map(({ claimKey, messageHash, proof, verifier }) => ({
    key: claimKey,
    message: messageHash,
    proof,
    verifier,
  }));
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
