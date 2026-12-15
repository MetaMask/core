import { readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

/**
 * A `no-restricted-imports` path entry.
 */
type RestrictedPath = {
  name: string;
  importNames?: string[];
  message: string;
};

/**
 * Get the names that a file re-exports from other `@metamask/*` packages
 * (e.g. `export { x } from '@metamask/byte-utils'`), grouped by the package
 * they come from. An alias is reported under the name consumers import
 * (`export { A as B }` gives `B`).
 *
 * @param sourceText - The source code of the file.
 * @returns A map from package name to the names re-exported from it.
 */
export function parseReexports(sourceText: string): Map<string, string[]> {
  const sourceFile = ts.createSourceFile(
    'file.ts',
    sourceText,
    ts.ScriptTarget.Latest,
  );

  const reexports = new Map<string, string[]>();
  for (const statement of sourceFile.statements) {
    if (
      ts.isExportDeclaration(statement) &&
      statement.moduleSpecifier &&
      ts.isStringLiteral(statement.moduleSpecifier) &&
      statement.moduleSpecifier.text.startsWith('@metamask/') &&
      statement.exportClause &&
      ts.isNamedExports(statement.exportClause)
    ) {
      const packageName = statement.moduleSpecifier.text;
      const names = reexports.get(packageName) ?? [];
      names.push(
        ...statement.exportClause.elements.map(({ name }) => name.text),
      );
      reexports.set(packageName, names);
    }
  }

  return reexports;
}

/**
 * Get the `no-restricted-imports` paths that forbid importing helpers from
 * `@metamask/utils` which it only re-exports for backwards compatibility.
 *
 * The paths are derived from the re-exports in `src/index.ts` and `src/node.ts`
 * of the `@metamask/utils` package, so they stay accurate as names move, and
 * are empty once the re-exports are removed.
 *
 * @param utilsDirectory - The directory of the `@metamask/utils` package.
 * @returns The restricted paths.
 */
export function getUtilsReexportPaths(
  utilsDirectory: string,
): RestrictedPath[] {
  const read = (file: string): string =>
    readFileSync(path.join(utilsDirectory, 'src', file), 'utf8');

  return [
    ...[...parseReexports(read('index.ts'))].map(
      ([packageName, importNames]) => ({
        name: '@metamask/utils',
        importNames: [...new Set(importNames)].sort(),
        message: `Import this from \`${packageName}\` instead of \`@metamask/utils\`.`,
      }),
    ),
    ...[...parseReexports(read('node.ts'))].map(([packageName]) => ({
      name: '@metamask/utils/node',
      message: `Import from \`${packageName}\` instead of \`@metamask/utils/node\`.`,
    })),
  ];
}
