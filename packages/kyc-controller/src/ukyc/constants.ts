/**
 * Constants for the UKYC client-derived key material and storage-authorization
 * layer. See the architecture doc, section "Client-Derived Material".
 */

/**
 * Fully-qualified key path for the `local_user_secret` in Encrypted User
 * Storage.
 */
export const UKYC_LOCAL_USER_SECRET_PATH = `ukyc.local_user_secret` as const;

/**
 * Size of the `local_user_secret` in bytes. 32 bytes (256 bits) provides high
 * entropy and matches the input length expected by the HKDF-SHA256 derivations
 * below.
 */
export const UKYC_LOCAL_USER_SECRET_SIZE_BYTES = 32;

/**
 * Byte length of each value derived from `local_user_secret`.
 *
 * `signingKey` is 32 bytes because it is used directly as the Ed25519
 * private key (for Ed25519 the 32-byte seed *is* the private key).
 */
export const UKYC_DERIVED_KEY_SIZES = {
  storageId: 32,
  dataEncryptionKey: 32,
  signingKey: 32,
  relayTunnelKey: 32,
} as const;

/**
 * HKDF `info` labels providing domain separation between the values derived
 * from `local_user_secret`.
 */
export const UKYC_KDF_INFO = {
  storageId: 'metamask.ukyc.storage.v1.storage_id',
  dataEncryptionKey: 'metamask.ukyc.storage.v1.data_encryption_key',
  signingKey: 'metamask.ukyc.storage.v1.signing_key',
  relayTunnelKey: 'metamask.ukyc.storage.v1.relay_tunnel_key',
} as const;

/**
 * Version bound into every `storage_access_token` payload.
 */
export const UKYC_STORAGE_ACCESS_TOKEN_VERSION = 1;

/**
 * Audience identifying the UKYC user-storage service. Required by UKYC Storage
 * when it verifies a `storage_access_token`.
 */
export const UKYC_STORAGE_ACCESS_TOKEN_AUDIENCE =
  'metamask:user-storage:ukyc' as const;

/**
 * Audience identifying the idOS Kwil credential-registry nodes in legacy
 * storage access tokens and draft idOS action tokens.
 */
export const UKYC_KWIL_AUDIENCE = 'idos:kwil' as const;

/**
 * Default legacy `storage_access_token` audiences: UKYC Storage and idOS Kwil.
 * Storage-only tokens use just the UKYC Storage audience.
 */
export const UKYC_STORAGE_ACCESS_TOKEN_AUDIENCES = [
  UKYC_STORAGE_ACCESS_TOKEN_AUDIENCE,
  UKYC_KWIL_AUDIENCE,
] as const;

export const UKYC_SESSION_OPERATIONS = ['read', 'write'] as const;
export const UKYC_DELETION_OPERATIONS = ['delete'] as const;

export const UKYC_TOKEN_OPERATIONS: readonly string[] = [
  ...UKYC_SESSION_OPERATIONS,
  ...UKYC_DELETION_OPERATIONS,
];

/**
 * Session authorization tokens must cover the full KYC journey.
 */
export const UKYC_CAPABILITY_TOKEN_TTL_MS = 72 * 60 * 60 * 1000;

/**
 * Authorization scheme under which a signed `storage_access_token` envelope is
 * carried to UKYC Storage: `Authorization: AccessToken <base64url(envelope)>`.
 * The credentials portion is what `encodeStorageAccessTokenForHeader` returns.
 */
export const UKYC_CAPABILITY_AUTH_SCHEME = 'AccessToken' as const;

/**
 * Standard well-known path where the idOS enclave and the idOS relay publish their JWKS
 * (the Ed25519 public keys used to sign encryption-schema `jwtChain`s).
 */
export const UKYC_JWKS_PATH = '/.well-known/jwks.json';
