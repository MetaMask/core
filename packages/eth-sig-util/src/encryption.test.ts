import { describe, expect, it } from 'vitest';

import {
  HYBRID_ENCRYPTION_VERSION,
  decrypt,
  decryptSafely,
  encrypt,
  encryptSafely,
  generateMlKemEncryptionKeyPair,
  getEncryptionPublicKey,
  getHybridEncryptionPublicKey,
} from './encryption.js';

describe('encryption', function () {
  const bob = {
    ethereumPrivateKey:
      '7e5374ec2ef0d91761a6e72fdf8f6ac665519bfdf6da0a2329cf0d804514b816',
    encryptionPrivateKey: 'flN07C7w2Rdhpucv349qxmVRm/322gojKc8NgEUUuBY=',
    encryptionPublicKey: 'C5YMNdqE4kLgxQhJO1MfuQcHP5hjVSXzamzd/TxlR0U=',
  };

  const secretMessage = 'My name is Satoshi Buterin';

  const encryptedData = {
    version: 'x25519-xsalsa20-poly1305',
    nonce: '1dvWO7uOnBnO7iNDJ9kO9pTasLuKNlej',
    ephemPublicKey: 'FBH1/pAEHOOW14Lu3FWkgV3qOEcuL78Zy+qW1RwzMXQ=',
    ciphertext: 'f8kBcl/NCyf3sybfbwAKk/np2Bzt9lRVkZejr6uh5FgnNlH/ic62DZzy',
  };

  it("getting bob's encryptionPublicKey", async function () {
    const result = await getEncryptionPublicKey(bob.ethereumPrivateKey);
    expect(result).toBe(bob.encryptionPublicKey);
  });

  // encryption test
  it("alice encrypts message with bob's encryptionPublicKey", async function () {
    const result = await encrypt({
      publicKey: bob.encryptionPublicKey,
      data: secretMessage,
      version: 'x25519-xsalsa20-poly1305',
    });

    expect(result.ciphertext).toHaveLength(56);
    expect(result.ephemPublicKey).toHaveLength(44);
    expect(result.nonce).toHaveLength(32);
    expect(result.version).toBe('x25519-xsalsa20-poly1305');
  });

  // safe encryption test
  it("alice encryptsSafely message with bob's encryptionPublicKey", async function () {
    const version = 'x25519-xsalsa20-poly1305';
    const result = await encryptSafely({
      publicKey: bob.encryptionPublicKey,
      data: secretMessage,
      version,
    });

    expect(result.ciphertext).toHaveLength(2732);
    expect(result.ephemPublicKey).toHaveLength(44);
    expect(result.nonce).toHaveLength(32);
    expect(result.version).toBe('x25519-xsalsa20-poly1305');
  });

  it('alice encryptsSafely a message too close to a padding boundary', async function () {
    const data = 'a'.repeat(2016);
    const result = await encryptSafely({
      publicKey: bob.encryptionPublicKey,
      data,
      version: 'x25519-xsalsa20-poly1305',
    });

    expect(result.ciphertext).toHaveLength(5464);
    expect(
      await decryptSafely({
        encryptedData: result,
        privateKey: bob.ethereumPrivateKey,
      }),
    ).toBe(data);
  });

  // safe decryption test
  it('bob decryptSafely message that Alice encryptSafely for him', async function () {
    const version = 'x25519-xsalsa20-poly1305';
    const result = await encryptSafely({
      publicKey: bob.encryptionPublicKey,
      data: secretMessage,
      version,
    });

    const plaintext = await decryptSafely({
      encryptedData: result,
      privateKey: bob.ethereumPrivateKey,
    });
    expect(plaintext).toBe(secretMessage);
  });

  // decryption test
  it('bob decrypts message that Alice sent to him', async function () {
    const result = await decrypt({
      encryptedData,
      privateKey: bob.ethereumPrivateKey,
    });
    expect(result).toBe(secretMessage);
  });

  it('decryption failed because version is wrong or missing', async function () {
    const badVersionData = {
      version: 'x256k1-aes256cbc',
      nonce: '1dvWO7uOnBnO7iNDJ9kO9pTasLuKNlej',
      ephemPublicKey: 'FBH1/pAEHOOW14Lu3FWkgV3qOEcuL78Zy+qW1RwzMXQ=',
      ciphertext: 'f8kBcl/NCyf3sybfbwAKk/np2Bzt9lRVkZejr6uh5FgnNlH/ic62DZzy',
    };

    await expect(
      decrypt({
        encryptedData: badVersionData,
        privateKey: bob.ethereumPrivateKey,
      }),
    ).rejects.toThrow('Encryption type/version not supported.');
  });

  it('decryption failed because nonce is wrong or missing', async function () {
    // encrypted data
    const badNonceData = {
      version: 'x25519-xsalsa20-poly1305',
      nonce: '',
      ephemPublicKey: 'FBH1/pAEHOOW14Lu3FWkgV3qOEcuL78Zy+qW1RwzMXQ=',
      ciphertext: 'f8kBcl/NCyf3sybfbwAKk/np2Bzt9lRVkZejr6uh5FgnNlH/ic62DZzy',
    };

    await expect(
      decrypt({
        encryptedData: badNonceData,
        privateKey: bob.ethereumPrivateKey,
      }),
    ).rejects.toThrow('Uint8Array expected of length 24, got length=0');
  });

  it('decryption failed because ephemPublicKey is wrong or missing', async function () {
    // encrypted data
    const badEphemData = {
      version: 'x25519-xsalsa20-poly1305',
      nonce: '1dvWO7uOnBnO7iNDJ9kO9pTasLuKNlej',
      ephemPublicKey: 'FFFF/pAEHOOW14Lu3FWkgV3qOEcuL78Zy+qW1RwzMXQ=',
      ciphertext: 'f8kBcl/NCyf3sybfbwAKk/np2Bzt9lRVkZejr6uh5FgnNlH/ic62DZzy',
    };

    await expect(
      decrypt({
        encryptedData: badEphemData,
        privateKey: bob.ethereumPrivateKey,
      }),
    ).rejects.toThrow('Decryption failed.');
  });

  it('decryption failed because cyphertext is wrong or missing', async function () {
    // encrypted data
    const badEphemData = {
      version: 'x25519-xsalsa20-poly1305',
      nonce: '1dvWO7uOnBnO7iNDJ9kO9pTasLuKNlej',
      ephemPublicKey: 'FBH1/pAEHOOW14Lu3FWkgV3qOEcuL78Zy+qW1RwzMXQ=',
      ciphertext: 'ffffff/NCyf3sybfbwAKk/np2Bzt9lRVkZejr6uh5FgnNlH/ic62DZzy',
    };

    await expect(
      decrypt({
        encryptedData: badEphemData,
        privateKey: bob.ethereumPrivateKey,
      }),
    ).rejects.toThrow('Decryption failed.');
  });

  describe('validation', function () {
    describe('encrypt', function () {
      it('should throw if passed null public key', async function () {
        await expect(
          encrypt({
            publicKey: null as any,
            data: secretMessage,
            version: 'x25519-xsalsa20-poly1305',
          }),
        ).rejects.toThrow('Missing publicKey parameter');
      });

      it('should throw if passed undefined public key', async function () {
        await expect(
          encrypt({
            publicKey: undefined as any,
            data: secretMessage,
            version: 'x25519-xsalsa20-poly1305',
          }),
        ).rejects.toThrow('Missing publicKey parameter');
      });

      it('should throw if passed null data', async function () {
        await expect(
          encrypt({
            publicKey: bob.encryptionPublicKey,
            data: null,
            version: 'x25519-xsalsa20-poly1305',
          }),
        ).rejects.toThrow('Missing data parameter');
      });

      it('should throw if passed undefined data', async function () {
        await expect(
          encrypt({
            publicKey: bob.encryptionPublicKey,
            data: undefined,
            version: 'x25519-xsalsa20-poly1305',
          }),
        ).rejects.toThrow('Missing data parameter');
      });

      it('should throw if passed null version', async function () {
        await expect(
          encrypt({
            publicKey: bob.encryptionPublicKey,
            data: secretMessage,
            version: null as any,
          }),
        ).rejects.toThrow('Missing version parameter');
      });

      it('should throw if passed undefined version', async function () {
        await expect(
          encrypt({
            publicKey: bob.encryptionPublicKey,
            data: secretMessage,
            version: undefined as any,
          }),
        ).rejects.toThrow('Missing version parameter');
      });
    });

    describe('encryptSafely', function () {
      it('should throw if passed null public key', async function () {
        await expect(
          encryptSafely({
            publicKey: null as any,
            data: secretMessage,
            version: 'x25519-xsalsa20-poly1305',
          }),
        ).rejects.toThrow('Missing publicKey parameter');
      });

      it('should throw if passed undefined public key', async function () {
        await expect(
          encryptSafely({
            publicKey: undefined as any,
            data: secretMessage,
            version: 'x25519-xsalsa20-poly1305',
          }),
        ).rejects.toThrow('Missing publicKey parameter');
      });

      it('should throw if passed null data', async function () {
        await expect(
          encryptSafely({
            publicKey: bob.encryptionPublicKey,
            data: null,
            version: 'x25519-xsalsa20-poly1305',
          }),
        ).rejects.toThrow('Missing data parameter');
      });

      it('should throw if passed undefined data', async function () {
        await expect(
          encryptSafely({
            publicKey: bob.encryptionPublicKey,
            data: undefined,
            version: 'x25519-xsalsa20-poly1305',
          }),
        ).rejects.toThrow('Missing data parameter');
      });

      it('should throw if passed null version', async function () {
        await expect(
          encryptSafely({
            publicKey: bob.encryptionPublicKey,
            data: secretMessage,
            version: null as any,
          }),
        ).rejects.toThrow('Missing version parameter');
      });

      it('should throw if passed undefined version', async function () {
        await expect(
          encryptSafely({
            publicKey: bob.encryptionPublicKey,
            data: secretMessage,
            version: undefined as any,
          }),
        ).rejects.toThrow('Missing version parameter');
      });
    });

    describe('decrypt', function () {
      it('should throw if passed null encrypted data', async function () {
        await expect(
          decrypt({
            encryptedData: null as any,
            privateKey: bob.ethereumPrivateKey,
          }),
        ).rejects.toThrow('Missing encryptedData parameter');
      });

      it('should throw if passed undefined encrypted data', async function () {
        await expect(
          decrypt({
            encryptedData: undefined as any,
            privateKey: bob.ethereumPrivateKey,
          }),
        ).rejects.toThrow('Missing encryptedData parameter');
      });

      it('should throw if passed null private key', async function () {
        await expect(
          decrypt({
            encryptedData,
            privateKey: null as any,
          }),
        ).rejects.toThrow('Missing privateKey parameter');
      });

      it('should throw if passed undefined private key', async function () {
        await expect(
          decrypt({
            encryptedData,
            privateKey: undefined as any,
          }),
        ).rejects.toThrow('Missing privateKey parameter');
      });
    });

    describe('decryptSafely', function () {
      it('should throw if passed null encrypted data', async function () {
        await expect(
          decryptSafely({
            encryptedData: null as any,
            privateKey: bob.ethereumPrivateKey,
          }),
        ).rejects.toThrow('Missing encryptedData parameter');
      });

      it('should throw if passed undefined encrypted data', async function () {
        await expect(
          decryptSafely({
            encryptedData: undefined as any,
            privateKey: bob.ethereumPrivateKey,
          }),
        ).rejects.toThrow('Missing encryptedData parameter');
      });

      it('should throw if passed null private key', async function () {
        await expect(
          decryptSafely({
            encryptedData,
            privateKey: null as any,
          }),
        ).rejects.toThrow('Missing privateKey parameter');
      });

      it('should throw if passed undefined private key', async function () {
        await expect(
          decryptSafely({
            encryptedData,
            privateKey: undefined as any,
          }),
        ).rejects.toThrow('Missing privateKey parameter');
      });
    });
  });
});

