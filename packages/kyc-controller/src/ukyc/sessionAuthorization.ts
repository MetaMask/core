import type { Messenger } from '@metamask/messenger';
import { wrapError } from '@metamask/utils';

import { generateKeyPair } from '../crypto.js';
import { toBase64Url } from '../encoding.js';
import type {
  KycServiceCreateUkycSessionAction,
  KycServiceFetchIdosEnclaveJwksAction,
  KycServiceFetchIdosRelayJwksAction,
  KycServiceResetWrappingKeysAction,
  KycServiceSetAuthorizationsAction,
} from '../KycService-method-action-types.js';
import type {
  EncryptionSchema,
  JwksResponse,
  UkycSessionResponse,
} from '../KycService.js';
import type { KycSessionStatus } from '../types.js';
import type {
  KycSignedRequest,
  OnboardingVendor,
} from '../VendorOnboardingTypes.js';
import {
  UKYC_CAPABILITY_TOKEN_TTL_MS,
  UKYC_SESSION_OPERATIONS,
} from './constants.js';
import { deriveClientMaterial } from './deriveClientMaterial.js';
import type { UkycClientMaterial } from './deriveClientMaterial.js';
import { assertAttestedServerPublicKey } from './jwtChain.js';
import type { Jwk } from './jwtChain.js';
import { getOrCreateLocalUserSecret } from './localUserSecret.js';
import type { UkycLocalUserSecretStore } from './localUserSecret.js';
import { wrapCapabilityTokens } from './wrapCapabilityTokens.js';
import { wrapEncryptionKey } from './wrapEncryptionKey.js';

/**
 * Messenger that can call the `KycService` actions session authorization uses.
 *
 * `Messenger` is invariant in its action union, so this is the `call` shape
 * rather than `Messenger` itself. A controller messenger that allows more
 * actions is still assignable.
 */
type SessionAuthorizationMessenger = {
  call: (
    ...args: Parameters<
      Messenger<
        string,
        | KycServiceCreateUkycSessionAction
        | KycServiceFetchIdosEnclaveJwksAction
        | KycServiceFetchIdosRelayJwksAction
        | KycServiceResetWrappingKeysAction
        | KycServiceSetAuthorizationsAction
      >['call']
    >
  ) => unknown;
};

/**
 * Creates a UKYC session for the vendor, then wraps and submits the data
 * encryption key and separate storage and Kwil action tokens. Only the
 * wrapped material leaves the device.
 *
 * @param params - The session parameters.
 * @param params.messenger - Messenger that can call `KycService`.
 * @param params.localUserSecretStore - Encrypted User Storage for the
 * `local_user_secret`.
 * @param params.inserterId - Configured idOS Relay inserter UUID.
 * @param params.vendor - Vendor for the session.
 * @param params.residenceCountry - ISO 3166-1 alpha-3 country of residence.
 * @param params.aal2Token - AAL2 token, sent as the bearer value for session
 * creation.
 * @param params.partnerIdentityToken - Partner identity token. kyc-api takes
 * the MetaMask user's email from its verified claim, including for Kalshi.
 * @param params.signedRequests - Kalshi calls the phone signed.
 * kyc-api forwards them to the relay with session creation.
 * @param params.kycLevel - KYC level for the session. Forwarded to kyc-api
 * when set, including `0`. Omitted when not provided.
 * @returns The session status after the authorizations are applied.
 */
export async function createUkycSession(params: {
  messenger: SessionAuthorizationMessenger;
  localUserSecretStore: UkycLocalUserSecretStore;
  inserterId: string;
  vendor: OnboardingVendor;
  residenceCountry: string;
  aal2Token: string;
  partnerIdentityToken?: string;
  signedRequests?: readonly KycSignedRequest[];
  kycLevel?: number;
}): Promise<KycSessionStatus> {
  const { messenger, localUserSecretStore } = params;
  const { privateKey: sessionClientPrivateKey, publicKey } =
    await generateKeyPair();
  const sessionClientPublicKey = toBase64Url(publicKey);

  const {
    sessionId,
    encryptionDataKey: encryptionDataKeySchema,
    ukycCapabilityToken: capabilityTokenSchema,
  } = (await messenger.call('KycService:createUkycSession', {
    sessionClientPublicKey,
    residenceCountry: params.residenceCountry,
    vendor: params.vendor,
    aal2Token: params.aal2Token,
    ...(params.partnerIdentityToken && {
      partnerIdentityToken: params.partnerIdentityToken,
    }),
    ...(params.signedRequests && {
      signedRequests: params.signedRequests,
    }),
    // `0` is a real level, so this cannot use a truthiness check.
    ...(params.kycLevel !== undefined && {
      kycLevel: params.kycLevel,
    }),
  })) as UkycSessionResponse;

  return await setAuthorizations({
    messenger,
    localUserSecretStore,
    inserterId: params.inserterId,
    sessionId,
    sessionClientPrivateKey,
    encryptionDataKeySchema,
    capabilityTokenSchema,
  });
}

/**
 * Issues new wrapping keys for an existing session and submits fresh
 * authorizations when `startSession` resumes it.
 *
 * @param params - The parameters.
 * @param params.messenger - Messenger that can call `KycService`.
 * @param params.localUserSecretStore - Encrypted User Storage for the
 * `local_user_secret`.
 * @param params.inserterId - Configured idOS Relay inserter UUID.
 * @param params.sessionId - The UKYC session id.
 * @returns The session status after the authorizations are applied.
 */
