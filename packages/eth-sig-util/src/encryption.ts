import { getRandomBytes } from '@metamask/cryptography';
import { hkdfSha256 } from '@metamask/cryptography/hkdf';
import {
  generateKeyPair,
  getPublicKey,
  getSharedSecret,
} from '@metamask/cryptography/x25519';
import {
  base64ToBytes,
  bytesToBase64,
  bytesToString,
  hexToBytes,
  stringToBytes,
} from '@metamask/utils';
import { hsalsa, xsalsa20poly1305 } from '@noble/ciphers/salsa';
import { u8, u32 } from '@noble/ciphers/utils';
import { ml_kem768 } from '@noble/post-quantum/ml-kem.js';

import { isNullish } from './utils.js';

export type EthEncryptedData = {
  version: string;
  nonce: string;
  ephemPublicKey: string;
  ciphertext: string;
  mlkemCiphertext?: string;
};

const DEFAULT_PADDING_LENGTH = 2048;
// https://github.com/dchest/tweetnacl-js/blob/master/nacl.js#L128
const HSALSA_SIGMA = u32(stringToBytes('expand 32-byte k'));

// Hybrid classical and post quantum encryption. The symmetric key is derived
// from an X25519 shared secret and an ML-KEM-768 shared secret bound together
// through HKDF, so the message stays secret unless an adversary breaks both
// X25519 and ML-KEM. The ML-KEM key is an independent key that the recipient
// stores, not derived from the account key, so recovering the account key with
// a quantum computer does not reveal it. A message harvested today therefore
// stays secret against a future quantum computer.
const HYBRID_VERSION = 'x25519-mlkem768-hkdf-xsalsa20-poly1305';
const HYBRID_KEY_INFO = stringToBytes('eth-sig-util hybrid encryption key v1');
const X25519_PUBLIC_KEY_LENGTH = 32;
const MLKEM_PUBLIC_KEY_LENGTH = 1184;
const MLKEM_SECRET_KEY_LENGTH = 2400;
const HYBRID_SYMMETRIC_KEY_LENGTH = 32;

/**
 * Concatenate byte arrays into a single array.
 *
 * @param arrays - The byte arrays to join in order.
 * @returns The concatenation of every array.
 */
function concatBytes(...arrays: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = arrays.reduce((sum, array) => sum + array.length, 0);
  const result = new Uint8Array(total);
  let offset = 0;
  for (const array of arrays) {
    result.set(array, offset);
    offset += array.length;
  }
  return result;
}

/**
 * Generate a fresh, independent ML-KEM-768 key pair for hybrid encryption. The
 * caller stores the private key alongside the account and provides it when
 * decrypting. It is independent of the account key, so a quantum computer that
 * recovers the account key cannot derive it.
 *
 * @returns The ML-KEM-768 private key and public key, base64 encoded.
 */
export function generateMlKemEncryptionKeyPair(): {
  privateKey: string;
  publicKey: string;
} {
  const { publicKey, secretKey } = ml_kem768.keygen();
  return {
    privateKey: bytesToBase64(secretKey),
    publicKey: bytesToBase64(publicKey),
  };
}

/**
 * Derive the hybrid symmetric key by binding both shared secrets and the full
 * transcript through HKDF.
 *
 * @param x25519SharedSecret - The X25519 shared secret.
 * @param mlkemSharedSecret - The ML-KEM-768 shared secret.
 * @param transcript - The public values that identify this encryption.
 * @returns The 32-byte symmetric key.
 */
async function deriveHybridKey(
  x25519SharedSecret: Uint8Array,
  mlkemSharedSecret: Uint8Array,
  transcript: Uint8Array,
): Promise<Uint8Array<ArrayBuffer>> {
  // Both shared secrets and the full transcript go into the input keying
  // material, so the derived key depends on every public value of the exchange
  // and on both secrets. The output is secret unless both X25519 and ML-KEM are
  // broken.
  return await hkdfSha256(
    concatBytes(x25519SharedSecret, mlkemSharedSecret, transcript),
    new Uint8Array(0),
    HYBRID_KEY_INFO,
    HYBRID_SYMMETRIC_KEY_LENGTH,
  );
}

/**
 * Derive the symmetric key used for `x25519-xsalsa20-poly1305`.
 *
 * @param privateKey - The 32-byte X25519 private key.
 * @param publicKey - The 32-byte X25519 public key of the peer.
 * @returns The 32-byte symmetric key.
 */
