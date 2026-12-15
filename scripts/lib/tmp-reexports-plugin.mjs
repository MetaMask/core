// THROWAWAY prototype for benchmarking only. Not to be merged.
import { fileURLToPath } from 'node:url';

import { getUtilsReexportPaths } from './utils-reexports.ts';

const paths = getUtilsReexportPaths(
  fileURLToPath(new URL('../../packages/utils', import.meta.url)),
);

// module -> Map(importName -> message)
const restricted = new Map();
for (const { name, importNames, message } of paths) {
  const names = restricted.get(name) ?? new Map();
  for (const importName of importNames) {
    names.set(importName, message);
  }
  restricted.set(name, names);
}

const rule = {
  meta: { type: 'problem', schema: [] },
  create(context) {
    const check = (source, importedNames) => {
      const names = restricted.get(source);
      if (!names) {
        return;
      }
      for (const { node, name } of importedNames) {
        const message = names.get(name);
        if (message) {
          context.report({
            node,
            message: `'${name}' import from '${source}' is restricted. ${message}`,
          });
        }
      }
    };

    return {
      ImportDeclaration(node) {
        check(
          node.source.value,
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
          check(
            node.source.value,
            node.specifiers.map((specifier) => ({
              node: specifier,
              name: specifier.local.name ?? specifier.local.value,
            })),
          );
        }
      },
    };
  },
};

export default {
  meta: { name: 'utils-reexports' },
  rules: { 'no-restricted-reexports': rule },
};