export async function refreshAuthorizations(params: {
  messenger: SessionAuthorizationMessenger;
  localUserSecretStore: UkycLocalUserSecretStore;
  inserterId: string;
  sessionId: string;
}): Promise<KycSessionStatus> {
  const { messenger, localUserSecretStore, sessionId } = params;
  const { privateKey: sessionClientPrivateKey, publicKey } =
    await generateKeyPair();
  const sessionClientPublicKey = toBase64Url(publicKey);

  const {
    encryptionDataKey: encryptionDataKeySchema,
    ukycCapabilityToken: capabilityTokenSchema,
  } = (await messenger.call('KycService:resetWrappingKeys', {
    sessionId,
    sessionClientPublicKey,
  })) as UkycSessionResponse;

  return await setAuthorizations({
    messenger,
    localUserSecretStore,
    inserterId: params.inserterId,
    sessionId,
    sessionClientPrivateKey,
    encryptionDataKeySchema,
    capabilityTokenSchema,
  });
}

/**
 * Verifies the encryption schemas, then wraps and submits all three authorizations.
 *
 * @param params - Session key material and encryption schemas.
 * @param params.messenger - Messenger that can call `KycService`.
 * @param params.localUserSecretStore - Encrypted User Storage for the
 * `local_user_secret`.
 * @param params.inserterId - Configured idOS Relay inserter UUID.
 * @param params.sessionId - UKYC session id to authorize.
 * @param params.sessionClientPrivateKey - Per-session X25519 private key.
 * @param params.encryptionDataKeySchema - Schema for the data encryption key.
 * @param params.capabilityTokenSchema - Relay schema for both capability tokens.
 * @returns The session status after the authorizations are applied.
 */
async function setAuthorizations(params: {
  messenger: SessionAuthorizationMessenger;
  localUserSecretStore: UkycLocalUserSecretStore;
  inserterId: string;
  sessionId: string;
  sessionClientPrivateKey: Uint8Array<ArrayBuffer>;
  encryptionDataKeySchema: EncryptionSchema;
  capabilityTokenSchema: EncryptionSchema;
}): Promise<KycSessionStatus> {
  const {
    messenger,
    localUserSecretStore,
    inserterId,
    sessionId,
    sessionClientPrivateKey,
    encryptionDataKeySchema,
    capabilityTokenSchema,
  } = params;

  await verifyWrappingKeys(
    messenger,
    encryptionDataKeySchema,
    capabilityTokenSchema,
  );

  const clientMaterial = await getClientMaterial(localUserSecretStore);
  const wrappedEncryptionDataKey = await wrapEncryptionKey(
    sessionClientPrivateKey,
    encryptionDataKeySchema.serverPublicKey.x,
    clientMaterial.dataEncryptionKey,
  );
  const wrappedTokens = await wrapCapabilityTokens({
    clientMaterial,
    sessionClientPrivateKey,
    relayPublicKeyX: capabilityTokenSchema.serverPublicKey.x,
    inserterId,
    operations: UKYC_SESSION_OPERATIONS,
    ttlMs: UKYC_CAPABILITY_TOKEN_TTL_MS,
  });

  return (await messenger.call('KycService:setAuthorizations', {
    sessionId,
    wrappedEncryptionDataKey,
    ...wrappedTokens,
  })) as KycSessionStatus;
}

/**
 * Verifies each schema's `jwtChain` against the matching issuer's keys, then
 * confirms the server public key matches the value attested inside the
 * verified token. The idOS enclave attests `encryptionDataKey`, and the idOS
 * relay attests `ukycCapabilityToken`.
 *
 * @param messenger - Messenger that can call `KycService`.
 * @param encryptionDataKey - Schema for the data encryption key.
 * @param capabilityTokenSchema - Schema for the capability token.
 * @throws When the issuer keys cannot be fetched, or a schema does not verify.
 */
async function verifyWrappingKeys(
  messenger: SessionAuthorizationMessenger,
  encryptionDataKey: EncryptionSchema,
  capabilityTokenSchema: EncryptionSchema,
): Promise<void> {
  let idosEnclaveKeys: Jwk[];
  let idosRelayKeys: Jwk[];
  try {
    [{ keys: idosEnclaveKeys }, { keys: idosRelayKeys }] = (await Promise.all([
      messenger.call('KycService:fetchIdosEnclaveJwks'),
      messenger.call('KycService:fetchIdosRelayJwks'),
    ])) as [JwksResponse, JwksResponse];
  } catch (error) {
    throw wrapError(
      error,
      'VendorOnboardingController: Unable to fetch JWKS needed to verify wrapping keys.',
    );
  }

  try {
    await Promise.all([
      assertAttestedServerPublicKey(idosEnclaveKeys, encryptionDataKey),
      assertAttestedServerPublicKey(idosRelayKeys, capabilityTokenSchema),
    ]);
  } catch (error) {
    throw wrapError(
      error,
      'VendorOnboardingController: Failed to verify the wrapping keys.',
    );
  }
}

/**
 * Loads the stored `local_user_secret`, creating one when none exists, and
 * derives the UKYC client material from it.
 *
 * @param store - Encrypted User Storage adapter.
 * @returns Client material derived from `local_user_secret`.
 */
async function getClientMaterial(
  store: UkycLocalUserSecretStore,
): Promise<UkycClientMaterial> {
  const localUserSecret = await getOrCreateLocalUserSecret(store);
  return await deriveClientMaterial(localUserSecret);
}
