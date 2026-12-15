import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

/**
 * A `no-restricted-imports` path entry.
 */
export type RestrictedPath = {
  name: string;
  importNames: string[];
  message: string;
};

/**
 * A name that a file re-exports from another package.
 */
type Reexport = {
  /** The name consumers import. */
  exportedName: string;
  /** The name the other package exports it as. */
  originalName: string;
};

/**
 * Get the names that a file re-exports from other `@metamask/*` packages
 * (e.g. `export { x } from '@metamask/byte-utils'`), grouped by the package
 * they come from.
 *
 * @param sourceText - The source code of the file.
 * @returns A map from package name to the names re-exported from it.
 */
export function parseReexports(sourceText: string): Map<string, Reexport[]> {
  const sourceFile = ts.createSourceFile(
    'file.ts',
    sourceText,
    ts.ScriptTarget.Latest,
  );

  const reexports = new Map<string, Reexport[]>();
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
        ...statement.exportClause.elements.map((element) => ({
          exportedName: element.name.text,
          originalName: (element.propertyName ?? element.name).text,
        })),
      );
      reexports.set(packageName, names);
    }
  }

  return reexports;
}

/**
 * Build the restricted paths for the names re-exported from one package. A
 * renamed re-export (`export { A as B }`) gets its own path, so that the
 * message points to the name the other package actually exports.
 *
 * @param modulePath - The module that consumers import the names from.
 * @param packageName - The package the names are re-exported from.
 * @param reexports - The names re-exported from that package.
 * @returns The restricted paths.
 */
function buildPaths(
  modulePath: string,
  packageName: string,
  reexports: Reexport[],
): RestrictedPath[] {
  const unique = new Map(
    reexports.map((reexport) => [reexport.exportedName, reexport]),
  );
  const renamed = [...unique.values()].filter(
    ({ exportedName, originalName }) => exportedName !== originalName,
  );
  const plain = [...unique.values()].filter(
    ({ exportedName, originalName }) => exportedName === originalName,
  );

  return [
    ...(plain.length > 0
      ? [
          {
            name: modulePath,
            importNames: plain.map(({ exportedName }) => exportedName).sort(),
            message: `Import this from \`${packageName}\` instead of \`${modulePath}\`.`,
          },
        ]
      : []),
    ...renamed.map(({ exportedName, originalName }) => ({
      name: modulePath,
      importNames: [exportedName],
      message: `Import \`${originalName}\` from \`${packageName}\` instead of \`${exportedName}\` from \`${modulePath}\`.`,
    })),
  ];
}

/**
 * Get the `no-restricted-imports` paths that forbid importing helpers from
 * `@metamask/utils` which it only re-exports for backwards compatibility.
 *
 * The paths are derived from the re-exports in `src/index.ts` and `src/node.ts`
 * of the `@metamask/utils` package, so they stay accurate as names move, and
 * are empty once the re-exports are removed. Since `@metamask/utils/node`
 * also exports everything from the main entry point, the helpers re-exported
 * by `src/index.ts` are restricted there too.
 *
 * @param utilsDirectory - The directory of the `@metamask/utils` package.
 * @returns The restricted paths.
 */
export function getUtilsReexportPaths(
  utilsDirectory: string,
): RestrictedPath[] {
  const read = (file: string): string => {
    const filePath = path.join(utilsDirectory, 'src', file);
    return existsSync(filePath) ? readFileSync(filePath, 'utf8') : '';
  };

  const indexReexports = parseReexports(read('index.ts'));
  const nodeReexports = parseReexports(read('node.ts'));

  return [
    ...[...indexReexports].flatMap(([packageName, reexports]) =>
      buildPaths('@metamask/utils', packageName, reexports),
    ),
    ...[...indexReexports].flatMap(([packageName, reexports]) =>
      buildPaths('@metamask/utils/node', packageName, reexports),
    ),
    ...[...nodeReexports].flatMap(([packageName, reexports]) =>
      buildPaths('@metamask/utils/node', packageName, reexports),
    ),
  ];
}
