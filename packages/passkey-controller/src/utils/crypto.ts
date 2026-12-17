import { bytesToBase64, base64ToBytes } from '@metamask/byte-utils';
import { gcm } from '@noble/ciphers/aes.js';
import { randomBytes } from '@noble/ciphers/utils.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 as nobleSha256 } from '@noble/hashes/sha2.js';
import { utf8ToBytes } from '@noble/hashes/utils.js';

import { bytesToBase64URL } from './encoding.js';

const PASSKEY_HKDF_INFO = utf8ToBytes('metamask:passkey:encryption-key:v1');

const AES_GCM_IV_LENGTH = 12;

/**
 * Generates random bytes and returns them as a base64url string (no padding).
 *
 * @param byteLength - Number of bytes to generate (e.g. WebAuthn challenge length).
 * @returns Base64url-encoded random bytes.
 */
export function randomBytesToBase64URL(byteLength: number): string {
  return bytesToBase64URL(randomBytes(byteLength));
}

/**
 * Derives an AES-256 encryption key from input key material and a credential ID
 * using HKDF-SHA256.
 *
 * @param ikm - Input key material (e.g. PRF output or userHandle).
 * @param salt - HKDF salt.
 * @returns 32-byte derived encryption key.
 */
export function deriveEncryptionKey(
  ikm: Uint8Array,
  salt: Uint8Array,
): Uint8Array {
  // @noble/hashes/hkdf accepts only a synchronous hash callback, so this
  // synchronous HKDF path intentionally retains Noble SHA-256.
  return hkdf(nobleSha256, ikm, salt, PASSKEY_HKDF_INFO, 32);
}

/**
 * Encrypts plaintext with an AES-256-GCM key.
 *
 * @param plaintext - UTF-8 string to encrypt.
 * @param key - 32-byte AES-256 key from {@link deriveEncryptionKey}.
 * @returns Base64-encoded ciphertext and IV.
 */
export function encryptWithKey(
  plaintext: string,
  key: Uint8Array,
): { ciphertext: string; iv: string } {
  const iv = randomBytes(AES_GCM_IV_LENGTH);
  const encoded = new TextEncoder().encode(plaintext);
  const ciphertextBytes = gcm(key, iv).encrypt(encoded);

  return {
    ciphertext: bytesToBase64(ciphertextBytes),
    iv: bytesToBase64(iv),
  };
}

/**
 * Decrypts AES-256-GCM ciphertext with the given key.
 *
 * @param ciphertext - Base64-encoded ciphertext.
 * @param iv - Base64-encoded initialization vector.
 * @param key - 32-byte AES-256 key from {@link deriveEncryptionKey}.
 * @returns Decrypted UTF-8 string.
 */
export function decryptWithKey(
  ciphertext: string,
  iv: string,
  key: Uint8Array,
): string {
  const ciphertextBytes = base64ToBytes(ciphertext);
  const ivBytes = base64ToBytes(iv);
  const plaintext = gcm(key, ivBytes).decrypt(ciphertextBytes);

  return new TextDecoder().decode(plaintext);
}
