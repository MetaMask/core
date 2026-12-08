import { publicToAddress } from '@ethereumjs/util';
import { HdKeyring } from '@metamask/eth-hd-keyring';
import { bytesToHex, hexToBytes } from '@metamask/utils';
import type { Hex } from '@metamask/utils';

import type { FrameTransactionKeyring } from '../types.js';
import { ML_DSA_44, getPQSignatureAlgorithm } from './algorithm.js';
import type { PQKeyPair, PQSignatureAlgorithm } from './algorithm.js';
import { derivePQKeyPair, derivePQRoot } from './derivation.js';

/**
 * Separate from the PQ keyring domain, so the public key of an upgraded EOA
 * cannot be linked on-chain to a PQ account from the same SRP. Suffixed with
 * the algorithm name, so each algorithm uses independent keys.
 */
const ROOT_DOMAIN_PREFIX = 'MetaMask HD PQ v1';

/** Maximum HD index searched beyond the keyring's account count. */
const INDEX_SEARCH_MARGIN = 20;

/**
 * Get frame transaction support for the accounts of an HD keyring, such as
 * EOAs upgraded with EIP-7702 to an account validating post-quantum
 * signatures.
 *
 * HD account `i` (ECDSA key at `<hdPath>/i`) pairs with the post-quantum key
 * at index `i`, derived from the same SRP through an independent path. Both
 * keys are therefore restored by the SRP alone, and no ECDSA key reveals the
 * post-quantum key. The keyring holds no post-quantum state: callers pass the
 * algorithm each account uses, and each algorithm has independent keys.
 *
 * @param keyring - HD keyring.
 * @param algorithms - Supported signature algorithms. Defaults to ML-DSA-44.
 * @returns Frame transaction methods for the keyring's accounts, using
 * ML-DSA-44 if no algorithm is passed.
 */
export function getHDFrameTransactionKeyring(
  keyring: HdKeyring,
  algorithms: PQSignatureAlgorithm[] = [ML_DSA_44],
): Required<FrameTransactionKeyring> {
  const getKeyPair = async (
    address: Hex,
    algorithm: PQSignatureAlgorithm,
  ): Promise<PQKeyPair> => {
    const { root, seed } = keyring;

    if (!root || !seed) {
      throw new Error('HD keyring is not initialized');
    }

    const accountCount = (await keyring.getAccounts()).length;
    const normalizedAddress = address.toLowerCase();

    for (let index = 0; index < accountCount + INDEX_SEARCH_MARGIN; index++) {
      const { publicKey } = root.deriveChild(index);

      if (
        publicKey &&
        bytesToHex(publicToAddress(publicKey, true)) === normalizedAddress
      ) {
        return await derivePQKeyPair(
          algorithm,
          derivePQRoot(`${ROOT_DOMAIN_PREFIX} ${algorithm.name}`, seed),
          index,
        );
      }
    }

    throw new Error(`HD account not found: ${address}`);
  };

  const getAlgorithm = (name = ML_DSA_44.name): PQSignatureAlgorithm =>
    getPQSignatureAlgorithm(algorithms, name);

  return {
    getFramePublicKey: async (address, algorithmName) =>
      bytesToHex(
        (await getKeyPair(address, getAlgorithm(algorithmName))).publicKey,
      ),

    signFrameTransactionHash: async (address, hash, algorithmName) => {
      const algorithm = getAlgorithm(algorithmName);
      const { secretKey } = await getKeyPair(address, algorithm);
      return bytesToHex(await algorithm.sign(hexToBytes(hash), secretKey));
    },
  };
}

/**
 * Get the frame transaction methods of a keyring: its own, or derived for HD
 * keyrings.
 *
 * @param keyring - Keyring.
 * @param algorithms - Signature algorithms supported for HD keyrings.
 * @returns Frame transaction methods, which may be unsupported.
 */
export function getFrameTransactionKeyring(
  keyring: FrameTransactionKeyring & { type?: string },
  algorithms?: PQSignatureAlgorithm[],
): FrameTransactionKeyring {
  if (
    keyring.type === HdKeyring.type &&
    !keyring.getFramePublicKey &&
    !keyring.signFrameTransactionHash
  ) {
    return getHDFrameTransactionKeyring(
      keyring as unknown as HdKeyring,
      algorithms,
    );
  }

  return keyring;
}
