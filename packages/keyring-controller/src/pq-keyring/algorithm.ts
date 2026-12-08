/** Post-quantum signature algorithm used by the keyring. */
export type PQSignatureAlgorithm = {
  /**
   * Generate a key pair deterministically from a 32-byte seed.
   *
   * @param seed - 32-byte seed.
   * @returns Key pair.
   */
  keygen: (seed: Uint8Array) => PQKeyPair | Promise<PQKeyPair>;

  /**
   * Name of the algorithm, parameter set and key generation in ERC-8499 key
   * types. Must change whenever the map from seed to public key changes.
   */
  keyType: string;

  /** Algorithm name, e.g. `ML-DSA-44`, identifying it across controllers. */
  name: string;

  /**
   * Sign a message.
   *
   * @param message - Message bytes.
   * @param secretKey - Secret key.
   * @returns Signature bytes.
   */
  sign: (
    message: Uint8Array,
    secretKey: Uint8Array,
  ) => Uint8Array | Promise<Uint8Array>;
};

/** Post-quantum key pair. */
export type PQKeyPair = {
  publicKey: Uint8Array;
  secretKey: Uint8Array;
};
