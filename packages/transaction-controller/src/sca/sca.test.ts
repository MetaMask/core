import { FrameMode, SECP256K1_VERIFIER } from '@ethereumjs/tx-v10';
import { defaultAbiCoder } from '@ethersproject/abi';
import { _TypedDataEncoder as TypedDataEncoder } from '@ethersproject/hash';
import { bytesToHex, concatBytes, hexToBytes } from '@metamask/utils';
import type { Hex } from '@metamask/utils';
import { keccak256 } from 'ethereum-cryptography/keccak';
import { describe, expect, it, vi } from 'vitest';

import { getPQClaimKey, getPQVerifierAddress } from '../utils/pq-algorithm.js';
import {
  PQ_DELEGATOR_ABI,
  encodeBatch,
  encodeCall,
  getMessageHash,
  getSelector,
  getSetSignersHash,
} from './abi.js';
import {
  getPQAccountAddress,
  getPQAccountDeployParams,
  getPQKeyringTypes,
  getPQTypedMessageSigningRequest,
} from './actions.js';
import {
  DELEGATION_MANAGER,
  DETERMINISTIC_DEPLOYER,
  PQ_DELEGATOR,
  PQ_SIGNER_VERIFIERS,
} from './config.js';
import {
  cropDelegationProofs,
  getDelegationProofFrames,
  getPQDelegationSignature,
} from './delegation.js';
import {
  encodePQAccountInitCode,
  getPQFrameRegistration,
  isPQFrameRegistration,
} from './frame-accounts.js';
import { getPQRegistration, getPQRegistrationInfo } from './registration.js';
import { getPQSenderAuth, getPQSenderAuthLength } from './sender-auth.js';
import {
  isPQKeyManagementTransaction,
  isPQKeyManagementTypedData,
} from './validation.js';

const FRAME_CHAIN_ID = '0x539';
const BASE_CHAIN_ID = '0x509d889';
const HEGOTA_CHAIN_ID = '0x2a0f1895';
const ACCOUNT_MOCK: Hex = '0x1234567890123456789012345678901234567890';
const ML_DSA_65_KEYRING_TYPE = 'ML-DSA-65 Keyring';
const LEAN_SPHINCS_KEYRING_TYPE = 'leanSPHINCS Keyring';
const SLH_DSA_KEYRING_TYPE = 'SLH-DSA-SHA2-128s Keyring';
const ML_DSA_65_PUBLIC_KEY: Hex = `0x${'ab'.repeat(1952)}`;
const ML_DSA_65_SIGNATURE: Hex = `0x${'cd'.repeat(3309)}`;
const SLH_DSA_PUBLIC_KEY: Hex = `0x${'12'.repeat(32)}`;
const SLH_DSA_SIGNATURE: Hex = `0x${'34'.repeat(7856)}`;
const LEAN_SPHINCS_PUBLIC_KEY: Hex = `0x${'56'.repeat(36)}`;
const LEAN_SPHINCS_SIGNATURE: Hex = `0x${'78'.repeat(5646)}`;
const DELEGATOR_CODE: Hex = `0xef0100${PQ_DELEGATOR.slice(2).toLowerCase()}`;

const SIGNERS_MOCK = [
  {
    key: getPQClaimKey(ML_DSA_65_KEYRING_TYPE, ML_DSA_65_PUBLIC_KEY),
    verifier: PQ_SIGNER_VERIFIERS[ML_DSA_65_KEYRING_TYPE],
  },
];

