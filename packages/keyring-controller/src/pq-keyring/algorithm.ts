import { ml_dsa44 as mlDsa44 } from '@noble/post-quantum/ml-dsa.js';

/** Post-quantum signature algorithm used by the keyring. */
export type PQSignatureAlgorithm = {
  /**
   * Generate a key pair deterministically from a 32-byte seed.
   *
   * @param seed - 32-byte seed.
   * @returns Key pair.
   */
  keygen: (seed: Uint8Array) => PQKeyPair | Promise<PQKeyPair>;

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

/** Raw exports of the leanSPHINCS WebAssembly module. */
type LeanSPHINCSExports = {
  alloc: (length: number) => number;
  dealloc: (pointer: number, length: number) => void;
  keygen: (seed: number, out: number) => void;
  memory: WebAssembly.Memory;
  public_key_size: () => number;
  sign: (seed: number, message: number, out: number) => void;
  signature_size: () => number;
};

/** ML-DSA-44 algorithm name. */
export const ML_DSA_44_NAME = 'ML-DSA-44';

/** leanSPHINCS algorithm name. */
export const LEAN_SPHINCS_NAME = 'leanSPHINCS';

/** ML-DSA-44 (NIST FIPS 204, security category 2). */
export const ML_DSA_44: PQSignatureAlgorithm = {
  keygen: (seed) => mlDsa44.keygen(seed),
  name: ML_DSA_44_NAME,
  sign: (message, secretKey) => mlDsa44.sign(message, secretKey),
};

/**
 * Create the leanSPHINCS algorithm (hash-based, stateless), backed by its
 * WebAssembly module, which is loaded on first use. Its secret key is the
 * 32-byte seed, and it signs 32-byte messages.
 *
 * @param loadWasm - Load the leanSPHINCS WebAssembly module or its bytes.
 * @returns leanSPHINCS algorithm.
 */
export function createLeanSPHINCSAlgorithm(
  loadWasm: () => Promise<BufferSource | WebAssembly.Module>,
): PQSignatureAlgorithm {
  let exportsPromise: Promise<LeanSPHINCSExports> | undefined;

  const getExports = async (): Promise<LeanSPHINCSExports> => {
    exportsPromise ??= (async (): Promise<LeanSPHINCSExports> => {
      const source = await loadWasm();
      const instance =
        source instanceof WebAssembly.Module
          ? await WebAssembly.instantiate(source)
          : (await WebAssembly.instantiate(source)).instance;
      return instance.exports as unknown as LeanSPHINCSExports;
    })();

    try {
      return await exportsPromise;
    } catch (error) {
      exportsPromise = undefined;
      throw error;
    }
  };

  const call = async (
    inputs: Uint8Array[],
    outputSize: (wasm: LeanSPHINCSExports) => number,
    run: (wasm: LeanSPHINCSExports, pointers: number[], out: number) => void,
  ): Promise<Uint8Array> => {
    const wasm = await getExports();
    const size = outputSize(wasm);
    const pointers = inputs.map((input) => {
      const pointer = wasm.alloc(input.length);
      new Uint8Array(wasm.memory.buffer, pointer, input.length).set(input);
      return pointer;
    });
    const out = wasm.alloc(size);

    try {
      run(wasm, pointers, out);
      return new Uint8Array(wasm.memory.buffer, out, size).slice();
    } finally {
      pointers.forEach((pointer, i) => wasm.dealloc(pointer, inputs[i].length));
      wasm.dealloc(out, size);
    }
  };

  return {
    keygen: async (seed) => ({
      publicKey: await call(
        [seed],
        (wasm) => wasm.public_key_size(),
        (wasm, [seedPointer], out) => wasm.keygen(seedPointer, out),
      ),
      secretKey: seed.slice(),
    }),
    name: LEAN_SPHINCS_NAME,
    sign: async (message, secretKey) => {
      if (message.length !== 32 || secretKey.length !== 32) {
        throw new Error(
          'leanSPHINCS signs 32-byte messages with a 32-byte key',
        );
      }

      return await call(
        [secretKey, message],
        (wasm) => wasm.signature_size(),
        (wasm, [seedPointer, messagePointer], out) =>
          wasm.sign(seedPointer, messagePointer, out),
      );
    },
  };
}

/**
 * Get an algorithm by name.
 *
 * @param algorithms - Supported algorithms.
 * @param name - Algorithm name.
 * @returns The algorithm.
 * @throws If the algorithm is unsupported.
 */
export function getPQSignatureAlgorithm(
  algorithms: PQSignatureAlgorithm[],
  name: string,
): PQSignatureAlgorithm {
  const algorithm = algorithms.find((candidate) => candidate.name === name);

  if (!algorithm) {
    throw new Error(`Unsupported post-quantum signature algorithm: ${name}`);
  }

  return algorithm;
}
