import type { SIWEMessage } from '@metamask/controller-utils';
import type { DecodedPermission } from '@metamask/gator-permissions-controller';
import type { SignTypedDataVersion } from '@metamask/keyring-controller';
import type { Hex, Json } from '@metamask/utils';

/**
 * Supported signature methods.
 */
export enum EthMethod {
  PersonalSign = 'personal_sign',
  SignTransaction = 'eth_signTransaction',
  SignTypedDataV1 = 'eth_signTypedData_v1',
  SignTypedDataV3 = 'eth_signTypedData_v3',
  SignTypedDataV4 = 'eth_signTypedData_v4',
}

/** Different decoding data state change types */
export enum DecodingDataChangeType {
  Receive = 'RECEIVE',
  Transfer = 'TRANSFER',
  Approve = 'APPROVE',
  Revoke = 'REVOKE_APPROVE',
  Bidding = 'BIDDING',
  Listing = 'LISTING',
}

/** Original client request that triggered the signature request. */
export type OriginalRequest = {
  /** Unique ID to identify the client request. */
  id?: number | string;

  /** Method of signature request */
  method?: string;

  /** ID of the network client associated with the request. */
  networkClientId?: string;

  /** Source of the client request. */
  origin?: string;

  /** Parameters in signature request */
  params: string[];

  /** Response following a security scan of the request. */
  securityAlertResponse?: Record<string, Json>;
};

/** Options for signing typed data. */
export type TypedSigningOptions = {
  /** Whether to automatically convert JSON string data to an object. */
  parseJsonData: boolean;
};

/** The message parameters that were requested to be signed. */
export type MessageParams = {
  /** Whether to delay marking the request as signed until a signature is provided via `setDeferredSignSuccess`. */
  deferSetAsSigned?: boolean;

  /** Ethereum address to sign with. */
  from: string;

  /** ID of the associated signature request. */
  metamaskId?: string;

  /**
   * Source of the request.
   * Such as a hostname of a dApp.
   */
  origin?: string;

  /**
   * ID of the request that triggered this signature request.
   */
  requestId?: number;
};

export type StateSIWEMessage = Omit<SIWEMessage, 'parsedMessage'> & {
  parsedMessage: Omit<SIWEMessage['parsedMessage'], 'constructor'>;
};

/** Personal message parameters that were requested to be signed. */
export type MessageParamsPersonal = MessageParams & {
  /** Hexadecimal data to sign. */
  data: string;

  /** Sign-In With Ethereum data extracted from the data. */
  siwe?: StateSIWEMessage;
};

/** Typed data used in the signTypedData request. */
export type MessageParamsTypedData = {
  types: Record<string, Json>;
  domain: Record<string, Json>;
  primaryType: string;
  message: Json;
};

/** Metadata use in the signTypedData request when handling EIP-7715 execution permission requests */
export type ExecutionPermissionMetadata = {
  origin: string;
  justification: string;
};

/** Typed data use in the signTypedData request when handling EIP-7715 execution permission requests */
export type MessageParamsTypedDataWithMetadata = MessageParamsTypedData & {
  metadata: ExecutionPermissionMetadata;
};

/** Typed message parameters that were requested to be signed. */
export type MessageParamsTyped = MessageParams & {
  /** Structured data to sign. */
  data: Record<string, Json>[] | string | MessageParamsTypedData;
  /** Version of the signTypedData request. */
  version?: string;
};

/** Information about a single state change returned by decoding api. */
/**
 * Whether typed data requested by a dApp must be rejected, such as data
 * managing the keys of the signing account.
 */
export type TypedMessageBlockedHook = (request: {
  /** Typed data. */
  data: unknown;

  /** Signing account. */
  from: string;
}) => boolean;

/**
 * How a typed message is signed when the signing account doesn't sign typed
 * data directly, such as a smart contract account whose key signs a hash
 * derived from the EIP-712 hash.
 */
export type TypedMessageSigningRequest = {
  /** Hash for the key to sign. */
  hash: Hex;

  /** Type of the keyring holding the key. */
  keyringType: string;

  /** Prefix of the typed message signature, before the key's signature. */
  signaturePrefix: Hex;
};

/**
 * Get how a typed message is signed, from its EIP-712 hash, or undefined to
 * sign the typed data with the account's keyring.
 */
export type TypedMessageSigningRequestHook = (request: {
  /** Signing account. */
  from: Hex;

  /** EIP-712 hash of the typed data. */
  hash: Hex;

  /** ID of the network client of the chain. */
  networkClientId: string;
}) => Promise<TypedMessageSigningRequest | undefined>;

export type DecodingDataStateChange = {
  assetType: string;
  changeType: (typeof DecodingDataChangeType)[keyof typeof DecodingDataChangeType];
  address: string;
  amount: string;
  contractAddress: string;
  tokenID?: string;
};

/** Array of the various state changes returned by decoding api. */
export type DecodingDataStateChanges = DecodingDataStateChange[];

/** Error details for unfulfilled the decoding request. */
export type DecodingDataError = {
  message: string;
  type: string;
};

/** Decoding data about typed sign V4 signature request. */
export type DecodingData = {
  stateChanges: DecodingDataStateChanges | null;
  error?: DecodingDataError;
};

type SignatureRequestBase = {
  /** ID of the associated chain. */
  chainId: Hex;

  /** Response from message decoding api. */
  decodingData?: DecodingData;

  /** Whether decoding is in progress. */
  decodingLoading?: boolean;

  /** Decoded permission for the request if the signature is for an EIP-7715 execution permission. */
  decodedPermission?: DecodedPermission;

  /** Error message that occurred during the signing. */
  error?: string;

  /** Unique ID to identify this request. */
  id: string;

  /** Custom metadata stored with the request. */
  metadata?: Json;

  /** ID of the associated network client. */
  networkClientId: string;

  /** Signature hash resulting from the request. */
  rawSig?: string;

  /** Response following a security scan of the request. */
  securityAlertResponse?: Record<string, Json>;

  /** Options used for signing. */
  signingOptions?: TypedSigningOptions;

  /** Current status of the request. */
  status: string;

  /** Time the request was created. */
  time: number;

  /** Version of the signTypedData request. */
  version?: SignTypedDataVersion;
};

/** Legacy messages stored in the state. */
export type LegacyStateMessage = SignatureRequestBase & {
  /** Message parameters that were requested to be signed. */
  msgParams: MessageParamsPersonal | MessageParamsTyped;

  /** Type of the signature request. */
  type: string;
};

/** Metadata concerning a request to sign data. */
export type SignatureRequest = SignatureRequestBase &
  (
    | {
        messageParams: MessageParamsPersonal;
        type: SignatureRequestType.PersonalSign;
      }
    | {
        messageParams: MessageParamsTyped;
        type: SignatureRequestType.TypedSign;
      }
  );

/** Status of a signature request. */
export enum SignatureRequestStatus {
  Unapproved = 'unapproved',
  Approved = 'approved',
  Rejected = 'rejected',
  InProgress = 'inProgress',
  Signed = 'signed',
  Errored = 'errored',
}

/** Type of supported signature requests. */
export enum SignatureRequestType {
  PersonalSign = 'personal_sign',
  TypedSign = 'eth_signTypedData',
}
