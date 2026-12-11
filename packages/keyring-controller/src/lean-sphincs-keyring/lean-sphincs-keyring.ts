import { PQKeyring } from '../pq-keyring/index.js';
import { createLeanSPHINCSAlgorithm } from './lean-sphincs-algorithm.js';

/** leanSPHINCS keyring type. */
export const LEAN_SPHINCS_KEYRING_TYPE = 'leanSPHINCS Keyring';

/** EIP-8130 Keystore authenticator of leanSPHINCS keys. */
const LEAN_SPHINCS_AUTHENTICATOR = '0x5F18CFd4F8B334e606a4D537D91aA2631Aa7eC0f';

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
      authenticator: LEAN_SPHINCS_AUTHENTICATOR,
      type: LEAN_SPHINCS_KEYRING_TYPE,
    });
  }
}