async function deriveEncryptionKey(
  privateKey: Uint8Array<ArrayBuffer>,
  publicKey: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array> {
  const sharedSecret = await getSharedSecret(privateKey, publicKey);
  const key = new Uint32Array(8);
  // https://github.com/dchest/tweetnacl-js/blob/master/nacl.js#L451
  hsalsa(HSALSA_SIGMA, u32(sharedSecret), new Uint32Array(4), key);
  return u8(key);
}

/**
 * Encrypt a message.
 *
 * @param options - The encryption options.
 * @param options.publicKey - The public key of the message recipient.
 * @param options.data - The message data.
 * @param options.version - The type of encryption to use.
 * @returns The encrypted data.
 */
export async function encrypt({
  publicKey,
  data,
  version,
}: {
  publicKey: string;
  data: unknown;
  version: string;
}): Promise<EthEncryptedData> {
  if (isNullish(publicKey)) {
    throw new Error('Missing publicKey parameter');
  } else if (isNullish(data)) {
    throw new Error('Missing data parameter');
  } else if (isNullish(version)) {
    throw new Error('Missing version parameter');
  }

  switch (version) {
    case 'x25519-xsalsa20-poly1305': {
      if (typeof data !== 'string') {
        throw new Error('Message data must be given as a string');
      }
      // generate ephemeral keypair
      const ephemeralKeyPair = await generateKeyPair();

      // assemble encryption parameters - from string to UInt8
      let pubKeyUInt8Array: Uint8Array<ArrayBuffer>;
      try {
        pubKeyUInt8Array = base64ToBytes(publicKey);
      } catch {
        throw new Error('Bad public key');
      }

      const msgParamsUInt8Array = stringToBytes(data);
      const nonce = getRandomBytes(xsalsa20poly1305.nonceLength);

      // encrypt
      const key = await deriveEncryptionKey(
        ephemeralKeyPair.privateKey,
        pubKeyUInt8Array,
      );
      const encryptedMessage = xsalsa20poly1305(key, nonce).encrypt(
        msgParamsUInt8Array,
      );

      // handle encrypted data
      const output = {
        version: 'x25519-xsalsa20-poly1305',
        nonce: bytesToBase64(nonce),
        ephemPublicKey: bytesToBase64(ephemeralKeyPair.publicKey),
        ciphertext: bytesToBase64(encryptedMessage),
      };
      // return encrypted msg data
      return output;
    }

    case HYBRID_VERSION: {
      if (typeof data !== 'string') {
        throw new Error('Message data must be given as a string');
      }

      let recipientPublicKey: Uint8Array<ArrayBuffer>;
      try {
        recipientPublicKey = base64ToBytes(publicKey);
      } catch {
        throw new Error('Bad public key');
      }
      if (
        recipientPublicKey.length !==
        X25519_PUBLIC_KEY_LENGTH + MLKEM_PUBLIC_KEY_LENGTH
      ) {
        throw new Error('Bad public key');
      }
      const recipientX25519PublicKey = recipientPublicKey.subarray(
        0,
        X25519_PUBLIC_KEY_LENGTH,
      );
      const recipientMlkemPublicKey = recipientPublicKey.subarray(
        X25519_PUBLIC_KEY_LENGTH,
      );

      // X25519 half, with a fresh ephemeral key pair
      const ephemeralKeyPair = await generateKeyPair();
      const x25519SharedSecret = await getSharedSecret(
        ephemeralKeyPair.privateKey,
        recipientX25519PublicKey,
      );

      // ML-KEM-768 half
      const { cipherText: mlkemCiphertext, sharedSecret: mlkemSharedSecret } =
        ml_kem768.encapsulate(recipientMlkemPublicKey);

      const transcript = concatBytes(
        recipientX25519PublicKey,
        recipientMlkemPublicKey,
        ephemeralKeyPair.publicKey,
        mlkemCiphertext,
      );
      const key = await deriveHybridKey(
        x25519SharedSecret,
        mlkemSharedSecret,
        transcript,
      );

      const nonce = getRandomBytes(xsalsa20poly1305.nonceLength);
      const encryptedMessage = xsalsa20poly1305(key, nonce).encrypt(
        stringToBytes(data),
      );

      return {
        version: HYBRID_VERSION,
        nonce: bytesToBase64(nonce),
        ephemPublicKey: bytesToBase64(ephemeralKeyPair.publicKey),
        mlkemCiphertext: bytesToBase64(mlkemCiphertext),
        ciphertext: bytesToBase64(encryptedMessage),
      };
    }

    default:
      throw new Error('Encryption type/version not supported');
  }
}

/**
 * Encrypt a message in a way that obscures the message length.
 *
 * The message is padded to a multiple of 2048 before being encrypted so that the length of the
 * resulting encrypted message can't be used to guess the exact length of the original message.
 *
 * @param options - The encryption options.
 * @param options.publicKey - The public key of the message recipient.
 * @param options.data - The message data.
 * @param options.version - The type of encryption to use.
 * @returns The encrypted data.
 */
export async function encryptSafely({
  publicKey,
  data,
  version,
}: {
  publicKey: string;
  data: unknown;
  version: string;
}): Promise<EthEncryptedData> {
  if (isNullish(publicKey)) {
    throw new Error('Missing publicKey parameter');
  } else if (isNullish(data)) {
    throw new Error('Missing data parameter');
  } else if (isNullish(version)) {
    throw new Error('Missing version parameter');
  }

  if (typeof data === 'object' && data && 'toJSON' in data) {
    // remove toJSON attack vector
    // TODO, check all possible children
    throw new Error(
      'Cannot encrypt with toJSON property.  Please remove toJSON property',
    );
  }

  // add padding
  const dataWithPadding = {
    data,
    padding: '',
  };

  // calculate padding
  const ciphertextLength =
    Buffer.byteLength(JSON.stringify(dataWithPadding), 'utf-8') +
    xsalsa20poly1305.tagLength;
  const remainder = ciphertextLength % DEFAULT_PADDING_LENGTH;
  const padLength = remainder === 0 ? 0 : DEFAULT_PADDING_LENGTH - remainder;
  dataWithPadding.padding = '0'.repeat(padLength);

  const paddedMessage = JSON.stringify(dataWithPadding);
  return encrypt({ publicKey, data: paddedMessage, version });
}

/**
 * Decrypt a message.
 *
 * @param options - The decryption options.
 * @param options.encryptedData - The encrypted data.
 * @param options.privateKey - The private key to decrypt with.
 * @param options.mlkemPrivateKey - The ML-KEM-768 private key, base64 encoded, required for the hybrid version.
 * @returns The decrypted message.
 */
export async function decrypt({
  encryptedData,
  privateKey,
  mlkemPrivateKey,
}: {
  encryptedData: EthEncryptedData;
  privateKey: string;
  mlkemPrivateKey?: string;
}): Promise<string> {
  if (isNullish(encryptedData)) {
    throw new Error('Missing encryptedData parameter');
  } else if (isNullish(privateKey)) {
    throw new Error('Missing privateKey parameter');
  }

  switch (encryptedData.version) {
    case 'x25519-xsalsa20-poly1305': {
      const receiverPrivateKeyUint8Array = Buffer.from(privateKey, 'hex');

      // assemble decryption parameters
      const nonce = base64ToBytes(encryptedData.nonce);
      const ciphertext = base64ToBytes(encryptedData.ciphertext);
      const ephemPublicKey = base64ToBytes(encryptedData.ephemPublicKey);

      // decrypt
      const key = await deriveEncryptionKey(
        receiverPrivateKeyUint8Array,
        ephemPublicKey,
      );
      const cipher = xsalsa20poly1305(key, nonce);

      let decryptedMessage: Uint8Array;
      try {
        decryptedMessage = cipher.decrypt(ciphertext);
      } catch {
        throw new Error('Decryption failed.');
      }

      // return decrypted msg data
      try {
        return bytesToString(decryptedMessage);
      } catch (error) {
        if (error instanceof Error && error.message.length) {
          throw new Error(`Decryption failed: ${error.message}`);
        }
        throw new Error(`Decryption failed.`);
      }
    }

    case HYBRID_VERSION: {
      const mlkemCiphertextBase64 = encryptedData.mlkemCiphertext;
      if (mlkemCiphertextBase64 === undefined) {
        throw new Error('Missing mlkemCiphertext parameter');
      }
      if (mlkemPrivateKey === undefined) {
        throw new Error('Missing mlkemPrivateKey parameter');
      }
      const mlkemSecretKey = base64ToBytes(mlkemPrivateKey);
      if (mlkemSecretKey.length !== MLKEM_SECRET_KEY_LENGTH) {
        throw new Error('Bad mlkemPrivateKey');
      }

      const receiverPrivateKey = hexToBytes(`0x${privateKey}`);

      const nonce = base64ToBytes(encryptedData.nonce);
      const ciphertext = base64ToBytes(encryptedData.ciphertext);
      const ephemPublicKey = base64ToBytes(encryptedData.ephemPublicKey);
      const mlkemCiphertext = base64ToBytes(mlkemCiphertextBase64);

      const x25519SharedSecret = await getSharedSecret(
        receiverPrivateKey,
        ephemPublicKey,
      );
      const mlkemSharedSecret = ml_kem768.decapsulate(
        mlkemCiphertext,
        mlkemSecretKey,
      );

      const transcript = concatBytes(
        await getPublicKey(receiverPrivateKey),
        ml_kem768.getPublicKey(mlkemSecretKey),
        ephemPublicKey,
        mlkemCiphertext,
      );
      const key = await deriveHybridKey(
        x25519SharedSecret,
        mlkemSharedSecret,
        transcript,
      );

      let decryptedMessage: Uint8Array;
      try {
        decryptedMessage = xsalsa20poly1305(key, nonce).decrypt(ciphertext);
      } catch {
        throw new Error('Decryption failed.');
      }

      try {
        return bytesToString(decryptedMessage);
      } catch (error) {
        if (error instanceof Error && error.message.length) {
          throw new Error(`Decryption failed: ${error.message}`);
        }
        throw new Error(`Decryption failed.`);
      }
    }

    default:
      throw new Error('Encryption type/version not supported.');
  }
}

/**
 * Decrypt a message that has been encrypted using `encryptSafely`.
 *
 * @param options - The decryption options.
 * @param options.encryptedData - The encrypted data.
 * @param options.privateKey - The private key to decrypt with.
 * @param options.mlkemPrivateKey - The ML-KEM-768 private key, base64 encoded, required for the hybrid version.
 * @returns The decrypted message.
 */
export async function decryptSafely({
  encryptedData,
  privateKey,
  mlkemPrivateKey,
}: {
  encryptedData: EthEncryptedData;
  privateKey: string;
  mlkemPrivateKey?: string;
}): Promise<string> {
  if (isNullish(encryptedData)) {
    throw new Error('Missing encryptedData parameter');
  } else if (isNullish(privateKey)) {
    throw new Error('Missing privateKey parameter');
  }

  const dataWithPadding = JSON.parse(
    await decrypt({ encryptedData, privateKey, mlkemPrivateKey }),
  );
  return dataWithPadding.data;
}

/**
 * Get the encryption public key for the given key.
 *
 * @param privateKey - The private key to generate the encryption public key with.
 * @returns The encryption public key.
 */
export async function getEncryptionPublicKey(
  privateKey: string,
): Promise<string> {
  const privateKeyUint8Array = Buffer.from(privateKey, 'hex');
  const encryptionPublicKey = await getPublicKey(privateKeyUint8Array);
  return bytesToBase64(encryptionPublicKey);
}

/**
 * The encryption version that protects messages against a future quantum
 * computer by combining X25519 with ML-KEM-768.
 */
export const HYBRID_ENCRYPTION_VERSION = HYBRID_VERSION;

/**
 * Get the hybrid encryption public key. It joins the account X25519 public key
 * with an independent ML-KEM-768 public key from `generateMlKemEncryptionKeyPair`,
 * and is the public key to pass to `encrypt` with the hybrid version.
 *
 * @param privateKey - The account private key for the X25519 public key.
 * @param mlkemPublicKey - The ML-KEM-768 public key, base64 encoded.
 * @returns The hybrid encryption public key.
 */
export async function getHybridEncryptionPublicKey(
  privateKey: string,
  mlkemPublicKey: string,
): Promise<string> {
  const x25519PublicKey = await getPublicKey(hexToBytes(`0x${privateKey}`));
  const mlkemPublicKeyBytes = base64ToBytes(mlkemPublicKey);
  if (mlkemPublicKeyBytes.length !== MLKEM_PUBLIC_KEY_LENGTH) {
    throw new Error('Bad mlkemPublicKey');
  }
  return bytesToBase64(concatBytes(x25519PublicKey, mlkemPublicKeyBytes));
}
