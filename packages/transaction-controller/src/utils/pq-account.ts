import { defaultAbiCoder } from '@ethersproject/abi';
import { add0x, bytesToHex, hexToBytes, remove0x } from '@metamask/utils';
import type { Hex } from '@metamask/utils';
import { keccak256 } from 'ethereum-cryptography/keccak';

import { FrameFlags, FrameMode } from './eip8141.js';
import type { FrameAccount } from './eip8141.js';
import {
  PQ_7702_ACCOUNT_CONFIG,
  getPQ7702Account,
  getPQ7702AuthenticatorAddress,
  getPQ7702DelegatorAddress,
} from './metamask-sca.js';
import { getPQProofFrameGas } from './pq-algorithm.js';

/**
 * Deployment config of the PQ account on the local devnet.
 *
 * Hardcoded for the PoC. In production these would be signed, per-chain
 * remote feature flags, like the EIP-7702 upgrade contracts.
 */
export const PQ_ACCOUNT_CONFIG = {
  /**
   * Deterministic deployment proxy, which creates the account with CREATE2
   * and a zero salt.
   */
  deployer: '0x4e59b44847b379578588920ca78fbf26c0b4956c' as Hex,

  /** State gas limit of the deploy frame. */
  deployFrameStateGas: 500_000,

  /**
   * Init code template of the account, the delegation framework's
   * `PQAccountInit`. Followed by the delegator, authenticator and actor ID,
   * it writes the key's EIP-8130 Keystore records into the account's own
   * storage, as the Keystore's `createAccount` would, and returns an
   * ERC-1167 proxy to the delegator.
   *
   * Keep in sync with the keyring controller's `PQ_ACCOUNT_INIT_TEMPLATE`,
   * which derives the account addresses; see the golden vector test.
   */
  initCodeTemplate:
    '0x606038605f19015f395f805160208051604080518086528584528186208452308087528287206001600160a01b0385169055600185528287207001000000000000000100000000000000009055848752938052606092831b6001600160601b03191690915292937f7427678b205ea26cd22254b5ebdc924c4bf6f9bb78e436872e49599e979635599190a369363d3d373d3d3d363d7360b01b5f90815260609190911b6001600160601b031916600a526e5af43d82803e903d91602b57fd5bf360881b601e52602d90f3' as Hex,
};

/**
 * EIP-8141 mempool cap of the validation prefix execution gas, PROOF and
 * deploy frames included.
 */
const MAX_VERIFY_GAS = 100_000;

/**
 * Get the experimental post-quantum account for the keys of a keyring type.
 *
 * Created by the deterministic deployer from init code committing to the
 * key, which writes the key's EIP-8130 Keystore records into the account's
 * own storage, as the only actor, an unrestricted admin with the
 * algorithm's authenticator. So its address commits to the key. Its code is
 * a proxy to the PQ EIP-7702 DeleGator, so it validates frame transactions
 * like upgraded EOAs, authenticating its key by DELEGATECALLing the Keystore
 * code. Until created, a deploy frame creates it.
 *
 * @param keyringType - Type of the keyring holding the key, which determines
 * the authenticator.
 * @param chainId - Chain ID.
 * @returns Frame account.
 */
export function getPQAccount(keyringType: string, chainId: Hex): FrameAccount {
  const account = getPQ7702Account(keyringType, chainId);
  const verifyGas = PQ_7702_ACCOUNT_CONFIG.verifyFrameGas.execution;
  const deployGas =
    MAX_VERIFY_GAS - getPQProofFrameGas(keyringType) - verifyGas;

  return {
    getProofs: account.getProofs,

    getValidationFrames: ({ isDeployed, publicKey }) => {
      const [verifyFrame] = account.getValidationFrames({
        chainId,
        isDeployed,
        publicKey,
      });

      if (isDeployed) {
        return [verifyFrame];
      }

      const delegator = getPQ7702DelegatorAddress(chainId);

      if (!delegator) {
        throw new Error(`PQ EIP-7702 DeleGator is not supported on ${chainId}`);
      }

      return [
        {
          data: add0x(
            '00'.repeat(32) +
              remove0x(
                getInitCode({ chainId, delegator, keyringType, publicKey }),
              ),
          ),
          gasLimit: deployGas,
          flags: FrameFlags.None,
          mode: FrameMode.Default,
          stateGasLimit: PQ_ACCOUNT_CONFIG.deployFrameStateGas,
          target: PQ_ACCOUNT_CONFIG.deployer,
          value: 0n,
        },
        verifyFrame,
      ];
    },
  };
}

/**
 * Get the init code creating the account of a key.
 *
 * @param request - Request.
 * @param request.chainId - Chain ID.
 * @param request.delegator - PQ EIP-7702 DeleGator, the proxy implementation.
 * @param request.keyringType - Type of the keyring holding the key.
 * @param request.publicKey - Public key, whose keccak256 hash is the actor ID.
 * @returns Init code.
 */
function getInitCode({
  chainId,
  delegator,
  keyringType,
  publicKey,
}: {
  chainId: Hex;
  delegator: Hex;
  keyringType: string;
  publicKey: Hex;
}): Hex {
  return add0x(
    remove0x(PQ_ACCOUNT_CONFIG.initCodeTemplate) +
      remove0x(
        defaultAbiCoder.encode(
          ['address', 'address', 'bytes32'],
          [
            delegator,
            getPQ7702AuthenticatorAddress(keyringType, chainId),
            bytesToHex(keccak256(hexToBytes(publicKey))),
          ],
        ),
      ),
  );
}
