import type { PQKeyringHooks } from '../pq-keyring/index.js';
import { PQKeyring } from '../pq-keyring/index.js';
import { createLeanSPHINCSAlgorithm } from './lean-sphincs-algorithm.js';

/** leanSPHINCS keyring type. */
export const LEAN_SPHINCS_KEYRING_TYPE = 'leanSPHINCS Keyring';

/** Post-quantum keyring using leanSPHINCS. */
export class LeanSPHINCSKeyring extends PQKeyring {
  static type = LEAN_SPHINCS_KEYRING_TYPE;

  constructor({
    getAddress,
    loadWasm,
  }: PQKeyringHooks & {
    /** Load the leanSPHINCS WebAssembly module or its bytes. */
    loadWasm: () => Promise<BufferSource | WebAssembly.Module>;
  }) {
    super({
      algorithm: createLeanSPHINCSAlgorithm(loadWasm),
      getAddress,
      type: LEAN_SPHINCS_KEYRING_TYPE,
    });
  }
}
