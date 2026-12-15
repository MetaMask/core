import type { AnalyticsTrackingEvent } from '@metamask/analytics-controller';
import { keccak256AndHexify, SomeError } from '@metamask/auth-network-utils';
import { deriveStateFromMetadata } from '@metamask/base-controller';
import type {
  EncryptionKey,
  KeyDerivationOptions,
} from '@metamask/browser-passworder';
import {
  encrypt,
  decrypt,
  decryptWithDetail,
  encryptWithDetail,
  decryptWithKey as decryptWithKeyBrowserPassworder,
  importKey as importKeyBrowserPassworder,
  exportKey as exportKeyBrowserPassworder,
  generateSalt as generateSaltBrowserPassworder,
  keyFromPassword as keyFromPasswordBrowserPassworder,
  encryptWithKey as encryptWithKeyBrowserPassworder,
} from '@metamask/browser-passworder';
import {
  DefaultEncryptionResult,
  Encryptor,
} from '@metamask/keyring-controller';
import {
  EncAccountDataType,
  TOPRFError,
  TOPRFErrorCode,
  ToprfSecureBackup,
} from '@metamask/toprf-secure-backup';
import type {
  FetchAuthPubKeyResult,
  FetchedSecretDataItem,
  SEC1EncodedPublicKey,
  ChangeEncryptionKeyResult,
  KeyPair,
  RecoverEncryptionKeyResult,
} from '@metamask/toprf-secure-backup';
import {
  base64ToBytes,
  bigIntToHex,
  bytesToBase64,
  bytesToString,
  stringToBytes,
} from '@metamask/utils';
import { gcm } from '@noble/ciphers/aes';
import { utf8ToBytes } from '@noble/ciphers/utils';
import { managedNonce } from '@noble/ciphers/webcrypto';
import { Mutex } from 'async-mutex';
import type { webcrypto } from 'node:crypto';
import type { Mock, MockInstance } from 'vitest';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RootMessenger } from '../tests/__fixtures__/mockMessenger.js';
import { mockSeedlessOnboardingMessenger } from '../tests/__fixtures__/mockMessenger.js';
import {
  handleMockSecretDataGet,
  handleMockSecretDataAdd,
  handleMockCommitment,
  handleMockAuthenticate,
} from '../tests/__fixtures__/topfClient.js';
import {
  authConnection,
  authConnectionId,
  accessToken,
  createMockToprfEncryptor,
  getMockInitialControllerState,
  groupedAuthConnectionId,
  idTokens,
  MOCK_AUTH_PUB_KEY,
  MOCK_KEYRING_ID,
  MOCK_NODE_AUTH_TOKENS,
  MOCK_SEED_PHRASE,
  mockcreateLocalKey,
  mockCreateToprfKeyAndBackupSeedPhrase,
  metadataAccessToken,
  refreshToken,
  revokeToken,
  userId,
  withController,
} from '../tests/controller-helpers.js';
import { deriveTestEnvelopeKeys } from '../tests/mocks/envelopeKeys.js';
import {
  createMockSecretDataGetResponse,
  MULTIPLE_MOCK_SECRET_METADATA,
} from '../tests/mocks/toprf.js';
import { createMockJWTToken } from '../tests/mocks/utils.js';
import MockVaultEncryptor from '../tests/mocks/vaultEncryptor.js';
import {
  SeedlessIdentityMismatchEventName,
  SeedlessIdentityMismatchReason,
  SeedlessIdentityMismatchSource,
  SeedlessOnboardingControllerErrorMessage,
  SeedlessOnboardingMigrationVersion,
  PrimarySrpRepairStatus,
  SeedlessPrimarySrpMismatchEventName,
  AuthConnection,
  SecretType,
  SeedlessOnboardingOperation,
  SeedlessOnboardingCheckpoint,
  PasswordSyncInstruction,
} from './constants.js';
import { serializeControlRecord } from './envelope/envelope-keys.js';
import { EnvelopeStore } from './envelope/EnvelopeStore.js';
import { SecretMetadata } from './SecretMetadata.js';
import {
  SeedlessOnboardingController,
  getInitialSeedlessOnboardingControllerStateWithDefaults,
} from './SeedlessOnboardingController.js';
import type { SeedlessOnboardingControllerState } from './types.js';
import { RecoveryError, SeedlessOnboardingError } from './utils/errors.js';

const socialLoginEmail = 'user-test@gmail.com';

const MOCK_KEYRING_ENCRYPTION_KEY = 'mock-keyring-encryption-key';
const STRING_MOCK_PRIVATE_KEY = '0xdeadbeef';
const MOCK_PRIVATE_KEY = stringToBytes(STRING_MOCK_PRIVATE_KEY);

const MOCK_AUTH_PUB_KEY_OUTDATED =
  'Ao2sa8imX7SD4KE4fJLoJ/iBufmaBxSFygG1qUhW2qAb';

/**
 * Get the default vault encryptor for the Seedless Onboarding Controller.
 *
 * By default, we'll use the encryption utilities from `@metamask/browser-passworder`.
 *
 * @returns The default vault encryptor for the Seedless Onboarding Controller.
 */
function getDefaultSeedlessOnboardingVaultEncryptor(): Encryptor<
  EncryptionKey | webcrypto.CryptoKey,
  KeyDerivationOptions,
  DefaultEncryptionResult<KeyDerivationOptions>
> {
  return {
    encrypt,
    encryptWithDetail,
    decrypt,
    decryptWithDetail,
    decryptWithKey: decryptWithKeyBrowserPassworder,
    importKey: importKeyBrowserPassworder,
    exportKey: exportKeyBrowserPassworder,
    generateSalt: generateSaltBrowserPassworder,
    keyFromPassword: keyFromPasswordBrowserPassworder,
    encryptWithKey: encryptWithKeyBrowserPassworder,
  };
}

/**
 * Builds a mock encryptor for the vault.
 *
 * @returns The mock encryptor.
 */
function createMockVaultEncryptor(): MockVaultEncryptor {
  return new MockVaultEncryptor();
}

type TrackEvent = (event: AnalyticsTrackingEvent) => void;

/**
 * Register a handler for analytics events emitted by the controller.
 *
 * @param baseMessenger - The root messenger used by the test controller.
 * @returns The mock invoked for each tracked event.
 */
function registerTrackEvent(baseMessenger: RootMessenger): Mock<TrackEvent> {
  const trackEvent = vi.fn<TrackEvent>();
  baseMessenger.registerActionHandler(
    'AnalyticsController:trackEvent',
    trackEvent,
  );
  return trackEvent;
}

/**
 * Assert that exactly one identity-mismatch analytics event was emitted.
 *
 * Other analytics events are ignored so vault unlock can still report
 * incomplete metadata backups.
 *
 * @param trackEvent - The analytics mock.
 * @param source - The expected flow that detected the mismatch.
 * @param reason - The expected non-sensitive reason code.
 */
function expectIdentityMismatchEvent(
  trackEvent: Mock<TrackEvent>,
  source: SeedlessIdentityMismatchSource,
  reason: SeedlessIdentityMismatchReason,
): void {
  const identityMismatchEvents = trackEvent.mock.calls.filter(
    ([event]) => event.name === SeedlessIdentityMismatchEventName,
  );

  expect(identityMismatchEvents).toHaveLength(1);
  const [event] = identityMismatchEvents[0];
  expect(event).toMatchObject({
    name: SeedlessIdentityMismatchEventName,
    sensitiveProperties: {},
    saveDataRecording: false,
    hasProperties: true,
  });
  expect(event.properties).toMatchObject({ source, reason });
}

/**
 * Lets the controller reach the metadata store endpoint mocked with `nock`,
 * instead of the empty store mocked by default in `withController`.
 *
 * @param toprfClient - The ToprfSecureBackup instance.
 */
function useMockedMetadataStoreEndpoint(toprfClient: ToprfSecureBackup): void {
  // eslint-disable-next-line vitest/unbound-method -- restoring the spy
  vi.mocked(toprfClient.fetchAllSecretDataItems).mockRestore();
}

/**
 * Creates a mock node auth token.
 *
 * @param params - The parameters for the mock node auth token.
 * @param params.exp - The expiration time of the node auth token.
 * @returns The mock node auth token.
 */
function createMockNodeAuthToken(params: { exp: number }): string {
  return btoa(JSON.stringify(params));
}

/**
 * Mocks the fetchAuthPubKey method of the ToprfSecureBackup instance.
 *
 * @param toprfClient - The ToprfSecureBackup instance.
 * @param authPubKey - The mock authPubKey.
 * @param keyIndex - The key index.
 *
 * @returns The mock fetchAuthPubKey result.
 */
function mockFetchAuthPubKey(
  toprfClient: ToprfSecureBackup,
  authPubKey: SEC1EncodedPublicKey = base64ToBytes(MOCK_AUTH_PUB_KEY),
  keyIndex: number = 1,
): FetchAuthPubKeyResult {
  vi.spyOn(toprfClient, 'fetchAuthPubKey').mockResolvedValue({
    authPubKey,
    keyIndex,
  });

  return {
    authPubKey,
    keyIndex,
  };
}

/**
 * Mocks the recoverEncKey method of the ToprfSecureBackup instance.
 *
 * @param toprfClient - The ToprfSecureBackup instance.
 * @param password - The mock password.
 *
 * @param options - Mock options
 * @param options.mockRejectOnceWithTokenError - Whether to mock the recoverEncKey method to reject with a token error.
 * @returns The mock recoverEncKey result.
 */
function mockRecoverEncKey(
  toprfClient: ToprfSecureBackup,
  password: string,
  options?: {
    mockRejectOnceWithTokenError?: unknown;
  },
): RecoverEncryptionKeyResult & { recoverEncKeySpy: MockInstance } {
  const mockToprfEncryptor = createMockToprfEncryptor();

  const encKey = mockToprfEncryptor.deriveEncKey(password);
  const pwEncKey = mockToprfEncryptor.derivePwEncKey(password);
  const authKeyPair = mockToprfEncryptor.deriveAuthKeyPair(password);
  const rateLimitResetResult = Promise.resolve();
  const envelopeKeys = deriveTestEnvelopeKeys(stringToBytes(password));

  let recoverEncKeySpy: MockInstance;

  if (options?.mockRejectOnceWithTokenError) {
    recoverEncKeySpy = vi
      .spyOn(toprfClient, 'recoverEncKey')
      .mockRejectedValueOnce(
        new TOPRFError(TOPRFErrorCode.AuthTokenExpired, 'Auth token expired'),
      )
      .mockResolvedValueOnce({
        encKey,
        pwEncKey,
        authKeyPair,
        envelopeKeys,
        rateLimitResetResult,
        keyShareIndex: 1,
      });
  } else {
    recoverEncKeySpy = vi
      .spyOn(toprfClient, 'recoverEncKey')
      .mockResolvedValueOnce({
        encKey,
        pwEncKey,
        authKeyPair,
        envelopeKeys,
        rateLimitResetResult,
        keyShareIndex: 1,
      });
  }

  return {
    encKey,
    pwEncKey,
    authKeyPair,
    envelopeKeys,
    rateLimitResetResult,
    keyShareIndex: 1,
    recoverEncKeySpy,
  };
}

/**
 * Mocks the changeEncKey method of the ToprfSecureBackup instance.
 *
 * @param toprfClient - The ToprfSecureBackup instance.
 * @param newPassword - The new password.
 *
 * @returns The mock changeEncKey result.
 */
function mockChangeEncKey(
  toprfClient: ToprfSecureBackup,
  newPassword: string,
): ChangeEncryptionKeyResult {
  const mockToprfEncryptor = createMockToprfEncryptor();

  const encKey = mockToprfEncryptor.deriveEncKey(newPassword);
  const pwEncKey = mockToprfEncryptor.derivePwEncKey(newPassword);
  const authKeyPair = mockToprfEncryptor.deriveAuthKeyPair(newPassword);

  vi.spyOn(toprfClient, 'changeEncKey').mockResolvedValueOnce({
    encKey,
    pwEncKey,
    authKeyPair,
  });

  return { encKey, pwEncKey, authKeyPair };
}

/**
 * Mocks the changePassword method of the SeedlessOnboardingController instance.
 *
 * @param controller - The SeedlessOnboardingController instance.
 * @param toprfClient - The ToprfSecureBackup instance.
 * @param oldPassword - The old password.
 * @param newPassword - The new password.
 */
async function mockChangePassword<EKey>(
  controller: SeedlessOnboardingController<EKey>,
  toprfClient: ToprfSecureBackup,
  oldPassword: string,
  newPassword: string,
): Promise<void> {
  mockFetchAuthPubKey(
    toprfClient,
    base64ToBytes(controller.state.authPubKey as string),
  );

  // mock the recover enc key
  mockRecoverEncKey(toprfClient, oldPassword);

  // mock the change enc key
  mockChangeEncKey(toprfClient, newPassword);
}

/**
 * Creates a mock user with a vault and stores the Keyring encryption key.
 *
 * @param toprfClient - The ToprfSecureBackup instance.
 * @param controller - The SeedlessOnboardingController instance.
 * @param baseMessenger - The root messenger to call the methods through.
 * @param password - The mock password.
 */
async function newUserSetup<EKey, SupportedKeyDerivationParams>(
  toprfClient: ToprfSecureBackup,
  controller: SeedlessOnboardingController<EKey, SupportedKeyDerivationParams>,
  baseMessenger: RootMessenger,
  password: string,
): Promise<void> {
  await mockCreateToprfKeyAndBackupSeedPhrase(
    toprfClient,
    controller,
    baseMessenger,
    password,
    MOCK_SEED_PHRASE,
    MOCK_KEYRING_ID,
  );
  await baseMessenger.call(
    'SeedlessOnboardingController:storeKeyringEncryptionKey',
    MOCK_KEYRING_ENCRYPTION_KEY,
  );
}

/**
 * Creates a mock vault.
 *
 * @param encKey - The encryption key.
 * @param pwEncKey - The password encryption key.
 * @param authKeyPair - The authentication key pair.
 * @param MOCK_PASSWORD - The mock password.
 * @param mockRevokeToken - The revoke token.
 * @param mockAccessToken - The access token.
 *
 * @returns The mock vault data.
 */
async function createMockVault(
  encKey: Uint8Array,
  pwEncKey: Uint8Array,
  authKeyPair: KeyPair,
  // eslint-disable-next-line @typescript-eslint/naming-convention
  MOCK_PASSWORD: string,
  mockRevokeToken: string = revokeToken,
  mockAccessToken: string = accessToken,
): Promise<{
  encryptedMockVault: string;
  vaultEncryptionKey: string;
  vaultEncryptionSalt: string;
  revokeToken: string;
  accessToken: string;
  encryptedKeyringEncryptionKey: Uint8Array;
  pwEncKey: Uint8Array;
}> {
  const encryptor = createMockVaultEncryptor();

  const serializedKeyData = JSON.stringify({
    toprfEncryptionKey: bytesToBase64(encKey),
    toprfPwEncryptionKey: bytesToBase64(pwEncKey),
    toprfAuthKeyPair: JSON.stringify({
      sk: `0x${authKeyPair.sk.toString(16)}`,
      pk: bytesToBase64(authKeyPair.pk),
    }),
    revokeToken: mockRevokeToken,
    accessToken: mockAccessToken,
  });

  const { vault: encryptedMockVault, exportedKeyString } =
    await encryptor.encryptWithDetail(MOCK_PASSWORD, serializedKeyData);

  const aes = managedNonce(gcm)(pwEncKey);
  const encryptedKeyringEncryptionKey = aes.encrypt(
    utf8ToBytes(MOCK_KEYRING_ENCRYPTION_KEY),
  );

  return {
    encryptedMockVault,
    vaultEncryptionKey: exportedKeyString,
    vaultEncryptionSalt: JSON.parse(encryptedMockVault).salt,
    revokeToken: mockRevokeToken,
    accessToken: mockAccessToken,
    encryptedKeyringEncryptionKey,
    pwEncKey,
  };
}

/**
 * Decrypts the vault with the given password.
 *
 * @param vault - The vault.
 * @param password - The password.
 *
 * @returns The decrypted vault.
 */
async function decryptVault(
  vault: string,
  password: string,
): Promise<{
  toprfEncryptionKey: Uint8Array;
  toprfAuthKeyPair: KeyPair;
}> {
  const encryptor = createMockVaultEncryptor();

  const decryptedVault = await encryptor.decrypt(password, vault);

  const deserializedVault = JSON.parse(decryptedVault as string);

  const toprfEncryptionKey = base64ToBytes(
    deserializedVault.toprfEncryptionKey,
  );
  const parsedToprfAuthKeyPair = JSON.parse(deserializedVault.toprfAuthKeyPair);
  const toprfAuthKeyPair = {
    sk: BigInt(parsedToprfAuthKeyPair.sk),
    pk: base64ToBytes(parsedToprfAuthKeyPair.pk),
  };

  return {
    toprfEncryptionKey,
    toprfAuthKeyPair,
  };
}

/**
 * Decrypts the vault and returns the revoke token stored in it.
 *
 * @param vault - The vault.
 * @param password - The password.
 * @returns The revoke token stored in the vault.
 */
async function decryptVaultRevokeToken(
  vault: string,
  password: string,
): Promise<string> {
  const encryptor = createMockVaultEncryptor();
  const decryptedVault = await encryptor.decrypt(password, vault);
  const deserializedVault = JSON.parse(decryptedVault as string) as {
    revokeToken: string;
  };
  return deserializedVault.revokeToken;
}

function getLifecyclePhase(
  state: SeedlessOnboardingControllerState,
): SeedlessOnboardingCheckpoint | undefined {
  return state.seedlessOperationLifecycle?.checkpoint;
}

describe('SeedlessOnboardingController', () => {
  // These tests cover profiles that were never migrated to key envelopes.
  beforeEach(() => {
    vi.spyOn(EnvelopeStore.prototype, 'fetchEnvelopes').mockResolvedValue([]);
    vi.spyOn(EnvelopeStore.prototype, 'fetchVaultItems').mockResolvedValue({
      secretItems: [
        {
          itemId: 'mock-item-id',
          dataType: EncAccountDataType.PrimarySrp,
          data: new Uint8Array(),
          version: 'v2',
        },
      ],
      controlRecords: [],
    });
  });

  describe('constructor', () => {
    it('should be able to instantiate', () => {
      const mockRefreshJWTToken = vi.fn().mockResolvedValue({
        idTokens,
      });
      const mockRevokeRefreshToken = vi.fn().mockResolvedValue(undefined);
      const mockRenewRefreshToken = vi.fn().mockResolvedValue({
        newRevokeToken: 'newRevokeToken',
        newRefreshToken: 'newRefreshToken',
      });
      const { messenger } = mockSeedlessOnboardingMessenger();
      const controller = new SeedlessOnboardingController({
        messenger,
        encryptor: getDefaultSeedlessOnboardingVaultEncryptor(),
        refreshJWTToken: mockRefreshJWTToken,
        revokeRefreshToken: mockRevokeRefreshToken,
        renewRefreshToken: mockRenewRefreshToken,
      });
      expect(controller).toBeDefined();
      expect(controller.state).toStrictEqual(
        getInitialSeedlessOnboardingControllerStateWithDefaults(),
      );
    });

    it('should be able to instantiate with an encryptor', () => {
      const mockRefreshJWTToken = vi.fn().mockResolvedValue({
        idTokens,
      });
      const mockRevokeRefreshToken = vi.fn().mockResolvedValue(undefined);
      const mockRenewRefreshToken = vi.fn().mockResolvedValue({
        newRevokeToken: 'newRevokeToken',
        newRefreshToken: 'newRefreshToken',
      });
      const { messenger } = mockSeedlessOnboardingMessenger();
      const encryptor = createMockVaultEncryptor();

      expect(
        () =>
          new SeedlessOnboardingController({
            messenger,
            encryptor,
            refreshJWTToken: mockRefreshJWTToken,
            revokeRefreshToken: mockRevokeRefreshToken,
            renewRefreshToken: mockRenewRefreshToken,
          }),
      ).not.toThrow();
    });

    it('should be able to instantiate with a toprfKeyDeriver', async () => {
      const deriveKeySpy = vi.fn();
      const MOCK_PASSWORD = 'mock-password';

      const keyDeriver = {
        deriveKey: (
          seed: Uint8Array,
          salt: Uint8Array,
        ): Promise<Uint8Array> => {
          deriveKeySpy(seed, salt);
          return Promise.resolve(new Uint8Array());
        },
      };

      await withController(
        {
          toprfKeyDeriver: keyDeriver,
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
          }),
        },
        async ({ toprfClient, baseMessenger }) => {
          // persist the local enc key
          vi.spyOn(toprfClient, 'persistLocalKey').mockResolvedValueOnce();
          // encrypt and store the secret data
          const mockSecretDataAdd = handleMockSecretDataAdd();

          await baseMessenger.call(
            'SeedlessOnboardingController:createToprfKeyAndBackupSeedPhrase',
            MOCK_PASSWORD,
            MOCK_SEED_PHRASE,
            MOCK_KEYRING_ID,
          );

          expect(mockSecretDataAdd.isDone()).toBe(true);
          expect(deriveKeySpy).toHaveBeenCalled();
        },
      );
    });

    it('should be able to instantiate with an authenticated user', () => {
      const mockRefreshJWTToken = vi.fn().mockResolvedValue({
        idTokens,
      });
      const mockRevokeRefreshToken = vi.fn().mockResolvedValue(undefined);
      const mockRenewRefreshToken = vi.fn().mockResolvedValue({
        newRevokeToken: 'newRevokeToken',
        newRefreshToken: 'newRefreshToken',
      });
      const { messenger } = mockSeedlessOnboardingMessenger();

      const initialState = {
        nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
        authConnectionId,
        userId,
        authConnection,
        socialLoginEmail,
        refreshToken,
        revokeToken,
        metadataAccessToken,
        accessToken,
      };
      const controller = new SeedlessOnboardingController({
        messenger,
        encryptor: getDefaultSeedlessOnboardingVaultEncryptor(),
        refreshJWTToken: mockRefreshJWTToken,
        revokeRefreshToken: mockRevokeRefreshToken,
        renewRefreshToken: mockRenewRefreshToken,
        state: initialState,
      });
      expect(controller).toBeDefined();
      expect(controller.state).toMatchObject(initialState);
    });

    it('should throw an error if the password outdated cache TTL is not a valid number', () => {
      const mockRefreshJWTToken = vi.fn().mockResolvedValue({
        idTokens,
      });
      const mockRevokeRefreshToken = vi.fn().mockResolvedValue(undefined);
      const mockRenewRefreshToken = vi.fn().mockResolvedValue({
        newRevokeToken: 'newRevokeToken',
        newRefreshToken: 'newRefreshToken',
      });
      const { messenger } = mockSeedlessOnboardingMessenger();

      expect(() => {
        // eslint-disable-next-line no-new -- for testing
        new SeedlessOnboardingController({
          messenger,
          refreshJWTToken: mockRefreshJWTToken,
          revokeRefreshToken: mockRevokeRefreshToken,
          renewRefreshToken: mockRenewRefreshToken,
          // @ts-expect-error - test invalid password outdated cache TTL
          passwordOutdatedCacheTTL: 'Invalid Value',
        });
      }).toThrow(
        SeedlessOnboardingControllerErrorMessage.InvalidPasswordOutdatedCache,
      );
    });
  });

  describe('fetchNodeDetails', () => {
    it('should be able to fetch the node details', async () => {
      await withController(async ({ toprfClient, baseMessenger }) => {
        const getNodeDetailsSpy = vi
          .spyOn(toprfClient, 'getNodeDetails')
          .mockResolvedValue({
            // @ts-expect-error - test node details
            nodeDetails: [],
          });

        await baseMessenger.call(
          'SeedlessOnboardingController:preloadToprfNodeDetails',
        );

        expect(getNodeDetailsSpy).toHaveBeenCalled();
      });
    });

    it('should not throw an error if the node details fetch fails', async () => {
      await withController(async ({ toprfClient, baseMessenger }) => {
        const getNodeDetailsSpy = vi
          .spyOn(toprfClient, 'getNodeDetails')
          .mockRejectedValueOnce(new Error('Failed to fetch node details'));
        await baseMessenger.call(
          'SeedlessOnboardingController:preloadToprfNodeDetails',
        );
        expect(getNodeDetailsSpy).toHaveBeenCalled();
      });
    });
  });

  describe('authenticate', () => {
    it('should be able to register a new user', async () => {
      await withController(
        async ({ controller, toprfClient, baseMessenger }) => {
          vi.spyOn(toprfClient, 'authenticate').mockResolvedValue({
            nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
            isNewUser: true,
          });

          const authResult = await baseMessenger.call(
            'SeedlessOnboardingController:authenticate',
            {
              idTokens,
              authConnectionId,
              userId,
              authConnection,
              socialLoginEmail,
              refreshToken,
              revokeToken,
              accessToken,
              metadataAccessToken,
            },
          );

          expect(authResult).toBeDefined();
          expect(authResult.nodeAuthTokens).toBeDefined();
          expect(authResult.isNewUser).toBe(true);

          expect(controller.state.nodeAuthTokens).toBeDefined();
          expect(controller.state.nodeAuthTokens).toStrictEqual(
            MOCK_NODE_AUTH_TOKENS,
          );
          expect(controller.state.authConnectionId).toBe(authConnectionId);
          expect(controller.state.userId).toBe(userId);
          expect(controller.state.authConnection).toBe(authConnection);
          expect(controller.state.socialLoginEmail).toBe(socialLoginEmail);
          expect(controller.state.isSeedlessOnboardingUserAuthenticated).toBe(
            true,
          );
        },
      );
    });

    it('should be able to authenticate an existing user', async () => {
      await withController(
        async ({ controller, toprfClient, baseMessenger }) => {
          vi.spyOn(toprfClient, 'authenticate').mockResolvedValue({
            nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
            isNewUser: false,
          });

          const authResult = await baseMessenger.call(
            'SeedlessOnboardingController:authenticate',
            {
              idTokens,
              authConnectionId,
              userId,
              authConnection,
              socialLoginEmail,
              refreshToken,
              accessToken,
              metadataAccessToken,
              revokeToken,
            },
          );

          expect(authResult).toBeDefined();
          expect(authResult.nodeAuthTokens).toBeDefined();
          expect(authResult.isNewUser).toBe(false);

          expect(controller.state.nodeAuthTokens).toBeDefined();
          expect(controller.state.nodeAuthTokens).toStrictEqual(
            MOCK_NODE_AUTH_TOKENS,
          );
          expect(controller.state.authConnectionId).toBe(authConnectionId);
          expect(controller.state.userId).toBe(userId);
          expect(controller.state.authConnection).toBe(authConnection);
          expect(controller.state.socialLoginEmail).toBe(socialLoginEmail);
          expect(controller.state.isSeedlessOnboardingUserAuthenticated).toBe(
            true,
          );
        },
      );
    });

    it('should be able to authenticate with groupedAuthConnectionId', async () => {
      await withController(
        async ({ controller, toprfClient, baseMessenger }) => {
          // mock the authentication method
          vi.spyOn(toprfClient, 'authenticate').mockResolvedValue({
            nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
            isNewUser: true,
          });

          const authResult = await baseMessenger.call(
            'SeedlessOnboardingController:authenticate',
            {
              idTokens,
              authConnectionId,
              userId,
              groupedAuthConnectionId,
              authConnection,
              socialLoginEmail,
              refreshToken,
              revokeToken,
              accessToken,
              metadataAccessToken,
            },
          );

          expect(authResult).toBeDefined();
          expect(authResult.nodeAuthTokens).toBeDefined();
          expect(authResult.isNewUser).toBe(true);

          expect(controller.state.nodeAuthTokens).toBeDefined();
          expect(controller.state.nodeAuthTokens).toStrictEqual(
            MOCK_NODE_AUTH_TOKENS,
          );
          expect(controller.state.authConnectionId).toBe(authConnectionId);
          expect(controller.state.groupedAuthConnectionId).toBe(
            groupedAuthConnectionId,
          );
          expect(controller.state.userId).toBe(userId);
          expect(controller.state.isSeedlessOnboardingUserAuthenticated).toBe(
            true,
          );
        },
      );
    });

    it('should throw an error if the authentication fails', async () => {
      const JSONRPC_ERROR = {
        jsonrpc: '2.0',
        error: {
          code: -32000,
          message: 'Internal error',
        },
      };

      await withController(async ({ controller, baseMessenger }) => {
        const handleCommitment = handleMockCommitment({
          status: 200,
          body: JSONRPC_ERROR,
        });
        const handleAuthentication = handleMockAuthenticate({
          status: 200,
          body: JSONRPC_ERROR,
        });
        await expect(
          baseMessenger.call('SeedlessOnboardingController:authenticate', {
            idTokens,
            authConnectionId,
            groupedAuthConnectionId,
            userId,
            authConnection,
            socialLoginEmail,
            refreshToken,
            revokeToken,
            accessToken,
            metadataAccessToken,
          }),
        ).rejects.toThrow(
          SeedlessOnboardingControllerErrorMessage.AuthenticationError,
        );
        expect(handleCommitment.isDone()).toBe(true);
        expect(handleAuthentication.isDone()).toBe(false);

        expect(controller.state.nodeAuthTokens).toBeUndefined();
        expect(controller.state.authConnectionId).toBeUndefined();
        expect(controller.state.groupedAuthConnectionId).toBeUndefined();
        expect(controller.state.userId).toBeUndefined();
        expect(controller.state.isSeedlessOnboardingUserAuthenticated).toBe(
          false,
        );
      });
    });

    it('should skip the controller lock when skipLock is true', async () => {
      await withController(
        async ({ controller, toprfClient, baseMessenger }) => {
          vi.spyOn(toprfClient, 'authenticate').mockResolvedValue({
            nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
            isNewUser: false,
          });

          const authResult = await baseMessenger.call(
            'SeedlessOnboardingController:authenticate',
            {
              idTokens,
              authConnectionId,
              userId,
              authConnection,
              socialLoginEmail,
              refreshToken,
              revokeToken,
              accessToken,
              metadataAccessToken,
              skipLock: true,
            },
          );

          expect(authResult.isNewUser).toBe(false);
          expect(controller.state.isSeedlessOnboardingUserAuthenticated).toBe(
            true,
          );
        },
      );
    });

    it('should throw IdentityMismatch and skip authentication when the idToken sub does not match the userId', async () => {
      await withController(
        async ({ controller, toprfClient, baseMessenger }) => {
          const trackEvent = registerTrackEvent(baseMessenger);
          const authenticateSpy = vi
            .spyOn(toprfClient, 'authenticate')
            .mockResolvedValue({
              nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
              isNewUser: false,
            });

          await expect(
            baseMessenger.call('SeedlessOnboardingController:authenticate', {
              idTokens: [createMockJWTToken({ sub: 'different-user' })],
              authConnectionId,
              userId,
              authConnection,
              socialLoginEmail,
              refreshToken,
              revokeToken,
              accessToken,
              metadataAccessToken,
            }),
          ).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.IdentityMismatch,
          );

          expect(authenticateSpy).not.toHaveBeenCalled();
          expectIdentityMismatchEvent(
            trackEvent,
            SeedlessIdentityMismatchSource.ToprfAuthenticate,
            SeedlessIdentityMismatchReason.UserIdMismatch,
          );
          expect(controller.state.isSeedlessOnboardingUserAuthenticated).toBe(
            false,
          );
          expect(controller.state.userId).toBeUndefined();
        },
      );
    });

    it('should still throw IdentityMismatch when analytics tracking fails', async () => {
      await withController(async ({ toprfClient, baseMessenger }) => {
        vi.spyOn(toprfClient, 'authenticate').mockResolvedValue({
          nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
          isNewUser: false,
        });
        baseMessenger.registerActionHandler(
          'AnalyticsController:trackEvent',
          () => {
            throw new Error('analytics unavailable');
          },
        );

        await expect(
          baseMessenger.call('SeedlessOnboardingController:authenticate', {
            idTokens: [createMockJWTToken({ sub: 'different-user' })],
            authConnectionId,
            userId,
            authConnection,
            socialLoginEmail,
            refreshToken,
            revokeToken,
            accessToken,
            metadataAccessToken,
          }),
        ).rejects.toThrow(
          SeedlessOnboardingControllerErrorMessage.IdentityMismatch,
        );
      });
    });

    it('should authenticate when the idToken sub matches the userId', async () => {
      await withController(
        async ({ controller, toprfClient, baseMessenger }) => {
          const trackEvent = registerTrackEvent(baseMessenger);
          vi.spyOn(toprfClient, 'authenticate').mockResolvedValue({
            nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
            isNewUser: false,
          });

          const authResult = await baseMessenger.call(
            'SeedlessOnboardingController:authenticate',
            {
              idTokens,
              authConnectionId,
              userId,
              authConnection,
              socialLoginEmail,
              refreshToken,
              revokeToken,
              accessToken,
              metadataAccessToken,
            },
          );

          expect(authResult.isNewUser).toBe(false);
          expect(controller.state.userId).toBe(userId);
          expect(controller.state.isSeedlessOnboardingUserAuthenticated).toBe(
            true,
          );
          expect(trackEvent).not.toHaveBeenCalled();
        },
      );
    });

    it('should preserve the existing revoke token when it is omitted', async () => {
      const existingRevokeToken = 'existing-revoke-token';

      await withController(
        {
          state: {
            ...getMockInitialControllerState({
              withMockAuthenticatedUser: true,
            }),
            revokeToken: existingRevokeToken,
          },
        },
        async ({ controller, toprfClient, baseMessenger }) => {
          vi.spyOn(toprfClient, 'authenticate').mockResolvedValue({
            nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
            isNewUser: false,
          });

          await baseMessenger.call(
            'SeedlessOnboardingController:authenticate',
            {
              idTokens,
              authConnectionId,
              groupedAuthConnectionId,
              userId,
              authConnection,
              socialLoginEmail,
              refreshToken,
              accessToken,
              metadataAccessToken,
            },
          );

          expect(controller.state.revokeToken).toBe(existingRevokeToken);
        },
      );
    });

    it('should throw UserAlreadyAuthenticated when mfaFlag is enabled and authenticating a different ungrouped verifier without clearState', async () => {
      await withController(
        {
          mfaFlag: () => true,
          state: {
            ...getMockInitialControllerState({
              withMockAuthenticatedUser: true,
            }),
            groupedAuthConnectionId: undefined,
          },
        },
        async ({ controller, toprfClient, baseMessenger }) => {
          const authenticateSpy = vi
            .spyOn(toprfClient, 'authenticate')
            .mockResolvedValue({
              nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
              isNewUser: false,
            });

          await expect(
            baseMessenger.call('SeedlessOnboardingController:authenticate', {
              idTokens,
              authConnectionId: 'other-auth-connection-id',
              userId,
              authConnection,
              socialLoginEmail,
              refreshToken,
              accessToken,
              metadataAccessToken,
            }),
          ).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.UserAlreadyAuthenticated,
          );

          expect(authenticateSpy).not.toHaveBeenCalled();
          expect(controller.state.authConnectionId).toBe(authConnectionId);
        },
      );
    });

    it('should allow authenticating a different user without clearState when mfaFlag is disabled', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
          }),
        },
        async ({ controller, toprfClient, baseMessenger }) => {
          const otherUserId = 'other-user@example.com';
          vi.spyOn(toprfClient, 'authenticate').mockResolvedValue({
            nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
            isNewUser: false,
          });

          await baseMessenger.call(
            'SeedlessOnboardingController:authenticate',
            {
              idTokens: [createMockJWTToken({ sub: otherUserId })],
              authConnectionId: 'other-auth-connection-id',
              userId: otherUserId,
              authConnection,
              socialLoginEmail: otherUserId,
              refreshToken,
              accessToken,
              metadataAccessToken,
            },
          );

          expect(controller.state.userId).toBe(otherUserId);
          expect(controller.state.authConnectionId).toBe(
            'other-auth-connection-id',
          );
        },
      );
    });
  });

  describe('resolvePasswordSyncState (no lifecycle: outdated check)', () => {
    it('should return InSync if password is not outdated (authPubKey matches)', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
          }),
        },
        async ({ toprfClient, baseMessenger }) => {
          const spy = vi.spyOn(toprfClient, 'fetchAuthPubKey');
          mockFetchAuthPubKey(toprfClient, base64ToBytes(MOCK_AUTH_PUB_KEY));
          const result = await baseMessenger.call(
            'SeedlessOnboardingController:resolvePasswordSyncState',
          );
          expect(result).toBe(PasswordSyncInstruction.InSync);
          // Call again to test cache
          const result2 = await baseMessenger.call(
            'SeedlessOnboardingController:resolvePasswordSyncState',
          );
          expect(result2).toBe(PasswordSyncInstruction.InSync);
          // Should only call fetchAuthPubKey once due to cache
          expect(spy).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('should return PasswordOutdated if password is outdated (authPubKey does not match)', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            authPubKey: MOCK_AUTH_PUB_KEY_OUTDATED,
          }),
        },
        async ({ toprfClient, baseMessenger }) => {
          const spy = vi.spyOn(toprfClient, 'fetchAuthPubKey');
          mockFetchAuthPubKey(toprfClient, base64ToBytes(MOCK_AUTH_PUB_KEY));
          const result = await baseMessenger.call(
            'SeedlessOnboardingController:resolvePasswordSyncState',
          );
          expect(result).toBe(PasswordSyncInstruction.PasswordOutdated);
          // Call again to test cache
          const result2 = await baseMessenger.call(
            'SeedlessOnboardingController:resolvePasswordSyncState',
          );
          expect(result2).toBe(PasswordSyncInstruction.PasswordOutdated);
          // Should only call fetchAuthPubKey once due to cache
          expect(spy).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('should bypass cache if skipCache is true', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
          }),
        },
        async ({ toprfClient, baseMessenger }) => {
          const spy = vi.spyOn(toprfClient, 'fetchAuthPubKey');
          mockFetchAuthPubKey(toprfClient, base64ToBytes(MOCK_AUTH_PUB_KEY));
          const result = await baseMessenger.call(
            'SeedlessOnboardingController:resolvePasswordSyncState',
            {
              skipCache: true,
            },
          );
          expect(result).toBe(PasswordSyncInstruction.InSync);
          // Call again with skipCache: true, should call fetchAuthPubKey again
          const result2 = await baseMessenger.call(
            'SeedlessOnboardingController:resolvePasswordSyncState',
            {
              skipCache: true,
            },
          );
          expect(result2).toBe(PasswordSyncInstruction.InSync);
          expect(spy).toHaveBeenCalledTimes(2);
        },
      );
    });

    it('should throw if no authPubKey is in state', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
          }),
        },
        async ({ baseMessenger }) => {
          await expect(
            baseMessenger.call(
              'SeedlessOnboardingController:resolvePasswordSyncState',
            ),
          ).rejects.toThrow(/./u);
        },
      );
    });

    it('should throw if no nodeAuthTokens are in state', async () => {
      await withController(
        {
          state: {
            ...getMockInitialControllerState({
              withMockAuthenticatedUser: true,
              withMockAuthPubKey: true,
            }),
            nodeAuthTokens: undefined,
          },
        },
        async ({ baseMessenger }) => {
          await expect(
            baseMessenger.call(
              'SeedlessOnboardingController:resolvePasswordSyncState',
            ),
          ).rejects.toThrow(/./u);
        },
      );
    });

    it('should throw when fetchAuthPubKey fails', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
          }),
        },
        async ({ toprfClient, baseMessenger }) => {
          // Mock fetchAuthPubKey to reject with an error
          vi.spyOn(toprfClient, 'fetchAuthPubKey').mockRejectedValueOnce(
            new Error('Network error'),
          );

          await expect(
            baseMessenger.call(
              'SeedlessOnboardingController:resolvePasswordSyncState',
            ),
          ).rejects.toThrow(/./u);
        },
      );
    });
  });

  describe('checkIsSeedlessOnboardingUserAuthenticated', () => {
    it('should return true if the user is authenticated', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
          }),
        },
        async ({ baseMessenger }) => {
          expect(
            await baseMessenger.call(
              'SeedlessOnboardingController:getIsUserAuthenticated',
            ),
          ).toBe(true);
        },
      );
    });

    it('should return false if the user is not authenticated (accessToken is missing)', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withoutMockAccessToken: true, // missing accessToken
          }),
        },
        async ({ baseMessenger }) => {
          expect(
            await baseMessenger.call(
              'SeedlessOnboardingController:getIsUserAuthenticated',
            ),
          ).toBe(false);
        },
      );
    });

    it('should return false if the user is not authenticated (revokeToken is missing)', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withoutMockRevokeToken: true, // missing revokeToken
          }),
        },
        async ({ baseMessenger }) => {
          expect(
            await baseMessenger.call(
              'SeedlessOnboardingController:getIsUserAuthenticated',
            ),
          ).toBe(false);
        },
      );
    });

    it('should return false if the user is not authenticated (social login details are missing)', async () => {
      await withController(async ({ baseMessenger }) => {
        expect(
          await baseMessenger.call(
            'SeedlessOnboardingController:getIsUserAuthenticated',
          ),
        ).toBe(false);
      });
    });
  });

  describe('createToprfKeyAndBackupSeedPhrase', () => {
    const MOCK_PASSWORD = 'mock-password';

    it('should be able to create a seed phrase backup', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
          }),
        },
        async ({
          controller,
          toprfClient,
          initialState,
          encryptor,
          baseMessenger,
        }) => {
          const { encKey, pwEncKey, authKeyPair } = mockcreateLocalKey(
            toprfClient,
            MOCK_PASSWORD,
          );

          // persist the local enc key
          vi.spyOn(toprfClient, 'persistLocalKey').mockResolvedValueOnce();
          // encrypt and store the secret data
          const mockSecretDataAdd = handleMockSecretDataAdd();
          await baseMessenger.call(
            'SeedlessOnboardingController:createToprfKeyAndBackupSeedPhrase',
            MOCK_PASSWORD,
            MOCK_SEED_PHRASE,
            MOCK_KEYRING_ID,
          );

          expect(mockSecretDataAdd.isDone()).toBe(true);

          expect(controller.state.vault).toBeDefined();
          expect(controller.state.vault).not.toBe(initialState.vault);
          expect(controller.state.vault).not.toStrictEqual({});

          // verify the vault data
          const { encryptedMockVault } = await createMockVault(
            encKey,
            pwEncKey,
            authKeyPair,
            MOCK_PASSWORD,
          );

          const expectedVaultValue = await encryptor.decrypt(
            MOCK_PASSWORD,
            encryptedMockVault,
          );
          const resultedVaultValue = await encryptor.decrypt(
            MOCK_PASSWORD,
            controller.state.vault as string,
          );

          expect(expectedVaultValue).toStrictEqual(resultedVaultValue);

          // should be able to get the hash of the seed phrase backup from the state
          expect(
            baseMessenger.call(
              'SeedlessOnboardingController:getSecretDataBackupState',
              MOCK_SEED_PHRASE,
            ),
          ).toBeDefined();

          expect(controller.state.migrationVersion).toBe(
            SeedlessOnboardingMigrationVersion.V1,
          );
        },
      );
    });

    it('should retry the remote backup after vault creation fails', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
          }),
        },
        async ({ controller, toprfClient, encryptor, baseMessenger }) => {
          const { createLocalKeySpy } = mockcreateLocalKey(
            toprfClient,
            MOCK_PASSWORD,
          );
          const retryToprfEncryptor = createMockToprfEncryptor();
          createLocalKeySpy.mockResolvedValueOnce({
            encKey: retryToprfEncryptor.deriveEncKey('retry-password'),
            pwEncKey: retryToprfEncryptor.derivePwEncKey('retry-password'),
            authKeyPair:
              retryToprfEncryptor.deriveAuthKeyPair('retry-password'),
            oprfKey: BigInt(1),
            seed: stringToBytes('retry-password'),
            envelopeKeys: deriveTestEnvelopeKeys(
              stringToBytes('retry-password'),
            ),
          });

          const persistLocalKeySpy = vi
            .spyOn(toprfClient, 'persistLocalKey')
            .mockResolvedValue();

          // The first attempt writes the remote metadata, then fails while
          // creating the vault. The retry must therefore write the metadata
          // again using the newly generated TOPRF key.
          const firstMockSecretDataAdd = handleMockSecretDataAdd();
          const retryMockSecretDataAdd = handleMockSecretDataAdd();
          vi.spyOn(encryptor, 'encryptWithDetail').mockRejectedValueOnce(
            new Error('Failed to create vault'),
          );

          await expect(
            baseMessenger.call(
              'SeedlessOnboardingController:createToprfKeyAndBackupSeedPhrase',
              MOCK_PASSWORD,
              MOCK_SEED_PHRASE,
              MOCK_KEYRING_ID,
            ),
          ).rejects.toThrow('Failed to create vault');

          expect(firstMockSecretDataAdd.isDone()).toBe(true);
          expect(controller.state.socialBackupsMetadata).toStrictEqual([]);

          await baseMessenger.call(
            'SeedlessOnboardingController:createToprfKeyAndBackupSeedPhrase',
            MOCK_PASSWORD,
            MOCK_SEED_PHRASE,
            MOCK_KEYRING_ID,
          );

          expect(retryMockSecretDataAdd.isDone()).toBe(true);
          expect(createLocalKeySpy).toHaveBeenCalledTimes(2);
          expect(persistLocalKeySpy).toHaveBeenCalledTimes(2);
          expect(controller.state.socialBackupsMetadata).toStrictEqual([
            {
              type: SecretType.Mnemonic,
              keyringId: MOCK_KEYRING_ID,
              hash: keccak256AndHexify(MOCK_SEED_PHRASE),
            },
          ]);
        },
      );
    });

    it('should throw if a vault already exists', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
          }),
        },
        async ({ controller, toprfClient, baseMessenger }) => {
          await mockCreateToprfKeyAndBackupSeedPhrase(
            toprfClient,
            controller,
            baseMessenger,
            MOCK_PASSWORD,
            MOCK_SEED_PHRASE,
            MOCK_KEYRING_ID,
          );

          await expect(
            baseMessenger.call(
              'SeedlessOnboardingController:createToprfKeyAndBackupSeedPhrase',
              MOCK_PASSWORD,
              MOCK_SEED_PHRASE,
              MOCK_KEYRING_ID,
            ),
          ).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.VaultAlreadyExists,
          );
        },
      );
    });

    it('should store accessToken in the vault during backup creation', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
          }),
        },
        async ({ controller, toprfClient, encryptor, baseMessenger }) => {
          // encrypt and store the secret data
          const mockSecretDataAdd = handleMockSecretDataAdd();
          vi.spyOn(toprfClient, 'persistLocalKey').mockResolvedValueOnce();
          await baseMessenger.call(
            'SeedlessOnboardingController:createToprfKeyAndBackupSeedPhrase',
            MOCK_PASSWORD,
            MOCK_SEED_PHRASE,
            MOCK_KEYRING_ID,
          );

          expect(mockSecretDataAdd.isDone()).toBe(true);

          // Verify the vault was created
          expect(controller.state.vault).toBeDefined();

          // Decrypt the vault and verify accessToken is stored
          const decryptedVaultData = await encryptor.decrypt(
            MOCK_PASSWORD,
            controller.state.vault as string,
          );
          const parsedVaultData = JSON.parse(decryptedVaultData as string);

          expect(parsedVaultData.accessToken).toBe(accessToken);
          expect(parsedVaultData.revokeToken).toBe(revokeToken);
          expect(parsedVaultData.toprfEncryptionKey).toBeDefined();
          expect(parsedVaultData.toprfPwEncryptionKey).toBeDefined();
          expect(parsedVaultData.toprfAuthKeyPair).toBeDefined();
        },
      );
    });

    it('should refresh token and create new seed phrase backup in case of token errors', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
          }),
        },
        async ({
          controller,
          toprfClient,
          initialState,
          encryptor,
          baseMessenger,
        }) => {
          const { encKey, pwEncKey, authKeyPair, createLocalKeySpy } =
            mockcreateLocalKey(toprfClient, MOCK_PASSWORD);

          // persist the local enc key
          const persistLocalKeySpy = vi
            .spyOn(toprfClient, 'persistLocalKey')
            .mockRejectedValueOnce(
              new TOPRFError(
                TOPRFErrorCode.InvalidAuthToken,
                'Invalid auth token',
              ),
            ) // first call fails with invalid auth token error
            .mockResolvedValueOnce();
          // encrypt and store the secret data
          const mockSecretDataAdd = handleMockSecretDataAdd();
          const retryMockSecretDataAdd = handleMockSecretDataAdd();

          const authenticateSpy = vi
            .spyOn(toprfClient, 'authenticate')
            .mockResolvedValue({
              nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
              isNewUser: false,
            });

          await baseMessenger.call(
            'SeedlessOnboardingController:createToprfKeyAndBackupSeedPhrase',
            MOCK_PASSWORD,
            MOCK_SEED_PHRASE,
            MOCK_KEYRING_ID,
          );

          expect(mockSecretDataAdd.isDone()).toBe(true);
          expect(retryMockSecretDataAdd.isDone()).toBe(true);

          // should call persistLocalKey twice and authenticate once
          expect(persistLocalKeySpy).toHaveBeenCalledTimes(2); // should call persistLocalKey twice for the first fail attempt due to invalid auth token error and the second attempt succeeds
          expect(authenticateSpy).toHaveBeenCalledTimes(1); // should call authenticate once for the token refresh
          expect(createLocalKeySpy).toHaveBeenCalledTimes(1); // should call createLocalKey only once coz the local toprf key creation should not be affected by token errors

          expect(controller.state.vault).toBeDefined();
          expect(controller.state.vault).not.toBe(initialState.vault);
          expect(controller.state.vault).not.toStrictEqual({});

          // verify the vault data
          const { encryptedMockVault } = await createMockVault(
            encKey,
            pwEncKey,
            authKeyPair,
            MOCK_PASSWORD,
            controller.state.revokeToken,
          );

          const expectedVaultValue = await encryptor.decrypt(
            MOCK_PASSWORD,
            encryptedMockVault,
          );
          const resultedVaultValue = await encryptor.decrypt(
            MOCK_PASSWORD,
            controller.state.vault as string,
          );

          expect(resultedVaultValue).toStrictEqual(expectedVaultValue);

          // should be able to get the hash of the seed phrase backup from the state
          expect(
            baseMessenger.call(
              'SeedlessOnboardingController:getSecretDataBackupState',
              MOCK_SEED_PHRASE,
            ),
          ).toBeDefined();
        },
      );
    });

    it('should be able to create a seed phrase backup without groupedAuthConnectionId', async () => {
      await withController(
        async ({
          controller,
          toprfClient,
          encryptor,
          initialState,
          baseMessenger,
        }) => {
          vi.spyOn(toprfClient, 'authenticate').mockResolvedValue({
            nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
            isNewUser: false,
          });

          await baseMessenger.call(
            'SeedlessOnboardingController:authenticate',
            {
              idTokens,
              authConnectionId,
              userId,
              authConnection,
              socialLoginEmail,
              refreshToken,
              revokeToken,
              accessToken,
              metadataAccessToken,
            },
          );

          const { encKey, pwEncKey, authKeyPair } = mockcreateLocalKey(
            toprfClient,
            MOCK_PASSWORD,
          );

          // persist the local enc key
          vi.spyOn(toprfClient, 'persistLocalKey').mockResolvedValueOnce();
          // encrypt and store the secret data
          const mockSecretDataAdd = handleMockSecretDataAdd();
          await baseMessenger.call(
            'SeedlessOnboardingController:createToprfKeyAndBackupSeedPhrase',
            MOCK_PASSWORD,
            MOCK_SEED_PHRASE,
            MOCK_KEYRING_ID,
          );

          expect(mockSecretDataAdd.isDone()).toBe(true);

          expect(controller.state.vault).toBeDefined();
          expect(controller.state.vault).not.toBe(initialState.vault);
          expect(controller.state.vault).not.toStrictEqual({});

          // verify the vault data
          const { encryptedMockVault } = await createMockVault(
            encKey,
            pwEncKey,
            authKeyPair,
            MOCK_PASSWORD,
          );

          const expectedVaultValue = await encryptor.decrypt(
            MOCK_PASSWORD,
            encryptedMockVault,
          );
          const resultedVaultValue = await encryptor.decrypt(
            MOCK_PASSWORD,
            controller.state.vault as string,
          );

          expect(expectedVaultValue).toStrictEqual(resultedVaultValue);

          // should be able to get the hash of the seed phrase backup from the state
          expect(
            baseMessenger.call(
              'SeedlessOnboardingController:getSecretDataBackupState',
              MOCK_SEED_PHRASE,
            ),
          ).toBeDefined();
        },
      );
    });

    it('should throw error if revokeToken is missing when creating new vault', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
            withoutMockRevokeToken: true,
          }),
        },
        async ({ toprfClient, baseMessenger }) => {
          mockcreateLocalKey(toprfClient, MOCK_PASSWORD);

          // persist the local enc key
          vi.spyOn(toprfClient, 'persistLocalKey').mockResolvedValueOnce();

          // encrypt and store the secret data
          handleMockSecretDataAdd();
          await expect(
            baseMessenger.call(
              'SeedlessOnboardingController:createToprfKeyAndBackupSeedPhrase',
              MOCK_PASSWORD,
              MOCK_SEED_PHRASE,
              MOCK_KEYRING_ID,
            ),
          ).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.InvalidRevokeToken,
          );
        },
      );
    });

    it('should throw an error if create encryption key fails', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
          }),
        },
        async ({ controller, toprfClient, initialState, baseMessenger }) => {
          vi.spyOn(toprfClient, 'createLocalKey').mockImplementation(() => {
            throw new Error('Failed to create local encryption key');
          });

          await expect(
            baseMessenger.call(
              'SeedlessOnboardingController:createToprfKeyAndBackupSeedPhrase',
              MOCK_PASSWORD,
              MOCK_SEED_PHRASE,
              MOCK_KEYRING_ID,
            ),
          ).rejects.toThrow('Failed to create local encryption key');

          // verify vault is not created
          expect(controller.state.vault).toBe(initialState.vault);
        },
      );
    });

    it('should throw an error if authenticated user information is not found', async () => {
      await withController(
        async ({ controller, initialState, baseMessenger }) => {
          await expect(
            baseMessenger.call(
              'SeedlessOnboardingController:createToprfKeyAndBackupSeedPhrase',
              MOCK_PASSWORD,
              MOCK_SEED_PHRASE,
              MOCK_KEYRING_ID,
            ),
          ).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.MissingAuthUserInfo,
          );

          // verify vault is not created
          expect(controller.state.vault).toBe(initialState.vault);
        },
      );
    });

    it('should throw error if authenticated user but refreshToken is missing', async () => {
      await withController(
        {
          state: {
            ...getMockInitialControllerState({
              withMockAuthenticatedUser: true,
            }),
            refreshToken: undefined,
          },
        },
        async ({ baseMessenger }) => {
          await expect(
            baseMessenger.call(
              'SeedlessOnboardingController:createToprfKeyAndBackupSeedPhrase',
              MOCK_PASSWORD,
              MOCK_SEED_PHRASE,
              MOCK_KEYRING_ID,
            ),
          ).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.InvalidRefreshToken,
          );
        },
      );
    });

    it('should throw error if authenticated user but metadataAccessToken is missing', async () => {
      await withController(
        {
          state: {
            ...getMockInitialControllerState({
              withMockAuthenticatedUser: true,
            }),
            metadataAccessToken: undefined,
          },
        },
        async ({ baseMessenger }) => {
          await expect(
            baseMessenger.call(
              'SeedlessOnboardingController:createToprfKeyAndBackupSeedPhrase',
              MOCK_PASSWORD,
              MOCK_SEED_PHRASE,
              MOCK_KEYRING_ID,
            ),
          ).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.InvalidMetadataAccessToken,
          );
        },
      );
    });

    it('should throw an error if user does not have the AuthToken', async () => {
      await withController(
        { state: { userId, authConnectionId, groupedAuthConnectionId } },
        async ({ controller, initialState, baseMessenger }) => {
          await expect(
            baseMessenger.call(
              'SeedlessOnboardingController:createToprfKeyAndBackupSeedPhrase',
              MOCK_PASSWORD,
              MOCK_SEED_PHRASE,
              MOCK_KEYRING_ID,
            ),
          ).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.InsufficientAuthToken,
          );

          // verify vault is not created
          expect(controller.state.vault).toBe(initialState.vault);
        },
      );
    });

    it('should throw an error if persistLocalKey fails', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
          }),
        },
        async ({ toprfClient, baseMessenger }) => {
          mockcreateLocalKey(toprfClient, MOCK_PASSWORD);

          vi.spyOn(toprfClient, 'persistLocalKey').mockRejectedValueOnce(
            new Error('Failed to persist local encryption key'),
          );

          const mockSecretDataAdd = handleMockSecretDataAdd();
          await expect(
            baseMessenger.call(
              'SeedlessOnboardingController:createToprfKeyAndBackupSeedPhrase',
              MOCK_PASSWORD,
              MOCK_SEED_PHRASE,
              MOCK_KEYRING_ID,
            ),
          ).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.FailedToPersistOprfKey,
          );

          expect(mockSecretDataAdd.isDone()).toBe(true);
        },
      );
    });

    it('should throw an error if failed to create seedphrase backup', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
          }),
        },
        async ({ toprfClient, baseMessenger }) => {
          mockcreateLocalKey(toprfClient, MOCK_PASSWORD);

          vi.spyOn(toprfClient, 'persistLocalKey').mockResolvedValueOnce();

          vi.spyOn(toprfClient, 'addSecretDataItem').mockRejectedValueOnce(
            new Error('Failed to add secret data item'),
          );

          await expect(
            baseMessenger.call(
              'SeedlessOnboardingController:createToprfKeyAndBackupSeedPhrase',
              MOCK_PASSWORD,
              MOCK_SEED_PHRASE,
              MOCK_KEYRING_ID,
            ),
          ).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.FailedToEncryptAndStoreSecretData,
          );
        },
      );
    });
  });

  describe('addNewSecretData', () => {
    const MOCK_PASSWORD = 'mock-password';
    const NEW_KEY_RING_1 = {
      id: 'new-keyring-1',
      seedPhrase: stringToBytes('new mock seed phrase 1'),
    };
    const NEW_KEY_RING_2 = {
      id: 'new-keyring-2',
      seedPhrase: stringToBytes('new mock seed phrase 2'),
    };
    const NEW_KEY_RING_3 = {
      id: 'new-keyring-3',
      seedPhrase: stringToBytes('new mock seed phrase 3'),
    };
    let MOCK_VAULT = '';
    let MOCK_VAULT_ENCRYPTION_KEY = '';
    let MOCK_VAULT_ENCRYPTION_SALT = '';

    beforeEach(async () => {
      const mockToprfEncryptor = createMockToprfEncryptor();

      const MOCK_ENCRYPTION_KEY =
        mockToprfEncryptor.deriveEncKey(MOCK_PASSWORD);
      const MOCK_PASSWORD_ENCRYPTION_KEY =
        mockToprfEncryptor.derivePwEncKey(MOCK_PASSWORD);
      const MOCK_AUTH_KEY_PAIR =
        mockToprfEncryptor.deriveAuthKeyPair(MOCK_PASSWORD);

      const mockResult = await createMockVault(
        MOCK_ENCRYPTION_KEY,
        MOCK_PASSWORD_ENCRYPTION_KEY,
        MOCK_AUTH_KEY_PAIR,
        MOCK_PASSWORD,
      );

      MOCK_VAULT = mockResult.encryptedMockVault;
      MOCK_VAULT_ENCRYPTION_KEY = mockResult.vaultEncryptionKey;
      MOCK_VAULT_ENCRYPTION_SALT = mockResult.vaultEncryptionSalt;
    });

    it('should throw an error if the controller is locked', async () => {
      await withController(async ({ baseMessenger }) => {
        await expect(
          baseMessenger.call(
            'SeedlessOnboardingController:addNewSecretData',
            NEW_KEY_RING_1.seedPhrase,
            EncAccountDataType.ImportedSrp,
            {
              keyringId: NEW_KEY_RING_1.id,
            },
          ),
        ).rejects.toThrow(
          SeedlessOnboardingControllerErrorMessage.ControllerLocked,
        );
      });
    });

    it('should throw an error if PrimarySrp dataType is passed', async () => {
      await withController(async ({ controller }) => {
        await expect(
          controller.addNewSecretData(
            NEW_KEY_RING_1.seedPhrase,
            EncAccountDataType.PrimarySrp,
            {
              keyringId: NEW_KEY_RING_1.id,
            },
          ),
        ).rejects.toThrow(
          SeedlessOnboardingControllerErrorMessage.PrimarySrpCannotBeAddedViaAddNewSecretData,
        );
      });
    });

    it.each([
      ['KeyEnvelope', EncAccountDataType.KeyEnvelope],
      ['EnvelopeControl', EncAccountDataType.EnvelopeControl],
      ['an unknown value', 99 as EncAccountDataType],
    ])(
      'should throw InvalidSecretDataType when %s is passed',
      async (_label, dataType) => {
        await withController(async ({ controller, toprfClient }) => {
          const fetchAuthPubKeySpy = vi.spyOn(toprfClient, 'fetchAuthPubKey');
          const addSecretDataItemSpy = vi.spyOn(
            toprfClient,
            'addSecretDataItem',
          );

          await expect(
            controller.addNewSecretData(NEW_KEY_RING_1.seedPhrase, dataType, {
              keyringId: NEW_KEY_RING_1.id,
            }),
          ).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.InvalidSecretDataType,
          );

          expect(fetchAuthPubKeySpy).not.toHaveBeenCalled();
          expect(addSecretDataItemSpy).not.toHaveBeenCalled();
        });
      },
    );

    it('should throw PasswordChangeInProgress if a password change is pending', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
            vault: MOCK_VAULT,
            vaultEncryptionKey: MOCK_VAULT_ENCRYPTION_KEY,
            vaultEncryptionSalt: MOCK_VAULT_ENCRYPTION_SALT,
            passwordChangePhase:
              SeedlessOnboardingCheckpoint.RemotePasswordPending,
          }),
        },
        async ({ baseMessenger }) => {
          // Unlock first so #assertIsUnlocked() passes; the phase stays
          // set because submitPassword does not touch it.
          await baseMessenger.call(
            'SeedlessOnboardingController:submitPassword',
            MOCK_PASSWORD,
          );

          await expect(
            baseMessenger.call(
              'SeedlessOnboardingController:addNewSecretData',
              NEW_KEY_RING_1.seedPhrase,
              EncAccountDataType.ImportedSrp,
              {
                keyringId: NEW_KEY_RING_1.id,
              },
            ),
          ).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.PasswordChangeInProgress,
          );
        },
      );
    });

    it('should throw OperationInProgress if another operation is pending', async () => {
      await withController(
        {
          state: {
            ...getMockInitialControllerState({
              withMockAuthenticatedUser: true,
              withMockAuthPubKey: true,
              vault: MOCK_VAULT,
              vaultEncryptionKey: MOCK_VAULT_ENCRYPTION_KEY,
              vaultEncryptionSalt: MOCK_VAULT_ENCRYPTION_SALT,
            }),
            seedlessOperationLifecycle: {
              operation: SeedlessOnboardingOperation.PasswordSync,
              checkpoint: SeedlessOnboardingCheckpoint.LocalStatePending,
            },
          },
        },
        async ({ baseMessenger }) => {
          await baseMessenger.call(
            'SeedlessOnboardingController:submitPassword',
            MOCK_PASSWORD,
          );

          await expect(
            baseMessenger.call(
              'SeedlessOnboardingController:changePassword',
              MOCK_PASSWORD,
              MOCK_PASSWORD,
            ),
          ).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.OperationInProgress,
          );
        },
      );
    });

    it('should be able to add a new seed phrase backup', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
            vault: MOCK_VAULT,
            vaultEncryptionKey: MOCK_VAULT_ENCRYPTION_KEY,
            vaultEncryptionSalt: MOCK_VAULT_ENCRYPTION_SALT,
          }),
        },
        async ({ controller, toprfClient, baseMessenger }) => {
          await baseMessenger.call(
            'SeedlessOnboardingController:submitPassword',
            MOCK_PASSWORD,
          );

          mockFetchAuthPubKey(
            toprfClient,
            base64ToBytes(controller.state.authPubKey as string),
          );

          // encrypt and store the secret data
          const mockSecretDataAdd = handleMockSecretDataAdd();
          await baseMessenger.call(
            'SeedlessOnboardingController:addNewSecretData',
            NEW_KEY_RING_1.seedPhrase,
            EncAccountDataType.ImportedSrp,
            {
              keyringId: NEW_KEY_RING_1.id,
            },
          );

          expect(mockSecretDataAdd.isDone()).toBe(true);
          expect(controller.state.nodeAuthTokens).toBeDefined();
          expect(controller.state.nodeAuthTokens).toStrictEqual(
            MOCK_NODE_AUTH_TOKENS,
          );
        },
      );
    });

    it('should be able to add a new seed phrase backup to the existing seed phrase backups', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
            vault: MOCK_VAULT,
            vaultEncryptionKey: MOCK_VAULT_ENCRYPTION_KEY,
            vaultEncryptionSalt: MOCK_VAULT_ENCRYPTION_SALT,
          }),
        },
        async ({ controller, toprfClient, baseMessenger }) => {
          await baseMessenger.call(
            'SeedlessOnboardingController:submitPassword',
            MOCK_PASSWORD,
          );

          mockFetchAuthPubKey(
            toprfClient,
            base64ToBytes(controller.state.authPubKey as string),
          );

          // encrypt and store the secret data
          const mockSecretDataAdd = handleMockSecretDataAdd();
          await baseMessenger.call(
            'SeedlessOnboardingController:addNewSecretData',
            NEW_KEY_RING_1.seedPhrase,
            EncAccountDataType.ImportedSrp,
            {
              keyringId: NEW_KEY_RING_1.id,
            },
          );

          expect(mockSecretDataAdd.isDone()).toBe(true);
          expect(controller.state.nodeAuthTokens).toBeDefined();
          expect(controller.state.nodeAuthTokens).toStrictEqual(
            MOCK_NODE_AUTH_TOKENS,
          );
          expect(controller.state.socialBackupsMetadata).toStrictEqual([
            {
              type: SecretType.Mnemonic,
              keyringId: NEW_KEY_RING_1.id,
              hash: keccak256AndHexify(NEW_KEY_RING_1.seedPhrase),
            },
          ]);

          // do not add a duplicate backup
          await baseMessenger.call(
            'SeedlessOnboardingController:addNewSecretData',
            NEW_KEY_RING_1.seedPhrase,
            EncAccountDataType.ImportedSrp,
            {
              keyringId: NEW_KEY_RING_1.id,
            },
          );

          // add another seed phrase backup
          const mockSecretDataAdd2 = handleMockSecretDataAdd();
          await baseMessenger.call(
            'SeedlessOnboardingController:addNewSecretData',
            NEW_KEY_RING_2.seedPhrase,
            EncAccountDataType.ImportedSrp,
            {
              keyringId: NEW_KEY_RING_2.id,
            },
          );

          expect(mockSecretDataAdd2.isDone()).toBe(true);
          expect(controller.state.nodeAuthTokens).toBeDefined();
          expect(controller.state.nodeAuthTokens).toStrictEqual(
            MOCK_NODE_AUTH_TOKENS,
          );

          const { socialBackupsMetadata } = controller.state;
          expect(socialBackupsMetadata).toStrictEqual([
            {
              type: SecretType.Mnemonic,
              keyringId: NEW_KEY_RING_1.id,
              hash: keccak256AndHexify(NEW_KEY_RING_1.seedPhrase),
            },
            {
              type: SecretType.Mnemonic,
              keyringId: NEW_KEY_RING_2.id,
              hash: keccak256AndHexify(NEW_KEY_RING_2.seedPhrase),
            },
          ]);
          // should be able to get the hash of the seed phrase backup from the state
          expect(
            baseMessenger.call(
              'SeedlessOnboardingController:getSecretDataBackupState',
              NEW_KEY_RING_1.seedPhrase,
            ),
          ).toBeDefined();

          // should return undefined if the seed phrase is not backed up
          expect(
            baseMessenger.call(
              'SeedlessOnboardingController:getSecretDataBackupState',
              NEW_KEY_RING_3.seedPhrase,
            ),
          ).toBeUndefined();
        },
      );
    });

    it('should be able to add Private key backup', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
            vault: MOCK_VAULT,
            vaultEncryptionKey: MOCK_VAULT_ENCRYPTION_KEY,
            vaultEncryptionSalt: MOCK_VAULT_ENCRYPTION_SALT,
          }),
        },
        async ({ controller, toprfClient, baseMessenger }) => {
          await baseMessenger.call(
            'SeedlessOnboardingController:submitPassword',
            MOCK_PASSWORD,
          );

          mockFetchAuthPubKey(
            toprfClient,
            base64ToBytes(controller.state.authPubKey as string),
          );

          // encrypt and store the secret data
          const mockSecretDataAdd = handleMockSecretDataAdd();
          await baseMessenger.call(
            'SeedlessOnboardingController:addNewSecretData',
            MOCK_PRIVATE_KEY,
            EncAccountDataType.ImportedPrivateKey,
          );

          expect(mockSecretDataAdd.isDone()).toBe(true);
          expect(
            baseMessenger.call(
              'SeedlessOnboardingController:getSecretDataBackupState',
              MOCK_PRIVATE_KEY,
              SecretType.PrivateKey,
            ),
          ).toBeDefined();
        },
      );
    });

    it('should throw an error if password is outdated', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            authPubKey: MOCK_AUTH_PUB_KEY_OUTDATED,
            vault: MOCK_VAULT,
            vaultEncryptionKey: MOCK_VAULT_ENCRYPTION_KEY,
            vaultEncryptionSalt: MOCK_VAULT_ENCRYPTION_SALT,
          }),
        },
        async ({ toprfClient, baseMessenger }) => {
          mockFetchAuthPubKey(toprfClient, base64ToBytes(MOCK_AUTH_PUB_KEY));
          await baseMessenger.call(
            'SeedlessOnboardingController:submitPassword',
            MOCK_PASSWORD,
          );
          await expect(
            baseMessenger.call(
              'SeedlessOnboardingController:addNewSecretData',
              NEW_KEY_RING_1.seedPhrase,
              EncAccountDataType.ImportedSrp,
              {
                keyringId: NEW_KEY_RING_1.id,
              },
            ),
          ).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.OutdatedPassword,
          );
        },
      );
    });

    it('should throw an error if `KeyringId` is missing when adding new Mnemonic (SRP)', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
            vault: MOCK_VAULT,
            vaultEncryptionKey: MOCK_VAULT_ENCRYPTION_KEY,
            vaultEncryptionSalt: MOCK_VAULT_ENCRYPTION_SALT,
          }),
        },
        async ({ controller, toprfClient, baseMessenger }) => {
          await baseMessenger.call(
            'SeedlessOnboardingController:submitPassword',
            MOCK_PASSWORD,
          );

          mockFetchAuthPubKey(
            toprfClient,
            base64ToBytes(controller.state.authPubKey as string),
          );

          await expect(
            baseMessenger.call(
              'SeedlessOnboardingController:addNewSecretData',
              MOCK_SEED_PHRASE,
              EncAccountDataType.ImportedSrp,
            ),
          ).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.MissingKeyringId,
          );
        },
      );
    });
  });

  describe('runMigrations', () => {
    const MOCK_PASSWORD = 'mock-password';
    let MOCK_VAULT = '';
    let MOCK_VAULT_ENCRYPTION_KEY = '';
    let MOCK_VAULT_ENCRYPTION_SALT = '';

    beforeEach(async () => {
      const mockToprfEncryptor = createMockToprfEncryptor();
      const MOCK_ENCRYPTION_KEY =
        mockToprfEncryptor.deriveEncKey(MOCK_PASSWORD);
      const MOCK_PASSWORD_ENCRYPTION_KEY =
        mockToprfEncryptor.derivePwEncKey(MOCK_PASSWORD);
      const MOCK_AUTH_KEY_PAIR =
        mockToprfEncryptor.deriveAuthKeyPair(MOCK_PASSWORD);

      const mockResult = await createMockVault(
        MOCK_ENCRYPTION_KEY,
        MOCK_PASSWORD_ENCRYPTION_KEY,
        MOCK_AUTH_KEY_PAIR,
        MOCK_PASSWORD,
      );

      MOCK_VAULT = mockResult.encryptedMockVault;
      MOCK_VAULT_ENCRYPTION_KEY = mockResult.vaultEncryptionKey;
      MOCK_VAULT_ENCRYPTION_SALT = mockResult.vaultEncryptionSalt;
    });

    it('should throw error if controller is locked', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
          }),
        },
        async ({ controller }) => {
          await expect(controller.runMigrations()).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.ControllerLocked,
          );
        },
      );
    });

    it('should skip migration if migration version is already at latest', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
            vault: MOCK_VAULT,
            vaultEncryptionKey: MOCK_VAULT_ENCRYPTION_KEY,
            vaultEncryptionSalt: MOCK_VAULT_ENCRYPTION_SALT,
            migrationVersion: SeedlessOnboardingMigrationVersion.V1,
          }),
        },
        async ({ controller, toprfClient }) => {
          await controller.submitPassword(MOCK_PASSWORD);

          mockFetchAuthPubKey(
            toprfClient,
            base64ToBytes(controller.state.authPubKey as string),
          );

          const fetchAllSecretDataSpy = vi.spyOn(
            toprfClient,
            'fetchAllSecretDataItems',
          );
          fetchAllSecretDataSpy.mockClear();

          const result = await controller.runMigrations();

          // Should not fetch data since migration is already complete
          expect(fetchAllSecretDataSpy).not.toHaveBeenCalled();
          expect(result).toBe(false);
        },
      );
    });

    it('should migrate legacy items, skip already-migrated and special items, and handle sorting', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
            vault: MOCK_VAULT,
            vaultEncryptionKey: MOCK_VAULT_ENCRYPTION_KEY,
            vaultEncryptionSalt: MOCK_VAULT_ENCRYPTION_SALT,
            migrationVersion: 0,
          }),
        },
        async ({ controller, toprfClient }) => {
          await controller.submitPassword(MOCK_PASSWORD);

          mockFetchAuthPubKey(
            toprfClient,
            base64ToBytes(controller.state.authPubKey as string),
          );

          // Return items in shuffled order to test sorting
          // v1 items have no dataType and no createdAt (legacy)
          // v2 items have both dataType and createdAt
          vi.spyOn(toprfClient, 'fetchAllSecretDataItems').mockResolvedValue([
            // Private key (v1 legacy, needs migration)
            {
              data: stringToBytes(
                JSON.stringify({
                  data: bytesToBase64(MOCK_PRIVATE_KEY),
                  timestamp: 3000,
                  type: SecretType.PrivateKey,
                  version: 'v1',
                }),
              ),
              itemId: 'pk-1',
              version: 'v1',
              dataType: undefined,
              createdAt: undefined,
            },
            // Already migrated SRP (v2 with dataType and createdAt)
            {
              data: stringToBytes(
                JSON.stringify({
                  data: bytesToBase64(stringToBytes('already migrated srp')),
                  timestamp: 500,
                  type: SecretType.Mnemonic,
                  version: 'v1',
                }),
              ),
              itemId: 'srp-migrated',
              version: 'v2',
              dataType: EncAccountDataType.ImportedSrp,
              createdAt: '00000000-0000-1000-8000-000000000000',
            },
            // Second SRP (v1 legacy, needs migration)
            {
              data: stringToBytes(
                JSON.stringify({
                  data: bytesToBase64(stringToBytes('another mnemonic')),
                  timestamp: 2000,
                  type: SecretType.Mnemonic,
                  version: 'v1',
                }),
              ),
              itemId: 'srp-2',
              version: 'v1',
              dataType: undefined,
              createdAt: undefined,
            },
            // PW_BACKUP item with corrupted PrimarySrp dataType (should be ignored for hasPrimarySrp calculation)
            {
              data: stringToBytes(
                JSON.stringify({
                  data: bytesToBase64(stringToBytes('password backup')),
                  timestamp: 100,
                  type: SecretType.Mnemonic,
                  version: 'v1',
                }),
              ),
              itemId: 'PW_BACKUP',
              version: 'v1',
              dataType: EncAccountDataType.PrimarySrp, // Corrupted: PW_BACKUP should not affect hasPrimarySrp
              createdAt: undefined,
            },
            // Item with undefined itemId and corrupted PrimarySrp (should be ignored)
            {
              data: stringToBytes(
                JSON.stringify({
                  data: bytesToBase64(stringToBytes('orphaned item')),
                  timestamp: 50,
                  type: SecretType.Mnemonic,
                  version: 'v1',
                }),
              ),
              itemId: undefined as unknown as string,
              version: 'v1',
              dataType: EncAccountDataType.PrimarySrp, // Corrupted: undefined itemId should not affect hasPrimarySrp
              createdAt: undefined,
            },
            // First SRP (v1 legacy, needs migration, oldest by timestamp)
            {
              data: stringToBytes(
                JSON.stringify({
                  data: bytesToBase64(MOCK_SEED_PHRASE),
                  timestamp: 1000,
                  type: SecretType.Mnemonic,
                  version: 'v1',
                }),
              ),
              itemId: 'srp-1',
              version: 'v1',
              dataType: undefined,
              createdAt: undefined,
            },
            // Unknown type item (v1 legacy)
            {
              data: stringToBytes(
                JSON.stringify({
                  data: bytesToBase64(stringToBytes('unknown data')),
                  timestamp: 4000,
                  type: 'unknownType',
                  version: 'v1',
                }),
              ),
              itemId: 'unknown-1',
              version: 'v1',
              dataType: undefined,
              createdAt: undefined,
            },
          ]);

          const batchUpdateSpy = vi
            .spyOn(toprfClient, 'batchUpdateSecretDataItems')
            .mockResolvedValue();

          const result = await controller.runMigrations();

          // srp-1 -> PrimarySrp, srp-2 -> ImportedSrp, pk-1 -> ImportedPrivateKey
          // Skipped: srp-migrated, PW_BACKUP, undefined itemId, unknown-1
          // Note: PW_BACKUP and undefined itemId items have corrupted PrimarySrp dataType,
          // but they should be ignored when determining hasPrimarySrp, so srp-1 still gets PrimarySrp
          expect(batchUpdateSpy).toHaveBeenCalledWith({
            updateItems: [
              { itemId: 'srp-1', dataType: EncAccountDataType.PrimarySrp },
              { itemId: 'srp-2', dataType: EncAccountDataType.ImportedSrp },
              {
                itemId: 'pk-1',
                dataType: EncAccountDataType.ImportedPrivateKey,
              },
            ],
            authKeyPair: expect.any(Object),
          });
          expect(controller.state.migrationVersion).toBe(
            SeedlessOnboardingMigrationVersion.V1,
          );
          expect(result).toBe(true);
        },
      );
    });

    it('should update migration version even if no items need updating', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
            vault: MOCK_VAULT,
            vaultEncryptionKey: MOCK_VAULT_ENCRYPTION_KEY,
            vaultEncryptionSalt: MOCK_VAULT_ENCRYPTION_SALT,
            migrationVersion: 0,
          }),
        },
        async ({ controller, toprfClient }) => {
          await controller.submitPassword(MOCK_PASSWORD);

          mockFetchAuthPubKey(
            toprfClient,
            base64ToBytes(controller.state.authPubKey as string),
          );

          // All items already have dataType
          vi.spyOn(toprfClient, 'fetchAllSecretDataItems').mockResolvedValue([
            {
              data: stringToBytes(
                JSON.stringify({
                  data: bytesToBase64(MOCK_SEED_PHRASE),
                  timestamp: 1000,
                  type: SecretType.Mnemonic,
                  version: 'v1',
                }),
              ),
              itemId: 'srp-1',
              version: 'v2',
              dataType: EncAccountDataType.PrimarySrp,
              createdAt: '00000001-0000-1000-8000-000000000001',
            },
          ]);

          const updateSpy = vi.spyOn(toprfClient, 'updateSecretDataItem');
          const batchUpdateSpy = vi.spyOn(
            toprfClient,
            'batchUpdateSecretDataItems',
          );

          const result = await controller.runMigrations();

          expect(updateSpy).not.toHaveBeenCalled();
          expect(batchUpdateSpy).not.toHaveBeenCalled();
          expect(controller.state.migrationVersion).toBe(
            SeedlessOnboardingMigrationVersion.V1,
          );
          // Should return false since no items were actually updated
          expect(result).toBe(false);
        },
      );
    });

    it('should handle no secret data found', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
            vault: MOCK_VAULT,
            vaultEncryptionKey: MOCK_VAULT_ENCRYPTION_KEY,
            vaultEncryptionSalt: MOCK_VAULT_ENCRYPTION_SALT,
            migrationVersion: 0,
          }),
        },
        async ({ controller, toprfClient }) => {
          await controller.submitPassword(MOCK_PASSWORD);

          mockFetchAuthPubKey(
            toprfClient,
            base64ToBytes(controller.state.authPubKey as string),
          );

          vi.spyOn(toprfClient, 'fetchAllSecretDataItems').mockResolvedValue(
            [],
          );

          const result = await controller.runMigrations();

          expect(controller.state.migrationVersion).toBe(
            SeedlessOnboardingMigrationVersion.V1,
          );
          // Should return false since no items were found to migrate
          expect(result).toBe(false);
        },
      );
    });

    it('should use updateSecretDataItem when only one item needs migration', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
            vault: MOCK_VAULT,
            vaultEncryptionKey: MOCK_VAULT_ENCRYPTION_KEY,
            vaultEncryptionSalt: MOCK_VAULT_ENCRYPTION_SALT,
            migrationVersion: 0,
          }),
        },
        async ({ controller, toprfClient }) => {
          await controller.submitPassword(MOCK_PASSWORD);

          mockFetchAuthPubKey(
            toprfClient,
            base64ToBytes(controller.state.authPubKey as string),
          );

          // Only one item needs migration
          vi.spyOn(toprfClient, 'fetchAllSecretDataItems').mockResolvedValue([
            {
              data: stringToBytes(
                JSON.stringify({
                  data: bytesToBase64(MOCK_SEED_PHRASE),
                  timestamp: 1000,
                  type: SecretType.Mnemonic,
                  version: 'v1',
                }),
              ),
              itemId: 'srp-1',
              version: 'v1',
              dataType: undefined,
              createdAt: '00000001-0000-1000-8000-000000000001',
            },
          ]);

          const updateSpy = vi
            .spyOn(toprfClient, 'updateSecretDataItem')
            .mockResolvedValue();
          const batchUpdateSpy = vi.spyOn(
            toprfClient,
            'batchUpdateSecretDataItems',
          );

          const result = await controller.runMigrations();

          expect(updateSpy).toHaveBeenCalledWith({
            itemId: 'srp-1',
            dataType: EncAccountDataType.PrimarySrp,
            authKeyPair: expect.any(Object),
          });
          expect(batchUpdateSpy).not.toHaveBeenCalled();
          expect(controller.state.migrationVersion).toBe(
            SeedlessOnboardingMigrationVersion.V1,
          );
          expect(result).toBe(true);
        },
      );
    });

    it('should rethrow non-NoSecretDataFound errors during migration', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
            vault: MOCK_VAULT,
            vaultEncryptionKey: MOCK_VAULT_ENCRYPTION_KEY,
            vaultEncryptionSalt: MOCK_VAULT_ENCRYPTION_SALT,
            migrationVersion: 0,
          }),
        },
        async ({ controller, toprfClient }) => {
          await controller.submitPassword(MOCK_PASSWORD);

          mockFetchAuthPubKey(
            toprfClient,
            base64ToBytes(controller.state.authPubKey as string),
          );

          vi.spyOn(toprfClient, 'fetchAllSecretDataItems').mockRejectedValue(
            new Error('Network error'),
          );

          await expect(controller.runMigrations()).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.FailedToFetchSecretMetadata,
          );

          expect(controller.state.migrationVersion).toBe(0);
        },
      );
    });

    it('should preserve PrimarySrp designation even with inconsistent storageVersion', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
            vault: MOCK_VAULT,
            vaultEncryptionKey: MOCK_VAULT_ENCRYPTION_KEY,
            vaultEncryptionSalt: MOCK_VAULT_ENCRYPTION_SALT,
            migrationVersion: 0,
          }),
        },
        async ({ controller, toprfClient }) => {
          await controller.submitPassword(MOCK_PASSWORD);

          mockFetchAuthPubKey(
            toprfClient,
            base64ToBytes(controller.state.authPubKey as string),
          );

          // Simulate inconsistent state: dataType is PrimarySrp but storageVersion is 'v1'
          vi.spyOn(toprfClient, 'fetchAllSecretDataItems').mockResolvedValue([
            {
              data: stringToBytes(
                JSON.stringify({
                  data: bytesToBase64(MOCK_SEED_PHRASE),
                  timestamp: 1000,
                  type: SecretType.Mnemonic,
                }),
              ),
              itemId: 'srp-1',
              version: 'v1', // Inconsistent: should be 'v2' if dataType is set
              dataType: EncAccountDataType.PrimarySrp,
              createdAt: undefined,
            },
            {
              data: stringToBytes(
                JSON.stringify({
                  data: bytesToBase64(MOCK_SEED_PHRASE),
                  timestamp: 2000,
                  type: SecretType.Mnemonic,
                }),
              ),
              itemId: 'srp-2',
              version: 'v1',
              dataType: undefined,
              createdAt: undefined,
            },
          ]);

          const batchUpdateSpy = vi
            .spyOn(toprfClient, 'batchUpdateSecretDataItems')
            .mockResolvedValue();

          const result = await controller.runMigrations();

          expect(batchUpdateSpy).toHaveBeenCalledWith({
            updateItems: [
              { itemId: 'srp-1', dataType: EncAccountDataType.PrimarySrp },
              { itemId: 'srp-2', dataType: EncAccountDataType.ImportedSrp },
            ],
            authKeyPair: expect.any(Object),
          });
          expect(result).toBe(true);
        },
      );
    });
  });

  describe('setMigrationVersion', () => {
    it('should set the migration version directly', async () => {
      await withController({}, async ({ controller }) => {
        expect(controller.state.migrationVersion).toBe(0);

        controller.setMigrationVersion(SeedlessOnboardingMigrationVersion.V1);

        expect(controller.state.migrationVersion).toBe(
          SeedlessOnboardingMigrationVersion.V1,
        );
      });
    });
  });

  describe('fetchAllSecretData', () => {
    const MOCK_PASSWORD = 'mock-password';

    it('should be able to fetch seed phrases with cached encryption key without providing password', async () => {
      const mockToprfEncryptor = createMockToprfEncryptor();

      const MOCK_ENCRYPTION_KEY =
        mockToprfEncryptor.deriveEncKey(MOCK_PASSWORD);
      const MOCK_PASSWORD_ENCRYPTION_KEY =
        mockToprfEncryptor.derivePwEncKey(MOCK_PASSWORD);
      const MOCK_AUTH_KEY_PAIR =
        mockToprfEncryptor.deriveAuthKeyPair(MOCK_PASSWORD);

      const mockResult = await createMockVault(
        MOCK_ENCRYPTION_KEY,
        MOCK_PASSWORD_ENCRYPTION_KEY,
        MOCK_AUTH_KEY_PAIR,
        MOCK_PASSWORD,
      );

      const MOCK_VAULT = mockResult.encryptedMockVault;
      const MOCK_VAULT_ENCRYPTION_KEY = mockResult.vaultEncryptionKey;
      const MOCK_VAULT_ENCRYPTION_SALT = mockResult.vaultEncryptionSalt;

      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            vault: MOCK_VAULT,
            vaultEncryptionKey: MOCK_VAULT_ENCRYPTION_KEY,
            vaultEncryptionSalt: MOCK_VAULT_ENCRYPTION_SALT,
          }),
        },
        async ({ baseMessenger, toprfClient }) => {
          vi.spyOn(
            toprfClient,
            'fetchAllSecretDataItems',
          ).mockImplementationOnce(() => {
            // Mock the recover enc key for second time
            mockRecoverEncKey(toprfClient, MOCK_PASSWORD);
            // First call fails with token expired error
            throw new TOPRFError(
              TOPRFErrorCode.AuthTokenExpired,
              'Auth token expired',
            );
          });
          await baseMessenger.call(
            'SeedlessOnboardingController:submitPassword',
            MOCK_PASSWORD,
          );

          useMockedMetadataStoreEndpoint(toprfClient);
          const mockSecretDataGet = handleMockSecretDataGet({
            status: 200,
            body: createMockSecretDataGetResponse(
              [
                {
                  data: MOCK_SEED_PHRASE,
                  type: SecretType.Mnemonic,
                  itemId: 'primary-srp-id',
                  dataType: EncAccountDataType.PrimarySrp,
                  createdAt: '00000001-0000-1000-8000-000000000001',
                },
              ],
              MOCK_PASSWORD,
            ),
          });

          const secretData = await baseMessenger.call(
            'SeedlessOnboardingController:fetchAllSecretData',
          );

          expect(mockSecretDataGet.isDone()).toBe(true);
          expect(secretData).toBeDefined();
          expect(secretData).toHaveLength(1);
          expect(secretData[0].type).toStrictEqual(SecretType.Mnemonic);
          expect(secretData[0].data).toStrictEqual(MOCK_SEED_PHRASE);
          expect(secretData[0].itemId).toBe('primary-srp-id');
          expect(secretData[0].dataType).toBe(EncAccountDataType.PrimarySrp);
          expect(secretData[0].createdAt).toBe(
            '00000001-0000-1000-8000-000000000001',
          );
        },
      );
    });

    it('should not write the vault or the envelope state', async () => {
      const mockToprfEncryptor = createMockToprfEncryptor();

      const mockResult = await createMockVault(
        mockToprfEncryptor.deriveEncKey(MOCK_PASSWORD),
        mockToprfEncryptor.derivePwEncKey(MOCK_PASSWORD),
        mockToprfEncryptor.deriveAuthKeyPair(MOCK_PASSWORD),
        MOCK_PASSWORD,
      );

      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            vault: mockResult.encryptedMockVault,
            vaultEncryptionKey: mockResult.vaultEncryptionKey,
            vaultEncryptionSalt: mockResult.vaultEncryptionSalt,
          }),
        },
        async ({ controller, toprfClient, encryptor, baseMessenger }) => {
          await baseMessenger.call(
            'SeedlessOnboardingController:submitPassword',
            MOCK_PASSWORD,
          );
          const vaultBefore = controller.state.vault;
          const envelopeBefore = controller.state.envelope;
          const recoverEncKeySpy = vi.spyOn(toprfClient, 'recoverEncKey');
          const encryptWithDetailSpy = vi.spyOn(encryptor, 'encryptWithDetail');
          const encryptWithKeySpy = vi.spyOn(encryptor, 'encryptWithKey');

          useMockedMetadataStoreEndpoint(toprfClient);
          const mockSecretDataGet = handleMockSecretDataGet({
            status: 200,
            body: createMockSecretDataGetResponse(
              [
                {
                  data: MOCK_SEED_PHRASE,
                  type: SecretType.Mnemonic,
                  itemId: 'primary-srp-id',
                  dataType: EncAccountDataType.PrimarySrp,
                  createdAt: '00000001-0000-1000-8000-000000000001',
                },
              ],
              MOCK_PASSWORD,
            ),
          });

          const secretData = await controller.fetchAllSecretData();

          expect(mockSecretDataGet.isDone()).toBe(true);
          expect(secretData.map(({ data }) => data)).toStrictEqual([
            MOCK_SEED_PHRASE,
          ]);
          expect(controller.state.vault).toBe(vaultBefore);
          expect(controller.state.envelope).toStrictEqual(envelopeBefore);
          expect(recoverEncKeySpy).not.toHaveBeenCalled();
          expect(encryptWithDetailSpy).not.toHaveBeenCalled();
          expect(encryptWithKeySpy).not.toHaveBeenCalled();
        },
      );
    });

    describe('envelope reconciliation', () => {
      const CONTROL_RECORD_SEQ = 1;

      const MOCK_SECRET_ITEM = {
        data: new SecretMetadata(MOCK_SEED_PHRASE, {
          dataType: EncAccountDataType.PrimarySrp,
          timestamp: 10,
        }).toBytes(),
        dataType: EncAccountDataType.PrimarySrp,
        version: 'v2' as const,
        createdAt: '00000001-0000-1000-8000-000000000001',
        itemId: 'primary-srp-id',
      };

      /**
       * Builds an envelope control record item keyed to an auth secret key.
       *
       * @param authSk - The auth secret key the record names.
       * @returns The control record item as the metadata store returns it.
       */
      function createControlRecordItem(authSk: bigint): FetchedSecretDataItem {
        return {
          data: serializeControlRecord({
            v: 1,
            seq: CONTROL_RECORD_SEQ,
            passwordNamespace: {
              verifier: 'verifier',
              verifierId: 'user',
              authSk: bigIntToHex(authSk),
              keyIndex: CONTROL_RECORD_SEQ,
            },
            migratedAt: 1,
          }),
          dataType: EncAccountDataType.EnvelopeControl,
          version: 'v2' as const,
          createdAt: '00000002-0000-1000-8000-000000000002',
          itemId: 'control-record-id',
        };
      }

      /**
       * Builds an authenticated controller state with a vault unlocked by
       * `MOCK_PASSWORD`, plus the given extra state.
       *
       * @param extra - Extra controller state to merge in.
       * @returns The controller state and the password auth key pair.
       */
      async function createUnlockedVaultState(
        extra: Partial<SeedlessOnboardingControllerState> = {},
      ): Promise<{
        authKeyPair: KeyPair;
        state: Partial<SeedlessOnboardingControllerState>;
      }> {
        const mockToprfEncryptor = createMockToprfEncryptor();
        const authKeyPair = mockToprfEncryptor.deriveAuthKeyPair(MOCK_PASSWORD);
        const mockResult = await createMockVault(
          mockToprfEncryptor.deriveEncKey(MOCK_PASSWORD),
          mockToprfEncryptor.derivePwEncKey(MOCK_PASSWORD),
          authKeyPair,
          MOCK_PASSWORD,
        );
        return {
          authKeyPair,
          state: {
            ...getMockInitialControllerState({
              withMockAuthenticatedUser: true,
              vault: mockResult.encryptedMockVault,
              vaultEncryptionKey: mockResult.vaultEncryptionKey,
              vaultEncryptionSalt: mockResult.vaultEncryptionSalt,
            }),
            ...extra,
          },
        };
      }

      it('sets the envelope state when a control record matches the unlocked vault', async () => {
        const { authKeyPair, state } = await createUnlockedVaultState();

        await withController(
          { state },
          async ({ controller, baseMessenger, toprfClient }) => {
            await baseMessenger.call(
              'SeedlessOnboardingController:submitPassword',
              MOCK_PASSWORD,
            );
            vi.spyOn(toprfClient, 'fetchAllSecretDataItems').mockResolvedValue([
              MOCK_SECRET_ITEM,
              createControlRecordItem(authKeyPair.sk),
            ]);

            await controller.fetchAllSecretData();

            expect(controller.state.envelope).toStrictEqual({
              v: 1,
              vaultAuthPubKey: bytesToBase64(authKeyPair.pk),
              passwordAuthPubKey: bytesToBase64(authKeyPair.pk),
            });
          },
        );
      });

      it('does not set the envelope state when no control record matches', async () => {
        const { authKeyPair, state } = await createUnlockedVaultState();

        await withController(
          { state },
          async ({ controller, baseMessenger, toprfClient }) => {
            await baseMessenger.call(
              'SeedlessOnboardingController:submitPassword',
              MOCK_PASSWORD,
            );
            vi.spyOn(toprfClient, 'fetchAllSecretDataItems').mockResolvedValue([
              MOCK_SECRET_ITEM,
              createControlRecordItem(authKeyPair.sk + 1n),
            ]);

            await controller.fetchAllSecretData();

            expect(controller.state.envelope).toBeUndefined();
          },
        );
      });

      it('does not overwrite an existing envelope state', async () => {
        const existingEnvelope = {
          v: 1 as const,
          vaultAuthPubKey: 'existing-vault-key',
          passwordAuthPubKey: 'existing-password-key',
        };
        const { authKeyPair, state } = await createUnlockedVaultState({
          envelope: existingEnvelope,
        });

        await withController(
          { state },
          async ({ controller, baseMessenger, toprfClient }) => {
            await baseMessenger.call(
              'SeedlessOnboardingController:submitPassword',
              MOCK_PASSWORD,
            );
            vi.spyOn(toprfClient, 'fetchAllSecretDataItems').mockResolvedValue([
              MOCK_SECRET_ITEM,
              createControlRecordItem(authKeyPair.sk),
            ]);

            await controller.fetchAllSecretData();

            expect(controller.state.envelope).toStrictEqual(existingEnvelope);
          },
        );
      });

      it('does not set the envelope state during a seedless operation', async () => {
        const { authKeyPair, state } = await createUnlockedVaultState({
          seedlessOperationLifecycle: {
            operation: SeedlessOnboardingOperation.PasswordSync,
            checkpoint: SeedlessOnboardingCheckpoint.LocalStatePending,
          },
        });

        await withController(
          { state },
          async ({ controller, baseMessenger, toprfClient }) => {
            await baseMessenger.call(
              'SeedlessOnboardingController:submitPassword',
              MOCK_PASSWORD,
            );
            vi.spyOn(toprfClient, 'fetchAllSecretDataItems').mockResolvedValue([
              MOCK_SECRET_ITEM,
              createControlRecordItem(authKeyPair.sk),
            ]);

            await controller.fetchAllSecretData();

            expect(controller.state.envelope).toBeUndefined();
          },
        );
      });
    });

    it('should throw an error if the controller is locked', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
          }),
        },
        async ({ controller }) => {
          await expect(controller.fetchAllSecretData()).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.ControllerLocked,
          );
        },
      );
    });

    it('should not refresh auth tokens when the controller is locked', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
          }),
        },
        async ({ controller }) => {
          vi.spyOn(controller, 'checkNodeAuthTokenExpired').mockReturnValue(
            true,
          );
          const refreshSpy = vi
            .spyOn(controller, 'refreshAuthTokens')
            .mockResolvedValue();

          await expect(controller.fetchAllSecretData()).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.ControllerLocked,
          );
          expect(refreshSpy).not.toHaveBeenCalled();
        },
      );
    });
  });

  describe('restoreVaultWithPassword', () => {
    const MOCK_PASSWORD = 'mock-password';

    it('should be able to fetch secret data from metadata store', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
          }),
        },
        async ({
          controller,
          toprfClient,
          initialState,
          encryptor,
          baseMessenger,
        }) => {
          // fetch and decrypt the secret data
          const { encKey, pwEncKey, authKeyPair } = mockRecoverEncKey(
            toprfClient,
            MOCK_PASSWORD,
          );

          useMockedMetadataStoreEndpoint(toprfClient);
          const mockSecretDataGet = handleMockSecretDataGet({
            status: 200,
            body: createMockSecretDataGetResponse(
              [
                {
                  data: MOCK_SEED_PHRASE,
                  type: SecretType.Mnemonic,
                  itemId: 'srp-item-id',
                  dataType: EncAccountDataType.PrimarySrp,
                  createdAt: '00000001-0000-1000-8000-000000000001',
                },
                {
                  data: MOCK_PRIVATE_KEY,
                  type: SecretType.PrivateKey,
                  itemId: 'pk-item-id',
                  dataType: EncAccountDataType.ImportedPrivateKey,
                  createdAt: '00000002-0000-1000-8000-000000000002',
                },
              ],
              MOCK_PASSWORD,
            ),
          });
          const secretData = await baseMessenger.call(
            'SeedlessOnboardingController:restoreVaultWithPassword',
            { password: MOCK_PASSWORD },
          );

          expect(mockSecretDataGet.isDone()).toBe(true);
          expect(secretData).toBeDefined();
          expect(secretData).toHaveLength(2);
          // Verify secret metadata
          expect(secretData[0].type).toStrictEqual(SecretType.Mnemonic);
          expect(secretData[0].data).toStrictEqual(MOCK_SEED_PHRASE);
          expect(secretData[1].type).toStrictEqual(SecretType.PrivateKey);
          expect(secretData[1].data).toStrictEqual(MOCK_PRIVATE_KEY);
          // Verify storage metadata
          expect(secretData[0].itemId).toBe('srp-item-id');
          expect(secretData[0].dataType).toBe(EncAccountDataType.PrimarySrp);
          expect(secretData[0].createdAt).toBe(
            '00000001-0000-1000-8000-000000000001',
          );
          expect(secretData[1].itemId).toBe('pk-item-id');
          expect(secretData[1].dataType).toBe(
            EncAccountDataType.ImportedPrivateKey,
          );
          expect(secretData[1].createdAt).toBe(
            '00000002-0000-1000-8000-000000000002',
          );

          expect(controller.state.vault).toBeDefined();
          expect(controller.state.vault).not.toStrictEqual(initialState.vault);
          expect(controller.state.vault).not.toStrictEqual({});

          // verify the vault data
          const { encryptedMockVault } = await createMockVault(
            encKey,
            pwEncKey,
            authKeyPair,
            MOCK_PASSWORD,
          );

          const expectedVaultValue = await encryptor.decrypt(
            MOCK_PASSWORD,
            encryptedMockVault,
          );
          const resultedVaultValue = await encryptor.decrypt(
            MOCK_PASSWORD,
            controller.state.vault as string,
          );

          expect(expectedVaultValue).toStrictEqual(resultedVaultValue);
        },
      );
    });

    it('should be able to restore multiple seed phrases from metadata', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
          }),
        },
        async ({ controller, toprfClient, encryptor, baseMessenger }) => {
          // fetch and decrypt the secret data
          const { encKey, pwEncKey, authKeyPair } = mockRecoverEncKey(
            toprfClient,
            MOCK_PASSWORD,
          );

          useMockedMetadataStoreEndpoint(toprfClient);
          const mockSecretDataGet = handleMockSecretDataGet({
            status: 200,
            body: createMockSecretDataGetResponse(
              MULTIPLE_MOCK_SECRET_METADATA,
              MOCK_PASSWORD,
            ),
          });
          const secretData = await baseMessenger.call(
            'SeedlessOnboardingController:restoreVaultWithPassword',
            { password: MOCK_PASSWORD },
          );

          expect(mockSecretDataGet.isDone()).toBe(true);
          expect(secretData).toBeDefined();
          expect(secretData).toHaveLength(3);

          expect(
            secretData.every((item) => item.type === SecretType.Mnemonic),
          ).toBe(true);

          // Sorted: PrimarySrp first, then by createdAt (TIMEUUID timestamp)
          expect(secretData[0].data).toStrictEqual(
            stringToBytes('seedPhrase1'),
          );
          expect(secretData[0].itemId).toBe('srp-1');
          expect(secretData[0].dataType).toBe(EncAccountDataType.PrimarySrp);
          expect(secretData[0].createdAt).toBe(
            '00000001-0000-1000-8000-000000000001',
          );
          expect(secretData[1].data).toStrictEqual(
            stringToBytes('seedPhrase2'),
          );
          expect(secretData[1].itemId).toBe('srp-2');
          expect(secretData[1].dataType).toBe(EncAccountDataType.ImportedSrp);
          expect(secretData[1].createdAt).toBe(
            '00000002-0000-1000-8000-000000000002',
          );
          expect(secretData[2].data).toStrictEqual(
            stringToBytes('seedPhrase3'),
          );
          expect(secretData[2].itemId).toBe('srp-3');
          expect(secretData[2].dataType).toBe(EncAccountDataType.ImportedSrp);
          expect(secretData[2].createdAt).toBe(
            '00000003-0000-1000-8000-000000000003',
          );

          // verify the vault data
          const { encryptedMockVault } = await createMockVault(
            encKey,
            pwEncKey,
            authKeyPair,
            MOCK_PASSWORD,
          );

          const expectedVaultValue = await encryptor.decrypt(
            MOCK_PASSWORD,
            encryptedMockVault,
          );
          const resultedVaultValue = await encryptor.decrypt(
            MOCK_PASSWORD,
            controller.state.vault as string,
          );

          expect(expectedVaultValue).toStrictEqual(resultedVaultValue);
        },
      );
    });

    it('should be able to restore seed phrase backup without groupedAuthConnectionId', async () => {
      await withController(
        {
          state: {
            nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
            userId,
            authConnectionId,
            refreshToken,
            revokeToken,
            accessToken,
            metadataAccessToken,
          },
        },
        async ({
          controller,
          toprfClient,
          initialState,
          encryptor,
          baseMessenger,
        }) => {
          // fetch and decrypt the secret data
          const { encKey, pwEncKey, authKeyPair } = mockRecoverEncKey(
            toprfClient,
            MOCK_PASSWORD,
          );

          useMockedMetadataStoreEndpoint(toprfClient);
          const mockSecretDataGet = handleMockSecretDataGet({
            status: 200,
            body: createMockSecretDataGetResponse(
              [
                {
                  data: MOCK_SEED_PHRASE,
                  type: SecretType.Mnemonic,
                  itemId: 'primary-srp-id',
                  dataType: EncAccountDataType.PrimarySrp,
                  createdAt: '00000001-0000-1000-8000-000000000001',
                },
              ],
              MOCK_PASSWORD,
            ),
          });
          const secretData = await baseMessenger.call(
            'SeedlessOnboardingController:restoreVaultWithPassword',
            { password: MOCK_PASSWORD },
          );

          expect(mockSecretDataGet.isDone()).toBe(true);
          expect(secretData).toBeDefined();
          expect(secretData[0].type).toStrictEqual(SecretType.Mnemonic);
          expect(secretData[0].data).toStrictEqual(MOCK_SEED_PHRASE);
          expect(secretData[0].itemId).toBe('primary-srp-id');
          expect(secretData[0].dataType).toBe(EncAccountDataType.PrimarySrp);
          expect(secretData[0].createdAt).toBe(
            '00000001-0000-1000-8000-000000000001',
          );

          expect(controller.state.vault).toBeDefined();
          expect(controller.state.vault).not.toBe(initialState.vault);
          expect(controller.state.vault).not.toStrictEqual({});

          // verify the vault data
          const { encryptedMockVault } = await createMockVault(
            encKey,
            pwEncKey,
            authKeyPair,
            MOCK_PASSWORD,
          );

          const expectedVaultValue = await encryptor.decrypt(
            MOCK_PASSWORD,
            encryptedMockVault,
          );
          const resultedVaultValue = await encryptor.decrypt(
            MOCK_PASSWORD,
            controller.state.vault as string,
          );

          expect(expectedVaultValue).toStrictEqual(resultedVaultValue);
        },
      );
    });

    it('should be able to retry restoreVaultWithPassword on auth token errors', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            accessToken,
          }),
        },
        async ({
          controller,
          toprfClient,
          initialState,
          encryptor,
          baseMessenger,
        }) => {
          // fetch and decrypt the secret data
          const { encKey, pwEncKey, authKeyPair, recoverEncKeySpy } =
            mockRecoverEncKey(toprfClient, MOCK_PASSWORD, {
              mockRejectOnceWithTokenError: true,
            });

          useMockedMetadataStoreEndpoint(toprfClient);
          const mockSecretDataGet = handleMockSecretDataGet({
            status: 200,
            body: createMockSecretDataGetResponse(
              [
                {
                  data: MOCK_SEED_PHRASE,
                  type: SecretType.Mnemonic,
                  itemId: 'primary-srp-id',
                  dataType: EncAccountDataType.PrimarySrp,
                },
              ],
              MOCK_PASSWORD,
            ),
          });

          const authenticateSpy = vi
            .spyOn(toprfClient, 'authenticate')
            .mockResolvedValue({
              nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
              isNewUser: false,
            });

          const secretData = await baseMessenger.call(
            'SeedlessOnboardingController:restoreVaultWithPassword',
            { password: MOCK_PASSWORD },
          );

          expect(mockSecretDataGet.isDone()).toBe(true);
          expect(secretData).toBeDefined();
          // should call recoverEncKey twice and authenticate once
          expect(recoverEncKeySpy).toHaveBeenCalledTimes(2); // should call recoverEncKey twice for the first fail attempt due to token expired error and the second success attempt
          expect(authenticateSpy).toHaveBeenCalledTimes(1); // should call authenticate once for the token refresh

          expect(secretData[0].type).toStrictEqual(SecretType.Mnemonic);
          expect(secretData[0].data).toStrictEqual(MOCK_SEED_PHRASE);
          expect(secretData[0].itemId).toBe('primary-srp-id');
          expect(secretData[0].dataType).toBe(EncAccountDataType.PrimarySrp);

          expect(controller.state.vault).toBeDefined();
          expect(controller.state.vault).not.toBe(initialState.vault);
          expect(controller.state.vault).not.toStrictEqual({});

          // verify the vault data
          const { encryptedMockVault } = await createMockVault(
            encKey,
            pwEncKey,
            authKeyPair,
            MOCK_PASSWORD,
          );

          const expectedVaultValue = await encryptor.decrypt(
            MOCK_PASSWORD,
            encryptedMockVault,
          );
          const resultedVaultValue = await encryptor.decrypt(
            MOCK_PASSWORD,
            controller.state.vault as string,
          );

          expect(expectedVaultValue).toStrictEqual(resultedVaultValue);
        },
      );
    });

    it('should throw an error if the key recovery failed', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
          }),
        },
        async ({ toprfClient, baseMessenger }) => {
          vi.spyOn(toprfClient, 'recoverEncKey').mockRejectedValueOnce(
            new Error('Failed to recover encryption key'),
          );

          await expect(
            baseMessenger.call(
              'SeedlessOnboardingController:restoreVaultWithPassword',
              { password: 'INCORRECT_PASSWORD' },
            ),
          ).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.LoginFailedError,
          );
        },
      );
    });

    it('should throw an error if failed to decrypt the SeedPhraseBackup data', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
          }),
        },
        async ({ toprfClient, baseMessenger }) => {
          mockRecoverEncKey(toprfClient, MOCK_PASSWORD);

          vi.spyOn(
            toprfClient,
            'fetchAllSecretDataItems',
          ).mockRejectedValueOnce(new Error('Failed to decrypt data'));

          await expect(
            baseMessenger.call(
              'SeedlessOnboardingController:restoreVaultWithPassword',
              { password: 'INCORRECT_PASSWORD' },
            ),
          ).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.FailedToFetchSecretMetadata,
          );
        },
      );
    });

    it('should throw an error if the restored seed phrases are not in the correct shape', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
          }),
        },
        async ({ toprfClient, baseMessenger }) => {
          mockRecoverEncKey(toprfClient, MOCK_PASSWORD);
          // mock the incorrect data shape
          vi.spyOn(
            toprfClient,
            'fetchAllSecretDataItems',
          ).mockResolvedValueOnce([
            {
              data: stringToBytes(JSON.stringify({ key: 'value' })),
              itemId: 'test-item-id',
              version: 'v2',
            },
          ]);
          await expect(
            baseMessenger.call(
              'SeedlessOnboardingController:restoreVaultWithPassword',
              { password: MOCK_PASSWORD },
            ),
          ).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.InvalidSecretMetadata,
          );
        },
      );
    });

    it('should handle TooManyLoginAttempts error', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
          }),
        },
        async ({ toprfClient, baseMessenger }) => {
          vi.spyOn(toprfClient, 'recoverEncKey').mockRejectedValueOnce(
            new TOPRFError(1009, 'Rate limit exceeded', {
              rateLimitDetails: {
                remainingTime: 250,
                message: 'Rate limit in effect',
                lockTime: 300,
                guessCount: 7,
              },
            }),
          );

          await expect(
            baseMessenger.call(
              'SeedlessOnboardingController:restoreVaultWithPassword',
              { password: MOCK_PASSWORD },
            ),
          ).rejects.toStrictEqual(
            new RecoveryError(
              SeedlessOnboardingControllerErrorMessage.TooManyLoginAttempts,
              {
                remainingTime: 250,
                numberOfAttempts: 7,
              },
            ),
          );
        },
      );
    });

    it('should handle IncorrectPassword error', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
          }),
        },
        async ({ toprfClient, baseMessenger }) => {
          vi.spyOn(toprfClient, 'recoverEncKey').mockRejectedValueOnce(
            new TOPRFError(1006, 'Could not derive encryption key'),
          );

          await expect(
            baseMessenger.call(
              'SeedlessOnboardingController:restoreVaultWithPassword',
              { password: MOCK_PASSWORD },
            ),
          ).rejects.toStrictEqual(
            new RecoveryError(
              SeedlessOnboardingControllerErrorMessage.IncorrectPassword,
            ),
          );
        },
      );
    });

    it('should handle Unexpected error during key recovery', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
          }),
        },
        async ({ toprfClient, baseMessenger }) => {
          vi.spyOn(toprfClient, 'recoverEncKey').mockRejectedValueOnce(
            new TOPRFError(1004, 'Insufficient valid responses'),
          );

          await expect(
            baseMessenger.call(
              'SeedlessOnboardingController:restoreVaultWithPassword',
              { password: MOCK_PASSWORD },
            ),
          ).rejects.toStrictEqual(
            new RecoveryError(
              SeedlessOnboardingControllerErrorMessage.LoginFailedError,
            ),
          );
        },
      );
    });

    it('should throw an error if the user does not have encrypted seed phrase metadata', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
          }),
        },
        async ({ controller, initialState, toprfClient, baseMessenger }) => {
          expect(initialState.vault).toBeUndefined();

          mockRecoverEncKey(toprfClient, MOCK_PASSWORD);

          useMockedMetadataStoreEndpoint(toprfClient);
          const mockSecretDataGet = handleMockSecretDataGet({
            status: 200,
            body: {
              success: true,
              data: [],
            },
          });
          await expect(
            baseMessenger.call(
              'SeedlessOnboardingController:restoreVaultWithPassword',
              { password: MOCK_PASSWORD },
            ),
          ).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.NoSecretDataFound,
          );

          expect(mockSecretDataGet.isDone()).toBe(true);
          expect(controller.state.vault).toBeUndefined();
          expect(controller.state.vault).toBe(initialState.vault);
        },
      );
    });

    it('should throw an error if the primary secret data is not a mnemonic', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
          }),
        },
        async ({ toprfClient, baseMessenger }) => {
          mockRecoverEncKey(toprfClient, MOCK_PASSWORD);

          useMockedMetadataStoreEndpoint(toprfClient);
          const mockSecretDataGet = handleMockSecretDataGet({
            status: 200,
            body: createMockSecretDataGetResponse(
              [
                {
                  data: MOCK_PRIVATE_KEY,
                  type: SecretType.PrivateKey,
                  itemId: 'pk-id',
                  dataType: EncAccountDataType.ImportedPrivateKey,
                },
              ],
              MOCK_PASSWORD,
            ),
          });

          await expect(
            baseMessenger.call(
              'SeedlessOnboardingController:restoreVaultWithPassword',
              { password: MOCK_PASSWORD },
            ),
          ).rejects.toMatchObject({
            message:
              SeedlessOnboardingControllerErrorMessage.InvalidPrimarySecretDataType,
            data: [EncAccountDataType.ImportedPrivateKey],
          });

          expect(mockSecretDataGet.isDone()).toBe(true);
        },
      );
    });

    it('should sort PrimarySrp first regardless of createdAt order', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
          }),
        },
        async ({ controller, toprfClient }) => {
          mockRecoverEncKey(toprfClient, MOCK_PASSWORD);

          // PrimarySrp has later createdAt but should still come first
          useMockedMetadataStoreEndpoint(toprfClient);
          const mockSecretDataGet = handleMockSecretDataGet({
            status: 200,
            body: createMockSecretDataGetResponse(
              [
                {
                  data: new Uint8Array(Buffer.from('importedSrp', 'utf-8')),
                  type: SecretType.Mnemonic,
                  itemId: 'imported-srp-id',
                  dataType: EncAccountDataType.ImportedSrp,
                  createdAt: '00000001-0000-1000-8000-000000000001',
                },
                {
                  data: new Uint8Array(Buffer.from('primarySrp', 'utf-8')),
                  type: SecretType.Mnemonic,
                  itemId: 'primary-srp-id',
                  dataType: EncAccountDataType.PrimarySrp,
                  createdAt: '00000002-0000-1000-8000-000000000002',
                },
              ],
              MOCK_PASSWORD,
            ),
          });

          const secretData = await controller.restoreVaultWithPassword({
            password: MOCK_PASSWORD,
          });

          expect(mockSecretDataGet.isDone()).toBe(true);
          expect(secretData).toHaveLength(2);
          // PrimarySrp should be first despite having later createdAt
          expect(secretData[0].dataType).toBe(EncAccountDataType.PrimarySrp);
          expect(secretData[0].data).toStrictEqual(stringToBytes('primarySrp'));
          expect(secretData[1].dataType).toBe(EncAccountDataType.ImportedSrp);
          expect(secretData[1].data).toStrictEqual(
            stringToBytes('importedSrp'),
          );
        },
      );
    });

    it('should fall back to timestamp sorting when createdAt is null (legacy data)', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
          }),
        },
        async ({ controller, toprfClient }) => {
          mockRecoverEncKey(toprfClient, MOCK_PASSWORD);

          // Mixed createdAt: some with TIMEUUID, some without (legacy)
          // Legacy items (null createdAt) should come before items with createdAt
          // to maintain sort transitivity
          useMockedMetadataStoreEndpoint(toprfClient);
          const mockSecretDataGet = handleMockSecretDataGet({
            status: 200,
            body: createMockSecretDataGetResponse(
              [
                {
                  data: new Uint8Array(Buffer.from('srp2', 'utf-8')),
                  timestamp: 200,
                  type: SecretType.Mnemonic,
                  itemId: 'srp-2',
                  // No dataType or createdAt (legacy)
                },
                {
                  data: new Uint8Array(Buffer.from('srp1', 'utf-8')),
                  timestamp: 100,
                  type: SecretType.Mnemonic,
                  itemId: 'srp-1',
                  // No dataType or createdAt (legacy)
                },
                {
                  data: new Uint8Array(
                    Buffer.from('importedWithCreatedAt', 'utf-8'),
                  ),
                  timestamp: 300,
                  type: SecretType.Mnemonic,
                  itemId: 'imported-with-createdAt',
                  dataType: EncAccountDataType.ImportedSrp,
                  createdAt: '00000001-0000-1000-8000-000000000001',
                },
              ],
              MOCK_PASSWORD,
            ),
          });

          const secretData = await controller.restoreVaultWithPassword({
            password: MOCK_PASSWORD,
          });

          expect(mockSecretDataGet.isDone()).toBe(true);
          expect(secretData).toHaveLength(3);
          // Legacy items (no createdAt) sorted by timestamp (oldest first)
          expect(secretData[0].data).toStrictEqual(stringToBytes('srp1'));
          expect(secretData[0].dataType).toBeUndefined();
          expect(secretData[0].createdAt).toBeUndefined();
          expect(secretData[1].data).toStrictEqual(stringToBytes('srp2'));
          expect(secretData[1].dataType).toBeUndefined();
          expect(secretData[1].createdAt).toBeUndefined();
          // Item with createdAt comes after legacy items
          expect(secretData[2].data).toStrictEqual(
            stringToBytes('importedWithCreatedAt'),
          );
          expect(secretData[2].createdAt).toBe(
            '00000001-0000-1000-8000-000000000001',
          );
        },
      );
    });

    it('should promote the primary SRP to first when a legacy non-mnemonic sorts ahead of it (clock skew)', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
          }),
        },
        async ({ controller, toprfClient }) => {
          mockRecoverEncKey(toprfClient, MOCK_PASSWORD);

          // Private key has older timestamp and sorts before the primary SRP
          // (simulates clock skew on a legacy account with no dataType tags)
          useMockedMetadataStoreEndpoint(toprfClient);
          const mockSecretDataGet = handleMockSecretDataGet({
            status: 200,
            body: createMockSecretDataGetResponse(
              [
                {
                  data: MOCK_PRIVATE_KEY,
                  timestamp: 100,
                  type: SecretType.PrivateKey,
                  itemId: 'pk-id',
                  // No dataType (legacy)
                },
                {
                  data: MOCK_SEED_PHRASE,
                  timestamp: 200,
                  type: SecretType.Mnemonic,
                  itemId: 'primary-srp-id',
                  // No dataType (legacy)
                },
              ],
              MOCK_PASSWORD,
            ),
          });

          const secretData = await controller.restoreVaultWithPassword({
            password: MOCK_PASSWORD,
          });

          expect(mockSecretDataGet.isDone()).toBe(true);
          expect(secretData).toHaveLength(2);
          // Primary SRP promoted to first despite private key having older timestamp
          expect(secretData[0].type).toBe(SecretType.Mnemonic);
          expect(secretData[0].data).toStrictEqual(MOCK_SEED_PHRASE);
          expect(secretData[1].type).toBe(SecretType.PrivateKey);
        },
      );
    });

    it('should throw an error if the first item has non-primary dataType', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
          }),
        },
        async ({ toprfClient, baseMessenger }) => {
          mockRecoverEncKey(toprfClient, MOCK_PASSWORD);

          // ImportedSrp as first item (no PrimarySrp) - should throw
          useMockedMetadataStoreEndpoint(toprfClient);
          const mockSecretDataGet = handleMockSecretDataGet({
            status: 200,
            body: createMockSecretDataGetResponse(
              [
                {
                  data: MOCK_SEED_PHRASE,
                  type: SecretType.Mnemonic,
                  itemId: 'imported-srp-id',
                  dataType: EncAccountDataType.ImportedSrp,
                  createdAt: '00000001-0000-1000-8000-000000000001',
                },
              ],
              MOCK_PASSWORD,
            ),
          });

          await expect(
            baseMessenger.call(
              'SeedlessOnboardingController:restoreVaultWithPassword',
              { password: MOCK_PASSWORD },
            ),
          ).rejects.toMatchObject({
            message:
              SeedlessOnboardingControllerErrorMessage.InvalidPrimarySecretDataType,
            data: [EncAccountDataType.ImportedSrp],
          });

          expect(mockSecretDataGet.isDone()).toBe(true);
        },
      );
    });
  });

  describe('submitPassword', () => {
    const MOCK_PASSWORD = 'mock-password';

    it('should be able to unlock the vault with password', async () => {
      const mockToprfEncryptor = createMockToprfEncryptor();

      const MOCK_ENCRYPTION_KEY =
        mockToprfEncryptor.deriveEncKey(MOCK_PASSWORD);
      const MOCK_PASSWORD_ENCRYPTION_KEY =
        mockToprfEncryptor.derivePwEncKey(MOCK_PASSWORD);
      const MOCK_AUTH_KEY_PAIR =
        mockToprfEncryptor.deriveAuthKeyPair(MOCK_PASSWORD);

      const mockResult = await createMockVault(
        MOCK_ENCRYPTION_KEY,
        MOCK_PASSWORD_ENCRYPTION_KEY,
        MOCK_AUTH_KEY_PAIR,
        MOCK_PASSWORD,
      );

      const mockVault = mockResult.encryptedMockVault;
      await withController(
        {
          state: {
            vault: mockVault,
          },
        },
        async ({ controller, baseMessenger }) => {
          await baseMessenger.call(
            'SeedlessOnboardingController:submitPassword',
            MOCK_PASSWORD,
          );

          expect(controller.state.vault).toBe(mockVault);
        },
      );
    });

    it('should identify a primary SRP mismatch after unlocking', async () => {
      const mockToprfEncryptor = createMockToprfEncryptor();
      const mockEncryptionKey = mockToprfEncryptor.deriveEncKey(MOCK_PASSWORD);
      const mockPasswordEncryptionKey =
        mockToprfEncryptor.derivePwEncKey(MOCK_PASSWORD);
      const mockAuthKeyPair =
        mockToprfEncryptor.deriveAuthKeyPair(MOCK_PASSWORD);
      const { encryptedMockVault: mockVault } = await createMockVault(
        mockEncryptionKey,
        mockPasswordEncryptionKey,
        mockAuthKeyPair,
        MOCK_PASSWORD,
      );

      await withController(
        {
          state: {
            vault: mockVault,
          },
        },
        async ({ baseMessenger, toprfClient }) => {
          const exportSeedPhrase = vi.fn().mockResolvedValue(MOCK_SEED_PHRASE);
          const trackEvent = vi.fn();

          baseMessenger.registerActionHandler(
            'KeyringController:exportSeedPhrase',
            exportSeedPhrase,
          );
          baseMessenger.registerActionHandler(
            'AnalyticsController:trackEvent',
            trackEvent,
          );
          const fetchAllSecretDataSpy = vi
            .spyOn(toprfClient, 'fetchAllSecretDataItems')
            .mockResolvedValue([
              {
                data: new SecretMetadata(stringToBytes('remote primary srp'), {
                  timestamp: 1,
                  type: SecretType.Mnemonic,
                }).toBytes(),
                itemId: 'remote-primary-srp',
                version: 'v1',
              },
            ]);

          await baseMessenger.call(
            'SeedlessOnboardingController:submitPassword',
            MOCK_PASSWORD,
          );
          await new Promise((resolve) => setTimeout(resolve, 10));

          expect(fetchAllSecretDataSpy).toHaveBeenCalledTimes(1);
          expect(exportSeedPhrase).toHaveBeenCalledWith({
            password: MOCK_PASSWORD,
          });
          expect(trackEvent).toHaveBeenCalledWith(
            expect.objectContaining({
              name: SeedlessPrimarySrpMismatchEventName,
            }),
          );
        },
      );
    });

    it('should throw error if the vault is missing', async () => {
      await withController(async ({ baseMessenger }) => {
        await expect(
          baseMessenger.call(
            'SeedlessOnboardingController:submitPassword',
            MOCK_PASSWORD,
          ),
        ).rejects.toThrow(SeedlessOnboardingControllerErrorMessage.VaultError);
      });
    });

    it('should throw error if the password is invalid', async () => {
      await withController(
        {
          state: {
            vault: 'MOCK_VAULT',
          },
        },
        async ({ baseMessenger }) => {
          await expect(
            baseMessenger.call(
              'SeedlessOnboardingController:submitPassword',
              // @ts-expect-error intentional test case
              123,
            ),
          ).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.WrongPasswordType,
          );
        },
      );
    });

    it('should throw an error if vault unlocked has invalid authentication data', async () => {
      const mockVault = JSON.stringify({ foo: 'bar', salt: 'baz' });

      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            vault: mockVault,
          }),
        },
        async ({ encryptor, baseMessenger }) => {
          vi.spyOn(encryptor, 'decryptWithKey').mockResolvedValueOnce(
            mockVault,
          );
          await expect(
            baseMessenger.call(
              'SeedlessOnboardingController:submitPassword',
              MOCK_PASSWORD,
            ),
          ).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.InvalidVaultData,
          );
        },
      );
    });

    it('should throw an error if vault unlocked has an unexpected shape', async () => {
      const mockVault = 'corrupted-vault-json';

      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            vault: mockVault,
          }),
        },
        async ({ encryptor, baseMessenger }) => {
          vi.spyOn(encryptor, 'decryptWithDetail').mockResolvedValueOnce({
            vault: mockVault,
            exportedKeyString: 'mock-encryption-key',
            salt: 'mock-salt',
          });
          await expect(
            baseMessenger.call(
              'SeedlessOnboardingController:submitPassword',
              MOCK_PASSWORD,
            ),
          ).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.VaultDataError,
          );

          vi.spyOn(encryptor, 'decryptWithDetail').mockResolvedValueOnce({
            vault: null,
            exportedKeyString: 'mock-encryption-key',
            salt: 'mock-salt',
          });
          await expect(
            baseMessenger.call(
              'SeedlessOnboardingController:submitPassword',
              MOCK_PASSWORD,
            ),
          ).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.VaultDataError,
          );
        },
      );
    });

    it('should throw InvalidRevokeToken if vault data is missing revokeToken', async () => {
      const mockToprfEncryptor = createMockToprfEncryptor();
      const encKey = mockToprfEncryptor.deriveEncKey(MOCK_PASSWORD);
      const pwEncKey = mockToprfEncryptor.derivePwEncKey(MOCK_PASSWORD);
      const authKeyPair = mockToprfEncryptor.deriveAuthKeyPair(MOCK_PASSWORD);
      const encryptor = createMockVaultEncryptor();

      // Build a vault without the revokeToken field.
      const vaultPayload = JSON.stringify({
        toprfEncryptionKey: bytesToBase64(encKey),
        toprfPwEncryptionKey: bytesToBase64(pwEncKey),
        toprfAuthKeyPair: JSON.stringify({
          sk: `0x${authKeyPair.sk.toString(16)}`,
          pk: bytesToBase64(authKeyPair.pk),
        }),
        accessToken,
        // revokeToken intentionally omitted
      });

      const { vault: vaultWithoutRevokeToken, exportedKeyString } =
        await encryptor.encryptWithDetail(MOCK_PASSWORD, vaultPayload);

      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            vault: vaultWithoutRevokeToken,
            vaultEncryptionKey: exportedKeyString,
            vaultEncryptionSalt: JSON.parse(vaultWithoutRevokeToken).salt,
          }),
        },
        async ({ baseMessenger }) => {
          await expect(
            baseMessenger.call(
              'SeedlessOnboardingController:submitPassword',
              MOCK_PASSWORD,
            ),
          ).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.InvalidRevokeToken,
          );
        },
      );
    });
  });

  describe('verifyPassword', () => {
    const MOCK_PASSWORD = 'mock-password';

    it('should not throw an error if the password is valid', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            vault: 'MOCK_VAULT',
          }),
        },
        async ({ encryptor, baseMessenger }) => {
          vi.spyOn(encryptor, 'decrypt').mockResolvedValueOnce('MOCK_VAULT');

          expect(async () => {
            await baseMessenger.call(
              'SeedlessOnboardingController:verifyVaultPassword',
              MOCK_PASSWORD,
            );
          }).not.toThrow();
        },
      );
    });

    it('should throw an error if the password is invalid', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            vault: 'MOCK_VAULT',
          }),
        },
        async ({ encryptor, baseMessenger }) => {
          vi.spyOn(encryptor, 'decrypt').mockRejectedValueOnce(
            new Error('Incorrect password'),
          );

          await expect(
            baseMessenger.call(
              'SeedlessOnboardingController:verifyVaultPassword',
              MOCK_PASSWORD,
            ),
          ).rejects.toThrow('Incorrect password');
        },
      );
    });

    it('should throw an error if the vault is missing', async () => {
      await withController(async ({ baseMessenger }) => {
        await expect(
          baseMessenger.call(
            'SeedlessOnboardingController:verifyVaultPassword',
            MOCK_PASSWORD,
          ),
        ).rejects.toThrow(SeedlessOnboardingControllerErrorMessage.VaultError);
      });
    });
  });

  describe('updateBackupMetadataState', () => {
    const MOCK_PASSWORD = 'mock-password';
    let MOCK_VAULT: string;
    let MOCK_VAULT_ENCRYPTION_KEY: string;
    let MOCK_VAULT_ENCRYPTION_SALT: string;

    beforeEach(async () => {
      const mockToprfEncryptor = createMockToprfEncryptor();

      const MOCK_ENCRYPTION_KEY =
        mockToprfEncryptor.deriveEncKey(MOCK_PASSWORD);
      const MOCK_PASSWORD_ENCRYPTION_KEY =
        mockToprfEncryptor.derivePwEncKey(MOCK_PASSWORD);
      const MOCK_AUTH_KEY_PAIR =
        mockToprfEncryptor.deriveAuthKeyPair(MOCK_PASSWORD);

      const mockResult = await createMockVault(
        MOCK_ENCRYPTION_KEY,
        MOCK_PASSWORD_ENCRYPTION_KEY,
        MOCK_AUTH_KEY_PAIR,
        MOCK_PASSWORD,
      );

      MOCK_VAULT = mockResult.encryptedMockVault;
      MOCK_VAULT_ENCRYPTION_KEY = mockResult.vaultEncryptionKey;
      MOCK_VAULT_ENCRYPTION_SALT = mockResult.vaultEncryptionSalt;
    });

    it('should be able to update the backup metadata state', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            vault: MOCK_VAULT,
            vaultEncryptionKey: MOCK_VAULT_ENCRYPTION_KEY,
            vaultEncryptionSalt: MOCK_VAULT_ENCRYPTION_SALT,
          }),
        },
        async ({ controller, baseMessenger }) => {
          await baseMessenger.call(
            'SeedlessOnboardingController:submitPassword',
            MOCK_PASSWORD,
          );

          baseMessenger.call(
            'SeedlessOnboardingController:updateBackupMetadataState',
            {
              keyringId: MOCK_KEYRING_ID,
              data: MOCK_SEED_PHRASE,
              type: SecretType.Mnemonic,
            },
          );
          const MOCK_SEED_PHRASE_HASH = keccak256AndHexify(MOCK_SEED_PHRASE);
          expect(controller.state.socialBackupsMetadata).toStrictEqual([
            {
              type: SecretType.Mnemonic,
              keyringId: MOCK_KEYRING_ID,
              hash: MOCK_SEED_PHRASE_HASH,
            },
          ]);
        },
      );
    });

    it('should not update the backup metadata state if the provided keyringId is already in the state', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            vault: MOCK_VAULT,
            vaultEncryptionKey: MOCK_VAULT_ENCRYPTION_KEY,
            vaultEncryptionSalt: MOCK_VAULT_ENCRYPTION_SALT,
          }),
        },
        async ({ controller, baseMessenger }) => {
          await baseMessenger.call(
            'SeedlessOnboardingController:submitPassword',
            MOCK_PASSWORD,
          );

          baseMessenger.call(
            'SeedlessOnboardingController:updateBackupMetadataState',
            {
              keyringId: MOCK_KEYRING_ID,
              data: MOCK_SEED_PHRASE,
              type: SecretType.Mnemonic,
            },
          );
          const MOCK_SEED_PHRASE_HASH = keccak256AndHexify(MOCK_SEED_PHRASE);
          expect(controller.state.socialBackupsMetadata).toStrictEqual([
            {
              type: SecretType.Mnemonic,
              keyringId: MOCK_KEYRING_ID,
              hash: MOCK_SEED_PHRASE_HASH,
            },
          ]);

          baseMessenger.call(
            'SeedlessOnboardingController:updateBackupMetadataState',
            {
              keyringId: MOCK_KEYRING_ID,
              data: MOCK_SEED_PHRASE,
              type: SecretType.Mnemonic,
            },
          );
          expect(controller.state.socialBackupsMetadata).toStrictEqual([
            {
              type: SecretType.Mnemonic,
              keyringId: MOCK_KEYRING_ID,
              hash: MOCK_SEED_PHRASE_HASH,
            },
          ]);
        },
      );
    });

    it('should be able to update the backup metadata state with an array of backups', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            vault: MOCK_VAULT,
            vaultEncryptionKey: MOCK_VAULT_ENCRYPTION_KEY,
            vaultEncryptionSalt: MOCK_VAULT_ENCRYPTION_SALT,
          }),
        },
        async ({ controller, baseMessenger }) => {
          await baseMessenger.call(
            'SeedlessOnboardingController:submitPassword',
            MOCK_PASSWORD,
          );
          const MOCK_SEED_PHRASE_2 = stringToBytes('mock-seed-phrase-2');
          const MOCK_KEYRING_ID_2 = 'mock-keyring-id-2';

          baseMessenger.call(
            'SeedlessOnboardingController:updateBackupMetadataState',
            [
              {
                keyringId: MOCK_KEYRING_ID,
                data: MOCK_SEED_PHRASE,
                type: SecretType.Mnemonic,
              },
              {
                keyringId: MOCK_KEYRING_ID_2,
                data: MOCK_SEED_PHRASE_2,
                type: SecretType.Mnemonic,
              },
            ],
          );
          const MOCK_SEED_PHRASE_HASH = keccak256AndHexify(MOCK_SEED_PHRASE);
          const MOCK_SEED_PHRASE_2_HASH =
            keccak256AndHexify(MOCK_SEED_PHRASE_2);
          expect(controller.state.socialBackupsMetadata).toStrictEqual([
            {
              keyringId: MOCK_KEYRING_ID,
              hash: MOCK_SEED_PHRASE_HASH,
              type: SecretType.Mnemonic,
            },
            {
              keyringId: MOCK_KEYRING_ID_2,
              hash: MOCK_SEED_PHRASE_2_HASH,
              type: SecretType.Mnemonic,
            },
          ]);
        },
      );
    });
  });

  describe('changePassword', () => {
    const MOCK_PASSWORD = 'mock-password';
    const NEW_MOCK_PASSWORD = 'new-mock-password';

    it('should be able to update new password', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
          }),
        },
        async ({ controller, toprfClient, baseMessenger }) => {
          await mockCreateToprfKeyAndBackupSeedPhrase(
            toprfClient,
            controller,
            baseMessenger,
            MOCK_PASSWORD,
            MOCK_SEED_PHRASE,
            MOCK_KEYRING_ID,
          );

          // verify the vault data before update password
          expect(controller.state.vault).toBeDefined();
          expect(controller.state.authPubKey).toBeDefined();

          mockFetchAuthPubKey(
            toprfClient,
            base64ToBytes(controller.state.authPubKey as string),
          );
          const vaultBeforeUpdatePassword = controller.state.vault;
          const {
            toprfEncryptionKey: oldEncKey,
            toprfAuthKeyPair: oldAuthKeyPair,
          } = await decryptVault(
            vaultBeforeUpdatePassword as string,
            MOCK_PASSWORD,
          );

          // mock the recover enc key
          mockRecoverEncKey(toprfClient, MOCK_PASSWORD);

          // mock the change enc key
          const { encKey: newEncKey, authKeyPair: newAuthKeyPair } =
            mockChangeEncKey(toprfClient, NEW_MOCK_PASSWORD);

          // Observe lifecycle transitions as the password change progresses:
          // REMOTE_PASSWORD_PENDING is written before the remote mutation,
          // LOCAL_STATE_PENDING after it succeeds, then
          // LOCAL_PASSWORD_PENDING once the local vault is rewritten.
          const observedPhaseTransitions: (
            | SeedlessOnboardingCheckpoint
            | undefined
          )[] = [];
          let previousPhase = getLifecyclePhase(controller.state);
          baseMessenger.subscribe(
            'SeedlessOnboardingController:stateChange',
            (state) => {
              const phase = getLifecyclePhase(state);
              if (phase !== previousPhase) {
                observedPhaseTransitions.push(phase);
              }
              previousPhase = phase;
            },
          );

          await baseMessenger.call(
            'SeedlessOnboardingController:changePassword',
            NEW_MOCK_PASSWORD,
            MOCK_PASSWORD,
          );

          // verify the vault after update password
          const vaultAfterUpdatePassword = controller.state.vault;
          const {
            toprfEncryptionKey: newEncKeyFromVault,
            toprfAuthKeyPair: newAuthKeyPairFromVault,
          } = await decryptVault(
            vaultAfterUpdatePassword as string,
            NEW_MOCK_PASSWORD,
          );

          // verify that the encryption key and auth key pair are updated
          expect(newEncKeyFromVault).not.toStrictEqual(oldEncKey);
          expect(newAuthKeyPairFromVault.sk).not.toStrictEqual(
            oldAuthKeyPair.sk,
          );
          expect(newAuthKeyPairFromVault.pk).not.toStrictEqual(
            oldAuthKeyPair.pk,
          );

          // verify the vault data is updated with the new encryption key and auth key pair
          expect(newEncKeyFromVault).toStrictEqual(newEncKey);
          expect(newAuthKeyPairFromVault.sk).toStrictEqual(newAuthKeyPair.sk);
          expect(newAuthKeyPairFromVault.pk).toStrictEqual(newAuthKeyPair.pk);

          // The lifecycle advances through every phase in order and ends on
          // LOCAL_PASSWORD_PENDING, signalling the local rewrite completed.
          expect(observedPhaseTransitions).toStrictEqual([
            SeedlessOnboardingCheckpoint.RemotePasswordPending,
            SeedlessOnboardingCheckpoint.LocalStatePending,
            SeedlessOnboardingCheckpoint.LocalPasswordPending,
          ]);
          expect(getLifecyclePhase(controller.state)).toBe(
            SeedlessOnboardingCheckpoint.LocalPasswordPending,
          );
          expect(controller.state.seedlessOperationLifecycle).toStrictEqual({
            operation: SeedlessOnboardingOperation.PasswordChange,
            checkpoint: SeedlessOnboardingCheckpoint.LocalPasswordPending,
          });
        },
      );
    });

    it('should set LOCAL_PASSWORD_PENDING and the re-encrypted keyring key in the same state update', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
          }),
        },
        async ({ controller, toprfClient, baseMessenger }) => {
          await newUserSetup(
            toprfClient,
            controller,
            baseMessenger,
            MOCK_PASSWORD,
          );
          const oldEncryptedKeyringEncryptionKey =
            controller.state.encryptedKeyringEncryptionKey;

          mockFetchAuthPubKey(
            toprfClient,
            base64ToBytes(controller.state.authPubKey as string),
          );
          mockRecoverEncKey(toprfClient, MOCK_PASSWORD);
          mockChangeEncKey(toprfClient, NEW_MOCK_PASSWORD);

          // Capture the encryptedKeyringEncryptionKey value at the moment
          // LOCAL_PASSWORD_PENDING first appears. If the phase and the
          // re-encrypted key are written in the same update, this equals
          // the final value; if they are separate updates, it is the stale
          // (pre-re-encryption) value.
          let keyAtLocalKeyringPending: string | undefined;
          baseMessenger.subscribe(
            'SeedlessOnboardingController:stateChange',
            (state) => {
              if (
                getLifecyclePhase(state) ===
                  SeedlessOnboardingCheckpoint.LocalPasswordPending &&
                keyAtLocalKeyringPending === undefined
              ) {
                keyAtLocalKeyringPending = state.encryptedKeyringEncryptionKey;
              }
            },
          );

          await baseMessenger.call(
            'SeedlessOnboardingController:changePassword',
            NEW_MOCK_PASSWORD,
            MOCK_PASSWORD,
          );

          expect(getLifecyclePhase(controller.state)).toBe(
            SeedlessOnboardingCheckpoint.LocalPasswordPending,
          );
          // The phase and the re-encrypted key are set in one update, so the
          // key at the moment the phase advances is already the new one.
          expect(keyAtLocalKeyringPending).toStrictEqual(
            controller.state.encryptedKeyringEncryptionKey,
          );
          expect(keyAtLocalKeyringPending).not.toStrictEqual(
            oldEncryptedKeyringEncryptionKey,
          );
        },
      );
    });

    it('should be able to update new password without groupedAuthConnectionId', async () => {
      await withController(
        {
          state: {
            nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
            userId,
            authConnectionId,
            authPubKey: MOCK_AUTH_PUB_KEY,
            refreshToken,
            revokeToken,
            accessToken,
            metadataAccessToken,
          },
        },
        async ({ controller, toprfClient, baseMessenger }) => {
          await mockCreateToprfKeyAndBackupSeedPhrase(
            toprfClient,
            controller,
            baseMessenger,
            MOCK_PASSWORD,
            MOCK_SEED_PHRASE,
            MOCK_KEYRING_ID,
          );

          // verify the vault data before update password
          expect(controller.state.vault).toBeDefined();
          expect(controller.state.authPubKey).toBeDefined();

          mockFetchAuthPubKey(
            toprfClient,
            base64ToBytes(controller.state.authPubKey as string),
          );

          const vaultBeforeUpdatePassword = controller.state.vault;
          const {
            toprfEncryptionKey: oldEncKey,
            toprfAuthKeyPair: oldAuthKeyPair,
          } = await decryptVault(
            vaultBeforeUpdatePassword as string,
            MOCK_PASSWORD,
          );

          // mock the recover enc key
          mockRecoverEncKey(toprfClient, MOCK_PASSWORD);

          // mock the change enc key
          const { encKey: newEncKey, authKeyPair: newAuthKeyPair } =
            mockChangeEncKey(toprfClient, NEW_MOCK_PASSWORD);

          await baseMessenger.call(
            'SeedlessOnboardingController:changePassword',
            NEW_MOCK_PASSWORD,
            MOCK_PASSWORD,
          );

          // verify the vault after update password
          const vaultAfterUpdatePassword = controller.state.vault;
          const {
            toprfEncryptionKey: newEncKeyFromVault,
            toprfAuthKeyPair: newAuthKeyPairFromVault,
          } = await decryptVault(
            vaultAfterUpdatePassword as string,
            NEW_MOCK_PASSWORD,
          );

          // verify that the encryption key and auth key pair are updated
          expect(newEncKeyFromVault).not.toStrictEqual(oldEncKey);
          expect(newAuthKeyPairFromVault.sk).not.toStrictEqual(
            oldAuthKeyPair.sk,
          );
          expect(newAuthKeyPairFromVault.pk).not.toStrictEqual(
            oldAuthKeyPair.pk,
          );

          // verify the vault data is updated with the new encryption key and auth key pair
          expect(newEncKeyFromVault).toStrictEqual(newEncKey);
          expect(newAuthKeyPairFromVault.sk).toStrictEqual(newAuthKeyPair.sk);
          expect(newAuthKeyPairFromVault.pk).toStrictEqual(newAuthKeyPair.pk);

          expect(getLifecyclePhase(controller.state)).toBe(
            SeedlessOnboardingCheckpoint.LocalPasswordPending,
          );
        },
      );
    });

    it('should throw an error if the controller is locked', async () => {
      await withController(async ({ controller, baseMessenger }) => {
        await expect(
          baseMessenger.call(
            'SeedlessOnboardingController:changePassword',
            NEW_MOCK_PASSWORD,
            MOCK_PASSWORD,
          ),
        ).rejects.toThrow(
          SeedlessOnboardingControllerErrorMessage.ControllerLocked,
        );

        // No lifecycle is written when the controller rejects up front.
        expect(controller.state.seedlessOperationLifecycle).toBeUndefined();
      });
    });

    it('should reject a second password change while one is already in progress', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
            passwordChangePhase:
              SeedlessOnboardingCheckpoint.RemotePasswordPending,
          }),
        },
        async ({ controller, toprfClient, baseMessenger }) => {
          await mockCreateToprfKeyAndBackupSeedPhrase(
            toprfClient,
            controller,
            baseMessenger,
            MOCK_PASSWORD,
            MOCK_SEED_PHRASE,
            MOCK_KEYRING_ID,
          );

          // A previous change left the lifecycle set (e.g. a
          // crash after the remote commit). Recovery has not finished, so a
          // fresh change must not start.
          expect(getLifecyclePhase(controller.state)).toBe(
            SeedlessOnboardingCheckpoint.RemotePasswordPending,
          );

          await expect(
            baseMessenger.call(
              'SeedlessOnboardingController:changePassword',
              NEW_MOCK_PASSWORD,
              MOCK_PASSWORD,
            ),
          ).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.PasswordChangeInProgress,
          );

          // The guard must not mutate the persisted phase.
          expect(getLifecyclePhase(controller.state)).toBe(
            SeedlessOnboardingCheckpoint.RemotePasswordPending,
          );
        },
      );
    });

    it('should throw error if password is outdated', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            authPubKey: MOCK_AUTH_PUB_KEY_OUTDATED,
            withMockAuthenticatedUser: true,
          }),
        },
        async ({ controller, toprfClient, baseMessenger }) => {
          await mockCreateToprfKeyAndBackupSeedPhrase(
            toprfClient,
            controller,
            baseMessenger,
            MOCK_PASSWORD,
            MOCK_SEED_PHRASE,
            MOCK_KEYRING_ID,
          );
          mockFetchAuthPubKey(toprfClient);

          // mock the recover enc key
          mockRecoverEncKey(toprfClient, MOCK_PASSWORD);

          await expect(
            baseMessenger.call(
              'SeedlessOnboardingController:changePassword',
              NEW_MOCK_PASSWORD,
              MOCK_PASSWORD,
            ),
          ).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.FailedToChangePassword,
          );

          // The outdated-password check rejects before the first lifecycle
          // write (REMOTE_PASSWORD_PENDING), so there is nothing to recover
          // and the lifecycle stays unset.
          expect(controller.state.seedlessOperationLifecycle).toBeUndefined();
        },
      );
    });

    it('should throw an error if failed to change password', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
          }),
        },
        async ({ controller, toprfClient, baseMessenger }) => {
          await mockCreateToprfKeyAndBackupSeedPhrase(
            toprfClient,
            controller,
            baseMessenger,
            MOCK_PASSWORD,
            MOCK_SEED_PHRASE,
            MOCK_KEYRING_ID,
          );

          mockFetchAuthPubKey(
            toprfClient,
            base64ToBytes(controller.state.authPubKey as string),
          );

          // mock the recover enc key
          mockRecoverEncKey(toprfClient, MOCK_PASSWORD);

          const changeEncKeySpy = vi
            .spyOn(toprfClient, 'changeEncKey')
            .mockRejectedValueOnce(
              new Error('Failed to change encryption key'),
            );

          await expect(
            baseMessenger.call(
              'SeedlessOnboardingController:changePassword',
              NEW_MOCK_PASSWORD,
              MOCK_PASSWORD,
            ),
          ).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.FailedToChangePassword,
          );
          expect(changeEncKeySpy).toHaveBeenCalledTimes(1);

          // The lifecycle was advanced to REMOTE_PASSWORD_PENDING before the
          // remote mutation, so on remote failure that phase is preserved as
          // the recovery signal. The client performs an authoritative
          // password-outdated check to decide the branch; the controller does
          // not clear it.
          expect(getLifecyclePhase(controller.state)).toBe(
            SeedlessOnboardingCheckpoint.RemotePasswordPending,
          );
        },
      );
    });

    it('should not call recoverEncKey when vault data is available and keyIndex is returned from fetchAuthPubKey', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
          }),
        },
        async ({ controller, toprfClient, baseMessenger }) => {
          await mockCreateToprfKeyAndBackupSeedPhrase(
            toprfClient,
            controller,
            baseMessenger,
            MOCK_PASSWORD,
            MOCK_SEED_PHRASE,
            MOCK_KEYRING_ID,
          );

          const LATEST_KEY_INDEX = 5;

          // Mock fetchAuthPubKey to return a specific key index
          mockFetchAuthPubKey(
            toprfClient,
            base64ToBytes(controller.state.authPubKey as string),
            LATEST_KEY_INDEX,
          );

          const recoverEncKeySpy = vi.spyOn(toprfClient, 'recoverEncKey');

          mockChangeEncKey(toprfClient, NEW_MOCK_PASSWORD);

          const changeEncKeySpy = vi.spyOn(toprfClient, 'changeEncKey');

          // Call changePassword (now without keyIndex parameter)
          await baseMessenger.call(
            'SeedlessOnboardingController:changePassword',
            NEW_MOCK_PASSWORD,
            MOCK_PASSWORD,
          );

          // Verify that recoverEncKey was NOT called since vault data is available and key index is provided
          expect(recoverEncKeySpy).not.toHaveBeenCalled();

          // Verify that changeEncKey was called with the fetched key index
          expect(changeEncKeySpy).toHaveBeenCalledWith(
            expect.objectContaining({
              newKeyShareIndex: LATEST_KEY_INDEX,
              newPassword: NEW_MOCK_PASSWORD,
            }),
          );
        },
      );
    });

    it('should pass transformDataItems to changeEncKey that sorts secret data', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
          }),
        },
        async ({ controller, toprfClient, baseMessenger }) => {
          await mockCreateToprfKeyAndBackupSeedPhrase(
            toprfClient,
            controller,
            baseMessenger,
            MOCK_PASSWORD,
            MOCK_SEED_PHRASE,
            MOCK_KEYRING_ID,
          );

          mockFetchAuthPubKey(
            toprfClient,
            base64ToBytes(controller.state.authPubKey as string),
          );

          mockChangeEncKey(toprfClient, NEW_MOCK_PASSWORD);

          const changeEncKeySpy = vi.spyOn(toprfClient, 'changeEncKey');

          await baseMessenger.call(
            'SeedlessOnboardingController:changePassword',
            NEW_MOCK_PASSWORD,
            MOCK_PASSWORD,
          );

          expect(changeEncKeySpy).toHaveBeenCalledWith(
            expect.objectContaining({
              transformDataItems: expect.any(Function),
            }),
          );

          const { transformDataItems } = changeEncKeySpy.mock.calls[0][0];
          expect(transformDataItems).toBeDefined();

          const importedSrp2 = stringToBytes('imported-seed-phrase-2');
          const importedSrp3 = stringToBytes('imported-seed-phrase-3');

          const unsortedItems = [
            {
              data: new SecretMetadata(importedSrp3, {
                dataType: EncAccountDataType.ImportedSrp,
                timestamp: 30,
              }).toBytes(),
              dataType: EncAccountDataType.ImportedSrp,
              version: 'v2' as const,
              createdAt: '00000003-0000-1000-8000-000000000003',
              itemId: 'srp-3',
            },
            {
              data: new SecretMetadata(MOCK_SEED_PHRASE, {
                dataType: EncAccountDataType.PrimarySrp,
                timestamp: 10,
              }).toBytes(),
              dataType: EncAccountDataType.PrimarySrp,
              version: 'v2' as const,
              createdAt: '00000001-0000-1000-8000-000000000001',
              itemId: 'srp-1',
            },
            {
              data: new SecretMetadata(importedSrp2, {
                dataType: EncAccountDataType.ImportedSrp,
                timestamp: 20,
              }).toBytes(),
              dataType: EncAccountDataType.ImportedSrp,
              version: 'v2' as const,
              createdAt: '00000002-0000-1000-8000-000000000002',
              itemId: 'srp-2',
            },
          ];

          const transformed = transformDataItems?.(unsortedItems);

          const parseSecretData = (raw: Uint8Array): Uint8Array =>
            SecretMetadata.fromRawMetadata<Uint8Array>(raw, {}).data;

          expect(transformed).toHaveLength(3);
          expect(transformed?.[0].dataType).toBe(EncAccountDataType.PrimarySrp);
          expect(
            parseSecretData(transformed?.[0].data as Uint8Array),
          ).toStrictEqual(MOCK_SEED_PHRASE);
          expect(
            parseSecretData(transformed?.[1].data as Uint8Array),
          ).toStrictEqual(importedSrp2);
          expect(
            parseSecretData(transformed?.[2].data as Uint8Array),
          ).toStrictEqual(importedSrp3);
          expect(transformed?.[0].version).toBe('v2');

          const legacyItem = {
            data: new SecretMetadata(MOCK_SEED_PHRASE, {
              type: SecretType.Mnemonic,
              timestamp: 10,
            }).toBytes(),
            dataType: undefined,
            version: 'v2' as const,
            itemId: 'legacy-srp',
          };

          const [legacyTransformed] = transformDataItems?.([legacyItem]) ?? [];
          expect(legacyTransformed?.version).toBe('v1');

          expect(() =>
            transformDataItems?.([
              ...unsortedItems,
              {
                data: stringToBytes('control'),
                dataType: EncAccountDataType.EnvelopeControl,
                version: 'v2' as const,
                itemId: 'control',
              },
            ]),
          ).toThrow(
            SeedlessOnboardingControllerErrorMessage.EnvelopeVaultRequiresEnvelopePasswordChange,
          );
        },
      );
    });

    it('should call recoverEncKey when keyIndex is missing', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
          }),
        },
        async ({ controller, toprfClient, baseMessenger }) => {
          await mockCreateToprfKeyAndBackupSeedPhrase(
            toprfClient,
            controller,
            baseMessenger,
            MOCK_PASSWORD,
            MOCK_SEED_PHRASE,
            MOCK_KEYRING_ID,
          );

          // Mock fetchAuthPubKey to return falsy keyIndex (simulating missing latestKeyIndex)
          // This will cause newKeyShareIndex to be falsy, triggering the recovery path
          vi.spyOn(toprfClient, 'fetchAuthPubKey').mockResolvedValueOnce({
            authPubKey: base64ToBytes(controller.state.authPubKey as string),
            keyIndex: 0, // This is falsy and will trigger the recovery path
          });

          const recoverEncKeySpy = vi.spyOn(toprfClient, 'recoverEncKey');
          const { encKey, pwEncKey, authKeyPair } = mockRecoverEncKey(
            toprfClient,
            MOCK_PASSWORD,
          );

          mockChangeEncKey(toprfClient, NEW_MOCK_PASSWORD);

          const changeEncKeySpy = vi.spyOn(toprfClient, 'changeEncKey');

          // Call changePassword
          await baseMessenger.call(
            'SeedlessOnboardingController:changePassword',
            NEW_MOCK_PASSWORD,
            MOCK_PASSWORD,
          );

          // Verify that recoverEncKey was called due to missing keyIndex
          expect(recoverEncKeySpy).toHaveBeenCalledWith(
            expect.objectContaining({
              password: MOCK_PASSWORD,
            }),
          );

          // Verify that changeEncKey was called with recovered data
          expect(changeEncKeySpy).toHaveBeenCalledWith(
            expect.objectContaining({
              oldEncKey: encKey,
              oldPwEncKey: pwEncKey,
              oldAuthKeyPair: authKeyPair,
              newPassword: NEW_MOCK_PASSWORD,
            }),
          );
        },
      );
    });

    it('should throw FailedToFetchAuthPubKey error when fetchAuthPubKey fails', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
          }),
        },
        async ({ controller, toprfClient, baseMessenger }) => {
          await mockCreateToprfKeyAndBackupSeedPhrase(
            toprfClient,
            controller,
            baseMessenger,
            MOCK_PASSWORD,
            MOCK_SEED_PHRASE,
            MOCK_KEYRING_ID,
          );

          // Mock fetchAuthPubKey to reject with an error
          vi.spyOn(toprfClient, 'fetchAuthPubKey').mockRejectedValueOnce(
            new Error('Network error'),
          );

          await expect(
            baseMessenger.call(
              'SeedlessOnboardingController:changePassword',
              NEW_MOCK_PASSWORD,
              MOCK_PASSWORD,
            ),
          ).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.FailedToChangePassword,
          );

          // The fetch failure rejects before the first lifecycle write
          // (REMOTE_PASSWORD_PENDING), so there is nothing to recover and the
          // lifecycle stays unset.
          expect(controller.state.seedlessOperationLifecycle).toBeUndefined();
        },
      );
    });

    describe('completePasswordChange', () => {
      it('saves the outdated password cache as in sync when the lifecycle completes', async () => {
        await withController(
          {
            state: {
              seedlessOperationLifecycle: {
                operation: SeedlessOnboardingOperation.PasswordChange,
                checkpoint: SeedlessOnboardingCheckpoint.KeySyncPending,
              },
              passwordOutdatedCache: {
                isExpiredPwd: true,
                timestamp: 1,
              },
            },
          },
          async ({ controller }) => {
            await controller.completePasswordChange();

            expect(controller.state.seedlessOperationLifecycle).toBeUndefined();
            expect(controller.state.passwordOutdatedCache).toStrictEqual({
              isExpiredPwd: false,
              timestamp: expect.any(Number),
            });
          },
        );
      });

      it('keeps the outdated password cache when completion is a no-op', async () => {
        const passwordOutdatedCache = {
          isExpiredPwd: true,
          timestamp: 1,
        };

        await withController(
          {
            state: {
              seedlessOperationLifecycle: {
                operation: SeedlessOnboardingOperation.PasswordChange,
                checkpoint: SeedlessOnboardingCheckpoint.LocalPasswordPending,
              },
              passwordOutdatedCache,
            },
          },
          async ({ controller }) => {
            await controller.completePasswordChange();

            expect(controller.state.passwordOutdatedCache).toStrictEqual(
              passwordOutdatedCache,
            );
            expect(getLifecyclePhase(controller.state)).toBe(
              SeedlessOnboardingCheckpoint.LocalPasswordPending,
            );
          },
        );
      });

      it('clears an in-progress lifecycle', async () => {
        await withController(
          {
            state: getMockInitialControllerState({
              withMockAuthenticatedUser: true,
              passwordChangePhase: SeedlessOnboardingCheckpoint.KeySyncPending,
            }),
          },
          async ({ controller }) => {
            await controller.completePasswordChange();

            expect(controller.state.seedlessOperationLifecycle).toBeUndefined();
          },
        );
      });

      it('clears a password-sync lifecycle', async () => {
        await withController(
          {
            state: {
              seedlessOperationLifecycle: {
                operation: SeedlessOnboardingOperation.PasswordSync,
                checkpoint: SeedlessOnboardingCheckpoint.KeySyncPending,
              },
            },
          },
          async ({ controller }) => {
            await controller.completePasswordChange();

            expect(controller.state.seedlessOperationLifecycle).toBeUndefined();
          },
        );
      });

      it.each([
        SeedlessOnboardingCheckpoint.RemotePasswordPending,
        SeedlessOnboardingCheckpoint.LocalStatePending,
        SeedlessOnboardingCheckpoint.LocalPasswordPending,
      ])('is a no-op when the checkpoint is %s', async (checkpoint) => {
        await withController(
          {
            state: getMockInitialControllerState({
              withMockAuthenticatedUser: true,
              passwordChangePhase: checkpoint,
            }),
          },
          async ({ controller }) => {
            await controller.completePasswordChange();

            expect(getLifecyclePhase(controller.state)).toBe(checkpoint);
          },
        );
      });

      it('is a no-op for a lifecycle that is not a password operation', async () => {
        await withController(
          {
            state: {
              seedlessOperationLifecycle: {
                operation: SeedlessOnboardingOperation.CreateNewAccount,
                checkpoint: SeedlessOnboardingCheckpoint.KeySyncPending,
              },
            },
          },
          async ({ controller }) => {
            await controller.completePasswordChange();

            expect(controller.state.seedlessOperationLifecycle).toStrictEqual({
              operation: SeedlessOnboardingOperation.CreateNewAccount,
              checkpoint: SeedlessOnboardingCheckpoint.KeySyncPending,
            });
          },
        );
      });

      it('is a no-op when no change is in progress', async () => {
        await withController(
          {
            state: getMockInitialControllerState({
              withMockAuthenticatedUser: true,
            }),
          },
          async ({ controller }) => {
            await controller.completePasswordChange();

            expect(controller.state.seedlessOperationLifecycle).toBeUndefined();
          },
        );
      });
    });

    describe('markPasswordChangeKeySyncPending', () => {
      it('advances the lifecycle to KEY_SYNC_PENDING', async () => {
        await withController(
          {
            state: getMockInitialControllerState({
              withMockAuthenticatedUser: true,
              passwordChangePhase:
                SeedlessOnboardingCheckpoint.LocalPasswordPending,
            }),
          },
          async ({ controller }) => {
            await controller.markPasswordChangeKeySyncPending();

            expect(getLifecyclePhase(controller.state)).toBe(
              SeedlessOnboardingCheckpoint.KeySyncPending,
            );
          },
        );
      });

      it('is a no-op when already KEY_SYNC_PENDING', async () => {
        await withController(
          {
            state: getMockInitialControllerState({
              withMockAuthenticatedUser: true,
              passwordChangePhase: SeedlessOnboardingCheckpoint.KeySyncPending,
            }),
          },
          async ({ controller }) => {
            await controller.markPasswordChangeKeySyncPending();

            expect(getLifecyclePhase(controller.state)).toBe(
              SeedlessOnboardingCheckpoint.KeySyncPending,
            );
          },
        );
      });

      it('is a no-op when there is no lifecycle', async () => {
        await withController(
          {
            state: getMockInitialControllerState({
              withMockAuthenticatedUser: true,
            }),
          },
          async ({ controller }) => {
            await controller.markPasswordChangeKeySyncPending();

            expect(controller.state.seedlessOperationLifecycle).toBeUndefined();
          },
        );
      });

      it.each([
        SeedlessOnboardingCheckpoint.RemotePasswordPending,
        SeedlessOnboardingCheckpoint.LocalStatePending,
      ])('is a no-op when the checkpoint is %s', async (checkpoint) => {
        await withController(
          {
            state: getMockInitialControllerState({
              withMockAuthenticatedUser: true,
              passwordChangePhase: checkpoint,
            }),
          },
          async ({ controller }) => {
            await controller.markPasswordChangeKeySyncPending();

            expect(getLifecyclePhase(controller.state)).toBe(checkpoint);
          },
        );
      });

      it('is a no-op when LOCAL_PASSWORD_PENDING belongs to another operation', async () => {
        await withController(
          {
            state: {
              seedlessOperationLifecycle: {
                operation: SeedlessOnboardingOperation.CreateNewAccount,
                checkpoint: SeedlessOnboardingCheckpoint.LocalPasswordPending,
              },
            },
          },
          async ({ controller }) => {
            await controller.markPasswordChangeKeySyncPending();

            expect(controller.state.seedlessOperationLifecycle).toStrictEqual({
              operation: SeedlessOnboardingOperation.CreateNewAccount,
              checkpoint: SeedlessOnboardingCheckpoint.LocalPasswordPending,
            });
          },
        );
      });

      it('preserves a password-sync lifecycle operation', async () => {
        await withController(
          {
            state: {
              seedlessOperationLifecycle: {
                operation: SeedlessOnboardingOperation.PasswordSync,
                checkpoint: SeedlessOnboardingCheckpoint.LocalPasswordPending,
              },
            },
          },
          async ({ controller }) => {
            await controller.markPasswordChangeKeySyncPending();

            expect(controller.state.seedlessOperationLifecycle).toStrictEqual({
              operation: SeedlessOnboardingOperation.PasswordSync,
              checkpoint: SeedlessOnboardingCheckpoint.KeySyncPending,
            });
          },
        );
      });

      it('does not overwrite a lifecycle owned by another operation', async () => {
        await withController(
          {
            state: {
              seedlessOperationLifecycle: {
                operation: SeedlessOnboardingOperation.CreateNewAccount,
                checkpoint: SeedlessOnboardingCheckpoint.RemoteSecretPending,
              },
            },
          },
          async ({ controller }) => {
            await controller.markPasswordChangeKeySyncPending();

            expect(controller.state.seedlessOperationLifecycle).toStrictEqual({
              operation: SeedlessOnboardingOperation.CreateNewAccount,
              checkpoint: SeedlessOnboardingCheckpoint.RemoteSecretPending,
            });
          },
        );
      });
    });
  });

  describe('resolvePasswordSyncState (recovery phases)', () => {
    it('returns in-sync when no phase is set and the password is in sync', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
          }),
        },
        async ({ toprfClient, controller }) => {
          mockFetchAuthPubKey(toprfClient, base64ToBytes(MOCK_AUTH_PUB_KEY));
          const result = await controller.resolvePasswordSyncState();
          expect(result).toBe(PasswordSyncInstruction.InSync);
          expect(controller.state.seedlessOperationLifecycle).toBeUndefined();
        },
      );
    });

    it('routes a password-sync lifecycle by its phase', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
            passwordChangePhase: SeedlessOnboardingCheckpoint.LocalStatePending,
          }),
        },
        async ({ toprfClient, controller }) => {
          mockFetchAuthPubKey(
            toprfClient,
            base64ToBytes(MOCK_AUTH_PUB_KEY_OUTDATED),
          );
          expect(await controller.resolvePasswordSyncState()).toBe(
            PasswordSyncInstruction.PasswordOutdated,
          );
        },
      );
    });

    it('returns `password-outdated` when the phase is LOCAL_STATE_PENDING', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
            passwordChangePhase: SeedlessOnboardingCheckpoint.LocalStatePending,
          }),
        },
        async ({ toprfClient, controller }) => {
          mockFetchAuthPubKey(
            toprfClient,
            base64ToBytes(MOCK_AUTH_PUB_KEY_OUTDATED),
          );
          const result = await controller.resolvePasswordSyncState();
          expect(result).toBe(PasswordSyncInstruction.PasswordOutdated);
          expect(getLifecyclePhase(controller.state)).toBe(
            SeedlessOnboardingCheckpoint.LocalStatePending,
          );
        },
      );
    });

    it('returns `reconcile-keyring` when the phase is LOCAL_PASSWORD_PENDING', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
            passwordChangePhase:
              SeedlessOnboardingCheckpoint.LocalPasswordPending,
          }),
        },
        async ({ toprfClient, controller }) => {
          mockFetchAuthPubKey(toprfClient, base64ToBytes(MOCK_AUTH_PUB_KEY));
          const result = await controller.resolvePasswordSyncState();
          expect(result).toBe(PasswordSyncInstruction.ReconcileKeyring);
        },
      );
    });

    it('returns `sync-key` when the phase is KEY_SYNC_PENDING', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
            passwordChangePhase: SeedlessOnboardingCheckpoint.KeySyncPending,
          }),
        },
        async ({ toprfClient, controller }) => {
          mockFetchAuthPubKey(toprfClient, base64ToBytes(MOCK_AUTH_PUB_KEY));
          const result = await controller.resolvePasswordSyncState();
          expect(result).toBe(PasswordSyncInstruction.SyncKey);
        },
      );
    });

    it('returns `wallet-reset-required` when the LOCAL checkpoint is KEY_SYNC_PENDING and the remote password is outdated', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
            passwordChangePhase: SeedlessOnboardingCheckpoint.KeySyncPending,
          }),
        },
        async ({ toprfClient, controller }) => {
          mockFetchAuthPubKey(
            toprfClient,
            base64ToBytes(MOCK_AUTH_PUB_KEY_OUTDATED),
          );
          const result = await controller.resolvePasswordSyncState();
          expect(result).toBe(PasswordSyncInstruction.WalletResetRequired);
        },
      );
    });

    it('clears the lifecycle when REMOTE_PASSWORD_PENDING and remote did not commit', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
            passwordChangePhase:
              SeedlessOnboardingCheckpoint.RemotePasswordPending,
          }),
        },
        async ({ toprfClient, controller }) => {
          // Remote auth pub key matches the local one -> not outdated.
          mockFetchAuthPubKey(toprfClient, base64ToBytes(MOCK_AUTH_PUB_KEY));
          const result = await controller.resolvePasswordSyncState();
          expect(result).toBe(PasswordSyncInstruction.InSync);
          expect(controller.state.seedlessOperationLifecycle).toBeUndefined();
        },
      );
    });

    it('throws when a lifecycle is owned by another operation', async () => {
      await withController(
        {
          state: {
            seedlessOperationLifecycle: {
              operation: SeedlessOnboardingOperation.CreateNewAccount,
              checkpoint: SeedlessOnboardingCheckpoint.RemoteSecretPending,
            },
          },
        },
        async ({ controller }) => {
          await expect(controller.resolvePasswordSyncState()).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.OperationInProgress,
          );
        },
      );
    });

    it('throws and preserves the phase when the remote check fails', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
            passwordChangePhase:
              SeedlessOnboardingCheckpoint.RemotePasswordPending,
          }),
        },
        async ({ toprfClient, controller }) => {
          vi.spyOn(toprfClient, 'fetchAuthPubKey').mockRejectedValueOnce(
            new Error('network failure'),
          );
          await expect(controller.resolvePasswordSyncState()).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.FailedToFetchAuthPubKey,
          );
          expect(getLifecyclePhase(controller.state)).toBe(
            SeedlessOnboardingCheckpoint.RemotePasswordPending,
          );
        },
      );
    });
  });

  describe('reconcilePassword', () => {
    const OLD_PASSWORD = 'old-mock-password';
    const NEW_PASSWORD = 'new-mock-password';

    beforeEach(() => {
      vi.spyOn(
        ToprfSecureBackup.prototype,
        'fetchAuthPubKey',
      ).mockResolvedValue({
        authPubKey: base64ToBytes(MOCK_AUTH_PUB_KEY),
        keyIndex: 1,
      });
    });

    it('returns in-sync when no phase is set and the password is in sync', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
          }),
        },
        async ({ toprfClient, controller }) => {
          mockFetchAuthPubKey(toprfClient, base64ToBytes(MOCK_AUTH_PUB_KEY));
          const result = await controller.reconcilePassword({
            globalPassword: NEW_PASSWORD,
          });
          expect(result).toBe(PasswordSyncInstruction.InSync);
        },
      );
    });

    it('clears REMOTE_PASSWORD_PENDING when the remote password is unchanged', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
            passwordChangePhase:
              SeedlessOnboardingCheckpoint.RemotePasswordPending,
          }),
        },
        async ({ controller }) => {
          const result = await controller.reconcilePassword({
            globalPassword: NEW_PASSWORD,
          });
          expect(result).toBe(PasswordSyncInstruction.InSync);
          expect(controller.state.seedlessOperationLifecycle).toBeUndefined();
        },
      );
    });

    it('unlocks the Seedless vault without re-running password sync when LOCAL_PASSWORD_PENDING', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
            passwordChangePhase:
              SeedlessOnboardingCheckpoint.LocalPasswordPending,
          }),
        },
        async ({ controller, toprfClient, baseMessenger }) => {
          await newUserSetup(
            toprfClient,
            controller,
            baseMessenger,
            NEW_PASSWORD,
          );
          mockFetchAuthPubKey(
            toprfClient,
            base64ToBytes(controller.state.authPubKey as string),
          );
          await controller.setLocked();

          const recoverEncKeySpy = vi.spyOn(toprfClient, 'recoverEncKey');
          const recoverPwEncKeySpy = vi.spyOn(toprfClient, 'recoverPwEncKey');

          const result = await controller.reconcilePassword({
            globalPassword: NEW_PASSWORD,
          });

          expect(result).toBe(PasswordSyncInstruction.ReconcileKeyring);
          expect(recoverEncKeySpy).not.toHaveBeenCalled();
          expect(recoverPwEncKeySpy).not.toHaveBeenCalled();
          expect(getLifecyclePhase(controller.state)).toBe(
            SeedlessOnboardingCheckpoint.LocalPasswordPending,
          );
          expect(await controller.loadKeyringEncryptionKey()).toBe(
            MOCK_KEYRING_ENCRYPTION_KEY,
          );
        },
      );
    });

    it('returns `sync-key` when the phase is KEY_SYNC_PENDING', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
            passwordChangePhase: SeedlessOnboardingCheckpoint.KeySyncPending,
          }),
        },
        async ({ controller, toprfClient, baseMessenger }) => {
          await newUserSetup(
            toprfClient,
            controller,
            baseMessenger,
            NEW_PASSWORD,
          );
          mockFetchAuthPubKey(
            toprfClient,
            base64ToBytes(controller.state.authPubKey as string),
          );
          await controller.setLocked();

          const recoverEncKeySpy = vi.spyOn(toprfClient, 'recoverEncKey');
          const recoverPwEncKeySpy = vi.spyOn(toprfClient, 'recoverPwEncKey');

          const result = await controller.reconcilePassword({
            globalPassword: NEW_PASSWORD,
          });
          expect(result).toBe(PasswordSyncInstruction.SyncKey);
          expect(recoverEncKeySpy).not.toHaveBeenCalled();
          expect(recoverPwEncKeySpy).not.toHaveBeenCalled();
          expect(await controller.loadKeyringEncryptionKey()).toBe(
            MOCK_KEYRING_ENCRYPTION_KEY,
          );
        },
      );
    });

    it('returns `wallet-reset-required` when the LOCAL checkpoint is KEY_SYNC_PENDING and the remote password is outdated', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
            passwordChangePhase: SeedlessOnboardingCheckpoint.KeySyncPending,
          }),
        },
        async ({ controller, toprfClient, baseMessenger }) => {
          await newUserSetup(
            toprfClient,
            controller,
            baseMessenger,
            OLD_PASSWORD,
          );
          mockFetchAuthPubKey(
            toprfClient,
            base64ToBytes(MOCK_AUTH_PUB_KEY_OUTDATED),
          );

          const result = await controller.reconcilePassword({
            globalPassword: OLD_PASSWORD,
          });
          expect(result).toBe(PasswordSyncInstruction.WalletResetRequired);
        },
      );
    });

    it('syncs the Seedless side and advances to Keyring reconciliation when no phase is set and the remote password is outdated', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
          }),
        },
        async ({ controller, toprfClient, baseMessenger }) => {
          await newUserSetup(
            toprfClient,
            controller,
            baseMessenger,
            OLD_PASSWORD,
          );

          // Remote auth pub key differs from the local one -> outdated, so
          // the no-phase branch re-checks and runs the password-sync flow.
          mockFetchAuthPubKey(
            toprfClient,
            base64ToBytes(MOCK_AUTH_PUB_KEY_OUTDATED),
          );

          // Mock the password-sync flow for the new password. The keys
          // recovered for the chain unlock are reused for the vault rewrite.
          const mockToprfEncryptor = createMockToprfEncryptor();
          const encKey = mockToprfEncryptor.deriveEncKey(NEW_PASSWORD);
          const pwEncKey = mockToprfEncryptor.derivePwEncKey(NEW_PASSWORD);
          const authKeyPair =
            mockToprfEncryptor.deriveAuthKeyPair(NEW_PASSWORD);
          const recoverEncKeySpy = vi
            .spyOn(toprfClient, 'recoverEncKey')
            .mockResolvedValue({
              encKey,
              authKeyPair,
              pwEncKey,
              envelopeKeys: deriveTestEnvelopeKeys(stringToBytes(NEW_PASSWORD)),
              rateLimitResetResult: Promise.resolve(),
              keyShareIndex: 1,
            });
          // recoverPwEncKey recovers the vault key the existing vault was
          // encrypted with, so it must return the OLD password's pwEncKey.
          vi.spyOn(toprfClient, 'recoverPwEncKey').mockResolvedValueOnce({
            pwEncKey: mockToprfEncryptor.derivePwEncKey(OLD_PASSWORD),
          });

          const observedPhases: SeedlessOnboardingCheckpoint[] = [];
          let localKeyringPendingStateUpdates = 0;
          let previousPhase = getLifecyclePhase(controller.state);
          baseMessenger.subscribe(
            'SeedlessOnboardingController:stateChange',
            (state) => {
              const phase = getLifecyclePhase(state);
              if (phase === SeedlessOnboardingCheckpoint.LocalPasswordPending) {
                localKeyringPendingStateUpdates += 1;
              }
              if (phase !== undefined && phase !== previousPhase) {
                observedPhases.push(phase);
              }
              previousPhase = phase;
            },
          );

          const result = await controller.reconcilePassword({
            globalPassword: NEW_PASSWORD,
          });

          expect(result).toBe(PasswordSyncInstruction.ReconcileKeyring);
          expect(recoverEncKeySpy).toHaveBeenCalledTimes(1);
          expect(observedPhases).toStrictEqual([
            SeedlessOnboardingCheckpoint.LocalStatePending,
            SeedlessOnboardingCheckpoint.LocalPasswordPending,
          ]);
          expect(localKeyringPendingStateUpdates).toBe(1);
          // Another-device recovery must continue through the local Keyring
          // reconciliation boundary after the Seedless side is synchronized.
          expect(getLifecyclePhase(controller.state)).toBe(
            SeedlessOnboardingCheckpoint.LocalPasswordPending,
          );
          expect(controller.state.seedlessOperationLifecycle).toStrictEqual({
            operation: SeedlessOnboardingOperation.PasswordSync,
            checkpoint: SeedlessOnboardingCheckpoint.LocalPasswordPending,
          });
          // Vault rewrite must re-wrap the stored Keyring encryption key so
          // the old-Keyring branch can load it after sync.
          expect(await controller.loadKeyringEncryptionKey()).toBe(
            MOCK_KEYRING_ENCRYPTION_KEY,
          );
        },
      );
    });

    it('reconciles the Seedless side and advances to LOCAL_PASSWORD_PENDING when LOCAL_STATE_PENDING', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
            passwordChangePhase: SeedlessOnboardingCheckpoint.LocalStatePending,
          }),
        },
        async ({ controller, toprfClient, baseMessenger }) => {
          await newUserSetup(
            toprfClient,
            controller,
            baseMessenger,
            OLD_PASSWORD,
          );

          // Mock the password-sync flow for the new password. The keys
          // recovered for the chain unlock are reused for the vault rewrite.
          const mockToprfEncryptor = createMockToprfEncryptor();
          const encKey = mockToprfEncryptor.deriveEncKey(NEW_PASSWORD);
          const pwEncKey = mockToprfEncryptor.derivePwEncKey(NEW_PASSWORD);
          const authKeyPair =
            mockToprfEncryptor.deriveAuthKeyPair(NEW_PASSWORD);
          vi.spyOn(toprfClient, 'recoverEncKey').mockResolvedValue({
            encKey,
            authKeyPair,
            pwEncKey,
            envelopeKeys: deriveTestEnvelopeKeys(stringToBytes(NEW_PASSWORD)),
            rateLimitResetResult: Promise.resolve(),
            keyShareIndex: 1,
          });
          // recoverPwEncKey recovers the vault key the existing vault was
          // encrypted with, so it must return the OLD password's pwEncKey.
          vi.spyOn(toprfClient, 'recoverPwEncKey').mockResolvedValueOnce({
            pwEncKey: mockToprfEncryptor.derivePwEncKey(OLD_PASSWORD),
          });

          let localKeyringPendingStateUpdates = 0;
          baseMessenger.subscribe(
            'SeedlessOnboardingController:stateChange',
            (state) => {
              if (
                getLifecyclePhase(state) ===
                SeedlessOnboardingCheckpoint.LocalPasswordPending
              ) {
                localKeyringPendingStateUpdates += 1;
              }
            },
          );

          const result = await controller.reconcilePassword({
            globalPassword: NEW_PASSWORD,
          });

          expect(result).toBe(PasswordSyncInstruction.ReconcileKeyring);
          expect(getLifecyclePhase(controller.state)).toBe(
            SeedlessOnboardingCheckpoint.LocalPasswordPending,
          );
          expect(controller.state.seedlessOperationLifecycle).toStrictEqual({
            operation: SeedlessOnboardingOperation.PasswordSync,
            checkpoint: SeedlessOnboardingCheckpoint.LocalPasswordPending,
          });
          expect(localKeyringPendingStateUpdates).toBe(1);
          expect(await controller.loadKeyringEncryptionKey()).toBe(
            MOCK_KEYRING_ENCRYPTION_KEY,
          );
        },
      );
    });

    it('persists recovery state atomically so an interrupted rewrite can be retried', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
            passwordChangePhase: SeedlessOnboardingCheckpoint.LocalStatePending,
          }),
        },
        async ({ controller, toprfClient, baseMessenger }) => {
          await newUserSetup(
            toprfClient,
            controller,
            baseMessenger,
            OLD_PASSWORD,
          );

          const vaultBeforeSync = controller.state.vault;
          const oldEncryptedKeyringEncryptionKey =
            controller.state.encryptedKeyringEncryptionKey;

          const mockToprfEncryptor = createMockToprfEncryptor();
          const newEncKey = mockToprfEncryptor.deriveEncKey(NEW_PASSWORD);
          const newPwEncKey = mockToprfEncryptor.derivePwEncKey(NEW_PASSWORD);
          const newAuthKeyPair =
            mockToprfEncryptor.deriveAuthKeyPair(NEW_PASSWORD);
          vi.spyOn(toprfClient, 'recoverEncKey').mockResolvedValue({
            encKey: newEncKey,
            authKeyPair: newAuthKeyPair,
            pwEncKey: newPwEncKey,
            envelopeKeys: deriveTestEnvelopeKeys(stringToBytes(NEW_PASSWORD)),
            rateLimitResetResult: Promise.resolve(),
            keyShareIndex: 1,
          });
          vi.spyOn(toprfClient, 'recoverPwEncKey')
            .mockResolvedValueOnce({
              // The first attempt unlocks the old local vault.
              pwEncKey: mockToprfEncryptor.derivePwEncKey(OLD_PASSWORD),
            })
            .mockResolvedValue({
              // A retry after the rewrite unlocks the new local vault.
              pwEncKey: newPwEncKey,
            });

          let interruptPersistence = true;
          const controllerWithUpdate = controller as unknown as {
            update: (...args: unknown[]) => unknown;
          };
          const originalUpdate = controllerWithUpdate.update.bind(controller);
          vi.spyOn(controllerWithUpdate, 'update').mockImplementation(
            (...args: unknown[]) => {
              const result = originalUpdate(...args) as {
                nextState: SeedlessOnboardingControllerState;
              };
              if (
                interruptPersistence &&
                result.nextState.vault !== vaultBeforeSync
              ) {
                interruptPersistence = false;
                throw new Error('simulated persistence interruption');
              }
              return result;
            },
          );

          await expect(
            controller.reconcilePassword({
              globalPassword: NEW_PASSWORD,
            }),
          ).rejects.toThrow('simulated persistence interruption');

          // The rewritten vault must never be persisted without its matching
          // auth key, Keyring ciphertext, and recovery phase.
          expect(controller.state.authPubKey).toBe(
            bytesToBase64(newAuthKeyPair.pk),
          );
          expect(controller.state.encryptedKeyringEncryptionKey).not.toBe(
            oldEncryptedKeyringEncryptionKey,
          );
          expect(getLifecyclePhase(controller.state)).toBe(
            SeedlessOnboardingCheckpoint.LocalPasswordPending,
          );
          const recoveredKeyringEncryptionKey = managedNonce(gcm)(
            newPwEncKey,
          ).decrypt(
            base64ToBytes(
              controller.state.encryptedKeyringEncryptionKey as string,
            ),
          );
          expect(bytesToString(recoveredKeyringEncryptionKey)).toBe(
            MOCK_KEYRING_ENCRYPTION_KEY,
          );

          // Simulate a restart so the retry cannot use a stale decrypted-vault
          // cache from before the interrupted rewrite.
          await controller.setLocked();

          expect(
            await controller.reconcilePassword({
              globalPassword: NEW_PASSWORD,
            }),
          ).toBe(PasswordSyncInstruction.ReconcileKeyring);
          expect(await controller.loadKeyringEncryptionKey()).toBe(
            MOCK_KEYRING_ENCRYPTION_KEY,
          );
        },
      );
    });

    it('throws when a lifecycle is owned by another operation', async () => {
      await withController(
        {
          state: {
            seedlessOperationLifecycle: {
              operation: SeedlessOnboardingOperation.CreateNewAccount,
              checkpoint: SeedlessOnboardingCheckpoint.RemoteSecretPending,
            },
          },
        },
        async ({ controller }) => {
          await expect(
            controller.reconcilePassword({
              globalPassword: NEW_PASSWORD,
            }),
          ).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.OperationInProgress,
          );
        },
      );
    });

    it('throws and preserves the phase when reconciliation fails', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
            passwordChangePhase:
              SeedlessOnboardingCheckpoint.RemotePasswordPending,
          }),
        },
        async ({ controller, toprfClient, baseMessenger }) => {
          await mockCreateToprfKeyAndBackupSeedPhrase(
            toprfClient,
            controller,
            baseMessenger,
            OLD_PASSWORD,
            MOCK_SEED_PHRASE,
            MOCK_KEYRING_ID,
          );

          // The global password is recovered, then the password-sync flow
          // fails while recovering the vault encryption key.
          mockRecoverEncKey(toprfClient, NEW_PASSWORD);
          vi.spyOn(toprfClient, 'recoverPwEncKey').mockRejectedValueOnce(
            new Error('recover failed'),
          );

          await expect(
            controller.reconcilePassword({
              globalPassword: NEW_PASSWORD,
            }),
          ).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.CouldNotRecoverPassword,
          );
          // The phase is preserved as the recovery signal.
          expect(getLifecyclePhase(controller.state)).toBe(
            SeedlessOnboardingCheckpoint.RemotePasswordPending,
          );
        },
      );
    });

    it('throws when the phase is not a password-sync checkpoint', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
            // @ts-expect-error - mock unknown phase
            passwordChangePhase: 'unknown',
          }),
        },
        async ({ controller }) => {
          await expect(
            controller.reconcilePassword({
              globalPassword: NEW_PASSWORD,
            }),
          ).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.InvalidPasswordSyncCheckpoint,
          );
        },
      );
    });

    it('throws when the password-key chain limit is exceeded', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
            passwordChangePhase:
              SeedlessOnboardingCheckpoint.RemotePasswordPending,
          }),
        },
        async ({ controller, toprfClient, baseMessenger }) => {
          await mockCreateToprfKeyAndBackupSeedPhrase(
            toprfClient,
            controller,
            baseMessenger,
            OLD_PASSWORD,
            MOCK_SEED_PHRASE,
            MOCK_KEYRING_ID,
          );
          mockRecoverEncKey(toprfClient, NEW_PASSWORD);
          vi.spyOn(toprfClient, 'recoverPwEncKey').mockRejectedValueOnce(
            new TOPRFError(
              TOPRFErrorCode.MaxKeyChainLengthExceeded,
              'Max key chain length exceeded',
            ),
          );

          await expect(
            controller.reconcilePassword({
              globalPassword: NEW_PASSWORD,
            }),
          ).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.MaxKeyChainLengthExceeded,
          );
          expect(getLifecyclePhase(controller.state)).toBe(
            SeedlessOnboardingCheckpoint.RemotePasswordPending,
          );
        },
      );
    });

    it('throws when recovered vault credentials are stale', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
            passwordChangePhase:
              SeedlessOnboardingCheckpoint.RemotePasswordPending,
          }),
        },
        async ({ controller, toprfClient, baseMessenger }) => {
          await mockCreateToprfKeyAndBackupSeedPhrase(
            toprfClient,
            controller,
            baseMessenger,
            OLD_PASSWORD,
            MOCK_SEED_PHRASE,
            MOCK_KEYRING_ID,
          );
          const staleState = {
            ...controller.state,
            vaultEncryptionSalt: 'stale-salt',
          };
          await controller.setLocked();
          (
            controller as unknown as {
              update: (
                callback: (state: SeedlessOnboardingControllerState) => void,
              ) => void;
            }
          ).update((state) => {
            state.vaultEncryptionSalt = staleState.vaultEncryptionSalt;
          });

          mockRecoverEncKey(toprfClient, NEW_PASSWORD);
          vi.spyOn(toprfClient, 'recoverPwEncKey').mockResolvedValueOnce({
            pwEncKey: createMockToprfEncryptor().derivePwEncKey(OLD_PASSWORD),
          });

          await expect(
            controller.reconcilePassword({
              globalPassword: NEW_PASSWORD,
            }),
          ).rejects.toThrow(/./u);
        },
      );
    });

    it('throws when the stored Seedless encryption key is missing', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
            passwordChangePhase:
              SeedlessOnboardingCheckpoint.RemotePasswordPending,
          }),
        },
        async ({ controller, toprfClient, baseMessenger }) => {
          await mockCreateToprfKeyAndBackupSeedPhrase(
            toprfClient,
            controller,
            baseMessenger,
            OLD_PASSWORD,
            MOCK_SEED_PHRASE,
            MOCK_KEYRING_ID,
          );
          await controller.setLocked();
          (
            controller as unknown as {
              update: (
                callback: (state: SeedlessOnboardingControllerState) => void,
              ) => void;
            }
          ).update((state) => {
            delete state.encryptedSeedlessEncryptionKey;
          });
          mockRecoverEncKey(toprfClient, NEW_PASSWORD);
          vi.spyOn(toprfClient, 'recoverPwEncKey').mockResolvedValueOnce({
            pwEncKey: createMockToprfEncryptor().derivePwEncKey(OLD_PASSWORD),
          });

          await expect(
            controller.reconcilePassword({
              globalPassword: NEW_PASSWORD,
            }),
          ).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.CouldNotRecoverPassword,
          );
        },
      );
    });

    it('throws when the chain unlock reports a TOPRF error', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
            passwordChangePhase:
              SeedlessOnboardingCheckpoint.RemotePasswordPending,
          }),
        },
        async ({ controller, toprfClient, baseMessenger }) => {
          await mockCreateToprfKeyAndBackupSeedPhrase(
            toprfClient,
            controller,
            baseMessenger,
            OLD_PASSWORD,
            MOCK_SEED_PHRASE,
            MOCK_KEYRING_ID,
          );
          mockRecoverEncKey(toprfClient, NEW_PASSWORD);
          vi.spyOn(toprfClient, 'recoverPwEncKey').mockRejectedValueOnce(
            new TOPRFError(
              TOPRFErrorCode.CouldNotFetchPassword,
              'Could not fetch password',
            ),
          );

          await expect(
            controller.reconcilePassword({
              globalPassword: NEW_PASSWORD,
            }),
          ).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.CouldNotRecoverPassword,
          );
        },
      );
    });

    it('throws when token refresh fails during chain unlock', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
            passwordChangePhase:
              SeedlessOnboardingCheckpoint.RemotePasswordPending,
          }),
        },
        async ({
          controller,
          toprfClient,
          baseMessenger,
          mockRefreshJWTToken,
        }) => {
          await mockCreateToprfKeyAndBackupSeedPhrase(
            toprfClient,
            controller,
            baseMessenger,
            OLD_PASSWORD,
            MOCK_SEED_PHRASE,
            MOCK_KEYRING_ID,
          );
          mockRecoverEncKey(toprfClient, NEW_PASSWORD);
          vi.spyOn(toprfClient, 'recoverPwEncKey').mockRejectedValueOnce(
            new TOPRFError(
              TOPRFErrorCode.AuthTokenExpired,
              'Auth token expired',
            ),
          );
          mockRefreshJWTToken.mockRejectedValueOnce(
            new Error('Failed to refresh token'),
          );

          await expect(
            controller.reconcilePassword({
              globalPassword: NEW_PASSWORD,
            }),
          ).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.FailedToRefreshJWTTokens,
          );
        },
      );
    });
  });

  describe('password-change lifecycle neutrality of key storage', () => {
    const MOCK_PASSWORD = 'mock-password';

    it('storeKeyringEncryptionKey does not change the lifecycle phase', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
            passwordChangePhase:
              SeedlessOnboardingCheckpoint.LocalPasswordPending,
          }),
        },
        async ({ controller, toprfClient, baseMessenger }) => {
          await newUserSetup(
            toprfClient,
            controller,
            baseMessenger,
            MOCK_PASSWORD,
          );

          // The shared key-storage operation must remain lifecycle-neutral
          // so it cannot advance or regress recovery when called by the client.
          expect(getLifecyclePhase(controller.state)).toBe(
            SeedlessOnboardingCheckpoint.LocalPasswordPending,
          );
        },
      );
    });

    it('loadKeyringEncryptionKey does not change the lifecycle phase', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
            passwordChangePhase:
              SeedlessOnboardingCheckpoint.LocalPasswordPending,
          }),
        },
        async ({ controller, toprfClient, baseMessenger }) => {
          await newUserSetup(
            toprfClient,
            controller,
            baseMessenger,
            MOCK_PASSWORD,
          );

          const loaded = await baseMessenger.call(
            'SeedlessOnboardingController:loadKeyringEncryptionKey',
          );

          expect(loaded).toStrictEqual(MOCK_KEYRING_ENCRYPTION_KEY);
          // Loading a key is read-only with respect to lifecycle state.
          expect(getLifecyclePhase(controller.state)).toBe(
            SeedlessOnboardingCheckpoint.LocalPasswordPending,
          );
        },
      );
    });
  });

  describe('clearState', () => {
    it('should clear the state', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
          }),
        },
        async ({ controller, baseMessenger }) => {
          const { state } = controller;

          expect(state.nodeAuthTokens).toBeDefined();
          expect(state.userId).toBeDefined();
          expect(state.authConnectionId).toBeDefined();

          await baseMessenger.call('SeedlessOnboardingController:clearState');
          expect(controller.state).toStrictEqual(
            getInitialSeedlessOnboardingControllerStateWithDefaults(),
          );
        },
      );
    });

    it('locks the controller and clears cached decrypted vault data', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
          }),
        },
        async ({ controller, toprfClient, baseMessenger }) => {
          const password = 'mock-password';
          await mockCreateToprfKeyAndBackupSeedPhrase(
            toprfClient,
            controller,
            baseMessenger,
            password,
            MOCK_SEED_PHRASE,
            MOCK_KEYRING_ID,
          );
          await controller.storeKeyringEncryptionKey('keyring-key');
          expect(await controller.loadKeyringEncryptionKey()).toBe(
            'keyring-key',
          );

          await baseMessenger.call('SeedlessOnboardingController:clearState');

          vi.spyOn(toprfClient, 'authenticate').mockResolvedValueOnce({
            nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
            isNewUser: false,
          });
          await baseMessenger.call(
            'SeedlessOnboardingController:authenticate',
            {
              idTokens: [createMockJWTToken({ sub: 'user-b@example.com' })],
              accessToken: 'user-b-access-token',
              metadataAccessToken: 'user-b-metadata-token',
              authConnection: AuthConnection.Google,
              authConnectionId: 'user-b-auth-connection-id',
              groupedAuthConnectionId: 'user-b-grouped-auth-connection-id',
              userId: 'user-b@example.com',
              refreshToken: 'user-b-refresh-token',
            },
          );

          await expect(controller.fetchAllSecretData()).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.ControllerLocked,
          );
          await expect(controller.loadKeyringEncryptionKey()).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.VaultError,
          );
        },
      );
    });

    it('clears any in-flight refreshAuthTokens promise', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
          }),
        },
        async ({
          controller,
          mockRefreshJWTToken,
          toprfClient,
          baseMessenger,
        }) => {
          const firstIdToken = createMockJWTToken({
            sub: userId,
            aud: 'first-refresh',
          });
          const secondIdToken = createMockJWTToken({
            sub: 'user-b@example.com',
            aud: 'second-refresh',
          });
          let resolveFirstRefresh!: () => void;
          const firstRefreshGate = new Promise<void>((resolve) => {
            resolveFirstRefresh = resolve;
          });

          mockRefreshJWTToken
            .mockImplementationOnce(async () => {
              await firstRefreshGate;
              return {
                idTokens: [firstIdToken],
                accessToken: 'first-access-token',
                metadataAccessToken: 'first-metadata-token',
              };
            })
            .mockResolvedValueOnce({
              idTokens: [secondIdToken],
              accessToken: 'second-access-token',
              metadataAccessToken: 'second-metadata-token',
            });

          vi.spyOn(toprfClient, 'authenticate').mockResolvedValue({
            nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
            isNewUser: false,
          });

          const firstCall = baseMessenger.call(
            'SeedlessOnboardingController:refreshAuthTokens',
          );

          await baseMessenger.call('SeedlessOnboardingController:clearState');

          await baseMessenger.call(
            'SeedlessOnboardingController:authenticate',
            {
              idTokens: [createMockJWTToken({ sub: 'user-b@example.com' })],
              accessToken: 'user-b-access-token',
              metadataAccessToken: 'user-b-metadata-token',
              authConnection: AuthConnection.Google,
              authConnectionId: 'user-b-auth-connection-id',
              groupedAuthConnectionId: 'user-b-grouped-auth-connection-id',
              userId: 'user-b@example.com',
              refreshToken: 'user-b-refresh-token',
            },
          );

          const secondCall = baseMessenger.call(
            'SeedlessOnboardingController:refreshAuthTokens',
          );

          resolveFirstRefresh();
          await expect(firstCall).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.IdentityMismatch,
          );
          await secondCall;

          expect(mockRefreshJWTToken).toHaveBeenCalledTimes(2);
          expect(toprfClient.authenticate).not.toHaveBeenCalledWith(
            expect.objectContaining({ idTokens: [firstIdToken] }),
          );
          expect(controller.state.accessToken).toBe('second-access-token');
          expect(controller.state.metadataAccessToken).toBe(
            'second-metadata-token',
          );
        },
      );
    });

    it('does not apply tokens from a refresh whose re-authentication straddles clearState', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
          }),
        },
        async ({
          controller,
          mockRefreshJWTToken,
          toprfClient,
          baseMessenger,
        }) => {
          mockRefreshJWTToken.mockResolvedValueOnce({
            idTokens: [createMockJWTToken({ sub: userId })],
            accessToken: 'user-a-refreshed-access-token',
            metadataAccessToken: 'user-a-refreshed-metadata-token',
          });

          let resolveReAuthenticate!: () => void;
          const reAuthenticateGate = new Promise<void>((resolve) => {
            resolveReAuthenticate = resolve;
          });
          const userANodeAuthTokens = [
            ...MOCK_NODE_AUTH_TOKENS.map((token) => ({
              ...token,
              authToken: 'user-a-node-auth-token',
            })),
          ];
          vi.spyOn(toprfClient, 'authenticate')
            .mockImplementationOnce(async () => {
              await reAuthenticateGate;
              return { nodeAuthTokens: userANodeAuthTokens, isNewUser: false };
            })
            .mockResolvedValue({
              nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
              isNewUser: false,
            });

          const refreshCall = baseMessenger.call(
            'SeedlessOnboardingController:refreshAuthTokens',
          );
          await vi.waitFor(() =>
            expect(toprfClient.authenticate).toHaveBeenCalledTimes(1),
          );

          await baseMessenger.call('SeedlessOnboardingController:clearState');
          await baseMessenger.call(
            'SeedlessOnboardingController:authenticate',
            {
              idTokens: [createMockJWTToken({ sub: 'user-b@example.com' })],
              accessToken: 'user-b-access-token',
              metadataAccessToken: 'user-b-metadata-token',
              authConnection: AuthConnection.Google,
              authConnectionId: 'user-b-auth-connection-id',
              groupedAuthConnectionId: 'user-b-grouped-auth-connection-id',
              userId: 'user-b@example.com',
              refreshToken: 'user-b-refresh-token',
            },
          );

          resolveReAuthenticate();
          await expect(refreshCall).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.IdentityMismatch,
          );

          expect(controller.state.userId).toBe('user-b@example.com');
          expect(controller.state.accessToken).toBe('user-b-access-token');
          expect(controller.state.metadataAccessToken).toBe(
            'user-b-metadata-token',
          );
          expect(controller.state.nodeAuthTokens).toStrictEqual(
            MOCK_NODE_AUTH_TOKENS,
          );
        },
      );
    });

    it('does not apply tokens when clearState runs and the same user re-authenticates while a refresh is in flight', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
          }),
        },
        async ({
          controller,
          mockRefreshJWTToken,
          toprfClient,
          baseMessenger,
        }) => {
          let resolveFirstRefresh!: () => void;
          const firstRefreshGate = new Promise<void>((resolve) => {
            resolveFirstRefresh = resolve;
          });
          mockRefreshJWTToken.mockImplementationOnce(async () => {
            await firstRefreshGate;
            return {
              idTokens: [createMockJWTToken({ sub: userId })],
              accessToken: 'stale-access-token',
              metadataAccessToken: 'stale-metadata-token',
            };
          });

          const refreshCall = baseMessenger.call(
            'SeedlessOnboardingController:refreshAuthTokens',
          );

          await baseMessenger.call('SeedlessOnboardingController:clearState');
          vi.spyOn(toprfClient, 'authenticate').mockResolvedValue({
            nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
            isNewUser: false,
          });
          await baseMessenger.call(
            'SeedlessOnboardingController:authenticate',
            {
              idTokens,
              accessToken: 'fresh-access-token',
              metadataAccessToken: 'fresh-metadata-token',
              authConnection,
              authConnectionId,
              groupedAuthConnectionId,
              userId,
              refreshToken: 'fresh-refresh-token',
            },
          );

          resolveFirstRefresh();
          await expect(refreshCall).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.AuthenticationError,
          );

          expect(controller.state.accessToken).toBe('fresh-access-token');
          expect(controller.state.metadataAccessToken).toBe(
            'fresh-metadata-token',
          );
        },
      );
    });

    it('does not persist a stale access token into a vault unlocked after clearState', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
          }),
        },
        async ({
          controller,
          mockRefreshJWTToken,
          toprfClient,
          encryptor,
          baseMessenger,
        }) => {
          let resolveFirstRefresh!: () => void;
          const firstRefreshGate = new Promise<void>((resolve) => {
            resolveFirstRefresh = resolve;
          });
          mockRefreshJWTToken.mockImplementationOnce(async () => {
            await firstRefreshGate;
            return {
              idTokens: [createMockJWTToken({ sub: userId })],
              accessToken: 'user-a-refreshed-access-token',
              metadataAccessToken: 'user-a-refreshed-metadata-token',
            };
          });

          const refreshCall = baseMessenger.call(
            'SeedlessOnboardingController:refreshAuthTokens',
          );

          await baseMessenger.call('SeedlessOnboardingController:clearState');
          vi.spyOn(toprfClient, 'authenticate').mockResolvedValue({
            nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
            isNewUser: true,
          });
          await baseMessenger.call(
            'SeedlessOnboardingController:authenticate',
            {
              idTokens: [createMockJWTToken({ sub: 'user-b@example.com' })],
              accessToken: 'user-b-access-token',
              metadataAccessToken: 'user-b-metadata-token',
              authConnection: AuthConnection.Google,
              authConnectionId: 'user-b-auth-connection-id',
              groupedAuthConnectionId: 'user-b-grouped-auth-connection-id',
              userId: 'user-b@example.com',
              refreshToken: 'user-b-refresh-token',
              revokeToken: 'user-b-revoke-token',
            },
          );
          await mockCreateToprfKeyAndBackupSeedPhrase(
            toprfClient,
            controller,
            baseMessenger,
            'user-b-password',
            MOCK_SEED_PHRASE,
            MOCK_KEYRING_ID,
          );
          const userBVault = controller.state.vault;
          const encryptWithKeySpy = vi.spyOn(encryptor, 'encryptWithKey');

          resolveFirstRefresh();
          await expect(refreshCall).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.IdentityMismatch,
          );

          expect(encryptWithKeySpy).not.toHaveBeenCalled();
          expect(controller.state.vault).toBe(userBVault);
          expect(controller.state.accessToken).toBe('user-b-access-token');
        },
      );
    });

    it('does not overwrite a new session or rotate tokens when clearState runs during refresh vault encryption', async () => {
      const mockToprfEncryptor = createMockToprfEncryptor();
      const userAPassword = 'user-a-password';
      const userAVault = await createMockVault(
        mockToprfEncryptor.deriveEncKey(userAPassword),
        mockToprfEncryptor.derivePwEncKey(userAPassword),
        mockToprfEncryptor.deriveAuthKeyPair(userAPassword),
        userAPassword,
        'user-a-revoke-token',
        'user-a-initial-access-token',
      );

      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            vault: userAVault.encryptedMockVault,
            vaultEncryptionKey: userAVault.vaultEncryptionKey,
            vaultEncryptionSalt: userAVault.vaultEncryptionSalt,
          }),
        },
        async ({
          controller,
          mockRefreshJWTToken,
          mockRenewRefreshToken,
          toprfClient,
          encryptor,
          baseMessenger,
        }) => {
          await baseMessenger.call(
            'SeedlessOnboardingController:submitPassword',
            userAPassword,
          );

          mockRefreshJWTToken.mockResolvedValueOnce({
            idTokens: [createMockJWTToken({ sub: userId })],
            accessToken: 'user-a-refreshed-access-token',
            metadataAccessToken: 'user-a-refreshed-metadata-token',
          });
          vi.spyOn(toprfClient, 'authenticate').mockResolvedValue({
            nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
            isNewUser: false,
          });

          let resolveVaultEncrypt!: () => void;
          const vaultEncryptGate = new Promise<void>((resolve) => {
            resolveVaultEncrypt = resolve;
          });
          const originalEncryptWithKey =
            encryptor.encryptWithKey.bind(encryptor);
          const encryptWithKeySpy = vi
            .spyOn(encryptor, 'encryptWithKey')
            .mockImplementationOnce(async (...args) => {
              await vaultEncryptGate;
              return originalEncryptWithKey(...args);
            });

          const refreshCall = baseMessenger.call(
            'SeedlessOnboardingController:refreshAuthTokens',
          );
          await vi.waitFor(() =>
            expect(encryptWithKeySpy).toHaveBeenCalledTimes(1),
          );

          await baseMessenger.call('SeedlessOnboardingController:clearState');
          vi.spyOn(toprfClient, 'authenticate').mockResolvedValue({
            nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
            isNewUser: true,
          });
          await baseMessenger.call(
            'SeedlessOnboardingController:authenticate',
            {
              idTokens: [createMockJWTToken({ sub: 'user-b@example.com' })],
              accessToken: 'user-b-access-token',
              metadataAccessToken: 'user-b-metadata-token',
              authConnection: AuthConnection.Google,
              authConnectionId: 'user-b-auth-connection-id',
              groupedAuthConnectionId: 'user-b-grouped-auth-connection-id',
              userId: 'user-b@example.com',
              refreshToken: 'user-b-refresh-token',
              revokeToken: 'user-b-revoke-token',
            },
          );

          const userBVaultCreation = mockCreateToprfKeyAndBackupSeedPhrase(
            toprfClient,
            controller,
            baseMessenger,
            'user-b-password',
            MOCK_SEED_PHRASE,
            MOCK_KEYRING_ID,
          );

          resolveVaultEncrypt();
          await expect(refreshCall).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.IdentityMismatch,
          );
          await userBVaultCreation;

          expect(mockRenewRefreshToken).not.toHaveBeenCalled();
          expect(controller.state.accessToken).toBe('user-b-access-token');
          expect(controller.state.refreshToken).toBe('user-b-refresh-token');
          expect(controller.state.revokeToken).toBe('user-b-revoke-token');
          expect(controller.state.pendingToBeRevokedTokens).toBeUndefined();
          const decryptedUserBVault = JSON.parse(
            (await encryptor.decrypt(
              'user-b-password',
              controller.state.vault as string,
            )) as string,
          ) as { accessToken: string; revokeToken: string };
          expect(decryptedUserBVault.accessToken).toBe('user-b-access-token');
          expect(decryptedUserBVault.revokeToken).toBe('user-b-revoke-token');
        },
      );
    });

    it('does not overwrite a new session vault or tokens when clearState runs during refresh token renewal', async () => {
      const mockToprfEncryptor = createMockToprfEncryptor();
      const userAPassword = 'user-a-password';
      const userAVault = await createMockVault(
        mockToprfEncryptor.deriveEncKey(userAPassword),
        mockToprfEncryptor.derivePwEncKey(userAPassword),
        mockToprfEncryptor.deriveAuthKeyPair(userAPassword),
        userAPassword,
        'user-a-revoke-token',
        'user-a-initial-access-token',
      );

      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            vault: userAVault.encryptedMockVault,
            vaultEncryptionKey: userAVault.vaultEncryptionKey,
            vaultEncryptionSalt: userAVault.vaultEncryptionSalt,
          }),
        },
        async ({
          controller,
          mockRefreshJWTToken,
          mockRenewRefreshToken,
          toprfClient,
          encryptor,
          baseMessenger,
        }) => {
          await baseMessenger.call(
            'SeedlessOnboardingController:submitPassword',
            userAPassword,
          );

          mockRefreshJWTToken.mockResolvedValueOnce({
            idTokens: [createMockJWTToken({ sub: userId })],
            accessToken: 'user-a-refreshed-access-token',
            metadataAccessToken: 'user-a-refreshed-metadata-token',
          });
          vi.spyOn(toprfClient, 'authenticate').mockResolvedValue({
            nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
            isNewUser: false,
          });

          let resolveRenew!: () => void;
          const renewGate = new Promise<void>((resolve) => {
            resolveRenew = resolve;
          });
          mockRenewRefreshToken.mockImplementationOnce(async () => {
            await renewGate;
            return {
              newRevokeToken: 'user-a-rotated-revoke-token',
              newRefreshToken: 'user-a-rotated-refresh-token',
            };
          });

          const refreshCall = baseMessenger.call(
            'SeedlessOnboardingController:refreshAuthTokens',
          );
          await vi.waitFor(() =>
            expect(mockRenewRefreshToken).toHaveBeenCalledTimes(1),
          );

          await baseMessenger.call('SeedlessOnboardingController:clearState');
          vi.spyOn(toprfClient, 'authenticate').mockResolvedValue({
            nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
            isNewUser: true,
          });
          await baseMessenger.call(
            'SeedlessOnboardingController:authenticate',
            {
              idTokens: [createMockJWTToken({ sub: 'user-b@example.com' })],
              accessToken: 'user-b-access-token',
              metadataAccessToken: 'user-b-metadata-token',
              authConnection: AuthConnection.Google,
              authConnectionId: 'user-b-auth-connection-id',
              groupedAuthConnectionId: 'user-b-grouped-auth-connection-id',
              userId: 'user-b@example.com',
              refreshToken: 'user-b-refresh-token',
              revokeToken: 'user-b-revoke-token',
            },
          );
          await mockCreateToprfKeyAndBackupSeedPhrase(
            toprfClient,
            controller,
            baseMessenger,
            'user-b-password',
            MOCK_SEED_PHRASE,
            MOCK_KEYRING_ID,
          );
          const userBVault = controller.state.vault;
          const encryptWithKeySpy = vi.spyOn(encryptor, 'encryptWithKey');

          resolveRenew();
          await expect(refreshCall).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.IdentityMismatch,
          );

          expect(encryptWithKeySpy).not.toHaveBeenCalled();
          expect(controller.state.vault).toBe(userBVault);
          expect(controller.state.accessToken).toBe('user-b-access-token');
          expect(controller.state.refreshToken).toBe('user-b-refresh-token');
          expect(controller.state.revokeToken).toBe('user-b-revoke-token');
          expect(controller.state.pendingToBeRevokedTokens).toBeUndefined();
          const decryptedUserBVault = JSON.parse(
            (await encryptor.decrypt(
              'user-b-password',
              controller.state.vault as string,
            )) as string,
          ) as { accessToken: string; revokeToken: string };
          expect(decryptedUserBVault.accessToken).toBe('user-b-access-token');
          expect(decryptedUserBVault.revokeToken).toBe('user-b-revoke-token');
        },
      );
    });

    it('does not overwrite a new session vault or tokens when clearState runs during refresh token rotation vault encryption', async () => {
      const mockToprfEncryptor = createMockToprfEncryptor();
      const userAPassword = 'user-a-password';
      const userAVault = await createMockVault(
        mockToprfEncryptor.deriveEncKey(userAPassword),
        mockToprfEncryptor.derivePwEncKey(userAPassword),
        mockToprfEncryptor.deriveAuthKeyPair(userAPassword),
        userAPassword,
        'user-a-revoke-token',
        'user-a-initial-access-token',
      );

      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            vault: userAVault.encryptedMockVault,
            vaultEncryptionKey: userAVault.vaultEncryptionKey,
            vaultEncryptionSalt: userAVault.vaultEncryptionSalt,
          }),
        },
        async ({
          controller,
          mockRefreshJWTToken,
          mockRenewRefreshToken,
          toprfClient,
          encryptor,
          baseMessenger,
        }) => {
          await baseMessenger.call(
            'SeedlessOnboardingController:submitPassword',
            userAPassword,
          );

          mockRefreshJWTToken.mockResolvedValueOnce({
            idTokens: [createMockJWTToken({ sub: userId })],
            accessToken: 'user-a-refreshed-access-token',
            metadataAccessToken: 'user-a-refreshed-metadata-token',
          });
          mockRenewRefreshToken.mockResolvedValueOnce({
            newRevokeToken: 'user-a-rotated-revoke-token',
            newRefreshToken: 'user-a-rotated-refresh-token',
          });
          vi.spyOn(toprfClient, 'authenticate').mockResolvedValue({
            nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
            isNewUser: false,
          });

          let resolveRotationVaultEncrypt!: () => void;
          const rotationVaultEncryptGate = new Promise<void>((resolve) => {
            resolveRotationVaultEncrypt = resolve;
          });
          const originalEncryptWithKey =
            encryptor.encryptWithKey.bind(encryptor);
          const encryptWithKeySpy = vi
            .spyOn(encryptor, 'encryptWithKey')
            .mockImplementationOnce(async (...args) =>
              originalEncryptWithKey(...args),
            )
            .mockImplementationOnce(async (...args) => {
              await rotationVaultEncryptGate;
              return originalEncryptWithKey(...args);
            });

          const refreshCall = baseMessenger.call(
            'SeedlessOnboardingController:refreshAuthTokens',
          );
          await vi.waitFor(() =>
            expect(encryptWithKeySpy).toHaveBeenCalledTimes(2),
          );

          await baseMessenger.call('SeedlessOnboardingController:clearState');
          vi.spyOn(toprfClient, 'authenticate').mockResolvedValue({
            nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
            isNewUser: true,
          });
          await baseMessenger.call(
            'SeedlessOnboardingController:authenticate',
            {
              idTokens: [createMockJWTToken({ sub: 'user-b@example.com' })],
              accessToken: 'user-b-access-token',
              metadataAccessToken: 'user-b-metadata-token',
              authConnection: AuthConnection.Google,
              authConnectionId: 'user-b-auth-connection-id',
              groupedAuthConnectionId: 'user-b-grouped-auth-connection-id',
              userId: 'user-b@example.com',
              refreshToken: 'user-b-refresh-token',
              revokeToken: 'user-b-revoke-token',
            },
          );
          const userBVaultCreation = mockCreateToprfKeyAndBackupSeedPhrase(
            toprfClient,
            controller,
            baseMessenger,
            'user-b-password',
            MOCK_SEED_PHRASE,
            MOCK_KEYRING_ID,
          );

          resolveRotationVaultEncrypt();
          await expect(refreshCall).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.IdentityMismatch,
          );
          await userBVaultCreation;

          expect(controller.state.accessToken).toBe('user-b-access-token');
          expect(controller.state.refreshToken).toBe('user-b-refresh-token');
          expect(controller.state.revokeToken).toBe('user-b-revoke-token');
          expect(controller.state.pendingToBeRevokedTokens).toBeUndefined();
          const decryptedUserBVault = JSON.parse(
            (await encryptor.decrypt(
              'user-b-password',
              controller.state.vault as string,
            )) as string,
          ) as { accessToken: string; revokeToken: string };
          expect(decryptedUserBVault.accessToken).toBe('user-b-access-token');
          expect(decryptedUserBVault.revokeToken).toBe('user-b-revoke-token');
        },
      );
    });
  });

  describe('vault', () => {
    const MOCK_PASSWORD = 'mock-password';

    it('should throw an error if the password is an empty string', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
          }),
        },
        async ({ toprfClient, baseMessenger }) => {
          // create the local enc key
          mockcreateLocalKey(toprfClient, MOCK_PASSWORD);
          // persist the local enc key
          vi.spyOn(toprfClient, 'persistLocalKey').mockResolvedValueOnce();
          // mock the secret data add
          const mockSecretDataAdd = handleMockSecretDataAdd();
          await expect(
            baseMessenger.call(
              'SeedlessOnboardingController:createToprfKeyAndBackupSeedPhrase',
              '',
              MOCK_SEED_PHRASE,
              MOCK_KEYRING_ID,
            ),
          ).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.InvalidEmptyPassword,
          );

          expect(mockSecretDataAdd.isDone()).toBe(true);
        },
      );
    });

    it('should throw an error if the passowrd is of wrong type', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
          }),
        },
        async ({ toprfClient, baseMessenger }) => {
          // create the local enc key
          mockcreateLocalKey(toprfClient, MOCK_PASSWORD);
          // persist the local enc key
          vi.spyOn(toprfClient, 'persistLocalKey').mockResolvedValueOnce();
          // mock the secret data add
          const mockSecretDataAdd = handleMockSecretDataAdd();
          await expect(
            baseMessenger.call(
              'SeedlessOnboardingController:createToprfKeyAndBackupSeedPhrase',
              // @ts-expect-error Intentionally passing wrong password type
              123,
              MOCK_SEED_PHRASE,
              'MOCK_KEYRING_ID',
            ),
          ).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.WrongPasswordType,
          );

          expect(mockSecretDataAdd.isDone()).toBe(true);
        },
      );
    });
  });

  describe('lock', () => {
    const MOCK_PASSWORD = 'mock-password';

    it('should lock the controller', async () => {
      const mutexAcquireSpy = vi
        .spyOn(Mutex.prototype, 'acquire')
        .mockResolvedValueOnce(vi.fn());

      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
          }),
        },
        async ({ controller, toprfClient, baseMessenger }) => {
          await mockCreateToprfKeyAndBackupSeedPhrase(
            toprfClient,
            controller,
            baseMessenger,
            MOCK_PASSWORD,
            MOCK_SEED_PHRASE,
            MOCK_KEYRING_ID,
          );

          await baseMessenger.call('SeedlessOnboardingController:setLocked');

          // verify that the mutex acquire was called
          expect(mutexAcquireSpy).toHaveBeenCalled();

          await expect(
            baseMessenger.call(
              'SeedlessOnboardingController:addNewSecretData',
              MOCK_SEED_PHRASE,
              EncAccountDataType.ImportedSrp,
              {
                keyringId: MOCK_KEYRING_ID,
              },
            ),
          ).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.ControllerLocked,
          );
        },
      );
    });
  });

  describe('SeedPhraseMetadata', () => {
    it('should be able to create a seed phrase metadata with default options', () => {
      // should be able to create a SecretMetadata instance via constructor
      const seedPhraseMetadata = new SecretMetadata(MOCK_SEED_PHRASE);
      expect(seedPhraseMetadata.data).toBeDefined();
      expect(seedPhraseMetadata.timestamp).toBeDefined();
      expect(seedPhraseMetadata.type).toBe(SecretType.Mnemonic);
      // V2 fields should be undefined
      expect(seedPhraseMetadata.dataType).toBeUndefined();
      expect(seedPhraseMetadata.itemId).toBeUndefined();
      expect(seedPhraseMetadata.createdAt).toBeUndefined();
      expect(seedPhraseMetadata.storageVersion).toBeUndefined();

      // should be able to create a SecretMetadata instance with a timestamp via constructor
      const timestamp = 18_000;
      const seedPhraseMetadata2 = new SecretMetadata(MOCK_SEED_PHRASE, {
        timestamp,
      });
      expect(seedPhraseMetadata2.data).toBeDefined();
      expect(seedPhraseMetadata2.timestamp).toBe(timestamp);
      expect(seedPhraseMetadata2.data).toStrictEqual(MOCK_SEED_PHRASE);
      expect(seedPhraseMetadata2.type).toBe(SecretType.Mnemonic);
      expect(seedPhraseMetadata2.dataType).toBeUndefined();
    });

    it('should be able to add metadata to a seed phrase', () => {
      const timestamp = 18_000;
      const seedPhraseMetadata = new SecretMetadata(MOCK_SEED_PHRASE, {
        type: SecretType.PrivateKey,
        timestamp,
      });
      expect(seedPhraseMetadata.type).toBe(SecretType.PrivateKey);
      expect(seedPhraseMetadata.timestamp).toBe(timestamp);
    });

    it('should be able to serialized and parse a seed phrase metadata', () => {
      const seedPhraseMetadata = new SecretMetadata(MOCK_SEED_PHRASE);
      const serializedSeedPhraseBytes = seedPhraseMetadata.toBytes();

      const parsedSeedPhraseMetadata = SecretMetadata.fromRawMetadata(
        serializedSeedPhraseBytes,
        {},
      );
      expect(parsedSeedPhraseMetadata.data).toBeDefined();
      expect(parsedSeedPhraseMetadata.timestamp).toBeDefined();
      expect(parsedSeedPhraseMetadata.data).toStrictEqual(MOCK_SEED_PHRASE);
    });

    it('should be able to compare seed phrase metadata by timestamp', () => {
      const mockSeedPhraseMetadata1 = new SecretMetadata(MOCK_SEED_PHRASE, {
        timestamp: 1000,
      });
      const mockSeedPhraseMetadata2 = new SecretMetadata(MOCK_SEED_PHRASE, {
        timestamp: 2000,
      });

      // ascending order: earlier timestamp first
      expect(
        SecretMetadata.compareByTimestamp(
          mockSeedPhraseMetadata1,
          mockSeedPhraseMetadata2,
          'asc',
        ),
      ).toBeLessThan(0);

      // descending order: later timestamp first
      expect(
        SecretMetadata.compareByTimestamp(
          mockSeedPhraseMetadata1,
          mockSeedPhraseMetadata2,
          'desc',
        ),
      ).toBeGreaterThan(0);

      // default order (no parameter): should use ascending order
      expect(
        SecretMetadata.compareByTimestamp(
          mockSeedPhraseMetadata1,
          mockSeedPhraseMetadata2,
        ),
      ).toBeLessThan(0);
    });

    describe('compare', () => {
      it('should sort PrimarySrp first regardless of createdAt or timestamp', () => {
        const primarySrp = new SecretMetadata(MOCK_SEED_PHRASE, {
          timestamp: 2000,
          dataType: EncAccountDataType.PrimarySrp,
          createdAt: '00000002-0000-1000-8000-000000000002',
        });
        const importedSrp = new SecretMetadata(MOCK_SEED_PHRASE, {
          timestamp: 1000,
          dataType: EncAccountDataType.ImportedSrp,
          createdAt: '00000001-0000-1000-8000-000000000001',
        });

        expect(
          SecretMetadata.compare(primarySrp, importedSrp, 'asc'),
        ).toBeLessThan(0);
        expect(
          SecretMetadata.compare(importedSrp, primarySrp, 'asc'),
        ).toBeGreaterThan(0);
        // Also in desc order
        expect(
          SecretMetadata.compare(primarySrp, importedSrp, 'desc'),
        ).toBeLessThan(0);
      });

      it('should return 0 when both items are PrimarySrp (handles data corruption gracefully)', () => {
        const primarySrp1 = new SecretMetadata(MOCK_SEED_PHRASE, {
          timestamp: 1000,
          dataType: EncAccountDataType.PrimarySrp,
          createdAt: '00000001-0000-1000-8000-000000000001',
        });
        const primarySrp2 = new SecretMetadata(MOCK_SEED_PHRASE, {
          timestamp: 2000,
          dataType: EncAccountDataType.PrimarySrp,
          createdAt: '00000002-0000-1000-8000-000000000002',
        });

        expect(SecretMetadata.compare(primarySrp1, primarySrp2, 'asc')).toBe(0);
        expect(SecretMetadata.compare(primarySrp2, primarySrp1, 'asc')).toBe(0);
        expect(SecretMetadata.compare(primarySrp1, primarySrp2, 'desc')).toBe(
          0,
        );
      });

      it('should compare by createdAt (TIMEUUID) when both have createdAt', () => {
        const earlier = new SecretMetadata(MOCK_SEED_PHRASE, {
          timestamp: 1000,
          dataType: EncAccountDataType.ImportedSrp,
          createdAt: '00000001-0000-1000-8000-000000000001',
        });
        const later = new SecretMetadata(MOCK_SEED_PHRASE, {
          timestamp: 2000,
          dataType: EncAccountDataType.ImportedSrp,
          createdAt: '00000002-0000-1000-8000-000000000002',
        });

        expect(SecretMetadata.compare(earlier, later, 'asc')).toBeLessThan(0);
        expect(SecretMetadata.compare(later, earlier, 'asc')).toBeGreaterThan(
          0,
        );
        expect(SecretMetadata.compare(earlier, later, 'desc')).toBeGreaterThan(
          0,
        );
      });

      it('should fall back to timestamp when both have null createdAt', () => {
        const earlier = new SecretMetadata(MOCK_SEED_PHRASE, {
          timestamp: 1000,
          dataType: EncAccountDataType.ImportedSrp,
        });
        const later = new SecretMetadata(MOCK_SEED_PHRASE, {
          timestamp: 2000,
          dataType: EncAccountDataType.ImportedSrp,
        });

        expect(SecretMetadata.compare(earlier, later, 'asc')).toBeLessThan(0);
        expect(SecretMetadata.compare(later, earlier, 'asc')).toBeGreaterThan(
          0,
        );
        expect(SecretMetadata.compare(earlier, later, 'desc')).toBeGreaterThan(
          0,
        );
      });

      it('should use asc order by default', () => {
        const earlier = new SecretMetadata(MOCK_SEED_PHRASE, {
          timestamp: 1000,
          dataType: EncAccountDataType.ImportedSrp,
        });
        const later = new SecretMetadata(MOCK_SEED_PHRASE, {
          timestamp: 2000,
          dataType: EncAccountDataType.ImportedSrp,
        });

        expect(SecretMetadata.compare(earlier, later)).toBeLessThan(0);
      });
    });

    it('should default type to Mnemonic when parsing metadata without type field', () => {
      // Create raw metadata JSON without type field
      const rawMetadataWithoutType = JSON.stringify({
        data: bytesToBase64(MOCK_SEED_PHRASE),
        timestamp: Date.now(),
      });
      const rawMetadataBytes = stringToBytes(rawMetadataWithoutType);

      const parsed = SecretMetadata.fromRawMetadata(rawMetadataBytes, {});
      expect(parsed.type).toBe(SecretType.Mnemonic);
      expect(parsed.data).toStrictEqual(MOCK_SEED_PHRASE);
    });

    it('should be able to overwrite the default Generic DataType', () => {
      const secret1 = new SecretMetadata<string>('private-key-1', {
        type: SecretType.PrivateKey,
      });
      expect(secret1.data).toBe('private-key-1');
      expect(secret1.type).toBe(SecretType.PrivateKey);

      // should be able to convert to bytes
      const secret1Bytes = secret1.toBytes();
      const parsedSecret1 = SecretMetadata.fromRawMetadata<string>(
        secret1Bytes,
        {},
      );
      expect(parsedSecret1.data).toBe('private-key-1');
      expect(parsedSecret1.type).toBe(SecretType.PrivateKey);

      const secret2 = new SecretMetadata<Uint8Array>(MOCK_SEED_PHRASE, {
        type: SecretType.Mnemonic,
      });
      expect(secret2.data).toStrictEqual(MOCK_SEED_PHRASE);
      expect(secret2.type).toBe(SecretType.Mnemonic);

      const secret2Bytes = secret2.toBytes();
      const parsedSecret2 = SecretMetadata.fromRawMetadata<Uint8Array>(
        secret2Bytes,
        {},
      );
      expect(parsedSecret2.data).toStrictEqual(MOCK_SEED_PHRASE);
      expect(parsedSecret2.type).toBe(SecretType.Mnemonic);
    });

    it('should be able to parse the array of Mixed SecretMetadata', () => {
      const mockPrivKeyString = '0xdeadbeef';
      const secret1 = new SecretMetadata<string>(mockPrivKeyString, {
        type: SecretType.PrivateKey,
      });
      const secret2 = new SecretMetadata<Uint8Array>(MOCK_SEED_PHRASE, {
        type: SecretType.Mnemonic,
      });

      const secrets = [secret1.toBytes(), secret2.toBytes()];

      const parsedSecrets = secrets
        .map((secret) => SecretMetadata.fromRawMetadata(secret, {}))
        .sort((a, b) => SecretMetadata.compareByTimestamp(a, b, 'asc'));
      expect(parsedSecrets).toHaveLength(2);
      expect(parsedSecrets[0].data).toBe(mockPrivKeyString);
      expect(parsedSecrets[0].type).toBe(SecretType.PrivateKey);
      expect(parsedSecrets[1].data).toStrictEqual(MOCK_SEED_PHRASE);
      expect(parsedSecrets[1].type).toBe(SecretType.Mnemonic);
    });

    it('should be able to filter the array of SecretMetadata by type', () => {
      const mockPrivKeyString = '0xdeadbeef';
      const secret1 = new SecretMetadata<string>(mockPrivKeyString, {
        type: SecretType.PrivateKey,
      });
      const secret2 = new SecretMetadata<Uint8Array>(MOCK_SEED_PHRASE, {
        type: SecretType.Mnemonic,
      });
      const secret3 = new SecretMetadata(MOCK_SEED_PHRASE);

      const secrets = [secret1.toBytes(), secret2.toBytes(), secret3.toBytes()];

      const allSecrets = secrets
        .map((secret) => SecretMetadata.fromRawMetadata(secret, {}))
        .sort((a, b) => SecretMetadata.compareByTimestamp(a, b, 'asc'));

      const mnemonicSecrets = allSecrets.filter((secret) =>
        SecretMetadata.matchesType(secret, SecretType.Mnemonic),
      );
      expect(mnemonicSecrets).toHaveLength(2);
      expect(mnemonicSecrets[0].data).toStrictEqual(MOCK_SEED_PHRASE);
      expect(mnemonicSecrets[0].type).toBe(SecretType.Mnemonic);
      expect(mnemonicSecrets[1].data).toStrictEqual(MOCK_SEED_PHRASE);
      expect(mnemonicSecrets[1].type).toBe(SecretType.Mnemonic);

      const privateKeySecrets = allSecrets.filter((secret) =>
        SecretMetadata.matchesType(secret, SecretType.PrivateKey),
      );

      expect(privateKeySecrets).toHaveLength(1);
      expect(privateKeySecrets[0].data).toBe(mockPrivKeyString);
      expect(privateKeySecrets[0].type).toBe(SecretType.PrivateKey);
    });

    it('should derive type from dataType (V2)', () => {
      const srp1 = new SecretMetadata(MOCK_SEED_PHRASE, {
        dataType: EncAccountDataType.PrimarySrp,
      });
      expect(srp1.type).toBe(SecretType.Mnemonic);
      expect(srp1.dataType).toBe(EncAccountDataType.PrimarySrp);

      const srp2 = new SecretMetadata(MOCK_SEED_PHRASE, {
        dataType: EncAccountDataType.ImportedSrp,
      });
      expect(srp2.type).toBe(SecretType.Mnemonic);
      expect(srp2.dataType).toBe(EncAccountDataType.ImportedSrp);

      const pk = new SecretMetadata<string>('0xdeadbeef', {
        dataType: EncAccountDataType.ImportedPrivateKey,
      });
      expect(pk.type).toBe(SecretType.PrivateKey);
      expect(pk.dataType).toBe(EncAccountDataType.ImportedPrivateKey);
    });

    it('should be able to create SecretMetadata with storage metadata', () => {
      const secretMetadata = new SecretMetadata(MOCK_SEED_PHRASE, {
        dataType: EncAccountDataType.PrimarySrp,
        itemId: 'test-item-id',
        createdAt: '00000001-0000-1000-8000-000000000001',
      });

      expect(secretMetadata.data).toStrictEqual(MOCK_SEED_PHRASE);
      expect(secretMetadata.type).toBe(SecretType.Mnemonic);
      expect(secretMetadata.itemId).toBe('test-item-id');
      expect(secretMetadata.dataType).toBe(EncAccountDataType.PrimarySrp);
      expect(secretMetadata.createdAt).toBe(
        '00000001-0000-1000-8000-000000000001',
      );
    });

    it('should have undefined storage metadata when not provided', () => {
      const secretMetadata = new SecretMetadata(MOCK_SEED_PHRASE);

      expect(secretMetadata.data).toStrictEqual(MOCK_SEED_PHRASE);
      expect(secretMetadata.itemId).toBeUndefined();
      expect(secretMetadata.dataType).toBeUndefined();
      expect(secretMetadata.createdAt).toBeUndefined();
    });

    it('should NOT serialize storage metadata in toBytes()', () => {
      const secretMetadata = new SecretMetadata(MOCK_SEED_PHRASE, {
        dataType: EncAccountDataType.PrimarySrp,
        itemId: 'test-item-id',
        createdAt: '00000001-0000-1000-8000-000000000001',
      });

      const serializedBytes = secretMetadata.toBytes();
      const serializedString = bytesToString(serializedBytes);
      const parsed = JSON.parse(serializedString);

      // Storage metadata should NOT be in serialized data
      expect(parsed.itemId).toBeUndefined();
      expect(parsed.dataType).toBeUndefined();
      expect(parsed.createdAt).toBeUndefined();

      // Only encrypted metadata should be present
      expect(parsed.data).toBeDefined();
      expect(parsed.timestamp).toBeDefined();
      expect(parsed.type).toBe(SecretType.Mnemonic);
    });

    it('should be able to parse raw metadata with storage metadata', () => {
      const originalMetadata = new SecretMetadata(MOCK_SEED_PHRASE, {
        type: SecretType.Mnemonic,
      });
      const serializedBytes = originalMetadata.toBytes();

      const parsedMetadata = SecretMetadata.fromRawMetadata(serializedBytes, {
        itemId: 'server-assigned-id',
        dataType: EncAccountDataType.ImportedSrp,
        createdAt: '00000002-0000-1000-8000-000000000002',
      });

      expect(parsedMetadata.data).toStrictEqual(MOCK_SEED_PHRASE);
      expect(parsedMetadata.type).toBe(SecretType.Mnemonic);
      expect(parsedMetadata.itemId).toBe('server-assigned-id');
      expect(parsedMetadata.dataType).toBe(EncAccountDataType.ImportedSrp);
      expect(parsedMetadata.createdAt).toBe(
        '00000002-0000-1000-8000-000000000002',
      );
    });
  });

  describe('store and recover keyring encryption key', () => {
    const GLOBAL_PASSWORD = 'global-password';
    const RECOVERED_PASSWORD = 'recovered-password';

    it('should identify a primary SRP mismatch when explicitly requested', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
          }),
        },
        async ({ controller, toprfClient, baseMessenger }) => {
          await mockCreateToprfKeyAndBackupSeedPhrase(
            toprfClient,
            controller,
            baseMessenger,
            RECOVERED_PASSWORD,
            MOCK_SEED_PHRASE,
            MOCK_KEYRING_ID,
          );

          await baseMessenger.call(
            'SeedlessOnboardingController:storeKeyringEncryptionKey',
            MOCK_KEYRING_ENCRYPTION_KEY,
          );

          const mockToprfEncryptor = createMockToprfEncryptor();
          const encKey = mockToprfEncryptor.deriveEncKey(GLOBAL_PASSWORD);
          const pwEncKey = mockToprfEncryptor.derivePwEncKey(GLOBAL_PASSWORD);
          const authKeyPair =
            mockToprfEncryptor.deriveAuthKeyPair(GLOBAL_PASSWORD);
          vi.spyOn(toprfClient, 'recoverEncKey').mockResolvedValue({
            encKey,
            authKeyPair,
            pwEncKey,
            envelopeKeys: deriveTestEnvelopeKeys(new Uint8Array(32)),
            rateLimitResetResult: Promise.resolve(),
            keyShareIndex: 1,
          });

          const recoveredPwEncKey =
            mockToprfEncryptor.derivePwEncKey(RECOVERED_PASSWORD);
          vi.spyOn(toprfClient, 'recoverPwEncKey').mockResolvedValueOnce({
            pwEncKey: recoveredPwEncKey,
          });

          const exportSeedPhrase = vi.fn().mockResolvedValue(MOCK_SEED_PHRASE);
          const trackEvent = vi.fn();
          baseMessenger.registerActionHandler(
            'KeyringController:exportSeedPhrase',
            exportSeedPhrase,
          );
          baseMessenger.registerActionHandler(
            'AnalyticsController:trackEvent',
            trackEvent,
          );
          vi.spyOn(
            toprfClient,
            'fetchAllSecretDataItems',
          ).mockResolvedValueOnce([
            {
              data: new SecretMetadata(stringToBytes('remote primary srp'), {
                timestamp: 1,
                type: SecretType.Mnemonic,
              }).toBytes(),
              itemId: 'remote-primary-srp',
              version: 'v1',
            },
          ]);

          await baseMessenger.call('SeedlessOnboardingController:setLocked');
          mockFetchAuthPubKey(
            toprfClient,
            base64ToBytes(MOCK_AUTH_PUB_KEY_OUTDATED),
          );
          await baseMessenger.call(
            'SeedlessOnboardingController:reconcilePassword',
            {
              globalPassword: GLOBAL_PASSWORD,
            },
          );

          await baseMessenger.call(
            'SeedlessOnboardingController:identifyIncompleteMetadataBackup',
            GLOBAL_PASSWORD,
          );

          expect(exportSeedPhrase).toHaveBeenCalledWith({
            password: GLOBAL_PASSWORD,
          });
          expect(trackEvent).toHaveBeenCalledWith(
            expect.objectContaining({
              name: SeedlessPrimarySrpMismatchEventName,
            }),
          );
        },
      );
    });

    describe('missing primary SRP repair', () => {
      const MISSING_PRIMARY_REMOTE_ITEMS = [
        {
          data: new SecretMetadata(MOCK_PRIVATE_KEY, {
            dataType: EncAccountDataType.ImportedPrivateKey,
          }).toBytes(),
          itemId: 'remote-private-key',
          version: 'v2' as const,
          dataType: EncAccountDataType.ImportedPrivateKey,
        },
      ];

      /**
       * Run a test against an unlocked controller whose remote backup holds the
       * given items.
       *
       * @param options - The options.
       * @param options.remoteItems - The items returned by the metadata service.
       * @param options.exportSeedPhrase - The handler for exporting the local primary SRP.
       * @param testFn - The test body.
       */
      async function withRepairScenario(
        {
          remoteItems,
          exportSeedPhrase = vi.fn().mockResolvedValue(MOCK_SEED_PHRASE),
        }: {
          remoteItems: Awaited<
            ReturnType<ToprfSecureBackup['fetchAllSecretDataItems']>
          >;
          exportSeedPhrase?: Mock;
        },
        testFn: (args: {
          controller: SeedlessOnboardingController<
            EncryptionKey | CryptoKey,
            KeyDerivationOptions
          >;
          baseMessenger: RootMessenger;
          toprfClient: ToprfSecureBackup;
          addSecretDataItem: Mock;
          updateSecretDataItem: Mock;
          identify: () => Promise<void>;
        }) => Promise<void>,
      ): Promise<void> {
        await withController(
          {
            state: getMockInitialControllerState({
              withMockAuthenticatedUser: true,
              withMockAuthPubKey: true,
            }),
          },
          async ({ controller, toprfClient, baseMessenger }) => {
            await mockCreateToprfKeyAndBackupSeedPhrase(
              toprfClient,
              controller,
              baseMessenger,
              RECOVERED_PASSWORD,
              MOCK_SEED_PHRASE,
              MOCK_KEYRING_ID,
            );
            await baseMessenger.call(
              'SeedlessOnboardingController:storeKeyringEncryptionKey',
              MOCK_KEYRING_ENCRYPTION_KEY,
            );

            baseMessenger.registerActionHandler(
              'KeyringController:exportSeedPhrase',
              exportSeedPhrase,
            );
            baseMessenger.registerActionHandler(
              'AnalyticsController:trackEvent',
              vi.fn(),
            );

            mockFetchAuthPubKey(
              toprfClient,
              base64ToBytes(controller.state.authPubKey as string),
            );
            vi.spyOn(toprfClient, 'fetchAllSecretDataItems').mockResolvedValue(
              remoteItems,
            );
            const addSecretDataItem = vi
              .spyOn(toprfClient, 'addSecretDataItem')
              .mockResolvedValue(undefined);
            const updateSecretDataItem = vi
              .spyOn(toprfClient, 'updateSecretDataItem')
              .mockResolvedValue(undefined);

            await testFn({
              controller,
              baseMessenger,
              toprfClient,
              addSecretDataItem,
              updateSecretDataItem,
              identify: () =>
                baseMessenger.call(
                  'SeedlessOnboardingController:identifyIncompleteMetadataBackup',
                  GLOBAL_PASSWORD,
                ),
            });
          },
        );
      }

      it('adds the local primary SRP when the remote backup has no primary SRP', async () => {
        await withRepairScenario(
          { remoteItems: MISSING_PRIMARY_REMOTE_ITEMS },
          async ({ addSecretDataItem, identify }) => {
            await identify();

            expect(addSecretDataItem).toHaveBeenCalledTimes(1);
            expect(addSecretDataItem).toHaveBeenCalledWith({
              encKey: expect.any(Uint8Array),
              authKeyPair: expect.any(Object),
              dataType: EncAccountDataType.PrimarySrp,
              version: 'v2',
              secretData: expect.any(Uint8Array),
            });

            const { secretData } = addSecretDataItem.mock.calls[0][0] as {
              secretData: Uint8Array;
            };
            const metadata = SecretMetadata.fromRawMetadata(secretData, {});
            expect(metadata.data).toStrictEqual(MOCK_SEED_PHRASE);
            expect(metadata.type).toBe(SecretType.Mnemonic);
          },
        );
      });

      it('adds the local primary SRP as v2 when the remote backup is empty', async () => {
        await withRepairScenario(
          { remoteItems: [] },
          async ({ addSecretDataItem, identify }) => {
            await identify();

            expect(addSecretDataItem).toHaveBeenCalledTimes(1);
            expect(addSecretDataItem).toHaveBeenCalledWith(
              expect.objectContaining({
                dataType: EncAccountDataType.PrimarySrp,
              }),
            );
          },
        );
      });

      it('migrates a legacy private key to v2 before adding the local primary SRP when the remote backup is v1', async () => {
        await withRepairScenario(
          {
            remoteItems: [
              {
                data: new SecretMetadata(MOCK_PRIVATE_KEY, {
                  type: SecretType.PrivateKey,
                }).toBytes(),
                itemId: 'remote-legacy-private-key',
                version: 'v1' as const,
              },
            ],
          },
          async ({ addSecretDataItem, updateSecretDataItem, identify }) => {
            await identify();

            expect(updateSecretDataItem).toHaveBeenCalledTimes(1);
            expect(updateSecretDataItem).toHaveBeenCalledWith({
              itemId: 'remote-legacy-private-key',
              dataType: EncAccountDataType.ImportedPrivateKey,
              authKeyPair: expect.any(Object),
            });
            expect(addSecretDataItem).toHaveBeenCalledTimes(1);
            expect(addSecretDataItem).toHaveBeenCalledWith(
              expect.objectContaining({
                dataType: EncAccountDataType.PrimarySrp,
                version: 'v2',
              }),
            );
          },
        );
      });

      it('does not add anything when the remote backup already has a primary SRP', async () => {
        await withRepairScenario(
          {
            remoteItems: [
              {
                data: new SecretMetadata(MOCK_SEED_PHRASE, {
                  dataType: EncAccountDataType.PrimarySrp,
                }).toBytes(),
                itemId: 'remote-primary-srp',
                version: 'v2',
              },
            ],
          },
          async ({ addSecretDataItem, identify }) => {
            await identify();

            expect(addSecretDataItem).not.toHaveBeenCalled();
          },
        );
      });

      it('adds the local primary SRP when the remote backup only has imported SRPs', async () => {
        await withRepairScenario(
          {
            remoteItems: [
              {
                data: new SecretMetadata(stringToBytes('imported srp'), {
                  dataType: EncAccountDataType.ImportedSrp,
                }).toBytes(),
                itemId: 'remote-imported-srp',
                version: 'v2',
                dataType: EncAccountDataType.ImportedSrp,
              },
            ],
          },
          async ({ addSecretDataItem, identify }) => {
            await identify();

            expect(addSecretDataItem).toHaveBeenCalledTimes(1);
          },
        );
      });

      it('demotes a legacy untagged mnemonic that differs from the local primary SRP and adds the local one', async () => {
        await withRepairScenario(
          {
            remoteItems: [
              {
                data: new SecretMetadata(stringToBytes('legacy primary srp'), {
                  timestamp: 1,
                  type: SecretType.Mnemonic,
                }).toBytes(),
                itemId: 'remote-legacy-srp',
                version: 'v1',
              },
            ],
          },
          async ({ addSecretDataItem, updateSecretDataItem, identify }) => {
            await identify();

            expect(updateSecretDataItem).toHaveBeenCalledWith({
              itemId: 'remote-legacy-srp',
              dataType: EncAccountDataType.ImportedSrp,
              authKeyPair: expect.any(Object),
            });
            expect(addSecretDataItem).toHaveBeenCalledWith(
              expect.objectContaining({
                dataType: EncAccountDataType.PrimarySrp,
                version: 'v2',
              }),
            );
          },
        );
      });

      it('does not add anything when the remote items cannot be parsed', async () => {
        await withRepairScenario(
          {
            remoteItems: [
              {
                data: stringToBytes('not valid metadata'),
                itemId: 'remote-invalid-item',
                version: 'v2',
              },
            ],
          },
          async ({ addSecretDataItem, identify }) => {
            expect(await identify()).toBeUndefined();
            expect(addSecretDataItem).not.toHaveBeenCalled();
          },
        );
      });

      it('does not add anything when exporting the local primary SRP fails', async () => {
        await withRepairScenario(
          {
            remoteItems: MISSING_PRIMARY_REMOTE_ITEMS,
            exportSeedPhrase: vi
              .fn()
              .mockRejectedValue(new Error('export failed')),
          },
          async ({ addSecretDataItem, identify }) => {
            expect(await identify()).toBeUndefined();
            expect(addSecretDataItem).not.toHaveBeenCalled();
          },
        );
      });

      it('does not add anything when the identity changes during the repair', async () => {
        const exportSeedPhrase = vi.fn();

        await withRepairScenario(
          { remoteItems: MISSING_PRIMARY_REMOTE_ITEMS, exportSeedPhrase },
          async ({ baseMessenger, addSecretDataItem, identify }) => {
            exportSeedPhrase.mockImplementation(async () => {
              await baseMessenger.call(
                'SeedlessOnboardingController:clearState',
              );
              return MOCK_SEED_PHRASE;
            });

            await identify();

            expect(addSecretDataItem).not.toHaveBeenCalled();
          },
        );
      });

      it('does not throw when the password is out of sync', async () => {
        await withRepairScenario(
          { remoteItems: MISSING_PRIMARY_REMOTE_ITEMS },
          async ({ toprfClient, addSecretDataItem, identify }) => {
            vi.spyOn(toprfClient, 'fetchAuthPubKey').mockRejectedValueOnce(
              new Error('fetch failed'),
            );

            expect(await identify()).toBeUndefined();
            expect(addSecretDataItem).not.toHaveBeenCalled();
          },
        );
      });

      it('does not throw when writing the backup fails', async () => {
        await withRepairScenario(
          { remoteItems: MISSING_PRIMARY_REMOTE_ITEMS },
          async ({ addSecretDataItem, identify }) => {
            addSecretDataItem.mockRejectedValueOnce(new Error('write failed'));

            expect(await identify()).toBeUndefined();
            expect(addSecretDataItem).toHaveBeenCalledTimes(1);
          },
        );
      });

      it('saves NONE after the check that verifies a repair, then skips later checks', async () => {
        await withRepairScenario(
          { remoteItems: MISSING_PRIMARY_REMOTE_ITEMS },
          async ({ controller, toprfClient, addSecretDataItem, identify }) => {
            await identify();

            expect(controller.state.primarySrpRepairStatus).toBeUndefined();

            vi.spyOn(toprfClient, 'fetchAllSecretDataItems').mockResolvedValue([
              {
                data: new SecretMetadata(MOCK_SEED_PHRASE, {
                  dataType: EncAccountDataType.PrimarySrp,
                }).toBytes(),
                itemId: 'remote-primary-srp',
                version: 'v2',
                dataType: EncAccountDataType.PrimarySrp,
              },
            ]);
            addSecretDataItem.mockClear();

            await identify();

            expect(controller.state.primarySrpRepairStatus).toBe(
              PrimarySrpRepairStatus.None,
            );
            expect(addSecretDataItem).not.toHaveBeenCalled();

            const fetchAllSecretDataItems =
              toprfClient.fetchAllSecretDataItems as Mock;
            fetchAllSecretDataItems.mockClear();

            await identify();

            expect(fetchAllSecretDataItems).not.toHaveBeenCalled();
          },
        );
      });

      it('saves FAIL when the repair write fails', async () => {
        await withRepairScenario(
          { remoteItems: MISSING_PRIMARY_REMOTE_ITEMS },
          async ({ controller, addSecretDataItem, identify }) => {
            addSecretDataItem.mockRejectedValueOnce(new Error('write failed'));

            await identify();

            expect(controller.state.primarySrpRepairStatus).toBe(
              PrimarySrpRepairStatus.Fail,
            );
          },
        );
      });
    });

    it('should throw if identifyIncompleteMetadataBackup is called while locked', async () => {
      await withController(async ({ baseMessenger }) => {
        await expect(
          baseMessenger.call(
            'SeedlessOnboardingController:identifyIncompleteMetadataBackup',
            GLOBAL_PASSWORD,
          ),
        ).rejects.toThrow(
          SeedlessOnboardingControllerErrorMessage.ControllerLocked,
        );
      });
    });

    it('should throw if key not set', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
          }),
        },
        async ({ controller, toprfClient, baseMessenger }) => {
          // Setup and store keyring encryption key.
          await mockCreateToprfKeyAndBackupSeedPhrase(
            toprfClient,
            controller,
            baseMessenger,
            RECOVERED_PASSWORD,
            MOCK_SEED_PHRASE,
            MOCK_KEYRING_ID,
          );

          await expect(
            baseMessenger.call(
              'SeedlessOnboardingController:loadKeyringEncryptionKey',
            ),
          ).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.EncryptedKeyringEncryptionKeyNotSet,
          );
        },
      );
    });

    it('should store and load keyring encryption key', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
          }),
        },
        async ({ controller, toprfClient, baseMessenger }) => {
          await newUserSetup(
            toprfClient,
            controller,
            baseMessenger,
            RECOVERED_PASSWORD,
          );

          const result = await baseMessenger.call(
            'SeedlessOnboardingController:loadKeyringEncryptionKey',
          );
          expect(result).toStrictEqual(MOCK_KEYRING_ENCRYPTION_KEY);
        },
      );
    });

    it('should load keyring encryption key after change password', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
          }),
        },
        async ({ controller, toprfClient, baseMessenger }) => {
          await newUserSetup(
            toprfClient,
            controller,
            baseMessenger,
            RECOVERED_PASSWORD,
          );

          await mockChangePassword(
            controller,
            toprfClient,
            RECOVERED_PASSWORD,
            GLOBAL_PASSWORD,
          );

          await baseMessenger.call(
            'SeedlessOnboardingController:changePassword',
            GLOBAL_PASSWORD,
            RECOVERED_PASSWORD,
          );

          const result = await baseMessenger.call(
            'SeedlessOnboardingController:loadKeyringEncryptionKey',
          );

          expect(result).toStrictEqual(MOCK_KEYRING_ENCRYPTION_KEY);
        },
      );
    });
  });

  describe('token refresh functionality', () => {
    const MOCK_PASSWORD = 'mock-password';
    const NEW_MOCK_PASSWORD = 'new-mock-password';

    it('should skip access token check when vault is locked', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
          }),
        },
        async ({ controller, toprfClient, baseMessenger }) => {
          // Ensure the controller is locked
          await baseMessenger.call('SeedlessOnboardingController:setLocked');

          // Mock fetchAuthPubKey to return a valid response
          vi.spyOn(toprfClient, 'fetchAuthPubKey').mockResolvedValue({
            authPubKey: base64ToBytes(MOCK_AUTH_PUB_KEY),
            keyIndex: 1,
          });

          // Mock the token expiration checks
          vi.spyOn(controller, 'checkNodeAuthTokenExpired').mockReturnValue(
            false,
          );
          vi.spyOn(
            controller,
            'checkMetadataAccessTokenExpired',
          ).mockReturnValue(false);
          vi.spyOn(controller, 'checkAccessTokenExpired').mockReturnValue(true);

          // This should not trigger token refresh since access token check is skipped when locked
          await baseMessenger.call(
            'SeedlessOnboardingController:resolvePasswordSyncState',
          );

          // Verify that refreshAuthTokens was not called
          expect(controller.checkAccessTokenExpired).not.toHaveBeenCalled();
        },
      );
    });

    it('should not retry on non-token-related errors in executeWithTokenRefresh', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
          }),
        },
        async ({ toprfClient, baseMessenger }) => {
          // Mock fetchAuthPubKey to throw a non-token-related error
          vi.spyOn(toprfClient, 'fetchAuthPubKey').mockRejectedValue(
            new Error('Network error'),
          );

          // This should throw without retrying (non-token error).
          await expect(
            baseMessenger.call(
              'SeedlessOnboardingController:resolvePasswordSyncState',
            ),
          ).rejects.toThrow(/./u);

          // Verify that fetchAuthPubKey was only called once (no retry)
          expect(toprfClient.fetchAuthPubKey).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('should refresh tokens and retry when fetchAuthPubKey throws an auth token error in resolvePasswordSyncState', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withMockAuthPubKey: true,
          }),
        },
        async ({ toprfClient, baseMessenger, mockRefreshJWTToken }) => {
          vi.spyOn(toprfClient, 'fetchAuthPubKey')
            .mockRejectedValueOnce(
              new SomeError({
                errors: [],
                responses: [],
                predicate: new TOPRFError(
                  TOPRFErrorCode.AuthTokenExpired,
                  'Auth token expired',
                ),
              }),
            )
            .mockResolvedValueOnce({
              authPubKey: base64ToBytes(MOCK_AUTH_PUB_KEY),
              keyIndex: 1,
            });
          vi.spyOn(toprfClient, 'authenticate').mockResolvedValueOnce({
            nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
            isNewUser: false,
          });

          const instruction = await baseMessenger.call(
            'SeedlessOnboardingController:resolvePasswordSyncState',
          );

          expect(instruction).toBe(PasswordSyncInstruction.InSync);
          expect(mockRefreshJWTToken).toHaveBeenCalledTimes(1);
          expect(toprfClient.fetchAuthPubKey).toHaveBeenCalledTimes(2);
        },
      );
    });

    describe('checkNodeAuthTokenExpired with token refresh', () => {
      it('should return true if the node auth token is expired', async () => {
        const expiredToken = createMockNodeAuthToken({
          exp: Date.now() / 1000 - 1000,
        });
        await withController(
          {
            state: {
              ...getMockInitialControllerState({
                withMockAuthenticatedUser: true,
              }),
              nodeAuthTokens: [
                {
                  authToken: expiredToken,
                  nodeIndex: 0,
                  nodePubKey: 'mock-node-pub-key',
                },
                {
                  authToken: expiredToken,
                  nodeIndex: 1,
                  nodePubKey: 'mock-node-pub-key-2',
                },
                {
                  authToken: expiredToken,
                  nodeIndex: 2,
                  nodePubKey: 'mock-node-pub-key-3',
                },
              ],
            },
          },
          async ({ baseMessenger }) => {
            const isExpired = baseMessenger.call(
              'SeedlessOnboardingController:checkNodeAuthTokenExpired',
            );
            expect(isExpired).toBe(true);
          },
        );
      });

      it('should return false if the node auth token is not expired', async () => {
        const validToken = createMockNodeAuthToken({
          exp: Date.now() / 1000 + 1000,
        });
        await withController(
          {
            state: {
              ...getMockInitialControllerState({
                withMockAuthenticatedUser: true,
              }),
              nodeAuthTokens: [
                {
                  authToken: validToken,
                  nodeIndex: 0,
                  nodePubKey: 'mock-node-pub-key',
                },
                {
                  authToken: validToken,
                  nodeIndex: 1,
                  nodePubKey: 'mock-node-pub-key-2',
                },
                {
                  authToken: validToken,
                  nodeIndex: 2,
                  nodePubKey: 'mock-node-pub-key-3',
                },
              ],
            },
          },
          async ({ baseMessenger }) => {
            const isExpired = baseMessenger.call(
              'SeedlessOnboardingController:checkNodeAuthTokenExpired',
            );
            expect(isExpired).toBe(false);
          },
        );
      });

      it('should return true when node auth token is past its expiry', async () => {
        const expiredToken = createMockNodeAuthToken({
          exp: Math.floor(Date.now() / 1000) - 1,
        });
        await withController(
          {
            state: {
              ...getMockInitialControllerState({
                withMockAuthenticatedUser: true,
              }),
              // assertIsAuthenticatedUser requires ≥ 3 tokens; only the first is checked
              nodeAuthTokens: MOCK_NODE_AUTH_TOKENS.map((token, i) => ({
                ...token,
                authToken: i === 0 ? expiredToken : token.authToken,
              })),
            },
          },
          async ({ controller, baseMessenger }) => {
            vi.spyOn(controller, 'checkNodeAuthTokenExpired').mockRestore();

            const isExpired = baseMessenger.call(
              'SeedlessOnboardingController:checkNodeAuthTokenExpired',
            );
            expect(isExpired).toBe(true);
          },
        );
      });

      it('should return false when node auth token has not yet reached its expiry', async () => {
        const validToken = createMockNodeAuthToken({
          exp: Math.floor(Date.now() / 1000) + 7000,
        });
        await withController(
          {
            state: {
              ...getMockInitialControllerState({
                withMockAuthenticatedUser: true,
              }),
              // assertIsAuthenticatedUser requires ≥ 3 tokens; only the first is checked
              nodeAuthTokens: MOCK_NODE_AUTH_TOKENS.map((token, idx) => ({
                ...token,
                authToken: idx === 0 ? validToken : token.authToken,
              })),
            },
          },
          async ({ controller, baseMessenger }) => {
            vi.spyOn(controller, 'checkNodeAuthTokenExpired').mockRestore();

            const isExpired = baseMessenger.call(
              'SeedlessOnboardingController:checkNodeAuthTokenExpired',
            );
            expect(isExpired).toBe(false);
          },
        );
      });
    });

    describe('resolvePasswordSyncState with token refresh', () => {
      it('should retry resolvePasswordSyncState after refreshing expired tokens', async () => {
        await withController(
          {
            state: {
              ...getMockInitialControllerState({
                withMockAuthenticatedUser: true,
                withMockAuthPubKey: true,
              }),
              nodeAuthTokens: MOCK_NODE_AUTH_TOKENS.map((nodeAuthToken) => ({
                ...nodeAuthToken,
                authToken: createMockNodeAuthToken({
                  exp: Date.now() / 1000 - 1000,
                }),
              })),
            },
          },
          async ({
            controller,
            toprfClient,
            mockRefreshJWTToken,
            baseMessenger,
          }) => {
            mockFetchAuthPubKey(
              toprfClient,
              base64ToBytes(controller.state.authPubKey as string),
            );

            vi.spyOn(controller, 'checkNodeAuthTokenExpired').mockRestore();

            // Mock authenticate for token refresh
            vi.spyOn(toprfClient, 'authenticate').mockResolvedValue({
              nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
              isNewUser: false,
            });

            await baseMessenger.call(
              'SeedlessOnboardingController:resolvePasswordSyncState',
            );

            expect(mockRefreshJWTToken).toHaveBeenCalled();
          },
        );
      });
    });

    describe('changePassword with token refresh', () => {
      it('should retry changePassword after refreshing expired tokens', async () => {
        await withController(
          {
            state: getMockInitialControllerState({
              withMockAuthenticatedUser: true,
              withMockAuthPubKey: true,
            }),
          },
          async ({
            controller,
            toprfClient,
            mockRefreshJWTToken,
            baseMessenger,
          }) => {
            await mockCreateToprfKeyAndBackupSeedPhrase(
              toprfClient,
              controller,
              baseMessenger,
              MOCK_PASSWORD,
              MOCK_SEED_PHRASE,
              MOCK_KEYRING_ID,
            );

            mockFetchAuthPubKey(
              toprfClient,
              base64ToBytes(controller.state.authPubKey as string),
            );

            // Mock the recover enc key
            mockRecoverEncKey(toprfClient, MOCK_PASSWORD);

            // Mock changeEncKey to fail first with token expired error, then succeed
            const mockToprfEncryptor = createMockToprfEncryptor();
            const newEncKey =
              mockToprfEncryptor.deriveEncKey(NEW_MOCK_PASSWORD);
            const newPwEncKey =
              mockToprfEncryptor.derivePwEncKey(NEW_MOCK_PASSWORD);
            const newAuthKeyPair =
              mockToprfEncryptor.deriveAuthKeyPair(NEW_MOCK_PASSWORD);

            vi.spyOn(toprfClient, 'changeEncKey')
              .mockImplementationOnce(() => {
                // Mock the recover enc key for second time
                mockRecoverEncKey(toprfClient, NEW_MOCK_PASSWORD);

                // First call fails with token expired error
                throw new TOPRFError(
                  TOPRFErrorCode.AuthTokenExpired,
                  'Auth token expired',
                );
              })
              .mockResolvedValueOnce({
                encKey: newEncKey,
                pwEncKey: newPwEncKey,
                authKeyPair: newAuthKeyPair,
              });

            // Mock authenticate for token refresh
            vi.spyOn(toprfClient, 'authenticate').mockResolvedValue({
              nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
              isNewUser: false,
            });

            await baseMessenger.call(
              'SeedlessOnboardingController:changePassword',
              NEW_MOCK_PASSWORD,
              MOCK_PASSWORD,
            );

            // Verify that getNewRefreshToken was called
            expect(mockRefreshJWTToken).toHaveBeenCalledWith({
              connection: controller.state.authConnection,
              refreshToken,
            });

            // Verify that changeEncKey was called twice (once failed, once succeeded)
            expect(toprfClient.changeEncKey).toHaveBeenCalledTimes(2);

            // Verify that authenticate was called during token refresh
            expect(toprfClient.authenticate).toHaveBeenCalled();
          },
        );
      });

      it('should fail if token refresh fails during changePassword', async () => {
        await withController(
          {
            state: getMockInitialControllerState({
              withMockAuthenticatedUser: true,
              withMockAuthPubKey: true,
            }),
          },
          async ({
            controller,
            toprfClient,
            mockRefreshJWTToken,
            baseMessenger,
          }) => {
            await mockCreateToprfKeyAndBackupSeedPhrase(
              toprfClient,
              controller,
              baseMessenger,
              MOCK_PASSWORD,
              MOCK_SEED_PHRASE,
              MOCK_KEYRING_ID,
            );

            mockFetchAuthPubKey(
              toprfClient,
              base64ToBytes(controller.state.authPubKey as string),
            );

            // Mock the recover enc key
            mockRecoverEncKey(toprfClient, MOCK_PASSWORD);

            // Mock changeEncKey to always fail with token expired error
            vi.spyOn(toprfClient, 'changeEncKey').mockImplementationOnce(() => {
              throw new TOPRFError(
                TOPRFErrorCode.AuthTokenExpired,
                'Auth token expired',
              );
            });

            // Mock getNewRefreshToken to fail
            mockRefreshJWTToken.mockRejectedValueOnce(
              new Error('Failed to get new refresh token'),
            );

            await expect(
              baseMessenger.call(
                'SeedlessOnboardingController:changePassword',
                NEW_MOCK_PASSWORD,
                MOCK_PASSWORD,
              ),
            ).rejects.toThrow(
              SeedlessOnboardingControllerErrorMessage.FailedToChangePassword,
            );

            // Verify that getNewRefreshToken was called
            expect(mockRefreshJWTToken).toHaveBeenCalled();
          },
        );
      });

      it('should not retry on non-token-related errors during changePassword', async () => {
        await withController(
          {
            state: getMockInitialControllerState({
              withMockAuthenticatedUser: true,
              withMockAuthPubKey: true,
            }),
          },
          async ({
            controller,
            toprfClient,
            mockRefreshJWTToken,
            baseMessenger,
          }) => {
            await mockCreateToprfKeyAndBackupSeedPhrase(
              toprfClient,
              controller,
              baseMessenger,
              MOCK_PASSWORD,
              MOCK_SEED_PHRASE,
              MOCK_KEYRING_ID,
            );

            mockFetchAuthPubKey(
              toprfClient,
              base64ToBytes(controller.state.authPubKey as string),
            );

            // Mock the recover enc key
            mockRecoverEncKey(toprfClient, MOCK_PASSWORD);

            // Mock changeEncKey to fail with a non-token error
            vi.spyOn(toprfClient, 'changeEncKey').mockRejectedValue(
              new Error('Some other error'),
            );

            await expect(
              baseMessenger.call(
                'SeedlessOnboardingController:changePassword',
                NEW_MOCK_PASSWORD,
                MOCK_PASSWORD,
              ),
            ).rejects.toThrow(
              SeedlessOnboardingControllerErrorMessage.FailedToChangePassword,
            );

            // Verify that getNewRefreshToken was NOT called
            expect(mockRefreshJWTToken).not.toHaveBeenCalled();

            // Verify that changeEncKey was only called once (no retry)
            expect(toprfClient.changeEncKey).toHaveBeenCalledTimes(1);
          },
        );
      });
    });

    describe('addNewSecretData with token refresh', () => {
      const NEW_KEY_RING = {
        id: 'new-keyring-1',
        seedPhrase: stringToBytes('new mock seed phrase 1'),
      };

      it('should retry addNewSecretData after refreshing expired tokens', async () => {
        const mockToprfEncryptor = createMockToprfEncryptor();
        const MOCK_ENCRYPTION_KEY =
          mockToprfEncryptor.deriveEncKey(MOCK_PASSWORD);
        const MOCK_PW_ENCRYPTION_KEY =
          mockToprfEncryptor.derivePwEncKey(MOCK_PASSWORD);
        const MOCK_AUTH_KEY_PAIR =
          mockToprfEncryptor.deriveAuthKeyPair(MOCK_PASSWORD);
        const { encryptedMockVault, vaultEncryptionKey, vaultEncryptionSalt } =
          await createMockVault(
            MOCK_ENCRYPTION_KEY,
            MOCK_PW_ENCRYPTION_KEY,
            MOCK_AUTH_KEY_PAIR,
            MOCK_PASSWORD,
          );

        await withController(
          {
            state: getMockInitialControllerState({
              withMockAuthenticatedUser: true,
              withMockAuthPubKey: true,
              vault: encryptedMockVault,
              vaultEncryptionKey,
              vaultEncryptionSalt,
            }),
          },
          async ({
            controller,
            toprfClient,
            mockRefreshJWTToken,
            baseMessenger,
          }) => {
            await baseMessenger.call(
              'SeedlessOnboardingController:submitPassword',
              MOCK_PASSWORD,
            );

            vi.spyOn(toprfClient, 'addSecretDataItem')
              .mockImplementationOnce(() => {
                // First call fails with token expired error
                throw new TOPRFError(
                  TOPRFErrorCode.AuthTokenExpired,
                  'Auth token expired',
                );
              })
              .mockResolvedValueOnce();

            // Mock authenticate for token refresh
            vi.spyOn(toprfClient, 'authenticate').mockResolvedValue({
              nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
              isNewUser: false,
            });

            mockFetchAuthPubKey(
              toprfClient,
              base64ToBytes(controller.state.authPubKey as string),
            );

            await baseMessenger.call(
              'SeedlessOnboardingController:addNewSecretData',
              NEW_KEY_RING.seedPhrase,
              EncAccountDataType.ImportedSrp,
              {
                keyringId: NEW_KEY_RING.id,
              },
            );

            // Verify that getNewRefreshToken was called
            expect(mockRefreshJWTToken).toHaveBeenCalled();

            // Verify that addSecretDataItem was called twice
            expect(toprfClient.addSecretDataItem).toHaveBeenCalledTimes(2);
          },
        );
      });
    });

    describe('restoreVaultWithPassword with token refresh', () => {
      it('should retry restoreVaultWithPassword after refreshing expired tokens', async () => {
        await withController(
          {
            state: getMockInitialControllerState({
              withMockAuthenticatedUser: true,
            }),
          },
          async ({
            controller,
            toprfClient,
            mockRefreshJWTToken,
            baseMessenger,
          }) => {
            await mockCreateToprfKeyAndBackupSeedPhrase(
              toprfClient,
              controller,
              baseMessenger,
              MOCK_PASSWORD,
              MOCK_SEED_PHRASE,
              MOCK_KEYRING_ID,
            );

            // Mock recoverEncKey
            mockRecoverEncKey(toprfClient, MOCK_PASSWORD);

            vi.spyOn(toprfClient, 'fetchAllSecretDataItems')
              .mockImplementationOnce(() => {
                // Mock the recover enc key for second time
                mockRecoverEncKey(toprfClient, MOCK_PASSWORD);
                // First call fails with token expired error
                throw new TOPRFError(
                  TOPRFErrorCode.AuthTokenExpired,
                  'Auth token expired',
                );
              })
              .mockResolvedValueOnce([]);

            // Mock authenticate for token refresh
            vi.spyOn(toprfClient, 'authenticate').mockResolvedValue({
              nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
              isNewUser: false,
            });

            await expect(
              baseMessenger.call(
                'SeedlessOnboardingController:restoreVaultWithPassword',
                { password: MOCK_PASSWORD },
              ),
            ).rejects.toThrow(
              SeedlessOnboardingControllerErrorMessage.NoSecretDataFound,
            );

            expect(mockRefreshJWTToken).toHaveBeenCalled();
            expect(toprfClient.fetchAllSecretDataItems).toHaveBeenCalledTimes(
              2,
            );
          },
        );
      });
    });

    describe('createToprfKeyAndBackupSeedPhrase with token refresh', () => {
      it('should retry createToprfKeyAndBackupSeedPhrase after refreshing expired tokens', async () => {
        await withController(
          {
            state: getMockInitialControllerState({
              withMockAuthenticatedUser: true,
            }),
          },
          async ({ toprfClient, mockRefreshJWTToken, baseMessenger }) => {
            // Mock createLocalKey
            mockcreateLocalKey(toprfClient, MOCK_PASSWORD);

            // Mock addSecretDataItem
            vi.spyOn(toprfClient, 'addSecretDataItem')
              .mockImplementationOnce(() => {
                // First call fails with token expired error
                throw new TOPRFError(
                  TOPRFErrorCode.AuthTokenExpired,
                  'Auth token expired',
                );
              })
              .mockResolvedValueOnce();

            // persist the local enc key
            const persistLocalKeySpy = vi
              .spyOn(toprfClient, 'persistLocalKey')
              .mockResolvedValueOnce();

            // Mock authenticate for token refresh
            const authenticateSpy = vi
              .spyOn(toprfClient, 'authenticate')
              .mockResolvedValueOnce({
                nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
                isNewUser: false,
              });

            await baseMessenger.call(
              'SeedlessOnboardingController:createToprfKeyAndBackupSeedPhrase',
              MOCK_PASSWORD,
              MOCK_SEED_PHRASE,
              MOCK_KEYRING_ID,
            );

            expect(mockRefreshJWTToken).toHaveBeenCalled();
            expect(authenticateSpy).toHaveBeenCalled();
            // should only call persistLocalKey once after the refresh token
            expect(persistLocalKeySpy).toHaveBeenCalledTimes(1);
          },
        );
      });

      it('should retry createToprfKeyAndBackupSeedPhrase after refreshing expired tokens in persistOprfKey', async () => {
        await withController(
          {
            state: getMockInitialControllerState({
              withMockAuthenticatedUser: true,
            }),
          },
          async ({ toprfClient, mockRefreshJWTToken, baseMessenger }) => {
            // Mock createLocalKey
            mockcreateLocalKey(toprfClient, MOCK_PASSWORD);

            // persist the local enc key
            const persistLocalKeySpy = vi
              .spyOn(toprfClient, 'persistLocalKey')
              .mockImplementationOnce(() => {
                // First call fails with token expired error
                throw new TOPRFError(
                  TOPRFErrorCode.AuthTokenExpired,
                  'Auth token expired',
                );
              })
              .mockResolvedValueOnce();

            // Mock addSecretDataItem
            const addSecretDataItemSpy = vi
              .spyOn(toprfClient, 'addSecretDataItem')
              .mockResolvedValue();

            // Mock authenticate for token refresh
            const authenticateSpy = vi
              .spyOn(toprfClient, 'authenticate')
              .mockResolvedValueOnce({
                nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
                isNewUser: false,
              });

            await baseMessenger.call(
              'SeedlessOnboardingController:createToprfKeyAndBackupSeedPhrase',
              MOCK_PASSWORD,
              MOCK_SEED_PHRASE,
              MOCK_KEYRING_ID,
            );

            expect(mockRefreshJWTToken).toHaveBeenCalled();
            expect(addSecretDataItemSpy).toHaveBeenCalledTimes(2);
            expect(authenticateSpy).toHaveBeenCalled();
            // should call persistLocalKey twice, once for the first call and another from the refresh token
            expect(persistLocalKeySpy).toHaveBeenCalledTimes(2);
          },
        );
      });
    });

    describe('refreshAuthTokens', () => {
      const mockToprfEncryptor = createMockToprfEncryptor();
      let MOCK_ENCRYPTION_KEY: Uint8Array;
      let MOCK_PW_ENCRYPTION_KEY: Uint8Array;
      let MOCK_AUTH_KEY_PAIR: KeyPair;
      let encryptedMockVault: string;
      let vaultEncryptionKey: string;
      let vaultEncryptionSalt: string;

      beforeEach(async () => {
        MOCK_ENCRYPTION_KEY = mockToprfEncryptor.deriveEncKey(MOCK_PASSWORD);
        MOCK_PW_ENCRYPTION_KEY =
          mockToprfEncryptor.derivePwEncKey(MOCK_PASSWORD);
        MOCK_AUTH_KEY_PAIR =
          mockToprfEncryptor.deriveAuthKeyPair(MOCK_PASSWORD);
        const mockVault = await createMockVault(
          MOCK_ENCRYPTION_KEY,
          MOCK_PW_ENCRYPTION_KEY,
          MOCK_AUTH_KEY_PAIR,
          MOCK_PASSWORD,
        );
        encryptedMockVault = mockVault.encryptedMockVault;
        vaultEncryptionKey = mockVault.vaultEncryptionKey;
        vaultEncryptionSalt = mockVault.vaultEncryptionSalt;
      });

      it('should successfully refresh node auth tokens', async () => {
        await withController(
          {
            state: getMockInitialControllerState({
              withMockAuthenticatedUser: true,
              vault: encryptedMockVault,
              vaultEncryptionKey,
              vaultEncryptionSalt,
            }),
          },
          async ({
            controller,
            toprfClient,
            mockRefreshJWTToken,
            baseMessenger,
          }) => {
            await baseMessenger.call(
              'SeedlessOnboardingController:submitPassword',
              MOCK_PASSWORD,
            );

            // Capture before the call — proactive renewRefreshToken inside
            // refreshAuthTokens will rotate state.refreshToken afterwards.
            const originalRefreshToken = controller.state.refreshToken;

            // Mock authenticate for token refresh
            vi.spyOn(toprfClient, 'authenticate').mockResolvedValue({
              nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
              isNewUser: false,
            });

            await baseMessenger.call(
              'SeedlessOnboardingController:refreshAuthTokens',
            );

            expect(mockRefreshJWTToken).toHaveBeenCalledWith({
              connection: controller.state.authConnection,
              refreshToken: originalRefreshToken,
            });

            expect(toprfClient.authenticate).toHaveBeenCalledWith({
              authConnectionId: controller.state.authConnectionId,
              userId: controller.state.userId,
              idTokens,
              groupedAuthConnectionId: controller.state.groupedAuthConnectionId,
            });
          },
        );
      });

      it('should throw IdentityMismatch and skip re-authentication when the refreshed idTokens do not match the state userId', async () => {
        await withController(
          {
            state: getMockInitialControllerState({
              withMockAuthenticatedUser: true,
            }),
          },
          async ({
            controller,
            toprfClient,
            mockRefreshJWTToken,
            baseMessenger,
          }) => {
            const trackEvent = registerTrackEvent(baseMessenger);
            mockRefreshJWTToken.mockResolvedValueOnce({
              idTokens: [createMockJWTToken({ sub: 'different-user' })],
              accessToken,
              metadataAccessToken,
            });
            const authenticateSpy = vi
              .spyOn(toprfClient, 'authenticate')
              .mockResolvedValue({
                nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
                isNewUser: false,
              });

            await expect(
              baseMessenger.call(
                'SeedlessOnboardingController:refreshAuthTokens',
              ),
            ).rejects.toThrow(
              SeedlessOnboardingControllerErrorMessage.IdentityMismatch,
            );

            expect(authenticateSpy).not.toHaveBeenCalled();
            expectIdentityMismatchEvent(
              trackEvent,
              SeedlessIdentityMismatchSource.TokenRefresh,
              SeedlessIdentityMismatchReason.UserIdMismatch,
            );
            expect(controller.state.nodeAuthTokens).toStrictEqual(
              MOCK_NODE_AUTH_TOKENS,
            );
            expect(controller.state.userId).toBe(userId);
          },
        );
      });

      it('should throw IdentityMismatch and skip re-authentication when the refreshed idToken cannot be decoded', async () => {
        await withController(
          {
            state: getMockInitialControllerState({
              withMockAuthenticatedUser: true,
            }),
          },
          async ({ toprfClient, mockRefreshJWTToken, baseMessenger }) => {
            const trackEvent = registerTrackEvent(baseMessenger);
            mockRefreshJWTToken.mockResolvedValueOnce({
              idTokens: ['not-a-jwt'],
              accessToken,
              metadataAccessToken,
            });
            const authenticateSpy = vi
              .spyOn(toprfClient, 'authenticate')
              .mockResolvedValue({
                nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
                isNewUser: false,
              });

            await expect(
              baseMessenger.call(
                'SeedlessOnboardingController:refreshAuthTokens',
              ),
            ).rejects.toThrow(
              SeedlessOnboardingControllerErrorMessage.IdentityMismatch,
            );

            expect(authenticateSpy).not.toHaveBeenCalled();
            expectIdentityMismatchEvent(
              trackEvent,
              SeedlessIdentityMismatchSource.TokenRefresh,
              SeedlessIdentityMismatchReason.IdTokenUndecodable,
            );
          },
        );
      });

      it('should throw IdentityMismatch and skip re-authentication when the refreshed idToken has no sub claim', async () => {
        await withController(
          {
            state: getMockInitialControllerState({
              withMockAuthenticatedUser: true,
            }),
          },
          async ({ toprfClient, mockRefreshJWTToken, baseMessenger }) => {
            const trackEvent = registerTrackEvent(baseMessenger);
            mockRefreshJWTToken.mockResolvedValueOnce({
              idTokens: [createMockJWTToken({ sub: '' })],
              accessToken,
              metadataAccessToken,
            });
            const authenticateSpy = vi
              .spyOn(toprfClient, 'authenticate')
              .mockResolvedValue({
                nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
                isNewUser: false,
              });

            await expect(
              baseMessenger.call(
                'SeedlessOnboardingController:refreshAuthTokens',
              ),
            ).rejects.toThrow(
              SeedlessOnboardingControllerErrorMessage.IdentityMismatch,
            );

            expect(authenticateSpy).not.toHaveBeenCalled();
            expectIdentityMismatchEvent(
              trackEvent,
              SeedlessIdentityMismatchSource.TokenRefresh,
              SeedlessIdentityMismatchReason.UserIdMismatch,
            );
          },
        );
      });

      it('should discard the re-authentication result when the identity changes while the request is in flight', async () => {
        await withController(
          {
            state: getMockInitialControllerState({
              withMockAuthenticatedUser: true,
            }),
          },
          async ({ controller, toprfClient, baseMessenger }) => {
            const trackEvent = registerTrackEvent(baseMessenger);
            let resolveAuthenticate!: (value: {
              nodeAuthTokens: typeof MOCK_NODE_AUTH_TOKENS;
              isNewUser: boolean;
            }) => void;
            vi.spyOn(toprfClient, 'authenticate').mockImplementation(
              () =>
                new Promise((resolve) => {
                  resolveAuthenticate = resolve;
                }),
            );

            const refreshPromise = baseMessenger.call(
              'SeedlessOnboardingController:refreshAuthTokens',
            );

            // Wait until the re-authentication request is in flight.
            await vi.waitFor(() => {
              expect(toprfClient.authenticate).toHaveBeenCalled();
            });

            // Simulate an identity change (e.g. clearState or a new
            // authenticate call) while the re-auth request is pending.
            await baseMessenger.call('SeedlessOnboardingController:clearState');
            expect(controller.state.userId).toBeUndefined();

            resolveAuthenticate({
              nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
              isNewUser: false,
            });

            await expect(refreshPromise).rejects.toThrow(
              SeedlessOnboardingControllerErrorMessage.IdentityMismatch,
            );
            expectIdentityMismatchEvent(
              trackEvent,
              SeedlessIdentityMismatchSource.TokenRefresh,
              SeedlessIdentityMismatchReason.IdentityChangedInFlight,
            );

            // The stale identity must not be resurrected into state.
            expect(controller.state.userId).toBeUndefined();
            expect(controller.state.nodeAuthTokens).toBeUndefined();
            expect(controller.state.isSeedlessOnboardingUserAuthenticated).toBe(
              false,
            );
          },
        );
      });

      it('should propagate IdentityMismatch to operations wrapped in #executeWithTokenRefresh when the refreshed idTokens do not match the state userId', async () => {
        await withController(
          {
            state: getMockInitialControllerState({
              withMockAuthenticatedUser: true,
            }),
          },
          async ({ controller, mockRefreshJWTToken, baseMessenger }) => {
            const trackEvent = registerTrackEvent(baseMessenger);
            // Force the proactive refresh branch of #executeWithTokenRefresh.
            vi.spyOn(controller, 'checkNodeAuthTokenExpired').mockReturnValue(
              true,
            );
            mockRefreshJWTToken.mockResolvedValueOnce({
              idTokens: [createMockJWTToken({ sub: 'different-user' })],
              accessToken,
              metadataAccessToken,
            });

            await expect(
              baseMessenger.call(
                'SeedlessOnboardingController:resolvePasswordSyncState',
                { skipCache: true },
              ),
            ).rejects.toThrow(
              SeedlessOnboardingControllerErrorMessage.IdentityMismatch,
            );
            expectIdentityMismatchEvent(
              trackEvent,
              SeedlessIdentityMismatchSource.TokenRefresh,
              SeedlessIdentityMismatchReason.UserIdMismatch,
            );

            expect(mockRefreshJWTToken).toHaveBeenCalledTimes(1);
            // The wrapped operation must not have run against stale tokens.
            expect(controller.state.nodeAuthTokens).toStrictEqual(
              MOCK_NODE_AUTH_TOKENS,
            );
          },
        );
      });

      it('should abort refresh side effects and reject with IdentityMismatch when the identity changes during the vault update', async () => {
        await withController(
          {
            state: getMockInitialControllerState({
              withMockAuthenticatedUser: true,
              vault: encryptedMockVault,
              vaultEncryptionKey,
              vaultEncryptionSalt,
            }),
          },
          async ({ controller, encryptor, toprfClient, baseMessenger }) => {
            await baseMessenger.call(
              'SeedlessOnboardingController:submitPassword',
              MOCK_PASSWORD,
            );
            const trackEvent = registerTrackEvent(baseMessenger);

            vi.spyOn(toprfClient, 'authenticate').mockResolvedValue({
              nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
              isNewUser: false,
            });
            const rotateSpy = vi.spyOn(controller, 'rotateRefreshToken');

            // Gate the vault encryption so we can change the identity while
            // #updateVault is in flight.
            const originalEncryptWithKey =
              encryptor.encryptWithKey.bind(encryptor);
            let releaseEncrypt!: () => void;
            const gate = new Promise<void>((resolve) => {
              releaseEncrypt = resolve;
            });
            vi.spyOn(encryptor, 'encryptWithKey').mockImplementation(
              async (...args) => {
                await gate;
                return originalEncryptWithKey(...args);
              },
            );

            const refreshPromise = baseMessenger.call(
              'SeedlessOnboardingController:refreshAuthTokens',
            );

            // Wait until the vault update is in flight.
            await vi.waitFor(() => {
              expect(encryptor.encryptWithKey).toHaveBeenCalled();
            });

            // Simulate an identity switch while the vault update is in flight.
            // @ts-expect-error - we are forcing a concurrent update to the state
            controller.update((state) => {
              state.userId = 'switched-user';
            });
            releaseEncrypt();

            await expect(refreshPromise).rejects.toThrow(
              SeedlessOnboardingControllerErrorMessage.IdentityMismatch,
            );
            expectIdentityMismatchEvent(
              trackEvent,
              SeedlessIdentityMismatchSource.TokenRefresh,
              SeedlessIdentityMismatchReason.IdentityChangedInFlight,
            );

            // The refresh-token rotation side effect must not run.
            expect(rotateSpy).not.toHaveBeenCalled();
            expect(controller.state.refreshToken).toBe(refreshToken);
          },
        );
      });

      it('should throw error if controller not authenticated', async () => {
        await withController(async ({ baseMessenger }) => {
          await expect(
            baseMessenger.call(
              'SeedlessOnboardingController:refreshAuthTokens',
            ),
          ).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.MissingAuthUserInfo,
          );
        });
      });

      it('should throw error when token refresh fails', async () => {
        await withController(
          {
            state: getMockInitialControllerState({
              withMockAuthenticatedUser: true,
            }),
          },
          async ({ controller, mockRefreshJWTToken, baseMessenger }) => {
            // Mock token refresh to fail
            mockRefreshJWTToken.mockRejectedValueOnce(
              new Error('Refresh failed'),
            );

            // Call refreshAuthTokens and expect it to throw
            await expect(
              baseMessenger.call(
                'SeedlessOnboardingController:refreshAuthTokens',
              ),
            ).rejects.toThrow(
              SeedlessOnboardingControllerErrorMessage.FailedToRefreshJWTTokens,
            );

            expect(mockRefreshJWTToken).toHaveBeenCalledTimes(1);
            expect(mockRefreshJWTToken).toHaveBeenCalledWith({
              connection: controller.state.authConnection,
              refreshToken: controller.state.refreshToken,
            });
          },
        );
      });

      it('should throw InvalidRefreshToken when the HTTP response is 401', async () => {
        await withController(
          {
            state: getMockInitialControllerState({
              withMockAuthenticatedUser: true,
            }),
          },
          async ({ controller, mockRefreshJWTToken, baseMessenger }) => {
            const {
              refreshToken: initialRefreshToken,
              accessToken: initialAccessToken,
              userId: initialUserId,
              authConnectionId: initialAuthConnectionId,
              authConnection: initialAuthConnection,
            } = controller.state;

            // Simulate a RefreshTokenHttpError with statusCode 401 (token revoked).
            const httpError = Object.assign(new Error('Unauthorized'), {
              name: 'RefreshTokenHttpError',
              statusCode: 401,
            });
            mockRefreshJWTToken.mockRejectedValueOnce(httpError);

            await expect(
              baseMessenger.call(
                'SeedlessOnboardingController:refreshAuthTokens',
              ),
            ).rejects.toThrow(
              SeedlessOnboardingControllerErrorMessage.InvalidRefreshToken,
            );

            expect(controller.state.refreshToken).toBe(initialRefreshToken);
            expect(controller.state.accessToken).toBe(initialAccessToken);
            expect(controller.state.isSeedlessOnboardingUserAuthenticated).toBe(
              true,
            );
            expect(controller.state.userId).toBe(initialUserId);
            expect(controller.state.authConnectionId).toBe(
              initialAuthConnectionId,
            );
            expect(controller.state.authConnection).toBe(initialAuthConnection);
            expect(
              await baseMessenger.call(
                'SeedlessOnboardingController:getIsUserAuthenticated',
              ),
            ).toBe(true);

            // The refused token is not resent: a subsequent refresh fails fast
            // without calling the auth service again.
            await expect(
              baseMessenger.call(
                'SeedlessOnboardingController:refreshAuthTokens',
              ),
            ).rejects.toThrow(
              SeedlessOnboardingControllerErrorMessage.InvalidRefreshToken,
            );
            expect(mockRefreshJWTToken).toHaveBeenCalledTimes(1);
          },
        );
      });

      it('should not block a newer refresh token when a stale refresh is refused with 401', async () => {
        await withController(
          {
            state: getMockInitialControllerState({
              withMockAuthenticatedUser: true,
            }),
          },
          async ({ controller, mockRefreshJWTToken, baseMessenger }) => {
            // Simulate a concurrent rotation that replaces the refresh token
            // while the stale refresh request is still in flight, then fails.
            const httpError = Object.assign(new Error('Unauthorized'), {
              name: 'RefreshTokenHttpError',
              statusCode: 401,
            });
            mockRefreshJWTToken.mockImplementationOnce(async () => {
              // Avoid calling protected BaseController.update from the test.
              (
                controller as unknown as {
                  update: (
                    fn: (state: { refreshToken?: string }) => void,
                  ) => void;
                }
              ).update((state) => {
                state.refreshToken = 'rotated-refresh-token';
              });
              throw httpError;
            });

            await expect(
              baseMessenger.call(
                'SeedlessOnboardingController:refreshAuthTokens',
              ),
            ).rejects.toThrow(
              SeedlessOnboardingControllerErrorMessage.InvalidRefreshToken,
            );
            expect(controller.state.refreshToken).toBe('rotated-refresh-token');

            // The rotated token is a different credential, so it is attempted
            // (and fails with a non-401 error here, which proves it was sent).
            mockRefreshJWTToken.mockRejectedValueOnce(
              Object.assign(new Error('Service unavailable'), {
                name: 'RefreshTokenHttpError',
                statusCode: 503,
              }),
            );
            await expect(
              baseMessenger.call(
                'SeedlessOnboardingController:refreshAuthTokens',
              ),
            ).rejects.toThrow(
              SeedlessOnboardingControllerErrorMessage.FailedToRefreshJWTTokens,
            );
            expect(mockRefreshJWTToken).toHaveBeenCalledTimes(2);
            expect(mockRefreshJWTToken).toHaveBeenLastCalledWith({
              connection: controller.state.authConnection,
              refreshToken: 'rotated-refresh-token',
            });
          },
        );
      });

      it('should throw FailedToRefreshJWTTokens when the HTTP response is non-401', async () => {
        await withController(
          {
            state: getMockInitialControllerState({
              withMockAuthenticatedUser: true,
            }),
          },
          async ({ controller, mockRefreshJWTToken, baseMessenger }) => {
            const originalRefreshToken = controller.state.refreshToken;

            // Simulate a RefreshTokenHttpError with a transient status code (503).
            const httpError = Object.assign(new Error('Service Unavailable'), {
              name: 'RefreshTokenHttpError',
              statusCode: 503,
            });
            mockRefreshJWTToken.mockRejectedValueOnce(httpError);

            await expect(
              baseMessenger.call(
                'SeedlessOnboardingController:refreshAuthTokens',
              ),
            ).rejects.toThrow(
              SeedlessOnboardingControllerErrorMessage.FailedToRefreshJWTTokens,
            );

            expect(controller.state.refreshToken).toBe(originalRefreshToken);
            expect(controller.state.isSeedlessOnboardingUserAuthenticated).toBe(
              true,
            );
          },
        );
      });

      it('should throw error when re-authentication fails after token refresh', async () => {
        await withController(
          {
            state: getMockInitialControllerState({
              withMockAuthenticatedUser: true,
            }),
          },
          async ({ mockRefreshJWTToken, toprfClient, baseMessenger }) => {
            // Mock token refresh to succeed
            mockRefreshJWTToken.mockResolvedValueOnce({
              idTokens,
            });

            // Mock authenticate to fail
            vi.spyOn(toprfClient, 'authenticate').mockRejectedValueOnce(
              new Error('Authentication failed'),
            );

            // Call refreshAuthTokens and expect it to throw
            await expect(
              baseMessenger.call(
                'SeedlessOnboardingController:refreshAuthTokens',
              ),
            ).rejects.toThrow(
              SeedlessOnboardingControllerErrorMessage.AuthenticationError,
            );

            expect(mockRefreshJWTToken).toHaveBeenCalledTimes(1);
            expect(toprfClient.authenticate).toHaveBeenCalledTimes(1);
          },
        );
      });

      it('should update accessToken and metadataAccessToken in state after refresh', async () => {
        const newAccessToken = 'new-access-token';
        const newMetadataAccessToken = 'new-metadata-access-token';

        await withController(
          {
            state: getMockInitialControllerState({
              withMockAuthenticatedUser: true,
              vault: encryptedMockVault,
              vaultEncryptionKey,
              vaultEncryptionSalt,
            }),
          },
          async ({
            controller,
            toprfClient,
            mockRefreshJWTToken,
            encryptor,
            baseMessenger,
          }) => {
            const encryptWithKeySpy = vi.spyOn(encryptor, 'encryptWithKey');
            await baseMessenger.call(
              'SeedlessOnboardingController:submitPassword',
              MOCK_PASSWORD,
            );

            // Mock refreshJWTToken to return new tokens
            mockRefreshJWTToken.mockResolvedValueOnce({
              idTokens,
              accessToken: newAccessToken,
              metadataAccessToken: newMetadataAccessToken,
            });

            // Mock authenticate for token refresh
            vi.spyOn(toprfClient, 'authenticate').mockResolvedValue({
              nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
              isNewUser: false,
            });

            await baseMessenger.call(
              'SeedlessOnboardingController:refreshAuthTokens',
            );

            // Verify the state is updated with new tokens
            expect(controller.state.accessToken).toBe(newAccessToken);
            expect(controller.state.metadataAccessToken).toBe(
              newMetadataAccessToken,
            );
            expect(encryptWithKeySpy).toHaveBeenCalled();
          },
        );
      });

      it('should store accessToken in state when vault is locked', async () => {
        const newAccessToken = 'new-access-token-when-locked';
        const newMetadataAccessToken = 'new-metadata-access-token-when-locked';

        await withController(
          {
            state: getMockInitialControllerState({
              withMockAuthenticatedUser: true,
            }),
          },
          async ({
            controller,
            toprfClient,
            mockRefreshJWTToken,
            baseMessenger,
          }) => {
            // Vault is not unlocked (no submitPassword called)

            // Mock refreshJWTToken to return new tokens
            mockRefreshJWTToken.mockResolvedValueOnce({
              idTokens,
              accessToken: newAccessToken,
              metadataAccessToken: newMetadataAccessToken,
            });

            // Mock authenticate for token refresh
            vi.spyOn(toprfClient, 'authenticate').mockResolvedValue({
              nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
              isNewUser: false,
            });

            await baseMessenger.call(
              'SeedlessOnboardingController:refreshAuthTokens',
            );

            // The accessToken should be stored in state even when vault is locked
            expect(controller.state.accessToken).toBe(newAccessToken);
            expect(controller.state.metadataAccessToken).toBe(
              newMetadataAccessToken,
            );
          },
        );
      });

      it('should throw error when vaultEncryptionKey or vaultEncryptionSalt is missing while vault is unlocked', async () => {
        await withController(
          {
            state: getMockInitialControllerState({
              withMockAuthenticatedUser: true,
              vault: encryptedMockVault,
              vaultEncryptionKey,
              vaultEncryptionSalt,
            }),
          },
          async ({
            controller,
            toprfClient,
            mockRefreshJWTToken,
            baseMessenger,
          }) => {
            // Unlock the vault first
            await baseMessenger.call(
              'SeedlessOnboardingController:submitPassword',
              MOCK_PASSWORD,
            );

            // Mock refreshJWTToken to return new tokens
            mockRefreshJWTToken.mockResolvedValueOnce({
              idTokens,
              accessToken: 'new-access-token',
              metadataAccessToken: 'new-metadata-access-token',
            });

            // Mock authenticate for token refresh
            vi.spyOn(toprfClient, 'authenticate').mockResolvedValue({
              nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
              isNewUser: false,
            });

            // Clear vaultEncryptionKey from state after unlocking
            // @ts-expect-error Accessing protected method for testing
            controller.update((state) => {
              state.vaultEncryptionKey = undefined;
              state.vaultEncryptionSalt = undefined;
            });

            // Should throw AuthenticationError (which wraps MissingCredentials)
            await expect(
              baseMessenger.call(
                'SeedlessOnboardingController:refreshAuthTokens',
              ),
            ).rejects.toThrow(
              SeedlessOnboardingControllerErrorMessage.AuthenticationError,
            );
          },
        );
      });

      it('should coalesce concurrent calls into a single HTTP request', async () => {
        await withController(
          {
            state: getMockInitialControllerState({
              withMockAuthenticatedUser: true,
            }),
          },
          async ({ mockRefreshJWTToken, toprfClient, baseMessenger }) => {
            // Gate the first HTTP call behind a manually-resolved promise so we
            // can start a second call while the first is still in-flight.
            let resolveRefresh!: () => void;
            const refreshBarrier = new Promise<void>((resolve) => {
              resolveRefresh = resolve;
            });

            mockRefreshJWTToken.mockImplementation(async () => {
              await refreshBarrier;
              return {
                idTokens,
                metadataAccessToken: 'mock-metadata-access-token',
                accessToken,
              };
            });

            vi.spyOn(toprfClient, 'authenticate').mockResolvedValue({
              nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
              isNewUser: false,
            });

            // Start two concurrent calls before the first HTTP request completes.
            const call1 = baseMessenger.call(
              'SeedlessOnboardingController:refreshAuthTokens',
            );
            const call2 = baseMessenger.call(
              'SeedlessOnboardingController:refreshAuthTokens',
            );

            // Unblock the HTTP call.
            resolveRefresh();
            await Promise.all([call1, call2]);

            // Despite two callers, only one HTTP request should have been made.
            expect(mockRefreshJWTToken).toHaveBeenCalledTimes(1);
          },
        );
      });

      it('should not clear a newer in-flight refresh promise', async () => {
        await withController(
          {
            state: getMockInitialControllerState({
              withMockAuthenticatedUser: true,
            }),
          },
          async ({ controller, toprfClient, mockRefreshJWTToken }) => {
            vi.spyOn(toprfClient, 'authenticate').mockResolvedValue({
              nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
              isNewUser: false,
            });

            let nestedRefreshPromise!: Promise<void>;
            mockRefreshJWTToken.mockImplementationOnce(() => {
              // The nested call starts before the outer call assigns its
              // in-flight promise. The outer assignment must not be cleared
              // by the nested call's finally handler.
              nestedRefreshPromise = controller.refreshAuthTokens();
              return Promise.resolve({
                idTokens,
                metadataAccessToken: 'mock-metadata-access-token',
                accessToken,
              });
            });

            await controller.refreshAuthTokens();
            await nestedRefreshPromise;

            expect(mockRefreshJWTToken).toHaveBeenCalledTimes(2);
          },
        );
      });

      it('should clear the in-flight promise after failure, allowing subsequent calls to succeed', async () => {
        await withController(
          {
            state: getMockInitialControllerState({
              withMockAuthenticatedUser: true,
            }),
          },
          async ({ mockRefreshJWTToken, toprfClient, baseMessenger }) => {
            // First call fails — #pendingRefreshPromise is set then cleared by .finally().
            mockRefreshJWTToken.mockRejectedValueOnce(
              new Error('Network error'),
            );

            await expect(
              baseMessenger.call(
                'SeedlessOnboardingController:refreshAuthTokens',
              ),
            ).rejects.toThrow(
              SeedlessOnboardingControllerErrorMessage.FailedToRefreshJWTTokens,
            );

            // After failure the field must be cleared so the next independent
            // call starts a fresh HTTP request rather than re-returning the
            // already-rejected promise.
            vi.spyOn(toprfClient, 'authenticate').mockResolvedValue({
              nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
              isNewUser: false,
            });

            expect(
              await baseMessenger.call(
                'SeedlessOnboardingController:refreshAuthTokens',
              ),
            ).toBeUndefined();

            expect(mockRefreshJWTToken).toHaveBeenCalledTimes(2);
          },
        );
      });

      it('should propagate rejection to all concurrent callers when the in-flight request fails', async () => {
        await withController(
          {
            state: getMockInitialControllerState({
              withMockAuthenticatedUser: true,
            }),
          },
          async ({ mockRefreshJWTToken, baseMessenger }) => {
            let rejectRefresh!: (error: Error) => void;
            const refreshBarrier = new Promise<never>((_resolve, reject) => {
              rejectRefresh = reject;
            });

            mockRefreshJWTToken.mockReturnValue(refreshBarrier);

            // Both callers share the same in-flight promise.
            const call1 = baseMessenger.call(
              'SeedlessOnboardingController:refreshAuthTokens',
            );
            const call2 = baseMessenger.call(
              'SeedlessOnboardingController:refreshAuthTokens',
            );

            // Reject the shared HTTP request.
            rejectRefresh(new Error('Network failure'));

            // Both callers should receive the same rejection.
            await expect(call1).rejects.toThrow(
              SeedlessOnboardingControllerErrorMessage.FailedToRefreshJWTTokens,
            );
            await expect(call2).rejects.toThrow(
              SeedlessOnboardingControllerErrorMessage.FailedToRefreshJWTTokens,
            );

            // Only one HTTP request was fired despite two waiters.
            expect(mockRefreshJWTToken).toHaveBeenCalledTimes(1);
          },
        );
      });

      it('should re-authenticate using only the new idTokens from the JWT refresh', async () => {
        await withController(
          {
            state: getMockInitialControllerState({
              withMockAuthenticatedUser: true,
            }),
          },
          async ({ toprfClient, mockRefreshJWTToken, baseMessenger }) => {
            const newIdTokens = idTokens;
            mockRefreshJWTToken.mockResolvedValueOnce({
              idTokens: newIdTokens,
              metadataAccessToken: 'mock-metadata-access-token',
              accessToken,
            });

            const toprfAuthSpy = vi
              .spyOn(toprfClient, 'authenticate')
              .mockResolvedValue({
                nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
                isNewUser: false,
              });

            await baseMessenger.call(
              'SeedlessOnboardingController:refreshAuthTokens',
            );

            // #reAuthenticate passes only idTokens to the TOPRF client —
            // refreshToken and revokeToken are structurally absent.
            expect(toprfAuthSpy).toHaveBeenCalledWith(
              expect.objectContaining({ idTokens: newIdTokens }),
            );
          },
        );
      });

      it('should proactively call renewRefreshToken after vault update when vault is unlocked', async () => {
        await withController(
          {
            state: getMockInitialControllerState({
              withMockAuthenticatedUser: true,
              vault: encryptedMockVault,
              vaultEncryptionKey,
              vaultEncryptionSalt,
            }),
          },
          async ({
            toprfClient,
            mockRenewRefreshToken,
            mockRefreshJWTToken,
            baseMessenger,
          }) => {
            await baseMessenger.call(
              'SeedlessOnboardingController:submitPassword',
              MOCK_PASSWORD,
            );

            mockRefreshJWTToken.mockResolvedValueOnce({
              idTokens,
              metadataAccessToken: 'mock-metadata-access-token',
              accessToken,
            });

            vi.spyOn(toprfClient, 'authenticate').mockResolvedValue({
              nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
              isNewUser: false,
            });

            await baseMessenger.call(
              'SeedlessOnboardingController:refreshAuthTokens',
            );

            expect(mockRenewRefreshToken).toHaveBeenCalled();
          },
        );
      });

      it('should not call renewRefreshToken when vault is locked', async () => {
        await withController(
          {
            state: getMockInitialControllerState({
              withMockAuthenticatedUser: true,
            }),
          },
          async ({ toprfClient, mockRenewRefreshToken, baseMessenger }) => {
            vi.spyOn(toprfClient, 'authenticate').mockResolvedValue({
              nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
              isNewUser: false,
            });

            await baseMessenger.call(
              'SeedlessOnboardingController:refreshAuthTokens',
            );

            expect(mockRenewRefreshToken).not.toHaveBeenCalled();
          },
        );
      });

      it('should swallow renewRefreshToken errors and still resolve when vault is unlocked', async () => {
        await withController(
          {
            state: getMockInitialControllerState({
              withMockAuthenticatedUser: true,
              vault: encryptedMockVault,
              vaultEncryptionKey,
              vaultEncryptionSalt,
            }),
          },
          async ({
            toprfClient,
            mockRenewRefreshToken,
            mockRefreshJWTToken,
            baseMessenger,
          }) => {
            await baseMessenger.call(
              'SeedlessOnboardingController:submitPassword',
              MOCK_PASSWORD,
            );

            mockRefreshJWTToken.mockResolvedValueOnce({
              idTokens,
              metadataAccessToken: 'mock-metadata-access-token',
              accessToken,
            });

            vi.spyOn(toprfClient, 'authenticate').mockResolvedValue({
              nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
              isNewUser: false,
            });

            // Make the proactive renewal fail with a non-identity-mismatch
            // error — it must be caught and logged, not propagated.
            mockRenewRefreshToken.mockRejectedValueOnce(
              new SeedlessOnboardingError(
                SeedlessOnboardingControllerErrorMessage.AuthenticationError,
                {
                  cause: new Error('renewal failed'),
                },
              ),
            );

            // refreshAuthTokens must still resolve even when renewal fails.
            expect(
              await baseMessenger.call(
                'SeedlessOnboardingController:refreshAuthTokens',
              ),
            ).toBeUndefined();
          },
        );
      });

      it('should reject with IdentityMismatch when the identity changes while the proactive rotation is in flight', async () => {
        await withController(
          {
            state: getMockInitialControllerState({
              withMockAuthenticatedUser: true,
              vault: encryptedMockVault,
              vaultEncryptionKey,
              vaultEncryptionSalt,
            }),
          },
          async ({
            controller,
            toprfClient,
            mockRenewRefreshToken,
            mockRefreshJWTToken,
            baseMessenger,
          }) => {
            await baseMessenger.call(
              'SeedlessOnboardingController:submitPassword',
              MOCK_PASSWORD,
            );
            const trackEvent = registerTrackEvent(baseMessenger);

            const originalRefreshToken = controller.state.refreshToken;

            mockRefreshJWTToken.mockResolvedValueOnce({
              idTokens,
              metadataAccessToken: 'mock-metadata-access-token',
              accessToken,
            });

            vi.spyOn(toprfClient, 'authenticate').mockResolvedValue({
              nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
              isNewUser: false,
            });

            // Gate the renewal so we can switch the identity while the
            // proactive rotation is in flight.
            let releaseRenew!: (value: {
              newRevokeToken: string;
              newRefreshToken: string;
            }) => void;
            mockRenewRefreshToken.mockImplementationOnce(
              () =>
                new Promise((resolve) => {
                  releaseRenew = resolve;
                }),
            );

            const refreshPromise = baseMessenger.call(
              'SeedlessOnboardingController:refreshAuthTokens',
            );

            // Wait until the proactive renewal is in flight.
            await vi.waitFor(() => {
              expect(mockRenewRefreshToken).toHaveBeenCalled();
            });

            // Simulate an identity switch while the rotation is pending.
            // @ts-expect-error - we are forcing a concurrent update to the state
            controller.update((state) => {
              state.userId = 'switched-user';
            });
            releaseRenew({
              newRevokeToken: 'newRevokeToken',
              newRefreshToken: 'newRefreshToken',
            });

            // The identity mismatch raised during rotation must propagate to
            // the caller — it must not be swallowed as a transient failure.
            await expect(refreshPromise).rejects.toThrow(
              SeedlessOnboardingControllerErrorMessage.IdentityMismatch,
            );
            expectIdentityMismatchEvent(
              trackEvent,
              SeedlessIdentityMismatchSource.RotateRefreshToken,
              SeedlessIdentityMismatchReason.IdentityChangedInFlight,
            );

            // The switched identity must not end up with the previous
            // identity's rotated tokens.
            expect(controller.state.refreshToken).toBe(originalRefreshToken);
          },
        );
      });

      it('should queue old refresh token for revocation after successful rotation', async () => {
        await withController(
          {
            state: getMockInitialControllerState({
              withMockAuthenticatedUser: true,
              vault: encryptedMockVault,
              vaultEncryptionKey,
              vaultEncryptionSalt,
            }),
          },
          async ({
            controller,
            toprfClient,
            mockRefreshJWTToken,
            baseMessenger,
          }) => {
            await baseMessenger.call(
              'SeedlessOnboardingController:submitPassword',
              MOCK_PASSWORD,
            );

            const originalRefreshToken = controller.state.refreshToken;
            const originalRevokeToken = controller.state.revokeToken;

            mockRefreshJWTToken.mockResolvedValueOnce({
              idTokens,
              metadataAccessToken: 'mock-metadata-access-token',
              accessToken,
            });

            vi.spyOn(toprfClient, 'authenticate').mockResolvedValue({
              nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
              isNewUser: false,
            });

            await baseMessenger.call(
              'SeedlessOnboardingController:refreshAuthTokens',
            );

            // After successful rotation the old token pair should be queued
            // for background revocation.
            expect(controller.state.pendingToBeRevokedTokens).toStrictEqual(
              expect.arrayContaining([
                {
                  refreshToken: originalRefreshToken,
                  revokeToken: originalRevokeToken,
                },
              ]),
            );
          },
        );
      });

      it('should update state.refreshToken after successful rotation', async () => {
        await withController(
          {
            state: getMockInitialControllerState({
              withMockAuthenticatedUser: true,
              vault: encryptedMockVault,
              vaultEncryptionKey,
              vaultEncryptionSalt,
            }),
          },
          async ({
            controller,
            toprfClient,
            mockRefreshJWTToken,
            baseMessenger,
          }) => {
            await baseMessenger.call(
              'SeedlessOnboardingController:submitPassword',
              MOCK_PASSWORD,
            );

            const originalRefreshToken = controller.state.refreshToken;

            mockRefreshJWTToken.mockResolvedValueOnce({
              idTokens,
              metadataAccessToken: 'mock-metadata-access-token',
              accessToken,
            });

            vi.spyOn(toprfClient, 'authenticate').mockResolvedValue({
              nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
              isNewUser: false,
            });

            await baseMessenger.call(
              'SeedlessOnboardingController:refreshAuthTokens',
            );

            // rotateRefreshToken writes the new refresh token to state.
            expect(controller.state.refreshToken).not.toBe(
              originalRefreshToken,
            );
            expect(controller.state.refreshToken).toBe('newRefreshToken');
          },
        );
      });
    });
  });

  describe('fetchMetadataAccessCreds', () => {
    it('should return the current metadata access token if not expired', async () => {
      const futureExp = Math.floor(Date.now() / 1000) + 3600; // 1 hour from now
      const validToken = createMockJWTToken({ exp: futureExp });

      const { messenger, baseMessenger } = mockSeedlessOnboardingMessenger();
      const controller = new SeedlessOnboardingController({
        messenger,
        encryptor: createMockVaultEncryptor(),
        refreshJWTToken: vi.fn(),
        revokeRefreshToken: vi.fn(),
        state: getMockInitialControllerState({
          withMockAuthenticatedUser: true,
          metadataAccessToken: validToken,
        }),
        renewRefreshToken: vi.fn(),
      });
      expect(controller).toBeDefined();

      const result = await baseMessenger.call(
        'SeedlessOnboardingController:fetchMetadataAccessCreds',
      );

      expect(result).toStrictEqual({
        metadataAccessToken: validToken,
      });
    });

    it('should throw error if metadataAccessToken is missing', async () => {
      const { messenger, baseMessenger } = mockSeedlessOnboardingMessenger();
      const state = getMockInitialControllerState({
        withMockAuthenticatedUser: true,
      });
      delete state.metadataAccessToken;
      const controller = new SeedlessOnboardingController({
        messenger,
        encryptor: createMockVaultEncryptor(),
        refreshJWTToken: vi.fn(),
        revokeRefreshToken: vi.fn(),
        state,
        renewRefreshToken: vi.fn(),
      });
      expect(controller).toBeDefined();

      await expect(
        baseMessenger.call(
          'SeedlessOnboardingController:fetchMetadataAccessCreds',
        ),
      ).rejects.toThrow(
        SeedlessOnboardingControllerErrorMessage.InvalidMetadataAccessToken,
      );
    });

    it('should call refreshAuthTokens if metadataAccessToken is expired', async () => {
      const pastExp = Math.floor(Date.now() / 1000) - 3600; // 1 hour ago
      const expiredToken = createMockJWTToken({ exp: pastExp });
      const { messenger, baseMessenger } = mockSeedlessOnboardingMessenger();
      const controller = new SeedlessOnboardingController({
        messenger,
        encryptor: createMockVaultEncryptor(),
        refreshJWTToken: vi.fn(),
        revokeRefreshToken: vi.fn(),
        state: getMockInitialControllerState({
          withMockAuthenticatedUser: true,
          metadataAccessToken: expiredToken,
        }),
        renewRefreshToken: vi.fn(),
      });

      // mock refreshAuthTokens to return a new token
      vi.spyOn(controller, 'refreshAuthTokens').mockResolvedValue();

      await baseMessenger.call(
        'SeedlessOnboardingController:fetchMetadataAccessCreds',
      );

      expect(controller.refreshAuthTokens).toHaveBeenCalled();
    });

    it('should call refreshAuthTokens when 90% of token lifetime has elapsed', async () => {
      const now = Math.floor(Date.now() / 1000);
      // 10 000 s lifetime; 9 500 s have elapsed → past the 90 % mark
      const nearExpiryToken = createMockJWTToken({
        iat: now - 9500,
        exp: now + 500,
      });
      const { messenger, baseMessenger } = mockSeedlessOnboardingMessenger();
      const controller = new SeedlessOnboardingController({
        messenger,
        encryptor: createMockVaultEncryptor(),
        refreshJWTToken: vi.fn(),
        revokeRefreshToken: vi.fn(),
        state: getMockInitialControllerState({
          withMockAuthenticatedUser: true,
          metadataAccessToken: nearExpiryToken,
        }),
        renewRefreshToken: vi.fn(),
      });

      vi.spyOn(controller, 'refreshAuthTokens').mockResolvedValue();

      await baseMessenger.call(
        'SeedlessOnboardingController:fetchMetadataAccessCreds',
      );

      expect(controller.refreshAuthTokens).toHaveBeenCalled();
    });

    it('should not call refreshAuthTokens when less than 90% of token lifetime has elapsed', async () => {
      const now = Math.floor(Date.now() / 1000);
      // 10 000 s lifetime; only 3 000 s have elapsed → well below 90 %
      const freshToken = createMockJWTToken({
        iat: now - 3000,
        exp: now + 7000,
      });
      const { messenger, baseMessenger } = mockSeedlessOnboardingMessenger();
      const controller = new SeedlessOnboardingController({
        messenger,
        encryptor: createMockVaultEncryptor(),
        refreshJWTToken: vi.fn(),
        revokeRefreshToken: vi.fn(),
        state: getMockInitialControllerState({
          withMockAuthenticatedUser: true,
          metadataAccessToken: freshToken,
        }),
        renewRefreshToken: vi.fn(),
      });

      vi.spyOn(controller, 'refreshAuthTokens').mockResolvedValue();

      const result = await baseMessenger.call(
        'SeedlessOnboardingController:fetchMetadataAccessCreds',
      );

      expect(controller.refreshAuthTokens).not.toHaveBeenCalled();
      expect(result).toStrictEqual({
        metadataAccessToken: freshToken,
      });
    });
  });

  describe('checkMetadataAccessTokenExpired', () => {
    it('should return false if metadata access token is not expired', async () => {
      const now = Math.floor(Date.now() / 1000);
      const validToken = createMockJWTToken({
        iat: now,
        exp: now + 3600, // 1 hour lifetime, 0% elapsed
      });

      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            metadataAccessToken: validToken,
          }),
        },
        async ({ controller, baseMessenger }) => {
          // Restore the original implementation to test the real logic
          vi.spyOn(controller, 'checkMetadataAccessTokenExpired').mockRestore();

          const result = baseMessenger.call(
            'SeedlessOnboardingController:checkMetadataAccessTokenExpired',
          );
          expect(result).toBe(false);
        },
      );
    });

    it('should return true if metadata access token is expired', async () => {
      const now = Math.floor(Date.now() / 1000);
      const expiredToken = createMockJWTToken({
        iat: now - 7200,
        exp: now - 3600, // issued 2 h ago, expired 1 h ago
      });

      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            metadataAccessToken: expiredToken,
          }),
        },
        async ({ controller, baseMessenger }) => {
          // Restore the original implementation to test the real logic
          vi.spyOn(controller, 'checkMetadataAccessTokenExpired').mockRestore();

          const result = baseMessenger.call(
            'SeedlessOnboardingController:checkMetadataAccessTokenExpired',
          );
          expect(result).toBe(true);
        },
      );
    });

    it('should return true when 90% of token lifetime has elapsed', async () => {
      const now = Math.floor(Date.now() / 1000);
      // 10 000 s lifetime; 9 001 s have elapsed → just past the 90 % mark
      const tokenAt90Percent = createMockJWTToken({
        iat: now - 9001,
        exp: now + 999,
      });

      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            metadataAccessToken: tokenAt90Percent,
          }),
        },
        async ({ controller, baseMessenger }) => {
          vi.spyOn(controller, 'checkMetadataAccessTokenExpired').mockRestore();

          const result = baseMessenger.call(
            'SeedlessOnboardingController:checkMetadataAccessTokenExpired',
          );
          expect(result).toBe(true);
        },
      );
    });

    it('should return false when less than 90% of token lifetime has elapsed', async () => {
      const now = Math.floor(Date.now() / 1000);
      // 10 000 s lifetime; only 3 000 s have elapsed → well below the 90 % mark
      const tokenBelow90Percent = createMockJWTToken({
        iat: now - 3000,
        exp: now + 7000,
      });

      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            metadataAccessToken: tokenBelow90Percent,
          }),
        },
        async ({ controller, baseMessenger }) => {
          vi.spyOn(controller, 'checkMetadataAccessTokenExpired').mockRestore();

          const result = baseMessenger.call(
            'SeedlessOnboardingController:checkMetadataAccessTokenExpired',
          );
          expect(result).toBe(false);
        },
      );
    });

    it('should return true when token has zero lifetime (iat === exp)', async () => {
      const now = Math.floor(Date.now() / 1000);
      // Zero lifetime: iat === exp. Falls back to exact-expiry check;
      // exp is in the past so returns true.
      const malformedToken = createMockJWTToken({
        iat: now - 10,
        exp: now - 10,
      });

      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            metadataAccessToken: malformedToken,
          }),
        },
        async ({ controller, baseMessenger }) => {
          vi.spyOn(controller, 'checkMetadataAccessTokenExpired').mockRestore();

          const result = baseMessenger.call(
            'SeedlessOnboardingController:checkMetadataAccessTokenExpired',
          );
          expect(result).toBe(true);
        },
      );
    });

    it('should return true if user is not authenticated', async () => {
      await withController(async ({ controller, baseMessenger }) => {
        // Restore the original implementation to test the real logic
        vi.spyOn(controller, 'checkMetadataAccessTokenExpired').mockRestore();

        const result = baseMessenger.call(
          'SeedlessOnboardingController:checkMetadataAccessTokenExpired',
        );
        expect(result).toBe(true);
      });
    });

    it('should return true if token has invalid format', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            metadataAccessToken: 'invalid.token.format',
          }),
        },
        async ({ controller, baseMessenger }) => {
          // Restore the original implementation to test the real logic
          vi.spyOn(controller, 'checkMetadataAccessTokenExpired').mockRestore();

          const result = baseMessenger.call(
            'SeedlessOnboardingController:checkMetadataAccessTokenExpired',
          );
          expect(result).toBe(true);
        },
      );
    });
  });

  describe('checkAccessTokenExpired', () => {
    it('should return false if access token is not expired', async () => {
      const now = Math.floor(Date.now() / 1000);
      const validToken = createMockJWTToken({
        iat: now,
        exp: now + 3600, // 1 hour lifetime, 0% elapsed
      });

      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            accessToken: validToken,
          }),
        },
        async ({ controller, baseMessenger }) => {
          // Restore the original implementation to test the real logic
          vi.spyOn(controller, 'checkAccessTokenExpired').mockRestore();

          const result = baseMessenger.call(
            'SeedlessOnboardingController:checkAccessTokenExpired',
          );
          expect(result).toBe(false);
        },
      );
    });

    it('should return true if access token is expired', async () => {
      const now = Math.floor(Date.now() / 1000);
      const expiredToken = createMockJWTToken({
        iat: now - 7200,
        exp: now - 3600, // issued 2 h ago, expired 1 h ago
      });

      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            accessToken: expiredToken,
          }),
        },
        async ({ controller, baseMessenger }) => {
          // Restore the original implementation to test the real logic
          vi.spyOn(controller, 'checkAccessTokenExpired').mockRestore();

          const result = baseMessenger.call(
            'SeedlessOnboardingController:checkAccessTokenExpired',
          );
          expect(result).toBe(true);
        },
      );
    });

    it('should return true when 90% of token lifetime has elapsed', async () => {
      const now = Math.floor(Date.now() / 1000);
      // 10 000 s lifetime; 9 001 s have elapsed → just past the 90 % mark
      const tokenAt90Percent = createMockJWTToken({
        iat: now - 9001,
        exp: now + 999,
      });

      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            accessToken: tokenAt90Percent,
          }),
        },
        async ({ controller, baseMessenger }) => {
          vi.spyOn(controller, 'checkAccessTokenExpired').mockRestore();

          const result = baseMessenger.call(
            'SeedlessOnboardingController:checkAccessTokenExpired',
          );
          expect(result).toBe(true);
        },
      );
    });

    it('should return false when less than 90% of token lifetime has elapsed', async () => {
      const now = Math.floor(Date.now() / 1000);
      // 10 000 s lifetime; only 3 000 s have elapsed → well below the 90 % mark
      const tokenBelow90Percent = createMockJWTToken({
        iat: now - 3000,
        exp: now + 7000,
      });

      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            accessToken: tokenBelow90Percent,
          }),
        },
        async ({ controller, baseMessenger }) => {
          vi.spyOn(controller, 'checkAccessTokenExpired').mockRestore();

          const result = baseMessenger.call(
            'SeedlessOnboardingController:checkAccessTokenExpired',
          );
          expect(result).toBe(false);
        },
      );
    });

    it('should return true if user is not authenticated', async () => {
      await withController(async ({ controller, baseMessenger }) => {
        // Restore the original implementation to test the real logic
        vi.spyOn(controller, 'checkAccessTokenExpired').mockRestore();

        const result = baseMessenger.call(
          'SeedlessOnboardingController:checkAccessTokenExpired',
        );
        expect(result).toBe(true);
      });
    });

    it('should return true if access token is missing', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withoutMockAccessToken: true,
          }),
        },
        async ({ controller, baseMessenger }) => {
          // Restore the original implementation to test the real logic
          vi.spyOn(controller, 'checkAccessTokenExpired').mockRestore();

          const result = baseMessenger.call(
            'SeedlessOnboardingController:checkAccessTokenExpired',
          );
          expect(result).toBe(true);
        },
      );
    });

    it('should return true if token has invalid format', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            metadataAccessToken: 'invalid.token.format',
          }),
        },
        async ({ controller, baseMessenger }) => {
          // Restore the original implementation to test the real logic
          vi.spyOn(controller, 'checkAccessTokenExpired').mockRestore();

          const result = baseMessenger.call(
            'SeedlessOnboardingController:checkAccessTokenExpired',
          );
          expect(result).toBe(true);
        },
      );
    });
  });

  describe('SeedlessOnboardingController:getAccessToken', () => {
    const MOCK_ACCESS_TOKEN = 'mock-access-token';
    const MOCK_PASSWORD = 'mock-password';
    let MOCK_VAULT: string;
    let MOCK_VAULT_ENCRYPTION_KEY: string;
    let MOCK_VAULT_ENCRYPTION_SALT: string;

    beforeAll(async () => {
      const mockToprfEncryptor = createMockToprfEncryptor();
      const MOCK_ENCRYPTION_KEY =
        mockToprfEncryptor.deriveEncKey(MOCK_PASSWORD);
      const MOCK_PASSWORD_ENCRYPTION_KEY =
        mockToprfEncryptor.derivePwEncKey(MOCK_PASSWORD);
      const MOCK_AUTH_KEY_PAIR =
        mockToprfEncryptor.deriveAuthKeyPair(MOCK_PASSWORD);

      const mockResult = await createMockVault(
        MOCK_ENCRYPTION_KEY,
        MOCK_PASSWORD_ENCRYPTION_KEY,
        MOCK_AUTH_KEY_PAIR,
        MOCK_PASSWORD,
        revokeToken,
        MOCK_ACCESS_TOKEN,
      );

      MOCK_VAULT = mockResult.encryptedMockVault;
      MOCK_VAULT_ENCRYPTION_KEY = mockResult.vaultEncryptionKey;
      MOCK_VAULT_ENCRYPTION_SALT = mockResult.vaultEncryptionSalt;
    });

    it('should return the access token', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            accessToken: MOCK_ACCESS_TOKEN,
            vault: MOCK_VAULT,
            vaultEncryptionKey: MOCK_VAULT_ENCRYPTION_KEY,
            vaultEncryptionSalt: MOCK_VAULT_ENCRYPTION_SALT,
          }),
        },
        async ({ baseMessenger }) => {
          await baseMessenger.call(
            'SeedlessOnboardingController:submitPassword',
            MOCK_PASSWORD,
          );

          const result = await baseMessenger.call(
            'SeedlessOnboardingController:getAccessToken',
          );
          expect(result).toBe(MOCK_ACCESS_TOKEN);
        },
      );
    });

    it('should return undefined when accessToken is not set', async () => {
      await withController(
        {
          state: {
            nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
            metadataAccessToken,
            userId,
            authConnectionId,
            groupedAuthConnectionId,
            authConnection,
            refreshToken,
          },
        },
        async ({ baseMessenger }) => {
          const result = await baseMessenger.call(
            'SeedlessOnboardingController:getAccessToken',
          );
          expect(result).toBeUndefined();
        },
      );
    });

    it('should throw error when user is not authenticated', async () => {
      await withController(
        {
          state: {},
        },
        async ({ baseMessenger }) => {
          await expect(
            baseMessenger.call('SeedlessOnboardingController:getAccessToken'),
          ).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.MissingAuthUserInfo,
          );
        },
      );
    });

    it('should throw error when authentication fails', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withoutMockAccessToken: true,
            vault: MOCK_VAULT,
            vaultEncryptionKey: MOCK_VAULT_ENCRYPTION_KEY,
            vaultEncryptionSalt: MOCK_VAULT_ENCRYPTION_SALT,
          }),
        },
        async ({ controller, toprfClient, baseMessenger }) => {
          vi.spyOn(controller, 'checkNodeAuthTokenExpired').mockReturnValueOnce(
            true,
          );
          // The token refresh re-authenticates against the TOPRF nodes.
          vi.spyOn(toprfClient, 'authenticate').mockRejectedValueOnce(
            new Error('TOPRF authentication failed'),
          );

          await expect(
            baseMessenger.call('SeedlessOnboardingController:getAccessToken'),
          ).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.AuthenticationError,
          );
        },
      );
    });

    it('should refresh tokens if expired and return the new access token', async () => {
      // Create an expired JWT token
      const pastExp = Math.floor(Date.now() / 1000) - 3600; // 1 hour ago
      const payload = { exp: pastExp };
      const encodedPayload = btoa(JSON.stringify(payload));
      const expiredAccessToken = `header.${encodedPayload}.signature`;

      const NEW_ACCESS_TOKEN = 'new-access-token';

      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            accessToken: expiredAccessToken,
            vault: MOCK_VAULT,
            vaultEncryptionKey: MOCK_VAULT_ENCRYPTION_KEY,
            vaultEncryptionSalt: MOCK_VAULT_ENCRYPTION_SALT,
          }),
        },
        async ({
          controller,
          baseMessenger,
          mockRefreshJWTToken,
          toprfClient,
        }) => {
          vi.spyOn(controller, 'checkAccessTokenExpired').mockReturnValueOnce(
            true,
          );

          // Mock the token refresh to return a new access token
          mockRefreshJWTToken.mockResolvedValueOnce({
            idTokens,
            accessToken: NEW_ACCESS_TOKEN,
            metadataAccessToken: 'newMetadataAccessToken',
          });

          const authenticateSpy = vi
            .spyOn(toprfClient, 'authenticate')
            .mockResolvedValueOnce({
              nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
              isNewUser: false,
            });

          await baseMessenger.call(
            'SeedlessOnboardingController:submitPassword',
            MOCK_PASSWORD,
          );

          const result = await baseMessenger.call(
            'SeedlessOnboardingController:getAccessToken',
          );
          expect(result).toBe(NEW_ACCESS_TOKEN);
          expect(mockRefreshJWTToken).toHaveBeenCalled();
          expect(authenticateSpy).toHaveBeenCalled();
        },
      );
    });
  });

  describe('#getAccessTokenAndRevokeToken', () => {
    const MOCK_PASSWORD = 'mock-password';

    it('should retrieve the access token and revoke token from the vault if it is not available in the state', async () => {
      const mockToprfEncryptor = createMockToprfEncryptor();
      const MOCK_ENCRYPTION_KEY =
        mockToprfEncryptor.deriveEncKey(MOCK_PASSWORD);
      const MOCK_PASSWORD_ENCRYPTION_KEY =
        mockToprfEncryptor.derivePwEncKey(MOCK_PASSWORD);
      const MOCK_AUTH_KEY_PAIR =
        mockToprfEncryptor.deriveAuthKeyPair(MOCK_PASSWORD);

      const mockResult = await createMockVault(
        MOCK_ENCRYPTION_KEY,
        MOCK_PASSWORD_ENCRYPTION_KEY,
        MOCK_AUTH_KEY_PAIR,
        MOCK_PASSWORD,
      );

      const MOCK_VAULT = mockResult.encryptedMockVault;
      const MOCK_VAULT_ENCRYPTION_KEY = mockResult.vaultEncryptionKey;
      const MOCK_VAULT_ENCRYPTION_SALT = mockResult.vaultEncryptionSalt;

      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withoutMockAccessToken: true,
            withoutMockRevokeToken: true,
            vault: MOCK_VAULT,
            vaultEncryptionKey: MOCK_VAULT_ENCRYPTION_KEY,
            vaultEncryptionSalt: MOCK_VAULT_ENCRYPTION_SALT,
          }),
        },
        async ({ toprfClient, baseMessenger }) => {
          // fetch and decrypt the secret data
          mockRecoverEncKey(toprfClient, MOCK_PASSWORD);

          // mock the secret data get
          vi.spyOn(
            toprfClient,
            'fetchAllSecretDataItems',
          ).mockResolvedValueOnce([
            {
              data: stringToBytes(
                JSON.stringify({
                  data: bytesToBase64(MOCK_SEED_PHRASE),
                  timestamp: 1234567890,
                  type: SecretType.Mnemonic,
                  version: 'v1',
                }),
              ),
              itemId: 'primary-srp-id',
              version: 'v2',
              dataType: EncAccountDataType.PrimarySrp,
              createdAt: '00000001-0000-1000-8000-000000000001',
            },
            {
              data: stringToBytes(
                JSON.stringify({
                  data: bytesToBase64(MOCK_PRIVATE_KEY),
                  timestamp: 1234567890,
                  type: SecretType.PrivateKey,
                  version: 'v1',
                }),
              ),
              itemId: 'pk-id',
              version: 'v2',
              dataType: EncAccountDataType.ImportedPrivateKey,
              createdAt: '00000002-0000-1000-8000-000000000002',
            },
          ]);

          const secretData = await baseMessenger.call(
            'SeedlessOnboardingController:restoreVaultWithPassword',
            { password: MOCK_PASSWORD },
          );
          expect(secretData).toBeDefined();
          expect(secretData).toHaveLength(2);
          expect(secretData[0].type).toStrictEqual(SecretType.Mnemonic);
          expect(secretData[0].data).toStrictEqual(MOCK_SEED_PHRASE);
          expect(secretData[0].itemId).toBe('primary-srp-id');
          expect(secretData[0].dataType).toBe(EncAccountDataType.PrimarySrp);
          expect(secretData[0].createdAt).toBe(
            '00000001-0000-1000-8000-000000000001',
          );
          expect(secretData[1].type).toStrictEqual(SecretType.PrivateKey);
          expect(secretData[1].data).toStrictEqual(MOCK_PRIVATE_KEY);
          expect(secretData[1].itemId).toBe('pk-id');
          expect(secretData[1].dataType).toBe(
            EncAccountDataType.ImportedPrivateKey,
          );
          expect(secretData[1].createdAt).toBe(
            '00000002-0000-1000-8000-000000000002',
          );
        },
      );
    });

    it('should throw error if access token is not available either in the state or the vault', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            withoutMockAccessToken: true,
          }),
        },
        async ({ controller, toprfClient, baseMessenger }) => {
          // assert that the vault is not available in the state
          expect(controller.state.vault).toBeUndefined();

          // fetch and decrypt the secret data
          mockRecoverEncKey(toprfClient, MOCK_PASSWORD);

          vi.spyOn(
            toprfClient,
            'fetchAllSecretDataItems',
          ).mockResolvedValueOnce([
            {
              data: stringToBytes(
                JSON.stringify({
                  data: 'value',
                  timestamp: 1234567890,
                  type: 'mnemonic',
                  version: 'v1',
                }),
              ),
              itemId: 'test-item-id',
              version: 'v2',
            },
          ]);

          await expect(
            baseMessenger.call(
              'SeedlessOnboardingController:restoreVaultWithPassword',
              { password: MOCK_PASSWORD },
            ),
          ).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.InvalidAccessToken,
          );
        },
      );
    });
  });

  describe('rotateRefreshToken', () => {
    const MOCK_PASSWORD = 'mock-password';
    const MOCK_REVOKE_TOKEN = 'newRevokeToken';

    it('should call the renewal service with connection and revokeToken from vault', async () => {
      const mockToprfEncryptor = createMockToprfEncryptor();
      const MOCK_ENCRYPTION_KEY =
        mockToprfEncryptor.deriveEncKey(MOCK_PASSWORD);
      const MOCK_PASSWORD_ENCRYPTION_KEY =
        mockToprfEncryptor.derivePwEncKey(MOCK_PASSWORD);
      const MOCK_AUTH_KEY_PAIR =
        mockToprfEncryptor.deriveAuthKeyPair(MOCK_PASSWORD);

      const mockResult = await createMockVault(
        MOCK_ENCRYPTION_KEY,
        MOCK_PASSWORD_ENCRYPTION_KEY,
        MOCK_AUTH_KEY_PAIR,
        MOCK_PASSWORD,
        MOCK_REVOKE_TOKEN,
      );

      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            vault: mockResult.encryptedMockVault,
            vaultEncryptionKey: mockResult.vaultEncryptionKey,
            vaultEncryptionSalt: mockResult.vaultEncryptionSalt,
          }),
        },
        async ({ controller, mockRenewRefreshToken, baseMessenger }) => {
          // Unlock vault so #cachedDecryptedVaultData is populated.
          await baseMessenger.call(
            'SeedlessOnboardingController:submitPassword',
            MOCK_PASSWORD,
          );

          await baseMessenger.call(
            'SeedlessOnboardingController:rotateRefreshToken',
          );

          expect(mockRenewRefreshToken).toHaveBeenCalledWith({
            connection: controller.state.authConnection,
            revokeToken: MOCK_REVOKE_TOKEN,
          });
        },
      );
    });

    it('should update state with new tokens and queue old token for revocation', async () => {
      const mockToprfEncryptor = createMockToprfEncryptor();
      const MOCK_ENCRYPTION_KEY =
        mockToprfEncryptor.deriveEncKey(MOCK_PASSWORD);
      const MOCK_PASSWORD_ENCRYPTION_KEY =
        mockToprfEncryptor.derivePwEncKey(MOCK_PASSWORD);
      const MOCK_AUTH_KEY_PAIR =
        mockToprfEncryptor.deriveAuthKeyPair(MOCK_PASSWORD);

      const mockResult = await createMockVault(
        MOCK_ENCRYPTION_KEY,
        MOCK_PASSWORD_ENCRYPTION_KEY,
        MOCK_AUTH_KEY_PAIR,
        MOCK_PASSWORD,
        MOCK_REVOKE_TOKEN,
      );

      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            vault: mockResult.encryptedMockVault,
            vaultEncryptionKey: mockResult.vaultEncryptionKey,
            vaultEncryptionSalt: mockResult.vaultEncryptionSalt,
          }),
        },
        async ({ controller, baseMessenger }) => {
          // Unlock vault so #cachedDecryptedVaultData is populated.
          await baseMessenger.call(
            'SeedlessOnboardingController:submitPassword',
            MOCK_PASSWORD,
          );

          const originalRefreshToken = controller.state.refreshToken;

          await baseMessenger.call(
            'SeedlessOnboardingController:rotateRefreshToken',
          );

          // State should be updated with new tokens
          expect(controller.state.refreshToken).toBe('newRefreshToken');
          expect(controller.state.revokeToken).toBe('newRevokeToken');

          // Old token should be queued for revocation
          expect(controller.state.pendingToBeRevokedTokens).toHaveLength(1);
          expect(controller.state.pendingToBeRevokedTokens?.[0]).toStrictEqual({
            refreshToken: originalRefreshToken,
            revokeToken: MOCK_REVOKE_TOKEN,
          });
        },
      );
    });

    it('should throw when user is not authenticated', async () => {
      await withController(async ({ baseMessenger }) => {
        await expect(
          baseMessenger.call('SeedlessOnboardingController:rotateRefreshToken'),
        ).rejects.toThrow(
          SeedlessOnboardingControllerErrorMessage.MissingAuthUserInfo,
        );
      });
    });

    it('should throw IdentityMismatch and skip renewal when the idToken sub does not match the userId', async () => {
      const mockToprfEncryptor = createMockToprfEncryptor();
      const MOCK_ENCRYPTION_KEY =
        mockToprfEncryptor.deriveEncKey(MOCK_PASSWORD);
      const MOCK_PASSWORD_ENCRYPTION_KEY =
        mockToprfEncryptor.derivePwEncKey(MOCK_PASSWORD);
      const MOCK_AUTH_KEY_PAIR =
        mockToprfEncryptor.deriveAuthKeyPair(MOCK_PASSWORD);

      const mockResult = await createMockVault(
        MOCK_ENCRYPTION_KEY,
        MOCK_PASSWORD_ENCRYPTION_KEY,
        MOCK_AUTH_KEY_PAIR,
        MOCK_PASSWORD,
        MOCK_REVOKE_TOKEN,
      );

      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            vault: mockResult.encryptedMockVault,
            vaultEncryptionKey: mockResult.vaultEncryptionKey,
            vaultEncryptionSalt: mockResult.vaultEncryptionSalt,
          }),
        },
        async ({ controller, mockRenewRefreshToken, baseMessenger }) => {
          await baseMessenger.call(
            'SeedlessOnboardingController:submitPassword',
            MOCK_PASSWORD,
          );
          const trackEvent = registerTrackEvent(baseMessenger);

          const originalRefreshToken = controller.state.refreshToken;
          const originalRevokeToken = controller.state.revokeToken;

          await expect(
            baseMessenger.call(
              'SeedlessOnboardingController:rotateRefreshToken',
              [createMockJWTToken({ sub: 'different-user' })],
            ),
          ).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.IdentityMismatch,
          );

          expectIdentityMismatchEvent(
            trackEvent,
            SeedlessIdentityMismatchSource.RotateRefreshToken,
            SeedlessIdentityMismatchReason.UserIdMismatch,
          );
          expect(mockRenewRefreshToken).not.toHaveBeenCalled();
          expect(controller.state.refreshToken).toBe(originalRefreshToken);
          expect(controller.state.revokeToken).toBe(originalRevokeToken);
        },
      );
    });

    it('should discard rotation results and throw IdentityMismatch when the identity changes while the renewal is in flight', async () => {
      const mockToprfEncryptor = createMockToprfEncryptor();
      const MOCK_ENCRYPTION_KEY =
        mockToprfEncryptor.deriveEncKey(MOCK_PASSWORD);
      const MOCK_PASSWORD_ENCRYPTION_KEY =
        mockToprfEncryptor.derivePwEncKey(MOCK_PASSWORD);
      const MOCK_AUTH_KEY_PAIR =
        mockToprfEncryptor.deriveAuthKeyPair(MOCK_PASSWORD);

      const mockResult = await createMockVault(
        MOCK_ENCRYPTION_KEY,
        MOCK_PASSWORD_ENCRYPTION_KEY,
        MOCK_AUTH_KEY_PAIR,
        MOCK_PASSWORD,
        MOCK_REVOKE_TOKEN,
      );

      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            vault: mockResult.encryptedMockVault,
            vaultEncryptionKey: mockResult.vaultEncryptionKey,
            vaultEncryptionSalt: mockResult.vaultEncryptionSalt,
          }),
        },
        async ({ controller, mockRenewRefreshToken, baseMessenger }) => {
          // Unlock vault so #cachedDecryptedVaultData is populated.
          await baseMessenger.call(
            'SeedlessOnboardingController:submitPassword',
            MOCK_PASSWORD,
          );
          const trackEvent = registerTrackEvent(baseMessenger);

          const originalRefreshToken = controller.state.refreshToken;
          const originalRevokeToken = controller.state.revokeToken;
          const originalVault = controller.state.vault;

          let releaseRenew!: (value: {
            newRevokeToken: string;
            newRefreshToken: string;
          }) => void;
          mockRenewRefreshToken.mockImplementationOnce(
            () =>
              new Promise((resolve) => {
                releaseRenew = resolve;
              }),
          );

          const rotatePromise = baseMessenger.call(
            'SeedlessOnboardingController:rotateRefreshToken',
          );

          // Wait until the renewal request is in flight.
          await vi.waitFor(() => {
            expect(mockRenewRefreshToken).toHaveBeenCalled();
          });

          // Simulate an identity switch while the renewal is pending.
          // @ts-expect-error - we are forcing a concurrent update to the state
          controller.update((state) => {
            state.userId = 'switched-user';
          });
          releaseRenew({
            newRevokeToken: 'newRevokeToken',
            newRefreshToken: 'newRefreshToken',
          });

          await expect(rotatePromise).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.IdentityMismatch,
          );
          expectIdentityMismatchEvent(
            trackEvent,
            SeedlessIdentityMismatchSource.RotateRefreshToken,
            SeedlessIdentityMismatchReason.IdentityChangedInFlight,
          );

          // The rotation results must not be written over the switched identity.
          expect(controller.state.refreshToken).toBe(originalRefreshToken);
          expect(controller.state.revokeToken).toBe(originalRevokeToken);
          expect(controller.state.pendingToBeRevokedTokens).toBeUndefined();

          // The vault must not be persisted with the new revoke token either —
          // otherwise the vault (and #cachedDecryptedVaultData) would hold the
          // previous identity's revoke token while the state keeps the old one.
          expect(controller.state.vault).toBe(originalVault);
        },
      );
    });

    it('should not update state when renewal returns null tokens', async () => {
      const mockToprfEncryptor = createMockToprfEncryptor();
      const MOCK_ENCRYPTION_KEY =
        mockToprfEncryptor.deriveEncKey(MOCK_PASSWORD);
      const MOCK_PASSWORD_ENCRYPTION_KEY =
        mockToprfEncryptor.derivePwEncKey(MOCK_PASSWORD);
      const MOCK_AUTH_KEY_PAIR =
        mockToprfEncryptor.deriveAuthKeyPair(MOCK_PASSWORD);

      const mockResult = await createMockVault(
        MOCK_ENCRYPTION_KEY,
        MOCK_PASSWORD_ENCRYPTION_KEY,
        MOCK_AUTH_KEY_PAIR,
        MOCK_PASSWORD,
        MOCK_REVOKE_TOKEN,
      );

      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            vault: mockResult.encryptedMockVault,
            vaultEncryptionKey: mockResult.vaultEncryptionKey,
            vaultEncryptionSalt: mockResult.vaultEncryptionSalt,
          }),
        },
        async ({ controller, mockRenewRefreshToken, baseMessenger }) => {
          // Unlock vault so #cachedDecryptedVaultData is populated.
          await baseMessenger.call(
            'SeedlessOnboardingController:submitPassword',
            MOCK_PASSWORD,
          );

          const originalRefreshToken = controller.state.refreshToken;
          const originalRevokeToken = controller.state.revokeToken;

          // Mock renewal to return null tokens
          mockRenewRefreshToken.mockResolvedValueOnce({
            newRevokeToken: null,
            newRefreshToken: null,
          });

          await baseMessenger.call(
            'SeedlessOnboardingController:rotateRefreshToken',
          );

          // State should remain unchanged
          expect(controller.state.refreshToken).toBe(originalRefreshToken);
          expect(controller.state.revokeToken).toBe(originalRevokeToken);
          expect(controller.state.pendingToBeRevokedTokens ?? []).toHaveLength(
            0,
          );
        },
      );
    });

    it('should not queue old token for revocation when vault update fails', async () => {
      const mockToprfEncryptor = createMockToprfEncryptor();
      const MOCK_ENC_KEY = mockToprfEncryptor.deriveEncKey(MOCK_PASSWORD);
      const MOCK_PW_ENC_KEY = mockToprfEncryptor.derivePwEncKey(MOCK_PASSWORD);
      const MOCK_AUTH_KEY_PAIR =
        mockToprfEncryptor.deriveAuthKeyPair(MOCK_PASSWORD);

      const mockResult = await createMockVault(
        MOCK_ENC_KEY,
        MOCK_PW_ENC_KEY,
        MOCK_AUTH_KEY_PAIR,
        MOCK_PASSWORD,
        MOCK_REVOKE_TOKEN,
      );

      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            vault: mockResult.encryptedMockVault,
            vaultEncryptionKey: mockResult.vaultEncryptionKey,
            vaultEncryptionSalt: mockResult.vaultEncryptionSalt,
          }),
        },
        async ({ controller, encryptor, baseMessenger }) => {
          // Unlock vault so #cachedDecryptedVaultData is populated.
          await baseMessenger.call(
            'SeedlessOnboardingController:submitPassword',
            MOCK_PASSWORD,
          );

          // Fail the vault update (new revokeToken inside rotateRefreshToken).
          const originalEncryptWithKey =
            encryptor.encryptWithKey.bind(encryptor);
          vi.spyOn(encryptor, 'encryptWithKey').mockImplementation(async () => {
            throw new Error('Storage full');
          });

          // rotateRefreshToken should throw since the vault update failed.
          await expect(
            baseMessenger.call(
              'SeedlessOnboardingController:rotateRefreshToken',
            ),
          ).rejects.toThrow('Storage full');

          // Restore encryptor so we can verify state
          vi.spyOn(encryptor, 'encryptWithKey').mockImplementation(
            originalEncryptWithKey,
          );

          // The old token must NOT be in pendingToBeRevokedTokens.
          expect(controller.state.pendingToBeRevokedTokens ?? []).toHaveLength(
            0,
          );
        },
      );
    });

    it('should abort without overwriting a new session when clearState runs during token renewal', async () => {
      const mockToprfEncryptor = createMockToprfEncryptor();
      const MOCK_ENC_KEY = mockToprfEncryptor.deriveEncKey(MOCK_PASSWORD);
      const MOCK_PW_ENC_KEY = mockToprfEncryptor.derivePwEncKey(MOCK_PASSWORD);
      const MOCK_AUTH_KEY_PAIR =
        mockToprfEncryptor.deriveAuthKeyPair(MOCK_PASSWORD);

      const mockResult = await createMockVault(
        MOCK_ENC_KEY,
        MOCK_PW_ENC_KEY,
        MOCK_AUTH_KEY_PAIR,
        MOCK_PASSWORD,
        MOCK_REVOKE_TOKEN,
      );

      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            vault: mockResult.encryptedMockVault,
            vaultEncryptionKey: mockResult.vaultEncryptionKey,
            vaultEncryptionSalt: mockResult.vaultEncryptionSalt,
          }),
        },
        async ({
          controller,
          mockRenewRefreshToken,
          toprfClient,
          encryptor,
          baseMessenger,
        }) => {
          await baseMessenger.call(
            'SeedlessOnboardingController:submitPassword',
            MOCK_PASSWORD,
          );

          let resolveRenew!: () => void;
          const renewGate = new Promise<void>((resolve) => {
            resolveRenew = resolve;
          });
          mockRenewRefreshToken.mockImplementationOnce(async () => {
            await renewGate;
            return {
              newRevokeToken: 'user-a-rotated-revoke-token',
              newRefreshToken: 'user-a-rotated-refresh-token',
            };
          });

          const rotateCall = baseMessenger.call(
            'SeedlessOnboardingController:rotateRefreshToken',
          );
          await vi.waitFor(() =>
            expect(mockRenewRefreshToken).toHaveBeenCalledTimes(1),
          );

          await baseMessenger.call('SeedlessOnboardingController:clearState');
          vi.spyOn(toprfClient, 'authenticate').mockResolvedValue({
            nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
            isNewUser: true,
          });
          await baseMessenger.call(
            'SeedlessOnboardingController:authenticate',
            {
              idTokens: [createMockJWTToken({ sub: 'user-b@example.com' })],
              accessToken: 'user-b-access-token',
              metadataAccessToken: 'user-b-metadata-token',
              authConnection: AuthConnection.Google,
              authConnectionId: 'user-b-auth-connection-id',
              groupedAuthConnectionId: 'user-b-grouped-auth-connection-id',
              userId: 'user-b@example.com',
              refreshToken: 'user-b-refresh-token',
              revokeToken: 'user-b-revoke-token',
            },
          );
          await mockCreateToprfKeyAndBackupSeedPhrase(
            toprfClient,
            controller,
            baseMessenger,
            'user-b-password',
            MOCK_SEED_PHRASE,
            MOCK_KEYRING_ID,
          );
          const userBVault = controller.state.vault;
          const encryptWithKeySpy = vi.spyOn(encryptor, 'encryptWithKey');

          resolveRenew();
          await expect(rotateCall).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.IdentityMismatch,
          );

          expect(encryptWithKeySpy).not.toHaveBeenCalled();
          expect(controller.state.vault).toBe(userBVault);
          expect(controller.state.refreshToken).toBe('user-b-refresh-token');
          expect(controller.state.revokeToken).toBe('user-b-revoke-token');
          expect(controller.state.pendingToBeRevokedTokens).toBeUndefined();
        },
      );
    });

    it('throws VaultLocked and keeps the old tokens when the controller is locked while the renewal is in flight', async () => {
      const mockToprfEncryptor = createMockToprfEncryptor();
      const mockResult = await createMockVault(
        mockToprfEncryptor.deriveEncKey(MOCK_PASSWORD),
        mockToprfEncryptor.derivePwEncKey(MOCK_PASSWORD),
        mockToprfEncryptor.deriveAuthKeyPair(MOCK_PASSWORD),
        MOCK_PASSWORD,
        MOCK_REVOKE_TOKEN,
      );

      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            vault: mockResult.encryptedMockVault,
            vaultEncryptionKey: mockResult.vaultEncryptionKey,
            vaultEncryptionSalt: mockResult.vaultEncryptionSalt,
          }),
        },
        async ({ controller, mockRenewRefreshToken, baseMessenger }) => {
          await baseMessenger.call(
            'SeedlessOnboardingController:submitPassword',
            MOCK_PASSWORD,
          );
          const originalRefreshToken = controller.state.refreshToken;
          const originalVault = controller.state.vault;

          let releaseRenew!: (value: {
            newRevokeToken: string;
            newRefreshToken: string;
          }) => void;
          mockRenewRefreshToken.mockImplementationOnce(
            () =>
              new Promise((resolve) => {
                releaseRenew = resolve;
              }),
          );

          const rotatePromise = controller.rotateRefreshToken();
          await vi.waitFor(() => {
            expect(mockRenewRefreshToken).toHaveBeenCalled();
          });

          await controller.setLocked();
          releaseRenew({
            newRevokeToken: 'newRevokeToken',
            newRefreshToken: 'newRefreshToken',
          });

          await expect(rotatePromise).rejects.toThrow(
            SeedlessOnboardingControllerErrorMessage.VaultLocked,
          );
          expect(controller.state.vault).toBe(originalVault);
          expect(controller.state.refreshToken).toBe(originalRefreshToken);
          expect(controller.state.pendingToBeRevokedTokens).toBeUndefined();
        },
      );
    });

    describe('when a password change commits concurrently', () => {
      const NEW_MOCK_PASSWORD = 'new-mock-password';

      it('keeps the new TOPRF keys when the password change commits while the renewal is in flight', async () => {
        await withController(
          {
            state: getMockInitialControllerState({
              withMockAuthenticatedUser: true,
              withMockAuthPubKey: true,
            }),
          },
          async ({
            controller,
            toprfClient,
            mockRenewRefreshToken,
            baseMessenger,
          }) => {
            await mockCreateToprfKeyAndBackupSeedPhrase(
              toprfClient,
              controller,
              baseMessenger,
              MOCK_PASSWORD,
              MOCK_SEED_PHRASE,
              MOCK_KEYRING_ID,
            );

            let releaseRenew!: (value: {
              newRevokeToken: string;
              newRefreshToken: string;
            }) => void;
            mockRenewRefreshToken.mockImplementationOnce(
              () =>
                new Promise((resolve) => {
                  releaseRenew = resolve;
                }),
            );

            const rotatePromise = controller.rotateRefreshToken();
            await vi.waitFor(() => {
              expect(mockRenewRefreshToken).toHaveBeenCalled();
            });

            await mockChangePassword(
              controller,
              toprfClient,
              MOCK_PASSWORD,
              NEW_MOCK_PASSWORD,
            );
            const mockToprfEncryptor = createMockToprfEncryptor();
            const newEncKey =
              mockToprfEncryptor.deriveEncKey(NEW_MOCK_PASSWORD);
            const newAuthKeyPair =
              mockToprfEncryptor.deriveAuthKeyPair(NEW_MOCK_PASSWORD);
            await controller.changePassword(NEW_MOCK_PASSWORD, MOCK_PASSWORD);

            releaseRenew({
              newRevokeToken: 'newRevokeToken',
              newRefreshToken: 'newRefreshToken',
            });
            await rotatePromise;

            const vault = controller.state.vault as string;
            const { toprfEncryptionKey, toprfAuthKeyPair } = await decryptVault(
              vault,
              NEW_MOCK_PASSWORD,
            );
            expect(toprfEncryptionKey).toStrictEqual(newEncKey);
            expect(toprfAuthKeyPair.pk).toStrictEqual(newAuthKeyPair.pk);
            expect(
              await decryptVaultRevokeToken(vault, NEW_MOCK_PASSWORD),
            ).toBe('newRevokeToken');
            expect(controller.state.revokeToken).toBe('newRevokeToken');
          },
        );
      });

      /**
       * Pauses the next vault encryption with a password, which is what the
       * password change commit does while it holds the vault lock.
       *
       * @param encryptor - The vault encryptor of the controller.
       * @returns The spy and a function that resumes the encryption.
       */
      function pauseNextPasswordVaultEncryption(
        encryptor: Pick<MockVaultEncryptor, 'encryptWithDetail'>,
      ): {
        encryptionSpy: MockInstance;
        resumeEncryption: () => void;
      } {
        const originalEncryptWithDetail =
          encryptor.encryptWithDetail.bind(encryptor);
        let resumeEncryption!: () => void;
        const encryptionSpy = vi
          .spyOn(encryptor, 'encryptWithDetail')
          .mockImplementationOnce(async (...args) => {
            await new Promise<void>((resolve) => {
              resumeEncryption = resolve;
            });
            return await originalEncryptWithDetail(...args);
          });

        return { encryptionSpy, resumeEncryption: () => resumeEncryption() };
      }

      it('keeps the new TOPRF keys when the rotation reaches the vault while the password change holds the vault lock', async () => {
        await withController(
          {
            state: getMockInitialControllerState({
              withMockAuthenticatedUser: true,
              withMockAuthPubKey: true,
            }),
          },
          async ({ controller, toprfClient, encryptor, baseMessenger }) => {
            await mockCreateToprfKeyAndBackupSeedPhrase(
              toprfClient,
              controller,
              baseMessenger,
              MOCK_PASSWORD,
              MOCK_SEED_PHRASE,
              MOCK_KEYRING_ID,
            );
            await mockChangePassword(
              controller,
              toprfClient,
              MOCK_PASSWORD,
              NEW_MOCK_PASSWORD,
            );
            const mockToprfEncryptor = createMockToprfEncryptor();
            const newEncKey =
              mockToprfEncryptor.deriveEncKey(NEW_MOCK_PASSWORD);
            const newAuthKeyPair =
              mockToprfEncryptor.deriveAuthKeyPair(NEW_MOCK_PASSWORD);

            const { encryptionSpy, resumeEncryption } =
              pauseNextPasswordVaultEncryption(encryptor);
            const changePasswordPromise = controller.changePassword(
              NEW_MOCK_PASSWORD,
              MOCK_PASSWORD,
            );
            await vi.waitFor(() => {
              expect(encryptionSpy).toHaveBeenCalled();
            });

            // The renewal resolves immediately, so the rotation reaches the
            // vault while the password change still holds the vault lock and
            // has not updated the cached vault data yet.
            const rotatePromise = controller.rotateRefreshToken();
            await new Promise((resolve) => setTimeout(resolve, 0));
            resumeEncryption();
            await Promise.all([changePasswordPromise, rotatePromise]);

            const vault = controller.state.vault as string;
            const { toprfEncryptionKey, toprfAuthKeyPair } = await decryptVault(
              vault,
              NEW_MOCK_PASSWORD,
            );
            expect(toprfEncryptionKey).toStrictEqual(newEncKey);
            expect(toprfAuthKeyPair.pk).toStrictEqual(newAuthKeyPair.pk);
            expect(
              await decryptVaultRevokeToken(vault, NEW_MOCK_PASSWORD),
            ).toBe('newRevokeToken');
          },
        );
      });

      it('keeps the new TOPRF keys when the token refresh reaches the vault while the password change holds the vault lock', async () => {
        await withController(
          {
            state: getMockInitialControllerState({
              withMockAuthenticatedUser: true,
              withMockAuthPubKey: true,
            }),
          },
          async ({ controller, toprfClient, encryptor, baseMessenger }) => {
            await mockCreateToprfKeyAndBackupSeedPhrase(
              toprfClient,
              controller,
              baseMessenger,
              MOCK_PASSWORD,
              MOCK_SEED_PHRASE,
              MOCK_KEYRING_ID,
            );
            await mockChangePassword(
              controller,
              toprfClient,
              MOCK_PASSWORD,
              NEW_MOCK_PASSWORD,
            );
            const mockToprfEncryptor = createMockToprfEncryptor();
            const newEncKey =
              mockToprfEncryptor.deriveEncKey(NEW_MOCK_PASSWORD);
            const newAuthKeyPair =
              mockToprfEncryptor.deriveAuthKeyPair(NEW_MOCK_PASSWORD);
            vi.spyOn(toprfClient, 'authenticate').mockResolvedValue({
              nodeAuthTokens: MOCK_NODE_AUTH_TOKENS,
              isNewUser: false,
            });

            const { encryptionSpy, resumeEncryption } =
              pauseNextPasswordVaultEncryption(encryptor);
            const changePasswordPromise = controller.changePassword(
              NEW_MOCK_PASSWORD,
              MOCK_PASSWORD,
            );
            await vi.waitFor(() => {
              expect(encryptionSpy).toHaveBeenCalled();
            });

            // The refresh reaches the vault while the password change still
            // holds the vault lock and has not updated the cached vault data.
            const refreshPromise = controller.refreshAuthTokens();
            await new Promise((resolve) => setTimeout(resolve, 0));
            resumeEncryption();
            await Promise.all([changePasswordPromise, refreshPromise]);

            const { toprfEncryptionKey, toprfAuthKeyPair } = await decryptVault(
              controller.state.vault as string,
              NEW_MOCK_PASSWORD,
            );
            expect(toprfEncryptionKey).toStrictEqual(newEncKey);
            expect(toprfAuthKeyPair.pk).toStrictEqual(newAuthKeyPair.pk);
          },
        );
      });
    });
  });

  describe('revokePendingRefreshTokens', () => {
    it('should revoke all pending refresh tokens', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            pendingToBeRevokedTokens: [
              {
                refreshToken: 'old-refresh-token-1',
                revokeToken: 'old-revoke-token-1',
              },
              {
                refreshToken: 'old-refresh-token-2',
                revokeToken: 'old-revoke-token-2',
              },
            ],
          }),
        },
        async ({ controller, mockRevokeRefreshToken, baseMessenger }) => {
          await baseMessenger.call(
            'SeedlessOnboardingController:revokePendingRefreshTokens',
          );

          expect(mockRevokeRefreshToken).toHaveBeenCalledTimes(2);
          expect(mockRevokeRefreshToken).toHaveBeenCalledWith({
            connection: controller.state.authConnection,
            revokeToken: 'old-revoke-token-1',
          });
          expect(mockRevokeRefreshToken).toHaveBeenCalledWith({
            connection: controller.state.authConnection,
            revokeToken: 'old-revoke-token-2',
          });
        },
      );
    });

    it('should do nothing when no pending tokens exist', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
          }),
        },
        async ({ mockRevokeRefreshToken, baseMessenger }) => {
          await baseMessenger.call(
            'SeedlessOnboardingController:revokePendingRefreshTokens',
          );

          expect(mockRevokeRefreshToken).not.toHaveBeenCalled();
        },
      );
    });

    it('should handle error when revokeRefreshToken fails and still remove token from pending list', async () => {
      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            pendingToBeRevokedTokens: [
              {
                refreshToken: 'old-refresh-token-1',
                revokeToken: 'old-revoke-token-1',
              },
              {
                refreshToken: 'old-refresh-token-2',
                revokeToken: 'old-revoke-token-2',
              },
            ],
          }),
        },
        async ({ controller, mockRevokeRefreshToken, baseMessenger }) => {
          // Mock the revokeRefreshToken to fail for the first token but succeed for the second
          mockRevokeRefreshToken
            .mockRejectedValueOnce(new Error('Revoke failed'))
            .mockResolvedValueOnce(undefined);

          await baseMessenger.call(
            'SeedlessOnboardingController:revokePendingRefreshTokens',
          );

          expect(mockRevokeRefreshToken).toHaveBeenCalledTimes(2);
          expect(mockRevokeRefreshToken).toHaveBeenCalledWith({
            connection: controller.state.authConnection,
            revokeToken: 'old-revoke-token-1',
          });
          expect(mockRevokeRefreshToken).toHaveBeenCalledWith({
            connection: controller.state.authConnection,
            revokeToken: 'old-revoke-token-2',
          });

          // Verify that both tokens were removed from the pending list
          // The first one was removed in the catch block (line 1911)
          // The second one was removed after successful revocation
          expect(controller.state.pendingToBeRevokedTokens?.length).toBe(1);
        },
      );
    });

    it('should retain all pending tokens when every revocation fails', async () => {
      const pendingTokens = [
        {
          refreshToken: 'old-refresh-token-1',
          revokeToken: 'old-revoke-token-1',
        },
        {
          refreshToken: 'old-refresh-token-2',
          revokeToken: 'old-revoke-token-2',
        },
      ];

      await withController(
        {
          state: getMockInitialControllerState({
            withMockAuthenticatedUser: true,
            pendingToBeRevokedTokens: pendingTokens,
          }),
        },
        async ({ controller, mockRevokeRefreshToken, baseMessenger }) => {
          mockRevokeRefreshToken.mockRejectedValue(new Error('Revoke failed'));

          await baseMessenger.call(
            'SeedlessOnboardingController:revokePendingRefreshTokens',
          );

          expect(controller.state.pendingToBeRevokedTokens).toStrictEqual(
            pendingTokens,
          );
        },
      );
    });
  });

  describe('metadata', () => {
    it('includes expected state in debug snapshots', async () => {
      await withController(
        {
          state: {
            accessToken: 'accessToken',
            authPubKey: 'authPubKey',
            authConnection: AuthConnection.Google,
            authConnectionId: 'authConnectionId',
            encryptedKeyringEncryptionKey: 'encryptedKeyringEncryptionKey',
            encryptedSeedlessEncryptionKey: 'encryptedSeedlessEncryptionKey',
            groupedAuthConnectionId: 'groupedAuthConnectionId',
            isSeedlessOnboardingUserAuthenticated: true,
            metadataAccessToken: 'metadataAccessToken',
            nodeAuthTokens: [],
            passwordOutdatedCache: {
              isExpiredPwd: false,
              timestamp: 1234567890,
            },
            pendingToBeRevokedTokens: [
              { refreshToken: 'refreshToken', revokeToken: 'revokeToken' },
            ],
            refreshToken: 'refreshToken',
            revokeToken: 'revokeToken',
            socialBackupsMetadata: [],
            socialLoginEmail: 'socialLoginEmail',
            userId: 'userId',
            vault: 'vault',
            vaultEncryptionKey: 'vaultEncryptionKey',
            vaultEncryptionSalt: 'vaultEncryptionSalt',
          },
        },
        ({ controller }) => {
          expect(
            deriveStateFromMetadata(
              controller.state,
              controller.metadata,
              'includeInDebugSnapshot',
            ),
          ).toMatchInlineSnapshot(`
            {
              "authConnection": "google",
              "authConnectionId": "authConnectionId",
              "groupedAuthConnectionId": "groupedAuthConnectionId",
              "isSeedlessOnboardingUserAuthenticated": false,
              "migrationVersion": 0,
              "passwordOutdatedCache": {
                "isExpiredPwd": false,
                "timestamp": 1234567890,
              },
            }
          `);
        },
      );
    });

    it('includes expected state in state logs', async () => {
      await withController(
        {
          state: {
            accessToken: 'accessToken',
            authPubKey: 'authPubKey',
            authConnection: AuthConnection.Google,
            authConnectionId: 'authConnectionId',
            encryptedKeyringEncryptionKey: 'encryptedKeyringEncryptionKey',
            encryptedSeedlessEncryptionKey: 'encryptedSeedlessEncryptionKey',
            groupedAuthConnectionId: 'groupedAuthConnectionId',
            isSeedlessOnboardingUserAuthenticated: true,
            metadataAccessToken: 'metadataAccessToken',
            nodeAuthTokens: [],
            passwordOutdatedCache: {
              isExpiredPwd: false,
              timestamp: 1234567890,
            },
            pendingToBeRevokedTokens: [
              { refreshToken: 'refreshToken', revokeToken: 'revokeToken' },
            ],
            refreshToken: 'refreshToken',
            revokeToken: 'revokeToken',
            socialBackupsMetadata: [],
            socialLoginEmail: 'socialLoginEmail',
            userId: 'userId',
            vault: 'vault',
            vaultEncryptionKey: 'vaultEncryptionKey',
            vaultEncryptionSalt: 'vaultEncryptionSalt',
          },
        },
        ({ controller }) => {
          expect(
            deriveStateFromMetadata(
              controller.state,
              controller.metadata,
              'includeInStateLogs',
            ),
          ).toMatchInlineSnapshot(`
            {
              "authConnection": "google",
              "authConnectionId": "authConnectionId",
              "authPubKey": "authPubKey",
              "groupedAuthConnectionId": "groupedAuthConnectionId",
              "isSeedlessOnboardingUserAuthenticated": false,
              "migrationVersion": 0,
              "nodeAuthTokens": true,
              "passwordOutdatedCache": {
                "isExpiredPwd": false,
                "timestamp": 1234567890,
              },
              "userId": "userId",
            }
          `);
        },
      );
    });

    it('persists expected state', async () => {
      await withController(
        {
          state: {
            accessToken: 'accessToken',
            authPubKey: 'authPubKey',
            authConnection: AuthConnection.Google,
            authConnectionId: 'authConnectionId',
            encryptedKeyringEncryptionKey: 'encryptedKeyringEncryptionKey',
            encryptedSeedlessEncryptionKey: 'encryptedSeedlessEncryptionKey',
            groupedAuthConnectionId: 'groupedAuthConnectionId',
            isSeedlessOnboardingUserAuthenticated: true,
            metadataAccessToken: 'metadataAccessToken',
            nodeAuthTokens: [],
            passwordOutdatedCache: {
              isExpiredPwd: false,
              timestamp: 1234567890,
            },
            pendingToBeRevokedTokens: [
              { refreshToken: 'refreshToken', revokeToken: 'revokeToken' },
            ],
            refreshToken: 'refreshToken',
            revokeToken: 'revokeToken',
            socialBackupsMetadata: [],
            socialLoginEmail: 'socialLoginEmail',
            userId: 'userId',
            vault: 'vault',
            vaultEncryptionKey: 'vaultEncryptionKey',
            vaultEncryptionSalt: 'vaultEncryptionSalt',
          },
        },
        ({ controller }) => {
          expect(
            deriveStateFromMetadata(
              controller.state,
              controller.metadata,
              'persist',
            ),
          ).toMatchInlineSnapshot(`
            {
              "authConnection": "google",
              "authConnectionId": "authConnectionId",
              "authPubKey": "authPubKey",
              "encryptedKeyringEncryptionKey": "encryptedKeyringEncryptionKey",
              "encryptedSeedlessEncryptionKey": "encryptedSeedlessEncryptionKey",
              "groupedAuthConnectionId": "groupedAuthConnectionId",
              "isSeedlessOnboardingUserAuthenticated": false,
              "metadataAccessToken": "metadataAccessToken",
              "migrationVersion": 0,
              "nodeAuthTokens": [],
              "passwordOutdatedCache": {
                "isExpiredPwd": false,
                "timestamp": 1234567890,
              },
              "pendingToBeRevokedTokens": [
                {
                  "refreshToken": "refreshToken",
                  "revokeToken": "revokeToken",
                },
              ],
              "refreshToken": "refreshToken",
              "socialBackupsMetadata": [],
              "socialLoginEmail": "socialLoginEmail",
              "userId": "userId",
              "vault": "vault",
            }
          `);
        },
      );
    });

    it('exposes expected state to UI', async () => {
      await withController(
        {
          state: {
            accessToken: 'accessToken',
            authPubKey: 'authPubKey',
            authConnection: AuthConnection.Google,
            authConnectionId: 'authConnectionId',
            encryptedKeyringEncryptionKey: 'encryptedKeyringEncryptionKey',
            encryptedSeedlessEncryptionKey: 'encryptedSeedlessEncryptionKey',
            groupedAuthConnectionId: 'groupedAuthConnectionId',
            isSeedlessOnboardingUserAuthenticated: true,
            metadataAccessToken: 'metadataAccessToken',
            nodeAuthTokens: [],
            passwordOutdatedCache: {
              isExpiredPwd: false,
              timestamp: 1234567890,
            },
            pendingToBeRevokedTokens: [
              { refreshToken: 'refreshToken', revokeToken: 'revokeToken' },
            ],
            refreshToken: 'refreshToken',
            revokeToken: 'revokeToken',
            socialBackupsMetadata: [],
            socialLoginEmail: 'socialLoginEmail',
            userId: 'userId',
            vault: 'vault',
            vaultEncryptionKey: 'vaultEncryptionKey',
            vaultEncryptionSalt: 'vaultEncryptionSalt',
          },
        },
        ({ controller }) => {
          expect(
            deriveStateFromMetadata(
              controller.state,
              controller.metadata,
              'usedInUi',
            ),
          ).toMatchInlineSnapshot(`
            {
              "authConnection": "google",
              "socialLoginEmail": "socialLoginEmail",
            }
          `);
        },
      );
    });
  });
});
