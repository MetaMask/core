import fs from 'node:fs';
import path from 'node:path';
import type { SourceFile } from 'typescript/ast';
import { API } from 'typescript/sync';
import type { Project } from 'typescript/sync';

export const PACKAGE_ROOT = path.resolve(import.meta.dirname, '../..');

export const SOURCE_ROOT = path.join(PACKAGE_ROOT, 'src');

export type PackageProject = {
  project: Project;
  dispose: () => void;
};

/**
 * Load the package source with type information.
 *
 * @returns The TypeScript project that contains the files in `src`, and a
 * function that releases it.
 */
export function loadPackageProject(): PackageProject {
  const [firstFile = raise('The package has no source files')] =
    listSourceFiles();
  const api = new API({ cwd: PACKAGE_ROOT });
  const snapshot = api.createSnapshot({ openFiles: [firstFile] });
  const project =
    snapshot.getDefaultProjectForFile(firstFile) ??
    raise('The package has no TypeScript project');
  return {
    project,
    dispose: () => {
      snapshot[Symbol.dispose]();
      api[Symbol.dispose]();
    },
  };
}

/**
 * Throw an error from an expression.
 *
 * @param message - The error message.
 */
export function raise(message: string): never {
  throw new Error(message);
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
 * Get a source file from a project.
 *
 * @param project - The project that contains the file.
 * @param file - The path, relative to `src`.
 * @returns The parsed source file.
 */
export function getSourceFile(project: Project, file: string): SourceFile {
  const sourceFile = project.program.getSourceFile(
    path.join(SOURCE_ROOT, file),
  );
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
