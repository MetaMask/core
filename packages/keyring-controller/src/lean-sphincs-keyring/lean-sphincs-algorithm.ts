import type { PQSignatureAlgorithm } from '../pq-keyring/index.js';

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

/** leanSPHINCS algorithm name. */
export const LEAN_SPHINCS_NAME = 'leanSPHINCS';

/**
 * leanSPHINCS with a 2^30 signature lifetime, as built from leanVM commit
 * `283686575c4e`, which fixes its parameter set and key generation.
 */
const LEAN_SPHINCS_KEY_TYPE = 'leanSPHINCS-L30-leanVM-283686575c4e';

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
    keyType: LEAN_SPHINCS_KEY_TYPE,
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
