import { PQKeyring } from '../pq-keyring/index.js';
import { createLeanSPHINCSAlgorithm } from './lean-sphincs-algorithm.js';

/** leanSPHINCS keyring type. */
export const LEAN_SPHINCS_KEYRING_TYPE = 'leanSPHINCS Keyring';

/** On-chain ID of leanSPHINCS, in the PQ account factory and DeleGator. */
const LEAN_SPHINCS_ALGORITHM_ID = 2;

/** Post-quantum keyring using leanSPHINCS. */
export class LeanSPHINCSKeyring extends PQKeyring {
  static type = LEAN_SPHINCS_KEYRING_TYPE;

  constructor({
    loadWasm,
  }: {
    /** Load the leanSPHINCS WebAssembly module or its bytes. */
    loadWasm: () => Promise<BufferSource | WebAssembly.Module>;
  }) {
    super({
      algorithm: createLeanSPHINCSAlgorithm(loadWasm),
      algorithmId: LEAN_SPHINCS_ALGORITHM_ID,
      type: LEAN_SPHINCS_KEYRING_TYPE,
    });
  }
}
