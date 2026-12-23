import { defaultAbiCoder } from '@ethersproject/abi';
import { Contract } from '@ethersproject/contracts';
import { Web3Provider } from '@ethersproject/providers';
import type { Hex } from '@metamask/byte-utils';
import { abiERC20 } from '@metamask/metamask-eth-abis';
import { describe, expect, it, vi } from 'vitest';

import {
  multicallOrFallback,
  aggregate3,
  getNftOwnershipForMultipleNfts,
} from './multicall.js';
import type { Aggregate3Call, NftOwnershipQuery } from './multicall.js';

const provider = new Web3Provider(
  vi.fn<(method: string) => Promise<unknown>>(),
);

// Create a mock contract for testing
const mockContract = new Contract(
  '0x1234567890123456789012345678901234567890',
  abiERC20,
  provider,
);

describe('multicall', () => {
  it('should return empty results for empty calls', async () => {
    const results = await multicallOrFallback([], '0x1', provider);
    expect(results).toStrictEqual([]);
  });

  describe('when calls are non empty', () => {
    // Mock mutiple calls
    const call = (accountAddress: string, tokenAddress: string) => ({
      contract: new Contract(tokenAddress, abiERC20, provider),
      functionSignature: 'balanceOf(address)',
      arguments: [accountAddress],
    });

    const calls = [
      call(
        '0x0000000000000000000000000000000000000000',
        '0x0000000000000000000000000000000000000001',
      ),
      call(
        '0x0000000000000000000000000000000000000002',
        '0x0000000000000000000000000000000000000003',
      ),
    ];

    it('should return results via multicall on supported chains', async () => {
      // Mock return value for the single multicall
      vi.spyOn(provider, 'call').mockResolvedValue(
        defaultAbiCoder.encode(
          ['tuple(bool,bytes)[]'],
          [
            calls.map((_, i) => [
              true,
              defaultAbiCoder.encode(['uint256'], [i + 1]),
            ]),
          ],
        ),
      );

      const results = await multicallOrFallback(calls, '0x1', provider);
      expect(results).toMatchObject([
        {
          success: true,
          value: { _hex: '0x01' },
        },
        {
          success: true,
          value: { _hex: '0x02' },
        },
      ]);
    });

    it('should handle the multicall contract returning false for success', async () => {
      // Mock an unsuccessful multicall
      vi.spyOn(provider, 'call').mockResolvedValue(
        defaultAbiCoder.encode(
          ['tuple(bool,bytes)[]'],
          [
            calls.map((_, i) => [
              false,
              defaultAbiCoder.encode(['uint256'], [i + 1]),
            ]),
          ],
        ),
      );

      const results = await multicallOrFallback(calls, '0x1', provider);
      expect(results).toMatchObject([
        {
          success: false,
          value: undefined,
        },
        {
          success: false,
          value: undefined,
        },
      ]);
    });

    it('should fallback to parallel calls on unsupported chains', async () => {
      // Mock return values for each call
      let timesCalled = 0;
      vi.spyOn(provider, 'call').mockImplementation(() =>
        Promise.resolve(
          defaultAbiCoder.encode(['uint256'], [(timesCalled += 1)]),
        ),
      );

      const results = await multicallOrFallback(calls, '0x123456789', provider);
      expect(results).toMatchObject([
        {
          success: true,
          value: { _hex: '0x01' },
        },
        {
          success: true,
          value: { _hex: '0x02' },
        },
      ]);
    });
  });

  describe('error handling of reverts', () => {
    const call = {
      contract: new Contract(
        '0x0000000000000000000000000000000000000001',
        abiERC20,
        provider,
      ),
      functionSignature: 'balanceOf(address)',
      arguments: ['0x0000000000000000000000000000000000000000'],
    };

    it('should fall back to parallel calls when multicall reverts', async () => {
      vi.spyOn(provider, 'call').mockImplementationOnce(() => {
        const error = { code: 'CALL_EXCEPTION' };
        return Promise.reject(error);
      });

      vi.spyOn(provider, 'call').mockImplementationOnce(() =>
        Promise.resolve(defaultAbiCoder.encode(['uint256'], [1])),
      );

      const results = await multicallOrFallback([call], '0x1', provider);

      expect(results).toMatchObject([
        {
          success: true,
          value: { _hex: '0x01' },
        },
      ]);
    });

    it('should throw rpc errors other than revert', async () => {
      const error = { code: 'network error' };
      vi.spyOn(provider, 'call').mockImplementationOnce(() => {
        return Promise.reject(error);
      });

      await expect(
        multicallOrFallback([call], '0x1', provider),
      ).rejects.toMatchObject(error);
    });
  });

  describe('aggregate3', () => {
    it('should return empty results for empty calls', async () => {
      const results = await aggregate3([], '0x1', provider);
      expect(results).toStrictEqual([]);
    });

    it('should execute aggregate3 calls successfully', async () => {
      const calls: Aggregate3Call[] = [
        {
          target: '0x0000000000000000000000000000000000000001',
          allowFailure: true,
          callData:
            '0x70a08231000000000000000000000000000000000000000000000000000000000000000a',
        },
        {
          target: '0x0000000000000000000000000000000000000002',
          allowFailure: false,
          callData:
            '0x70a08231000000000000000000000000000000000000000000000000000000000000000b',
        },
      ];

      // Mock the aggregate3 contract call
      vi.spyOn(provider, 'call').mockResolvedValue(
        defaultAbiCoder.encode(
          ['tuple(bool,bytes)[]'],
          [
            [
              [true, defaultAbiCoder.encode(['uint256'], [100])],
              [true, defaultAbiCoder.encode(['uint256'], [200])],
            ],
          ],
        ),
      );

      const results = await aggregate3(calls, '0x1', provider);
      expect(results).toHaveLength(2);
      expect(results[0].success).toBe(true);
      expect(results[1].success).toBe(true);
    });

    it('should handle failed aggregate3 calls', async () => {
      const calls: Aggregate3Call[] = [
        {
          target: '0x0000000000000000000000000000000000000001',
          allowFailure: true,
          callData:
            '0x70a08231000000000000000000000000000000000000000000000000000000000000000a',
        },
      ];

      // Mock a failed call
      vi.spyOn(provider, 'call').mockResolvedValue(
        defaultAbiCoder.encode(['tuple(bool,bytes)[]'], [[[false, '0x']]]),
      );

      const results = await aggregate3(calls, '0x1', provider);
      expect(results).toHaveLength(1);
      expect(results[0].success).toBe(false);
    });

    it('should handle unsupported chain by attempting call', async () => {
      const calls: Aggregate3Call[] = [
        {
          target: '0x0000000000000000000000000000000000000001',
          allowFailure: true,
          callData:
            '0x70a08231000000000000000000000000000000000000000000000000000000000000000a',
        },
      ];

      // For unsupported chains, aggregate3 will try to create a contract with undefined address
      // which will throw an ethers error
      await expect(aggregate3(calls, '0x999999', provider)).rejects.toThrow(
        'invalid contract address',
      );
    });

    it('should handle contract call errors', async () => {
      const calls: Aggregate3Call[] = [
        {
          target: '0x0000000000000000000000000000000000000001',
          allowFailure: true,
          callData:
            '0x70a08231000000000000000000000000000000000000000000000000000000000000000a',
        },
      ];

      const error = new Error('Contract call failed');
      vi.spyOn(provider, 'call').mockRejectedValue(error);

      await expect(aggregate3(calls, '0x1', provider)).rejects.toThrow(
        'Contract call failed',
      );
    });
  });

  describe('edge cases and improved coverage', () => {
    it('should handle aggregate3 with empty calls array', async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const calls: any[] = [];
      const result = await aggregate3(calls, '0x1', provider);
      expect(result).toStrictEqual([]);
    });

    it('should handle mixed success and failure in aggregate3 calls', async () => {
      const calls = [
        {
          target: '0x1111111111111111111111111111111111111111',
          callData: '0x1234',
          allowFailure: true,
        },
        {
          target: '0x2222222222222222222222222222222222222222',
          callData: '0x5678',
          allowFailure: true,
        },
      ];

      vi.spyOn(provider, 'call').mockResolvedValue(
        defaultAbiCoder.encode(
          ['tuple(bool success, bytes returnData)[]'],
          [
            [
              {
                success: true,
                returnData: defaultAbiCoder.encode(['uint256'], ['1000']),
              },
              { success: false, returnData: '0x' },
            ],
          ],
        ),
      );

      const results = await aggregate3(calls, '0x1', provider);
      expect(results).toHaveLength(2);
      expect(results[0].success).toBe(true);
      expect(results[0].returnData).toBe(
        '0x00000000000000000000000000000000000000000000000000000000000003e8',
      );
      expect(results[1].success).toBe(false);
      expect(results[1].returnData).toBe('0x');
    });

    describe('error handling branches coverage', () => {
      it('should throw error when multicall fails with null error', async () => {
        const calls = [
          {
            contract: mockContract,
            functionSignature: 'balanceOf(address)',
            arguments: ['0x1234567890123456789012345678901234567890'],
          },
        ];

        // Mock provider.call to throw null error (covers !error branch)
        vi.spyOn(provider, 'call').mockRejectedValue(null);

        await expect(
          multicallOrFallback(calls, '0x1', provider),
        ).rejects.toBeNull();
      });

      it('should throw error when multicall fails with string error', async () => {
        const calls = [
          {
            contract: mockContract,
            functionSignature: 'balanceOf(address)',
            arguments: ['0x1234567890123456789012345678901234567890'],
          },
        ];

        // Mock provider.call to throw string error (covers typeof error !== 'object' branch)
        vi.spyOn(provider, 'call').mockRejectedValue('Network error');

        await expect(multicallOrFallback(calls, '0x1', provider)).rejects.toBe(
          'Network error',
        );
      });

      it('should throw error when multicall fails with object without code property', async () => {
        const calls = [
          {
            contract: mockContract,
            functionSignature: 'balanceOf(address)',
            arguments: ['0x1234567890123456789012345678901234567890'],
          },
        ];

        // Mock provider.call to throw object without code (covers !('code' in error) branch)
        const errorWithoutCode = { message: 'Something went wrong' };
        vi.spyOn(provider, 'call').mockRejectedValue(errorWithoutCode);

        await expect(
          multicallOrFallback(calls, '0x1', provider),
        ).rejects.toStrictEqual(errorWithoutCode);
      });

      it('should throw error when multicall fails with non-CALL_EXCEPTION code', async () => {
        const calls = [
          {
            contract: mockContract,
            functionSignature: 'balanceOf(address)',
            arguments: ['0x1234567890123456789012345678901234567890'],
          },
        ];

        // Mock provider.call to throw error with different code (covers error.code !== 'CALL_EXCEPTION' branch)
        const errorWithDifferentCode = {
          code: 'NETWORK_ERROR',
          message: 'Network issue',
        };
        vi.spyOn(provider, 'call').mockRejectedValue(errorWithDifferentCode);

        await expect(
          multicallOrFallback(calls, '0x1', provider),
        ).rejects.toStrictEqual(errorWithDifferentCode);
      });
    });
  });

  describe('getNftOwnershipForMultipleNfts', () => {
    const ownerAddress = '0x0000000000000000000000000000000000000001';
    const otherAddress = '0x0000000000000000000000000000000000000099';
    const nftAddress = '0x0000000000000000000000000000000000000ABC';
    const supportedChainId: Hex = '0x1';
    const unsupportedChainId: Hex = '0x999999';

    const makeQuery = (
      overrides: Partial<NftOwnershipQuery> = {},
    ): NftOwnershipQuery => ({
      nftAddress,
      tokenId: '1',
      userAddress: ownerAddress,
      standard: null,
      ...overrides,
    });

    const encodeAggregate3Response = (
      results: { success: boolean; data: string }[],
    ): string =>
      defaultAbiCoder.encode(
        ['tuple(bool,bytes)[]'],
        [results.map(({ success, data }) => [success, data])],
      );

    const encodeOwnerOfResult = (owner: string): string =>
      defaultAbiCoder.encode(['address'], [owner]);

    const encodeBalanceOfResult = (balance: number): string =>
      defaultAbiCoder.encode(['uint256'], [balance]);

    it('should return empty array for empty input', async () => {
      const results = await getNftOwnershipForMultipleNfts(
        [],
        supportedChainId,
        provider,
      );
      expect(results).toStrictEqual([]);
    });

    describe('via multicall (supported chain)', () => {
      it('should detect ERC-721 ownership when ownerOf matches', async () => {
        vi.spyOn(provider, 'call').mockResolvedValueOnce(
          encodeAggregate3Response([
            { success: true, data: encodeOwnerOfResult(ownerAddress) },
            { success: false, data: '0x' },
          ]),
        );

        const results = await getNftOwnershipForMultipleNfts(
          [makeQuery()],
          supportedChainId,
          provider,
        );

        expect(results).toStrictEqual([
          { nftAddress, tokenId: '1', isOwned: true },
        ]);
      });

      it('should detect ERC-721 non-ownership when ownerOf returns a different address', async () => {
        vi.spyOn(provider, 'call').mockResolvedValueOnce(
          encodeAggregate3Response([
            { success: true, data: encodeOwnerOfResult(otherAddress) },
            { success: false, data: '0x' },
          ]),
        );

        const results = await getNftOwnershipForMultipleNfts(
          [makeQuery()],
          supportedChainId,
          provider,
        );

        expect(results).toStrictEqual([
          { nftAddress, tokenId: '1', isOwned: false },
        ]);
      });

      it('should fall back to ERC-1155 balanceOf when ownerOf fails', async () => {
        vi.spyOn(provider, 'call').mockResolvedValueOnce(
          encodeAggregate3Response([
            { success: false, data: '0x' },
            { success: true, data: encodeBalanceOfResult(3) },
          ]),
        );

        const results = await getNftOwnershipForMultipleNfts(
          [makeQuery()],
          supportedChainId,
          provider,
        );

        expect(results).toStrictEqual([
          { nftAddress, tokenId: '1', isOwned: true },
        ]);
      });

      it('should return isOwned=false when ERC-1155 balance is zero', async () => {
        vi.spyOn(provider, 'call').mockResolvedValueOnce(
          encodeAggregate3Response([
            { success: false, data: '0x' },
            { success: true, data: encodeBalanceOfResult(0) },
          ]),
        );

        const results = await getNftOwnershipForMultipleNfts(
          [makeQuery()],
          supportedChainId,
          provider,
        );

        expect(results).toStrictEqual([
          { nftAddress, tokenId: '1', isOwned: false },
        ]);
      });

      it('should return isOwned=undefined when both calls fail', async () => {
        vi.spyOn(provider, 'call').mockResolvedValueOnce(
          encodeAggregate3Response([
            { success: false, data: '0x' },
            { success: false, data: '0x' },
          ]),
        );

        const results = await getNftOwnershipForMultipleNfts(
          [makeQuery()],
          supportedChainId,
          provider,
        );

        expect(results).toStrictEqual([
          { nftAddress, tokenId: '1', isOwned: undefined },
        ]);
      });

      it('should skip ERC-1155 call when standard is ERC721', async () => {
        vi.spyOn(provider, 'call').mockResolvedValueOnce(
          encodeAggregate3Response([
            { success: true, data: encodeOwnerOfResult(ownerAddress) },
          ]),
        );

        const results = await getNftOwnershipForMultipleNfts(
          [makeQuery({ standard: 'ERC721' })],
          supportedChainId,
          provider,
        );

        expect(results).toStrictEqual([
          { nftAddress, tokenId: '1', isOwned: true },
        ]);
        // Only 1 subcall should have been sent (ownerOf), not 2
        expect(provider.call).toHaveBeenCalledTimes(1);
      });

      it('should skip ERC-721 call when standard is ERC1155', async () => {
        vi.spyOn(provider, 'call').mockResolvedValueOnce(
          encodeAggregate3Response([
            { success: true, data: encodeBalanceOfResult(1) },
          ]),
        );

        const results = await getNftOwnershipForMultipleNfts(
          [makeQuery({ standard: 'ERC1155' })],
          supportedChainId,
          provider,
        );

        expect(results).toStrictEqual([
          { nftAddress, tokenId: '1', isOwned: true },
        ]);
        expect(provider.call).toHaveBeenCalledTimes(1);
      });

      it('should not let ERC-1155 result override a definitive ERC-721 result', async () => {
        vi.spyOn(provider, 'call').mockResolvedValueOnce(
          encodeAggregate3Response([
            { success: true, data: encodeOwnerOfResult(ownerAddress) },
            { success: true, data: encodeBalanceOfResult(0) },
          ]),
        );

        const results = await getNftOwnershipForMultipleNfts(
          [makeQuery()],
          supportedChainId,
          provider,
        );

        expect(results).toStrictEqual([
          { nftAddress, tokenId: '1', isOwned: true },
        ]);
      });

      it('should handle multiple NFTs in a single batch', async () => {
        const nftAddress2 = '0x0000000000000000000000000000000000000DEF';
        vi.spyOn(provider, 'call').mockResolvedValueOnce(
          encodeAggregate3Response([
            { success: true, data: encodeOwnerOfResult(ownerAddress) },
            { success: false, data: '0x' },
            { success: false, data: '0x' },
            { success: true, data: encodeBalanceOfResult(5) },
          ]),
        );

        const results = await getNftOwnershipForMultipleNfts(
          [makeQuery(), makeQuery({ nftAddress: nftAddress2, tokenId: '42' })],
          supportedChainId,
          provider,
        );

        expect(results).toStrictEqual([
          { nftAddress, tokenId: '1', isOwned: true },
          { nftAddress: nftAddress2, tokenId: '42', isOwned: true },
        ]);
      });
    });

    describe('via individual calls (unsupported chain)', () => {
      it('should detect ERC-721 ownership via individual ownerOf call', async () => {
        vi.spyOn(provider, 'call').mockResolvedValueOnce(
          encodeOwnerOfResult(ownerAddress),
        );

        const results = await getNftOwnershipForMultipleNfts(
          [makeQuery()],
          unsupportedChainId,
          provider,
        );

        expect(results).toStrictEqual([
          { nftAddress, tokenId: '1', isOwned: true },
        ]);
      });

      it('should fall back to ERC-1155 when ERC-721 call reverts', async () => {
        vi.spyOn(provider, 'call')
          .mockRejectedValueOnce(new Error('not ERC721'))
          .mockResolvedValueOnce(encodeBalanceOfResult(2));

        const results = await getNftOwnershipForMultipleNfts(
          [makeQuery()],
          unsupportedChainId,
          provider,
        );

        expect(results).toStrictEqual([
          { nftAddress, tokenId: '1', isOwned: true },
        ]);
      });

      it('should return isOwned=undefined when both individual calls fail', async () => {
        vi.spyOn(provider, 'call')
          .mockRejectedValueOnce(new Error('not ERC721'))
          .mockRejectedValueOnce(new Error('not ERC1155'));

        const results = await getNftOwnershipForMultipleNfts(
          [makeQuery()],
          unsupportedChainId,
          provider,
        );

        expect(results).toStrictEqual([
          { nftAddress, tokenId: '1', isOwned: undefined },
        ]);
      });

      it('should skip ERC-1155 when standard is ERC721', async () => {
        vi.spyOn(provider, 'call').mockResolvedValueOnce(
          encodeOwnerOfResult(ownerAddress),
        );

        const results = await getNftOwnershipForMultipleNfts(
          [makeQuery({ standard: 'ERC721' })],
          unsupportedChainId,
          provider,
        );

        expect(results).toStrictEqual([
          { nftAddress, tokenId: '1', isOwned: true },
        ]);
        expect(provider.call).toHaveBeenCalledTimes(1);
      });

      it('should skip ERC-721 when standard is ERC1155', async () => {
        vi.spyOn(provider, 'call').mockResolvedValueOnce(
          encodeBalanceOfResult(1),
        );

        const results = await getNftOwnershipForMultipleNfts(
          [makeQuery({ standard: 'ERC1155' })],
          unsupportedChainId,
          provider,
        );

        expect(results).toStrictEqual([
          { nftAddress, tokenId: '1', isOwned: true },
        ]);
        expect(provider.call).toHaveBeenCalledTimes(1);
      });
    });

    describe('multicall fallback', () => {
      it('should fall back to individual calls when multicall3 throws', async () => {
        const callSpy = vi.spyOn(provider, 'call');
        // First call: multicall3 aggregate3 fails
        callSpy.mockRejectedValueOnce(new Error('multicall3 reverted'));
        // Subsequent calls: individual ownerOf succeeds
        callSpy.mockResolvedValueOnce(encodeOwnerOfResult(ownerAddress));

        const consoleSpy = vi
          .spyOn(console, 'warn')
          .mockImplementation(() => undefined);

        const results = await getNftOwnershipForMultipleNfts(
          [makeQuery()],
          supportedChainId,
          provider,
        );

        expect(results).toStrictEqual([
          { nftAddress, tokenId: '1', isOwned: true },
        ]);
        expect(consoleSpy).toHaveBeenCalledWith(
          'Multicall3 NFT ownership check failed, falling back to individual calls',
          expect.any(Error),
        );

        consoleSpy.mockRestore();
      });
    });

    describe('unknown-standard NFT exclusion', () => {
      it('should skip NFTs with explicitly unrecognized standard entirely', async () => {
        const cryptoPunksAddress = '0xb47e3cd837dDF8e4c57F05d70Ab865de6e193BBB';
        const callSpy = vi.spyOn(provider, 'call');

        // Only call: multicall aggregate3 for the known-standard NFT
        callSpy.mockResolvedValueOnce(
          encodeAggregate3Response([
            { success: true, data: encodeOwnerOfResult(ownerAddress) },
          ]),
        );

        const results = await getNftOwnershipForMultipleNfts(
          [
            makeQuery({ standard: 'ERC721' }),
            makeQuery({
              nftAddress: cryptoPunksAddress,
              tokenId: '1434',
              standard: 'UNKNOWN',
            }),
          ],
          supportedChainId,
          provider,
        );

        expect(results).toStrictEqual([
          { nftAddress, tokenId: '1', isOwned: true },
          {
            nftAddress: cryptoPunksAddress,
            tokenId: '1434',
            isOwned: undefined,
          },
        ]);
        // Only 1 multicall call — no individual calls for the UNKNOWN NFT
        expect(callSpy).toHaveBeenCalledTimes(1);
      });

      it('should still include standard=null NFTs in multicall batch', async () => {
        vi.spyOn(provider, 'call').mockResolvedValueOnce(
          encodeAggregate3Response([
            { success: true, data: encodeOwnerOfResult(ownerAddress) },
            { success: false, data: '0x' },
          ]),
        );

        const results = await getNftOwnershipForMultipleNfts(
          [makeQuery({ standard: null })],
          supportedChainId,
          provider,
        );

        expect(results).toStrictEqual([
          { nftAddress, tokenId: '1', isOwned: true },
        ]);
        // Single multicall call (no individual calls)
        expect(provider.call).toHaveBeenCalledTimes(1);
      });
    });
  });
});
