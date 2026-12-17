/**
 * Experimental smart contract account support: everything specific to the PQ
 * Lean DeleGator and the contracts around it, such as their addresses, ABIs,
 * storage, typed data, frame layouts, sender authorizations and signature
 * formats. Other code uses the account only through this module.
 */
export { getSetSignersHash } from './abi.js';
export {
  getPQAccountAddress,
  getPQAccountDeployParams,
  getPQKeyringTypes,
  getPQRegistrationParams,
  getPQTypedMessageSigningRequest,
} from './actions.js';
export type { PQTypedMessageSigningRequest } from './actions.js';
export type { PQSigner } from './abi.js';
export {
  getPQScaChain,
  getPQSignerVerifier,
  getPQSignerVerifierKeyringType,
} from './config.js';
export type { PQScaChain } from './config.js';
export {
  cropDelegationProofs,
  getDelegationProofFrames,
  getPQDelegationSignature,
  getPQDelegationSignaturePrefix,
} from './delegation.js';
export type { DelegationProof } from './delegation.js';
export {
  getECDSAFrameAccount,
  getPQDelegatedFrameAccount,
  getPQFrameAccount,
  getPQFrameRegistration,
  isPQFrameRegistration,
} from './frame-accounts.js';
export { getPQRegistration, getPQRegistrationInfo } from './registration.js';
export type { PQRegistration } from './registration.js';
export { getPQSenderAuth, getPQSenderAuthLength } from './sender-auth.js';
export {
  getDelegationTarget,
  getPQDelegatorAddress,
  getPQEOASigner,
  getPQSupportedKeyringTypes,
  isPQDelegator,
} from './signers.js';
export type { PQCall, PQEOASigner, PQGetCode } from './signers.js';
export {
  isPQKeyManagementTransaction,
  isPQKeyManagementTypedData,
} from './validation.js';
