import { stringToBytes } from '@metamask/utils';

import type { CapabilityAuthorization } from '../KycService.js';
import type { UkycClientMaterial } from './deriveClientMaterial.js';
import { signIdosActionToken } from './idosActionToken.js';
import { signStorageAccessToken } from './storageAccessToken.js';
import type { UkycStorageOperation } from './storageAccessToken.js';
import { encodeSignedToken } from './tokenSigning.js';
import { wrapEncryptionKey } from './wrapEncryptionKey.js';

/**
 * Signs a storage/Kwil token pair with the same user key, operations and
 * lifetime, then seals both tokens independently to the Relay key.
 *
 * @param params - Material and claims for one session or deletion request.
 * @param params.clientMaterial - Material derived from `local_user_secret`.
 * @param params.sessionClientPrivateKey - Per-request X25519 private key.
 * @param params.relayPublicKeyX - X25519 public key (base64url) the caller has
 * already attested against the Relay JWKS.
 * @param params.inserterId - Configured Relay inserter UUID.
 * @param params.operations - Exact scope for both tokens.
 * @param params.ttlMs - Common token lifetime in milliseconds.
 * @returns Both wrapped capability tokens for the request.
 */
export async function wrapCapabilityTokens(params: {
  clientMaterial: UkycClientMaterial;
  sessionClientPrivateKey: Uint8Array<ArrayBuffer>;
  relayPublicKeyX: string;
  inserterId: string;
  operations: readonly UkycStorageOperation[];
  ttlMs: number;
}): Promise<{
  wrappedUkycCapabilityToken: CapabilityAuthorization;
  wrappedRegistryActionToken: CapabilityAuthorization;
}> {
  const { clientMaterial, sessionClientPrivateKey, relayPublicKeyX } = params;
  const now = Date.now();
  const claims = {
    material: clientMaterial,
    operations: [...params.operations],
    issuedAt: new Date(now),
    expiresAt: new Date(now + params.ttlMs),
  };
  const storageToken = await signStorageAccessToken({
    ...claims,
    storageOnly: true,
  });
  const wrappedUkycCapabilityToken = await wrapEncryptionKey(
    sessionClientPrivateKey,
    relayPublicKeyX,
    stringToBytes(encodeSignedToken(storageToken)),
  );
  const registryToken = await signIdosActionToken({
    ...claims,
    inserterId: params.inserterId,
  });
  const wrappedRegistryActionToken = await wrapEncryptionKey(
    sessionClientPrivateKey,
    relayPublicKeyX,
    stringToBytes(encodeSignedToken(registryToken)),
  );
  return { wrappedUkycCapabilityToken, wrappedRegistryActionToken };
}
