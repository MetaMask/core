import { fileURLToPath } from 'node:url';

import { getUtilsReexportPaths } from './utils-reexports.ts';
import type { RestrictedPath } from './utils-reexports.ts';

/**
 * The parts of an ESTree identifier or string literal that are used to read
 * the name of an import or export.
 */
type NameNode = { name?: string; value?: string };

type SpecifierNode = {
  type: string;
  imported?: NameNode;
  local?: NameNode;
};

type DeclarationNode = {
  source?: { value: string } | null;
  specifiers: SpecifierNode[];
};

type RuleContext = {
  report: (descriptor: { node: unknown; message: string }) => void;
};

/**
 * Create the rule that forbids importing helpers from `@metamask/utils` that
 * it only re-exports for backwards compatibility. It reports what Oxlint's
 * `no-restricted-imports` would for the same paths: one violation for each
 * restricted named import or re-export, and one for each path that applies to a
 * namespace import (`import * as x`) or `export *`.
 *
 * @param paths - The restricted paths.
 * @returns The rule.
 */
export function createRule(paths: RestrictedPath[]): {
  meta: { type: 'problem'; schema: [] };
  create: (context: RuleContext) => Record<string, (node: never) => void>;
} {
  const pathsByModule = new Map<string, RestrictedPath[]>();
  for (const path of paths) {
    pathsByModule.set(path.name, [
      ...(pathsByModule.get(path.name) ?? []),
      path,
    ]);
  }

  return {
    meta: { type: 'problem', schema: [] },

    create(context) {
      const reportNamed = (
        source: string,
        names: { node: SpecifierNode; name: string }[],
      ): void => {
        for (const { node, name } of names) {
          for (const path of pathsByModule.get(source) ?? []) {
            if (path.importNames.includes(name)) {
              context.report({
                node,
                message: `'${name}' import from '${source}' is restricted. ${path.message}`,
              });
            }
          }
        }
      };

      // `import * as x from '...'` and `export * from '...'` use every name, so
      // every restriction on the module applies.
      const reportAll = (node: unknown, source: string): void => {
        for (const path of pathsByModule.get(source) ?? []) {
          context.report({
            node,
            message: `* import is invalid because '${path.importNames.join(', ')}' from '${source}' is restricted. ${path.message}`,
          });
        }
      };

      const getName = (node: NameNode | undefined): string =>
        node?.name ?? node?.value ?? '';

      return {
        ImportDeclaration(
          node: DeclarationNode & { source: { value: string } },
        ) {
          for (const specifier of node.specifiers) {
            if (specifier.type === 'ImportNamespaceSpecifier') {
              reportAll(specifier, node.source.value);
            }
          }

          reportNamed(
            node.source.value,
            node.specifiers
              .filter(({ type }) => type === 'ImportSpecifier')
              .map((specifier) => ({
                node: specifier,
                name: getName(specifier.imported),
              })),
          );
        },

        ExportNamedDeclaration(node: DeclarationNode) {
          if (node.source) {
            reportNamed(
              node.source.value,
              node.specifiers.map((specifier) => ({
                node: specifier,
                name: getName(specifier.local),
              })),
            );
          }
        },

        ExportAllDeclaration(node: { source: { value: string } }) {
          reportAll(node, node.source.value);
        },
      };
    },
  };
}

const plugin = {
  meta: { name: 'utils-reexports' },
  rules: {
    'no-restricted-reexports': createRule(
      getUtilsReexportPaths(
        fileURLToPath(new URL('../../packages/utils', import.meta.url)),
      ),
    ),
  },
};

// eslint-disable-next-line import/no-default-export
export default plugin;
