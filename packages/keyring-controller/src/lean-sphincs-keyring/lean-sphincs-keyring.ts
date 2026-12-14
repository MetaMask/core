import { PQKeyring } from '../pq-keyring/index.js';
import { createLeanSPHINCSAlgorithm } from './lean-sphincs-algorithm.js';

/** leanSPHINCS keyring type. */
export const LEAN_SPHINCS_KEYRING_TYPE = 'leanSPHINCS Keyring';

/** EIP-8130 Keystore authenticator of leanSPHINCS keys. */
const LEAN_SPHINCS_AUTHENTICATOR = '0xC4A8Ca7Cd1cbF6252A9750D4A6697817cD7cbEb3';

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
