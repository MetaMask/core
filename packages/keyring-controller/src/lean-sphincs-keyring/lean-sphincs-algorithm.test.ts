import { readFile } from 'node:fs/promises';
import { describe, expect, it, vi } from 'vitest';

import { createLeanSPHINCSAlgorithm } from './lean-sphincs-algorithm.js';

/**
 * Load the leanSPHINCS WebAssembly module fixture.
 *
 * @returns Module bytes.
 */
async function loadWasm(): Promise<Buffer> {
  return await readFile(
    new URL('../../tests/fixtures/lean-sphincs.wasm', import.meta.url),
  );
}

const LEAN_SPHINCS = createLeanSPHINCSAlgorithm(loadWasm);

describe('createLeanSPHINCSAlgorithm', () => {
  it('derives deterministic keys and 32-byte-message signatures', async () => {
    const seed = new Uint8Array(32).fill(5);
    const first = await LEAN_SPHINCS.keygen(seed);
    const second = await LEAN_SPHINCS.keygen(seed);

    expect(first.publicKey).toStrictEqual(second.publicKey);
    expect(first.secretKey).toStrictEqual(seed);
    expect(
      await LEAN_SPHINCS.sign(new Uint8Array(32).fill(6), first.secretKey),
    ).toHaveLength(7740);
  });

  it('rejects messages that are not 32 bytes', async () => {
    await expect(
      LEAN_SPHINCS.sign(new Uint8Array(31), new Uint8Array(32)),
    ).rejects.toThrow('leanSPHINCS signs 32-byte messages with a 32-byte key');
  });

  it('retries loading after a failure', async () => {
    const loadWasmMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('load failed'))
      .mockImplementation(loadWasm);
    const algorithm = createLeanSPHINCSAlgorithm(loadWasmMock);

    await expect(algorithm.keygen(new Uint8Array(32))).rejects.toThrow(
      'load failed',
    );
    expect((await algorithm.keygen(new Uint8Array(32))).publicKey).toHaveLength(
      32,
    );
  });
});
