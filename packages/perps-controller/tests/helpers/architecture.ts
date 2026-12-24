import path from 'node:path';
import {
  isCallExpression,
  isClassDeclaration,
  isEnumDeclaration,
  isExportDeclaration,
  isExternalModuleReference,
  isFunctionDeclaration,
  isImportDeclaration,
  isImportEqualsDeclaration,
  isImportTypeNode,
  isInterfaceDeclaration,
  isJSDocSignature,
  isLiteralTypeNode,
  isMethodDeclaration,
  isNoSubstitutionTemplateLiteral,
  isStringLiteral,
  isTypeAliasDeclaration,
  isVariableStatement,
  SyntaxKind,
} from 'typescript/ast';
import type {
  Block,
  ClassDeclaration,
  MethodDeclaration,
  NoSubstitutionTemplateLiteral,
  Node,
  SignatureDeclaration,
  SourceFile,
  StringLiteral,
} from 'typescript/ast';
import {
  isIntersectionType,
  isUnionType,
  SignatureKind,
  SymbolFlags,
  TypeFlags,
} from 'typescript/sync';
import type { Checker, Project } from 'typescript/sync';

import {
  getSourceFile,
  listPublicModules,
  listSourceFiles,
  raise,
  SOURCE_ROOT,
} from './packageSource.js';

/**
 * Get a declared class.
 *
 * @param sourceFile - The file that declares the class.
 * @param name - The class name.
 * @returns The class declaration.
 */
function getClass(sourceFile: SourceFile, name: string): ClassDeclaration {
  const declaration = sourceFile.statements.find(
    (statement): statement is ClassDeclaration =>
      isClassDeclaration(statement) && statement.name?.text === name,
  );
  if (!declaration) {
    throw new Error(`Missing class: ${name}`);
  }
  return declaration;
}

/**
 * Check whether a declaration is a function-like one with parameters. JSDoc
 * signatures describe parameters with tags instead, so they do not count.
 *
 * @param node - The declaration to check.
 * @returns Whether the node is a signature declaration.
 */
function isSignatureDeclaration(node: Node): node is SignatureDeclaration {
  return 'parameters' in node && !isJSDocSignature(node);
}

/**
 * Check whether a method takes nothing or a single object.
 *
 * @param signature - The method signature.
 * @param checker - The type checker.
 * @returns Whether the parameters follow the rule.
 */
