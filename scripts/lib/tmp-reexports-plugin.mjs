// THROWAWAY prototype for benchmarking only. Not to be merged.
//
// The same restrictions as the native `no-restricted-imports` rule configured
// in `oxlint.config.ts`, implemented as an Oxlint JS plugin, so that the two can
// be compared on identical work.
import { fileURLToPath } from 'node:url';

import { getUtilsReexportPaths } from './utils-reexports.ts';

const paths = getUtilsReexportPaths(
  fileURLToPath(new URL('../../packages/utils', import.meta.url)),
);

// module -> [{ importNames: Set, message }], in the same order as the paths.
const entriesByModule = new Map();
for (const { name, importNames, message } of paths) {
  const entries = entriesByModule.get(name) ?? [];
  entries.push({ importNames: new Set(importNames), message });
  entriesByModule.set(name, entries);
}

const rule = {
  meta: { type: 'problem', schema: [] },
  create(context) {
    const checkNamed = (source, specifiers) => {
      const entries = entriesByModule.get(source);
      if (!entries) {
        return;
      }
      for (const { node, name } of specifiers) {
        for (const entry of entries) {
          if (entry.importNames.has(name)) {
            context.report({
              node,
              message: `'${name}' import from '${source}' is restricted. ${entry.message}`,
            });
          }
        }
      }
    };

    // `import * as x from '...'` and `export * from '...'` import every name,
    // so each restriction on the module applies.
    const checkAll = (node, source) => {
      const entries = entriesByModule.get(source);
      if (!entries) {
        return;
      }
      for (const entry of entries) {
        context.report({
          node,
          message: `* import is invalid because '${[...entry.importNames].join(', ')}' from '${source}' is restricted. ${entry.message}`,
        });
      }
    };

    return {
      ImportDeclaration(node) {
        const source = node.source.value;
        if (!entriesByModule.has(source)) {
          return;
        }
        for (const specifier of node.specifiers) {
          if (specifier.type === 'ImportNamespaceSpecifier') {
            checkAll(specifier, source);
          }
        }
        checkNamed(
          source,
          node.specifiers
            .filter((specifier) => specifier.type === 'ImportSpecifier')
            .map((specifier) => ({
              node: specifier,
              name: specifier.imported.name ?? specifier.imported.value,
            })),
        );
      },
      ExportNamedDeclaration(node) {
        if (node.source) {
          checkNamed(
            node.source.value,
            node.specifiers.map((specifier) => ({
              node: specifier,
              name: specifier.local.name ?? specifier.local.value,
            })),
          );
        }
      },
      ExportAllDeclaration(node) {
        checkAll(node, node.source.value);
      },
    };
  },
};

export default {
  meta: { name: 'utils-reexports' },
  rules: { 'no-restricted-reexports': rule },
};
