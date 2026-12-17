export * from './assert.js';
export * from './base64.js';
export * from './caip-types.js';
export * from './checksum.js';
export * from './coercers.js';
export * from './collections.js';
export type * from './encryption-types.js';
export * from './hashing.js';
export {
  HexStruct,
  StrictHexStruct,
  HexAddressStruct,
  HexChecksumAddressStruct,
  isHexAddress,
  isHexChecksumAddress,
  isValidHexAddress,
  getChecksumAddress,
  isValidChecksumAddress,
} from './hex.js';
export * from './json.js';
export type * from './keyring.js';
export * from './logging.js';
export * from './misc.js';
export * from './mnemonic.js';
export type * from './opaque.js';
export * from './promise.js';
export * from './superstruct.js';
export * from './time.js';
export type * from './transaction-types.js';
export * from './versions.js';
export {
  toWei,
  fromWei,
  numberToString,
  getValueOfUnit,
  unitMap,
} from './unitsConversion.js';

// Deprecated type-only re-exports. The values for these helpers live in
// `@metamask/byte-utils` and `@metamask/type-utils`, and new code should
// import the types from there too. They are kept so that the type declarations
// of packages that still import them from `@metamask/utils` keep resolving.
export type {
  /** @deprecated Please use the equivalent symbol from `@metamask/byte-utils`. */
  Bytes,
  /** @deprecated Please use the equivalent symbol from `@metamask/byte-utils`. */
  Hex,
} from '@metamask/byte-utils';
export type {
  /** @deprecated Please use the equivalent symbol from `@metamask/type-utils`. */
  AssertionErrorConstructor,
  /** @deprecated Please use the equivalent symbol from `@metamask/type-utils`. */
  Json,
  /** @deprecated Please use the equivalent symbol from `@metamask/type-utils`. */
  Mutable,
  /** @deprecated Please use the equivalent symbol from `@metamask/type-utils`. */
  NonEmptyArray,
  /** @deprecated Please use the equivalent symbol from `@metamask/type-utils`. */
  PartialOrAbsent,
  /** @deprecated Please use the equivalent symbol from `@metamask/type-utils`. */
  PublicInterface,
  /** @deprecated Please use the equivalent symbol from `@metamask/type-utils`. */
  RuntimeObject,
  /** @deprecated Please use `RuntimeObject` from `@metamask/type-utils`. */
  RuntimeObject as PlainObject,
} from '@metamask/type-utils';
