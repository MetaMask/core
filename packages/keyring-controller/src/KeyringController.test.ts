import { createCustomCommon, Hardfork, Mainnet } from '@ethereumjs/common';
import type { TypedTxData } from '@ethereumjs/tx';
import { createTx } from '@ethereumjs/tx';
import { deriveStateFromMetadata } from '@metamask/base-controller';
import { bytesToHex } from '@metamask/byte-utils';
import type { Hex } from '@metamask/byte-utils';
import { HdKeyring } from '@metamask/eth-hd-keyring';
import {
  normalize,
  recoverPersonalSignature,
  recoverTypedSignature,
  SignTypedDataVersion,
  encrypt,
  recoverEIP7702Authorization,
} from '@metamask/eth-sig-util';
import SimpleKeyring from '@metamask/eth-simple-keyring';
import { KeyringType } from '@metamask/keyring-api/v2';
import type { EthKeyring } from '@metamask/keyring-internal-api';
import { AtomicKeyring, isAtomicKeyring } from '@metamask/keyring-sdk';
import type { AtomicUpdater } from '@metamask/keyring-sdk';
import type { Keyring, KeyringClass } from '@metamask/keyring-utils';
import { MOCK_ANY_NAMESPACE, Messenger } from '@metamask/messenger';
import type {
  MessengerActions,
  MessengerEvents,
  MockAnyNamespace,
} from '@metamask/messenger';
import { wordlist } from '@metamask/scure-bip39/dist/wordlists/english';
import { hasProperty } from '@metamask/type-utils';
import type { Json } from '@metamask/type-utils';
import { isValidHexAddress } from '@metamask/utils';
import { Mutex } from 'async-mutex';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock, Mocked } from 'vitest';

import MockEncryptor, {
  DECRYPTION_ERROR,
  MOCK_ENCRYPTION_KEY,
  SALT,
} from '../tests/mocks/mockEncryptor.js';
import { MockErc4337Keyring } from '../tests/mocks/mockErc4337Keyring.js';
import {
  HardwareWalletError,
  MockHardwareKeyring,
} from '../tests/mocks/mockHardwareKeyring.js';
import { MockKeyring } from '../tests/mocks/mockKeyring.js';
import MockShallowKeyring from '../tests/mocks/mockShallowKeyring.js';
import { buildMockTransaction } from '../tests/mocks/mockTransaction.js';
import { KeyringControllerErrorMessage } from './constants.js';
import { KeyringControllerError } from './errors.js';
import type {
  KeyringControllerEvents,
  KeyringControllerMessenger,
  KeyringControllerState,
  KeyringControllerOptions,
  KeyringControllerActions,
  KeyringMetadata,
  SerializedKeyring,
  KeyringSelector,
  KeyringSelectorV2,
  KeyringBuilder,
  KeyringBuilderContext,
  KeyringV2Builder,
} from './KeyringController.js';
import {
  AccountImportStrategy,
  KeyringController,
  KeyringTypes,
  isCustodyKeyring,
  keyringBuilderFactory,
} from './KeyringController.js';
import { lockLogger, projectLogger } from './logger.js';
import type * as Logger from './logger.js';

vi.mock('./logger.js', async (importOriginal) => ({
  ...(await importOriginal<typeof Logger>()),
  lockLogger: vi.fn(),
  projectLogger: vi.fn(),
}));

type AllKeyringControllerActions = MessengerActions<KeyringControllerMessenger>;

type AllKeyringControllerEvents = MessengerEvents<KeyringControllerMessenger>;

type RootMessenger = Messenger<
  MockAnyNamespace,
  AllKeyringControllerActions,
  AllKeyringControllerEvents
>;

vi.mock(import('uuid'), async (importOriginal) => ({
  ...(await importOriginal()),
  v4: (): string => '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d',
}));

const input =
  '{"version":3,"id":"534e0199-53f6-41a9-a8fe-d504702ee5e8","address":"b97c80fab7a3793bbe746864db80d236f1345ea7",' +
  '"crypto":{"ciphertext":"e3bb5c4f080d74af1afb9e9ceaf21791643651ce72482190c0ae60858795be2a",' +
  '"cipherparams":{"iv":"eba107752a238d2dd26e543860dccec4"},"cipher":"aes-128-ctr","kdf":"scrypt",' +
  '"kdfparams":{"dklen":32,"salt":"2a8894ff056db4cc1851e45390996dd26b075e5ceaf72c13ca4c202f94ca468a",' +
  '"n":1024,"r":8,"p":1},"mac":"17cefd075324e9d63407081f1f5a20294b1d0f936452b4ff6a7b2b729350092d"}}';
const seedWords =
  'puzzle seed penalty soldier say clay field arctic metal hen cage runway';
const uint8ArraySeed = new Uint8Array(
  new Uint16Array(seedWords.split(' ').map((word) => wordlist.indexOf(word)))
    .buffer,
);
const privateKey =
  '1e4e6a4c0c077f4ae8ddfbf372918e61dd0fb4a4cfa592cb16e7546d505e68fc';
const password = 'password123';

const commonConfig = { chainId: 5 };

const defaultKeyrings: SerializedKeyring[] = [
  {
    type: 'HD Key Tree',
    data: {
      mnemonic: [
        119, 97, 114, 114, 105, 111, 114, 32, 108, 97, 110, 103, 117, 97, 103,
        101, 32, 106, 111, 107, 101, 32, 98, 111, 110, 117, 115, 32, 117, 110,
        102, 97, 105, 114, 32, 97, 114, 116, 105, 115, 116, 32, 107, 97, 110,
        103, 97, 114, 111, 111, 32, 99, 105, 114, 99, 108, 101, 32, 101, 120,
        112, 97, 110, 100, 32, 104, 111, 112, 101, 32, 109, 105, 100, 100, 108,
        101, 32, 103, 97, 117, 103, 101,
      ],
      numberOfAccounts: 1,
      hdPath: "m/44'/60'/0'/0",
    },
    metadata: { id: '01JXEFM7DAX2VJ0YFR4ESNY3GQ', name: '' },
  },
];

const defaultCredentials = { password, salt: 'salt' };

/**
 * Build a vault string with the given keyrings.
 * This vault can be used with the MockEncryptor to test KeyringController
 * with controlled keyrings.
 *
 * @param keyrings - The keyrings to include in the vault.
 * @returns The vault string.
 */
function createVault(keyrings: SerializedKeyring[] = defaultKeyrings): string {
  return JSON.stringify({
    data: JSON.stringify({
      tag: { key: defaultCredentials, iv: 'iv' },
      value: keyrings,
    }),
    iv: 'iv',
    salt: 'salt',
  });
}

const SHARED_SDK_KEYRING_TYPE = 'Shared SDK Keyring';

const SHARED_SDK_ACCOUNT_ADDRESS: Hex =
  '0x51569Ff6072E0471EC0B15E45d8f191EDa5A2eAA';

const SHARED_SDK_ADDED_ACCOUNT_ADDRESS: Hex =
  '0x6266A2f22fce4C878D2953B4281E07982d877A49';

/**
 * The token of the instance currently holding the shared "SDK singleton"
 * stood in for by this test file, or `undefined` when the singleton is
 * released.
 */
let sharedSdkToken: object | undefined;

/**
 * A test keyring simulating the shared-SDK semantics of hardware keyrings
 * (Trezor, OneKey): initializing the keyring acquires the SDK singleton
 * and fails with `Init_AlreadyInitialized` while another instance holds
 * it, and destroying the keyring releases the singleton.
 */
class SharedSdkKeyring implements EthKeyring {
  static type = SHARED_SDK_KEYRING_TYPE;

  readonly type = SharedSdkKeyring.type;

  readonly #sdkToken = {};

  #accounts: Hex[] = [];

