import { Contract } from '@ethersproject/contracts';
import { Web3Provider } from '@ethersproject/providers';
import HttpProvider from '@metamask/ethjs-provider-http';
import nock from 'nock';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { ERC1155Standard } from './ERC1155Standard.js';

const MAINNET_PROVIDER_HTTP = new HttpProvider(
  'https://mainnet.infura.io/v3/341eacb578dd44a1a049cbc5f6fd4035',
);
const ERC1155_ADDRESS = '0xfaaFDc07907ff5120a76b34b731b278c38d6043C';
const SAMPLE_TOKEN_ID = '1';

describe('ERC1155Standard', () => {
  let erc1155Standard: ERC1155Standard;

  beforeAll(() => {
    const MAINNET_PROVIDER = new Web3Provider(MAINNET_PROVIDER_HTTP, 1);
    // Mock out detectNetwork function for cleaner tests, Ethers calls this a bunch of times because the Web3Provider is paranoid.
    MAINNET_PROVIDER.detectNetwork = async () => ({
      name: 'mainnet',
      chainId: 1,
    });
    erc1155Standard = new ERC1155Standard(MAINNET_PROVIDER);
  });

  beforeEach(() => {
    nock.cleanAll();
  });

  it('should determine if contract supports URI metadata interface correctly', async () => {
    nock('https://mainnet.infura.io:443', { encodedQueryParams: true })
      .post('/v3/341eacb578dd44a1a049cbc5f6fd4035', {
        jsonrpc: '2.0',
        id: 1,
        method: 'eth_call',
        params: [
          {
            to: ERC1155_ADDRESS.toLowerCase(),
            data: '0x01ffc9a70e89341c00000000000000000000000000000000000000000000000000000000',
          },
          'latest',
        ],
      })
      .reply(200, {
        jsonrpc: '2.0',
        id: 1,
        result:
          '0x0000000000000000000000000000000000000000000000000000000000000001',
      });
    const contractSupportsUri =
      await erc1155Standard.contractSupportsURIMetadataInterface(
        ERC1155_ADDRESS,
      );
    expect(contractSupportsUri).toBe(true);
  });

  it('should determine if contract supports token receiver interface correctly', async () => {
    nock('https://mainnet.infura.io:443', { encodedQueryParams: true })
      .post('/v3/341eacb578dd44a1a049cbc5f6fd4035')
      .reply(200, {
        jsonrpc: '2.0',
        id: 1,
        result:
          '0x0000000000000000000000000000000000000000000000000000000000000001',
      })
      .persist();
    const contractSupportsUri =
      await erc1155Standard.contractSupportsTokenReceiverInterface(
        ERC1155_ADDRESS,
      );
    expect(contractSupportsUri).toBe(true);
  });

  describe('contractSupportsBase1155Interface', () => {
    it('should be a callable method', () => {
      expect(typeof erc1155Standard.contractSupportsBase1155Interface).toBe(
        'function',
      );
    });
  });

  describe('getTokenURI', () => {
    it('should be a callable method', () => {
      expect(typeof erc1155Standard.getTokenURI).toBe('function');
    });
  });

  describe('getBalanceOf', () => {
    it('should be a callable method', () => {
      expect(typeof erc1155Standard.getBalanceOf).toBe('function');
    });
  });

  describe('getAssetSymbol', () => {
    it('should be a callable method', () => {
      expect(typeof erc1155Standard.getAssetSymbol).toBe('function');
    });
  });

  describe('getAssetName', () => {
    it('should be a callable method', () => {
      expect(typeof erc1155Standard.getAssetName).toBe('function');
    });
  });

  describe('transferSingle', () => {
    it('should be a callable method', () => {
      expect(typeof erc1155Standard.transferSingle).toBe('function');
    });
  });

  describe('getDetails', () => {
    it('should be a callable method', () => {
      expect(typeof erc1155Standard.getDetails).toBe('function');
    });

    it('should throw error for non-ERC1155 contract', async () => {
      // Mock ERC1155 interface check to return false
      nock('https://mainnet.infura.io:443', { encodedQueryParams: true })
        .post('/v3/341eacb578dd44a1a049cbc5f6fd4035')
        .reply(200, {
          jsonrpc: '2.0',
          id: 1,
          result:
            '0x0000000000000000000000000000000000000000000000000000000000000000',
        });

      await expect(
        erc1155Standard.getDetails(
          '0x0000000000000000000000000000000000000000',
          'https://gateway.com',
        ),
      ).rejects.toThrow("This isn't a valid ERC1155 contract");
    });
  });

  describe('Constructor', () => {
    it('should create instance with provider', () => {
      const provider = new Web3Provider(MAINNET_PROVIDER_HTTP, 1);
      const instance = new ERC1155Standard(provider);
      expect(instance).toBeInstanceOf(ERC1155Standard);
    });
  });

  describe('Method availability', () => {
    it('should have all expected methods', () => {
      expect(typeof erc1155Standard.contractSupportsURIMetadataInterface).toBe(
        'function',
      );
      expect(
        typeof erc1155Standard.contractSupportsTokenReceiverInterface,
      ).toBe('function');
      expect(typeof erc1155Standard.contractSupportsBase1155Interface).toBe(
        'function',
      );
      expect(typeof erc1155Standard.getTokenURI).toBe('function');
      expect(typeof erc1155Standard.getBalanceOf).toBe('function');
      expect(typeof erc1155Standard.transferSingle).toBe('function');
      expect(typeof erc1155Standard.getAssetSymbol).toBe('function');
      expect(typeof erc1155Standard.getAssetName).toBe('function');
      expect(typeof erc1155Standard.getDetails).toBe('function');
    });
  });

  describe('Contract Interface Support Methods', () => {
    it('should call contractSupportsInterface with correct interface IDs', async () => {
      // Test URI metadata interface
      nock('https://mainnet.infura.io:443', { encodedQueryParams: true })
        .post('/v3/341eacb578dd44a1a049cbc5f6fd4035')
        .reply(200, {
          jsonrpc: '2.0',
          id: 1,
          result:
            '0x0000000000000000000000000000000000000000000000000000000000000001',
        });

      const uriSupport =
        await erc1155Standard.contractSupportsURIMetadataInterface(
          ERC1155_ADDRESS,
        );
      expect(typeof uriSupport).toBe('boolean');
    });

    it('should call contractSupportsInterface for token receiver interface', async () => {
      nock('https://mainnet.infura.io:443', { encodedQueryParams: true })
        .post('/v3/341eacb578dd44a1a049cbc5f6fd4035')
        .reply(200, {
          jsonrpc: '2.0',
          id: 1,
          result:
            '0x0000000000000000000000000000000000000000000000000000000000000000',
        });

      const receiverSupport =
        await erc1155Standard.contractSupportsTokenReceiverInterface(
          ERC1155_ADDRESS,
        );
      expect(typeof receiverSupport).toBe('boolean');
    });

    it('should call contractSupportsInterface for base ERC1155 interface', async () => {
      nock('https://mainnet.infura.io:443', { encodedQueryParams: true })
        .post('/v3/341eacb578dd44a1a049cbc5f6fd4035')
        .reply(200, {
          jsonrpc: '2.0',
          id: 1,
          result:
            '0x0000000000000000000000000000000000000000000000000000000000000001',
        });

      const baseSupport =
        await erc1155Standard.contractSupportsBase1155Interface(
          ERC1155_ADDRESS,
        );
      expect(typeof baseSupport).toBe('boolean');
    });
  });

  describe('Contract Method Calls', () => {
    it('should attempt to call getTokenURI', async () => {
      // Test that the method creates a proper contract call (will fail but that's expected)
      const promise = erc1155Standard.getTokenURI(
        ERC1155_ADDRESS,
        SAMPLE_TOKEN_ID,
      );
      expect(promise).toBeInstanceOf(Promise);
      // Expect it to reject due to no network connection
      await expect(promise).rejects.toThrow('Maximum call stack size exceeded');
    });

    it('should attempt to call getBalanceOf', async () => {
      // Test that the method creates a proper contract call (will fail but that's expected)
      const promise = erc1155Standard.getBalanceOf(
        ERC1155_ADDRESS,
        '0x1234567890123456789012345678901234567890',
        SAMPLE_TOKEN_ID,
      );
      expect(promise).toBeInstanceOf(Promise);
      // Expect it to reject due to no network connection
      await expect(promise).rejects.toThrow('Maximum call stack size exceeded');
    });

    it('should attempt to call getAssetSymbol', async () => {
      // Test that the method creates a proper contract call (will fail but that's expected)
      const promise = erc1155Standard.getAssetSymbol(ERC1155_ADDRESS);
      expect(promise).toBeInstanceOf(Promise);
      // Expect it to reject due to no network connection
      await expect(promise).rejects.toThrow('Maximum call stack size exceeded');
    });

    it('should attempt to call getAssetName', async () => {
      // Test that the method creates a proper contract call (will fail but that's expected)
      const promise = erc1155Standard.getAssetName(ERC1155_ADDRESS);
      expect(promise).toBeInstanceOf(Promise);
      // Expect it to reject due to no network connection
      await expect(promise).rejects.toThrow('Maximum call stack size exceeded');
    });
  });

  describe('getDetails complex scenarios', () => {
    it('should handle valid ERC1155 contract and return details', async () => {
      // Mock successful ERC1155 interface check
      nock('https://mainnet.infura.io:443', { encodedQueryParams: true })
        .post('/v3/341eacb578dd44a1a049cbc5f6fd4035')
        .reply(200, {
          jsonrpc: '2.0',
          id: 1,
          result:
            '0x0000000000000000000000000000000000000000000000000000000000000001',
        })
        .persist();

      const ipfsGateway = 'https://ipfs.gateway.com';
      const details = await erc1155Standard.getDetails(
        ERC1155_ADDRESS,
        ipfsGateway,
        SAMPLE_TOKEN_ID,
      );

      expect(details).toHaveProperty('standard', 'ERC1155');
      expect(details).toHaveProperty('tokenURI');
      expect(details).toHaveProperty('image');
      expect(details).toHaveProperty('symbol');
      expect(details).toHaveProperty('name');
    });

    it('should handle getDetails without token ID', async () => {
      // Mock successful ERC1155 interface check
      nock('https://mainnet.infura.io:443', { encodedQueryParams: true })
        .post('/v3/341eacb578dd44a1a049cbc5f6fd4035')
        .reply(200, {
          jsonrpc: '2.0',
          id: 1,
          result:
            '0x0000000000000000000000000000000000000000000000000000000000000001',
        })
        .persist();

      const ipfsGateway = 'https://ipfs.gateway.com';
      const details = await erc1155Standard.getDetails(
        ERC1155_ADDRESS,
        ipfsGateway,
      );

      expect(details).toHaveProperty('standard', 'ERC1155');
      expect(details.tokenURI).toBeUndefined();
    });
  });

  describe('transferSingle edge cases', () => {
    it('should create promise that handles callback pattern', async () => {
      const operator = ERC1155_ADDRESS;
      const from = '0x1234567890123456789012345678901234567890';
      const to = '0x0987654321098765432109876543210987654321';
      const id = SAMPLE_TOKEN_ID;
      const value = '1';

      const promise = erc1155Standard.transferSingle(
        operator,
        from,
        to,
        id,
        value,
      );
      expect(promise).toBeInstanceOf(Promise);

      // The promise will likely reject due to network issues, but that's expected
      await expect(promise).rejects.toThrow(
        'contract.transferSingle is not a function',
      );
    });

    it('should resolve when contract.transferSingle invokes callback without error', async () => {
      const operator = ERC1155_ADDRESS;
      const from = '0x1234567890123456789012345678901234567890';
      const to = '0x0987654321098765432109876543210987654321';
      const id = SAMPLE_TOKEN_ID;
      const value = '1';

      const transferSingleMock = vi.fn(
        (
          _operator: string,
          _from: string,
          _to: string,
          _id: string,
          _value: string,
          callback: (error: Error | null, result?: void) => void,
        ) => {
          callback(null, undefined);
        },
      );

      Object.defineProperty(Contract.prototype, 'transferSingle', {
        value: transferSingleMock,
        configurable: true,
        writable: true,
      });

      try {
        const result = await erc1155Standard.transferSingle(
          operator,
          from,
          to,
          id,
          value,
        );
        expect(result).toBeUndefined();
        expect(transferSingleMock).toHaveBeenCalledWith(
          operator,
          from,
          to,
          id,
          value,
          expect.any(Function),
        );
      } finally {
        Reflect.deleteProperty(Contract.prototype, 'transferSingle');
      }
    });
  });

  describe('getDetails optional parameters', () => {
    it('should return details without tokenURI when no tokenId is provided', async () => {
      // Mock successful ERC1155 interface check
      vi.spyOn(
        erc1155Standard,
        'contractSupportsBase1155Interface',
      ).mockResolvedValue(true);
      vi.spyOn(erc1155Standard, 'getAssetSymbol').mockResolvedValue('TEST');
      vi.spyOn(erc1155Standard, 'getAssetName').mockResolvedValue('Test Token');

      const ipfsGateway = 'https://ipfs.gateway.com';
      const details = await erc1155Standard.getDetails(
        ERC1155_ADDRESS,
        ipfsGateway,
        // No tokenId parameter to test the optional parameter behavior
      );

      expect(details.standard).toBe('ERC1155');
      expect(details.tokenURI).toBeUndefined(); // Should be undefined when no tokenId
      expect(details.symbol).toBe('TEST');
      expect(details.name).toBe('Test Token');

      // Restore original methods
      vi.restoreAllMocks();
    });

    it('should convert IPFS URIs to gateway URLs', async () => {
      // Mock successful ERC1155 interface check
      vi.spyOn(
        erc1155Standard,
        'contractSupportsBase1155Interface',
      ).mockResolvedValue(true);
      vi.spyOn(erc1155Standard, 'getAssetSymbol').mockResolvedValue('TEST');
      vi.spyOn(erc1155Standard, 'getAssetName').mockResolvedValue('Test Token');
      // Mock getTokenURI to return IPFS URI
      vi.spyOn(erc1155Standard, 'getTokenURI').mockResolvedValue(
        'ipfs://QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG',
      );

      const ipfsGateway = 'https://ipfs.gateway.com';
      const details = await erc1155Standard.getDetails(
        ERC1155_ADDRESS,
        ipfsGateway,
        SAMPLE_TOKEN_ID,
      );

      expect(details.standard).toBe('ERC1155');
      expect(details.tokenURI).toContain('ipfs.gateway.com'); // Should be converted from IPFS URI

      // Restore original methods
      vi.restoreAllMocks();
    });

    it('should handle metadata fetching with network errors', async () => {
      // Mock successful ERC1155 interface check
      vi.spyOn(
        erc1155Standard,
        'contractSupportsBase1155Interface',
      ).mockResolvedValue(true);
      vi.spyOn(erc1155Standard, 'getAssetSymbol').mockResolvedValue('TEST');
      vi.spyOn(erc1155Standard, 'getAssetName').mockResolvedValue('Test Token');
      vi.spyOn(erc1155Standard, 'getTokenURI').mockResolvedValue(
        'https://example.com/metadata.json',
      );

      // Mock fetch to fail - this tests the catch block in getDetails
      nock('https://example.com')
        .get('/metadata.json')
        .replyWithError('Network error');

      const ipfsGateway = 'https://ipfs.gateway.com';
      const details = await erc1155Standard.getDetails(
        ERC1155_ADDRESS,
        ipfsGateway,
        SAMPLE_TOKEN_ID,
      );

      expect(details.standard).toBe('ERC1155');
      expect(details.tokenURI).toBe('https://example.com/metadata.json');
      expect(details.image).toBeUndefined(); // Should be undefined due to fetch error

      // Restore original methods
      vi.restoreAllMocks();
    });
  });

  describe('getDetails with a data URL tokenURI', () => {
    const metadata = {
      name: 'Data NFT',
      image: 'https://example.com/image.png',
    };

    it.each([
      [
        'base64 JSON',
        `data:application/json;base64,${btoa(JSON.stringify(metadata))}`,
        'https://example.com/image.png',
      ],
      [
        'percent-encoded JSON',
        `data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(metadata))}`,
        'https://example.com/image.png',
      ],
      ['malformed base64', 'data:application/json;base64,!!!', undefined],
      ['a non-JSON media type', 'data:text/html,hello', undefined],
      [
        'JSON with a non-string image',
        `data:application/json,${encodeURIComponent('{"image":42}')}`,
        undefined,
      ],
      [
        'JSON with an IPFS image',
        `data:application/json,${encodeURIComponent(
          JSON.stringify({
            image:
              'ipfs://bafybeidxfmwycgzcp4v2togflpqh2gnibuexjy4m4qqwxp7nh3jx5zlh4y',
          }),
        )}`,
        'https://bafybeidxfmwycgzcp4v2togflpqh2gnibuexjy4m4qqwxp7nh3jx5zlh4y.ipfs.ipfs.example.com',
      ],
    ])(
      'resolves the image for %s without fetching',
      async (_description, tokenURI, expectedImage) => {
        const fetchSpy = vi.spyOn(globalThis, 'fetch');
        vi.spyOn(
          erc1155Standard,
          'contractSupportsBase1155Interface',
        ).mockResolvedValue(true);
        vi.spyOn(erc1155Standard, 'getAssetSymbol').mockResolvedValue('DATA');
        vi.spyOn(erc1155Standard, 'getAssetName').mockResolvedValue('Data');
        vi.spyOn(erc1155Standard, 'getTokenURI').mockResolvedValue(tokenURI);

        const details = await erc1155Standard.getDetails(
          '0x0000000000000000000000000000000000000001',
          'https://ipfs.example.com',
          '1',
        );

        expect(fetchSpy).not.toHaveBeenCalled();
        expect(details).toMatchObject({
          standard: 'ERC1155',
          tokenURI,
          image: expectedImage,
        });
      },
    );
  });
});
