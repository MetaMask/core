import base, { createConfig } from '@metamask/oxlint-config';
import commonjs from '@metamask/oxlint-config-commonjs';
import nodejs from '@metamask/oxlint-config-nodejs';
import typescript from '@metamask/oxlint-config-typescript';
import vitest from '@metamask/oxlint-config-vitest';

export default createConfig({
  extends: [base],

  ignorePatterns: [
    '**/.docusaurus',
    '**/.tsc-lint-cache',
    '**/coverage/**',
    '**/dist/**',
    '**/api-docs/**',
    '.platform-api-docs/**',
    '.skills-cache/**',
    '.yarn/**',
    'merged-packages/**',
    'packages/wallet-framework-docs/site/build/**',
  ],

  options: {
    // TODO: Enable this once all unused disable directives are removed.
    // For the initial migration of ESLint to Oxlint, there are many unused
    // ones, and removing them all in a single pull request would result in a
    // large, hard to review pull request.
    // reportUnusedDisableDirectives: 'error',
    typeAware: true,
  },

  overrides: [
    {
      files: ['**/*.ts', '**/*.mts', '**/*.cts'],
      extends: [typescript],
      rules: {
        // TODO: Auto-fix breaks stuff.
        'typescript/promise-function-async': 'off',
      },
    },

    {
      files: ['**/*.cjs', '**/*.cts'],
      extends: [nodejs, commonjs],
      rules: {
        'import/extensions': 'off',
      },
    },

    {
      files: [
        '.github/**',
        'yarn.config.cjs',
        'packages/bitcoin-regtest-up/**',
        'packages/local-node-utils/**',
        'packages/foundryup/**',
        'packages/java-tron-up/**',
        'packages/messenger-cli/**',
        'packages/platform-api-docs/**',
        '**/scripts/**',
        'oxlint.config.ts',
        'vitest.config.ts',
        'vitest.config.packages.ts',
        'vitest.config.scripts.ts',
        'tests/matchers.ts',
        'tests/vitest/**',
      ],
      extends: [nodejs],
      rules: {
        'node/no-sync': 'off',
        'node/no-process-env': 'off',
      },
    },

    {
      files: ['packages/advanced-chart-core/**'],
      env: { browser: true },
    },

    {
      files: [
        'tests/vitest/**',
        'vitest.config.ts',
        'vitest.config.packages.ts',
        'vitest.config.scripts.ts',
        'packages/*/vitest.config.ts',
        'packages/*/vitest.config.mts',
        'packages/*/**/*.test.ts',
        'scripts/**/*.test.ts',
        'packages/*/**/test/**',
        'packages/*/**/tests/**',
      ],
      extends: [nodejs, vitest],
      plugins: ['typescript'],
      rules: {
        'node/no-sync': 'off',
        'node/no-process-env': 'off',
        'n/no-unsupported-features/node-builtins': 'off',
      },
    },

    {
      files: [
        'packages/bitcoin-regtest-up/src/bin/bitcoin-regtest-up.ts',
        'packages/foundryup/src/cli.ts',
        'packages/java-tron-up/src/bin/java-tron-up.ts',
        'packages/messenger-cli/src/cli.ts',
        'packages/platform-api-docs/src/cli.ts',
      ],
      rules: {
        'n/hashbang': 'off',
      },
    },

    {
      files: ['packages/**/*.ts', 'packages/**/*.tsx'],
      excludeFiles: ['packages/utils/**'],
      rules: {
        // These helpers moved out of `@metamask/utils` and are only still
        // re-exported from it for backwards compatibility. Import them from
        // the packages they now live in.
        'eslint/no-restricted-imports': [
          'error',
          {
            paths: [
              {
                name: '@metamask/utils',
                importNames: [
                  'Bytes',
                  'Hex',
                  'HEX_REGEX',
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
                message:
                  'Import this from `@metamask/byte-utils` instead of `@metamask/utils`.',
              },
              {
                name: '@metamask/utils',
                importNames: [
                  'AssertionError',
                  'AssertionErrorConstructor',
                  'Json',
                  'Mutable',
                  'NonEmptyArray',
                  'PartialOrAbsent',
                  'PlainObject',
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
                message:
                  'Import this from `@metamask/type-utils` instead of `@metamask/utils`.',
              },
              {
                name: '@metamask/utils',
                importNames: [
                  'ensureError',
                  'getErrorMessage',
                  'isErrorWithCode',
                  'isErrorWithMessage',
                  'isErrorWithStack',
                  'wrapError',
                ],
                message:
                  'Import this from `@metamask/error-utils` instead of `@metamask/utils`.',
              },
              {
                name: '@metamask/utils/node',
                message:
                  'Import from `@metamask/node-utils` instead of `@metamask/utils/node`.',
              },
            ],
          },
        ],
      },
    },

    {
      files: ['scripts/**/*.ts'],
      rules: {
        'import/extensions': [
          'error',
          'ignorePackages',
          {
            checkTypeImports: true,
            pattern: {
              ts: 'ignorePackages',
              js: 'never',
            },
          },
        ],
      },
    },

    {
      files: ['scripts/**/*.ts'],
      excludeFiles: ['scripts/**/*.test.ts'],
      rules: {
        // Disallow importing from `@metamask/utils(/node)` in scripts, since
        // it uses non-erasable syntax, so type stripping with Node.js does not
        // work. We can remove this once we update it to remove the non-erasable
        // syntax.
        'eslint/no-restricted-imports': [
          'error',
          {
            paths: [
              {
                name: '@metamask/utils',
                message:
                  'Do not import from `@metamask/utils` in scripts. If required, copy the function to `./scripts/lib/utils.ts` instead.',
              },
              {
                name: '@metamask/utils/node',
                message:
                  'Do not import from `@metamask/utils/node` in scripts. If required, copy the function to `./scripts/lib/utils.ts` instead.',
              },
            ],
          },
        ],
      },
    },
  ],
});
