import type { FileCoverageData } from '@vitest/istanbul-lib-coverage';
import { describe, expect, it } from 'vitest';

import { extractTestedCoverage, hasHits } from './coverage-shard.ts';

/**
 * Create the coverage of a file, with one statement, function, and branch.
 *
 * @param file - The path of the file.
 * @param counts - The counts of the statement, function, and branch.
 * @param counts.statement - How many times the statement ran.
 * @param counts.fn - How many times the function ran.
 * @param counts.branch - How many times the branch ran.
 * @returns The file coverage.
 */
function createFileCoverage(
  file: string,
  { statement = 0, fn = 0, branch = 0 } = {},
): FileCoverageData {
  const location = {
    start: { line: 1, column: 0 },
    end: { line: 1, column: 1 },
  };

  return {
    path: file,
    statementMap: { 0: location },
    fnMap: { 0: { name: 'fn', decl: location, loc: location, line: 1 } },
    branchMap: {
      0: { loc: location, type: 'if', locations: [location], line: 1 },
    },
    s: { 0: statement },
    f: { 0: fn },
    b: { 0: [branch] },
  };
}

describe('hasHits', () => {
  it('returns false if nothing ran', () => {
    expect(hasHits(createFileCoverage('/a.ts'))).toBe(false);
  });

  it.each([{ statement: 1 }, { fn: 1 }, { branch: 1 }])(
    'returns true if %o ran',
    (counts) => {
      expect(hasHits(createFileCoverage('/a.ts', counts))).toBe(true);
    },
  );
});

describe('extractTestedCoverage', () => {
  it('keeps the files that ran', () => {
    const coverage = {
      '/a.ts': createFileCoverage('/a.ts', { statement: 1 }),
      '/b.ts': createFileCoverage('/b.ts'),
      '/c.ts': createFileCoverage('/c.ts', { fn: 2 }),
    };

    // The file that did not run is assigned to the second shard of three.
    expect(Object.keys(extractTestedCoverage(coverage, 3, 3))).toStrictEqual([
      '/a.ts',
      '/c.ts',
    ]);
  });

  it('keeps the share of files that did not run that is assigned to the shard', () => {
    const coverage = Object.fromEntries(
      ['/a.ts', '/b.ts', '/c.ts', '/d.ts', '/e.ts'].map((file) => [
        file,
        createFileCoverage(file),
      ]),
    );

    expect(Object.keys(extractTestedCoverage(coverage, 1, 2))).toStrictEqual([
      '/a.ts',
      '/c.ts',
      '/e.ts',
    ]);
    expect(Object.keys(extractTestedCoverage(coverage, 2, 2))).toStrictEqual([
      '/b.ts',
      '/d.ts',
    ]);
  });

  it('keeps every file in at least one shard', () => {
    const coverage = Object.fromEntries(
      Array.from({ length: 10 }, (_, index) => `/file-${index}.ts`).map(
        (file) => [file, createFileCoverage(file)],
      ),
    );

    const kept = [1, 2, 3].flatMap((shard) =>
      Object.keys(extractTestedCoverage(coverage, shard, 3)),
    );

    expect(new Set(kept)).toStrictEqual(new Set(Object.keys(coverage)));
  });
});
