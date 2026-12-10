import { PQKeyring } from '../pq-keyring/index.js';
import { LEAN_SPHINCS } from './lean-sphincs-algorithm.js';

/** leanSPHINCS keyring type. */
export const LEAN_SPHINCS_KEYRING_TYPE = 'leanSPHINCS Keyring';

/** EIP-8130 Keystore authenticator of leanSPHINCS keys. */
const LEAN_SPHINCS_AUTHENTICATOR = '0x918df38365496d7f930650869494eDC5594771b7';

/** Post-quantum keyring using leanSPHINCS. */
export class LeanSPHINCSKeyring extends PQKeyring {
  static type = LEAN_SPHINCS_KEYRING_TYPE;

  constructor() {
    super({
      algorithm: LEAN_SPHINCS,
      authenticator: LEAN_SPHINCS_AUTHENTICATOR,
      type: LEAN_SPHINCS_KEYRING_TYPE,
    });
  }
}
