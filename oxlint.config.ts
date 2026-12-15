import base, { createConfig } from '@metamask/oxlint-config';
import commonjs from '@metamask/oxlint-config-commonjs';
import nodejs from '@metamask/oxlint-config-nodejs';
import typescript from '@metamask/oxlint-config-typescript';
import vitest from '@metamask/oxlint-config-vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

/**
 * Reads the names that a file of `@metamask/utils` re-exports from other
 * `@metamask/*` packages (e.g. `export { x } from '@metamask/byte-utils'`),
 * grouped by the package they come from. Aliases are reported under the name
 * consumers import (`export { A as B }` gives `B`).
 *
 * @param path - Path of the file, relative to this config.
 * @returns A map from package name to the names re-exported from it.
 */
function getReexports(path: string): Map<string, string[]> {
  const file = fileURLToPath(new URL(path, import.meta.url));
  const source = ts.createSourceFile(
    file,
    readFileSync(file, 'utf8'),
    ts.ScriptTarget.Latest,
  );

  const reexports = new Map<string, string[]>();
  for (const statement of source.statements) {
    if (
      ts.isExportDeclaration(statement) &&
      statement.moduleSpecifier &&
      ts.isStringLiteral(statement.moduleSpecifier) &&
      statement.moduleSpecifier.text.startsWith('@metamask/') &&
      statement.exportClause &&
      ts.isNamedExports(statement.exportClause)
    ) {
      const names = reexports.get(statement.moduleSpecifier.text) ?? [];
      names.push(
        ...statement.exportClause.elements.map(({ name }) => name.text),
      );
      reexports.set(statement.moduleSpecifier.text, names);
    }
  }

  return reexports;
}

/**
 * `no-restricted-imports` paths that forbid importing helpers from
 * `@metamask/utils` that it only re-exports for backwards compatibility. They
 * are derived from the re-exports in `packages/utils`, so they stay accurate
 * as names move, and become empty once the re-exports are removed.
 */
const utilsReexportPaths = [
  ...[...getReexports('./packages/utils/src/index.ts')].map(
    ([packageName, importNames]) => ({
      name: '@metamask/utils',
      importNames: [...new Set(importNames)].sort(),
      message: `Import this from \`${packageName}\` instead of \`@metamask/utils\`.`,
    }),
  ),
  ...[...getReexports('./packages/utils/src/node.ts')].map(([packageName]) => ({
    name: '@metamask/utils/node',
    message: `Import from \`${packageName}\` instead of \`@metamask/utils/node\`.`,
  })),
];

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
          { paths: utilsReexportPaths },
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
