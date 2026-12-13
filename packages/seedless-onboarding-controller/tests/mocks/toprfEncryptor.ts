import type { KeyPair } from '@metamask/toprf-secure-backup';
import { gcm } from '@noble/ciphers/aes.js';
import { bytesToNumberBE, managedNonce } from '@noble/ciphers/utils.js';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { numberToBytesBE } from '@noble/curves/utils.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';

export class MockToprfEncryptorDecryptor {
  readonly #hkdfEncryptionKeyInfo = 'encryption-key';

  readonly #hkdfPasswordEncryptionKeyInfo = 'password-encryption-key';

  readonly #hkdfAuthKeyInfo = 'authentication-key';

  encrypt(key: Uint8Array, data: Uint8Array): string {
    const aes = managedNonce(gcm)(key);

    const cipherText = aes.encrypt(data);
    return Buffer.from(cipherText).toString('base64');
  }

  decrypt(key: Uint8Array, cipherText: Uint8Array): Uint8Array {
    const aes = managedNonce(gcm)(key);
    const rawData = aes.decrypt(cipherText);

    return rawData;
  }

  deriveEncKey(password: string): Uint8Array {
    const seed = sha256(new TextEncoder().encode(password));
    const key = hkdf(
      sha256,
      seed,
      undefined,
      new TextEncoder().encode(this.#hkdfEncryptionKeyInfo),
      32,
    );
    return key;
  }

  derivePwEncKey(password: string): Uint8Array {
    const seed = sha256(new TextEncoder().encode(password));
    const key = hkdf(
      sha256,
      seed,
      undefined,
      new TextEncoder().encode(this.#hkdfPasswordEncryptionKeyInfo),
      32,
    );
    return key;
  }

  deriveAuthKeyPair(password: string): KeyPair {
    const seed = sha256(new TextEncoder().encode(password));
    const k = hkdf(
      sha256,
      seed,
      undefined,
      new TextEncoder().encode(this.#hkdfAuthKeyInfo),
      32,
    ); // Derive 256 bit key.

    // Converting from bytes to scalar like this is OK because statistical
    // distance between U(2^256) % secp256k1.n and U(secp256k1.n) is negligible.
    const sk = bytesToNumberBE(k) % secp256k1.Point.Fn.ORDER;
    const pk = secp256k1.getPublicKey(numberToBytesBE(sk, 32), false);
    return { sk, pk };
  }
}
