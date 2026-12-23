import ts from '@typescript/typescript6';
import fs from 'node:fs';
import path from 'node:path';

import {
  getSourceFile,
  listPublicModules,
  listSourceFiles,
} from './packageSource.js';

/**
 * Throw an error from an expression.
 *
 * @param message - The error message.
 */
function raise(message: string): never {
  throw new Error(message);
}

/**
 * Get a declared class.
 *
 * @param sourceFile - The file that declares the class.
 * @param name - The class name.
 * @returns The class declaration.
 */
function getClass(
  sourceFile: ts.SourceFile,
  name: string,
): ts.ClassDeclaration {
  const declaration = sourceFile.statements.find(
    (statement): statement is ts.ClassDeclaration =>
      ts.isClassDeclaration(statement) && statement.name?.text === name,
  );
  if (!declaration) {
    throw new Error(`Missing class: ${name}`);
  }
  return declaration;
}

/**
 * Check whether a method takes nothing or a single object.
 *
 * @param signature - The method signature.
 * @param checker - The type checker.
 * @returns Whether the parameters follow the rule.
 */
function takesOneObject(
  signature: ts.SignatureDeclaration,
  checker: ts.TypeChecker,
): boolean {
  const [parameter, ...others] = signature.parameters;
  if (!parameter) {
    return true;
  }
  const type = checker.getNonNullableType(checker.getTypeAtLocation(parameter));
  const parts = type.isUnion() ? type.types : [type];
  return (
    others.length === 0 &&
    parts.every(
      (part) =>
        (part.flags === ts.TypeFlags.Object || part.isIntersection()) &&
        !checker.isArrayLikeType(part) &&
        part.getCallSignatures().length === 0,
    )
  );
}

/**
 * Count the lines of a method body that hold code.
 *
 * @param body - The method body.
 * @param sourceFile - The file that contains it.
 * @returns The number of lines without blank lines, comments and outer braces.
 */
function countCodeLines(body: ts.Block, sourceFile: ts.SourceFile): number {
  const lines = new Set<number>();
  const visit = (node: ts.Node): void => {
    if (node.getChildCount(sourceFile) === 0 && node.getWidth(sourceFile) > 0) {
      const first = sourceFile.getLineAndCharacterOfPosition(
        node.getStart(sourceFile),
      ).line;
      const last = sourceFile.getLineAndCharacterOfPosition(node.end).line;
      for (let line = first; line <= last; line++) {
        lines.add(line);
      }
    }
    node.getChildren(sourceFile).forEach(visit);
  };
  body.statements.forEach(visit);
  return lines.size;
}

/**
 * Describe what clients can import from each public module.
 *
 * @param program - The package program.
 * @returns One section per module, with its exported names.
 */
export function describePublicApi(program: ts.Program): string {
  const checker = program.getTypeChecker();
  const sections = listPublicModules().map(({ specifier, file }) => {
    const symbol = checker.getSymbolAtLocation(getSourceFile(program, file));
    const names = symbol
      ? checker.getExportsOfModule(symbol).map((exported) => {
          const target =
            exported.flags === ts.SymbolFlags.Alias
              ? checker.getAliasedSymbol(exported)
              : exported;
          return `${exported.name} (${target.valueDeclaration ? 'value' : 'type'})`;
        })
      : [];
    return [`## ${specifier}`, ...names.sort()].join('\n');
  });
  return `${sections.join('\n\n')}\n`;
}

/**
 * Get the names that a file declares at the top level. Imports and exports of
 * other modules are not declarations.
 *
 * @param sourceFile - The file to read.
 * @returns The declared names, sorted.
 */
export function getTopLevelNames(sourceFile: ts.SourceFile): string[] {
  return sourceFile.statements
    .flatMap((statement) => {
      if (ts.isVariableStatement(statement)) {
        return statement.declarationList.declarations.map((declaration) =>
          declaration.name.getText(sourceFile),
        );
      }
      if (
        ts.isFunctionDeclaration(statement) ||
        ts.isClassDeclaration(statement) ||
        ts.isInterfaceDeclaration(statement) ||
        ts.isTypeAliasDeclaration(statement) ||
        ts.isEnumDeclaration(statement)
      ) {
        return statement.name ? [statement.name.text] : [];
      }
      return [];
    })
    .sort();
}