describe('smart contract account', () => {
  describe('getPQAccountAddress', () => {
    it('encodes the delegation framework golden init code', () => {
      const initCode = encodePQAccountInitCode({
        delegator: PQ_DELEGATOR,
        key: `0x${'01'.repeat(36)}`,
        verifier: PQ_SIGNER_VERIFIERS[LEAN_SPHINCS_KEYRING_TYPE],
      });

      expect(bytesToHex(keccak256(hexToBytes(initCode)))).toBe(
        '0x7d57ef992244e717149ae86064d28428a64cface01df251581f63dbea59ef35a',
      );
    });

    it('returns the CREATE2 address of the deterministic deployer', () => {
      const initCode = encodePQAccountInitCode({
        delegator: PQ_DELEGATOR,
        key: SLH_DSA_PUBLIC_KEY,
        verifier: PQ_SIGNER_VERIFIERS[SLH_DSA_KEYRING_TYPE],
      });

      const expected = bytesToHex(
        keccak256(
          concatBytes([
            new Uint8Array([0xff]),
            hexToBytes(DETERMINISTIC_DEPLOYER),
            new Uint8Array(32),
            keccak256(hexToBytes(initCode)),
          ]),
        ).slice(12),
      );

      expect(
        getPQAccountAddress({
          keyringType: SLH_DSA_KEYRING_TYPE,
          publicKey: SLH_DSA_PUBLIC_KEY,
        }),
      ).toBe(expected);
    });

    it('commits to the leanSPHINCS public key', () => {
      const initCode = encodePQAccountInitCode({
        delegator: PQ_DELEGATOR,
        key: LEAN_SPHINCS_PUBLIC_KEY,
        verifier: PQ_SIGNER_VERIFIERS[LEAN_SPHINCS_KEYRING_TYPE],
      });

      expect(initCode.endsWith(`24${LEAN_SPHINCS_PUBLIC_KEY.slice(2)}`)).toBe(
        true,
      );
      expect(
        getPQAccountAddress({
          keyringType: LEAN_SPHINCS_KEYRING_TYPE,
          publicKey: LEAN_SPHINCS_PUBLIC_KEY,
        }),
      ).toBe(
        bytesToHex(
          keccak256(
            concatBytes([
              new Uint8Array([0xff]),
              hexToBytes(DETERMINISTIC_DEPLOYER),
              new Uint8Array(32),
              keccak256(hexToBytes(initCode)),
            ]),
          ).slice(12),
        ),
      );
    });

    it('depends on the keyring type', () => {
      expect(
        getPQAccountAddress({
          keyringType: ML_DSA_65_KEYRING_TYPE,
          publicKey: SLH_DSA_PUBLIC_KEY,
        }),
      ).not.toBe(
        getPQAccountAddress({
          keyringType: SLH_DSA_KEYRING_TYPE,
          publicKey: SLH_DSA_PUBLIC_KEY,
        }),
      );
    });

    it('throws for unsupported keyring types', () => {
      expect(() =>
        getPQAccountAddress({ keyringType: 'Other', publicKey: '0x01' }),
      ).toThrow('Unsupported post-quantum keyring type: Other');
    });
  });

  describe('getPQAccountDeployParams', () => {
    it('calls the deterministic deployer with salt 0 and the init code', () => {
      const initCode = encodePQAccountInitCode({
        delegator: PQ_DELEGATOR,
        key: LEAN_SPHINCS_PUBLIC_KEY,
        verifier: PQ_SIGNER_VERIFIERS[LEAN_SPHINCS_KEYRING_TYPE],
      });

      expect(
        getPQAccountDeployParams({
          keyringType: LEAN_SPHINCS_KEYRING_TYPE,
          publicKey: LEAN_SPHINCS_PUBLIC_KEY,
        }),
      ).toStrictEqual({
        data: `0x${'00'.repeat(32)}${initCode.slice(2)}`,
        to: DETERMINISTIC_DEPLOYER,
      });
    });

    it('throws for unsupported keyring types', () => {
      expect(() =>
        getPQAccountDeployParams({ keyringType: 'Other', publicKey: '0x01' }),
      ).toThrow('Unsupported post-quantum keyring type: Other');
    });
  });

  describe('getPQKeyringTypes', () => {
    it('returns Monad keyrings for Monad accounts only', async () => {
      const getCode = vi.fn();

      expect(
        await getPQKeyringTypes({
          chainId: '0x4eaf',
          getCode,
          isAccount: true,
        }),
      ).toStrictEqual([
        'ML-DSA-65 Monad Keyring',
        'SLH-DSA-SHA2-128s Monad Keyring',
      ]);
      expect(
        await getPQKeyringTypes({
          chainId: '0x4eaf',
          getCode,
          isAccount: false,
        }),
      ).toStrictEqual([]);
      expect(getCode).not.toHaveBeenCalled();
    });

    it('returns keyrings whose verifiers are deployed', async () => {
      const getCode = vi.fn(async (address: Hex) =>
        address === PQ_SIGNER_VERIFIERS[LEAN_SPHINCS_KEYRING_TYPE] ||
        address === PQ_DELEGATOR
          ? '0x01'
          : '0x',
      );

      expect(
        await getPQKeyringTypes({
          chainId: FRAME_CHAIN_ID,
          getCode,
          isAccount: true,
        }),
      ).toStrictEqual([LEAN_SPHINCS_KEYRING_TYPE]);
    });
  });

  describe('getPQTypedMessageSigningRequest', () => {
    it('returns undefined unless an EOA disabled ECDSA', () => {
      expect(
        getPQTypedMessageSigningRequest({
          account: ACCOUNT_MOCK,
          chainId: FRAME_CHAIN_ID,
          hash: '0x01',
          signer: {
            isECDSADisabled: false,
            isEOA: true,
            keyringType: ML_DSA_65_KEYRING_TYPE,
            publicKey: ML_DSA_65_PUBLIC_KEY,
          },
        }),
      ).toBeUndefined();
    });

    it('returns the account message hash of the hash to sign with the key', () => {
      const hash: Hex = `0x${'01'.repeat(32)}`;

      expect(
        getPQTypedMessageSigningRequest({
          account: ACCOUNT_MOCK,
          chainId: FRAME_CHAIN_ID,
          hash,
          signer: {
            isECDSADisabled: true,
            isEOA: true,
            keyringType: ML_DSA_65_KEYRING_TYPE,
            publicKey: ML_DSA_65_PUBLIC_KEY,
          },
        }),
      ).toStrictEqual({
        hash: getMessageHash({
          account: ACCOUNT_MOCK,
          chainId: FRAME_CHAIN_ID,
          hash,
        }),
        keyringType: ML_DSA_65_KEYRING_TYPE,
        signaturePrefix: expect.any(String),
      });
    });

    it('returns the prefix of the delegation signature of the key', () => {
      const request = getPQTypedMessageSigningRequest({
        account: ACCOUNT_MOCK,
        chainId: FRAME_CHAIN_ID,
        hash: `0x${'01'.repeat(32)}`,
        signer: {
          isECDSADisabled: true,
          isEOA: true,
          keyringType: ML_DSA_65_KEYRING_TYPE,
          publicKey: ML_DSA_65_PUBLIC_KEY,
        },
      });

      expect(`${request?.signaturePrefix}${ML_DSA_65_SIGNATURE.slice(2)}`).toBe(
        getPQDelegationSignature({
          chainId: FRAME_CHAIN_ID,
          keyringType: ML_DSA_65_KEYRING_TYPE,
          publicKey: ML_DSA_65_PUBLIC_KEY,
          signature: ML_DSA_65_SIGNATURE,
        }),
      );
    });
  });

  describe('getSetSignersHash', () => {
    it('is the EIP-712 hash of the SetSigners message', () => {
      expect(
        getSetSignersHash({
          account: ACCOUNT_MOCK,
          chainId: FRAME_CHAIN_ID,
          signers: SIGNERS_MOCK,
        }),
      ).toBe(
        TypedDataEncoder.hash(
          {
            chainId: FRAME_CHAIN_ID,
            name: 'LeanAccount',
            verifyingContract: ACCOUNT_MOCK,
            version: '1',
          },
          {
            SetSigners: [{ name: 'signers', type: 'Signer[]' }],
            Signer: [
              { name: 'verifier', type: 'address' },
              { name: 'key', type: 'bytes' },
            ],
          },
          { signers: SIGNERS_MOCK },
        ),
      );
    });
  });

  describe('getMessageHash', () => {
    it('is the EIP-712 hash of the AccountMessage', () => {
      const hash: Hex = `0x${'ab'.repeat(32)}`;

      expect(
        getMessageHash({
          account: ACCOUNT_MOCK,
          chainId: FRAME_CHAIN_ID,
          hash,
        }),
      ).toBe(
        TypedDataEncoder.hash(
          {
            chainId: FRAME_CHAIN_ID,
            name: 'LeanAccount',
            verifyingContract: ACCOUNT_MOCK,
            version: '1',
          },
          { AccountMessage: [{ name: 'hash', type: 'bytes32' }] },
          { hash },
        ),
      );
    });
  });

  describe('delegation signatures', () => {
    it('crops a delegation signature to 0x01 and its proof to a PROOF frame over the message hash', () => {
      const signature = getPQDelegationSignature({
        chainId: FRAME_CHAIN_ID,
        keyringType: ML_DSA_65_KEYRING_TYPE,
        publicKey: ML_DSA_65_PUBLIC_KEY,
        signature: ML_DSA_65_SIGNATURE,
      });

      const claimSignature = `0x01${PQ_SIGNER_VERIFIERS[ML_DSA_65_KEYRING_TYPE]
        .slice(2)
        .toLowerCase()}${SIGNERS_MOCK[0].key.slice(2)}`;

      expect(signature).toBe(
        `${claimSignature}${ML_DSA_65_PUBLIC_KEY.slice(2)}${ML_DSA_65_SIGNATURE.slice(2)}`,
      );

      const delegation = {
        authority: `0x${'ff'.repeat(32)}`,
        caveats: [],
        delegate: `0x${'22'.repeat(20)}`,
        delegator: ACCOUNT_MOCK,
        salt: 1,
      };

      const encode = (sig: string): Hex =>
        `0xcef6d209${defaultAbiCoder
          .encode(
            ['bytes[]', 'bytes32[]', 'bytes[]'],
            [
              [
                defaultAbiCoder.encode(
                  [
                    'tuple(address delegate, address delegator, bytes32 authority, tuple(address enforcer, bytes terms, bytes args)[] caveats, uint256 salt, bytes signature)[]',
                  ],
                  [[{ ...delegation, signature: sig }]],
                ),
              ],
              [`0x${'00'.repeat(32)}`],
              ['0x'],
            ],
          )
          .slice(2)}`;

      const result = cropDelegationProofs({
        chainId: FRAME_CHAIN_ID,
        data: encode(signature),
        to: DELEGATION_MANAGER,
      });

      const typedHash = TypedDataEncoder.hash(
        {
          chainId: FRAME_CHAIN_ID,
          name: 'DelegationManager',
          verifyingContract: DELEGATION_MANAGER,
          version: '1',
        },
        {
          Caveat: [
            { name: 'enforcer', type: 'address' },
            { name: 'terms', type: 'bytes' },
          ],
          Delegation: [
            { name: 'delegate', type: 'address' },
            { name: 'delegator', type: 'address' },
            { name: 'authority', type: 'bytes32' },
            { name: 'caveats', type: 'Caveat[]' },
            { name: 'salt', type: 'uint256' },
          ],
        },
        delegation,
      );

      expect(result?.data).toBe(encode('0x01'));
      expect(getDelegationProofFrames(result?.proofs ?? [])).toStrictEqual([
        {
          key: SIGNERS_MOCK[0].key,
          message: getMessageHash({
            account: ACCOUNT_MOCK,
            chainId: FRAME_CHAIN_ID,
            hash: typedHash as Hex,
          }),
          proof: `0x${ML_DSA_65_PUBLIC_KEY.slice(2)}${ML_DSA_65_SIGNATURE.slice(2)}`,
          verifier: getPQVerifierAddress(ML_DSA_65_KEYRING_TYPE),
        },
      ]);
    });

    it('ignores calls to other contracts', () => {
      expect(
        cropDelegationProofs({
          chainId: FRAME_CHAIN_ID,
          data: '0xcef6d209',
          to: ACCOUNT_MOCK,
        }),
      ).toBeUndefined();
    });
  });

  describe('getPQRegistration', () => {
    const signHash = vi.fn(async () => ML_DSA_65_SIGNATURE);

    it.each([false, true])(
      'proves possession of the key on Base chains if disableECDSA is %s',
      async (disableECDSA) => {
        signHash.mockClear();

        const registration = await getPQRegistration({
          account: ACCOUNT_MOCK,
          chainId: BASE_CHAIN_ID,
          code: '0x',
          disableECDSA,
          keyringType: ML_DSA_65_KEYRING_TYPE,
          publicKey: ML_DSA_65_PUBLIC_KEY,
          signHash,
        });

        const setSigners = encodeCall('setSigners4337', [
          [[SIGNERS_MOCK[0].verifier, SIGNERS_MOCK[0].key]],
          [`0x${ML_DSA_65_PUBLIC_KEY.slice(2)}${ML_DSA_65_SIGNATURE.slice(2)}`],
        ]);

        expect(registration).toStrictEqual({
          data: disableECDSA
            ? encodeBatch([
                { data: setSigners, to: ACCOUNT_MOCK },
                { data: getSelector('disableECDSA'), to: ACCOUNT_MOCK },
              ])
            : setSigners,
          to: ACCOUNT_MOCK,
        });
        expect(signHash).toHaveBeenCalledWith(
          getSetSignersHash({
            account: ACCOUNT_MOCK,
            chainId: BASE_CHAIN_ID,
            signers: SIGNERS_MOCK,
          }),
        );
        expect(getPQRegistrationInfo(registration.data)).toStrictEqual({
          disableECDSA,
          keyringType: ML_DSA_65_KEYRING_TYPE,
        });
      },
    );

    it('migrates to the DeleGator itself to disable ECDSA on frame chains', async () => {
      const registration = await getPQRegistration({
        account: ACCOUNT_MOCK,
        chainId: HEGOTA_CHAIN_ID,
        code: '0x',
        disableECDSA: true,
        keyringType: LEAN_SPHINCS_KEYRING_TYPE,
        publicKey: LEAN_SPHINCS_PUBLIC_KEY,
        signHash,
      });

      expect(registration.gas).toBe('0xf4240');
      expect(registration.data).toBe(
        encodeCall('setSignersAndMigrate', [
          [
            [
              PQ_SIGNER_VERIFIERS[LEAN_SPHINCS_KEYRING_TYPE],
              LEAN_SPHINCS_PUBLIC_KEY,
            ],
          ],
          PQ_DELEGATOR,
          '0x',
        ]),
      );
      expect(
        isPQFrameRegistration({ ...registration, from: ACCOUNT_MOCK }),
      ).toBe(true);
      expect(getPQRegistrationInfo(registration.data)).toStrictEqual({
        disableECDSA: true,
        keyringType: LEAN_SPHINCS_KEYRING_TYPE,
      });
    });

    it('registers the leanSPHINCS public key with its signature on Hegota if ECDSA is kept', async () => {
      const leanSignHash = vi.fn(async () => LEAN_SPHINCS_SIGNATURE);
      const signers = [
        {
          key: LEAN_SPHINCS_PUBLIC_KEY,
          verifier: PQ_SIGNER_VERIFIERS[LEAN_SPHINCS_KEYRING_TYPE],
        },
      ];

      const registration = await getPQRegistration({
        account: ACCOUNT_MOCK,
        chainId: HEGOTA_CHAIN_ID,
        code: '0x',
        disableECDSA: false,
        keyringType: LEAN_SPHINCS_KEYRING_TYPE,
        publicKey: LEAN_SPHINCS_PUBLIC_KEY,
        signHash: leanSignHash,
      });

      expect(registration).toStrictEqual({
        data: encodeCall('setSigners4337', [
          [[signers[0].verifier, signers[0].key]],
          [LEAN_SPHINCS_SIGNATURE],
        ]),
        to: ACCOUNT_MOCK,
      });
      expect(leanSignHash).toHaveBeenCalledWith(
        getSetSignersHash({
          account: ACCOUNT_MOCK,
          chainId: HEGOTA_CHAIN_ID,
          signers,
        }),
      );
      expect(
        isPQFrameRegistration({ ...registration, from: ACCOUNT_MOCK }),
      ).toBe(false);
    });

    it('throws if delegated to another contract', async () => {
      await expect(
        getPQRegistration({
          account: ACCOUNT_MOCK,
          chainId: BASE_CHAIN_ID,
          code: `0xef0100${'22'.repeat(20)}`,
          disableECDSA: false,
          keyringType: ML_DSA_65_KEYRING_TYPE,
          publicKey: ML_DSA_65_PUBLIC_KEY,
          signHash,
        }),
      ).rejects.toThrow('Account is delegated to another contract');
    });
  });

  describe('getPQFrameRegistration', () => {
    const data = encodeCall('setSignersAndMigrate', [
      [[SIGNERS_MOCK[0].verifier, SIGNERS_MOCK[0].key]],
      PQ_DELEGATOR,
      '0x',
    ]);

    const encodeSigners = (signers: typeof SIGNERS_MOCK): Hex =>
      PQ_DELEGATOR_ABI.encodeFunctionResult('signers', [
        signers.map(({ key, verifier }) => [verifier, key]),
      ]) as Hex;

    it('sets the delegation then initializes EOAs without code', async () => {
      const call = vi.fn();

      const { account, calls, keyringType } = await getPQFrameRegistration({
        call,
        chainId: FRAME_CHAIN_ID,
        code: '0x',
        data,
        from: ACCOUNT_MOCK,
      });

      expect(call).not.toHaveBeenCalled();
      expect(keyringType).toBe(ML_DSA_65_KEYRING_TYPE);
      expect(account.isECDSAProofRequired).toBe(true);
      expect(
        account
          .getProofs({ publicKey: ML_DSA_65_PUBLIC_KEY })
          .map(({ key, verifier }) => [key, verifier]),
      ).toStrictEqual([
        [ACCOUNT_MOCK, SECP256K1_VERIFIER],
        [SIGNERS_MOCK[0].key, getPQVerifierAddress(ML_DSA_65_KEYRING_TYPE)],
      ]);

      const frames = account.getValidationFrames({
        chainId: FRAME_CHAIN_ID,
        isDeployed: true,
        publicKey: ML_DSA_65_PUBLIC_KEY,
      });

      expect(frames.map(({ mode }) => mode)).toStrictEqual([
        FrameMode.Verify,
        FrameMode.Sender,
      ]);
      expect(frames[1].data).toBe(
        `0xca5eb5e1${PQ_DELEGATOR.slice(2).toLowerCase()}`,
      );
      expect(calls[0].data.slice(0, 10)).toBe(getSelector('initialize'));
    });

    it('migrates delegated EOAs whose signer is the key', async () => {
      const { account, calls } = await getPQFrameRegistration({
        call: vi.fn(async () => encodeSigners(SIGNERS_MOCK)),
        chainId: FRAME_CHAIN_ID,
        code: DELEGATOR_CODE,
        data,
        from: ACCOUNT_MOCK,
      });

      expect(account.isECDSAProofRequired).toBeUndefined();
      expect(
        account
          .getProofs({ publicKey: ML_DSA_65_PUBLIC_KEY })
          .map(({ key }) => key),
      ).toStrictEqual([SIGNERS_MOCK[0].key]);
      expect(
        account.getValidationFrames({
          chainId: FRAME_CHAIN_ID,
          isDeployed: true,
          publicKey: ML_DSA_65_PUBLIC_KEY,
        })[0].data,
      ).toBe(getSelector('verifyFrame'));
      expect(calls[0].data).toBe(encodeCall('migrate', [PQ_DELEGATOR, '0x']));
    });

    it.each([
      [[], 'Register a post-quantum key before disabling ECDSA'],
      [
        [{ ...SIGNERS_MOCK[0], key: `0x${'99'.repeat(32)}` as Hex }],
        'Account has another post-quantum signer',
      ],
    ])(
      'throws for delegated EOAs with signers %j',
      async (signers, message) => {
        await expect(
          getPQFrameRegistration({
            call: vi.fn(async () => encodeSigners(signers)),
            chainId: FRAME_CHAIN_ID,
            code: DELEGATOR_CODE,
            data,
            from: ACCOUNT_MOCK,
          }),
        ).rejects.toThrow(message);
      },
    );

    it('throws for migrations to other contracts', async () => {
      await expect(
        getPQFrameRegistration({
          call: vi.fn(),
          chainId: FRAME_CHAIN_ID,
          code: '0x',
          data: encodeCall('setSignersAndMigrate', [
            [[SIGNERS_MOCK[0].verifier, SIGNERS_MOCK[0].key]],
            ACCOUNT_MOCK,
            '0x',
          ]),
          from: ACCOUNT_MOCK,
        }),
      ).rejects.toThrow('Unsupported post-quantum registration');
    });

    it('throws if the registered key is not the keyring key', async () => {
      const { account } = await getPQFrameRegistration({
        call: vi.fn(),
        chainId: FRAME_CHAIN_ID,
        code: '0x',
        data,
        from: ACCOUNT_MOCK,
      });

      expect(() =>
        account.getProofs({
          publicKey: `0x${'99'.repeat(1952)}`,
          signature: ML_DSA_65_SIGNATURE,
        }),
      ).toThrow('Registered key is not the keyring key');
    });
  });

  describe('getPQSenderAuth', () => {
    it('is the sender followed by the length-prefixed SLH-DSA signature', () => {
      const senderAuth = getPQSenderAuth({
        from: ACCOUNT_MOCK,
        keyringType: SLH_DSA_KEYRING_TYPE,
        publicKey: SLH_DSA_PUBLIC_KEY,
        signature: SLH_DSA_SIGNATURE,
      });

      expect(senderAuth).toBe(
        `${ACCOUNT_MOCK}1eb0${SLH_DSA_SIGNATURE.slice(2)}`,
      );
      expect((senderAuth.length - 2) / 2).toBe(
        getPQSenderAuthLength(SLH_DSA_KEYRING_TYPE, SLH_DSA_PUBLIC_KEY),
      );
    });
  });

  describe('isPQKeyManagementTypedData', () => {
    it.each([
      ['the LeanAccount domain', { name: 'LeanAccount' }, 'Mail'],
      ['the Bootloader domain', { name: 'Bootloader' }, 'Mail'],
      ['SetSigners', { name: 'Other' }, 'SetSigners'],
      ['Migrate', {}, 'Migrate'],
      ['ValidationUpdate', {}, 'ValidationUpdate'],
      ['Initialize4337', {}, 'Initialize4337'],
    ])('is true for %s of the account', (_title, domain, primaryType) => {
      expect(
        isPQKeyManagementTypedData({
          account: ACCOUNT_MOCK,
          data: {
            domain: {
              ...domain,
              verifyingContract: ACCOUNT_MOCK.toUpperCase().replace('0X', '0x'),
            },
            primaryType,
          },
        }),
      ).toBe(true);
    });

    it('is false for other verifying contracts or messages', () => {
      expect(
        isPQKeyManagementTypedData({
          account: ACCOUNT_MOCK,
          data: {
            domain: { name: 'LeanAccount', verifyingContract: PQ_DELEGATOR },
            primaryType: 'SetSigners',
          },
        }),
      ).toBe(false);
      expect(
        isPQKeyManagementTypedData({
          account: ACCOUNT_MOCK,
          data: {
            domain: { name: 'Mail', verifyingContract: ACCOUNT_MOCK },
            primaryType: 'Mail',
          },
        }),
      ).toBe(false);
    });
  });

  describe('isPQKeyManagementTransaction', () => {
    it.each([
      'disableECDSA',
      'initialize',
      'migrate',
      'setSigners',
      'setSigners4337',
      'setSignersAndMigrate',
    ])('is true for self-calls of %s', (name) => {
      expect(
        isPQKeyManagementTransaction({
          data: `${getSelector(name)}00`,
          from: ACCOUNT_MOCK,
          to: ACCOUNT_MOCK,
        }),
      ).toBe(true);
    });

    it('is true for self-batches with a key management call', () => {
      expect(
        isPQKeyManagementTransaction({
          data: encodeBatch([
            { data: '0xa9059cbb', to: PQ_DELEGATOR },
            { data: getSelector('disableECDSA'), to: ACCOUNT_MOCK },
          ]),
          from: ACCOUNT_MOCK,
          to: ACCOUNT_MOCK,
        }),
      ).toBe(true);
      expect(
        isPQKeyManagementTransaction({
          data: encodeBatch([{ data: '0xa9059cbb', to: PQ_DELEGATOR }]),
          from: ACCOUNT_MOCK,
          to: ACCOUNT_MOCK,
        }),
      ).toBe(false);
    });

    it('is false for calls to other contracts or other methods', () => {
      expect(
        isPQKeyManagementTransaction({
          data: getSelector('setSigners'),
          from: ACCOUNT_MOCK,
          to: PQ_DELEGATOR,
        }),
      ).toBe(false);
      expect(
        isPQKeyManagementTransaction({
          data: '0xa9059cbb',
          from: ACCOUNT_MOCK,
          to: ACCOUNT_MOCK,
        }),
      ).toBe(false);
    });
  });
});
