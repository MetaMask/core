import { RuleTester } from 'oxlint/plugins-dev';
import { describe, it } from 'vitest';

import { createRule } from './oxlint-plugin-utils-reexports.ts';

RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester();

const BYTES_MESSAGE =
  'Import this from `@metamask/byte-utils` instead of `@metamask/utils`.';
const NODE_MESSAGE =
  'Import this from `@metamask/node-utils` instead of `@metamask/utils/node`.';

const rule = createRule([
  {
    name: '@metamask/utils',
    importNames: ['bytesToHex', 'hexToBytes'],
    message: BYTES_MESSAGE,
  },
  {
    name: '@metamask/utils',
    importNames: ['PlainObject'],
    message:
      'Import `RuntimeObject` from `@metamask/type-utils` instead of `PlainObject` from `@metamask/utils`.',
  },
  {
    name: '@metamask/utils/node',
    importNames: ['writeFile'],
    message: NODE_MESSAGE,
  },
]);

ruleTester.run('no-restricted-reexports', rule as never, {
  valid: [
    // Names that stay in `@metamask/utils`.
    `import { JsonRpcRequest } from '@metamask/utils';`,
    {
      code: `import type { CaipChainId } from '@metamask/utils';`,
      filename: 'file.ts',
    },
    // The packages the names moved to.
    `import { bytesToHex } from '@metamask/byte-utils';`,
    // Other names from the `/node` entry point.
    `import { somethingElse } from '@metamask/utils/node';`,
    // Unrelated modules with the same names.
    `import { bytesToHex } from 'some-other-package';`,
    `export { bytesToHex } from 'some-other-package';`,
    // A default import does not import a named export.
    `import utils from '@metamask/utils';`,
  ],

  invalid: [
    {
      code: `import { bytesToHex } from '@metamask/utils';`,
      errors: [
        {
          message: `'bytesToHex' import from '@metamask/utils' is restricted. ${BYTES_MESSAGE}`,
        },
      ],
    },
    {
      // Type-only imports are restricted too.
      code: `import type { bytesToHex } from '@metamask/utils';`,
      filename: 'file.ts',
      errors: [
        {
          message: `'bytesToHex' import from '@metamask/utils' is restricted. ${BYTES_MESSAGE}`,
        },
      ],
    },
    {
      // One violation per restricted name, so adding a name to an existing
      // import cannot hide behind a suppression of the declaration.
      code: `import { bytesToHex, hexToBytes, JsonRpcRequest } from '@metamask/utils';`,
      errors: [
        {
          message: `'bytesToHex' import from '@metamask/utils' is restricted. ${BYTES_MESSAGE}`,
        },
        {
          message: `'hexToBytes' import from '@metamask/utils' is restricted. ${BYTES_MESSAGE}`,
        },
      ],
    },
    {
      // A renamed re-export points to the name it has in the other package.
      code: `import type { PlainObject } from '@metamask/utils';`,
      filename: 'file.ts',
      errors: [
        {
          message:
            "'PlainObject' import from '@metamask/utils' is restricted. Import `RuntimeObject` from `@metamask/type-utils` instead of `PlainObject` from `@metamask/utils`.",
        },
      ],
    },
    {
      code: `import { writeFile, readFile } from '@metamask/utils/node';`,
      errors: [
        {
          message: `'writeFile' import from '@metamask/utils/node' is restricted. ${NODE_MESSAGE}`,
        },
      ],
    },
    {
      code: `export { bytesToHex } from '@metamask/utils';`,
      errors: [
        {
          message: `'bytesToHex' import from '@metamask/utils' is restricted. ${BYTES_MESSAGE}`,
        },
      ],
    },
    {
      // A namespace import uses every name, so every restriction applies.
      code: `import * as utils from '@metamask/utils';`,
      errors: [
        {
          message: `* import is invalid because 'bytesToHex, hexToBytes' from '@metamask/utils' is restricted. ${BYTES_MESSAGE}`,
        },
        {
          message: `* import is invalid because 'PlainObject' from '@metamask/utils' is restricted. Import \`RuntimeObject\` from \`@metamask/type-utils\` instead of \`PlainObject\` from \`@metamask/utils\`.`,
        },
      ],
    },
    {
      code: `export * from '@metamask/utils/node';`,
      errors: [
        {
          message: `* import is invalid because 'writeFile' from '@metamask/utils/node' is restricted. ${NODE_MESSAGE}`,
        },
      ],
    },
  ],
});
