import ts from '@typescript/typescript6';
import fs from 'node:fs';
import path from 'node:path';

export const PACKAGE_ROOT = path.resolve(import.meta.dirname, '../..');

const SOURCE_ROOT = path.join(PACKAGE_ROOT, 'src');

/**
 * Load the package source with type information.
 *
 * @returns The TypeScript program for the files in `src`.
 */
export function loadPackageProgram(): ts.Program {
  const { config } = ts.readConfigFile(
    path.join(PACKAGE_ROOT, 'tsconfig.json'),
    ts.sys.readFile,
  );
  const { options } = ts.parseJsonConfigFileContent(
    config,
    ts.sys,
    PACKAGE_ROOT,
  );
  return ts.createProgram(listSourceFiles(), { ...options, noEmit: true });
}

/**
 * List the TypeScript files in a directory of `src`.
 *
 * @param directory - The directory, relative to `src`.
 * @returns The absolute paths, sorted. Empty when the directory does not exist.
 */
export function listSourceFiles(directory = ''): string[] {
  const root = path.join(SOURCE_ROOT, directory);
  if (!fs.existsSync(root)) {
    return [];
  }
  return fs
    .readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts'))
    .map((file) => path.join(root, file))
    .sort();
}

/**
 * Get a source file from a program.
 *
 * @param program - The program that contains the file.
 * @param file - The path, relative to `src`.
 * @returns The parsed source file.
 */
export function getSourceFile(
  program: ts.Program,
  file: string,
): ts.SourceFile {
  const sourceFile = program.getSourceFile(path.join(SOURCE_ROOT, file));
  if (!sourceFile) {
    throw new Error(`Missing source file: ${file}`);
  }
  return sourceFile;
}

/**
 * Find the source files that consumers can import, from the `exports` field of
 * `package.json`.
 *
 * @returns Each import path with its source file, relative to `src`.
 */
export function listPublicModules(): { specifier: string; file: string }[] {
  const manifest: { exports: Record<string, string | { default: string }> } =
    JSON.parse(
      fs.readFileSync(path.join(PACKAGE_ROOT, 'package.json'), 'utf8'),
    );

  return Object.entries(manifest.exports).flatMap(([specifier, target]) => {
    if (typeof target === 'string') {
      return [];
    }
    const file = target.default
      .replace(/^\.\/dist\//u, '')
      .replace(/\.js$/u, '.ts');
    if (!file.includes('*')) {
      return [{ specifier, file }];
    }
    const directory = path.dirname(file);
    return listSourceFiles(directory).map((sourceFile) => {
      const name = path
        .relative(path.join(SOURCE_ROOT, directory), sourceFile)
        .replace(/\.ts$/u, '');
      return {
        specifier: specifier.replace('*', name),
        file: path.relative(SOURCE_ROOT, sourceFile),
      };
    });
  });
}
