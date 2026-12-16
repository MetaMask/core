/**
 * Helpers that moved out of `@metamask/utils`. They are only still re-exported
 * from `@metamask/utils` and `@metamask/utils/node` for backwards
 * compatibility, so new imports of them from there are restricted.
 */
const MOVED_HELPERS = [
  {
    packageName: '@metamask/byte-utils',
    importNames: [
      'Bytes',
      'HEX_REGEX',
      'Hex',
      'STRICT_HEX_REGEX',
      'add0x',
      'areUint8ArraysEqual',
      'assertIsBytes',
      'assertIsHexString',
      'assertIsStrictHexString',
      'base64ToBytes',
      'bigIntToBytes',
      'bigIntToHex',
      'bytesToBase64',
      'bytesToBigInt',
      'bytesToHex',
      'bytesToNumber',
      'bytesToSignedBigInt',
      'bytesToString',
      'concatBytes',
      'createDataView',
      'hexToBigInt',
      'hexToBytes',
      'hexToNumber',
      'isBytes',
      'isHexString',
      'isStrictHexString',
      'numberToBytes',
      'numberToHex',
      'remove0x',
      'signedBigIntToBytes',
      'stringToBytes',
      'valueToBytes',
    ],
  },
  {
    packageName: '@metamask/error-utils',
    importNames: [
      'ensureError',
      'getErrorMessage',
      'isErrorWithCode',
      'isErrorWithMessage',
      'isErrorWithStack',
      'wrapError',
    ],
  },
  {
    packageName: '@metamask/type-utils',
    importNames: [
      'AssertionError',
      'AssertionErrorConstructor',
      'Json',
      'Mutable',
      'NonEmptyArray',
      'PartialOrAbsent',
      'PublicInterface',
      'RuntimeObject',
      'assert',
      'assertExhaustive',
      'getKnownPropertyNames',
      'hasProperty',
      'isNonEmptyArray',
      'isNullOrUndefined',
      'isObject',
      'isPlainObject',
    ],
  },
];

export const RESTRICTED_UTILS_IMPORTS = [
  ...['@metamask/utils', '@metamask/utils/node'].flatMap((source) => [
    ...MOVED_HELPERS.map(({ packageName, importNames }) => ({
      name: source,
      importNames,
      message: `Import this from \`${packageName}\` instead of \`${source}\`.`,
    })),
    {
      name: source,
      importNames: ['PlainObject'],
      message: `Import \`RuntimeObject\` from \`@metamask/type-utils\` instead of \`PlainObject\` from \`${source}\`.`,
    },
  ]),
  {
    name: '@metamask/utils/node',
    importNames: [
      'FileSandbox',
      'createSandbox',
      'directoryExists',
      'ensureDirectoryStructureExists',
      'fileExists',
      'forceRemove',
      'readFile',
      'readJsonFile',
      'writeFile',
      'writeJsonFile',
    ],
    message:
      'Import this from `@metamask/node-utils` instead of `@metamask/utils/node`.',
  },
];
