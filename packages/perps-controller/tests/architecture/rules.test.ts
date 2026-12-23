import fs from 'node:fs';
import path from 'node:path';
import type { Project } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  describePublicApi,
  findActionsWithoutObjectParameter,
  findForbiddenImports,
  findLongActions,
  findProviderMethodsWithoutObjectParameter,
  getTopLevelNames,
} from '../helpers/architecture.js';
import { getSourceFile, loadPackageProject } from '../helpers/packageSource.js';

/**
 * Compare the code that breaks a rule with the recorded exceptions. A list may
 * only get shorter: new code follows the rule, and fixed code leaves the list.
 *
 * @param violations - The names that break the rule.
 * @param name - The name of the list in `exceptions`.
 * @returns The names missing from the list, and those that no longer belong.
 */
function compareWithExceptions(
  violations: string[],
  name: string,
): { added: string[]; fixed: string[] } {
  const exceptions: string[] = JSON.parse(
    fs.readFileSync(
      path.join(import.meta.dirname, 'exceptions', `${name}.json`),
      'utf8',
    ),
  );
  return {
    added: violations.filter((entry) => !exceptions.includes(entry)),
    fixed: exceptions.filter((entry) => !violations.includes(entry)),
  };
}

const NO_CHANGE = { added: [], fixed: [] };

// Loading the package with types is slow when the whole suite runs at once.
const LOAD_TIMEOUT = 60_000;

describe('rules in docs/code-rules.md', { timeout: LOAD_TIMEOUT }, () => {
  let project: Project;
  let dispose: () => void;

  beforeAll(() => {
    ({ project, dispose } = loadPackageProject());
  }, LOAD_TIMEOUT);

  afterAll(() => {
    dispose();
  });

  // A diff in `public-api.txt` is a change to what clients can import. A removed
  // or renamed line is breaking. Update it with `yarn test --run -u`.
  it('exports only the recorded names from each public module', async () => {
    await expect(describePublicApi(project)).toMatchFileSnapshot(
      './public-api.txt',
    );
  });

  it('gives every controller action one object parameter or none', () => {
    const violations = findActionsWithoutObjectParameter(project);

    expect(
      compareWithExceptions(violations, 'action-parameters'),
    ).toStrictEqual(NO_CHANGE);
  });

  it('gives every provider method one object parameter or none', () => {
    const violations = findProviderMethodsWithoutObjectParameter(project);

    expect(
      compareWithExceptions(violations, 'provider-parameters'),
    ).toStrictEqual(NO_CHANGE);
  });

  it('keeps controller actions within 25 lines of code', () => {
    const violations = findLongActions(project, 25);

    expect(compareWithExceptions(violations, 'action-length')).toStrictEqual(
      NO_CHANGE,
    );
  });

  it.each([
    ['PerpsController.ts', 'top-level-controller'],
    ['providers/HyperLiquidProvider.ts', 'top-level-hyperliquid'],
    ['providers/LighterProvider.ts', 'top-level-lighter'],
    ['types/index.ts', 'top-level-types'],
  ])('adds no top-level declarations to %s', (file, exceptions) => {
    const names = getTopLevelNames(getSourceFile(project, file));

    expect(compareWithExceptions(names, exceptions)).toStrictEqual(NO_CHANGE);
  });

  it.each([
    ['providers/lighter/', 'providers/hyperliquid/', 'LighterProvider'],
    ['providers/hyperliquid/', 'providers/lighter/', 'HyperLiquidProvider'],
  ])('keeps %s apart from %s and from %s', (directory, other, owner) => {
    expect(
      findForbiddenImports(project, directory, [
        other,
        `providers/${owner}.js`,
      ]),
    ).toStrictEqual([]);
  });
});
