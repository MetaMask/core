import { defaultAbiCoder } from '@ethersproject/abi';
import type { Hex } from '@metamask/utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { TransactionControllerMessenger } from '../TransactionController.js';
import {
  ENVELOPE_DIGEST_SELECTOR,
  cropDelegationProofs,
  getDelegationProofFrames,
  getEnvelopeDigestData,
} from './delegation-proofs.js';
import { rpcRequest } from './provider.js';

vi.mock('./provider.js');

const AUTHENTICATOR_MOCK = '0xc4a8ca7cd1cbf6252a9750d4a6697817cd7cbeb3';
const CHAIN_ID_MOCK = '0x539';
const CLAIM_KEY_MOCK: Hex = `0x${'cd'.repeat(32)}`;
const DELEGATE_MOCK: Hex = `0x${'22'.repeat(20)}`;
const DELEGATION_MANAGER_MOCK = '0x78E141FD52ed37EBB239A3F75d1C3B14B05d2724';
const DELEGATOR_MOCK: Hex = `0x${'11'.repeat(20)}`;
const DIGEST_MOCK: Hex = `0x${'ef'.repeat(32)}`;
const ENVELOPE_MOCK: Hex = `0x01${AUTHENTICATOR_MOCK.slice(2)}${CLAIM_KEY_MOCK.slice(2)}`;
const KEYSTORE_MOCK: Hex = '0x813012Bd8D971928475235BBac6F0488c4A100AC';
const LEAN_SPHINCS_VERIFIER = '0x00000000000000000000000000000000000081a3';
const PROOF_MOCK: Hex = `0x${'99'.repeat(100)}`;
const REDEEM_DELEGATIONS_SELECTOR = '0xcef6d209';

// EIP-712 hash of the delegation, from ethers' `_TypedDataEncoder`.
const TYPED_HASH_MOCK =
  '0x85e41f37b86219ee992c1f7788530a54e4f8dcc1a17ca56e4717a55404d35204';

const DELEGATIONS_TYPE =
  'tuple(address delegate, address delegator, bytes32 authority, tuple(address enforcer, bytes terms, bytes args)[] caveats, uint256 salt, bytes signature)[]';

describe('Delegation proofs utils', () => {
  describe('cropDelegationProofs', () => {
    it('crops post-quantum signatures to their envelope and returns their proofs', () => {
      const result = cropDelegationProofs({
        chainId: CHAIN_ID_MOCK,
        data: buildRedeemData(`${ENVELOPE_MOCK}${PROOF_MOCK.slice(2)}`),
        to: DELEGATION_MANAGER_MOCK,
      });

      expect(result?.data).toBe(buildRedeemData(ENVELOPE_MOCK));
      expect(result?.proofs).toStrictEqual([
        {
          claimKey: CLAIM_KEY_MOCK,
          delegator: DELEGATOR_MOCK,
          proof: PROOF_MOCK,
          typedHash: TYPED_HASH_MOCK,
          verifier: LEAN_SPHINCS_VERIFIER,
        },
      ]);
    });

    it('returns undefined if the signatures are not post-quantum', () => {
      expect(
        cropDelegationProofs({
          chainId: CHAIN_ID_MOCK,
          data: buildRedeemData(`0x${'aa'.repeat(65)}`),
          to: DELEGATION_MANAGER_MOCK,
        }),
      ).toBeUndefined();
    });

    it('returns undefined if the signatures are only an envelope', () => {
      expect(
        cropDelegationProofs({
          chainId: CHAIN_ID_MOCK,
          data: buildRedeemData(ENVELOPE_MOCK),
          to: DELEGATION_MANAGER_MOCK,
        }),
      ).toBeUndefined();
    });

    it('returns undefined if the data is not a redemption', () => {
      expect(
        cropDelegationProofs({
          chainId: CHAIN_ID_MOCK,
          data: '0x12345678',
          to: DELEGATION_MANAGER_MOCK,
        }),
      ).toBeUndefined();
    });

    it('returns undefined if the chain has no authenticators', () => {
      expect(
        cropDelegationProofs({
          chainId: '0x1',
          data: buildRedeemData(`${ENVELOPE_MOCK}${PROOF_MOCK.slice(2)}`),
          to: DELEGATION_MANAGER_MOCK,
        }),
      ).toBeUndefined();
    });
  });

  describe('getDelegationProofFrames', () => {
    beforeEach(() => {
      vi.mocked(rpcRequest).mockResolvedValue(DIGEST_MOCK);
    });

    it('returns a proof of each delegation over its envelope digest', async () => {
      const proofs = await getDelegationProofFrames({
        keystore: KEYSTORE_MOCK,
        messenger: {} as TransactionControllerMessenger,
        networkClientId: 'localhost',
        proofs: [
          {
            claimKey: CLAIM_KEY_MOCK,
            delegator: DELEGATOR_MOCK,
            proof: PROOF_MOCK,
            typedHash: TYPED_HASH_MOCK,
            verifier: LEAN_SPHINCS_VERIFIER,
          },
        ],
      });

      expect(proofs).toStrictEqual([
        {
          key: CLAIM_KEY_MOCK,
          message: DIGEST_MOCK,
          proof: PROOF_MOCK,
          verifier: LEAN_SPHINCS_VERIFIER,
        },
      ]);
      expect(rpcRequest).toHaveBeenCalledWith(
        expect.objectContaining({
          method: 'eth_call',
          params: [
            {
              data: getEnvelopeDigestData(DELEGATOR_MOCK, TYPED_HASH_MOCK),
              to: KEYSTORE_MOCK,
            },
            'latest',
          ],
        }),
      );
    });
  });

  describe('getEnvelopeDigestData', () => {
    it('encodes an envelopeDigest call for an actor signature', () => {
      expect(getEnvelopeDigestData(DELEGATOR_MOCK, TYPED_HASH_MOCK)).toBe(
        `${ENVELOPE_DIGEST_SELECTOR}${'1'.padStart(64, '0')}${DELEGATOR_MOCK.slice(2).padStart(64, '0')}${TYPED_HASH_MOCK.slice(2)}`,
      );
    });
  });
});

/**
 * Build the data of a `redeemDelegations` call with a single delegation.
 *
 * @param signature - Signature of the delegation.
 * @returns Data.
 */
function buildRedeemData(signature: Hex): Hex {
  const context = defaultAbiCoder.encode(
    [DELEGATIONS_TYPE],
    [
      [
        [
          DELEGATE_MOCK,
          DELEGATOR_MOCK,
          `0x${'ff'.repeat(32)}`,
          [[`0x${'33'.repeat(20)}`, '0x1234', '0x']],
          5,
          signature,
        ],
      ],
    ],
  );

  return `${REDEEM_DELEGATIONS_SELECTOR}${defaultAbiCoder
    .encode(
      ['bytes[]', 'bytes32[]', 'bytes[]'],
      [[context], [`0x${'00'.repeat(32)}`], ['0xabcd']],
    )
    .slice(2)}` as Hex;
}