function takesOneObject(
  signature: SignatureDeclaration,
  checker: Checker,
): boolean {
  const [parameter, ...others] = signature.parameters;
  if (!parameter) {
    return true;
  }
  const type = checker.getNonNullableType(checker.getTypeAtLocation(parameter));
  const parts = isUnionType(type) ? type.getTypes() : [type];
  return (
    others.length === 0 &&
    parts.every(
      (part) =>
        (part.flags === TypeFlags.Object || isIntersectionType(part)) &&
        !checker.isArrayLikeType(part) &&
        checker.getSignaturesOfType(part, SignatureKind.Call).length === 0,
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
function countCodeLines(body: Block, sourceFile: SourceFile): number {
  const lines = new Set<number>();
  const visit = (node: Node): void => {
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
 * @param project - The package project.
 * @returns One section per module, with its exported names.
 */
export function describePublicApi(project: Project): string {
  const { checker } = project;
  const sections = listPublicModules().map(({ specifier, file }) => {
    const symbol = checker.getSymbolAtLocation(getSourceFile(project, file));
    const names = symbol
      ? checker.getExportsOfModule(symbol).map((exported) => {
          const target =
            exported.flags === SymbolFlags.Alias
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
export function getTopLevelNames(sourceFile: SourceFile): string[] {
  return sourceFile.statements
    .flatMap((statement) => {
      if (isVariableStatement(statement)) {
        return statement.declarationList.declarations.map((declaration) =>
          declaration.name.getText(sourceFile),
        );
      }
      if (
        isFunctionDeclaration(statement) ||
        isClassDeclaration(statement) ||
        isInterfaceDeclaration(statement) ||
        isTypeAliasDeclaration(statement) ||
        isEnumDeclaration(statement)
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
 * @param project - The package project.
 * @returns The method declarations on `PerpsController`.
 */
export function getControllerActions(project: Project): MethodDeclaration[] {
  const names = new Set(
    [
      ...getSourceFile(
        project,
        'PerpsController-method-action-types.ts',
      ).text.matchAll(/handler: PerpsController\['(\w+)'\]/gu),
    ].map(([, name]) => name),
  );
  const actions = getClass(
    getSourceFile(project, 'PerpsController.ts'),
    'PerpsController',
  ).members.filter(
    (member): member is MethodDeclaration =>
      isMethodDeclaration(member) &&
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
 * @param project - The package project.
 * @returns The action names, sorted.
 */
export function findActionsWithoutObjectParameter(project: Project): string[] {
  const { checker } = project;
  return getControllerActions(project)
    .filter((action) => !takesOneObject(action, checker))
    .map((action) => action.name.getText())
    .sort();
}

/**
 * Find controller actions with too much code in their body.
 *
 * @param project - The package project.
 * @param maxLines - The number of lines of code allowed.
 * @returns The action names, sorted.
 */
export function findLongActions(project: Project, maxLines: number): string[] {
  return getControllerActions(project)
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
 * @param project - The package project.
 * @returns The method names, sorted.
 */
export function findProviderMethodsWithoutObjectParameter(
  project: Project,
): string[] {
  const { checker } = project;
  const file = getSourceFile(project, 'types/index.ts');
  const provider = checker
    .getExportsOfModule(
      checker.getSymbolAtLocation(file) ??
        raise('types/index.ts has no exports'),
    )
    .find(({ name }) => name === 'PerpsProvider');
  const [handle] = provider?.declarations ?? [];
  const declaration = handle?.resolve(project);
  const members = checker.getPropertiesOfType(
    checker.getTypeAtLocation(declaration ?? raise('Missing PerpsProvider')),
  );
  if (members.length === 0) {
    raise('PerpsProvider has no members');
  }
  return members
    .filter((member) =>
      checker
        .getSignaturesOfType(
          checker.getNonNullableType(checker.getTypeOfSymbol(member)),
          SignatureKind.Call,
        )
        .some(({ declaration: signatureHandle }) => {
          const signature = signatureHandle?.resolve(project);
          return (
            signature !== undefined &&
            isSignatureDeclaration(signature) &&
            !takesOneObject(signature, checker)
          );
        }),
    )
    .map(({ name }) => name)
    .sort();
}

/**
 * Check whether a node is a string literal, with or without quotes around a
 * template.
 *
 * @param node - The node to check.
 * @returns Whether the node has a fixed text.
 */
function isStringLike(
  node: Node,
): node is StringLiteral | NoSubstitutionTemplateLiteral {
  return isStringLiteral(node) || isNoSubstitutionTemplateLiteral(node);
}

/**
 * List the module specifiers that a file imports or re-exports.
 *
 * @param sourceFile - The file to read.
 * @returns The specifiers, in order of appearance.
 */
export function listImportedFiles(sourceFile: SourceFile): string[] {
  const specifiers: string[] = [];
  const visit = (node: Node): void => {
    if (
      (isImportDeclaration(node) || isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      isStringLike(node.moduleSpecifier)
    ) {
      specifiers.push(node.moduleSpecifier.text);
    } else if (
      isImportEqualsDeclaration(node) &&
      isExternalModuleReference(node.moduleReference) &&
      isStringLike(node.moduleReference.expression)
    ) {
      specifiers.push(node.moduleReference.expression.text);
    } else if (
      isCallExpression(node) &&
      (node.expression.kind === SyntaxKind.ImportKeyword ||
        node.expression.getText(sourceFile) === 'require') &&
      node.arguments[0] &&
      isStringLike(node.arguments[0])
    ) {
      specifiers.push(node.arguments[0].text);
    } else if (
      isImportTypeNode(node) &&
      isLiteralTypeNode(node.argument) &&
      isStringLike(node.argument.literal)
    ) {
      specifiers.push(node.argument.literal.text);
    }
    node.forEachChild(visit);
  };
  visit(sourceFile);
  return specifiers;
}

/**
 * Find imports that a venue's modules may not have.
 *
 * @param project - The package project.
 * @param directory - The venue's directory, relative to `src`.
 * @param forbidden - Paths that its files may not import, relative to `src`.
 * @returns One line per forbidden import.
 */
export function findForbiddenImports(
  project: Project,
  directory: string,
  forbidden: string[],
): string[] {
  return listSourceFiles(directory).flatMap((file) =>
    listImportedFiles(getSourceFile(project, path.relative(SOURCE_ROOT, file)))
      .map((fileName) => path.join(path.dirname(file), fileName))
      .filter((imported) =>
        forbidden.some((entry) => imported.includes(`/src/${entry}`)),
      )
      .map((imported) => `${path.basename(file)} imports ${imported}`),
  );
}