/**
 * Find the methods that clients call through the messenger.
 *
 * @param program - The package program.
 * @returns The method declarations on `PerpsController`.
 */
export function getControllerActions(
  program: ts.Program,
): ts.MethodDeclaration[] {
  const names = new Set(
    [
      ...getSourceFile(
        program,
        'PerpsController-method-action-types.ts',
      ).text.matchAll(/handler: PerpsController\['(\w+)'\]/gu),
    ].map(([, name]) => name),
  );
  const actions = getClass(
    getSourceFile(program, 'PerpsController.ts'),
    'PerpsController',
  ).members.filter(
    (member): member is ts.MethodDeclaration =>
      ts.isMethodDeclaration(member) &&
      member.body !== undefined &&
      names.has(member.name.getText()),
  );
  if (actions.length === 0 || actions.length !== names.size) {
    throw new Error(`Found ${actions.length} of ${names.size} actions`);
  }
  return actions;
}

/**
 * Find controller actions that take anything but one object or nothing.
 *
 * @param program - The package program.
 * @returns The action names, sorted.
 */
export function findActionsWithoutObjectParameter(
  program: ts.Program,
): string[] {
  const checker = program.getTypeChecker();
  return getControllerActions(program)
    .filter((action) => !takesOneObject(action, checker))
    .map((action) => action.name.getText())
    .sort();
}

/**
 * Find controller actions with too much code in their body.
 *
 * @param program - The package program.
 * @param maxLines - The number of lines of code allowed.
 * @returns The action names, sorted.
 */
export function findLongActions(
  program: ts.Program,
  maxLines: number,
): string[] {
  return getControllerActions(program)
    .filter(
      ({ body }) =>
        body !== undefined &&
        countCodeLines(body, body.getSourceFile()) > maxLines,
    )
    .map((action) => action.name.getText())
    .sort();
}

/**
 * Find `PerpsProvider` methods that take anything but one object or nothing.
 *
 * @param program - The package program.
 * @returns The method names, sorted.
 */
export function findProviderMethodsWithoutObjectParameter(
  program: ts.Program,
): string[] {
  const checker = program.getTypeChecker();
  const file = getSourceFile(program, 'types/index.ts');
  const provider = checker
    .getExportsOfModule(
      checker.getSymbolAtLocation(file) ??
        raise('types/index.ts has no exports'),
    )
    .find(({ name }) => name === 'PerpsProvider');
  const [declaration] = provider?.declarations ?? [];
  const members = checker.getPropertiesOfType(
    checker.getTypeAtLocation(declaration ?? raise('Missing PerpsProvider')),
  );
  if (members.length === 0) {
    raise('PerpsProvider has no members');
  }
  return members
    .filter((member) =>
      checker
        .getNonNullableType(checker.getTypeOfSymbol(member))
        .getCallSignatures()
        .some(
          ({ declaration: signature }) =>
            signature !== undefined &&
            !ts.isJSDocSignature(signature) &&
            !takesOneObject(signature, checker),
        ),
    )
    .map(({ name }) => name)
    .sort();
}

/**
 * Find imports that a venue's modules may not have.
 *
 * @param directory - The venue's directory, relative to `src`.
 * @param forbidden - Paths that its files may not import, relative to `src`.
 * @returns One line per forbidden import.
 */
export function findForbiddenImports(
  directory: string,
  forbidden: string[],
): string[] {
  return listSourceFiles(directory).flatMap((file) =>
    ts
      .preProcessFile(fs.readFileSync(file, 'utf8'))
      .importedFiles.map(({ fileName }) =>
        path.join(path.dirname(file), fileName),
      )
      .filter((imported) =>
        forbidden.some((entry) => imported.includes(`/src/${entry}`)),
      )
      .map((imported) => `${path.basename(file)} imports ${imported}`),
  );
}