  async serialize(): Promise<Json> {
    return { accounts: [...this.#accounts] };
  }

  async deserialize(state: { accounts?: Hex[] }): Promise<void> {
    this.#acquireSdk();
    this.#accounts = state.accounts ? [...state.accounts] : [];
  }

  async init(): Promise<void> {
    this.#acquireSdk();
  }

  async getAccounts(): Promise<Hex[]> {
    if (sharedSdkToken !== this.#sdkToken) {
      throw new Error('Init_ManifestMissing');
    }
    return [...this.#accounts];
  }

  // this fake method works only with n = 1
  async addAccounts(_: number): Promise<Hex[]> {
    this.#accounts.push(SHARED_SDK_ADDED_ACCOUNT_ADDRESS);
    return [...this.#accounts];
  }

  async destroy(): Promise<void> {
    if (sharedSdkToken === this.#sdkToken) {
      sharedSdkToken = undefined;
    }
  }

  #acquireSdk(): void {
    if (sharedSdkToken === this.#sdkToken) {
      return;
    }
    if (sharedSdkToken) {
      throw new Error('Init_AlreadyInitialized');
    }
    sharedSdkToken = this.#sdkToken;
  }
}

/**
 * Build a `getAccounts` implementation that succeeds on an instance's
 * first read and fails on every subsequent one: used to fail an unlock
 * after its restored instances were already read once. The successful
 * reads derive the accounts from `serialize()`, which the spy leaves
 * untouched.
 *
 * @returns The failing-on-second-read implementation.
 */
function buildGetAccountsFailingOnSecondRead(): (
  this: SharedSdkKeyring,
) => Promise<Hex[]> {
  const seenInstances = new WeakSet<SharedSdkKeyring>();

  return async function (this: SharedSdkKeyring): Promise<Hex[]> {
    if (seenInstances.has(this)) {
      throw new Error('Second getAccounts read failed');
    }
    seenInstances.add(this);
    const { accounts } = (await this.serialize()) as { accounts: Hex[] };
    return [...accounts];
  };
}

const RUNTIME_STATE_KEYRING_TYPE = 'Runtime State Keyring';

const RUNTIME_STATE_ACCOUNT_ADDRESS: Hex =
  '0x7317A2a1fF9a4aF01DdF1DCaB2e3fD10bF46A4E6';

const RUNTIME_STATE_ADDED_ACCOUNT_ADDRESS: Hex =
  '0x8428B3b2e409D8e2f9dF6A2c20F45E5c0A617E4f';

const DUPLICATE_ID_FIRST_ACCOUNT: Hex =
  '0x9d84B6f54e3f0bC23e9dE1A7A0fFf6E5c0A618E4f';

const DUPLICATE_ID_SECOND_ACCOUNT: Hex =
  '0xaE95C7a6F64f0cB342f8e2fE6D6a7F6C5c0A9f1b';

/**
 * A test keyring whose `serialize()` deliberately omits runtime-only
 * state, like the page state of hardware keyrings (Ledger, QR).
 */
class RuntimeStateKeyring implements EthKeyring {
  static type = RUNTIME_STATE_KEYRING_TYPE;

  readonly type = RuntimeStateKeyring.type;

  #accounts: Hex[] = [];

  #runtimeState: 'clean' | 'dirty' = 'clean';

  get runtimeState(): 'clean' | 'dirty' {
    return this.#runtimeState;
  }

  async serialize(): Promise<Json> {
    return { accounts: [...this.#accounts] };
  }

  async deserialize(state: { accounts?: Hex[] }): Promise<void> {
    this.#accounts = state.accounts ? [...state.accounts] : [];
  }

  async getAccounts(): Promise<Hex[]> {
    return [...this.#accounts];
  }

  // this fake method works only with n = 1
  async addAccounts(_: number): Promise<Hex[]> {
    this.#accounts.push(RUNTIME_STATE_ADDED_ACCOUNT_ADDRESS);
    return [...this.#accounts];
  }

  /**
   * Dirty the runtime-only state, which `serialize()` does not capture:
   * a serialize-only snapshot comparison cannot see this change.
   */
  async dirtyRuntimeState(): Promise<void> {
    this.#runtimeState = 'dirty';
  }
}

const ATOMIC_TEST_KEYRING_TYPE = 'Atomic Test Keyring';

const FAKE_ATOMIC_ACCOUNT_ADDRESS: Hex =
  '0x5AC6D462f054690a373FABF8CC28e161003aEB19';

/**
 * Persisted state of the fake atomic keyring.
 */
type FakeAtomicKeyringState = {
  status: 'uninitialized' | 'staged' | 'ready';
};

/**
 * Simulate a remote service with long-running operations.
 */
type FakeRemoteService = {
  performCeremony: Mock;
  activate: Mock;
};

/**
 * Check whether a value is a valid keyring status.
 *
 * @param value - The value to check.
 * @returns Whether the value is a valid state.
 */
function isFakeAtomicKeyringStatus(
  value: unknown,
): value is FakeAtomicKeyringState['status'] {
  return value === 'uninitialized' || value === 'staged' || value === 'ready';
}

/**
 * Create a fake remote service whose operations resolve immediately.
 *
 * @returns The fake remote service.
 */
function createFakeRemoteService(): FakeRemoteService {
  return {
    performCeremony: vi.fn().mockResolvedValue(undefined),
    activate: vi.fn().mockResolvedValue(undefined),
  };
}

/**
 * Test atomic updates and recovery around a remote activation.
 * Creation persists `staged` before activation, then `ready` after success.
 */
class FakeAtomicKeyring extends AtomicKeyring implements Keyring {
  readonly type = ATOMIC_TEST_KEYRING_TYPE;

  readonly init = vi.fn(async (): Promise<void> => undefined);

  readonly #remote: FakeRemoteService;

  #state: FakeAtomicKeyringState = { status: 'uninitialized' };

  constructor(options: { updater: AtomicUpdater; remote: FakeRemoteService }) {
    super({ updater: options.updater });
    this.#remote = options.remote;
  }

  /**
   * Read state without a lock, as the controller does when taking snapshots.
   *
   * @returns The current state.
   */
  get state(): FakeAtomicKeyringState {
    return this.#state;
  }

  async serialize(): Promise<Json> {
    return { status: this.#state.status };
  }

  async deserialize(state: unknown): Promise<void> {
    if (
      typeof state === 'object' &&
      state !== null &&
      hasProperty(state, 'status') &&
      isFakeAtomicKeyringStatus(state.status)
    ) {
      this.#state = { status: state.status };
    }
  }

  async getAccounts(): Promise<Hex[]> {
    return this.#state.status === 'ready' ? [FAKE_ATOMIC_ACCOUNT_ADDRESS] : [];
  }

  async addAccounts(): Promise<Hex[]> {
    throw new Error('FakeAtomicKeyring - addAccounts is not supported');
  }

  /**
   * Persist a checkpoint before activation so failures can be recovered
   * without repeating the ceremony.
   */
  async createAccount(): Promise<void> {
    await this.withWriteLock(async () => {
      await this.#remote.performCeremony();

      await this.update(() => {
        this.#state = { status: 'staged' };
      });

      await this.#remote.activate();

      await this.update(() => {
        this.#state = { status: 'ready' };
      });
    });
  }

  /**
   * Activate a staged keyring without repeating the ceremony.
   */
  async recover(): Promise<void> {
    await this.withWriteLock(async () => {
      if (this.#state.status !== 'staged') {
        return;
      }
      await this.#remote.activate();
      await this.update(() => {
        this.#state = { status: 'ready' };
      });
    });
  }

  /**
   * Commit the staged state directly, bypassing the ceremony.
   */
  async stage(): Promise<void> {
    await this.update(() => {
      this.#state = { status: 'staged' };
    });
  }

  /**
   * Commit the ready state directly, bypassing the ceremony.
   */
  async promote(): Promise<void> {
    await this.update(() => {
      this.#state = { status: 'ready' };
    });
  }

  /**
   * Commit an arbitrary action, for direct tests of `update` dispatch.
   *
   * @param action - The state mutation to commit.
   */
  async commit(action: () => void | Promise<void>): Promise<void> {
    await this.update(action);
  }
}

/**
 * Create an atomic builder that uses the given remote service.
 *
 * @param remote - The remote service to use.
 * @returns The atomic keyring builder.
 */
function buildFakeAtomicKeyringBuilder(
  remote: FakeRemoteService,
): KeyringBuilder {
  return Object.assign(
    ({ update }: KeyringBuilderContext) =>
      new FakeAtomicKeyring({ updater: update, remote }),
    { type: ATOMIC_TEST_KEYRING_TYPE, atomic: true as const },
  );
}

/**
 * A promise that can be resolved from the outside.
 */
type Deferred<Value> = {
  promise: Promise<Value>;
  resolve: (value: Value) => void;
};

/**
 * Create a deferred promise.
 *
 * @returns A deferred promise, with an external `resolve`.
 */
function createDeferred<Value>(): Deferred<Value> {
  const deferred: Partial<Deferred<Value>> = {};
  deferred.promise = new Promise<Value>((resolve) => {
    deferred.resolve = resolve;
  });
  return deferred as Deferred<Value>;
}

/**
 * Let pending promise continuations (microtasks) run, so queued lock
 * acquisitions and callbacks get a chance to start.
 */
async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 10; i++) {
    await Promise.resolve();
  }
}

describe('KeyringController', () => {
  describe('constructor', () => {
    it('allows overwriting the built-in Simple keyring builder', async () => {
      const mockSimpleKeyringBuilder =
        // todo: keyring types are mismatched, this should be fixed in they keyrings themselves
        // @ts-expect-error keyring types are mismatched
        buildKeyringBuilderWithSpy(SimpleKeyring);
      await withController(
        { keyringBuilders: [mockSimpleKeyringBuilder] },
        async ({ controller }) => {
          await controller.addNewKeyring(KeyringTypes.simple);

          expect(mockSimpleKeyringBuilder).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('allows overwriting the built-in HD keyring builder', async () => {
      const mockHdKeyringBuilder = buildKeyringBuilderWithSpy(HdKeyring);
      await withController(
        { keyringBuilders: [mockHdKeyringBuilder] },
        async () => {
          // This is called as part of initializing the controller
          // because the first keyring is assumed to always be an HD keyring
          expect(mockHdKeyringBuilder).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('allows removing a keyring builder without bricking the wallet when metadata was already generated', async () => {
      await withController(
        {
          skipVaultCreation: true,
          state: {
            vault: createVault([
              {
                type: KeyringTypes.hd,
                data: '',
                metadata: { id: 'hd', name: '' },
              },
              {
                type: 'Unsupported',
                data: '',
                metadata: { id: 'unsupported', name: '' },
              },
              {
                type: KeyringTypes.hd,
                data: '',
                metadata: { id: 'hd2', name: '' },
              },
            ]),
          },
        },
        async ({ controller }) => {
          await controller.submitPassword(password);

          expect(controller.state.keyrings).toHaveLength(2);
          expect(controller.state.keyrings[0].type).toBe(KeyringTypes.hd);
          expect(controller.state.keyrings[0].metadata).toStrictEqual({
            id: 'hd',
            name: '',
          });
          expect(controller.state.keyrings[1].type).toBe(KeyringTypes.hd);
          expect(controller.state.keyrings[1].metadata).toStrictEqual({
            id: 'hd2',
            name: '',
          });
        },
      );
    });

    it('allows removing a keyring builder without bricking the wallet when metadata was not yet generated', async () => {
      await withController(
        {
          skipVaultCreation: true,
          state: {
            vault: createVault([
              {
                type: 'HD Key Tree',
                data: '',
                metadata: { id: 'hd', name: '' },
              },
              {
                type: 'HD Key Tree',
                data: '',
                metadata: { id: 'hd2', name: '' },
              },
              // This keyring was already unsupported
              // (no metadata, and is at the end of the array)
              {
                type: MockKeyring.type,
                data: 'unsupported',
              },
            ]),
          },
        },
        async ({ controller }) => {
          await controller.submitPassword(password);

          expect(controller.state.keyrings).toHaveLength(2);
          expect(controller.state.keyrings[0].type).toBe(KeyringTypes.hd);
          expect(controller.state.keyrings[0].metadata).toStrictEqual({
            id: 'hd',
            name: '',
          });
          expect(controller.state.keyrings[1].type).toBe(KeyringTypes.hd);
          expect(controller.state.keyrings[1].metadata).toStrictEqual({
            id: 'hd2',
            name: '',
          });
        },
      );
    });
  });

  describe('addNewAccount', () => {
    describe('when accountCount is not provided', () => {
      it('should add new account', async () => {
        await withController(async ({ controller, initialState }) => {
          const addedAccountAddress = await controller.addNewAccount();
          expect(initialState.keyrings).toHaveLength(1);
          expect(initialState.keyrings[0].accounts).not.toStrictEqual(
            controller.state.keyrings[0].accounts,
          );
          expect(controller.state.keyrings[0].accounts).toHaveLength(2);
          expect(initialState.keyrings[0].accounts).not.toContain(
            addedAccountAddress,
          );
          expect(addedAccountAddress).toBe(
            controller.state.keyrings[0].accounts[1],
          );
        });
      });
    });

    describe('when accountCount is provided', () => {
      it('should add new account if accountCount is in sequence', async () => {
        await withController(async ({ controller, initialState }) => {
          const addedAccountAddress = await controller.addNewAccount(
            initialState.keyrings[0].accounts.length,
          );
          expect(initialState.keyrings).toHaveLength(1);
          expect(initialState.keyrings[0].accounts).not.toStrictEqual(
            controller.state.keyrings[0].accounts,
          );
          expect(controller.state.keyrings[0].accounts).toHaveLength(2);
          expect(initialState.keyrings[0].accounts).not.toContain(
            addedAccountAddress,
          );
          expect(addedAccountAddress).toBe(
            controller.state.keyrings[0].accounts[1],
          );
        });
      });

      it('should throw an error if passed accountCount param is out of sequence', async () => {
        await withController(async ({ controller, initialState }) => {
          const accountCount = initialState.keyrings[0].accounts.length;
          await expect(
            controller.addNewAccount(accountCount + 1),
          ).rejects.toThrow('Account out of sequence');
        });
      });

      it('should not add a new account if called twice with the same accountCount param', async () => {
        await withController(async ({ controller, initialState }) => {
          const accountCount = initialState.keyrings[0].accounts.length;
          const firstAccountAdded =
            await controller.addNewAccount(accountCount);
          const secondAccountAdded =
            await controller.addNewAccount(accountCount);
          expect(firstAccountAdded).toBe(secondAccountAdded);
          expect(controller.state.keyrings[0].accounts).toHaveLength(
            accountCount + 1,
          );
        });
      });

      it('should throw an error if there is no primary keyring', async () => {
        await withController(
          {
            skipVaultCreation: true,
            state: { vault: createVault([{ type: 'Unsupported', data: '' }]) },
          },
          async ({ controller }) => {
            await controller.submitPassword(password);

            await expect(controller.addNewAccount()).rejects.toThrow(
              'No HD keyring found',
            );
          },
        );
      });
    });

    it('should throw error when the controller is locked', async () => {
      await withController(async ({ controller }) => {
        await controller.setLocked();

        await expect(controller.addNewAccount()).rejects.toThrow(
          KeyringControllerErrorMessage.ControllerLocked,
        );
      });
    });

    // Testing fix for bug #4157 {@link https://github.com/MetaMask/core/issues/4157}
    it('should return an existing HD account if the accountCount is lower than oldAccounts', async () => {
      const mockAddress = '0x123';
      stubKeyringClassWithAccount(MockKeyring, mockAddress);
      await withController(
        { keyringBuilders: [keyringBuilderFactory(MockKeyring)] },
        async ({ controller, initialState }) => {
          await controller.addNewKeyring(MockKeyring.type);

          // expect there to be two accounts, 1 from HD and 1 from MockKeyring
          expect(await controller.getAccounts()).toHaveLength(2);

          const accountCount = initialState.keyrings[0].accounts.length;
          // We add a new account for "index 1" (not existing yet)
          const firstAccountAdded =
            await controller.addNewAccount(accountCount);
          // Adding an account for an existing index will return the existing account's address
          const secondAccountAdded =
            await controller.addNewAccount(accountCount);
          expect(firstAccountAdded).toBe(secondAccountAdded);
          expect(controller.state.keyrings[0].accounts).toHaveLength(
            accountCount + 1,
          );
          expect(await controller.getAccounts()).toHaveLength(3);
        },
      );
    });

    it('should throw instead of returning undefined', async () => {
      await withController(async ({ controller }) => {
        vi.spyOn(controller, 'getKeyringsByType').mockReturnValueOnce([
          {
            getAccounts: async (): Promise<[undefined, undefined]> => [
              undefined,
              undefined,
            ],
          },
        ]);

        await expect(controller.addNewAccount(1)).rejects.toThrow(
          "Can't find account at index 1",
        );
      });
    });

    it('should throw error if the account is duplicated', async () => {
      const mockAddress: Hex = '0x123';
      const addAccountsSpy = vi.spyOn(HdKeyring.prototype, 'addAccounts');
      const getAccountsSpy = vi.spyOn(HdKeyring.prototype, 'getAccounts');
      const serializeSpy = vi.spyOn(HdKeyring.prototype, 'serialize');

      addAccountsSpy.mockResolvedValue([mockAddress]);
      getAccountsSpy.mockResolvedValue([mockAddress]);
      await withController(async ({ controller }) => {
        getAccountsSpy.mockResolvedValue([mockAddress, mockAddress]);
        serializeSpy
          .mockResolvedValueOnce({
            mnemonic: [],
            numberOfAccounts: 1,
            hdPath: "m/44'/60'/0'/0",
          })
          .mockResolvedValueOnce({
            mnemonic: [],
            numberOfAccounts: 2,
            hdPath: "m/44'/60'/0'/0",
          });
        await expect(controller.addNewAccount()).rejects.toThrow(
          KeyringControllerErrorMessage.DuplicatedAccount,
        );
      });
    });
  });

  describe('addNewAccountForKeyring', () => {
    it('rejects an unregistered keyring without adding an account', async () => {
      await withController(async ({ controller }) => {
        const keyring = new HdKeyring();
        const addAccounts = vi.spyOn(keyring, 'addAccounts');
        const { vault } = controller.state;

        await expect(
          controller.addNewAccountForKeyring(keyring),
        ).rejects.toThrow(KeyringControllerErrorMessage.KeyringNotFound);

        expect(addAccounts).not.toHaveBeenCalled();
        expect(controller.state.vault).toBe(vault);
      });
    });

    describe('when accountCount is not provided', () => {
      it('should add new account', async () => {
        await withController(async ({ controller, initialState }) => {
          const [primaryKeyring] = controller.getKeyringsByType(
            KeyringTypes.hd,
          ) as EthKeyring[];
          const addedAccountAddress =
            await controller.addNewAccountForKeyring(primaryKeyring);
          expect(initialState.keyrings).toHaveLength(1);
          expect(initialState.keyrings[0].accounts).not.toStrictEqual(
            controller.state.keyrings[0].accounts,
          );
          expect(controller.state.keyrings[0].accounts).toHaveLength(2);
          expect(initialState.keyrings[0].accounts).not.toContain(
            addedAccountAddress,
          );
          expect(addedAccountAddress).toBe(
            controller.state.keyrings[0].accounts[1],
          );
        });
      });

      it('should not throw when `keyring.getAccounts()` returns a shallow copy', async () => {
        await withController(
          {
            keyringBuilders: [keyringBuilderFactory(MockShallowKeyring)],
          },
          async ({ controller }) => {
            await controller.addNewKeyring(MockShallowKeyring.type);
            // TODO: This is a temporary workaround while `addNewAccountForKeyring` is not
            // removed.
            const mockKeyring = controller.getKeyringsByType(
              MockShallowKeyring.type,
            )[0] as EthKeyring;

            vi.spyOn(mockKeyring, 'serialize')
              .mockResolvedValueOnce({ numberOfAccounts: 1 })
              .mockResolvedValueOnce({ numberOfAccounts: 2 });

            const addedAccountAddress =
              await controller.addNewAccountForKeyring(mockKeyring);

            expect(controller.state.keyrings).toHaveLength(2);
            expect(controller.state.keyrings[1].accounts).toHaveLength(1);
            expect(addedAccountAddress).toBe(
              controller.state.keyrings[1].accounts[0],
            );
          },
        );
      });
    });

    describe('when accountCount is provided', () => {
      it('should add new account if accountCount is in sequence', async () => {
        await withController(async ({ controller, initialState }) => {
          const [primaryKeyring] = controller.getKeyringsByType(
            KeyringTypes.hd,
          ) as EthKeyring[];
          const addedAccountAddress =
            await controller.addNewAccountForKeyring(primaryKeyring);
          expect(initialState.keyrings).toHaveLength(1);
          expect(initialState.keyrings[0].accounts).not.toStrictEqual(
            controller.state.keyrings[0].accounts,
          );
          expect(controller.state.keyrings[0].accounts).toHaveLength(2);
          expect(initialState.keyrings[0].accounts).not.toContain(
            addedAccountAddress,
          );
          expect(addedAccountAddress).toBe(
            controller.state.keyrings[0].accounts[1],
          );
        });
      });

      it('should throw an error if passed accountCount param is out of sequence', async () => {
        await withController(async ({ controller, initialState }) => {
          const [primaryKeyring] = controller.getKeyringsByType(
            KeyringTypes.hd,
          ) as EthKeyring[];
          const accountCount = initialState.keyrings[0].accounts.length;
          await expect(
            controller.addNewAccountForKeyring(
              primaryKeyring,
              accountCount + 1,
            ),
          ).rejects.toThrow('Account out of sequence');
        });
      });

      it('should not add a new account if called twice with the same accountCount param', async () => {
        await withController(async ({ controller, initialState }) => {
          const accountCount = initialState.keyrings[0].accounts.length;
          const [primaryKeyring] = controller.getKeyringsByType(
            KeyringTypes.hd,
          ) as EthKeyring[];
          const firstAccountAdded = await controller.addNewAccountForKeyring(
            primaryKeyring,
            accountCount,
          );
          const secondAccountAdded = await controller.addNewAccountForKeyring(
            primaryKeyring,
            accountCount,
          );
          expect(firstAccountAdded).toBe(secondAccountAdded);
          expect(controller.state.keyrings[0].accounts).toHaveLength(
            accountCount + 1,
          );
        });
      });
    });

    it('should throw error when the controller is locked', async () => {
      await withController(async ({ controller }) => {
        const keyring = controller.getKeyringsByType(KeyringTypes.hd)[0];
        await controller.setLocked();

        await expect(
          controller.addNewAccountForKeyring(keyring as EthKeyring),
        ).rejects.toThrow(KeyringControllerErrorMessage.ControllerLocked);
      });
    });
  });

  describe('addNewKeyring', () => {
    describe('when there is a builder for the given type', () => {
      it('should add new keyring', async () => {
        await withController(async ({ controller, initialState }) => {
          const initialKeyrings = initialState.keyrings;
          await controller.addNewKeyring(KeyringTypes.simple);
          expect(controller.state.keyrings).not.toStrictEqual(initialKeyrings);
          expect(controller.state.keyrings).toHaveLength(2);
        });
      });

      it('should return a readonly object as metadata', async () => {
        await withController(async ({ controller }) => {
          const newMetadata = await controller.addNewKeyring(KeyringTypes.hd);

          expect(() => {
            newMetadata.name = 'new name';
          }).toThrow(/Cannot assign to read only property 'name'/u);
        });
      });
    });

    describe('when there is no builder for the given type', () => {
      it('should throw error', async () => {
        await withController(async ({ controller }) => {
          await expect(controller.addNewKeyring('fake')).rejects.toThrow(
            'KeyringController - No keyringBuilder found for keyring. Keyring type: fake',
          );
        });
      });
    });

    it('should throw error when the controller is locked', async () => {
      await withController(async ({ controller }) => {
        await controller.setLocked();

        await expect(controller.addNewKeyring(KeyringTypes.hd)).rejects.toThrow(
          KeyringControllerErrorMessage.ControllerLocked,
        );
      });
    });
  });

  describe('createNewVaultAndRestore', () => {
    it('should create new vault and restore', async () => {
      await withController(async ({ controller, initialState }) => {
        const initialKeyrings = controller.state.keyrings;
        await controller.createNewVaultAndRestore(password, uint8ArraySeed);
        expect(controller.state).not.toBe(initialState);
        expect(controller.state.vault).toBeDefined();
        expect(controller.state.keyrings).toHaveLength(initialKeyrings.length);
        // new keyring metadata should be generated
        expect(controller.state.keyrings).not.toStrictEqual(initialKeyrings);
      });
    });

    it('should call encryptor.encrypt with the same keyrings if old seedWord is used', async () => {
      await withController(async ({ controller, encryptor }) => {
        const encryptSpy = vi.spyOn(encryptor, 'encryptWithKey');
        const serializedKeyring = await controller.withKeyring(
          { type: 'HD Key Tree' },
          async ({ keyring }) => keyring.serialize(),
        );
        const currentSeedWord = await controller.exportSeedPhrase({ password });

        await controller.createNewVaultAndRestore(password, currentSeedWord);

        const key = JSON.parse(MOCK_ENCRYPTION_KEY);
        expect(encryptSpy).toHaveBeenCalledWith(key, [
          {
            data: serializedKeyring,
            type: 'HD Key Tree',
            metadata: {
              id: expect.any(String),
              name: '',
            },
          },
        ]);
      });
    });

    it('should create new vault with a different password', async () => {
      await withController(async ({ controller, initialState }) => {
        const initialKeyrings = controller.state.keyrings;

        await controller.createNewVaultAndRestore(
          'new-password',
          uint8ArraySeed,
        );

        expect(controller.state).not.toBe(initialState);
        expect(controller.state.vault).toBeDefined();
        expect(controller.state.keyrings).toHaveLength(initialKeyrings.length);
        // new keyring metadata should be generated
        expect(controller.state.keyrings).not.toStrictEqual(initialKeyrings);
      });
    });

    it('should throw error if creating new vault and restore without password', async () => {
      await withController(async ({ controller }) => {
        await expect(
          controller.createNewVaultAndRestore('', uint8ArraySeed),
        ).rejects.toThrow(KeyringControllerErrorMessage.InvalidEmptyPassword);
      });
    });

    it('should throw error if creating new vault and restoring without seed phrase', async () => {
      await withController(async ({ controller }) => {
        await expect(
          controller.createNewVaultAndRestore(
            password,
            // @ts-expect-error invalid seed phrase
            '',
          ),
        ).rejects.toThrow(
          'Eth-Hd-Keyring: Deserialize method cannot be called with an opts value for numberOfAccounts and no menmonic',
        );
      });
    });

    it('should set encryptionKey and encryptionSalt in state', async () => {
      await withController(async ({ controller }) => {
        await controller.createNewVaultAndRestore(password, uint8ArraySeed);
        expect(controller.state.encryptionKey).toBeDefined();
        expect(controller.state.encryptionSalt).toBeDefined();
      });
    });
  });

  describe('createNewVaultAndKeychain', () => {
    describe('when there is no existing vault', () => {
      it('should create new vault, mnemonic and keychain', async () => {
        await withController(
          { skipVaultCreation: true },
          async ({ controller }) => {
            await controller.createNewVaultAndKeychain(password);

            const currentSeedPhrase = await controller.exportSeedPhrase({
              password,
            });

            expect(currentSeedPhrase.length).toBeGreaterThan(0);
            expect(
              isValidHexAddress(
                controller.state.keyrings[0].accounts[0] as Hex,
              ),
            ).toBe(true);
            expect(controller.state.vault).toBeDefined();
          },
        );
      });

      it('should set encryptionKey and encryptionSalt in state', async () => {
        await withController(
          { skipVaultCreation: true },
          async ({ controller }) => {
            await controller.createNewVaultAndKeychain(password);

            expect(controller.state.encryptionKey).toBeDefined();
            expect(controller.state.encryptionSalt).toBeDefined();
          },
        );
      });

      it('should set default state', async () => {
        await withController(
          { skipVaultCreation: true },
          async ({ controller }) => {
            await controller.createNewVaultAndKeychain(password);

            expect(controller.state.keyrings).not.toStrictEqual([]);
            const keyring = controller.state.keyrings[0];
            expect(keyring.accounts).not.toStrictEqual([]);
            expect(keyring.type).toBe('HD Key Tree');
            expect(controller.state.vault).toBeDefined();
          },
        );
      });

      it('should throw error if password is of wrong type', async () => {
        await withController(
          { skipVaultCreation: true },
          async ({ controller }) => {
            await expect(
              controller.createNewVaultAndKeychain(
                // @ts-expect-error invalid password
                123,
              ),
            ).rejects.toThrow(KeyringControllerErrorMessage.WrongPasswordType);
          },
        );
      });

      it('should throw error if the first account is not found on the keyring', async () => {
        vi.spyOn(HdKeyring.prototype, 'getAccounts').mockResolvedValue([]);
        await withController(
          { skipVaultCreation: true },
          async ({ controller }) => {
            await expect(
              controller.createNewVaultAndKeychain(password),
            ).rejects.toThrow(KeyringControllerErrorMessage.NoFirstAccount);
          },
        );
      });

      it('should throw error when HD keyring does not support generateRandomMnemonic', async () => {
        // Create a custom HD keyring that doesn't support generateRandomMnemonic
        class MockHdKeyringWithoutMnemonic {
          static type = 'HD Key Tree';

          type = 'HD Key Tree';

          async getAccounts(): Promise<string[]> {
            return [];
          }

          async addAccounts(): Promise<string[]> {
            return [];
          }

          serialize = async (): Promise<{ type: string }> => ({
            type: this.type,
          });

          deserialize = async (): Promise<void> => {
            // noop
          };
        }

        const mockBuilder = keyringBuilderFactory(
          MockHdKeyringWithoutMnemonic as unknown as KeyringClass,
        );

        await withController(
          {
            skipVaultCreation: true,
            keyringBuilders: [mockBuilder],
          },
          async ({ controller }) => {
            // Try to create a new vault, which will attempt to generate a mnemonic
            await expect(
              controller.createNewVaultAndKeychain(password),
            ).rejects.toThrow(
              KeyringControllerErrorMessage.UnsupportedGenerateRandomMnemonic,
            );
          },
        );
      });
    });

    describe('when there is an existing vault', () => {
      it('should not create a new vault or keychain', async () => {
        await withController(async ({ controller, initialState }) => {
          const initialSeedWord = await controller.exportSeedPhrase({
            password,
          });
          expect(initialSeedWord).toBeDefined();
          const initialVault = controller.state.vault;

          await controller.createNewVaultAndKeychain(password);

          const currentSeedWord = await controller.exportSeedPhrase({
            password,
          });
          expect(initialState).toStrictEqual(controller.state);
          expect(initialSeedWord).toBe(currentSeedWord);
          expect(initialVault).toStrictEqual(controller.state.vault);
        });
      });

      it('should set encryptionKey and encryptionSalt in state', async () => {
        await withController(async ({ controller }) => {
          await controller.setLocked();
          expect(controller.state.encryptionKey).toBeUndefined();
          expect(controller.state.encryptionSalt).toBeUndefined();

          await controller.createNewVaultAndKeychain(password);

          expect(controller.state.encryptionKey).toBeDefined();
          expect(controller.state.encryptionSalt).toBeDefined();
        });
      });
    });
  });

  describe('setLocked', () => {
    it('should set locked correctly', async () => {
      await withController(async ({ controller }) => {
        expect(controller.isUnlocked()).toBe(true);
        expect(controller.state.isUnlocked).toBe(true);

        await controller.setLocked();

        expect(controller.isUnlocked()).toBe(false);
        expect(controller.state.isUnlocked).toBe(false);
        expect(controller.state).not.toHaveProperty('encryptionKey');
        expect(controller.state).not.toHaveProperty('encryptionSalt');
      });
    });

    it('should emit KeyringController:lock event', async () => {
      await withController(async ({ controller, messenger }) => {
        const listener = vi.fn();
        messenger.subscribe('KeyringController:lock', listener);
        await controller.setLocked();
        expect(listener).toHaveBeenCalled();
      });
    });

    it('should throw error when the controller is locked', async () => {
      await withController(async ({ controller }) => {
        await controller.setLocked();

        await expect(controller.setLocked()).rejects.toThrow(
          KeyringControllerErrorMessage.ControllerLocked,
        );
      });
    });
  });

  describe('exportSeedPhrase', () => {
    describe('when mnemonic is not exportable', () => {
      it('should throw error', async () => {
        await withController(async ({ controller }) => {
          const primaryKeyring = controller.getKeyringsByType(
            KeyringTypes.hd,
          )[0] as EthKeyring & { mnemonic: string };

          primaryKeyring.mnemonic = '';

          await expect(
            controller.exportSeedPhrase({ password }),
          ).rejects.toThrow("Can't get mnemonic bytes from keyring");
        });
      });
    });

    describe('when mnemonic is exportable', () => {
      describe('when correct password is provided', () => {
        it('should export seed phrase without keyringId', async () => {
          await withController(async ({ controller }) => {
            const seed = await controller.exportSeedPhrase({ password });
            expect(seed).not.toBe('');
          });
        });

        it('should export seed phrase with valid keyringId', async () => {
          await withController(async ({ controller, initialState }) => {
            const keyringId = initialState.keyrings[0].metadata.id;
            const seed = await controller.exportSeedPhrase(
              { password },
              keyringId,
            );
            expect(seed).not.toBe('');
          });
        });

        it('should throw error if keyringId is invalid', async () => {
          await withController(async ({ controller }) => {
            await expect(
              controller.exportSeedPhrase({ password }, 'invalid-id'),
            ).rejects.toThrow('Keyring not found');
          });
        });
      });

      describe('when wrong password is provided', () => {
        it('should export seed phrase', async () => {
          await withController(async ({ controller, encryptor }) => {
            vi.spyOn(encryptor, 'decrypt').mockRejectedValueOnce(
              new Error('Invalid password'),
            );
            await expect(
              controller.exportSeedPhrase({ password: '' }),
            ).rejects.toThrow('Invalid password');
          });
        });

        it('should throw invalid password error with valid keyringId', async () => {
          await withController(
            async ({ controller, encryptor, initialState }) => {
              const keyringId = initialState.keyrings[0].metadata.id;
              vi.spyOn(encryptor, 'decrypt').mockRejectedValueOnce(
                new Error('Invalid password'),
              );
              await expect(
                controller.exportSeedPhrase({ password: '' }, keyringId),
              ).rejects.toThrow('Invalid password');
            },
          );
        });
      });

      describe('when correct encryption key is provided', () => {
        it('should export seed phrase with an encryption key credential', async () => {
          await withController(async ({ controller }) => {
            const encryptionKey = await controller.exportEncryptionKey();
            const seed = await controller.exportSeedPhrase({ encryptionKey });
            expect(seed).not.toBe('');
          });
        });

        it('should export seed phrase with an encryption key and a valid keyringId', async () => {
          await withController(async ({ controller, initialState }) => {
            const keyringId = initialState.keyrings[0].metadata.id;
            const encryptionKey = await controller.exportEncryptionKey();
            const seed = await controller.exportSeedPhrase(
              { encryptionKey },
              keyringId,
            );
            expect(seed).not.toBe('');
          });
        });

        it('should export seed phrase with an encryption key and matching encryptionSalt', async () => {
          await withController(async ({ controller, initialState }) => {
            const encryptionKey = await controller.exportEncryptionKey();
            const seed = await controller.exportSeedPhrase({
              encryptionKey,
              encryptionSalt: initialState.encryptionSalt,
            });
            expect(seed).not.toBe('');
          });
        });
      });

      describe('when encryptionSalt does not match the vault', () => {
        it('should throw error', async () => {
          await withController(async ({ controller }) => {
            const encryptionKey = await controller.exportEncryptionKey();
            await expect(
              controller.exportSeedPhrase({
                encryptionKey,
                encryptionSalt: '0x1234',
              }),
            ).rejects.toThrow(KeyringControllerErrorMessage.ExpiredCredentials);
          });
        });
      });

      describe('when wrong encryption key is provided', () => {
        it('should throw the decryption error', async () => {
          await withController(async ({ controller, encryptor }) => {
            const encryptionKey = await controller.exportEncryptionKey();
            vi.spyOn(encryptor, 'decryptWithKey').mockRejectedValueOnce(
              new Error('Invalid key'),
            );
            await expect(
              controller.exportSeedPhrase({ encryptionKey }),
            ).rejects.toThrow('Invalid key');
          });
        });
      });

      describe('when vault is missing', () => {
        it('should throw error', async () => {
          await withController(
            {
              skipVaultCreation: true,
              state: {
                isUnlocked: true,
              } as KeyringControllerState,
            },
            async ({ controller }) => {
              await expect(
                controller.exportSeedPhrase({
                  encryptionKey: 'encryption-key',
                }),
              ).rejects.toThrow(KeyringControllerErrorMessage.VaultError);
            },
          );
        });
      });
    });

    it('should throw error when the controller is locked', async () => {
      await withController(async ({ controller }) => {
        await controller.setLocked();

        await expect(controller.exportSeedPhrase({ password })).rejects.toThrow(
          KeyringControllerErrorMessage.ControllerLocked,
        );
      });
    });
  });

  describe('exportAccount', () => {
    describe('when the keyring for the given address supports exportAccount', () => {
      describe('when correct password is provided', () => {
        describe('when correct account is provided', () => {
          it('should export account', async () => {
            await withController(async ({ controller, initialState }) => {
              const account = initialState.keyrings[0].accounts[0];
              const newPrivateKey = await controller.exportAccount(
                { password },
                account,
              );
              expect(newPrivateKey).not.toBe('');
            });
          });
        });

        describe('when wrong account is provided', () => {
          it('should throw error', async () => {
            await withController(async ({ controller }) => {
              await expect(
                controller.exportAccount({ password }, ''),
              ).rejects.toThrow(KeyringControllerErrorMessage.KeyringNotFound);
            });
          });
        });
      });

      describe('when wrong password is provided', () => {
        it('should throw error', async () => {
          await withController(
            async ({ controller, initialState, encryptor }) => {
              const account = initialState.keyrings[0].accounts[0];
              vi.spyOn(encryptor, 'decrypt').mockRejectedValueOnce(
                new Error('Invalid password'),
              );
              await expect(
                controller.exportAccount({ password: '' }, account),
              ).rejects.toThrow('Invalid password');
            },
          );
        });
      });

      describe('when correct encryption key is provided', () => {
        it('should export account with an encryption key credential', async () => {
          await withController(async ({ controller, initialState }) => {
            const account = initialState.keyrings[0].accounts[0];
            const encryptionKey = await controller.exportEncryptionKey();
            const newPrivateKey = await controller.exportAccount(
              { encryptionKey },
              account,
            );
            expect(newPrivateKey).not.toBe('');
          });
        });
      });

      describe('when wrong encryption key is provided', () => {
        it('should throw the decryption error', async () => {
          await withController(
            async ({ controller, initialState, encryptor }) => {
              const account = initialState.keyrings[0].accounts[0];
              const encryptionKey = await controller.exportEncryptionKey();
              vi.spyOn(encryptor, 'decryptWithKey').mockRejectedValueOnce(
                new Error('Invalid key'),
              );
              await expect(
                controller.exportAccount({ encryptionKey }, account),
              ).rejects.toThrow('Invalid key');
            },
          );
        });
      });
    });

    it('should throw error when the controller is locked', async () => {
      await withController(async ({ controller, initialState }) => {
        const account = initialState.keyrings[0].accounts[0];
        await controller.setLocked();

        await expect(
          controller.exportAccount({ password }, account),
        ).rejects.toThrow(KeyringControllerErrorMessage.ControllerLocked);
      });
    });

    describe('when the keyring for the given address does not support exportAccount', () => {
      it('should throw error', async () => {
        const address = '0x5AC6D462f054690a373FABF8CC28e161003aEB19';
        stubKeyringClassWithAccount(MockKeyring, address);
        await withController(
          { keyringBuilders: [keyringBuilderFactory(MockKeyring)] },
          async ({ controller }) => {
            await controller.addNewKeyring(MockKeyring.type);

            await expect(
              controller.exportAccount({ password }, address),
            ).rejects.toThrow(
              KeyringControllerErrorMessage.UnsupportedExportAccount,
            );
          },
        );
      });
    });
  });

  describe('getAccounts', () => {
    it('should get accounts', async () => {
      await withController(async ({ controller, initialState }) => {
        const initialAccount = initialState.keyrings[0].accounts;
        const accounts = await controller.getAccounts();
        expect(accounts).toStrictEqual(initialAccount);
      });
    });

    it('should throw error when the controller is locked', async () => {
      await withController(async ({ controller }) => {
        await controller.setLocked();

        await expect(controller.getAccounts()).rejects.toThrow(
          KeyringControllerErrorMessage.ControllerLocked,
        );
      });
    });
  });

  describe('getAccountKeyringType', () => {
    it('should return the keyring type for the given account', async () => {
      await withController(async ({ controller, initialState }) => {
        const account = initialState.keyrings[0].accounts[0];
        const keyringType = await controller.getAccountKeyringType(account);
        expect(keyringType).toBe(KeyringTypes.hd);
      });
    });

    it('should throw error if no keyring is found for the given account', async () => {
      await withController(async ({ controller }) => {
        await expect(controller.getAccountKeyringType('0x')).rejects.toThrow(
          KeyringControllerErrorMessage.KeyringNotFound,
        );
      });
    });
  });

  describe('getEncryptionPublicKey', () => {
    describe('when the keyring for the given address supports getEncryptionPublicKey', () => {
      it('should return the correct encryption public key', async () => {
        await withController(async ({ controller }) => {
          const importedAccountAddress =
            await controller.importAccountWithStrategy(
              AccountImportStrategy.privateKey,
              [privateKey],
            );

          const encryptionPublicKey = await controller.getEncryptionPublicKey(
            importedAccountAddress,
          );

          expect(encryptionPublicKey).toBe(
            'ZfKqt4HSy4tt9/WvqP3QrnzbIS04cnV//BhksKbLgVA=',
          );
        });
      });
    });

    describe('when the keyring for the given address does not support getEncryptionPublicKey', () => {
      it('should throw error', async () => {
        const address = '0x5AC6D462f054690a373FABF8CC28e161003aEB19';
        stubKeyringClassWithAccount(MockKeyring, address);
        await withController(
          { keyringBuilders: [keyringBuilderFactory(MockKeyring)] },
          async ({ controller }) => {
            await controller.addNewKeyring(MockKeyring.type);

            await expect(
              controller.getEncryptionPublicKey(address),
            ).rejects.toThrow(
              KeyringControllerErrorMessage.UnsupportedGetEncryptionPublicKey,
            );
          },
        );
      });
    });

    it('should throw error when the controller is locked', async () => {
      await withController(async ({ controller, initialState }) => {
        await controller.setLocked();

        await expect(
          controller.getEncryptionPublicKey(
            initialState.keyrings[0].accounts[0],
          ),
        ).rejects.toThrow(KeyringControllerErrorMessage.ControllerLocked);
      });
    });
  });

  describe('decryptMessage', () => {
    describe('when the keyring for the given address supports decryptMessage', () => {
      it('should successfully decrypt a message with valid parameters and return the raw decryption result', async () => {
        await withController(async ({ controller }) => {
          const importedAccountAddress =
            await controller.importAccountWithStrategy(
              AccountImportStrategy.privateKey,
              [privateKey],
            );
          const message = 'Hello, encrypted world!';
          const encryptedMessage = await encrypt({
            publicKey: await controller.getEncryptionPublicKey(
              importedAccountAddress,
            ),
            data: message,
            version: 'x25519-xsalsa20-poly1305',
          });

          const messageParams = {
            from: importedAccountAddress,
            data: encryptedMessage,
          };

          const result = await controller.decryptMessage(messageParams);

          expect(result).toBe(message);
        });
      });

      it("should throw an error if the 'from' parameter is not a valid account address", async () => {
        await withController(async ({ controller }) => {
          const messageParams = {
            from: 'invalid address',
            data: {
              version: '1.0',
              nonce: '123456',
              ephemPublicKey: '0xabcdef1234567890',
              ciphertext: '0xabcdef1234567890',
            },
          };

          await expect(
            controller.decryptMessage(messageParams),
          ).rejects.toThrow(KeyringControllerErrorMessage.KeyringNotFound);
        });
      });
    });

    describe('when the keyring for the given address does not support decryptMessage', () => {
      it('should throw error', async () => {
        const address = '0x5AC6D462f054690a373FABF8CC28e161003aEB19';
        stubKeyringClassWithAccount(MockKeyring, address);
        await withController(
          { keyringBuilders: [keyringBuilderFactory(MockKeyring)] },
          async ({ controller }) => {
            await controller.addNewKeyring(MockKeyring.type);

            await expect(
              controller.decryptMessage({
                from: address,
                data: {
                  version: '1.0',
                  nonce: '123456',
                  ephemPublicKey: '0xabcdef1234567890',
                  ciphertext: '0xabcdef1234567890',
                },
              }),
            ).rejects.toThrow(
              KeyringControllerErrorMessage.UnsupportedDecryptMessage,
            );
          },
        );
      });
    });

    it('should throw error when the controller is locked', async () => {
      await withController(async ({ controller, initialState }) => {
        await controller.setLocked();

        await expect(
          controller.decryptMessage({
            from: initialState.keyrings[0].accounts[0],
            data: {
              version: '1.0',
              nonce: '123456',
              ephemPublicKey: '0xabcdef1234567890',
              ciphertext: '0xabcdef1234567890',
            },
          }),
        ).rejects.toThrow(KeyringControllerErrorMessage.ControllerLocked);
      });
    });
  });

  describe('getKeyringForAccount', () => {
    describe('when existing account is provided', () => {
      it('should get correct keyring', async () => {
        await withController(async ({ controller }) => {
          const normalizedInitialAccounts =
            controller.state.keyrings[0].accounts.map(normalize);
          const keyring = (await controller.getKeyringForAccount(
            // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
            normalizedInitialAccounts[0]!,
          )) as EthKeyring;
          expect(keyring.type).toBe('HD Key Tree');
          expect(await keyring.getAccounts()).toStrictEqual(
            normalizedInitialAccounts,
          );
        });
      });
    });

    describe('when non-existing account is provided', () => {
      it('should throw error if no account matches the address', async () => {
        await withController(async ({ controller }) => {
          await expect(
            controller.getKeyringForAccount(
              '0x0000000000000000000000000000000000000000',
            ),
          ).rejects.toThrow(KeyringControllerErrorMessage.KeyringNotFound);
        });
      });

      it('should throw an error if there is no keyring', async () => {
        await withController(
          {
            skipVaultCreation: true,
            state: { vault: createVault([{ type: 'Unsupported', data: '' }]) },
          },
          async ({ controller }) => {
            await controller.submitPassword(password);

            await expect(
              controller.getKeyringForAccount(
                '0x0000000000000000000000000000000000000000',
              ),
            ).rejects.toThrow(KeyringControllerErrorMessage.NoKeyring);
          },
        );
      });

      it('should throw an error if the controller is locked', async () => {
        await withController(async ({ controller }) => {
          await controller.setLocked();

          await expect(
            controller.getKeyringForAccount(
              '0x51253087e6f8358b5f10c0a94315d69db3357859',
            ),
          ).rejects.toThrow(KeyringControllerErrorMessage.ControllerLocked);
        });
      });
    });

    it('should throw error when the controller is locked', async () => {
      await withController(async ({ controller, initialState }) => {
        await controller.setLocked();

        await expect(
          controller.getKeyringForAccount(initialState.keyrings[0].accounts[0]),
        ).rejects.toThrow(KeyringControllerErrorMessage.ControllerLocked);
      });
    });
  });

  describe('getKeyringsByType', () => {
    describe('when existing type is provided', () => {
      it('should return keyrings of the right type', async () => {
        await withController(async ({ controller }) => {
          const keyrings = controller.getKeyringsByType(
            KeyringTypes.hd,
          ) as EthKeyring[];
          expect(keyrings).toHaveLength(1);
          expect(keyrings[0].type).toBe(KeyringTypes.hd);
          expect(await keyrings[0].getAccounts()).toStrictEqual(
            controller.state.keyrings[0].accounts.map(normalize),
          );
        });
      });
    });

    describe('when non existing type is provided', () => {
      it('should return an empty array', async () => {
        await withController(async ({ controller }) => {
          const keyrings = controller.getKeyringsByType('fake');
          expect(keyrings).toHaveLength(0);
        });
      });
    });

    it('should throw error when the controller is locked', async () => {
      await withController(async ({ controller }) => {
        await controller.setLocked();

        expect(() => controller.getKeyringsByType(KeyringTypes.hd)).toThrow(
          KeyringControllerErrorMessage.ControllerLocked,
        );
      });
    });
  });

  describe('persistAllKeyrings', () => {
    it('should reflect changes made directly to a keyring into the KeyringController state', async () => {
      await withController(async ({ controller }) => {
        const primaryKeyring = controller.getKeyringsByType(
          KeyringTypes.hd,
        )[0] as EthKeyring;
        const [addedAccount] = await primaryKeyring.addAccounts(1);

        await controller.persistAllKeyrings();

        expect(controller.state.keyrings[0].accounts[1]).toBe(addedAccount);
      });
    });

    it('should throw error when locked', async () => {
      await withController(async ({ controller }) => {
        await controller.setLocked();

        await expect(controller.persistAllKeyrings()).rejects.toThrow(
          KeyringControllerErrorMessage.ControllerLocked,
        );
      });
    });
  });

  describe('importAccountWithStrategy', () => {
    describe('using strategy privateKey', () => {
      describe('when correct key is provided', () => {
        it('should import account', async () => {
          await withController(async ({ controller, initialState }) => {
            const address = '0x51253087e6f8358b5f10c0a94315d69db3357859';
            const newKeyring = {
              accounts: [address],
              type: 'Simple Key Pair',
            };
            const importedAccountAddress =
              await controller.importAccountWithStrategy(
                AccountImportStrategy.privateKey,
                [privateKey],
              );
            const modifiedState = {
              ...initialState,
              keyrings: [
                initialState.keyrings[0],
                {
                  ...newKeyring,
                  metadata: controller.state.keyrings[1].metadata,
                },
              ],
            };
            const modifiedStateWithoutVault = {
              ...modifiedState,
              vault: undefined,
            };
            const stateWithoutVault = {
              ...controller.state,
              vault: undefined,
            };
            expect(stateWithoutVault).toStrictEqual(modifiedStateWithoutVault);
            expect(importedAccountAddress).toBe(address);
          });
        });

        // TODO: Either fix this lint violation or explain why it's necessary to ignore.
        // eslint-disable-next-line vitest/expect-expect
        it('should not select imported account', async () => {
          await withController(async ({ controller }) => {
            await controller.importAccountWithStrategy(
              AccountImportStrategy.privateKey,
              [privateKey],
            );
          });
        });
      });

      describe('when wrong key is provided', () => {
        it('should not import account', async () => {
          await withController(async ({ controller }) => {
            await expect(
              controller.importAccountWithStrategy(
                AccountImportStrategy.privateKey,
                [],
              ),
            ).rejects.toThrow('Cannot import an empty key.');

            await expect(
              controller.importAccountWithStrategy(
                AccountImportStrategy.privateKey,
                ['123'],
              ),
            ).rejects.toThrow('Cannot import invalid private key.');

            await expect(
              controller.importAccountWithStrategy(
                AccountImportStrategy.privateKey,
                ['0xblahblah'],
              ),
            ).rejects.toThrow('Cannot import invalid private key.');

            await expect(
              controller.importAccountWithStrategy(
                AccountImportStrategy.privateKey,
                [privateKey.slice(1)],
              ),
            ).rejects.toThrow('Cannot import invalid private key.');
          });
        });
      });
    });

    describe('using strategy json', () => {
      describe('when correct data is provided', () => {
        it('should import account', async () => {
          await withController(async ({ controller, initialState }) => {
            const somePassword = 'holachao123';
            const address = '0xb97c80fab7a3793bbe746864db80d236f1345ea7';

            const importedAccountAddress =
              await controller.importAccountWithStrategy(
                AccountImportStrategy.json,
                [input, somePassword],
              );

            const newKeyring = {
              accounts: [address],
              type: 'Simple Key Pair',
            };
            const modifiedState = {
              ...initialState,
              keyrings: [
                initialState.keyrings[0],
                {
                  ...newKeyring,
                  metadata: controller.state.keyrings[1].metadata,
                },
              ],
            };
            const modifiedStateWithoutVault = {
              ...modifiedState,
              vault: undefined,
            };
            const stateWithoutVault = {
              ...controller.state,
              vault: undefined,
            };
            expect(stateWithoutVault).toStrictEqual(modifiedStateWithoutVault);
            expect(importedAccountAddress).toBe(address);
          });
        });

        // TODO: Either fix this lint violation or explain why it's necessary to ignore.
        // eslint-disable-next-line vitest/expect-expect
        it('should not select imported account', async () => {
          await withController(async ({ controller }) => {
            const somePassword = 'holachao123';
            await controller.importAccountWithStrategy(
              AccountImportStrategy.json,
              [input, somePassword],
            );
          });
        });

        it('should throw error when importing a duplicate account', async () => {
          await withController(async ({ controller }) => {
            const somePassword = 'holachao123';
            await controller.importAccountWithStrategy(
              AccountImportStrategy.json,
              [input, somePassword],
            );

            await expect(
              controller.importAccountWithStrategy(AccountImportStrategy.json, [
                input,
                somePassword,
              ]),
            ).rejects.toThrow(KeyringControllerErrorMessage.DuplicatedAccount);
          });
        });
      });

      describe('when wrong data is provided', () => {
        it('should not import account with empty json', async () => {
          await withController(async ({ controller }) => {
            const somePassword = 'holachao123';
            await expect(
              controller.importAccountWithStrategy(AccountImportStrategy.json, [
                '',
                somePassword,
              ]),
            ).rejects.toThrow('Unexpected end of JSON input');
          });
        });

        it('should not import account with wrong password', async () => {
          await withController(async ({ controller }) => {
            const somePassword = 'holachao12';

            await expect(
              controller.importAccountWithStrategy(AccountImportStrategy.json, [
                input,
                somePassword,
              ]),
            ).rejects.toThrow(
              'Key derivation failed - possibly wrong passphrase',
            );
          });
        });

        it('should not import account with empty password', async () => {
          await withController(async ({ controller }) => {
            await expect(
              controller.importAccountWithStrategy(AccountImportStrategy.json, [
                input,
                '',
              ]),
            ).rejects.toThrow(
              'Key derivation failed - possibly wrong passphrase',
            );
          });
        });
      });
    });

    describe('using unrecognized strategy', () => {
      it('should throw an unexpected import strategy error', async () => {
        await withController(async ({ controller }) => {
          const somePassword = 'holachao123';
          await expect(
            controller.importAccountWithStrategy(
              'junk' as AccountImportStrategy,
              [input, somePassword],
            ),
          ).rejects.toThrow("Unexpected import strategy: 'junk'");
        });
      });
    });

    it('should throw error when the controller is locked', async () => {
      await withController(async ({ controller }) => {
        await controller.setLocked();

        await expect(
          controller.importAccountWithStrategy(
            AccountImportStrategy.privateKey,
            [input, 'password'],
          ),
        ).rejects.toThrow(KeyringControllerErrorMessage.ControllerLocked);
      });
    });
  });

  describe('removeAccount', () => {
    describe('when the keyring for the given address supports removeAccount', () => {
      /**
       * If there is only HD Key Tree keyring with 1 account and removeAccount is called passing that account
       * It deletes keyring object also from state - not sure if this is correct behavior.
       * https://github.com/MetaMask/core/issues/801
       *
       * Update: The behaviour is now modified to never remove the HD keyring as a preventive and temporal solution to the current race
       * condition case we have been seeing lately. https://github.com/MetaMask/mobile-planning/issues/1507
       * Enforcing this behaviour is not a 100% correct and it should be responsibility of the consumer to handle the accounts
       * and keyrings in a way that it matches the expected behaviour.
       */
      it('should not remove HD Key Tree keyring nor the single account from state', async () => {
        await withController(async ({ controller, initialState }) => {
          const account = initialState.keyrings[0].accounts[0] as Hex;
          await expect(controller.removeAccount(account)).rejects.toThrow(
            KeyringControllerErrorMessage.LastAccountInPrimaryKeyring,
          );
          expect(controller.state.keyrings).toHaveLength(1);
          expect(controller.state.keyrings[0].accounts).toHaveLength(1);
        });
      });

      it('should not remove primary keyring when address is not normalized', async () => {
        await withController(async ({ controller, initialState }) => {
          const account = initialState.keyrings[0].accounts[0] as Hex;
          // Convert to checksummed/uppercase address (non-normalized), keeping 0x prefix lowercase
          const nonNormalizedAccount = `0x${account.slice(2).toUpperCase()}`;
          await expect(
            controller.removeAccount(nonNormalizedAccount),
          ).rejects.toThrow(
            KeyringControllerErrorMessage.LastAccountInPrimaryKeyring,
          );
          expect(controller.state.keyrings).toHaveLength(1);
          expect(controller.state.keyrings[0].accounts).toHaveLength(1);
        });
      });

      it('should not remove primary keyring if it has no accounts even if it has more than one HD keyring', async () => {
        await withController(async ({ controller }) => {
          await controller.addNewKeyring(KeyringTypes.hd);
          await expect(
            controller.removeAccount(controller.state.keyrings[0].accounts[0]),
          ).rejects.toThrow(
            KeyringControllerErrorMessage.LastAccountInPrimaryKeyring,
          );
        });
      });

      it('should remove account', async () => {
        await withController(async ({ controller, initialState }) => {
          await controller.importAccountWithStrategy(
            AccountImportStrategy.privateKey,
            [privateKey],
          );
          await controller.removeAccount(
            '0x51253087e6f8358b5f10c0a94315d69db3357859',
          );
          expect(controller.state).toStrictEqual(initialState);
        });
      });

      it('should emit `accountRemoved` event', async () => {
        await withController(async ({ controller, messenger }) => {
          await controller.importAccountWithStrategy(
            AccountImportStrategy.privateKey,
            [privateKey],
          );
          const listener = vi.fn();
          messenger.subscribe('KeyringController:accountRemoved', listener);

          const removedAccount = '0x51253087e6f8358b5f10c0a94315d69db3357859';
          await controller.removeAccount(removedAccount);

          expect(listener).toHaveBeenCalledWith(removedAccount);
        });
      });

      it('should not remove account if wrong address is provided', async () => {
        await withController(async ({ controller }) => {
          await controller.importAccountWithStrategy(
            AccountImportStrategy.privateKey,
            [privateKey],
          );

          await expect(
            controller.removeAccount(
              '0x0000000000000000000000000000000000000000',
            ),
          ).rejects.toThrow('KeyringController - No keyring found');

          await expect(
            controller.removeAccount('0xDUMMY_INPUT'),
          ).rejects.toThrow('KeyringController - No keyring found');
        });
      });

      it('should remove the keyring if last account is removed and its not primary keyring', async () => {
        await withController(async ({ controller }) => {
          await controller.addNewKeyring(KeyringTypes.hd);
          expect(controller.state.keyrings).toHaveLength(2);
          await controller.removeAccount(
            controller.state.keyrings[1].accounts[0],
          );
          expect(controller.state.keyrings).toHaveLength(1);
        });
      });

      it('should not remove other empty keyrings when removing an account', async () => {
        await withController(async ({ controller }) => {
          // Import an account, creating a Simple keyring with 1 account
          const importedAccount = await controller.importAccountWithStrategy(
            AccountImportStrategy.privateKey,
            [privateKey],
          );

          // Add an empty Simple keyring (no accounts)
          await controller.addNewKeyring(KeyringTypes.simple);

          // We now have: 1 HD keyring + 1 Simple keyring (with account) + 1 empty Simple keyring = 3 keyrings
          expect(controller.state.keyrings).toHaveLength(3);
          expect(controller.state.keyrings[1].accounts).toStrictEqual([
            importedAccount,
          ]);
          expect(controller.state.keyrings[2].accounts).toStrictEqual([]);

          // Remove the imported account (empties the first Simple keyring)
          await controller.removeAccount(importedAccount);

          // Only the targeted keyring should be removed, the other empty Simple keyring should remain
          expect(controller.state.keyrings).toHaveLength(2);
          expect(controller.state.keyrings[0].type).toBe(KeyringTypes.hd);
          expect(controller.state.keyrings[1].type).toBe(KeyringTypes.simple);
          expect(controller.state.keyrings[1].accounts).toStrictEqual([]);
        });
      });

      it('should await an async removeAccount method before removing the keyring', async () => {
        const address = '0x5AC6D462f054690a373FABF8CC28e161003aEB19';

        // Track async operation state
        let removeAccountCompleted = false;
        let keyringCountDuringRemove: number | undefined;

        // Create a mock keyring class with an async removeAccount
        class AsyncRemoveAccountKeyring extends MockKeyring {
          static override type = 'Async Remove Account Keyring';

          override type = 'Async Remove Account Keyring';

          removeAccount = vi.fn(async () => {
            // Simulate async operation with a delay
            await new Promise((resolve) => setTimeout(resolve, 10));
            removeAccountCompleted = true;
          });
        }

        stubKeyringClassWithAccount(AsyncRemoveAccountKeyring, address);

        await withController(
          {
            keyringBuilders: [keyringBuilderFactory(AsyncRemoveAccountKeyring)],
          },
          async ({ controller, messenger }) => {
            await controller.addNewKeyring(AsyncRemoveAccountKeyring.type);
            expect(controller.state.keyrings).toHaveLength(2);

            // Subscribe to state changes to capture timing
            messenger.subscribe('KeyringController:stateChange', () => {
              // Record keyring count when state changes and removeAccount hasn't completed yet
              if (
                !removeAccountCompleted &&
                keyringCountDuringRemove === undefined
              ) {
                keyringCountDuringRemove = controller.state.keyrings.length;
              }
            });

            await controller.removeAccount(address);

            // Verify removeAccount completed before the keyring was removed
            expect(removeAccountCompleted).toBe(true);
            // The keyring should only be removed after removeAccount completes,
            // so the first state change should still have 2 keyrings (or be undefined if no change occurred before completion)
            // After completion, keyring count should be 1
            expect(controller.state.keyrings).toHaveLength(1);
          },
        );
      });
    });

    describe('when the keyring for the given address does not support removeAccount', () => {
      it('should throw error', async () => {
        const address = '0x5AC6D462f054690a373FABF8CC28e161003aEB19';
        stubKeyringClassWithAccount(MockKeyring, address);
        await withController(
          { keyringBuilders: [keyringBuilderFactory(MockKeyring)] },
          async ({ controller }) => {
            await controller.addNewKeyring(MockKeyring.type);

            await expect(controller.removeAccount(address)).rejects.toThrow(
              KeyringControllerErrorMessage.UnsupportedRemoveAccount,
            );
          },
        );
      });
    });

    it('should throw error when the controller is locked', async () => {
      await withController(async ({ controller, initialState }) => {
        await controller.setLocked();

        await expect(
          controller.removeAccount(initialState.keyrings[0].accounts[0]),
        ).rejects.toThrow(KeyringControllerErrorMessage.ControllerLocked);
      });
    });
  });

  describe('signMessage', () => {
    describe('when the keyring for the given address supports signMessage', () => {
      it('should sign message', async () => {
        await withController(async ({ controller, initialState }) => {
          const data =
            '0x879a053d4800c6354e76c7985a865d2922c82fb5b3f4577b2fe08b998954f2e0';
          const account = initialState.keyrings[0].accounts[0];
          const signature = await controller.signMessage({
            data,
            from: account,
          });
          expect(signature).not.toBe('');
        });
      });

      it('should not sign message if empty data is passed', async () => {
        await withController(async ({ controller, initialState }) => {
          await expect(() =>
            controller.signMessage({
              data: '',
              from: initialState.keyrings[0].accounts[0],
            }),
          ).rejects.toThrow("Can't sign an empty message");
        });
      });

      it('should not sign message if from account is not passed', async () => {
        await withController(async ({ controller }) => {
          await expect(
            controller.signMessage({
              data: '0x879a053d4800c6354e76c7985a865d2922c82fb5b3f4577b2fe08b998954f2e0',
              from: '',
            }),
          ).rejects.toThrow(KeyringControllerErrorMessage.KeyringNotFound);
        });
      });
    });

    describe('when the keyring for the given address does not support signMessage', () => {
      it('should throw error', async () => {
        const address = '0x5AC6D462f054690a373FABF8CC28e161003aEB19';
        stubKeyringClassWithAccount(MockKeyring, address);
        await withController(
          { keyringBuilders: [keyringBuilderFactory(MockKeyring)] },
          async ({ controller }) => {
            await controller.addNewKeyring(MockKeyring.type);
            const inputParams = {
              from: address,
              data: '0x879a053d4800c6354e76c7985a865d2922c82fb5b3f4577b2fe08b998954f2e0',
              origin: 'https://metamask.github.io',
            };

            await expect(controller.signMessage(inputParams)).rejects.toThrow(
              KeyringControllerErrorMessage.UnsupportedSignMessage,
            );
          },
        );
      });
    });

    it('should throw error when the controller is locked', async () => {
      await withController(async ({ controller, initialState }) => {
        await controller.setLocked();

        await expect(
          controller.signMessage({
            from: initialState.keyrings[0].accounts[0],
            data: '0x879a053d4800c6354e76c7985a865d2922c82fb5b3f4577b2fe08b998954f2e0',
            origin: 'https://metamask.github.io',
          }),
        ).rejects.toThrow(KeyringControllerErrorMessage.ControllerLocked);
      });
    });
  });

  describe('signPersonalMessage', () => {
    describe('when the keyring for the given address supports signPersonalMessage', () => {
      it('should sign personal message', async () => {
        await withController(async ({ controller, initialState }) => {
          const data = bytesToHex(
            new Uint8Array(Buffer.from('Hello from test', 'utf8')),
          );
          const account = initialState.keyrings[0].accounts[0];
          const signature = await controller.signPersonalMessage({
            data,
            from: account,
          });
          const recovered = recoverPersonalSignature({ data, signature });
          expect(account).toBe(recovered);
        });
      });

      /**
       * signPersonalMessage does not fail for empty data value
       * https://github.com/MetaMask/core/issues/799
       */
      it('should sign personal message even if empty data is passed', async () => {
        await withController(async ({ controller, initialState }) => {
          const account = initialState.keyrings[0].accounts[0];
          const signature = await controller.signPersonalMessage({
            data: '',
            from: account,
          });
          const recovered = recoverPersonalSignature({ data: '', signature });
          expect(account).toBe(recovered);
        });
      });

      it('should not sign personal message if from account is not passed', async () => {
        await withController(async ({ controller }) => {
          await expect(
            controller.signPersonalMessage({
              data: '0x879a053d4800c6354e76c7985a865d2922c82fb5b3f4577b2fe08b998954f2e0',
              from: '',
            }),
          ).rejects.toThrow(KeyringControllerErrorMessage.KeyringNotFound);
        });
      });
    });

    describe('when the keyring for the given address does not support signPersonalMessage', () => {
      it('should throw error', async () => {
        const address = '0x5AC6D462f054690a373FABF8CC28e161003aEB19';
        stubKeyringClassWithAccount(MockKeyring, address);
        await withController(
          { keyringBuilders: [keyringBuilderFactory(MockKeyring)] },
          async ({ controller }) => {
            await controller.addNewKeyring(MockKeyring.type);
            const inputParams = {
              from: address,
              data: '0x879a053d4800c6354e76c7985a865d2922c82fb5b3f4577b2fe08b998954f2e0',
              origin: 'https://metamask.github.io',
            };

            await expect(
              controller.signPersonalMessage(inputParams),
            ).rejects.toThrow(
              KeyringControllerErrorMessage.UnsupportedSignPersonalMessage,
            );
          },
        );
      });
    });

    it('should throw error when the controller is locked', async () => {
      await withController(async ({ controller, initialState }) => {
        await controller.setLocked();

        await expect(
          controller.signPersonalMessage({
            from: initialState.keyrings[0].accounts[0],
            data: '0x879a053d4800c6354e76c7985a865d2922c82fb5b3f4577b2fe08b998954f2e0',
            origin: 'https://metamask.github.io',
          }),
        ).rejects.toThrow(KeyringControllerErrorMessage.ControllerLocked);
      });
    });
  });

  describe('signEip7702Authorization', () => {
    const from = '0x5AC6D462f054690a373FABF8CC28e161003aEB19';
    stubKeyringClassWithAccount(MockKeyring, from);
    const chainId = 1;
    const contractAddress = '0x6B175474E89094C44Da98b954EedeAC495271d0F';
    const nonce = 1;

    describe('when the keyring for the given address supports signEip7702Authorization', () => {
      it('should sign EIP-7702 authorization message', async () => {
        await withController(async ({ controller, initialState }) => {
          const account = initialState.keyrings[0].accounts[0];
          const signature = await controller.signEip7702Authorization({
            from: account,
            chainId,
            contractAddress,
            nonce,
          });

          const recovered = recoverEIP7702Authorization({
            authorization: [chainId, contractAddress, nonce],
            signature,
          });

          expect(recovered).toBe(account);
        });
      });

      it('should not sign EIP-7702 authorization message if from account is not passed', async () => {
        await withController(async ({ controller }) => {
          await expect(
            controller.signEip7702Authorization({
              chainId,
              contractAddress,
              nonce,
              from: '',
            }),
          ).rejects.toThrow(KeyringControllerErrorMessage.KeyringNotFound);
        });
      });

      it.each([undefined, null])(
        'should throw error if contract address is %s',
        async (invalidContractAddress) => {
          await withController(async ({ controller, initialState }) => {
            const account = initialState.keyrings[0].accounts[0];
            await expect(
              controller.signEip7702Authorization({
                from: account,
                chainId,
                contractAddress: invalidContractAddress as unknown as string,
                nonce,
              }),
            ).rejects.toThrow(
              KeyringControllerErrorMessage.MissingEip7702AuthorizationContractAddress,
            );
          });
        },
      );
    });

    describe('when the keyring for the given address does not support signEip7702Authorization', () => {
      it('should throw error', async () => {
        stubKeyringClassWithAccount(MockKeyring, from);

        await withController(
          { keyringBuilders: [keyringBuilderFactory(MockKeyring)] },
          async ({ controller }) => {
            await controller.addNewKeyring(MockKeyring.type);

            await expect(
              controller.signEip7702Authorization({
                from,
                chainId,
                contractAddress,
                nonce,
              }),
            ).rejects.toThrow(
              KeyringControllerErrorMessage.UnsupportedSignEip7702Authorization,
            );
          },
        );
      });
    });
  });

  describe('signTypedMessage', () => {
    describe('when the keyring for the given address supports signTypedMessage', () => {
      it('should throw when given invalid version', async () => {
        await withController(async ({ controller, initialState }) => {
          const typedMsgParams = [
            {
              name: 'Message',
              type: 'string',
              value: 'Hi, Alice!',
            },
            {
              name: 'A number',
              type: 'uint32',
              value: '1337',
            },
          ];
          const account = initialState.keyrings[0].accounts[0];
          await expect(
            controller.signTypedMessage(
              { data: typedMsgParams, from: account },
              'junk' as SignTypedDataVersion,
            ),
          ).rejects.toThrow(
            "Keyring Controller signTypedMessage: KeyringControllerError: Unexpected signTypedMessage version: 'junk'",
          );
        });
      });

      it('should sign typed message V1', async () => {
        await withController(async ({ controller, initialState }) => {
          const typedMsgParams = [
            {
              name: 'Message',
              type: 'string',
              value: 'Hi, Alice!',
            },
            {
              name: 'A number',
              type: 'uint32',
              value: '1337',
            },
          ];
          const account = initialState.keyrings[0].accounts[0];
          const signature = await controller.signTypedMessage(
            { data: typedMsgParams, from: account },
            SignTypedDataVersion.V1,
          );
          const recovered = recoverTypedSignature({
            data: typedMsgParams,
            signature,
            version: SignTypedDataVersion.V1,
          });
          expect(account).toBe(recovered);
        });
      });

      it('should sign typed message V3', async () => {
        await withController(async ({ controller, initialState }) => {
          const msgParams = {
            domain: {
              chainId: 1,
              name: 'Ether Mail',
              verifyingContract: '0xCcCCccccCCCCcCCCCCCcCcCccCcCCCcCcccccccC',
              version: '1',
            },
            message: {
              contents: 'Hello, Bob!',
              from: {
                name: 'Cow',
                wallet: '0xCD2a3d9F938E13CD947Ec05AbC7FE734Df8DD826',
              },
              to: {
                name: 'Bob',
                wallet: '0xbBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB',
              },
            },
            primaryType: 'Mail' as const,
            types: {
              EIP712Domain: [
                { name: 'name', type: 'string' },
                { name: 'version', type: 'string' },
                { name: 'chainId', type: 'uint256' },
                { name: 'verifyingContract', type: 'address' },
              ],
              Mail: [
                { name: 'from', type: 'Person' },
                { name: 'to', type: 'Person' },
                { name: 'contents', type: 'string' },
              ],
              Person: [
                { name: 'name', type: 'string' },
                { name: 'wallet', type: 'address' },
              ],
            },
          };
          const account = initialState.keyrings[0].accounts[0];
          const signature = await controller.signTypedMessage(
            { data: JSON.stringify(msgParams), from: account },
            SignTypedDataVersion.V3,
          );
          const recovered = recoverTypedSignature({
            data: msgParams,
            signature,
            version: SignTypedDataVersion.V3,
          });
          expect(account).toBe(recovered);
        });
      });

      it('should sign typed message V4', async () => {
        await withController(async ({ controller, initialState }) => {
          const msgParams = {
            domain: {
              chainId: 1,
              name: 'Ether Mail',
              verifyingContract: '0xCcCCccccCCCCcCCCCCCcCcCccCcCCCcCcccccccC',
              version: '1',
            },
            message: {
              contents: 'Hello, Bob!',
              from: {
                name: 'Cow',
                wallets: [
                  '0xCD2a3d9F938E13CD947Ec05AbC7FE734Df8DD826',
                  '0xDeaDbeefdEAdbeefdEadbEEFdeadbeEFdEaDbeeF',
                ],
              },
              to: [
                {
                  name: 'Bob',
                  wallets: [
                    '0xbBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB',
                    '0xB0BdaBea57B0BDABeA57b0bdABEA57b0BDabEa57',
                    '0xB0B0b0b0b0b0B000000000000000000000000000',
                  ],
                },
              ],
            },
            primaryType: 'Mail' as const,
            types: {
              EIP712Domain: [
                { name: 'name', type: 'string' },
                { name: 'version', type: 'string' },
                { name: 'chainId', type: 'uint256' },
                { name: 'verifyingContract', type: 'address' },
              ],
              Group: [
                { name: 'name', type: 'string' },
                { name: 'members', type: 'Person[]' },
              ],
              Mail: [
                { name: 'from', type: 'Person' },
                { name: 'to', type: 'Person[]' },
                { name: 'contents', type: 'string' },
              ],
              Person: [
                { name: 'name', type: 'string' },
                { name: 'wallets', type: 'address[]' },
              ],
            },
          };

          const account = initialState.keyrings[0].accounts[0];
          const signature = await controller.signTypedMessage(
            { data: JSON.stringify(msgParams), from: account },
            SignTypedDataVersion.V4,
          );
          const recovered = recoverTypedSignature({
            data: msgParams,
            signature,
            version: SignTypedDataVersion.V4,
          });
          expect(account).toBe(recovered);
        });
      });

      it('should fail when sign typed message format is wrong', async () => {
        await withController(async ({ controller, initialState }) => {
          const msgParams = [{}];
          const account = initialState.keyrings[0].accounts[0];

          await expect(
            controller.signTypedMessage(
              { data: msgParams, from: account },
              SignTypedDataVersion.V1,
            ),
          ).rejects.toThrow('Keyring Controller signTypedMessage:');

          await expect(
            controller.signTypedMessage(
              { data: msgParams, from: account },
              SignTypedDataVersion.V3,
            ),
          ).rejects.toThrow('Keyring Controller signTypedMessage:');
        });
      });

      it('should fail in signing message when from address is not provided', async () => {
        await withController(async ({ controller }) => {
          const typedMsgParams = [
            {
              name: 'Message',
              type: 'string',
              value: 'Hi, Alice!',
            },
            {
              name: 'A number',
              type: 'uint32',
              value: '1337',
            },
          ];
          await expect(
            controller.signTypedMessage(
              { data: typedMsgParams, from: '' },
              SignTypedDataVersion.V1,
            ),
          ).rejects.toThrow(/^Keyring Controller signTypedMessage:/u);
        });
      });
    });

    describe('when the keyring for the given address does not support signTypedMessage', () => {
      it('should throw error', async () => {
        const address = '0x5AC6D462f054690a373FABF8CC28e161003aEB19';
        stubKeyringClassWithAccount(MockKeyring, address);
        await withController(
          { keyringBuilders: [keyringBuilderFactory(MockKeyring)] },
          async ({ controller }) => {
            await controller.addNewKeyring(MockKeyring.type);
            const inputParams = {
              from: address,
              data: [
                {
                  type: 'string',
                  name: 'Message',
                  value: 'Hi, Alice!',
                },
                {
                  type: 'uint32',
                  name: 'A number',
                  value: '1337',
                },
              ],
              origin: 'https://metamask.github.io',
            };

            await expect(
              controller.signTypedMessage(inputParams, SignTypedDataVersion.V1),
            ).rejects.toThrow(
              KeyringControllerErrorMessage.UnsupportedSignTypedMessage,
            );
          },
        );
      });
    });

    it('should throw error when the controller is locked', async () => {
      await withController(async ({ controller, initialState }) => {
        await controller.setLocked();

        await expect(
          controller.signTypedMessage(
            {
              from: initialState.keyrings[0].accounts[0],
              data: [
                {
                  type: 'string',
                  name: 'Message',
                  value: 'Hi, Alice!',
                },
                {
                  type: 'uint32',
                  name: 'A number',
                  value: '1337',
                },
              ],
              origin: 'https://metamask.github.io',
            },
            SignTypedDataVersion.V1,
          ),
        ).rejects.toThrow(KeyringControllerErrorMessage.ControllerLocked);
      });
    });
  });

  describe('signTransaction', () => {
    describe('when the keyring for the given address supports signTransaction', () => {
      it('should sign transaction', async () => {
        await withController(async ({ controller, initialState }) => {
          const account = initialState.keyrings[0].accounts[0];
          const txParams: TypedTxData = {
            chainId: 5,
            data: '0x1',
            gasLimit: '0x5108',
            gasPrice: '0x5108',
            to: '0x51253087e6f8358b5f10c0a94315d69db3357859',
            value: '0x5208',
          };
          const unsignedEthTx = createTx(txParams, {
            common: createCustomCommon(commonConfig, Mainnet, {
              hardfork: Hardfork.Berlin,
            }),
            freeze: false,
          });
          expect(unsignedEthTx.v).toBeUndefined();
          const signedTx = await controller.signTransaction(
            unsignedEthTx,
            account,
          );
          expect(signedTx.v).toBeDefined();
          expect(signedTx).not.toBe('');
        });
      });

      it('should not sign transaction if from account is not provided', async () => {
        await withController(async ({ controller }) => {
          await expect(async () => {
            const txParams: TypedTxData = {
              chainId: 5,
              data: '0x1',
              gasLimit: '0x5108',
              gasPrice: '0x5108',
              to: '0x51253087e6f8358b5f10c0a94315d69db3357859',
              value: '0x5208',
            };
            const unsignedEthTx = createTx(txParams, {
              common: createCustomCommon(commonConfig, Mainnet, {
                hardfork: Hardfork.Berlin,
              }),
              freeze: false,
            });
            expect(unsignedEthTx.v).toBeUndefined();
            await controller.signTransaction(unsignedEthTx, '');
          }).rejects.toThrow(KeyringControllerErrorMessage.KeyringNotFound);
        });
      });

      /**
       * Task added to improve check for valid transaction in signTransaction method
       * https://github.com/MetaMask/core/issues/800
       */
      it('should not sign transaction if transaction is not valid', async () => {
        await withController(async ({ controller, initialState }) => {
          await expect(async () => {
            const account = initialState.keyrings[0].accounts[0];
            // @ts-expect-error invalid transaction
            await controller.signTransaction({}, account);
          }).rejects.toThrow('tx.sign is not a function');
        });
      });
    });

    describe('when the keyring for the given address does not support signTransaction', () => {
      it('should throw if the keyring for the given address does not support signTransaction', async () => {
        const address = '0x5AC6D462f054690a373FABF8CC28e161003aEB19';
        stubKeyringClassWithAccount(MockKeyring, address);
        await withController(
          { keyringBuilders: [keyringBuilderFactory(MockKeyring)] },
          async ({ controller }) => {
            await controller.addNewKeyring(MockKeyring.type);

            await expect(
              controller.signTransaction(buildMockTransaction(), address),
            ).rejects.toThrow(
              KeyringControllerErrorMessage.UnsupportedSignTransaction,
            );
          },
        );
      });
    });

    it('should throw error when the controller is locked', async () => {
      await withController(async ({ controller, initialState }) => {
        await controller.setLocked();

        await expect(
          controller.signTransaction(
            buildMockTransaction(),
            initialState.keyrings[0].accounts[0],
          ),
        ).rejects.toThrow(KeyringControllerErrorMessage.ControllerLocked);
      });
    });
  });

  describe('prepareUserOperation', () => {
    const chainId = '0x1';
    const executionContext = {
      chainId,
    };
    describe('when the keyring for the given address supports prepareUserOperation', () => {
      it('should prepare base user operation', async () => {
        const address = '0x660265edc169bab511a40c0e049cc1e33774443d';
        stubKeyringClassWithAccount(MockErc4337Keyring, address);
        await withController(
          { keyringBuilders: [keyringBuilderFactory(MockErc4337Keyring)] },
          async ({ controller }) => {
            const { id } = await controller.addNewKeyring(
              MockErc4337Keyring.type,
            );
            const baseUserOp = {
              callData: '0x7064',
              initCode: '0x22ff',
              nonce: '0x1',
              gasLimits: {
                callGasLimit: '0x58a83',
                verificationGasLimit: '0xe8c4',
                preVerificationGas: '0xc57c',
              },
              dummySignature: '0x',
              dummyPaymasterAndData: '0x',
              bundlerUrl: 'https://bundler.example.com/rpc',
            };
            const baseTxs = [
              {
                to: '',
                value: '0x0',
                data: '0x7064',
              },
            ];
            await controller.withKeyring({ id }, async ({ keyring }) => {
              vi.spyOn(keyring, 'prepareUserOperation').mockResolvedValueOnce(
                baseUserOp,
              );

              const result = await controller.prepareUserOperation(
                address,
                baseTxs,
                executionContext,
              );

              expect(result).toStrictEqual(baseUserOp);
              expect(keyring.prepareUserOperation).toHaveBeenCalledTimes(1);
              expect(keyring.prepareUserOperation).toHaveBeenCalledWith(
                address,
                baseTxs,
                executionContext,
              );
            });
          },
        );
      });
    });

    describe('when the keyring for the given address does not support prepareUserOperation', () => {
      it('should throw error', async () => {
        const address = '0x660265edc169bab511a40c0e049cc1e33774443d';
        stubKeyringClassWithAccount(MockKeyring, address);
        await withController(
          { keyringBuilders: [keyringBuilderFactory(MockKeyring)] },
          async ({ controller }) => {
            await controller.addNewKeyring(MockKeyring.type);

            await expect(
              controller.prepareUserOperation(address, [], executionContext),
            ).rejects.toThrow(
              KeyringControllerErrorMessage.UnsupportedPrepareUserOperation,
            );
          },
        );
      });
    });

    it('should throw error when the controller is locked', async () => {
      await withController(async ({ controller, initialState }) => {
        await controller.setLocked();

        await expect(
          controller.prepareUserOperation(
            initialState.keyrings[0].accounts[0],
            [],
            executionContext,
          ),
        ).rejects.toThrow(KeyringControllerErrorMessage.ControllerLocked);
      });
    });
  });

  describe('patchUserOperation', () => {
    const chainId = '0x1';
    const executionContext = {
      chainId,
    };

    describe('when the keyring for the given address supports patchUserOperation', () => {
      it('should patch an user operation', async () => {
        const address = '0x660265edc169bab511a40c0e049cc1e33774443d';
        stubKeyringClassWithAccount(MockErc4337Keyring, address);
        await withController(
          { keyringBuilders: [keyringBuilderFactory(MockErc4337Keyring)] },
          async ({ controller }) => {
            const { id } = await controller.addNewKeyring(
              MockErc4337Keyring.type,
            );
            const userOp = {
              sender: '0x4584d2B4905087A100420AFfCe1b2d73fC69B8E4',
              nonce: '0x1',
              initCode: '0x',
              callData: '0x7064',
              callGasLimit: '0x58a83',
              verificationGasLimit: '0xe8c4',
              preVerificationGas: '0xc57c',
              maxFeePerGas: '0x87f0878c0',
              maxPriorityFeePerGas: '0x1dcd6500',
              paymasterAndData: '0x',
              signature: '0x',
            };
            const patch = {
              paymasterAndData: '0x1234',
            };
            await controller.withKeyring({ id }, async ({ keyring }) => {
              vi.spyOn(keyring, 'patchUserOperation').mockResolvedValueOnce(
                patch,
              );

              const result = await controller.patchUserOperation(
                address,
                userOp,
                executionContext,
              );

              expect(result).toStrictEqual(patch);
              expect(keyring.patchUserOperation).toHaveBeenCalledTimes(1);
              expect(keyring.patchUserOperation).toHaveBeenCalledWith(
                address,
                userOp,
                executionContext,
              );
            });
          },
        );
      });
    });

    describe('when the keyring for the given address does not support patchUserOperation', () => {
      it('should throw error', async () => {
        const address = '0x660265edc169bab511a40c0e049cc1e33774443d';
        stubKeyringClassWithAccount(MockKeyring, address);
        await withController(
          { keyringBuilders: [keyringBuilderFactory(MockKeyring)] },
          async ({ controller }) => {
            await controller.addNewKeyring(MockKeyring.type);
            const userOp = {
              sender: '0x4584d2B4905087A100420AFfCe1b2d73fC69B8E4',
              nonce: '0x1',
              initCode: '0x',
              callData: '0x7064',
              callGasLimit: '0x58a83',
              verificationGasLimit: '0xe8c4',
              preVerificationGas: '0xc57c',
              maxFeePerGas: '0x87f0878c0',
              maxPriorityFeePerGas: '0x1dcd6500',
              paymasterAndData: '0x',
              signature: '0x',
            };

            await expect(
              controller.patchUserOperation(address, userOp, executionContext),
            ).rejects.toThrow(
              KeyringControllerErrorMessage.UnsupportedPatchUserOperation,
            );
          },
        );
      });
    });

    it('should throw error when the controller is locked', async () => {
      await withController(async ({ controller, initialState }) => {
        await controller.setLocked();

        await expect(
          controller.patchUserOperation(
            initialState.keyrings[0].accounts[0],
            {
              sender: '0x4584d2B4905087A100420AFfCe1b2d73fC69B8E4',
              nonce: '0x1',
              initCode: '0x',
              callData: '0x7064',
              callGasLimit: '0x58a83',
              verificationGasLimit: '0xe8c4',
              preVerificationGas: '0xc57c',
              maxFeePerGas: '0x87f0878c0',
              maxPriorityFeePerGas: '0x1dcd6500',
              paymasterAndData: '0x',
              signature: '0x',
            },
            executionContext,
          ),
        ).rejects.toThrow(KeyringControllerErrorMessage.ControllerLocked);
      });
    });
  });

  describe('signUserOperation', () => {
    const chainId = '0x1';
    const executionContext = {
      chainId,
    };
    describe('when the keyring for the given address supports signUserOperation', () => {
      it('should sign an user operation', async () => {
        const address = '0x660265edc169bab511a40c0e049cc1e33774443d';
        stubKeyringClassWithAccount(MockErc4337Keyring, address);
        await withController(
          { keyringBuilders: [keyringBuilderFactory(MockErc4337Keyring)] },
          async ({ controller }) => {
            const { id } = await controller.addNewKeyring(
              MockErc4337Keyring.type,
            );
            const userOp = {
              sender: '0x4584d2B4905087A100420AFfCe1b2d73fC69B8E4',
              nonce: '0x1',
              initCode: '0x',
              callData: '0x7064',
              callGasLimit: '0x58a83',
              verificationGasLimit: '0xe8c4',
              preVerificationGas: '0xc57c',
              maxFeePerGas: '0x87f0878c0',
              maxPriorityFeePerGas: '0x1dcd6500',
              paymasterAndData: '0x',
              signature: '0x',
            };
            const signature = '0x1234';
            await controller.withKeyring({ id }, async ({ keyring }) => {
              vi.spyOn(keyring, 'signUserOperation').mockResolvedValueOnce(
                signature,
              );

              const result = await controller.signUserOperation(
                address,
                userOp,
                executionContext,
              );

              expect(result).toStrictEqual(signature);
              expect(keyring.signUserOperation).toHaveBeenCalledTimes(1);
              expect(keyring.signUserOperation).toHaveBeenCalledWith(
                address,
                userOp,
                executionContext,
              );
            });
          },
        );
      });
    });

    describe('when the keyring for the given address does not support signUserOperation', () => {
      it('should throw error', async () => {
        const address = '0x660265edc169bab511a40c0e049cc1e33774443d';
        stubKeyringClassWithAccount(MockKeyring, address);
        await withController(
          { keyringBuilders: [keyringBuilderFactory(MockKeyring)] },
          async ({ controller }) => {
            await controller.addNewKeyring(MockKeyring.type);
            const userOp = {
              sender: '0x4584d2B4905087A100420AFfCe1b2d73fC69B8E4',
              nonce: '0x1',
              initCode: '0x',
              callData: '0x7064',
              callGasLimit: '0x58a83',
              verificationGasLimit: '0xe8c4',
              preVerificationGas: '0xc57c',
              maxFeePerGas: '0x87f0878c0',
              maxPriorityFeePerGas: '0x1dcd6500',
              paymasterAndData: '0x',
              signature: '0x',
            };

            await expect(
              controller.signUserOperation(address, userOp, executionContext),
            ).rejects.toThrow(
              KeyringControllerErrorMessage.UnsupportedSignUserOperation,
            );
          },
        );
      });
    });

    it('should throw error when the controller is locked', async () => {
      await withController(async ({ controller, initialState }) => {
        await controller.setLocked();

        await expect(
          controller.signUserOperation(
            initialState.keyrings[0].accounts[0],
            {
              sender: '0x4584d2B4905087A100420AFfCe1b2d73fC69B8E4',
              nonce: '0x1',
              initCode: '0x',
              callData: '0x7064',
              callGasLimit: '0x58a83',
              verificationGasLimit: '0xe8c4',
              preVerificationGas: '0xc57c',
              maxFeePerGas: '0x87f0878c0',
              maxPriorityFeePerGas: '0x1dcd6500',
              paymasterAndData: '0x',
              signature: '0x',
            },
            executionContext,
          ),
        ).rejects.toThrow(KeyringControllerErrorMessage.ControllerLocked);
      });
    });
  });

  describe('changePassword', () => {
    it('should encrypt the vault with the new password', async () => {
      await withController(async ({ controller, encryptor }) => {
        const newPassword = 'new-password';
        const keyFromPasswordSpy = vi.spyOn(encryptor, 'keyFromPassword');

        await controller.changePassword(newPassword);

        expect(keyFromPasswordSpy).toHaveBeenCalledWith(
          newPassword,
          controller.state.encryptionSalt,
          true,
        );
      });
    });

    it('should throw error if `isUnlocked` is false', async () => {
      await withController(async ({ controller }) => {
        await controller.setLocked();

        await expect(async () => controller.changePassword('')).rejects.toThrow(
          KeyringControllerErrorMessage.ControllerLocked,
        );
      });
    });

    it('should throw error if the new password is an empty string', async () => {
      await withController(async ({ controller }) => {
        await expect(controller.changePassword('')).rejects.toThrow(
          KeyringControllerErrorMessage.InvalidEmptyPassword,
        );
      });
    });

    it('should throw error if the new password is undefined', async () => {
      await withController(async ({ controller }) => {
        await expect(
          // @ts-expect-error we are testing wrong input
          controller.changePassword(undefined),
        ).rejects.toThrow(KeyringControllerErrorMessage.WrongPasswordType);
      });
    });

    it('should throw error when the controller is locked', async () => {
      await withController(async ({ controller }) => {
        await controller.setLocked();

        await expect(async () =>
          controller.changePassword('whatever'),
        ).rejects.toThrow(KeyringControllerErrorMessage.ControllerLocked);
      });
    });
  });

  describe('submitPassword', () => {
    it('should submit password and decrypt', async () => {
      await withController(async ({ controller, initialState }) => {
        await controller.submitPassword(password);
        expect(controller.state).toStrictEqual(initialState);
      });
    });

    it('should emit KeyringController:unlock event', async () => {
      await withController(async ({ controller, messenger }) => {
        const listener = vi.fn();
        messenger.subscribe('KeyringController:unlock', listener);
        await controller.submitPassword(password);
        expect(listener).toHaveBeenCalled();
      });
    });

    it('should unlock also with unsupported keyrings', async () => {
      await withController(
        {
          skipVaultCreation: true,
          state: {
            vault: createVault([
              {
                type: 'UnsupportedKeyring',
                data: '0x1234',
              },
            ]),
          },
        },
        async ({ controller }) => {
          await controller.submitPassword(password);

          expect(controller.state.isUnlocked).toBe(true);
        },
      );
    });

    it('should throw error if vault unlocked has an unexpected shape', async () => {
      await withController(
        {
          skipVaultCreation: true,
          state: {
            vault: createVault([
              {
                // @ts-expect-error testing invalid vault shape
                foo: 'bar',
              },
            ]),
          },
        },
        async ({ controller }) => {
          await expect(controller.submitPassword(password)).rejects.toThrow(
            KeyringControllerErrorMessage.VaultDataError,
          );
        },
      );
    });

    it('should throw error if vault is missing', async () => {
      await withController(
        { skipVaultCreation: true },
        async ({ controller }) => {
          await expect(controller.submitPassword(password)).rejects.toThrow(
            KeyringControllerErrorMessage.VaultError,
          );
        },
      );
    });

    it('should throw an error if the encryptor returns an undefined encryption key', async () => {
      await withController(
        {
          skipVaultCreation: true,
          state: {
            vault: createVault(),
            encryptionKey: 'existing-key',
          } as KeyringControllerState,
        },
        async ({ controller, encryptor }) => {
          vi.spyOn(encryptor, 'decryptWithDetail').mockResolvedValueOnce({
            vault: defaultKeyrings,
            // @ts-expect-error we are testing a broken encryptor
            exportedKeyString: undefined,
            salt: '',
          });

          await expect(controller.submitPassword(password)).rejects.toThrow(
            KeyringControllerErrorMessage.MissingCredentials,
          );
        },
      );
    });

    it('should unlock succesfully when the controller is instantiated with an existing `keyringsMetadata`', async () => {
      stubKeyringClassWithAccount(HdKeyring, '0x123');
      await withController(
        {
          state: {
            vault: createVault([
              {
                type: KeyringTypes.hd,
                data: {
                  accounts: ['0x123'],
                },
                metadata: {
                  id: '123',
                  name: '',
                },
              },
            ]),
          },
          skipVaultCreation: true,
        },
        async ({ controller }) => {
          await controller.submitPassword(password);

          expect(controller.state.keyrings).toStrictEqual([
            {
              type: KeyringTypes.hd,
              accounts: ['0x123'],
              metadata: {
                id: '123',
                name: '',
              },
            },
          ]);
        },
      );
    });

    it('should generate new metadata when there is no metadata in the vault', async () => {
      const vault = createVault([
        {
          type: KeyringTypes.hd,
          data: {
            accounts: ['0x123'],
          },
        },
      ]);
      const hdKeyringSerializeSpy = vi.spyOn(HdKeyring.prototype, 'serialize');
      await withController(
        {
          state: {
            vault,
          },
          skipVaultCreation: true,
        },
        async ({ controller, encryptor }) => {
          const encryptWithKeySpy = vi.spyOn(encryptor, 'encryptWithKey');
          hdKeyringSerializeSpy.mockResolvedValue({
            // @ts-expect-error we are assigning a mock value
            accounts: ['0x123'],
          });

          await controller.submitPassword(password);

          expect(controller.state.keyrings).toStrictEqual([
            {
              type: KeyringTypes.hd,
              accounts: expect.any(Array),
              metadata: {
                id: expect.any(String),
                name: '',
              },
            },
          ]);
          expect(encryptWithKeySpy).toHaveBeenCalledWith(defaultCredentials, [
            {
              type: KeyringTypes.hd,
              data: {
                accounts: ['0x123'],
              },
              metadata: {
                id: expect.any(String),
                name: '',
              },
            },
          ]);
        },
      );
    });

    it('should update the vault if the keyring state changes during deserialization', async () => {
      const oldState = { version: 1, foo: 'bar' };
      const newState = { version: 2, foo: 'bar' };

      // A keyring that migrates its own state in-place during deserialization: after
      // deserialize(oldState), the original `data` object is mutated and serialize()
      // returns the updated state.
      class MigratingKeyring {
        static type = 'Migrating Keyring';

        type = 'Migrating Keyring';

        #state: Record<string, unknown> = {};

        async serialize(): Promise<Record<string, unknown>> {
          return this.#state;
        }

        async deserialize(data: Record<string, unknown>): Promise<void> {
          // Mutate in-place to simulate a keyring that upgrades its own format.
          data.version = 2;
          this.#state = data;
        }

        async getAccounts(): Promise<string[]> {
          return [];
        }

        async addAccounts(): Promise<string[]> {
          return [];
        }
      }

      await withController(
        {
          skipVaultCreation: true,
          state: {
            vault: createVault([
              // #updateVault requires at least one HD keyring to be present.
              {
                type: KeyringTypes.hd,
                data: {},
                metadata: { id: '0', name: '' },
              },
              {
                type: MigratingKeyring.type,
                data: oldState,
                metadata: { id: '1', name: '' },
              },
            ]),
          },
          keyringBuilders: [
            keyringBuilderFactory(MigratingKeyring as unknown as KeyringClass),
          ],
        },
        async ({ controller, encryptor }) => {
          const encryptWithKeySpy = vi.spyOn(encryptor, 'encryptWithKey');

          await controller.submitPassword(password);

          // Migration should have triggered a new vault update that we need to
          // re-encrypt:
          expect(encryptWithKeySpy).toHaveBeenCalledWith(
            defaultCredentials,
            expect.arrayContaining([
              expect.objectContaining({
                type: MigratingKeyring.type,
                data: newState,
              }),
            ]),
          );
        },
      );
    });

    it('should unlock the wallet if the state has a duplicate account and the encryption parameters are outdated', async () => {
      stubKeyringClassWithAccount(MockKeyring, '0x123');
      stubKeyringClassWithAccount(HdKeyring, '0x123');
      await withController(
        {
          skipVaultCreation: true,
          state: {
            vault: createVault([
              {
                type: KeyringTypes.hd,
                data: {},
              },
              {
                type: MockKeyring.type,
                data: {},
              },
            ]),
          },
          keyringBuilders: [keyringBuilderFactory(MockKeyring)],
        },
        async ({ controller, encryptor, messenger }) => {
          const unlockListener = vi.fn();
          messenger.subscribe('KeyringController:unlock', unlockListener);
          vi.spyOn(encryptor, 'isVaultUpdated').mockReturnValue(false);

          await controller.submitPassword(password);

          expect(controller.state.isUnlocked).toBe(true);
          expect(unlockListener).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('should unlock the wallet also if encryption parameters are outdated and the vault upgrade fails', async () => {
      await withController(
        {
          skipVaultCreation: true,
          state: {
            vault: createVault([
              {
                type: KeyringTypes.hd,
                data: {
                  accounts: ['0x123'],
                },
              },
            ]),
          },
        },
        async ({ controller, encryptor }) => {
          vi.spyOn(encryptor, 'isVaultUpdated').mockReturnValue(false);
          vi.spyOn(encryptor, 'encrypt').mockRejectedValue(new Error());

          await controller.submitPassword(password);

          expect(controller.state.isUnlocked).toBe(true);
        },
      );
    });

    it('should unlock the wallet discarding existing duplicate accounts', async () => {
      stubKeyringClassWithAccount(MockKeyring, '0x123');
      stubKeyringClassWithAccount(HdKeyring, '0x123');
      await withController(
        {
          skipVaultCreation: true,
          state: {
            vault: createVault([
              {
                type: KeyringTypes.hd,
                data: {},
              },
              {
                type: MockKeyring.type,
                data: {},
              },
            ]),
          },
          keyringBuilders: [keyringBuilderFactory(MockKeyring)],
        },
        async ({ controller, messenger }) => {
          const unlockListener = vi.fn();
          messenger.subscribe('KeyringController:unlock', unlockListener);

          await controller.submitPassword(password);

          expect(controller.state.keyrings).toHaveLength(1); // Second keyring will be skipped as "unsupported".
          expect(unlockListener).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('should upgrade the vault encryption if the key encryptor has different parameters', async () => {
      await withController(
        {
          skipVaultCreation: true,
          state: {
            vault: createVault([
              {
                type: KeyringTypes.hd,
                data: {
                  accounts: ['0x123'],
                },
              },
            ]),
          },
        },
        async ({ controller, encryptor }) => {
          vi.spyOn(encryptor, 'isVaultUpdated').mockReturnValue(false);
          const encryptSpy = vi.spyOn(encryptor, 'encryptWithKey');

          await controller.submitPassword(password);

          expect(encryptSpy).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('should not upgrade the vault encryption if the key encryptor has the same parameters', async () => {
      await withController(
        {
          skipVaultCreation: true,
          state: {
            vault: createVault([
              {
                type: KeyringTypes.hd,
                data: {
                  accounts: ['0x123'],
                },
              },
            ]),
          },
        },
        async ({ controller, encryptor }) => {
          vi.spyOn(encryptor, 'isVaultUpdated').mockReturnValue(true);
          const encryptSpy = vi.spyOn(encryptor, 'encrypt');

          // TODO actually this does trigger re-encryption. The catch is
          // that this test is run with cacheEncryptionKey enabled, so
          // `encryptWithKey` is being used instead of `encrypt`. Hence,
          // the spy on `encrypt` doesn't trigger.
          await controller.submitPassword(password);

          expect(encryptSpy).not.toHaveBeenCalled();
        },
      );
    });

    it('should not upgrade the vault encryption if the encryptor has the same parameters and the keyring has metadata', async () => {
      await withController(
        {
          skipVaultCreation: true,
          state: {
            vault: createVault([
              {
                type: KeyringTypes.hd,
                data: {
                  accounts: ['0x123'],
                },
                metadata: {
                  id: '123',
                  name: '',
                },
              },
            ]),
          },
        },
        async ({ controller, encryptor }) => {
          vi.spyOn(encryptor, 'isVaultUpdated').mockReturnValue(true);
          const encryptSpy = vi.spyOn(encryptor, 'encrypt');

          await controller.submitPassword(password);

          expect(encryptSpy).not.toHaveBeenCalled();
        },
      );
    });

    it('should set encryptionKey and encryptionSalt in state', async () => {
      // TODO: Either fix this lint violation or explain why it's necessary to ignore.
      // eslint-disable-next-line @typescript-eslint/no-floating-promises
      withController(async ({ controller }) => {
        await controller.submitPassword(password);
        expect(controller.state.encryptionKey).toBeDefined();
        expect(controller.state.encryptionSalt).toBeDefined();
      });
    });

    it('should throw error when using the wrong password', async () => {
      await withController(
        {
          skipVaultCreation: true,
          state: {
            vault: createVault(),
            // @ts-expect-error we want to force the controller to have an
            // encryption salt equal to the one in the vault
            encryptionSalt: SALT,
          },
        },
        async ({ controller }) => {
          await expect(
            controller.submitPassword('wrong password'),
          ).rejects.toThrow(DECRYPTION_ERROR);
        },
      );
    });

    it('should throw an error if the password is not a string', async () => {
      await withController(async ({ controller }) => {
        await expect(
          // @ts-expect-error we are testing wrong input
          controller.submitPassword(123456),
        ).rejects.toThrow(KeyringControllerErrorMessage.WrongPasswordType);
      });
    });

    it('should siletly fail the key derivation params upgrade if it fails', async () => {
      await withController(
        {
          skipVaultCreation: true,
          state: {
            vault: createVault([
              {
                type: KeyringTypes.hd,
                data: {
                  accounts: ['0x123'],
                },
              },
            ]),
          },
        },
        async ({ controller, encryptor }) => {
          vi.spyOn(encryptor, 'isVaultUpdated').mockReturnValue(false);
          vi.spyOn(encryptor, 'exportKey').mockRejectedValue(
            new Error('Error'),
          );

          await controller.submitPassword(password);

          expect(controller.state.isUnlocked).toBe(true);
        },
      );
    });
  });

  describe('submitEncryptionKey', () => {
    it('skips the upgrade transaction when restoration leaves the keyring unchanged', async () => {
      await withController(async ({ controller, initialState, encryptor }) => {
        await controller.setLocked();
        const serializeSpy = vi.spyOn(HdKeyring.prototype, 'serialize');
        const encryptWithKeySpy = vi.spyOn(encryptor, 'encryptWithKey');

        await controller.submitEncryptionKey(
          MOCK_ENCRYPTION_KEY,
          initialState.encryptionSalt,
        );

        expect(controller.state).toStrictEqual(initialState);
        // Restoration serializes once; no upgrade snapshot is needed.
        expect(serializeSpy).toHaveBeenCalledTimes(1);
        expect(encryptWithKeySpy).not.toHaveBeenCalled();
      });
    });

    it('should submit encryption key and decrypt', async () => {
      await withController(async ({ controller, initialState }) => {
        await controller.submitEncryptionKey(
          MOCK_ENCRYPTION_KEY,
          initialState.encryptionSalt,
        );
        expect(controller.state).toStrictEqual(initialState);
      });
    });

    it('should unlock also with unsupported keyrings', async () => {
      await withController(
        {
          skipVaultCreation: true,
          state: {
            vault: createVault([
              {
                type: 'UnsupportedKeyring',
                data: '0x1234',
              },
            ]),
            // @ts-expect-error we want to force the controller to have an
            // encryption salt equal to the one in the vault
            encryptionSalt: SALT,
          },
        },
        async ({ controller, initialState }) => {
          await controller.submitEncryptionKey(
            MOCK_ENCRYPTION_KEY,
            initialState.encryptionSalt,
          );

          expect(controller.state.isUnlocked).toBe(true);
        },
      );
    });

    it('should update the vault if new metadata is created while unlocking', async () => {
      vi.spyOn(HdKeyring.prototype, 'serialize').mockResolvedValue({
        // @ts-expect-error we are assigning a mock value
        accounts: ['0x123'],
      });
      await withController(
        {
          skipVaultCreation: true,
          state: {
            vault: createVault([
              {
                type: KeyringTypes.hd,
                data: '0x123',
              },
            ]),
            // @ts-expect-error we want to force the controller to have an
            // encryption salt equal to the one in the vault
            encryptionSalt: SALT,
          },
        },
        async ({ controller, initialState, encryptor }) => {
          const encryptWithKeySpy = vi.spyOn(encryptor, 'encryptWithKey');

          await controller.submitEncryptionKey(
            MOCK_ENCRYPTION_KEY,
            initialState.encryptionSalt,
          );

          expect(controller.state.isUnlocked).toBe(true);
          expect(encryptWithKeySpy).toHaveBeenCalledWith(
            JSON.parse(MOCK_ENCRYPTION_KEY),
            [
              {
                type: KeyringTypes.hd,
                data: {
                  accounts: ['0x123'],
                },
                metadata: {
                  id: expect.any(String),
                  name: '',
                },
              },
            ],
          );
        },
      );
    });

    it('should suppress errors if new metadata is created while unlocking and the vault update fails', async () => {
      vi.spyOn(HdKeyring.prototype, 'serialize').mockResolvedValue({
        // @ts-expect-error we are assigning a mock value
        accounts: ['0x123'],
      });
      await withController(
        {
          skipVaultCreation: true,
          state: {
            vault: createVault([
              {
                type: KeyringTypes.hd,
                data: '0x123',
              },
            ]),
            // @ts-expect-error we want to force the controller to have an
            // encryption salt equal to the one in the vault
            encryptionSalt: SALT,
          },
        },
        async ({ controller, initialState, encryptor }) => {
          const encryptWithKeySpy = vi.spyOn(encryptor, 'encryptWithKey');
          vi.spyOn(encryptor, 'encryptWithKey').mockRejectedValueOnce(
            new Error('Error'),
          );

          await controller.submitEncryptionKey(
            MOCK_ENCRYPTION_KEY,
            initialState.encryptionSalt,
          );

          expect(controller.state.isUnlocked).toBe(true);
          expect(encryptWithKeySpy).toHaveBeenCalledWith(
            JSON.parse(MOCK_ENCRYPTION_KEY),
            [
              {
                type: KeyringTypes.hd,
                data: {
                  accounts: ['0x123'],
                },
                metadata: {
                  id: expect.any(String),
                  name: '',
                },
              },
            ],
          );
        },
      );
    });

    it('should throw error if vault unlocked has an unexpected shape', async () => {
      await withController(async ({ controller, initialState, encryptor }) => {
        vi.spyOn(encryptor, 'decryptWithKey').mockResolvedValueOnce([
          {
            foo: 'bar',
          },
        ]);

        await expect(
          controller.submitEncryptionKey(
            MOCK_ENCRYPTION_KEY,
            initialState.encryptionSalt as string,
          ),
        ).rejects.toThrow(KeyringControllerErrorMessage.VaultDataError);
      });
    });

    it('should throw error if encryptionSalt is different from the one in the vault', async () => {
      await withController(async ({ controller }) => {
        await expect(
          controller.submitEncryptionKey(MOCK_ENCRYPTION_KEY, '0x1234'),
        ).rejects.toThrow(KeyringControllerErrorMessage.ExpiredCredentials);
      });
    });

    it('should throw error if encryptionKey is of an unexpected type', async () => {
      await withController(async ({ controller }) => {
        await expect(
          controller.submitEncryptionKey(
            // @ts-expect-error we are testing the case of a user using
            // the wrong encryptionKey type
            12341234,
            SALT,
          ),
        ).rejects.toThrow(KeyringControllerErrorMessage.WrongEncryptionKeyType);
      });
    });
  });

  describe('exportEncryptionKey', () => {
    it('should export encryption key and unlock', async () => {
      await withController(async ({ controller }) => {
        const encryptionKey = await controller.exportEncryptionKey();
        expect(encryptionKey).toBeDefined();

        await controller.setLocked();

        await controller.submitEncryptionKey(encryptionKey);

        expect(controller.isUnlocked()).toBe(true);
      });
    });

    it('should throw error if controller is locked', async () => {
      await withController(async ({ controller }) => {
        await controller.setLocked();
        await expect(controller.exportEncryptionKey()).rejects.toThrow(
          KeyringControllerErrorMessage.ControllerLocked,
        );
      });
    });

    it('should export key after password change', async () => {
      await withController(async ({ controller }) => {
        await controller.changePassword('new password');
        const encryptionKey = await controller.exportEncryptionKey();
        expect(encryptionKey).toBeDefined();
      });
    });

    it('should export key after password change to the same password', async () => {
      await withController(async ({ controller }) => {
        await controller.changePassword(password);
        const encryptionKey = await controller.exportEncryptionKey();
        expect(encryptionKey).toBeDefined();
      });
    });
  });

  describe('verifySeedPhrase', () => {
    it('should return current seedphrase', async () => {
      await withController(async ({ controller }) => {
        const seedPhrase = await controller.verifySeedPhrase();
        expect(seedPhrase).toBeDefined();
      });
    });

    it('should return current seedphrase as Uint8Array', async () => {
      await withController(async ({ controller }) => {
        const seedPhrase = await controller.verifySeedPhrase();
        expect(seedPhrase).toBeInstanceOf(Uint8Array);
      });
    });

    it('should return seedphrase for a specific keyring', async () => {
      await withController(async ({ controller }) => {
        const seedPhrase = await controller.verifySeedPhrase(
          controller.state.keyrings[0].metadata.id,
        );
        expect(seedPhrase).toBeDefined();
      });
    });

    it('should throw if mnemonic is not defined', async () => {
      await withController(async ({ controller }) => {
        const primaryKeyring = controller.getKeyringsByType(
          KeyringTypes.hd,
        )[0] as EthKeyring & { mnemonic: string };

        primaryKeyring.mnemonic = '';

        await expect(controller.verifySeedPhrase()).rejects.toThrow(
          "Can't get mnemonic bytes from keyring",
        );
      });
    });

    it('should throw error if the controller is locked', async () => {
      await withController(
        { skipVaultCreation: true },
        async ({ controller }) => {
          await expect(controller.verifySeedPhrase()).rejects.toThrow(
            KeyringControllerErrorMessage.ControllerLocked,
          );
        },
      );
    });

    it('should throw unsupported seed phrase error when keyring is not HD', async () => {
      await withController(async ({ controller }) => {
        await controller.addNewKeyring(KeyringTypes.simple, [privateKey]);

        const keyringId = controller.state.keyrings[1].metadata.id;
        await expect(controller.verifySeedPhrase(keyringId)).rejects.toThrow(
          KeyringControllerErrorMessage.UnsupportedVerifySeedPhrase,
        );
      });
    });

    it('should throw an error if there is no primary keyring', async () => {
      await withController(
        {
          skipVaultCreation: true,
          state: { vault: createVault([{ type: 'Unsupported', data: '' }]) },
        },
        async ({ controller }) => {
          await controller.submitPassword(password);

          await expect(controller.verifySeedPhrase()).rejects.toThrow(
            KeyringControllerErrorMessage.KeyringNotFound,
          );
        },
      );
    });

    it('should throw error when the controller is locked', async () => {
      await withController(async ({ controller }) => {
        await controller.setLocked();

        await expect(controller.verifySeedPhrase()).rejects.toThrow(
          KeyringControllerErrorMessage.ControllerLocked,
        );
      });
    });
  });

  describe('verifyPassword', () => {
    describe('when correct password is provided', () => {
      it('should not throw any error', async () => {
        await withController(async ({ controller }) => {
          expect(async () => {
            await controller.verifyPassword(password);
          }).not.toThrow();
        });
      });

      it('should throw error if vault is missing', async () => {
        await withController(
          { skipVaultCreation: true },
          async ({ controller }) => {
            await expect(controller.verifyPassword(password)).rejects.toThrow(
              KeyringControllerErrorMessage.VaultError,
            );
          },
        );
      });
    });

    describe('when wrong password is provided', () => {
      it('should throw an error', async () => {
        await withController(async ({ controller, encryptor }) => {
          vi.spyOn(encryptor, 'decrypt').mockRejectedValue(
            new Error('Incorrect password'),
          );

          await expect(controller.verifyPassword('12341234')).rejects.toThrow(
            'Incorrect password',
          );
        });
      });

      it('should throw error if vault is missing', async () => {
        await withController(
          { skipVaultCreation: true },
          async ({ controller }) => {
            await expect(controller.verifyPassword('123')).rejects.toThrow(
              KeyringControllerErrorMessage.VaultError,
            );
          },
        );
      });
    });
  });

  describe('withKeyring', () => {
    it('should rollback if an error is thrown', async () => {
      await withController(async ({ controller, initialState }) => {
        const selector = { type: KeyringTypes.hd };
        const fn = async ({
          keyring,
        }: {
          keyring: EthKeyring;
        }): Promise<never> => {
          await keyring.addAccounts(1);
          throw new Error('Oops');
        };

        await expect(controller.withKeyring(selector, fn)).rejects.toThrow(
          'Oops',
        );

        expect(lockLogger).toHaveBeenLastCalledWith(
          'Locked operation finished',
          expect.objectContaining({
            operation: 'withKeyring',
            keyring: {
              type: KeyringTypes.hd,
              kind: 'v1',
              id: initialState.keyrings[0].metadata.id,
            },
            success: false,
          }),
        );

        expect(controller.state.keyrings[0].accounts).toHaveLength(1);
        expect(await controller.getAccounts()).toStrictEqual(
          initialState.keyrings[0].accounts,
        );
      });
    });

    describe('when the keyring is selected by type', () => {
      it('should call the given function with the selected keyring', async () => {
        await withController(async ({ controller }) => {
          const fn = vi.fn();
          const selector = { type: KeyringTypes.hd };
          const keyring = controller.getKeyringsByType(KeyringTypes.hd)[0];
          const { metadata } = controller.state.keyrings[0];

          await controller.withKeyring(selector, fn);

          expect(fn).toHaveBeenCalledWith({ keyring, metadata });
        });
      });

      it('should return the result of the function', async () => {
        await withController(async ({ controller }) => {
          const fn = async (): Promise<string> => Promise.resolve('hello');
          const selector = { type: KeyringTypes.hd };

          expect(await controller.withKeyring(selector, fn)).toBe('hello');
        });
      });

      it('should throw an error if the callback returns the selected keyring', async () => {
        await withController(async ({ controller }) => {
          await expect(
            controller.withKeyring(
              { type: KeyringTypes.hd },
              async ({ keyring }) => {
                return keyring;
              },
            ),
          ).rejects.toThrow(
            KeyringControllerErrorMessage.UnsafeDirectKeyringAccess,
          );
        });
      });

      describe('when the keyring is not found', () => {
        it('should throw an error if the keyring is not found and `createIfMissing` is false', async () => {
          await withController(async ({ controller }) => {
            const selector = { type: 'foo' };
            const fn = vi.fn();

            await expect(controller.withKeyring(selector, fn)).rejects.toThrow(
              KeyringControllerErrorMessage.KeyringNotFound,
            );
            expect(fn).not.toHaveBeenCalled();
          });
        });

        it('should add the keyring if `createIfMissing` is true', async () => {
          await withController(
            { keyringBuilders: [keyringBuilderFactory(MockKeyring)] },
            async ({ controller }) => {
              const selector = { type: MockKeyring.type };
              const fn = vi.fn();

              await controller.withKeyring(selector, fn, {
                createIfMissing: true,
              });

              expect(fn).toHaveBeenCalled();
              expect(controller.state.keyrings).toHaveLength(2);
            },
          );
        });

        it('should update the vault if the keyring is being updated', async () => {
          const mockAddress = '0x4584d2B4905087A100420AFfCe1b2d73fC69B8E4';
          stubKeyringClassWithAccount(MockKeyring, mockAddress);
          await withController(
            { keyringBuilders: [keyringBuilderFactory(MockKeyring)] },
            async ({ controller, messenger }) => {
              const selector = { type: MockKeyring.type };

              await controller.addNewKeyring(MockKeyring.type);
              const serializeSpy = vi.spyOn(MockKeyring.prototype, 'serialize');
              serializeSpy.mockResolvedValueOnce({
                foo: 'bar', // Initial keyring state.
              });

              const mockStateChange = vi.fn();
              messenger.subscribe(
                'KeyringController:stateChange',
                mockStateChange,
              );

              await controller.withKeyring(selector, async () => {
                serializeSpy.mockResolvedValueOnce({
                  foo: 'zzz', // Mock keyring state change.
                });
              });

              expect(mockStateChange).toHaveBeenCalled();
            },
          );
        });

        it('should update the vault if the keyring is being updated but `keyring.serialize()` includes a shallow copy', async () => {
          await withController(
            { keyringBuilders: [keyringBuilderFactory(MockShallowKeyring)] },
            async ({ controller, messenger }) => {
              await controller.addNewKeyring(MockShallowKeyring.type);
              const mockStateChange = vi.fn();
              messenger.subscribe(
                'KeyringController:stateChange',
                mockStateChange,
              );

              await controller.withKeyring(
                { type: MockShallowKeyring.type },
                async ({ keyring }) => keyring.addAccounts(1),
              );

              expect(mockStateChange).toHaveBeenCalled();
              expect(controller.state.keyrings[1].accounts).toHaveLength(1);
            },
          );
        });

        it('should not update the vault if the keyring has not been updated', async () => {
          const mockAddress = '0x4584d2B4905087A100420AFfCe1b2d73fC69B8E4';
          stubKeyringClassWithAccount(MockKeyring, mockAddress);
          await withController(
            {
              keyringBuilders: [keyringBuilderFactory(MockKeyring)],
            },
            async ({ controller, messenger }) => {
              const selector = { type: MockKeyring.type };

              await controller.addNewKeyring(MockKeyring.type);
              const serializeSpy = vi.spyOn(MockKeyring.prototype, 'serialize');
              serializeSpy.mockResolvedValue({
                foo: 'bar', // Initial keyring state.
              });

              const mockStateChange = vi.fn();
              messenger.subscribe(
                'KeyringController:stateChange',
                mockStateChange,
              );

              await controller.withKeyring(selector, async () => {
                // No-op, keyring state won't be updated.
              });

              expect(mockStateChange).not.toHaveBeenCalled();
            },
          );
        });
      });
    });

    describe('when the keyring is selected by address', () => {
      it('should call the given function with the selected keyring', async () => {
        await withController(async ({ controller, initialState }) => {
          const fn = vi.fn();
          const selector = {
            address: initialState.keyrings[0].accounts[0] as Hex,
          };
          const keyring = controller.getKeyringsByType(KeyringTypes.hd)[0];
          const { metadata } = controller.state.keyrings[0];

          await controller.withKeyring(selector, fn);

          expect(fn).toHaveBeenCalledWith({ keyring, metadata });
        });
      });

      it('should return the result of the function', async () => {
        await withController(async ({ controller, initialState }) => {
          const fn = async (): Promise<string> => Promise.resolve('hello');
          const selector = {
            address: initialState.keyrings[0].accounts[0] as Hex,
          };

          expect(await controller.withKeyring(selector, fn)).toBe('hello');
        });
      });

      describe('when the keyring is not found', () => {
        [true, false].forEach((value) =>
          it(`should throw an error if the createIfMissing is ${value}`, async () => {
            await withController(async ({ controller }) => {
              const selector = {
                address: '0x4584d2B4905087A100420AFfCe1b2d73fC69B8E4' as Hex,
              };
              const fn = vi.fn();

              await expect(
                controller.withKeyring(selector, fn),
              ).rejects.toThrow(KeyringControllerErrorMessage.KeyringNotFound);
              expect(fn).not.toHaveBeenCalled();
            });
          }),
        );
      });
    });

    describe('when the keyring is selected by id', () => {
      it('should call the given function with the selected keyring', async () => {
        await withController(async ({ controller }) => {
          const fn = vi.fn();
          const keyring = controller.getKeyringsByType(KeyringTypes.hd)[0];
          const { metadata } = controller.state.keyrings[0];
          const selector = { id: metadata.id };

          await controller.withKeyring(selector, fn);

          expect(fn).toHaveBeenCalledWith({ keyring, metadata });
        });
      });

      it('should return the result of the function', async () => {
        await withController(async ({ controller, initialState }) => {
          const fn = async (): Promise<string> => Promise.resolve('hello');
          const selector = { id: initialState.keyrings[0].metadata.id };

          expect(await controller.withKeyring(selector, fn)).toBe('hello');
        });
      });

      it('should throw an error if the callback returns the selected keyring', async () => {
        await withController(async ({ controller, initialState }) => {
          const selector = { id: initialState.keyrings[0].metadata.id };

          await expect(
            controller.withKeyring(selector, async ({ keyring }) => {
              return keyring;
            }),
          ).rejects.toThrow(
            KeyringControllerErrorMessage.UnsafeDirectKeyringAccess,
          );
        });
      });

      describe('when the keyring is not found', () => {
        it('should throw an error if the keyring is not found and `createIfMissing` is false', async () => {
          await withController(
            async ({ controller, initialState: _initialState }) => {
              const selector = { id: 'non-existent-id' };
              const fn = vi.fn();

              await expect(
                controller.withKeyring(selector, fn),
              ).rejects.toThrow(KeyringControllerErrorMessage.KeyringNotFound);
              expect(fn).not.toHaveBeenCalled();
            },
          );
        });

        it('should throw an error even if `createIfMissing` is true', async () => {
          await withController(
            async ({ controller, initialState: _initialState }) => {
              const selector = { id: 'non-existent-id' };
              const fn = vi.fn();

              await expect(
                controller.withKeyring(selector, fn, { createIfMissing: true }),
              ).rejects.toThrow(KeyringControllerErrorMessage.KeyringNotFound);
              expect(fn).not.toHaveBeenCalled();
            },
          );
        });
      });
    });

    describe('when the keyring is selected by filter', () => {
      it('calls the given function with the matching keyring', async () => {
        await withController(async ({ controller }) => {
          const fn = vi.fn();
          const keyring = controller.getKeyringsByType(KeyringTypes.hd)[0];
          const { metadata } = controller.state.keyrings[0];
          const selector: KeyringSelector = {
            filter: (k): boolean => k.type === KeyringTypes.hd,
          };

          await controller.withKeyring(selector, fn);

          expect(fn).toHaveBeenCalledWith({ keyring, metadata });
        });
      });

      it('returns the result of the function', async () => {
        await withController(async ({ controller }) => {
          const fn = async (): Promise<string> => Promise.resolve('hello');
          const selector: KeyringSelector = {
            filter: (): boolean => true,
          };

          expect(await controller.withKeyring(selector, fn)).toBe('hello');
        });
      });

      it('passes both keyring and metadata to the filter', async () => {
        await withController(async ({ controller }) => {
          const filterFn = vi.fn(
            (k: EthKeyring): boolean => k.type === KeyringTypes.hd,
          );
          const selector: KeyringSelector = { filter: filterFn };

          await controller.withKeyring(selector, vi.fn());

          expect(filterFn).toHaveBeenCalledWith(
            expect.any(Object),
            expect.objectContaining({ id: expect.any(String) }),
          );
        });
      });

      it('selects the first keyring matching the filter when multiple keyrings exist', async () => {
        const mockAddress = '0x4584d2B4905087A100420AFfCe1b2d73fC69B8E4';
        stubKeyringClassWithAccount(MockKeyring, mockAddress);
        await withController(
          { keyringBuilders: [keyringBuilderFactory(MockKeyring)] },
          async ({ controller }) => {
            await controller.addNewKeyring(MockKeyring.type);
            const fn = vi.fn();
            const selector: KeyringSelector = {
              filter: (k): boolean => k.type === MockKeyring.type,
            };

            await controller.withKeyring(selector, fn);

            expect(fn).toHaveBeenCalledWith(
              expect.objectContaining({
                keyring: expect.objectContaining({ type: MockKeyring.type }),
              }),
            );
          },
        );
      });

      it('throws KeyringNotFound if no keyring matches the filter', async () => {
        await withController(async ({ controller }) => {
          const selector: KeyringSelector = {
            filter: (): boolean => false,
          };
          const fn = vi.fn();

          await expect(controller.withKeyring(selector, fn)).rejects.toThrow(
            KeyringControllerErrorMessage.KeyringNotFound,
          );
          expect(fn).not.toHaveBeenCalled();
        });
      });

      it('throws UnsafeDirectKeyringAccess if the callback returns the selected keyring', async () => {
        await withController(async ({ controller }) => {
          await expect(
            controller.withKeyring(
              { filter: (): boolean => true },
              async ({
                keyring,
              }: {
                keyring: EthKeyring;
                metadata: KeyringMetadata;
              }) => keyring,
            ),
          ).rejects.toThrow(
            KeyringControllerErrorMessage.UnsafeDirectKeyringAccess,
          );
        });
      });

      it('narrows down to a proper keyring type in the callback', async () => {
        await withController(
          { keyringBuilders: [keyringBuilderFactory(MockErc4337Keyring)] },
          async ({ controller }) => {
            await controller.addNewKeyring(MockErc4337Keyring.type);

            await controller.withKeyring(
              {
                filter: (k): k is MockErc4337Keyring =>
                  k.type === MockErc4337Keyring.type,
              },
              async ({ keyring }) => {
                // eslint-disable-next-line prefer-destructuring
                const type: MockErc4337Keyring['type'] = keyring.type; // Should be able to access type without type assertion;

                expect(type).toBe(MockErc4337Keyring.type);
                expect(keyring).toBeInstanceOf(MockErc4337Keyring);
              },
            );
          },
        );
      });
    });

    it('throws KeyringNotFound if keyring metadata is not found (internal consistency check)', async () => {
      // This test verifies the defensive #getKeyringMetadata guard that ensures
      // internal state consistency. In normal operation, this should never occur,
      // but the guard exists to catch potential data corruption scenarios where
      // a keyring exists but its metadata is not in the internal keyrings array.
      await withController(async ({ controller }) => {
        // Mock getKeyringForAccount to return a keyring that isn't in the internal array
        // This simulates an inconsistent internal state
        const mockOrphanKeyring: Partial<EthKeyring> = {
          type: 'OrphanKeyring',
          getAccounts: vi.fn().mockResolvedValue([]),
        };

        vi.spyOn(controller, 'getKeyringForAccount').mockResolvedValue(
          mockOrphanKeyring,
        );

        const selector = {
          address: '0x1234567890123456789012345678901234567890' as Hex,
        };
        const fn = vi.fn();

        // This should trigger the #getKeyringMetadata error because mockOrphanKeyring
        // is not in the internal #keyrings array
        await expect(controller.withKeyring(selector, fn)).rejects.toThrow(
          KeyringControllerErrorMessage.KeyringNotFound,
        );
        expect(fn).not.toHaveBeenCalled();
      });
    });

    describe('when the operation drains a keyring of all its accounts', () => {
      it('removes the now-empty non-primary keyring from state', async () => {
        await withController(async ({ controller }) => {
          const importedAccount = await controller.importAccountWithStrategy(
            AccountImportStrategy.privateKey,
            [privateKey],
          );
          expect(controller.state.keyrings).toHaveLength(2);
          expect(controller.state.keyrings[1].type).toBe(KeyringTypes.simple);

          await controller.withKeyring(
            { type: KeyringTypes.simple },
            async ({ keyring }) => {
              keyring.removeAccount?.(importedAccount as Hex);
            },
          );

          expect(controller.state.keyrings).toHaveLength(1);
          expect(controller.state.keyrings[0].type).toBe(KeyringTypes.hd);
        });
      });

      it('destroys the drained keyring', async () => {
        const address = '0x5AC6D462f054690a373FABF8CC28e161003aEB19';
        stubKeyringClassWithAccount(MockKeyring, address);

        const destroySpy = vi.spyOn(MockKeyring.prototype, 'destroy');

        await withController(
          { keyringBuilders: [keyringBuilderFactory(MockKeyring)] },
          async ({ controller }) => {
            await controller.addNewKeyring(MockKeyring.type);
            expect(controller.state.keyrings).toHaveLength(2);

            // Drain the mock keyring's accounts via withKeyring.
            await controller.withKeyring(
              { type: MockKeyring.type },
              async ({ keyring }) => {
                vi.spyOn(keyring, 'getAccounts').mockResolvedValue([] as Hex[]);
              },
            );

            expect(controller.state.keyrings).toHaveLength(1);
            expect(destroySpy).toHaveBeenCalled();
          },
        );
      });

      it('persists the cleanup so the empty keyring does not return on unlock', async () => {
        await withController(async ({ controller }) => {
          const importedAccount = await controller.importAccountWithStrategy(
            AccountImportStrategy.privateKey,
            [privateKey],
          );
          expect(controller.state.keyrings).toHaveLength(2);

          await controller.withKeyring(
            { type: KeyringTypes.simple },
            async ({ keyring }) => {
              keyring.removeAccount?.(importedAccount as Hex);
            },
          );

          await controller.setLocked();
          await controller.submitPassword(password);

          expect(controller.state.keyrings).toHaveLength(1);
          expect(controller.state.keyrings[0].type).toBe(KeyringTypes.hd);
        });
      });

      it('preserves pre-existing empty keyrings that were not drained by the operation', async () => {
        await withController(async ({ controller }) => {
          const importedAccount = await controller.importAccountWithStrategy(
            AccountImportStrategy.privateKey,
            [privateKey],
          );
          await controller.addNewKeyring(KeyringTypes.simple);

          // HD keyring + Simple-with-account + intentionally empty Simple
          expect(controller.state.keyrings).toHaveLength(3);
          expect(controller.state.keyrings[2].accounts).toStrictEqual([]);

          await controller.withKeyring(
            { address: importedAccount as Hex },
            async ({ keyring }) => {
              keyring.removeAccount?.(importedAccount as Hex);
            },
          );

          // The drained keyring is removed; the intentionally empty
          // keyring (created via addNewKeyring) is preserved.
          expect(controller.state.keyrings).toHaveLength(2);
          expect(controller.state.keyrings[0].type).toBe(KeyringTypes.hd);
          expect(controller.state.keyrings[1].type).toBe(KeyringTypes.simple);
          expect(controller.state.keyrings[1].accounts).toStrictEqual([]);
        });
      });

      it('does not remove the primary keyring even if its last account is removed', async () => {
        await withController(async ({ controller }) => {
          const [primaryKeyring] = controller.getKeyringsByType(
            KeyringTypes.hd,
          ) as EthKeyring[];
          const [primaryAccount] = await primaryKeyring.getAccounts();

          await controller.withKeyring(
            { type: KeyringTypes.hd },
            async ({ keyring }) => {
              keyring.removeAccount?.(primaryAccount);
            },
          );

          expect(controller.state.keyrings).toHaveLength(1);
          expect(controller.state.keyrings[0].type).toBe(KeyringTypes.hd);
          expect(controller.state.keyrings[0].accounts).toStrictEqual([]);
        });
      });

      it('does not remove keyrings if the operation rolls back', async () => {
        await withController(async ({ controller }) => {
          const importedAccount = await controller.importAccountWithStrategy(
            AccountImportStrategy.privateKey,
            [privateKey],
          );
          expect(controller.state.keyrings).toHaveLength(2);

          await expect(
            controller.withKeyring(
              { type: KeyringTypes.simple },
              async ({ keyring }) => {
                keyring.removeAccount?.(importedAccount as Hex);
                throw new Error('Oops');
              },
            ),
          ).rejects.toThrow('Oops');

          // Rollback restores the original keyrings (still 2).
          expect(controller.state.keyrings).toHaveLength(2);
          expect(controller.state.keyrings[1].accounts).toStrictEqual([
            importedAccount,
          ]);
        });
      });
    });
  });

  describe('withController', () => {
    it('throws if the controller is locked', async () => {
      await withController(
        { skipVaultCreation: true },
        async ({ controller }) => {
          await expect(controller.withController(vi.fn())).rejects.toThrow(
            KeyringControllerErrorMessage.ControllerLocked,
          );
        },
      );
    });

    it('provides the current keyrings to the callback', async () => {
      await withController(async ({ controller, initialState }) => {
        await controller.withController(async (restrictedController) => {
          expect(restrictedController.keyrings).toHaveLength(1);
          expect(restrictedController.keyrings[0].metadata).toStrictEqual(
            initialState.keyrings[0].metadata,
          );
        });
      });
    });

    it('returns the result of the callback', async () => {
      await withController(async ({ controller }) => {
        const result = await controller.withController(async () => 'hello');
        expect(result).toBe('hello');
      });
    });

    it('throws if the callback returns a raw keyring instance', async () => {
      await withController(async ({ controller }) => {
        await expect(
          controller.withController(async (restrictedController) => {
            return restrictedController.keyrings[0].keyring;
          }),
        ).rejects.toThrow(
          KeyringControllerErrorMessage.UnsafeDirectKeyringAccess,
        );
      });
    });

    it('throws if the callback returns a raw keyring (v2) instance', async () => {
      await withController(async ({ controller }) => {
        await expect(
          controller.withController(async (restrictedController) => {
            return restrictedController.keyrings[0].keyringV2;
          }),
        ).rejects.toThrow(
          KeyringControllerErrorMessage.UnsafeDirectKeyringAccess,
        );
      });
    });

    describe('addNewKeyring', () => {
      it('creates an initialized keyring and stages it for commit', async () => {
        const mockAddress = '0x4584d2B4905087A100420AFfCe1b2d73fC69B8E4';
        stubKeyringClassWithAccount(MockKeyring, mockAddress);

        await withController(
          { keyringBuilders: [keyringBuilderFactory(MockKeyring)] },
          async ({ controller }) => {
            await controller.withController(async (restrictedController) => {
              const entry = await restrictedController.addNewKeyring(
                MockKeyring.type,
              );

              expect(entry.keyring).toBeInstanceOf(MockKeyring);
              expect(entry.metadata.id).toBeDefined();
            });

            expect(controller.state.keyrings).toHaveLength(2);
          },
        );
      });

      it('populates keyringV2 when a V2 builder is registered for the type', async () => {
        await withController(async ({ controller }) => {
          await controller.withController(async (restrictedController) => {
            const entry = await restrictedController.addNewKeyring(
              KeyringTypes.simple,
            );

            expect(entry.keyringV2).toBeDefined();
          });
        });
      });

      it('appears immediately in restrictedController.keyrings', async () => {
        const mockAddress = '0x4584d2B4905087A100420AFfCe1b2d73fC69B8E4';
        stubKeyringClassWithAccount(MockKeyring, mockAddress);

        await withController(
          { keyringBuilders: [keyringBuilderFactory(MockKeyring)] },
          async ({ controller }) => {
            await controller.withController(async (restrictedController) => {
              expect(restrictedController.keyrings).toHaveLength(1);
              await restrictedController.addNewKeyring(MockKeyring.type);
              expect(restrictedController.keyrings).toHaveLength(2);
            });
          },
        );
      });

      it('destroys created keyrings and does not commit them if the callback throws', async () => {
        const mockAddress = '0x4584d2B4905087A100420AFfCe1b2d73fC69B8E4';
        stubKeyringClassWithAccount(MockKeyring, mockAddress);
        const destroySpy = vi
          .spyOn(MockKeyring.prototype, 'destroy')
          .mockResolvedValue(undefined);

        await withController(
          { keyringBuilders: [keyringBuilderFactory(MockKeyring)] },
          async ({ controller }) => {
            await expect(
              controller.withController(async (restrictedController) => {
                await restrictedController.addNewKeyring(MockKeyring.type);
                throw new Error('Oops');
              }),
            ).rejects.toThrow('Oops');

            expect(destroySpy).toHaveBeenCalledTimes(1);
            expect(controller.state.keyrings).toHaveLength(1);
          },
        );
      });
    });

    describe('removeKeyring', () => {
      it('removes a keyring by id and commits the removal', async () => {
        const mockAddress = '0x4584d2B4905087A100420AFfCe1b2d73fC69B8E4';
        stubKeyringClassWithAccount(MockKeyring, mockAddress);

        await withController(
          { keyringBuilders: [keyringBuilderFactory(MockKeyring)] },
          async ({ controller }) => {
            await controller.addNewKeyring(MockKeyring.type);
            const idToRemove = controller.state.keyrings[1].metadata.id;

            await controller.withController(async (restrictedController) => {
              await restrictedController.removeKeyring(idToRemove);
            });

            expect(controller.state.keyrings).toHaveLength(1);
            expect(
              controller.state.keyrings.find(
                (k) => k.metadata.id === idToRemove,
              ),
            ).toBeUndefined();
          },
        );
      });

      it('disappears from restrictedController.keyrings immediately', async () => {
        const mockAddress = '0x4584d2B4905087A100420AFfCe1b2d73fC69B8E4';
        stubKeyringClassWithAccount(MockKeyring, mockAddress);

        await withController(
          { keyringBuilders: [keyringBuilderFactory(MockKeyring)] },
          async ({ controller }) => {
            await controller.addNewKeyring(MockKeyring.type);
            const idToRemove = controller.state.keyrings[1].metadata.id;

            await controller.withController(async (restrictedController) => {
              expect(restrictedController.keyrings).toHaveLength(2);
              await restrictedController.removeKeyring(idToRemove);
              expect(restrictedController.keyrings).toHaveLength(1);
            });
          },
        );
      });

      it('destroys the removed keyring', async () => {
        const mockAddress = '0x4584d2B4905087A100420AFfCe1b2d73fC69B8E4';
        stubKeyringClassWithAccount(MockKeyring, mockAddress);
        const destroySpy = vi
          .spyOn(MockKeyring.prototype, 'destroy')
          .mockResolvedValue(undefined);

        await withController(
          { keyringBuilders: [keyringBuilderFactory(MockKeyring)] },
          async ({ controller }) => {
            await controller.addNewKeyring(MockKeyring.type);
            const idToRemove = controller.state.keyrings[1].metadata.id;

            await controller.withController(async (restrictedController) => {
              await restrictedController.removeKeyring(idToRemove);
            });

            expect(destroySpy).toHaveBeenCalledTimes(1);
          },
        );
      });

      it('throws KeyringNotFound for an unknown id', async () => {
        await withController(async ({ controller }) => {
          await expect(
            controller.withController(async (restrictedController) => {
              await restrictedController.removeKeyring('non-existent-id');
            }),
          ).rejects.toThrow(KeyringControllerErrorMessage.KeyringNotFound);
        });
      });

      it('throws CannotRemovePrimaryHdKeyring when attempting to remove the primary HD keyring', async () => {
        await withController(async ({ controller }) => {
          const primaryId = controller.state.keyrings[0].metadata.id;

          await expect(
            controller.withController(async (restrictedController) => {
              await restrictedController.removeKeyring(primaryId);
            }),
          ).rejects.toThrow(
            KeyringControllerErrorMessage.CannotRemovePrimaryKeyring,
          );

          expect(controller.state.keyrings).toHaveLength(1);
        });
      });

      it('destroys a keyring that was created then removed within the same callback', async () => {
        const mockAddress = '0x4584d2B4905087A100420AFfCe1b2d73fC69B8E4';
        stubKeyringClassWithAccount(MockKeyring, mockAddress);
        const destroySpy = vi
          .spyOn(MockKeyring.prototype, 'destroy')
          .mockResolvedValue(undefined);

        await withController(
          { keyringBuilders: [keyringBuilderFactory(MockKeyring)] },
          async ({ controller }) => {
            await controller.withController(async (restrictedController) => {
              const { metadata } = await restrictedController.addNewKeyring(
                MockKeyring.type,
              );
              await restrictedController.removeKeyring(metadata.id);
            });

            expect(destroySpy).toHaveBeenCalledTimes(1);
            expect(controller.state.keyrings).toHaveLength(1);
          },
        );
      });
    });

    it('rolls back on error', async () => {
      await withController(async ({ controller, initialState }) => {
        await expect(
          controller.withController(async (restrictedController) => {
            await restrictedController.addNewKeyring(KeyringTypes.simple);
            throw new Error('Oops');
          }),
        ).rejects.toThrow('Oops');

        expect(controller.state.keyrings).toHaveLength(
          initialState.keyrings.length,
        );
        expect(await controller.getAccounts()).toStrictEqual(
          initialState.keyrings[0].accounts,
        );
      });
    });

    it('does not update the vault if no keyrings change', async () => {
      await withController(async ({ controller, encryptor }) => {
        const encryptSpy = vi.spyOn(encryptor, 'encrypt');

        await controller.withController(async () => {
          // no-op
        });

        expect(encryptSpy).not.toHaveBeenCalled();
      });
    });
  });

  describe('withKeyringUnsafe', () => {
    it('calls the given function without acquiring the lock', async () => {
      await withController(async ({ controller }) => {
        const acquireSpy = vi.spyOn(Mutex.prototype, 'acquire');
        const fn = vi.fn().mockResolvedValue('result');
        const selector = { type: KeyringTypes.hd };
        const keyring = controller.getKeyringsByType(KeyringTypes.hd)[0];
        const { metadata } = controller.state.keyrings[0];

        const result = await controller.withKeyringUnsafe(selector, fn);

        expect(acquireSpy).not.toHaveBeenCalled();
        expect(fn).toHaveBeenCalledWith({ keyring, metadata });
        expect(result).toBe('result');
      });
    });

    it('throws if the controller is locked', async () => {
      await withController(
        { skipVaultCreation: true },
        async ({ controller }) => {
          await expect(
            controller.withKeyringUnsafe({ type: KeyringTypes.hd }, vi.fn()),
          ).rejects.toThrow(KeyringControllerErrorMessage.ControllerLocked);
        },
      );
    });

    it('throws KeyringNotFound if no keyring matches the selector', async () => {
      await withController(async ({ controller }) => {
        const fn = vi.fn();

        await expect(
          controller.withKeyringUnsafe({ type: 'NonExistentType' }, fn),
        ).rejects.toThrow(KeyringControllerErrorMessage.KeyringNotFound);

        expect(fn).not.toHaveBeenCalled();
      });
    });

    it('throws UnsafeDirectKeyringAccess if the callback returns the selected keyring', async () => {
      await withController(async ({ controller }) => {
        await expect(
          controller.withKeyringUnsafe(
            { type: KeyringTypes.hd },
            async ({ keyring }) => keyring,
          ),
        ).rejects.toThrow(
          KeyringControllerErrorMessage.UnsafeDirectKeyringAccess,
        );
      });
    });

    describe('when the keyring is selected by address', () => {
      it('calls the given function with the selected keyring', async () => {
        await withController(async ({ controller, initialState }) => {
          const fn = vi.fn();
          const selector = {
            address: initialState.keyrings[0].accounts[0] as Hex,
          };
          const keyring = controller.getKeyringsByType(KeyringTypes.hd)[0];
          const { metadata } = controller.state.keyrings[0];

          await controller.withKeyringUnsafe(selector, fn);

          expect(fn).toHaveBeenCalledWith({ keyring, metadata });
        });
      });
    });

    describe('when the keyring is selected by id', () => {
      it('calls the given function with the selected keyring', async () => {
        await withController(async ({ controller }) => {
          const fn = vi.fn();
          const keyring = controller.getKeyringsByType(KeyringTypes.hd)[0];
          const { metadata } = controller.state.keyrings[0];
          const selector = { id: metadata.id };

          await controller.withKeyringUnsafe(selector, fn);

          expect(fn).toHaveBeenCalledWith({ keyring, metadata });
        });
      });

      it('throws KeyringNotFound if no keyring has the given id', async () => {
        await withController(async ({ controller }) => {
          const fn = vi.fn();

          await expect(
            controller.withKeyringUnsafe({ id: 'non-existent-id' }, fn),
          ).rejects.toThrow(KeyringControllerErrorMessage.KeyringNotFound);
          expect(fn).not.toHaveBeenCalled();
        });
      });
    });

    describe('when the keyring is selected by filter', () => {
      it('calls the given function with the matching keyring', async () => {
        await withController(async ({ controller }) => {
          const fn = vi.fn();
          const keyring = controller.getKeyringsByType(KeyringTypes.hd)[0];
          const { metadata } = controller.state.keyrings[0];
          const selector: KeyringSelector = {
            filter: (k): boolean => k.type === KeyringTypes.hd,
          };

          await controller.withKeyringUnsafe(selector, fn);

          expect(fn).toHaveBeenCalledWith({ keyring, metadata });
        });
      });

      it('throws KeyringNotFound if no keyring matches the filter', async () => {
        await withController(async ({ controller }) => {
          const fn = vi.fn();

          await expect(
            controller.withKeyringUnsafe({ filter: (): boolean => false }, fn),
          ).rejects.toThrow(KeyringControllerErrorMessage.KeyringNotFound);
          expect(fn).not.toHaveBeenCalled();
        });
      });
    });

    it('does not roll back state if an error is thrown', async () => {
      await withController(async ({ controller, initialState }) => {
        // Mutate state directly via withKeyring first to have a known state
        await controller.withKeyring(
          { type: KeyringTypes.hd },
          async ({ keyring }) => keyring.addAccounts(1),
        );

        const accountsBefore = controller.state.keyrings[0].accounts;

        // withKeyringUnsafe does not roll back — errors just propagate
        await expect(
          controller.withKeyringUnsafe({ type: KeyringTypes.hd }, async () => {
            throw new Error('Oops');
          }),
        ).rejects.toThrow('Oops');

        // State is unchanged (no rollback to pre-withKeyringUnsafe state)
        expect(controller.state.keyrings[0].accounts).toStrictEqual(
          accountsBefore,
        );
        expect(controller.state.keyrings[0].accounts).not.toStrictEqual(
          initialState.keyrings[0].accounts,
        );
      });
    });
  });

  describe('withKeyringV2', () => {
    it('should wrap the V1 keyring using the default builder and call the operation', async () => {
      await withController(async ({ controller }) => {
        const fn = vi.fn();
        await controller.withKeyringV2({ type: KeyringType.Hd }, fn);

        expect(fn).toHaveBeenCalledWith(
          expect.objectContaining({
            keyring: expect.any(Object),
            metadata: expect.objectContaining({ id: expect.any(String) }),
          }),
        );
        expect(lockLogger).toHaveBeenCalledWith(
          'Locked operation finished',
          expect.objectContaining({
            operation: 'withKeyringV2',
            keyring: {
              type: KeyringTypes.hd,
              kind: 'v2',
              id: controller.state.keyrings[0].metadata.id,
            },
          }),
        );
      });
    });

    it('should return the result of the operation', async () => {
      await withController(async ({ controller }) => {
        const result = await controller.withKeyringV2(
          { type: KeyringType.Hd },
          async () => 'result-value',
        );

        expect(result).toBe('result-value');
      });
    });

    it('should throw KeyringNotFound when no keyring matches', async () => {
      await withController(async ({ controller }) => {
        const fn = vi.fn();

        await expect(
          controller.withKeyringV2({ type: KeyringType.Snap }, fn),
        ).rejects.toThrow(KeyringControllerErrorMessage.KeyringNotFound);

        expect(fn).not.toHaveBeenCalled();
      });
    });

    it('should throw KeyringV2NotSupported when the selected keyring has no V2 adapter', async () => {
      await withController(
        {
          keyringBuilders: [keyringBuilderFactory(MockShallowKeyring)],
        },
        async ({ controller }) => {
          const metadata = await controller.addNewKeyring(
            MockShallowKeyring.type,
          );

          const fn = vi.fn();
          await expect(
            controller.withKeyringV2({ id: metadata.id }, fn),
          ).rejects.toThrow(
            KeyringControllerErrorMessage.KeyringV2NotSupported,
          );

          expect(fn).not.toHaveBeenCalled();
        },
      );
    });

    it('should throw KeyringV2NotSupported before reading the accounts of a keyring without a V2 adapter', async () => {
      await withController(
        {
          keyringBuilders: [keyringBuilderFactory(MockShallowKeyring)],
        },
        async ({ controller }) => {
          const metadata = await controller.addNewKeyring(
            MockShallowKeyring.type,
          );

          // The V1 keyring's account read fails: the missing V2 adapter
          // must take precedence over it, instead of masking it.
          vi.spyOn(
            MockShallowKeyring.prototype,
            'getAccounts',
          ).mockRejectedValue(new Error('getAccounts failed'));

          const fn = vi.fn();
          await expect(
            controller.withKeyringV2({ id: metadata.id }, fn),
          ).rejects.toThrow(
            KeyringControllerErrorMessage.KeyringV2NotSupported,
          );

          expect(fn).not.toHaveBeenCalled();
        },
      );
    });

    it('should throw an error if the callback returns the wrapped keyring', async () => {
      await withController(async ({ controller }) => {
        await expect(
          controller.withKeyringV2(
            { type: KeyringType.Hd },
            async ({ keyring }) => keyring,
          ),
        ).rejects.toThrow(
          KeyringControllerErrorMessage.UnsafeDirectKeyringAccess,
        );
      });
    });

    it('should throw an error if the controller is locked', async () => {
      await withController(async ({ controller }) => {
        await controller.setLocked();

        await expect(
          controller.withKeyringV2({ type: KeyringType.Hd }, vi.fn()),
        ).rejects.toThrow(KeyringControllerErrorMessage.ControllerLocked);
      });
    });

    it('should not match legacy KeyringTypes values in V2 type selectors', async () => {
      await withController(async ({ controller }) => {
        const fn = vi.fn();

        await expect(
          controller.withKeyringV2(
            { type: KeyringTypes.hd } as unknown as KeyringSelectorV2,
            fn,
          ),
        ).rejects.toThrow(KeyringControllerErrorMessage.KeyringNotFound);

        expect(fn).not.toHaveBeenCalled();
      });
    });

    describe('when the keyring is selected by address', () => {
      it('should wrap the V1 keyring that holds the given address', async () => {
        await withController(async ({ controller, initialState }) => {
          const fn = vi.fn();
          const address = initialState.keyrings[0].accounts[0] as Hex;

          await controller.withKeyringV2({ address }, fn);

          expect(fn).toHaveBeenCalledWith(
            expect.objectContaining({
              keyring: expect.any(Object),
              metadata: expect.objectContaining({ id: expect.any(String) }),
            }),
          );
        });
      });
    });

    describe('when the keyring is selected by id', () => {
      it('should wrap the V1 keyring with the matching metadata id', async () => {
        await withController(async ({ controller, initialState }) => {
          const fn = vi.fn();
          const keyringId = initialState.keyrings[0].metadata.id;

          await controller.withKeyringV2({ id: keyringId }, fn);

          expect(fn).toHaveBeenCalledWith(
            expect.objectContaining({
              metadata: expect.objectContaining({ id: keyringId }),
            }),
          );
        });
      });

      it('should throw KeyringNotFound if no keyring has the id', async () => {
        await withController(async ({ controller }) => {
          await expect(
            controller.withKeyringV2({ id: 'non-existent-id' }, vi.fn()),
          ).rejects.toThrow(KeyringControllerErrorMessage.KeyringNotFound);
        });
      });
    });

    describe('when the keyring is selected by filter', () => {
      it('should use the V2 keyring instance that matches the filter', async () => {
        await withController(async ({ controller }) => {
          const fn = vi.fn();
          await controller.withKeyringV2(
            {
              filter: (k): boolean =>
                k.type === KeyringType.Hd /* New V2 enum */,
            },
            fn,
          );

          expect(fn).toHaveBeenCalledWith(
            expect.objectContaining({
              keyring: expect.any(Object),
              metadata: expect.objectContaining({ id: expect.any(String) }),
            }),
          );
        });
      });

      it('should skip instances that do not support v2', async () => {
        await withController(
          {
            keyringBuilders: [
              keyringBuilderFactory(MockKeyring),
            ] /* No V2 support for this type */,
          },
          async ({ controller }) => {
            await controller.addNewKeyring(MockKeyring.type);

            // 1. The HD keyring that supports V2, so we explicitly skip it.
            // 2. The mock keyring that we want to filter, but that will get implicitly skipped because it doesn't support V2.
            const filter = vi
              .fn()
              .mockReturnValueOnce(false)
              .mockReturnValueOnce(true);

            const fn = vi.fn();
            await expect(
              controller.withKeyringV2({ filter }, fn),
            ).rejects.toThrow(KeyringControllerErrorMessage.KeyringNotFound);
          },
        );
      });

      it('should throw KeyringNotFound if no keyring matches the filter', async () => {
        await withController(async ({ controller }) => {
          await expect(
            controller.withKeyringV2({ filter: (): boolean => false }, vi.fn()),
          ).rejects.toThrow(KeyringControllerErrorMessage.KeyringNotFound);
        });
      });
    });

    describe('rollback', () => {
      it('should rollback the underlying V1 keyring if the operation throws', async () => {
        await withController(async ({ controller, initialState }) => {
          await expect(
            controller.withKeyringV2({ type: KeyringType.Hd }, async () => {
              throw new Error('Rollback test');
            }),
          ).rejects.toThrow('Rollback test');

          expect(controller.state.keyrings[0].accounts).toStrictEqual(
            initialState.keyrings[0].accounts,
          );
        });
      });
    });

    describe('messenger action', () => {
      it('should be callable through the messenger', async () => {
        await withController(async ({ messenger }) => {
          const fn = vi.fn();

          await messenger.call(
            'KeyringController:withKeyringV2',
            { type: KeyringType.Hd },
            fn,
          );

          expect(fn).toHaveBeenCalled();
        });
      });
    });

    describe('when the operation drains a keyring of all its accounts', () => {
      it('removes the now-empty non-primary keyring from state', async () => {
        await withController(async ({ controller }) => {
          await controller.importAccountWithStrategy(
            AccountImportStrategy.privateKey,
            [privateKey],
          );
          expect(controller.state.keyrings).toHaveLength(2);

          await controller.withKeyringV2(
            { type: KeyringType.PrivateKey },
            async ({ keyring }) => {
              const [account] = await keyring.getAccounts();
              await keyring.deleteAccount(account.id);
            },
          );

          expect(controller.state.keyrings).toHaveLength(1);
          expect(controller.state.keyrings[0].type).toBe(KeyringTypes.hd);
        });
      });

      it('destroys the drained keyring, including its V2 instance', async () => {
        await withController(async ({ controller }) => {
          await controller.importAccountWithStrategy(
            AccountImportStrategy.privateKey,
            [privateKey],
          );

          // The V2 adapter for simple keyrings has no native `destroy`, so we
          // attach one to assert the cleanup tears down the V2 instance too.
          const destroyV2 = vi.fn();
          await controller.withController(async (restrictedController) => {
            const { keyringV2 } = restrictedController.keyrings[1];
            (keyringV2 as { destroy?: () => void }).destroy = destroyV2;
          });

          await controller.withKeyringV2(
            { type: KeyringType.PrivateKey },
            async ({ keyring }) => {
              const [account] = await keyring.getAccounts();
              await keyring.deleteAccount(account.id);
            },
          );

          expect(controller.state.keyrings).toHaveLength(1);
          expect(destroyV2).toHaveBeenCalled();
        });
      });

      it('does not remove keyrings if the operation rolls back', async () => {
        await withController(async ({ controller }) => {
          const importedAccount = await controller.importAccountWithStrategy(
            AccountImportStrategy.privateKey,
            [privateKey],
          );
          expect(controller.state.keyrings).toHaveLength(2);

          await expect(
            controller.withKeyringV2(
              { type: KeyringType.PrivateKey },
              async ({ keyring }) => {
                const [account] = await keyring.getAccounts();
                await keyring.deleteAccount(account.id);
                throw new Error('Oops');
              },
            ),
          ).rejects.toThrow('Oops');

          // Rollback restores the original keyrings (still 2).
          expect(controller.state.keyrings).toHaveLength(2);
          expect(controller.state.keyrings[1].accounts).toStrictEqual([
            importedAccount,
          ]);
        });
      });
    });
  });

  describe('withKeyringV2Unsafe', () => {
    it('calls the given function without acquiring the lock', async () => {
      await withController(async ({ controller, initialState }) => {
        const acquireSpy = vi.spyOn(Mutex.prototype, 'acquire');
        const fn = vi.fn().mockResolvedValue('result');
        const selector = { type: KeyringType.Hd };
        const { metadata } = initialState.keyrings[0];

        const result = await controller.withKeyringV2Unsafe(selector, fn);

        expect(acquireSpy).not.toHaveBeenCalled();
        expect(fn).toHaveBeenCalledWith({
          keyring: expect.any(Object),
          metadata,
        });
        expect(result).toBe('result');
      });
    });

    it('throws if the controller is locked', async () => {
      await withController(
        { skipVaultCreation: true },
        async ({ controller }) => {
          await expect(
            controller.withKeyringV2Unsafe({ type: KeyringType.Hd }, vi.fn()),
          ).rejects.toThrow(KeyringControllerErrorMessage.ControllerLocked);
        },
      );
    });

    it('throws KeyringNotFound if no keyring matches the selector', async () => {
      await withController(async ({ controller }) => {
        const fn = vi.fn();

        await expect(
          controller.withKeyringV2Unsafe({ type: KeyringType.Snap }, fn),
        ).rejects.toThrow(KeyringControllerErrorMessage.KeyringNotFound);

        expect(fn).not.toHaveBeenCalled();
      });
    });

    it('throws KeyringV2NotSupported when the selected keyring has no V2 adapter', async () => {
      await withController(
        { keyringBuilders: [keyringBuilderFactory(MockShallowKeyring)] },
        async ({ controller }) => {
          const metadata = await controller.addNewKeyring(
            MockShallowKeyring.type,
          );

          const fn = vi.fn();
          await expect(
            controller.withKeyringV2Unsafe({ id: metadata.id }, fn),
          ).rejects.toThrow(
            KeyringControllerErrorMessage.KeyringV2NotSupported,
          );

          expect(fn).not.toHaveBeenCalled();
        },
      );
    });

    it('throws UnsafeDirectKeyringAccess if the callback returns the selected keyring', async () => {
      await withController(async ({ controller }) => {
        await expect(
          controller.withKeyringV2Unsafe(
            { type: KeyringType.Hd },
            async ({ keyring }) => keyring,
          ),
        ).rejects.toThrow(
          KeyringControllerErrorMessage.UnsafeDirectKeyringAccess,
        );
      });
    });

    it('does not match legacy KeyringTypes values in V2 type selectors', async () => {
      await withController(async ({ controller }) => {
        const fn = vi.fn();

        await expect(
          controller.withKeyringV2Unsafe(
            { type: KeyringTypes.hd } as unknown as KeyringSelectorV2,
            fn,
          ),
        ).rejects.toThrow(KeyringControllerErrorMessage.KeyringNotFound);

        expect(fn).not.toHaveBeenCalled();
      });
    });

    describe('when the keyring is selected by address', () => {
      it('calls the given function with the wrapped V2 keyring', async () => {
        await withController(async ({ controller, initialState }) => {
          const fn = vi.fn();
          const selector = {
            address: initialState.keyrings[0].accounts[0] as Hex,
          };
          const { metadata } = initialState.keyrings[0];

          await controller.withKeyringV2Unsafe(selector, fn);

          expect(fn).toHaveBeenCalledWith({
            keyring: expect.any(Object),
            metadata,
          });
        });
      });
    });

    describe('when the keyring is selected by id', () => {
      it('calls the given function with the wrapped V2 keyring', async () => {
        await withController(async ({ controller, initialState }) => {
          const fn = vi.fn();
          const { metadata } = initialState.keyrings[0];
          const selector = { id: metadata.id };

          await controller.withKeyringV2Unsafe(selector, fn);

          expect(fn).toHaveBeenCalledWith({
            keyring: expect.any(Object),
            metadata,
          });
        });
      });

      it('throws KeyringNotFound if no keyring has the given id', async () => {
        await withController(async ({ controller }) => {
          const fn = vi.fn();

          await expect(
            controller.withKeyringV2Unsafe({ id: 'non-existent-id' }, fn),
          ).rejects.toThrow(KeyringControllerErrorMessage.KeyringNotFound);
          expect(fn).not.toHaveBeenCalled();
        });
      });
    });

    describe('when the keyring is selected by filter', () => {
      it('calls the given function with the matching V2 keyring', async () => {
        await withController(async ({ controller, initialState }) => {
          const fn = vi.fn();
          const { metadata } = initialState.keyrings[0];
          const selector: KeyringSelectorV2 = {
            filter: (k): boolean => k.type === KeyringType.Hd,
          };

          await controller.withKeyringV2Unsafe(selector, fn);

          expect(fn).toHaveBeenCalledWith({
            keyring: expect.any(Object),
            metadata,
          });
        });
      });

      it('throws KeyringNotFound if no keyring matches the filter', async () => {
        await withController(async ({ controller }) => {
          const fn = vi.fn();

          await expect(
            controller.withKeyringV2Unsafe(
              { filter: (): boolean => false },
              fn,
            ),
          ).rejects.toThrow(KeyringControllerErrorMessage.KeyringNotFound);
          expect(fn).not.toHaveBeenCalled();
        });
      });

      it('skips keyrings that do not have a v2 wrapper', async () => {
        await withController(
          { keyringBuilders: [keyringBuilderFactory(MockKeyring)] },
          async ({ controller }) => {
            await controller.addNewKeyring(MockKeyring.type);

            // The HD keyring supports v2, the MockKeyring does not.
            // Filter skips HD (first call returns false) then hits MockKeyring
            // which has no v2 wrapper, so it is implicitly skipped.
            const filter = vi
              .fn()
              .mockReturnValueOnce(false)
              .mockReturnValueOnce(true);

            const fn = vi.fn();
            await expect(
              controller.withKeyringV2Unsafe({ filter }, fn),
            ).rejects.toThrow(KeyringControllerErrorMessage.KeyringNotFound);
          },
        );
      });
    });

    it('does not roll back state if an error is thrown', async () => {
      await withController(async ({ controller, initialState }) => {
        // Mutate state via withKeyring first to establish a known state.
        await controller.withKeyring(
          { type: KeyringTypes.hd },
          async ({ keyring }) => keyring.addAccounts(1),
        );

        const accountsBefore = controller.state.keyrings[0].accounts;

        // withKeyringV2Unsafe does not roll back — errors just propagate.
        await expect(
          controller.withKeyringV2Unsafe({ type: KeyringType.Hd }, async () => {
            throw new Error('Oops');
          }),
        ).rejects.toThrow('Oops');

        // State is unchanged (no rollback to pre-withKeyringV2Unsafe state).
        expect(controller.state.keyrings[0].accounts).toStrictEqual(
          accountsBefore,
        );
        expect(controller.state.keyrings[0].accounts).not.toStrictEqual(
          initialState.keyrings[0].accounts,
        );
      });
    });

    describe('messenger action', () => {
      it('should be callable through the messenger', async () => {
        await withController(async ({ messenger }) => {
          const fn = vi.fn();

          await messenger.call(
            'KeyringController:withKeyringV2Unsafe',
            { type: KeyringType.Hd },
            fn,
          );

          expect(fn).toHaveBeenCalled();
        });
      });
    });
  });

  describe('isCustodyKeyring', () => {
    it('should return true if keyring is custody keyring', () => {
      expect(isCustodyKeyring('Custody JSON-RPC')).toBe(true);
    });

    it('should not return true if keyring is not custody keyring', () => {
      expect(isCustodyKeyring(KeyringTypes.hd)).toBe(false);
    });

    it("should not return true if the keyring doesn't start with custody", () => {
      expect(isCustodyKeyring('NotCustody')).toBe(false);
    });
  });

  describe('actions', () => {
    beforeEach(() => {
      vi.spyOn(KeyringController.prototype, 'signMessage').mockResolvedValue(
        '0x1234',
      );
      vi.spyOn(
        KeyringController.prototype,
        'signPersonalMessage',
      ).mockResolvedValue('0x1234');
      vi.spyOn(
        KeyringController.prototype,
        'signTypedMessage',
      ).mockResolvedValue('0x1234');
      vi.spyOn(KeyringController.prototype, 'decryptMessage').mockResolvedValue(
        'I am Satoshi Buterin',
      );
      vi.spyOn(
        KeyringController.prototype,
        'getEncryptionPublicKey',
      ).mockResolvedValue('ZfKqt4HSy4tt9/WvqP3QrnzbIS04cnV//BhksKbLgVA=');
      vi.spyOn(
        KeyringController.prototype,
        'prepareUserOperation',
      ).mockResolvedValue({
        callData: '0x706',
        initCode: '0x22ff',
        nonce: '0x1',
        gasLimits: {
          callGasLimit: '0x58a83',
          verificationGasLimit: '0xe8c4',
          preVerificationGas: '0xc57c',
        },
        dummySignature: '0x',
        dummyPaymasterAndData: '0x',
        bundlerUrl: 'https://bundler.example.com/rpc',
      });
      vi.spyOn(
        KeyringController.prototype,
        'patchUserOperation',
      ).mockResolvedValue({
        paymasterAndData: '0x1234',
      });
      vi.spyOn(
        KeyringController.prototype,
        'signUserOperation',
      ).mockResolvedValue('0x1234');
    });

    describe('signMessage', () => {
      it('should sign message', async () => {
        await withController(
          async ({ controller, messenger, initialState }) => {
            const messageParams = {
              from: initialState.keyrings[0].accounts[0],
              data: '0x1234',
            };

            await messenger.call(
              'KeyringController:signMessage',
              messageParams,
            );

            expect(controller.signMessage).toHaveBeenCalledWith(messageParams);
          },
        );
      });
    });

    describe('signPersonalMessage', () => {
      it('should sign personal message', async () => {
        await withController(
          async ({ controller, messenger, initialState }) => {
            const messageParams = {
              from: initialState.keyrings[0].accounts[0],
              data: '0x1234',
            };

            await messenger.call(
              'KeyringController:signPersonalMessage',
              messageParams,
            );

            expect(controller.signPersonalMessage).toHaveBeenCalledWith(
              messageParams,
            );
          },
        );
      });
    });

    describe('signTypedMessage', () => {
      it('should call signTypedMessage', async () => {
        await withController(
          async ({ controller, messenger, initialState }) => {
            const messageParams = {
              data: JSON.stringify({ foo: 'bar' }),
              from: initialState.keyrings[0].accounts[0],
            };

            await messenger.call(
              'KeyringController:signTypedMessage',
              messageParams,
              SignTypedDataVersion.V4,
            );

            expect(controller.signTypedMessage).toHaveBeenCalledWith(
              messageParams,
              SignTypedDataVersion.V4,
            );
          },
        );
      });
    });

    describe('getEncryptionPublicKey', () => {
      it('should call getEncryptionPublicKey', async () => {
        await withController(
          async ({ controller, messenger, initialState }) => {
            await messenger.call(
              'KeyringController:getEncryptionPublicKey',
              initialState.keyrings[0].accounts[0],
            );

            expect(controller.getEncryptionPublicKey).toHaveBeenCalledWith(
              initialState.keyrings[0].accounts[0],
            );
          },
        );
      });
    });

    describe('decryptMessage', () => {
      it('should return correct decrypted message', async () => {
        await withController(
          async ({ controller, messenger, initialState }) => {
            const messageParams = {
              from: initialState.keyrings[0].accounts[0],
              data: {
                version: '1.0',
                nonce: '123456',
                ephemPublicKey: '0xabcdef1234567890',
                ciphertext: '0xabcdef1234567890',
              },
            };

            await messenger.call(
              'KeyringController:decryptMessage',
              messageParams,
            );

            expect(controller.decryptMessage).toHaveBeenCalledWith(
              messageParams,
            );
          },
        );
      });
    });

    describe('prepareUserOperation', () => {
      const chainId = '0x1';
      const executionContext = {
        chainId,
      };

      it('should return a base UserOp', async () => {
        await withController(
          async ({ controller, messenger, initialState }) => {
            const baseTxs = [
              {
                to: '0x0c54fccd2e384b4bb6f2e405bf5cbc15a017aafb',
                value: '0x0',
                data: '0x0',
              },
            ];

            await messenger.call(
              'KeyringController:prepareUserOperation',
              initialState.keyrings[0].accounts[0],
              baseTxs,
              executionContext,
            );

            expect(controller.prepareUserOperation).toHaveBeenCalledWith(
              initialState.keyrings[0].accounts[0],
              baseTxs,
              executionContext,
            );
          },
        );
      });
    });

    describe('patchUserOperation', () => {
      const chainId = '0x1';
      const executionContext = {
        chainId,
      };
      it('should return an UserOp patch', async () => {
        await withController(
          async ({ controller, messenger, initialState }) => {
            const userOp = {
              sender: '0x4584d2B4905087A100420AFfCe1b2d73fC69B8E4',
              nonce: '0x1',
              initCode: '0x',
              callData: '0x7064',
              callGasLimit: '0x58a83',
              verificationGasLimit: '0xe8c4',
              preVerificationGas: '0xc57c',
              maxFeePerGas: '0x87f0878c0',
              maxPriorityFeePerGas: '0x1dcd6500',
              paymasterAndData: '0x',
              signature: '0x',
            };

            await messenger.call(
              'KeyringController:patchUserOperation',
              initialState.keyrings[0].accounts[0],
              userOp,
              executionContext,
            );

            expect(controller.patchUserOperation).toHaveBeenCalledWith(
              initialState.keyrings[0].accounts[0],
              userOp,
              executionContext,
            );
          },
        );
      });
    });

    describe('signUserOperation', () => {
      const chainId = '0x1';
      const executionContext = {
        chainId,
      };
      it('should return an UserOp signature', async () => {
        await withController(
          async ({ controller, messenger, initialState }) => {
            const userOp = {
              sender: '0x4584d2B4905087A100420AFfCe1b2d73fC69B8E4',
              nonce: '0x1',
              initCode: '0x',
              callData: '0x7064',
              callGasLimit: '0x58a83',
              verificationGasLimit: '0xe8c4',
              preVerificationGas: '0xc57c',
              maxFeePerGas: '0x87f0878c0',
              maxPriorityFeePerGas: '0x1dcd6500',
              paymasterAndData: '0x',
              signature: '0x',
            };

            await messenger.call(
              'KeyringController:signUserOperation',
              initialState.keyrings[0].accounts[0],
              userOp,
              executionContext,
            );

            expect(controller.signUserOperation).toHaveBeenCalledWith(
              initialState.keyrings[0].accounts[0],
              userOp,
              executionContext,
            );
          },
        );
      });
    });

    describe('getKeyringsByType', () => {
      it('should return correct keyring by type', async () => {
        vi.spyOn(
          KeyringController.prototype,
          'getKeyringsByType',
        ).mockReturnValue([
          {
            type: 'HD Key Tree',
            accounts: ['0x1234'],
          },
        ]);
        await withController(async ({ controller, messenger }) => {
          messenger.call('KeyringController:getKeyringsByType', 'HD Key Tree');

          expect(controller.getKeyringsByType).toHaveBeenCalledWith(
            'HD Key Tree',
          );
        });
      });
    });

    describe('getKeyringForAccount', () => {
      it('should return the keyring for the account', async () => {
        vi.spyOn(
          KeyringController.prototype,
          'getKeyringForAccount',
        ).mockResolvedValue({
          type: 'HD Key Tree',
          accounts: ['0x1234'],
        });
        await withController(async ({ controller, messenger }) => {
          await messenger.call('KeyringController:getKeyringForAccount', '0x0');

          expect(controller.getKeyringForAccount).toHaveBeenCalledWith('0x0');
        });
      });
    });

    describe('getAccounts', () => {
      it('should return all accounts', async () => {
        vi.spyOn(KeyringController.prototype, 'getAccounts').mockResolvedValue([
          '0x1234',
        ]);
        await withController(async ({ controller, messenger }) => {
          await messenger.call('KeyringController:getAccounts');

          expect(controller.getAccounts).toHaveBeenCalledWith();
        });
      });
    });

    describe('persistAllKeyrings', () => {
      it('should call persistAllKeyrings', async () => {
        vi.spyOn(
          KeyringController.prototype,
          'persistAllKeyrings',
        ).mockResolvedValue(true);
        await withController(async ({ controller, messenger }) => {
          await messenger.call('KeyringController:persistAllKeyrings');

          expect(controller.persistAllKeyrings).toHaveBeenCalledWith();
        });
      });
    });

    describe('withKeyring', () => {
      it('should call withKeyring', async () => {
        await withController(
          { keyringBuilders: [keyringBuilderFactory(MockKeyring)] },
          async ({ controller, messenger }) => {
            await controller.addNewKeyring(MockKeyring.type);

            const actionReturnValue = await messenger.call(
              'KeyringController:withKeyring',
              { type: MockKeyring.type },
              async ({ keyring }) => {
                expect(keyring.type).toBe(MockKeyring.type);
                return keyring.type;
              },
            );

            expect(actionReturnValue).toBe(MockKeyring.type);
          },
        );
      });
    });

    describe('withController', () => {
      it('should call withController', async () => {
        await withController(async ({ messenger }) => {
          const operation = vi.fn().mockResolvedValue('result');

          const actionReturnValue = await messenger.call(
            'KeyringController:withController',
            operation,
          );

          expect(operation).toHaveBeenCalledWith(
            expect.objectContaining({
              keyrings: expect.any(Array),
              addNewKeyring: expect.any(Function),
              removeKeyring: expect.any(Function),
            }),
          );
          expect(actionReturnValue).toBe('result');
        });
      });
    });

    describe('addNewKeyring', () => {
      it('should call addNewKeyring', async () => {
        const mockKeyringMetadata: KeyringMetadata = {
          id: 'mock-id',
          name: 'mock-keyring',
        };
        vi.spyOn(
          KeyringController.prototype,
          'addNewKeyring',
        ).mockImplementationOnce(async () => mockKeyringMetadata);

        await withController(
          { keyringBuilders: [keyringBuilderFactory(MockKeyring)] },
          async ({ controller, messenger }) => {
            const mockKeyringOptions = {};

            expect(
              await messenger.call(
                'KeyringController:addNewKeyring',
                MockKeyring.type,
                mockKeyringOptions,
              ),
            ).toStrictEqual(mockKeyringMetadata);

            expect(controller.addNewKeyring).toHaveBeenCalledWith(
              MockKeyring.type,
              mockKeyringOptions,
            );
          },
        );
      });
    });
  });

  describe('run conditions', () => {
    it('should not cause run conditions when called multiple times', async () => {
      await withController(async ({ controller, initialState }) => {
        await Promise.all([
          controller.submitPassword(password),
          controller.submitPassword(password),
          controller.submitPassword(password),
          controller.submitPassword(password),
        ]);

        expect(controller.state).toStrictEqual(initialState);
      });
    });

    it('should not cause run conditions when called multiple times in combination with persistAllKeyrings', async () => {
      await withController(async ({ controller, initialState }) => {
        await Promise.all([
          controller.submitPassword(password),
          controller.persistAllKeyrings(),
          controller.submitPassword(password),
          controller.persistAllKeyrings(),
        ]);

        expect(controller.state).toStrictEqual(initialState);
      });
    });

    it('should not cause a deadlock when subscribing to state changes', async () => {
      await withController(async ({ controller, initialState, messenger }) => {
        let callCount = 0;
        const noOp = async (): Promise<void> => {
          // No operation for subsequent calls
        };
        const persistAction = async (): Promise<void> => {
          await controller.persistAllKeyrings();
        };
        const actions: (() => Promise<void>)[] = [persistAction, noOp, noOp];
        const listener = vi.fn(async () => {
          callCount += 1;
          // Only execute persistAllKeyrings on the first call to prevent infinite loops
          const actionIndex = Math.min(callCount - 1, actions.length - 1);
          await actions[actionIndex]();
        });

        messenger.subscribe(
          'KeyringController:stateChange',
          // Cast to avoid misued-promise warning.
          listener as Mocked<() => void>,
        );

        await controller.submitPassword(password);

        expect(controller.state).toStrictEqual(initialState);
        expect(listener).toHaveBeenCalled();
      });
    });
  });

  describe('atomic operations', () => {
    describe('addNewKeyring', () => {
      it('should rollback the controller keyrings if the keyring creation fails', async () => {
        const mockAddress = '0x4584d2B4905087A100420AFfCe1b2d73fC69B8E4';
        stubKeyringClassWithAccount(MockKeyring, mockAddress);
        // Mocking the serialize method to throw an error will
        // halt the controller everytime it tries to persist the keyring,
        // making it impossible to update the vault
        vi.spyOn(MockKeyring.prototype, 'serialize').mockImplementation(
          async () => {
            throw new Error('You will never be able to persist me!');
          },
        );
        await withController(
          { keyringBuilders: [keyringBuilderFactory(MockKeyring)] },
          async ({ controller, initialState }) => {
            await expect(
              controller.addNewKeyring(MockKeyring.type),
            ).rejects.toThrow('You will never be able to persist me!');

            expect(controller.state).toStrictEqual(initialState);
            await expect(
              controller.exportAccount({ password }, mockAddress),
            ).rejects.toThrow(KeyringControllerErrorMessage.KeyringNotFound);
          },
        );
      });
    });
  });

  describe('targeted rollback', () => {
    /**
     * Parse the serialized keyrings contained in the given vault.
     *
     * @param vault - The vault string.
     * @returns The serialized keyrings persisted in the vault.
     */
    function parseVaultEntries(vault: string): SerializedKeyring[] {
      // No need for IV and salt here, just the plain decrypted data.
      const vaultObject = JSON.parse(vault) as { data: string };
      // The vault data contains a JSON string with a `value` property holding the serialized keyrings.
      const vaultEntries = JSON.parse(vaultObject.data) as {
        value: SerializedKeyring[];
      };
      return vaultEntries.value;
    }

    it('replaces only the operated keyring instance, keeping untouched keyring instances in place', async () => {
      await withController(async ({ controller }) => {
        const importedAccount = await controller.importAccountWithStrategy(
          AccountImportStrategy.privateKey,
          [privateKey],
        );
        const accountsBefore = await controller.getAccounts();

        const hdKeyring = controller.getKeyringsByType(
          KeyringTypes.hd,
        )[0] as EthKeyring;
        const simpleKeyring = controller.getKeyringsByType(
          KeyringTypes.simple,
        )[0] as EthKeyring;
        const hdDestroy = vi.fn();
        const simpleDestroy = vi.fn();
        (hdKeyring as { destroy?: () => void }).destroy = hdDestroy;
        (simpleKeyring as { destroy?: () => void }).destroy = simpleDestroy;

        await expect(
          controller.withKeyring(
            { type: KeyringTypes.hd },
            async ({ keyring }) => {
              await keyring.addAccounts(1);
              throw new Error('Oops');
            },
          ),
        ).rejects.toThrow('Oops');

        // The operated keyring is rebuilt from its snapshot state, while the
        // untouched keyring keeps its old instance and is not destroyed.
        expect(controller.getKeyringsByType(KeyringTypes.hd)).toHaveLength(1);
        expect(controller.getKeyringsByType(KeyringTypes.hd)[0]).not.toBe(
          hdKeyring,
        );
        expect(controller.getKeyringsByType(KeyringTypes.simple)[0]).toBe(
          simpleKeyring,
        );
        expect(hdDestroy).toHaveBeenCalledTimes(1);
        expect(simpleDestroy).not.toHaveBeenCalled();

        // References obtained before the failed operation keep working.
        expect(await controller.getKeyringForAccount(importedAccount)).toBe(
          simpleKeyring,
        );
        expect(await controller.getAccounts()).toStrictEqual(accountsBefore);
      });
    });

    it('destroys and drops keyrings created during a failed transaction', async () => {
      await withController(
        { keyringBuilders: [keyringBuilderFactory(MockKeyring)] },
        async ({ controller }) => {
          const destroy = vi.fn();

          await expect(
            controller.withKeyring(
              { type: MockKeyring.type },
              async ({ keyring }) => {
                (keyring as { destroy?: () => void }).destroy = destroy;
                throw new Error('Oops');
              },
              { createIfMissing: true },
            ),
          ).rejects.toThrow('Oops');

          expect(controller.getKeyringsByType(MockKeyring.type)).toHaveLength(
            0,
          );
          expect(destroy).toHaveBeenCalledTimes(1);
          expect(controller.state.keyrings).toHaveLength(1);
        },
      );
    });

    it('drops a keyring created during a failed transaction even if its destruction fails, preserving the original error', async () => {
      const consoleErrorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => undefined);
      try {
        await withController(
          { keyringBuilders: [keyringBuilderFactory(MockKeyring)] },
          async ({ controller }) => {
            await expect(
              controller.withKeyring(
                { type: MockKeyring.type },
                async ({ keyring }) => {
                  // The transaction creates the keyring, then fails; the
                  // created keyring's destruction fails too.
                  vi.spyOn(
                    keyring as { destroy?: () => Promise<void> },
                    'destroy',
                  ).mockRejectedValue(new Error('Cannot destroy'));
                  throw new Error('Oops');
                },
                { createIfMissing: true },
              ),
              // The destruction failure must not mask the transaction error.
            ).rejects.toThrow('Oops');

            // The created keyring is dropped anyway, and the destruction
            // failure is logged.
            expect(controller.getKeyringsByType(MockKeyring.type)).toHaveLength(
              0,
            );
            expect(consoleErrorSpy).toHaveBeenCalledWith(
              expect.objectContaining({ message: 'Cannot destroy' }),
            );
          },
        );
      } finally {
        consoleErrorSpy.mockRestore();
      }
    });

    it('destroys and drops a created keyring if the transaction setup fails', async () => {
      await withController(
        { keyringBuilders: [keyringBuilderFactory(MockKeyring)] },
        async ({ controller }) => {
          vi.spyOn(MockKeyring.prototype, 'getAccounts').mockRejectedValue(
            new Error('getAccounts failed'),
          );

          await expect(
            controller.withKeyring({ type: MockKeyring.type }, vi.fn(), {
              createIfMissing: true,
            }),
          ).rejects.toThrow('getAccounts failed');

          // The created keyring is destroyed and dropped: it is neither kept
          // in memory nor written to the vault by a later persist.
          expect(controller.getKeyringsByType(MockKeyring.type)).toHaveLength(
            0,
          );

          await controller.persistAllKeyrings();
          expect(controller.state.keyrings).toHaveLength(1);
          expect(controller.state.vault).toBeDefined();
          const vaultEntries = parseVaultEntries(
            controller.state.vault as string,
          );
          expect(vaultEntries).toHaveLength(1);
          expect(vaultEntries[0].type).toBe(KeyringTypes.hd);
        },
      );
    });

    it('recreates keyrings removed during a failed transaction, at their original position', async () => {
      await withController(async ({ controller, encryptor }) => {
        const importedAccount = await controller.importAccountWithStrategy(
          AccountImportStrategy.privateKey,
          [privateKey],
        );
        const accountsBefore = await controller.getAccounts();
        const hdKeyring = controller.getKeyringsByType(
          KeyringTypes.hd,
        )[0] as EthKeyring;
        const simpleKeyring = controller.getKeyringsByType(
          KeyringTypes.simple,
        )[0] as EthKeyring;
        const simpleKeyringId = controller.state.keyrings[1].metadata.id;

        vi.spyOn(encryptor, 'encryptWithKey').mockRejectedValue(
          new Error('Encryption failed'),
        );

        await expect(controller.removeAccount(importedAccount)).rejects.toThrow(
          'Encryption failed',
        );

        // The removed keyring is recreated at its original position, while the
        // untouched keyring keeps its old instance.
        await controller.withController(async (restrictedController) => {
          expect(restrictedController.keyrings).toHaveLength(2);
          expect(restrictedController.keyrings[0].keyring).toBe(hdKeyring);
          expect(restrictedController.keyrings[1].keyring).not.toBe(
            simpleKeyring,
          );
          expect(restrictedController.keyrings[1].keyring.type).toBe(
            KeyringTypes.simple,
          );
          expect(restrictedController.keyrings[1].metadata.id).toBe(
            simpleKeyringId,
          );
        });

        expect(await controller.getAccounts()).toStrictEqual(accountsBefore);
        expect(await controller.getKeyringForAccount(importedAccount)).not.toBe(
          simpleKeyring,
        );
      });
    });

    it('preserves keyring order and metadata when rebuilding the primary keyring in place', async () => {
      await withController(async ({ controller }) => {
        await controller.importAccountWithStrategy(
          AccountImportStrategy.privateKey,
          [privateKey],
        );
        const hdKeyring = controller.getKeyringsByType(KeyringTypes.hd)[0];
        const simpleKeyring = controller.getKeyringsByType(
          KeyringTypes.simple,
        )[0] as EthKeyring;
        const hdKeyringId = controller.state.keyrings[0].metadata.id;

        await expect(
          controller.withKeyring(
            { type: KeyringTypes.hd },
            async ({ keyring }) => {
              await keyring.addAccounts(1);
              throw new Error('Oops');
            },
          ),
        ).rejects.toThrow('Oops');

        await controller.withController(async (restrictedController) => {
          expect(restrictedController.keyrings).toHaveLength(2);
          expect(restrictedController.keyrings[0].keyring).not.toBe(hdKeyring);
          expect(restrictedController.keyrings[0].keyring.type).toBe(
            KeyringTypes.hd,
          );
          expect(restrictedController.keyrings[0].metadata.id).toBe(
            hdKeyringId,
          );
          expect(restrictedController.keyrings[1].keyring).toBe(simpleKeyring);
        });
      });
    });

    it('destroys the stale instance before recreating it, so a shared-SDK keyring survives a scoped rollback', async () => {
      sharedSdkToken = undefined;
      await withController(
        {
          skipVaultCreation: true,
          keyringBuilders: [keyringBuilderFactory(SharedSdkKeyring)],
          state: {
            vault: createVault([
              ...defaultKeyrings,
              {
                type: SharedSdkKeyring.type,
                data: { accounts: [SHARED_SDK_ACCOUNT_ADDRESS] },
                metadata: { id: 'shared-sdk-keyring', name: '' },
              },
            ]),
          },
        },
        async ({ controller }) => {
          await controller.submitPassword(password);
          const accountsBefore = await controller.getAccounts();

          await expect(
            controller.withKeyring(
              { type: SharedSdkKeyring.type },
              async ({ keyring }) => {
                await keyring.addAccounts(1);
                throw new Error('Oops');
              },
            ),
          ).rejects.toThrow('Oops');

          // The stale instance is destroyed before the replacement is
          // created, so the replacement's initialization does not fail
          // with `Init_AlreadyInitialized`: the mutated keyring is rebuilt
          // instead of being parked as unsupported and dropped.
          expect(
            controller.getKeyringsByType(SharedSdkKeyring.type),
          ).toHaveLength(1);
          expect(await controller.getAccounts()).toStrictEqual(accountsBefore);

          // The rebuilt instance holds the shared SDK: a follow-up
          // operation on it succeeds.
          await controller.withKeyring(
            { type: SharedSdkKeyring.type },
            async ({ keyring }) => {
              expect(await keyring.getAccounts()).toStrictEqual([
                SHARED_SDK_ACCOUNT_ADDRESS,
              ]);
            },
          );
        },
      );
    });

    it('destroys the stale instance before recreating it, so a shared-SDK keyring survives a whole-wallet rollback', async () => {
      sharedSdkToken = undefined;
      await withController(
        {
          skipVaultCreation: true,
          keyringBuilders: [keyringBuilderFactory(SharedSdkKeyring)],
          state: {
            vault: createVault([
              ...defaultKeyrings,
              {
                type: SharedSdkKeyring.type,
                data: { accounts: [SHARED_SDK_ACCOUNT_ADDRESS] },
                metadata: { id: 'shared-sdk-keyring', name: '' },
              },
            ]),
          },
        },
        async ({ controller }) => {
          await controller.submitPassword(password);
          const accountsBefore = await controller.getAccounts();

          await expect(
            controller.withController(async () => {
              const keyring = controller.getKeyringsByType(
                SharedSdkKeyring.type,
              )[0] as SharedSdkKeyring;
              await keyring.addAccounts(1);
              throw new Error('Oops');
            }),
          ).rejects.toThrow('Oops');

          // Same ordering requirement on the whole-wallet rollback path:
          // the mutated keyring is rebuilt from its snapshot, instead of
          // being parked as unsupported and dropped.
          expect(
            controller.getKeyringsByType(SharedSdkKeyring.type),
          ).toHaveLength(1);
          expect(await controller.getAccounts()).toStrictEqual(accountsBefore);
        },
      );
    });

    it('never exposes a partially reconciled keyrings list during a whole-wallet rollback', async () => {
      const FIRST_SHALLOW_ACCOUNT: Hex =
        '0x1f9840a85d5af5bf1d1762f925bdaddc4201f984';
      const SECOND_SHALLOW_ACCOUNT: Hex =
        '0x514910771af9ca656af840dff83e8264ecf986ca';
      const OTHER_SHALLOW_ACCOUNT: Hex =
        '0xc011a73ee8576fb34f7e44f44b8d8bdf3dd2bcf4';

      // What a lock-free reader observes while the rollback walk
      // recreates the mutated keyrings, through the deprecated direct
      // getter, which reads the live keyrings without any lock.
      const observedKeyringCounts: number[] = [];
      let lockFreeReader:
        | { getKeyringsByType: (type: string) => unknown[] }
        | undefined;

      /**
       * A shallow keyring that records how many keyrings the lock-free
       * reader sees whenever it is deserialized — including by the
       * rollback walk, which rebuilds keyrings from their snapshot.
       */
      class ObservingShallowKeyring extends MockShallowKeyring {
        override async deserialize(state: { accounts: Hex[] }): Promise<void> {
          const reader = lockFreeReader;
          if (reader) {
            observedKeyringCounts.push(
              reader.getKeyringsByType(KeyringTypes.hd).length +
                reader.getKeyringsByType(MockShallowKeyring.type).length,
            );
          }
          return await super.deserialize(state);
        }
      }

      await withController(
        {
          skipVaultCreation: true,
          keyringBuilders: [keyringBuilderFactory(ObservingShallowKeyring)],
          state: {
            vault: createVault([
              ...defaultKeyrings,
              {
                type: MockShallowKeyring.type,
                data: { accounts: [FIRST_SHALLOW_ACCOUNT] },
                metadata: { id: 'first-shallow', name: '' },
              },
              {
                type: MockShallowKeyring.type,
                data: { accounts: [SECOND_SHALLOW_ACCOUNT] },
                metadata: { id: 'second-shallow', name: '' },
              },
            ]),
          },
        },
        async ({ controller }) => {
          await controller.submitPassword(password);
          const accountsBefore = await controller.getAccounts();

          // The reader is attached after the unlock: the deprecated
          // direct getter refuses reads while the controller is locked
          // and being unlocked, and only the rollback walk matters here.
          lockFreeReader = controller;

          // The failed transaction mutates both shallow keyrings, so the
          // rollback rebuilds both, in walk order.
          await expect(
            controller.withController(async () => {
              const shallowKeyrings = controller.getKeyringsByType(
                MockShallowKeyring.type,
              ) as MockShallowKeyring[];
              await shallowKeyrings[0]?.addAccounts(1);
              shallowKeyrings[1]?.accounts.push(OTHER_SHALLOW_ACCOUNT);
              throw new Error('Oops');
            }),
          ).rejects.toThrow('Oops');

          // Both recreations were observed, and every read saw the full
          // pre-rollback list — never the partially reconciled one.
          expect(observedKeyringCounts).toStrictEqual([3, 3]);

          // The rollback still restored the session.
          expect(await controller.getAccounts()).toStrictEqual(accountsBefore);
          expect(
            controller.getKeyringsByType(MockShallowKeyring.type),
          ).toHaveLength(2);
        },
      );
    });

    it('destroys the instances created by the failed transaction before recreating, so a shared-SDK keyring survives a failed re-unlock', async () => {
      sharedSdkToken = undefined;
      await withController(
        {
          skipVaultCreation: true,
          keyringBuilders: [keyringBuilderFactory(SharedSdkKeyring)],
          state: {
            vault: createVault([
              {
                type: SharedSdkKeyring.type,
                data: { accounts: [SHARED_SDK_ACCOUNT_ADDRESS] },
                metadata: { id: 'shared-sdk-keyring', name: '' },
              },
              ...defaultKeyrings,
            ]),
          },
        },
        async ({ controller }) => {
          // Unlock: the shared-SDK keyring is live and holds the SDK.
          await controller.submitPassword(password);
          const accountsBefore = await controller.getAccounts();

          // The instances restored by the next unlock fail on their
          // second `getAccounts` read: the unlock fails after the
          // in-memory keyrings were already replaced by fresh instances,
          // which now hold the shared SDK.
          const getAccountsSpy = vi.spyOn(
            SharedSdkKeyring.prototype,
            'getAccounts',
          );
          getAccountsSpy.mockImplementation(
            buildGetAccountsFailingOnSecondRead(),
          );

          await expect(controller.submitPassword(password)).rejects.toThrow(
            'Second getAccounts read failed',
          );

          // The rollback destroyed the fresh instances — the transaction's
          // leftovers, holding the shared SDK — before recreating the
          // pre-transaction keyrings, releasing the SDK for the recreation
          // instead of letting it block the recreation and park the
          // keyring as unsupported.
          expect(
            controller.getKeyringsByType(SharedSdkKeyring.type),
          ).toHaveLength(1);
          expect(await controller.getAccounts()).toStrictEqual(accountsBefore);
        },
      );
    });

    it('resolves snapshots by identity, so a shared-SDK keyring sharing its id with another keyring survives a whole-wallet rollback', async () => {
      sharedSdkToken = undefined;
      await withController(
        {
          skipVaultCreation: true,
          keyringBuilders: [
            keyringBuilderFactory(SharedSdkKeyring),
            keyringBuilderFactory(MockShallowKeyring),
          ],
          state: {
            vault: createVault([
              ...defaultKeyrings,
              {
                type: SharedSdkKeyring.type,
                data: { accounts: [SHARED_SDK_ACCOUNT_ADDRESS] },
                // Shared with the keyring below, e.g. as restored from a
                // corrupted vault.
                metadata: { id: 'duplicate-id', name: '' },
              },
              {
                type: MockShallowKeyring.type,
                data: { accounts: [DUPLICATE_ID_SECOND_ACCOUNT] },
                metadata: { id: 'duplicate-id', name: '' },
              },
            ]),
          },
        },
        async ({ controller }) => {
          await controller.submitPassword(password);
          const accountsBefore = await controller.getAccounts();

          await expect(
            controller.withController(async () => {
              throw new Error('Oops');
            }),
          ).rejects.toThrow('Oops');

          // The snapshots resolve back to their keyrings by identity, so
          // both keyrings sharing their id are kept as they were. Matching
          // by id instead would drop the shared-SDK keyring from the walk
          // while it still holds the SDK, park it as unsupported when the
          // wrong-instance recreation fails, and lose its accounts.
          expect(
            controller.getKeyringsByType(SharedSdkKeyring.type),
          ).toHaveLength(1);
          expect(await controller.getAccounts()).toStrictEqual(accountsBefore);

          // The kept instance still holds the shared SDK: a follow-up
          // operation on it succeeds.
          await controller.withKeyring(
            { type: SharedSdkKeyring.type },
            async ({ keyring }) => {
              expect(await keyring.getAccounts()).toStrictEqual([
                SHARED_SDK_ACCOUNT_ADDRESS,
              ]);
            },
          );
        },
      );
    });

    it('keeps the instances of unchanged keyrings sharing their id with another keyring when a whole-wallet transaction fails', async () => {
      await withController(
        {
          skipVaultCreation: true,
          keyringBuilders: [keyringBuilderFactory(MockShallowKeyring)],
          state: {
            vault: createVault([
              ...defaultKeyrings,
              {
                type: MockShallowKeyring.type,
                data: { accounts: [DUPLICATE_ID_FIRST_ACCOUNT] },
                metadata: { id: 'duplicate-id', name: '' },
              },
              {
                type: MockShallowKeyring.type,
                data: { accounts: [DUPLICATE_ID_SECOND_ACCOUNT] },
                metadata: { id: 'duplicate-id', name: '' },
              },
            ]),
          },
        },
        async ({ controller }) => {
          await controller.submitPassword(password);
          const accountsBefore = await controller.getAccounts();

          const [firstKeyring, secondKeyring] = controller.getKeyringsByType(
            MockShallowKeyring.type,
          ) as MockShallowKeyring[];
          const firstDestroy = vi.fn();
          const secondDestroy = vi.fn();
          (firstKeyring as { destroy?: () => void }).destroy = firstDestroy;
          (secondKeyring as { destroy?: () => void }).destroy = secondDestroy;

          await expect(
            controller.withController(async () => {
              throw new Error('Oops');
            }),
          ).rejects.toThrow('Oops');

          // The transaction touched nothing: both keyrings keep their
          // instances and are not destroyed. Matching snapshots by id
          // instead would pair the first snapshot with the second
          // instance, rebuild both keyrings, and drop the first instance
          // without destroying it.
          expect(
            controller.getKeyringsByType(MockShallowKeyring.type),
          ).toHaveLength(2);
          expect(controller.getKeyringsByType(MockShallowKeyring.type)[0]).toBe(
            firstKeyring,
          );
          expect(controller.getKeyringsByType(MockShallowKeyring.type)[1]).toBe(
            secondKeyring,
          );
          expect(firstDestroy).not.toHaveBeenCalled();
          expect(secondDestroy).not.toHaveBeenCalled();
          expect(await controller.getAccounts()).toStrictEqual(accountsBefore);
        },
      );
    });

    it('rebuilds keyrings destroyed by a failed teardown instead of keeping dead instances', async () => {
      sharedSdkToken = undefined;
      await withController(
        {
          skipVaultCreation: true,
          keyringBuilders: [keyringBuilderFactory(SharedSdkKeyring)],
          state: {
            vault: createVault([
              ...defaultKeyrings,
              {
                type: SharedSdkKeyring.type,
                data: { accounts: [SHARED_SDK_ACCOUNT_ADDRESS] },
                metadata: { id: 'shared-sdk-keyring', name: '' },
              },
            ]),
          },
        },
        async ({ controller }) => {
          await controller.submitPassword(password);
          const hdKeyring = controller.getKeyringsByType(
            KeyringTypes.hd,
          )[0] as EthKeyring;
          const sharedKeyring = controller.getKeyringsByType(
            SharedSdkKeyring.type,
          )[0] as SharedSdkKeyring;

          // The teardown fails partway: the earlier keyrings are already
          // destroyed, and the failing destroy leaves the wallet unlocked.
          const destroy = sharedKeyring.destroy.bind(sharedKeyring);
          vi.spyOn(sharedKeyring, 'destroy').mockImplementation(
            async (): Promise<void> => {
              await destroy(); // The instance is disposed...
              throw new Error('Cannot destroy'); // ...but the teardown fails.
            },
          );

          // The destroy failure stays loud: the lock fails with it.
          await expect(controller.setLocked()).rejects.toThrow(
            'Cannot destroy',
          );
          expect(controller.isUnlocked()).toBe(true);

          // The keyrings destroyed by the teardown are not kept dead: the
          // rollback rebuilds them from their snapshots, and the rebuilt
          // instances hold the shared SDK.
          expect(controller.getKeyringsByType(KeyringTypes.hd)[0]).not.toBe(
            hdKeyring,
          );
          const rebuiltKeyring = controller.getKeyringsByType(
            SharedSdkKeyring.type,
          )[0] as SharedSdkKeyring;
          expect(rebuiltKeyring).not.toBe(sharedKeyring);
          expect(await rebuiltKeyring.getAccounts()).toStrictEqual([
            SHARED_SDK_ACCOUNT_ADDRESS,
          ]);
        },
      );
    });

    it('rebuilds the operated keyring on failure even when its serialized state is unchanged, resetting runtime-only state', async () => {
      await withController(
        {
          skipVaultCreation: true,
          keyringBuilders: [keyringBuilderFactory(RuntimeStateKeyring)],
          state: {
            vault: createVault([
              ...defaultKeyrings,
              {
                type: RuntimeStateKeyring.type,
                data: { accounts: [RUNTIME_STATE_ACCOUNT_ADDRESS] },
                metadata: { id: 'runtime-state-keyring', name: '' },
              },
            ]),
          },
        },
        async ({ controller }) => {
          await controller.submitPassword(password);

          await expect(
            controller.withKeyring(
              { type: RuntimeStateKeyring.type },
              async ({ keyring }) => {
                // The runtime-only state is dirtied without touching the
                // serialized state.
                await (keyring as RuntimeStateKeyring).dirtyRuntimeState();
                throw new Error('Oops');
              },
            ),
          ).rejects.toThrow('Oops');

          // The serialized state was unchanged, so a serialize-only
          // comparison would keep the stale instance and its dirty
          // runtime-only state. The operated keyring is always rebuilt
          // on failure instead.
          const keyring = controller.getKeyringsByType(
            RuntimeStateKeyring.type,
          )[0] as RuntimeStateKeyring;
          expect(keyring.runtimeState).toBe('clean');
        },
      );
    });

    it('detaches the operated keyring instance from mutations landing after a failed operation', async () => {
      await withController(
        {
          skipVaultCreation: true,
          keyringBuilders: [keyringBuilderFactory(RuntimeStateKeyring)],
          state: {
            vault: createVault([
              ...defaultKeyrings,
              {
                type: RuntimeStateKeyring.type,
                data: { accounts: [RUNTIME_STATE_ACCOUNT_ADDRESS] },
                metadata: { id: 'runtime-state-keyring', name: '' },
              },
            ]),
          },
        },
        async ({ controller }) => {
          await controller.submitPassword(password);

          await expect(
            controller.withKeyring(
              { type: RuntimeStateKeyring.type },
              async ({ keyring }) => {
                // Un-awaited work started by the failing operation,
                // landing after the rollback: a kept instance would
                // absorb it.
                // eslint-disable-next-line @typescript-eslint/no-floating-promises
                (async (): Promise<void> => {
                  await flushMicrotasks();
                  await (keyring as RuntimeStateKeyring).addAccounts(1);
                })();
                throw new Error('Oops');
              },
            ),
          ).rejects.toThrow('Oops');
          await flushMicrotasks();

          // The rebuilt instance is detached from the late mutation: the
          // registered keyring is left as it was before the operation,
          // and the mutation cannot leak into the next vault write.
          const keyring = controller.getKeyringsByType(
            RuntimeStateKeyring.type,
          )[0] as RuntimeStateKeyring;
          expect(await keyring.getAccounts()).toStrictEqual([
            RUNTIME_STATE_ACCOUNT_ADDRESS,
          ]);
          await controller.persistAllKeyrings();
          const vaultEntries = parseVaultEntries(
            controller.state.vault as string,
          );
          expect(vaultEntries).toHaveLength(2);
          expect(vaultEntries[1].data).toStrictEqual({
            accounts: [RUNTIME_STATE_ACCOUNT_ADDRESS],
          });
        },
      );
    });

    it('leaves unsupported keyrings untouched by the rollback', async () => {
      const consoleErrorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => undefined);
      try {
        await withController(
          {
            skipVaultCreation: true,
            state: {
              vault: createVault([
                ...defaultKeyrings,
                {
                  type: MockKeyring.type,
                  data: { foo: 'bar' },
                  metadata: { id: 'mock-keyring', name: '' },
                },
              ]),
            },
          },
          async ({ controller }) => {
            // The Mock keyring has no registered builder and is parked as
            // unsupported when unlocking.
            await controller.submitPassword(password);
            expect(controller.state.keyrings).toHaveLength(1);
            consoleErrorSpy.mockClear();

            await expect(
              controller.withKeyring(
                { type: KeyringTypes.hd },
                async ({ keyring }) => {
                  await keyring.addAccounts(1);
                  throw new Error('Oops');
                },
              ),
            ).rejects.toThrow('Oops');

            // The unsupported keyring is not restored again by the rollback,
            // and it is still tracked: the vault still contains its data.
            expect(consoleErrorSpy).not.toHaveBeenCalled();
            const vaultEntries = parseVaultEntries(
              controller.state.vault as string,
            );
            expect(vaultEntries).toHaveLength(2);
            expect(vaultEntries[1].type).toBe(MockKeyring.type);

            // It is still persisted after a subsequent successful operation:
            // the rollback must not drop it from the session, or the next
            // vault update would lose it permanently.
            await controller.addNewAccount();
            const updatedVaultEntries = parseVaultEntries(
              controller.state.vault as string,
            );
            expect(updatedVaultEntries).toHaveLength(2);
            expect(updatedVaultEntries[1].type).toBe(MockKeyring.type);
          },
        );
      } finally {
        consoleErrorSpy.mockRestore();
      }
    });

    it('restores unsupported keyrings wiped by a failed whole-wallet transaction', async () => {
      await withController(
        {
          skipVaultCreation: true,
          state: {
            vault: createVault([
              ...defaultKeyrings,
              {
                type: MockKeyring.type,
                data: { foo: 'bar' },
                metadata: { id: 'mock-keyring', name: '' },
              },
            ]),
          },
        },
        async ({ controller, encryptor }) => {
          // The Mock keyring has no registered builder and is parked as
          // unsupported when unlocking.
          await controller.submitPassword(password);
          expect(controller.state.keyrings).toHaveLength(1);

          const encryptSpy = vi
            .spyOn(encryptor, 'encryptWithKey')
            .mockRejectedValue(new Error('Encryption failed'));

          // The transaction clears every keyring (including the parked
          // unsupported one), then fails when the changes are persisted.
          await expect(
            controller.createNewVaultAndRestore('new password', uint8ArraySeed),
          ).rejects.toThrow('Encryption failed');

          // The keyrings are restored, including the unsupported one: a
          // subsequent successful persist keeps it in the vault, instead of
          // permanently dropping it.
          expect(controller.getKeyringsByType(KeyringTypes.hd)).toHaveLength(1);
          encryptSpy.mockRestore();
          await controller.addNewAccount();
          const vaultEntries = parseVaultEntries(
            controller.state.vault as string,
          );
          expect(vaultEntries).toHaveLength(2);
          expect(vaultEntries[1].type).toBe(MockKeyring.type);
        },
      );
    });

    it('parks keyrings as unsupported when their recreation fails, without failing the rollback', async () => {
      const consoleErrorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => undefined);
      try {
        await withController(async ({ controller, encryptor }) => {
          const importedAccount = await controller.importAccountWithStrategy(
            AccountImportStrategy.privateKey,
            [privateKey],
          );
          const hdKeyring = controller.getKeyringsByType(
            KeyringTypes.hd,
          )[0] as EthKeyring;

          // Make the rollback's recreation of the Simple keyring fail. The
          // no-argument constructor call must keep succeeding.
          const deserializeSpy = vi
            .spyOn(SimpleKeyring.prototype, 'deserialize')
            .mockImplementation(async (privateKeys: string[]) => {
              if (privateKeys.length > 0) {
                throw new Error('Cannot deserialize the keyring');
              }
            });
          const encryptSpy = vi
            .spyOn(encryptor, 'encryptWithKey')
            .mockRejectedValue(new Error('Encryption failed'));

          // The rollback itself does not fail: the original error is the one
          // thrown to the caller.
          await expect(
            controller.removeAccount(importedAccount),
          ).rejects.toThrow('Encryption failed');

          await controller.withController(async (restrictedController) => {
            expect(restrictedController.keyrings).toHaveLength(1);
            expect(restrictedController.keyrings[0].keyring).toBe(hdKeyring);
          });

          // The keyring that could not be recreated is parked as unsupported
          // and still persisted in the vault.
          consoleErrorSpy.mockClear();
          deserializeSpy.mockRestore();
          encryptSpy.mockRestore();
          await controller.addNewAccount();
          const vaultEntries = parseVaultEntries(
            controller.state.vault as string,
          );
          expect(vaultEntries).toHaveLength(2);
          expect(vaultEntries[1].type).toBe(KeyringTypes.simple);
        });
      } finally {
        consoleErrorSpy.mockRestore();
      }
    });

    it('parks a mutated keyring as unsupported when its rebuild fails, without failing the rollback', async () => {
      const consoleErrorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => undefined);
      try {
        await withController(async ({ controller }) => {
          // Make the rollback's rebuild of the mutated HD keyring fail.
          const deserializeSpy = vi
            .spyOn(HdKeyring.prototype, 'deserialize')
            .mockRejectedValue(new Error('Cannot deserialize the keyring'));

          await expect(
            controller.withKeyring(
              { type: KeyringTypes.hd },
              async ({ keyring }) => {
                await keyring.addAccounts(1);
                throw new Error('Oops');
              },
            ),
            // The rebuild failure must not replace the original error.
          ).rejects.toThrow('Oops');

          // The mutated keyring could not be rebuilt: it is parked as
          // unsupported and absent from the controller.
          expect(controller.getKeyringsByType(KeyringTypes.hd)).toHaveLength(0);
          expect(consoleErrorSpy).toHaveBeenCalledWith(
            expect.objectContaining({
              message: 'Cannot deserialize the keyring',
            }),
          );

          // It is still recoverable from the vault.
          deserializeSpy.mockRestore();
          await controller.setLocked();
          await controller.submitPassword(password);
          expect(controller.state.keyrings).toHaveLength(1);
        });
      } finally {
        consoleErrorSpy.mockRestore();
      }
    });

    it('rebuilds keyrings that can no longer be serialized', async () => {
      await withController(async ({ controller }) => {
        const accountsBefore = await controller.getAccounts();

        await expect(
          controller.withKeyring(
            { type: KeyringTypes.hd },
            async ({ keyring }) => {
              vi.spyOn(keyring, 'serialize').mockRejectedValue(
                new Error('Cannot serialize'),
              );
              throw new Error('Oops');
            },
          ),
        ).rejects.toThrow('Oops');

        // The keyring is treated as changed and rebuilt from its snapshot
        // state, even though it can no longer be serialized.
        expect(controller.getKeyringsByType(KeyringTypes.hd)).toHaveLength(1);
        expect(await controller.getAccounts()).toStrictEqual(accountsBefore);
      });
    });

    it('completes the rollback and preserves the original error if destroying a discarded keyring fails', async () => {
      const consoleErrorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => undefined);
      try {
        await withController(async ({ controller }) => {
          const importedAccount = await controller.importAccountWithStrategy(
            AccountImportStrategy.privateKey,
            [privateKey],
          );
          const accountsBefore = await controller.getAccounts();
          const simpleKeyring = controller.getKeyringsByType(
            KeyringTypes.simple,
          )[0] as EthKeyring;
          const destroy = vi
            .fn()
            .mockRejectedValue(new Error('Cannot destroy'));
          (
            simpleKeyring as {
              destroy?: () => Promise<void>;
            }
          ).destroy = destroy;

          await expect(
            controller.withKeyring(
              { type: KeyringTypes.simple },
              async ({ keyring }) => {
                keyring.removeAccount?.(importedAccount as Hex);
                throw new Error('Oops');
              },
            ),
            // The destruction failure must not replace the original error.
          ).rejects.toThrow('Oops');

          // The rollback completed despite the destruction failure.
          expect(await controller.getAccounts()).toStrictEqual(accountsBefore);
          expect(
            controller.getKeyringsByType(KeyringTypes.simple),
          ).toHaveLength(1);
          expect(consoleErrorSpy).toHaveBeenCalledWith(
            expect.objectContaining({ message: 'Cannot destroy' }),
          );
        });
      } finally {
        consoleErrorSpy.mockRestore();
      }
    });

    it('leaves no keyrings behind when unlocking fails', async () => {
      await withController(
        {
          skipVaultCreation: true,
          state: {
            vault: createVault(),
            // @ts-expect-error we want to force the controller to have an
            // encryption salt equal to the one in the vault
            encryptionSalt: SALT,
          },
        },
        async ({ controller }) => {
          await expect(
            controller.submitPassword('wrong password'),
          ).rejects.toThrow(DECRYPTION_ERROR);

          // A subsequent successful unlock restores the vault keyrings.
          await controller.submitPassword(password);
          expect(controller.state.keyrings).toHaveLength(1);
          expect(controller.getKeyringsByType(KeyringTypes.hd)).toHaveLength(1);
        },
      );
    });

    it('rolls back keyrings whose serialize() returns aliased state', async () => {
      await withController(
        { keyringBuilders: [keyringBuilderFactory(MockShallowKeyring)] },
        async ({ controller, initialState }) => {
          await controller.addNewKeyring(MockShallowKeyring.type);
          const [primaryAccount] = initialState.keyrings[0].accounts;

          // The operation mutates the shallow keyring through its in-memory
          // instance. Its `serialize()` returns the mutated internal array,
          // so the rollback snapshot must not alias it.
          await expect(
            controller.withController(async (restrictedController) => {
              await restrictedController.keyrings[1].keyring.addAccounts(1);
              throw new Error('Oops');
            }),
          ).rejects.toThrow('Oops');

          // The mutation is rolled back: the shallow keyring is rebuilt
          // empty.
          const shallowKeyrings = controller.getKeyringsByType(
            MockShallowKeyring.type,
          );
          expect(shallowKeyrings).toHaveLength(1);
          expect(
            await (shallowKeyrings[0] as EthKeyring).getAccounts(),
          ).toStrictEqual([]);
          expect(await controller.getAccounts()).toStrictEqual([
            primaryAccount,
          ]);
        },
      );
    });

    it('does not touch any keyring when only persistence fails', async () => {
      await withController(async ({ controller, encryptor }) => {
        await controller.importAccountWithStrategy(
          AccountImportStrategy.privateKey,
          [privateKey],
        );

        const hdKeyring = controller.getKeyringsByType(
          KeyringTypes.hd,
        )[0] as EthKeyring;
        const simpleKeyring = controller.getKeyringsByType(
          KeyringTypes.simple,
        )[0] as EthKeyring;
        const hdDestroy = vi.fn();
        const simpleDestroy = vi.fn();
        (hdKeyring as { destroy?: () => void }).destroy = hdDestroy;
        (simpleKeyring as { destroy?: () => void }).destroy = simpleDestroy;

        vi.spyOn(encryptor, 'encryptWithKey').mockRejectedValue(
          new Error('Encryption failed'),
        );

        await expect(controller.persistAllKeyrings()).rejects.toThrow(
          'Encryption failed',
        );

        expect(controller.getKeyringsByType(KeyringTypes.hd)[0]).toBe(
          hdKeyring,
        );
        expect(controller.getKeyringsByType(KeyringTypes.simple)[0]).toBe(
          simpleKeyring,
        );
        expect(hdDestroy).not.toHaveBeenCalled();
        expect(simpleDestroy).not.toHaveBeenCalled();
      });
    });
  });

  describe('scoped keyring transactions', () => {
    it('only serializes the operated keyring', async () => {
      await withController(async ({ controller }) => {
        await controller.importAccountWithStrategy(
          AccountImportStrategy.privateKey,
          [privateKey],
        );
        const simpleKeyring = controller.getKeyringsByType(
          KeyringTypes.simple,
        )[0] as EthKeyring;
        const serializeSpy = vi.spyOn(simpleKeyring, 'serialize');

        // Happy path, with no change to the operated keyring.
        await controller.withKeyring({ type: KeyringTypes.hd }, async () => {
          // No operation.
        });
        expect(serializeSpy).not.toHaveBeenCalled();

        // Error path, after mutating the operated keyring.
        serializeSpy.mockClear();
        await expect(
          controller.withKeyring(
            { type: KeyringTypes.hd },
            async ({ keyring }) => {
              await keyring.addAccounts(1);
              throw new Error('Oops');
            },
          ),
        ).rejects.toThrow('Oops');
        expect(serializeSpy).not.toHaveBeenCalled();
      });
    });

    it('does not update the vault when the operated keyring is unchanged', async () => {
      await withController(async ({ controller, messenger, initialState }) => {
        const mockStateChange = vi.fn();
        messenger.subscribe('KeyringController:stateChange', mockStateChange);

        await controller.withKeyring({ type: KeyringTypes.hd }, async () => {
          // No operation.
        });

        expect(mockStateChange).not.toHaveBeenCalled();
        expect(controller.state.vault).toBe(initialState.vault);
      });
    });

    it('makes no extra getAccounts calls for the operated keyring in a single-keyring wallet', async () => {
      await withController(async ({ controller }) => {
        const getAccountsSpy = vi.spyOn(HdKeyring.prototype, 'getAccounts');

        await controller.withKeyring({ type: KeyringTypes.hd }, async () => {
          // No operation.
        });

        expect(getAccountsSpy).not.toHaveBeenCalled();
      });
    });

    it('checks other keyrings for duplicate accounts when rolling back a scoped transaction', async () => {
      const SHALLOW_ACCOUNT: Hex = '0x1f9840a85d5af5bf1d1762f925bdaddc4201f984';

      await withController(
        {
          skipVaultCreation: true,
          keyringBuilders: [keyringBuilderFactory(MockShallowKeyring)],
          state: {
            vault: createVault([
              ...defaultKeyrings,
              {
                type: MockShallowKeyring.type,
                data: { accounts: [SHALLOW_ACCOUNT] },
                metadata: { id: 'shallow', name: '' },
              },
            ]),
          },
        },
        async ({ controller }) => {
          await controller.submitPassword(password);

          const hdGetAccounts = vi.spyOn(HdKeyring.prototype, 'getAccounts');
          hdGetAccounts.mockClear();

          await expect(
            controller.withKeyring(
              { type: MockShallowKeyring.type },
              async ({ keyring }) => {
                await keyring.addAccounts(1);
                throw new Error('Oops');
              },
            ),
          ).rejects.toThrow('Oops');

          // The restored keyring must not introduce duplicate accounts
          // with any of the keyrings that remain in the session.
          expect(hdGetAccounts).toHaveBeenCalledTimes(1);
          expect(await controller.getAccounts()).toContain(SHALLOW_ACCOUNT);
        },
      );
    });

    it('parks a scoped replacement that deserializes to a duplicate account', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const SHALLOW_ACCOUNT: Hex = '0x1f9840a85d5af5bf1d1762f925bdaddc4201f984';

      await withController(
        {
          skipVaultCreation: true,
          keyringBuilders: [keyringBuilderFactory(MockShallowKeyring)],
          state: {
            vault: createVault([
              ...defaultKeyrings,
              {
                type: MockShallowKeyring.type,
                data: { accounts: [SHALLOW_ACCOUNT] },
                metadata: { id: 'shallow', name: '' },
              },
            ]),
          },
        },
        async ({ controller }) => {
          await controller.submitPassword(password);
          const hdKeyring = controller.getKeyringsByType(
            KeyringTypes.hd,
          )[0] as HdKeyring;
          const hdAccounts = await hdKeyring.getAccounts();
          const vaultBefore = controller.state.vault;
          vi.spyOn(
            MockShallowKeyring.prototype,
            'deserialize',
          ).mockImplementationOnce(async function (this: MockShallowKeyring) {
            this.accounts = [...hdAccounts];
          });

          await expect(
            controller.withKeyring(
              { type: MockShallowKeyring.type },
              async () => {
                throw new Error('Operation cancelled');
              },
            ),
          ).rejects.toThrow('Operation cancelled');

          expect(
            controller.getKeyringsByType(MockShallowKeyring.type),
          ).toHaveLength(0);
          expect(await hdKeyring.getAccounts()).toStrictEqual(hdAccounts);
          expect(controller.state.vault).toBe(vaultBefore);
        },
      );
    });

    it('does not update the vault for an unchanged operated keyring that shares its id with another keyring', async () => {
      await withController(
        {
          skipVaultCreation: true,
          keyringBuilders: [keyringBuilderFactory(MockShallowKeyring)],
          state: {
            vault: createVault([
              ...defaultKeyrings,
              {
                type: MockShallowKeyring.type,
                data: { accounts: [DUPLICATE_ID_FIRST_ACCOUNT] },
                metadata: { id: 'duplicate-id', name: '' },
              },
              {
                type: MockShallowKeyring.type,
                data: { accounts: [DUPLICATE_ID_SECOND_ACCOUNT] },
                metadata: { id: 'duplicate-id', name: '' },
              },
            ]),
          },
        },
        async ({ controller, messenger, initialState }) => {
          await controller.submitPassword(password);
          const mockStateChange = vi.fn();
          messenger.subscribe('KeyringController:stateChange', mockStateChange);

          // The operated keyring is the second of the two keyrings sharing
          // their id, selected by its own account.
          await controller.withKeyring(
            { address: DUPLICATE_ID_SECOND_ACCOUNT },
            async () => {
              // No operation.
            },
          );

          // The change detection compares the operated keyring against its
          // own snapshot, by identity: another keyring sharing its id must
          // not make the unchanged operated keyring look changed.
          expect(mockStateChange).not.toHaveBeenCalled();
          expect(controller.state.vault).toBe(initialState.vault);
        },
      );
    });

    it('recreates the operated keyring at its original position when it was drained and persistence fails', async () => {
      await withController(async ({ controller, encryptor }) => {
        const importedAccount = await controller.importAccountWithStrategy(
          AccountImportStrategy.privateKey,
          [privateKey],
        );
        const hdKeyring = controller.getKeyringsByType(
          KeyringTypes.hd,
        )[0] as EthKeyring;
        const simpleKeyringId = controller.state.keyrings[1].metadata.id;
        vi.spyOn(encryptor, 'encryptWithKey').mockRejectedValue(
          new Error('Encryption failed'),
        );

        // The operation drains the Simple keyring, the cleanup removes it,
        // and then persistence fails.
        await expect(
          controller.withKeyring(
            { type: KeyringTypes.simple },
            async ({ keyring }) => {
              keyring.removeAccount?.(importedAccount as Hex);
            },
          ),
        ).rejects.toThrow('Encryption failed');

        await controller.withController(async (restrictedController) => {
          expect(restrictedController.keyrings).toHaveLength(2);
          expect(restrictedController.keyrings[0].keyring).toBe(hdKeyring);
          expect(restrictedController.keyrings[1].keyring.type).toBe(
            KeyringTypes.simple,
          );
          expect(restrictedController.keyrings[1].metadata.id).toBe(
            simpleKeyringId,
          );
        });
        expect(
          await controller.getKeyringForAccount(importedAccount),
        ).toBeDefined();
      });
    });

    it('does not roll back changes made to other keyrings through direct references', async () => {
      await withController(async ({ controller, initialState }) => {
        const importedAccount = await controller.importAccountWithStrategy(
          AccountImportStrategy.privateKey,
          [privateKey],
        );
        const [primaryAccount] = initialState.keyrings[0].accounts;
        // A reference to the Simple keyring obtained through the deprecated
        // direct-access API, outside the transaction's scope.
        const simpleKeyring = controller.getKeyringsByType(
          KeyringTypes.simple,
        )[0] as EthKeyring;

        await expect(
          controller.withKeyring(
            { type: KeyringTypes.hd },
            async ({ keyring }) => {
              await keyring.addAccounts(1);
              // Per the `withKeyring` callback contract, this rogue mutation
              // is neither persisted nor rolled back.
              simpleKeyring.removeAccount?.(importedAccount as Hex);
              throw new Error('Oops');
            },
          ),
        ).rejects.toThrow('Oops');

        // The operated keyring is restored, the out-of-scope keyring is not.
        // (The controller state is not refreshed by a rollback, so the
        // keyrings in memory are inspected directly.)
        expect(await simpleKeyring.getAccounts()).toStrictEqual([]);
        expect(controller.getKeyringsByType(KeyringTypes.simple)[0]).toBe(
          simpleKeyring,
        );
        const hdKeyringAfter = controller.getKeyringsByType(
          KeyringTypes.hd,
        )[0] as EthKeyring;
        expect(await hdKeyringAfter.getAccounts()).toStrictEqual([
          primaryAccount,
        ]);
      });
    });

    it('treats an unserializable operated keyring as changed after a successful operation', async () => {
      await withController(async ({ controller }) => {
        const accountsBefore = await controller.getAccounts();

        await expect(
          controller.withKeyring(
            { type: KeyringTypes.hd },
            async ({ keyring }) => {
              vi.spyOn(keyring, 'serialize').mockRejectedValue(
                new Error('Cannot serialize'),
              );
            },
          ),
          // The keyring cannot be persisted in this state, so the operation
          // fails and the keyring is rebuilt from its snapshot state.
        ).rejects.toThrow('Cannot serialize');

        expect(controller.getKeyringsByType(KeyringTypes.hd)).toHaveLength(1);
        expect(await controller.getAccounts()).toStrictEqual(accountsBefore);
      });
    });

    it('does not auto-remove the primary keyring when the operation drains it', async () => {
      await withController(async ({ controller, initialState }) => {
        await controller.importAccountWithStrategy(
          AccountImportStrategy.privateKey,
          [privateKey],
        );
        const [primaryAccount] = initialState.keyrings[0].accounts;

        await controller.withKeyring(
          { type: KeyringTypes.hd },
          async ({ keyring }) => {
            keyring.removeAccount?.(primaryAccount as Hex);
          },
        );

        // The primary keyring is kept (empty), and the change is persisted.
        expect(controller.getKeyringsByType(KeyringTypes.hd)).toHaveLength(1);
        expect(controller.state.keyrings).toHaveLength(2);
        expect(controller.state.keyrings[0].accounts).toStrictEqual([]);
      });
    });

    it('fails the transaction and restores the drained keyring if its destruction fails', async () => {
      await withController(async ({ controller }) => {
        const importedAccount = await controller.importAccountWithStrategy(
          AccountImportStrategy.privateKey,
          [privateKey],
        );
        const simpleKeyring = controller.getKeyringsByType(
          KeyringTypes.simple,
        )[0] as EthKeyring;
        const destroy = vi.fn().mockRejectedValue(new Error('Cannot destroy'));
        (
          simpleKeyring as {
            destroy?: () => Promise<void>;
          }
        ).destroy = destroy;

        // The operation drains the Simple keyring; the cleanup removes it,
        // but its destruction fails.
        await expect(
          controller.withKeyring(
            { type: KeyringTypes.simple },
            async ({ keyring }) => {
              keyring.removeAccount?.(importedAccount as Hex);
            },
          ),
        ).rejects.toThrow('Cannot destroy');

        // The drained keyring is restored at its original position, rebuilt
        // from its snapshot.
        const simpleKeyrings = controller.getKeyringsByType(
          KeyringTypes.simple,
        );
        expect(simpleKeyrings).toHaveLength(1);
        expect(simpleKeyrings[0]).not.toBe(simpleKeyring);
        expect(
          await controller.getKeyringForAccount(importedAccount),
        ).toBeDefined();
      });
    });

    it('drops the operated keyring created and drained by the same transaction when its destruction fails, preserving the original error', async () => {
      await withController(async ({ controller }) => {
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const accountsBefore = await controller.getAccounts();
        const destroy = vi.fn().mockRejectedValue(new Error('Cannot destroy'));

        await expect(
          controller.withKeyring(
            { type: KeyringTypes.simple },
            async ({ keyring }) => {
              (
                keyring as {
                  destroy?: () => Promise<void>;
                }
              ).destroy = destroy;
              const [account] = await keyring.getAccounts();
              keyring.removeAccount?.(account);
            },
            { createIfMissing: true, createWithData: [privateKey] },
          ),
          // The operation creates the Simple keyring and drains it: the
          // cleanup removes it, but its destruction fails, so the
          // transaction fails and rolls the created keyring back — a
          // no-op for the already removed entry.
        ).rejects.toThrow('Cannot destroy');

        expect(destroy).toHaveBeenCalledTimes(1);
        // The session is left as it was before the call: the created,
        // drained keyring is dropped.
        expect(controller.getKeyringsByType(KeyringTypes.simple)).toHaveLength(
          0,
        );
        expect(await controller.getAccounts()).toStrictEqual(accountsBefore);
      });
    });

    it('drops the operated keyring created and drained by the same transaction, without updating the vault', async () => {
      await withController(
        async ({ controller, encryptor, messenger, initialState }) => {
          const accountsBefore = await controller.getAccounts();
          const mockStateChange = vi.fn();
          messenger.subscribe('KeyringController:stateChange', mockStateChange);
          // The encryptor fails: a no-op transaction must not consult it.
          const encryptSpy = vi
            .spyOn(encryptor, 'encryptWithKey')
            .mockRejectedValue(new Error('Encryption failed'));

          // The operation creates the Simple keyring and drains it: the
          // cleanup removes it, and nothing is left to persist.
          await controller.withKeyring(
            { type: KeyringTypes.simple },
            async ({ keyring }) => {
              const [account] = await keyring.getAccounts();
              keyring.removeAccount?.(account);
            },
            { createIfMissing: true, createWithData: [privateKey] },
          );

          // The session is left as it was before the call: no vault write
          // is attempted (the broken encryptor is never consulted), no
          // state change is emitted, and the drained keyring stays
          // dropped.
          expect(encryptSpy).not.toHaveBeenCalled();
          expect(mockStateChange).not.toHaveBeenCalled();
          expect(controller.state.vault).toBe(initialState.vault);
          expect(
            controller.getKeyringsByType(KeyringTypes.simple),
          ).toHaveLength(0);
          expect(await controller.getAccounts()).toStrictEqual(accountsBefore);
        },
      );
    });

    it('parks the drained operated keyring as unsupported when its recreation fails', async () => {
      const consoleErrorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => undefined);
      try {
        await withController(async ({ controller, encryptor }) => {
          const importedAccount = await controller.importAccountWithStrategy(
            AccountImportStrategy.privateKey,
            [privateKey],
          );

          // Make the rollback's recreation of the Simple keyring fail. The
          // no-argument constructor call must keep succeeding.
          const deserializeSpy = vi
            .spyOn(SimpleKeyring.prototype, 'deserialize')
            .mockImplementation(async (privateKeys: string[]) => {
              if (privateKeys.length > 0) {
                throw new Error('Cannot deserialize the keyring');
              }
            });
          vi.spyOn(encryptor, 'encryptWithKey').mockRejectedValue(
            new Error('Encryption failed'),
          );

          // The operation drains the Simple keyring, the cleanup removes it,
          // persistence fails, and the rollback cannot recreate it.
          await expect(
            controller.withKeyring(
              { type: KeyringTypes.simple },
              async ({ keyring }) => {
                keyring.removeAccount?.(importedAccount as Hex);
              },
            ),
          ).rejects.toThrow('Encryption failed');

          expect(
            controller.getKeyringsByType(KeyringTypes.simple),
          ).toHaveLength(0);
          expect(consoleErrorSpy).toHaveBeenCalledWith(
            expect.objectContaining({
              message: 'Cannot deserialize the keyring',
            }),
          );
          deserializeSpy.mockRestore();
        });
      } finally {
        consoleErrorSpy.mockRestore();
      }
    });

    it('rebuilds the operated V2 keyring in place when the operation throws', async () => {
      await withController(async ({ controller, initialState }) => {
        const hdKeyring = controller.getKeyringsByType(KeyringTypes.hd)[0];

        await expect(
          controller.withKeyringV2(
            { type: KeyringType.Hd },
            async ({ keyring }) => {
              const [account] = await keyring.getAccounts();
              await keyring.deleteAccount(account.id);
              throw new Error('Oops');
            },
          ),
        ).rejects.toThrow('Oops');

        expect(controller.getKeyringsByType(KeyringTypes.hd)).toHaveLength(1);
        expect(controller.getKeyringsByType(KeyringTypes.hd)[0]).not.toBe(
          hdKeyring,
        );
        expect(await controller.getAccounts()).toStrictEqual(
          initialState.keyrings[0].accounts,
        );
      });
    });
  });

  describe('metadata', () => {
    it('includes expected state in debug snapshots', async () => {
      await withController(
        // Skip vault creation and use static vault to get deterministic state snapshot
        { skipVaultCreation: true, state: { vault: createVault() } },
        ({ controller }) => {
          expect(
            deriveStateFromMetadata(
              controller.state,
              controller.metadata,
              'includeInDebugSnapshot',
            ),
          ).toMatchInlineSnapshot(`
            {
              "isUnlocked": false,
            }
          `);
        },
      );
    });

    it('includes expected state in state logs', async () => {
      await withController(
        // Skip vault creation and use static vault to get deterministic state snapshot
        { skipVaultCreation: true, state: { vault: createVault() } },
        ({ controller }) => {
          expect(
            deriveStateFromMetadata(
              controller.state,
              controller.metadata,
              'includeInStateLogs',
            ),
          ).toMatchInlineSnapshot(`
            {
              "isUnlocked": false,
              "keyrings": [],
            }
          `);
        },
      );
    });

    it('persists expected state', async () => {
      await withController(
        // Skip vault creation and use static vault to get deterministic state snapshot
        { skipVaultCreation: true, state: { vault: createVault() } },
        ({ controller }) => {
          expect(
            deriveStateFromMetadata(
              controller.state,
              controller.metadata,
              'persist',
            ),
          ).toMatchInlineSnapshot(`
            {
              "vault": "{"data":"{\\"tag\\":{\\"key\\":{\\"password\\":\\"password123\\",\\"salt\\":\\"salt\\"},\\"iv\\":\\"iv\\"},\\"value\\":[{\\"type\\":\\"HD Key Tree\\",\\"data\\":{\\"mnemonic\\":[119,97,114,114,105,111,114,32,108,97,110,103,117,97,103,101,32,106,111,107,101,32,98,111,110,117,115,32,117,110,102,97,105,114,32,97,114,116,105,115,116,32,107,97,110,103,97,114,111,111,32,99,105,114,99,108,101,32,101,120,112,97,110,100,32,104,111,112,101,32,109,105,100,100,108,101,32,103,97,117,103,101],\\"numberOfAccounts\\":1,\\"hdPath\\":\\"m/44'/60'/0'/0\\"},\\"metadata\\":{\\"id\\":\\"01JXEFM7DAX2VJ0YFR4ESNY3GQ\\",\\"name\\":\\"\\"}}]}","iv":"iv","salt":"salt"}",
            }
          `);
        },
      );
    });

    it('exposes expected state to UI', async () => {
      await withController(
        // Skip vault creation and use static vault to get deterministic state snapshot
        { skipVaultCreation: true, state: { vault: createVault() } },
        ({ controller }) => {
          expect(
            deriveStateFromMetadata(
              controller.state,
              controller.metadata,
              'usedInUi',
            ),
          ).toMatchInlineSnapshot(`
            {
              "isUnlocked": false,
              "keyrings": [],
            }
          `);
        },
      );
    });
  });

  describe('KeyringControllerError', () => {
    describe('error features', () => {
      it('should support error codes', () => {
        const error = new KeyringControllerError('Test error', {
          code: 'TEST_CODE',
        });

        expect(error.code).toBe('TEST_CODE');
        expect(error.message).toBe('Test error');
        expect(error.name).toBe('KeyringControllerError');
      });

      it('should support additional data', () => {
        const error = new KeyringControllerError('Test error', {
          context: { key: 'value', number: 42 },
        });

        expect(error.context).toStrictEqual({ key: 'value', number: 42 });
      });

      it('should support error chaining with cause', () => {
        const originalError = new Error('Original error');
        const error = new KeyringControllerError('Wrapped error', {
          cause: originalError,
        });

        expect(error.cause).toBe(originalError);
        expect(error.originalError).toBe(originalError);
      });

      it('should support backward compatibility with Error as second param', () => {
        const originalError = new Error('Original error');
        const error = new KeyringControllerError(
          'Wrapped error',
          originalError,
        );

        expect(error.cause).toBe(originalError);
        expect(error.originalError).toBe(originalError);
      });

      it('should serialize to JSON correctly', () => {
        const originalError = new Error('Original error');
        const error = new KeyringControllerError('Test error', {
          code: 'TEST_CODE',
          context: { key: 'value' },
          cause: originalError,
        });

        const json = error.toJSON();

        expect(json.name).toBe('KeyringControllerError');
        expect(json.message).toBe('Test error');
        expect(json.code).toBe('TEST_CODE');
        expect(json.context).toStrictEqual({ key: 'value' });
        expect(json.cause).toStrictEqual({
          name: 'Error',
          message: 'Original error',
          stack: originalError.stack,
        });
      });

      it('should serialize to JSON without cause if not present', () => {
        const error = new KeyringControllerError('Test error', {
          code: 'TEST_CODE',
        });

        const json = error.toJSON();

        expect(json.cause).toBeUndefined();
      });

      it('should convert to string with code', () => {
        const error = new KeyringControllerError('Test error', {
          code: 'TEST_CODE',
        });

        const str = error.toString();

        expect(str).toContain('KeyringControllerError');
        expect(str).toContain('Test error');
        expect(str).toContain('[TEST_CODE]');
      });

      it('should convert to string with cause', () => {
        const originalError = new Error('Original error');
        const error = new KeyringControllerError('Test error', {
          cause: originalError,
        });

        const str = error.toString();

        expect(str).toContain('KeyringControllerError: Test error');
        expect(str).toContain('Caused by: Error: Original error');
      });

      it('should convert to string with both code and cause', () => {
        const originalError = new Error('Original error');
        const error = new KeyringControllerError('Test error', {
          code: 'TEST_CODE',
          cause: originalError,
        });

        const str = error.toString();

        expect(str).toContain('KeyringControllerError: Test error');
        expect(str).toContain('[TEST_CODE]');
        expect(str).toContain('Caused by: Error: Original error');
      });
    });
  });

  describe('error handling', () => {
    describe('when hardware wallet throws custom error', () => {
      it('should preserve hardware wallet error in originalError property', async () => {
        const mockHardwareKeyringBuilder = keyringBuilderFactory(
          MockHardwareKeyring as unknown as KeyringClass,
        );

        await withController(
          {
            keyringBuilders: [mockHardwareKeyringBuilder],
          },
          async ({ controller }) => {
            // Add the hardware keyring
            await controller.addNewKeyring('Mock Hardware');
            // Get all accounts - the hardware wallet should be the second keyring
            const allAccounts = await controller.getAccounts();
            // Use the hardware wallet address (last one added)
            const hardwareAddress = allAccounts[allAccounts.length - 1];

            const typedData = {
              types: {
                EIP712Domain: [
                  { name: 'name', type: 'string' },
                  { name: 'version', type: 'string' },
                ],
                Message: [{ name: 'content', type: 'string' }],
              },
              primaryType: 'Message',
              domain: {
                name: 'Test',
                version: '1',
              },
              message: {
                content: 'Hello!',
              },
            };

            await expect(
              controller.signTypedMessage(
                { data: JSON.stringify(typedData), from: hardwareAddress },
                SignTypedDataVersion.V4,
              ),
            ).rejects.toThrow(KeyringControllerError);

            // Verify the error details by catching it explicitly
            let caughtError: unknown;
            try {
              await controller.signTypedMessage(
                { data: JSON.stringify(typedData), from: hardwareAddress },
                SignTypedDataVersion.V4,
              );
            } catch (error) {
              caughtError = error;
            }

            // Verify the error is a KeyringControllerError (wrapped by signTypedMessage)
            expect(caughtError).toBeInstanceOf(KeyringControllerError);

            const keyringError = caughtError as KeyringControllerError;

            // Verify the error message contains information about the hardware wallet error
            expect(keyringError.message).toContain(
              'Keyring Controller signTypedMessage',
            );
            expect(keyringError.message).toContain('HardwareWalletError');
            expect(keyringError.message).toContain(
              'User rejected the request on hardware device',
            );

            // Verify the original hardware wallet error is preserved in originalError
            expect(keyringError.cause).toBeInstanceOf(HardwareWalletError);
            expect(keyringError.cause?.message).toBe(
              'User rejected the request on hardware device',
            );
            expect(keyringError.cause?.name).toBe('HardwareWalletError');
            expect((keyringError.cause as HardwareWalletError).code).toBe(
              'USER_REJECTED',
            );
          },
        );
      });
    });
  });
});

describe('KeyringController atomic keyring support', () => {
  it('adds an account through an atomic update without deadlocking', async () => {
    await withController(
      {
        keyringBuilders: [
          buildFakeAtomicKeyringBuilder(createFakeRemoteService()),
        ],
      },
      async ({ controller }) => {
        await controller.addNewKeyring(ATOMIC_TEST_KEYRING_TYPE);
        const [keyring] = controller.getKeyringsByType(
          ATOMIC_TEST_KEYRING_TYPE,
        ) as FakeAtomicKeyring[];
        vi.spyOn(keyring, 'addAccounts').mockImplementation(async () => {
          await keyring.promote();
          return [FAKE_ATOMIC_ACCOUNT_ADDRESS];
        });

        expect(await controller.addNewAccountForKeyring(keyring)).toBe(
          FAKE_ATOMIC_ACCOUNT_ADDRESS.toLowerCase(),
        );
        expect(
          controller.state.keyrings.flatMap(({ accounts }) => accounts),
        ).toContain(FAKE_ATOMIC_ACCOUNT_ADDRESS.toLowerCase());
      },
    );
  });

  it("returns each concurrent atomic addition's own normalized address", async () => {
    await withController(
      {
        keyringBuilders: [
          buildFakeAtomicKeyringBuilder(createFakeRemoteService()),
        ],
      },
      async ({ controller }) => {
        await controller.addNewKeyring(ATOMIC_TEST_KEYRING_TYPE);
        const [keyring] = controller.getKeyringsByType(
          ATOMIC_TEST_KEYRING_TYPE,
        ) as FakeAtomicKeyring[];
        const addresses: Hex[] = [
          FAKE_ATOMIC_ACCOUNT_ADDRESS,
          '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        ];
        const accounts: Hex[] = [];
        const secondStarted = createDeferred<void>();
        const firstCommitted = createDeferred<void>();
        const bothCommitted = createDeferred<void>();
        vi.spyOn(keyring, 'getAccounts').mockImplementation(async () => [
          ...accounts,
        ]);
        vi.spyOn(keyring, 'addAccounts')
          .mockImplementationOnce(async () => {
            await secondStarted.promise;
            await keyring.commit(() => {
              accounts.push(addresses[0]);
            });
            firstCommitted.resolve();
            await bothCommitted.promise;
            return [addresses[0]];
          })
          .mockImplementationOnce(async () => {
            secondStarted.resolve();
            // Model the keyring's write lock: mutations run sequentially.
            await firstCommitted.promise;
            await keyring.commit(() => {
              accounts.push(addresses[1]);
            });
            bothCommitted.resolve();
            return [addresses[1]];
          });

        const results = await Promise.all([
          controller.addNewAccountForKeyring(keyring),
          controller.addNewAccountForKeyring(keyring),
        ]);

        expect(results).toStrictEqual(
          addresses.map((address) => address.toLowerCase()),
        );
      },
    );
  });

  it('removes an account through an atomic update and destroys its empty keyring', async () => {
    await withController(
      {
        keyringBuilders: [
          buildFakeAtomicKeyringBuilder(createFakeRemoteService()),
        ],
      },
      async ({ controller, messenger }) => {
        await controller.addNewKeyring(ATOMIC_TEST_KEYRING_TYPE);
        const [keyring] = controller.getKeyringsByType(
          ATOMIC_TEST_KEYRING_TYPE,
        ) as FakeAtomicKeyring[];
        await keyring.promote();
        const destroy = vi.fn();
        Object.assign(keyring, {
          removeAccount: async () => {
            await keyring.stage();
          },
          destroy,
        });
        const accountRemoved = vi.fn();
        messenger.subscribe('KeyringController:accountRemoved', accountRemoved);

        await controller.removeAccount(FAKE_ATOMIC_ACCOUNT_ADDRESS);

        expect(
          controller.getKeyringsByType(ATOMIC_TEST_KEYRING_TYPE),
        ).toStrictEqual([]);
        expect(destroy).toHaveBeenCalledTimes(1);
        expect(accountRemoved).toHaveBeenCalledWith(
          FAKE_ATOMIC_ACCOUNT_ADDRESS,
        );
      },
    );
  });

  it('destroys an empty atomic keyring exactly once after concurrent removals', async () => {
    await withController(
      {
        keyringBuilders: [
          buildFakeAtomicKeyringBuilder(createFakeRemoteService()),
        ],
      },
      async ({ controller, messenger }) => {
        await controller.addNewKeyring(ATOMIC_TEST_KEYRING_TYPE);
        const [keyring] = controller.getKeyringsByType(
          ATOMIC_TEST_KEYRING_TYPE,
        ) as FakeAtomicKeyring[];
        const addresses: Hex[] = [
          FAKE_ATOMIC_ACCOUNT_ADDRESS,
          '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        ];
        let accounts = [...addresses];
        vi.spyOn(keyring, 'getAccounts').mockImplementation(async () => [
          ...accounts,
        ]);
        const secondStarted = createDeferred<void>();
        const firstCommitted = createDeferred<void>();
        const bothCommitted = createDeferred<void>();
        const removeAccount = vi
          .fn()
          .mockImplementationOnce(async (address: Hex) => {
            await secondStarted.promise;
            await keyring.commit(() => {
              accounts = accounts.filter((account) => account !== address);
            });
            firstCommitted.resolve();
            await bothCommitted.promise;
          })
          .mockImplementationOnce(async (address: Hex) => {
            secondStarted.resolve();
            // Model the keyring's write lock: mutations run sequentially.
            await firstCommitted.promise;
            await keyring.commit(() => {
              accounts = accounts.filter((account) => account !== address);
            });
            bothCommitted.resolve();
          });
        const destroy = vi.fn();
        Object.assign(keyring, { removeAccount, destroy });
        const accountRemoved = vi.fn();
        messenger.subscribe('KeyringController:accountRemoved', accountRemoved);

        await Promise.all(
          addresses.map(
            async (address) => await controller.removeAccount(address),
          ),
        );

        expect(accounts).toStrictEqual([]);
        expect(
          controller.getKeyringsByType(ATOMIC_TEST_KEYRING_TYPE),
        ).toStrictEqual([]);
        expect(destroy).toHaveBeenCalledTimes(1);
        expect(accountRemoved).toHaveBeenCalledTimes(2);
        expect(accountRemoved).toHaveBeenCalledWith(addresses[0]);
        expect(accountRemoved).toHaveBeenCalledWith(addresses[1]);
      },
    );
  });

  it('dispatches operations on atomic keyrings without holding the controller lock', async () => {
    const remote = createFakeRemoteService();
    const ceremonyGate = createDeferred<void>();

    await withController(
      { keyringBuilders: [buildFakeAtomicKeyringBuilder(remote)] },
      async ({ controller }) => {
        await controller.addNewKeyring(ATOMIC_TEST_KEYRING_TYPE);
        vi.mocked(lockLogger).mockClear();
        vi.mocked(projectLogger).mockClear();
        const fake = controller.getKeyringsByType(
          ATOMIC_TEST_KEYRING_TYPE,
        )[0] as FakeAtomicKeyring;

        expect(isAtomicKeyring(fake)).toBe(true);
        expect(
          controller.getKeyringsByType(ATOMIC_TEST_KEYRING_TYPE),
        ).toHaveLength(1);

        // Pause the ceremony while the keyring holds its own write lock.
        remote.performCeremony.mockImplementation(async () => {
          await ceremonyGate.promise;
        });

        const operation = controller.withKeyring(
          { type: ATOMIC_TEST_KEYRING_TYPE },
          async ({ keyring }) => {
            await (keyring as FakeAtomicKeyring).createAccount();
          },
        );

        // Other controller operations can finish while the ceremony waits.
        await controller.withController(async () => {
          expect(fake.state.status).toBe('uninitialized');
        });

        expect(projectLogger).toHaveBeenCalledWith(
          'Atomic keyring operation started (outside controller lock)',
          {
            id: expect.any(Number),
            operation: 'withKeyring',
            keyring: {
              type: ATOMIC_TEST_KEYRING_TYPE,
              kind: 'v1',
              id: controller.state.keyrings.find(
                ({ type }) => type === ATOMIC_TEST_KEYRING_TYPE,
              )?.metadata.id,
            },
          },
        );
        expect(projectLogger).toHaveBeenCalledTimes(1);
        expect(lockLogger).toHaveBeenCalledWith(
          'Locked operation finished',
          expect.objectContaining({
            operation: 'withKeyring',
            success: true,
            keyring: {
              type: ATOMIC_TEST_KEYRING_TYPE,
              kind: 'v1',
              id: expect.any(String),
            },
          }),
        );
        expect(lockLogger).not.toHaveBeenCalledWith(
          'Lock requested',
          expect.objectContaining({ operation: 'atomicUpdate' }),
        );

        ceremonyGate.resolve();
        await operation;

        expect(fake.state.status).toBe('ready');
        expect(lockLogger).toHaveBeenCalledWith(
          'Locked operation finished',
          expect.objectContaining({
            operation: 'atomicUpdate',
            keyring: {
              type: ATOMIC_TEST_KEYRING_TYPE,
              kind: 'commit',
              id: expect.any(String),
            },
          }),
        );
        expect(projectLogger).toHaveBeenLastCalledWith(
          'Atomic keyring operation finished (outside controller lock)',
          expect.objectContaining({
            operation: 'withKeyring',
            durationMs: expect.any(Number),
            success: true,
          }),
        );
        expect(
          vi
            .mocked(lockLogger)
            .mock.calls.filter(([message]) => message === 'Lock acquired')
            .filter(
              ([, details]) =>
                (details as { operation: string }).operation === 'atomicUpdate',
            ),
        ).toHaveLength(2);
      },
    );
  });

  it('keeps updates committed by a failed operation, and recovers on the next operation', async () => {
    const remote = createFakeRemoteService();

    await withController(
      { keyringBuilders: [buildFakeAtomicKeyringBuilder(remote)] },
      async ({ controller }) => {
        await controller.addNewKeyring(ATOMIC_TEST_KEYRING_TYPE);
        const fake = controller.getKeyringsByType(
          ATOMIC_TEST_KEYRING_TYPE,
        )[0] as FakeAtomicKeyring;

        expect(fake.init).toHaveBeenCalledTimes(1);

        remote.activate.mockRejectedValueOnce(new Error('activation failed'));

        await expect(
          controller.withKeyring(
            { type: ATOMIC_TEST_KEYRING_TYPE },
            async ({ keyring }) => {
              await (keyring as FakeAtomicKeyring).createAccount();
            },
          ),
        ).rejects.toThrow('activation failed');

        expect(projectLogger).toHaveBeenLastCalledWith(
          'Atomic keyring operation finished (outside controller lock)',
          expect.objectContaining({
            success: false,
            durationMs: expect.any(Number),
          }),
        );

        // The failed operation does not roll back the committed checkpoint.
        expect(fake.state.status).toBe('staged');

        // Restore the checkpoint and verify that the new instance can update.
        await controller.setLocked();
        await controller.submitPassword(password);

        const restoredFake = controller.getKeyringsByType(
          ATOMIC_TEST_KEYRING_TYPE,
        )[0] as FakeAtomicKeyring;

        expect(restoredFake).not.toBe(fake);
        expect(restoredFake.state.status).toBe('staged');
        expect(restoredFake.init).toHaveBeenCalledTimes(1);

        // Recovery resumes from the checkpoint without repeating the ceremony.
        await controller.withKeyring(
          { type: ATOMIC_TEST_KEYRING_TYPE },
          async ({ keyring }) => {
            await (keyring as FakeAtomicKeyring).recover();
          },
        );

        expect(restoredFake.state.status).toBe('ready');
        expect(remote.performCeremony).toHaveBeenCalledTimes(1);
        expect(remote.activate).toHaveBeenCalledTimes(2);
      },
    );
  });

  it('persists an identical atomic update after a failed vault write', async () => {
    const remote = createFakeRemoteService();

    await withController(
      { keyringBuilders: [buildFakeAtomicKeyringBuilder(remote)] },
      async ({ controller, encryptor }) => {
        await controller.addNewKeyring(ATOMIC_TEST_KEYRING_TYPE);
        const fake = controller.getKeyringsByType(
          ATOMIC_TEST_KEYRING_TYPE,
        )[0] as FakeAtomicKeyring;
        const { vault } = controller.state;
        const encryptSpy = vi
          .spyOn(encryptor, 'encryptWithKey')
          .mockRejectedValueOnce(new Error('vault write failed'));

        await expect(fake.stage()).rejects.toThrow('vault write failed');
        expect(fake.state.status).toBe('staged');
        expect(controller.state.vault).toBe(vault);

        // The retry assigns the same state, but must still persist it.
        await fake.stage();
        expect(encryptSpy).toHaveBeenCalledTimes(2);

        await controller.setLocked();
        await controller.submitPassword(password);

        const restored = controller.getKeyringsByType(
          ATOMIC_TEST_KEYRING_TYPE,
        )[0] as FakeAtomicKeyring;
        expect(restored.state.status).toBe('staged');
      },
    );
  });

  it('persists an identical atomic update after an action mutates and throws', async () => {
    const remote = createFakeRemoteService();

    await withController(
      { keyringBuilders: [buildFakeAtomicKeyringBuilder(remote)] },
      async ({ controller, encryptor }) => {
        await controller.addNewKeyring(ATOMIC_TEST_KEYRING_TYPE);
        const fake = controller.getKeyringsByType(
          ATOMIC_TEST_KEYRING_TYPE,
        )[0] as FakeAtomicKeyring;
        const { vault } = controller.state;
        const encryptSpy = vi.spyOn(encryptor, 'encryptWithKey');

        await expect(
          fake.commit(() => {
            fake.state.status = 'staged';
            throw new Error('action failed');
          }),
        ).rejects.toThrow('action failed');
        expect(fake.state.status).toBe('staged');
        expect(controller.state.vault).toBe(vault);
        expect(encryptSpy).not.toHaveBeenCalled();

        await fake.stage();
        expect(encryptSpy).toHaveBeenCalledTimes(1);

        await controller.setLocked();
        await controller.submitPassword(password);

        const restored = controller.getKeyringsByType(
          ATOMIC_TEST_KEYRING_TYPE,
        )[0] as FakeAtomicKeyring;
        expect(restored.state.status).toBe('staged');
      },
    );
  });

  it('persists a successful atomic update even when its action does nothing', async () => {
    const remote = createFakeRemoteService();

    await withController(
      { keyringBuilders: [buildFakeAtomicKeyringBuilder(remote)] },
      async ({ controller, encryptor }) => {
        await controller.addNewKeyring(ATOMIC_TEST_KEYRING_TYPE);
        const fake = controller.getKeyringsByType(
          ATOMIC_TEST_KEYRING_TYPE,
        )[0] as FakeAtomicKeyring;
        const encryptSpy = vi.spyOn(encryptor, 'encryptWithKey');

        await fake.commit(() => undefined);

        expect(encryptSpy).toHaveBeenCalledTimes(1);
      },
    );
  });

  it('cleans up an atomic keyring when its registration cannot be persisted', async () => {
    const remote = createFakeRemoteService();
    const destroy = vi.fn(async (): Promise<void> => undefined);
    const builder: KeyringBuilder = Object.assign(
      ({ update }: KeyringBuilderContext) =>
        Object.assign(new FakeAtomicKeyring({ updater: update, remote }), {
          destroy,
        }),
      { type: ATOMIC_TEST_KEYRING_TYPE, atomic: true as const },
    );

    await withController(
      { keyringBuilders: [builder] },
      async ({ controller, encryptor }) => {
        const { vault } = controller.state;
        const operation = vi.fn();
        vi.spyOn(encryptor, 'encryptWithKey').mockRejectedValueOnce(
          new Error('registration failed'),
        );

        await expect(
          controller.withKeyring(
            { type: ATOMIC_TEST_KEYRING_TYPE },
            operation,
            { createIfMissing: true },
          ),
        ).rejects.toThrow('registration failed');

        expect(operation).not.toHaveBeenCalled();
        expect(
          controller.getKeyringsByType(ATOMIC_TEST_KEYRING_TYPE),
        ).toStrictEqual([]);
        expect(destroy).toHaveBeenCalledTimes(1);
        expect(controller.state.vault).toBe(vault);

        expect(await controller.persistAllKeyrings()).toBe(true);
      },
    );
  });

  it('persists the registration of a transaction-created atomic keyring, then dispatches its operation unlocked', async () => {
    const remote = createFakeRemoteService();

    await withController(
      { keyringBuilders: [buildFakeAtomicKeyringBuilder(remote)] },
      async ({ controller }) => {
        await controller.withKeyring(
          { type: ATOMIC_TEST_KEYRING_TYPE },
          async ({ keyring }) => {
            expect(isAtomicKeyring(keyring)).toBe(true);
            await (keyring as FakeAtomicKeyring).createAccount();
          },
          { createIfMissing: true },
        );

        const fake = controller.getKeyringsByType(
          ATOMIC_TEST_KEYRING_TYPE,
        )[0] as FakeAtomicKeyring;

        // Both updates completed; they would deadlock under the controller lock.
        expect(fake.state.status).toBe('ready');
        expect(
          controller.getKeyringsByType(ATOMIC_TEST_KEYRING_TYPE),
        ).toHaveLength(1);
      },
    );
  });

  it('throws when a builder declares atomic but does not produce an atomic keyring', async () => {
    const lyingBuilder: KeyringBuilder = Object.assign(
      () => new MockKeyring(),
      { type: 'Lying Atomic Keyring', atomic: true as const },
    );

    await withController(
      { keyringBuilders: [lyingBuilder] },
      async ({ controller }) => {
        await expect(
          controller.addNewKeyring('Lying Atomic Keyring'),
        ).rejects.toThrow(
          KeyringControllerErrorMessage.AtomicKeyringBuilderMismatch,
        );
      },
    );
  });

  it('calls legacy builders with no arguments', async () => {
    const legacyBuilder = buildKeyringBuilderWithSpy(HdKeyring);

    await withController(
      { keyringBuilders: [legacyBuilder] },
      async ({ controller }) => {
        await controller.addNewKeyring(KeyringTypes.hd);

        expect(legacyBuilder).toHaveBeenCalledWith();
      },
    );
  });

  it('locks immediately without waiting for in-flight atomic operations, and rejects their pending updates', async () => {
    const remote = createFakeRemoteService();
    const ceremonyGate = createDeferred<void>();

    await withController(
      { keyringBuilders: [buildFakeAtomicKeyringBuilder(remote)] },
      async ({ controller }) => {
        await controller.addNewKeyring(ATOMIC_TEST_KEYRING_TYPE);
        const fake = controller.getKeyringsByType(
          ATOMIC_TEST_KEYRING_TYPE,
        )[0] as FakeAtomicKeyring;

        remote.performCeremony.mockImplementation(async () => {
          await ceremonyGate.promise;
        });

        const operation = controller.withKeyring(
          { type: ATOMIC_TEST_KEYRING_TYPE },
          async ({ keyring }) => {
            await (keyring as FakeAtomicKeyring).createAccount();
          },
        );

        // Locking does not wait for the in-flight operation to complete.
        await controller.setLocked();
        expect(fake.state.status).toBe('uninitialized');

        // The detached keyring cannot commit when its ceremony resumes.
        ceremonyGate.resolve();
        await expect(operation).rejects.toThrow(
          KeyringControllerErrorMessage.AtomicUpdateKeyringDetached,
        );

        // No checkpoint was committed, so the restored keyring starts over.
        await controller.submitPassword(password);

        await controller.withKeyring(
          { type: ATOMIC_TEST_KEYRING_TYPE },
          async ({ keyring }) => {
            await (keyring as FakeAtomicKeyring).createAccount();
          },
        );

        const restoredFake = controller.getKeyringsByType(
          ATOMIC_TEST_KEYRING_TYPE,
        )[0] as FakeAtomicKeyring;

        expect(restoredFake.state.status).toBe('ready');
        expect(remote.performCeremony).toHaveBeenCalledTimes(2);
      },
    );
  });

  it('lets an atomic update queued behind a locked operation proceed once it completes', async () => {
    const remote = createFakeRemoteService();
    const operationGate = createDeferred<void>();

    await withController(
      { keyringBuilders: [buildFakeAtomicKeyringBuilder(remote)] },
      async ({ controller }) => {
        await controller.addNewKeyring(ATOMIC_TEST_KEYRING_TYPE);
        const fake = controller.getKeyringsByType(
          ATOMIC_TEST_KEYRING_TYPE,
        )[0] as FakeAtomicKeyring;

        const lockedOperation = controller.withController(async () => {
          await operationGate.promise;
        });

        let updateResolved = false;
        const stagedUpdate = fake.stage().then(() => {
          updateResolved = true;
        });
        await flushMicrotasks();

        // The update waits for the controller lock without failing.
        expect(updateResolved).toBe(false);
        expect(fake.state.status).toBe('uninitialized');

        operationGate.resolve();
        await lockedOperation;
        await stagedUpdate;

        expect(fake.state.status).toBe('staged');
      },
    );
  });

  it('keeps the atomic keyring instance when a normal keyring operation fails', async () => {
    const remote = createFakeRemoteService();
    const ceremonyGate = createDeferred<void>();

    await withController(
      { keyringBuilders: [buildFakeAtomicKeyringBuilder(remote)] },
      async ({ controller }) => {
        await controller.addNewKeyring(ATOMIC_TEST_KEYRING_TYPE);
        const fake = controller.getKeyringsByType(
          ATOMIC_TEST_KEYRING_TYPE,
        )[0] as FakeAtomicKeyring;

        remote.performCeremony.mockImplementation(async () => {
          await ceremonyGate.promise;
        });

        const operation = controller.withKeyring(
          { type: ATOMIC_TEST_KEYRING_TYPE },
          async ({ keyring }) => {
            await (keyring as FakeAtomicKeyring).createAccount();
          },
        );

        // Fail another keyring's operation while the ceremony is in flight.
        await expect(
          controller.withKeyring({ type: KeyringTypes.hd }, async () => {
            throw new Error('boom');
          }),
        ).rejects.toThrow('boom');

        // Scoped rollback preserves the atomic instance and its operation.
        expect(controller.getKeyringsByType(ATOMIC_TEST_KEYRING_TYPE)[0]).toBe(
          fake,
        );

        ceremonyGate.resolve();
        await operation;

        expect(fake.state.status).toBe('ready');
        expect(controller.getKeyringsByType(ATOMIC_TEST_KEYRING_TYPE)[0]).toBe(
          fake,
        );
      },
    );
  });

  it('throws when an atomic keyring without a KeyringV2 adapter is selected by withKeyringV2', async () => {
    const remote = createFakeRemoteService();

    await withController(
      { keyringBuilders: [buildFakeAtomicKeyringBuilder(remote)] },
      async ({ controller }) => {
        // The keyring is invisible to type-based V2 selection (it has no V2
        // adapter), so it is selected by id.
        const { id } = await controller.addNewKeyring(ATOMIC_TEST_KEYRING_TYPE);

        await expect(
          controller.withKeyringV2({ id }, async () => undefined),
        ).rejects.toThrow(KeyringControllerErrorMessage.KeyringV2NotSupported);
      },
    );
  });

  it('dispatches operations on atomic keyrings without holding the controller lock, via withKeyringV2', async () => {
    const remote = createFakeRemoteService();

    // The adapter uses an arbitrary V2 type; select the keyring by id.
    const fakeV2Builder: KeyringV2Builder = Object.assign(
      (keyring: Keyring) => ({
        type: KeyringType.Money,
        capabilities: { scopes: [] },
        serialize: async () => await keyring.serialize(),
        deserialize: async (state: Json) => await keyring.deserialize(state),
        getAccounts: async () => [],
        getAccount: async (): Promise<never> => {
          throw new Error('FakeAtomicKeyringV2 - getAccount is not supported');
        },
        createAccounts: async () => [],
        deleteAccount: async () => undefined,
        submitRequest: async (): Promise<never> => {
          throw new Error(
            'FakeAtomicKeyringV2 - submitRequest is not supported',
          );
        },
      }),
      { type: ATOMIC_TEST_KEYRING_TYPE },
    );

    await withController(
      {
        keyringBuilders: [buildFakeAtomicKeyringBuilder(remote)],
        keyringV2Builders: [fakeV2Builder],
      },
      async ({ controller }) => {
        const { id } = await controller.addNewKeyring(ATOMIC_TEST_KEYRING_TYPE);
        const fake = controller.getKeyringsByType(
          ATOMIC_TEST_KEYRING_TYPE,
        )[0] as FakeAtomicKeyring;

        await controller.withKeyringV2({ id }, async () => {
          // This would deadlock if the operation held the controller lock.
          await fake.stage();
        });

        expect(fake.state.status).toBe('staged');
      },
    );
  });

  it('does not write the vault when an update does not change the serialized state', async () => {
    const remote = createFakeRemoteService();

    await withController(
      { keyringBuilders: [buildFakeAtomicKeyringBuilder(remote)] },
      async ({ controller }) => {
        await controller.addNewKeyring(ATOMIC_TEST_KEYRING_TYPE);
        const fake = controller.getKeyringsByType(
          ATOMIC_TEST_KEYRING_TYPE,
        )[0] as FakeAtomicKeyring;

        await fake.stage();
        const { vault } = controller.state;

        await fake.commit(async () => undefined);
        expect(controller.state.vault).toBe(vault);

        // A state-changing update writes the vault.
        await fake.promote();
        expect(controller.state.vault).not.toBe(vault);
      },
    );
  });
});

type WithControllerCallback<ReturnValue> = ({
  controller,
  initialState,
  encryptor,
  messenger,
}: {
  controller: KeyringController;
  encryptor: MockEncryptor;
  initialState: KeyringControllerState;
  messenger: RootMessenger;
}) => Promise<ReturnValue> | ReturnValue;

type WithControllerOptions = Partial<KeyringControllerOptions> & {
  skipVaultCreation?: boolean;
};

type WithControllerArgs<ReturnValue> =
  | [WithControllerCallback<ReturnValue>]
  | [WithControllerOptions, WithControllerCallback<ReturnValue>];

/**
 * Stub the `getAccounts` and `addAccounts` methods of the given keyring class to return the given
 * account.
 *
 * @param keyringClass - The keyring class to stub.
 * @param account - The account to return.
 */
function stubKeyringClassWithAccount(
  keyringClass: KeyringClass,
  account: string,
): void {
  vi.spyOn(keyringClass.prototype, 'getAccounts').mockResolvedValue([account]);
  vi.spyOn(keyringClass.prototype, 'addAccounts').mockResolvedValue([account]);
}

/**
 * Build a root messenger.
 *
 * @returns The root messenger.
 */
function buildRootMessenger(): RootMessenger {
  return new Messenger({ namespace: MOCK_ANY_NAMESPACE });
}

/**
 * Build a messenger for the keyring controller.
 *
 * @param messenger - An optional root messenger to use as the base for the
 * controller messenger
 * @returns The keyring controller restricted messenger.
 */
function buildKeyringControllerMessenger(
  messenger = buildRootMessenger(),
): Messenger<
  'KeyringController',
  KeyringControllerActions,
  KeyringControllerEvents,
  typeof messenger
> {
  return new Messenger<
    'KeyringController',
    KeyringControllerActions,
    KeyringControllerEvents,
    typeof messenger
  >({ namespace: 'KeyringController', parent: messenger });
}

/**
 * Builds a controller based on the given options and creates a new vault
 * and keychain, then calls the given function with that controller.
 *
 * @param args - Either a function, or an options bag + a function. The options
 * bag is equivalent to the options that KeyringController takes;
 * the function will be called with the built controller, along with its
 * preferences, encryptor and initial state.
 * @returns Whatever the callback returns.
 */
async function withController<ReturnValue>(
  ...args: WithControllerArgs<ReturnValue>
): Promise<ReturnValue> {
  const [{ ...rest }, fn] = args.length === 2 ? args : [{}, args[0]];
  const encryptor = new MockEncryptor();
  const messenger = buildRootMessenger();
  const keyringControllerMessenger = buildKeyringControllerMessenger(messenger);
  const controller = new KeyringController({
    encryptor: encryptor.asEncryptor(),
    messenger: keyringControllerMessenger,
    ...rest,
  });
  if (!rest.skipVaultCreation) {
    await controller.createNewVaultAndKeychain(password);
  }
  return await fn({
    controller,
    encryptor,
    initialState: controller.state,
    messenger,
  });
}

/**
 * Construct a keyring builder with a spy.
 *
 * @param KeyringConstructor - The constructor to use for building the keyring.
 * @returns A keyring builder that uses `vi.fn()` to spy on invocations.
 */
function buildKeyringBuilderWithSpy(KeyringConstructor: KeyringClass): {
  (): EthKeyring;
  type: string;
} {
  const keyringBuilderWithSpy: { (): EthKeyring; type?: string } = vi
    .fn()
    .mockImplementation((...args) => new KeyringConstructor(...args));
  keyringBuilderWithSpy.type = KeyringConstructor.type;
  // Not sure why TypeScript isn't smart enough to infer that `type` is set here.
  return keyringBuilderWithSpy as { (): EthKeyring; type: string };
}