describe('hybrid encryption (x25519 + ML-KEM-768)', function () {
  const bob = {
    ethereumPrivateKey:
      '7e5374ec2ef0d91761a6e72fdf8f6ac665519bfdf6da0a2329cf0d804514b816',
  };
  const alice = {
    ethereumPrivateKey:
      'c6f9a7b2e4d8135a0f21ee3c9b5d7408a16c2d9e4f0b7a3185c6d2f9e0a4b7c3',
  };

  const secretMessage = 'My name is Satoshi Buterin';

  it('generates an independent ML-KEM key pair', function () {
    const first = generateMlKemEncryptionKeyPair();
    const second = generateMlKemEncryptionKeyPair();
    expect(first.privateKey).not.toBe(second.privateKey);
    expect(Buffer.from(first.publicKey, 'base64')).toHaveLength(1184);
    expect(Buffer.from(first.privateKey, 'base64')).toHaveLength(2400);
  });

  it('encrypts and decrypts a message end to end', async function () {
    const mlkem = generateMlKemEncryptionKeyPair();
    const publicKey = await getHybridEncryptionPublicKey(
      bob.ethereumPrivateKey,
      mlkem.publicKey,
    );
    const encrypted = await encrypt({
      publicKey,
      data: secretMessage,
      version: HYBRID_ENCRYPTION_VERSION,
    });

    expect(encrypted.version).toBe(HYBRID_ENCRYPTION_VERSION);
    expect(
      Buffer.from(encrypted.mlkemCiphertext as string, 'base64'),
    ).toHaveLength(1088);

    const decrypted = await decrypt({
      encryptedData: encrypted,
      privateKey: bob.ethereumPrivateKey,
      mlkemPrivateKey: mlkem.privateKey,
    });
    expect(decrypted).toBe(secretMessage);
  });

  it('produces a different ciphertext each time', async function () {
    const mlkem = generateMlKemEncryptionKeyPair();
    const publicKey = await getHybridEncryptionPublicKey(
      bob.ethereumPrivateKey,
      mlkem.publicKey,
    );
    const first = await encrypt({
      publicKey,
      data: secretMessage,
      version: HYBRID_ENCRYPTION_VERSION,
    });
    const second = await encrypt({
      publicKey,
      data: secretMessage,
      version: HYBRID_ENCRYPTION_VERSION,
    });
    expect(first.ciphertext).not.toBe(second.ciphertext);
    expect(first.mlkemCiphertext).not.toBe(second.mlkemCiphertext);
  });

  it('round trips through encryptSafely and decryptSafely', async function () {
    const mlkem = generateMlKemEncryptionKeyPair();
    const publicKey = await getHybridEncryptionPublicKey(
      bob.ethereumPrivateKey,
      mlkem.publicKey,
    );
    const encrypted = await encryptSafely({
      publicKey,
      data: { message: secretMessage },
      version: HYBRID_ENCRYPTION_VERSION,
    });
    const decrypted = await decryptSafely({
      encryptedData: encrypted,
      privateKey: bob.ethereumPrivateKey,
      mlkemPrivateKey: mlkem.privateKey,
    });
    expect(decrypted).toStrictEqual({ message: secretMessage });
  });

  it('stays secret from an attacker who has only the account key', async function () {
    // A quantum attacker can recover the account key from its public point, but
    // not the independent ML-KEM key. Holding the account key alone, even with a
    // different ML-KEM key, must not decrypt the message.
    const mlkem = generateMlKemEncryptionKeyPair();
    const publicKey = await getHybridEncryptionPublicKey(
      bob.ethereumPrivateKey,
      mlkem.publicKey,
    );
    const encrypted = await encrypt({
      publicKey,
      data: secretMessage,
      version: HYBRID_ENCRYPTION_VERSION,
    });
    const attackerMlkem = generateMlKemEncryptionKeyPair();
    await expect(
      decrypt({
        encryptedData: encrypted,
        privateKey: bob.ethereumPrivateKey,
        mlkemPrivateKey: attackerMlkem.privateKey,
      }),
    ).rejects.toThrow('Decryption failed.');
  });

  it('cannot be decrypted with a different account key', async function () {
    const mlkem = generateMlKemEncryptionKeyPair();
    const publicKey = await getHybridEncryptionPublicKey(
      bob.ethereumPrivateKey,
      mlkem.publicKey,
    );
    const encrypted = await encrypt({
      publicKey,
      data: secretMessage,
      version: HYBRID_ENCRYPTION_VERSION,
    });
    await expect(
      decrypt({
        encryptedData: encrypted,
        privateKey: alice.ethereumPrivateKey,
        mlkemPrivateKey: mlkem.privateKey,
      }),
    ).rejects.toThrow('Decryption failed.');
  });

  it('fails when the ciphertext is tampered with', async function () {
    const mlkem = generateMlKemEncryptionKeyPair();
    const publicKey = await getHybridEncryptionPublicKey(
      bob.ethereumPrivateKey,
      mlkem.publicKey,
    );
    const encrypted = await encrypt({
      publicKey,
      data: secretMessage,
      version: HYBRID_ENCRYPTION_VERSION,
    });
    const bytes = Buffer.from(encrypted.ciphertext, 'base64');
    bytes[0] = (bytes[0] + 1) % 256;
    await expect(
      decrypt({
        encryptedData: { ...encrypted, ciphertext: bytes.toString('base64') },
        privateKey: bob.ethereumPrivateKey,
        mlkemPrivateKey: mlkem.privateKey,
      }),
    ).rejects.toThrow('Decryption failed.');
  });

  it('fails when the ML-KEM ciphertext is tampered with', async function () {
    const mlkem = generateMlKemEncryptionKeyPair();
    const publicKey = await getHybridEncryptionPublicKey(
      bob.ethereumPrivateKey,
      mlkem.publicKey,
    );
    const encrypted = await encrypt({
      publicKey,
      data: secretMessage,
      version: HYBRID_ENCRYPTION_VERSION,
    });
    const bytes = Buffer.from(encrypted.mlkemCiphertext as string, 'base64');
    bytes[0] = (bytes[0] + 1) % 256;
    await expect(
      decrypt({
        encryptedData: {
          ...encrypted,
          mlkemCiphertext: bytes.toString('base64'),
        },
        privateKey: bob.ethereumPrivateKey,
        mlkemPrivateKey: mlkem.privateKey,
      }),
    ).rejects.toThrow('Decryption failed.');
  });

  it('throws when the ML-KEM ciphertext is missing', async function () {
    const mlkem = generateMlKemEncryptionKeyPair();
    const publicKey = await getHybridEncryptionPublicKey(
      bob.ethereumPrivateKey,
      mlkem.publicKey,
    );
    const encrypted = await encrypt({
      publicKey,
      data: secretMessage,
      version: HYBRID_ENCRYPTION_VERSION,
    });
    const { mlkemCiphertext: _removed, ...withoutMlkem } = encrypted;
    await expect(
      decrypt({
        encryptedData: withoutMlkem,
        privateKey: bob.ethereumPrivateKey,
        mlkemPrivateKey: mlkem.privateKey,
      }),
    ).rejects.toThrow('Missing mlkemCiphertext parameter');
  });

  it('throws when the ML-KEM private key is missing', async function () {
    const mlkem = generateMlKemEncryptionKeyPair();
    const publicKey = await getHybridEncryptionPublicKey(
      bob.ethereumPrivateKey,
      mlkem.publicKey,
    );
    const encrypted = await encrypt({
      publicKey,
      data: secretMessage,
      version: HYBRID_ENCRYPTION_VERSION,
    });
    await expect(
      decrypt({
        encryptedData: encrypted,
        privateKey: bob.ethereumPrivateKey,
      }),
    ).rejects.toThrow('Missing mlkemPrivateKey parameter');
  });

  it('throws on an ML-KEM private key of the wrong length', async function () {
    const mlkem = generateMlKemEncryptionKeyPair();
    const publicKey = await getHybridEncryptionPublicKey(
      bob.ethereumPrivateKey,
      mlkem.publicKey,
    );
    const encrypted = await encrypt({
      publicKey,
      data: secretMessage,
      version: HYBRID_ENCRYPTION_VERSION,
    });
    await expect(
      decrypt({
        encryptedData: encrypted,
        privateKey: bob.ethereumPrivateKey,
        mlkemPrivateKey: Buffer.from(new Uint8Array(100)).toString('base64'),
      }),
    ).rejects.toThrow('Bad mlkemPrivateKey');
  });

  it('throws on a hybrid public key of the wrong length', async function () {
    await expect(
      encrypt({
        publicKey: Buffer.from(new Uint8Array(100)).toString('base64'),
        data: secretMessage,
        version: HYBRID_ENCRYPTION_VERSION,
      }),
    ).rejects.toThrow('Bad public key');
  });

  it('throws on an ML-KEM public key of the wrong length', async function () {
    await expect(
      getHybridEncryptionPublicKey(
        bob.ethereumPrivateKey,
        Buffer.from(new Uint8Array(100)).toString('base64'),
      ),
    ).rejects.toThrow('Bad mlkemPublicKey');
  });

  it('throws when the data is not a string', async function () {
    const mlkem = generateMlKemEncryptionKeyPair();
    const publicKey = await getHybridEncryptionPublicKey(
      bob.ethereumPrivateKey,
      mlkem.publicKey,
    );
    await expect(
      encrypt({
        publicKey,
        data: { not: 'a string' },
        version: HYBRID_ENCRYPTION_VERSION,
      }),
    ).rejects.toThrow('Message data must be given as a string');
  });
});
